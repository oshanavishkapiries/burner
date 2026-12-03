import {
  createCipheriv,
  createDecipheriv,
  createHash,
  hkdfSync,
  randomBytes,
  randomUUID,
} from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type Database from "better-sqlite3";
import { hasCode } from "./adapter.js";

function installKey(root: string) {
  const path = join(root, "db", "secret");
  const secret = (() => {
    try {
      return readFileSync(path);
    } catch (error) {
      if (!hasCode(error, "ENOENT")) throw error;
      mkdirSync(dirname(path), { recursive: true });
      const value = randomBytes(32);
      try {
        writeFileSync(path, value, { flag: "wx", mode: 0o600 });
        return value;
      } catch (writeError) {
        if (!hasCode(writeError, "EEXIST")) throw writeError;
        return readFileSync(path);
      }
    }
  })();
  if (secret.length !== 32)
    throw new Error("Invalid download-link installation secret");
  return Buffer.from(
    hkdfSync("sha256", secret, "", "barner download links", 32),
  );
}

const hash = (token: string) =>
  createHash("sha256").update(token).digest("hex");

export class DownloadLinks {
  private readonly key: Buffer;
  constructor(
    private readonly db: Database.Database,
    root: string,
    private readonly now: () => number,
  ) {
    this.key = installKey(root);
  }

  create(fileId: string, expiresAt: number | null = null) {
    const token = randomBytes(32).toString("base64url");
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv);
    const ciphertext = Buffer.concat([
      cipher.update(token, "utf8"),
      cipher.final(),
    ]);
    this.db
      .prepare(
        `INSERT INTO download_links
      (id, file_id, token_hash, token_enc, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        randomUUID(),
        fileId,
        hash(token),
        Buffer.concat([iv, cipher.getAuthTag(), ciphertext]),
        expiresAt,
        this.now(),
      );
  }

  current(fileId: string) {
    const row = this.db
      .prepare(
        `SELECT token_enc, expires_at FROM download_links
      WHERE file_id = ? AND revoked_at IS NULL`,
      )
      .get(fileId) as
      { token_enc: Buffer; expires_at: number | null } | undefined;
    if (!row) return null;
    const encrypted = row.token_enc;
    const decipher = createDecipheriv(
      "aes-256-gcm",
      this.key,
      encrypted.subarray(0, 12),
    );
    decipher.setAuthTag(encrypted.subarray(12, 28));
    const token = Buffer.concat([
      decipher.update(encrypted.subarray(28)),
      decipher.final(),
    ]).toString("utf8");
    return { token, expiresAt: row.expires_at };
  }

  lookup(token: string) {
    const row = this.db
      .prepare(
        `SELECT file_id FROM download_links WHERE token_hash = ?
      AND revoked_at IS NULL AND (expires_at IS NULL OR expires_at > ?)`,
      )
      .get(hash(token), this.now()) as { file_id: string } | undefined;
    return row?.file_id;
  }

  expire(fileId: string, expiresAt: number | null) {
    return (
      this.db
        .prepare(
          "UPDATE download_links SET expires_at = ? WHERE file_id = ? AND revoked_at IS NULL",
        )
        .run(expiresAt, fileId).changes > 0
    );
  }

  revoke(fileId: string) {
    this.db
      .prepare(
        "UPDATE download_links SET revoked_at = ? WHERE file_id = ? AND revoked_at IS NULL",
      )
      .run(this.now(), fileId);
  }

  regenerate(fileId: string) {
    this.db
      .transaction(() => {
        const current = this.current(fileId);
        this.revoke(fileId);
        this.create(fileId, current?.expiresAt ?? null);
      })
      .immediate();
  }
}
