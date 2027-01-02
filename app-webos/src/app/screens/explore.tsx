import { useEffect, useRef, useState } from 'preact/hooks';
import { parseDateKey, toDateKey } from '../../../../src/utils/calendarEntries';
import { localDay } from '../../../../src/utils/tvSeasons';
import { getSagaRating, getSagaYears, stripSagaSuffix } from '../../../../src/utils/sagaInfo';
import type { MovieAlert, ShowAlert } from '../../../../src/types/alerts';
import { MediaType } from '../../shared/types';
import { limit } from '../lib/age';
import { Alert, ALERTS, alerts, ANIME_KEYWORD, calendar, discover, dueAlerts, Filter, GENRES, MOVIE_ALERTS, movieAlerts, ORIGINS, sagaProgress, SHOW_ALERTS, showAlerts, shows, SORTS, withType, lucky } from '../lib/explore';
import { current, focus } from '../lib/focus';
import { duration, failure, stars, t, tmdbLang } from '../lib/i18n';
import { canWatchlist } from '../lib/marks';
import * as nav from '../lib/nav';
import { providers, refreshAlertDates, Release, releases, Saga, saga, sagaRuntimes, sagas, TOP_KINDS, TOP_PERIODS, topTen } from '../lib/releases';
import * as shelves from '../lib/shelves';
import { start } from '../lib/start';
import * as store from '../lib/store';
import { image, Item, keyOf, list } from '../lib/tmdb';
import { bgImage, Brackets, Button, Chip, F, Icon, IconButton, Message, Poster, Spinner, Strip, useFirstCard, useLoad } from '../ui/parts';
import { Badge, openItem, PosterGrid, ProviderCard, SagaCard, TitlePoster, usePages, Watched } from './browse';

const PAGES: Array<[string, string]> = [['topten', 'trophy'], ['sagas', 'layers'], ['calendar', 'cal'], ['surprise', 'dice'], ['discover', 'sliders'],
  ['cinegraph', 'graph'], ['shared', 'people'], ['year', 'chart'], ['requests', 'listplus']];
const TYPES: MediaType[] = ['movie', 'tv'];
/** Par ordre alphabétique, dans la langue de l'appli. */
const genresOf = (type: MediaType) => GENRES[type].map((id) => ({ id, name: t(`genre_${id}`) })).sort((a, b) => a.name.localeCompare(b.name));
const nameOf = (type: MediaType) => t(type === 'movie' ? 'nav_movies' : 'nav_series');
const Failed = ({ title, onOk }: { title: string; onOk: () => void }) => <Message title={t(title)} body={failure(title === 'topten_error')} action={t('action_retry')} onOk={onOk} />;

/** « Explorer » : pages du site qui ne sont pas des rangées, plateformes, genres et origines. */
export function ExploreScreen() {
  // Sans clé ou sans réseau, les pages du haut restent ouvertes.
  const all = useLoad(() => providers(), []).value || [];
  const open = (filter: Filter) => nav.open('discover', { filter });
  return (
    <div class="scroll expl" data-sy="row" data-off="200">
      <h1 class="tt">{t('nav_explore')}</h1>
      <div class="strip" data-row data-pin data-sx="168" data-block>
        {PAGES.filter(([name]) => shows(name, limit())).map(([name, icon], n) => (
          <F key={name} class="card xt" auto={n === 0} onOk={() => nav.open(name)}>
            <div class="fw">
              <div class="im">
                <Icon name={icon} />
                <span>{t(`${name}_title`)}</span>
              </div>
              <Brackets />
            </div>
          </F>
        ))}
      </div>
      {all.length > 0 && (
        <Strip title={t('explore_providers')} pad={168}>
          {all.map((p) => (
            <ProviderCard key={p.id} p={p} />
          ))}
        </Strip>
      )}
      {TYPES.map((type) => (
        <Strip key={type} title={t(`explore_${type}_genres`)} pad={168}>
          {genresOf(type).map((g) => (
            <Button key={g.id} label={g.name} onOk={() => open({ type, genres: [g.id] })} />
          ))}
        </Strip>
      ))}
      <Strip title={t('explore_origins')} pad={168}>
        {Object.keys(ORIGINS).map((origin) => (
          <Button key={origin} label={t(`origin_${origin}`)} onOk={() => open({ type: 'tv', origin })} />
        ))}
      </Strip>
      <div style={{ height: '96px' }} />
    </div>
  );
}

export function TopTenScreen() {
  const [kind, setKind] = useState('movies');
  const [period, setPeriod] = useState('week');
  const l = useLoad(() => topTen(kind, period), [kind, period, limit()]);
  useFirstCard(l.error);
  return (
    <div class="scroll sub" data-sy="row" data-off="240">
      <h1 class="tt">{t('topten_title')}</h1>
      <div class="chips" data-row data-sx="24">
        {TOP_KINDS.map((k) => (
          <Chip key={k} label={t(k === 'tv' ? 'nav_series' : `nav_${k}`)} on={k === kind} onOk={() => setKind(k)} />
        ))}
        <i class="sep" />
        {TOP_PERIODS.map((p) => (
          <Chip key={p} label={t(`period_${p}`)} on={p === period} onOk={() => setPeriod(p)} />
        ))}
      </div>
      {!l.value && !l.error && <Spinner />}
      {l.error && <Failed title="topten_error" onOk={l.retry} />}
      {l.value && !l.value.length && <p class="body none">{t(limit() ? 'age_grid_empty' : 'topten_empty')}</p>}
      <div class="grid tops">
        {(l.value || []).map((i, n) => (
          <TitlePoster key={keyOf(i)} item={i} rank={n + 1} />
        ))}
      </div>
    </div>
  );
}

export function SagasScreen() {
  store.useStore();
  const l = useLoad(sagas, [limit()]);
  return (
    <div class="scroll sub" data-sy>
      <h1 class="tt">{t('sagas_title')}</h1>
      {!l.value && !l.error && <Spinner />}
      {l.error && <Failed title="sagas_error" onOk={l.retry} />}
      {l.value && !l.value.length && <p class="body none">{t('age_grid_empty')}</p>}
      <div class="grid named">
        {(l.value || []).map((s, n) => (
          <SagaCard key={s.id} s={s} auto={n === 0} />
        ))}
      </div>
    </div>
  );
}
/** Films d'une saga dans l'ordre de sortie : cochés s'ils sont vus, et le prochain à voir. */
const SagaFilms = ({ films, watched, next, runtimes, current: open }: { films: Item[]; watched: number[]; next: number | null; runtimes?: { [id: number]: number } | null; current?: number }) => (
  <div class="strip" data-row data-pin data-sx="168" data-block>
    {films.map((f) => (
      <div class="nc" key={f.id}>
        <TitlePoster item={f}>
          {f.id !== open && watched.indexOf(f.id) >= 0 && (
            <span class="seen">
              <Icon name="check" />
            </span>
          )}
          {(f.id === open || f.id === next) && <span class="next">{t(f.id === open ? 'saga_current' : 'saga_next')}</span>}
        </TitlePoster>
        <div class="ct cut">{f.title}</div>
        <div class="cs">{[f.year, runtimes && runtimes[f.id] ? duration(runtimes[f.id]) : ''].filter(Boolean).join(' · ') || '—'}</div>
        {f.rating > 0 && <div class="cs">{stars(f.rating)}</div>}
      </div>
    ))}
  </div>
);
export function SagaScreen({ id }: { id: number }) {
  store.useStore();
  const l = useLoad(() => saga(id), [id, limit()]);
  const s = l.value;
  const runtimes = useLoad(async (): Promise<{ [id: number]: number }> => (s ? sagaRuntimes(s.films) : {}), [s]).value;
  const minutes = runtimes ? Object.keys(runtimes).reduce((sum, id) => sum + runtimes[+id], 0) : 0;
  if (l.error) return <Failed title="saga_error" onOk={l.retry} />;
  if (!s) return <Spinner />;
  const { watched, next } = sagaProgress(s.films);
  const film = s.films.filter((f) => f.id === next)[0];
  const entry: shelves.Entry = { id, type: 'collection', title: s.name, poster: s.poster };
  const listed = shelves.has('watchlist', entry);
  const liked = shelves.has('favorites', entry);
  const years = getSagaYears(s.films.map((f) => ({ release_date: f.date })));
  const rating = getSagaRating(s.films.map((f) => ({ vote_average: f.rating })));
  return (
    <div class="scroll sagp" data-sy="row" data-off="216">
      <div class="dbg" style={bgImage(image(s.backdrop, 'w1280'))} />
      <div class="det" data-block>
        <div class="line">
          <span class="badge">{t('saga_badge')}</span>
        </div>
        <h1 class="tt clamp two">{stripSagaSuffix(s.name)}</h1>
        {s.films.length > 0 && (
          <div>
            <div class="meta mt">
              {[t(s.films.length > 1 ? 'saga_films' : 'saga_film_one', s.films.length), years, minutes ? t('saga_total', duration(minutes)) : '', rating ? t('saga_average', stars(rating)) : '']
                .filter(Boolean)
                .map((x) => <span key={x}>{x}</span>)}
            </div>
            <div class="mt">
              <Watched s={s} watched={watched} />
            </div>
            <div class="sbar">
              <i style={{ width: `${(watched.length / s.films.length) * 100}%` }} />
            </div>
          </div>
        )}
        {s.overview && <p class="body clamp three">{s.overview}</p>}
        <div class="btns" data-row>
          {film && (
            <Button
              auto
              icon="play"
              label={t('saga_play', film.title)}
              onOk={() => start({ type: 'movie', id: film.id, title: film.title, backdrop: film.backdrop })}
            />
          )}
          <Button auto={!film} icon={listed ? 'check' : 'plus'} label={t(listed ? 'action_watchlist_remove' : 'action_watchlist_add')} onOk={() => shelves.toggle('watchlist', entry)} />
          <IconButton icon="heart" full={liked} label={t(liked ? 'action_favorite_remove' : 'action_favorite_add')} onOk={() => shelves.toggle('favorites', entry)} />
          <IconButton icon="mark" full={shelves.lists().some((x) => shelves.inList(x, entry))} label={t('action_lists')} onOk={() => nav.open('lists', { item: entry })} />
        </div>
      </div>
      <div style={{ height: '28px' }} />
      {s.films.length ? <SagaFilms films={s.films} watched={watched} next={next} runtimes={runtimes} /> : limit() ? <p class="body none">{t('age_grid_empty')}</p> : null}
    </div>
  );
}
/** Rangée de la saga sur la fiche du film [film]. */
export function SagaRow({ id, name, film }: { id: number; name: string; film: number }) {
  const s = useLoad(() => saga(id), [id, limit()]).value;
  const { watched, next } = s ? sagaProgress(s.films) : { watched: [], next: null };
  return (
    <div class="row extra sagr" data-block>
      <div class="rh">
        <h2>{stripSagaSuffix(s ? s.name : name)}</h2>
        {s && (
          <span class="mt">
            <Watched s={s} watched={watched} />
          </span>
        )}
      </div>
      {s && s.films.length > 1 && <SagaFilms films={s.films} watched={watched} next={next} current={film} />}
      <div class="btns" data-row>
        <Button icon="layers" label={t('saga_open')} onOk={() => nav.open('saga', { id })} />
      </div>
    </div>
  );
}

/** « mercredi 30 décembre ». */
const dayName = (day: string, weekday?: 'long') => parseDateKey(day)!.toLocaleDateString(tmdbLang(), { weekday, day: 'numeric', month: 'long' });
/** « sort aujourd’hui », « sort demain », « sort le 12 janvier ». */
export const outOn = (day: string) => {
  const inDays = (n: number) => toDateKey(new Date(Date.now() + n * 86400000));
  return day === inDays(0) ? t('alert_today') : day === inDays(1) ? t('alert_tomorrow') : t('alert_on', dayName(day));
};
const SCOPES: { [scope: string]: [string, (e: Release) => boolean] } = {
  all: ['calendar_all', () => true],
  mine: ['calendar_mine', (e) => e.mine],
  movie: ['nav_movies', (e) => e.type === 'movie'],
  tv: ['nav_series', (e) => e.type === 'tv'],
};
/** « S2 É4 », « Au cinéma », ou « 17:30 · Épisode 5 · VOSTFR · Reporté » pour un animé. */
const eventText = (e: Release) => {
  if (e.kind === 'episode') return t('player_episode_short', e.season!, e.episode!) + (e.last ? `–${t('episode_short', e.last)}` : '');
  if (e.kind !== 'anime') return t(`calendar_${e.kind}`);
  return [e.time, e.label, e.lang, e.delayed ? t('calendar_delayed') : '', e.estimated ? t('calendar_estimated') : ''].filter(Boolean).join(' · ');
};
/** Trente prochains jours : titres suivis, sorties, épisodes des séries du moment et animés. */
export function CalendarScreen() {
  const [scope, setScope] = useState('all');
  const l = useLoad(() => releases(), [limit()]);
  useFirstCard(l.error);
  const r = l.value;
  const days = r ? calendar(r.lists.map((x) => x.filter(SCOPES[scope][1])), r.from, r.to) : [];
  return (
    <div class="scroll sub" data-sy="row" data-off="260">
      <h1 class="tt">{t('calendar_title')}</h1>
      <div class="chips" data-row data-sx="24" data-block>
        {Object.keys(SCOPES).map((x) => (
          <Chip key={x} label={t(SCOPES[x][0])} on={x === scope} onOk={() => setScope(x)} />
        ))}
      </div>
      {!r && !l.error && <Spinner />}
      {l.error && <Failed title="calendar_error" onOk={l.retry} />}
      {r && r.partial && <p class="body none">{t('calendar_partial')}</p>}
      {r && !days.length && <p class="body none">{t(scope === 'all' ? 'calendar_empty' : 'calendar_empty_filter')}</p>}
      {days.map(({ day, events }) => {
        const name = day === r!.from ? t('calendar_today') : dayName(day, 'long');
        return (
          <div class="row day" key={day} data-block>
            <div class="rh">
              <h2 class={day === r!.from ? 'red' : ''}>{name.charAt(0).toUpperCase() + name.slice(1)}</h2>
            </div>
            <div class="strip" data-row data-pin data-sx="168">
              {events.map((e) => (
                <div class="nc" key={`${keyOf(e.item)}${e.season}${e.episode}${e.label}${e.lang}`}>
                  <TitlePoster item={e.item}>
                    {e.mine && (
                      <span class="mine">
                        <Icon name="mark" full />
                      </span>
                    )}
                  </TitlePoster>
                  <div class="ct cut">{e.item.title}</div>
                  <div class="cs cut">{eventText(e)}</div>
                </div>
              ))}
            </div>
          </div>
        );
      })}
      <div style={{ height: '96px' }} />
    </div>
  );
}

const ANIME = { genres: [16], minRating: 6, keyword: ANIME_KEYWORD };
const LUCKY: { [kind: string]: [string, Filter[]] } = {
  movie: ['badge_movie', [{ type: 'movie', minRating: 6 }]],
  tv: ['badge_tv', [{ type: 'tv', minRating: 6 }]],
  anime: ['surprise_anime', [{ type: 'movie', ...ANIME }, { type: 'tv', ...ANIME }]],
};
const shuffled = <T,>(all: T[]): T[] => all.map((x) => ({ x, at: Math.random() })).sort((a, b) => a.at - b.at).map((e) => e.x);
/** Un titre tiré parmi les populaires, à ouvrir ou à relancer. */
export function SurpriseScreen() {
  const [kind, setKind] = useState('movie');
  const [pick, setPick] = useState<Item | null>(null);
  const [failed, setFailed] = useState<'down' | 'none' | null>(null);
  const pool = useRef<{ [from: string]: Item[] }>({});
  const run = useRef(0);
  // Une réserve par limite d'âge : la changer efface le titre affiché et en tire un autre.
  const from = `${kind}:${limit()}`;
  store.useStore();
  const listed = !!pick && shelves.has('watchlist', pick);
  const draw = async () => {
    const mine = ++run.current;
    setFailed(null);
    let error: typeof failed = null;
    if (!(pool.current[from] || []).length) {
      const specs = LUCKY[kind][1].map((f) => discover(f));
      const found: Array<Item[] | null> = [];
      // Pages au hasard parmi les vingt premières ; un profil limité en a moins, d'où la première en secours.
      for (const page of shuffled(Array.from({ length: 19 }, (_x, n) => n + 2)).slice(0, 2).concat(1)) {
        found.push(...(await Promise.all(specs.map((spec) => list(spec, page).then((p) => p.items, () => null)))));
        if (mine !== run.current) return;
        if (lucky(found).pool.length >= 30) break;
      }
      const got = lucky(found);
      error = got.error;
      pool.current[from] = shuffled(got.pool);
    }
    const next = pool.current[from].pop();
    if (next) setPick(next);
    else setFailed(error);
  };
  useEffect(() => {
    setPick(null);
    draw();
    return () => {
      run.current++;
    };
  }, [from]);
  return (
    <div class="surp">
      {pick && (
        <div class="bg">
          {pick.backdrop ? <div class="pic fade" key={pick.id} style={bgImage(image(pick.backdrop, 'w1280'))} /> : <div class="pst fade" key={pick.id} style={bgImage(image(pick.poster, 'w500'))} />}
        </div>
      )}
      {!pick && !failed && <Spinner />}
      <div class="sin">
        {pick && (
          <div>
            <div class="line">
              <Badge type={pick.type} />
            </div>
            <h1 class="hh cut">{pick.title}</h1>
            <div class="meta">
              {pick.rating > 0 && <span class="mts">{stars(pick.rating)}</span>}
              {pick.year && <span class="mt">{pick.year}</span>}
            </div>
            <p class="body clamp two">{pick.overview}</p>
          </div>
        )}
        {failed && <p class="body">{t(failed === 'down' ? 'surprise_error' : 'age_grid_empty')}</p>}
      </div>
      <div class="btns" data-row>
        <Button auto icon="dice" label={t('surprise_again')} onOk={draw} />
        {pick && <Button icon="info" label={t('action_open')} onOk={() => openItem(pick)} />}
        {pick && canWatchlist(pick) && <Button icon={listed ? 'check' : 'plus'} label={t(listed ? 'action_watchlist_remove' : 'action_watchlist_add')} onOk={() => shelves.toggle('watchlist', pick)} />}
        <i class="sep" />
        {Object.keys(LUCKY).map((k) => (
          <Chip key={k} label={t(LUCKY[k][0])} on={k === kind} onOk={() => setKind(k)} />
        ))}
      </div>
    </div>
  );
}

type Choice = { label: string; on: boolean; set: Partial<Filter> };
const PARTS = ['genres', 'sort', 'years', 'rating', 'provider', 'origin'];
/** Les cinq dernières années, puis les décennies jusqu'à 1950. */
function yearChoices(now = new Date().getFullYear()): Array<[number, number]> {
  const out = [0, 1, 2, 3, 4].map((n) => [now - n, now - n] as [number, number]);
  for (let y = Math.floor(now / 10) * 10; y >= 1950; y -= 10) out.push([y, y + 9]);
  return out;
}
const yearsName = ([from, to]: [number, number]) => (from === to ? String(from) : t('filter_decade', from));
/** Grille de titres choisis par filtres. */
export function DiscoverScreen({ filter }: { filter?: Filter }) {
  const [f, setF] = useState<Filter>(filter || { type: 'movie' });
  const [part, setPart] = useState('');
  const all = useLoad(() => providers(f.type), [f.type]).value || [];
  const pages = usePages(discover(f));
  useFirstCard(pages.items.length > 0);
  /** « Effacer » disparaît : la sélection va sur le premier bouton. */
  const clear = () => {
    const row = (current() as HTMLElement).closest('[data-row]');
    focus(row && row.querySelector<HTMLElement>('[data-f]'));
    setF({ type: f.type });
  };
  const genres = f.genres || [];
  const names = genresOf(f.type).filter((g) => genres.indexOf(g.id) >= 0).map((g) => g.name);
  const provider = all.filter((p) => p.id === f.provider)[0];
  /** Valeur choisie, écrite sur le bouton ; vide quand elle ne filtre rien. */
  const values: { [part: string]: string } = {
    genres: names.length > 2 ? `${names[0]} +${names.length - 1}` : names.join(', '),
    sort: f.sort && f.sort !== 'popular' ? t(`sort_${f.sort}`) : '',
    years: f.years ? yearsName(f.years) : '',
    rating: f.minRating ? `★ ${f.minRating}+` : '',
    // Absente de la liste de l'autre type : elle filtre toujours, « Effacer » doit rester.
    provider: provider ? provider.name : f.provider ? t('filter_provider') : '',
    origin: f.origin ? t(`origin_${f.origin}`) : '',
  };
  const none = (key: keyof Filter): Choice => ({ label: t('filter_any'), on: !f[key], set: { [key]: undefined } });
  const choices: { [part: string]: () => Choice[] } = {
    genres: () => genresOf(f.type).map(({ id, name }) => ({ label: name, on: genres.indexOf(id) >= 0, set: { genres: genres.indexOf(id) >= 0 ? genres.filter((x) => x !== id) : genres.concat(id) } })),
    sort: () => SORTS.map((sort) => ({ label: t(`sort_${sort}`), on: sort === (f.sort || 'popular'), set: { sort } })),
    years: () => [none('years')].concat(yearChoices().map((years) => ({ label: yearsName(years), on: !!f.years && f.years.join() === years.join(), set: { years } }))),
    rating: () => [none('minRating')].concat([5, 6, 7, 8].map((minRating) => ({ label: `★ ${minRating}+`, on: minRating === f.minRating, set: { minRating } }))),
    provider: () => [none('provider')].concat(all.map((p) => ({ label: p.name, on: p.id === f.provider, set: { provider: p.id } }))),
    origin: () => [none('origin')].concat(Object.keys(ORIGINS).map((origin) => ({ label: t(`origin_${origin}`), on: origin === f.origin, set: { origin } }))),
  };
  return (
    <div class="scroll sub disc" data-sy>
      <h1 class="tt cut">{(provider && provider.name) || names[0] || nameOf(f.type)}</h1>
      <div class="chips fil" data-row data-sx="24">
        <Button icon="swap" label={nameOf(f.type)} onOk={() => setF(withType(f, f.type === 'movie' ? 'tv' : 'movie'))} />
        {PARTS.map((p) => (
          <F key={p} class={`btn ${part === p ? 'open' : ''} ${values[p] ? 'set' : ''}`} onOk={() => setPart(part === p ? '' : p)}>
            <span>{values[p] || t(`filter_${p}`)}</span>
            <Icon name={part === p ? 'up' : 'down'} />
          </F>
        ))}
        {PARTS.some((p) => !!values[p]) && <Button icon="x" label={t('filter_clear')} onOk={clear} />}
      </div>
      {part && (
        <div class="chips cho2" key={part} data-row data-sx="24">
          {choices[part]().map((c) => (
            <Chip key={c.label} label={c.label} on={c.on} onOk={() => setF({ ...f, ...c.set })} />
          ))}
        </div>
      )}
      <PosterGrid pages={pages} auto onFocus={() => {}} />
    </div>
  );
}

export const BANNER_MS = 8000;
/** Alertes à montrer aujourd’hui, affichées quelques secondes ; jamais par-dessus une lecture ou le choix du profil. */
export function AlertBanner() {
  store.useStore();
  const [shown, setShown] = useState<Array<Alert | MovieAlert | ShowAlert>>([]);
  const top = nav.top();
  const active = !!top && ['player', 'channel', 'trailer', 'profiles', 'link'].indexOf(top.name) < 0;
  // Télé laissée allumée : relu aussi au changement de jour.
  const [today, setToday] = useState(localDay());
  useEffect(() => {
    const timer = setInterval(() => setToday(localDay()), 60000);
    return () => clearInterval(timer);
  }, []);
  // Relu quand la synchro apporte les alertes posées ailleurs.
  useEffect(() => {
    if (!active || shown.length) return;
    let alive = true;
    refreshAlertDates().then((fresh) => {
      if (!alive) return;
      const all = { ...alerts(), ...movieAlerts(), ...showAlerts() };
      const { due, next } = dueAlerts<Alert | MovieAlert | ShowAlert>(all, new Date(), fresh);
      const keep = (key: string, ids: string[]) => {
        const kept = ids.filter((id) => id in next);
        if (kept.length !== ids.length || due.some((a) => ids.indexOf(a.id) >= 0)) store.setJson(key, Object.fromEntries(kept.map((id) => [id, next[id]])));
      };
      const films = Object.keys(movieAlerts());
      const episodes = Object.keys(alerts());
      const series = Object.keys(showAlerts());
      keep(ALERTS, episodes);
      keep(MOVIE_ALERTS, films);
      keep(SHOW_ALERTS, series);
      setShown(due);
    });
    return () => {
      alive = false;
    };
  }, [active, shown.length, store.get(ALERTS), store.get(MOVIE_ALERTS), store.get(SHOW_ALERTS), today]);
  useEffect(() => {
    if (!shown.length) return;
    const timer = setTimeout(() => setShown([]), BANNER_MS);
    return () => clearTimeout(timer);
  }, [shown]);
  const a = shown[0];
  if (!a || !active) return null;
  const more = shown.length - 1;
  const when = outOn(a.airDate!.slice(0, 10));
  return (
    <div class="alrt">
      <Icon name="bell" />
      {('movieId' in a ? t(`alert_due_${a.release}`, a.title, when) : t('alert_due', a.showName, a.season!, a.episode!, when)) + (more > 1 ? t('alert_due_and_more', more) : more ? t('alert_due_and_one') : '')}
    </div>
  );
}
