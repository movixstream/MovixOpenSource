import { MAIN_API } from '../config/runtime';
import { heightOf } from '../utils/sourceQuality';
import { registerEmbeddedSubtitles, type EmbeddedSubtitle } from '../utils/embeddedSubtitles';
import { registerSeekSprites } from './seekThumbnails/spriteSheet';

// Source « Vodix » : nos propres vidéos, hébergées sur Vodix.
//
// Le Main API donne les codes des vidéos d'un film ou d'un épisode. Le
// navigateur demande ensuite à Vodix, pour chaque code, un défi signé, le
// résout (preuve de travail : un nombre dont le SHA-256 de « défi:nombre »
// commence par `bits` bits à zéro) et l'échange contre l'adresse du manifeste.
// Cette adresse est liée à l'IP du spectateur et vaut 8 h : on la joue dans
// notre lecteur HLS, sans iframe.
//
// Le calcul reprend celui du lecteur Vodix (HostVideos, front/src/player/core/gate.ts).

export interface VodixSource {
  /** Manifeste HLS à jouer, déjà échangé. */
  url: string;
  label: string;
  language?: string;
  quality?: string;
  code: string;
}

/** Vidéo annoncée par le Main API, pas encore ouverte (pas d'adresse de manifeste). */
export type VodixListed = Omit<VodixSource, 'url'>;

/** Suivi du chargement, pour l'écran de chargement des pages Watch. */
export interface VodixLoadHooks {
  /** Le Main API a répondu : les vidéos annoncées (aucune s'il n'y a rien), meilleure version en tête. */
  onListed?: (sources: VodixListed[]) => void;
  /** Le manifeste d'une vidéo est échangé : elle est jouable. */
  onOpened?: (code: string) => void;
  /** L'ouverture d'une vidéo a échoué : elle ne sera pas proposée. */
  onFailed?: (code: string) => void;
}

interface VodixGate {
  challenge: string;
  bits: number;
  url: string;
}

interface VodixListedSource {
  code: string;
  quality?: string;
  language?: string;
  label?: string;
}

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const W = new Uint32Array(64);

/** SHA-256 d'un texte ASCII ; rend le premier mot de 32 bits, assez pour compter les zéros de tête. */
export function sha256Head(text: string): number {
  const length = text.length;
  const blocks = ((length + 9 + 63) >> 6) << 4;
  const words = new Uint32Array(blocks);
  for (let i = 0; i < length; i++) words[i >> 2] = words[i >> 2]! | ((text.charCodeAt(i) & 0xff) << (24 - (i & 3) * 8));
  words[length >> 2] = words[length >> 2]! | (0x80 << (24 - (length & 3) * 8));
  words[blocks - 1] = length * 8;
  let h0 = 0x6a09e667, h1 = 0xbb67ae85, h2 = 0x3c6ef372, h3 = 0xa54ff53a;
  let h4 = 0x510e527f, h5 = 0x9b05688c, h6 = 0x1f83d9ab, h7 = 0x5be0cd19;
  for (let block = 0; block < blocks; block += 16) {
    for (let t = 0; t < 16; t++) W[t] = words[block + t]!;
    for (let t = 16; t < 64; t++) {
      const a = W[t - 15]!, b = W[t - 2]!;
      const s0 = ((a >>> 7) | (a << 25)) ^ ((a >>> 18) | (a << 14)) ^ (a >>> 3);
      const s1 = ((b >>> 17) | (b << 15)) ^ ((b >>> 19) | (b << 13)) ^ (b >>> 10);
      W[t] = (W[t - 16]! + s0 + W[t - 7]! + s1) | 0;
    }
    let a = h0, b = h1, c = h2, d = h3, e = h4, f = h5, g = h6, h = h7;
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + S1 + ((e & f) ^ (~e & g)) + K[t]! + W[t]!) | 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (S0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0; h5 = (h5 + f) | 0; h6 = (h6 + g) | 0; h7 = (h7 + h) | 0;
  }
  return h0 >>> 0;
}

/** Cherche le nombre attendu, en rendant la main au navigateur entre deux lots. */
export async function solveVodixChallenge(challenge: string, bits: number, signal?: AbortSignal): Promise<string> {
  const want = Math.min(Math.max(bits, 0), 32);
  const limit = want === 0 ? 0 : 2 ** (32 - want);
  for (let nonce = 0; ; nonce++) {
    if (want === 0 || sha256Head(`${challenge}:${nonce}`) < limit) return String(nonce);
    if (nonce % 20000 === 19999) {
      if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
      await new Promise(resolve => setTimeout(resolve, 0));
    }
  }
}

function vodixLabel(source: VodixListedSource): string {
  if (source.label) return `Vodix ${source.label}`;
  const parts = [source.quality, source.language].filter(Boolean);
  return parts.length > 0 ? `Vodix ${parts.join(' ')}` : 'Vodix';
}

function sameOrigin(base: string, path: string): string | null {
  try {
    const origin = new URL(base);
    const target = new URL(path, origin);
    return target.origin === origin.origin ? target.toString() : null;
  } catch {
    return null;
  }
}

/** Échange le défi d'une vidéo et rend l'adresse absolue de son manifeste. */
export async function openVodixSource(base: string, code: string, signal?: AbortSignal): Promise<string> {
  const challengeUrl = sameOrigin(base, `/e/${encodeURIComponent(code)}/challenge`);
  if (!challengeUrl) throw new Error('Adresse Vodix invalide');
  const challengeResponse = await fetch(challengeUrl, { credentials: 'omit', cache: 'no-store', signal });
  if (!challengeResponse.ok) throw new Error(`Défi Vodix refusé (HTTP ${challengeResponse.status})`);
  const gate = (await challengeResponse.json()) as VodixGate;
  const exchangeUrl = sameOrigin(base, gate.url);
  if (!gate.challenge || !exchangeUrl) throw new Error('Défi Vodix illisible');
  const nonce = await solveVodixChallenge(gate.challenge, gate.bits, signal);
  const response = await fetch(exchangeUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ challenge: gate.challenge, nonce }),
    credentials: 'omit',
    cache: 'no-store',
    signal,
  });
  if (!response.ok) throw new Error(`Échange Vodix refusé (HTTP ${response.status})`);
  const { url } = (await response.json()) as { url?: string };
  const manifest = url ? sameOrigin(base, url) : null;
  if (!manifest) throw new Error('Réponse Vodix sans adresse de lecture');
  return manifest;
}

// ---------------------------------------------------------------------------
// Sous-titres
// ---------------------------------------------------------------------------
//
// Vodix publie à côté du manifeste la liste des sous-titres extraits du
// fichier (subtitles.json) et celle des sous-titres ajoutés dans le Studio
// (external-subtitles). Les deux se lisent avec le jeton du manifeste et
// répondent en CORS aux domaines Movix. On les enregistre comme sous-titres
// intégrés de ce manifeste : le lecteur les affiche alors en tête de sa liste.

interface VodixSubtitle {
  label?: string;
  language?: string;
  format?: string;
  url?: string;
  forced?: boolean;
}

const LANGUAGE_CODES: Record<string, string> = {
  fre: 'fr', fra: 'fr', fr: 'fr', eng: 'en', en: 'en', spa: 'es', es: 'es', ita: 'it', it: 'it',
  ger: 'de', deu: 'de', de: 'de', por: 'pt', pt: 'pt', ara: 'ar', ar: 'ar', jpn: 'ja', ja: 'ja', kor: 'ko', ko: 'ko',
};

const LANGUAGE_NAMES: Record<string, string> = {
  fr: 'Français', en: 'Anglais', es: 'Espagnol', it: 'Italien', de: 'Allemand', pt: 'Portugais',
  ar: 'Arabe', ja: 'Japonais', ko: 'Coréen',
};

function subtitleLanguage(value: string | undefined): string {
  const code = String(value || '').toLowerCase();
  return LANGUAGE_CODES[code] ?? (/^[a-z]{2,3}$/.test(code) ? code : 'und');
}

// « Français forcés · SDH » : la langue d'abord ; le libellé d'origine
// seulement s'il apprend quelque chose (pas « Sous-titres 2 »).
function subtitleLabel(track: VodixSubtitle, lang: string): string {
  const name = LANGUAGE_NAMES[lang] ?? (lang === 'und' ? 'Sous-titres' : lang.toUpperCase());
  const base = track.forced ? `${name} forcés` : name;
  const original = String(track.label || '').trim();
  const informative = original && !/^sous-titres?\s*\d*$/i.test(original) && original.toLowerCase() !== name.toLowerCase();
  return informative ? `${base} · ${original.slice(0, 40)}` : base;
}

async function fetchSubtitleList(url: URL, signal?: AbortSignal): Promise<VodixSubtitle[]> {
  try {
    const response = await fetch(url, { credentials: 'omit', cache: 'no-store', signal });
    if (!response.ok) return [];
    const list = await response.json();
    return Array.isArray(list) ? list : [];
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
    return [];
  }
}

/**
 * Enregistre les sous-titres d'une vidéo Vodix pour son manifeste : les
 * pistes en texte, et les pistes en images (Blu-ray, DVD) à leur suite.
 * Le lecteur choisit la piste d'après la langue du son lu (son étranger :
 * français complets ; son français : français « forcés »), voir
 * pickAutoEmbeddedSubtitle. La piste « par défaut » posée ici ne sert que
 * si le manifeste ne dit pas la langue du son : en VO ou VOSTFR, les
 * français complets ; sinon les français forcés, s'il y en a.
 */
export async function registerVodixSubtitles(manifest: string, language: string | undefined, signal?: AbortSignal): Promise<number> {
  const lists = await Promise.all([
    fetchSubtitleList(new URL('subtitles.json', manifest), signal),
    fetchSubtitleList(new URL('external-subtitles', manifest), signal),
  ]);
  const origin = new URL(manifest).origin;
  const tracks = lists.flat().flatMap((track) => {
    if (!track || typeof track.url !== 'string' || !track.url) return [];
    const url = new URL(track.url, manifest);
    if (url.origin !== origin) return [];
    const lang = subtitleLanguage(track.language);
    const bitmap = track.format === 'bitmap';
    const label = subtitleLabel(track, lang);
    return [{ url: url.toString(), lang, forced: Boolean(track.forced), label: bitmap ? `${label} · image` : label, bitmap }];
  });
  if (tracks.length === 0) return 0;
  // Le français d'abord : le lecteur garde huit pistes au plus. À langue
  // égale, le texte passe devant les images : il suit les réglages de
  // taille et de couleur, et se traduit.
  tracks.sort((a, b) => Number(b.lang === 'fr') - Number(a.lang === 'fr')
    || Number(a.bitmap) - Number(b.bitmap) || Number(a.forced) - Number(b.forced));
  const original = /^(VO|VOSTFR)$/i.test(String(language || ''));
  const wanted = original
    ? tracks.find((track) => track.lang === 'fr' && !track.forced) ?? tracks.find((track) => track.lang === 'fr')
    : tracks.find((track) => track.lang === 'fr' && track.forced);
  const subtitles: EmbeddedSubtitle[] = tracks.map((track) => ({
    url: track.url,
    label: track.label,
    lang: track.lang,
    format: 'vtt',
    default: track === wanted,
    forced: track.forced,
    bitmap: track.bitmap,
  }));
  registerEmbeddedSubtitles(manifest, 'vodix', subtitles);
  return subtitles.length;
}

type VodixTarget = { kind: 'movie'; tmdbId: number | string } | { kind: 'tv'; tmdbId: number | string; season: number | string; episode: number | string };

// Chargement annulé : plus aucun rappel de suivi ne doit partir.
function assertLive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DOMException('Aborted', 'AbortError');
}

/**
 * Vidéos Vodix prêtes à jouer pour un film ou un épisode. Une vidéo dont le
 * défi échoue est ignorée : les autres restent jouables. Jamais d'exception
 * hors annulation : Vodix est une source de plus, pas une dépendance.
 *
 * `hooks` suit le chargement pas à pas : les vidéos sont annoncées dès la
 * réponse du Main API, bien avant d'être ouvertes une à une.
 */
export async function loadVodixSources(target: VodixTarget, signal?: AbortSignal, hooks: VodixLoadHooks = {}): Promise<VodixSource[]> {
  const path = target.kind === 'movie'
    ? `/api/vodix/movie/${encodeURIComponent(String(target.tmdbId))}`
    : `/api/vodix/tv/${encodeURIComponent(String(target.tmdbId))}/${encodeURIComponent(String(target.season))}/${encodeURIComponent(String(target.episode))}`;
  let listed: { base?: string; sources?: VodixListedSource[] } | null = null;
  try {
    const response = await fetch(`${MAIN_API}${path}`, { signal });
    if (response.ok) listed = await response.json();
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw error;
  }
  assertLive(signal);
  const base = String(listed?.base || '');
  const announced = (base && Array.isArray(listed?.sources) ? listed.sources.slice(0, 8) : [])
    .map((source): VodixListed => ({
      code: source.code,
      label: vodixLabel(source),
      language: source.language || undefined,
      quality: source.quality || undefined,
    }))
    .sort(byBestVersion);
  hooks.onListed?.(announced);
  if (announced.length === 0) return [];
  const opened = await Promise.all(announced.map(async (source): Promise<VodixSource | null> => {
    try {
      const url = await openVodixSource(base, source.code, signal);
      assertLive(signal);
      hooks.onOpened?.(source.code);
      // Planche d'aperçus de la barre, à côté du manifeste et lue avec son
      // jeton. Rien n'est chargé ici : le lecteur la lit au premier survol.
      registerSeekSprites(url, new URL('seek.vtt', url).href);
      // Sous-titres de la vidéo : un échec ne retire pas la source.
      await registerVodixSubtitles(url, source.language, signal).catch((error) => {
        if ((error as Error)?.name === 'AbortError') throw error;
      });
      return { ...source, url };
    } catch (error) {
      if ((error as Error)?.name === 'AbortError') throw error;
      assertLive(signal);
      console.warn('[Vodix] Source ignorée :', source.code, error);
      hooks.onFailed?.(source.code);
      return null;
    }
  }));
  // `announced` est déjà trié : l'ordre est celui de la meilleure version.
  return opened.filter((source): source is VodixSource => source !== null);
}

// ---------------------------------------------------------------------------
// Watchparty
// ---------------------------------------------------------------------------
//
// L'adresse d'un manifeste Vodix est liée à l'IP de celui qui l'a demandée :
// celle de l'hôte ne lit pas chez les invités. Le salon ne transporte donc que
// le code de la vidéo, sous la forme « vodix:<code> », et chaque participant
// ouvre lui-même son manifeste (défi compris) avec loadVodixSources.

const PARTY_PREFIX = 'vodix:';

/** Référence partageable d'une vidéo Vodix dans une watchparty. */
export function vodixPartyRef(code: string): string {
  return `${PARTY_PREFIX}${code}`;
}

/** Code Vodix d'une référence de watchparty, ou null si ce n'est pas une. */
export function vodixCodeFromPartyRef(value: string | null | undefined): string | null {
  if (typeof value !== 'string' || !value.startsWith(PARTY_PREFIX)) return null;
  const code = value.slice(PARTY_PREFIX.length);
  return code || null;
}

/** Page d'un titre sur le site, donnée par une télé dont aucun flux ne se partage : ce n'est pas une vidéo. */
export function isTitlePage(value: string | null | undefined): boolean {
  return /^https?:\/\/[^/]+\/watch\/(movie|tv)\//.test(value || '');
}

const LANGUAGE_RANK = ['MULTI', 'VFF', 'TRUEFRENCH', 'VF', 'FRENCH', 'VFQ', 'VOSTFR', 'VO'];

function rankOf(value: string | undefined, list: string[]): number {
  const index = list.indexOf(String(value || '').toUpperCase());
  return index < 0 ? list.length : index;
}

// 4K avant 1080p avant 720p ; à définition égale, MULTi avant VF, puis VFQ, VOSTFR.
function byBestVersion(a: VodixListed, b: VodixListed): number {
  return heightOf(b.quality) - heightOf(a.quality)
    || rankOf(a.language, LANGUAGE_RANK) - rankOf(b.language, LANGUAGE_RANK);
}
