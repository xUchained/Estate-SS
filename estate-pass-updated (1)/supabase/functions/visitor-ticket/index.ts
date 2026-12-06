// Public visitor ticket lookup. Deploy with the Supabase CLI.
// The service role key stays in the function environment. Do not put it in the browser.
// The frontend may also call the get_visitor_ticket RPC directly. That RPC returns
// one ticket only when the caller presents the unguessable token. It is not a list API.

import { createClient } from "https://esm.sh/@supabase/supabase-js@2.49.4";

const hits = new Map<string, { n: number; reset: number }>();

function limited(ip: string) {
  const now = Date.now();
  const row = hits.get(ip);
  if (!row || row.reset < now) {
    hits.set(ip, { n: 1, reset: now + 10 * 60 * 1000 });
    return false;
  }
  row.n += 1;
  return row.n > 40;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, {
      headers: {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "authorization, content-type, apikey",
      },
    });
  }
  if (req.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "unknown";
  if (limited(ip)) {
    return Response.json({ ok: false, error: "rate_limited" }, { status: 429 });
  }
  let body: { token?: string };
  try {
    body = await req.json();
  } catch {
    return Response.json({ ok: false, error: "not_found" }, { status: 400 });
  }
  const token = body.token || "";
  if (!/^[a-f0-9]{64}$/.test(token)) {
    return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  }
  const url = Deno.env.get("SUPABASE_URL");
  const key = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !key) return Response.json({ ok: false, error: "not_configured" }, { status: 500 });
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc("get_visitor_ticket", { p_token: token });
  if (error) return Response.json({ ok: false, error: "not_found" }, { status: 404 });
  return Response.json(data, {
    headers: { "access-control-allow-origin": "*", "cache-control": "no-store" },
  });
});
