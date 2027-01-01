import { useEffect, useRef, useState } from 'preact/hooks';
import { account } from '../lib/account';
import { failure, t, tmdbLang } from '../lib/i18n';
import { ownRequests, refusal, Request, requests, SORTS, STATUSES } from '../lib/members';
import * as nav from '../lib/nav';
import { details, image, Item } from '../lib/tmdb';
import { bgImage, Button, Chip, F, Icon, Message, Poster, Spinner, useFirstCard, useLoad } from '../ui/parts';
import { openItem } from './browse';

const ICONS: { [status: string]: string } = { pending: 'clock', searching: 'search', added: 'check', rejected: 'x', not_found: 'question', not_found_recent: 'hourglass' };
const Status = ({ status }: { status: string }) => (
  <div class={`rqs ${status}`}>
    <Icon name={ICONS[status]} />
    <span class="cut">{t(`request_${status}`)}</span>
  </div>
);
const Votes = ({ r }: { r: Request }) => (
  <span class="rqv">
    <Icon name="thumb" full={r.voted} />
    {r.votes.toLocaleString(tmdbLang())}
  </span>
);
/** Le serveur ne rend que l'identifiant : l'affiche et le titre viennent de TMDB. */
const useTitle = (r: Request): Item => {
  const l = useLoad(() => details(r.type, r.tmdbId), [r.type, r.tmdbId]);
  return l.value || { id: r.tmdbId, type: r.type, title: l.error ? t('title_unknown') : '', poster: null, backdrop: null, overview: '', year: '', rating: 0 };
};

const Card = ({ r, onFocus }: { r: Request; onFocus: () => void }) => {
  const item = useTitle(r);
  return (
    <div class="nc">
      <Poster item={item} onOk={() => nav.open('request', { r })} onFocus={onFocus} />
      <Status status={r.status} />
      <div class="cs">
        <Votes r={r} />
        {r.season && t('season_n', r.season)}
      </div>
    </div>
  );
};

const SCOPES = ['all', 'made', 'voted'];
/** Titres demandés par les membres, et l'état de ses propres demandes. */
export function RequestsScreen() {
  const [picked, setScope] = useState('all');
  const [sort, setSort] = useState(SORTS[0]);
  const [status, setStatus] = useState('');
  const a = account();
  // Compte délié pendant que la page est ouverte : retour à la liste commune.
  const scope = a ? picked : 'all';
  const l = useLoad(() => (scope === 'all' ? requests(sort, status, 1) : ownRequests(scope === 'made' ? 'requests' : 'votes')), [scope, sort, status, a && a.profileId]);
  const first = l.value;
  const [next, setNext] = useState<{ of: any; items: Request[]; page: number; more: boolean } | null>(null);
  const busy = useRef(false);
  useEffect(() => {
    busy.current = false;
  }, [first]);
  const rest = next && next.of === first ? next : null;
  useFirstCard(l.error);
  const all = first ? first.items.concat(rest ? rest.items : []) : [];
  const more = async () => {
    if (busy.current || !first || !(rest ? rest.more : first.more)) return;
    busy.current = true;
    const page = (rest ? rest.page : 1) + 1;
    const got = await requests(sort, status, page).catch(() => null);
    busy.current = false;
    // Nouvel essai au prochain déplacement.
    if (!got) return;
    // Un vote entre deux pages décale la suivante.
    const known = new Set(all.map((r) => r.id));
    setNext({ of: first, items: (rest ? rest.items : []).concat(got.items.filter((r) => !known.has(r.id))), page, more: got.more });
  };
  return (
    <div class="scroll sub" data-sy="row" data-off="324">
      <h1 class="tt">{t('requests_title')}</h1>
      <div class="chips" data-row data-sx="24" data-block>
        {a && SCOPES.map((s) => <Chip key={s} label={t(`requests_${s}`)} on={s === scope} onOk={() => setScope(s)} />)}
        {a && <i class="sep" />}
        {scope === 'all' && SORTS.map((s) => <Chip key={s} label={t(`requests_${s}`)} on={s === sort} onOk={() => setSort(s)} />)}
      </div>
      {scope === 'all' && (
        <div class="chips rqf" data-row data-sx="24" data-block>
          {[''].concat(STATUSES).map((s) => (
            <Chip key={s} label={t(s ? `request_${s}` : 'requests_any')} on={s === status} onOk={() => setStatus(s)} />
          ))}
        </div>
      )}
      {!first && !l.error && <Spinner />}
      {l.error && <Message title={t('requests_error')} body={failure(true)} action={t('action_retry')} onOk={l.retry} />}
      {first && !all.length && <p class="body none">{t(scope === 'all' && status ? 'requests_no_match' : 'requests_empty')}</p>}
      <div class="grid named rqg">
        {all.map((r, n) => (
          <Card key={r.id} r={r} onFocus={() => n > all.length - 15 && more()} />
        ))}
      </div>
    </div>
  );
}

/** Une demande : son état, le résumé du titre, ce qu'en dit l'équipe, son historique. */
export function RequestScreen({ r }: { r: Request }) {
  const item = useTitle(r);
  return (
    <div class="scroll" data-sy>
      <div class="dbg" style={bgImage(image(item.backdrop, 'w1280'))} />
      <div class="det rq">
        <Status status={r.status} />
        <h1 class="tt clamp two">{item.title}</h1>
        <div class="meta">
          <span class="mt">{r.season ? t('season_n', r.season) : t(r.type === 'movie' ? 'badge_movie' : 'request_show')}</span>
          <span class="mt">
            <Votes r={r} />
          </span>
        </div>
        {item.overview && <p class="body clamp three">{item.overview}</p>}
        <div class="btns" data-row>
          <Button auto icon="info" label={t('action_open')} onOk={() => openItem(item)} />
        </div>
        {/* Chaque bloc se choisit à la télécommande, pour que la page défile jusqu'à lui. */}
        {refusal(r) && (
          <F class="rqb">
            <h2>{t('request_reason')}</h2>
            <p class="body">{refusal(r)}</p>
          </F>
        )}
        {r.notes.map((n, i) => (
          <F class="rqb" key={i}>
            {!i && <h2>{t('request_note')}</h2>}
            <p class="body">{n}</p>
          </F>
        ))}
        {r.history.length > 0 && (
          <F class="rqb">
            <h2>{t('request_history')}</h2>
            {r.history.slice().reverse().map((h, i) => (
              <div class="rqh" key={i}>
                <Status status={h.status} />
                {h.date && <span class="mt">{new Date(h.date).toLocaleDateString(tmdbLang(), { day: 'numeric', month: 'long', year: 'numeric' })}</span>}
                {h.reason && <span class="cut">{h.reason}</span>}
              </div>
            ))}
          </F>
        )}
      </div>
    </div>
  );
}
