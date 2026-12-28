import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import test from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

// L'API (localhost) renvoie vers un autre domaine (127.0.0.1) : la clé VIP ne
// doit pas y arriver.

function loadFunctions(file, names) {
  const source = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const found = [];
  (function visit(node) {
    if (ts.isFunctionDeclaration(node) && names.includes(node.name?.text)) found.push(node.getText(tree));
    ts.forEachChild(node, visit);
  })(tree);
  return found.join('\n');
}

async function listen(t, handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, resolve));
  t.after(() => server.close());
  return server.address().port;
}

for (const file of ['extension/Chrome/background.js', 'extension/Firefox/background.js']) {
  test(`${file} : la clé VIP ne suit pas une redirection`, async (t) => {
    const received = [];
    const other = await listen(t, (req, res) => {
      received.push(req.headers['x-access-key']);
      res.end('{"metas":[]}');
    });
    const api = await listen(t, (req, res) => {
      res.writeHead(302, { Location: `http://127.0.0.1:${other}/` }).end();
    });
    const { getCatalog, getStream } = vm.runInNewContext(
      `${loadFunctions(file, ['buildBackendApiHeaders', 'backendApiRedirect', 'getCatalog', 'getStream'])}
      ({ getCatalog, getStream });`,
      { API_BASE_URL: `http://localhost:${api}`, console: { log() {} }, fetch },
    );

    await assert.rejects(getCatalog('tv', 'x', 'VIP-essai'));
    await assert.rejects(getStream('tv', 'x', 'VIP-essai'));
    assert.deepEqual(received, []);

    // Sans clé, rien à protéger : la redirection reste suivie.
    await getCatalog('tv', 'x');
    assert.deepEqual(received, [undefined]);
  });
}

test('userscript : le gestionnaire refuse les redirections quand la clé VIP part', () => {
  const requests = [];
  const gmFetch = vm.runInNewContext(
    `${loadFunctions('userscript/movix.user.js', ['gmFetch', 'normalizeHeaders'])}
    gmFetch;`,
    {
      applyDynamicRequestHeaders: (_url, headers) => headers,
      serializeBody: (body) => body,
      getGMRequest: () => (details) => requests.push(details),
    },
  );
  gmFetch('https://api.example/', { headers: { 'x-access-key': 'VIP-essai' } });
  gmFetch('https://video.example/', { headers: { Referer: 'https://video.example/' } });
  assert.deepEqual(requests.map((request) => request.redirect), ['error', undefined]);
});
