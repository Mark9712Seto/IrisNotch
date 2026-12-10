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

  let root = null, layout = "compact", settings = null, attentionCb = () => {};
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
  };
  const ui = {};

  /* ---------- avvio ---------- */

  let opts0 = {};
  async function mount(r, opts) {
    opts0 = opts || {};
    root = r; layout = (opts && opts.layout) || "compact";
    root.classList.add("cod", "cod-" + layout);
    build();
    B().onCodingEvent(onEvent);
    B().onOpencodeInstall((p) => {
      if (!p.done) { st.installing = p; renderBanner(); return; }
      st.installing = null; // fine scaricamento, anche se l'ha avviato un'altra vista (Impostazioni)
      if (p.error) { st.error = { kind: "install", msg: String(p.error) }; renderBanner(); } else reload();
    });
    if (B().onCodingOpenProject) B().onCodingOpenProject((path) => Iris.coding.setProject(path));
    await reload();
  }

  async function reload() {
    settings = await B().getSettings();
    const c = settings.coding || {};
    renderProjects();
    if (!c.enabled) return;
    const status = await B().codingStatus();
    if (!status.installed) { st.error = { kind: "install", msg: T("Per usare il Coding serve OpenCode (circa 80 MB).") }; renderBanner(); return; }
    try { await B().codingStart(); st.ready = true; st.error = null; }
    catch (e) { st.error = { kind: "retry", msg: T("OpenCode non è partito: {e}", { e }) }; }
    renderBanner();
    const wanted = opts0.project && (c.projects || []).find((x) => x.path === opts0.project);
    const first = st.project || wanted || (c.projects || [])[0];
    if (st.ready && first) await openProject(first);
  }

  async function install() {
    st.installing = { msg: T("Scarico OpenCode…"), frac: 0 }; renderBanner();
    await B().codingInstall().catch(() => {}); // barra, errore e ripartenza li gestisce l'evento "done"
  }

  /* ---------- progetti e sessioni ---------- */

  async function openProject(p) {
    st.project = p; st.session = null; st.sessions = []; clearChat(); renderProjects(); document.dispatchEvent(new Event("iris-coding-project"));
    st.folder = await B().codingCheckFolder(p.path);
    renderBanner();
    if (!st.folder.ok || !st.ready) return;
    try {
      await B().codingFollow(p.path);
      st.sessions = await B().codingSessions(p.path);
      renderSessions();
      if (st.sessions[0]) await openSession(st.sessions[0].id);
    } catch (e) { st.error = { kind: "retry", msg: String(e) }; renderBanner(); }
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
    if (st.project && st.project.path === p.path) { st.project = null; st.session = null; st.sessions = []; st.folder = null; clearChat(); renderBanner(); }
    renderProjects();
  }

  async function openSession(id) {
    st.session = id; st.allowAll = false; clearChat(); renderSessions(); renderMode();
    const list = await B().codingMessages(st.project.path, id);
    (list || []).forEach((m) => { addMsg(m.info); (m.parts || []).forEach(setPart); });
    renderChat();
    await refreshDiff();
  }

  async function newSession() {
    if (!st.project) return;
    const s = await B().codingCreate(st.project.path, T("Nuova sessione"));
    st.sessions.unshift(s); await openSession(s.id);
  }

  /* ---------- eventi ---------- */

  function onEvent({ dir, event: ev }) {
    const sid = sessionOf(ev);
    if (ev.type === "iris.disconnected") { st.error = { kind: "retry", msg: T("Connessione con OpenCode persa") }; renderBanner(); return; }
    if (!st.project || dir !== st.project.path) {
      if (ev.type === "permission.asked") attentionCb(true); // un altro progetto aspetta te
      return;
    }
    if (sid !== st.session) return;
    const p = ev.properties || {};
    switch (ev.type) {
      case "message.updated": addMsg(p.info); renderChat(); break;
      case "message.part.updated": setPart(p.part); renderChat(); break;
      case "message.part.delta": appendDelta(p); renderChat(); break;
      case "permission.asked":
        if (st.allowAll) { B().codingReply(dir, p.id, "once").catch(showErr); break; }
        st.permission = p; renderPermission(); attentionCb(true); break;
      case "permission.replied":
        if (st.permission && st.permission.id === (p.requestID || p.permissionID || p.id)) { st.permission = null; renderPermission(); attentionCb(false); }
        break;
      case "session.status": setBusy(!!(p.status && p.status.type === "busy")); break;
      case "session.idle": setBusy(false); refreshDiff(); break;
      case "session.diff": st.diff = p.diff || st.diff; renderDiff(); break;
      case "session.error": showErr((p.error && (p.error.data && p.error.data.message || p.error.name)) || T("Errore")); setBusy(false); break;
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

  function setBusy(b) { st.busy = b; ui.send.hidden = b; ui.stop.hidden = !b; Iris.coding.busy = b; }
  function showErr(e) { st.error = { kind: "info", msg: String(e) }; renderBanner(); }

  /* ---------- azioni ---------- */

  async function send() {
    const text = ui.input.value.trim();
    if (!text || !st.project) return;
    if (!st.session) await newSession();
    ui.input.value = "";
    setBusy(true);
    try { await B().codingSend(st.project.path, st.session, text); }
    catch (e) { setBusy(false); showErr(e); }
  }

  async function answer(reply) {
    const p = st.permission; if (!p) return;
    st.permission = null; renderPermission(); attentionCb(false);
    await B().codingReply(st.project.path, p.id, reply).catch(showErr);
  }

  let recording = false;
  async function mic(down) {
    if (down && !recording) { recording = true; ui.mic.classList.add("on"); B().startRecording().catch((e) => { recording = false; ui.mic.classList.remove("on"); showErr(e); }); }
    if (!down && recording) {
      recording = false; ui.mic.classList.remove("on");
      try { const r = await B().stopRecording(); if (r && r.text) ui.input.value = (ui.input.value ? ui.input.value + " " : "") + r.text.trim(); ui.input.focus(); }
      catch (e) { showErr(e); }
    }
  }

  /* ---------- disegno ---------- */

  function build() {
    root.textContent = "";
    const side = el("div", "cod-side");
    side.append(el("div", "cod-lbl", T("Progetti")));
    ui.projects = el("div", "cod-list"); side.append(ui.projects);
    const add = el("button", "cod-add", "+ " + T("Nuovo progetto"));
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
    side.append(add, ui.addRow);

    const main = el("div", "cod-main");
    ui.banner = el("div", "cod-banner"); ui.banner.hidden = true;
    ui.chat = el("div", "chat cod-chat");
    ui.perm = el("div", "card approval cod-perm");
    ui.diff = el("div", "cod-diff");
    const comp = el("div", "composer cod-comp");
    // permessi della sessione: icona (scudo = chiedi prima, fulmine = consenti tutto), spiegazione al passaggio del mouse
    ui.mode = el("button", "ic cod-mode");
    ui.mode.onclick = () => { st.allowAll = !st.allowAll; renderMode(); if (st.allowAll && st.permission) answer("once"); };
    ui.input = el("textarea"); ui.input.rows = 1; ui.input.placeholder = T("Scrivi cosa deve fare nel progetto…");
    ui.input.onkeydown = (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(); } };
    ui.mic = el("button", "ic mic"); ui.mic.title = T("Premi e parla"); ui.mic.append(icon("mic"));
    ui.mic.onpointerdown = () => mic(true); ui.mic.onpointerup = () => mic(false); ui.mic.onpointerleave = () => mic(false);
    ui.send = el("button", "ic send"); ui.send.title = T("Invia"); ui.send.append(icon("send")); ui.send.onclick = send;
    ui.stop = el("button", "ic send"); ui.stop.title = T("Ferma"); ui.stop.append(icon("stop")); ui.stop.hidden = true;
    ui.stop.onclick = () => B().codingAbort(st.project.path, st.session).catch(showErr);
    comp.append(ui.mode, ui.input, ui.mic, ui.send, ui.stop);

    if (layout === "window") {
      const col = el("div", "cod-work"); col.append(ui.banner, ui.chat, ui.perm, comp);
      const right = el("div", "cod-right");
      const tabs = el("div", "modes cod-tabs");
      const tFiles = el("button", "on", T("File")), tPrev = el("button", null, T("Anteprima"));
      tabs.append(tFiles, tPrev);
      ui.preview = el("div", "cod-preview"); ui.preview.hidden = true;
      const bar = el("div", "cod-prevbar");
      ui.prevUrl = el("input"); ui.prevUrl.placeholder = "http://localhost:5173";
      const go = el("button", "btn sm", T("Apri")); const rl = el("button", "ic"); rl.title = T("Ricarica"); rl.append(icon("redo"));
      ui.frame = el("iframe"); ui.frame.setAttribute("sandbox", "allow-scripts allow-forms allow-same-origin allow-popups"); ui.frame.title = T("Anteprima");
      const load = () => { const u = ui.prevUrl.value.trim(); if (/^https?:\/\//i.test(u)) ui.frame.src = u; else showErr(T("L'anteprima apre solo indirizzi http:// o https://")); };
      go.onclick = load; ui.prevUrl.onkeydown = (e) => { if (e.key === "Enter") load(); }; rl.onclick = () => { if (ui.frame.src) ui.frame.src = ui.frame.src; };
      bar.append(ui.prevUrl, go, rl); ui.preview.append(bar, ui.frame);
      const show = (prev) => { tFiles.classList.toggle("on", !prev); tPrev.classList.toggle("on", prev); ui.diff.hidden = prev; ui.preview.hidden = !prev; };
      tFiles.onclick = () => show(false); tPrev.onclick = () => show(true);
      right.append(tabs, ui.diff, ui.preview);
      main.append(col, right);
    } else {
      main.append(ui.banner, ui.chat, ui.perm, ui.diff, comp);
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

  // albero: ogni progetto con sotto le sue sessioni (solo quello aperto è espanso)
  function renderProjects() {
    if (!ui.projects) return;
    ui.projects.textContent = "";
    const list = (settings && settings.coding && settings.coding.projects) || [];
    if (!list.length) ui.projects.append(el("div", "cod-empty", T("Ancora nessun progetto.")));
    list.forEach((p) => {
      const open = !!(st.project && st.project.path === p.path);
      const row = el("div", "cod-proj" + (open ? " open" : ""));
      const b = el("button", "cod-item" + (open && !st.session ? " on" : ""));
      b.title = p.path;
      const txt = el("span", "cod-pt"); txt.append(el("b", null, p.name), el("small", null, p.path));
      b.append(icon("right"), txt);
      b.onclick = () => (open ? null : openProject(p));
      const del = el("button", "cod-x"); del.title = T("Togli dall'elenco (la cartella resta sul disco)"); del.append(icon("x"));
      del.onclick = (e) => { e.stopPropagation(); removeProject(p); };
      row.append(b, del); ui.projects.append(row);
      if (!open) return;
      const sub = el("div", "cod-sess");
      st.sessions.forEach((s) => sub.append(item(s.title || T("Senza titolo"), null, s.id === st.session, () => openSession(s.id))));
      if (!st.sessions.length && st.folder && st.folder.ok) sub.append(el("div", "cod-empty", T("Ancora nessuna sessione.")));
      const ns = el("button", "cod-add", "+ " + T("Nuova sessione")); ns.onclick = newSession; ns.disabled = !(st.folder && st.folder.ok && st.ready);
      sub.append(ns); ui.projects.append(sub);
    });
    paint();
  }
  const renderSessions = renderProjects;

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
    setProject: (path) => { const p = ((settings && settings.coding.projects) || []).find((x) => x.path === path); if (p) openProject(p); },
    current: () => (st.project ? st.project.path : null),
    busy: false,
  };
})();
