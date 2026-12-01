import Link from "next/link";

/** Wissel tussen het zakelijke geld (MLC, Moneybird) en het privégeld (Huishoudboekje, Firefly). */
export function MoneySwitch({ active }: { active: "zakelijk" | "prive" }) {
  return (
    <div className="flex items-center gap-4">
      <Link href="/geld" className={active === "zakelijk" ? "tab-active" : "tab"}>Zakelijk</Link>
      <Link href="/geld/prive" className={active === "prive" ? "tab-active" : "tab"}>Privé</Link>
    </div>
  );
}
