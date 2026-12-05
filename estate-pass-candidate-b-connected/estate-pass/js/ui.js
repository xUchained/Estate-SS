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
    resident: [["home", "Home", "home"], ["passes", "My passes", "qr"], ["security", "Security", "shield"], ["caretaker", "Caretaker", "key"], ["updates", "Updates", "bell"], ["feedback", "Feedback", "chat"], ["settings", "Settings", "cog"]],
    security: [["gate", "Gate", "shield"], ["resident", "Resident", "user"], ["caretaker", "Caretaker", "key"], ["updates", "Updates", "bell"], ["feedback", "Feedback", "chat"], ["settings", "Settings", "cog"]],
    caretaker: [["overview", "Overview", "grid"], ["security", "Security", "shield"], ["resident", "Resident", "user"], ["updates", "Updates", "bell"], ["feedback", "Feedback", "chat"], ["settings", "Settings", "cog"]]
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
      if (prev) prev.el.inert = false; else { root.classList.remove("sheeted"); if (app) app.inert = false; }
      d.classList.add("out"); setTimeout(() => d.remove(), reduce() ? 0 : 450);
      if (!fromBack) dropLayer(layer);
      if (trig && trig.focus && document.contains(trig)) trig.focus();
      if (o.onClose) o.onClose();
    }
    const below = stack[stack.length - 1];
    if (below) below.el.inert = true; else { root.classList.add("sheeted"); if (app) app.inert = true; }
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
  const drawerLayer = () => { body.classList.remove("drawer"); $("menuBtn").setAttribute("aria-expanded", "false"); $("col").inert = false; };
  function openDrawer() {
    if (body.classList.contains("drawer")) return;
    body.classList.add("drawer"); $("menuBtn").setAttribute("aria-expanded", "true"); $("col").inert = true; pushLayer(drawerLayer);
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

  function feedback() {
    let cat = "Bug", shot = "", sent = false, ta = null;
    sheet({ label: "Feedback", dirty: () => !sent && !!ta && ta.value.trim() !== "",
      html: `<div class="sh-hd"><b>Feedback</b><button type="button" class="ibtn" data-x aria-label="Close">${ico("x")}</button></div>
      <div class="chips" role="radiogroup" aria-label="Category">${["Bug", "Idea", "Praise", "Other"].map((c, k) => `<button type="button" class="cx" role="radio" aria-checked="${k === 0}" data-c="${c}">${c}</button>`).join("")}</div>
      <label class="f" for="fbMsg">Message</label><textarea id="fbMsg" maxlength="1000" rows="5" autofocus></textarea>
      <div class="hint"><span id="fbCnt">0</span> / 1000</div>
      <div class="row"><button type="button" class="btn ghost sm" id="fbShot">Attach screenshot</button><input type="file" id="fbFile" accept="image/*" hidden><span class="mute" id="fbName"></span></div>
      <div class="err" id="fbErr" role="alert"></div><button type="button" class="btn full" id="fbSend" disabled>Send</button>`,
      onMount(el, api) {
        ta = el.querySelector("#fbMsg"); const send = el.querySelector("#fbSend"), er = el.querySelector("#fbErr");
        el.querySelectorAll(".cx").forEach((b) => b.onclick = () => { cat = b.dataset.c; el.querySelectorAll(".cx").forEach((x) => x.setAttribute("aria-checked", String(x === b))); });
        ta.oninput = () => { el.querySelector("#fbCnt").textContent = ta.value.length; send.disabled = !ta.value.trim(); };
        el.querySelector("#fbShot").onclick = () => el.querySelector("#fbFile").click();
        el.querySelector("#fbFile").onchange = async (e) => { const f = e.target.files && e.target.files[0]; if (!f) return; try { shot = await dataUrl(await shrink(f, 1280, 0.8)); el.querySelector("#fbName").textContent = "Screenshot added"; er.textContent = ""; } catch (x) { shot = ""; er.textContent = "That image could not be used. Try another."; } };
        send.onclick = async () => {
          const m = ta.value.trim(); if (!m) return; send.disabled = true; send.textContent = "Sending…"; er.textContent = "";
          try { await H.submitFeedback({ category: cat, message: m, screenshot: shot || null }); sent = true; api.close(true); toast("Thanks, we got it."); }
          catch (x) { send.disabled = false; send.textContent = "Send"; er.textContent = "Could not send. Check your connection and try again."; ta.focus(); }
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
  function settings() {
    const t = themePref();
    return `<h2>Settings</h2><div class="srows"><div class="srow"><b>Profile</b><button type="button" class="btn ghost sm" data-s="profile">Edit profile</button></div>
    <div class="srow stack"><b id="thL">Appearance</b><div class="seg" role="radiogroup" aria-labelledby="thL" id="thSeg"><i class="th"></i>${["system", "light", "dark"].map((v) => `<button type="button" role="radio" data-v="${v}" aria-checked="${v === t}">${({ system: "Estate", light: "Light", dark: "Dark" })[v]}</button>`).join("")}</div></div>
    <div class="srow"><b>Install app</b><button type="button" class="btn ghost sm" data-s="install">Install</button></div>
    ${cfg.preview ? '<div class="srow"><b>Mode</b><span class="chip c-warn">Preview</span></div>' : ""}
    <div class="srow"><b>Sign out</b><button type="button" class="btn bad sm" data-s="out">Sign out</button></div></div>`;
  }
  function mountSettings(el) {
    const sg = el.querySelector("#thSeg"); if (!sg) return;
    const bs = [...sg.querySelectorAll("button")]; sg.style.setProperty("--n", 3);
    const mark = (b) => bs.forEach((x, k) => { x.setAttribute("aria-checked", String(x === b)); if (x === b) sg.style.setProperty("--i", k); });
    mark(bs.find((b) => b.getAttribute("aria-checked") === "true") || bs[0]);
    bs.forEach((b) => { b.onclick = () => { mark(b); setTheme(b.dataset.v); }; });
    el.querySelectorAll("[data-s]").forEach((b) => { b.onclick = () => { const a = b.dataset.s; if (a === "profile" && cfg.profile) cfg.profile(); else if (a === "install" && cfg.install) cfg.install(); else if (a === "out" && cfg.signOut) cfg.signOut(); }; });
  }
  async function updates() {
    let u = []; try { u = (await H.getUpdates()) || []; } catch (e) { u = []; }
    return "<h2>Updates</h2>" + (u.length ? u.map((x) => `<div class="nt"><span class="ni">${ico("bell")}</span><span class="nb"><b>${esc(x.title)}</b><span class="mute">${esc(x.detail || "")}</span></span><span class="mute nr">${rel(x.t)}</span></div>`).join("") : empty("bell", "No updates yet", "Product news and estate notices appear here."));
  }

  function init(c) {
    cfg = c; applyTheme(themePref());
    try { if (localStorage.getItem("ep-side") === "1") body.classList.add("collapsed"); } catch (e) { /* preference only */ }
    $("menuBtn").setAttribute("aria-expanded", String(wide() && !body.classList.contains("collapsed")));
    $("menuBtn").onclick = menu; $("scrim").onclick = () => closeDrawer(); $("bellBtn").onclick = notes;
    $("newBtn").onclick = () => cfg.newPass && cfg.newPass();
    $("snav").onclick = (e) => { const b = e.target.closest(".nv"); if (!b) return; if (!wide()) closeDrawer(false); if (b.dataset.v === "feedback") return feedback(); cfg.onView(b.dataset.v); };
    addEventListener("scroll", () => $("top").classList.toggle("sc", scrollY > 4), { passive: true });
    addEventListener("resize", place);
    refreshBell();
  }
  addEventListener("keydown", (e) => { if (e.key !== "Escape") return; const t = stack[stack.length - 1]; if (t) { t.close(); return; } closeDrawer(); });
  let tx = 0, ty = 0, tf = false;
  addEventListener("touchstart", (e) => { const t = e.touches[0]; tx = t.clientX; ty = t.clientY; tf = (tx < 20 && !wide()) || body.classList.contains("drawer"); }, { passive: true });
  addEventListener("touchend", (e) => {
    if (!tf || !body.classList.contains("shell")) return;
    const t = e.changedTouches[0], dx = t.clientX - tx;
    if (Math.abs(t.clientY - ty) > 40) return;
    if (dx > 60 && !body.classList.contains("drawer")) openDrawer(); else if (dx < -60 && body.classList.contains("drawer")) closeDrawer();
  }, { passive: true });

  window.EPUI = { ico, empty, esc, sheet, toast, init, build, setActive, badges, settings, mountSettings, updates, shrink, dataUrl, refreshBell, pushLayer, dropLayer, feedback };
})();
