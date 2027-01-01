import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import ts from 'typescript';
import { sourceEffect, sourceFunction, sourceSocketHandler } from './helpers/sourceFunction.mjs';

type Module = typeof import('../src/utils/watchPartyMediaChange.ts');
type Seasons = Record<number, Episode[]>;

const ROOM = 'src/pages/WatchPartyRoom.tsx';
const PLAYER = 'src/components/HLSPlayer.tsx';

type Episode = { season_number: number; episode_number: number; name?: string; still_path?: string; air_date?: string };
type Show = { seasons: { season_number: number; episode_count: number }[]; last_episode_to_air: { season_number: number; episode_number: number } | null };

const transpile = (path: string) => ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText;

// Charge le module transpilé avec un faux sessionStorage, une fausse série TMDB
// (`show`, dont chaque épisode annoncé a sa fiche) et une éventuelle liste TVmaze.
function load({ show = null as Show | null, anime = [] as unknown[], tvmaze = null as Seasons | null, now = () => 1_000_000 } = {}) {
  const storage: Record<string, string> = {};
  const sessionStorage = {
    getItem: (key: string) => (key in storage ? storage[key] : null),
    setItem: (key: string, value: string) => { storage[key] = value; },
    removeItem: (key: string) => { delete storage[key]; },
  };
  const tmdbCalls: string[] = [];
  const fetchTmdb = async (path: string) => {
    tmdbCalls.push(path);
    if (path === '/tv/200') return show;
    const [, season, episode] = path.match(/^\/tv\/200\/season\/(\d+)\/episode\/(\d+)$/)!.map(Number);
    const listed = show?.seasons.find((item) => item.season_number === season);
    return listed && episode <= listed.episode_count
      ? { season_number: season, episode_number: episode, name: `Épisode ${season}:${episode}`, still_path: '/still.jpg' } : null;
  };
  // Les vraies règles ; seuls le réseau, l'encodage et l'heure sont remplacés.
  const fakes: Record<string, unknown> = {
    'components/profile/storage': { fetchTmdb },
    'services/tvmazeEpisodeList': { getTvmazeSeasonsOverride: async () => tvmaze },
    'utils/idEncoder': { encodeId: (id: string) => String(id) },
    'services/animeSamaService': { fetchAnimeByTmdb: async () => anime },
    'utils/searchUtils': { getAnimeMatcherForId: () => null },
  };
  const real = ['services/nextEpisode', 'utils/nextEpisode', 'utils/tvAiring', 'utils/dateParts', 'utils/episodeDates'];
  const run = (path: string, date: unknown): unknown => {
    const exports = {};
    const require = (name: string): unknown => {
      const target = name.startsWith('@/') ? name.slice(2) : new URL(name, `file:///${path}`).pathname.slice(1);
      if (target in fakes) return fakes[target];
      if (!real.includes(target)) throw new Error(`module inattendu : ${name}`);
      return run(target, Date);
    };
    new Function('exports', 'require', 'sessionStorage', 'Date', transpile(`${path}.ts`))(exports, require, sessionStorage, date);
    return exports;
  };
  return { mod: run('utils/watchPartyMediaChange', { now }) as Module, storage, tmdbCalls };
}

const EPISODE_2 = { mediaType: 'tv' as const, mediaId: '200', seasonNumber: 1, episodeNumber: 2 };
const FILM = { mediaType: 'movie' as const, mediaId: '100' };
const MEDIA = { src: 'https://cdn.test/serie-s1e2.m3u8', title: 'Série - S01E02' };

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

// Saison 2 encore vide ; saison 3 annoncée en entier, mais diffusée jusqu'au premier épisode.
const SHOW: Show = {
  seasons: [{ season_number: 1, episode_count: 3 }, { season_number: 2, episode_count: 0 }, { season_number: 3, episode_count: 2 }],
  last_episode_to_air: { season_number: 3, episode_number: 1 },
};

test('épisode suivant dans la saison, puis début de la saison suivante, puis fin de série', async () => {
  const { mod } = load({ show: SHOW });
  const next = await mod.findRoomNextEpisode('200', 1, 2);
  assert.deepEqual(
    { seasonNumber: next?.seasonNumber, episodeNumber: next?.episodeNumber, name: next?.name, still_path: next?.still_path },
    { seasonNumber: 1, episodeNumber: 3, name: 'Épisode 1:3', still_path: '/still.jpg' },
  );
  // La saison 2 est vide : elle est sautée.
  const nextSeason = await mod.findRoomNextEpisode('200', 1, 3);
  assert.deepEqual([nextSeason?.seasonNumber, nextSeason?.episodeNumber], [3, 1]);
  assert.equal(await mod.findRoomNextEpisode('200', 3, 2), null);
});

test('un épisode annoncé mais pas encore diffusé n’est pas proposé au salon', async () => {
  const { mod, tmdbCalls } = load({ show: SHOW });
  assert.equal(await mod.findRoomNextEpisode('200', 3, 1), null);
  assert.ok(tmdbCalls.includes('/tv/200/season/3/episode/2'));
});

test('animé : épisode suivant de la page anime, et sa page de lecture', async () => {
  const work = { seasons: [{ episodes: [{ name: 'A' }, { name: 'B' }] }, { episodes: [{ name: 'C' }] }] };
  const { mod: api } = load({ anime: [work] });
  assert.deepEqual(await api.findNextAnimeEpisode('200', 1, 1), { seasonNumber: 1, episodeNumber: 2, name: 'B' });
  assert.deepEqual(await api.findNextAnimeEpisode('200', 1, 2), { seasonNumber: 2, episodeNumber: 1, name: 'C' });
  assert.equal(await api.findNextAnimeEpisode('200', 2, 1), null);
  assert.equal(await load().mod.findNextAnimeEpisode('200', 1, 1), null);
  assert.equal(api.watchPathFor({ mediaType: 'tv', mediaId: '200', seasonNumber: 2, episodeNumber: 1, isAnime: true }), '/watch/anime/200/season/2/episode/1');
});

test('la liste TVmaze active remplace TMDB', async () => {
  const { mod, tmdbCalls } = load({ tvmaze: { 1: [
    { season_number: 1, episode_number: 11, name: 'Onze', air_date: '2020-01-01' },
    { season_number: 1, episode_number: 12, name: 'Douze', air_date: '2999-01-01' },
  ] } });
  const next = await mod.findRoomNextEpisode('200', 1, 10);
  assert.deepEqual([next?.seasonNumber, next?.episodeNumber, next?.name], [1, 11, 'Onze']);
  assert.equal(await mod.findRoomNextEpisode('200', 1, 11), null);
  assert.equal(await mod.findRoomNextEpisode('200', 1, 12), null);
  assert.deepEqual(tmdbCalls, []);
});

// --- Parcours réel du salon et du lecteur, sur données fictives ---

// Faux socket : garde les envois ; les accusés répondent tout de suite (serveur
// d'accord). `answer: false` les garde dans `acks`, pour répondre plus tard.
function fakeSocket({ answer = true } = {}) {
  const sent: [string, unknown][] = [];
  const acks: ((err: Error | null, accepted?: boolean) => void)[] = [];
  return {
    sent,
    acks,
    emit: (event: string, payload?: unknown) => { sent.push([event, payload]); },
    timeout: () => ({
      emit: (event: string, ...args: unknown[]) => {
        const ack = args.pop() as (err: Error | null, accepted?: boolean) => void;
        sent.push([event, args[0]]);
        if (answer) ack(null, true);
        else acks.push(ack);
      },
    }),
  };
}

const identity = <T,>(fn: T) => fn;
const CONNECTED = { CONNECTED: 'connected' };

function roomHandlers(mod: Module) {
  const socket = fakeSocket();
  const visited: string[] = [];
  const states: unknown[] = [];
  const modal = { open: true };
  const handleChangeMedia = sourceFunction(ROOM, 'handleChangeMedia', {
    useCallback: identity,
    socketRef: { current: socket },
    roomId: 'room-1',
    isCurrentUserHost: true,
    socketState: 'connected',
    SocketState: CONNECTED,
    leavingToChooseRef: { current: false },
    setShowChangeMediaModal: (open: boolean) => { modal.open = open; },
    startMediaChange: mod.startMediaChange,
    watchPathFor: mod.watchPathFor,
    FROM_ROOM_STATE_KEY: mod.FROM_ROOM_STATE_KEY,
    navigate: (to: string, options?: { state?: unknown }) => { visited.push(to); states.push(options?.state); },
  });
  const handleNextEpisode = sourceFunction(ROOM, 'handleNextEpisode', {
    useCallback: identity,
    roomInfo: { media: { mediaId: '200' } },
    handleChangeMedia,
  });
  return { socket, visited, states, modal, handleNextEpisode };
}

// Page de lecture de S01E02 avec des sources fictives. `locationState` : état de
// son entrée d'historique, posé par le salon qui y a mené.
type Visit = string | number;
function watchPage(mod: Module, visited: Visit[], locationState: unknown, watchPartyAllowed = true) {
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
    seasonNumber: 1,
    episodeNumber: 2,
  };
  const toggleWatchParty = sourceFunction(PLAYER, 'toggleWatchParty', {
    ...props,
    title: 'Série - S01E02',
    tvShow: null,
    poster: 'https://img.test/serie.jpg',
    darkinoSources: [{ m3u8: 'https://cdn.test/s1e2.m3u8', quality: '1080p', language: 'VF', label: 'Darki' }],
    nexusHlsSources: [],
    nexusFileSources: [],
    purstreamSources: [],
    mp4Sources: [],
    swiftfluxUrl: null,
    isAnime: false,
    isUserVip: () => false,
    isExtensionAvailable: () => false,
    t: (key: string) => key,
    mediaChangeRoomFor: mod.mediaChangeRoomFor,
    completeMediaChange: mod.completeMediaChange,
    returnToRoom: mod.returnToRoom,
    location: { state: locationState },
    navigate: (to: Visit) => { visited.push(to); },
    sessionStorage: { setItem: () => { throw new Error('ne doit pas créer de nouvelle watch party'); } },
  });
  const effect = sourceEffect(PLAYER, "'canplay', bringMediaToRoom", {
    ...props,
    watchPartyAllowed,
    mediaChangeRoomFor: mod.mediaChangeRoomFor,
    toggleWatchPartyRef: { current: toggleWatchParty },
  });
  effect();
  return listeners;
}

// Effet du salon au retour de l'hôte. Rend les appels à `setAwaitingChosenMedia` ;
// les messages ajoutés au chat vont dans `messages`.
function sendPending(
  mod: Module,
  socket: ReturnType<typeof fakeSocket>,
  messages: { type: string; text: string }[] = [],
  { awaiting = [] as boolean[], mediaChangeInFlightRef = { current: false } } = {},
) {
  sourceEffect(ROOM, 'takeMediaChange(roomId)', {
    roomId: 'room-1',
    socketState: 'connected',
    SocketState: CONNECTED,
    takeMediaChange: mod.takeMediaChange,
    socketRef: { current: socket },
    mediaChangeInFlightRef,
    setAwaitingChosenMedia: (value: boolean) => { awaiting.push(value); },
    setMessages: (update: (prev: typeof messages) => typeof messages) => { messages.splice(0, messages.length, ...update(messages)); },
    t: (key: string) => key,
  })();
  return awaiting;
}

test('parcours complet : l’épisode suivant part du salon et revient avec ses sources', () => {
  const { mod } = load();

  // 1. Salon : l'hôte demande S01E02 ; le serveur est prévenu avant le départ.
  const room = roomHandlers(mod);
  room.handleNextEpisode(1, 2);
  assert.equal(room.modal.open, false);
  assert.deepEqual(room.socket.sent, [['media:preparing', undefined]]);
  assert.deepEqual(room.visited, ['/watch/tv/200/s/1/e/2']);
  // Un second clic pendant le départ ne rouvre pas de page de lecture.
  room.handleNextEpisode(1, 2);
  assert.deepEqual(room.visited, ['/watch/tv/200/s/1/e/2']);

  // 2. Page de lecture : la source se lit, le lecteur repart vers le salon en
  // reculant d'une page. L'historique redevient celui d'avant le changement :
  // « Retour » ne relance pas l'épisode en solo et ne rouvre pas le salon.
  // Passé entre-temps sur un profil avec limite d'âge : aucun retour vers le salon.
  assert.deepEqual(watchPage(mod, [], room.states[0], false), {});
  const visited: Visit[] = [...room.visited];
  const listeners = watchPage(mod, visited, room.states[0]);
  listeners.canplay();
  assert.equal(visited.at(-1), -1);
  // Déjà rapporté : le lecteur ne repart pas une deuxième fois vers le salon.
  assert.equal(mod.mediaChangeRoomFor({ tvShowId: '200', seasonNumber: 1, episodeNumber: 2 }), null);
  assert.equal(mod.hasChosenMedia('room-1'), true);
  assert.equal(mod.hasChosenMedia('room-2'), false);

  // 3. Retour au salon : le média et ses sources partent, une seule fois.
  const back = fakeSocket();
  const awaiting = sendPending(mod, back);
  sendPending(mod, back);
  assert.equal(back.sent.length, 1);
  // Accepté : le lecteur attend `media:updated` pour s'afficher.
  assert.deepEqual(awaiting, []);
  assert.equal(mod.hasChosenMedia('room-1'), false);
  type SentMedia = {
    src: string; mediaType: string; mediaId: string; seasonNumber: number; episodeNumber: number; title: string; isAnime: boolean;
    nightflixSources: { src: string }[];
  };
  const [event, media] = back.sent[0] as [string, SentMedia];
  assert.equal(event, 'media:change');
  assert.equal(media.src, 'https://cdn.test/s1e2.m3u8');
  assert.deepEqual(
    [media.mediaType, media.mediaId, media.seasonNumber, media.episodeNumber, media.title],
    ['tv', '200', 1, 2, 'Série - S01E02'],
  );
  assert.equal(media.nightflixSources[0].src, 'https://cdn.test/s1e2.m3u8');
  assert.equal(media.isAnime, false);
});

test('épisode suivant : jamais pour un invité, dans la numérotation anime pour un animé', () => {
  const asked: unknown[][] = [];
  const askedAnime: unknown[][] = [];
  const run = (currentMedia: Record<string, unknown>, isCurrentUserHost = true) => sourceEffect(ROOM, 'findNextAnimeEpisode : findRoomNextEpisode', {
    isCurrentUserHost,
    currentMedia,
    setNextEpisode: () => {},
    findRoomNextEpisode: (...args: unknown[]) => { asked.push(args); return Promise.resolve(null); },
    findNextAnimeEpisode: (...args: unknown[]) => { askedAnime.push(args); return Promise.resolve(null); },
  })();
  const episode = { mediaType: 'tv', mediaId: '200', seasonNumber: 2, episodeNumber: 5 };
  run({ ...episode, isAnime: true });
  run({ ...episode, isAnime: false }, false);
  run({ ...episode, isAnime: true }, false);
  assert.deepEqual(asked, []);
  assert.deepEqual(askedAnime, [['200', 2, 5]]);
  run({ ...episode, isAnime: false });
  assert.deepEqual(asked, [['200', 2, 5]]);
});

test('le lecteur du salon se redessine quand l’épisode suivant arrive', () => {
  const same = sourceFunction(ROOM, 'MemoizedHLSPlayer', {
    memo: (_component: unknown, compare: unknown) => compare,
    HLSPlayer: null,
  });
  const props = { src: 'a.m3u8', isPlaying: false, controls: true, initialTime: 12 };
  assert.equal(same(props, { ...props }), true);
  // Épisode suivant, trouvé après le montage.
  assert.equal(same(props, { ...props, nextEpisode: { seasonNumber: 1, episodeNumber: 3 } }), false);
  assert.equal(same(props, { ...props, onNextEpisode: () => {} }), false);
});

test('sur la page de lecture, l’hôte voit comment envoyer le contenu ou revenir au salon', () => {
  const { mod } = load();
  const shown: { message: string; options: { action: { onClick: () => void } } }[] = [];
  const dismissed: string[] = [];
  const visited: [string | number, unknown][] = [];
  const toast = Object.assign(
    (message: string, options: { action: { onClick: () => void } }) => { shown.push({ message, options }); },
    { dismiss: (id: string) => { dismissed.push(id); } },
  );
  const notice = (pathname: string, state: unknown = null) => sourceEffect('src/components/WatchPartyMediaChangeNotice.tsx', 'pendingMediaChangeRoom()', {
    pathname,
    state,
    pendingMediaChangeRoom: mod.pendingMediaChangeRoom,
    returnToRoom: mod.returnToRoom,
    toast,
    TOAST_ID: 'watchparty-media-change',
    t: (key: string) => key,
    navigate: (to: string | number, options: unknown) => { visited.push([to, options]); },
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
  // Page ouverte par le salon : le retour recule vers son entrée d'historique.
  notice('/watch/tv/200/s/1/e/2', { [mod.FROM_ROOM_STATE_KEY]: 'room-1' });
  shown.at(-1)!.options.action.onClick();
  assert.deepEqual(visited.at(-1), [-1, undefined]);
  shown.splice(1);

  mod.completeMediaChange(MEDIA);
  notice('/watch/tv/200/s/1/e/2');
  assert.equal(shown.length, 1);
  assert.ok(dismissed.length >= 3);
});

test('l’hôte revenu attend le nouveau contenu, qui part du début', () => {
  // `media:updated` : le lecteur repart de 0, même si l'état reçu avant (l'ancien
  // contenu) avait une position, et il peut s'afficher. La place gardée par un hôte
  // qui revient au salon est celle de l'ancien contenu : elle est oubliée.
  const calls: [string, unknown][] = [];
  const resumePositionRef: { current: number | null } = { current: 42.8 };
  const onUpdated = sourceSocketHandler(ROOM, 'media:updated', {
    mounted: true,
    playerRef: { current: null },
    setRoomInfo: () => {},
    setLocalPlayerVisualState: (value: unknown) => { calls.push(['local', value]); },
    setAwaitingChosenMedia: (value: unknown) => { calls.push(['awaiting', value]); },
    resumePositionRef,
    syncModeRef: { current: 'pro' },
    usesSyncEngine: () => true,
    postSyncWorkerMessage: (value: unknown) => { calls.push(['worker', value]); },
  });
  onUpdated({ title: 'Série - S01E02' });
  assert.equal(resumePositionRef.current, null);
  assert.deepEqual(calls, [
    ['local', { isPlaying: false, position: 0 }],
    ['worker', { type: 'source-changed', sameMedia: false }],
    ['awaiting', false],
  ]);
});

test('changement refusé ou resté sans réponse : l’hôte retrouve le lecteur et est prévenu', () => {
  for (const [err, accepted] of [[null, false], [new Error('operation has timed out'), undefined]] as const) {
    const { mod } = load();
    mod.startMediaChange('room-1', EPISODE_2);
    mod.completeMediaChange(MEDIA);
    const socket = fakeSocket({ answer: false });
    const messages: { type: string; text: string }[] = [];
    const shared = { awaiting: [] as boolean[], mediaChangeInFlightRef: { current: false } };
    sendPending(mod, socket, messages, shared);
    assert.equal(socket.sent[0][0], 'media:change');
    socket.acks[0](err, accepted);
    // L'ancien contenu reste, et l'hôte apprend pourquoi.
    assert.deepEqual(shared.awaiting, [false]);
    assert.deepEqual(messages.map(({ type, text }) => [type, text]), [['system', 'watchParty.mediaChangeRefused']]);
    assert.equal(shared.mediaChangeInFlightRef.current, false);
  }
});

test('reconnexion pendant l’envoi du contenu : le salon attend la réponse du serveur', () => {
  const { mod } = load();
  mod.startMediaChange('room-1', EPISODE_2);
  mod.completeMediaChange(MEDIA);
  const socket = fakeSocket({ answer: false });
  const shared = { awaiting: [] as boolean[], mediaChangeInFlightRef: { current: false } };
  sendPending(mod, socket, [], shared);
  // La connexion revient avant la réponse : rien à renvoyer, l'ancien lecteur reste caché.
  sendPending(mod, socket, [], shared);
  assert.equal(socket.sent.length, 1);
  assert.deepEqual(shared.awaiting, []);
  // Accepté : `media:updated` affichera le nouveau contenu.
  socket.acks[0](null, true);
  assert.deepEqual(shared.awaiting, []);
  // Plus rien en route : un retour suivant sans choix réaffiche le lecteur.
  sendPending(mod, socket, [], shared);
  assert.deepEqual(shared.awaiting, [false]);
});

// Premier chargement du lecteur de l'hôte sur le nouveau contenu (position 0).
function hostLoadProgress(isWatchPartyGuest: boolean | undefined) {
  const video = Object.assign(new EventTarget(), { currentTime: 0, readyState: 1, duration: 3600 });
  const seeks: number[] = [];
  const loadProgress = sourceFunction(PLAYER, 'loadProgress', {
    useCallback: (fn: unknown) => fn,
    videoRef: { current: video },
    getProgressKey: () => 'progress_100',
    setHasLoadedProgress: () => {},
    // L'hôte avait regardé ce film seul jusqu'à 40 min.
    readLocalStorage: () => JSON.stringify({ position: 2400 }),
    seekVideoSafely: (_target: unknown, time: number) => { seeks.push(time); },
    initialTime: 0,
    isWatchPartyGuest,
  }) as () => void;
  loadProgress();
  video.readyState = 3;
  video.dispatchEvent(new Event('canplay'));
  return seeks;
}

test('nouveau contenu déjà commencé par l’hôte : le salon part quand même du début', () => {
  assert.deepEqual(hostLoadProgress(false), []);
  // Hors watch party, la reprise reste.
  assert.deepEqual(hostLoadProgress(undefined), [2400]);
});
