import { PlaybackState, SyncMode, SyncProbeResult } from './watchparty';
import {
  CALIBRATED_SAMPLES,
  CLOCK_SAMPLE_WINDOW,
  FLUID_AWAY_SECONDS,
  FLUID_DEAD_ZONE_SECONDS,
  FLUID_GAIN,
  FLUID_MAX_RATE_DELTA,
  FLUID_SETTLE_SECONDS,
  LocalPlayerSnapshot,
  SYNCHRO_DEAD_ZONE_SECONDS,
  SYNCHRO_GAIN,
  SYNCHRO_HOLD_SECONDS,
  SYNCHRO_MAX_RATE_DELTA,
  SYNCHRO_WAIT_SECONDS,
  SyncDriftVerdict,
  SyncStatusMessage,
  SyncZone
} from './watchpartySync';

/*
 * Copie JavaScript du moteur Rust (wasm/watchparty-sync/src/lib.rs), utilisée
 * quand le WASM ne se charge pas. Même interface, mêmes règles : les cas de
 * tests/fixtures/watchpartySyncPolicy.json passent sur les deux.
 */

interface SyncVerdict {
  zone: SyncZone;
  rate: number;
  /** Fluide : une correction en cours continue jusqu'au seuil de fin. */
  correcting: boolean;
}

const clampRate = (rate: number, maxDelta: number) => Math.max(1 - maxDelta, Math.min(1 + maxDelta, rate));

/** Règle d'un mode pour un écart donné en temps réel (positif : en retard) ; vitesse rendue autour de 1. */
const decideDrift = (
  mode: SyncMode,
  drift: number,
  roomPlaying: boolean,
  localPlaying: boolean,
  correcting: boolean
): SyncVerdict => {
  const absDrift = Math.abs(drift);
  const moving = roomPlaying && localPlaying;

  if (mode === 'lossless') {
    const zone: SyncZone = drift >= SYNCHRO_WAIT_SECONDS
      ? 'behind'
      : drift <= -SYNCHRO_HOLD_SECONDS
        ? 'ahead'
        : absDrift < SYNCHRO_DEAD_ZONE_SECONDS ? 'sync' : 'rate';
    const rate = zone === 'rate' && moving ? clampRate(1 + drift * SYNCHRO_GAIN, SYNCHRO_MAX_RATE_DELTA) : 1;
    return { zone, rate, correcting: false };
  }

  if (absDrift >= FLUID_AWAY_SECONDS) return { zone: 'away', rate: 1, correcting: false };
  if (!moving) return { zone: absDrift < FLUID_DEAD_ZONE_SECONDS ? 'sync' : 'rate', rate: 1, correcting: false };
  const keepCorrecting = absDrift >= FLUID_DEAD_ZONE_SECONDS || (correcting && absDrift >= FLUID_SETTLE_SECONDS);
  if (!keepCorrecting) return { zone: 'sync', rate: 1, correcting: false };
  return { zone: 'rate', rate: clampRate(1 + drift * FLUID_GAIN, FLUID_MAX_RATE_DELTA), correcting: true };
};

interface ClockSample {
  offsetMs: number;
  rttMs: number;
}

/** Décalage de la mesure à l'aller-retour le plus court (la première en cas d'égalité). */
const estimateClockOffset = (samples: ClockSample[]) => {
  let best: ClockSample | null = null;
  for (const sample of samples) {
    if (!best || sample.rttMs < best.rttMs) best = sample;
  }
  return best ? best.offsetMs : 0;
};

const statusFor = (zone: SyncZone): SyncStatusMessage['status'] => {
  if (zone === 'sync') return 'perfect';
  if (zone === 'rate') return 'adjusting';
  return 'unstable';
};

export type SyncEngineOutput = SyncStatusMessage | SyncDriftVerdict;

/** Interface commune au moteur WASM et à cette copie. */
export interface SyncEngine {
  reset(): void;
  set_mode(mode: string): unknown;
  ingest_master_state(state: unknown): unknown;
  update_clock_offset(result: unknown): unknown;
  clock_offset_ms(): number;
  tick(snapshot: unknown): unknown;
}

export class JsSyncEngine implements SyncEngine {
  private mode: SyncMode = 'classic';
  private masterState: PlaybackState | null = null;
  private clockOffsetMs = 0;
  private clockSamples: ClockSample[] = [];
  private correcting = false;

  private waitingStatus(): SyncStatusMessage['status'] {
    return this.clockSamples.length >= CALIBRATED_SAMPLES ? 'adjusting' : 'calibrating';
  }

  private pushClockSample(offsetMs: number, rttMs: number) {
    this.clockSamples.push({ offsetMs, rttMs });
    if (this.clockSamples.length > CLOCK_SAMPLE_WINDOW) this.clockSamples.shift();
    this.clockOffsetMs = estimateClockOffset(this.clockSamples);
  }

  reset() {
    this.masterState = null;
    this.clockOffsetMs = 0;
    this.clockSamples = [];
    this.correcting = false;
  }

  set_mode(mode: string): SyncEngineOutput[] {
    if (mode !== 'classic' && mode !== 'pro' && mode !== 'lossless') throw new Error('Invalid sync mode');
    this.mode = mode;
    this.correcting = false;
    return [{ type: 'status', status: mode === 'classic' ? 'classic' : this.waitingStatus() }];
  }

  ingest_master_state(state: PlaybackState): SyncEngineOutput[] {
    this.masterState = state;
    return [];
  }

  update_clock_offset(result: SyncProbeResult): SyncEngineOutput[] {
    if (typeof result.clientReceivedAt !== 'number') return [];
    const roundTripMs = result.clientReceivedAt - result.clientSentAt;
    this.pushClockSample(result.serverSentAt - (result.clientSentAt + roundTripMs / 2), roundTripMs);
    return [];
  }

  clock_offset_ms() {
    return this.clockOffsetMs;
  }

  tick(snapshot: LocalPlayerSnapshot): SyncEngineOutput[] {
    if (this.mode === 'classic') return [{ type: 'status', status: 'classic' }];
    const master = this.masterState;
    if (!master) return [{ type: 'status', status: this.waitingStatus() }];

    const roomRate = master.playbackRate ?? 1;
    const expected = master.isPlaying
      ? master.position + (Math.max(0, snapshot.now + this.clockOffsetMs - master.updatedAt) / 1000) * roomRate
      : master.position;
    const drift = expected - snapshot.currentTime;
    const verdict = decideDrift(this.mode, drift / roomRate, master.isPlaying, snapshot.isPlaying, this.correcting);
    this.correcting = verdict.correcting;
    return [
      { type: 'status', status: statusFor(verdict.zone) },
      { type: 'drift', seconds: drift, expected, zone: verdict.zone, rate: roomRate * verdict.rate }
    ];
  }
}
