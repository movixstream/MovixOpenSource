/**
 * Page 3.5, « Époques et mois » : une bande de pellicule 35 mm qui traverse
 * l'écran, une vue par époque ou par mois. Calculs purs, sans DOM : les vues
 * (époques retenues, lumière de chaque mois), la mise en place de la bande
 * dans la place qui lui revient, sa courbe en perspective (une chaîne de vues
 * rigides, pliée de part et d'autre de la fenêtre du projecteur), puis le
 * mouvement : avance automatique vue par vue, ressort, glisser, molette et
 * clavier.
 */
import type { WrappedData, WrappedTopContent } from '../services/wrappedService';
import { wrappedMonths } from './wrappedCharts.ts';
import { wrappedImageUrl } from './wrappedPresentation.ts';

const positive = (value: number | null | undefined) => Number.isFinite(value) ? Math.max(0, value as number) : 0;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** Passage adouci de 0 à 1. */
const smooth = (value: number) => {
    const u = clamp(value, 0, 1);
    return u * u * (3 - 2 * u);
};
/** Au demi-pixel d'en dessous : un texte ajusté ne doit pas dépasser de l'arrondi. */
const half = (value: number) => Math.floor(value * 2) / 2;

/* ---------------------------------------------------------------- Les vues */

/** Écran haut ou presque carré : les vues passent en hauteur. Même seuil que la feuille de style. */
export const WRAPPED_FILM_PORTRAIT = '(max-aspect-ratio: 6 / 5)';

/** Une année a douze mois : jamais plus de douze époques sur la bande. */
export const WRAPPED_FILM_ERAS_MAX = 12;

export interface WrappedFilmEra {
    kind: 'genre' | 'format';
    /** Genre ou format tel que reçu ; traduit à l'affichage. */
    label: string;
    fromMonth: number;
    toMonth: number;
    /** Part du temps de la période passée dans ce genre ou ce format (0 à 100). */
    share: number;
    /** Le titre le plus regardé de la période, s'il a un nom. */
    title: WrappedTopContent | null;
}

/**
 * Les époques de la bande, dans l'ordre de l'année. Même tri que
 * `wrappedEras` (qui décide si la page entre dans le récit), sans sa coupe à
 * trois : la bande montre toutes celles que les données donnent.
 */
export function wrappedFilmEras(data: Pick<WrappedData, 'story'>): WrappedFilmEra[] {
    return (data.story?.eras ?? [])
        .filter(era => era && era.fromMonth >= 1 && era.toMonth <= 12 && era.fromMonth <= era.toMonth
            && era.share >= (era.kind === 'genre' ? 40 : 60) && era.coverage >= 70)
        .sort((a, b) => a.fromMonth - b.fromMonth)
        .slice(0, WRAPPED_FILM_ERAS_MAX)
        .map(era => ({
            kind: era.kind,
            label: String(era.label ?? '').trim(),
            fromMonth: era.fromMonth,
            toMonth: era.toMonth,
            share: clamp(positive(era.share), 0, 100),
            title: era.title?.title?.trim() ? era.title : null,
        }));
}

export interface WrappedFilmMonth {
    /** De 1 à 12. */
    month: number;
    minutes: number;
    /** Lumière de la vue : 0 quand rien n'a été regardé, 1 pour le mois record. */
    exposure: number;
    /** Part de l'année (0 à 1). */
    share: number;
    record: boolean;
    /** Mois en cours (année pas finie) : sa durée va encore monter. */
    current: boolean;
    /** Mois pas encore commencé. */
    future: boolean;
}

/** Sous ce seuil, une vue regardée serait prise pour une vue vide. */
const EXPOSURE_FLOOR = 0.14;

/**
 * Les douze vues de l'année. La lumière suit les minutes, en creusant les
 * écarts (un mois à moitié moins regardé est nettement plus sombre). Le
 * record est le mois annoncé par l'API s'il est bien au sommet, sinon le
 * premier des plus regardés ; aucun si rien n'a été regardé.
 */
export function wrappedFilmMonths(data: Pick<WrappedData, 'year' | 'monthlyGraph' | 'isDemo'> & { peakMonth?: { month: number } | null }, now = new Date()): WrappedFilmMonth[] {
    const months = wrappedMonths(data, now);
    const top = Math.max(0, ...months.map(month => month.minutes));
    const total = months.reduce((sum, month) => sum + month.minutes, 0);
    const announced = months.find(month => month.month === data.peakMonth?.month && month.minutes === top);
    const record = top > 0 ? (announced ?? months.find(month => month.minutes === top))?.month : undefined;
    return months.map(month => ({
        ...month,
        exposure: month.minutes > 0 ? EXPOSURE_FLOOR + (1 - EXPOSURE_FLOOR) * Math.pow(month.minutes / top, 1.6) : 0,
        share: total > 0 ? month.minutes / total : 0,
        record: month.month === record,
    }));
}

export interface WrappedFilmShot {
    src: string;
    kind: 'backdrop' | 'poster';
}

/**
 * Images d'une vue d'époque, de la préférée à celle de secours : l'image
 * large du titre dans une vue en largeur, son affiche dans une vue en hauteur.
 */
export function wrappedFilmShots(title: Pick<WrappedTopContent, 'poster_path' | 'backdrop_path'> | null | undefined, portrait: boolean): WrappedFilmShot[] {
    const backdrop = wrappedImageUrl(title?.backdrop_path, 'w1280'), poster = wrappedImageUrl(title?.poster_path, 'w500');
    const shots: (WrappedFilmShot | null)[] = [backdrop ? { src: backdrop, kind: 'backdrop' } : null, poster ? { src: poster, kind: 'poster' } : null];
    if (portrait) shots.reverse();
    return shots.filter((shot): shot is WrappedFilmShot => shot !== null);
}

/** Images à charger une page avant la bande des époques : la préférée de chaque vue, sans doublon. */
export function wrappedFilmPreload(data: Pick<WrappedData, 'story'>, portrait: boolean): string[] {
    return [...new Set(wrappedFilmEras(data).flatMap(era => wrappedFilmShots(era.title, portrait).slice(0, 1).map(shot => shot.src)))];
}

/**
 * Chasse des caractères d'Archivo Black, en millièmes du corps, mesurée dans
 * le navigateur (Arial Black, sa police de repli, a les mêmes). Les lettres
 * accentuées comptent comme leur lettre nue ; tout ce qui n'est pas listé
 * chasse comme une minuscule courante ou un chiffre (667).
 */
const ADVANCES: readonly (readonly [number, string])[] = [
    [278, '’\'/'], [333, 'ijl .,:;!-'], [389, 'fI()'], [444, 'rt'], [500, '–'], [556, 'z'], [611, 'svy?'],
    [722, 'EPSTZ'], [778, 'ABCDRVXY'], [833, 'GHKNOQU'], [889, '&'], [944, 'wM'], [1000, 'mWœæŒÆ—'],
];
const ADVANCE = new Map(ADVANCES.flatMap(([width, glyphs]) => [...glyphs].map(glyph => [glyph, width / 1000] as const)));
/** Approche des noms sur la bande (`letter-spacing`, en part du corps). */
const TRACKING = -0.02;
/** Marge sur la largeur calculée : l'arrondi des pixels, jamais un mot coupé pour un pixel. */
const FIT_MARGIN = 1.02;

/**
 * Largeur d'un texte en Archivo Black, en part du corps (sans crénage, donc
 * comptée un peu large). Un idéogramme occupe un cadratin.
 */
export function wrappedFilmWidth(text: string, tracking = TRACKING): number {
    let width = 0;
    for (const glyph of text.normalize('NFD').replace(/[̀-ͯ]/g, '')) {
        width += (ADVANCE.get(glyph) ?? ((glyph.codePointAt(0) ?? 0) > 0x2e7f ? 1 : 0.667)) + tracking;
    }
    return Math.max(0, width);
}

/**
 * Corps d'un nom en Archivo Black dans une largeur `room` : `base` s'il y
 * tient sur une ligne, un peu moins s'il s'en faut de peu ; sinon sur deux
 * lignes, coupé après une espace ou un trait d'union, au corps où la plus
 * large des deux tient. Jamais sous la moitié de `base` : en dessous, le
 * navigateur coupe où il peut.
 */
export function wrappedFilmFit(label: string, base: number, room: number): number {
    const glyphs = [...label.trim()];
    if (!glyphs.length || !(room > 0)) return base;
    const fit = (text: string) => room / (Math.max(0.2, wrappedFilmWidth(text)) * FIT_MARGIN);
    const single = fit(glyphs.join(''));
    if (single >= base * 0.72) return half(Math.min(base, single));
    // Deux lignes : la coupure qui laisse la plus large des deux la plus étroite possible.
    let best = single;
    for (let index = 1; index < glyphs.length - 1; index += 1) {
        const cut = glyphs[index] === ' ' ? index : glyphs[index] === '-' ? index + 1 : 0;
        if (cut) best = Math.max(best, Math.min(fit(glyphs.slice(0, cut).join('')), fit(glyphs.slice(index + 1).join(''))));
    }
    return half(clamp(best, base * 0.5, base));
}

/* ---------------------------------------------------------- Mise en place */

/** Roulis de la bande (degrés) : elle penche à peine, comme posée de travers dans le couloir. */
export const WRAPPED_FILM_ROLL = -1.5;
/** Une bande de perforations, en part de la hauteur de l'image. */
const BAND = 0.13;
/** L'interimage, en part de la largeur de l'image. */
const GAP = 0.055;
const FRAME_MIN = 96;

export interface WrappedFilmLayout {
    /** Vues en hauteur (écran haut ou presque carré), sinon en largeur. */
    portrait: boolean;
    /** Fenêtre d'image (px). */
    frameWidth: number;
    frameHeight: number;
    /** Interimage, et pas d'une vue à la suivante (px). */
    gap: number;
    pitch: number;
    /** Hauteur d'une bande de perforations, puis de la pellicule entière (px). */
    band: number;
    height: number;
    /** Perforations par vue sur chaque bord, et leur pas (px, entier : elles tombent juste d'une vue à l'autre). */
    perforations: number;
    step: number;
    /** Distance de l'œil (px) : la perspective de la scène. */
    perspective: number;
}

/**
 * La plus grande vue qui tient dans la zone de la bande (`stage`, px CSS) :
 * en hauteur, la pellicule et ce que son roulis fait monter d'un coin ; en
 * largeur, une part de l'écran qui laisse voir les vues voisines.
 */
export function wrappedFilmLayout(stage: { width: number; height: number }, portrait: boolean): WrappedFilmLayout {
    const width = positive(stage.width), height = positive(stage.height);
    const ratio = portrait ? 3 / 4 : 3 / 2;
    const lean = Math.sin(Math.abs(WRAPPED_FILM_ROLL) * Math.PI / 180);
    const byHeight = height / (1 + 2 * BAND + ratio * (1 + GAP) * lean);
    const byWidth = width * (portrait ? 0.7 : 0.6) / ratio;
    const frameHeight = Math.max(FRAME_MIN, Math.floor(Math.min(byHeight, byWidth)));
    const band = Math.round(frameHeight * BAND);
    const wanted = frameHeight * ratio * (1 + GAP);
    const perforations = Math.max(4, Math.round(wanted / band));
    const step = Math.round(wanted / perforations);
    const pitch = step * perforations;
    const gap = Math.round(pitch * GAP / (1 + GAP));
    return { portrait, frameWidth: pitch - gap, frameHeight, gap, pitch, band, height: frameHeight + 2 * band, perforations, step, perspective: Math.round(pitch * 2.4) };
}

/* --------------------------------------------------- La courbe de la bande */

/**
 * La bande est à plat devant la fenêtre du projecteur, puis tourne et
 * s'éloigne des deux côtés : `angle` au plus (degrés), rien jusqu'à `flat`
 * vue du centre, tout à partir de `full`.
 */
export const WRAPPED_FILM_BEND = { angle: 40, flat: 0.25, full: 1.6 } as const;

/** Angle d'une vue (degrés) selon sa distance à la fenêtre, comptée en vues : à droite elle part vers le fond. */
export function wrappedFilmBend(distance: number): number {
    const { angle, flat, full } = WRAPPED_FILM_BEND;
    return Math.sign(distance) * angle * smooth((Math.abs(distance) - flat) / (full - flat)) || 0;
}

/** Ombre d'une vue selon sa distance à la fenêtre : celle du centre est en pleine lumière. */
export function wrappedFilmShade(distance: number): number {
    return 0.74 * smooth(Math.abs(distance) / 1.15);
}

/** La vue est-elle bien calée dans la fenêtre ? 1 à l'arrêt sur une vue, 0 à mi-chemin entre deux. */
export function wrappedFilmSeat(position: number): number {
    return 1 - smooth(2 * Math.abs(position - Math.round(position)));
}

export interface WrappedFilmPose {
    /** Bord gauche de la vue, depuis le centre de la fenêtre (px) ; `z` négatif : vers le fond. */
    x: number;
    z: number;
    /** Rotation autour de ce bord (degrés), pour `rotateY`. */
    angle: number;
    /** Opacité du voile sombre. */
    shade: number;
    /** La vue touche l'écran : sinon inutile de la peindre. */
    shown: boolean;
}

/**
 * Pose de chaque vue, de `first` à `last` : une chaîne de panneaux rigides,
 * bord à bord, dont chacun tourne selon sa distance à la fenêtre. Le point de
 * la bande qui passe devant la fenêtre reste au centre, face au spectateur.
 * `position` : vue devant la fenêtre (2,5 : à mi-chemin entre la troisième et
 * la quatrième). `view` : demi-largeur de l'écran et perspective, pour ne
 * pas peindre ce qui en sort. `poses` : tableau à remplir de nouveau, pour ne
 * rien allouer à chaque image.
 */
export function wrappedFilmChain(position: number, first: number, last: number, pitch: number, view?: { half: number; perspective: number }, poses: WrappedFilmPose[] = []): WrappedFilmPose[] {
    const count = Math.max(0, last - first + 1);
    poses.length = count;
    if (!count) return poses;
    const put = (index: number, x: number, z: number, radians: number) => {
        const distance = index - position;
        const pose = poses[index - first] ?? (poses[index - first] = { x: 0, z: 0, angle: 0, shade: 0, shown: true });
        pose.x = x;
        pose.z = z;
        pose.angle = radians * 180 / Math.PI;
        pose.shade = wrappedFilmShade(distance);
        if (view) {
            // Les deux bords de la vue, vus par l'œil : elle se peint si elle mord sur l'écran (une marge couvre le roulis).
            const rx = x + pitch * Math.cos(radians), rz = z - pitch * Math.sin(radians);
            const left = x * view.perspective / Math.max(1, view.perspective - z), right = rx * view.perspective / Math.max(1, view.perspective - rz);
            pose.shown = Math.max(left, right) > -view.half - 48 && Math.min(left, right) < view.half + 48;
        } else pose.shown = true;
    };
    const turn = (index: number) => wrappedFilmBend(index - position) * Math.PI / 180;
    // La vue devant la fenêtre : le point de la bande qui passe au centre est à `along` px de son bord gauche.
    const anchor = clamp(Math.round(position), first, last);
    const radians = turn(anchor);
    const along = (position - (anchor - 0.5)) * pitch;
    const x = -along * Math.cos(radians), z = along * Math.sin(radians);
    put(anchor, x, z, radians);
    // Vers la droite : chaque vue part du bord droit de la précédente.
    let rx = x + pitch * Math.cos(radians), rz = z - pitch * Math.sin(radians);
    for (let index = anchor + 1; index <= last; index += 1) {
        const angle = turn(index);
        put(index, rx, rz, angle);
        rx += pitch * Math.cos(angle);
        rz -= pitch * Math.sin(angle);
    }
    // Vers la gauche : chaque vue finit au bord gauche de la suivante.
    let lx = x, lz = z;
    for (let index = anchor - 1; index >= first; index -= 1) {
        const angle = turn(index);
        lx -= pitch * Math.cos(angle);
        lz += pitch * Math.sin(angle);
        put(index, lx, lz, angle);
    }
    return poses;
}

/**
 * Vues d'amorce à garder à chaque bout pour que la bande sorte toujours de
 * l'écran, même tirée au-delà de sa première ou de sa dernière vue.
 */
export function wrappedFilmLeaders(width: number, pitch: number, perspective: number): number {
    const edge = positive(width) / 2 + 48;
    for (let leaders = 2; leaders < 8; leaders += 1) {
        const pose = wrappedFilmChain(-0.5, -leaders, 0, pitch)[0];
        if (-pose.x * perspective / Math.max(1, perspective - pose.z) >= edge) return leaders;
    }
    return 8;
}

/* ------------------------------------------------------------ Le mouvement */

/** Courbe de Bézier d'une transition CSS : rend la fonction qui donne l'avancement (0 à 1) pour un temps (0 à 1). */
export function wrappedFilmEase(x1: number, y1: number, x2: number, y2: number): (time: number) => number {
    const curve = (a: number, b: number, t: number) => ((1 - 3 * b + 3 * a) * t + (3 * b - 6 * a)) * t * t + 3 * a * t;
    const slope = (a: number, b: number, t: number) => 3 * (1 - 3 * b + 3 * a) * t * t + 2 * (3 * b - 6 * a) * t + 3 * a;
    return time => {
        if (time <= 0) return 0;
        if (time >= 1) return 1;
        // Le temps d'abord (x) : quelques pas de Newton, puis une dichotomie si la pente est trop plate.
        let t = time;
        for (let step = 0; step < 6; step += 1) {
            const d = slope(x1, x2, t);
            if (Math.abs(d) < 1e-5) break;
            t = clamp(t - (curve(x1, x2, t) - time) / d, 0, 1);
        }
        if (Math.abs(curve(x1, x2, t) - time) > 1e-4) {
            let low = 0, high = 1;
            for (let step = 0; step < 24; step += 1) {
                t = (low + high) / 2;
                if (curve(x1, x2, t) < time) low = t; else high = t;
            }
        }
        return curve(y1, y2, t);
    };
}

/** Les deux courbes du socle : `--page-ease` pour ce qui arrive, `--page-ease-move` pour ce qui se déplace à l'écran. */
const EASE_ARRIVE = wrappedFilmEase(0.23, 1, 0.32, 1);
const EASE_MOVE = wrappedFilmEase(0.77, 0, 0.175, 1);

/** L'entrée : la bande arrive depuis son amorce (position de départ, durée en s). */
export const WRAPPED_FILM_ENTRY = { from: -1.35, duration: 0.9 } as const;
/**
 * Fin de la page en lecture automatique, en secondes depuis l'arrivée : le
 * récit la garde dix secondes après son raccord d'entrée (0,76 s).
 */
export const WRAPPED_FILM_PAGE = 10.6;
/** La vue sur laquelle la bande finit reste au moins ce temps devant la fenêtre (s). */
export const WRAPPED_FILM_HOLD = 1.6;
/** Sur la musique, la dernière vue peut se poser un peu plus tard pour tomber sur un temps. */
const AUTO_STRETCH = 0.6;

export interface WrappedFilmCue {
    kind: 'enter' | 'step' | 'rewind';
    /** Départ et durée du déplacement (s). */
    at: number;
    duration: number;
    from: number;
    to: number;
}

/** Durée d'un déplacement d'une vue à la suivante, selon le temps accordé à chaque vue (s). */
const stride = (slot: number) => clamp(slot * 0.45, 0.24, 0.7);

/**
 * Lecture automatique : la bande arrive sur sa première vue, puis avance vue
 * par vue. Toutes sont passées avant la fin de la page (`page`), quel que
 * soit leur nombre : chacune reste le même temps devant la fenêtre, la
 * dernière comprise s'il y en a peu, et celle de la fin au moins
 * `WRAPPED_FILM_HOLD`. `finish` : vue sur laquelle finir (le mois record) ;
 * si ce n'est pas la dernière, la bande y revient d'un trait après un court
 * arrêt sur la dernière. `beat` : durée d'un temps de la musique (s) ;
 * chaque vue se pose alors sur un temps (ou un contretemps, quand douze vues
 * se suivent de près), si cela ne presse ni ne retarde trop la bande.
 */
export function wrappedFilmCues(count: number, options: { start: number; beat?: number; finish?: number | null; page?: number }): WrappedFilmCue[] {
    const start = positive(options.start), page = options.page ?? WRAPPED_FILM_PAGE, beat = positive(options.beat);
    const cues: WrappedFilmCue[] = [{ kind: 'enter', at: start, duration: WRAPPED_FILM_ENTRY.duration, from: WRAPPED_FILM_ENTRY.from, to: 0 }];
    const steps = Math.floor(count) - 1;
    if (!(steps > 0)) return cues;
    const landing = start + WRAPPED_FILM_ENTRY.duration;
    const finish = options.finish != null && Number.isInteger(options.finish) && options.finish >= 0 && options.finish < steps ? options.finish : null;
    const rewind = finish === null ? 0 : clamp(0.42 + 0.06 * (steps - finish), 0.5, 1);
    const pause = finish === null ? 0 : 0.45;
    // Dernière vue en place au plus tard : il reste ensuite l'arrêt, le retour au record et le temps de le regarder.
    const latest = page - WRAPPED_FILM_HOLD - rewind - pause;
    let slot = (latest - landing) / steps;
    if (finish === null) {
        // Peu de vues : la dernière reste aussi longtemps que les autres, au lieu d'attendre seule la fin de la page.
        let even = (page - landing) / (steps + 1);
        for (let pass = 0; pass < 3; pass += 1) even = (page - landing + stride(even)) / (steps + 1);
        slot = Math.min(slot, even);
    }
    slot = Math.max(0.3, slot);
    if (beat > 0.2) {
        // Sur la musique : un nombre entier de temps par vue, ou de demi-temps quand les vues se suivent de près.
        // Le plus proche de la cadence voulue, sinon celui d'en dessous ; s'il retarde la fin de la page ou presse
        // trop les vues, la cadence reste celle du silence.
        const unit = slot >= 2 * beat ? beat : beat / 2;
        const fits = (units: number) => units >= 1 && units * unit >= Math.max(0.4, slot * 0.72) && landing + steps * units * unit <= latest + AUTO_STRETCH;
        const units = [Math.round(slot / unit), Math.floor(slot / unit + 1e-6)].find(fits);
        if (units) slot = units * unit;
    }
    const move = stride(slot);
    for (let step = 1; step <= steps; step += 1) cues.push({ kind: 'step', at: landing + step * slot - move, duration: move, from: step - 1, to: step });
    if (finish !== null) cues.push({ kind: 'rewind', at: landing + steps * slot + pause, duration: rewind, from: steps, to: finish });
    return cues;
}

/** Position de la bande à `time` secondes de la lecture automatique ; `done` quand tout est joué. */
export function wrappedFilmAuto(time: number, cues: readonly WrappedFilmCue[]): { position: number; done: boolean } {
    if (!cues.length) return { position: 0, done: true };
    let position = cues[0].from;
    for (const cue of cues) {
        if (time <= cue.at) return { position, done: false };
        if (time < cue.at + cue.duration) {
            const ease = cue.kind === 'enter' ? EASE_ARRIVE : EASE_MOVE;
            return { position: cue.from + (cue.to - cue.from) * ease((time - cue.at) / cue.duration), done: false };
        }
        position = cue.to;
    }
    return { position, done: true };
}

/** Le ressort de la salle (page 3.2) : raide, à peine un rebond. */
export const WRAPPED_FILM_SPRING = { stiffness: 170, damping: 2 * Math.sqrt(170) * 0.9 } as const;

export interface WrappedFilmMotion {
    /** En vues. */
    position: number;
    /** En vues par seconde. */
    velocity: number;
}

/**
 * Un pas du ressort vers `target`, sur `seconds` (découpé en pas courts pour
 * rester stable après une image en retard). `settled` : la vue est calée, la
 * position vaut exactement la cible.
 */
export function wrappedFilmSpring(motion: WrappedFilmMotion, target: number, seconds: number): WrappedFilmMotion & { settled: boolean } {
    let { position, velocity } = motion;
    const steps = Math.max(1, Math.ceil(positive(seconds) * 240));
    const dt = positive(seconds) / steps;
    for (let step = 0; step < steps; step += 1) {
        velocity += (-WRAPPED_FILM_SPRING.stiffness * (position - target) - WRAPPED_FILM_SPRING.damping * velocity) * dt;
        position += velocity * dt;
    }
    if (Math.abs(position - target) < 0.0008 && Math.abs(velocity) < 0.012) return { position: target, velocity: 0, settled: true };
    return { position, velocity, settled: false };
}

/** Jusqu'où la bande se laisse tirer au-delà de ses bouts (en vues), et avec quelle retenue. */
const SLACK = 0.45;
const GRIP = 0.55;

/** Position de la bande sous le doigt : libre entre la première et la dernière vue, élastique au-delà. */
export function wrappedFilmDrag(raw: number, count: number): number {
    const last = Math.max(0, count - 1);
    const pull = (over: number) => over * SLACK * GRIP / (SLACK + over * GRIP);
    if (raw < 0) return -pull(-raw);
    if (raw > last) return last + pull(raw - last);
    return raw;
}

/** L'inverse : où le doigt « tient » une bande déjà tirée au-delà d'un bout, pour qu'elle ne saute pas quand on la prend. */
export function wrappedFilmGrab(position: number, count: number): number {
    const last = Math.max(0, count - 1);
    const slack = (pulled: number) => {
        const held = Math.min(pulled, SLACK * 0.92);
        return held * SLACK / (GRIP * (SLACK - held));
    };
    if (position < 0) return -slack(-position);
    if (position > last) return last + slack(position - last);
    return position;
}

/**
 * Vue où la bande s'arrête quand on la lâche. Elle glisse sur sa lancée
 * (0,3 s de vitesse, quatre vues au plus) puis se cale sur la vue la plus
 * proche ; un geste court mais net, ou un bon cinquième de vue, suffit à
 * passer à la voisine. `from` : vue calée au début du geste ; `flick` :
 * vitesse (vues/s) à partir de laquelle un geste court compte.
 */
export function wrappedFilmThrow(position: number, velocity: number, count: number, from: number, flick = 0.4): number {
    const last = Math.max(0, count - 1);
    let target = Math.round(position + clamp(velocity * 0.3, -4, 4));
    if (target === from) {
        if (Math.abs(position - from) >= 0.18) target = from + Math.sign(position - from);
        else if (Math.abs(velocity) >= flick) target = from + Math.sign(velocity);
    }
    return clamp(target, 0, last);
}

/** Flèches, Début et Fin : la vue à atteindre, ou `leave` quand la flèche pousse au-delà d'un bout (la page change). */
export function wrappedFilmKey(key: string, current: number, count: number): { target: number } | { leave: 1 | -1 } | null {
    const last = Math.max(0, count - 1);
    if (key === 'ArrowRight') return current < last ? { target: current + 1 } : { leave: 1 };
    if (key === 'ArrowLeft') return current > 0 ? { target: current - 1 } : { leave: -1 };
    if (key === 'Home') return { target: 0 };
    if (key === 'End') return { target: last };
    return null;
}

/**
 * Molette et pavé tactile. Un cran de molette (souris) avance d'une vue ;
 * un glissement horizontal du pavé fait suivre la bande (`pan`, en px) ; un
 * défilement vertical du pavé n'est pas pour elle.
 */
export function wrappedFilmWheel(event: { deltaX: number; deltaY: number; deltaMode: number; wheelDelta?: number }): { step: 1 | -1 } | { pan: number } | null {
    const { deltaX, deltaY } = event;
    const main = Math.abs(deltaX) > Math.abs(deltaY) ? deltaX : deltaY;
    if (!main) return null;
    // Une souris compte en lignes, ou en crans de 120 ; un pavé tactile en pixels quelconques.
    const notched = event.deltaMode !== 0 || (typeof event.wheelDelta === 'number' && event.wheelDelta !== 0 && event.wheelDelta % 120 === 0);
    if (notched) return { step: main > 0 ? 1 : -1 };
    return Math.abs(deltaX) > Math.abs(deltaY) ? { pan: deltaX } : null;
}
