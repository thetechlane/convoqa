/**
 * Sentry-ready hook. Logs structured errors now. When Sentry is approved,
 * send the same payload from here and leave call sites unchanged.
 */
export function captureException(
  error: unknown,
  context?: Record<string, unknown>,
) {
  const err = error instanceof Error ? error : new Error(String(error));
  console.error(
    JSON.stringify({
      level: "error",
      message: err.message,
      name: err.name,
      stack: err.stack,
      ...context,
    }),
  );
}
