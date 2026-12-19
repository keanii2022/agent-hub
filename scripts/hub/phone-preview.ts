// The preview pass-through (step 74): a house's dev server listens on the
// Mac's localhost, which the phone can't reach. The phone asks the hub to show
// a house, the hub notes that house's own dev server port, and this second
// loopback server (behind `tailscale serve --https=8443`) passes the phone's
// requests to it. The port only ever comes from the hub's own lookup.

import { createServer, request as httpRequest, STATUS_CODES, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import { devServerPortOf } from "./chat-status";
import { COOKIE_NAME, PHONE_PORT, cookieOf, hasPairedCookie, readToken } from "./phone-api";
import { SETUP_COOKIE_NAME, UNLOCK_COOKIE_NAME, phoneLockOf, type PhoneLock } from "./phone-lock";

export const PREVIEW_PORT = 4181;
/** The https port `tailscale serve --https=8443` gives the preview on the phone. */
export const PREVIEW_PUBLIC_PORT = 8443;
const PREVIEW_TARGET = "127.0.0.1";

export type PreviewChoice = { project: string; port: number | null };

export type Previews = {
  /** The hub's POST /api/houses/:project/preview: remembers that house's dev server for this paired cookie. */
  choose(cookie: string, project: string, folder: string): Promise<[number, unknown]>;
  choiceOf(cookie: string): PreviewChoice | undefined;
};

/** Why `port` can't be previewed, or null when it can: never the hub's own ports or a system one. */
export function previewPortRefusal(port: number, hubPorts: readonly number[] = []): string | null {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) return `Port ${port} isn't a dev server's.`;
  if ([PHONE_PORT, PREVIEW_PORT, ...hubPorts].includes(port)) return `Port ${port} is the hub's own.`;
  return null;
}

export function previewsOf({ hubPorts, portOf = devServerPortOf }: { hubPorts: readonly number[]; portOf?: (folder: string) => Promise<number | null> }): Previews {
  const choices = new Map<string, PreviewChoice>();
  return {
    async choose(cookie, project, folder) {
      const port = await portOf(folder);
      const refused = port === null ? null : previewPortRefusal(port, hubPorts);
      if (refused !== null) {
        choices.delete(cookie);
        return [409, { chosen: false, reason: refused }];
      }
      choices.set(cookie, { project, port });
      return [200, { chosen: true }];
    },
    choiceOf: (cookie) => choices.get(cookie),
  };
}

// Built on each call: phone-api and this file import each other, so a top-level list can read COOKIE_NAME before it is set.
const hubCookieNames = () => [COOKIE_NAME, UNLOCK_COOKIE_NAME, SETUP_COOKIE_NAME];

/** The Cookie header without the hub's own cookies, so a dev server never sees them; undefined when nothing is left. */
export function withoutHubCookie(header: string | undefined): string | undefined {
  const names = hubCookieNames();
  const kept = (header ?? "")
    .split(";")
    .map((part) => part.trim())
    .filter((part) => part !== "" && !names.includes(part.split("=")[0].trim()));
  return kept.length === 0 ? undefined : kept.join("; ");
}

function escapeHtml(words: string): string {
  return words.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);
}

function sendPlainPage(response: ServerResponse, status: number, words: string): void {
  response.writeHead(status, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-content-type-options": "nosniff" });
  response.end(`<!doctype html><meta name="viewport" content="width=device-width"><title>Preview</title><p style="font:16px system-ui;margin:2em">${escapeHtml(words)}</p>\n`);
}

type Target = { port: number; project: string } | { status: number; words: string };

export type PreviewServerOptions = {
  servedName: string;
  tokenFile: string;
  previews: Previews;
  hubPorts: readonly number[];
  /** The hub's own lock, so an unlock there opens the preview too; one of its own (never unlocked) when missing. */
  lock?: PhoneLock;
};

export function createPreviewServer({ servedName, tokenFile, previews, hubPorts, lock = phoneLockOf({ servedName, tokenFile }) }: PreviewServerOptions): Server {
  const ownHost = `${servedName}:${PREVIEW_PUBLIC_PORT}`;

  function targetOf(request: IncomingMessage): Target {
    if (request.headers.host?.toLowerCase() !== ownHost) return { status: 403, words: "That address isn't this preview." };
    if (!request.url?.startsWith("/")) return { status: 400, words: "bad address" };
    if (!hasPairedCookie(request.headers.cookie, readToken(tokenFile))) return { status: 401, words: "This phone isn't paired. Pair it on the hub first." };
    if (lock.isOn() && !lock.isUnlocked(request.headers.cookie, "preview")) return { status: 401, words: "The hub is locked. Open the Hub app, unlock it with Face ID, then come back." };
    const choice = previews.choiceOf(cookieOf(request.headers.cookie) ?? "");
    if (choice === undefined) return { status: 404, words: "Tap a house's server link on the phone first." };
    if (choice.port === null) return { status: 502, words: `No dev server running for ${choice.project}.` };
    const refused = previewPortRefusal(choice.port, hubPorts);
    return refused === null ? { port: choice.port, project: choice.project } : { status: 403, words: refused };
  }

  function forwardedHeaders(request: IncomingMessage, port: number): IncomingHttpHeaders {
    const headers: IncomingHttpHeaders = { ...request.headers, host: `localhost:${port}` };
    const cookie = withoutHubCookie(request.headers.cookie);
    if (cookie === undefined) delete headers.cookie;
    else headers.cookie = cookie;
    // Dev servers check that a POST or a hot-reload socket comes from their own address.
    if (headers.origin?.toLowerCase() === `https://${ownHost}`) headers.origin = `http://localhost:${port}`;
    return headers;
  }

  const server = createServer((request, response) => {
    const target = targetOf(request);
    if ("words" in target) return sendPlainPage(response, target.status, target.words);
    const upstream = httpRequest({ host: PREVIEW_TARGET, port: target.port, method: request.method, path: request.url, headers: forwardedHeaders(request, target.port) }, (answer) => {
      response.writeHead(answer.statusCode ?? 502, answer.headers);
      answer.pipe(response);
    });
    upstream.on("error", () => {
      if (!response.headersSent) sendPlainPage(response, 502, `No dev server running for ${target.project}.`);
      else response.destroy();
    });
    request.pipe(upstream);
  });

  server.on("upgrade", (request: IncomingMessage, socket: Socket, head: Buffer) => {
    socket.on("error", () => socket.destroy());
    const target = targetOf(request);
    if ("words" in target) {
      socket.end(`HTTP/1.1 ${target.status} ${STATUS_CODES[target.status]}\r\nconnection: close\r\ncontent-length: 0\r\n\r\n`);
      return;
    }
    const upstream = connect(target.port, PREVIEW_TARGET, () => {
      const lines = Object.entries(forwardedHeaders(request, target.port)).flatMap(([name, value]) =>
        value === undefined ? [] : (Array.isArray(value) ? value : [value]).map((each) => `${name}: ${each}`),
      );
      upstream.write(`${request.method} ${request.url} HTTP/1.1\r\n${lines.join("\r\n")}\r\n\r\n`);
      upstream.write(head);
      upstream.pipe(socket).pipe(upstream);
    });
    upstream.on("error", () => socket.destroy());
    upstream.on("close", () => socket.destroy());
    socket.on("close", () => upstream.destroy());
  });

  return server;
}
