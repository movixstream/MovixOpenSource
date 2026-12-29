import * as crypto from 'crypto';
import * as vm from 'vm';
import { URL } from 'url';
import { TextDecoder } from 'util';
import { fetchAll } from './http';
import { SIGNED_USER_AGENT, applyMediaHeaders } from './mediaHeaders';
import { Sandbox } from './sandbox';
import { Cancel, Headers, errorMessage, getHeader, log } from './util';

export interface ExtractedSubtitle {
  url: string;
  label: string;
  lang: string;
  format: string;
  isDefault: boolean;
}

/** Résultat d'une extraction : flux à lire et en-têtes à poser sur chaque requête du lecteur. */
export interface Extraction {
  embedUrl: string;
  url: string | null;
  headers: Headers;
  /** `null` si le type est inconnu. */
  isHls: boolean | null;
  subtitles: ExtractedSubtitle[];
  error: string | null;
  elapsedMs: number;
}

/** Scripts chargés dans le bac à sable, dans l'ordre ; fournis par le build (assets de `app-tv`). */
export interface ExtractorScripts {
  compat: string;
  polyfills: string;
  host: string;
  userscript: string;
}

const IDLE_CLOSE_MS = 120000;

/**
 * Le userscript Movix, sans page web : même montage que l'appli Android TV
 * (`ExtractorRuntime.kt`), avec un contexte `vm` de Node à la place de QuickJS.
 * `polyfills.js` et `host.js` sont ceux d'`app-tv` ; seules les fonctions
 * natives `__n_*` sont réécrites ici.
 */
export class ExtractorRuntime {
  private context: vm.Context | null = null;
  private idle: NodeJS.Timer | null = null;
  private active = 0;
  private seq = 0;
  private timers = new Map<number, NodeJS.Timer>();
  private requests = new Map<number, Cancel>();
  private responses = new Map<number, { meta: string; body: Buffer }>();
  private extractions = new Map<number, (raw: string) => void>();
  private sandboxes = new Map<number, Sandbox>();

  constructor(private readonly scripts: () => ExtractorScripts) {}

  warmUp(): void {
    this.start();
    this.scheduleClose();
  }

  async extract(embedUrl: string, timeoutMs = 25000): Promise<Extraction> {
    const started = Date.now();
    return this.using(async (context) => {
      if (!context) return failure(embedUrl, 'runtime_unavailable', 0);
      const id = ++this.seq;
      let timer: NodeJS.Timer | null = null;
      const raw = await new Promise<string | null>((resolve) => {
        this.extractions.set(id, resolve);
        timer = setTimeout(() => resolve(null), timeoutMs);
        this.evaluate(`__movixExtract(${id}, ${JSON.stringify(embedUrl)})`);
      });
      if (timer) clearTimeout(timer);
      this.extractions.delete(id);
      const elapsed = Date.now() - started;
      return raw === null ? failure(embedUrl, 'timeout', elapsed) : parseExtraction(embedUrl, raw, elapsed);
    });
  }

  /** Type d'hébergeur que le userscript reconnaît pour chaque lien, `null` s'il ne sait pas l'extraire. */
  async embedTypes(urls: string[]): Promise<{ [url: string]: string | null }> {
    if (!urls.length) return {};
    return this.using(async (context) => {
      if (!context) return {};
      const code = `JSON.stringify((${JSON.stringify(urls)}).map(function (u) { try { return globalThis.MovixExtractors.detectEmbedType(u) || null } catch (e) { return null } }))`;
      try {
        const types = JSON.parse(String(vm.runInContext(code, context)));
        const out: { [url: string]: string | null } = {};
        urls.forEach((u, i) => {
          out[u] = types[i] || null;
        });
        return out;
      } catch (e) {
        log('warn', 'extract', `types d'hébergeur illisibles : ${errorMessage(e)}`);
        return {};
      }
    });
  }

  close(): void {
    if (this.idle) clearTimeout(this.idle as any);
    this.timers.forEach((t) => clearTimeout(t as any));
    this.timers.clear();
    this.requests.forEach((c) => c.cancel());
    this.requests.clear();
    this.responses.clear();
    this.sandboxes.forEach((s) => s.dispose());
    this.sandboxes.clear();
    this.context = null;
  }

  private async using<T>(work: (context: vm.Context | null) => Promise<T>): Promise<T> {
    this.active++;
    if (this.idle) clearTimeout(this.idle as any);
    try {
      return await work(this.start());
    } finally {
      if (--this.active === 0) this.scheduleClose();
    }
  }

  private scheduleClose(): void {
    if (this.idle) clearTimeout(this.idle as any);
    this.idle = setTimeout(() => {
      if (this.active === 0) this.close();
    }, IDLE_CLOSE_MS);
  }

  private start(): vm.Context | null {
    if (this.context) return this.context;
    const t0 = Date.now();
    const context = vm.createContext(Object.create(null));
    this.context = context;
    vm.runInContext('var globalThis = this;', context);
    this.defineNatives(context);
    const s = this.scripts();
    for (const [name, code] of [['compat.js', s.compat], ['polyfills.js', s.polyfills], ['host.js', s.host], ['movix.user.js', s.userscript]]) {
      try {
        vm.runInContext(code, context, { filename: name });
      } catch (e) {
        log('warn', 'extract', `${name} : ${errorMessage(e)}`);
      }
    }
    if (vm.runInContext("typeof movixExtractM3u8 === 'function'", context) !== true) {
      log('error', 'extract', 'userscript non chargé : movixExtractM3u8 absent');
      this.close();
      return null;
    }
    log('info', 'extract', `userscript prêt en ${Date.now() - t0} ms`);
    return context;
  }

  private evaluate(code: string): void {
    if (!this.context) return;
    try {
      vm.runInContext(code, this.context, { filename: 'host-call.js' });
    } catch (e) {
      log('debug', 'extract', errorMessage(e).slice(0, 300));
    }
  }

  private defineNatives(context: vm.Context): void {
    // Tableaux créés dans le contexte : `instanceof Uint8Array` y est alors vrai.
    const allocate: (n: number) => Uint8Array = vm.runInContext('(function (n) { return new Uint8Array(n); })', context);
    const toContext = (bytes: Uint8Array): Uint8Array => {
      const out = allocate(bytes.length);
      out.set(bytes);
      return out;
    };
    const bytes = (v: any): Buffer => (v == null ? Buffer.alloc(0) : Buffer.from(v.buffer, v.byteOffset, v.byteLength));
    const define = (name: string, fn: (...args: any[]) => any) => {
      (context as any)[name] = fn;
    };

    define('__n_log', (level: string, message: string) => {
      log(level === 'error' || level === 'warn' ? 'debug' : 'debug', 'userscript', String(message).slice(0, 600));
    });
    define('__n_userAgent', () => SIGNED_USER_AGENT);

    define('__n_setTimer', (id: number, ms: number) => {
      const old = this.timers.get(id);
      if (old) clearTimeout(old as any);
      this.timers.set(
        id,
        setTimeout(() => {
          this.timers.delete(id);
          this.evaluate(`__movixFireTimer(${id})`);
        }, ms),
      );
    });
    define('__n_clearTimer', (id: number) => {
      const t = this.timers.get(id);
      if (t) clearTimeout(t as any);
      this.timers.delete(id);
    });

    define('__n_request', (id: number, method: string, url: string, headersJson: string, bodyText: string | null, bodyBytes: any, timeout: number) => {
      const cancel = new Cancel();
      this.requests.set(id, cancel);
      let headers: Headers = {};
      try {
        headers = JSON.parse(headersJson);
      } catch (e) {
        // En-têtes illisibles : la requête part sans.
      }
      if (getHeader(headers, 'User-Agent') === undefined) headers['User-Agent'] = SIGNED_USER_AGENT;
      const body = bodyText != null ? Buffer.from(String(bodyText), 'utf8') : bodyBytes != null ? Buffer.from(bytes(bodyBytes)) : null;
      const finish = (meta: any, data: Buffer) => {
        if (!this.requests.delete(id)) return;
        this.responses.set(id, { meta: JSON.stringify(meta), body: data });
        this.evaluate(`__movixOnResponse(${id})`);
      };
      fetchAll({ url: String(url), method, headers: applyMediaHeaders(String(url), headers), body, timeoutMs: Math.min(120000, Math.max(1000, timeout || 30000)), cancel }).then(
        (res) => {
          const type = (res.headers.filter(([k]) => k === 'content-type')[0] || ['', ''])[1];
          const charset = /charset=([\w-]+)/i.exec(type);
          finish(
            {
              status: res.status,
              statusText: res.statusText,
              headers: res.headers.map(([k, v]) => `${k}: ${v}\r\n`).join(''),
              finalUrl: res.finalUrl,
              contentType: type,
              charset: charset ? charset[1] : 'utf-8',
            },
            res.data,
          );
        },
        (e) => finish({ error: errorMessage(e) || 'network_error', timeout: e && e.constructor && e.constructor.name === 'TimeoutError' }, Buffer.alloc(0)),
      );
    });
    define('__n_abortRequest', (id: number) => {
      const c = this.requests.get(id);
      this.requests.delete(id);
      this.responses.delete(id);
      if (c) c.cancel();
    });
    define('__n_dropResponse', (id: number) => {
      this.responses.delete(id);
    });
    define('__n_responseMeta', (id: number) => {
      const r = this.responses.get(id);
      return r ? r.meta : '{"error":"network_error"}';
    });
    define('__n_responseBody', (id: number) => {
      const r = this.responses.get(id);
      this.responses.delete(id);
      return toContext(r ? r.body : Buffer.alloc(0));
    });

    define('__n_utf8Encode', (s: string) => toContext(Buffer.from(String(s == null ? '' : s), 'utf8')));
    define('__n_textDecode', (data: any, label: string) => decodeText(bytes(data), label));
    define('__n_atob', (s: string) => atob(String(s)));
    define('__n_btoa', (s: string) => (/[^\u0000-\u00ff]/.test(String(s)) ? null : Buffer.from(String(s), 'latin1').toString('base64')));
    define('__n_parseUrl', (href: string, base: string | null) => parseUrl(String(href), base));

    define('__n_randomBytes', (n: number) => toContext(crypto.randomBytes(Math.min(65536, Math.max(0, Number(n) || 0)))));
    define('__n_randomUUID', () => {
      const b = crypto.randomBytes(16);
      b[6] = (b[6] & 0x0f) | 0x40;
      b[8] = (b[8] & 0x3f) | 0x80;
      return b.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
    });
    define('__n_digest', (name: string, data: any) => {
      const algorithm = ({ 'SHA-1': 'sha1', 'SHA-384': 'sha384', 'SHA-512': 'sha512' } as any)[String(name).toUpperCase()] || 'sha256';
      return toContext(crypto.createHash(algorithm).update(bytes(data)).digest());
    });
    define('__n_aes', (encrypt: boolean, name: string, key: any, iv: any, data: any, tagBits: number, aad: any) => {
      try {
        return toContext(aes(encrypt, String(name).toUpperCase(), bytes(key), bytes(iv), bytes(data), tagBits || 128, bytes(aad)));
      } catch (e) {
        log('debug', 'extract', `aes : ${errorMessage(e)}`);
        return null;
      }
    });

    // Code des pages Fsvid / Vidzy : isolé dans QuickJS, jamais dans `vm`.
    define('__n_sandboxCreate', (memory: number, stack: number) => {
      const id = ++this.seq;
      this.sandboxes.set(id, new Sandbox(memory, stack));
      return id;
    });
    define('__n_sandboxEval', (id: number, code: string, filename: string, remainingMs: number) => {
      const s = this.sandboxes.get(id);
      return JSON.stringify(s ? s.evaluate(String(code), String(filename), remainingMs > 0 ? remainingMs : 1500) : { ok: false, error: 'closed' });
    });
    define('__n_sandboxDispose', (id: number) => {
      const s = this.sandboxes.get(id);
      this.sandboxes.delete(id);
      if (s) s.dispose();
    });

    define('__n_extractDone', (id: number, raw: string) => {
      const done = this.extractions.get(id);
      if (done) done(String(raw));
    });
  }
}

function failure(embedUrl: string, error: string, elapsedMs: number): Extraction {
  return { embedUrl, url: null, headers: {}, isHls: null, subtitles: [], error, elapsedMs };
}

function decodeText(data: Buffer, label: string): string {
  const name = String(label || 'utf-8').toLowerCase().trim();
  if (name === 'latin1' || name === 'iso-8859-1' || name === 'us-ascii' || name === 'ascii' || name === 'windows-1252') return data.toString('latin1');
  if (name === 'utf-16le' || name === 'utf-16') return data.toString('utf16le');
  try {
    return new TextDecoder(name).decode(data);
  } catch (e) {
    return data.toString('utf8');
  }
}

function atob(input: string): string | null {
  const clean = input.replace(/[ \t\n\r\f]/g, '').replace(/=+$/, '');
  if (clean.length % 4 === 1 || /[^A-Za-z0-9+/]/.test(clean)) return null;
  return Buffer.from(clean, 'base64').toString('latin1');
}

function aes(encrypt: boolean, name: string, key: Buffer, iv: Buffer, data: Buffer, tagBits: number, aad: Buffer): Buffer {
  const bits = key.length * 8;
  if (name === 'AES-GCM') {
    const tagLength = tagBits / 8;
    const algorithm = `aes-${bits}-gcm`;
    if (encrypt) {
      const c = crypto.createCipheriv(algorithm as crypto.CipherGCMTypes, key, iv);
      if (aad.length) c.setAAD(aad);
      return Buffer.concat([c.update(data), c.final(), c.getAuthTag().slice(0, tagLength)]);
    }
    const d = crypto.createDecipheriv(algorithm as crypto.CipherGCMTypes, key, iv);
    if (aad.length) d.setAAD(aad);
    d.setAuthTag(data.slice(data.length - tagLength));
    return Buffer.concat([d.update(data.slice(0, data.length - tagLength)), d.final()]);
  }
  const algorithm = `aes-${bits}-${name === 'AES-CTR' ? 'ctr' : 'cbc'}`;
  const c = encrypt ? crypto.createCipheriv(algorithm, key, iv) : crypto.createDecipheriv(algorithm, key, iv);
  return Buffer.concat([c.update(data), c.final()]);
}

/** Parties d'une URL pour le polyfill `URL`, `null` si elle est invalide. */
function parseUrl(href: string, base: string | null): string | null {
  let u: URL;
  try {
    u = base ? new URL(href.trim(), base.trim()) : new URL(href.trim());
  } catch (e) {
    return null;
  }
  return JSON.stringify({
    protocol: u.protocol,
    username: u.username,
    password: u.password,
    hostname: u.hostname,
    port: u.port,
    pathname: u.pathname,
    search: u.search,
    hash: u.hash,
    opaque: u.protocol !== 'http:' && u.protocol !== 'https:',
  });
}

function str(v: any): string | null {
  return typeof v === 'string' ? v : v === null || v === undefined || typeof v === 'object' ? null : String(v);
}

/** Lecture de ce que rend `__movixExtract` (mêmes règles que `ExtractorRuntime.parseExtraction`). */
export function parseExtraction(embedUrl: string, raw: string, elapsedMs: number): Extraction {
  let root: any;
  try {
    root = JSON.parse(raw);
  } catch (e) {
    return failure(embedUrl, 'bad_result', elapsedMs);
  }
  const result = (root && root.result) || {};
  const stream = str(root && root.stream);
  if (!stream) {
    const error = result.error != null ? str(result.error) || JSON.stringify(result.error) : str(result.reason);
    return failure(embedUrl, error || 'no_stream', elapsedMs);
  }
  const prepared = root.prepared || {};
  const url = str(prepared.url) || stream;
  const headers: Headers = {};
  for (const k of Object.keys(prepared.headers || {})) {
    const v = str(prepared.headers[k]);
    if (v !== null) headers[k] = v;
  }
  const isHls = result.hlsUrl || /\.m3u8/i.test(url) ? true : /\.(mp4|mkv|webm)(\?|$)/i.test(url) ? false : null;
  const subtitles = (Array.isArray(result.subtitles) ? result.subtitles : [])
    .filter((s: any) => s && typeof s.url === 'string' && s.url.startsWith('http'))
    .map((s: any) => ({ url: s.url, label: str(s.label) || '', lang: str(s.lang) || '', format: str(s.format) || 'vtt', isDefault: s.default === true }));
  return { embedUrl, url, headers, isHls, subtitles, error: null, elapsedMs };
}
