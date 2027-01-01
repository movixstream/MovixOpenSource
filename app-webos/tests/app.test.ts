import './setup';
import { deepStrictEqual as same, strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { Source } from '../src/shared/types';
import { colorIndex } from '../src/app/lib/account';
import { ageOf, allows, certificationAge } from '../src/app/lib/age';
import { genresText, lengthText } from '../src/app/lib/i18n';
import * as library from '../src/app/lib/library';
import * as store from '../src/app/lib/store';
import cases from '../../tests/fixtures/sources.json';
import { playedHeight } from '../../src/utils/qualityRule';
import { byQuality, declaredHeight, extractFirst, pick, playable, Rating, toExtract } from '../src/app/lib/select';
import { isGone } from '../src/app/player/controller';
import { seekStep } from '../src/app/player/seek';
import sauts from '../../tests/fixtures/sauts.json';
import { endOfVideo } from '../src/app/player/end';
import fin from '../../tests/fixtures/fin-video.json';
import reprendre from '../../tests/fixtures/reprendre.json';
import vu from '../../tests/fixtures/vu.json';
import manuel from '../../tests/fixtures/vu-manuel.json';
import { airedEpisodes } from '../../src/components/profile/watchMarks';
import * as marks from '../src/app/lib/marks';
import { antiSpoiler, hides, toggleAntiSpoiler } from '../src/app/lib/spoiler';
import { positionToSave } from '../../src/utils/watchProgress';
import { langOf, parseSubtitles, textAt } from '../src/app/lib/subs';
import { AutoTrack, pickAutoAudio, pickAutoSubtitle } from '../../src/utils/autoTracks';
import auto from '../../tests/fixtures/sous-titres.json';
import passer from '../../tests/fixtures/passer.json';
import { applyProviderPreferences, mergeTrustedProposals } from '../../src/utils/segmentConsensus';
import { parseSkipSettings, resolveSegmentMode } from '../../src/utils/skipSegmentPrefs';
import { isLanguageMissing } from '../../src/utils/missingLanguage';

const src = (o: Partial<Source>): Source => ({ id: Math.random().toString(), provider: 'FSTREAM', label: '', language: 'VF', kind: 'hls', headers: {}, subtitles: [], ...o } as Source);

test('sous-titres : SRT, WebVTT et répliques qui se chevauchent', () => {
  const cues = parseSubtitles('1\r\n00:00:01,000 --> 00:00:04,000\r\n<i>Bonjour</i>\r\n\r\n2\r\n00:00:03,500 --> 00:00:05,000\r\nSalut\r\n');
  eq(textAt(cues, 2), 'Bonjour');
  eq(textAt(cues, 3.7), 'Bonjour\nSalut');
  eq(textAt(cues, 6), '');
  eq(parseSubtitles('WEBVTT\n\n01:02.500 --> 01:03.000 line:90%\nA &amp; B')[0].text, 'A & B');
  eq(langOf('fre'), 'fr');
  eq(langOf('fr-CA'), 'fr');
  eq(langOf('Spanish'), 'es');
  for (const x of ['und', 'mul', 'zxx', 'unk', 'mis', '', null]) eq(langOf(x), '', String(x));
});
for (const c of auto.subtitles as any[])
  test(`sous-titres d’office : ${c.name}`, () => {
    const found = pickAutoSubtitle<AutoTrack & { id: string }>(c);
    eq(found ? found.id : null, c.expected);
  });
for (const c of auto.audio) test(`son d’office : ${c.name}`, () => eq(pickAutoAudio(c.tracks, c.wanted, c.original), c.expected));
test('sources : langue voulue d’abord, sans doublon', () => {
  const all = [src({ streamUrl: 'a', language: 'VOSTFR' }), src({ streamUrl: 'b', provider: 'PURSTREAM' }), src({ streamUrl: 'c', provider: 'VODIX' }), src({ streamUrl: 'c', provider: 'LINKS' })];
  same(playable(all, 'VF').map((s) => s.streamUrl), ['c', 'b', 'a']);
  eq(playable(all, 'VOSTFR')[0].streamUrl, 'a');
  eq(pick([src({ provider: 'COFLIX', streamUrl: 'x' }), src({ streamUrl: 'y' })], false)!.streamUrl, 'y');
  // Déjà résolu par le serveur : inutile de l'extraire sur la télé.
  eq(toExtract([src({ streamUrl: 'a', embedUrl: 'e' }), src({ embedUrl: 'e' }), src({ embedUrl: 'f' })], 'VF').length, 1);
  eq(declaredHeight(src({ label: 'Vodix 2160p' })), 2160);
});
test('qualité : cas partagés entre les plateformes', () => {
  cases.order.forEach((c) => {
    const ratings: { [id: string]: Rating } = {};
    c.sources.forEach((s: any) => (ratings[s.id] = { height: s.height, missing: [], dead: s.dead }));
    const list = c.sources.map((s) => src({ id: s.id, streamUrl: s.id, language: s.language as any }));
    same(byQuality(list, ratings, 'VF', c.quality as any, c.max as any).map((s) => s.id), c.expected, c.name);
  });
  cases.extract.forEach((c) => eq(extractFirst(c.first as any, c.over, c.prefer as any, c.device as any), c.expected, c.name));
  cases.missing.forEach((c) => eq(isLanguageMissing(c.prefer, c.launched, c.known), c.expected, c.name));
  cases.hosts.forEach((c) => same(playable(c.hosts.map((host) => src({ streamUrl: host, host })), 'VF').map((s) => s.host), c.expected, c.name));
  cases.played.forEach((c) => eq(playedHeight(c.heights, c.max as any), c.expected, c.name));
});
test('âge : France d’abord, inconnu caché aux enfants', () => {
  eq(certificationAge('TV-MA'), 17);
  eq(ageOf('tv', { content_ratings: { results: [{ iso_3166_1: 'US', rating: 'TV-MA' }, { iso_3166_1: 'FR', rating: '12' }] } }), 12);
  eq(allows(12, null), false);
  eq(allows(12, 12), true);
  eq(allows(0, null), true);
});
test('reprise : dernier épisode touché, puis le suivant du même titre remplace l’ancien', async () => {
  const meta = { title: 'Série', backdrop: null, episodeName: null } as any;
  library.touch('tv', 7, 1, 2, meta);
  library.saveProgress('tv', 7, 1, 2, 300, 1000);
  same(library.resume(7), { season: 1, episode: 2 });
  // Les dates sont à la milliseconde près.
  await new Promise((r) => setTimeout(r, 5));
  library.touch('tv', 7, 1, 3, meta);
  library.saveProgress('tv', 7, 1, 3, 100, 1000);
  eq(library.continueWatching().filter((c) => c.id === 7).length, 1);
  same(library.resume(7), { season: 1, episode: 3 });
});
// Carte du serveur, d'avant toutes les lectures des cas.
const card = (key: string): library.Continue => {
  const [id, season, episode] = key.match(/\d+/g)!.map(Number);
  return { key, id, type: season ? 'tv' : 'movie', season, episode, progress: { position: 100, duration: 1000, timestamp: '2026-12-01T00:00:00Z' }, meta: null };
};
for (const c of reprendre.row as any[])
  test(`« Reprendre » : ${c.name}`, () => {
    Object.keys(store.all()).forEach((k) => store.set(k, null));
    Object.keys(c.values).forEach((k) => store.setJson(k, c.values[k]));
    same((c.server ? library.continueSince(c.server.map(card), c.readAt) : library.continueWatching()).map((x) => x.key), c.row);
    Object.keys(c.values).forEach((k) => store.set(k, null));
  });
test('« Reprendre » : retiré à la main, caché dans la rangée du serveur, de retour s’il est relu', () => {
  const at = (t: string) => ({ position: 100, duration: 1000, timestamp: t });
  library.hideLocally('movie', 901, '2026-12-02T00:00:00Z');
  eq(library.continueSince([card('progress_901')], '2026-12-03T00:00:00Z').some((x) => x.id === 901), false);
  store.setJson('progress_901', at('2026-12-02T12:00:00Z'));
  eq(library.continueSince([card('progress_901')], '2026-12-03T00:00:00Z').some((x) => x.id === 901), true);
  store.set('progress_901', null);
});
test('fin de vidéo : cas communs', () => {
  for (const c of fin) eq(endOfVideo(c.next, c.autoplay), c.expected, c.name);
});
// Règles communes à toutes les plateformes : tests/fixtures/vu.json, à la racine du dépôt.
test('vu et reprise : cas communs', () => {
  for (const c of vu.save) eq(positionToSave(c.position, c.duration, c.ended, c.creditsStart), c.saved, c.name);
  const p = (position: number | null, duration: number | null) => (position === null ? null : { position, duration: duration!, timestamp: '' });
  vu.mark.forEach((c, i) => {
    const id = 1000 + i;
    store.set('settings_disable_history', String(c.historyDisabled));
    if (c.before !== null) store.setJson(library.progressKey('tv', id, 1, 1), p(c.before, c.duration));
    library.saveProgress('tv', id, 1, 1, c.after, c.duration);
    eq(library.watched(id, 1, 1), c.marks, c.name);
    if (c.before !== null) store.setJson(library.progressKey('movie', id), p(c.before, c.duration));
    library.saveProgress('movie', id, undefined, undefined, c.after, c.duration, false, null, 'Film');
    eq(marks.isMarked({ type: 'movie', id }), c.marks, `film : ${c.name}`);
  });
  store.set('settings_disable_history', null);
  vu.badge.forEach((c, i) => {
    const id = 2000 + i;
    store.setJson(`watched_episodes_tv_${id}`, { S1E1: c.marked });
    if (c.position !== null) store.setJson(library.progressKey('tv', id, 1, 1), p(c.position, c.duration));
    eq(library.watched(id, 1, 1), c.shown, c.name);
  });
  vu.marks.forEach((c, i) => {
    store.setJson(`watched_episodes_tv_${3000 + i}`, c.marks);
    eq(library.watched(3000 + i, 1, 1), c.shown, c.name);
  });
  for (const c of vu.over) eq(library.over(p(c.position, c.duration), c.marked), c.over, c.name);
  for (const c of vu.nextUnread) {
    const list = 'airDate' in c ? [{ number: 3 }, { number: 4, airDate: c.airDate }] : [{ number: 3 }];
    eq(library.nextUnread(list, 3, c.today), c.offered, c.name);
  }
  for (const c of vu.next) {
    const show = { seasons: c.seasons.map((x) => ({ number: x.season, count: x.episodes })), lastAired: c.lastAired };
    same(library.nextEpisode(show, c.season, c.episode), c.next, c.name);
  }
});
test('reprise : dernier de la saison, puis dernier de la série', () => {
  const show = { seasons: [{ number: 1, count: 8 }, { number: 2, count: 6 }], lastAired: { season: 2, episode: 6 } };
  library.saveProgress('tv', 70, 1, 8, 1000, 1000);
  same(library.resume(70, show), { season: 2, episode: 1 });
  library.saveProgress('tv', 71, 2, 6, 1000, 1000);
  same(library.resume(71, show), { season: 2, episode: 6 });
});
test('reprise : l’épisode du compte gagne s’il est plus récent, et le suivant s’il est vu', () => {
  const show = { seasons: [{ number: 1, count: 8 }, { number: 2, count: 6 }], lastAired: { season: 2, episode: 6 } };
  const server = (season: number, episode: number, at: string, watched = false): any => ({ mediaType: 'tv', animeMode: false, estimated: true, season, episode, position: 60, duration: 1000, lastWatchedAt: at, episodes: [{ season, episode, position: 60, duration: 1000, estimated: true, watched }] });
  same(library.resume(720, show, server(1, 4, '2026-01-01T00:00:00.000Z')), { season: 1, episode: 4 });
  same(library.resume(720, show, server(1, 8, '2026-01-01T00:00:00.000Z', true)), { season: 2, episode: 1 });
  library.saveProgress('tv', 720, 1, 2, 300, 1000);
  same(library.resume(720, show, server(1, 4, '2020-01-01T00:00:00.000Z')), { season: 1, episode: 2 });
  same(library.resume(720, show, server(1, 4, '2999-01-01T00:00:00.000Z')), { season: 1, episode: 4 });
});
test('« Vu » : une marque vide, à 0 ou à faux ne compte pas', () => {
  store.setJson('watched_episodes_tv_740', { S1E1: true, s1e2: 1, S1E3: 0, S1E4: null, S1E5: '', S1E6: false });
  same([1, 2, 3, 4, 5, 6].map((e) => library.watched(740, 1, e)), [true, true, false, false, false, false]);
});
test('historique désactivé : rien dans « Reprendre »', () => {
  store.set('settings_disable_history', 'true');
  library.touch('movie', 72, undefined, undefined, { title: 'Film', backdrop: null });
  store.set('settings_disable_history', null);
  eq(library.continueWatching().some((c) => c.id === 72), false);
});
test('« Vu » à la main, « Reprendre » et anti-spoiler : cas communs', () => {
  const item: any = { ...manuel.item, type: 'tv' };
  const aired = airedEpisodes(manuel.seasons, false, manuel.now);
  const keys = ['watched_movie', 'watched_tv', 'watched_episodes_tv_7'];
  for (const c of manuel.marks as any[]) {
    keys.forEach((k) => store.set(k, c.before[k] ? JSON.stringify(c.before[k]) : null));
    if (c.episodes) marks.setEpisodes(item, c.episodes.map(([season, episode]: number[]) => ({ season, episode })), c.action === 'mark', aired, manuel.now);
    else marks.setMarked({ ...item, type: c.type }, c.action === 'mark', aired, manuel.now);
    keys.forEach((k) => same(store.json(k, null), c.after[k] || null, `${c.name} (${k})`));
  }
  keys.forEach((k) => store.set(k, null));
  manuel.hidden.forEach((c, i) => {
    if (c.hiddenAt) library.hideLocally('movie', 3000 + i, c.hiddenAt);
    eq(library.isHidden('movie', 3000 + i, c.watchedAt), c.hidden, c.name);
  });
  for (const c of manuel.spoiler) {
    store.set('anti_spoiler', c.saved && JSON.stringify(c.saved));
    eq(antiSpoiler().enabled, c.enabled, c.name);
    toggleAntiSpoiler();
    same(antiSpoiler(), c.toggled, c.name);
  }
  for (const c of manuel.hides) {
    store.setJson('anti_spoiler', c.saved);
    store.setJson('watched_episodes_tv_7', Object.fromEntries(c.watched.map((e) => [e, true])));
    eq(hides('episodeNames', 7, c.episode[0], c.episode[1]), c.hidden, c.name);
  }
  store.set('watched_episodes_tv_7', null);
  store.set('anti_spoiler', null);
});
test('lecteurs : une vidéo disparue se distingue d’un hébergeur en panne', () => {
  ['Vidara: HTTP 404', 'VOE: No M3U8 source found', 'Uqload: File was deleted'].forEach((e) => eq(isGone(e), true, e));
  ['LuluStream: HTTP 521', 'DoodStream: HTTP 403', 'timeout', null].forEach((e) => eq(isGone(e), false, String(e)));
});

const skipSettings = (value: any) => parseSkipSettings(value === null ? null : JSON.stringify(value));
for (const c of passer.mode as any[]) test(`passer, mode : ${c.name}`, () => eq(resolveSegmentMode(skipSettings(c.settings), c.kind), c.mode));
for (const c of passer.segments as any[])
  test(`passer : ${c.name}`, () => {
    const settings = skipSettings(c.settings);
    let found = applyProviderPreferences(c.segments, settings, c.duration);
    if (settings.trustPendingProposals) found = mergeTrustedProposals(found, c.community, settings, c.duration);
    eq(JSON.stringify(found.filter((s) => resolveSegmentMode(settings, s.type) !== 'off').map((s) => [s.type, s.start, s.end])), JSON.stringify(c.expected));
  });
// Mêmes cas que ProfileVisualsTest.kt (Android TV) et ProfileManagementTests.swift (Apple TV).
test('profils : la même couleur sur chaque télé', () => {
  eq(colorIndex('p1'), 0);
  eq(colorIndex('3f2504e0-4f89-41d3-9a0c-0305e82c3301'), 5);
  eq(colorIndex('1b4e28ba-2fa1-41d2-883f-0016d3cca427'), 1);
});

test('bandeau : saisons ou durée, puis deux genres', () => {
  same([lengthText('movie', 0, 165), lengthText('movie', 0, 120), lengthText('movie', 0, 42), lengthText('movie', 0, 0)], ['2h 45m', '2h', '42 min', '']);
  same([lengthText('tv', 3, 50), lengthText('tv', 1, 50), lengthText('tv', 0, 50)], ['seasons_count', 'season_one', '']);
  eq(genresText('movie', ['Science-Fiction', 'Aventure', 'Drame', 'Crime']), 'Science-Fiction, Aventure, Drame');
  eq(genresText('tv', ['Drame', 'Crime', 'Mystère']), 'Drame, Crime');
});

test('saut avec Gauche et Droite', () => sauts.forEach((c) => eq(seekStep(c.press), c.seconds, c.name)));
