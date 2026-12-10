/**
 * Surveille les images que la balise <video> perd pendant la lecture.
 *
 * Quand le décodeur de la carte graphique flanche en cours de route (pilote,
 * mémoire vidéo, autre décodeur ouvert en même temps), Chrome bascule le
 * lecteur sur le décodage par le processeur et n'en revient plus. Sur une
 * vidéo 4K ou HEVC, la lecture tombe alors à quelques images par seconde
 * jusqu'au rechargement de la page. Rattacher le média recrée le décodeur :
 * c'est ce « rechargement » que l'appelant fait quand ce module le prévient.
 */

export type FrameSample = { total: number; dropped: number };

/** Durée d'une fenêtre de mesure. */
export const FRAME_DROP_WINDOW_MS = 4000;
/** Part d'images perdues à partir de laquelle une fenêtre compte comme mauvaise. */
export const FRAME_DROP_RATIO = 0.5;
/** En dessous, la fenêtre n'a pas assez d'images pour juger. */
export const FRAME_DROP_MIN_FRAMES = 30;
/** Fenêtres mauvaises d'affilée avant d'alerter : un saut ou un passage en plein écran ne suffit pas. */
export const FRAME_DROP_BAD_WINDOWS = 2;

/** Vrai quand la fenêtre entre les deux relevés a perdu trop d'images. */
export function isFrameDropWindowBad(previous: FrameSample, current: FrameSample): boolean {
  const total = current.total - previous.total;
  const dropped = current.dropped - previous.dropped;
  if (total < FRAME_DROP_MIN_FRAMES || dropped < 0) return false;
  return dropped / total >= FRAME_DROP_RATIO;
}

const sample = (video: HTMLVideoElement): FrameSample | null => {
  if (typeof video.getVideoPlaybackQuality !== 'function') return null;
  const quality = video.getVideoPlaybackQuality();
  return { total: quality.totalVideoFrames, dropped: quality.droppedVideoFrames };
};

/**
 * Appelle `onStarved` quand la lecture perd la plupart de ses images pendant
 * plusieurs fenêtres d'affilée. Seule la lecture visible et fluide compte :
 * pause, saut, mise en mémoire ou onglet caché remettent la mesure à zéro.
 * Rend la fonction qui arrête la surveillance.
 */
export function watchFrameDrops(video: HTMLVideoElement, onStarved: () => void): () => void {
  if (!sample(video)) return () => {};
  let previous: FrameSample | null = null;
  let badWindows = 0;

  const timer = setInterval(() => {
    const playing = !video.paused && !video.seeking && video.readyState >= 3
      && video.playbackRate > 0 && document.visibilityState === 'visible';
    if (!playing) {
      previous = null;
      badWindows = 0;
      return;
    }
    const current = sample(video);
    if (!current) return;
    // Compteurs remis à zéro (nouveau média attaché) : repartir de là.
    if (previous && (current.total < previous.total || current.dropped < previous.dropped)) previous = null;
    if (previous) {
      badWindows = isFrameDropWindowBad(previous, current) ? badWindows + 1 : 0;
      if (badWindows >= FRAME_DROP_BAD_WINDOWS) {
        badWindows = 0;
        previous = null;
        onStarved();
        return;
      }
    }
    previous = current;
  }, FRAME_DROP_WINDOW_MS);

  return () => clearInterval(timer);
}
