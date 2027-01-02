import { PlaybackState, SyncMode } from '../../../../src/utils/watchparty';
import { CALIBRATED_SAMPLES, DRIFT_REPORT_INTERVAL_MS, isReadyToResume, isTimelineJump, LOSSLESS_READY_BUFFER_SECONDS, SYNC_RECALIBRATE_INTERVAL_MS } from '../../../../src/utils/watchpartySync';
import { Source } from '../../shared/types';
import type { Target } from '../player/controller';
import { Follower, gesture, Gesture, PartyMedia, requestOf, secondsLeft, Seen, sharedOf } from './partyRules';
import { PartySocket } from './partySocket';
import { address, getJson, siteNow } from './service';

/** Salon WatchParty (port de `WatchParty.swift`) : chacun lit sa source, seule la position est commune. */
export interface PublicRoom {
  code: string;
  title: string;
  participantCount: number;
  maxParticipants: number;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
}
export interface Ticket {
  roomId: string;
  roomCode: string;
  token: string;
  nickname: string;
}
export interface Room {
  hostId: string | null;
  isPublic: boolean;
  syncMode: SyncMode;
  maxParticipants: number;
  chatEnabled: boolean;
  controlMode: string;
  coHosts: string[];
  media: PartyMedia;
}
export interface Member {
  id: string;
  nickname: string;
}
export interface Message {
  id: string;
  senderId: string;
  senderNickname: string;
  text: string;
  /** Message du système en anglais ; absent d'un ancien serveur. */
  textEn?: string;
  type: string;
  timestamp: number;
}
/** Ce que le salon lit et commande du lecteur. */
export interface PartyPlayer {
  target: Target;
  phase: string;
  sources: Source[];
  current: Source | null;
  readonly live: boolean;
  speed: number;
  /** Secondes que ce lecteur sait charger d'avance ; `null` : inconnu. */
  readonly bufferTarget: number | null;
  open(target: Target): void;
}
/** `dropped` : réseau perdu trop longtemps ; le salon existe peut-être encore. */
export type Ending = 'removed' | 'closed' | 'refused' | 'dropped';
/** Pause demandée par un invité. */
export interface Vote {
  nickname: string;
  seconds: number;
  endTime: number;
  voted: boolean;
}

// Le service local remplace ce domaine par l'adresse du moment, comme pour la Main API.
const SERVICE = 'https://watchparty.movix.men/api/watchparty/';
const TICK_MS = 250;
const HEARTBEAT_MS = 1000;
/** Un réseau lent ne rattrape rien en sautant sans cesse. */
const JUMP_EVERY_MS = 6000;
/** Sauts tentés pour placer le lecteur ; ensuite, la personne choisit. */
const PLACEMENT_ATTEMPTS = 3;
const ANSWER_MS = 3000;
/** Coupure trop courte pour être une absence (même délai que le serveur). */
const SHORT_CUT_MS = 5000;
/** Le serveur garde un salon vide cinq minutes. */
const MAX_RETRIES = 20;
const MAX_MESSAGE = 500;
const FRESH_MS = 20000;
const SHOWN_MS = 8000;
const REACTION_MS = 3000;
/** Une réaction par seconde au plus, comme sur le site. */
const REACT_EVERY_MS = 1000;
/** Places d'un salon, comme sur le site et le serveur. */
const SEATS = [2, 50];
export const EMOJIS = ['😂', '❤️', '🔥', '👏', '😍', '🥳'];

/** Page du titre sur le site, donnée aux invités quand aucun flux ne se partage. */
export const pageOf = ({ type, id, season, episode }: Target) =>
  `https://${siteNow() || 'movix.online'}/watch/${type}/${id}${type === 'tv' ? `/s/${season ?? 1}/e/${episode || 1}` : ''}`;

/** Place dans le dernier salon, gardée si l'appli s'arrête : la lecture reprendra où elle en était. */
interface LastSeat {
  roomId: string;
  token: string;
  /** Film ou épisode auquel vaut la position. */
  media: string;
  position: number;
}
const SEAT_KEY = 'movix_party_seat';
const lastSeat = (): LastSeat | null => {
  try {
    return JSON.parse(localStorage.getItem(SEAT_KEY) || 'null');
  } catch {
    return null;
  }
};

const post = (path: string, body: any) => getJson(SERVICE + path, { method: 'POST', body });
export const publicRooms = async (): Promise<PublicRoom[]> => (await getJson(`${SERVICE}public`)).rooms || [];
/** Ce que passe le salon [code], avant d'y entrer. */
export const roomInfo = async (code: string): Promise<{ title: string; mediaType?: string }> => (await getJson(`${SERVICE}info/${code}`)).room;
export const join = (roomCode: string, nickname: string): Promise<Ticket> => post('join', { roomCode, nickname, token: (lastSeat() || ({} as any)).token });
export const create = (nickname: string, media: any, syncMode: SyncMode, isPublic: boolean): Promise<Ticket> =>
  post('create', { nickname, media, syncMode, isPublic, maxParticipants: 10 });
export const roomOf = async (t: Ticket): Promise<Room> => (await getJson(`${SERVICE}room/${encodeURIComponent(t.roomId)}?token=${encodeURIComponent(t.token)}`)).room;
/** La page ouvre cette connexion elle-même : il lui faut l'adresse du moment, [origin]. */
export const socketUrl = (t: Ticket, origin: string) =>
  `${origin.replace(/^http/, 'ws')}/socket.io/?EIO=4&transport=websocket&roomId=${encodeURIComponent(t.roomId)}&nickname=${encodeURIComponent(t.nickname)}&token=${encodeURIComponent(t.token)}`;

export const sameTitle = (a: Pick<Target, 'type' | 'id' | 'season' | 'episode' | 'animeMode'>, b: typeof a) =>
  a.type === b.type && a.id === b.id && (a.type === 'movie' || ((a.season ?? 1) === (b.season ?? 1) && (a.episode || 1) === (b.episode || 1) && !a.animeMode === !b.animeMode));

/** Ce que le salon annonce du titre : sa fiche, et les flux que le site sait lire. */
export function mediaOf(p: Pick<PartyPlayer, 'target' | 'sources' | 'current'>, position: number): any {
  // Une adresse à usage unique, liée à l'appareil ou à des en-têtes ne se lit pas chez les autres.
  const open = (p.current ? [p.current] : []).concat(p.sources).filter((s) => s.streamUrl && !Object.keys(s.headers).length && !s.onDemand && !s.extracted && s.provider !== 'VODIX');
  const streams = open.filter((s, i) => open.findIndex((x) => x.streamUrl === s.streamUrl) === i).slice(0, 12).map((s) => ({ url: s.streamUrl, label: s.label, type: s.kind }));
  const { type, id, title, season, episode, animeMode, backdrop } = p.target;
  return {
    src: streams.length ? streams[0].url : pageOf(p.target), title, position, mediaType: type, mediaId: String(id), isAnime: !!animeMode, nexusSources: streams,
    ...(type === 'tv' ? { seasonNumber: season ?? 1, episodeNumber: episode || 1 } : {}),
    ...(backdrop ? { poster: `https://image.tmdb.org/t/p/w1280${backdrop}` } : {}),
  };
}

export class Party {
  status: 'connecting' | 'connected' | 'reconnecting' | 'ended' = 'connecting';
  ending: Ending | null = null;
  members: Member[] = [];
  messages: Message[] = [];
  /** Ce que les autres viennent de dire, à montrer un instant. */
  recent: Message[] = [];
  /** Demandes de prendre les commandes, pour l'hôte. */
  requests: Array<{ participantId: string; nickname: string }> = [];
  /** Synchro : qui le salon attend. */
  waitingFor: Member[] = [];
  /** Invité : lecture demandée alors que le salon est en pause ; elle partira avec lui. */
  awaiting = false;
  /** Retard en secondes, quand la personne peut choisir de rejoindre le salon ; négatif : avance. */
  gap: number | null = null;
  reactions: Array<{ id: string; emoji: string; nickname: string }> = [];
  /** Synchro : le salon vient de cesser d'attendre ce lecteur ; dit un instant. */
  excluded = false;
  vote: Vote | null = null;
  /** Secondes restantes pour voter, puis avant la fin de la pause minutée ; 0 : rien à montrer. */
  voteLeft = 0;
  pauseLeft = 0;
  /** Synchro : ce lecteur, en avance, repart dans tant de secondes. */
  resumeIn = 0;
  me: string | null = null;

  private socket: PartySocket | null = null;
  private readonly follower = new Follower();
  private probes: { [id: string]: number } = {};
  private measures = 0;
  private lastProbe = 0;
  private retries = 0;
  private timer: any = null;
  private retry: any = null;

  private player: PartyPlayer | null = null;
  private video: HTMLVideoElement | null = null;
  private playback: PlaybackState | null = null;
  /** Ordre daté dans le futur. */
  private planned: PlaybackState | null = null;
  /** Geste envoyé, réponse attendue : les états reçus entre-temps sont plus vieux que lui. */
  private unanswered = 0;
  /** Pause ou saut pour soi, de qui n'a pas les commandes. */
  private apart = false;
  /** Lecteur déjà mis à sa place : ensuite, un écart ne le fait plus sauter. */
  private placed = false;
  /** Position à retrouver au lieu de celle du salon : appli relancée. */
  private resumeAt: number | null = null;
  /** Synchro : le salon a gardé la place et attend ce lecteur. */
  private kept = false;
  private lostAt = 0;
  /** Retour après une coupure : le premier état du salon n'est pas un saut à suivre. */
  private returning = false;
  /** Synchro : quelqu'un a choisi de ne plus attendre ce lecteur, qui suit alors comme en Fluide. */
  private skipped = false;
  private pauseEnd = 0;
  private savedAt = 0;
  private driftToldAt = 0;
  private seen: Seen | null = null;
  private jumping = 0;
  /** Sauts encore permis : ce lecteur est à placer sur le salon. */
  private placing = 0;
  private jumpedAt = 0;
  /** Temps que met la vidéo à repartir après un saut, ajouté aux suivants. */
  private lead = 0;
  private measuring = false;
  private delaying = false;
  private needed = LOSSLESS_READY_BUFFER_SECONDS;
  private lastBeat = 0;
  private endTold = false;
  /** Hôte : le prochain titre est annoncé, sa vidéo pas encore lancée. */
  private preparing = false;
  private reactedAt = 0;
  private shared: ReturnType<typeof requestOf>;

  /** [leads] : salon ouvert depuis ce lecteur, qui donne la première lecture. */
  constructor(
    readonly ticket: Ticket,
    public room: Room,
    private leads: boolean,
    private readonly changed: () => void,
    /** Geste refusé : seul l'hôte commande. */
    private readonly refused: () => void,
    /** Nouvel essai : la vidéo a continué sans le salon, sa place est celle du lecteur. */
    private stays = false,
  ) {
    this.shared = requestOf(room.media);
    this.follower.setMode(room.syncMode);
    const seat = lastSeat();
    if (seat && seat.roomId === ticket.roomId && seat.media === JSON.stringify(this.shared)) this.resumeAt = seat.position;
  }

  get isHost(): boolean {
    return !!this.me && this.room.hostId === this.me;
  }
  get canControl(): boolean {
    return this.isHost || this.room.controlMode === 'democratic' || this.inControl(this.me);
  }
  /** Mode que suit ce lecteur. */
  private get mode(): SyncMode {
    return this.room.syncMode === 'lossless' && this.skipped ? 'pro' : this.room.syncMode;
  }
  /** Ceux que le salon attend, et que cette personne peut choisir de ne plus attendre. */
  get skippable(): Member[] {
    return this.canControl ? this.waitingFor.filter((w) => w.id !== this.me) : [];
  }
  /** Le salon attend la vidéo de ce lecteur. */
  get waitedFor(): boolean {
    return this.waitingFor.some((w) => w.id === this.me);
  }
  /** Le serveur ne laisse annuler une pause qu'à l'hôte et aux co-hôtes. */
  get canCancelPause(): boolean {
    return this.pauseLeft > 0 && (this.isHost || this.inControl(this.me));
  }
  inControl(id: string | null): boolean {
    return !!id && (this.room.coHosts || []).indexOf(id) >= 0;
  }
  isMine(m: Message): boolean {
    return m.senderId === this.me;
  }
  /** Les autres personnes du salon. */
  get others(): Member[] {
    return this.members.filter((m) => m.id !== this.me);
  }
  get canChat(): boolean {
    return this.room.chatEnabled || this.isHost;
  }
  get asked(): boolean {
    return this.requests.some((r) => r.participantId === this.me);
  }
  /** Salon conduit par quelqu'un d'autre : la suite vient de lui. */
  get guided(): boolean {
    return !this.isHost && !this.leads;
  }

  start(player: PartyPlayer, video: HTMLVideoElement): void {
    this.player = player;
    this.video = video;
    this.connect();
    this.timer = setInterval(() => {
      if (Date.now() - this.lastProbe >= (this.measures >= CALIBRATED_SAMPLES ? SYNC_RECALIBRATE_INTERVAL_MS : 1000)) this.probe();
      this.tick();
      this.count();
    }, TICK_MS);
  }
  leave(): void {
    clearInterval(this.timer);
    clearTimeout(this.retry);
    this.timer = null;
    if (this.socket) this.socket.leave();
    this.socket = null;
    if (this.player) this.setRate(1);
    this.player = this.video = null;
  }
  private finish(ending: Ending): void {
    if (this.status === 'ended') return;
    this.leave();
    this.status = 'ended';
    this.ending = ending;
    this.changed();
  }

  // ---------- connexion ----------

  private connect(): void {
    address(SERVICE).then(
      (url) => {
        if (!this.timer) return;
        this.socket = new PartySocket(socketUrl(this.ticket, new URL(url).origin), { joined: this.onJoined, message: this.onMessage, lost: this.onLost });
      },
      () => this.timer && this.onLost(),
    );
  }
  private onJoined = (id: string) => {
    this.me = id;
    this.retries = 0;
    this.status = 'connected';
    // Finis pendant la coupure, ils resteraient ; le serveur renvoie la pause en cours.
    this.vote = null;
    this.pauseEnd = 0;
    if (this.lostAt && Date.now() - this.lostAt > SHORT_CUT_MS) {
      // Fluide : il garde sa position. Synchro : aussi, si le salon a gardé sa place (`seat:returned`) ou s’il est en pause pour lui seul.
      if (this.mode === 'pro') {
        this.returning = true;
        // Coupé pendant son placement : ce saut-là ne vaut plus.
        this.placing = 0;
      } else if (!this.apart) this.placed = false;
    }
    if (this.apart) this.stepAside();
    this.emit('playback:getState');
    this.probe();
    this.changed();
  };
  private onLost = (ago = 0) => {
    this.socket = null;
    if (this.status === 'connected') this.lostAt = Date.now() - ago;
    this.status = 'reconnecting';
    this.seen = null;
    this.unanswered = 0;
    if (++this.retries > MAX_RETRIES) return this.finish('dropped');
    this.retry = setTimeout(() => this.connect(), Math.min(15, 2 ** Math.min(this.retries - 1, 4)) * 1000);
    this.changed();
  };
  private emit(event: string, payload?: any, answered?: () => void): void {
    if (this.socket) this.socket.emit(event, payload, answered);
  }
  private probe(): void {
    if (this.status !== 'connected') return;
    const now = (this.lastProbe = Date.now());
    const probeId = `${now}-${Math.random().toString(36).slice(2)}`;
    // Les mesures restées sans réponse ne s'accumulent pas.
    Object.keys(this.probes).forEach((id) => now - this.probes[id] > 10000 && delete this.probes[id]);
    this.probes[probeId] = now;
    const rttMs = this.follower.trip;
    this.emit('sync:probe', { probeId, clientSentAt: now, ...(rttMs === null ? {} : { rttMs }) });
  }

  private onMessage = (event: string, p: any) => {
    switch (event) {
      case 'room:info':
        this.room = p;
        this.members = p.participants || this.members;
        this.follower.setMode(this.mode);
        this.titleMayHaveChanged();
        break;
      case 'media:updated':
        this.room = { ...this.room, media: p };
        this.titleMayHaveChanged();
        break;
      case 'room:participants':
        this.members = p;
        break;
      case 'room:playback':
      case 'playback:state':
        // Tant que ce lecteur doit donner la première lecture, celle du salon ne vaut rien.
        if (this.leads || Date.now() - this.unanswered < ANSWER_MS) return;
        this.follow(p);
        break;
      case 'sync:modeChanged':
        this.room = { ...this.room, syncMode: p.mode };
        this.skipped = this.apart = this.awaiting = this.placed = false;
        this.resumeAt = null;
        this.follower.setMode(p.mode);
        this.emit('playback:getState');
        break;
      case 'sync:probeResult': {
        const sent = this.probes[p.probeId];
        if (!sent) return;
        delete this.probes[p.probeId];
        this.measures++;
        this.follower.addProbe(sent, Date.now(), p.serverSentAt);
        return;
      }
      case 'room:chat': {
        if (this.messages.some((m) => m.id === p.id)) return;
        // L'historique arrive après l'annonce de notre propre entrée.
        this.messages = this.messages.concat(p).sort((a, b) => a.timestamp - b.timestamp).slice(-200);
        this.show(p);
        break;
      }
      case 'message:deleted':
        this.messages = this.messages.filter((m) => m.id !== p.messageId);
        break;
      case 'room:chatToggled':
        this.room = { ...this.room, chatEnabled: p.enabled };
        break;
      case 'control:state':
        this.room = { ...this.room, controlMode: p.controlMode, coHosts: p.coHosts };
        this.requests = p.pendingRequests || [];
        break;
      case 'lossless:state': {
        this.waitingFor = p.waitingFor || [];
        this.delaying = this.waitingFor.some((w) => w.id === this.me);
        const skipped = (p.excluded || []).indexOf(this.me) >= 0;
        if (skipped && !this.skipped) {
          this.excluded = true;
          setTimeout(() => {
            this.excluded = false;
            this.changed();
          }, SHOWN_MS);
        }
        this.skipped = skipped;
        this.follower.setMode(this.mode);
        this.needed = (this.me && (p.readyBuffers || {})[this.me]) || LOSSLESS_READY_BUFFER_SECONDS;
        break;
      }
      case 'seat:returned':
        this.kept = true;
        if (this.lostAt) this.placed = true;
        return;
      case 'reaction:received': {
        const next = { id: p.id, emoji: p.emoji, nickname: p.senderNickname };
        this.reactions = this.reactions.concat(next).slice(-4);
        setTimeout(() => {
          this.reactions = this.reactions.filter((r) => r !== next);
          this.changed();
        }, REACTION_MS);
        break;
      }
      case 'vote:started':
        this.vote = { nickname: p.requestedByNickname, seconds: p.requestedDuration, endTime: p.endTime, voted: false };
        break;
      case 'vote:ended':
        this.vote = null;
        break;
      case 'pause:timerStarted':
        this.pauseEnd = p.endTime;
        break;
      case 'pause:timerCancelled':
        this.pauseEnd = 0;
        break;
      case 'room:kicked':
        return this.finish('removed');
      case 'room:closed':
        return this.finish('closed');
      // Salon disparu, jeton refusé ou salon plein : se reconnecter n'y changerait rien.
      case 'error':
        return this.finish('refused');
      default:
        return;
    }
    this.count();
    this.changed();
  };

  /** Seul dans le salon, il n'y a que sa propre arrivée à lire ; l'historique, lui, est déjà vieux. */
  private show(m: Message): void {
    if (this.members.length < 2 || this.isMine(m) || this.serverNow - m.timestamp > FRESH_MS) return;
    this.recent = this.recent.concat(m).sort((a, b) => a.timestamp - b.timestamp).slice(-4);
    setTimeout(() => {
      this.recent = this.recent.filter((x) => x !== m);
      this.changed();
    }, SHOWN_MS);
  }

  // ---------- actions ----------

  say(text: string): void {
    const clean = text.trim().slice(0, MAX_MESSAGE);
    if (clean) this.emit('chat:message', { text: clean });
  }
  react = (emoji: string) => {
    if (Date.now() - this.reactedAt < REACT_EVERY_MS) return;
    this.reactedAt = Date.now();
    this.emit('reaction:send', { emoji });
  };
  setMode = (mode: SyncMode) => this.emit('sync:setMode', { mode });
  setPublic = (isPublic: boolean) => {
    this.emit('room:setVisibility', { isPublic });
    // Le serveur ne le confirme pas à l'hôte.
    this.room = { ...this.room, isPublic };
    this.changed();
  };
  setSeats = (wanted: number) => {
    const max = Math.max(SEATS[0], this.members.length, Math.min(SEATS[1], wanted));
    this.emit('room:setMaxParticipants', { max });
    this.room = { ...this.room, maxParticipants: max };
    this.changed();
  };
  setChat = (enabled: boolean) => this.emit('room:toggleChat', { enabled });
  shareControl = (everyone: boolean) => this.emit('control:setMode', { mode: everyone ? 'democratic' : 'host-only' });
  stopWaiting = (member: Member) => this.emit('lossless:skip', { participantId: member.id });
  askControl = () => this.emit('control:request');
  castVote = (yes: boolean) => {
    if (!this.vote || this.vote.voted) return;
    this.emit('vote:cast', { vote: yes });
    this.vote = { ...this.vote, voted: true };
    this.changed();
  };
  cancelPause = () => this.emit('pause:cancel');
  takeBack = (participantId: string) => this.emit('control:revoke', { participantId });
  remove = (participantId: string) => this.emit('participant:kick', { participantId });
  answer = (participantId: string, yes: boolean) => this.emit(yes ? 'control:approve' : 'control:deny', { participantId });

  // ---------- titre ----------

  /** Titre changé par l'hôte : chacun ouvre le sien. */
  private titleMayHaveChanged(): void {
    const wanted = requestOf(this.room.media);
    if (!wanted || !this.player || (this.shared && sameTitle(wanted, this.shared))) return;
    this.shared = wanted;
    this.forgetLoading();
    if (sameTitle(this.player.target, wanted)) return;
    this.playback = this.planned = this.resumeAt = null;
    this.placed = this.apart = this.awaiting = this.stays = false;
    this.player.open({ ...wanted, title: this.room.media.title, backdrop: null });
  }

  /** Autre vidéo : elle ne charge pas comme la précédente. */
  private forgetLoading(): void {
    this.lead = 0;
    this.measuring = false;
  }

  // ---------- lecture ----------

  private get serverNow(): number {
    return Date.now() + this.follower.offset;
  }
  /** Comptes à rebours affichés : un nouveau dessin seulement quand une seconde passe. */
  private count(): void {
    // L'heure du serveur n'est pas encore connue.
    if (this.follower.trip === null) return;
    const voteLeft = this.vote ? secondsLeft(this.vote.endTime, this.serverNow) : 0;
    const pauseLeft = this.pauseEnd ? secondsLeft(this.pauseEnd, this.serverNow) : 0;
    if (voteLeft === this.voteLeft && pauseLeft === this.pauseLeft) return;
    this.voteLeft = voteLeft;
    this.pauseLeft = pauseLeft;
    this.changed();
  }
  private setResumeIn(seconds: number): void {
    if (seconds === this.resumeIn) return;
    this.resumeIn = seconds;
    this.changed();
  }
  private follow(state: PlaybackState): void {
    const wait = state.updatedAt - this.serverNow;
    if (wait > 20 && wait < 5000) {
      this.planned = state;
      setTimeout(() => this.tick(), wait);
      return;
    }
    this.planned = null;
    this.adopt(state);
    if (this.room.syncMode === 'classic' && this.isHost) this.align(state, true);
  }
  /** Quelqu'un a sauté ailleurs : ce lecteur le suit. */
  private adopt(state: PlaybackState): void {
    // Une pause arrive avec l'image du clic : elle semble reculer du délai des ordres.
    const same = !this.playback || this.playback.isPlaying === state.isPlaying;
    if (same && !this.apart && !this.returning && isTimelineJump(this.playback, state)) {
      this.placing = PLACEMENT_ATTEMPTS;
      this.jumpedAt = 0;
    }
    this.returning = false;
    if (state.isPlaying) this.awaiting = false;
    this.playback = state;
  }
  /** « Rejoindre » : retour sur le salon. */
  rejoin = () => {
    if (this.apart) this.comeBack();
    this.placing = PLACEMENT_ATTEMPTS;
    this.setGap(null);
    if (this.playback) this.align(this.playback, true);
  };
  private stepAside(): void {
    this.apart = true;
    // Fluide : en pause pendant son placement, il reprendra où il était, sans finir ce saut-là.
    if (this.mode === 'pro') this.placing = 0;
    this.emitReport({ waiting: false, position: null, ready: true, apart: true });
  }
  /** Fin de la pause pour soi : le salon compte de nouveau sur ce lecteur. */
  private comeBack(): void {
    this.apart = false;
    this.emitReport({ waiting: false, position: null, ready: false });
  }
  private setGap(seconds: number | null): void {
    const gap = seconds === null ? null : Math.round(seconds) || null;
    if (gap === this.gap) return;
    this.gap = gap;
    this.changed();
  }
  private positionAt(s: PlaybackState): number {
    return s.isPlaying ? s.position + (Math.max(0, this.serverNow - s.updatedAt) / 1000) * (s.playbackRate || 1) : s.position;
  }
  private look(): Seen {
    const v = this.video!;
    return { at: Date.now(), position: v.currentTime, playing: !v.paused, rate: v.playbackRate };
  }
  private atEnd(): boolean {
    const v = this.video!;
    return v.ended || (v.duration > 0 && isFinite(v.duration) && v.currentTime > v.duration - 2);
  }

  private tick(): void {
    const p = this.player;
    const v = this.video;
    const moved = !!p && this.isHost && !this.leads && !!this.shared && !sameTitle(p.target, this.shared);
    // L'hôte ouvre un autre titre : les autres le savent avant que sa vidéo se lance.
    if (moved && !this.preparing && this.status === 'connected' && p!.phase === 'loading') {
      this.preparing = true;
      this.emit('media:preparing');
    }
    // Appli en veille : la pause n'est pas un geste.
    if (!p || !v || this.status !== 'connected' || p.phase !== 'playing' || !p.live || document.hidden) {
      this.seen = null;
      // En veille, le salon l'attend (Synchro) comme tout lecteur en retard.
      if (v && document.hidden && this.placed && !this.apart && this.playback && this.playback.isPlaying && this.positionAt(this.playback) - v.currentTime >= 1) this.report(true);
      this.setGap(null);
      this.setResumeIn(0);
      return;
    }
    if (this.planned && this.planned.updatedAt <= this.serverNow + 20) {
      this.adopt(this.planned);
      this.planned = null;
    }
    if (moved) {
      // Épisode changé par l'hôte sur la télé : le salon suit une fois la vidéo lancée.
      this.shared = sharedOf(p.target);
      this.forgetLoading();
      this.leads = true;
      this.preparing = false;
      this.seen = null;
      return this.emit('media:change', mediaOf(p, 0));
    }
    if (this.jumping) return;
    const now = this.look();
    const before = this.seen;
    this.seen = now;
    if (!before) {
      this.endTold = false;
      // Vidéo lancée : elle donne sa lecture au salon.
      if (this.leads && this.isHost) {
        this.leads = false;
        this.placed = true;
        this.tell(now.playing ? 'play' : 'pause');
        this.changed();
      }
      if (this.placed) return;
    }
    if (!this.placed) {
      if (this.playback) this.place(this.playback);
      return;
    }
    this.save(now.position);
    const g = gesture(before!, now);
    if (g || this.apart) this.setResumeIn(0);
    if (g) this.done(g);
    else if (this.playback && !this.apart) this.keepUp(this.playback);
    // Saut ou pause pour soi : la personne voit où est le salon, et peut le rejoindre.
    else this.setGap(this.playback && this.apart ? this.positionAt(this.playback) - now.position : null);
    if (this.room.syncMode === 'classic' && this.isHost && Date.now() - this.lastBeat >= HEARTBEAT_MS) {
      this.lastBeat = Date.now();
      this.tell('heartbeat');
    }
  }

  /** Lecteur à placer : sur le salon, ou là où il en était s'il revient. */
  private place(state: PlaybackState): void {
    this.placed = true;
    const stay = this.stays && this.mode === 'pro';
    const back = !this.stays && (this.mode === 'pro' || this.kept) ? this.resumeAt : null;
    this.resumeAt = null;
    this.stays = false;
    if (!stay && (back === null || this.mode === 'classic')) {
      this.placing = PLACEMENT_ATTEMPTS;
      return this.align(state, true);
    }
    this.placing = 0;
    this.setPlaying(state.isPlaying);
    this.setRate(state.playbackRate || 1);
    if (back !== null) this.jumpTo(back);
  }
  private save(position: number): void {
    if (Date.now() - this.savedAt < 1000) return;
    this.savedAt = Date.now();
    const { roomId, token } = this.ticket;
    try {
      localStorage.setItem(SEAT_KEY, JSON.stringify({ roomId, token, media: JSON.stringify(this.shared), position }));
    } catch {
      // Mémoire pleine : le retour se fera sur le salon.
    }
  }

  /** Fluide et Synchro : geste d'un invité sans contrôle, pour lui seul. */
  private alone(g: Gesture, end: boolean): void {
    const state = this.playback;
    if (!state) return;
    const synchro = this.mode === 'lossless';
    if (g.kind === 'pause') {
      if (!end) this.stepAside();
    } else if (g.kind === 'play' && state.isPlaying) {
      // Fluide : la lecture reprend où elle était. Synchro : sur l'image du salon.
      if (this.apart && synchro) this.rejoin();
      else if (this.apart) this.comeBack();
    } else if (g.kind === 'play') {
      // Salon en pause : il repartira avec lui. Un second appui annule.
      this.setPlaying(false);
      if (this.awaiting) this.stepAside();
      else if (this.apart) this.comeBack();
      this.awaiting = !this.awaiting;
      this.changed();
    } else if (g.kind === 'seek' && !synchro) this.stepAside();
    else {
      this.refused();
      if (g.kind === 'speed') this.setRate(state.playbackRate || 1);
      // Le salon l'attend déjà : son lecteur rattrape seul son chargement.
      else if (!this.apart && !this.delaying) this.align(state, true);
    }
  }

  private done(g: Gesture): void {
    const end = this.atEnd();
    if (!this.canControl && this.room.syncMode !== 'classic') return this.alone(g, end);
    if (this.apart && this.canControl) {
      // Il a reçu les commandes pendant sa pause pour lui seul.
      if (g.kind === 'play' && this.playback && this.playback.isPlaying) return this.alone(g, end);
      this.comeBack();
    }
    this.awaiting = false;
    if (!this.canControl) {
      // Classique : la pause ne vaut pas non plus pour lui seul, la lecture repart aussitôt, comme sur le site.
      if (this.playback && !(g.kind === 'pause' && end)) this.align(this.playback, true);
      if (g.kind !== 'play' && !end) this.refused();
      return;
    }
    if (g.kind === 'speed') {
      if (this.room.syncMode !== 'classic') this.emit('playback:setRate', { rate: g.rate });
    } else if (g.kind === 'pause' && this.video!.ended) {
      // Une version plus courte chez un co-hôte n'arrête pas le salon.
      if (this.isHost && !this.endTold) this.tell('ended');
      this.endTold = true;
    } else this.tell(g.kind);
  }
  /** Dit au salon où en est ce lecteur ; un geste vaut tout de suite ici, sans attendre la réponse. */
  private tell(reason: string): void {
    const { playing: isPlaying, position } = this.look();
    this.playback = { isPlaying, position, updatedAt: this.serverNow, updatedBy: this.me, playbackRate: this.playback ? this.playback.playbackRate : 1 };
    if (reason === 'heartbeat') return this.emit('playback:update', { isPlaying, position, reason });
    this.planned = null;
    const sent = (this.unanswered = Date.now());
    this.emit('playback:update', { isPlaying, position, reason }, () => {
      if (this.unanswered === sent) this.unanswered = 0;
    });
  }

  private setRate(rate: number): void {
    if (Math.abs(this.video!.playbackRate - rate) > 0.001) this.video!.playbackRate = rate;
    // Le menu montre la vitesse du salon, pas ses petites corrections.
    this.player!.speed = Math.round(rate * 4) / 4;
    if (this.seen) this.seen = { ...this.seen, rate };
  }
  private setPlaying(on: boolean): void {
    const v = this.video!;
    if (!v.paused === on) return;
    if (on) {
      const started = v.play();
      if (started) started.catch(() => {});
    } else v.pause();
    if (this.seen) this.seen = { ...this.seen, playing: on };
  }

  /** Garde le lecteur sur le salon, d'un passage à l'autre. */
  private keepUp(state: PlaybackState): void {
    const mode = this.mode;
    // En classique, le lecteur de l'hôte est la référence : rien à corriger.
    if (mode === 'classic' && this.isHost) return;
    const v = this.video!;
    // L'hôte arrivé à la fin n'arrête pas les autres : le salon n'avance plus au-delà.
    if (state.isPlaying && this.positionAt(state) > v.duration) state = { ...state, position: v.duration, updatedAt: this.serverNow };
    const m = this.follower.move(state, Date.now(), v.currentTime, !v.paused);
    if (!m) return;
    // Écart de ce lecteur, pour le tableau de l'hôte.
    if (mode === 'lossless' && Date.now() - this.driftToldAt >= DRIFT_REPORT_INTERVAL_MS) {
      this.driftToldAt = Date.now();
      this.emit('sync:drift', { seconds: Math.round(m.drift * 100) / 100 });
    }
    // Encore à placer : un saut, puis la vitesse.
    if (Math.abs(m.drift) <= 1) this.placing = 0;
    const asks = m.action === 'ask' && !this.placing;
    this.setGap(asks ? m.drift : null);
    // Synchro : en avance, le lecteur attend que le salon le rejoigne.
    const holds = mode === 'lossless' && state.isPlaying && v.paused && m.drift < -0.1 && !this.placing;
    this.setResumeIn(holds ? Math.ceil(-m.drift / (state.playbackRate || 1)) : 0);
    if (!state.isPlaying) {
      this.setPlaying(false);
      this.report(false);
      // Chacun s'arrête où il est ; en Synchro, le serveur échelonne la reprise.
      if (this.placing || (mode === 'classic' && Math.abs(m.drift) > 0.5)) this.align(state, true);
      return;
    }
    if (v.paused) {
      if (holds) return this.report(false);
      if (this.atEnd()) return;
      if (this.placing || mode === 'classic') this.align(state, false);
      else this.setPlaying(true);
      return;
    }
    if (v.seeking || v.readyState < 3) {
      if (mode === 'lossless' && m.drift >= 1 && !this.placing) this.report(true);
      return;
    }
    if (this.measuring) {
      this.measuring = false;
      this.lead = Math.min(10, Math.max(0, this.lead + m.drift));
    }
    if (this.placing && mode !== 'classic') {
      if (Date.now() - this.jumpedAt > JUMP_EVERY_MS) this.align(state, false);
      return;
    }
    if (m.action === 'rate' || m.action === 'ask') this.setRate(m.rate);
    else if (m.action === 'hold') this.setPlaying(false);
    else if (m.action === 'wait') this.report(true);
    else if (Date.now() - this.jumpedAt > JUMP_EVERY_MS) this.align(state, false);
    if (this.delaying) this.report(false);
  }

  /** Place le lecteur sur [state] : lecture ou pause, vitesse, et un saut s'il en est loin. */
  private align(state: PlaybackState, exactly: boolean): void {
    const v = this.video;
    if (!v || !this.player) return;
    const target = this.positionAt(state);
    this.setPlaying(state.isPlaying);
    this.setRate(state.playbackRate || 1);
    if (Math.abs(target - v.currentTime) <= (exactly && !state.isPlaying ? 0.3 : 1)) return;
    if (this.placing) this.placing--;
    this.measuring = state.isPlaying;
    // Synchro : l'image exacte, pour ne rien faire manquer à qui charge lentement.
    this.jumpTo(target + (state.isPlaying && this.mode !== 'lossless' ? this.lead : 0));
  }
  private jumpTo(position: number): void {
    const v = this.video!;
    const most = v.duration > 0 && isFinite(v.duration) ? Math.max(0, v.duration - 1) : Infinity;
    this.jumpedAt = Date.now();
    const mine = (this.jumping = this.jumpedAt);
    const landed = () => {
      v.removeEventListener('seeked', landed);
      if (this.jumping !== mine) return;
      this.jumping = 0;
      if (this.video) this.seen = this.look();
    };
    v.addEventListener('seeked', landed);
    // Saut avalé par un changement de source : le suivi ne reste pas bloqué.
    setTimeout(landed, 10000);
    v.currentTime = Math.min(most, Math.max(0, position));
  }

  /** Synchro : où en est ce lecteur, et s'il peut repartir sans bloquer le salon. */
  private report(waiting: boolean): void {
    if (Date.now() - this.lastBeat < HEARTBEAT_MS) return;
    this.lastBeat = Date.now();
    // Jamais plus que ce que ce lecteur sait charger : il ne serait jamais prêt.
    // Au-delà de 1×, l'avance chargée se consomme plus vite.
    const needed = Math.min(this.needed * Math.max(1, (this.playback && this.playback.playbackRate) || 1), this.player!.bufferTarget ?? LOSSLESS_READY_BUFFER_SECONDS);
    // Pas encore placé : sa position n'est pas celle d'où il repartira.
    this.emitReport(this.placing ? { waiting: false, position: null, ready: false } : { waiting, position: this.video!.currentTime, ready: isReadyToResume(this.video!, needed) });
  }
  private emitReport(report: { waiting: boolean; position: number | null; ready: boolean; apart?: boolean }): void {
    if (this.mode === 'lossless') this.emit('lossless:report', report);
  }
}
