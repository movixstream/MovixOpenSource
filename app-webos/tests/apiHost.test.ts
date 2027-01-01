import { deepStrictEqual as same, rejects, strictEqual as eq } from 'node:assert';
import { afterEach, test } from 'node:test';
import { Readable } from 'stream';
import { ApiHostResolver } from '../src/service/apiHost';
import { Transport, fetchAll, setUrlRewriter, text } from '../src/service/http';

const KEY = { 'x-access-key': 'cle-essai' };
const list = (domains: string[]) => JSON.stringify({ active: domains.map((d) => ({ url: `https://${d}` })) });

/** Faux réseau : les hôtes de [moved] redirigent vers ailleurs.test, ceux de [good] répondent, les autres sont injoignables. */
function network(moved: string[], good: string[], status = 302, active = ['movix.miami', 'movix.luxe']) {
  const seen: string[] = [];
  const transport: Transport = async (u, method, headers, body) => {
    if (headers['x-access-key'] || headers.Authorization || body) seen.push(u.hostname);
    const answer = (code: number, content = '', extra: Array<[string, string]> = []) => ({ status: code, statusText: '', headers: extra, body: Readable.from([Buffer.from(content)]) });
    if (u.href === 'https://movix.online/address.json') return answer(200, list(active));
    if (moved.indexOf(u.hostname) >= 0) return answer(status, '', [['location', 'https://ailleurs.test/']]);
    if (u.hostname === 'ailleurs.test') return answer(200, 'ailleurs');
    if (good.indexOf(u.hostname) < 0) throw new Error('injoignable');
    if (u.pathname === '/ancien') return answer(302, '', [['location', '/nouveau']]);
    return answer(200, method === 'HEAD' ? '' : `ok ${u.pathname}`);
  };
  const saved: string[] = [];
  const use = (kept: string | null) => {
    const hosts = new ApiHostResolver(kept, (h) => saved.push(h), transport);
    setUrlRewriter(hosts);
    return hosts;
  };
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
test('un domaine qui renvoie ailleurs n’est jamais retenu, même s’ils le font tous', async () => {
  const net = network(['api.movix.miami', 'api.movix.luxe'], []);
  net.use('api.movix.miami');
  await rejects(net.call(KEY));
  eq(net.seen.indexOf('ailleurs.test'), -1);
  same(net.saved, ['api.movix.men']);
});
test('adresse inconnue : proposée, jamais utilisée avant l’accord', async () => {
  const net = network([], ['api.movix.luxe', 'api.inconnu.test'], 302, ['inconnu.test']);
  const hosts = net.use('api.inconnu.test');
  eq(await net.call(KEY), 'ok /api/check-vip');
  same(net.seen, ['api.movix.luxe']);
  eq(hosts.proposed, 'inconnu.test');
  eq(await hosts.site(), null);
  hosts.trust(['inconnu.test']);
  eq(hosts.proposed, null);
  eq(await net.call(KEY), 'ok /api/check-vip');
  same(net.seen, ['api.movix.luxe', 'api.inconnu.test']);
});
test('adresse inconnue : rien n’est proposé tant qu’une adresse connue est annoncée', async () => {
  const net = network([], ['api.movix.luxe', 'api.inconnu.test'], 302, ['inconnu.test', 'movix.luxe']);
  const hosts = net.use(null);
  await net.call(KEY);
  eq(hosts.proposed, null);
  same(net.seen, ['api.movix.luxe']);
});
test('une redirection sur le même domaine est suivie avec la clé', async () => {
  const net = network([], ['api.movix.luxe']);
  net.use('api.movix.luxe');
  eq(await net.call(KEY, 'ancien'), 'ok /nouveau');
  same(net.seen, ['api.movix.luxe', 'api.movix.luxe']);
});
