import Link from "next/link";

/*
 * Bouwstenen uit het design van 2 december (donker, MLC-huisstijl).
 * Paneel met een kop in hoofdletters, KPI-tegel, statuslabel, voortgangsbalk, lijstregel en tabs.
 * Alles in de kleurrollen uit globals.css, zodat elk scherm dezelfde taal spreekt.
 */

type Tone = "diep" | "rood" | "ok" | "steen";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/** Paneel: kaart met een kop (label links, kleine toelichting of link rechts) en een haarlijn eronder. */
export function Panel({
  label,
  aside,
  children,
  className,
  bodyClassName,
  accent = false,
  id,
}: {
  label?: React.ReactNode;
  aside?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
  /** Diep-rand en tweede tint: voor wat nu telt (chief of staff, hoofddoel) */
  accent?: boolean;
  id?: string;
}) {
  return (
    <section id={id} className={cx("rounded-md border", accent ? "border-diep/70 bg-parel" : "border-lijn bg-vlak", className)}>
      {(label || aside) && (
        <header className="flex items-center justify-between gap-3 border-b border-lijn px-5 py-3.5">
          {label ? <h2 className={cx("text-xs uppercase tracking-[0.18em]", accent ? "text-diep" : "text-steen")}>{label}</h2> : <span />}
          {(aside || aside === 0) && <div className="shrink-0 text-xs text-steen">{aside}</div>}
        </header>
      )}
      <div className={cx("px-5 py-4", bodyClassName)}>{children}</div>
    </section>
  );
}

/** KPI-tegel: label, groot getal en een regel eronder. */
export function Kpi({ label, value, sub, tone, href }: { label: React.ReactNode; value: React.ReactNode; sub?: React.ReactNode; tone?: Tone; href?: string }) {
  const body = (
    <>
      <p className="text-xs uppercase tracking-[0.18em] text-steen">{label}</p>
      <p className={cx("mt-2 text-[28px] font-bold leading-none tabular-nums", tone ? TEXT[tone] : "text-nacht")}>{value}</p>
      {sub && <p className="mt-2 truncate text-xs text-steen">{sub}</p>}
    </>
  );
  const cls = "block min-w-0 rounded-md border border-lijn bg-vlak px-5 py-4";
  return href ? (
    <Link href={href} className={cx(cls, "transition-colors hover:border-steen")}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

/** Rij KPI-tegels: twee per rij op de telefoon, vier op de Mac. */
export function KpiRow({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">{children}</div>;
}

const TEXT: Record<Tone, string> = { diep: "text-diep", rood: "text-rood", ok: "text-ok", steen: "text-steen" };
const BADGE: Record<Tone, string> = {
  diep: "border-diep bg-diep text-op-nacht",
  rood: "border-rood text-rood",
  ok: "border-ok text-ok",
  steen: "border-lijn text-steen",
};
const DOT: Record<Tone, string> = { diep: "bg-diep", rood: "bg-rood", ok: "bg-ok", steen: "bg-steen" };
const BAR: Record<Tone, string> = { diep: "bg-diep", rood: "bg-rood", ok: "bg-ok", steen: "bg-steen" };

/** Statuslabel in hoofdletters: NU, RISICO, OK. */
export function Badge({ tone = "steen", children, className }: { tone?: Tone; children: React.ReactNode; className?: string }) {
  return <span className={cx("badge", BADGE[tone], className)}>{children}</span>;
}

/** Klein statusbolletje voor lijsten (doelen, signalen). */
export function Dot({ tone = "steen", className }: { tone?: Tone; className?: string }) {
  return <span aria-hidden className={cx("inline-block h-1.5 w-1.5 shrink-0 rounded-full", DOT[tone], className)} />;
}

/** Voortgangsbalk: dunne lijn in Diep op een donkere baan. */
export function Bar({ value, max = 1, tone = "diep", className }: { value: number; max?: number; tone?: Tone; className?: string }) {
  const pct = max > 0 ? Math.max(0, Math.min(100, (value / max) * 100)) : 0;
  return (
    <div className={cx("h-1 w-full overflow-hidden rounded-full bg-lijn", className)} role="progressbar" aria-valuemin={0} aria-valuemax={max} aria-valuenow={value}>
      <div className={cx("h-full rounded-full", BAR[tone])} style={{ width: `${pct}%` }} />
    </div>
  );
}

/** Lijstregel: links iets kleins (vinkje, tijd, bolletje), dan titel en meta, rechts knoppen of een label. */
export function Row({
  lead,
  title,
  meta,
  aside,
  href,
  className,
}: {
  lead?: React.ReactNode;
  title: React.ReactNode;
  meta?: React.ReactNode;
  aside?: React.ReactNode;
  href?: string;
  className?: string;
}) {
  const text = (
    <div className="min-w-0 flex-1">
      <p className="truncate text-[15px] text-nacht">{title}</p>
      {meta && <p className="mt-0.5 truncate text-xs text-steen">{meta}</p>}
    </div>
  );
  return (
    <div className={cx("flex items-center gap-3 border-b border-lijn py-3 last:border-b-0", className)}>
      {lead}
      {href ? (
        <Link href={href} className="min-w-0 flex-1 hover:[&_p:first-child]:underline">
          {text}
        </Link>
      ) : (
        text
      )}
      {aside && <div className="flex shrink-0 items-center gap-2">{aside}</div>}
    </div>
  );
}

/** Lege staat in een paneel. */
export function Empty({ children }: { children: React.ReactNode }) {
  return <p className="py-2 text-sm text-steen">{children}</p>;
}

type TabItem = { href: string; label: React.ReactNode; count?: number };

/** Tabs als knoppenblok (Alles / Zakelijk / Privé) of onderstreept (Week / Maand). */
export function Tabs({ items, active, variant = "pill", className }: { items: TabItem[]; active: string; variant?: "pill" | "line"; className?: string }) {
  if (variant === "line") {
    return (
      <nav className={cx("flex flex-wrap gap-x-5 gap-y-2 border-b border-lijn", className)}>
        {items.map((t) => (
          <Link key={t.href} href={t.href} className={cx("-mb-px", t.href === active ? "tab-active" : "tab")}>
            {t.label}
            {t.count ? <span className="ml-1.5 text-xs text-steen">{t.count}</span> : null}
          </Link>
        ))}
      </nav>
    );
  }
  return (
    <nav className={cx("inline-flex rounded-sm border border-lijn bg-vlak p-1", className)}>
      {items.map((t) => (
        <Link
          key={t.href}
          href={t.href}
          className={cx("rounded-sm px-3.5 py-1.5 text-sm transition-colors", t.href === active ? "bg-parel font-bold text-nacht" : "text-steen hover:text-nacht")}
        >
          {t.label}
          {t.count ? <span className="ml-1.5 text-xs text-steen">{t.count}</span> : null}
        </Link>
      ))}
    </nav>
  );
}

/** Tweekoloms pagina: flexibel links, vaste kolom van 400px rechts op brede schermen. */
export function Columns({ main, side, className }: { main: React.ReactNode; side: React.ReactNode; className?: string }) {
  return (
    <div className={cx("grid gap-6 xl:grid-cols-[minmax(0,1fr)_400px]", className)}>
      <div className="min-w-0 space-y-6">{main}</div>
      <div className="min-w-0 space-y-6">{side}</div>
    </div>
  );
}
