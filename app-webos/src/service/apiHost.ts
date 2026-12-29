import { URL } from 'url';
import { UrlRewriter, fetchAll, request, text } from './http';
import { log } from './util';

/**
 * Domaine actuel de la Main API, comme `ApiHost.kt` : rentry.co/movix donne un
 * miroir, son `address.json` la liste des domaines actifs. Les FAI bloquent
 * les anciens : on garde le premier `api.<domaine>` qui répond en HTTPS.
 */
const CANONICAL_DOMAIN = 'movix.men';
const RESOLVER_HOSTS = ['movix.online'];
const FALLBACK_DOMAINS = ['movix.miami', 'movix.dog', 'movix.luxe', 'movix.college', 'movix.men', 'movix.fun', 'movix.cash'];
const PROBE_MS = 8000;

export class ApiHostResolver implements UrlRewriter {
  private host: string | null;
  private job: Promise<string> | null = null;

  /** [saved] : domaine gardé d'une séance à l'autre ; [save] l'écrit. */
  constructor(saved: string | null, private readonly save: (host: string) => void) {
    this.host = saved;
  }

  /** `https://api.movix.men/…` pour le domaine actuel ; toute autre adresse est rendue telle quelle. */
  async rewrite(url: string): Promise<string> {
    const sub = subdomainOf(url);
    if (sub === null) return url;
    return onDomain(url, sub, this.host || (await this.resolve(null)));
  }

  async retry(url: string): Promise<string | null> {
    const u = new URL(url);
    if (!this.host) return null;
    const domain = this.host.replace(/^api\./, '');
    if (!u.hostname.endsWith(`.${domain}`)) return null;
    const failed = this.host;
    const next = await this.resolve(failed);
    if (next === failed) return null;
    return onDomain(url, u.hostname.slice(0, -domain.length - 1), next);
  }

  private resolve(exclude: string | null): Promise<string> {
    if (this.host && this.host !== exclude) return Promise.resolve(this.host);
    if (!this.job) {
      this.job = this.search(exclude);
      const clear = () => {
        this.job = null;
      };
      this.job.then(clear, clear);
    }
    return this.job;
  }

  private async search(exclude: string | null): Promise<string> {
    const domains = await activeDomains();
    for (const d of FALLBACK_DOMAINS) if (domains.indexOf(d) < 0) domains.push(d);
    let chosen = `api.${CANONICAL_DOMAIN}`;
    for (const d of domains) {
      const host = `api.${d}`;
      if (host !== exclude && (await answers(host))) {
        chosen = host;
        break;
      }
    }
    log('info', 'api', `domaine de l'API : ${chosen}`);
    this.host = chosen;
    this.save(chosen);
    return chosen;
  }
}

/** `https://api.movix.men/x` → `api` ; `null` pour un autre domaine. */
export function subdomainOf(url: string): string | null {
  const m = /^https:\/\/([a-z0-9.-]+)\.movix\.men(?=[/?#:]|$)/i.exec(url);
  return m ? m[1].toLowerCase() : null;
}

function onDomain(url: string, sub: string, apiHost: string): string {
  const u = new URL(url);
  u.hostname = `${sub}.${apiHost.replace(/^api\./, '')}`;
  return u.href;
}

async function get(url: string): Promise<string | null> {
  try {
    const res = await fetchAll({ url, timeoutMs: PROBE_MS }, 1024 * 1024);
    return res.status >= 200 && res.status < 300 ? text(res) : null;
  } catch (e) {
    return null;
  }
}

async function answers(host: string): Promise<boolean> {
  try {
    const res = await request({ url: `https://${host}/`, method: 'HEAD', timeoutMs: PROBE_MS, followRedirects: false });
    res.body.on('error', () => {});
    res.body.resume();
    return true;
  } catch (e) {
    return false;
  }
}

/** Premier lien de la page rentry qui n'est pas rentry lui-même. */
export function mirrorFromRentry(html: string): string | null {
  const article = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(html);
  const scope = article ? article[1] : html;
  const link = /href=["']https?:\/\/([^/"'\s?#]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = link.exec(scope))) {
    const host = m[1].toLowerCase();
    if (!host.endsWith('rentry.co') && host.indexOf('.') > 0) return host;
  }
  return null;
}

/** Domaines de `address.json` : le principal en tête, puis les actifs. */
export function domainsFromAddress(body: string): string[] {
  let root: any;
  try {
    root = JSON.parse(body);
  } catch (e) {
    return [];
  }
  const urls = [root && root.primary].concat(Array.isArray(root && root.active) ? root.active : []).map((o: any) => o && o.url);
  const out: string[] = [];
  for (const url of urls) {
    try {
      const host = new URL(String(url)).hostname.replace(/^www\./, '');
      if (host && out.indexOf(host) < 0) out.push(host);
    } catch (e) {
      // Adresse illisible : ignorée.
    }
  }
  return out;
}

let site: { domain: string; until: number } | null = null;
/** Adresse principale du site d'après movix.online ; `null` s'il ne répond pas. */
export async function siteDomain(): Promise<string | null> {
  if (site && Date.now() < site.until) return site.domain;
  const domain = (await activeDomains(false))[0];
  if (domain) site = { domain, until: Date.now() + 10 * 60 * 1000 };
  return domain || null;
}

/** [rentry] : demander d'abord à la page rentry s'il existe un autre miroir. */
async function activeDomains(rentry = true): Promise<string[]> {
  const page = rentry ? await get('https://rentry.co/movix') : null;
  const mirrors = RESOLVER_HOSTS.slice();
  const mirror = page && mirrorFromRentry(page);
  if (mirror && mirrors.indexOf(mirror) < 0) mirrors.unshift(mirror);
  for (const host of mirrors) {
    const body = await get(`https://${host}/address.json`);
    const list = body ? domainsFromAddress(body) : [];
    if (list.length) return list;
  }
  return [];
}
