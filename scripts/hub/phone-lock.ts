// The Face ID lock (step 75): a passkey per phone, checked by the hub itself.
// Only the served name (https://<name> through tailscale serve) has it: WebAuthn
// needs https and a real domain for the passkey to belong to. A pair opens a
// short window to register a passkey; a fresh passkey check gives an unlock
// cookie that lasts while the app is in view. A fresh open, the lock button, or
// more than a few seconds in the background ends it; a few idle minutes do too.

import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
} from "@simplewebauthn/server";
import { cookieOf, writePrivately } from "./phone-api";

export const PASSKEYS_FILE_NAME = "phone-passkeys.json";
export const UNLOCK_COOKIE_NAME = "hub_unlock";
export const SETUP_COOKIE_NAME = "hub_passkey_setup";
/** How long after a pair the phone may register its passkey. */
export const SETUP_MINUTES = 10;
/** Idle minutes before the app asks for Face ID again. */
export const UNLOCK_IDLE_MINUTES = 5;
/** Seconds the app may sit in the background and come back still unlocked: the photo picker, a look at notifications, a quick app switch. */
export const AWAY_GRACE_SECONDS = 15;
/** How long an unlock's challenge stays good: the lock screen fetches one before the tap, so Face ID starts inside the tap. */
export const CHALLENGE_MINUTES = 5;
/** Unlock challenges waiting at once; the oldest goes first, so a page asking over and over can't grow the hub's memory. */
const CHALLENGES_AT_MOST = 20;
const RP_NAME = "Hub";
const USER_NAME = "owner";

export type StoredPasskey = { id: string; publicKey: string; counter: number; transports: string[]; addedAt: string };

/** null when the file is there but can't be read: the lock then stays on, and re-pairing registers a fresh passkey. */
function readPasskeys(file: string): StoredPasskey[] | null {
  let text: string;
  try {
    text = readFileSync(file, "utf8");
  } catch {
    return [];
  }
  try {
    const read: unknown = JSON.parse(text);
    const list = (read as { passkeys?: unknown })?.passkeys;
    if (!Array.isArray(list)) return null;
    const isPasskey = (each: unknown): each is StoredPasskey => {
      const { id, publicKey, counter, transports } = (each ?? {}) as Record<string, unknown>;
      return typeof id === "string" && typeof publicKey === "string" && typeof counter === "number" && Array.isArray(transports);
    };
    return list.every(isPasskey) ? list : null;
  } catch {
    return null;
  }
}

function writePasskeys(file: string, passkeys: readonly StoredPasskey[]): void {
  writePrivately(file, `${JSON.stringify({ passkeys }, null, 2)}\n`);
}

export type LockAnswer = [number, unknown, Record<string, string | string[]>?];

/**
 * Who asks whether a cookie is unlocked. "app": the page in view; it slides the
 * idle minutes, and ends an unlock that was away past the grace. "background": the
 * hidden page's polls; they neither slide nor look at the away mark. "preview": the
 * dev-server preview on :8443; opening it hides the app, so it slides but ignores the away mark.
 */
export type UnlockAsker = "app" | "background" | "preview";

export type PhoneLock = {
  /** True once a passkey is registered (or the passkeys file is unreadable). */
  isOn(): boolean;
  /** Whether the Cookie header holds a live unlock, by the rules of who asks. */
  isUnlocked(cookieHeader: string | undefined, asker?: UnlockAsker): boolean;
  /** The Set-Cookie that opens the registration window, given out by a pair through the served name. */
  setupCookieAfterPair(): string;
  /** /api/lock/<what>. `readBody` is the hub's own, with its size cap. */
  call(method: string, what: string, cookieHeader: string | undefined, readBody: () => Promise<Record<string, unknown> | null>): Promise<LockAnswer>;
};

export type PhoneLockOptions = { servedName: string; tokenFile: string; now?: () => number };

export function passkeysFileOf(tokenFile: string): string {
  return join(dirname(tokenFile), PASSKEYS_FILE_NAME);
}

const newSecret = () => randomBytes(32).toString("base64url");

const secureCookie = (name: string, value: string, extra: string) => `${name}=${value}; HttpOnly; Secure; SameSite=Strict; ${extra}`;

export function phoneLockOf({ servedName, tokenFile, now = Date.now }: PhoneLockOptions): PhoneLock {
  const file = passkeysFileOf(tokenFile);
  const origin = `https://${servedName}`;
  // A second hub on another `tailscale serve --https=<port>` has "name:port"; passkeys belong to the bare name.
  const rpID = servedName.replace(/:\d+$/, "");
  const setups = new Map<string, { expiresAt: number; challenge: string | null }>();
  const unlocks = new Map<string, { lastUsed: number; awaySince: number | null }>();
  const challenges = new Map<string, number>();

  function dropOld(): void {
    const at = now();
    for (const [ticket, setup] of setups) if (at > setup.expiresAt) setups.delete(ticket);
    for (const [unlock, { lastUsed }] of unlocks) if (at - lastUsed > UNLOCK_IDLE_MINUTES * 60_000) unlocks.delete(unlock);
    for (const [challenge, expiresAt] of challenges) if (at > expiresAt) challenges.delete(challenge);
  }

  function liveSetup(cookieHeader: string | undefined): { ticket: string; setup: { expiresAt: number; challenge: string | null } } | null {
    dropOld();
    const ticket = cookieOf(cookieHeader, SETUP_COOKIE_NAME);
    const setup = ticket === null ? undefined : setups.get(ticket);
    return ticket === null || setup === undefined ? null : { ticket, setup };
  }

  function unlockCookie(): string {
    dropOld();
    const unlock = newSecret();
    unlocks.set(unlock, { lastUsed: now(), awaySince: null });
    return secureCookie(UNLOCK_COOKIE_NAME, unlock, "Path=/");
  }

  /** The challenge, taken so it can't be used twice; false when it was never given out or is old. */
  function takeChallenge(challenge: string): boolean {
    dropOld();
    return challenges.delete(challenge);
  }

  const isOn = () => readPasskeys(file)?.length !== 0;

  function liveUnlock(cookieHeader: string | undefined): string | null {
    dropOld();
    const unlock = cookieOf(cookieHeader, UNLOCK_COOKIE_NAME);
    return unlock !== null && unlocks.has(unlock) ? unlock : null;
  }

  /** Back in view: an unlock away past the grace ends, one back inside it is no longer away. */
  function isBack(unlock: string): boolean {
    const held = unlocks.get(unlock);
    if (held === undefined) return false;
    if (held.awaySince !== null && now() - held.awaySince > AWAY_GRACE_SECONDS * 1000) {
      unlocks.delete(unlock);
      return false;
    }
    held.awaySince = null;
    return true;
  }

  function isUnlocked(cookieHeader: string | undefined, asker: UnlockAsker = "app"): boolean {
    const unlock = liveUnlock(cookieHeader);
    if (unlock === null) return false;
    if (asker === "app" && !isBack(unlock)) return false;
    if (asker !== "background") unlocks.get(unlock)!.lastUsed = now();
    return true;
  }

  function goneAway(cookieHeader: string | undefined): LockAnswer {
    const unlock = liveUnlock(cookieHeader);
    const held = unlock === null ? undefined : unlocks.get(unlock);
    if (held !== undefined) held.awaySince ??= now();
    return [200, { away: held !== undefined }];
  }

  function lockNow(cookieHeader: string | undefined): LockAnswer {
    const unlock = liveUnlock(cookieHeader);
    if (unlock !== null) unlocks.delete(unlock);
    return [200, { on: isOn(), unlocked: false }, { "set-cookie": secureCookie(UNLOCK_COOKIE_NAME, "", "Path=/; Max-Age=0") }];
  }

  async function setupOptions(cookieHeader: string | undefined): Promise<LockAnswer> {
    const live = liveSetup(cookieHeader);
    if (live === null) return [403, { reason: "Setting up Face ID needs a fresh pair. Run hub:phone -- pair on the Mac." }];
    const options = await generateRegistrationOptions({
      rpName: RP_NAME,
      rpID,
      userName: USER_NAME,
      attestationType: "none",
      authenticatorSelection: { authenticatorAttachment: "platform", residentKey: "preferred", userVerification: "required" },
    });
    live.setup.challenge = options.challenge;
    return [200, options];
  }

  async function setUp(cookieHeader: string | undefined, body: Record<string, unknown> | null): Promise<LockAnswer> {
    const live = liveSetup(cookieHeader);
    if (live === null || live.setup.challenge === null) return [403, { reason: "Setting up Face ID needs a fresh pair. Run hub:phone -- pair on the Mac." }];
    const { challenge } = live.setup;
    live.setup.challenge = null;
    let checked;
    try {
      checked = await verifyRegistrationResponse({
        response: body?.response as RegistrationResponseJSON,
        expectedChallenge: challenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        requireUserVerification: true,
      });
    } catch {
      return [400, { reason: "Face ID setup didn't check out. Try again." }];
    }
    if (!checked.verified) return [400, { reason: "Face ID setup didn't check out. Try again." }];
    setups.delete(live.ticket);
    const { credential } = checked.registrationInfo;
    const kept = (readPasskeys(file) ?? []).filter((each) => each.id !== credential.id);
    const added: StoredPasskey = {
      id: credential.id,
      publicKey: Buffer.from(credential.publicKey).toString("base64url"),
      counter: credential.counter,
      transports: credential.transports ?? [],
      addedAt: new Date(now()).toISOString(),
    };
    writePasskeys(file, [...kept, added]);
    const endSetup = secureCookie(SETUP_COOKIE_NAME, "", "Path=/api/lock; Max-Age=0");
    return [200, { unlocked: true }, { "set-cookie": [unlockCookie(), endSetup] }];
  }

  async function unlockOptions(): Promise<LockAnswer> {
    const passkeys = readPasskeys(file) ?? [];
    const options = await generateAuthenticationOptions({
      rpID,
      userVerification: "required",
      allowCredentials: passkeys.map(({ id, transports }) => ({ id, transports })),
    });
    dropOld();
    while (challenges.size >= CHALLENGES_AT_MOST) challenges.delete(challenges.keys().next().value as string);
    challenges.set(options.challenge, now() + CHALLENGE_MINUTES * 60_000);
    return [200, options];
  }

  async function unlock(body: Record<string, unknown> | null): Promise<LockAnswer> {
    const response = body?.response as AuthenticationResponseJSON | undefined;
    const passkeys = readPasskeys(file) ?? [];
    const passkey = passkeys.find((each) => each.id === response?.id);
    if (response === undefined || passkey === undefined) return [403, { reason: "That passkey isn't one the hub knows. Pair again from the Mac to set up a new one." }];
    let checked;
    try {
      checked = await verifyAuthenticationResponse({
        response,
        expectedChallenge: takeChallenge,
        expectedOrigin: origin,
        expectedRPID: rpID,
        credential: { id: passkey.id, publicKey: Buffer.from(passkey.publicKey, "base64url"), counter: passkey.counter, transports: passkey.transports },
        requireUserVerification: true,
      });
    } catch {
      return [403, { reason: "Face ID didn't check out. Try again." }];
    }
    if (!checked.verified) return [403, { reason: "Face ID didn't check out. Try again." }];
    writePasskeys(
      file,
      passkeys.map((each) => (each.id === passkey.id ? { ...each, counter: checked.authenticationInfo.newCounter } : each)),
    );
    return [200, { unlocked: true }, { "set-cookie": unlockCookie() }];
  }

  return {
    isOn,
    isUnlocked,
    setupCookieAfterPair() {
      dropOld();
      const ticket = newSecret();
      setups.set(ticket, { expiresAt: now() + SETUP_MINUTES * 60_000, challenge: null });
      return secureCookie(SETUP_COOKIE_NAME, ticket, `Path=/api/lock; Max-Age=${SETUP_MINUTES * 60}`);
    },
    async call(method, what, cookieHeader, readBody) {
      if (method === "GET" && what === "state") {
        const unlock = liveUnlock(cookieHeader);
        return [200, { on: isOn(), unlocked: unlock !== null && isBack(unlock), canSetUp: liveSetup(cookieHeader) !== null }];
      }
      if (method !== "POST") return [404, { reason: "The phone sent something the hub didn't understand." }];
      if (what === "setup-options") return setupOptions(cookieHeader);
      if (what === "setup") return setUp(cookieHeader, await readBody());
      if (what === "unlock-options") return unlockOptions();
      if (what === "unlock") return unlock(await readBody());
      if (what === "away") return goneAway(cookieHeader);
      if (what === "lock") return lockNow(cookieHeader);
      return [404, { reason: "The phone sent something the hub didn't understand." }];
    },
  };
}
