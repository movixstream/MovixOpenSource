import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import {
    WRAPPED_FLAP_LETTERS, WRAPPED_HALL_LENS, WRAPPED_HALL_MINE, WRAPPED_HALL_PAUSE, WRAPPED_HALL_SEATS, WRAPPED_HALL_SWEEP, WRAPPED_TIME_SCENE_MS,
    wrappedBeatAt, wrappedFlapSequence, wrappedFlapTimes, wrappedFormatShares, wrappedHallBeam, wrappedHallCues, wrappedHallLayoutValid, wrappedHallSeats, wrappedHallTimes,
    wrappedSceneBeats, wrappedTimeBoard, wrappedTimeComparison, wrappedTimeTotal,
} from '../src/utils/wrappedTime.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('panneau : les heures pleines, ou les minutes sous la première heure', () => {
    assert.deepEqual(wrappedTimeTotal(412 * 60 + 35), { value: 412, unit: 'hours' });
    assert.deepEqual(wrappedTimeTotal(60), { value: 1, unit: 'hours' });
    assert.deepEqual(wrappedTimeTotal(59.6), { value: 1, unit: 'hours' });
    assert.deepEqual(wrappedTimeTotal(45), { value: 45, unit: 'minutes' });
    for (const value of [0, -12, Number.NaN, Number.POSITIVE_INFINITY]) assert.deepEqual(wrappedTimeTotal(value), { value: 0, unit: 'minutes' });
});

test('palette : elle avance dans l’ordre et s’arrête sur le bon signe', () => {
    assert.deepEqual(wrappedFlapSequence('4', 5), ['9', '0', '1', '2', '3', '4']);
    assert.deepEqual(wrappedFlapSequence('0', 2), ['8', '9', '0']);
    assert.deepEqual(wrappedFlapSequence('B', 3, WRAPPED_FLAP_LETTERS), ['Y', 'Z', 'A', 'B']);
    // Plus de crans que l'alphabet : elle fait le tour, et finit toujours juste.
    assert.equal(wrappedFlapSequence('7', 23).at(-1), '7');
    // Accent, espace ou rien à faire : la palette reste immobile.
    assert.deepEqual(wrappedFlapSequence('É', 4, WRAPPED_FLAP_LETTERS), ['É']);
    assert.deepEqual(wrappedFlapSequence('3', 0), ['3']);
});

test('palette : des chutes de plus en plus lentes, sans chevauchement', () => {
    const flaps = wrappedFlapTimes(9);
    assert.equal(flaps.length, 9);
    assert.equal(flaps[0].at, 0);
    for (let k = 1; k < flaps.length; k++) {
        assert.ok(flaps[k].at >= flaps[k - 1].at + flaps[k - 1].duration - 0.001, `chute ${k}`);
        assert.ok(flaps[k].duration >= flaps[k - 1].duration, `chute ${k} plus lente`);
    }
    // Assez lente pour être vue (deux images au moins par moitié), assez vive pour tourner.
    assert.ok(flaps[0].duration / 2 >= 0.032 && flaps[0].duration <= 0.1, String(flaps[0].duration));
    assert.deepEqual(wrappedFlapTimes(0), []);
});

test('panneau entier : les chiffres à droite tournent plus longtemps, tout est posé en moins de 1,6 s', () => {
    const board = wrappedTimeBoard(4127, 'HEURES');
    assert.deepEqual(board.digits.map(item => item.glyphs.at(-1)), ['4', '1', '2', '7']);
    assert.deepEqual(board.letters.map(item => item.glyphs.at(-1)).join(''), 'HEURES');
    const flips = board.digits.map(item => item.flaps.length);
    assert.deepEqual(flips, [5, 7, 9, 11]);
    assert.ok(board.settle > 1 && board.settle < 1.6, String(board.settle));
    // Une lettre accentuée (« MINUTES » ne l'est pas, mais une autre langue pourrait) reste lisible, fixe.
    assert.deepEqual(wrappedTimeBoard(5, 'É').letters[0].flaps, []);
    assert.deepEqual(wrappedTimeBoard(0, '').digits.map(item => item.glyphs.at(-1)), ['0']);
});

test('comparaison : 412 h, c’est 17 jours sans dormir et 14 allers-retours Paris–Tokyo', () => {
    // Toujours arrondi vers le bas : la comparaison ne gonfle jamais le total.
    assert.deepEqual(wrappedTimeComparison(412 * 60), { lead: { key: 'days', count: 17 }, extra: { key: 'tokyo', count: 14 } });
    assert.deepEqual(wrappedTimeComparison(24 * 60), { lead: { key: 'days', count: 1 }, extra: null });
    assert.deepEqual(wrappedTimeComparison(28 * 60), { lead: { key: 'days', count: 1 }, extra: { key: 'tokyo', count: 1 } });
    // Entre deux heures et un jour : des films de deux heures, des nuits de huit heures.
    assert.deepEqual(wrappedTimeComparison(23.9 * 60), { lead: { key: 'films', count: 11 }, extra: { key: 'nights', count: 2 } });
    assert.deepEqual(wrappedTimeComparison(3 * 60), { lead: { key: 'films', count: 1 }, extra: null });
    // Même arrondi que le panneau : « 2 HEURES » vaut un film, pas cinq épisodes.
    assert.deepEqual(wrappedTimeTotal(119.6), { value: 2, unit: 'hours' });
    assert.deepEqual(wrappedTimeComparison(119.6), { lead: { key: 'films', count: 1 }, extra: null });
    // Sous deux heures : des épisodes de sitcom, puis plus rien sous un épisode.
    assert.deepEqual(wrappedTimeComparison(95), { lead: { key: 'episodes', count: 4 }, extra: null });
    assert.deepEqual(wrappedTimeComparison(21.6), { lead: { key: 'episodes', count: 1 }, extra: null });
    assert.equal(wrappedTimeComparison(21), null);
    assert.equal(wrappedTimeComparison(10), null);
    assert.equal(wrappedTimeComparison(Number.NaN), null);
});

test('formats : des pour cent entiers qui font toujours 100, du plus regardé au moins regardé', () => {
    const shares = wrappedFormatShares([
        { type: 'anime', minutes: 100, count: 1, percent: 0 },
        { type: 'movie', minutes: 100, count: 1, percent: 0 },
        { type: 'tv', minutes: 100, count: 1, percent: 0 },
    ]);
    assert.equal(shares.reduce((sum, share) => sum + share.percent, 0), 100);
    assert.deepEqual(shares.map(share => share.percent).sort(), [33, 33, 34]);
    const mixed = wrappedFormatShares([
        { type: 'tv', minutes: 380, count: 1, percent: 0 },
        { type: 'movie', minutes: 460, count: 1, percent: 0 },
        { type: 'live-tv', minutes: 2, count: 1, percent: 0 },
        { type: 'anime', minutes: 160, count: 1, percent: 0 },
    ]);
    // Le direct pèse 0,2 % : il s'efface au lieu d'afficher « 0 % ».
    assert.deepEqual(mixed.map(share => [share.type, share.percent]), [['movie', 46], ['tv', 38], ['anime', 16]]);
    assert.deepEqual(wrappedFormatShares([{ type: 'movie', minutes: 50, count: 1, percent: 0 }]).map(share => share.percent), [100]);
    assert.deepEqual(wrappedFormatShares([{ type: 'movie', minutes: Number.NaN, count: 1, percent: 0 }]), []);
    assert.deepEqual(wrappedFormatShares([]), []);
});

test('salle : autant de sièges allumés que le pourcentage, le tien en dernier', () => {
    for (const percent of [1, 3, 12, 50]) {
        const seats = wrappedHallSeats(percent, 2026);
        assert.equal(seats.length, percent, `top ${percent} %`);
        assert.equal(new Set(seats).size, percent, 'chaque siège une fois');
        assert.equal(seats.at(-1), WRAPPED_HALL_MINE);
        assert.equal(seats.filter(seat => seat === WRAPPED_HALL_MINE).length, 1);
        assert.ok(seats.every(seat => Number.isInteger(seat) && seat >= 0 && seat < WRAPPED_HALL_SEATS));
    }
    // Même graine, même salle ; autre graine, autre salle.
    assert.deepEqual(wrappedHallSeats(12, 7), wrappedHallSeats(12, 7));
    assert.notDeepEqual(wrappedHallSeats(12, 7), wrappedHallSeats(12, 8));
    // Valeurs hors bornes : au moins ton siège, jamais plus que la salle.
    assert.deepEqual(wrappedHallSeats(0, 1), [WRAPPED_HALL_MINE]);
    assert.equal(wrappedHallSeats(140, 1).length, WRAPPED_HALL_SEATS);
    // Le 5e rang depuis la scène, deuxième place à droite de l'allée.
    assert.equal(WRAPPED_HALL_MINE, 46);
});

test('salle : les autres s’allument en deux secondes au plus, le tien après un temps', () => {
    for (const count of [2, 3, 12, 50]) {
        const times = wrappedHallTimes(count);
        assert.equal(times.length, count);
        const others = times.slice(0, -1);
        assert.ok(others.every((at, i) => i === 0 || at > others[i - 1]), `${count} : dans l’ordre`);
        assert.ok(others.at(-1)! <= 2, `${count} : ${others.at(-1)} s`);
        assert.ok(Math.abs(times.at(-1)! - others.at(-1)! - WRAPPED_HALL_PAUSE) < 0.002, `${count} : pause avant le tien`);
    }
    assert.deepEqual(wrappedHallTimes(1), [0.2]);
});

test('salle : le projecteur s’allume une fois les autres sièges allumés, et se pose avant le tien', () => {
    for (const count of [1, 2, 3, 12, 50]) {
        const times = wrappedHallTimes(count);
        const cues = wrappedHallCues(times);
        const others = times.slice(0, -1);
        // Il arrive après l'allumage des fauteuils, jamais pendant.
        if (others.length) assert.ok(cues.beam > others.at(-1)!, `${count} : faisceau à ${cues.beam} s`);
        assert.ok(cues.beam > 0, `${count} : jamais avant le premier siège`);
        // Ton siège attend la fin du balayage, et jamais moins que son heure prévue.
        assert.ok(cues.mine >= cues.beam + WRAPPED_HALL_SWEEP - 0.001, `${count} : siège à ${cues.mine} s`);
        assert.ok(cues.mine >= times.at(-1)! - 0.001, `${count}`);
        assert.ok(cues.pin > cues.mine && cues.pin - cues.mine < 0.3, `${count} : étiquette à ${cues.pin} s`);
    }
    // Douze sièges ou cinquante : la pause prévue suffit au balayage, ton siège ne prend aucun retard.
    for (const count of [3, 12, 50]) assert.equal(wrappedHallCues(wrappedHallTimes(count)).mine, wrappedHallTimes(count).at(-1));
    // Seul dans la salle : le projecteur te cherche quand même.
    assert.deepEqual(wrappedHallCues(wrappedHallTimes(1)), { beam: 0.1, mine: 0.82, pin: 0.98 });
    assert.deepEqual(wrappedHallCues([]), { beam: 0.1, mine: 0.82, pin: 0.98 });
    // Le second temps dure le reste de la page : le final est posé à mi-course au plus tard (une seconde de calage sur la musique comprise).
    const window = WRAPPED_TIME_SCENE_MS / 1000 * (1 - wrappedSceneBeats('time', { stats: { totalMinutes: 600, totalHours: 10, totalDays: 0, uniqueTitles: 4, totalSessions: 4, percentile: 97 } })[1]);
    for (const count of [1, 12, 50]) assert.ok(1 + wrappedHallCues(wrappedHallTimes(count)).pin + 0.5 < window * 0.75, `${count} sièges`);
});

test('faisceau : il part de la lentille de la cabine et tombe sur le fauteuil, où qu’il soit', () => {
    const hall = JSON.parse(read('../src/assets/wrapped/hall/hall.json')) as { size: [number, number]; seats: { row: number; column: number; box: [number, number, number, number] }[] };
    assert.equal(hall.seats.length, WRAPPED_HALL_SEATS);
    const lens = [hall.size[0] * WRAPPED_HALL_LENS[0], hall.size[1] * WRAPPED_HALL_LENS[1]];
    // La lentille est dans la fenêtre de la cabine : en haut, au centre, au-dessus du dernier rang.
    assert.ok(Math.abs(lens[0] - hall.size[0] / 2) < hall.size[0] * 0.02 && lens[1] < Math.min(...hall.seats.map(seat => seat.box[1])), lens.join(' × '));
    for (const seat of hall.seats) {
        const beam = wrappedHallBeam(hall.size, seat.box);
        const name = `rang ${seat.row}, place ${seat.column}`;
        assert.ok(Math.abs(beam.origin[0] - lens[0]) < 0.01 && Math.abs(beam.origin[1] - lens[1]) < 0.01, name);
        // Le point visé est sur le dossier, dans la boîte du fauteuil.
        const [x, y, width, height] = seat.box;
        assert.ok(beam.target[0] > x && beam.target[0] < x + width && beam.target[1] > y && beam.target[1] < y + height / 2, name);
        // Un cône dessiné vers le bas depuis la lentille, tourné de `angle` (sens CSS), finit sur ce point.
        const turn = beam.angle * Math.PI / 180;
        const end = [beam.origin[0] - beam.length * Math.sin(turn), beam.origin[1] + beam.length * Math.cos(turn)];
        assert.ok(Math.hypot(end[0] - beam.target[0], end[1] - beam.target[1]) < 0.6, `${name} : ${end.join(' × ')} au lieu de ${beam.target.join(' × ')}`);
        // À droite de l'allée, il penche vers la droite de l'image (angle négatif), et l'inverse.
        assert.equal(Math.sign(beam.angle), seat.column >= 5 ? -1 : 1, name);
        // Ouverture : assez pour couvrir le fauteuil, jamais un projecteur de stade.
        assert.ok(beam.half >= 3.5 && beam.half <= 16, `${name} : ${beam.half}°`);
        assert.ok(beam.pool > width * 1.5 && beam.pool < width * 3, name);
        // Le cône dessiné dépasse le fauteuil (il s'y éteint en fondu), et sa boîte le contient jusqu'au bout.
        assert.ok(beam.reach > beam.length * 1.1 && beam.reach < beam.length * 1.3, name);
        assert.ok(Math.abs(beam.width / 2 - beam.reach * Math.tan(beam.half * Math.PI / 180)) < 0.01, `${name} : boîte de ${beam.width} px`);
        // Le balayage part du côté de l'allée, d'assez loin pour se voir (14° à 30°), et finit sur le fauteuil.
        const travel = Math.abs(beam.from - beam.angle);
        assert.ok(travel > 13.999 && travel < 30.001, `${name} : de ${beam.from}° à ${beam.angle}°`);
        assert.equal(Math.sign(beam.from - beam.angle), seat.column >= 5 ? 1 : -1, name);
    }
    // Plus le rang est près de la scène, plus le faisceau est long.
    const lengths = Array.from({ length: 10 }, (_, row) => wrappedHallBeam(hall.size, hall.seats[row * 10 + 6].box).length);
    assert.ok(lengths.every((length, row) => row === 0 || length < lengths[row - 1]), lengths.join(' '));
    // Ton siège : à droite de l'allée, à mi-salle.
    const mine = wrappedHallBeam(hall.size, hall.seats[WRAPPED_HALL_MINE].box);
    assert.ok(mine.angle < -12 && mine.angle > -20 && mine.length > 600 && mine.length < 900, JSON.stringify(mine));
    // Une boîte fausse (au-dessus de la cabine) ne retourne pas le cône, et rien ne vaut NaN.
    const wrong = wrappedHallBeam(hall.size, [0, -500, 0, 0]);
    assert.ok(Object.values(wrong).flat().every(Number.isFinite) && Math.abs(wrong.angle) <= 90, JSON.stringify(wrong));
});

test('salle : le JSON doit tenir 10 rangs de 10, rangée par rangée', () => {
    const seats = Array.from({ length: WRAPPED_HALL_SEATS }, (_, i) => ({ row: Math.floor(i / 10), column: i % 10 }));
    assert.equal(wrappedHallLayoutValid({ rows: 10, columns: 10, seats }), true);
    for (const layout of [undefined, null, { rows: 10, columns: 10, seats: seats.slice(1) }]) assert.equal(wrappedHallLayoutValid(layout), false);
    assert.equal(wrappedHallLayoutValid({ rows: 5, columns: 20, seats: seats.map((_, i) => ({ row: Math.floor(i / 20), column: i % 20 })) }), false);
    // Colonne par colonne au lieu de rangée par rangée : ton siège ne serait plus celui de l'étiquette.
    assert.equal(wrappedHallLayoutValid({ rows: 10, columns: 10, seats: seats.map(({ row, column }) => ({ row: column, column: row })) }), false);
});

test('temps forts : la page du temps en a deux quand le classement est connu', () => {
    assert.deepEqual(wrappedSceneBeats('time', { stats: { totalMinutes: 600, totalHours: 10, totalDays: 0, uniqueTitles: 4, totalSessions: 4, percentile: 97 } }), [0, 0.46]);
    // Classement inconnu ou moitié basse : un seul temps, le panneau.
    for (const percentile of [null, 30]) {
        assert.deepEqual(wrappedSceneBeats('time', { stats: { totalMinutes: 600, totalHours: 10, totalDays: 0, uniqueTitles: 4, totalSessions: 4, percentile } }), [0]);
    }
    assert.deepEqual(wrappedSceneBeats('genres', { stats: { totalMinutes: 600, totalHours: 10, totalDays: 0, uniqueTitles: 4, totalSessions: 4, percentile: 97 } }), [0]);
    assert.equal(wrappedBeatAt([0, 0.46], 0), 0);
    assert.equal(wrappedBeatAt([0, 0.46], 0.459), 0);
    assert.equal(wrappedBeatAt([0, 0.46], 0.46), 1);
    assert.equal(wrappedBeatAt([0, 0.46], 1), 1);
    assert.equal(wrappedBeatAt([0], 0.9), 0);
});

test('toucher ou flécher passe d’abord au second temps, puis à la page suivante', () => {
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    const move = experience.slice(experience.indexOf('const move = useCallback('), experience.indexOf('}, [progress, requestIndex]);'));
    // Pendant un raccord, les taps vont aux pages : on peut toujours en sauter plusieurs d'affilée.
    assert.ok(move.includes('!busy.current && requestedIndex.current === currentIndex.current'), move);
    assert.ok(move.indexOf('setBeat(next)') > 0 && move.indexOf('setBeat(next)') < move.indexOf('requestIndex('), move);
    // La barre de progression saute au début du temps choisi.
    assert.ok(move.includes('progress.set(starts[next])'));
    assert.match(experience, /beats\.length > 1 \? WRAPPED_TIME_SCENE_MS/);
    assert.match(experience, /<WrappedScenes scene=\{scene\} beat=\{beat\}/);
    // Page plein cadre : son gabarit pose lui-même le texte hors des barres.
    assert.ok(WRAPPED_STAGE_SCENES.has('time'));
});

test('un temps fort changé à la main relance la lecture ; en arrière, on retrouve le dernier temps', () => {
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    // Revenir au panneau pendant l'attente de fin de page annule le saut prévu : la boucle repart.
    assert.match(experience, /\}, \[automatic, beat, duration, move, progress, scene\]\);/);
    // La page arrive avec son temps fort dès son premier rendu, le dernier quand on recule.
    const start = experience.slice(experience.indexOf('const startTransition = useCallback('), experience.indexOf('const requestIndex = useCallback('));
    assert.match(start, /way < 0 \? wrappedSceneBeats\(scenes\[next\], data\)\.length - 1 : 0/);
    assert.ok(start.indexOf('setBeat(') > 0 && start.indexOf('setBeat(') < start.indexOf('setIndex(next)'), start);
    // La barre de progression part du début de ce temps.
    assert.match(experience, /progress\.set\(starts\[first\]\)/);
});

test('la page n’anime que transform et opacity, et prévoit le mouvement réduit', () => {
    const css = read('../src/components/wrapped/wrappedTime.css');
    const names = [...css.matchAll(/@keyframes (wrapped-time-[\w-]+)/g)].map(match => match[1]);
    assert.ok(names.length >= 6, names.join(', '));
    for (const name of names) {
        const from = css.indexOf(`@keyframes ${name}`);
        let depth = 0, end = css.indexOf('{', from);
        for (let i = end; i < css.length; i++) {
            if (css[i] === '{') depth++;
            else if (css[i] === '}' && --depth === 0) { end = i; break; }
        }
        const properties = new Set([...css.slice(from, end).matchAll(/([a-z-]+)\s*:/g)].map(match => match[1]));
        for (const property of properties) assert.ok(['transform', 'opacity'].includes(property), `${name} anime ${property}`);
    }
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    // Les palettes finissent aussitôt leur course : le total est lisible tout de suite.
    assert.match(reduced, /\.wrapped-time-half\[data-flap\] \{ animation-duration: 1ms !important; animation-delay: 0s !important; \}/);
    for (const selector of ['.wrapped-time-rise', '.wrapped-time-seat', '.wrapped-time-spot', '.wrapped-time-pin']) assert.ok(reduced.includes(selector), selector);
    // Et le composant ne pose même pas les palettes qui tournent.
    const component = read('../src/components/wrapped/WrappedTime.tsx');
    assert.match(component, /const glyphs = still \? tile\.glyphs\.slice\(-1\) : tile\.glyphs;/);
    // Une fois posé, le panneau garde aussi le seul dernier signe : juste même sans animations CSS.
    assert.match(component, /const still = plan\.reduced \|\| settled;/);
});

test('page plein cadre : des tailles en centièmes de la page, une salle à la taille de son rendu', () => {
    const css = read('../src/components/wrapped/wrappedTime.css').replace(/\/\*[\s\S]*?\*\//g, '');
    const component = read('../src/components/wrapped/WrappedTime.tsx');
    // Le socle des pages plein cadre : plus de colonne de 36 rem autour du panneau et de la salle.
    assert.match(component, /<WrappedPage name="time"/);
    assert.ok(!component.includes('<WrappedStage'), 'WrappedStage');
    // Ni unité de fenêtre ni unité de conteneur : --iw et --ih suivent la page, même dans une vignette.
    assert.deepEqual(css.match(/[\d.](?:vw|vh|vmin|vmax|dvw|dvh|svw|svh|lvw|lvh|cqw|cqh|cqi|cqb)\b/g), null);
    assert.ok(css.includes('var(--iw)') && css.includes('var(--ih)'));
    // Chaque règle reste dans le Wrapped, sous un nom propre à cette page.
    const selectors = [...css.matchAll(/(?:^|[{}])\s*([^{}@]+?)\s*\{/g)].map(match => match[1]).filter(list => !/^(?:from|to|[\d.]+%)(?:\s*,\s*(?:from|to|[\d.]+%))*$/.test(list));
    assert.ok(selectors.length > 60, String(selectors.length));
    for (const list of selectors) for (const selector of list.split(',')) assert.match(selector.trim(), /^\[data-wrapped-experience\] \.wrapped-time/, selector);
    // La salle peut s'afficher jusqu'à la largeur de son rendu, pas moins.
    const hall = JSON.parse(read('../src/assets/wrapped/hall/hall.json')) as { size: [number, number]; seats: { box: [number, number, number, number] }[] };
    assert.match(read('../src/components/wrapped/wrappedHallAssets.ts'), new RegExp(`WRAPPED_HALL_MAX_WIDTH = ${hall.size[0]};`));
    // Les proportions écrites dans la feuille viennent de ce rendu : 4 sur 5, premier rang à 75,7 % de la hauteur.
    assert.equal(hall.size[0] / hall.size[1], 0.8);
    assert.match(css, /--hall-w: calc\(var\(--hall-h\) \* \.8\);/);
    const front = Math.max(...hall.seats.map(seat => seat.box[1] + seat.box[3])) / hall.size[1];
    assert.ok(Math.abs(front - 0.757) < 0.004, String(front));
    assert.ok(css.includes('.757') && css.includes('.7105'));
    // Les bords fondus de la salle (7,5 % de chaque côté) ne passent sur aucun siège.
    const left = Math.min(...hall.seats.map(seat => seat.box[0])) / hall.size[0];
    const right = Math.max(...hall.seats.map(seat => seat.box[0] + seat.box[2])) / hall.size[0];
    assert.ok(left >= 0.075 && right <= 0.925, `${left} – ${right}`);
    assert.match(css, /#000 7\.5%, #000 92\.5%/);
    // D'un temps à l'autre : celui qui part s'efface vite, celui qui arrive attend un instant ; ils ne se lisent jamais l'un sur l'autre.
    assert.match(css, /\.wrapped-time-beat \{[^}]*transition: opacity \.6s var\(--page-ease\) \.12s, transform \.6s var\(--page-ease\) \.12s;/);
    assert.match(css, /\.wrapped-time-beat\[data-state=next\] \{ opacity: 0; pointer-events: none; transition-duration: \.3s; transition-delay: 0s; \}/);
    // Le rendu de la salle se décode pendant le premier temps : elle n'arrive pas floue, le temps du décodage.
    assert.match(component, /typeof node\.decode === 'function'\) node\.decode\(\)\.catch\(/);
    // Ni comparaison ni formats : le panneau se centre seul au lieu de laisser une demi-page vide.
    assert.match(css, /\.wrapped-time-after:empty \{ display: none; \}/);
    // L'unité tient la largeur du filet quel que soit le mot (« HOURS », « 5 HEURES ») : quand la hauteur borne ses
    // palettes, elles s'élargissent sans grandir, puis s'écartent. La borne vient de l'en-tête, qui garde le même corps.
    assert.match(css, /--lh: calc\(var\(--wd\) \* 1\.375 - 2\.15 \* var\(--head\) - 1px - 2\.2 \* var\(--ih\)\);/);
    assert.match(css, /\.wrapped-time-board-head \{[^}]*font-size: var\(--head\);/);
    assert.match(css, /--wl: min\(calc\([^;]+\/ var\(--nl\)\), calc\(var\(--lh\) \/ 1\.1\)\);/);
    assert.match(css, /\.wrapped-time-row\[data-kind=letters\] \{[^}]*justify-content: space-between;[^}]*--tile-h: min\(calc\(var\(--wl\) \* var\(--la\)\), var\(--lh\)\);/);
    // Empilée sur téléphone, l'unité a sa rangée : plus de borne, et elle se centre comme les chiffres.
    const tall = css.slice(css.indexOf('@media (max-aspect-ratio: 6 / 5)'), css.indexOf('@keyframes'));
    assert.match(tall, /--lh: calc\(100 \* var\(--ih\)\);/);
    assert.match(tall, /\.wrapped-time-row\[data-kind=letters\] \{ align-self: auto; justify-content: center; \}/);
});

test('faisceau : un cône de lumière fondu, posé par le composant, jamais un aplat découpé', () => {
    const css = read('../src/components/wrapped/wrappedTime.css');
    const component = read('../src/components/wrapped/WrappedTime.tsx');
    const rule = (selector: string) => {
        const from = css.indexOf(`[data-wrapped-experience] ${selector} {`);
        assert.ok(from >= 0, selector);
        return css.slice(from, css.indexOf('\n}', from));
    };
    // Plus de trapèze découpé : la forme vient de dégradés, donc sans bord dur.
    assert.ok(!css.includes('clip-path'), 'clip-path');
    const spot = rule('.wrapped-time-spot');
    // Il tourne autour de la lentille : le sommet du cône, en haut au centre de sa boîte.
    assert.match(spot, /transform: translateX\(-50%\) rotate\(var\(--spot-to\)\);\s+transform-origin: 50% 0;/);
    // Bords fondus (dégradé conique depuis le sommet) et lumière qui s'éteint après le fauteuil (dégradé le long).
    assert.match(spot, /--cone: conic-gradient\(from calc\(180deg - var\(--spot-half\)\) at 50% 0, transparent 0deg/);
    assert.match(spot, /transparent calc\(var\(--spot-half\) \* 2\), transparent 360deg\);/);
    assert.match(spot, /--fade: linear-gradient\(180deg, #000, [^;]+, transparent\);/);
    // Le voile et son halo portent les deux masques, croisés : la même forme, sans un seul bord net.
    assert.match(css, /\.wrapped-time-spot-cone,\s+\[data-wrapped-experience\] \.wrapped-time-spot-shine \{[^}]+mask-image: var\(--cone\), var\(--fade\);\s+-webkit-mask-composite: source-in;\s+mask-composite: intersect;\s+\}/);
    // Deux couches jumelles, même boîte et même balayage : un voile devant les sièges, puis l'éclat ajouté à la salle
    // (« screen » là où « plus-lighter » n'existe pas). La fusion est sur l'élément qui tourne : sous un transform,
    // celle d'un enfant n'atteindrait jamais la salle.
    assert.ok(!spot.includes('mix-blend-mode'), 'le voile ne s’ajoute pas');
    assert.match(css, /\.wrapped-time-spot\[data-layer=glow\] \{ mix-blend-mode: screen; mix-blend-mode: plus-lighter; \}/);
    assert.match(component, /<span className="wrapped-time-spot" data-layer="haze" style=\{spot\}>\s+<span className="wrapped-time-spot-cone" \/>/);
    assert.match(component, /<span className="wrapped-time-spot" data-layer="glow" style=\{spot\}>\s+<span className="wrapped-time-spot-shine"><i className="wrapped-time-spot-dust" \/><\/span>/);
    // Le faisceau passe devant les sièges allumés, le voile sous l'éclat.
    const order = ['seats.map(', 'data-layer="haze"', 'data-layer="glow"', 'className="wrapped-time-lens"', 'className="wrapped-time-pin"'].map(mark => component.indexOf(mark));
    assert.ok(order.every((at, i) => at > 0 && (i === 0 || at > order[i - 1])), order.join(' '));
    // La flaque reste à plat sur le fauteuil quand le cône penche.
    assert.match(rule('.wrapped-time-spot-pool'), /transform: translate\(-50%, -50%\) rotate\(calc\(-1 \* var\(--spot-to\)\)\);/);
    // L'étiquette se tient au pied du siège, la pointe en haut : au-dessus, elle couperait le faisceau juste avant qu'il n'arrive.
    assert.match(component, /className="wrapped-time-pin" style=\{\{ left: x\(mine\.anchor\[0\]\), top: y\(mine\.box\[1\] \+ mine\.box\[3\]\)/);
    assert.match(rule('.wrapped-time-pin'), /transform: translate\(-50%, \.62em\);/);
    // Le balayage part de l'allée et finit sur le fauteuil ; sa durée est celle du calcul des départs.
    assert.match(css, /@keyframes wrapped-time-sweep \{\s+0% \{ opacity: 0; transform: translateX\(-50%\) rotate\(var\(--spot-from\)\); \}[\s\S]+?100% \{ opacity: 1; transform: translateX\(-50%\) rotate\(var\(--spot-to\)\); \}/);
    assert.match(spot, /animation: wrapped-time-sweep var\(--spot-sweep, \.72s\) var\(--page-ease-move\) both;/);
    assert.equal(WRAPPED_HALL_SWEEP, 0.72);
    assert.match(component, /'--spot-to': `\$\{beam\.angle\}deg`, '--spot-from': `\$\{beam\.from\}deg`, '--spot-half': `\$\{beam\.half\}deg`, '--spot-sweep': `\$\{WRAPPED_HALL_SWEEP\}s`/);
    // Il part de la lentille et s'allume après les autres sièges ; ton siège attend qu'il soit posé.
    assert.match(component, /left: x\(beam\.origin\[0\]\), top: y\(beam\.origin\[1\]\), width: x\(beam\.width\), height: y\(beam\.reach\)/);
    assert.match(component, /animationDelay: at\(isMine \? cues\.mine : times\[order\]\)/);
    assert.ok(component.split('animationDelay: at(cues.beam)').length - 1 >= 3, 'faisceau, lentille et pénombre partent ensemble');
    // Mouvement réduit : aucun départ différé, le faisceau apparaît en fondu, sans balayage ni poussière qui dérive.
    assert.match(component, /const at = \(seconds: number\) => reduced \? undefined :/);
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    assert.match(reduced, /\.wrapped-time-spot,\s+\[data-wrapped-experience\] \.wrapped-time-lens,\s+\[data-wrapped-experience\] \.wrapped-time-room-dim \{ animation: wrapped-time-on \.6s ease both; \}/);
    assert.match(reduced, /\.wrapped-time-spot-dust::after \{ animation: none; \}/);
});

test('textes de la page en français et en anglais', () => {
    for (const lang of ['fr', 'en']) {
        const locale = JSON.parse(read(`../src/i18n/locales/${lang}.json`)).wrappedTime;
        for (const key of ['kicker', 'boardTotal', 'boardRoom', 'boardLabel', 'formats', 'share', 'rankKicker', 'rankTitle', 'you']) {
            assert.ok(typeof locale[key] === 'string' && locale[key].length > 0, `${lang}.${key}`);
        }
        for (const key of ['hours', 'minutes', 'rankCaption', 'hallLabel']) for (const form of ['one', 'other']) assert.ok(locale[`${key}_${form}`], `${lang}.${key}_${form}`);
        for (const key of ['days', 'films', 'episodes', 'tokyo', 'nights']) {
            for (const form of ['one', 'other']) assert.ok(locale.compare[`${key}_${form}`], `${lang}.compare.${key}_${form}`);
            assert.match(locale.compare[`${key}_other`], /\{\{count\}\}/);
        }
        for (const type of ['movie', 'tv', 'anime', 'live-tv']) assert.ok(locale.format[type], `${lang}.format.${type}`);
    }
});
