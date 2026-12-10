# Sezione Coding in Iris Notch — design

Data: 2026-12-08 · Stato: approvato · Mockup: https://claude.ai/artifact/J96FcarvQA9oRJfg6KqrQB

## Perché

Marco vuole un agente di coding "tipo Claude Code" dentro Iris Notch, per i suoi progetti di media grandezza (esistenti come hub-assistant e irisnotch, o nuovi), usando il modello locale (`brain`, Ornith-1.5-35B-A3B su llama.cpp). Deve essere facile da usare e da configurare, e non deve sporcare la chat normale con Hermes.

## Obiettivi

- Sezione **Coding** separata dalla chat: lista progetti (cartelle sul PC), sessioni per progetto, chat con l'agente, richieste di permesso, file modificati.
- Vista **compatta nel notch** (layout B: notch allargato, due colonne, selettore Chat / Coding) con pulsante **"Apri in finestra"** che apre la stessa sessione in una **finestra completa** (layout C: progetti, chat, diff).
- Motore: **OpenCode** (`opencode serve`), scaricato dall'app al primo uso nella cartella dati, versione fissata, avviato e chiuso da Iris Notch.
- **Impostazioni separate**: nelle impostazioni normali solo l'interruttore "Mostra la sezione Coding" + link a "Impostazioni Coding" (indirizzo llama.cpp con Test, modello, versione OpenCode, cartella progetti predefinita, permessi).
- **Esporta/Importa configurazione** (`iris-config.json`) nelle impostazioni normali, con scelta se includere le chiavi API.

## Non obiettivi

- Nessun passaggio da Hermes: OpenCode parla direttamente con llama.cpp. Hermes non vede né memorizza le sessioni di coding.
- Niente provider cloud (OpenRouter, OmniRoute) in questa versione.
- Niente server "connettore" centrale.
- Niente terminale incorporato (TUI di OpenCode dentro xterm).
- Niente app telefono.

## Anti-obiettivi (sarebbe un fallimento anche se funziona)

- Con l'interruttore spento la sezione è visibile, o OpenCode viene scaricato o avviato.
- L'agente esegue comandi senza che Marco li veda e li approvi.
- Le animazioni e le misure attuali dell'isola (area occhi 122×26, transizioni) cambiano nella modalità chat normale.

## Vincoli

- App Tauri v2, backend Rust (`app/src-tauri/src`), UI in JS semplice senza framework (`app/ui`). Oggi una sola finestra `main`.
- Modello da seguire per binari esterni: `tts_local.rs` (download in `data_dir`, versione fissata, `Command::new`).
- llama.cpp in modalità router con `max_instances: 1`: OpenCode deve usare lo stesso modello di Hermes (`brain`), altrimenti il router scambia i modelli. Contesto 81.920 token.
- OpenCode server: `opencode serve --port <p> --hostname 127.0.0.1`, API OpenAPI 3.1 (spec su `/doc`). Ascolta solo su localhost; `OPENCODE_SERVER_PASSWORD` impostata comunque con un valore casuale per sessione.
- Il contesto di progetto è `AGENTS.md` nella cartella del progetto (letto da OpenCode).
- Testi in italiano e inglese tramite `i18n.js`, come il resto dell'app.

## Approcci considerati

Layout:
- **A · Pannello laterale** (seconda finestra agganciata al bordo destro): spazio buono, notch intatto. Non scelto.
- **B · Notch allargato**: tutto dentro Iris, ma stretto per i diff.
- **C · Finestra separata**: massimo spazio, ma sembra un altro programma.
- **Scelto: B + C.** Compatto nel notch, finestra staccabile per il dettaglio. Implementato come **una sola pagina UI con due disposizioni** (stessa logica, stesso client OpenCode), così non ci sono due interfacce da mantenere.

Configurazione multi-dispositivo:
- **Esporta/Importa file** (scelto): poco lavoro, nessun servizio in più.
- Configurazione servita da Hermes: Hermes non ha un posto per questo.
- Server connettore dedicato: progetto a sé; OpenCode resterebbe comunque sul PC. Rimandato.

Motore:
- OpenCode incluso come processo figlio (scelto) vs riscrivere un loop agente in Rust: riscrivere costa settimane per un risultato peggiore.

## Decisioni prese

- Layout B + C, impostazioni separate, interruttore che nasconde la sezione, esporta/importa con chiavi opzionali.
- Voce: resta tutto com'è (whisper.cpp e Piper locali); il pulsante microfono funziona anche nella chat Coding.

## Decisioni confermate da Marco (8 dic)

- Branch `feat/sezione-coding`, PR verso `main`; il merge lo fa Marco dopo aver provato l'exe.
- **Permessi**: default "Chiedi prima". Selettore sotto la chat Coding "Chiedi prima / Consenti tutto" (come in Claude). Vale solo per la sessione: ogni sessione nuova riparte da "Chiedi prima".
- **Finestra staccata**: lista progetti a sinistra, si passa da un progetto all'altro senza chiuderla.
- **Diff** visibile sia nella vista compatta del notch sia nella finestra. Fonte: OpenCode; se non lo fornisce, `git diff` (solo progetti con git; senza git solo l'elenco file).
- **Progetti in cartella locale o sul NAS** (percorso di rete o unità mappata). Su una cartella di rete Iris mostra un avviso (più lenta su `npm install` e letture di molti file); avvisi anche per cartella non raggiungibile o non trovata.
- **Esporta**: casella "Includi progetti". All'import, per ogni progetto, Iris chiede dove si trova la cartella su quel PC. Storico sessioni incluso solo se OpenCode permette di esportarlo/importarlo (da verificare).
- **Import** con anteprima e conferma; chiavi API solo se spuntate.
- Versione app `0.3.0` nella PR, senza tag né release.
- Le 4 aggiunte extra restano per una seconda versione.
- llama.cpp: `parallel = 2` nel preset `brain` (configurazione del server, fuori dal codice di Iris).

## Lasciato al costruttore

- **Processo OpenCode**: uno solo, avviato alla prima apertura della sezione e chiuso all'uscita dall'app o dopo inattività; i progetti si passano come `directory` per sessione se l'API lo consente, altrimenti un processo per progetto aperto. Da verificare sulla doc V2.
- **Progetti**: elenco salvato nelle impostazioni dell'app (`settings.rs`), non in un database.
- **Finestra C**: seconda finestra Tauri con decorazioni normali, ridimensionabile, che carica la stessa pagina con un parametro di disposizione; una sola istanza.
- **Esporta/Importa**: JSON versionato (`{"version":1,...}`), import con anteprima e conferma prima di sovrascrivere.
- **Aggiunte proposte, fuori dalla prima versione**: avviso "finito" negli occhi, comando vocale verso un progetto, punto di salvataggio git con "Annulla tutto", editor di `AGENTS.md`.
