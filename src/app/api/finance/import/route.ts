import { tokenOk } from "@/lib/mcp";

export const dynamic = "force-dynamic";

const isoRe = /^\d{4}-\d{2}-\d{2}$/;
const runRe = /^[A-Za-z0-9_-]{4,64}$/;

/**
 * Privéfinanciën uit het Huishoudboekje (Firefly op de Mac), gestuurd door scripts/firefly-mac.sh met de MCP-token.
 *   ?kind=accounts                       body = Firefly-antwoord van /api/v1/accounts (één pagina)
 *   ?kind=transactions&run=ID             body = Firefly-antwoord van /api/v1/transactions (één pagina)
 *   ?kind=finish&run=ID&from=&to=         na de laatste pagina: weggehaalde boekingen in het venster opruimen
 */
export async function POST(req: Request) {
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!tokenOk(bearer)) return new Response("Geen toegang", { status: 401 });
  const u = new URL(req.url);
  const kind = u.searchParams.get("kind");
  const run = u.searchParams.get("run") ?? "";
  const fin = await import("@/lib/finance");

  if (kind === "finish") {
    const from = u.searchParams.get("from") ?? "";
    const to = u.searchParams.get("to") ?? "";
    if (!runRe.test(run) || !isoRe.test(from) || !isoRe.test(to)) return Response.json({ error: "run, from en to nodig" }, { status: 400 });
    const counts = { transactions: Number(u.searchParams.get("transactions") ?? 0) || undefined, accounts: Number(u.searchParams.get("accounts") ?? 0) || undefined };
    return Response.json({ kind, ...(await fin.finishImport(run, from, to, counts)) });
  }

  const body = (await req.json().catch(() => null)) as { data?: unknown[] } | null;
  if (!body || !Array.isArray(body.data)) return Response.json({ error: "Verwacht een Firefly-antwoord met data[]" }, { status: 400 });
  if (kind === "accounts") return Response.json({ kind, imported: await fin.importAccounts(body.data as never) });
  if (kind === "transactions") {
    if (!runRe.test(run)) return Response.json({ error: "run nodig" }, { status: 400 });
    return Response.json({ kind, imported: await fin.importTransactions(body.data as never, run) });
  }
  return Response.json({ error: `Onbekende soort: ${kind}` }, { status: 404 });
}
