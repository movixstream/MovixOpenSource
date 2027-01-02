import React, { useRef } from 'react';
import { Globe, Lock } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { SmoothRange } from '@/components/ui/SmoothRange';

/** Visibilité du salon : même choix à la création et dans les paramètres. */
export const RoomVisibilityChoice: React.FC<{ isPublic: boolean; onChange: (isPublic: boolean) => void }> = ({ isPublic, onChange }) => {
  const { t } = useTranslation();
  return (
    <div className="flex gap-2" role="group" aria-label={t('watchParty.visibility')}>
      {[false, true].map((value) => {
        const Icon = value ? Globe : Lock;
        return (
          <button
            key={String(value)}
            type="button"
            aria-pressed={isPublic === value}
            onClick={() => onChange(value)}
            className={`flex flex-1 items-center justify-center gap-2 rounded-[14px] py-2 text-sm font-medium transition-colors ${isPublic === value ? 'bg-red-600 text-white' : 'bg-white/5 text-white/60 hover:bg-white/10'}`}
          >
            <Icon className="h-4 w-4" aria-hidden="true" /> {t(value ? 'watchParty.public' : 'watchParty.private')}
          </button>
        );
      })}
    </div>
  );
};

/** Nombre de places : même curseur à la création et dans les paramètres. */
export const RoomSeatsRange: React.FC<{ value: number; onCommit: (max: number) => void }> = ({ value, onCommit }) => {
  const { t } = useTranslation();
  const outputRef = useRef<HTMLSpanElement>(null);
  return (
    <div className="flex items-center gap-3">
      <SmoothRange
        label={t('watchParty.maxParticipants')}
        min={2}
        max={50}
        step={1}
        value={value}
        outputRef={outputRef}
        onPreview={() => {}}
        onCommit={onCommit}
        className="flex-1"
      />
      <span ref={outputRef} className="min-w-[3rem] px-2 py-1 bg-white/5 border border-white/10 rounded-lg text-center text-sm tabular-nums text-white">
        {value}
      </span>
    </div>
  );
};
