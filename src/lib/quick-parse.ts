/**
 * Snelle invoer in gewone taal (1 december). Zonder pakketten, ook in de browser te gebruiken (voorbeeld onder het invoerveld).
 *
 *   "Offerte Vobis morgen 14:00 1u !1 @Vobis"          → plandatum morgen, om 14:00, 1 uur, hoge prioriteit, klant Vobis
 *   "BTW-aangifte voor 31 jan #zakelijk"                → deadline 31 januari
 *   "Contract terug wacht op Jan"                        → status wacht op, wacht op Jan
 *   "Planten water geven elke week za #privé"            → elke week, zaterdag, privé
 *
 * Wat herkend wordt, gaat uit de titel. Wat niet herkend wordt, blijft gewoon in de titel staan.
 */

export type QuickOption = { id: string; name: string };
export type ParsedTask = {
  title: string;
  planDate?: string;
  dueDate?: string;
  planTime?: string;
  estimateMin?: number;
  priority?: number;
  area?: "zakelijk" | "prive";
  clientId?: string;
  projectId?: string;
  status?: "waiting";
  waitingFor?: string;
  recurrence?: "daily" | "weekdays" | "weekly" | "monthly" | "yearly";
  /** Leesbare stukjes voor het voorbeeld onder het invoerveld */
  chips: string[];
};

const DAYS: Record<string, number> = { zo: 0, zondag: 0, ma: 1, maandag: 1, di: 2, dinsdag: 2, wo: 3, woensdag: 3, do: 4, donderdag: 4, vr: 5, vrijdag: 5, za: 6, zaterdag: 6 };
const MONTHS: Record<string, number> = { jan: 1, januari: 1, feb: 2, februari: 2, mrt: 3, maart: 3, apr: 4, april: 4, mei: 5, jun: 6, juni: 6, jul: 7, juli: 7, aug: 8, augustus: 8, sep: 9, sept: 9, september: 9, okt: 10, oktober: 10, nov: 11, november: 11, dec: 12, december: 12 };
const DAY_NAMES = ["zondag", "maandag", "dinsdag", "woensdag", "donderdag", "vrijdag", "zaterdag"];

const iso = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
const fromIso = (s: string) => new Date(`${s}T00:00:00Z`);
const addDays = (s: string, n: number) => {
  const d = fromIso(s);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};

const DAY_RE = Object.keys(DAYS).sort((a, b) => b.length - a.length).join("|");
const MONTH_RE = Object.keys(MONTHS).sort((a, b) => b.length - a.length).join("|");
// Eén datum-uitdrukking (zonder voorzetsel)
const DATE_EXPR = `(?:vandaag|morgen|overmorgen|volgende week|over \\d{1,3} (?:dagen|dag|weken|week)|(?:${DAY_RE})\\.?|\\d{1,2}(?:-|\\/)\\d{1,2}(?:(?:-|\\/)\\d{2,4})?|\\d{4}-\\d{2}-\\d{2}|\\d{1,2} (?:${MONTH_RE})\\.?(?: \\d{4})?)`;

/** Datum-uitdrukking naar ISO, gerekend vanaf vandaag (ISO). Weekdag = de eerstvolgende, vandaag telt mee. */
export function resolveDate(expr: string, today: string): string | null {
  const e = expr.toLowerCase().replace(/\.$/, "").trim();
  if (e === "vandaag") return today;
  if (e === "morgen") return addDays(today, 1);
  if (e === "overmorgen") return addDays(today, 2);
  if (e === "volgende week") {
    const dow = fromIso(today).getUTCDay();
    return addDays(today, ((8 - dow) % 7) || 7);
  }
  let m = /^over (\d{1,3}) (dagen|dag|weken|week)$/.exec(e);
  if (m) return addDays(today, Number(m[1]) * (m[2]!.startsWith("we") ? 7 : 1));
  if (e in DAYS) {
    const dow = fromIso(today).getUTCDay();
    return addDays(today, (DAYS[e]! - dow + 7) % 7);
  }
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(e);
  if (m) return e;
  const year = Number(today.slice(0, 4));
  const pick = (d: number, mo: number, y?: number) => {
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
    let yy = y ?? year;
    if (yy < 100) yy += 2000;
    let out = `${yy}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
    if (iso(fromIso(out)) !== out) return null; // 31 februari e.d.
    if (y == null && out < today) out = `${yy + 1}${out.slice(4)}`; // al geweest: volgend jaar
    return out;
  };
  m = /^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?$/.exec(e);
  if (m) return pick(Number(m[1]), Number(m[2]), m[3] ? Number(m[3]) : undefined);
  m = new RegExp(`^(\\d{1,2}) (${MONTH_RE})(?: (\\d{4}))?$`).exec(e);
  if (m) return pick(Number(m[1]), MONTHS[m[2]!]!, m[3] ? Number(m[3]) : undefined);
  return null;
}

const fmtDate = (s: string, today: string) => {
  if (s === today) return "vandaag";
  if (s === addDays(today, 1)) return "morgen";
  const d = fromIso(s);
  const diff = (d.getTime() - fromIso(today).getTime()) / 86400000;
  if (diff > 1 && diff < 7) return DAY_NAMES[d.getUTCDay()]!;
  return `${d.getUTCDate()} ${Object.keys(MONTHS).find((k) => MONTHS[k] === d.getUTCMonth() + 1 && k.length > 3) ?? ""}`.trim();
};

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]/g, "");

export function parseQuickTask(input: string, today: string, opts: { clients?: QuickOption[]; projects?: QuickOption[] } = {}): ParsedTask {
  let s = ` ${input.trim()} `;
  const out: ParsedTask = { title: input.trim(), chips: [] };
  const take = (re: RegExp, fn: (m: RegExpExecArray) => boolean | void) => {
    const m = re.exec(s);
    if (!m) return;
    if (fn(m) === false) return;
    s = `${s.slice(0, m.index)} ${s.slice(m.index + m[0].length)}`;
  };

  // Herhaling: "elke dag", "elke werkdag", "elke week", "elke maand", "elk jaar", "elke maandag"
  take(new RegExp(`\\s(?:elke|iedere|elk)\\s(dag|werkdag|week|maand|jaar|${DAY_RE})(?=\\s)`, "i"), (m) => {
    const w = m[1]!.toLowerCase();
    if (w === "dag") out.recurrence = "daily";
    else if (w === "werkdag") out.recurrence = "weekdays";
    else if (w === "week") out.recurrence = "weekly";
    else if (w === "maand") out.recurrence = "monthly";
    else if (w === "jaar") out.recurrence = "yearly";
    else {
      out.recurrence = "weekly";
      out.planDate = resolveDate(w, today) ?? undefined;
    }
    out.chips.push(`elke ${w}`);
  });

  // Wacht op iemand: "wacht op Jan", "wacht op Jan de Vries" (woorden met hoofdletter, of één woord)
  take(/\s(?:wacht(?:en)? op)\s((?:[A-ZÀ-Ý@][\w'À-ÿ-]*)(?:\s(?:van|de|der|den|het|ter|ten|op)?\s?[A-ZÀ-Ý][\w'À-ÿ-]*)*|\S+)(?=\s)/i, (m) => {
    out.status = "waiting";
    out.waitingFor = m[1]!.replace(/^@/, "");
    out.chips.push(`wacht op ${out.waitingFor}`);
  });

  // Deadline: "voor vrijdag", "uiterlijk 15 dec", "deadline 31-1"
  take(new RegExp(`\\s(?:voor|uiterlijk|deadline|uiterst)\\s(${DATE_EXPR})(?=\\s)`, "i"), (m) => {
    const d = resolveDate(m[1]!, today);
    if (!d) return false;
    out.dueDate = d;
    out.chips.push(`deadline ${fmtDate(d, today)}`);
  });

  // Plandatum: "morgen", "op vrijdag", "15 dec"
  if (!out.planDate) {
    take(new RegExp(`\\s(?:op\\s)?(${DATE_EXPR})(?=\\s)`, "i"), (m) => {
      const d = resolveDate(m[1]!, today);
      if (!d) return false;
      out.planDate = d;
    });
  }
  if (out.planDate) out.chips.unshift(fmtDate(out.planDate, today));

  // Tijd: "om 14:00", "14:00", "om 9u", "om 9.30"
  take(/\s(?:om\s)?([01]?\d|2[0-3])[:.]([0-5]\d)(?:\s?uur)?(?=\s)/i, (m) => {
    out.planTime = `${m[1]!.padStart(2, "0")}:${m[2]}`;
  });
  if (!out.planTime) {
    take(/\som\s([01]?\d|2[0-3])\s?(?:u|uur)(?=\s)/i, (m) => {
      out.planTime = `${m[1]!.padStart(2, "0")}:00`;
    });
  }
  if (out.planTime) {
    out.chips.push(`om ${out.planTime}`);
    out.planDate ??= today;
    if (!out.chips.includes(fmtDate(out.planDate, today))) out.chips.unshift(fmtDate(out.planDate, today));
  }

  // Inschatting: "30m", "30 min", "1u", "1,5u", "2 uur", "90 minuten"
  take(/\s(\d+(?:[.,]\d+)?)\s?(m|min|minuten|minuut|u|uur)(?=\s)/i, (m) => {
    const n = Number(m[1]!.replace(",", "."));
    const min = /^m/i.test(m[2]!) ? n : n * 60;
    if (!(min > 0 && min <= 16 * 60)) return false;
    out.estimateMin = Math.round(min);
    out.chips.push(min >= 60 ? `${String(Math.round((min / 60) * 10) / 10).replace(".", ",")} uur` : `${Math.round(min)} min`);
  });

  // Prioriteit: "!1", "!!", "!hoog", "!3", "!laag"
  take(/\s(!!|![123]|!hoog|!laag|!normaal)(?=\s)/i, (m) => {
    const p = m[1]!.toLowerCase();
    out.priority = p === "!!" || p === "!1" || p === "!hoog" ? 1 : p === "!3" || p === "!laag" ? 3 : 2;
    out.chips.push(out.priority === 1 ? "hoge prioriteit" : out.priority === 3 ? "lage prioriteit" : "normale prioriteit");
  });

  // Gebied: "#privé", "#prive", "#zakelijk"
  take(/\s#(priv[eé]|zakelijk|werk)(?=\s)/i, (m) => {
    out.area = /^priv/i.test(m[1]!) ? "prive" : "zakelijk";
    out.chips.push(out.area === "prive" ? "privé" : "zakelijk");
  });

  // Klant of project: "@Vobis", "@Website-Vobis" (zonder spaties; streepje of underscore = spatie)
  for (let i = 0; i < 3; i++) {
    take(/\s@([^\s@]+)(?=\s)/, (m) => {
      const q = norm(m[1]!.replace(/[-_]/g, " "));
      if (!q) return false;
      const client = opts.clients?.find((c) => norm(c.name) === q) ?? opts.clients?.find((c) => norm(c.name).startsWith(q));
      const project = opts.projects?.find((p) => norm(p.name) === q) ?? opts.projects?.find((p) => norm(p.name).startsWith(q));
      if (project && (!client || norm(project.name) === q)) {
        out.projectId = project.id;
        out.chips.push(`project ${project.name}`);
      } else if (client) {
        out.clientId = client.id;
        out.area ??= "zakelijk";
        out.chips.push(`klant ${client.name}`);
      } else return false;
    });
  }

  const title = s.replace(/\s+/g, " ").trim();
  out.title = title || input.trim();
  return out;
}
