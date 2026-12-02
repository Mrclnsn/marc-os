import { HbClient } from "@/components/hb/HbClient";

export const dynamic = "force-dynamic";
export const metadata = { title: "Geld privé" };

/**
 * Geld privé (2 december): de schermen van het vroegere Huishoudboekje, in het donkere ontwerp.
 * Alle paden onder /geld/prive gaan naar dezelfde app; die regelt zelf de tabs en schermen.
 */
export default function PrivateMoneyPage() {
  return <HbClient />;
}
