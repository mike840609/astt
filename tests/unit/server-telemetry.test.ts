import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const request = { path: "/", method: "GET", headers: {} };
const context = { routerKind: "App Router", routePath: "/", routeType: "render" };
const sdk = {
  init: vi.fn(),
  captureRequestError: vi.fn(),
  addBreadcrumb: vi.fn(),
  captureException: vi.fn(),
  captureMessage: vi.fn(),
  captureCheckIn: vi.fn(() => "check-in"),
  withStreamedSpan: (fn: unknown) => fn,
};
const load = vi.fn(() => sdk);

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  vi.stubEnv("NEXT_RUNTIME", "nodejs");
  vi.stubEnv("SENTRY_CAPTURE_WARNINGS", "");
  vi.doMock("@sentry/nextjs", load);
  for (const method of ["log", "warn", "error"] as const)
    vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.doUnmock("@sentry/nextjs");
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("server telemetry on cold start", () => {
  it("logs without loading the SDK when telemetry is disabled", async () => {
    vi.stubEnv("SENTRY_DSN", "");
    const { register, onRequestError } = await import("@/instrumentation");
    await register();
    const { log } = await import("@/lib/logger");
    log.error("error");
    const { startSnapshotCronCheckIn } = await import("@/lib/sentry-cron");
    expect(startSnapshotCronCheckIn()).toBeNull();
    await onRequestError(new Error("test"), request, context);
    expect(console.error).toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
    expect(sdk.captureRequestError).not.toHaveBeenCalled();
  });

  it("keeps capture synchronous in other server bundles once registered", async () => {
    vi.stubEnv("SENTRY_DSN", "https://public@example.invalid/1");
    const { register, onRequestError } = await import("@/instrumentation");
    await register();
    expect(sdk.init).toHaveBeenCalledOnce();
    // Routes and instrumentation may be compiled into separate chunks.
    vi.resetModules();
    const { log } = await import("@/lib/logger");
    const error = new Error("test");
    log.warn("test.warning");
    log.error("test.error", { __error: error });
    expect(sdk.addBreadcrumb).toHaveBeenCalledWith(
      expect.objectContaining({ message: "test.warning" }),
    );
    expect(sdk.captureException).toHaveBeenCalledWith(error, expect.any(Object));
    const { startSnapshotCronCheckIn, finishSnapshotCronCheckIn } =
      await import("@/lib/sentry-cron");
    finishSnapshotCronCheckIn(startSnapshotCronCheckIn(), "ok");
    expect(sdk.captureCheckIn).toHaveBeenCalledTimes(2);
    await onRequestError(error, request, context);
    expect(sdk.captureRequestError).toHaveBeenCalledWith(error, request, context);
  });
});
