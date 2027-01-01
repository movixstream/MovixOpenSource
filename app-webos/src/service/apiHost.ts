import { URL } from 'url';
import { Transport, UrlRewriter, fetchAll, leavesHost, request, text } from './http';
import { log } from './util';

/**
 * Domaine actuel de la Main API, comme `ApiHost.kt` : rentry.co/movix donne un
 * miroir, son `address.json` la liste des domaines actifs. Les FAI bloquent
 * les anciens : on garde le premier `api.<domaine>` qui répond en HTTPS. Un
 * domaine qui redirige vers un autre est écarté : la clé VIP et le jeton ne
 * suivent pas la redirection.
 *
 * Ces listes ne font qu'ordonner les domaines connus (ceux du projet, plus ceux
 * acceptés sur la télé). Un domaine inconnu ne sert qu'une fois accepté.
 */
const CANONICAL_DOMAIN = 'movix.men';
const RESOLVER_HOSTS = ['movix.online'];
/** Domaines du projet, les mêmes sur Android TV et Apple TV. Un domaine abandonné doit en sortir. */
const OFFICIAL_DOMAINS = ['movix.ninja', 'movix.tokyo', 'movix.miami', 'movix.dog', 'movix.luxe', 'movix.men', 'movix.fun', 'movix.show', 'movix.date', 'movix.chat', 'movix.golf', 'movix.cloud', 'movix.cash'];
/** Nom en ASCII simple : montré tel quel, il ne peut pas en imiter un autre. */
const PLAIN_DOMAIN = /^(?!.*xn--)[a-z0-9-]+(\.[a-z0-9-]+)+$/;
const PROBE_MS = 8000;

export class ApiHostResolver implements UrlRewriter {
  private host: string | null;
  private job: Promise<string> | null = null;

  /** Domaine inconnu annoncé quand aucun domaine connu ne l'est plus : la page demande s'il faut l'accepter. */
  proposed: string | null = null;

  /** [saved] : domaine gardé d'une séance à l'autre ; [save] l'écrit. [accepted] : domaines acceptés par la personne. [transport] : remplacé dans les tests. */
  constructor(saved: string | null, private readonly save: (host: string) => void, private readonly transport?: Transport, private accepted: string[] = []) {
    this.host = saved && this.trusted(saved.replace(/^api\./, '')) ? saved : null;
  }

  private trusted(domain: string): boolean {
    return OFFICIAL_DOMAINS.indexOf(domain) >= 0 || this.accepted.indexOf(domain) >= 0;
  }

  /** Domaines acceptés, gardés par la page. */
  trust(accepted: string[]): void {
    this.accepted = accepted.filter((d) => PLAIN_DOMAIN.test(d));
    if (this.proposed && this.trusted(this.proposed)) {
      this.host = `api.${this.proposed}`;
      this.save(this.host);
      this.proposed = null;
    }
  }

  /** Adresse principale du site d'après movix.online, parmi les domaines connus ; `null` s'il ne répond pas. */
  async site(): Promise<string | null> {
    if (site && Date.now() < site.until) return site.domain;
    const domain = (await activeDomains(false, this.transport)).filter((d) => this.trusted(d))[0];
    if (domain) site = { domain, until: Date.now() + 10 * 60 * 1000 };
    return domain || null;
  }

  owns(url: string): boolean {
    return subdomainOf(url) !== null;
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
    const active = await activeDomains(true, this.transport);
    const known = active.concat(OFFICIAL_DOMAINS, this.accepted).filter((d, i, all) => this.trusted(d) && all.indexOf(d) === i && `api.${d}` !== exclude);
    const found = await this.firstAnswering(known);
    // Une adresse encore annoncée répond : rien à demander.
    if (!found || (active.length && !active.some((d) => this.trusted(d)))) {
      this.proposed = await this.firstAnswering(active.filter((d) => !this.trusted(d) && PLAIN_DOMAIN.test(d)));
    }
    const chosen = `api.${found || CANONICAL_DOMAIN}`;
    log('info', 'api', `domaine de l'API : ${chosen}`);
    this.host = chosen;
    this.save(chosen);
    return chosen;
  }

  /** Essayés tous ensemble ; rend le premier de la liste qui répond, dès que ceux d'avant ont échoué. */
  private async firstAnswering(domains: string[]): Promise<string | null> {
    const tries = domains.map((d) => answers(`api.${d}`, this.transport));
    for (let i = 0; i < tries.length; i++) if (await tries[i]) return domains[i];
    return null;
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

async function get(url: string, transport?: Transport): Promise<string | null> {
  try {
    const res = await fetchAll({ url, timeoutMs: PROBE_MS }, 1024 * 1024, transport);
    return res.status >= 200 && res.status < 300 ? text(res) : null;
  } catch (e) {
    return null;
  }
}

/** L'hôte répond, sans renvoyer vers un autre domaine. */
async function answers(host: string, transport?: Transport): Promise<boolean> {
  try {
    const url = `https://${host}/`;
    const res = await request({ url, method: 'HEAD', timeoutMs: PROBE_MS, followRedirects: false, direct: true }, transport);
    res.body.on('error', () => {});
    res.body.resume();
    return !leavesHost(url, res);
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
/** [rentry] : demander d'abord à la page rentry s'il existe un autre miroir. */
async function activeDomains(rentry = true, transport?: Transport): Promise<string[]> {
  const page = rentry ? await get('https://rentry.co/movix', transport) : null;
  const mirrors = RESOLVER_HOSTS.slice();
  const mirror = page && mirrorFromRentry(page);
  if (mirror && mirrors.indexOf(mirror) < 0) mirrors.unshift(mirror);
  for (const host of mirrors) {
    const body = await get(`https://${host}/address.json`, transport);
    const list = body ? domainsFromAddress(body) : [];
    if (list.length) return list;
  }
  return [];
}
