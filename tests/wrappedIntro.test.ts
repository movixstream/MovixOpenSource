import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import type { WrappedData } from '../src/services/wrappedService';
import {
    WRAPPED_COUNTDOWN_DIGITS, WRAPPED_COUNTDOWN_SECONDS, WRAPPED_COUNTDOWN_STEP, WRAPPED_COUNTDOWN_STILL,
    WRAPPED_INTRO_FLYERS, WRAPPED_INTRO_HOLD_MS, wrappedCountdownEnd, wrappedCountdownTicks, wrappedIntroColors, wrappedIntroFan, wrappedIntroFlyby,
} from '../src/utils/wrappedIntro.ts';
import { wrappedRibbonColors } from '../src/utils/wrappedRibbons.ts';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import { WRAPPED_THEMES, wrappedRgb } from '../src/utils/wrappedTheme.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

test('amorce : de 5 à 1, un chiffre par tour, 3 s au plus', () => {
    assert.deepEqual([...WRAPPED_COUNTDOWN_DIGITS], [5, 4, 3, 2, 1]);
    assert.ok(WRAPPED_COUNTDOWN_SECONDS <= 3, `${WRAPPED_COUNTDOWN_SECONDS} s`);
    assert.equal(WRAPPED_COUNTDOWN_SECONDS, WRAPPED_COUNTDOWN_DIGITS.length * WRAPPED_COUNTDOWN_STEP);
    assert.deepEqual(wrappedCountdownTicks(), [0, 0.56, 1.12, 1.68, 2.24]);
    // Après le raccord d'entrée (« Revoir ») : tout le compte se décale d'autant.
    assert.deepEqual(wrappedCountdownTicks(0.84), [0.84, 1.4, 1.96, 2.52, 3.08]);
});

test('éclair : après le dernier chiffre, ou après l’image fixe du mouvement réduit', () => {
    assert.equal(wrappedCountdownEnd(0, false), 2.8);
    assert.equal(wrappedCountdownEnd(0.84, false), 3.64);
    assert.equal(wrappedCountdownEnd(0, true), WRAPPED_COUNTDOWN_STILL);
    assert.ok(wrappedCountdownEnd(0, true) < wrappedCountdownEnd(0, false));
});

test('mur d’affiches : le n°1 au centre, puis gauche et droite tour à tour, toujours symétrique', () => {
    assert.deepEqual(wrappedIntroFan(0), []);
    assert.deepEqual(wrappedIntroFan(1), [{ rank: 0, offset: 0 }]);
    assert.deepEqual(wrappedIntroFan(2), [{ rank: 0, offset: 0 }]);
    assert.deepEqual(wrappedIntroFan(3).map(slot => slot.offset), [0, -1, 1]);
    assert.deepEqual(wrappedIntroFan(4).map(slot => slot.offset), [0, -1, 1]);
    assert.deepEqual(wrappedIntroFan(5).map(slot => slot.offset), [0, -1, 1, -2, 2]);
    assert.equal(wrappedIntroFan(40).length, 5);
    for (const count of [1, 3, 5]) {
        const fan = wrappedIntroFan(count);
        assert.equal(fan.reduce((sum, slot) => sum + slot.offset, 0), 0, `${count} affiches`);
        assert.deepEqual(fan.map(slot => slot.rank), [...fan.keys()]);
    }
});

/** Une année de test : `top` titres au classement, et d'autres affiches ailleurs dans le récit. */
function yearOf(top: number, others: { race?: string[]; eras?: string[]; winners?: string[]; community?: string[]; highlight?: string; rest?: string[] } | null = {}) {
    const poster = (name: string) => ({ poster_path: `/${name}.jpg` });
    return {
        topContent: Array.from({ length: top }, (_, index) => poster(`top${index}`)),
        story: others && {
            race: others.race ? { items: others.race.map(poster) } : null,
            eras: (others.eras ?? []).map(name => ({ title: poster(name) })),
            formatWinners: (others.winners ?? []).map(poster),
            others: (others.rest ?? []).map(poster),
        },
        community: others && { topTitles: (others.community ?? []).map(poster), highlight: others.highlight ? poster(others.highlight) : undefined },
    } as unknown as WrappedData;
}
const posterName = (src: string) => src.slice(src.lastIndexOf('/') + 1, -'.jpg'.length);

test('affiches qui passent : les autres titres de l’année, jamais deux fois la même à la suite', () => {
    const flyers = wrappedIntroFlyby(yearOf(9, { race: ['r1', 'top1', 'r2', 'r1'], eras: ['e1', 'e2'], winners: ['w1'], community: ['c1'], highlight: 'h1' }));
    assert.equal(flyers.length, WRAPPED_INTRO_FLYERS);
    assert.equal(flyers[0].src, 'https://image.tmdb.org/t/p/w500/top5.jpg');
    // La suite du classement, puis la course, les époques, les gagnants et la communauté ; sans doublon, sans les cinq du mur.
    const pool = ['top5', 'top6', 'top7', 'top8', 'r1', 'r2', 'e1', 'e2', 'w1', 'c1', 'h1'];
    assert.deepEqual(flyers.slice(0, pool.length).map(flyer => posterName(flyer.src)), pool);
    assert.deepEqual(flyers.slice(pool.length).map(flyer => posterName(flyer.src)), pool.slice(0, WRAPPED_INTRO_FLYERS - pool.length));
    for (const [index, flyer] of flyers.entries()) {
        if (index) assert.notEqual(flyer.src, flyers[index - 1].src, `affiche ${index}`);
        // Une toutes les 24 ms, en spirale autour de la lampe : aucune ne part du centre, où elle cacherait la lumière.
        assert.equal(flyer.delay, index * 24);
        assert.ok(Math.hypot(flyer.x / 1.25, flyer.y / 0.8) >= 29.9 && Math.hypot(flyer.x / 1.25, flyer.y / 0.8) <= 58.1, `affiche ${index} : ${flyer.x}, ${flyer.y}`);
        assert.ok(Number.isInteger(flyer.tilt) && Math.abs(flyer.tilt) <= 15, `affiche ${index} : ${flyer.tilt}°`);
    }
    // Deux voisines ne partent pas du même côté.
    for (let index = 1; index < flyers.length; index++) assert.ok(Math.hypot(flyers[index].x - flyers[index - 1].x, flyers[index].y - flyers[index - 1].y) > 20, `affiches ${index - 1} et ${index}`);
});

test('affiches qui passent : avec peu d’images, celles du mur passent aussi et le défilé raccourcit', () => {
    // Six autres titres seulement : ils passent d'abord, les cinq du mur complètent.
    const mixed = wrappedIntroFlyby(yearOf(5, { race: ['r1', 'r2', 'r3', 'r4', 'r5', 'r6'] }));
    assert.deepEqual(mixed.slice(0, 11).map(flyer => posterName(flyer.src)), ['r1', 'r2', 'r3', 'r4', 'r5', 'r6', 'top0', 'top1', 'top2', 'top3', 'top4']);
    assert.equal(mixed.length, WRAPPED_INTRO_FLYERS);
    // Rien que le classement (ancien Wrapped, sans récit) : chaque affiche passe trois fois au plus.
    const wallOnly = wrappedIntroFlyby(yearOf(5, null));
    assert.equal(wallOnly.length, 15);
    for (const [index, flyer] of wallOnly.entries()) if (index) assert.notEqual(flyer.src, wallOnly[index - 1].src);
    assert.equal(wrappedIntroFlyby(yearOf(1, null)).length, 3);
    // Aucune image : pas de défilé, l'éclair suffit.
    assert.deepEqual(wrappedIntroFlyby(yearOf(0, null)), []);
    assert.deepEqual(wrappedIntroFlyby({ topContent: [{ poster_path: null }, { poster_path: '  ' }], story: null, community: null } as unknown as WrappedData), []);
    assert.deepEqual(wrappedIntroFlyby(yearOf(9), 0), []);
    assert.equal(wrappedIntroFlyby(yearOf(40), 6).length, 6);
});

test('affiches qui passent : le reste de l’année varie le défilé, sans revoir le mur', () => {
    // Le top 5 seul et la course faite des mêmes titres : sans le reste de l'année, le mur repasserait trois fois.
    const top = ['top0', 'top1', 'top2', 'top3', 'top4'];
    const rest = Array.from({ length: 20 }, (_, index) => `o${index}`);
    const flyers = wrappedIntroFlyby(yearOf(5, { race: top, winners: ['top0'], rest: [...rest, 'top2'] }));
    assert.equal(flyers.length, WRAPPED_INTRO_FLYERS);
    assert.deepEqual(flyers.map(flyer => posterName(flyer.src)), rest.slice(0, WRAPPED_INTRO_FLYERS));
    assert.equal(new Set(flyers.map(flyer => flyer.src)).size, WRAPPED_INTRO_FLYERS);
});

test('couleurs du tunnel : celles des rubans de la même ambiance, en « r,g,b » pour les fondus', () => {
    const css = read('../src/components/wrapped/wrappedIntro.css');
    for (const id of Object.keys(WRAPPED_THEMES) as (keyof typeof WRAPPED_THEMES)[]) {
        const vars = wrappedIntroColors(id), ribbon = wrappedRibbonColors(id), palette = WRAPPED_THEMES[id];
        for (const [name, value] of Object.entries(vars)) {
            assert.match(value, /^\d{1,3},\d{1,3},\d{1,3}$/, `${id} ${name}`);
            assert.ok(value.split(',').every(channel => Number(channel) <= 255), `${id} ${name} : ${value}`);
        }
        assert.equal(vars['--intro-ink-rgb'], wrappedRgb(palette.ink));
        assert.equal(vars['--intro-paper-rgb'], wrappedRgb(palette.paper));
        assert.equal(vars['--intro-deep-rgb'], wrappedRgb(palette.deep));
        const ring = (at: number) => ribbon.slice(at * 3, at * 3 + 3).map(value => Math.round(value * 255)).join(',');
        assert.deepEqual([vars['--intro-ring-deep'], vars['--intro-ring-vivid'], vars['--intro-ring-light'], vars['--intro-ring-core'], vars['--intro-ring-turn']], [ring(0), ring(1), ring(2), ring(3), ring(5)], id);
        // Le bas de l'année : entre le papier et la lumière de l'ambiance, plus près de la lumière.
        const paper = wrappedRgb(palette.paper).split(',').map(Number), light = wrappedRgb(palette.light).split(',').map(Number);
        for (const [channel, value] of vars['--intro-year-rgb'].split(',').map(Number).entries()) {
            assert.ok(value >= Math.min(paper[channel], light[channel]) && value <= Math.max(paper[channel], light[channel]), `${id} : ${value}`);
            assert.ok(Math.abs(value - light[channel]) <= Math.abs(value - paper[channel]), `${id} : ${value}`);
        }
    }
    // Ambiance inconnue ou absente : celle par défaut, comme partout dans le Wrapped.
    assert.deepEqual(wrappedIntroColors(null), wrappedIntroColors('electric'));
    assert.deepEqual(wrappedIntroColors(undefined), wrappedIntroColors('electric'));
    // La feuille de style ne lit que des variables que le composant pose (couleurs, temps) ou qu'elle définit.
    const component = read('../src/components/wrapped/WrappedIntro.tsx');
    const known = new Set([...Object.keys(wrappedIntroColors('cosmos')), ...[...css.matchAll(/(?<![\w(])(--intro-[\w-]+):/g)].map(match => match[1])]);
    for (const [, name] of css.matchAll(/var\((--intro-[\w-]+)/g)) assert.ok(known.has(name) || component.includes(`'${name}':`), name);
    assert.match(component, /\.\.\.colors,\r?\n\s+'--intro-start':/);
});

test('« Commencer » démarre la musique choisie ; le bouton musique ne la lance pas en passant', () => {
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    const start = source.slice(source.indexOf('const start = () => {'));
    assert.ok(start.indexOf('sound.unlock()') > 0 && start.indexOf('sound.unlock()') < start.indexOf('onStart()'), 'unlock avant onStart');
    // Sinon le clic déverrouille la musique juste avant de la couper : un blanc de son.
    assert.match(source, /data-wrapped-no-unlock onClick=\{sound\.toggle\}/);
});

test('un tap pendant l’amorce l’allume tout de suite, sans changer de page', () => {
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    // Le récit laisse les taps sous [data-wrapped-own-tap] à l'amorce, pendant le compte seulement.
    assert.match(source, /const live = counting && present;/);
    assert.match(source, /data-wrapped-own-tap=\{live \? 'true' : undefined\} onClick=\{live \? skip : undefined\}/);
    const skip = source.slice(source.indexOf('const skip = '), source.indexOf('const start = '));
    assert.ok(skip.includes("setPhase('skip')") && skip.includes('setDone(true)') && skip.includes('setCounting(false)'));
    // Sur l'écran d'attente, le même tap vaut « Commencer ».
    assert.ok(skip.indexOf('if (waiting)') >= 0 && skip.indexOf('begin()') < skip.indexOf("setPhase('skip')"));
    // Dès l'allumage, un tap change de page : pas de temps mort pendant que l'amorce s'efface.
    assert.match(source, /setTimeout\(\(\) => setCounting\(false\), end \* 1000\)/);
    // Les taps seulement : les flèches et l'espace gardent leur rôle pendant le compte.
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    const pointer = experience.slice(experience.indexOf('const pointerDown = '), experience.indexOf('const pointerUp = '));
    assert.ok(pointer.includes('[data-wrapped-own-tap]'));
    const keys = experience.slice(experience.indexOf('const onKey = '), experience.indexOf("window.addEventListener('keydown', onKey)"));
    assert.ok(!keys.includes('data-wrapped-own-tap'));
    // Un tic de vibration par chiffre, sauf en mouvement réduit.
    assert.match(source, /if \(!plan\.reduced\) for \(const at of wrappedCountdownTicks\(plan\.start\)\) list\.push\(window\.setTimeout\(\(\) => wrappedHaptic\('tick'\)/);
});

test('une amorce quittée en plein compte s’arrête net, et revient la salle éclairée', () => {
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    assert.match(source, /const present = useIsPresent\(\);/);
    const presence = source.slice(source.search(/useEffect\(\(\) => \{\r?\n\s+if \(!present\)/), source.indexOf('const skip = '));
    assert.ok(presence.includes('clearTimeout') && presence.includes("setPhase('lit')") && presence.includes('setDone(true)'), presence);
    // Figée seulement en plein compte : allumée, elle finit son mouvement pendant le raccord.
    assert.match(source, /data-leaving=\{!present && counting \? 'true' : undefined\}/);
    // Revenue, la lumière est allumée depuis longtemps : toutes ses entrées sont finies.
    assert.match(source, /phase === 'lit' \? LIT_LONG_AGO : end/);
    const css = read('../src/components/wrapped/wrappedIntro.css');
    assert.match(css, /\.wrapped-intro\[data-leaving=true\] \* \{ animation-play-state: paused; \}/);
});

test('à l’ouverture, un écran de départ avant tout : « Commencer » lance la musique, puis le film et la lecture', () => {
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    // L'écran d'attente seulement à l'ouverture : pas sur « Revoir », ni en revenant en arrière.
    assert.match(source, /gate: gate && countdown !== null/);
    assert.match(source, /plan\.start === null \? 'lit' : plan\.gate \? 'gate' : 'count'/);
    // Pas de minuteur (ni tic, ni allumage) avant le clic : l'amorce tourne en phase `count` seulement.
    assert.match(source, /if \(plan\.start === null \|\| !rolling\) return undefined;/);
    assert.match(source, /const rolling = phase === 'count';/);
    // Un écran de départ sans le compte : le film (et ses animations CSS, réglées par des délais) n'est monté qu'après le clic.
    const gate = source.slice(source.indexOf('{waiting && <div className="wrapped-intro-gate"'), source.indexOf('{!waiting && <div key={`copy-${phase}`}'));
    assert.ok(gate.includes("wrappedIntro.gateTitle") && gate.includes('onClick={start}') && gate.includes("t('wrappedStory.start')"), gate);
    for (const part of ['wrapped-intro-digit', 'wrapped-intro-scene', 'wrapped-intro-flash', 'wrapped-intro-copy']) assert.ok(!gate.includes(part), part);
    assert.match(source, /\{!waiting && !done && <div className="wrapped-intro-digits">/);
    for (const part of ['scene', 'flash', 'copy']) assert.match(source, new RegExp(`\\{!waiting && [^<]*<div key=\\{\`${part}-\\$\\{phase\\}\`\\}`), part);
    // Le trait de lumière attend l'éclair, le voile et le mur la fin de l'amorce : posés plus tôt, ils
    // gardaient un calque pendant tout le compte (mémoire graphique des téléphones). Leur départ compte de là.
    assert.match(source, /\{!counting && <div key=\{`flare-\$\{phase\}`\} className="wrapped-intro-flare" style=\{fromFlash\} \/>\}/);
    assert.match(source, /\{done && <div key=\{`veil-\$\{phase\}`\} className="wrapped-intro-scrim" data-for="lit" style=\{fromLeaderGone\} \/>\}/);
    assert.match(source, /\{done && <div className="wrapped-intro-arc" style=\{fromLeaderGone\}>/);
    assert.match(source, /const fromFlash = phase === 'count' \? \{ '--intro-lit': '0s' \}/);
    assert.match(source, /const fromLeaderGone = phase === 'count' \? \{ '--intro-lit': `\$\{-LEADER_FADE\}s` \}/);
    // L'écran s'efface, puis le film entre ; jamais derrière une autre page.
    assert.match(source, /if \(!left\.current\) setPhase\('count'\);/);
    // Le clic est le geste qui ouvre le son (Safari sur iPhone l'exige à l'instant même).
    const begin = source.slice(source.indexOf('const begin = () => {'), source.indexOf('const beginRef'));
    assert.ok(begin.indexOf('sound.unlock()') >= 0 && begin.indexOf('sound.unlock()') < begin.indexOf("setPhase('count')"), begin);
    assert.ok(begin.includes('onBegin?.()') && begin.includes('if (gateTimer.current) return;'));
    const start = source.slice(source.indexOf('const start = () => {'));
    assert.ok(start.indexOf('if (waiting) begin();') > 0 && start.indexOf('if (waiting) begin();') < start.indexOf('onStart()'));
    // Espace et Entrée valent « Commencer », avant le récit (qui changerait de page).
    assert.match(source, /window\.addEventListener\('keydown', onKey, \{ capture: true \}\)/);
    // Lancée, la page le dit au récit une fois éclairée ; le bouton sert alors à ne pas attendre.
    assert.match(source, /if \(begun && !counting && present\) lit\.current\?\.\(\);/);
    assert.match(source, /t\(begun \? 'wrappedStory\.next' : 'wrappedStory\.start'\)/);
    const css = read('../src/components/wrapped/wrappedIntro.css');
    assert.match(css, /\.wrapped-intro-gate\[data-leaving=true\] \{ opacity: 0; transform: scale\(\.98\); \}/);
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    assert.ok(reduced.includes('.wrapped-intro-gate { transition: none; }'));
    for (const lang of ['fr', 'en']) {
        const intro = JSON.parse(read(`../src/i18n/locales/${lang}.json`)).wrappedIntro;
        for (const key of ['gateTitle', 'gateCaption', 'gateCaptionMuted']) assert.ok(intro[key], `${lang}.${key}`);
        assert.ok(intro.gateTitle.includes('{{year}}'), lang);
        // Deux lignes voulues : le saut du texte est gardé à l'écran.
        assert.equal(intro.gateTitle.split('\n').length, 2, lang);
    }
    assert.match(css, /\.wrapped-intro-gate-title \{[^}]*white-space: pre-line;/);
});

test('le récit : l’ouverture lancée passe seule à la suite une fois éclairée, et seulement elle', () => {
    assert.ok(WRAPPED_INTRO_HOLD_MS >= 2000 && WRAPPED_INTRO_HOLD_MS <= 4000, `${WRAPPED_INTRO_HOLD_MS} ms`);
    // Le titre finit d'entrer 1,92 s après l'éclair (boutons : +1,42 s, 0,5 s) : il reste au moins 1,5 s pour le lire.
    const intro = read('../src/components/wrapped/wrappedIntro.css');
    assert.match(intro, /\.wrapped-intro-actions \{[^}]*animation: wrapped-intro-rise \.5s var\(--intro-ease\) calc\(var\(--intro-lit\) \+ 1\.42s\) both;/);
    assert.ok(WRAPPED_INTRO_HOLD_MS >= 1920 + 1500, `${WRAPPED_INTRO_HOLD_MS} ms`);
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    assert.match(experience, /introGate=\{navigation\.id === 0\} onBegin=\{\(\) => setPlaying\(!reducedMotion\)\} onLit=\{\(\) => setIntroLit\(true\)\}/);
    assert.match(experience, /&& \(scene !== 'intro' \|\| \(introLit && navigation\.id === 0\)\);/);
    assert.match(experience, /const duration = scene === 'intro' \? WRAPPED_INTRO_HOLD_MS :/);
    // Un nouveau Wrapped (autre compte, autre année) repart sur l'écran d'attente.
    const reset = experience.slice(experience.indexOf('currentIndex.current = 0;'), experience.indexOf('}, [data]);'));
    assert.ok(reset.includes('setIntroLit(false)'), reset);
    const scenes = read('../src/components/wrapped/WrappedScenes.tsx');
    assert.match(scenes, /<WrappedIntro data=\{data\} countdown=\{introCountdown\} gate=\{introGate\} theme=\{theme\} onBegin=\{onBegin\} onLit=\{onLit\} onStart=\{onStart\} \/>/);
    // Le son ne démarre plus tout seul à l'ouverture : il part avec « Commencer ».
    const engine = read('../src/components/wrapped/useWrappedSoundEngine.ts');
    assert.ok(!engine.includes('userActivation') && !engine.includes('wrappedAudioPrimer'));
});

test('la barre du bas revient en fondu sans clignoter, et rend le focus en partant', () => {
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    assert.match(experience, /<motion\.footer \{\.\.\.WRAPPED_FRAME_ANIMATION\} ref=\{footerRef\}/);
    assert.match(experience, /scene === 'intro' && !details && footerRef\.current\?\.contains\(document\.activeElement\)\) mainRef\.current\?\.focus/);
});

test('l’ouverture n’anime que transform et opacity, et prévoit le mouvement réduit', () => {
    // Ses styles ont leur feuille : plus rien dans celle du récit.
    assert.ok(!read('../src/components/wrapped/wrapped.css').includes('wrapped-intro'));
    assert.match(read('../src/components/wrapped/WrappedIntro.tsx'), /import '\.\/wrappedIntro\.css';/);
    const css = read('../src/components/wrapped/wrappedIntro.css');
    const names = [...css.matchAll(/@keyframes (wrapped-intro-[\w-]+)/g)].map(match => match[1]);
    assert.ok(names.length >= 8, names.join(', '));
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
    for (const selector of ['.wrapped-intro-digit:last-child', '.wrapped-intro-leader', '.wrapped-intro-slot', '.wrapped-intro-fly', '.wrapped-intro-flash']) assert.ok(reduced.includes(selector), selector);
    // Rien ne s'applique hors du Wrapped, et une entrée différée reste invisible avant son heure (premier temps = état d'avant).
    for (const line of css.split(/\r?\n/)) assert.ok(!/^\s*\.wrapped-/.test(line), line);
    assert.match(css, /@keyframes wrapped-intro-flash \{ 0% \{ opacity: 0;/);
});

test('un seul arbre pour les trois temps : le tunnel ne renaît pas, il change d’allure', () => {
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    assert.ok(!source.includes('if (waiting) return'));
    assert.equal(source.split('className="wrapped-intro"').length, 2, 'une seule racine');
    // Le tunnel, la lampe et le grain restent montés du départ à la fin, sans clé ni condition.
    for (const part of ['<WrappedTunnel ref={tunnelRef} />', '<div className="wrapped-intro-lamp" />', '<div className="wrapped-intro-grain" />']) {
        const at = source.indexOf(part);
        assert.ok(at > 0 && /\n\s+$/.test(source.slice(0, at)), part);
    }
    // Son allure change par le rythme des animations CSS (pas de saut), sauf en mouvement réduit.
    assert.match(source, /const pace = waiting \? 'wait' : counting \? 'roll' : phase === 'lit' \? 'rest' : 'burst';/);
    assert.match(source, /if \(plan\.reduced \|\| !tunnel\) return undefined;/);
    assert.match(source, /setWrappedTunnelRate\(tunnel, rate\.current\)/);
    // Le tunnel est une toile : en mouvement réduit, elle ne dessine qu'une image fixe.
    assert.match(read('../src/components/wrapped/WrappedTunnel.tsx'), /if \(reduced\) draw\(0\);/);
    // Les affiches qui passent sont des enfants directs de l'élément qui porte la perspective : plus loin, Firefox les aplatit.
    assert.match(source, /className="wrapped-intro-scene">\s+\{\/\*[^*]*\*\/\}\s+\{phase !== 'lit' && !counting && !spent && flyers\.map\(\(flyer, index\) => <img /);
    const css = read('../src/components/wrapped/wrappedIntro.css');
    assert.match(css, /\.wrapped-intro-scene \{[^}]*perspective: /);
    // Le mur garde l'affiche de secours (titre) quand une image manque, sans prendre part aux vols d'affiches entre pages.
    assert.match(source, /<WrappedPoster item=\{item\} shared=\{false\}/);
});

test('tailles : des centièmes de la boîte, mesurée par le composant ; avant, ceux de la fenêtre', () => {
    const css = read('../src/components/wrapped/wrappedIntro.css');
    assert.match(css, /--iw: 1vw;\r?\n\s+--ih: 1vh;\r?\n\s+--imin: 1vmin;\r?\n\s+--imax: 1vmax;/);
    // Pas d'unités de conteneur : la hauteur de la page vient d'un flex, et `cqh` y valait zéro. Le composant mesure la boîte.
    assert.ok(!/\d(cq[whib]|cqmin|cqmax)\b/.test(css) && !css.includes('container-type'));
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    assert.match(source, /\['--iw', width\], \['--ih', height\], \['--imin', Math\.min\(width, height\)\], \['--imax', Math\.max\(width, height\)\]/);
    assert.match(source, /new ResizeObserver\(measure\)/);
    // L'écran haut ou presque carré suit le rapport de l'écran : le mur en haut, le titre en bas.
    assert.match(css, /@media \(max-aspect-ratio: 6 \/ 5\) \{/);
});

test('page plein cadre, sans barre du bas : « Commencer » la remplace', () => {
    assert.ok(WRAPPED_STAGE_SCENES.has('intro'));
    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    assert.match(experience, /\{\(details \|\| scene !== 'intro'\) && <motion\.footer/);
    // L'amorce se joue à l'ouverture et sur « Revoir », pas quand on revient en arrière.
    assert.match(experience, /introCountdown=\{navigation\.id === 0 \? 0 : navigation\.from === 'closing'/);
});

test('textes de l’ouverture en français et en anglais', () => {
    for (const lang of ['fr', 'en']) {
        const locale = JSON.parse(read(`../src/i18n/locales/${lang}.json`));
        for (const key of ['presents', 'title', 'skipTouch', 'skipClick', 'musicOn', 'musicOff', 'leaderLeft', 'leaderRight']) {
            assert.ok(typeof locale.wrappedIntro[key] === 'string' && locale.wrappedIntro[key].length > 0, `${lang}.wrappedIntro.${key}`);
        }
        for (const mode of ['community', 'explorer', 'regular', 'devoted', 'balanced']) assert.ok(locale.wrappedMotion.intro[mode], `${lang}.${mode}`);
        // Le titre dit déjà « Ton année » : la phrase du mode ne le répète pas.
        assert.ok(!locale.wrappedMotion.intro.balanced.toLowerCase().startsWith(locale.wrappedIntro.title.toLowerCase()), lang);
    }
    assert.equal(JSON.parse(read('../src/i18n/locales/fr.json')).wrappedStory.start, 'Commencer');
    // Chaque texte que le composant demande existe dans les deux langues.
    const source = read('../src/components/wrapped/WrappedIntro.tsx');
    const keys = [...source.matchAll(/'(wrapped(?:Intro|Story)\.[\w.]+)'/g)].map(match => match[1]);
    assert.ok(keys.includes('wrappedIntro.leaderLeft') && keys.includes('wrappedStory.scenes.intro'), keys.join(', '));
    for (const lang of ['fr', 'en']) {
        const locale = JSON.parse(read(`../src/i18n/locales/${lang}.json`));
        for (const key of keys) assert.equal(typeof key.split('.').reduce((node, part) => node?.[part], locale), 'string', `${lang}.${key}`);
    }
});
