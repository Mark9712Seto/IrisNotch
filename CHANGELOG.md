# Changelog

*Italiano più sotto ↓*

## v0.3.0 — not released yet

- **Coding section (optional, off by default):** a coding agent for your projects, powered by [OpenCode](https://opencode.ai) and your own model (llama.cpp or any OpenAI-compatible server). Turn it on in Settings → Coding section. Iris downloads OpenCode (version 1.19.6, about 80 MB) only the first time you use it and runs it on your PC, reachable only from your PC. It talks to your model directly, not through Hermes, so coding sessions don't fill Hermes' memory.
- **Projects:** add a project folder (local or on a NAS: Iris warns when a network folder is slow or unreachable), and every project keeps its own sessions.
- **In the notch or in a window:** a Chat / Coding switch at the top; in Coding the island opens wider, with projects, chat, permission requests and the changed files with their diff. ⧉ opens the same session in a full window with the diff beside the chat and a Preview tab for web apps (`http://localhost:…`).
- **Asks before it acts:** every session starts on "Ask first": commands in the terminal need your OK (the eyes turn red), file edits inside the project are allowed. "Allow all", under the chat, only lasts for the open session and is never saved.
- **Export / import settings:** Settings → Configuration saves everything to `iris-config.json` in Downloads. API keys go in only if you tick the box; projects too, and when you import Iris asks where each project folder is on that PC.
- **Shared context between sessions:** every project gets an `IRIS-CONTESTO.md` file in its folder (created once, never overwritten). OpenCode hands it to every session, and the agent keeps it up to date (decisions, in progress, done, to do), so a new session picks up where the last one stopped and two open sessions don't redo each other's work.
- **Sessions:** rename and delete them from the list (hover a session). Several projects can be expanded at once.
- **Coding permissions in the notch:** with the island closed, the coding agent's requests are asked in the stretched notch, like in Chat (Enter allows once, Esc denies, click the eyes to see everything).
- **The eyes follow the coding agent too:** thinking, using a tool, writing, done, like in Chat.
- **Island:** the open island can be dragged by its top bar (eyes included) without closing it; from the bubble it now opens from the centre towards both sides, like the notch.
- **Session windows:** the button at the top opens the session in its own window, styled like the app, that you can resize, snap to a side of the screen, maximize or minimize to the taskbar. At the top you switch project and session; several windows can be open. A session open in a window stays usable in the notch too: both show the same live session.
- **More models for Coding:** add models in Settings → Coding (address, model and an optional key, kept in Windows Credential Manager) and pick the one for new sessions. Next to the mic you choose the model for the session, and each session remembers it.
- **Attachments:** attach images, code and Markdown files to a coding message (paperclip, Ctrl+V or drag and drop).
- **Sessions:** pin them at the top; the + for a new project is next to "Projects"; removing a project asks for confirmation. The mic works with clicks like in Chat: click to record, click to transcribe, Esc cancels.
- No browser menu on right-click (it stays in text fields for copy and paste). The eyes stay centred while the island opens.
- **Quick search in session windows:** at the top you see "project / session"; Ctrl+K or a click on the search bar finds sessions of every project, and if nothing matches, Enter creates a new session with what you typed. Click the project name to switch project; double-click the session name (or F2) to rename it. The + next to it makes a new session.
- **Chat bar:** Settings now has its own icon (the ⋯ menu is gone) and the + for a new chat is on the left. New sessions show up right away both in the window and in the notch. In the window the Files / Preview column can be hidden, and Preview explains what it needs (a dev server running, e.g. `npm run dev`).
- **Wake word (off by default):** say "Iris" (or "Hey Iris") and talk, without touching anything; Settings → Speech to text. The request can be in the same sentence ("Iris, what's the weather tomorrow?") or right after. "Iris, coding …" goes to Coding, "Iris, chat …" to Chat, otherwise to the open section. The microphone keeps listening without moving the eyes and only short sentences are transcribed.
- **Spoken replies in Coding:** the speaker next to the mic reads the agent's replies as they arrive, like in Chat. If the session is also open in a window, only the window speaks.
- **Model status in Coding:** above the chat, whether llama.cpp is working or idle, tokens/s while writing and reading the prompt, and busy slots (details on hover). Tokens/s need llama.cpp started with `--metrics`.
- **Fixes:** accented letters no longer get broken in Hermes replies; the eyes don't go back to rest while a reply is still running; a permission asked by another session or project opens it and shows the request; the chat title has more room and shows in full on hover.

## v0.2.3 — 2026-12-09

- **Fix: Iris didn't start on PCs without a video driver** (for example virtual machines): Windows reported `vulkan-1.dll was not found`. The installer now ships the Vulkan loader next to the program; without a GPU driver, local speech-to-text runs on the CPU.

## v0.2.2 — 2026-10-05

- **Compact voice:** with the island closed, hold the shortcut and talk without opening the chat. The notch stretches just enough to show what it heard: Enter (or a tap of the shortcut) sends, Esc cancels, hold it again to redo. Approvals are asked right in the notch (Enter allows once, Esc denies, long commands scroll with the mouse wheel), and the reply shows up there too. Click the eyes to open the full chat. On by default; it can be turned off in Speech to text.
- **Quieter update check:** twice a day; a small dot on the settings icon and "New version" under the version number, both gone once you've seen them.
- **English or Italian:** Settings → General → Language. The first time, the app follows the Windows language. Interface, messages, the tray menu, transcription and local voices (new English voices: Lessac and Ryan) all follow it.
- **About 100 new animations:** new versions of every state (listening, thinking, using a tool, answering, done, approval, error, asleep) and many new surprises (rainbow, rocket, UFO, Tetris, space invaders, snake, kite, little train, hot-air balloon, jellyfish, Rubik's cube, dominoes and more). The kitten, Carnival, the Italian air-show jets and summer were redrawn.
- **Waking up and reactions:** after a nap it wakes up in one of several ways (alarm clock, startled jump, big yawn, "where am I?"…), and says welcome back after a long break. New reactions: stroke it, drag it fast, drop it, click it while it sleeps, or get a reply while the island is closed.
- **Size in finer steps:** from −3 to +4 (0 is normal); +4 is a bit bigger than the old "Large".
- **Approval card:** long descriptions and commands scroll inside the card, and the buttons are always visible.
- The thinking dots are now in a straight row. Hermes Agent 0.21 or newer is needed to keep the conversation context.

## v0.2.1 — 2026-10-04

- **Clearer live replies:** while Iris works, each piece of text gets its own bubble with the actions in between, the same as when you reopen the chat (before, the text piled up in one bubble with gaps and the actions in a wall below).
- **Long runs of actions are folded:** you see the last 3 (the oldest one faded) and the earlier ones sit behind "N azioni prima", which opens with the arrow.
- **Same arrow everywhere:** the drop-down menus and "Informazioni" in the settings use the arrow of "Altre sessioni" (right when closed, down when open).

## v0.2.0 — 2026-10-04

The "it finally drags properly" release.

- **Dragging rewritten.** While you drag the notch or the bubble, the window no longer moves: it covers the screen and only the island moves inside the page, then it shrinks back around it. No more trails, disappearing island, "ghost" eyes or flicker, also across monitors.
- **Pinned island:** with the pin on, you can drag the whole open island. Drop it past an edge or over the taskbar and it springs back inside; otherwise it stays exactly where you left it.
- **Shortcuts are recorded:** click the field and press the keys you want, no more typing them by hand.
- **Size setting fixed:** the saved size (Small / Large) is applied at start. Before, parts of the island could stop responding to clicks after a restart.
- **Releases:** each installer comes with its SHA-256 hash and a GitHub build provenance attestation.

## v0.1.5 — 2026-10-04

First public release: the notch and the bubble, chat and sessions with Hermes, approvals, push-to-talk with local Whisper, spoken replies with Piper (Paola, Riccardo), Windows voices or a TTS server, voice volume, settings with Cancel, size presets, more than 50 animations with holidays around the world, and your own animations in JSON.

---

## Italiano

### v0.3.0 — non ancora rilasciata

- **Sezione Coding (facoltativa, spenta di serie):** un agente di coding per i tuoi progetti, con [OpenCode](https://opencode.ai) e il tuo modello (llama.cpp o un qualunque server compatibile OpenAI). Si accende in Impostazioni → Sezione Coding. Iris scarica OpenCode (versione 1.19.6, circa 80 MB) solo la prima volta che lo usi e lo fa girare sul tuo PC, raggiungibile solo dal tuo PC. Parla direttamente con il modello, non passa da Hermes: le sessioni di coding non riempiono la memoria di Hermes.
- **Progetti:** aggiungi la cartella di un progetto (locale o sul NAS: Iris avvisa se una cartella di rete è lenta o non raggiungibile); ogni progetto ha le sue sessioni.
- **Nel notch o in finestra:** in alto il selettore Chat / Coding; in Coding l'isola si apre più larga, con progetti, chat, richieste di permesso e i file modificati con il loro diff. ⧉ apre la stessa sessione in una finestra completa, con il diff accanto alla chat e la scheda Anteprima per le app web (`http://localhost:…`).
- **Chiede prima di agire:** ogni sessione parte da «Chiedi prima»: i comandi nel terminale vogliono il tuo via libera (gli occhi diventano rossi), le modifiche ai file dentro il progetto sono libere. «Consenti tutto», sotto la chat, vale solo per la sessione aperta e non viene mai salvato.
- **Esporta / importa le impostazioni:** Impostazioni → Configurazione salva tutto in `iris-config.json` nella cartella Download. Le chiavi API ci finiscono solo se spunti la casella; anche i progetti, e all'importazione Iris chiede dov'è la cartella di ogni progetto su quel PC.
- **Contesto condiviso tra le sessioni:** ogni progetto ha un file `IRIS-CONTESTO.md` nella sua cartella (creato una volta, mai sovrascritto). OpenCode lo passa a ogni sessione e l'agente lo tiene aggiornato (decisioni, in corso, fatto, da fare): una sessione nuova riparte da dove si era rimasti e due sessioni aperte non rifanno lo stesso lavoro.
- **Sessioni:** si rinominano e si eliminano dall'elenco (passa il mouse sulla sessione). Più progetti possono restare aperti insieme.
- **Permessi del Coding nella tacca:** a isola chiusa le richieste dell'agente Coding si chiedono nella tacca allungata, come in Chat (Invio una volta, Esc nega, clic sugli occhi per vedere tutto).
- **Gli occhi seguono anche l'agente Coding:** pensa, usa uno strumento, scrive, fatto, come in Chat.
- **Isola:** da aperta si trascina dalla barra in alto (occhi compresi) senza richiudersi; dalla bolla ora si apre dal centro verso entrambi i lati, come la tacca.
- **Finestre di sessione:** il bottone in alto apre la sessione in una finestra sua, con lo stile dell'app, che si ridimensiona, si aggancia a un lato dello schermo, si ingrandisce o si riduce nella barra delle applicazioni. In alto si cambia progetto e sessione; si possono aprire più finestre. Una sessione aperta in finestra resta usabile anche nell'isola: tutte e due mostrano la stessa sessione dal vivo.
- **Più modelli per il Coding:** in Impostazioni → Coding si aggiungono modelli (indirizzo, modello e chiave facoltativa, che resta nel Gestore credenziali di Windows) e si sceglie quello delle sessioni nuove. Accanto al microfono si sceglie il modello della sessione, e ogni sessione se lo ricorda.
- **Allegati:** immagini, codice e file Markdown si allegano al messaggio del Coding (graffetta, Ctrl+V o trascinandoli).
- **Sessioni:** si fissano in alto; il + per un nuovo progetto sta accanto a "Progetti"; togliere un progetto chiede conferma. Il microfono va a clic come in Chat: clic registra, clic trascrive, Esc annulla.
- Niente menu del browser col tasto destro (resta nei campi di testo per copia e incolla). Gli occhi restano al centro mentre l'isola si apre.
- **Ricerca rapida nelle finestre di sessione:** in alto c'è "progetto / sessione"; Ctrl+K o un clic sulla barra di ricerca trova le sessioni di tutti i progetti, e se non c'è niente Invio crea una sessione nuova con quello che hai scritto. Clic sul nome del progetto per cambiare progetto; doppio clic sul nome della sessione (o F2) per rinominarla. Il + accanto crea una sessione nuova.
- **Barra della Chat:** le Impostazioni hanno la loro icona (via il menu ⋯) e il + per una nuova chat sta a sinistra. Le sessioni nuove compaiono subito sia nella finestra sia nel notch. Nella finestra la colonna File / Anteprima si può nascondere, e l'Anteprima spiega cosa le serve (un server di sviluppo acceso, es. `npm run dev`).
- **Parola di attivazione (spenta di serie):** di' «Iris» (o «Ehi Iris») e parla, senza toccare niente; Impostazioni → Voce → testo. Il comando può stare nella stessa frase («Iris, che tempo fa domani?») o subito dopo. «Iris, coding …» va al Coding, «Iris, chat …» alla Chat, altrimenti alla sezione aperta. Il microfono resta in ascolto senza muovere gli occhi e si trascrivono solo le frasi brevi.
- **Risposte a voce nel Coding:** l'altoparlante accanto al microfono legge le risposte dell'agente mentre arrivano, come in Chat. Se la sessione è aperta anche in una finestra parla solo la finestra.
- **Stato del modello nel Coding:** sopra la chat, se llama.cpp lavora o è fermo, i token/s in scrittura e in lettura del prompt e gli slot in uso (i dettagli passandoci sopra). Per i token/s llama.cpp va avviato con `--metrics`.
- **Correzioni:** le lettere accentate non si rovinano più nelle risposte di Hermes; gli occhi non tornano a riposo finché una risposta è in corso; un permesso chiesto da un'altra sessione o un altro progetto lo apre e mostra la richiesta; il titolo della chat ha più spazio e si legge intero passandoci sopra.
### v0.2.3 — 09/12/2026

- **Correzione: Iris non partiva sui PC senza driver video** (per esempio le macchine virtuali): Windows diceva `vulkan-1.dll was not found`. Ora l'installer mette il loader Vulkan accanto al programma; senza driver della scheda video, la trascrizione vocale locale usa la CPU.

### v0.2.2 — 05/10/2026

- **Voce compatta:** a isola chiusa tieni premuta la scorciatoia e parli senza aprire la chat. La tacca si allunga quel tanto che basta per mostrarti cosa ha capito: Invio (o un tocco della scorciatoia) manda, Esc annulla, tienila premuta per rifare. Il via libera si dà direttamente nella tacca (Invio una volta, Esc nega, i comandi lunghi si scorrono con la rotellina) e anche la risposta arriva lì. Cliccando sugli occhi si apre la chat completa. Accesa di serie, si spegne in Voce → testo.
- **Controllo aggiornamenti più discreto:** due volte al giorno; un pallino sull'icona delle impostazioni e "Nuova versione" sotto il numero di versione, che spariscono una volta visti.
- **Italiano o inglese:** Impostazioni → Generale → Lingua. La prima volta segue la lingua di Windows. Cambiano interfaccia, messaggi, menu dell'icona, trascrizione e voci locali (nuove voci inglesi: Lessac e Ryan).
- **Circa 100 animazioni nuove:** nuove versioni di tutti gli stati (ascolta, pensa, usa uno strumento, risponde, fatto, via libera, errore, dorme) e tante sorprese nuove (arcobaleno, razzo, UFO, Tetris, invasori spaziali, serpente, aquilone, trenino, mongolfiera, medusa, cubo di Rubik, domino e altre). Rifatti il gattino, il Carnevale, le Frecce Tricolori e l'estate.
- **Risveglio e reazioni:** dopo il pisolino si sveglia in tanti modi diversi (sveglia, salto dallo spavento, sbadiglio, "dove sono?"…) e ti dà il bentornato dopo una pausa lunga. Reazioni nuove: carezza, trascinata veloce, atterraggio, clic mentre dorme, risposta arrivata a isola chiusa.
- **Dimensione a passi più fini:** da −3 a +4 (0 è la normale); +4 è un po' più grande della vecchia "Grande".
- **Scheda del via libera:** descrizioni e comandi lunghi scorrono dentro la scheda, i pulsanti restano sempre visibili.
- I puntini del "sto pensando" ora sono dritti, in fila. Per tenere il contesto delle conversazioni serve Hermes Agent 0.21 o più recente.

### v0.2.1 — 04/10/2026

- **Risposte dal vivo più chiare:** mentre Iris lavora, ogni pezzo di testo va nella sua bolla con le azioni in mezzo, come quando riapri la chat (prima il testo si accumulava in una bolla con dei buchi e le azioni facevano un muro sotto).
- **Tante azioni di fila si raggruppano:** si vedono le ultime 3 (la più vecchia sbiadita), le altre stanno dietro "N azioni prima" e si aprono con la freccina.
- **Stessa freccina ovunque:** i menu a tendina e "Informazioni" nelle impostazioni usano la freccina di "Altre sessioni" (a destra da chiusi, verso il basso aperti).

### v0.2.0 — 04/10/2026

- **Trascinamento riscritto.** Mentre trascini la tacca o la bolla la finestra non si muove più: copre lo schermo e si sposta solo l'isola dentro la pagina, poi la finestra torna piccola. Niente più scie, isola che sparisce, occhi "fantasma" o lampi, anche tra due schermi.
- **Isola fissata:** con la puntina si trascina tutta l'isola aperta. Lasciata oltre un bordo o sopra la barra delle applicazioni rientra con una molla; altrimenti resta esattamente dove la lasci.
- **Scorciatoie da registrare:** clicchi nel campo e premi i tasti, senza scriverli a mano.
- **Dimensione corretta:** la Dimensione salvata (Piccola / Grande) si applica all'avvio. Prima, dopo un riavvio, parti dell'isola potevano non rispondere ai clic.
- **Release:** ogni installer ha la sua impronta SHA-256 e l'attestazione di provenienza di GitHub.

### v0.1.5 — 04/10/2026

Prima versione pubblica: tacca e bolla, chat e sessioni di Hermes, via libera, premi e parla con Whisper sul PC, risposte a voce con Piper (Paola, Riccardo), voci di Windows o server TTS, volume, impostazioni con Annulla, Dimensione, più di 50 animazioni con feste da tutto il mondo e animazioni personali in JSON.
