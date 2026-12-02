import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { SignJWT, jwtVerify } from "jose";
import QRCode from "qrcode";
import { db } from "@/db";
import { settings } from "@/db/schema";
import { newTotpSecret, otpauthUri, verifyTotp } from "@/lib/hb/auth/crypto";

/*
 * Inloggen met een tweede stap (2 december, ontwerp 7:183): na het wachtwoord een code uit de
 * authenticator-app, of een eenmalige herstelcode. Een apparaat kan 30 dagen onthouden worden.
 * Het geheim staat versleuteld in de instellingen (sleutel afgeleid van SESSION_SECRET), de
 * herstelcodes alleen als hash. Hermes, de MCP-koppeling en de scripts gebruiken hun eigen token.
 */

export const MFA_PENDING_COOKIE = "marc_os_mfa";
export const DEVICE_COOKIE = "marc_os_device";
const DEVICE_DAYS = 30;
const MAX_FAILS = 8;
const LOCK_MIN = 15;

type MfaState = { secret: string; enabledAt: string; lastCounter: number; recovery: string[] };
type MfaSetup = { secret: string; recovery: string[]; startedAt: string };
type MfaFails = { count: number; lockedUntil: string | null };

async function read<T>(key: string): Promise<T | null> {
  const [row] = await db.select().from(settings).where(eq(settings.key, key));
  return (row?.value as T) ?? null;
}
async function write(key: string, value: unknown) {
  await db.insert(settings).values({ key, value }).onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
}
async function remove(key: string) {
  await db.delete(settings).where(eq(settings.key, key));
}

function secretKey() {
  const s = process.env.SESSION_SECRET;
  if (!s || s.length < 32) throw new Error("SESSION_SECRET ontbreekt of is korter dan 32 tekens");
  return s;
}
const aesKey = () => createHash("sha256").update(`mfa:${secretKey()}`).digest();
const jwtKey = () => new TextEncoder().encode(secretKey());

function encrypt(plain: string): string {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", aesKey(), iv);
  const body = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), body].map((b) => b.toString("base64url")).join(".");
}
function decrypt(enc: string): string {
  const [iv, tag, body] = enc.split(".").map((p) => Buffer.from(p, "base64url"));
  const d = createDecipheriv("aes-256-gcm", aesKey(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(body), d.final()]).toString("utf8");
}

const hashCode = (code: string) => createHash("sha256").update(`herstel:${code.toUpperCase().replace(/[^A-Z0-9]/g, "")}`).digest("hex");
function newRecoveryCodes(): string[] {
  const abc = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  return Array.from({ length: 8 }, () => {
    const b = randomBytes(8);
    const s = Array.from(b, (x) => abc[x % abc.length]).join("");
    return `${s.slice(0, 4)}-${s.slice(4)}`;
  });
}

export async function mfaStatus(): Promise<{ enabled: boolean; enabledAt: string | null; recoveryLeft: number }> {
  const s = await read<MfaState>("mfa");
  return { enabled: Boolean(s), enabledAt: s?.enabledAt ?? null, recoveryLeft: s?.recovery.length ?? 0 };
}

/* ---------- instellen ---------- */

export async function startMfaSetup(): Promise<{ secret: string; uri: string; qr: string; recovery: string[] }> {
  const secret = newTotpSecret();
  const recovery = newRecoveryCodes();
  await write("mfa_setup", { secret: encrypt(secret), recovery, startedAt: new Date().toISOString() } satisfies MfaSetup);
  const uri = otpauthUri(secret, "Marc", "Marc OS");
  const qr = await QRCode.toString(uri, { type: "svg", margin: 1, color: { dark: "#16112b", light: "#ffffff" } });
  return { secret, uri, qr, recovery };
}

/** Zet de tweede stap aan als de code klopt bij het geheim uit startMfaSetup. */
export async function confirmMfaSetup(code: string): Promise<boolean> {
  const setup = await read<MfaSetup>("mfa_setup");
  if (!setup || Date.now() - Date.parse(setup.startedAt) > 30 * 60_000) return false;
  const secret = decrypt(setup.secret);
  const counter = verifyTotp(secret, code.replace(/\s/g, ""));
  if (counter === null) return false;
  await write("mfa", { secret: setup.secret, enabledAt: new Date().toISOString(), lastCounter: counter, recovery: setup.recovery.map(hashCode) } satisfies MfaState);
  await remove("mfa_setup");
  await remove("mfa_fails");
  return true;
}

/** Zet de tweede stap uit; vraagt een geldige code (of herstelcode) als bevestiging. */
export async function disableMfa(code: string): Promise<boolean> {
  if (!(await checkSecondFactor(code))) return false;
  await remove("mfa");
  return true;
}

/* ---------- inloggen ---------- */

async function failed(): Promise<void> {
  const f = (await read<MfaFails>("mfa_fails")) ?? { count: 0, lockedUntil: null };
  const count = f.count + 1;
  await write("mfa_fails", { count, lockedUntil: count >= MAX_FAILS ? new Date(Date.now() + LOCK_MIN * 60_000).toISOString() : null } satisfies MfaFails);
}

export async function mfaLocked(): Promise<boolean> {
  const f = await read<MfaFails>("mfa_fails");
  return Boolean(f?.lockedUntil && Date.parse(f.lockedUntil) > Date.now());
}

/** Code uit de app (één keer bruikbaar per tijdvak) of een herstelcode (vervalt na gebruik). */
export async function checkSecondFactor(input: string): Promise<boolean> {
  const s = await read<MfaState>("mfa");
  if (!s) return true;
  if (await mfaLocked()) return false;
  const code = input.trim();
  if (/^\d{3}\s?\d{3}$/.test(code)) {
    const counter = verifyTotp(decrypt(s.secret), code.replace(/\s/g, ""));
    if (counter !== null && counter > s.lastCounter) {
      await write("mfa", { ...s, lastCounter: counter });
      await remove("mfa_fails");
      return true;
    }
  } else {
    const h = Buffer.from(hashCode(code));
    const hit = s.recovery.find((r) => timingSafeEqual(Buffer.from(r), h));
    if (hit) {
      await write("mfa", { ...s, recovery: s.recovery.filter((r) => r !== hit) });
      await remove("mfa_fails");
      return true;
    }
  }
  await failed();
  return false;
}

/** Na het wachtwoord: kortlevend bewijs dat stap 1 gelukt is (5 minuten). */
export async function createPendingToken() {
  return new SignJWT({ sub: "mfa-pending" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("5m").sign(jwtKey());
}
export async function verifyPendingToken(token: string | undefined) {
  if (!token) return false;
  try {
    const { payload } = await jwtVerify(token, jwtKey(), { algorithms: ["HS256"] });
    return payload.sub === "mfa-pending";
  } catch {
    return false;
  }
}

/** Onthouden apparaat: geldig zolang de tweede stap niet opnieuw is ingesteld. */
export async function createDeviceToken() {
  const s = await read<MfaState>("mfa");
  return new SignJWT({ sub: "device", v: s?.enabledAt ?? "" }).setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime(`${DEVICE_DAYS}d`).sign(jwtKey());
}
export async function deviceTrusted(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const s = await read<MfaState>("mfa");
  if (!s) return false;
  try {
    const { payload } = await jwtVerify(token, jwtKey(), { algorithms: ["HS256"] });
    return payload.sub === "device" && payload.v === s.enabledAt;
  } catch {
    return false;
  }
}

export const pendingCookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/login", maxAge: 5 * 60 };
export const deviceCookieOptions = { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax" as const, path: "/", maxAge: DEVICE_DAYS * 24 * 60 * 60 };
