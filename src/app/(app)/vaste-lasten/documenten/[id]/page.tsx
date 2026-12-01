import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/brand";
import { Panel } from "@/components/cockpit";
import { AttachmentSection } from "@/components/attachment-parts";
import { DocumentForm } from "@/components/contract-parts";
import { listAttachments } from "@/lib/attachments";
import { formatNear } from "@/lib/dates";
import { DOC_KINDS, getDocument, listContracts, relDays } from "@/lib/contracts";

export const dynamic = "force-dynamic";

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [d, files, contracts] = await Promise.all([getDocument(id), listAttachments("document", id), listContracts()]);
  if (!d) notFound();
  const status =
    d.warrantyInDays != null
      ? d.warrantyInDays < 0
        ? `Garantie verlopen op ${formatNear(d.warrantyUntil)}`
        : `Garantie tot ${formatNear(d.warrantyUntil)} (${relDays(d.warrantyInDays)})`
      : d.expiresInDays != null
        ? d.expiresInDays < 0
          ? `Verlopen op ${formatNear(d.expiresAt)}`
          : `Verloopt ${formatNear(d.expiresAt)} (${relDays(d.expiresInDays)})`
        : null;

  return (
    <div className="space-y-8">
      <PageHeader eyebrow={<Link href="/vaste-lasten?tab=documenten" className="hover:text-nacht">Documenten · {DOC_KINDS[d.kind as keyof typeof DOC_KINDS] ?? d.kind}</Link>} title={d.title} />
      {status && <p className={`text-sm ${(d.warrantyInDays ?? d.expiresInDays ?? 99) <= 30 ? "font-bold text-rood" : "text-steen"}`}>{status}{d.contract && <> · hoort bij <Link href={`/vaste-lasten/${d.contract.id}`} className="underline">{d.contract.name}</Link></>}</p>}
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <Panel title="Gegevens">
          <div className="p-4">
            <DocumentForm doc={d} contracts={contracts.map((c) => ({ id: c.id, name: c.name }))} />
          </div>
        </Panel>
        <section className="card p-4">
          <AttachmentSection kind="document" ownerId={d.id} items={files} title="Bestanden" />
        </section>
      </div>
    </div>
  );
}
