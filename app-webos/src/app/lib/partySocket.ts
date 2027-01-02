/** Protocole de Socket.IO (Engine.IO 4), réduit à ce que la WatchParty emploie : pas de dépendance de plus. */
const NAMESPACE = '/watchparty';
const JOIN = `40${NAMESPACE},`;
const PONG = '3';
/** Départ voulu : sans lui, le serveur croit à une coupure et garde la place. */
const LEAVE = `41${NAMESPACE},`;

export type Packet =
  /** Silence au-delà duquel la connexion est perdue, et temps entre deux pings, en millisecondes. */
  | { kind: 'open'; silence: number; interval: number }
  | { kind: 'ping' | 'closed' | 'refused' }
  | { kind: 'joined'; id: string }
  | { kind: 'event'; event: string; payload: any }
  | { kind: 'answer'; id: number };

export function readPacket(text: string): Packet | null {
  try {
    if (text[0] === '0') {
      const { pingInterval, pingTimeout } = JSON.parse(text.slice(1));
      return { kind: 'open', silence: pingInterval + pingTimeout, interval: pingInterval };
    }
    if (text[0] === '1') return { kind: 'closed' };
    if (text[0] === '2') return { kind: 'ping' };
    const m = /^4([0-4])\/watchparty,?(\d*)([\s\S]*)$/.exec(text);
    if (!m) return null;
    const [, kind, id, body] = m;
    if (kind === '0') return { kind: 'joined', id: JSON.parse(body).sid };
    if (kind === '1') return { kind: 'closed' };
    if (kind === '3') return id ? { kind: 'answer', id: Number(id) } : null;
    if (kind === '4') return { kind: 'refused' };
    const [event, payload = null] = JSON.parse(body);
    return typeof event === 'string' ? { kind: 'event', event, payload } : null;
  } catch (e) {
    return null;
  }
}
export const writeEvent = (event: string, payload?: any, answer?: number | null) =>
  `42${NAMESPACE},${answer || ''}${JSON.stringify(payload ? [event, payload] : [event])}`;

export interface SocketEvents {
  joined: (id: string) => void;
  message: (event: string, payload: any) => void;
  /** [ago] : la coupure se compte depuis le premier signe de vie manqué, comme sur le serveur. */
  lost: (ago: number) => void;
}
/** Connexion à un salon. Une seule tentative : c'est au salon de recommencer. */
export class PartySocket {
  private readonly ws: WebSocket;
  private readonly answers = new Map<number, () => void>();
  private last = 0;
  private heard = Date.now();
  private silence = 45000;
  private interval = 25000;
  private readonly timer: any;
  private closed = false;

  constructor(url: string, private readonly on: SocketEvents) {
    this.ws = new WebSocket(url);
    this.ws.onmessage = (e) => !this.closed && typeof e.data === 'string' && this.receive(e.data);
    this.ws.onclose = this.ws.onerror = () => this.lose();
    this.timer = setInterval(() => Date.now() - this.heard > this.silence && this.lose(), 1000);
  }
  /** [answered] : appelé quand le serveur confirme avoir traité l'envoi. */
  emit(event: string, payload?: any, answered?: () => void): void {
    if (answered) this.answers.set(++this.last, answered);
    this.send(writeEvent(event, payload, answered ? this.last : null));
  }
  leave(): void {
    this.send(LEAVE);
    this.close();
  }
  private close(): void {
    this.closed = true;
    clearInterval(this.timer);
    this.ws.close();
  }
  private lose(): void {
    if (this.closed) return;
    this.close();
    this.on.lost(Math.max(0, Date.now() - this.heard - this.interval));
  }
  private send(text: string): void {
    if (this.ws.readyState === 1) this.ws.send(text);
  }
  private receive(text: string): void {
    this.heard = Date.now();
    const p = readPacket(text);
    if (!p) return;
    if (p.kind === 'open') {
      this.silence = p.silence;
      this.interval = p.interval;
      this.send(JOIN);
    } else if (p.kind === 'ping') this.send(PONG);
    else if (p.kind === 'joined') this.on.joined(p.id);
    else if (p.kind === 'event') this.on.message(p.event, p.payload);
    else if (p.kind === 'answer') {
      const done = this.answers.get(p.id);
      this.answers.delete(p.id);
      if (done) done();
    } else this.lose();
  }
}
