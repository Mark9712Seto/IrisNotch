//! Parola di attivazione: con l'interruttore acceso il microfono resta in ascolto (gli occhi non si muovono).
//! Un rilevatore di voce a energia taglia le frasi; solo quelle si trascrivono, con lo stesso motore della
//! dettatura, e si guarda se iniziano con "Iris" (o "Ehi Iris"). Il comando può stare nella stessa frase
//! ("Iris, che tempo fa domani?") oppure si ascolta la frase dopo, fino a una pausa.
//! Chat o Coding: "Iris, coding …" va al Coding, "Iris, chat …" alla Chat, altrimenti decide l'isola
//! (la sezione aperta in quel momento).

use crate::voice::Recorder;
use serde_json::json;
use std::collections::VecDeque;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter, Manager};

static PAUSED: AtomicBool = AtomicBool::new(false);

/// mentre si detta col tasto o col microfono l'ascolto si ferma (un microfono, una cosa alla volta)
pub fn pause(on: bool) {
    PAUSED.store(on, Ordering::SeqCst);
}

const RATE: usize = 16000;
const FRAME: usize = RATE * 30 / 1000; // 30 ms
const PRE_FRAMES: usize = 10; // 300 ms prima che parta la voce, per non tagliare la prima sillaba

/// rilevatore di voce: soglia sopra il rumore di fondo, che si adatta piano
struct Vad {
    floor: f32,
    pre: VecDeque<Vec<f32>>,
    speech: Vec<f32>,
    active: bool,
    voiced: usize,
    silent: usize,
}

impl Vad {
    fn new() -> Self {
        Self { floor: 0.003, pre: VecDeque::new(), speech: Vec::new(), active: false, voiced: 0, silent: 0 }
    }

    /// un pezzo da 30 ms; restituisce la frase quando finisce (dopo `end` pezzi di silenzio)
    fn push(&mut self, frame: &[f32], end: usize) -> Option<Vec<f32>> {
        let rms = (frame.iter().map(|v| v * v).sum::<f32>() / frame.len().max(1) as f32).sqrt();
        let loud = rms > (self.floor * 3.0).max(0.008);
        // il fondo segue il rumore: in fretta se cala, piano se cresce (così una voce lunga non lo alza)
        self.floor = if rms < self.floor { self.floor * 0.95 + rms * 0.05 } else { self.floor * 0.998 + rms * 0.002 };
        if !self.active {
            if loud {
                self.active = true;
                self.speech = self.pre.drain(..).flatten().collect();
                self.speech.extend_from_slice(frame);
                self.voiced = 1;
                self.silent = 0;
            } else {
                self.pre.push_back(frame.to_vec());
                if self.pre.len() > PRE_FRAMES {
                    self.pre.pop_front();
                }
            }
            return None;
        }
        self.speech.extend_from_slice(frame);
        if loud {
            self.voiced += 1;
            self.silent = 0;
        } else {
            self.silent += 1;
        }
        if self.silent >= end || self.speech.len() > RATE * 20 {
            self.active = false;
            let s = std::mem::take(&mut self.speech);
            // almeno un quarto di secondo di voce: colpi di tosse e clic si saltano
            if self.voiced >= 8 {
                return Some(s);
            }
        }
        None
    }
}

const LEAD: [&str; 8] = ["ehi", "hey", "ei", "hei", "ehy", "ok", "okay", "hi"];
// come Whisper scrive "Iris" quando è detto di fretta
const WAKE: [&str; 7] = ["iris", "irys", "iriss", "irish", "airis", "hiris", "eiris"];

/// se la frase inizia con la parola di attivazione, il resto (anche vuoto)
pub fn after_wake(text: &str) -> Option<String> {
    let word = |w: &str| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    let toks: Vec<&str> = text.split_whitespace().collect();
    let mut i = 0;
    if toks.first().map(|w| LEAD.contains(&word(w).as_str())).unwrap_or(false) {
        i = 1;
    }
    if !WAKE.contains(&word(toks.get(i)?).as_str()) {
        return None;
    }
    Some(toks[i + 1..].join(" ").trim_start_matches(|c: char| !c.is_alphanumeric()).to_string())
}

/// "coding …" / "chat …" all'inizio sceglie la sezione; altrimenti "auto" (decide l'isola)
pub fn route(tail: &str) -> (&'static str, String) {
    let word = |w: &str| w.trim_matches(|c: char| !c.is_alphanumeric()).to_lowercase();
    let toks: Vec<&str> = tail.split_whitespace().collect();
    let mut i = 0;
    if toks.first().map(|w| ["in", "nel", "nella", "su", "sul", "to"].contains(&word(w).as_str())).unwrap_or(false) {
        i = 1;
    }
    let target = match toks.get(i).map(|w| word(w)).as_deref() {
        Some("coding" | "codice" | "code") => "coding",
        Some("chat") => "chat",
        _ => return ("auto", tail.to_string()),
    };
    (target, toks[i + 1..].join(" ").trim_start_matches(|c: char| !c.is_alphanumeric()).to_string())
}

fn enabled(app: &AppHandle) -> bool {
    app.state::<crate::AppState>().settings.lock().unwrap().stt.wake && !PAUSED.load(Ordering::SeqCst)
}

fn transcribe(app: &AppHandle, audio: Vec<f32>) -> Option<String> {
    let stt = app.state::<crate::AppState>().settings.lock().unwrap().stt.clone();
    match tauri::async_runtime::block_on(crate::transcribe_audio(app, stt, audio)) {
        Ok(t) => Some(t),
        Err(e) => {
            crate::log::write(app, "errore", &format!("parola di attivazione: {e}"));
            None
        }
    }
}

pub fn spawn(app: AppHandle) {
    std::thread::spawn(move || {
        let mut rec: Option<Recorder> = None;
        let mut vad = Vad::new();
        let mut buf: Vec<f32> = Vec::new();
        // dopo un "Iris" da solo: si aspetta il comando (fino a 6 s perché inizi) e per quale sezione è
        let mut waiting: Option<(Instant, &'static str)> = None;
        loop {
            if !enabled(&app) {
                if let Some(r) = rec.take() {
                    let _ = r.stop();
                }
                vad = Vad::new();
                buf.clear();
                waiting = None;
                std::thread::sleep(Duration::from_millis(500));
                continue;
            }
            let Some(r) = rec.as_ref() else {
                match Recorder::start(app.clone(), false) {
                    Ok(r) => rec = Some(r),
                    Err(e) => {
                        crate::log::write(&app, "errore", &format!("parola di attivazione: {e}"));
                        std::thread::sleep(Duration::from_secs(10));
                    }
                }
                continue;
            };
            std::thread::sleep(Duration::from_millis(100));
            buf.extend(r.take());
            if let Some((t, _)) = waiting {
                if t.elapsed() > Duration::from_secs(6) && !vad.active {
                    waiting = None;
                    let _ = app.emit("wake", json!({ "phase": "timeout" }));
                }
            }
            while buf.len() >= FRAME {
                let f: Vec<f32> = buf.drain(..FRAME).collect();
                // per il comando si aspetta una pausa più lunga (si pensa mentre si parla)
                let Some(seg) = vad.push(&f, if waiting.is_some() { 40 } else { 20 }) else { continue };
                if let Some((_, target)) = waiting.take() {
                    let text = transcribe(&app, seg).unwrap_or_default();
                    let (t2, rest) = route(&text);
                    let target = if t2 == "auto" { target } else { t2 };
                    let _ = app.emit("wake", json!({ "phase": "command", "target": target, "text": rest.trim() }));
                } else if seg.len() <= RATE * 10 {
                    let Some(tail) = transcribe(&app, seg).as_deref().and_then(after_wake) else { continue };
                    let (target, rest) = route(&tail);
                    if rest.split_whitespace().count() >= 2 {
                        let _ = app.emit("wake", json!({ "phase": "command", "target": target, "text": rest.trim() }));
                    } else {
                        waiting = Some((Instant::now(), target));
                        let _ = app.emit("wake", json!({ "phase": "listening", "target": target }));
                    }
                }
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn wake_word_at_start_only() {
        assert_eq!(after_wake("Iris, che tempo fa domani?").as_deref(), Some("che tempo fa domani?"));
        assert_eq!(after_wake("Ehi Iris.").as_deref(), Some(""));
        assert_eq!(after_wake("Hey, Irish apri il calendario").as_deref(), Some("apri il calendario"));
        assert_eq!(after_wake("ho parlato con Iris ieri"), None);
        assert_eq!(after_wake(""), None);
    }

    #[test]
    fn route_chat_or_coding() {
        assert_eq!(route("coding, aggiungi il login"), ("coding", "aggiungi il login".into()));
        assert_eq!(route("nel codice sistema i test"), ("coding", "sistema i test".into()));
        assert_eq!(route("chat: cosa ho domani"), ("chat", "cosa ho domani".into()));
        assert_eq!(route("accendi la luce"), ("auto", "accendi la luce".into()));
    }

    #[test]
    fn vad_cuts_a_phrase() {
        let mut v = Vad::new();
        let quiet = vec![0.0005f32; FRAME];
        let loud: Vec<f32> = (0..FRAME).map(|i| if i % 2 == 0 { 0.2 } else { -0.2 }).collect();
        for _ in 0..20 {
            assert!(v.push(&quiet, 20).is_none());
        }
        for _ in 0..20 {
            assert!(v.push(&loud, 20).is_none());
        }
        let mut got = None;
        for _ in 0..25 {
            if let Some(s) = v.push(&quiet, 20) {
                got = Some(s);
            }
        }
        let s = got.expect("frase non tagliata");
        assert!(s.len() >= 20 * FRAME && s.len() <= (PRE_FRAMES + 20 + 20) * FRAME);
    }
}
