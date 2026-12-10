import { useTranslation } from 'react-i18next';
import { DetailsSelect } from '../DetailsSelect';
import type { TvSeasonOption } from './types';

export interface TvSeasonPillsProps {
  seasons: TvSeasonOption[];
  /** Numéro de la saison affichée. */
  selected: number | null;
  onSelect: (season: number) => void;
  /** Nom accessible du groupe (« Saisons »). */
  ariaLabel: string;
  className?: string;
}

/**
 * Préfixe le numéro aux saisons qui portent un nom propre (« 1. Murder House »,
 * comme les épisodes « 4. Nom »). Rien pour « Saison 3 », qui le contient
 * déjà, ni pour les épisodes spéciaux (saison 0).
 */
function withSeasonNumber({ number, name }: TvSeasonOption): string {
  if (number <= 0 || new RegExp(`(^|\\D)${number}(\\D|$)`).test(name)) return name;
  return `${number}. ${name}`;
}

/**
 * Choix de la saison : un menu déroulant à la largeur de son texte, nom et
 * pastille « N épisodes », quel que soit le nombre de saisons. Une seule
 * hauteur de ligne au-dessus des épisodes, même pour Pokémon ou One Piece,
 * et une recherche (« 22 » → Saison 22) quand la liste est longue.
 */
export function TvSeasonPills({ seasons, selected, onSelect, ariaLabel, className }: TvSeasonPillsProps) {
  const { t } = useTranslation();
  if (seasons.length === 0) return null;
  return (
    <DetailsSelect
      fit
      value={selected === null ? '' : String(selected)}
      options={seasons.map((season) => ({
        value: String(season.number),
        label: withSeasonNumber(season),
        count: season.episodeCount,
        countLabel: season.episodeCountLabel,
      }))}
      onChange={(value) => onSelect(Number(value))}
      placeholder={ariaLabel}
      searchLabel={t('details.searchSeason')}
      emptyLabel={t('details.noSeasonFound')}
      searchThreshold={8}
      className={className}
      triggerClassName="h-11"
    />
  );
}

export default TvSeasonPills;
