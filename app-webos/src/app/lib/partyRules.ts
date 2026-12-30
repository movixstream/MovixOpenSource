import { PlaybackState, SyncMode } from '../../../../src/utils/watchparty';
import { classicSyncThreshold, LOSSLESS_JUMP_SECONDS } from '../../../../src/utils/watchpartySync';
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
  return { type: 'tv', id, season: m.seasonNumber || 1, episode: m.episodeNumber || 1, animeMode: !!m.isAnime };
}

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
  const two = (n: number) => (n < 10 ? `0${n}` : `${n}`);
  if (total < 60) return `${total} s`;
  const minutes = Math.floor(total / 60);
  return minutes < 60 ? `${minutes} min ${two(total % 60)}` : `${Math.floor(minutes / 60)} h ${two(minutes % 60)}`;
}

export interface Move {
  /** `hold` : en avance, attendre sur place ; `wait` : en retard, demander au salon d'attendre ; `ask` : trop loin, la personne choisit. */
  action: 'rate' | 'jump' | 'hold' | 'wait' | 'ask';
  rate: number;
  /** Retard sur le salon, en secondes de vidéo ; négatif : avance. */
  drift: number;
}
/** Moteur du site, traduit en actions. */
export class Follower {
  private readonly engine = new JsSyncEngine();
  private mode: SyncMode = 'classic';

  setMode(mode: SyncMode): void {
    this.mode = mode;
    this.engine.set_mode(mode === 'classic' ? 'pro' : mode);
  }
  addProbe(sent: number, received: number, server: number): void {
    this.engine.update_clock_offset({ probeId: '', clientSentAt: sent, clientReceivedAt: received, serverReceivedAt: server, serverSentAt: server });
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
    if (this.mode === 'lossless' && Math.abs(drift / normal) >= LOSSLESS_JUMP_SECONDS) return { action: 'jump', rate: normal, drift };
    if (zone === 'away') return { action: 'ask', rate: normal, drift };
    return { action: zone === 'behind' ? 'wait' : zone === 'ahead' ? 'hold' : 'rate', rate, drift };
  }
}
