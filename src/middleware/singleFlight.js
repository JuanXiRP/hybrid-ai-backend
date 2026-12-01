// One in-flight generative request per user.
//
// requireChatQuota / requirePlanQuota count PERSISTED rows before the seconds-long Gemini call, so
// N parallel requests from one athlete all read the same spent quota and all pass. This guard
// closes that window: while a user has a chat (or plan) request running, a second one is refused
// with 429 instead of racing the first.
//
// In-memory on purpose, for the same reason rateLimit.js is: this is one Render instance. A
// module-level Set is exact there. If the service is ever scaled horizontally the guard stops
// being global, and the fix is an atomic reservation in the database (insert-before-call,
// rolled back on failure), not a bigger Map.
//
// The slot is released when the HANDLER ends its response, not when the connection goes away.
// `res` "close" also fires when the client hangs up, while the handler and its Gemini call carry
// on; releasing there would let a client abort and re-send until it had many calls in flight.
// So `res.end` is wrapped: every Express response goes through it, including one written after
// the client has left. A TTL covers the other failure, a handler that never responds at all.

// Above the worst case of the plan flow: a 60 s timeout per Gemini attempt plus the backoff
// between attempts.
export const SLOT_TTL_MS = 5 * 60 * 1000;

// key -> time the slot was taken, which also identifies the request that owns it.
const inFlight = new Map();

/**
 * Must be mounted after `protect`, which provides `req.user`.
 *
 * @param {string} name  namespace of the guard; two routes sharing a name share one slot per user
 * @returns {import('express').RequestHandler}
 */
export const singleFlight = (name) => (req, res, next) => {
  const key = `${name}:${req.user._id}`;

  const now = Date.now();
  const heldSince = inFlight.get(key);

  if (heldSince !== undefined && now - heldSince < SLOT_TTL_MS) {
    return res.status(429).json({
      success: false,
      code: "REQUEST_IN_PROGRESS",
      message: "Your previous request is still being processed.",
    });
  }

  inFlight.set(key, now);
  // Idempotent, and only ever frees the slot this request took: after a TTL take-over, a stale
  // handler that finally responds must not release its successor's.
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    if (inFlight.get(key) === now) inFlight.delete(key);
  };

  const end = res.end;
  res.end = function (...args) {
    release();
    return end.apply(this, args);
  };

  return next();
};

export default singleFlight;
