"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { requireSession } from "@/lib/auth";
import { DEVICE_COOKIE, confirmMfaSetup, disableMfa, startMfaSetup } from "@/lib/mfa";

/** Instellingen, Beveiliging: tweede stap bij het inloggen. */
export async function startMfaSetupAction() {
  await requireSession();
  return startMfaSetup();
}

export async function confirmMfaSetupAction(code: string): Promise<{ ok: boolean; error?: string }> {
  await requireSession();
  if (!(await confirmMfaSetup(code))) return { ok: false, error: "Die code klopt niet. Kijk of de tijd op je telefoon goed staat, of begin opnieuw." };
  revalidatePath("/instellingen");
  return { ok: true };
}

export async function disableMfaAction(code: string): Promise<{ ok: boolean; error?: string }> {
  await requireSession();
  if (!(await disableMfa(code))) return { ok: false, error: "Die code klopt niet." };
  (await cookies()).delete(DEVICE_COOKIE);
  revalidatePath("/instellingen");
  return { ok: true };
}
