// src/components/Settings/SourceCard.tsx
//
// Card présentant une source top-level (Films/Séries) dans le panneau
// "Priorité des sources". Compose :
//  - un label lisible (SOURCE_LABELS)
//  - un badge "#1" si la source est en tête de l'ordre
//  - un switch on/off (exclut la source de l'auto-select sans la retirer du
//    pipeline pour garder le fallback manuel via le menu serveurs)
//  - un PinButton pour épingler à la position 0 (restore à l'unpin)
//  - un bouton Settings (⚙) réservé pour les overrides M6 — stub no-op ici
import React from 'react';
import { useTranslation } from 'react-i18next';
import { Settings } from 'lucide-react';
import { Button } from '../ui/button';
import { PinButton } from '../ui/PinButton';
import type { TopLevelSourceId } from '../../types/sourcePriority';
import { Switch } from '../ui/switch';

/**
 * Labels UI pour les sources top-level (Films/Séries).
 * Exporté pour réutilisation par M6 (overrides dialog).
 */
export const SOURCE_LABELS: Record<TopLevelSourceId, string> = {
  vodix: 'Vodix',
  darkino: 'Darkino',
  mp4: 'MP4 direct',
  nexus_hls: 'Nexus HLS',
  bravo: 'Bravo/PurStream',
  fstream: 'FStream',
  wiflix: 'Lynx',
  j1f: '1jour1film',
  swiftflow: 'SwiftFlow',
  swiftflux: 'SwiftFlux (MP4)',
  omega: 'Omega',
  coflix: 'Coflix',
  frembed: 'Frembed',
  vostfr: 'Vostfr',
  viper: 'Viper',
  vox: 'Vox',
  kisskh: 'KissKH',
  custom: 'Lecteur Movix',
};

interface SourceCardProps {
  id: TopLevelSourceId;
  enabled: boolean;
  isPinned: boolean;
  /** True si la source est en première position de `sourceOrder`. Affiche le badge #1. */
  isFirst: boolean;
  onToggle: (enabled: boolean) => void;
  onTogglePin: () => void;
  /** Stub M6 (overrides dialog). No-op pour l'instant. */
  onOpenOverride: () => void;
}

export const SourceCard: React.FC<SourceCardProps> = ({
  id, enabled, isPinned, isFirst, onToggle, onTogglePin, onOpenOverride,
}) => {
  const { t } = useTranslation();
  const label = SOURCE_LABELS[id];
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-800 bg-neutral-900/50 px-3 py-2">
      <div className="flex items-center gap-2 min-w-0">
        <span className="font-medium text-white truncate">{label}</span>
        {isFirst && (
          <span
            className="text-xs text-amber-400 font-semibold"
            aria-label={t('settings.sourcePriority.pinAriaSource')}
          >
            {t('settings.sourcePriority.pinBadge')}
          </span>
        )}
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <Switch
          checked={enabled}
          onCheckedChange={onToggle}
          aria-label={t('settings.sourcePriority.toggleSourceAria', { label })}
        />
        <PinButton isPinned={isPinned} onToggle={onTogglePin} />
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenOverride}
          aria-label={t('settings.sourcePriority.customizeHosters')}
          className="h-8 w-8 group/icon"
        >
          <Settings className="text-white opacity-70 group-hover/icon:opacity-100 transition-opacity duration-200" size={14} />
        </Button>
      </div>
    </div>
  );
};

/** Carte sans rang ni épingle, pour le tri par qualité : l'ordre n'y compte plus. */
export const SourceToggleCard: React.FC<Pick<SourceCardProps, 'id' | 'enabled' | 'onToggle'>> = ({
  id, enabled, onToggle,
}) => {
  const { t } = useTranslation();
  const label = SOURCE_LABELS[id];
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border border-neutral-800 bg-neutral-900/50 px-3 py-2">
      <span className={`font-medium truncate ${enabled ? 'text-white' : 'text-white/40'}`}>{label}</span>
      <Switch
        checked={enabled}
        onCheckedChange={onToggle}
        aria-label={t('settings.sourcePriority.toggleSourceAria', { label })}
      />
    </div>
  );
};

export default SourceCard;
