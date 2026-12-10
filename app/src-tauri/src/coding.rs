//! Sezione Coding: controllo delle cartelle progetto e client delle API di OpenCode.

use serde::Serialize;
use std::path::Path;
use std::time::Duration;

use crate::settings::t;

#[derive(Serialize, Debug, Clone)]
pub struct FolderCheck {
    pub ok: bool,
    /// cartella di rete (NAS, percorso \\server o unità mappata): funziona ma è più lenta
    pub network: bool,
    pub git: bool,
    pub error: Option<String>,
}

pub fn is_network_path(path: &str) -> bool {
    if path.starts_with(r"\\") || path.starts_with("//") {
        return true;
    }
    #[cfg(windows)]
    {
        let b = path.as_bytes();
        if b.len() >= 2 && b[1] == b':' {
            use windows_sys::Win32::Storage::FileSystem::GetDriveTypeW;
            const DRIVE_REMOTE: u32 = 4;
            let root: Vec<u16> = format!("{}:\\", b[0] as char).encode_utf16().chain(Some(0)).collect();
            return unsafe { GetDriveTypeW(root.as_ptr()) } == DRIVE_REMOTE;
        }
    }
    false
}

/// Controlla la cartella senza bloccare: un NAS spento può tenere ferma una lettura per decine di secondi.
pub async fn check_folder(path: &str) -> FolderCheck {
    let network = is_network_path(path);
    let p = path.to_string();
    let job = tokio::task::spawn_blocking(move || {
        let dir = Path::new(&p);
        (dir.is_dir(), dir.join(".git").exists())
    });
    match tokio::time::timeout(Duration::from_secs(3), job).await {
        Ok(Ok((true, git))) => FolderCheck { ok: true, network, git, error: None },
        Ok(_) => FolderCheck { ok: false, network, git: false, error: Some(t("Cartella non trovata", "Folder not found")) },
        Err(_) => FolderCheck { ok: false, network, git: false, error: Some(t("Cartella non raggiungibile (NAS spento o rete assente?)", "Folder not reachable (NAS off or no network?)")) },
    }
}

/* ---------------- processo OpenCode e comandi ---------------- */

use serde_json::Value;
use tauri::{AppHandle, Manager};

#[derive(Default)]
pub struct CodingState {
    pub server: tokio::sync::Mutex<Option<crate::opencode::Server>>,
    /// cartelle di cui stiamo già seguendo gli eventi
    pub following: std::sync::Mutex<HashMap<String, tauri::async_runtime::JoinHandle<()>>>,
    /// finestre di sessione staccate: etichetta -> sessione che mostrano
    pub windows: std::sync::Mutex<HashMap<String, String>>,
}

fn coding_settings(app: &AppHandle) -> crate::settings::Coding {
    app.state::<crate::AppState>().settings.lock().unwrap().coding.clone()
}

#[tauri::command]
pub fn opencode_status(app: AppHandle) -> Value {
    crate::opencode::status(&app)
}

#[tauri::command]
pub async fn opencode_install(app: AppHandle) -> Result<(), String> {
    // su Windows l'exe in uso non si sovrascrive: prima si ferma il server (le viste lo riavviano dopo)
    coding_stop(app.clone()).await;
    let r = crate::opencode::install(&app).await;
    if let Err(e) = &r {
        crate::log::write(&app, "errore", &format!("installazione OpenCode: {e}"));
    }
    // fine, riuscita o no: tutte le viste tolgono la barra (anche quelle che non hanno avviato lo scaricamento)
    let _ = app.emit("opencode-install", json!({ "done": true, "error": r.as_ref().err() }));
    r
}

/// avvia (o riavvia, se le impostazioni sono cambiate) il server OpenCode
#[tauri::command]
pub async fn coding_start(app: AppHandle) -> Result<(), String> {
    let c = coding_settings(&app);
    if !c.enabled {
        return Err(t("La sezione Coding è spenta", "The Coding section is off"));
    }
    let st = app.state::<CodingState>();
    let mut g = st.server.lock().await;
    if let Some(s) = g.as_mut() {
        let alive = s.alive();
        if !crate::opencode::needs_restart(&s.coding, &c, alive) {
            return Ok(());
        }
    }
    *g = None; // il Drop chiude il processo precedente
    // i flussi eventi del processo vecchio si fermano qui: finendo da soli toglierebbero quelli nuovi dall'elenco
    st.following.lock().unwrap().drain().for_each(|(_, h)| h.abort());
    let r = crate::opencode::start(&app, &c).await;
    match r {
        Ok(s) => {
            *g = Some(s);
            Ok(())
        }
        Err(e) => {
            crate::log::write(&app, "errore", &format!("avvio OpenCode: {e}"));
            Err(e)
        }
    }
}

#[tauri::command]
pub async fn coding_stop(app: AppHandle) {
    *app.state::<CodingState>().server.lock().await = None;
}

pub fn stop_now(app: &AppHandle) {
    if let Ok(mut g) = app.state::<CodingState>().server.try_lock() {
        *g = None;
    }
}

/* ---------------- API di OpenCode ---------------- */

use serde_json::json;
use std::collections::HashMap;
use tauri::Emitter;

pub fn valid_reply(reply: &str) -> Result<(), String> {
    match reply {
        "once" | "reject" => Ok(()),
        _ => Err(format!("risposta non ammessa: {reply}")),
    }
}

#[derive(Clone)]
pub struct Api {
    base: String,
    password: String,
    http: reqwest::Client,
}

impl Api {
    pub fn new(base: &str, password: &str) -> Self {
        Self { base: base.to_string(), password: password.to_string(), http: reqwest::Client::new() }
    }

    fn req(&self, m: reqwest::Method, path: &str, dir: &str) -> reqwest::RequestBuilder {
        self.http.request(m, format!("{}{path}", self.base)).basic_auth("opencode", Some(&self.password)).query(&[("directory", dir)])
    }

    async fn send(rb: reqwest::RequestBuilder) -> Result<Value, String> {
        let r = rb.timeout(Duration::from_secs(30)).send().await.map_err(|e| format!("OpenCode: {e}"))?;
        let status = r.status();
        let text = r.text().await.unwrap_or_default();
        if !status.is_success() {
            return Err(format!("OpenCode {status}: {}", text.chars().take(300).collect::<String>()));
        }
        Ok(if text.trim().is_empty() { Value::Null } else { serde_json::from_str(&text).unwrap_or(Value::String(text)) })
    }

    /// solo le sessioni di quella cartella, le più recenti prima
    pub async fn sessions(&self, dir: &str) -> Result<Value, String> {
        let v = Self::send(self.req(reqwest::Method::GET, "/session", dir)).await?;
        let mut list: Vec<Value> = v.as_array().cloned().unwrap_or_default().into_iter().filter(|x| x["directory"].as_str().is_none_or(|d| same_dir(d, dir))).collect();
        list.sort_by_key(|x| std::cmp::Reverse(x["time"]["updated"].as_i64().unwrap_or(0)));
        Ok(Value::Array(list))
    }

    pub async fn create(&self, dir: &str, title: &str) -> Result<Value, String> {
        Self::send(self.req(reqwest::Method::POST, "/session", dir).json(&json!({ "title": title }))).await
    }

    pub async fn rename(&self, dir: &str, id: &str, title: &str) -> Result<(), String> {
        Self::send(self.req(reqwest::Method::PATCH, &format!("/session/{id}"), dir).json(&json!({ "title": title }))).await.map(|_| ())
    }

    pub async fn remove(&self, dir: &str, id: &str) -> Result<(), String> {
        Self::send(self.req(reqwest::Method::DELETE, &format!("/session/{id}"), dir)).await.map(|_| ())
    }

    pub async fn messages(&self, dir: &str, id: &str) -> Result<Value, String> {
        Self::send(self.req(reqwest::Method::GET, &format!("/session/{id}/message"), dir)).await
    }

    pub async fn prompt(&self, dir: &str, id: &str, text: &str, files: &[Value], model: Option<Value>) -> Result<(), String> {
        let mut body = json!({ "parts": prompt_parts(text, files)? });
        if let Some(m) = model {
            body["model"] = m;
        }
        Self::send(self.req(reqwest::Method::POST, &format!("/session/{id}/prompt_async"), dir).json(&body)).await.map(|_| ())
    }

    pub async fn abort(&self, dir: &str, id: &str) -> Result<(), String> {
        Self::send(self.req(reqwest::Method::POST, &format!("/session/{id}/abort"), dir)).await.map(|_| ())
    }

    pub async fn diff(&self, dir: &str, id: &str) -> Result<Value, String> {
        Self::send(self.req(reqwest::Method::GET, &format!("/session/{id}/diff"), dir)).await
    }

    pub async fn reply(&self, dir: &str, request_id: &str, reply: &str) -> Result<(), String> {
        valid_reply(reply)?;
        Self::send(self.req(reqwest::Method::POST, &format!("/permission/{request_id}/reply"), dir).json(&json!({ "reply": reply }))).await.map(|_| ())
    }

    /// segue gli eventi della cartella finché la connessione regge (fino a 5 riprese)
    pub async fn follow(&self, dir: String, emit: impl Fn(Value) + Send) {
        use futures_util::StreamExt;
        let mut retries = 0;
        loop {
            let rb = self.http.get(format!("{}/event", self.base)).basic_auth("opencode", Some(&self.password)).query(&[("directory", dir.as_str())]).header("Accept", "text/event-stream");
            if let Ok(r) = rb.send().await {
                if r.status().is_success() {
                    retries = 0;
                    let mut stream = r.bytes_stream();
                    let mut buf = Vec::new();
                    while let Some(Ok(chunk)) = stream.next().await {
                        buf.extend_from_slice(&chunk);
                        drain_frames(&mut buf).into_iter().for_each(&emit);
                    }
                }
            }
            retries += 1;
            if retries > 5 {
                emit(json!({ "type": "iris.disconnected", "properties": {} }));
                return;
            }
            tokio::time::sleep(Duration::from_millis(800 * retries)).await;
        }
    }
}

/// toglie da `buf` le cornici SSE complete e le restituisce; il resto (anche un carattere a metà) aspetta il pezzo dopo
fn drain_frames(buf: &mut Vec<u8>) -> Vec<Value> {
    let mut out = Vec::new();
    while let Some(pos) = buf.windows(2).position(|w| w == b"\n\n") {
        let frame: Vec<u8> = buf.drain(..pos + 2).collect();
        let text = String::from_utf8_lossy(&frame);
        let data: String = text.lines().filter_map(|l| l.strip_prefix("data:")).map(str::trim_start).collect();
        if let Ok(ev) = serde_json::from_str::<Value>(&data) {
            out.push(ev);
        }
    }
    out
}

fn same_dir(a: &str, b: &str) -> bool {
    let n = |s: &str| s.replace('\\', "/").trim_end_matches('/').to_lowercase();
    n(a) == n(b)
}

async fn api(app: &AppHandle) -> Result<Api, String> {
    let st = app.state::<CodingState>();
    let g = st.server.lock().await;
    g.as_ref().map(|s| Api::new(&s.base, &s.password)).ok_or_else(|| t("OpenCode non è avviato", "OpenCode isn't running"))
}

#[tauri::command]
pub async fn coding_check_folder(path: String) -> FolderCheck {
    check_folder(&path).await
}

#[tauri::command]
pub async fn coding_sessions(app: AppHandle, dir: String) -> Result<Value, String> {
    api(&app).await?.sessions(&dir).await
}

#[tauri::command]
pub async fn coding_create(app: AppHandle, dir: String, title: String) -> Result<Value, String> {
    api(&app).await?.create(&dir, &title).await
}

#[tauri::command]
pub async fn coding_rename(app: AppHandle, dir: String, session_id: String, title: String) -> Result<(), String> {
    let title = title.trim();
    if title.is_empty() {
        return Err(t("Il nome non può essere vuoto", "The name can't be empty"));
    }
    api(&app).await?.rename(&dir, &session_id, title).await
}

#[tauri::command]
pub async fn coding_delete(app: AppHandle, dir: String, session_id: String) -> Result<(), String> {
    api(&app).await?.remove(&dir, &session_id).await
}

#[tauri::command]
pub async fn coding_messages(app: AppHandle, dir: String, session_id: String) -> Result<Value, String> {
    api(&app).await?.messages(&dir, &session_id).await
}

#[tauri::command]
pub async fn coding_send(app: AppHandle, dir: String, session_id: String, text: String, files: Option<Vec<Value>>, model: Option<String>) -> Result<(), String> {
    // un modello tolto dalle impostazioni nel frattempo: si torna al principale
    let m = crate::opencode::model_ref(&coding_settings(&app), model.as_deref().unwrap_or("")).or_else(|| crate::opencode::model_ref(&coding_settings(&app), ""));
    api(&app).await?.prompt(&dir, &session_id, &text, &files.unwrap_or_default(), m).await
}

/// testo più allegati come parti di OpenCode; gli allegati arrivano dall'interfaccia come file "data:" (immagini, codice, MD)
pub fn prompt_parts(text: &str, files: &[Value]) -> Result<Vec<Value>, String> {
    let mut parts = Vec::new();
    if !text.trim().is_empty() {
        parts.push(json!({ "type": "text", "text": text }));
    }
    for f in files {
        let (mime, url) = (f["mime"].as_str().unwrap_or(""), f["url"].as_str().unwrap_or(""));
        if mime.is_empty() || !url.starts_with("data:") {
            return Err(t("Allegato non valido", "Invalid attachment"));
        }
        parts.push(json!({ "type": "file", "mime": mime, "url": url, "filename": f["filename"].as_str().unwrap_or("file") }));
    }
    if parts.is_empty() {
        return Err(t("Messaggio vuoto", "Empty message"));
    }
    Ok(parts)
}

#[tauri::command]
pub async fn coding_abort(app: AppHandle, dir: String, session_id: String) -> Result<(), String> {
    api(&app).await?.abort(&dir, &session_id).await
}

#[tauri::command]
pub async fn coding_diff(app: AppHandle, dir: String, session_id: String) -> Result<Value, String> {
    api(&app).await?.diff(&dir, &session_id).await
}

#[tauri::command]
pub async fn coding_reply(app: AppHandle, dir: String, request_id: String, reply: String) -> Result<(), String> {
    valid_reply(&reply)?;
    api(&app).await?.reply(&dir, &request_id, &reply).await
}

/// comincia a girare all'interfaccia gli eventi della cartella (una volta sola per cartella)
#[tauri::command]
pub async fn coding_follow(app: AppHandle, dir: String) -> Result<(), String> {
    let api = api(&app).await?;
    ensure_context(&dir);
    let st = app.state::<CodingState>();
    let mut f = st.following.lock().unwrap();
    if f.contains_key(&dir) {
        return Ok(());
    }
    let handle = app.clone();
    let key = dir.clone();
    let task = tauri::async_runtime::spawn(async move {
        let d = dir.clone();
        let h = handle.clone();
        api.follow(dir.clone(), move |ev| {
            let _ = h.emit("coding-event", json!({ "dir": d, "event": ev }));
        })
        .await;
        handle.state::<CodingState>().following.lock().unwrap().remove(&dir);
    });
    f.insert(key, task);
    Ok(())
}

/* ---------------- contesto condiviso tra le sessioni ---------------- */

/// file nella cartella del progetto che OpenCode passa a ogni sessione (vedi `instructions` in opencode.rs)
pub const CONTEXT_FILE: &str = "IRIS-CONTESTO.md";

const CONTEXT_TEMPLATE: &str = "# Contesto del progetto

Memoria condivisa tra tutte le sessioni di Iris su questo progetto. Ogni sessione la riceve all'avvio.

## Regole per l'agente
- Prima di iniziare leggi questo file: cosa è già fatto, cosa è in corso in altre sessioni, cosa resta da fare.
- Quando inizi un compito scrivilo in \"In corso\" (data e titolo breve), così un'altra sessione non lo rifà.
- Quando finisci o ti fermi aggiorna il file: sposta il compito in \"Fatto\" con una riga di riepilogo e scrivi in \"Da fare\" cosa resta e i problemi trovati.
- Le decisioni importanti (scelte di struttura, librerie, convenzioni) vanno in \"Decisioni\".
- Tieni il file breve: riassumi, niente codice o log. Modifica solo le righe che servono e non cancellare il lavoro delle altre sessioni.

## Decisioni

## In corso

## Fatto

## Da fare
";

/// crea il file di contesto se manca; non lo tocca mai se c'è già (cartelle in sola lettura: si va avanti senza)
pub fn ensure_context(dir: &str) {
    let f = Path::new(dir).join(CONTEXT_FILE);
    if Path::new(dir).is_dir() && !f.exists() {
        let _ = std::fs::write(f, CONTEXT_TEMPLATE);
    }
}

/* ---------------- progetti, finestra, configurazione ---------------- */

fn save_projects(app: &AppHandle, projects: Vec<crate::settings::Project>) -> Result<(), String> {
    let st = app.state::<crate::AppState>();
    let mut s = st.settings.lock().unwrap();
    s.coding.projects = projects;
    crate::settings::save(app, &s)
}

#[tauri::command]
pub fn coding_add_project(app: AppHandle, name: String, path: String) -> Result<(), String> {
    let mut list = coding_settings(&app).projects;
    if !list.iter().any(|p| p.path == path) {
        list.push(crate::settings::Project { name, path });
    }
    save_projects(&app, list)
}

/// cartella dove nascono i progetti nuovi: quella scelta nelle impostazioni, altrimenti Documenti\Progetti Iris
fn projects_base(app: &AppHandle) -> std::path::PathBuf {
    let d = coding_settings(app).projects_dir;
    if !d.trim().is_empty() {
        return d.trim().into();
    }
    app.path().document_dir().unwrap_or_else(|_| std::env::temp_dir()).join("Progetti Iris")
}

/// "nome" → cartella nuova dentro `base`; percorso completo (C:\…, \\nas\…, /…) → quella cartella
fn resolve_project(base: &Path, input: &str) -> Result<std::path::PathBuf, String> {
    let s = input.trim();
    let b = s.as_bytes();
    let full = Path::new(s).is_absolute() || s.starts_with("\\\\") || s.starts_with("//") || (b.len() > 2 && b[1] == b':' && (b[2] == b'\\' || b[2] == b'/') && b[0].is_ascii_alphabetic());
    if full {
        return Ok(s.into());
    }
    if s.is_empty() || s == "." || s == ".." || s.chars().any(|c| "/\\:*?\"<>|".contains(c)) {
        return Err(t("Scrivi un nome (senza / \\ : * ? \" < > |) oppure il percorso completo di una cartella", "Type a name (no / \\ : * ? \" < > |) or the full path of a folder"));
    }
    Ok(base.join(s))
}

#[tauri::command]
pub fn coding_projects_dir(app: AppHandle) -> String {
    projects_base(&app).to_string_lossy().into_owned()
}

/// crea (se manca) la cartella del progetto e lo aggiunge all'elenco; risponde con {name, path}
#[tauri::command]
pub async fn coding_new_project(app: AppHandle, input: String) -> Result<crate::settings::Project, String> {
    let path = resolve_project(&projects_base(&app), &input)?;
    let p = path.clone();
    // su un NAS spento create_dir_all può restare appeso: stesso limite di 3 s del controllo cartelle
    tokio::time::timeout(Duration::from_secs(3), tokio::task::spawn_blocking(move || std::fs::create_dir_all(&p)))
        .await
        .map_err(|_| t("La cartella non risponde (rete lenta o NAS spento?)", "The folder is not answering (slow network or NAS off?)"))?
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("{}: {e}", path.display()))?;
    let path = path.to_string_lossy().into_owned();
    let name = path.trim_end_matches(['/', '\\']).rsplit(['/', '\\']).next().unwrap_or(&path).to_string();
    coding_add_project(app, name.clone(), path.clone())?;
    Ok(crate::settings::Project { name, path })
}

#[tauri::command]
pub fn coding_remove_project(app: AppHandle, path: String) -> Result<(), String> {
    let list = coding_settings(&app).projects.into_iter().filter(|p| p.path != path).collect();
    save_projects(&app, list)
}

/// prova l'indirizzo di llama.cpp (o di un server compatibile OpenAI) e ne elenca i modelli
#[tauri::command]
pub async fn coding_test_llama(url: String) -> Result<Value, String> {
    let u = format!("{}/models", url.trim_end_matches('/'));
    let r = reqwest::Client::new().get(&u).timeout(Duration::from_secs(8)).send().await.map_err(|e| format!("{u}: {e}"))?;
    if !r.status().is_success() {
        return Err(format!("{u}: {}", r.status()));
    }
    let v: Value = r.json().await.map_err(|e| e.to_string())?;
    let models: Vec<Value> = v["data"].as_array().cloned().unwrap_or_default().into_iter().filter_map(|m| m["id"].as_str().map(|s| Value::String(s.into()))).collect();
    Ok(json!({ "ok": true, "models": models }))
}

/// stato del modello principale (llama.cpp): slot da /slots e contatori da /metrics (serve --metrics).
/// La velocità "di adesso" la calcola l'interfaccia dalla differenza tra due letture.
#[tauri::command]
pub async fn llama_status(app: AppHandle) -> Result<Value, String> {
    let c = coding_settings(&app);
    let base = c.llama_url.trim_end_matches('/').trim_end_matches("/v1").to_string();
    if base.is_empty() {
        return Err("Indirizzo del modello vuoto".into());
    }
    let http = reqwest::Client::builder().timeout(Duration::from_secs(3)).build().map_err(|e| e.to_string())?;
    // ?model= serve solo in modalità router; gli altri server lo ignorano
    let q = format!("?model={}", c.model);
    let get = |path: &str| http.get(format!("{base}{path}{q}")).send();
    let slots = match get("/slots").await {
        Ok(r) if r.status().is_success() => r.json::<Value>().await.ok(),
        Ok(_) => None,
        Err(e) => return Err(format!("{base}: {e}")),
    };
    let metrics = match get("/metrics").await {
        Ok(r) if r.status().is_success() => r.text().await.ok().map(|t| parse_metrics(&t)),
        _ => None,
    };
    let slots: Vec<Value> = slots.and_then(|v| v.as_array().cloned()).unwrap_or_default().iter().map(|s| json!({
        "id": s["id"], "ctx": s["n_ctx"], "busy": s["is_processing"].as_bool().unwrap_or(false),
        "decoded": s["next_token"]["n_decoded"],
    })).collect();
    Ok(json!({ "slots": slots, "metrics": metrics }))
}

/// righe Prometheus `llamacpp:nome valore` (le altre e i commenti si saltano)
fn parse_metrics(text: &str) -> HashMap<String, f64> {
    text.lines()
        .filter_map(|l| l.strip_prefix("llamacpp:"))
        .filter_map(|l| {
            let mut it = l.split_whitespace();
            let (k, v) = (it.next()?, it.next()?.parse().ok()?);
            Some((k.split('{').next()?.to_string(), v))
        })
        .collect()
}

/// una sessione staccata in una finestra sua: stile dell'app (barra disegnata da noi) ma si ridimensiona, si riduce
/// nella barra delle applicazioni, si ingrandisce e si aggancia ai lati. Dentro si cambia progetto e sessione.
/// Se la sessione è già in una finestra, si porta davanti quella.
#[tauri::command]
pub async fn open_coding_window(app: AppHandle, project: Option<String>, session: Option<String>) -> Result<(), String> {
    let st = app.state::<CodingState>();
    let open = session.as_ref().and_then(|s| st.windows.lock().unwrap().iter().find(|(_, v)| *v == s).map(|(k, _)| k.clone()));
    if let Some(w) = open.and_then(|l| app.get_webview_window(&l)) {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return Ok(());
    }
    static NEXT: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(1);
    let label = format!("coding-{}", NEXT.fetch_add(1, std::sync::atomic::Ordering::Relaxed));
    let mut q = Vec::new();
    if let Some(p) = &project {
        q.push(format!("project={}", urlencode(p)));
    }
    if let Some(s) = &session {
        q.push(format!("session={}", urlencode(s)));
    }
    let url = if q.is_empty() { "coding.html".to_string() } else { format!("coding.html?{}", q.join("&")) };
    let mut b = tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::App(url.into()));
    // WebView2: tutte le finestre dell'app devono partire con gli stessi argomenti della principale,
    // altrimenti la finestra nuova non riesce a creare il suo WebView e si richiude subito
    if let Some(args) = app.config().app.windows.first().and_then(|w| w.additional_browser_args.clone()) {
        b = b.additional_browser_args(&args);
    }
    // riparte dove e grande come l'ultima chiusa
    let (x, y, ww, wh) = last_window_rect(&app).unwrap_or((f64::NAN, f64::NAN, 900.0, 680.0));
    b = b.title("Iris · Coding").decorations(false).resizable(true).inner_size(ww, wh).min_inner_size(420.0, 360.0);
    if x.is_finite() && y.is_finite() {
        b = b.position(x, y);
    }
    let w = b.build().map_err(|e| e.to_string())?;
    st.windows.lock().unwrap().insert(label.clone(), session.unwrap_or_default());
    emit_detached(&app);
    let (h, w2) = (app.clone(), w.clone());
    w.on_window_event(move |ev| match ev {
        tauri::WindowEvent::CloseRequested { .. } => save_window_rect(&h, &w2),
        // chiusa: la sessione torna nell'isola
        tauri::WindowEvent::Destroyed => {
            h.state::<CodingState>().windows.lock().unwrap().remove(&label);
            emit_detached(&h);
        }
        _ => {}
    });
    Ok(())
}

/// l'isola segna nell'elenco le sessioni aperte anche in una finestra
fn emit_detached(app: &AppHandle) {
    let _ = app.emit("coding-detached", json!({ "sessions": coding_detached(app.clone()) }));
}

fn window_rect_file(app: &AppHandle) -> std::path::PathBuf {
    crate::settings::data_dir(app).join("coding-window.json")
}

/// posizione e misura (pixel logici) dell'ultima finestra di sessione chiusa
fn last_window_rect(app: &AppHandle) -> Option<(f64, f64, f64, f64)> {
    let v: Value = serde_json::from_str(&std::fs::read_to_string(window_rect_file(app)).ok()?).ok()?;
    let r = (v["x"].as_f64()?, v["y"].as_f64()?, v["w"].as_f64()?, v["h"].as_f64()?);
    // shortcut: non controlla che quel punto sia ancora su uno schermo collegato; se serve, si aggiunge il controllo sui monitor
    (r.2 >= 300.0 && r.3 >= 200.0).then_some(r)
}

fn save_window_rect(app: &AppHandle, w: &tauri::WebviewWindow) {
    if w.is_minimized().unwrap_or(false) || w.is_maximized().unwrap_or(false) {
        return;
    }
    let (Ok(p), Ok(s), Ok(k)) = (w.outer_position(), w.inner_size(), w.scale_factor()) else { return };
    let (p, s) = (p.to_logical::<f64>(k), s.to_logical::<f64>(k));
    let _ = std::fs::write(window_rect_file(app), json!({ "x": p.x, "y": p.y, "w": s.width, "h": s.height }).to_string());
}

/// sessioni aperte ora in una finestra staccata
#[tauri::command]
pub fn coding_detached(app: AppHandle) -> Vec<String> {
    app.state::<CodingState>().windows.lock().unwrap().values().filter(|s| !s.is_empty()).cloned().collect()
}

/// la finestra dice quale sessione sta mostrando (cambia dalla tendina in alto)
#[tauri::command]
pub fn coding_window_session(app: AppHandle, window: tauri::WebviewWindow, session: String) {
    app.state::<CodingState>().windows.lock().unwrap().insert(window.label().to_string(), session);
    emit_detached(&app);
}

fn urlencode(s: &str) -> String {
    s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect()
}

#[tauri::command]
pub fn config_export(app: AppHandle, include_keys: bool, include_projects: bool) -> Result<Value, String> {
    let s = app.state::<crate::AppState>().settings.lock().unwrap().clone();
    let g = crate::settings::get_secret;
    let keys = include_keys.then(|| (g("hermes"), g("stt"), g("tts")));
    let file = crate::config_io::export(&s, keys, include_projects);
    let dir = app.path().download_dir().unwrap_or_else(|_| crate::settings::data_dir(&app));
    let path = dir.join("iris-config.json");
    std::fs::write(&path, serde_json::to_string_pretty(&file).unwrap_or_default()).map_err(|e| e.to_string())?;
    Ok(json!({ "path": path.to_string_lossy() }))
}

#[tauri::command]
pub fn config_preview(text: String) -> Result<Value, String> {
    let file: Value = serde_json::from_str(&text).map_err(|_| t("Il file non è una configurazione di Iris", "The file isn't an Iris configuration"))?;
    crate::config_io::preview(&file)
}

#[tauri::command]
pub fn config_import(app: AppHandle, text: String, projects: Vec<crate::settings::Project>) -> Result<(), String> {
    let file: Value = serde_json::from_str(&text).map_err(|_| t("Il file non è una configurazione di Iris", "The file isn't an Iris configuration"))?;
    let current = app.state::<crate::AppState>().settings.lock().unwrap().clone();
    let (s, sec) = crate::config_io::apply(&current, &file, &projects)?;
    let new_projects = s.coding.projects.clone();
    crate::save_settings(app.clone(), app.state::<crate::AppState>(), s, sec)?;
    save_projects(&app, new_projects)
}

#[cfg(test)]
mod glue_tests {
    #[test]
    fn urlencode_paths() {
        assert_eq!(super::urlencode(r"D:\Progetti\a b"), "D%3A%5CProgetti%5Ca%20b");
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn prompt_with_attachments() {
        use serde_json::json;
        let f = json!({ "mime": "image/png", "url": "data:image/png;base64,AAAA", "filename": "a.png" });
        let p = super::prompt_parts("guarda", &[f]).unwrap();
        assert_eq!(p.len(), 2);
        assert_eq!(p[1]["type"], "file");
        assert_eq!(super::prompt_parts("", &[json!({ "mime": "text/plain", "url": "data:text/plain;base64,aGk=" })]).unwrap().len(), 1);
        assert!(super::prompt_parts("x", &[json!({ "mime": "image/png", "url": "file:///etc/passwd" })]).is_err());
        assert!(super::prompt_parts("  ", &[]).is_err());
    }

    #[test]
    fn context_file_created_once() {
        let d = std::env::temp_dir().join(format!("iris-ctx-{}", std::process::id()));
        std::fs::create_dir_all(&d).unwrap();
        let f = d.join(super::CONTEXT_FILE);
        super::ensure_context(d.to_str().unwrap());
        assert!(std::fs::read_to_string(&f).unwrap().contains("## Da fare"));
        std::fs::write(&f, "mio").unwrap();
        super::ensure_context(d.to_str().unwrap()); // non sovrascrive il lavoro delle sessioni
        assert_eq!(std::fs::read_to_string(&f).unwrap(), "mio");
        super::ensure_context(d.join("manca").to_str().unwrap()); // cartella assente: niente panico, niente file
        std::fs::remove_dir_all(&d).unwrap();
    }

    #[test]
    fn project_paths() {
        use super::resolve_project;
        use std::path::Path;
        let base = Path::new("/home/m/Progetti");
        assert_eq!(resolve_project(base, " prova ").unwrap(), base.join("prova"));
        assert_eq!(resolve_project(base, "/srv/app").unwrap(), Path::new("/srv/app"));
        assert_eq!(resolve_project(base, "D:\\Lavoro\\app").unwrap(), Path::new("D:\\Lavoro\\app"));
        assert_eq!(resolve_project(base, "\\\\nas\\progetti\\x").unwrap(), Path::new("\\\\nas\\progetti\\x"));
        for bad in ["", "  ", "..", "a/b", "a\\b", "con:x", "che?"] {
            assert!(resolve_project(base, bad).is_err(), "{bad:?} doveva essere rifiutato");
        }
    }

    use super::*;

    #[test]
    fn reply_rejects_always() {
        assert!(valid_reply("once").is_ok());
        assert!(valid_reply("reject").is_ok());
        // "always" salverebbe il permesso per sempre in OpenCode: non lo usiamo mai
        assert!(valid_reply("always").is_err());
        assert!(valid_reply("").is_err());
    }

    #[tokio::test]
    #[ignore]
    async fn api_against_real_server() {
        let bin = std::env::var("OPENCODE_BIN").expect("OPENCODE_BIN");
        let tmp = std::env::temp_dir().join(format!("iris-api-{}", std::process::id()));
        let proj = tmp.join("progetto");
        std::fs::create_dir_all(&proj).unwrap();
        let s = crate::opencode::start_with(std::path::Path::new(&bin), &tmp, &crate::settings::Coding::default()).await.unwrap();
        let api = Api::new(&s.base, &s.password);
        let dir = proj.to_str().unwrap();
        let created = api.create(dir, "prova").await.unwrap();
        let id = created["id"].as_str().unwrap().to_string();
        let list = api.sessions(dir).await.unwrap();
        assert!(list.as_array().unwrap().iter().any(|x| x["id"] == id.as_str()));
        let diff = api.diff(dir, &id).await.unwrap();
        assert_eq!(diff, serde_json::json!([]));
    }

    #[test]
    fn sse_frames_survive_split_chunks() {
        // "è" sono due byte: se il pezzo si spezza in mezzo, il testo non deve rovinarsi
        let all = "data: {\"type\":\"message.part.delta\",\"properties\":{\"delta\":\"perché\"}}\n\ndata: {\"type\":\"session.idle\",\"properties\":{}}\n\n".as_bytes();
        let cut = all.iter().position(|&b| b == 0xC3).unwrap() + 1;
        let mut buf = Vec::new();
        buf.extend_from_slice(&all[..cut]);
        assert!(drain_frames(&mut buf).is_empty());
        buf.extend_from_slice(&all[cut..]);
        let ev = drain_frames(&mut buf);
        assert_eq!(ev.len(), 2);
        assert_eq!(ev[0]["properties"]["delta"], "perché");
        assert!(buf.is_empty());
    }

    #[test]
    fn network_paths() {
        assert!(is_network_path(r"\\nas\progetti\x"));
        assert!(is_network_path("//nas/progetti"));
        assert!(!is_network_path(r"D:\Progetti"));
        assert!(!is_network_path("/home/x"));
    }

    #[tokio::test]
    async fn check_folder_missing() {
        let c = check_folder("/non/esiste/davvero").await;
        assert!(!c.ok);
        assert!(c.error.is_some());
    }

    #[tokio::test]
    async fn check_folder_git() {
        let d = std::env::temp_dir().join(format!("iris-git-{}", std::process::id()));
        std::fs::create_dir_all(d.join(".git")).unwrap();
        let c = check_folder(d.to_str().unwrap()).await;
        assert!(c.ok && c.git && !c.network);
        std::fs::remove_dir_all(d).ok();
    }

    #[test]
    fn metrics_parsed() {
        let m = parse_metrics("# HELP x\nllamacpp:prompt_tokens_total 1200\nllamacpp:predicted_tokens_seconds 41.5\nllamacpp:requests_processing 1\nother 3\n");
        assert_eq!(m["prompt_tokens_total"], 1200.0);
        assert_eq!(m["predicted_tokens_seconds"], 41.5);
        assert_eq!(m.len(), 3);
    }
}
