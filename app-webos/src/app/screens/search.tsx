import { useEffect, useRef, useState } from 'preact/hooks';
import { limit } from '../lib/age';
import { current, focus, onKeys } from '../lib/focus';
import { t } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as store from '../lib/store';
import { Found, Item, keyOf, search } from '../lib/tmdb';
import { Button, F, Icon } from '../ui/parts';
import { openItem, TitlePoster } from './browse';

/** Clavier : six touches par ligne (port de `SearchInput.kt`). */
const PAGES: Array<[string, string]> = [
  ['abc', "abcdefghijklmnopqrstuvwxyzéèêàçùôî'-"],
  ['àéç', "àâäáãåéèêëíìîïóòôöõúùûüÿçñœæßø'-:.,&"],
  ['123 &?', '1234567890.,\'-:!?&()/+=%"«»;_*@#€$°~`'],
];
const RECENT = 'tv_searches';
const MAX = 80;

const collapse = (s: string) => s.trim().replace(/\s+/g, ' ');
const fold = (s: string) => collapse(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
const words = (s: string) => s.split(/[^a-z0-9\u00c0-\uffff]+/).filter(Boolean);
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
  const [found, setFound] = useState<Found | null>(null);
  const [state, setState] = useState<'loading' | 'done' | 'failed'>('loading');
  /** Après un choix dans une liste, le focus ira sur le premier résultat. */
  const jump = useRef(false);
  const keys = useRef<HTMLDivElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const run = useRef(0);
  const recent = store.json<string[]>(RECENT, []);
  const useful = collapse(query).length >= 2 ? collapse(query) : '';

  const type = (c: string) => setQuery((q) => (q.length >= MAX || (c === ' ' && (!q || q.endsWith(' '))) ? q : q + c));
  const erase = () => setQuery((q) => q.slice(0, -1));
  const firstKey = () => focus(keys.current && keys.current.querySelector<HTMLElement>('[data-auto]'));
  const firstResult = () => focus(results.current && results.current.querySelector<HTMLElement>('.card'));
  const pick = (text: string) => {
    if (text === query && found && found.items.length) return firstResult();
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
        search(useful).then(
          (f) => {
            if (mine !== run.current) return;
            setFound(f);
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
  }, [useful, limit()]);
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
        else if (code === 13 && typing.current && found && found.items.length) return firstResult();
        else if (e.key && e.key.length === 1) type(e.key.toLowerCase());
        else {
          typing.current = false;
          return false;
        }
        typing.current = true;
        if (!c || !keys.current!.contains(c)) firstKey();
        return true;
      }),
    [query, found],
  );

  const choose = (i: Item) => {
    const key = fold(useful);
    store.setJson(RECENT, [useful].concat(recent.filter((r) => fold(r) !== key)).slice(0, 8));
    openItem(i);
  };
  const lines: string[][] = [];
  PAGES[page][1].split('').forEach((c, i) => (i % 6 ? lines[lines.length - 1].push(c) : lines.push([c])));
  const proposed = found ? suggestions(query, found.known) : [];
  const items = (found && found.items) || [];
  const message =
    state === 'failed' ? t('error_body')
      : items.length ? ''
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
                  store.set(RECENT, null);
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
              <div class="grid">
                {items.map((i) => (
                  <TitlePoster key={keyOf(i)} item={i} onOk={() => choose(i)} />
                ))}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
