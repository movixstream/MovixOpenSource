import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { clearRecentSearches, readRecentSearches } from '@/utils/recentSearches';

const FOCUS = 'outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white';

/** Les dernières recherches du profil, quand rien n'est tapé. */
export function RecentSearches({ onSelect }: { onSelect: (query: string) => void }) {
  const { t } = useTranslation();
  const [recent, setRecent] = useState(readRecentSearches);
  if (recent.length === 0) return null;
  return (
    <section className="mx-auto w-full max-w-4xl px-4">
      <div className="mb-3 flex items-center justify-between gap-4">
        <h2 className="text-base font-semibold text-white">{t('search.recentSearches')}</h2>
        <button
          type="button"
          onClick={() => { clearRecentSearches(); setRecent([]); }}
          className={`min-h-11 rounded-[14px] px-2 text-sm text-white/60 transition-colors hover:text-white ${FOCUS}`}
        >
          {t('search.clearRecentSearches')}
        </button>
      </div>
      <ul className="flex flex-wrap gap-2">
        {recent.map((text) => (
          <li key={text} className="max-w-full">
            <button
              type="button"
              onClick={() => onSelect(text)}
              className={`min-h-11 max-w-full truncate rounded-full border border-white/10 bg-white/5 px-4 text-sm text-white/80 transition-colors hover:bg-white/10 ${FOCUS}`}
            >
              {text}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
