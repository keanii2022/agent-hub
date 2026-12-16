import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { HUB_SCHEMA_VERSION, openHubDatabase } from "../../lib/store/database";

const temporaryFolders: string[] = [];

afterEach(() => {
  for (const folder of temporaryFolders.splice(0)) rmSync(folder, { recursive: true, force: true });
});

function temporaryDatabasePath(): string {
  const folder = mkdtempSync(join(tmpdir(), "agent-hub-database-"));
  temporaryFolders.push(folder);
  return join(folder, "hub.sqlite");
}

const pragma = (database: DatabaseSync, name: string) => Object.values(database.prepare(`PRAGMA ${name}`).get() as object)[0];

describe("opening the hub's record", () => {
  it("opens in WAL with a writer wait and NORMAL syncing, at the current schema version", () => {
    const database = openHubDatabase(temporaryDatabasePath());
    try {
      expect(pragma(database, "journal_mode")).toBe("wal");
      expect(pragma(database, "busy_timeout")).toBe(5000);
      // 1 is NORMAL.
      expect(pragma(database, "synchronous")).toBe(1);
      expect(pragma(database, "user_version")).toBe(HUB_SCHEMA_VERSION);
    } finally {
      database.close();
    }
  });

  it("brings an older record without a version up to date, keeping its lines", () => {
    const path = temporaryDatabasePath();
    openHubDatabase(path).close();
    const older = new DatabaseSync(path);
    older.exec("PRAGMA user_version = 0");
    older.exec(`INSERT INTO feed_lines (line_json) VALUES ('{"project":"p","id":"1","agent":"a","request":"r","when":"2026-10-05T14:03:12Z"}')`);
    older.close();

    const database = openHubDatabase(path);
    try {
      expect(pragma(database, "user_version")).toBe(HUB_SCHEMA_VERSION);
      expect(database.prepare("SELECT count(*) AS lines FROM feed_lines").get()).toEqual({ lines: 1 });
    } finally {
      database.close();
    }
  });

  it("leaves a record already at the current version alone", () => {
    const path = temporaryDatabasePath();
    openHubDatabase(path).close();
    const marker = new DatabaseSync(path);
    marker.exec("DROP TRIGGER feed_lines_never_changed");
    marker.close();

    const database = openHubDatabase(path);
    try {
      expect(database.prepare("SELECT count(*) AS triggers FROM sqlite_master WHERE name = 'feed_lines_never_changed'").get()).toEqual({ triggers: 0 });
    } finally {
      database.close();
    }
  });
});
