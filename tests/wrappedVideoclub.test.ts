import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import i18next from 'i18next';
import type { WrappedData, WrappedTopContent } from '../src/services/wrappedService';
import { createWrappedTestData } from '../src/data/wrappedTestData.ts';
import { wrappedMediaKey } from '../src/utils/wrappedPresentation.ts';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import { wrappedGenreKey } from '../src/utils/wrappedStory.ts';
import {
    WRAPPED_SHELF_COVERS_MAX, WRAPPED_SHELF_FALLBACK, WRAPPED_SHELF_LIT_GAP, WRAPPED_SHELVES_MAX, WRAPPED_VIDEOCLUB_ASIDE, WRAPPED_VIDEOCLUB_ASIDE_SHARE,
    wrappedRubber, wrappedShelfCues, wrappedShelfDrag, wrappedShelfGenres, wrappedShelfPool, wrappedShelfPreload, wrappedShelfTour,
    wrappedShelfTourDuration, wrappedSignSize, wrappedVideoclubLayout, wrappedVideoclubMetaValid, wrappedVideoclubMetrics,
    type WrappedShelfGenre,
} from '../src/utils/wrappedVideoclub.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const i18n = i18next.createInstance();
await i18n.init({ lng: 'fr', resources: { fr: { translation: JSON.parse(read('../src/i18n/locales/fr.json')) } } });

let id = 1;
const title = (name: string, genres: string[], minutes = 100, extra: Partial<WrappedTopContent> = {}): WrappedTopContent => ({
    rank: 1, title: name, type: 'movie', minutes, hours: Math.round(minutes / 60), tmdbId: id++, poster_path: `/${name}.jpg`, genres, ...extra,
});
const data = (genres: [string, number][], topContent: WrappedTopContent[], story: WrappedData['story'] = null) => ({
    topContent,
    topGenres: genres.map(([name, minutes]) => ({ name, minutes, percent: Math.round(minutes / 10) })),
    story,
}) as unknown as WrappedData;
const shelf = (name: string, minutes: number, candidates: WrappedTopContent[] = []): WrappedShelfGenre => ({ name, minutes, percent: 0, candidates });
const PHONE = { width: 390, height: 496 };

test('noms de genres : les doubles français de TMDB sont reconnus, donc traduits', () => {
    assert.equal(wrappedGenreKey('Action & Aventure'), 'actionAdventure');
    assert.equal(wrappedGenreKey('Guerre & Politique'), 'warPolitics');
    assert.equal(wrappedGenreKey('Science-Fiction & Fantastique'), 'scifiFantasy');
    assert.equal(wrappedGenreKey('Comédie'), 'comedy');
});

test('titres connus : le top d’abord, puis les autres du plus regardé au moins regardé, sans doublon', () => {
    const dune = title('Dune', ['Science-Fiction']), bear = title('The Bear', ['Drame'], 900);
    const live = title('France 2', [], 50, { type: 'live-tv' }), blank = title('  ', ['Drame']);
    const small = title('Petit', ['Drame'], 30), big = title('Grand', ['Drame'], 400);
    const pool = wrappedShelfPool(data([], [dune, bear, live, blank], {
        race: { items: [{ ...dune }, small], months: [] },
        eras: [{ fromMonth: 1, toMonth: 4, kind: 'genre', label: 'Drame', share: 50, coverage: 100, title: big }],
        formatWinners: [{ ...bear, rank: 1 }],
    }));
    assert.deepEqual(pool.map(item => item.title), ['Dune', 'The Bear', 'Grand', 'Petit']);
});

test('rayons : les genres regardés seulement, du plus long au plus court, cinq au plus, sans doublon', () => {
    const shelves = wrappedShelfGenres(data([
        ['Drame', 300], ['Action', 900], ['Vide', 0], ['Drama', 200], ['Comédie', 500], ['Horreur', 100], ['Romance', 80], ['Western', 60], ['  ', 400],
    ], []));
    assert.deepEqual(shelves.map(item => item.name), ['Action', 'Comédie', 'Drame', 'Horreur', 'Romance']);
    assert.equal(shelves.length, WRAPPED_SHELVES_MAX);
    assert.deepEqual(wrappedShelfGenres({ topContent: [] } as unknown as WrappedData), []);
});

test('rayons : les titres du genre exact d’abord, puis ceux d’un genre double qui le contient', () => {
    const series = title('Série', ['Action & Aventure', 'Drame']), film = title('Film', ['Action']), other = title('Autre', ['Comédie']);
    const [action, adventure, comedy] = wrappedShelfGenres(data([['Action', 500], ['Action & Aventure', 400], ['Comédie', 100]], [series, film, other]));
    assert.deepEqual(action.candidates.map(item => item.title), ['Film', 'Série']);
    assert.deepEqual(adventure.candidates.map(item => item.title), ['Série', 'Film']);
    assert.deepEqual(comedy.candidates.map(item => item.title), ['Autre']);
});

test('mise en place : cinq rayons tiennent sur un téléphone, du plus long au plus court', () => {
    const genres = [shelf('A', 340), shelf('B', 220), shelf('C', 160), shelf('D', 120), shelf('E', 90)];
    const layout = wrappedVideoclubLayout(PHONE, genres);
    assert.ok(layout.height <= PHONE.height, `${layout.height} > ${PHONE.height}`);
    assert.ok(layout.cover >= 40 && layout.cover <= 140);
    assert.equal(layout.inset, 24);
    assert.equal(layout.visible, 390 - 48);
    // Le plus long dépasse l'écran : on le longe en glissant.
    assert.ok(Math.abs(layout.rows[0].length - layout.visible * 1.6) <= layout.scale * WRAPPED_SHELF_FALLBACK.pitch / 2 + 0.01);
    assert.ok(layout.range > 0);
    for (let index = 1; index < layout.rows.length; index++) assert.ok(layout.rows[index].length <= layout.rows[index - 1].length + 1e-9);
    // Longueurs proportionnelles au temps, à une cassette près.
    const pitch = layout.scale * WRAPPED_SHELF_FALLBACK.pitch;
    assert.ok(Math.abs(layout.rows[1].length - layout.rows[0].length * 220 / 340) <= pitch);
    // Jamais de trou : chaque rayon porte des jaquettes ou des cassettes jusqu'à son bout.
    const ends = (WRAPPED_SHELF_FALLBACK.ends[0] + WRAPPED_SHELF_FALLBACK.ends[1]) * layout.scale;
    for (const row of layout.rows) {
        assert.ok(Math.abs(row.length - (ends + row.covers.length * (layout.coverWidth + layout.coverGap) + row.spines * pitch)) < 1e-6);
        assert.ok(row.covers.length + row.spines > 0);
    }
});

test('mise en place : deux rayons ont de plus grandes jaquettes, plafonnées', () => {
    const five = wrappedVideoclubLayout(PHONE, [shelf('A', 5), shelf('B', 4), shelf('C', 3), shelf('D', 2), shelf('E', 1)]);
    const two = wrappedVideoclubLayout(PHONE, [shelf('A', 5), shelf('B', 4)]);
    assert.ok(two.cover > five.cover);
    assert.ok(two.cover <= 140);
    assert.ok(two.height <= PHONE.height);
});

test('mise en place : écran trop bas, les genres les moins regardés cèdent leur rayon, deux restent', () => {
    const named = ['A', 'B', 'C', 'D', 'E'].map((name, index) => shelf(name, 5 - index, [title(`Titre ${name}`, [name])]));
    const low = wrappedVideoclubLayout({ width: 390, height: 230 }, named);
    assert.equal(low.rows.length, 3);
    assert.ok(low.height <= 230, `${low.height} > 230`);
    assert.ok(low.cover >= 40);
    // Ce sont les rayons du haut qui restent, chacun avec ses titres.
    assert.deepEqual(low.rows.map(row => row.covers[0]?.title), ['Titre A', 'Titre B', 'Titre C']);
    // Même deux rayons ne tiennent pas : la plus petite jaquette, et la pile dit qu'elle déborde.
    const tight = wrappedVideoclubLayout({ width: 390, height: 100 }, named);
    assert.equal(tight.rows.length, 2);
    assert.equal(tight.cover, 40);
    assert.ok(tight.height > 100);
});

test('mise en place : avec les vrais rendus, les rayons tiennent sur un vrai téléphone, première enseigne comprise', () => {
    const meta = JSON.parse(read('../src/assets/wrapped/videoclub/videoclub.json'));
    assert.ok(wrappedVideoclubMetaValid(meta));
    const metrics = wrappedVideoclubMetrics(meta);
    // L'ombre de la planche n'est plus comptée sous chaque rayon : elle tombe dans l'écart suivant.
    assert.ok(metrics.shadow > 0 && metrics.below + metrics.shadow === meta.shelf.size[1] - meta.shelf.stand);
    const genres = [shelf('A', 340), shelf('B', 220), shelf('C', 160), shelf('D', 120), shelf('E', 90)];
    // iPhone SE, iPhone en anglais (titre sur plus de lignes), iPhone, grand téléphone.
    for (const height of [285, 305, 340, 496]) {
        const layout = wrappedVideoclubLayout({ width: 390, height }, genres, metrics);
        assert.ok(layout.height <= height, `${height} : ${layout.height}`);
        assert.ok(layout.rows.length >= 2 && layout.cover >= 40, `${height} : ${layout.rows.length} rayons, ${layout.cover}`);
        // L'écart entre deux rayons laisse passer l'ombre de la planche du dessus, la dernière a sa place sous la pile.
        assert.ok(layout.rowGap >= layout.shadow - 1e-9);
        assert.ok(Math.abs(layout.shadow - metrics.shadow * layout.scale) < 1e-9);
    }
    assert.equal(wrappedVideoclubLayout({ width: 390, height: 496 }, genres, metrics).rows.length, 5);
    assert.ok(wrappedVideoclubLayout({ width: 390, height: 285 }, genres, metrics).rows.length < 5);
});

test('mise en place : alignée sur la colonne du texte, et sans glisser quand tout tient', () => {
    const desktop = wrappedVideoclubLayout({ width: 1440, height: 600 }, [shelf('A', 5), shelf('B', 2)]);
    assert.equal(desktop.inset, (1440 - 576) / 2 + 24);
    assert.ok(desktop.rows[0].length <= 1100 + desktop.scale * WRAPPED_SHELF_FALLBACK.pitch / 2 + 1e-6);
    const wide = wrappedVideoclubLayout({ width: 2600, height: 600 }, [shelf('A', 5), shelf('B', 2)]);
    assert.equal(wide.range, 0);
});

test('écran large : le titre à gauche, les rayons après lui, tous à l’écran', () => {
    const genres = [shelf('A', 450), shelf('B', 420), shelf('C', 300), shelf('D', 230), shelf('E', 190)];
    for (const [width, height] of [[2000, 985], [1366, 620], [1024, 620], [1280, 300]]) {
        const layout = wrappedVideoclubLayout({ width, height }, genres, WRAPPED_SHELF_FALLBACK, true);
        // Les rayons commencent après la part du titre, et s'arrêtent avant le bord droit : rien ne glisse sous le titre.
        assert.equal(layout.inset, Math.round(width * WRAPPED_VIDEOCLUB_ASIDE_SHARE), `${width}`);
        assert.equal(layout.visible, width - layout.inset - 24);
        assert.equal(layout.range, 0, `${width} : rien à longer`);
        for (const row of layout.rows) assert.ok(row.length <= layout.visible + 1e-6, `${width} : ${row.length} > ${layout.visible}`);
        // Le plus long rayon tient la largeur, à une cassette près.
        assert.ok(layout.rows[0].length > layout.visible - layout.scale * WRAPPED_SHELF_FALLBACK.pitch - 1e-6, `${width} : ${layout.rows[0].length}`);
        assert.ok(layout.rows.every((row, index) => index === 0 || row.length <= layout.rows[index - 1].length + 0.01));
        assert.ok(layout.height <= height + 1e-6 || layout.rows.length === 2);
    }
    // À hauteur égale, la même pile : seul le départ des rayons change. Sans le titre au-dessus, la page leur donne plus de hauteur.
    const above = wrappedVideoclubLayout({ width: 2000, height: 780 }, genres), beside = wrappedVideoclubLayout({ width: 2000, height: 985 }, genres, WRAPPED_SHELF_FALLBACK, true);
    assert.ok(beside.cover > above.cover * 1.2, `${above.cover} → ${beside.cover}`);
    // Le composant et la feuille lisent le même état ; la feuille ne refait pas le calcul avec une requête à elle.
    const component = read('../src/components/wrapped/WrappedVideoclub.tsx');
    const css = read('../src/components/wrapped/wrappedVideoclub.css');
    assert.match(WRAPPED_VIDEOCLUB_ASIDE, /min-width: 1024px/);
    assert.match(component, /window\.matchMedia\(WRAPPED_VIDEOCLUB_ASIDE\)/);
    assert.match(component, /data-aside=\{aside \|\| undefined\}/);
    assert.match(component, /wrappedVideoclubLayout\(box, genres, metrics, aside\)/);
    assert.match(css, /\.wrapped-vc\[data-aside\] \.wrapped-vc-copy \{[^}]*position: absolute;[^}]*pointer-events: none;/);
    assert.match(css, /\.wrapped-vc\[data-aside\] \.wrapped-vc-hint \{ display: none; \}/);
    // Hors de cet état, la feuille ne change rien : le téléphone garde le titre au-dessus des rayons.
    assert.ok(!/@media[^{]*min-aspect-ratio/.test(css));
});

test('jaquettes : un rayon sans titre se remplit de cassettes, un titre va de préférence à un seul rayon', () => {
    const shared = title('Partagé', ['Action', 'Drame'], 900), action = title('Action seule', ['Action'], 500), drama = title('Drame seul', ['Drame'], 300);
    const genres = [shelf('Action', 500, [shared, action]), shelf('Drame', 400, [shared, drama]), shelf('Vide', 300, [])];
    const layout = wrappedVideoclubLayout(PHONE, genres);
    assert.deepEqual(layout.rows[0].covers.map(item => item.title), ['Partagé', 'Action seule']);
    // Le titre déjà posé passe après : il ne revient que s'il reste de la place.
    assert.equal(layout.rows[1].covers[0].title, layout.rows[1].covers.length > 1 ? 'Partagé' : 'Drame seul');
    assert.ok(layout.rows[1].covers.some(item => item.title === 'Drame seul'));
    assert.deepEqual(layout.rows[2].covers, []);
    assert.ok(layout.rows[2].spines >= 3);
    assert.ok(layout.rows.every(row => row.covers.length <= WRAPPED_SHELF_COVERS_MAX));
    assert.notEqual(layout.rows[0].spineOffset, layout.rows[1].spineOffset);
    // Un seul candidat, déjà posé ailleurs : il revient plutôt que de laisser le rayon sans jaquette.
    const again = wrappedVideoclubLayout(PHONE, [shelf('Action', 500, [shared]), shelf('Drame', 400, [shared])]);
    assert.equal(again.rows[1].covers[0], shared);
});

test('préchargement : les jaquettes des rayons hors du top, sans doublon ni titre sans affiche, quinze au plus', () => {
    const top = title('Top', ['Action'], 900);
    const extras = Array.from({ length: 30 }, (_, index) => title(`Titre ${index}`, ['Action', 'Drame', 'Comédie', 'Thriller', 'Horreur'], 800 - index));
    const blank = title('Sans affiche', ['Drame'], 900, { poster_path: null });
    const two = wrappedShelfPreload(data([['Action', 500], ['Drame', 400]], [top], { race: { items: [blank, ...extras.slice(0, 20)] } } as never));
    // Action prend le top et les quatre premiers ; Drame, les suivants plutôt que de les répéter.
    // Le titre sans affiche garde sa place sur le rayon (jaquette muette), mais n'a rien à charger.
    assert.deepEqual(two.map(item => item.title), Array.from({ length: 8 }, (_, index) => `Titre ${index}`));
    const five = wrappedShelfPreload(data([['Action', 500], ['Drame', 400], ['Comédie', 300], ['Thriller', 200], ['Horreur', 100]], [top], { race: { items: extras } } as never));
    assert.equal(five.length, 15);
    assert.equal(new Set(five.map(wrappedMediaKey)).size, 15);
    assert.ok(!five.includes(top));
});

test('mise en place : la vraie démo tient, avec ses jaquettes', () => {
    const demo = createWrappedTestData(2026, 'fr', i18n.t);
    const genres = wrappedShelfGenres(demo);
    assert.equal(genres.length, 5);
    const layout = wrappedVideoclubLayout(PHONE, genres);
    assert.ok(layout.rows[0].covers.length >= 1);
    const keys = layout.rows.flatMap(row => row.covers.map(wrappedMediaKey));
    assert.ok(keys.length >= 4);
    assert.ok(layout.height <= PHONE.height);
});

test('enseignes : un long nom se réduit pour tenir, jamais sous 11 px', () => {
    assert.equal(wrappedSignSize('Drame', 15, 300), 15);
    const long = wrappedSignSize('Science-fiction et fantastique', 15, 300);
    assert.ok(long < 15 && long >= 11);
    assert.ok(long * 30 * 0.8 <= 300);
    assert.equal(wrappedSignSize('Science-fiction et fantastique', 15, 40), 11);
    assert.equal(wrappedSignSize('', 15, 300), 15);
});

test('ouverture : les rayons se déroulent l’un après l’autre, le plus long le plus longtemps', () => {
    const cues = wrappedShelfCues([600, 300, 150], 0.4);
    assert.deepEqual(cues.map(cue => Number(cue.at.toFixed(2))), [0.4, 0.52, 0.64]);
    assert.ok(cues[0].duration > cues[1].duration && cues[1].duration > cues[2].duration);
    // Une enseigne s'allume quand son rayon arrive presque au bout, jamais avant.
    for (const cue of cues) assert.ok(cue.lit > cue.at && cue.lit >= cue.at + cue.duration * 0.8 - 1e-9);
    assert.deepEqual(wrappedShelfCues([], 0), []);
});

test('ouverture : les enseignes s’allument de haut en bas, un tic après l’autre', () => {
    // Rayons très inégaux : les courts, déroulés vite, attendent l'enseigne du dessus.
    for (const lengths of [[600, 300, 150], [900, 120, 100, 80, 60], [500, 480, 200, 190, 40]]) {
        const cues = wrappedShelfCues(lengths, 0.75);
        for (let index = 1; index < cues.length; index++) {
            assert.ok(cues[index].lit - cues[index - 1].lit >= WRAPPED_SHELF_LIT_GAP - 1e-9, `${lengths} : enseigne ${index}`);
        }
    }
});

test('visite : un aller jusqu’au bout du plus long rayon, une pause, puis le retour au début', () => {
    const range = 300;
    const total = wrappedShelfTourDuration(range);
    const leg = (total - 0.5) / 2;
    assert.deepEqual(wrappedShelfTour(0, range), { x: 0, done: false });
    // Aller adouci jusqu'au bout du plus long rayon…
    let last = 0;
    for (let time = 0; time <= leg; time += 0.1) {
        const { x } = wrappedShelfTour(time, range);
        assert.ok(x <= last + 1e-9);
        last = x;
    }
    assert.deepEqual(wrappedShelfTour(leg + 0.25, range), { x: -range, done: false });
    // … puis retour, pour finir la page avec toutes les enseignes en vue.
    last = -range;
    for (let time = leg + 0.5; time < total; time += 0.1) {
        const { x } = wrappedShelfTour(time, range);
        assert.ok(x >= last - 1e-9);
        last = x;
    }
    assert.deepEqual(wrappedShelfTour(total, range), { x: 0, done: true });
    assert.deepEqual(wrappedShelfTour(total + 100, range), { x: 0, done: true });
    assert.deepEqual(wrappedShelfTour(5, 0), { x: 0, done: true });
    assert.equal(wrappedShelfTourDuration(0), 0);
});

test('visite : elle finit avant la page, même sur un grand écran et sur un temps tardif', () => {
    // Départ au pire (temps de la musique tardif), cinq rayons, puis la visite la plus longue.
    const cues = wrappedShelfCues([900, 700, 500, 300, 100], 1 + 0.45);
    const tour = Math.max(...cues.map(cue => cue.lit)) + 0.7;
    assert.ok(tour + wrappedShelfTourDuration(5000) <= 9.5, `${tour + wrappedShelfTourDuration(5000)} s`);
    // Sur un téléphone, la course tient en un peu plus de 200 px : aller et retour ne traînent pas.
    assert.ok(wrappedShelfTourDuration(205) < 5.3);
});

test('glisser : libre entre les bouts, de plus en plus dur au-delà', () => {
    assert.equal(wrappedShelfDrag(-120, 300, 390), -120);
    const past = wrappedShelfDrag(80, 300, 390);
    assert.ok(past > 0 && past < 80);
    assert.ok(wrappedShelfDrag(160, 300, 390) - past < past);
    const beyond = wrappedShelfDrag(-380, 300, 390);
    assert.ok(beyond < -300 && beyond > -380);
    assert.equal(wrappedRubber(0, 390), 0);
    assert.equal(wrappedShelfDrag(-50, 0, 390), -wrappedRubber(50, 390));
});

test('contrat des rendus : le JSON valide passe, un JSON bancal laisse la page en CSS', () => {
    const meta = { box: 240, shelf: { size: [400, 96], ends: [40, 40], stand: 18 }, spines: { size: [1280, 268], count: 40, base: 250 }, wall: { size: [768, 768] } };
    assert.ok(wrappedVideoclubMetaValid(meta));
    // Sans ombre annoncée : toute la planche sous la ligne des boîtes compte, comme avant.
    assert.deepEqual(wrappedVideoclubMetrics(meta as never), { box: 240, below: 78, shadow: 0, ends: [40, 40], pitch: 32, count: 40 });
    const shaded = { ...meta, shelf: { ...meta.shelf, shadow: 30 } };
    assert.ok(wrappedVideoclubMetaValid(shaded));
    assert.deepEqual(wrappedVideoclubMetrics(shaded as never), { box: 240, below: 48, shadow: 30, ends: [40, 40], pitch: 32, count: 40 });
    const broken = [
        null, {}, { ...meta, box: 0 },
        { ...meta, shelf: { ...meta.shelf, ends: [200, 200] } },
        { ...meta, shelf: { ...meta.shelf, stand: 96 } },
        { ...meta, shelf: { ...meta.shelf, shadow: -1 } },
        { ...meta, shelf: { ...meta.shelf, shadow: 2.5 } },
        { ...meta, shelf: { ...meta.shelf, shadow: 78 } },
        { ...meta, spines: { ...meta.spines, count: 30 } },
        { ...meta, spines: { ...meta.spines, base: 0 } },
        { ...meta, wall: { size: [768] } },
    ];
    for (const item of broken) assert.equal(wrappedVideoclubMetaValid(item), false, JSON.stringify(item));
});

test('récit : la page des genres est plein cadre et passe par le vidéoclub', () => {
    assert.ok(WRAPPED_STAGE_SCENES.has('genres'));
    const scenes = read('../src/components/wrapped/WrappedScenes.tsx');
    assert.match(scenes, /if \(scene === 'genres'\) return <WrappedVideoclub data=\{data\} onExplore=\{onExplore\} onNext=\{onNext\} onPrevious=\{onPrevious\} \/>;/);
    assert.ok(!scenes.includes('WrappedGenres'), 'l’ancien graphique ne doit plus être branché');
});

test('page : chaque texte lu existe en français et en anglais, chaque classe et chaque variable a son pendant', () => {
    const component = read('../src/components/wrapped/WrappedVideoclub.tsx');
    const css = read('../src/components/wrapped/wrappedVideoclub.css');
    const fr = JSON.parse(read('../src/i18n/locales/fr.json')).wrappedVideoclub;
    const en = JSON.parse(read('../src/i18n/locales/en.json')).wrappedVideoclub;
    assert.deepEqual(Object.keys(en).sort(), Object.keys(fr).sort());
    const keys = [...component.matchAll(/'wrappedVideoclub\.(\w+)'/g)].map(match => match[1]);
    assert.ok(keys.length >= 8, keys.join());
    for (const key of keys) assert.ok(key in fr || `${key}_one` in fr, key);
    // Les textes repris d'une autre page existent aussi dans les deux langues.
    const cinema = [JSON.parse(read('../src/i18n/locales/fr.json')).wrappedCinema, JSON.parse(read('../src/i18n/locales/en.json')).wrappedCinema];
    for (const [, key] of component.matchAll(/'wrappedCinema\.(\w+)'/g)) assert.ok(cinema.every(texts => key in texts), key);
    // Les classes posées par le composant ont leur style, et le CSS n'en garde pas de mortes.
    const used = new Set([...component.matchAll(/wrapped-vc-[a-z-]+/g)].map(match => match[0]));
    const styled = new Set([...css.matchAll(/\.(wrapped-vc-[a-z-]+)/g)].map(match => match[1]));
    assert.deepEqual([...used].sort(), [...styled].sort());
    // Chaque variable lue par le CSS est posée par le composant ou par le CSS lui-même.
    const set = new Set([...component.matchAll(/'(--vc-[a-z-]+)'/g), ...css.matchAll(/(--vc-[a-z-]+):/g)].map(match => match[1]));
    for (const [, name] of css.matchAll(/var\((--vc-[a-z-]+)\)/g)) assert.ok(set.has(name), name);
});
