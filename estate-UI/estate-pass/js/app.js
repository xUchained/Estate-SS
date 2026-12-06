/* Estate Pass. Cloud mode starts only when js/config.js has a Supabase URL and anon key.
   Without that, the screens stay empty and nobody is admitted on this device. */
(function () {
  const LBL = { active: "Active", awaiting: "Awaiting approval", ready: "Ready for entry", used: "Used", denied: "Denied", cancelled: "Cancelled", expired: "Expired" };
  const TONE = { active: "ok", awaiting: "warn", ready: "ok", used: "mute", denied: "bad", cancelled: "bad", expired: "bad" };
  const VLBL = { pending: "Pending", verified: "Verified", rejected: "Rejected", revoked: "Revoked" };
  const VTONE = { pending: "warn", verified: "ok", rejected: "bad", revoked: "bad" };
  const VERR = {
    forbidden: "Only the estate caretaker can verify residents.",
    not_found: "This resident could not be found in your estate or is no longer pending.",
    invalid_target: "This resident cannot be reviewed by this account.",
    reason_too_long: "The reason is too long. Use 1000 characters or fewer.",
    not_pending: "This resident has already been reviewed. The queue was refreshed."
  };
  const $ = (id) => document.getElementById(id);
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "\u0026amp;", "<": "\u0026lt;", ">": "\u0026gt;", '"': "\u0026quot;", "'": "\u0026#39;" }[c]));
  const cfg = window.EP_CONFIG || {};
  // Interface preview (config.previewMode = true): no sign-in, no Supabase, sample residents, nothing saved.
  const PREVIEW = cfg.previewMode === true;
  const wantCloud = !PREVIEW && /^https:\/\//.test(cfg.supabaseUrl || "") && String(cfg.supabaseAnonKey || "").length > 20;

  let MODE = wantCloud ? "cloud" : "unconfigured";
  let sb = null;
  // Feedback goes to the send-feedback Edge Function, which emails the app owner. It resolves only when the
  // server reports the email was actually sent. Anything else rejects with a code the form turns into a message.
  async function sendFeedbackToServer(payload) {
    const fail = (code) => Object.assign(new Error(code), { code });
    if (!sb || MODE !== "cloud" || !me) throw fail("not_connected");
    let r;
    try { r = await sb.functions.invoke("send-feedback", { body: { message: payload.message } }); }
    catch (e) { throw fail("network"); }
    if (r && r.data && r.data.ok === true) return { ok: true };
    let code = (r && r.data && r.data.error) || "";
    const ctx = r && r.error && r.error.context;
    if (!code && ctx && typeof ctx.json === "function") { try { code = (await ctx.json()).error || ""; } catch (e) { /* not JSON */ } }
    throw fail(code || (r && r.error && r.error.name === "FunctionsFetchError" ? "network" : "delivery_failed"));
  }
  if (window.EPHooks) window.EPHooks.submitFeedback = sendFeedbackToServer;
  let me = null;
  let net = wantCloud ? "Connecting…" : "not-connected";
  let secrets = {};
  let roster = [];
  let directory = [];
  let verificationQueue = [];
  let verificationQueueError = "";
  let gateResult = null;
  let single = null;
  let FB = null;
  let zoomOn = false;
  let photoZoom = null;
  let stream = null;
  let scanTimer = null;
  let channel = null;
  let shiftEvents = [];
  let photoUrls = {};
  let photoAt = {};
  let lastSig = "";
  let lastAt = 0;
  let lastKey = "";
  let myShift = null;
  let myVerification = "";
  let verLast = "";
  const ver = { rows: [], loaded: false, loading: false, error: "", selectedId: "", step: "", reason: "", busy: false, actionError: "", notice: "" };
  const editOpen = { tenant: false, gate: false, care: false };
  const drafts = { tenant: null, gate: null, care: null };
  const profileMsg = { tenant: "", gate: "", care: "" };

  let S = {
    estate: "Estate Pass",
    address: "",
    host: "",
    flat: "",
    passes: [],
    log: [],
    logoPath: ""
  };

  const now = () => Date.now();
  const fmt = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const fmtDT = (t) => new Date(t).toLocaleString([], { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const fmtD = (t) => new Date(t).toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
  const fmtX = (t) => new Date(t).toDateString() === new Date(now()).toDateString() ? fmt(t) : fmtDT(t);
  const hms = (ms) => { const s = Math.max(0, Math.floor(ms / 1e3)); return [Math.floor(s / 3600), Math.floor(s % 3600 / 60), s % 60].map((x) => String(x).padStart(2, "0")).join(":"); };
  const get = (id) => S.passes.find((p) => p.id === id || p.uuid === id);
  const OPEN = (p) => p && (p.status === "active" || p.status === "awaiting" || p.status === "ready");
  const msg = (m) => { if ($("tmsg")) $("tmsg").textContent = m; };
  const err = (m) => { if ($("terr")) $("terr").textContent = m; };
  function normPhone(s) {
    const d = String(s).replace(/[\s\-().]/g, "");
    if (/^0[789][01]\d{8}$/.test(d)) return "+234" + d.slice(1);
    if (/^\+?234[789][01]\d{8}$/.test(d)) return "+" + d.replace(/^\+/, "");
    return null;
  }
  function normContactPhone(s) {
    const ng = normPhone(s);
    if (ng) return ng;
    const d = String(s || "").replace(/[\s\-().]/g, "");
    if (/^\+[1-9]\d{7,14}$/.test(d)) return d;
    return null;
  }
  function validEmail(s) {
    const v = String(s || "").trim();
    if (!v) return "";
    if (v.length > 200) return null;
    if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return v;
    return null;
  }
  function pageBase() {
    if (cfg.appBaseUrl) return String(cfg.appBaseUrl).split("#")[0];
    return location.href.split("#")[0];
  }
  const gateUrl = (token) => pageBase() + "#/gate/verify/" + token;
  const ticketUrl = (token) => pageBase() + "#/ticket/" + token;
  const avatar = (name) => {
    const w = (name || "?").trim().split(/\s+/).filter(Boolean);
    const letter = ((w[0] || "?").charAt(0) + (w.length > 1 ? w[w.length - 1].charAt(0) : "")).toUpperCase();
    let h = 0; for (const ch of (name || "?")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
    const [bg, fg] = [["#E8D9C1", "#1b2210"], ["#9BAF88", "#1b2210"], ["#8B5E3C", "#E8D9C1"], ["#3E4A22", "#E8D9C1"]][h % 4];
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="128" height="128"><rect width="128" height="128" fill="${bg}"/><text x="64" y="82" text-anchor="middle" font-size="${letter.length > 1 ? 48 : 58}" font-weight="700" fill="${fg}" font-family="sans-serif">${esc(letter)}</text></svg>`;
    return "data:image/svg+xml," + encodeURIComponent(svg);
  };
  const chip = (p) => `<span class="chip c-${TONE[p.status]}">${LBL[p.status]}</span>`;
  const offlineCard = () => ({ tone: "bad", title: "ONLINE VERIFICATION UNAVAILABLE", body: "Online verification is unavailable. Contact the estate supervisor.", confirm: false, pass: null });

  function toast(t) { if (window.EPUI) EPUI.toast(t); }
  const NOT_CONNECTED = "The estate server is not connected. Admission cannot be authorised.";
  function setNet(text) {
    const was = net; net = text; paintBanner();
    if (text === "connected" && was && was !== "connected" && was !== "Connecting…" && was !== "not-connected") toast("Back online");
    else if (text !== "connected" && text !== "Connecting…" && text !== was) toast(text === "not-connected" ? NOT_CONNECTED : text);
  }
  function paintBanner() {
    const el = $("modebar");
    if (!el) return;
    if (PREVIEW) {
      el.innerHTML = `<div class="b-demo">Interface preview. Sign-in is off and these residents are sample data. Nothing is saved or sent.</div>`;
      return;
    }
    if (MODE === "cloud" && net === "connected") { el.innerHTML = ""; return; }
    if (MODE !== "cloud") {
      el.innerHTML = `<div class="b-bad">Estate server is not connected. Admission cannot be authorised.</div>`;
      return;
    }
    el.innerHTML = `<div class="b-bad">${esc(net)}</div>`;
  }

  async function rpc(name, args) {
    const { data, error } = await sb.rpc(name, args || {});
    if (error) throw error;
    return data;
  }

  function mapPass(r) {
    const sec = secrets[r.id] || {};
    const resident = directory.find((d) => d.id === r.resident_id) || {};
    const host = me && me.role === "resident" ? me.name : (resident.name || "Resident");
    const flat = me && me.role === "resident" ? (me.apartment || "") : (resident.apartment || "");
    return {
      id: r.public_code, uuid: r.id, word: sec.phrase || "", qr: sec.gate_token ? gateUrl(sec.gate_token) : "",
      gateToken: sec.gate_token || "", ticketToken: sec.ticket_token || "", name: r.visitor_name, ph: r.visitor_phone,
      exp: new Date(r.expires_at).getTime(), created: new Date(r.valid_from).getTime(), mode: r.admission_preference,
      status: r.status, host, flat, usedAt: r.admitted_at ? new Date(r.admitted_at).getTime() : null, resends: 0
    };
  }
  function eventLine(ev) {
    const labels = { pass_created: "Pass created", pass_resent: "Pass resent, same credentials", pass_cancelled: "Pass cancelled", resident_approved: "Resident approved entry", resident_denied: "Resident denied entry", scan_auto_ready: "Gate scan: ready for entry", approval_requested: "Resident approval requested", scan_repeat: "Pass scanned again", scan_rejected: "Scan rejected", invalid_credential: "Invalid credential presented", entry_confirmed: "Security confirmed entry", duplicate_or_rejected_entry: "Entry confirmation rejected", pass_expired: "Pass expired", officer_clock_in: "Officer clocked in", officer_clock_out: "Officer clocked out", profile_updated: "Profile updated", estate_updated: "Estate details updated" };
    return labels[ev.event_type] || ev.event_type.replaceAll("_", " ");
  }

  async function loadMyShift() {
    myShift = null;
    if (!sb || !me || me.role !== "security") return;
    try {
      const sh = await sb.from("security_shifts").select("status, scheduled_start, scheduled_end, actual_clock_in, actual_clock_out, gate_posts(name)").eq("member_id", me.id).in("status", ["scheduled", "active"]).order("scheduled_start", { ascending: false }).limit(8);
      if (sh.error || !sh.data) return;
      myShift = sh.data.find((s) => s.status === "active" && s.actual_clock_in && !s.actual_clock_out) || sh.data.find((s) => s.status === "scheduled") || null;
    } catch (e) {
      myShift = null;
    }
  }

  function memberIsOperational(person) {
    return !!person && person.membership_status === "active" &&
      person.verification_status === "verified" && person.account_status === "active";
  }

  function resetVerification() {
    Object.assign(ver, { rows: [], loaded: false, loading: false, error: "", selectedId: "", step: "", reason: "", busy: false, actionError: "", notice: "" });
    myVerification = "";
    verLast = "";
  }

  // Use the existing estate-scoped SECURITY DEFINER queue RPC. Direct table reads
  // are intentionally avoided because the current schema exposes verification fields
  // through this function, not through broad client-side column grants.
  async function loadVerification(force = false) {
    if (!sb || !me || me.role !== "caretaker") return;
    if (ver.loading) return;
    if (!force && ver.loaded) return;
    ver.loading = true;
    rVer(true);
    try {
      const data = await rpc("get_verification_queue", { p_target_role: "all" });
      const rows = Array.isArray(data) ? data : [];
      const normalised = rows.map((row) => ({ ...row, full_name: row.name || "Unnamed member" }));
      ver.rows = normalised.filter((row) => row.role === "resident");
      verificationQueue = normalised.filter((row) => row.role === "security");
      verificationQueueError = "";
      ver.error = "";
      ver.loaded = true;
    } catch (e) {
      ver.error = "Residents could not be loaded from the estate server. Check the connection and try again.";
      verificationQueueError = "Security verification requests could not be loaded. Check the estate server connection.";
      if (!ver.loaded) { ver.rows = []; verificationQueue = []; }
    } finally {
      ver.loading = false;
      rVer(true);
    }
  }

  const vChip = (st) => `<span class="chip c-${VTONE[st] || "mute"}">${esc(VLBL[st] || st || "Unknown")}</span>`;
  const verRow = (id) => ver.rows.find((r) => r.id === id) || null;
  const verPending = () => ver.rows.filter((r) => r.verification_status === "pending");

  function verAvatar(r) {
    const src = shownPhoto(r.photo_path || "") || avatar(r.full_name);
    return `<button type="button" class="avatar-btn" data-photo="${esc(src)}" data-name="${esc(r.full_name)}" aria-label="Enlarge photograph of ${esc(r.full_name)}"><img class="avatar" alt="" src="${esc(src)}"></button>`;
  }

  function verListHtml() {
    const pending = verPending();
    let h = "";
    if (ver.notice) h += `<div class="sent" role="status">${esc(ver.notice)}</div>`;
    if (ver.error) h += `<div class="err" role="alert">${esc(ver.error)} <button type="button" class="btn ghost sm" data-act="ver-retry">Try again</button></div>`;
    if (!pending.length) {
      h += `<p class="mute" id="verEmpty">No residents are waiting for verification.</p>`;
      return h;
    }
    h += `<p class="mute" id="verCount">${pending.length} waiting for review</p>`;
    h += pending.map((r) => `<div class="item ver-item" data-member="${esc(r.id)}">${verAvatar(r)}<div class="ver-info"><b>${esc(r.full_name)}</b><div class="mute">${esc(r.apartment || "No flat given")}</div><div class="mute">${esc(r.phone || "No phone")}</div><div class="mute ver-mail">${esc(r.email || "No contact email")}</div><div class="mute">Registered ${esc(fmtD(r.created_at))}</div></div><div class="ver-side">${vChip(r.verification_status)}<button type="button" class="btn sm" data-act="ver-open" data-id="${esc(r.id)}">REVIEW</button></div></div>`).join("");
    return h;
  }

  function verDetailHtml(r) {
    const st = r.verification_status;
    const pending = st === "pending";
    let h = `<button type="button" class="btn ghost sm" data-act="ver-back"${ver.busy ? " disabled" : ""}>← Back to queue</button>`;
    if (ver.notice) h += `<div class="sent" role="status">${esc(ver.notice)}</div>`;
    if (ver.error) h += `<div class="err" role="alert">${esc(ver.error)}</div>`;
    const src = shownPhoto(r.photo_path || "") || avatar(r.full_name);
    h += `<div class="who ver-who"><button type="button" class="avatar-btn" data-photo="${esc(src)}" data-name="${esc(r.full_name)}" aria-label="Enlarge photograph of ${esc(r.full_name)}"><img class="avatar big" alt="" src="${esc(src)}"></button><div><b class="ver-name">${esc(r.full_name)}</b><div id="verStatus">${vChip(st)}</div></div></div>`;
    const kv = [
      ["Flat or apartment", r.apartment || "Not given"],
      ["Phone number", r.phone || "Not given"],
      ["Contact email", r.email || "Not given"],
      ["Registered", r.created_at ? fmtDT(r.created_at) : "Not available"],
      ["Verification status", VLBL[st] || st]
    ];
    if (r.account_status && r.account_status !== "active") kv.push(["Account", r.account_status === "suspended" ? "Suspended" : "Deactivated"]);
    h += `<dl class="kv">${kv.map((x) => `<dt>${esc(x[0])}</dt><dd>${esc(x[1])}</dd>`).join("")}</dl>`;
    if (!pending) {
      h += `<p class="mute">No decision is needed. This resident is ${esc((VLBL[st] || st).toLowerCase())}.</p>`;
      return h;
    }
    const dis = ver.busy ? " disabled" : "";
    const name = esc(r.full_name);
    if (ver.step === "approve-confirm") {
      h += `<div class="note" role="group" aria-label="Confirm approval"><b>Approve ${name}?</b><div class="mute">They will be marked verified and removed from this queue. The decision is recorded.</div><div class="row"><button type="button" class="btn ok" data-act="ver-confirm-approve"${dis}>${ver.busy ? "Approving…" : "Confirm approval"}</button><button type="button" class="btn ghost" data-act="ver-cancel"${dis}>Cancel</button></div></div>`;
    } else if (ver.step === "reject-reason") {
      h += `<div class="note" role="group" aria-label="Rejection reason"><label class="f" for="verReason">Reason for rejection (required)</label><textarea id="verReason" rows="3" maxlength="1000" placeholder="Say why this resident cannot be verified">${esc(ver.reason)}</textarea><div class="mute">1 to 1000 characters.</div><div class="row"><button type="button" class="btn bad" data-act="ver-reject-next">Continue</button><button type="button" class="btn ghost" data-act="ver-cancel">Cancel</button></div></div>`;
    } else if (ver.step === "reject-confirm") {
      h += `<div class="note" role="group" aria-label="Confirm rejection"><b>Reject ${name}?</b><div class="mute">Reason:</div><div class="ver-reason">${esc(ver.reason.trim())}</div><div class="mute">They will be marked rejected and removed from this queue. The decision and reason are recorded.</div><div class="row"><button type="button" class="btn bad" data-act="ver-confirm-reject"${dis}>${ver.busy ? "Rejecting…" : "Confirm rejection"}</button><button type="button" class="btn ghost" data-act="ver-edit-reason"${dis}>Edit reason</button></div></div>`;
    } else {
      h += `<div class="acts"><button type="button" class="btn ok" data-act="ver-approve">APPROVE</button><button type="button" class="btn bad" data-act="ver-reject">REJECT</button></div>`;
    }
    if (ver.actionError) h += `<div class="err" role="alert" id="verActionErr">${esc(ver.actionError)}</div>`;
    return h;
  }

  function previewRows() {
    const at = (d) => new Date(Date.now() - d * 864e5).toISOString();
    const row = (id, name, flat, phone, email, days, extra) => Object.assign({ id, role: "resident", full_name: name, name, apartment: flat, phone, email, photo_path: "", created_at: at(days), verification_status: "pending", account_status: "active" }, extra || {});
    return [
      row("preview-1", "Sample Resident One", "Flat 4B", "+2348000000001", "sample.one@example.com", 1),
      row("preview-2", "Sample Resident Two", "Flat 2A", "+2348000000002", "", 3),
      row("preview-3", "Sample Resident Three", "Block C, Flat 12", "+2348000000003", "sample.three.with.a.long.address@example-estate-mail.com", 6),
      row("preview-4", "Sample Verified Resident", "Flat 1", "+2348000000004", "sample.four@example.com", 20, { verification_status: "verified" })
    ];
  }
  function verHtml() {
    if (!PREVIEW && !(MODE === "cloud" && me && me.role === "caretaker")) return `<p class="mute">Resident verification is available to the estate caretaker after sign-in. The estate server must be connected.</p>`;
    if (ver.loading && !ver.loaded) return `<p class="mute" role="status" id="verLoading">Loading residents…</p>`;
    if (!ver.loaded) return `<div class="err" role="alert">${esc(ver.error || "Residents could not be loaded from the estate server.")}</div><button type="button" class="btn ghost sm" data-act="ver-retry">Try again</button>`;
    if (ver.selectedId) {
      const r = verRow(ver.selectedId);
      if (r) return verDetailHtml(r);
      ver.selectedId = "";
    }
    return verListHtml();
  }

  function rVer(force = false) {
    const box = $("verBox");
    if (!box) return;
    const typing = document.activeElement && document.activeElement.id === "verReason" && box.contains(document.activeElement);
    if (typing && !force) return;
    const html = verHtml();
    if (!force && html === verLast) return;
    verLast = html;
    box.innerHTML = html;
    const ta = $("verReason");
    if (force && ta) ta.focus();
  }

  async function verResync() {
    await loadVerification(true);
    await hydratePhotos();
    render();
    rVer(true);
  }

  async function verDecide(decision) {
    if (ver.busy) return;
    const row = verRow(ver.selectedId);
    if (!row) return;
    if (PREVIEW) {
      row.verification_status = decision === "approve" ? "verified" : "rejected";
      row.verified_at = new Date().toISOString();
      ver.step = "";
      ver.actionError = "";
      ver.notice = "Preview only. " + row.full_name + " would be " + (decision === "approve" ? "approved" : "rejected") + ". Nothing was saved.";
      rVer(true);
      return;
    }
    if (MODE !== "cloud" || !sb || !me || me.role !== "caretaker") {
      ver.actionError = "The decision was not saved. The estate server is not connected.";
      rVer(true);
      return;
    }
    ver.busy = true;
    ver.actionError = "";
    rVer(true);
    let res = null;
    let failure = "";
    try {
      res = await rpc("review_member_verification", {
        p_target_member_id: row.id,
        p_decision: decision,
        p_reason: decision === "reject" ? ver.reason.trim() : null
      });
      if (!res || res.ok !== true) failure = VERR[res && res.error] || "The decision was not saved.";
      else if (res.verification_status !== (decision === "approve" ? "verified" : "rejected")) failure = "The server returned an unexpected result. Refresh and check this resident.";
    } catch (e) {
      failure = "The decision was not saved. The estate server did not respond.";
    }
    ver.busy = false;
    if (failure) {
      ver.actionError = failure;
      if (res && (res.error === "not_pending" || res.error === "not_found")) {
        ver.step = "";
        ver.selectedId = "";
        ver.notice = "This resident has already been reviewed. The queue was refreshed.";
        await verResync();
        return;
      }
      rVer(true);
      return;
    }
    const name = row.full_name;
    row.verification_status = res.verification_status;
    row.verified_at = res.reviewed_at || new Date().toISOString();
    ver.step = "";
    ver.reason = "";
    ver.actionError = "";
    ver.notice = decision === "approve" ? name + " was approved and is now verified." : name + " was rejected. The reason was recorded.";
    await verResync();
  }

  function verAct(name, id) {
    if (ver.busy) return;
    const r = name === "ver-open" ? verRow(id) : verRow(ver.selectedId);
    if (name === "ver-open") {
      if (!r) return;
      Object.assign(ver, { selectedId: r.id, step: "", reason: "", actionError: "", notice: "" });
      rVer(true);
      const box = $("verBox");
      if (box && box.scrollIntoView) box.scrollIntoView({ block: "start" });
      return;
    }
    if (name === "ver-retry") { ver.error = ""; ver.loaded = false; ver.loading = false; rVer(true); verResync(); return; }
    if (name === "ver-back") { Object.assign(ver, { selectedId: "", step: "", reason: "", actionError: "" }); rVer(true); return; }
    if (!r) return;
    if (name === "ver-approve") { Object.assign(ver, { step: "approve-confirm", actionError: "", notice: "" }); rVer(true); return; }
    if (name === "ver-reject") { Object.assign(ver, { step: "reject-reason", actionError: "", notice: "" }); rVer(true); return; }
    if (name === "ver-cancel") { Object.assign(ver, { step: "", reason: "", actionError: "" }); rVer(true); return; }
    if (name === "ver-edit-reason") { ver.step = "reject-reason"; ver.actionError = ""; rVer(true); return; }
    if (name === "ver-reject-next") {
      const text = ($("verReason") ? $("verReason").value : ver.reason).trim();
      ver.reason = text;
      if (!text) { ver.actionError = "Enter a reason for the rejection."; rVer(true); return; }
      if (text.length > 1000) { ver.actionError = "The reason is too long. Use 1000 characters or fewer."; rVer(true); return; }
      ver.actionError = "";
      ver.step = "reject-confirm";
      rVer(true);
      return;
    }
    if (name === "ver-confirm-approve" && ver.step === "approve-confirm") return verDecide("approve");
    if (name === "ver-confirm-reject" && ver.step === "reject-confirm") return verDecide("reject");
  }

  async function refreshCloud() {
    if (!sb || !me) return;
    try {
      const profile = await rpc("my_profile");
      if (!profile || !profile.ok) { const t = await noMembershipText(); me = null; showAuth(t); return; }
      me = profile.member;
      myVerification = me.verification_status || "";
      S.estate = profile.estate.name;
      S.address = profile.estate.address;
      S.logoPath = profile.estate.logo_path || "";

      // Pending/rejected/revoked/suspended accounts must still be able to see
      // their own status, but must not query operational visitor/gate data.
      if (!memberIsOperational(me)) {
        // Stop any active camera stream immediately if this session loses access.
        stopCam();
        gateResult = null;
        S.passes = [];
        S.log = [];
        roster = [];
        directory = [];
        verificationQueue = [];
        verificationQueueError = "";
        shiftEvents = [];
        myShift = null;
        await hydratePhotos();
        setNet("connected");
        render();
        return;
      }

      await rpc("expire_due_passes");
      const passRes = await sb.from("visitor_passes_safe").select("*").order("created_at", { ascending: true });
      if (passRes.error) throw passRes.error;
      const eventRes = await sb.from("pass_events").select("*").order("created_at", { ascending: false }).limit(200);
      if (eventRes.error) throw eventRes.error;
      roster = (await rpc("active_roster")) || [];
      directory = (await rpc("visible_directory")) || [];
      verificationQueue = [];
      verificationQueueError = "";
      if (me.role === "caretaker") await loadVerification(true);
      else { resetVerification(); myVerification = me.verification_status || ""; }
      if (me.role === "resident") {
        for (const row of passRes.data || []) {
          if (!secrets[row.id]) {
            const sec = await rpc("get_my_pass_secrets", { p_id: row.id });
            if (sec && sec.ok) secrets[row.id] = sec;
          }
        }
      }
      S.passes = (passRes.data || []).map(mapPass);
      S.host = me.name;
      S.flat = me.apartment || "";
      if (me.role === "caretaker" || me.role === "security") {
        const ev = await sb.from("security_shift_events").select("event_type, created_at, details").order("created_at", { ascending: false }).limit(30);
        shiftEvents = ev.error ? [] : (ev.data || []);
      } else shiftEvents = [];
      await loadMyShift();
      await hydratePhotos();
      S.log = (eventRes.data || []).map((ev) => ({
        t: new Date(ev.created_at).getTime(),
        msg: eventLine(ev) + (ev.details && ev.details.public_code ? " (" + ev.details.public_code + ")" : ""),
        kind: /denied|expired|cancel|invalid|rejected/.test(ev.event_type) ? "bad" : /approved|entry_confirmed|clock_in/.test(ev.event_type) ? "ok" : ""
      }));
      setNet("connected");
      render();
    } catch (e) {
      setNet("Online verification is unavailable. Contact the estate supervisor.");
      if ($("terr")) err(e.message || "The server did not respond.");
    }
  }

  function listen() {
    if (!sb || !me) return;
    if (channel) sb.removeChannel(channel);
    channel = sb.channel("estate-" + me.estate_id)
      .on("postgres_changes", { event: "*", schema: "public", table: "visitor_passes", filter: "estate_id=eq." + me.estate_id }, () => refreshCloud())
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "pass_events", filter: "estate_id=eq." + me.estate_id }, (payload) => {
        const row = payload.new || {};
        if (me.role === "resident" && row.event_type === "approval_requested" && $("notes")) {
          $("notes").innerHTML = `<div class="note"><b>A visitor is at the gate</b><div class="mute">Open Activities to approve or decline. This is an in-app alert, not an SMS.</div><div class="row"><button type="button" class="btn sm" data-act="goto" data-v="passes">Open Activities</button></div></div>`;
        }
        refreshCloud();
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "security_shifts", filter: "estate_id=eq." + me.estate_id }, () => refreshCloud())
      .on("postgres_changes", { event: "*", schema: "public", table: "estates", filter: "id=eq." + me.estate_id }, () => refreshCloud())
      .on("postgres_changes", { event: "*", schema: "public", table: "estate_members", filter: "estate_id=eq." + me.estate_id }, () => refreshCloud())
      .subscribe((status) => {
        if (status === "SUBSCRIBED") setNet("connected");
        else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") setNet("Reconnecting…");
        else if (status === "CLOSED") setNet("Disconnected");
      });
  }

  // Sign up / Log in (Task 7).
  // Sign up: the person picks who they are (resident, security, caretaker), fills that role's details,
  // adds a photo and a password. Log in afterwards needs only phone (or Gmail for the caretaker) + password.
  // The role chosen at sign-up only decides which pending record the database creates. It never grants
  // access: my_role() still needs the caretaker's verification (or the owner's appointment for the caretaker).
  const SIGNUP_ROLES = {
    resident: { name: "Resident", desc: "Create your resident account. The estate caretaker verifies you before you can create visitor passes.", flat: true, email: false },
    security: { name: "Security", desc: "Create your security account. The estate caretaker verifies you before you can use the gate.", flat: false, email: false },
    caretaker: { name: "Caretaker", desc: "Create the caretaker account. The estate owner confirms it before you can manage the estate.", flat: false, email: true }
  };
  const CARETAKER_WAIT = "Your caretaker application was received. The estate owner will confirm it. Log in again after that.";
  const SIGNUP_INCOMPLETE = "Your sign-up was not finished. Tap Sign up and enter the same details again to finish.";
  let signupRole = "";
  // Caretaker sign-up is offered only while the database confirms it is open (before the first caretaker is
  // appointed). Anything else, including no answer, keeps it hidden. Preview mode always shows it for review.
  let caretakerSignupOpen = PREVIEW;
  let authBusy = false;
  let suBlob = null;
  let suUrl = "";
  // Password recovery is deliberately separate from account registration and membership state.
  // Email recovery is authorised by Supabase's PASSWORD_RECOVERY session event. Phone recovery
  // verifies an existing phone account with SMS OTP (shouldCreateUser:false) before changing its password.
  let recoveryPhone = "";
  let recoveryPhoneVerified = false;
  let passwordRecoveryActive = false;
  let recoveryBusy = false;
  const RECOVERY_SESSION_KEY = "ep-password-recovery";

  // The Supabase session persists across a reload; remember that it is a recovery session too.
  // The marker is tab-scoped and contains no credential or password-reset token.
  function saveRecoveryMarker(source) {
    try {
      const value = source === "phone" ? (recoveryPhone ? "phone:" + recoveryPhone : "") : "email";
      if (value) sessionStorage.setItem(RECOVERY_SESSION_KEY, value);
      else sessionStorage.removeItem(RECOVERY_SESSION_KEY);
    } catch (e) { /* recovery still works for the current page if storage is unavailable */ }
  }
  function readRecoveryMarker() {
    try { return sessionStorage.getItem(RECOVERY_SESSION_KEY) || ""; } catch (e) { return ""; }
  }
  function clearRecoveryMarker() {
    try { sessionStorage.removeItem(RECOVERY_SESSION_KEY); } catch (e) { /* storage may be unavailable */ }
  }

  // Residents and security sign in with Supabase native phone/password Auth, using the phone in E.164
  // form (+234... for Nigerian numbers). The caretaker signs in with the email address and password.
  // The text typed on the login screen decides which: anything containing "@" is an email.
  // Returns { email } or { phone } (without the password), or null when the text is neither.
  function loginIdentityFor(raw) {
    const v = String(raw || "").trim();
    if (!v) return null;
    if (v.includes("@")) { const m = validEmail(v); return m ? { email: m.toLowerCase() } : null; }
    const p = normContactPhone(v);
    return p ? { phone: p } : null;
  }

  function setAuthError(message) { $("aerr").textContent = message || ""; }
  function setSignupError(message, showLogin) {
    $("signupErr").textContent = message || "";
    $("signupToLogin").hidden = !(message && showLogin);
  }

  function paintCaretakerCard() { const c = $("roleCaretaker"); if (c) c.hidden = !caretakerSignupOpen; }
  // Asks the database (callable before login). Only an answer of exactly true opens the option; an error,
  // a missing server or any other answer closes it.
  async function refreshCaretakerSignup() {
    if (PREVIEW) { caretakerSignupOpen = true; paintCaretakerCard(); return true; }
    let open = false;
    try { if (sb) open = (await rpc("caretaker_signup_available")) === true; } catch (e) { open = false; }
    caretakerSignupOpen = open; paintCaretakerCard();
    return open;
  }

  function showAuthPanel(which, message) {
    const ids = {
      home: "authHome", role: "signupRole", signup: "signupForm", login: "authForm",
      recover: "recoveryRequestForm", otp: "recoveryOtpForm", reset: "recoveryResetForm"
    };
    Object.keys(ids).forEach((k) => { $(ids[k]).hidden = k !== which; });
    $("authNote").textContent = which === "home" ? (message || "") : "";
    $("pw").value = ""; $("suPw").value = ""; $("suPw2").value = "";
    document.querySelectorAll(".pw input").forEach((i) => { i.type = "password"; });
    document.querySelectorAll(".pw .eye").forEach((b) => { b.setAttribute("aria-pressed", "false"); b.setAttribute("aria-label", "Show password"); });
    ["recoveryRequestErr", "recoveryOtpErr", "recoveryResetErr"].forEach((id) => { if ($(id)) $(id).textContent = ""; });
    ["recoveryRequestStatus", "recoveryResetStatus"].forEach((id) => { if ($(id)) $(id).textContent = ""; });
    setAuthError(""); setSignupError("");
    if (which === "login") $("em").focus();
    else if (which === "signup") $("suName").focus();
    else if (which === "recover") $("recoveryIdentity").focus();
    else if (which === "otp") $("recoveryOtp").focus();
    else if (which === "reset") { $("recoveryNewPassword").value = ""; $("recoveryConfirmPassword").value = ""; $("recoveryNewPassword").focus(); }
    else { const h = $(which === "home" ? "authHomeHead" : "signupRoleHead"); if (h) h.focus(); }
    if (which === "role") { if (!PREVIEW) caretakerSignupOpen = false; paintCaretakerCard(); refreshCaretakerSignup(); }
  }

  function resetSignup() {
    ["suName", "suPhone", "suFlat", "suEmail", "suPw", "suPw2", "suPhoto"].forEach((id) => { if ($(id)) $(id).value = ""; });
    suBlob = null;
    if (suUrl) { try { URL.revokeObjectURL(suUrl); } catch (e) { /* nothing to free */ } }
    suUrl = "";
    $("suPreview").hidden = true; $("suPreview").removeAttribute("src");
    $("suPhotoNote").textContent = "A clear photo of your face. It is shown to the caretaker when they verify you.";
  }

  function showSignupForm(role) {
    const r = SIGNUP_ROLES[role];
    if (!r || (role === "caretaker" && !caretakerSignupOpen)) { showAuthPanel("role"); return; }
    if (signupRole !== role) resetSignup();
    signupRole = role;
    const card = document.querySelector('.role-card[data-signup-role="' + role + '"]');
    $("signupForm").className = "role-" + role;
    $("signupIco").innerHTML = card ? card.querySelector(".role-ico").innerHTML : "";
    $("signupRoleName").textContent = r.name + " sign-up";
    $("signupDesc").textContent = r.desc;
    $("suFlatRow").hidden = !r.flat;
    $("suEmailRow").hidden = !r.email;
    showAuthPanel("signup");
  }

  function authErrorText(error) {
    const code = String(error.code || ""), status = error.status, msg = String(error.message || "").toLowerCase();
    if (code === "invalid_credentials" || /invalid login credentials/.test(msg)) return "Incorrect phone number, Gmail or password. Check them and try again.";
    if (code === "email_not_confirmed" || code === "phone_not_confirmed") return "This account has not been confirmed. Contact the estate caretaker.";
    if (code === "user_banned") return "This account cannot log in. Contact the estate caretaker.";
    if (status === 429 || /rate_limit/.test(code)) return "Too many attempts. Wait a few minutes and try again.";
    if (error.name === "AuthRetryableFetchError" || status === 0 || /fetch|network/.test(msg)) return "Could not reach the estate server. Check your connection and try again.";
    return "Log in failed. Check your details and try again.";
  }
  function signupErrorText(error) {
    const code = String(error.code || ""), status = error.status, msg = String(error.message || "").toLowerCase();
    if (code === "weak_password" || /password/.test(msg)) return "That password is too weak. Use at least 8 characters with letters and numbers.";
    if (code === "signup_disabled") return "Sign-ups are turned off on the estate server. Contact the estate owner.";
    if (code === "phone_provider_disabled") return "Phone sign-up is not switched on at the estate server. Contact the estate owner.";
    if (code === "sms_send_failed") return "The estate server could not send a confirmation message. Contact the estate owner.";
    if (code === "email_address_invalid" || code === "phone_number_invalid" || code === "validation_failed") return "The estate server did not accept those details. Contact the estate owner.";
    if (status === 429 || /rate_limit/.test(code)) return "Too many attempts. Wait a few minutes and try again.";
    if (error.name === "AuthRetryableFetchError" || status === 0 || /fetch|network/.test(msg)) return "Could not reach the estate server. Check your connection and try again.";
    return "Sign-up failed. Try again in a moment.";
  }
  const REGISTER_ERRORS = {
    invalid_name: "Enter your full name.",
    invalid_phone: "Use a Nigerian mobile number, or an international number starting with +.",
    invalid_flat: "Enter your flat number.",
    invalid_email: "Enter a valid Gmail address.",
    photo_required: "Your photo was not received. Add it again and retry.",
    already_registered: "This account is already registered. Log in instead.",
    identity_mismatch: "Your phone number or email does not match the account that was created. Start again.",
    no_estate: "No estate is set up on the server yet. Contact the estate owner.",
    estate_required: "More than one estate is set up, so this app cannot pick yours. Contact the estate owner.",
    not_signed_in: "Your session ended. Press Create account again.",
    caretaker_signup_closed: "Caretaker sign-up is closed because this estate already has a caretaker. Ask the estate caretaker for help."
  };

  function setBusy(on) {
    authBusy = on;
    ["em", "pw", "login", "authBack", "suName", "suPhone", "suFlat", "suEmail", "suPhoto", "suPw", "suPw2", "signupSubmit", "signupBack", "signupToLogin", "signupLoginLink", "loginSignupLink"]
      .forEach((id) => { if ($(id)) $(id).disabled = on; });
    $("login").textContent = on ? "Logging in…" : "Log in";
    $("signupSubmit").textContent = on ? "Creating account…" : "Create account";
    $("authForm").setAttribute("aria-busy", on ? "true" : "false");
    $("signupForm").setAttribute("aria-busy", on ? "true" : "false");
  }

  // Remove only this browser's session. A global sign-out would also end the person's other devices.
  async function dropLocalSession() {
    me = null;
    try { await sb.auth.signOut({ scope: "local" }); } catch (e) { /* the local session is cleared on the next load at worst */ }
  }

  // Used when an Auth session exists but there is no membership row: either a caretaker application that
  // is waiting, or a sign-up that stopped half-way (account created, registration not saved).
  async function noMembershipText() {
    try { const st = await rpc("my_signup_status"); if (st && st.ok) return CARETAKER_WAIT; } catch (e) { /* fall through */ }
    return SIGNUP_INCOMPLETE;
  }

  async function onAuthSubmit(ev) {
    ev.preventDefault();
    if (authBusy) return;
    setAuthError("");
    if (!sb) { setAuthError("The estate server is not connected."); return; }
    const raw = $("em").value.trim(), password = $("pw").value;
    if (!raw || !password) { setAuthError("Enter your phone number (or Gmail) and your password."); return; }
    const identity = loginIdentityFor(raw);
    if (!identity) { setAuthError("Enter the phone number you signed up with (a Nigerian number, or an international one starting with +), or your Gmail address."); return; }
    setBusy(true);
    try {
      let res;
      try { res = await sb.auth.signInWithPassword(Object.assign({}, identity, { password })); }
      catch (e) { setAuthError("Could not reach the estate server. Check your connection and try again."); return; }
      if (res.error) { setAuthError(authErrorText(res.error)); return; }
      // Logged in. Nothing is shown until the database says who this is.
      let profile;
      try { profile = await rpc("my_profile"); }
      catch (e) { await dropLocalSession(); setAuthError("Your account could not be verified. Try again in a moment."); return; }
      if (!profile || !profile.ok || !profile.member) {
        const text = await noMembershipText();
        await dropLocalSession();
        setAuthError(text);
        return;
      }
      $("pw").value = "";
      await enterCloud(profile);
    } finally { setBusy(false); }
  }

  function recoveryIdentityFor(raw) {
    const value = String(raw || "").trim();
    if (!value) return null;
    if (value.includes("@")) {
      const email = validEmail(value);
      return email ? { email: email.toLowerCase() } : null;
    }
    const phone = normContactPhone(value);
    return phone ? { phone } : null;
  }

  function setRecoveryBusy(on, submitId, label) {
    recoveryBusy = on;
    ["recoveryIdentity", "recoveryRequestSubmit", "recoveryRequestBack", "recoveryOtp", "recoveryOtpSubmit", "recoveryOtpBack", "recoveryNewPassword", "recoveryConfirmPassword", "recoveryResetSubmit", "recoveryResetCancel"]
      .forEach((id) => { if ($(id)) $(id).disabled = on; });
    if (submitId && $(submitId)) $(submitId).textContent = on ? label : ({
      recoveryRequestSubmit: "Continue", recoveryOtpSubmit: "Verify phone", recoveryResetSubmit: "Save new password"
    }[submitId] || "Continue");
  }

  function passwordRecoveryError(error, method) {
    const code = String((error && error.code) || "").toLowerCase();
    const status = error && error.status;
    const message = String((error && error.message) || "").toLowerCase();
    if (status === 429 || /rate.?limit|over_request_rate_limit/.test(code + " " + message)) return "Too many recovery attempts. Wait a few minutes before trying again.";
    if (method === "phone" && (code === "phone_provider_disabled" || code === "provider_disabled" || code === "sms_send_failed" || /sms.*(not configured|failed)|phone provider.*disabled/.test(message))) {
      return "Phone recovery needs the estate's Phone provider and an SMS delivery provider to be configured. Contact the estate owner.";
    }
    if (/otp_expired|token_expired|invalid.*otp|otp.*invalid|token.*invalid/.test(code + " " + message)) return "That verification code is invalid or has expired. Request another code and try again.";
    if (error && (error.name === "AuthRetryableFetchError" || status === 0 || /fetch|network/.test(message))) return "Could not reach the estate server. Check your connection and try again.";
    if (method === "email") return "The reset request could not be sent. Check the email address and try again, or contact the estate owner.";
    if (method === "reset") return "The password could not be updated. Your recovery session may have expired; start recovery again.";
    return "Phone recovery could not be started. Check the number or contact the estate owner.";
  }

  function showPasswordReset(source) {
    passwordRecoveryActive = true;
    if (source === "phone") recoveryPhoneVerified = true;
    saveRecoveryMarker(source);
    showAuth("");
    showAuthPanel("reset");
    $("recoveryResetNote").textContent = source === "phone"
      ? "Your phone number has been verified. Choose a new password for this account."
      : "Your password reset link has been verified. Choose a new password for this account.";
  }

  async function onRecoveryRequest(ev) {
    ev.preventDefault();
    if (recoveryBusy) return;
    $("recoveryRequestErr").textContent = "";
    $("recoveryRequestStatus").textContent = "";
    if (!sb) { $("recoveryRequestErr").textContent = "The estate server is not connected."; return; }
    const identity = recoveryIdentityFor($("recoveryIdentity").value);
    if (!identity) {
      $("recoveryRequestErr").textContent = "Enter the Gmail address or phone number linked to the account. Use a Nigerian mobile number or an international number starting with +.";
      $("recoveryIdentity").focus(); return;
    }
    const method = identity.email ? "email" : "phone";
    setRecoveryBusy(true, "recoveryRequestSubmit", method === "email" ? "Sending reset link…" : "Sending code…");
    try {
      if (method === "email") {
        // Supabase intentionally returns the same result whether or not the email exists.
        const { error } = await sb.auth.resetPasswordForEmail(identity.email, { redirectTo: pageBase() });
        if (error) { $("recoveryRequestErr").textContent = passwordRecoveryError(error, "email"); return; }
        $("recoveryRequestStatus").textContent = "If an account exists for that email, a password reset link has been sent. Check the inbox and spam folder.";
        $("recoveryRequestSubmit").textContent = "Request sent";
        $("recoveryRequestSubmit").disabled = true;
      } else {
        // signInWithOtp is used as possession verification for a forgotten phone password.
        // shouldCreateUser:false is essential: recovery must never create a replacement account.
        const { error } = await sb.auth.signInWithOtp({
          phone: identity.phone,
          options: { shouldCreateUser: false, channel: "sms" }
        });
        if (error) {
          const code = String(error.code || "").toLowerCase();
          const message = String(error.message || "").toLowerCase();
          if (code === "user_not_found" || /user not found|no user found/.test(message)) {
            // Do not reveal whether a phone number belongs to an account.
            $("recoveryRequestStatus").textContent = "If an account exists and SMS recovery is available, a verification code will be sent. If no code arrives, contact the estate caretaker.";
            return;
          }
          $("recoveryRequestErr").textContent = passwordRecoveryError(error, "phone");
          return;
        }
        recoveryPhone = identity.phone;
        recoveryPhoneVerified = false;
        passwordRecoveryActive = false;
        $("recoveryOtpNote").textContent = "If an account exists for " + identity.phone + ", a six-digit code has been sent by SMS. Enter that code to verify the phone. If no code arrives, contact the estate caretaker.";
        $("recoveryOtp").value = "";
        showAuthPanel("otp");
      }
    } catch (error) {
      $("recoveryRequestErr").textContent = passwordRecoveryError(error, method);
    } finally {
      setRecoveryBusy(false, "recoveryRequestSubmit");
      if (method === "email" && $("recoveryRequestStatus").textContent) {
        $("recoveryRequestSubmit").disabled = true;
        $("recoveryRequestSubmit").textContent = "Request sent";
      }
    }
  }

  async function onRecoveryOtpSubmit(ev) {
    ev.preventDefault();
    if (recoveryBusy) return;
    $("recoveryOtpErr").textContent = "";
    const token = String($("recoveryOtp").value || "").trim();
    if (!recoveryPhone) { $("recoveryOtpErr").textContent = "Start password recovery again and request a new code."; return; }
    if (!/^\d{6}$/.test(token)) { $("recoveryOtpErr").textContent = "Enter the six-digit code sent to your phone."; $("recoveryOtp").focus(); return; }
    setRecoveryBusy(true, "recoveryOtpSubmit", "Verifying…");
    try {
      const { data, error } = await sb.auth.verifyOtp({ phone: recoveryPhone, token, type: "sms" });
      if (error) { $("recoveryOtpErr").textContent = passwordRecoveryError(error, "phone"); return; }
      let user = data && data.user;
      if (!user || !user.phone) {
        try { const current = await sb.auth.getUser(); user = current && current.data && current.data.user; } catch (e) { user = null; }
      }
      if (!data || !data.session || !user || normContactPhone(user.phone) !== recoveryPhone) {
        try { await sb.auth.signOut({ scope: "local" }); } catch (e) { /* fail closed below */ }
        recoveryPhoneVerified = false;
        $("recoveryOtpErr").textContent = "The verified account did not match the phone number entered. Start recovery again.";
        return;
      }
      showPasswordReset("phone");
    } catch (error) {
      $("recoveryOtpErr").textContent = passwordRecoveryError(error, "phone");
    } finally {
      setRecoveryBusy(false, "recoveryOtpSubmit");
    }
  }

  async function onRecoveryResetSubmit(ev) {
    ev.preventDefault();
    if (recoveryBusy) return;
    $("recoveryResetErr").textContent = "";
    $("recoveryResetStatus").textContent = "";
    if (!sb || !passwordRecoveryActive || (recoveryPhone && !recoveryPhoneVerified)) {
      $("recoveryResetErr").textContent = "Your recovery session is not valid. Start password recovery again.";
      return;
    }
    const password = $("recoveryNewPassword").value;
    const confirmation = $("recoveryConfirmPassword").value;
    if (password.length < 8) { $("recoveryResetErr").textContent = "Use a password of at least 8 characters."; $("recoveryNewPassword").focus(); return; }
    if (password !== confirmation) { $("recoveryResetErr").textContent = "The two passwords do not match."; $("recoveryConfirmPassword").focus(); return; }
    setRecoveryBusy(true, "recoveryResetSubmit", "Saving password…");
    let passwordWasUpdated = false;
    let recoverySessionClosed = false;
    try {
      const { error } = await sb.auth.updateUser({ password });
      if (error) {
        const msg = String(error.message || "").toLowerCase();
        $("recoveryResetErr").textContent = error.code === "weak_password" || /password.*(weak|short)|weak.*password/.test(msg)
          ? "That password does not meet the estate server's password requirements. Choose a stronger password."
          : "The password could not be updated. Your recovery session may have expired; start again.";
        return;
      }
      passwordWasUpdated = true;
      // Leave the recovery session explicitly so the user proves the new password at the login screen.
      let signOutError = null;
      try {
        const signedOut = await sb.auth.signOut({ scope: "local" });
        signOutError = signedOut && signedOut.error;
      } catch (error) { signOutError = error; }
      if (signOutError) {
        // The password has changed. Keep the verified recovery state so Cancel can retry local sign-out.
        $("recoveryResetSubmit").disabled = true;
        $("recoveryResetStatus").textContent = "Your password was changed, but this device could not end the recovery session. Press Cancel to retry signing out, then log in with the new password.";
        return;
      }
      recoverySessionClosed = true;
      clearRecoveryMarker();
      recoveryPhone = ""; recoveryPhoneVerified = false; passwordRecoveryActive = false;
      showAuth("");
      showAuthPanel("login");
      setAuthError("Your password has been updated. Log in with your existing phone number or Gmail and the new password.");
    } catch (error) {
      if (passwordWasUpdated) {
        $("recoveryResetSubmit").disabled = true;
        $("recoveryResetStatus").textContent = "Your password was changed, but this device could not finish signing out. Press Cancel to retry, then log in with the new password.";
      } else {
        $("recoveryResetErr").textContent = passwordRecoveryError(error, "reset");
      }
    } finally {
      setRecoveryBusy(false, "recoveryResetSubmit");
      if (passwordWasUpdated && !recoverySessionClosed) $("recoveryResetSubmit").disabled = true;
    }
  }

  async function cancelPasswordRecovery() {
    if (sb && passwordRecoveryActive) {
      try { await sb.auth.signOut({ scope: "local" }); } catch (e) { /* local session expires normally */ }
    }
    recoveryPhone = ""; recoveryPhoneVerified = false; passwordRecoveryActive = false;
    clearRecoveryMarker();
    showAuth(""); showAuthPanel("login");
  }

  // Shrink and re-encode the photo so any phone camera photo fits the 2 MB storage limit.
  function prepPhoto(file) {
    return new Promise((resolve, reject) => {
      if (!file) { reject(new Error("Choose a photo.")); return; }
      const okType = ["image/jpeg", "image/png", "image/webp"].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name || "");
      if (!okType) { reject(new Error("Use a JPG, PNG or WebP photo.")); return; }
      if (file.size > 15 * 1024 * 1024) { reject(new Error("That photo is too large. Choose a smaller one.")); return; }
      const url = URL.createObjectURL(file);
      const img = new Image();
      img.onload = () => {
        try {
          const max = 800, scale = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
          const w = Math.max(1, Math.round(img.naturalWidth * scale)), h = Math.max(1, Math.round(img.naturalHeight * scale));
          const canvas = document.createElement("canvas");
          canvas.width = w; canvas.height = h;
          const ctx = canvas.getContext("2d");
          ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          canvas.toBlob((blob) => {
            URL.revokeObjectURL(url);
            if (blob) resolve(blob); else reject(new Error("That photo could not be read. Try another."));
          }, "image/jpeg", 0.85);
        } catch (e) { URL.revokeObjectURL(url); reject(new Error("That photo could not be read. Try another.")); }
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error("That photo could not be read. Try another.")); };
      img.src = url;
    });
  }

  async function onPhotoChosen() {
    const file = $("suPhoto").files && $("suPhoto").files[0];
    if (!file) return;
    setSignupError("");
    try {
      const blob = await prepPhoto(file);
      suBlob = blob;
      if (suUrl) { try { URL.revokeObjectURL(suUrl); } catch (e) { /* nothing to free */ } }
      suUrl = URL.createObjectURL(blob);
      $("suPreview").src = suUrl; $("suPreview").hidden = false;
      $("suPhotoNote").textContent = "Photo added. Choose another to replace it.";
    } catch (e) {
      suBlob = null; $("suPreview").hidden = true; $("suPhoto").value = "";
      setSignupError(e.message || "That photo could not be used.");
    }
  }

  async function onSignupSubmit(ev) {
    ev.preventDefault();
    if (authBusy) return;
    const role = signupRole, r = SIGNUP_ROLES[role];
    if (!r) { showAuthPanel("role"); return; }
    const name = $("suName").value.trim();
    const phone = normContactPhone($("suPhone").value);
    const flat = $("suFlat").value.trim();
    const mail = r.email ? validEmail($("suEmail").value) : "";
    const pw = $("suPw").value, pw2 = $("suPw2").value;
    const bad = (id, text) => { setSignupError(text); if ($(id)) $(id).focus(); };
    if (name.length < 2) return bad("suName", "Enter your full name.");
    if (!phone) return bad("suPhone", "Use a Nigerian mobile number, or an international number starting with +.");
    if (r.flat && !flat) return bad("suFlat", "Enter your flat number.");
    if (r.email && !mail) return bad("suEmail", "Enter your Gmail address.");
    if (!suBlob) return bad("suPhoto", "Add your photo.");
    if (pw.length < 8) return bad("suPw", "Use a password of at least 8 characters.");
    if (pw !== pw2) return bad("suPw2", "The two passwords do not match.");
    if (!sb) { setSignupError("The estate server is not connected."); return; }
    setSignupError("");
    // Check again before creating any account, so a closed option leaves nothing half-made behind.
    if (role === "caretaker" && !PREVIEW && !(await refreshCaretakerSignup())) {
      setSignupError(REGISTER_ERRORS.caretaker_signup_closed); return;
    }
    // Caretaker: email + password. Resident and Security: native phone (E.164) + password.
    const identity = r.email ? { email: mail.toLowerCase() } : { phone };
    const idWord = r.email ? "Gmail" : "phone number";
    setBusy(true);
    try {
      let session = null;
      let r1;
      try { r1 = await sb.auth.signUp(Object.assign({}, identity, { password: pw })); }
      catch (e) { setSignupError("Could not reach the estate server. Check your connection and try again."); return; }
      if (r1.error) {
        const exists = r1.error.code === "user_already_exists" || r1.error.code === "phone_exists" || r1.error.code === "email_exists" || /already (been )?registered/i.test(r1.error.message || "");
        if (!exists) { setSignupError(signupErrorText(r1.error)); return; }
        // The account may be left over from a sign-up that stopped half-way. Same password: finish it.
        let r2;
        try { r2 = await sb.auth.signInWithPassword(Object.assign({}, identity, { password: pw })); }
        catch (e) { setSignupError("Could not reach the estate server. Check your connection and try again."); return; }
        if (r2.error || !r2.data || !r2.data.session) { setSignupError("This " + idWord + " is already registered. Log in instead.", true); return; }
        let prof = null, st = null;
        try { prof = await rpc("my_profile"); if (!prof || !prof.ok) st = await rpc("my_signup_status"); } catch (e) { /* treat as unfinished */ }
        if ((prof && prof.ok) || (st && st.ok)) { await dropLocalSession(); setSignupError("This " + idWord + " is already registered. Log in instead.", true); return; }
        session = r2.data.session;
      } else {
        session = r1.data && r1.data.session;
        if (!session) { setSignupError("The account was created, but this estate server asks for " + (r.email ? "email" : "phone") + " confirmation, so sign-up cannot finish. Contact the estate owner."); return; }
      }
      const uid = session.user && session.user.id;
      const path = "signup/" + uid + "/avatar.jpg";
      const up = await sb.storage.from("estate-assets").upload(path, suBlob, { upsert: true, contentType: "image/jpeg", cacheControl: "0" });
      if (up.error) { setSignupError("Your account was created, but the photo did not upload. Press Create account again to retry."); return; }
      const reg = await rpc("register_member", { p_role: role, p_name: name, p_phone: phone, p_flat: r.flat ? flat : null, p_email: r.email ? mail : null, p_photo_path: path });
      if (!reg || reg.ok === false) {
        const code = reg && reg.error;
        setSignupError(REGISTER_ERRORS[code] || "Sign-up could not be completed. Press Create account again.", code === "already_registered");
        if (code === "caretaker_signup_closed") { caretakerSignupOpen = false; paintCaretakerCard(); }
        return;
      }
      resetSignup(); signupRole = "";
      if (reg.pending_caretaker) { await dropLocalSession(); showAuth(CARETAKER_WAIT); return; }
      await enterCloud(reg);
    } catch (e) {
      setSignupError("Sign-up could not be completed. Check your connection and press Create account again.");
    } finally { setBusy(false); }
  }

  function showAuth(message) {
    document.body.classList.add("role"); document.body.classList.remove("shell"); curView = ""; closeEditors();
    $("auth").hidden = false;
    document.querySelectorAll(".panel").forEach((p) => { if (p.id !== "auth") p.classList.remove("on"); });
    if ($("nav")) $("nav").innerHTML = "";
    if ($("account-state")) $("account-state").hidden = true;
    if ($("out")) $("out").hidden = true;
    if ($("sim")) { $("sim").textContent = ""; $("sim").hidden = true; }
    showAuthPanel("home", message);
  }

  // Review aid: #/signup and #/login open the new screens even when no Supabase project is connected.
  // Submitting then says the server is not connected. In a connected app this link does nothing.
  function authFromHash() {
    if (MODE === "cloud") return;
    const m = location.hash.match(/^#\/(signup|login)$/);
    if (!m) return;
    showAuth("");
    showAuthPanel(m[1] === "signup" ? "role" : "login");
  }

  async function enterCloud(preloaded) {
    const profile = preloaded || await rpc("my_profile");
    if (!profile || !profile.ok) { const t = await noMembershipText(); showAuth(t); setNet("connected"); return; }
    me = profile.member;
    $("auth").hidden = true;
    document.body.classList.add("role");
    paintNav();
    await refreshCloud();
    listen();
    if (memberIsOperational(me)) {
      showView(homeView());
    }
  }

  async function bootCloud() {
    try {
      const mod = await import("https://esm.sh/@supabase/supabase-js@2.49.4");
      sb = mod.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, { auth: { persistSession: true, autoRefreshToken: true } });
      sb.auth.onAuthStateChange((event, session) => {
        if (event === "PASSWORD_RECOVERY") {
          // Supabase emits this only after an email recovery link establishes a valid recovery session.
          passwordRecoveryActive = !!(session && session.user);
          if (passwordRecoveryActive) {
            recoveryPhone = ""; recoveryPhoneVerified = false;
            showPasswordReset("email");
          } else {
            clearRecoveryMarker();
          }
        }
        if (event === "SIGNED_OUT") {
          // A failed role check signs out before `me` is set, so only a real signed-in session shows this notice.
          clearRecoveryMarker();
          const was = !!me;
          me = null; secrets = {}; myShift = null; curView = ""; closeEditors(); resetVerification();
          if (was) showAuth("Signed out.");
        }
        if (event === "TOKEN_REFRESH_FAILED") { setNet("Authentication expired. Sign in again."); showAuth("Authentication expired. Sign in again."); }
      });
      const initial = currentRoute();
      const { data } = await sb.auth.getSession();
      const currentSession = data && data.session;
      const recoveryMarker = readRecoveryMarker();
      if (!passwordRecoveryActive && currentSession && recoveryMarker) {
        if (recoveryMarker === "email" && currentSession.user && currentSession.user.email) {
          passwordRecoveryActive = true;
          showPasswordReset("email");
        } else if (recoveryMarker.startsWith("phone:")) {
          const markedPhone = recoveryMarker.slice(6);
          try {
            const current = await sb.auth.getUser();
            const user = current && current.data && current.data.user;
            if (user && user.phone && normContactPhone(user.phone) === markedPhone) {
              recoveryPhone = markedPhone;
              showPasswordReset("phone");
            } else {
              clearRecoveryMarker();
            }
          } catch (e) { clearRecoveryMarker(); }
        } else {
          clearRecoveryMarker();
        }
      }
      if (passwordRecoveryActive && currentSession) {
        showAuth(""); showAuthPanel("reset");
        $("recoveryResetNote").textContent = recoveryPhoneVerified
          ? "Your phone number has been verified. Choose a new password for this account."
          : "Your password reset link has been verified. Choose a new password for this account.";
        setNet("connected");
        return;
      }
      if (passwordRecoveryActive && !currentSession) {
        passwordRecoveryActive = false;
        recoveryPhone = ""; recoveryPhoneVerified = false;
        clearRecoveryMarker();
      }
      if (initial.kind === "ticket") {
        setNet("connected");
        await route();
        return;
      }
      if (initial.kind === "verify") {
        if (data.session) {
          try { await enterCloud(); if (passwordRecoveryActive) { showAuth(""); showAuthPanel("reset"); } } catch (e) { setNet("Online verification is unavailable. Contact the estate supervisor."); }
        } else setNet("connected");
        await route();
        return;
      }
      if (!data.session) { showAuth(""); setNet("connected"); return; }
      await enterCloud();
      if (passwordRecoveryActive) { showAuth(""); showAuthPanel("reset"); }
    } catch (e) {
      setNet("Online verification is unavailable. Contact the estate supervisor.");
      showAuth("Could not reach the estate server. Admission was not authorised on this device.");
    } finally {
      dismissSplash();
    }
  }

  function resultFromPass(p) {
    if (!p) return { tone: "bad", title: "INVALID", body: "ACCESS DENIED. This credential is not recognised. Do not admit.", confirm: false, pass: null };
    const copy = {
      ready: ["ok", "APPROVED", "Identity verification required. Confirm entry after checking the visitor.", true],
      awaiting: ["warn", "WAITING FOR APPROVAL", "Hold the visitor at the gate until the resident responds.", false],
      used: ["bad", "USED", "ENTRY NOT AUTHORISED. This pass was already used.", false],
      denied: ["bad", "DECLINED", "The resident declined this visit. Do not admit.", false],
      cancelled: ["bad", "CANCELLED", "ENTRY NOT AUTHORISED. The resident cancelled this invitation.", false],
      expired: ["bad", "EXPIRED", "ENTRY NOT AUTHORISED. This invitation has expired.", false],
      active: ["warn", "NOT SCANNED YET", "Scan the pass or check the phrase before admission.", false]
    };
    const row = copy[p.status] || ["bad", "INVALID", "ACCESS DENIED.", false];
    return { tone: row[0], title: row[1], body: row[2], confirm: row[3], pass: p };
  }
  function resultFromServer(d) {
    if (!d || d.ok === false) {
      const error = d && d.error;
      if (error === "not_on_duty") return { tone: "bad", title: "NOT ON DUTY", body: "Clock in on your own account before verifying a visitor. Admission is not authorised.", confirm: false, pass: null };
      if (error === "rate_limited") return { tone: "bad", title: "TOO MANY ATTEMPTS", body: "Phrase checking is paused for a few minutes.", confirm: false, pass: null };
      if (error === "restricted") return { tone: "bad", title: "ACCESS DENIED", body: "Estate Pass verification is restricted to authorised security personnel.", confirm: false, pass: null };
      return { tone: "bad", title: "INVALID", body: "ACCESS DENIED.", confirm: false, pass: null };
    }
    const pass = { id: d.public_code, uuid: d.pass_id, status: d.status, name: d.visitor_name, ph: d.visitor_phone, host: d.resident_name, flat: d.apartment, exp: new Date(d.expires_at).getTime(), created: new Date(d.valid_from).getTime(), mode: d.admission_preference, phone: d.resident_phone };
    const card = resultFromPass(pass);
    card.pass.residentPhone = d.resident_phone;
    return card;
  }

  async function verifyToken(token) {
    if (MODE !== "cloud" || !sb) { gateResult = offlineCard(); render(); return; }
    try {
      const data = await rpc("verify_gate_token", { p_token: token });
      gateResult = resultFromServer(data);
      await refreshCloud();
    } catch (e) {
      gateResult = offlineCard();
      setNet("Online verification is unavailable. Contact the estate supervisor.");
      render();
    }
  }
  async function verifyPhrase(phrase) {
    if (MODE !== "cloud" || !sb) { gateResult = offlineCard(); render(); return; }
    try {
      const data = await rpc("verify_phrase", { p_phrase: phrase.trim().toLowerCase().replace(/\s+/g, "-") });
      gateResult = resultFromServer(data);
      await refreshCloud();
    } catch (e) {
      gateResult = offlineCard();
      render();
    }
  }

  function shownPhoto(pathOrUrl) {
    if (!pathOrUrl) return "";
    if (String(pathOrUrl).startsWith("data:") || String(pathOrUrl).startsWith("http")) return pathOrUrl;
    return photoUrls[pathOrUrl] || "";
  }
  async function hydratePhotos() {
    if (!sb) return;
    const paths = new Set();
    if (me && me.photo_path) paths.add(me.photo_path);
    if (S.logoPath) paths.add(S.logoPath);
    roster.forEach((o) => { if (o.photo_path) paths.add(o.photo_path); });
    directory.forEach((d) => { if (d.photo_path) paths.add(d.photo_path); });
    ver.rows.forEach((d) => { if (d.photo_path) paths.add(d.photo_path); });
    verificationQueue.forEach((d) => { if (d.photo_path) paths.add(d.photo_path); });
    await Promise.all([...paths].map(async (path) => {
      if (photoUrls[path] && Date.now() - (photoAt[path] || 0) < 50 * 60 * 1000) return;
      const signed = await sb.storage.from("estate-assets").createSignedUrl(path, 3600);
      if (signed.data && signed.data.signedUrl) { photoUrls[path] = signed.data.signedUrl; photoAt[path] = Date.now(); }
    }));
  }
  function fileProblem(file) {
    if (!file) return "Choose an image.";
    const okType = ["image/jpeg", "image/png", "image/webp"].includes(file.type) || /\.(jpe?g|png|webp)$/i.test(file.name || "");
    if (!okType) return "Use a JPG, PNG or WebP photograph.";
    if (file.size > 2 * 1024 * 1024) return "That image is larger than 2 MB.";
    return "";
  }
  function readDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }
  function roleLabel(role) {
    if (role === "resident") return "Resident";
    if (role === "security") return "Security Personnel";
    if (role === "caretaker") return "Estate Caretaker";
    return role || "";
  }
  function dutyText() {
    if (!myShift) return "Off duty";
    if (myShift.status === "active" && myShift.actual_clock_in && !myShift.actual_clock_out) return "On duty";
    if (myShift.status === "scheduled") return "Scheduled, not clocked in";
    return "Off duty";
  }
  function hoursText() {
    if (!myShift || !myShift.scheduled_start || !myShift.scheduled_end) return "";
    return fmtDT(new Date(myShift.scheduled_start).getTime()) + " – " + fmtDT(new Date(myShift.scheduled_end).getTime());
  }
  function gateName() {
    const g = myShift && myShift.gate_posts;
    if (!g) return "";
    return g.name || "";
  }
  function emptyPerson(slot) {
    return {
      name: "", phone: "", email: "", flat: "",
      role: slot === "tenant" ? "Resident" : slot === "gate" ? "Security Personnel" : "Estate Caretaker",
      photo: "", gate: "", duty: slot === "gate" ? "Not signed in" : "", hours: ""
    };
  }
  function selfPerson(slot) {
    const expected = slot === "tenant" ? "resident" : slot === "gate" ? "security" : "caretaker";
    if (!(MODE === "cloud" && me && me.role === expected)) return emptyPerson(slot);
    return {
      name: me.name || "",
      phone: me.phone || "",
      email: me.email || "",
      flat: me.apartment || "",
      role: roleLabel(me.role),
      photo: me.photo_path || "",
      gate: gateName(),
      duty: dutyText(),
      hours: hoursText(),
      verification_status: me.verification_status || "",
      account_status: me.account_status || "",
      membership_status: me.membership_status || ""
    };
  }
  function formEl(slot) {
    return slot === "tenant" ? $("ownProfile") : slot === "gate" ? $("ownG") : $("ownC");
  }
  function cardEl(slot) {
    return slot === "tenant" ? $("profT") : slot === "gate" ? $("profG") : $("profC");
  }
  function ensureDraft(slot) {
    if (drafts[slot]) return drafts[slot];
    const person = selfPerson(slot);
    drafts[slot] = { name: person.name, phone: person.phone, email: person.email, photoFile: null, photoPreview: "", removePhoto: false, dirty: false };
    return drafts[slot];
  }
  function syncDraftFromDom(slot) {
    const d = ensureDraft(slot);
    const n = $(slot + "Name");
    if (!n) return d;
    const phone = $(slot + "Phone");
    const email = $(slot + "Email");
    const next = n.value + "|" + (phone ? phone.value : "") + "|" + (email ? email.value : "");
    const prev = d.name + "|" + d.phone + "|" + d.email;
    d.name = n.value;
    d.phone = phone ? phone.value : "";
    d.email = email ? email.value : "";
    if (next !== prev) d.dirty = true;
    return d;
  }
  function photoNote(slot) {
    const d = drafts[slot];
    if (d && d.photoPreview) return "New photograph selected. It is saved when you press SAVE CHANGES.";
    if (d && d.removePhoto) return "Photograph will be removed when you press SAVE CHANGES.";
    return "Tap the photograph to change or remove it.";
  }
  function photoSrc(slot) {
    const d = ensureDraft(slot), person = selfPerson(slot);
    return d.photoPreview || (!d.removePhoto && shownPhoto(person.photo)) || "";
  }
  function showPreview(slot) {
    const form = formEl(slot);
    if (!form) return;
    const img = form.querySelector(".photo-ctl img");
    const note = form.querySelector(".photo-note");
    const src = photoSrc(slot);
    if (img) img.src = src || avatar((drafts[slot] && drafts[slot].name) || selfPerson(slot).name || "?");
    if (note) note.textContent = photoNote(slot);
    const menu = form.querySelector(".photo-menu");
    if (menu) {
      menu.hidden = true;
      const rm = menu.querySelector(".photo-remove"); if (rm) rm.hidden = !src;
      const c = form.querySelector(".photo-ctl"); if (c) c.setAttribute("aria-expanded", "false");
    }
  }
  function verificationBadge(person) {
    if (!person) return "";
    const verified = person.verified === true || (person.verification_status === "verified" && person.account_status === "active");
    return verified ? `<span class="verified-badge" title="Estate verification completed">✓ Verified</span>` : "";
  }
  function profileSummary(person) {
    const src = shownPhoto(person.photo) || avatar(person.name || "?");
    const bits = [
      `<div class="profile-name"><b>${esc(person.name || "No name yet")}</b>${verificationBadge(person)}</div>`,
      `<div class="mute">${esc(person.role)}${person.flat ? " · " + esc(person.flat) : ""}</div>`,
      `<div class="mute">${esc(person.phone || "No phone yet")}</div>`,
      `<div class="mute">${esc(person.email || "No contact email yet")}</div>`
    ];
    if (person.role === "Resident" && person.verification_status && person.verification_status !== "verified") {
      bits.push(`<div>${vChip(person.verification_status)}</div>`);
    }
    if (person.role === "Security Personnel") {
      bits.push(`<div class="mute">${esc(person.gate ? "Gate: " + person.gate : "No gate assigned")}</div>`);
      bits.push(`<div class="mute">${esc(person.duty || "Off duty")}${person.hours ? " · " + esc(person.hours) : ""}</div>`);
    }
    return `<div class="profile-card"><button type="button" class="avatar-btn" data-photo="${esc(src)}" data-name="${esc(person.name || "Profile")}" aria-label="Enlarge profile photograph"><img class="avatar" alt="" src="${esc(src)}"></button><div class="profile-meta">${bits.join("")}</div></div>`;
  }
  // Passport-style profile: medium photo on top, details written underneath. Used for the Caretaker section
  // (Security and Resident sidebars) and for each member's own details in the Profile section.
  function telHref(v) { const n = String(v || "").replace(/[^\d+]/g, ""); return n ? "tel:" + n : ""; }
  function passportHtml(person, opts) {
    opts = opts || {};
    const name = person.name || "No name yet";
    const src = shownPhoto(person.photo) || avatar(name);
    const rows = [];
    if (person.flat) rows.push(["Flat", esc(person.flat)]);
    if (opts.estate) rows.push(["Estate", esc(opts.estate)]);
    if (person.phone) { const h = telHref(person.phone); rows.push(["Phone", h ? `<a href="${esc(h)}">${esc(person.phone)}</a>` : esc(person.phone)]); }
    else if (opts.showEmpty) rows.push(["Phone", `<span class="mute">No phone yet</span>`]);
    if (person.email) rows.push(["Email", esc(person.email)]);
    else if (opts.showEmpty) rows.push(["Email", `<span class="mute">No contact email yet</span>`]);
    if (person.role === "Security Personnel") {
      rows.push(["Gate", person.gate ? esc(person.gate) : `<span class="mute">No gate assigned</span>`]);
      rows.push(["Duty", esc(person.duty || "Off duty") + (person.hours ? " · " + esc(person.hours) : "")]);
    }
    if (opts.status && person.verification_status && person.verification_status !== "verified") rows.push(["Status", vChip(person.verification_status)]);
    return `<article class="passport" aria-label="${esc(name)}, ${esc(person.role || "profile")}"><button type="button" class="avatar-btn passport-photo" data-photo="${esc(src)}" data-name="${esc(name)}" aria-label="Enlarge photograph of ${esc(name)}"><img class="avatar" alt="" src="${esc(src)}"></button><div class="passport-body"><div class="passport-id"><span class="passport-role">${esc(person.role || "")}</span><div class="profile-name passport-name"><b>${esc(name)}</b>${verificationBadge(person)}</div></div>${rows.length ? `<dl class="passport-kv">${rows.map((r) => `<div><dt>${r[0]}</dt><dd>${r[1]}</dd></div>`).join("")}</dl>` : ""}${opts.edit ? `<button type="button" class="btn ghost sm passport-edit" data-act="edit-profile" data-slot="${esc(opts.edit)}" aria-expanded="${opts.editing ? "true" : "false"}">${opts.editing ? "Cancel" : "Edit profile"}</button>` : ""}</div></article>`;
  }
  const cardSig = {};
  function profCardEl(slot) { return slot === "tenant" ? $("cardT") : slot === "gate" ? $("cardG") : $("cardC"); }
  // The member's own details live in the Profile section only. Edit profile opens the (collapsed) editor below.
  function paintProfileCard(slot) {
    const box = profCardEl(slot);
    if (!box) return;
    const signedIn = MODE === "cloud" && !!me && me.role === (slot === "tenant" ? "resident" : slot === "gate" ? "security" : "caretaker");
    const html = signedIn ? passportHtml(selfPerson(slot), { edit: slot, editing: !!editOpen[slot], status: true, showEmpty: true }) : "";
    if (html !== cardSig[slot]) { cardSig[slot] = html; box.innerHTML = html; }
  }
  function paintProfile(slot) {
    const card = cardEl(slot);
    const form = formEl(slot);
    if (!card || !form) return;
    const person = selfPerson(slot);
    const open = !!editOpen[slot];
    if (!card.firstElementChild) card.innerHTML = `<div class="pchip"><img class="avatar" alt="" width="48" height="48"><span class="chip-name"></span></div><p class="mute pnote"></p>`;
    const pb = card.firstElementChild, pimg = pb.querySelector("img"), pnm = pb.querySelector(".chip-name");
    const psrc = shownPhoto(person.photo) || (person.photo ? pimg.getAttribute("src") || "" : avatar(person.name || "?"));
    if (psrc && pimg.getAttribute("src") !== psrc) pimg.src = psrc;
    const pname = person.name || "No name yet";
    if (pnm.textContent !== pname) pnm.textContent = pname;
    const pn = card.querySelector(".pnote"), pt = MODE === "cloud" && me ? "" : "Your profile loads after you sign in. Nothing is stored on this device.";
    if (pn.textContent !== pt) pn.textContent = pt;
    paintProfileCard(slot);
    form.classList.toggle("open", open);
    form.inert = !open;
    form.setAttribute("aria-hidden", open ? "false" : "true");
    if (!open) return;
    const dirty = drafts[slot] && drafts[slot].dirty;
    if (form.dataset.built === "1" && (dirty || form.contains(document.activeElement))) return;
    const d = ensureDraft(slot);
    const preview = d.photoPreview || (!d.removePhoto && shownPhoto(person.photo)) || "";
    form.dataset.built = "1";
    const pic = photoSrc(slot) || avatar(d.name || person.name || "?");
    form.innerHTML = `<div class="photo-field"><button type="button" class="photo-ctl" data-act="photo-ctl" data-slot="${slot}" aria-label="Change profile photograph" aria-haspopup="true" aria-expanded="false"><img alt="" src="${esc(pic)}"><span class="photo-plus" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 5v14M5 12h14"/></svg></span></button><div class="photo-menu" hidden><button type="button" class="btn ghost sm" data-act="pick-photo" data-slot="${slot}">Choose a new photograph</button><button type="button" class="btn ghost sm photo-remove" data-act="clear-photo-draft"${preview ? "" : " hidden"} data-slot="${slot}">Remove photograph</button></div><p class="mute photo-note">${esc(photoNote(slot))}</p><input id="${slot}Photo" class="photo-file" data-slot="${slot}" type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp" hidden tabindex="-1" aria-hidden="true"></div><label class="f" for="${slot}Name">Full name</label><input id="${slot}Name" value="${esc(d.name)}" autocomplete="name"><label class="f" for="${slot}Phone">Phone number</label><input id="${slot}Phone" value="${esc(d.phone)}" inputmode="tel" autocomplete="tel"><label class="f" for="${slot}Email">Contact email</label><input id="${slot}Email" type="email" value="${esc(d.email)}" autocomplete="email"><p class="mute">Contact email is not your sign-in email. Role and apartment cannot be changed here.</p><button type="button" class="btn full" data-act="save-profile" data-slot="${slot}">SAVE CHANGES</button><div class="err" id="${slot}Perr">${esc(profileMsg[slot] || "")}</div>`;
  }
  function toggleEdit(slot) {
    if (editOpen[slot]) {
      syncDraftFromDom(slot);
      if (drafts[slot] && drafts[slot].dirty && !window.confirm("Discard unsaved profile changes?")) return;
      drafts[slot] = null;
      editOpen[slot] = false;
      profileMsg[slot] = "";
      const form = formEl(slot);
      if (form) { form.dataset.built = ""; form.innerHTML = ""; form.classList.remove("open"); form.inert = true; }
    } else {
      editOpen[slot] = true;
      ensureDraft(slot);
    }
    render();
  }
  function setProfileError(slot, text) {
    profileMsg[slot] = text;
    const el = $(slot + "Perr");
    if (el) el.textContent = text;
  }
  async function saveProfile(slot) {
    const d = syncDraftFromDom(slot);
    const name = (d.name || "").trim();
    const phone = normContactPhone(d.phone || "");
    const email = validEmail(d.email || "");
    if (name.length < 2) { setProfileError(slot, "Enter the full name."); return; }
    if (!phone) { setProfileError(slot, "Use a Nigerian mobile number, or an international number starting with +."); return; }
    if (email === null) { setProfileError(slot, "Enter a valid contact email, or leave it blank."); return; }
    if (MODE !== "cloud" || !sb || !me) {
      setProfileError(slot, "Profile was not saved. The estate server is not connected.");
      editOpen[slot] = true;
      return;
    }
    setProfileError(slot, "");
    try {
      const data = await rpc("update_my_profile", { p_name: name, p_phone: phone, p_email: email || null });
      if (!data || data.ok === false) {
        const code = data && data.error;
        setProfileError(slot, code === "invalid_phone" ? "That phone number was not accepted." : code === "invalid_email" ? "That contact email was not accepted." : code === "invalid_name" ? "Enter the full name." : "Profile was not saved.");
        return;
      }
      let photoFailed = "";
      if (d.photoFile) {
        const file = d.photoFile;
        const problem = fileProblem(file);
        if (problem) photoFailed = problem;
        else {
          const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
          const path = me.estate_id + "/" + me.role + "/" + me.id + "/avatar." + ext;
          const up = await sb.storage.from("estate-assets").upload(path, file, { upsert: true, contentType: file.type || "image/jpeg", cacheControl: "0" });
          if (up.error) photoFailed = "Your name and contact details were saved, but the photograph was not uploaded.";
          else {
            ["jpg", "jpeg", "png", "webp"].forEach((x) => { delete photoUrls[me.estate_id + "/" + me.role + "/" + me.id + "/avatar." + x]; });
            const set = await rpc("set_my_photo", { p_path: path });
            if (!set || set.ok === false) photoFailed = "Your name and contact details were saved, but the photograph was not stored.";
          }
        }
      } else if (d.removePhoto) {
        const set = await rpc("set_my_photo", { p_path: null });
        if (me.photo_path) delete photoUrls[me.photo_path];
        if (!set || set.ok === false) photoFailed = "Your name and contact details were saved, but the photograph was not removed.";
      }
      if (photoFailed) {
        d.dirty = true;
        d.name = name;
        d.phone = phone;
        d.email = email;
        await refreshCloud();
        setProfileError(slot, photoFailed);
        return;
      }
      drafts[slot] = null;
      profileMsg[slot] = "";
      editOpen[slot] = false;
      const form = formEl(slot);
      if (form) { form.dataset.built = ""; form.innerHTML = ""; form.classList.remove("open"); form.inert = true; form.setAttribute("aria-hidden", "true"); }
      await refreshCloud();
      render();
      toast("Profile saved.");
    } catch (e) {
      setProfileError(slot, "Profile was not saved. The estate server did not accept the update.");
    }
  }
  async function uploadLogo(file) {
    const problem = fileProblem(file);
    if (problem) { if ($("cmsg")) $("cmsg").textContent = problem; return; }
    if (MODE !== "cloud" || !me || me.role !== "caretaker") {
      if ($("cmsg")) $("cmsg").textContent = "The logo was not saved. The estate server is not connected.";
      return;
    }
    const ext = file.type === "image/png" ? "png" : file.type === "image/webp" ? "webp" : "jpg";
    const path = me.estate_id + "/branding/logo." + ext;
    const up = await sb.storage.from("estate-assets").upload(path, file, { upsert: true, contentType: file.type, cacheControl: "0" });
    if (up.error) { $("cmsg").textContent = "Logo was not uploaded."; return; }
    delete photoUrls[path];
    await rpc("update_estate", { p_name: S.estate, p_address: S.address || "", p_logo: path });
    $("cmsg").textContent = "Logo saved.";
    await refreshCloud();
  }

  function whoCard(person, extra) {
    if (!person) return "";
    const src = shownPhoto(person.photo) || avatar(person.name);
    return `<div class="who"><button type="button" class="avatar-btn" data-photo="${esc(src)}" data-name="${esc(person.name)}" aria-label="Enlarge photograph"><img class="avatar" alt="" src="${esc(src)}"></button><div><div class="profile-name"><b>${esc(person.name)}</b>${verificationBadge(person)}</div><div class="mute">${esc(person.role || "")}${person.flat ? " · " + esc(person.flat) : ""}${extra ? " · " + esc(extra) : ""}</div><div class="mute">${esc(person.phone || "")}</div></div></div>`;
  }

  // ---- Home screens: greeting, at-a-glance tiles and short lists. Presentation only, built from data the app already holds. ----
  const greet = () => { const h = new Date().getHours(); return h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening"; };
  function hello(id, sub) {
    const el = $(id); if (!el) return;
    const f = String((me && me.name) || "").trim().split(/\s+/)[0];
    el.innerHTML = `<h2>${greet()}${f ? ", " + esc(f) : ""}</h2>${sub ? `<p class="mute">${esc(sub)}</p>` : ""}`;
  }
  const glance = (a) => a.map(([i, n, l]) => `<div class="gl"><span class="gi">${EPUI.ico(i)}</span><b>${n}</b><span class="mute">${l}</span></div>`).join("");
  const miniRow = (p) => `<div class="item"><img class="avatar" alt="" src="${avatar(p.name)}"><div class="fl"><b>${esc(p.name)}</b><div class="mute">${p.flat ? esc(p.flat) + " · " : ""}until ${fmt(p.exp)}${p.mode ? " · " + (p.mode === "auto" ? "automatic" : "ask first") : ""}</div></div>${chip(p)}</div>`;
  function homeTen() {
    hello("helloT", [S.estate, S.flat].filter(Boolean).join(" · "));
    const ps = S.passes, open = ps.filter(OPEN);
    if ($("glanceT")) $("glanceT").innerHTML = glance([["qr", open.length, "Active"], ["check", ps.filter((p) => p.status === "used").length, "Entered"], ["x", ps.filter((p) => ["expired", "cancelled", "denied"].includes(p.status)).length, "Expired"]]);
    if (!$("nextT")) return;
    const next = open.slice().sort((a, b) => a.exp - b.exp).slice(0, 3);
    $("nextT").innerHTML = next.length
      ? `<h2 class="sec">Coming up</h2><div class="hgrp">${next.map(miniRow).join("")}</div>`
      : ps.length
        ? `<div class="hgrp">${EPUI.empty("qr", "No visitors lined up", "Passes you create show here until they are used or expire.")}</div>`
        : `<h2 class="sec">How a visit works</h2><div class="hgrp"><ol class="how3"><li><span class="n">1</span><div><b>Create a pass</b><span class="mute">Your visitor’s name and phone, and how long it lasts.</span></div></li><li><span class="n">2</span><div><b>Send it to them</b><span class="mute">They get a QR code to show at the gate.</span></div></li><li><span class="n">3</span><div><b>Security checks it</b><span class="mute">Entry is confirmed at the gate, by you or automatically.</span></div></li></ol></div>`;
  }
  function weekChart() {
    const el = $("weekC"); if (!el) return;
    const days = [...Array(7)].map((_, i) => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - (6 - i)); return d; });
    const counts = days.map((d) => S.passes.filter((p) => Number.isFinite(p.created) && p.created >= d.getTime() && p.created < d.getTime() + 864e5).length);
    const max = Math.max(1, ...counts), total = counts.reduce((a, b) => a + b, 0);
    el.innerHTML = `<h2 class="sec">Passes this week</h2><div class="wk-in"><div class="bars${total ? "" : " flat"}" role="img" aria-label="Passes created per day, last 7 days: ${counts.join(", ")}">${days.map((d, i) => `<div class="bar${i === 6 ? " today" : ""}"><i style="--h:${Math.round(counts[i] / max * 100)}%"></i><span>${d.toLocaleDateString([], { weekday: "narrow" })}</span></div>`).join("")}</div><p class="mute">${total ? total + (total === 1 ? " pass" : " passes") + " created in the last 7 days." : "No passes created in the last 7 days."}</p></div>`;
  }

  function rTen() {
    paintProfile("tenant");
    homeTen();
    const knocks = S.passes.filter((p) => p.status === "awaiting").map((p) => `<div class="knock"><b>${esc(p.name)} is at the gate</b><div class="mute">${esc(p.ph)}. Let them in? You are not confirming that they walked through.</div><div class="row"><button class="btn ok sm" data-act="approve" data-id="${esc(p.uuid || p.id)}">Approve</button><button class="btn bad sm" data-act="deny" data-id="${esc(p.uuid || p.id)}">Decline</button></div></div>`).join("");
    const list = passRows().map((p) => `<div class="item" data-pid="${esc(p.id)}"><img class="avatar" alt="" src="${avatar(p.name)}"><button type="button" class="rowbtn" data-act="pass-open" data-id="${esc(p.id)}"><b>${esc(p.name)}</b><span class="mute">${esc(p.ph)} · until ${fmt(p.exp)} · ${p.mode === "auto" ? "automatic" : "ask first"}</span><span class="mono mute">${esc(p.id)}</span></button><div style="text-align:right">${chip(p)}<div class="row" style="justify-content:flex-end">${OPEN(p) ? `<button class="btn ghost sm" data-act="resend" data-id="${esc(p.uuid || p.id)}">Resend</button><button class="btn ghost sm" data-act="cancel" data-id="${esc(p.uuid || p.id)}">Cancel</button>` : ""}</div></div></div>`).join("");
    const before = {};
    document.querySelectorAll("#tlist .item[data-pid]").forEach((el) => { before[el.dataset.pid] = el.getBoundingClientRect().top; });
    $("tlist").innerHTML = knocks + (list || passEmpty()) + "";
    if (!matchMedia("(prefers-reduced-motion: reduce)").matches && el_ok($("tlist"))) {
      document.querySelectorAll("#tlist .item[data-pid]").forEach((el) => {
        const old = before[el.dataset.pid], now = el.getBoundingClientRect().top;
        if (old === undefined) { if (Object.keys(before).length) el.animate([{ opacity: 0, transform: "translateY(-8px) scale(.98)" }, { opacity: 1, transform: "none" }], { duration: 450, easing: "cubic-bezier(.22,1,.36,1)" }); }
        else if (Math.abs(old - now) > 2) el.animate([{ transform: "translateY(" + (old - now) + "px)" }, { transform: "none" }], { duration: 500, easing: "cubic-bezier(.22,1,.36,1)" });
      });
    }
    if ($("notes") && !S.passes.some((p) => p.status === "awaiting")) $("notes").innerHTML = "";
  }

  const cur = () => (single && single !== "missing" ? get(single) : null);
  function inviteText(p) {
    const link = p.ticketToken ? ticketUrl(p.ticketToken) : pageBase();
    return ["Visitor pass for " + S.estate, "", "Hello " + p.name + ", " + (p.host || "your host") + " has invited you to " + (p.flat || "the estate") + ".", "", "Valid from: " + fmtDT(p.created), "Valid until: " + fmtDT(p.exp), "Entry: " + (p.mode === "auto" ? "Security checks your pass and confirms your entry." : (p.host || "Your host") + " must approve you at the gate."), "Pass ID: " + p.id, "Backup phrase: " + p.word, "Ticket: " + link, "", "Show the QR code to security. If it cannot be scanned, read the backup phrase. Wait until security confirms entry. A valid pass does not guarantee entry. This message is not sent until you share it yourself."].join("\n");
  }
  function why(p) {
    const h = p.host || "Your host";
    return { active: p.mode === "auto" ? "Valid. Show this pass at the gate." : "Valid. " + h + " will be asked to approve when you arrive.", awaiting: "Wait at the gate. " + h + " has been asked to approve your entry.", ready: "Cleared. Security will confirm your entry.", used: "Already used. This pass can’t authorise entry again.", denied: h + " denied entry.", cancelled: h + " cancelled this invitation.", expired: "Expired at " + fmtX(p.exp) + "." }[p.status];
  }
  const fbHtml = () => { const p = cur(); return FB && p && FB.id === p.id ? `<div class="fb ${FB.bad ? "c-bad" : "c-ok"}" role="status">${esc(FB.m)}</div>${FB.t ? `<textarea readonly rows="8">${esc(FB.t)}</textarea>` : ""}` : ""; };
  function setFb(m, t, bad) { const p = cur(); if (!p) return; FB = { id: p.id, m, t, bad }; const e = $("fb"); if (e) e.innerHTML = fbHtml(); }
  async function copyText(t) {
    try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(t); return true; } } catch (e) {}
    try { const a = document.createElement("textarea"); a.value = t; a.style.cssText = "position:fixed;opacity:0"; document.body.appendChild(a); a.select(); const ok = document.execCommand("copy"); a.remove(); return !!ok; } catch (e) { return false; }
  }
  async function doCopy(w) { const p = cur(); if (!p) return; const t = w === "phrase" ? p.word : inviteText(p); if (await copyText(t)) setFb(w === "phrase" ? "Backup phrase copied." : "Invitation copied."); else setFb("Couldn’t copy automatically. Select the text below.", t, 1); }
  async function doShare() {
    const p = cur(); if (!p) return; const t = inviteText(p);
    if (navigator.share) { try { await navigator.share({ title: S.estate + " visitor pass", text: t }); return setFb("Share sheet opened. Nothing is sent until you confirm it there."); } catch (e) { if (e && e.name === "AbortError") return setFb("Sharing cancelled."); } }
    const ok = await copyText(t);
    setFb(ok ? "Invitation copied. Paste it into WhatsApp or SMS yourself." : "Copy the text below and send it yourself.", ok ? null : t, !ok);
  }
  function doPrint() { try { window.print(); setFb("Print dialog opened."); } catch (e) { setFb("Printing isn’t available. Take a screenshot instead.", null, 1); } }
  function openZoom() { zoomOn = true; photoZoom = null; rZoom(); }
  function closeZoom() { zoomOn = false; photoZoom = null; $("zoom").hidden = true; }
  function rZoom() {
    const z = $("zoom");
    if (!z) return;
    if (photoZoom) {
      z.hidden = false;
      z.innerHTML = `<div class="zin"><img class="avatar lg" alt="${esc(photoZoom.name)}" src="${esc(photoZoom.src)}"><div class="mute" style="margin-top:8px">Tap anywhere to close</div></div>`;
      return;
    }
    const p = cur();
    if (!zoomOn || !p) { z.hidden = true; return; }
    z.hidden = false;
    z.innerHTML = `<div class="zin"><div class="qrbox xl" id="zq"></div><div class="word">${esc(p.word)}</div><div style="margin:8px 0">${chip(p)}</div><div class="mute">Tap anywhere to close</div></div>`;
    if (window.QRCode && p.qr) new QRCode($("zq"), { text: p.qr, width: 240, height: 240, colorDark: "#1C2410", colorLight: "#ffffff" });
  }
  function paintTicket(p, back) {
    const tone = TONE[p.status];
    const dead = !OPEN(p);
    const h = p.host || "Resident";
    const f = p.flat || "";
    const wa = "https://wa.me/?text=" + encodeURIComponent(inviteText(p));
    return `<div class="tk ${dead ? "dead" : ""}" id="tk"><div class="bar"></div><div class="in">
      <div class="tkh"><div><div class="big">${esc(S.estate)}</div><div class="sub">${esc(S.address || "")}</div><div class="sub">Visitor entry pass</div></div><div class="pid mono">${esc(p.id)}</div></div>
      <div class="status s-${tone}"><b>${LBL[p.status]}</b><span>${esc(why(p))}</span></div>
      <div class="sub">Visitor</div><div class="vn">${esc(p.name)}</div>
      <div class="dest"><div><div class="sub">Visiting</div><b>${esc(h)}</b></div><div><div class="sub">Destination</div><b>${esc(f)}</b></div></div>
      <div class="perf"></div>
      <button class="qrbtn" data-act="zoom" aria-label="Enlarge QR code"><div class="qrbox" id="qr"></div></button>
      <div class="sub" style="text-align:center">QR for security. Anyone else who opens it only sees a restricted page.</div>
      <div class="sub" style="text-align:center;margin-top:10px">Backup phrase</div><div class="word">${esc(p.word || "—")}</div>
      <div class="perf"></div>
      <div class="dg"><div><div class="sub">Valid from</div><b>${fmtX(p.created)}</b></div><div><div class="sub">Valid until</div><b>${fmtX(p.exp)}</b></div><div><div class="sub">Entry</div><b>${p.mode === "auto" ? "Automatic" : "Resident approval"}</b></div><div><div class="sub">Time remaining</div><b class="mono" id="cd">${dead ? (p.status === "expired" ? "00:00:00" : "—") : hms(p.exp - now())}</b></div></div>
      ${dead ? `<div class="stamp c-${tone}">${esc(LBL[p.status].toUpperCase())}</div>` : ""}</div></div>
      <div class="acts"><button class="btn" data-act="share">Share pass</button><a class="btn ghost" href="${esc(wa)}" target="_blank" rel="noopener" data-act="wa">Share via WhatsApp</a><button class="btn ghost" data-act="copy">Copy invitation</button><button class="btn ghost" data-act="copy-phrase">Copy phrase</button><button class="btn ghost" data-act="zoom">Enlarge QR</button><button class="btn ghost" data-act="print">Save or print</button></div>
      <div id="fb">${fbHtml()}</div>
      <div class="how"><b>At the gate</b><ol><li>Show the QR code to the security officer.</li><li>If the camera fails, read the backup phrase.</li><li>Wait. The resident may still need to approve you.</li><li>Entry happens only after security presses Confirm entry.</li></ol><p class="mute">A valid ticket does not guarantee entry. Nothing is sent by SMS or WhatsApp unless you send it yourself.</p></div>${back}`;
  }
  const NOT_FOUND = "Invitation not found. Please ask the resident to share the correct visitor pass.";
  function rPass() {
    const dlg = $("pdlg"), p = cur();
    if (!dlg) return;
    if (!p) { if (passLayerOn) { passLayerOn = false; EPUI.dropLayer(passLayer); } if (!dlg.hidden) { dlg.hidden = true; dlg.dataset.sig = ""; $("pdlgBody").innerHTML = ""; } rZoom(); return; }
    const sig = [p.id, p.status, p.qr, p.word, p.exp].join("|");
    if (!dlg.hidden && dlg.dataset.sig === sig) return;
    const opening = dlg.hidden;
    dlg.hidden = false; dlg.dataset.sig = sig;
    $("pdlgBody").innerHTML = paintTicket(p, `<button type="button" class="btn full" data-act="pass-close">Done</button>`);
    if (window.QRCode && p.qr) new QRCode($("qr"), { text: p.qr, width: 156, height: 156, colorDark: "#1C2410", colorLight: "#ffffff" });
    if (opening) { dlg.focus(); if (!passLayerOn) { passLayerOn = true; EPUI.pushLayer(passLayer); } }
    rZoom();
  }
  function rVis() { if (/^(ticket|legacy)$/.test(currentRoute().kind)) rTicket(); else rPass(); }
  function rTicket() {
    const el = $("vis");
    if (!el) return;
    const back = `<button class="btn ghost full" data-act="home">Back</button>`;
    if (!single || single === "missing" || !cur()) {
      el.innerHTML = single ? `<div class="how"><p>${NOT_FOUND}</p></div>${back}` : "";
      rZoom();
      return;
    }
    const p = cur();
    el.innerHTML = paintTicket(p, back);
    if (window.QRCode && p.qr) new QRCode($("qr"), { text: p.qr, width: 156, height: 156, colorDark: "#1C2410", colorLight: "#ffffff" });
    rZoom();
  }

  function gateCard(card) {
    if (!card) return "";
    const p = card.pass;
    const meta = p ? `<div class="meta"><b>${esc(p.name || "")}</b><br>Resident: ${esc(p.host || "")}<br>Flat: ${esc(p.flat || "")}<br>${p.residentPhone || p.phone ? "Resident phone: " + esc(p.residentPhone || p.phone) + "<br>" : ""}Pass: ${esc(p.id || "")}<br>From ${fmtX(p.created)} until ${fmtX(p.exp)}<br>${p.mode === "auto" ? "Automatic admission" : "Resident approval"} · ${esc(LBL[p.status] || p.status || "")}</div>` : "";
    return `<div class="res ${card.tone}"><div class="bar"></div><div class="in"><h3>${esc(card.title)}</h3><p>${esc(card.body)}</p>${meta}${card.confirm && p ? `<button class="btn full" data-act="confirm" data-id="${esc(p.uuid || p.id)}">Confirm entry</button>` : ""}</div></div>`;
  }
  function logHtml(rows) {
    return rows.map((l) => `<div class="lg ${l.kind}"><time>${fmt(l.t)}</time><span>${esc(l.msg)}</span></div>`).join("");
  }
  function rGuard() {
    paintProfile("gate");
    const onDuty = myShift && myShift.status === "active" && myShift.actual_clock_in && !myShift.actual_clock_out;
    if ($("dutyLine")) {
      if (MODE === "cloud" && me && me.role === "security") {
        $("dutyLine").textContent = onDuty
          ? "You are on duty." + (hoursText() ? " Scheduled " + hoursText() + "." : "")
          : "You are not clocked in. You can still edit your profile. Visitor verification requires an active shift.";
      } else $("dutyLine").textContent = (MODE !== "cloud" ? NOT_CONNECTED + " " : "") + "Duty status appears after a security officer signs in. Clock-in is not taken from the timetable.";
    }
    if ($("dutyCard")) $("dutyCard").classList.toggle("on", !!(MODE === "cloud" && me && me.role === "security" && onDuty));
    hello("helloG", S.estate);
    if ($("glanceG")) $("glanceG").innerHTML = glance([["qr", S.passes.filter(OPEN).length, "Expected"], ["check", S.passes.filter((p) => p.status === "used").length, "Entered"], ["shield", roster.length, "On duty"]]);
    $("dutyBtns").innerHTML = (MODE === "cloud" && me && me.role === "security")
      ? `<button class="btn sm" data-act="clock-in">Clock in</button><button class="btn ghost sm" data-act="clock-out">Clock out</button>`
      : "";
    $("roster").innerHTML = roster.map((o) => whoCard({ name: o.name, phone: o.phone, role: "Security Personnel", photo: o.photo_path || "", verified: o.verified === true, verification_status: o.verification_status, account_status: "active" }, o.gate || "Gate")).join("") || EPUI.empty("user", "Nobody is clocked in", "Officers appear here while they are on shift.");
    $("gres").innerHTML = gateCard(gateResult);
    if (gateResult && !verifyApi && me && me.role === "security") openVerify();
    $("gexp").innerHTML = S.passes.filter(OPEN).map(miniRow).join("") || EPUI.empty("shield", "Quiet at the gate", "Nobody is expected right now. New passes appear here as residents create them.");
    if ($("gact")) $("gact").innerHTML = logHtml(S.log.slice(0, 12)) || `<p class="mute">Security activity appears here.</p>`;
  }
  function verificationQueueHtml() {
    if (verificationQueueError) return `<p class="err" role="alert">${esc(verificationQueueError)}</p>`;
    if (!verificationQueue.length) return `<p class="mute">There are no security personnel waiting for verification.</p>`;
    const group = (role, label) => {
      const rows = verificationQueue.filter((p) => p.role === role);
      if (!rows.length) return "";
      return `<h3 class="queue-subhead">${label} (${rows.length})</h3>` + rows.map((p) => {
        const src = shownPhoto(p.photo_path || "") || avatar(p.name || "?");
        const detail = [p.phone, p.email, p.apartment, p.gate_name ? "Gate: " + p.gate_name : "", p.created_at ? "Registered " + fmtDT(new Date(p.created_at).getTime()) : ""].filter(Boolean).join(" · ");
        return `<article class="verification-item"><img class="avatar" alt="" src="${esc(src)}"><div class="verification-copy"><b>${esc(p.name || "Unnamed account")}</b><div class="mute">${esc(detail || "No additional registration details")}</div><span class="state-pill pending">Pending verification</span><div class="row"><button class="btn ok sm" data-act="review-member" data-decision="approve" data-id="${esc(p.id)}">Approve</button><button class="btn bad sm" data-act="review-member" data-decision="reject" data-id="${esc(p.id)}">Reject</button></div></div></article>`;
      }).join("");
    };
    return group("resident", "Residents") + group("security", "Security personnel");
  }

  function rCare() {
    const used = S.passes.filter((p) => p.status === "used").length;
    const bad = S.log.filter((l) => l.kind === "bad").length;
    hello("helloC", S.address || S.estate);
    $("cst").innerHTML = `<div><span class="gi">${EPUI.ico("qr")}</span><b>${S.passes.length}</b><span class="mute">passes</span></div><div><span class="gi">${EPUI.ico("check")}</span><b>${used}</b><span class="mute">entered</span></div><div><span class="gi">${EPUI.ico("shield")}</span><b>${bad}</b><span class="mute">blocked</span></div>`;
    weekChart();
    paintProfile("care");
    if ($("attn")) {
      const pr = verPending().length, ps = verificationQueue.length;
      const row = (n, w, v) => `<button type="button" class="srow rowlink" data-act="goto" data-v="${v}"><b>${n} ${w} waiting for verification</b><span class="chip c-warn">Review</span></button>`;
      $("attn").innerHTML = MODE === "cloud" && me ? `<h2 class="sec">Needs attention</h2>` + (pr || ps ? `<div class="srows">${pr ? row(pr, pr > 1 ? "residents are" : "resident is", "resident") : ""}${ps ? row(ps, ps > 1 ? "officers are" : "officer is", "security") : ""}</div>` : `<div class="hgrp">${EPUI.empty("check", "All clear", "Nothing needs your attention.")}</div>`) : "";
    }
    if ($("estCard")) $("estCard").innerHTML = `<div class="estc"><img class="avatar" alt="" src="${esc(shownPhoto(S.logoPath || "") || avatar(S.estate || "Estate"))}"><div><b>${esc(S.estate)}</b><span class="mute">${esc(S.address || "")}</span></div><button type="button" class="btn ghost sm" data-act="edit-estate">Edit</button></div>`;
    if (MODE === "cloud" && me) {
      if (document.activeElement !== $("estin")) $("estin").value = S.estate || "";
      if (document.activeElement !== $("estaddr")) $("estaddr").value = S.address || "";
    }
    rVer();
    if ($("securityVerificationQueue")) {
      $("securityVerificationQueue").innerHTML = MODE === "cloud" && me && me.role === "caretaker" ? verificationQueueHtml() : "";
    }
    // One row per person: fixed-size picture on the left, one text column on the right (name + status, then role/flat, phone, email).
    $("directory").innerHTML = (MODE === "cloud" ? directory : []).map((p) => {
      const nm = p.name || "Unnamed member";
      const src = shownPhoto(p.photo_path || "") || avatar(nm);
      const st = p.verification_status && p.verification_status !== "verified" ? vChip(p.verification_status) : "";
      const roleLine = [roleLabel(p.role) || p.role || "", p.apartment || ""].filter(Boolean).map(esc).join(" · ");
      return `<div class="person"><button type="button" class="avatar-btn" data-photo="${esc(src)}" data-name="${esc(nm)}" aria-label="Enlarge photograph of ${esc(nm)}"><img class="avatar" alt="" src="${esc(src)}"></button><div class="person-body"><div class="profile-name"><b>${esc(nm)}</b>${verificationBadge(p)}${st}</div>${roleLine ? `<div class="person-line">${roleLine}</div>` : ""}${p.phone ? `<div class="person-line">${esc(p.phone)}</div>` : ""}${p.email ? `<div class="person-line">${esc(p.email)}</div>` : ""}</div></div>`;
    }).join("") || `<p class="mute">No people to show yet.</p>`;
    $("croster").innerHTML = $("roster") ? $("roster").innerHTML : "";
    const history = shiftEvents.map((ev) => `<div class="lg"><time>${fmt(new Date(ev.created_at).getTime())}</time><span>${esc(String(ev.event_type || "").replaceAll("_", " "))}</span></div>`).join("");
    if ($("shiftBox") && (!document.activeElement || !$("shiftBox").contains(document.activeElement))) {
      $("shiftBox").innerHTML = MODE === "cloud" && me && me.role === "caretaker"
        ? `<p class="mute">Schedule an officer, then they clock in on their own account. Clock-in is not assumed from the timetable.</p><label class="f" for="schMember">Security member id</label><input id="schMember" placeholder="Security member UUID"><label class="f" for="schStart">Start</label><input id="schStart" type="datetime-local"><label class="f" for="schEnd">End</label><input id="schEnd" type="datetime-local"><button class="btn sm" data-act="schedule">Schedule shift</button><h2 style="font-size:17px;margin-top:16px">Shift history</h2>${history || '<p class="mute">No shift events yet.</p>'}`
        : `<p class="mute">Shift scheduling is available to the caretaker after sign-in.</p>`;
    }
    $("clog").innerHTML = logHtml(S.log) || `<p class="mute">Activity appears here.</p>`;
  }

  function timeline(m) {
    const vs = m.verification_status, blocked = m.account_status === "suspended" || m.account_status === "deactivated";
    const st = (cls, ic, t, note) => `<li class="tl-${cls}"><span class="tl-ic">${EPUI.ico(ic)}</span><span class="tl-tx"><b>${t}</b><span class="mute">${note}</span></span></li>`;
    const review = vs === "verified" ? st("done", "check", "Caretaker verification", "Approved") : vs === "rejected" ? st("bad", "x", "Caretaker verification", "Not approved") : vs === "revoked" ? st("bad", "x", "Caretaker verification", "Revoked") : st("now", "shield", "Caretaker verification", "In review");
    const access = blocked ? st("bad", "x", "Access to Estate Pass", m.account_status === "suspended" ? "Suspended" : "Deactivated") : st("off", "key", "Access to Estate Pass", vs === "verified" ? "Restricted" : "Locked until verified");
    return `<ol class="tl" aria-label="Account progress">${st("done", "check", "Registration received", "Your details are saved")}${review}${access}</ol>`;
  }
  const el_ok = (e) => !!e && e.offsetParent !== null;
  let passLayerOn = false;
  const passLayer = () => { passLayerOn = false; single = null; closeZoom(); render(); };
  let curView = "", passTab = "active", createApi = null, verifyApi = null, estApi = null;
  function openEstate() {
    if (estApi || !$("estForm")) return;
    const form = $("estForm"), stash = $("stash3");
    estApi = EPUI.sheet({ label: "Estate details",
      html: `<div class="sh-hd"><b>Estate details</b><button type="button" class="ibtn" data-x aria-label="Close">${EPUI.ico("x")}</button></div><div id="esSlot"></div>`,
      onMount(el) { el.querySelector("#esSlot").appendChild(form); },
      onClose() { stash.appendChild(form); estApi = null; } });
  }
  function openVerify() {
    if (verifyApi || !$("verifyForm")) return;
    const form = $("verifyForm"), stash = $("stash2");
    verifyApi = EPUI.sheet({ label: "Check a visitor",
      html: `<div class="sh-hd"><b>Check a visitor</b><button type="button" class="ibtn" data-x aria-label="Close">${EPUI.ico("x")}</button></div><div id="vfSlot"></div>`,
      onMount(el) { el.querySelector("#vfSlot").appendChild(form); },
      onClose() { stopCam(); gateResult = null; $("gres").innerHTML = ""; stash.appendChild(form); verifyApi = null; } });
  }
  function passRows() {
    const all = S.passes.slice().reverse();
    return all.filter((p) => (passTab === "active" ? OPEN(p) : passTab === "used" ? p.status === "used" : ["expired", "cancelled", "denied"].includes(p.status)));
  }
  function passEmpty() {
    if (passTab === "active") return EPUI.empty("qr", "No active passes", "Create a pass for your next visitor.");
    return EPUI.empty("qr", passTab === "active" ? "No active passes" : passTab === "used" ? "No used passes" : "No expired passes", "Passes show here as they move through the gate.");
  }
  function openCreate() {
    if (createApi || !$("createForm")) return;
    const form = $("createForm"), stash = $("stash");
    createApi = EPUI.sheet({ label: "New visitor pass", dirty: () => !!($("vn").value.trim() || $("vp").value.trim()),
      html: `<div class="sh-hd"><b>New visitor pass</b><button type="button" class="ibtn" data-x aria-label="Close">${EPUI.ico("x")}</button></div><div id="cfSlot"></div>`,
      onMount(el) { el.querySelector("#cfSlot").appendChild(form); },
      onClose() { stash.appendChild(form); createApi = null; } });
  }
  const OWN = { resident: ["home", "passes", "profile"], security: ["gate", "activity", "profile"], caretaker: ["overview", "estate", "security", "resident", "updates", "profile"] };
  const homeView = () => (me && me.role === "security" ? "gate" : me && me.role === "caretaker" ? "overview" : "home");
  function closeEditors() { ["tenant", "gate", "care"].forEach((k) => { editOpen[k] = false; drafts[k] = null; profileMsg[k] = ""; }); }
  function mountAppearance(pid) {
    document.querySelectorAll(".prof-extra").forEach((el) => {
      if (el.closest("#" + pid)) { if (!el.firstElementChild) { el.innerHTML = EPUI.appearance(); EPUI.mountSettings(el); } } else el.innerHTML = "";
    });
  }
  function showView(v) {
    if (!me) return;
    // Leaving Profile closes the editor; unsaved changes ask first and can keep the person here.
    if (curView === "profile" && v !== "profile" && editOpen[slotOf()]) { toggleEdit(slotOf()); if (editOpen[slotOf()]) return; }
    const own = (OWN[me.role] || []).includes(v), pid = me.role === "security" ? "p-guard" : me.role === "caretaker" ? "p-care" : "p-tenant";
    curView = v;
    document.querySelectorAll(".panel").forEach((p) => { if (p.id !== "auth" && p.id !== "account-state") p.classList.toggle("on", own ? p.id === pid : p.id === "p-info"); });
    if (own) document.querySelectorAll("#" + pid + " .vw").forEach((s) => { s.hidden = !s.dataset.v.split(" ").includes(v); }); else renderInfo(v);
    if (me.role === "resident") {
      rTen();
    }
    if (v === "profile" && own) mountAppearance(pid);
    EPUI.setActive(v);
    paintBnav();
    if (v === "profile" && own) render();   // paints the profile card; the editor stays collapsed until Edit profile
  }
  // Bottom bar: Home / Activities / Profile resolve to a different view per role.
  const actView = () => (me && me.role === "security" ? "activity" : me && me.role === "caretaker" ? "updates" : "passes");
  function bnActive() {
    if (!me) return "";
    if (curView === "profile") return "profile";
    if (curView === homeView()) return "home";
    if (curView === actView()) return "activity";
    return "";
  }
  function paintBnav() { if (window.EPUI && EPUI.setTab) EPUI.setTab(bnActive()); }
  function bnGo(tab) {
    if (!me) return;
    const v = tab === "profile" ? "profile" : tab === "activity" ? actView() : homeView();
    showView(v);
    if (curView === v) scrollTo(0, 0);
  }
  function infoHtml(v) {
    const E = (i, t, x) => EPUI.empty(i, t, x);
    if (v === "security") return `<h2>Security</h2><p class="mute">Officers on duty right now.</p>` + (roster.map((o) => whoCard(o)).join("") || E("shield", "Nobody is on duty", "Officers appear here while they are clocked in."));
    if (v === "caretaker") return `<h2>Caretaker</h2><p class="mute">Your estate caretaker.</p>` + (`<div class="passports">` + (directory.filter((d) => d.role === "caretaker").map((d) => passportHtml({ name: d.name, phone: d.phone, email: d.email, role: "Estate Caretaker", photo: d.photo_path || "", verified: d.verified === true, verification_status: d.verification_status, account_status: "active" }, { estate: S.estate })).join("") || E("key", "Caretaker details are not available", "They show here when the estate shares them.")) + `</div>`);
    if (v === "resident") return `<h2>Resident</h2>` + E("user", "Resident details are not shared with Security", "Open a pass at the gate to see the resident for that visit.");
    return "";
  }
  function renderInfo(v) {
    const box = $("infoBody"); if (!box) return;
    const put = (h, mount) => { if (box.dataset.h === v + h) return; box.dataset.h = v + h; box.innerHTML = h; if (mount) EPUI.mountSettings(box); };
    if (v === "settings") put(EPUI.settings(), true);
    else if (v === "updates") EPUI.updates().then((h) => { if (curView === v) put(h); });
    else put(infoHtml(v));
  }
  function paintShell() {
    if (!(MODE === "cloud" && me && memberIsOperational(me))) return;
    EPUI.build(me.role);
    EPUI.badges({ home: S.passes.filter((p) => p.status === "awaiting").length, resident: ver.rows.filter((r) => r.verification_status === "pending").length, security: verificationQueue.length });
    if (!curView) showView(homeView()); else if (!(OWN[me.role] || []).includes(curView)) renderInfo(curView);
    paintBnav();
  }
  const slotOf = () => (me && me.role === "security" ? "gate" : me && me.role === "caretaker" ? "care" : "tenant");
  function newPass() { openCreate(); }

  function render() {
    if (!$("estH")) return;
    document.body.classList.toggle("shell", MODE === "cloud" && !!me && memberIsOperational(me) && currentRoute().kind === "app");
    document.body.dataset.role = me ? me.role : "";
    document.body.dataset.mode = MODE;
    $("estH").textContent = S.estate || "Estate Pass";
    $("estAddr").textContent = S.address || "";
    const logo = $("estLogo");
    if (logo) {
      const src = MODE === "cloud" ? shownPhoto(S.logoPath || "") : "";
      if (src) { logo.src = src; logo.hidden = false; }
      else { logo.removeAttribute("src"); logo.hidden = true; }
    }
    paintBanner();
    if ($("out")) $("out").hidden = MODE !== "cloud" || !me;
    const routeNow = currentRoute();
    if (routeNow.kind === "verify") {
      document.documentElement.classList.add("locked");
      document.documentElement.classList.remove("solo");
      $("public").hidden = false;
      const canVerify = MODE === "cloud" && me && me.role === "security";
      $("public").innerHTML = `<div class="gatecard"><h2>Restricted</h2><p>Estate Pass verification is restricted to authorised security personnel. Please present your pass to security at the estate entrance.</p><p class="mute">Opening this link does not show the visitor and does not admit anyone.</p>${canVerify ? `<button class="btn full" data-act="verify-here" data-token="${esc(routeNow.token)}">Verify at the gate</button>` : ""}</div>`;
      return;
    }
    $("public").hidden = true;
    document.documentElement.classList.remove("locked");
    const ticket = routeNow.kind === "ticket" || routeNow.kind === "legacy";
    document.documentElement.classList.toggle("solo", ticket);
    if ($("sim") && routeNow.kind === "app") {
      const signed = MODE === "cloud" && me && net === "connected" ? (me.name + " · " + roleLabel(me.role)) : "";
      if (!$("sim").dataset.lock) {
        $("sim").textContent = signed;
        $("sim").hidden = !signed;
      }
    }
    if (ticket) { rVis(); return; }
    if (MODE === "cloud" && me && !memberIsOperational(me)) {
      const state = $("account-state");
      if (state) {
        const configured = ["pending", "verified", "rejected", "revoked"].includes(me.verification_status);
        const status = me.account_status || "unknown";
        let heading = "Verification status unavailable";
        let body = "The estate verification settings are not available yet. Contact the estate administrator. Visitor passes and gate operations remain disabled until verification is configured.";
        if (status === "suspended") { heading = "Account suspended"; body = "Your estate account is suspended. Contact the estate caretaker for clarification."; }
        else if (status === "deactivated") { heading = "Account deactivated"; body = "This estate account is deactivated. Contact the estate administrator if you believe this is incorrect."; }
        else if (me.verification_status === "pending") { heading = "Verification pending"; body = "Your registration has been received. The estate caretaker must verify your membership before you can use visitor-pass or gate functions."; }
        else if (me.verification_status === "rejected") { heading = "Verification not approved"; body = me.verification_reason || "Your estate membership was not approved. Contact the caretaker for the reason and next steps."; }
        else if (me.verification_status === "revoked") { heading = "Verification revoked"; body = me.verification_reason || "Your estate verification is no longer valid. Contact the caretaker."; }
        else if (configured && me.verification_status === "verified" && status === "active") { heading = "Account access restricted"; body = "Your membership is not active. Contact the estate caretaker."; }
        state.innerHTML = `<div class="state-panel"><span class="state-kicker">${esc(S.estate)}</span><h2>${esc(heading)}</h2><p>${esc(body)}</p>${timeline(me)}<div class="state-meta"><b>${esc(me.name || "Estate member")}</b><span>${esc(roleLabel(me.role))}</span><span>Verification: ${esc(me.verification_status || "Not configured")}</span><span>Account: ${esc(status)}</span></div><button type="button" class="btn ghost full" id="outState" data-act="signout">Sign out</button></div>`;
        state.hidden = false;
      }
      document.querySelectorAll(".panel").forEach((p) => p.classList.remove("on"));
      if ($("nav")) $("nav").innerHTML = "";
      return;
    }
    if ($("account-state")) $("account-state").hidden = true;
    rTen(); rVis(); rGuard(); rCare(); paintShell();
  }

  function currentRoute() {
    const h = decodeURIComponent((location.hash || "").replace(/^#/, ""));
    if (h.startsWith("/gate/verify/")) return { kind: "verify", token: h.slice("/gate/verify/".length) };
    if (h.startsWith("/ticket/")) return { kind: "ticket", token: h.slice("/ticket/".length) };
    if (/^EP-[A-Z0-9]{6}$/i.test(h)) return { kind: "legacy", id: h.toUpperCase() };
    return { kind: "app" };
  }
  async function route() {
    const r = currentRoute();
    single = null;
    if (r.kind === "legacy") single = "missing";
    if (r.kind === "ticket") {
      if (MODE === "cloud" && sb) {
        try {
          const data = cfg.ticketFunctionUrl
            ? await fetch(cfg.ticketFunctionUrl, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ token: r.token }) }).then((res) => res.json())
            : await rpc("get_visitor_ticket", { p_token: r.token });
          if (!data || !data.ok) single = "missing";
          else {
            S.estate = data.estate_name;
            S.address = data.estate_address;
            const local = {
              id: data.public_code, uuid: data.public_code, name: data.visitor_name, host: data.resident_name, flat: data.apartment,
              word: data.phrase, qr: gateUrl(data.gate_token), exp: new Date(data.expires_at).getTime(), created: new Date(data.valid_from).getTime(),
              mode: data.admission_preference, status: data.status, ph: "", ticketToken: r.token
            };
            S.passes = S.passes.filter((p) => p.id !== local.id).concat(local);
            single = local.id;
          }
        } catch (e) {
          single = "missing";
          setNet("Online verification is unavailable. Contact the estate supervisor.");
        }
      } else single = "missing";
    }
    render();
  }

  async function onCreate() {
    const name = $("vn").value.trim();
    const raw = $("vp").value.trim();
    if (!name) return err("Add the visitor’s name.");
    if (!raw) return err("Add the visitor’s phone number.");
    const ph = normPhone(raw);
    if (!ph) return err("Use a Nigerian number like 08031234567 or +2348031234567.");
    err("");
    const win = $("win").value;
    const mode = $("mode").value;
    if (MODE !== "cloud" || !sb) {
      err("The pass was not created. The estate server is not connected.");
      msg("");
      return;
    }
    const sig = [name.toLowerCase(), ph, win, mode].join("|");
    if (sig !== lastSig || Date.now() - lastAt > 4000) { lastKey = crypto.randomUUID(); lastSig = sig; }
    lastAt = Date.now();
    const windowKey = win === "1" ? "1h" : win === "0" ? "midnight" : "4h";
    try {
      const data = await rpc("create_visitor_pass", { p_name: name, p_phone: ph, p_window: windowKey, p_preference: mode, p_idempotency: lastKey });
      if (!data || !data.ok) {
        const reason = data && data.error;
        err(reason === "invalid_phone" ? "Use a Nigerian mobile number." : reason === "verification_required" ? "Your estate membership must be verified before you can create visitor passes." : "The pass was not created.");
        return;
      }
      secrets[data.pass_id] = data;
      msg(data.duplicate ? "That request was already saved. No second pass was created." : "Pass saved. Share the ticket. No SMS was sent.");
      await refreshCloud();
      const created = get(data.pass_id);
      if (created) { $("vn").value = ""; $("vp").value = ""; if (createApi) createApi.close(true); single = created.id; render(); }
    } catch (e) {
      err("Online verification is unavailable. Contact the estate supervisor.");
      setNet("Online verification is unavailable. Contact the estate supervisor.");
    }
  }

  async function mutate(id, fnName, args) {
    const p = get(id);
    if (MODE !== "cloud" || !sb) { msg("That action was not saved. The estate server is not connected."); return; }
    if (!p) return;
    try {
      const data = await rpc(fnName, args(p));
      if (data && data.ok === false) msg("That action was rejected: " + data.error);
      if (fnName === "confirm_entry" && data && data.ok) gateResult = resultFromPass(Object.assign({}, p, { status: "used" }));
      if (fnName === "decide_pass" && data && data.ok) gateResult = resultFromServer({ ok: true, status: data.status, public_code: p.id, pass_id: p.uuid, visitor_name: p.name, visitor_phone: p.ph, resident_name: p.host, apartment: p.flat, resident_phone: "", expires_at: new Date(p.exp).toISOString(), valid_from: new Date(p.created).toISOString(), admission_preference: p.mode });
      await refreshCloud();
    } catch (e) {
      setNet("Online verification is unavailable. Contact the estate supervisor.");
    }
  }

  function stopCam() {
    if (scanTimer) clearInterval(scanTimer);
    scanTimer = null;
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    const cam = $("cam");
    if (cam) cam.hidden = true;
    if ($("camStart")) $("camStart").hidden = false;
    if ($("camStop")) $("camStop").hidden = true;
    if ($("vfmsg")) $("vfmsg").hidden = false;
  }
  async function startCam() {
    if (!window.isSecureContext) { $("vfmsg").textContent = "The camera needs a secure page. Use the backup phrase instead. A scan still does not admit the visitor."; return; }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { $("vfmsg").textContent = "This browser has no camera. Use the backup phrase. Admission cannot be authorised from this page alone."; return; }
    try {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
    } catch (e) {
      $("vfmsg").textContent = "Camera permission was denied or no camera is available. Ask the visitor to read the backup phrase.";
      return;
    }
    const video = $("cam");
    video.hidden = false;
    video.srcObject = stream;
    await video.play();
    $("camStart").hidden = true;
    $("camStop").hidden = false;
    $("vfmsg").hidden = true;
    const canvas = $("camc") || Object.assign(document.createElement("canvas"), { id: "camc", hidden: true });
    if (!canvas.parentNode) $("vf").appendChild(canvas);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    scanTimer = setInterval(() => {
      if (!video.videoWidth || !window.jsQR) return;
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      ctx.drawImage(video, 0, 0);
      const image = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const code = window.jsQR(image.data, image.width, image.height);
      if (!code || !code.data) return;
      stopCam();
      const token = (String(code.data).match(/gate\/verify\/([a-f0-9]{64})/i) || [])[1];
      if (token) verifyToken(token);
      else { gateResult = { tone: "bad", title: "INVALID", body: "That QR is not an Estate Pass gate credential.", confirm: false, pass: null }; render(); }
    }, 400);
  }

  function dismissSplash() {
    const el = $("splash");
    if (!el || el.dataset.done) return;
    el.dataset.done = "1";
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let seen = false;
    try { seen = sessionStorage.getItem("ep-splash") === "1"; } catch (e) {}
    if (reduce || seen) { el.remove(); return; }
    try { sessionStorage.setItem("ep-splash", "1"); } catch (e) {}
    setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 500); }, 700);
  }
  function splash() {
    const el = $("splash");
    if (!el) return;
    $("splashName").textContent = "Estate Pass";
    $("splashSub").textContent = "Opening the gate";
    if (MODE !== "cloud") dismissSplash();
    else setTimeout(dismissSplash, 1200);
  }

  function paintNav() {
    const nav = $("nav");
    if (!nav) return;
    let tabs;
    if (MODE === "cloud" && me && memberIsOperational(me)) {
      const map = { resident: ["p-tenant", "Tenant"], security: ["p-guard", "Gate"], caretaker: ["p-care", "Caretaker"] };
      tabs = [];
    } else if (MODE === "cloud") tabs = [];
    else tabs = [["p-tenant", "Resident"], ["p-guard", "Gate"], ["p-care", "Caretaker"]];
    nav.innerHTML = tabs.map((t) => `<button type="button" data-tab="${t[0]}">${t[1]}</button>`).join("");
    const current = document.querySelector(".panel.on");
    const id = current ? current.id : (tabs[0] ? tabs[0][0] : "");
    nav.querySelectorAll("button").forEach((b) => b.classList.toggle("on", b.dataset.tab === id));
  }

  function enhance() {
    const EYE = '<svg class="on" viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/></svg><svg class="off" viewBox="0 0 24 24" aria-hidden="true"><path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6C3.6 8.4 2 12 2 12s3.6 7 10 7c1.7 0 3.2-.4 4.5-1"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/></svg>';
    document.querySelectorAll('input[type="password"]').forEach((i) => {
      const w = document.createElement("span"); w.className = "pw"; i.parentNode.insertBefore(w, i); w.appendChild(i);
      const b = document.createElement("button"); b.type = "button"; b.className = "eye"; b.setAttribute("aria-pressed", "false"); b.setAttribute("aria-label", "Show password"); b.innerHTML = EYE; w.appendChild(b);
      const caps = document.createElement("div"); caps.className = "hint"; caps.hidden = true; caps.textContent = "Caps Lock is on"; w.insertAdjacentElement("afterend", caps);
      b.addEventListener("click", () => { const s = i.selectionStart, e = i.selectionEnd, show = i.type === "password"; i.type = show ? "text" : "password"; b.setAttribute("aria-pressed", String(show)); b.setAttribute("aria-label", show ? "Hide password" : "Show password"); i.focus(); try { i.setSelectionRange(s, e); } catch (x) { /* caret restore is best effort */ } });
      ["keydown", "keyup"].forEach((ev) => i.addEventListener(ev, (k) => { caps.hidden = !(k.getModifierState && k.getModifierState("CapsLock")); }));
      i.addEventListener("blur", () => { caps.hidden = true; });
    });
    [["suPw", "suPw2"], ["recoveryNewPassword", "recoveryConfirmPassword"]].forEach((pair) => {
      const first = $(pair[0]), ci = $(pair[1]), m = document.createElement("div");
      m.className = "hint"; m.setAttribute("aria-live", "polite"); ci.closest(".pw").insertAdjacentElement("afterend", m);
      const upd = () => { const on = !!ci.value && ci.value === first.value; m.textContent = ci.value ? (on ? "Passwords match" : "Passwords do not match yet") : ""; m.classList.toggle("ok", on); };
      [first, ci].forEach((x) => x.addEventListener("input", upd));
    });
    document.querySelectorAll(".seg[data-for]").forEach((sg) => {
      const inp = $(sg.dataset.for), bs = [...sg.querySelectorAll("button")], hint = sg.nextElementSibling;
      sg.style.setProperty("--n", bs.length);
      const set = (b) => { bs.forEach((x, k) => { x.setAttribute("aria-checked", String(x === b)); if (x === b) sg.style.setProperty("--i", k); }); inp.value = b.dataset.v; if (hint && hint.classList.contains("hint")) hint.textContent = sg.dataset.for === "win" ? (+b.dataset.v ? "Valid until about " + new Date(Date.now() + b.dataset.v * 36e5).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : "Valid until midnight tonight") : b.dataset.hint || ""; };
      bs.forEach((b) => b.addEventListener("click", () => set(b)));
      set(bs.find((b) => b.dataset.v === inp.value) || bs[0]);
    });
  }

  function wire() {
    enhance();
    EPUI.init({ onView: showView, onTab: bnGo, signOut: () => { if (sb) sb.auth.signOut(); }, install: () => $("installBtn").onclick(), preview: PREVIEW, newPass: newPass });
    const pt = $("ptabs"), pb = [...pt.querySelectorAll("button")];
    pt.style.setProperty("--n", 3);
    const mark = (b) => pb.forEach((x, k) => { x.setAttribute("aria-checked", String(x === b)); if (x === b) pt.style.setProperty("--i", k); });
    mark(pb[0]); pb.forEach((b) => b.addEventListener("click", () => { passTab = b.dataset.v; mark(b); rTen(); }));
    document.addEventListener("keydown", (e) => { if (e.key.toLowerCase() === "n" && !e.ctrlKey && !e.metaKey && !e.altKey && me && me.role === "resident" && !document.querySelector(".dlg:not([hidden])") && !/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement || {}).tagName || "")) { e.preventDefault(); newPass(); } });
    paintNav();
    $("nav").onclick = (e) => {
      const t = e.target.closest("button");
      if (!t || !t.dataset.tab) return;
      document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("on", p.id === t.dataset.tab));
      document.querySelectorAll("nav button").forEach((b) => b.classList.toggle("on", b === t));
    };
    $("gen").onclick = onCreate;
    $("chk").onclick = () => verifyPhrase($("gword").value);
    $("gpasteBtn").onclick = () => {
      const token = (String($("gpaste").value).match(/gate\/verify\/([a-f0-9]{64})/i) || [])[1];
      if (!token) { gateResult = resultFromPass(null); render(); return; }
      verifyToken(token);
    };
    $("camStart").onclick = startCam;
    $("camStop").onclick = stopCam;
    $("out").onclick = () => { if (sb) sb.auth.signOut(); };
    $("authForm").addEventListener("submit", onAuthSubmit);
    $("signupForm").addEventListener("submit", onSignupSubmit);
    $("recoveryRequestForm").addEventListener("submit", onRecoveryRequest);
    $("recoveryOtpForm").addEventListener("submit", onRecoveryOtpSubmit);
    $("recoveryResetForm").addEventListener("submit", onRecoveryResetSubmit);
    $("goSignup").onclick = () => showAuthPanel("role");
    $("goLogin").onclick = () => showAuthPanel("login");
    $("authBack").onclick = () => { if (!authBusy) showAuthPanel("home"); };
    $("signupRoleBack").onclick = () => showAuthPanel("home");
    $("signupBack").onclick = () => { if (!authBusy) showAuthPanel("role"); };
    $("signupRole").addEventListener("click", (e) => {
      const card = e.target.closest("[data-signup-role]");
      if (card) showSignupForm(card.dataset.signupRole);
    });
    $("signupLoginLink").onclick = () => { if (!authBusy) showAuthPanel("login"); };
    $("signupToLogin").onclick = () => { if (!authBusy) showAuthPanel("login"); };
    $("loginSignupLink").onclick = () => { if (!authBusy) showAuthPanel("role"); };
    $("forgotPasswordLink").onclick = () => {
      if (authBusy || recoveryBusy) return;
      recoveryPhone = ""; recoveryPhoneVerified = false; passwordRecoveryActive = false;
      clearRecoveryMarker();
      $("recoveryIdentity").value = "";
      showAuthPanel("recover");
    };
    $("recoveryRequestBack").onclick = () => { if (!recoveryBusy) showAuthPanel("login"); };
    $("recoveryOtpBack").onclick = () => {
      if (recoveryBusy) return;
      recoveryPhone = ""; recoveryPhoneVerified = false;
      showAuthPanel("recover");
    };
    $("recoveryResetCancel").onclick = () => { if (!recoveryBusy) cancelPasswordRecovery(); };
    $("suPhoto").addEventListener("change", onPhotoChosen);
    $("saveEstate").onclick = async () => {
      const name = $("estin").value.trim();
      const address = $("estaddr").value.trim();
      if (name.length < 2) { $("cmsg").textContent = "Enter the estate name."; return; }
      if (MODE !== "cloud" || !sb) { $("cmsg").textContent = "Estate details were not saved. The estate server is not connected."; return; }
      try { await rpc("update_estate", { p_name: name, p_address: address, p_logo: S.logoPath || null }); $("cmsg").textContent = "Estate details saved."; await refreshCloud(); }
      catch (e) { $("cmsg").textContent = "Could not save estate details."; }
    };
    $("zoom").onclick = closeZoom;
    document.addEventListener("keydown", (e) => { if (e.key !== "Escape") return; if (zoomOn || photoZoom) closeZoom(); else if (single && currentRoute().kind === "app") { single = null; render(); } });
    document.body.addEventListener("input", (e) => {
      const id = e.target && e.target.id;
      const slot = id === "tenantName" || id === "tenantPhone" || id === "tenantEmail" ? "tenant" : id === "gateName" || id === "gatePhone" || id === "gateEmail" ? "gate" : id === "careName" || id === "carePhone" || id === "careEmail" ? "care" : "";
      if (slot) syncDraftFromDom(slot);
      if (id === "verReason") ver.reason = e.target.value;
    });
    document.body.addEventListener("click", async (e) => {
      const photo = e.target.closest("[data-photo]");
      if (photo) { photoZoom = { src: photo.getAttribute("data-photo"), name: photo.getAttribute("data-name") || "" }; zoomOn = false; rZoom(); return; }
      const b = e.target.closest("[data-act]");
      if (!b) return;
      const id = b.dataset.id;
      const actName = b.dataset.act;
      const slot = b.dataset.slot;
      if (actName.startsWith("ver-")) return verAct(actName, id);
      if (actName === "review-member") {
        const decision = b.dataset.decision;
        let reason = null;
        if (decision === "reject") {
          reason = window.prompt("Reason for rejecting this verification request (optional):");
          if (reason === null) return;
        }
        const actionLabel = decision === "approve" ? "approve this account" : "reject this account";
        if (!window.confirm("Are you sure you want to " + actionLabel + "?")) return;
        b.disabled = true;
        try {
          const result = await rpc("review_member_verification", {
            p_target_member_id: id,
            p_decision: decision,
            p_reason: reason
          });
          if (!result || result.ok !== true) {
            $("cmsg").textContent = "Verification decision was not saved: " + (result && result.error ? result.error : "unknown error");
            b.disabled = false;
            return;
          }
          $("cmsg").textContent = decision === "approve" ? "Member verified." : "Verification request rejected.";
          await refreshCloud();
        } catch (reviewError) {
          $("cmsg").textContent = "Verification decision could not be saved. The server did not confirm the change.";
          b.disabled = false;
        }
        return;
      }
      if (actName === "new-pass") { openCreate(); return; }
      if (actName === "goto") { showView(b.dataset.v); return; }
      if (actName === "edit-estate") { openEstate(); return; }
      if (actName === "verify-open") { openVerify(); return; }
      if (actName === "see-all") { showView("passes"); return; }
      if (actName === "signout") { if (sb) sb.auth.signOut(); return; }
      if (actName === "edit-profile") return toggleEdit(slot);
      if (actName === "save-profile") return saveProfile(slot);
      if (actName === "photo-ctl") {
        // One control for the whole photograph: with no photograph it opens the picker; otherwise it offers change or remove.
        if (!photoSrc(slot)) { const inp = $(slot + "Photo"); if (inp) inp.click(); return; }
        const form = formEl(slot), menu = form && form.querySelector(".photo-menu");
        if (menu) { menu.hidden = !menu.hidden; b.setAttribute("aria-expanded", String(!menu.hidden)); }
        return;
      }
      if (actName === "pick-photo") { const inp = $(slot + "Photo"); if (inp) inp.click(); return; }
      if (actName === "clear-photo-draft") {
        const d = ensureDraft(slot);
        d.photoFile = null;
        d.photoPreview = "";
        d.removePhoto = true;
        d.dirty = true;
        setProfileError(slot, "");
        showPreview(slot);
        return;
      }
      if (actName === "approve" || actName === "deny") return mutate(id, "decide_pass", (p) => ({ p_id: p.uuid, p_yes: actName === "approve" }));
      if (actName === "cancel") return mutate(id, "cancel_visitor_pass", (p) => ({ p_id: p.uuid }));
      if (actName === "resend") return mutate(id, "resend_visitor_pass", (p) => ({ p_id: p.uuid }));
      if (actName === "confirm") return mutate(id, "confirm_entry", (p) => ({ p_id: p.uuid }));
      if (actName === "pass-open") { single = id; render(); return; }
      if (actName === "pass-close") { single = null; closeZoom(); render(); return; }
      if (actName === "zoom") return openZoom();
      if (actName === "share") return doShare();
      if (actName === "copy") return doCopy("invite");
      if (actName === "copy-phrase") return doCopy("phrase");
      if (actName === "print") return doPrint();
      if (actName === "wa") return setFb("WhatsApp opened with the invitation. Nothing is sent until you press send there.");
      if (actName === "home") { location.hash = ""; return; }
      if (actName === "verify-here") {
        const token = b.dataset.token;
        location.hash = "";
        setTimeout(() => verifyToken(token), 0);
        return;
      }
      if (actName === "clock-in") {
        if (MODE !== "cloud" || !sb) return setNet("Online verification is unavailable. Contact the estate supervisor.");
        try { const data = await rpc("clock_in"); if (data && data.ok === false) alert(data.error === "no_scheduled_shift" ? "No shift is scheduled for you yet." : "Clock-in was not accepted."); await refreshCloud(); }
        catch (ex) { setNet("Online verification is unavailable. Contact the estate supervisor."); }
      }
      if (actName === "clock-out") {
        if (MODE !== "cloud" || !sb) return setNet("Online verification is unavailable. Contact the estate supervisor.");
        try { await rpc("clock_out", { p_note: "" }); await refreshCloud(); }
        catch (ex) { setNet("Online verification is unavailable. Contact the estate supervisor."); }
      }
      if (actName === "schedule") {
        if (MODE !== "cloud" || !sb) { $("cmsg").textContent = "The shift was not scheduled. The estate server is not connected."; return; }
        try {
          await rpc("schedule_shift", { p_member: $("schMember").value.trim(), p_gate: null, p_start: new Date($("schStart").value).toISOString(), p_end: new Date($("schEnd").value).toISOString() });
          await refreshCloud();
        } catch (ex) { $("cmsg").textContent = "Shift was not scheduled."; }
      }
    });
    if ($("logoFile")) $("logoFile").onchange = (e) => uploadLogo(e.target.files && e.target.files[0]);
    document.body.addEventListener("change", async (e) => {
      if (!e.target.classList || !e.target.classList.contains("photo-file")) return;
      const slot = e.target.dataset.slot;
      const file = e.target.files && e.target.files[0];
      e.target.value = "";
      if (!slot) return;
      if (!file) return;
      const problem = fileProblem(file);
      if (problem) { setProfileError(slot, problem); return; }
      const url = await readDataUrl(file);
      const d = ensureDraft(slot);
      d.photoFile = file;
      d.photoPreview = url;
      d.removePhoto = false;
      d.dirty = true;
      setProfileError(slot, "");
      showPreview(slot);
    });
    let deferred = null;
    // One install entry point: the header button. It uses the browser prompt when the browser offers one and
    // otherwise explains the manual route. It is hidden once the app is installed or already running installed.
    const installed = () => matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
    const paintInstall = () => { $("installBtn").hidden = installed(); };
    window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferred = e; paintInstall(); });
    window.addEventListener("appinstalled", () => { deferred = null; $("installBtn").hidden = true; toast("Estate Pass is installed."); });
    $("installBtn").onclick = async () => {
      if (deferred) {
        const ev = deferred; deferred = null;
        ev.prompt();
        try { await ev.userChoice; } catch (x) { /* choice is best effort */ }
        return;
      }
      toast("To install, use the browser menu and choose Install app or Add to Home screen. Installing does not allow offline admission.");
    };
    paintInstall();
    if ("serviceWorker" in navigator && location.protocol.startsWith("http")) {
      const src = (document.querySelector('script[src*="js/app.js"]') || {}).src || "";
      const base = src.replace(/js\/app\.js.*$/, "");
      if (base) navigator.serviceWorker.register(base + "sw.js").catch(() => {});
    }
    setInterval(() => { if (MODE === "cloud" && me) refreshCloud(); }, 20000);
    setInterval(() => { const el = $("cd"); const p = cur(); if (el && p) el.textContent = OPEN(p) ? hms(p.exp - now()) : (p.status === "expired" ? "00:00:00" : "—"); }, 1000);
    addEventListener("hashchange", () => { route(); authFromHash(); });
  }

  splash();
  wire();
  if (PREVIEW) {
    ver.rows = previewRows();
    ver.loaded = true;
    document.querySelectorAll(".panel").forEach((p) => p.classList.toggle("on", p.id === "p-care"));
    paintNav();
    render();
  }
  if (MODE === "cloud") bootCloud();
  else { route(); authFromHash(); if (!PREVIEW) toast(NOT_CONNECTED); }
  window.__estate = () => ({ mode: MODE, passes: S.passes, log: S.log, estate: S.estate, address: S.address, net });
})();
