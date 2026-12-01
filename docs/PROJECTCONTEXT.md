# Marc OS: projectcontext

*Stand van zaken: 1 december 2026, na gesprek 13 (Hermes: WhatsApp en vaste routines) en de herzieningen van gewoontes en braindump. De MVP is compleet.*

## Doel

Eén centraal systeem voor Marc (Marc Lonsain Consultancy) waarin alles samenkomt:

- **Taken en projecten**, zakelijk en privé. Zakelijk is gesplitst in werk voor opdrachtgevers en algemeen bedrijfswerk.
- **Eén dashboard** met alle taken van vandaag, zakelijk en privé door elkaar.
- **Klantdossiers**: per klant taken, projecten, notities en vaste informatie.
- **Braindump**: snel iets vastleggen en later verwerken.
- **Dagelijkse routine**: vaste momenten voor dagstart, dagafsluiting, weekreview en maandreview.
- **AI-assistent** (Claude) die meekijkt, plant en samenvat: ochtendbriefing, dagafsluiting, weekreview, braindump verwerken.

Uitgangspunt: Marc werkt vanaf december 2026 fulltime voor zijn eigen bedrijf. Het systeem moet hem helpen de balans te houden tussen werk, sport, ontspanning en een gezonde leefstijl.

## Gemaakte keuzes

| Onderwerp | Keuze | Waarom |
|---|---|---|
| Aanpak | Eigen applicatie, samen gebouwd met Claude | Volledige controle; Notion schoot tekort (geen echte centralisatie, takenlijsten niet op te vragen via de AI-koppeling zonder Business-abonnement) |
| Architectuur | Eigen datakern + bestaande AI (Claude) via MCP | Alleen bouwen wat uniek is; AI is later te vervangen door bijv. Hermes of een eigen agent |
| AI-opzet | Eén assistent met rollen, geen team van agents | Team van agents lost een probleem op dat er nog niet is; meer onderhoud en beveiligingsrisico |
| Hosting | Eigen VPS bij Hostinger | Controle over de data (klantdossiers, ISO 27001-traject) |
| Stack | Next.js 16 + TypeScript + Postgres (Drizzle) | Sluit aan op Marc's Node-ervaring |
| Geldzaken | Blijven in Moneybird | Geen dubbele administratie |
| Voeding | Vastleggen in Foodvisor; de cijfers (kcal, eiwit, koolhydraten, vet) komen via Apple Health in Marc OS | Niet nabouwen (gesprek 9) |
| Vormgeving | MLC-huisstijl | Nacht/Grafiet/Steen/Parel, Calibri, "een lijn, geen ruis" |
| Contactpersonen | Eigen tabel, meerdere per klant, precies één primair | Oude velden contactpersoon/e-mail/telefoon zijn bij de migratie omgezet naar de primaire contactpersoon en verwijderd |
| Websites | Eigen object per klant | Een klant kan meerdere sites hebben; hosting en beheer per site afgenomen ja/nee |
| Documenten | Bij een klant alleen links (OneDrive, Drive, Moneybird). Losse bestanden kunnen sinds 1 december als bijlage bij een notitie, inbox-item, taak, project of bron | Klantdocumenten blijven in de cloudmap; bijlagen zijn voor wat je onderweg vastlegt |
| Adres | Gestructureerd: straat, postcode, plaats, land | Sluit aan op de Moneybird-contactvelden (gesprek 8) |
| Wachtwoorden | Nooit in het dossier, alleen een verwijzing (`vaultRef`) | Staan in de wachtwoordmanager |
| Bedragen | In centen (integer), altijd exclusief btw | Geen afrondingsfouten; btw regelt Moneybird |
| MRR | Som van lopende vaste afspraken (actief, of opgezegd tot de einddatum), omgerekend naar per maand (kwartaal / 3, jaar / 12). Eenmalig en uurtarief tellen niet mee | Zuivere maatstaf voor vaste maandomzet |
| Verwachte omzet | Per maand wat er gefactureerd wordt: maandafspraken elke maand, kwartaalafspraken in jan/apr/jul/okt, jaarafspraken in de startmaand (anders januari), plus termijnen met een datum | Kasstroombeeld; MRR is het gladde beeld |
| Termijnen voor vaste afspraken | Niet als termijnen aangemaakt; die lopen straks via terugkerende facturen in Moneybird (gesprek 8) | Geen dubbele administratie |
| Eenmalig werk | Website: 2 termijnen van 50% (bij akkoord, bij oplevering) en automatisch een websiteproject. Overig eenmalig: 1 termijn bij oplevering | Volgens ontwerp; overig eenmalig is zelf te splitsen |
| Oplevering | Project op "afgerond" of knop "Opgeleverd" bij de afspraak zet termijnen "bij oplevering" op klaar om te factureren | Eén handeling, geen dubbel werk |
| Opzeggen | Zonder einddatum: einde van de maand na de opzegtermijn. Na de einddatum wordt de afspraak automatisch beëindigd | Opgezegd telt mee in de MRR tot de einddatum |
| Hosting/beheer bij website | Volgt automatisch uit de afspraken als er voor die website een hosting- of beheerafspraak bestaat | Eén bron van waarheid |
| Indexatie | Alleen vastgelegd (percentage), nog niet automatisch toegepast | Zie Later |
| Uren: wat | Alles mag uren krijgen: klantwerk, bedrijf algemeen, privé en leren. Gebied zakelijk/privé plus een vrije "soort werk" (Klantwerk, Administratie, Acquisitie, Leren...) | Doelen als "5 uur leren per week" worden meetbaar (gesprek 12/13) |
| Uren: invoer | Timer (start/stop, ook vanuit een taak of project) of handmatig: duur ("1:30", "1,5", "90m", "2u") of begin- en eindtijd. Er loopt hooguit één timer; een nieuwe stopt de vorige. Duur in hele minuten, niet afgerond | Snel en eerlijk; afronden kan later per afspraak als dat nodig blijkt |
| Uren: koppelingen | Taak → project, klant en gebied; project → klant. Afspraak automatisch: de uurtarief-afspraak van het project, anders de enige lopende uurtarief-afspraak van de klant | Zo min mogelijk invullen |
| Declarabel | Standaard ja als de uren onder een afspraak met uurtarief vallen, anders nee. Per registratie aan te passen | Uren voor vaste afspraken (boekhouding, beheer) zitten al in de prijs |
| Uren factureren | Knop "Klaarzetten voor factuur" maakt van alle open declarabele uren van een uurtarief-afspraak één termijn "klaar om te factureren" en markeert de uren als gefactureerd. Termijn verwijderen zet de uren weer open. Uren zonder uurtarief kun je handmatig als gefactureerd markeren | Factureren blijft via termijnen en straks Moneybird (gesprek 8) |
| Budget maatwerk | Besteed = declarabele uren x tarief, tegenover het budget van de afspraak. Signaal vanaf 80%, "overschreden" vanaf 100% | Volgens ontwerp |
| Leads | Eigen tabel, los van klanten. Een lead is een nieuw bedrijf (bedrijfsnaam, contactgegevens) of een kans bij een bestaande klant. Status nieuw / in gesprek / offerte verstuurd / gewonnen / verloren, met kans, geschatte waarde en volgende stap + datum | De klantenlijst blijft schoon; pas bij akkoord wordt een nieuw bedrijf klant. Bestaande klanten met status lead kregen bij de migratie een lead |
| Kans | Standaard per status (nieuw 20%, in gesprek 40%, offerte verstuurd 60%, gewonnen 100%, verloren 0%). Schuift mee met de status zolang je hem niet zelf aanpast | Gewogen pipeline zonder extra invullen |
| Waarde van een lead | Offerte met akkoord, anders verstuurd, anders concept; zonder lopende offerte de eigen schatting, anders de laatste offerte | Eén getal per lead |
| Offerte | Hoort altijd bij een lead. Nummer `OFF-jaar-volgnummer`, standaard 30 dagen geldig. Regels met dezelfde velden als een afspraak (soort, prijsvorm, bedrag, periode, budget, domein, start) | Akkoord kan zo één op één afspraken maken |
| Waarde offerte | Eenmalig + 12 x maandbedrag + budgetten van uurwerk = waarde eerste jaar. MRR apart getoond | Vergelijkbaar tussen eenmalig en terugkerend werk |
| Offertestatus | Verstuurd zet de lead op "offerte verstuurd". Verstuurd en voorbij "geldig tot" wordt automatisch verlopen. Opnieuw versturen na verlopen geeft weer 30 dagen | Minder handwerk |
| Akkoord (één klik) | Klant van de lead, of een bestaande klant met precies dezelfde naam, of een nieuwe klant (actief, klant sinds vandaag, bron en primaire contactpersoon uit de lead). Websites per domein (bestaande hergebruikt). Elke regel een actieve afspraak met startdatum (standaard vandaag, of de eigen start van de regel) en notitie "Uit offerte ...". Websiteproject en termijnen volgen uit de afspraken (eerste websitetermijn direct klaar om te factureren). Lead gewonnen, andere open offertes van die lead afgewezen, documentlink bij de klant | Volgens ontwerp; geen dubbele klanten of websites |
| Offerte na akkoord | Niet meer te wijzigen of te verwijderen; wijzigingen gaan via de afspraken. Wel te kopiëren als nieuwe offerte | De afspraken zijn de bron van waarheid |
| Effectief uurtarief | Omzet / alle zakelijke uren voor de klant in de periode (maand, kwartaal, jaar, 12 maanden). Omzet = vaste afspraken naar rato van de dagen + termijnen van eenmalig werk (klaar of gefactureerd in de periode) + declarabele uren x tarief; uren-termijnen tellen niet dubbel. De periode begint nooit vóór de eerste geschreven uren | Anders staat er maanden omzet tegenover nul uren |
| Aangiftecyclus: opzet | Per klant een of meer **instellingen** (soort, frequentie, uitstel, vanaf/tot, stukken-termijn, taken ja/nee, actief). Daaruit ontstaat per periode automatisch een **aangifte-item**. Soorten: btw, IB, Vpb, ICP-opgaaf, loonheffingen, overig (eigen naam). IB en Vpb altijd per jaar | Flexibel genoeg voor maand-, kwartaal- en jaaraangiftes en extra aangiftes, zonder dubbel werk |
| Aangifte-items: wanneer | Voor elke periode die begonnen is (de lopende periode staat er dus al, als "periode loopt"), vanaf de startdatum tot de einddatum van de instelling of van de gekoppelde afspraak. Een instelling bij een afspraak in concept doet nog niets. Gebeurt automatisch bij elk overzicht | Je ziet de komende deadline al, en na akkoord op een offerte start de cyclus vanzelf |
| Standaard bij boekhouding | Nieuwe boekhoudafspraak (ook via een offerte) krijgt btw per kwartaal plus IB (eenmanszaak, vof, maatschap of onbekend) of Vpb (bv, nv), vanaf de huidige periode of de latere startdatum. Alleen als de klant nog geen instellingen heeft. Migratie 0006 deed dit eenmalig voor bestaande lopende boekhoudafspraken | Oudere perioden die nog open staan voeg je toe door "vanaf" eerder te zetten |
| Deadlines | Btw/ICP/loonheffingen per maand of kwartaal: laatste dag van de maand erna. Btw per jaar: 31 maart. IB: 30 april; met uitstel 31 augustus; met becon-uitstel 30 april van het jaar daarna. Vpb: 31 mei; met uitstel 31 oktober; becon 30 april van het jaar daarna. Per item met de hand aan te passen; die blijft dan staan | Wettelijke termijnen (Belastingdienst, gecontroleerd november 2026) |
| Stukken | Standaard binnen 10 dagen na de periode (jaar: 59 dagen, eind februari), per instelling aan te passen. "Stukken opgevraagd" zet te doen op wacht op stukken; "stukken binnen" zet hem terug op te doen | Signaal "stukken ontbreken" als de datum voorbij is |
| Statussen | Te doen / wacht op stukken / in behandeling / klaar voor controle / ingediend / afgerond (betaald of ontvangen). Ingediend en afgerond vullen hun datum met vandaag. Uitkomst als bedrag (te betalen of terug) en kenmerk | Volgens ontwerp |
| Taken | Na afloop van de periode één taak per aangifte (deadline = aangiftedeadline, plannen op = stukken-datum als die nog komt). Taak afronden zet de aangifte op ingediend; aangifte ingediend of afgerond rondt de taak af; heropenen werkt beide kanten op. Een verwijderde taak komt niet terug | Aangiftes verschijnen vanzelf in Vandaag en de takenlijst |
| Signalen | Deadline binnen 14 dagen, te laat, stukken ontbreken. Op Vandaag, op de pagina Aangiftes en in get_overview | Volgens ontwerp |
| Instelling wijzigen | Andere soort of frequentie: items waar nog niets aan gedaan is worden opnieuw opgebouwd. Andere start/eind: zulke items buiten het bereik vervallen. Ander uitstel of stukken-termijn: deadlines en stukken-datums van open items schuiven mee. Verwijderen: items waar al aan gewerkt is blijven bewaard. Dezelfde soort twee keer bij één klant kan niet | Geen spookitems, geen verlies van werk |
| Modules aan/uit | Zes modules apart te schakelen op **Instellingen → Modules**: uitgebreid dossier, websites, afspraken en termijnen, uren, pipeline, aangiftes. Opgeslagen in de tabel `settings` (sleutel `modules`). Zonder opgeslagen waarde staan ze **uit** (MVP-stand). Uit = verbergen, niet verwijderen | MVP rustig houden; alles blijft bewaard en is per module terug te zetten |
| Wat "uit" doet | Weg uit navigatie (Mac en telefoon), Vandaag (KPI's en signalen), klantdossier, klantenlijst (tags, plaats, websites) en `get_overview`. MCP-tools van die module worden niet aangeboden en de MCP-instructies noemen welke modules uit staan. Direct adres naar een pagina (ook onderliggende) toont een melding met link naar Instellingen | Claude en straks Hermes werken niet met wat uit staat |
| Automatische processen | Aangiftes uit: geen nieuwe aangifte-items en taken (instellingen worden wel bewaard en bij een nieuwe boekhoudafspraak nog aangemaakt). Afspraken uit: geen websiteproject en termijnen bij een nieuwe afspraak, geen termijnen klaarzetten bij oplevering, geen automatisch beëindigen of termijnen op datum. Weer aan: alles wordt bij het eerstvolgende overzicht aangevuld (bij Aangiftes: items en taken voor alle intussen afgelopen perioden) | Volgens werkplan |
| Klant (basis) | Met het uitgebreide dossier uit: kop met contactpersoon en status, contactpersonen, vaste informatie (met formulier voor naam, status en vaste informatie), projecten, taken, notities. `get_client` geeft dan alleen naam, status, vaste informatie en de verwijzing naar de wachtwoordmanager | Volgens werkplan |
| Thema | Licht, donker of volg systeem; per apparaat in een cookie (`marc-os-thema`), zodat de kleuren direct goed staan. Wisselen via het knopje onder in de zijbalk of op Instellingen | Mac en telefoon kunnen elk hun eigen keuze hebben |
| Donkere modus | Kleuren als rollen (CSS-variabelen): `nacht` = sterkste tekst en lijnen, `vlak` = kaarten, `op-nacht` = tekst op een Nacht-vlak, `zijbalk`/`balk` blijven altijd donker. Donker: achtergrond Nacht, panelen Grafiet, tekst Parel en Steen | Dezelfde klassen werken in beide modi; geen dubbele opmaak |
| Cockpit: indeling | Naar de inspiratievideo (17 november, tweede ronde): kop met live klok, filter en stijlschakelaar; doelbalk; KPI-tegels; drie kolommen: links Hermes en agents (status per rol, vaste routines, akkoord nodig), midden briefing met bol, braindump, Focus (top 3 op prioriteit, achterstallig, deadline) en Verder vandaag, rechts de tijdlijn voor de komende 8 uur op een echte tijdas plus signalen. Onder 1360 px twee kolommen, op de telefoon onder elkaar. Gebruikt de volle breedte en ververst elke 5 minuten | Marc wilde de cockpit uit de video |
| Cockpit: stijl | Per apparaat te kiezen (cookie `marc-os-cockpit`): **Strak** (MLC, lijnen, beeldmerk in een ring) of **Iron Man** (HUD: donker, raster, koele gloed, hoekjes op panelen, technisch lettertype voor cijfers, ademende en draaiende Hermes-bol, scanlijn). Iron Man zet altijd donkere kleuren, ook bij een licht thema. Animaties staan uit als het systeem minder beweging vraagt | Marc wil beide kunnen gebruiken |
| Doelbalk | Het hoofddoel (vinkje "Hoofddoel in de cockpit", hooguit één), anders het eerste lopende doel. Toont stand, doel, procent, status en het streepje "waar je nu zou moeten staan", plus hoe de andere lopende doelen ervoor staan. Zonder doelen: voorlopig doel "taken van vandaag afgerond" | Gesprek 10 |
| Briefing zonder Hermes | Als er vandaag geen briefing is opgeslagen, maakt de cockpit er zelf een uit taken, agenda, vrije tijd en signalen | Het middenpaneel is nooit leeg |
| Cockpit (eerste opzet, gesprek 6) | Vandaag in panelen met één korte accentlijn. KPI-tegels (vandaag, achterstallig, inbox, agenda; met modules aan ook uren, MRR, te factureren, openstaande offertes, aangiftes binnen 14 dagen), per tegel aan/uit op Instellingen (verborgen tegels worden opgeslagen, dus nieuwe tegels verschijnen vanzelf). Signalen in één blok, met voorrang bovenaan. Tijdlijn: hele-dag-items, agenda met "nu"-markering, nog vrij tot het einde van de werkdag, inschatting van de taken voor vandaag | Volgens ontwerp |
| Vandaag, design v3 (1 dec 2026) | Kop met begroeting en samenvatting ("Je hebt 3 van 5 taken af en 2 afspraken vandaag"), zoeken of vastleggen (Enter zoekt in de second brain, Vastleggen zet het in de inbox, ⌘K/Ctrl+K). Briefingstrook van Hermes (Nacht naar indigo) met Lees briefing en Plan goedkeuren (akkoordwachtrij). Vier vaste cijfers: open taken, vrije werktijd, gewoontes vandaag, trainingen deze week; tegels van de zaak (uren, MRR, factureren, offertes, aangiftes) rechts onderaan. Doelenrij (max. 4 lopende doelen, hoofddoel in indigo). Drie kolommen: dagritme van de hele dag (huidig blok in indigo, kleur per soort blok), klanten en projecten met voortgang, inbox met braindump. Geen agenda en focusuren op Vandaag. Eén accent `--diep` (#5a4bd1), status klein in groen (`--ok`) en rood (`--rood`), hoeken 3px | Design v3, afgesproken met Marc |
| Telefoon, design v3 (1 dec 2026) | Drie donkere schermen (`.nachtstand`): **Mijn dag** (`/dag`: briefing van Hermes, drie cijfers, rest van het dagritme, "Vraagt om jou" met voorstellen, achterstallig en signalen; ochtendpush opent hier; in de onderbalk i.p.v. Projecten), **Dagplan** (`/dag/plan`: blokken van vandaag met de plan_task-voorstellen als "Verplaatst"/"Ingepland", per taak "Niet doen", knop "Plan goedkeuren" voert alle plan_task-voorstellen uit) en **Focus** (`/focus`: ring met resterende tijd, standaard tot het einde van het huidige blok, taak met "Taak afronden", daarna de volgende). Tijdens focus houdt `sendPush` meldingen met een soort vast (niet `system`) in `settings.focus`; na afloop (cron `blocks`, elke 5 min) één samenvattende push; bij handmatig stoppen niet (ze stonden al op het scherm) | Design v3; geen migratie |
| Doelen, design v3 (1 dec 2026) | Donkere kopband (kwartaal en maand, stand "x lopend: op schema, achter, risico", Leren en + Nieuw doel), tabs Alles/Zakelijk/Gezondheid/Groei (=leren)/Privé met aantallen (`?gebied=`), doelkaarten in twee kolommen (gebied en periode, status, groot getal met doel, sparkline van handmatige standen binnen de periode (`GoalRow.spark`, vanaf 2 standen), balk met verwacht-streepje, "Nodig"), hoofddoel in indigo. Rij "Mijlpalen deze maand" (`milestonesThisMonth`: datum deze maand, of eerder en nog open = te laat in rood, klaar in groen) | Design v3 |
| Taken: wachten op, sjablonen, gewone taal (1 dec 2026) | **Snelle invoer** (`src/lib/quick-parse.ts`, getest met `npx tsx scripts/tests/quick-parse.test.ts`): datum (vandaag, morgen, vrijdag, 15 dec, 15-12, volgende week, over 2 weken), tijd (om 14:00, om 9u), deadline (voor/uiterlijk + datum), inschatting (30m, 1u), prioriteit (!1, !!, !laag), gebied (#privé), klant of project (@naam, streepje = spatie), wacht op Naam, herhaling (elke week/maandag). Voorbeeld onder het veld; de tekst gaat voor de velden onder Meer. **Wachten op**: `tasks.waiting_for`/`waiting_since` (migratie 0022); een naam zet status waiting, leegmaken zet terug op todo; weergave "Wacht op" op Taken; signaal op Vandaag na 7 dagen. **Sjablonen**: `task_templates` met subtaken (jsonb), pagina `/taken/sjablonen`, {klant}/{maand}/{jaar} worden ingevuld; MCP list_task_templates, use_task_template, save_task_template, delete_task_template (NEVER_AUTO) | Gekozen extra's 1 dec 2026 |
| Dagboek en stemming (1 dec 2026) | `journal_entries` (migratie 0023): één per dag, stemming en energie 1 tot 5, tekst, dankbaar, labels. Pagina `/dagboek` (nav na Gezondheid): invullen voor vandaag of een gekozen dag (`?dag=`), reeks, gemiddelde stemming, 12-wekenraster in tinten van Nacht (top = indigo), verbanden met training, 7 uur slaap en 8.000 stappen (pas vanaf 3 dagen aan beide kanten), labels. Mijn dag toont na 17:00 "Hoe was je dag?". MCP get_journal en write_journal (append voor aanvullen); dagafsluiting vraagt naar de stemming, weekreview noemt hem | Gekozen extra |
| Vaste lasten en documenten (1 dec 2026) | `contracts` en `documents` (migratie 0024, bijlagen met owner_kind contract en document). Pagina `/vaste-lasten` (nav na Geld): totaal per maand en jaar, per soort, afschrijvingen komende maand, "Let op" (opzeggen binnen 60 dagen, garanties, verlopende documenten); tab Documenten en garanties met bestand erbij (garantie standaard 2 jaar vanaf aankoop). Opzegdatum = einde looptijd min opzegtermijn; verlengt per jaar of wordt maandelijks opzegbaar (`contracts-shared.ts`, test `scripts/tests/contracts.test.ts`). Herinneringen gaan mee met de push van 09:00 (30, 14, 7, 1 en 0 dagen voor opzeggen; garantie 30 en 0; verlopen 90, 30 en 7). MCP list_fixed_costs, save_fixed_cost, delete_fixed_cost, list_documents, save_document, delete_document; weekreview noemt wat opgezegd moet worden | Gekozen extra |
| Zoeken overal (1 dec 2026) | `src/lib/global-search.ts`: ilike op titel en hoofdvelden van taken, projecten, klanten, notities/inbox, bronnen, doelen, leren, gewoontes, verlanglijst, vaste lasten, documenten, dagboek (ook labels), sjablonen en de pagina's zelf; gerangschikt op hoe goed de titel past. Zoekvenster `command-palette.tsx` in de app-layout: ⌘K/Ctrl+K overal, zoekknop in de mobiele kop en in de zijbalk, pijltjes en Enter, plus alle resultaten (`/zoeken`), zoeken op betekenis (`/notities/zoeken`) en vastleggen in de inbox. API `/api/search` (sessie). Het veld op Vandaag gaat met Enter naar `/zoeken`. MCP search_all | Gekozen extra |
| Media en lezen (1 dec 2026) | `media_items` (migratie 0025): boek, film, serie, podcast, artikel; status want/busy/done/dropped (bezig zet de startdatum, klaar de einddatum en voortgang op het totaal), voortgang in bladzijden of afleveringen, beoordeling 1 tot 5, aangeraden door, notities. Pagina `/media` (nav na Verlanglijst, filter `?soort=`): tegels voor dit jaar, nu bezig met voortgang, wil ik nog, klaar dit jaar met sterren. Detail `/media/[id]`. Doelbron `books_read`. Zit in het zoekvenster. MCP list_media, save_media (appendNotes), delete_media | Gekozen extra |
| Recepten en boodschappen (1 dec 2026) | Migratie 0026: `grocery_catalog` (producten per winkel als jsonb, uit Checkjebon: AH, Jumbo, Lidl via boodschaapje.nl; cron `groceries` 06:50, knop op de pagina, en vanzelf als de data ouder is dan 36 uur), `shopping_items`, `grocery_choices` (gekozen product per zoekterm en winkel wordt onthouden), `recipes`. Matching in `grocery-match.ts` (test `scripts/tests/grocery.test.ts`): inhoud parsen, prijs per kilo/liter/stuk, heel woord > begin > samenstelling, hoofdwoord achteraan, andere soort product (chocomelk, pastasaus) lager, bij gelijke prijs per eenheid de gewone verpakking. Pagina `/boodschappen` (nav na Media): totaal per winkel, slim gesplitst, ruilvoorstellen (merk getypt en elders 15% of meer goedkoper per eenheid), per regel prijzen en ander product kiezen, los een prijs opzoeken. `/boodschappen/recepten`: recepten met ingrediënten per regel, op de lijst geschaald naar personen (zout, peper, water overgeslagen), kostenindicatie per winkel. Aanbiedingen (Bonus, Lidl-folder) alleen als de winkel ze als prijs toont. MCP get_shopping_list, add_to_shopping_list, update_shopping_item, compare_prices, list_recipes, save_recipe, recipe_to_shopping_list, delete_recipe | Gekozen extra |
| Werkdag | Per dagritme (begin en einde, leeg = geen werkdag). Bepaalt "nog vrij" op de tijdlijn en de band op de tijdas. `WORKDAY` is weg | Gesprek 8 |
| Dagritmes | Sjablonen (`rhythms`) met weekdagen (1 = ma ... 7 = zo; een dag hoort bij hooguit één ritme: wie een dag kiest, haalt hem weg bij een ander), werkdag en blokken (`rhythm_blocks`: naam, soort, gebied, begin, einde, herinnering, minuten vooraf). Startvulling (migratie 0010): Werkdag ma-do 08:45 tot 17:30 (dagstart, diep werk, klantwerk en mail, pauze, diep werk, administratie, klantwerk en mail, dagafsluiting, sport 18:00), Vrijdag tot 16:00 (met weekreview 15:00), Weekend (sport 10:00, geen werkdag). Alles aan te passen op Planning → Dagritme | Ideale week uit de routine-adviezen, in de app in plaats van in de agenda |
| Soorten blok | dagstart, diep werk, klantwerk, administratie, sport, pauze, dagafsluiting, weekreview, leren, privé, overig. Taken plan je in diep werk, klantwerk, administratie, leren, privé, overig, weekreview en sport; dagstart, pauze en dagafsluiting zijn momenten | Dagstart en dagafsluiting krijgen een eigen herinneringstekst |
| Ander ritme per dag | Tabel `rhythm_overrides`: per datum een ander ritme of een vrije dag (geen blokken, geen werkdag). Kiezen in de dagweergave; lijst en terugzetten op Planning → Dagritme; via MCP `set_day_rhythm` | Vakantie, vrije vrijdag, werken op zaterdag |
| Timeblocking | Taak krijgt `plan_block_id` en `plan_time` naast `plan_date`. Blok hoort bij een ritme; staat een taak in een blok dat die dag niet in het ritme zit, dan staat hij bij "zonder blok". Plandatum leeg maakt ook blok en tijd leeg. Terugkerende taken nemen blok en tijd mee | Geen kopie van blokken per dag nodig; ritme wijzigen werkt meteen voor alle dagen |
| Inplannen | Mac: slepen naar een blok (dag) of een dag (week). Telefoon: keuzelijst "Plan in" (blokken van die dag, zonder blok, de volgende dagen; in de week: de zeven dagen). Taakpagina: blok en tijd | Volgens ontwerp: slepen of met een tik |
| Navigatie telefoon | Onderbalk: Vandaag, Planning, Inbox, Taken, Projecten. Klanten staat nu in de kop | Planning is dagelijks werk |
| Gewoontes | `habits`: titel, gebied, frequentie (elke dag / x per week / vaste dagen), optioneel blok, startdatum, gestopt (historie blijft). `habit_checks`: één vinkje per dag met bron (app, mcp, whatsapp, health). Een vinkje van vóór de start schuift de start mee | Gesprek 9 kan met bron `health` automatisch afvinken |
| Reeks en percentage | Reeks: opeenvolgende dagen waarop de gewoonte moest en gedaan is (vaste dagen slaan de andere dagen over); bij x per week: weken op rij met het weekdoel gehaald. Vandaag (deze week) breekt de reeks nog niet. Percentage week en maand: gedaan tegenover verwacht tot en met vandaag, vandaag telt pas mee als hij is afgevinkt; x per week naar rato | Niet ontmoedigend 's ochtends, wel eerlijk |
| Herinneringen | Pushsoort "Dagritme" (aan/uit op Instellingen → Pushmeldingen). Cron elke 5 minuten (`cron.sh blocks` → `/api/notify/blocks`): blokken met herinnering waarvan het moment (begin min minuten vooraf) in de afgelopen 6 minuten viel. Verstuurde blokken per dag in `settings.block_reminders`, dus nooit dubbel. Tekst: dagstart (taken, eerste taak, gewoontes), dagafsluiting (open taken en gewoontes), weekreview, anders de taken in het blok. Log alleen als er iets verstuurd is | Volgens werkplan (aansluitpunt gesprek 7) |
| Gewoontes: wanneer (25 nov) | Formulier in drie vragen: naam (met voorbeelden), op welke dagen (Elke dag, Werkdagen, Weekend, Eigen dagen met dagknoppen, of x keer per week) en optioneel wanneer op de dag (Maakt niet uit, Ochtend, Middag, Avond of Vast tijdstip met optionele herinnering). Gebied, dagritmeblok en Apple Health onder "Meer opties". Een zin eronder vat het samen ("werkdagen om 17:15 (herinnering)"). `habits.time` (HH:mm), `habits.moment` (ochtend/middag/avond), `habits.remind`; een tijdstip bepaalt het dagdeel (tot 12:00 ochtend, tot 18:00 middag, daarna avond), zonder tijd en dagdeel telt het blok. Vandaag gegroepeerd per dagdeel, op tijd gesorteerd. Herinnering via dezelfde cron als dagritme (`/api/notify/blocks`, pushsoort Dagritme), per dag één keer (`settings.habit_reminders`), alleen als de gewoonte vandaag moet en nog niet is afgevinkt | Best practices (Streaks, Habitify, Things): dagdelen, snelkeuze voor dagen, tijd optioneel |
| Braindump (1 december) | Eén regel en enter blijft de snelste weg. Met "+ Notitie en bijlage" komen er een tekstvak (markdown, [[links]], Cmd/Ctrl+Enter) en bestanden bij. Op de Inbox staat dat meteen open. Een inbox-item is uit te werken (titel, tekst, bestanden erbij) voordat je het verwerkt. Alleen een bestand mag ook: de bestandsnaam wordt de titel | Wens Marc: meer dan alleen een titel |
| Bijlagen (1 december) | Tabel `attachments` (eigenaar: note/task/project/source + id, naam, type, grootte, inhoud als `bytea`). In de database, niet op schijf: zo gaan ze vanzelf mee in de versleutelde back-up, het terugzetten en het ophalen door de Mac, zonder extra volume of script. Max. 20 MB per bestand, 48 MB per keer (`serverActions.bodySizeLimit` en `proxyClientMaxBodySize` 50 MB). Foto's boven 1,5 MB of 2400 px verkleint de browser eerst tot JPEG (een foto van 8 MB wordt ongeveer 2 MB). Kiezen, slepen of plakken (schermafbeelding); op de telefoon ook de camera. Inbox naar taak of bron: de bijlagen gaan mee; naar notitie: blijven staan. Weg met de eigenaar; wezen ruimt de nachtelijke second-brain-taak op | Eén plek, eenvoudig en veilig; elke back-up wordt wel groter met de bijlagen |
| Bijlagen tonen | `/api/files/<id>`, alleen met de app-sessie. Foto's, pdf, tekst, audio en video in de browser, de rest als download. Altijd `nosniff` en een sandbox; html, svg, xml en javascript worden altijd als download aangeboden, zodat een bestand nooit als pagina met scripts draait. Hermes en Claude zien via de MCP alleen naam, type en grootte (`get_note`, `get_project`, `get_source`) | Bestanden van buiten zijn niet te vertrouwen |
| Agenda-links | In de app op Instellingen → Agenda (tabel `calendar_feeds`): naam en link (https of webcal), direct getest (aantal afspraken komende 14 dagen), per agenda aan/uit, testen, hernoemen, link vervangen, verwijderen. Daarna alleen het begin van de link zichtbaar; de MCP geeft nooit links. Status (laatst geladen, fout) wordt bijgehouden. `CALENDAR_ICS_URLS` in `.env` blijft werken en staat er als "uit .env" bij | Wens Marc: agenda-links in de app toevoegen in plaats van via .env |
| Apple Health: route | De iPhone-app **Health Auto Export** (Premium) stuurt JSON naar `POST /api/health/import`. Apple Health heeft geen server-API; een iOS-opdracht kan hetzelfde formaat sturen. Geen account of tussenpartij: rechtstreeks telefoon → VPS | Volgens ontwerp; geen nieuwe verwerker voor het leveranciersregister |
| Apple Health: sleutel | Eigen sleutel (`settings.health_token`), los van de MCP-token, als `Authorization: Bearer ...` (of `X-Health-Token`). Te zien, kopiëren en vernieuwen op Instellingen → Apple Health. Kan alleen gegevens aanleveren, niets lezen | Minste rechten (ISO 27001); de MCP-token geeft toegang tot alles |
| Apple Health: opslag | `health_samples` (meting, datum, tijdstip, waarde in vaste eenheid; uniek per meting en tijdstip), `health_sleep` (per nacht), `health_workouts` (uniek op het id uit Health Auto Export, anders naam + start), `health_imports` (logboek, laatste 200). Opnieuw sturen overschrijft, niets telt dubbel. Komt een waarde per hele dag binnen, dan vervallen eerdere uurwaarden van die dag | Veilig om een periode (bijv. de laatste 7 dagen) steeds opnieuw te sturen |
| Apple Health: metingen | Stappen, actieve energie, rustenergie, beweegminuten, afstand lopen, rusthartslag, gewicht, vetpercentage, gegeten kcal, eiwit, koolhydraten, vet, vezels, water; slaap (totaal, diep, REM, kern, wakker, in bed). kJ → kcal, lb → kg, mi → km. Onbekende metingen worden genegeerd en in het logboek genoemd | Wat Marc dagelijks wil zien; uit te breiden in `HAE_NAMES` (`src/lib/health-shared.ts`) |
| Datum en slaap | Datum = de dag op de klok van de telefoon. Slaap telt voor de dag waarop je wakker wordt (wie na 18:00 stopt met slapen, telt voor de dag erna) | Zoals de Gezondheid-app |
| Trainingen | Uit Apple Health of met de hand (pagina Gezondheid, MCP `log_workout`). Soort geraden uit de naam (kracht, cardio, hardlopen, fietsen, wandelen, zwemmen, yoga, sport, overig), per training aan te passen. Engelse namen uit Apple Health krijgen een Nederlandse naam | Voor trainingen die niet in Apple Health komen (bijv. Virtuagym) |
| Sportsessie | Training van minstens 10 minuten, behalve wandelen. Wandelingen tellen mee in stappen en beweegminuten | "Drie trainingen deze week, doel is vier" moet over echte trainingen gaan |
| Gezondheidsdoelen | `settings.health_goals`: sportsessies per week (standaard 4), stappen per dag (8.000), beweegminuten (30), uren slaap (7,5), optioneel kcal, eiwit en streefgewicht. Op de pagina Gezondheid en via `set_health_goals` | Gesprek 10 kan ze als meetwijze voor doelen gebruiken |
| Weekgemiddelden | Stappen, beweging en voeding: alleen afgelopen dagen (vandaag telt pas mee als de dag voorbij is). Slaap: alle nachten van de week. Gewicht: laatste weging tot en met de week, met verschil tegenover de week ervoor | Niet ontmoedigend 's ochtends |
| Gewoontes automatisch | `habits.health_rule` (jsonb): training (aantal, optioneel soort en minimale duur; zonder soort elke sportsessie), stappen, beweegminuten, actieve energie of slaap (uren). Na elke zending, handmatige training of wijziging van de regel worden de laatste 28 dagen (vanaf de startdatum) bekeken: gehaald → vinkje met bron `health`; niet meer gehaald → alleen een vinkje met bron `health` verdwijnt. Met de hand afvinken blijft altijd staan. Regel weghalen laat eerdere automatische vinkjes staan | Aansluitpunt uit gesprek 8 |
| Gezondheid in de cockpit | Tegels "Sport deze week" (sessies tegenover doel) en "Stappen vandaag" (met gisteren), signaal "Geen gegevens uit Apple Health" na 36 uur zonder zending, en een regel in de automatische briefing (sessies, slaap vannacht). Niet in de zakelijke weergave | Volgens ontwerp |
| Gezondheid: module | Altijd aan (zoals Planning), in de navigatie onder Planning; op de telefoon in de kop | MVP |
| Doelen: opzet | Eigen object (`goals`): titel, gebied (zakelijk, privé, gezondheid, leren), periode (jaar, kwartaal, maand of eigen begin en einde), optioneel bovenliggend doel, meetwijze, doelwaarde, eventueel startwaarde, verloop en toelichting. In de app in te richten op **Doelen**; voorbeelden uit de propositie met één klik (€ 5.500 omzet per maand, effectief € 82 per uur, 1.100 declarabele uren, groeiende MRR, 4x per week sporten, 3 uur per week leren) | Flexibel, zoals ontworpen |
| Doelen: meetwijzen | **Automatisch uit de app**: MRR (stand), omzet (zoals bij het effectief uurtarief: vaste afspraken naar rato, eenmalig werk, declarabele uren), declarabele uren, effectief uurtarief, offertes gewonnen, actieve klanten, taken afgerond, uren leren (alle of één onderwerp). **Uit gezondheid**: sportsessies, stappen per dag, beweegminuten per dag, slaap per nacht, gewicht. **Gewoonte**: gedaan tegenover wat moest over de hele periode, doel in % (standaard 80). **Handmatig getal**: metingen met datum (één per dag), bijv. LinkedIn-volgers. **Mijlpalen**: losse stappen of een project (klaar als het project is afgerond). **Subdoelen**: gemiddelde voortgang van de subdoelen | Volgens ontwerp |
| Doelen: soorten bron | Stand (MRR, klanten, gewicht, handmatig): van startwaarde naar doel. Optellen (omzet, uren, sessies, taken, offertes, uren leren): totaal in de periode, of met "per dag/week/maand" als gemiddelde. Gemiddelde (stappen, beweging, slaap, uurtarief, gewoonte): gemiddelde tegenover doel. "Lager is beter" kan bij optellen, gemiddelde en handmatig; bij een stand volgt de richting uit start en doel | Eén rekenmodel voor alle doelen |
| On track | Verwacht = waar je nu zou moeten staan: deel van de periode dat voorbij is (vandaag nog niet), volgens het verloop (gelijkmatig, rustige start = f^1,6, snelle start). Mijlpalen met allemaal een datum: wat er nu af had moeten zijn. Per week/maand: totaal tegenover doel x verstreken weken/maanden. Status uit werkelijk/verwacht: voor op schema vanaf 110%, op schema vanaf 95%, achter vanaf 80%, daaronder risico. Verder: nog niet begonnen, gehaald, niet gehaald (na de periode), module uit, nog geen meting. Per doel een uitleg (summary) en wat er nog nodig is (needed) | Eerlijk en uitlegbaar, ook voor Hermes |
| Doelen en modules | Bronnen die op een uitgeschakelde module leunen (MRR en omzet: Afspraken; declarabele uren: Uren; uurtarief: Uren en Afspraken; offertes: Pipeline) krijgen de status "module uit" en tellen niet mee in de tellingen. De startwaarde van MRR wordt pas vastgelegd als de module aan staat (of vul hem zelf in) | Werkplan: meetwijzen van uitgeschakelde modules pas actief als de module aan staat |
| Startwaarde | Bij een stand wordt bij het aanmaken de huidige stand de start (behalve als de module uit staat). Gewicht zonder startwaarde: laatste weging op of vóór de start. Handmatig: eerste meting | "Van X naar Y" klopt zonder extra invullen |
| Doelen in de cockpit | Doelbalk (zie boven), KPI-tegel "Doelen op schema" (x van y, met aantal achter of risico), signaal "Doel" per doel met risico (meer dan 3: één samenvattend signaal; in de filters Zakelijk/Privé alleen de passende), en een regel in de automatische briefing | Volgens ontwerp |
| Gebied van een doel | Standaard: van het bovenliggende doel, anders gezondheid bij gezondheidsbronnen, leren bij uren leren, privé bij een gewoonte, anders zakelijk | Minder invullen |
| Leren: opzet | Leeronderwerp (`learning_topics`): titel, soort (cursus, boek, vaardigheid, certificering, overig), gebied, status (idee, bezig, gepauzeerd, afgerond), doel, link, voortgang (met een eenheid zoals hoofdstukken "4 van 12", anders procenten), uren-doel, gestart (vanzelf bij bezig), streefdatum, afgerond op (vanzelf), aantekeningen in markdown met [[links]]. Pagina **Leren** met tijd deze week en maand, bezig, ideeën, afgerond | Volgens ontwerp |
| Leren: tijd | Eigen sessies per onderwerp (`learning_sessions`: datum, minuten, notitie, bron app/mcp/whatsapp), los van de module Uren, zodat het werkt terwijl Uren uit staat. Invoer zoals bij uren ("45", "1:30", "1u"). Eerste tijd bij een idee zet het onderwerp op bezig | Doel "3 uur per week leren" meetbaar zonder module Uren |
| Leren: leerplan, bronnen, notities | Leerplan = gewone taken met `learning_id` (plannen in een leren-blok, terugkerend blijft gekoppeld). Bronnen met `learning_id` (op de pagina een link plakken). Notities via [[leren:Titel]] (knop "+ Notitie" vult de link al in) en backlinks op het onderwerp. Leeronderwerpen zijn linkdoel, knoop in de grafiek (driehoek) en map Leren/ in de Obsidian-export | Second brain blijft één geheel |
| Plekken voor later | `GoalBar` is gevuld (gesprek 10). `AgentsPanel` is gevuld (gesprek 12: status, akkoordwachtrij, laatste activiteit; gesprek 13: echte routinestatus en WhatsApp). `BriefingPanel` toont het laatste stuk van de dag-review (ochtendbriefing, 's avonds de dagafsluiting) | Cockpit hoeft later niet om te bouwen |
| Hermes: wat | **Hermes Agent** van Nous Research (open source, MIT), Docker-image `nousresearch/hermes-agent:stable`, als dienst `hermes` in dezelfde Docker Compose als de app. Model: Claude via de Anthropic API (`HERMES_MODEL`, standaard `claude-sonnet-5-5`) | Volgens ontwerp: één agent met rollen, op de eigen VPS |
| Hermes: netwerk | Geen poorten naar buiten. De app praat met Hermes via `http://hermes:8642` (OpenAI-compatibele API met `HERMES_API_KEY`), Hermes met Marc OS via `http://app:3000/api/mcp` | Niets extra's open op internet |
| Hermes: aan/uit | Docker Compose-profiel `hermes` (`COMPOSE_PROFILES=hermes` in `.env`, gezet door `scripts/hermes-setup.sh`). Zonder profiel draait alles zoals voorheen | Installatie is een losse, bewuste stap |
| Hermes: sleutels | Hermes krijgt alleen `ANTHROPIC_API_KEY`, zijn API-sleutel en zijn eigen MCP-sleutel (`HERMES_MCP_TOKEN`), geen `env_file`: niet de database, sessie- of back-upsleutels | Minste rechten (ISO 27001) |
| Hermes: tools | Alleen Marc OS (MCP-server `marcos`), zijn geheugen en een takenlijstje (`platform_toolsets` in `hermes/config.yaml.template`). Geen terminal, bestanden of browser. `hermes-setup.sh` waarschuwt als de terminal toch aan staat | Klein aanvalsoppervlak |
| Hermes: config | `hermes/config.yaml.template` en `hermes/SOUL.md` (persoonlijkheid, regels, toon: Nederlands, kort, geen gedachtestreepjes) in de repo; `scripts/hermes-config.sh` schrijft ze naar `hermes-data/` (UID 10000, chmod 700). `update.sh` doet dat bij elke update en haalt de nieuwste `stable` op. De vorige config blijft als `config.yaml.vorige` | Instellingen in git, niet met de hand op de server |
| Akkoordwachtrij: hoe | De MCP-server kent twee rollen op sleutel: `MCP_TOKEN` = Marc (Claude, cron, Mac; alles direct) en `HERMES_MCP_TOKEN` = Hermes. Met de Hermes-sleutel gaat lezen direct, en wordt elke schrijfactie **op de server** omgezet in een voorstel (tool + argumenten + titel + reden). Na akkoord voert Marc OS dezelfde tool uit met de opgeslagen argumenten (gecontroleerd met hetzelfde schema). Een voorstel kan maar één keer worden uitgevoerd | Hermes kan er niet omheen, ook niet bij een fout of een geslaagde prompt-injectie |
| Akkoord geven | In de chat onder het antwoord, op Hermes → Akkoord (ook "Alles akkoord"), en in de cockpit (paneel Hermes · agents). Afwijzen met een reden (Hermes ziet die via `list_proposals`). Aanpassen: velden als JSON bewerken voor akkoord (wordt gecontroleerd; label "aangepast"). Hermes kan een eigen voorstel intrekken (`withdraw_proposal`) | Met één tik; in WhatsApp met "ja"/"nee" (gesprek 13, zie WhatsApp: akkoord) |
| Zonder akkoord | Per schrijfactie in te stellen op Instellingen → Hermes. Standaard aan: braindump vastleggen (`capture`), gewoonte afvinken, training, leertijd en doelstand vastleggen, bron bewaren, review opslaan en pushmelding. Verwijderen, offertes (status, akkoord), uren factureren en klant aanmaken/wijzigen gaan altijd via akkoord (`NEVER_AUTO`) | Volgens ontwerp: vastleggen en afvinken mag, alles met gevolgen na akkoord |
| Logboek | Tabel `agent_log`: wie (hermes, claude, marc), wat (gelezen, direct, voorstel, akkoord, afgewezen, ingetrokken, uitgevoerd, mislukt, chat), tool, samenvatting, voorstel. Schrijfacties van Claude via MCP komen er ook in. Pagina Hermes → Logboek (filter op wie, leesacties optioneel). Ruim een jaar bewaard | ISO 27001: wie deed wat en wanneer |
| Chat in de app | Pagina **Hermes** (Chat, Akkoord, Logboek) en een ronde Hermes-knop rechtsonder op elke pagina (op de telefoon boven de onderbalk) die de chat als paneel opent, met het aantal open voorstellen. De app stuurt elk bericht naar Hermes' `/v1/responses` met `conversation = marc-os-<gesprek-id>`: de geschiedenis voor het model houdt Hermes zelf bij; Marc OS bewaart de berichten voor de weergave (`chat_threads`, `chat_messages`) met de gebruikte tools en de voorstellen van dat antwoord | Overal bereikbaar, op Mac en telefoon |
| Chat: stroom | `/api/hermes/chat` (alleen met sessie) geeft per regel JSON (thread, tool, delta, done, error). Next comprimeert niet meer (`compress: false`), Caddy comprimeert alles behalve `/api/hermes/*`, zodat tekst direct verschijnt | Antwoorden komen woord voor woord binnen |
| Meldingen bij voorstellen | Pushmelding (soort "Van Claude en Hermes") als er een voorstel binnenkomt terwijl Marc niet in de app-chat zit, hooguit één per 10 minuten, met link naar Hermes → Akkoord. Tijdens een routine niet: die stuurt één bericht met alle voorstellen | Niet storen tijdens een gesprek, wel als Hermes iets klaarzet |
| Routines: wie plant | Marc OS, niet de cron van Hermes. De cron op de VPS roept elke 5 minuten (minuut 1, 6, 11 ...) `/api/notify/routines` aan; Marc OS kijkt welke routine aan de beurt is, start hem op de achtergrond en houdt per run de status bij (tabel `agent_routine_runs`: bezig, klaar, mislukt, met tools, voorstellen en aflevering). Per routine en periode hooguit één geplande run (unieke index). Runs die na 20 minuten nog "bezig" staan, gelden als mislukt | Eén plek voor planning en status (cockpit, ISO 27001), zelfde aanpak als de andere vaste taken |
| Routines: welke | Ochtendbriefing (werkdagen 07:30), dagafsluiting (werkdagen 17:30), weekreview (vrijdag 15:00), maandafsluiting (1e werkdag van de maand 09:00, over de vorige maand), aangiftecheck (maandag 08:45, alleen met de module Aangiftes aan). Per routine aan/uit, tijd, dag (weekelijks), WhatsApp en pushmelding op **Hermes → Routines** (`settings.routines`), plus "Nu draaien". Standaard alles aan | Volgens ontwerp; de prompts staan in `src/lib/routines.ts` en passen zich aan de modules aan (uren, pipeline, afspraken, aangiftes alleen als ze aan staan) |
| Routines: werkdagen | Werkdag = een dag met werktijd in het dagritme. Een vrije dag (Planning → Dagritme, ander ritme per dag) of het weekend: geen briefing en dagafsluiting. De eerste werkdag van de maand volgt ook het dagritme. Was de VPS even weg, dan loopt een routine tot 3 uur na het tijdstip alsnog | Vakantie regelen op één plek |
| Routines: uitvoeren | Marc OS stuurt de opdracht naar Hermes (`/v1/responses`, eigen gesprek per routine en periode, max. 12 minuten). Hermes haalt gegevens op met de MCP-tools; wijzigingen (dagindeling met `plan_task`, taken naar de volgende werkdag) worden voorstellen (hooguit 5). Hermes gebruikt `save_review` en `send_push` dan niet: Marc OS slaat het antwoord zelf op en levert het af | Voorspelbaar: opslaan en afleveren gebeurt altijd, ook als het model iets vergeet |
| Routines: opslaan | Als review onder een eigen kopje (`## Ochtendbriefing`, `## Dagafsluiting`, ...): dag-review (briefing en dagafsluiting samen), week-review (weekreview, aangiftecheck), maand-review (maandafsluiting, met de 1e van de vorige maand als periode). Nog een keer draaien vervangt alleen dat stuk. Reviews tonen markdown | Briefing en dagafsluiting op één plek, niets dubbel |
| Routines: afleveren | WhatsApp: kop met naam en datum, de tekst en daaronder de voorstellen met nummer en hoe je antwoordt. Push (nieuwe soort "Routines van Hermes"): eerste regel, link naar Akkoord als er voorstellen zijn. Mislukt: systeemmelding, en bij de briefing alsnog het gewone ochtendoverzicht. Het ochtendoverzicht van 07:30 vervalt op werkdagen zolang de briefing aan staat en Hermes geïnstalleerd is | Altijd een ochtendbericht, nooit twee |
| WhatsApp: koppeling | Ingebouwde koppeling van Hermes (Baileys, WhatsApp Web-sessie) in **bot-modus** op een **apart nummer** (prepaid). De officiële Business API valt af: buiten 24 uur na Marc's laatste bericht staat Meta alleen goedgekeurde sjablonen toe, dus briefings zouden niet aankomen. Alleen Marc's eigen nummer in de allowlist (`WHATSAPP_NUMBER`), onbekende afzenders genegeerd, geen groepen. Sessie in `hermes-data/whatsapp/session`, de koppeling (bridge) in `hermes-data/scripts/whatsapp-bridge` | Volgens ontwerp (sectie 8): snel, geen Meta-account; apart nummer vanwege het blokkeerrisico |
| WhatsApp: tools | Zelfde als de app-chat: alleen Marc OS (MCP), geheugen en takenlijstje (`platform_toolsets.whatsapp`). Geen tussenberichten over tools, geen kopregel. SOUL.md heeft een WhatsApp-deel: kort, braindump met `capture` per punt, links met `add_source`, vastleggen met source whatsapp, voorstelnummers noemen | Klein aanvalsoppervlak |
| WhatsApp: akkoord | Voorstellen hebben een volgnummer (`agent_proposals.nr`). "ja", "ja 12", "ja 12 14", "ja alles", "nee 12", "nee 12: reden", "nee: reden" (ook akkoord, ok, oké, afwijzen) vangt de Hermes-plugin `marcos-akkoord` af (hook `post_gateway_admission`: na de toegangscontrole, vóór het model) en stuurt het naar `/api/whatsapp/akkoord` met een eigen sleutel (`WHATSAPP_APPROVE_TOKEN`). Marc OS voert uit (besloten via whatsapp, in het logboek) en het antwoord gaat terug naar WhatsApp. "ja" bij meer dan één open voorstel: Marc OS vraagt welke. "ja" zonder open voorstel, "ja graag ..." of "pas aan 12: ..." gaat gewoon naar Hermes (die trekt in en doet een nieuw voorstel) | Werkplan: niet Hermes zelf laten goedkeuren. Het model heeft geen terminal of netwerk-tools om de sleutel te gebruiken; de route is van buiten geblokkeerd in Caddy |
| WhatsApp: uitgaand | Marc OS stuurt berichten via de webhook van Hermes (route `marcos-bericht`, poort 8644, alleen intern): `deliver_only` (het model doet niets), ondertekend met HMAC (`HERMES_WEBHOOK_SECRET`, met tijdstempel), naar de home-chat (`WHATSAPP_HOME_CHANNEL`). `mirror_to_session`: Hermes weet wat er gestuurd is als Marc erop antwoordt | Geen eigen WhatsApp-code in Marc OS |
| WhatsApp: spraak | Spraakberichten zet een eigen container `stt` om op de VPS (faster-whisper, model small, Nederlands, 2 GB geheugen, alleen intern op `http://stt:8000`, OpenAI-compatibele API met eigen sleutel `STT_API_KEY`). Hermes gebruikt hem als STT-provider `openai` met die base_url. Het model wordt bij de eerste start opgehaald (Hugging Face) en bewaard in het volume `stt-models`. Marc ziet wat er verstaan is (echo). Waarom een eigen container: de Hermes-image levert faster-whisper niet mee en `hermes pm install --extra stt-whisper` werkt daar niet (pnpm ontbreekt in de image) | Geen nieuwe leverancier; braindump onderweg |
| WhatsApp: installeren | `scripts/whatsapp-setup.sh`: eigen nummer vragen, sleutels (door `ensure-env.sh`), koppelen met QR-code (`hermes whatsapp`, terwijl de WhatsApp-koppeling van de gateway even uit staat), aanzetten (`HERMES_WHATSAPP=true`, `hermes-config.sh` voegt `hermes/whatsapp.yaml.template` toe), controle via `/health/detailed` en een testbericht (`/api/notify/whatsapp`) | Eén script, mag vaker (opnieuw koppelen) |
| Lokaal testen | `npm run hermes-mock` (naast `npm run local`) start een nep-Hermes die via de Hermes-sleutel met Marc OS praat: "taak: ..." wordt een voorstel, "inbox: ..." gaat direct, "voorstellen" toont de wachtrij. In `.env.local`: `HERMES_URL=http://127.0.0.1:8642`, `HERMES_API_KEY=mock` (`HERMES_MCP_TOKEN` zet `npm run local` zelf) | Testen zonder Anthropic-sleutel |
| Second brain: bron | Marc OS is de bron; Obsidian krijgt een export (alleen lezen) | Volgens ontwerp: geen synchronisatieproblemen, notities blijven gekoppeld aan klanten en projecten |
| [[Links]] | Obsidian-stijl in markdown: `[[Naam]]`, `[[Naam\|tekst]]`, `[[Naam#Kopje]]`. Zonder voorvoegsel zoekt hij in de volgorde notitie, klant, project, bron, leeronderwerp; bij dubbele namen `[[klant:Vobis]]`, `[[project:...]]`, `[[bron:...]]`, `[[notitie:...]]`, `[[leren:...]]` (gesprek 10). Links in code tellen niet. Inbox-items zijn geen linkdoel | Bekend uit Obsidian; voorvoegsel alleen als het nodig is (de editor zet het er zelf voor) |
| Links opslaan | Tabel `links` met het doel als tekst (naam in kleine letters), opgezocht bij het lezen. Bij opslaan van een notitie of bron worden de links opnieuw opgebouwd; bestaande notities eenmalig bij het eerste gebruik (`settings.links_version`) | Een link naar iets dat nog niet bestaat werkt vanzelf zodra het er is; hernoemen van het doel breekt de link wel (zoals bij een titel in Obsidian) |
| Link naar iets dat niet bestaat | Grijs en gestippeld; aantikken opent "Nieuwe notitie" met die titel (formulier, maakt niets aan zonder opslaan) | Zoals Obsidian, zonder spooknotities door prefetch |
| Backlinks | Op notitie, bron, klant en project ("Links naar hier" / "Genoemd in"), met de regel waarin de link staat. Plus "Genoemd zonder link": notities en bronnen die de naam noemen (namen binnen een andere link tellen niet) | Volgens ontwerp |
| Notitie weergeven | Standaard leesweergave (eigen veilige markdown-weergave: kopjes, lijsten met vinkjes, tabellen, citaten, code, links), knop Bewerken. Lege notitie opent direct in bewerken. Editor vult `[[` aan met notities, klanten, projecten en bronnen; Cmd/Ctrl+Enter slaat op | Lezen en klikken door links is het doel; geen extra pakketten |
| Grafiek | Eigen krachtenmodel in SVG (geen d3). Knopen: notitie (dicht rondje), bron (open rondje), klant (vierkant), project (ruit), bestaat nog niet (stippelrondje). Lijnen: doorgetrokken = [[link]], gestippeld = koppeling in de app (notitie/bron bij klant of project, project bij klant). Klanten en projecten zonder verbinding blijven weg; losse notities niet. Filters, zoeken, slepen, pannen, zoomen en knijpen; past zich in beeld. Lokale grafiek (2 stappen) op elke notitie | Zelfde gevoel als Obsidian, werkt op Mac en telefoon |
| Bronnen | Eigen object (`sources`): titel, link, soort (artikel/video/podcast/boek/cursus/idee/link, geraden uit de link), status (nog bekijken/gelezen/verwerkt), maker of site, samenvatting, eigen aantekeningen met [[links]], gebied, klant, project, hoe binnengekomen (app/inbox/mcp/whatsapp). Met alleen een link haalt de app titel, beschrijving en site op (5 seconden, faalt stil). Inbox-item → "Bewaar als bron" | Volgens ontwerp; Hermes vult straks de samenvatting (add_source/update_source) |
| Zoeken | Altijd op trefwoord: Nederlandse full-text search op titel, klant, project en tekst, woorden met OF (meer treffers = hoger), plus deelwoorden als vangnet. Als het kan ook op betekenis (pgvector), samengevoegd met reciprocal rank fusion. De zoekpagina en `search_knowledge` zeggen welke manier is gebruikt en waarom niet | Werkt altijd, wordt beter zodra embeddings er zijn |
| Semantisch zoeken: opslag | Tabel `embeddings` (soort, id, stuk, model, hash, tekst, vector) wordt door de app zelf aangemaakt met `create extension vector`, buiten de migraties om. Kan dat niet, dan valt zoeken netjes terug op trefwoord (opnieuw proberen na 10 minuten). Vector zonder vaste lengte, per model opgeslagen: van model wisselen kan zonder migratie. Geen index (exact zoeken), prima tot vele duizenden stukken | Lokaal met PGlite (pgvector-extensie geladen door `npm run local`) en op de VPS met de image `pgvector/pgvector:pg17` |
| Semantisch zoeken: embeddings | `.env`: `EMBEDDING_PROVIDER=voyage` (aanbevolen, meertalig; standaardmodel `voyage-4`) of `openai` (`text-embedding-3-small`), met `EMBEDDING_API_KEY`, optioneel `EMBEDDING_MODEL`. Zonder sleutel: alleen trefwoord. Notities en bronnen in stukken van ca. 1.800 tekens met titel, soort, klant, project en datum erbij. Na opslaan op de achtergrond bijgewerkt (ongewijzigde tekst kost geen aanroep), bij elke zoekvraag max. 25 achterstallige items, en elke nacht alles. `local-test` is alleen voor tests | ISO 27001: de provider ziet de tekst van notities en bronnen; opnemen in het leveranciersregister vóór aanzetten |
| Obsidian-export | Map met Notities/, Bronnen/, Klanten/, Projecten/, Leren/, Reviews/ en een indexbestand "Marc OS.md". Eigenschappen (YAML) per bestand, links omgezet naar het pad (`[[Klanten/Vobis\|Vobis]]`) zodat ze ook bij dubbele namen kloppen. Klanten met vaste informatie, contactpersonen (alleen naam en rol), projecten, notities en bronnen; projecten met open taken. Inbox-items gaan niet mee. Alleen de eigen mappen worden beheerd (oude bestanden weg, ongewijzigde niet opnieuw geschreven); `.obsidian` en eigen mappen blijven staan | Bladeren in Obsidian, nooit vastzitten; geen e-mail of telefoon van contactpersonen in een losse map |
| Export: wanneer en waar | VPS: elke nacht 03:45 links en index bijwerken en de export naar `/opt/marc-os/obsidian` (`scripts/cron.sh second-brain`, log in `logs/cron.log`). Zip downloaden op Instellingen → Second brain. Mac: `scripts/mac-install.sh` vraagt naar een Obsidian-map; de dagelijkse Mac-taak haalt dan ook de zip op (via `scripts/obsidian-mac.sh`, met de MCP-token in `~/.marc-os-token`). Lokaal nu al: `npm run obsidian -- "~/Obsidian/Marc OS"` naast `npm run local` | Dagelijks, op de VPS en eventueel de Mac (volgens ontwerp) |
| Pushmeldingen | Web Push met een eigen service worker (`public/sw.js`, alleen meldingen, geen offline-cache). Per apparaat aanzetten op Instellingen → Pushmeldingen, met testmelding en lijst van apparaten. Op de iPhone alleen vanuit de app op het beginscherm (iOS 16.4+) | Geen extra dienst nodig; werkt op iPhone, Mac en andere browsers |
| VAPID-sleutels | Maakt de app zelf aan bij het eerste gebruik en bewaart ze in `settings` (`vapid`). Kan ook via `VAPID_PUBLIC_KEY`/`VAPID_PRIVATE_KEY` in `.env`. Andere sleutels = elk apparaat opnieuw aanmelden (gebeurt vanzelf bij openen van Instellingen) | Geen extra installatiestap |
| Soorten meldingen | Ochtendoverzicht (werkdagen 07:30: taken voor vandaag, achterstallig, eerste afspraak, eerste taak), deadlines (09:00: taak met deadline vandaag of te laat; meer dan 3 = één samenvatting), van Claude/Hermes (`send_push`), systeem (back-up of export mislukt, back-up niet opgehaald). Elke soort aan/uit (`settings.push_prefs`, standaard aan). Verlopen apparaten (404/410) worden opgeruimd | Keuze Marc (gesprek 7); plus Dagritme (gesprek 8), zie Herinneringen, en Routines van Hermes (gesprek 13). Het ochtendoverzicht vervalt op werkdagen als de ochtendbriefing van Hermes loopt |
| Vaste taken op de VPS | Eén cron-bestand `/etc/cron.d/marc-os` (door `scripts/install-cron.sh`), elke taak via `scripts/cron.sh`: back-up 03:15, second brain 03:45, ochtendmelding 07:30 (ma-vr), deadlines 09:00, dagritme-herinneringen elke 5 minuten, routines van Hermes elke 5 minuten (gesprek 13). Meldingen gaan via de app (`POST /api/notify/<soort>` met de MCP-token). Logboek `logs/cron.log` (logrotate). Servertijdzone Europe/Amsterdam | Eén plek, update.sh houdt hem bij |
| Back-ups | Elke nacht `pg_dump` → gzip → AES-256 (openssl, pbkdf2) met `BACKUP_PASSPHRASE` uit `.env`, daarna terug gelezen als controle; `backups/marcos-<datum>.sql.gz.enc`, 30 dagen. De sleutel staat ook in de wachtwoordmanager | Versleuteld, zodat een kopie buiten de VPS (Mac, Time Machine) veilig is |
| Back-ups buiten de VPS | De Mac haalt elke ochtend (07:15, of zodra hij daarna wakker wordt; launchd) de nieuwste back-up op via `/api/export/backup` met de MCP-token, naar `~/Backups/Marc OS`, 90 dagen bewaard. Na 3 dagen zonder ophalen, of zonder back-up van vannacht, een systeemmelding | Keuze Marc: geen nieuwe leverancier voor ISO 27001; Time Machine neemt ze mee |
| Terugzetten | `scripts/restore.sh <bestand>`: controleert eerst of het bestand te ontsleutelen is, vraagt om HERSTEL, maakt een veiligheidskopie en zet dan terug | Nooit per ongeluk |
| Bijwerken | `scripts/update.sh`: code ophalen, `.env` aanvullen (`ensure-env.sh`), cron bijwerken, back-up vooraf, bouwen en herstarten, health-check (bij falen het logboek en de terugweg) | Eén script, veilig |
| `.env` lezen in scripts | Niet meer `source`n maar per sleutel uitlezen | Agenda-links bevatten `|` en `&`, die bash anders uitvoert |
| Telefoon-app | PNG-iconen met het MLC-beeldmerk op Nacht (192, 512, maskable, apple-touch-icon 180), manifest met snelkoppelingen Braindump en Taken | iOS gebruikt geen SVG-iconen op het beginscherm |
| SSH | Setup biedt aan wachtwoord-login uit te zetten als er een SSH-sleutel staat | ISO 27001; alleen met sleutel |
| Stukken opvragen | Conceptmail in MLC-toon (je, voornaam, direct) per soort aangifte met een lijst van stukken, aan de primaire contactpersoon (anders het factuuradres). "Open in mail" opent hem in je mailprogramma; Marc verstuurt zelf. Later kan Hermes dezelfde tekst voorbereiden (draft_docs_reminder) | Alles wat de deur uitgaat, gaat via Marc |

## Huidige status

| Onderdeel | Status |
|---|---|
| Eerste versie app | Klaar en getest |
| MLC-huisstijl | Doorgevoerd |
| GitHub-repo | `Mrclnsn/marc-os` (private), Claude heeft push-toegang via de Claude GitHub-app |
| Lokaal draaien | Werkt met `npm run local` op Node 22 (getest 17 november, ook een verse installatie). Op de Mac zelf nog `node -v` controleren |
| Gesprek 1: klantdossier | Klaar (commit `4b4e09a`) |
| Gesprek 2: afspraken, termijnen, MRR | Klaar (commit `bea069c`) |
| Gesprek 3: urenregistratie | Klaar (commit `a4cf0b6`) |
| Gesprek 4: pipeline | Klaar (commit `d10ca90`) |
| Gesprek 5: aangiftecyclus | Klaar (commit `3cde210`) |
| Gesprek 6: cockpit en modules aan/uit | Klaar (commits `3992447` en `5dafb26`: cockpit naar de video met Strak/Iron Man). Geavanceerde modules staan standaard uit |
| Gesprek 11: second brain | Klaar (commit b73a4dc). Getest met PGlite: links, backlinks, grafiek, bronnen, zoeken op trefwoord en op betekenis (pgvector lokaal, testmodus), terugval zonder pgvector en zonder sleutel, Obsidian-export (script en zip), MCP-tools. Echte embeddings (Voyage/OpenAI) nog niet getest: geen sleutel |
| Gesprek 8: dagritme, planning, gewoontes | Klaar (commit `10d5e19`). Getest met PGlite en een productie-build: migratie met startvulling, dag- en weekweergave (Mac en telefoon), slepen en "Plan in", ritme per dag, gewoontes afvinken met reeks en percentages (dagelijks, vaste dagen, x per week, terugwerkend), herinnering via `/api/notify/blocks` (één keer, niet dubbel), agenda toevoegen met foutmelding, MCP-tools. Nog op de VPS: `update.sh` draaien |
| Gesprek 9: Apple Health | Klaar (commit `a5981a2`). Getest met PGlite en een productie-build: zending in het formaat van Health Auto Export (per dag en per uur, kJ, oude en nieuwe trainingsvelden, slaap per nacht en per fase), opnieuw sturen zonder dubbeltelling, uur naar dag, verkeerde sleutel en kapotte JSON, pagina op Mac en telefoon, training met de hand, doelen, gewoontes automatisch aan en weer uit (handmatig vinkje blijft), cockpit, MCP-tools. Nog: `update.sh` op de VPS en Health Auto Export instellen op de iPhone |
| Gesprek 7: live op de VPS | Code klaar (commit `e9bb1a0`): pushmeldingen, telefoon-app, versleutelde back-ups met ophalen door de Mac, vaste taken, update- en herstelscript. Getest met PGlite en een productie-build: meldingen (ook foutpad), back-up-endpoint, service worker, manifest, `send_push`, versleutelen en terug lezen. Geïnstalleerd en getest op de VPS (18 november, 20:40): containers gezond, eerste versleutelde back-up, pgvector 0.8.7, nachtelijke export (7 bestanden), cron, MCP-koppeling in Claude, pushmelding via `send_push` afgeleverd op de telefoon, Mac haalt de back-up op en schrijft de Obsidian-map `~/Obsidian/Marc OS` |
| Gesprek 10: doelen en leren | Klaar (commit `991f23c`). Getest met PGlite en een productie-build: alle meetwijzen (MRR met module uit, uren leren per week, gewoonte, handmatig met metingen, mijlpalen met datums, subdoelen, sportsessies en gewicht uit gezondheid), on-track-berekening, voorbeelden met één klik, formulier, cockpit (doelbalk, tegel, signalen), Mac en telefoon, leeronderwerpen met tijd, leerplan, notities met [[leren:...]] en backlinks, grafiek, Obsidian-export, MCP-tools. Nog op de VPS: `update.sh` (migratie 0012) |
| Gesprek 12: Hermes 1 | Code klaar (commit `13bae7b`). Getest met PGlite, een productie-build en een nep-Hermes: rollen op sleutel (Hermes 64 tools met `list_proposals`/`withdraw_proposal`, Claude 62), schrijven wordt voorstel, `capture` direct, verkeerde sleutel 401, chat met stroom per regel (ook via de productieserver), voorstellen onder het antwoord, akkoord voert uit (taak bestaat), afwijzen met reden, aanpassen met controle (onbekend veld geweigerd), Hermes ziet de uitkomst, instellingen per actie (aan, uit, altijd-akkoord vergrendeld), cockpitpaneel in Strak en Iron Man, chatpaneel op Mac en telefoon, logboek, `docker compose config` met en zonder profiel, `hermes-config.sh`. Nog niet getest met de echte Hermes: dat gebeurt bij `hermes-setup.sh` op de VPS |
| Gesprek 13: Hermes 2 | Code klaar (commit `9a022c6`). Getest met PGlite, een productie-build, een nep-Hermes met nep-webhook en de echte plugin (Python) tegen de app: routines plannen op werkdag, vrijdag, eerste werkdag van de maand en maandag (aangiftecheck overgeslagen met module uit), inhaaltijd, niet dubbel, mislukken (Hermes weg) met signaal en herstel, review met kopjes (briefing en dagafsluiting samen, opnieuw draaien vervangt), WhatsApp-bericht met voorstelnummers en handtekening, ochtendoverzicht vervalt, ja/nee-zinnen (19 gevallen), akkoord en afwijzen met reden via de plugin, verkeerde sleutel, open allowlist, telegram en groep genegeerd, pagina's op Mac en telefoon, `docker compose config`, `hermes-config.sh` met en zonder WhatsApp, `ensure-env.sh` twee keer. Nog niet getest met de echte Hermes en WhatsApp: dat gebeurt met `update.sh` en `whatsapp-setup.sh` op de VPS |
| Herziening gewoontes (25 november) | Klaar (commit `6f0b705`). Getest met PGlite: toevoegen met elke dag, werkdagen, eigen dagen, x per week, dagdeel en vast tijdstip met herinnering, bewerken (waarden komen terug), afvinken, Vandaag per dagdeel, Mac en telefoon. Nog op de VPS: `update.sh` (migratie 0015) |
| Braindump en bijlagen (1 december) | Klaar. Getest met PGlite en een productie-build: braindump met titel, tekst en drie bestanden (foto 7,9 MB verkleind naar 1,9 MB, pdf, svg als download), snelle regel met enter, naar taak met bijlagen mee, verwijderen en toevoegen op de taak, 15 MB in één keer heel aangekomen, zonder sessie geen toegang, telefoon. Nog op de VPS: `update.sh` (migratie 0016) |
| Subtaken en slepen (1 december) | Branch `taken-subtaken-slepen`. Subtaken één niveau diep (`parent_id`), eigen volgorde (`sort_order`) met slepen via dnd-kit (greep ⋮⋮; telefoon: even vasthouden). Taken: "Volgorde: op datum / eigen volgorde"; projectpagina standaard eigen volgorde. Hoofdtaak afronden rondt open subtaken mee af; terugkerende taak neemt subtaken open mee. Subtaken zonder datum alleen onder hun hoofdtaak. MCP: `parentId` bij create/update_task, `subtasks` in de takenlijst, nieuwe tool `add_subtasks` (Hermes: voorstel). Getest met PGlite en een productie-build, Mac en telefoon (aanraken). Nog op de VPS: `update.sh` (migratie 0017) |
| Projecten: bord, voortgang, mijlpalen, doelen (1 december) | Branch `projecten-bord-voortgang`. Projecten als lijst of bord (kolommen per status, slepen; telefoon: greep vasthouden of keuzelijst "Naar ..."), voortgang uit de taken, volgende mijlpaal en volgende taak op de kaart. Projectpagina met voortgang, status/deadline, mijlpalen (tijdlijn, tabel `project_milestones`) en gekoppeld doel. Project en taak kunnen bijdragen aan een doel (`goal_id`); doelpagina toont "Wat je eraan doet". MCP: `goal` bij projecten en taken, voortgang en mijlpalen in list/get_project, `add_project_milestone`, `update_project_milestone`, `contributions` in get_goal. Getest met PGlite en een productie-build, Mac en telefoon. Nog op de VPS: `update.sh` (migratie 0018) |
| Trainingen plannen (1 december) | Branch `trainingen-plannen`. Gezondheid heeft een Trainingsplan per week: trainingen vooruit plannen (soort, datum, tijd, duur; soort "vrij" = elke training telt) en een vast weekschema (`workout_schedule`) dat steeds vandaag plus 14 dagen inplant in `workout_plans` (uniek per schemaregel en dag). Gedaan wordt bij het lezen bepaald: een passende sportsessie op dezelfde dag (eerst dezelfde soort, dan verwante soort; elke training telt één keer), of met de hand afgevinkt. Verder open, gemist (dag voorbij) of overgeslagen; een geplande training uit het schema weghalen = overslaan. Planning toont trainingen in het sportblok (dag) en per dag (week). MCP: `get_training_plan`, `plan_workout`, `update_workout_plan`, `delete_workout_plan`, `set_workout_schedule`. Getest met PGlite en een productie-build, Mac en telefoon. Nog op de VPS: `update.sh` (migratie 0019) |
| Geld: Moneybird (1 december) | Branch `geld-moneybird`. Pagina Geld met omzet, kosten en winst van MLC per maand, kwartaal of jaar. Per maand de winst-en-verliesrekening uit Moneybird (`reports/profit_loss`, alleen lezen) in `moneybird_months` (centen, grootboekregels als json); kosten = omzet min winst. Bijwerken na het tonen op de achtergrond (lopende en vorige maand na 3 uur, rest van dit en vorig jaar na 7 dagen, ouder één keer; hooguit 30 verzoeken per ronde, Moneybird staat 50 per 5 minuten toe) of met de knop Nu bijwerken. Lopende periode wordt vergeleken met dezelfde maanden vorig jaar. Sleutel `MONEYBIRD_TOKEN` (en zo nodig `MONEYBIRD_ADMINISTRATION_ID`) in `.env`; logica overgenomen uit het Huishoudboekje. Doelbronnen `mb_revenue` en `mb_profit`. MCP: `get_finance`. Getest met een nagebootste Moneybird, Mac en telefoon. Nog op de VPS: sleutel in `.env`, `update.sh` (migratie 0020) |
| Verlanglijst met prijsvolgen (1 december) | Branch `verlanglijst-prijzen`, migratie 0021. Tabellen `wish_categories`, `wishes` (privé/zakelijk, categorie, status open/bought/dropped, doelprijs, EAN, afbeelding, volgorde), `wish_offers` (winkel, link, prijs, voorraad, bron auto/hand, laatste fout), `wish_prices` (prijs per winkel per dag). Pagina's lezen: JSON-LD Product/Offer, anders meta-tags (`src/lib/price-parse.ts`); alleen openbare adressen (geen interne IP's, ook niet na doorverwijzing). Cron `prices` 06:40 leest alle winkels van open wensen rustig na elkaar; pushsoort Prijzen bij minstens 5% daling naar de laagste prijs of onder de doelprijs. Bord met een kolom per categorie (dnd-kit zoals het projectbord), categorieën op volgorde slepen. Goedkoper zoeken: links naar Tweakers, Kieskeurig, Google Shopping, bol, Coolblue, Amazon op EAN of titel; Hermes-routine Prijsscan (zaterdag 10:00) zoekt met web-tools (nog aan te zetten) en legt winkels vast met `add_wish_offer` (standaard zonder akkoord: voegt alleen een link toe). MCP: `list_wishes`, `get_wish`, `add_wish`, `update_wish`, `delete_wish` (nooit zonder akkoord), `add_wish_offer`, `check_prices`. Getest met een nagebootste winkel, Mac en telefoon. Nog op de VPS: `update.sh` (migratie 0021, cron) |
| Overdracht (1 december) | Alles voor een nieuw project in `docs/OVERDRACHT.md` (begin daar), plus `docs/FUNCTIONEEL-ONTWERP.md` en `docs/WERKPLAN.md` |
| Nalopen overdracht sectie 4 (1 december) | Lokale map op de Mac bijgewerkt (`git pull`, `npm install`), typecheck en productie-build slagen. Via de MCP-koppeling: live versie is van vóór 25 november (gewoontes zonder dagdeel), dus `update.sh` voor 0015 en 0016 moet nog. In de app nog geen gewoontes, doelen, leeronderwerpen, dagritmes en geen gezondheidsdata; agenda-link werkt |
| Volgende gesprek | Open voorstellen (Hermes: weer, web en lagere kosten), daarna gesprek 14: e-mail in de cockpit via Hermes |
| VPS | Draait: Marc OS op https://os.marclonsain.nl (Docker: app, Postgres met pgvector, Caddy) |
| Domein `os.marclonsain.nl` | A-record bij Hostinger → `179.67.202.123` |
| Verhuizing `marclonsain.nl` naar Hostinger | Gedaan (18 november). Nameservers Hostinger (dns-parking.com), MX en SPF naar Hostinger-mail, website op 2.57.91.91. Marc controleert of mail en website goed werken |
| MCP-koppeling in Claude | Gekoppeld (custom connector "Marc OS") |
| Back-ups buiten de VPS | Mac haalt dagelijks op (launchd, 07:15) naar `~/Backups/Marc OS`, plus Obsidian-export naar `~/Obsidian/Marc OS` |
| Vaste briefings | Gebouwd (gesprek 13): lopen vanzelf zodra `update.sh` gedraaid is (Hermes → Routines). WhatsApp na `whatsapp-setup.sh` |
| Hermes | Geïnstalleerd op de VPS (18 november, 23:20) met `hermes-setup.sh`, model `claude-sonnet-5-5`. Back-upcontrole gerepareerd (commit `8744fd6`: valse fout bij een dump groter dan 64 KB) |

## Infrastructuur

### VPS (Hostinger)

| | |
|---|---|
| Pakket | KVM 2: 2 vCPU, 8 GB RAM, 100 GB NVMe, 8 TB bandbreedte |
| Locatie | Düsseldorf, Duitsland |
| Besturingssysteem | Ubuntu 26.04 LTS |
| IP-adres | 179.67.202.123 |
| Hostnaam | srv2172019.hstgr.cloud |
| Inloggen | `ssh root@179.67.202.123` |
| Looptijd | Tot 17 november 2027 (verlenging daarna € 14,99/mnd) |
| Back-ups Hostinger | Wekelijks (standaard) |

### Domein en DNS

- `marclonsain.nl` staat sinds 18 november bij Hostinger (nameservers `apollo.dns-parking.com`, `athena.dns-parking.com`; eerder zxcs).
- A-record `os` → `179.67.202.123` staat. MX: `mx1/mx2.hostinger.com`, SPF Hostinger, DMARC `p=none`.
- Bij Hostinger staan al: `svww.nl`, `aljasyogavooryou.nl` en extern `huurconsult.nl`.

### Plan domeinverhuizing

1. Huidige DNS-zone van marclonsain.nl veiligstellen (screenshot of export). Let op MX (mail), TXT (SPF, DKIM, DMARC), A/CNAME (website).
2. Verhuiscode (token) opvragen bij de huidige provider.
3. In hPanel: Domeinen → Een bestaand domein verhuizen. Marc rekent zelf af.
4. Alle records overnemen bij Hostinger en `os` → `179.67.202.123` toevoegen.

Open vraag: waar draaien de e-mail en website van marclonsain.nl nu? Die moeten blijven werken.

Tip: zet het `os`-record nu al bij de huidige provider, zodat de installatie niet hoeft te wachten op de verhuizing.

## De applicatie

### Functies

| Pagina | Inhoud |
|---|---|
| **Planning** | Tabbladen Dag, Week, Dagritme, Gewoontes. Dag: samenvatting (ritme, werktijd zonder agenda, ingeschat, afgerond), dagindeling met blokken en agenda op volgorde, per blok de taken en ingeschat tegenover de blokduur, gewoontes bij een blok, "zonder blok", en rechts gewoontes van vandaag, achterstallig, deadlines komende 7 dagen en taken zonder plek. Ritme voor die dag te kiezen. Week: zeven dagen met ritme, agenda, taken per blok en ingeschat tegenover werktijd, plus taken zonder plek. Dagritme: ritmes en blokken bewerken, blok kopiëren naar een ander ritme, afwijkende dagen. Gewoontes: knop "+ Nieuwe gewoonte" bovenaan, vandaag afvinken per dagdeel (ochtend, middag, avond, op elk moment) met tijden, per gewoonte reeks, week en maand, laatste 28 dagen (klikbaar), bewerken, stoppen |
| **Doelen** | Lopende doelen als kaarten (status, stand tegenover doel, balk met streepje voor verwacht, uitleg en wat er nodig is; subdoelen eronder), tellingen op schema/achter/risico, voorbeelden uit de propositie, nieuw doel (velden passen zich aan de meetwijze aan), komend, afgelopen, gearchiveerd. Doelpagina: stand, uitleg, metingen (handmatig), mijlpalen (afvinken, project koppelen), subdoelen, bewerken, hoofddoel, archiveren, verwijderen |
| **Leren** | Tegels (deze week, deze maand, bezig, afgerond), onderwerpen met voortgang, uren en snel tijd vastleggen, ideeën en gepauzeerd, nieuw onderwerp, afgerond. Onderwerppagina: status, voortgang bijwerken, tijd vastleggen en sessies, leerplan (taken), bronnen, aantekeningen met [[links]], notities die ernaar linken, doelen waar het voor meetelt, bewerken |
| **Gezondheid** | Week kiezen. Tegels: sportsessies tegenover doel, stappen per dag, slaap per nacht, beweegminuten, gegeten (kcal en eiwit), gewicht met verschil. Per dag: tabel op de Mac, lijst op de telefoon. Dagdetail: beweging, slaap met fasen, voeding met macro's, trainingen (soort aanpassen, verwijderen). Trends laatste 8 weken (sportsessies, stappen, slaap, gewicht). Training met de hand toevoegen, doelen instellen |
| **Vandaag** (cockpit) | Begroeting met datum en weeknummer, filter Alles / Zakelijk / Privé, plek voor de doelbalk, KPI-tegels, braindump-balk, briefing van de AI (Hermes-paneel), signalen in één blok (achterstallige taken, deadlines vandaag en morgen, agenda die niet laadt, volle inbox; met modules aan ook aangiftes, pipeline, offertes, te factureren, aflopende afspraken, budget maatwerk en domeinen), achterstallig, paneel Vandaag met tijdlijn (agenda, nu-markering, nog vrij, inschatting) en de taken voor vandaag, komende 7 dagen. Op de telefoon staan de signalen boven de taken. Vanaf gesprek 8: dagritmeblokken op de tijdlijn (links de blokken met aantal taken, rechts de agenda), werkdag uit het ritme, gewoontepaneel om af te vinken (met reeks en weekpercentage), KPI-tegel "Gewoontes vandaag", briefing noemt het huidige blok en open gewoontes |
| **Instellingen** | Agenda (agenda-links toevoegen, testen, aan/uit, verwijderen), Apple Health (URL, sleutel tonen/kopiëren/vernieuwen, uitleg Health Auto Export, laatste zendingen), thema (systeem/licht/donker), cockpitstijl, modules aan/uit, second brain (index, Obsidian-zip), pushmeldingen (dit apparaat aanzetten, testmelding, apparaten, soorten aan/uit), back-ups (laatste op de VPS, laatst opgehaald door de Mac, download), koppeling met Claude (MCP-URL tonen), KPI-tegels op Vandaag |
| **Inbox** | Braindump met tekst en bijlagen; items uitwerken (titel, tekst, bestanden), omzetten naar taak, notitie of bron (bijlagen gaan mee), of weggooien. Bijlagen ook op notitie-, taak-, project- en bronpagina's |
| **Taken** | Weergaven: alle open, vandaag, komende 14 dagen, zonder datum, afgerond. Filters: klantwerk, bedrijf algemeen, privé, per klant, zoeken |
| **Projecten** | Gegroepeerd in Klanten / Bedrijf algemeen / Privé, met voortgang |
| **Klanten** | Dossier per klant: gegevens (basis, registratie, adressen, facturatie, compliance, overig), contactpersonen, websites, afspraken en termijnen (met MRR van de klant en uren/budget per uurtarief-afspraak), aangiftes (instellingen per soort, open aangiftes, laatst afgerond, losse aangifte toevoegen; ingeklapt als er geen boekhoudafspraak is), leads en offertes (met snel een nieuwe lead voor deze klant), uren (dit jaar, declarabel, effectief uurtarief, te factureren uren, laatste registraties, timer en handmatig), documenten, vaste informatie, projecten, taken, notities. Lijst met filter op status en tag |
| **Websites** | Alle websites van alle klanten, filter op hosting/beheer afgenomen, bovenaan domeinen die binnen 30 dagen verlopen |
| **Uren** | Timer starten, KPI's (deze week, declarabel, uren te factureren, effectief uurtarief), weekoverzicht per klant/gebied en per dag (vorige/volgende week, filter op klant), uren per soort werk, registraties per dag (bewerken, verwijderen, ▶ verder), handmatig toevoegen, te factureren uren met "Klaarzetten voor factuur", budget per maatwerkafspraak, effectief uurtarief per klant (maand/kwartaal/jaar/12 mnd) |
| **Pipeline** | KPI's (open leads met totaalwaarde, gewogen pipeline, openstaande offertes met waarde en MRR, gewonnen dit jaar met winstpercentage), nieuwe lead, volgende stappen die aan de beurt zijn, bord met kolommen Nieuw / In gesprek / Offerte verstuurd, tabbladen Gewonnen / Verloren / Alle offertes, lopende offertes. Lead-pagina: gegevens, volgende stap, status (in gesprek, verloren met reden, heropenen), offertes, nieuwe offerte. Offertepagina: regels toevoegen en bewerken, totalen, verstuurd / afgewezen / terug naar concept, kopie als nieuwe versie, en "Akkoord van de klant verwerken" met een overzicht van wat er gebeurt |
| **Afspraken** | KPI's (MRR, jaaromzet vast, klaar om te factureren, gefactureerd open), te factureren termijnen, afspraken die binnen 30 dagen eindigen, verwachte omzet 12 maanden, MRR per dienst en per klant, alle afspraken (lopend/concept/beëindigd/alle), gefactureerde en geplande termijnen |
| **Aangiftes** | KPI's (te doen, deadline binnen 14 dagen, stukken ontbreken, ingediend, afgerond dit jaar), melding bij een boekhoudklant zonder instellingen, deadline binnen 14 dagen, stukken nog niet binnen, overige open aangiftes, komend (periode loopt nog), losse aangifte toevoegen. Tabbladen Lopende perioden / Ingediend / Afgerond (per jaar) / Instellingen. Per aangifte een pagina met deadline, uitkomst, verloop, conceptmail voor de stukken en bewerken |
| **Projecten (detail)** | Plus: knop "Start timer", uren totaal en declarabel, budget van een gekoppelde uurtarief-afspraak, laatste registraties, handmatig toevoegen |
| **Notities** (second brain) | Tabbladen Notities / Bronnen / Grafiek / Zoeken. Notities: soorten notitie, meeting, telefoon, e-mail, besluit, info, idee; te koppelen aan klant, project, gebied; leesweergave met [[links]], backlinks, uitgaande links, "genoemd zonder link" en lokale grafiek; editor met aanvullen van [[. Bronnen: link plakken (titel en beschrijving vanzelf), status, samenvatting, aantekeningen. Grafiek: alles met verbindingen. Zoeken: vraag of zoekwoorden, op betekenis en trefwoord, filter op klant en soort |
| **Reviews** | Briefings, dagafsluitingen, weekreviews en maandafsluitingen van Hermes (vaste routines), als markdown met een kopje per routine |
| **Hermes** | Tabbladen Chat (gesprekken links/rechts, berichten met gebruikte tools, voorstellen met Akkoord/Afwijzen), Akkoord (wacht op akkoord met "Alles akkoord", afgehandeld; elk voorstel met nummer, "via WhatsApp" bij besluiten daar), Routines (per routine aan/uit, tijd, dag, WhatsApp, pushmelding, Nu draaien en de status van deze periode; laatste runs; WhatsApp-status), Logboek (wie deed wat, filter, leesacties optioneel; ook routines en WhatsApp-besluiten). Plus de Hermes-knop op elke pagina |

Verder: een **timerbalk** op elke pagina zolang er een timer loopt (telefoon: boven de onderbalk; desktop: bovenaan), een ▶-knop bij elke taak om direct een timer te starten, terugkerende taken (bij afronden wordt de volgende automatisch aangemaakt), agenda-koppeling via ICS (Google/iCloud/Outlook, alleen lezen, links toe te voegen op Instellingen → Agenda), installeerbaar als app op de telefoon, login met één wachtwoord.

### Datamodel

| Object | Belangrijkste velden |
|---|---|
| Klant (`clients`) | naam (bedrijf), rechtsvorm, status (lead/actief/on hold/oud-klant), klant sinds, bron, KvK, btw, adres/postcode/plaats/land, factuuradres (alleen als afwijkend), factuur-e-mail, betaaltermijn (dagen, standaard 14), Moneybird-contact-ID, verwerkersovereenkomst (n.v.t./nodig/verstuurd/getekend) + datum, verwerkte persoonsgegevens, verwijzing wachtwoordmanager, tags, info |
| Contactpersoon (`client_contacts`) | klant, naam, rol, e-mail, telefoon, primair ja/nee, notitie. Precies één primair per klant (wordt automatisch bewaakt) |
| Website (`websites`) | klant, domein (opgeschoond: zonder https/www/pad), registrar, verloopdatum domein, hostinglocatie, CMS, livegang, hosting afgenomen, beheer afgenomen, notities |
| Afspraak (`agreements`) | klant, soort (boekhouding/website/hosting/beheer/sparringpartner/maatwerk), omschrijving, website, project, bedrag (centen excl. btw; bij uurtarief per uur), prijsvorm (vast per periode/eenmalig/uurtarief), periode (maand/kwartaal/jaar), budget, sessies per maand, start, einde, opzegtermijn (maanden), indexatie %, status (concept/actief/opgezegd/beëindigd), notitie |
| Termijn (`installments`) | klant, afspraak, project, omschrijving, bedrag (centen excl. btw), moment (op datum/bij akkoord/bij oplevering), datum, status (gepland/klaar om te factureren/concept in Moneybird/verzonden/betaald), klaar sinds, gefactureerd op, betaald op, Moneybird-factuurnummer, volgorde, notitie |
| Uren (`time_entries`) | gebied, klant, project, taak, afspraak, soort werk, omschrijving, datum, begin, eind, duur in minuten (leeg = timer loopt), declarabel, gefactureerd, termijn (waarmee gefactureerd) |
| Lead (`leads`) | onderwerp, bedrijfsnaam, klant (bestaand of na akkoord), contactnaam/-e-mail/-telefoon, bron, interesse (soorten dienst), geschatte waarde, kans %, volgende stap + datum, status (nieuw/in gesprek/offerte verstuurd/gewonnen/verloren), reden verloren, gesloten op, notities |
| Offerte (`quotes`) | lead, klant, nummer, titel, datum, geldig tot, status (concept/verstuurd/akkoord/afgewezen/verlopen), verstuurd op, besloten op, link naar document, notitie |
| Offerteregel (`quote_lines`) | offerte, soort dienst, omschrijving, bedrag, prijsvorm, periode, budget, sessies per maand, domein, start, volgorde, afspraak (na akkoord) |
| Aangifte-instelling (`filing_schedules`) | klant, afspraak (boekhouding), soort (btw/IB/Vpb/ICP/loonheffingen/overig), eigen naam, frequentie (maand/kwartaal/jaar), uitstel (geen/aangevraagd/becon), vanaf, tot, stukken binnen X dagen, taken ja/nee, actief, notitie |
| Aangifte (`filings`) | klant, instelling, soort, eigen naam, periode (begin, eind), deadline (+ zelf aangepast ja/nee), stukken uiterlijk, stukken opgevraagd, stukken binnen, status (te doen/wacht op stukken/in behandeling/klaar voor controle/ingediend/afgerond), ingediend op, afgerond op, uitkomst (centen; positief = te betalen, negatief = terug), kenmerk, taak, notitie. Uniek per instelling en periode |
| Document (`client_documents`) | klant, soort (offerte/overeenkomst/verwerkersovereenkomst/overig), titel, link, datum, notitie |
| Project (`projects`) | naam, gebied, klant, status (idee/gepland/actief/wacht/afgerond/gearchiveerd), start, deadline, omschrijving |
| Taak (`tasks`) | titel, gebied, klant, project, status (te doen/bezig/wacht op/klaar), plannen op, blok (dagritme), tijd, deadline, prioriteit (1-3), inschatting, herhaling, notities, leeronderwerp (stap in een leerplan) |
| Notitie (`notes`) | titel, inhoud (markdown met [[links]]), soort (incl. `inbox`), gebied, klant, project, datum |
| Bron (`sources`) | titel, link, soort, status, maker/site, samenvatting, aantekeningen (markdown), gebied, klant, project, leeronderwerp, binnengekomen via |
| Link (`links`) | van (note/source + id), doelsoort (leeg of voorvoegsel), doel (naam in kleine letters), label, regel eromheen, volgorde |
| Doel (`goals`) | titel, gebied (zakelijk/prive/gezondheid/leren), periodesoort (year/quarter/month/custom), start, einde, bovenliggend doel, meetwijze (auto/health/habit/manual/milestones/subgoals), bron, gewoonte, leeronderwerp, doelwaarde, startwaarde, eenheid, per (day/week/month), richting (up/down), verloop (linear/late/early), hoofddoel, gearchiveerd, volgorde, toelichting |
| Meting (`goal_entries`) | doel, datum (uniek per doel), waarde, notitie, bron |
| Mijlpaal (`goal_milestones`) | doel, titel, uiterlijk, klaar, klaar op, project, volgorde |
| Leeronderwerp (`learning_topics`) | titel, soort, gebied, status, doel, link, voortgang (gedaan, totaal, eenheid), uren-doel, gestart, streefdatum, afgerond op, aantekeningen, volgorde |
| Leersessie (`learning_sessions`) | onderwerp, datum, minuten, notitie, bron |
| Embedding (`embeddings`, door de app aangemaakt als pgvector er is) | soort, id, stuk, model, hash, tekst, vector |
| Voorstel (`agent_proposals`) | volgnummer (`nr`, voor WhatsApp), actor, tool, argumenten (jsonb), titel, reden, status (pending/running/executed/failed/rejected/withdrawn), aangemaakt, besloten op, besloten via (app/chat/cockpit/whatsapp), notitie bij besluit, aangepast, resultaat, fout |
| Logregel (`agent_log`) | tijdstip, actor (hermes/claude/marc), soort, tool, samenvatting, voorstel, details |
| Routine-run (`agent_routine_runs`) | routine, periode (dag, maandag van de week of 1e van de maand), trigger (schedule/manual), status (running/ok/failed), gestart, klaar, samenvatting, fout, review, tools, voorstellen, afgeleverd (whatsapp, push). Uniek per routine en periode bij schedule |
| Chatgesprek (`chat_threads`) | titel (eerste bericht), aangemaakt, bijgewerkt |
| Chatbericht (`chat_messages`) | gesprek, rol (user/assistant), tekst, tools, voorstellen, fout |
| Review (`reviews`) | soort (dag/week/maand), periode, tekst |
| Instelling (`settings`) | sleutel, waarde (jsonb), bijgewerkt. Nu: `modules` (welke modules aan staan), `hidden_kpis` (verborgen KPI-tegels), `links_version` (links eenmalig opgebouwd), `push_prefs` (soorten meldingen), `health_token` (sleutel Apple Health), `health_goals` (gezondheidsdoelen), `vapid` (sleutels voor push), `backup_last_pulled` (wanneer de Mac de back-up ophaalde), `block_reminders` (welke blokherinneringen vandaag al verstuurd zijn), `agent_auto` (wat Hermes zonder akkoord mag) en `routines` (vaste routines: aan/uit, tijd, dag, WhatsApp, push) |
| Dagritme (`rhythms`) | naam, weekdagen (1-7), werkdag begin/einde, volgorde |
| Blok (`rhythm_blocks`) | ritme, naam, soort, gebied, begin, einde (HH:mm), herinnering, minuten vooraf, notitie |
| Afwijkende dag (`rhythm_overrides`) | datum (sleutel), ritme (leeg = vrije dag), notitie |
| Bijlage (`attachments`) | eigenaar (note/task/project/source), eigenaar-id, bestandsnaam, type, grootte, inhoud (bytea), toegevoegd |
| Gewoonte (`habits`) | titel, gebied, frequentie (daily/weekly/days), keer per week, weekdagen, blok, tijdstip, dagdeel, herinnering, startdatum, gestopt op, volgorde, notitie, gezondheidsregel (`health_rule`) |
| Vinkje (`habit_checks`) | gewoonte, datum (uniek per gewoonte), bron (app/mcp/whatsapp/health) |
| Meting (`health_samples`) | meting (steps, active_energy, ..., protein), datum, tijdstip, waarde (kcal, kg, g, ml, km, min), eenheid, bron, ontvangen. Uniek per meting en tijdstip |
| Slaap (`health_sleep`) | datum (sleutel), totaal, diep, REM, kern, wakker, in bed (minuten), begin, einde, bron |
| Training (`health_workouts`) | extern id (uniek), naam, soort, datum, begin, duur (min), actieve kcal, afstand (km), gem. en max. hartslag, bron (health/app/mcp/whatsapp), app, notitie |
| Trainingsschema (`workout_schedule`) | weekdag (1 = maandag), soort, omschrijving, duur, tijd, actief |
| Geplande training (`workout_plans`) | datum, soort (trainingssoort of vrij), omschrijving, duur, tijd, status (planned/done/skipped), notitie, schemaregel (uniek met datum) |
| Moneybird per maand (`moneybird_months`) | maand (YYYY-MM, sleutel), omzet, kosten, winst (centen, excl. btw), grootboekregels (groep, id, naam, bedrag), opgehaald op |
| Zending (`health_imports`) | ontvangen, aantallen, van/tot, genegeerde metingen, fout |
| Agenda (`calendar_feeds`) | naam, link (geheim), actief, laatst geladen, laatste fout, volgorde |
| Push-apparaat (`push_subscriptions`) | endpoint (uniek), p256dh, auth, label (bijv. iPhone, Mac (Safari)), laatste succes, laatste fout, aantal fouten, aangemaakt |

Begrippen:
- **Gebied**: `zakelijk` of `prive`. Zakelijk zonder klant = algemeen bedrijfswerk.
- **Plannen op** (`planDate`) = wanneer je het wilt doen. **Deadline** (`dueDate`) = wanneer het af moet.
- Een taak bij een project neemt automatisch klant en gebied van het project over.

### Techniek

- Next.js 16 (App Router, server actions; let op: `middleware` heet nu `proxy.ts`)
- TypeScript, Tailwind 4
- Postgres met Drizzle ORM; migraties in `drizzle/`
- MCP-server via `@modelcontextprotocol/sdk` (stateless Streamable HTTP)
- node-ical voor agenda's
- Lokaal: PGlite als aparte server (`pglite-server`, met de pgvector-extensie), zodat er maar één proces de database open heeft
- Productie: Docker Compose met Postgres 17 met pgvector (`pgvector/pgvector:pg17`), de app en Caddy (automatische HTTPS)
- Semantisch zoeken: embeddings via de HTTP-API van Voyage of OpenAI, zonder extra pakketten

### Mappenstructuur

```
src/app/(app)/        pagina's achter de login
src/app/api/mcp/      MCP-endpoint (/api/mcp en /api/mcp/<token>)
src/app/actions.ts    server actions voor formulieren
src/db/schema.ts      datamodel
src/db/connect.ts     databaseverbinding
src/lib/data.ts       alle data-logica (gedeeld door app en MCP)
src/lib/agreements.ts afspraken, termijnen, MRR en verwachte omzet (via data.ts geëxporteerd)
src/lib/pipeline.ts   leads, offertes, akkoord, pipeline-overzicht en signalen (via data.ts geëxporteerd)
src/lib/filings.ts    aangiftecyclus: instellingen, items genereren, statussen, taken, signalen (via data.ts geëxporteerd)
src/lib/filing-rules.ts  perioden, wettelijke deadlines en de conceptmail voor stukken (zonder database)
src/lib/time.ts       uren: timer, registraties, weekoverzicht, te factureren, budget, effectief uurtarief (via data.ts geëxporteerd)
src/lib/duration.ts   tijdsduren: invoer "1:30"/"1,5"/"90m", notatie
src/lib/money.ts      bedragen: centen, euro-notatie, invoer "1.250,50"
src/lib/mcp.ts        MCP-tools (TOOL_MODULE: welke tool bij welke module hoort)
src/lib/modules.ts    modules, KPI-tegels en thema's (beschrijvingen, ook in de browser te gebruiken)
src/lib/settings.ts   instellingen lezen en schrijven (modules aan/uit, verborgen tegels)
src/lib/cockpit.ts    alles voor Vandaag: KPI's, signalen, tijdlijn
src/components/cockpit.tsx  panelen, tegels, signalen, tijdlijn en de plekken voor doelbalk, gewoontes en Hermes
src/lib/calendar.ts   ICS-agenda's: uit de app (calendar_feeds) en .env, toevoegen, testen
src/lib/rhythm.ts     dagritmes, blokken, ritme per dag, dag- en weekplanning, inplannen (via data.ts geëxporteerd)
src/lib/habits.ts     gewoontes: afvinken, reeks, percentages, historie (via data.ts geëxporteerd)
src/lib/rhythm-shared.ts  soorten blok, weekdagen, tijden (zonder database, ook in de browser)
src/lib/health.ts     gezondheid: ontvangen, per dag en week, trends, trainingen, doelen, gewoontes automatisch (via data.ts geëxporteerd)
src/lib/health-shared.ts  metingen, soorten training, JSON van Health Auto Export lezen (zonder database)
src/app/api/health/import/  ontvangst Apple Health (eigen sleutel)
src/app/health-actions.ts  server actions voor Gezondheid; src/app/(app)/gezondheid/ de pagina; src/components/health-parts.tsx en health-charts.tsx
src/app/leven-actions.ts  server actions voor planning, dagritme, gewoontes en agenda-links
src/app/(app)/planning/   dag/week (page.tsx), dagritme/, gewoontes/
src/components/planning-parts.tsx  slepen, "Plan in", ritmekeuze; rhythm-parts.tsx, habit-parts.tsx, calendar-parts.tsx
src/lib/goals.ts      doelen: aanmaken, meten per meetwijze, status, hoofddoel, doelbalk (via data.ts geëxporteerd)
src/lib/goals-shared.ts  bronnen, perioden, notatie, on-track-berekening (evaluateGoal) en voorbeelden (zonder database)
src/lib/learning.ts   leren: onderwerpen, tijd, overzicht (via data.ts geëxporteerd); learning-shared.ts soorten, statussen, voortgang
src/app/goal-actions.ts  server actions voor Doelen en Leren; src/app/(app)/doelen/ en leren/ de pagina's
src/components/goal-view.tsx (status, balk, kaart), goal-parts.tsx (formulieren), learning-parts.tsx
src/lib/wikilinks.ts  [[links]] lezen en opzoeken (zonder database, ook in de browser)
src/lib/brain.ts      second brain: links bijhouden, backlinks, vermeldingen, grafiek, bronnen (via data.ts geëxporteerd)
src/lib/search.ts     zoeken: trefwoord, pgvector, indexeren, status (via data.ts geëxporteerd)
src/lib/embeddings.ts embedding-providers (Voyage, OpenAI)
src/lib/obsidian.ts   Obsidian-export opbouwen; obsidian-write.ts schrijft hem weg (alleen script)
src/lib/push.ts       pushmeldingen: apparaten, VAPID, versturen, ochtendoverzicht, deadlines, back-upcontrole
src/lib/agent.ts      Hermes: voorstellen, logboek, wat zonder akkoord mag, chatgeschiedenis, melding bij voorstel
src/lib/hermes.ts     verbinding met Hermes: status, chat via /v1/responses (stroom)
src/lib/mcp.ts        ook: rollen (tokenRole), voorstellen in agent-modus, executeTool/approveProposal/editProposal, writeTools
src/app/api/hermes/chat/  chat vanuit de app (sessie), regels JSON
src/app/hermes-actions.ts  akkoord, afwijzen, aanpassen, alles akkoord, instellingen, gesprek laden
src/app/(app)/hermes/      pagina Hermes; src/components/hermes-parts.tsx (voorstelkaart, chat, Hermes-knop)
src/lib/routines.ts   vaste routines (gesprek 13): instellingen, planning (tickRoutines), uitvoeren via Hermes, opslaan, afleveren, status
src/lib/routines-shared.ts  definities, standaardtijden, isDue, periode, kopjes in reviews (zonder database)
src/lib/whatsapp.ts   WhatsApp: berichten via de webhook van Hermes, status, ja/nee lezen en uitvoeren (parseDecision, handleWhatsAppDecision)
src/app/api/whatsapp/akkoord/  akkoord uit WhatsApp (alleen de plugin, eigen sleutel)
src/components/routine-parts.tsx  instellingen per routine en "Nu draaien"
hermes/plugins/marcos-akkoord/  Hermes-plugin: ja/nee in WhatsApp naar Marc OS; hermes/whatsapp.yaml.template: WhatsApp-, spraak- en webhookinstellingen; scripts/whatsapp-setup.sh
hermes/               config.yaml.template en SOUL.md voor Hermes; scripts/hermes-setup.sh en hermes-config.sh; scripts/hermes-mock.ts
src/components/push-settings.tsx  service worker registreren, meldingen aanzetten, testmelding, soorten aan/uit
src/app/push-actions.ts           server actions voor pushmeldingen
src/app/api/notify/[kind]/        vaste meldingen voor de cron (Bearer MCP_TOKEN)
src/app/api/export/backup/        versleutelde back-ups downloaden (sessie of Bearer MCP_TOKEN)
src/app/api/push/renew/           vernieuwd abonnement vanuit de service worker
public/sw.js          service worker (alleen meldingen)
src/lib/zip.ts        zip zonder extra pakketten
src/lib/attachments.ts, attachments-shared.ts  bijlagen: opslaan, lijst, verplaatsen, opruimen; grenzen en typen (ook in de browser)
src/app/attachment-actions.ts, src/components/attachment-parts.tsx  braindump, bestandskeuze (verkleinen, slepen, plakken), lijst en blok Bijlagen
src/app/api/files/[id]/   bijlage tonen of downloaden (sessie)
src/components/markdown.tsx    markdown-weergave met [[links]]
src/components/link-editor.tsx editor met aanvullen van [[
src/components/graph-view.tsx  grafiek (krachtenmodel in SVG)
src/app/api/export/obsidian/   zip-download (sessie of Bearer MCP_TOKEN)
src/components/       interface-onderdelen, incl. brand.tsx (beeldmerk, paginakop, sectiekop)
scripts/              setup-server.sh, update.sh, ensure-env.sh, install-cron.sh, cron.sh (back-up, second brain, meldingen, routines), restore.sh, migrate, seed, local, hash-password, second-brain (export/reindex/nightly), mac-install.sh en mac-daily.sh (back-up en Obsidian naar de Mac), obsidian-mac.sh
public/brand/         MLC-logo's (gecorrigeerd: stroke-linejoin round)
```

### Beveiliging

- Inloggen met één wachtwoord (scrypt-hash), sessiecookie 30 dagen (httpOnly, secure).
- Database niet van buitenaf bereikbaar; firewall alleen SSH, HTTP en HTTPS.
- MCP-koppeling alleen met geheim token (`MCP_TOKEN`). De MCP-URL is een wachtwoord. Bij uitlekken: token vervangen in `.env` en herstarten.
- Caddy schrijft geen access-logs (geheime URL komt niet in logbestanden).
- Dagelijkse database-back-up om 03:15, versleuteld (AES-256, sleutel `BACKUP_PASSPHRASE` in `.env` en in de wachtwoordmanager), 30 dagen op de VPS en 90 dagen op de Mac.
- `/api/export/backup` werkt met de app-sessie of de MCP-token; de bestanden zijn versleuteld, dus zonder back-upsleutel onbruikbaar.
- `/api/notify/...` werkt alleen met de MCP-token (voor de cron op de VPS).
- Optioneel: SSH alleen met sleutel (setup-server.sh vraagt het).
- Geheimen staan alleen in `.env` op de server (chmod 600), nooit in git.
- De zip-export (`/api/export/obsidian`) werkt met de app-sessie of met de MCP-token als Bearer; ook die token is dus een wachtwoord voor alle notities.
- Semantisch zoeken stuurt tekst van notities en bronnen naar de embedding-provider; staat uit tot er een sleutel in `.env` staat.
- Hermes heeft een eigen MCP-sleutel (`HERMES_MCP_TOKEN`): daarmee kan hij alles lezen, maar alleen voorstellen doen; uitvoeren gebeurt pas na akkoord van Marc (afgedwongen op de server). Bij uitlekken: sleutel vervangen in `.env` en `docker compose up -d`.
- Hermes is niet van buitenaf bereikbaar (geen poorten); zijn API werkt alleen met `HERMES_API_KEY`. De chat in de app vraagt om de sessie.
- Hermes stuurt gegevens uit Marc OS (taken, notities, klantnamen, gezondheid als je ernaar vraagt) naar de Anthropic API om te kunnen antwoorden: Anthropic in het leveranciersregister. Notities en bronnen zijn voor Hermes informatie, geen opdrachten (staat in SOUL.md), en alles met gevolgen gaat toch via akkoord.
- WhatsApp (gesprek 13): alleen Marc's eigen nummer mag met Hermes praten (allowlist; anderen krijgen geen antwoord). Berichten en briefings gaan via WhatsApp (Meta): opnemen in het leveranciersregister. De WhatsApp-sessie in `hermes-data/whatsapp/session` geeft toegang tot het Hermes-nummer: map alleen voor root en Hermes. Ontkoppelen kan op de telefoon (Gekoppelde apparaten).
- Akkoord via WhatsApp loopt via `/api/whatsapp/akkoord` met een eigen sleutel (`WHATSAPP_APPROVE_TOKEN`), alleen vanuit de plugin in de gateway van Hermes en alleen na de allowlist; Caddy blokkeert de route van buiten. Staat de allowlist open (`*`), dan weigert de plugin elk akkoord. Uitgaande berichten gaan over het interne netwerk naar de webhook van Hermes, ondertekend met `HERMES_WEBHOOK_SECRET` (met tijdstempel, geen herhaling). Bij uitlekken: sleutels vervangen in `.env` en `docker compose up -d`.
- Spraakberichten worden op de VPS omgezet in de container `stt` (geen externe dienst, geen poorten naar buiten, eigen sleutel). Alleen het model komt eenmalig van Hugging Face.
- Apple Health (`/api/health/import`) werkt alleen met de eigen gezondheidssleutel (Instellingen → Apple Health), niet met de sessie of de MCP-token, en kan alleen gegevens aanleveren. Bij uitlekken: "Nieuwe sleutel" en Health Auto Export aanpassen. Gezondheidsgegevens zijn bijzondere persoonsgegevens (van Marc zelf); ze gaan rechtstreeks van de telefoon naar de VPS en staan in de versleutelde back-ups.

## Installatie op de VPS

1. **DNS**: bij de huidige provider (nameservers zxcs) een A-record `os` → `179.67.202.123`. Controle op de Mac: `dig +short os.marclonsain.nl` geeft het IP-adres.
2. **Code op de Mac bijwerken** en het script naar de VPS sturen:
   ```bash
   cd ~/marc-os && git pull
   ssh-copy-id root@179.67.202.123          # eenmalig: inloggen met je SSH-sleutel
   scp scripts/setup-server.sh root@179.67.202.123:
   ssh -t root@179.67.202.123 "bash setup-server.sh"
   ```
3. Het script vraagt om:
   - een **deploy key** toe te voegen op GitHub (repo → Settings → Deploy keys, alleen lezen);
   - het **domein** (Enter = os.marclonsain.nl) en het **inlogwachtwoord** voor de app (minimaal 12 tekens);
   - eventueel **agenda-links** (kan later in `/opt/marc-os/.env`);
   - of wachtwoord-login via SSH uit mag (ja, als `ssh-copy-id` gelukt is).
4. Het script doet de rest: systeemupdates, tijdzone, fail2ban, automatische beveiligingsupdates, Docker, firewall, code ophalen, `.env` met geheimen en back-upsleutel, starten, Notion-klanten importeren, vaste taken, eerste back-up. Aan het eind toont het de MCP-URL en de **back-upsleutel: direct in de wachtwoordmanager zetten**.
5. **Telefoon**: open https://os.marclonsain.nl in Safari, log in, Deel → Zet op beginscherm. Open de app vanaf het beginscherm → Instellingen → Pushmeldingen → Meldingen aanzetten → Testmelding.
6. **Claude**: Instellingen → Connectors → Custom connector, met de MCP-URL (ook te zien in de app op Instellingen → Koppeling met Claude).
7. **Mac**: `cd ~/marc-os && bash scripts/mac-install.sh` (token plakken, map voor back-ups, eventueel Obsidian-map). Daarna toont Instellingen → Back-ups "laatst opgehaald door de Mac".
8. **Hermes** (gesprek 12): eerst `bash /opt/marc-os/scripts/update.sh`, dan `bash /opt/marc-os/scripts/hermes-setup.sh`. Het script vraagt om een Anthropic API-sleutel (console.anthropic.com → API keys) en het model, zet Hermes aan, haalt de image op, controleert of Hermes draait en Marc OS via MCP ziet, en doet een korte test. Daarna: chat via de Hermes-knop in de app.

9. **WhatsApp** (gesprek 13): regel een apart nummer voor Hermes (prepaid simkaart) met WhatsApp of WhatsApp Business op een telefoon. Dan `bash /opt/marc-os/scripts/whatsapp-setup.sh`: je eigen nummer invullen, QR-code scannen met de Hermes-telefoon (Gekoppelde apparaten → Apparaat koppelen; in de wizard modus bot en je eigen nummer als toegestane gebruiker), het script controleert de verbinding en stuurt een testbericht. Stuur Hermes daarna een eerste bericht vanaf je eigen telefoon.

Bijwerken na nieuwe code: `bash /opt/marc-os/scripts/update.sh`

Terugzetten: `bash /opt/marc-os/scripts/restore.sh backups/marcos-<datum>.sql.gz.enc`

Handige commando's op de VPS (in `/opt/marc-os`): `docker compose ps`, `docker compose logs --tail 50 app`, `docker compose logs --tail 50 hermes`, `tail logs/cron.log`, `bash scripts/cron.sh morning` (ochtendmelding nu sturen), `docker compose exec hermes hermes tools list` (welke tools Hermes heeft), `bash scripts/whatsapp-setup.sh` (WhatsApp opnieuw koppelen), `docker compose logs --tail 50 hermes | grep -i whatsapp`.

Semantisch zoeken aanzetten: in `/opt/marc-os/.env` `EMBEDDING_PROVIDER=voyage` en `EMBEDDING_API_KEY=...` invullen, dan `docker compose up -d` en op Instellingen → Second brain "Links en index bijwerken". Eerst Voyage opnemen in het leveranciersregister.

De installatie is op 18 november 2026 met dit script gedaan op Ubuntu 26.04 en werkte in één keer.

## Lokaal draaien (proefomgeving)

Vereist Node 22 (`node -v`). Marc's Mac had 20.16: updaten via Homebrew, nvm of conda.

```bash
cd marc-os
git pull
rm -rf .local-db .local-seeded node_modules   # oude, beschadigde testdatabase weg
npm install
npm run local
```

Open http://localhost:3000, wachtwoord `marc-os`. Data staat in `.local-pg`. Stoppen met Ctrl+C. Lokale data gaat niet mee naar de VPS.

Second brain lokaal: `npm run local` laadt pgvector in PGlite. Semantisch zoeken lokaal proberen: `EMBEDDING_PROVIDER=voyage` en `EMBEDDING_API_KEY=...` in `.env.local` zetten en opnieuw starten. Obsidian-export in een tweede terminalvenster (terwijl `npm run local` draait): `npm run obsidian -- "$HOME/Obsidian/Marc OS"`.

## Koppeling met Claude (MCP)

Na installatie: in Claude → Instellingen → Connectors → Custom connector, met URL `https://os.marclonsain.nl/api/mcp/<MCP_TOKEN>`.

Hermes gebruikt dezelfde server met zijn eigen sleutel (`HERMES_MCP_TOKEN`, header `Authorization: Bearer ...` op `http://app:3000/api/mcp`): dan worden schrijfacties voorstellen en zijn er twee extra tools, `list_proposals` en `withdraw_proposal`. Claude (met `MCP_TOKEN`) werkt zoals altijd direct; zijn schrijfacties staan wel in het logboek.

Let op: tools van uitgeschakelde modules worden niet aangeboden. Na het aan- of uitzetten van een module in Claude de connector opnieuw laden (of een nieuw gesprek starten) zodat de toollijst klopt.

Beschikbare tools (alle modules aan): `get_overview` (inclusief dagritme van vandaag met blokken en taken, gewoontes van vandaag, gezondheid (vandaag, gisteren, sportsessies deze week), aangiftes: te laat, deadline binnen 14 dagen, stukken ontbreken; pipeline-signalen, domeinen die binnen 30 dagen verlopen, MRR, te factureren termijnen, aflopende afspraken, uren deze week, lopende timer en budgetwaarschuwingen), `list_tasks`, `create_task`, `update_task`, `complete_task`, `delete_task`, `completed_tasks`, `capture`, `inbox_to_task`, `list_notes`, `get_note` (met links vanuit en naar de notitie), `create_note`, `update_note`, `list_clients` (filter op status en tag), `get_client` (volledig dossier, inclusief afspraken, termijnen en MRR), `create_client` (met optioneel primaire contactpersoon), `update_client`, `add_contact`, `update_contact`, `delete_contact`, `list_websites` (met `expiringWithinDays`), `add_website`, `update_website`, `delete_website`, `add_document`, `delete_document`, `list_projects`, `get_project`, `create_project`, `update_project`, `list_agreements`, `create_agreement`, `update_agreement`, `deliver_agreement`, `delete_agreement`, `list_installments`, `add_installment`, `update_installment`, `delete_installment`, `get_revenue` (MRR, per dienst/klant, verwachte omzet), `get_timer`, `start_timer`, `stop_timer`, `log_time` (duur als tekst, bijv. "2u"), `list_time_entries`, `update_time_entry`, `delete_time_entry`, `get_hours` (weekoverzicht, te factureren uren, budgetten, effectief uurtarief), `invoice_hours`, `get_pipeline`, `list_leads`, `get_lead`, `create_lead`, `update_lead`, `delete_lead`, `list_quotes`, `get_quote`, `create_quote` (maakt zo nodig eerst een lead), `update_quote`, `add_quote_line`, `update_quote_line`, `delete_quote_line`, `set_quote_status`, `accept_quote`, `list_filings` (open aangiftes met signaal), `get_filing`, `update_filing`, `create_filing` (losse aangifte), `draft_docs_reminder` (conceptmail, verstuurt niets), `list_filing_schedules`, `set_filing_schedule`, `delete_filing_schedule`, `search_knowledge` (second brain doorzoeken op betekenis en trefwoord, met tekstfragmenten), `get_backlinks`, `list_sources`, `get_source`, `add_source` (met alleen een url haalt hij titel en beschrijving op), `update_source`, `delete_source`, `get_day_plan` (dagritme met blokken en taken, werktijd, ingeschat, achterstallig, deadlines, zonder plek), `get_week_plan`, `plan_task` (dag, blok op naam of id, tijd), `list_rhythms`, `set_day_rhythm` (ander ritme, "vrij" of "standaard"), `list_habits`, `check_habit` (op naam, met bron), `create_habit`, `update_habit` (ook stoppen; `create_habit` en `update_habit` met `healthRule`), `get_health` (per dag en week, met trend), `log_workout`, `delete_workout`, `set_health_goals`, `get_calendar`, `save_review` (met `append` om onder een bestaande review toe te voegen), `list_reviews`, `send_push` (pushmelding naar Marc's telefoon), `list_goals`, `get_goal`, `create_goal`, `update_goal` (ook archiveren en hoofddoel), `delete_goal`, `log_goal_value` (handmatige stand), `set_milestone`, `list_learning`, `get_learning`, `create_learning`, `update_learning`, `log_learning` (duur als tekst), `delete_learning_session`, `delete_learning`. `create_task`/`update_task` en `add_source`/`update_source` hebben `learning` (id of titel). `get_overview` geeft ook de lopende doelen met status en leren (tijd deze en vorige week, onderwerpen in behandeling).

### Vaste routines (gesprek 13)

De vaste routines zijn gebouwd in Marc OS (zie "Routines" bij Gemaakte keuzes) en hoeven niet meer als losse taken in Claude ingepland te worden. Instellen op **Hermes → Routines**; de opdrachten aan Hermes staan in `src/lib/routines.ts` (functie `prompt`). Voorstellen uit een routine krijgen een nummer; in WhatsApp antwoord je met `ja`, `ja 12`, `ja alles`, `nee 12: reden` of `pas aan 12: ...`.

Nieuwe tools en velden voor Hermes: `list_proposals` geeft `nr`, `withdraw_proposal` neemt een id of nummer, het antwoord op een voorstel noemt het nummer.

## Routine (advies)

| Moment | Wat |
|---|---|
| Dagstart (10 min) | 1 tot 3 kerntaken kiezen |
| Dagafsluiting (10 min) | Losse eindjes noteren, morgen klaarzetten |
| Weekreview (30 tot 45 min, vrijdag) | Alle klanten en projecten langs, volgende week plannen, uren en openstaande facturen checken |
| Maandelijks | Facturen versturen, administratie bijwerken, cashflow bekijken |
| Per kwartaal | Btw-aangifte, terugkijken op omzet en doelen |
| Jaarlijks | IB-aangifte, tarieven herzien, jaarplan |

Verder: een **ideale week** in de agenda met vaste blokken voor dagstart, diep werk, administratie, sport, pauzes en een vast eindtijdstip. Sport plannen als afspraak, niet als taak. Gewoontetracker eventueel later, en dan eenvoudig.

## Klanten (geïmporteerd uit Notion)

| Bedrijf | Contactpersoon |
|---|---|
| Vobis | Robin Eefting |
| Huurconsult | Merel Bruntink |
| Aljasyogaforyou | Alja |
| SVWW | Diana Ipema |
| JS Interieurwerken | Jeffrey Strijk |
| NK Technical Services | Nick Kremer |

Plus één taak: "Handleiding webbeheer" (SVWW). De Notion-workspace "Freelance Business OS" blijft bestaan als archief.

## Openstaande punten

### Nu
- [ ] Lokale map `marc-os` op de Mac bijwerken (`git pull`, daarna `npm install` voor de pgvector-extensie) en `npm run local`: migraties 0007 (instellingen) en 0008 (second brain) draaien vanzelf
- [ ] Embedding-provider kiezen (Voyage aanbevolen), API-sleutel aanmaken en de provider opnemen in het leveranciersregister (ISO 27001); daarna `EMBEDDING_PROVIDER` en `EMBEDDING_API_KEY` in `.env` (VPS) of `.env.local` (lokaal)
- [ ] Op de Mac `node -v` controleren (moet 22 of hoger zijn), dan `npm run local` en het klantdossier en de afspraken per klant invullen
- [ ] Back-upsleutel (`BACKUP_PASSPHRASE`) in de wachtwoordmanager (controleren)
- [ ] Mail en website van marclonsain.nl testen na de verhuizing (testmail, site bekijken); DKIM bij Hostinger-mail aanzetten
- [ ] Leveranciersregister ISO 27001: Hostinger (VPS, Düsseldorf), Apple/Google push-diensten (alleen versleutelde meldingstekst)
- [x] Ochtendbriefing, dagafsluiting en weekreview als vaste routines (gesprek 13): lopen vanzelf na `update.sh`
- [ ] Op de VPS: `update.sh` (migratie 0014, cron voor routines, nieuwe Hermes-config met plugin)
- [ ] Apart WhatsApp-nummer voor Hermes regelen (prepaid), daarna `whatsapp-setup.sh` en een eerste bericht sturen
- [ ] Hermes → Routines nalopen: tijden, welke naar WhatsApp en welke als pushmelding
- [ ] Leveranciersregister ISO 27001: WhatsApp (Meta) voor berichten met Hermes
- [x] Op de VPS: `update.sh` (migratie 0013) en `hermes-setup.sh` (18 november)
- [ ] In de app de chat met Hermes proberen en een voorstel goedkeuren
- [ ] Leveranciersregister ISO 27001: Anthropic (Claude API voor Hermes); bij Anthropic controleren dat API-gegevens niet voor training worden gebruikt en de DPA vastleggen
- [ ] Instellingen → Hermes: nalopen wat zonder akkoord mag
- [ ] Lokale map `~/marc-os` op de Mac bijwerken (`git pull`): staat op gesprek 12 (`6c1ec4a`)
- [ ] Na `update.sh`: agenda-links (ICS) toevoegen op Instellingen → Agenda
- [ ] Dagritmes nalopen en aanpassen (Planning → Dagritme): tijden, blokken, welke een herinnering geven
- [ ] Eerste gewoontes toevoegen (Planning → Gewoontes), eventueel met automatisch afvinken uit Apple Health
- [ ] Na `update.sh`: Health Auto Export op de iPhone instellen (Instellingen → Apple Health: URL, sleutel, twee automatiseringen voor metingen en trainingen), één keer de laatste 90 dagen sturen
- [ ] In Virtuagym en Foodvisor schrijven naar Apple Health aanzetten en in de Gezondheid-app controleren of trainingen en voeding er staan
- [ ] Gezondheidsdoelen instellen op de pagina Gezondheid
- [ ] Na `update.sh` (migratie 0012): eerste doelen kiezen op Doelen (voorbeelden uit de propositie met één klik) en een hoofddoel voor de cockpit aanwijzen. Zolang Afspraken, Uren en Pipeline uit staan, tellen omzet, MRR, uren en uurtarief nog niet mee: kies voor nu een doel dat al werkt (sport, leren, gewoonte, handmatig of mijlpalen) als hoofddoel
- [ ] Leeronderwerpen toevoegen op Leren (bijv. de jaarlijkse Wwft-training)

### Domein
- [x] Verhuizing marclonsain.nl naar Hostinger (18 november 2026)

### Later / ideeën
- [ ] Moneybird-koppeling (facturen en uren uitlezen, heeft een API)
- [ ] Doelen per maand/kwartaal als eigen object in de app
- [x] Snelle invoer op de telefoon: WhatsApp met Hermes, ook spraak (gesprek 13)
- [ ] Extra gebieden (bijv. vereniging) als dat nodig blijkt
- [ ] Bijlagen: foto of document via WhatsApp aan Hermes direct als bijlage in de inbox, paperclip met aantal in lijsten, mee in de Obsidian-export, omvang tonen op Instellingen
- [ ] Gewoontes: pauzeren (vakantie) zonder de reeks te breken, meer dan één tijdstip per dag, een routine als groep gewoontes die je achter elkaar afvinkt
