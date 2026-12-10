/**
 * Un passage du film de fin sur sa toile. Il suit l'horloge de la musique, ou
 * celle de la page quand il se joue en silence, et peut s'enregistrer pendant
 * qu'il joue : à la fin, le fichier à partager est prêt.
 *
 * L'instant peint vient toujours de l'horloge, jamais du nombre d'images
 * passées : une image en retard ne décale ni la suite ni la musique.
 */
import { wrappedFilmClock } from '@/utils/wrappedFilmClock';
import type { WrappedMusicMeta } from '@/utils/wrappedMusic';
import { baseMimeType } from '@/utils/wrappedShareFile';
import type { WrappedFilmSound } from '@/utils/wrappedSound';
import type { WrappedFilm } from './index';

export interface WrappedFilmFile {
    blob: Blob;
    /** Type du fichier, avec ses codecs. */
    mime: string;
    extension: 'mp4' | 'webm';
    /** Le fichier porte la musique. */
    sound: boolean;
}

export interface WrappedFilmOutcome {
    /** Le film est allé au bout ; faux s'il a été arrêté (page cachée, départ, nouvelle lecture). */
    finished: boolean;
    /** Le fichier enregistré, s'il était demandé et s'il est entier. */
    file: WrappedFilmFile | null;
    /** L'appareil ne suivait pas : le film est passé à une image sur deux. À redonner au passage suivant. */
    slow: boolean;
}

export interface WrappedFilmRun {
    done: Promise<WrappedFilmOutcome>;
    /** Arrête le passage ; l'enregistrement en cours est jeté. */
    stop: () => void;
}

export interface WrappedFilmPlayOptions {
    /** La toile du film, déjà échauffée : 1080 × 1920 fois la finesse du film. */
    canvas: HTMLCanvasElement;
    film: WrappedFilm;
    /** Musique de l'ambiance : le film est monté sur elle même quand il se joue en silence. */
    meta: WrappedMusicMeta | null;
    /** Musique de ce passage ; `null` : le film suit l'horloge de la page, sans son. */
    sound: WrappedFilmSound | null;
    /** Enregistrer ce passage. */
    record: boolean;
    /** Attendre le prochain début de mesure de la musique en cours pour partir. */
    onBeat?: boolean;
    /** Partir à une image sur deux (appareil déjà vu trop lent). */
    slow?: boolean;
    /** Millisecondes à attendre avant de partir : l'entrée de la page. La toile montre la première image. */
    delay?: number;
    /** Part du film déjà jouée, de 0 à 1, dix fois par seconde au plus. */
    onProgress?: (part: number) => void;
    /** La première image du film vient de partir, avec la musique. */
    onStart?: () => void;
}

/** Les formats d'enregistrement, le plus partageable d'abord. */
const MIMES = [
    'video/mp4;codecs=avc1.64002A,mp4a.40.2',
    'video/mp4;codecs=avc1.42E01E,mp4a.40.2',
    'video/mp4',
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
] as const;
/** Écart entre deux images du film à l'écran, en millisecondes : 60 par seconde, quel que soit l'écran. */
const PAINT_GAP = 1000 / 60;
/** Écart entre deux images du fichier : 30 par seconde, comme les vidéos qu'on partage. */
const FEED_GAP = 1000 / 30;
/** Largeur du fichier, en pixels. Un écran d'ordinateur montre le film plus grand qu'il ne l'enregistre. */
const RECORD_WIDTH = 720;
/**
 * Poids visé pour le fichier, en octets : sous les 10 Mo que les messageries
 * acceptent sans abonnement.
 */
const FILE_BYTES = 9.4e6;
/** Débit de la musique dans le fichier, en bits par seconde. */
const AUDIO_BITS = 160_000;
/** Débit de l'image par pixel : au-delà, le fichier grossit sans se voir. */
const BITS_PER_PIXEL = 5;
/** Débit le plus bas : en dessous, le grain du film devient des pavés. */
const BITS_FLOOR = 1.5e6;
/**
 * L'encodeur du navigateur perd plus d'une seconde d'images à son démarrage
 * à froid, et près d'une demi-seconde dès qu'il a été rendu. Un enregistreur
 * « gardien », jamais gardé, tourne donc d'abord sur la même toile : le vrai
 * démarre pendant qu'il tourne encore, et ne perd plus que quelques images,
 * prises sur son élan. Voici le temps de chauffe du gardien.
 */
const KEEPER_MS = 1800;
/** Débit du gardien : son fichier est jeté. */
const KEEPER_BITS = 250_000;
/** Le gardien s'arrête une fois le vrai enregistreur lancé. */
const KEEPER_OVERLAP_MS = 300;
/** Élan : l'enregistrement commence avant la musique, sur la première image. Ses images perdues au démarrage tombent là. */
const RECORD_LEAD = 0.2;
/** Marge entre le lancement de la musique et le début de l'élan. */
const LEAD_MARGIN = 0.03;
/** Après la dernière image, le temps que l'enregistreur la reçoive. */
const TAIL_MS = 120;
/**
 * Avance de l'image peinte sur l'horloge, en secondes : le temps qu'elle
 * arrive à l'écran et dans le fichier. Sans elle, l'image suit le son.
 */
const LOOKAHEAD = 0.018;
/** Au-delà de cet écart moyen entre deux images, l'appareil ne suit pas. */
const SLOW_MEAN = 21.5;
/** Images peintes avant de juger si l'appareil suit. */
const SLOW_AFTER = 60;
/** Une musique dont l'horloge n'avance plus depuis ce délai est perdue (appel entrant, sortie audio coupée). */
const SOUND_LOST_MS = 500;
/** Attente de la fin de l'enregistreur avant d'abandonner le fichier. */
const STOP_LIMIT_MS = 4000;
/** Images de l'écran retenues pour mesurer son rythme. */
const PACE_WINDOW = 32;
/** Créneau, en millisecondes, sur lequel on retient le meilleur calage du son : plus long qu'un tampon audio. */
const TUNE_SLOT_MS = 150;
/** Rattrapage le plus rapide du calage : 4 % de la vitesse du film, qui ne se voit pas. */
const TUNE_SLEW = 0.04;
/** Au-delà de cet écart, en secondes, le son a sauté : le film le rejoint d'un coup. */
const TUNE_SNAP = 0.1;
/** Une horloge du son immobile depuis ce délai est en panne : le calage ne bouge plus. */
const TUNE_STALL_MS = 200;

/** Format dans lequel ce navigateur sait enregistrer une toile, ou `null`. */
export function wrappedFilmRecorderMime(): string | null {
    if (typeof MediaRecorder === 'undefined' || typeof HTMLCanvasElement === 'undefined' || typeof HTMLCanvasElement.prototype.captureStream !== 'function') return null;
    return MIMES.find(mime => {
        try {
            return MediaRecorder.isTypeSupported(mime);
        } catch {
            return false;
        }
    }) ?? null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const even = (value: number) => Math.max(2, Math.round(value / 2) * 2);

/**
 * Débit de l'image. Le fichier vise un poids, donc un débit qui dépend de sa
 * durée. Les encodeurs matériels comptent leur débit pour 30 images par
 * seconde : à un autre rythme, ils en donnent d'autant plus ou d'autant moins.
 */
function videoBits(width: number, height: number, seconds: number, sound: boolean, framesPerSecond: number): number {
    const budget = (FILE_BYTES * 8) / Math.max(1, seconds) - (sound ? AUDIO_BITS : 0);
    const wanted = Math.max(BITS_FLOOR, Math.min(width * height * BITS_PER_PIXEL, budget * 0.97));
    return Math.round(wanted * clamp(30 / framesPerSecond, 0.6, 1.3));
}

/**
 * Le rythme de l'écran, mesuré sur ses dernières images : le quart le plus
 * court de leurs écarts. Une image sautée (écart double) ou un à-coup ne le
 * faussent pas.
 */
function createPace() {
    const gaps: number[] = [];
    let last = 0, seen = 0, refresh = PAINT_GAP;
    return {
        tick(wall: number) {
            const gap = wall - last;
            if (last && gap > 1 && gap < 100) {
                gaps[seen % PACE_WINDOW] = gap;
                seen += 1;
                if (seen % 8 === 0) refresh = [...gaps].sort((a, b) => a - b)[gaps.length >> 2];
            }
            last = wall;
        },
        /** Millisecondes entre deux images de l'écran. */
        get refresh() {
            return refresh;
        },
    };
}

/**
 * L'horloge du son, lissée. Lue telle quelle, elle avance par paliers (un
 * tampon audio à la fois) : une image sur vingt du film se répétait, et la
 * suivante sautait. Le film suit donc l'horloge de la page, calée sur celle
 * du son : leur écart est pris à son plus haut des derniers instants (juste
 * après un palier, l'horloge du son est exacte), puis rattrapé en douceur.
 */
function createSoundTuner() {
    let offset = Number.NaN;
    let high = -Infinity, older = -Infinity;
    let slot = 0, last = 0;
    let position = Number.NaN, changedAt = 0;
    return {
        /** Millisecondes depuis le dernier palier de l'horloge du son. */
        stale: 0,
        /** Secondes de musique à l'instant `wall` de l'écran, pour une horloge du son qui dit `heard` maintenant. */
        read(heard: number, wall: number): number {
            const now = performance.now();
            if (heard !== position) {
                position = heard;
                changedAt = now;
            }
            this.stale = now - changedAt;
            const seen = heard - now / 1000;
            if (Number.isNaN(offset)) offset = seen;
            if (this.stale <= TUNE_STALL_MS) {
                const index = Math.floor(now / TUNE_SLOT_MS);
                if (index !== slot) {
                    older = index === slot + 1 ? high : -Infinity;
                    high = -Infinity;
                    slot = index;
                }
                if (seen > high) high = seen;
                const target = Math.max(high, older);
                if (Math.abs(target - offset) > TUNE_SNAP) offset = target;
                else {
                    const reach = Math.max(0, now - last) / 1000 * TUNE_SLEW;
                    offset += clamp(target - offset, -reach, reach);
                }
            }
            last = now;
            return wall / 1000 + offset;
        },
    };
}

interface Tape {
    /** Le vrai enregistreur tourne. */
    readonly rolling: boolean;
    /** Envoie à l'enregistrement l'image que la toile du film montre. */
    feed: () => void;
    /** Lance le vrai enregistreur, pour un fichier de `seconds` secondes à `framesPerSecond` images par seconde. */
    roll: (framesPerSecond: number, seconds: number) => void;
    /** Arrête tout. Rend le fichier s'il est demandé et entier. */
    cut: (keep: boolean) => Promise<WrappedFilmFile | null>;
}

/**
 * L'enregistrement d'un passage. Il ne filme pas la toile du film mais sa
 * copie, large de `RECORD_WIDTH` pixels au plus : le fichier garde le même
 * poids sur un grand écran, et ne reçoit que les images qu'on lui envoie.
 * Le gardien part tout de suite. `null` quand le navigateur refuse.
 */
function openTape(source: HTMLCanvasElement, mime: string, audio: MediaStream | null): Tape | null {
    let copy: HTMLCanvasElement | null = null;
    let video: MediaStreamTrack | null = null;
    let keeper: MediaRecorder | null = null;
    let pen: CanvasRenderingContext2D | null = null;
    try {
        const width = even(Math.min(RECORD_WIDTH, source.width));
        copy = document.createElement('canvas');
        copy.width = width;
        copy.height = even(width * source.height / source.width);
        pen = copy.getContext('2d', { alpha: false });
        if (!pen) return null;
        pen.imageSmoothingQuality = 'high';
        pen.drawImage(source, 0, 0, copy.width, copy.height);
        video = copy.captureStream().getVideoTracks()[0] ?? null;
        if (!video) return null;
        keeper = new MediaRecorder(new MediaStream([video]), { mimeType: mime, videoBitsPerSecond: KEEPER_BITS });
        keeper.start();
    } catch {
        video?.stop();
        if (copy) copy.width = copy.height = 0;
        return null;
    }
    const target = copy, brush = pen, track = video;
    const chunks: Blob[] = [];
    let recorder: MediaRecorder | null = null;
    let release: ReturnType<typeof setTimeout> | undefined;
    let failed = false, withSound = false, closed = false;

    const dropKeeper = () => {
        clearTimeout(release);
        const idle = keeper;
        keeper = null;
        if (!idle || idle.state === 'inactive') return;
        idle.ondataavailable = null;
        try {
            idle.stop();
        } catch {
            // Déjà arrêté.
        }
    };
    const close = () => {
        if (closed) return;
        closed = true;
        dropKeeper();
        track.stop();
        // Une toile vidée rend sa mémoire tout de suite.
        target.width = target.height = 0;
    };

    return {
        get rolling() {
            return recorder !== null || failed;
        },
        feed() {
            if (closed) return;
            brush.drawImage(source, 0, 0, target.width, target.height);
        },
        roll(framesPerSecond, seconds) {
            if (recorder || failed || closed) return;
            try {
                const voices = audio?.getAudioTracks().filter(item => item.readyState === 'live') ?? [];
                withSound = voices.length > 0;
                const next = new MediaRecorder(new MediaStream([track, ...voices]), {
                    mimeType: mime,
                    videoBitsPerSecond: videoBits(target.width, target.height, seconds, withSound, framesPerSecond),
                    audioBitsPerSecond: AUDIO_BITS,
                });
                next.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
                next.onerror = () => { failed = true; };
                next.start();
                recorder = next;
                release = setTimeout(dropKeeper, KEEPER_OVERLAP_MS);
            } catch {
                failed = true;
            }
        },
        cut(keep) {
            const active = recorder;
            if (!active || active.state === 'inactive' || !keep || failed) {
                if (active) {
                    active.ondataavailable = null;
                    active.onstop = null;
                    active.onerror = null;
                    try {
                        if (active.state !== 'inactive') active.stop();
                    } catch {
                        // Déjà arrêté.
                    }
                }
                close();
                return Promise.resolve(null);
            }
            return new Promise(resolve => {
                let answered = false;
                const answer = (file: WrappedFilmFile | null) => {
                    if (answered) return;
                    answered = true;
                    clearTimeout(limit);
                    close();
                    resolve(file);
                };
                const limit = setTimeout(() => answer(null), STOP_LIMIT_MS);
                active.onerror = () => answer(null);
                active.onstop = () => {
                    // Type sans ses codecs : la feuille de partage refuse « video/mp4;codecs=… ».
                    const blob = new Blob(chunks, { type: baseMimeType(mime) });
                    answer(blob.size ? { blob, mime, extension: mime.startsWith('video/mp4') ? 'mp4' : 'webm', sound: withSound } : null);
                };
                try {
                    active.stop();
                } catch {
                    answer(null);
                }
            });
        },
    };
}

/** Joue le film une fois, du début à la fin. */
export function playWrappedFilm({ canvas, film, meta, sound, record, onBeat = false, slow: startSlow = false, delay = 0, onProgress, onStart }: WrappedFilmPlayOptions): WrappedFilmRun {
    const ctx = canvas.getContext('2d');
    const clock = wrappedFilmClock(sound?.meta ?? meta, film.duration);
    let settle!: (outcome: WrappedFilmOutcome) => void;
    const done = new Promise<WrappedFilmOutcome>(resolve => { settle = resolve; });
    let slow = startSlow;
    // Page cachée : le navigateur ne peint plus, le film et son fichier s'arrêteraient en route.
    if (!ctx || document.hidden) {
        sound?.end();
        settle({ finished: false, file: null, slow });
        return { done, stop: () => undefined };
    }

    // La toile attend sur la première image, et l'enregistrement la prend pour son élan.
    film.draw(ctx, 0);
    const mime = record ? wrappedFilmRecorderMime() : null;
    const tape = mime ? openTape(canvas, mime, sound?.stream ?? null) : null;

    let frame = 0;
    let tail: ReturnType<typeof setTimeout> | undefined;
    let running = true;
    let settled = false;
    /** La musique s'est arrêtée en route : le fichier, s'il y en a un, n'est pas bon. */
    let lost = false;

    const finish = (finished: boolean) => {
        if (settled) return;
        settled = true;
        running = false;
        cancelAnimationFrame(frame);
        clearTimeout(tail);
        document.removeEventListener('visibilitychange', onHidden);
        // La musique du fichier ne s'arrête qu'une fois l'enregistreur rendu.
        const close = (file: WrappedFilmFile | null) => {
            sound?.end();
            settle({ finished, file, slow });
        };
        if (tape) void tape.cut(finished && !lost).then(close);
        else close(null);
    };
    function onHidden() {
        if (document.hidden) finish(false);
    }
    document.addEventListener('visibilitychange', onHidden);

    const origin = performance.now();
    /** Le film ne part pas avant : l'entrée de la page, et la chauffe du gardien. */
    const armed = origin + Math.max(delay, tape ? KEEPER_MS : 0);
    const lead = tape ? RECORD_LEAD + LEAD_MARGIN : 0;
    const pace = createPace();
    let started = false;
    /** Départ de l'horloge de la page, quand le film ne suit pas (ou plus) celle de la musique. */
    let base = 0;
    const tuner = createSoundTuner();
    let began = false;
    let lastDraw = -Infinity, lastFeed = -Infinity, lastReport = -1, previous = 0;
    /** Secondes de musique depuis la première image du film ; négatif avant. */
    let real = -1;
    let drawn = 0, gapMean = PAINT_GAP;

    const tick = (wall: number) => {
        if (!running) return;
        frame = requestAnimationFrame(tick);
        pace.tick(wall);
        if (!started && wall >= armed) {
            started = true;
            sound?.start(onBeat, lead);
            base = wall + lead * 1000;
        }
        if (started) {
            if (sound && !lost) {
                const position = tuner.read(sound.time(), wall);
                if (tuner.stale > SOUND_LOST_MS) {
                    // La musique ne reviendra pas à temps : le film finit sur l'horloge de la page, depuis là où il en est.
                    lost = true;
                    base = wall - Math.max(0, real) * 1000;
                } else real = position - clock.start;
            }
            if (!sound || lost) real = (wall - base) / 1000;
        }

        // Un écran rapide ne fait pas peindre plus de 60 images par seconde : une sur deux à 120 Hz, une sur quatre à 240.
        const refresh = pace.refresh;
        const every = Math.max(1, Math.round((slow ? 2 : 1) * PAINT_GAP / refresh - 0.2));
        if (wall - lastDraw < (every - 0.5) * refresh) return;
        const gap = wall - lastDraw;
        lastDraw = wall;
        // Le fichier prend une image peinte sur deux.
        const paintGap = every * refresh;
        const feedEvery = Math.max(1, Math.round(FEED_GAP / paintGap));
        const due = tape !== null && wall - lastFeed >= (feedEvery - 0.5) * paintGap;

        if (tape && started && !tape.rolling && real >= -RECORD_LEAD) {
            tape.roll(1000 / (feedEvery * paintGap), RECORD_LEAD + clock.duration + TAIL_MS / 1000);
        }
        if (!started || real < 0) {
            // En attendant la musique, le gardien puis l'enregistrement reçoivent la première image.
            if (due) {
                lastFeed = wall;
                tape.feed();
            }
            return;
        }
        if (real >= clock.duration) {
            film.draw(ctx, clock.written);
            tape?.feed();
            onProgress?.(1);
            running = false;
            cancelAnimationFrame(frame);
            tail = setTimeout(() => finish(true), tape ? TAIL_MS : 0);
            return;
        }
        const time = clock.filmTime(real + LOOKAHEAD);
        if (!began) {
            began = true;
            previous = time;
            onStart?.();
        } else if (!slow && Number.isFinite(gap)) {
            gapMean += (Math.min(gap, 100) - gapMean) * 0.08;
            if (drawn >= SLOW_AFTER && gapMean > SLOW_MEAN) slow = true;
        }
        film.draw(ctx, time, time - previous || undefined);
        previous = time;
        drawn += 1;
        if (due) {
            lastFeed = wall;
            tape.feed();
        }
        if (onProgress && real - lastReport >= 0.1) {
            lastReport = real;
            onProgress(real / clock.duration);
        }
    };
    frame = requestAnimationFrame(tick);

    return { done, stop: () => finish(false) };
}
