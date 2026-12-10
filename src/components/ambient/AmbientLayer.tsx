import { useEffect, useRef } from 'react';
import { AmbientEngine } from './ambientEngine';
import {
  AMBIENT_CLEAR_EVENT, AMBIENT_OPTIONS_EVENT, christmasSnowOptions, isCompactDecor, readAmbientOptions,
} from './ambientOptions';

/**
 * Calque des effets d'ambiance : chargé à part, seulement quand ils sont
 * activés. `christmasSnow` : le thème Noël l'allume lui-même, en neige
 * forte (normale sur mobile), tant que la personne n'a pas allumé ses propres effets.
 */
const AmbientLayer = ({ christmasSnow = false }: { christmasSnow?: boolean }) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<AmbientEngine | null>(null);
  const forced = useRef(christmasSnow);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const options = () => (forced.current ? christmasSnowOptions(readAmbientOptions(), isCompactDecor()) : readAmbientOptions());
    const engine = new AmbientEngine(canvas, options());
    engineRef.current = engine;
    engine.start();
    const onOptions = () => engine.setOptions(options());
    const onClear = () => engine.clear();
    window.addEventListener(AMBIENT_OPTIONS_EVENT, onOptions);
    window.addEventListener(AMBIENT_CLEAR_EVENT, onClear);
    return () => {
      window.removeEventListener(AMBIENT_OPTIONS_EVENT, onOptions);
      window.removeEventListener(AMBIENT_CLEAR_EVENT, onClear);
      engineRef.current = null;
      engine.destroy();
    };
  }, []);

  // Le thème passe la main aux réglages de la personne (ou la reprend) sans
  // recréer le moteur : ce qui est déjà posé reste en place.
  useEffect(() => {
    if (forced.current === christmasSnow) return;
    forced.current = christmasSnow;
    const options = readAmbientOptions();
    engineRef.current?.setOptions(christmasSnow ? christmasSnowOptions(options, isCompactDecor()) : options);
  }, [christmasSnow]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      data-ambient-layer
      style={{ position: 'fixed', left: 0, top: 0, zIndex: 2147483647, pointerEvents: 'none' }}
    />
  );
};

export default AmbientLayer;
