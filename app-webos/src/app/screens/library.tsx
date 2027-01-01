import { useEffect, useState } from 'preact/hooks';
import { limit } from '../lib/age';
import { t } from '../lib/i18n';
import * as nav from '../lib/nav';
import * as shelves from '../lib/shelves';
import { Entry, Shelf, SHELVES } from '../lib/shelves';
import { useStore } from '../lib/store';
import { allowed, Item, keyOf, tmdb } from '../lib/tmdb';
import { Button, Chip, F, Field, Icon, Poster, useLoad } from '../ui/parts';
import { TitlePoster } from './browse';

const TITLES: { [s in Shelf]: string } = { watchlist: 'nav_watchlist', favorites: 'library_favorites', watched: 'library_watched' };
const EMPTY: { [s in Shelf]: string } = { watchlist: 'empty_watchlist', favorites: 'library_empty_favorites', watched: 'library_empty_watched' };
export const isSaga = (i: Entry) => i.type === 'collection';
export const toCard = (e: Entry) => ({ id: e.id, type: e.type, title: e.title, poster: e.poster, overview: '', backdrop: null, year: '', rating: 0 }) as Item;

export const EntryPoster = ({ entry, auto }: { entry: Entry; auto?: boolean }) =>
  isSaga(entry) ? <Poster item={entry} auto={auto} onOk={() => nav.open('saga', { id: entry.id })} /> : <TitlePoster item={toCard(entry)} auto={auto} />;

/** Titres et affiches qui manquent (marques posées par le serveur), lus sur TMDB quelques fiches à la fois. */
function useFilled(list: Entry[]): { [key: string]: Entry } {
  const [filled, setFilled] = useState<{ [key: string]: Entry }>({});
  const missing = list.filter((i) => (!i.title || !i.poster) && !filled[keyOf(i)]);
  useEffect(() => {
    let alive = true;
    (async () => {
      for (let i = 0; i < missing.length && alive; i += 6) {
        const found: { [key: string]: Entry } = {};
        await Promise.all(
          missing.slice(i, i + 6).map((e) =>
            tmdb(`/${e.type}/${e.id}`).then(
              (d) => (found[keyOf(e)] = { ...e, title: d.title || d.name || e.title, poster: d.poster_path || null }),
              () => {},
            ),
          ),
        );
        if (alive) setFilled((old) => ({ ...old, ...found }));
      }
    })();
    return () => {
      alive = false;
    };
  }, [list.map(keyOf).join()]);
  return filled;
}

/** « Ma liste » : étagères et listes perso, un onglet chacune. */
export function LibraryScreen() {
  useStore();
  const [chosen, setTab] = useState<string>('watchlist');
  const lists = shelves.lists();
  const own = lists.filter((l) => l.id === chosen)[0];
  // Liste supprimée sur le site pendant qu'elle est ouverte.
  const shelf: Shelf | null = own ? null : SHELVES.filter((s) => s === chosen)[0] || 'watchlist';
  const seen = new Set<string>();
  const all = (own ? own.items : shelves.entries(shelf!)).filter((i) => !seen.has(keyOf(i)) && !!seen.add(keyOf(i)));
  const filled = useFilled(all);
  const age = limit();
  const ok = useLoad(async () => new Set((age ? await allowed(all.filter((i) => !isSaga(i)).map(toCard)) : []).map(keyOf)), [all.map(keyOf).join(), age]);
  const shown = age ? (ok.value ? all.filter((i) => ok.value!.has(keyOf(i))) : null) : all;
  return (
    <div class={own ? 'page lib own' : 'page lib'}>
      <h1 class="tt cut">{own ? own.name : t(TITLES[shelf!])}</h1>
      <div class="chips" data-row data-sx="24">
        {SHELVES.map((s) => (
          <Chip key={s} label={t(TITLES[s])} on={s === shelf} onOk={() => setTab(s)} />
        ))}
        {lists.map((l) => (
          <Chip key={l.id} label={l.name} on={l === own} onOk={() => setTab(l.id)} />
        ))}
        <F class="chip" onOk={() => nav.open('listname', { onSave: (name: string) => setTab(shelves.createList(name) || chosen) })}>
          <Icon name="plus" />
          {t('list_new')}
        </F>
      </div>
      {own && (
        <div class="btns" data-row>
          <Button icon="pencil" label={t('list_rename')} onOk={() => nav.open('listname', { name: own.name, onSave: (name: string) => shelves.renameList(own.id, name) })} />
          <Button
            icon="trash"
            label={t('list_delete')}
            onOk={() =>
              nav.open('ask', {
                title: t('list_delete_title'),
                body: t('list_delete_body', own.name),
                actions: [
                  { label: t('list_cancel'), onOk: () => nav.close() },
                  {
                    label: t('list_delete'),
                    onOk: () => {
                      setTab('watchlist');
                      shelves.deleteList(own.id);
                      nav.close();
                    },
                  },
                ],
              })
            }
          />
        </div>
      )}
      <div class="wish" data-sy key={own ? own.id : shelf!}>
        <div class="grid">
          {(shown || []).map((e) => {
            const i = filled[keyOf(e)] || e;
            return <EntryPoster key={keyOf(i)} entry={i} />;
          })}
        </div>
        {!shown && <p class="body">{t('grid_loading')}</p>}
        {shown && !shown.length && <p class="body">{t(all.length ? 'age_watchlist_hidden' : own ? 'library_empty_list' : EMPTY[shelf!])}</p>}
      </div>
    </div>
  );
}

/** « Ajouter à une liste » : les listes perso avec une coche, et « Nouvelle liste ». */
export function ListPicker({ item }: { item: Entry }) {
  useStore();
  const bare: Entry = { id: item.id, type: item.type, title: item.title, poster: item.poster };
  // Le site montre l'affiche gardée dans la liste : elle est cherchée avant d'ajouter le titre.
  const entry = useFilled([bare])[keyOf(bare)] || bare;
  const lists = shelves.lists();
  return (
    <div class="picker">
      <h1 class="tt">{t('list_add_title')}</h1>
      <p class="body cut">{item.title}</p>
      <div class="ls" data-sy>
        {lists.map((l, n) => {
          const on = shelves.inList(l, entry);
          return (
            <F key={l.id} class="tog" auto={n === 0} onOk={() => shelves.toggleInList(l.id, entry)}>
              <span class={on ? 'tick on' : 'tick'}>{on && <Icon name="check" />}</span>
              <div class="nmb cut">{l.name}</div>
              <span class="mt">{l.items.length}</span>
            </F>
          );
        })}
        <F class="tog" onOk={() => nav.open('listname', { onSave: (name: string) => shelves.createList(name, entry) })}>
          <Icon name="plus" />
          <div class="nmb">{t('list_new')}</div>
        </F>
      </div>
      <Button label={t('list_done')} onOk={() => nav.close()} />
    </div>
  );
}

/** Nom d'une liste, nouvelle ou à renommer. */
export function ListName({ name = '', onSave }: { name?: string; onSave: (name: string) => void }) {
  const [value, setValue] = useState(name);
  return (
    <div class="veil menu">
      <div class="ask">
        <h1 class="tt">{t(name ? 'list_rename_title' : 'list_new')}</h1>
        <Field auto value={value} max={100} hint={t('list_name')} onInput={setValue} />
        <div class="btns" data-row>
          <Button label={t('list_cancel')} onOk={() => nav.close()} />
          {/* Bas depuis le champ : « Enregistrer ». */}
          <Button
            current
            class={value.trim() ? '' : 'no'}
            label={t('list_save')}
            onOk={() => {
              if (!value.trim()) return;
              onSave(value);
              nav.close();
            }}
          />
        </div>
      </div>
    </div>
  );
}
