# Marc OS: functioneel ontwerp v3

*Opgesteld 17 november 2026, samen met Marc. v3 (17 november 2026, 23:30): MVP-definitie toegevoegd, bouwvolgorde herzien, en de lessen uit de bedrijfspropositie 2027 verwerkt als fase na de MVP (sectie 2b). Technische stand: zie `PROJECTCONTEXT.md`. Stand 1 december 2026: de MVP (gesprek 6 tot 13) is gebouwd en live; zie `OVERDRACHT.md` voor wat daarna kwam.*

## Uitgangspunten

- **Eerst een werkende MVP.** Marc moet vanuit de app al zijn taken, projecten en leven kunnen bijhouden en zijn planning en routine kunnen volgen. Uitbreidingen van het zakelijke deel komen daarna. Er zijn geen harde deadlines.
- **Eén systeem, één bron van waarheid.** Marc OS is de plek waar alles samenkomt. Moneybird blijft de boekhouding, Apple Health de bron voor sport en voeding.
- **Hermes is de enige agent.** Andere "agents" zijn rollen of skills van Hermes. Eén geheugen, één plek voor beveiliging, één ding om te onderhouden.
- **Alles mag, na akkoord.** Hermes mag lezen, voorstellen en voorbereiden. Alles wat iets verandert of de deur uitgaat, gaat via een akkoord van Marc.
- **Mac en telefoon zijn even belangrijk.** Elke functie moet op beide prettig werken. Snelle invoer onderweg is geen bijzaak.

## MVP

**Doel:** dagelijks werken vanuit Marc OS, op Mac en telefoon: taken, projecten, planning, routine, gewoontes, gezondheid, doelen en notities, met Hermes als assistent in de app en via WhatsApp.

| Onderdeel | In de MVP |
|---|---|
| Cockpit | Vandaag-scherm in donkere MLC-stijl, KPI-tegels, tijdlijn, signalen, plekken voor doelen, gewoontes en Hermes |
| Live | Draait op os.marclonsain.nl, installeerbaar op de telefoon, pushmeldingen, back-ups buiten de VPS, MCP gekoppeld aan Claude |
| Leven | Dagritme en planning (dag en week), gewoontes, Apple Health (sport en voeding), doelen met on-track-status, leren |
| Second brain | Links, backlinks, grafiek, bronnen, semantisch zoeken, Obsidian-export |
| Hermes | Op de VPS, chat in de app, akkoordwachtrij, WhatsApp, vaste routines (briefing, dagafsluiting, weekreview) |

**Al klaar (gesprekken 1 tot 5):** klantdossier, contactpersonen, websites, afspraken, termijnen, MRR, uren, pipeline en aangiftecyclus.

**Na de MVP:** e-mail, de aanvullingen uit de bedrijfspropositie (sectie 2b) en Moneybird.

## De vijf lagen

| Laag | Onderdelen |
|---|---|
| 1. Cockpit | Vandaag-scherm, donkere cockpitmodus, doelbalk, KPI-tegels, tijdlijn, e-mail, Hermes-status |
| 2. Werk | Klanten, contactpersonen, websites, afspraken (diensten), termijnen, uren, pipeline, aangiftecyclus, projecten, taken; na de MVP: dienstencatalogus, urennormen, meedenkpakket, compliance, partners |
| 3. Second brain | Braindump/inbox, notities met links en grafiek, bronnen, semantisch zoeken |
| 4. Leven | Dagritme en planning, gewoontes, sport en voeding, doelen, leren |
| 5. AI-laag | Hermes (app + WhatsApp), vaste routines, akkoordwachtrij, rollen |

---

## 1. Cockpit

### Vandaag-scherm

- **Doelbalk bovenaan**: het hoofddoel van dit moment met voortgang en on-track-status. Instelbaar welk doel hier staat. Wordt gevuld zodra doelen bestaan (gesprek 10); tot die tijd verborgen.
- **KPI-tegels** (instelbaar), standaard:
  - MRR (vaste maandomzet uit actieve afspraken)
  - Nog te factureren deze maand
  - Uren deze week (declarabel / totaal)
  - Openstaande offertes (aantal en waarde)
  - Sportsessies deze week (zodra Apple Health binnenkomt)
  - Later (sectie 2b): effectief uurtarief tegenover € 82, bezetting, aandeel klanten met meedenkpakket
- **Tijdlijn van vandaag**: agenda, dagritmeblokken en ingeplande taken in één verticale lijn, met een "nu"-markering.
- **Taken**: achterstallig, vandaag, komende dagen (zoals nu).
- **Gewoontes van vandaag** om af te vinken (zodra gesprek 8 klaar is).
- **Briefing van Hermes** met knoppen om voorstellen direct goed te keuren (zodra Hermes draait).
- **Akkoord nodig**: wachtrij met acties die Hermes heeft voorbereid.
- **Signalen** in één blok: achterstallige taken, aangiftes, domeinen, te factureren, aflopende afspraken, budget maatwerk, pipeline.
- **Hermes-status**: wanneer liepen de vaste routines, ging er iets mis.
- **E-mail** (na de MVP): belangrijke ongelezen mails, door Hermes gelabeld, met knop "maak taak".
- Filter Alles / Zakelijk / Privé blijft.

### Donkere cockpitmodus in MLC-stijl

- Achtergrond Nacht, panelen Grafiet, tekst Parel en Steen, één accentlijn per paneel. Calibri.
- Rustig en strak: geen gloed of animaties, wel de dichtheid van een cockpit (veel info, duidelijke hiërarchie).
- Lichte modus blijft bestaan. Automatisch wisselen met het systeem of handmatig.

---

## 2. Werk (al gebouwd in gesprek 1 tot 5)

Zie de projectcontext voor het volledige datamodel en de gemaakte keuzes. Kort:

- **Klant**: bedrijfsnaam, rechtsvorm, status, klant sinds, bron, KvK, btw, adressen, facturatie, verwerkersovereenkomst, verwijzing wachtwoordmanager, tags. Meerdere contactpersonen, precies één primair.
- **Website**: eigen object per klant, met domein, registrar, verloopdatum, hosting en beheer afgenomen.
- **Afspraak**: soort dienst, bedrag, prijsvorm (vast per periode / eenmalig / uurtarief), periode, budget, start, einde, opzegtermijn, indexatie, status. Website eenmalig maakt 2 termijnen van 50%.
- **Termijn**: te factureren regels met status tot en met betaald.
- **Uren**: timer en handmatig, voor alles (ook privé en leren), declarabel, factureren via termijnen, budget, effectief uurtarief.
- **Pipeline**: leads, offertes, akkoord met één klik.
- **Aangiftecyclus**: instellingen per klant, automatische aangifte-items met deadlines, stukken, statussen en taken.
- **Projecten en taken**: zoals v1, gekoppeld aan afspraken, termijnen en uren.

Niet in het dossier: wachtwoorden, inloggegevens en kopieën van identiteitsbewijzen.

---

## 2b. Werk na de MVP: lessen uit de bedrijfspropositie 2027

*Bron: map "Marc Lonsain Consultancy / 08 Bedrijfspropositie 2027" (G1 Identiteit, G2 Quick start, G3 juridische set, G11 Aanbod, G15 Prijzen, stand 17 november 2026). De prijzen zijn concepten; Marc OS neemt ze over als standaardwaarden die in de app aan te passen zijn.*

**Kernles:** Marc OS volgt nu de oude dienstenlijst. De propositie maakt er een prijslijst met urennormen van, en Marc OS is het instrument om die normen te toetsen (huiswerk G11: vanaf december uren per klant bijhouden voor G15, G16 en G19).

### Dienstencatalogus (prijslijst)

Eigen object. Afspraken en offerteregels kiezen een product uit de catalogus; prijs en eigenschappen komen mee en blijven per afspraak aan te passen. De huidige soorten (boekhouding, website, hosting, beheer, sparringpartner, maatwerk) blijven als blok of categorie bestaan; bestaande afspraken worden gekoppeld.

| Veld | Toelichting |
|---|---|
| Code en naam | bijv. BH-BASIS "Boekhouding Basis" |
| Blok | Meedenken / Cijfers / Online / AI / Advies / Partner |
| Prijsvorm | vast per periode / eenmalig / uurtarief / strippenkaart / offerte |
| Standaardprijs en periode | in centen, excl. btw; bij consumenten incl. btw |
| Btw-behandeling | zakelijk excl. btw / consument incl. btw |
| Urennorm | uren per jaar (terugkerend) of per levering (eenmalig) |
| Voorwaarden | module A (online), B (cijfers), C (advies) |
| Wwft | ja bij fiscale en administratieve diensten |
| Verwerkersovereenkomst | ja/nee |
| Opzegtermijn | maandpakketten maandelijks opzegbaar, hosting per jaar |
| Zit erin / zit er niet in | korte tekst, voor offerte en opdrachtbevestiging |
| Projectsjabloon | checklist die bij akkoord als project met taken wordt aangemaakt |
| Actief | oude producten uitzetten zonder historie te verliezen |

**Startvulling (G15 concept v1.1):**

| Blok | Product | Prijs (excl. btw) | Urennorm |
|---|---|---|---|
| Meedenken | Meedenkpakket "Vaste collega" | € 125 p/m | 22 tot 25 u/jaar |
| Cijfers | Boekhouding Basis (tot 50 boekingen) | € 100 p/m | 14,6 u/jaar |
| | Boekhouding Plus (50 tot 150) | € 150 p/m | 22 u/jaar |
| | Boekhouding Groot (150 tot 300) | € 225 p/m | 33 u/jaar |
| | Btw-aangifte los | € 75 per kwartaal | 0,9 u |
| | IB-aangifte ondernemer los | € 275 | 3,4 u |
| | IB particulier / met partner / toeslag complex / toeslagen | € 75 / € 95 / + € 50 / € 50 incl. btw | 0,9 u |
| | Achterstand, herstel | € 80 p/u | |
| Online | Website Basis / Plus | € 1.500 / € 2.000 | 18 / 24 u |
| | Hosting | € 120 per jaar | samen met onderhoud ca. 5 u/jaar |
| | Onderhoud | € 25 p/m (30 min wijzigingen per maand) | |
| | Vindbaar in de regio opzet / bij nieuwe MLC-site / beheer | € 495 / € 395 / € 125 p/m | 6 u / 1,5 u p/m |
| | Google Ads opzet / beheer | € 495 / € 195 p/m | 6 u / 2,4 u p/m |
| | Tracking los | € 295 | 3,6 u |
| | Logo / huisstijl | € 595 / € 1.250 | 7 / 15 u |
| | Vacaturetekst / tweede binnen 3 mnd | € 295 / € 195 | 3,5 u |
| AI | AI-scan | € 495 | 6,5 u |
| | AI-adviestraject met voucher | € 1.750 | 21 u |
| | AI-toepassing / chatbot | € 395 / € 795 | 5 / 10 u |
| Advies | Advies en sparren / uitvoering en meerwerk | € 95 / € 80 p/u | |
| | Strippenkaart advies 10 uur | € 900, 12 maanden geldig | |

### Urennorm tegenover werkelijke uren

- Per afspraak, klant en product: norm (naar rato van de periode) tegenover geschreven uren, en effectief uurtarief tegenover het doel van **€ 82 per uur**.
- Signaal als een vaste-prijsafspraak boven de norm komt (80% en 100%).
- Overzicht per product: gemiddelde uren en effectief tarief, als onderbouwing voor G15, G16 en G19.
- **Bezetting**: som van de urennormen van alle lopende afspraken tegenover de capaciteit van 1.100 declarabele uren per jaar. Antwoord op de vraag "kan ik deze klant er nog bij?".

### Meerwerk als voorstel (valkuil "te veel willen")

- Knop "Meerwerkvoorstel" bij een afspraak, project of taak: maakt een offerte (of offerteregel) tegen € 80 per uur of een vast bedrag.
- Hermes stelt het voor bij: uren boven de norm, een klantvraag van meer dan 15 minuten in het meedenkpakket, meer dan 30 minuten wijzigingen per maand bij onderhoud.
- Onderhoud: verbruikte minuten per maand bijhouden (niet op te sparen); één gratis back-up terugzetten per jaar.

### Strippenkaart

Prijsvorm met saldo in uren en een vervaldatum (12 maanden). Geschreven uren boeken af van het saldo; signaal bij weinig saldo of naderende vervaldatum.

### Meedenkpakket als werkritme

Bij een lopende meedenkafspraak automatisch:
- **Startsessie** (2 uur) als taak bij de start.
- **Maandelijks contactmoment** (30 tot 45 minuten) als terugkerende taak, met een voorbereiding die Hermes klaarzet: cijfers (als MLC de boekhouding doet), website en Google-profiel, open acties.
- **Actielijst** na elk contactmoment als taken bij de klant.
- **Eén verbetering per kwartaal** als terugkerende taak.
- **Regie per partnertraject**: uren bijhouden, tot 2 uur inbegrepen, daarboven een voorstel.
- **Voorrang** zichtbaar in de planning.
- KPI: aandeel klanten met een meedenkpakket (het doel van elke instaproute).

### Klantvragen: reactie binnen 1 werkdag

Belofte bij elk pakket. Een klantvraag (mail, WhatsApp, telefoon) krijgt een ontvangsttijd en een deadline van één werkdag; signaal in de cockpit als die nadert of verlopen is. Bron: e-mail- en WhatsApp-koppeling, of handmatig vastleggen.

### Compliance per klant

- **Wwft** (module B: boekhouding en aangiften): cliëntenonderzoek vóór de start. Vastleggen: status (nog doen / afgerond), datum, risicoklasse (laag / normaal / hoog), datum volgende herbeoordeling (jaarlijks bij hoog), einde relatie (bewaartermijn 5 jaar). Akkoord op een offerte met een Wwft-product maakt automatisch de taak "cliëntenonderzoek". Identiteitsgegevens en kopieën blijven buiten Marc OS, in het beveiligde dossier; Marc OS bewaart alleen status en datums.
- **Voorwaarden**: per afspraak de module (A, B, C) en de AV-versie (2027), plus verzonden/geaccepteerd.
- **Verwerkersovereenkomst**: bestaat al per klant; per product aangeven of hij nodig is, met signaal bij een ontbrekende VWO.
- **MLC zelf** (bedrijf algemeen, terugkerende taken): jaarlijkse Wwft-training met bewijs, jaarlijkse bedrijfsrisicoanalyse, Wwft-set bijwerken naar de AMLR (juni 2027), register van verwerkingsactiviteiten.

### Partners

- Eigen object: naam, expertise, contact, tarief, opslag, reactietijd, wie factureert, notities.
- **Onderaanneming** (binnen het meedenkpakket): MLC factureert. Een termijn krijgt inkoopprijs en verkoopprijs (marge zichtbaar).
- **Doorverwijzing** (zonder pakket): vastleggen bij de klant en de partner.

### Projectsjablonen

Elk catalogusproduct kan een checklist meebrengen die bij akkoord een project met taken wordt: overstapservice, website-oplevering, Vindbaar in de regio, AI-scan, startsessie meedenkpakket, cliëntenonderzoek. Standaardiseren is volgens de propositie de manier om repetitief werk betaalbaar en licht te houden.

### Overige aanvullingen

- **Boekingen per maand** per boekhoudklant (uit Moneybird), met signaal bij een andere trede (Basis, Plus, Groot).
- **Particulieren**: rechtsvorm "particulier", prijzen incl. btw, consumentenblok in de opdrachtbevestiging, IB met fiscale partner, toeslagen. Seizoensdrukte maart tot mei zichtbaar in de planning.
- **Opdrachtbevestiging**: de offerte heet naar buiten opdrachtbevestiging, kenmerk `MLC-jaar-nummer`, met dienstblokken uit de catalogus, voorwaardenmodule en bijlagen. Later als document in MLC-huisstijl.
- **Indexatie per 1 januari** automatisch als voorstel (na akkoord).
- **MKB Advies Voucher**: project met vinkjes "aanvraag ingediend" (start pas daarna) en een einddatum binnen 6 maanden.
- **Acquisitie (G2)**: reviewstatus per klant (gevraagd / gegeven), bron "doorverwijzing door X" met de bedankbon van € 25 als taak, netwerklijst (20 tot 30 mensen) als leads of relaties, scorekaart per klantgesprek (G10) bij een lead.
- **Segment en persona** per klant en lead (A Erik, B Ingrid, C Sanne, particulier), plus instapdienst. Rapport: welke instaproute leidt tot een meedenkpakket.

---

## 3. Second brain

**Keuze: Marc OS is de bron, Obsidian-compatibel.**

- Notities in Marc OS in markdown, met **[[links]]** tussen notities, klanten, projecten en leeronderwerpen, **backlinks** en een **grafiekweergave**.
- **Automatische export** naar een markdown-map in Obsidian-formaat (dagelijks, op de VPS en eventueel naar de Mac). Zo kun je Obsidian gebruiken om te bladeren en zit je nooit vast.
- Reden om niet Obsidian zelf de bron te maken: synchroniseren tussen telefoon, Mac en VPS is dan ingewikkeld en foutgevoelig, en notities zouden losraken van klanten en projecten. Als blijkt dat je vooral in Obsidian wilt schrijven, kan de koppeling later tweerichting worden.
- **Bronnen**: links, artikelen, video's en ideeën bewaren (ook via WhatsApp doorsturen naar Hermes), met korte samenvatting door Hermes.
- **Semantisch zoeken** (pgvector in Postgres): Hermes kan vragen beantwoorden als "wat hebben we met Vobis afgesproken over SEO?".
- Notitiesoorten uit v1 blijven: notitie, meeting, telefoon, e-mail, besluit, info, idee, inbox.

---

## 4. Leven

### Dagritme en planning

- **Dagritmes** als sjablonen (werkdag, vrijdag, weekend) met vaste blokken: dagstart, diep werk, administratie, sport, pauze, dagafsluiting, eindtijd.
- **Dagweergave**: tijdlijn met agenda, dagritmeblokken en taken. Taken in een blok slepen of "plan in" kiezen (timeblocking), op de telefoon met een tik.
- **Weekweergave**: zeven dagen met ritme, agenda en ingeplande taken, plus een lijst met taken zonder plek. Basis voor de weekplanning in de weekreview.
- **Herinneringen**: pushmelding bij het begin van een blok of een routine-moment (dagstart, dagafsluiting), via de app op de telefoon.
- Blokken optioneel als afspraak in de agenda (later, als agenda schrijven er is).

### Gewoontes

- Titel, frequentie (dagelijks / x per week / specifieke dagen), optioneel gekoppeld aan een dagritmeblok.
- Afvinken in de app (cockpit) of via WhatsApp; reeks (streak) en percentage per week en maand.
- Kan automatisch afgevinkt worden uit Apple Health (bijvoorbeeld "sporten" bij een training).
- *Herzien 25 november 2026:* optioneel een dagdeel (ochtend, middag, avond) of een vast tijdstip met pushherinnering; Vandaag gegroepeerd per dagdeel.

### Sport en voeding

- **Bron: Apple Health.** Virtuagym-trainingen en Foodvisor-voeding laten we via Apple Health binnenkomen (beide nog te controleren of ze daarheen schrijven).
- Apple Health heeft geen server-API. Route: een app als *Health Auto Export* of een iOS-opdracht stuurt dagelijks gegevens naar een beveiligd endpoint van Marc OS.
- Tonen: trainingen, actieve minuten, stappen, slaap, gewicht, calorieën en macro's per dag. Weektrends.
- Hermes neemt het mee in briefing en weekreview ("drie trainingen deze week, doel is vier").

### Doelen (flexibel, in de app in te richten)

Een doel heeft: titel, gebied (zakelijk / privé / gezondheid / leren), periode (jaar / kwartaal / maand / eigen), optioneel een bovenliggend doel, en een **meetwijze**:

| Meetwijze | Voorbeeld |
|---|---|
| Automatisch uit de app | MRR, omzet, aantal actieve klanten, declarabele uren, effectief uurtarief, offertes gewonnen, uren leren |
| Automatisch uit gezondheid | sportsessies per week, stappen, actieve minuten |
| Gewoonte | 4x per week sporten, dagelijks dagafsluiting |
| Handmatig getal | gewicht, aantal LinkedIn-volgers, aantal Google-reviews |
| Mijlpalen | checklist van stappen of gekoppelde projecten |

**On track** = werkelijke stand vergeleken met de verwachte stand op dit moment in de periode (lineair, of met een eigen verloop). Statussen: voor op schema / op schema / achter / risico. Zichtbaar in de doelbalk van de cockpit en in de weekreview.

**Voorstel eerste zakelijke doelen (uit de propositie, G1 en G11):** € 5.500 bruto per maand, effectief € 82 per uur, 1.100 declarabele uren per jaar, groeiende MRR. Marc kiest en stelt in.

### Leren

- **Leeronderwerp**: titel, soort (cursus / boek / vaardigheid / certificering), doel, status, voortgang, bronnen, gekoppelde notities, uren besteed.
- Hermes kan een leerplan voorstellen en er taken van maken (na akkoord).
- Koppelbaar aan een doel (bijvoorbeeld "3 uur per week leren"). De verplichte jaarlijkse Wwft-training kan hier ook als leeronderwerp staan.

---

## 5. AI-laag: Hermes

### Kanalen

- **In de app**: chatpaneel, overal bereikbaar.
- **WhatsApp**: via de Hermes-gateway. Twee mogelijkheden:
  - *Ingebouwde koppeling* (WhatsApp Web-sessie, geen Meta-account nodig). Snel, maar onofficieel. Advies: een **apart nummer** gebruiken (bijvoorbeeld een prepaid simkaart), niet je eigen of zakelijke nummer.
  - *Officiële WhatsApp Agent Platform-API* via een plug-in. Officiëler, maar een community-plug-in.
  - Keuze bij de installatie op de VPS. *(Gekozen in gesprek 13: ingebouwde koppeling op een apart nummer, Simpel eSIM.)*
- Spraakberichten in WhatsApp worden omgezet naar tekst: handig voor braindumps onderweg.

### Akkoordwachtrij

- Hermes mag alles voorbereiden. Elke actie met gevolgen (taak/project aanmaken of wijzigen, mail versturen, factuur in Moneybird zetten, afspraak plannen, klant mailen) komt als **voorstel** in de wachtrij.
- Goedkeuren of afwijzen in de app (met één tik) of in WhatsApp ("ja" / "nee" / "pas aan: ...").
- Elk voorstel en elk akkoord wordt gelogd (wie, wat, wanneer). Goed voor ISO 27001.
- Per soort actie instelbaar welke zonder akkoord mag (bijvoorbeeld braindump vastleggen, gewoonte afvinken of uren schrijven).

### Vaste routines

| Routine | Wanneer | Inhoud |
|---|---|---|
| Ochtendbriefing | werkdagen 07:30 | agenda, dagritme, top 3, achterstallig, gewoontes, doelstatus, voorstel dagindeling (taken in blokken) |
| Dagafsluiting | werkdagen 17:30 | gedaan versus gepland, gewoontes, uren gecontroleerd, open eindjes naar morgen |
| Weekreview | vrijdag 15:00 | per klant en privé, doelen, gewoontes, sport, uren, te factureren, pipeline, voorstel weekplanning |
| Maandafsluiting | 1e werkdag van de maand | doelen maand, MRR, te factureren; na Moneybird: facturen klaarzetten |
| Aangiftecheck | maandag | deadlines en ontbrekende stukken van boekhoudklanten |

### Rollen (skills van Hermes)

- **Executive assistant**: planning, briefings, agenda; na de MVP ook mail.
- **Coach**: dagritme, gewoontes, sport, doelen, leren.
- **Kennis**: second brain doorzoeken, bronnen samenvatten.
- **Administratie**: uren, termijnen, aangiftecyclus; na de MVP ook meerwerkvoorstellen, urennormen en Moneybird.
- **Marketing** (later): content voor MLC en klanten.

### E-mail (na de MVP)

- Hermes leest de mailbox (IMAP of API, afhankelijk van waar de mail van marclonsain.nl draait), labelt en vat samen, maakt taakvoorstellen en concept-antwoorden, en registreert klantvragen voor de belofte "reactie binnen 1 werkdag". Versturen alleen na akkoord.
- Let op voor ISO 27001: de AI-provider wordt verwerker van klantmail. Opnemen in het leveranciersregister en de verwerkersovereenkomst met de provider controleren.

### Techniek

- Hermes draait op dezelfde VPS (Docker), praat met Marc OS via de bestaande MCP-server.
- Model naar keuze (Claude via API is de standaard).
- Claude (claude.ai) blijft ook gekoppeld via MCP voor grotere klussen.

---

## 6. Koppelingen

| Koppeling | Richting | Wat | Wanneer |
|---|---|---|---|
| Agenda (ICS) | lezen | bestaat al; later eventueel schrijven via Google/iCloud | bestaat |
| Apple Health | inkomend | via Health Auto Export of iOS-opdracht | MVP |
| WhatsApp | beide | via Hermes-gateway | MVP |
| Obsidian | export | dagelijkse markdown-export | MVP |
| E-mail | lezen, versturen na akkoord | zie Hermes | na MVP |
| Moneybird | beide | contacten, concept- en terugkerende facturen (Marc verzendt zelf), betaalstatus, boekingen per maand | na MVP |
| Notion | eenmalig | import v1 bestaat al | klaar |

---

## 7. Bouwvolgorde

| Fase | Gesprekken | Inhoud | Resultaat |
|---|---|---|---|
| Fundament | 1 tot 5 (klaar) | klant, websites, afspraken, termijnen, uren, pipeline, aangiftecyclus | volledig klantbeeld en MRR |
| **MVP** | 6 tot 13 (klaar) | cockpit, live op de VPS, dagritme en planning, gewoontes, Apple Health, doelen en leren, second brain, Hermes (app, akkoordwachtrij, WhatsApp, routines) | dagelijks werken en leven vanuit Marc OS |
| Na de MVP | 14 tot 19 | e-mail, dienstencatalogus en urennormen, meedenkpakket en klantvragen, compliance en partners, Moneybird, particulieren en documenten | zakelijk compleet volgens de propositie |
| Later | | marketingrol, agenda schrijven, meer gebieden (vereniging) | |

Het precieze werkplan per gesprek staat in `WERKPLAN.md`. Er zijn geen harde deadlines.

## 8. Nog uit te zoeken

- [ ] Schrijven Virtuagym en Foodvisor naar Apple Health? (bepaalt of één koppeling volstaat)
- [x] WhatsApp: apart nummer (Simpel eSIM) en ingebouwde koppeling (gesprek 13)
- [x] Waar draait de mail van marclonsain.nl? Sinds 18 november bij Hostinger-mail (IMAP), vóór gesprek 14
- [ ] Moneybird: API-token aanmaken, controleren hoe terugkerende facturen als concept kunnen worden aangemaakt (vóór gesprek 18)
- [ ] Welke doelen als eerste? (voorstel staat in sectie 4; in te richten op Doelen)
- [ ] Leveranciersregister ISO 27001 bijwerken: Hostinger, AI-provider, WhatsApp, Moneybird
- [ ] Prijzen in de catalogus bijwerken zodra G15 definitief is (na G10 en G17 van de propositie)
