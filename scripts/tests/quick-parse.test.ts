// Draai met: npx tsx scripts/tests/quick-parse.test.ts
import assert from "node:assert/strict";
import { parseQuickTask, resolveDate } from "../../src/lib/quick-parse";

const T = "2026-12-01"; // dinsdag
const clients = [{ id: "c1", name: "Vobis" }, { id: "c2", name: "Bakkerij De Wit" }];
const projects = [{ id: "p1", name: "Website Vobis" }];
const p = (s: string) => parseQuickTask(s, T, { clients, projects });

let r = p("Offerte Vobis morgen 14:00 1u !1 @Vobis");
assert.equal(r.title, "Offerte Vobis");
assert.equal(r.planDate, "2026-12-02");
assert.equal(r.planTime, "14:00");
assert.equal(r.estimateMin, 60);
assert.equal(r.priority, 1);
assert.equal(r.clientId, "c1");

r = p("BTW-aangifte voor 31 jan #zakelijk");
assert.equal(r.title, "BTW-aangifte");
assert.equal(r.dueDate, "2027-01-31");
assert.equal(r.area, "zakelijk");
assert.equal(r.planDate, undefined);

r = p("Contract terug wacht op Jan de Vries");
assert.equal(r.status, "waiting");
assert.equal(r.waitingFor, "Jan de Vries");
assert.equal(r.title, "Contract terug");

r = p("Planten water geven elke za #privé");
assert.equal(r.recurrence, "weekly");
assert.equal(r.planDate, "2026-12-05");
assert.equal(r.area, "prive");
assert.equal(r.title, "Planten water geven");

r = p("Bellen met Bakkerij @Bakkerij-De-Wit vrijdag om 9u 30 min");
assert.equal(r.clientId, "c2");
assert.equal(r.planDate, "2026-12-04");
assert.equal(r.planTime, "09:00");
assert.equal(r.estimateMin, 30);

r = p("Homepage teksten @Website-Vobis volgende week");
assert.equal(r.projectId, "p1");
assert.equal(r.planDate, "2026-12-07");

r = p("Iets met 3 dingen"); // geen herkenning
assert.equal(r.title, "Iets met 3 dingen");
assert.equal(r.planDate, undefined);

r = p("Belastingdienst bellen @Onbekend dinsdag");
assert.equal(r.title, "Belastingdienst bellen @Onbekend");
assert.equal(r.planDate, "2026-12-01");

assert.equal(resolveDate("15-12", T), "2026-12-15");
assert.equal(resolveDate("1 nov", T), "2027-11-01");
assert.equal(resolveDate("over 2 weken", T), "2026-12-15");
assert.equal(resolveDate("31-2", T), null);
console.log("quick-parse: alle tests geslaagd");
