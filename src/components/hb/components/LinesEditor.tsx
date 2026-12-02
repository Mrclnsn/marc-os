import { EuroInput } from './EuroInput';

type BaseLine = { omschrijving: string; bedrag: number };

/** Editable list of "description + amount" lines (e.g. extra gifts, care costs). */
export function LinesEditor<T extends BaseLine>({
  lines,
  onChange,
  make,
  addLabel,
  placeholder,
  extra,
  allowNegative = false,
}: {
  lines: T[];
  onChange: (lines: T[]) => void;
  make: () => T;
  addLabel: string;
  placeholder: string;
  /** Amounts may be negative (corrections). */
  allowNegative?: boolean;
  /** Optional extra amount column, e.g. loonheffing. */
  extra?: { key: keyof T & string; label: string };
}) {
  const set = (i: number, patch: Partial<T>) => onChange(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  return (
    <div className="lines">
      {lines.map((l, i) => (
        <div className={`line ${extra ? 'three' : ''}`} key={i}>
          <input className="ctl" value={l.omschrijving} placeholder={placeholder} aria-label="Omschrijving" maxLength={200} onChange={(e) => set(i, { omschrijving: e.target.value } as Partial<T>)} />
          <EuroInput value={l.bedrag} aria-label="Bedrag" allowNegative={allowNegative} onChange={(v) => set(i, { bedrag: v ?? 0 } as Partial<T>)} />
          {extra && <EuroInput value={l[extra.key] as number} aria-label={extra.label} placeholder={extra.label} onChange={(v) => set(i, { [extra.key]: v ?? 0 } as Partial<T>)} />}
          <button type="button" className="btn danger sm" onClick={() => onChange(lines.filter((_, j) => j !== i))} aria-label={`Regel ${i + 1} verwijderen`}>
            Verwijderen
          </button>
        </div>
      ))}
      <div>
        <button type="button" className="btn ghost sm" onClick={() => onChange([...lines, make()])}>
          + {addLabel}
        </button>
      </div>
    </div>
  );
}
