"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { Beeldmerk } from "./brand";
import { SearchButton } from "./command-palette";
import type { ModuleKey, Modules } from "@/lib/modules";
import { isGroupOpen, parseOpened, toggleGroup, type MenuState } from "@/lib/nav-groups";

type Item = { href: string; label: string; module?: ModuleKey };
type Group = { key: string; label: string | null; items: Item[] };

/**
 * Menu per onderdeel van Marc's leven (2 december). Bovenaan de chief of staff (Hermes) en wat elke dag
 * nodig is; daaronder groepen die op de Mac standaard ingeklapt zijn en die je zelf uitklapt (onthouden
 * per apparaat; de groep van de open pagina staat open, maar kun je ook inklappen tot je verder navigeert). Op de telefoon
 * staan de groepen in één overzicht achter "Meer" in de onderbalk.
 */
const GROUPS: Group[] = [
  { key: "assistent", label: null, items: [{ href: "/hermes", label: "Chief of staff" }] },
  { key: "dag", label: null, items: [{ href: "/", label: "Vandaag" }, { href: "/dag", label: "Mijn dag" }, { href: "/inbox", label: "Inbox" }] },
  {
    key: "plannen",
    label: "Plannen",
    items: [
      { href: "/planning", label: "Planning" },
      { href: "/taken", label: "Taken" },
      { href: "/projecten", label: "Projecten" },
      { href: "/doelen", label: "Doelen" },
      { href: "/reviews", label: "Reviews" },
    ],
  },
  {
    key: "werk",
    label: "Werk",
    items: [
      { href: "/klanten", label: "Klanten" },
      { href: "/pipeline", label: "Pipeline", module: "pipeline" },
      { href: "/afspraken", label: "Afspraken", module: "afspraken" },
      { href: "/uren", label: "Uren", module: "uren" },
      { href: "/websites", label: "Websites", module: "websites" },
      { href: "/aangiftes", label: "Aangiftes", module: "aangiftes" },
      { href: "/geld", label: "Geld zakelijk" },
    ],
  },
  {
    key: "leven",
    label: "Gezondheid en leven",
    items: [
      { href: "/gezondheid", label: "Gezondheid" },
      { href: "/planning/gewoontes", label: "Gewoontes" },
      { href: "/leren", label: "Leren" },
      { href: "/dagboek", label: "Dagboek" },
      { href: "/media", label: "Media" },
    ],
  },
  {
    key: "thuis",
    label: "Thuis en geld",
    items: [
      { href: "/geld/prive", label: "Privégeld" },
      { href: "/vaste-lasten", label: "Vaste lasten" },
      { href: "/boodschappen", label: "Boodschappen" },
      { href: "/verlanglijst", label: "Verlanglijst" },
    ],
  },
  {
    key: "kennis",
    label: "Kennis",
    items: [
      { href: "/notities", label: "Notities" },
      { href: "/notities/bronnen", label: "Bronnen" },
      { href: "/notities/grafiek", label: "Grafiek" },
    ],
  },
];

/** Vaste plekken in de onderbalk op de telefoon; de vijfde is "Meer". */
const BOTTOM: Item[] = [
  { href: "/", label: "Vandaag" },
  { href: "/dag", label: "Mijn dag" },
  { href: "/taken", label: "Taken" },
  { href: "/inbox", label: "Inbox" },
];
const SETTINGS: Item = { href: "/instellingen", label: "Instellingen" };
const STORE = "marcos:menu-open";

export function Nav({ inbox, pending = 0, footer, modules }: { inbox: number; pending?: number; footer: React.ReactNode; modules: Modules }) {
  const path = usePathname();
  const groups = GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !i.module || modules[i.module]) })).filter((g) => g.items.length);
  // Het langste passende adres wint: /geld/prive is Privégeld, niet Geld zakelijk
  const all = [...groups.flatMap((g) => g.items), SETTINGS];
  const match = all
    .filter((i) => (i.href === "/" ? path === "/" : path === i.href || path.startsWith(`${i.href}/`)))
    .sort((a, b) => b.href.length - a.href.length)[0]?.href;
  const active = (href: string) => href === match;
  const badge = (href: string) => (href === "/inbox" ? inbox : href === "/hermes" ? pending : 0);

  const [menu, setMenu] = useState<MenuState>({ opened: [], collapsedActive: null });
  const [sheet, setSheet] = useState(false);
  const [shownPath, setShownPath] = useState(path);
  if (shownPath !== path) {
    // Na navigeren het telefoonmenu sluiten en de groep van de nieuwe pagina weer tonen
    setShownPath(path);
    setSheet(false);
    setMenu((m) => ({ ...m, collapsedActive: null }));
  }
  useEffect(() => {
    let stored: string | null = null;
    try {
      stored = localStorage.getItem(STORE);
    } catch {}
    const opened = parseOpened(stored);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- eenmalig de bewaarde keuze laden na de eerste weergave
    setMenu((m) => ({ ...m, opened }));
  }, []);
  useEffect(() => {
    document.body.style.overflow = sheet ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [sheet]);
  const toggle = (key: string, hasActive: boolean) => {
    const next = toggleGroup(key, hasActive, menu);
    setMenu(next);
    try {
      localStorage.setItem(STORE, JSON.stringify(next.opened));
    } catch {}
  };
  // iOS: met het toetsenbord open schuift een vaste onderbalk mee omhoog en blijft soms hangen.
  // Verberg hem zolang er een tekstvak actief is, en zet de pagina daarna recht.
  useEffect(() => {
    const isField = (el: EventTarget | null) => el instanceof HTMLElement && (el.matches("input:not([type=checkbox]):not([type=radio]):not([type=range]), textarea, select") || el.isContentEditable);
    const onIn = (e: FocusEvent) => {
      if (isField(e.target) && window.matchMedia("(max-width: 767px)").matches) document.documentElement.classList.add("toetsenbord");
    };
    const onOut = () => {
      setTimeout(() => {
        if (isField(document.activeElement)) return;
        document.documentElement.classList.remove("toetsenbord");
        window.scrollTo(window.scrollX, window.scrollY);
      }, 50);
    };
    document.addEventListener("focusin", onIn);
    document.addEventListener("focusout", onOut);
    return () => {
      document.removeEventListener("focusin", onIn);
      document.removeEventListener("focusout", onOut);
      document.documentElement.classList.remove("toetsenbord");
    };
  }, []);
  const moreOn = sheet || (!!match && !BOTTOM.some((b) => b.href === match));

  return (
    <>
      {/* Desktop: Nacht-zijbalk met groepen */}
      <nav className="fixed inset-y-0 left-0 hidden w-60 flex-col border-r border-lijn/60 bg-zijbalk text-nacht md:flex">
        <Link href="/" className="flex items-center gap-3 px-6 pb-5 pt-7">
          <Beeldmerk className="h-7 w-auto" color="#fff" strokeWidth={22} />
          <span className="leading-tight">
            <span className="block text-lg font-bold tracking-tight">Marc OS</span>
            <span className="block text-[9px] uppercase tracking-[0.2em] text-steen">Marc Lonsain Consultancy</span>
          </span>
        </Link>
        <SidebarSearch />
        <div className="flex flex-1 flex-col overflow-y-auto px-4 pb-2">
          {groups.map((g) => {
            const hasActive = g.items.some((i) => active(i.href));
            const open = isGroupOpen(g.key, !!g.label, hasActive, menu);
            const count = g.items.reduce((n, i) => n + badge(i.href), 0);
            return (
              <div key={g.key} className={g.label ? "mt-4" : "mt-1 first:mt-0"}>
                {g.label && (
                  <button
                    type="button"
                    onClick={() => toggle(g.key, hasActive)}
                    aria-expanded={open}
                    className="flex w-full items-center justify-between px-3 py-1.5 text-[11px] uppercase tracking-[0.2em] text-steen transition-colors hover:text-nacht"
                  >
                    <span>{g.label}</span>
                    <span className="flex items-center gap-2">
                      {!open && count > 0 && <span className="text-[11px] font-bold tracking-normal text-diep">{count}</span>}
                      <span aria-hidden className={`inline-block transition-transform ${open ? "rotate-90" : ""}`}>›</span>
                    </span>
                  </button>
                )}
                {open && (
                  <div className="flex flex-col gap-0.5">
                    {g.items.map((i) => (
                      <NavLink key={i.href} item={i} on={active(i.href)} badge={badge(i.href)} />
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
        <div className="mx-4 flex items-center justify-between gap-3 border-t border-lijn py-4">
          <Link href={SETTINGS.href} className={`px-2 text-sm transition-colors ${active(SETTINGS.href) ? "font-bold text-nacht" : "text-sub hover:text-nacht"}`}>
            {SETTINGS.label}
          </Link>
          <div className="px-2">{footer}</div>
        </div>
      </nav>

      {/* Mobiel: rustige kop, onderbalk met Meer */}
      <div className="sticky top-0 z-10 flex items-center justify-between border-b border-lijn/60 bg-zijbalk px-4 py-3 text-nacht md:hidden">
        <Link href="/" className="flex shrink-0 items-center gap-2">
          <Beeldmerk className="h-5 w-auto" color="#fff" strokeWidth={22} />
          <span className="whitespace-nowrap font-bold">Marc OS</span>
        </Link>
        <SearchButton className="shrink-0 text-sub hover:text-nacht" />
      </div>

      {sheet && (
        <div className="fixed inset-0 z-[25] overflow-y-auto bg-zijbalk px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-4 text-nacht md:hidden" role="dialog" aria-label="Menu">
          <div className="mb-4 flex items-center justify-between">
            <span className="text-2xl font-bold">Meer</span>
            <button type="button" onClick={() => setSheet(false)} className="px-2 py-1 text-sm text-sub" aria-label="Menu sluiten">
              Sluiten
            </button>
          </div>
          <div className="space-y-5">
            {groups.map((g) => (
              <section key={g.key}>
                {g.label && <h2 className="mb-2 text-[11px] uppercase tracking-[0.2em] text-steen">{g.label}</h2>}
                <div className="grid grid-cols-2 gap-2">
                  {g.items.map((i) => (
                    <Link
                      key={i.href}
                      href={i.href}
                      onClick={() => setSheet(false)}
                      className={`flex items-center justify-between rounded-sm border px-3 py-2.5 text-[15px] ${
                        active(i.href) ? "border-diep bg-parel font-bold text-nacht" : "border-lijn bg-vlak text-grafiet"
                      }`}
                    >
                      <span className="truncate">{i.label}</span>
                      {badge(i.href) > 0 && <span className="ml-2 text-xs font-bold text-diep">{badge(i.href)}</span>}
                    </Link>
                  ))}
                </div>
              </section>
            ))}
            <Link href={SETTINGS.href} onClick={() => setSheet(false)} className="block rounded-sm border border-lijn bg-vlak px-3 py-2.5 text-[15px] text-grafiet">
              Instellingen
            </Link>
          </div>
        </div>
      )}

      <nav className="onderbalk fixed inset-x-0 bottom-0 z-[26] grid grid-cols-5 border-t border-lijn/60 bg-zijbalk pb-[env(safe-area-inset-bottom)] text-nacht md:hidden">
        {BOTTOM.map((i) => {
          const on = !sheet && active(i.href);
          return (
            <Link key={i.href} href={i.href} onClick={() => setSheet(false)} className={`relative py-3 text-center text-[13px] ${on ? "font-bold text-nacht" : "text-steen"}`}>
              {on && <span className="absolute inset-x-4 top-0 h-[3px] bg-diep" />}
              {i.label}
              {i.href === "/inbox" && inbox > 0 ? <span className="ml-1 text-[11px] font-bold text-diep">{inbox}</span> : null}
            </Link>
          );
        })}
        <button type="button" onClick={() => setSheet((s) => !s)} aria-expanded={sheet} className={`relative py-3 text-center text-[13px] ${moreOn ? "font-bold text-nacht" : "text-steen"}`}>
          {moreOn && <span className="absolute inset-x-4 top-0 h-[3px] bg-diep" />}
          {sheet ? "Sluiten" : "Meer"}
          {!sheet && pending > 0 ? <span className="ml-1 text-[11px] font-bold text-diep">{pending}</span> : null}
        </button>
      </nav>
    </>
  );
}

function NavLink({ item, on, badge }: { item: Item; on: boolean; badge: number }) {
  return (
    <Link
      href={item.href}
      className={`relative flex items-center justify-between rounded-sm px-3 py-2 text-[15px] transition-colors ${
        on ? "bg-parel font-bold text-nacht" : "text-grafiet hover:bg-parel/60 hover:text-nacht"
      }`}
    >
      {on && <span className="absolute inset-y-0 left-0 w-[3px] bg-diep" />}
      {item.label}
      {badge > 0 && <span className="min-w-5 text-right text-xs font-bold text-diep">{badge}</span>}
    </Link>
  );
}

function SidebarSearch() {
  return (
    <button
      type="button"
      onClick={() => window.dispatchEvent(new CustomEvent("marcos:zoeken", { detail: "" }))}
      className="mx-4 mb-4 flex items-center justify-between rounded-sm border border-lijn bg-vlak px-3 py-2 text-sm text-steen transition-colors hover:border-steen hover:text-nacht"
    >
      <span>Zoeken</span>
      <kbd className="font-sans text-[11px] text-steen">⌘K</kbd>
    </button>
  );
}
