import * as crypto from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import { AddressInfo } from 'net';
import { ApiHostResolver } from './apiHost';
import { ExtractorRuntime, ExtractorScripts } from './extractor';
import { CookieJar, currentUrl, fetchAll, setUrlRewriter, text } from './http';
import { openMedia, serveMedia } from './media';
import { probe } from './probe';
import { loadSandbox } from './sandbox';
import { loadSources, resolveVoltaflux } from './sources';
import { decodeSubtitles } from './text';
import { errorMessage, hostnameOf, log } from './util';

/**
 * Serveur local de l'appli : écoute sur 127.0.0.1 seulement, derrière un jeton
 * tiré au hasard, que seule l'interface reçoit (par le bus de webOS).
 */
declare const __EXTRACTOR__: ExtractorScripts;

const HOST_FILE = path.join(os.tmpdir(), 'movix-api-host');
const MAX_BODY = 4 * 1024 * 1024;

const extractor = new ExtractorRuntime(() => __EXTRACTOR__);
const hosts = new ApiHostResolver(savedHost(), (host) => {
  fs.writeFile(HOST_FILE, host, (e) => e && log('debug', 'api', errorMessage(e)));
});
let lastRequest = Date.now();
export const idleMs = () => Date.now() - lastRequest;

function savedHost(): string | null {
  try {
    const host = fs.readFileSync(HOST_FILE, 'utf8').trim();
    return /^api\.[a-z0-9.-]+$/.test(host) ? host : null;
  } catch (e) {
    return null;
  }
}

function readJson(req: http.IncomingMessage): Promise<any> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY) req.destroy();
      else chunks.push(c);
    });
    req.on('error', reject);
    req.on('end', () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'));
      } catch (e) {
        reject(e);
      }
    });
  });
}

type Handler = (body: any, res: http.ServerResponse, prefix: string) => Promise<any>;

const handlers: { [name: string]: Handler } = {
  /** [accepted] : domaines acceptés sur la télé. `proposed` : domaine inconnu, à accepter ou non. */
  ping: async (b) => {
    if (Array.isArray(b.accepted)) hosts.trust(b.accepted.map(String));
    return { ok: true, proposed: hosts.proposed };
  },

  /** Requête ordinaire (TMDB, Main API…) : la page n'a pas le droit de les faire elle-même. */
  fetch: async (b) => {
    const res = await fetchAll({ url: String(b.url), method: b.method, headers: b.headers || {}, body: b.body == null ? null : String(b.body), timeoutMs: b.timeoutMs || 20000 });
    return { status: res.status, body: text(res) };
  },

  /** Domaine principal du site, annoncé par movix.online. */
  site: async () => ({ domain: await hosts.site() }),

  /** Serveur de l'API en service. */
  host: async () => ({ host: hostnameOf(await hosts.rewrite('https://api.movix.men/')) }),

  /** Adresse du moment, pour une connexion que la page ouvre elle-même. */
  address: async (b) => ({ url: await currentUrl(String(b.url)) }),

  /** Une ligne JSON par route qui a répondu. */
  sources: async (b, res) => {
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    extractor.warmUp();
    await loadSources(b, (list) => res.write(`${JSON.stringify(list)}\n`));
    res.end();
  },

  embedTypes: async (b) => extractor.embedTypes(b.urls || []),

  extract: async (b) => {
    // Seuls ces deux hébergeurs passent par QuickJS : 1 Mo à charger, une fois.
    if (/(^|\.)(fsvid|vidzy)\./.test(hostnameOf(String(b.url)) || '')) await loadSandbox();
    const r = await extractor.extract(String(b.url), b.timeoutMs || 25000);
    log('info', 'extract', `${hostnameOf(r.embedUrl)} : ${r.url ? 'ok' : r.error} en ${r.elapsedMs} ms`);
    return r;
  },

  voltaflux: async (b) => ({ url: await resolveVoltaflux(b.request, String(b.deviceId || 'webos')) }),

  probe: async (b) => {
    const out: any = {};
    await Promise.all((b.items || []).map(async (i: any) => (out[i.id] = await probe(i.url, i.headers || {}, i.kind, b.timeoutMs || 3500))));
    return out;
  },

  open: async (b, _res, prefix) => ({ path: openMedia(prefix, String(b.url), b.headers || {}, b.kind !== 'file') }),

  subtitles: async (b) => {
    const res = await fetchAll({ url: String(b.url), headers: { 'User-Agent': 'Movix/1.0', ...(b.headers || {}) }, timeoutMs: 15000, cookies: new CookieJar() }, 8 * 1024 * 1024);
    if (res.status < 200 || res.status >= 300) throw new Error(`HTTP ${res.status}`);
    return { text: decodeSubtitles(res.data) };
  },
};

export interface ServerInfo {
  port: number;
  token: string;
}
let running: Promise<ServerInfo> | null = null;

export function startServer(port = 0, fixedToken?: string): Promise<ServerInfo> {
  lastRequest = Date.now();
  if (running) return running;
  const token = fixedToken || crypto.randomBytes(18).toString('hex');
  setUrlRewriter(hosts);
  const prefix = `/${token}`;
  const server = http.createServer((req, res) => {
    const url = req.url || '';
    if (!url.startsWith(`${prefix}/`)) {
      res.writeHead(404);
      res.end();
      return;
    }
    lastRequest = Date.now();
    res.setHeader('Access-Control-Allow-Origin', '*');
    if (req.method === 'OPTIONS') {
      res.writeHead(204, { 'Access-Control-Allow-Methods': 'GET, HEAD, POST', 'Access-Control-Allow-Headers': 'Range, Content-Type', 'Access-Control-Max-Age': '600' });
      res.end();
      return;
    }
    const route = url.slice(prefix.length);
    if (route.startsWith('/m/')) {
      serveMedia(prefix, route, req, res).catch((e) => log('warn', 'media', errorMessage(e)));
      return;
    }
    const trailer = /^\/trailer\/([\w-]{6,20})(\?banner)?$/.exec(route);
    if (trailer) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(trailerPage(trailer[1], !!trailer[2]));
      return;
    }
    const handler = handlers[route.slice(1)];
    if (!handler || req.method !== 'POST') {
      res.writeHead(404);
      res.end();
      return;
    }
    readJson(req)
      .then((body) => handler(body, res, prefix))
      .then(
        (result) => {
          if (res.headersSent) return;
          res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
          res.end(JSON.stringify(result));
        },
        (e) => {
          log('debug', 'server', `${route} : ${errorMessage(e)}`);
          if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' });
          res.end(JSON.stringify({ error: errorMessage(e) }));
        },
      );
  });
  running = new Promise((resolve, reject) => {
    server.once('error', (e) => {
      running = null;
      reject(e);
    });
    server.listen(port, '127.0.0.1', () => resolve({ port: (server.address() as AddressInfo).port, token }));
  });
  return running;
}

/**
 * Page de la bande-annonce : YouTube refuse un lecteur intégré sans page d'origine en http.
 * Elle dit à l'appli quand la vidéo joue (`movix:playing`, `movix:ended`, `movix:failed`) et lui
 * obéit (`toggle`, `{ seek }`). Appli quittée ou télé en veille : pause, sans reprise au retour, sauf
 * derrière l'accueil. [banner] : muette, derrière l'accueil.
 */
export function trailerPage(key: string, banner = false): string {
  const params = `enablejsapi=1&autoplay=1&rel=0&playsinline=1&controls=0&iv_load_policy=3&disablekb=1${banner ? '&mute=1&start=10' : ''}`;
  return `<!doctype html><meta charset="utf-8"><meta name="referrer" content="origin"><style>html,body,iframe{margin:0;width:100%;height:100%;border:0;background:#000;overflow:hidden}</style><iframe id="v" src="https://www.youtube.com/embed/${key}?${params}" allow="autoplay; encrypted-media"></iframe><script>
var v=document.getElementById('v'),time=0,state=-1;
function yt(m){v.contentWindow.postMessage(JSON.stringify(m),'https://www.youtube.com')}
function away(){if(document.hidden)yt({event:'command',func:'pauseVideo',args:[]});${banner ? "else yt({event:'command',func:'playVideo',args:[]})" : ''}}
document.addEventListener('visibilitychange',away);
var hello=setInterval(function(){yt({event:'listening',id:1})},400);
v.onload=function(){yt({event:'listening',id:1})};
addEventListener('message',function(e){
  if(e.source===parent){
    if(e.data&&e.data.seek)yt({event:'command',func:'seekTo',args:[Math.max(0,time+e.data.seek),true]});
    if(e.data==='toggle')yt({event:'command',func:state===1?'pauseVideo':'playVideo',args:[]});
    return;
  }
  if(e.origin!=='https://www.youtube.com')return;
  var m;try{m=JSON.parse(e.data)}catch(x){return}
  clearInterval(hello);
  if(m.event==='onError')parent.postMessage('movix:failed','*');
  var i=m.info||{};
  if(typeof i.currentTime==='number')time=i.currentTime;
  var s=m.event==='onStateChange'?m.info:i.playerState;
  if(typeof s==='number'&&s!==state){state=s;if(s===1&&document.hidden)away();if(s===1)parent.postMessage('movix:playing','*');if(s===0)parent.postMessage('movix:ended','*')}
});
</script>`;
}
