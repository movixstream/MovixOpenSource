import { useEffect, useState } from 'preact/hooks';
import { limit } from '../lib/age';
import { t } from '../lib/i18n';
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
      <span>{t('shared_count', l.items.length)}</span>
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
  useFirstCard(!!l.value);
  const shown = matching(l.value || [], query);
  const code = l.value && !shown.length ? codeIn(query) : null;
  const find = () => {
    if (state === 'opening') return;
    setState('opening');
    sharedList(code!).then((x) => (setQuery(''), open(x)), () => setState('unknown'));
  };
  if (l.error)
    return (
      <div class="scroll sub">
        <h1 class="tt">{t('shared_title')}</h1>
        <Message title={t('shared_error')} body={t('error_body')} action={t('action_retry')} onOk={l.retry} />
      </div>
    );
  return (
    <div class="scroll sub" data-sy>
      <h1 class="tt">{t('shared_title')}</h1>
      <div class="shl" data-row>
        <Field value={query} hint={t('shared_search')} onInput={setQuery} />
        {code && <Button label={t('shared_open')} onOk={find} />}
      </div>
      {state === 'unknown' && <p class="body none err">{t('shared_unknown')}</p>}
      {!l.value && <Spinner />}
      {l.value && !shown.length && state !== 'unknown' && <p class="body none">{t('shared_empty')}</p>}
      <div class="shg">
        {shown.map((x, n) => (
          <Card key={x.code} l={x} auto={!query && n === 0} />
        ))}
      </div>
    </div>
  );
}

export function SharedListScreen({ list }: { list: SharedList }) {
  // La limite d'âge peut changer pendant que la liste est ouverte.
  const l = useLoad(async () => {
    const all = titles(list);
    if (!limit()) return all;
    const ok = new Set((await allowed(all.filter((i) => !isSaga(i)).map(toCard))).map(keyOf));
    return all.filter((i) => ok.has(keyOf(i)));
  }, [list.code, limit()]);
  useFirstCard(!!l.value);
  const [copied, setCopied] = useState(false);
  return (
    <div class="scroll sub lst" data-sy>
      <h1 class="tt cut">{list.name}</h1>
      <div class="by1 big" data-row>
        <Face id={list.author} name={list.author} avatar={list.avatar} />
        <span>{t('shared_by', list.author)}</span>
        <Button
          icon={copied ? 'check' : 'plus'}
          label={t(copied ? 'shared_copied' : 'shared_copy')}
          onOk={() => {
            if (!copied && shelves.createList(list.name, list.items)) setCopied(true);
          }}
        />
      </div>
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
