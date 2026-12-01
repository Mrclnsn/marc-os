import { AREAS, CLIENT_STATUS, DOCUMENT_KIND, DPA_STATUS, NOTE_TYPES, PROJECT_STATUS, RECURRENCE, TASK_STATUS } from "@/lib/labels";

export type Option = { id: string; name: string; clientId?: string | null };

export function AreaSelect({ value, name = "area", allowEmpty = false }: { value?: string | null; name?: string; allowEmpty?: boolean }) {
  return (
    <select name={name} defaultValue={value ?? (allowEmpty ? "" : "zakelijk")} className="input">
      {allowEmpty && <option value="">Geen gebied</option>}
      {Object.entries(AREAS).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}

export function ClientSelect({ clients, value, name = "clientId" }: { clients: Option[]; value?: string | null; name?: string }) {
  return (
    <select name={name} defaultValue={value ?? ""} className="input">
      <option value="">Geen klant</option>
      {clients.map((c) => (
        <option key={c.id} value={c.id}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

/** Doel om aan bij te dragen. Een doel dat niet meer in de lijst staat (afgelopen), blijft gekozen. */
export function GoalSelect({ goals, value, current, name = "goalId" }: { goals: Option[]; value?: string | null; current?: string | null; name?: string }) {
  const missing = value && !goals.some((g) => g.id === value);
  return (
    <select name={name} defaultValue={value ?? ""} className="input w-full">
      <option value="">Geen doel</option>
      {missing && <option value={value}>{current ?? "Huidig doel"}</option>}
      {goals.map((g) => (
        <option key={g.id} value={g.id}>
          {g.name}
        </option>
      ))}
    </select>
  );
}

export function ProjectSelect({ projects, value, name = "projectId" }: { projects: Option[]; value?: string | null; name?: string }) {
  return (
    <select name={name} defaultValue={value ?? ""} className="input">
      <option value="">Geen project</option>
      {projects.map((p) => (
        <option key={p.id} value={p.id}>
          {p.name}
        </option>
      ))}
    </select>
  );
}

function EnumSelect({ map, name, value }: { map: Record<string, string>; name: string; value?: string | null }) {
  return (
    <select name={name} defaultValue={value ?? Object.keys(map)[0]} className="input">
      {Object.entries(map).map(([k, v]) => (
        <option key={k} value={k}>
          {v}
        </option>
      ))}
    </select>
  );
}

export const TaskStatusSelect = (p: { value?: string | null }) => <EnumSelect map={TASK_STATUS} name="status" {...p} />;
export const RecurrenceSelect = (p: { value?: string | null }) => <EnumSelect map={RECURRENCE} name="recurrence" {...p} />;
export const ProjectStatusSelect = (p: { value?: string | null }) => <EnumSelect map={PROJECT_STATUS} name="status" {...p} />;
export const ClientStatusSelect = (p: { value?: string | null }) => <EnumSelect map={CLIENT_STATUS} name="status" {...p} />;
export const NoteTypeSelect = (p: { value?: string | null; withoutInbox?: boolean }) => {
  const map = p.withoutInbox ? Object.fromEntries(Object.entries(NOTE_TYPES).filter(([k]) => k !== "inbox")) : NOTE_TYPES;
  return <EnumSelect map={map} name="type" value={p.value} />;
};

export function PrioritySelect({ value }: { value?: number | null }) {
  return (
    <select name="priority" defaultValue={String(value ?? 2)} className="input">
      <option value="1">Hoog</option>
      <option value="2">Normaal</option>
      <option value="3">Laag</option>
    </select>
  );
}

export function Field({ label, children, className = "" }: { label: string; children: React.ReactNode; className?: string }) {
  return (
    <label className={`block ${className}`}>
      <span className="label">{label}</span>
      {children}
    </label>
  );
}

export const DpaStatusSelect = (p: { value?: string | null }) => <EnumSelect map={DPA_STATUS} name="dpaStatus" {...p} />;
export const DocumentKindSelect = (p: { value?: string | null }) => <EnumSelect map={DOCUMENT_KIND} name="kind" {...p} />;

/** Vrij tekstveld met suggesties (datalist). */
export function SuggestInput({ name, value, options, placeholder, listId }: { name: string; value?: string | null; options: readonly string[]; placeholder?: string; listId: string }) {
  return (
    <>
      <input name={name} defaultValue={value ?? ""} list={listId} placeholder={placeholder} className="input w-full" />
      <datalist id={listId}>
        {options.map((o) => (
          <option key={o} value={o} />
        ))}
      </datalist>
    </>
  );
}

export function Checkbox({ name, label, checked }: { name: string; label: string; checked?: boolean }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" name={name} defaultChecked={checked} className="h-4 w-4 accent-[var(--nacht)]" />
      {label}
    </label>
  );
}
