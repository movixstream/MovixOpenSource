import { isCrewDepartment } from '../../services/cineGraph/build.ts';
import type { CineMap, MapZone, ZoneKind } from '../../services/cineGraph/types.ts';
import { joinNames, type Translate } from '../../utils/joinNames.ts';
export type { Translate };

/**
 * Une couleur par raison de lien, reprise partout (cadre de zone, trait, puce,
 * panneau) : la couleur suffit à dire « pourquoi ».
 */
export const ZONE_COLORS: Record<ZoneKind, string> = {
  team: '#f59e0b',
  saga: '#a78bfa',
  director: '#f43f5e',
  cast: '#38bdf8',
  mood: '#2dd4bf',
  roles: '#f43f5e',
  crew: '#f59e0b',
  partners: '#38bdf8',
  directors: '#a78bfa',
};

/**
 * Centre = cinéaste ou scénariste : ses « partenaires » sont les acteurs qu'il
 * fait tourner, pas des gens qui jouent à ses côtés.
 */
export function directsPartners(map: CineMap): boolean {
  return map.root.type === 'person' && isCrewDepartment(map.root.department);
}

export function zoneTitle(t: Translate, zone: MapZone, map: CineMap): string {
  if (zone.kind === 'director' && zone.job === 'creator') return t('cinegraph.zones.director.titleCreator');
  if (zone.kind === 'partners' && directsPartners(map)) return t('cinegraph.zones.partners.titleCrew');
  return t(`cinegraph.zones.${zone.kind}.title`);
}

/** Phrase qui explique la zone entière, sous son titre. */
export function zoneDescription(t: Translate, zone: MapZone, map: CineMap): string {
  const title = map.root.title;
  const names = joinNames(t, (zone.people ?? []).map((person) => person.name));
  switch (zone.kind) {
    case 'saga':
      return t('cinegraph.zones.saga.desc', { saga: zone.saga ?? title });
    case 'director':
      return zone.job === 'creator'
        ? t('cinegraph.zones.director.descCreator', { names })
        : t('cinegraph.zones.director.desc', { names });
    case 'partners':
      return t(directsPartners(map) ? 'cinegraph.zones.partners.descCrew' : 'cinegraph.zones.partners.desc', { name: title });
    case 'roles':
    case 'crew':
    case 'directors':
      return t(`cinegraph.zones.${zone.kind}.desc`, { name: title });
    default:
      return t(`cinegraph.zones.${zone.kind}.desc`, { title });
  }
}
