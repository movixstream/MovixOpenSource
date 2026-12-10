/**
 * Ce que montre l'image partagée depuis une page du Wrapped : un libellé, une
 * valeur en grand (chiffre ou titre) et une précision. Rien d'autre que ce que
 * la page affiche déjà ; le pseudo est ajouté par l'image elle-même.
 */
import type { TFunction } from 'i18next';
import type { WrappedData } from '@/services/wrappedService';
import type { WrappedScene } from '../types/wrapped';
import {
    formatWrappedFacadeTime, wrappedFacadeClock, wrappedFacadeLevels, wrappedFacadeNamedHour, wrappedFacadePeriod, wrappedFacadePeriodShare, wrappedFacadeRecord,
    wrappedFacadeTicketNumber, wrappedFacadeTime, wrappedFacadeWeekday,
} from './wrappedFacade.ts';
import { wrappedFilmEras, type WrappedFilmEra } from './wrappedFilmStrip.ts';
import { formatWrappedDuration, wrappedDate, wrappedGenre, wrappedImageUrl, wrappedMonth, wrappedMonthInitial, wrappedPersona, wrappedTopPercent, wrappedTypeLabel } from './wrappedPresentation.ts';
import { wrappedReviewArt, wrappedReviewCounts, wrappedReviewEchoes, wrappedReviewFeatured, wrappedReviewQuote, wrappedReviewSubject, type WrappedReviewArt } from './wrappedReview.ts';
import { wrappedTrackFinish, wrappedTrackRace } from './wrappedTrack.ts';

/** Une ligne de classement : un titre ou un genre, sa précision, son affiche, sa part de 0 à 1. */
export interface WrappedPageRow {
    title: string;
    detail?: string;
    poster?: string | null;
    share?: number;
}

/** Des barres par mois ou par heure ; `peak` est le rang de la plus haute. */
export interface WrappedPageBars {
    values: number[];
    peak: number;
    labels: string[];
}

/** Une vue de la bande de pellicule : sa période, son nom en grand, sa précision, l'affiche qui l'illustre. */
export interface WrappedPageFrame {
    kicker?: string;
    title: string;
    detail?: string;
    poster?: string | null;
}

/** L'affiche de la critique : le commentaire du membre en citation de presse, ou ses chiffres s'il n'y a rien à citer. */
export interface WrappedPageQuote {
    /** Titre de l'écusson, entre les lauriers, et ce que le commentaire a reçu. */
    crest: string;
    echo?: string;
    /** La citation et ses guillemets ; `null` : les `lines` (un chiffre par ligne) font le texte de l'affiche. */
    quote: { text: string; open: string; close: string } | null;
    lines: string[];
    /** La signature, de part et d'autre du pseudo ; `me` le remplace quand le profil n'a pas de nom. */
    signature: [string, string];
    me: string;
    about?: string;
    /** Le bandeau des chiffres, sous la citation. */
    counts: { value: string; label: string }[];
    /** L'image du titre commenté, au fond de l'affiche. */
    art: WrappedReviewArt | null;
}

/** Le ticket du jour record, posé devant le cinéma. */
export interface WrappedPageTicket {
    kicker: string;
    /** Jour de la semaine, puis la date en grand et la durée regardée. */
    day: string;
    date: string;
    detail: string;
    /** La souche : « Entrée » et son numéro. */
    admit: string;
    number: string;
}

/** La façade du cinéma : ce que dit son enseigne, l'éclat de ses 24 ampoules, ses deux vitrines, le ticket. */
export interface WrappedPageFacade {
    /** L'enseigne : le petit texte, puis le grand (« Séance de », « 21 h »). */
    sign: [string, string];
    /** Éclat de l'ampoule de chaque heure, de 0 à 1 ; `peak` est l'heure préférée. */
    levels: number[];
    peak: number | null;
    posters: (string | null)[];
    ticket: WrappedPageTicket | null;
}

/** Un titre sur la piste, à la photo-finish : son couloir (0 à gauche) et son avancée, de 0 (départ) à 1 (arrivée). */
export interface WrappedPageRunner {
    title: string;
    detail: string;
    poster: string | null;
    lane: number;
    place: number;
}

/** La piste à l'arrivée : le tableau du portique, les titres dans l'ordre d'arrivée, le verdict. */
export interface WrappedPageTrack {
    /** Le tableau : le dernier mois couru et son rang (« 12 / 12 ») ; `months` : le nombre de mois courus. */
    board: [string, string];
    months: number;
    runners: WrappedPageRunner[];
    /** La phrase de la photo-finish, et l'étiquette du gagnant. */
    verdict: string;
    winner: string;
}

/**
 * Le dessin de l'image, calqué sur ce que la page montre à l'écran : les affiches
 * en éventail de l'ouverture, le panneau à palettes, les rayons du vidéoclub,
 * un classement, la bande de pellicule des époques et des
 * mois, la scène aux rideaux du quiz, l'affiche de la critique, la statuette du
 * profil, la façade du cinéma, la piste de la course.
 */
export type WrappedPageVisual =
    | { kind: 'fan'; posters: string[] }
    | { kind: 'flaps' }
    | { kind: 'rank'; rows: WrappedPageRow[] }
    | { kind: 'meter'; rows: WrappedPageRow[] }
    /** `sun` : la vue unique est celle du mois record, un soleil derrière son nom. */
    | { kind: 'strip'; frames: WrappedPageFrame[]; bars?: WrappedPageBars; sun?: boolean }
    | { kind: 'curtains'; badge: string }
    | ({ kind: 'quote' } & WrappedPageQuote)
    /** `persona` : le profil de spectateur, dont la statuette lève l'objet (absent ou inconnu : la bobine). */
    | { kind: 'statuette'; plaque: string; award: string; persona?: string | null }
    | ({ kind: 'facade' } & WrappedPageFacade)
    | ({ kind: 'track' } & WrappedPageTrack);

export interface WrappedPageFacts {
    kicker: string;
    value: string;
    caption?: string;
    /** Affiche du titre en vedette (TMDB w500). */
    poster?: string | null;
    visual?: WrappedPageVisual;
}

/**
 * Pseudo montré sur l'image : le nom du profil, sauf s'il est vide ou encore
 * le nom donné par défaut (« Profil »), qui ne dirait rien de la personne.
 */
export function wrappedShareName(name: string | null | undefined, defaults: readonly string[] = []): string | null {
    const value = name?.replace(/\s+/g, ' ').trim();
    if (!value) return null;
    const key = value.toLocaleLowerCase();
    return ['profil', 'profile', ...defaults.map(item => item.toLocaleLowerCase().trim())].includes(key) ? null : value;
}

/** Place du pseudo dans la signature traduite : l'image le pose à part, dans ses propres lettres. */
const SLOT = '\u0001';
const RAW = { escapeValue: false };
const REVIEW_LINES = { comments: 'lineComments', replies: 'lineReplies', titles: 'lineTitles' } as const;
/** Une image partagée montre quatre vues au plus : au-delà, elles seraient illisibles. */
const STRIP_FRAMES = 4;

export function wrappedPageFacts(scene: WrappedScene | 'details', data: WrappedData, t: TFunction, language: string): WrappedPageFacts {
    const year = data.year;
    const top = data.topContent[0];
    const number = (value: number) => new Intl.NumberFormat(language).format(value);
    const counted = (key: string, count: number) => t(`wrappedStage.card.${key}`, { count, n: number(count) });
    const titles = counted('titles', data.stats.uniqueTitles);
    const overview: WrappedPageFacts = { kicker: t('wrappedStage.card.closing', { year }), value: formatWrappedDuration(data.stats.totalMinutes, language), caption: titles };
    const featured = (kicker: string, item = top, caption?: string): WrappedPageFacts => item
        ? { kicker, value: item.title, caption: caption ?? formatWrappedDuration(item.minutes, language), poster: wrappedImageUrl(item.poster_path) }
        : overview;
    /** Classement de titres : dès deux titres, l'image montre la liste entière, pas seulement le premier. */
    const ranked = (facts: WrappedPageFacts, items: typeof data.topContent): WrappedPageFacts => items.length < 2 ? facts : {
        ...facts,
        visual: { kind: 'rank', rows: items.slice(0, 5).map(item => ({ title: item.title, detail: formatWrappedDuration(item.minutes, language), poster: wrappedImageUrl(item.poster_path) })) },
    };
    /** Barres : rien à dessiner sans au moins deux valeurs non nulles. */
    const bars = (values: number[], peak: number, labels: string[]): WrappedPageBars | undefined =>
        values.filter(value => value > 0).length >= 2 && peak >= 0 ? { values, peak, labels } : undefined;

    switch (scene) {
        case 'intro': {
            // L'écran dit « Ton année 2026 » ; l'image, que le membre montre aux autres, dit « Mon année ».
            const posters = data.topContent.map(item => wrappedImageUrl(item.poster_path)).filter((src): src is string => Boolean(src)).slice(0, 5);
            return { kicker: t('wrappedStage.card.introTitle'), value: String(year), caption: t('wrappedStage.card.introCaption'), visual: posters.length ? { kind: 'fan', posters } : undefined };
        }
        case 'time': {
            const percent = wrappedTopPercent(data.stats.percentile);
            return { ...overview, kicker: t('wrappedStage.card.time', { year }), caption: percent !== null ? t('wrappedStage.card.topPercent', { percent: number(percent) }) : titles, visual: { kind: 'flaps' } };
        }
        case 'timeline': {
            if (!(data.peakMonth?.minutes > 0)) return overview;
            const months = Array.from({ length: 12 }, (_, index) => data.monthlyGraph?.find(item => item.month === index + 1)?.minutes ?? 0);
            const month = wrappedMonth(data.peakMonth.month, language), duration = formatWrappedDuration(data.peakMonth.minutes, language);
            return {
                kicker: t('wrappedStage.card.timeline', { year }), value: month, caption: duration,
                // La page est une bande de pellicule : l'image montre la vue du mois record, et les douze mois dessous.
                visual: { kind: 'strip', sun: true, frames: [{ title: month.charAt(0).toLocaleUpperCase(language) + month.slice(1), detail: duration }], bars: bars(months, data.peakMonth.month - 1, months.map((_, index) => wrappedMonthInitial(index + 1, language))) },
            };
        }
        case 'genres': {
            const genres = (data.topGenres ?? []).slice(0, 5);
            const genre = genres[0];
            if (!genre) return overview;
            return {
                kicker: t('wrappedStage.card.genres', { year }), value: wrappedGenre(genre.name, t), caption: t('wrappedStage.card.genreShare', { percent: number(Math.round(genre.percent)) }),
                visual: genres.length >= 2 ? { kind: 'meter', rows: genres.map(item => ({ title: wrappedGenre(item.name, t), detail: `${number(Math.round(item.percent))} %`, share: genre.percent > 0 ? item.percent / genre.percent : 0 })) } : undefined,
            };
        }
        case 'quiz': {
            // La scène du quiz, rideau ouvert sur le n°1.
            const facts = featured(t('wrappedStage.card.favorite', { year }));
            return top ? { ...facts, visual: { kind: 'curtains', badge: t('wrappedCurtains.first') } } : facts;
        }
        case 'room':
            return featured(t('wrappedStage.card.favorite', { year }));
        case 'top-five': case 'awards':
            return ranked(featured(t('wrappedStage.card.topFive', { year }), top, data.topContent.slice(1, 5).map((item, index) => `${index + 2}. ${item.title}`).join(' · ') || undefined), data.topContent);
        case 'race': {
            const items = data.story?.race?.items ?? [];
            const kicker = t('wrappedStage.card.race', { year });
            const race = wrappedTrackRace(data), finish = race && wrappedTrackFinish(race);
            if (!race || !finish) return ranked(featured(kicker, items[0] ?? top, t('wrappedStage.card.raceWinner')), items);
            // La page est une piste : l'image montre la photo-finish, chaque affiche sur son couloir.
            const winner = finish.winner.item, count = race.months.length;
            const verdict = !finish.second ? t('wrappedTrack.finishSolo', { title: winner.title, interpolation: RAW })
                : finish.margin > 0 ? t('wrappedTrack.finish', { title: winner.title, margin: formatWrappedDuration(finish.margin, language), interpolation: RAW })
                    : t('wrappedTrack.finishTie', { title: winner.title, interpolation: RAW });
            const month = wrappedMonth(race.months[count - 1], language);
            return {
                ...featured(kicker, winner, t('wrappedStage.card.raceWinner')),
                visual: {
                    kind: 'track', board: [month.charAt(0).toLocaleUpperCase(language) + month.slice(1), t('wrappedTrack.count', { current: count, total: count })], months: count,
                    runners: race.runners.map(runner => ({
                        title: runner.item.title, detail: formatWrappedDuration(runner.minutes[runner.minutes.length - 1] ?? 0, language),
                        poster: wrappedImageUrl(runner.item.poster_path), lane: runner.lane, place: runner.positions[runner.positions.length - 1] ?? 0,
                    })),
                    verdict, winner: t('wrappedTrack.winner'),
                },
            };
        }
        case 'rhythm': {
            // La page est la façade d'un cinéma : son enseigne dit l'heure préférée, à défaut le jour record.
            const time = wrappedFacadeTime(data), record = wrappedFacadeRecord(data);
            if (!time && !record) return overview;
            const day = record ? wrappedDate(record.date, language) : '', length = record ? formatWrappedDuration(record.minutes, language) : '';
            const minutes = wrappedFacadeClock(data.listeningClock);
            const named = time && wrappedFacadeNamedHour(time);
            const hour = time ? named ? t(`wrappedFacade.${named}`) : formatWrappedFacadeTime(time, language) : '';
            const period = time ? wrappedFacadePeriod(time.hour) : null, share = period ? wrappedFacadePeriodShare(minutes, period) : null;
            const facade = {
                kind: 'facade' as const, levels: wrappedFacadeLevels(minutes, time?.hour ?? null), peak: time?.hour ?? null,
                posters: [0, 1].map(index => wrappedImageUrl(data.topContent[index]?.poster_path)),
                ticket: record ? {
                    kicker: t('wrappedStage.card.recordDay'), day: wrappedFacadeWeekday(record.date, language), date: day, detail: t('wrappedFacade.ticket.duration', { duration: length }),
                    admit: t('wrappedFacade.ticket.admit'), number: t('wrappedFacade.ticket.number', { number: wrappedFacadeTicketNumber(record.date) }),
                } : null,
            };
            if (!time) return { kicker: t('wrappedStage.card.recordDay'), value: day, caption: length, visual: { ...facade, sign: [t('wrappedFacade.recordTop'), day] } };
            return {
                kicker: t('wrappedStage.card.rhythm'), value: hour,
                caption: share !== null ? t(`wrappedStage.card.rhythmShare.${period}`, { percent: number(share) }) : record ? t('wrappedStage.card.record', { duration: length, date: day }) : undefined,
                visual: { ...facade, sign: [t('wrappedFacade.signTop'), hour] },
            };
        }
        case 'community': {
            const community = data.community;
            if (!community) return overview;
            const plain: WrappedPageFacts = {
                kicker: t('wrappedStage.card.community', { year }),
                value: counted('comments', community.commentsPosted),
                caption: [counted('replies', community.repliesPosted), counted('discussed', community.discussedTitles)].join(' · '),
            };
            const signed = t('wrappedReview.signature', { name: SLOT, interpolation: RAW });
            const at = signed.indexOf(SLOT);
            const signature: [string, string] = at < 0 ? [signed, ''] : [signed.slice(0, at), signed.slice(at + SLOT.length)];
            const counts = wrappedReviewCounts(community);
            const poster = { signature, me: t('wrappedStage.card.me'), counts: [], art: null };
            const featured = wrappedReviewFeatured(community);
            // Un spoiler ne part jamais dans une image, même dévoilé à l'écran : l'affiche passe aux chiffres.
            if (!featured || featured.isSpoiler) {
                const lines = counts.map(item => t(`wrappedReview.${REVIEW_LINES[item.key]}`, { count: item.value, n: number(item.value) }));
                return lines.length ? { ...plain, visual: { kind: 'quote', ...poster, crest: plain.kicker, quote: null, lines } } : plain;
            }
            const text = wrappedReviewQuote(featured.content).replace(/\n+/g, ' ');
            const subject = wrappedReviewSubject(featured), echo = wrappedReviewEchoes(featured)[0];
            const kicker = t('wrappedStage.card.review');
            return {
                kicker, value: text, caption: [plain.value, plain.caption].join(' · '),
                visual: {
                    kind: 'quote', ...poster, crest: kicker, lines: [],
                    echo: echo && t(echo.key === 'reactions' ? 'wrappedMotion.receivedReactions' : 'wrappedMotion.receivedReplies', { count: echo.count }),
                    quote: { text, open: t('wrappedReview.open'), close: t('wrappedReview.close') },
                    about: subject ? t('wrappedReview.aboutTitle', { title: subject, interpolation: RAW }) : undefined,
                    counts: counts.map(item => ({ value: number(item.value), label: t(`wrappedReview.${item.key}`, { count: item.value }) })),
                    art: wrappedReviewArt(data, featured),
                },
            };
        }
        case 'persona':
            // La statuette du profil, sa plaque gravée au pseudo (« Prix du spectateur » quand le profil n'a pas de nom).
            return {
                kicker: t('wrappedStage.card.persona'), value: wrappedPersona(data, t), caption: titles,
                visual: { kind: 'statuette', plaque: t('wrappedStatuette.plaqueYear', { year }), award: t('wrappedStatuette.plaqueAward'), persona: data.persona?.id ?? null },
            };
        case 'eras': {
            const eras = wrappedFilmEras(data).slice(0, STRIP_FRAMES);
            if (!eras.length) return overview;
            const label = (era: WrappedFilmEra) => (era.kind === 'genre' ? wrappedGenre(era.label, t) : wrappedTypeLabel(era.label, t)) || era.label;
            const period = (era: WrappedFilmEra) => era.fromMonth === era.toMonth ? wrappedMonth(era.fromMonth, language)
                : t('wrappedFilmStrip.eraRange', { from: wrappedMonth(era.fromMonth, language), to: wrappedMonth(era.toMonth, language) });
            const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 0 });
            return {
                kicker: t('wrappedStage.card.eras', { year }), value: eras.slice(0, 3).map(label).join(' → '), caption: titles,
                // Une vue par époque, dans l'ordre de l'année, comme sur la bande.
                visual: {
                    kind: 'strip',
                    frames: eras.map(era => ({ kicker: period(era), title: label(era), detail: t('wrappedStage.card.eraShare', { percent: percent.format(Math.round(era.share) / 100) }), poster: wrappedImageUrl(era.title?.poster_path) })),
                },
            };
        }
        default:
            return overview;
    }
}
