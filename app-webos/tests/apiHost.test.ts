import { deepStrictEqual as same, rejects, strictEqual as eq } from 'node:assert';
import { afterEach, test } from 'node:test';
import { Readable } from 'stream';
import { ApiHostResolver } from '../src/service/apiHost';
import { Transport, fetchAll, setUrlRewriter, text } from '../src/service/http';

const KEY = { 'x-access-key': 'cle-essai' };
const ACTIVE = JSON.stringify({ primary: { url: 'https://movix.miami' }, active: [{ url: 'https://movix.luxe' }] });

/** Faux réseau : les hôtes de [moved] redirigent vers ailleurs.test, ceux de [good] répondent, les autres sont injoignables. */
function network(moved: string[], good: string[], status = 302) {
  const seen: string[] = [];
  const transport: Transport = async (u, method, headers, body) => {
    if (headers['x-access-key'] || headers.Authorization || body) seen.push(u.hostname);
    const answer = (code: number, content = '', extra: Array<[string, string]> = []) => ({ status: code, statusText: '', headers: extra, body: Readable.from([Buffer.from(content)]) });
    if (u.href === 'https://movix.online/address.json') return answer(200, ACTIVE);
    if (moved.indexOf(u.hostname) >= 0) return answer(status, '', [['location', 'https://ailleurs.test/']]);
    if (u.hostname === 'ailleurs.test') return answer(200, 'ailleurs');
    if (good.indexOf(u.hostname) < 0) throw new Error('injoignable');
    if (u.pathname === '/ancien') return answer(302, '', [['location', '/nouveau']]);
    return answer(200, method === 'HEAD' ? '' : `ok ${u.pathname}`);
  };
  const saved: string[] = [];
  const use = (kept: string | null) => setUrlRewriter(new ApiHostResolver(kept, (h) => saved.push(h), transport));
  const call = async (headers = {}, path = 'api/check-vip', body: string | null = null) =>
    text(await fetchAll({ url: `https://api.movix.men/${path}`, method: body ? 'POST' : 'GET', headers, body }, undefined, transport));
  return { seen, saved, use, call };
}
afterEach(() => setUrlRewriter(null));

test('un domaine qui redirige ailleurs est remplacé, sans y envoyer la clé, le jeton ni le code de liaison', async () => {
  const calls: Array<[any, string | null]> = [[KEY, null], [{ Authorization: 'Bearer essai' }, null], [{}, '{"deviceCode":"essai"}']];
  for (const [headers, body] of calls) {
    const net = network(['api.movix.miami'], ['api.movix.luxe'], 307);
    net.use('api.movix.miami');
    eq(await net.call(headers, 'api/x', body), 'ok /api/x');
    same(net.seen, ['api.movix.miami', 'api.movix.luxe']);
    same(net.saved, ['api.movix.luxe']);
  }
});
test('la recherche écarte un domaine qui redirige ailleurs', async () => {
  const net = network(['api.movix.miami'], ['api.movix.luxe']);
  net.use(null);
  eq(await net.call(KEY), 'ok /api/check-vip');
  same(net.seen, ['api.movix.luxe']);
});
test('tous redirigent : un seul nouvel essai, et la clé ne va jamais ailleurs', async () => {
  const net = network(['api.movix.miami', 'api.movix.luxe'], []);
  net.use('api.movix.miami');
  await rejects(net.call(KEY));
  same(net.seen, ['api.movix.miami', 'api.movix.luxe']);
});
test('seul domaine : gardé pour les appels sans clé', async () => {
  const net = network(['api.movix.miami'], []);
  net.use('api.movix.miami');
  await rejects(net.call(KEY));
  same(net.seen, ['api.movix.miami']);
  same(net.saved, ['api.movix.miami']);
  eq(await net.call(), 'ailleurs');
});
test('une redirection sur le même domaine est suivie avec la clé', async () => {
  const net = network([], ['api.movix.luxe']);
  net.use('api.movix.luxe');
  eq(await net.call(KEY, 'ancien'), 'ok /nouveau');
  same(net.seen, ['api.movix.luxe', 'api.movix.luxe']);
});
