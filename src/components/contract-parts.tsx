"use client";

import { useActionState, useEffect, useRef, useState, useTransition } from "react";
import {
  deleteContractAction,
  deleteDocumentAction,
  saveContractAction,
  saveDocumentAction,
  setContractStatusAction,
  type ContractResult,
} from "@/app/contract-actions";
import { CONTRACT_KINDS, CONTRACT_PERIODS, DOC_KINDS } from "@/lib/contracts-shared";
import { FilePicker } from "./attachment-parts";

/* Vaste lasten en documenten (1 december): formulieren en knoppen. */

const euroInput = (c: number | null | undefined) => (c == null ? "" : (c / 100).toFixed(2).replace(".", ","));

function Msg({ state }: { state: ContractResult | null }) {
  if (!state || (state.ok && !state.message)) return null;
  return <p className={`text-sm ${state.ok ? "text-steen" : "font-bold text-rood"}`} role="status">{state.ok ? state.message : state.error}</p>;
}

export type ContractFormValue = {
  id: string;
  name: string;
  provider: string | null;
  kind: string;
  area: string;
  amountCents: number;
  period: string;
  nextDate: string | null;
  startDate: string | null;
  endDate: string | null;
  noticeDays: number;
  autoRenew: boolean;
  renewMonths: number;
  url: string | null;
  notes: string | null;
};

export function ContractForm({ contract }: { contract?: ContractFormValue }) {
  const [state, action, pending] = useActionState(saveContractAction.bind(null, contract?.id ?? null), null);
  const ref = useRef<HTMLFormElement>(null);
  const [more, setMore] = useState(!!contract);
  useEffect(() => {
    if (state?.ok && !contract) ref.current?.reset();
  }, [state, contract]);
  const renew = contract ? (contract.autoRenew ? String(contract.renewMonths === 1 ? 1 : 12) : "0") : "1";
  return (
    <form ref={ref} action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_130px_140px_180px]">
        <label className="block">
          <span className="label">Naam</span>
          <input name="name" required defaultValue={contract?.name} placeholder="Netflix, zorgverzekering, energie" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Bedrag (incl. btw)</span>
          <input name="amount" inputMode="decimal" required defaultValue={euroInput(contract?.amountCents)} placeholder="12,99" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Per</span>
          <select name="period" defaultValue={contract?.period ?? "month"} className="input w-full">
            {Object.entries(CONTRACT_PERIODS).map(([k, v]) => (
              <option key={k} value={k}>{v.replace("per ", "")}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Soort</span>
          <select name="kind" defaultValue={contract?.kind ?? "subscription"} className="input w-full">
            {Object.entries(CONTRACT_KINDS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
      </div>
      {more ? (
        <>
          <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
            <label className="block">
              <span className="label">Aanbieder</span>
              <input name="provider" defaultValue={contract?.provider ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Voor</span>
              <select name="area" defaultValue={contract?.area ?? "prive"} className="input w-full">
                <option value="prive">Privé</option>
                <option value="zakelijk">Zakelijk (MLC)</option>
              </select>
            </label>
            <label className="block">
              <span className="label">Volgende afschrijving</span>
              <input name="nextDate" type="date" defaultValue={contract?.nextDate ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Gestart op</span>
              <input name="startDate" type="date" defaultValue={contract?.startDate ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Looptijd tot</span>
              <input name="endDate" type="date" defaultValue={contract?.endDate ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Opzegtermijn (dagen)</span>
              <input name="noticeDays" type="number" min={0} max={730} defaultValue={contract?.noticeDays ?? 30} className="input w-full" />
            </label>
            <label className="block sm:col-span-2">
              <span className="label">Na de looptijd</span>
              <select name="renew" defaultValue={renew} className="input w-full">
                <option value="1">Maandelijks opzegbaar</option>
                <option value="12">Verlengt per jaar</option>
                <option value="0">Stopt vanzelf</option>
              </select>
            </label>
          </div>
          <label className="block">
            <span className="label">Link om op te zeggen of in te loggen</span>
            <input name="url" type="url" defaultValue={contract?.url ?? ""} placeholder="https://" className="input w-full" />
          </label>
          <label className="block">
            <span className="label">Notities (klantnummer, polisnummer; geen wachtwoorden)</span>
            <textarea name="notes" rows={2} defaultValue={contract?.notes ?? ""} className="input w-full" />
          </label>
        </>
      ) : (
        <input type="hidden" name="noticeDays" value="30" />
      )}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : contract ? "Opslaan" : "Toevoegen"}</button>
        {!more && (
          <button type="button" className="btn-ghost text-sm" onClick={() => setMore(true)}>
            Looptijd, opzegtermijn en meer
          </button>
        )}
        <Msg state={state} />
      </div>
    </form>
  );
}

export function ContractStatusButtons({ id, status, name }: { id: string; status: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <div className={`flex flex-wrap gap-2 ${pending ? "opacity-60" : ""}`}>
      {status === "active" ? (
        <>
          <button type="button" className="btn text-sm" disabled={pending} onClick={() => start(() => setContractStatusAction(id, "cancelled"))}>Opgezegd</button>
          <button type="button" className="btn-ghost text-sm" disabled={pending} onClick={() => start(() => setContractStatusAction(id, "ended"))}>Gestopt</button>
        </>
      ) : (
        <button type="button" className="btn text-sm" disabled={pending} onClick={() => start(() => setContractStatusAction(id, "active"))}>Loopt weer</button>
      )}
      <button
        type="button"
        className="btn-ghost ml-auto text-sm"
        disabled={pending}
        onClick={() => {
          if (confirm(`${name} met bestanden weghalen? Dit kan niet terug.`)) start(() => deleteContractAction(id));
        }}
      >
        Weghalen
      </button>
    </div>
  );
}

export type DocumentFormValue = {
  id: string;
  title: string;
  kind: string;
  area: string;
  shop: string | null;
  purchaseDate: string | null;
  priceCents: number | null;
  warrantyUntil: string | null;
  expiresAt: string | null;
  contractId: string | null;
  notes: string | null;
};

export function DocumentForm({ doc, contracts }: { doc?: DocumentFormValue; contracts: { id: string; name: string }[] }) {
  const [files, setFiles] = useState<File[]>([]);
  const [kind, setKind] = useState(doc?.kind ?? "warranty");
  const [formKey, setFormKey] = useState(0);
  const [state, action, pending] = useActionState(async (prev: ContractResult | null, fd: FormData) => {
    const r = await saveDocumentAction(doc?.id ?? null, prev, fd);
    if (r.ok && !doc) {
      setFiles([]);
      setFormKey((k) => k + 1);
    }
    return r;
  }, null);
  const buy = kind === "warranty" || kind === "receipt";
  return (
    <form key={formKey} action={action} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-[minmax(0,1fr)_220px_160px]">
        <label className="block">
          <span className="label">Titel</span>
          <input name="title" defaultValue={doc?.title} placeholder="Wasmachine Bosch, paspoort, inboedelpolis" className="input w-full" />
        </label>
        <label className="block">
          <span className="label">Soort</span>
          <select name="kind" value={kind} onChange={(e) => setKind(e.target.value)} className="input w-full">
            {Object.entries(DOC_KINDS).map(([k, v]) => (
              <option key={k} value={k}>{v}</option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="label">Voor</span>
          <select name="area" defaultValue={doc?.area ?? "prive"} className="input w-full">
            <option value="prive">Privé</option>
            <option value="zakelijk">Zakelijk (MLC)</option>
          </select>
        </label>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 md:grid-cols-4">
        {buy && (
          <>
            <label className="block">
              <span className="label">Winkel</span>
              <input name="shop" defaultValue={doc?.shop ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Gekocht op</span>
              <input name="purchaseDate" type="date" defaultValue={doc?.purchaseDate ?? ""} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Prijs</span>
              <input name="price" inputMode="decimal" defaultValue={euroInput(doc?.priceCents)} className="input w-full" />
            </label>
            <label className="block">
              <span className="label">Garantie tot</span>
              <input name="warrantyUntil" type="date" defaultValue={doc?.warrantyUntil ?? ""} className="input w-full" />
              {!doc?.warrantyUntil && <input type="hidden" name="warrantyYears" value={kind === "warranty" ? "2" : ""} />}
            </label>
          </>
        )}
        {!buy && (
          <label className="block">
            <span className="label">Verloopt op</span>
            <input name="expiresAt" type="date" defaultValue={doc?.expiresAt ?? ""} className="input w-full" />
          </label>
        )}
        {(kind === "policy" || kind === "contract") && contracts.length > 0 && (
          <label className="block sm:col-span-2">
            <span className="label">Hoort bij vaste last</span>
            <select name="contractId" defaultValue={doc?.contractId ?? ""} className="input w-full">
              <option value="">Geen</option>
              {contracts.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {buy && !doc?.warrantyUntil && kind === "warranty" && <p className="text-xs text-steen">Leeg gelaten: twee jaar vanaf de aankoopdatum.</p>}
      <label className="block">
        <span className="label">Notities (serienummer, polisnummer)</span>
        <textarea name="notes" rows={2} defaultValue={doc?.notes ?? ""} className="input w-full" />
      </label>
      {!doc && <FilePicker files={files} setFiles={setFiles} />}
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={pending}>{pending ? "Bezig…" : doc ? "Opslaan" : "Toevoegen"}</button>
        <Msg state={state} />
        {doc && (
          <DeleteDoc id={doc.id} title={doc.title} />
        )}
      </div>
    </form>
  );
}

function DeleteDoc({ id, title }: { id: string; title: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className="btn-ghost ml-auto text-sm"
      disabled={pending}
      onClick={() => {
        if (confirm(`${title} met bestanden weghalen? Dit kan niet terug.`)) start(() => deleteDocumentAction(id));
      }}
    >
      Weghalen
    </button>
  );
}
