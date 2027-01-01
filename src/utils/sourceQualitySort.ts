import { detectHoster } from './hosterRegistry';
import { loadHlsModule } from './loadHlsModule';
import { sortHostersByPriority } from './sourceAutoSelect';
import { getSourcePriorityPrefs } from './sourcePriorityPrefs';
import { isHeightMeasured, isQualityActive, playedHeight, rememberHeight, type QualityItem } from './sourceQuality';
import { isHevcPlayable } from './videoCodecSupport';
import type { TopLevelSourceId } from '../types/sourcePriority';

/** Même attente au plus que sur les télés. */
const TIMEOUT_MS = 4000;

/** Un film en 1920×800 est un 1080p dont on a retiré les bandes noires. */
const equivalentHeight = (width = 0, height = 0): number =>
  Math.max(height, Math.round((width * 9) / 16));

/** Les deux sondes rendent 0 si le lien est illisible ou muet, null si rien ne permet de conclure. */
async function probeHls(url: string, signal: AbortSignal): Promise<number | null> {
  const { default: Hls } = await loadHlsModule();
  if (!Hls.isSupported() || signal.aborted) return null;
  return new Promise((resolve) => {
    const hls = new Hls({ autoStartLoad: false });
    const finish = (height: number | null) => {
      signal.removeEventListener('abort', onAbort);
      hls.destroy();
      resolve(height);
    };
    const onAbort = () => finish(0);
    signal.addEventListener('abort', onAbort);
    hls.on(Hls.Events.MANIFEST_PARSED, (_event, { levels }) => {
      const playable = isHevcPlayable()
        ? levels
        : levels.filter((level) => !/^(hvc|hev|dvh)/.test(level.videoCodec ?? ''));
      if (playable.length === 0) { finish(0); return; }
      finish(playedHeight(playable.map((level) => equivalentHeight(level.width, level.height))) || null);
    });
    hls.on(Hls.Events.ERROR, (_event, { fatal }) => { if (fatal) finish(0); });
    hls.loadSource(url);
  });
}

function probeFile(url: string, signal: AbortSignal): Promise<number | null> {
  return new Promise((resolve) => {
    const video = document.createElement('video');
    const finish = (height: number | null) => {
      signal.removeEventListener('abort', onAbort);
      video.onloadedmetadata = null;
      video.onerror = null;
      video.removeAttribute('src');
      video.load();
      resolve(height);
    };
    const onAbort = () => finish(0);
    signal.addEventListener('abort', onAbort);
    video.preload = 'metadata';
    video.muted = true;
    video.onloadedmetadata = () => finish(equivalentHeight(video.videoWidth, video.videoHeight) || null);
    video.onerror = () => finish(0);
    video.src = url;
  });
}

type Probe = { url: string; isFile: boolean };

async function measureHeights(probes: Probe[]): Promise<void> {
  const queue = probes.filter(({ url }) => url && url !== '#' && !isHeightMeasured(url));
  if (queue.length === 0) return;
  const controller = new AbortController();
  const { signal } = controller;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<void>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      // Laisse les sondes interrompues noter leur résultat avant le tri.
      setTimeout(resolve);
    }, TIMEOUT_MS);
  });
  const measured = Promise.all(queue.map(async ({ url, isFile }) => {
    const height = await (isFile ? probeFile : probeHls)(url, signal).catch(() => null);
    if (height !== null) rememberHeight(url, height);
  }));
  await Promise.race([measured, expired]);
  clearTimeout(timer);
}

interface MeasurableSources<H, B, M> {
  nexus_hls: H[];
  bravo: B[];
  mp4: M[];
}

/**
 * Mesure les sources directes allumées, puis trie chaque liste : le lancement,
 * le menu du lecteur et le passage au lien suivant suivent ainsi le même ordre.
 */
export async function sortSourcesByQuality<
  H extends QualityItem, B extends QualityItem, M extends QualityItem,
>(sources: MeasurableSources<H, B, M>): Promise<MeasurableSources<H, B, M>> {
  const enabled = new Set(
    getSourcePriorityPrefs().categories.moviesTv.sourceOrder.filter((e) => e.enabled).map((e) => e.id),
  );
  const probesOf = (id: keyof typeof sources, isFile: (url: string) => boolean): Probe[] =>
    enabled.has(id)
      ? sources[id].map((item: QualityItem) => {
          const url = item.url ?? '';
          return { url, isFile: isFile(url) };
        })
      : [];
  await measureHeights([
    ...probesOf('nexus_hls', () => false),
    ...probesOf('bravo', () => false),
    ...probesOf('mp4', (url) => !/\.m3u8(\?|$)/i.test(url)),
  ]);
  return {
    nexus_hls: sortByQuality(sources.nexus_hls, 'nexus_hls'),
    bravo: sortByQuality(sources.bravo, 'bravo'),
    mp4: sortByQuality(sources.mp4, 'mp4'),
  };
}

/**
 * Animés : lit la hauteur des flux que Movix joue lui-même, si la qualité
 * décide du lancement. Le réglage est celui des films et séries, comme sur les télés.
 */
export async function measureDirectSources(sources: Array<{ url: string; isM3u8?: boolean }>): Promise<void> {
  if (!isQualityActive(getSourcePriorityPrefs().categories.moviesTv.qualitySort)) return;
  await measureHeights(sources
    .filter(({ isM3u8 }) => isM3u8)
    .map(({ url }) => ({ url, isFile: !/\.m3u8(\?|$)/i.test(url) })));
}

export function sortByQuality<T extends QualityItem>(items: T[], topLevel: TopLevelSourceId): T[] {
  const { patternOverrides, customHosters } = getSourcePriorityPrefs();
  const options = { patternOverrides, customHosters };
  const typed = items.map((item) => ({
    ...item,
    type: (item as { seekKind?: string }).seekKind
      ? 'seekstreaming'
      : detectHoster(item.url ?? '', options) ?? detectHoster(item.label ?? '', options) ?? 'unknown',
    original: item,
  }));
  return sortHostersByPriority(typed as (typeof typed[number] & { language?: string; category?: string })[], {
    category: 'moviesTv', topLevel,
  }).map(({ original }) => original);
}
