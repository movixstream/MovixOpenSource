import './setup';
import { deepStrictEqual as same, strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { Source } from '../src/shared/types';
import { ageOf, allows, certificationAge } from '../src/app/lib/age';
import * as library from '../src/app/lib/library';
import cases from '../../tests/fixtures/sources.json';
import { playedHeight } from '../../src/utils/qualityRule';
import { byQuality, declaredHeight, extractFirst, pick, playable, Rating, toExtract } from '../src/app/lib/select';
import { isGone } from '../src/app/player/controller';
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
test('qualité : cas partagés entre les plateformes', () => {
  cases.order.forEach((c) => {
    const ratings: { [id: string]: Rating } = {};
    c.sources.forEach((s: any) => (ratings[s.id] = { height: s.height, missing: [], dead: s.dead }));
    const list = c.sources.map((s) => src({ id: s.id, streamUrl: s.id, language: s.language as any }));
    same(byQuality(list, ratings, 'VF', c.quality as any, c.max as any).map((s) => s.id), c.expected, c.name);
  });
  cases.extract.forEach((c) => eq(extractFirst(c.first as any, c.over, c.prefer as any, c.device as any), c.expected, c.name));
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
