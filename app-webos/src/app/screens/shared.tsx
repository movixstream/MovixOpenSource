import { useEffect, useState } from 'preact/hooks';
import { limit } from '../lib/age';
import { failure, t } from '../lib/i18n';
import * as nav from '../lib/nav';
import { codeIn, matching, SharedList, sharedList, sharedLists, titles } from '../lib/sharedLists';
import * as shelves from '../lib/shelves';
import { allowed, image, keyOf } from '../lib/tmdb';
import { Face } from '../ui/avatar';
import { bgImage, Brackets, Button, F, Field, Icon, Message, Spinner, useFirstCard, useLoad } from '../ui/parts';
import { EntryPoster, isSaga, toCard } from './library';

const open = (list: SharedList) => nav.open('sharedlist', { list });
const Card = ({ l, auto }: { l: SharedList; auto: boolean }) => (
  <div>
    <F class="card" auto={auto} onOk={() => open(l)}>
      <div class="fw">
        <div class="im">
          {[0, 1, 2, 3].map((n) => (
            <div key={n} style={bgImage(l.items[n] ? image(l.items[n].poster, 'w185') : '')} />
          ))}
        </div>
        <Brackets />
      </div>
    </F>
    <div class="ct cut">{l.name}</div>
    <div class="by1">
      <Face id={l.author} name={l.author} avatar={l.avatar} />
      <span class="cut">{l.author}</span>
      <span>{l.items.length > 1 ? t('shared_count', l.items.length) : t('shared_count_one')}</span>
      {l.likes > 0 && <span class="line"><Icon name="thumb" />{l.likes}</span>}
    </div>
  </div>
);

/** Listes publiées par les membres ; le code d'une liste reçue ouvre directement la sienne. */
export function SharedListsScreen() {
  const l = useLoad(sharedLists, []);
  const [query, setQuery] = useState('');
  const [state, setState] = useState<'' | 'opening' | 'unknown'>('');
  useEffect(() => setState(''), [query]);
  useFirstCard(!!l.value || l.error);
  const shown = matching(l.value || [], query);
  // Un code reçu s'ouvre même quand le catalogue est en panne.
  const code = (l.value || l.error) && !shown.length ? codeIn(query) : null;
  const find = () => {
    if (state === 'opening') return;
    setState('opening');
    sharedList(code!).then((x) => (setQuery(''), open(x)), () => setState('unknown'));
  };
  return (
    <div class="scroll sub" data-sy>
      <h1 class="tt">{t('shared_title')}</h1>
      <div class="shl" data-row>
        <Field value={query} hint={t('shared_search')} onInput={setQuery} />
        {code && <Button label={t('shared_open')} onOk={find} />}
      </div>
      {state === 'unknown' && <p class="body none err">{t('shared_unknown')}</p>}
      {!l.value && !l.error && <Spinner />}
      {l.error && <Message title={t('shared_error')} body={failure(true)} action={t('action_retry')} onOk={l.retry} />}
      {l.value && !shown.length && state !== 'unknown' && <p class="body none">{t('shared_empty')}</p>}
      <div class="shg">
        {shown.map((x, n) => (
          <Card key={x.code} l={x} auto={!query && n === 0} />
        ))}
      </div>
    </div>
  );
}

/** « 6 titres · 4 films · 1 série · 1 saga » : un type absent n'est pas écrit. */
const counts = (all: shelves.Entry[]) => {
  const of = (type: string) => all.filter((i) => i.type === type).length;
  const say = (n: number, one: string, many: string) => (n > 1 ? t(many, n) : n ? t(one) : '');
  return [say(all.length, 'shared_count_one', 'shared_count'), say(of('movie'), 'saga_film_one', 'saga_films'), say(of('tv'), 'shared_tv_one', 'shared_tv'), say(of('collection'), 'shared_saga_one', 'shared_saga')].filter(Boolean).join(' · ');
};

export function SharedListScreen({ list }: { list: SharedList }) {
  // La limite d'âge peut changer pendant que la liste est ouverte.
  const l = useLoad(async () => {
    const all = titles(list);
    if (!limit()) return all;
    const ok = new Set((await allowed(all.filter((i) => !isSaga(i)).map(toCard))).map(keyOf));
    return all.filter((i) => ok.has(keyOf(i)));
  }, [list.code, limit()]);
  useFirstCard(!!l.value);
  const [copied, setCopied] = useState<boolean | null>(null);
  return (
    <div class="scroll sub lst" data-sy>
      <h1 class="tt clamp two">{list.name}</h1>
      <div class="by1 big" data-row>
        <Face id={list.author} name={list.author} avatar={list.avatar} />
        <span>{t('shared_by', list.author)}</span>
        {l.value && l.value.length > 0 && <span>{counts(l.value)}</span>}
        <Button
          icon={copied ? 'check' : 'plus'}
          label={t(copied ? 'shared_copied' : 'shared_copy')}
          onOk={() => {
            if (!copied) setCopied(!!shelves.createList(list.name, list.items));
          }}
        />
      </div>
      {copied === false && <p class="body none err">{t('shared_copy_failed')}</p>}
      {!l.value && <Spinner />}
      {l.value && !l.value.length && <p class="body none">{t('shared_no_titles')}</p>}
      <div class="grid">
        {(l.value || []).map((i, n) => (
          <EntryPoster key={keyOf(i)} entry={i} auto={n === 0} />
        ))}
      </div>
    </div>
  );
}
