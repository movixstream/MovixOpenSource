import * as http from 'http';
import { URL } from 'url';
import { CookieJar, HttpResponse, readBody, request, responseHeader } from './http';
import { applyMediaHeaders, chromeXhrHeaders, needsChromeTls, signVidzy } from './mediaHeaders';
import { forgetVoltaflux } from './sources';
import { CHUNK, BLOCK, pngUnwrapper, vodixUnwrapper } from './unwrap';
import { Cancel, Headers, errorMessage, getHeader, log, setHeader } from './util';

/**
 * Relais vidéo local : le lecteur de la télé ne peut poser ni `Referer` ni
 * `User-Agent`. Chaque playlist est réécrite pour que segments, clés et
 * sous-titres repassent ici avec les en-têtes de leur hébergeur.
 */
interface Session {
  url: string;
  headers: Headers;
  jar: CookieJar;
}

const MAX_SESSIONS = 24;
const MAX_PLAYLIST = 12 * 1024 * 1024;
const sessions = new Map<string, Session>();
let seq = 0;

const encode = (url: string) => Buffer.from(url, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const decode = (s: string) => Buffer.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');

/** `l` playlist, `s` morceau d'un flux HLS, `f` fichier entier. */
type Kind = 'l' | 's' | 'f';

/** Prépare la lecture de [url] ; rend le chemin à donner au lecteur. */
export function openMedia(prefix: string, url: string, headers: Headers, hls: boolean): string {
  const id = (++seq).toString(36);
  sessions.set(id, { url, headers, jar: new CookieJar() });
  if (sessions.size > MAX_SESSIONS) sessions.delete(sessions.keys().next().value as string);
  return link(`${prefix}/m/${id}`, hls ? 'l' : 'f', url);
}

function link(base: string, kind: Kind, url: string): string {
  return `${base}/${kind}/${encode(url)}${kind === 'l' ? '.m3u8' : ''}`;
}

/** Fichier de sous-titres donné à la place d'une playlist (Bravo) : playlist d'un seul morceau. */
export function subtitlePlaylist(url: string): string | null {
  if (!/\.(vtt|srt)$/i.test(url.split('#')[0].split('?')[0])) return null;
  return `#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:999999\n#EXT-X-MEDIA-SEQUENCE:0\n#EXTINF:999999.0,\n${url}\n#EXT-X-ENDLIST\n`;
}

/** Réécrit toutes les adresses d'une playlist vers le relais. */
export function rewritePlaylist(text: string, playlistUrl: string, base: string): string {
  const master = text.indexOf('#EXT-X-STREAM-INF') >= 0;
  const to = (raw: string, kind: Kind): string => {
    let absolute: string;
    try {
      absolute = new URL(raw.trim(), playlistUrl).href;
    } catch (e) {
      return raw;
    }
    return /^https?:/i.test(absolute) ? link(base, kind, absolute) : raw;
  };
  return text
    .split(/\r?\n/)
    .map((line) => {
      if (!line.trim()) return line;
      if (line.charAt(0) !== '#') return to(line, master ? 'l' : 's');
      if (line.indexOf('URI="') < 0) return line;
      const list = /^#EXT-X-(MEDIA|I-FRAME-STREAM-INF|RENDITION-REPORT):/.test(line);
      return line.replace(/URI="([^"]*)"/g, (_m, uri) => `URI="${to(uri, list ? 'l' : 's')}"`);
    })
    .join('\n');
}

/** Requête vers un hébergeur, avec ses en-têtes de lecture. */
export function mediaRequest(session: Session, url: string, extra: Headers, http1: boolean, cancel?: Cancel, timeoutMs = 20000): Promise<HttpResponse> {
  const target = signVidzy(url, session.url);
  let headers: Headers = { ...session.headers, ...extra };
  if (getHeader(headers, 'Accept-Encoding') === undefined) setHeader(headers, 'Accept-Encoding', http1 ? 'identity' : 'gzip');
  headers = applyMediaHeaders(target, headers);
  if (needsChromeTls(target)) headers = chromeXhrHeaders(target, headers);
  // Le vieux Node de la télé ne sait ouvrir ni brotli ni zstd.
  if (Number(process.versions.node.split('.')[0]) < 23) setHeader(headers, 'Accept-Encoding', http1 ? 'identity' : 'gzip');
  return request({ url: target, headers, http1, cookies: session.jar, cancel, timeoutMs });
}

export function newSession(url: string, headers: Headers): Session {
  return { url, headers, jar: new CookieJar() };
}

const PASSED = ['content-type', 'content-range', 'accept-ranges', 'last-modified', 'etag'];

/** Répond à `/m/<séance>/<sorte>/<adresse>`. */
export async function serveMedia(prefix: string, path: string, req: http.IncomingMessage, res: http.ServerResponse): Promise<void> {
  const [, id, kind, encoded] = /^\/m\/([a-z0-9]+)\/([lsf])\/([\w-]+)/.exec(path) || [];
  const session = sessions.get(id);
  if (!session) {
    res.writeHead(404);
    res.end();
    return;
  }
  const url = decode(encoded);
  const base = `${prefix}/m/${id}`;
  const cancel = new Cancel();
  res.on('close', () => cancel.cancel());
  try {
    if (kind === 'l') await servePlaylist(session, url, base, res, cancel);
    else await serveBytes(session, url, kind === 's', req, res, cancel);
  } catch (e) {
    if (cancel.cancelled) return;
    log('warn', 'media', `${url.slice(0, 90)} : ${errorMessage(e)}`);
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end();
  }
}

async function servePlaylist(session: Session, url: string, base: string, res: http.ServerResponse, cancel: Cancel): Promise<void> {
  const send = (text: string, from: string) => {
    res.writeHead(200, { 'Content-Type': 'application/vnd.apple.mpegurl', 'Cache-Control': 'no-store' });
    res.end(rewritePlaylist(text, from, base));
  };
  const direct = subtitlePlaylist(url);
  if (direct) return send(direct, url);
  const up = await mediaRequest(session, url, {}, false, cancel);
  const body = (await readBody(up.body, MAX_PLAYLIST, 20000)).toString('utf8').replace(/^\uFEFF/, '');
  if (up.status < 200 || up.status >= 300 || body.trimLeft().indexOf('#EXTM3U') !== 0) {
    if (up.status !== 429 && up.status < 500) forgetVoltaflux(url);
    log('warn', 'media', `${url.slice(0, 90)} : HTTP ${up.status}`);
    res.writeHead(up.status >= 400 ? up.status : 415);
    res.end();
    return;
  }
  send(body, up.finalUrl);
}

async function serveBytes(session: Session, url: string, segment: boolean, req: http.IncomingMessage, res: http.ServerResponse, cancel: Cancel): Promise<void> {
  const range = req.headers.range as string | undefined;
  const up = await mediaRequest(session, url, range ? { Range: range } : {}, true, cancel);
  const headers: { [k: string]: string } = { 'Cache-Control': 'no-store' };
  for (const name of PASSED) {
    const v = responseHeader(up, name);
    if (v) headers[name] = v;
  }
  const length = responseHeader(up, 'content-length');
  const ok = up.status >= 200 && up.status < 300;
  const bounds = /^bytes=(\d+)-(\d+)$/.exec(range || '');
  let filter = null;
  if (segment && ok) {
    if (!range || (bounds && bounds[1] === '0')) filter = pngUnwrapper();
    else if (bounds && Number(bounds[2]) - Number(bounds[1]) + 1 > CHUNK + BLOCK) filter = vodixUnwrapper(Number(bounds[2]) - Number(bounds[1]) + 1);
  }
  // Taille inconnue une fois l'enveloppe retirée : envoi par morceaux.
  if (filter) delete headers['content-range'];
  else if (length) headers['content-length'] = length;
  res.writeHead(filter ? 200 : up.status, headers);
  if (req.method === 'HEAD') {
    up.body.destroy();
    res.end();
    return;
  }
  // Coupure en cours de route : la connexion est rompue, pour que le lecteur redemande.
  const broken = () => res.destroy();
  up.body.on('error', broken);
  let ended = false;
  up.body.on('end', () => {
    ended = true;
  });
  up.body.on('close', () => {
    if (!ended && !cancel.cancelled) broken();
  });
  if (filter) up.body.pipe(filter).pipe(res);
  else up.body.pipe(res);
}
