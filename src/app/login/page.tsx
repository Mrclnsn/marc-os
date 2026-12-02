import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Beeldmerk } from "@/components/brand";
import { verifyPassword } from "@/lib/password";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/session";

async function login(formData: FormData) {
  "use server";
  const password = String(formData.get("password") ?? "");
  if (!verifyPassword(password, process.env.APP_PASSWORD_HASH)) {
    await new Promise((r) => setTimeout(r, 1000)); // remt raden af
    redirect("/login?fout=1");
  }
  const store = await cookies();
  store.set(SESSION_COOKIE, await createSessionToken(), sessionCookieOptions);
  redirect("/");
}

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ fout?: string }> }) {
  const { fout } = await searchParams;
  return (
    <main className="grid min-h-dvh place-items-center bg-achtergrond p-6 text-nacht">
      <form action={login} className="w-full max-w-sm">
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
        {fout && <p className="mt-3 text-sm text-rood">Dat wachtwoord klopt niet.</p>}
        <button className="mt-4 w-full rounded-sm bg-diep px-4 py-3 font-bold text-op-nacht transition-opacity hover:opacity-90">Inloggen</button>
        <p className="mt-8 text-xs text-steen">Een lijn, geen ruis.</p>
      </form>
    </main>
  );
}
