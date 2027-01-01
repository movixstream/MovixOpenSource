import type { EmbeddedSubtitleTrack } from './embeddedSubtitles';
import { pickAutoSubtitle } from './autoTracks.ts';

export { audioLanguageOf } from './autoTracks.ts';

type AutoCandidate = Pick<EmbeddedSubtitleTrack, 'lang' | 'forced' | 'isDefault'>;

/** Sous-titres intégrés à ouvrir d'office d'après la langue du son lu (règle : `autoTracks.ts`). */
export function pickAutoEmbeddedSubtitle<T extends AutoCandidate>(tracks: readonly T[], audioLanguage: string | null, vostfr = false): T | null {
  return pickAutoSubtitle({ audio: audioLanguage, vostfr, source: tracks, online: [] });
}
