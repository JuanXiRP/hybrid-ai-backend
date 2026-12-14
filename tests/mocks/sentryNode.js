// Canonical mock for @sentry/node: the surface the code uses. Suites that assert on error
// reporting install it with
//
//   jest.mock('@sentry/node', () => require('@test/mocks/sentryNode.js').create());

export const captureException = jest.fn();
export const setupExpressErrorHandler = jest.fn();
export const init = jest.fn();

export const create = () => ({
  captureException,
  setupExpressErrorHandler,
  init,
});
