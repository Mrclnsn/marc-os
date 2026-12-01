import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { AttachmentSection } from "@/components/attachment-parts";
import { ContractForm, ContractStatusButtons } from "@/components/contract-parts";
import { listAttachments } from "@/lib/attachments";
import { formatNear } from "@/lib/dates";
import { formatEuro } from "@/lib/money";
import { CONTRACT_KINDS, CONTRACT_PERIODS, CONTRACT_STATUS, getContract, relDays } from "@/lib/contracts";

export const dynamic = "force-dynamic";

export default async function ContractPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [c, files] = await Promise.all([getContract(id), listAttachments("contract", id)]);
  if (!c) notFound();
  const facts: [string, string][] = [
    ["Bedrag", `${formatEuro(c.amountCents)} ${CONTRACT_PERIODS[c.period as keyof typeof CONTRACT_PERIODS] ?? ""}${c.period !== "month" ? ` (${formatEuro(c.monthlyCents)} per maand)` : ""}`],
    ["Per jaar", formatEuro(c.monthlyCents * 12)],
    ["Status", CONTRACT_STATUS[c.status as keyof typeof CONTRACT_STATUS] ?? c.status],
  ];
  if (c.nextPay) facts.push(["Volgende afschrijving", formatNear(c.nextPay)]);
  if (c.status === "active") {
    if (c.cancelBy) facts.push(["Opzeggen vóór", `${formatNear(c.cancelBy)} (${relDays(c.cancelInDays!)}), loopt anders door na ${formatNear(c.termEnd)}`]);
    else if (c.endsItself) facts.push(["Stopt vanzelf", formatNear(c.termEnd)]);
    else facts.push(["Opzeggen", c.noticeDays ? `altijd, met ${c.noticeDays} dagen opzegtermijn` : "altijd, per direct"]);
  }

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={<Link href="/vaste-lasten" className="hover:text-nacht">Vaste lasten · {CONTRACT_KINDS[c.kind as keyof typeof CONTRACT_KINDS] ?? c.kind}</Link>} title={c.name} />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Gegevens">
          <div className="p-4">
            <ContractForm contract={c} />
          </div>
        </Panel>
        <aside className="order-first space-y-5 lg:order-none">
          <Panel title="Overzicht">
            <dl className="divide-y divide-lijn text-sm">
              {facts.map(([k, v]) => (
                <div key={k} className="px-4 py-2">
                  <dt className="text-[11px] uppercase tracking-[0.14em] text-steen">{k}</dt>
                  <dd className={`text-nacht ${k === "Opzeggen vóór" && c.cancelInDays! <= 14 ? "font-bold text-rood" : ""}`}>{v}</dd>
                </div>
              ))}
            </dl>
            {c.url && (
              <a href={c.url} target="_blank" rel="noreferrer" className="block border-t border-lijn px-4 py-2.5 text-sm font-bold text-diep hover:underline">Naar de aanbieder →</a>
            )}
            <div className="border-t border-lijn px-4 py-3">
              <ContractStatusButtons id={c.id} status={c.status} name={c.name} />
            </div>
          </Panel>
          <section className="card p-4">
            <AttachmentSection kind="contract" ownerId={c.id} items={files} title="Contract, polis en brieven" />
          </section>
          {c.documents.length > 0 && (
            <Panel title="Documenten">
              <ul className="divide-y divide-lijn">
                {c.documents.map((d) => (
                  <li key={d.id}><Link href={`/vaste-lasten/documenten/${d.id}`} className="block px-4 py-2 text-sm text-nacht hover:underline">{d.title}</Link></li>
                ))}
              </ul>
            </Panel>
          )}
        </aside>
      </div>
    </div>
  );
}
