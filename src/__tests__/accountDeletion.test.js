jest.mock("../services/playBillingService.js", () =>
  require("@test/mocks/playBillingService.js").create(),
);
jest.mock("@sentry/node", () => require("@test/mocks/sentryNode.js").create());

import ChatHistory from "../models/ChatHistory.js";
import ChatMessage from "../models/ChatMessage.js";
import ChatSession from "../models/ChatSession.js";
import User from "../models/User.js";
import WorkoutPlan from "../models/WorkoutPlan.js";
import WorkoutRun from "../models/WorkoutRun.js";
import WorkoutStrength from "../models/WorkoutStrength.js";
import {
  cancelSubscription,
  isBillingEnabled,
} from "../services/playBillingService.js";
import {
  makeDeleteAccountRequest,
  makeGetProfileRequest,
} from "@test/helpers/api.js";
import { registerTestUser } from "@test/helpers/auth.js";
import { silenceConsole } from "@test/helpers/console.js";
import { useTestDatabase } from "@test/helpers/db.js";
import { captureException } from "@test/mocks/sentryNode.js";
import { resetPlayBillingMocks } from "@test/mocks/playBillingService.js";

useTestDatabase();
silenceConsole();

beforeEach(() => {
  resetPlayBillingMocks();
});

const PURCHASE_TOKEN = "play-purchase-token-xyz";

/** One document per collection that holds a user's data. */
const seedUserData = async (userId) => {
  const session = await ChatSession.create({ userId });
  await ChatMessage.create({
    sessionId: session._id,
    userId,
    role: "user",
    content: "hello",
  });
  await ChatHistory.create({
    userId,
    messages: [{ role: "user", content: "hi" }],
  });
  await WorkoutStrength.create({
    userId,
    routineType: "Push",
    exercises: [
      {
        exerciseName: "Bench",
        sets: 3,
        reps: 8,
        targetWeight: 60,
        targetRpe: 8,
      },
    ],
  });
  await WorkoutRun.create({
    userId,
    distance: 5,
    duration: 1800,
    targetPace: 360,
  });
  await WorkoutPlan.create({ userId, durationWeeks: 4, goal: "both" });
};

const countsFor = async (userId) => ({
  messages: await ChatMessage.countDocuments({ userId }),
  sessions: await ChatSession.countDocuments({ userId }),
  histories: await ChatHistory.countDocuments({ userId }),
  strength: await WorkoutStrength.countDocuments({ userId }),
  runs: await WorkoutRun.countDocuments({ userId }),
  plans: await WorkoutPlan.countDocuments({ userId }),
});

const subscribe = (userId, overrides = {}) =>
  User.updateOne(
    { _id: userId },
    {
      isPremium: true,
      subscription: {
        purchaseToken: PURCHASE_TOKEN,
        productId: "hybrid_ai_pro_monthly",
        state: "SUBSCRIPTION_STATE_ACTIVE",
        expiryTime: new Date(Date.now() + 86_400_000),
        ...overrides,
      },
    },
  );

describe("DELETE /api/users/me", () => {
  it("empties every collection for that user and removes the account", async () => {
    // Arrange
    const { token, id } = await registerTestUser();
    await seedUserData(id);

    // Act
    const res = await makeDeleteAccountRequest(token);

    // Assert
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ success: true, message: "Account deleted" });
    expect(await countsFor(id)).toEqual({
      messages: 0,
      sessions: 0,
      histories: 0,
      strength: 0,
      runs: 0,
      plans: 0,
    });
    expect(await User.countDocuments({ _id: id })).toBe(0);
  });

  it("leaves another user's data and account untouched", async () => {
    // Arrange
    const leaving = await registerTestUser();
    const staying = await registerTestUser();
    await seedUserData(leaving.id);
    await seedUserData(staying.id);

    // Act
    await makeDeleteAccountRequest(leaving.token);

    // Assert
    expect(await countsFor(staying.id)).toEqual({
      messages: 1,
      sessions: 1,
      histories: 1,
      strength: 1,
      runs: 1,
      plans: 1,
    });
    expect(await User.countDocuments({ _id: staying.id })).toBe(1);
  });

  it("rejects the same token afterwards", async () => {
    // Arrange
    const { token } = await registerTestUser();
    await makeDeleteAccountRequest(token);

    // Act
    const res = await makeGetProfileRequest(token);

    // Assert
    expect(res.status).toBe(401);
  });

  it("requires a token", async () => {
    // Act
    const res = await makeDeleteAccountRequest(null);

    // Assert
    expect(res.status).toBe(401);
  });

  it("cancels the Play subscription with the stored token when billing is on", async () => {
    // Arrange
    isBillingEnabled.mockReturnValue(true);
    const { token, id } = await registerTestUser();
    await subscribe(id);

    // Act
    const res = await makeDeleteAccountRequest(token);

    // Assert
    expect(res.status).toBe(200);
    expect(cancelSubscription).toHaveBeenCalledWith(PURCHASE_TOKEN);
  });

  it("still deletes everything when the Play cancellation fails", async () => {
    // Arrange
    isBillingEnabled.mockReturnValue(true);
    const failure = new Error("Play is down");
    cancelSubscription.mockRejectedValue(failure);
    const { token, id } = await registerTestUser();
    await subscribe(id);
    await seedUserData(id);

    // Act
    const res = await makeDeleteAccountRequest(token);

    // Assert
    expect(res.status).toBe(200);
    expect(await User.countDocuments({ _id: id })).toBe(0);
    expect(await WorkoutPlan.countDocuments({ userId: id })).toBe(0);
    expect(captureException).toHaveBeenCalledWith(failure);
  });

  it("does not call Play when billing is disabled", async () => {
    // Arrange
    const { token, id } = await registerTestUser();
    await subscribe(id);

    // Act
    await makeDeleteAccountRequest(token);

    // Assert
    expect(cancelSubscription).not.toHaveBeenCalled();
  });

  it("does not call Play for a user who never subscribed", async () => {
    // Arrange
    isBillingEnabled.mockReturnValue(true);
    const { token } = await registerTestUser();

    // Act
    await makeDeleteAccountRequest(token);

    // Assert
    expect(cancelSubscription).not.toHaveBeenCalled();
  });

  it("does not call Play for a subscription that already expired", async () => {
    // Arrange
    isBillingEnabled.mockReturnValue(true);
    const { token, id } = await registerTestUser();
    await subscribe(id, { state: "SUBSCRIPTION_STATE_EXPIRED" });

    // Act
    await makeDeleteAccountRequest(token);

    // Assert
    expect(cancelSubscription).not.toHaveBeenCalled();
  });

  it("answers 500, reports it and keeps the account when a deletion fails", async () => {
    // Arrange
    const { token, id } = await registerTestUser();
    const failure = new Error("mongo went away");
    jest.spyOn(WorkoutPlan, "deleteMany").mockRejectedValueOnce(failure);

    // Act
    const res = await makeDeleteAccountRequest(token);

    // Assert
    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      success: false,
      message: "Could not delete the account. Please try again.",
    });
    expect(captureException).toHaveBeenCalledWith(failure);
    // Deleted last, so the same token can retry.
    expect(await User.countDocuments({ _id: id })).toBe(1);
  });
});
