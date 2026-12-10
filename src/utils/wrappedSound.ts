/**
 * Musique du Wrapped : coupée par défaut, jamais lancée sans un geste.
 *
 * Le moteur n'ouvre son contexte audio que dans `unlock()`, appelé par un clic
 * (« Commencer », bouton son), et seulement si le membre a choisi le son : sur
 * iPhone, ouvrir un contexte audio couperait la musique d'une autre appli.
 * Les fondus passent par le gain principal ; un changement d'ambiance enchaîne
 * les deux boucles. Le film de fin relance la boucle à son début et en reçoit
 * une copie pour son enregistrement (`film()`). Contexte, chargement et
 * minuteries sont injectables pour les tests, qui ne jouent jamais de son.
 */
import { nextWrappedBeat, wrappedMusicBeats, wrappedMusicLoopEnd, type WrappedMusicMeta } from './wrappedMusic.ts';

export const WRAPPED_SOUND_STORAGE_KEY = 'movix_wrapped_sound';
/** Gain de la musique : un fond, sous la voix d'une bande-annonce ou d'une vidéo. */
export const WRAPPED_MUSIC_VOLUME = 0.8;
const FADE_IN = 1.2;
const FADE_OUT = 0.5;
const CROSSFADE = 1.6;
/** Départ un peu dans le futur : la première mesure n'est pas rognée. */
const START_LEAD = 0.05;
/** Le film attend le prochain début de mesure s'il arrive avant ce délai, sinon le prochain temps. */
const FILM_BAR_WAIT = 2.2;
/** Fin du fichier : la musique s'éteint sur cette durée au lieu d'être coupée net. */
const FILM_FADE = 0.6;
/** L'ancienne boucle s'efface sur cette durée avant que le film relance la musique. */
const FILM_CUT = 0.03;
/** Attente du réveil d'un contexte audio ; au-delà, le film se passe de musique. */
const FILM_RESUME_MS = 400;
/** Retard de sortie le plus long qu'on rattrape dans l'enregistrement, en secondes. */
const FILM_LATENCY_MAX = 0.5;

type StorageLike = Pick<Storage, 'getItem' | 'setItem'>;

/** Choix gardé d'une visite à l'autre ; sans choix enregistré, le son reste coupé. */
export function readWrappedSoundEnabled(storage: StorageLike | null | undefined): boolean {
    try {
        return storage?.getItem(WRAPPED_SOUND_STORAGE_KEY) === 'on';
    } catch {
        return false;
    }
}

export function writeWrappedSoundEnabled(storage: StorageLike | null | undefined, enabled: boolean): void {
    try {
        storage?.setItem(WRAPPED_SOUND_STORAGE_KEY, enabled ? 'on' : 'off');
    } catch {
        // Stockage refusé : le choix vaut seulement pour cette visite.
    }
}

export interface WrappedAudioTrack {
    url: string;
    meta: WrappedMusicMeta;
}

/** Ce que le moteur utilise d'un AudioContext, pour pouvoir le simuler. */
export interface WrappedAudioContextLike {
    readonly currentTime: number;
    readonly state: string;
    readonly destination: AudioNode;
    readonly outputLatency?: number;
    readonly baseLatency?: number;
    getOutputTimestamp?: () => AudioTimestamp;
    createGain(): GainNode;
    createBufferSource(): AudioBufferSourceNode;
    createDelay?: (maxDelayTime?: number) => DelayNode;
    createMediaStreamDestination?: () => MediaStreamAudioDestinationNode;
    resume(): Promise<void>;
    suspend(): Promise<void>;
    close(): Promise<void>;
}

export interface WrappedSoundDeps {
    createContext: () => WrappedAudioContextLike;
    /**
     * Contexte qui ne sort sur aucun haut-parleur, pour mettre la musique dans
     * le fichier du film sans la faire entendre à un membre qui a coupé le
     * son ; `null` quand le navigateur ne sait pas en ouvrir.
     */
    createSilentContext?: () => WrappedAudioContextLike | null;
    loadBuffer: (url: string, signal: AbortSignal) => Promise<AudioBuffer>;
    /** Horloge de la page en millisecondes (`performance.now`). */
    now: () => number;
    setTimeout: (callback: () => void, ms: number) => unknown;
    clearTimeout: (handle: unknown) => void;
}

interface Voice {
    track: WrappedAudioTrack;
    source: AudioBufferSourceNode;
    gain: GainNode;
    /** Instant du contexte où la boucle a démarré. */
    startedAt: number;
    buffer: AudioBuffer;
}

/** La musique d'un passage du film de fin : à l'écran, dans le fichier, ou les deux. */
export interface WrappedFilmSound {
    meta: WrappedMusicMeta;
    /** Piste de la musique à joindre à l'enregistrement ; `null` quand le navigateur n'en donne pas. */
    stream: MediaStream | null;
    /** Le membre entend cette musique. Faux quand elle ne va que dans le fichier. */
    audible: boolean;
    /**
     * Relance la boucle depuis son début. Avec `onBeat`, et si une musique
     * s'entend déjà, la coupe attend son prochain début de mesure (ou son
     * prochain temps s'il est trop loin). `lead` : attente la plus courte, en
     * secondes, le temps de lancer un enregistrement. Rend l'attente en secondes.
     */
    start: (onBeat?: boolean, lead?: number) => number;
    /**
     * Secondes de musique jouées depuis le début de la boucle, négatives
     * avant le départ : l'instant qui entre dans l'enregistrement et, quand
     * elle s'entend, celui qui sort des haut-parleurs.
     */
    time: () => number;
    /** N'alimente plus l'enregistrement et rend ce qui a été pris ; la musique de la page continue. */
    end: () => void;
}

export class WrappedSoundEngine {
    private context: WrappedAudioContextLike | null = null;
    private master: GainNode | null = null;
    private voice: Voice | null = null;
    private track: WrappedAudioTrack | null = null;
    private loading: { url: string; controller: AbortController; done: Promise<boolean> } | null = null;
    private readonly ducks = new Set<string>();
    /** Passages du film en cours, à arrêter si le Wrapped se ferme. */
    private readonly films = new Set<() => void>();
    /** Ceux qui passent par le contexte de la page : tant qu'il y en a, il ne s'endort pas. */
    private held = 0;
    /** Film dont la musique ne va que dans le fichier : si le son s'ouvre, la musique de la page le rejoint. */
    private quietFilm: (() => number) | null = null;
    private hidden = false;
    private disposed = false;
    private suspendTimer: unknown = null;
    private beats: { meta: WrappedMusicMeta; grid: number[] } | null = null;
    private enabled: boolean;
    private readonly deps: WrappedSoundDeps;

    constructor(deps: WrappedSoundDeps, enabled = false) {
        this.deps = deps;
        this.enabled = enabled;
    }

    get isEnabled(): boolean {
        return this.enabled;
    }

    /** Morceau en cours d'écoute, ou à venir dès que le son sera ouvert. */
    get currentTrack(): WrappedAudioTrack | null {
        return this.track;
    }

    /**
     * À appeler pendant un geste (clic, toucher) : le seul moment où le
     * navigateur laisse démarrer le son. Sans son choisi, ne fait rien.
     */
    unlock(): void {
        if (this.disposed || !this.enabled || !this.open()) return;
        this.sync();
    }

    /** Ouvre le contexte audio s'il ne l'est pas, et le réveille. Faux sans Web Audio. */
    private open(): boolean {
        if (!this.context) {
            try {
                this.context = this.deps.createContext();
            } catch {
                return false; // Navigateur sans Web Audio : le Wrapped reste muet.
            }
            this.master = this.context.createGain();
            this.master.gain.value = 0;
            this.master.connect(this.context.destination);
        }
        if (this.context.state === 'suspended' || this.context.state === 'interrupted') void this.context.resume().catch(() => undefined);
        return true;
    }

    setEnabled(enabled: boolean): void {
        if (this.disposed) return;
        this.enabled = enabled;
        this.sync();
    }

    setTrack(track: WrappedAudioTrack | null): void {
        if (this.disposed || (track?.url === this.track?.url && track?.meta === this.track?.meta)) return;
        this.track = track;
        this.sync();
    }

    /** Coupe la musique tant qu'une raison au moins le demande (bande-annonce, film). */
    setDuck(reason: string, on: boolean): void {
        if (on) this.ducks.add(reason); else this.ducks.delete(reason);
        this.sync();
    }

    setHidden(hidden: boolean): void {
        this.hidden = hidden;
        this.sync();
    }

    /** La musique s'entend-elle en ce moment ? */
    get audible(): boolean {
        return Boolean(this.context && this.voice && this.wanted() && this.ducks.size === 0);
    }

    /** Secondes entendues depuis le départ de la boucle, tours compris ; `null` sans musique audible. */
    position(): number | null {
        if (!this.audible || !this.voice) return null;
        return Math.max(0, this.audibleTime() - this.voice.startedAt);
    }

    /**
     * Attente, en secondes, pour qu'une révélation prévue dans `earliest`
     * secondes tombe sur un temps (ou un début de mesure avec `bar`). Sans
     * musique audible, rien à caler : rend `earliest`.
     */
    beatDelay(earliest: number, options: { bar?: boolean } = {}): number {
        const position = this.position();
        const meta = this.voice?.track.meta;
        if (position === null || !meta) return earliest;
        if (this.beats?.meta !== meta) this.beats = { meta, grid: wrappedMusicBeats(meta) };
        const grid = options.bar ? meta.downbeats : this.beats.grid;
        return Math.max(earliest, nextWrappedBeat(meta, position + earliest, grid) - position);
    }

    /**
     * La musique d'un passage du film de fin, prête à partir : `start()` la
     * relance à son début, `stream` en porte une copie pour l'enregistrement,
     * éteinte en fondu au bout de `duration` secondes de musique.
     *
     * Trois cas. Le membre a choisi le son : c'est la musique de la page, il
     * l'entend. Il l'a coupé : elle joue dans un contexte sans haut-parleur,
     * pour le fichier seul. Si le navigateur n'en a pas, il faut un geste
     * (`gesture`, le bouton de partage) : la musique passe alors par le
     * contexte de la page, volume à zéro. Rend `null` quand rien de cela n'est
     * possible : le film se joue en silence et son fichier n'a pas de musique.
     */
    async film(options: { duration: number; gesture?: boolean }): Promise<WrappedFilmSound | null> {
        const track = this.track;
        if (this.disposed || !track || this.hidden) return null;
        if (this.enabled) {
            // Hors d'un geste, le navigateur peut refuser d'ouvrir le contexte : on essaie quand même.
            const shared = await this.sharedFilm(track, options.duration);
            if (shared || this.disposed) return shared;
        }
        const quiet = await this.quietFilmSound(track, options.duration);
        if (quiet || this.disposed || this.enabled || !options.gesture) return quiet;
        return this.sharedFilm(track, options.duration);
    }

    /** Attend qu'un contexte tourne, sans y passer plus de `FILM_RESUME_MS`. */
    private async awake(context: WrappedAudioContextLike): Promise<boolean> {
        if (context.state === 'running') return true;
        if (context.state === 'closed') return false;
        await Promise.race([
            context.resume().catch(() => undefined),
            new Promise<void>(resolve => { this.deps.setTimeout(resolve, FILM_RESUME_MS); }),
        ]);
        return context.state === 'running';
    }

    /**
     * Copie d'une source vers une piste d'enregistrement, qui reste la même du
     * début à la fin : un enregistreur s'arrête si on lui change ses pistes.
     * `fadeAt` règle le fondu de fin une fois le départ connu. `null` quand le
     * navigateur ne donne pas de piste.
     */
    private tap(context: WrappedAudioContextLike, source: AudioBufferSourceNode, latency: number): { stream: MediaStream; fadeAt: (until: number) => void; close: () => void } | null {
        let destination: MediaStreamAudioDestinationNode;
        try {
            if (!context.createMediaStreamDestination) return null;
            destination = context.createMediaStreamDestination();
        } catch {
            return null;
        }
        const feed = context.createGain();
        feed.gain.setValueAtTime(1, context.currentTime);
        // La copie part avec le même retard que les haut-parleurs : le fichier suit ce que le membre entend.
        const delay = latency > 0 && context.createDelay ? context.createDelay(1) : null;
        if (delay) {
            delay.delayTime.value = latency;
            source.connect(delay);
            delay.connect(feed);
        } else source.connect(feed);
        feed.connect(destination);
        return {
            stream: destination.stream,
            fadeAt: until => {
                feed.gain.setValueAtTime(1, Math.max(context.currentTime, until - FILM_FADE));
                feed.gain.linearRampToValueAtTime(0, until);
            },
            close: () => {
                destination.stream.getTracks().forEach(item => item.stop());
                feed.disconnect();
                delay?.disconnect();
            },
        };
    }

    /** Le film sur le contexte de la page : entendu si le son est ouvert, volume à zéro sinon. */
    private async sharedFilm(track: WrappedAudioTrack, duration: number): Promise<WrappedFilmSound | null> {
        if (!this.open() || !this.context || !this.master) return null;
        const context = this.context, master = this.master;
        let ended = false;
        let close: (() => void) | null = null;
        /** Coupe prévue mais pas encore entendue : de quoi la défaire si le film s'arrête avant. */
        let pending: { voice: Voice; previous: Voice | null; timer: unknown } | null = null;
        const end = () => {
            if (ended) return;
            ended = true;
            close?.();
            // Le membre a quitté la page avant la coupe : la musique continue là où elle en était,
            // au lieu de repartir à son début sur une page qui n'a plus de film.
            if (pending && context.currentTime < pending.voice.startedAt && this.voice === pending.voice) this.undoCut(pending, context);
            pending = null;
            this.films.delete(end);
            this.held -= 1;
            this.sync();
        };
        // Dès maintenant : le contexte ne s'endort pas pendant que la musique charge.
        this.films.add(end);
        this.held += 1;
        this.cancelSuspend();
        const awake = await this.awake(context);
        if (awake && !ended && this.voice?.track !== track) await (this.loading?.url === track.url ? this.loading.done : this.load(track));
        const buffer = this.voice?.track === track ? this.voice.buffer : null;
        if (!awake || !buffer || ended || this.disposed || this.track !== track || context.state !== 'running') {
            end();
            return null;
        }

        const audible = this.audible;
        let startedAt: number | null = null;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = 0;
        source.loopEnd = Math.min(wrappedMusicLoopEnd(track.meta), buffer.duration);
        const latency = audible ? Math.max(0, Math.min(FILM_LATENCY_MAX, context.outputLatency ?? context.baseLatency ?? 0)) : 0;
        // La piste existe avant le départ, encore muette : l'enregistrement peut déjà la prendre.
        const copy = this.tap(context, source, latency);
        close = () => copy?.close();

        return {
            meta: track.meta,
            stream: copy?.stream ?? null,
            audible,
            start: (onBeat = false, lead = 0) => {
                if (startedAt !== null || ended) return 0;
                const now = context.currentTime;
                const previous = this.voice;
                const earliest = Math.max(START_LEAD, lead);
                let wait = earliest;
                if (onBeat && previous && this.audible) {
                    // La coupe tombe sur un temps de la boucle en cours, comptée à l'heure du contexte.
                    const position = Math.max(0, now - previous.startedAt);
                    const meta = previous.track.meta;
                    const bar = nextWrappedBeat(meta, position + earliest, meta.downbeats) - position;
                    wait = bar <= lead + FILM_BAR_WAIT ? bar : nextWrappedBeat(meta, position + earliest) - position;
                }
                const at = now + wait;
                startedAt = at;
                const gain = context.createGain();
                gain.gain.setValueAtTime(1, now);
                source.connect(gain);
                gain.connect(master);
                copy?.fadeAt(at + latency + duration);
                source.start(at, 0);
                const voice: Voice = { track, source, gain, startedAt: at, buffer };
                this.voice = voice;
                let timer: unknown = null;
                if (previous) {
                    const fade = previous.gain.gain;
                    fade.cancelScheduledValues(now);
                    fade.setValueAtTime(fade.value, now);
                    fade.setValueAtTime(fade.value, Math.max(now, at - FILM_CUT));
                    fade.linearRampToValueAtTime(0, at);
                    timer = this.deps.setTimeout(() => this.stopVoice(previous), wait * 1000 + 60);
                }
                pending = { voice, previous, timer };
                return wait;
            },
            time: () => startedAt === null ? -1 : context.currentTime - startedAt - latency,
            end,
        };
    }

    /** Le film sur un contexte sans haut-parleur : la musique ne va que dans le fichier. */
    private async quietFilmSound(track: WrappedAudioTrack, duration: number): Promise<WrappedFilmSound | null> {
        let context: WrappedAudioContextLike | null = null;
        try {
            context = this.deps.createSilentContext?.() ?? null;
        } catch {
            context = null;
        }
        if (!context) return null;
        const quiet = context;
        const controller = new AbortController();
        let ended = false;
        let source: AudioBufferSourceNode | null = null;
        let close: (() => void) | null = null;
        let clock: (() => number) | null = null;
        const end = () => {
            if (ended) return;
            ended = true;
            controller.abort();
            this.films.delete(end);
            if (this.quietFilm === clock) this.quietFilm = null;
            close?.();
            try {
                source?.stop();
            } catch {
                // Jamais lancée, ou déjà arrêtée.
            }
            source?.disconnect();
            void quiet.close().catch(() => undefined);
        };
        this.films.add(end);
        const awake = await this.awake(quiet);
        const buffer = !awake || ended ? null
            : this.voice?.track === track ? this.voice.buffer
            : await this.deps.loadBuffer(track.url, controller.signal).catch(() => null);
        if (!buffer || ended || this.disposed || this.track !== track || quiet.state !== 'running') {
            end();
            return null;
        }

        const node = quiet.createBufferSource();
        node.buffer = buffer;
        node.loop = true;
        node.loopStart = 0;
        node.loopEnd = Math.min(wrappedMusicLoopEnd(track.meta), buffer.duration);
        source = node;
        // Un contexte sans piste d'enregistrement ne servirait à rien : ni son, ni fichier.
        const copy = this.tap(quiet, node, 0);
        if (!copy) {
            end();
            return null;
        }
        close = copy.close;
        let startedAt: number | null = null;

        return {
            meta: track.meta,
            stream: copy.stream,
            audible: false,
            start: (_onBeat = false, lead = 0) => {
                if (startedAt !== null || ended) return 0;
                const wait = Math.max(START_LEAD, lead);
                const at = quiet.currentTime + wait;
                startedAt = at;
                copy.fadeAt(at + duration);
                node.start(at, 0);
                clock = () => quiet.currentTime - at;
                this.quietFilm = clock;
                return wait;
            },
            time: () => startedAt === null ? -1 : quiet.currentTime - startedAt,
            end,
        };
    }

    dispose(): void {
        if (this.disposed) return;
        this.disposed = true;
        [...this.films].forEach(end => end());
        this.loading?.controller.abort();
        this.loading = null;
        this.cancelSuspend();
        const context = this.context;
        if (!context) return;
        this.fade(0, 0.25);
        const voice = this.voice;
        this.deps.setTimeout(() => {
            this.stopVoice(voice);
            void context.close().catch(() => undefined);
        }, 300);
    }

    private wanted(): boolean {
        return this.enabled && !this.hidden && !this.disposed && this.track !== null;
    }

    private sync(): void {
        const context = this.context;
        if (!context || !this.master || this.disposed) return;
        const wanted = this.wanted();
        const ducked = this.ducks.size > 0;
        if (wanted && this.track) {
            if (!ducked) {
                this.cancelSuspend();
                if (context.state === 'suspended' || context.state === 'interrupted') void context.resume().catch(() => undefined);
            }
            if (this.voice?.track !== this.track && this.loading?.url !== this.track.url) void this.load(this.track);
        }
        const target = wanted && !ducked ? WRAPPED_MUSIC_VOLUME : 0;
        this.fade(target, target > 0 ? FADE_IN : FADE_OUT);
        // Coupée pour une bande-annonce, la musique se met en pause au lieu de défiler sans bruit :
        // elle reprend là où on l'a laissée, et non une minute plus loin.
        if (!wanted || ducked) this.scheduleSuspend();
    }

    /** Charge un morceau et lance sa boucle ; rend vrai quand elle joue. */
    private load(track: WrappedAudioTrack): Promise<boolean> {
        this.loading?.controller.abort();
        const controller = new AbortController();
        const done = this.deps.loadBuffer(track.url, controller.signal).then(buffer => {
            if (this.loading?.controller !== controller) return false;
            this.loading = null;
            if (this.disposed || this.track !== track) return false;
            this.startVoice(track, buffer);
            return true;
        }).catch(() => {
            // Musique indisponible : le Wrapped continue en silence.
            if (this.loading?.controller === controller) this.loading = null;
            return false;
        });
        this.loading = { url: track.url, controller, done };
        return done;
    }

    private startVoice(track: WrappedAudioTrack, buffer: AudioBuffer): void {
        const context = this.context, master = this.master;
        if (!context || !master) return;
        const now = context.currentTime;
        const begin = now + START_LEAD;
        const source = context.createBufferSource();
        source.buffer = buffer;
        source.loop = true;
        source.loopStart = 0;
        source.loopEnd = Math.min(wrappedMusicLoopEnd(track.meta), buffer.duration);
        // Un film joue déjà cette musique pour son fichier : la boucle le rejoint là où il en est.
        const filmed = this.quietFilm?.() ?? null;
        const offset = filmed !== null && filmed > 0 ? (filmed + START_LEAD) % source.loopEnd : 0;
        const startedAt = begin - offset;
        const gain = context.createGain();
        const previous = this.voice;
        gain.gain.setValueAtTime(0, now);
        gain.gain.linearRampToValueAtTime(1, begin + (previous ? CROSSFADE : FADE_IN));
        source.connect(gain);
        gain.connect(master);
        source.start(begin, offset);
        this.voice = { track, source, gain, startedAt, buffer };
        if (!previous) return;
        previous.gain.gain.cancelScheduledValues(now);
        previous.gain.gain.setValueAtTime(previous.gain.gain.value, now);
        previous.gain.gain.linearRampToValueAtTime(0, now + CROSSFADE);
        this.deps.setTimeout(() => this.stopVoice(previous), CROSSFADE * 1000 + 100);
    }

    /** Défait une coupe du film pas encore entendue : l'ancienne boucle reste, la nouvelle ne part pas. */
    private undoCut(cut: { voice: Voice; previous: Voice | null; timer: unknown }, context: WrappedAudioContextLike): void {
        if (cut.timer !== null) this.deps.clearTimeout(cut.timer);
        this.stopVoice(cut.voice);
        this.voice = cut.previous;
        if (!cut.previous) return;
        const gain = cut.previous.gain.gain, now = context.currentTime;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(gain.value, now);
        gain.linearRampToValueAtTime(1, now + FILM_CUT);
    }

    private stopVoice(voice: Voice | null): void {
        if (!voice) return;
        try {
            voice.source.stop();
        } catch {
            // Déjà arrêtée.
        }
        voice.source.disconnect();
        voice.gain.disconnect();
    }

    private fade(target: number, seconds: number): void {
        const context = this.context, master = this.master;
        if (!context || !master) return;
        const now = context.currentTime, gain = master.gain;
        gain.cancelScheduledValues(now);
        gain.setValueAtTime(gain.value, now);
        gain.linearRampToValueAtTime(target, now + seconds);
    }

    /**
     * Coupé, caché ou couvert par une bande-annonce : après le fondu, le contexte
     * s'endort. Son horloge s'arrête avec lui, la boucle aussi : au réveil, elle
     * repart d'où elle s'était tue.
     */
    private scheduleSuspend(): void {
        if (this.suspendTimer !== null || !this.context) return;
        this.suspendTimer = this.deps.setTimeout(() => {
            this.suspendTimer = null;
            // Un film qui s'enregistre a besoin du contexte, même sans son à faire entendre.
            if ((!this.wanted() || this.ducks.size > 0) && !this.held && this.context?.state === 'running') void this.context.suspend().catch(() => undefined);
        }, FADE_OUT * 1000 + 150);
    }

    private cancelSuspend(): void {
        if (this.suspendTimer === null) return;
        this.deps.clearTimeout(this.suspendTimer);
        this.suspendTimer = null;
    }

    /** Instant du contexte qui sort des haut-parleurs maintenant, latence de sortie comprise. */
    private audibleTime(): number {
        const context = this.context!;
        const stamp = context.getOutputTimestamp?.();
        if (stamp?.contextTime !== undefined && stamp.performanceTime !== undefined && stamp.performanceTime > 0) {
            return stamp.contextTime + Math.max(0, this.deps.now() - stamp.performanceTime) / 1000;
        }
        return context.currentTime - (context.outputLatency ?? context.baseLatency ?? 0);
    }
}
