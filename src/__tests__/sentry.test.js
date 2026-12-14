// The scrubber is the privacy boundary of crash reporting: health data, chat text and tokens must
// never leave the server, so it is asserted on directly rather than through a live Sentry.
jest.mock("@sentry/node", () => require("@test/mocks/sentryNode.js").create());

import { captureException } from "@test/mocks/sentryNode.js";
import { reportError } from "../utils/reportError.js";
import { scrubEvent } from "../utils/sentryScrub.js";
import { silenceConsole } from "@test/helpers/console.js";

silenceConsole();

const requestEvent = () => ({
  exception: { values: [{ stacktrace: { frames: [{ function: "boom" }] } }] },
  user: { id: "u1", email: "someone@example.test", ip_address: "1.2.3.4" },
  request: {
    url: "https://host.test/api/ai/chat",
    method: "POST",
    data: { message: "my knee hurts" },
    cookies: { session: "abc" },
    query_string: "token=secret",
    headers: {
      Authorization: "Bearer secret",
      COOKIE: "session=abc",
      "content-type": "application/json",
    },
  },
});

describe("scrubEvent", () => {
  it("removes the body, cookies, query string and user", () => {
    // Arrange
    const event = requestEvent();

    // Act
    const scrubbed = scrubEvent(event);

    // Assert
    expect(scrubbed.request).not.toHaveProperty("data");
    expect(scrubbed.request).not.toHaveProperty("cookies");
    expect(scrubbed.request).not.toHaveProperty("query_string");
    expect(scrubbed).not.toHaveProperty("user");
  });

  it("removes the authorization and cookie headers whatever their casing", () => {
    // Arrange
    const event = requestEvent();

    // Act
    const { headers } = scrubEvent(event).request;

    // Assert
    expect(headers).toEqual({ "content-type": "application/json" });
  });

  it("drops the breadcrumbs, which carry logged errors and outgoing URLs", () => {
    // Arrange
    const event = {
      ...requestEvent(),
      breadcrumbs: [
        {
          category: "console",
          message: "[Register Error]: someone@example.test",
        },
        {
          category: "http",
          data: { url: "https://play.test/tokens/SECRET:cancel" },
        },
      ],
    };

    // Act
    const scrubbed = scrubEvent(event);

    // Assert
    expect(scrubbed).not.toHaveProperty("breadcrumbs");
  });

  it("redacts email addresses that a library echoed into an error message", () => {
    // Arrange
    const event = {
      message: 'duplicate key: { email: "someone@example.test" }',
      exception: {
        values: [{ value: 'E11000 dup key { email: "someone@example.test" }' }],
      },
    };

    // Act
    const scrubbed = scrubEvent(event);

    // Assert
    expect(scrubbed.message).toBe('duplicate key: { email: "[email]" }');
    expect(scrubbed.exception.values[0].value).toBe(
      'E11000 dup key { email: "[email]" }',
    );
  });

  it("keeps the stack trace and the route", () => {
    // Arrange
    const event = requestEvent();

    // Act
    const scrubbed = scrubEvent(event);

    // Assert
    expect(scrubbed.exception.values[0].stacktrace.frames[0].function).toBe(
      "boom",
    );
    expect(scrubbed.request.url).toBe("https://host.test/api/ai/chat");
  });

  it("copes with an event that has no request", () => {
    // Arrange
    const event = { message: "plain" };

    // Act + Assert
    expect(scrubEvent(event)).toEqual({ message: "plain" });
  });

  it("copes with a request that has no headers", () => {
    // Arrange
    const event = { request: { data: "x" } };

    // Act + Assert
    expect(scrubEvent(event)).toEqual({ request: {} });
  });
});

describe("reportError", () => {
  it("logs the error and sends it to Sentry", () => {
    // Arrange
    const error = new Error("database exploded");

    // Act
    reportError("[Test]:", error);

    // Assert
    expect(captureException).toHaveBeenCalledWith(error);
    expect(console.error).toHaveBeenCalledWith("[Test]:", error);
  });
});
