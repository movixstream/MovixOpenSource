import * as crypto from 'crypto';
import { URL } from 'url';
import { Lang, Source, SourceRequest, Subtitle } from '../shared/types';
import { fetchAll, text } from './http';
import { SIGNED_USER_AGENT } from './mediaHeaders';
import { languageOf, makeSource } from './parsers';
import { Headers, errorMessage, log } from './util';

/**
 * Nos propres vidéos (port de `VodixSources.kt`) : codes donnés par la Main
 * API, puis défi à résoudre chez Vodix contre l'adresse du manifeste.
 */
const SITE = 'https://movix.luxe';
const GATE: Headers = { Origin: SITE, 'User-Agent': SIGNED_USER_AGENT };
export const PLAY: Headers = { Referer: `${SITE}/`, 'User-Agent': SIGNED_USER_AGENT };
const MAX_SOURCES = 8;

interface Listed {
  code: string;
  quality: string | null;
  language: string | null;
  label: string | null;
}
class Refused extends Error {
  constructor(readonly code: number) {
    super(`HTTP ${code}`);
  }
}

const str = (v: any): string | null => (typeof v === 'string' && v.trim() ? v.trim() : null);
const RANKS = ['MULTI', 'VFF', 'TRUEFRENCH', 'VF', 'FRENCH', 'VFQ', 'VOSTFR', 'VO'];
const rankOf = (l: string | null) => {
  const i = RANKS.indexOf((l || '').toUpperCase());
  return i < 0 ? RANKS.length : i;
};

export function heightOf(quality: string | null): number {
  const q = (quality || '').toLowerCase();
  if (/2160|4k|uhd/.test(q)) return 2160;
  const m = /(\d{3,4})p/.exec(q);
  return m ? Number(m[1]) : 0;
}

export function vodixLanguage(raw: string | null): Lang {
  const l = (raw || '').trim().toUpperCase();
  if (!l) return 'UNKNOWN';
  return ['MULTI', 'VFF', 'TRUEFRENCH', 'VF', 'FRENCH', 'VFQ', 'VFI'].indexOf(l) >= 0 ? 'VF' : languageOf(l);
}

export function parseList(root: any): { base: string; listed: Listed[] } | null {
  const base = root && str(root.base);
  if (!base || !Array.isArray(root.sources)) return null;
  const listed: Listed[] = root.sources
    .filter((s: any) => s && /^[A-Za-z0-9_-]{4,64}$/.test(String(s.code)))
    .map((s: any) => ({ code: String(s.code), quality: str(s.quality), language: str(s.language), label: str(s.label) }));
  listed.sort((a, b) => heightOf(b.quality) - heightOf(a.quality) || rankOf(a.language) - rankOf(b.language));
  return listed.length ? { base, listed } : null;
}

/** Adresse de [path] sur l'hôte de [base] ; erreur si elle mène ailleurs. */
function sameOrigin(base: string, path: string): string {
  const u = new URL(path, base);
  if (u.origin !== new URL(base).origin) throw new Error('adresse Vodix invalide');
  return u.href;
}

/**
 * Premier nombre dont le SHA-256 de « défi:nombre » commence par [bits] zéros.
 * Par tranches : la vidéo en cours passe par ce même processus.
 */
export function solve(challenge: string, bits: number): Promise<string> {
  const want = Math.min(32, Math.max(0, bits | 0));
  if (!want) return Promise.resolve('0');
  const limit = Math.pow(2, 32 - want);
  return new Promise((resolve) => {
    let nonce = 0;
    const slice = () => {
      const until = Date.now() + 25;
      while (Date.now() < until) {
        for (let i = 0; i < 200; i++, nonce++) {
          if (crypto.createHash('sha256').update(`${challenge}:${nonce}`).digest().readUInt32BE(0) < limit) return resolve(String(nonce));
        }
      }
      setImmediate(slice);
    };
    slice();
  });
}

async function json(url: string, headers: Headers, body?: any): Promise<any> {
  const res = await fetchAll({
    url,
    method: body ? 'POST' : 'GET',
    headers: body ? { ...headers, 'Content-Type': 'application/json' } : headers,
    body: body ? JSON.stringify(body) : null,
    timeoutMs: 15000,
  });
  if (res.status < 200 || res.status >= 300) throw new Refused(res.status);
  return JSON.parse(text(res));
}

const CODES: { [k: string]: string } = {
  fre: 'fr', fra: 'fr', eng: 'en', spa: 'es', ita: 'it', ger: 'de', deu: 'de', por: 'pt', ara: 'ar', jpn: 'ja', kor: 'ko',
};
const NAMES: { [k: string]: string } = {
  fr: 'Français', en: 'Anglais', es: 'Espagnol', it: 'Italien', de: 'Allemand', pt: 'Portugais', ar: 'Arabe', ja: 'Japonais', ko: 'Coréen',
};

export function parseSubtitles(manifest: string, lists: any[], language: string | null): Subtitle[] {
  const subs: Subtitle[] = [];
  for (const l of lists) {
    for (const t of Array.isArray(l) ? l : []) {
      if (!t || !str(t.url) || t.format === 'bitmap') continue;
      const url = new URL(t.url, manifest);
      if (url.host !== new URL(manifest).host) continue;
      const raw = (str(t.language) || '').toLowerCase();
      const lang = CODES[raw] || (/^[a-z]{2,3}$/.test(raw) ? raw : 'und');
      const forced = t.forced === true;
      const name = NAMES[lang] || (lang === 'und' ? 'Sous-titres' : lang.toUpperCase());
      const base = forced ? `${name} forcés` : name;
      const own = str(t.label) || '';
      const useful = own && !/^sous-titres?\s*\d*$/i.test(own) && own.toLowerCase() !== name.toLowerCase();
      subs.push({ url: url.href, lang, forced, label: useful ? `${base} · ${own.slice(0, 40)}` : base, format: 'vtt', headers: PLAY, isDefault: false });
    }
  }
  const order = (s: Subtitle) => (s.lang === 'fr' ? 0 : 2) + (s.forced ? 1 : 0);
  subs.sort((a, b) => order(a) - order(b));
  const french = subs.filter((s) => s.lang === 'fr');
  const original = ['VO', 'VOSTFR'].indexOf((language || '').trim().toUpperCase()) >= 0;
  const wanted = original ? french.filter((s) => !s.forced)[0] || french[0] : french.filter((s) => s.forced)[0];
  if (wanted) wanted.isDefault = true;
  return subs;
}

async function open(base: string, item: Listed): Promise<Source> {
  const gate = await json(sameOrigin(base, `/e/${item.code}/challenge`), GATE);
  if (!str(gate.challenge) || !str(gate.url)) throw new Error('défi illisible');
  const nonce = await solve(gate.challenge, Number(gate.bits) || 0);
  const answer = await json(sameOrigin(base, gate.url), GATE, { challenge: gate.challenge, nonce });
  if (!str(answer.url)) throw new Error('réponse sans adresse de lecture');
  const manifest = sameOrigin(base, answer.url);
  const lists = await Promise.all(['subtitles.json', 'external-subtitles'].map((n) => json(new URL(n, manifest).href, PLAY).catch(() => null)));
  const upper = (item.language || '').trim().toUpperCase();
  return makeSource({
    provider: 'VODIX',
    label: item.label ? `Vodix ${item.label}` : ['Vodix', item.quality, item.language].filter(Boolean).join(' '),
    language: vodixLanguage(item.language),
    langTag: upper === 'VFQ' ? upper : null,
    shownLang: upper === 'MULTI' ? upper : null,
    quality: item.quality,
    host: 'vodix',
    streamUrl: manifest,
    headers: PLAY,
    subtitles: parseSubtitles(manifest, lists, item.language),
  });
}

/** Coupure ou erreur 5xx passagère : un seul nouvel essai. Pas après un refus net. */
async function openWithRetry(base: string, item: Listed): Promise<Source | null> {
  const started = Date.now();
  for (let attempt = 0; ; attempt++) {
    try {
      return await open(base, item);
    } catch (e) {
      const refused = e instanceof Refused && e.code < 500;
      if (attempt || refused || Date.now() - started > 5000) {
        log('warn', 'vodix', `${item.code} ignorée : ${errorMessage(e)}`);
        return null;
      }
      await new Promise((r) => setTimeout(r, 600));
    }
  }
}

export async function loadVodix(req: SourceRequest, getJson: (path: string) => Promise<any>): Promise<Source[]> {
  const path = req.type === 'tv' ? `api/vodix/tv/${req.tmdbId}/${req.season || 1}/${req.episode || 1}` : `api/vodix/movie/${req.tmdbId}`;
  const parsed = parseList(await getJson(path));
  if (!parsed) return [];
  const all = await Promise.all(parsed.listed.slice(0, MAX_SOURCES).map((item) => openWithRetry(parsed.base, item)));
  return all.filter(Boolean) as Source[];
}
