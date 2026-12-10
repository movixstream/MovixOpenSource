import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const locales = (['fr', 'en'] as const).map(lang => [lang, JSON.parse(read(`../src/i18n/locales/${lang}.json`)) as Record<string, Record<string, string>>] as const);

test('fin du récit : tous les chiffres d’abord, puis les images ; le film sur demande', () => {
    const share = read('../src/components/wrapped/WrappedShare.tsx');
    assert.match(share, /if \(view === 'film' && !failed\) return <WrappedFilm /);
    assert.match(share, /onPoster=\{\(\) => onView\('cards'\)\}/);
    // Un film qui n'a pas pu se charger laisse la place aux images, et « Mon film » le redemande.
    const fallback = share.slice(share.indexOf('useEffect(() => {'), share.indexOf('const copy = '));
    assert.ok(fallback.includes("toast.error(t('wrappedFinish.filmError'))") && fallback.includes("onView('cards')"), fallback);
    assert.match(share, /if \(failed\) reel\.retry\(\);\r?\n\s+onView\('film'\);/);
    // Redemander remet le film « en chargement » dans le même rendu : la page ne retombe pas sur l'échec d'avant.
    const hook = read('../src/components/wrapped/useWrappedFilm.ts');
    const retry = hook.slice(hook.indexOf('const retry = useCallback('), hook.indexOf('return useMemo('));
    assert.ok(retry.indexOf("status: 'loading'") > 0 && retry.indexOf("status: 'loading'") < retry.indexOf('setAttempt('), retry);

    const experience = read('../src/components/wrapped/WrappedExperience.tsx');
    // Les images d'abord, le film ne se lance que si on le demande.
    assert.match(experience, /useState<WrappedShareView>\('cards'\)/);
    // Arrivé au bout du récit en avançant, on tombe sur tous les chiffres.
    assert.match(experience, /if \(scenes\[next\] === 'closing' && way > 0\) setDetails\(true\);/);
    // Le film se prépare une page avant, une fois l'entrée de cette page finie, et se lance une fois par arrivée.
    assert.match(experience, /const filmSoon = soon\('closing'\);/);
    assert.match(experience, /else if \(closingView === 'film' && \(!transitioning \|\| scene === 'closing'\)\) setFilmWanted\(true\);/);
    assert.match(experience, /autoplay=\{filmedNavigation < 0\} onPlayed=\{\(\) => setFilmedNavigation\(navigation\.id\)\}/);
    // « Mon film » le relance, même déjà vu.
    const show = experience.slice(experience.indexOf('const showClosing = useCallback('), experience.indexOf('const openShare = '));
    assert.ok(show.includes("if (view === 'film') setFilmedNavigation(-1);") && show.includes('setClosingView(view);'), show);
    assert.match(experience, /view=\{closingView\} onView=\{showClosing\}/);
    // Une autre ambiance refait le film, qui se relance.
    assert.match(experience, /onTheme=\{id => \{ if \(id !== roomTheme\) setFilmedNavigation\(-1\); setThemeChoice\(id\); \}\}/);
    // Un nouveau Wrapped repart des images.
    const reset = experience.slice(experience.indexOf('currentIndex.current = 0;'), experience.indexOf('}, [data]);'));
    assert.ok(reset.includes('setFilmedNavigation(-1)') && reset.includes("setClosingView('cards')"), reset);
    // Vers le film, la lumière baisse ; vers l'affiche, la page s'imprime.
    assert.match(experience, /const transitionKind = pageTransition === 'print' && closingView === 'film' \? 'dim' : pageTransition;/);
});

test('le film : il se lance seul, s’enregistre en jouant, et s’arrête quand la page n’est plus devant', () => {
    const film = read('../src/components/wrapped/WrappedFilm.tsx');
    // Lancé seul à l'arrivée, après l'entrée de la page ; enregistré si le navigateur sait le faire.
    assert.match(film, /play\(\{ record: canRecord && !live\.current\.good, gesture: false, delay: ENTRANCE_MS - \(performance\.now\(\) - mountedAt\.current\) \}\);/);
    // La musique est demandée dans le geste, avant toute attente : le navigateur la laisse partir.
    const play = film.slice(film.indexOf('const play = useCallback('), film.indexOf('// La toile du film vit hors de React'));
    assert.ok(play.indexOf('live.current.sound.film(') > 0 && !play.slice(0, play.indexOf('live.current.sound.film(')).includes('await '), play);
    // Un passage remplacé ou quitté ne compte plus : ni fichier, ni « déjà vu ».
    assert.ok(play.includes('if (mine !== ticket.current) return;') && play.indexOf('if (mine !== ticket.current) return;') < play.indexOf('source.keep(outcome, options.gesture)'));
    const stop = film.slice(film.indexOf('// Tout passage s\'arrête'), film.indexOf('const share = '));
    assert.ok(stop.includes('run.current?.stop()') && stop.includes('}, [active, film]);'), stop);
    // Après un long enregistrement le geste a expiré : un second appui ouvre la feuille de partage.
    assert.match(film, /else if \(options\.then === 'share' && canShareFile\(outcome\.file\)\) toast\.success\(live\.current\.t\('wrappedFinish\.filmReady'\)\);/);
    // Un fichier sans musique ne part que si un passage lancé par un geste n'a pas fait mieux.
    assert.match(film, /const good = reel\.file && \(reel\.file\.sound \|\| reel\.gestured\) \? reel\.file : null;/);
});

test('le film : ses styles ne touchent pas la page des époques', () => {
    const css = read('../src/components/wrapped/wrapped.css');
    // « wrapped-film » est la pellicule des époques : la fin a ses propres noms.
    assert.ok(!/\.wrapped-film[\s,{.:>-]/.test(css), 'wrapped.css ne doit pas styler .wrapped-film');
    const film = read('../src/components/wrapped/WrappedFilm.tsx');
    for (const name of ['wrapped-reel', 'wrapped-reel-fold', 'wrapped-reel-fill']) {
        assert.ok(film.includes(`"${name}"`) || film.includes(`\`${name} `), `${name} dans la page`);
        assert.ok(css.includes(`.${name} `) || css.includes(`.${name}:`) || css.includes(`.${name},`), `${name} dans la feuille`);
    }
    // Les boutons sont l'unique rangée du pli : sans cela, ils partent dans une colonne à part.
    assert.match(css, /\.wrapped-reel-fold > \.wrapped-share-controls \{ grid-area: auto;/);
    // Téléphone : pliés jusqu'à la fin du premier passage, ou dès qu'on y arrive au clavier.
    assert.match(css, /\.wrapped-share\[data-settled=true\] \.wrapped-reel-fold,\r?\n\[data-wrapped-experience\] \.wrapped-reel-fold:focus-within \{ grid-template-rows: 1fr; \}/);
    assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{\r?\n\s+\[data-wrapped-experience\] \.wrapped-reel-fold \{ transition: none; \}/);
});

test('fin du récit : tous ses textes existent en français et en anglais', () => {
    const sources = ['WrappedFilm.tsx', 'WrappedShare.tsx'].map(name => read(`../src/components/wrapped/${name}`)).join('\n');
    const keys = [...new Set([...sources.matchAll(/'(wrapped(?:Finish|Story)?)\.([\w.-]+)'/g)].map(match => `${match[1]}.${match[2]}`))];
    assert.ok(keys.includes('wrappedFinish.shareFilm') && keys.includes('wrappedFinish.myPoster') && keys.includes('wrappedFinish.myFilm'), keys.join(' '));
    for (const [lang, strings] of locales) {
        for (const key of keys) {
            const [group, ...path] = key.split('.');
            const value = path.reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], strings[group]);
            const plural = path.length === 1 ? strings[group]?.[`${path[0]}_other`] : undefined;
            assert.ok((typeof value === 'string' && value.length > 0) || (typeof plural === 'string' && plural.length > 0), `${lang} ${key}`);
        }
        // Le film se partage : son bouton dit « mon », la page dit « ton ».
        assert.match(strings.wrappedFinish.shareFilm, lang === 'fr' ? /mon film/ : /my film/);
        assert.match(strings.wrappedFinish.filmCaption_other, /\{\{count\}\}/);
        // Les textes de l'ancien film de 18 secondes ne servent plus.
        for (const gone of ['moreOptions']) assert.equal(strings.wrappedFinish[gone], undefined, `${lang} ${gone}`);
        assert.equal(strings.wrappedMotion.film, undefined);
        assert.equal(strings.wrappedCinema.closingKicker, undefined);
    }
});
