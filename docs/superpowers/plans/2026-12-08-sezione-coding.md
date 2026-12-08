# Sezione Coding — piano di implementazione

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** aggiungere a Iris Notch una sezione Coding che usa OpenCode (scaricato dall'app) collegato a llama.cpp, con vista compatta nel notch, finestra staccabile, impostazioni separate ed esporta/importa della configurazione.

**Architecture:** il lato Rust scarica, configura e avvia un solo `opencode serve` su `127.0.0.1` con password casuale, e fa da client HTTP verso le sue API (ogni richiesta porta `?directory=<cartella progetto>`), girando gli eventi SSE all'interfaccia come `coding-event`. L'interfaccia è un solo modulo `coding.js` montato sia nel notch allargato (900×560) sia nella seconda finestra `coding`. La configurazione si esporta in un JSON versionato.

**Tech Stack:** Tauri 2, Rust (reqwest, tokio, serde, keyring già presenti), JS semplice senza build, OpenCode 1.19.6.

**Spec:** `docs/superpowers/specs/2026-12-08-sezione-coding-design.md`

## Global Constraints

- OpenCode fissato a `1.19.6`; binario Windows dal pacchetto npm `https://registry.npmjs.org/opencode-windows-x64/-/opencode-windows-x64-1.19.6.tgz` (Linux per i test: `opencode-linux-x64`). Installato in `data_dir/opencode/`.
- Server: `opencode serve --port <libera> --hostname 127.0.0.1`, `OPENCODE_SERVER_PASSWORD` casuale per avvio, utente `opencode`. Mai `0.0.0.0`.
- Provider OpenCode: id `iris`, npm `@ai-sdk/openai-compatible`, `baseURL` = `coding.llamaUrl` (default `http://192.168.41.100:8080/v1`), modello `coding.model` (default `brain`).
- Permessi di default per ogni sessione: `bash: ask`, `edit: allow`, tutto il resto come OpenCode. "Consenti tutto" = Iris risponde `once` da sola a ogni `permission.asked` di quella sessione; stato solo in memoria, mai salvato, mai `always`.
- Interruttore `coding.enabled` (default `false`): spento = nessun elemento Coding visibile, nessun download, nessun processo.
- Le API di OpenCode usate: `POST /session`, `GET /session`, `GET /session/{id}/message`, `POST /session/{id}/prompt_async`, `POST /session/{id}/abort`, `GET /session/{id}/diff`, `GET /event`, `POST /permission/{requestID}/reply` (`{"reply":"once"|"reject"}`), tutte con query `directory`.
- Export: `{"version":1,"app":"iris-notch","settings":{...},"secrets":{...}?,"projects":[...]?}`; esclusi sempre `islandSessions` e `pinnedLocal`.
- Testi UI corti, in italiano e inglese via `i18n.js`. Non allargare ciò che l'isola approva per Hermes: la modalità "Consenti tutto" vale solo per OpenCode.
- Versione `0.3.0` in `Cargo.toml`, `tauri.conf.json`, `package.json`; voce in `CHANGELOG.md`. Nessun tag.

## Review Focus

- **Cartella di rete lenta o NAS spento:** il controllo della cartella non deve bloccare l'interfaccia; deve rispondere entro 3 s con "non raggiungibile". Test in Task 2.
- **OpenCode muore o non parte** (porta occupata, antivirus): la sezione mostra un errore e un pulsante "Riprova", non resta in attesa per sempre. Test in Task 3.
- **Import di un file vecchio, rotto o di un'altra app:** rifiutato con messaggio, impostazioni invariate. Test in Task 6.
- **Permesso chiesto mentre il notch è chiuso:** l'isola diventa rossa e si apre come fa già per Hermes; un `permission.replied` arrivato da altrove toglie la richiesta. Test (mock) in Task 5.
- **Due progetti che lavorano insieme:** gli eventi di un progetto non finiscono nella chat dell'altro (filtro per `sessionID`). Test in Task 4.

---

### Task 1: Impostazioni Coding

**Files:**
- Modify: `app/src-tauri/src/settings.rs`
- Test: stesso file, `#[cfg(test)]`

**Interfaces:**
- Produces: `pub struct Coding { enabled: bool, llama_url: String, model: String, projects_dir: String, projects: Vec<Project> }`, `pub struct Project { name: String, path: String }`, campo `Settings.coding: Coding` (camelCase, `default`). Default: `enabled=false`, `llama_url="http://192.168.41.100:8080/v1"`, `model="brain"`, `projects_dir=""`.

- [ ] **Step 1: test** `coding_defaults_and_old_files`: `serde_json::from_str::<Settings>("{}")` dà `coding.enabled == false`, `coding.model == "brain"`; un JSON della 0.2.2 senza `coding` si legge senza errori.
- [ ] **Step 2:** `cargo test coding_defaults` → FAIL (campo assente).
- [ ] **Step 3:** aggiungere le struct e il campo.
- [ ] **Step 4:** `cargo test` → PASS.
- [ ] **Step 5:** commit `feat(coding): impostazioni della sezione Coding`.

### Task 2: Controllo delle cartelle progetto

**Files:**
- Create: `app/src-tauri/src/coding.rs` (prima parte)
- Modify: `app/src-tauri/Cargo.toml` (windows-sys feature `Win32_Storage_FileSystem`)

**Interfaces:**
- Produces: `pub async fn check_folder(path: &str) -> FolderCheck` con `#[derive(Serialize)] pub struct FolderCheck { ok: bool, network: bool, git: bool, error: Option<String> }`; `fn is_network_path(path: &str) -> bool` (UNC `\\` o `//`, su Windows anche unità con `GetDriveTypeW == DRIVE_REMOTE`).

- [ ] **Step 1: test** `network_paths`: `is_network_path(r"\\nas\progetti\x") == true`, `is_network_path(r"D:\Progetti") == false` (Linux: `"/home/x"` false). `check_folder_missing`: cartella inesistente → `ok=false`, `error` presente. `check_folder_git`: tempdir con `.git/` → `git=true`.
- [ ] **Step 2:** `cargo test coding::` → FAIL.
- [ ] **Step 3:** implementare; il controllo su disco gira in `spawn_blocking` dentro `tokio::time::timeout(3s)`: allo scadere `ok=false, error="non raggiungibile"` (testo via `settings::t`).
- [ ] **Step 4:** `cargo test coding::` → PASS.
- [ ] **Step 5:** commit `feat(coding): controllo cartelle locali e di rete`.

### Task 3: Installazione e avvio di OpenCode

**Files:**
- Create: `app/src-tauri/src/opencode.rs`
- Modify: `app/src-tauri/src/lib.rs` (stato e comandi)

**Interfaces:**
- Consumes: `settings::Coding`, `settings::data_dir`, pattern di download di `tts_local.rs` (`download` con evento di avanzamento).
- Produces:
  - `pub const VERSION: &str = "1.19.6";`
  - `pub fn status(app) -> Value` → `{"installed": bool, "version": String|null}`
  - `pub async fn install(app) -> Result<(), String>` (emette `opencode-install` `{msg, frac}`; estrae il `.tgz` con `tar`, copia `package/bin/opencode(.exe)`)
  - `pub fn config_json(c: &Coding) -> Value` (provider `iris`, `model: "iris/<model>"`, `permission: {"bash":"ask","edit":"allow"}`)
  - `pub struct Server { pub base: String, pub password: String, child: Child }`; `pub async fn start(app, c: &Coding) -> Result<Server, String>` (porta libera via `TcpListener::bind("127.0.0.1:0")`, scrive `data_dir/opencode/opencode.json`, env `OPENCODE_CONFIG`, attende `GET /config` 200 entro 15 s); `impl Drop for Server` uccide il processo.
  - comandi Tauri: `opencode_status`, `opencode_install`, `coding_start` (riavvia se già attivo), `coding_stop`.

- [ ] **Step 1: test** `config_has_provider_and_permissions`: `config_json` contiene `provider.iris.options.baseURL == llama_url`, `model == "iris/brain"`, `permission.bash == "ask"`, `permission.edit == "allow"`.
- [ ] **Step 2: test** `start_fails_cleanly` : binario inesistente → `Err` entro 15 s, nessun processo rimasto. Test `#[ignore]` `start_real_server`: con `OPENCODE_BIN` impostato, `start` risponde e `GET /session?directory=<tmp>` dà 200.
- [ ] **Step 3:** `cargo test opencode::` → FAIL.
- [ ] **Step 4:** implementare.
- [ ] **Step 5:** `cargo test opencode::` → PASS; `OPENCODE_BIN=/tmp/oc/node_modules/opencode-linux-x64/bin/opencode cargo test opencode:: -- --include-ignored` → PASS.
- [ ] **Step 6:** commit `feat(coding): scarica e avvia OpenCode`.

### Task 4: Client delle API e flusso eventi

**Files:**
- Modify: `app/src-tauri/src/coding.rs`, `app/src-tauri/src/lib.rs`

**Interfaces:**
- Consumes: `opencode::Server` (`base`, `password`).
- Produces, comandi Tauri (tutti con `dir: String`): `coding_sessions(dir) -> Value`, `coding_create(dir, title) -> Value`, `coding_messages(dir, session_id) -> Value`, `coding_send(dir, session_id, text)`, `coding_abort(dir, session_id)`, `coding_diff(dir, session_id) -> Value` (lista `FileDiff`: `path,status,additions,deletions,patch`), `coding_reply(dir, request_id, reply)` con `reply ∈ {"once","reject"}` (altri valori → `Err`), `coding_check_folder(path) -> FolderCheck`.
- Un task per progetto aperto segue `GET /event?directory=` e emette `coding-event` `{dir, event}` a tutte le finestre; riconnessione come `Hermes::follow` (fino a 5 tentativi), poi `{dir, event:{type:"iris.disconnected"}}`.
- `fn session_of(ev: &Value) -> Option<&str>`: legge `properties.sessionID` / `data.sessionID` / `properties.info.sessionID`.

- [ ] **Step 1: test** `reply_rejects_always`: `coding_reply(..., "always")` → `Err`. `session_of_reads_known_shapes`: eventi `message.part.updated`, `permission.asked`, `session.idle` d'esempio → id corretto.
- [ ] **Step 2: test** `#[ignore]` contro server reale: `coding_create` poi `coding_sessions` la elenca; `coding_diff` su sessione nuova → `[]`.
- [ ] **Step 3:** `cargo test coding::` → FAIL; implementare; PASS (anche `--include-ignored` con `OPENCODE_BIN`).
- [ ] **Step 4:** commit `feat(coding): client OpenCode ed eventi`.

### Task 5: Interfaccia Coding (vista compatta nel notch)

**Files:**
- Create: `app/ui/coding.js`
- Modify: `app/ui/index.html`, `app/ui/app.js`, `app/ui/backend.js`, `app/ui/mock.js`, `app/ui/styles.css`, `app/ui/i18n.js`

**Interfaces:**
- Consumes: comandi del Task 3–4; evento `coding-event`.
- Produces: `Iris.coding.mount(root: HTMLElement, opts: {layout: "compact"|"window"})`, `Iris.coding.setProject(path)`, `Iris.coding.onAttention(cb)` (cb(true) quando c'è un permesso in attesa).
- `backend.js`: metodi `codingStatus, codingInstall, codingStart, codingStop, codingSessions, codingCreate, codingMessages, codingSend, codingAbort, codingDiff, codingReply, codingCheckFolder, onCodingEvent, onOpencodeInstall`. `mock.js`: stessi metodi con un finto progetto, un finto permesso `npm install jsonwebtoken` e un diff d'esempio.

Contenuto (come il mockup "B + C"): selettore Chat/Coding nella testata (solo se `coding.enabled`); colonna progetti + sessioni + "+ Aggiungi cartella" (dialogo cartella Tauri); chat con messaggi, righe strumento, richiesta permesso (comando, "Consenti una volta", "Nega"), elenco file modificati espandibile con il patch colorato; sotto: selettore "Chiedi prima / Consenti tutto" (riparte da "Chiedi prima" a ogni sessione nuova o cambiata), campo testo, microfono (riusa la registrazione esistente), invio/stop; pulsante "Apri in finestra". Avvisi: cartella di rete, cartella non raggiungibile, OpenCode non installato (pulsante Installa con barra), OpenCode non avviato (Riprova). In modalità Coding l'isola espansa usa `EXP_CODING = {w: 900, h: 560}` al posto di `EXP`.

- [ ] **Step 1:** demo nel browser: `python3 tools/bundle_demo.py`, aprire `design/isola-demo.html`, con il mock verificare a mano: permesso → occhi rossi e richiesta visibile; "Consenti tutto" approva da solo il successivo; nuova sessione → torna "Chiedi prima"; eventi con `sessionID` di un altro progetto non compaiono.
- [ ] **Step 2:** `coding.enabled=false` nel mock → nessun selettore Chat/Coding, nessuna chiamata `coding*` (contatore nel mock a 0).
- [ ] **Step 3:** commit `feat(coding): vista Coding nel notch`.

### Task 6: Finestra staccata, impostazioni Coding, esporta/importa

**Files:**
- Create: `app/ui/coding.html`, `app/src-tauri/src/config_io.rs`
- Modify: `app/src-tauri/src/lib.rs`, `app/src-tauri/capabilities/default.json` (aggiungere finestra `coding`), `app/ui/index.html`, `app/ui/app.js`, `app/ui/i18n.js`, `app/ui/backend.js`

**Interfaces:**
- Produces: comando `open_coding_window(project: Option<String>)`: crea o porta in primo piano la finestra `coding` (decorazioni normali, 1100×680, ridimensionabile, una sola istanza) che carica `coding.html` → `Iris.coding.mount(document.body, {layout:"window"})`.
- `config_io.rs`: `pub fn export(s: &Settings, include_keys: bool, include_projects: bool) -> Value`; `pub fn preview(file: &Value) -> Result<Value, String>` (riassunto: indirizzi, quante chiavi, progetti); `pub fn apply(current: &Settings, file: &Value) -> Result<(Settings, Secrets), String>`. Comandi `config_export(path, include_keys, include_projects)`, `config_preview(path)`, `config_import(path, project_paths: Vec<Project>)`.

Impostazioni normali: sezione "Sezione Coding" (interruttore + link "Impostazioni Coding ›"), sezione "Configurazione" (Esporta…, Importa…, casella "Includi le chiavi API", casella "Includi progetti"). Pagina "Impostazioni Coding": indirizzo llama.cpp + Test (`GET <url>/models`), modello, stato e "Aggiorna" di OpenCode, cartella progetti predefinita, nota sui permessi. Import: anteprima → per ogni progetto chiede la cartella su questo PC (saltabile) → conferma → applica.

- [ ] **Step 1: test** `export_without_keys` (nessuna chiave nel JSON), `export_without_projects`, `export_excludes_session_lists`, `import_roundtrip` (export → apply dà le stesse impostazioni), `import_rejects_bad_files` (`{}`, `{"version":2}`, `{"app":"altro"}`, JSON non valido → `Err`, nessuna modifica).
- [ ] **Step 2:** `cargo test config_io::` → FAIL; implementare; PASS.
- [ ] **Step 3:** demo nel browser: impostazioni normali mostrano interruttore e link; pagina Coding separata; con l'interruttore spento la sezione sparisce.
- [ ] **Step 4:** commit `feat(coding): finestra staccata, impostazioni ed esporta/importa`.

### Task 7: Versione, documentazione, verifica

**Files:**
- Modify: `app/src-tauri/Cargo.toml`, `app/src-tauri/tauri.conf.json`, `app/package.json`, `CHANGELOG.md`, `README.md` (paragrafo Coding, IT+EN), `docs/hermes-setup.md` (nota `parallel = 2` nel preset llama.cpp)

- [ ] **Step 1:** versione `0.3.0` nei tre file; voce CHANGELOG.
- [ ] **Step 2:** `cd app/src-tauri && cargo test && cargo clippy -- -D warnings` → tutto verde.
- [ ] **Step 3:** commit `chore: 0.3.0`, push del branch, PR verso `main` con: cosa fa, come provarlo su Windows, cosa non è stato provato (build Windows, modello reale), nota su "Consenti tutto".

Fuori da questo piano (spec): storico sessioni nell'esporta (`opencode export/import` esistono, ma il ricollegamento al nuovo percorso va provato), avviso "finito", comandi vocali, "Annulla tutto", editor `AGENTS.md`.
