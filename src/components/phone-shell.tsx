import { PageHeader } from "./brand";
import { Tabs } from "./ui";

/**
 * Schil voor Mijn dag, Dagplan en Focus (design 2 december): de paginakop met rechts de tabs
 * Mijn dag / Dagplan / Focus. Mijn dag gebruikt de volle breedte; Dagplan en Focus blijven smaller.
 */
export function PhoneShell({
  children,
  active,
  eyebrow,
  title,
  sub,
  wide = false,
}: {
  children: React.ReactNode;
  active: "dag" | "plan" | "focus";
  eyebrow?: React.ReactNode;
  title: React.ReactNode;
  sub?: React.ReactNode;
  wide?: boolean;
}) {
  const items = [
    { href: "/dag", label: "Mijn dag" },
    { href: "/dag/plan", label: "Dagplan" },
    { href: "/focus", label: "Focus" },
  ];
  const href = active === "dag" ? "/dag" : active === "plan" ? "/dag/plan" : "/focus";
  return (
    <div className="space-y-6">
      <PageHeader eyebrow={eyebrow} title={title} sub={sub}>
        <Tabs items={items} active={href} />
      </PageHeader>
      <div className={`-mt-2 space-y-6 ${wide ? "" : "max-w-3xl"}`}>{children}</div>
    </div>
  );
}
