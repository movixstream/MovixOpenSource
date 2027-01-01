import { PlaybackState, SyncMode } from '../../../../src/utils/watchparty';
import { classicSyncThreshold, CLOCK_SAMPLE_WINDOW, medianRttMs } from '../../../../src/utils/watchpartySync';
import { JsSyncEngine } from '../../../../src/utils/watchpartySyncEngine';
import type { Target } from '../player/controller';

/** Règles du salon propres aux télés ; les cas sont dans `tests/fixtures/watchparty-tv.json`. */
export const CODE_LENGTH = 6;
/** Code du salon, tapé seul ou dans l'adresse d'invitation. */
export function codeIn(typed: string): string | null {
  const code = typed.trim().split(/[?#]/)[0].split('/').pop()!.toUpperCase().replace(/[^A-Z0-9]/g, '');
  return code.length === CODE_LENGTH ? code : null;
}

export interface PartyMedia {
  title: string;
  mediaType?: string | null;
  mediaId?: string | null;
  seasonNumber?: number | null;
  episodeNumber?: number | null;
  isAnime?: boolean | null;
}
/** Titre à lire ; `null` quand le salon ne dit pas lequel. */
export function requestOf(m: PartyMedia): Pick<Target, 'type' | 'id' | 'season' | 'episode' | 'animeMode'> | null {
  if (!m.mediaId || !/^\d+$/.test(m.mediaId)) return null;
  const id = Number(m.mediaId);
  if (m.mediaType !== 'tv') return { type: 'movie', id };
  return { type: 'tv', id, season: m.seasonNumber ?? 1, episode: m.episodeNumber || 1, animeMode: !!m.isAnime };
}
/** Titre d'un lecteur, sous la forme que donne le salon : les deux se comparent aussi en texte. */
export const sharedOf = ({ type, id, season, episode, animeMode }: Target) =>
  requestOf({ title: '', mediaType: type, mediaId: `${id}`, seasonNumber: season, episodeNumber: episode, isAnime: animeMode });

export interface Seen {
  at: number;
  position: number;
  playing: boolean;
  rate: number;
}
export type Gesture = { kind: 'play' | 'pause' | 'seek' } | { kind: 'speed'; rate: number };
/** Geste de la personne, d'où qu'il vienne : le lecteur a changé sans que le salon l'ait demandé. */
export function gesture(seen: Seen, now: Seen): Gesture | null {
  if (now.playing !== seen.playing) return { kind: now.playing ? 'play' : 'pause' };
  const moved = now.position - seen.position;
  const most = seen.playing ? ((now.at - seen.at) / 1000) * Math.max(now.rate, seen.rate) : 0;
  // Une vidéo qui charge avance moins ; seul un vrai saut recule ou dépasse.
  if (moved < -0.75 || moved > most + 0.75) return { kind: 'seek' };
  if (now.playing && Math.abs(now.rate - seen.rate) > 0.1) return { kind: 'speed', rate: Math.round(now.rate * 4) / 4 };
  return null;
}

/** Écart avec le salon, écrit comme sur le site. */
export function gapText(seconds: number): string {
  const total = Math.round(Math.abs(seconds));
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  const [whole, rest] = minutes < 60 ? [`${minutes} min`, total % 60] : [`${Math.floor(minutes / 60)} h`, minutes % 60];
  return rest ? `${whole} ${rest < 10 ? '0' : ''}${rest}` : whole;
}

/** Message du site sans ses signes de mise en forme (gras, lien, code…), que les télés n'affichent pas. */
export const plain = (text: string): string =>
  text
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/(\*\*|__|~~)(\S(?:.*?\S)?)\1/g, '$2')
    .replace(/(^|[^\w*_])([*_])(\S(?:.*?\S)?)\2(?![\w*_])/g, '$1$3')
    .replace(/^[ ]{0,3}(?:#{1,6}|>)[ ]+/gm, '');

/** Secondes restantes avant [end], à l'heure du serveur [now]. */
export const secondsLeft = (end: number, now: number): number => Math.max(0, Math.ceil((end - now) / 1000));

export interface Move {
  /** `hold` : en avance, attendre sur place ; `wait` : en retard, demander au salon d'attendre ; `ask` : loin, la vitesse corrige et la personne peut rejoindre. */
  action: 'rate' | 'jump' | 'hold' | 'wait' | 'ask';
  rate: number;
  /** Retard sur le salon, en secondes de vidéo ; négatif : avance. */
  drift: number;
}
/** Moteur du site, traduit en actions. */
export class Follower {
  private readonly engine = new JsSyncEngine();
  private mode: SyncMode = 'classic';
  private trips: number[] = [];

  setMode(mode: SyncMode): void {
    this.mode = mode;
    this.engine.set_mode(mode === 'classic' ? 'pro' : mode);
  }
  addProbe(sent: number, received: number, server: number): void {
    this.trips = this.trips.concat(received - sent).slice(-CLOCK_SAMPLE_WINDOW);
    this.engine.update_clock_offset({ probeId: '', clientSentAt: sent, clientReceivedAt: received, serverReceivedAt: server, serverSentAt: server });
  }
  /** Aller-retour typique, en millisecondes ; `null` sans mesure. */
  get trip(): number | null {
    return medianRttMs(this.trips);
  }
  /** Heure du serveur moins celle de la télé, en millisecondes. */
  get offset(): number {
    return this.engine.clock_offset_ms();
  }
  move(room: PlaybackState, now: number, position: number, playing: boolean): Move | null {
    this.engine.ingest_master_state(room);
    const verdict = this.engine.tick({ now, currentTime: position, isPlaying: playing, playbackRate: 1 })[1];
    if (!verdict || verdict.type !== 'drift') return null;
    const { seconds: drift, zone, rate } = verdict;
    const normal = room.playbackRate || 1;
    // Classique : la règle du site, un saut au-delà du seuil et jamais de vitesse corrigée.
    if (this.mode === 'classic') return { action: Math.abs(drift) > classicSyncThreshold(room.isPlaying) ? 'jump' : 'rate', rate: normal, drift };
    return { action: zone === 'away' ? 'ask' : zone === 'behind' ? 'wait' : zone === 'ahead' ? 'hold' : 'rate', rate, drift };
  }
}
