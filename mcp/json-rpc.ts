import type { HubTools, Tool } from "./tools";

// The few MCP messages a tools-only server needs, written by hand: one JSON
// message per line on stdin, one answer per line on stdout.

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];
const SERVER_INFO = { name: "agent-hub", version: "0.1.0" };

const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;

type Id = string | number | null;

export type RpcReply =
  | { jsonrpc: "2.0"; id: Id; result: unknown }
  | { jsonrpc: "2.0"; id: Id; error: { code: number; message: string } };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function failure(id: Id, code: number, message: string): RpcReply {
  return { jsonrpc: "2.0", id, error: { code, message } };
}

function callTool(tools: readonly Tool[], hub: HubTools, id: Id, params: Record<string, unknown>): RpcReply {
  const tool = tools.find((known) => known.name === params.name);
  if (tool === undefined) return failure(id, INVALID_PARAMS, `There is no tool called ${JSON.stringify(params.name)}.`);
  const input = params.arguments ?? {};
  if (!isRecord(input)) return failure(id, INVALID_PARAMS, "A tool's arguments have to be a group of named parts.");

  let text: string;
  let refused: boolean;
  try {
    ({ text, refused } = tool.call(hub, input));
  } catch {
    ({ text, refused } = { text: "The hub's record couldn't be read right now.", refused: true });
  }
  return { jsonrpc: "2.0", id, result: { content: [{ type: "text", text }], isError: refused } };
}

/** The answer to one line from the client, or null when it needs none (a notification). */
export function answerLine(text: string, tools: readonly Tool[], hub: HubTools): RpcReply | null {
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return failure(null, PARSE_ERROR, "That message isn't JSON.");
  }
  if (!isRecord(message) || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return failure(null, INVALID_REQUEST, "That message isn't a JSON-RPC request.");
  }
  if (!("id" in message)) return null;

  const id = message.id as Id;
  const params = isRecord(message.params) ? message.params : {};
  switch (message.method) {
    case "initialize": {
      const asked = params.protocolVersion;
      const protocolVersion =
        typeof asked === "string" && SUPPORTED_PROTOCOL_VERSIONS.includes(asked) ? asked : SUPPORTED_PROTOCOL_VERSIONS[0];
      return { jsonrpc: "2.0", id, result: { protocolVersion, capabilities: { tools: {} }, serverInfo: SERVER_INFO } };
    }
    case "ping":
      return { jsonrpc: "2.0", id, result: {} };
    case "tools/list":
      return {
        jsonrpc: "2.0",
        id,
        result: { tools: tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema })) },
      };
    case "tools/call":
      return callTool(tools, hub, id, params);
    default:
      return failure(id, METHOD_NOT_FOUND, `This server doesn't know ${JSON.stringify(message.method)}.`);
  }
}
