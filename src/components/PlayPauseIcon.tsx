import { Pause, Play } from 'lucide-react';

/**
 * Icône lecture / pause du lecteur, avec passage animé de l'une à l'autre.
 *
 * Les deux icônes sont empilées : celle qui sort rétrécit et s'efface, celle
 * qui entre grossit et apparaît. Ce sont des transitions CSS (règles
 * `.play-pause-icon` d'index.css), pas des images clés : un deuxième appui en
 * cours de route repart de l'état du moment au lieu de recommencer à zéro.
 */
export default function PlayPauseIcon({ playing, size }: { playing: boolean; size: number }) {
  return (
    <span
      className="play-pause-icon"
      data-playing={playing ? '' : undefined}
      style={{ width: size, height: size }}
      aria-hidden="true"
    >
      <Pause size={size} className="play-pause-icon__pause" />
      <Play size={size} className="play-pause-icon__play" />
    </span>
  );
}
