import { gzipSync } from "node:zlib";
import { describe, expect, it, vi } from "vitest";
import {
  readBackupFile,
  BackupTooLargeError,
  UnsupportedBackupCompressionError,
} from "@/lib/backup-import";

const backup = {
  version: "1.5",
  accounts: [{ name: "台灣證券 🚀", holdings: [] }],
  calendarEntries: [{ title: "Legacy" }],
};
const json = JSON.stringify(backup);
const compressed = gzipSync(json);

describe("readBackupFile", () => {
  it("reads ordinary JSON", async () => {
    await expect(readBackupFile(new File([json], "backup.json"))).resolves.toEqual(backup);
  });

  it.each([
    ["legacy.json", "application/json"],
    ["backup.json.gz", "application/gzip"],
    ["legacy.json", ""],
  ])("detects gzip by bytes, not filename or MIME (%s, %s)", async (name, type) => {
    await expect(readBackupFile(new File([compressed], name, { type }))).resolves.toEqual(backup);
  });

  it("rejects malformed gzip and non-JSON content", async () => {
    await expect(readBackupFile(new Blob([compressed.subarray(0, -4)]))).rejects.toThrow();
    await expect(readBackupFile(new Blob([gzipSync("not JSON")]))).rejects.toThrow();
    await expect(readBackupFile(new Blob(["not JSON"]))).rejects.toThrow();
  });

  it("reports unsupported decompression while keeping ordinary JSON available", async () => {
    vi.stubGlobal("DecompressionStream", undefined);
    try {
      await expect(readBackupFile(new Blob([compressed]))).rejects.toBeInstanceOf(
        UnsupportedBackupCompressionError,
      );
      await expect(readBackupFile(new Blob([json]))).resolves.toEqual(backup);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("rejects invalid UTF-8 in a compressed backup instead of replacing characters", async () => {
    const invalid = Buffer.concat([
      Buffer.from('{"accounts":[{"name":"'),
      Buffer.from([0xff]),
      Buffer.from('"}]}'),
    ]);
    await expect(readBackupFile(new Blob([gzipSync(invalid)]))).rejects.toThrow();
  });

  it("rejects compressed input larger than 4 MiB", async () => {
    const bytes = new Uint8Array(4 * 1024 * 1024 + 1);
    bytes.set([0x1f, 0x8b]);
    await expect(readBackupFile(new Blob([bytes]))).rejects.toBeInstanceOf(BackupTooLargeError);
  });

  it("rejects decompressed or plain input larger than 16 MiB", async () => {
    const bytes = JSON.stringify({ accounts: [], padding: "x".repeat(16 * 1024 * 1024) });
    await expect(readBackupFile(new Blob([bytes]))).rejects.toBeInstanceOf(BackupTooLargeError);
    await expect(readBackupFile(new Blob([gzipSync(bytes)]))).rejects.toBeInstanceOf(
      BackupTooLargeError,
    );
  });
});
