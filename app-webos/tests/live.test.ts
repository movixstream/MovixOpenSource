import './setup';
import { deepStrictEqual as same } from 'node:assert';
import { test } from 'node:test';
import cases from '../../tests/fixtures/tv-direct.json';
import * as live from '../src/app/lib/live';
import * as store from '../src/app/lib/store';

const KEY = 'live_tv_favorite_channels';
const channel = (c: any): live.Channel => ({ logo: null, genre: null, catalog: null, event: null, playable: true, ...c, servers: (c.servers || []).map((id: string) => ({ id, label: '' })) });

for (const c of cases.catalogs) test(c.name, () => same(live.catalogs(c.answer, c.vip).map((x) => x.id), c.expected));
for (const c of cases.channels) test(c.name, () => same(live.channels(c.answer, c.catalog), c.expected));
for (const c of cases.streams) test(c.name, () => same(live.streams(c.answer), c.expected));
for (const c of cases.search) test(c.name, () => same(live.search(c.names.map((name) => ({ ...channel({ id: name, name }), servers: (c.servers || []).map((s) => ({ id: s, label: '', name: s })) })), c.query).map((x) => x.name), c.expected));
for (const c of cases.genres) test(c.name, () => same(live.genres(c.genres.map((genre, i) => channel({ id: String(i), name: 'x', genre }))), c.expected));
for (const c of cases.toggleFavorite)
  test(c.name, () => {
    store.setJson(KEY, c.before);
    live.toggleFavorite(channel(c.channel), new Date(c.now));
    same(store.json(KEY, null), c.expected);
  });
for (const c of cases.favorites)
  test(c.name, () => {
    store.setJson(KEY, c.saved);
    same(live.favorites(c.channels.map(channel)).map((x) => ({ id: x.id, servers: x.servers.map((s) => s.id) })), c.expected);
  });
