import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { DECISIONS_SCHEMA, FEED_LINES_SCHEMA } from "./schema";

export const HUB_DATABASE_PATH = "data/hub.sqlite";
export const IN_MEMORY_DATABASE = ":memory:";

const WAIT_FOR_ANOTHER_WRITER_MS = 5000;
/** Raise this whenever the schema changes; older records are brought up to it on open. */
export const HUB_SCHEMA_VERSION = 1;

export class HubStoreError extends Error {
  constructor(message: string, cause: unknown) {
    super(message, { cause });
    this.name = "HubStoreError";
  }
}

export function openHubDatabase(databasePath: string): DatabaseSync {
  let database: DatabaseSync | undefined;
  try {
    if (databasePath !== IN_MEMORY_DATABASE) {
      mkdirSync(dirname(databasePath), { recursive: true });
    }
    database = new DatabaseSync(databasePath);
    // The wait comes first so the switch to WAL below also waits for a writer
    // that already holds the file, instead of failing with "database is locked".
    database.exec(`PRAGMA busy_timeout = ${WAIT_FOR_ANOTHER_WRITER_MS}`);
    // WAL lets readers and one writer work at once across processes; NORMAL is
    // the usual pairing with WAL (a power cut can lose the last commit, never corrupt).
    database.exec("PRAGMA journal_mode = WAL");
    database.exec("PRAGMA synchronous = NORMAL");
    bringSchemaUpToDate(database, databasePath);
    return database;
  } catch (cause) {
    if (database?.isOpen) database.close();
    if (cause instanceof HubStoreError) throw cause;
    throw new HubStoreError(
      `The hub couldn't open its record at ${databasePath}.`,
      cause,
    );
  }
}

function schemaVersionOf(database: DatabaseSync): number {
  return Number((database.prepare("PRAGMA user_version").get() as { user_version: number }).user_version);
}

function bringSchemaUpToDate(database: DatabaseSync, databasePath: string): void {
  const version = schemaVersionOf(database);
  // An older hub copy (e.g. the pinned .live one) would write rows a newer schema doesn't expect.
  if (version > HUB_SCHEMA_VERSION) throw new HubStoreError(`The hub record at ${databasePath} was made by a newer hub (schema ${version}; this one knows up to ${HUB_SCHEMA_VERSION}). Update this hub copy before opening it.`, null);
  if (version === HUB_SCHEMA_VERSION) return;
  inOneTransaction(database, () => {
    // Asked again under the write lock: another process may have migrated while this one waited.
    if (schemaVersionOf(database) >= HUB_SCHEMA_VERSION) return;
    database.exec(FEED_LINES_SCHEMA);
    database.exec(DECISIONS_SCHEMA);
    database.exec(`PRAGMA user_version = ${HUB_SCHEMA_VERSION}`);
  });
}

/** Everything `work` writes is kept together, or none of it is. */
export function inOneTransaction<Result>(database: DatabaseSync, work: () => Result): Result {
  database.exec("BEGIN IMMEDIATE");
  try {
    const result = work();
    database.exec("COMMIT");
    return result;
  } catch (error) {
    if (database.isTransaction) database.exec("ROLLBACK");
    throw error;
  }
}
