# Marc OS

Eén plek voor taken, projecten, klanten, notities en reviews, zakelijk en privé.
Begin bij [docs/OVERDRACHT.md](docs/OVERDRACHT.md). Achtergrond, keuzes en openstaande punten: [docs/PROJECTCONTEXT.md](docs/PROJECTCONTEXT.md); ontwerp: [docs/FUNCTIONEEL-ONTWERP.md](docs/FUNCTIONEEL-ONTWERP.md); werkplan: [docs/WERKPLAN.md](docs/WERKPLAN.md).

Met een MCP-koppeling, zodat een AI-assistent (Claude) je kan helpen met de dagplanning, ochtendbriefings, dagafsluitingen en het verwerken van je braindump.

## Wat zit erin

| Onderdeel | Wat het doet |
|---|---|
| **Vandaag** | Agenda, achterstallige taken, taken voor vandaag, komende 7 dagen en de briefing van vandaag. Filter op Zakelijk of Privé. |
| **Planning** | Dag- en weekweergave met dagritme, agenda en taken in blokken (timeblocking): slepen op de Mac, "Plan in" op de telefoon. Dagritmes als sjablonen (werkdag, vrijdag, weekend) met vaste blokken en pushherinneringen; per dag een ander ritme of een vrije dag. Gewoontes met reeks en percentage per week en maand, af te vinken in de cockpit. |
| **Gezondheid** | Apple Health via de iPhone-app Health Auto Export (POST naar `/api/health/import` met een eigen sleutel): stappen, beweegminuten, actieve energie, slaap, gewicht en voeding per dag, trainingen, weekoverzicht met doelen en trends van 8 weken. Trainingen ook met de hand. Trainingsplan: trainingen vooruit plannen of een vast weekschema (twee weken vooruit ingepland); een geplande training staat op gedaan zodra er die dag een passende training binnenkomt, of als je hem afvinkt. Ook te zien in de planning. Gewoontes kunnen automatisch afgevinkt worden (bijv. bij een training of 8.000 stappen). |
| **Inbox** | Braindump. Snel iets vastleggen en later omzetten naar een taak of notitie. |
| **Taken** | Alle taken met filters: klantwerk, bedrijf algemeen, privé, per klant, zonder datum, afgerond. Subtaken (één niveau) als afvinklijst met teller, en een eigen volgorde die je sleept, ook op de telefoon. |
| **Projecten** | Als lijst (Klanten, Bedrijf algemeen, Privé) of als bord met kolommen per status waarin je projecten sleept. Voortgang uit de taken, mijlpalen als tijdlijn en een doel waar het project aan bijdraagt. |
| **Geld** | Omzet, kosten en winst van MLC uit Moneybird (alleen lezen) per maand, kwartaal of jaar: tegels met vergelijking met vorig jaar, grafiek van de laatste periodes, grootste omzet- en kostenrekeningen en een tabel per maand. Doelen kunnen meten op omzet of winst uit Moneybird. |
| **Verlanglijst** | Wensen privé en zakelijk in eigen categorieën (bord, slepen; op de telefoon ook een keuzelijst). Plak een productlink: titel, afbeelding, EAN en prijs worden gelezen. Meer winkels per wens, prijs elke ochtend gelezen (`cron.sh prices`), melding bij een flinke daling of onder de doelprijs, prijsverloop, links naar prijsvergelijkers, gekocht en afgevallen. Hermes doet wekelijks een prijsscan. |
| **Klanten** | Per klant een dossier: basis, registratie (KvK, btw), adressen, facturatie, verwerkersovereenkomst, tags, meerdere contactpersonen (één primair), websites, documentlinks, projecten, taken en notities. Filter op status en tag. |
| **Websites** | Alle websites van klanten met domein, registrar, verloopdatum, hosting, CMS en of hosting en beheer zijn afgenomen. Signaal 30 dagen voor het verlopen van een domein (ook op Vandaag en in `get_overview`). |
| **Notities** | Gespreksverslagen, besluiten, info en ideeën, te koppelen aan klant of project. |
| **Reviews** | Briefings, dagafsluitingen en weekreviews (geschreven door de AI-assistent). |

### Begrippen

- **Gebied**: `zakelijk` of `prive`. Zakelijk zonder klant is algemeen bedrijfswerk.
- **Plannen op** (`planDate`): wanneer je het wilt doen. **Deadline** (`dueDate`): wanneer het echt af moet.
- **Herhaling**: bij afronden van een terugkerende taak wordt automatisch de volgende aangemaakt.

## Lokaal proberen (alleen Node 22 nodig)

```bash
git clone https://github.com/Mrclnsn/marc-os.git && cd marc-os
npm install
npm run local
```

Open http://localhost:3000 en log in met wachtwoord `marc-os`. Dit start een ingebouwde Postgres (PGlite, data in `.local-pg`, niets te installeren), maakt de eerste keer `.env.local` aan, voert de migraties uit en importeert de Notion-klanten. Stoppen met Ctrl+C sluit de database netjes af. Opnieuw beginnen: verwijder `.local-pg`, `.local-pg-seeded` en `.env.local`.

## Lokaal ontwikkelen met echte Postgres

Vereist: Node 22 en een Postgres-database.

```bash
npm install
cp .env.example .env.local      # vul DATABASE_URL, SESSION_SECRET, APP_PASSWORD_HASH, MCP_TOKEN in
npm run hash-password -- "jouw-wachtwoord"   # plak de uitkomst in APP_PASSWORD_HASH
npm run db:migrate
npm run seed                    # importeert scripts/notion-export.json (optioneel)
npm run dev
```

Schema aangepast in `src/db/schema.ts`? Draai `npm run db:generate` voor een nieuwe migratie.

## Op je VPS zetten

### Snelle route: installatiescript

Op een verse Ubuntu VPS (24.04 of 26.04). Vanaf je eigen computer (in de map van deze repo):

```bash
scp scripts/setup-server.sh root@<IP-van-je-VPS>:
ssh -t root@<IP-van-je-VPS> "bash setup-server.sh"
```

Het script installeert Docker, zet de firewall dicht (alleen SSH, HTTP, HTTPS), zet de tijdzone op Europe/Amsterdam, maakt een deploy key aan die je op GitHub toevoegt, haalt de code op, vraagt je wachtwoord, genereert alle geheimen (ook de back-upsleutel), start alles, importeert de Notion-data, zet de vaste taken klaar (versleutelde back-up, Obsidian-export, pushmeldingen) en maakt meteen een eerste back-up. Aan het eind toont het je MCP-URL en back-upsleutel.

Bijwerken na nieuwe code: `bash /opt/marc-os/scripts/update.sh` (back-up vooraf, code ophalen, `.env` aanvullen, vaste taken bijwerken, bouwen, herstarten en controleren).

### Handmatig

Vereist: een VPS met Docker en Docker Compose, en een (sub)domein met een A-record naar de VPS.

```bash
git clone https://github.com/Mrclnsn/marc-os.git
cd marc-os
cp .env.example .env
nano .env                       # vul alles in (zie hieronder)
docker compose up -d --build
```

Invullen in `.env`:

| Variabele | Hoe |
|---|---|
| `DOMAIN` | Bijvoorbeeld `os.marclonsain.nl`. Caddy haalt automatisch een HTTPS-certificaat. |
| `POSTGRES_PASSWORD` | `openssl rand -hex 24` |
| `SESSION_SECRET` | `openssl rand -hex 32` |
| `APP_PASSWORD_HASH` | Op je eigen computer: `npm run hash-password -- "wachtwoord"`, of op de VPS: `docker compose run --rm migrate npx tsx scripts/hash-password.ts "wachtwoord"` |
| `MCP_TOKEN` | `openssl rand -hex 32` |
| `CALENDAR_ICS_URLS` | Optioneel, zie Agenda |
| `MONEYBIRD_TOKEN` | Optioneel: persoonlijke API-sleutel van Moneybird (alleen lezen) voor Geld |
| `MONEYBIRD_ADMINISTRATION_ID` | Alleen nodig als de sleutel bij meer administraties kan: id van die van MLC |

Bij elke start draait eerst de `migrate`-container (database bijwerken), daarna start de app.

Notion-data importeren (eenmalig):

```bash
docker compose run --rm migrate npx tsx scripts/seed.ts
```

Bijwerken na nieuwe code:

```bash
git pull && docker compose up -d --build
```

### Back-ups

Met het installatiescript (`scripts/cron.sh backup`, elke nacht 03:15): `pg_dump`, gzip en versleuteld met AES-256 (`BACKUP_PASSPHRASE` in `.env`, ook in je wachtwoordmanager) naar `/opt/marc-os/backups/marcos-<datum>.sql.gz.enc`, 30 dagen bewaard. Elke back-up wordt na het maken terug gelezen als controle.

Buiten de VPS: de Mac haalt elke ochtend de nieuwste back-up op via `/api/export/backup` (met de MCP-token). Eenmalig instellen op de Mac: `bash scripts/mac-install.sh`. Heeft de Mac 3 dagen niets opgehaald, of ontbreekt de back-up van vannacht, dan krijg je een pushmelding.

Terugzetten: `bash /opt/marc-os/scripts/restore.sh backups/marcos-<datum>.sql.gz.enc` (maakt eerst een veiligheidskopie).

### Pushmeldingen

Web Push met een service worker (`public/sw.js`). Op de iPhone werkt het alleen als de app op het beginscherm staat (Safari → Deel → Zet op beginscherm). Aanzetten per apparaat op Instellingen → Pushmeldingen. De VAPID-sleutels maakt de app zelf aan (of zet `VAPID_PUBLIC_KEY` en `VAPID_PRIVATE_KEY` in `.env`). Vaste meldingen via cron: ochtendoverzicht (werkdagen 07:30), deadlines (09:00), systeemmeldingen. Claude en Hermes sturen meldingen met de MCP-tool `send_push`.

### Beveiliging

- Login met één wachtwoord (scrypt-hash), sessie-cookie van 30 dagen (httpOnly, secure).
- De database is niet van buitenaf bereikbaar.
- De MCP-koppeling werkt alleen met het geheime `MCP_TOKEN`. Behandel de MCP-URL als een wachtwoord. Lekt hij uit, verander dan `MCP_TOKEN` en herstart (`docker compose up -d`).
- Caddy schrijft geen access-logs, zodat de geheime URL niet in logbestanden belandt.
- Hermes (AI-assistent) heeft een eigen MCP-sleutel (`HERMES_MCP_TOKEN`): lezen gaat direct, elke schrijfactie wordt een voorstel dat Marc goedkeurt (Hermes → Akkoord). Hermes is niet van buitenaf bereikbaar.

### Hermes (AI-assistent)

Installeren na de gewone installatie: `bash /opt/marc-os/scripts/hermes-setup.sh` (vraagt om een Anthropic API-sleutel). Hermes draait als dienst `hermes` (Compose-profiel `hermes`) met de image `nousresearch/hermes-agent:stable`. Configuratie en persoonlijkheid staan in `hermes/` en worden bij elke update door `scripts/hermes-config.sh` naar `hermes-data/` geschreven. Lokaal testen zonder sleutel: `npm run hermes-mock` naast `npm run local`.

Vaste routines (gesprek 13): ochtendbriefing, dagafsluiting, weekreview, maandafsluiting en aangiftecheck. Marc OS plant ze (cron, elke 5 minuten), Hermes schrijft de tekst, Marc OS slaat hem op bij Reviews en stuurt hem naar WhatsApp en/of als pushmelding. Instellen op Hermes → Routines.

WhatsApp (gesprek 13): `bash /opt/marc-os/scripts/whatsapp-setup.sh`, met een apart nummer voor Hermes. Alleen je eigen nummer mag met Hermes praten. Antwoorden op voorstellen (`ja`, `ja 12`, `ja alles`, `nee 12: reden`) handelt Marc OS zelf af via de plugin `hermes/plugins/marcos-akkoord`; Hermes kan niets goedkeuren. Spraakberichten worden op de VPS omgezet. Lokaal: `npm run hermes-mock` start ook een nep-webhook op poort 8644 (zet `HERMES_WHATSAPP=true`, `HERMES_WEBHOOK_URL=http://127.0.0.1:8644` en `HERMES_WEBHOOK_SECRET` in `.env.local`).

## Agenda koppelen

In de app: **Instellingen → Agenda → Agenda toevoegen**. Plak de geheime iCal-link (https of webcal), de app test hem meteen en toont daarna alleen het begin van de link. Per agenda aan/uit, testen, hernoemen en verwijderen.

Oude manier (blijft werken): zet in `CALENDAR_ICS_URLS` in `.env` één of meer ICS-links, komma-gescheiden, met optioneel een naam ervoor:

```
CALENDAR_ICS_URLS=Werk|https://calendar.google.com/calendar/ical/.../basic.ics,Privé|webcal://p01-caldav.icloud.com/...
```

- **Google Agenda**: Instellingen → je agenda → *Geheim adres in iCal-indeling*.
- **iCloud**: agenda delen → *Openbare agenda* → link kopiëren.
- **Outlook**: Instellingen → Agenda → Gedeelde agenda's → agenda publiceren → ICS-link.

Afspraken worden 5 minuten gecachet. Alleen lezen, de app maakt geen afspraken aan.

## Koppelen aan Claude (MCP)

De app heeft een MCP-server op twee adressen:

- `https://<DOMAIN>/api/mcp/<MCP_TOKEN>`: voor clients die geen headers kunnen meesturen, zoals een custom connector in Claude.
- `https://<DOMAIN>/api/mcp` met header `Authorization: Bearer <MCP_TOKEN>`: voor clients die dat wel kunnen (bijv. Claude Code, eigen scripts).

In Claude: *Instellingen → Connectors → Custom connector toevoegen* en plak de eerste URL.

### Beschikbare tools

`get_overview` (alles voor een briefing), `list_tasks`, `create_task`, `update_task`, `complete_task`, `delete_task`, `completed_tasks`, `capture`, `inbox_to_task`, `list_notes`, `get_note`, `create_note`, `update_note`, `list_clients`, `get_client`, `create_client`, `update_client`, `add_contact`, `update_contact`, `delete_contact`, `list_websites`, `add_website`, `update_website`, `delete_website`, `add_document`, `delete_document`, `list_projects`, `get_project`, `create_project`, `update_project`, `get_calendar`, `save_review`, `list_reviews`.

### Voorbeeld-opdrachten voor vaste taken

**Ochtendbriefing (werkdagen 07:30)**

> Gebruik Marc OS. Haal get_overview op. Schrijf een korte ochtendbriefing in het Nederlands: afspraken van vandaag, wat achterstallig is, de 1 tot 3 belangrijkste taken voor vandaag (rekening houdend met de vrije tijd tussen afspraken), en wat er in de inbox staat. Doe een voorstel voor de dagindeling. Sla de briefing op met save_review (kind=day).

**Dagafsluiting (werkdagen 17:30)**

> Gebruik Marc OS. Haal get_overview, completed_tasks en list_time_entries voor vandaag op. Vat samen wat er gedaan is, wat is blijven liggen en hoeveel uren er geschreven zijn (meld het als de timer nog loopt), en verplaats onafgemaakte taken van vandaag naar morgen (update_task planDate). Zet de samenvatting onder de briefing van vandaag met save_review (kind=day, append=true).

**Weekreview (vrijdag 15:00)**

> Gebruik Marc OS. Haal completed_tasks voor deze week, list_projects en list_tasks (view=open) op. Maak een weekreview: wat is bereikt per klant en privé, welke projecten lopen achter, wat blijft structureel liggen, en een voorstel voor de focus van volgende week. Sla op met save_review (kind=week).

## Techniek

Next.js 16 (App Router, server actions), TypeScript, Tailwind 4, Postgres met Drizzle ORM, MCP via `@modelcontextprotocol/sdk` (stateless Streamable HTTP), node-ical voor agenda's. Draait als Docker-containers achter Caddy.

```
src/
  app/(app)/        pagina's (achter login)
  app/api/mcp/      MCP-endpoint
  app/actions.ts    server actions voor formulieren
  db/schema.ts      datamodel
  lib/data.ts       alle data-logica (gedeeld door app en MCP)
  lib/mcp.ts        MCP-tools
  lib/calendar.ts   ICS-agenda's
scripts/            migraties, import, wachtwoord-hash
drizzle/            SQL-migraties
```
