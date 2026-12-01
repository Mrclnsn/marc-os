/**
 * Omzet en kosten per periode als staven naast elkaar, winst als punt met lijn (server-component, SVG).
 * Omzet in Nacht, kosten in Steen; de lopende periode lichter. Bedragen staan ook als tooltip.
 */

type Bar = { label: string; revenue: number; expenses: number; profit: number; current?: boolean; empty?: boolean };

const W = 640;
const H = 180;
const PAD_T = 12;
const PAD_B = 20;

export function FinBars({ bars, format, names = ["Omzet", "Kosten", "Winst"] }: { bars: Bar[]; format: (cents: number) => string; names?: [string, string, string] }) {
  const max = Math.max(1, ...bars.flatMap((b) => [b.revenue, b.expenses, b.profit])) * 1.08;
  const min = Math.min(0, ...bars.map((b) => b.profit)) * 1.08;
  const y = (v: number) => PAD_T + (H - PAD_T - PAD_B) * ((max - v) / (max - min));
  const zero = y(0);
  const slot = W / bars.length;
  const bw = Math.min(26, (slot - 10) / 2);
  const pts = bars.map((b, i) => (b.empty ? null : { x: i * slot + slot / 2, y: y(b.profit) }));
  const line = pts
    .filter(Boolean)
    .map((p, i) => `${i ? "L" : "M"}${p!.x},${p!.y}`)
    .join(" ");
  return (
    <figure className="min-w-0">
      <svg
        viewBox={`0 0 ${W} ${H}`}
        className="h-auto w-full"
        role="img"
        aria-label={bars.map((b) => `${b.label}: omzet ${format(b.revenue)}, kosten ${format(b.expenses)}, winst ${format(b.profit)}`).join("; ")}
      >
        <line x1={0} x2={W} y1={zero} y2={zero} className="stroke-lijn" strokeWidth={1} />
        {bars.map((b, i) => {
          const x = i * slot + (slot - bw * 2 - 2) / 2;
          const bar = (v: number, dx: number, cls: string) => {
            const top = y(Math.max(0, v));
            const h = Math.max(0, zero - top);
            return h > 0 ? <rect x={x + dx} y={top} width={bw} height={h} rx={1.5} className={`${cls} ${b.current ? "opacity-45" : ""}`} pointerEvents="none" /> : null;
          };
          return (
            <g key={b.label}>
              <rect x={i * slot} y={0} width={slot} height={H} fill="transparent">
                <title>{b.empty ? `${b.label}: nog geen gegevens` : `${b.label}${b.current ? " (loopt nog)" : ""}\n${names[0]} ${format(b.revenue)}\n${names[1]} ${format(b.expenses)}\n${names[2]} ${format(b.profit)}`}</title>
              </rect>
              {!b.empty && bar(b.revenue, 0, "fill-nacht")}
              {!b.empty && bar(b.expenses, bw + 2, "fill-steen/60")}
              <text x={i * slot + slot / 2} y={H - 5} textAnchor="middle" className="fill-steen text-[10px]">{b.label}</text>
            </g>
          );
        })}
        {line && <path d={line} fill="none" className="stroke-grafiet" strokeWidth={1.5} strokeDasharray="4 3" pointerEvents="none" />}
        {pts.map((p, i) => (p ? <circle key={i} cx={p.x} cy={p.y} r={3} className="fill-vlak stroke-grafiet" strokeWidth={1.5} pointerEvents="none" /> : null))}
      </svg>
      <figcaption className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs text-steen">
        <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-[1px] bg-nacht" /> {names[0]}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-[1px] bg-steen/60" /> {names[1]}</span>
        <span className="flex items-center gap-1.5"><span className="inline-block h-2.5 w-2.5 rounded-full border-[1.5px] border-grafiet" /> {names[2]}</span>
      </figcaption>
    </figure>
  );
}
