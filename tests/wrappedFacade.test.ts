import assert from 'node:assert/strict';
import test from 'node:test';
import { existsSync, readFileSync } from 'node:fs';
import { applyWrappedRoomMatrix, wrappedRoomMatrix } from '../src/utils/wrappedRoom.ts';
import {
    WRAPPED_FACADE_TILE_GAP, formatWrappedFacadeTime, wrappedFacadeBareMeta, wrappedFacadeClock, wrappedFacadeCopy, wrappedFacadeFit, wrappedFacadeFocus, wrappedFacadeLevels,
    wrappedFacadeLineEms, wrappedFacadeMetaValid, wrappedFacadeNamedHour, wrappedFacadePeriod, wrappedFacadePeriodShare, wrappedFacadePlan, wrappedFacadeQuadSize,
    wrappedFacadeRecord, wrappedFacadeSign, wrappedFacadeTicketNumber, wrappedFacadeTicketSide, wrappedFacadeTileWidth, wrappedFacadeTime, wrappedFacadeTopHours, wrappedFacadeWeekday,
    type WrappedFacadeMeta,
} from '../src/utils/wrappedFacade.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const clock = (weights: number[]) => weights.map((minutes, hour) => ({ hour, minutes }));
const EVENING = [2, 1, 0, 0, 0, 0, 1, 2, 4, 3, 2, 3, 6, 4, 3, 4, 6, 9, 13, 18, 24, 25, 16, 8];
const NBSP = '\u00a0';

test('heure : celle de l’API, sinon la plus regardée de l’horloge', () => {
    assert.deepEqual(wrappedFacadeTime({ peakHour: 21, listeningClock: [] }), { hour: 21, minutes: 0 });
    assert.deepEqual(wrappedFacadeTime({ peakHour: 0, listeningClock: [] }), { hour: 0, minutes: 0 });
    // Une fraction d'heure donne des minutes, arrondies à cinq ; 23 h 58 revient à minuit.
    assert.deepEqual(wrappedFacadeTime({ peakHour: 22.5, listeningClock: [] }), { hour: 22, minutes: 30 });
    assert.deepEqual(wrappedFacadeTime({ peakHour: 22.48, listeningClock: [] }), { hour: 22, minutes: 30 });
    assert.deepEqual(wrappedFacadeTime({ peakHour: 23.98, listeningClock: [] }), { hour: 0, minutes: 0 });
    // Heure absente ou folle : l'horloge décide.
    for (const peakHour of [undefined, Number.NaN, -1, 24, 99]) assert.deepEqual(wrappedFacadeTime({ peakHour, listeningClock: clock(EVENING) }), { hour: 21, minutes: 0 });
    assert.equal(wrappedFacadeTime({ peakHour: undefined, listeningClock: [] }), null);
    assert.equal(wrappedFacadeTime({ peakHour: undefined, listeningClock: clock(EVENING.map(() => 0)) }), null);
});

test('horloge : 24 valeurs propres, ou rien', () => {
    assert.equal(wrappedFacadeClock(undefined), null);
    assert.equal(wrappedFacadeClock([]), null);
    const minutes = wrappedFacadeClock([{ hour: 3, minutes: 10 }, { hour: 3, minutes: 5 }, { hour: 30, minutes: 99 }, { hour: 5, minutes: -4 }, { hour: 7.5, minutes: 8 }, { hour: 23, minutes: Number.NaN }]);
    assert.equal(minutes?.length, 24);
    assert.equal(minutes?.[3], 15);
    assert.equal(minutes?.reduce((sum, value) => sum + value, 0), 15);
});

test('écriture de l’heure : « 22 h 30 » en français, « 10:30 PM » en anglais, espaces insécables', () => {
    const cases: [number, number, string, string][] = [
        [21, 0, `21${NBSP}h`, `9${NBSP}PM`],
        [22, 30, `22${NBSP}h${NBSP}30`, `10:30${NBSP}PM`],
        [0, 0, `0${NBSP}h`, `12${NBSP}AM`],
        [12, 0, `12${NBSP}h`, `12${NBSP}PM`],
        [1, 0, `1${NBSP}h`, `1${NBSP}AM`],
        [23, 5, `23${NBSP}h${NBSP}05`, `11:05${NBSP}PM`],
        [0, 30, `0${NBSP}h${NBSP}30`, `12:30${NBSP}AM`],
    ];
    for (const [hour, minutes, french, english] of cases) {
        assert.equal(formatWrappedFacadeTime({ hour, minutes }, 'fr'), french);
        assert.equal(formatWrappedFacadeTime({ hour, minutes }, 'fr-CA'), french);
        assert.equal(formatWrappedFacadeTime({ hour, minutes }, 'en'), english);
    }
    assert.equal(wrappedFacadeNamedHour({ hour: 0, minutes: 0 }), 'midnight');
    assert.equal(wrappedFacadeNamedHour({ hour: 12, minutes: 0 }), 'noon');
    for (const time of [{ hour: 0, minutes: 30 }, { hour: 12, minutes: 5 }, { hour: 1, minutes: 0 }, { hour: 23, minutes: 0 }]) assert.equal(wrappedFacadeNamedHour(time), null);
});

test('moment de la journée et sa part de l’année', () => {
    assert.deepEqual([0, 5, 6, 11, 12, 17, 18, 23].map(wrappedFacadePeriod), ['night', 'night', 'morning', 'morning', 'afternoon', 'afternoon', 'evening', 'evening']);
    const minutes = wrappedFacadeClock(clock(EVENING));
    // 18 h à 23 h : 104 des 154 parts de l'horloge d'essai.
    assert.equal(wrappedFacadePeriodShare(minutes, 'evening'), 68);
    assert.equal(wrappedFacadePeriodShare(minutes, 'afternoon'), 21);
    // Trop mince pour une phrase, ou pas d'horloge.
    assert.equal(wrappedFacadePeriodShare(minutes, 'night'), null);
    assert.equal(wrappedFacadePeriodShare(null, 'evening'), null);
    assert.deepEqual(wrappedFacadeTopHours(minutes), [21, 20, 19]);
    assert.deepEqual(wrappedFacadeTopHours(wrappedFacadeClock(clock([0, 5, 5]))), [1, 2]);
    assert.deepEqual(wrappedFacadeTopHours(null), []);
});

test('ampoules : l’éclat suit l’heure, l’heure préférée à plein', () => {
    const levels = wrappedFacadeLevels(wrappedFacadeClock(clock(EVENING)), 21);
    assert.equal(levels.length, 24);
    assert.equal(levels[21], 1);
    // Heure jamais regardée : éteinte. Heure à peine regardée : encore visible.
    assert.equal(levels[3], 0);
    assert.ok(levels[1] > 0.14 && levels[1] < 0.25, String(levels[1]));
    assert.ok(levels[20] > levels[19] && levels[19] > levels[18] && levels[22] > levels[23]);
    assert.ok(levels.every(level => level >= 0 && level <= 1));
    // L'API et l'horloge ne s'accordent pas : l'heure de l'enseigne brille quand même à plein.
    assert.equal(wrappedFacadeLevels(wrappedFacadeClock(clock(EVENING)), 3)[3], 1);
    // Sans horloge, la rangée est un décor uniforme, l'heure préférée au-dessus.
    const idle = wrappedFacadeLevels(null, 9);
    assert.equal(idle[9], 1);
    assert.equal(new Set(idle.filter((_, hour) => hour !== 9)).size, 1);
    assert.ok(idle[0] > 0 && idle[0] < 0.5);
    assert.equal(new Set(wrappedFacadeLevels(null, null)).size, 1);
});

test('enseigne : les lettres tiennent toujours dans le caisson', () => {
    const aspect = 3.857;
    const texts: [string, string][] = [
        ['Séance de', `21${NBSP}h`], ['Séance de', `22${NBSP}h${NBSP}30`], ['Séance de', 'minuit'], ['Séance de', 'midi'], ['Séance de', `1${NBSP}h`],
        ['Showtime', `9${NBSP}PM`], ['Showtime', `10:30${NBSP}PM`], ['Showtime', 'midnight'], ['Showtime', 'noon'], ['Showtime', `12:30${NBSP}AM`],
        ['Jour record', '30 septembre'], ['Record day', 'September 30'], ['Ton année', '2026'], ['', '2026'],
        ['Une ligne du haut bien trop longue pour le caisson', 'WWWWWWWWWWWWWWWWWWWWWWWW'], ['Anticonstitutionnellement', `21${NBSP}h`],
    ];
    for (const [small, large] of texts) {
        const sign = wrappedFacadeSign(small, large, aspect, 'fr');
        const main = sign.main;
        assert.ok(main, large);
        for (const line of [...sign.side, main]) {
            // La largeur annoncée est bien celle des plaques : corps × somme des chasses.
            assert.ok(Math.abs(line.width - wrappedFacadeLineEms(line.tiles) * line.font * line.height) < 1e-9);
            assert.ok(line.height > 0 && line.width > 0);
        }
        const sideWidth = Math.max(0, ...sign.side.map(line => line.width));
        const sideHeight = sign.side.reduce((sum, line) => sum + line.height, 0) + Math.max(0, sign.side.length - 1) * sign.gap;
        // En rangée : les petits mots, l'écart et le titre côte à côte ; en pile : la plus large des deux lignes.
        const width = sign.layout === 'row' ? sideWidth + sign.gutter + main.width : Math.max(sideWidth, main.width);
        const height = sign.layout === 'row' ? Math.max(sideHeight, main.height) : sideHeight + (sign.side.length ? sign.gap : 0) + main.height;
        assert.ok(width <= aspect - 0.24 + 1e-9, `${large} : largeur ${width}`);
        assert.ok(height <= 0.82 + 1e-9, `${large} : hauteur ${height}`);
        // Le titre domine toujours les petits mots, tant qu'il n'est pas démesuré.
        if (large.length <= 12) assert.ok(sign.side.every(line => main.height > line.height * 1.5), large);
    }
});

test('enseigne : la mise en place qui grandit le plus le titre', () => {
    const aspect = 3.857;
    // Une heure courte : les petits mots passent à gauche, le titre prend presque toute la hauteur du caisson.
    const short = wrappedFacadeSign('Séance de', `21${NBSP}h`, aspect, 'fr');
    assert.equal(short.layout, 'row');
    assert.deepEqual(short.side.map(line => line.tiles.map(tile => tile.char).join('')), ['SÉANCE', 'DE']);
    assert.ok(short.main && short.main.height > 0.7, String(short.main?.height));
    assert.ok(Math.abs((wrappedFacadeSign('Séance de', `1${NBSP}h`, aspect, 'fr').main?.height ?? 0) - 0.82) < 1e-9);
    // Une heure longue : en pile, elle garde toute la largeur.
    for (const [small, large, language] of [['Séance de', `22${NBSP}h${NBSP}30`, 'fr'], ['Showtime', `10:30${NBSP}PM`, 'en'], ['Showtime', 'midnight', 'en'], ['Jour record', '30 septembre', 'fr']] as const) {
        const sign = wrappedFacadeSign(small, large, aspect, language);
        assert.equal(sign.layout, 'stack', large);
        assert.equal(sign.side.length, 1);
        assert.ok(sign.main && sign.main.height <= 0.58);
    }
    assert.equal(wrappedFacadeSign('Séance de', `22${NBSP}h${NBSP}30`, aspect, 'fr').main?.height, 0.58);
    // Sans petit texte, le titre est seul. Sans titre, rien à allumer.
    const alone = wrappedFacadeSign('', '2026', aspect, 'fr');
    assert.deepEqual([alone.layout, alone.side.length], ['stack', 0]);
    assert.ok(Math.abs((alone.main?.height ?? 0) - 0.82) < 1e-9);
    assert.deepEqual([wrappedFacadeSign('Séance de', ' ', aspect, 'fr').main, wrappedFacadeSign('', '', aspect, 'fr').count], [null, 0]);
});

test('enseigne : capitales, plaques et ordre d’allumage', () => {
    const sign = wrappedFacadeSign('Séance de', `22${NBSP}h${NBSP}30`, 3.857, 'fr');
    assert.equal(sign.side[0].tiles.map(tile => tile.char).join(''), 'SÉANCE DE');
    assert.equal(sign.main?.tiles.map(tile => tile.char).join(''), '22 H 30');
    assert.deepEqual(sign.main?.tiles.map(tile => tile.space), [false, false, true, false, true, false, false]);
    // Les espaces n'ont pas de plaque ; les autres s'allument dans l'ordre de lecture, les petits mots d'abord.
    const tiles = [...sign.side.flatMap(line => line.tiles), ...(sign.main?.tiles ?? [])];
    assert.equal(sign.count, 13);
    assert.deepEqual(tiles.filter(tile => !tile.space).map(tile => tile.order), Array.from({ length: 13 }, (_, index) => index));
    assert.ok(tiles.filter(tile => tile.space).every(tile => tile.order === -1));
    // En rangée aussi : « SÉANCE », « DE », puis l'heure.
    const row = wrappedFacadeSign('Séance de', `21${NBSP}h`, 3.857, 'fr');
    assert.deepEqual([...row.side.flatMap(line => line.tiles), ...(row.main?.tiles ?? [])].filter(tile => !tile.space).map(tile => tile.order), Array.from({ length: 11 }, (_, index) => index));
    // Un accent prend de la place au-dessus de la capitale : le corps de la lettre baisse.
    assert.ok(sign.main && sign.side[0].font < sign.main.font);
    // Chaque plaque a la largeur de sa lettre : le I est étroit, le M et le W sont larges, les chiffres sont tous pareils.
    const width = wrappedFacadeTileWidth;
    assert.ok(width('I') < width(':') + 0.2 && width('I') < width('1') && width('1') === width('8') && width('E') < width('H') && width('H') < width('M') && width('M') < width('W'));
    assert.equal(width('É'), width('E'));
    assert.ok(width(' ') < width('I') && width('\u00a0') === width(' '));
    assert.ok(width('?') > 0 && WRAPPED_FACADE_TILE_GAP > 0);
    assert.deepEqual(wrappedFacadeSign('', 'midi', 3.857, 'fr').main?.tiles.map(tile => tile.width), ['M', 'I', 'D', 'I'].map(width));
});

test('feuille de style : l’écart entre les plaques est celui du calcul', () => {
    const css = read('../src/components/wrapped/wrappedFacade.css');
    assert.match(css, new RegExp(`\\.wrapped-facade-line\\s*\\{[^}]*gap:\\s*${String(WRAPPED_FACADE_TILE_GAP).replace('.', '\\.')}em`));
});

test('cadrage : le rendu couvre la page et garde son sujet', () => {
    const wide = { size: [2400, 1400], anchor: [0.75, 0.399] } as const;
    // L'écran de l'utilisateur a presque le format du rendu : il le montre en entier.
    const pc = wrappedFacadeFit([2000, 1166], wide);
    assert.ok(Math.abs(pc.scale - 2000 / 2400) < 1e-9);
    assert.equal(pc.x, 0);
    assert.ok(pc.y <= 0 && pc.y > -1);
    for (const box of [[1366, 768], [1024, 768], [2560, 1080], [3440, 1440], [844, 390]] as const) {
        const fit = wrappedFacadeFit(box, wide);
        // Aucun bord de la page ne reste à nu.
        assert.ok(fit.x <= 1e-9 && fit.y <= 1e-9, String(box));
        assert.ok(fit.x + 2400 * fit.scale >= box[0] - 1e-6 && fit.y + 1400 * fit.scale >= box[1] - 1e-6, String(box));
    }
    // Écran plus carré : le rendu est rogné sur les côtés et garde son point d'ancrage en place.
    const square = wrappedFacadeFit([1280, 1024], wide);
    assert.ok(Math.abs(square.x - 0.75 * (1280 - 2400 * square.scale)) < 1e-6);
    // Avec le sujet : l'enseigne verticale, à droite, ne sort plus de l'écran.
    const focus = [540, 131, 2280, 1214] as const;
    const kept = wrappedFacadeFit([1280, 1024], wide, focus);
    assert.ok(kept.x + 2280 * kept.scale <= 1280 + 1e-6);
    assert.ok(kept.x + 540 * kept.scale >= -1e-6);
    // Sujet plus large que l'écran : il est centré.
    const narrow = wrappedFacadeFit([700, 1000], wide, focus);
    assert.ok(Math.abs((narrow.x + (540 + 2280) / 2 * narrow.scale) - 350) < 1e-6);
    assert.ok(Object.is(wrappedFacadeFit([2400, 1400], wide).x, 0));
});

test('rendus livrés : JSON au contrat, images présentes, cadres dans l’image', () => {
    for (const [stem, images] of [['facade', ['facade', 'facade-md']], ['facade-sm', ['facade-sm']]] as const) {
        const meta: unknown = JSON.parse(read(`../src/assets/wrapped/facade/${stem}.json`));
        assert.ok(wrappedFacadeMetaValid(meta), stem);
        const [width, height] = meta.size;
        for (const quad of [meta.sign, meta.blade, ...meta.showcases]) {
            for (const [x, y] of quad) assert.ok(x >= 0 && x <= width && y >= 0 && y <= height, stem);
            // Haut gauche, haut droit, bas droit, bas gauche.
            assert.ok(quad[0][0] < quad[1][0] && quad[3][0] < quad[2][0] && quad[0][1] < quad[3][1] && quad[1][1] < quad[2][1], stem);
        }
        // Les 24 heures vont de gauche à droite, sous le caisson.
        assert.ok(meta.hours.every((bulb, hour) => hour === 0 || bulb[0] > meta.hours[hour - 1][0]), stem);
        assert.ok(meta.hours.every(bulb => bulb[1] > Math.min(meta.sign[2][1], meta.sign[3][1]) && bulb[2] > 0), stem);
        // Le chenillard : de petites ampoules dans l'image, plus petites que celles des heures.
        assert.ok(meta.bulbs && meta.bulbs.length >= 24 && meta.bulbs.every(bulb => bulb[0] >= 0 && bulb[0] <= width && bulb[1] >= 0 && bulb[1] <= height && bulb[2] > 0 && bulb[2] < meta.hours[0][2]), stem);
        // Le caisson à plat a bien le rapport annoncé, à la perspective près.
        const flat = wrappedFacadeQuadSize(meta.sign);
        assert.ok(Math.abs(flat.width / flat.height / meta.signAspect - 1) < 0.08, `${stem} : ${flat.width / flat.height}`);
        // Le sujet tient dans l'image.
        const focus = wrappedFacadeFocus(meta);
        assert.ok(focus[0] >= 0 && focus[1] >= 0 && focus[2] <= width && focus[3] <= height && focus[0] < focus[2] && focus[1] < focus[3], stem);
        // La matrice pose bien les coins d'un élément sur ceux du caisson.
        const matrix = wrappedRoomMatrix(flat.width, flat.height, meta.sign);
        for (const [corner, [x, y]] of [[meta.sign[0], [0, 0]], [meta.sign[1], [flat.width, 0]], [meta.sign[2], [flat.width, flat.height]], [meta.sign[3], [0, flat.height]]] as const) {
            const [px, py] = applyWrappedRoomMatrix(matrix, x, y);
            assert.ok(Math.abs(px - corner[0]) < 1e-6 && Math.abs(py - corner[1]) < 1e-6, stem);
        }
        for (const image of images) for (const layer of ['base', 'glow', 'lights']) assert.ok(existsSync(new URL(`../src/assets/wrapped/facade/${image}-${layer}.webp`, import.meta.url)), `${image}-${layer}.webp`);
    }
});

test('contrat du JSON : un rendu incomplet est refusé', () => {
    const meta = JSON.parse(read('../src/assets/wrapped/facade/facade.json')) as WrappedFacadeMeta;
    for (const broken of [null, undefined, 'facade', {}, { ...meta, sign: meta.sign.slice(0, 3) }, { ...meta, hours: meta.hours.slice(0, 23) }, { ...meta, signAspect: 0 }, { ...meta, size: [2400] }, { ...meta, showcases: [meta.showcases[0]] }, { ...meta, blade: [[0, 0], [1, 0], [1, Number.NaN], [0, 1]] }, { ...meta, bulbs: [[10, 10]] }, { ...meta, bulbs: 'toutes' }]) {
        assert.equal(wrappedFacadeMetaValid(broken), false);
    }
    // Le chenillard est facultatif.
    assert.ok(wrappedFacadeMetaValid({ ...meta, bulbs: undefined }));
});

test('entrée : tout est posé en moins de cinq secondes', () => {
    for (const count of [1, 4, 11, 15, 24, 40]) {
        const plan = wrappedFacadePlan(count, 0.6);
        assert.ok(plan.step >= 0.03 && plan.step <= 0.08, String(plan.step));
        // Dans l'ordre : les lettres, la marquise, les heures, l'heure préférée, le ticket.
        assert.ok(plan.letters + (count - 1) * plan.step < plan.lights && plan.lights < plan.hours && plan.hours + 23 * plan.hourStep < plan.peak && plan.peak < plan.ticket);
        // Le ticket met moins d'une seconde à se poser.
        assert.ok(plan.ticket + 0.9 < 5, `${count} : ${plan.ticket}`);
    }
    assert.equal(wrappedFacadePlan(11).letters, 0.4);
    assert.ok(wrappedFacadePlan(40).step < wrappedFacadePlan(11).step);
});

test('ticket : jour record lisible, numéro et jour de la semaine', () => {
    assert.deepEqual(wrappedFacadeRecord({ recordDay: { date: '2026-12-30', minutes: 420 } }), { date: '2026-12-30', minutes: 420 });
    for (const recordDay of [null, undefined, { date: '', minutes: 420 }, { date: 'hier', minutes: 420 }, { date: '2026-12-30', minutes: 0 }, { date: '2026-12-30', minutes: Number.NaN }]) {
        assert.equal(wrappedFacadeRecord({ recordDay }), null);
    }
    assert.equal(wrappedFacadeTicketNumber('2026-12-30'), '1230');
    assert.equal(wrappedFacadeTicketNumber('2026-03-04'), '0304');
    assert.equal(wrappedFacadeTicketNumber('hier'), '');
    assert.equal(wrappedFacadeWeekday('2026-12-30', 'fr'), 'mercredi');
    assert.equal(wrappedFacadeWeekday('2026-12-30', 'en'), 'Wednesday');
    assert.equal(wrappedFacadeWeekday('hier', 'fr'), '');
});

test('ticket : il se pose du côté où il cache le moins une vitrine', () => {
    const meta = JSON.parse(read('../src/assets/wrapped/facade/facade.json')) as WrappedFacadeMeta;
    const side = (width: number, height: number) => wrappedFacadeTicketSide(width, meta, wrappedFacadeFit([width, height], meta, wrappedFacadeFocus(meta)));
    // Grand écran, portable : la rue, à gauche de la façade.
    for (const [width, height] of [[2000, 1166], [1366, 768], [1280, 800]] as const) assert.equal(side(width, height).side, 'left', `${width} × ${height}`);
    // Paysage presque carré : la rue est rognée, il reste le mur de l'aile droite.
    assert.equal(side(1024, 768).side, 'right');
    // La place mesurée va du bord de l'écran à la vitrine.
    const pc = side(2000, 1166);
    assert.ok(Math.abs(pc.room - Math.min(...meta.showcases[0].map(point => point[0])) * 2000 / 2400) < 1, String(pc.room));
    // Décor nu : pas de vitrine à éviter.
    assert.deepEqual(wrappedFacadeTicketSide(1280, wrappedFacadeBareMeta(false), { scale: 0.5, x: 0, y: 0 }), { side: 'left', room: 1280 });
});

test('texte : à gauche de la marquise, au-dessus d’elle, ou serré quand l’écran est bas', () => {
    const wide = JSON.parse(read('../src/assets/wrapped/facade/facade.json')) as WrappedFacadeMeta;
    const tall = JSON.parse(read('../src/assets/wrapped/facade/facade-sm.json')) as WrappedFacadeMeta;
    const place = (width: number, height: number, meta = wide) => wrappedFacadeCopy([width, height], meta, wrappedFacadeFit([width, height], meta, wrappedFacadeFocus(meta)), meta === tall);
    // Grands écrans et portables : une colonne à gauche, sur la rue.
    for (const [width, height] of [[2000, 1166], [2560, 1080], [1366, 768]] as const) assert.equal(place(width, height).layout, 'side', `${width} × ${height}`);
    // Paysage presque carré : la rue est rognée, le texte passe au-dessus de la marquise.
    for (const [width, height] of [[1280, 800], [1024, 768]] as const) assert.equal(place(width, height).layout, 'top', `${width} × ${height}`);
    // Téléphone couché : pas de hauteur au-dessus de la marquise, une colonne serrée.
    for (const [width, height] of [[844, 390], [915, 412]] as const) assert.equal(place(width, height).layout, 'narrow', `${width} × ${height}`);
    assert.equal(place(390, 844, tall).layout, 'stack');
    // La colonne s'arrête avant le cadre de la marquise.
    const pc = place(2000, 1166);
    assert.ok(pc.room > 300 && pc.room < wide.sign[0][0] * 2000 / 2400, String(pc.room));
});
