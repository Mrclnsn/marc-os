import Link from "next/link";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { RecipeForm } from "@/components/grocery-parts";

export const metadata = { title: "Nieuw recept" };

export default function NewRecipePage() {
  return (
    <div className="space-y-8">
      <PageHeader eyebrow={<Link href="/boodschappen/recepten" className="hover:text-nacht">Recepten</Link>} title="Nieuw recept" />
      <Panel title="Recept">
        <div className="p-4"><RecipeForm /></div>
      </Panel>
    </div>
  );
}
