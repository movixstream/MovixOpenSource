import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { account, continueRow, hideContinue } from '../lib/account';
import { limit } from '../lib/age';
import { focusDefault, untouched } from '../lib/focus';
import { genresText, lengthText, stars, t, uiLang } from '../lib/i18n';
import * as library from '../lib/library';
import { isMarked, toggleMarked } from '../lib/marks';
import * as nav from '../lib/nav';
import { HOME_EXTRAS, PAGES, ROWS } from '../lib/rows';
import { trailerUrl } from '../lib/service';
import * as shelves from '../lib/shelves';
import { start } from '../lib/start';
import { hides } from '../lib/spoiler';
import * as store from '../lib/store';
import { allowed, Details, details, Episode, episodes, image, Item, keyOf, list, Page, RowSpec, tmdb, toItem } from '../lib/tmdb';
import { Action, bgImage, Button, Chip, ContinueCard, FocusProps, Menu, Message, placeholder, Poster, SeeAll, Strip } from '../ui/parts';

export const openItem = (i: Item) => nav.open('details', { type: i.type, id: i.id, preview: i });
/** Affiche d'un titre : OK ouvre sa fiche, l'appui long son menu. */
export const TitlePoster = ({ item, ...p }: FocusProps & { item: Item; rank?: number }) => <Poster onOk={() => openItem(item)} {...p} item={item} onHold={() => nav.open('titlemenu', { item })} />;
const titleOf = (r: RowSpec) => (uiLang() === 'fr' ? r.fr : r.en);

/** Rangées de l'accueil (port de `RowRegistry.homeRows`) : les six premières tant que rien n'est réglé. */
export function homeRows(): string[] {
  const { rowOrder, rowHidden } = store.prefs();
  const known = PAGES.home.concat(HOME_EXTRAS);
  const picked = rowOrder.filter((id, i) => known.indexOf(id) >= 0 && rowOrder.indexOf(id) === i);
  const rows = (rowOrder.length ? picked.concat(PAGES.home.filter((id) => picked.indexOf(id) < 0)) : PAGES.home).filter((id) => rowHidden.indexOf(id) < 0);
  return rows.length ? (rowOrder.length ? rows : rows.slice(0, 6)) : PAGES.home.slice(0, 6);
}
export const homeChoices = () => PAGES.home.concat(HOME_EXTRAS).map((id) => ({ id, title: titleOf(ROWS[id]) }));

const GENRES: { [page: string]: number[] } = {
  movies: [28, 12, 35, 18, 27, 53, 878, 10749, 16, 80, 14, 10751, 9648, 99, 10752, 36, 10402, 37],
  series: [10759, 35, 18, 80, 10765, 9648, 16, 10751, 10762, 99, 10764, 10766, 10768, 37],
  anime: [10759, 10765, 35, 18, 9648, 80, 10751, 10762],
};
function genreSpec(page: string, genre: number): RowSpec {
  const tv = page !== 'movies';
  const name = t(`genre_${genre}`);
  const params: any = { with_genres: page === 'anime' ? `16,${genre}` : String(genre), sort_by: 'popularity.desc', 'vote_count.gte': '10' };
  if (page === 'anime') params.with_original_language = 'ja';
  return { id: `genre-${page}-${genre}`, fr: name, en: name, path: tv ? '/discover/tv' : '/discover/movie', type: tv ? 'tv' : 'movie', params };
}

export const Badge = ({ type }: { type: string }) => <span class="badge">{t(type === 'tv' ? 'badge_tv' : 'badge_movie')}</span>;

interface HeroInfo {
  item: Item;
  kicker?: string;
  /** Repos sur un genre ou « Voir tout » : pas de bande-annonce. */
  still?: boolean;
  /** Clé d'une carte « Reprendre » : le bandeau suit la rangée, relue au retour du lecteur. */
  resume?: string;
}
/** Télé réglée avec moins d'animations. */
const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/** Bande-annonce muette derrière le titre, après deux secondes sur une carte et pendant trente au plus. */
function useBanner(hero: HeroInfo | null, on: boolean): { src: string | null; shown: boolean } {
  const [src, setSrc] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const key = hero && on && !still && !hero.still ? keyOf(hero.item) : '';
  useEffect(() => {
    setShown(false);
    setSrc(null);
    if (!key) return;
    let alive = true;
    let end: any = null;
    const stop = () => {
      setShown(false);
      end = setTimeout(() => setSrc(null), 600);
    };
    const said = (e: MessageEvent) => {
      if (e.data === 'movix:playing') {
        // YouTube montre ses boutons au départ : l'image les cache encore un peu.
        clearTimeout(end);
        end = setTimeout(() => {
          setShown(true);
          end = setTimeout(stop, 30000);
        }, 3000);
      } else if (e.data === 'movix:ended') stop();
    };
    window.addEventListener('message', said);
    const timer = setTimeout(async () => {
      try {
        const d = await details(hero!.item.type, hero!.item.id);
        const url = d.videos[0] && (await trailerUrl(d.videos[0].key));
        if (alive && url) setSrc(`${url}?banner`);
      } catch (e) {
        // L'image reste.
      }
    }, 1840);
    return () => {
      alive = false;
      clearTimeout(timer);
      clearTimeout(end);
      window.removeEventListener('message', said);
    };
  }, [key]);
  return { src, shown };
}

/** Titre choisi, en grand au-dessus des rangées. */
const Hero = ({ info, video }: { info: HeroInfo; video: boolean }) => {
  const { kicker } = info;
  const [full, setFull] = useState<Details | null>(null);
  const key = keyOf(info.item);
  // Le catalogue anime n'a ni image de fond ni résumé : la fiche les donne.
  const bare = !info.item.backdrop && !kicker;
  useEffect(() => {
    setFull(null);
    let alive = true;
    const timer = setTimeout(() => details(info.item.type, info.item.id, false).then((d) => alive && setFull(d), () => {}), bare ? 90 : 250);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key]);
  const facts = full && keyOf(full) === key ? full : null;
  const item = bare && facts ? facts : info.item;
  const length = facts && lengthText(facts.type, facts.seasons.filter((s) => !s.upcoming).length, facts.runtime);
  const banner = useBanner(info, video);
  return (
    <div>
      <div class="bg">
        {banner.src && <iframe src={banner.src} allow="autoplay" tabIndex={-1} />}
        <div class="pic fade" key={item.backdrop || ''} style={{ ...bgImage(image(item.backdrop, 'w1280')), opacity: banner.shown ? 0 : 1 }} />
      </div>
      <div class="hero" key={key + (kicker || '')}>
        <div class="line">
          <Badge type={item.type} />
          {kicker && <span class="kick">{kicker}</span>}
        </div>
        <h1 class="hh cut">{item.title}</h1>
        <div class="meta">
          {item.rating > 0 && <span class="mts">{stars(item.rating)}</span>}
          {item.year && <span class="mt">{item.year}</span>}
          {length && <span class="mt">{length}</span>}
          {facts && facts.genres.length > 0 && <span class="mt cut">{genresText(facts.genres)}</span>}
        </div>
        <p class="body clamp two">{item.overview}</p>
      </div>
    </div>
  );
};

type Resume = Array<{ entry: library.Continue; item: Item | null; ep: Pick<Episode, 'title' | 'overview'> | null }>;

/** Affiches d'une liste, page après page. */
export function usePages(spec: RowSpec | null) {
  const [items, setItems] = useState<Item[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'end' | 'error'>('loading');
  const page = useRef(0);
  const busy = useRef(false);
  const run = useRef(0);
  const more = async () => {
    if (!spec || busy.current || page.current < 0) return;
    const mine = run.current;
    busy.current = true;
    setState('loading');
    try {
      // Sous une limite d'âge, une page peut ne rien laisser : on en lit quelques-unes.
      let fresh: Item[] = [];
      let left = true;
      for (let i = 0; i < 4 && left && fresh.length < 12; i++) {
        const p = await list(spec, page.current + 1);
        if (mine !== run.current) return;
        page.current++;
        fresh = fresh.concat(p.items);
        left = p.more;
      }
      if (!left) page.current = -1;
      setItems((old) => {
        const seen = new Set(old.map(keyOf));
        return old.concat(fresh.filter((i) => !seen.has(keyOf(i)) && seen.add(keyOf(i))));
      });
      setState(left ? 'ready' : 'end');
    } catch (e) {
      if (mine === run.current) setState('error');
    } finally {
      if (mine === run.current) busy.current = false;
    }
  };
  useEffect(() => {
    run.current++;
    busy.current = false;
    page.current = 0;
    setItems([]);
    more();
    return () => {
      run.current++;
    };
  }, [spec && spec.id, limit()]);
  return { items, state, more };
}

/** Grille d'affiches qui se remplit en descendant. */
export const PosterGrid = ({ pages, auto, onFocus }: { pages: ReturnType<typeof usePages>; auto: boolean; onFocus: (i: Item) => void }) => {
  const { items, state, more } = pages;
  return (
    <div>
      <div class="grid">
        {items.map((i, n) => (
          <TitlePoster
            key={keyOf(i)}
            item={i}
            auto={auto && n === 0}
            onFocus={() => {
              onFocus(i);
              if (n > items.length - 22 && state === 'ready') more();
            }}
          />
        ))}
      </div>
      <div class="note">
        {state === 'loading' && <div class="mt">{t('grid_loading')}</div>}
        {state === 'error' && <div class="body">{t(items.length ? 'grid_more_failed' : 'error_body')}</div>}
        {state === 'error' && <Button label={t('action_retry')} onOk={more} />}
        {state === 'end' && !items.length && <div class="body">{t(limit() ? 'age_grid_empty' : 'grid_empty')}</div>}
      </div>
    </div>
  );
};

/** Ma liste, favoris, « Vu » et listes perso : communs aux deux menus de l'appui long. */
function shelfActions(item: Item): Action[] {
  const listed = shelves.has('watchlist', item);
  const liked = shelves.has('favorites', item);
  const seen = isMarked(item);
  return [
    { icon: listed ? 'check' : 'plus', label: t(listed ? 'action_watchlist_remove' : 'menu_watchlist_add'), onOk: () => shelves.toggle('watchlist', item) },
    { icon: 'heart', label: t(liked ? 'action_favorite_remove' : 'menu_favorite_add'), onOk: () => shelves.toggle('favorites', item) },
    {
      icon: seen ? 'eyeoff' : 'eye',
      label: t(seen ? 'action_watched_remove' : 'action_watched_add'),
      onOk: () => toggleMarked(item, !seen),
    },
    { icon: 'mark', label: t('list_add_title'), onOk: () => nav.open('lists', { item }) },
  ];
}
/** Appui long sur une affiche. */
export function TitleMenu({ item }: { item: Item }) {
  const tv = item.type === 'tv';
  const at = tv ? library.resume(item.id) : null;
  const film = tv ? null : library.progress(library.progressKey('movie', item.id));
  const saved = tv ? at : film && !library.finished(film);
  const { season, episode } = at || { season: 1, episode: 1 };
  return (
    <Menu
      title={item.title}
      sub={[t(tv ? 'badge_tv' : 'badge_movie'), item.year].filter(Boolean).join(' · ')}
      picture={image(item.backdrop, 'w500') || image(item.poster, 'w342')}
      onClose={() => nav.close()}
      actions={[
        {
          icon: 'play',
          label: t(saved ? 'action_resume' : 'menu_play'),
          onOk: () => start({ type: item.type, id: item.id, title: item.title, backdrop: item.backdrop, season: tv ? season : undefined, episode: tv ? episode : undefined }),
        },
        ...shelfActions(item),
      ]}
    />
  );
}
/** Appui long sur une carte « Reprendre ». */
const ResumeMenu = ({ held: { entry }, item, onHide, onClose }: { held: Resume[0]; item: Item; onHide: () => void; onClose: () => void }) => (
  <Menu
    title={item.title}
    sub={entry.type === 'tv' ? t('player_episode_short', entry.season!, entry.episode!) : t('badge_movie')}
    picture={image(item.backdrop, 'w500')}
    onClose={onClose}
    actions={[
      { icon: 'info', label: t('action_open'), onOk: () => openItem(item) },
      ...shelfActions(item),
      {
        icon: 'minus',
        label: t('action_continue_remove'),
        onOk: () => {
          hideContinue(entry.type, entry.id);
          onHide();
        },
      },
    ]}
  />
);

export function Browse({ page }: { page: string }) {
  const home = page === 'home';
  const specs = (home ? homeRows() : (PAGES as { [p: string]: string[] })[page]).map((id) => ROWS[id]);
  const [genre, setGenre] = useState(0);
  const [hero, setHero] = useState<HeroInfo | null>(null);
  const [rows, setRows] = useState<{ [id: string]: Page | 'error' }>({});
  const [at, setAt] = useState(0);
  /** Carte « Reprendre » qui a le focus. */
  const [card0, setCard0] = useState(0);
  const [resume, setResume] = useState<Resume>([]);
  /** Carte « Reprendre » dont le menu est ouvert. */
  const [held, setHeld] = useState<Resume[0] | null>(null);
  const [again, setAgain] = useState(0);
  const asked = useRef<{ [id: string]: boolean }>({});
  const timer = useRef<any>(null);
  const linked = account();
  const scope = [specs.map((s) => s.id).join(), limit(), uiLang(), linked ? linked.profileId : '', again].join('|');

  useEffect(() => {
    asked.current = {};
    setRows({});
    setHero(null);
    setAt(0);
  }, [scope]);

  // Reprise : relue à chaque retour sur l'accueil.
  const front = nav.top()!.name === page;
  useEffect(() => {
    if (!home || !front) return;
    let alive = true;
    continueRow().then(async (all) => {
      const found: Resume = [];
      // Par paquets : la rangée n'a pas de limite, et TMDB n'est demandé que pour ce que le serveur n'a pas donné.
      for (let n = 0; n < all.length && alive; n += 20) {
        const first = all.slice(n, n + 20);
        const [items, eps] = await Promise.all([
          Promise.all(first.map((e) => e.item || tmdb(`/${e.type}/${e.id}`).then((d) => toItem(d, e.type), () => null))),
          // Nom et résumé de l'épisode en cours, pour le bandeau.
          Promise.all(first.map((e) => (e.item ? { title: (e.meta && e.meta.episodeName) || '', overview: e.episodeOverview || '' } : e.type === 'tv' ? episodes(e.id, e.season!).then((all) => all.filter((x) => x.number === e.episode)[0] || null, () => null) : null))),
        ]);
        const ok = limit() ? new Set((await allowed(items.filter(Boolean) as Item[])).map(keyOf)) : null;
        found.push(...first.map((entry, i) => ({ entry, item: items[i], ep: eps[i] })).filter((r) => (r.item || r.entry.meta) && (!ok || ok.has(keyOf(r.entry)))));
        // Pas raccourcie pendant la relecture : le focus peut être loin dans la rangée.
        if (alive) setResume((now) => (n + 20 >= all.length || found.length > now.length ? found.slice() : now));
      }
      if (alive && !all.length) setResume([]);
    });
    return () => {
      alive = false;
    };
  }, [scope, front]);

  // La reprise arrive après les autres rangées : l'accueil s'ouvre quand même dessus.
  const opened = useRef(Date.now());
  useEffect(() => {
    if (resume.length && front && untouched(opened.current)) focusDefault();
  }, [resume.length > 0]);

  // Rangées chargées à l'approche du focus.
  useEffect(() => {
    let alive = true;
    let ahead = 0;
    specs.forEach((s, n) => {
      // Trois rangées d'avance ; une rangée en panne ne compte pas, la suivante est essayée.
      if (n > at && rows[s.id] !== 'error') ahead++;
      if (ahead > 3 || asked.current[s.id]) return;
      asked.current[s.id] = true;
      const marks = asked.current;
      const put = (p: Page | 'error') => marks === asked.current && setRows((r) => ({ ...r, [s.id]: p }));
      list(s).then(put, () => put('error'));
    });
    return () => {
      alive = false;
      void alive;
    };
  }, [at, scope, rows]);

  const show = (info: HeroInfo) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHero(info), 160);
  };
  /** Le bandeau garde son titre, sans bande-annonce. */
  const rest = () => {
    clearTimeout(timer.current);
    setHero((h) => h && { ...h, still: true });
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const pages = usePages(genre ? genreSpec(page, genre) : null);
  const list0 = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (list0.current) list0.current.scrollTop = 0;
  }, [genre]);
  const lead0 = genre ? pages.items[0] : null;
  useEffect(() => {
    // Genre choisi : le bandeau prend son premier titre.
    if (lead0) setHero({ item: lead0, still: true });
  }, [genre, lead0 && keyOf(lead0)]);

  // Un titre n'est montré que dans la première rangée où il apparaît (hors Top 10).
  const shown = useMemo(() => {
    const seen = new Set<string>();
    return specs.map((spec) => {
      const p = rows[spec.id];
      if (!p || p === 'error') return { spec, items: null, error: p === 'error' };
      const fresh = p.items.filter((i) => !seen.has(keyOf(i)));
      const items = spec.rank || fresh.length < 8 ? p.items : fresh;
      if (!spec.rank) items.forEach((i) => seen.add(keyOf(i)));
      return { spec, items, error: false };
    });
  }, [rows, scope]);

  if (shown.every((r) => r.error)) return <Message title={t('error_title')} body={t('error_body')} action={t('action_retry')} onOk={() => setAgain(again + 1)} />;
  if (shown.every((r) => r.items && !r.items.length))
    return <Message title={t('age_page_empty_title')} body={t('age_page_empty_body', limit())} action={t('action_retry')} onOk={() => setAgain(again + 1)} />;

  const resumeHero = ({ entry, item, ep }: Resume[0]): HeroInfo => {
    const hidden = (what: 'episodeNames' | 'episodeOverviews') => entry.type === 'tv' && hides(what, entry.id, entry.season!, entry.episode!);
    const name = hidden('episodeNames') ? '' : (ep && ep.title) || (entry.meta && entry.meta.episodeName);
    const base = item || { id: entry.id, type: entry.type, title: entry.meta!.title, overview: '', poster: null, backdrop: entry.meta!.backdrop, year: '', rating: 0 };
    // Résumé de l'épisode s'il existe, sinon celui de la série ou du film.
    const about = (ep && ep.overview) || base.overview;
    return {
      item: { ...base, overview: [placeholder(name) ? '' : name, about && hidden('episodeOverviews') ? t('spoiler_overview') : about].filter(Boolean).join(' · ') },
      kicker: entry.type === 'tv' ? t('resume_kicker', entry.season!, entry.episode!) : undefined,
      resume: keyOf(entry),
    };
  };
  const first = shown.filter((r) => r.items && r.items.length)[0];
  const card = hero && hero.resume && resume.filter((r) => keyOf(r.entry) === hero.resume)[0];
  const lead = card ? { ...resumeHero(card), still: hero!.still } : hero || (resume[0] ? resumeHero(resume[0]) : first ? { item: first.items![0] } : null);
  return (
    <div>
      {held && <ResumeMenu held={held} item={{ ...resumeHero(held).item, ...held.item }} onHide={() => setResume(resume.filter((r) => r !== held))} onClose={() => setHeld(null)} />}
      {lead && <Hero info={lead} video={!!hero && front && store.prefs().banner} />}
      <div class="rows" data-sy={genre ? '72' : 'row'} ref={list0}>
        {genre > 0 && <PosterGrid pages={pages} auto={false} onFocus={(item) => show({ item })} />}
        {!genre && home && resume.length > 0 && (
          <Strip title={t('row_continue')} kind="resume" pad={54}>
            {resume.map((r, k) => (
              <ContinueCard
                key={keyOf(r.entry)}
                entry={r.entry}
                item={r.item}
                far={Math.abs(k - card0) > 8}
                onHold={() => setHeld(r)}
                onFocus={() => {
                  setAt(0);
                  setCard0(k);
                  show(resumeHero(r));
                }}
                onOk={() =>
                  start({
                    type: r.entry.type, id: r.entry.id, season: r.entry.season, episode: r.entry.episode, animeMode: r.entry.animeMode, title: (r.item && r.item.title) || r.entry.meta!.title, backdrop: r.item && r.item.backdrop,
                  })
                }
              />
            ))}
          </Strip>
        )}
        {!genre &&
          shown.map(({ spec, items, error }, n) => {
            if (error || (items && items.length < (spec.rank ? 3 : 6))) return null;
            // Rangées loin du focus : cases vides, pour ménager la mémoire de la télé.
            const near = Math.abs(n - at) <= 3;
            return (
              <Strip title={titleOf(spec)} key={spec.id}>
                {(!items || !near) &&
                  [0, 1, 2, 3, 4, 5, 6, 7].map((i) => (
                    <div class="card post" key={`vide${i}`}>
                      <div class="im" />
                    </div>
                  ))}
                {near &&
                  (items || []).map((i, k) => (
                    <TitlePoster
                      key={keyOf(i)}
                      item={i}
                      rank={spec.rank ? k + 1 : undefined}
                      auto={n === 0 && k === 0 && !resume.length}
                      onFocus={() => {
                        setAt(n);
                        show({ item: i });
                      }}
                    />
                  ))}
                {items && near && !spec.rank && (
                  <SeeAll
                    onFocus={() => {
                      setAt(n);
                      rest();
                    }}
                    onOk={() => nav.open('collection', { spec })}
                  />
                )}
              </Strip>
            );
          })}
        {!genre && <div style={{ height: '560px' }} />}
      </div>
      {!home && (
        <div class="genres" data-late>
          <div class="chips" data-row data-sx="24">
            {[0].concat(GENRES[page]).map((g) => (
              <Chip key={g} label={t(g ? `genre_${g}` : 'genre_all')} on={g === genre} onFocus={rest} onOk={() => setGenre(g)} />
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

/** « Voir tout » : la liste entière d'une rangée ; le titre choisi est nommé sous le sien. */
export function Collection({ spec }: { spec: RowSpec }) {
  const pages = usePages(spec);
  const [at, setAt] = useState<Item | null>(null);
  const item = at || pages.items[0];
  return (
    <div>
      <div class="coll">
        <h1 class="cut">{titleOf(spec)}</h1>
        <div class="line">
          {item && <Badge type={item.type} />}
          {item && <span class="mts">{item.title}</span>}
          {item && <span class="mt" style={{ marginLeft: '8px' }}>{[item.year, item.rating > 0 ? stars(item.rating) : ''].filter(Boolean).map((x) => ` · ${x}`).join('')}</span>}
        </div>
      </div>
      <div class="collg" data-sy="24">
        <PosterGrid pages={pages} auto onFocus={setAt} />
      </div>
    </div>
  );
}
