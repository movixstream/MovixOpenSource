import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { WRAPPED_STAGE_SCENES } from '../src/utils/wrappedStage.ts';
import {
    WRAPPED_REVIEW_STARS, WRAPPED_REVIEW_TALL, wrappedLargestFit, wrappedLaurel, wrappedReviewArt, wrappedReviewCast, wrappedReviewCounts, wrappedReviewCutAfter, wrappedReviewEchoes,
    wrappedReviewFeatured, wrappedReviewImages, wrappedReviewLineOf, wrappedReviewLineStep, wrappedReviewLines, wrappedReviewName, wrappedReviewQuote, wrappedReviewSubject, wrappedReviewTimes,
} from '../src/utils/wrappedReview.ts';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
const NBSP = ' ';

test('citation : le texte du membre, sans les marques Markdown ni les lignes vides', () => {
    assert.equal(wrappedReviewQuote('  Le **twist** final m’a ~~presque~~ `retourné`.  '), 'Le twist final m’a presque retourné.');
    assert.equal(wrappedReviewQuote('Vu sur [la fiche](https://movix.example/tv/1) ![gif](https://media.example/a.gif)'), 'Vu sur la fiche gif');
    // Un astérisque seul n'est pas du gras : le calcul du membre reste entier.
    assert.equal(wrappedReviewQuote('2*3*4 = 24, et snake_case aussi'), '2*3*4 = 24, et snake_case aussi');
    // Retours à la ligne gardés, lignes vides et espaces en trop retirés.
    assert.equal(wrappedReviewQuote('Première ligne.\r\n\r\n\r\n   Deuxième   ligne.\n> citée\n# Titre'), 'Première ligne.\nDeuxième ligne.\ncitée\nTitre');
    // Jamais de HTML : les chevrons restent du texte, à afficher tels quels.
    assert.equal(wrappedReviewQuote('<b>Top</b> <script>alert(1)</script>'), '<b>Top</b> <script>alert(1)</script>');
    for (const value of [null, undefined, 42, {}, '', '   \n  ']) assert.equal(wrappedReviewQuote(value), '');
    // Une image seule ne laisse aucun mot : la page passe à l'affiche des chiffres.
    assert.equal(wrappedReviewQuote('![](https://media.example/a.gif)'), '');
});

test('citation : la ponctuation haute ne part jamais seule à la ligne', () => {
    assert.equal(wrappedReviewQuote('Incroyable ! Tu as vu ça ? « Top »'), `Incroyable${NBSP}! Tu as vu ça${NBSP}? «${NBSP}Top${NBSP}»`);
    assert.deepEqual(wrappedReviewLines(wrappedReviewQuote('Incroyable ! Vraiment')), [[`Incroyable${NBSP}!`, 'Vraiment']]);
    // Une adresse garde ses deux-points.
    assert.equal(wrappedReviewQuote('voir https://movix.example/x'), 'voir https://movix.example/x');
});

test('mots : une liste par ligne, sans mot vide', () => {
    assert.deepEqual(wrappedReviewLines('Top'), [['Top']]);
    assert.deepEqual(wrappedReviewLines('Un dîner tendu.\nLe montage est fou.'), [['Un', 'dîner', 'tendu.'], ['Le', 'montage', 'est', 'fou.']]);
    assert.deepEqual(wrappedReviewLines(''), []);
    assert.deepEqual(wrappedReviewLines(' \n a  b \n'), [['a', 'b']]);
});

test('commentaire coupé : les points de suspension ne suivent ni un point ni une virgule', () => {
    for (const word of ['depuis', 'sienne', `quoi${NBSP}?`, `Incroyable${NBSP}!`, 'fin)']) assert.equal(wrappedReviewCutAfter(word), true, word);
    for (const word of ['toujours.', 'bataille,', `rythme${NBSP}:`, `alors${NBSP};`, 'enfin…', ' voix. ']) assert.equal(wrappedReviewCutAfter(word), false, word);
});

test('signature : le pseudo nettoyé, ou rien', () => {
    assert.equal(wrappedReviewName('  Mystic   Saba '), 'Mystic Saba');
    for (const value of [null, undefined, '', '   ']) assert.equal(wrappedReviewName(value), null);
});

test('titre commenté : le faux titre de secours de l’API ne s’affiche pas', () => {
    assert.equal(wrappedReviewSubject({ title: ' The  Bear ', type: 'tv', tmdbId: 136315 }), 'The Bear');
    // La ponctuation haute ne part pas seule à la ligne suivante (case étroite du bandeau, téléphone).
    assert.equal(wrappedReviewSubject({ title: 'Dune : Deuxième partie', type: 'movie', tmdbId: 693134 }), `Dune${NBSP}: Deuxième partie`);
    assert.equal(wrappedReviewSubject({ title: 'Dune: Part Two', type: 'movie', tmdbId: 693134 }), 'Dune: Part Two');
    assert.equal(wrappedReviewSubject({ title: 'tv #136315', type: 'tv', tmdbId: 136315 }), null);
    assert.equal(wrappedReviewSubject({ title: '', type: 'movie', tmdbId: 1 }), null);
    assert.equal(wrappedReviewSubject({ title: null, type: 'movie', tmdbId: 1 }), null);
});

test('image : la photo large du titre si le membre l’a regardé, sinon son affiche', () => {
    const item = (tmdbId: number, backdrop: string | null) => ({ rank: 1, title: 'x', type: 'tv' as const, minutes: 10, hours: 0, tmdbId, poster_path: `/p${tmdbId}.jpg`, backdrop_path: backdrop });
    const data = { topContent: [item(1, '/b1.jpg'), item(2, null)], story: { race: { items: [item(3, '/b3.jpg')], months: [] }, eras: [], formatWinners: [] } };
    // Dans le classement : photo large sur PC, affiche sur téléphone.
    assert.deepEqual(wrappedReviewArt(data, { type: 'tv', tmdbId: 1, poster_path: '/h.jpg' }), { wide: 'https://image.tmdb.org/t/p/w1280/b1.jpg', tall: 'https://image.tmdb.org/t/p/w500/h.jpg' });
    // Retrouvé dans la course du récit.
    assert.equal(wrappedReviewArt(data, { type: 'tv', tmdbId: 3, poster_path: null }).wide, 'https://image.tmdb.org/t/p/w1280/b3.jpg');
    assert.equal(wrappedReviewArt(data, { type: 'tv', tmdbId: 3, poster_path: null }).tall, 'https://image.tmdb.org/t/p/w500/p3.jpg');
    // Même numéro, autre format : ce n'est pas le même titre.
    assert.deepEqual(wrappedReviewArt(data, { type: 'movie', tmdbId: 1, poster_path: '/h.jpg' }), { wide: 'https://image.tmdb.org/t/p/w500/h.jpg', tall: 'https://image.tmdb.org/t/p/w500/h.jpg' });
    // Le jour où l'API envoie la photo avec le commentaire, elle passe devant.
    assert.equal(wrappedReviewArt(data, { type: 'tv', tmdbId: 2, poster_path: '/h.jpg', backdrop_path: '/own.jpg' }).wide, 'https://image.tmdb.org/t/p/w1280/own.jpg');
    // Rien du tout, ou une adresse qui n'est pas TMDB : pas d'image, le fond dessiné prend le relais.
    assert.deepEqual(wrappedReviewArt({ topContent: [], story: null }, { type: 'tv', tmdbId: 9, poster_path: null }), { wide: null, tall: null });
    assert.deepEqual(wrappedReviewArt({ topContent: [], story: null }, { type: 'tv', tmdbId: 9, poster_path: 'https://ailleurs.example/x.jpg' }), { wide: null, tall: null });
});

test('préchargement : l’image que la page montrera, dans la forme de l’écran', () => {
    const item = (tmdbId: number, backdrop: string | null) => ({ rank: 1, title: 'x', type: 'tv' as const, minutes: 10, hours: 0, tmdbId, poster_path: `/p${tmdbId}.jpg`, backdrop_path: backdrop });
    const highlight = { id: 7, content: 'Le **montage** est fou.', createdAt: 0, isSpoiler: false, reactions: 3, replies: 1, reason: 'reactions' as const, type: 'tv' as const, tmdbId: 1, title: 'x', poster_path: '/h.jpg' };
    const topTitles = [
        { type: 'tv' as const, tmdbId: 1, title: 'a', poster_path: '/t1.jpg', contributions: 4 },
        { type: 'tv' as const, tmdbId: 2, title: 'b', poster_path: null, contributions: 2 },
        { type: 'movie' as const, tmdbId: 3, title: 'c', poster_path: '/t3.jpg', contributions: 1 },
    ];
    const community = { commentsPosted: 4, repliesPosted: 2, discussedTitles: 3, calendarTimezone: 'UTC' as const, highlight, topTitles };
    const data = { topContent: [item(1, '/b1.jpg')], story: null, community };
    // Le commentaire phare fait l'affiche : une seule image, la photo large sur PC, l'affiche sur téléphone.
    assert.equal(wrappedReviewFeatured(community), highlight);
    assert.deepEqual(wrappedReviewImages(data, false), ['https://image.tmdb.org/t/p/w1280/b1.jpg']);
    assert.deepEqual(wrappedReviewImages(data, true), ['https://image.tmdb.org/t/p/w500/h.jpg']);
    // Titre jamais regardé : pas de photo large, l'affiche sert aux deux formes d'écran.
    assert.deepEqual(wrappedReviewImages({ ...data, topContent: [] }, false), ['https://image.tmdb.org/t/p/w500/h.jpg']);
    // Un spoiler garde son image : seul son texte est caché.
    assert.deepEqual(wrappedReviewImages({ ...data, community: { ...community, highlight: { ...highlight, isSpoiler: true } } }, false), ['https://image.tmdb.org/t/p/w1280/b1.jpg']);
    // Sans citation (pas de commentaire phare, ou une image seule) : les affiches des titres les plus discutés.
    const posters = ['https://image.tmdb.org/t/p/w500/t1.jpg', 'https://image.tmdb.org/t/p/w500/t3.jpg'];
    for (const none of [null, undefined, { ...highlight, content: '![](https://media.example/a.gif)' }]) {
        assert.equal(wrappedReviewFeatured({ highlight: none }), null);
        assert.deepEqual(wrappedReviewImages({ ...data, community: { ...community, highlight: none } }, false), posters);
        assert.deepEqual(wrappedReviewImages({ ...data, community: { ...community, highlight: none } }, true), posters);
    }
    // Pas de communauté : la page n'existe pas, rien à demander.
    assert.deepEqual(wrappedReviewImages({ ...data, community: null }, false), []);
    // La requête d'écran haut est la même dans la page et dans sa feuille de style.
    assert.ok(read('../src/components/wrapped/wrappedReview.css').includes(`@media ${WRAPPED_REVIEW_TALL}`));
    assert.ok(read('../src/components/wrapped/WrappedReview.tsx').includes('media={WRAPPED_REVIEW_TALL}'));
});

test('bandeau : des entiers, dans l’ordre, sans les zéros', () => {
    assert.deepEqual(wrappedReviewCounts({ commentsPosted: 48, repliesPosted: 27, discussedTitles: 18 }), [{ key: 'comments', value: 48 }, { key: 'replies', value: 27 }, { key: 'titles', value: 18 }]);
    assert.deepEqual(wrappedReviewCounts({ commentsPosted: 1, repliesPosted: 0, discussedTitles: 1 }), [{ key: 'comments', value: 1 }, { key: 'titles', value: 1 }]);
    assert.deepEqual(wrappedReviewCounts({ commentsPosted: Number.NaN, repliesPosted: -3, discussedTitles: 2.6 }), [{ key: 'titles', value: 3 }]);
});

test('lauriers : ce que le commentaire a reçu, la raison de son choix d’abord', () => {
    assert.deepEqual(wrappedReviewEchoes({ reactions: 62, replies: 19, reason: 'reactions' }), [{ key: 'reactions', count: 62 }, { key: 'replies', count: 19 }]);
    assert.deepEqual(wrappedReviewEchoes({ reactions: 4, replies: 19, reason: 'replies' }), [{ key: 'replies', count: 19 }, { key: 'reactions', count: 4 }]);
    assert.deepEqual(wrappedReviewEchoes({ reactions: 0, replies: 1, reason: 'replies' }), [{ key: 'replies', count: 1 }]);
    assert.deepEqual(wrappedReviewEchoes({ reactions: 0, replies: 0, reason: 'reactions' }), []);
});

test('affiche sans citation : trois titres discutés au plus, sans ceux à zéro', () => {
    const cast = wrappedReviewCast({ topTitles: [
        { type: 'tv', tmdbId: 1, title: 'The Bear', poster_path: '/a.jpg', contributions: 21 },
        { type: 'anime', tmdbId: 2, title: 'anime #2', poster_path: null, contributions: 14 },
        { type: 'movie', tmdbId: 3, title: 'Dune', poster_path: '/c.jpg', contributions: 0 },
        { type: 'movie', tmdbId: 4, title: 'Inception', poster_path: '/d.jpg', contributions: 9 },
        { type: 'movie', tmdbId: 5, title: 'Whiplash', poster_path: '/e.jpg', contributions: 2 },
    ] });
    assert.deepEqual(cast, [
        { key: 'tv:1', title: 'The Bear', poster: 'https://image.tmdb.org/t/p/w500/a.jpg', contributions: 21 },
        { key: 'anime:2', title: null, poster: null, contributions: 14 },
        { key: 'movie:4', title: 'Inception', poster: 'https://image.tmdb.org/t/p/w500/d.jpg', contributions: 9 },
    ]);
    assert.deepEqual(wrappedReviewCast({ topTitles: [] }), []);
});

test('taille : la plus grande qui tient, trouvée en peu de mesures', () => {
    for (const limit of [22, 23, 57, 299, 300]) {
        let calls = 0;
        const result = wrappedLargestFit(22, 300, size => { calls += 1; return size <= limit; });
        assert.deepEqual(result, { value: limit, fits: true }, `limite ${limit}`);
        assert.ok(calls <= 11, `${calls} mesures`);
    }
    // Même la plus petite ne tient pas : le commentaire sera coupé.
    assert.deepEqual(wrappedLargestFit(22, 300, () => false), { value: 22, fits: false });
    // Bornes à l'envers ou sans valeur : jamais moins de 1, jamais de boucle.
    assert.deepEqual(wrappedLargestFit(40, 12, size => size <= 40), { value: 40, fits: true });
    assert.deepEqual(wrappedLargestFit(Number.NaN, Number.NaN, () => true), { value: 1, fits: true });
    // Coupe d'un commentaire long : le plus grand nombre de mots qui tient.
    assert.deepEqual(wrappedLargestFit(1, 159, count => count <= 73), { value: 73, fits: true });
});

test('lignes : chaque mot connaît la sienne, d’après sa hauteur', () => {
    assert.deepEqual(wrappedReviewLineOf([0, 0, 1, 96, 96.5, 192]), [0, 0, 0, 1, 1, 2]);
    assert.deepEqual(wrappedReviewLineOf([]), []);
    assert.deepEqual(wrappedReviewLineOf([12]), [0]);
    // De 30 à 80 ms entre deux lignes, 0,6 s au plus pour le texte entier.
    assert.equal(wrappedReviewLineStep(1), 0.08);
    assert.equal(wrappedReviewLineStep(4), 0.08);
    assert.equal(wrappedReviewLineStep(12), 0.05);
    assert.equal(wrappedReviewLineStep(60), 0.03);
    assert.equal(wrappedReviewLineStep(Number.NaN), 0.08);
});

test('entrée : lauriers, étoiles une à une, citation, signature, bandeau, en moins de cinq secondes', () => {
    const times = wrappedReviewTimes(WRAPPED_REVIEW_STARS);
    assert.ok(times.crest < times.stars && times.stars < times.quote && times.quote < times.credit && times.credit < times.band && times.band < times.done, JSON.stringify(times));
    assert.ok(times.starStep >= 0.03 && times.starStep <= 0.08);
    // La citation attend que la dernière étoile soit tombée.
    assert.ok(times.quote >= times.stars + (WRAPPED_REVIEW_STARS - 1) * times.starStep + 0.3);
    assert.ok(times.done <= 4, String(times.done));
    // Calée sur la musique, la première étoile peut tomber un temps plus tard : encore sous les cinq secondes.
    assert.ok(wrappedReviewTimes(WRAPPED_REVIEW_STARS, 1.5).done <= 4.6);
    assert.equal(wrappedReviewTimes(WRAPPED_REVIEW_STARS, 9).stars, 1.6);
    assert.equal(wrappedReviewTimes(WRAPPED_REVIEW_STARS, Number.NaN).stars, 1);
    // Sans citation, pas d'étoiles : le texte vient plus tôt.
    const plain = wrappedReviewTimes(0);
    assert.ok(plain.quote < times.quote && plain.done < times.done);
});

test('lauriers : des feuilles par paires, du pied à la pointe, dans le cadre du dessin', () => {
    const laurel = wrappedLaurel();
    assert.equal(laurel.leaves.length, 19);
    assert.match(laurel.stem, /^M[\d.]+ [\d.]+A62 62 0 0 1 [\d.]+ [\d.]+$/);
    for (const leaf of laurel.leaves) {
        assert.ok(leaf.x >= 0 && leaf.x <= laurel.width && leaf.y >= 0 && leaf.y <= laurel.height, JSON.stringify(leaf));
        assert.match(leaf.d, /^M0 0C[-\d. ]+C[-\d. ]+Z$/);
    }
    // Elles montent : la branche se déploie du pied vers la pointe.
    for (let k = 2; k < laurel.leaves.length; k += 2) assert.ok(laurel.leaves[k].y < laurel.leaves[k - 2].y, `feuille ${k}`);
    // Et raccourcissent : la longueur est la dernière valeur du premier arc.
    const length = (d: string) => Math.abs(Number(d.slice(0, d.indexOf('C', 5)).split(' ').at(-1)));
    assert.ok(length(laurel.leaves[0].d) > length(laurel.leaves.at(-3)!.d));
    assert.equal(wrappedLaurel(1).leaves.length, 5);
});

test('la page n’anime que transform et opacity, sans ease-in ni transition globale', () => {
    const css = read('../src/components/wrapped/wrappedReview.css');
    const names = [...css.matchAll(/@keyframes (wrapped-review-[\w-]+)/g)].map(match => match[1]);
    assert.ok(names.length >= 4, names.join(', '));
    for (const name of names) {
        const from = css.indexOf(`@keyframes ${name}`);
        let depth = 0, end = css.indexOf('{', from);
        for (let i = end; i < css.length; i++) {
            if (css[i] === '{') depth++;
            else if (css[i] === '}' && --depth === 0) { end = i; break; }
        }
        const body = css.slice(from, end);
        for (const property of new Set([...body.matchAll(/([a-z-]+)\s*:/g)].map(match => match[1]))) assert.ok(['transform', 'opacity'].includes(property), `${name} anime ${property}`);
        // Rien ne naît de rien : pas d'échelle à zéro.
        assert.doesNotMatch(body, /scale[XY]?\(\s*0\s*[,)]/, name);
    }
    assert.doesNotMatch(css, /ease-in(?!-out)/);
    assert.doesNotMatch(css, /transition(?:-property)?\s*:\s*all/);
    // Tailles en centièmes de la page, jamais en unités de fenêtre ou de conteneur.
    assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /\d(?:vw|vh|dvh|dvw|cqh|cqw|vmin|vmax)\b/);
});

test('feuille de style : tout est rangé sous la page, le survol est réservé à la souris', () => {
    const css = read('../src/components/wrapped/wrappedReview.css').replace(/\/\*[\s\S]*?\*\//g, '');
    // Chaque règle commence par la page, pour ne rien toucher ailleurs.
    const selectors = [...css.matchAll(/(?:^|[{}])\s*([^{}@]+?)\s*\{/g)].map(match => match[1].trim()).filter(selector => !/^(?:from|to|\d+%)/.test(selector));
    assert.ok(selectors.length > 30);
    for (const selector of selectors) for (const part of selector.split(/,\s*(?![^()]*\))/)) assert.ok(part.trim().startsWith('[data-wrapped-experience] .wrapped-review'), part);
    // Un survol hors de son bloc « souris » se déclencherait au toucher.
    const hover = css.indexOf('@media (hover: hover) and (pointer: fine)');
    assert.ok(hover > 0);
    assert.equal(css.slice(0, hover).includes(':hover'), false);
    const reduced = css.slice(css.lastIndexOf('@media (prefers-reduced-motion: reduce)'));
    assert.equal(reduced.includes(':hover'), false);
    // Mouvement réduit : chaque bloc animé y devient un fondu.
    for (const selector of ['.wrapped-review-leaf', '.wrapped-review-star', '.wrapped-review-word', '.wrapped-review-art', '.wrapped-review-count', '.wrapped-review-tape']) assert.ok(reduced.includes(selector), selector);
    assert.match(reduced, /animation-name: wrapped-page-on !important/);
    // L'image est sombre par elle-même : si le voile arrive après elle, aucune photo claire ne passe à l'écran.
    assert.match(css, /\.wrapped-review-art \{[^}]*filter: grayscale\(1\)[^;]*brightness\(\.[1-6]\d?\)/);
    // Le cadre de la citation ne coupe pas l'ombre des lettres au ras du texte (rectangle sombre vu sur capture).
    const frame = css.match(/\n\[data-wrapped-experience\] \.wrapped-review-frame \{([^}]*)\}/)?.[1] ?? '';
    assert.match(frame, /clip-path: inset\(calc\(-5 \* var\(--u\)\) calc\(-100 \* var\(--iw\)\)\)/);
    assert.doesNotMatch(frame, /overflow/);
    // Lecture dépliée : le défileur est masqué en haut et en bas, l'anneau de focus est donc porté par le cadre.
    assert.match(css, /\.wrapped-review-frame:has\(> \.wrapped-review-scroll:focus-visible\) \{ outline: 2px solid/);
    assert.match(css, /\[data-mode="open"\] \.wrapped-review-scroll \{[^}]*overflow: hidden auto;[^}]*mask-image:/);
    // Le fondu du bas fait une ligne de haut (il annonce la suite) ; la marge du bas, de la même hauteur, laisse la dernière ligne en sortir.
    const reader = css.match(/\[data-mode="open"\] \.wrapped-review-scroll \{([^}]*)\}/)?.[1] ?? '';
    assert.match(reader, /padding: \.9em var\(--u\) calc\(1\.6 \* var\(--review-read\)\);/);
    assert.match(reader, /\n\s*mask-image: linear-gradient\(180deg, transparent, #000 \.9em, #000 calc\(100% - 1\.6 \* var\(--review-read\)\), transparent\);/);
    // Texte centré puis coupé : une marge intérieure garde la place des points de suspension (dernier point rogné, vu sur capture).
    for (const block of ['about', 'cast-title']) assert.match(css, new RegExp(`\\n\\[data-wrapped-experience\\] \\.wrapped-review-${block} \\{[^}]*-webkit-line-clamp: 2;[^}]*padding: 0 \\.5em;`), block);
    // Écran bas (téléphone couché) : le bouton passe à côté du texte, le cadre garde la hauteur que le composant mesure.
    const low = css.slice(css.indexOf('@media (max-height: 480px) and (min-aspect-ratio: 6 / 5)'), css.indexOf('@media (hover: hover)'));
    assert.match(low, /\.wrapped-review-zone \{[^}]*flex-direction: row/);
    assert.match(low, /\.wrapped-review-frame,\s*\[data-wrapped-experience\] \.wrapped-review-veil \{ align-self: stretch; \}/);
});

test('composant : une vraie citation, des étoiles muettes, jamais de HTML ni de note', () => {
    const component = read('../src/components/wrapped/WrappedReview.tsx');
    assert.match(component, /<blockquote/);
    assert.match(component, /<h2 /);
    assert.match(component, /role="status"/);
    // Le commentaire est posé comme du texte, mot à mot.
    assert.doesNotMatch(component, /dangerouslySetInnerHTML|innerHTML/);
    // Un lecteur d'écran l'entend d'une traite ; la composition mot à mot lui est cachée.
    assert.match(component, /<span className="sr-only">\{spoken\}<\/span>/);
    assert.match(component, /<span data-words="" aria-hidden="true">/);
    // Les étoiles habillent la citation : aucune note chiffrée, aucun nom lu à voix haute.
    assert.match(component, /className="wrapped-review-stars" aria-hidden="true"/);
    assert.doesNotMatch(component, /role="img"|sur 5|out of 5|\b[0-5](?:[.,]\d)? ?\/ ?5\b/);
    // Les deux comportements de l'ancienne page : spoiler masqué, commentaire long à déplier.
    assert.match(component, /wrappedMotion\.revealSpoiler/);
    assert.match(component, /wrappedMotion\.readComment/);
    assert.match(component, /aria-expanded=/);
    assert.match(component, /onExplore\(true\)/);
    // Seule une citation se coupe : les chiffres de l'affiche sans citation n'ont jamais de bouton « lire en entier ».
    assert.match(component, /!best\.fits && mode === 'fit' && quoted/);
    // La coupe d'un commentaire long recule d'un mot plutôt que de poser « … » après un point ou une virgule.
    assert.match(component, /!wrappedReviewCutAfter\(words\[kept - 1\]\.textContent \?\? ''\)/);
    // Lecture ouverte au clavier : le focus passe au texte qui défile, hors de portée des flèches du récit.
    assert.match(component, /className="wrapped-review-scroll" \{\.\.\.reading\}/);
    assert.match(component, /focusReading\.current = next === 'open' && event\.detail === 0/);
    assert.match(component, /'data-wrapped-interactive': ''/);
    // Affiche sans citation : le bandeau ne cite que les titres dont on connaît le nom.
    assert.match(component, /const billed = useMemo\(\(\) => cast\.filter\(item => item\.title !== null\), \[cast\]\)/);
    assert.match(component, /billed\.length > 0 && <div className="wrapped-review-band"/);
    // Page plein cadre : le socle pose le texte hors des barres.
    assert.match(component, /<WrappedPage name="review"/);
    assert.ok(WRAPPED_STAGE_SCENES.has('community'));
    // Les fichiers de l'ancienne page, encore lus par « détails », restent en place.
    for (const file of ['WrappedCommunity.tsx', 'WrappedComment.tsx']) assert.ok(read(`../src/components/wrapped/${file}`).length > 0, file);
});

test('textes de la page en français et en anglais', () => {
    for (const lang of ['fr', 'en']) {
        const all = JSON.parse(read(`../src/i18n/locales/${lang}.json`));
        const locale = all.wrappedReview;
        for (const key of ['title', 'plainTitle', 'open', 'close', 'signature', 'you', 'about', 'aboutTitle', 'aboutDate', 'revealed', 'spoiler', 'fullLabel', 'bandLabel']) {
            assert.ok(typeof locale[key] === 'string' && locale[key].length > 0, `${lang}.${key}`);
        }
        for (const key of ['comments', 'replies', 'titles', 'lineComments', 'lineReplies', 'lineTitles', 'cast']) for (const form of ['one', 'other']) assert.ok(locale[`${key}_${form}`], `${lang}.${key}_${form}`);
        for (const key of ['lineComments', 'lineReplies', 'lineTitles']) for (const form of ['one', 'other']) assert.match(locale[`${key}_${form}`], /^\{\{n\}\} .+\.$/);
        assert.match(locale.signature, /\{\{name\}\}/);
        assert.match(locale.about, /\{\{title\}\}.*\{\{date\}\}/);
        // Titres courts, finis par un point, composés sur deux lignes au plus (le retour à la ligne est dans le texte).
        for (const key of ['title', 'plainTitle']) {
            assert.match(locale[key], /\.$/);
            assert.ok(locale[key].split('\n').length <= 2 && locale[key].split('\n').every((line: string) => line.trim() === line && line.length > 0), `${lang}.${key}`);
        }
        // Les textes repris de l'ancienne page existent toujours.
        for (const key of ['revealSpoiler', 'readComment', 'less', 'receivedReactions_one', 'receivedReactions_other', 'receivedReplies_one', 'receivedReplies_other']) assert.ok(all.wrappedMotion[key], `${lang}.wrappedMotion.${key}`);
        for (const form of ['one', 'other']) assert.ok(all.wrappedCinema[`contributions_${form}`], `${lang}.wrappedCinema.contributions_${form}`);
    }
    // Guillemets français avec leur espace insécable, guillemets anglais collés.
    const fr = JSON.parse(read('../src/i18n/locales/fr.json')).wrappedReview, en = JSON.parse(read('../src/i18n/locales/en.json')).wrappedReview;
    assert.equal(fr.open, `«${NBSP}`);
    assert.equal(fr.close, `${NBSP}»`);
    assert.equal(en.open, '“');
    assert.equal(en.close, '”');
});
