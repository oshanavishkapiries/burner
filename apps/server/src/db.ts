import Database from "better-sqlite3";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";

export function openDatabase(path: string): Database.Database {
  mkdirSync(dirname(path), { recursive: true });
  const db = new Database(path);
  try {
    db.pragma("journal_mode = WAL");
    db.pragma("foreign_keys = ON");
    db.exec(
      "CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY)",
    );
    const directory = new URL("./migrations/", import.meta.url);
    const latest = db.prepare(
      "SELECT max(version) AS version FROM schema_migrations",
    );
    const insert = db.prepare("INSERT INTO schema_migrations VALUES (?)");
    for (const file of readdirSync(directory)
      .filter((name) => /^\d{3}_.*\.sql$/.test(name))
      .sort()) {
      const version = Number(file.slice(0, 3));
      db.transaction(() => {
        if (
          version <= ((latest.get() as { version: number | null }).version ?? 0)
        )
          return;
        db.exec(readFileSync(new URL(file, directory), "utf8"));
        insert.run(version);
      }).immediate();
    }
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
