import { Clapperboard, Drama, Layers, Sparkles, Users, Video, type LucideIcon } from 'lucide-react';
import type { ZoneKind } from '@/services/cineGraph/types';
import { ZONE_COLORS } from './zones';

const ICONS: Record<ZoneKind, LucideIcon> = {
  team: Users,
  saga: Layers,
  director: Clapperboard,
  cast: Drama,
  mood: Sparkles,
  roles: Drama,
  crew: Clapperboard,
  partners: Users,
  directors: Video,
};

/** Couleur et icône de chaque raison de lien. */
export const ZONE_META = Object.fromEntries(
  Object.entries(ICONS).map(([kind, icon]) => [kind, { color: ZONE_COLORS[kind as ZoneKind], icon }]),
) as Record<ZoneKind, { color: string; icon: LucideIcon }>;
