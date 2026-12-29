use serde::{Deserialize, Serialize};
use wasm_bindgen::prelude::*;

// Règles des deux modes selon l'écart avec le salon (positif : en retard).
// Copie JavaScript : src/utils/watchpartySyncEngine.ts. Cas communs aux deux :
// tests/fixtures/watchpartySyncPolicy.json.
//
// Fluide (`pro`) : la lecture n'est jamais coupée ni sautée à cause des autres.
// Sous la zone morte, rien ; au-delà, la vitesse corrige en douceur jusqu'à
// revenir sous le seuil de fin. Trop loin, plus de correction : la personne
// choisit de rejoindre le salon.
const FLUID_DEAD_ZONE_SECONDS: f64 = 0.5;
const FLUID_SETTLE_SECONDS: f64 = 0.1;
const FLUID_GAIN: f64 = 0.06;
const FLUID_MAX_RATE_DELTA: f64 = 0.03;
const FLUID_AWAY_SECONDS: f64 = 5.0;
// Synchro (`lossless`) : même image pour tous, rien de raté. Plus d'une seconde
// de retard, le salon attend ; d'avance, le lecteur attend le salon sur place.
const SYNCHRO_DEAD_ZONE_SECONDS: f64 = 0.05;
const SYNCHRO_GAIN: f64 = 0.2;
const SYNCHRO_MAX_RATE_DELTA: f64 = 0.05;
const SYNCHRO_WAIT_SECONDS: f64 = 1.0;
const SYNCHRO_HOLD_SECONDS: f64 = 1.0;
// Mesures d'horloge gardées : la plus rapide (aller-retour le plus court) est
// la moins faussée par un réseau chargé.
const CLOCK_SAMPLE_WINDOW: usize = 8;
const CALIBRATED_SAMPLES: usize = 3;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlaybackState {
    is_playing: bool,
    position: f64,
    updated_at: f64,
    /// Vitesse commune du salon ; absente d'un ancien serveur.
    playback_rate: Option<f64>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct LocalPlayerSnapshot {
    now: f64,
    current_time: f64,
    is_playing: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncProbeResult {
    client_sent_at: f64,
    server_sent_at: f64,
    client_received_at: Option<f64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Zone {
    /// Écart négligeable : rien à faire.
    Sync,
    /// Écart rattrapé par la vitesse de lecture.
    Rate,
    /// Synchro : trop en retard, le salon l'attend.
    Behind,
    /// Synchro : trop en avance, il attend le salon sur place.
    Ahead,
    /// Fluide : trop loin pour corriger, la personne choisit de rejoindre.
    Away,
}

struct Verdict {
    zone: Zone,
    rate: f64,
    /// Fluide : une correction en cours continue jusqu'au seuil de fin.
    correcting: bool,
}

/// Règle d'un mode pour un écart donné en temps réel, vitesse rendue autour de 1. `correcting` : une correction était en
/// cours au tour précédent (Fluide ne s'arrête qu'une fois l'écart vraiment résorbé).
fn decide(mode: &str, drift: f64, room_playing: bool, local_playing: bool, correcting: bool) -> Verdict {
    let abs_drift = drift.abs();
    let moving = room_playing && local_playing;

    if mode == "lossless" {
        let zone = if drift >= SYNCHRO_WAIT_SECONDS {
            Zone::Behind
        } else if drift <= -SYNCHRO_HOLD_SECONDS {
            Zone::Ahead
        } else if abs_drift < SYNCHRO_DEAD_ZONE_SECONDS {
            Zone::Sync
        } else {
            Zone::Rate
        };
        let rate = if zone == Zone::Rate && moving {
            clamp_rate(1.0 + drift * SYNCHRO_GAIN, SYNCHRO_MAX_RATE_DELTA)
        } else {
            1.0
        };
        return Verdict { zone, rate, correcting: false };
    }

    if abs_drift >= FLUID_AWAY_SECONDS {
        return Verdict { zone: Zone::Away, rate: 1.0, correcting: false };
    }
    if !moving {
        let zone = if abs_drift < FLUID_DEAD_ZONE_SECONDS { Zone::Sync } else { Zone::Rate };
        return Verdict { zone, rate: 1.0, correcting: false };
    }
    let correcting = abs_drift >= FLUID_DEAD_ZONE_SECONDS || (correcting && abs_drift >= FLUID_SETTLE_SECONDS);
    if !correcting {
        return Verdict { zone: Zone::Sync, rate: 1.0, correcting: false };
    }
    Verdict {
        zone: Zone::Rate,
        rate: clamp_rate(1.0 + drift * FLUID_GAIN, FLUID_MAX_RATE_DELTA),
        correcting: true,
    }
}

/// Décalage d'horloge de la mesure à l'aller-retour le plus court (la première
/// en cas d'égalité). `samples` : (décalage, aller-retour) en millisecondes.
fn estimate_offset(samples: &[(f64, f64)]) -> f64 {
    let mut best: Option<(f64, f64)> = None;
    for &(offset, rtt) in samples {
        if best.map_or(true, |(_, best_rtt)| rtt < best_rtt) {
            best = Some((offset, rtt));
        }
    }
    best.map_or(0.0, |(offset, _)| offset)
}

fn clamp_rate(rate: f64, max_delta: f64) -> f64 {
    rate.clamp(1.0 - max_delta, 1.0 + max_delta)
}

fn status_for(zone: Zone) -> &'static str {
    match zone {
        Zone::Sync => "perfect",
        Zone::Rate => "adjusting",
        _ => "unstable",
    }
}

#[derive(Serialize)]
#[serde(untagged)]
enum Output {
    Status {
        #[serde(rename = "type")]
        kind: &'static str,
        status: &'static str,
    },
    Drift {
        #[serde(rename = "type")]
        kind: &'static str,
        seconds: f64,
        expected: f64,
        zone: Zone,
        rate: f64,
    },
}

fn status(status: &'static str) -> Output {
    Output::Status { kind: "status", status }
}

fn to_js(outputs: Vec<Output>) -> Result<JsValue, JsValue> {
    serde_wasm_bindgen::to_value(&outputs).map_err(Into::into)
}

/// Moteur de décision : garde l'état du salon et l'horloge, et dit à chaque
/// instantané du lecteur quelle règle s'applique. Le worker exécute.
#[wasm_bindgen]
pub struct WatchPartySyncEngine {
    mode: String,
    master_state: Option<PlaybackState>,
    clock_offset_ms: f64,
    clock_samples: Vec<(f64, f64)>,
    correcting: bool,
}

impl WatchPartySyncEngine {
    fn waiting_status(&self) -> &'static str {
        if self.clock_samples.len() >= CALIBRATED_SAMPLES {
            "adjusting"
        } else {
            "calibrating"
        }
    }

    /// Ajoute une mesure d'horloge (décalage, aller-retour) et recalcule le décalage.
    fn push_clock_sample(&mut self, offset_ms: f64, round_trip_ms: f64) {
        self.clock_samples.push((offset_ms, round_trip_ms));
        if self.clock_samples.len() > CLOCK_SAMPLE_WINDOW {
            self.clock_samples.remove(0);
        }
        self.clock_offset_ms = estimate_offset(&self.clock_samples);
    }
}

#[wasm_bindgen]
impl WatchPartySyncEngine {
    #[wasm_bindgen(constructor)]
    pub fn new() -> WatchPartySyncEngine {
        WatchPartySyncEngine {
            mode: "classic".to_string(),
            master_state: None,
            clock_offset_ms: 0.0,
            clock_samples: Vec::new(),
            correcting: false,
        }
    }

    #[wasm_bindgen]
    pub fn reset(&mut self) {
        self.master_state = None;
        self.clock_offset_ms = 0.0;
        self.clock_samples.clear();
        self.correcting = false;
    }

    #[wasm_bindgen]
    pub fn set_mode(&mut self, mode: String) -> Result<JsValue, JsValue> {
        if mode != "classic" && mode != "pro" && mode != "lossless" {
            return Err(JsValue::from_str("Invalid sync mode"));
        }
        self.mode = mode;
        self.correcting = false;
        to_js(vec![status(if self.mode == "classic" { "classic" } else { self.waiting_status() })])
    }

    #[wasm_bindgen]
    pub fn ingest_master_state(&mut self, state: JsValue) -> Result<JsValue, JsValue> {
        self.master_state = Some(serde_wasm_bindgen::from_value(state)?);
        to_js(Vec::new())
    }

    #[wasm_bindgen]
    pub fn update_clock_offset(&mut self, result: JsValue) -> Result<JsValue, JsValue> {
        let probe: SyncProbeResult = serde_wasm_bindgen::from_value(result)?;
        let Some(client_received_at) = probe.client_received_at else {
            return to_js(Vec::new());
        };
        let round_trip_ms = client_received_at - probe.client_sent_at;
        self.push_clock_sample(probe.server_sent_at - (probe.client_sent_at + round_trip_ms / 2.0), round_trip_ms);
        to_js(Vec::new())
    }

    #[wasm_bindgen]
    pub fn clock_offset_ms(&self) -> f64 {
        self.clock_offset_ms
    }

    #[wasm_bindgen]
    pub fn tick(&mut self, snapshot: JsValue) -> Result<JsValue, JsValue> {
        let local: LocalPlayerSnapshot = serde_wasm_bindgen::from_value(snapshot)?;
        if self.mode == "classic" {
            return to_js(vec![status("classic")]);
        }
        let Some(master) = self.master_state.as_ref() else {
            return to_js(vec![status(self.waiting_status())]);
        };

        let room_rate = master.playback_rate.unwrap_or(1.0);
        let expected = if master.is_playing {
            master.position + (local.now + self.clock_offset_ms - master.updated_at).max(0.0) / 1000.0 * room_rate
        } else {
            master.position
        };
        let drift = expected - local.current_time;
        let verdict = decide(&self.mode, drift / room_rate, master.is_playing, local.is_playing, self.correcting);
        self.correcting = verdict.correcting;
        to_js(vec![
            status(status_for(verdict.zone)),
            Output::Drift { kind: "drift", seconds: drift, expected, zone: verdict.zone, rate: room_rate * verdict.rate },
        ])
    }
}
