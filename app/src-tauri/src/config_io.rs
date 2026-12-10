//! Esporta e importa la configurazione in un file JSON versionato.
//! Prima stesura scritta dal modello locale (Ornith 1.5) in tre giri, corretta e completata a mano.

use crate::settings::{Project, Secrets, Settings};
use serde::Serialize;

#[derive(Serialize)]
struct ExportedSecrets {
    #[serde(rename = "hermesKey", skip_serializing_if = "Option::is_none")]
    hermes_key: Option<String>,
    #[serde(rename = "sttKey", skip_serializing_if = "Option::is_none")]
    stt_key: Option<String>,
    #[serde(rename = "ttsKey", skip_serializing_if = "Option::is_none")]
    tts_key: Option<String>,
}

impl From<Secrets> for ExportedSecrets {
    fn from(s: Secrets) -> Self {
        ExportedSecrets {
            hermes_key: s.hermes_key,
            stt_key: s.stt_key,
            tts_key: s.tts_key,
        }
    }
}

#[derive(Serialize)]
struct ExportedCoding {
    #[serde(rename = "enabled")]
    enabled: bool,
    #[serde(rename = "llamaUrl")]
    llama_url: String,
    model: String,
    #[serde(rename = "projectsDir")]
    projects_dir: String,
    #[serde(rename = "projects")]
    projects: Vec<Project>,
}

#[derive(Serialize)]
struct ExportedSettings {
    language: String,
    #[serde(rename = "hermesUrl")]
    hermes_url: String,
    stt: crate::settings::Stt,
    tts: crate::settings::Tts,
    shortcuts: crate::settings::Shortcuts,
    #[serde(rename = "autostart")]
    autostart: bool,
    island: crate::settings::Island,
    debug: bool,
    coding: ExportedCoding,
}

#[derive(Serialize)]
struct ExportedFile {
    version: u32,
    app: String,
    settings: ExportedSettings,
    #[serde(skip_serializing_if = "Option::is_none")]
    secrets: Option<ExportedSecrets>,
    #[serde(skip_serializing_if = "Vec::is_empty")]
    projects: Vec<Project>,
}

const VERSION: u32 = 1;
const APP_NAME: &str = "iris-notch";

pub fn export(
    s: &Settings,
    keys: Option<(Option<String>, Option<String>, Option<String>)>,
    include_projects: bool,
) -> serde_json::Value {
    let secrets = keys.map(|(hermes_key, stt_key, tts_key)| Secrets {
        hermes_key,
        stt_key,
        tts_key,
        // shortcut: le chiavi dei modelli Coding in più non vanno nell'esportazione, si rimettono a mano sull'altro PC
        model_keys: None,
    });

    let projects = if include_projects {
        s.coding.projects.clone()
    } else {
        Vec::new()
    };

    let coding = ExportedCoding {
        enabled: s.coding.enabled,
        llama_url: s.coding.llama_url.clone(),
        model: s.coding.model.clone(),
        projects_dir: s.coding.projects_dir.clone(),
        projects: Vec::new(),
    };

    let settings = ExportedSettings {
        language: s.language.clone(),
        hermes_url: s.hermes_url.clone(),
        stt: s.stt.clone(),
        tts: s.tts.clone(),
        shortcuts: s.shortcuts.clone(),
        autostart: s.autostart,
        island: s.island.clone(),
        debug: s.debug,
        coding,
    };

    let file = ExportedFile {
        version: VERSION,
        app: APP_NAME.to_string(),
        settings,
        secrets: secrets.map(ExportedSecrets::from),
        projects,
    };

    serde_json::to_value(file).unwrap_or(serde_json::Value::Null)
}

pub fn preview(file: &serde_json::Value) -> Result<serde_json::Value, String> {
    let obj = file
        .as_object()
        .ok_or_else(|| "Il file non è un oggetto JSON".to_string())?;

    let version = obj
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| "Il file non contiene la versione.".to_string())?;
    if version != VERSION as u64 {
        return Err(format!("Versione non supportata: {version}."));
    }

    let app = obj
        .get("app")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| "Il file non contiene l'applicazione.".to_string())?;
    if app != APP_NAME {
        return Err(format!("Applicazione non supportata: {app}."));
    }

    let settings = obj
        .get("settings")
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| "Il file non contiene le impostazioni.".to_string())?;

    let hermes_url = settings
        .get("hermesUrl")
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();
    let llama_url = settings
        .get("coding")
        .and_then(|c| c.get("llamaUrl"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default();

    let keys = obj
        .get("secrets")
        .and_then(serde_json::Value::as_object)
        .map(|secrets| secrets.values().filter(|v| v.is_string()).count())
        .unwrap_or(0);

    let projects: Vec<serde_json::Value> = obj
        .get("projects")
        .and_then(serde_json::Value::as_array)
        .map(|arr| {
            arr.iter()
                .filter_map(|p| {
                    let obj = p.as_object()?;
                    let mut out = serde_json::Map::new();
                    if let Some(name) = obj.get("name").and_then(serde_json::Value::as_str) {
                        out.insert("name".to_string(), serde_json::Value::from(name));
                    }
                    if let Some(path) = obj.get("path").and_then(serde_json::Value::as_str) {
                        out.insert("path".to_string(), serde_json::Value::from(path));
                    }
                    Some(serde_json::Value::Object(out))
                })
                .collect()
        })
        .unwrap_or_default();

    let mut out = serde_json::Map::new();
    out.insert("hermesUrl".to_string(), serde_json::Value::from(hermes_url));
    out.insert("llamaUrl".to_string(), serde_json::Value::from(llama_url));
    out.insert("keys".to_string(), serde_json::Value::from(keys));
    out.insert("projects".to_string(), serde_json::Value::Array(projects));

    Ok(serde_json::Value::Object(out))
}

pub fn apply(
    current: &Settings,
    file: &serde_json::Value,
    project_paths: &[Project],
) -> Result<(Settings, Secrets), String> {
    let obj = file
        .as_object()
        .ok_or_else(|| "Il file non è un oggetto JSON".to_string())?;

    let version = obj
        .get("version")
        .and_then(serde_json::Value::as_u64)
        .ok_or_else(|| "Il file non contiene la versione.".to_string())?;
    if version != VERSION as u64 {
        return Err(format!("Versione non supportata: {version}."));
    }

    let app = obj
        .get("app")
        .and_then(serde_json::Value::as_str)
        .ok_or_else(|| "Il file non contiene l'applicazione.".to_string())?;
    if app != APP_NAME {
        return Err(format!("Applicazione non supportata: {app}."));
    }

    let settings = obj
        .get("settings")
        .and_then(serde_json::Value::as_object)
        .ok_or_else(|| "Il file non contiene le impostazioni.".to_string())?;

    let mut new_settings: Settings =
        serde_json::from_value(serde_json::Value::Object(settings.clone()))
            .map_err(|e| format!("Impossibile leggere le impostazioni: {e}"))?;

    new_settings.island_sessions = current.island_sessions.clone();
    new_settings.pinned_local = current.pinned_local.clone();

    if obj.get("projects").is_some_and(serde_json::Value::is_array) {
        // i nomi e i percorsi li dà l'utente all'importazione (i progetti saltati non ci sono)
        new_settings.coding.projects = project_paths.to_vec();
    } else {
        new_settings.coding.projects = current.coding.projects.clone();
    }

    let secrets = obj
        .get("secrets")
        .cloned()
        .map(|secrets| {
            let secrets: Secrets =
                serde_json::from_value(secrets).unwrap_or_else(|_| Secrets::default());
            secrets
        })
        .unwrap_or_default();

    Ok((new_settings, secrets))
}
#[cfg(test)]
#[allow(clippy::field_reassign_with_default)] // i test costruiscono le impostazioni un campo alla volta
mod tests {
    use super::*;
    use crate::settings::{Project, Settings};
    use serde_json::json;

    fn sample() -> Settings {
        let mut s = Settings::default();
        s.hermes_url = "http://hermes.local:8642".into();
        s.island_sessions = vec!["s1".into()];
        s.pinned_local = vec!["s2".into()];
        s.coding.enabled = true;
        s.coding.llama_url = "http://192.168.41.100:8080/v1".into();
        s.coding.projects = vec![Project {
            name: "hub".into(),
            path: r"D:\Progetti\hub".into(),
        }];
        s
    }

    fn keys() -> Option<(Option<String>, Option<String>, Option<String>)> {
        Some((Some("hk".into()), None, Some("tk".into())))
    }

    #[test]
    fn export_without_keys() {
        let v = export(&sample(), None, true);
        assert_eq!(v["version"], 1);
        assert_eq!(v["app"], "iris-notch");
        assert!(v.get("secrets").is_none());
        assert!(!v.to_string().contains("hk"));
    }

    #[test]
    fn export_with_keys() {
        let v = export(&sample(), keys(), true);
        assert_eq!(v["secrets"]["hermesKey"], "hk");
        assert!(v["secrets"].get("sttKey").is_none());
        assert_eq!(v["secrets"]["ttsKey"], "tk");
    }

    #[test]
    fn export_without_projects() {
        let v = export(&sample(), None, false);
        assert!(v.get("projects").is_none());
        assert_eq!(v["settings"]["coding"]["projects"], json!([]));
    }

    #[test]
    fn export_excludes_session_lists() {
        let v = export(&sample(), None, true);
        assert!(v["settings"].get("islandSessions").is_none());
        assert!(v["settings"].get("pinnedLocal").is_none());
        assert_eq!(v["projects"][0]["name"], "hub");
    }

    #[test]
    fn preview_summarizes() {
        let p = preview(&export(&sample(), keys(), true)).unwrap();
        assert_eq!(p["hermesUrl"], "http://hermes.local:8642");
        assert_eq!(p["llamaUrl"], "http://192.168.41.100:8080/v1");
        assert_eq!(p["keys"], 2);
        assert_eq!(p["projects"][0]["path"], r"D:\Progetti\hub");
    }

    #[test]
    fn import_roundtrip() {
        let file = export(&sample(), keys(), true);
        let mut here = Settings::default();
        here.island_sessions = vec!["local".into()];
        let relinked = vec![Project {
            name: "hub".into(),
            path: r"E:\Lavoro\hub".into(),
        }];
        let (s, sec) = apply(&here, &file, &relinked).unwrap();
        assert_eq!(s.hermes_url, "http://hermes.local:8642");
        assert!(s.coding.enabled);
        assert_eq!(s.coding.projects, relinked);
        // le liste di sessioni restano quelle di questo PC
        assert_eq!(s.island_sessions, vec!["local".to_string()]);
        assert_eq!(sec.hermes_key.as_deref(), Some("hk"));
        assert_eq!(sec.stt_key, None);
    }

    #[test]
    fn import_without_projects_keeps_local_ones() {
        let file = export(&sample(), None, false);
        let mut here = Settings::default();
        here.coding.projects = vec![Project {
            name: "mio".into(),
            path: "/x".into(),
        }];
        let (s, _) = apply(&here, &file, &[]).unwrap();
        assert_eq!(s.coding.projects, here.coding.projects);
    }

    #[test]
    fn import_skipped_project_keeps_names_right() {
        // due progetti nel file, l'utente salta il primo: il secondo deve restare col suo nome
        let mut src = sample();
        src.coding.projects.push(Project {
            name: "iris".into(),
            path: r"D:\Progetti\iris".into(),
        });
        let file = export(&src, None, true);
        let relinked = vec![Project {
            name: "iris".into(),
            path: r"E:\iris".into(),
        }];
        let (s, _) = apply(&Settings::default(), &file, &relinked).unwrap();
        assert_eq!(s.coding.projects, relinked);
    }

    #[test]
    fn import_rejects_bad_files() {
        let here = Settings::default();
        for bad in [
            json!({}),
            json!({"version": 2, "app": "iris-notch", "settings": {}}),
            json!({"version": 1, "app": "altro", "settings": {}}),
            json!({"version": 1, "app": "iris-notch"}),
            json!("ciao"),
        ] {
            assert!(apply(&here, &bad, &[]).is_err(), "doveva rifiutare {bad}");
            assert!(preview(&bad).is_err(), "anteprima doveva rifiutare {bad}");
        }
    }
}
