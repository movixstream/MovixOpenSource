/**
 * Position de lecture, même pendant que hls.js rattache le média (nouveau
 * décodeur) : la balise est alors vide et à 0 jusqu'au retour à sa position.
 * Rend dans ce cas `resumeAt`, celle où la lecture reprend.
 */
export function playheadPosition(video: HTMLVideoElement, resumeAt: number | null): number {
  const reattaching = resumeAt !== null && video.currentTime === 0
    && video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA;
  return reattaching ? resumeAt : video.currentTime;
}
