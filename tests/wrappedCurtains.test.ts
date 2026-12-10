import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, statSync } from 'node:fs';
import {
    WRAPPED_CURTAINS_FADE_MS, WRAPPED_CURTAINS_FALLBACK, WRAPPED_CURTAINS_LONG_WORD, WRAPPED_CURTAINS_OPEN_MS, wrappedCurtainsLongestWord,
    wrappedCurtainsMetaValid, wrappedCurtainsNeighbour, wrappedCurtainsPlace, wrappedCurtainsReveal, wrappedCurtainsShift,
    type WrappedCurtainsBox, type WrappedCurtainsLayout, type WrappedCurtainsMeta,
} from '../src/utils/wrappedCurtains.ts';
import { WRAPPED_POSTER_DISSOLVE_AT, wrappedPosterDissolve } from '../src/utils/wrappedPosterGeometry.ts';

const ASSETS = '../src/assets/wrapped/curtains/';
const LAYOUTS: WrappedCurtainsLayout[] = ['lg', 'sm'];
const PARTS = ['stage', 'pelmet', 'closed', 'open', 'sprite', 'glory'];
const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const meta = (layout: WrappedCurtainsLayout) => JSON.parse(read(`${ASSETS}curtains-${layout}.json`)) as WrappedCurtainsMeta;

/** Taille d'un WebP, lue dans son en-tête (les trois variantes du format). */
function webpSize(path: string): [number, number] {
    const data = readFileSync(new URL(path, import.meta.url));
    assert.equal(data.toString('ascii', 0, 4), 'RIFF');
    assert.equal(data.toString('ascii', 8, 12), 'WEBP');
    const kind = data.toString('ascii', 12, 16);
    if (kind === 'VP8X') return [1 + data.readUIntLE(24, 3), 1 + data.readUIntLE(27, 3)];
    if (kind === 'VP8 ') return [data.readUInt16LE(26) & 0x3fff, data.readUInt16LE(28) & 0x3fff];
    if (kind === 'VP8L') { const bits = data.readUInt32LE(21); return [1 + (bits & 0x3fff), 1 + ((bits >>> 14) & 0x3fff)]; }
    throw new Error(`format WebP inconnu : ${kind}`);
}

const right = (box: WrappedCurtainsBox) => box[0] + box[2];
const bottom = (box: WrappedCurtainsBox) => box[1] + box[3];
const inside = (inner: WrappedCurtainsBox, outer: WrappedCurtainsBox) =>
    inner[0] >= outer[0] && inner[1] >= outer[1] && right(inner) <= right(outer) && bottom(inner) <= bottom(outer);

test('mesures : les deux JSON du rendu tiennent le contrat, et le secours les recopie', () => {
    for (const layout of LAYOUTS) {
        const value = meta(layout);
        assert.equal(wrappedCurtainsMetaValid(value), true, layout);
        assert.equal(value.layout, layout);
        assert.deepEqual(WRAPPED_CURTAINS_FALLBACK[layout], value, `secours ${layout} : à recopier depuis le JSON après un nouveau rendu`);
    }
});

test('mesures : un JSON abîmé est refusé', () => {
    const good = meta('lg');
    for (const broken of [
        null, 'lg', {}, { ...good, layout: 'xl' }, { ...good, size: [2800] }, { ...good, size: [0, 1650] }, { ...good, safe: [0, 0, 10] },
        { ...good, bays: good.bays.slice(0, 2) }, { ...good, bays: [...good.bays.slice(0, 2), [0, 0, -4, 10]] }, { ...good, frame: [0, 0, 0, 10] },
        { ...good, frameShift: Number.NaN }, { ...good, frames: 1 }, { ...good, frames: 2.5 }, { ...good, tone: 140 }, { ...good, tone: undefined },
        { ...good, fade: -1 }, { ...good, fade: 1400 }, { ...good, glory: 'x' }, { ...good, pelmet: [0, 0, 2800, Number.POSITIVE_INFINITY] },
    ]) assert.equal(wrappedCurtainsMetaValid(broken), false, JSON.stringify(broken));
});

test('scène : tout ce que la page pose tient dans la zone utile, et les rideaux couvrent leur travée', () => {
    for (const layout of LAYOUTS) {
        const value = meta(layout);
        const whole: WrappedCurtainsBox = [0, 0, value.size[0], value.size[1]];
        assert.ok(inside(value.safe, whole), `${layout} : zone utile dans l'image`);
        for (const box of [value.title, value.floor, ...value.bays]) assert.ok(inside(box, value.safe), `${layout} : ${box} dans la zone utile`);
        // De gauche à droite, sans se toucher : un pilier les sépare.
        assert.ok(right(value.bays[0]) < value.bays[1][0] && right(value.bays[1]) < value.bays[2][0], `${layout} : ordre des travées`);
        // Le titre est sur le lambrequin, au-dessus des travées ; la consigne sur le plancher, en dessous.
        assert.ok(bottom(value.title) <= value.bays[1][1] && value.floor[1] >= bottom(value.bays[1]), `${layout} : titre, travées, plancher`);
        assert.deepEqual(value.pelmet.slice(0, 3), [0, 0, value.size[0]], `${layout} : lambrequin sur toute la largeur`);
        assert.ok(bottom(value.pelmet) > bottom(value.title) && bottom(value.pelmet) <= value.bays[1][1] + 2, `${layout} : bord bas du lambrequin`);
        value.bays.forEach((bay, index) => {
            const drape = wrappedCurtainsShift(value.frame, value, index);
            assert.ok(inside(bay, drape), `${layout} : l'image du rideau ${index} couvre sa travée`);
            assert.ok(inside(drape, whole), `${layout} : le rideau ${index} reste dans l'image`);
        });
        // La lumière du gagnant part du même coin que le rideau et déborde sur le plancher.
        assert.deepEqual(value.glory.slice(0, 3), value.frame.slice(0, 3));
        assert.ok(value.glory[3] > value.frame[3] && bottom(value.glory) <= bottom(value.floor) + 40, `${layout} : gloire`);
        // Les côtés qui s'éteignent restent hors de la zone utile.
        assert.ok(value.fade <= value.safe[0] && value.size[0] - value.fade >= right(value.safe), `${layout} : fondu des côtés`);
    }
});

test('images : tailles conformes aux mesures, planche de 24 images, poids sous le plafond', () => {
    const ceiling = { lg: 1024 * 1024, sm: 400 * 1024 };
    for (const layout of LAYOUTS) {
        const value = meta(layout);
        const file = (part: string) => `${ASSETS}curtains-${layout}-${part}.webp`;
        assert.deepEqual(webpSize(file('stage')), value.size, `${layout} : cadre de scène`);
        assert.deepEqual(webpSize(file('pelmet')), [value.pelmet[2], value.pelmet[3]], `${layout} : lambrequin`);
        for (const part of ['closed', 'open']) assert.deepEqual(webpSize(file(part)), [value.frame[2], value.frame[3]], `${layout} : rideau ${part}`);
        // La planche est jouée avec `background-size: (images × 100 %) 100 %` : sa largeur doit être un multiple exact.
        const [width, height] = webpSize(file('sprite'));
        assert.equal(value.frames, 24);
        assert.equal(width % value.frames, 0, `${layout} : largeur de la planche`);
        const ratio = (width / value.frames / height) / (value.frame[2] / value.frame[3]);
        assert.ok(Math.abs(ratio - 1) < 0.005, `${layout} : proportions d'une image de la planche (${ratio})`);
        const [glowWidth, glowHeight] = webpSize(file('glory'));
        assert.ok(Math.abs(glowWidth / glowHeight / (value.glory[2] / value.glory[3]) - 1) < 0.01, `${layout} : proportions de la gloire`);
        const weight = PARTS.reduce((sum, part) => sum + statSync(new URL(file(part), import.meta.url)).size, 0);
        assert.ok(weight <= ceiling[layout], `${layout} : ${Math.round(weight / 1024)} Kio à charger`);
    }
});

test('vidéo de l’ouverture : H.264 sans piste son, à la taille du rideau, prête à lire en flux', () => {
    const ceiling = { lg: 700 * 1024, sm: 400 * 1024 };
    for (const layout of LAYOUTS) {
        const value = meta(layout);
        const data = readFileSync(new URL(`${ASSETS}curtains-${layout}-opening.mp4`, import.meta.url));
        assert.equal(data.toString('ascii', 4, 8), 'ftyp', `${layout} : MP4`);
        // L'entrée « avc1 » de la description des images (le même mot figure plus haut, parmi les marques du fichier).
        const avc = data.indexOf('avc1', data.indexOf('stsd', 0, 'ascii'), 'ascii');
        assert.ok(avc > 0, `${layout} : piste H.264`);
        assert.equal(data.indexOf('soun', 0, 'ascii'), -1, `${layout} : aucune piste son`);
        // `+faststart` : l'index avant les images, la lecture part sans tout télécharger.
        assert.ok(data.indexOf('moov', 0, 'ascii') < data.indexOf('mdat', 0, 'ascii'), `${layout} : index en tête`);
        // Taille de l'image : celle du rideau, arrondie au pair (4:2:0).
        const size = [data.readUInt16BE(avc + 28), data.readUInt16BE(avc + 30)];
        assert.deepEqual(size, [value.frame[2] + value.frame[2] % 2, value.frame[3] + value.frame[3] % 2], `${layout} : taille`);
        assert.ok(data.length <= ceiling[layout], `${layout} : ${Math.round(data.length / 1024)} Kio`);
    }
});

test('placement : pourcentages du rendu, et décalage d’une travée', () => {
    assert.deepEqual(wrappedCurtainsPlace([700, 330, 1400, 825], [2800, 1650]), { left: '25%', top: '20%', width: '50%', height: '50%' });
    assert.deepEqual(wrappedCurtainsPlace([1, 1, 3, 3], [3, 3]), { left: '33.333%', top: '33.333%', width: '100%', height: '100%' });
    const value = meta('lg');
    assert.deepEqual(wrappedCurtainsShift(value.frame, value, 1), value.frame);
    assert.equal(wrappedCurtainsShift(value.frame, value, 0)[0], value.frame[0] - value.frameShift);
    assert.equal(wrappedCurtainsShift(value.frame, value, 2)[0], value.frame[0] + value.frameShift);
    assert.deepEqual(wrappedCurtainsShift(value.glory, value, 2).slice(1), value.glory.slice(1));
});

test('révélation : rien de choisi, tout reste fermé', () => {
    const reveal = wrappedCurtainsReveal(['a', 'b', 'c'], 'b', null);
    assert.deepEqual(reveal.opens, [null, null, null]);
    assert.equal(reveal.winner, null);
    assert.equal(reveal.right, null);
});

test('révélation : le bon rideau s’ouvre seul, sur la lumière', () => {
    const reveal = wrappedCurtainsReveal(['a', 'b', 'c'], 'b', 'b');
    assert.deepEqual(reveal.opens, [null, 0, null]);
    assert.equal(reveal.winner, 1);
    assert.equal(reveal.right, true);
    assert.equal(reveal.openMs, WRAPPED_CURTAINS_OPEN_MS);
    // La lumière monte pendant l'ouverture ; le verdict et le bouton attendent qu'elle soit finie.
    assert.ok(reveal.gloryAt > 0 && reveal.gloryAt < reveal.openMs);
    assert.ok(reveal.verdictAt >= reveal.openMs && reveal.nextAt > reveal.verdictAt);
});

test('révélation : le mauvais rideau s’ouvre sur le vide, puis le bon s’ouvre à son tour', () => {
    const reveal = wrappedCurtainsReveal(['a', 'b', 'c'], 'c', 'a');
    assert.equal(reveal.right, false);
    assert.equal(reveal.winner, 2);
    assert.equal(reveal.opens[0], 0);
    assert.equal(reveal.opens[1], null);
    const second = reveal.opens[2];
    assert.ok(second !== null && second >= reveal.openMs, 'le bon rideau attend la fin du premier');
    assert.ok(reveal.gloryAt > second! && reveal.verdictAt >= second! + reveal.openMs && reveal.nextAt > reveal.verdictAt);
    // Le suspense reste court : le bouton « Continuer » est là en moins de trois secondes.
    assert.ok(reveal.nextAt <= 3000);
});

test('révélation : retour sur la page, l’état final sans attendre', () => {
    for (const picked of ['a', 'c']) {
        const reveal = wrappedCurtainsReveal(['a', 'b', 'c'], 'c', picked, { instant: true });
        assert.deepEqual(reveal.opens, picked === 'c' ? [null, null, 0] : [0, null, 0]);
        assert.deepEqual([reveal.gloryAt, reveal.verdictAt, reveal.nextAt, reveal.openMs], [0, 0, 0, 0]);
        assert.equal(reveal.winner, 2);
        assert.equal(reveal.right, picked === 'c');
    }
});

test('révélation : en fondu (mouvement réduit), le même déroulé en plus court', () => {
    const film = wrappedCurtainsReveal(['a', 'b', 'c'], 'c', 'a');
    const fade = wrappedCurtainsReveal(['a', 'b', 'c'], 'c', 'a', { fade: true });
    assert.equal(fade.openMs, WRAPPED_CURTAINS_FADE_MS);
    assert.deepEqual(fade.opens.map(value => value !== null), film.opens.map(value => value !== null));
    assert.ok(fade.nextAt < film.nextAt && fade.verdictAt >= fade.opens[2]! + fade.openMs);
});

test('révélation : choix inconnu ou numéro 1 absent des propositions', () => {
    // Les propositions ont changé depuis le choix : on montre le bon rideau, sans détour ni « bien vu ».
    const unknown = wrappedCurtainsReveal(['a', 'b', 'c'], 'b', 'zzz');
    assert.deepEqual(unknown.opens, [null, 0, null]);
    assert.equal(unknown.right, false);
    // Pas de numéro 1 parmi les rideaux : rien à révéler, rien ne s'ouvre.
    const missing = wrappedCurtainsReveal(['a', 'b', 'c'], '', 'a');
    assert.deepEqual(missing.opens, [null, null, null]);
    assert.equal(missing.winner, null);
    assert.deepEqual(wrappedCurtainsReveal([], '', null).opens, []);
});

test('clavier : les flèches vont au rideau voisin sans faire le tour', () => {
    assert.equal(wrappedCurtainsNeighbour(0, 3, 1), 1);
    assert.equal(wrappedCurtainsNeighbour(2, 3, 1), 2);
    assert.equal(wrappedCurtainsNeighbour(0, 3, -1), 0);
    assert.equal(wrappedCurtainsNeighbour(1, 3, -1), 0);
    assert.equal(wrappedCurtainsNeighbour(0, 0, 1), 0);
});

test('cartel : le plus long mot d’un titre, pour le composer plus serré sur une travée étroite', () => {
    assert.equal(wrappedCurtainsLongestWord('The Bear'), 4);
    assert.equal(wrappedCurtainsLongestWord('Les Indestructibles'), 15);
    // Espaces insécables, tirets et barres séparent les mots comme le fait le navigateur.
    assert.equal(wrappedCurtainsLongestWord('Dune\u00a0: Deuxième partie'), 8);
    assert.equal(wrappedCurtainsLongestWord('Spider-Man/Spider-Verse'), 6);
    // Une lettre accentuée ou hors du plan de base compte pour une lettre.
    assert.equal(wrappedCurtainsLongestWord('Égée 𝒜𝒜𝒜𝒜𝒜'), 5);
    assert.equal(wrappedCurtainsLongestWord(''), 0);
    assert.ok(wrappedCurtainsLongestWord('Les Indestructibles') >= WRAPPED_CURTAINS_LONG_WORD);
    assert.ok(wrappedCurtainsLongestWord('Dune : Deuxième partie') < WRAPPED_CURTAINS_LONG_WORD);
    assert.match(read('../src/components/wrapped/wrappedCurtains.css'), /\[data-layout=sm\] \.wrapped-curtains-name\[data-long\]/);
});

test('textes : mêmes clés en français et en anglais, ponctuation française', () => {
    const fr = JSON.parse(read('../src/i18n/locales/fr.json'));
    const en = JSON.parse(read('../src/i18n/locales/en.json'));
    assert.deepEqual(Object.keys(fr.wrappedCurtains).sort(), Object.keys(en.wrappedCurtains).sort());
    const source = read('../src/components/wrapped/WrappedCurtains.tsx');
    const used = [...source.matchAll(/'(wrapped(?:Curtains|Finish)\.[A-Za-z]+)'/g)].map(match => match[1]);
    assert.ok(used.length >= 9, 'les clés du composant sont bien relevées');
    for (const key of used) {
        const [space, name] = key.split('.');
        for (const [language, bundle] of [['fr', fr], ['en', en]] as const) {
            assert.equal(typeof bundle[space]?.[name], 'string', `${key} (${language})`);
            assert.notEqual(bundle[space][name].trim(), '', `${key} (${language})`);
        }
    }
    for (const text of Object.values(fr.wrappedCurtains) as string[]) {
        // Espace insécable avant « ? ! : ; » et dans « N° 1 » ; jamais d'apostrophe droite.
        assert.doesNotMatch(text, /[^\u00a0\u202f][?!:;]/u, text);
        assert.doesNotMatch(text, /'/u, text);
    }
    assert.equal(fr.wrappedCurtains.first, 'N°\u00a01');
    assert.equal(en.wrappedCurtains.first, 'No.\u00a01');
});

test('composant : de vrais boutons nommés, un titre, une annonce, le décor muet', () => {
    const source = read('../src/components/wrapped/WrappedCurtains.tsx');
    assert.match(source, /<button key=\{key\} type="button" className="wrapped-curtains-choice" aria-label=\{item\.title\}/);
    assert.match(source, /<h2 className="wrapped-page-title">/);
    assert.match(source, /<p className="wrapped-curtains-verdict" role="status">/);
    assert.match(source, /wrapped-curtains-scene" aria-hidden="true"/);
    assert.match(source, /data-wrapped-interactive/);
    // Seule l'affiche du numéro 1 est partagée avec la page suivante.
    assert.match(source, /<WrappedPoster item=\{item\} shared=\{winner\}/);
    // La page n'avance jamais seule : aucun minuteur n'appelle onNext.
    assert.doesNotMatch(source, /setTimeout|setInterval/);
    // « 38 h » reste d'un seul tenant dans le verdict.
    assert.match(source, /formatWrappedDuration\(top\.minutes, i18n\.language\)\.replace\(\/ \/g, '\\u00a0'\)/);
});

test('style : tout est rangé sous l’expérience, et le mouvement suit les règles du récit', () => {
    const css = read('../src/components/wrapped/wrappedCurtains.css');
    const lines = css.split('\n').map(line => line.trim());
    for (const line of lines.filter(line => /^[.#[]/.test(line))) {
        assert.ok(line.startsWith('[data-wrapped-experience] .wrapped-curtains-'), `sélecteur hors de l'expérience : ${line}`);
    }
    assert.doesNotMatch(css, /transition:\s*all\b/);
    assert.doesNotMatch(css, /\bease-in\b(?!-out)/);
    assert.doesNotMatch(css, /scale\(0\)|scale\(\.0+\)/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
    // Survol : seulement avec une souris. Hors des blocs prévus pour elle (et du bloc « mouvement réduit », qui
    // ne fait qu'annuler), aucune règle ne dépend de :hover.
    const rest = css.replace(/@media \(hover: hover\) and \(pointer: fine\) \{[\s\S]*?\n\}/g, '').replace(/@media \(prefers-reduced-motion: reduce\) \{[\s\S]*?\n\}/g, '');
    assert.doesNotMatch(rest, /:hover/);
    assert.ok((css.match(/@media \(hover: hover\) and \(pointer: fine\)/g) ?? []).length >= 2);
    // Seules `transform` et `opacity` bougent, à une exception voulue : la couleur du lien « Passer » au survol.
    // L'ouverture du rideau n'est plus une animation CSS : une vidéo la joue (`CurtainsVideo`).
    const moved = new Set<string>();
    for (const match of css.matchAll(/transition:\s*([^;]+);/g)) {
        for (const part of match[1].split(/,(?![^()]*\))/)) moved.add(part.trim().split(/\s+/)[0]);
    }
    assert.deepEqual([...moved].filter(name => !['transform', 'opacity', 'none'].includes(name)).sort(), ['color']);
    for (const match of css.matchAll(/@keyframes (wrapped-curtains-[a-z-]+) \{(.*)\}/g)) {
        const properties = [...match[2].matchAll(/([a-z-]+):/g)].map(found => found[1]);
        assert.deepEqual([...new Set(properties)].filter(name => !['opacity', 'transform'].includes(name)), [], match[1]);
    }
    // L'ouverture : la vidéo à 60 images par seconde, muette, multipliée par le velours de son fond.
    const source = read('../src/components/wrapped/WrappedCurtains.tsx');
    assert.doesNotMatch(css, /wrapped-curtains-film var\(--cu-open\)/);
    assert.doesNotMatch(source, /CurtainsFilm|asset\.sprite/);
    assert.match(source, /<CurtainsVideo src=\{opening\}/);
    assert.match(source, /<video ref=\{ref\} src=\{src\} muted playsInline preload="auto"/);
    assert.match(source, /video\.muted = true;\s*video\.volume = 0;/);
    assert.match(css, /\.wrapped-curtains-film \{ isolation: isolate; background-color: var\(--cu-velvet\); opacity: 0; \}/);
    assert.match(css, /\.wrapped-curtains-film video \{[^}]*mix-blend-mode: multiply;/);
});

test('raccord vers le n°1 : l’affiche gagnante grandit jusqu’à couvrir l’écran, sans se déformer', () => {
    const from = { x: 850, y: 380, width: 300, height: 450 };
    // Grand écran, téléphone, fenêtre carrée : elle couvre tout, garde ses proportions et finit centrée.
    for (const view of [{ width: 2000, height: 1166 }, { width: 390, height: 844 }, { width: 900, height: 900 }]) {
        const to = wrappedPosterDissolve(from, view);
        assert.ok(to);
        assert.ok(to.x < 0 && to.y <= 0 && to.x + to.width > view.width && to.y + to.height >= view.height, JSON.stringify(view));
        assert.ok(Math.abs(to.width / to.height - from.width / from.height) < 1e-9);
        assert.ok(Math.abs(to.x + to.width / 2 - view.width / 2) < 1e-9);
        assert.ok(Math.abs(to.y + to.height / 2 - view.height / 2) < 1e-9);
        // Ses bords sortent de l'écran bien avant la fin, sans qu'elle grossisse sans mesure.
        const excess = Math.min(to.width / view.width, to.height / view.height);
        assert.ok(excess > 1.2 && excess < 1.5, String(excess));
    }
    // Rien à faire voler sans affiche mesurée ou sans écran.
    assert.equal(wrappedPosterDissolve({ x: 0, y: 0, width: 0, height: 0 }, { width: 2000, height: 1166 }), null);
    assert.equal(wrappedPosterDissolve(from, { width: 0, height: 0 }), null);
    // Elle reste pleine au décollage, puis se fond : le fondu ne prend ni tout le raccord, ni rien.
    assert.ok(WRAPPED_POSTER_DISSOLVE_AT > 0.2 && WRAPPED_POSTER_DISSOLVE_AT < 0.6);
});
