import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { sendNotification as realSendNotification } from "web-push";
import { writePrivately } from "../../scripts/hub/phone-api";
import { PUSH_KEYS_FILE_NAME, PUSH_SUBSCRIPTIONS_FILE_NAME, SUBSCRIPTIONS_AT_MOST, approvalNudger, pushKeeperOf, subscriptionFrom, type PushPayload } from "../../scripts/hub/push";

vi.mock("web-push", async (original) => ({ ...(await original<typeof import("web-push")>()), sendNotification: vi.fn() }));

const sendNotification = vi.mocked(realSendNotification);
const folders: string[] = [];
const APPLE = { endpoint: "https://web.push.apple.com/QAbc", keys: { p256dh: "BPkey_-", auth: "c2VjcmV0" } };

function keeper() {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-push-"));
  folders.push(folder);
  return { folder, pushes: pushKeeperOf({ folder, writePrivately, subject: "https://mac.tailnet.ts.net" }) };
}

afterEach(() => {
  vi.useRealTimers();
  sendNotification.mockReset();
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

describe("a push subscription", () => {
  it("takes a whole one from a browser's push service", () => {
    expect(subscriptionFrom({ ...APPLE, expirationTime: null })).toEqual(APPLE);
    expect(subscriptionFrom({ ...APPLE, endpoint: "https://fcm.googleapis.com/fcm/send/x" })).not.toBeNull();
  });

  it("turns down anything else", () => {
    const refused = [
      null,
      "text",
      { endpoint: APPLE.endpoint },
      { ...APPLE, endpoint: "http://web.push.apple.com/QAbc" },
      { ...APPLE, endpoint: "https://evil.example/push" },
      { ...APPLE, endpoint: "https://web.push.apple.com.evil.example/x" },
      { ...APPLE, endpoint: "https://web.push.apple.com:8443/x" },
      { ...APPLE, endpoint: "https://user" + "@web.push.apple.com/x" },
      { ...APPLE, endpoint: `https://web.push.apple.com/${"a".repeat(1100)}` },
      { ...APPLE, keys: { p256dh: "BP", auth: 5 } },
      { ...APPLE, keys: { p256dh: "a".repeat(300), auth: "c2Vj" } },
      { ...APPLE, keys: { p256dh: "not base64!", auth: "c2Vj" } },
      { ...APPLE, keys: { p256dh: "", auth: "c2Vj" } },
    ];
    for (const each of refused) expect(subscriptionFrom(each), JSON.stringify(each)).toBeNull();
  });
});

describe("the push keeper", () => {
  it("makes the VAPID keys once, kept private like the token", () => {
    const { folder, pushes } = keeper();
    const key = pushes.publicKey();
    expect(statSync(join(folder, PUSH_KEYS_FILE_NAME)).mode & 0o777).toBe(0o600);
    expect(pushKeeperOf({ folder, writePrivately, subject: "https://x.ts.net" }).publicKey()).toBe(key);
  });

  it("keeps one subscription per endpoint, private, and at most a few", () => {
    const { folder, pushes } = keeper();
    pushes.subscribe(APPLE);
    pushes.subscribe(APPLE);
    expect(pushes.subscriptions()).toEqual([APPLE]);
    expect(statSync(join(folder, PUSH_SUBSCRIPTIONS_FILE_NAME)).mode & 0o777).toBe(0o600);
    for (let at = 0; at < SUBSCRIPTIONS_AT_MOST + 3; at += 1) pushes.subscribe({ ...APPLE, endpoint: `${APPLE.endpoint}${at}` });
    expect(pushes.subscriptions()).toHaveLength(SUBSCRIPTIONS_AT_MOST);
  });

  it("sends only the payload, and drops a subscription the push service says is gone", async () => {
    const { pushes } = keeper();
    const gone = { ...APPLE, endpoint: `${APPLE.endpoint}gone` };
    const moved = { ...APPLE, endpoint: `${APPLE.endpoint}moved` };
    const busy = { ...APPLE, endpoint: `${APPLE.endpoint}busy` };
    for (const each of [APPLE, gone, moved, busy]) pushes.subscribe(each);
    sendNotification.mockImplementation(async (subscription) => {
      const status = { [gone.endpoint]: 410, [moved.endpoint]: 404, [busy.endpoint]: 503 }[subscription.endpoint];
      if (status !== undefined) throw Object.assign(new Error("push failed"), { statusCode: status });
      return { statusCode: 201, body: "", headers: {} };
    });
    const payload: PushPayload = { title: "kite-shop needs you", body: "An approval is waiting.", house: "kite-shop" };
    await pushes.sendToAll(payload);
    expect(sendNotification).toHaveBeenCalledTimes(4);
    expect(sendNotification.mock.calls[0][1]).toBe(JSON.stringify(payload));
    expect(sendNotification.mock.calls[0][2]).toMatchObject({ vapidDetails: { subject: "https://mac.tailnet.ts.net" } });
    expect(pushes.subscriptions().map((each) => each.endpoint)).toEqual([APPLE.endpoint, busy.endpoint]);
  });
});

describe("the approval nudges", () => {
  const MINUTE = 60_000;

  it("pushes when an approval starts waiting, then at 5 and 12 minutes, and never once it's answered", () => {
    vi.useFakeTimers();
    const sent: PushPayload[] = [];
    const nudger = approvalNudger((payload) => sent.push(payload));
    const askedAt = Date.now();
    const waiting = [{ project: "kite-shop", id: "a", askedAt }];
    const checkEvery = (ms: number, until: number, list = waiting) => {
      const end = askedAt + until;
      while (Date.now() < end) {
        nudger.check(list, Date.now());
        vi.advanceTimersByTime(ms);
      }
    };
    checkEvery(5000, 5 * MINUTE - 1);
    expect(sent).toHaveLength(1);
    checkEvery(5000, 12 * MINUTE - 1);
    expect(sent).toHaveLength(2);
    checkEvery(5000, 14 * MINUTE);
    expect(sent).toHaveLength(3);
    expect(sent.every((payload) => JSON.stringify(payload) === JSON.stringify({ title: "kite-shop needs you", body: "An approval is waiting.", house: "kite-shop" }))).toBe(true);

    const answered: PushPayload[] = [];
    const quiet = approvalNudger((payload) => answered.push(payload));
    quiet.check(waiting, askedAt);
    quiet.check([], askedAt + 5 * MINUTE);
    quiet.check([], askedAt + 12 * MINUTE);
    expect(answered).toHaveLength(1);
  });

  it("knocks once, not a pile, when the Mac wakes late", () => {
    const sent: PushPayload[] = [];
    const nudger = approvalNudger((payload) => sent.push(payload));
    nudger.check([{ project: "kite-shop", id: "a", askedAt: 0 }], 13 * MINUTE);
    nudger.check([{ project: "kite-shop", id: "a", askedAt: 0 }], 13 * MINUTE + 5000);
    expect(sent).toHaveLength(1);
  });
});
