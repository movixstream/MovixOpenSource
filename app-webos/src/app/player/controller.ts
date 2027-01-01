import Hls from 'hls.js';
import { playheadPosition } from '../../../../src/utils/playheadPosition';
import { AnimeTarget, Lang, MediaType, Source, SourceRequest, Subtitle } from '../../shared/types';
import { playedHeight } from '../../../../src/utils/qualityRule';
import * as account from '../lib/account';
import * as anime from '../lib/anime';
import { allows, limit } from '../lib/age';
import { langName, releasing, scheduled, seasonName, t } from '../lib/i18n';
import { creditsStartOf } from '../../../../src/utils/watchProgress';
import * as library from '../lib/library';
import * as select from '../lib/select';
import * as service from '../lib/service';
import { deviceId, get, json, playback, prefs, setJson, setPlayback } from '../lib/store';
import { applyProviderPreferences, mergeTrustedProposals } from '../../../../src/utils/segmentConsensus';
import { hasAnyActiveSegmentKind, parseSkipSettings, resolveSegmentMode, SegmentKind, STORAGE_KEY as SKIP_KEY } from '../../../../src/utils/skipSegmentPrefs';
import { Cue, langOf, parseSubtitles, searchSubtitles, textAt, translate } from '../lib/subs';
import * as tmdb from '../lib/tmdb';
import { viewOf, watchedTime } from '../lib/watched';
import { startWrappedSending } from '../../../../src/utils/wrappedTrackerCore';
import { AutoTrack, pickAutoAudio, pickAutoSubtitle } from '../../../../src/utils/autoTracks';
import { isLanguageMissing } from '../../../../src/utils/missingLanguage';

/** Lecture d'un film ou d'un épisode, du choix de la source à la suite (port de `PlayerController.kt`). */
export interface Target {
  type: MediaType;
  id: number;
  title: string;
  backdrop: string | null;
  season?: number;
  episode?: number;
  /** Numéros d'anime-sama ; `undefined` : à décider (reprise depuis l'accueil). */
  animeMode?: boolean;
}
export interface Segment {
  kind: SegmentKind;
  start: number;
  end: number;
}
export type SubChoice = { kind: 'off' } | { kind: 'file'; track: Subtitle } | { kind: 'stream'; id: number };

/** Mesure de la qualité d'une source ; `down` : ne répond pas, `unknown` : non annoncée. */
export type Quality = 'checking' | 'down' | 'unknown' | select.Rating;

/** Décalage des sous-titres gardé pour la dernière vidéo réglée, comme sur le site. */
const OFFSET = 'tv_sub_offset';
const START_MS = 45000;
/** Deux pannes plus proches que ça (secondes) : c'est la source, pas son adresse. */
const RENEW_GAP = 30;
const pause = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Nom donné par le flux, sauf un simple code de langue (« fre ») ou un « Track 1 » : vide, et l'écran nomme la langue. */
export const trackName = (name?: string): string => {
  const n = (name || '').trim();
  return GENERIC.test(n) || (n.length <= 3 && langOf(n)) ? '' : n;
};
const GENERIC = /^(?:(?:track|piste|audio|sound|son|subtitle|sous-titres?)\s*#?\d*|\d+)$/i;
const langText = (lang: string, i: number) => (lang ? langName(lang) : t('player_track_n', i + 1));

/** L'hébergeur dit que la vidéo n'y est plus (ou sa page n'en contient aucune). */
export const isGone = (error: string | null) => /\b(404|410)\b|not found|no m3u8|no_stream|deleted|removed/i.test(error || '');

export class Player {
  /** `unchecked` : fiche injoignable, la limite d'âge n'a pas pu être vérifiée. */
  phase: 'loading' | 'playing' | 'none' | 'blocked' | 'unchecked' = 'loading';
  /** Codecs que la télé ne sait pas lire dans la source lancée. */
  unsupported: string[] = [];
  qualities: { [id: string]: Quality } = {};
  qualityCheck: { running: boolean; done: number; total: number } | null = null;
  /** Langue des sous-titres listés ; `null` : toutes. */
  subLang: string | null = null;
  translateTo: string | null = null;
  loadingText = 'player_loading';
  sources: Source[] = [];
  device: Source[] = [];
  ratings: { [id: string]: select.Rating } = {};
  failed = new Set<string>();
  /** Parmi elles, celles dont la vidéo n'existe plus chez l'hébergeur. */
  gone = new Set<string>();
  /** Lecteurs en cours de vérification, liste des sources ouverte. */
  checking = new Set<string>();
  extracting: string | null = null;
  current: Source | null = null;
  notice = '';
  position = 0;
  duration = 0;
  buffered = 0;
  paused = true;
  waiting = true;
  height = 0;
  subtitle = '';
  sub: SubChoice = { kind: 'off' };
  subOffset = 0;
  searched: Subtitle[] = [];
  speed = 1;
  format: 'contain' | 'cover' | 'fill' = 'contain';
  segments: Segment[] = [];
  next: { season: number; episode: number } | null = null;
  episodeTitle = '';
  /** Pourquoi aucune source ne se lance. */
  reason = '';
  ended = false;
  /** Épisodes enchaînés sans toucher la télécommande. */
  chained = 0;

  private hls: Hls | null = null;
  private run = 0;
  private playing = 0;
  private startAt = 0;
  private started = false;
  private swapped = false;
  /** Position de la dernière adresse redemandée pour la source en cours. */
  private renewedAt: number | null = null;
  private recovered = 0;
  private watch: any = null;
  private noticeTimer: any = null;
  private cues: Cue[] = [];
  private translated = new Map<string, string>();
  private translating = 0;
  /** Échec déjà dit pour la langue en cours. */
  private translateFailed = false;
  /** Langue choisie à la main sur une source précédente : cherchée dans la nouvelle. */
  private subKept: string | null = null;
  private streamCues: { [track: string]: Cue[] } = {};
  private subManual = false;
  private lastSave = 0;
  private asked = false;
  private work: anime.AnimeWork | null = null;
  private extractions = new Map<string, Promise<Source | null>>();
  private info: tmdb.Details | null = null;
  private closed = false;
  /** Source choisie à la main : gardée même si son format est illisible ici. */
  private picked: string | null = null;
  private readonly watched = watchedTime();
  private watchedKey = '';
  private readonly stopSending = startWrappedSending(this.watched);

  constructor(private readonly video: HTMLVideoElement, public target: Target, private readonly redraw: () => void) {
    video.addEventListener('timeupdate', this.tick);
    video.addEventListener('playing', this.onPlaying);
    video.addEventListener('waiting', this.onWaiting);
    video.addEventListener('pause', this.onPause);
    video.addEventListener('ended', this.onEnded);
    video.addEventListener('error', this.onError);
    video.addEventListener('progress', this.tick);
    video.addEventListener('loadedmetadata', this.tick);
    this.open(target);
  }

  /** Classification du titre, pour l'écran de refus. */
  get age(): number | null {
    return this.info ? this.info.age : null;
  }
  /** Vidéo lancée : sa position compte. */
  get live(): boolean {
    return this.started && !this.closed;
  }
  get request(): SourceRequest {
    const { type, id, season, episode, animeMode } = this.target;
    return { type, tmdbId: id, season, episode, animeMode: !!animeMode, imdbId: this.info && this.info.imdb };
  }
  private get key() {
    return library.progressKey(this.target.type, this.target.id, this.target.season, this.target.episode);
  }
  private get prefer(): Lang {
    return playback().version;
  }

  private changed = (): void => {
    if (!this.closed) this.count();
    this.redraw();
  };
  /** Temps regardé : seulement quand l'image avance, comme sur Android TV. Un autre titre envoie d'abord le reste de l'ancien. */
  private count(): void {
    this.watched.setActive(this.phase === 'playing' && this.started && !this.paused && !this.waiting);
    const view = viewOf(this.target);
    const key = JSON.stringify(view);
    if (!view || key === this.watchedKey) return;
    this.watchedKey = key;
    this.watched.setTarget(view);
  }
  /** Appli cachée : elle peut être fermée, le temps compté part tout de suite. */
  setVisible(visible: boolean): void {
    this.watched.setVisible(visible);
  }

  close(): void {
    this.save();
    this.closed = true;
    this.stopSending();
    this.watched.setTarget(null);
    this.run++;
    this.playing++;
    this.stop();
    clearTimeout(this.noticeTimer);
    const v = this.video;
    v.removeEventListener('timeupdate', this.tick);
    v.removeEventListener('playing', this.onPlaying);
    v.removeEventListener('waiting', this.onWaiting);
    v.removeEventListener('pause', this.onPause);
    v.removeEventListener('ended', this.onEnded);
    v.removeEventListener('error', this.onError);
    v.removeEventListener('progress', this.tick);
    v.removeEventListener('loadedmetadata', this.tick);
  }
  private stop(): void {
    clearTimeout(this.watch);
    if (this.hls) this.hls.destroy();
    this.hls = null;
    if (this.video.getAttribute('src')) {
      this.video.removeAttribute('src');
      this.video.load();
    }
  }

  // ---------- limite d'âge ----------

  /** Pourquoi le titre ne peut pas être montré sous la limite en vigueur ; `null` : il peut. */
  private refused(): 'blocked' | 'unchecked' | null {
    if (!limit()) return null;
    return !this.info ? 'unchecked' : allows(limit(), this.info.age) ? null : 'blocked';
  }
  /** Limite changée pendant la lecture : la vidéo laisse place à « Contenu restreint » si le titre n'est plus permis. */
  limitChanged(): void {
    const refused = this.refused();
    if (!refused || this.phase === 'blocked' || this.phase === 'unchecked') return;
    this.save();
    // Pas de fiche : l'ouverture la redemande et vérifie.
    if (refused === 'unchecked') return void this.open(this.target);
    this.run++;
    this.playing++;
    this.stop();
    this.phase = refused;
    this.changed();
  }

  // ---------- ouverture ----------

  async open(target: Target): Promise<void> {
    const run = ++this.run;
    const alive = () => run === this.run;
    this.playing++;
    this.stop();
    Object.assign(this, {
      target, phase: 'loading', loadingText: 'player_loading', sources: [], device: [], ratings: {}, failed: new Set(), gone: new Set(), checking: new Set(), current: null, position: 0, duration: 0, buffered: 0,
      subtitle: '', sub: { kind: 'off' }, subOffset: this.keptOffset(target), searched: [], segments: [], next: null, episodeTitle: '', ended: false, asked: false, subManual: false, subKept: null, cues: [], height: 0, extracting: null,
      reason: '', picked: null, unsupported: [], qualities: {}, qualityCheck: null,
    });
    this.extractions.clear();
    this.changed();

    const tv = target.type === 'tv';
    this.info = this.info && this.info.id === target.id ? this.info : await tmdb.details(target.type, target.id).catch(() => null);
    if (!alive()) return;
    if (this.info) this.target = { ...this.target, title: this.target.title || this.info.title, backdrop: this.target.backdrop || this.info.backdrop };
    // L'épisode suivant est de la même série : la vérification vaut pour lui aussi.
    const refused = this.refused();
    if (refused) {
      this.phase = refused;
      return this.changed();
    }
    const isAnime = !!this.info && this.info.animation;
    this.work = tv && isAnime ? await Promise.race([anime.series(target.id), pause(15000).then(() => null)]) : null;
    if (!alive()) return;
    if (tv && this.target.animeMode === undefined) {
      this.target = { ...this.target, animeMode: !!this.work && anime.onByDefault(target.id) && !!anime.modeEpisode(this.work, target.season!, target.episode!) };
    }
    this.meta(alive);
    this.changed();

    const req: SourceRequest = { ...this.request, vipKey: account.vipKey(), anime: await this.animeTarget() };
    if (!alive()) return;
    if (!req.animeMode) {
      searchSubtitles(target.type, target.id, this.info && this.info.imdb, target.season, target.episode).then((l) => {
        if (!alive()) return;
        this.searched = l;
        this.autoSubtitle();
        this.changed();
      });
    }

    const all: Source[] = [];
    let done = false;
    const loading = service
      .sources(req, (l) => {
        if (!alive()) return;
        l.forEach((s) => all.push(s));
        // Arrivées après le lancement : ajoutées à la fin de la liste.
        if (this.phase !== 'loading') this.addLate(l);
      })
      .catch(() => {})
      .then(() => {
        done = true;
      });
    const { quality } = playback();
    const max = prefs().maxQuality;
    // Choisir par qualité demande de voir les sources des routes lentes ; sinon une bonne source déjà là suffit.
    const byQuality = quality !== 'manual' || max > 0;
    const ready = () => all.some((s) => select.isPlayable(s) && s.language === this.prefer && s.provider !== 'COFLIX' && s.provider !== 'KISSKH');
    await Promise.race([
      loading,
      (async () => {
        await pause(byQuality ? 10000 : 3500);
        while (!done && !ready()) await pause(250);
      })(),
    ]);
    if (!alive()) return;

    const list = select.playable(all, this.prefer);
    await this.setDevice(all);
    const candidates = select.toProbe(list, tv);
    const probes = candidates.length
      ? await service.probe(candidates.map((s) => ({ id: s.id, url: s.streamUrl!, headers: s.headers, kind: s.kind })), 3000).catch(() => ({} as any))
      : {};
    if (!alive()) return;
    candidates.forEach((s) => {
      const p = probes[s.id];
      const r = byQuality && (!p || p.state === 'unreachable') ? { height: null, missing: [], dead: true } : select.rate(p, undefined, max);
      if (r) this.ratings[s.id] = r;
    });
    this.sources = select.byQuality(list, this.ratings, this.prefer, quality, max);
    const saved = library.progress(this.key);
    const start = saved && !library.finished(saved) ? saved.position : 0;
    const first = select.pick(this.sources, tv);
    const lang = first && select.extractFirst(first.language, select.overLimit(first, this.ratings, max), this.prefer, this.device.map((s) => s.language));
    if (first && !(lang && (await this.playExtracted(start, (s) => s.language === lang, 1)))) {
      if (alive()) this.play(first, start);
    } else if (!first && !(await this.playExtracted(start))) {
      await loading;
      if (!alive() || this.phase === 'playing') return;
      const late = select.pick(this.sources, tv);
      if (late) this.play(late, start);
      else await this.fail(run);
      this.changed();
    }
    // Rien dans la langue voulue : la suivante est lancée, et on le dit.
    // La recherche doit être finie : une route lente peut encore apporter la bonne langue.
    const launched = alive() && this.phase === 'playing' && this.current;
    if (!launched) return;
    await loading;
    if (alive() && isLanguageMissing(this.prefer, launched.language, all.map((s) => s.language))) this.say(t('player_language_missing', this.prefer, launched.language));
  }

  private async setDevice(all: Source[]): Promise<void> {
    const list = select.toExtract(all, this.prefer);
    if (!list.length) return;
    // Seuls les lecteurs que les scripts savent extraire sont proposés.
    const types = await service.embedTypes(list.map((s) => s.embedUrl!)).catch(() => ({} as any));
    const known = this.device.map((s) => s.id);
    this.device = this.device.concat(list.filter((s) => types[s.embedUrl!] && known.indexOf(s.id) < 0).map((s) => ({ ...s, host: types[s.embedUrl!] })));
  }
  private addLate(l: Source[]): void {
    const known = new Set(this.sources.map((s) => s.id));
    this.sources = this.sources.concat(l.filter((s) => select.isPlayable(s) && !known.has(s.id)));
    this.setDevice(l).then(this.changed);
    this.changed();
  }

  private async animeTarget(): Promise<AnimeTarget | null> {
    const { type, id, season, episode, animeMode } = this.target;
    if (!this.info || !this.info.animation) return null;
    if (type === 'movie') {
      for (const w of await anime.works('movie', id)) {
        const m = anime.movie(w);
        if (m) return m;
      }
      return null;
    }
    if (!this.work) return null;
    if (animeMode) return anime.modeEpisode(this.work, season!, episode!);
    const counts: { [n: number]: number } = {};
    this.info.seasons.forEach((s) => (counts[s.number] = s.count));
    return anime.match(this.work, counts, season!, episode!);
  }

  /** Saisons proposées, dans la numérotation en cours. */
  seasons(): Array<{ number: number; name: string }> {
    if (this.target.animeMode && this.work) return this.work.seasons.map((s, i) => ({ number: i + 1, name: s.name || t('season_n', i + 1) }));
    return this.info ? this.info.seasons.map((s) => ({ number: s.number, name: seasonName(s.number, s.upcoming) })) : [];
  }
  async episodes(season: number): Promise<tmdb.Episode[]> {
    if (this.target.animeMode && this.work) return this.work.seasons[season - 1] ? anime.modeEpisodes(this.work.seasons[season - 1]) : [];
    return tmdb.episodes(this.target.id, season).catch(() => []);
  }
  private async meta(alive: () => boolean): Promise<void> {
    if (this.target.type !== 'tv') return;
    const { season, episode } = this.target;
    const list = await this.episodes(season!);
    if (!alive()) return;
    const mine = list.filter((e) => e.number === episode)[0];
    this.episodeTitle = mine ? mine.title : '';
    if (this.info && !this.target.animeMode) this.next = library.nextEpisode(this.info, season!, episode!);
    else if (!this.target.animeMode) this.next = library.nextUnread(list, episode!) ? { season: season!, episode: episode! + 1 } : null;
    else if (list.some((e) => e.number === episode! + 1)) this.next = { season: season!, episode: episode! + 1 };
    else {
      const s = this.seasons().filter((x) => x.number > season!)[0];
      this.next = s ? { season: s.number, episode: 1 } : null;
    }
    this.changed();
  }

  // ---------- lecture ----------

  async play(source: Source, at: number, kind = source.kind): Promise<void> {
    const token = ++this.playing;
    const alive = () => token === this.playing;
    if (this.current !== source) {
      this.swapped = false;
      this.renewedAt = null;
    }
    // Une piste ne vaut que pour sa source ; « Désactivés » et un fichier trouvé en ligne restent.
    const own = this.sub.kind === 'stream' || (this.sub.kind === 'file' && !this.sub.track.source && this.current !== source);
    if (own) {
      if (this.subManual) this.subKept = this.subLangOf(this.sub) || null;
      this.subManual = false;
      this.sub = { kind: 'off' };
      this.cues = [];
    }
    this.stop();
    Object.assign(this, { current: source, phase: 'playing', started: false, waiting: true, startAt: at, recovered: 0, streamCues: {}, height: 0, ended: false, unsupported: (this.ratings[source.id] && this.ratings[source.id].missing) || [] });
    this.changed();
    // Format illisible ici : une autre source part toute seule ; la fenêtre ne vient que s'il n'y en a plus.
    if (this.unsupported.length && this.picked !== source.id && this.sources.some((x) => x.id !== source.id && !this.failed.has(x.id))) {
      this.failOver();
      return;
    }
    clearTimeout(this.watch);
    this.watch = setTimeout(() => alive() && this.failOver(), START_MS);
    try {
      let url = source.streamUrl;
      if (source.onDemand) url = (await service.voltaflux(this.request, deviceId())).url;
      if (!url) throw new Error('sans adresse');
      const local = await service.openMedia(url, source.headers, kind);
      if (!alive()) return;
      if (kind === 'file' || !Hls.isSupported()) this.native(local);
      else this.stream(local);
      this.autoSubtitle();
    } catch (e) {
      if (alive()) this.failOver();
    }
  }
  private native(url: string): void {
    const v = this.video;
    v.src = url;
    const at = this.startAt;
    if (at > 0) {
      const seek = () => {
        v.removeEventListener('loadedmetadata', seek);
        v.currentTime = at;
      };
      v.addEventListener('loadedmetadata', seek);
    }
    v.playbackRate = this.speed;
    this.resume();
  }
  private stream(url: string): void {
    const hls = new Hls({
      startPosition: this.startAt > 0 ? this.startAt : -1,
      // Mémoire comptée : une télé coupe l'appli qui en prend trop.
      maxBufferLength: 40, maxMaxBufferLength: 60, maxBufferSize: 48 * 1000 * 1000, backBufferLength: 20,
      renderTextTracksNatively: false, enableCEA708Captions: false, capLevelToPlayerSize: false,
      manifestLoadPolicy: { default: { maxTimeToFirstByteMs: 20000, maxLoadTimeMs: 25000, timeoutRetry: { maxNumRetry: 1, retryDelayMs: 0, maxRetryDelayMs: 0 }, errorRetry: { maxNumRetry: 1, retryDelayMs: 800, maxRetryDelayMs: 2000 } } },
    });
    this.hls = hls;
    hls.on(Hls.Events.MANIFEST_PARSED, () => {
      if (hls !== this.hls) return;
      this.capLevels();
      this.autoAudio();
      this.resume();
      this.changed();
    });
    hls.on(Hls.Events.AUDIO_TRACKS_UPDATED, () => hls === this.hls && this.autoAudio());
    hls.on(Hls.Events.SUBTITLE_TRACKS_UPDATED, () => hls === this.hls && this.autoSubtitle());
    hls.on(Hls.Events.CUES_PARSED, (_e, data) => {
      const list = (this.streamCues[data.track] = this.streamCues[data.track] || []);
      data.cues.forEach((c: any) => c.text && !list.some((x) => x.start === c.startTime && x.text === c.text) && list.push({ start: c.startTime, end: c.endTime, text: c.text.replace(/<[^>]*>/g, '') }));
      list.sort((a, b) => a.start - b.start);
      this.translateCues();
    });
    hls.on(Hls.Events.ERROR, (_e, data) => {
      if (!data.fatal || hls !== this.hls) return;
      console.warn('hls', data.type, data.details);
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && this.redecode()) return;
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && this.started && this.recovered++ < 2) return hls.startLoad();
      this.broken(url);
    });
    hls.loadSource(url);
    hls.attachMedia(this.video);
    this.video.playbackRate = this.speed;
  }
  /** Nouveau décodeur, deux fois au plus par source : hls.js remet la position, pas la lecture. */
  private redecode(): boolean {
    if (!this.hls || !this.started || this.recovered++ >= 2) return false;
    if (!this.paused) this.hls.once(Hls.Events.MEDIA_ATTACHED, () => this.resume());
    this.waiting = true;
    this.hls.recoverMediaError();
    this.video.playbackRate = this.speed;
    return true;
  }
  /** Lecture cassée : lecteur HLS de la télé, puis l'autre type de flux, puis la source suivante. */
  private broken(url?: string): void {
    const s = this.current;
    if (!s) return;
    // Adresse à usage unique refusée ou expirée : une neuve. Deux pannes au même endroit : la suite.
    const at = this.started ? this.position : this.startAt;
    if (s.onDemand && (this.renewedAt === null || Math.abs(at - this.renewedAt) >= RENEW_GAP)) {
      this.renewedAt = at;
      this.play(s, at);
      return;
    }
    if (url && this.hls && this.video.canPlayType('application/vnd.apple.mpegurl')) {
      if (this.started) this.startAt = this.position;
      this.hls.destroy();
      this.hls = null;
      this.native(url);
      return;
    }
    if (!this.started && !this.swapped && !s.onDemand) {
      this.swapped = true;
      this.play(s, this.startAt, s.kind === 'file' ? 'hls' : 'file');
      return;
    }
    this.failOver();
  }
  private resume(): void {
    const p = this.video.play();
    if (p) p.catch(() => {});
  }
  private async failOver(): Promise<void> {
    const s = this.current;
    if (!s) return;
    const at = this.started ? this.position : this.startAt;
    const run = this.run;
    this.failed.add(s.id);
    this.say(t('player_source_failed'));
    const left = this.sources.filter((x) => !this.failed.has(x.id));
    // Les sources arrivées après le lancement sont en fin de liste : elles passent avant une image trop grande.
    const following = left.filter((x) => x.language === left[0].language && !select.overLimit(x, this.ratings, prefs().maxQuality))[0] || left[0];
    if (following) return this.play(following, at);
    this.playing++;
    this.stop();
    this.phase = 'loading';
    if (!(await this.playExtracted(at)) && run === this.run) await this.fail(run);
    this.changed();
  }

  /** Rien à lancer : la vraie raison, comme sur le site. */
  private async fail(run: number): Promise<void> {
    const reason = await this.whyNone();
    if (run !== this.run) return;
    this.reason = reason;
    this.phase = 'none';
  }
  private async whyNone(): Promise<string> {
    const { type, season, episode, animeMode } = this.target;
    if (!this.info) return `${t('error_title')}. ${t('error_body')}`;
    if (type === 'movie') return releasing(this.info.date) || t('player_no_source');
    const list = await this.episodes(season!);
    const mine = list.filter((e) => e.number === episode)[0];
    if (!mine && !this.seasons().some((s) => s.number === season)) return t('player_season_missing', season!);
    if (list.length && !mine) return t('player_episode_missing', episode!, season!);
    return scheduled(mine && mine.airDate) || t(animeMode ? 'player_players_down' : 'player_no_source');
  }

  /** Extrait un lecteur, une seule fois par lien. */
  private extract(s: Source): Promise<Source | null> {
    let job = this.extractions.get(s.id);
    if (!job) {
      const gone = this.gone;
      gone.delete(s.id);
      job = service.extract(s.embedUrl!).then(
        (e) => (!e.url && isGone(e.error) && gone.add(s.id), e.url ? { ...s, streamUrl: e.url, headers: e.headers, kind: e.isHls === false ? ('file' as const) : ('hls' as const), subtitles: s.subtitles.concat(e.subtitles), extracted: true } : null),
        () => null,
      );
      this.extractions.set(s.id, job);
    }
    return job;
  }
  /** Essaie les lecteurs trois par trois, dans l'ordre ; lance le premier qui donne un flux. Une seule série : une autre source est prête, les lents ne sont pas attendus. */
  private async playExtracted(at: number, only: (s: Source) => boolean = () => true, batches = 8): Promise<boolean> {
    const run = this.run;
    const list = this.device.filter((s) => !this.failed.has(s.id) && only(s));
    if (!list.length) return false;
    this.loadingText = 'player_extracting';
    this.changed();
    for (let i = 0; i < list.length && i / 3 < batches; i += 3) {
      const jobs = list.slice(i, i + 3).map((s) => this.extract(s).then((r) => (r ? r : (this.failed.add(s.id), null))));
      const found = await new Promise<Source | null>((resolve) => {
        let left = jobs.length;
        jobs.forEach((j) => j.then((r) => (r ? resolve(r) : --left || resolve(null))));
        // Un hébergeur muet ne retient pas la série suivante.
        setTimeout(() => resolve(null), batches > 1 && i + 3 >= list.length ? 25000 : 4000);
      });
      if (run !== this.run) return true;
      if (found) {
        this.sources = this.sources.filter((s) => s.id !== found.id).concat(found);
        this.play(found, at);
        return true;
      }
    }
    return false;
  }

  /** Essaie d'avance les lecteurs de la liste : les vidéos disparues se voient avant d'être choisies. */
  async checkDevice(): Promise<void> {
    const run = this.run;
    const left = () => this.device.filter((s) => !this.extractions.has(s.id) && !this.failed.has(s.id));
    const worker = async () => {
      for (let s = left()[0]; s && run === this.run; s = left()[0]) {
        this.checking.add(s.id);
        const job = this.extract(s);
        this.changed();
        const ok = await job;
        if (run !== this.run) return;
        this.checking.delete(s.id);
        if (!ok) this.failed.add(s.id);
        this.changed();
      }
    };
    await Promise.all([worker(), worker(), worker()]);
  }

  /** Source choisie à la main. Un lecteur à extraire ne coupe la vidéo qu'une fois prêt. */
  async choose(s: Source): Promise<void> {
    if (this.current && s.id === this.current.id) return;
    const run = this.run;
    let source: Source | null = s;
    this.failed.delete(s.id);
    if (!select.isPlayable(s)) {
      if (this.extracting) return;
      this.extracting = s.id;
      this.extractions.delete(s.id);
      this.changed();
      source = await this.extract(s);
      if (run !== this.run) return;
      this.extracting = null;
      if (!source) {
        this.failed.add(s.id);
        this.say(t('player_extract_failed'));
        return;
      }
      this.sources = this.sources.concat(source);
    }
    this.picked = source.id;
    if (source.language !== 'UNKNOWN' && playback().remember) setPlayback({ version: source.language });
    this.play(source, this.started ? this.position : this.startAt);
  }

  say(text: string): void {
    this.notice = text;
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => {
      this.notice = '';
      this.changed();
    }, 4000);
    this.changed();
  }

  // ---------- événements de la vidéo ----------

  private tick = () => {
    const v = this.video;
    if (this.phase !== 'playing' || this.closed) return;
    if (v.duration > 0 && isFinite(v.duration)) this.duration = v.duration;
    if (this.started) this.position = playheadPosition(v, this.position);
    for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= v.currentTime + 0.5) this.buffered = v.buffered.end(i);
    if (v.videoHeight) this.height = Math.max(v.videoHeight, Math.floor((v.videoWidth * 9) / 16));
    this.subtitle = this.sub.kind === 'off' ? '' : textAt(this.activeCues(), v.currentTime - this.subOffset, (x) => this.translated.get(x) || x);
    if (this.started && !v.paused && Date.now() - this.lastSave > 10000) this.save();
    if (!this.asked && this.duration > 60) this.loadSegments();
    if (this.started && !this.ended) this.autoSkip();
    this.changed();
  };
  private onPlaying = () => {
    if (!this.started) {
      this.started = true;
      const { type, id, season, episode, title, backdrop } = this.target;
      library.touch(type, id, season, episode, { title, backdrop, episodeName: this.episodeTitle || null });
    }
    clearTimeout(this.watch);
    this.paused = this.waiting = false;
    this.changed();
  };
  private onWaiting = () => {
    this.waiting = true;
    this.changed();
  };
  private onPause = () => {
    this.paused = true;
    if (this.started) this.save();
    this.changed();
  };
  private onEnded = () => {
    // Fin annoncée trop tôt : flux coupé, pas la fin du film.
    if (this.duration > 0 && this.video.currentTime < this.duration * 0.9) return this.broken();
    this.position = this.duration;
    this.save(true);
    this.ended = true;
    this.changed();
  };
  private onError = () => {
    // hls.js ne répare une panne du décodeur qu'à l'ajout d'un morceau : jamais si l'avance est pleine.
    if (this.hls) {
      if (this.video.error && !this.redecode()) this.broken(this.hls.url || undefined);
    } else if (this.video.getAttribute('src')) this.broken();
  };
  save(ended = false): void {
    if (!this.started || !this.duration) return;
    this.lastSave = Date.now();
    const { type, id, season, episode, title } = this.target;
    library.saveProgress(type, id, season, episode, this.position, this.duration, ended, this.creditsStart, title);
  }

  // ---------- commandes ----------

  toggle(): void {
    if (this.video.paused) this.resume();
    else this.video.pause();
  }
  pause(): void {
    this.video.pause();
  }
  continue(): void {
    this.resume();
  }
  seek(to: number): void {
    if (!this.started || !this.duration) return;
    const at = Math.min(this.duration - 2, Math.max(0, to));
    this.ended = false;
    this.position = at;
    this.video.currentTime = at;
    this.changed();
  }
  setSpeed(n: number): void {
    this.speed = n;
    this.video.playbackRate = n;
    this.changed();
  }
  setFormat(f: Player['format']): void {
    this.format = f;
    this.changed();
  }
  setOffset(seconds: number): void {
    this.subOffset = Math.max(-30, Math.min(30, seconds));
    setJson(OFFSET, { key: this.key, seconds: this.subOffset });
    this.changed();
  }
  private keptOffset(t: Target): number {
    const kept = json<{ key?: string; seconds?: number }>(OFFSET, {});
    return kept.key === library.progressKey(t.type, t.id, t.season, t.episode) ? kept.seconds || 0 : 0;
  }
  /** Autre épisode de la même série. */
  go(season: number, episode: number): void {
    this.save();
    this.chained = 0;
    this.open({ ...this.target, season, episode });
  }
  playNext(manual: boolean): void {
    if (!this.next) return;
    this.save();
    this.chained = manual ? 0 : this.chained + 1;
    this.open({ ...this.target, ...this.next });
  }

  /** hls.js réduit `maxMaxBufferLength` quand la mémoire de la télé est pleine. */
  get bufferTarget(): number | null {
    return this.hls ? Math.min(this.hls.config.maxBufferLength, this.hls.config.maxMaxBufferLength) : null;
  }

  // ---------- pistes ----------

  /** Qualité maximale : le choix automatique ne la dépasse pas, un choix à la main passe outre. */
  private capLevels(): void {
    const list = this.levels();
    const max = prefs().maxQuality;
    if (!max || !list.length) return;
    const height = playedHeight(list.map((l) => l.height), max);
    this.hls!.autoLevelCapping = Math.max(...list.filter((l) => l.height === height).map((l) => l.index));
  }
  levels(): Array<{ index: number; height: number }> {
    if (!this.hls) return [];
    return this.hls.levels.map((l, index) => ({ index, height: Math.max(l.height, Math.floor((l.width * 9) / 16)) })).filter((l) => l.height).sort((a, b) => b.height - a.height);
  }
  get level(): number {
    return this.hls && !this.hls.autoLevelEnabled ? this.hls.currentLevel : -1;
  }
  setLevel(i: number): void {
    if (this.hls) this.hls.currentLevel = i;
    this.changed();
  }
  /** Saga d'un anime, telle qu'anime-sama la nomme ; vide hors du mode anime. */
  arc(season: number): string {
    return (this.target.animeMode && this.work && this.work.seasons[season - 1] && this.work.seasons[season - 1].name) || '';
  }
  audios(): Array<{ id: number; name: string; lang: string }> {
    return this.hls ? this.hls.audioTracks.map((a, id) => ({ id, name: trackName(a.name), lang: langOf(a.lang || a.name) })) : [];
  }
  get audio(): number {
    return this.hls ? this.hls.audioTrack : -1;
  }
  setAudio(id: number): void {
    if (this.hls) this.hls.audioTrack = id;
    const a = this.audios()[id];
    if (a && a.lang && playback().remember) setPlayback({ audio: a.lang });
    this.audioChanged();
    this.changed();
  }
  /** Le son change de langue : les sous-titres ouverts d'office sont rechoisis. */
  private audioChanged(): void {
    if (this.subManual) return;
    this.setSub({ kind: 'off' }, false);
    this.autoSubtitle();
  }
  private audioChosen: Hls | null = null;
  private autoAudio(): void {
    const list = this.audios();
    if (!this.hls || !list.length || this.audioChosen === this.hls) return;
    this.audioChosen = this.hls;
    const lang = playback().audio;
    const original = this.prefer !== 'VF' || (!!this.current && this.current.language === 'VOSTFR');
    const want = pickAutoAudio(list.map((a) => a.lang || null), lang, original);
    if (want < 0 || want === this.hls.audioTrack) return;
    this.hls.audioTrack = want;
    this.audioChanged();
  }
  streamSubs(): Array<{ id: number; name: string; lang: string; forced: boolean; isDefault: boolean }> {
    return this.hls ? this.hls.subtitleTracks.map((s, id) => ({ id, name: trackName(s.name) || langText(langOf(s.lang || s.name), id), lang: langOf(s.lang || s.name), forced: !!s.forced, isDefault: !!s.default })) : [];
  }
  private subLangOf(c: SubChoice): string {
    return c.kind === 'off' ? 'off' : c.kind === 'file' ? langOf(c.track.lang) : (this.streamSubs()[c.id] || { lang: '' }).lang;
  }
  async setSub(c: SubChoice, manual = true): Promise<void> {
    if (manual) {
      this.subManual = true;
      const lang = this.subLangOf(c);
      const p = playback();
      if (lang && p.remember) setPlayback({ subtitles: { ...p.subtitles, [this.version]: lang } });
    }
    this.sub = c;
    this.cues = [];
    this.subtitle = '';
    if (this.hls) this.hls.subtitleTrack = c.kind === 'stream' ? c.id : -1;
    this.changed();
    if (c.kind !== 'file') return;
    try {
      const cues = parseSubtitles(await service.subtitleText(c.track.url, c.track.headers));
      if (!cues.length) throw new Error('sous-titres vides');
      if (this.sub === c) {
        this.cues = cues;
        this.translateCues();
      }
    } catch (e) {
      if (this.sub === c) {
        this.sub = { kind: 'off' };
        this.say(t('player_subtitles_failed'));
      }
    }
    this.changed();
  }
  private activeCues(): Cue[] {
    return this.sub.kind === 'stream' ? this.streamCues[`subtitles${this.sub.id}`] || this.streamCues.default || [] : this.cues;
  }
  setTranslation(to: string | null): void {
    this.translateTo = to;
    this.translateFailed = false;
    this.translating++;
    this.translated.clear();
    this.translateCues();
    this.changed();
  }
  /** Traduit ce qui ne l'est pas encore, en commençant par la suite de la vidéo. */
  private translateCues(): void {
    const to = this.translateTo;
    if (!to || this.sub.kind === 'off') return;
    const run = this.translating;
    const now = this.position;
    const cues = this.activeCues();
    const wanted = cues.filter((c) => c.end >= now).concat(cues.filter((c) => c.end < now)).map((c) => c.text);
    const fresh = wanted.filter((x, i) => !this.translated.has(x) && wanted.indexOf(x) === i);
    // Marquées tout de suite : un nouveau morceau du flux ne les redemande pas.
    fresh.forEach((x) => this.translated.set(x, x));
    if (!fresh.length) return;
    translate(fresh, to, () => run === this.translating && !this.closed, (pairs) => {
      pairs.forEach(([from, text]) => this.translated.set(from, text));
      this.changed();
    }, () => {
      if (this.translateFailed) return;
      this.translateFailed = true;
      this.say(t('player_translate_failed'));
    });
  }
  /** Version entendue, clé des préférences de sous-titres : le son lu d'abord, sinon ce qu'annonce la source. */
  private get version(): string {
    const heard = this.audios()[this.audio];
    const lang = heard && heard.lang;
    const said = this.current ? this.current.language : 'VO';
    if (lang === 'fr') return 'VF';
    if (said === 'VF') return lang ? 'VO' : 'VF';
    return said === 'VOSTFR' ? 'VOSTFR' : 'VO';
  }

  // ---------- vraie qualité des sources ----------

  async checkQuality(): Promise<void> {
    if (this.qualityCheck && this.qualityCheck.running) return;
    const run = this.run;
    const server = this.sources.filter((s) => !s.extracted);
    const list = server.concat(this.deviceRows());
    const state = (this.qualityCheck = { running: list.length > 0, done: 0, total: list.length });
    this.qualities = {};
    list.forEach((s) => (this.qualities[s.id] = 'checking'));
    this.changed();
    const queue = list.slice();
    const measure = async (s: Source): Promise<Quality> => {
      if (s.onDemand) return 'unknown';
      const ready = select.isPlayable(s) ? s : await this.extract(s);
      if (!ready) return 'down';
      const probes = await service.probe([{ id: s.id, url: ready.streamUrl!, headers: ready.headers, kind: ready.kind }], 8000);
      const rating = select.rate(probes[s.id]);
      if (rating) this.ratings[s.id] = select.rate(probes[s.id], undefined, prefs().maxQuality)!;
      return rating || (probes[s.id] && probes[s.id].state === 'found' ? 'unknown' : 'down');
    };
    const worker = async () => {
      for (let s = queue.shift(); s && run === this.run; s = queue.shift()) {
        const q = await measure(s).catch(() => 'down' as const);
        if (run !== this.run) return;
        this.qualities[s.id] = q;
        state.done++;
        this.changed();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    if (run !== this.run) return;
    state.running = false;
    this.changed();
  }
  /** Meilleure classe de qualité lisible ici, et les sources qui l'ont. */
  bestQuality(): { name: string; ids: string[] } | null {
    const good = Object.keys(this.qualities)
      .map((id) => ({ id, q: this.qualities[id] }))
      .filter((x) => typeof x.q === 'object' && x.q.height && !x.q.missing.length)
      .map((x) => ({ id: x.id, height: (x.q as select.Rating).height! }));
    if (!good.length) return null;
    const name = select.quality(Math.max(...good.map((g) => g.height)));
    return { name, ids: good.filter((g) => select.quality(g.height) === name).map((g) => g.id) };
  }
  /** Lecteurs extraits sur la télé, dans l'ordre où ils ont été trouvés. */
  deviceRows(): Source[] {
    const done = this.sources.filter((s) => s.extracted);
    const rows = this.device.map((s) => done.filter((x) => x.id === s.id)[0] || s);
    return rows.concat(done.filter((s) => !rows.some((x) => x.id === s.id)));
  }

  /** Sous-titres d'office, selon les réglages et la langue du son (port de `SubtitleAuto.kt`). */
  private autoSubtitle(): void {
    const s = this.current;
    if (this.subManual || !s || this.sub.kind !== 'off') return;
    const pref = this.subKept || playback().subtitles[this.version];
    const heard = this.audios()[this.audio];
    const audio = (heard && heard.lang) || null;
    type Track = AutoTrack & { choice: SubChoice };
    const file = (x: Subtitle): Track => ({ lang: langOf(x.lang), forced: x.forced, isDefault: x.isDefault, choice: { kind: 'file', track: x } });
    const stream = this.streamSubs().map((x): Track => ({ ...x, choice: { kind: 'stream', id: x.id } }));
    const found = pickAutoSubtitle({ wanted: pref, audio, vostfr: s.language === 'VOSTFR', source: s.subtitles.map(file).concat(stream), online: this.searched.map(file) });
    if (found) this.setSub(found.choice, false);
  }

  // ---------- passages ----------

  skipSettings = parseSkipSettings(null);
  /** Passages déjà sautés tout seuls : revenir en arrière permet de les revoir. */
  private autoSkipped: { [start: number]: true } = {};
  /** Salon conduit par quelqu'un d'autre : rien à sauter ici. */
  guided = false;

  private async loadSegments(): Promise<void> {
    this.asked = true;
    const { type, id, season, episode, animeMode } = this.target;
    // Choix du site, reçus du compte ; la télé ne les modifie pas.
    const settings = (this.skipSettings = parseSkipSettings(get(SKIP_KEY)));
    this.autoSkipped = {};
    if (animeMode || !hasAnyActiveSegmentKind(settings)) return;
    const run = this.run;
    const total = this.duration;
    const query = `duration=${Math.floor(total)}${type === 'tv' ? `&season=${season}&episode=${episode}` : ''}`;
    const r = await service.api(`api/segments/${type}/${id}?${query}`).catch(() => null);
    if (run !== this.run || !r || !Array.isArray(r.segments)) return;
    let found = applyProviderPreferences(r.segments, settings, total);
    if (settings.trustPendingProposals) found = mergeTrustedProposals(found, r.community || [], settings, total);
    this.segments = found
      .filter((s) => s.start >= 0 && s.end > s.start && s.end <= total + 1 && resolveSegmentMode(settings, s.type) !== 'off')
      .map((s) => ({ kind: s.type, start: s.start, end: s.end }));
    this.changed();
  }
  isClosing(s: Segment): boolean {
    return /outro|credits/.test(s.kind) && s.start >= this.duration / 2;
  }
  /** Début du générique de fin, s'il est annoncé. */
  private get creditsStart(): number | null {
    return creditsStartOf(this.segments.filter((s) => this.isClosing(s)).map((s) => s.start), this.duration);
  }
  private get passage(): Segment | null {
    return this.segments.filter((s) => this.position >= s.start && this.position < s.end - 1)[0] || null;
  }
  /** Passage en cours à proposer de sauter. */
  get segment(): Segment | null {
    const s = this.passage;
    return s && resolveSegmentMode(this.skipSettings, s.kind) === 'button' && this.position >= s.start + this.skipSettings.promptDelay ? s : null;
  }
  /** Saut tout seul, une fois par passage. Un générique qui mène au bout termine la vidéo. */
  private autoSkip(): void {
    const s = this.passage;
    if (!s || this.guided || this.autoSkipped[s.start] || resolveSegmentMode(this.skipSettings, s.kind) !== 'auto') return;
    this.autoSkipped[s.start] = true;
    this.seek(/outro|credits/.test(s.kind) && this.duration - s.end < 5 ? this.duration : s.end);
  }
  /** [onward] : un générique de fin lance la suite ; sinon, il se passe seulement. */
  skip(onward = true): boolean {
    const s = this.segment;
    if (!s) return false;
    if (this.isClosing(s) && this.duration - s.end < 5 && this.next && onward) this.playNext(true);
    else this.seek(s.end);
    return true;
  }
  /** Fin d'épisode : générique annoncé, sinon les 25 dernières secondes. */
  get nearEnd(): boolean {
    if (!this.next || !this.started || this.duration < 60) return false;
    const credits = this.creditsStart;
    return this.position >= (credits === null ? this.duration - 25 : credits);
  }
}
