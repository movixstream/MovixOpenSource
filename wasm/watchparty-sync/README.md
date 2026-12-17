# WatchParty Sync WASM

Moteur Rust/WASM de la synchro WatchParty : il dit, selon l'écart de chaque lecteur avec le salon, quelle règle des modes « Fluide » (`pro`) et « Synchro » (`lossless`) s'applique. Le worker exécute.

Sa copie JavaScript (`src/utils/watchpartySyncEngine.ts`) sert de repli et suit les mêmes règles : les cas de `tests/fixtures/watchpartySyncPolicy.json` passent sur les deux.

## Sortie attendue

Le bundle généré doit finir dans:

- `public/wasm/watchparty-sync/watchparty_sync.js`
- `public/wasm/watchparty-sync/watchparty_sync_bg.wasm`

Le Worker front essaie de charger ce bundle automatiquement. S'il est absent, il retombe sur le moteur JS.

## Prérequis

```bash
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.114 --locked
```

La version de `wasm-bindgen-cli` doit être celle de `Cargo.lock`.

## Tests

```bash
cargo test --manifest-path wasm/watchparty-sync/Cargo.toml
node --test tests/watchPartySyncPolicy.test.mjs
```

## Build release

Depuis la racine du repo:

```bash
cargo build --manifest-path wasm/watchparty-sync/Cargo.toml --target wasm32-unknown-unknown --release
wasm-bindgen --target web --out-dir public/wasm/watchparty-sync wasm/watchparty-sync/target/wasm32-unknown-unknown/release/watchparty_sync.wasm
```

## Build debug

```bash
cargo build --manifest-path wasm/watchparty-sync/Cargo.toml --target wasm32-unknown-unknown
wasm-bindgen --target web --out-dir public/wasm/watchparty-sync wasm/watchparty-sync/target/wasm32-unknown-unknown/debug/watchparty_sync.wasm
```

## API exportée

Le wrapper généré doit exposer:

- `default init()`
- `WatchPartySyncEngine`

Le Worker consomme ensuite:

- `new WatchPartySyncEngine()`
- `set_mode(mode)`
- `reset()`
- `ingest_master_state(state)`
- `ingest_schedule(event)`
- `update_clock_offset(result)`
- `clock_offset_ms()`
- `tick(localState)` : statut et verdict sur l'écart (`zone`, vitesse visée)
- `get_status()`
