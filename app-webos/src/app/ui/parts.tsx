import { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';
import type { TitleHistoryEpisode } from '../../../../src/services/historyService';
import { mergeEpisode } from '../../../../src/utils/titleHistoryMerge';
import { focusDefault, KEY, onKeys, untouched } from '../lib/focus';
import { duration, scheduled, t } from '../lib/i18n';
import * as library from '../lib/library';
import { hides } from '../lib/spoiler';
import { Episode, image, Item } from '../lib/tmdb';

/** Mêmes tracés que `Icons.kt`, `PlayerIcons.kt` et `ProfileIcons`. */
const ICONS: { [name: string]: string } = {
  search: 'M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0zM20 20l-3.5-3.5',
  home: 'M3 10.5 12 3l9 7.5V21h-6v-6H9v6H3z',
  film: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM7 3v18M17 3v18M3 8h4M3 16h4M17 8h4M17 16h4',
  tv: 'M4 6h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2zM8 2l4 4 4-4',
  spark: 'M12 3l2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4z',
  compass: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM15.500 8.500l-2 5-5 2 2-5z',
  plus: 'M12 5v14M5 12h14',
  gear: 'M15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  play: 'M7 4.5v15l12.5-7.5z',
  pause: 'M8 5v14M16 5v14',
  chevron: 'm9 6 6 6-6 6',
  up: 'm6 15 6-6 6 6',
  down: 'm6 9 6 6 6-6',
  back: 'M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5',
  fwd: 'M21 12a9 9 0 1 1-3-6.7L21 8M21 3v5h-5',
  next: 'M5 5v14l10-7zM19 5v14',
  cc: 'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3',
  audio: 'M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14',
  check: 'M5 12.5 10 17l9-10',
  history: 'M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8M3 3v5h5M12 7v5l4 2',
  delete: 'M21 5H8l-6 7 6 7h13a1 1 0 0 0 1-1V6a1 1 0 0 0-1-1zM17 9l-6 6M11 9l6 6',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM15 12a3 3 0 1 1-6 0 3 3 0 0 1 6 0z',
  eyeoff: 'M9.9 5.2A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-2.2 3.1M6.6 6.6A16.6 16.6 0 0 0 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2M3 3l18 18',
  minus: 'M5 12h14',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 11v5M12 8v.01',
  heart: 'M20.8 5.6a5.5 5.5 0 0 0-7.8 0L12 6.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 22l8.8-8.6a5.5 5.5 0 0 0 0-7.8z',
  mark: 'M6 3h12a1 1 0 0 1 1 1v17l-7-4.5L5 21V4a1 1 0 0 1 1-1z',
  star: 'M12 2.5l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.4l-5.9 3.1 1.2-6.5L2.5 9.4l6.6-.9z',
  live: 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 16a5.7 5.7 0 0 1 0-8M16 8a5.7 5.7 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14',
  people: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M13 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM22 21v-2a4 4 0 0 0-3-3.900M16 3.100a4 4 0 0 1 0 7.800',
  qr: 'M4 3h5v6H3V4a1 1 0 0 1 1-1zM15 3h5a1 1 0 0 1 1 1v5h-6zM3 15h6v6H4a1 1 0 0 1-1-1zM15 15h2v2h-2zM21 15v2M15 21h2M21 20v1h-1M12 7v3a2 2 0 0 1-2 2H7M3 12h.01M12 3h.01M12 16v.01M16 12h1M21 12v.01M12 21v-1',
  smile: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM8 14s1.500 2 4 2 4-2 4-2M9 9h.01M15 9h.01',
  bubble: 'M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2zM8 8h8M8 12h5',
  sliders: 'M3 6h9M16 6h5M3 12h3M10 12h11M3 18h11M18 18h3M12 4v4M10 10v4M14 16v4',
  hand: 'M18 11V6a2 2 0 0 0-4 0M14 10V4a2 2 0 0 0-4 0v2M10 10.500V6a2 2 0 0 0-4 0v8M18 8a2 2 0 1 1 4 0v6a8 8 0 0 1-8 8h-2c-2.800 0-4.500-.860-5.990-2.340l-3.600-3.600a2 2 0 0 1 2.830-2.820L7 15',
  exit: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  list: 'M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01',
  eps: 'M3 10h12a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1zM5.500 6.500h12a1 1 0 0 1 1 1v9M8 3h13a1 1 0 0 1 1 1v9',
  trophy: 'M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4v2a3 3 0 0 0 3 3M17 6h3v2a3 3 0 0 1-3 3',
  layers: 'M12 3 3 8l9 5 9-5zM3 12l9 5 9-5M3 16l9 5 9-5',
  cal: 'M5 5h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2zM3 10h18M8 3v4M16 3v4',
  dice: 'M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2zM8 8h.01M16 8h.01M12 12h.01M8 16h.01M16 16h.01',
  graph: 'M17 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM3 16h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1v-4a1 1 0 0 1 1-1zM10 2h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1h-4a1 1 0 0 1-1-1V3a1 1 0 0 1 1-1zM5 16v-3a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v3M12 12V8',
  chart: 'M6 20v-4M12 20V10M18 20V4',
  listplus: 'M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6',
  clapper: 'M20.200 6 3 11l-.900-2.400c-.300-1.100.300-2.200 1.300-2.500l13.500-4c1.100-.300 2.200.300 2.500 1.300ZM6.200 5.300l3.100 3.900M12.400 3.400l3.100 4M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z',
  masks: 'M10 11h.01M14 6h.01M18 6h.01M6.500 13.100h.01M22 5c0 9-4 12-6 12s-6-3-6-12c0-2 2-3 6-3s6 1 6 3M17.400 9.900c-.800.800-2 .800-2.800 0M10.100 7.100C9 7.200 7.700 7.700 6 8.600c-3.500 2-4.700 3.900-3.700 5.600 4.500 7.800 9.500 8.400 11.200 7.400.900-.500 1.900-2.100 1.900-4.700M9.100 16.500c.300-1.100 1.400-1.700 2.400-1.400',
  camera: 'm16 13 5.223 3.482a.5.5 0 0 0 .777-.416V7.870a.5.5 0 0 0-.752-.432L16 10.500M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2z',
  thumb: 'M7 10v12M15 5.880 14 10h5.830a2 2 0 0 1 1.920 2.560l-2.330 8A2 2 0 0 1 17.500 22H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2h2.760a2 2 0 0 0 1.790-1.110L12 2a3.130 3.130 0 0 1 3 3.880Z',
  clock: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0zM12 7v5l3.500 2',
  question: 'M8.500 9a3.500 3.500 0 0 1 7 0c0 2.500-3.500 3-3.500 5.500M12 19v.01',
  hourglass: 'M5 22h14M5 2h14M17 22v-4.170a2 2 0 0 0-.590-1.420L12 12l-4.410 4.410A2 2 0 0 0 7 17.830V22M7 2v4.170a2 2 0 0 0 .590 1.420L12 12l4.410-4.410A2 2 0 0 0 17 6.170V2',
  swap: 'M8 4 4 8l4 4M4 8h16M16 12l4 4-4 4M20 16H4',
  x: 'M6 6l12 12M18 6 6 18',
  bell: 'M18 9a6 6 0 1 0-12 0c0 6-2 7-2 7h16s-2-1-2-7M10 20a2 2 0 0 0 4 0',
  pencil: 'M17 3a2.850 2.850 0 1 1 4 4L7.500 20.500 2 22l1.500-5.500ZM15 5l4 4',
  trash: 'M3 6h18M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2',
};
export const Icon = ({ name, full }: { name: string; full?: boolean }) => (
  <svg class={name === 'play' ? 'i fill' : full ? 'i full' : 'i'} viewBox="0 0 24 24">
    <path d={ICONS[name]} />
  </svg>
);

export interface FocusProps {
  class?: string;
  onOk?: () => void;
  onFocus?: () => void;
  /** Appui long sur OK. */
  onHold?: () => void;
  /** Choisi d'office à l'ouverture. */
  auto?: boolean;
  current?: boolean;
  children?: ComponentChildren;
  style?: any;
}
/** Tout ce que la télécommande peut choisir. */
export const F = ({ onOk, onFocus, onHold, auto, current, children, ...rest }: FocusProps) => (
  <div {...rest} data-f tabIndex={-1} data-auto={auto || undefined} data-current={current || undefined} data-hold={onHold && true} onContextMenu={onHold} onClick={onOk} onFocus={onFocus}>
    {children}
  </div>
);
/** `PillButton` ; [on] : choix actif ; [busy] : l'action est en route. */
export const Button = ({ icon, label, on, busy, class: extra, ...p }: FocusProps & { icon?: string; label: string; on?: boolean; busy?: boolean }) => (
  <F {...p} class={`btn ${on ? 'on' : ''} ${extra || ''}`}>
    {busy ? <div class="spin mini" /> : icon && <Icon name={icon} />}
    <span class="cut">{label}</span>
  </F>
);
/** Pastille ronde : son texte se montre quand elle a le focus ; [full] : icône pleine ; [count] : nombre toujours affiché. */
export const IconButton = ({ icon, label, full, count, ...p }: FocusProps & { icon: string; label: string; full?: boolean; count?: number }) => (
  <F {...p} class={`btn round ${count === undefined ? '' : 'cnt'} ${p.class || ''}`}>
    <Icon name={icon} full={full} />
    <span class="cut">{label}</span>
    {count !== undefined && <b>{count}</b>}
  </F>
);
/** `TabPill` : genre, saison, choix d'un réglage. */
export const Chip = ({ label, on, ...p }: FocusProps & { label: string; on: boolean }) => (
  <F {...p} class={on ? 'chip on' : 'chip'} current={on}>
    {label}
  </F>
);

interface FieldProps {
  value: string;
  hint?: string;
  max?: number;
  auto?: boolean;
  /** Cache ce qui est écrit par des points. */
  hidden?: boolean;
  onInput: (value: string) => void;
}
/** Champ de texte : OK ouvre le clavier de la télé, OK ou Retour le referme. */
export const Field = ({ value, hint, max, auto, hidden, onInput }: FieldProps) => {
  const [editing, setEditing] = useState(false);
  const [focused, setFocused] = useState(false);
  const el = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!editing || !el.current) return;
    // La télé n'ouvre son clavier qu'à l'arrivée du focus.
    el.current.blur();
    el.current.focus();
    return onKeys((code) => {
      if (code !== KEY.back && code !== KEY.ok) return false;
      setEditing(false);
      return true;
    });
  }, [editing]);
  return (
    <div class={focused ? 'field on' : 'field'}>
      <input
        ref={el}
        // Preact ne type `text` que sans l'attribut.
        type={(hidden ? 'password' : 'text') as 'password'}
        data-f
        data-auto={auto || undefined}
        tabIndex={-1}
        readOnly={!editing}
        value={value}
        placeholder={hint}
        maxLength={max || 200}
        onClick={() => setEditing(true)}
        onFocus={() => setFocused(true)}
        onBlur={(e) => {
          setFocused(false);
          if (e.relatedTarget) setEditing(false);
        }}
        onInput={(e) => onInput((e.target as HTMLInputElement).value)}
      />
      {focused && !editing && <span class="mt">{t('profiles_name_hint')}</span>}
    </div>
  );
};

export const bgImage = (src: string) => (src ? { backgroundImage: `url("${src}")` } : {});
/** Crochets perforés du focus, dessinés autour de leur parent. */
export const Brackets = () => [<i class="bk" key="l" />, <i class="bk r" key="r" />];
const Picture = ({ src, children }: { src: string; children?: ComponentChildren }) => (
  <div class="fw">
    <div class="im" style={bgImage(src)}>
      {children}
    </div>
    <Brackets />
  </div>
);
/** À la place d'une image cachée par l'anti-spoil. */
export const Masked = () => (
  <span class="mask">
    <Icon name="eyeoff" />
    {t('spoiler_image')}
  </span>
);
export const Bar = ({ ratio }: { ratio: number }) => (
  <div class="bar">
    <i style={{ width: `${ratio * 100}%` }} />
  </div>
);

export const Poster = ({ item, rank, children, ...p }: FocusProps & { item: { poster: string | null; title?: string }; rank?: number }) => (
  <F {...p} class={rank ? 'card post rank' : 'card post'}>
    {rank && <span class="no">{rank}</span>}
    <Picture src={image(item.poster, 'w342')}>
      {!item.poster && item.title && <span class="nt"><span class="clamp five">{item.title}</span></span>}
      {children}
    </Picture>
  </F>
);
/** Dernière carte d'une rangée : ouvre la liste entière. */
export const SeeAll = (p: FocusProps) => (
  <F {...p} class="card post more">
    <div class="fw">
      <div class="im">
        <span class="go">
          <Icon name="chevron" />
        </span>
        <span class="ct">{t('see_all')}</span>
      </div>
      <Brackets />
    </div>
  </F>
);

interface LandscapeProps extends FocusProps {
  src: string;
  title: string;
  sub: string;
  ratio?: number | null;
  kind: 'resume' | 'ep' | 'vid';
  badge?: string | null;
  watched?: boolean;
  masked?: boolean;
}
export const Landscape = ({ src, title, sub, ratio, kind, badge, watched, masked, ...p }: LandscapeProps) => (
  <F {...p} class={`card land ${kind}`}>
    <Picture src={masked ? '' : src}>
      {masked && <Masked />}
      {badge && <span class="n">{badge}</span>}
      {watched && (
        <span class="seen">
          <Icon name="check" />
        </span>
      )}
      {!!ratio && <Bar ratio={ratio} />}
    </Picture>
    <div class="ct cut">{title}</div>
    <div class={kind === 'resume' ? 'cs cut' : 'cs clamp two'}>{sub}</div>
  </F>
);

/** Titres d'épisode bouche-trous de TMDB (« Épisode 3 »). */
export const placeholder = (name?: string | null) => !name || /^[ÉéEe]pisode\s*\d+$/.test(name.trim());
export const ContinueCard = ({ entry, item, far, ...p }: FocusProps & { entry: library.Continue; item: Item | null; /** Loin du focus : pas d'image, pour ménager la mémoire. */ far?: boolean }) => {
  const left = Math.max(1, Math.floor((entry.progress.duration - entry.progress.position) / 60));
  const known = entry.progress.duration > 0;
  const rest = t('time_left', duration(left));
  const ep = entry.type === 'tv' ? `S${entry.season} ${t('episode_short', entry.episode!)}` : '';
  const name = ep && !hides('episodeNames', entry.id, entry.season!, entry.episode!) && entry.meta ? entry.meta.episodeName : '';
  const sub = ep ? (known ? `${ep}, ${rest}` : [ep, placeholder(name) ? '' : name].filter(Boolean).join(' · ')) : known ? rest.charAt(0).toUpperCase() + rest.slice(1) : '';
  return (
    <Landscape
      {...p}
      kind="resume"
      src={far ? '' : image((entry.meta && entry.meta.backdrop) || (item && item.backdrop), 'w500')}
      title={(item && item.title) || (entry.meta && entry.meta.title) || ''}
      sub={sub}
      ratio={library.ratio(entry.progress)}
    />
  );
};

export const EpisodeCard = ({ ep, tvId, season, fallback, badge, online, ...p }: FocusProps & { ep: Episode; tvId: number; season: number; fallback: string | null; badge: boolean; online?: TitleHistoryEpisode }) => {
  const seen = library.progress(library.progressKey('tv', tvId, season, ep.number));
  const done = library.watched(tvId, season, ep.number);
  // Commencé dans un lecteur web du site : seul le compte le sait.
  const { percent } = mergeEpisode({ percent: library.ratio(seen) * 100, hasProgress: !!seen }, online);
  // Mode anime ([badge] absent) : le nom d'anime-sama est déjà un numéro.
  const hide = (what: 'episodeNames' | 'episodeImages' | 'episodeOverviews') => badge && hides(what, tvId, season, ep.number);
  return (
    <Landscape
      {...p}
      kind="ep"
      src={image(ep.still || fallback, 'w500')}
      masked={hide('episodeImages')}
      title={hide('episodeNames') || !ep.title ? t('episode_n', ep.number) : ep.title}
      sub={[scheduled(ep.airDate), ep.runtime ? t('duration_min', ep.runtime) : '', ep.overview && hide('episodeOverviews') ? t('spoiler_overview') : ep.overview].filter(Boolean).join('. ')}
      ratio={done || percent >= 95 ? null : percent / 100}
      badge={badge ? t('episode_short', ep.number) : null}
      watched={done}
    />
  );
};

const initials = (name: string) => name.split(' ').map((w) => w.charAt(0).toUpperCase()).filter(Boolean).slice(0, 2).join('');
export const CastCard = ({ person, ...p }: FocusProps & { person: { name: string; role: string; photo: string | null } }) => (
  <F {...p} class="cast">
    <div class="fw">
      <div class="ph" style={bgImage(image(person.photo, 'w185'))}>
        {!person.photo && initials(person.name)}
      </div>
      <Brackets />
    </div>
    <div class="nm cut">{person.name}</div>
    <div class="ro cut">{person.role}</div>
  </F>
);

export const Age = ({ n }: { n: number }) => <span class="agebadge">{t('age_badge', n)}</span>;

/** Rangée horizontale avec son titre ; la carte choisie reste calée à gauche. */
export const Strip = ({ title, note, kind = '', pad = 30, children }: { title: ComponentChildren; note?: string; kind?: string; pad?: number; children: ComponentChildren }) => (
  <div class={`row ${kind}`} data-block>
    <div class="rh">
      <h2>{title}</h2>
      {note && <span class="mt cut">{note}</span>}
    </div>
    <div class="strip" data-row data-pin data-sx={pad}>
      {children}
    </div>
  </div>
);

export const Spinner = ({ label }: { label?: string }) => (
  <div class="center alone">
    <div class="spin" />
    {label && <p class="body">{label}</p>}
  </div>
);
/** Écran d'erreur ou page vide, aligné à gauche. */
export const Message = ({ title, body, action, onOk }: { title: string; body?: string; action?: string; onOk?: () => void }) => (
  <div class="msg">
    <h1 class="tt">{title}</h1>
    {body && <p class="body">{body}</p>}
    {action && <Button label={action} onOk={onOk} auto />}
  </div>
);
/** Question dans une boîte au centre, ou sur toute la page (`page`) ; le premier bouton est choisi d'office. */
export const Dialog = ({ title, body, extra, page, actions }: { title: string; body?: string; extra?: ComponentChildren; page?: boolean; actions: Array<{ label: string; icon?: string; onOk: () => void }> }) => (
  <div class={page ? 'veil' : 'veil menu'} data-layer>
    <div class={page ? 'ask page' : 'ask'}>
      <h1 class="tt">{title}</h1>
      {body && <p class="body">{body}</p>}
      {extra}
      <div class="btns" data-row>
        {actions.map((a) => (
          <Button key={a.label} icon={a.icon} label={a.label} onOk={a.onOk} />
        ))}
      </div>
    </div>
  </div>
);

export interface Loaded<T> {
  value: T | null;
  error: boolean;
  retry: () => void;
}
/** Charge une valeur, et de nouveau quand [deps] change ; une réponse dépassée est ignorée. */
/** [every] : relu à cet intervalle, en ms ; ce qui est affiché reste en attendant, et si la lecture échoue. */
export function useLoad<T>(load: () => Promise<T>, deps: any[], every = 0): Loaded<T> {
  const [state, set] = useState<{ value: T | null; error: boolean }>({ value: null, error: false });
  const [again, setAgain] = useState(0);
  const run = useRef(0);
  useEffect(() => {
    const mine = ++run.current;
    set({ value: null, error: false });
    load().then(
      (value) => mine === run.current && set({ value, error: false }),
      () => mine === run.current && set({ value: null, error: true }),
    );
    const timer = every ? setInterval(() => load().then((value) => mine === run.current && set({ value, error: false }), () => {}), every) : null;
    return () => {
      run.current++;
      if (timer) clearInterval(timer);
    };
  }, deps.concat(again));
  return { ...state, retry: () => setAgain((n) => n + 1) };
}

/**
 * La première carte (`auto`), ou « Réessayer », arrive après le haut de la page : le focus la rejoint si personne n'a encore bougé.
 * Une page à onglets reste sur son onglet choisi : elle ne s'en sert que pour une panne.
 */
export function useFirstCard(filled: boolean): void {
  const opened = useRef(Date.now());
  useEffect(() => {
    if (filled && untouched(opened.current)) focusDefault();
  }, [filled]);
}

export interface Action {
  icon: string;
  label: string;
  onOk: () => void;
}
/** Menu de l'appui long sur une carte ; Retour le ferme. */
export const Menu = ({ title, sub, picture, actions, onClose }: { title: string; sub: string; picture: string | null; actions: Action[]; onClose: () => void }) => {
  useEffect(() => onKeys((code) => code === KEY.back && (onClose(), true)), []);
  return (
    <div class="veil menu" data-layer>
      <div class="mn">
        <div class="mh">
          <div class="im" style={picture ? bgImage(picture) : {}}>
            {!picture && <Masked />}
          </div>
          <div>
            <div class="pt cut">{title}</div>
            <div class="mt cut">{sub}</div>
          </div>
        </div>
        {actions.map((a) => (
          <F
            key={a.label}
            class="mi"
            onOk={() => {
              onClose();
              a.onOk();
            }}
          >
            <Icon name={a.icon} />
            <span>{a.label}</span>
          </F>
        ))}
      </div>
    </div>
  );
};
