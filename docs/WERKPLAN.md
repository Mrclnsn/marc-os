# Marc OS: werkplan per gesprek

*Elk gesprek heeft één afgebakend doel. Claude geeft aan het eind van elk gesprek aan dat het klaar is en welk gesprek volgt. Begin bij `OVERDRACHT.md`; het ontwerp staat in `FUNCTIONEEL-ONTWERP.md`, de technische stand in `PROJECTCONTEXT.md`. Alle vier staan in de repo onder `docs/` en in het Claude-project.*

*Herzien 17 november 2026 (23:30): eerst een werkende MVP (cockpit, live, leven, second brain, Hermes), daarna de aanvullingen uit de bedrijfspropositie 2027 en Moneybird. Geen harde deadlines. Let op: de nummering vanaf gesprek 8 is gewijzigd. Verwijzingen in de projectcontext naar "gesprek 8 (Moneybird)" gaan nu over gesprek 18, en "gesprek 9/10 (Hermes)" over gesprek 12/13.*

*Aanvulling 18 november 2026: de cockpit is na gesprek 6 omgebouwd naar de opzet uit de inspiratievideo, met een keuze tussen Strak (MLC) en Iron Man. De second brain (gesprek 11) is naar voren gehaald. De nummers blijven gelijk, zodat verwijzingen in de code kloppen.*

*Aanvulling 18 november 2026 (na gesprek 7): Marc OS draait live op https://os.marclonsain.nl. Pushmeldingen, telefoon-app, versleutelde back-ups die de Mac ophaalt, vaste taken op de VPS, MCP in Claude, pgvector en de nachtelijke Obsidian-export werken. Keuzes van Marc: back-ups buiten de VPS via de Mac (geen nieuwe leverancier), meldingen voor ochtendoverzicht, deadlines, Claude/Hermes en systeem, embeddings later.*

*Aanvulling 18 november 2026 (na gesprek 8): dagritme, dag- en weekplanning, gewoontes en herinneringen zijn gebouwd (commit `10d5e19`), plus agenda-links toevoegen in de app (Instellingen → Agenda, wens van Marc).*

*Aanvulling 18 november 2026 (na gesprek 9): Apple Health komt binnen via Health Auto Export op `/api/health/import` met een eigen sleutel (commit `a5981a2`). Nieuwe pagina Gezondheid (week, dag, trends, trainingen met de hand, doelen), gewoontes automatisch afvinken, sport en stappen in de cockpit, MCP-tools. Daarna Health Auto Export instellen (Instellingen → Apple Health).*

*Aanvulling 18 november 2026 (na gesprek 10): doelen en leren zijn gebouwd (commit `991f23c`). Pagina's Doelen en Leren, doelbalk met hoofddoel in de cockpit, KPI-tegel en signalen bij risico, voorbeelden uit de propositie met één klik, MCP-tools. Leeronderwerpen zijn linkdoel ([[leren:...]]), knoop in de grafiek en map in de Obsidian-export.*

*Aanvulling 18 november 2026 (na gesprek 12): Hermes is gebouwd (commit `13bae7b`). Hermes Agent van Nous Research draait als eigen container naast de app (alleen intern bereikbaar), met Claude via de Anthropic API. Hermes heeft een eigen MCP-sleutel: lezen gaat direct, elke schrijfactie wordt op de server een voorstel in de akkoordwachtrij. Goedkeuren in de chat, op de pagina Hermes → Akkoord en in de cockpit; per actie instelbaar wat zonder akkoord mag (Instellingen → Hermes); alles in het logboek (Hermes → Logboek). Geïnstalleerd op de VPS met `hermes-setup.sh`.*

*Aanvulling 18 november 2026 (na gesprek 13): Hermes via WhatsApp en de vaste routines zijn gebouwd (commit `9a022c6`). **De MVP is compleet.** Marc OS plant de routines (ochtendbriefing, dagafsluiting, weekreview, maandafsluiting, aangiftecheck), Hermes schrijft de tekst, Marc OS slaat hem op bij Reviews en stuurt hem naar WhatsApp en/of als pushmelding; instellen op Hermes → Routines, status in de cockpit. WhatsApp: ingebouwde koppeling van Hermes in bot-modus op een apart nummer (de officiële API valt af door de 24-uursregel), alleen Marc's eigen nummer. "ja" / "ja 12" / "ja alles" / "nee 12: reden" handelt Marc OS zelf af via een kleine Hermes-plugin, niet het model.*

*Aanvulling 19 tot 24 november 2026: WhatsApp op de VPS gekoppeld (Hermes-nummer via een Simpel eSIM, in de gewone WhatsApp-app; Marc's eigen nummer is WhatsApp Business). Spraak werkt via een eigen container `stt` (faster-whisper 1.2.1, PyAV 16.1.0 vastgezet), omdat `hermes pm install` in de Hermes-image niet werkt. Setup-scripts gerepareerd (commits `2af4618` tot `32ce431`).*

*Aanvulling 25 november 2026: gewoontes herzien op verzoek van Marc ("intuïtiever"): op welke dagen (snelkeuzes, dagknoppen of x per week), optioneel dagdeel of vast tijdstip met pushherinnering, Vandaag per dagdeel (commit `6f0b705`, migratie 0015). Zelfde dag voorgesteld, nog niet besloten: het weer en webzoeken voor Hermes, en de kosten van Hermes omlaag (zie "Open voorstellen" hieronder).*

*Aanvulling 1 december 2026: braindump met titel, tekst en bijlagen, en bijlagen bij notities, taken, projecten en bronnen (commit `cb34adc`, migratie 0016). Daarna overdracht naar een nieuw project: `OVERDRACHT.md`.*

*Aanvulling 1 december 2026 (eerste gesprek in het nieuwe project): sectie 4 van de overdracht nagelopen. Lokale map bijgewerkt (pull, install, build slaagt). Via de MCP-koppeling gezien: update.sh op de VPS nog niet gedraaid na 25 november; in de app nog geen gewoontes, doelen, leeronderwerpen, dagritmes of gezondheidsdata.*

*Aanvulling 17 november 2026 (23:30): in gesprek 6 worden de geavanceerde zakelijke modules uit gesprek 1 tot 5 tijdelijk uitgeschakeld, zodat de MVP rustig en overzichtelijk blijft (zie "Modules aan en uit"). Gebouwd in gesprek 6.*

## Vaste afspraken voor elk gesprek

1. **Start**: Claude leest de overdracht, het functioneel ontwerp, de projectcontext en dit werkplan, en controleert de laatste stand van de repo `Mrclnsn/marc-os`.
2. **Werk**: alleen wat bij dit gesprek hoort. Wat erbuiten valt, komt op de lijst "Later" hieronder.
3. **Afronden**: code gecommit en gepusht, getest (lokaal, en vanaf gesprek 7 ook op de VPS), de projectcontext en dit werkplan bijgewerkt (in de repo en in het project), en het gesprek hieronder afgevinkt.
4. **Overdracht**: Claude sluit af met "Dit gesprek is klaar. Start een nieuw gesprek met de prompt van gesprek X." en zet de volledige startprompt van dat volgende gesprek er direct onder, klaar om te kopiëren.

Vanaf gesprek 7 betekent "live zetten" van nieuwe code: Marc draait op de VPS `bash /opt/marc-os/scripts/update.sh`. Claude kan de VPS niet zelf bereiken (SSH), maar wel testen via de MCP-koppeling als die in het gesprek beschikbaar is.

Schrijf voor Marc altijd in het Nederlands en gebruik nooit gedachtestreepjes.

## Werkwijze doorontwikkeling (vanaf 2 december 2026)

Afgesproken met Marc op 2 december. Geldt voor elke nieuwe wens of ronde na het afronden van de geplande extra's.

1. **Wens en ontwerp.** Marc noemt wat hij wil; Claude zet het als scherm in Figma. Pas na Marc's akkoord op het ontwerp wordt er gebouwd.
2. **Bouwen in een PR.** Eén kleine PR per onderdeel.
3. **Lokaal testen.** Marc haalt de branch op zijn Mac op (`git pull`) en klikt het kort door in de lokale app (`npm run local`).
4. **Mergen naar main.** Na Marc's check.
5. **Deploy.** Marc draait op de VPS `bash /opt/marc-os/scripts/update.sh`, daarna een korte check op os.marclonsain.nl.
6. **Bijwerken.** Projectcontext en dit werkplan aanpassen, in de repo en in het project.

Verschil met de afronding van 1 december (zelf mergen zonder tussentijds akkoord): Marc keurt nu eerst het ontwerp goed en test lokaal vóór de merge en de deploy. Kleine reparaties aan iets wat al gebouwd is (bijvoorbeeld een script dat faalt) mogen zonder ontwerpstap, wel met Marc's lokale check vóór de deploy.

## Modules aan en uit (vanaf gesprek 6)

Doel: tijdens de MVP ziet Marc alleen wat hij dagelijks nodig heeft. Uitschakelen is **verbergen, niet verwijderen**: code, database en gegevens blijven bestaan en alles is per module weer aan te zetten.

| Module | MVP-stand | Wat uit betekent |
|---|---|---|
| Vandaag, Inbox, Taken, Projecten, Notities, Reviews | aan | |
| Klanten (basis) | aan | Dossier toont alleen: bedrijfsnaam, status, contactpersonen, vaste informatie, projecten, taken, notities |
| Klanten (uitgebreid dossier) | uit | Registratie, adressen, facturatie, compliance, documenten en tags verborgen |
| Websites | uit | Pagina, dossierblok en domeinsignaal verborgen |
| Afspraken en termijnen (incl. MRR, verwachte omzet) | uit | Pagina, dossierblok, KPI's en signalen verborgen; geen automatische websiteprojecten of termijnen |
| Uren (incl. timer) | uit | Pagina, timerbalk, ▶-knoppen, dossier- en projectblokken, KPI's verborgen |
| Pipeline (leads en offertes) | uit | Pagina, dossierblok en pipeline-signalen verborgen |
| Aangiftes | uit | Pagina, dossierblok en signalen verborgen; **geen automatische aangifte-items en taken** zolang de module uit staat |

Zo is het gebouwd (gesprek 6):
- Eén centrale instelling per module in de tabel `settings`, te wijzigen op **Instellingen → Modules**. Zonder opgeslagen waarde staan de modules uit.
- Uitgeschakelde modules verdwijnen uit de navigatie (Mac en telefoon), van Vandaag (KPI's en signalen), uit het klantdossier en de klantenlijst, en uit `get_overview`.
- MCP-tools van uitgeschakelde modules worden niet aangeboden; de MCP-instructies noemen welke modules uit staan. Na schakelen in Claude de connector opnieuw laden of een nieuw gesprek starten. Dit geldt ook voor Hermes (gesprek 12): tools van een uitgeschakelde module kan hij niet voorstellen, en een voorstel voor zo'n tool mislukt bij akkoord met een duidelijke melding.
- Automatische processen van uitgeschakelde modules staan stil (aangifte-items, taken, websiteprojecten, termijnen bij oplevering en op datum). Bij weer aanzetten draait de aanvulling gewoon verder.
- Een direct adres naar een uitgeschakelde pagina toont een korte melding met een link naar Instellingen.
- Uren kan Marc al eerder aanzetten (bijvoorbeeld om vanaf december uren te schrijven voor de propositie); dat is één schakelaar.
- Routines van Hermes (gesprek 13) volgen de modules: de aangiftecheck loopt pas als Aangiftes aan staat; de dagafsluiting, weekreview en maandafsluiting nemen uren, pipeline, aangiftes en te factureren pas mee als die modules aan staan.

De second brain (gesprek 11) hoort bij Notities en staat altijd aan. Planning (gesprek 8), Gezondheid (gesprek 9), Doelen en Leren (gesprek 10) en Hermes (gesprek 12 en 13) staan ook altijd aan. Doelen die meten met een uitgeschakelde module (MRR, omzet, uren, uurtarief, offertes) staan op "module uit" tot die module aan gaat.

Wanneer weer aan: bij de gesprekken na de MVP (14 tot en met 19), of eerder als Marc dat wil.

## Gesprekken

### Fundament (klaar)

| # | Gesprek | Klaar als |
|---|---|---|
| 1 | Klant uitgebreid, contactpersonen, websites | dossier met alle velden, meerdere contacten en websites per klant |
| 2 | Afspraken (diensten) en termijnen | diensten per klant, 50/50-termijnen, MRR berekend |
| 3 | Urenregistratie | timer en handmatig, overzicht per week en klant, effectief uurtarief |
| 4 | Pipeline: leads en offertes | offerte akkoord maakt klant, afspraken, project en termijn |
| 5 | Aangiftecyclus boekhoudklanten | automatische aangifte-items met deadlines en statussen |

### MVP (klaar)

| # | Gesprek | Klaar als |
|---|---|---|
| 6 | Cockpit: donkere MLC-modus, KPI-tegels, tijdlijn, signalen, **modules aan en uit** | geavanceerde modules tijdelijk uitgeschakeld en per module weer aan te zetten (Instellingen → Modules); Vandaag-scherm in cockpitstijl met KPI's voor de MVP (vandaag, achterstallig, inbox, agenda); signalen in één blok; tijdlijn met agenda en ingeplande taken; plekken klaar voor doelbalk, gewoontes en Hermes; goed op Mac en telefoon |
| 7 | Live: installatie op de VPS | draait op os.marclonsain.nl; installeerbaar op de telefoon; pushmeldingen werken; back-ups ook buiten de VPS; MCP gekoppeld in Claude; bijwerken met één script; pgvector en de nachtelijke Obsidian-export draaien |
| 8 | Leven 1: dagritme, planning en gewoontes | dagritme-sjablonen; dag- en weekweergave met taken in blokken; herinneringen; gewoontes afvinken in de cockpit met reeks en percentage |
| 9 | Leven 2: Apple Health, sport en voeding | gezondheidsdata komt dagelijks binnen; trainingen, stappen, slaap, gewicht en voeding per dag en week; gewoontes kunnen automatisch afgevinkt worden |
| 10 | Leven 3: doelen en leren | doelen met meetwijzen en on-track-status; doelbalk in de cockpit; leeronderwerpen met voortgang en uren |
| 11 | Second brain | [[links]], backlinks, grafiek, bronnen, semantisch zoeken, dagelijkse Obsidian-export |
| 12 | Hermes 1: installeren, chat in de app, akkoordwachtrij | Hermes draait op de VPS, praat met Marc OS via MCP, chat in de app, voorstellen goedkeuren in de app, alles gelogd |
| 13 | Hermes 2: WhatsApp en vaste routines | Hermes via WhatsApp (ook spraak en braindump), ochtendbriefing, dagafsluiting en weekreview lopen. **MVP compleet** |

Aansluitpunten uit gesprek 13 (voor later):
- **Routines** staan in `src/lib/routines.ts` (definities in `routines-shared.ts`). Een nieuwe routine (bijv. een e-mailcheck in gesprek 14, of het werkritme van het meedenkpakket in gesprek 16) is: een sleutel in `ROUTINE_KEYS` en `ROUTINES`, een opdracht in `prompt()`, eventueel een `module`. Planning, opslaan, WhatsApp, push, status en de pagina Routines werken dan vanzelf.
- **Berichten naar WhatsApp** vanuit Marc OS: `sendWhatsApp(text)` in `src/lib/whatsapp.ts` (bijv. een klantvraag die bijna over de termijn van 1 werkdag gaat, gesprek 16).
- **Akkoord via WhatsApp** geldt voor elk voorstel in de wachtrij, dus ook voor nieuwe soorten acties (concept-antwoord op een mail versturen in gesprek 14, factuur klaarzetten in gesprek 18).
- **Maandafsluiting**: na Moneybird (gesprek 18) kan de opdracht facturen als voorstel klaarzetten.

### Tussendoor (klaar, op verzoek van Marc)

| Wat | Commit |
|---|---|
| Gewoontes intuïtiever: dagen, optioneel dagdeel of tijdstip met herinnering, Vandaag per dagdeel (25 november) | `6f0b705` (migratie 0015) |
| Braindump met tekst en bijlagen; bijlagen bij notities, taken, projecten en bronnen (1 december) | `cb34adc` (migratie 0016) |

### Donker design hele app (2 december, klaar)

| Wat | PR |
|---|---|
| Basis: kleuren, bouwstenen (ui.tsx), menu, inloggen; licht thema weg | #25 |
| Vandaag, Hermes, inbox | #26 |
| Mijn dag, Dagplan, Focus, vegen op de telefoon | #27 |
| Plannen: planning, projecten, doelen, reviews | #28 |
| Werk: klanten, klant (tabs), pipeline (bord), offerte, afspraken, uren, aangiftes, geld zakelijk | #29 |
| Gezondheid en leven | #30 |
| Thuis en kennis, fix dubbele MCP-tool | #31 |

Geld privé, aangifte IB en overstap bouwt de Huishoudboekje-thread in hetzelfde design. Na deploy (update.sh op de VPS) testen op Mac en telefoon.

### Open voorstellen (wachten op een besluit van Marc)

| Voorstel | Wat |
|---|---|
| Hermes: weer en web | Tool `get_weather` (Open-Meteo, gratis, geen account) ook in de ochtendbriefing; web-toolset van Hermes aan (`web_search`, `web_extract`; zonder sleutel of met Brave Search). Zoekdienst in het leveranciersregister |
| Hermes: kosten omlaag | WhatsApp-gesprek begrenzen (eerder samenvatten, elke nacht nieuw gesprek); routines met een klaargezet overzicht van Marc OS in plaats van 5 tot 10 tool-rondes; minder tools bij routines; tokens en kosten per maand zichtbaar op de pagina Hermes. Niet: Haiku of batch |

Voorstel: beide samen in één gesprek, vóór gesprek 14. Startprompt staat hieronder.

### Huishoudboekje overnemen (module Geld, privé)

*Toegevoegd op 2 december 2026, op verzoek van Marc.* Besluit van 1 december: het Huishoudboekje (`~/Bookkeeping/huishoudboekje` op de Mac: Firefly III met een eigen backend en app) gaat helemaal op in Marc OS. Het Huishoudboekje blijft draaien tot Marc OS alles kan. Elk deel volgt de werkwijze hierboven: eerst ontwerp in Figma, dan een kleine PR, lokaal testen, mergen, deployen.

**Gebouwd op 2 december (G0 tot en met G6, en het scherm voor G7).** De hele geldmodule zit in Marc OS onder `/geld/prive` (schema `hb`, API onder `/api/hb`), in het donkere ontwerp. Firefly, de importer en de planner draaien als compose-profiel `geld` op de VPS, alleen intern. Firefly gaat mee in de versleutelde nachtelijke back-up (`geld-<datum>.tar.gz.enc`, de Mac haalt hem op). Inloggen heeft een tweede stap (Instellingen, Beveiliging). Het scherm Overstap vergelijkt per onderdeel met het Huishoudboekje en houdt de afbouwstappen bij. De stappen die Marc zelf doet staan hieronder bij "Overzetten".

**Overzetten (Marc zelf, in deze volgorde).**
1. In `/opt/marc-os/.env`: `geld` toevoegen aan `COMPOSE_PROFILES`, dan `scripts/update.sh`. Dat maakt de wachtwoorden en de map `geld/`.
2. `FIREFLY_APP_KEY` invullen met dezelfde waarde als op de Mac. Firefly-database (MariaDB-dump) en de uploads van de Mac terugzetten in de Firefly op de VPS.
3. In Firefly (Profiel, OAuth) twee personal access tokens maken: `FIREFLY_TOKEN` (Marc OS) en `FIREFLY_IMPORTER_TOKEN`. De map `data/importer` van de Mac naar `/opt/marc-os/geld/importer`.
4. De map `data/app` van het Huishoudboekje naar `/opt/marc-os/geld/overzetten`, dan `docker compose run --rm migrate npx tsx scripts/hb-migrate.ts /data/geld/overzetten`.
5. Enable Banking: nieuwe applicatie met redirect `https://os.marclonsain.nl/api/hb/banks/callback` (de oude is niet aan te passen), sleutel naar `/opt/marc-os/geld/secrets/enablebanking.pem`, `ENABLE_BANKING_APP_ID` invullen, banken opnieuw koppelen.
6. `ANTHROPIC_API_KEY` en `MONEYBIRD_TOKEN` (met `MONEYBIRD_ADMINISTRATION_ID`) in de `.env`, `scripts/update.sh` opnieuw.
7. Tweede stap aanzetten onder Instellingen, Beveiliging. Herstelcodes in de wachtwoordmanager.
8. Een week de Overstap bekijken, dan het Huishoudboekje en Firefly op de Mac stoppen, B2 opzeggen en `firefly-mac.sh` opruimen.

**Stand vóór 2 december.** In Marc OS zat alleen een leesvenster: `/geld/prive` met rekeningen, boekingen, inkomsten, uitgaven, nettovermogen en uitgaven per categorie, elke ochtend bijgewerkt door `scripts/firefly-mac.sh` (tabellen `fin_accounts` en `fin_transactions`, migratie 0027). Indelen, regels, budgetten en de aangifte gebeuren nog in het Huishoudboekje.

**Aangifte alleen voor Marc.** De aangifte inkomstenbelasting uit het Huishoudboekje komt mee, maar alleen voor Marc zelf, niet voor klanten. Ze staat los van de module Aangiftes (de aangiftecyclus voor boekhoudklanten, gesprek 5), die uit blijft. Marc's eigen aangiftes krijgen wel een jaaroverzicht met termijn en status, zoals het Huishoudboekje nu heeft (klaar om te doen, loopt nog, ingediend).

| # | Deel | Wat komt over | Klaar als |
|---|---|---|---|
| G0 | Fundament op de server | Firefly III, Data Importer en MariaDB naar de VPS (alleen intern bereikbaar), historie terugzetten uit de restic-back-up, Enable Banking naar de nieuwe redirect-URL, tweede stap bij inloggen (TOTP) in Marc OS, Firefly mee in de nachtelijke back-up | Marc OS leest en schrijft rechtstreeks in Firefly op de VPS; `firefly-mac.sh` is niet meer nodig; dagelijkse bankimport draait op de VPS |
| G1 | Beoordelen en indelen | Wachtrij zonder categorie, voorstel uit historie, startlijst en taalmodel, "altijd zo" (naam, IBAN, woord) als Firefly-regel, categorieën beheren, regels (bewerken, testen, aan/uit, toepassen op periode) | Een week aan boekingen is in Marc OS in te delen, ook op de telefoon |
| G2 | Boekingen bewerken | Omboeken, splitsen, notitie, aangiftelabel, wijzigingslog, CSV-export, rekeningen met lopend saldo en beginsaldo | Alles wat Transacties en Rekeningen in het Huishoudboekje kunnen |
| G3 | Budgetten en vaste lasten | Maand- en jaarbudgetten, budget tegenover werkelijk, prognose; vaste lasten herkend uit de bank samenvoegen met `/vaste-lasten` | Eén lijst vaste lasten; budgetten met prognose op Privégeld |
| G4 | Sparen en bezit | Spaardoelen, tegoeden en cadeaukaarten, kas, terug te vragen bedragen, vermogen (bezittingen, schulden, waarderingen, stand per maand), soort en open/sluitdatum per rekening | Vermogenspagina gelijk aan het Huishoudboekje |
| G5 | Meldingen en bank | Meldingen (budget, tegoed, vaste last, back-up) als pushmelding, bankkoppelingen vernieuwen, bankbestanden uploaden (CAMT, Rabo, ING, Knab, ABN), nu importeren | Geen reden meer om de app van het Huishoudboekje te openen voor dagelijks gebruik |
| G6 | Aangifte IB, alleen voor Marc | Jarenoverzicht, voorinvullen, invoer, wat vul je zelf in, documenten met uitlezen, benodigde stukken, historie en bankbestand, zorgkosten, giften met ANBI-register, onderneming (Moneybird-balans, uren, privé, fiscale correcties), rapport, proef, export naar Word en Excel (skill mlc-belasting-aangifte) | De proef van één jaar geeft in Marc OS dezelfde uitkomst als in het Huishoudboekje |
| G7 | Afbouw | Laatste vergelijking, Huishoudboekje op de Mac uit, B2-offsite opzeggen of omzetten, scripts opruimen | Het Huishoudboekje staat uit en niets mist |

**Architectuur (al besloten op 1 december).** Firefly III blijft het grootboek en gaat naar de VPS. De logica van de backend en de SQLite-tabellen van het Huishoudboekje gaan naar Marc OS en Postgres, per deel met de bestaande tests mee. De schermen komen in de stijl van Marc OS. De Moneybird-code wordt hergebruikt.

**Architectuurkeuzes (besloten door Marc op 2 december, alle vijf voorstellen akkoord).**

| Keuze | Besluit |
|---|---|
| Wanneer Firefly naar de VPS | Meteen, als G0. Zolang Firefly op de Mac draait kan Marc OS alleen lezen, niet indelen. De app van het Huishoudboekje op de Mac praat tot de afbouw met Firefly op de VPS (via Tailscale) |
| Inloggen | Tweede stap (TOTP, zoals het Huishoudboekje) in Marc OS vóórdat bankgegevens en aangiftestukken online staan. Firefly en de importer krijgen geen openbaar adres |
| Back-up | Firefly (MariaDB-dump) en de geldtabellen mee in de bestaande versleutelde nachtelijke back-up die de Mac ophaalt. Backblaze B2 van het Huishoudboekje vervalt na de afbouw (één leverancier minder) |
| Taalmodel bij indelen | Direct via de Claude API zoals nu (Haiku, alleen geminimaliseerde gegevens, personen overgeslagen, max. 50 vragen per dag), niet via Hermes. Hermes leest mee via MCP |
| Aangiftestukken | In de database zoals de bijlagen (max. 20 MB per bestand), uitlezen blijft lokaal op de server, nooit via het taalmodel |

### Na de MVP

| # | Gesprek | Klaar als |
|---|---|---|
| 14 | E-mail | mail gelabeld in de cockpit, taakvoorstellen en concept-antwoorden, klantvragen geregistreerd |
| 15 | Dienstencatalogus, urennormen, meerwerk, strippenkaart, bezetting | modules Afspraken, Uren en Pipeline weer aan; catalogus gevuld uit G15; afspraken en offerteregels gekoppeld; norm tegenover uren met signalen; meerwerkvoorstel; strippenkaart; bezetting tegenover 1.100 uur |
| 16 | Meedenkpakket, klantvragen en acquisitie | werkritme per pakketklant; reactie binnen 1 werkdag bewaakt; reviewstatus, doorverwijzingen, segment en persona |
| 17 | Compliance, partners en projectsjablonen | modules Uitgebreid dossier, Websites en Aangiftes weer aan; Wwft-status en risicoklasse per klant; voorwaardenmodule per afspraak; partners met onderaanneming en marge; checklist per product bij akkoord |
| 18 | Moneybird-koppeling | contacten gesynchroniseerd, concept- en terugkerende facturen, betaalstatus terug, boekingen per maand, indexatie als voorstel |
| 19 | Particulieren en documenten | particuliere klanten met prijzen incl. btw; opdrachtbevestiging en aangiftebrief als document in MLC-huisstijl; MKB Advies Voucher in projecten |

**Domeinverhuizing marclonsain.nl**: gedaan op 18 november 2026 (nu bij Hostinger, mail via Hostinger-mail, dus IMAP voor gesprek 14). Nog controleren dat mail en website goed werken.

## Startprompts

Kopieer de prompt naar een nieuw gesprek in het project. **Volgende: de open voorstellen, of gesprek 14.**

**Hermes: weer, web en lagere kosten**
> Marc OS: Hermes uitbreiden en goedkoper maken. Lees OVERDRACHT.md (sectie 5), het functioneel ontwerp, de projectcontext en het werkplan in het project, en bekijk de repo in mijn map marc-os. Bouw het weer (Open-Meteo) en webzoeken voor Hermes, en verlaag de kosten zonder kwaliteitsverlies: gesprek begrenzen, routines met een klaargezet overzicht, minder tools, en kosten per maand zichtbaar op de pagina Hermes.

**Gesprek 14**
> Marc OS, gesprek 14: e-mail in de cockpit via Hermes. Lees het functioneel ontwerp, de projectcontext en het werkplan in het project, en bekijk de repo in mijn map marc-os.

**Gesprek 15**
> Marc OS, gesprek 15: modules Afspraken, Uren en Pipeline weer aan, plus dienstencatalogus, urennormen, meerwerk, strippenkaart en bezetting. Lees het functioneel ontwerp (sectie 2b), de projectcontext en het werkplan in het project, bekijk de repo in mijn map marc-os, en lees G11 Aanbod en G15 Prijzen in mijn map Marc Lonsain Consultancy / 08 Bedrijfspropositie 2027 / 99 Bron (markdown).

**Gesprek 16**
> Marc OS, gesprek 16: meedenkpakket als werkritme, klantvragen (reactie binnen 1 werkdag) en acquisitie. Lees het functioneel ontwerp (sectie 2b), de projectcontext en het werkplan in het project, bekijk de repo in mijn map marc-os, en lees G2 en G15 in mijn map Marc Lonsain Consultancy / 08 Bedrijfspropositie 2027 / 99 Bron (markdown).

**Gesprek 17**
> Marc OS, gesprek 17: modules Uitgebreid dossier, Websites en Aangiftes weer aan, plus compliance (Wwft, voorwaarden), partners en projectsjablonen. Lees het functioneel ontwerp (sectie 2b), de projectcontext en het werkplan in het project, bekijk de repo in mijn map marc-os, en lees de G3-documenten en G11 in mijn map Marc Lonsain Consultancy / 08 Bedrijfspropositie 2027 / 99 Bron (markdown).

**Gesprek 18**
> Marc OS, gesprek 18: Moneybird-koppeling. Lees het functioneel ontwerp, de projectcontext en het werkplan in het project, en bekijk de repo in mijn map marc-os. Ik heb een Moneybird API-token klaar.

**Gesprek 19**
> Marc OS, gesprek 19: particulieren en documenten (opdrachtbevestiging en aangiftebrief in MLC-huisstijl, MKB Advies Voucher). Lees het functioneel ontwerp (sectie 2b), de projectcontext en het werkplan in het project, bekijk de repo in mijn map marc-os, en lees G3.3 en G15 in mijn map Marc Lonsain Consultancy / 08 Bedrijfspropositie 2027 / 99 Bron (markdown).

*(Startprompts van gesprek 1 tot en met 13 zijn verwijderd; die gesprekken zijn klaar.)*

## Voortgang

- [x] Gesprek 0: functioneel ontwerp (17 november 2026)
- [x] Gesprek 1: klant uitgebreid, contactpersonen, websites (17 november 2026, commit `4b4e09a`)
- [x] Gesprek 2: afspraken (diensten), termijnen en MRR (17 november 2026, commit `bea069c`)
- [x] Gesprek 3: urenregistratie (17 november 2026, commit `a4cf0b6`)
- [x] Gesprek 4: pipeline met leads en offertes (17 november 2026, commit `d10ca90`)
- [x] Gesprek 5: aangiftecyclus boekhoudklanten (17 november 2026, commit `3cde210`)
- [x] Herziening: MVP voorop, propositie verwerkt, modules tijdelijk uit (17 november 2026)
- [x] Gesprek 6: cockpit en modules aan/uit (17 november 2026, commit `3992447`; cockpit naar de video met Strak/Iron Man in `5dafb26`)
- [x] Gesprek 11: second brain (18 november 2026, commit `b73a4dc`; naar voren gehaald)
- [x] Gesprek 7: live op de VPS (18 november 2026, commit `e9bb1a0`; geïnstalleerd en getest op os.marclonsain.nl)
- [x] Gesprek 8: dagritme, planning en gewoontes (18 november 2026, commit `10d5e19`; plus agenda-links in de app)
- [x] Gesprek 9: Apple Health met sport en voeding (18 november 2026, commit `a5981a2`). Health Auto Export nog instellen
- [x] Gesprek 10: doelen en leren (18 november 2026, commit `991f23c`). Eerste doelen nog kiezen
- [x] Gesprek 12: Hermes 1, installeren, chat in de app en akkoordwachtrij (18 november 2026, commit `13bae7b`). Op de VPS geïnstalleerd
- [x] Gesprek 13: Hermes 2, WhatsApp en vaste routines (18 november 2026, commit `9a022c6`). **MVP compleet.** WhatsApp gekoppeld (19 tot 24 november)
- [x] Tussendoor: gewoontes herzien (25 november 2026, commit `6f0b705`, migratie 0015)
- [x] Tussendoor: braindump en bijlagen (1 december 2026, commit `cb34adc`, migratie 0016)
- [x] Overdracht naar een nieuw project (1 december 2026, `OVERDRACHT.md`)
- [ ] Open voorstellen: Hermes weer, web en lagere kosten
- [x] Huishoudboekje overnemen: G0 tot en met G6 gebouwd (2 december 2026)
- [ ] Huishoudboekje overzetten en afbouwen (G7): stappen onder "Overzetten", Marc zelf
- [ ] Gesprek 14: e-mail
- [ ] Gesprek 15: dienstencatalogus en urennormen
- [ ] Gesprek 16: meedenkpakket, klantvragen, acquisitie
- [ ] Gesprek 17: compliance, partners, sjablonen
- [ ] Gesprek 18: Moneybird
- [ ] Gesprek 19: particulieren en documenten

## Later

*(Punten die tijdens een gesprek opkomen maar er niet bij horen.)*

- Documenten bij een klant als bestand uploaden. *Deels gedaan op 1 december:* bijlagen kunnen bij notities, inbox-items, taken, projecten en bronnen (in de database, dus in de back-up). Bij de klant zelf zijn het nog alleen links; eventueel ook daar bijlagen toestaan.
- Bijlagen: foto of document via WhatsApp aan Hermes direct als bijlage in de inbox; paperclip met aantal in de lijsten (taken, notities, inbox); bijlagen mee in de Obsidian-export; totale omvang tonen op Instellingen → Back-ups (elke back-up wordt groter met de bijlagen).
- Gewoontes: pauzeren (vakantie) zonder de reeks te breken, meer dan één tijdstip per dag, een routine als groep gewoontes die je achter elkaar afvinkt (bijv. een ochtendroutine van vijf stappen).
- Back-ups ook naar externe opslag in de EU (rclone, bijv. Hetzner Storage Box), als blijkt dat de Mac vaak dagen uit staat. Nieuwe leverancier voor het register.
- Meldingen: per apparaat kiezen welke soorten (nu gelden de soorten voor alle apparaten) en eventueel stille uren.
- Logboek `logs/cron.log`: de second-brain-regel bevat nu ook de opstartmeldingen van Docker; netter maken.
- KvK-gegevens automatisch ophalen (KvK API) en btw-nummer controleren (VIES). Mogelijk handig bij gesprek 18 (Moneybird).
- Verloopdatums en registrars van de domeinen bij Hostinger invullen (svww.nl, aljasyogavooryou.nl, huurconsult.nl, marclonsain.nl), of later automatisch ophalen.
- Jaarlijkse indexatie automatisch toepassen (per 1 januari een voorstel, na akkoord). Het percentage wordt al vastgelegd. Gesprek 18.
- Terugkerende facturen voor vaste afspraken: in gesprek 18 koppelen aan Moneybird (geen termijnen in Marc OS).
- Bij verwijderen van een website-afspraak blijft het automatisch aangemaakte project staan; eventueel vragen of dat mee moet.
- Uren afronden per afspraak (bijv. per kwartier) als een klant dat zo afspreekt. Nu wordt op de minuut geschreven.
- Projectkeuze in de urenformulieren filteren op de gekozen klant.
- Uren schrijven via Hermes zonder akkoord: kan sinds gesprek 12 met één schakelaar (Instellingen → Hermes, `log_time`), zodra de module Uren aan staat.
- Gefactureerde uren koppelen aan de Moneybird-factuur (gesprek 18); nu loopt het via de termijn.
- Offerte als document in MLC-huisstijl genereren uit de offerteregels (gesprek 19, als opdrachtbevestiging).
- Hermes: herinnering voorbereiden bij een offerte zonder reactie of een lead zonder volgende stap (na akkoord; zodra de module Pipeline aan staat).
- Hosting- en beheerafspraken uit een offerte automatisch laten starten bij livegang van de website.
- Bij een lead voor een bestaande klant de contactpersoon kiezen uit de contactpersonen van die klant.
- Aangiftes: Hermes stuurt de conceptmail voor de stukken via de akkoordwachtrij en legt "stukken opgevraagd" zelf vast. De tekst bestaat al (draft_docs_reminder). Zodra de module Aangiftes aan staat.
- Aangiftes: Vpb met een gebroken boekjaar wordt niet automatisch berekend; deadline per item aanpassen.
- Aangiftes: begeleidende brief en aangiftekopie in MLC-huisstijl maken vanuit een aangifte-item (gesprek 19; sluit aan op de skill mlc-belasting-aangifte).
- Aangiftes: meerdere oude perioden in één keer op afgerond zetten in de app (via MCP kan het al per item).
- Bestaande klanten indelen in de nieuwe pakketten (G19 van de propositie) zodra de catalogus er is (gesprek 15).
- Uren aan terwijl Afspraken uit staat: op de pagina Uren blijven "te factureren uren" en het effectief uurtarief zichtbaar (die leunen op afspraken). Bij gesprek 15 netjes afstemmen, of eerder als Marc Uren in december aanzet.
- Pipeline aan terwijl Afspraken uit staat: akkoord op een offerte maakt wel afspraken, maar geen websiteproject en termijnen. In gesprek 15 gaan beide samen aan.
- MCP: `create_client` en `update_client` bieden nog alle velden van het uitgebreide dossier, ook als die module uit staat.
- Cockpit: signalen kunnen wegklikken of uitstellen (bijv. "morgen weer tonen").
- Cockpit: spraak bij de Hermes-bol (briefing laten voorlezen).
- Planning: herinnering ook bij een taak met een vaste tijd (nu bij blokken en, sinds 25 november, bij gewoontes met een tijdstip).
- Planning: blokken optioneel als afspraak in de agenda zetten (pas als agenda schrijven er is).
- Planning: in de weekweergave direct in een blok slepen (nu per dag; in een blok zetten gaat in de dagweergave).
- Planning: agenda-items die over een blok heen vallen aftrekken van de blokduur (nu alleen van de werkdag).
- Planning: slepen werkt op de Mac; op de telefoon gaat het met "Plan in". Eventueel later slepen met aanraken.
- Gewoontes: volgorde slepen, en een gewoonte met een aantal (bijv. 8 glazen water) in plaats van alleen afvinken.
- Agenda: kleur per agenda op de tijdlijn.
- Second brain: bij hernoemen van een notitie, klant, project of leeronderwerp de [[links]] in andere notities meeveranderen (nu breekt de link, zoals bij een titel in Obsidian; de grafiek toont hem dan als "bestaat nog niet").
- Second brain: echte embeddings testen zodra er een Voyage- of OpenAI-sleutel is; daarvoor de provider in het leveranciersregister.
- Second brain: taken als linkdoel en als knoop in de grafiek (leeronderwerpen zijn het sinds gesprek 10). Leeronderwerpen ook in de zoekindex (search_knowledge).
- Second brain: Obsidian tweerichting (schrijven in Obsidian, terug naar Marc OS), alleen als blijkt dat Marc vooral in Obsidian wil schrijven.
- Second brain: bij duizenden notities een HNSW-index op de embeddings (per model) en een snellere grafiek (nu boven 400 knopen een steekproef).
- Second brain: titel van een bron niet op te halen (bijv. YouTube blokkeert soms): Hermes kan titel en samenvatting later invullen.
- Gezondheid: een training die zowel uit Apple Health als met de hand binnenkomt, telt dubbel. Eventueel waarschuwen bij een handmatige training op een dag met een vergelijkbare training uit Apple Health.
- Gezondheid: een training die in Apple Health is verwijderd, blijft in Marc OS staan (de zending stuurt alleen wat er is). Met de hand verwijderen kan.
- Gezondheid: pushmelding (soort Systeem) als er een dag geen zending is geweest; nu alleen een signaal in de cockpit.
- Gezondheid: meer metingen (bijv. hartslagvariabiliteit, VO2max, staan) als Marc ze wil zien; toevoegen in `HAE_NAMES`.
- Gezondheid: Health Auto Export per uur in plaats van per dag gaat goed, maar stuur dan steeds hele dagen; een gedeeltelijke dag per uur na een dagwaarde telt anders even dubbel tot de volgende dagwaarde.
- Doelen: verloop van de status in de tijd bewaren (bijv. per week een momentopname), zodat de weekreview kan zeggen "vorige week achter, nu op schema", en een grafiekje per doel.
- Doelen: de gezondheidsdoelen op de pagina Gezondheid (sessies per week, stappen, slaap) en de doelen op Doelen zijn nu los; eventueel samenvoegen of de ene uit de andere vullen.
- Doelen: een doel dat met de periode meeschuift (bijv. elk kwartaal opnieuw "4x per week sporten") automatisch voor de volgende periode klaarzetten.
- Doelen: volgorde slepen; meer bronnen (bijv. nieuwe klanten in de periode, verwachte omzet, aandeel klanten met meedenkpakket na gesprek 15/16).
- Doelen: pushmelding bij een doel dat op risico komt (nu alleen een signaal in de cockpit).
- Leren: zodra de module Uren aan staat, uren met soort "Leren" koppelen aan een leeronderwerp in plaats van dubbel vastleggen.
- Leren: leeronderwerp kiezen in het taak- en bronformulier (nu alleen vanaf de pagina van het onderwerp en via de MCP).
- Leren: timer voor leertijd (nu achteraf invullen).
- Hermes: de map `hermes-data` (geheugen, gesprekken, eigen vaardigheden en de WhatsApp-sessie) mee in de nachtelijke versleutelde back-up. Nu zit alleen de database erin; de chatberichten in de app staan wel in de database. Na verlies van de sessie: opnieuw koppelen met `whatsapp-setup.sh`.
- Hermes: voorstellen die op elkaar voortbouwen (bijv. een project met taken erin) als één bundel goedkeuren. Nu stelt Hermes eerst het project voor en na akkoord de taken.
- Hermes: aanpassen van een voorstel met een formulier per soort actie (taak, notitie, planning) in plaats van de velden als JSON.
- Hermes: chatgesprekken hernoemen en verwijderen in de app (verwijderen bestaat al als actie, nog geen knop).
- Hermes: afbeeldingen of een foto (bijv. van een bonnetje of whiteboard) in de chat meesturen; spraak in de app-chat.
- Hermes: kosten van de Anthropic API per maand zichtbaar maken. *Onderdeel van het open voorstel "kosten omlaag".*
- Hermes: per apparaat of tijdstip geen pushmelding bij nieuwe voorstellen (stille uren), samen met het punt over meldingen hierboven.
- WhatsApp: een ingesproken "ja" wordt nu door Hermes beantwoord (het omzetten gebeurt na de akkoord-plugin) en keurt dus niets goed. Eventueel de plugin ook na het omzetten laten kijken.
- WhatsApp: pushmelding bij een nieuw voorstel overslaan als Marc op dat moment in WhatsApp met Hermes praat (nu alleen bij de app-chat).
- WhatsApp: signaal in de cockpit en een systeemmelding als de koppeling verbroken is (nu alleen de status op Hermes → Routines en Instellingen).
- WhatsApp: voorstellen als keuzeknoppen (WhatsApp-peiling) in plaats van "ja 12" typen, als Hermes dat voor deliver_only-berichten ondersteunt.
- Routines: de tijd van de dagafsluiting automatisch aan het einde van de werkdag uit het dagritme (nu een vaste tijd, standaard 17:30; op vrijdag eindigt de werkdag om 16:00).
- Routines: een routine overslaan voor één dag ("vandaag geen dagafsluiting") vanuit WhatsApp of de cockpit.

*(Afgehandeld in gesprek 6: zakelijke signalen en de KPI's "Uren deze week" en "Openstaande offertes" in het signalenblok en de tegels, zichtbaar zodra de module aan staat; Websites in de mobiele navigatie zodra de module aan staat. Afgehandeld in gesprek 12: echte agentstatus en de akkoordwachtrij in het Hermes-paneel van de cockpit. Afgehandeld in gesprek 13: de aangiftecheck als vaste routine, actief zodra de module Aangiftes aan staat.)*
