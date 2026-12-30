import { MAX_COMPRESSED_BACKUP_BYTES, MAX_UNCOMPRESSED_BACKUP_BYTES } from "./backup-limits";

export class BackupTooLargeError extends Error {}
export class UnsupportedBackupCompressionError extends Error {}

export async function readBackupFile(file: Blob): Promise<unknown> {
  if (file.size > MAX_UNCOMPRESSED_BACKUP_BYTES) throw new BackupTooLargeError();

  // Older exports could contain gzip bytes even though the file was named .json.
  const header = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  const isGzip = header[0] === 0x1f && header[1] === 0x8b;
  if (!isGzip) return JSON.parse(await file.text());

  if (file.size > MAX_COMPRESSED_BACKUP_BYTES) throw new BackupTooLargeError();
  if (typeof DecompressionStream === "undefined") throw new UnsupportedBackupCompressionError();

  const reader = file.stream().pipeThrough(new DecompressionStream("gzip")).getReader();
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > MAX_UNCOMPRESSED_BACKUP_BYTES) throw new BackupTooLargeError();
      text += decoder.decode(value, { stream: true });
    }
    text += decoder.decode();
    return JSON.parse(text);
  } finally {
    // Stop reading immediately on oversized or malformed data; never buffer the whole archive.
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
