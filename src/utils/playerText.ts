import type { TFunction } from 'i18next';

/** « ×0,25 » en français, « ×0.25 » en anglais, comme sur les télés. */
export const formatSpeed = (speed: number, language: string): string => `×${new Intl.NumberFormat(language).format(speed)}`;

/** « 3. Le titre », ou « Épisode 3 » quand il n'en a pas. */
export const numberedEpisode = (number: number, name: string | null | undefined, t: TFunction): string =>
  name ? `${number}. ${name}` : t('watch.episodeN', { n: number });
