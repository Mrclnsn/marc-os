import { cookies } from "next/headers";
import { searchEverything } from "@/lib/global-search";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

export const dynamic = "force-dynamic";

/** Zoeken voor het zoekvenster (⌘K). Alleen met de app-sessie. */
export async function GET(req: Request) {
  if (!(await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value))) return new Response("Niet ingelogd", { status: 401 });
  const q = new URL(req.url).searchParams.get("q") ?? "";
  const hits = await searchEverything(q, { perKind: 5, limit: 12 });
  return Response.json({ q, hits }, { headers: { "cache-control": "no-store" } });
}
