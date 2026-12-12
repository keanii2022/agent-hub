// The hub on the phone (step 61): a small web server that gives the phone page a
// thin JSON layer over the same functions hub:chat uses. It can approve commands
// on the Mac, so it is locked down: it binds only loopback or a Tailscale
// address, every /api call needs the pairing cookie, and the Host and Origin
// headers must name the server itself (DNS rebinding and cross-site posts).

import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { BlockList, isIP } from "node:net";
import { dirname, extname, join, resolve, sep } from "node:path";
import { isForSale, type BuildName } from "../../lib/village/houses";
import {
  answerHouseApproval,
  chatOfHouse,
  runParallel,
  sendToHouse,
  stopHouseChat,
  type Answering,
  type ChatDesk,
  type PendingApproval,
} from "./talk-to-house";
import { approvalRiskOf, type ApprovalRisk } from "./approval-risk";
import { approvalsOf } from "./chat-approvals";
import { readOfAsync } from "./chat-read";
import { unpinLink } from "./pinned-link";

export const PHONE_PORT = 4180;
export const PHONE_HOST = "127.0.0.1";
export const TOKEN_FILE_NAME = "phone-token";
export const COOKIE_NAME = "hub_phone";
const COOKIE_DAYS = 365;
/** A send carries at most the widget's 20000 letters; anything past this is not a chat call. */
const BODY_BYTES_AT_MOST = 128 * 1024;

const allowedAddresses = new BlockList();
allowedAddresses.addSubnet("127.0.0.0", 8, "ipv4");
allowedAddresses.addAddress("::1", "ipv6");
allowedAddresses.addSubnet("100.64.0.0", 10, "ipv4");
allowedAddresses.addSubnet("fd7a:115c:a1e0::", 48, "ipv6");

/** Why `host` may not be bound, or null when it may: loopback, or a Tailscale address. */
export function hostRefusal(host: string): string | null {
  const family = isIP(host);
  if (family === 0) return `--host takes an IP address, not "${host}".`;
  if (host.includes("%")) return `--host takes an address without a %zone, not "${host}".`;
  if (allowedAddresses.check(host, family === 4 ? "ipv4" : "ipv6")) return null;
  return `${host} isn't loopback or a Tailscale address (100.64.0.0/10, fd7a:115c:a1e0::/48), so the phone hub won't listen there.`;
}

/** An IPv6 address in the short lowercase form a browser puts in its Host header; anything else as given. */
export function normalHost(host: string): string {
  return isIP(host) === 6 ? new URL(`http://[${host}]`).hostname.slice(1, -1) : host;
}

function isLoopback(host: string): boolean {
  return normalHost(host) === "::1" || host.startsWith("127.");
}

/** "127.0.0.1:4180", or "[::1]:4180": how the host and port are written in a URL and a Host header. */
export function hostAndPort(host: string, port: number): string {
  return `${isIP(host) === 6 ? `[${normalHost(host)}]` : host}:${port}`;
}

export function pairLinkOf(host: string, port: number, token: string): string {
  return `http://${hostAndPort(host, port)}/pair#${token}`;
}

/** The pairing token's file: next to the hub's record and chat notes, which git ignores. */
export function tokenFileOf(databasePath: string): string {
  return join(dirname(databasePath), TOKEN_FILE_NAME);
}

/** Written to a fresh 0600 draft and renamed over: a mode only applies to a file being created. */
export function newToken(tokenFile: string): string {
  const token = randomBytes(32).toString("base64url");
  mkdirSync(dirname(tokenFile), { recursive: true });
  const draft = `${tokenFile}.${process.pid}.draft`;
  writeFileSync(draft, `${token}\n`, { mode: 0o600 });
  chmodSync(draft, 0o600);
  renameSync(draft, tokenFile);
  return token;
}

export function readToken(tokenFile: string): string | null {
  try {
    const token = readFileSync(tokenFile, "utf8").trim();
    return token === "" ? null : token;
  } catch {
    return null;
  }
}

/** The token, made private first when others could read its file. */
export function tokenOrNew(tokenFile: string): string {
  const token = readToken(tokenFile);
  if (token === null) return newToken(tokenFile);
  if ((statSync(tokenFile).mode & 0o077) !== 0) {
    chmodSync(tokenFile, 0o600);
    console.error(`${tokenFile} could be read by other users; it's private (600) now.`);
  }
  return token;
}

/** Equal in constant time: both sides are hashed first, so their lengths never show either. */
export function sameSecret(given: string, expected: string): boolean {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  return timingSafeEqual(digest(given), digest(expected));
}

/** The cookie a paired phone carries: derived from the token, so a new token signs every phone out. */
export function cookieValueOf(token: string): string {
  return createHmac("sha256", token).update("agent-hub phone cookie").digest("base64url");
}

export function cookieOf(header: string | undefined, name: string = COOKIE_NAME): string | null {
  for (const part of (header ?? "").split(";")) {
    const at = part.indexOf("=");
    if (at > 0 && part.slice(0, at).trim() === name) return part.slice(at + 1).trim();
  }
  return null;
}

export function hasPairedCookie(cookieHeader: string | undefined, token: string | null): boolean {
  const given = cookieOf(cookieHeader);
  return token !== null && given !== null && sameSecret(given, cookieValueOf(token));
}

/** The Host headers the server answers to: its own address, plus localhost when bound to loopback. */
export function allowedHostsOf(host: string, port: number): string[] {
  return [hostAndPort(host, port), ...(isLoopback(host) ? [`localhost:${port}`] : [])];
}

/** Why a request is refused before it is read: a Host that isn't the server, or a POST from another origin. */
export function headerRefusal(method: string, hostHeader: string | undefined, originHeader: string | undefined, allowedHosts: readonly string[]): string | null {
  const host = hostHeader?.toLowerCase();
  if (host === undefined || !allowedHosts.includes(host)) return "That address isn't this phone hub.";
  if (method !== "GET" && method !== "HEAD" && originHeader?.toLowerCase() !== `http://${host}`) return "That request didn't come from the phone page.";
  return null;
}

/**
 * The requests the phone was shown, per house, and which cut ones it opened.
 * Allow approves the whole request, so a cut one can't be allowed until its
 * whole text has been fetched once (step 63b), here as well as on the page.
 */
export type ShownRequests = Map<string, Map<string, { truncated: boolean; opened: boolean }>>;

export function rememberShown(shown: ShownRequests, project: string, approvals: readonly PendingApproval[]): void {
  const before = shown.get(project);
  shown.set(project, new Map(approvals.map((request) => [request.id, { truncated: "truncated" in request, opened: before?.get(request.id)?.opened ?? false }])));
}

/** Why the phone may not give this answer, or null when it may. */
export function answerRefusal(shown: ShownRequests, project: string, id: string, choice: string): string | null {
  const request = shown.get(project)?.get(id);
  if (request === undefined) return "That request isn't the one on your screen.";
  if (choice === "allow" && request.truncated && !request.opened) return "Open the whole request before you allow it.";
  return null;
}

/** How a card looks (step 65's rules): a risky one says why in one line, and Allow takes a press and hold. */
export type RiskLook = { risk: ApprovalRisk; why?: string };

function riskyWhyOf(tool: string, input: Record<string, unknown>): string {
  if (/delete|remove/i.test(tool)) return "It deletes something.";
  if (tool !== "Bash") return "It writes outside this house's folder.";
  const command = typeof input.command === "string" ? input.command : "";
  if (/\bgit\s+push\b/.test(command)) return "It pushes to GitHub.";
  if (/(^|[\s;&|])rm\s/.test(command)) return "It deletes files.";
  return "It runs a command that can change things.";
}

export function riskLookOf(tool: string, input: Record<string, unknown>, folder: string): RiskLook {
  const risk = approvalRiskOf(tool, input, folder);
  return risk === "risky" ? { risk, why: riskyWhyOf(tool, input) } : { risk };
}

/** A request the hub can't find the tool of any more is shown as risky: the look never makes Allow easier by guessing. */
const UNKNOWN_LOOK: RiskLook = { risk: "risky", why: "The hub couldn't tell what it touches." };

/** What the phone sees of a request: a cut one without its whole text, which it fetches on its own. */
export function phoneApprovalOf(request: PendingApproval, look?: RiskLook): { id: string; words: string; truncated?: true } & Partial<RiskLook> {
  const shown = "truncated" in request ? { id: request.id, words: request.words, truncated: true as const } : { id: request.id, words: request.words };
  return look === undefined ? shown : { ...shown, ...look };
}

/** The houses other than `project` that wait on the owner: the chat's Back badge (step 61e). */
export function othersNeedingYou(cards: readonly HouseCard[], project: string): string[] {
  return cards.filter((card) => card.light === "needs-you" && card.project !== project).map((card) => card.project);
}

export type HouseLight = "needs-you" | "working" | "idle" | "dark";

function isFolder(path: string | undefined): boolean {
  if (path === undefined) return false;
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export type HouseCard = { project: string; build: BuildName; light: HouseLight; answering: Answering | null; lastAgent: Answering | null };

/** Every house on the street with a project, and how it stands right now. */
export function housesOf(desk: ChatDesk): HouseCard[] {
  return desk.houses.flatMap((entry): HouseCard[] => {
    if (isForSale(entry)) return [];
    const folder = desk.street.find((house) => house.project === entry.project)?.folder;
    if (!isFolder(folder)) return [{ project: entry.project, build: entry.build, light: "dark", answering: null, lastAgent: null }];
    const chat = chatOfHouse(desk, entry.project);
    const light: HouseLight = chat.running ? (chat.approvals.length > 0 ? "needs-you" : "working") : "idle";
    return [{ project: entry.project, build: entry.build, light, answering: chat.answering, lastAgent: chat.lastAgent }];
  });
}

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".wav": "audio/wav",
};

const SECURITY_HEADERS = {
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
};

export type PhoneFiles = { phone: string; widget: string; village: string };

export type PhoneServerOptions = {
  host: string;
  port: number;
  tokenFile: string;
  deskNow: () => ChatDesk;
  files: PhoneFiles;
};

/** The page's files by their path: the phone page, the widget's shared chat helpers, and the built village package. */
function staticFileOf(path: string, files: PhoneFiles): string | null {
  const roots: [string, string][] = [["/phone/", files.phone], ["/widget/", files.widget], ["/village/", files.village]];
  if (path === "/" || path === "/pair") return join(files.phone, "index.html");
  if (path === "/manifest.webmanifest") return join(files.phone, "manifest.webmanifest");
  for (const [prefix, root] of roots) {
    if (!path.startsWith(prefix)) continue;
    const file = resolve(root, `.${decodeURIComponent(path.slice(prefix.length - 1))}`);
    if (!file.startsWith(resolve(root) + sep) || STATIC_TYPES[extname(file)] === undefined) return null;
    return file;
  }
  return null;
}

function send(response: ServerResponse, status: number, body: unknown, headers: Record<string, string> = {}): void {
  response.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...headers });
  response.end(JSON.stringify(body));
}

/** Thrown by readBody past BODY_BYTES_AT_MOST, so the server can answer 413 before it closes. */
class BodyTooBig extends Error {}

/** Whether every %-escape in `path` decodes: a broken one makes decodeURIComponent throw. */
function isDecodable(path: string): boolean {
  try {
    decodeURIComponent(path);
    return true;
  } catch {
    return false;
  }
}

function readBody(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  return new Promise((done, fail) => {
    const parts: Buffer[] = [];
    let size = 0;
    request.on("data", (part: Buffer) => {
      if (size > BODY_BYTES_AT_MOST) return;
      size += part.length;
      if (size > BODY_BYTES_AT_MOST) fail(new BodyTooBig());
      else parts.push(part);
    });
    request.on("end", () => {
      try {
        const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8") || "{}");
        done(typeof body === "object" && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : null);
      } catch {
        done(null);
      }
    });
    request.on("error", () => done(null));
  });
}

const NOT_UNDERSTOOD = { sent: false, reason: "The phone sent something the hub didn't understand." };

export function createPhoneServer({ host, port, tokenFile, deskNow, files }: PhoneServerOptions): Server {
  const allowedHosts = allowedHostsOf(host, port);
  const shown: ShownRequests = new Map();

  function serveFile(path: string, response: ServerResponse): void {
    const file = staticFileOf(path, files);
    let body: Buffer;
    try {
      if (file === null) throw new Error("not a page file");
      body = readFileSync(file);
    } catch {
      send(response, 404, { reason: "Nothing here." });
      return;
    }
    response.writeHead(200, { ...SECURITY_HEADERS, "content-type": STATIC_TYPES[extname(file as string)], "cache-control": "no-cache" });
    response.end(body);
  }

  async function pair(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const body = await readBody(request);
    const token = readToken(tokenFile);
    if (token === null || typeof body?.token !== "string" || !sameSecret(body.token, token)) {
      send(response, 403, { paired: false, reason: "That pair link is old or wrong. Run hub:phone -- pair for a fresh one." });
      return;
    }
    const cookie = `${COOKIE_NAME}=${cookieValueOf(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${COOKIE_DAYS * 24 * 60 * 60}`;
    send(response, 200, { paired: true }, { "set-cookie": cookie });
  }

  async function houseCall(method: string, project: string, what: string | undefined, extra: string | undefined, request: IncomingMessage): Promise<[number, unknown]> {
    const desk = deskNow();
    if (!desk.street.some((house) => house.project === project)) return [404, { reason: `${project} has no house on the street.` }];
    if (method === "GET" && what === undefined) {
      const read = await readOfAsync(desk, project);
      rememberShown(shown, project, read.approvals);
      const folder = desk.street.find((house) => house.project === project)?.folder ?? "";
      const asked = new Map(read.approvals.length === 0 ? [] : approvalsOf(desk.chatsFolder, project).map((request) => [request.id, request]));
      const approvals = read.approvals.map((request) => {
        const raw = asked.get(request.id);
        return phoneApprovalOf(request, raw === undefined ? UNKNOWN_LOOK : riskLookOf(raw.tool, raw.input, folder));
      });
      return [200, { ...read, approvals, othersNeedYou: othersNeedingYou(housesOf(desk), project) }];
    }
    if (method === "GET" && what === "approvals" && extra !== undefined) {
      if (shown.get(project)?.get(extra) === undefined) return [404, { reason: "That request isn't the one on your screen." }];
      const request = chatOfHouse(desk, project).approvals.find((each) => each.id === extra);
      if (request === undefined) return [404, { reason: "That request isn't waiting any more." }];
      const entry = shown.get(project)?.get(extra);
      if (entry !== undefined) entry.opened = true;
      return [200, { id: request.id, fullWords: "fullWords" in request ? request.fullWords : request.words }];
    }
    if (method !== "POST" || extra !== undefined) return [404, NOT_UNDERSTOOD];
    const body = await readBody(request);
    if (body === null) return [400, NOT_UNDERSTOOD];
    if (what === "send") return typeof body.message === "string" ? [200, sendToHouse(desk, project, body.message)] : [400, NOT_UNDERSTOOD];
    if (what === "stop") return [200, stopHouseChat(desk, project)];
    if (what === "unpin") return [200, unpinLink(desk.chatsFolder, project)];
    if (what === "parallel") return body.confirm === true ? [200, runParallel(desk, project)] : [400, { sent: false, reason: "Parallel needs a yes first." }];
    if (what === "answer") {
      const { id, choice } = body;
      if (typeof id !== "string" || typeof choice !== "string") return [400, NOT_UNDERSTOOD];
      const refused = answerRefusal(shown, project, id, choice);
      if (refused !== null) return [409, { answered: false, reason: refused }];
      const outcome = answerHouseApproval(desk, project, id, choice);
      if (outcome.answered) shown.get(project)?.delete(id);
      return [200, outcome];
    }
    return [404, NOT_UNDERSTOOD];
  }

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const method = request.method ?? "GET";
    const refused = headerRefusal(method, request.headers.host, request.headers.origin, allowedHosts);
    if (refused !== null) {
      send(response, 403, { reason: refused });
      return;
    }
    const path = new URL(request.url ?? "/", "http://phone.invalid").pathname;
    if (!isDecodable(path)) {
      send(response, 400, { reason: "bad address" });
      return;
    }
    if (!path.startsWith("/api/")) {
      if (method !== "GET" && method !== "HEAD") send(response, 405, { reason: "Pages are only read." });
      else serveFile(path, response);
      return;
    }
    if (path === "/api/pair" && method === "POST") return pair(request, response);
    if (!hasPairedCookie(request.headers.cookie, readToken(tokenFile))) {
      send(response, 401, { reason: "This phone isn't paired. Open the pair link from hub:phone -- pair." });
      return;
    }
    if (path === "/api/houses" && method === "GET") {
      send(response, 200, { houses: housesOf(deskNow()) });
      return;
    }
    const [, , houses, project, what, extra, ...more] = path.split("/");
    if (houses !== "houses" || project === undefined || project === "" || more.length > 0) {
      send(response, 404, NOT_UNDERSTOOD);
      return;
    }
    const [status, body] = await houseCall(method, decodeURIComponent(project), what, extra, request);
    send(response, status, body);
  }

  return createServer((request, response) => {
    answer(request, response).catch((problem: unknown) => {
      if (problem instanceof BodyTooBig && !response.headersSent) {
        // The rest of the body is read and dropped so the phone gets to read this reason, then the connection closes.
        send(response, 413, { sent: false, reason: "That's too much for one message." }, { connection: "close" });
        return;
      }
      console.error(problem instanceof Error ? problem.message : String(problem));
      if (!response.headersSent) send(response, 500, { sent: false, reason: "The phone hub couldn't reach the house's crew." });
      else response.end();
    });
  });
}
