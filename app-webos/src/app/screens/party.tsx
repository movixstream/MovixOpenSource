import { ComponentChildren, Fragment } from 'preact';
import { useEffect, useState } from 'preact/hooks';
import { SyncMode } from '../../../../src/utils/watchparty';
import { account, cachedProfiles } from '../lib/account';
import { limit } from '../lib/age';
import { current, focus, focusDefault } from '../lib/focus';
import { failure, t, uiLang } from '../lib/i18n';
import * as nav from '../lib/nav';
import { EMOJIS, join, Member, Party, publicRooms, Room, roomInfo, roomOf, Ticket } from '../lib/party';
import { codeIn, gapText, plain, requestOf } from '../lib/partyRules';
import { HttpError, siteNow } from '../lib/service';
import { partyName as chosenName, setPartyName } from '../lib/store';
import { useSides } from '../player/panels';
import { Brackets, Button, F, Field, Icon, Message, Spinner, useLoad } from '../ui/parts';
import { qr } from './account';

/** Place prise dans un salon, à occuper dans le lecteur. */
export interface Seat {
  ticket: Ticket;
  room: Room;
}
/** Nom proposé dans un salon : le dernier choisi, sinon celui du profil. */
export function partyName(): string {
  const mine = account();
  const profile = mine && cachedProfiles().filter((p) => p.id === mine.profileId)[0];
  return chosenName() || (profile ? profile.name : '');
}
/** [joining] : en entrant, 400 veut dire « complet » ; à la création, jamais. */
export function problem(e: any, joining = false): string {
  const known = e instanceof HttpError && [404, 429, 503].concat(joining ? 400 : []).indexOf(e.status) >= 0;
  return t(known ? `party_error_${e.status}` : 'party_error');
}
const names = (list: string[]) => (list.length < 2 ? list.join('') : t('party_and', list.slice(0, -1).join(', '), list[list.length - 1]));

/** « WatchParty » : entrer dans un salon par son code, ou dans un salon public. */
export function PartiesScreen() {
  return limit() ? <Message title={t('live_blocked_title')} body={t('party_blocked')} action={t('age_blocked_back')} onOk={() => nav.root(nav.first(['live', 'party']))} /> : <Rooms />;
}
/** Salons publics relus pendant que l'écran est ouvert, comme sur le site. */
const LIST_REFRESH_MS = 30_000;
function Rooms() {
  const [code, setCode] = useState('');
  const [name, setName] = useState(partyName());
  const [joining, setJoining] = useState('');
  const [wrong, setWrong] = useState('');
  const typed = codeIn(code);
  /** Titre du salon dont le code est tapé. */
  const found = useLoad(async () => (typed ? roomInfo(typed).catch(() => null) : null), [typed]).value;
  const { value: rooms, error, retry } = useLoad(publicRooms, [], LIST_REFRESH_MS);
  const enter = async (wanted: string | null) => {
    if (joining) return;
    if (!wanted) return setWrong(t('party_bad_code'));
    if (!name.trim()) return setWrong(t('party_no_name'));
    setWrong('');
    setJoining(wanted);
    try {
      const ticket = await join(wanted, name.trim());
      const room = await roomOf(ticket);
      const target = requestOf(room.media);
      if (!target) setWrong(t('party_error_title'));
      else {
        // Un nom tapé est gardé ; celui du profil suit le profil.
        if (name.trim() !== partyName()) setPartyName(name.trim());
        nav.open('player', { target: { ...target, title: room.media.title, backdrop: null }, seat: { ticket, room } });
      }
    } catch (e) {
      setWrong(problem(e, true));
    }
    setJoining('');
  };
  return (
    <div class="party" data-sy>
      <h1 class="tt">{t('nav_party')}</h1>
      <p class="body">{t('party_intro')}</p>
      <div class="ent" data-row>
        <Field auto value={code} hint={t('party_code')} onInput={(v) => setCode(v.toUpperCase())} />
        <Field value={name} hint={t('party_name')} max={32} onInput={setName} />
        <Button label={t('party_join')} busy={!!joining && joining === typed} onOk={() => enter(typed)} />
      </div>
      {found && typed && (
        <p class="body">
          {t(found.mediaType === 'tv' ? 'badge_tv' : 'badge_movie')} · <b>{found.title}</b>
        </p>
      )}
      {wrong && <p class="body err">{wrong}</p>}
      <h2>{t('party_public')}</h2>
      {!rooms && !error && <Spinner />}
      {error && (
        <div class="down">
          <h3>{t('party_unreachable')}</h3>
          <p class="body">{failure(true)}</p>
          <Button label={t('action_retry')} onOk={retry} />
        </div>
      )}
      {rooms && !rooms.length && <p class="body">{t('party_none')}</p>}
      <div class="grid">
        {(rooms || []).map((r) => (
          <F key={r.code} class="card prm" onOk={() => enter(r.code)}>
            <div class="fw">
              <div class={joining === r.code ? 'im lost' : 'im'}>
                <div class="nmb clamp">{r.title}</div>
                <div class="mt">
                  <Icon name="people" />
                  <span>{r.participantCount >= r.maxParticipants ? t('party_full') : t('party_seats', r.participantCount, r.maxParticipants)}</span>
                  {typeof r.seasonNumber === 'number' && typeof r.episodeNumber === 'number' && <span>{t('party_episode', r.seasonNumber, r.episodeNumber)}</span>}
                </div>
              </div>
              {joining === r.code && (
                <div class="center">
                  <div class="spin" />
                </div>
              )}
              <Brackets />
            </div>
          </F>
        ))}
      </div>
    </div>
  );
}

const PartyLines = ({ party: r }: { party: Party }) => (
  <Fragment>
    {r.status === 'reconnecting' && <div>{t('party_lost')}</div>}
    {r.awaiting && <div>{t('party_awaiting')}</div>}
    {r.gap !== null && <div>{t(r.gap > 0 ? 'party_behind' : 'party_ahead', gapText(r.gap))}</div>}
    {r.vote && r.voteLeft > 0 && <div>{t('party_vote', r.vote.nickname, gapText(r.vote.seconds), r.voteLeft)}</div>}
    {r.pauseLeft > 0 && <div>{t('party_pause_left', gapText(r.pauseLeft))}</div>}
    {r.waitingFor.length > 0 && <div>{r.waitedFor ? t('party_waiting_you') : t('party_waiting', names(r.waitingFor.map((w) => w.nickname)))}</div>}
    {r.resumeIn > 0 && <div>{t('party_resume_in', r.resumeIn)}</div>}
    {r.excluded && <div>{t('party_excluded')}</div>}
    {r.reactions.map((e) => (
      <div key={e.id}>
        <span class="em">{e.emoji}</span>
        {e.nickname}
      </div>
    ))}
    {r.isHost && r.requests.length > 0 && <div>{t('party_wants', r.requests[0].nickname)}</div>}
    {r.recent.map((m) => (
      <div key={m.id} class={m.type === 'system' ? 'sys' : ''}>
        {m.type !== 'system' && <b>{m.senderNickname}</b>}
        {(uiLang() === 'en' && m.textEn) || plain(m.text)}
      </div>
    ))}
  </Fragment>
);

/** Messages par-dessus la vidéo : celui du lecteur ([text]), puis ceux du salon : invitation, réactions, derniers messages. Rien n'y prend le focus. */
export const Notices = ({ text, party: r, low, invited }: { text: string; party: Party | null | undefined; low: boolean; invited: boolean }) => (
  <div>
    <div class={low ? 'pn low' : 'pn'}>
      {text && <div>{text}</div>}
      {r && <PartyLines party={r} />}
    </div>
    {r && invited && (
      <div class="inv">
        <div class="pt">{t('party_together')}</div>
        <div class="qr" dangerouslySetInnerHTML={{ __html: qr(`https://${siteNow() || 'movix.online'}/watchparty/join/${r.ticket.roomCode}`) }} />
        <div class="cd">{r.ticket.roomCode}</div>
        <p class="mt">{t('party_scan')}</p>
      </div>
    )}
  </div>
);

// Pièces du menu, hors du menu : le lecteur se redessine sans cesse, et le focus se perdrait.
interface RowProps {
  label: string;
  note?: string;
  icon?: string;
  on?: boolean;
  bad?: boolean;
  /** Grisée et sans effet. */
  off?: boolean;
  onOk?: () => void;
}
const Row = ({ label, note, icon, on, bad, off, onOk }: RowProps) => (
  <F class={`opt ${on ? 'on' : ''} ${bad ? 'bad' : ''} ${off ? 'off' : ''} ${icon ? 'ico' : ''}`} onOk={onOk}>
    <div class="l1">
      {icon && <Icon name={icon} />}
      <span class="nmb cut">{label}</span>
      {on && <Icon name="check" />}
    </div>
    {note && (
      <div class="l2">
        <small class="cut">{note}</small>
      </div>
    )}
  </F>
);
const Switch = ({ label, on, onOk }: RowProps) => (
  <F class="opt" onOk={onOk}>
    <div class="l1">
      <span class="nmb cut">{label}</span>
      <span class={on ? 'sw2 on' : 'sw2'} />
    </div>
  </F>
);
const More = ({ name, icon, label, page, open }: { name: string; icon: string; label: string; page: string; open: (page: string) => void }) => (
  <F class={page.split('/')[1] === name ? 'orow on' : 'orow'} data-page={name} onOk={() => open(`party/${name}`)}>
    <Icon name={icon} />
    <span class="nmb">{label}</span>
    <span class="v" />
    <Icon name="chevron" />
  </F>
);
const Group = ({ children }: { children?: ComponentChildren }) => <div class="grp">{children}</div>;

/** Hôte ou co-hôte ; vide pour les autres. */
const roleOf = (r: Party, m: Member) => (m.id === r.room.hostId ? t('party_host') : r.inControl(m.id) ? t('party_cohost') : '');

/** Quatre derniers messages, le plus récent en haut, contre le champ : à l'écran, un message s'efface après 8 s. */
const LastMessages = ({ party: r }: { party: Party }) => {
  const last = r.messages.filter((m) => m.type !== 'system').slice(-4).reverse();
  return last.length ? (
    <div class="last">
      <Group>{t('party_last')}</Group>
      {last.map((m) => (
        <p key={m.id}>
          <b class={r.isMine(m) ? 'me' : ''}>{r.isMine(m) ? t('party_you') : m.senderNickname}</b>
          {plain(m.text)}
        </p>
      ))}
    </div>
  ) : null;
};

/** Classique n'est plus proposé : il reste le secours, montré quand le salon y est. */
const MODES: SyncMode[] = ['pro', 'lossless'];
const SEAT_STEPS = [-5, -1, 1, 5];
const TITLES: { [page: string]: string } = { react: 'party_react', write: 'party_write', people: 'party_people', settings: 'party_settings' };

interface PanelProps {
  party: Party | null;
  page: string;
  open: (page: string | null) => void;
  invited: boolean;
  invite: (on: boolean) => void;
  create: (mode: SyncMode) => void;
  leave: () => void;
}
/** « Regarder ensemble » : ouvrir un salon, puis inviter, réagir, écrire, et pour l'hôte le régler. */
export function PartyPanel({ party: r, page, open, invited, invite, create, leave }: PanelProps) {
  const [draft, setDraft] = useState('');
  const [, asked, who] = page.split('/');
  // L'hôte peut fermer le chat, ou le salon disparaître, pendant que son détail est ouvert.
  const sub = r && (asked === 'write' ? r.canChat : asked && TITLES[asked]) ? asked : '';
  /** Personne à retirer, après confirmation. */
  const leaving = r && r.isHost && sub === 'people' ? r.others.filter((m) => m.id === who)[0] : undefined;
  const rowOf = (name: string) => main.current && main.current.querySelector<HTMLElement>(`[data-page="${name}"]`);
  const { main, side } = useSides(sub ? page : 'party', open, () => rowOf(sub));
  const from = useState({ name: '' })[0];
  const detail = leaving ? `${sub}/${leaving.id}` : sub;
  useEffect(() => {
    if (sub) focusDefault(side.current!);
    else focus(rowOf(from.name)) || focusDefault(main.current!);
    from.name = sub;
  }, [detail]);
  // « Reprendre les commandes » disparaît sous le focus.
  useEffect(() => {
    if (!current()) focusDefault((sub ? side : main).current!);
  });
  const send = () => {
    if (!draft.trim()) return;
    r!.say(draft);
    setDraft('');
    open('party');
  };
  const { controlMode, isPublic, chatEnabled, syncMode } = r ? r.room : ({} as Partial<Room>);
  return (
    <div data-layer>
      <div class="pv" />
      {r && sub && (
        <div class="side s" data-col ref={side} key={detail}>
          <div class="pt">{leaving ? t('party_remove_ask', leaving.nickname) : sub === 'people' ? t('party_people_count', r.members.length, r.room.maxParticipants) : t(TITLES[sub])}</div>
          <div class="list" data-sy>
            {sub === 'react' &&
              EMOJIS.map((e) => (
                <F key={e} class="opt" onOk={() => r.react(e)}>
                  <div class="emo">{e}</div>
                </F>
              ))}
            {sub === 'write' && <Field auto value={draft} hint={t('party_message')} max={500} onInput={setDraft} />}
            {sub === 'write' && <Button label={t('party_send')} onOk={send} />}
            {sub === 'write' && <LastMessages party={r} />}
            {leaving && <Row label={t('party_cancel')} onOk={() => open('party/people')} />}
            {leaving && <Row bad label={t('party_remove')} onOk={() => (r.remove(leaving.id), open('party/people'))} />}
            {sub === 'people' && !leaving &&
              r.members.map((m) => (!r.isHost || m.id === r.me ? (
                <Row key={m.id} label={m.nickname} note={roleOf(r, m)} />
              ) : (
                <div key={m.id}>
                  <Group>{[m.nickname].concat(roleOf(r, m) || []).join(' · ')}</Group>
                  {r.inControl(m.id) && <Row label={t('party_take_back')} onOk={() => r.takeBack(m.id)} />}
                  <Row bad label={t('party_remove')} onOk={() => open(`party/people/${m.id}`)} />
                </div>
              )))}
            {sub === 'settings' && (
              <div>
                <Group>{t('party_mode')}</Group>
                {(r.isHost ? MODES.concat(syncMode === 'classic' ? syncMode : []) : [syncMode!]).map((m) => (
                  <Row key={m} label={t(`party_mode_${m}`)} note={t(`party_mode_${m}_hint`)} on={m === syncMode} onOk={() => r.isHost && m !== syncMode && r.setMode(m)} />
                ))}
                {r.isHost && (
                  <div>
                    <Group>{t('party_max', r.room.maxParticipants)}</Group>
                    {SEAT_STEPS.map((n) => (
                      <Row key={n} label={`${n > 0 ? '+' : '−'}${Math.abs(n)}`} onOk={() => r.setSeats(r.room.maxParticipants + n)} />
                    ))}
                    <Group />
                    <Switch label={t('party_shared')} on={controlMode === 'democratic'} onOk={() => r.shareControl(controlMode !== 'democratic')} />
                    <Switch label={t('party_visible')} on={isPublic} onOk={() => r.setPublic(!isPublic)} />
                    <Switch label={t('party_chat')} on={chatEnabled} onOk={() => r.setChat(!chatEnabled)} />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
      <div class="side m" data-col data-sy ref={main}>
        <div class="pt">{t('party_together')}</div>
        {!r && MODES.map((m) => <Row key={m} label={t('party_open_mode', t(`party_mode_${m}`))} note={t(`party_mode_${m}_hint`)} onOk={() => create(m)} />)}
        {r && (
          <div>
            <Row icon="qr" label={t('party_invite')} note={t('party_room', r.ticket.roomCode)} on={invited} onOk={() => invite(!invited)} />
            {r.isHost &&
              r.requests.map((q) => (
                <div key={q.participantId}>
                  <Group>{t('party_wants', q.nickname)}</Group>
                  <Row label={t('party_accept')} onOk={() => r.answer(q.participantId, true)} />
                  <Row label={t('party_decline')} onOk={() => r.answer(q.participantId, false)} />
                </div>
              ))}
            {r.isHost && r.requests.length > 0 && <Group />}
            <More name="react" icon="smile" label={t('party_react')} page={page} open={open} />
            {r.canChat ? <More name="write" icon="bubble" label={t('party_write')} page={page} open={open} /> : <Row off icon="bubble" label={t('party_chat_off')} />}
            <More name="people" icon="people" label={t('party_people')} page={page} open={open} />
            <More name="settings" icon="sliders" label={t('party_settings')} page={page} open={open} />
            {!r.canControl && <Row icon="hand" label={t(r.asked ? 'party_asked' : 'party_ask')} onOk={() => r.asked || r.askControl()} />}
            <Group>{names(r.members.map((m) => m.nickname))}</Group>
            <Row icon="exit" bad label={t('party_leave')} onOk={leave} />
          </div>
        )}
      </div>
    </div>
  );
}
