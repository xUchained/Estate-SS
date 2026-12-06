/* Estate Pass shell: back-button layers, sheets, drawer, sidebar, notifications, feedback, theme. UI only. */
(function () {
  "use strict";
  const $ = (i) => document.getElementById(i), H = window.EPHooks || {}, root = document.documentElement, body = document.body;
  const reduce = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wide = () => matchMedia("(min-width:900px)").matches;
  const esc = (s) => String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const IC = {
    menu: '<path d="M4 7h16M4 12h16M4 17h10"/>', home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
    qr: '<rect x="4" y="4" width="6" height="6" rx="1"/><rect x="14" y="4" width="6" height="6" rx="1"/><rect x="4" y="14" width="6" height="6" rx="1"/><path d="M14 14h2v2h-2zM18 18h2M14 20h2"/>',
    shield: '<path d="M12 3l8 3v6c0 4.5-3.2 8-8 9-4.8-1-8-4.5-8-9V6z"/><path d="M9 12l2 2 4-4"/>', key: '<circle cx="8" cy="15" r="4"/><path d="M11 12l9-9M16 7l3 3"/>',
    user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c1-4 4-6 8-6s7 2 8 6"/>', bell: '<path d="M6 16v-5a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 21h4"/>',
    chat: '<path d="M4 5h16v11H9l-5 4z"/>', cog: '<circle cx="12" cy="12" r="3"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
    grid: '<rect x="4" y="4" width="7" height="7" rx="2"/><rect x="13" y="4" width="7" height="7" rx="2"/><rect x="4" y="13" width="7" height="7" rx="2"/><rect x="13" y="13" width="7" height="7" rx="2"/>',
    plus: '<path d="M12 5v14M5 12h14"/>', x: '<path d="M6 6l12 12M18 6L6 18"/>', check: '<path d="M5 12l5 5 9-10"/>', cam: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'
  };
  const ico = (n) => `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${IC[n] || ""}</svg>`;
  const empty = (i, t, x) => `<div class="empty"><span class="ei">${ico(i)}</span><b>${t}</b><span class="mute">${x}</span></div>`;
  const NAV = {
    resident: [["home", "Home", "home"], ["security", "Security", "shield"], ["caretaker", "Caretaker", "key"], ["updates", "Updates", "bell"], ["feedback", "Feedback", "chat"], ["settings", "Settings", "cog"]],
    security: [["gate", "Home", "home"], ["resident", "Resident", "user"], ["caretaker", "Caretaker", "key"], ["updates", "Updates", "bell"], ["feedback", "Feedback", "chat"], ["settings", "Settings", "cog"]],
    caretaker: [["overview", "Home", "home"], ["security", "Security", "shield"], ["resident", "Resident", "user"], ["updates", "Updates", "bell"], ["feedback", "Feedback", "chat"], ["settings", "Settings", "cog"]]
  };
  let cfg = {}, role = "", view = "", tt;

  function toast(t) {
    let el = $("toast");
    if (!el) { el = document.createElement("div"); el.id = "toast"; el.setAttribute("role", "status"); el.setAttribute("aria-live", "polite"); document.body.appendChild(el); }
    el.textContent = t; el.classList.add("on"); clearTimeout(tt); tt = setTimeout(() => el.classList.remove("on"), 3200);
  }

  // Layers: the hardware back button or edge swipe closes the top layer first.
  const layers = [], hq = []; let skip = 0, busy = false;
  function pump() {
    if (busy || !hq.length) return;
    if (hq.shift() === "push") { history.pushState({ ep: 1 }, ""); pump(); return; }
    busy = true; skip++; history.back();
    setTimeout(() => { if (busy) { busy = false; skip = Math.max(0, skip - 1); pump(); } }, 500);
  }
  function pushLayer(fn) { layers.push(fn); hq.push("push"); pump(); }
  function dropLayer(fn) { const i = layers.lastIndexOf(fn); if (i < 0) return; layers.splice(i, 1); hq.push("back"); pump(); }
  addEventListener("popstate", () => { if (skip) { skip--; busy = false; pump(); return; } const fn = layers.pop(); if (fn) fn(); });

  // Sheets: bottom sheet on phones, centred dialog from 768px. Focus is trapped and returned.
  const stack = [];
  function sheet(o) {
    const trig = document.activeElement, d = document.createElement("div"), app = $("app");
    d.className = "dlg " + (o.cls || "");
    d.innerHTML = `<div class="sheet" role="dialog" aria-modal="true" aria-label="${esc(o.label || "")}" tabindex="-1">${o.html}</div>`;
    const sh = d.firstChild; let closed = false;
    const api = { el: sh, close(force) { if (closed) return; if (!force && o.dirty && o.dirty()) return discard(api); finish(false); } };
    const layer = () => { if (o.dirty && o.dirty()) { pushLayer(layer); discard(api); } else finish(true); };
    function finish(fromBack) {
      if (closed) return; closed = true;
      stack.splice(stack.indexOf(api), 1);
      const prev = stack[stack.length - 1];
      if (prev) prev.el.inert = false; else { root.classList.remove("sheeted"); if (app) app.inert = false; if ($("bnav")) $("bnav").inert = false; }
      d.classList.add("out"); setTimeout(() => d.remove(), reduce() ? 0 : 450);
      if (!fromBack) dropLayer(layer);
      if (trig && trig.focus && document.contains(trig)) trig.focus();
      if (o.onClose) o.onClose();
    }
    const below = stack[stack.length - 1];
    if (below) below.el.inert = true; else { root.classList.add("sheeted"); if (app) app.inert = true; if ($("bnav")) $("bnav").inert = true; }
    stack.push(api); document.body.appendChild(d); pushLayer(layer);
    d.addEventListener("mousedown", (e) => { if (e.target === d) api.close(); });
    sh.addEventListener("keydown", (e) => {
      if (e.key !== "Tab") return;
      const f = [...sh.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]):not([type=hidden]),textarea:not([disabled]),select:not([disabled])')].filter((x) => x.offsetParent !== null);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { f[f.length - 1].focus(); e.preventDefault(); }
      else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { f[0].focus(); e.preventDefault(); }
    });
    sh.querySelectorAll("[data-x]").forEach((b) => b.addEventListener("click", () => api.close()));
    if (o.onMount) o.onMount(sh, api);
    (sh.querySelector("[autofocus]") || sh).focus({ preventScroll: true });
    return api;
  }
  function discard(parent) {
    sheet({ label: "Discard changes?", cls: "mini", html: `<h2 class="sh-t">Discard changes?</h2><p class="mute">What you typed will be lost.</p><div class="acts"><button type="button" class="btn ghost" data-k>Keep editing</button><button type="button" class="btn bad" data-d>Discard</button></div>`,
      onMount(el, a) { el.querySelector("[data-k]").onclick = () => a.close(true); el.querySelector("[data-d]").onclick = () => { a.close(true); parent.close(true); }; } });
  }

  // Drawer (phone), rail (tablet), persistent sidebar (desktop).
  const drawerLayer = () => { body.classList.remove("drawer"); $("menuBtn").setAttribute("aria-expanded", "false"); $("col").inert = false; $("bnav").inert = false; };
  function openDrawer() {
    if (body.classList.contains("drawer")) return;
    body.classList.add("drawer"); $("menuBtn").setAttribute("aria-expanded", "true"); $("col").inert = true; $("bnav").inert = true; pushLayer(drawerLayer);
    const f = $("snav").querySelector("[aria-current]") || $("snav").querySelector(".nv"); if (f) f.focus();
  }
  function closeDrawer(focus) { if (!body.classList.contains("drawer")) return; drawerLayer(); dropLayer(drawerLayer); if (focus !== false) $("menuBtn").focus(); }
  function menu() {
    if (wide()) { const c = body.classList.toggle("collapsed"); $("menuBtn").setAttribute("aria-expanded", String(!c)); try { localStorage.setItem("ep-side", c ? "1" : "0"); } catch (e) { /* preference only */ } setTimeout(place, 650); }
    else if (body.classList.contains("drawer")) closeDrawer(); else openDrawer();
  }
  function place() { const nav = $("snav"), a = nav && nav.querySelector("[aria-current]"); if (!a) return; nav.style.setProperty("--y", a.offsetTop + "px"); nav.style.setProperty("--h", a.offsetHeight + "px"); }
  function setActive(v) {
    view = v; const nav = $("snav"); if (!nav) return;
    nav.querySelectorAll(".nv").forEach((b) => { if (b.dataset.v === v) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
    place();
  }
  function build(r) {
    if (r === role) return; role = r;
    $("snav").innerHTML = '<i class="ind"></i>' + (NAV[r] || []).map((it, k) => `<button type="button" class="nv" style="--k:${k}" data-v="${it[0]}" aria-label="${it[1]}" title="${it[1]}">${ico(it[2])}<span class="lbl">${it[1]}</span><span class="bdg" hidden></span></button>`).join("");
    setActive(view);
  }
  function badges(o) {
    $("snav").querySelectorAll(".nv").forEach((b) => { const n = o[b.dataset.v] || 0, e = b.querySelector(".bdg"); e.hidden = !n; e.textContent = n > 9 ? "9+" : n; });
  }

  // Notifications: popover on desktop, bottom sheet on phones. Data comes from the stubs in hooks.js.
  const rel = (t) => { const s = Math.round((Date.now() - t) / 1000); if (s < 60) return "Just now"; const m = Math.round(s / 60); if (m < 60) return m + " min ago"; const h = Math.round(m / 60); if (h < 24) return h + " h ago"; return new Date(t).toLocaleDateString([], { day: "numeric", month: "short" }); };
  async function refreshBell() {
    let n = []; try { n = (await H.getNotifications()) || []; } catch (e) { n = []; }
    const u = n.filter((x) => !x.read).length, b = $("bellN"), l = $("bellBtn");
    if (b) { b.hidden = !u; b.textContent = u > 9 ? "9+" : u; }
    if (l) l.setAttribute("aria-label", u ? "Notifications, " + u + " unread" : "Notifications");
    return n;
  }
  async function notes() {
    const n = await refreshBell(), day = new Date().toDateString();
    const today = n.filter((x) => new Date(x.t).toDateString() === day), earlier = n.filter((x) => new Date(x.t).toDateString() !== day);
    const item = (x) => `<button type="button" class="nt${x.read ? "" : " unread"}" data-id="${esc(x.id)}"><span class="ni">${ico(x.icon || "bell")}</span><span class="nb"><b>${esc(x.title)}</b><span class="mute">${esc(x.detail || "")}</span></span><span class="mute nr">${rel(x.t)}</span></button>`;
    const grp = (t, l) => (l.length ? `<p class="gl">${t}</p>${l.map(item).join("")}` : "");
    sheet({ label: "Notifications", cls: matchMedia("(min-width:768px)").matches ? "pop" : "",
      html: `<div class="sh-hd"><b>Notifications</b><button type="button" class="linklike" data-all${n.some((x) => !x.read) ? "" : " disabled"}>Mark all as read</button></div>${n.length ? grp("Today", today) + grp("Earlier", earlier) : empty("bell", "You’re all caught up", "New activity shows up here.")}`,
      onMount(el, api) {
        const all = el.querySelector("[data-all]"); if (all) all.onclick = async () => { await H.markAllRead(); await refreshBell(); api.close(); };
        el.querySelectorAll(".nt").forEach((b) => { b.onclick = async () => { await H.markNotificationRead(b.dataset.id); b.classList.remove("unread"); refreshBell(); }; });
      } });
  }

  // Client-side image resize with EXIF orientation applied.
  async function shrink(file, max, q) {
    let bm;
    try { bm = await createImageBitmap(file, { imageOrientation: "from-image" }); }
    catch (e) { bm = await new Promise((res, rej) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => { URL.revokeObjectURL(u); res(i); }; i.onerror = rej; i.src = u; }); }
    const w0 = bm.width || bm.naturalWidth, h0 = bm.height || bm.naturalHeight, s = Math.min(1, max / Math.max(w0, h0)), c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(w0 * s)); c.height = Math.max(1, Math.round(h0 * s)); c.getContext("2d").drawImage(bm, 0, 0, c.width, c.height);
    return new Promise((res, rej) => c.toBlob((b) => (b ? res(b) : rej(new Error("resize"))), "image/jpeg", q || 0.85));
  }
  const dataUrl = (b) => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(b); });

  const FB_ERR = {
    not_connected: "You are not connected to the estate server. Sign in and try again.",
    network: "Could not reach the server. Check your connection and try again.",
    not_configured: "Feedback email is not set up yet, so your message was not sent. Please tell the estate caretaker.",
    delivery_failed: "Your message could not be emailed, so it was not sent. Please try again in a moment.",
    rate_limited: "Too many messages in a short time. Please wait a few minutes and try again.",
    unauthorized: "Your session has ended. Sign in again, then send your message.",
    forbidden: "Your account cannot send feedback right now.",
    invalid: "Write a message of up to 1000 characters."
  };
  function feedback() {
    let sent = false, ta = null;
    sheet({ label: "Feedback", dirty: () => !sent && !!ta && ta.value.trim() !== "",
      html: `<div class="sh-hd"><b>Feedback</b><button type="button" class="ibtn" data-x aria-label="Close">${ico("x")}</button></div>
      <label class="f" for="fbMsg">Message</label><textarea id="fbMsg" maxlength="1000" rows="5"></textarea>
      <div class="hint"><span id="fbCnt">0</span> / 1000</div>
      <div class="err" id="fbErr" role="alert"></div><button type="button" class="btn full" id="fbSend" disabled>Send</button>`,
      onMount(el, api) {
        ta = el.querySelector("#fbMsg"); const send = el.querySelector("#fbSend"), er = el.querySelector("#fbErr");
        ta.oninput = () => { el.querySelector("#fbCnt").textContent = ta.value.length; send.disabled = !ta.value.trim(); };
        send.onclick = async () => {
          const m = ta.value.trim(); if (!m) return; send.disabled = true; send.textContent = "Sending…"; er.textContent = "";
          try {
            const r = await H.submitFeedback({ message: m });
            if (!r || r.ok !== true) throw Object.assign(new Error("delivery_failed"), { code: "delivery_failed" });
            sent = true; api.close(true); toast("Thanks, your feedback was sent.");
          } catch (x) { send.disabled = false; send.textContent = "Send"; er.textContent = FB_ERR[x && x.code] || FB_ERR.delivery_failed; }
        };
      } });
  }

  // Appearance
  function themePref() { try { return localStorage.getItem("ep-theme") || "system"; } catch (e) { return "system"; } }
  function applyTheme(t) {
    if (t === "light" || t === "dark") root.dataset.theme = t; else delete root.dataset.theme;
    const c = t === "light" ? "#ece6d8" : t === "dark" ? "#090c05" : "#11160a";
    document.querySelectorAll('meta[name="theme-color"]').forEach((m) => { m.content = c; });
  }
  function setTheme(t) { try { if (t === "system") localStorage.removeItem("ep-theme"); else localStorage.setItem("ep-theme", t); } catch (e) { /* preference only */ } applyTheme(t); }
  const THEME_NAMES = { system: "Estate", light: "Light", dark: "Dark" };
  // Appearance lives in the Profile section.
  function appearance() {
    const t = themePref();
    return `<div class="srows"><div class="srow stack"><b id="thL">Theme</b><div class="seg" role="radiogroup" aria-labelledby="thL" id="thSeg"><i class="th"></i>${["system", "light", "dark"].map((v) => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === t}">${THEME_NAMES[v]}</button>`).join("")}</div></div></div>`;
  }
  function settings() {
    return `<h2>Settings</h2><div class="srows">
    <div class="srow"><b>Install app</b><button type="button" class="btn ghost sm" data-s="install">Install</button></div>
    ${cfg.preview ? '<div class="srow"><b>Mode</b><span class="chip c-warn">Preview</span></div>' : ""}
    <div class="srow"><b>Sign out</b><button type="button" class="btn bad sm" data-s="out">Sign out</button></div></div>`;
  }
  function mountSettings(el) {
    const sg = el.querySelector("#thSeg");
    if (sg) {
      const bs = [...sg.querySelectorAll("button")]; sg.style.setProperty("--n", 3);
      const mark = (b) => bs.forEach((x, k) => { x.setAttribute("aria-checked", String(x === b)); if (x === b) sg.style.setProperty("--i", k); });
      mark(bs.find((b) => b.getAttribute("aria-checked") === "true") || bs[0]);
      bs.forEach((b) => { b.onclick = () => { mark(b); setTheme(b.dataset.v); }; });
    }
    el.querySelectorAll("[data-s]").forEach((b) => { b.onclick = () => { const a = b.dataset.s; if (a === "install" && cfg.install) cfg.install(); else if (a === "out" && cfg.signOut) cfg.signOut(); }; });
  }
  async function updates() {
    let u = []; try { u = (await H.getUpdates()) || []; } catch (e) { u = []; }
    return "<h2>Updates</h2>" + (u.length ? u.map((x) => `<div class="nt"><span class="ni">${ico("bell")}</span><span class="nb"><b>${esc(x.title)}</b><span class="mute">${esc(x.detail || "")}</span></span><span class="mute nr">${rel(x.t)}</span></div>`).join("") : empty("bell", "No updates yet", "Product news and estate notices appear here."));
  }

  // Bottom bar: the thumb slides to the active tab; no thumb when the view is outside the three tabs.
  const TABS = ["home", "activity", "profile"];
  function setTab(t) {
    const bar = $("bnIn"); if (!bar) return;
    const i = TABS.indexOf(t);
    bar.classList.toggle("none", i < 0); if (i >= 0) bar.style.setProperty("--i", i);
    bar.querySelectorAll(".bn").forEach((b) => { if (b.dataset.tab === t) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  }
  // On-screen keyboard: keep sheets inside the visible part of the screen. Phones do not shrink the page when the
  // keyboard opens, so a fixed sheet would sit behind it. --kb is the height the keyboard covers, --vvh the visible
  // height; the sheet CSS uses both. The focused field is scrolled into view inside the sheet, never the page.
  const vv = window.visualViewport;
  function fitKeyboard() {
    if (!vv) return;
    const zoomed = Math.abs((vv.scale || 1) - 1) > 0.01;
    const kb = zoomed ? 0 : Math.max(0, Math.round(innerHeight - vv.height - vv.offsetTop));
    root.style.setProperty("--kb", (kb > 60 ? kb : 0) + "px");
    root.style.setProperty("--vvh", (zoomed || kb <= 60 ? innerHeight : Math.round(vv.height)) + "px");
    if (kb > 60) revealFocus();
  }
  function revealFocus() {
    const a = document.activeElement, sh = a && a.closest && a.closest(".dlg>.sheet");
    if (!sh || !typing()) return;
    clearTimeout(revealFocus.t);
    revealFocus.t = setTimeout(() => { try { a.scrollIntoView({ block: "nearest", behavior: "auto" }); } catch (e) { /* older browsers */ } }, 60);
  }
  if (vv) { vv.addEventListener("resize", fitKeyboard); vv.addEventListener("scroll", fitKeyboard); }
  addEventListener("focusin", () => { if (vv) setTimeout(fitKeyboard, 250); });
  // Slide the bar away while a text field has the on-screen keyboard, so it never rides above the keyboard.
  let kt;
  const typing = () => { const a = document.activeElement; return !!a && (a.tagName === "TEXTAREA" || a.tagName === "SELECT" || (a.tagName === "INPUT" && !/^(checkbox|radio|file|button|submit|range|hidden)$/.test(a.type))); };
  addEventListener("focusin", () => { if (!wide() && typing()) { clearTimeout(kt); body.classList.add("typing"); } });
  addEventListener("focusout", () => { clearTimeout(kt); kt = setTimeout(() => { if (!typing()) body.classList.remove("typing"); }, 150); });

  function init(c) {
    cfg = c; applyTheme(themePref());
    try { if (localStorage.getItem("ep-side") === "1") body.classList.add("collapsed"); } catch (e) { /* preference only */ }
    $("menuBtn").setAttribute("aria-expanded", String(wide() && !body.classList.contains("collapsed")));
    $("menuBtn").onclick = menu; $("scrim").onclick = () => closeDrawer(); $("bellBtn").onclick = notes;
    $("newBtn").onclick = () => cfg.newPass && cfg.newPass();
    $("snav").onclick = (e) => { const b = e.target.closest(".nv"); if (!b) return; if (!wide()) closeDrawer(false); if (b.dataset.v === "feedback") return feedback(); cfg.onView(b.dataset.v); };
    $("bnav").onclick = (e) => { const b = e.target.closest(".bn"); if (b && cfg.onTab) cfg.onTab(b.dataset.tab); };
    addEventListener("scroll", () => $("top").classList.toggle("sc", scrollY > 4), { passive: true });
    addEventListener("resize", place);
    refreshBell();
  }
  addEventListener("keydown", (e) => { if (e.key !== "Escape") return; const t = stack[stack.length - 1]; if (t) { t.close(); return; } closeDrawer(); });
  // Swipe gestures for the drawer. Right from the left edge opens it, left while open closes it.
  // The drawer follows the finger on phones; tablets (rail layout) open and close on release.
  // A touch only becomes a gesture once it is clearly horizontal, so vertical scrolling, taps, sliders and
  // sideways-scrolling rows are left alone. The move listener is attached only for a candidate touch.
  const EDGE = 32, SLOP = 10, RATIO = 1.5, FAST = 0.45;
  let g = null;
  const sideEl = () => $("side"), scrimEl = () => $("scrim");
  const follows = () => !matchMedia("(min-width:600px)").matches;
  function hscroll(el) {
    for (; el && el.nodeType === 1 && el !== document.body; el = el.parentElement) {
      if (el.tagName === "INPUT" && el.type === "range") return true;
      if (el.tagName === "VIDEO" || el.isContentEditable) return true;
      const o = getComputedStyle(el).overflowX;
      if ((o === "auto" || o === "scroll") && el.scrollWidth > el.clientWidth + 1) return true;
    }
    return false;
  }
  function paint(p) {
    const s = sideEl(), c = scrimEl(), w = s.offsetWidth || 280;
    s.style.transition = "none"; s.style.visibility = "visible"; s.style.transform = "translateX(" + (-(1 - p) * 1.04 * w) + "px)";
    s.style.boxShadow = p > 0.01 ? "24px 0 60px -20px rgba(0,0,0," + (0.7 * p).toFixed(2) + ")" : "none";
    c.style.transition = "none"; c.style.opacity = String(p);
  }
  function unpaint() { const s = sideEl(), c = scrimEl(); ["transition", "visibility", "transform", "boxShadow"].forEach((k) => { s.style[k] = ""; }); c.style.transition = ""; c.style.opacity = ""; }
  function gEnd(commit) {
    removeEventListener("touchmove", gMove); removeEventListener("touchend", gUp); removeEventListener("touchcancel", gCancel);
    const x = g; g = null; if (!x || x.mode !== "drag") return;
    if (x.live) unpaint();                       // the CSS transition now carries it on from where the finger left it
    const isOpen = body.classList.contains("drawer");
    if (x.open && commit) closeDrawer(); else if (!x.open && commit && !isOpen) openDrawer();
  }
  function gMove(e) {
    if (!g || e.touches.length !== 1) return gEnd(false);
    const t = e.touches[0], dx = t.clientX - g.x, dy = t.clientY - g.y, now = e.timeStamp || Date.now();
    if (g.mode === "pending") {
      const ax = Math.abs(dx), ay = Math.abs(dy);
      if (ax < SLOP && ay < SLOP) return;
      if (ax < ay * RATIO || (g.open ? dx > 0 : dx < 0)) { g.mode = "no"; return gEnd(false); }   // vertical scroll or wrong way
      g.mode = "drag"; g.live = follows();
    }
    if (e.cancelable) e.preventDefault();
    const w = sideEl().offsetWidth || 280, p = Math.max(0, Math.min(1, g.open ? 1 + dx / w : dx / w));
    g.p = p; g.v = (t.clientX - g.lx) / Math.max(1, now - g.lt); g.lx = t.clientX; g.lt = now; g.dx = dx;
    if (g.live) paint(p);
  }
  function gUp() {
    if (!g) return;
    if (g.mode !== "drag") return gEnd(false);
    const fastOpen = g.v > FAST && g.dx > 40, fastShut = g.v < -FAST && g.dx < -40;   // a flick still needs a real distance
    const commit = g.live ? (g.open ? !(g.p > 0.5 && !fastShut) : (g.p > 0.4 || fastOpen)) : (g.open ? g.dx < -60 : g.dx > 60);
    gEnd(commit);
  }
  function gCancel() { gEnd(false); }
  addEventListener("touchstart", (e) => {
    g = null;
    if (!body.classList.contains("shell") || wide() || e.touches.length !== 1 || stack.length || root.classList.contains("sheeted")) return;
    const t = e.touches[0], open = body.classList.contains("drawer");
    if (!open && t.clientX > EDGE) return;
    if (hscroll(e.target)) return;
    g = { x: t.clientX, y: t.clientY, lx: t.clientX, lt: e.timeStamp || Date.now(), v: 0, p: open ? 1 : 0, dx: 0, open: open, mode: "pending", live: false };
    addEventListener("touchmove", gMove, { passive: false }); addEventListener("touchend", gUp, { passive: true }); addEventListener("touchcancel", gCancel, { passive: true });
  }, { passive: true });

  window.EPUI = { ico, empty, esc, sheet, toast, init, build, setActive, setTab, badges, settings, appearance, mountSettings, updates, shrink, dataUrl, refreshBell, pushLayer, dropLayer, feedback };
})();
