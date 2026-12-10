import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';

import {
  BUTTON_MIN_PEAK,
  BUTTON_MIN_SPAN_SECONDS,
  BUTTON_MIN_Z,
  VOICE_BIN_SECONDS,
  alignWholeHistory,
  findOffset,
  isConfidentAlignment,
  pickConsensus,
  voiceLevelFromSpectrum,
  voiceTrackFromSamples,
  voiceWindow,
  type OffsetEstimate,
  type TimedCue,
} from '../services/subtitles/autoSync.ts';
import { SUBTITLE_DELAY_LIMIT } from '../utils/subtitlePreferences.ts';

export type SubtitleAutoSyncFailure =
  /** Aucun sous-titre affiché, ou trop peu de répliques. */
  | 'noCues'
  /** Le lecteur est muet : rien à écouter. */
  | 'muted'
  /** La source (ou l'appareil) ne laisse pas Web Audio lire son son. */
  | 'unavailable'
  /** Le son est branché mais rien n'arrive. */
  | 'deaf'
  /** Du son, mais pas de voix nettes pendant l'écoute. */
  | 'noVoice'
  /** Des voix, mais aucun décalage sûr : fichier sans doute pas fait pour cette vidéo. */
  | 'unsure';

export type SubtitleAutoSyncStatus =
  | { state: 'idle' }
  | { state: 'listening' }
  | { state: 'done'; offset: number; automatic: boolean; unchanged: boolean }
  | { state: 'fail'; reason: SubtitleAutoSyncFailure };

export interface SubtitleAutoSyncOptions {
  videoRef: RefObject<HTMLVideoElement | null>;
  /** Analyseur branché sur le son de la vidéo, ou null s'il ne peut pas l'être maintenant. */
  getAnalyser: () => AnalyserNode | null;
  /** Répliques de la piste affichée, horaires d'origine (sans le décalage). */
  getCues: () => TimedCue[];
  /** Identité de la piste affichée ; null quand les sous-titres sont coupés. */
  subtitleKey: string | null;
  delay: number;
  applyDelay: (delay: number) => void;
  /** Prévenir l'utilisateur quand la synchro de fond a déplacé ses sous-titres. */
  onAutoApplied?: (delay: number) => void;
}

export interface SubtitleAutoSyncControls {
  status: SubtitleAutoSyncStatus;
  run: () => void;
  autoEnabled: boolean;
  setAutoEnabled: (enabled: boolean) => void;
}

const AUTO_STORAGE_KEY = 'subtitleAutoSync';
/** Durée maximale d'écoute après un appui sur le bouton. */
const BUTTON_LISTEN_MS = 30_000;
const BUTTON_POLL_MS = 250;
/** Sans aucune mesure après tant de lecture, le son n'arrive pas. */
const DEAF_AFTER_PLAYED_SECONDS = 4;
const BACKGROUND_EVERY_MS = 10_000;
/** 5 minutes d'essais : sur un dialogue clairsemé, la certitude vient tard. */
const BACKGROUND_MAX_RUNS = 30;
/**
 * La synchro de fond est un peu moins précise que le bouton (±0,3 s) : en
 * dessous de cet écart, elle ne touche pas au décalage en place.
 */
const BACKGROUND_MIN_CORRECTION = 0.5;

const clampDelay = (value: number) => (
  Math.round(Math.min(SUBTITLE_DELAY_LIMIT, Math.max(-SUBTITLE_DELAY_LIMIT, value)) * 20) / 20
);

const readAutoPreference = () => {
  try {
    return localStorage.getItem(AUTO_STORAGE_KEY) !== '0';
  } catch {
    return true;
  }
};

const wait = (ms: number) => new Promise<void>(resolve => { window.setTimeout(resolve, ms); });

/**
 * Cale les sous-titres sur les voix, à la manière de Trybox.
 *
 * - Bouton : écoute jusqu'à 30 s autour de l'instant présent et applique le
 *   décalage quand plusieurs mesures successives tombent d'accord.
 * - Fond (si `autoEnabled`) : une fois 45 s de son entendues, compare toute
 *   l'écoute à toutes les répliques toutes les 10 s, et applique le décalage
 *   quand deux résultats sûrs de suite concordent. S'arrête si l'utilisateur
 *   règle lui-même le décalage ou passe par le bouton.
 *
 * Le son n'est branché qu'après un geste (clic, touche) : un contexte audio
 * créé sans geste reste suspendu et rendrait la vidéo muette.
 */
export function useSubtitleAutoSync(options: SubtitleAutoSyncOptions): SubtitleAutoSyncControls {
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const { subtitleKey, delay } = options;

  const [status, setStatus] = useState<SubtitleAutoSyncStatus>({ state: 'idle' });
  const [autoEnabled, setAutoEnabledState] = useState(readAutoPreference);
  const autoEnabledRef = useRef(autoEnabled);
  autoEnabledRef.current = autoEnabled;

  /** Niveau de voix par case de 100 ms du temps de la vidéo. */
  const samplesRef = useRef(new Map<number, number>());
  const sampledSourceRef = useRef('');
  const analyserRef = useRef<AnalyserNode | null>(null);
  const runIdRef = useRef(0);
  const listeningRef = useRef(false);
  const backgroundRef = useRef({
    runs: 0,
    previous: null as number | null,
    settled: false,
    /**
     * Décalage attendu si personne n'y touche : celui trouvé au choix de la
     * piste, puis le dernier posé par la synchro. Tout autre changement vient
     * de l'utilisateur.
     */
    expected: options.delay,
    userTookOver: false,
  });

  const acquireAnalyser = useCallback((): AnalyserNode | null => {
    const current = analyserRef.current;
    if (current && current.context.state !== 'closed') return current;
    analyserRef.current = optionsRef.current.getAnalyser();
    return analyserRef.current;
  }, []);

  // Mesure continue tant que l'analyseur existe et que la vidéo joue.
  useEffect(() => {
    let spectrum: Float32Array<ArrayBuffer> | null = null;
    const timer = window.setInterval(() => {
      const analyser = analyserRef.current;
      const video = optionsRef.current.videoRef.current;
      if (!analyser || !video || analyser.context.state !== 'running') return;
      if (video.paused || video.seeking || video.readyState < 3) return;

      const source = video.currentSrc || video.src;
      if (source !== sampledSourceRef.current) {
        samplesRef.current.clear();
        sampledSourceRef.current = source;
      }
      if (!spectrum || spectrum.length !== analyser.frequencyBinCount) {
        spectrum = new Float32Array(analyser.frequencyBinCount);
      }
      analyser.getFloatFrequencyData(spectrum);
      const level = voiceLevelFromSpectrum(spectrum, analyser.context.sampleRate);
      if (level !== null) samplesRef.current.set(Math.floor(video.currentTime / VOICE_BIN_SECONDS), level);
    }, VOICE_BIN_SECONDS * 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Nouvelle piste (ou plus de piste) : on repart de zéro, écoute comprise
  // si le bouton tournait encore. Les mesures du son restent : elles décrivent
  // la vidéo, pas les sous-titres.
  useEffect(() => {
    runIdRef.current++;
    listeningRef.current = false;
    backgroundRef.current = {
      runs: 0,
      previous: null,
      settled: false,
      expected: optionsRef.current.delay,
      userTookOver: false,
    };
    setStatus({ state: 'idle' });
  }, [subtitleKey]);

  useEffect(() => () => { runIdRef.current++; }, []);

  // Un décalage que la synchro n'a pas posé vient de l'utilisateur : la
  // synchro de fond ne le contredit plus pour cette piste (le bouton, lui,
  // reste à sa disposition).
  useEffect(() => {
    const background = backgroundRef.current;
    if (Math.abs(delay - background.expected) > 0.01) background.userTookOver = true;
  }, [delay]);

  // Mode automatique : brancher l'écoute au premier geste qui suit le choix
  // d'une piste (le clic de ce choix compte souvent déjà).
  useEffect(() => {
    if (!subtitleKey || !autoEnabled) return;
    const onGesture = () => {
      const current = analyserRef.current;
      if (!current || current.context.state === 'closed') acquireAnalyser();
    };
    onGesture();
    window.addEventListener('pointerdown', onGesture, true);
    window.addEventListener('keydown', onGesture, true);
    return () => {
      window.removeEventListener('pointerdown', onGesture, true);
      window.removeEventListener('keydown', onGesture, true);
    };
  }, [acquireAnalyser, autoEnabled, subtitleKey]);

  // Synchro de fond.
  useEffect(() => {
    if (!subtitleKey || !autoEnabled) return;
    const timer = window.setInterval(() => {
      const background = backgroundRef.current;
      if (background.settled || background.userTookOver || background.runs >= BACKGROUND_MAX_RUNS) return;
      if (listeningRef.current || !analyserRef.current) return;

      const voice = voiceTrackFromSamples(samplesRef.current);
      if (!voice) return;
      const cues = optionsRef.current.getCues();
      if (cues.length < 20) return;

      background.runs++;
      const alignment = alignWholeHistory(cues, voice, SUBTITLE_DELAY_LIMIT);
      if (!isConfidentAlignment(alignment)) return;

      const offset = clampDelay(alignment.offset);
      const confirmed = background.previous !== null && Math.abs(background.previous - offset) < 0.4;
      background.previous = offset;
      if (!confirmed) return;

      background.settled = true;
      const { delay: currentDelay, applyDelay, onAutoApplied } = optionsRef.current;
      if (Math.abs(offset - currentDelay) < BACKGROUND_MIN_CORRECTION) return;
      background.expected = offset;
      applyDelay(offset);
      setStatus({ state: 'done', offset, automatic: true, unchanged: false });
      onAutoApplied?.(offset);
    }, BACKGROUND_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [autoEnabled, subtitleKey]);

  const run = useCallback(() => {
    if (listeningRef.current) return;
    const runId = ++runIdRef.current;
    const alive = () => runIdRef.current === runId;

    void (async () => {
      const { videoRef, getCues } = optionsRef.current;
      const video = videoRef.current;
      const cues = getCues();
      if (!video || cues.length < 20) {
        setStatus({ state: 'fail', reason: 'noCues' });
        return;
      }
      if (video.muted) {
        setStatus({ state: 'fail', reason: 'muted' });
        return;
      }
      const analyser = acquireAnalyser();
      if (!analyser) {
        setStatus({ state: 'fail', reason: 'unavailable' });
        return;
      }

      listeningRef.current = true;
      setStatus({ state: 'listening' });
      try {
        if (analyser.context.state === 'suspended') {
          await (analyser.context as AudioContext).resume?.().catch(() => {});
        }
        if (video.paused) video.play().catch(() => {});

        const startedAt = video.currentTime;
        const estimates: OffsetEstimate[] = [];
        let lastEstimateAt = -1;
        let heardVoices = false;
        let found: number | null = null;
        let deaf = false;
        const deadline = Date.now() + BUTTON_LISTEN_MS;

        while (Date.now() < deadline) {
          await wait(BUTTON_POLL_MS);
          if (!alive()) return;
          const now = video.currentTime;

          let measuredSinceStart = false;
          for (let i = Math.floor(startedAt / VOICE_BIN_SECONDS); i <= Math.floor(now / VOICE_BIN_SECONDS); i++) {
            if (samplesRef.current.has(i)) { measuredSinceStart = true; break; }
          }
          if (!measuredSinceStart && now - startedAt > DEAF_AFTER_PLAYED_SECONDS) {
            deaf = true;
            break;
          }

          const voice = voiceWindow(samplesRef.current, now);
          if (!voice) continue;
          heardVoices = true;
          const match = findOffset(voice.values, voice.start, cues, VOICE_BIN_SECONDS, 20, BUTTON_MIN_PEAK, BUTTON_MIN_Z);
          if (!match) continue;
          // Une seule estimation par 0,4 s de film : sur pause, on ne compte pas
          // dix fois la même.
          if (Math.abs(now - lastEstimateAt) >= 0.4) {
            estimates.push({ offset: match.offset, at: now });
            lastEstimateAt = now;
          }
          found = pickConsensus(estimates, 5, 0.6, BUTTON_MIN_SPAN_SECONDS);
          if (found !== null) break;
        }
        if (!alive()) return;

        if (deaf) {
          setStatus({ state: 'fail', reason: 'deaf' });
          return;
        }
        found ??= pickConsensus(estimates, 3, 0.5, BUTTON_MIN_SPAN_SECONDS);
        if (found === null) {
          setStatus({ state: 'fail', reason: heardVoices ? 'unsure' : 'noVoice' });
          return;
        }

        const offset = clampDelay(found);
        const unchanged = Math.abs(offset - optionsRef.current.delay) < 0.1;
        // Le bouton mesure la scène en cours, au plus près : la synchro de
        // fond, un peu moins précise, ne le contredit plus sur cette piste.
        backgroundRef.current.expected = unchanged ? optionsRef.current.delay : offset;
        backgroundRef.current.settled = true;
        if (!unchanged) optionsRef.current.applyDelay(offset);
        setStatus({ state: 'done', offset, automatic: false, unchanged });
      } finally {
        if (alive()) listeningRef.current = false;
      }
    })();
  }, [acquireAnalyser]);

  const setAutoEnabled = useCallback((enabled: boolean) => {
    setAutoEnabledState(enabled);
    try {
      localStorage.setItem(AUTO_STORAGE_KEY, enabled ? '1' : '0');
    } catch {
      // Stockage indisponible : le choix vaut pour cette séance seulement.
    }
  }, []);

  return { status, run, autoEnabled, setAutoEnabled };
}
