import { useEffect, useRef, useState } from 'preact/hooks';
import { stripSagaSuffix } from '../../../../src/utils/sagaInfo';
import { limit } from '../lib/age';
import { sagaProgress } from '../lib/explore';
import { current, focus, onKeys } from '../lib/focus';
import { collapse, Extras, extras, fold, NOTHING, words } from '../lib/found';
import { failure, t } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as store from '../lib/store';
import { Found, keyOf, search } from '../lib/tmdb';
import { Button, CastCard, F, Icon, Poster } from '../ui/parts';
import { openItem, TitlePoster, Watched } from './browse';

/** Clavier : six touches par ligne (port de `SearchInput.kt`). */
const PAGES: Array<[string, string]> = [
  ['abc', "abcdefghijklmnopqrstuvwxyzéèêàçùôî'-"],
  ['àéç', "àâäáãåéèêëíìîïóòôöõúùûüÿçñœæßø'-:.,&"],
  ['123 &?', '1234567890.,\'-:!?&()/+=%"«»;_*@#€$°~`'],
];
const MAX = 80;

/** Titres qui complètent le texte tapé : chaque mot commence un mot du titre, dans l'ordre. */
export function suggestions(query: string, titles: string[]): string[] {
  const q = fold(query);
  const typed = words(q);
  if (!typed.length) return [];
  const seen = new Set<string>();
  const good = titles.map(collapse).filter((title) => {
    const f = fold(title);
    if (!f || f === q || seen.has(f)) return false;
    seen.add(f);
    let i = 0;
    words(f).forEach((w) => i < typed.length && w.startsWith(typed[i]) && i++);
    return i === typed.length;
  });
  const starts = (s: string) => fold(s).startsWith(q);
  return good.filter(starts).concat(good.filter((s) => !starts(s))).slice(0, 4);
}

export function SearchScreen() {
  store.useStore();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [found, setFound] = useState<(Found & Extras) | null>(null);
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading');
  const [again, setAgain] = useState(0);
  /** Après un choix dans une liste, le focus ira sur le premier résultat. */
  const jump = useRef(false);
  const keys = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const recent = store.recent();
  const useful = collapse(query).length >= 2 ? collapse(query) : '';

  const type = (c: string) => setQuery((q) => (q.length >= MAX || (c === ' ' && (!q || q.endsWith(' '))) ? q : q + c));
  const erase = () => setQuery((q) => q.slice(0, -1));
  const firstKey = () => focus(keys.current && keys.current.querySelector<HTMLElement>('[data-auto]'));
  const firstResult = () => focus(results.current && results.current.querySelector<HTMLElement>('.card, .cast'));
  const { sagas, people } = found || NOTHING;
  const items = (found && found.items) || [];
  const some = items.length + sagas.length + people.length > 0;
  const pick = (text: string) => {
    if (text === query && some) return firstResult();
    firstKey();
    jump.current = true;
    setQuery(text.slice(0, MAX));
  };

  useEffect(() => {
    const mine = ++run.current;
    if (!useful) return setFound(null);
    setState('loading');
    const timer = setTimeout(
      () =>
        Promise.all([search(useful), extras(useful)]).then(
          ([f, more]) => {
            if (mine !== run.current) return;
            setFound({ ...f, ...more });
            setState('done');
          },
          () => {
            if (mine !== run.current) return;
            setFound(null);
            setState('failed');
          },
        ),
      350,
    );
    return () => clearTimeout(timer);
  }, [useful, limit(), again]);
  useEffect(() => {
    if (results.current) results.current.scrollTop = 0;
    if (!jump.current || state === 'loading') return;
    jump.current = false;
    firstResult();
  }, [found, state]);

  // Clavier branché à la télé, ou chiffres de la télécommande.
  const typing = useRef(false);
  useEffect(
    () =>
      onKeys((code, e) => {
        if (nav.top()!.name !== 'search' || e.ctrlKey || e.altKey) return false;
        jump.current = false;
        const c = current();
        if (e.keyCode === 8 && query) erase();
        else if (code === 13 && typing.current && some) {
          typing.current = false;
          return firstResult();
        } else if (e.key && e.key.length === 1) type(e.key.toLowerCase());
        else {
          typing.current = false;
          return false;
        }
        typing.current = true;
        if (!c || !keys.current!.contains(c)) firstKey();
        return true;
      }),
    [query, some],
  );

  const choose = (open: () => void) => {
    const key = fold(useful);
    store.setRecent([useful].concat(recent.filter((r) => fold(r) !== key)).slice(0, 8));
    open();
  };
  const lines: string[][] = [];
  PAGES[page][1].split('').forEach((c, i) => (i % 6 ? lines[lines.length - 1].push(c) : lines.push([c])));
  const proposed = found ? suggestions(query, found.known) : [];
  const message =
    state === 'failed' ? failure()
      : some ? ''
        : state === 'loading' ? t('search_loading')
          : t(found && found.hidden ? 'age_search_empty' : 'search_empty', useful);
  return (
    <div>
      <div class="keys" data-col ref={keys}>
        <div class="query">
          <Icon name="search" />
          {query && (
            <div class="q">
              <span>{query}</span>
            </div>
          )}
          <i key={query} />
          {!query && <em>{t('search_hint')}</em>}
        </div>
        <div class="kt">
          {PAGES.map(([name], i) => (
            <F class={i === page ? 'key on' : 'key'} key={name} onOk={() => setPage(i)}>
              {name}
            </F>
          ))}
        </div>
        {lines.map((l, n) => (
          <div class="kl" key={n}>
            {l.map((c, i) => (
              <F class="key" key={i} auto={!n && !i} onOk={() => type(c)}>
                {c}
              </F>
            ))}
          </div>
        ))}
        <div class="kl">
          <F class="key w" onOk={() => type(' ')}>
            {t('search_space')}
          </F>
          <F class="key" onOk={erase}>
            <Icon name="delete" />
          </F>
          <F class="key w" onOk={() => setQuery('')}>
            {t('search_clear')}
          </F>
        </div>
      </div>
      <div class="found" data-col>
        {!useful ? (
          <div class="rec">
            {!recent.length && <p class="body">{t('search_start')}</p>}
            {recent.length > 0 && <h2>{t('search_recent')}</h2>}
            {recent.map((r) => (
              <div key={r}>
                <Button icon="history" label={r} onOk={() => pick(r)} />
              </div>
            ))}
            {recent.length > 0 && (
              <Button
                icon="delete"
                label={t('search_recent_clear')}
                onOk={() => {
                  firstKey();
                  store.setRecent([]);
                }}
              />
            )}
          </div>
        ) : (
          <div>
            {proposed.length > 0 && (
              <div class="sugg">
                {proposed.map((s) => (
                  <Button key={s} icon="search" label={s} onOk={() => pick(s)} />
                ))}
              </div>
            )}
            <div class={proposed.length ? 'in with' : 'in'} data-sy ref={results}>
              {message && <p class="body" style={{ paddingTop: '24px' }}>{message}</p>}
              {state === 'failed' && (
                <div style={{ paddingTop: '28px' }}>
                  <Button label={t('action_retry')} onOk={() => (firstKey(), setAgain(again + 1))} />
                </div>
              )}
              {sagas.length > 0 && <h2>{t('sagas_title')}</h2>}
              {sagas.length > 0 && (
                <div class="grid named">
                  {sagas.map((s) => (
                    <div class="nc" key={s.id}>
                      <Poster item={s} onOk={() => choose(() => nav.open('saga', { id: s.id }))} />
                      <div class="ct clamp three">{stripSagaSuffix(s.name)}</div>
                      <div class="cs">
                        <Watched s={s} watched={sagaProgress(s.films).watched} />
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {people.length > 0 && <h2>{t('search_people')}</h2>}
              {people.length > 0 && (
                <div class="strip" data-row data-pin data-sx="32">
                  {people.map((p) => (
                    <CastCard
                      key={p.id}
                      person={{ name: p.name, role: p.job ? t(`search_job_${p.job}`) : '', photo: p.photo }}
                      onOk={() => choose(() => nav.open('person', { id: p.id, name: p.name, photo: p.photo }))}
                    />
                  ))}
                </div>
              )}
              {items.length > 0 && sagas.length + people.length > 0 && <h2>{t('search_titles')}</h2>}
              <div class="grid">
                {items.map((i) => (
                  <TitlePoster key={keyOf(i)} item={i} onOk={() => choose(() => openItem(i))} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
