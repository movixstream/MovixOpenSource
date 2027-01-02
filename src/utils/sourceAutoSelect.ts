// src/utils/sourceAutoSelect.ts
import { getSourcePriorityPrefs } from './sourcePriorityPrefs';
import { getRememberLastPlayer, getLastPlayer, getLastHoster } from './lastPlayerPref';
import { detectHoster } from './hosterRegistry';
import { compareHeights, compareLanguages, isItemOverLimit, type QualityItem, sourceLanguage } from './sourceQuality';
import { isLanguageMissing } from './missingLanguage';
import type {
  TopLevelSourceId, HosterId, LanguageId, PriorityCategory,
} from '../types/sourcePriority';

export interface SourceAvailability {
  id: TopLevelSourceId;
  hasData: boolean;
  /** Liens de la source, pour la classer par qualité (langue et hauteur du meilleur). */
  items?: QualityItem[];
}

const enabledIds = (order: Array<{ id: string; enabled: boolean }>): string[] =>
  order.filter((e) => e.enabled).map((e) => e.id.toLowerCase());

/**
 * Retourne la première source top-level activée et disponible selon l'ordre utilisateur.
 * `null` si aucune source dispo n'est activée.
 *
 * Priorité (M11) : si l'option "se souvenir du dernier lecteur" est activée
 * ET qu'un dernier lecteur est sauvé ET qu'il est disponible dans la liste,
 * il l'emporte sur le tri user. Fallback sur l'ordre user sinon.
 *
 * La langue préférée passe avant l'ordre des sources, comme sur les télés ;
 * puis la hauteur (en « Auto », 720p ou plus d'abord). L'ordre user départage.
 *
 * La qualité maximale passe avant tout le reste sauf la langue, même en ordre
 * user et pour le dernier lecteur : l'appareil peut ne pas savoir lire plus.
 */
export function pickAutoSelectedSource(
  availability: SourceAvailability[],
): TopLevelSourceId | null {
  // Fix N2 — Map pour O(1) lookup au lieu de array.find() O(n) par itération.
  const availMap = new Map(availability.map((a) => [a.id, a.hasData]));

  const { sourceOrder, qualitySort, pinnedSource } = getSourcePriorityPrefs().categories.moviesTv;
  const compare = launchOrder();
  const topOf = (id: TopLevelSourceId): QualityItem =>
    [...(availability.find((a) => a.id === id)?.items ?? [])].sort(compare)[0] ?? {};

  if (getRememberLastPlayer()) {
    const last = getLastPlayer();
    if (last && availMap.get(last) && !isItemOverLimit(topOf(last))) return last;
  }

  const candidates = sourceOrder
    .filter(({ id, enabled }) => enabled && availMap.get(id))
    .map(({ id }) => ({ id, top: topOf(id) }));
  if (candidates.length === 0) return null;
  const [first] = candidates;
  if (qualitySort === 'manual') {
    // Une source épinglée est un choix explicite : seule la limite la recule.
    if (first.id === pinnedSource?.id && !isItemOverLimit(first.top)) return first.id;
    // Beaucoup de lecteurs directs n'annoncent pas leur langue : sans défaut connu, la première reste première.
    if (compare(first.top, {}) === 0) return first.id;
  }
  return candidates.sort((a, b) => compare(a.top, b.top))[0].id;
}

/** Langue préférée, puis hauteur si la qualité ou la limite décide. À égalité, l'ordre réglé par la personne reste. */
function launchOrder(): (a: QualityItem, b: QualityItem) => number {
  const { qualitySort, languageOrder } = getSourcePriorityPrefs().categories.moviesTv;
  const languages = enabledIds(languageOrder);
  return (a, b) => compareLanguages(a, b, languages)
    || compareHeights(a, b, qualitySort);
}

/** Lecteur à essayer après une panne. [type] : nom du lecteur pour la page ; [source] : son nom dans les réglages. */
export interface FallbackSource extends QualityItem {
  source: TopLevelSourceId;
  type: string;
  url: string;
}

/**
 * Source suivante quand une source casse : même ordre qu'au lancement, sans
 * revenir sur celles déjà en panne. Une source éteinte n'est jamais lancée.
 */
export function nextFallbackSource(
  sources: FallbackSource[],
  hasFailed: (url: string) => boolean,
): FallbackSource | null {
  const order = enabledIds(getSourcePriorityPrefs().categories.moviesTv.sourceOrder);
  const compare = launchOrder();
  return sources
    .filter(({ source, url }) => url && order.includes(source) && !hasFailed(url))
    .sort((a, b) => compare(a, b) || order.indexOf(a.source) - order.indexOf(b.source))[0] ?? null;
}

/** Langue voulue et langue lancée, à dire à la personne. */
export interface MissingLanguage { wanted: string; launched: string }

/**
 * Rien dans la première langue voulue : de quoi le dire, sinon `null`.
 * [launched] : la source lancée, ou `null` pour le lecteur VO de dernier recours.
 */
export function findMissingLanguage(
  launched: TopLevelSourceId | null,
  availability: SourceAvailability[],
): MissingLanguage | null {
  const { languageOrder } = getSourcePriorityPrefs().categories.moviesTv;
  const languages = enabledIds(languageOrder);
  if (!languages.length) return null;
  const nameOf = (item: QualityItem) => sourceLanguage(item)?.toUpperCase() ?? 'UNKNOWN';
  const itemsOf = (source: SourceAvailability): QualityItem[] => (source.items?.length ? source.items : [{}]);
  const found = availability.filter((source) => source.hasData);
  const source = found.find(({ id }) => id === launched);
  const lang = source
    ? nameOf([...itemsOf(source)].sort((a, b) => compareLanguages(a, b, languages))[0])
    : 'VO';
  const wanted = languages[0].toUpperCase();
  return isLanguageMissing(wanted, lang, found.flatMap((s) => itemsOf(s).map(nameOf))) ? { wanted, launched: lang } : null;
}

/**
 * Clé stable d'un lecteur dans une source, pour « se souvenir du dernier
 * lecteur ». L'URL change d'un film à l'autre : on garde le hoster détecté
 * (`lulustream`, `vidara`…). Un hoster inconnu du registre retombe sur le
 * premier mot de son label (« Bysebuho 1080p » → `label:bysebuho`).
 */
export function hosterKeyOf(item: {
  type?: string | null;
  url?: string | null;
  label?: string | null;
  seekKind?: string | null;
}): string | null {
  if (item.seekKind) return 'seekstreaming';
  if (item.type && item.type !== 'unknown') return item.type;
  const prefs = getSourcePriorityPrefs();
  const opts = { patternOverrides: prefs.patternOverrides, customHosters: prefs.customHosters };
  const detected = detectHoster(item.url ?? '', opts) ?? detectHoster(item.label ?? '', opts);
  if (detected) return detected;
  const word = String(item.label ?? '').trim().toLowerCase().split(/[\s()[\]|:·-]+/)[0];
  return word ? `label:${word}` : null;
}

/**
 * Lecteur à remonter en tête pour cette source, ou null. Il ne vaut que pour
 * la source où il a été choisi : Lulu choisi dans « Lecteur Movix » ne doit
 * pas réordonner FStream.
 */
function rememberedHosterFor(
  category: PriorityCategory,
  topLevel: TopLevelSourceId | LanguageId | undefined,
): string | null {
  if (category !== 'moviesTv' || !topLevel || !getRememberLastPlayer()) return null;
  if (getLastPlayer() !== topLevel) return null;
  return getLastHoster();
}

/**
 * Retourne la première langue activée et disponible selon l'ordre utilisateur.
 */
export function pickAutoSelectedLanguage(
  availableLangs: LanguageId[],
): LanguageId | null {
  const { languageOrder } = getSourcePriorityPrefs().categories.anime;
  const availSet = new Set(availableLangs);
  for (const { id, enabled } of languageOrder) {
    if (!enabled) continue;
    if (availSet.has(id)) return id;
  }
  return null;
}

/**
 * Trie une liste d'embeds par priorité utilisateur.
 *
 * Tri à 2 niveaux :
 *   1. **Langue** (si les items exposent `language` ou `category`) — ordre
 *      défini par `prefs.categories[category].languageOrder`. Seules les
 *      langues `enabled: true` sont gardées à leur rang ; les autres sont
 *      placées à la fin.
 *   2. **Hoster** — ordre défini par `overrides[topLevel]` si présent, sinon
 *      `hosterOrder` global.
 *
 * Si Films/Séries sont triés par qualité ou limités, la hauteur passe entre les deux.
 *
 * Les items sans champ langue (ou dont la valeur ne match aucune langue
 * activée) sont classés après ceux avec une langue activée. C'est ce qui
 * permet à un user "VF > VOSTFR" de voir ses items VF en premier, puis
 * VOSTFR, puis les items sans langue explicite.
 *
 * Le `context` est REQUIS : sans lui, impossible de savoir si on doit appliquer
 * un override par top-level (ex. ordre hoster spécifique pour fstream) ou le tri
 * global de la catégorie.
 */
export function sortHostersByPriority<
  T extends { type: HosterId; language?: string; category?: string },
>(
  items: T[],
  context: { category: PriorityCategory; topLevel?: TopLevelSourceId | LanguageId },
): T[] {
  const prefs = getSourcePriorityPrefs();
  const cat = prefs.categories[context.category];
  const tl = context.topLevel;

  // Hoster rank
  const overrideOrder = tl ? (cat.overrides as Record<string, HosterId[]>)[tl] : undefined;
  const hosterList = overrideOrder ?? cat.hosterOrder;
  const hosterRank = (type: HosterId) => {
    const idx = hosterList.indexOf(type);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  };

  // Langue rank — uniquement pour items qui exposent `language` ou `category`.
  // Les langues désactivées sont shiftées à la fin (MAX_SAFE_INTEGER).
  const langOrderEnabled = enabledIds(cat.languageOrder);
  // Fstream renvoie les catégories françaises sous forme `VFF` (Vraie VF) et
  // `VFQ` (VF Québécoise) — variantes de `vf`. Sans normalisation, ces items
  // tombent à MAX_SAFE_INTEGER et VOSTFR gagne par défaut.
  const normalizeLang = (raw: string) => {
    const v = raw.toLowerCase();
    if (v === 'vff' || v === 'vfq') return 'vf';
    return v;
  };
  const langRank = (item: T) => {
    const raw = item.language ?? item.category;
    if (!raw) return Number.MAX_SAFE_INTEGER - 1; // sans langue explicite = juste après toutes les activées
    const normalized = normalizeLang(String(raw));
    const idx = langOrderEnabled.indexOf(normalized);
    return idx === -1 ? Number.MAX_SAFE_INTEGER : idx;
  };

  // « Se souvenir du dernier lecteur » : le lecteur choisi passe devant
  // l'ordre des hosters (la langue reste le tri principal).
  const remembered = rememberedHosterFor(context.category, tl);
  const keyed = remembered
    ? items.map((item) => ({
        item,
        isRemembered: hosterKeyOf(item as Parameters<typeof hosterKeyOf>[0]) === remembered && !isItemOverLimit(item),
      }))
    : items.map((item) => ({ item, isRemembered: false }));

  const qualitySort = 'qualitySort' in cat ? cat.qualitySort : 'manual';

  return keyed
    .sort((a, b) => {
      const langDiff = qualitySort === 'manual'
        ? langRank(a.item) - langRank(b.item)
        : compareLanguages(a.item, b.item, langOrderEnabled);
      if (langDiff !== 0) return langDiff;
      if (a.isRemembered !== b.isRemembered) return a.isRemembered ? -1 : 1;
      const heightDiff = compareHeights(a.item, b.item, qualitySort);
      if (heightDiff !== 0) return heightDiff;
      return hosterRank(a.item.type) - hosterRank(b.item.type);
    })
    .map(({ item }) => item);
}
