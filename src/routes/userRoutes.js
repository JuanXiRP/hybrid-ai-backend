import express from "express";
import {
  updateUserProfile,
  getUserProfile,
  deleteAccount,
} from "../controllers/userController.js";
import { protect } from "../middleware/authMiddleware.js";
import { accountLimiter } from "../middleware/rateLimit.js";

const router = express.Router();

// Private route to update onboarding profile data
router.patch("/profile", protect, updateUserProfile);

// Private route to fetch profile metadata for the Settings screen
router.get("/profile", protect, getUserProfile);

// Private route to erase the account and everything stored under it
router.delete("/me", accountLimiter, protect, deleteAccount);

export default router;
