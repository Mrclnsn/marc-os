import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Beeldmerk } from "@/components/brand";
import {
  DEVICE_COOKIE,
  MFA_PENDING_COOKIE,
  checkSecondFactor,
  createDeviceToken,
  createPendingToken,
  deviceCookieOptions,
  deviceTrusted,
  mfaLocked,
  mfaStatus,
  pendingCookieOptions,
  verifyPendingToken,
} from "@/lib/mfa";
import { verifyPassword } from "@/lib/password";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/session";

/** Alleen een pad binnen Marc OS, nooit een ander domein. */
const safeNext = (v: unknown) => {
  const s = typeof v === "string" ? v : "";
  // Geen tekens onder de spatie: browsers halen tabs en regeleinden weg, waardoor "/\t/x.nl" een ander domein wordt
  return s.startsWith("/") && !/[\x00-\x20\\]/.test(s) && !s.startsWith("//") && !s.startsWith("/login") ? s : "/";
};
const withNext = (path: string, next: string) => (next === "/" ? path : `${path}${path.includes("?") ? "&" : "?"}next=${encodeURIComponent(next)}`);

async function login(formData: FormData) {
  "use server";
  const next = safeNext(formData.get("next"));
  const password = String(formData.get("password") ?? "");
  if (!verifyPassword(password, process.env.APP_PASSWORD_HASH)) {
    await new Promise((r) => setTimeout(r, 1000)); // remt raden af
    redirect(withNext("/login?fout=1", next));
  }
  const store = await cookies();
  if ((await mfaStatus()).enabled && !(await deviceTrusted(store.get(DEVICE_COOKIE)?.value))) {
    store.set(MFA_PENDING_COOKIE, await createPendingToken(), pendingCookieOptions);
    redirect(withNext("/login?stap=2", next));
  }
  store.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions);
  redirect(next);
}

async function secondStep(formData: FormData) {
  "use server";
  const next = safeNext(formData.get("next"));
  const store = await cookies();
  if (!(await verifyPendingToken(store.get(MFA_PENDING_COOKIE)?.value))) redirect(withNext("/login?verlopen=1", next));
  const herstel = formData.get("herstel") === "1";
  if (!(await checkSecondFactor(String(formData.get("code") ?? "")))) {
    await new Promise((r) => setTimeout(r, 1000));
    redirect(withNext(`/login?stap=2&fout=1${herstel ? "&herstel=1" : ""}`, next));
  }
  store.delete({ name: MFA_PENDING_COOKIE, path: "/login" });
  store.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions);
  if (formData.get("onthouden") === "1") store.set(DEVICE_COOKIE, await createDeviceToken(), deviceCookieOptions);
  redirect(next);
}

type Search = { fout?: string; stap?: string; herstel?: string; verlopen?: string; next?: string };

export default async function LoginPage({ searchParams }: { searchParams: Promise<Search> }) {
  const sp = await searchParams;
  const next = safeNext(sp.next);
  const step2 = sp.stap === "2" && (await verifyPendingToken((await cookies()).get(MFA_PENDING_COOKIE)?.value));
  const recovery = sp.herstel === "1";
  const locked = step2 && (await mfaLocked());

  return (
    <main className="grid min-h-dvh place-items-center bg-achtergrond p-6 text-nacht">
      {step2 ? (
        <form action={secondStep} className="w-full max-w-sm rounded-md border border-lijn bg-vlak p-8">
          <input type="hidden" name="next" value={next} />
          <input type="hidden" name="herstel" value={recovery ? "1" : "0"} />
          <div className="mb-6 flex items-center gap-3">
            <Beeldmerk className="h-6 w-auto" color="#fff" strokeWidth={22} />
            <span className="font-bold">Marc OS</span>
          </div>
          <p className="mb-2 text-xs uppercase tracking-[0.18em] text-diep">Stap 2 van 2</p>
          <h1 className="text-2xl font-bold leading-tight">{recovery ? "Herstelcode" : "Code uit je authenticator-app"}</h1>
          <p className="mt-2 text-sm text-steen">
            {recovery ? "Typ een van je herstelcodes. Elke code werkt één keer." : "Open de app en typ de zes cijfers die bij Marc OS staan."}
          </p>
          <label htmlFor="code" className="sr-only">
            {recovery ? "Herstelcode" : "Code"}
          </label>
          <input
            id="code"
            name="code"
            required
            autoFocus
            autoComplete="one-time-code"
            inputMode={recovery ? "text" : "numeric"}
            pattern={recovery ? undefined : "[0-9 ]{6,7}"}
            maxLength={recovery ? 12 : 7}
            placeholder={recovery ? "XXXX-XXXX" : "000000"}
            className="mt-6 w-full rounded-sm border border-lijn bg-veld px-4 py-3 text-center text-2xl font-bold tracking-[0.4em] text-nacht outline-none placeholder:text-lijn focus:border-diep"
          />
          <label className="mt-4 flex items-center gap-2 text-sm text-grafiet">
            <input type="checkbox" name="onthouden" value="1" defaultChecked className="h-4 w-4 accent-[var(--diep)]" />
            Dit apparaat 30 dagen onthouden
          </label>
          {sp.fout && <p className="mt-3 text-sm text-rood">{locked ? "Te vaak een verkeerde code. Probeer het over een kwartier opnieuw." : "Die code klopt niet."}</p>}
          <button className="mt-5 w-full rounded-sm bg-diep px-4 py-3 font-bold text-op-nacht transition-opacity hover:opacity-90">Inloggen</button>
          <a href={withNext(recovery ? "/login?stap=2" : "/login?stap=2&herstel=1", next)} className="mt-5 block text-sm text-diep hover:underline">
            {recovery ? "Toch de code uit de app gebruiken" : "Geen toegang tot je app? Gebruik een herstelcode."}
          </a>
        </form>
      ) : (
        <form action={login} className="w-full max-w-sm">
          <input type="hidden" name="next" value={next} />
          <Beeldmerk className="mb-10 h-14 w-auto" color="#fff" strokeWidth={22} />
          <p className="eyebrow mb-3">Marc Lonsain Consultancy</p>
          <h1 className="text-5xl font-bold leading-none tracking-tight">Marc OS</h1>
          <div className="rule my-8" />
          <label htmlFor="password" className="eyebrow mb-2 block">
            Wachtwoord
          </label>
          <input
            id="password"
            type="password"
            name="password"
            autoFocus
            required
            autoComplete="current-password"
            className="w-full rounded-sm border border-lijn bg-vlak px-4 py-3 text-nacht outline-none placeholder:text-steen focus:border-diep"
          />
          {sp.fout && <p className="mt-3 text-sm text-rood">Dat wachtwoord klopt niet.</p>}
          {sp.verlopen && <p className="mt-3 text-sm text-rood">De tweede stap duurde te lang. Log opnieuw in.</p>}
          <button className="mt-4 w-full rounded-sm bg-diep px-4 py-3 font-bold text-op-nacht transition-opacity hover:opacity-90">Inloggen</button>
          <p className="mt-8 text-xs text-steen">Een lijn, geen ruis.</p>
        </form>
      )}
    </main>
  );
}
