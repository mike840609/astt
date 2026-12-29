import { getServerSentry, initServerSentry } from "@/lib/server-sentry";

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { log } = await import("@/lib/logger");
    const sentryStarted = performance.now();
    await initServerSentry("nodejs");

    // Include SDK loading as well as initialization in cold-boot timings.
    log.info("instrumentation.register", {
      env: process.env.NODE_ENV,
      fn: process.env.AWS_LAMBDA_FUNCTION_NAME,
      sentryInitMs: Math.round(performance.now() - sentryStarted),
    });
  }

  if (process.env.NEXT_RUNTIME === "edge") {
    await initServerSentry("edge");
  }
}

export const onRequestError: typeof import("@sentry/nextjs").captureRequestError = (...args) =>
  getServerSentry()?.captureRequestError(...args);
