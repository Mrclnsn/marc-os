import { tokenOk } from "@/lib/mcp";
import { blockReminderMessages, habitReminderMessages, backupCheckMessages, deadlineMessages, morningMessage, sendPush, type PushMessage, type PushResult } from "@/lib/push";

export const dynamic = "force-dynamic";

/**
 * Vaste pushmeldingen, aangeroepen door de cron op de VPS (scripts/cron.sh) met de MCP-token als Bearer.
 *   morning      ochtendoverzicht (werkdagen 07:30)
 *   deadlines    deadlines vandaag en te laat, opzeggen, garanties en verlopende documenten (09:00)
 *   blocks       herinneringen bij dagritmeblokken en boodschappenlijsten met datum (elke 5 minuten)
 *   backupcheck  back-up van vannacht aanwezig en opgehaald door de Mac (na de back-up)
 *   system       vrije systeemmelding, body {"title","body"} (bijv. als de back-up mislukt)
 *   routines     vaste routines van Hermes die nu aan de beurt zijn starten (elke 5 minuten; gesprek 13)
 *   prices       prijzen van de verlanglijst lezen en melden wat flink goedkoper werd (dagelijks 06:40)
 *   groceries    prijzen en aanbiedingen van AH, Jumbo en Lidl ophalen voor de boodschappenlijst (dagelijks 06:50)
 *   whatsapp     testbericht naar WhatsApp via Hermes (scripts/whatsapp-setup.sh)
 */
export async function POST(req: Request, { params }: { params: Promise<{ kind: string }> }) {
  const bearer = req.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!tokenOk(bearer)) return new Response("Geen toegang", { status: 401 });
  const { kind } = await params;

  if (kind === "blocks") {
    // Focus voorbij: vastgehouden meldingen nu sturen (deze cron draait elke 5 minuten)
    const { takeExpiredHeld } = await import("@/lib/focus");
    const { releaseHeld } = await import("@/lib/push");
    const held = await takeExpiredHeld();
    if (held) await releaseHeld(held);
  }

  if (kind === "routines") {
    const { tickRoutines } = await import("@/lib/routines");
    return Response.json({ kind, ...(await tickRoutines()) });
  }
  if (kind === "groceries") {
    const { syncCatalog, syncOffers } = await import("@/lib/groceries");
    const r = await syncCatalog();
    // Acties (PrijsProfeet) los van de catalogus: mislukt er een, dan blijft de andere bruikbaar
    const offers = await syncOffers();
    return Response.json({ kind, ...r, offers }, { status: r.ok ? 200 : 502 });
  }
  if (kind === "whatsapp") {
    const { sendWhatsApp } = await import("@/lib/whatsapp");
    const r = await sendWhatsApp("Test vanuit Marc OS: WhatsApp via Hermes werkt. Antwoord gerust met een vraag aan Hermes.");
    return Response.json({ kind, ...r }, { status: r.ok ? 200 : 502 });
  }

  let messages: PushMessage[];
  let pushKind: "morning" | "deadlines" | "blocks" | "system" | "prices";
  switch (kind) {
    case "morning": {
      // Draait de ochtendbriefing van Hermes, dan stuurt die zijn eigen melding (of bij een fout dit overzicht)
      const { briefingReplacesMorningPush } = await import("@/lib/routines");
      messages = (await briefingReplacesMorningPush()) ? [] : [await morningMessage()];
      pushKind = "morning";
      break;
    }
    case "deadlines": {
      // Plus vaste lasten om op te zeggen, garanties die aflopen en documenten die verlopen
      const { contractReminderMessages } = await import("@/lib/contracts");
      messages = [...(await deadlineMessages()), ...(await contractReminderMessages())];
      pushKind = "deadlines";
      break;
    }
    case "blocks": {
      // Dagritmeblokken en gewoontes met een vast tijdstip (beide soort "Dagritme"), plus de herinnering
      // de dag voor een boodschappenlijst met datum (17:00)
      const { listReminderMessages } = await import("@/lib/groceries");
      messages = [...(await blockReminderMessages()), ...(await habitReminderMessages()), ...(await listReminderMessages())];
      pushKind = "blocks";
      break;
    }
    case "prices": {
      const { checkAllOffers, notableDrops } = await import("@/lib/wishlist");
      const { formatEuro } = await import("@/lib/money");
      const r = await checkAllOffers({ pauseMs: 1500 });
      const drops = await notableDrops(r.changes);
      messages = drops.slice(0, 5).map((d) => ({
        title: `Goedkoper: ${d.title}`,
        body: `${d.shop}: ${formatEuro(d.newCents)} (was ${formatEuro(d.oldCents)})${d.targetCents != null && d.newCents <= d.targetCents ? ", onder je doelprijs" : ""}`,
        url: `/verlanglijst/${d.wishId}`,
        tag: `prijs-${d.wishId}`,
      }));
      pushKind = "prices";
      const results: PushResult[] = [];
      for (const m of messages) results.push(await sendPush(m, pushKind));
      return Response.json({ kind, checked: r.checked, errors: r.errors, changes: r.changes.length, messages: messages.length, results });
    }
    case "backupcheck":
      messages = await backupCheckMessages();
      pushKind = "system";
      break;
    case "system": {
      const b = (await req.json().catch(() => ({}))) as { title?: string; body?: string };
      if (!b.title) return Response.json({ error: "title ontbreekt" }, { status: 400 });
      messages = [{ title: b.title, body: b.body ?? "", url: "/instellingen#backups", tag: "system" }];
      pushKind = "system";
      break;
    }
    default:
      return Response.json({ error: `Onbekende soort: ${kind}` }, { status: 404 });
  }

  const results: PushResult[] = [];
  for (const m of messages) results.push(await sendPush(m, pushKind));
  return Response.json({ kind, messages: messages.length, titles: messages.map((m) => `${m.title}: ${m.body}`), results });
}
