// Removes everything a crash report must never carry off the server: request bodies (health data,
// chat text, credentials), cookies, query strings, auth headers and the user identity. What stays
// is the error, its stack trace and the route, which is all that is needed to fix a bug.

const SENSITIVE_HEADERS = new Set(["authorization", "cookie"]);

// Error messages are written by libraries that echo the offending value back: a duplicate-key
// error from Mongo contains the email that collided, a validation error the field's content.
const EMAIL = /[^\s"'<>@]+@[^\s"'<>@]+\.[^\s"'<>@]+/g;
const redact = (text) =>
  typeof text === "string" ? text.replace(EMAIL, "[email]") : text;

/**
 * @param {import('@sentry/node').ErrorEvent} event
 * @returns {import('@sentry/node').ErrorEvent}
 */
export const scrubEvent = (event) => {
  if (event.request) {
    delete event.request.data;
    delete event.request.cookies;
    delete event.request.query_string;

    if (event.request.headers) {
      for (const name of Object.keys(event.request.headers)) {
        if (SENSITIVE_HEADERS.has(name.toLowerCase())) {
          delete event.request.headers[name];
        }
      }
    }
  }

  // Breadcrumbs are the console lines and outgoing HTTP calls that led up to the error. The
  // console one carries the whole error object that reportError just logged, and an outgoing Play
  // call has the purchase token in its URL, so none of them may leave.
  delete event.breadcrumbs;

  event.message = redact(event.message);
  for (const exception of event.exception?.values ?? []) {
    exception.value = redact(exception.value);
  }

  delete event.user;
  return event;
};
