# Marc OS: overdracht (begin hier)

*Stand: 1 december 2026. Dit document is de ingang voor een nieuw Claude-project. Het vat samen wat er is, wat open staat en hoe we werken, en verwijst naar de drie vaste documenten met alle details.*

## 1. In het kort

Marc OS is Marc's eigen systeem voor zijn consultancy (Marc Lonsain Consultancy) en zijn privéleven: taken, projecten, klanten, notities (second brain), planning, gewoontes, gezondheid, doelen, leren en een AI-assistent (Hermes) in de app en via WhatsApp. Marc werkt vanaf december 2026 fulltime voor zichzelf; het systeem moet helpen de balans te houden tussen werk, sport, ontspanning en een gezonde leefstijl.

| | |
|---|---|
| Live | https://os.marclonsain.nl (inloggen met één wachtwoord) |
| Code | GitHub `Mrclnsn/marc-os` (private), branch `main`. Lokaal op de Mac in de map `marc-os` |
| Server | Hostinger VPS KVM 2 (Düsseldorf), Ubuntu 26.04, `ssh root@179.67.202.123`, app in `/opt/marc-os` |
| Bijwerken | `bash /opt/marc-os/scripts/update.sh` (Marc draait dit zelf; Claude kan niet bij de VPS) |
| Stack | Next.js 16 (App Router, server actions, `proxy.ts`), TypeScript, Tailwind 4, Postgres 17 + pgvector via Drizzle, MCP-server, Docker Compose met Caddy |
| AI | Claude (claude.ai) via de MCP-connector "Marc OS"; Hermes Agent (Nous Research) op de VPS met Claude Sonnet 5.5 via de Anthropic API |

## 2. De documenten

| Document | Wat erin staat | Waar |
|---|---|---|
| **Overdracht** (dit document) | Samenvatting, stand, open punten, werkafspraken, startprompt | `docs/OVERDRACHT.md` |
| **Functioneel ontwerp v3** | Wat Marc OS moet zijn: MVP, vijf lagen, propositie 2027 (sectie 2b), Hermes, koppelingen, bouwvolgorde | `docs/FUNCTIONEEL-ONTWERP.md` |
| **Werkplan per gesprek** | Vaste afspraken per gesprek, modules aan/uit, alle gesprekken met status, startprompts 14 tot 19, de lijst Later | `docs/WERKPLAN.md` |
| **Projectcontext** | Technische waarheid: alle gemaakte keuzes met reden, status per gesprek, infrastructuur, functies per pagina, datamodel, mappenstructuur, beveiliging, installatie, MCP-tools, openstaande punten | `docs/PROJECTCONTEXT.md` |

Alle vier staan in de repo. In het nieuwe project horen ze als projectdocumenten te staan (zie sectie 8). Bij een wijziging altijd beide bijwerken: de repo en het project.

## 3. Wat er gebouwd is

**Fundament (gesprekken 1 tot 5):** klantdossier met contactpersonen en websites, afspraken met termijnen en MRR, urenregistratie, pipeline (leads en offertes, akkoord met één klik), aangiftecyclus voor boekhoudklanten. Deze modules staan sinds gesprek 6 **uit** (verborgen, niet weg) en gaan in gesprek 15 en 17 weer aan.

**MVP (gesprekken 6 tot 13, compleet op 18 november):**
- 6: cockpit (Strak of Iron Man), KPI-tegels, tijdlijn, signalen, modules aan/uit
- 7: live op de VPS, telefoon-app, pushmeldingen, versleutelde back-ups (Mac haalt ze op), vaste taken (cron)
- 8: dagritmes, dag- en weekplanning met timeblocking, gewoontes, herinneringen, agenda-links in de app
- 9: Apple Health via Health Auto Export (sport, stappen, slaap, gewicht, voeding), gewoontes automatisch afvinken
- 10: doelen met meetwijzen en on-track-status, doelbalk, leren
- 11: second brain: [[links]], backlinks, grafiek, bronnen, zoeken (trefwoord + pgvector), Obsidian-export
- 12: Hermes in de app, akkoordwachtrij (schrijven wordt op de server een voorstel), logboek
- 13: Hermes via WhatsApp (apart nummer, bot-modus, spraak), vaste routines (ochtendbriefing, dagafsluiting, weekreview, maandafsluiting, aangiftecheck), "ja/nee" in WhatsApp afgehandeld door Marc OS

**Na de MVP (op verzoek van Marc):**

| Datum | Wat | Commit | Migratie |
|---|---|---|---|
| 19 tot 24 nov | WhatsApp en spraak op de VPS werkend gekregen: eigen container `stt` (faster-whisper 1.2.1, PyAV 16.1.0 vastgezet), setup-scripts gerepareerd | `2af4618` tot `32ce431` | |
| 25 nov | Gewoontes herzien: op welke dagen (snelkeuzes en dagknoppen, of x per week), optioneel dagdeel of vast tijdstip met pushherinnering, Vandaag per ochtend/middag/avond | `6f0b705` | 0015 |
| 1 dec | Braindump met titel, tekst en bijlagen; bijlagen bij notities, taken, projecten en bronnen (in de database, dus mee in de back-up; foto's verkleind in de browser; max. 20 MB per bestand) | `cb34adc` | 0016 |

Migraties: `drizzle/0000` tot en met `0016`. Ze draaien vanzelf bij `update.sh` en bij `npm run local`.

## 4. Wat Marc nog moet doen

**Op de VPS:**
- [ ] `bash /opt/marc-os/scripts/update.sh` voor migratie 0015 (gewoontes) en 0016 (bijlagen). *Gecontroleerd op 1 december via de MCP-koppeling: de live versie kent het dagdeel bij gewoontes nog niet, dus update.sh is sinds 25 november niet gedraaid.* Het script mag vaker draaien.
- [ ] Controleren of spraakberichten in WhatsApp nu goed worden omgezet (na de fix met PyAV 16.1.0).

**Inrichten in de app:** *(stand 1 december via de MCP-koppeling: nog geen gewoontes, doelen, leeronderwerpen of dagritmes, geen gezondheidsdata; agenda werkt)*
- [ ] Hermes → Routines nalopen (tijden, WhatsApp en/of push)
- [ ] Instellingen → Hermes: nalopen wat zonder akkoord mag
- [ ] Agenda-links toevoegen (Instellingen → Agenda)
- [ ] Dagritmes nalopen (Planning → Dagritme)
- [ ] Eerste gewoontes, doelen (met hoofddoel), gezondheidsdoelen en leeronderwerpen (bijv. Wwft-training)
- [ ] Health Auto Export op de iPhone instellen en één keer 90 dagen sturen; controleren of Virtuagym en Foodvisor naar Apple Health schrijven

**Overig:**
- [ ] Back-upsleutel (`BACKUP_PASSPHRASE`) in de wachtwoordmanager (controleren)
- [ ] Mail en website van marclonsain.nl testen na de verhuizing; DKIM aanzetten bij Hostinger-mail
- [x] Lokale map `marc-os` op de Mac bijwerken (`git pull`, `npm install`). *Gedaan op 1 december; typecheck en productie-build slagen.*
- [ ] Leveranciersregister ISO 27001: Hostinger, Anthropic (API, DPA, geen training op API-data), WhatsApp (Meta), Apple/Google push, later de embedding-provider en een eventuele zoekdienst voor Hermes
- [ ] In de Anthropic Console (Usage) de werkelijke kosten bekijken en een maandlimiet zetten (bijv. € 50)
- [ ] Meldingen van het Hermes-nummer op de eigen telefoon dempen (dat nummer staat in de gewone WhatsApp-app op Marc's telefoon)

## 5. Open voorstellen (wachten op een besluit van Marc)

Voorgesteld op 25 november, nog niet beantwoord en nog niet gebouwd:

1. **Hermes weet meer.** Hermes heeft nu alleen Marc OS, zijn geheugen en een takenlijstje: geen web, geen weer.
   - Weer als vaste tool `get_weather` in Marc OS via Open-Meteo (gratis, geen account, alleen een plaatsnaam), ook in de ochtendbriefing.
   - De web-toolset van Hermes aanzetten (`web_search`, `web_extract`). Zonder sleutel rouleert Hermes over Exa, Parallel, Firecrawl en Keenable; betrouwbaarder met een eigen sleutel, bijv. Brave Search (2.000 zoekopdrachten per maand gratis). Zoekdienst in het leveranciersregister; risico van instructies in webpagina's is beperkt doordat alles met gevolgen via akkoord gaat.
2. **Kosten van Hermes omlaag zonder kwaliteitsverlies.** Prompt caching staat al vanzelf aan. Voorstel:
   - Het WhatsApp-gesprek begrenzen: veel eerder laten samenvatten (`compression` in de Hermes-config; standaard pas bij 50% van een contextvenster van 1 miljoen tokens) en elke nacht een nieuw gesprek. Grootste winst.
   - Routines de gegevens direct meegeven (één overzicht van Marc OS) in plaats van Hermes 5 tot 10 tool-rondes te laten doen. Naar schatting 60 tot 80% goedkoper per routine.
   - Minder tools meesturen bij routines (nu alle 64 tool-beschrijvingen bij elke aanroep).
   - Kosten zichtbaar maken: tokens per routine en gesprek bijhouden, teller per maand op de pagina Hermes.
   - Niet doen: overstappen op Haiku of de batch-modus (kwaliteit of vertraging).

   Schatting van de huidige kosten (niet gemeten): routines € 5 tot € 25 per maand, samen met chat en WhatsApp ongeveer € 15 tot € 60. Sonnet 5.5 kost $2 per miljoen tokens invoer en $10 per miljoen uitvoer. Vaste kosten: VPS vooraf betaald tot 17 november 2027 (daarna € 14,99 per maand), Simpel eSIM voor het Hermes-nummer, Health Auto Export Premium, domein.

Mijn voorstel aan Marc was om punt 1 en 2 samen in één gesprek te bouwen.

## 6. Wat daarna komt

Volgens het werkplan, na de MVP:

| # | Gesprek |
|---|---|
| 14 | E-mail in de cockpit via Hermes (mail van marclonsain.nl draait sinds 18 november bij Hostinger-mail, dus IMAP) |
| 15 | Modules Afspraken, Uren en Pipeline weer aan; dienstencatalogus, urennormen, meerwerk, strippenkaart, bezetting |
| 16 | Meedenkpakket als werkritme, klantvragen (reactie binnen 1 werkdag), acquisitie |
| 17 | Modules Uitgebreid dossier, Websites en Aangiftes weer aan; Wwft, voorwaarden, partners, projectsjablonen |
| 18 | Moneybird-koppeling |
| 19 | Particulieren en documenten in MLC-huisstijl, MKB Advies Voucher |

De startprompts staan in het werkplan. De open voorstellen uit sectie 5 kunnen vóór gesprek 14 als een los gesprek ("Hermes: weer, web en lagere kosten").

## 7. Werkafspraken

**Met Marc:**
- Altijd in het Nederlands. **Nooit gedachtestreepjes (em-dashes)** in tekst voor Marc, ook niet in de app, documenten of berichten van Hermes.
- Marc wil resultaat, geen uitleg vooraf: bouwen, testen, dan kort zeggen wat er is en wat hij moet doen (meestal `update.sh`).
- Kijk bij nieuwe functies online naar best practices als Marc daarom vraagt (zoals bij gewoontes).

**Per gesprek (uit het werkplan):**
1. Start: functioneel ontwerp, projectcontext en werkplan lezen, de laatste stand van de repo bekijken.
2. Werk: alleen wat bij het gesprek hoort; de rest op "Later" in het werkplan.
3. Afronden: committen en pushen naar `main`, lokaal testen (PGlite, productie-build, schermafbeeldingen op Mac- en telefoonformaat), projectcontext en werkplan bijwerken (repo en project), gesprek afvinken.
4. Overdracht: afsluiten met "Dit gesprek is klaar. Start een nieuw gesprek met de prompt van gesprek X." met de volledige startprompt eronder.

**Technisch:**
- Repo klonen en lokaal draaien: `npm install && npm run local` (PGlite, wachtwoord `marc-os`, http://localhost:3000). Let op: in de ontwikkelmodus de app openen via `localhost`, niet `127.0.0.1` (anders blokkeert Next de dev-scripts en werkt geen enkele knop).
- Next.js 16 wijkt af van wat je kent: lees `node_modules/next/dist/docs/` bij twijfel. `middleware` heet `proxy.ts`. Server actions max. 50 MB en `proxyClientMaxBodySize` 50 MB (voor bijlagen).
- Nieuwe migratie: schema in `src/db/schema.ts` aanpassen, dan `npx drizzle-kit generate --name <naam>`.
- Alle data-logica in `src/lib/*.ts`, samen geëxporteerd via `src/lib/data.ts`; app (server actions) en MCP (`src/lib/mcp.ts`) gebruiken dezelfde functies. `brain.ts` en `attachments.ts` zonder "server-only" (scripts gebruiken ze).
- Nieuwe MCP-tool: in `src/lib/mcp.ts`; schrijfacties worden voor Hermes vanzelf voorstellen; tools van een uitgeschakelde module horen in `TOOL_MODULE`.
- Nieuwe routine: sleutel in `ROUTINE_KEYS` en `ROUTINES` (`src/lib/routines-shared.ts`), opdracht in `prompt()` (`src/lib/routines.ts`).
- Bericht naar WhatsApp vanuit Marc OS: `sendWhatsApp(text)` in `src/lib/whatsapp.ts`.
- Hermes-instellingen staan in `hermes/config.yaml.template`, `hermes/whatsapp.yaml.template` en `hermes/SOUL.md`; `update.sh` zet ze op de server.
- Lessen: `hermes pm install` werkt niet in de Hermes-image (geen pnpm), daarom een eigen `stt`-container; faster-whisper 1.1.1 mist `requests`, PyAV 17+ breekt `decode_audio`; een geannuleerde WhatsApp-koppeling mag WhatsApp niet aanzetten (setup controleert `creds.json`).

**Geheimen in `/opt/marc-os/.env`** (nooit in git; `ensure-env.sh` vult ontbrekende aan): `POSTGRES_PASSWORD`, `SESSION_SECRET`, `APP_PASSWORD_HASH`, `MCP_TOKEN`, `BACKUP_PASSPHRASE`, `ANTHROPIC_API_KEY`, `HERMES_API_KEY`, `HERMES_MCP_TOKEN`, `HERMES_MODEL`, `HERMES_WEBHOOK_SECRET`, `WHATSAPP_APPROVE_TOKEN`, `WHATSAPP_NUMBER`, `WHATSAPP_HOME_CHANNEL`, `HERMES_WHATSAPP`, `STT_API_KEY`, `COMPOSE_PROFILES`, optioneel `CALENDAR_ICS_URLS`, `MONEYBIRD_TOKEN`, `MONEYBIRD_ADMINISTRATION_ID`, `EMBEDDING_PROVIDER`, `EMBEDDING_API_KEY`.

**Docker Compose-diensten:** `db` (pgvector/pg17), `migrate`, `app`, `hermes` (profiel `hermes`), `stt`, `caddy`. Volumes: `db-data`, `stt-models`, `caddy-data`, `caddy-config`; mappen `backups/`, `hermes-data/`, `obsidian/`, `logs/`.

## 8. Een nieuw project inrichten

1. Maak in Claude een nieuw project, bijv. "Marc OS 2".
2. Zet deze vier bestanden erin als projectdocumenten: `OVERDRACHT.md`, `FUNCTIONEEL-ONTWERP.md`, `WERKPLAN.md`, `PROJECTCONTEXT.md` (alle vier ook in de repo onder `docs/`).
3. Zet bij de projectinstructies:

> Dit project gaat over Marc OS, mijn eigen systeem (repo Mrclnsn/marc-os, live op os.marclonsain.nl). Lees aan het begin van elk gesprek OVERDRACHT.md, en daarna het functioneel ontwerp, de projectcontext en het werkplan. Bekijk de repo in mijn map marc-os voor de laatste stand. Werk volgens de vaste afspraken in het werkplan: committen en pushen naar main, lokaal testen, projectcontext en werkplan bijwerken in de repo en in het project, en afsluiten met de startprompt van het volgende gesprek. Schrijf in het Nederlands en gebruik nooit gedachtestreepjes.

4. Koppel de map `marc-os` op de Mac aan het gesprek (Claude desktop-app), of laat Claude de repo toevoegen via GitHub.
5. Controleer dat de MCP-connector "Marc OS" aan staat.

**Startprompt voor het eerste gesprek in het nieuwe project:**

> Marc OS, verder in een nieuw project. Lees OVERDRACHT.md, het functioneel ontwerp, de projectcontext en het werkplan in het project, en bekijk de repo in mijn map marc-os. Begin met de open voorstellen uit sectie 5 van de overdracht: het weer en webzoeken voor Hermes, en de kosten van Hermes omlaag zonder kwaliteitsverlies (gesprek begrenzen, routines met een klaargezet overzicht, minder tools, kosten zichtbaar op de pagina Hermes).

Of, als dat later mag, gewoon de prompt van gesprek 14 uit het werkplan.
