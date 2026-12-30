import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { account, continueRow, hideContinue } from '../lib/account';
import { limit } from '../lib/age';
import { focusDefault, focusRail, untouched } from '../lib/focus';
import { t, uiLang } from '../lib/i18n';
import * as library from '../lib/library';
import { aired, isMarked, setMarked } from '../lib/marks';
import * as nav from '../lib/nav';
import { HOME_EXTRAS, PAGES, ROWS } from '../lib/rows';
import { trailerUrl } from '../lib/service';
import { hides } from '../lib/spoiler';
import * as store from '../lib/store';
import { allowed, details, image, Item, keyOf, list, Page, RowSpec, tmdb, toItem } from '../lib/tmdb';
import { bgImage, Button, Chip, ContinueCard, Menu, Message, placeholder, Poster, SeeAll, Strip, useLoad } from '../ui/parts';

export const openItem = (i: Item) => nav.open('details', { type: i.type, id: i.id, preview: i });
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

export const stars = (rating: number) => `★ ${rating.toFixed(1).replace('.', ',')}`;
export const Badge = ({ type }: { type: string }) => <span class="badge">{t(type === 'tv' ? 'badge_tv' : 'badge_movie')}</span>;

interface HeroInfo {
  item: Item;
  kicker?: string;
  /** Repos sur un genre ou « Voir tout » : pas de bande-annonce. */
  still?: boolean;
}
/** Bande-annonce muette derrière le titre, après deux secondes sur une carte et pendant trente au plus. */
function useBanner(hero: HeroInfo | null, on: boolean): { src: string | null; shown: boolean } {
  const [src, setSrc] = useState<string | null>(null);
  const [shown, setShown] = useState(false);
  const key = hero && on && !hero.still ? keyOf(hero.item) : '';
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
  const [full, setFull] = useState<Item | null>(null);
  const key = keyOf(info.item);
  useEffect(() => {
    setFull(null);
    // Le catalogue anime n'a ni image de fond ni résumé : la fiche les donne.
    if (info.item.backdrop || kicker) return;
    let alive = true;
    const timer = setTimeout(() => details(info.item.type, info.item.id).then((d) => alive && setFull(d), () => {}), 90);
    return () => {
      alive = false;
      clearTimeout(timer);
    };
  }, [key]);
  const item = full && keyOf(full) === key ? full : info.item;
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
        </div>
        <p class="body clamp two">{item.overview}</p>
      </div>
    </div>
  );
};

type Resume = Array<{ entry: library.Continue; item: Item | null }>;

/** Affiches d'une liste, page après page. */
function usePages(spec: RowSpec | null) {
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
const PosterGrid = ({ pages, auto, onFocus }: { pages: ReturnType<typeof usePages>; auto: boolean; onFocus: (i: Item) => void }) => {
  const { items, state, more } = pages;
  return (
    <div>
      <div class="grid">
        {items.map((i, n) => (
          <Poster
            key={keyOf(i)}
            item={i}
            auto={auto && n === 0}
            onOk={() => openItem(i)}
            onFocus={() => {
              onFocus(i);
              if (n > items.length - 22 && state === 'ready') more();
            }}
          />
        ))}
      </div>
      <div class="note">
        {state === 'loading' && <div class="mt">{t('grid_loading')}</div>}
        {state === 'error' && <div class="body">{t('grid_more_failed')}</div>}
        {state === 'error' && <Button label={t('action_retry')} onOk={more} />}
        {state === 'end' && !items.length && <div class="body">{t(limit() ? 'age_grid_empty' : 'grid_empty')}</div>}
      </div>
    </div>
  );
};

/** Appui long sur une carte « Reprendre ». */
const ResumeMenu = ({ held: { entry }, item, onHide, onClose }: { held: Resume[0]; item: Item; onHide: () => void; onClose: () => void }) => {
  const listed = library.inWatchlist(item);
  const seen = isMarked(item);
  return (
    <Menu
      title={item.title}
      sub={entry.type === 'tv' ? t('player_episode_short', entry.season!, entry.episode!) : t('badge_movie')}
      picture={image(item.backdrop, 'w500')}
      onClose={onClose}
      actions={[
        { icon: 'info', label: t('action_open'), onOk: () => openItem(item) },
        { icon: listed ? 'check' : 'plus', label: t(listed ? 'action_watchlist_remove' : 'action_watchlist_add'), onOk: () => library.toggleWatchlist(item) },
        {
          icon: seen ? 'eyeoff' : 'eye',
          label: t(seen ? 'action_watched_remove' : 'action_watched_add'),
          onOk: () => (item.type === 'tv' && !seen ? aired(item.id).then((all) => all && setMarked(item, true, all)) : setMarked(item, !seen)),
        },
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
};

export function Browse({ page }: { page: string }) {
  const home = page === 'home';
  const specs = (home ? homeRows() : (PAGES as { [p: string]: string[] })[page]).map((id) => ROWS[id]);
  const [genre, setGenre] = useState(0);
  const [hero, setHero] = useState<HeroInfo | null>(null);
  const [rows, setRows] = useState<{ [id: string]: Page | 'error' }>({});
  const [at, setAt] = useState(0);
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
      const first = all.slice(0, 20);
      const items = await Promise.all(first.map((e) => tmdb(`/${e.type}/${e.id}`).then((d) => toItem(d, e.type), () => null)));
      const ok = limit() ? new Set((await allowed(items.filter(Boolean) as Item[])).map(keyOf)) : null;
      if (alive) setResume(first.map((entry, i) => ({ entry, item: items[i] })).filter((r) => (r.item || r.entry.meta) && (!ok || ok.has(keyOf(r.entry)))));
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
    specs.slice(0, at + 4).forEach((s) => {
      if (asked.current[s.id]) return;
      asked.current[s.id] = true;
      const marks = asked.current;
      const put = (p: Page | 'error') => marks === asked.current && setRows((r) => ({ ...r, [s.id]: p }));
      list(s).then(put, () => put('error'));
    });
    return () => {
      alive = false;
      void alive;
    };
  }, [at, scope]);

  const show = (item: Item, kicker?: string) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setHero({ item, kicker }), 160);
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

  if (shown.slice(0, 4).every((r) => r.error)) return <Message title={t('error_title')} body={t('error_body')} action={t('action_retry')} onOk={() => setAgain(again + 1)} />;
  if (shown.every((r) => r.items && !r.items.length))
    return <Message title={t('age_page_empty_title')} body={t('age_page_empty_body', limit())} action={t('action_retry')} onOk={() => setAgain(again + 1)} />;

  const resumeHero = ({ entry, item }: Resume[0]): HeroInfo => {
    const name = entry.meta && !(entry.type === 'tv' && hides('episodeNames', entry.id, entry.season!, entry.episode!)) ? entry.meta.episodeName : '';
    const base = item || { id: entry.id, type: entry.type, title: entry.meta!.title, overview: '', poster: null, backdrop: entry.meta!.backdrop, year: '', rating: 0 };
    return {
      item: { ...base, overview: [placeholder(name) ? '' : name, base.overview].filter(Boolean).join(' · ') },
      kicker: entry.type === 'tv' ? t('resume_kicker', entry.season!, entry.episode!) : undefined,
    };
  };
  const first = shown.filter((r) => r.items && r.items.length)[0];
  const lead = hero || (resume[0] ? resumeHero(resume[0]) : first ? { item: first.items![0] } : null);
  return (
    <div>
      {held && <ResumeMenu held={held} item={{ ...resumeHero(held).item, ...held.item }} onHide={() => setResume(resume.filter((r) => r !== held))} onClose={() => setHeld(null)} />}
      {lead && <Hero info={lead} video={!!hero && front && store.prefs().banner} />}
      <div class="rows" data-sy={genre ? '72' : 'row'} ref={list0}>
        {genre > 0 && <PosterGrid pages={pages} auto={false} onFocus={(i) => show(i)} />}
        {!genre && home && resume.length > 0 && (
          <Strip title={t('row_continue')} kind="resume" pad={54}>
            {resume.map((r) => (
              <ContinueCard
                key={keyOf(r.entry)}
                entry={r.entry}
                item={r.item}
                onHold={() => setHeld(r)}
                onFocus={() => {
                  setAt(0);
                  const h = resumeHero(r);
                  show(h.item, h.kicker);
                }}
                onOk={() =>
                  nav.open('player', {
                    target: { type: r.entry.type, id: r.entry.id, season: r.entry.season, episode: r.entry.episode, title: (r.item && r.item.title) || r.entry.meta!.title, backdrop: r.item && r.item.backdrop },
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
                    <Poster
                      key={keyOf(i)}
                      item={i}
                      rank={spec.rank ? k + 1 : undefined}
                      auto={n === 0 && k === 0 && !resume.length}
                      onFocus={() => {
                        setAt(n);
                        show(i);
                      }}
                      onOk={() => openItem(i)}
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
        <div class="genres">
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

export function Watchlist() {
  store.useStore();
  const saved = (['movie', 'tv'] as const).reduce<any[]>((all, type) => all.concat(library.watchlist(type).map((w) => ({ ...w, type }))), []);
  saved.sort((a, b) => ((a.addedAt || '') < (b.addedAt || '') ? 1 : -1));
  const l = useLoad(async () => {
    const items = await Promise.all(
      saved.map(async (s): Promise<Item | null> => {
        if (s.poster_path) return { id: Number(s.id), type: s.type, title: s.title || '', overview: '', poster: s.poster_path, backdrop: null, year: '', rating: 0 };
        return tmdb(`/${s.type}/${s.id}`).then((d) => toItem(d, s.type), () => null);
      }),
    );
    return allowed(items.filter(Boolean) as Item[]);
  }, [saved.map(keyOf).join(), limit()]);
  const empty = !!l.value && !l.value.length;
  useEffect(() => {
    if (empty) focusRail();
  }, [empty]);
  return (
    <div class="page">
      <h1 class="tt">{t('nav_watchlist')}</h1>
      <div class="wish" data-sy>
        <div class="grid">
          {(l.value || []).map((i, n) => (
            <Poster key={keyOf(i)} item={i} auto={n === 0} onOk={() => openItem(i)} />
          ))}
        </div>
      </div>
      {empty && (
        <p class="body" style={{ marginTop: '40px' }}>
          {t(saved.length ? 'age_watchlist_hidden' : 'empty_watchlist')}
        </p>
      )}
    </div>
  );
}
