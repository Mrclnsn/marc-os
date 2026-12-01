import { cookies } from "next/headers";
import { getAttachment, isInlineMime } from "@/lib/attachments";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

export const dynamic = "force-dynamic";

/**
 * Een bijlage tonen of downloaden. Alleen met de app-sessie.
 * Foto's, pdf, tekst, audio en video in de browser; al het andere als download (?download=1 dwingt download af).
 * Altijd nosniff en een sandbox, zodat een bestand nooit als pagina met scripts kan draaien.
 */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!(await verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value))) return new Response("Niet ingelogd", { status: 401 });
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new Response("Niet gevonden", { status: 404 });
  const file = await getAttachment(id);
  if (!file) return new Response("Niet gevonden", { status: 404 });

  const inline = isInlineMime(file.mime) && !new URL(req.url).searchParams.get("download");
  const ascii = file.filename.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_");
  return new Response(new Uint8Array(file.data), {
    headers: {
      "content-type": file.mime,
      "content-length": String(file.size),
      "content-disposition": `${inline ? "inline" : "attachment"}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      "x-content-type-options": "nosniff",
      "content-security-policy": "sandbox; default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
      "cache-control": "private, max-age=3600",
    },
  });
}
