import Link from "next/link";

/** Donkere schil voor de telefoonschermen uit design v3 (Mijn dag, Dagplan, Focus). Op de Mac één smalle kolom. */
export function PhoneShell({ children, tabs = true, active }: { children: React.ReactNode; tabs?: boolean; active?: "dag" | "plan" | "focus" }) {
  const items = [
    { key: "dag", href: "/dag", label: "Briefing" },
    { key: "plan", href: "/dag/plan", label: "Dagplan" },
    { key: "focus", href: "/focus", label: "Focus" },
  ] as const;
  return (
    <div className="nachtstand -mx-5 -mb-28 -mt-8 min-h-dvh px-5 pb-40 pt-5 md:-mx-12 md:-mb-16 md:-mt-12 md:px-8 md:pb-28 md:pt-10">
      <div className="mx-auto max-w-xl space-y-6">
        {tabs && (
          <nav className="flex gap-5 border-b border-lijn">
            {items.map((i) => (
              <Link key={i.key} href={i.href} className={active === i.key ? "tab-active" : "tab"}>
                {i.label}
              </Link>
            ))}
          </nav>
        )}
        {children}
      </div>
    </div>
  );
}
