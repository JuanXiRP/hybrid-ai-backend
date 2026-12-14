import * as Sentry from "@sentry/node";

/**
 * Logs an unexpected server error and forwards it to Sentry.
 *
 * Controllers catch their own errors and answer 500 inline, so those never reach Express's error
 * handler; without this they would be invisible to Sentry. When Sentry was not initialised
 * (no DSN) captureException does nothing. Use it for 500s only, never for a 4xx.
 *
 * @param {string} label
 * @param {unknown} error
 */
export const reportError = (label, error) => {
  console.error(label, error);
  Sentry.captureException(error);
};
