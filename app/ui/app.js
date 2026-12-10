/* Isola di Iris: interfaccia.
   Stati degli occhi guidati dagli eventi veri di Hermes (/v1/runs/{id}/events). */
(function () {
  const Iris = window.Iris;
  const B = Iris.backend;
  const $ = (id) => document.getElementById(id);
  const T = Iris.i18n.T;
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

  const paintIcons = Iris.paintIcons, icon = Iris.icon;
  paintIcons(document);
  /* Menu a tendina delle impostazioni con la stessa freccina di "Altre sessioni": a destra da chiusi, verso il basso aperti */
  document.querySelectorAll("#settings select").forEach((s) => {
    const w = document.createElement("span"); w.className = "sel";
    s.parentNode.insertBefore(w, s); w.appendChild(s); w.insertAdjacentHTML("beforeend", icon("right"));
    w.lastChild.classList.add("chev");
    s.addEventListener("mousedown", () => w.classList.toggle("open"));
    s.addEventListener("keydown", (e) => { if (e.key === " " || e.key === "Enter" || (e.altKey && e.key === "ArrowDown")) w.classList.add("open"); if (e.key === "Escape" || e.key === "Tab") w.classList.remove("open"); });
    ["change", "blur"].forEach((ev) => s.addEventListener(ev, () => w.classList.remove("open")));
  });

  /* ---------- stato ---------- */
  const isl = $("island");
  const eyes = Iris.createEyes($("eyes"), { island: true, autoEggs: false }); // gli easter egg a sorpresa li decide il timer più sotto
  // ogni stato ha più versioni (ascolta, pensa, parla…): a ogni volta ne esce una a caso
  Object.keys(Iris.VARIANTS).forEach((st) => eyes.setVariant(st, "random"));
  let settings = null;
  let session = null;           // {id,title}
  let run = null;               // {id, el, text, tool}
  let pinned = false, expanded = false, reachable = true;
  let voiceMode = null;         // null | "rec" | "busy" | "preview"
  let voiceFromPtt = false;
  let voiceCompact = false;     // premi e parla a isola chiusa: tutto nella tacca, senza aprire la chat
  let mini = null;              // tacca allungata: { kind: "preview" | "reply", auto }
  let compactRun = false, miniText = "", lastSent = "";
  let doneTimer = null;

  const LABEL = {
    idle: "", listening: "Ti ascolto…", transcribing: "Trascrivo…", thinking: "Sto pensando…", tool: "Uso uno strumento…",
    replying: "Rispondo…", approval: "Mi serve il via libera", done: "Fatto", error: "Qualcosa è andato storto", sleep: "Hermes non raggiungibile",
  };
  const TOOL_NAMES = {
    terminal: "terminale", file: "file", read_file: "leggo un file", write_file: "scrivo un file", web: "web", web_search: "cerco sul web", browser: "browser",
    memory: "memoria", homeassistant: "casa", mail_search: "posta", email: "posta", calendar: "calendario", todo: "attività", code_execution: "eseguo codice",
    vision: "guardo un'immagine", delegation: "chiedo a un aiutante", session_search: "cerco nelle conversazioni", skills: "abilità", cronjob: "lavori programmati",
    actual_budget: "budget",
  };
  const toolName = (t) => T(TOOL_NAMES[t] || TOOL_NAMES[String(t).split(/[._]/)[0]] || String(t));

  // modalità debug: nel log tutte le azioni (gli errori ci vanno sempre)
  // titolo della conversazione: se non ci sta, intero passandoci sopra col mouse
  const setTitle = (t) => { $("sessTitle").textContent = t; $("sessBtn").title = t; };
  const dlog = (msg) => { if (settings && settings.debug && B.log) B.log("debug", msg); };
  function setState(s, text) {
    // finché una risposta (Chat o Coding) è in corso gli occhi non tornano a riposo: chiudere la voce o un via libera non li resetta
    if (s === "idle" && (run || (Iris.coding && Iris.coding.busy))) s = run && run.tool ? "tool" : "thinking";
    if (isl.dataset.state !== s) dlog(`stato: ${s}${text ? " (" + text + ")" : ""}`);
    eyes.setState(s);
    isl.dataset.state = s;
    document.documentElement.style.setProperty("--accent", Iris.EYE_COLOR[s] || Iris.EYE_COLOR.idle);
    const label = text != null ? text : T(LABEL[s] || "");
    $("status").textContent = label;
    isl.classList.toggle("active", !!label && !mini);
    isl.classList.toggle("attn", s === "approval");
    if (!expanded && !drag) place(true);
  }

  /* ---------- finestra: posizione, apertura, trascinamento ----------
     L'isola vive su uno schermo: le sue misure sono in pixel logici relativi a quello schermo (scr).
     La finestra di Windows la contiene con un margine trasparente per l'ombra; il programma la sposta in pixel fisici.
     In cima allo schermo è una tacca; tirata giù si stacca e diventa una bolla, riportata in cima torna tacca.
     Nel browser la pagina fa da schermo. */
  const EXP_CHAT = { w: 460, h: 580 }, EXP_CODING = { w: 900, h: 560 };
  let EXP = EXP_CHAT;
  const MARGIN = { top: { l: 24, r: 24, t: 0, b: 34 }, bubble: { l: 24, r: 24, t: 24, b: 34 } };
  const SNAP = 24; // sotto questa distanza dal bordo alto la bolla torna tacca
  const cl = (v, a, b) => Math.max(a, Math.min(b, v));
  /* Dimensione (impostazioni → Generale): uno zoom di tutta l'app. La pagina si ingrandisce con CSS zoom e, per la
     geometria, lo schermo "si restringe" dello stesso fattore: tutte le misure qui restano in px dell'app, e solo
     scale (px fisici per px dell'app) cresce. zs() applica lo zoom a uno schermo letto dal programma. */
  const zoom = () => (settings && settings.island && settings.island.zoom) || 1;
  function zs(sc) {
    if (!sc || sc.name === undefined) return sc;
    const z = zoom(), r = sc.raw || sc;
    return Object.assign({}, r, { raw: r, scale: r.scale * z, w: r.w / z, h: r.h / z, wx: r.wx / z, wy: r.wy / z, ww: r.ww / z, wh: r.wh / z });
  }
  function applyZoom() { document.documentElement.style.zoom = String(zoom()); }
  const pageScreen = () => { const z = zoom(); return { name: "", px: 0, py: 0, scale: z, w: innerWidth / z, h: innerHeight / z, wx: 0, wy: 0, ww: innerWidth / z, wh: innerHeight / z }; };
  let scr = pageScreen();
  let cur = null, win = { x: 0, y: 0, w: 0, h: 0 }, drag = null;
  const I = () => settings.island;
  const bubble = () => I().mode === "bubble";
  async function readScreen() { if (!Iris.isTauri) return; try { scr = zs(await B.screenInfo(I().screen || null)); } catch (e) {} }

  // area delle animazioni 122×26 px; intorno il bordo nero (impostazioni → Isola), uguale da tacca e da bolla
  const AW = 122, AH = 26;
  const border = () => (settings && settings.island.border != null ? settings.island.border : 6);
  let measureCtx = null;
  function statusWidth() {
    const el = $("status"); if (!el.textContent) return 0;
    measureCtx = measureCtx || document.createElement("canvas").getContext("2d");
    const cs = getComputedStyle(el); measureCtx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
    return Math.ceil(measureCtx.measureText(el.textContent).width);
  }
  // tacca allungata della voce compatta: larga quanto un'anteprima, alta quanto serve al contenuto
  function miniSize() {
    const b = border(), h0 = AH + 2 * b;
    return { w: cl(440, AW + 2 * b, scr.w - 16), h: h0 + (mini.kind === "reply" ? 132 : mini.kind === "approval" ? 160 : mini.auto ? 86 : 98) };
  }
  function collapsedRect() {
    if (mini) {
      const m = miniSize(), cx = I().x != null ? I().x : scr.w / 2;
      if (bubble()) { const cy = I().y != null ? I().y : scr.wy + scr.wh - 60; return { x: cl(cx - m.w / 2, 8, scr.w - m.w - 8), y: cl(cy - 20, 0, scr.wy + scr.wh - m.h - 8), w: m.w, h: m.h }; }
      return { x: cl(cx - m.w / 2, 0, scr.w - m.w), y: 0, w: m.w, h: m.h };
    }
    const b = border(), h = AH + 2 * b;
    // con una scritta ("Sto pensando…") la tacca si allarga quanto basta, la scritta parte subito dopo gli occhi
    const P = b + 16; // con la scritta: margine prima degli occhi e dopo la scritta (un po' di respiro)
    const w = isl.classList.contains("active") ? cl(2 * P + 62 + statusWidth() + 4, AW + 2 * b, 420) : AW + 2 * b;
    const cx = I().x != null ? I().x : scr.w / 2;
    if (bubble()) {
      const cy = I().y != null ? I().y : scr.wy + scr.wh - 60;
      return { x: cl(cx - w / 2, 8, scr.w - w - 8), y: cl(cy - h / 2, 0, scr.wy + scr.wh - h - 8), w, h };
    }
    return { x: cl(cx - w / 2, 0, scr.w - w), y: 0, w, h };
  }
  function expandedRect(E = EXP) {
    const c = collapsedRect(), w = Math.min(E.w, scr.w), h = Math.min(E.h, scr.wh - 16);
    if (bubble()) {
      // occhi al centro (barra A): si apre dal centro della bolla verso destra e sinistra, in giù o in su dove c'è più spazio
      const up = c.y + c.h / 2 < scr.wy + scr.wh / 2;
      return { x: cl(c.x + c.w / 2 - w / 2, scr.wx + 8, scr.wx + scr.ww - w - 8), y: cl(up ? c.y : c.y + c.h - h, scr.wy + 8, scr.wy + scr.wh - h - 8), w, h };
    }
    return { x: cl(c.x + c.w / 2 - w / 2, 0, scr.w - w), y: 0, w, h };
  }
  /* La finestra parte sempre dall'angolo in alto a sinistra dello schermo e arriva fin dove serve (isola più il margine
     per l'ombra): così cambia solo larghezza e altezza, mai l'angolo di partenza. Cambiando grandezza Windows mostra per
     un istante l'ultimo fotogramma: con l'angolo fermo resta esattamente dov'era, quindi niente "fantasma" e niente
     bisogno di nascondere l'isola. La parte vuota lascia passare i clic (hitTest). */
  function winFor(r) { const m = MARGIN[bubble() ? "bubble" : "top"]; return { x: 0, y: 0, w: Math.min(scr.w, r.x + r.w + m.r), h: Math.min(scr.h - 1, r.y + r.h + m.b) }; }
  /* Mai grande esattamente quanto lo schermo: una finestra senza bordi della stessa misura del monitor Windows la tratta
     come un'app a schermo intero e cambia modo di disegnarla mentre il contenuto si muove (lampi durante il trascinamento). */
  const fullScreenWin = () => ({ x: 0, y: 0, w: scr.w, h: scr.h - 1 });
  function union(a, b) { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; }
  function setIsland(r, anim) {
    isl.classList.toggle("noanim", !anim);
    Object.assign(isl.style, { left: r.x - win.x + "px", top: r.y - win.y + "px", width: r.w + "px", height: r.h + "px" });
    if (!anim) void isl.offsetWidth;
  }
  let winKey = "";
  async function setWin(w) {
    win = w;
    if (!Iris.isTauri) return;
    const k = Math.round(scr.px + w.x * scr.scale), t = Math.round(scr.py + w.y * scr.scale), pw = Math.round(w.w * scr.scale), ph = Math.round(w.h * scr.scale);
    const key = [k, t, pw, ph].join(); if (key === winKey) return;
    winKey = key; await B.setWindowRect(k, t, pw, ph);
  }
  // curve: la tacca ha gli angoli in alto dritti e sotto arrotondati, la bolla tutti arrotondati;
  // l'area degli occhi segue la stessa curva, rientrata del bordo
  function shape() {
    const b = border(), h = AH + 2 * b, R = bubble() ? h / 2 : Math.round(h * 0.55), ri = Math.max(0, R - b), e = $("eyes").style;
    isl.style.borderRadius = expanded ? (bubble() ? "26px" : "0 0 26px 26px") : bubble() ? `${R}px` : `0 0 ${R}px ${R}px`;
    if (expanded) { e.left = `calc(50% - ${AW / 2}px)`; e.top = "13px"; e.borderRadius = "13px"; } // barra A: occhi al centro, nella tacca restano fermi sullo schermo
    // chiusa gli occhi sono già al centro: stessa formula che da aperta, così aprendo e chiudendo non scivolano di lato
    // (una transizione da "6px" a "50% - 61px" passa per valori sbagliati mentre la larghezza cambia)
    else { e.left = `calc(50% - ${AW / 2}px)`; e.top = b + "px"; e.borderRadius = bubble() ? `${ri}px` : `0 0 ${ri}px ${ri}px`; }
    // con la scritta ("Sto pensando…") gli occhi scivolano a sinistra: l'occhio sinistro parte a P dal bordo
    // (dentro l'area è a 46 px), la scritta subito dopo i puntini, e a destra resta lo stesso P
    const P = b + 16;
    if (!expanded && isl.classList.contains("active")) e.left = P - 46 + "px";
    if (!expanded && mini) { isl.style.borderRadius = bubble() ? "24px" : "0 0 24px 24px"; }
    $("bar").style.height = h + "px"; isl.style.setProperty("--barh", h + "px");
    $("status").style.left = P + 62 + "px"; // spazio tra gli occhi (e i puntini) e la scritta $("status").style.right = "0"; $("status").style.lineHeight = h + "px";
  }
  /* La finestra di Windows resta grande quanto l'isola aperta e non si ridimensiona aprendo e chiudendo
     (ridimensionarla a fine animazione faceva sfarfallare gli occhi). La parte fuori dall'isola lascia
     passare i clic alle finestre sotto: lo decide hitTest() guardando dov'è il mouse. Si sposta solo trascinando. */
  async function place(anim) {
    if (!settings) return;
    isl.classList.toggle("bubble", bubble());
    shape();
    const t = expanded ? expandedRect() : collapsedRect();
    cur = t;
    if (!Iris.isTauri) { win = { x: 0, y: 0 }; setIsland(t, anim); return; }
    // la finestra copre già anche l'isola Coding: passando Chat ↔ Coding non si ridimensiona e l'isola si anima
    let all = union(collapsedRect(), expandedRect(EXP_CHAT));
    if (settings.coding && settings.coding.enabled) all = union(all, expandedRect(EXP_CODING));
    const w = winFor(all);
    const moved = w.x !== win.x || w.y !== win.y || w.w !== win.w || w.h !== win.h;
    if (moved) { await setWin(w); setIsland(t, false); } else setIsland(t, anim);
  }
  addEventListener("resize", () => { if (!Iris.isTauri) { scr = pageScreen(); place(false); } });

  // con le risposte a voce attive la voce locale si carica in anticipo (all'avvio, aprendo l'isola, accendendo l'altoparlante)
  let lastWarm = 0;
  function warmVoice(force) {
    if (!settings || !settings.tts.auto || settings.tts.engine !== "local" || !B.localWarm) return;
    if (!force && Date.now() - lastWarm < 60000) return;
    lastWarm = Date.now(); B.localWarm().catch(() => {});
  }
  function expand() {
    if (expanded) return;
    warmVoice();
    stopCountdown(); expanded = true;
    isl.classList.add("expanded"); isl.classList.remove("collapsed"); place(true);
    if (dorme) { dorme = false; eyes.stopEgg(); }
    if (mini) {
      const wasPreview = voiceMode === "mini";
      hideMini(true);
      if (wasPreview) { voiceMode = "preview"; voiceCompact = false; const v = $("voice"); v.classList.add("show", "preview"); $("vTitle").textContent = T("Ho capito questo"); $("vHint").textContent = T("correggi se serve"); $("vText").value = miniText; }
    }
    animazioneOra();
    setTimeout(autoGrow, 520);
    if (!session) loadInitialSession();
  }
  function blocked() { return pinned || voiceMode || (setDirty && $("settings").classList.contains("show")) || $("approval").classList.contains("show") || (document.activeElement === $("input") && $("input").value) || renaming; }
  function collapse(force) {
    if (!expanded) return;
    if (!force && blocked()) return;
    stopCountdown(); expanded = false; closeMenu(); closeSettings();
    isl.classList.remove("expanded"); isl.classList.add("collapsed"); place(true);
  }
  // apertura e chiusura: i tempi si scelgono nelle impostazioni (con un po' di attesa c'è tempo di prenderla e spostarla)
  let hoverT = null, leaveT = null;
  function stopCountdown() { clearTimeout(leaveT); $("cd").classList.remove("run", "go"); }
  function startCountdown() {
    const ms = I().closeDelay || 1500, c = $("cd");
    if (ms >= 1000) { c.style.transitionDuration = ms + "ms"; c.classList.add("run"); requestAnimationFrame(() => requestAnimationFrame(() => c.classList.add("go"))); }
    leaveT = setTimeout(() => { stopCountdown(); collapse(false); }, ms);
  }
  function onEnter() { stopCountdown(); clearTimeout(hoverT); if (mini) return; /* tacca allungata: si apre solo cliccando sugli occhi */ if (!drag && !expanded && I().open !== "click") hoverT = setTimeout(expand, I().openDelay != null ? I().openDelay : 1000); }
  function onLeave() { clearTimeout(hoverT); if (!drag && expanded && !blocked()) { stopCountdown(); startCountdown(); } }
  // nel browser bastano gli eventi del mouse; dentro Tauri entrata e uscita le decide hitTest()
  if (!Iris.isTauri) { isl.addEventListener("mouseenter", onEnter); isl.addEventListener("mouseleave", onLeave); }

  /* trascinamento: tieni premuto (o tira subito) e la porti dove vuoi, anche su un altro schermo.
     Da aperta si prende dagli occhi: si richiude e segue il mouse. */
  async function pointer(e) {
    if (!Iris.isTauri) return { x: e.clientX, y: e.clientY, screen: null };
    const p = await B.pointerInfo();
    const sc = p.screen && p.screen.name !== undefined ? zs(p.screen) : scr;
    return { x: (p.px - sc.px) / sc.scale, y: (p.py - sc.py) / sc.scale, screen: p.screen && p.screen.name !== undefined ? sc : p.screen };
  }
  isl.addEventListener("pointerdown", async (e) => {
    if (e.button !== 0) return;
    const onEyes = $("eyes").contains(e.target);
    // da aperta si prende dalla barra in alto (occhi compresi: la barra sta sopra di loro), non da bottoni e menu
    const onBar = expanded && $("bar").contains(e.target) && !e.target.closest("button, input, textarea");
    if (expanded && !onEyes && !onBar) return;
    const d = (drag = { on: false, onEyes, onBar, inMini: $("mini").contains(e.target), sx: e.clientX, sy: e.clientY });
    try { isl.setPointerCapture(e.pointerId); } catch (err) {}
    d.t = setTimeout(() => beginDrag(e), 280);
  });
  async function beginDrag(e) {
    const d = drag; if (!d || d.on) return;
    d.on = true; clearTimeout(hoverT); stopCountdown();
    isl.classList.add("dragging");
    const p = await pointer(e);
    if (p.screen && p.screen.name !== undefined && p.screen.name !== scr.name) scr = p.screen;
    if (expanded && Iris.isTauri) {
      // aperta: si sposta tutta l'isola aperta presa dalla barra, senza richiuderla (come la bolla: dentro la pagina)
      const c = collapsedRect();
      d.keep = true; d.off = { x: p.x - (c.x + c.w / 2), y: p.y - (c.y + c.h / 2) };
      d.grab = { x: p.x - cur.x, y: p.y - cur.y }; // dove l'hai presa, rispetto all'angolo dell'isola aperta
      d.overlay = true;
      await coverScreen(cur);
      dragLoop(d);
      return;
    }
    if (expanded) {
      // presa da aperta: si richiude e la bolla piccola nasce sotto il puntatore, non dove stava prima
      expanded = false; closeMenu(); closeSettings(); isl.classList.remove("expanded"); isl.classList.add("collapsed");
      I().mode = p.y - (AH + 2 * border()) / 2 < SNAP ? "top" : "bubble"; I().x = p.x; I().y = p.y;
      if (!Iris.isTauri) await place(false);
    }
    if (eyes.state === "idle") eyes.setState("surprised");
    const c = collapsedRect();
    // dove l'hai presa, rispetto al centro: così non salta sotto il puntatore
    d.off = { x: p.x - (c.x + c.w / 2), y: p.y - (c.y + c.h / 2) };
    if (!Iris.isTauri) return;
    /* Dentro Tauri la finestra NON si muove durante il trascinamento: spostare una finestra trasparente con dentro
       WebView2 la faceva sparire o lasciare scie (si ridisegna in ritardo). Invece, per il tempo del trascinamento,
       la finestra copre tutto lo schermo e si sposta solo l'isola dentro la pagina; lasciata, la finestra torna
       piccola dove l'hai messa. La finestra cambia grandezza solo all'inizio, alla fine e passando a un altro schermo. */
    isl.classList.toggle("bubble", bubble()); shape(); cur = c;
    d.overlay = true;
    await coverScreen(c);
    dragLoop(d);
  }
  // la finestra copre tutto lo schermo dove sta il mouse, con l'isola al suo posto (nascosta durante il cambio)
  async function coverScreen(c, newScreen) {
    const w = fullScreenWin();
    if (!newScreen) { setIsland(c, false); await setWin(w); return; } // stesso angolo: l'isola resta dov'è, nessun lampo
    // su un altro schermo l'angolo cambia: lì si nasconde un attimo, per non mostrare un fantasma
    isl.style.visibility = "hidden";
    try { await painted(); await setWin(w); setIsland(c, false); await viewportReady(w); }
    finally { isl.style.visibility = ""; }
  }
  /* Cambiando grandezza alla finestra, Windows mostra per un istante l'ultimo fotogramma nella posizione nuova:
     se l'isola era visibile, compariva un "fantasma" degli occhi in un altro punto dello schermo. Quindi prima si
     aspetta che l'isola nascosta sia davvero disegnata, e dopo che la pagina abbia preso la misura nuova. */
  const painted = () => new Promise((r) => { let done = false; const f = () => { if (!done) { done = true; r(); } }; requestAnimationFrame(() => requestAnimationFrame(f)); setTimeout(f, 80); });
  async function viewportReady(w) {
    const z = zoom(), t0 = performance.now();
    while (performance.now() - t0 < 300 && (Math.abs(innerWidth - w.w * z) > 2 || Math.abs(innerHeight - w.h * z) > 2)) await new Promise((r) => setTimeout(r, 10));
    await painted();
  }
  // l'isola segue il puntatore: la posizione la dà il programma, così non conta dove sono gli eventi del mouse
  async function dragLoop(d) {
    while (drag === d) {
      let q;
      try { q = await B.pointerInfo(); } catch (err) { break; }
      if (drag !== d) break;
      if (q.down === false) { endDrag({ type: "overlay" }); break; }
      const sc = q.screen && q.screen.name !== undefined ? zs(q.screen) : scr;
      const x = (q.px - sc.px) / sc.scale, y = (q.py - sc.py) / sc.scale, h = AH + 2 * border(), cx = x - d.off.x, cy = y - d.off.y;
      const mode = cy - h / 2 < SNAP ? "top" : "bubble"; // in cima è tacca, più giù è bolla
      I().x = cx; I().y = cy;
      let c;
      if (d.keep) c = { x: x - d.grab.x, y: y - d.grab.y, w: cur.w, h: cur.h }; // aperta: segue libera, senza limiti
      else {
        if (mode !== I().mode) { I().mode = mode; isl.classList.toggle("bubble", bubble()); shape(); }
        c = collapsedRect();
      }
      const tNow = performance.now();
      if (d.last && !d.keep) { const vel = Math.hypot(c.x - d.last.x, c.y - d.last.y) / Math.max(1, tNow - d.last.t) * 1000; if (vel > 2200 && Iris.EGGS.vento && !(eyes.egg && eyes.egg.name === "vento")) eyes.playEgg("vento"); }
      d.last = { x: c.x, y: c.y, t: tNow };
      cur = c;
      if (sc.name !== scr.name) { scr = sc; await coverScreen(c, true); } // passata su un altro schermo
      else setIsland(c, false);
      await new Promise((r) => setTimeout(r, 8));
    }
  }
  // posizione durante il trascinamento nativo: serve solo a sapere se è tacca o bolla e su quale schermo
  if (Iris.isTauri && B.onDrag) {
    B.onDrag((q) => {
      const d = drag; if (!d || !d.native || d.keep) return;
      const sc = q.screen && q.screen.name !== undefined ? zs(q.screen) : scr;
      if (sc.name !== scr.name) scr = sc;
      const x = (q.px - sc.px) / sc.scale, y = (q.py - sc.py) / sc.scale, h = AH + 2 * border(), cx = x - d.off.x, cy = y - d.off.y;
      const mode = cy - h / 2 < SNAP ? "top" : "bubble"; // in cima è tacca, più giù è bolla
      I().x = cx; I().y = cy;
      if (mode !== I().mode) { I().mode = mode; isl.classList.toggle("bubble", bubble()); shape(); }
    });
    B.onDragEnd(() => endDrag({ type: "native" }));
  }
  let moving = false;
  isl.addEventListener("pointermove", async (e) => {
    const d = drag; if (!d) return;
    if (!d.on && Math.hypot(e.clientX - d.sx, e.clientY - d.sy) > 5) { clearTimeout(d.t); await beginDrag(e); }
    if (!d.on || !d.off || d.native || d.overlay || moving) return;
    moving = true;
    try {
      const p = await pointer(e);
      if (p.screen && p.screen.name !== scr.name) scr = p.screen; // passata su un altro schermo
      const h = AH + 2 * border(), cx = p.x - d.off.x, cy = p.y - d.off.y;
      I().mode = cy - h / 2 < SNAP ? "top" : "bubble"; // in cima è tacca, più giù è bolla
      I().x = cx; I().y = cy;
      await place(false);
    } finally { moving = false; }
  });
  function endDrag(e) {
    const d = drag; if (!d) return;
    drag = null; clearTimeout(d.t);
    if (d.on) {
      isl.classList.remove("dragging"); if (eyes.state === "surprised") eyes.setState("idle");
      const save = () => {
        // si salva dove è rimasta davvero (la tacca resta appoggiata al bordo)
        const c = collapsedRect(); I().x = c.x + c.w / 2; I().y = bubble() ? c.y + c.h / 2 : null; I().screen = scr.name || "";
        B.saveIsland(I()).catch(() => {});
      };
      if (d.overlay) {
        // fine: se è rimasta fuori dai bordi (o sopra la barra delle applicazioni) torna dentro con una molla,
        // ancora dentro la pagina; poi la finestra torna piccola attorno all'isola, dove l'hai lasciata
        (async () => {
          if (d.keep) keepWhereDropped();
          isl.classList.toggle("bubble", bubble()); shape();
          await springTo(expanded ? expandedRect() : collapsedRect());
          if (!expanded && Iris.EGGS.atterraggio) eyes.playEgg("atterraggio");
          try { await place(false); } // stesso angolo: la finestra si restringe attorno all'isola senza lampi
          catch (err) { dlog("trascinamento: " + err); }
          save();
        })();
        return;
      }
      if (!d.native) return save();
      // fine del trascinamento nativo: posizione esatta del puntatore, poi la finestra torna grande come prima
      // con l'isola dove l'hai lasciata (nascosta per un istante durante il cambio)
      B.dragEnd().catch(() => {});
      isl.style.visibility = "hidden";
      (async () => {
        try {
          const p = await pointer(e);
          if (p.screen && p.screen.name !== undefined) scr = p.screen;
          const cx = p.x - d.off.x, cy = p.y - d.off.y;
          I().mode = cy - (AH + 2 * border()) / 2 < SNAP ? "top" : "bubble"; I().x = cx; I().y = cy;
        } catch (err) {}
        try { await place(false); }
        catch (err) { dlog("trascinamento: " + err); }
        finally { isl.style.visibility = ""; }
        save();
      })();
      return;
    }
    if (e.type !== "pointerup") return;
    // un clic, non un trascinamento
    if (!expanded && dorme) { dorme = false; ultimoMoto = Date.now(); clearTimeout(hoverT); eyes.stopEgg(); svegliati("risveglio"); return; } // il primo clic lo sveglia
    if (!expanded && mini && d.inMini) return; // sul testo dell'anteprima o della risposta un clic non apre la chat
    if (!expanded) { clearTimeout(hoverT); expand(); }
    else if (d.onEyes) eyes.poke();
  }
  /* Isola aperta lasciata dopo il trascinamento dalla barra: resta dove l'hai messa, spostata solo quanto
     basta per stare dentro lo schermo (sopra la barra delle applicazioni). Si sceglie la tacca o la bolla
     e il suo punto in modo che l'isola aperta torni proprio lì (si apre dal centro della bolla). */
  function keepWhereDropped() {
    const r = cur, w = r.w, h = r.h;
    if (r.y < SNAP) {
      I().mode = "top"; I().y = null;
      I().x = cl(r.x, 0, scr.w - w) + w / 2;
      return;
    }
    I().mode = "bubble";
    const tx = cl(r.x, scr.wx + 8, scr.wx + scr.ww - w - 8), ty = cl(r.y, scr.wy + 8, scr.wy + scr.wh - h - 8);
    const ch = collapsedRect().h;
    const up = ty + ch / 2 < scr.wy + scr.wh / 2;
    I().x = tx + w / 2;
    I().y = up ? ty + ch / 2 : ty + h - ch / 2;
  }
  /* Molla: l'isola va al suo posto passando un po' oltre e assestandosi. Si muove solo dentro la pagina
     (la finestra copre ancora tutto lo schermo), quindi è fluida come un'animazione CSS qualunque. */
  async function springTo(to) {
    const from = cur;
    if (!from || reduceMotion || Math.hypot(to.x - from.x, to.y - from.y) < 2) { cur = to; return; }
    isl.style.transition = "left .48s cubic-bezier(.3,1.5,.55,1),top .48s cubic-bezier(.3,1.5,.55,1),border-radius .3s";
    cur = to; setIsland(to, true);
    await new Promise((r) => setTimeout(r, 500));
    isl.style.transition = "";
  }
  const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  isl.addEventListener("pointerup", endDrag);
  isl.addEventListener("pointercancel", endDrag);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape") { if ($("settings").classList.contains("show")) closeSettings(); else if (voiceMode === "mini") compactCancel(); else if (voiceMode) cancelVoice(); else collapse(true); } });
  $("pinBtn").onclick = () => { pinned = !pinned; $("pinBtn").classList.toggle("on", pinned); };

  /* gli occhi seguono il mouse (anche fuori dalla finestra: la posizione la dà il programma) */
  function eyesCenter() { const r = cur || collapsedRect(), b = border(); return expanded ? { x: r.x + r.w / 2, y: r.y + 13 + 13 } : { x: r.x + b + 61, y: r.y + b + 13 }; }
  /* Come guarda il mouse: l'umore cambia ogni 2-6 minuti. "curioso" lo segue da lontano e con attenzione,
     "normale" come sempre, "distratto" lo guarda solo ogni tanto. */
  const UMORI = { curioso: { gain: 1.5, raggio: 1100, quota: 1 }, normale: { gain: 1, raggio: 700, quota: 1 }, distratto: { gain: 0.6, raggio: 400, quota: 0.25 } };
  let umore = "normale", cambioUmore = Date.now() + 120000, guarda = true, cambioGuarda = 0;
  function lookToward(px, py) {
    if (!settings || !I().follow) return eyes.lookAt(null);
    const now = Date.now();
    if (now > cambioUmore) { const r = Math.random(); umore = r < 0.25 ? "curioso" : r < 0.75 ? "normale" : "distratto"; cambioUmore = now + (2 + Math.random() * 4) * 60000; dlog(`occhi: umore ${umore}`); }
    const u = UMORI[umore];
    if (now > cambioGuarda) { guarda = Math.random() < u.quota; cambioGuarda = now + 1500 + Math.random() * 3500; }
    const c = eyesCenter(), dx = px - c.x, dy = py - c.y;
    if (!guarda || Math.hypot(dx, dy) > u.raggio) eyes.lookAt(null); else eyes.lookAt(clampN(dx / 260 * u.gain), clampN(dy / 170 * u.gain));
  }
  const clampN = (v) => Math.max(-1.6, Math.min(1.6, v));
  /* Il mouse: se va velocissimo si spaventa (e se insiste gli gira la testa); se nessuno lo tocca per 12 minuti
     si appisola, e quando torni si sveglia di colpo. Solo a isola chiusa e ferma. */
  let ultimoPunto = null, ultimoMoto = Date.now(), velociDiFila = 0, prossimaReazione = 0, dorme = false;
  function osservaMouse(x, y) {
    const now = Date.now();
    if (ultimoPunto) {
      const v = Math.hypot(x - ultimoPunto.x, y - ultimoPunto.y) / Math.max(1, now - ultimoPunto.t) * 1000; // px al secondo
      if (v > 2) {
        const via = now - ultimoMoto; ultimoMoto = now;
        if (dorme) { dorme = false; eyes.stopEgg(); svegliati(via > 30 * 60000 ? "bentornato" : null); dlog(`occhi: svegliato dal mouse dopo ${Math.round(via / 60000)} minuti`); }
      }
      carezza(x, y, v, now);
      const libero = !expanded && !drag && eyes.state === "idle" && !eyes.egg;
      if (v > 4500) velociDiFila++; else if (v < 1500) velociDiFila = Math.max(0, velociDiFila - 1);
      if (libero && now > prossimaReazione && velociDiFila >= 3) {
        prossimaReazione = now + 90000; velociDiFila = 0;
        if (Math.random() < 0.35) eyes.playEgg("giramento");
        else { eyes.setState("surprised"); setTimeout(() => eyes.state === "surprised" && !drag && eyes.setState("idle"), 800); }
      }
      if (libero && !dorme && now - ultimoMoto > 12 * 60000) { dorme = true; eyes.playEgg("pisolino"); }
      if (dorme && !eyes.egg && libero) eyes.playEgg("pisolino"); // il pisolino continua finché non torni
    }
    ultimoPunto = { x, y, t: now };
  }
  // al risveglio dal pisolino: una delle animazioni di risveglio a caso (oppure quella chiesta)
  function svegliati(nome) {
    const lista = (Iris.NUOVE && Iris.NUOVE.risveglio || []).filter((id) => Iris.EGGS[id]);
    const id = nome && Iris.EGGS[nome] ? nome : lista[Math.floor(Math.random() * lista.length)];
    if (id) eyes.playEgg(id); else { eyes.setState("surprised"); setTimeout(() => eyes.state === "surprised" && !drag && eyes.setState("idle"), 900); }
  }
  /* Carezza: il mouse passa piano avanti e indietro sopra l'isola chiusa (almeno 3 cambi di direzione in poco più
     di un secondo). Fa le fusa invece di aprirsi. */
  let carezzaDir = 0, carezzaCambi = [], carezzaX = null, prossimaCarezza = 0;
  function carezza(x, y, v, now) {
    if (expanded || drag || now < prossimaCarezza) return;
    const r = collapsedRect();
    if (x < r.x || x > r.x + r.w || y < r.y || y > r.y + r.h) { carezzaCambi = []; carezzaX = null; return; }
    if (carezzaX != null && Math.abs(x - carezzaX) > 3) {
      const dir = Math.sign(x - carezzaX);
      if (carezzaDir && dir !== carezzaDir && v > 40 && v < 2500) carezzaCambi.push(now);
      carezzaDir = dir;
    }
    carezzaX = x; carezzaCambi = carezzaCambi.filter((t) => now - t < 1300);
    if (carezzaCambi.length >= 3 && eyes.state === "idle" && !eyes.egg) {
      clearTimeout(hoverT); carezzaCambi = []; prossimaCarezza = now + 20000;
      eyes.playEgg("carezza"); dlog("occhi: carezza");
    }
  }
  // aprendo l'isola, una volta per fascia oraria: occhiaie a notte fonda, assonnato all'alba, caffè, stiracchiata, sera
  let ultimaFascia = "", ultimaFasciaT = 0;
  function animazioneOra() {
    const name = Iris.timeEgg(new Date());
    if (!name || (name === ultimaFascia && Date.now() - ultimaFasciaT < 90 * 60000)) return;
    if (name === "stiracchiata" && Math.random() < 0.5) return; // nel tardo pomeriggio non sempre
    ultimaFascia = name; ultimaFasciaT = Date.now();
    setTimeout(() => { if (eyes.state === "idle" && !eyes.egg) eyes.playEgg(name); }, 700);
  }
  // dentro Tauri: ogni 60 ms si guarda dov'è il mouse, per entrata/uscita, clic attraverso e sguardo
  let inside = null, polling = false;
  async function hitTest() {
    if (!settings || polling) return;
    polling = true;
    try {
      const p = await B.pointerInfo(), x = (p.px - scr.px) / scr.scale, y = (p.py - scr.py) / scr.scale, r = cur || collapsedRect();
      const now = !!drag || (x >= r.x - 1 && x <= r.x + r.w + 1 && y >= r.y - 1 && y <= r.y + r.h + 1);
      if (now !== inside) {
        const first = inside === null; inside = now;
        await B.setClickThrough(!now);
        if (!first) (now ? onEnter : onLeave)();
      }
      if (I().follow && !drag) lookToward(x, y); else if (!I().follow) eyes.lookAt(null);
      osservaMouse(x, y);
    } catch (e) {}
    polling = false;
  }
  if (Iris.isTauri) setInterval(hitTest, 60);
  else document.addEventListener("pointermove", (e) => { lookToward(e.clientX, e.clientY); osservaMouse(e.clientX, e.clientY); });

  /* ---------- sessioni ---------- */
  const ago = (ts) => {
    const d = Date.now() / 1000 - ts;
    if (d < 60) return T("ora"); if (d < 3600) return Math.round(d / 60) + " min"; if (d < 86400) return Math.round(d / 3600) + " h";
    if (d < 7 * 86400) return ["dom", "lun", "mar", "mer", "gio", "ven", "sab"][new Date(ts * 1000).getDay()];
    return new Date(ts * 1000).toLocaleDateString("it-IT", { day: "2-digit", month: "2-digit" });
  };
  const SRC = { telegram: "Telegram", cli: "CLI", cron: "cron", desktop: "isola", api_server: "API", dashboard: "pannello", hermes_browser: "browser" };
  let allSessions = [];

  function itemHtml(s, badge) {
    // ordine: puntina · provenienza · nome · quando · rinomina · elimina
    return `<div class="it ${session && s.id === session.id ? "cur" : ""}" data-id="${esc(s.id)}" role="button" tabindex="0">
      <button class="rb pin ${isPinned(s) ? "on" : ""}" title="${T(isPinned(s) ? "Togli dalle fissate" : "Fissa in alto")}">${icon("pin")}</button>
      ${badge ? `<span class="badge ${esc(s.source)}">${esc(T(SRC[s.source] || s.source))}</span>` : ""}
      <span class="t"><b>${esc(s.title || s.preview || T("Senza titolo"))}</b>${s.title && s.preview ? `<small>${esc(s.preview)}</small>` : ""}</span>
      <span class="when">${ago(s.last_active || s.started_at || 0)}</span>
      <button class="rb ren" title="${T("Rinomina")}">${icon("edit")}</button>
      <button class="rb del" title="${T("Elimina")}">${icon("trash")}</button></div>`;
  }
  async function refreshSessions() {
    try { allSessions = await B.listSessions({ limit: 60 }); } catch (e) { allSessions = []; }
    renderMenu();
  }
  // sessioni nate dall'isola: quelle che Hermes segna "desktop" più quelle che l'app si ricorda di aver creato
  // (alcune versioni di Hermes ignorano la provenienza e le salvano come "api_server")
  let mineIds = new Set(), pinIds = new Set();
  const isMine = (s) => s.source === "desktop" || mineIds.has(s.id) || (s._lineage_root_id && mineIds.has(s._lineage_root_id));
  const isPinned = (s) => !!s.pinned || pinIds.has(s.id);
  function saveLocal() { if (B.saveSessionsLocal) B.saveSessionsLocal([...mineIds], [...pinIds]).catch(() => {}); }
  function renderMenu() {
    const q = $("search").value.trim().toLowerCase();
    const pinned = allSessions.filter(isPinned);
    const mine = allSessions.filter((s) => !isPinned(s) && isMine(s)).slice(0, 5);
    const others = allSessions.filter((s) => !isPinned(s) && !isMine(s) && (!q || ((s.title || "") + " " + (s.preview || "")).toLowerCase().includes(q)));
    $("pinWrap").style.display = pinned.length ? "" : "none";
    $("menuPinned").innerHTML = pinned.map((s) => itemHtml(s, !isMine(s))).join("");
    $("menuMine").innerHTML = mine.length ? mine.map((s) => itemHtml(s, false)).join("") : `<div class="empty">${T("Ancora nessuna conversazione dall'isola.")}</div>`;
    $("menuOthers").innerHTML = others.length ? others.map((s) => itemHtml(s, true)).join("") : `<div class="empty">${T("Nessuna sessione trovata.")}</div>`;
    document.querySelectorAll("#menu .it").forEach((b) => {
      const s = allSessions.find((x) => x.id === b.dataset.id);
      b.onclick = () => openSession(s);
      b.onkeydown = (e) => { if (e.key === "Enter") openSession(s); };
      b.querySelector(".ren").onclick = (e) => { e.stopPropagation(); renameInRow(b, s); };
      b.querySelector(".pin").onclick = (e) => { e.stopPropagation(); togglePin(s); };
      b.querySelector(".del").onclick = (e) => { e.stopPropagation(); askDelete(b, s); };
    });
  }
  function closeMenu() { if (!renaming) $("menu").classList.remove("show"); }
  // la freccia accanto al titolo segue il menu (aperto/chiuso), da qualunque parte venga aperto o chiuso
  new MutationObserver(() => $("sessBtn").classList.toggle("open", $("menu").classList.contains("show"))).observe($("menu"), { attributes: true, attributeFilter: ["class"] });

  /* ---------- rinomina: il nome nuovo va su Hermes, quindi si vede anche da Telegram e dal pannello ---------- */
  let renaming = false;
  function editBox(host, value, done) {
    renaming = true;
    const inp = document.createElement("input"); inp.value = value; inp.maxLength = 120;
    host.replaceWith(inp); inp.focus(); inp.select();
    let fin = false;
    const finish = (ok) => { if (fin) return; fin = true; renaming = false; inp.replaceWith(host); if (ok && inp.value.trim() && inp.value.trim() !== value) done(inp.value.trim()); };
    inp.onkeydown = (e) => { e.stopPropagation(); if (e.key === "Enter") finish(true); else if (e.key === "Escape") finish(false); };
    inp.onclick = (e) => e.stopPropagation();
    inp.onblur = () => finish(true);
    return inp;
  }
  async function rename(id, title) {
    try {
      await B.renameSession(id, title);
      const s = allSessions.find((x) => x.id === id); if (s) s.title = title;
      if (session && session.id === id) { session.title = title; setTitle(title); }
      renderMenu();
    } catch (e) { setState("error", T("Rinomina: {e}", { e: String(e.message || e) })); setTimeout(() => isl.dataset.state === "error" && setState("idle"), 3000); }
  }
  // fissa in alto: lo salva Hermes (si vede anche nel pannello); se la versione di Hermes non lo sa fare, lo ricorda l'app
  async function togglePin(s) {
    const want = !isPinned(s);
    try { await B.pinSession(s.id, want); s.pinned = want; if (!want) pinIds.delete(s.id); }
    catch (e) { s.pinned = false; want ? pinIds.add(s.id) : pinIds.delete(s.id); saveLocal(); dlog("fissa solo nell'app: " + e); }
    renderMenu();
  }
  // elimina: il primo clic sul cestino lo trasforma in una spunta rossa, il secondo conferma.
  // Se non si conferma entro 3 secondi torna cestino.
  function askDelete(row, s) {
    const btn = row.querySelector(".del");
    if (!btn.classList.contains("sure")) {
      btn.classList.add("sure"); btn.innerHTML = icon("check"); btn.title = T("Clicca di nuovo per eliminare (non si può annullare)");
      row.classList.add("ask");
      btn._t = setTimeout(() => { btn.classList.remove("sure"); btn.innerHTML = icon("trash"); btn.title = T("Elimina"); row.classList.remove("ask"); }, 3000);
      return;
    }
    clearTimeout(btn._t);
    (async () => {
      try {
        await B.deleteSession(s.id);
        allSessions = allSessions.filter((x) => x.id !== s.id); mineIds.delete(s.id); pinIds.delete(s.id); saveLocal();
        if (session && session.id === s.id) showHello();
      } catch (err) { setState("error", T("Eliminazione: {e}", { e: String(err.message || err) })); setTimeout(() => isl.dataset.state === "error" && setState("idle"), 3000); }
      renderMenu();
    })();
  }
  // nella riga si modifica solo il titolo, al suo posto: la riga non cambia altezza
  function renameInRow(row, s) {
    const b = row.querySelector(".t b"), txt = document.createElement("span");
    txt.textContent = b.textContent; b.textContent = ""; b.appendChild(txt);
    row.classList.add("editing");
    const inp = editBox(txt, s.title || s.preview || "", (t) => rename(s.id, t));
    inp.className = "row-edit";
    const done = () => row.classList.remove("editing");
    inp.addEventListener("blur", done); inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === "Escape") done(); });
  }
  // doppio clic sul titolo in alto: rinomina la conversazione aperta
  $("sessBtn").addEventListener("dblclick", (e) => {
    e.preventDefault(); e.stopPropagation(); if (!session) return; $("menu").classList.remove("show");
    const span = $("sessTitle"), btn = $("sessBtn"), inp = editBox(span, session.title, (t) => rename(session.id, t));
    inp.className = "title-edit"; btn.classList.add("editing");
    inp.addEventListener("blur", () => btn.classList.remove("editing"));
    inp.addEventListener("keydown", (ev) => { if (ev.key === "Enter" || ev.key === "Escape") btn.classList.remove("editing"); });
  });
  $("sessBtn").onclick = async (e) => { e.stopPropagation(); if (renaming) return; const m = $("menu"); if (m.classList.toggle("show")) await refreshSessions(); };
  $("moreBtn").onclick = () => { const o = $("others").classList.toggle("show"); $("moreBtn").classList.toggle("open", o); if (o) $("search").focus(); };
  $("search").oninput = renderMenu;
  document.addEventListener("click", (e) => { if (!$("menu").contains(e.target) && e.target !== $("sessBtn")) closeMenu(); });
  $("newBtn").onclick = () => newSession();

  async function loadInitialSession() {
    await refreshSessions();
    const last = allSessions.find(isMine);
    if (last && Date.now() / 1000 - (last.last_active || 0) < 6 * 3600) openSession(last); else showHello();
  }
  function showHello() {
    session = null; setTitle(T("Nuova conversazione"));
    $("chat").innerHTML = `<div class="hello"><b>${T("Ciao! Come posso aiutarti?")}</b>${T("Scrivi qui sotto, oppure tieni premuto {k} e parla.", { k: `<b style="display:inline;font-size:inherit">${esc((settings && settings.shortcuts.ptt) || T("la scorciatoia"))}</b>` })}</div>`;
  }
  function newSession() { closeMenu(); showHello(); $("input").focus(); }
  async function openSession(s) {
    closeMenu(); if (!s) return;
    session = { id: s.id, title: s.title || s.preview || T("Senza titolo") };
    setTitle(session.title);
    $("chat").innerHTML = "";
    const msgs = await B.getMessages(s.id);
    for (const m of msgs) {
      if (m.role === "user") addMsg("user", m.content);
      else if (m.role === "assistant" && m.content) addMsg("assistant", m.content);
      else if (m.role === "tool" && m.tool_name) addAct(m.tool_name, "", true);
    }
    foldActs(); scrollDown();
  }

  /* ---------- chat ---------- */
  function md(s) {
    return esc(s).replace(/`([^`]+)`/g, "<code>$1</code>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>").replace(/(^|\W)\*([^*\n]+)\*(?=\W|$)/g, "$1<i>$2</i>");
  }
  let msgN = 0;
  function addMsg(role, text) {
    const el = document.createElement("div");
    el.className = "msg " + role; el.dataset.id = "m" + msgN++;
    el.innerHTML = `<div class="txt">${md(text)}</div>`;
    el._text = text;
    if (role === "assistant") addActs(el);
    const hello = $("chat").querySelector(".hello"); if (hello) hello.remove();
    $("chat").appendChild(el);
    return el;
  }
  function addActs(el) {
    const a = document.createElement("div"); a.className = "acts";
    a.innerHTML = `<button data-a="speak">${icon("vol")}<span>${T("Ascolta")}</span></button><button data-a="copy">${icon("copy")}<span>${T("Copia")}</span></button>`;
    a.querySelector('[data-a="speak"]').onclick = () => toggleSpeak(el);
    a.querySelector('[data-a="copy"]').onclick = (e) => { navigator.clipboard && navigator.clipboard.writeText(el._text); flash(e.currentTarget.querySelector("span"), T("Copiato")); };
    el.appendChild(a);
  }
  function flash(span, txt) { const old = span.textContent; span.textContent = txt; setTimeout(() => (span.textContent = old), 1200); }
  function addAct(tool, preview, done) {
    const el = document.createElement("div");
    el.className = "act" + (done ? " done" : "");
    el.innerHTML = `${icon("tool")}<span>${esc(toolName(tool))}${preview ? " · " + esc(String(preview).slice(0, 60)) : ""}</span>`;
    $("chat").appendChild(el); foldActs(); scrollDown();
    return el;
  }
  /* Azioni una dopo l'altra: se sono più di 3 si vedono le ultime 3 (la più vecchia un po' sbiadita) e le altre
     stanno in un gruppo chiuso, che si apre con la freccina come "Altre sessioni". */
  function foldActs() {
    const chat = $("chat"), kids = [...chat.children], runs = [];
    let cur = null;
    for (const k of kids) {
      if (k.classList.contains("act") || k.classList.contains("act-fold")) { if (!cur) runs.push((cur = [])); cur.push(k); }
      else cur = null;
    }
    for (const r of runs) {
      let open = false; const acts = [];
      for (const k of r) {
        if (k.classList.contains("act-fold")) { open = k.classList.contains("open"); acts.push(...k.querySelectorAll(".act")); k.remove(); }
        else acts.push(k);
      }
      acts.forEach((a) => a.classList.remove("faded"));
      const anchor = acts[acts.length - 1].nextSibling;
      acts.forEach((a) => chat.insertBefore(a, anchor)); // di nuovo in fila, nell'ordine giusto
      if (acts.length <= 4) continue; // per nasconderne una sola non vale la pena
      const hidden = acts.slice(0, acts.length - 3);
      const fold = document.createElement("div"); fold.className = "act-fold" + (open ? " open" : "");
      fold.innerHTML = `<button class="act-more"><span>${hidden.length === 1 ? T("1 azione prima") : T("{n} azioni prima", { n: hidden.length })}</span>${icon("right")}</button><div class="act-list"></div>`;
      chat.insertBefore(fold, acts[acts.length - 3]);
      hidden.forEach((a) => fold.lastChild.appendChild(a));
      fold.firstChild.onclick = () => fold.classList.toggle("open");
      acts[acts.length - 3].classList.add("faded");
    }
  }
  function scrollDown() { const c = $("chat"); c.scrollTop = c.scrollHeight; }

  /* ---------- lettura ad alta voce ---------- */
  function toggleSpeak(el) {
    if (Iris.tts.speakingId() === el.dataset.id) { Iris.tts.stop(); return; }
    speakEl(el);
  }
  // mentre Iris parla (anche rileggendo una risposta vecchia) gli occhi "parlano"
  let speaking = 0;
  function speakingEyes(on) {
    speaking = Math.max(0, speaking + (on ? 1 : -1));
    if (speaking && !run && ["idle", "done", "replying"].includes(isl.dataset.state)) setState("replying", T("Parlo…"));
    if (!speaking && !run && isl.dataset.state === "replying") setState("idle");
  }
  function speakingUI(el, on) {
    if (on) document.querySelectorAll(".acts.speaking").forEach((a) => a.parentNode !== el && speakingUI(a.parentNode, false));
    const was = el.querySelector(".acts") && el.querySelector(".acts").classList.contains("speaking");
    if (was !== on) speakingEyes(on);
    const btn = el.querySelector('[data-a="speak"]'), acts = el.querySelector(".acts");
    if (!btn) return;
    btn.classList.toggle("speaking", on); acts.classList.toggle("speaking", on);
    btn.innerHTML = on ? `${icon("stop")}<span>Ferma</span>` : `${icon("vol")}<span>Ascolta</span>`;
  }
  function speakEl(el) {
    speakingUI(el, true);
    Iris.tts.speak(el._text, settings.tts, el.dataset.id, () => speakingUI(el, false));
  }
  Iris.onVoiceError = (msg) => {
    if (B.log) B.log("errore", "voce: " + msg);
    if ($("settings").classList.contains("show")) { $("sTtsRes").className = "res err"; $("sTtsRes").textContent = msg; }
    setState("error", T("Voce: {e}", { e: msg })); setTimeout(() => isl.dataset.state === "error" && setState("idle"), 3500); };
  function renderTtsBtn() { const on = settings.tts.auto; $("ttsBtn").classList.toggle("on", on); $("ttsBtn").innerHTML = icon(on ? "vol" : "voloff"); $("ttsBtn").title = T(on ? "Risposte a voce: attive" : "Risposte a voce: spente"); }
  $("ttsBtn").onclick = async () => { settings.tts.auto = !settings.tts.auto; if (!settings.tts.auto) Iris.tts.stop(); renderTtsBtn(); await B.saveSettings(settings); warmVoice(true); };

  /* ---------- invio e eventi di Hermes ---------- */
  async function send(text) {
    text = text.trim(); if (!text || run) return;
    lastSent = text;
    if (!session) {
      const s = await B.createSession();
      session = { id: s.id, title: text.slice(0, 48) }; setTitle(session.title);
      mineIds.add(s.id); saveLocal(); dlog("sessione nuova dall'isola: " + s.id);
    }
    addMsg("user", text); scrollDown();
    // con la lettura attiva la voce locale si prepara mentre Iris pensa
    warmVoice();
    $("input").value = ""; autoGrow();
    setState("thinking");
    try {
      const id = await B.sendMessage(session.id, text);
      run = { id, el: null, text: "", seg: 0, tool: null };
      setSendMode(true);
    } catch (e) { failRun(String(e)); }
  }
  function setSendMode(running) { const b = $("sendBtn"); b.classList.toggle("stop", running); b.innerHTML = icon(running ? "stop" : "send"); b.title = T(running ? "Ferma" : "Invia"); }
  $("sendBtn").onclick = () => { if (run) B.stop(run.id); else send($("input").value); };
  $("input").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send($("input").value); } });
  // la casella cresce con il testo; la barra di scorrimento compare solo oltre le 4-5 righe
  // (vuota torna alla misura di una riga: con l'isola chiusa la casella è stretta e la scritta d'esempio andrebbe a capo)
  function autoGrow() {
    const t = $("input");
    if (!t.value || !expanded) { t.style.height = ""; t.style.overflowY = "hidden"; return; }
    t.style.height = "auto"; const h = t.scrollHeight + 2; t.style.height = Math.min(110, h) + "px"; t.style.overflowY = h > 110 ? "auto" : "hidden";
  }
  $("input").addEventListener("input", autoGrow);

  B.onEvent((ev) => {
    if (ev.event !== "message.delta") dlog(`hermes: ${ev.event}${ev.tool ? " " + ev.tool : ""}${ev.error ? " — " + ev.error : ""}`);
    if (!run || ev.run_id !== run.id) return;
    switch (ev.event) {
      case "message.delta": {
        // ogni pezzo di testo tra un'azione e l'altra va nella sua bolla, come quando si riapre la chat
        if (!run.el && !(ev.delta || "").trim() && !run.text.slice(run.seg).trim()) { run.text += ev.delta || ""; break; }
        if (!run.el) { run.el = addMsg("assistant", ""); run.el.querySelector(".txt").classList.add("caret"); if (settings.tts.chime && !run.chimed) { Iris.tts.chime("reply"); run.chimed = true; } }
        run.text += ev.delta || "";
        if (compactRun && !expanded && !settings.tts.auto) miniReply(run.text.trim());
        const part = run.text.slice(run.seg).trim(); run.el._text = part;
        run.el.querySelector(".txt").innerHTML = md(part); scrollDown();
        // risposte a voce: si comincia a leggere appena c'è una frase completa
        if (settings.tts.auto) {
          if (!run.speech) { const el = run.el; speakingUI(el, true); run.speech = Iris.tts.stream(settings.tts, el.dataset.id, () => speakingUI(el, false)); }
          run.speech.push(run.text);
        }
        if (isl.dataset.state !== "replying") setState("replying");
        break;
      }
      case "tool.started":
        closeSegment();
        run.tool = addAct(ev.tool, ev.preview); setState("tool", T("Uso: {t}", { t: toolName(ev.tool) })); break;
      case "tool.completed":
        if (run.tool) { run.tool.classList.add(ev.error ? "err" : "done"); run.tool = null; }
        if (isl.dataset.state === "tool") setState("thinking"); break;
      case "subagent.start": setState("tool", T("Chiedo a un aiutante…")); break;
      case "approval.request": showApproval(ev); break;
      case "run.completed": finishRun(ev.output); break;
      case "run.failed": case "run.interrupted": failRun(ev.error || T("La richiesta non è andata a buon fine")); break;
      case "run.cancelled": endRun(); setState("idle"); break;
    }
  });
  // un'azione chiude la bolla di testo in corso: il testo che arriva dopo ne apre una nuova sotto l'azione
  function closeSegment() {
    if (run.el) { run.el.querySelector(".txt").classList.remove("caret"); if (!run.el._text) run.el.remove(); }
    run.el = null; run.seg = run.text.length;
  }
  function finishRun(output) {
    const streamed = run.text.trim().length > 0;
    if (!streamed && output) { run.el = addMsg("assistant", output); if (settings.tts.chime) Iris.tts.chime("reply"); }
    else if (run.el && !run.text.slice(run.seg).trim()) { run.el.remove(); run.el = null; }
    // se tutto è arrivato in un pezzo solo, la versione finale di Hermes sostituisce quella scritta man mano
    if (run.el && run.seg === 0 && output) { run.el._text = output; run.el.querySelector(".txt").innerHTML = md(output); }
    if (run.el) run.el.querySelector(".txt").classList.remove("caret");
    const el = run.el, speech = run.speech, full = streamed ? run.text : output || ""; endRun(); setState("done");
    if (compactRun) {
      compactRun = false;
      if (!expanded && !settings.tts.auto) { miniReply(full.trim() || output || ""); $("miniFoot").textContent = T("Clicca sugli occhi per aprire la chat"); clearTimeout(miniT);
        // si richiude da sola dopo 8 secondi, ma non mentre ci tieni sopra il mouse
        const chiudi = () => { if (expanded || !mini || mini.kind !== "reply") return; if (inside || isl.matches(":hover")) miniT = setTimeout(chiudi, 1500); else hideMini(); };
        miniT = setTimeout(chiudi, 8000); }
    }
    if (speech) speech.end(full);
    else if (el && settings.tts.auto) speakEl(el);
    clearTimeout(doneTimer); doneTimer = setTimeout(() => {
      if (isl.dataset.state === "done") (speaking ? setState("replying", T("Parlo…")) : setState("idle"));
      if (!expanded && !drag && isl.dataset.state === "idle" && !eyes.egg && Iris.EGGS.posta) eyes.playEgg("posta"); // risposta arrivata a isola chiusa
    }, 3000);
    scrollDown();
  }
  function failRun(msg) {
    if (compactRun) { compactRun = false; if (mini) hideMini(); }
    endRun(); setState("error");
    const el = document.createElement("div"); el.className = "act err"; el.innerHTML = `${icon("alert")}<span>${esc(msg)}</span>`; $("chat").appendChild(el); scrollDown();
    clearTimeout(doneTimer); doneTimer = setTimeout(() => { if (isl.dataset.state === "error") setState(reachable ? "idle" : "sleep"); }, 4000);
  }
  function endRun() { if (run && run.el) run.el.querySelector(".txt").classList.remove("caret"); run = null; setSendMode(false); hideApproval(); }

  /* ---------- via libera ---------- */
  function showApproval(ev) {
    $("apDesc").textContent = ev.description || T("Iris vuole eseguire questa azione:");
    $("apCmd").textContent = ev.command || ev.pattern_key || "";
    $("apCmd").style.display = $("apCmd").textContent ? "block" : "none";
    document.querySelector("#approval .ap-scroll").scrollTop = 0;
    $("approval").classList.add("show");
    Iris.tts.chime("attention");
    if (compactRun && !expanded) miniApproval(ev); else { setState("approval"); expand(); }
    scrollDown();
  }
  function hideApproval() { $("approval").classList.remove("show"); if (mini && mini.kind === "approval") hideMini(); }
  let codingAp = false; // la tacca sta chiedendo un permesso per l'agente Coding, non per Hermes
  async function decide(choice) {
    if (codingAp && miniAp()) {
      codingAp = false; eyes.setState(choice === "deny" ? "sad" : "happy");
      hideMini(); setState("thinking");
      return Iris.coding.answer(choice);
    }
    if (!run) return hideApproval();
    if (mini && mini.kind === "approval") eyes.setState(choice === "deny" ? "sad" : "happy");
    hideApproval(); setState("thinking");
    await B.approve(run.id, choice);
  }
  $("apOnce").onclick = () => decide("once");
  $("apDeny").onclick = () => decide("deny");

  /* ---------- voce: premi e parla ---------- */
  const meter = $("meter");
  meter.innerHTML = Array.from({ length: 22 }, () => "<span></span>").join("");
  const bars = [...meter.children];
  let levels = new Array(22).fill(0);
  B.onMicLevel((v) => {
    eyes.setLevel(v);
    levels.push(v); levels = levels.slice(-22);
    bars.forEach((b, i) => (b.style.height = 4 + levels[i] * 28 + "px"));
  });

  async function startVoice(fromPtt) {
    if (voiceMode === "rec" || run) return;
    Iris.tts.stop();
    voiceFromPtt = !!fromPtt;
    if (fromPtt && !expanded && settings.stt.compact !== false) {
      // voce compatta: la tacca si allarga appena, con la scritta accanto agli occhi; la chat resta chiusa
      if (mini) hideMini();
      voiceCompact = true; voiceMode = "rec";
      setState("listening");
      try { await B.startRecording(); } catch (e) { voiceError(e); }
      return;
    }
    voiceCompact = false; expand();
    voiceMode = "rec";
    const v = $("voice"); v.classList.add("show"); v.classList.remove("preview");
    $("vTitle").textContent = T("Ti ascolto…");
    $("vHint").textContent = T(fromPtt ? "rilascia per finire" : "clicca di nuovo il microfono per finire");
    $("micBtn").classList.add("rec"); setState("listening");
    try { await B.startRecording(); } catch (e) { voiceError(e); }
  }
  async function stopVoice() {
    if (voiceMode !== "rec") return;
    voiceMode = "busy"; $("micBtn").classList.remove("rec"); eyes.setLevel(null);
    $("vTitle").textContent = T("Trascrivo…"); $("vHint").textContent = ""; setState("transcribing");
    try {
      const r = await B.stopRecording();
      const text = (r && r.text ? r.text : "").trim();
      if (!text) { voiceError(T("Non ho sentito niente")); return; }
      if (voiceCompact && !expanded) return miniPreview(text, !!settings.stt.sendWithoutPreview);
      voiceCompact = false;
      if (settings.stt.sendWithoutPreview) { closeVoice(); return send(text); }
      voiceMode = "preview";
      $("voice").classList.add("preview"); $("vTitle").textContent = T("Ho capito questo"); $("vHint").textContent = T("correggi se serve");
      $("vText").value = text; setState("idle");
      setTimeout(() => { $("vText").focus(); $("vText").setSelectionRange(text.length, text.length); }, 50);
    } catch (e) { voiceError(e); }
  }
  function voiceError(e) { closeVoice(); setState("error", String(e && e.message ? e.message : e)); setTimeout(() => { if (isl.dataset.state === "error") setState("idle"); }, 3000); }
  function closeVoice() { voiceMode = null; voiceCompact = false; $("voice").classList.remove("show", "preview"); $("micBtn").classList.remove("rec"); eyes.setLevel(null); }
  function cancelVoice() { if (voiceMode === "rec") B.cancelRecording(); closeVoice(); setState("idle"); }
  /* ---------- voce compatta: anteprima e risposta nella tacca allungata ---------- */
  let miniT = null, keysT = null, redoT = null, keysOn = false;
  function showMini(kind, auto) {
    mini = { kind, auto: !!auto };
    isl.classList.add("has-mini"); isl.classList.toggle("mini-auto", kind === "preview" && !!auto); isl.classList.toggle("mini-reply", kind === "reply"); isl.classList.toggle("mini-ap", kind === "approval");
    clearTimeout(hoverT); // se il mouse era già sopra, la chat non si apre da sola
    $("miniTxt").classList.remove("fade-top", "fade-bot", "code"); $("miniTxt").scrollTop = 0;
    isl.classList.remove("active"); $("miniTxt").classList.remove("eaten"); $("miniFoot").textContent = "";
    if (!expanded) place(true);
  }
  function hideMini(noPlace) {
    clearTimeout(miniT); clearTimeout(keysT); clearTimeout(redoT); redoT = null;
    if (keysOn) { keysOn = false; B.voiceKeys && B.voiceKeys(false); }
    mini = null; isl.classList.remove("has-mini", "mini-auto", "mini-reply", "mini-ap");
    if (!noPlace && !expanded) { const label = $("status").textContent; isl.classList.toggle("active", !!label); place(true); }
  }
  function miniPreview(text, auto) {
    voiceMode = "mini"; miniText = text; setState("idle", "");
    showMini("preview", auto);
    $("miniTxt").textContent = text;
    if (auto) {
      // invia subito: la barra verde si svuota in 2 secondi, poi il testo viene mangiato e parte (Esc lo ferma)
      $("miniFoot").textContent = T("Esc per fermarla prima che parta");
      const bar = $("miniBar"); bar.style.transition = "none"; bar.style.width = "100%";
      requestAnimationFrame(() => requestAnimationFrame(() => { bar.style.transition = "width 2.2s linear"; bar.style.width = "0%"; }));
      miniT = setTimeout(compactSend, 2300);
    } else {
      $("miniKeys").innerHTML = T("{a} o un tocco della scorciatoia: manda · {b} annulla · tienila premuta per rifare", { a: "<kbd>" + esc(T("Invio")) + "</kbd>", b: "<kbd>Esc</kbd>" });
    }
    // Invio ed Esc presi in prestito per un po' (il focus è nel programma in cui stai lavorando)
    if (B.voiceKeys) { keysOn = true; B.voiceKeys(true); keysT = setTimeout(() => { if (keysOn) { keysOn = false; B.voiceKeys(false); } }, 15000); }
  }
  function compactSend() {
    if (voiceMode !== "mini") return;
    voiceMode = "sending"; clearTimeout(miniT);
    $("miniTxt").classList.add("eaten"); eyes.setState("surprised");
    setTimeout(() => { voiceMode = null; voiceCompact = false; hideMini(); compactRun = true; send(miniText); }, 480);
  }
  function compactCancel() {
    if (voiceMode !== "mini") return;
    voiceMode = null; voiceCompact = false; hideMini();
    setState("idle"); eyes.setState("sad"); setTimeout(() => eyes.state === "sad" && eyes.setState("idle"), 900);
  }
  // via libera nella tacca: descrizione in alto, comando sotto (scorre con la rotellina se è lungo),
  // Invio = una volta, Esc = nega; per leggerlo per bene clicchi sugli occhi e si apre la scheda completa
  function miniApproval(ev) {
    const desc = ev.description || "", cmd = ev.command || ev.pattern_key || "";
    showMini("approval"); setState("approval");
    $("miniQ").textContent = cmd ? desc || T("Iris vuole eseguire questa azione:") : T("Mi serve il via libera");
    const el = $("miniTxt"); el.textContent = cmd || desc; el.classList.toggle("code", !!cmd);
    miniSfuma();
    $("miniKeys").innerHTML = T("{a} una volta · {b} nega · clic sugli occhi per vedere tutto", { a: "<kbd>" + esc(T("Invio")) + "</kbd>", b: "<kbd>Esc</kbd>" });
    if (B.voiceKeys) { keysOn = true; B.voiceKeys(true); keysT = setTimeout(() => { if (keysOn) { keysOn = false; B.voiceKeys(false); } }, 30000); }
  }
  const miniAp = () => mini && mini.kind === "approval";
  // mentre scrive segue la fine del testo, a meno che tu non sia salito con la rotellina a rileggere
  let miniSegui = true;
  function miniReply(text) {
    if (!mini || mini.kind !== "reply") { showMini("reply"); $("miniQ").textContent = T("Tu") + ": " + lastSent; miniSegui = true; }
    const el = $("miniTxt"); el.innerHTML = md(text);
    if (miniSegui) el.scrollTop = el.scrollHeight;
    miniSfuma();
  }
  function miniSfuma() {
    const el = $("miniTxt"), max = el.scrollHeight - el.clientHeight;
    el.classList.toggle("fade-top", el.scrollTop > 2); el.classList.toggle("fade-bot", el.scrollTop < max - 2);
  }
  $("miniTxt").addEventListener("scroll", () => {
    const el = $("miniTxt"); miniSegui = el.scrollTop >= el.scrollHeight - el.clientHeight - 4; miniSfuma();
  });
  $("miniTxt").addEventListener("wheel", (e) => { if (mini && mini.kind !== "preview") e.stopPropagation(); }, { passive: true });
  $("miniOk").onclick = () => (miniAp() ? decide("once") : compactSend()); $("miniNo").onclick = () => (miniAp() ? decide("deny") : compactCancel());
  ["miniOk", "miniNo"].forEach((id) => $(id).addEventListener("pointerdown", (e) => e.stopPropagation()));
  if (B.onVoiceKey) B.onVoiceKey((k) => { if (miniAp()) decide(k === "enter" ? "once" : "deny"); else if (voiceMode === "mini") (k === "enter" ? compactSend() : compactCancel()); });
  document.addEventListener("keydown", (e) => {
    if (miniAp() && (e.key === "Enter" || e.key === "Escape")) { e.preventDefault(); e.stopImmediatePropagation(); decide(e.key === "Enter" ? "once" : "deny"); }
    else if (voiceMode === "mini" && e.key === "Enter") { e.preventDefault(); compactSend(); }
  }, true);

  $("micBtn").onclick = () => (voiceMode === "rec" ? stopVoice() : startVoice(false));
  $("vSend").onclick = () => { const t = $("vText").value; closeVoice(); send(t); };
  $("vCancel").onclick = cancelVoice;
  $("vRedo").onclick = () => { closeVoice(); startVoice(false); };
  $("vText").addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); $("vSend").click(); } });
  B.onPtt((s) => {
    if (miniAp()) return; // mentre aspetta il via libera la scorciatoia non fa partire un'altra domanda
    if (voiceMode === "mini") {
      if (s === "pressed") redoT = setTimeout(() => { redoT = null; voiceMode = null; hideMini(); startVoice(true); }, 300);
      else if (redoT) { clearTimeout(redoT); redoT = null; compactSend(); }
      return;
    }
    if (s === "pressed") startVoice(true); else if (s === "released" && voiceFromPtt) stopVoice();
  });
  B.onOpen(() => (expanded ? collapse(true) : (expand(), setTimeout(() => $("input").focus(), 200))));

  /* ---------- impostazioni ---------- */
  function seg(id, val, onPick) {
    const el = $(id);
    el.querySelectorAll("button").forEach((b) => { b.classList.toggle("on", b.dataset.v === val); b.onclick = () => { seg(id, b.dataset.v, onPick); onPick(b.dataset.v); }; });
    const sec = el.closest("section");
    sec.querySelectorAll("[data-show]").forEach((d) => (d.style.display = d.dataset.show === val ? "" : "none"));
  }
  function fillVoices() {
    const vs = Iris.tts.voices(), sel = $("sVoice");
    const re = Iris.lang === "en" ? /^en/i : /^it/i, it = vs.filter((v) => re.test(v.lang)), rest = vs.filter((v) => !re.test(v.lang));
    sel.innerHTML = `<option value="">${T("Automatica (italiana)")}</option>` + [...it, ...rest].map((v) => `<option value="${esc(v.id)}">${esc(v.name)} · ${esc(v.lang)}</option>`).join("");
    sel.value = settings.tts.voice || "";
  }
  document.addEventListener("iris-voices", () => settings && fillVoices());
  async function refreshModel() {
    try {
      const m = await B.modelStatus();
      $("sModelState").textContent = m.downloaded ? `${T("Scaricato")}${m.gpu ? " · " + m.gpu : ""}` : T("Non ancora scaricato");
      $("sModelState").className = "res" + (m.downloaded ? " ok" : "");
      $("sModelDl").style.display = m.downloaded ? "none" : "";
    } catch (e) { $("sModelState").textContent = String(e); }
  }
  /* voce locale (Piper: sul processore, leggera) */
  let localState = { installed: false };
  async function refreshLocal() {
    try { localState = await B.localStatus(); } catch (e) { localState = { installed: false }; }
    $("lNotInstalled").style.display = localState.installed || localState.installing ? "none" : "";
    $("lInstalled").style.display = localState.installed ? "" : "none";
    $("lProgress").classList.toggle("show", !!localState.installing);
    // i 5 GB della vecchia voce Qwen3-TTS, se sono ancora sul disco
    const old = $("lOld");
    if (localState.old_qwen_mb > 50) {
      old.innerHTML = `<b>${T("C'è ancora la vecchia voce locale")}</b> (Qwen3-TTS): ${T("occupa {g} GB e non serve più.", { g: (localState.old_qwen_mb / 1024).toFixed(1) })}<div class="row2"><button class="btn ok" data-y>${T("Elimina")}</button><button class="btn" data-n>${T("Non ora")}</button></div>`;
      old.classList.add("show");
      old.querySelector("[data-y]").onclick = async () => { old.innerHTML = T("Elimino…"); try { await B.localRemoveOld(); old.classList.remove("show"); } catch (e) { old.textContent = String(e); } };
      old.querySelector("[data-n]").onclick = () => old.classList.remove("show");
    } else old.classList.remove("show");
    if (localState.installed) {
      const vs = (await B.localVoices()).sort((a, b) => (a.lang === Iris.lang ? 0 : 1) - (b.lang === Iris.lang ? 0 : 1)); // prima le voci della lingua scelta
      $("lVoice").innerHTML = vs.map((v) => `<option value="${esc(v.id)}">${esc(v.name)}${v.downloaded ? "" : " · " + T("da scaricare ({mb} MB)", { mb: v.mb })}</option>`).join("");
      const cur = vs.find((v) => v.id === settings.tts.localVoice && v.downloaded) || vs.find((v) => v.downloaded) || vs[0];
      $("lVoice").value = cur ? cur.id : "";
      $("lVoice").onchange = () => {
        const v = vs.find((x) => x.id === $("lVoice").value);
        if (v && !v.downloaded) askConfirm(`<b>${T("Scarico la voce {v}?", { v: esc(v.name.split(" ")[0]) })}</b><ul><li>${T("Dimensione: {mb} MB", { mb: v.mb })}</li></ul>`, () => installLocal(v.id), () => ($("lVoice").value = cur.id));
        else if (v) settings.tts.localVoice = v.id;
      };
      // la voce scelta (per esempio dopo il cambio di lingua) non c'è ancora: si propone di scaricarla
      const want = vs.find((v) => v.id === settings.tts.localVoice);
      if (want && !want.downloaded && !localState.installing) { $("lVoice").value = want.id; $("lVoice").onchange(); }
      showSpeed();
    }
  }
  // quanto è veloce la voce sul PC: se il calcolo è più lungo dell'audio, la lettura va a singhiozzo
  async function showSpeed() {
    const el = $("lSpeed"); el.textContent = "";
    if (!B.localHealth) return;
    try {
      const h = await B.localHealth();
      const f = h && h.ultima_frase;
      if (!f || !f.audio_s) { el.textContent = T(h && h.running ? "Voce caricata e pronta." : "Si accende alla prima frase."); return; }
      const k = f.audio_s / Math.max(0.01, f.calcolo_s);
      el.textContent = T("Ultima frase: {c} s di calcolo per {a} s di voce ({k})", { c: f.calcolo_s.toFixed(2), a: f.audio_s.toFixed(1), k: k >= 1 ? T("{k}× più veloce del parlato", { k: k.toFixed(0) }) : T("più lenta del parlato: andrà a singhiozzo") });
    } catch (e) {}
  }
  document.querySelectorAll(".try").forEach((b) => b.addEventListener("click", () => setTimeout(showSpeed, 4000)));
  function askConfirm(html, onYes, onNo) {
    const c = $("lConfirm"); c.innerHTML = html + `<div class="row2"><button class="btn ok" data-y>${T("Scarica")}</button><button class="btn" data-n>${T("Annulla")}</button></div>`;
    c.classList.add("show");
    c.querySelector("[data-y]").onclick = () => { c.classList.remove("show"); onYes(); };
    c.querySelector("[data-n]").onclick = () => { c.classList.remove("show"); onNo && onNo(); };
  }
  async function installLocal(voice) {
    $("lNotInstalled").style.display = "none"; $("lProgress").classList.add("show"); $("lProg").style.width = "0";
    try { await B.localInstall(voice); settings.tts.localVoice = voice; $("lMsg").className = "res ok"; }
    catch (e) { $("lMsg").className = "res err"; $("lMsg").textContent = String(e); if (!localState.installed) $("lNotInstalled").style.display = ""; return; }
    setTimeout(() => $("lProgress").classList.remove("show"), 1500);
    await refreshLocal();
  }
  B.onLocalInstall((p) => { $("lMsg").className = "res"; $("lMsg").textContent = p.msg || ""; if (p.frac != null) $("lProg").style.width = Math.round(p.frac * 100) + "%"; });
  $("lInstall").onclick = () => askConfirm(
    `<b>${T("Scarico la voce locale?")}</b><ul><li>${T("Dimensione: circa 85 MB (programma Piper 22 MB + voce {v} 61 MB)", { v: Iris.lang === "en" ? "Lessac" : "Paola" })}</li><li>${T("Gira sul processore: va bene anche su PC poco potenti, niente scheda video")}</li><li>${T("Si installa nella cartella dell'app, non tocca il resto del PC")}</li></ul>`,
    () => installLocal(Iris.lang === "en" ? "lessac" : "paola"));

  function openSettings() {
    const s = settings;
    segnaVisto(); // la versione nuova l'hai vista: il pallino sull'icona sparisce
    setSnap = JSON.parse(JSON.stringify(settings)); markDirty(false); // per "Annulla": com'era all'apertura
    $("sZoom").value = String(zoom()); $("sLang").value = Iris.lang;
    fillCoding(s); showCodingSet(false);
    const vol = Math.round((s.tts.volume != null ? s.tts.volume : 1) * 100); $("sVol").value = vol; $("sVolVal").textContent = vol + "%";
    $("sUrl").value = s.hermesUrl || ""; $("sKey").value = ""; $("sKey").placeholder = T(s.hasHermesKey ? "•••••••• salvata (scrivi per cambiarla)" : "incolla la chiave");
    seg("sSttMode", s.stt.mode, (v) => (s.stt.mode = v));
    $("sModel").value = s.stt.model; $("sUnload").value = String(s.stt.unloadMinutes);
    $("sSttType").value = s.stt.serverType; $("sSttUrl").value = s.stt.serverUrl || ""; $("sSttKey").value = ""; $("sSttKey").placeholder = s.stt.hasServerKey ? T("•••••••• salvata") : "";
    $("sNoPreview").checked = !!s.stt.sendWithoutPreview; $("sCompact").checked = s.stt.compact !== false; $("sWake").checked = !!s.stt.wake;
    $("sTtsAuto").checked = !!s.tts.auto; $("sChime").checked = !!s.tts.chime;
    seg("sTtsEngine", s.tts.engine, (v) => { s.tts.engine = v; if (v === "local") refreshLocal(); });
    $("lUnload").value = String(s.tts.unloadMinutes != null ? s.tts.unloadMinutes : 10);
    if (s.tts.engine === "local") refreshLocal();
    fillVoices();
    $("sTtsUrl").value = s.tts.serverUrl || ""; $("sTtsVoice").value = s.tts.serverVoice || ""; $("sTtsKey").value = ""; $("sTtsKey").placeholder = s.tts.hasServerKey ? T("•••••••• salvata") : "";
    $("sRate").value = s.tts.rate || 1;
    $("sPtt").value = s.shortcuts.ptt; $("sOpen").value = s.shortcuts.open;
    $("sAutostart").checked = !!s.autostart; $("sDebug").checked = !!s.debug;
    $("sTtsRes").textContent = ""; $("sLog").classList.remove("show");
    $("sOpenWhen").value = s.island.open === "click" ? "click" : String(s.island.openDelay != null ? s.island.openDelay : 1000);
    if (!$("sOpenWhen").value) $("sOpenWhen").value = "1000";
    $("sCloseAfter").value = String(s.island.closeDelay || 1500); if (!$("sCloseAfter").value) $("sCloseAfter").value = "1500";
    $("sFollow").checked = !!s.island.follow;
    { const [d, m] = (s.island.birthday || "").split("/"); $("sBDay").value = d ? String(+d) : ""; $("sBMonth").value = m ? String(+m) : ""; }
    $("sBorder").value = border(); $("sBorderVal").textContent = border() + " px";
    $("sShowArea").checked = isl.classList.contains("show-area");
    $("sTestRes").textContent = ""; refreshModel();
    $("settings").classList.add("show");
  }
  function readSettings() {
    const s = settings;
    // cambiando lingua seguono la trascrizione e la voce locale (se erano quelle dell'altra lingua)
    const lang = $("sLang").value;
    if (lang !== s.language) {
      if (!s.stt.language || s.stt.language === (s.language || Iris.lang)) s.stt.language = lang;
      const en = ["lessac", "ryan"].includes(s.tts.localVoice);
      if (lang === "en" && !en) s.tts.localVoice = "lessac";
      if (lang === "it" && en) s.tts.localVoice = "paola";
      s.language = lang;
    }
    s.hermesUrl = $("sUrl").value.trim().replace(/\/+$/, "");
    s.stt.model = $("sModel").value; s.stt.unloadMinutes = +$("sUnload").value;
    s.stt.serverType = $("sSttType").value; s.stt.serverUrl = $("sSttUrl").value.trim().replace(/\/+$/, "");
    s.stt.sendWithoutPreview = $("sNoPreview").checked; s.stt.compact = $("sCompact").checked; s.stt.wake = $("sWake").checked;
    s.tts.auto = $("sTtsAuto").checked; s.tts.chime = $("sChime").checked; s.tts.voice = $("sVoice").value;
    s.tts.serverUrl = $("sTtsUrl").value.trim().replace(/\/+$/, ""); s.tts.serverVoice = $("sTtsVoice").value.trim(); s.tts.rate = +$("sRate").value;
    if ($("lVoice").value) s.tts.localVoice = $("lVoice").value;
    s.tts.unloadMinutes = +$("lUnload").value;
    s.shortcuts.ptt = $("sPtt").value.trim() || "Ctrl+Alt+Space"; s.shortcuts.open = $("sOpen").value.trim() || "Ctrl+Alt+I";
    s.autostart = $("sAutostart").checked; s.debug = $("sDebug").checked;
    s.coding.enabled = $("sCodingOn").checked; s.coding.llamaUrl = $("cUrl").value.trim().replace(/\/+$/, "");
    s.coding.model = $("cModel").value.trim() || "brain"; s.coding.projectsDir = $("cDir").value.trim();
    s.coding.models = [...$("cModelList").children].map((r) => ({ id: r.dataset.id, name: r.querySelector(".mn").value.trim(), url: r.querySelector(".mu").value.trim().replace(/\/+$/, ""), model: r.querySelector(".mm").value.trim() })).filter((m) => m.url && m.model);
    s.coding.defaultModel = s.coding.models.some((m) => m.id === $("cDefault").value) ? $("cDefault").value : "iris";
    s.island.follow = $("sFollow").checked; if (!s.island.follow) eyes.lookAt(null);
    const ow = $("sOpenWhen").value; s.island.open = ow === "click" ? "click" : "hover"; if (ow !== "click") s.island.openDelay = +ow;
    s.island.closeDelay = +$("sCloseAfter").value;
    const bd = $("sBDay").value, bm = $("sBMonth").value;
    s.island.birthday = bd && bm ? `${bd.padStart(2, "0")}/${bm.padStart(2, "0")}` : "";
    Iris.birthday = s.island.birthday;
    const secrets = {};
    if ($("sKey").value) secrets.hermesKey = $("sKey").value;
    if ($("sSttKey").value) secrets.sttKey = $("sSttKey").value;
    if ($("sTtsKey").value) secrets.ttsKey = $("sTtsKey").value;
    const mk = {}; [...$("cModelList").children].forEach((r) => { const k = r.querySelector(".mk").value.trim(); if (k) mk[r.dataset.id] = k; });
    if (Object.keys(mk).length) secrets.modelKeys = mk;
    return secrets;
  }
  // compleanno: giorno e mese scelti da due tendine
  $("sBDay").innerHTML = `<option value="">${T("giorno")}</option>` + Array.from({ length: 31 }, (_, i) => `<option value="${i + 1}">${i + 1}</option>`).join("");
  $("sBMonth").innerHTML = `<option value="">${T("mese")}</option>` + ["gennaio", "febbraio", "marzo", "aprile", "maggio", "giugno", "luglio", "agosto", "settembre", "ottobre", "novembre", "dicembre"].map((n, i) => `<option value="${i + 1}">${T(n)}</option>`).join("");
  // "?": la spiegazione compare al passaggio del mouse (e il clic non accende l'interruttore)
  const tip = document.createElement("div"); tip.className = "tip"; document.body.appendChild(tip);
  document.addEventListener("mouseover", (e) => {
    const q = e.target.closest && e.target.closest("[data-tip]");
    if (!q) { tip.classList.remove("show"); return; }
    tip.textContent = q.dataset.tip; tip.classList.add("show");
    const r = q.getBoundingClientRect(), box = $("settings").getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
    const x = Math.min(Math.max(box.left + 8, r.left + r.width / 2 - w / 2), box.right - w - 8);
    tip.style.left = x + "px"; tip.style.top = (r.top - h - 6 < box.top + 4 ? r.bottom + 6 : r.top - h - 6) + "px";
  });
  document.addEventListener("click", (e) => { if (e.target.closest && e.target.closest(".q")) e.preventDefault(); }, true);
  // impostazioni: le modifiche valgono solo con Salva. Con modifiche in sospeso l'isola non si richiude da sola;
  // freccia indietro, Annulla, Esc o di nuovo l'icona delle impostazioni le scartano e chiudono.
  let setSnap = null; var setDirty = false;
  /* Scorciatoie: clicchi nel campo e premi la combinazione, si scrive da sola nel formato che capisce il programma
     (per esempio Ctrl+Alt+Space). I nomi dei tasti sono quelli fisici (KeyboardEvent.code), uguali con ogni tastiera. */
  function keyName(code) {
    if (/^Key[A-Z]$/.test(code)) return code.slice(3);
    if (/^Digit[0-9]$/.test(code)) return code.slice(5);
    return code; // Space, F5, ArrowUp, Numpad1, Backquote, Minus…
  }
  document.querySelectorAll("input.keycap").forEach((inp) => {
    let before = "";
    inp.addEventListener("focus", () => { before = inp.value; inp.classList.add("rec"); inp.value = ""; inp.placeholder = "Premi i tasti…"; });
    inp.addEventListener("blur", () => { inp.classList.remove("rec"); if (!inp.value || /\+$/.test(inp.value)) inp.value = before; inp.placeholder = "Clicca e premi i tasti"; });
    inp.addEventListener("keydown", (e) => {
      e.preventDefault(); e.stopPropagation();
      if (e.key === "Escape") { inp.value = before; inp.blur(); return; }
      const mods = [e.ctrlKey && "Ctrl", e.altKey && "Alt", e.shiftKey && "Shift", e.metaKey && "Super"].filter(Boolean);
      const onlyMod = /^(Control|Alt|Shift|Meta|OS)(Left|Right)?$/.test(e.code) || ["Control", "Alt", "Shift", "Meta"].includes(e.key);
      if (onlyMod) { inp.value = mods.length ? mods.join("+") + "+" : ""; return; } // ancora in attesa del tasto finale
      const k = keyName(e.code);
      if (!mods.length && !/^F([1-9]|1[0-9]|2[0-4])$/.test(k)) { inp.value = ""; inp.placeholder = "Serve anche Ctrl, Alt, Shift o Win"; return; }
      inp.value = mods.concat(k).join("+");
      inp.dispatchEvent(new Event("input", { bubbles: true })); // conta come modifica (compare Annulla)
      inp.blur();
    });
  });
  function markDirty(v) { setDirty = !!v; document.querySelector(".set-f").classList.toggle("dirty", setDirty); }
  function closeSettings() {
    if (!$("settings").classList.contains("show")) return;
    if (setDirty && setSnap) {
      const zPrima = zoom();
      settings = JSON.parse(JSON.stringify(setSnap)); // si torna a com'era: anche bordo, volume e dimensione, cambiati dal vivo
      if (zoom() !== zPrima) { applyZoom(); scr = Iris.isTauri ? zs(scr) : pageScreen(); }
      Iris.tts.setVolume(settings.tts.volume != null ? settings.tts.volume : 1);
      place(false); renderTtsBtn();
    }
    markDirty(false);
    $("settings").classList.remove("show"); tip.classList.remove("show");
  }
  $("settings").addEventListener("input", (e) => { if (e.target.closest(".set-body") && e.target.matches("input,select,textarea")) markDirty(true); });
  $("settings").addEventListener("change", (e) => { if (e.target.closest(".set-body") && e.target.matches("input,select,textarea")) markDirty(true); });
  $("settings").addEventListener("click", (e) => { if (e.target.closest(".set-body .seg button")) markDirty(true); });
  $("sUndo").onclick = closeSettings;
  // dopo un salvataggio (Salva, Test, Prova voce) non c'è più niente da annullare
  function saved() { setSnap = JSON.parse(JSON.stringify(settings)); markDirty(false); renderCodingToggle(); Iris.tts.setVolume(settings.tts.volume != null ? settings.tts.volume : 1); }
  // in modalità Coding l'ingranaggio apre direttamente le Impostazioni Coding
  $("setBtn").onclick = () => { if ($("settings").classList.contains("show")) return closeSettings(); openSettings(); if (isl.classList.contains("coding-mode")) showCodingSet(true); };
  // il bordo si vede cambiare subito sulla tacca (si salva lasciando il cursore)
  // Dimensione: si vede subito; la posizione salvata (in px dell'app) si converte, così l'isola resta dov'era
  function setZoom(nz) {
    const oz = zoom(); if (nz === oz) return;
    if (I().x != null) I().x = I().x * oz / nz;
    if (I().y != null) I().y = I().y * oz / nz;
    settings.island.zoom = nz; applyZoom();
    scr = Iris.isTauri ? zs(scr) : pageScreen(); place(false);
  }
  $("sZoom").onchange = () => setZoom(+$("sZoom").value);
  $("sVol").oninput = () => { settings.tts.volume = +$("sVol").value / 100; $("sVolVal").textContent = $("sVol").value + "%"; Iris.tts.setVolume(settings.tts.volume); };
  $("sVol").onchange = () => Iris.tts.chime("reply");
  $("sBorder").oninput = () => { settings.island.border = +$("sBorder").value; $("sBorderVal").textContent = settings.island.border + " px"; place(false); };
  $("sShowArea").onchange = () => isl.classList.toggle("show-area", $("sShowArea").checked);
  $("sIslCenter").onclick = async () => { Object.assign(settings.island, { mode: "top", x: null, y: null, screen: "" }); scr = Iris.isTauri ? zs(await B.screenInfo(null).catch(() => scr)) : scr; place(false); B.saveIsland(settings.island).catch(() => {}); };
  $("setBack").onclick = () => closeSettings();
  $("sSave").onclick = async () => {
    const secrets = readSettings();
    const langPrima = Iris.lang;
    try { await B.saveSettings(settings, secrets); settings = await B.getSettings(); saved();
      if (settings.language !== langPrima) { const u = new URL(location.href); if (u.searchParams.has("lang")) { u.searchParams.set("lang", settings.language); location.replace(u.href); } else location.reload(); return; } // nuova lingua: si ricarica tutta l'interfaccia
      Iris.birthday = settings.island.birthday || ""; renderTtsBtn(); B.saveIsland(settings.island).catch(() => {}); flash($("sSave").lastChild, T("Salvato")); $("sKey").value = ""; checkHealth(); }
    catch (e) { $("sTestRes").textContent = String(e); $("sTestRes").className = "res err"; }
  };
  $("sTest").onclick = async () => {
    const r = $("sTestRes"); r.className = "res"; r.textContent = T("Provo…");
    const secrets = readSettings(); await B.saveSettings(settings, secrets); settings = await B.getSettings(); saved();
    try {
      const t = await B.testHermes();
      if (!t.ok) throw new Error(t.error || T("non risponde"));
      const miss = ["runs", "run_approval", "sessions"].filter((k) => !t.features[k]);
      r.className = "res " + (miss.length ? "err" : "ok");
      r.textContent = miss.length ? T("Raggiungibile, ma mancano: {m} (Hermes da aggiornare)", { m: miss.join(", ") }) : `${T("Collegata")}${t.version ? " · Hermes " + t.version : ""}`;
    } catch (e) { r.className = "res err"; r.textContent = String(e.message || e); }
  };
  $("sModelDl").onclick = async () => { $("sModelDl").disabled = true; document.querySelector(".bar-p").classList.add("show"); try { await B.downloadModel(); } catch (e) { $("sModelState").textContent = String(e); } $("sModelDl").disabled = false; document.querySelector(".bar-p").classList.remove("show"); refreshModel(); };
  B.onModelProgress((p) => ($("sModelProg").style.width = Math.round(p * 100) + "%"));
  document.querySelectorAll(".try").forEach((b) => (b.onclick = tryVoice));
  async function tryVoice() {
    const sec = readSettings(); await B.saveSettings(settings, sec); saved();
    $("sTtsRes").className = "res"; $("sTtsRes").textContent = settings.tts.engine === "local" ? T("Preparo la voce… (la prima volta ci vuole un po')") : "";
    dlog(`prova voce: motore ${settings.tts.engine}`);
    Iris.tts.speak(T("Ciao, sono Iris. Così suona la mia voce."), settings.tts, "try", () => { if ($("sTtsRes").className === "res") $("sTtsRes").textContent = ""; });
  }
  $("sLogOpen").onclick = () => B.openLogs && B.openLogs().catch((e) => { $("sLog").textContent = String(e); $("sLog").classList.add("show"); });
  $("sLogShow").onclick = async () => {
    const box = $("sLog");
    if (box.classList.toggle("show")) {
      try { const t = await B.logTail(); box.textContent = `— Iris (${t.dir}\\iris.log) —\n${t.iris || T("vuoto")}\n\n— ${T("Voce locale")} (voce-locale.log) —\n${t.voce || T("vuoto")}`; box.scrollTop = box.scrollHeight; }
      catch (e) { box.textContent = String(e); }
    }
  };

  /* ---------- versione nuova su GitHub? solo un avviso, si scarica e si installa a mano ---------- */
  /* Senza disturbare: il pallino sull'icona delle impostazioni resta finché non le apri (o clicchi il link),
     poi sparisce per quella versione; in basso, accanto al numero di versione, resta "Nuova versione" cliccabile. */
  let update = null;
  const visto = () => { try { return localStorage.getItem("irisUpdVista") || ""; } catch (e) { return ""; } };
  function segnaVisto() { if (update && update.available) { try { localStorage.setItem("irisUpdVista", update.latest); } catch (e) {} } $("updDot").classList.remove("show"); }
  async function checkUpdate() {
    if (!B.checkUpdate) return;
    try { update = await B.checkUpdate(); } catch (e) { return; }
    const on = !!update.available;
    $("updDot").classList.toggle("show", on && visto() !== update.latest);
    $("newVer").classList.toggle("show", on);
    if (on) $("newVer").textContent = T("Nuova versione {v}", { v: update.latest });
  }
  $("newVer").onclick = () => { segnaVisto(); if (update && update.url) B.openLink(update.url); };
  // Informazioni: versione e collegamenti al repository (licenza, privacy, crediti, codice)
  let info = null;
  (async () => {
    try { info = B.appInfo ? await B.appInfo() : null; } catch (e) {}
    if (info) { $("aboutVer").textContent = info.version; $("verTxt").textContent = T("versione {v}", { v: info.version }); }
    document.querySelectorAll("[data-link]").forEach((b) => (b.onclick = () => info && B.openLink(info.repo + b.dataset.link)));
  })();

  /* ---------- Hermes raggiungibile? ---------- */
  async function checkHealth() {
    let ok = false; try { ok = await B.ping(); } catch (e) { ok = false; }
    if (!ok && reachable) { reachable = false; if (!run && !voiceMode) setState("sleep"); }
    else if (ok && !reachable) { reachable = true; if (isl.dataset.state === "sleep") { setState("idle"); eyes.setState("hello"); setTimeout(() => eyes.state === "hello" && eyes.setState("idle"), 2400); } }
  }

  /* ---------- avvio ---------- */
  (async function init() {
    settings = await B.getSettings();
    // lingua: quella salvata, oppure quella di Windows al primo avvio (e si salva)
    if (!settings.language) { settings.language = Iris.i18n.guess(); if (settings.language === "en") { settings.stt.language = "en"; settings.tts.localVoice = "lessac"; } B.saveSettings(settings, {}).catch(() => {}); }
    Iris.i18n.setLang(settings.language); Iris.i18n.translatePage(document.body);
    if (!settings.island) settings.island = { mode: "top", x: null, y: null, screen: "", open: "hover", openDelay: 1000, closeDelay: 1500, follow: true, birthday: "", border: 6 };
    Iris.birthday = settings.island.birthday || "";
    mineIds = new Set(settings.islandSessions || []); pinIds = new Set(settings.pinnedLocal || []);
    // la Dimensione salvata si applica subito: prima i calcoli la usavano ma la pagina restava a misura normale,
    // e l'isola disegnata non coincideva più con quella che riceve i clic
    if (![0.85, 0.9, 0.95, 1, 1.05, 1.1, 1.2, 1.3].includes(zoom())) settings.island.zoom = 1;
    applyZoom();
    await readScreen();
    renderTtsBtn();
    renderCodingToggle();
    setState("idle");
    await place(false); autoGrow();
    eyes.setState("hello"); setTimeout(() => eyes.state === "hello" && eyes.setState("idle"), 2400);
    // nei giorni speciali (Natale, Halloween, compleanno…) saluta con l'easter egg di stagione
    const sea = Iris.seasonalEggs(new Date());
    if (sea.length) setTimeout(() => { if (eyes.state === "idle" && !expanded) eyes.playEgg(sea[0]); }, 4000);
    Iris.tts.setVolume(settings.tts.volume != null ? settings.tts.volume : 1);
    caricaAnimazioni();
    sorpresa((3 + Math.random() * 7) * 60000); // il primo easter egg a sorpresa tra 3 e 10 minuti
    setInterval(() => { if (!expanded && !drag) readScreen().then(() => place(false)); }, 15000);
    setTimeout(() => warmVoice(true), 3000);
    checkUpdate(); setInterval(checkUpdate, 12 * 3600 * 1000); // ogni 12 ore: nessuna fretta
    checkHealth(); setInterval(checkHealth, 15000);
    if (!settings.hermesUrl || !settings.hasHermesKey) { expand(); openSettings(); }
  })();

  /* ---------- impostazioni: pagina Coding ed esporta/importa ---------- */
  function fillCoding(s) {
    const c = s.coding || {};
    $("sCodingOn").checked = !!c.enabled; $("cUrl").value = c.llamaUrl || ""; $("cModel").value = c.model || "brain"; $("cDir").value = c.projectsDir || "";
    $("cModelList").textContent = ""; (c.models || []).forEach(modelRow); fillDefault(c.defaultModel || "iris");
    $("sCfgRes").textContent = ""; $("sImpBox").hidden = true;
  }
  // modelli in più: una riga per modello (nome, indirizzo, modello, chiave facoltativa)
  function modelRow(m) {
    const r = document.createElement("div"); r.className = "cmod"; r.dataset.id = m.id || Date.now().toString(36) + Math.random().toString(36).slice(2, 5);
    const inp = (cls, ph, v, type) => { const i = document.createElement("input"); i.className = cls; i.placeholder = ph; i.value = v || ""; if (type) i.type = type; i.oninput = () => fillDefault($("cDefault").value); return i; };
    const x = document.createElement("button"); x.className = "ic"; x.title = T("Togli"); x.innerHTML = icon("x");
    x.onclick = () => { r.remove(); fillDefault($("cDefault").value); markDirty(true); };
    r.append(inp("mn", T("Nome (es. Modello grande)"), m.name), x, inp("mu", "https://…/v1", m.url), inp("mm", T("modello"), m.model), inp("mk", m.hasKey ? T("•••••••• salvata") : T("chiave (facoltativa)"), "", "password"));
    $("cModelList").append(r);
  }
  function fillDefault(cur) {
    const sel = $("cDefault"); sel.textContent = "";
    const add = (v, t) => { const o = document.createElement("option"); o.value = v; o.textContent = t; sel.append(o); };
    add("iris", T("Principale ({m})", { m: $("cModel").value.trim() || "brain" }));
    [...$("cModelList").children].forEach((r) => add(r.dataset.id, r.querySelector(".mn").value.trim() || r.querySelector(".mm").value.trim() || T("Senza nome")));
    sel.value = [...sel.options].some((o) => o.value === cur) ? cur : "iris";
  }
  $("cAddModel").onclick = () => { modelRow({}); fillDefault($("cDefault").value); markDirty(true); };
  // impostazioni a schede: una sola pagina, le sezioni si mostrano per scheda (in Coding si apre sulla scheda Coding)
  function showTab(t) {
    $("setTabs").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.t === t));
    $("settings").querySelectorAll(".set-body section[data-tab]").forEach((x) => (x.hidden = x.dataset.tab !== t));
    $("settings").querySelector(".set-body").scrollTop = 0;
    if (t === "coding") ocState();
  }
  function showCodingSet(on) { showTab(on ? "coding" : "hermes"); }
  $("setTabs").querySelectorAll("button").forEach((b) => (b.onclick = () => showTab(b.dataset.t)));
  async function ocState() {
    const st = await B.codingStatus();
    $("cOcState").textContent = st.installed ? T("Versione {v} · scaricato", { v: st.version }) : T("Non ancora scaricato (circa 80 MB)");
    $("cOcInstall").textContent = T(st.installed ? (st.version !== st.wanted ? "Aggiorna" : "Riscarica") : "Scarica");
  }
  $("cTest").onclick = async () => {
    $("cTestRes").textContent = T("Provo…");
    try {
      const r = await B.codingTestLlama($("cUrl").value.trim());
      $("cTestRes").textContent = T("Raggiungibile · modelli: {m}", { m: r.models.join(", ") || "—" });
      const dl = $("cModels"); dl.textContent = ""; r.models.forEach((m) => { const o = document.createElement("option"); o.value = m; dl.append(o); });
    } catch (e) { $("cTestRes").textContent = String(e); }
  };
  B.onOpencodeInstall((p) => { if (p.done) { $("cOcBar").classList.remove("show"); $("cOcInstall").disabled = false; return ocState().then(() => p.error && ($("cOcState").textContent = String(p.error))); } $("cOcBar").classList.add("show"); $("cOcState").textContent = p.msg || ""; if (p.frac != null) $("cOcProg").style.width = Math.round(p.frac * 100) + "%"; });
  $("cOcInstall").onclick = async () => {
    $("cOcInstall").disabled = true;
    await B.codingInstall().catch(() => {}); // fine e errori arrivano con l'evento "done"
  };
  $("sExport").onclick = async () => {
    try { const r = await B.configExport($("sExpKeys").checked, $("sExpProj").checked); $("sCfgRes").textContent = T("Salvato in {p}", { p: r.path }); }
    catch (e) { $("sCfgRes").textContent = String(e); }
  };
  $("sImportBtn").onclick = () => $("sImport").click();
  $("sImport").onchange = async () => {
    const f = $("sImport").files[0]; $("sImport").value = ""; if (!f) return;
    const text = await f.text(), box = $("sImpBox"); box.textContent = "";
    let pv; try { pv = await B.configPreview(text); } catch (e) { $("sCfgRes").textContent = String(e); return; }
    const line = (t) => { const d = document.createElement("div"); d.className = "res"; d.textContent = t; box.append(d); };
    line(T("Hermes: {u}", { u: pv.hermesUrl || "—" })); line(T("llama.cpp: {u}", { u: pv.llamaUrl || "—" })); line(T("Chiavi nel file: {n}", { n: pv.keys }));
    const inputs = (pv.projects || []).map((p) => {
      const l = document.createElement("label"); l.textContent = T("Dov'è «{n}» su questo PC? (vuoto = salta)", { n: p.name });
      const i = document.createElement("input"); i.value = p.path; l.append(i); box.append(l); return [p.name, i];
    });
    const row = document.createElement("div"); row.className = "row2";
    const ok = document.createElement("button"); ok.className = "btn ok"; ok.textContent = T("Importa");
    const no = document.createElement("button"); no.className = "btn"; no.textContent = T("Annulla");
    row.append(ok, no); box.append(row); box.hidden = false;
    no.onclick = () => { box.hidden = true; };
    ok.onclick = async () => {
      const projects = inputs.map(([name, i]) => ({ name, path: i.value.trim() })).filter((p) => p.path);
      try { await B.configImport(text, projects); settings = await B.getSettings(); saved(); openSettings(); $("sCfgRes").textContent = T("Configurazione importata"); }
      catch (e) { $("sCfgRes").textContent = String(e); }
    };
  };

  /* ---------- sezione Coding: selettore Chat / Coding e finestra staccata ---------- */
  let codingMounted = false;
  function setMode(m) {
    const coding = m === "coding";
    $("modeTabs").querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.m === m));
    if (coding === isl.classList.contains("coding-mode")) return;
    const apply = () => {
      isl.classList.toggle("coding-mode", coding);
      EXP = coding ? EXP_CODING : EXP_CHAT;
      $("popBtn").hidden = !coding;
      codTitle();
      if (coding && !codingMounted) { codingMounted = true; Iris.coding.mount($("codingPane"), { layout: "compact" }); }
    };
    if (!expanded) return apply();
    // il contenuto sfuma, l'isola cambia misura (transizione CSS), poi il contenuto nuovo riappare
    isl.classList.add("mode-anim");
    setTimeout(() => { apply(); place(true); setTimeout(() => isl.classList.remove("mode-anim"), 380); }, 130);
  }
  function renderCodingToggle() {
    const on = !!(settings.coding && settings.coding.enabled);
    $("modeTabs").hidden = !on;
    if (!on && isl.classList.contains("coding-mode")) setMode("chat");
    if (on && codingMounted) Iris.coding.reload();
  }
  $("modeTabs").querySelectorAll("button").forEach((b) => (b.onclick = () => setMode(b.dataset.m)));
  function codTitle() { const p = Iris.coding.current(); $("codTitleTxt").textContent = p ? p.split(/[\\/]/).filter(Boolean).pop() : "Coding"; }
  document.addEventListener("iris-coding-project", codTitle);
  // menu ⋯: nuova conversazione, apri in finestra, impostazioni; si chiude scegliendo o cliccando altrove
  // stacca solo la sessione aperta in una finestra sua (una finestra per sessione)
  $("popBtn").onclick = () => { const s = Iris.coding.session(); if (s) B.openCodingWindow(Iris.coding.current(), s).catch((e) => B.log("errore", e)); };
  /* permesso chiesto dall'agente Coding: a isola chiusa si chiede nella tacca allungata (Sì / No), come in Chat;
     a isola aperta, o se lo chiede un altro progetto, si apre il Coding con la scheda completa */
  Iris.coding.onAttention((on, p) => {
    if (on && p && !expanded && !run && !voiceMode) {
      codingAp = true; setMode("coding"); Iris.tts.chime("attention");
      const cmd = (p.patterns && p.patterns.length ? p.patterns.join("\n") : "") || "";
      return miniApproval({ description: T("L'agente Coding vuole usare: {p}", { p: p.permission || "?" }), command: cmd });
    }
    if (on) { codingAp = false; setMode("coding"); setState("approval"); expand(); return; }
    if (codingAp) { codingAp = false; if (miniAp()) hideMini(); }
    if (isl.dataset.state === "approval") setState(Iris.coding.busy ? "thinking" : "idle");
  });
  /* parola di attivazione ("Iris…"): ascolta il programma; qui si mostra e si manda alla sezione giusta.
     "Iris, coding …" va al Coding, "Iris, chat …" alla Chat, altrimenti alla sezione aperta in quel momento */
  if (B.onWake) B.onWake((w) => {
    const busyVoice = voiceMode && voiceMode !== "wake";
    if (w.phase === "listening") { if (run || busyVoice) return; Iris.tts.stop(); voiceMode = "wake"; setState("listening", T("Ti ascolto…")); return; }
    if (voiceMode === "wake") { voiceMode = null; setState("idle"); }
    const text = (w.text || "").trim();
    if (w.phase !== "command" || !text || busyVoice) return;
    const coding = !!(settings.coding && settings.coding.enabled) && (w.target === "coding" || (w.target === "auto" && isl.classList.contains("coding-mode")));
    const go = !!settings.stt.sendWithoutPreview;
    if (coding) { setMode("coding"); expand(); return Iris.coding.prompt(text, go); }
    setMode("chat");
    if (run) return;
    if (!expanded && settings.stt.compact !== false) return miniPreview(text, go);
    expand();
    if (go) return send(text);
    $("input").value = text; autoGrow(); $("input").focus();
  });
  // gli occhi seguono anche il lavoro dell'agente Coding (pensa, usa uno strumento, scrive), come in Chat
  Iris.coding.onActivity((s, tool) => {
    if (run || voiceMode || isl.dataset.state === "approval") return; // una risposta della Chat o la voce hanno la precedenza
    clearTimeout(doneTimer);
    if (s === "tool") return setState("tool", T("Uso: {t}", { t: tool || "strumento" }));
    if (s === "replying") return isl.dataset.state !== "replying" && setState("replying");
    setState(s);
    if (s === "done" || s === "error") doneTimer = setTimeout(() => { if (isl.dataset.state === s) setState("idle"); }, s === "done" ? 1500 : 3500);
  });

  /* ---------- animazioni personali (cartella "animazioni", file .json) ---------- */
  let mie = [];
  async function caricaAnimazioni() {
    if (!B.listAnimations) return;
    let r; try { r = await B.listAnimations(); } catch (e) { return; }
    mie = []; let errori = 0;
    for (const f of r.files || []) {
      try {
        if (f.error) throw new Error(f.error);
        mie.push(Iris.registerEgg(f.id, JSON.parse(f.text)));
      } catch (e) { errori++; if (B.log) B.log("errore", `animazione ${f.id}.json: ${e.message || e}`); }
    }
    $("aCount").textContent = T("{n} caricate", { n: mie.length }) + (errori ? T(" · {n} con errori (vedi Ultimi errori)", { n: errori }) : "");
    $("aCount").className = "res" + (errori ? " err" : mie.length ? " ok" : "");
  }
  $("aOpen").onclick = () => B.openAnimations && B.openAnimations().catch(() => {});
  $("aReload").onclick = caricaAnimazioni;
  $("aTry").onclick = () => {
    if (!mie.length) return ($("aCount").textContent = T("Nessuna animazione nella cartella"));
    let i = 0; const una = () => { if (i >= mie.length) return; const id = mie[i++]; eyes.playEgg(id); setTimeout(una, Iris.EGGS[id].dur + 800); }; una();
  };

  /* ---------- easter egg a sorpresa ----------
     Un timer casuale: il prossimo arriva tra 5 e 40 minuti, ogni volta diverso (a volte dopo poco, a volte dopo
     mezz'ora e più). Parte solo se l'isola è chiusa e ferma; se in quel momento è occupata, riprova dopo 30 secondi. */
  let lastEgg = null;
  function sorpresa(ms) {
    setTimeout(() => {
      const libera = !expanded && !drag && eyes.state === "idle" && !eyes.egg && !document.hidden;
      if (!libera) return sorpresa(30000);
      lastEgg = Iris.pickEgg(lastEgg);
      dlog(`easter egg a sorpresa: ${lastEgg}`);
      eyes.playEgg(lastEgg);
      sorpresa((5 + Math.random() * 35) * 60000);
    }, ms);
  }

  /* ---------- solo demo nel browser ---------- */
  if (!Iris.isTauri) {
    document.body.classList.add("demo");
    const bar = $("demoBar");
    bar.innerHTML = `<b>Demo</b>
      <button id="dOpen">Apri / chiudi</button>
      <button id="dPtt">Tieni premuto: parla</button>
      <button id="dAsk">Chiedi il meteo</button>
      <button id="dBudget">Azione con via libera</button>
      <button id="dSleep">Hermes irraggiungibile</button>
      <button id="dEgg">Easter egg</button>
      <button id="dSet">Impostazioni</button>`;
    $("dOpen").onclick = () => (expanded ? collapse(true) : expand());
    $("dPtt").onmousedown = () => Iris.mock._ptt(true);
    $("dPtt").onmouseup = $("dPtt").onmouseleave = () => voiceFromPtt && voiceMode === "rec" && Iris.mock._ptt(false);
    $("dAsk").onclick = () => { expand(); setTimeout(() => send(T("Che tempo fa domani a Roma?")), 300); };
    $("dBudget").onclick = () => { expand(); setTimeout(() => send(T("Segna nel budget la bolletta della luce")), 300); };
    $("dSleep").onclick = () => { reachable ? ((reachable = false), setState("sleep")) : ((reachable = true), setState("idle")); };
    let eggN = 0; const eggs = Object.keys(Iris.EGGS).filter((k) => !["solletico", "giramento"].includes(k));
    $("dEgg").onclick = () => { collapse(true); eyes.playEgg(eggs[eggN++ % eggs.length]); };
    $("dSet").onclick = () => { expand(); setTimeout(openSettings, 250); };
  }
})();
