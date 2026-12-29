import * as dns from 'dns';
import * as https from 'https';
import * as net from 'net';
import { secureContext } from './ca';
import { errorMessage, log } from './util';

/**
 * Toutes les résolutions passent par le DNS chiffré de Cloudflare, comme sur
 * l'appli Android TV (`CloudflareDns.kt`) : les FAI bloquent des domaines
 * Movix et des CDN de lecture par leur DNS.
 *
 * - 1.1.1.1 écrit en dur : aucune résolution du système pour le joindre.
 * - Réseau qui coupe Cloudflare : DNS du système pendant 60 s.
 * - Nom inconnu de Cloudflare (réseau local) : DNS du système pour ce nom.
 * - IPv4 seulement quand l'hôte en a une : les jetons de lecture sont liés à
 *   l'IP qui les a demandés, tout doit sortir par la même famille.
 */
const PAUSE_MS = 60000;
const CACHE_MS = 120000;
const SERVERS = ['1.1.1.1', '1.0.0.1'];

interface Cached {
  addresses: string[];
  expires: number;
}
const cache = new Map<string, Cached>();
const pending = new Map<string, Promise<string[]>>();
let pausedUntil = 0;

let agent: https.Agent | null = null;

/** Cloudflare a répondu, mais ne connaît pas ce nom. */
class UnknownName extends Error {}

function query(server: string, name: string, type: 'A' | 'AAAA'): Promise<string[]> {
  return new Promise((resolve, reject) => {
    if (!agent) agent = new https.Agent({ keepAlive: true, maxSockets: 4, secureContext: secureContext() } as any);
    const req = https.request(
      {
        host: server,
        servername: 'cloudflare-dns.com',
        path: `/dns-query?name=${encodeURIComponent(name)}&type=${type}`,
        headers: { Host: 'cloudflare-dns.com', Accept: 'application/dns-json' },
        agent,
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (c: Buffer) => chunks.push(c));
        res.on('error', reject);
        res.on('end', () => {
          try {
            if (res.statusCode !== 200) throw new Error(`DNS HTTP ${res.statusCode}`);
            const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const wanted = type === 'A' ? 1 : 28;
            const list = (body.Answer || []).filter((a: any) => a.type === wanted && net.isIP(a.data)).map((a: any) => String(a.data));
            if (!list.length && body.Status !== 0) throw new UnknownName(name);
            resolve(list);
          } catch (e) {
            reject(e);
          }
        });
      },
    );
    req.setTimeout(4000, () => req.destroy(new Error('DNS : délai dépassé')));
    req.on('error', reject);
    req.end();
  });
}

async function cloudflare(name: string): Promise<string[]> {
  let failure: unknown;
  for (const server of SERVERS) {
    try {
      const v4 = await query(server, name, 'A');
      if (v4.length) return v4;
      const v6 = await query(server, name, 'AAAA');
      if (v6.length) return v6;
      throw new UnknownName(name);
    } catch (e) {
      if (e instanceof UnknownName) throw e;
      failure = e;
    }
  }
  throw failure;
}

function system(name: string): Promise<string[]> {
  return new Promise((resolve, reject) => {
    dns.lookup(name, { all: true }, (err, list) => {
      if (err) return reject(err);
      const v4 = list.filter((a) => a.family === 4).map((a) => a.address);
      resolve(v4.length ? v4 : list.map((a) => a.address));
    });
  });
}

async function resolveNow(name: string): Promise<string[]> {
  if (Date.now() >= pausedUntil) {
    try {
      const addresses = await cloudflare(name);
      if (cache.size > 512) cache.clear();
      cache.set(name, { addresses, expires: Date.now() + CACHE_MS });
      return addresses;
    } catch (e) {
      if (!(e instanceof UnknownName)) {
        pausedUntil = Date.now() + PAUSE_MS;
        log('warn', 'dns', `Cloudflare injoignable, DNS du système pendant 60 s : ${errorMessage(e)}`);
      }
    }
  }
  return system(name);
}

export function resolveHost(host: string): Promise<string[]> {
  const name = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (net.isIP(name)) return Promise.resolve([name]);
  if (name === 'localhost' || name.endsWith('.local')) return system(name);
  const hit = cache.get(name);
  if (hit && Date.now() < hit.expires) return Promise.resolve(hit.addresses);
  let job = pending.get(name);
  if (!job) {
    job = resolveNow(name);
    pending.set(name, job);
    const clear = () => pending.delete(name);
    job.then(clear, clear);
  }
  return job;
}

/** Même signature que `dns.lookup`, pour les agents HTTP de Node. */
export function lookup(host: string, options: any, callback?: any): void {
  const cb = typeof options === 'function' ? options : callback;
  const all = options && typeof options === 'object' && options.all;
  resolveHost(host).then(
    (list) => {
      if (!list.length) return cb(new Error(`Nom introuvable : ${host}`));
      if (all) cb(null, list.map((address) => ({ address, family: net.isIP(address) })));
      else cb(null, list[0], net.isIP(list[0]));
    },
    (e) => cb(e),
  );
}
