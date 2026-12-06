// Feedback email notification. Deploy with: supabase functions deploy send-feedback
// verify_jwt stays ON (the default): only a signed-in user can call it.
//
// The sender's name and the estate name are NOT taken from the request. They are read from the database
// with the caller's own token (my_profile), so a client cannot send feedback under another name or estate.
// The email contains only: sender name, estate name, feedback message.
//
// Secrets (set with `supabase secrets set`, never in frontend code):
//   RESEND_API_KEY        API key from resend.com
//   FEEDBACK_TO_EMAIL     the app owner's address that receives feedback
//   FEEDBACK_FROM_EMAIL   a sender on a domain verified in Resend, e.g. "Estate Pass <feedback@yourdomain.com>"
// SUPABASE_URL and SUPABASE_ANON_KEY are provided to Edge Functions automatically.
//
// Success is returned ONLY when Resend accepted the email (2xx with an id). Anything else is an error.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (body: Record<string, unknown>, status = 200) =>
  Response.json(body, { status, headers: { ...CORS, "cache-control": "no-store" } });

// Best-effort per-user limit (resets when the function instance recycles). Stops accidental floods only.
const hits = new Map<string, { n: number; reset: number }>();
function limited(uid: string) {
  const now = Date.now();
  const row = hits.get(uid);
  if (!row || row.reset < now) { hits.set(uid, { n: 1, reset: now + 10 * 60 * 1000 }); return false; }
  row.n += 1;
  return row.n > 5;
}

// Names go into a plain-text body only. Strip control characters so nothing can fake extra lines.
const oneLine = (v: unknown, max: number) =>
  String(v ?? "").replace(/[\u0000-\u001f\u007f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, max);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "method_not_allowed" }, 405);

  const apiKey = Deno.env.get("RESEND_API_KEY");
  const to = Deno.env.get("FEEDBACK_TO_EMAIL");
  const from = Deno.env.get("FEEDBACK_FROM_EMAIL");
  const url = Deno.env.get("SUPABASE_URL");
  const anon = Deno.env.get("SUPABASE_ANON_KEY");
  if (!apiKey || !to || !from || !url || !anon) return json({ ok: false, error: "not_configured" }, 503);

  const auth = req.headers.get("authorization") || "";
  if (!/^Bearer\s+\S+/i.test(auth)) return json({ ok: false, error: "unauthorized" }, 401);
  const sb = createClient(url, anon, { global: { headers: { Authorization: auth } }, auth: { persistSession: false } });
  const { data: u, error: ue } = await sb.auth.getUser();
  if (ue || !u?.user) return json({ ok: false, error: "unauthorized" }, 401);

  let body: { message?: unknown };
  try { body = await req.json(); } catch { return json({ ok: false, error: "invalid" }, 400); }
  const message = typeof body.message === "string" ? body.message.trim() : "";
  if (!message || message.length > 1000) return json({ ok: false, error: "invalid" }, 400);

  const { data: prof, error: pe } = await sb.rpc("my_profile");
  const m = prof?.member;
  if (pe || !prof?.ok || !m || m.membership_status !== "active" || m.account_status !== "active") {
    return json({ ok: false, error: "forbidden" }, 403);
  }
  if (limited(u.user.id)) return json({ ok: false, error: "rate_limited" }, 429);

  const name = oneLine(m.name, 120) || "Unnamed member";
  const estate = oneLine(prof?.estate?.name, 120) || "Unnamed estate";

  let res: Response;
  try {
    res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${apiKey}`, "content-type": "application/json" },
      body: JSON.stringify({
        from,
        to: [to],
        subject: "Estate Pass feedback",
        text: `Name: ${name}\nEstate: ${estate}\n\nMessage:\n${message}`,
      }),
      signal: AbortSignal.timeout(10000),
    });
  } catch (_e) {
    console.error("send-feedback: provider unreachable");
    return json({ ok: false, error: "delivery_failed" }, 502);
  }
  let out: { id?: string; message?: string } = {};
  try { out = await res.json(); } catch { /* non-JSON error page */ }
  if (!res.ok || !out.id) {
    // Log the provider's reason server-side only. Never return it to the browser.
    console.error("send-feedback: provider rejected", res.status, out.message || "");
    return json({ ok: false, error: "delivery_failed" }, 502);
  }
  return json({ ok: true });
});
