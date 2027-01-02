import * as http from 'http';
import * as http2 from 'http2';
import * as https from 'https';
import * as net from 'net';
import * as tls from 'tls';
import * as zlib from 'zlib';
import { Readable } from 'stream';
import { URL } from 'url';
import { secureContext } from './ca';
import { lookup, resolveHost } from './dns';
import { Cancel, Headers, errorMessage, getHeader, log, removeHeader } from './util';

export interface HttpRequest {
  url: string;
  method?: string;
  headers?: Headers;
  body?: Buffer | string | null;
  /** Délai pour recevoir les en-têtes de la réponse, redirections comprises. */
  timeoutMs?: number;
  followRedirects?: boolean;
  /** Adresse prise telle quelle : pour vérifier un domaine sans passer par celui en cours. */
  direct?: boolean;
  /**
   * HTTP/1.1 imposé : pour les vidéos. La fenêtre HTTP/2 des vieux Node est
   * bloquée à 64 Ko par connexion, trop peu pour de la 4K.
   */
  http1?: boolean;
  cookies?: CookieJar;
  cancel?: Cancel;
}

export interface HttpResponse {
  status: number;
  statusText: string;
  /** En-têtes dans l'ordre reçu, noms en minuscules. */
  headers: Array<[string, string]>;
  finalUrl: string;
  /** Corps décompressé. */
  body: Readable;
}

export function responseHeader(res: { headers: Array<[string, string]> }, name: string): string | undefined {
  const wanted = name.toLowerCase();
  for (const [k, v] of res.headers) if (k === wanted) return v;
  return undefined;
}

/** Cookies des hébergeurs pour le lecteur, en mémoire (`PlaybackCookieJar.kt`). */
export class CookieJar {
  private cookies: Array<{ name: string; value: string; domain: string; hostOnly: boolean; path: string; expires: number }> = [];

  save(url: string, lines: string[]): void {
    const u = new URL(url);
    for (const line of lines) {
      const parts = line.split(';');
      const eq = parts[0].indexOf('=');
      if (eq <= 0) continue;
      const cookie = { name: parts[0].slice(0, eq).trim(), value: parts[0].slice(eq + 1).trim(), domain: u.hostname, hostOnly: true, path: '/', expires: Infinity };
      for (const attr of parts.slice(1)) {
        const i = attr.indexOf('=');
        const key = (i < 0 ? attr : attr.slice(0, i)).trim().toLowerCase();
        const value = i < 0 ? '' : attr.slice(i + 1).trim();
        if (key === 'domain' && value) {
          const domain = value.replace(/^\./, '').toLowerCase();
          if (u.hostname !== domain && !u.hostname.endsWith(`.${domain}`)) continue;
          cookie.domain = domain;
          cookie.hostOnly = false;
        } else if (key === 'path' && value.startsWith('/')) cookie.path = value;
        else if (key === 'max-age' && /^-?\d+$/.test(value)) cookie.expires = Date.now() + Number(value) * 1000;
        else if (key === 'expires' && cookie.expires === Infinity && !isNaN(Date.parse(value))) cookie.expires = Date.parse(value);
      }
      this.cookies = this.cookies.filter((c) => !(c.name === cookie.name && c.domain === cookie.domain && c.path === cookie.path));
      this.cookies.push(cookie);
    }
    if (this.cookies.length > 256) this.cookies.splice(0, this.cookies.length - 256);
  }

  header(url: string): string {
    const u = new URL(url);
    const now = Date.now();
    this.cookies = this.cookies.filter((c) => c.expires > now);
    return this.cookies
      .filter((c) => (u.hostname === c.domain || (!c.hostOnly && u.hostname.endsWith(`.${c.domain}`))) && u.pathname.startsWith(c.path))
      .map((c) => `${c.name}=${c.value}`)
      .join('; ');
  }
}

/** Erreur de connexion (nom introuvable, refus, certificat) : l'hôte lui-même est en cause. */
export class ConnectError extends Error {}
export class TimeoutError extends Error {}

const CONNECT_TIMEOUT_MS = 6000;
const H1_VERDICT_MS = 60 * 60 * 1000;

const agentOptions: any = { keepAlive: true, maxSockets: 24, maxFreeSockets: 8, lookup };
const httpAgent = new http.Agent(agentOptions);
let httpsAgent: https.Agent | null = null;
function tlsAgent(): https.Agent {
  if (!httpsAgent) httpsAgent = new https.Agent({ ...agentOptions, secureContext: secureContext(), ALPNProtocols: ['http/1.1'] } as any);
  return httpsAgent;
}

// ---------- HTTP/2 ----------
// Vérifié sous Node 8.12 (webOS 5) et 12 (webOS 6). Node 8.17, lui, s'arrête net quand une requête est annulée.

const sessions = new Map<string, Promise<http2.ClientHttp2Session | null>>();
const h1Until = new Map<string, number>();

/** Connexion TLS à la première adresse de [host] qui répond. */
async function connectTls(host: string, port: number, alpn: string[]): Promise<tls.TLSSocket> {
  let addresses: string[];
  try {
    addresses = await resolveHost(host);
  } catch (e) {
    throw new ConnectError(errorMessage(e));
  }
  let failure: unknown = new Error(`Nom introuvable : ${host}`);
  for (const address of addresses.slice(0, 3)) {
    try {
      return await new Promise<tls.TLSSocket>((resolve, reject) => {
        const socket = tls.connect({
          host: address,
          port,
          servername: net.isIP(host) ? undefined : host,
          ALPNProtocols: alpn,
          secureContext: secureContext(),
        } as tls.ConnectionOptions);
        const timer = setTimeout(() => socket.destroy(new Error('connexion : délai dépassé')), CONNECT_TIMEOUT_MS);
        socket.once('secureConnect', () => {
          clearTimeout(timer);
          socket.removeListener('error', reject);
          resolve(socket);
        });
        socket.once('error', (e) => {
          clearTimeout(timer);
          reject(e);
        });
      });
    } catch (e) {
      failure = e;
    }
  }
  throw new ConnectError(errorMessage(failure));
}

async function openSession(origin: string, u: URL): Promise<http2.ClientHttp2Session | null> {
  const socket = await connectTls(u.hostname, Number(u.port) || 443, ['h2', 'http/1.1']);
  if (socket.alpnProtocol !== 'h2') {
    h1Until.set(origin, Date.now() + H1_VERDICT_MS);
    socket.on('error', () => {});
    socket.destroy();
    return null;
  }
  const session = http2.connect(origin, { createConnection: () => socket, settings: { enablePush: false, initialWindowSize: 1 << 20 } } as any);
  const forget = () => {
    sessions.delete(origin);
  };
  session.on('error', (e) => {
    log('debug', 'http', `h2 ${origin} : ${errorMessage(e)}`);
    forget();
  });
  session.on('goaway', forget);
  session.on('close', forget);
  // Une connexion inactive est coupée par les box sans prévenir : la suivante attendrait pour rien.
  session.setTimeout(45000, () => {
    forget();
    session.close();
  });
  return session;
}

function sessionFor(u: URL): Promise<http2.ClientHttp2Session | null> {
  const origin = u.origin;
  if ((h1Until.get(origin) || 0) > Date.now()) return Promise.resolve(null);
  let job = sessions.get(origin);
  if (!job) {
    job = openSession(origin, u);
    sessions.set(origin, job);
    job.then(
      (s) => {
        if (!s) sessions.delete(origin);
      },
      () => sessions.delete(origin),
    );
  }
  return job;
}

function flatten(raw: { [k: string]: any }): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  for (const k of Object.keys(raw)) {
    if (k.charAt(0) === ':') continue;
    const v = raw[k];
    if (Array.isArray(v)) for (const one of v) out.push([k.toLowerCase(), String(one)]);
    else if (v !== undefined) out.push([k.toLowerCase(), String(v)]);
  }
  return out;
}

const HOP_HEADERS = ['connection', 'keep-alive', 'proxy-connection', 'transfer-encoding', 'upgrade', 'host'];

interface Raw {
  status: number;
  statusText: string;
  headers: Array<[string, string]>;
  body: Readable;
}

function sendH2(session: http2.ClientHttp2Session, u: URL, method: string, headers: Headers, body: Buffer | null, cancel: Cancel): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const h: any = { ':method': method, ':path': u.pathname + u.search, ':scheme': 'https', ':authority': u.host };
    for (const k of Object.keys(headers)) if (HOP_HEADERS.indexOf(k.toLowerCase()) < 0) h[k.toLowerCase()] = headers[k];
    const stream = session.request(h, { endStream: !body });
    const off = cancel.on(() => stream.close(http2.constants.NGHTTP2_CANCEL));
    stream.on('response', (r) => resolve({ status: Number(r[':status']), statusText: '', headers: flatten(r), body: stream as unknown as Readable }));
    stream.on('error', reject);
    stream.on('close', () => {
      off();
      reject(new Error('connexion fermée'));
    });
    if (body) stream.end(body);
  });
}

function sendH1(u: URL, method: string, headers: Headers, body: Buffer | null, cancel: Cancel): Promise<Raw> {
  return new Promise((resolve, reject) => {
    const secure = u.protocol === 'https:';
    const h: any = {};
    for (const k of Object.keys(headers)) if (HOP_HEADERS.indexOf(k.toLowerCase()) < 0) h[k] = headers[k];
    if (body) h['Content-Length'] = body.length;
    const options: http.RequestOptions = {
      host: u.hostname.replace(/^\[|\]$/g, ''),
      port: Number(u.port) || (secure ? 443 : 80),
      path: u.pathname + u.search,
      method,
      headers: h,
      agent: secure ? tlsAgent() : httpAgent,
    };
    let answered = false;
    const req = (secure ? https : http).request(options, (res) => {
      answered = true;
      const list: Array<[string, string]> = [];
      for (let i = 0; i < res.rawHeaders.length; i += 2) list.push([res.rawHeaders[i].toLowerCase(), res.rawHeaders[i + 1]]);
      res.on('close', off);
      resolve({ status: res.statusCode || 0, statusText: res.statusMessage || '', headers: list, body: res });
    });
    const off = cancel.on(() => req.destroy(new Error('annulé')));
    req.on('error', (e: NodeJS.ErrnoException) => {
      off();
      if (answered) return;
      const code = e.code || '';
      const hostFault = /^(ENOTFOUND|EAI_AGAIN|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|CERT_|UNABLE_TO|DEPTH_ZERO|SELF_SIGNED|ERR_TLS)/.test(code);
      reject(hostFault ? new ConnectError(errorMessage(e)) : e);
    });
    req.end(body || undefined);
  });
}

function decode(raw: Raw, method: string): Raw {
  const encoding = (responseHeader(raw, 'content-encoding') || '').trim().toLowerCase();
  if (!encoding || encoding === 'identity' || method === 'HEAD' || raw.status === 204 || raw.status === 304) return raw;
  let decoder: any = null;
  if (encoding === 'gzip' || encoding === 'x-gzip') decoder = zlib.createGunzip();
  else if (encoding === 'deflate') decoder = zlib.createInflate();
  else if (encoding === 'br' && (zlib as any).createBrotliDecompress) decoder = zlib.createBrotliDecompress();
  else if (encoding === 'zstd' && (zlib as any).createZstdDecompress) decoder = (zlib as any).createZstdDecompress();
  if (!decoder) return raw;
  raw.body.on('error', (e) => decoder.destroy(e));
  raw.body.pipe(decoder);
  // Lecteur parti avant la fin : la source s'arrête aussi.
  decoder.on('close', () => raw.body.destroy());
  return { ...raw, headers: raw.headers.filter(([k]) => k !== 'content-encoding' && k !== 'content-length'), body: decoder };
}

/** Transport d'une requête sans redirection. Remplaçable pour les hôtes qui exigent un vrai Chrome. */
export type Transport = (u: URL, method: string, headers: Headers, body: Buffer | null, cancel: Cancel) => Promise<Raw>;

async function sendDefault(u: URL, method: string, headers: Headers, body: Buffer | null, cancel: Cancel, http1: boolean): Promise<Raw> {
  if (u.protocol === 'https:' && !http1) {
    const session = await sessionFor(u);
    if (session) {
      try {
        return await sendH2(session, u, method, headers, body, cancel);
      } catch (e) {
        if (cancel.cancelled) throw e;
        // Session morte entre deux requêtes : une connexion neuve, une seule fois.
        sessions.delete(u.origin);
        log('debug', 'http', `h2 ${u.host} : ${errorMessage(e)}, nouvel essai`);
        const fresh = await sessionFor(u);
        if (fresh) return sendH2(fresh, u, method, headers, body, cancel);
      }
    }
  }
  return sendH1(u, method, headers, body, cancel);
}

/** Réécrit une URL avant l'envoi (domaine actuel de l'API) et réagit à un hôte mort. */
export interface UrlRewriter {
  /** Adresse de l'API, avant réécriture. */
  owns(url: string): boolean;
  rewrite(url: string): Promise<string>;
  /** Autre URL à essayer après une panne de connexion, `null` s'il n'y en a pas. */
  retry(url: string): Promise<string | null>;
}
let rewriter: UrlRewriter | null = null;
export function setUrlRewriter(r: UrlRewriter | null): void {
  rewriter = r;
}

/** Adresse à employer maintenant pour [url]. */
export const currentUrl = async (url: string) => (rewriter ? rewriter.rewrite(url) : url);

const MAX_REDIRECTS = 10;

/** Redirection vers un autre hôte, ou de https vers http. */
export function leavesHost(from: string, raw: { status: number; headers: Array<[string, string]> }): boolean {
  const location = raw.status >= 300 && raw.status < 400 && responseHeader(raw, 'location');
  if (!location) return false;
  const a = new URL(from);
  const b = new URL(location, from);
  return a.hostname !== b.hostname || (a.protocol === 'https:' && b.protocol !== 'https:');
}

async function run(req: HttpRequest, cancel: Cancel, transport?: Transport): Promise<HttpResponse> {
  let url = req.url;
  let method = (req.method || 'GET').toUpperCase();
  let body = req.body == null ? null : typeof req.body === 'string' ? Buffer.from(req.body, 'utf8') : req.body;
  if (!body && (method === 'POST' || method === 'PUT' || method === 'PATCH')) body = Buffer.alloc(0);
  // Clé VIP, jeton du compte, ou corps envoyé à l'API (code de liaison, bibliothèque) : ne quittent pas leur domaine.
  const bound = ['x-access-key', 'Authorization'].some((name) => getHeader(req.headers || {}, name) !== undefined) || (!!body && !!rewriter && rewriter.owns(url));
  for (let hop = 0; ; hop++) {
    const target = req.direct ? url : await currentUrl(url);
    const headers: Headers = { ...(req.headers || {}) };
    if (getHeader(headers, 'Accept-Encoding') === undefined) headers['Accept-Encoding'] = 'gzip';
    if (getHeader(headers, 'User-Agent') === undefined) headers['User-Agent'] = DEFAULT_USER_AGENT;
    if (req.cookies) {
      const own = getHeader(headers, 'Cookie');
      const cookie = [own, req.cookies.header(target)].filter(Boolean).join('; ');
      if (cookie) {
        removeHeader(headers, 'Cookie');
        headers.Cookie = cookie;
      }
    }
    const send = async (to: string) => {
      const u = new URL(to);
      if (u.protocol !== 'https:' && u.protocol !== 'http:') throw new Error(`Protocole non pris en charge : ${u.protocol}`);
      const raw = await (transport ? transport(u, method, headers, body, cancel) : sendDefault(u, method, headers, body, cancel, !!req.http1));
      if (!bound || !leavesHost(to, raw)) return raw;
      raw.body.on('error', () => {});
      raw.body.resume();
      // Compte comme une panne du domaine, pour en essayer un autre.
      throw new ConnectError('redirection vers un autre domaine');
    };
    let raw: Raw;
    let used = target;
    try {
      raw = await send(target);
    } catch (e) {
      const other = e instanceof ConnectError && rewriter && !req.direct ? await rewriter.retry(target) : null;
      if (!other || cancel.cancelled) throw e;
      used = other;
      raw = await send(other);
    }
    if (req.cookies) {
      const set = raw.headers.filter(([k]) => k === 'set-cookie').map(([, v]) => v);
      if (set.length) req.cookies.save(used, set);
    }
    const location = responseHeader(raw, 'location');
    if (raw.status >= 300 && raw.status < 400 && raw.status !== 304 && location && req.followRedirects !== false) {
      raw.body.on('error', () => {});
      raw.body.resume();
      if (hop >= MAX_REDIRECTS) throw new Error('Trop de redirections');
      url = new URL(location, used).href;
      if (raw.status !== 307 && raw.status !== 308 && method !== 'GET' && method !== 'HEAD') {
        method = 'GET';
        body = null;
      }
      continue;
    }
    const decoded = decode(raw, method);
    return { status: decoded.status, statusText: decoded.statusText, headers: decoded.headers, finalUrl: used, body: decoded.body };
  }
}

export const DEFAULT_USER_AGENT = 'MovixTV/webOS';

/** Envoie [req] ; rend dès que les en-têtes sont là, le corps se lit ensuite. */
export function request(req: HttpRequest, transport?: Transport): Promise<HttpResponse> {
  const cancel = req.cancel || new Cancel();
  const inner = new Cancel();
  const off = cancel.on(() => inner.cancel());
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new TimeoutError('délai dépassé'));
      inner.cancel();
    }, req.timeoutMs || 20000);
    run(req, inner, transport).then(
      (res) => {
        clearTimeout(timer);
        res.body.on('close', off);
        resolve(res);
      },
      (e) => {
        clearTimeout(timer);
        off();
        reject(e);
      },
    );
  });
}

/** Corps entier, au plus [limit] octets (le reste est coupé, pas une erreur, si [truncate]). */
export function readBody(body: Readable, limit: number, timeoutMs: number, truncate = false): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let done = false;
    const finish = (error: Error | null) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (error) reject(error);
      else resolve(Buffer.concat(chunks).slice(0, limit));
    };
    const timer = setTimeout(() => {
      finish(new TimeoutError('délai dépassé'));
      body.destroy();
    }, timeoutMs);
    body.on('data', (c: Buffer) => {
      chunks.push(c);
      size += c.length;
      if (size < limit) return;
      if (truncate) finish(null);
      else if (size > limit) finish(new Error('réponse trop grande'));
      else return;
      body.destroy();
    });
    body.on('end', () => finish(null));
    body.on('error', (e: Error) => finish(e));
    body.on('close', () => finish(new Error('connexion coupée')));
  });
}

export interface FullResponse extends HttpResponse {
  data: Buffer;
}

/** Requête complète, corps compris, dans [timeoutMs] au total. */
export async function fetchAll(req: HttpRequest, limit = 32 * 1024 * 1024, transport?: Transport): Promise<FullResponse> {
  const total = req.timeoutMs || 20000;
  const started = Date.now();
  const res = await request(req, transport);
  const data = await readBody(res.body, limit, Math.max(200, total - (Date.now() - started)));
  return { ...res, data };
}

export function text(res: FullResponse): string {
  return res.data.toString('utf8');
}
