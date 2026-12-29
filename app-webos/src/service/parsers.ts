import { Lang, Provider, Source, StreamKind, Subtitle } from '../shared/types';
import { SIGNED_USER_AGENT } from './mediaHeaders';
import { Headers, hostnameOf } from './util';

/**
 * Lecture des réponses des routes de sources (port de `SourceParsers.kt`).
 * Tolérant : un champ absent ou d'un autre type donne une liste vide.
 */
export const PROVIDER_LABELS: { [p in Provider]: string } = {
  LINKS: 'Movix', COFLIX: 'Multi', OMEGA: 'Omega', PURSTREAM: 'Bravo', FSTREAM: 'FStream', WIFLIX: 'Lynx', J1F: '1J1F',
  SWIFTFLOW: 'SwiftFlow', SWIFTFLUX: 'SwiftFlux', VOLTAFLUX: 'MiamMiam', VIPER: 'Viper', KISSKH: 'KissKH', VOX: 'Vox',
  ANIME: 'Anime', VODIX: 'Vodix',
};

const HOSTER_LABELS: { [id: string]: string } = {
  voe: 'Voe', vidmoly: 'Vidmoly', uqload: 'Uqload', sibnet: 'Sibnet', veev: 'Veev', doodstream: 'DoodStream', darkibox: 'Darkibox',
  dropload: 'Dropload', fsvid: 'Fsvid', lulustream: 'LuluStream', vidara: 'Vidara', seekstreaming: 'SeekStreaming', smoothpre: 'SmoothPre',
  minochinos: 'Minochinos', vidzy: 'Vidzy', supervideo: 'Supervideo', oneupload: 'OneUpload',
};
const HOSTS = [
  'voe', 'vidmoly', 'vidzy', 'uqload', 'sibnet', 'veev', 'doodstream', 'dood', 'lulustream', 'lulu', 'vidara', 'seekstreaming',
  'smoothpre', 'minochinos', 'darkibox', 'supervideo', 'dropload', 'oneupload', 'fsvid',
];
const FILE_HOSTS = ['uqload', 'doodstream', 'sibnet', 'veev'];

const str = (v: any): string | null => (typeof v === 'string' || typeof v === 'number' ? String(v).trim() || null : null);
const list = (v: any): any[] => (Array.isArray(v) ? v : []);
const obj = (v: any): any => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function isPending(root: any): boolean {
  return !!root && root.pending === true;
}

export function languageOf(raw: any): Lang {
  const s = (str(raw) || '').toLowerCase();
  if (!s) return 'UNKNOWN';
  if (s.indexOf('vostfr') >= 0 || s === 'vost') return 'VOSTFR';
  if (s.startsWith('vf') || /french|français|francais/.test(s) || s === 'fr') return 'VF';
  if (s.startsWith('vo') || s.indexOf('english') >= 0 || s === 'en') return 'VO';
  return 'UNKNOWN';
}
const languageOr = (raw: any, fallback: Lang): Lang => {
  const l = languageOf(raw);
  return l === 'UNKNOWN' ? fallback : l;
};

export function hosterOf(url: string | null): string | null {
  const host = url && hostnameOf(url);
  if (!host) return null;
  const h = HOSTS.filter((x) => host.indexOf(x) >= 0)[0];
  return h === 'dood' ? 'doodstream' : h === 'lulu' ? 'lulustream' : h || null;
}
export function hosterLabel(id: string): string {
  return HOSTER_LABELS[id.toLowerCase()] || capital(id);
}

export function kindFor(url: string, host: string | null): StreamKind {
  const lower = url.toLowerCase();
  if (/\.m3u8|m3u8%/.test(lower)) return 'hls';
  if (lower.split('?')[0].endsWith('.mp4') || /\.mp4[%&]/.test(lower)) return 'file';
  return host && FILE_HOSTS.indexOf(host) >= 0 ? 'file' : 'hls';
}

type Draft = Partial<Source> & Pick<Source, 'provider' | 'label' | 'language'>;
export function makeSource(d: Draft): Source {
  const s: Source = { kind: 'hls', subtitles: [], headers: {}, id: '', ...d };
  s.id = s.onDemand ? `${s.provider}|on-demand` : `${s.provider}|${s.streamUrl || s.embedUrl}`;
  return s;
}

function subtitles(v: any): Subtitle[] {
  return list(v)
    .filter((s) => (str(obj(s).url) || '').startsWith('https://'))
    .map((s) => {
      const lang = str(s.lang) || 'und';
      return { url: s.url, label: str(s.label) || lang.toUpperCase(), lang, format: str(s.format) || 'vtt', isDefault: s.default === true };
    });
}

/** « premium » est le Fsvid de FStream. */
function playerName(raw: string | null, host: string | null): string | null {
  return host === 'fsvid' || (raw || '').toLowerCase() === 'premium' ? 'Fsvid' : raw;
}
const hostLabel = (host: string | null, fallback: string | null) => (host ? hosterLabel(host) : fallback || 'Lecteur');

function player(provider: Provider, p: any, language: Lang, label: (host: string | null) => string, keys: string[], quality: string | null = null): Source | null {
  const o = obj(p);
  const embedUrl = keys.map((k) => str(o[k])).filter(Boolean)[0] || null;
  const m3u8 = str(o.m3u8Url);
  if (!embedUrl && !m3u8) return null;
  const host = hosterOf(embedUrl);
  return makeSource({
    provider, label: label(host), language, quality, host, embedUrl, streamUrl: m3u8,
    kind: m3u8 ? kindFor(m3u8, host) : 'hls', subtitles: subtitles(o.subtitles),
  });
}
const LINKS = ['url', 'link', 'decoded_url'];
const keep = (a: Array<Source | null>): Source[] => a.filter(Boolean) as Source[];

export function links(root: any): Source[] {
  const data = obj(root).data;
  const all = obj(Array.isArray(data) ? data[0] : data).links;
  const m3u8By = obj(obj(root).m3u8ByPlayer);
  const subsBy = obj(obj(root).subtitlesByPlayer);
  let n = 0;
  return keep(
    list(all).map((l) => {
      const url = str(l) || str(obj(l).url);
      if (!url) return null;
      const language = languageOr(obj(l).language, 'VF');
      const host = hosterOf(url);
      if (url.split('?')[0].toLowerCase().endsWith('.mp4')) {
        return makeSource({ provider: 'LINKS', label: str(obj(l).label) || 'Viblix', language, host, streamUrl: url, kind: 'file' });
      }
      n++;
      const domain = (hostnameOf(url) || '').replace(/^www\./, '');
      const label = host === 'seekstreaming' ? `SeekStreaming ${n}` : domain ? `${domain} · Lecteur Movix ${n}` : `Lecteur Movix ${n}`;
      const m3u8 = str(m3u8By[url]);
      return makeSource({ provider: 'LINKS', label, language, host, embedUrl: url, streamUrl: m3u8, kind: m3u8 ? kindFor(m3u8, host) : 'hls', subtitles: subtitles(subsBy[url]) });
    }),
  );
}

export function coflix(root: any): Source[] {
  const current = list(obj(obj(root).current_episode).player_links);
  return keep(
    (current.length ? current : list(obj(root).player_links)).map((p, i) => {
      const name = (str(obj(p).quality) || '').split('/')[0].trim() || null;
      return player('COFLIX', p, languageOr(obj(p).language, 'VF'), (h) => playerName(name, h) || hostLabel(h, `Source ${i + 1}`), ['decoded_url', 'clone_url', 'url']);
    }),
  );
}

export function omega(root: any): Source[] {
  return keep(
    list(obj(root).player_links).map((p, i) => {
      const name = str(obj(p).player);
      return player('OMEGA', p, 'VF', (h) => (name ? capital(name) : hostLabel(h, `Lecteur ${i + 1}`)), ['link', 'url'], obj(p).is_hd === true ? 'HD' : null);
    }),
  );
}

/** Le CDN de Bravo refuse les clients qui ne sont pas des navigateurs venant de son site. */
export const BRAVO_HEADERS: Headers = { Referer: 'https://purstream.mx/', Origin: 'https://purstream.mx', 'User-Agent': SIGNED_USER_AGENT };

export function purstream(root: any): Source[] {
  return keep(
    list(obj(root).sources).map((s) => {
      const url = str(obj(s).url);
      if (!url) return null;
      const label = (str(s.name) || 'Bravo').replace(/^pur\s*\|\s*/i, '').replace(/ \| /g, ' - ');
      const file = (str(s.format) || '').toLowerCase().indexOf('mp4') >= 0;
      return makeSource({
        provider: 'PURSTREAM', label, language: languageOr(label, 'VF'), streamUrl: url,
        kind: file ? 'file' : kindFor(url, null), headers: url.indexOf('/cinep-proxy') >= 0 ? {} : BRAVO_HEADERS,
      });
    }),
  );
}

export function fstream(root: any, episode: number | null): Source[] {
  const groups = obj(episode !== null ? obj(obj(obj(root).episodes)[episode]).languages : obj(root).players);
  const order = episode !== null ? ['VF', 'VOSTFR', 'VOENG', 'Default'] : ['VFQ', 'VFF', 'VOSTFR', 'Default'];
  const keys = order.filter((k) => k in groups).concat(Object.keys(groups).filter((k) => order.indexOf(k) < 0));
  const out: Array<Source | null> = [];
  for (const cat of keys) {
    const language = cat === 'Default' ? 'VF' : languageOf(cat);
    for (const p of list(groups[cat])) {
      const quality = str(obj(p).quality);
      out.push(player('FSTREAM', p, language, (h) => [`${cat} - ${playerName(str(p.player), h) || hostLabel(h, null)}`, quality].filter(Boolean).join(' '), LINKS, quality));
    }
  }
  return keep(out);
}

/** Lynx, 1J1F, SwiftFlow : `players.{vf,vostfr}` (film) ou `episodes[N].{vf,vostfr}` (série). */
export function vfVostfr(provider: Provider, root: any, episode: number | null): Source[] {
  const box = obj(episode !== null ? obj(obj(root).episodes)[episode] : obj(root).players);
  const out: Array<Source | null> = [];
  for (const [key, language] of [['vf', 'VF'], ['vostfr', 'VOSTFR']] as Array<[string, Lang]>) {
    for (const p of list(box[key])) {
      const raw = str(obj(p).label);
      const name = playerName(raw || str(obj(p).name), null);
      out.push(player(provider, p, language, (h) => `${PROVIDER_LABELS[provider]} ${language} - ${playerName(name, h) || hostLabel(h, null)}`, LINKS, raw && raw.indexOf('p') >= 0 ? raw : null));
    }
  }
  return keep(out);
}

/** Fichiers SwiftFlux annoncés : leur adresse se demande ensuite au serveur. */
export function swiftfluxEntries(root: any): Array<{ index: number; language: Lang; quality: string | null }> {
  const block = obj(obj(root).mp4);
  if (block.available !== true) return [];
  return list(block.entries)
    .filter((e) => Number.isInteger(Number(obj(e).index)) && str(obj(e).index) !== null)
    .map((e) => ({ index: Number(e.index), language: languageOr(e.language, 'VF'), quality: str(e.quality) }));
}

export function voltaflux(root: any): Source[] {
  const block = obj(obj(root).hls);
  const e = list(block.entries)[0];
  if (block.available !== true || !e) return [];
  const language = languageOr(e.language, 'VF');
  const quality = str(e.quality);
  return [makeSource({ provider: 'VOLTAFLUX', label: `MiamMiam ${language}${quality ? ` - ${quality}` : ''}`, language, quality, onDemand: true })];
}

export function viper(root: any, isTv: boolean): Source[] {
  const box = obj(obj(root).links);
  const out: Array<Source | null> = [];
  for (const [key, language] of [['vf', 'VF'], ['vostfr', 'VOSTFR']] as Array<[string, Lang]>) {
    list(box[key]).forEach((p, i) => {
      out.push(
        player('VIPER', p, language, (h) => {
          const server = str(obj(p).server) || hostLabel(h, null);
          return isTv ? server : `Viper ${language} - ${server} ${i + 1}`;
        }, LINKS, 'HD'),
      );
    });
  }
  return keep(out);
}

export function kisskh(root: any): Source[] {
  const subs: Subtitle[] = [];
  for (const s of list(obj(root).subtitles)) {
    const url = str(s.proxyUrl) || str(s.sourceUrl);
    if (obj(s.cipher).mode !== 'none' || !url) continue;
    const lang = str(s.lang) || 'und';
    subs.push({ url, label: str(s.label) || lang, lang, format: str(s.format) || 'srt' });
  }
  return keep(
    list(obj(root).sources).map((s) => {
      const url = str(obj(s).url);
      return url ? makeSource({ provider: 'KISSKH', label: 'KissKH', language: 'VOSTFR', streamUrl: url, kind: s.type === 'mp4' ? 'file' : 'hls', subtitles: subs }) : null;
    }),
  );
}

export function vox(root: any): Source[] {
  return keep(list(obj(root).data).map((p) => player('VOX', p, 'VOSTFR', (h) => str(obj(p).name) || hostLabel(h, null), ['link', 'url'])));
}

/** Lecteurs d'un épisode d'anime-sama. */
export function anime(all: Array<{ language: string; players: string[] }>): Source[] {
  const seen: { [url: string]: boolean } = {};
  const out: Source[] = [];
  for (const l of list(all)) {
    const raw = (str(obj(l).language) || '').toLowerCase();
    const language: Lang = raw.startsWith('vostfr') ? 'VOSTFR' : raw.startsWith('vf') || raw === 'vqc' ? 'VF' : 'VO';
    const tag = raw && raw.toUpperCase() !== language ? raw.toUpperCase() : null;
    for (const url of list(l.players)) {
      if (typeof url !== 'string' || !url.startsWith('http') || seen[url]) continue;
      seen[url] = true;
      const host = hosterOf(url);
      const name = host ? hosterLabel(host) : (hostnameOf(url) || 'Lecteur').replace(/^www\./, '');
      out.push(makeSource({ provider: 'ANIME', label: `${name} ${tag || language}`, language, langTag: tag, host, embedUrl: url }));
    }
  }
  return out;
}
