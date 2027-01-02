import Hls from 'hls.js';
import { Channel, loadStreams, Server } from '../lib/live';
import { openMedia } from '../lib/service';
import { watchedTime } from '../lib/watched';
import { startWrappedSending } from '../../../../src/utils/wrappedTrackerCore';

/** Sans image au bout de ce délai, le serveur laisse la place au suivant. */
const PATIENCE_MS = 12000;
/** Plus rien d'autre à essayer : un serveur endormi met parfois ce temps à répondre. */
const LAST_PATIENCE_MS = 25000;
/** Le son joue depuis ce temps sans image : elle ne viendra pas. */
const BLIND_MS = 4000;
/** En retard au-delà : une chaîne avance par morceaux, un écart plus court est normal (même valeur sur Android TV). */
const BEHIND_S = 15;

/** Lecture d'une chaîne : ses serveurs essayés l'un après l'autre, et le zapping. */
export class LivePlayer {
  phase: 'loading' | 'playing' | 'failed' = 'loading';
  servers: Server[] = [];
  server: Server | null = null;
  waiting = false;
  private hls: Hls | null = null;
  private tried = new Set<string>();
  private run = 0;
  private limit: any = null;
  private blind: any = null;
  private readonly watched = watchedTime();
  private readonly stopSending = startWrappedSending(this.watched);

  constructor(private video: HTMLVideoElement, readonly channels: Channel[], public channel: Channel, private readonly redraw: () => void) {
    ['playing', 'timeupdate'].forEach((name) => video.addEventListener(name, this.progress));
    ['pause', 'waiting'].forEach((name) => video.addEventListener(name, this.state));
    video.addEventListener('error', this.error);
    this.open(channel);
  }

  get paused(): boolean {
    return this.video.paused;
  }
  /** En retard sur le direct. Faux avec le lecteur de la télé, qui ne dit pas où il en est. */
  get behind(): boolean {
    const now = this.hls && this.hls.liveSyncPosition;
    return this.phase === 'playing' && !!now && now - this.video.currentTime > BEHIND_S;
  }
  get height(): number {
    return this.video.videoHeight;
  }

  /** Un serveur a donné un flux, même sans image lisible ici. */
  opened = false;

  open(channel: Channel): void {
    this.opened = false;
    this.channel = channel;
    this.watched.setTarget({ contentType: 'live-tv', contentId: channel.id, contentTitle: channel.name });
    this.servers = channel.servers;
    this.server = null;
    this.tried.clear();
    this.next();
  }
  choose(server: Server): void {
    this.tried.clear();
    this.play(server);
  }
  /** Chaîne d'avant (-1) ou d'après (+1), en boucle. */
  zap(way: number): void {
    const n = this.channels.length;
    const at = this.channels.findIndex((c) => c.id === this.channel.id);
    if (n > 1) this.open(this.channels[(at + way + n) % n]);
  }
  toggle(): void {
    // La lecture reprend où elle en était ; hls.js revient seul au direct si la chaîne ne garde plus ce passage.
    if (this.paused) this.start();
    else this.video.pause();
  }
  /** « Revenir au direct ». */
  live(): void {
    const now = this.hls && this.hls.liveSyncPosition;
    if (now) this.video.currentTime = now;
    this.start();
  }
  /** Écran éteint ou autre appli : la chaîne est coupée, puis rouverte au retour. */
  suspend(): void {
    this.watched.setVisible(false);
    this.stop();
  }
  resume(): void {
    this.watched.setVisible(true);
    if (this.server && this.phase !== 'failed') this.choose(this.server);
    else if (this.phase !== 'failed') this.next();
  }
  close(): void {
    this.stop();
    this.stopSending();
    this.watched.setTarget(null);
    ['playing', 'timeupdate'].forEach((name) => this.video.removeEventListener(name, this.progress));
    ['pause', 'waiting'].forEach((name) => this.video.removeEventListener(name, this.state));
    this.video.removeEventListener('error', this.error);
  }

  /** Temps regardé : ni chargement, ni pause, ni coupure. */
  private changed(): void {
    this.watched.setActive(this.phase === 'playing' && !this.paused && !this.waiting);
    this.redraw();
  }
  private stop(): void {
    this.run++;
    clearTimeout(this.limit);
    clearTimeout(this.blind);
    this.blind = null;
    if (this.hls) this.hls.destroy();
    this.hls = null;
    this.waiting = false;
    if (!this.video.getAttribute('src')) return;
    this.video.removeAttribute('src');
    this.video.load();
  }
  private async next(): Promise<void> {
    this.stop();
    this.phase = 'loading';
    this.changed();
    const run = this.run;
    if (!this.servers.length) {
      // Rencontre : ses serveurs viennent avec leurs flux.
      const found = await loadStreams(this.channel.id).catch(() => []);
      if (run !== this.run) return;
      this.servers = found.map((stream, i) => ({ id: String(i), label: stream.title, stream }));
    }
    const next = this.servers.filter((s) => !this.tried.has(s.id))[0];
    if (next) return this.play(next);
    this.phase = 'failed';
    this.changed();
  }
  private async play(server: Server): Promise<void> {
    this.stop();
    this.phase = 'loading';
    this.server = server;
    this.tried.add(server.id);
    this.changed();
    const run = this.run;
    try {
      const stream = server.stream || (await loadStreams(server.id))[0];
      if (run !== this.run) return;
      if (!stream) return this.next();
      const url = await openMedia(stream.url, stream.headers, 'hls');
      if (run !== this.run) return;
      const last = this.servers.every((s) => this.tried.has(s.id));
      this.limit = setTimeout(() => this.next(), last ? LAST_PATIENCE_MS : PATIENCE_MS);
      if (Hls.isSupported()) this.attach(url);
      else this.native(url);
    } catch (e) {
      if (run === this.run) this.next();
    }
  }
  private attach(url: string): void {
    // Mémoire comptée : une télé coupe l'appli qui en prend trop.
    const hls = new Hls({ maxBufferLength: 30, maxMaxBufferLength: 40, maxBufferSize: 48 * 1000 * 1000, backBufferLength: 10, capLevelToPlayerSize: false });
    let repaired = 0;
    this.hls = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      this.opened = true;
      this.start();
    });
    // En pause, le retard grandit sans que la vidéo bouge.
    hls.on(Hls.Events.LEVEL_UPDATED, () => this.changed());
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal || hls !== this.hls) return;
      console.warn('direct', data.type, data.details);
      if (this.phase === 'playing' && repaired++ < 2) {
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
          // Passage que la chaîne ne garde plus : retour au direct.
          if (this.behind) this.live();
          return hls.startLoad();
        }
        if (data.type === Hls.ErrorTypes.MEDIA_ERROR) return hls.recoverMediaError();
        return hls.loadSource(url);
      }
      // Format que hls.js refuse : le lecteur de la télé en connaît d'autres.
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && this.video.canPlayType('application/vnd.apple.mpegurl')) {
        hls.destroy();
        this.hls = null;
        return this.native(url);
      }
      this.broken();
    });
    hls.loadSource(url);
    hls.attachMedia(this.video);
  }
  private native(url: string): void {
    this.video.src = url;
    this.start();
  }
  private start(): void {
    const playing = this.video.play();
    if (playing) playing.catch(() => {});
  }
  /** Coupée après avoir marché : les serveurs déjà essayés ont droit à un nouvel essai. */
  private broken(): void {
    if (this.phase === 'playing') this.tried = new Set(this.server ? [this.server.id] : []);
    this.next();
  }

  private progress = (): void => {
    this.waiting = false;
    if (this.phase === 'loading' && this.server) {
      if (this.video.videoWidth && this.video.currentTime > 0) {
        clearTimeout(this.limit);
        clearTimeout(this.blind);
        this.phase = 'playing';
      } else this.opened = true;
      if (this.phase === 'loading' && !this.blind) this.blind = setTimeout(() => this.next(), BLIND_MS);
    }
    this.changed();
  };
  private state = (e: Event): void => {
    this.waiting = e.type === 'waiting';
    this.changed();
  };
  private error = (): void => {
    // Les erreurs d'un flux lu par hls.js passent par lui.
    if (!this.hls && this.video.getAttribute('src')) this.broken();
  };
}
