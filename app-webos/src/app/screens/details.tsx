import { useEffect, useRef, useState } from 'preact/hooks';
import type { MovieAlertRelease } from '../../../../src/types/alerts';
import { toDateKey } from '../../../../src/utils/calendarEntries';
import { MediaType } from '../../shared/types';
import { allows, certificationAge, limit } from '../lib/age';
import { awaitedReleases, formatMovieReleaseDate } from '../../../../src/utils/movieRelease';
import { serverEpisodeMap } from '../../../../src/utils/titleHistoryMerge';
import * as account from '../lib/account';
import * as anime from '../lib/anime';
import { showAlertId } from '../../../../src/utils/releaseAlerts';
import { addMovieAlert, addShowAlert, alertId, ALERTS, alerts, movieAlertId, movieAlerts, removeMovieAlert, removeShowAlert, showAlerts, toggleAlert } from '../lib/explore';
import { KEY, onKeys, untouched } from '../lib/focus';
import { episodesText, failure, genresText, lengthText, seasonName, showStatus, stars, t, tmdbLang, unreleased } from '../lib/i18n';
import * as library from '../lib/library';
import { canWatchlist, isMarked, settle, toggleEpisodes, toggleMarked } from '../lib/marks';
import * as nav from '../lib/nav';
import { trailerUrl } from '../lib/service';
import * as shelves from '../lib/shelves';
import { start } from '../lib/start';
import { sendVote, tapVote, Vote, Votes, votes as readVotes, votesRating } from '../lib/members';
import { antiSpoiler, hides } from '../lib/spoiler';
import { setJson, useStore } from '../lib/store';
import { Credit, Details, details, Episode, episodes, image, Item, keyOf, person } from '../lib/tmdb';
import { CineButton } from './cinegraph';
import { bgImage, Button, CastCard, Chip, EpisodeCard, IconButton, Landscape, Menu, Message, Spinner, Strip, useLoad } from '../ui/parts';
import { Badge, openItem, TitlePoster } from './browse';
import { BANNER_MS, outOn, SagaRow } from './explore';

const VIDEO_TYPES: { [type: string]: string } = {
  Trailer: 'video_trailer', Teaser: 'video_teaser', Clip: 'video_clip', Featurette: 'video_featurette', 'Behind the Scenes': 'video_behind', Bloopers: 'video_behind',
};
/** Titre refusé par la limite d'âge du profil. */
export const Blocked = ({ age }: { age: number | null }) => (
  <Message
    title={t('age_blocked_title')}
    body={age === null ? t('age_blocked_unrated', limit()) : t('age_blocked_rated', age, limit())}
    action={t('age_blocked_back')}
    onOk={() => nav.close()}
  />
);
const certification = (raw: string) => (certificationAge(raw) === 0 ? t('rating_all_ages') : /^\d+$/.test(raw) ? `${raw}+` : raw);
/** Fiche provisoire, le temps que la vraie arrive. */
const stub = (i: Item): Details => ({ ...i, runtime: 0, genres: [], animation: false, imdb: null, seasons: [], aired: 0, status: '', lastAired: null, saga: null, makers: [], cast: [], videos: [], trailer: null, similar: [], age: null, studio: '', next: null, rated: '' });

export function DetailsScreen({ type, id, preview }: { type: MediaType; id: number; preview?: Item }) {
  useStore();
  const l = useLoad(() => details(type, id), [type, id]);
  const full = l.value;
  const tv = type === 'tv';
  /** `undefined` : œuvre encore demandée à anime-sama. */
  const [work, setWork] = useState<anime.AnimeWork | null | undefined>(undefined);
  const [mode, setMode] = useState(false);
  const [season, setSeason] = useState(0);
  /** Épisode dont le menu est ouvert. */
  const [held, setHeld] = useState<Episode | null>(null);
  const known = useLoad(() => account.titleHistory(type, id), [type, id]).value || null;
  const history = tv ? known : null;
  /** Alerte en cours de réglage : la sortie d'un film (ou toute la série), puis le délai. */
  const [asking, setAsking] = useState<MovieAlertRelease | 'which' | 'show' | null>(null);
  const me = (account.account() || { profileId: '' }).profileId;
  /** `null` : nombres pas reçus, les pouces restent seuls. */
  const [votes, setVotes] = useState<Votes | null>(null);
  const voting = useRef(false);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let alive = true;
    setVotes(null);
    readVotes(type, id).then((v) => alive && !voting.current && setVotes((now) => now || v), () => {});
    return () => {
      alive = false;
    };
  }, [type, id, me]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), BANNER_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  const vote = async (v: Vote) => {
    if (!account.account()) return setNotice('vote_account');
    if (voting.current) return;
    voting.current = true;
    setNotice('');
    const before = votes;
    try {
      // Renvoyer le vote déjà compté le retirerait : il faut d'abord le connaître.
      const next = tapVote(before || (await readVotes(type, id)), v);
      setVotes(next);
      setVotes(await sendVote(type, id, next.userVote));
    } catch {
      setVotes(before);
      setNotice('vote_failed');
    }
    voting.current = false;
  };
  const note = votes && votesRating(votes);
  const [opened] = useState(Date.now());

  useEffect(() => {
    if (!full || !tv) return;
    // Marque d'avant ses épisodes, ou épisode sorti depuis.
    if (isMarked(full)) settle(full);
    const at = library.resume(id, full);
    setSeason(at ? at.season : full.seasons[0] ? full.seasons[0].number : 1);
    if (!full.animation) return setWork(null);
    let alive = true;
    anime.series(id).then(
      (w) => {
        if (!alive) return;
        setWork(w);
        if (w && anime.onByDefault(id) && (!at || anime.modeEpisode(w, at.season, at.episode))) {
          setMode(true);
          if (!at) setSeason(1);
        }
      },
      () => alive && setWork(null),
    );
    return () => {
      alive = false;
    };
  }, [full]);

  const inMode = mode && work ? work : null;
  // Réponse du compte arrivée après la fiche : sa saison s'ouvre, si personne n'a encore choisi.
  useEffect(() => {
    if (!full || !history || !untouched(opened)) return;
    const at = library.resume(id, mode ? null : full, history);
    if (at) setSeason(at.season);
  }, [full, history, mode]);
  const seasons = !full || work === undefined
    ? []
    : inMode
      ? inMode.seasons.map((s, i) => ({ number: i + 1, name: s.name || t('season_n', i + 1) }))
      : full.seasons.map((s) => ({ number: s.number, name: seasonName(s.number, s.upcoming) }));
  const counted = !full || inMode ? seasons.length : full.seasons.filter((s) => !s.upcoming).length;
  const eps = useLoad(async () => {
    if (!seasons.length || !season) return [];
    if (inMode) return inMode.seasons[season - 1] ? anime.modeEpisodes(inMode.seasons[season - 1]) : [];
    return episodes(id, season);
  }, [full, season, inMode, seasons.length > 0]);

  // Sous une limite d'âge, rien n'est montré avant de connaître celle du titre.
  const d = full || (preview && !limit() ? stub(preview) : null);
  if (l.error) return <Message title={t('error_title')} body={failure()} action={t('action_retry')} onOk={l.retry} />;
  if (!d) return <Spinner />;
  if (full && !allows(limit(), full.age)) return <Blocked age={full.age} />;

  const at = tv ? library.resume(id, inMode ? null : full, history) : null;
  const online = serverEpisodeMap(inMode ? null : history);
  const play = (s?: number, e?: number) => {
    // Jour déjà connu : pas d'attente avant la lecture.
    const ep = s === season && (eps.value || []).filter((x) => x.number === e)[0];
    const day = !tv ? d.date : inMode ? '' : ep ? ep.airDate || '' : undefined;
    start({ type, id, title: d.title, backdrop: d.backdrop, season: s, episode: e, animeMode: tv ? mode : undefined }, day);
  };
  const soonFilm = tv ? '' : unreleased(d.date);
  const film = tv ? null : library.progress(library.progressKey('movie', id));
  const saved = film && !library.finished(film);
  const from = at || { season: seasons[0] ? seasons[0].number : 1, episode: 1 };
  const listed = shelves.has('watchlist', d);
  const liked = shelves.has('favorites', d);
  const listable = canWatchlist(d, known);
  const awaited = d.releases ? awaitedReleases(d.releases, toDateKey(new Date())) : [];
  const filmAlert = !tv && !!movieAlerts()[movieAlertId(id)];
  const showAlert = tv && !!showAlerts()[showAlertId(id)];
  const ended = d.status === 'Ended' || d.status === 'Canceled';
  const releaseDay = (r: MovieAlertRelease) => formatMovieReleaseDate(d.releases![r], tmdbLang()) || t('alert_date_unknown');
  const video = d.trailer;
  /** Une série ne se lit pas encore vue : son résumé suit celui des épisodes, comme sur le site. */
  const secret = tv && antiSpoiler().enabled && antiSpoiler().episodeOverviews;
  const length = lengthText(type, counted, d.runtime);
  const count = inMode ? inMode.seasons.reduce((n, s) => n + s.episodes.length, 0) : d.aired;
  const seen = isMarked(d);
  /** Marques « Vu » d'épisodes de la saison affichée. */
  const mark = (list: Episode[], on: boolean) => toggleEpisodes(d, season, list, on);
  const heldSeen = !!held && library.watched(id, season, held.number);
  /** Pas encore sorti : on peut demander à être prévenu, pas le marquer vu. */
  const soon = !!held && !!held.airDate && held.airDate > toDateKey(new Date());
  /** Sans date dans une série en cours : pas sorti non plus, et aucun jour où prévenir. */
  const undated = !!held && !inMode && !held.airDate && !ended;
  const alerted = !!held && !!alerts()[alertId(id, season, held.number)];
  const before = held && eps.value ? eps.value.filter((e) => e.number < held.number) : [];
  return (
    <div class="scroll" data-sy="row" data-off="216">
      <div class="dbg" style={bgImage(image(d.backdrop, 'w1280'))} />
      <div class="det" data-block>
        <div class="line">
          <Badge type={type} />
          {d.studio && <span class="kick">{d.studio}</span>}
        </div>
        <h1 class="tt clamp two">{d.title}</h1>
        <div class="meta">
          {seen && <span class="mts">✓ {t('watched')}</span>}
          {/* Mêmes infos et même ordre que la fiche du site. */}
          {d.year && <span class="mt">{d.year}</span>}
          {d.rated && <span class="mt">{certification(d.rated)}</span>}
          {d.rating > 0 && <span class="mts">{stars(d.rating)}</span>}
          {note && <span class="mts">{`${stars(note)} Movix`}</span>}
          {length && <span class="mt">{length}</span>}
          {count > 0 && <span class="mt">{episodesText(count)}</span>}
          {d.genres.length > 0 && <span class="mt cut">{genresText(type, d.genres)}</span>}
          {!tv && d.makers.length > 0 && <span class="mt cut">{d.makers.slice(0, 2).join(', ')}</span>}
          {soonFilm && <span class="mt">{soonFilm}</span>}
          {d.status && <span class="mt">{showStatus(d.status)}</span>}
        </div>
        {d.overview && <p class="body clamp three">{secret ? t('spoiler_overview') : d.overview}</p>}
        <div class="btns" data-row data-sx="168" data-edge="96">
          <Button
            auto
            icon="play"
            label={at ? t('resume_episode', at.season, at.episode) : t(saved ? 'action_resume' : 'action_play')}
            onOk={() => (tv ? play(from.season, from.episode) : play())}
          />
          {video && <Button icon="film" label={t('action_trailer')} onOk={() => nav.open('trailer', { video: video.key, name: video.name })} />}
          <Button class={listable ? '' : 'no'} icon={listed ? 'check' : 'plus'} label={t(listed ? 'action_watchlist_remove' : 'action_watchlist_add')} onOk={() => listable && shelves.toggle('watchlist', d)} />
          {(filmAlert || awaited.length > 0) && (
            <Button icon="bell" label={t(filmAlert ? 'alert_active' : 'alert_add')} onOk={() => (filmAlert ? removeMovieAlert(id) : setAsking(awaited.length > 1 ? 'which' : awaited[0]))} />
          )}
          {tv && (showAlert || (!!d.status && !ended)) && (
            <Button icon="bell" label={t(showAlert ? 'alert_active' : 'alert_add')} onOk={() => (showAlert ? removeShowAlert(id) : setAsking('show'))} />
          )}
          <IconButton icon="heart" full={liked} label={t(liked ? 'action_favorite_remove' : 'action_favorite_add')} onOk={() => shelves.toggle('favorites', d)} />
          <IconButton
            icon="eye"
            full={seen}
            label={t(seen ? 'action_watched_remove' : 'action_watched_add')}
            onOk={() => toggleMarked(d, !seen)}
          />
          <IconButton icon="mark" full={shelves.lists().some((l) => shelves.inList(l, d))} label={t('action_lists')} onOk={() => nav.open('lists', { item: d })} />
          <CineButton center={d} />
          <IconButton icon="thumb" full={!!votes && votes.userVote === 'like'} label={t('vote_like')} count={votes ? votes.likes : undefined} onOk={() => vote('like')} />
          <IconButton class="flip" icon="thumb" full={!!votes && votes.userVote === 'dislike'} label={t('vote_dislike')} count={votes ? votes.dislikes : undefined} onOk={() => vote('dislike')} />
          {work && (
            <Button
              icon={mode ? 'check' : 'spark'}
              label={t('action_anime_mode')}
              onOk={() => {
                // La saison de l'épisode à reprendre, si l'autre découpage l'a ; sinon la première.
                const kept = library.resume(id, mode ? full : null, history);
                const there = !!kept && (mode ? d.seasons.some((s) => s.number === kept.season) : !!anime.modeEpisode(work, kept.season, kept.episode));
                setSeason(there ? kept!.season : mode && d.seasons[0] ? d.seasons[0].number : 1);
                setMode(!mode);
              }}
            />
          )}
        </div>
      </div>
      {seasons.length > 0 && (
        <div class="seasons">
          <div class="chips" data-row data-sx="168" data-block data-off="324">
            {seasons.map((s) => (
              <Chip key={s.number} label={s.name} on={s.number === season} onFocus={() => setSeason(s.number)} onOk={() => setSeason(s.number)} />
            ))}
          </div>
          {!inMode && <HoldHint />}
          <div class="strip" data-row data-pin data-sx="168" data-block data-off="284" key={`${mode}${season}`} style={{ marginTop: 0 }}>
            {(eps.value || []).map((e) => (
              <EpisodeCard key={e.number} ep={e} tvId={id} season={season} fallback={d.backdrop} online={online.get(`${season}:${e.number}`)} badge={!inMode} onOk={() => play(season, e.number)} onHold={inMode ? undefined : () => setHeld(e)} />
            ))}
          </div>
        </div>
      )}
      {d.saga && <SagaRow id={d.saga.id} name={d.saga.name} film={id} />}
      {d.cast.length > 0 && (
        <Strip title={t('details_cast')} kind="extra" pad={168}>
          {d.cast.map((c) => (
            <CastCard key={c.id} person={c} onOk={() => nav.open('person', { id: c.id, name: c.name, photo: c.photo })} />
          ))}
        </Strip>
      )}
      {d.videos.length > 0 && (
        <Strip title={t('details_videos')} kind="extra" pad={168}>
          {d.videos.map((v) => (
            <Landscape
              key={v.key}
              kind="vid"
              src={`https://i.ytimg.com/vi/${v.key}/mqdefault.jpg`}
              title={v.name}
              sub={t(VIDEO_TYPES[v.type] || 'video_other')}
              onOk={() => nav.open('trailer', { video: v.key, name: v.name })}
            />
          ))}
        </Strip>
      )}
      {d.similar.length > 0 && (
        <Strip title={t('details_similar')} kind="extra" pad={168}>
          {d.similar.map((i) => (
            <TitlePoster key={keyOf(i)} item={i} />
          ))}
        </Strip>
      )}
      <div style={{ height: '96px' }} />
      {held && (
        <Menu
          title={hides('episodeNames', id, season, held.number) ? t('episode_n', held.number) : held.title || t('episode_n', held.number)}
          sub={[d.title, t('player_episode_short', season, held.number), soon ? outOn(held.airDate!) : ''].filter(Boolean).join(' · ')}
          picture={hides('episodeImages', id, season, held.number) ? null : image(held.still || d.backdrop, 'w500')}
          onClose={() => setHeld(null)}
          actions={[
            ...(undated ? [] : [soon
              ? { icon: 'bell', label: t(alerted ? 'alert_active' : 'alert_add'), onOk: () => setJson(ALERTS, toggleAlert(alerts(), d, season, held, held.airDate!)) }
              : { icon: heldSeen ? 'eyeoff' : 'eye', label: t(heldSeen ? 'action_watched_remove' : 'action_watched_add'), onOk: () => mark([held], !heldSeen) }]),
            // Marqué par erreur avant sa sortie : la marque se retire.
            ...((soon || undated) && heldSeen ? [{ icon: 'eyeoff', label: t('action_watched_remove'), onOk: () => mark([held], false) }] : []),
            ...(before.length && !soon && !undated ? [{ icon: 'check', label: t('action_watched_upto'), onOk: () => mark(before.concat(held), true) }] : []),
            { icon: 'check', label: t('action_season_watched'), onOk: () => mark(eps.value!, true) },
            { icon: 'eyeoff', label: t('action_season_unwatched'), onOk: () => mark(eps.value!, false) },
          ]}
        />
      )}
      {asking && (
        <Menu
          key={asking}
          title={d.title}
          sub={asking === 'which' ? t('alert_which') : asking === 'show' ? t('alert_show_all') : `${t(`alert_${asking}`)} · ${releaseDay(asking)}`}
          picture={image(d.backdrop, 'w500') || image(d.poster, 'w342')}
          onClose={() => setAsking(null)}
          actions={
            asking === 'which'
              ? awaited.map((r) => ({ icon: r === 'home' ? 'home' : 'film', label: `${t(`alert_${r}`)} · ${releaseDay(r)}`, onOk: () => setAsking(r) }))
              : ([[0, 'alert_same_day'], [1, 'alert_day_before'], [7, 'alert_week_before']] as Array<[0 | 1 | 7, string]>).map(([days, label]) => ({ icon: 'bell', label: t(label), onOk: () => (asking === 'show' ? addShowAlert(d, days) : addMovieAlert(d, asking, d.releases![asking], days)) }))
          }
        />
      )}
      {notice && <div class="alrt">{t(notice)}</div>}
    </div>
  );
}

/** « Maintenir OK pour les options », à côté des saisons. */
export const HoldHint = () => {
  const [start, end] = t('hold_hint').split('OK');
  return (
    <div class="hint">
      {start}
      <b>OK</b>
      {end}
    </div>
  );
};

/** Bande-annonce ou bonus YouTube, dans une page servie par le service local. */
export function Trailer({ video, name }: { video: string; name: string }) {
  const l = useLoad(() => trailerUrl(video), [video]);
  const [state, setState] = useState<'loading' | 'playing' | 'failed'>('loading');
  const [title, setTitle] = useState(true);
  const frame = useRef<HTMLIFrameElement>(null);
  useEffect(() => {
    const late = setTimeout(() => setState((s) => (s === 'loading' ? 'failed' : s)), 20000);
    const said = (e: MessageEvent) => {
      if (e.data === 'movix:playing') setState('playing');
      else if (e.data === 'movix:failed') setState('failed');
      else if (e.data === 'movix:ended') nav.close();
    };
    window.addEventListener('message', said);
    const off = onKeys((code) => {
      const say = (what: any) => {
        if (frame.current && frame.current.contentWindow) frame.current.contentWindow.postMessage(what, '*');
        setTitle(true);
        return true;
      };
      if (code === KEY.ok || code === KEY.play || code === KEY.pause || code === KEY.toggle) return say('toggle');
      if (code === KEY.left || code === KEY.rewind) return say({ seek: -10 });
      if (code === KEY.right || code === KEY.forward) return say({ seek: 10 });
      return code === KEY.up || code === KEY.down;
    });
    return () => {
      clearTimeout(late);
      window.removeEventListener('message', said);
      off();
    };
  }, []);
  useEffect(() => {
    if (state !== 'playing' || !title) return;
    const timer = setTimeout(() => setTitle(false), 3000);
    return () => clearTimeout(timer);
  }, [state, title]);
  const failed = state === 'failed' || l.error;
  return (
    <div class="scroll trailer">
      {l.value && !failed && <iframe ref={frame} src={l.value} allow="autoplay; encrypted-media" tabIndex={-1} />}
      {state === 'loading' && !failed && <Spinner />}
      {failed && (
        <div class="center">
          <div>
            <p class="body">{t('trailer_failed')}</p>
            <p class="mt" style={{ marginTop: '12px' }}>
              {t('trailer_back')}
            </p>
          </div>
        </div>
      )}
      {state === 'playing' && title && <div class="pill">{name}</div>}
    </div>
  );
}

/** Rangée de films ou de séries ; le titre choisi s'écrit à côté du sien. */
const Credits = ({ title, list, auto }: { title: string; list: Credit[]; auto: boolean }) => {
  const [at, setAt] = useState<Credit | null>(null);
  const root = useRef<HTMLDivElement>(null);
  return (
    <div ref={root} onBlur={(e) => !(e.relatedTarget && root.current!.contains(e.relatedTarget as Node)) && setAt(null)}>
      <Strip title={title} note={at ? [at.title, at.year, at.role ? t('person_as', at.role) : ''].filter(Boolean).join(' · ') : ''} pad={168}>
        {list.map((i, n) => (
          <TitlePoster
            key={keyOf(i)}
            item={i}
            auto={auto && n === 0}
            onFocus={() => setAt(i)}
            onOk={() => {
              // Le titre d'où l'on vient : on y retourne, au lieu d'ouvrir une seconde fiche.
              const from = nav.routes()[nav.routes().length - 2];
              if (from && from.name === 'details' && from.props.type === i.type && from.props.id === i.id) nav.close();
              else openItem(i);
            }}
          />
        ))}
      </Strip>
    </div>
  );
};

export function PersonScreen({ id, name, photo }: { id: number; name: string; photo: string | null }) {
  const l = useLoad(() => person(id), [id, limit()]);
  const p = l.value;
  const made = p && p.made.length > 0 && (p.madeFirst || !(p.movies.length || p.series.length));
  const known = p && ((made && p.made[0]) || p.movies[0] || p.series[0]);
  const crew = (auto: boolean) => p && p.made.length > 0 && <Credits title={t('person_made', p.made.length)} list={p.made} auto={auto} />;
  const life = p && p.born ? (p.died ? t('person_lifespan', p.born, p.died) : t('person_born', p.born)) : '';
  const meta = [life, p && p.age ? t('person_age', p.age) : '', p && p.place].filter(Boolean).join(' · ');
  const face = (p && p.photo) || photo;
  const who = (p && p.name) || name;
  const say = (text: string, action: string, onOk: () => void) => (
    <div class="say2">
      <p class="body">{text}</p>
      <Button auto label={action} onOk={onOk} />
    </div>
  );
  return (
    <div class="scroll" data-sy="row" data-off="528">
      {known && known.backdrop && <div class="dbg who" style={bgImage(image(known.backdrop, 'w1280'))} />}
      <div class="who1">
        <div class="ph" style={bgImage(image(face, 'w185'))}>
          {!face && who.split(' ').map((w) => w.charAt(0).toUpperCase()).slice(0, 2).join('')}
        </div>
        <div class="in">
          <h1 class="tt clamp two">{who}</h1>
          {meta && <div class="mt cut">{meta}</div>}
          {p && p.bio && <p class="body clamp three">{p.bio}</p>}
          {p && (
            <div class="btns" data-row>
              <CineButton center={{ type: 'person', id, title: who }} />
            </div>
          )}
        </div>
      </div>
      {!p && !l.error && <Spinner />}
      {l.error && say(t('person_error'), t('action_retry'), l.retry)}
      {p && !known && say(t('person_empty', who), t('person_back'), () => nav.close())}
      {made && crew(true)}
      {p && p.movies.length > 0 && <Credits title={t('person_movies', p.movies.length)} list={p.movies} auto={!made} />}
      {p && p.series.length > 0 && <Credits title={t('person_series', p.series.length)} list={p.series} auto={!p.movies.length && !made} />}
      {!made && crew(false)}
      <div style={{ height: '96px' }} />
    </div>
  );
}
