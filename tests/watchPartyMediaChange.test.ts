import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { sourceEffect, sourceFunction } from './helpers/sourceFunction.mjs';

type Module = typeof import('../src/utils/watchPartyMediaChange.ts');
type Seasons = Record<number, { episode_number: number; name?: string }[]>;

// Charge le module transpilé avec un faux sessionStorage, un faux TMDB (épisodes
// existants listés dans `tmdb`) et une éventuelle liste TVmaze.
function load({ tmdb = [] as string[], tvmaze = null as Seasons | null, now = () => 1_000_000 } = {}) {
  const storage: Record<string, string> = {};
  const sessionStorage = {
    getItem: (key: string) => (key in storage ? storage[key] : null),
    setItem: (key: string, value: string) => { storage[key] = value; },
    removeItem: (key: string) => { delete storage[key]; },
  };
  const tmdbCalls: string[] = [];
  const axios = {
    async get(url: string) {
      tmdbCalls.push(url);
      const match = url.match(/\/tv\/(\d+)\/season\/(\d+)\/episode\/(\d+)$/);
      const key = match && `${match[1]}:${match[2]}:${match[3]}`;
      if (!key || !tmdb.includes(key)) throw new Error('404');
      return { data: { name: `Épisode ${key}`, still_path: '/still.jpg' } };
    },
  };
  const source = readFileSync(new URL('../src/utils/watchPartyMediaChange.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const exports = {};
  const modules: Record<string, unknown> = {
    axios,
    '../config/config': { TMDB_API_KEY: 'cle', TMDB_API_URL: 'https://tmdb.test/3' },
    '../i18n': { getTmdbLanguage: () => 'fr-FR' },
    '../services/tvmazeEpisodeList': { getTvmazeSeasonsOverride: async () => tvmaze },
    './idEncoder': { encodeId: (id: string) => String(id) },
  };
  const require = (name: string) => {
    if (!(name in modules)) throw new Error(`module inattendu : ${name}`);
    return modules[name];
  };
  new Function('exports', 'require', 'sessionStorage', 'Date', js)(
    exports, require, sessionStorage, { now },
  );
  return { mod: exports as Module, storage, tmdbCalls };
}

const EPISODE_2 = { mediaType: 'tv' as const, mediaId: '200', seasonNumber: 1, episodeNumber: 2 };
const FILM = { mediaType: 'movie' as const, mediaId: '100' };
const MEDIA = { src: 'https://cdn.test/serie-s1e2.m3u8', title: 'Série - S01E02' };

test('le chemin de lecture vise le film ou l’épisode choisi', () => {
  const { mod } = load();
  assert.equal(mod.watchPathFor(FILM), '/watch/movie/100');
  assert.equal(mod.watchPathFor(EPISODE_2), '/watch/tv/200/s/1/e/2');
});

test('seul le contenu choisi renvoie vers le salon', () => {
  const { mod } = load();
  mod.startMediaChange('room-1', EPISODE_2);
  assert.equal(mod.mediaChangeRoomFor({ tvShowId: '200', seasonNumber: 1, episodeNumber: 2 }), 'room-1');
  assert.equal(mod.mediaChangeRoomFor({ tvShowId: '200', seasonNumber: 1, episodeNumber: 3 }), null);
  assert.equal(mod.mediaChangeRoomFor({ movieId: '200' }), null);

  mod.startMediaChange('room-1', FILM);
  assert.equal(mod.mediaChangeRoomFor({ movieId: '100' }), 'room-1');
  assert.equal(mod.mediaChangeRoomFor({ tvShowId: '100', seasonNumber: 1, episodeNumber: 1 }), null);
});

test('le média choisi est remis une seule fois au salon qui l’a demandé', () => {
  const { mod } = load();
  mod.startMediaChange('room-1', EPISODE_2);
  mod.completeMediaChange(MEDIA);
  // Déjà envoyé : le lecteur ne repart pas une deuxième fois vers le salon.
  assert.equal(mod.mediaChangeRoomFor({ tvShowId: '200', seasonNumber: 1, episodeNumber: 2 }), null);

  assert.equal(mod.takeMediaChange('room-2'), null);
  assert.deepEqual(mod.takeMediaChange('room-1'), MEDIA);
  assert.equal(mod.takeMediaChange('room-1'), null);
});

test('revenir au salon sans avoir choisi annule le changement', () => {
  const { mod, storage } = load();
  mod.startMediaChange('room-1', EPISODE_2);
  assert.equal(mod.takeMediaChange('room-1'), null);
  assert.deepEqual(storage, {});
  assert.equal(mod.mediaChangeRoomFor({ tvShowId: '200', seasonNumber: 1, episodeNumber: 2 }), null);
});

test('un changement trop ancien est ignoré', () => {
  let now = 1_000_000;
  const { mod } = load({ now: () => now });
  mod.startMediaChange('room-1', FILM);
  now += 4 * 60 * 1000;
  assert.equal(mod.mediaChangeRoomFor({ movieId: '100' }), 'room-1');
  assert.equal(mod.pendingMediaChangeRoom(), 'room-1');
  // Au-delà de la place gardée par le serveur (5 min), plus de détournement.
  now += 2 * 60 * 1000;
  assert.equal(mod.mediaChangeRoomFor({ movieId: '100' }), null);
  assert.equal(mod.pendingMediaChangeRoom(), null);
});

test('le salon en attente disparaît dès que le contenu est trouvé', () => {
  const { mod } = load();
  assert.equal(mod.pendingMediaChangeRoom(), null);
  mod.startMediaChange('room-1', FILM);
  assert.equal(mod.pendingMediaChangeRoom(), 'room-1');
  mod.completeMediaChange(MEDIA);
  assert.equal(mod.pendingMediaChangeRoom(), null);
});

test('épisode suivant dans la saison, puis début de la saison suivante, puis fin de série', async () => {
  const { mod } = load({ tmdb: ['200:1:3', '200:2:1'] });
  const next = await mod.findNextEpisode('200', 1, 2);
  assert.deepEqual(
    { seasonNumber: next?.seasonNumber, episodeNumber: next?.episodeNumber, name: next?.name, still_path: next?.still_path },
    { seasonNumber: 1, episodeNumber: 3, name: 'Épisode 200:1:3', still_path: '/still.jpg' },
  );
  const nextSeason = await mod.findNextEpisode('200', 1, 3);
  assert.deepEqual([nextSeason?.seasonNumber, nextSeason?.episodeNumber], [2, 1]);
  assert.equal(await mod.findNextEpisode('200', 2, 1), null);
});

test('la liste TVmaze active remplace TMDB', async () => {
  const { mod, tmdbCalls } = load({ tvmaze: { 1: [{ episode_number: 11, name: 'Onze' }] } });
  const next = await mod.findNextEpisode('200', 1, 10);
  assert.deepEqual([next?.seasonNumber, next?.episodeNumber, next?.name], [1, 11, 'Onze']);
  assert.equal(await mod.findNextEpisode('200', 1, 11), null);
  assert.deepEqual(tmdbCalls, []);
});

// --- Parcours réel du salon et du lecteur, sur données fictives ---

// Faux socket : garde les envois ; l'accusé de `media:preparing` répond tout de suite.
function fakeSocket() {
  const sent: [string, unknown][] = [];
  return {
    sent,
    emit: (event: string, payload?: unknown) => { sent.push([event, payload]); },
    timeout: () => ({ emit: (event: string, ack: () => void) => { sent.push([event, undefined]); ack(); } }),
  };
}

const identity = <T,>(fn: T) => fn;
const CONNECTED = { CONNECTED: 'connected' };

function roomHandlers(mod: Module, { isCurrentUserHost = true } = {}) {
  const socket = fakeSocket();
  const visited: string[] = [];
  const modal = { open: true };
  const handleChangeMedia = sourceFunction('src/pages/WatchPartyRoom.tsx', 'handleChangeMedia', {
    useCallback: identity,
    socketRef: { current: socket },
    roomId: 'room-1',
    isCurrentUserHost,
    socketState: 'connected',
    SocketState: CONNECTED,
    setShowChangeMediaModal: (open: boolean) => { modal.open = open; },
    startMediaChange: mod.startMediaChange,
    watchPathFor: mod.watchPathFor,
    navigate: (to: string) => { visited.push(to); },
  });
  const handleNextEpisode = sourceFunction('src/pages/WatchPartyRoom.tsx', 'handleNextEpisode', {
    useCallback: identity,
    roomInfo: { media: { mediaId: '200' } },
    handleChangeMedia,
  });
  return { socket, visited, modal, handleNextEpisode };
}

// Page de lecture de S01E02 avec des sources fictives.
function watchPage(mod: Module, visited: string[], playing = { seasonNumber: 1, episodeNumber: 2 }, replaced: string[] = []) {
  const listeners: Record<string, () => void> = {};
  const video = {
    currentTime: 42,
    addEventListener: (event: string, fn: () => void) => { listeners[event] = fn; },
    removeEventListener: (event: string) => { delete listeners[event]; },
  };
  const props = {
    videoRef: { current: video },
    src: 'https://cdn.test/s1e2.m3u8',
    movieId: undefined,
    tvShowId: '200',
    ...playing,
  };
  const toggleWatchParty = sourceFunction('src/components/HLSPlayer.tsx', 'toggleWatchParty', {
    ...props,
    title: 'Série - S01E02',
    tvShow: null,
    poster: 'https://img.test/serie.jpg',
    darkinoSources: [{ m3u8: 'https://cdn.test/s1e2.m3u8', quality: '1080p', language: 'VF', label: 'Darki' }],
    nexusHlsSources: [{ url: 'https://cdn.test/nexus.m3u8', label: 'Nexus' }],
    nexusFileSources: [],
    purstreamSources: [],
    mp4Sources: [{ url: 'https://cdn.test/s1e2.mp4', label: 'MP4', language: 'VF' }],
    swiftfluxUrl: null,
    isAnime: false,
    isUserVip: () => false,
    isExtensionAvailable: () => false,
    t: (key: string) => key,
    mediaChangeRoomFor: mod.mediaChangeRoomFor,
    completeMediaChange: mod.completeMediaChange,
    navigate: (to: string, options?: { replace?: boolean }) => {
      visited.push(to);
      if (options?.replace) replaced.push(to);
    },
    sessionStorage: { setItem: () => { throw new Error('ne doit pas créer de nouvelle watch party'); } },
  });
  const effect = sourceEffect('src/components/HLSPlayer.tsx', "'canplay', returnToRoom", {
    ...props,
    mediaChangeRoomFor: mod.mediaChangeRoomFor,
    toggleWatchPartyRef: { current: toggleWatchParty },
  });
  effect();
  return listeners;
}

function sendPending(mod: Module, socket: ReturnType<typeof fakeSocket>) {
  sourceEffect('src/pages/WatchPartyRoom.tsx', 'takeMediaChange(roomId)', {
    roomId: 'room-1',
    isCurrentUserHost: true,
    socketState: 'connected',
    SocketState: CONNECTED,
    takeMediaChange: mod.takeMediaChange,
    socketRef: { current: socket },
  })();
}

test('parcours complet : l’épisode suivant part du salon et revient avec ses sources', () => {
  const { mod } = load();

  // 1. Salon : l'hôte demande S01E02 ; le serveur est prévenu avant le départ.
  const room = roomHandlers(mod);
  room.handleNextEpisode(1, 2);
  assert.equal(room.modal.open, false);
  assert.deepEqual(room.socket.sent, [['media:preparing', undefined]]);
  assert.deepEqual(room.visited, ['/watch/tv/200/s/1/e/2']);

  // 2. Page de lecture : la source se lit, le lecteur repart vers le salon.
  const replaced: string[] = [];
  const listeners = watchPage(mod, room.visited, undefined, replaced);
  listeners.canplay();
  assert.equal(room.visited.at(-1), '/watchparty/room/room-1');
  // La page de lecture est remplacée : « Retour » ne la relance pas en solo.
  assert.deepEqual(replaced, ['/watchparty/room/room-1']);

  // 3. Retour au salon : le média et toutes ses sources partent, une seule fois.
  const back = fakeSocket();
  sendPending(mod, back);
  sendPending(mod, back);
  assert.equal(back.sent.length, 1);
  type SentMedia = {
    src: string; mediaType: string; mediaId: string; seasonNumber: number; episodeNumber: number; title: string; isAnime: boolean;
    nightflixSources: { src: string }[]; nexusSources: { url: string }[]; mp4Sources: { url: string }[];
  };
  const [event, media] = back.sent[0] as [string, SentMedia];
  assert.equal(event, 'media:change');
  assert.equal(media.src, 'https://cdn.test/s1e2.m3u8');
  assert.deepEqual(
    [media.mediaType, media.mediaId, media.seasonNumber, media.episodeNumber, media.title],
    ['tv', '200', 1, 2, 'Série - S01E02'],
  );
  assert.equal(media.nightflixSources[0].src, 'https://cdn.test/s1e2.m3u8');
  assert.equal(media.nexusSources[0].url, 'https://cdn.test/nexus.m3u8');
  assert.equal(media.mp4Sources[0].url, 'https://cdn.test/s1e2.mp4');
  assert.equal(media.isAnime, false);
});

test('un invité ne déclenche aucun changement', () => {
  const { mod, storage } = load();
  const room = roomHandlers(mod, { isCurrentUserHost: false });
  room.handleNextEpisode(1, 2);
  assert.deepEqual(room.socket.sent, []);
  assert.deepEqual(room.visited, []);
  assert.deepEqual(storage, {});
});

test('un autre épisode que celui demandé ne ramène pas au salon', () => {
  const { mod } = load();
  const room = roomHandlers(mod);
  room.handleNextEpisode(1, 2);
  const listeners = watchPage(mod, room.visited, { seasonNumber: 1, episodeNumber: 3 });
  assert.equal(listeners.canplay, undefined);
  assert.deepEqual(room.visited, ['/watch/tv/200/s/1/e/2']);
});

test('pas d’épisode suivant TMDB pour un salon créé depuis la page anime', () => {
  const asked: unknown[][] = [];
  const run = (currentMedia: Record<string, unknown>) => sourceEffect('src/pages/WatchPartyRoom.tsx', 'findNextEpisode(currentMedia.mediaId', {
    isCurrentUserHost: true,
    currentMedia,
    setNextEpisode: () => {},
    findNextEpisode: (...args: unknown[]) => { asked.push(args); return Promise.resolve(null); },
  })();
  run({ mediaType: 'tv', mediaId: '200', seasonNumber: 2, episodeNumber: 5, isAnime: true });
  assert.deepEqual(asked, []);
  run({ mediaType: 'tv', mediaId: '200', seasonNumber: 2, episodeNumber: 5, isAnime: false });
  assert.deepEqual(asked, [['200', 2, 5]]);
});

test('sur la page de lecture, l’hôte voit comment envoyer le contenu ou revenir au salon', () => {
  const { mod } = load();
  const shown: { message: string; options: { action: { onClick: () => void } } }[] = [];
  const dismissed: string[] = [];
  const visited: [string, unknown][] = [];
  const toast = Object.assign(
    (message: string, options: { action: { onClick: () => void } }) => { shown.push({ message, options }); },
    { dismiss: (id: string) => { dismissed.push(id); } },
  );
  const notice = (pathname: string) => sourceEffect('src/components/WatchPartyMediaChangeNotice.tsx', 'pendingMediaChangeRoom()', {
    pathname,
    pendingMediaChangeRoom: mod.pendingMediaChangeRoom,
    toast,
    TOAST_ID: 'watchparty-media-change',
    t: (key: string) => key,
    navigate: (to: string, options: unknown) => { visited.push([to, options]); },
  })();

  notice('/watch/tv/200/s/1/e/2');
  assert.equal(shown.length, 0, 'aucun changement en attente');

  mod.startMediaChange('room-1', EPISODE_2);
  notice('/watchparty/room/room-1');
  assert.equal(shown.length, 0, 'jamais dans le salon');
  notice('/watch/tv/200/s/1/e/2');
  assert.equal(shown[0].message, 'watchParty.mediaChangeHint');
  shown[0].options.action.onClick();
  assert.deepEqual(visited, [['/watchparty/room/room-1', { replace: true }]]);

  mod.completeMediaChange(MEDIA);
  notice('/watch/tv/200/s/1/e/2');
  assert.equal(shown.length, 1);
  assert.ok(dismissed.length >= 3);
});
