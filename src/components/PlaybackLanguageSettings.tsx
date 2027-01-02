import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Select } from '@/components/ui/select';
import {
  getPlaybackLanguages, PLAYBACK_LANGUAGE_IDS, setPlaybackLanguages, SUBTITLE_VERSIONS, type PlaybackLanguages,
} from '@/utils/playbackLanguages';

/** Langue du son et des sous-titres lancés d'office, mêmes choix que sur les télés. */
export default function PlaybackLanguageSettings() {
  const { t } = useTranslation();
  const [languages, setLanguages] = useState(getPlaybackLanguages);
  const save = (next: PlaybackLanguages) => { setPlaybackLanguages(next); setLanguages(next); };
  const names = PLAYBACK_LANGUAGE_IDS.map((value) => ({ value, label: t(`settings.playbackLanguages.${value}`) }));
  const row = 'flex items-center justify-between gap-4';

  return (
    <div
      data-settings-search-title
      data-settings-search-keywords="langue,language,audio,son,sous-titres,subtitles,vf,vo,vostfr"
      className="mb-4 space-y-4 rounded-xl border border-white/10 bg-white/5 p-4"
    >
      <div className={row}>
        <div>
          <h4 className="text-sm font-medium text-white">{t('settings.playbackLanguages.audio')}</h4>
          <p className="text-xs text-gray-400">{t('settings.playbackLanguages.audioDesc')}</p>
        </div>
        <Select
          className="min-w-[140px]"
          aria-label={t('settings.playbackLanguages.audio')}
          options={names}
          value={languages.audio}
          onChange={(audio) => save({ ...languages, audio })}
        />
      </div>
      <div>
        <h4 className="text-sm font-medium text-white">{t('settings.playbackLanguages.subtitles')}</h4>
        <p className="text-xs text-gray-400">{t('settings.playbackLanguages.subtitlesDesc')}</p>
      </div>
      {SUBTITLE_VERSIONS.map((version) => (
        <div key={version} className={row}>
          <span className="text-sm text-gray-300">{t('settings.playbackLanguages.inVersion', { version })}</span>
          <Select
            className="min-w-[140px]"
            aria-label={`${t('settings.playbackLanguages.subtitles')} ${version}`}
            options={[
              { value: '', label: t('settings.playbackLanguages.auto') },
              { value: 'off', label: t('settings.playbackLanguages.off') },
              ...names,
            ]}
            value={languages.subtitles[version] ?? ''}
            onChange={(value) => save({ ...languages, subtitles: { ...languages.subtitles, [version]: value || undefined } })}
          />
        </div>
      ))}
    </div>
  );
}
