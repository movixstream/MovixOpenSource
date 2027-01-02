// Langues préférées du lecteur, mêmes choix que « Préférences de lecture » des télés.
// Clé préfixée `player` : elle suit le profil (`SYNCABLE_PREFIXES`).
export const PLAYBACK_LANGUAGES_KEY = 'playerLanguages';
export const PLAYBACK_LANGUAGE_IDS = ['fr', 'en'] as const;
export const SUBTITLE_VERSIONS = ['VO', 'VOSTFR', 'VF'] as const;
export type SubtitleVersion = typeof SUBTITLE_VERSIONS[number];

export interface PlaybackLanguages {
  audio: string;
  /** Par version : `off` ou une langue ; absente, la règle d'office (`autoTracks.ts`). */
  subtitles: Partial<Record<SubtitleVersion, string>>;
}

export function getPlaybackLanguages(): PlaybackLanguages {
  const isLanguage = (value: unknown): value is string => PLAYBACK_LANGUAGE_IDS.some((id) => id === value);
  try {
    const { audio, subtitles } = JSON.parse(localStorage.getItem(PLAYBACK_LANGUAGES_KEY) ?? '{}') ?? {};
    return {
      audio: isLanguage(audio) ? audio : 'fr',
      subtitles: Object.fromEntries(SUBTITLE_VERSIONS
        .map((version) => [version, subtitles?.[version]])
        .filter(([, value]) => value === 'off' || isLanguage(value))),
    };
  } catch {
    return { audio: 'fr', subtitles: {} };
  }
}

export function setPlaybackLanguages(next: PlaybackLanguages): void {
  localStorage.setItem(PLAYBACK_LANGUAGES_KEY, JSON.stringify(next));
}

/** Choix réglé pour ce qui se lit ; `null` : règle d'office. */
export function wantedSubtitle(audio: string | null, vostfr: boolean): string | null {
  const version: SubtitleVersion = vostfr ? 'VOSTFR' : audio && audio !== 'fr' ? 'VO' : 'VF';
  return getPlaybackLanguages().subtitles[version] ?? null;
}
