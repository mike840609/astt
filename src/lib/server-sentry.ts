import "server-only";

type ServerSentry = Pick<
  typeof import("@sentry/nextjs"),
  "addBreadcrumb" | "captureException" | "captureMessage" | "captureRequestError" | "captureCheckIn"
>;

// Next can bundle instrumentation, route handlers and server components
// separately. Share only the configured SDK within this runtime, never request data.
const runtime = globalThis as typeof globalThis & { asttSentry?: ServerSentry };

export function getServerSentry() {
  return process.env.SENTRY_DSN ? runtime.asttSentry : undefined;
}

export async function initServerSentry(target: "nodejs" | "edge") {
  const dsn = process.env.SENTRY_DSN;
  if (!dsn) return;

  // The privacy hooks also import the SDK. Keep both behind the DSN check.
  const [Sentry, config] = await Promise.all([
    import("@sentry/nextjs"),
    import("@/lib/sentry-config"),
  ]);
  Sentry.init({
    dsn,
    tracesSampleRate: Number(process.env.SENTRY_TRACES_SAMPLE_RATE ?? 0),
    environment: config.getSentryEnvironment(),
    release: config.getSentryRelease(),
    dist: config.getSentryDist(),
    initialScope: { tags: config.getSentryTags(target) },
    beforeSend: config.beforeSend,
    beforeSendTransaction: config.beforeSendTransaction,
    beforeSendSpan: config.beforeSendSpan,
    traceLifecycle: "stream",
    enabled: true,
  });
  runtime.asttSentry = Sentry;
}
