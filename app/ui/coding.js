/* Sezione Coding: progetti (cartelle), sessioni e chat con OpenCode, permessi e diff.
   La stessa interfaccia vive in due posti: compatta dentro l'isola e completa nella finestra "coding".
   Tutto il testo che arriva dal modello entra come textContent, mai come HTML. */
(function () {
  const Iris = (window.Iris = window.Iris || {});
  const T = (s, v) => (Iris.i18n ? Iris.i18n.T(s, v) : s);
  const B = () => Iris.backend;

  const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  };
  const icon = (name) => { const i = el("i"); i.dataset.i = name; return i; };
  const paint = () => Iris.paintIcons && Iris.paintIcons(root);
  const sessionOf = (ev) => { const p = ev.properties || {}; return p.sessionID || (p.info && p.info.sessionID) || (p.part && p.part.sessionID) || null; };

  let root = null, layout = "compact", settings = null, attentionCb = () => {}, activityCb = () => {};
  const st = {
    project: null, // {name, path}
    folder: null, // esito del controllo cartella
    sessions: [],
    session: null, // id
    allowAll: false, // "Consenti tutto": solo per la sessione aperta, mai salvato
    busy: false,
    msgs: new Map(), // messageID -> {role, parts: Map(partID -> part)}
    order: [],
    permission: null, // richiesta in attesa per la sessione aperta
    diff: [],
    error: null,
    installing: null,
    ready: false,
    open: new Set(), // progetti espansi nell'elenco: ognuno si apre e chiude da solo
    sessBy: new Map(), // cartella -> sessioni, per i progetti espansi
    folderBy: new Map(), // cartella -> esito del controllo cartella
    detached: new Set(), // sessioni aperte anche in una finestra (restano usabili qui: le due viste ricevono gli stessi eventi)
  };
  const ui = {};

  /* ---------- avvio ---------- */

  let opts0 = {};
  async function mount(r, opts) {
    opts0 = opts || {};
    root = r; layout = (opts && opts.layout) || "compact";
    root.classList.add("cod", "cod-" + layout);
    if (opts0.session) root.classList.add("cod-single"); // finestra staccata: solo quella sessione
    build();
    B().onCodingEvent(onEvent);
    if (!opts0.session && B().onCodingDetached) {
      B().onCodingDetached(({ sessions }) => { st.detached = new Set(sessions || []); renderSessions(); });
      B().codingDetached().then((l) => { (l || []).forEach((x) => st.detached.add(x)); renderSessions(); }).catch(() => {});
    }
    B().onOpencodeInstall((p) => {
      if (!p.done) { st.installing = p; renderBanner(); return; }
      st.installing = null; // fine scaricamento, anche se l'ha avviato un'altra vista (Impostazioni)
      if (p.error) { st.error = { kind: "install", msg: String(p.error) }; renderBanner(); } else reload();
    });
    await reload();
  }

  async function reload() {
    settings = await B().getSettings();
    const c = settings.coding || {};
    renderProjects(); renderModels();
    if (!c.enabled) return;
    const status = await B().codingStatus();
    if (!status.installed) { st.error = { kind: "install", msg: T("Per usare il Coding serve OpenCode (circa 80 MB).") }; renderBanner(); return; }
    try { await B().codingStart(); st.ready = true; st.error = null; }
    catch (e) { st.error = { kind: "retry", msg: T("OpenCode non è partito: {e}", { e }) }; }
    renderBanner();
    const wanted = opts0.project && (c.projects || []).find((x) => x.path === opts0.project);
    const first = st.project || wanted || (c.projects || [])[0];
    if (st.ready && first) await openProject(first, opts0.session);
  }

  async function install() {
    st.installing = { msg: T("Scarico OpenCode…"), frac: 0 }; renderBanner();
    await B().codingInstall().catch(() => {}); // barra, errore e ripartenza li gestisce l'evento "done"
  }

  /* ---------- progetti e sessioni ---------- */

  // controlla la cartella e carica le sue sessioni (anche per un progetto solo espanso, non aperto)
  async function loadSessions(p) {
    const f = await B().codingCheckFolder(p.path);
    st.folderBy.set(p.path, f);
    if (!f.ok || !st.ready) return f;
    await B().codingFollow(p.path);
    st.sessBy.set(p.path, await B().codingSessions(p.path));
    return f;
  }
  // il progetto su cui si lavora: chat, banner e titolo seguono lui
  function selectProject(p) {
    if (st.project && st.project.path === p.path) return;
    st.project = p; st.session = null; clearChat();
    st.folder = st.folderBy.get(p.path) || null; st.sessions = st.sessBy.get(p.path) || [];
    renderBanner(); document.dispatchEvent(new Event("iris-coding-project"));
  }
  async function openProject(p, sid) {
    st.project = null; selectProject(p); st.open.add(p.path); renderProjects();
    try {
      st.folder = await loadSessions(p);
      renderBanner();
      if (!st.folder.ok || !st.ready) return renderProjects();
      st.sessions = st.sessBy.get(p.path) || [];
      renderSessions();
      const want = (sid && st.sessions.find((x) => x.id === sid)) || st.sessions[0];
      if (want) await openSession(want.id);
    } catch (e) { st.error = { kind: "retry", msg: String(e) }; renderBanner(); }
  }
  async function toggleProject(p) {
    if (st.open.has(p.path)) { st.open.delete(p.path); return renderProjects(); }
    st.open.add(p.path); renderProjects();
    try { await loadSessions(p); } catch (e) { showErr(e); }
    renderProjects();
  }

  // nome → cartella nuova nella cartella dei progetti; percorso completo → quella cartella (creata se manca)
  const isFull = (v) => /^([a-z]:[\\/]|\\\\|\/)/i.test(v);
  let base = "";
  function hint() {
    const v = ui.addPath.value.trim(), sep = base.includes("/") && !base.includes("\\") ? "/" : "\\";
    ui.addHint.textContent = !v ? T("Nuove cartelle in: {d}", { d: base }) : isFull(v) ? T("Usa la cartella: {d}", { d: v }) : T("Crea la cartella: {d}", { d: base.replace(/[\\/]+$/, "") + sep + v });
  }
  async function addProject() {
    const v = (ui.addPath.value || "").trim();
    if (!v) return;
    try {
      const p = await B().codingNewProject(v);
      settings = await B().getSettings();
      ui.addPath.value = ""; ui.addRow.hidden = true;
      await openProject(p);
    } catch (e) { ui.addHint.textContent = String(e); ui.addHint.classList.add("err"); }
  }
  async function removeProject(p) {
    await B().codingRemoveProject(p.path);
    settings = await B().getSettings();
    st.open.delete(p.path); st.sessBy.delete(p.path); st.folderBy.delete(p.path);
    if (st.project && st.project.path === p.path) { st.project = null; st.session = null; st.sessions = []; st.folder = null; clearChat(); renderBanner(); }
    renderProjects();
  }

  async function openSession(id, p) {
    if (p) selectProject(p);
    st.session = id; st.allowAll = false; clearChat(); renderSessions(); renderMode(); renderModels();
    if (opts0.session) { const s = st.sessions.find((x) => x.id === id); document.title = (s && s.title ? s.title + " · " : "") + "Iris · Coding"; if (B().codingWindowSession) B().codingWindowSession(id).catch(() => {}); }
    const list = await B().codingMessages(st.project.path, id);
    (list || []).forEach((m) => { addMsg(m.info); (m.parts || []).forEach(setPart); });
    renderChat();
    await refreshDiff();
  }

  async function newSession(p) {
    if (p && p.path) selectProject(p);
    if (!st.project) return;
    const s = await B().codingCreate(st.project.path, T("Nuova sessione"));
    if (!st.sessBy.has(st.project.path)) st.sessBy.set(st.project.path, st.sessions);
    st.sessions = st.sessBy.get(st.project.path);
    if (!st.sessions.some((x) => x.id === s.id)) st.sessions.unshift(s); // l'evento session.created può arrivare prima
    await openSession(s.id);
  }

  async function renameSession(p, s, title) {
    try { await B().codingRename(p.path, s.id, title); s.title = title; } catch (e) { showErr(e); }
    renderSessions();
  }
  async function deleteSession(p, s) {
    try {
      await B().codingDelete(p.path, s.id);
      const list = st.sessBy.get(p.path) || [], i = list.indexOf(s); if (i >= 0) list.splice(i, 1);
      if (st.session === s.id) { st.session = null; clearChat(); if (st.busy) setBusy(false); }
    } catch (e) { showErr(e); }
    renderSessions();
  }

  /* ---------- eventi ---------- */

  function onEvent({ dir, event: ev }) {
    const sid = sessionOf(ev);
    // nomi e sessioni cambiati (anche dall'altra vista o da OpenCode): l'elenco segue
    if (ev.type === "session.created") {
      // creata nell'altra vista (isola o finestra): compare anche qui, una volta sola
      const info = (ev.properties || {}).info || {}, list = st.sessBy.get(dir);
      if (list && info.id && !info.parentID && !list.some((x) => x.id === info.id)) { list.unshift(info); renderSessions(); }
    }
    if (ev.type === "session.updated" || ev.type === "session.deleted") {
      const info = (ev.properties || {}).info || {}, list = st.sessBy.get(dir);
      const i = list ? list.findIndex((x) => x.id === info.id) : -1;
      if (i >= 0) { if (ev.type === "session.deleted") list.splice(i, 1); else list[i] = Object.assign({}, list[i], info); renderSessions(); }
    }
    if (ev.type === "iris.disconnected") { st.error = { kind: "retry", msg: T("Connessione con OpenCode persa") }; renderBanner(); return; }
    if (!st.project || dir !== st.project.path || sid !== st.session) {
      if (ev.type === "permission.asked") askElsewhere(dir, sid, ev.properties || {}); // un altro progetto o un'altra sessione aspetta te
      return;
    }
    const p = ev.properties || {};
    switch (ev.type) {
      case "message.updated": addMsg(p.info); renderChat(); break;
      case "message.part.updated": setPart(p.part); renderChat(); partActivity(p.part); speakPart(p.part, !!(p.part && p.part.time && p.part.time.end)); break;
      case "message.part.delta": appendDelta(p); renderChat(); if ((p.field || "text") === "text") { activity("replying"); speakPart((st.msgs.get(p.messageID) || { parts: new Map() }).parts.get(p.partID)); } break;
      case "permission.asked":
        if (st.allowAll) { B().codingReply(dir, p.id, "once").catch(showErr); break; }
        st.permission = p; renderPermission(); attentionCb(true, p); break;
      case "permission.replied":
        if (st.permission && st.permission.id === (p.requestID || p.permissionID || p.id)) { st.permission = null; renderPermission(); attentionCb(false); }
        break;
      case "session.status": setBusy(!!(p.status && p.status.type === "busy")); break;
      case "session.idle": setBusy(false); refreshDiff(); endSpeech(); break;
      case "session.diff": st.diff = p.diff || st.diff; renderDiff(); break;
      case "session.error": showErr((p.error && (p.error.data && p.error.data.message || p.error.name)) || T("Errore")); setBusy(false); activity("error"); break;
    }
  }

  function addMsg(info) {
    if (!info || !info.id) return;
    if (!st.msgs.has(info.id)) { st.msgs.set(info.id, { role: info.role, parts: new Map() }); st.order.push(info.id); }
    else st.msgs.get(info.id).role = info.role || st.msgs.get(info.id).role;
  }
  function setPart(part) {
    if (!part || !part.messageID) return;
    if (!st.msgs.has(part.messageID)) addMsg({ id: part.messageID, role: "assistant" });
    st.msgs.get(part.messageID).parts.set(part.id, part);
  }
  function appendDelta(p) {
    const m = st.msgs.get(p.messageID); if (!m) return;
    const part = m.parts.get(p.partID) || { id: p.partID, messageID: p.messageID, type: "text", text: "" };
    if ((p.field || "text") === "text") part.text = (part.text || "") + (p.delta || "");
    m.parts.set(p.partID, part);
  }
  function clearChat() { st.msgs.clear(); st.order = []; st.permission = null; st.diff = []; renderChat(); renderPermission(); renderDiff(); }

  async function refreshDiff() {
    if (!st.project || !st.session) return;
    try { st.diff = (await B().codingDiff(st.project.path, st.session)) || []; } catch (e) { st.diff = []; }
    renderDiff();
  }

  function setBusy(b) {
    const was = st.busy;
    st.busy = b; ui.send.hidden = b; ui.stop.hidden = !b; Iris.coding.busy = b;
    if (b && !was) activity("thinking");
    if (!b && was) activity("done");
  }
  /* stato degli occhi mentre l'agente lavora (li disegna l'isola): pensa, usa uno strumento, scrive la risposta */
  let lastAct = null;
  function activity(s, text) {
    if (s === lastAct && !text) return;
    lastAct = s === "done" || s === "error" ? null : s;
    activityCb(s, text);
  }
  function partActivity(part) {
    if (!part || !st.busy) return;
    const m = st.msgs.get(part.messageID); if (m && m.role === "user") return;
    if (part.type === "tool" && part.state && part.state.status === "running") activity("tool", part.tool);
    else if (part.type === "tool") activity("thinking");
    else if (part.type === "reasoning") activity("thinking");
  }
  /* risposte a voce: l'altoparlante accanto al microfono legge il testo dell'agente mentre arriva, come in Chat.
     Se la sessione è aperta anche in una finestra legge solo la finestra, così non parlano in due. */
  const VOICE = "iris-coding-voice";
  let speech = null; // { part, sp, text }
  const voiceOn = () => localStorage.getItem(VOICE) === "on";
  function renderVoice() {
    if (!ui.voice) return;
    const on = voiceOn(); ui.voice.classList.toggle("on", on); ui.voice.textContent = ""; ui.voice.append(icon(on ? "vol" : "voloff"));
    ui.voice.title = T(on ? "Risposte a voce: attive" : "Risposte a voce: spente");
  }
  function speakPart(part, final) {
    if (speech && part && part.type !== "text") endSpeech(); // l'agente è passato a uno strumento: legge anche l'ultima frase
    if (!voiceOn() || !Iris.tts || !settings || !part || part.type !== "text" || part.synthetic) return;
    if (!opts0.session && st.detached.has(st.session)) return;
    const m = st.msgs.get(part.messageID); if (!m || m.role === "user") return;
    if (!speech || speech.part !== part.id) { if (!part.text || final) return; speech = { part: part.id, sp: Iris.tts.stream(settings.tts || {}, "cod-" + part.id) }; }
    speech.text = part.text || "";
    if (final) endSpeech(); else speech.sp.push(speech.text);
  }
  function endSpeech() { if (speech) { speech.sp.end(speech.text || ""); speech = null; } }

  /* stato del modello (llama.cpp) sopra la chat: lavora / fermo, token/s in scrittura e in lettura del prompt, slot.
     Si legge ogni 2 s solo mentre la vista Coding si vede. */
  let mPrev = null, mLast = { gen: null, read: null }, mTimer = null;
  function pollModel() {
    clearInterval(mTimer);
    mTimer = setInterval(async () => {
      if (document.hidden || !root || !root.isConnected || (!root.offsetParent && opts0.layout !== "window") || !st.ready || !B().llamaStatus) return;
      try { renderModelStat(await B().llamaStatus()); } catch (e) { renderModelStat(null, e); }
    }, 2000);
  }
  const tps = (v) => (v == null ? "–" : Math.round(v));
  function renderModelStat(r, err) {
    const s = ui.stat; s.hidden = false; s.textContent = ""; s.classList.toggle("err", !r);
    const dot = el("span", "dot");
    if (!r) { s.append(dot, T("Modello non raggiungibile")); s.title = String(err || ""); return; }
    const slots = r.slots || [], busy = slots.filter((x) => x.busy).length, m = r.metrics;
    // velocità di adesso: differenza tra due letture dei contatori (le medie di llama.cpp sono dall'avvio)
    const rate = (k, ks) => { const dt = m[ks] - (mPrev ? mPrev[ks] : m[ks]), dn = m[k] - (mPrev ? mPrev[k] : m[k]); return dt > 0 ? dn / dt : null; };
    if (m) { const g = rate("tokens_predicted_total", "tokens_predicted_seconds_total"), p = rate("prompt_tokens_total", "prompt_seconds_total"); if (g != null) mLast.gen = g; if (p != null) mLast.read = p; mPrev = m; }
    const work = busy || (m && m.requests_processing > 0);
    s.classList.toggle("busy", !!work);
    const bits = [work ? T("Lavora") : T("Fermo")];
    if (m) bits.push(T("scrive {n} t/s", { n: tps(mLast.gen) }), T("legge {n} t/s", { n: tps(mLast.read) }));
    if (m && m.requests_deferred > 0) bits.push(T("{n} in coda", { n: m.requests_deferred }));
    if (slots.length) bits.push(T("slot {a}/{b}", { a: busy, b: slots.length }));
    s.append(dot, bits.join(" · "));
    s.title = slots.map((x) => T("Slot {i}: {s}, contesto {c}k, {d} token scritti", { i: x.id, s: x.busy ? T("in uso") : T("libero"), c: Math.round((x.ctx || 0) / 1024), d: x.decoded || 0 })).join("\n")
      + (m ? "" : (slots.length ? "\n" : "") + T("Per i token/s avvia llama.cpp con --metrics (metrics = 1 nel preset)"));
  }

  function showErr(e) { st.error = { kind: "info", msg: String(e) }; renderBanner(); }

  /* ---------- azioni ---------- */

  /* allegati: immagini (anche incollate o trascinate), codice, MD; partono con il messaggio come file "data:" */
  const MAX_FILE = 10 * 1024 * 1024;
  const TEXT_EXT = /\.(md|txt|json|ya?ml|toml|ini|csv|log|xml|html?|css|s[ac]ss|js|mjs|cjs|jsx|ts|tsx|py|rs|go|java|kt|c|h|cpp|hpp|cs|php|rb|sh|ps1|bat|sql|vue|svelte)$/i;
  let files = [];
  function addFiles(list) {
    [...list].forEach((f) => {
      if (f.size > MAX_FILE) return showErr(T("{n}: troppo grande (massimo 10 MB)", { n: f.name }));
      const mime = f.type || (TEXT_EXT.test(f.name) ? "text/plain" : "");
      if (!mime) return showErr(T("{n}: tipo di file non supportato", { n: f.name }));
      const r = new FileReader();
      r.onload = () => { files.push({ filename: f.name || "immagine.png", mime, url: String(r.result).replace(/^data:[^;,]*/, "data:" + mime) }); renderFiles(); };
      r.readAsDataURL(f);
    });
  }
  function renderFiles() {
    ui.files.textContent = ""; ui.files.hidden = !files.length;
    files.forEach((f, i) => {
      const c = el("span", "cod-file-chip"); c.title = f.filename;
      if (f.mime.startsWith("image/")) { const im = el("img"); im.src = f.url; c.append(im); } else c.append(icon("clip"));
      c.append(el("span", null, f.filename));
      const x = el("button", "ic"); x.title = T("Togli"); x.append(icon("x")); x.onclick = () => { files.splice(i, 1); renderFiles(); };
      c.append(x); ui.files.append(c);
    });
    paint();
  }

  async function send() {
    const text = ui.input.value.trim();
    // la stessa sessione può essere aperta anche in una finestra: mentre lavora non parte un secondo messaggio
    if ((!text && !files.length) || !st.project || st.busy) return;
    const model = ui.model.value; // scelto prima che la sessione esista: resta quello
    if (!st.session) { await newSession(); ui.model.value = model; ui.model.onchange(); }
    const att = files; files = []; renderFiles();
    ui.input.value = "";
    setBusy(true);
    try { await B().codingSend(st.project.path, st.session, text, att, model); }
    catch (e) { setBusy(false); showErr(e); }
  }

  // richiesta da un progetto o una sessione non aperti: si apre lì e la richiesta compare (la finestra staccata la lascia all'isola)
  async function askElsewhere(dir, sid, perm) {
    const p = ((settings && settings.coding.projects) || []).find((x) => x.path === dir);
    if (opts0.session || !p || !sid || st.permission) return attentionCb(true);
    try {
      if (st.project && st.project.path === dir) await openSession(sid); else await openProject(p, sid);
      if (st.session !== sid) return attentionCb(true);
      st.permission = perm; renderPermission(); attentionCb(true, perm);
    } catch (e) { showErr(e); attentionCb(true); }
  }

  async function answer(reply) {
    const p = st.permission; if (!p) return;
    st.permission = null; renderPermission(); attentionCb(false);
    await B().codingReply(st.project.path, p.id, reply).catch(showErr);
  }

  /* microfono come in Chat: un clic e registra, un altro clic e trascrive nel campo (poi Invio manda); Esc annulla */
  let recording = false;
  const recUi = (on) => { recording = on; ui.mic.classList.toggle("on", on); ui.mic.classList.toggle("rec", on); ui.mic.title = on ? T("Clic per fermare e trascrivere · Esc annulla") : T("Clic e parla"); };
  async function mic() {
    if (!recording) { recUi(true); B().startRecording().catch((e) => { recUi(false); showErr(e); }); return; }
    recUi(false); ui.mic.disabled = true;
    try { const r = await B().stopRecording(); if (r && r.text) ui.input.value = (ui.input.value ? ui.input.value + " " : "") + r.text.trim(); ui.input.focus(); }
    catch (e) { showErr(e); }
    finally { ui.mic.disabled = false; }
  }
  function micCancel() { if (!recording) return; recUi(false); B().cancelRecording().catch(() => {}); }

  /* ---------- disegno ---------- */

  function build() {
    root.textContent = "";
    if (opts0.session) buildWinBar();
    const side = el("div", "cod-side");
    const head = el("div", "cod-lbl cod-head"); head.append(el("span", null, T("Progetti")));
    const add = el("button", "cod-plus"); add.title = T("Nuovo progetto"); add.append(icon("plus")); head.append(add);
    side.append(head);
    ui.addRow = el("div", "cod-addrow"); ui.addRow.hidden = true;
    ui.addPath = el("input"); ui.addPath.placeholder = T("Nome, oppure percorso di una cartella");
    const ok = el("button", "btn sm ok", T("Crea"));
    ui.addHint = el("div", "cod-hint");
    const line = el("div", "cod-addline"); line.append(ui.addPath, ok);
    ui.addRow.append(line, ui.addHint);
    add.onclick = async () => {
      ui.addRow.hidden = !ui.addRow.hidden; if (ui.addRow.hidden) return;
      base = await B().codingProjectsDir().catch(() => ""); ui.addHint.classList.remove("err"); hint(); ui.addPath.focus();
    };
    ok.onclick = addProject; ui.addPath.oninput = () => { ui.addHint.classList.remove("err"); hint(); };
    ui.addPath.onkeydown = (e) => { if (e.key === "Enter") addProject(); if (e.key === "Escape") ui.addRow.hidden = true; };
    ui.projects = el("div", "cod-list");
    side.append(ui.addRow, ui.projects);

    const main = el("div", "cod-main");
    ui.banner = el("div", "cod-banner"); ui.banner.hidden = true;
    ui.chat = el("div", "chat cod-chat");
    ui.perm = el("div", "card approval cod-perm");
    ui.diff = el("div", "cod-diff");
    const comp = el("div", "composer cod-comp");
    ui.stat = el("div", "cod-stat"); ui.stat.hidden = true; pollModel();
    // permessi della sessione: icona (scudo = chiedi prima, fulmine = consenti tutto), spiegazione al passaggio del mouse
    ui.mode = el("button", "ic cod-mode");
    ui.mode.onclick = () => { st.allowAll = !st.allowAll; renderMode(); if (st.allowAll && st.permission) answer("once"); };
    ui.input = el("textarea"); ui.input.rows = 1; ui.input.placeholder = T("Scrivi cosa deve fare nel progetto…");
    ui.input.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
    ui.mic = el("button", "ic mic"); ui.mic.title = T("Clic e parla"); ui.mic.append(icon("mic"));
    ui.mic.onclick = mic;
    root.addEventListener("keydown", (e) => { if (e.key === "Escape" && recording) { e.stopPropagation(); micCancel(); } }, true);
    ui.send = el("button", "ic send"); ui.send.title = T("Invia"); ui.send.append(icon("send")); ui.send.onclick = send;
    ui.stop = el("button", "ic send"); ui.stop.title = T("Ferma"); ui.stop.append(icon("stop")); ui.stop.hidden = true;
    ui.stop.onclick = () => B().codingAbort(st.project.path, st.session).catch(showErr);
    ui.attach = el("button", "ic"); ui.attach.title = T("Allega file o immagini (anche Ctrl+V o trascinandoli qui)"); ui.attach.append(icon("clip"));
    const pick = el("input"); pick.type = "file"; pick.multiple = true; pick.hidden = true;
    ui.attach.onclick = () => pick.click(); pick.onchange = () => { addFiles(pick.files); pick.value = ""; };
    ui.input.addEventListener("paste", (e) => { if (e.clipboardData && e.clipboardData.files.length) { e.preventDefault(); addFiles(e.clipboardData.files); } });
    comp.addEventListener("dragover", (e) => { e.preventDefault(); comp.classList.add("drop"); });
    comp.addEventListener("dragleave", () => comp.classList.remove("drop"));
    comp.addEventListener("drop", (e) => { e.preventDefault(); comp.classList.remove("drop"); if (e.dataTransfer) addFiles(e.dataTransfer.files); });
    ui.files = el("div", "cod-files"); ui.files.hidden = true;
    ui.model = el("select", "cod-model"); ui.model.title = T("Modello di questa sessione");
    ui.model.onchange = () => { if (!st.session) return; const m = sessModels(); m[st.session] = ui.model.value; localStorage.setItem(MODELS, JSON.stringify(m)); };
    ui.voice = el("button", "ic cod-voice"); renderVoice();
    ui.voice.onclick = () => { const on = !voiceOn(); localStorage.setItem(VOICE, on ? "on" : "off"); if (!on && speech) { Iris.tts.stop(); speech = null; } renderVoice(); };
    comp.append(ui.mode, ui.attach, pick, ui.input, ui.model, ui.voice, ui.mic, ui.send, ui.stop);

    if (layout === "window") {
      const col = el("div", "cod-work"); col.append(ui.banner, ui.chat, ui.perm, ui.files, ui.stat, comp);
      const right = el("div", "cod-right");
      const tabs = el("div", "modes cod-tabs");
      const tFiles = el("button", "on", T("File")), tPrev = el("button", null, T("Anteprima"));
      tabs.append(tFiles, tPrev);
      ui.preview = el("div", "cod-preview"); ui.preview.hidden = true;
      const bar = el("div", "cod-prevbar");
      ui.prevUrl = el("input"); ui.prevUrl.placeholder = "http://localhost:5173";
      const go = el("button", "btn sm", T("Apri")); const rl = el("button", "ic"); rl.title = T("Ricarica"); rl.append(icon("redo"));
      ui.prevHint = el("div", "cod-empty", T("Anteprima di un'app web del progetto: quando l'agente avvia il server di sviluppo (es. npm run dev) l'indirizzo compare qui da solo. Pagina bianca = a quell'indirizzo non risponde niente."));
      ui.frame = el("iframe"); ui.frame.setAttribute("sandbox", "allow-scripts allow-forms allow-same-origin allow-popups"); ui.frame.title = T("Anteprima");
      ui.frame.hidden = true;
      const load = () => { const u = ui.prevUrl.value.trim(); if (/^https?:\/\//i.test(u)) { ui.frame.src = u; ui.frame.hidden = false; ui.prevHint.hidden = true; } else showErr(T("L'anteprima apre solo indirizzi http:// o https://")); };
      go.onclick = load; ui.prevUrl.onkeydown = (e) => { if (e.key === "Enter") load(); }; rl.onclick = () => { if (ui.frame.src) ui.frame.src = ui.frame.src; };
      bar.append(ui.prevUrl, go, rl); ui.preview.append(bar, ui.prevHint, ui.frame);
      const show = (prev) => { tFiles.classList.toggle("on", !prev); tPrev.classList.toggle("on", prev); ui.diff.hidden = prev; ui.preview.hidden = !prev; };
      tFiles.onclick = () => show(false); tPrev.onclick = () => show(true);
      right.append(tabs, ui.diff, ui.preview);
      main.append(col, right);
    } else {
      main.append(ui.banner, ui.chat, ui.perm, ui.diff, ui.files, ui.stat, comp);
    }
    root.append(side, main);
    renderMode();
    paint();
  }

  function item(label, sub, active, onclick) {
    const b = el("button", "cod-item" + (active ? " on" : ""), label);
    if (sub) b.append(el("small", null, sub));
    b.onclick = onclick; return b;
  }

  // bottone che chiede conferma: il primo clic lo trasforma in una spunta rossa, il secondo (entro 3 secondi) esegue
  function confirmBtn(btn, iconName, title, action) {
    const reset = () => { btn.classList.remove("sure"); btn.textContent = ""; btn.append(icon(iconName)); btn.title = title; paint(); };
    btn.onclick = (e) => {
      e.stopPropagation();
      if (!btn.classList.contains("sure")) {
        btn.classList.add("sure"); btn.textContent = ""; btn.append(icon("check")); btn.title = T("Clicca di nuovo per confermare"); paint();
        btn._t = setTimeout(reset, 3000);
        return;
      }
      clearTimeout(btn._t); action();
    };
    reset();
    return btn;
  }
  // sessioni fissate in alto: le ricorda l'app (OpenCode non ha il "fissa"), uguali nell'isola e nella finestra
  const PINS = "iris-coding-pins";
  const pins = () => new Set(JSON.parse(localStorage.getItem(PINS) || "[]"));
  function togglePin(s) {
    const p = pins(); p.has(s.id) ? p.delete(s.id) : p.add(s.id);
    localStorage.setItem(PINS, JSON.stringify([...p])); renderSessions();
  }

  // nella riga si modifica solo il nome, al suo posto
  function editTitle(row, s, done) {
    const inp = el("input", "cod-ren"); inp.value = s.title || ""; inp.maxLength = 120;
    row.replaceWith(inp); inp.focus(); inp.select();
    let fin = false;
    const finish = (ok) => { if (fin) return; fin = true; const v = inp.value.trim(); inp.replaceWith(row); if (ok && v && v !== s.title) done(v); };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); };
    inp.onblur = () => finish(true);
  }
  function sessionRow(p, s) {
    const row = el("div", "cod-srow");
    const b = item(s.title || T("Senza titolo"), null, s.id === st.session, () => openSession(s.id, p));
    const pinned = pins().has(s.id);
    if (st.detached.has(s.id)) { const d = icon("popout"); d.className = "cod-det"; d.title = T("Aperta in una finestra"); b.prepend(d); }
    if (pinned) row.classList.add("pinned");
    const pin = el("button", "cod-x pin" + (pinned ? " on" : "")); pin.title = pinned ? T("Togli dalle fissate") : T("Fissa in alto"); pin.append(icon("pin"));
    pin.onclick = (e) => { e.stopPropagation(); togglePin(s); };
    const ren = el("button", "cod-x ren"); ren.title = T("Rinomina"); ren.append(icon("edit"));
    ren.onclick = (e) => { e.stopPropagation(); editTitle(row, s, (v) => renameSession(p, s, v)); };
    const del = confirmBtn(el("button", "cod-x"), "trash", T("Elimina (non si può annullare)"), () => deleteSession(p, s));
    row.append(b, pin, ren, del);
    return row;
  }

  // albero: ogni progetto con sotto le sue sessioni; ogni progetto si espande e si chiude da solo
  function renderProjects() {
    if (!ui.projects) return;
    ui.projects.textContent = "";
    const list = (settings && settings.coding && settings.coding.projects) || [];
    if (!list.length) ui.projects.append(el("div", "cod-empty", T("Ancora nessun progetto.")));
    list.forEach((p) => {
      const open = st.open.has(p.path), cur = !!(st.project && st.project.path === p.path);
      const row = el("div", "cod-proj" + (open ? " open" : ""));
      const b = el("button", "cod-item" + (cur && !st.session ? " on" : ""));
      b.title = p.path;
      const txt = el("span", "cod-pt"); txt.append(el("b", null, p.name), el("small", null, p.path));
      b.append(icon("right"), txt);
      b.onclick = () => toggleProject(p);
      const del = confirmBtn(el("button", "cod-x"), "x", T("Togli dall'elenco (la cartella resta sul disco)"), () => removeProject(p));
      row.append(b, del); ui.projects.append(row);
      if (!open) return;
      const sub = el("div", "cod-sess");
      const list = st.sessBy.get(p.path) || [], f = st.folderBy.get(p.path);
      const pp = pins();
      [...list.filter((s) => pp.has(s.id)), ...list.filter((s) => !pp.has(s.id))].forEach((s) => sub.append(sessionRow(p, s)));
      if (f && !f.ok) sub.append(el("div", "cod-empty", f.error || T("Cartella non trovata")));
      else if (!list.length && f && f.ok) sub.append(el("div", "cod-empty", T("Ancora nessuna sessione.")));
      const ns = el("button", "cod-add", "+ " + T("Nuova sessione")); ns.onclick = () => newSession(p); ns.disabled = !(f && f.ok && st.ready);
      sub.append(ns); ui.projects.append(sub);
    });
    paint();
  }
  /* finestra staccata: in alto "progetto / sessione" (doppio clic o F2 rinomina), al centro la ricerca rapida (Ctrl+K) e i bottoni della finestra */
  function buildWinBar() {
    const bar = el("div", "cwin-bar"); bar.setAttribute("data-tauri-drag-region", "");
    const crumb = el("div", "cwin-crumb");
    ui.wProj = el("span", "cwin-proj"); ui.wProj.title = T("Cambia progetto"); ui.wProj.onclick = () => openPalette(true); ui.wSess = el("b", "cwin-sess");
    ui.wSess.title = T("Doppio clic per rinominare (F2)"); ui.wSess.ondblclick = renameOpen;
    crumb.append(ui.wProj, ui.wSess);
    const mid = el("div", "cwin-fill"); mid.setAttribute("data-tauri-drag-region", "");
    const find = el("button", "cwin-find"); find.title = T("Vai a una sessione (Ctrl+K)");
    find.append(icon("search"), el("span", null, T("Vai a una sessione…")), el("kbd", null, "Ctrl K")); find.onclick = () => openPalette();
    mid.append(find);
    const add = el("button", "ic cwin-b"); add.title = T("Nuova sessione"); add.append(icon("plus")); add.onclick = () => newSession();
    // colonna File/Anteprima: si nasconde e si riapre, e la finestra se lo ricorda
    const side = el("button", "ic cwin-b"); side.title = T("Mostra o nascondi File e Anteprima"); side.append(icon("panel"));
    const SIDE = "iris-coding-side";
    const applySide = () => { const off = localStorage.getItem(SIDE) === "off"; root.classList.toggle("cod-noright", off); side.classList.toggle("on", !off); };
    side.onclick = () => { localStorage.setItem(SIDE, localStorage.getItem(SIDE) === "off" ? "on" : "off"); applySide(); };
    bar.append(icon("code"), crumb, mid, add, side);
    setTimeout(applySide);
    const win = window.__TAURI__ && window.__TAURI__.window.getCurrentWindow();
    [["min", T("Riduci a icona"), () => win.minimize()], ["max", T("Ingrandisci"), () => win.toggleMaximize()], ["x", T("Chiudi (torna nell'isola)"), () => win.close()]].forEach(([i, t, f]) => {
      const b = el("button", "ic cwin-b" + (i === "x" ? " close" : "")); b.title = t; b.append(icon(i)); b.onclick = () => win ? f() : history.back(); bar.append(b);
    });
    root.parentNode.insertBefore(bar, root);
    document.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); openPalette(); }
      else if (e.key === "F2" && !ui.pal) { e.preventDefault(); renameOpen(); }
    });
    if (Iris.paintIcons) Iris.paintIcons(bar);
  }
  function renderWinBar() {
    if (!ui.wProj) return;
    const s = st.sessions.find((x) => x.id === st.session);
    ui.wProj.textContent = st.project ? st.project.name + " /" : "";
    ui.wSess.textContent = s ? s.title || T("Senza titolo") : T("Nessuna sessione");
  }
  function renameOpen() {
    const s = st.sessions.find((x) => x.id === st.session);
    if (s && st.project && ui.wSess) { const p = st.project; editTitle(ui.wSess, s, (v) => renameSession(p, s, v)); }
  }

  /* ricerca rapida: sessioni di tutti i progetti, progetti e azioni; frecce + Invio, Esc chiude */
  function openPalette(projFirst) {
    if (ui.pal) return ui.pal.input.focus();
    const projects = (settings && settings.coding.projects) || [];
    const ov = el("div", "cpal-ov"), box = el("div", "cpal"), head = el("div", "cpal-in");
    const input = el("input"); input.placeholder = T("Cerca una sessione o un progetto…"); input.spellcheck = false;
    head.append(icon("search"), input);
    const list = el("div", "cpal-list"); box.append(head, list); ov.append(box); document.body.append(ov);
    if (Iris.paintIcons) Iris.paintIcons(head);
    let items = [], sel = 0;
    const close = () => { ov.remove(); ui.pal = null; };
    const has = (t, q) => (t || "").toLowerCase().includes(q);
    function render() {
      const q = input.value.trim().toLowerCase(), pp = pins(), cur = st.project && st.project.path;
      items = []; list.textContent = "";
      const sess = [];
      projects.forEach((p) => (st.sessBy.get(p.path) || []).forEach((x) => { if (!q || has(x.title, q) || has(p.name, q)) sess.push({ p, x }); }));
      // prima i fissati, poi il progetto aperto, poi gli altri
      const rank = (o) => (pp.has(o.x.id) ? 0 : 2) + (o.p.path === cur ? 0 : 1);
      sess.sort((a, b) => rank(a) - rank(b));
      const group = (t) => list.append(el("div", "cpal-g", t));
      const row = (label, meta, run) => {
        const r = el("div", "cpal-r"); r.append(el("span", "cpal-t", label)); if (meta) r.append(el("span", "cpal-m", meta));
        const i = items.length; items.push({ r, run }); r.onmousemove = () => { if (sel !== i) { sel = i; mark(); } }; r.onclick = () => { close(); run(); };
        list.append(r);
      };
      const showSess = () => { if (sess.length) group(T("Sessioni")); sess.slice(0, 40).forEach(({ p, x }) => row((pp.has(x.id) ? "📌 " : "") + (x.title || T("Senza titolo")), p.name, () => (p.path === cur ? openSession(x.id) : openProject(p, x.id)))); };
      // progetti: tutti se aperta dal nome del progetto o a ricerca vuota, sennò quelli che corrispondono
      const prj = projects.filter((p) => !q || has(p.name, q) || has(p.path, q));
      const showPrj = () => { if (prj.length) group(T("Progetti")); prj.forEach((p) => row(p.name, p.path === cur ? T("aperto") : p.path, () => (p.path === cur ? null : openProject(p)))); };
      if (projFirst) { showPrj(); showSess(); } else { showSess(); showPrj(); }
      if (st.project) {
        group(T("Azioni"));
        const raw = input.value.trim(), p = st.project;
        row(raw ? T("+ Nuova sessione «{t}» in {p}", { t: raw, p: p.name }) : T("+ Nuova sessione in {p}", { p: p.name }), null, async () => {
          await newSession(); const s = st.sessions.find((x) => x.id === st.session); if (raw && s) renameSession(p, s, raw);
        });
        if (st.session) row(T("Rinomina la sessione aperta"), "F2", renameOpen);
      }
      if (!items.length) list.append(el("div", "cpal-none", T("Nessun risultato")));
      sel = Math.min(sel, Math.max(items.length - 1, 0)); mark();
    }
    function mark() { items.forEach((o, i) => o.r.classList.toggle("on", i === sel)); const o = items[sel]; if (o) o.r.scrollIntoView({ block: "nearest" }); }
    input.oninput = () => { sel = 0; render(); };
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (items.length) { sel = (sel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length; mark(); } }
      else if (e.key === "Enter") { e.preventDefault(); const o = items[sel]; if (o) { close(); o.run(); } }
      else if (e.key === "Escape") close();
    };
    ov.onmousedown = (e) => { if (e.target === ov) close(); };
    ui.pal = { input };
    render(); input.focus();
    // sessioni dei progetti non ancora caricati: arrivano in sottofondo e la lista si aggiorna
    const missing = projects.filter((p) => !st.sessBy.has(p.path));
    if (missing.length && st.ready) Promise.allSettled(missing.map(loadSessions)).then(() => { if (ui.pal) render(); });
  }
  function renderSessions() { renderProjects(); renderWinBar(); }

  /* modello per sessione: ogni sessione ricorda l'ultimo scelto (lo ricorda l'app), le nuove partono dal predefinito */
  const MODELS = "iris-coding-models";
  const sessModels = () => JSON.parse(localStorage.getItem(MODELS) || "{}");
  function renderModels() {
    if (!ui.model || !settings) return;
    const c = settings.coding || {}, extra = (c.models || []).filter((m) => m.id && m.model);
    ui.model.textContent = "";
    const add = (v, t) => { const o = el("option", null, t); o.value = v; ui.model.append(o); };
    add("iris", c.model || "brain");
    extra.forEach((m) => add(m.id, m.name || m.model));
    ui.model.hidden = !extra.length;
    const want = (st.session && sessModels()[st.session]) || c.defaultModel || "iris";
    ui.model.value = [...ui.model.options].some((o) => o.value === want) ? want : "iris";
  }
  function renderMode() {
    const all = st.allowAll;
    ui.mode.classList.toggle("all", all); ui.mode.textContent = ""; ui.mode.append(icon(all ? "bolt" : "shield"));
    ui.mode.title = all
      ? T("Consenti tutto: esegue i comandi senza chiederti, solo in questa sessione. Clic per tornare a Chiedi prima.")
      : T("Chiedi prima: i comandi nel terminale aspettano il tuo OK. Clic per Consenti tutto (solo questa sessione).");
    paint();
  }

  function renderBanner() {
    const b = ui.banner; b.textContent = ""; b.className = "cod-banner";
    let msg = null, btn = null;
    if (st.installing) {
      msg = st.installing.msg || T("Scarico OpenCode…");
      const bar = el("div", "bar-p"); const fill = el("div"); fill.style.width = Math.round((st.installing.frac || 0) * 100) + "%"; bar.append(fill);
      b.append(el("span", null, msg), bar); b.hidden = false; return;
    }
    if (st.error) {
      msg = st.error.msg; b.classList.add("warn");
      if (st.error.kind === "install") { btn = el("button", "btn sm ok", T("Installa")); btn.onclick = install; }
      if (st.error.kind === "retry") { btn = el("button", "btn sm", T("Riprova")); btn.onclick = () => { st.error = null; reload(); }; }
      if (st.error.kind === "info") { btn = el("button", "btn sm", T("Chiudi")); btn.onclick = () => { st.error = null; renderBanner(); }; }
    } else if (st.folder && !st.folder.ok) {
      msg = st.folder.error; b.classList.add("warn");
      btn = el("button", "btn sm", T("Riprova")); btn.onclick = () => openProject(st.project);
    } else if (st.folder && st.folder.network) {
      msg = T("Cartella di rete: funziona, ma è più lenta (npm install, letture di molti file).");
    }
    b.hidden = !msg;
    if (msg) { b.append(el("span", null, msg)); if (btn) b.append(btn); }
  }

  function renderChat() {
    const c = ui.chat; const atEnd = c.scrollHeight - c.scrollTop - c.clientHeight < 40;
    c.textContent = "";
    if (!st.project) { c.append(el("div", "cod-empty", T("Aggiungi la cartella di un progetto per iniziare."))); return; }
    st.order.forEach((id) => {
      const m = st.msgs.get(id);
      m.parts.forEach((p) => {
        if (ui.prevUrl && !ui.prevUrl.value && p.text) { const u = /https?:\/\/(localhost|127\.0\.0\.1):\d+[^\s)'"]*/.exec(p.text); if (u) ui.prevUrl.value = u[0]; }
        if (p.type === "text" && p.text && !p.synthetic) c.append(el("div", "msg " + (m.role === "user" ? "user" : "assistant"), p.text));
        if (p.type === "file") { const f = el("div", "act done", p.filename || p.mime || T("allegato")); f.prepend(icon("clip")); c.append(f); }
        if (p.type === "tool") {
          const s = p.state || {};
          const what = s.title || (s.input && (s.input.command || s.input.filePath || s.input.path)) || "";
          const line = el("div", "act" + (s.status === "error" ? " err" : s.status === "completed" ? " done" : ""), `${p.tool}${what ? " · " + what : ""}`);
          line.prepend(icon("tool")); c.append(line);
        }
      });
    });
    paint();
    if (atEnd) c.scrollTop = c.scrollHeight;
  }

  function renderPermission() {
    const p = st.permission, box = ui.perm; box.textContent = ""; box.classList.toggle("show", !!p);
    if (!p) return;
    const h = el("div", "card-h"); h.append(icon("alert"), el("b", null, T("Vuole il tuo permesso")));
    const cmd = el("code", null, (p.patterns && p.patterns.length ? p.patterns.join("\n") : p.permission) || "");
    const row = el("div", "row2");
    const once = el("button", "btn ok", T("Consenti una volta")); once.onclick = () => answer("once");
    const deny = el("button", "btn", T("Nega")); deny.onclick = () => answer("reject");
    row.append(once, deny);
    box.append(h, el("div", "ap-desc", p.permission || ""), cmd, row);
    paint();
  }

  function renderDiff() {
    const d = ui.diff; d.textContent = "";
    if (!st.diff.length) { if (layout === "window") d.append(el("div", "cod-empty", T("Nessun file modificato in questa sessione."))); return; }
    d.append(el("div", "cod-lbl", T("File modificati · {n}", { n: st.diff.length })));
    st.diff.forEach((f) => {
      const det = el("details", "cod-file"); if (layout === "window" && st.diff.length <= 3) det.open = true;
      const sum = el("summary");
      sum.append(el("span", "cod-path", f.path), el("span", "add", "+" + f.additions), el("span", "del", "−" + f.deletions));
      det.append(sum);
      const pre = el("pre", "cod-patch");
      (f.patch || "").split("\n").forEach((l) => {
        if (/^(diff |index |--- |\+\+\+ )/.test(l)) return;
        pre.append(el("div", l.startsWith("+") ? "a" : l.startsWith("-") ? "r" : l.startsWith("@@") ? "h" : "", l));
      });
      det.append(pre); d.append(det);
    });
  }

  Iris.coding = {
    mount,
    reload,
    onAttention: (cb) => { attentionCb = cb; },
    onActivity: (cb) => { activityCb = cb; },
    answer: (reply) => answer(reply === "once" ? "once" : "reject"), // risposta dalla tacca: "once" oppure nega
    setProject: (path) => { const p = ((settings && settings.coding.projects) || []).find((x) => x.path === path); if (p) openProject(p); },
    current: () => (st.project ? st.project.path : null),
    session: () => st.session,
    // testo dalla parola di attivazione: nel campo, e parte subito se in Impostazioni c'è "Invia subito"
    prompt: (text, go) => { if (!ui.input) return; ui.input.value = text; if (go) send(); else ui.input.focus(); },
    busy: false,
  };
})();
