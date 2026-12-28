import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generateVAPIDKeys, sendNotification, type RequestOptions } from "web-push";
import { remindersDueAt } from "./notices";

// Web push to the phone's Home Screen app (step 72): the second sender of the
// approval notice, so a waiting approval is heard while the app is closed. A
// push carries only the house's name; it can't approve anything, a tap only
// opens the app on that house.

export const PUSH_KEYS_FILE_NAME = "phone-push-keys";
export const PUSH_SUBSCRIPTIONS_FILE_NAME = "phone-push-subscriptions";
/** One per phone or browser; past this the oldest is dropped. */
export const SUBSCRIPTIONS_AT_MOST = 10;
const ENDPOINT_LETTERS_AT_MOST = 1024;
const KEY_LETTERS_AT_MOST = 256;
// A push older than the approval's own 15 minutes is no use, so the push service may drop it after that.
const PUSH_TTL_SECONDS = 15 * 60;
// Only the browsers' own push services: a paired phone can't make the hub post to any other address.
const PUSH_SERVICE_HOSTS = [/\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/];
const BASE64URL = /^[A-Za-z0-9_-]+={0,2}$/;

export type PushSubscription = { endpoint: string; keys: { p256dh: string; auth: string } };
/** `post` opens that one post instead of the house (step 186). */
export type PushPayload = { title: string; body: string; house: string; post?: string };
export type VapidKeys = { publicKey: string; privateKey: string };
export type SendPush = (subscription: PushSubscription, payload: string, options: RequestOptions) => Promise<unknown>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isKey(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= KEY_LETTERS_AT_MOST && BASE64URL.test(value);
}

/** The subscription as the hub keeps it, or null when it isn't a whole one from a known push service. */
export function subscriptionFrom(value: unknown): PushSubscription | null {
  if (!isRecord(value) || !isRecord(value.keys)) return null;
  const { endpoint } = value;
  const { p256dh, auth } = value.keys;
  if (typeof endpoint !== "string" || endpoint.length > ENDPOINT_LETTERS_AT_MOST || !isKey(p256dh) || !isKey(auth)) return null;
  let url: URL;
  try {
    url = new URL(endpoint);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.username !== "" || url.password !== "" || url.port !== "") return null;
  if (!PUSH_SERVICE_HOSTS.some((host) => host.test(url.hostname))) return null;
  return { endpoint, keys: { p256dh, auth } };
}

export function approvalPushOf(house: string): PushPayload {
  return { title: `${house} needs you`, body: "An approval is waiting.", house };
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** The status a push service answered with, when the send failed on one. */
function statusOf(problem: unknown): number | null {
  return isRecord(problem) && typeof problem.statusCode === "number" ? problem.statusCode : null;
}

export type PushKeeperOptions = {
  folder: string;
  /** Written private (0600), like the phone token. */
  writePrivately: (file: string, text: string) => void;
  /** Who the push services may contact about this sender: an https URL or a mailto. */
  subject: string;
  sendPush?: SendPush;
};

export type PushKeeper = {
  publicKey: () => string;
  subscribe: (subscription: PushSubscription) => void;
  unsubscribe: (endpoint: string) => void;
  subscriptions: () => PushSubscription[];
  sendToAll: (payload: PushPayload) => Promise<void>;
};

/** The VAPID keys, made once, and the subscriptions, both kept next to the phone token. */
export function pushKeeperOf({ folder, writePrivately, subject, sendPush = sendNotification }: PushKeeperOptions): PushKeeper {
  const keysFile = join(folder, PUSH_KEYS_FILE_NAME);
  const subscriptionsFile = join(folder, PUSH_SUBSCRIPTIONS_FILE_NAME);
  let keys: VapidKeys | null = null;

  function vapidKeys(): VapidKeys {
    if (keys !== null) return keys;
    const read = readJson(keysFile);
    if (isRecord(read) && typeof read.publicKey === "string" && typeof read.privateKey === "string") keys = { publicKey: read.publicKey, privateKey: read.privateKey };
    else {
      const made = generateVAPIDKeys();
      keys = { publicKey: made.publicKey, privateKey: made.privateKey };
      writePrivately(keysFile, `${JSON.stringify(keys)}\n`);
    }
    return keys;
  }

  function subscriptions(): PushSubscription[] {
    const read = readJson(subscriptionsFile);
    if (!Array.isArray(read)) return [];
    return read.map(subscriptionFrom).filter((each): each is PushSubscription => each !== null);
  }

  function keep(list: readonly PushSubscription[]): void {
    writePrivately(subscriptionsFile, `${JSON.stringify(list)}\n`);
  }

  function unsubscribe(endpoint: string): void {
    const before = subscriptions();
    const after = before.filter((each) => each.endpoint !== endpoint);
    if (after.length !== before.length) keep(after);
  }

  return {
    publicKey: () => vapidKeys().publicKey,
    subscribe(subscription) {
      const others = subscriptions().filter((each) => each.endpoint !== subscription.endpoint);
      keep([...others, subscription].slice(-SUBSCRIPTIONS_AT_MOST));
    },
    unsubscribe,
    subscriptions,
    async sendToAll(payload) {
      const { publicKey, privateKey } = vapidKeys();
      const body = JSON.stringify(payload);
      await Promise.all(
        subscriptions().map(async (subscription) => {
          try {
            await sendPush(subscription, body, { vapidDetails: { subject, publicKey, privateKey }, TTL: PUSH_TTL_SECONDS, urgency: "high" });
          } catch (problem) {
            const status = statusOf(problem);
            // 404 and 410 mean the phone dropped this subscription for good; anything else may pass.
            if (status === 404 || status === 410) unsubscribe(subscription.endpoint);
          }
        }),
      );
    },
  };
}

/** An approval waiting on the owner right now; `askedAt` in ms. */
export type WaitingApproval = { project: string; id: string; askedAt: number };

/**
 * Pushes once when an approval starts waiting and again at each reminder
 * (5 and 12 minutes), never for one that is answered or gone. At most one push
 * per approval per check, so a Mac waking late doesn't send a pile of them.
 */
export function approvalNudger(push: (payload: PushPayload) => void, remindAfterMs?: readonly number[]): { check: (waiting: readonly WaitingApproval[], now: number) => void } {
  const pushed = new Map<string, number>();
  return {
    check(waiting, now) {
      const live = new Set(waiting.map((approval) => approval.id));
      for (const id of pushed.keys()) if (!live.has(id)) pushed.delete(id);
      for (const approval of waiting) {
        const due = 1 + remindersDueAt(now - approval.askedAt, remindAfterMs);
        if (due <= (pushed.get(approval.id) ?? 0)) continue;
        pushed.set(approval.id, due);
        push(approvalPushOf(approval.project));
      }
    },
  };
}
