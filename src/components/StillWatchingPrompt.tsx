import React, { useEffect, useRef } from 'react';
import { Play } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Button } from './ui/button';

interface StillWatchingPromptProps {
  /** « S1 É5 » de l'épisode qui attend. */
  eyebrow: string | null;
  title: string;
  imageUrl: string | null;
  onContinue: () => void;
  onStop: () => void;
  /** Échap : on reste en pause sur l'épisode en cours. */
  onDismiss: () => void;
}

/** Lecture en pause après plusieurs épisodes enchaînés sans action, comme sur les télés. */
const StillWatchingPrompt: React.FC<StillWatchingPromptProps> = ({ eyebrow, title, imageUrl, onContinue, onStop, onDismiss }) => {
  const { t } = useTranslation();
  const continueRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { continueRef.current?.focus(); }, []);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="still-watching-title"
      aria-describedby="still-watching-body"
      data-player-controls=""
      className="absolute inset-0 z-[70] flex items-center overflow-y-auto bg-black/85 px-6 py-6 md:px-20"
      onMouseDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') return;
        event.stopPropagation();
        onDismiss();
      }}
    >
      <div className="m-auto w-full max-w-lg md:ml-0">
        <h2 id="still-watching-title" className="text-2xl font-bold text-white md:text-4xl">{t('watch.stillWatchingTitle')}</h2>
        <p id="still-watching-body" className="mt-3 text-sm text-gray-300 md:text-base">{t('watch.stillWatchingBody')}</p>
        <div className="mt-5 flex items-center gap-3 [@media(max-height:420px)]:hidden">
          {imageUrl && <img src={imageUrl} alt="" className="aspect-video w-32 shrink-0 rounded-md bg-gray-800 object-cover" />}
          <div className="min-w-0">
            <p className="text-xs text-gray-400">{[t('watch.nextEpisode'), eyebrow].filter(Boolean).join(' · ')}</p>
            <p className="mt-0.5 line-clamp-2 text-base font-medium text-white">{title}</p>
          </div>
        </div>
        <div className="mt-6 flex flex-wrap gap-3">
          <Button ref={continueRef} type="button" onClick={onContinue} className="gap-2 rounded-[14px] shadow-none focus-visible:ring-white">
            <Play size={14} className="fill-current" />
            {t('watch.stillWatchingContinue')}
          </Button>
          <Button type="button" variant="secondary" onClick={onStop} className="rounded-[14px] focus-visible:ring-white">
            {t('watch.stillWatchingStop')}
          </Button>
        </div>
      </div>
    </div>
  );
};

export default StillWatchingPrompt;
