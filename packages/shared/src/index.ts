import { z } from "zod";

export const loginSchema = z.object({
  email: z.string(),
  passcode: z.string(),
});
export interface Health {
  status: "ok" | "degraded";
  sinhalaShaping: boolean;
  tools: Record<string, string | null>;
}

export const fileKinds = ["video", "subtitle", "preview", "output"] as const;
export type FileKind = (typeof fileKinds)[number];

export interface StorageUsage {
  used: number;
  reserved: number;
  available: number;
  budget: number;
  limit: number;
}

export const fileIdSchema = z.uuid();
export const deleteFilesSchema = z.object({
  ids: z.array(fileIdSchema).min(1),
});
export const pinFileSchema = z.object({ pinned: z.boolean() });
export const linkExpirySchema = z.object({
  expiresAt: z.number().int().nonnegative().max(8.64e15).nullable(),
});

export const libraryEvents = [
  "file.created",
  "file.updated",
  "file.deleted",
  "storage.changed",
] as const;
export type LibraryEvent = (typeof libraryEvents)[number];

export interface FileLink {
  url: string | null;
  expiresAt: number | null;
}
export interface LibraryFile {
  id: string;
  kind: FileKind;
  name: string;
  size: number;
  createdAt: number;
  pinned: boolean;
  status: "ready" | "missing";
  deletesAt: number | null;
  link: FileLink | null;
}

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  const magnitude =
    bytes > 0 ? Math.floor(Math.log(bytes) / Math.log(1024)) : 0;
  const unit = Math.min(units.length - 1, Math.max(0, magnitude));
  const amount = bytes / 1024 ** unit;
  return `${new Intl.NumberFormat("en", { maximumFractionDigits: 1 }).format(amount)} ${units[unit]}`;
}
