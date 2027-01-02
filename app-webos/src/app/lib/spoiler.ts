import { hidesSpoiler } from '../../../../src/components/profile/watchMarks';
import { watched } from './library';
import * as store from './store';

/** Réglage anti-spoiler du site (`anti_spoiler`), suivi d'un appareil à l'autre. */
export interface AntiSpoiler {
  enabled: boolean;
  seasonImages: boolean;
  episodeNames: boolean;
  episodeImages: boolean;
  episodeOverviews: boolean;
  nextEpisodeInfo: boolean;
}
const KEY = 'anti_spoiler';
const OFF: AntiSpoiler = { enabled: false, seasonImages: false, episodeNames: false, episodeImages: false, episodeOverviews: false, nextEpisodeInfo: false };
export const antiSpoiler = (): AntiSpoiler => ({ ...OFF, ...store.json<Partial<AntiSpoiler>>(KEY, {}) });
export const setAntiSpoiler = (changes: Partial<AntiSpoiler>) => store.setJson(KEY, { ...antiSpoiler(), ...changes });
/** Ce détail d'un épisode est à cacher : réglage allumé, et épisode pas encore vu. */
export function hides(what: Exclude<keyof AntiSpoiler, 'enabled'>, id: number, season: number, episode: number): boolean {
  return hidesSpoiler(antiSpoiler(), what, watched(id, season, episode));
}
/** Allumé d'un geste : tout est masqué si rien n'était choisi. */
export function toggleAntiSpoiler(): void {
  const s = antiSpoiler();
  const none = !s.enabled && !s.episodeNames && !s.episodeImages && !s.episodeOverviews;
  setAntiSpoiler({ enabled: !s.enabled, ...(none ? { episodeNames: true, episodeImages: true, episodeOverviews: true, nextEpisodeInfo: true } : {}) });
}
