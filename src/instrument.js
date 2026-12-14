// Loaded with `node --import ./src/instrument.js`, before anything else: under ESM, Sentry can
// only instrument Express if it is initialised before express is imported.
//
// dotenv is loaded here too, because this file runs before app.js, which is where the rest of the
// process loads it. On the host the variables already exist and this is a no-op.
import "dotenv/config";
import * as Sentry from "@sentry/node";
import { scrubEvent } from "./utils/sentryScrub.js";

// An empty or missing DSN leaves Sentry off, which is what local development and the test suite
// want.
if (process.env.SENTRY_DSN) {
  Sentry.init({
    dsn: process.env.SENTRY_DSN,
    environment: process.env.NODE_ENV,
    sendDefaultPii: false,
    tracesSampleRate: 0,
    beforeSend: scrubEvent,
  });
}
