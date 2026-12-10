import { createContext, useContext, useMemo } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import type { UhdBest, UhdQuality } from '@/services/uhdService';

/** Nom affiché d'une qualité de titre (badge des affiches, pastille). */
export const UHD_BEST_LABEL: Record<UhdBest, string> = { '4k': '4K', '1080p': '1080p', '720p': '720p', sd: 'SD' };

/** Listes qui mélangent les qualités : chaque titre y montre la sienne. */
export const showsBest = (quality: UhdQuality) => quality === 'all' || quality === 'other';

/** Nom d'une liste dans le filtre et dans les textes (« Films en 4K »). */
export function uhdQualityLabel(t: TFunction, quality: UhdQuality): string {
  if (quality === 'all' || quality === 'other') return t(`uhd.filter.${quality}`);
  return quality === '4k' ? '4K' : '1080p';
}

/** Lit `?quality=` : la 4K quand la valeur est absente ou inconnue. */
export const uhdQualityFrom = (value: string | null): UhdQuality =>
  value === 'all' || value === '1080p' || value === 'other' ? value : '4k';

/**
 * Les textes `uhd.*` disent « en {{quality}} » : cette fonction donne à `t` la
 * liste affichée, pour que les fonctions de `uhdText` l'aient aussi. « Tout »
 * et « Autres » ne se disent pas « en … » : leurs textes ont une variante
 * `_all` / `_other` (contexte i18next), la 4K et la 1080p gardent le texte de base.
 */
export function bindUhdQuality(t: TFunction, quality: UhdQuality): TFunction {
  const translate = t as unknown as (key: string, options?: Record<string, unknown>) => string;
  const label = uhdQualityLabel(t, quality);
  const context = showsBest(quality) ? quality : undefined;
  return ((key: string, options?: Record<string, unknown>) => translate(key, { quality: label, context, ...options })) as unknown as TFunction;
}

const UhdQualityContext = createContext<UhdQuality>('4k');

/** Liste affichée par la page, pour ses composants. */
export const UhdQualityProvider = UhdQualityContext.Provider;

/** `useTranslation`, avec la liste de la page déjà passée aux textes. */
export function useUhdTranslation() {
  const quality = useContext(UhdQualityContext);
  const { t, i18n } = useTranslation();
  const bound = useMemo(() => bindUhdQuality(t, quality), [t, quality]);
  return { t: bound, i18n, quality };
}
