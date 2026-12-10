import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';
import test from 'node:test';

// Le module de cartes s'importe tel quel : l'alias « @/ » pointe vers src et le
// chargement des polices et des images est remplacé par une doublure sans DOM.
// Une affiche « slow » arrive en retard, pour entrelacer deux exports concurrents.
const canvasStub = `data:text/javascript,${encodeURIComponent([
    'export const ensureShareFonts = async () => {};',
    'export const loadCanvasImage = async src => {',
    "    if (src.includes('slow')) await new Promise(done => setTimeout(done, 30));",
    "    return src.includes('fail') ? null : { src, naturalWidth: 500, naturalHeight: 750 };",
    '};',
].join('\n'))}`;
registerHooks({
    resolve(specifier, context, nextResolve) {
        if (specifier === '@/utils/wrappedCanvas') return { url: canvasStub, shortCircuit: true };
        if (specifier.startsWith('@/')) return nextResolve(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context);
        return nextResolve(specifier, context);
    },
});

/** Appel de dessin avec le style courant : remplissage, contour, ombre active et mode de fusion. */
type Call = { name: string; args: unknown[]; fill: unknown; stroke: unknown; shadow: unknown; composite: unknown };

/** Contexte 2D minimal qui enregistre chaque appel de dessin et chaque arrêt de dégradé. */
function recorder() {
    const calls: Call[] = [];
    const stops: unknown[] = [];
    const state: Record<string | symbol, unknown> = {
        font: '400 10px Inter', letterSpacing: '0px', fillStyle: '#000', strokeStyle: '#000', globalAlpha: 1, lineWidth: 1,
        textAlign: 'left', textBaseline: 'alphabetic', globalCompositeOperation: 'source-over', shadowColor: 'transparent',
        shadowBlur: 0, shadowOffsetY: 0, lineCap: 'butt', lineJoin: 'miter',
    };
    const saved: Array<Record<string | symbol, unknown>> = [];
    const fontSize = () => Number(String(state.font).match(/(\d+(?:\.\d+)?)px/)?.[1] ?? 10);
    const gradient = { addColorStop: (_offset: number, color: unknown) => { stops.push(color); } };
    const methods: Record<string, (...args: never[]) => unknown> = {
        save: () => { saved.push({ ...state }); },
        restore: () => { const previous = saved.pop(); if (previous) Object.assign(state, previous); },
        measureText: (text: string) => ({ width: Array.from(text).length * fontSize() * 0.55 }),
        createLinearGradient: () => gradient,
        createRadialGradient: () => gradient,
        createPattern: () => null,
        createImageData: (width: number, height: number) => ({ data: new Uint8ClampedArray(width * height * 4) }),
    };
    const ctx = new Proxy(state, {
        get(target, key) {
            if (typeof key === 'string' && key in methods) return methods[key];
            if (key in target) return target[key];
            return (...args: unknown[]) => {
                const shadow = Number(target.shadowBlur) > 0 || Number(target.shadowOffsetY) > 0 ? target.shadowColor : null;
                calls.push({ name: String(key), args, fill: target.fillStyle, stroke: target.strokeStyle, shadow, composite: target.globalCompositeOperation });
            };
        },
        set(target, key, value) { target[key] = value; return true; },
        has(target, key) { return key in target; },
    });
    return { ctx, calls, stops };
}

/** Chaque canevas créé, avec l'élément rendu au code : un dessin peut le citer comme source. */
const canvases: Array<ReturnType<typeof recorder> & { element: object }> = [];
Object.assign(globalThis, {
    document: {
        createElement: () => {
            const record = recorder();
            const element = { width: 0, height: 0, getContext: () => record.ctx, toBlob: (done: (blob: Blob) => void) => done(new Blob(['png'], { type: 'image/png' })) };
            canvases.push({ ...record, element });
            return element;
        },
    },
});

const { generateWrappedShareCard, wrappedShareBlob, WRAPPED_SHARE_CARD_SIZES, WRAPPED_SHARE_POSTER_BOXES } = await import('../src/utils/wrappedShareCards.ts');
const { WRAPPED_THEMES, WRAPPED_THEME_IDS, wrappedContrast, wrappedRgb } = await import('../src/utils/wrappedTheme.ts');
type Data = Parameters<typeof generateWrappedShareCard>[0];
type Format = Parameters<typeof generateWrappedShareCard>[1];

const FORMATS: Format[] = ['story', 'top-five', 'poster', 'ticket'];
const POSTER_FORMATS = ['story', 'top-five', 'poster'] as const;
const FILLS = new Set(['fill', 'fillRect', 'fillText']);
const STROKES = new Set(['stroke', 'strokeText']);

/** Couleur CSS ramenée à « r,g,b » ; un dégradé ou un motif est ignoré, une autre écriture reste telle quelle. */
function rgb(color: unknown): string | null {
    if (typeof color !== 'string') return null;
    if (/^#[0-9a-f]{6}$/i.test(color)) return wrappedRgb(color);
    return /^rgba?\((\d+),(\d+),(\d+)/.exec(color.replace(/\s/g, ''))?.slice(1, 4).join(',') ?? color;
}

/** Couleurs réellement peintes : remplissages, contours, ombres et arrêts de dégradés. */
function painted({ calls, stops }: ReturnType<typeof recorder>): Set<string> {
    const colors = calls.flatMap(call => {
        const fill = FILLS.has(call.name), stroke = STROKES.has(call.name);
        return [fill ? call.fill : null, stroke ? call.stroke : null, fill || stroke ? call.shadow : null];
    });
    return new Set([...colors, ...stops].map(rgb).filter((color): color is string => color !== null));
}

function fixture(overrides: Partial<Data> = {}): Data {
    return {
        year: 2026, domain: 'movix.test', backdropUrl: null, period: 'PERIOD_LINE',
        watchTime: '373 h 30 min', watchTimeParts: ['373 h', '30 min'], titleCount: '96', persona: 'Le touche-à-tout',
        traits: [{ label: 'TRAIT_ONE', evidence: 'EVIDENCE_NEVER_DRAWN' }, { label: 'TRAIT_TWO', evidence: 'SECOND_EVIDENCE_NEVER_DRAWN' }],
        signature: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12], signatureCaption: 'CAPTION', signatureFutureFrom: null,
        monthLabels: Array.from({ length: 12 }, (_, index) => `M${index + 1}`),
        items: ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq'].map((title, index) => ({
            title, posterUrl: `https://image.test/${index}.jpg`, duration: `${10 - index} h`, minutes: (10 - index) * 60,
        })),
        labels: {
            heading: 'Mon année à l’écran', favorite: 'Le plus regardé', watchTime: 'Temps regardé', titles: 'Titres uniques',
            persona: 'Ta signature', topFive: 'Ton top 5', ticket: 'Une année de séances', imageUnavailable: 'Affiche indisponible',
            signature: 'Ton année en douze mois', presents: 'Movix présente', admit: 'Entrée · 1 spectateur',
        },
        ...overrides,
    };
}

async function render(data: Data, format: Format) {
    const start = canvases.length;
    const blob = await generateWrappedShareCard(data, format);
    const canvas = canvases[start];
    const { calls } = canvas;
    return { blob, calls, colors: painted(canvas), texts: calls.filter(call => call.name === 'fillText').map(call => String(call.args[0])) };
}

const destination = (call: Call) => call.args.slice(5, 9) as number[];

/** Tous les canevas d'un export : l'image, puis ses canevas de travail. */
async function renderAll(data: Data, format: Format) {
    const start = canvases.length;
    await generateWrappedShareCard(data, format);
    return canvases.slice(start);
}

const CINEMA = JSON.parse(readFileSync(new URL('../src/assets/wrapped/rooms/cinema.json', import.meta.url), 'utf8'));
const ROOMS = {
    fr: { src: 'https://room.test/cinema-sm.webp', meta: CINEMA, name: 'Une salle de ciné rien que pour toi', kicker: 'Ton top 5, chez toi', ranks: [1, 2, 3, 4, 5].map(rank => `N° ${rank}`) },
    en: { src: 'https://room.test/cinema-sm.webp', meta: CINEMA, name: 'A cinema all to yourself', kicker: 'Your top 5, at home', ranks: [1, 2, 3, 4, 5].map(rank => `No. ${rank}`) },
};
const source = (call: Call) => (call.args[0] as { src?: string; getContext?: unknown } | undefined);
const isCanvas = (call: Call) => typeof source(call)?.getContext === 'function';

test('les rectangles d’affiche tiennent dans leur PNG, en 2:3 et en pixels entiers', () => {
    for (const format of POSTER_FORMATS) {
        const box = WRAPPED_SHARE_POSTER_BOXES[format];
        const size = WRAPPED_SHARE_CARD_SIZES[format];
        assert.ok(box.x >= 0 && box.y >= 0 && box.x + box.width <= size.width && box.y + box.height <= size.height, format);
        assert.equal(box.height, box.width * 1.5, format);
        assert.ok([box.x, box.y, box.width, box.height].every(Number.isInteger), format);
    }
});

test('l’affiche n°1 est peinte à plat dans son rectangle fixe, quelles que soient les données', async () => {
    const variants = [
        fixture(),
        fixture({ items: fixture().items.slice(0, 1) }),
        fixture({ persona: 'Une signature extrêmement longue '.repeat(6), items: fixture().items.map(item => ({ ...item, title: `${item.title} ${'très long titre '.repeat(8)}` })) }),
    ];
    for (const format of POSTER_FORMATS) {
        const box = WRAPPED_SHARE_POSTER_BOXES[format];
        for (const data of variants) {
            const { calls } = await render(data, format);
            const painted = calls.filter(call => call.name === 'drawImage' && (call.args[0] as { src?: string }).src === data.items[0].posterUrl);
            assert.equal(painted.length, 1, format);
            assert.deepEqual(destination(painted[0]), [box.x, box.y, box.width, box.height], format);
            assert.ok(calls.some(call => call.name === 'roundRect' && call.args.join() === [box.x, box.y, box.width, box.height, box.width * 0.06].join()), format);
            assert.ok(!calls.some(call => call.name === 'rotate'), format);
        }
    }
});

test('une affiche absente ou en échec garde la même place avec un repli typographique', async () => {
    const data = fixture({ items: fixture().items.map((item, index) => ({ ...item, posterUrl: index ? null : 'https://image.test/fail.jpg' })) });
    // Le repli écrit le titre dans l'affiche (en plus du titre sous l'affiche), ou son initiale en vignette.
    const fallback = { story: (texts: string[]) => texts.filter(text => text === 'Un').length === 2, poster: (texts: string[]) => texts.filter(text => text === 'Un').length === 1, 'top-five': (texts: string[]) => texts.includes('U') };
    for (const format of POSTER_FORMATS) {
        const box = WRAPPED_SHARE_POSTER_BOXES[format];
        const { calls, texts } = await render(data, format);
        assert.ok(!calls.some(call => call.name === 'drawImage'), format);
        assert.ok(calls.some(call => call.name === 'roundRect' && call.args.join() === [box.x, box.y, box.width, box.height, box.width * 0.06].join()), format);
        assert.ok(fallback[format](texts), format);
    }
});

test('la période du bilan est écrite sur les quatre formats, une seule fois', async () => {
    for (const format of FORMATS) {
        // Avec ou sans titre : l'Affiche et la Story changent de composition.
        for (const data of [fixture(), fixture({ items: [] })]) {
            const { texts } = await render(data, format);
            assert.equal(texts.filter(text => text === 'PERIOD_LINE').length, 1, `${format} (${data.items.length} titres)`);
        }
    }
    // Sans période fournie, rien n'est inventé sur l'Affiche ni le Billet.
    for (const format of ['poster', 'ticket'] as const) {
        const { texts } = await render(fixture({ period: undefined }), format);
        assert.ok(!texts.includes('PERIOD_LINE') && !texts.includes('undefined'), format);
    }
});

test('le canevas est vidé après l’export pour rendre sa mémoire', async () => {
    const sizes: number[][] = [];
    const create = document.createElement;
    document.createElement = (() => {
        const canvas = (create as () => { width: number; height: number })();
        sizes.push([0, 0]);
        const index = sizes.length - 1;
        return new Proxy(canvas, { set(target, key, value) { Reflect.set(target, key, value); sizes[index] = [target.width, target.height]; return true; } });
    }) as typeof document.createElement;
    try {
        await generateWrappedShareCard(fixture(), 'ticket');
    } finally {
        document.createElement = create;
    }
    assert.deepEqual(sizes, [[0, 0]]);
});

test('seuls les libellés des traits sont dessinés, jamais leur preuve', async () => {
    for (const format of FORMATS) {
        const { texts } = await render(fixture(), format);
        const output = texts.join(' ');
        assert.ok(!output.includes('EVIDENCE'), format);
        assert.ok(output.includes('TRAIT_ONE'), format);
    }
});

test('les barres du top 5 suivent les minutes, à la même échelle que le n°1', async () => {
    const { calls } = await render(fixture(), 'top-five');
    const box = WRAPPED_SHARE_POSTER_BOXES['top-five'];
    const bars = calls.filter(call => call.name === 'roundRect' && call.args[0] === box.x + box.width + 32 && call.args[3] === 10).map(call => Number(call.args[2]));
    assert.equal(bars.length, 10);
    const ratios = Array.from({ length: 5 }, (_, index) => bars[index * 2 + 1] / bars[index * 2]);
    ratios.forEach((ratio, index) => assert.ok(Math.abs(ratio - (10 - index) / 10) < 1e-9, `rang ${index + 1}`));
});

test('les cas limites produisent une image complète sans erreur', async () => {
    const zero = fixture({ signature: Array(12).fill(0) });
    const cases: Data[] = [
        fixture({ items: [] }),
        fixture({ items: fixture().items.slice(0, 2), traits: [] }),
        fixture({ signatureFutureFrom: 11, signature: [5, 4, 3, 2, 1, 2, 3, 4, 5, 6, 0, 0] }),
        fixture({ traits: undefined, monthLabels: undefined, labels: { ...fixture().labels, presents: undefined, admit: undefined } }),
        zero,
    ];
    for (const data of cases) {
        for (const format of FORMATS) {
            const { blob } = await render(data, format);
            assert.equal(blob.type, 'image/png');
        }
    }
    // Une signature toute à zéro ne dessine aucune barre ni initiale de mois.
    assert.ok(!(await render(zero, 'story')).texts.includes('M12'));
    assert.ok((await render(fixture(), 'story')).texts.includes('M12'));
});

test('le code-barres du billet est déterministe et dérivé des données', async () => {
    const bars = async (data: Data) => (await render(data, 'ticket')).calls.filter(call => call.name === 'fillRect').map(call => call.args.join()).join('|');
    assert.equal(await bars(fixture()), await bars(fixture()));
    assert.notEqual(await bars(fixture()), await bars(fixture({ titleCount: '97' })));
});

test('sans ambiance, les images gardent la palette électrique', async () => {
    for (const format of FORMATS) {
        assert.deepEqual([...(await render(fixture(), format)).colors].sort(), [...(await render(fixture({ theme: 'electric' }), format)).colors].sort(), format);
    }
});

test('chaque ambiance peint les quatre formats avec sa seule palette', async () => {
    const electric = WRAPPED_THEMES.electric;
    // Backdrop, affiches de repli et composition sans titre : chaque chemin de couleur est parcouru.
    const variants = (theme: NonNullable<Data['theme']>) => [
        fixture({ theme, backdropUrl: 'https://image.test/backdrop.jpg' }),
        fixture({ theme, items: fixture().items.map(item => ({ ...item, posterUrl: null })) }),
        fixture({ theme, items: [] }),
    ];
    const reference = new Map<string, Set<string>>();
    for (const [index, data] of variants('electric').entries()) {
        for (const format of FORMATS) reference.set(`${index} ${format}`, (await render(data, format)).colors);
    }
    for (const theme of WRAPPED_THEME_IDS) {
        const palette = WRAPPED_THEMES[theme];
        // Une couleur peinte à l'identique dans deux ambiances serait codée en dur, sauf si les deux palettes la partagent.
        const shared = new Set(Object.values(palette).filter(color => Object.values(electric).includes(color)).map(wrappedRgb));
        for (const [index, data] of variants(theme).entries()) {
            for (const format of FORMATS) {
                const { blob, colors } = await render(data, format);
                assert.equal(blob.type, 'image/png', `${theme} ${index} ${format}`);
                assert.ok(colors.has(wrappedRgb(palette.primary)), `${theme} ${index} ${format}`);
                if (theme === 'electric') continue;
                const leaked = [...colors].filter(color => reference.get(`${index} ${format}`)?.has(color) && !shared.has(color));
                assert.deepEqual(leaked, [], `${theme} ${index} ${format}`);
            }
        }
        // Repères : bandeau du billet dans la couleur vive, n°1 dans son accent, libellés dans la lumière.
        const ticket = await render(fixture({ theme }), 'ticket');
        assert.ok(ticket.calls.some(call => call.name === 'fillRect' && call.args.join() === '96,112,888,150' && call.fill === palette.primary), theme);
        const story = await render(fixture({ theme }), 'story');
        assert.ok(story.calls.some(call => call.name === 'fillText' && String(call.args[0]).startsWith('01 ·') && call.fill === palette.highlight), theme);
        assert.ok(story.calls.some(call => call.name === 'fillText' && call.args[0] === 'TEMPS REGARDÉ' && call.fill === palette.light), theme);
        const top = await render(fixture({ theme }), 'top-five');
        assert.ok(top.calls.some(call => call.name === 'fillText' && call.args[0] === '01' && call.fill === palette.highlight), theme);
    }
});

test('les barres des mois se lisent sur l’encre dans chaque ambiance', async () => {
    for (const theme of WRAPPED_THEME_IDS) {
        const { calls } = await render(fixture({ theme }), 'story');
        // Barres pleines de 16 px : la couleur est celle du premier remplissage qui suit leur tracé.
        const bars = calls.flatMap((call, index) => call.name === 'roundRect' && call.args[2] === 16 ? [String(calls.slice(index).find(next => next.name === 'fill')?.fill)] : []);
        assert.equal(bars.length, 12, theme);
        for (const color of bars) assert.ok(wrappedContrast(color, WRAPPED_THEMES[theme].ink) >= 3, `${theme} ${color}`);
    }
});

test('deux images générées en même temps gardent chacune leur ambiance', async () => {
    // Les affiches de la première arrivent en retard : la seconde est peinte pendant ce temps.
    const slow = fixture({ theme: 'thrill', domain: 'lent.test', items: fixture().items.map(item => ({ ...item, posterUrl: `${item.posterUrl}?slow` })) });
    const fast = fixture({ theme: 'cosmos', domain: 'rapide.test' });
    const start = canvases.length;
    await Promise.all(FORMATS.flatMap(format => [generateWrappedShareCard(slow, format), generateWrappedShareCard(fast, format)]));
    const drawn = canvases.slice(start);
    for (const [data, other] of [[slow, fast], [fast, slow]] as const) {
        const own = WRAPPED_THEMES[data.theme ?? 'electric'];
        const foreign = new Set(Object.values(WRAPPED_THEMES[other.theme ?? 'electric']).map(wrappedRgb));
        const mine = drawn.filter(({ calls }) => calls.some(call => call.name === 'fillText' && String(call.args[0]).toLowerCase() === data.domain));
        assert.equal(mine.length, FORMATS.length, data.domain);
        for (const canvas of mine) {
            const colors = painted(canvas);
            assert.ok(colors.has(wrappedRgb(own.primary)), data.domain);
            assert.deepEqual([...colors].filter(color => foreign.has(color)), [], data.domain);
        }
    }
});

test('Ta salle : la salle, son nom et le classement en français et en anglais, la période une fois', async () => {
    assert.deepEqual(WRAPPED_SHARE_CARD_SIZES.room, { width: 1080, height: 1920 });
    for (const [lang, room] of Object.entries(ROOMS)) {
        const { blob, calls, texts } = await render(fixture({ room }), 'room');
        assert.equal(blob.type, 'image/png', lang);
        for (const text of [room.kicker.toLocaleUpperCase(), 'Un', 'Deux', 'Trois', 'Quatre', 'Cinq', '10 h', '6 h', '01', '05', 'movix.test']) {
            assert.ok(texts.includes(text), `${lang} ${text}`);
        }
        // Le nom de la salle peut passer sur deux lignes, jamais abrégé.
        assert.ok(texts.join(' ').includes(room.name), lang);
        assert.equal(texts.filter(text => text === 'PERIOD_LINE').length, 1, lang);
        // Le bandeau de la salle est posé d'un bloc, sur toute la largeur.
        const band = calls.filter(call => call.name === 'drawImage' && isCanvas(call));
        assert.equal(band.length, 1, lang);
        assert.equal(band[0].args[1], 0, lang);
    }
});

test('Ta salle : écran, affiches et plaques posés en perspective, chacun multiplié une seule fois', async () => {
    for (const [lang, room] of Object.entries(ROOMS)) {
        const [, ...helpers] = await renderAll(fixture({ room, backdropUrl: 'https://image.test/backdrop.jpg' }), 'room');
        const all = helpers.flatMap(helper => helper.calls);
        // Le panorama est recadré une fois ; l'écran passe le backdrop, les murs les affiches n°2 à n°5.
        assert.equal(all.filter(call => call.name === 'drawImage' && source(call)?.src === room.src).length, 1, lang);
        const drawn = all.filter(call => call.name === 'drawImage' && !isCanvas(call)).map(call => source(call)?.src);
        for (const src of ['https://image.test/backdrop.jpg', 'https://image.test/1.jpg', 'https://image.test/4.jpg']) assert.ok(drawn.includes(src), `${lang} ${src}`);
        assert.ok(!drawn.includes('https://image.test/0.jpg'), `${lang} : l’affiche du n°1 ne remplace pas le backdrop`);
        // Plaques gravées sous les quatre affiches ; l'écran n'en a pas.
        const engraved = all.filter(call => call.name === 'fillText').map(call => String(call.args[0]));
        assert.deepEqual(room.ranks.filter(rank => engraved.includes(rank)), room.ranks.slice(1), lang);
        // Cinq cadres et quatre plaques : chaque calque de triangles est multiplié une seule fois sur le bandeau.
        const band = helpers.find(helper => helper.calls.some(call => call.name === 'drawImage' && source(call)?.src === room.src));
        assert.ok(band, lang);
        assert.equal(band.calls.filter(call => call.name === 'drawImage' && isCanvas(call)).length, 9, lang);
        const triangles = all.filter(call => call.name === 'setTransform').length;
        assert.ok(triangles >= 9 * 2, lang);
        assert.equal(all.filter(call => call.name === 'clip').length, triangles, lang);
    }
});

test('Ta salle : chaque calque referme ses coutures, puis retrouve le contour exact de son cadre', async () => {
    const [, ...helpers] = await renderAll(fixture({ room: ROOMS.fr }), 'room');
    const layer = helpers.find(helper => helper.calls.some(call => call.name === 'clip'));
    assert.ok(layer);
    // T : un triangle ; S : le calque recopié sur lui-même ; C : le calque recoupé à son quadrilatère.
    const steps = layer.calls.map(call => {
        if (call.name === 'drawImage' && call.args[0] === layer.element) return call.args.length === 3 && call.composite === 'source-over' ? 'S' : '?';
        if (call.name === 'drawImage') return call.args.length === 9 && call.composite === 'source-over' ? 'T' : '?';
        if (call.name === 'fill') return call.composite === 'destination-in' ? 'C' : '?';
        return '';
    }).join('');
    // Cinq cadres et quatre plaques : chaque fois ses triangles, deux recopies, puis la découpe.
    assert.match(steps, /^(T+SSC){9}$/);
    assert.equal(layer.ctx.imageSmoothingQuality, 'high');
});

test('Ta salle : sans affiche, chaque cadre montre son titre comme dans l’app', async () => {
    const data = fixture({ room: ROOMS.fr, items: fixture().items.map(item => ({ ...item, posterUrl: null })) });
    const [main, ...helpers] = await renderAll(data, 'room');
    const framed = helpers.flatMap(helper => helper.calls.filter(call => call.name === 'fillText').map(call => String(call.args[0])));
    for (const title of ['Un', 'Deux', 'Trois', 'Quatre', 'Cinq']) assert.ok(framed.includes(title), title);
    assert.ok(helpers.some(helper => helper.calls.some(call => call.name === 'fillRect' && call.fill === '#1b1820')));
    assert.ok(!main.calls.some(call => call.name === 'drawImage' && !isCanvas(call)));
    // Classement plus court que cinq : les cadres vides restent sombres, sans plaque.
    const [, ...short] = await renderAll(fixture({ room: ROOMS.fr, items: fixture().items.slice(0, 2) }), 'room');
    const shortCalls = short.flatMap(helper => helper.calls);
    assert.equal(shortCalls.filter(call => call.name === 'fillRect' && call.fill === '#151319').length, 3);
    assert.deepEqual(ROOMS.fr.ranks.filter(rank => shortCalls.some(call => call.name === 'fillText' && call.args[0] === rank)), ['N° 2']);
});

test('Ta salle : sans salle, sans panorama ou sans titre, le classement au même format', async () => {
    const reference = (await render(fixture(), 'top-five')).texts;
    for (const data of [fixture(), fixture({ room: null }), fixture({ room: { ...ROOMS.fr, src: 'https://room.test/fail.webp' } })]) {
        const { blob, texts } = await render(data, 'room');
        assert.equal(blob.type, 'image/png');
        assert.deepEqual(texts, reference);
    }
    const empty = await render(fixture({ room: ROOMS.fr, items: [] }), 'room');
    assert.deepEqual(empty.texts, (await render(fixture({ items: [] }), 'top-five')).texts);
});

test('Ta salle : l’image et ses canevas de travail rendent leur mémoire', async () => {
    // Le grain partagé est créé une fois pour toutes avant la mesure.
    await generateWrappedShareCard(fixture(), 'story');
    const sizes: number[][] = [];
    const create = document.createElement;
    document.createElement = (() => {
        const canvas = (create as () => { width: number; height: number })();
        sizes.push([0, 0]);
        const index = sizes.length - 1;
        return new Proxy(canvas, { set(target, key, value) { Reflect.set(target, key, value); sizes[index] = [target.width, target.height]; return true; } });
    }) as typeof document.createElement;
    try {
        await generateWrappedShareCard(fixture({ room: ROOMS.fr }), 'room');
    } finally {
        document.createElement = create;
    }
    assert.equal(sizes.length, 4);
    assert.deepEqual(sizes, [[0, 0], [0, 0], [0, 0], [0, 0]]);
});

test('fin du récit : l’Affiche par défaut, « Ta salle » parmi les formats, textes en français et en anglais', () => {
    const share = readFileSync(new URL('../src/components/wrapped/WrappedShare.tsx', import.meta.url), 'utf8');
    assert.match(share, /const FORMATS: readonly WrappedShareFormat\[\] = \['poster', 'story', 'top-five', 'ticket', 'room'\];/);
    // Format et images vivent dans le récit : un aller-retour par « Tous mes chiffres » les garde,
    // d'autres données repartent de l'Affiche.
    const experience = readFileSync(new URL('../src/components/wrapped/WrappedExperience.tsx', import.meta.url), 'utf8');
    assert.match(experience, /useState<WrappedShareFormat>\('poster'\)/);
    assert.match(experience, /setThemeChoice\(null\);[^\n]*setShareFormat\('poster'\)/);
    assert.match(experience, /<WrappedShare cache=\{shareCache\} format=\{shareFormat\} onFormat=\{setShareFormat\}/);
    // L'ambiance active, choisie à nouveau, ne recrée pas les données des images.
    assert.match(experience, /const roomTheme = themeChoice \|\| autoTheme;/);
    assert.match(experience, /\[profileShareData, roomTheme, t\]\);/);
    for (const lang of ['fr', 'en']) {
        const strings = JSON.parse(readFileSync(new URL(`../src/i18n/locales/${lang}.json`, import.meta.url), 'utf8'));
        for (const format of ['poster', 'story', 'top-five', 'ticket', 'room']) assert.ok(strings.wrappedStory.formats[format], `${lang} ${format}`);
        for (const key of ['save', 'allNumbers', 'more', 'myFilm', 'new']) assert.ok(strings.wrappedFinish[key], `${lang} ${key}`);
    }
});

test('fin du récit : une image par format et par cache, redessinée après un échec', async () => {
    const cache = { data: fixture(), blobs: new Map<Format, Promise<Blob>>() };
    const poster = wrappedShareBlob(cache, 'poster');
    assert.equal(wrappedShareBlob(cache, 'poster'), poster);
    assert.ok((await poster) instanceof Blob);
    assert.equal(wrappedShareBlob(cache, 'poster'), poster);
    // Un échec (ici, plus aucun canevas) ne reste pas en cache : le prochain essai redessine.
    const create = document.createElement;
    document.createElement = (() => ({ width: 0, height: 0, getContext: () => null })) as unknown as typeof document.createElement;
    let failed: Promise<Blob> | undefined;
    try {
        failed = wrappedShareBlob(cache, 'ticket');
        await assert.rejects(failed);
    } finally {
        document.createElement = create;
    }
    assert.equal(cache.blobs.has('ticket'), false);
    const again = wrappedShareBlob(cache, 'ticket');
    assert.notEqual(again, failed);
    assert.ok((await again) instanceof Blob);
});
