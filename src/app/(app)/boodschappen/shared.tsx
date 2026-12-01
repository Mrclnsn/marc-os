import Link from "next/link";
import type { SlimProduct } from "@/components/grocery-parts";
import { formatEuro } from "@/lib/money";
import { UNIT_LABEL, type Product } from "@/lib/grocery-match";

export function slim(p: Product): SlimProduct {
  return {
    name: p.name,
    link: p.link,
    priceCents: p.priceCents,
    sizeText: p.sizeText,
    perUnit: p.perUnitCents != null && p.size ? `${formatEuro(p.perUnitCents)} ${UNIT_LABEL[p.size.unit]}` : null,
  };
}

export function GroceryTabs({ active }: { active: "lijst" | "recepten" }) {
  return (
    <div className="flex flex-wrap items-center gap-4">
      <Link href="/boodschappen" className={active === "lijst" ? "tab-active" : "tab"}>Lijst</Link>
      <Link href="/boodschappen/recepten" className={active === "recepten" ? "tab-active" : "tab"}>Recepten</Link>
    </div>
  );
}
