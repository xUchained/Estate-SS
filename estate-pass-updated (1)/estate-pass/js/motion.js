/* Estate Pass motion layer. PRESENTATION ONLY.
   It watches the DOM that app.js and ui.js already produce and adds animation classes. It never reads or writes
   app state, never touches handlers, and never changes text. If this file fails to load, the app works the same,
   just without the motion.

   Why a watcher instead of edits in app.js: the app rebuilds lists with innerHTML on every refresh (every 20 s and on
   realtime events). Animating "whatever was added" would replay on every refresh. So this layer remembers what it
   has already shown and animates only what is genuinely new or changed. */
(function () {
  "use strict";
  var root = document.documentElement;
  var rm = window.matchMedia && matchMedia("(prefers-reduced-motion: reduce)");
  var SP = "cubic-bezier(.22,1,.36,1)";
  var MAXK = 8;

  function norm(s) { return (s || "").replace(/\s+/g, " ").trim(); }
  function txt(el) { return norm(el && el.textContent); }
  function reduced() { return !!(rm && rm.matches); }

  /* ---- 1. The receding screen scales around the bottom of the viewport, wherever the page is scrolled ---- */
  function setSy() { root.style.setProperty("--sy", (window.pageYOffset || 0) + "px"); }
  document.addEventListener("pointerdown", setSy, true);
  document.addEventListener("keydown", setSy, true);
  new MutationObserver(function () { if (root.classList.contains("sheeted")) setSy(); })
    .observe(root, { attributes: true, attributeFilter: ["class"] });

  /* ---- 2. A sheet staggers its content in once, then goes "live" so later re-renders never replay it ---- */
  function arm(sheet) {
    if (!sheet) return;
    sheet.removeAttribute("data-live");
    clearTimeout(sheet.__live);
    sheet.__live = setTimeout(function () { sheet.setAttribute("data-live", ""); }, 1300);
  }
  var pd = document.getElementById("pdlg");
  if (pd) new MutationObserver(function () { if (!pd.hidden) arm(document.getElementById("pdlgBody")); })
    .observe(pd, { attributes: true, attributeFilter: ["hidden"] });

  /* ---- 3. Toast: a warning badge when the message reads like a problem ---- */
  var BAD = /\b(could not|couldn.t|can.t|cannot|failed|unable|invalid|incorrect|wrong|try again|denied|offline|no connection|missing|required|not (allowed|found|saved|sent|available))\b/i;
  function toneToast(t) { if (t) t.dataset.tone = BAD.test(t.textContent || "") ? "warn" : "ok"; }

  /* ---- 4. Text swaps: old text drifts up through blur while the new text rises in (the demos' crossfade) ---- */
  var SWAP = ".btn, .stats b, #dutyLine, .vfmsg, .chip, .state-pill, .hint, .sent, .err, .stat, .status b, .auth-note";
  function swap(el, oldText) {
    var cur = txt(el);
    if (!cur || cur === oldText) return;
    if (oldText) {
      el.setAttribute("data-ghost", oldText);
      el.classList.remove("m-swap"); void el.offsetWidth; el.classList.add("m-swap");
      clearTimeout(el.__sw);
      el.__sw = setTimeout(function () { el.classList.remove("m-swap"); el.removeAttribute("data-ghost"); }, 520);
    }
    if (!el.children.length) {            // plain text: wrap it so only the text animates, not the button background
      var s = document.createElement("span"); s.className = "m-t"; s.textContent = el.textContent;
      el.textContent = ""; el.appendChild(s);
    } else if (el.animate) {              // has icons or markup: fade the whole element instead
      el.animate([{ opacity: 0, filter: "blur(4px)", transform: "translateY(8px)" }, { opacity: 1, filter: "none", transform: "none" }], { duration: 500, easing: SP });
    }
  }

  /* ---- 5. Lists: animate only what is new. Keyed rows that merely change status get a chip crossfade instead ---- */
  var LISTS = {
    tlist: "text", gexp: "text", roster: "text", croster: "text", directory: "text", verBox: "text",
    securityVerificationQueue: "text", gact: "text", clog: "text", notes: "text", attn: "text", gres: "text",
    estCard: "text", shiftBox: "text", cst: "stats", infoBody: "shape", vis: "shape", "account-state": "shape"
  };
  function keyOf(k) {
    var a = k.getAttribute && (k.getAttribute("data-pid") || k.getAttribute("data-member"));
    if (a) return a;
    var d = k.querySelector && k.querySelector("[data-id]"); if (d) return d.getAttribute("data-id");
    var b = k.querySelector && k.querySelector("b"); return b ? txt(b) : "";
  }
  function sigOf(k) { return txt(k) + "|" + k.className; }
  function enter(k, i) {
    k.style.setProperty("--k", Math.min(i, MAXK));
    k.classList.add("m-in");
    k.addEventListener("animationend", function (e) { if (e.target === k) k.classList.remove("m-in"); }, { once: true });
  }
  function handleList(el, mode, removed) {
    var kids = [].slice.call(el.children);
    if (mode === "stats") {
      var cur = kids.map(function (d) { var b = d.querySelector("b"); return b ? txt(b) : ""; });
      var prev = el.__vals;
      if (!prev) kids.forEach(enter);
      else kids.forEach(function (d, i) { var b = d.querySelector("b"); if (b && prev[i] !== undefined && prev[i] !== cur[i]) swap(b, prev[i]); });
      el.__vals = cur; return;
    }
    if (mode === "shape") {
      var shape = kids.map(function (k) { return k.tagName + "." + k.className; }).join("|");
      if (shape && el.__shape !== shape) kids.forEach(enter);
      el.__shape = shape; return;
    }
    var seen = el.__seen || new Set(), next = new Set(), fresh = [];
    var oldByKey = {};
    (removed || []).forEach(function (n) { if (n.nodeType === 1) { var kk = keyOf(n); if (kk) oldByKey[kk] = n; } });
    kids.forEach(function (k) {
      var s = sigOf(k); next.add(s);
      if (seen.has(s)) return;
      var old = oldByKey[keyOf(k)];
      if (old && keyOf(k)) {              // same row, new content: crossfade the status chip, keep the row steady
        var oc = old.querySelector(".chip, .state-pill"), nc = k.querySelector(".chip, .state-pill");
        if (oc && nc && txt(oc) !== txt(nc)) { swap(nc, txt(oc)); return; }
      }
      fresh.push(k);
    });
    el.__seen = next;
    fresh.forEach(enter);
  }

  /* ---- one observer for everything above ---- */
  var mo = new MutationObserver(function (records) {
    if (reduced()) return;
    var lists = new Map(), swaps = new Map();
    records.forEach(function (r) {
      if (r.type === "childList") {
        [].forEach.call(r.addedNodes, function (n) {
          if (n.nodeType !== 1) return;
          if (n.classList.contains("dlg")) arm(n.firstElementChild);
          else if (n.id === "toast") { toneToast(n); new MutationObserver(function () { toneToast(n); }).observe(n, { childList: true, characterData: true, subtree: true }); }
        });
        var id = r.target.id;
        if (id && LISTS[id]) {
          var ent = lists.get(r.target) || { removed: [] };
          [].forEach.call(r.removedNodes, function (n) { ent.removed.push(n); });
          lists.set(r.target, ent);
        }
      }
      var el = r.target.nodeType === 1 ? r.target : r.target.parentElement;
      var sw = el && el.closest && el.closest(SWAP);
      if (sw && !swaps.has(sw)) {
        var old = r.type === "characterData" ? r.oldValue : [].map.call(r.removedNodes, function (n) { return n.textContent; }).join("");
        swaps.set(sw, norm(old));
      }
    });
    lists.forEach(function (ent, el) { handleList(el, LISTS[el.id], ent.removed); });
    swaps.forEach(function (old, el) { if (!el.closest("#toast")) swap(el, old); });
  });
  function start() {
    mo.observe(document.body, { childList: true, subtree: true, characterData: true, characterDataOldValue: true });
    // content that was already on the page before the observer started
    Object.keys(LISTS).forEach(function (id) { var el = document.getElementById(id); if (el && el.children.length && !reduced()) handleList(el, LISTS[id], []); });
  }
  if (document.body) start(); else document.addEventListener("DOMContentLoaded", start);
})();
