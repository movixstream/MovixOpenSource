import { useEffect, useRef, useState } from 'preact/hooks';
import { vipKey } from '../lib/account';
import { limit } from '../lib/age';
import { focusDefault, untouched } from '../lib/focus';
import { failure, known, t, tmdbLang, uiLang } from '../lib/i18n';
import * as live from '../lib/live';
import { Channel, FAVORITES } from '../lib/live';
import * as nav from '../lib/nav';
import * as store from '../lib/store';
import { Brackets, Button, Chip, F, Field, Icon, Message, Spinner, useLoad } from '../ui/parts';

/** Dernière liste ouverte sur cette télé. */
const LAST = 'tv_live_catalog';
/** Cartes ajoutées à l'approche du focus : une liste compte des centaines de chaînes. */
const STEP = 60;
/** Entre deux lectures d'une liste de rencontres ouverte (comme les autres télés). */
const REFRESH_MS = 60000;

export const genreName = (g: string) => known(`live_genre_${g === 'Sports' ? 'sport' : g.toLowerCase()}`, g);
const catalogName = (c: live.Catalog) => (c.id === FAVORITES ? t('live_favorites') : known(`live_country_${c.id.replace('vavoo_', '').replace(/-/g, '_')}`, c.name));
/** « France · Sport ». */
export const origin = (c: Channel) => [c.catalog && !c.event ? catalogName({ id: c.catalog, name: '' }) : '', c.genre ? genreName(c.genre) : '', c.event ? c.event.competition : ''].filter(Boolean).join(' · ');

const kickoff = (at: number) => {
  const date = new Date(at);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString(tmdbLang(), { hour: '2-digit', minute: '2-digit', ...(today ? {} : { day: 'numeric', month: 'short' }) });
};

/** Logo de la chaîne ; sans logo, ou s'il est introuvable, son nom. */
const Logo = ({ channel }: { channel: Channel }) => {
  const [missing, setMissing] = useState(false);
  if (channel.logo && !missing) return <img src={channel.logo} onError={() => setMissing(true)} />;
  // Rencontre : l'icône du sport au-dessus du nom, comme sur le site.
  if (channel.event)
    return (
      <div class="ev">
        <span>{channel.event.emoji}</span>
        <b class="clamp">{channel.name}</b>
      </div>
    );
  return <b class="clamp three">{channel.name}</b>;
};
const ChannelCard = ({ channel: c, onOk, onFocus }: { channel: Channel; onOk: () => void; onFocus: () => void }) => (
  <F class={c.playable ? 'card tvc' : 'card tvc lost'} onOk={() => c.playable && onOk()} onHold={c.event ? undefined : () => live.toggleFavorite(c)} onFocus={onFocus}>
    <div class="fw">
      <div class="im">
        <Logo channel={c} />
        {live.isFavorite(c) && (
          <span class="st">
            <Icon name="star" full />
          </span>
        )}
      </div>
      <Brackets />
    </div>
    <div class={c.event ? 'ct clamp' : 'ct cut'}>{c.name}</div>
    {c.event && (
      <div class="cs cut">
        {c.event.live ? <span class="red">{[t('live_now'), c.event.score].filter(Boolean).join(' ')}</span> : c.event.start && kickoff(c.event.start)} {c.event.competition}
      </div>
    )}
  </F>
);

export function LiveScreen() {
  return limit() ? <Message title={t('live_blocked_title')} body={t('live_blocked_body')} action={t('age_blocked_back')} onOk={() => nav.root(nav.first(['live', 'party']))} /> : <Channels />;
}
function Channels() {
  store.useStore();
  const [chosen, setChosen] = useState(store.get(LAST) || '');
  const [genre, setGenre] = useState('');
  const [query, setQuery] = useState('');
  const [count, setCount] = useState(STEP);
  const vip = !!vipKey();
  const lists = useLoad(() => live.loadCatalogs(vip), [vip]);
  const found = lists.value || [];
  const tabs: live.Catalog[] = found.length && live.hasFavorites() ? [{ id: FAVORITES, name: '' }].concat(found) : found;
  const home = uiLang() === 'en' ? 'vavoo_united-kingdom' : 'vavoo_france';
  const at = (tabs.filter((c) => c.id === chosen)[0] || tabs.filter((c) => c.id === home)[0] || tabs[0] || { id: '' }).id;
  const load = useLoad(async () => (at ? live.loadChannels(at) : null), [at]);
  useEffect(() => setCount(STEP), [at, genre, query]);
  // Rencontres : « En direct » et le score suivent l'heure tant que la page reste ouverte.
  const [newer, setNewer] = useState<{ at: string; list: Channel[] } | null>(null);
  useEffect(() => {
    if (!live.isEvents(at)) return;
    const timer = setInterval(() => live.loadChannels(at).then((list) => setNewer({ at, list }), () => {}), REFRESH_MS);
    return () => {
      clearInterval(timer);
      setNewer(null);
    };
  }, [at]);
  const channels = newer && newer.at === at ? newer.list : load.value;

  const failed = lists.error || (load.error && !channels) || (!!lists.value && !found.length);
  // Retirée des favoris, une chaîne quitte leur liste aussitôt.
  const all = (channels || []).filter((c) => at !== FAVORITES || live.isFavorite(c));
  const genres = live.genres(all);
  const shown = live.search(genre ? all.filter((c) => c.genre === genre) : all, query);
  // Favoris à part, tant que rien ne filtre la liste.
  const liked = !genre && !query && at !== FAVORITES ? shown.filter(live.isFavorite) : [];
  const others = liked.length ? shown.filter((c) => !live.isFavorite(c)) : shown;
  const opened = useRef(Date.now());
  const filled = tabs.length > 0;
  // Les onglets arrivent après la page : le focus va sur celui choisi si personne n'a encore bougé.
  useEffect(() => {
    if (filled && untouched(opened.current)) focusDefault();
  }, [filled]);
  const card = (c: Channel, n: number, prefix = '') => (
    <ChannelCard
      key={prefix + c.id}
      channel={c}
      onOk={() => nav.open('channel', { channels: shown.filter((x) => x.playable), channel: c })}
      onFocus={() => !prefix && n > count - 15 && count < others.length && setCount(count + STEP)}
    />
  );
  const pick = (id: string) => {
    if (id === at) return;
    store.set(LAST, id);
    setChosen(id);
    setGenre('');
    setQuery('');
  };
  return (
    <div class="livep" data-sy>
      <div class="hd">
        <h1 class="tt">{t('nav_live')}</h1>
        {all.length > 0 && <Field value={query} hint={t('live_search')} onInput={setQuery} />}
      </div>
      <div class="chips" data-row data-sx="24">
        {tabs.map((c) => (
          <Chip key={c.id} label={catalogName(c)} on={c.id === at} onOk={() => pick(c.id)} />
        ))}
      </div>
      {genres.length > 1 && (
        <div class="chips" data-row data-sx="24">
          {[''].concat(genres).map((g) => (
            <Chip key={g} label={g ? genreName(g) : t('live_genre_all')} on={g === genre} onOk={() => setGenre(g)} />
          ))}
        </div>
      )}
      {failed && (
        <div class="say">
          <h2>{t('live_error_title')}</h2>
          <p class="body">{failure(true)}</p>
          <Button
            auto
            label={t('action_retry')}
            onOk={() => {
              if (load.error) load.retry();
              else lists.retry();
            }}
          />
        </div>
      )}
      {!failed && !channels && <Spinner />}
      {!failed && channels && !shown.length && <p class="body say">{t(live.isEvents(at) ? 'live_empty_events' : 'live_empty')}</p>}
      {all.length > 0 && !live.isEvents(at) && !live.hasFavorites() && (
        <p class="mt say line">
          <Icon name="star" />
          <span>{t('live_hint')}</span>
        </p>
      )}
      {liked.length > 0 && <h2>{t('live_favorites')} <small>{liked.length}</small></h2>}
      {liked.length > 0 && <div class="grid">{liked.map((c, n) => card(c, n, 'favori:'))}</div>}
      {liked.length > 0 && others.length > 0 && <h2>{t('live_others')} <small>{others.length}</small></h2>}
      <div class="grid">{others.slice(0, count).map((c, n) => card(c, n))}</div>
    </div>
  );
}
