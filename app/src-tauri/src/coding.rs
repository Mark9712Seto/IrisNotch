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
