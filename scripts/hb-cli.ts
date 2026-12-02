/**
 * Beheercommando's van Geld privé (voorheen de cli van het Huishoudboekje). Op de VPS:
 *   docker compose run --rm migrate npx tsx scripts/hb-cli.ts <commando> [...]
 * Bestanden zet je eerst in /data/geld (dat is in de container dezelfde map).
 *
 *   register-webhook                 de Firefly-webhook aanmaken of herstellen
 *   startlist-import <dump>          startlijst (tegenpartij → categorie) uit een oude Firefly-dump (.sql of .sql.gz)
 *   ib-history <dump> <jaar>         mogelijke aangifteposten van vóór de start, uit dezelfde dump
 *   anbi-import <bestand>            het ANBI-register (open data van de Belastingdienst, CSV of Excel)
 *   ib-extract <jaar> [--opnieuw]    de documenten van een jaar (opnieuw) uitlezen
 *   ib-import <jaar> <json>          invoer van een jaar vervangen (met documenten naast de JSON)
 *   ib-report <jaar>                 rapport berekenen en Excel en Word maken (te downloaden in de app)
 */
import { readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { importAnbi } from "../src/lib/hb/ib/anbi";
import { addDocument, type DocumentError } from "../src/lib/hb/ib/documents";
import { extractYear } from "../src/lib/hb/ib/extract/store";
import { fireflyTagMap, importHistoryFromDump } from "../src/lib/hb/ib/history";
import { createReport, importYear } from "../src/lib/hb/ib/service";
import { hb } from "../src/lib/hb/server";
import { buildStarterList, importStarterList, readDump } from "../src/lib/hb/suggest/startlist";
import { ensureWebhook } from "../src/lib/hb/webhooks/register";

async function main() {
  const [cmd, ...args] = process.argv.slice(2);
  const { ctx } = await hb();

  switch (cmd) {
    case "register-webhook": {
      const r = await ensureWebhook(ctx.ff, ctx.db, ctx.config.WEBHOOK_URL);
      console.log(`Webhook ${r.created ? "aangemaakt" : "bestond al"}: id ${r.id} naar ${ctx.config.WEBHOOK_URL}`);
      break;
    }
    case "startlist-import": {
      const file = args[0];
      if (!file) throw new Error("Gebruik: startlist-import <dump.sql.gz>");
      const r = await importStarterList(ctx, buildStarterList(await readDump(file)));
      console.log(`Startlijst: ${r.lines} tegenpartijen (${r.added} nieuw, ${r.updated} bijgewerkt), ${r.withCategory} met categorie.`);
      break;
    }
    case "ib-history": {
      const [file, yearS] = args;
      const year = Number(yearS);
      if (!file || !year) throw new Error("Gebruik: ib-history <dump.sql.gz> <jaar>");
      let known: Awaited<ReturnType<typeof fireflyTagMap>> | undefined;
      try {
        known = await fireflyTagMap(ctx);
      } catch (err) {
        console.log(`Firefly niet bereikbaar, verder zonder de huidige aangiftelabels (${err instanceof Error ? err.message : err}).`);
      }
      const r = await importHistoryFromDump(ctx, file, year, known);
      console.log(`Historie ${year}: ${r.candidates} mogelijke posten (${r.added} nieuw), periode ${r.build.periodFrom ?? "?"} t/m ${r.build.periodTo ?? "?"}.`);
      for (const a of r.accounts) console.log(`  ${a.name}: ${a.from} t/m ${a.to} (${a.count} transacties)`);
      console.log("Beoordelen in de app: Geld privé, Aangifte, Historie.");
      break;
    }
    case "anbi-import": {
      const [file] = args;
      if (!file) throw new Error("Gebruik: anbi-import <bestand.csv|xlsx>");
      const r = await importAnbi(ctx, basename(file), readFileSync(file));
      console.log(`ANBI-register ingelezen: ${r.count} instellingen.`);
      break;
    }
    case "ib-extract": {
      const [yearS, flag] = args;
      if (!yearS) throw new Error("Gebruik: ib-extract <jaar> [--opnieuw]");
      const r = await extractYear(ctx, Number(yearS), flag === "--opnieuw");
      console.log(`Documenten ${yearS}: ${r.read} gelezen, ${r.ok} met tekst.`);
      break;
    }
    case "ib-import": {
      const [yearS, file] = args;
      if (!yearS || !file) throw new Error("Gebruik: ib-import <jaar> <bestand.json>");
      const raw = JSON.parse(readFileSync(file, "utf8"));
      const r = await importYear(ctx, Number(yearS), raw);
      console.log(`Invoer ${yearS} opgeslagen (${r.assets} handmatige bezittingen en schulden).`);
      if (Array.isArray(raw.documents)) {
        let stored = 0;
        for (const d of raw.documents as { file: string; kind: string; sender: string; title?: string; note?: string; fields?: string[]; slot?: string }[]) {
          try {
            await addDocument(ctx, Number(yearS), basename(d.file), readFileSync(join(dirname(file), d.file)), {
              kind: d.kind,
              sender: d.sender,
              title: d.title ?? null,
              note: d.note ?? null,
              fields: d.fields,
              slot: d.slot ?? null,
            });
            stored++;
          } catch (err) {
            const e = err as DocumentError;
            console.log(`  ${basename(d.file)}: ${e.status === 409 ? "staat er al" : e.message}`);
          }
        }
        const ex = await extractYear(ctx, Number(yearS));
        console.log(`Documenten ${yearS}: ${stored} opgeslagen, ${ex.ok} van ${ex.read} uitgelezen.`);
      }
      break;
    }
    case "ib-report": {
      const year = Number(args[0]);
      if (!year) throw new Error("Gebruik: ib-report <jaar>");
      const r = await createReport(ctx, year);
      console.log(`Rapport ${r.id} (${r.kenmerk}): ${r.xlsx} en ${r.docx}, te downloaden onder Aangifte, Rapport.`);
      break;
    }
    default:
      console.log("Commando's: register-webhook | startlist-import <dump> | ib-history <dump> <jaar> | anbi-import <bestand> | ib-extract <jaar> [--opnieuw] | ib-import <jaar> <json> | ib-report <jaar>");
      process.exitCode = cmd ? 1 : 0;
  }
  await (ctx.db.driver as { end?: () => Promise<void> }).end?.();
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
