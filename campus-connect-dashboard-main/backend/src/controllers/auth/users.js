import { Router } from "express";
import { registerUserByAdmin, getAllUsers, getMe, deleteUserByAdmin } from "./users.controller.js";
import { auth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/requireRole.js";
import { validateBody } from "../../middleware/validateRequest.js";
import { asyncHandler } from "../../utils/asyncHandler.js";
import { registerUserBodySchema } from "../../validation/authSchemas.js";

const router = Router();

router.get("/me", auth, asyncHandler(getMe));

router.post(
  "/register",
  auth,
  requireRole("SUPER_ADMIN"),
  validateBody(registerUserBodySchema),
  asyncHandler(registerUserByAdmin)
);

router.get("/", auth, requireRole("SUPER_ADMIN"), asyncHandler(getAllUsers));
router.delete("/:id", auth, requireRole("SUPER_ADMIN"), asyncHandler(deleteUserByAdmin));
export default router;
