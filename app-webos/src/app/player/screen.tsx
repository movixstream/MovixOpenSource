import { useEffect, useRef, useState } from 'preact/hooks';
import { SyncMode } from '../../../../src/utils/watchparty';
import { current, focus, KEY, keepFocus, onKeys } from '../lib/focus';
import { limit } from '../lib/age';
import { clock, failure, t } from '../lib/i18n';
import * as nav from '../lib/nav';
import { create, mediaOf, pageOf, Party, roomOf } from '../lib/party';
import { codecName, isAudio, quality } from '../lib/select';
import { hides } from '../lib/spoiler';
import { prefs, useStore } from '../lib/store';
import { image } from '../lib/tmdb';
import { qr } from '../screens/account';
import { Blocked } from '../screens/details';
import { partyName, Notices, PartyPanel, problem, Seat } from '../screens/party';
import { subStyle } from '../screens/settings';
import { bgImage, Button, Dialog, F, Icon, Message, Spinner } from '../ui/parts';
import { Player, Target } from './controller';
import { endOfVideo } from './end';
import { Episodes, NextCard, NextInfo, Panel, parentOf } from './panels';
import { seekStep } from './seek';

const HIDE_MS = 5000;
const NEXT_SECONDS = 10;
/** Une invitation oubliée ne reste pas sur l'image. */
const INVITE_MS = 90000;
/** Salon perdu : « Réessayer » reste proposé ce temps-là. */
const RETRY_MS = 60000;
interface Offer {
  label: string;
  run: () => void;
}
const SKIP: { [k: string]: string } = { intro: 'player_skip_intro', recap: 'player_skip_recap', preview: 'player_skip_preview' };

export function PlayerScreen({ target, seat }: { target: Target; seat?: Seat }) {
  useStore();
  const video = useRef<HTMLVideoElement>(null);
  const player = useRef<Player | null>(null);
  const [, redraw] = useState(0);
  const [shown, setShown] = useState(true);
  /** Page des réglages (vide : leur liste), `episodes`, `party`, ou rien. */
  const [panel, setPanel] = useState<string | null>(null);
  /** Avance commandes cachées : seule la barre se montre. */
  const [barOnly, setBarOnly] = useState(false);
  /** Commandes cachées par Retour pendant une pause : elles reviennent à la touche suivante ou à la prochaine pause. */
  const [tucked, setTucked] = useState(false);
  /** Focus sur « Épisode suivant » : sa carte s'affiche. */
  const [peek, setPeek] = useState(false);
  const [formatOk, setFormatOk] = useState('');
  const [seekTo, setSeekTo] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [still, setStill] = useState(false);
  const [count, setCount] = useState<number | null>(null);
  const hide = useRef<any>(null);
  const hideBar = useRef<any>(null);
  const party = useRef<Party | null>(null);
  const [invited, setInvited] = useState(false);
  /** Salon perdu avec le réseau, et le titre qu'il passait. */
  const [lost, setLost] = useState<{ seat: Seat; title: string } | null>(null);
  const opening = useRef(false);
  const seeking = useRef<{ to: number; timer: any; n: number } | null>(null);

  useEffect(() => {
    let frame = 0;
    const p = new Player(video.current!, target, () => {
      // Plusieurs changements dans la même image : un seul dessin.
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          redraw((n) => n + 1);
        });
    });
    player.current = p;
    if (seat) sit(seat, false);
    redraw((n) => n + 1);
    const away = () => {
      if (document.hidden) p.pause();
      p.setVisible(!document.hidden);
    };
    document.addEventListener('visibilitychange', away);
    return () => {
      document.removeEventListener('visibilitychange', away);
      cancelAnimationFrame(frame);
      clearTimeout(hide.current);
      clearTimeout(hideBar.current);
      if (seeking.current) clearTimeout(seeking.current.timer);
      leaveParty();
      p.close();
    };
  }, []);

  function titleKey(): string {
    const { type, id, season, episode } = player.current!.target;
    return [type, id, season, episode].join('/');
  }
  function leaveParty(): void {
    if (party.current) party.current.leave();
    party.current = null;
    setInvited(false);
  }
  /** [leads] : salon ouvert ici, qui part de cette lecture ; [stays] : la vidéo n'a pas quitté l'écran. */
  function sit({ ticket, room }: Seat, leads: boolean, stays = false): Party {
    const made: Party = new Party(
      ticket, room, leads,
      () => {
        if (made !== party.current) return;
        if (made.status === 'ended') {
          leaveParty();
          player.current!.say(t(`party_${made.ending}`));
          if (made.ending === 'dropped') setLost({ seat: { ticket: made.ticket, room: made.room }, title: titleKey() });
        }
        redraw((n) => n + 1);
      },
      () => player.current!.say(t(made.room.coHosts && made.room.coHosts.length ? 'party_guided_cohosts' : 'party_guided')),
      stays,
    );
    party.current = made;
    setLost(null);
    made.start(player.current!, video.current!);
    return made;
  }
  /** Salon privé pour le titre en cours, avec son invitation à l'écran. */
  const openParty = async (mode: SyncMode) => {
    const pl = player.current!;
    if (opening.current) return;
    opening.current = true;
    try {
      const name = partyName() || 'TV LG';
      const ticket = await create(name, mediaOf(pl, pl.position), mode, false);
      const room = await roomOf(ticket);
      // Lecteur quitté pendant l'ouverture : le salon vide se ferme tout seul.
      if (!video.current) return;
      sit({ ticket, room }, true);
      setInvited(true);
      setPanel(null);
      if (room.syncMode !== mode) pl.say(t('party_mode_missing'));
    } catch (e) {
      if (video.current) pl.say(problem(e));
    } finally {
      opening.current = false;
    }
  };
  const together = party.current;
  /** Salon conduit par quelqu'un d'autre : épisodes, passages et suite viennent de lui. */
  const guided = !!together && together.guided;
  const company = together ? together.members.length : 0;
  const before = useRef(0);
  // Quelqu'un est venu : l'invitation a servi. Un départ ne la ferme pas.
  useEffect(() => {
    if (company > 1 && company > before.current) setInvited(false);
    before.current = company;
  }, [company]);
  useEffect(() => {
    if (!invited) return;
    const timer = setTimeout(() => setInvited(false), INVITE_MS);
    return () => clearTimeout(timer);
  }, [invited]);
  useEffect(() => {
    if (!lost) return;
    const timer = setTimeout(() => setLost(null), RETRY_MS);
    return () => clearTimeout(timer);
  }, [lost]);
  // Profil limité depuis un autre appareil : il ne discute plus avec des inconnus.
  const limited = !!limit();
  useEffect(() => {
    if (!limited || !party.current) return;
    leaveParty();
    player.current!.say(t('party_limited'));
  }, [limited]);
  const max = limit();
  useEffect(() => {
    if (player.current) player.current.limitChanged();
  }, [max]);

  const p = player.current;
  if (p) p.guided = guided;
  const playing = !!p && p.phase === 'playing';
  const voting = playing && !!together && !!together.vote && !together.vote.voted && together.voteLeft > 0;
  const wake = () => {
    setShown(true);
    setTucked(false);
    clearTimeout(hide.current);
    hide.current = setTimeout(() => setShown(false), HIDE_MS);
  };
  useEffect(wake, []);
  const paused = !!p && p.paused;
  useEffect(() => setTucked(false), [paused]);
  // Un choix à faire : les boutons se montrent.
  useEffect(() => {
    if (voting || lost) wake();
  }, [voting, lost]);

  /** Avance ou recule ; les appuis rapprochés sont réunis, par pas de plus en plus grands. */
  const nudge = (way: number, quiet = false) => {
    if (!p || !p.duration) return;
    const s = seeking.current || { to: p.position, timer: null, n: 0 };
    s.n++;
    s.to = Math.min(p.duration - 2, Math.max(0, s.to + way * seekStep(s.n)));
    clearTimeout(s.timer);
    s.timer = setTimeout(() => {
      seeking.current = null;
      p.seek(s.to);
      setSeekTo(null);
    }, 450);
    seeking.current = s;
    setSeekTo(s.to);
    if (!quiet) return wake();
    setBarOnly(true);
    clearTimeout(hideBar.current);
    hideBar.current = setTimeout(() => setBarOnly(false), 1500);
  };

  /** « Tu regardes toujours ? » reste seule à l'écran. */
  const live = playing && !still;
  // Retour ferme le bouton « Passer… » de ce passage, au lieu de quitter la vidéo.
  const [passed, setPassed] = useState(-1);
  const segment = live && (!guided || together!.canControl) && p!.segment && p!.segment.start !== passed ? p!.segment : null;
  // Au bout de la vidéo, la carte revient même si on l'avait fermée pour regarder le générique.
  const ending = live && !guided && ((p!.nearEnd && !dismissed) || (p!.ended && !!p!.next));
  const gap = live && together ? together.gap : null;
  const skipped = live && together ? together.skippable[0] : undefined;
  const canCancel = live && !!together && together.canCancelPause;
  const partyOffers: Offer[] = voting
    ? [{ label: t('party_yes'), run: () => together!.castVote(true) }, { label: t('party_no'), run: () => together!.castVote(false) }]
    : canCancel ? [{ label: t('party_cancel_pause'), run: together!.cancelPause }]
    : gap !== null ? [{ label: t('party_rejoin'), run: together!.rejoin }]
    : skipped ? [{
      label: together!.waitingFor.length > 1 ? t('party_stop_waiting_for', skipped.nickname) : t('party_stop_waiting'),
      run: () => together!.stopWaiting(skipped),
    }] : [];
  /** En pause, OK relance la vidéo : « Rejoindre » se choisit, sans prendre la sélection. */
  const optional = !voting && !canCancel && gap !== null && p!.paused;
  /** Bouton du coin : ce que propose le salon, sinon passer le passage en cours. */
  const retry = live && !!lost && !together && !limited && lost.title === titleKey();
  const offers: Offer[] = partyOffers.length
    ? partyOffers
    : segment ? [{ label: t(SKIP[segment.kind] || 'player_skip_credits'), run: () => p!.skip(!guided) }]
    : retry ? [{ label: t('party_retry'), run: () => sit(lost!.seat, false, true) }] : [];
  /** Vote, fin de pause, nouvel essai : jamais sur un OK donné à la vidéo, il faut aller sur le bouton. */
  const chosen = voting || canCancel || (retry && !segment);
  const offer = chosen ? undefined : offers[0];
  /** Ce que propose le salon est choisi d'abord ; « Passer… » laisse la sélection sur Lecture, comme sur le site. */
  const offerFirst = partyOffers.length > 0 && !optional && !chosen;
  /** Vidéo au bout : la carte reste seule ; haut ou bas ramène les commandes. */
  const cardLast = ending && p!.ended && panel === null;
  const visible = shown || !playing || ((p!.paused || voting) && !tucked && !cardLast);

  const wrongFormat = playing && p!.unsupported.length > 0 && formatOk !== p!.current!.id;
  const running = playing && !p!.paused;
  useEffect(() => {
    if (wrongFormat && running) p!.pause();
  }, [wrongFormat, running]);
  const back = () => {
    if (still) nav.close();
    else if (wrongFormat) keepFormat();
    else if (panel !== null) setPanel(panel === 'episodes' ? null : parentOf(panel));
    else if (ending && !p!.ended) setDismissed(true);
    else if (ending) nav.close();
    else if (playing && visible) {
      setShown(false);
      setTucked(true);
    } else if (segment) setPassed(segment.start);
    else nav.close();
    setTimeout(keepFocus, 0);
  };
  /** « Fermer » : on reste sur cette source, et la lecture reprend. */
  const keepFormat = () => {
    setFormatOk(p!.current!.id);
    p!.continue();
  };
  const press = (code: number): boolean => {
    if (!p) return false;
    p.chained = 0;
    if (code === KEY.back) {
      back();
      return true;
    }
    if (panel !== null || still || wrongFormat || !playing) return false;
    const el = current();
    const media: { [code: number]: () => void } = {
      [KEY.toggle]: () => p.toggle(), [KEY.play]: () => p.continue(), [KEY.pause]: () => p.pause(), [KEY.stop]: () => nav.close(),
      [KEY.rewind]: () => nudge(-1), [KEY.forward]: () => nudge(1),
      [KEY.next]: () => !guided && p.playNext(true),
    };
    const arrows: { [code: number]: () => void } = { [KEY.left]: () => nudge(-1), [KEY.right]: () => nudge(1), [KEY.ok]: () => p.toggle() };
    const across = code === KEY.left || code === KEY.right;
    if (media[code]) media[code]();
    else if (!visible) {
      // Commandes cachées : OK fait ce que propose le salon, passe l'intro ou lance l'épisode suivant, sinon met en pause.
      if (across) {
        nudge(code === KEY.left ? -1 : 1, true);
        return true;
      }
      if (code === KEY.ok && ending) return p.playNext(true), true;
      if (code === KEY.ok && offer) return offer.run(), true;
      if (code === KEY.ok) p.toggle();
      else if (code !== KEY.up && code !== KEY.down) return false;
      // Ce que propose le salon est choisi d'abord.
      setTimeout(() => focus(document.querySelector<HTMLElement>(offerFirst ? '.corner .btn' : '.cb.big')), 30);
    } else {
      wake();
      if (!el || !el.classList.contains('prog') || !arrows[code]) return false;
      arrows[code]();
    }
    wake();
    setTimeout(keepFocus, 0);
    return true;
  };
  const latest = useRef(press);
  latest.current = press;
  useEffect(() => onKeys((code) => nav.top()!.name === 'player' && latest.current(code)), []);
  useEffect(() => {
    window.addEventListener('mousemove', wake);
    return () => window.removeEventListener('mousemove', wake);
  }, []);
  useEffect(keepFocus, [visible, panel, !!offer, ending, still, wrongFormat, p && p.phase]);

  const id = p ? `${p.target.season}-${p.target.episode}` : '';
  useEffect(() => {
    setDismissed(false);
    setPassed(-1);
    setStill(false);
    setSeekTo(null);
  }, [id]);
  /** Suite sans touche ; après 3 épisodes d'affilée, on demande d'abord. */
  const advance = () => {
    if (p!.chained < 3) return p!.playNext(false);
    p!.pause();
    setStill(true);
  };
  // Compte à rebours de l'épisode suivant, arrêté pendant une pause ; on choisit un autre épisode : rien ne part.
  const choosing = panel === 'episodes';
  useEffect(() => {
    // Première seconde entamée tout de suite : le bouton se remplit sans attendre.
    if (!ending || choosing || still || !prefs().autoplay) return setCount(null);
    setCount(NEXT_SECONDS);
    const timer = setInterval(() => (!p!.paused || p!.ended) && setCount((n) => (n === null ? null : n - 1)), 1000);
    return () => clearInterval(timer);
  }, [ending, choosing, still, id]);
  useEffect(() => {
    if (count === null || count > 0 || !p) return;
    setCount(null);
    advance();
  }, [count]);
  const end = playing && p!.ended ? endOfVideo(!!p!.next, prefs().autoplay) : null;
  useEffect(() => {
    if (end === 'suite' && !choosing && !guided) advance();
  }, [end]);
  // Le focus va à la carte : resté sur Lecture, OK relancerait l'épisode fini.
  useEffect(() => {
    if (!cardLast) return;
    setShown(false);
    focus(document.querySelector<HTMLElement>('.corner.nx'));
  }, [cardLast]);
  // Dans un salon, la vidéo finie reste ouverte : la fermer ferait quitter le salon.
  useEffect(() => {
    if (end === 'ferme' && !choosing && !together) nav.close();
  }, [end, choosing, !!together]);

  const at = seekTo !== null ? seekTo : p ? p.position : 0;
  const pct = (n: number) => `${p && p.duration ? Math.min(100, (n / p.duration) * 100) : 0}%`;
  const cur = p && p.current;
  const tv = !!p && p.target.type === 'tv';
  const title = !p ? '' : !tv ? p.target.title : p.target.animeMode && p.episodeTitle ? [p.arc(p.target.season!), p.episodeTitle].filter(Boolean).join(' · ') : p.episodeTitle && ( !hides('episodeNames', p.target.id, p.target.season!, p.target.episode!)) ? t('player_episode_title', p.target.season!, p.target.episode!, p.episodeTitle) : t('player_episode_short', p.target.season!, p.target.episode!);
  const { sub } = prefs();
  const look = subStyle(42);
  const raised = sub.position === 'raised';
  const controls = visible && live;
  const inParty = panel !== null && panel.indexOf('party') === 0;
  const bar = () => (
    <div class="track">
      <i style={{ left: 0, width: pct(p!.buffered), background: 'rgba(255,255,255,.35)' }} />
      <i style={{ left: 0, width: pct(at), background: 'var(--red)' }} />
      {p!.skipSettings.showMarkers && p!.segments.map((s) => (
        <i key={`${s.kind}${s.start}`} style={{ left: pct(s.start), width: pct(s.end - s.start), background: p!.skipSettings.colors[s.kind] }} />
      ))}
      <i class="knob" style={{ left: pct(at) }} />
    </div>
  );
  const times = () => (
    <div class="times">
      <span>{clock(at)}</span>
      <span>{p!.duration > 0 && `−${clock(p!.duration - at)}`}</span>
    </div>
  );
  const wrong = () => {
    const names = (audio: boolean) => p!.unsupported.filter((c) => isAudio(c) === audio).map(codecName).join(', ');
    const [image_, sound] = [names(false), names(true)];
    return image_ && sound ? t('player_format_both', image_, sound) : image_ ? t('player_format_video', image_) : t('player_format_audio', sound);
  };
  if (p && p.phase === 'blocked') return <Blocked age={p.age} />;
  if (p && p.phase === 'unchecked') return <Message title={t('error_title')} body={failure()} action={t('action_retry')} onOk={() => p.open(p.target)} />;

  return (
    <div class="scroll player">
      <video ref={video} style={{ objectFit: p ? p.format : 'contain' }} />
      {p && !playing && (
        <div class="wait" style={bgImage(image(p.target.backdrop, 'w1280'))}>
          <div>
            <h1 class="tt">{p.target.title}</h1>
            <p class="body">{p.phase === 'none' ? p.reason : t(p.loadingText)}</p>
            {p.phase === 'none' ? <Button auto label={t('player_back')} onOk={() => nav.close()} /> : <div class="spin" />}
          </div>
          {p.phase === 'none' && (
            <div class="qrs">
              <div class="qr" dangerouslySetInnerHTML={{ __html: qr(pageOf(p.target)) }} />
              <div class="mt">{t('player_watch_site')}</div>
            </div>
          )}
        </div>
      )}
      {playing && p!.waiting && !p!.paused && <Spinner />}
      {p && p.subtitle && (
        <div class="subt" style={{ ...look.box, bottom: `${controls ? (raised ? 400 : 300) : raised ? 280 : 88}px` }}>
          <span style={look.text}>{p.subtitle}</span>
        </div>
      )}
      <div class={controls ? 'ui' : 'ui hide'}>
        <div class="ptop">
          {tv && <div class="kick">{p && p.target.title}</div>}
          <div class="pt cut">{title}</div>
        </div>
        {playing && (
          <div class="pbot">
            <F class="prog">{bar()}</F>
            {times()}
            <div class="ctrl" data-row>
              <div class="lf">
                {cur && cur.language !== 'UNKNOWN' && <span class="lab">{cur.shownLang || cur.langTag || cur.language}</span>}
                {p!.height > 0 && <span class="lab">{quality(p!.height)}</span>}
              </div>
              <div class="mid">
                <F class="cb" onOk={() => nudge(-1)}>
                  <Icon name="back" />
                  <b>10</b>
                </F>
                <F class="cb big" auto={!offerFirst && !ending} current onOk={() => p!.toggle()}>
                  <Icon name={p!.paused && !(together && together.awaiting) ? 'play' : 'pause'} />
                </F>
                <F class="cb" onOk={() => nudge(1)}>
                  <Icon name="fwd" />
                  <b>10</b>
                </F>
              </div>
              <div class="rt">
                {p!.next && !guided && (
                  <div onFocusIn={() => setPeek(true)} onFocusOut={() => setPeek(false)}>
                    <Button icon="next" label={t('party_next')} onOk={() => p!.playNext(true)} />
                  </div>
                )}
                {tv && !guided && (
                  <F class="cb" onOk={() => setPanel('episodes')}>
                    <Icon name="eps" />
                  </F>
                )}
                <F class="cb" onOk={() => setPanel('subs')}>
                  <Icon name="cc" />
                </F>
                <F class="cb" onOk={() => setPanel('audio')}>
                  <Icon name="audio" />
                </F>
                <F class="cb" onOk={() => setPanel('')}>
                  <Icon name="gear" />
                </F>
                {!limited && (
                  <F class="cb" onOk={() => setPanel('party')}>
                    <Icon name="people" full={!!together} />
                  </F>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
      {!controls && barOnly && playing && (
        <div class="pbot only">
          <div class="prog">{bar()}</div>
          {times()}
        </div>
      )}
      {ending && <NextCard player={p!} count={count} total={NEXT_SECONDS} onOk={() => p!.playNext(true)} />}
      {!ending && !guided && peek && controls && p!.next && (
        <div class="corner nx">
          <NextInfo player={p!} />
        </div>
      )}
      {!ending && !peek && offers.length > 0 && controls && (
        <div class="corner" data-row>
          {offers.map((o) => (
            <Button key={o.label} auto={offerFirst} label={o.label} onOk={o.run} />
          ))}
        </div>
      )}
      {!ending && offer && !controls && playing && !barOnly && (
        <div class="corner okh">
          <b>OK</b>
          {offer.label}
        </div>
      )}
      {panel === 'episodes' && <Episodes player={p!} onClose={() => setPanel(null)} />}
      <Notices text={p ? p.notice : ''} party={together} low={controls} invited={invited} />
      {inParty && !limited && (
        <PartyPanel party={together} page={panel!} open={setPanel} invited={invited} invite={setInvited} create={openParty} leave={() => (leaveParty(), setPanel(null))} />
      )}
      {panel !== null && panel !== 'episodes' && !inParty && <Panel player={p!} page={panel} open={setPanel} />}
      {wrongFormat && panel === null && (
        <div class="veil" data-layer>
          <div class="fmtd">
            <div class="pt">{t('player_format_title')}</div>
            <p class="body" style={{ margin: '20px 0' }}>
              {wrong()}
            </p>
            <p class="mt">{t('player_format_hint')}</p>
            <div class="btns" data-row style={{ marginTop: '40px' }}>
              <Button
                auto
                label={t('player_format_change')}
                onOk={() => {
                  setFormatOk(p!.current!.id);
                  setPanel('source');
                }}
              />
              <Button label={t('player_format_close')} onOk={keepFormat} />
            </div>
          </div>
        </div>
      )}
      {still && (
        <Dialog
          page
          title={t('player_still_title')}
          body={t('player_still_body')}
          extra={p && p.next && <NextInfo player={p} />}
          actions={[{ label: t('player_still_continue'), icon: 'play', onOk: () => p!.playNext(true) }, { label: t('player_still_stop'), onOk: () => nav.close() }]}
        />
      )}
    </div>
  );
}
