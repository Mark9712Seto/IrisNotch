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
    let r = crate::opencode::install(&app).await;
    if let Err(e) = &r {
        crate::log::write(&app, "errore", &format!("installazione OpenCode: {e}"));
    }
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
    *g = None; // il Drop chiude il processo precedente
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

#[cfg(test)]
mod tests {
    use super::*;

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
}
