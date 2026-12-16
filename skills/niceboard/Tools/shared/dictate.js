/* nb-dictate */
// Dictation: a microphone beside a text box. It records, sends the clip to the board's own live server, and puts the text in the
// box at the caret, never sending it (demo#716). The page talks to /live/transcribe and to nothing else. The engine is
// faster-whisper on this machine (Tools/transcribe.ts) unless the board's dictation setting names ElevenLabs Scribe: that is an
// explicit pick in the right-click menu, remembered per board, and while it holds the page says the clip leaves the machine.
//
//   NB.dictate.config({ file, key, ephemeral })   the board: its live file name, its storage key, whether the page keeps nothing
//   NB.dictate.mount(textarea, opts)              gives a box its microphone; idempotent; returns { toggle, state, destroy }
//     opts.clock   { now, setTimeout, clearTimeout, setInterval, clearInterval }: a test's clock
//     the module calls the global fetch itself, with the literal path Live.ts's base rewrite finds; a test stubs the global
//   NB.dictate.scan(root)                         mounts every Threads reply box (textarea.thr-in) under root
//   NB.dictate.LIMITS                             { max: 120, warn: 15 }
//
// Keys, in a box that has the focus:
//   Ctrl+Shift+Space           toggles the microphone, the same as the button.
//   Space alone always types a space: there is no push-to-talk (it fired while the reader typed, even at 3 s).
// The button toggles: press to start, press to stop. At 120 s it stops by itself and transcribes; its timer turns amber in the last 15 s.
// FR | EN is the language spoken: the page's by default, remembered per board. The engine is local by default for every board;
// Scribe is only ever the board's own explicit choice. Every browser API is guarded: where the microphone,
// MediaRecorder or localStorage is missing, the box works as before.
;(function (root) {
  "use strict"
  var LIMITS = { max: 120, warn: 15 }
  var TEXT = {
    en: { mic: "Dictate (Ctrl+Shift+Space)", stop: "Stop and transcribe", work: "Transcribing…", lang: "Language spoken: ", other: " (click to switch)",
      model: "Speech model", menu: "right-click: speech model and engine", engine: "Speech engine", local: "Local (stays on this machine)",
      scribe: "ElevenLabs Scribe (the clip leaves this machine)", micScribe: "Dictate with ElevenLabs Scribe: the clip leaves this machine (Ctrl+Shift+Space)",
      scribeOn: "Dictation now goes to ElevenLabs Scribe: each clip leaves this machine.", localOn: "Dictation is local again: nothing leaves this machine.",
      cloud: "Scribe", cloudTitle: "ElevenLabs Scribe: the clip leaves this machine", checking: "Checking the speech engine…", offline: "The live server is not answering: dictation needs it.", unsupported: "This browser cannot record audio here.",
      denied: "Microphone refused: allow it for this page in the browser's site settings, then try again.", nomic: "No microphone found.", micfail: "The microphone could not start.",
      empty: "Nothing was heard.", failed: "Transcription failed: ", kept: " The recording is kept in ", stops: "stops at " },
    fr: { mic: "Dicter (Ctrl+Maj+Espace)", stop: "Arrêter et transcrire", work: "Transcription…", lang: "Langue parlée : ", other: " (cliquer pour changer)",
      model: "Modèle vocal", menu: "clic droit : modèle vocal et moteur", engine: "Moteur vocal", local: "Local (reste sur cette machine)",
      scribe: "ElevenLabs Scribe (l'extrait quitte cette machine)", micScribe: "Dicter avec ElevenLabs Scribe : l'extrait quitte cette machine (Ctrl+Maj+Espace)",
      scribeOn: "La dictée passe maintenant par ElevenLabs Scribe : chaque extrait quitte cette machine.", localOn: "La dictée est de nouveau locale : rien ne quitte cette machine.",
      cloud: "Scribe", cloudTitle: "ElevenLabs Scribe : l'extrait quitte cette machine", checking: "Vérification du moteur vocal…", offline: "Le serveur live ne répond pas : la dictée en a besoin.", unsupported: "Ce navigateur ne peut pas enregistrer le son ici.",
      denied: "Micro refusé : autorisez-le pour cette page dans les réglages du site du navigateur, puis réessayez.", nomic: "Aucun micro trouvé.", micfail: "Le micro n'a pas pu démarrer.",
      empty: "Rien n'a été entendu.", failed: "La transcription a échoué : ", kept: " L'enregistrement est gardé dans ", stops: "s'arrête à " }
  }
  // The look: the microphone and the FR | EN switch are
  // bordered buttons of one height, side by side, with a hover and a visible focus; the switch shows both values with the spoken
  // one filled. In the chat's composer they make one row at the foot of Send's column, level with the box's bottom edge, and Send
  // takes the rest of the column's height, so the column holds no empty space. Every colour is a theme token.
  var CSS = ".nb-dict{--nb-dict-h:1.9rem;position:relative;display:flex;gap:.3rem;align-items:center;margin:.15rem 0 0;font:600 .72rem/1 system-ui,sans-serif}" +
    ".nb-dict-col{display:flex;flex-direction:column;justify-content:space-between;gap:.4rem;align-self:stretch;flex:none;min-width:5.6rem}" +
    "#liveChat .nb-dict-col>[type=submit],.nb-dict-col>[type=submit]{flex:1 1 auto;min-height:2.4rem;max-height:4.5rem;align-self:stretch}" +
    ".nb-dict-col .nb-dict{position:static;margin:0;justify-content:space-between}.nb-dict-col .nb-dict-lang{flex:1}" +
    ".thr-acts .nb-dict{--nb-dict-h:1.6rem;margin:0;align-self:center}" +
    ".nb-dict:not([data-state=idle]) .nb-dict-lang{display:none}.nb-dict:not([data-state=idle]) .nb-dict-mic{flex:1}" +
    ".nb-dict button{font:inherit;cursor:pointer;border-radius:6px;transition:border-color .12s,background-color .12s,color .12s}" +
    ".nb-dict-mic,.nb-dict-lang{box-sizing:border-box;height:var(--nb-dict-h);border:1px solid var(--line,#444);background:var(--panel,#1b1b1b);color:var(--ink,#eee)}" +
    ".nb-dict button:hover:not([disabled]){border-color:var(--accent,#c9a227)}.nb-dict-mic:hover:not([disabled]){color:var(--accent,#c9a227)}" +
    ".nb-dict button:focus-visible{outline:2px solid var(--accent,#c9a227);outline-offset:1px}" +
    ".nb-dict-mic{display:inline-flex;align-items:center;justify-content:center;gap:.3rem;min-width:var(--nb-dict-h);padding:0 .3rem}" +
    ".nb-dict-mic svg{width:1rem;height:1rem;flex:none}.nb-dict-mic[disabled]{opacity:.45;cursor:not-allowed}" +
    ".nb-dict-lang{display:inline-flex;align-items:stretch;padding:2px;gap:2px;letter-spacing:.05em}" +
    ".nb-dict-v{flex:1;display:inline-flex;align-items:center;justify-content:center;padding:0 .35rem;border-radius:4px;color:color-mix(in srgb,var(--dim,#999) 70%,var(--ink,#eee))}" +
    ".nb-dict-v.on{background:var(--accent,#c9a227);color:var(--bg,#111)}" +
    ".nb-dict-lang:hover .nb-dict-v:not(.on){color:var(--ink,#eee)}" +
    ".nb-dict-cloud{padding:0 .3rem;font-weight:600;color:color-mix(in srgb,var(--warn,#e0a100) 55%,var(--ink,#eee))}.nb-dict-cloud[hidden]{display:none}" +
    ".nb-dict-t{font-variant-numeric:tabular-nums}.nb-dict-t:empty{display:none}" +
    ".nb-dict[data-state=recording] .nb-dict-mic{border-color:var(--bad,#e5534b);color:color-mix(in srgb,var(--bad,#e5534b) 75%,var(--ink,#eee));background:color-mix(in srgb,var(--bad,#e5534b) 14%,var(--panel,#1b1b1b))}" +
    ".nb-dict[data-state=recording] .nb-dict-mic svg{animation:nbDictPulse 1.2s ease-in-out infinite}" +
    ".nb-dict[data-state=recording].warn .nb-dict-mic{border-color:var(--warn,#e0a100);color:color-mix(in srgb,var(--warn,#e0a100) 65%,var(--ink,#eee));background:color-mix(in srgb,var(--warn,#e0a100) 16%,var(--panel,#1b1b1b))}" +
    ".nb-dict[data-state=transcribing] .nb-dict-mic{cursor:progress;border-color:var(--accent,#c9a227);color:var(--accent,#c9a227)}" +
    ".nb-dict[data-state=transcribing] .nb-dict-mic::after{content:\"\";width:.7rem;height:.7rem;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:nbDictSpin .8s linear infinite}" +
    ".nb-dict-msg{flex:1 1 100%;margin:0;padding:.35rem .5rem;border:1px solid var(--line,#444);border-left:3px solid var(--warn,#e0a100);border-radius:4px;background:var(--panel,#1b1b1b);color:var(--ink,#eee);font-size:.8rem;font-weight:400;line-height:1.35}" +
    ".nb-dict-msg[hidden]{display:none}" +
    "#liveChat .nb-dict-msg{position:absolute;left:.9rem;right:.9rem;bottom:100%;margin:0 0 .25rem;box-shadow:0 -6px 18px rgba(0,0,0,.35)}#liveChat .nb-dict-menu{left:auto;right:.9rem}" +
    ".nb-dict-menu{font-weight:400;position:absolute;left:0;bottom:100%;z-index:5;min-width:7rem;margin:0 0 .25rem;padding:.2rem;display:flex;flex-direction:column;border:1px solid var(--line,#444);border-radius:6px;background:var(--panel,#1b1b1b);box-shadow:0 -6px 18px rgba(0,0,0,.35)}" +
    ".nb-dict-menu[hidden]{display:none}.nb-dict-menu p{margin:0;padding:.2rem .5rem;color:var(--dim,#999)}" +
    ".nb-dict-menu button{text-align:left;padding:.3rem .5rem;border:0;background:none;color:var(--ink,#eee)}.nb-dict-menu button:hover{background:color-mix(in srgb,var(--ink,#eee) 10%,transparent)}.nb-dict-menu button[aria-checked=true]{color:var(--accent,#c9a227);font-weight:600}" +
    "@keyframes nbDictPulse{0%,100%{opacity:1}50%{opacity:.35}}@keyframes nbDictSpin{to{transform:rotate(360deg)}}" +
    "@media (prefers-reduced-motion:reduce){.nb-dict *{animation:none!important}}"
  var MIC = '<svg viewBox="0 0 16 16" aria-hidden="true"><rect x="5.5" y="1.5" width="5" height="8" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M3 7.5a5 5 0 0 0 10 0M8 12.5v2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>'

  var cfg = { file: "", key: "", ephemeral: false }
  function config(o) { for (var k in o) cfg[k] = o[k] }
  function fileName() { return cfg.file || root.BRAINSTORM_LIVE_FILE || "" }
  function boardKey() { return cfg.key || root.BRAINSTORM_KEY || (root.location ? root.location.pathname : "") }
  function store() { try { return root.localStorage || null } catch (e) { return null } }
  function recall(field) { if (cfg.ephemeral) return null; try { return store().getItem(boardKey() + ":" + field) } catch (e) { return null } }
  function remember(field, v) { if (cfg.ephemeral) return; try { store().setItem(boardKey() + ":" + field, v) } catch (e) {} }

  // the page's language: html lang, else body data-lang, else en
  function pageLang() {
    var d = root.document, l = (d.documentElement && d.documentElement.lang) || (d.body && d.body.getAttribute("data-lang")) || "en"
    return /^fr/i.test(l) ? "fr" : "en"
  }
  function T() { return TEXT[pageLang()] }

  // the language spoken, the model and the engine: one setting per board, shared by every box of the page
  var settings = { lang: null, model: null, engine: null }, listeners = []
  function lang() { if (!settings.lang) { var s = recall("dictlang"); settings.lang = s === "fr" || s === "en" ? s : pageLang() } return settings.lang }
  function model() { if (!settings.model) settings.model = recall("dictmodel") || "small"; return settings.model }
  // local unless this board's setting says scribe, in those exact letters: anything else, or nothing, is local
  function engine() { if (!settings.engine) settings.engine = recall("dictengine") === "scribe" ? "scribe" : "local"; return settings.engine }
  function changed() { listeners = listeners.filter(function (f) { return f() }) }

  // the probe: asked once per engine and model, shared by every box
  var probes = {}
  function probe(m, en) {
    var k = en + "|" + m
    if (probes[k]) return probes[k]
    probes[k] = fetch("/live/transcribe?f=" + encodeURIComponent(fileName()) + "&model=" + encodeURIComponent(m) + "&engine=" + encodeURIComponent(en), { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error(r.status); return r.json() })
      .catch(function () { delete probes[k]; return { ok: false, reason: T().offline, models: [], offline: true } })
    return probes[k]
  }

  function realClock() { return { now: function () { return Date.now() }, setTimeout: root.setTimeout.bind(root), clearTimeout: root.clearTimeout.bind(root), setInterval: root.setInterval.bind(root), clearInterval: root.clearInterval.bind(root) } }
  function mmss(s) { s = Math.max(0, Math.floor(s)); return Math.floor(s / 60) + ":" + (s % 60 < 10 ? "0" : "") + (s % 60) }

  function mount(ta, opts) {
    if (!ta || ta.__dictate) return ta && ta.__dictate
    opts = opts || {}
    var doc = ta.ownerDocument, clock = opts.clock || realClock()
    var nav = root.navigator, state = "idle", mode = null, rec = null, stream = null, chunks = [], t0 = 0, tick = null, cap = null, msgTimer = null
    var pendingStop = false, saved = null, home = null, info = { ok: false, reason: T().checking, models: [] }, gone = false
    css(doc)

    var bar = doc.createElement("div"); bar.className = "nb-dict"; bar.setAttribute("data-state", "idle")
    var btn = doc.createElement("button"); btn.type = "button"; btn.className = "nb-dict-mic"; btn.innerHTML = MIC + '<span class="nb-dict-t"></span>'
    btn.setAttribute("aria-pressed", "false")
    var timer = btn.querySelector(".nb-dict-t")
    var lb = doc.createElement("button"); lb.type = "button"; lb.className = "nb-dict-lang"
    var menu = doc.createElement("div"); menu.className = "nb-dict-menu"; menu.setAttribute("role", "menu"); menu.hidden = true
    var msg = doc.createElement("p"); msg.className = "nb-dict-msg"; msg.setAttribute("role", "status"); msg.hidden = true
    // while Scribe is the engine, a plain word beside the microphone says so, its tooltip says the clip leaves the machine
    var cloud = doc.createElement("span"); cloud.className = "nb-dict-cloud"; cloud.hidden = true
    bar.appendChild(btn); bar.appendChild(cloud); bar.appendChild(lb); bar.appendChild(menu); bar.appendChild(msg)
    place(ta, bar)
    // pressing the button must not take the caret out of the box the words are going to
    btn.addEventListener("mousedown", function (e) { e.preventDefault() })
    lb.addEventListener("mousedown", function (e) { e.preventDefault() })

    function usable() { return !gone && info.ok && supported() }
    function supported() { return !!(root.MediaRecorder && nav && nav.mediaDevices && nav.mediaDevices.getUserMedia) }

    function say(text) {
      msg.textContent = text; msg.hidden = !text
      if (msgTimer) clock.clearTimeout(msgTimer)
      msgTimer = text ? clock.setTimeout(function () { msg.hidden = true }, 12000) : null
    }
    function render() {
      var t = T(), recording = state === "recording"
      bar.setAttribute("data-state", state)
      btn.setAttribute("aria-pressed", String(recording))
      btn.setAttribute("aria-busy", String(state === "transcribing"))
      btn.disabled = !info.ok || !supported()
      var scribe = engine() === "scribe"
      var label = recording ? t.stop : state === "transcribing" ? t.work : !info.ok ? info.reason : !supported() ? t.unsupported : (scribe ? t.micScribe : t.mic) + (choices() ? " · " + t.menu : "")
      btn.title = label; btn.setAttribute("aria-label", label)
      var l = lang()
      lb.innerHTML = ["fr", "en"].map(function (v) { return '<span class="nb-dict-v' + (v === l ? " on" : "") + '" aria-hidden="true">' + v.toUpperCase() + "</span>" }).join("")
      lb.title = t.lang + l.toUpperCase() + t.other; lb.setAttribute("aria-label", lb.title)
      if (!recording) { timer.textContent = ""; bar.classList.remove("warn") }
      bar.setAttribute("data-engine", engine())
      cloud.hidden = !scribe; cloud.textContent = t.cloud; cloud.title = t.cloudTitle
    }
    // the setting has something to choose: more than one model cached, or a server that offers the engines
    function offersEngines() { return !!(info.engines && info.engines.scribe) }
    function choices() { return (info.models || []).length > 1 || offersEngines() }
    listeners.push(function () {
      if (gone || !doc.contains(bar)) return false
      // the engine or the model changed in another box: this one asks the probe of the new setting
      if (info.engine && info.engine !== engine()) probe(model(), engine()).then(function (p) { info = p; render() })
      render(); return true
    })
    lb.addEventListener("click", function () { settings.lang = lang() === "fr" ? "en" : "fr"; remember("dictlang", settings.lang); changed() })
    // the dictation setting is a small menu on the microphone (right-click), per board: the engine when the server offers engines
    // (local, or ElevenLabs Scribe, which says the clip leaves the machine), and the model when more than one is cached
    function closeMenu() { menu.hidden = true; doc.removeEventListener("click", away, true) }
    function away(e) { if (!menu.contains(e.target)) closeMenu() }
    btn.addEventListener("contextmenu", function (e) {
      var ms = info.models || [], t = T()
      if (!choices()) return
      e.preventDefault()
      var html = ""
      if (offersEngines()) {
        var en = info.engines
        html += "<p>" + t.engine + "</p>" + ["local", "scribe"].map(function (x) {
          var a = en[x] || { ok: false }, why = a.ok ? "" : ' disabled title="' + esc(a.reason || "") + '"'
          return '<button type="button" role="menuitemradio" aria-checked="' + (x === engine()) + '" data-e="' + x + '"' + why + ">" + esc(t[x]) + "</button>"
        }).join("")
      }
      if (ms.length > 1) html += "<p>" + t.model + "</p>" + ms.map(function (m) { return '<button type="button" role="menuitemradio" aria-checked="' + (m === model()) + '" data-m="' + esc(m) + '">' + esc(m) + "</button>" }).join("")
      menu.innerHTML = html
      menu.hidden = false
      doc.addEventListener("click", away, true)
    })
    menu.addEventListener("keydown", function (e) { if (e.key === "Escape") { e.stopPropagation(); closeMenu(); btn.focus() } })
    menu.addEventListener("click", function (e) {
      var b = e.target.closest && e.target.closest("[data-m],[data-e]")
      if (!b || b.disabled) return
      var picked = null
      if (b.hasAttribute("data-e")) {
        // choosing Scribe is this click and nothing else; the page says, in words, where the clip now goes
        var x = b.getAttribute("data-e") === "scribe" ? "scribe" : "local"
        if (x !== engine()) picked = x === "scribe" ? T().scribeOn : T().localOn
        settings.engine = x; remember("dictengine", x)
      } else { settings.model = b.getAttribute("data-m"); remember("dictmodel", settings.model) }
      closeMenu()
      probe(model(), engine()).then(function (p) { info = p; render(); changed(); if (!p.ok) say(p.reason); else if (picked) say(picked) })
    })
    probe(model(), engine()).then(function (p) { info = p; render(); if (!p.ok && p.offline) say(p.reason) })
    render()

    // ── recording
    function caret() { var s = ta.selectionStart, e = ta.selectionEnd; return typeof s === "number" ? { s: s, e: typeof e === "number" ? e : s } : { s: ta.value.length, e: ta.value.length } }
    function start(how) {
      if (state !== "idle" || !usable()) return
      state = "starting"; mode = how; pendingStop = false; saved = caret(); say("")
      // where this box lives, when it is a Threads reply box: the thread's wrapper holds its anchor, its parent outlives a redraw
      var wrap = ta.closest && ta.closest("[data-thr]")
      home = wrap && wrap.parentNode ? { root: wrap.parentNode, anchor: wrap.getAttribute("data-thr") } : null
      nav.mediaDevices.getUserMedia({ audio: true }).then(function (s) {
        stream = s
        root.addEventListener("pagehide", release)
        // released before the microphone was ready (a permission prompt took the time): nothing was said
        if (pendingStop || gone) { release(); state = "idle"; mode = null; render(); return }
        chunks = []
        var o = { audioBitsPerSecond: 32000 }, Recorder = root.MediaRecorder
        // the clip's weight is the route's 2 MB cap: 120 s at 32 kbps is 480 KB
        var type = ["audio/webm;codecs=opus", "audio/ogg;codecs=opus", "audio/mp4"].filter(function (m) { return Recorder.isTypeSupported && Recorder.isTypeSupported(m) })[0]
        if (type) o.mimeType = type
        rec = new Recorder(s, o)
        rec.ondataavailable = function (e) { if (e.data && e.data.size) chunks.push(e.data) }
        rec.onstop = function () { var type = rec.mimeType || "audio/webm"; release(); finish(new root.Blob(chunks, { type: type })) }
        rec.start()
        t0 = clock.now(); state = "recording"; render(); paintTimer()
        tick = clock.setInterval(paintTimer, 250)
        cap = clock.setTimeout(function () { stop() }, LIMITS.max * 1000)
      }, function (err) {
        state = "idle"; mode = null; render()
        var n = err && err.name, t = T()
        say(n === "NotAllowedError" || n === "SecurityError" ? t.denied : n === "NotFoundError" || n === "OverconstrainedError" ? t.nomic : t.micfail)
      })
    }
    function paintTimer() {
      var s = (clock.now() - t0) / 1000
      timer.textContent = mmss(s)
      timer.title = T().stops + mmss(LIMITS.max)
      bar.classList.toggle("warn", s >= LIMITS.max - LIMITS.warn)
    }
    function release() { root.removeEventListener("pagehide", release); if (stream) { try { stream.getTracks().forEach(function (t) { t.stop() }) } catch (e) {} stream = null } }
    function stop() {
      if (state === "starting") { pendingStop = true; return }
      if (state !== "recording") return
      clock.clearInterval(tick); clock.clearTimeout(cap); tick = cap = null
      state = "transcribing"; mode = null; render()
      try { rec.stop() } catch (e) { release(); state = "idle"; render() }
    }
    function toggle() { if (state === "idle") start("toggle"); else if (state === "recording") stop() }
    // ── the clip goes to the board's own server, the text comes back
    function finish(blob) {
      if (!blob.size) { state = "idle"; render(); say(T().empty); return }
      fetch("/live/transcribe?f=" + encodeURIComponent(fileName()) + "&lang=" + lang() + "&model=" + encodeURIComponent(model()) + "&engine=" + engine(), { method: "POST", headers: { "content-type": blob.type || "audio/webm" }, body: blob })
        .then(function (r) { return r.json().catch(function () { return { ok: false, error: "HTTP " + r.status } }) })
        .then(function (j) {
          state = "idle"; render()
          if (j && j.ok) { if (!j.text) say(T().empty); else insert(j.text); return }
          say(T().failed + ((j && j.error) || "?") + (j && j.kept ? T().kept + j.kept : ""))
        }, function () { state = "idle"; render(); say(T().offline) })
    }
    // the words land where the caret was (or is, if the box has it again), with a space kept between them and their neighbours
    function insert(text) {
      if (!doc.contains(ta)) return rescue(text, home)
      splice(ta, text, doc.activeElement === ta || (ta.__mdlive && doc.activeElement === ta.__mdlive.box) ? caret() : (saved || caret()))
    }

    // ── Ctrl+Shift+Space toggles the microphone; every other key, Space included, types as always
    function onKey(ev) {
      if (ev.isComposing || ev.keyCode === 229 || !usable()) return
      var space = ev.code === "Space" || ev.key === " "
      if (space && ev.ctrlKey && ev.shiftKey && !ev.altKey && !ev.metaKey) { ev.preventDefault(); ev.stopPropagation(); if (!ev.repeat) toggle() }
    }
    ta.__dictate = {
      toggle: toggle,
      state: function () { return state },
      // the box is about to be replaced (a Threads redraw): a recording going into it is stopped and dropped, the microphone released
      cancel: function () {
        if (state === "starting") pendingStop = true
        else if (state === "recording") {
          clock.clearInterval(tick); clock.clearTimeout(cap); tick = cap = null
          if (rec) { rec.onstop = null; try { rec.stop() } catch (e) {} }
          release(); state = "idle"; mode = null; render()
        }
      },
      key: onKey,
      destroy: function () { gone = true; clock.clearInterval(tick); clock.clearTimeout(cap); release(); if (bar.parentNode) bar.parentNode.removeChild(bar); delete ta.__dictate }
    }
    btn.addEventListener("click", function () { toggle() })
    keys(doc)
    return ta.__dictate
  }

  // the controls go where the box already has a place for controls, never in a row of their own: under Send in the chat's
  // composer (Send's own column), at the start of a reply box's action row in Threads; anywhere else, just after the box
  function place(ta, bar) {
    var host = ta.parentNode, send = null, acts = null
    Array.prototype.forEach.call(host.children, function (c) {
      if (!send && c.tagName === "BUTTON" && c.type === "submit") send = c
      if (!acts && c.classList && c.classList.contains("thr-acts")) acts = c
    })
    if (send) {
      var col = ta.ownerDocument.createElement("div"); col.className = "nb-dict-col"
      host.insertBefore(col, send); col.appendChild(send); col.appendChild(bar)
    } else if (acts) acts.insertBefore(bar, acts.firstChild)
    else host.insertBefore(bar, ta.nextSibling)
  }

  // the words at a place in a box, with a space kept between them and their neighbours, and `input` fired so the page keeps the draft
  function splice(t, text, at) {
    var v = t.value, s = Math.min(at.s, v.length), e = Math.min(Math.max(at.e, s), v.length)
    var before = v.slice(0, s), after = v.slice(e)
    var put = (before && !/\s$/.test(before) ? " " : "") + text + (after && /^[\p{L}\p{N}]/u.test(after) ? " " : "")
    t.focus()
    t.value = before + put + after
    try { t.setSelectionRange(s + put.length, s + put.length) } catch (x) {}
    t.dispatchEvent(new root.Event("input", { bubbles: true }))
  }

  // The box the words were for was redrawn or removed while they were coming (a transcription takes seconds): they are never dropped.
  // In the new box of the same thread, at its end; else in the thread's own draft, which the page keeps as it keeps a typed one
  // (root.__thr.keep, shared/threads.js); else in localStorage under the board, whatever the page keeps or does not.
  function rescue(text, home) {
    if (home && home.root && home.root.querySelectorAll) {
      var boxes = Array.prototype.filter.call(home.root.querySelectorAll("[data-thr]"), function (w) { return w.getAttribute("data-thr") === home.anchor })
      var box = boxes[0] && boxes[0].querySelector("textarea.thr-in")
      if (box) { splice(box, text, { s: box.value.length, e: box.value.length }); return }
      if (home.root.__thr && home.root.__thr.keep) { home.root.__thr.keep(text); return }
    }
    try { var k = boardKey() + ":dictation:kept", was = root.localStorage.getItem(k); root.localStorage.setItem(k, (was ? was + "\n" : "") + text) } catch (e) {}
  }

  function esc(v) { return String(v).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c] }) }

  function css(doc) {
    if (doc.getElementById("nb-dict-css")) return
    var s = doc.createElement("style"); s.id = "nb-dict-css"; s.textContent = CSS
    ;(doc.head || doc.documentElement).appendChild(s)
  }

  // one pair of key listeners for the whole page: the box that has the focus hears them, however many boxes are mounted
  function ownerOf(el) {
    if (!el || !el.tagName) return null
    if (el.__dictate) return el.__dictate
    var n = el.classList && el.classList.contains("mdlive") ? el.nextElementSibling : null
    return n && n.__dictate ? n.__dictate : null
  }
  function keys(doc) {
    if (doc.__dictateKeys) return
    doc.__dictateKeys = true
    doc.addEventListener("keydown", function (e) { var o = ownerOf(e.target); if (o) o.key(e) }, true)
  }

  function scan(r) {
    if (!r || !r.querySelectorAll) return
    Array.prototype.forEach.call(r.querySelectorAll("textarea.thr-in"), function (t) { mount(t) })
  }

  // cancel(container): every box under it that is recording stops, so a redraw never leaves the microphone open into a detached box
  function cancel(r) {
    if (!r || !r.querySelectorAll) return
    Array.prototype.forEach.call(r.querySelectorAll("textarea"), function (t) { if (t.__dictate) t.__dictate.cancel() })
  }

  var api = { config: config, mount: mount, scan: scan, cancel: cancel, LIMITS: LIMITS }
  if (typeof module !== "undefined" && module.exports) module.exports = api
  if (root && root.document) { root.NB = root.NB || {}; if (!root.NB.dictate) { root.NB.dictate = api; root.setTimeout(function () { scan(root.document) }, 0) } }
})(typeof window !== "undefined" ? window : this);
