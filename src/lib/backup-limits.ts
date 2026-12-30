// Vercel Functions accept at most 4.5 MB request and response bodies.
// Leave transport headroom and bound the memory used to parse backups.
export const MAX_COMPRESSED_BACKUP_BYTES = 4 * 1024 * 1024;
export const MAX_UNCOMPRESSED_BACKUP_BYTES = 16 * 1024 * 1024;
