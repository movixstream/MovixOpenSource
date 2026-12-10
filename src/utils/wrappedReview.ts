/**
 * Page 3.10, « la critique de presse » : le commentaire phare du membre devient
 * la citation d'une affiche de cinéma, signée de son pseudo. Calculs purs, sans
 * DOM : le texte de la citation et ses mots, l'image du titre commenté, les
 * chiffres du bandeau, le dessin des lauriers, la recherche de la plus grande
 * taille qui tient, et le minutage de l'entrée.
 */
import type { WrappedData, WrappedTopContent } from '../services/wrappedService';
import { wrappedImageUrl } from './wrappedPresentation.ts';

type WrappedCommunity = NonNullable<WrappedData['community']>;
type WrappedHighlight = NonNullable<WrappedCommunity['highlight']>;

/** Les étoiles de la citation : un habillage d'affiche, jamais une note. */
export const WRAPPED_REVIEW_STARS = 5;

/** Écran haut ou presque carré, comme le socle des pages : l'affiche du titre plutôt que sa photo large. */
export const WRAPPED_REVIEW_TALL = '(max-aspect-ratio: 6 / 5)';

const whole = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? Math.max(0, Math.round(value)) : 0;
const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Le commentaire tel que l'affiche le montre : du texte seul. Le site lit les
 * commentaires en Markdown ; ici on retire les marques sans ambiguïté (gras,
 * barré, code, liens, images) pour garder les mots, jamais un astérisque isolé
 * (« 2*3*4 » reste entier). Les retours à la ligne sont gardés, sans ligne vide,
 * et la ponctuation haute ne peut plus partir seule à la ligne suivante.
 */
export function wrappedReviewQuote(content: unknown): string {
    if (typeof content !== 'string') return '';
    return content
        .replace(/\r\n?/g, '\n')
        .replace(/!\[([^\]\n]*)\]\([^)\s]*\)/g, '$1')
        .replace(/\[([^\]\n]+)\]\((?:https?:\/\/|\/)[^)\s]*\)/g, '$1')
        .replace(/(\*\*|__|~~)(?=\S)([^\n]*?\S)\1/g, '$2')
        .replace(/`([^`\n]+)`/g, '$1')
        .replace(/^[ \t]*(?:>[ \t]?|#{1,6}[ \t]+)/gm, '')
        .replace(/[ \t]+/g, ' ')
        .replace(/ ?\n[ \n]*/g, '\n')
        .replace(/ ([!?;:»])/g, ' $1')
        .replace(/« /g, '« ')
        .trim();
}

/**
 * Le commentaire qui fait l'affiche : le commentaire phare, s'il lui reste des
 * mots. Une image seule ne fait pas une citation : l'affiche passe aux chiffres.
 */
export function wrappedReviewFeatured(community: Pick<WrappedCommunity, 'highlight'>): WrappedHighlight | null {
    const highlight = community.highlight ?? null;
    return highlight && wrappedReviewQuote(highlight.content) ? highlight : null;
}

/** Les lignes du commentaire, chacune en mots : l'affiche les pose un à un, comme du texte. */
export function wrappedReviewLines(text: string): string[][] {
    return text.split('\n').map(line => line.split(/[ \t]+/).filter(Boolean)).filter(words => words.length > 0);
}

/**
 * Un commentaire trop long est coupé après un mot entier, suivi de « … ». Après
 * un point, une virgule, un point-virgule ou deux-points, la coupe ferait
 * « toujours.… » (quatre points, vu sur capture) : elle recule alors d'un mot.
 */
export function wrappedReviewCutAfter(word: string): boolean {
    return !/[.,;:…]$/.test(word.trim());
}

/** Le pseudo qui signe la citation ; `null` quand il n'y en a pas (la signature dit alors « Toi »). */
export function wrappedReviewName(name: string | null | undefined): string | null {
    return (typeof name === 'string' ? name.replace(/\s+/g, ' ').trim() : '') || null;
}

/**
 * Le titre commenté, pour « à propos de… ». Quand TMDB ne répond pas, l'API
 * envoie « tv #136315 » à la place du titre : mieux vaut alors ne rien écrire.
 * Comme dans la citation, la ponctuation haute reste collée à son mot : dans une
 * case étroite, « Le Seigneur des anneaux : Le Retour du roi » passait à la ligne
 * juste avant ses deux-points (vu sur capture, téléphone).
 */
export function wrappedReviewSubject(item: { title?: string | null; type: string; tmdbId: number }): string | null {
    const title = typeof item.title === 'string' ? item.title.replace(/\s+/g, ' ').trim() : '';
    if (!title || title === `${item.type} #${item.tmdbId}`) return null;
    return title.replace(/ ([!?;:»])/g, ' $1').replace(/« /g, '« ');
}

export interface WrappedReviewArt {
    /** Image pour un écran large : la photo du titre si on l'a, sinon son affiche. */
    wide: string | null;
    /** Image pour un écran haut : l'affiche d'abord, elle a déjà la bonne forme. */
    tall: string | null;
}

/**
 * L'image du titre commenté. Le commentaire phare n'arrive qu'avec une affiche
 * (en hauteur) ; la photo large du même titre se retrouve dans le classement ou
 * le récit quand le membre l'a aussi regardé. `backdrop_path` est lu sur le
 * commentaire lui-même pour le jour où l'API l'enverra.
 */
export function wrappedReviewArt(
    data: Pick<WrappedData, 'topContent' | 'story'>,
    subject: { type: string; tmdbId: number; poster_path?: string | null; backdrop_path?: string | null },
): WrappedReviewArt {
    const known: WrappedTopContent[] = [
        ...(data.topContent ?? []),
        ...(data.story?.race?.items ?? []),
        ...(data.story?.eras ?? []).map(era => era.title),
        ...(data.story?.formatWinners ?? []),
    ].filter(item => item && item.type === subject.type && item.tmdbId === subject.tmdbId);
    const first = (paths: (string | null | undefined)[], size: 'w500' | 'w1280') => paths.map(path => wrappedImageUrl(path, size)).find(Boolean) ?? null;
    const backdrop = first([subject.backdrop_path, ...known.map(item => item.backdrop_path)], 'w1280');
    const poster = first([subject.poster_path, ...known.map(item => item.poster_path)], 'w500');
    return { wide: backdrop ?? poster, tall: poster ?? backdrop };
}

export type WrappedReviewCountKey = 'comments' | 'replies' | 'titles';

/** Les chiffres du bandeau, dans l'ordre de lecture ; un chiffre à zéro ne s'affiche pas. */
export function wrappedReviewCounts(community: Pick<WrappedCommunity, 'commentsPosted' | 'repliesPosted' | 'discussedTitles'>): { key: WrappedReviewCountKey; value: number }[] {
    return ([['comments', community.commentsPosted], ['replies', community.repliesPosted], ['titles', community.discussedTitles]] as const)
        .map(([key, value]) => ({ key, value: whole(value) }))
        .filter(item => item.value > 0);
}

/** Ce que le commentaire a reçu, la raison de son choix en premier ; rien à zéro. */
export function wrappedReviewEchoes(highlight: Pick<WrappedHighlight, 'reactions' | 'replies' | 'reason'>): { key: 'reactions' | 'replies'; count: number }[] {
    const echoes = ([['reactions', highlight.reactions], ['replies', highlight.replies]] as const)
        .map(([key, value]) => ({ key, count: whole(value) }))
        .filter(item => item.count > 0);
    return echoes.sort((a, b) => Number(b.key === highlight.reason) - Number(a.key === highlight.reason));
}

export interface WrappedReviewCastItem {
    key: string;
    /** `null` quand TMDB n'a pas donné le titre : son image reste au fond de l'affiche, le bandeau ne le cite pas. */
    title: string | null;
    poster: string | null;
    contributions: number;
}

/** Les titres les plus discutés, trois au plus : la distribution de l'affiche sans citation. */
export function wrappedReviewCast(community: Pick<WrappedCommunity, 'topTitles'>): WrappedReviewCastItem[] {
    return (community.topTitles ?? [])
        .filter(item => item && whole(item.contributions) > 0)
        .slice(0, 3)
        .map(item => ({ key: `${item.type}:${item.tmdbId}`, title: wrappedReviewSubject(item), poster: wrappedImageUrl(item.poster_path), contributions: whole(item.contributions) }));
}

/**
 * Les images du fond de l'affiche, que le récit demande une page avant : celle
 * du titre commenté, dans la forme de cet écran, ou les affiches des titres les
 * plus discutés quand il n'y a pas de citation.
 */
export function wrappedReviewImages(data: Pick<WrappedData, 'topContent' | 'story' | 'community'>, tall: boolean): string[] {
    const community = data.community;
    if (!community) return [];
    const featured = wrappedReviewFeatured(community);
    if (!featured) return wrappedReviewCast(community).flatMap(item => item.poster ? [item.poster] : []);
    const art = wrappedReviewArt(data, featured);
    const image = tall ? art.tall ?? art.wide : art.wide ?? art.tall;
    return image ? [image] : [];
}

/**
 * La plus grande valeur entière de `min` à `max` pour laquelle `fits` dit oui,
 * en supposant que ce qui tient à une taille tient aux plus petites. Sert deux
 * fois : la taille des lettres de la citation, puis le nombre de mots gardés
 * d'un commentaire trop long. `fits` est faux si même `min` ne tient pas.
 */
export function wrappedLargestFit(min: number, max: number, fits: (value: number) => boolean): { value: number; fits: boolean } {
    const floor = Math.max(1, Math.floor(Number.isFinite(min) ? min : 1));
    const ceiling = Math.max(floor, Math.floor(Number.isFinite(max) ? max : floor));
    if (fits(ceiling)) return { value: ceiling, fits: true };
    if (ceiling === floor || !fits(floor)) return { value: floor, fits: false };
    let low = floor, high = ceiling;
    while (high - low > 1) {
        const middle = Math.floor((low + high) / 2);
        if (fits(middle)) low = middle; else high = middle;
    }
    return { value: low, fits: true };
}

/**
 * La ligne de chaque mot, d'après la hauteur où le navigateur l'a posé : la
 * citation entre ligne par ligne, quel que soit l'endroit où le texte passe à
 * la ligne. Deux hauts à moins de `tolerance` pixels sont sur la même ligne.
 */
export function wrappedReviewLineOf(tops: readonly number[], tolerance = 2): number[] {
    let line = -1, current = Number.NEGATIVE_INFINITY;
    return tops.map(top => {
        if (line < 0 || top > current + tolerance) { line += 1; current = top; }
        return line;
    });
}

/** Écart entre deux lignes de la citation : de 30 à 80 ms, et jamais plus de 0,6 s pour tout le texte. */
export function wrappedReviewLineStep(lines: number): number {
    const count = Math.max(1, Math.round(Number.isFinite(lines) ? lines : 1));
    return round(Math.min(0.08, Math.max(0.03, 0.6 / count)));
}

export interface WrappedReviewTimes {
    /** Les lauriers se déploient, feuille après feuille. */
    crest: number;
    /** Première étoile ; les suivantes tombent tous les `starStep`. */
    stars: number;
    starStep: number;
    /** Première ligne de la citation. */
    quote: number;
    /** Signature, puis bandeau des chiffres. */
    credit: number;
    band: number;
    /** Tout est posé : l'image tient. */
    done: number;
}

/**
 * Le minutage de l'entrée, en secondes depuis l'arrivée sur la page : lauriers,
 * étoiles une à une, citation, signature, bandeau. `starsAt` peut avoir été calé
 * sur la musique ; sans étoiles (affiche sans citation), le texte vient plus tôt.
 * Tout est posé en moins de cinq secondes.
 */
export function wrappedReviewTimes(stars: number, starsAt = 1): WrappedReviewTimes {
    const count = Math.max(0, Math.round(Number.isFinite(stars) ? stars : 0));
    const first = Math.min(1.6, Math.max(0.8, Number.isFinite(starsAt) ? starsAt : 1));
    const starStep = 0.08;
    const quote = round(count ? first + (count - 1) * starStep + 0.42 : 0.85);
    const credit = round(quote + 0.78);
    const band = round(credit + 0.24);
    return { crest: 0.4, stars: round(first), starStep, quote, credit, band, done: round(band + 0.9) };
}

export interface WrappedLaurelLeaf {
    /** Pied de la feuille sur la tige, dans le repère du dessin. */
    x: number;
    y: number;
    /** Rotation en degrés, 0 = pointe vers le haut. */
    angle: number;
    /** Tracé d'une feuille posée à l'origine, pointe en haut. */
    d: string;
}

export interface WrappedLaurel {
    width: number;
    height: number;
    stem: string;
    /** Du pied de la branche à sa pointe : l'ordre dans lequel elles se déploient. */
    leaves: WrappedLaurelLeaf[];
}

/**
 * Une branche de laurier, celle de gauche : une tige en arc de cercle, des
 * feuilles par paires qui raccourcissent vers la pointe, une dernière feuille
 * au bout. La branche de droite est la même, retournée.
 */
export function wrappedLaurel(pairs = 9): WrappedLaurel {
    const width = 72, height = 132, centerX = 82, centerY = 66, radius = 62;
    const count = Math.max(2, Math.min(14, Math.round(pairs)));
    const point = (degrees: number) => {
        const angle = degrees * Math.PI / 180;
        return { x: centerX + radius * Math.cos(angle), y: centerY + radius * Math.sin(angle), tangent: Math.atan2(-Math.sin(angle), -Math.cos(angle)) * 180 / Math.PI };
    };
    // Une amande pleine : sa plus grande largeur vaut à peu près 45 % de sa longueur.
    const leaf = (length: number) => {
        const bulge = round(length * 0.3), near = round(-length * 0.26), far = round(-length * 0.74), tip = round(-length);
        return `M0 0C${bulge} ${near} ${bulge} ${far} 0 ${tip}C${-bulge} ${far} ${-bulge} ${near} 0 0Z`;
    };
    const from = 126, to = 234, leaves: WrappedLaurelLeaf[] = [];
    for (let k = 0; k < count; k++) {
        const { x, y, tangent } = point(from + (to - from) * k / (count - 1));
        const length = 21 - 7 * k / (count - 1);
        // La feuille du dehors d'abord, puis celle du dedans, un peu plus courte.
        leaves.push({ x: round(x), y: round(y), angle: round(tangent - 44), d: leaf(length) });
        leaves.push({ x: round(x), y: round(y), angle: round(tangent + 34), d: leaf(length * 0.88) });
    }
    const tip = point(240), start = point(119);
    leaves.push({ x: round(tip.x), y: round(tip.y), angle: round(tip.tangent), d: leaf(13) });
    return { width, height, stem: `M${round(start.x)} ${round(start.y)}A${radius} ${radius} 0 0 1 ${round(tip.x)} ${round(tip.y)}`, leaves };
}
