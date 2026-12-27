import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

/**
 * Runs the real build script with stub `prisma` and `next` commands, so no
 * database is touched. The stub fails the first `failures` migrate attempts.
 */
const script = path.join(process.cwd(), "scripts/vercel-build.mjs");
const UNREACHABLE = "Error: P1001: Can't reach database server at `db.example:5432`";

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "vercel-build-"));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function build(failures: number, error: string) {
  const log = path.join(dir, "calls.log");
  const stub = `#!/bin/sh
echo "$(basename "$0") $*" >> "$STUB_LOG"
if [ "$1 $2" = "migrate deploy" ] && [ "$(grep -c "migrate deploy" "$STUB_LOG")" -le "$STUB_FAILURES" ]; then
  echo "$STUB_ERROR" >&2
  exit 1
fi
`;
  for (const name of ["prisma", "next"]) {
    fs.writeFileSync(path.join(dir, name), stub, { mode: 0o755 });
  }

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${dir}${path.delimiter}${process.env.PATH}`,
    PRISMA_MIGRATE_RETRY_DELAY_MS: "1",
    STUB_LOG: log,
    STUB_FAILURES: String(failures),
    STUB_ERROR: error,
  };
  delete env.SKIP_PRISMA_MIGRATE_DEPLOY;

  const { status } = spawnSync(process.execPath, [script], { env, encoding: "utf8" });
  return { status, calls: fs.readFileSync(log, "utf8").trim().split("\n") };
}

const MIGRATE = "prisma migrate deploy";
const BUILD = ["prisma generate", "next build"];

describe.skipIf(process.platform === "win32")("Vercel build migration retry", () => {
  it("retries while the database is unreachable, then builds", () => {
    expect(build(2, UNREACHABLE)).toEqual({
      status: 0,
      calls: [MIGRATE, MIGRATE, MIGRATE, ...BUILD],
    });
  });

  it("fails without building when the database stays unreachable", () => {
    expect(build(99, UNREACHABLE)).toEqual({ status: 1, calls: Array(4).fill(MIGRATE) });
  });

  it("does not retry other migration errors", () => {
    expect(build(99, "Error: P3018")).toEqual({ status: 1, calls: [MIGRATE] });
  });
});
