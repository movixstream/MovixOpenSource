import { WRAPPED_GENRE_IDS, wrappedGenreKey } from '../../../../src/utils/wrappedGenres';
import { defaultWrappedYear } from '../../../../src/utils/wrappedYear';
import { MediaType } from '../../shared/types';
import { account, bearer, guarded } from './account';
import { tmdbLang } from './i18n';
import { api } from './service';
import { get } from './store';
import { allowed, Item, toItem } from './tmdb';

const list = (x: any): any[] => (Array.isArray(x) ? x.filter(Boolean) : []);
const num = (x: any): number | null => (typeof x === 'number' ? x : null);

// ---------- Mon année (« Wrapped » du site, `wrappedRoutes.js`) ----------

export interface Review {
  minutes: number;
  titles: number;
  days: number | null;
  streak: number | null;
  /** Part des membres qui ont moins regardé. */
  rank: number | null;
  /** Le serveur l'écrit en français ; `id` donne son nom traduit. */
  persona: { id: string; title: string; emoji: string; subtitle: string } | null;
  top: Array<{ id: number; type: MediaType; title: string; poster: string | null; minutes: number }>;
  /** `id` : genre TMDB, 0 si le nom reçu n'est pas connu. */
  genres: Array<{ id: number; name: string; percent: number }>;
  /** Minutes de janvier à décembre. */
  months: number[];
}
export const defaultYear = defaultWrappedYear;
/** La plus récente d'abord. */
export const years = (now = new Date()) => Array.from({ length: Math.max(1, now.getFullYear() - 2023) }, (_x, n) => Math.max(2024, now.getFullYear()) - n);
/** « 12 h 30 min », comme le site (`formatWrappedDuration`) : nombres à écrire dans la langue de l'appli. */
export function amount(minutes: number): Array<[number, string]> {
  const all = Math.max(0, Math.round(minutes));
  const parts: Array<[number, string]> = [[Math.floor(all / 60), 'h'], [all % 60, 'min']];
  return all < 60 ? parts.slice(1) : parts.filter(([n]) => n > 0);
}
/** Heures marquées à gauche du graphique : zéro, puis trois traits au plus. */
export function axis(months: number[]): number[] {
  const hours = Math.max(...months) / 60;
  const step = [1, 2, 5, 10, 20, 50, 100, 200, 250].filter((s) => hours / s <= 3)[0] || 250;
  return Array.from({ length: Math.max(1, Math.ceil(hours / step)) + 1 }, (_x, n) => n * step);
}

/** Temps, titres, séances et jours : ce qui est fait, et le minimum. */
export interface Need {
  have: number;
  want: number;
}
const NEEDS = ['minutes', 'uniqueTitles', 'sessions', 'activeDays'];
const needsOf = (p: any): Need[] =>
  p && p.current && p.requirements ? NEEDS.map((k) => ({ have: num(p.current[k]) || 0, want: num(p.requirements[k]) || 0 })) : [];
/** Bilan, ou avancement vers lui quand l'année n'est pas assez remplie. */
export function toReview(r: any): { review: Review | null; percent: number; needs: Need[] } {
  const w = r.wrapped;
  if (!w) return { review: null, percent: (r.progress && num(r.progress.completionPercent)) || 0, needs: needsOf(r.progress) };
  const s = w.stats;
  const months = Array.from({ length: 12 }, (_x, n) => (list(w.monthlyGraph).filter((m) => m.month === n + 1 && num(m.minutes))[0] || { minutes: 0 }).minutes as number);
  const p = w.persona;
  return {
    review: {
      minutes: s.totalMinutes, titles: s.uniqueTitles, days: num(s.totalActiveDays), streak: num(s.longestStreak), rank: num(s.percentile),
      persona: p && p.title ? { id: p.id || '', title: p.title, emoji: p.emoji || '', subtitle: p.subtitle || '' } : null,
      // La TV en direct n'a pas de fiche ; un animé est une série.
      top: list(w.topContent)
        .filter((x) => num(x.tmdbId) && x.title && num(x.minutes) !== null && ['movie', 'tv', 'anime'].indexOf(x.type) >= 0)
        .slice(0, 5)
        .map((x) => ({ id: x.tmdbId, type: x.type === 'movie' ? 'movie' : 'tv', title: x.title, poster: x.poster_path || null, minutes: x.minutes })),
      genres: list(w.topGenres).filter((g) => g.name && num(g.percent) !== null).slice(0, 5).map((g) => ({ id: WRAPPED_GENRE_IDS[wrappedGenreKey(g.name) || ''] || 0, name: g.name, percent: g.percent })),
      months,
    },
    percent: 0,
    needs: [],
  };
}
export const review = async (year: number) =>
  toReview(await guarded(api(`api/wrapped/generate/${year}?profileId=${encodeURIComponent(account()!.profileId)}`, { headers: bearer(), timeoutMs: 20000 })));

// ---------- Recommandations du profil (`recommendationRoutes.js`) ----------

/** `name` : titre regardé ou genre ; vide pour « Ceux qui ont tes goûts ». */
export interface TasteGroup {
  key: string;
  name: string;
  items: Item[];
}
export type Tastes = { [kind: string]: TasteGroup[] };
const tasteItems = (found: any): Item[] =>
  list(found)
    .map((x) => toItem({ id: x.id, title: x.title, media_type: x.mediaType, poster_path: x.posterPath, backdrop_path: x.backdropPath, overview: x.overview, vote_average: x.voteAverage, release_date: x.releaseDate }))
    .filter((i) => i && i.poster) as Item[];
export const toTastes = (r: any): Tastes => ({
  because: list(r.becauseYouWatched).filter((g) => g.title).map((g) => ({ key: `${g.sourceType}-${g.sourceId}`, name: g.title, items: tasteItems(g.items) })),
  genres: list(r.topGenres).filter((g) => g.genreName).map((g) => ({ key: String(g.genreId), name: g.genreName, items: tasteItems(g.items) })),
  also: [{ key: '', name: '', items: tasteItems(r.usersAlsoWatched) }],
});
/** Réglage du site ; pas encore reçu, il vaut « allumée ». */
export const collectionOn = () => get('privacy_data_collection') !== 'false';
/** Coupées avec leur réglage du site ou avec la collecte des données. */
export const tastesOn = () => get('settings_disable_recommendations') !== 'true' && collectionOn();
/** Sans compte, coupées ou en panne : rien. */
export async function tastes(): Promise<Tastes> {
  const a = account();
  if (!a || !tastesOn()) return {};
  try {
    const found = toTastes(await guarded(api(`api/recommendations/personalized?profileId=${encodeURIComponent(a.profileId)}&language=${tmdbLang()}`, { headers: bearer(), timeoutMs: 20000 })));
    await Promise.all(Object.keys(found).map((kind) => Promise.all(found[kind].map(async (g) => void (g.items = await allowed(g.items))))));
    return found;
  } catch (e) {
    return {};
  }
}

// ---------- Note Movix (`likesRoutes.js`) ----------

/** Note sur dix, cinquante votes d'un même côté au moins : même calcul que `calculateLikeDislikeRating` du site, dans un fichier React. */
export const votesRating = ({ likes, dislikes }: { likes: number; dislikes: number }): number | null =>
  likes < 50 && dislikes < 50 ? null : Math.floor((likes * 100) / (likes + dislikes)) / 10;
export type Vote = 'like' | 'dislike';
/** `userVote` : le vote du compte, le même pour tous ses profils. */
export interface Votes {
  likes: number;
  dislikes: number;
  userVote: Vote | null;
}
/** OK sur son propre vote le retire, comme sur le site (`LikeDislikeButton`). */
export function tapVote({ likes, dislikes, userVote }: Votes, vote: Vote): Votes {
  const next = vote === userVote ? null : vote;
  const count = (n: number, of: Vote) => Math.max(0, n + (next === of ? 1 : 0) - (userVote === of ? 1 : 0));
  return { likes: count(likes, 'like'), dislikes: count(dislikes, 'dislike'), userVote: next };
}
const toVotes = (x: any): Votes => {
  if (num(x.likes) === null) throw new Error('votes illisibles');
  return { likes: x.likes, dislikes: num(x.dislikes) || 0, userVote: x.userVote || null };
};
export const votes = async (type: MediaType, id: number): Promise<Votes> => {
  const a = account();
  const path = `api/likes/${type}/${id}`;
  return toVotes(await (a ? guarded(api(`${path}?profileId=${encodeURIComponent(a.profileId)}`, { headers: bearer() })) : api(path)));
};
/** `null` retire le vote. */
export const sendVote = async (type: MediaType, id: number, voteType: Vote | null): Promise<Votes> =>
  toVotes(await guarded(api('api/likes', { method: 'POST', headers: bearer(), body: { contentType: type, contentId: String(id), voteType, profileId: account()!.profileId } })));

// ---------- Demandes (« Greenlight » du site, `wishboardRoutes.js`) ----------

export const STATUSES = ['pending', 'searching', 'added', 'rejected', 'not_found', 'not_found_recent'];
export const SORTS = ['votes_desc', 'date_desc'];
export interface Request {
  id: number;
  tmdbId: number;
  type: MediaType;
  /** `null` : le film, ou toute la série. */
  season: number | null;
  status: string;
  votes: number;
  voted: boolean;
  /** Notes publiques de l'équipe. */
  notes: string[];
  history: Array<{ status: string; reason: string | null; date: string | null }>;
}
export const toRequests = (r: any): { items: Request[]; more: boolean } => ({
  items: list(r.requests)
    .filter((x) => num(x.id) && num(x.tmdb_id) && (x.media_type === 'movie' || x.media_type === 'tv'))
    .map((x) => ({
      id: x.id, tmdbId: x.tmdb_id, type: x.media_type, season: num(x.season_number) || null,
      status: STATUSES.indexOf(x.status) >= 0 ? x.status : 'pending', votes: num(x.vote_count) || 0, voted: x.has_voted === true,
      notes: list(x.notes).map((n) => n.note).filter(Boolean),
      history: list(x.statusHistory).filter((h) => STATUSES.indexOf(h.status) >= 0).map((h) => ({ status: h.status, reason: h.reason || null, date: h.changed_at || null })),
    })),
  more: r.has_more === true,
});
/** Raison du refus, pour une demande encore refusée. */
export const refusal = (r: Request): string | null =>
  r.status === 'rejected' ? r.history.filter((h) => h.status === 'rejected').map((h) => h.reason).pop() || null : null;
/** Voter demande la vérification anti-robot du site, absente ici. */
export async function requests(sort: string, status: string, page: number) {
  const a = account();
  return toRequests(await api(`api/wishboard?page=${page}&limit=30&sort=${sort}${status && `&status=${status}`}${a ? `&profileId=${encodeURIComponent(a.profileId)}` : ''}`));
}
export const ownRequests = async (kind: 'requests' | 'votes') => ({
  items: toRequests(await guarded(api(`api/wishboard/user/${kind}?profileId=${encodeURIComponent(account()!.profileId)}`, { headers: bearer() }))).items,
  more: false,
});
