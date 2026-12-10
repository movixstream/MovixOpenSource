// Avancement d'un titre en route vers la 4K : étape courante, attente,
// avancement « en direct » entre deux lectures de l'API, temps restant.
// Sans React ni DOM : testé par tests/uhdProgress.test.ts.

/** Avancement de chaque étape, de 0 à 100, comme le rend `/api/vodix/4k`. */
export interface UhdSteps {
  download: number;
  transfer: number;
  encoding: number;
  /** Secondes avant la fin du téléchargement, si le serveur la connaît. */
  eta: number | null;
}

export type UhdStage = 'download' | 'transfer' | 'encoding' | 'ready';

/** Vitesse de chaque étape, en points de pourcentage par seconde. */
export interface UhdRates {
  download: number;
  transfer: number;
  encoding: number;
}

export const STAGES = ['download', 'transfer', 'encoding'] as const;
export type UhdStepName = (typeof STAGES)[number];

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
const finite = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);

/** Première étape pas encore finie, ou « ready ». */
export function currentStage(steps: UhdSteps): UhdStage {
  for (const stage of STAGES) {
    if (finite(steps[stage]) < 100) return stage;
  }
  return 'ready';
}

/** Avancement total, de 0 à 1 : les trois étapes comptent autant. */
export function overallProgress(steps: UhdSteps): number {
  const total = STAGES.reduce((sum, stage) => sum + clamp(finite(steps[stage]), 0, 100), 0);
  return clamp(total / 300, 0, 1);
}

/** Vrai quand l'étape courante n'a pas commencé : le titre attend son tour. */
export function isWaiting(steps: UhdSteps): boolean {
  const stage = currentStage(steps);
  if (stage === 'ready') return false;
  if (stage === 'download' && steps.eta !== null && steps.eta > 0) return false;
  return finite(steps[stage]) <= 0;
}

/**
 * Vitesses vues entre deux lectures (`at` en millisecondes). Le
 * téléchargement prend d'abord celle que donne son temps restant. Une étape
 * qui recule ou ne bouge pas a une vitesse nulle.
 */
export function estimateRates(previous: { steps: UhdSteps; at: number } | null, next: { steps: UhdSteps; at: number }): UhdRates {
  const rates: UhdRates = { download: 0, transfer: 0, encoding: 0 };
  const seconds = previous ? (next.at - previous.at) / 1000 : 0;
  for (const stage of STAGES) {
    if (previous && seconds > 0) {
      const delta = finite(next.steps[stage]) - finite(previous.steps[stage]);
      if (delta > 0) rates[stage] = delta / seconds;
    }
  }
  const eta = next.steps.eta;
  if (eta !== null && eta > 0 && next.steps.download < 100) {
    rates.download = (100 - next.steps.download) / eta;
  }
  return rates;
}

/**
 * Avancement affiché `elapsed` secondes après la lecture : seule l'étape
 * courante avance, sans jamais atteindre 100 (c'est l'API qui dit qu'une
 * étape est finie). Le temps restant décompte.
 */
export function liveSteps(steps: UhdSteps, rates: UhdRates, elapsed: number): UhdSteps {
  const stage = currentStage(steps);
  const out: UhdSteps = { ...steps, eta: steps.eta === null ? null : Math.max(0, steps.eta - elapsed) };
  if (stage === 'ready' || elapsed <= 0) return out;
  const rate = rates[stage];
  if (rate > 0) out[stage] = Math.min(99, Math.max(steps[stage], steps[stage] + rate * elapsed));
  return out;
}

/**
 * Secondes avant la fin de l'étape courante : le temps donné par le serveur
 * pour le téléchargement, sinon la vitesse vue entre deux lectures.
 */
export function stageSecondsLeft(steps: UhdSteps, rates: UhdRates): number | null {
  const stage = currentStage(steps);
  if (stage === 'ready') return null;
  if (stage === 'download' && steps.eta !== null) return steps.eta;
  const rate = rates[stage];
  if (!(rate > 0)) return null;
  return (100 - finite(steps[stage])) / rate;
}

/**
 * Secondes avant que le titre se regarde. On ne le sait qu'à la dernière étape
 * (l'encodage), une fois sa vitesse vue : avant, la fin de l'étape courante
 * n'est pas la fin de l'attente.
 */
export function secondsUntilReady(steps: UhdSteps, rates: UhdRates): number | null {
  if (currentStage(steps) !== STAGES[STAGES.length - 1] || isWaiting(steps)) return null;
  return stageSecondsLeft(steps, rates);
}
