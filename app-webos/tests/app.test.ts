import './setup';
import { deepStrictEqual as same, strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { Source } from '../src/shared/types';
import { ageOf, allows, certificationAge } from '../src/app/lib/age';
import * as library from '../src/app/lib/library';
import * as store from '../src/app/lib/store';
import { declaredHeight, pick, playable, toExtract } from '../src/app/lib/select';
import { isGone } from '../src/app/player/controller';
import { positionToSave } from '../../src/utils/watchProgress';
import reprendre from '../../tests/fixtures/reprendre.json';
import vu from '../../tests/fixtures/vu.json';
import { langOf, parseSubtitles, textAt } from '../src/app/lib/subs';

const src = (o: Partial<Source>): Source => ({ id: Math.random().toString(), provider: 'FSTREAM', label: '', language: 'VF', kind: 'hls', headers: {}, subtitles: [], ...o } as Source);

test('sous-titres : SRT, WebVTT et répliques qui se chevauchent', () => {
  const cues = parseSubtitles('1\r\n00:00:01,000 --> 00:00:04,000\r\n<i>Bonjour</i>\r\n\r\n2\r\n00:00:03,500 --> 00:00:05,000\r\nSalut\r\n');
  eq(textAt(cues, 2), 'Bonjour');
  eq(textAt(cues, 3.7), 'Bonjour\nSalut');
  eq(textAt(cues, 6), '');
  eq(parseSubtitles('WEBVTT\n\n01:02.500 --> 01:03.000 line:90%\nA &amp; B')[0].text, 'A & B');
  eq(langOf('fre'), 'fr');
  eq(langOf('fr-CA'), 'fr');
});
test('sources : langue voulue d’abord, sans doublon', () => {
  const all = [src({ streamUrl: 'a', language: 'VOSTFR' }), src({ streamUrl: 'b', provider: 'PURSTREAM' }), src({ streamUrl: 'c', provider: 'VODIX' }), src({ streamUrl: 'c', provider: 'LINKS' })];
  same(playable(all, 'VF').map((s) => s.streamUrl), ['c', 'b', 'a']);
  eq(playable(all, 'VOSTFR')[0].streamUrl, 'a');
  eq(pick([src({ provider: 'COFLIX', streamUrl: 'x' }), src({ streamUrl: 'y' })], false)!.streamUrl, 'y');
  // Déjà résolu par le serveur : inutile de l'extraire sur la télé.
  eq(toExtract([src({ streamUrl: 'a', embedUrl: 'e' }), src({ embedUrl: 'e' }), src({ embedUrl: 'f' })], 'VF').length, 1);
  eq(declaredHeight(src({ label: 'Vodix 2160p' })), 2160);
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
test('historique désactivé : rien dans « Reprendre »', () => {
  store.set('settings_disable_history', 'true');
  library.touch('movie', 72, undefined, undefined, { title: 'Film', backdrop: null });
  store.set('settings_disable_history', null);
  eq(library.continueWatching().some((c) => c.id === 72), false);
});
test('ma liste : ajout puis retrait', () => {
  const film: any = { id: 9, type: 'movie', title: 'Film', poster: null };
  library.toggleWatchlist(film);
  eq(library.inWatchlist(film), true);
  library.toggleWatchlist(film);
  eq(library.inWatchlist(film), false);
});
test('lecteurs : une vidéo disparue se distingue d’un hébergeur en panne', () => {
  ['Vidara: HTTP 404', 'VOE: No M3U8 source found', 'Uqload: File was deleted'].forEach((e) => eq(isGone(e), true, e));
  ['LuluStream: HTTP 521', 'DoodStream: HTTP 403', 'timeout', null].forEach((e) => eq(isGone(e), false, String(e)));
});
