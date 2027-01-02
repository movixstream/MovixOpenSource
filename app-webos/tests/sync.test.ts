import './setup';
import { deepStrictEqual as same, strictEqual as eq, rejects } from 'node:assert';
import { test } from 'node:test';
import deconnexion from '../../tests/fixtures/deconnexion.json';
import refus from '../../tests/fixtures/refus.json';
import cases from '../../tests/fixtures/synchro.json';
import { isFollowed } from '../src/app/lib/followed';
import * as account from '../src/app/lib/account';
import * as library from '../src/app/lib/library';
import * as marks from '../src/app/lib/marks';
import * as store from '../src/app/lib/store';
import { SyncOp, isRefused } from '../../src/utils/syncOps';
import { merge, ops, union } from '../src/app/lib/syncMerge';

const raw = (o: any): any => {
  const out: any = {};
  Object.keys(o).forEach((k) => (out[k] = o[k] === null ? null : JSON.stringify(o[k])));
  return out;
};
for (const c of cases.merge as any[])
  test(`fusion : ${c.name}`, () => {
    const r = merge(raw(c.local), raw(c.remote), raw(c.pending));
    const got: any = {};
    Object.keys(r.apply).forEach((k) => (got[k] = r.apply[k] === null ? null : JSON.parse(r.apply[k]!)));
    same(got, c.apply);
    same(r.send, c.send);
  });
test('envoi : rien si rien n’a changé, reprise entière, clé supprimée', () => {
  same(ops('watchlist_tv', '[]', '[]'), []);
  same(ops('progress_1', '{"position":2}', '{"position":1}'), [{ op: 'set', key: 'progress_1', value: '{"position":2}' }]);
  same(ops('progress_1', null, '{"position":1}'), [{ op: 'remove', key: 'progress_1' }]);
  eq(union('{"S1E2":true}', '{"S1E1":true}'), '{"S1E1":true,"S1E2":true}');
});

// Faux serveur : une bibliothèque par profil, listes seulement.
const server: { [profile: string]: { [k: string]: any } } = {};
let down = false;
let status = 200;
let row: any[] = [];
let complete = true;
let people: any[] = [];
let poll: any = {};
let during: (() => void) | null = null;
let left: any[] = [];
/** Le prochain profil lu revient vide, comme quand le serveur n'a pas pu lire son fichier. */
let blank = false;
(globalThis as any).location = { search: '' };
(globalThis as any).fetch = async (_: string, o: any) => {
  if (down) throw new Error('réseau coupé');
  const { url, body } = JSON.parse(o.body);
  if (status !== 200 && /api\/sync$|\/a\/data$|api\/check-vip$/.test(url)) return { ok: true, json: async () => ({ status, body: '{}' }) };
  let out: any = {};
  if (url.endsWith('api/check-vip')) out = { vip: o.body.indexOf('CLE-') >= 0, expiresAt: '2030-01-01', reason: o.body.indexOf('finie') >= 0 ? 'key_expired' : undefined };
  else if (url.endsWith('api/verify-access-code')) {
    if (JSON.parse(body).code !== 'C1E-TV') return { ok: true, json: async () => ({ status: 404, body: '{"success":false}' }) };
    out = { success: true, data: { key: 'CLE-TV' } };
  }
  else if (url.endsWith('/data')) {
    const data = blank ? {} : server[url.split('/').slice(-2)[0]];
    blank = false;
    out = { data: raw(data) };
    Object.keys(data).filter(isFollowed).forEach((k) => (out.data[k] = data[k]));
  }
  else if (url.endsWith('api/sync')) {
    const b = JSON.parse(body);
    const data = server[b.profileId];
    for (const op of b.ops as SyncOp[]) {
      if (op.op === 'remove') {
        delete data[op.key];
        continue;
      }
      if (op.op === 'objPatch') {
        data[op.key] = { ...JSON.parse(data[op.key] || '{}'), ...op.delta!.set };
        op.delta!.remove.forEach((k) => delete data[op.key][k]);
        data[op.key] = JSON.stringify(data[op.key]);
        continue;
      }
      if (op.op === 'set' && isFollowed(op.key)) {
        data[op.key] = op.value;
        continue;
      }
      const list = (data[op.key] || []).filter((x: any) => !op.value || x.id !== op.value.id);
      if (op.op === 'arrayAdd') data[op.key] = list.concat(op.value);
      else if (op.op === 'arrayRemove') data[op.key] = list;
      else if (op.op === 'set' && /access_code|is_vip/.test(op.key)) data[op.key] = op.value;
      else throw new Error(`inattendu : ${op.op}`);
    }
    if (during) during();
    during = null;
    out = { leftWatchlist: left };
  } else if (url.endsWith('api/profiles')) out = { profiles: people };
  else if (url.endsWith('link/poll')) out = poll;
  else if (url.includes('history/list')) {
    const page = Number(/[?&]page=(\d+)/.exec(url)![1]);
    out = { items: row.slice(page * 50 - 50, page * 50), total: row.length };
  } else if (url.includes('history/continue')) out = { items: row, complete };
  else if (url.includes('themoviedb')) return { ok: false, status: 503, json: async () => ({}) };
  return { ok: true, json: async () => ({ status: 200, body: JSON.stringify(out) }) };
};
const film = (id: number) => ({ id, type: 'movie' });
const ids = (list: any[]) => list.map((x) => x.id).sort();
const mine = () => ids(store.json<any[]>('watchlist_movie', []));
const write = (...list: number[]) => store.setJson('watchlist_movie', list.map(film));
const link = async (list: number[]) => {
  down = false;
  status = 200;
  server.a = { watchlist_movie: list.map(film) };
  server.b = { watchlist_movie: [film(50)] };
  await account.logout();
  store.setJson('tv_account', { token: 'x.e30.x', userType: 'oauth', userId: 'u', profileId: 'a', name: '', avatar: null, age: 0 });
  await account.sync();
};

test('synchro : un film ajouté ailleurs pendant que la télé est ouverte n’est pas effacé', async () => {
  await link([1]);
  server.a.watchlist_movie.push(film(2));
  write(1, 3);
  await account.push();
  same(ids(server.a.watchlist_movie), [1, 2, 3]);
  await account.sync();
  same(mine(), [1, 2, 3]);
});
test('synchro : un envoi raté est gardé et repart', async () => {
  await link([1]);
  down = true;
  write(1, 3);
  await rejects(account.push());
  down = false;
  await account.push();
  same(ids(server.a.watchlist_movie), [1, 3]);
});
test('synchro : un titre retiré de la télé ne revient pas si le profil est lu vide une fois', async () => {
  await link([1, 2]);
  write(1);
  blank = true;
  await account.sync();
  same(ids(server.a.watchlist_movie), [1]);
  await account.sync();
  same(mine(), [1]);
});
test('synchro : une liste changée pendant l’envoi part ensuite', async () => {
  await link([1]);
  write(1, 3);
  during = () => write(3, 4);
  await account.push();
  await account.push();
  same(ids(server.a.watchlist_movie), [3, 4]);
});
test('synchro : changer de profil sans réseau ne change ni n’efface rien', async () => {
  await link([1]);
  down = true;
  write(1, 3);
  const b = { id: 'b', name: 'B', avatar: null };
  await rejects(account.switchProfile(b));
  eq(account.account()!.profileId, 'a');
  same(mine(), [1, 3]);
  down = false;
  await account.switchProfile(b);
  same(ids(server.a.watchlist_movie), [1, 3]);
  same(ids(server.b.watchlist_movie), [50]);
  same(mine(), [50]);
});
test('synchro : un titre ajouté ailleurs dans une liste perso juste avant l’envoi n’est pas perdu', async () => {
  await link([]);
  const list = (...items: number[]) => [{ id: '100', name: 'Soirée', items: items.map(film) }];
  server.a.custom_lists = list(1);
  await account.sync();
  server.a.custom_lists = list(2, 1);
  store.setJson('custom_lists', list(3, 1));
  await account.push();
  same(ids(server.a.custom_lists[0].items), [1, 2, 3]);
  same(ids(store.json<any[]>('custom_lists', [])[0].items), [1, 2, 3]);
});
test('synchro : la file d’une ancienne version de l’appli est encore envoyée', async () => {
  await link([1]);
  write(1, 3);
  store.setJson('tv_pending', ['watchlist_movie']);
  await account.push();
  same(ids(server.a.watchlist_movie), [1, 3]);
  await account.logout();
});
test('synchro : le refus de collecte est suivi, gardé si le profil revient vide, oublié sur un autre profil, inconnu avant la première lecture', async () => {
  const choice = () => store.get('privacy_data_collection');
  await link([1]);
  server.a.privacy_data_collection = false;
  await account.sync();
  eq(choice(), 'false');
  server.a = {};
  await account.sync();
  eq(choice(), 'false');
  await account.switchProfile({ id: 'b', name: 'B', avatar: null });
  eq(choice(), 'true');
  server.a = {};
  await account.switchProfile({ id: 'a', name: 'A', avatar: null });
  eq(choice(), null);
  await account.logout();
  eq(choice(), null);
});
test('historique désactivé sur le compte : ni « Vu » ni « Reprendre » sur la télé', async () => {
  const play = () => {
    library.touch('tv', 777, 1, 2, {} as any);
    library.saveProgress('tv', 777, 1, 2, 2990, 3000, true);
    return [library.watched(777, 1, 2), ids(store.json<any>('continueWatching', { tv: [] }).tv)];
  };
  await link([1]);
  server.a.settings_disable_history = true;
  await account.sync();
  same(play(), [false, []]);
  await account.logout();
  await link([1]);
  same(play(), [true, [777]]);
  await account.logout();
});
test('clé VIP : tapée sur la télé, elle rejoint le profil ; refusée, non', async () => {
  await link([1]);
  store.set('tv_vip', null);
  eq(await account.submitVip('fausse'), 'settings_vip_unknown');
  eq(await account.submitVip('finie'), 'settings_vip_expired');
  eq(server.a.access_code, undefined);
  eq(await account.submitVip('CLE-TV'), '');
  same([server.a.access_code, server.a.access_code_expires, server.a.is_vip], ['CLE-TV', '2030-01-01T00:00:00.000Z', 'true']);
});
test('clé VIP : une lettre confondue est corrigée par le serveur, et la vraie clé est gardée', async () => {
  await link([1]);
  store.set('tv_vip', null);
  eq(await account.submitVip('C1E-TV'), '');
  same([account.vipKey(), server.a.access_code], ['CLE-TV', 'CLE-TV']);
});
test('clé VIP : un profil sans clé reçoit celle de la télé, une autre clé n’est pas écrasée', async () => {
  await link([1]);
  store.setJson('tv_vip', { key: 'CLE-TV', active: true, expiresAt: null });
  server.b.access_code = 'CLE-AUTRE';
  await account.sync();
  await new Promise((r) => setTimeout(r, 20));
  eq(server.a.access_code, 'CLE-TV');
  await account.switchProfile({ id: 'b', name: 'B', avatar: null });
  await new Promise((r) => setTimeout(r, 20));
  eq(server.b.access_code, 'CLE-AUTRE');
  eq(account.vipKey(), 'CLE-TV');
  await account.logout();
  eq(store.get('tv_vip'), null);
});
test('clé VIP : supprimée, elle quitte aussi le profil, même si le serveur ne répondait pas', async () => {
  await link([1]);
  await account.submitVip('CLE-TV');
  down = true;
  eq(await account.submitVip('CLE-2'), 'settings_vip_network');
  await account.removeVip();
  down = false;
  for (let i = 0; i < 2; i++) {
    await account.sync();
    await new Promise((r) => setTimeout(r, 20));
    same([account.vip(), server.a.access_code, server.a.access_code_expires, server.a.is_vip], [null, undefined, undefined, undefined]);
  }
  // Remise sur le site ensuite : la télé la reprend.
  server.a.access_code = 'CLE-TV';
  await account.sync();
  await new Promise((r) => setTimeout(r, 20));
  eq(account.vipKey(), 'CLE-TV');
  await account.logout();
});
test('clé VIP : une vérification en retard ne la remet pas après la déconnexion', async () => {
  await link([1]);
  store.setJson('tv_vip', { key: 'CLE-TV', active: true, expiresAt: null });
  const late = [account.refreshVip(), account.submitVip('CLE-2')];
  store.set('tv_account', null);
  store.set('tv_vip', null);
  await Promise.all(late);
  eq(store.get('tv_vip'), null);
});
test('clé VIP : le serveur en panne (503) ne la désactive pas, un refus si', async () => {
  const saved = { key: 'CLE-TV', active: true, expiresAt: null };
  store.setJson('tv_vip', saved);
  status = 503;
  await account.refreshVip();
  status = 200;
  same(account.vip(), saved);
  store.setJson('tv_vip', { ...saved, key: 'finie' });
  await account.refreshVip();
  eq(account.vip()!.active, false);
  store.set('tv_vip', null);
});
for (const c of refus.refus)
  test(`envoi refusé, changement de profil : ${c.name}`, async () => {
    if (!c.status || c.status === 401) return eq(isRefused(c.status), c.dropped);
    await link([1]);
    write(1, 3);
    store.setJson('custom_lists', [{ id: '100', name: 'Soirée', items: [film(1)] }]);
    status = c.status;
    const change = account.switchProfile({ id: 'b', name: 'B', avatar: null });
    await (c.dropped ? change : rejects(change));
    eq(account.account()!.profileId, c.dropped ? 'b' : 'a');
    same(mine(), c.dropped ? [50] : [1, 3]);
    status = 200;
    await account.logout();
  });
test('déconnexion hors ligne : tout est effacé de la télé, rien sur le compte', async () => {
  await link([1]);
  down = true;
  store.set('ui_lang', 'fr');
  deconnexion.logout.forEach((c) => store.setJson(c.key, c.value));
  await account.logout();
  for (const c of deconnexion.logout) eq(store.get(c.key), null, c.name);
  eq(store.get('tv_pending'), null);
  eq(store.get('ui_lang'), 'fr');
  same(ids(server.a.watchlist_movie), [1]);
});
const halfMinuteLater = async (run: () => Promise<void>) => {
  const now = Date.now;
  Date.now = () => now() + 31000;
  await run().finally(() => (Date.now = now));
};
test('« Reprendre » : un titre retiré sur le site ne revient pas, un titre pas encore envoyé est montré', async () => {
  const progress = (minutes: number) => ({ position: 600, duration: 6000, timestamp: new Date(Date.now() + minutes * 60000).toISOString() });
  const shown = async () => (await account.continueRow()).map((c) => c.id);
  await link([1]);
  server.a.progress_7 = progress(-120);
  server.a.progress_8 = progress(-60);
  await account.sync();
  // Le plus récent retiré sur le site, puis les deux.
  row = [{ mediaType: 'movie', tmdbId: 7, title: 'Film', position: 600, duration: 6000, lastWatchedAt: server.a.progress_7.timestamp }];
  same(await shown(), [7]);
  store.setJson('progress_9', progress(1));
  same(await shown(), [9, 7]);
  store.set('progress_9', null);
  row = [];
  // Relue au plus toutes les 30 s.
  same(await shown(), [7]);
  await halfMinuteLater(async () => same(await shown(), []));
  await account.logout();
});
test('« Reprendre » : serveur en panne ou réponse incomplète, la dernière bonne rangée reste', async () => {
  await link([1]);
  row = [{ mediaType: 'tv', tmdbId: 7, season: 2, episode: 3, title: 'Série', backdropPath: '/serie.jpg', stillPath: '/episode.jpg', animeMode: true, position: 600, duration: 6000, lastWatchedAt: new Date().toISOString() }];
  const [first] = await account.continueRow();
  same([first.meta!.backdrop, first.animeMode, first.item!.title], ['/serie.jpg', true, 'Série']);
  row = [];
  complete = false;
  await halfMinuteLater(async () => same((await account.continueRow()).map((c) => c.id), [7]));
  complete = true;
  down = true;
  await halfMinuteLater(async () => same((await account.continueRow()).map((c) => c.id), [7]));
  down = false;
  await account.logout();
});
test('liaison : réponse acceptée mais incomplète, un nouveau code est demandé', async () => {
  poll = { status: 'approved', token: 'x.e30.x', userType: 'oauth', userId: 'u' };
  eq(await account.pollLink('code'), 'expired');
  eq(account.account(), null);
});
test('profil : nom et limite suivent le site, un profil supprimé est signalé même si sa bibliothèque ne répond plus', async () => {
  await link([1]);
  people = [{ id: 'a', name: 'Nouveau nom', avatar: '/avatars/x.png', ageRestriction: 12 }, { id: 'b', name: 'B' }];
  await account.profiles();
  same([account.account()!.name, account.account()!.avatar, account.account()!.age, account.profileGone()], ['Nouveau nom', '/avatars/x.png', 12, false]);
  people = people.slice(1);
  status = 404;
  await rejects(account.sync());
  await new Promise((r) => setTimeout(r, 20));
  eq(account.profileGone(), true);
  await account.switchProfile({ id: 'b', name: 'B', avatar: null });
  eq(account.profileGone(), false);
  status = 200;
  people = [];
  await account.logout();
});
test('« Vu » : écrit même si TMDB ne répond pas, sauf un épisode pas encore sorti', async () => {
  const show = { id: 7, type: 'tv' as const, title: 'Série', overview: '', poster: null, backdrop: null, year: '', rating: 0 };
  await marks.toggleEpisodes(show, 1, [{ number: 1, airDate: '2020-01-01' }, { number: 2, airDate: '2999-01-01' }, { number: 3 }], true);
  same(store.json('watched_episodes_tv_7', {}), { S1E1: true });
  eq(marks.isMarked(show), false);
  await marks.toggleEpisodes(show, 1, [{ number: 1, airDate: '2020-01-01' }], false);
  same(store.json('watched_episodes_tv_7', {}), {});
  await marks.toggleMarked(show, true);
  eq(marks.isMarked(show), true);
  await marks.toggleMarked(show, false);
  eq(marks.isMarked(show), false);
});

const b = { id: 'b', name: 'B', avatar: null };
const fresh = async (tv: () => void) => {
  await account.logout();
  ['tv_prefs', 'tv_playback', 'tv_playback_u_a', 'tv_playback_u_b', 'tv_followed', 'tv_party_name'].forEach((k) => store.set(k, null));
  tv();
};
test('réglages : le choix fait sur la télé avant la mise à jour part une fois par profil, puis le compte commande', async () => {
  await fresh(() => {
    store.setPrefs({ lang: 'en', saver: 10, accent: 'blue' });
    store.setPlayback({ version: 'VOSTFR' });
  });
  await link([1]);
  same([server.a.user_language, server.a.screensaver_enabled, server.a.screensaver_timeout, server.a.playerAutoNextEpisodePref], ['en', 'true', '600', undefined]);
  eq(JSON.parse(server.a.settings_source_priority_prefs).categories.moviesTv.languageOrder[0].id, 'vostfr');
  // Changé sur le site : suivi, même pour revenir à l'origine ou tout effacer.
  server.a.user_language = 'fr';
  server.a.screensaver_enabled = 'false';
  await account.sync();
  same([store.prefs().lang, store.prefs().saver, store.prefs().accent], ['fr', 0, 'blue']);
  delete server.a.screensaver_enabled;
  delete server.a.screensaver_timeout;
  await account.sync();
  eq(store.prefs().saver, 5);
  eq(server.a.screensaver_enabled, undefined);
  // Autre profil, jamais réglé : le choix d'avant la mise à jour, pas celui du premier.
  await account.switchProfile(b);
  await account.push();
  same([store.prefs().lang, store.prefs().saver, server.b.user_language], ['en', 10, 'en']);
  // Retour : le premier profil garde les siens, rien n'est renvoyé.
  await account.switchProfile({ id: 'a', name: 'A', avatar: null });
  await account.push();
  same([store.prefs().lang, store.prefs().saver, server.a.screensaver_enabled], ['fr', 5, undefined]);
});
test('réglages : changés sur la télé, seul leur champ part ; profil vide (panne) : gardés', async () => {
  await fresh(() => {});
  await link([1]);
  server.a.subtitleStyle = '{"version":3,"color":"#ffffff","delay":2}';
  await account.sync();
  store.setPrefs({ sub: { ...store.prefs().sub, color: 'yellow' }, autoplay: false });
  store.setPlayback({ audio: 'en', version: 'VF' });
  server.a.subtitleStyle = '{"version":3,"color":"#ffffff","delay":2,"fontFamily":"lexend"}';
  await account.push();
  same(JSON.parse(server.a.subtitleStyle), { version: 3, color: '#ffe066', delay: 2, fontFamily: 'lexend' });
  same([server.a.playerAutoNextEpisodePref, server.a.settings_source_priority_prefs], ['false', undefined]);
  const kept = server.a;
  server.a = {};
  await account.sync();
  same([store.prefs().autoplay, store.prefs().sub.color], [false, 'yellow']);
  server.a = kept;
});
test('réglages : changés après la déconnexion, ils valent pour le même profil relié de nouveau', async () => {
  await fresh(() => {});
  await link([1]);
  await account.logout();
  store.setPrefs({ autoplay: false });
  store.setPlayback({ version: 'VOSTFR' });
  store.setJson('tv_account', { token: 'x.e30.x', userType: 'oauth', userId: 'u', profileId: 'a', name: '', avatar: null, age: 0 });
  await account.sync();
  same([store.prefs().autoplay, store.playback().version], [false, 'VOSTFR']);
  eq(server.a.playerAutoNextEpisodePref, 'false');
  await account.logout();
  await fresh(() => {});
});
test('réglages : « Langue de la télé » ne suit pas le compte et n’y écrit rien ; la déconnexion garde les derniers', async () => {
  await fresh(() => {});
  await link([1]);
  server.a.user_language = 'en';
  server.a.playerAutoNextEpisodePref = 'false';
  server.a.watchPartyNickname = 'Léa';
  await account.sync();
  same([store.prefs().lang, store.partyName()], ['en', 'Léa']);
  store.setPrefs({ lang: '' });
  await account.push();
  same([store.prefs().lang, server.a.user_language], ['', 'en']);
  store.setPrefs({ lang: 'fr' });
  await account.push();
  same([store.prefs().lang, server.a.user_language], ['fr', 'fr']);
  await account.logout();
  same([store.prefs().lang, store.prefs().autoplay, store.partyName(), store.get('user_language')], ['fr', false, '', null]);
  await fresh(() => {});
});
test('« À voir » : un titre que le serveur dit commencé en part, sans rien renvoyer', async () => {
  await link([1, 2]);
  left = [{ mediaType: 'movie', tmdbId: 1 }];
  store.setJson('favorite_movie', [film(1)]);
  await account.push();
  left = [];
  same(mine(), [2]);
  same(ids(store.json<any[]>('favorite_movie', [])), [1]);
  same(Object.keys(store.json<any>('tv_pending', {})), []);
  await account.logout();
});
test('« En cours » : toutes les pages du serveur, « Retirer », puis la télé seule quand il ne répond pas', async () => {
  await link([1]);
  const at = new Date(Date.now() - 60000).toISOString();
  row = Array.from({ length: 51 }, (_x, n) => ({ mediaType: 'tv', tmdbId: 100 + n, season: 2, episode: 1, title: `Série ${n}`, position: 0, duration: 0, lastWatchedAt: at, newSeason: n === 0 }));
  const all = await account.inProgress();
  same([all.length, all[0].newSeason, all[1].newSeason], [51, true, false]);
  account.hideContinue('tv', 100);
  same((await account.inProgress()).length, 50);
  row = [];
  down = true;
  store.setJson('progress_7', { position: 300, duration: 6000, timestamp: at }); // 5 %
  store.setJson('progress_8', { position: 299, duration: 6000, timestamp: at });
  store.setJson('progress_9', { position: 3000, duration: 6000, timestamp: at });
  store.setJson('watched_movie', [film(9)]); // vu, puis relancé : il reste « Vu »
  same((await account.inProgress()).map((c) => c.id), [7]);
  down = false;
  await account.logout();
});
test('sans compte : la télé range « À voir » elle-même, et « Vu » en retire tout de suite', () => {
  store.setJson('watchlist_movie', [film(7), film(8), film(9)]);
  store.setJson('progress_7', { position: 3000, duration: 6000, timestamp: new Date().toISOString() });
  library.tidyWatchlist();
  same(mine(), [8, 9]);
  const item = { ...film(8), title: '', poster: null, backdrop: null, overview: '', year: '', rating: 0 } as any;
  marks.setMarked(item, true);
  same([mine(), marks.canWatchlist(item), marks.canWatchlist({ ...item, id: 7 }), marks.canWatchlist({ ...item, id: 10 })], [[9], false, false, true]);
  ['watchlist_movie', 'watched_movie', 'progress_7'].forEach((k) => store.set(k, null));
});
