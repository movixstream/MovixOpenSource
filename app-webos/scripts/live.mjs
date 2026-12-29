// Essai réel du service (réseau) : node scripts/live.mjs [port] [movie|tv] [idTMDB] [saison] [épisode]
const [port = '8765', type = 'movie', id = '27205', season, episode] = process.argv.slice(2);
const base = `http://127.0.0.1:${port}/dev`;
const post = async (name, body) => (await fetch(`${base}/${name}`, { method: 'POST', body: JSON.stringify(body) })).text();
const request = { type, tmdbId: Number(id), ...(season ? { season: Number(season), episode: Number(episode) } : {}) };

const t0 = Date.now();
const list = (await post('sources', request)).trim().split('\n').filter(Boolean).flatMap((l) => JSON.parse(l));
console.log(`${list.length} sources en ${Date.now() - t0} ms`);
const count = {};
for (const s of list) count[s.provider] = (count[s.provider] || 0) + 1;
console.log(count);

/** Lit le flux par le relais local jusqu'au premier segment vidéo. */
async function check(s) {
  let path = JSON.parse(await post('open', { url: s.streamUrl || s.url, headers: s.headers, kind: s.kind })).path;
  for (let depth = 0; depth < 4; depth++) {
    const url = path.startsWith('http') ? path : `http://127.0.0.1:${port}${path}`;
    const res = await fetch(url, { headers: s.kind === 'file' ? { Range: 'bytes=0-65535' } : {}, signal: AbortSignal.timeout(25000) }).catch((e) => ({ status: String(e), headers: new Headers() }));
    if (res.status !== 200 && res.status !== 206) return `échec ${res.status}`;
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    const playlist = /mpegurl/.test(res.headers.get('content-type') || '');
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.length;
      if (!playlist && size > 4000) break;
    }
    reader.cancel().catch(() => {});
    const body = Buffer.concat(chunks);
    if (!playlist) {
      const kind = body[0] === 0x47 ? 'MPEG-TS' : ['ftyp', 'styp', 'moof', 'sidx'].includes(body.toString('latin1', 4, 8)) ? 'MP4' : `? ${body.toString('hex', 0, 12)}`;
      return `ok (${kind}, ${res.status})`;
    }
    const lines = body.toString().split('\n');
    path = lines.find((l) => l && !l.startsWith('#'));
    if (!path) return 'playlist vide';
  }
  return 'trop de playlists';
}
await Promise.all(list.filter((s) => s.streamUrl).slice(0, 14).map(async (s) => console.log('flux   ', s.label, '→', await check(s).catch((e) => e.message))));
const types = JSON.parse(await post('embedTypes', { urls: list.map((s) => s.embedUrl).filter(Boolean) }));
const byHost = {};
for (const s of list) if (types[s.embedUrl] && !byHost[types[s.embedUrl]]) byHost[types[s.embedUrl]] = s.embedUrl;
for (const [host, url] of Object.entries(byHost)) {
  const r = JSON.parse(await post('extract', { url }));
  console.log('extrait', host, r.elapsedMs, 'ms →', r.url ? await check({ ...r, kind: r.isHls === false ? 'file' : 'hls' }).catch((e) => e.message) : r.error);
}
