import React from 'react';
import { useTranslation } from 'react-i18next';

/** Ligne du tableau des écarts (`sync:panel`, Synchro), envoyé à l'hôte et aux co-hôtes. */
export interface SyncPanelParticipant {
  id: string;
  nickname: string;
  /** Écart avec le salon en secondes, positif : en retard. `null` : pas encore mesuré. */
  drift: number | null;
  /** Le salon attend ce participant. */
  waiting: boolean;
  /** Assez chargé pour repartir sans rebloquer. */
  ready: boolean;
  /** Attentes du salon causées dans les 2 dernières minutes. */
  waits: number;
  /** L'hôte ne l'attend plus. */
  excluded: boolean;
}

interface WatchPartySyncPanelProps {
  participants: SyncPanelParticipant[];
  selfId: string;
  hostId: string;
  /** Seul l'hôte peut ne plus attendre quelqu'un. */
  canSkip: boolean;
  onSkip: (participantId: string) => void;
}

// Synchro : qui est en retard ou en avance, qui fait attendre le salon et combien
// de fois. L'hôte y voit qui ralentit tout le monde avant d'arrêter de l'attendre.
const WatchPartySyncPanel: React.FC<WatchPartySyncPanelProps> = ({ participants, selfId, hostId, canSkip, onSkip }) => {
  const { t, i18n } = useTranslation();

  const formatDrift = (drift: number | null) => {
    if (drift === null || !Number.isFinite(drift)) return t('watchParty.syncPanelNoDrift');
    const rounded = Math.round(drift * 10) / 10;
    if (rounded === 0) return t('watchParty.syncPanelInSync');
    const seconds = Math.abs(rounded).toLocaleString(i18n.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    return t(rounded > 0 ? 'watchParty.syncPanelBehind' : 'watchParty.syncPanelAhead', { seconds });
  };

  return (
    <div className="mt-4 border-t border-white/10 pt-4">
      <p className="text-xs text-white/40 uppercase tracking-wider mb-2">{t('watchParty.syncPanelTitle')}</p>
      {participants.length === 0 ? (
        <p className="text-xs text-white/40">{t('watchParty.syncPanelEmpty')}</p>
      ) : (
        <div className="space-y-1.5">
          {participants.map((participant) => {
            const status = participant.excluded
              ? t('watchParty.syncPanelExcluded')
              : participant.waiting
                ? t('watchParty.syncPanelWaiting')
                : !participant.ready
                  ? t('watchParty.syncPanelLoading')
                  : null;
            return (
              <div key={participant.id} className="flex items-center justify-between gap-3 rounded-lg bg-white/5 px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-white">
                    {participant.nickname}
                    {participant.id === selfId && <span className="text-xs text-white/40"> {t('watchParty.youLabel')}</span>}
                  </p>
                  <p className="text-xs text-white/50">
                    <span className="font-mono">{formatDrift(participant.drift)}</span>
                    {status && <span className={participant.waiting ? 'text-amber-300' : ''}> · {status}</span>}
                    {participant.waits > 0 && <span> · {t('watchParty.syncPanelWaits', { count: participant.waits })}</span>}
                  </p>
                </div>
                {canSkip && !participant.excluded && participant.id !== selfId && participant.id !== hostId && (
                  <button
                    onClick={() => onSkip(participant.id)}
                    className="flex-shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-xs text-white/80 hover:bg-white/20"
                  >
                    {t('watchParty.syncPanelStopWaiting')}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};

export default WatchPartySyncPanel;
