import { MediaType, Subtitle } from '../../shared/types';
import { uiLang } from './i18n';
import { getJson } from './service';

export interface Cue {
  start: number;
  end: number;
  text: string;
}
const seconds = (h: string | undefined, m: string, s: string) => Number(h || 0) * 3600 + Number(m) * 60 + Number(s.replace(',', '.'));
const clean = (s: string) =>
  s
    .replace(/<[^>]*>|\{\\[^}]*\}/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&lrm;|&rlm;/g, '').replace(/&amp;/g, '&')
    .trim();

/** SRT et WebVTT. */
export function parseSubtitles(text: string): Cue[] {
  const cues: Cue[] = [];
  for (const block of text.replace(/\r\n?/g, '\n').split(/\n\s*\n/)) {
    const lines = block.split('\n');
    const i = lines.findIndex((l) => l.indexOf('-->') > 0);
    if (i < 0) continue;
    const m = /(?:(\d+):)?(\d+):(\d+(?:[.,]\d+)?)\s*-->\s*(?:(\d+):)?(\d+):(\d+(?:[.,]\d+)?)/.exec(lines[i]);
    const body = clean(lines.slice(i + 1).join('\n'));
    if (m && body) cues.push({ start: seconds(m[1], m[2], m[3]), end: seconds(m[4], m[5], m[6]), text: body });
  }
  return cues.sort((a, b) => a.start - b.start);
}
export function textAt(cues: Cue[], time: number, say: (text: string) => string = (x) => x): string {
  let lo = 0;
  let hi = cues.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].start <= time) lo = mid + 1;
    else hi = mid;
  }
  // Plusieurs répliques peuvent se chevaucher.
  return cues.slice(Math.max(0, lo - 6), lo).filter((c) => c.end > time).map((c) => say(c.text)).join('\n');
}

const MARK = '\n\n||||\n\n';
async function translateText(text: string, to: string): Promise<string> {
  const r = await getJson(`https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=${to}&dt=t`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=utf-8' }, body: `q=${encodeURIComponent(text)}`, timeoutMs: 15000,
  });
  return ((r && r[0]) || []).map((x: any) => (x && x[0]) || '').join('');
}
/** Traduit des répliques par paquets ; [done] reçoit chaque paquet prêt (original → traduction). */
export async function translate(texts: string[], to: string, alive: () => boolean, done: (pairs: Array<[string, string]>) => void): Promise<void> {
  const batches: string[][] = [[]];
  let size = 0;
  texts.forEach((x) => {
    if (size + x.length > 1800) {
      batches.push([]);
      size = 0;
    }
    batches[batches.length - 1].push(x);
    size += x.length + MARK.length;
  });
  const work = async () => {
    for (let b = batches.shift(); b && alive(); b = batches.shift()) {
      try {
        let out = (await translateText(b.join(MARK), to)).split(/\s*\|{4}\s*/);
        // Séparateurs perdus par le traducteur : réplique par réplique.
        if (out.length !== b.length) {
          out = [];
          for (const one of b) out.push(await translateText(one, to));
        }
        if (alive()) done(b.map((x, i) => [x, out[i].trim() || x] as [string, string]));
      } catch (e) {
        // Le texte d'origine reste affiché.
      }
    }
  };
  await Promise.all([work(), work(), work()]);
}

const CODES: { [k: string]: string } = {
  fre: 'fr', fra: 'fr', french: 'fr', 'français': 'fr', eng: 'en', english: 'en', ger: 'de', deu: 'de', spa: 'es', ita: 'it', por: 'pt', pob: 'pt',
  dut: 'nl', nld: 'nl', ara: 'ar', rus: 'ru', tur: 'tr', pol: 'pl', jpn: 'ja', kor: 'ko', chi: 'zh', zho: 'zh', rum: 'ro', ron: 'ro',
};
export function langOf(raw: string | null | undefined): string {
  const head = (raw || '').toLowerCase().split(/[-_ (,]/)[0];
  return CODES[head] || head;
}
const text = (o: any, k: string): string | null => (typeof o[k] === 'string' && o[k].trim() ? o[k] : null);
const textual = (f: string) => f === 'srt' || f === 'vtt';

async function shegu(type: MediaType, id: number, s?: number, e?: number): Promise<Subtitle[]> {
  const r = await getJson(`https://subs.wing.st/subtitles?type=${type}&tmdb=${id}${type === 'tv' ? `&season=${s}&episode=${e}` : ''}`, { headers: { 'User-Agent': 'Movix/1.0' }, timeoutMs: 12000 });
  return ((r && r.subtitles) || [])
    .map((o: any) => ({ url: text(o, 'url'), lang: langOf(text(o, 'language')), label: text(o, 'display') || text(o, 'language'), format: (text(o, 'type') || 'srt').toLowerCase(), source: 'Shegu' }))
    .filter((o: any) => o.url && o.lang && textual(o.format));
}
async function openSubtitles(imdb: string | null, s?: number, e?: number): Promise<Subtitle[]> {
  if (!imdb) return [];
  const id = imdb.replace(/^tt/, '');
  const r = await getJson(`https://rest.opensubtitles.org/search/${s ? `episode-${e}/imdbid-${id}/season-${s}` : `imdbid-${id}`}`, { headers: { 'User-Agent': 'Movix/1.0' }, timeoutMs: 12000 });
  return (Array.isArray(r) ? r : [])
    .map((o: any) => ({
      url: text(o, 'SubDownloadLink')!, lang: langOf(text(o, 'ISO639') || text(o, 'SubLanguageID')), label: text(o, 'SubFileName') || text(o, 'MovieReleaseName') || '',
      format: (text(o, 'SubFormat') || 'srt').toLowerCase(), source: 'OpenSubtitles', downloads: Number(o.SubDownloadsCnt) || 0,
    }))
    .filter((o) => o.url && o.lang && textual(o.format));
}
/** Sous-titres cherchés en ligne : langue de l'appli, français, anglais, puis les autres ; les plus téléchargés d'abord. */
export async function searchSubtitles(type: MediaType, id: number, imdb: string | null, s?: number, e?: number): Promise<Subtitle[]> {
  const none = (): Subtitle[] => [];
  const found = await Promise.all([shegu(type, id, s, e).catch(none), openSubtitles(imdb, s, e).catch(none)]);
  const first = [uiLang() as string, 'fr', 'en'];
  const rank = (x: Subtitle) => (first.indexOf(x.lang) + 4) % 4;
  const order = (x: Subtitle) => (first.indexOf(x.lang) < 0 ? 9 : rank(x));
  return found[0].concat(found[1]).sort((a, b) => order(a) - order(b) || (b.downloads || 0) - (a.downloads || 0));
}
