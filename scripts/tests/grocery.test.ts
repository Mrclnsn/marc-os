// Draai met: npx tsx scripts/tests/grocery.test.ts
import assert from "node:assert/strict";
import { candidates, parseIngredient, parseSize, queryTokens, swapSuggestion, toProduct, type Product, type RawProduct } from "../../src/lib/grocery-match";

assert.deepEqual(parseSize("6 x 0,33 l"), { qty: 6 * 0.33, unit: "l" });
assert.deepEqual(parseSize("500 g"), { qty: 0.5, unit: "kg" });
assert.deepEqual(parseSize("1.5 L"), { qty: 1.5, unit: "l" });
assert.deepEqual(parseSize("per stuk"), { qty: 1, unit: "st" });
assert.deepEqual(parseSize("", "Amstel Pils 24x330ML"), { qty: 24 * 0.33, unit: "l" });
assert.deepEqual(parseSize("330 ml", "Amstel pils 4-pack"), { qty: 4 * 0.33, unit: "l" });
assert.deepEqual(parseSize("318 g", "Witte Eieren M/L 6 Stuks"), { qty: 6, unit: "st" });
assert.equal(parseSize("", "Heineken"), null);

assert.deepEqual(queryTokens("2 liter halfvolle melk"), ["halfvolle", "melk"]);
assert.deepEqual(parseIngredient("500 g gehakt", 1.5), { name: "gehakt", amount: "750 g" });
assert.deepEqual(parseIngredient("2 uien"), { name: "uien", amount: "2" });
assert.deepEqual(parseIngredient("zout"), { name: "zout", amount: null });

const mk = (shop: "ah" | "jumbo" | "lidl", rows: RawProduct[]) => rows.map((r) => toProduct(shop, r)).filter(Boolean) as Product[];
const ah = mk("ah", [
  { n: "AH Digestive melk", l: "1", p: 1.19, s: "300 g" },
  { n: "AH Halfvolle melk", l: "2", p: 1.25, s: "1,5 l" },
  { n: "AH Volle melk", l: "3", p: 1.39, s: "1 l" },
  { n: "Amstel Pilsener bier 6-pack", l: "4", p: 6.49, s: "6 x 0,33 l" },
  { n: "AH Melk chocolade reep", l: "5", p: 0.99, s: "100 g" },
]);
const lidl = mk("lidl", [
  { n: "Halfvolle choco melk", l: "6", p: 0.68, s: "1 L" },
  { n: "Halfvolle melk", l: "7", p: 0.99, s: "1 L" },
  { n: "Perlenbacher pils", l: "8", p: 3.49, s: "6 x 0,33 l" },
  { n: "display", l: "9", p: 0.01, s: "" },
]);
assert.equal(lidl.length, 3, "producten van 1 cent vallen weg");
assert.equal(candidates(ah, "melk")[0]!.name, "AH Halfvolle melk", "melk = goedkoopste melk per liter, geen koek of chocolade");
assert.equal(candidates(lidl, "melk")[0]!.name, "Halfvolle melk", "geen chocomelk als je melk zoekt");
assert.equal(candidates(lidl, "choco melk")[0]!.name, "Halfvolle choco melk");
const amstel = candidates(ah, "Amstel pils")[0]!;
assert.equal(amstel.name, "Amstel Pilsener bier 6-pack");
const swap = swapSuggestion({ ah, jumbo: [], lidl }, "Amstel pils", amstel);
assert.equal(swap?.to.name, "Perlenbacher pils");
assert.ok(swap!.savingPct >= 40);
assert.equal(swapSuggestion({ ah, jumbo: [], lidl }, "pils", amstel), null, "geen merk getypt: geen ruilvoorstel");
console.log("grocery: alle tests geslaagd");
