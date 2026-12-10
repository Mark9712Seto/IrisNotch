//! OpenCode: lo scarica (versione fissata), scrive la sua configurazione e avvia `opencode serve`
//! solo su 127.0.0.1, con una password nuova a ogni avvio.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};
use tauri::AppHandle;

use crate::settings::{t, Coding};

pub const VERSION: &str = "1.19.6";

fn package() -> &'static str {
    if cfg!(windows) { "opencode-windows-x64" } else { "opencode-linux-x64" }
}

pub fn base(app: &AppHandle) -> PathBuf {
    crate::settings::data_dir(app).join("opencode")
}

pub fn exe(app: &AppHandle) -> PathBuf {
    base(app).join("package").join("bin").join(if cfg!(windows) { "opencode.exe" } else { "opencode" })
}

pub fn status(app: &AppHandle) -> Value {
    let v = std::fs::read_to_string(base(app).join("VERSION")).ok();
    json!({ "installed": exe(app).exists() && v.is_some(), "version": v, "wanted": VERSION })
}

/// scarica il pacchetto npm del binario (un .tgz con package/bin/opencode[.exe]) e lo estrae con tar
pub async fn install(app: &AppHandle) -> Result<(), String> {
    let url = format!("https://registry.npmjs.org/{p}/-/{p}-{VERSION}.tgz", p = package());
    let data = crate::tts_local::download_on(app, "opencode-install", &url, "OpenCode").await?;
    let b = base(app);
    let _ = std::fs::remove_dir_all(b.join("package"));
    std::fs::create_dir_all(&b).map_err(|e| e.to_string())?;
    let f = b.join("opencode.tgz");
    std::fs::write(&f, data).map_err(|e| e.to_string())?;
    crate::tts_local::progress_on(app, "opencode-install", None, &t("Estraggo OpenCode…", "Extracting OpenCode…"));
    let mut cmd = Command::new("tar");
    cmd.arg("xzf").arg(&f).current_dir(&b);
    hide_console(&mut cmd);
    let ok = cmd.status().map(|s| s.success()).unwrap_or(false);
    let _ = std::fs::remove_file(&f);
    if !ok || !exe(app).exists() {
        return Err(t("Estrazione di OpenCode non riuscita", "Extracting OpenCode failed"));
    }
    std::fs::write(b.join("VERSION"), VERSION).map_err(|e| e.to_string())
}

/// provider di OpenCode per un modello in più: "m" + id
pub fn provider_id(m: &crate::settings::Model) -> String {
    format!("m{}", m.safe_id())
}

/// variabile d'ambiente con la chiave di un modello in più (la chiave non finisce mai nel file di configurazione)
fn key_env(m: &crate::settings::Model) -> String {
    format!("IRIS_KEY_{}", m.safe_id().to_uppercase())
}

/// `with_key`: gli id dei modelli in più che hanno una chiave salvata
pub fn config_json(c: &Coding, with_key: &[String]) -> Value {
    let mut v = json!({
        "$schema": "https://opencode.ai/config.json",
        "autoupdate": false,
        "share": "disabled",
        "provider": { "iris": {
            "npm": "@ai-sdk/openai-compatible",
            "name": "Iris (llama.cpp)",
            "options": { "baseURL": c.llama_url },
            "models": { (c.model.clone()): { "name": c.model } }
        }},
        "model": format!("iris/{}", c.model),
        // contesto condiviso tra le sessioni: OpenCode lo cerca nella cartella del progetto e lo passa a ogni sessione
        "instructions": [crate::coding::CONTEXT_FILE],
        "permission": { "bash": "ask", "edit": "allow" }
    });
    for m in c.models.iter().filter(|m| !m.safe_id().is_empty() && !m.model.is_empty()) {
        let mut options = json!({ "baseURL": m.url });
        if with_key.contains(&m.safe_id()) {
            options["apiKey"] = format!("{{env:{}}}", key_env(m)).into();
        }
        v["provider"][provider_id(m)] = json!({
            "npm": "@ai-sdk/openai-compatible",
            "name": if m.name.is_empty() { &m.model } else { &m.name },
            "options": options,
            "models": { (m.model.clone()): { "name": m.model } }
        });
    }
    v
}

/// provider e modello per un messaggio: "iris" (o vuoto) = il principale, altrimenti l'id di un modello in più
pub fn model_ref(c: &Coding, id: &str) -> Option<Value> {
    if id.is_empty() || id == "iris" {
        return Some(json!({ "providerID": "iris", "modelID": c.model }));
    }
    c.models.iter().find(|m| m.safe_id() == id).map(|m| json!({ "providerID": provider_id(m), "modelID": m.model }))
}

pub struct Server {
    pub base: String,
    pub password: String,
    /// le impostazioni con cui è partito: se non cambiano, non serve riavviarlo
    pub coding: Coding,
    child: Child,
}

impl Server {
    pub fn alive(&mut self) -> bool {
        matches!(self.child.try_wait(), Ok(None))
    }
}

/// riavviare ferma il lavoro in corso: solo se il processo è morto o è cambiato ciò che finisce nella sua configurazione
pub fn needs_restart(running: &Coding, wanted: &Coding, alive: bool) -> bool {
    // shortcut: una chiave cambiata da sola non riavvia OpenCode, serve riavviare Iris (o cambiare un modello)
    !alive || running.llama_url != wanted.llama_url || running.model != wanted.model || running.models != wanted.models
}

impl Drop for Server {
    fn drop(&mut self) {
        let _ = self.child.kill();
        let _ = self.child.wait();
    }
}

fn hide_console(_cmd: &mut Command) {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        _cmd.creation_flags(0x0800_0000);
    }
}

fn random_password() -> String {
    use std::hash::{BuildHasher, Hasher};
    // RandomState ha chiavi casuali per processo: basta per una password che vive solo su 127.0.0.1
    let a = std::collections::hash_map::RandomState::new().build_hasher().finish();
    let mut h = std::collections::hash_map::RandomState::new().build_hasher();
    h.write_u128(std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos());
    format!("{a:016x}{:016x}", h.finish())
}

pub async fn start(app: &AppHandle, c: &Coding) -> Result<Server, String> {
    let keys: Vec<(String, String)> = c.models.iter().filter_map(|m| crate::settings::get_secret(&format!("coding-{}", m.safe_id())).map(|k| (m.safe_id(), k))).collect();
    start_keys(&exe(app), &base(app), c, &keys).await
}

pub async fn start_with(bin: &Path, dir: &Path, c: &Coding) -> Result<Server, String> {
    start_keys(bin, dir, c, &[]).await
}

/// avvia `opencode serve` e aspetta che risponda (al massimo 15 s)
async fn start_keys(bin: &Path, dir: &Path, c: &Coding, keys: &[(String, String)]) -> Result<Server, String> {
    let port = std::net::TcpListener::bind("127.0.0.1:0").and_then(|l| l.local_addr()).map_err(|e| e.to_string())?.port();
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let cfg = dir.join("opencode.json");
    std::fs::write(&cfg, serde_json::to_string_pretty(&config_json(c, &keys.iter().map(|k| k.0.clone()).collect::<Vec<_>>())).unwrap_or_default()).map_err(|e| e.to_string())?;
    let log = std::fs::File::create(dir.join("serve.log")).map_err(|e| e.to_string())?;
    let password = random_password();
    let mut cmd = Command::new(bin);
    cmd.args(["serve", "--port", &port.to_string(), "--hostname", "127.0.0.1"])
        .env("OPENCODE_CONFIG", &cfg)
        .env("OPENCODE_SERVER_PASSWORD", &password)
        // dati e stato separati da un eventuale OpenCode dell'utente: due processi sullo stesso database danno "database is locked"
        .env("XDG_DATA_HOME", dir.join("data"))
        .env("XDG_STATE_HOME", dir.join("state"))
        .stdin(Stdio::null())
        .stdout(log.try_clone().map_err(|e| e.to_string())?)
        .stderr(log);
    for m in &c.models {
        if let Some((_, k)) = keys.iter().find(|k| k.0 == m.safe_id()) {
            cmd.env(key_env(m), k);
        }
    }
    hide_console(&mut cmd);
    let child = cmd.spawn().map_err(|e| format!("{}: {e}", t("Non riesco ad avviare OpenCode", "Can't start OpenCode")))?;
    let mut server = Server { base: format!("http://127.0.0.1:{port}"), password, coding: c.clone(), child };
    let http = reqwest::Client::builder().timeout(Duration::from_secs(2)).build().map_err(|e| e.to_string())?;
    let t0 = Instant::now();
    while t0.elapsed() < Duration::from_secs(15) {
        if let Ok(Some(st)) = server.child.try_wait() {
            let tail = std::fs::read_to_string(dir.join("serve.log")).unwrap_or_default();
            let tail: String = tail.lines().rev().take(3).collect::<Vec<_>>().join(" | ");
            return Err(format!("{} ({st}): {tail}", t("OpenCode si è chiuso subito", "OpenCode exited right away")));
        }
        let ok = http.get(format!("{}/config", server.base)).basic_auth("opencode", Some(&server.password)).send().await.map(|r| r.status().is_success()).unwrap_or(false);
        if ok {
            return Ok(server);
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Err(t("OpenCode non risponde", "OpenCode isn't responding"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn config_has_provider_and_permissions() {
        let c = Coding { llama_url: "http://x:8080/v1".into(), ..Coding::default() };
        let v = config_json(&c, &[]);
        assert_eq!(v["provider"]["iris"]["options"]["baseURL"], "http://x:8080/v1");
        assert_eq!(v["model"], "iris/brain");
        assert_eq!(v["permission"]["bash"], "ask");
        assert_eq!(v["permission"]["edit"], "allow");
    }

    #[test]
    fn extra_models_and_keys() {
        use crate::settings::Model;
        let m = Model { id: "ab1".into(), name: "Grande".into(), url: "https://api.x/v1".into(), model: "big".into() };
        let c = Coding { models: vec![m, Model { id: "zz".into(), url: "http://l/v1".into(), model: "small".into(), ..Model::default() }], ..Coding::default() };
        let v = config_json(&c, &["ab1".into()]);
        assert_eq!(v["provider"]["mab1"]["options"]["apiKey"], "{env:IRIS_KEY_AB1}");
        assert!(v["provider"]["mzz"]["options"].get("apiKey").is_none());
        assert_eq!(v["provider"]["mzz"]["models"]["small"]["name"], "small");
        assert_eq!(model_ref(&c, "ab1").unwrap()["providerID"], "mab1");
        assert_eq!(model_ref(&c, "").unwrap()["modelID"], "brain");
        assert!(model_ref(&c, "nope").is_none());
    }

    #[test]
    fn restart_only_when_needed() {
        let c = Coding::default();
        assert!(!needs_restart(&c, &c, true));
        assert!(needs_restart(&c, &c, false)); // processo morto
        let other = Coding { model: "worker".into(), ..Coding::default() };
        assert!(needs_restart(&c, &other, true));
        // aggiungere un progetto non deve fermare il lavoro in corso
        let more = Coding { projects: vec![crate::settings::Project { name: "x".into(), path: "/x".into() }], ..Coding::default() };
        assert!(!needs_restart(&c, &more, true));
    }

    #[tokio::test]
    async fn start_fails_cleanly() {
        let t0 = Instant::now();
        let r = start_with(Path::new("/non/esiste/opencode"), &std::env::temp_dir(), &Coding::default()).await;
        assert!(r.is_err());
        assert!(t0.elapsed() < Duration::from_secs(15));
    }

    /// un OpenCode già aperto dall'utente (o un secondo avvio) non deve far fallire il nostro: database separato
    #[tokio::test]
    #[ignore]
    async fn two_servers_side_by_side() {
        let bin = std::env::var("OPENCODE_BIN").expect("OPENCODE_BIN");
        let a = std::env::temp_dir().join(format!("iris-two-a-{}", std::process::id()));
        let b = std::env::temp_dir().join(format!("iris-two-b-{}", std::process::id()));
        let c = Coding::default();
        let d = std::env::temp_dir().join(format!("iris-two-d-{}", std::process::id()));
        let e = std::env::temp_dir().join(format!("iris-two-e-{}", std::process::id()));
        let (x, y, z, w) = tokio::join!(start_with(Path::new(&bin), &a, &c), start_with(Path::new(&bin), &b, &c), start_with(Path::new(&bin), &d, &c), start_with(Path::new(&bin), &e, &c));
        assert!(z.is_ok() && w.is_ok(), "{:?} {:?}", z.err(), w.err());
        assert!(x.is_ok(), "{:?}", x.err());
        assert!(y.is_ok(), "{:?}", y.err());
    }

    #[tokio::test]
    #[ignore]
    async fn start_real_server() {
        let bin = std::env::var("OPENCODE_BIN").expect("OPENCODE_BIN");
        let dir = std::env::temp_dir().join(format!("iris-oc-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let s = start_with(Path::new(&bin), &dir, &Coding::default()).await.unwrap();
        let r = reqwest::Client::new()
            .get(format!("{}/session", s.base))
            .query(&[("directory", dir.to_str().unwrap())])
            .basic_auth("opencode", Some(&s.password))
            .send()
            .await
            .unwrap();
        assert!(r.status().is_success());
        // il database di questo OpenCode sta nella cartella di Iris, non in quella di un OpenCode installato a parte
        assert!(dir.join("data").join("opencode").join("opencode.db").exists());
    }
}
