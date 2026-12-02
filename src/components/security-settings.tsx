"use client";

import { useState, useTransition } from "react";
import { confirmMfaSetupAction, disableMfaAction, startMfaSetupAction } from "@/app/mfa-actions";

type Setup = { secret: string; uri: string; qr: string; recovery: string[] };

/** Inloggen met een tweede stap (ontwerp 7:183): QR-code, controle met een code, herstelcodes. */
export function SecuritySettings({ enabled, enabledAt, recoveryLeft }: { enabled: boolean; enabledAt: string | null; recoveryLeft: number }) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const [off, setOff] = useState(false);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useTransition();

  const begin = () =>
    start(async () => {
      setError(null);
      setSetup(await startMfaSetupAction());
    });
  const confirm = () =>
    start(async () => {
      const r = await confirmMfaSetupAction(code);
      if (r.ok) {
        setDone(true);
        setSetup(null);
        setCode("");
      } else setError(r.error ?? "Mislukt");
    });
  const disable = () =>
    start(async () => {
      const r = await disableMfaAction(code);
      if (r.ok) {
        setOff(false);
        setCode("");
      } else setError(r.error ?? "Mislukt");
    });

  const date = enabledAt ? new Intl.DateTimeFormat("nl-NL", { dateStyle: "medium", timeZone: "Europe/Amsterdam" }).format(new Date(enabledAt)) : null;

  if (setup) {
    return (
      <div className="card space-y-5 p-5">
        <div className="flex flex-wrap gap-5">
          <div className="h-40 w-40 shrink-0 overflow-hidden rounded-sm bg-white p-2" dangerouslySetInnerHTML={{ __html: setup.qr }} aria-label="QR-code voor de authenticator-app" role="img" />
          <ol className="min-w-0 max-w-md list-decimal space-y-2 pl-5 text-sm text-grafiet">
            <li>Scan de code met je authenticator-app (bijvoorbeeld 1Password of Google Authenticator).</li>
            <li>
              Lukt scannen niet, typ dan deze sleutel: <code id="mfa-secret" className="break-all font-bold text-nacht">{setup.secret.match(/.{1,4}/g)?.join(" ")}</code>
            </li>
            <li>Typ ter controle de zes cijfers die de app toont.</li>
            <li>Bewaar de herstelcodes in je wachtwoordmanager. Elke code werkt één keer.</li>
          </ol>
        </div>
        <div>
          <p className="eyebrow mb-2">Herstelcodes</p>
          <ul className="flex flex-wrap gap-2">
            {setup.recovery.map((c) => (
              <li key={c} className="rounded-sm bg-veld px-2.5 py-1 font-mono text-xs font-bold tracking-widest text-nacht">
                {c}
              </li>
            ))}
          </ul>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input className="input w-36 text-center tracking-[0.3em]" inputMode="numeric" autoComplete="one-time-code" maxLength={7} placeholder="000000" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code uit de app" />
          <button type="button" className="btn-primary" disabled={pending || code.replace(/\s/g, "").length !== 6} onClick={confirm}>
            Code controleren en aanzetten
          </button>
          <button
            type="button"
            className="btn"
            onClick={async () => {
              await navigator.clipboard.writeText(setup.recovery.join("\n"));
              setCopied(true);
            }}
          >
            {copied ? "Gekopieerd" : "Codes kopiëren"}
          </button>
          <button type="button" className="btn-ghost" onClick={() => setSetup(null)}>
            Annuleren
          </button>
        </div>
        {error && <p className="text-sm text-rood">{error}</p>}
      </div>
    );
  }

  return (
    <div className="card divide-y divide-lijn">
      <div className="flex flex-wrap items-start justify-between gap-4 p-4">
        <div className="min-w-0 max-w-2xl">
          <p className="font-bold text-nacht">Inloggen met een tweede stap {enabled || done ? "staat aan" : "staat uit"}</p>
          <p className="text-sm text-grafiet">
            {enabled || done
              ? `Na je wachtwoord vraagt Marc OS een code uit je authenticator-app.${date ? ` Aangezet op ${date}.` : ""} Nog ${done ? 8 : recoveryLeft} herstelcodes over.`
              : "Na je wachtwoord vraagt Marc OS dan om een code uit je authenticator-app. Geld privé en je aangifte zitten achter deze login."}
          </p>
          <p className="mt-1 text-xs text-steen">Hermes, Claude (MCP) en de scripts op de Mac gebruiken hun eigen sleutel en merken hier niets van.</p>
        </div>
        {enabled || done ? (
          <button type="button" className="btn" onClick={() => setOff((o) => !o)}>
            Uitzetten
          </button>
        ) : (
          <button type="button" className="btn-primary" disabled={pending} onClick={begin}>
            Instellen
          </button>
        )}
      </div>
      {off && (enabled || done) && (
        <div className="flex flex-wrap items-center gap-2 p-4">
          <input className="input w-44" placeholder="Code of herstelcode" value={code} onChange={(e) => setCode(e.target.value)} aria-label="Code ter bevestiging" />
          <button type="button" className="btn" disabled={pending || !code.trim()} onClick={disable}>
            Bevestigen en uitzetten
          </button>
          {error && <p className="w-full text-sm text-rood">{error}</p>}
        </div>
      )}
    </div>
  );
}
