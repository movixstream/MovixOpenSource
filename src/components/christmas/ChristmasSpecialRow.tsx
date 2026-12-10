import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react';
import axios from 'axios';
import { Gift, Heart, PartyPopper, TreePine, type LucideIcon } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import EmblaCarousel from '../EmblaCarousel';
import ContentRowSkeleton from '../skeletons/ContentRowSkeleton';
import { readLocalStorage, writeLocalStorage } from '@/utils/browserStorage';
import {
  CHRISTMAS_MOODS,
  DEFAULT_CHRISTMAS_MOOD,
  christmasQuery,
  daysUntilChristmas,
  isChristmasMood,
  type ChristmasMood,
} from '@/utils/christmasSpecial';
import {
  isoDay,
  releaseCutoff,
  seededShuffle,
  toHalloweenMovies,
  type HalloweenMovie,
} from '@/utils/halloweenSpecial';
import '@/styles/christmas-special.css';

const TMDB_API_KEY = import.meta.env.VITE_TMDB_API_KEY || '';
const MOOD_STORAGE_KEY = 'christmas_special_mood';
const MAX_MOVIES = 30;
const MOOD_ICONS: Record<ChristmasMood, LucideIcon> = { family: TreePine, fun: PartyPopper, love: Heart };

const readMood = (): ChristmasMood => {
  const stored = readLocalStorage(MOOD_STORAGE_KEY);
  return isChristmasMood(stored) ? stored : DEFAULT_CHRISTMAS_MOOD;
};

interface DayCache {
  day: string;
  items: HalloweenMovie[];
}

/**
 * Rangée « Spécial Noël » de l'accueil, en décembre pour tout le monde, thème
 * actif ou non (Home.tsx). Trois ambiances au choix : en famille, pour rire,
 * romance. Seulement des films sortis depuis au moins trois mois, tirés dans
 * un ordre qui change chaque nuit, et un compte à rebours jusqu'au 25
 * décembre. Le filtre d'âge du profil s'applique comme partout
 * (EmblaCarousel).
 */
const ChristmasSpecialRow = ({ language }: { language: string }) => {
  const { t } = useTranslation();
  const [mood, setMood] = useState<ChristmasMood>(readMood);
  const [lists, setLists] = useState<Record<string, HalloweenMovie[]>>({});
  const lastShown = useRef<HalloweenMovie[] | null>(null);
  const radios = useRef<(HTMLButtonElement | null)[]>([]);

  const today = isoDay(new Date());
  const listKey = `christmas_special_${mood}_${language}`;
  const current = lists[listKey];
  // Pendant le chargement d'une autre ambiance (ou si elle échoue), la
  // rangée garde les films affichés : le choix reste accessible.
  if (current && current.length > 0) lastShown.current = current;
  const items = current && current.length > 0 ? current : lastShown.current;

  useEffect(() => {
    if (lists[listKey]) return;
    try {
      const cached = JSON.parse(readLocalStorage(listKey) ?? 'null') as DayCache | null;
      if (cached?.day === today && Array.isArray(cached.items)) {
        setLists((previous) => ({ ...previous, [listKey]: cached.items }));
        return;
      }
    } catch {
      // Cache illisible : on recharge.
    }

    const controller = new AbortController();
    Promise.all([1, 2].map((page) => axios.get('https://api.themoviedb.org/3/discover/movie', {
      params: { api_key: TMDB_API_KEY, ...christmasQuery(mood, language, page) },
      signal: controller.signal,
    })))
      .then((responses) => {
        const movies = toHalloweenMovies(responses.flatMap((response) => response.data?.results ?? []), releaseCutoff());
        // Ordre tiré une fois par jour et par ambiance.
        const picked = seededShuffle(movies, `${today}:${mood}`).slice(0, MAX_MOVIES);
        setLists((previous) => ({ ...previous, [listKey]: picked }));
        writeLocalStorage(listKey, JSON.stringify({ day: today, items: picked } satisfies DayCache));
      })
      .catch((error) => {
        if (axios.isCancel(error)) return;
        console.error('[ChristmasSpecialRow] TMDB', error);
        setLists((previous) => ({ ...previous, [listKey]: [] }));
      });
    return () => controller.abort();
    // `lists` ne sert qu'à éviter un rechargement inutile : pas une dépendance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listKey, mood, language, today]);

  const chooseMood = useCallback((next: ChristmasMood, focus = false) => {
    setMood(next);
    writeLocalStorage(MOOD_STORAGE_KEY, next);
    if (focus) radios.current[CHRISTMAS_MOODS.indexOf(next)]?.focus();
  }, []);

  // Groupe de boutons radio : une seule tabulation, les flèches changent
  // d'ambiance.
  const onMeterKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' || event.key === 'ArrowDown'
      ? 1
      : event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 0;
    if (!step) return;
    event.preventDefault();
    const index = (CHRISTMAS_MOODS.indexOf(mood) + step + CHRISTMAS_MOODS.length) % CHRISTMAS_MOODS.length;
    chooseMood(CHRISTMAS_MOODS[index], true);
  };

  if (!items) return current ? null : <ContentRowSkeleton />;

  const days = daysUntilChristmas();
  const CaptionIcon = MOOD_ICONS[mood];
  const loading = !current;
  const tools = (
    <div className="christmas-special-tools">
      {days >= 0 && days <= 24 && (
        <span className="christmas-countdown">
          <Gift className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {days === 0 ? t('home.christmas.today') : (
            <>
              {/* Version courte sur mobile : l'ambiance tient sur la même ligne. */}
              <span className="hidden sm:inline">{t('home.christmas.countdown', { count: days })}</span>
              <span className="sm:hidden">{t('home.christmas.countdownShort', { count: days })}</span>
            </>
          )}
        </span>
      )}
      <div
        role="radiogroup"
        aria-label={t('home.christmas.meter')}
        className="christmas-meter"
        data-mood={mood}
        onKeyDown={onMeterKeyDown}
      >
        <span className="christmas-meter-thumb" aria-hidden="true" />
        {CHRISTMAS_MOODS.map((value, index) => {
          const Icon = MOOD_ICONS[value];
          const checked = value === mood;
          return (
            <button
              key={value}
              ref={(element) => { radios.current[index] = element; }}
              type="button"
              role="radio"
              aria-checked={checked}
              aria-label={t(`home.christmas.moods.${value}.label`)}
              tabIndex={checked ? 0 : -1}
              title={t(`home.christmas.moods.${value}.hint`)}
              className="christmas-meter-option"
              onClick={() => chooseMood(value)}
            >
              <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="christmas-meter-label">{t(`home.christmas.moods.${value}.label`)}</span>
            </button>
          );
        })}
      </div>
      {/* Petits écrans : le choix n'a que ses icônes, l'ambiance est écrite
          à côté. */}
      <span className="christmas-meter-caption" aria-hidden="true">
        <CaptionIcon className="h-3.5 w-3.5 shrink-0" />
        {t(`home.christmas.moods.${mood}.label`)}
      </span>
    </div>
  );

  return (
    <section className="christmas-special" data-mood={mood} data-loading={loading || undefined} aria-busy={loading}>
      <div className="christmas-special-glow" aria-hidden="true" />
      <EmblaCarousel
        title={t('home.christmas.title')}
        items={items}
        mediaType="christmasSpecial"
        headerExtra={tools}
      />
    </section>
  );
};

export default ChristmasSpecialRow;
