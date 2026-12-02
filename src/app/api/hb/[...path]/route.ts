import { cookies } from "next/headers";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

export const dynamic = "force-dynamic";
// Fastify en de exportbibliotheken draaien alleen in Node
export const runtime = "nodejs";

/*
 * Geld privé: alle API-aanroepen van de schermen gaan naar de ingebouwde geldmodule (src/lib/hb).
 *   /api/hb/<pad>              wordt /api/<pad> in de module (sessie van Marc OS nodig)
 *   /api/hb/webhooks/firefly   meldingen van Firefly, alleen over het interne netwerk (Caddy blokkeert hem
 *                              van buiten), ondertekend met het webhookgeheim
 *   /api/hb/banks/callback     terugkomst van de banklogin, beschermd met een eenmalige state
 */

const PUBLIC = new Set(["/webhooks/firefly", "/api/banks/callback"]);

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  const u = new URL(req.url);
  const rest = path.map(encodeURIComponent).join("/");
  const inner = (rest.startsWith("webhooks/") ? `/${rest}` : `/api/${rest}`) + u.search;
  const innerPath = inner.split("?")[0]!;

  if (!PUBLIC.has(innerPath)) {
    const store = await cookies();
    if (!(await verifySessionToken(store.get(SESSION_COOKIE)?.value))) {
      return Response.json({ error: "Niet ingelogd." }, { status: 401 });
    }
    // Wijzigingen alleen vanaf Marc OS zelf (CSRF)
    if (req.method !== "GET" && req.method !== "HEAD") {
      // Vergelijk met de Host-header (Caddy geeft die door); req.url draagt in productie het interne adres
      const origin = req.headers.get("origin");
      const host = req.headers.get("x-forwarded-host") ?? req.headers.get("host");
      if (!origin || !host || new URL(origin).host !== host) return Response.json({ error: "Ongeldige herkomst." }, { status: 403 });
    }
  }

  const { hb } = await import("@/lib/hb/server");
  const { app } = await hb();
  const headers: Record<string, string> = {};
  for (const [k, v] of req.headers) {
    if (k === "cookie" || k === "authorization" || k === "host" || k === "connection" || k === "content-length") continue;
    headers[k] = v;
  }
  const body = req.method === "GET" || req.method === "HEAD" ? undefined : Buffer.from(await req.arrayBuffer());
  const res = await app.inject({
    method: req.method as "GET",
    url: inner,
    headers,
    ...(body && body.length ? { payload: body } : {}),
  });

  const out = new Headers();
  for (const [k, v] of Object.entries(res.headers)) {
    if (v === undefined || k === "content-length" || k === "transfer-encoding" || k === "connection" || k === "set-cookie") continue;
    if (Array.isArray(v)) v.forEach((x) => out.append(k, String(x)));
    else out.set(k, String(v));
  }
  if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
    return new Response(null, { status: res.statusCode, headers: out });
  }
  return new Response(res.statusCode === 204 ? null : new Uint8Array(res.rawPayload), { status: res.statusCode, headers: out });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
