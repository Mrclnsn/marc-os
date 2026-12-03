import Link from "next/link";
import type { SlimProduct } from "@/components/grocery-parts";
import { formatEuro } from "@/lib/money";
import { UNIT_LABEL, type Product } from "@/lib/grocery-match";
import { dealHint, OFFERS_SOURCE, untilLabel, type ProductOffer } from "@/lib/grocery-offers";

/** Product voor de browser, met de actie als die er is (prijs per stuk is dan wat Marc gemiddeld betaalt). */
export function slim(p: Product & { offer?: ProductOffer }): SlimProduct {
  const o = p.offer;
  return {
    name: p.name,
    link: p.link,
    priceCents: p.priceCents,
    lineCents: o ? o.lineCents : null,
    sizeText: p.sizeText,
    perUnit: p.perUnitCents != null && p.size ? `${formatEuro(p.perUnitCents)} ${UNIT_LABEL[p.size.unit]}` : null,
    offer: o ? { label: o.label, until: untilLabel(o), applied: o.applied, regularCents: o.regularCents, hint: dealHint(p) } : null,
  };
}

/** Verplichte bronvermelding op elk scherm met acties. */
export function OffersCredit() {
  return (
    <>
      Aanbiedingen via{" "}
      <a href={OFFERS_SOURCE.url} target="_blank" rel="noreferrer" className="text-diep hover:underline">
        {OFFERS_SOURCE.name}
      </a>
    </>
  );
}

export function GroceryTabs({ active }: { active: "lijst" | "recepten" }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Link href="/boodschappen" className={active === "lijst" ? "tab-active" : "tab"}>Lijst</Link>
      <Link href="/boodschappen/recepten" className={active === "recepten" ? "tab-active" : "tab"}>Recepten</Link>
    </div>
  );
}
