/**
 * Synchro automatique des sous-titres sur les voix.
 *
 * Principe (le même que Trybox) : pendant la lecture, on mesure toutes les
 * 100 ms combien le son contient de voix (bande 300–3400 Hz). Cela donne une
 * courbe « on parle / on ne parle pas ». Les sous-titres donnent une autre
 * courbe : « une réplique est affichée / rien n'est affiché ». On fait glisser
 * la seconde sur la première ; le décalage où elles se ressemblent le plus
 * est le retard à appliquer aux sous-titres.
 *
 * Tout ici est du calcul pur, sans DOM ni Web Audio, pour être testé sous Node.
 * Convention de signe : un décalage positif affiche les sous-titres plus tard,
 * comme `SubtitlePreferences.delay`.
 */

export interface TimedCue {
  start: number;
  end: number;
}

/** Pas de mesure du son, en secondes. */
export const VOICE_BIN_SECONDS = 0.1;

const VOICE_BAND_LOW_HZ = 300;
const VOICE_BAND_HIGH_HZ = 3400;
/** En dessous, la courbe de voix n'a pas assez de points pour être jugée. */
const MIN_WINDOW_SAMPLES = 60;

const roundToStep = (value: number) => Math.round(value * 20) / 20;

/**
 * Niveau de voix d'un instant, à partir du spectre d'un AnalyserNode
 * (`getFloatFrequencyData`, en dB). Mélange l'énergie de la bande des voix
 * (en log) et sa part dans l'énergie totale : une explosion forte mais grave
 * compte moins qu'une réplique. `null` sur un silence complet.
 */
export function voiceLevelFromSpectrum(spectrumDb: ArrayLike<number>, sampleRate: number): number | null {
  const length = spectrumDb.length;
  if (!length || !(sampleRate > 0)) return null;
  const binHz = sampleRate / 2 / length;
  let voice = 0;
  let total = 0;
  for (let i = 1; i < length; i++) {
    const db = spectrumDb[i];
    if (!Number.isFinite(db)) continue;
    const power = 10 ** (db / 10);
    total += power;
    const hz = i * binHz;
    if (hz >= VOICE_BAND_LOW_HZ && hz <= VOICE_BAND_HIGH_HZ) voice += power;
  }
  if (!(total > 0)) return null;
  return Math.log10(voice + 1e-12) + voice / total;
}

/** Courbe 0/1 des répliques affichées, à partir de `origin`, par pas de `bin`. */
export function cueActivity(cues: readonly TimedCue[], origin: number, length: number, bin: number): Float32Array {
  const activity = new Float32Array(Math.max(0, length));
  for (const cue of cues) {
    const from = Math.max(0, Math.floor((cue.start - origin) / bin));
    const to = Math.min(activity.length, Math.ceil((cue.end - origin) / bin));
    for (let i = from; i < to; i++) activity[i] = 1;
  }
  return activity;
}

export interface VoiceWindow {
  /** 0 → 1 selon la force de la voix ; NaN là où rien n'a été mesuré. */
  values: Float32Array;
  /** Instant (s) du premier point. */
  start: number;
}

/**
 * Courbe de voix des `windowSeconds` dernières secondes avant `currentTime`.
 *
 * Les niveaux sont ramenés à 0 → 1 entre un plancher (20e centile, le bruit
 * de fond) et un plafond (88e centile). `null` quand la fenêtre ne permet pas
 * de juger : trop peu de mesures, son trop plat (musique continue), ou voix
 * presque absente / presque permanente.
 */
export function voiceWindow(
  samples: ReadonlyMap<number, number>,
  currentTime: number,
  bin = VOICE_BIN_SECONDS,
  windowSeconds = 45,
): VoiceWindow | null {
  const last = Math.floor(currentTime / bin);
  const first = Math.max(0, last - Math.round(windowSeconds / bin));
  const levels: number[] = [];
  for (let i = first; i <= last; i++) {
    const level = samples.get(i);
    if (level !== undefined) levels.push(level);
  }
  if (levels.length < MIN_WINDOW_SAMPLES) return null;

  const sorted = [...levels].sort((a, b) => a - b);
  const floor = sorted[Math.floor(sorted.length * 0.2)];
  const ceiling = sorted[Math.floor(sorted.length * 0.88)];
  const range = ceiling - floor;
  if (!(range > 0.4)) return null;

  const threshold = floor + 0.34 * range;
  const values = new Float32Array(last - first + 1).fill(Number.NaN);
  let loud = 0;
  let heard = 0;
  for (let i = first; i <= last; i++) {
    const level = samples.get(i);
    if (level === undefined) continue;
    const value = Math.max(0, Math.min(1, (level - threshold) / (ceiling - threshold || 1)));
    values[i - first] = value;
    heard++;
    if (value > 0.5) loud++;
  }
  const share = loud / heard;
  if (share < 0.04 || share > 0.94) return null;
  return { values, start: first * bin };
}

export interface OffsetMatch {
  /** Retard à donner aux sous-titres, en secondes (pas de 0,05 s). */
  offset: number;
  /** Corrélation au meilleur décalage (−1 → 1). */
  peak: number;
  /** Combien ce pic dépasse les autres décalages, en écarts-types. */
  z: number;
}

/**
 * Cherche, entre −maxLag et +maxLag, le décalage des sous-titres qui colle le
 * mieux à la courbe de voix (corrélation de Pearson). Refuse un pic trop bas
 * (`minPeak`) ou qui ne se détache pas assez des autres (`minZ`), ainsi qu'un
 * pic collé au bord de la plage, signe que le vrai décalage est au-delà.
 */
export function findOffset(
  values: Float32Array,
  start: number,
  cues: readonly TimedCue[],
  bin: number,
  maxLag: number,
  minPeak: number,
  minZ: number,
): OffsetMatch | null {
  const lagBins = Math.round(maxLag / bin);
  const subtitles = cueActivity(cues, start - maxLag, values.length + 2 * lagBins, bin);

  const measured: number[] = [];
  let voiceMean = 0;
  for (let i = 0; i < values.length; i++) {
    if (Number.isNaN(values[i])) continue;
    measured.push(i);
    voiceMean += values[i];
  }
  if (measured.length < MIN_WINDOW_SAMPLES) return null;
  voiceMean /= measured.length;

  let voiceVariance = 0;
  for (const i of measured) voiceVariance += (values[i] - voiceMean) ** 2;
  if (voiceVariance <= 0) return null;

  // Indice k : décalage (k − lagBins) × bin. La réplique lue à `shift` cases
  // plus loin dans `subtitles` tombe sur la voix de l'instant i.
  const correlation = new Float32Array(2 * lagBins + 1);
  for (let k = 0; k <= 2 * lagBins; k++) {
    const shift = 2 * lagBins - k;
    let subtitleMean = 0;
    for (const i of measured) subtitleMean += subtitles[i + shift];
    subtitleMean /= measured.length;
    let covariance = 0;
    let subtitleVariance = 0;
    for (const i of measured) {
      const deviation = subtitles[i + shift] - subtitleMean;
      covariance += (values[i] - voiceMean) * deviation;
      subtitleVariance += deviation * deviation;
    }
    correlation[k] = subtitleVariance > 0 ? covariance / Math.sqrt(voiceVariance * subtitleVariance) : 0;
  }

  let best = 0;
  for (let k = 1; k < correlation.length; k++) {
    if (correlation[k] > correlation[best]) best = k;
  }

  // Le pic se compare aux décalages éloignés de plus de 1,5 s.
  const exclusion = Math.round(1.5 / bin);
  let baseline = 0;
  let others = 0;
  for (let k = 0; k < correlation.length; k++) {
    if (Math.abs(k - best) <= exclusion) continue;
    baseline += correlation[k];
    others++;
  }
  if (!others) return null;
  baseline /= others;
  let spread = 0;
  for (let k = 0; k < correlation.length; k++) {
    if (Math.abs(k - best) <= exclusion) continue;
    spread += (correlation[k] - baseline) ** 2;
  }
  spread = Math.sqrt(spread / others) || 1e-6;

  const peak = correlation[best];
  const z = (peak - baseline) / spread;
  if (peak < minPeak || z < minZ) return null;

  // Sommet de la parabole passant par les trois points autour du pic.
  let refinement = 0;
  if (best > 0 && best < correlation.length - 1) {
    const before = correlation[best - 1];
    const after = correlation[best + 1];
    const curvature = before - 2 * peak + after;
    if (curvature < 0) refinement = (0.5 * (before - after)) / curvature;
  }
  const offset = (best + refinement - lagBins) * bin;
  if (Math.abs(offset) > maxLag - 1) return null;
  return { offset: roundToStep(offset), peak, z };
}

/**
 * Seuils du bouton, plus stricts que ceux de Trybox (pic 0,15, relief 2,6,
 * sans étalement). Mesuré sur un dialogue de synthèse avec musique et bruit :
 * leurs seuils acceptaient les sous-titres d'un autre film 88 fois sur 100 et
 * se trompaient 5 fois sur 48 avec les bons ; ceux-ci ne se trompent plus avec
 * les bons (40 réussites sur 48) et n'acceptent un autre film que 8 fois sur 100.
 */
export const BUTTON_MIN_PEAK = 0.2;
export const BUTTON_MIN_Z = 3.5;
/**
 * Deux estimations faites à 0,4 s d'écart reposent sur 44,6 s d'écoute
 * communes : elles ne valent pas deux preuves. L'accord doit couvrir au
 * moins ce temps de film.
 */
export const BUTTON_MIN_SPAN_SECONDS = 4;

export interface OffsetEstimate {
  offset: number;
  /** Instant du film (s) où l'estimation a été faite. */
  at: number;
}

/**
 * Les mesures successives d'un même passage doivent tomber d'accord : on
 * garde le plus gros groupe d'estimations à moins de 0,3 s les unes des
 * autres, s'il compte au moins `minCount` estimations, `minShare` du total,
 * et s'étale sur `minSpan` secondes de film. Rend la médiane du groupe.
 */
export function pickConsensus(
  estimates: readonly OffsetEstimate[],
  minCount: number,
  minShare: number,
  minSpan = 0,
): number | null {
  let group: OffsetEstimate[] = [];
  for (const candidate of estimates) {
    const near = estimates.filter(estimate => Math.abs(estimate.offset - candidate.offset) <= 0.3);
    if (near.length > group.length) group = near;
  }
  if (!group.length || group.length < minCount || group.length / estimates.length < minShare) return null;
  const times = group.map(estimate => estimate.at);
  if (Math.max(...times) - Math.min(...times) < minSpan) return null;
  const sorted = group.map(estimate => estimate.offset).sort((a, b) => a - b);
  return roundToStep(sorted[Math.floor(sorted.length / 2)]);
}

export interface VoiceTrack {
  bin: number;
  /** 1 = voix, 0 = pas de voix. */
  values: Float32Array;
  /** 1 là où le son a été mesuré. */
  mask: Uint8Array;
}

/**
 * Toute l'écoute depuis le début, en 0/1 (voix au-dessus du 45e centile).
 * `null` tant qu'il n'y a pas `minSamples` mesures (45 s par défaut).
 */
export function voiceTrackFromSamples(samples: ReadonlyMap<number, number>, minSamples = 450): VoiceTrack | null {
  if (samples.size < minSamples) return null;
  let lastIndex = 0;
  for (const index of samples.keys()) lastIndex = Math.max(lastIndex, index);
  const values = new Float32Array(lastIndex + 1);
  const mask = new Uint8Array(lastIndex + 1);
  const sorted = Array.from(samples.values()).sort((a, b) => a - b);
  const threshold = sorted[Math.floor(sorted.length * 0.45)];
  for (const [index, level] of samples) {
    if (index < 0) continue;
    mask[index] = 1;
    values[index] = level > threshold ? 1 : 0;
  }
  return { bin: VOICE_BIN_SECONDS, values, mask };
}

/** Courbe centrée sur sa moyenne ; les cases non mesurées restent à 0. */
function centered(track: VoiceTrack): { values: Float32Array; mean: number } {
  let sum = 0;
  let count = 0;
  for (let i = 0; i < track.values.length; i++) {
    if (!track.mask[i]) continue;
    sum += track.values[i];
    count++;
  }
  const mean = count ? sum / count : 0;
  const values = new Float32Array(track.values.length);
  for (let i = 0; i < values.length; i++) values[i] = track.mask[i] ? track.values[i] - mean : 0;
  return { values, mean };
}

/** Cases (pas de `bin`) couvertes par une réplique. */
function cueBins(cues: readonly TimedCue[], bin: number): Int32Array {
  const bins: number[] = [];
  for (const cue of cues) {
    const from = Math.max(0, Math.floor(cue.start / bin));
    const to = Math.ceil(cue.end / bin);
    for (let i = from; i < to; i++) bins.push(i);
  }
  return Int32Array.from(bins);
}

/**
 * Score de chaque décalage entre minLag et maxLag (en cases), et son relief.
 *
 * Une réplique reste souvent affichée un peu après la fin de la phrase : tous
 * les décalages qui gardent la phrase sous la réplique se valent, et le
 * score forme un plateau. Avec `plateauMiddle`, on rend le milieu de ce
 * plateau plutôt que son premier point, qui avancerait les sous-titres.
 */
function scoreLags(bins: Int32Array, signal: Float32Array, minLag: number, maxLag: number, plateauMiddle = false) {
  const scores = new Float64Array(maxLag - minLag + 1);
  for (let k = 0; k < scores.length; k++) {
    const lag = minLag + k;
    let sum = 0;
    for (let i = 0; i < bins.length; i++) {
      const at = bins[i] + lag;
      if (at >= 0 && at < signal.length) sum += signal[at];
    }
    scores[k] = sum;
  }
  let best = 0;
  for (let k = 1; k < scores.length; k++) {
    if (scores[k] > scores[best]) best = k;
  }
  let mean = 0;
  for (const score of scores) mean += score;
  mean /= scores.length;
  let variance = 0;
  for (const score of scores) variance += (score - mean) ** 2;
  const spread = Math.sqrt(variance / scores.length) || 1;
  let chosen = best;
  if (plateauMiddle) {
    const tolerance = 0.02 * Math.max(0, scores[best] - mean);
    let left = best;
    let right = best;
    while (left > 0 && scores[left - 1] >= scores[best] - tolerance) left--;
    while (right < scores.length - 1 && scores[right + 1] >= scores[best] - tolerance) right++;
    chosen = Math.round((left + right) / 2);
  }
  return { lag: minLag + chosen, score: scores[chosen], z: (scores[best] - mean) / spread };
}

export interface HistoryAlignment {
  offset: number;
  /** Relief du pic grossier (écarts-types). */
  z: number;
  /** Part des répliques posées sur de la voix, corrigée du hasard (0 → 1). */
  match: number;
}

/**
 * Cale toutes les répliques sur toute l'écoute : d'abord grossièrement (pas de
 * 0,5 s sur ±maxLag), puis finement (pas de 0,1 s sur ±1,5 s autour). Sert à
 * la synchro automatique en tâche de fond, qui a plus de matière que le
 * bouton mais un seul décalage pour tout le film.
 */
export function alignWholeHistory(
  cues: readonly TimedCue[],
  voice: VoiceTrack,
  maxLag = 30,
): HistoryAlignment | null {
  if (cues.length < 20) return null;

  const factor = Math.max(1, Math.round(0.5 / voice.bin));
  const coarseLength = Math.ceil(voice.values.length / factor);
  const coarseValues = new Float32Array(coarseLength);
  const coarseMask = new Uint8Array(coarseLength);
  const coarseCounts = new Uint16Array(coarseLength);
  for (let i = 0; i < voice.values.length; i++) {
    if (!voice.mask[i]) continue;
    const at = Math.floor(i / factor);
    coarseValues[at] += voice.values[i];
    coarseCounts[at]++;
    coarseMask[at] = 1;
  }
  for (let i = 0; i < coarseLength; i++) {
    if (coarseCounts[i]) coarseValues[i] /= coarseCounts[i];
  }

  const coarseBin = voice.bin * factor;
  const coarseLag = Math.round(maxLag / coarseBin);
  const coarse = scoreLags(
    cueBins(cues, coarseBin),
    centered({ bin: coarseBin, values: coarseValues, mask: coarseMask }).values,
    -coarseLag,
    coarseLag,
  );

  const fine = centered(voice);
  const center = Math.round((coarse.lag * coarseBin) / voice.bin);
  const window = Math.round(1.5 / voice.bin);
  const bins = cueBins(cues, voice.bin);
  const refined = scoreLags(bins, fine.values, center - window, center + window, true);

  let covered = 0;
  for (let i = 0; i < bins.length; i++) {
    const at = bins[i] + refined.lag;
    if (at >= 0 && at < voice.mask.length && voice.mask[at]) covered++;
  }
  const match = covered ? refined.score / (covered * Math.max(1e-6, 1 - fine.mean)) : 0;
  return { offset: roundToStep(refined.lag * voice.bin), z: coarse.z, match };
}

/**
 * Assez sûr pour décaler les sous-titres sans que personne ne le demande.
 * Trybox s'arrête à un relief de 3 ; sur la simulation, les sous-titres d'un
 * autre film montaient jusqu'à 2,96. Le relief des bons, lui, grandit avec
 * le temps d'écoute : 3,5 arrive un peu plus tard, mais sans ce risque.
 */
export function isConfidentAlignment(alignment: HistoryAlignment | null): alignment is HistoryAlignment {
  return !!alignment && alignment.z >= 3.5 && alignment.match >= 0.3;
}
