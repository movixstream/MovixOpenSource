import { ExtractionResult, Probe, Source, SourceRequest } from '../../shared/types';
import { get, json, set, setJson } from './store';

/** Liaison avec le service local (`src/service`) : le bus de webOS pour le lancer, HTTP ensuite. */
export const API = 'https://api.movix.men/';
let base = '';
let starting: Promise<string> | null = null;

function luna(method: string, uri = `luna://${__SERVICE_ID__}/${method}`, params = {}): Promise<any> {
  return new Promise((resolve, reject) => {
    const bridge = new (window as any).PalmServiceBridge();
    const timer = setTimeout(() => reject(new Error('service muet')), 15000);
    bridge.onservicecallback = (raw: string) => {
      clearTimeout(timer);
      const r = JSON.parse(raw);
      if (r.returnValue === false || r.errorCode) reject(new Error(r.errorText || 'service'));
      else resolve(r);
    };
    bridge.call(uri, JSON.stringify(params));
  });
}

/** Domaines inconnus acceptés par la personne : dits au service avant toute requête, car il ne garde rien. */
const DOMAINS = 'tv_domains';
let ask: (domain: string) => void = () => {};
/** [then] : appelé quand Movix annonce une adresse que l'appli ne connaît pas. */
export const onNewAddress = (then: (domain: string) => void) => void (ask = then);
async function ping(url: string): Promise<void> {
  const r = await fetch(`${url}/ping`, { method: 'POST', body: JSON.stringify({ accepted: json<string[]>(DOMAINS, []) }) });
  const { proposed } = await r.json();
  if (proposed) ask(proposed);
}
export async function acceptAddress(domain: string): Promise<void> {
  setJson(DOMAINS, json<string[]>(DOMAINS, []).concat(domain));
  await ping(await connect());
}

/** Lance le service (ou le retrouve) et rend l'adresse de son serveur. */
export function connect(force = false): Promise<string> {
  if (starting && !force) return starting;
  const greet = (url: string) => ping(url).then(() => url, () => url);
  if (!(window as any).PalmServiceBridge) {
    // Hors d'une télé : service lancé à la main (`npm run service`).
    base = `http://127.0.0.1:${new URLSearchParams(location.search).get('service') || '8765'}`;
    starting = greet(`${base}/dev`);
  } else {
    starting = luna('start').then((r) => {
      base = `http://127.0.0.1:${r.port}`;
      return greet(`${base}/${r.token}`);
    });
    starting.catch(() => {
      starting = null;
    });
  }
  return starting;
}

async function post(name: string, body: any): Promise<Response> {
  const send = async () => fetch(`${await connect()}/${name}`, { method: 'POST', body: JSON.stringify(body) });
  try {
    return await send();
  } catch (e) {
    // Service arrêté par la télé (veille) : relancé une fois.
    await connect(true);
    return send();
  }
}
async function call<T>(name: string, body: any): Promise<T> {
  const res = await post(name, body);
  const out = await res.json();
  if (!res.ok) throw new Error(out.error || `service ${res.status}`);
  return out;
}

export interface HttpOptions {
  method?: string;
  headers?: { [k: string]: string };
  body?: any;
  timeoutMs?: number;
}
export class HttpError extends Error {
  /** [reason] : `code` de la réponse, quand le serveur explique son refus. */
  constructor(readonly status: number, readonly reason?: string) {
    super(`HTTP ${status}`);
  }
}
function reasonOf(body: string): string | undefined {
  try {
    return JSON.parse(body).code;
  } catch (e) {
    return undefined;
  }
}
/** Requête par le service ; réponse JSON. */
export async function getJson(url: string, o: HttpOptions = {}): Promise<any> {
  const r = await call<{ status: number; body: string }>('fetch', {
    url,
    method: o.method,
    timeoutMs: o.timeoutMs,
    headers: o.body ? { 'Content-Type': 'application/json; charset=utf-8', ...o.headers } : o.headers,
    body: typeof o.body === 'string' ? o.body : o.body ? JSON.stringify(o.body) : null,
  });
  if (r.status < 200 || r.status >= 300) throw new HttpError(r.status, reasonOf(r.body));
  return r.body ? JSON.parse(r.body) : null;
}
export const api = (path: string, o?: HttpOptions) => getJson(API + path, o);

/** « TV LG » et son modèle, pour distinguer deux télés dans les sessions du compte. */
export async function deviceName(): Promise<string> {
  if (!(window as any).PalmServiceBridge) return 'TV LG';
  const ask = luna('', 'luna://com.webos.service.tv.systemproperty/getSystemInfo', { keys: ['modelName'] }).then((r) => r.modelName, () => '');
  const model = await Promise.race([ask, new Promise<string>((r) => setTimeout(() => r(''), 3000))]);
  return `TV LG ${model || ''}`.trim().slice(0, 40);
}
/** Serveur en service (`api.movix.…`) ; vide si le service ne le dit pas. */
export const hostNow = async (): Promise<string> => (await call<{ host: string }>('host', {}).catch(() => ({ host: '' }))).host;

let domain = '';
/** Adresse actuelle du site (movix.online) ; [siteNow] rend la dernière connue, sans attendre. */
export async function site(): Promise<string> {
  const r = await call<{ domain: string | null }>('site', {}).catch(() => ({ domain: null }));
  if (r.domain) {
    domain = r.domain;
    set('tv_site', domain);
  }
  return siteNow();
}
export const siteNow = () => domain || get('tv_site') || '';

/** Sources au fil de l'eau : [found] reçoit celles de chaque route qui répond. */
export async function sources(req: SourceRequest, found: (l: Source[]) => void): Promise<void> {
  const res = await post('sources', req);
  const reader = res.body!.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    const lines = (rest + decoder.decode(value, { stream: true })).split('\n');
    rest = lines.pop()!;
    lines.filter(Boolean).forEach((l) => found(JSON.parse(l)));
  }
}
export const address = async (url: string) => (await call<{ url: string }>('address', { url })).url;
export const embedTypes = (urls: string[]) => call<{ [url: string]: string }>('embedTypes', { urls });
export const extract = (url: string) => call<ExtractionResult>('extract', { url });
export const voltaflux = (request: SourceRequest, deviceId: string) => call<{ url: string | null }>('voltaflux', { request, deviceId });
export const probe = (items: Array<{ id: string; url: string; headers: any; kind: string }>, timeoutMs: number) =>
  call<{ [id: string]: Probe }>('probe', { items, timeoutMs });
export const openMedia = async (url: string, headers: any, kind: string) => base + (await call<{ path: string }>('open', { url, headers, kind })).path;
export const subtitleText = async (url: string, headers: any) => (await call<{ text: string }>('subtitles', { url, headers })).text;
export const trailerUrl = async (key: string) => `${await connect()}/trailer/${key}`;

// Le service s'arrête trois minutes après la dernière requête.
setInterval(() => {
  if (!document.hidden && base) connect().then(ping).catch(() => connect(true)).catch(() => {});
}, 60000);
