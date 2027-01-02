import { deepStrictEqual as same, ok, strictEqual as eq } from 'node:assert';
import { test } from 'node:test';
import { rewritePlaylist } from '../src/service/media';
import { trailerPage } from '../src/service/server';
import { fstream, purstream } from '../src/service/parsers';
import { hasVodixBlocks, pngPayloadOffset } from '../src/service/unwrap';

const target = (line: string) => Buffer.from(line.split('/').pop()!.replace('.m3u8', ''), 'base64').toString();

test('playlist : toutes les adresses passent par le relais', () => {
  const out = rewritePlaylist('#EXTM3U\n#EXT-X-KEY:METHOD=AES-128,URI="k.bin"\n#EXTINF:4,\n../b/1.ts?x=1\n', 'https://h.tld/a/i.m3u8', '/j/m/1').split('\n');
  ok(/URI="\/j\/m\/1\/s\//.test(out[1]));
  ok(out[3].indexOf('/j/m/1/s/') === 0);
  eq(target(out[3]), 'https://h.tld/b/1.ts?x=1');
});
test('playlist maîtresse : variantes et pistes restent des playlists', () => {
  const out = rewritePlaylist('#EXTM3U\n#EXT-X-MEDIA:TYPE=AUDIO,URI="fr.m3u8"\n#EXT-X-STREAM-INF:BANDWIDTH=1\nv.m3u8', 'https://h.tld/i.m3u8', '/m').split('\n');
  ok(/URI="\/m\/l\/[^"]+\.m3u8"/.test(out[1]));
  ok(/^\/m\/l\/.+\.m3u8$/.test(out[3]));
});
test('sources : langue, type et données absentes', () => {
  const [a] = purstream({ sources: [{ url: 'https://h.tld/x.mp4', name: 'pur | VOSTFR', format: 'mp4' }] });
  same([a.kind, a.language, a.provider], ['file', 'VOSTFR', 'PURSTREAM']);
  same(purstream(null), []);
  same(fstream({ episodes: {} }, 3), []);
});
test('enveloppes : un vrai PNG et des octets quelconques ne sont pas touchés', () => {
  eq(pngPayloadOffset(Buffer.alloc(4000)), null);
  eq(hasVodixBlocks(Buffer.alloc(200000), 200000), false);
});

/** Fait tourner le script de la page de bande-annonce ; rend les commandes reçues par YouTube. */
function trailer(banner: boolean) {
  const sent: string[] = [];
  const on: { [name: string]: (e?: any) => void } = {};
  const frame = { contentWindow: { postMessage: (m: string) => JSON.parse(m).func && sent.push(JSON.parse(m).func) } };
  const doc = { hidden: false, getElementById: () => frame, addEventListener: (n: string, f: () => void) => (on[n] = f) };
  const script = /<script>([^]*)<\/script>/.exec(trailerPage('abc', banner))![1];
  new Function('document', 'addEventListener', 'parent', 'setInterval', script)(doc, (n: string, f: () => void) => (on[n] = f), { postMessage() {} }, () => 0);
  return {
    sent,
    hide: (hidden: boolean) => ((doc.hidden = hidden), on.visibilitychange && on.visibilitychange()),
    plays: () => on.message({ origin: 'https://www.youtube.com', data: '{"event":"onStateChange","info":1}' }),
  };
}

test('bande-annonce : pause en quittant l’appli, sans reprise au retour', () => {
  const t = trailer(false);
  t.plays();
  t.hide(true);
  t.hide(false);
  same(t.sent, ['pauseVideo']);
});

test('bande-annonce : appli quittée pendant le chargement, elle attend en pause', () => {
  const t = trailer(false);
  t.hide(true);
  t.sent.length = 0;
  t.plays();
  same(t.sent, ['pauseVideo']);
});

test('bande-annonce muette de l’accueil : elle reprend au retour', () => {
  const t = trailer(true);
  t.plays();
  t.hide(true);
  t.hide(false);
  same(t.sent, ['pauseVideo', 'playVideo']);
});
