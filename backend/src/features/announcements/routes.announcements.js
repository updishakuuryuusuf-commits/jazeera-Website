import express from "express";
import rateLimit from "express-rate-limit";
import { prisma } from "../../db/prisma.js";
import { auth } from "../../middleware/auth.js";
import { requireRole } from "../../middleware/requireRole.js";
import { z } from "zod";
import multer from "multer";
import path from "path";
import fs from "fs";
import {
  buildVisibleAnnouncementsWhere,
  buildVisibleAnnouncementsWhereLegacy,
  getUnreadCount,
  isPrismaAnnouncementSchemaDriftError,
} from "./services/announcementVisibility.service.js";
import { parsePaginationQuery, paginatedPayload, parseCursorPagination } from "../../utils/pagination.js";
import { apiErrorBody } from "../../utils/apiEnvelope.js";
import { loadUserAnnouncementScope } from "../../utils/userAnnouncementScope.js";
import {
  toAnnouncementDto,
  buildAnnouncementCursorWhere,
  encodeAnnouncementCursor,
  announcementDtoPrismaInclude,
  announcementDtoPrismaIncludeLegacy,
  ANNOUNCEMENT_LIKE_EMOJI,
} from "./dto/announcementDto.js";
import {
  createAnnouncement,
  updateAnnouncement,
  togglePin,
  markAsRead,
  markAsReadBulk,
  getReadAnnouncementIdSet,
  normalizeTargetRoles,
  sortAnnouncementsForList,
  visibilityUserFromLoaded,
} from "./services/announcementService.js";
import { announcementLog } from "./announcementLogger.js";

const router = express.Router();

/**
 * @param {Array<Record<string, unknown> & { id: number }>} rows
 * @param {number} userId
 */
async function withLikedByCurrentUser(rows, userId) {
  const list = rows ?? [];
  const ids = list.map((a) => Number(a.id)).filter((n) => Number.isFinite(n));
  if (!ids.length) return list.map((a) => ({ ...a, _likedByCurrentUser: false }));
  const likedRows = await prisma.announcementReaction.findMany({
    where: { announcementId: { in: ids }, userId, emoji: ANNOUNCEMENT_LIKE_EMOJI },
    select: { announcementId: true },
  });
  const likedSet = new Set(likedRows.map((r) => r.announcementId));
  return list.map((a) => ({ ...a, _likedByCurrentUser: likedSet.has(Number(a.id)) }));
}

const announcementsCreateLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: Number(process.env.ANNOUNCEMENTS_CREATE_RATE_LIMIT_PER_MIN ?? 40),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: "Too many requests", code: "ANNOUNCEMENTS_RATE_LIMIT" },
});

const IDEMPOTENCY_STORE = new Map();

/** @type {import("express").RequestHandler} */
function idempotencyAnnouncementsPost(req, res, next) {
  const key = req.get("Idempotency-Key");
  if (!key || key.length > 128) return next();
  const prev = IDEMPOTENCY_STORE.get(key);
  if (prev && Date.now() - prev.at < 24 * 60 * 60 * 1000) {
    res.set("Idempotency-Replayed", "true");
    return res.status(prev.status).json(prev.body);
  }
  const origJson = res.json.bind(res);
  res.json = (body) => {
    IDEMPOTENCY_STORE.set(key, { status: res.statusCode, body, at: Date.now() });
    return origJson(body);
  };
  next();
}
const UPLOAD_DIR = "./uploads/announcements";
const MAX_IMAGE_SIZE = 5 * 1024 * 1024;

const storage = multer.diskStorage({
  destination: (_, __, cb) => {
    if (!fs.existsSync(UPLOAD_DIR)) fs.mkdirSync(UPLOAD_DIR, { recursive: true });
    cb(null, UPLOAD_DIR);
  },
  filename: (_, file, cb) => {
    const safeName = `${Date.now()}-${Math.round(Math.random() * 1e9)}${path.extname(file.originalname)}`;
    cb(null, safeName);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: MAX_IMAGE_SIZE, files: 10 },
  fileFilter: (_, file, cb) => {
    if (!file.mimetype.startsWith("image/")) {
      return cb(new Error("Only image files are allowed"));
    }
    cb(null, true);
  },
});

const targetRowSchema = z.object({
  scopeType: z.enum(["FACULTY", "DEPARTMENT", "BATCH", "SECTION"]),
  scopeId: z.coerce.number().int().positive(),
});

const createAnnouncementSchema = z
  .object({
    title: z.string().trim().min(1, "title is required"),
    content: z.string().trim().min(1, "content is required"),
    priority: z.enum(["normal", "important", "urgent"]).default("normal"),
    targetType: z.enum(["ALL", "FACULTY", "DEPARTMENT", "BATCH", "SECTION"]),
    facultyId: z.coerce.number().int().positive().optional(),
    departmentId: z.coerce.number().int().positive().optional(),
    batchId: z.coerce.number().int().positive().optional(),
    sectionId: z.coerce.number().int().positive().optional(),
    imageUrls: z.array(z.string().trim().min(1)).max(20).default([]),
    targetRoles: z.array(z.string().trim().min(1)).max(50).optional().default([]),
    publishedAt: z.string().optional(),
    expiresAt: z.string().optional(),
    isPinned: z.coerce.boolean().optional(),
    status: z.enum(["DRAFT", "SCHEDULED", "PUBLISHED"]).optional(),
    targets: z.array(targetRowSchema).max(50).optional(),
    bodyMarkdown: z.string().optional(),
    bodyHtml: z.string().optional(),
    acknowledgementRequired: z.coerce.boolean().optional(),
    commentsEnabled: z.coerce.boolean().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.targetType === "FACULTY" && !data.facultyId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["facultyId"],
        message: "facultyId is required for FACULTY targetType",
      });
    }
    if (data.targetType === "DEPARTMENT" && !data.departmentId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["departmentId"],
        message: "departmentId is required for DEPARTMENT targetType",
      });
    }
    if (data.targetType === "BATCH" && !data.batchId) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["batchId"], message: "batchId is required for BATCH targetType" });
    }
    if (data.targetType === "SECTION" && !data.sectionId) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sectionId"],
        message: "sectionId is required for SECTION targetType",
      });
    }
    if (data.targetType !== "FACULTY" && data.facultyId != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["facultyId"],
        message: "facultyId is only allowed for FACULTY targetType",
      });
    }
    if (data.targetType !== "DEPARTMENT" && data.departmentId != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["departmentId"],
        message: "departmentId is only allowed for DEPARTMENT targetType",
      });
    }
    if (data.targetType !== "BATCH" && data.batchId != null) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, path: ["batchId"], message: "batchId is only allowed for BATCH targetType" });
    }
    if (data.targetType !== "SECTION" && data.sectionId != null) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sectionId"],
        message: "sectionId is only allowed for SECTION targetType",
      });
    }
  });

const updateAnnouncementSchema = z
  .object({
    title: z.string().trim().min(1).optional(),
    content: z.string().trim().min(1).optional(),
    priority: z.enum(["normal", "important", "urgent"]).optional(),
    targetType: z.enum(["ALL", "FACULTY", "DEPARTMENT", "BATCH", "SECTION"]).optional(),
    facultyId: z.coerce.number().int().positive().optional(),
    departmentId: z.coerce.number().int().positive().optional(),
    batchId: z.coerce.number().int().positive().optional(),
    sectionId: z.coerce.number().int().positive().optional(),
    targetRoles: z.array(z.string().trim().min(1)).min(1, "At least one target role is required").optional(),
    publishedAt: z.string().optional(),
    expiresAt: z.string().optional(),
    isPinned: z.coerce.boolean().optional(),
    status: z.enum(["DRAFT", "SCHEDULED", "PUBLISHED", "EXPIRED", "ARCHIVED"]).optional(),
    targets: z.array(targetRowSchema).max(50).optional(),
    bodyMarkdown: z.string().optional(),
    bodyHtml: z.string().optional(),
    acknowledgementRequired: z.coerce.boolean().optional(),
    commentsEnabled: z.coerce.boolean().optional(),
  })
  .strict();

const readBulkSchema = z.object({
  ids: z.array(z.coerce.number().int().positive()).min(1).max(200),
});

router.get("/", auth, async (req, res) => {
  try {
    const currentUserId = Number(req.user?.sub);
    if (!Number.isFinite(currentUserId)) {
      return res.status(401).json({ message: "Invalid user context" });
    }
    const loaded = await loadUserAnnouncementScope(prisma, currentUserId);
    if (!loaded) return res.status(404).json({ message: "User not found" });
    const visibilityUser = visibilityUserFromLoaded(loaded);
    const primaryFacultyId = visibilityUser.facultyIds?.[0] ?? null;

    announcementLog("info", "announcement.list_context", {
      userId: currentUserId,
      role: visibilityUser?.role ?? null,
      facultyId: primaryFacultyId,
    });

    if (visibilityUser.role === "DEAN" && !primaryFacultyId) {
      return res.status(400).json({ message: "Dean profile is missing faculty scope" });
    }

    const orderBy = [{ isPinned: "desc" }, { createdAt: "desc" }, { id: "desc" }];

    const useCursor = typeof req.query.cursor === "string" && req.query.cursor.trim().length > 0;
    const { cursor, limit } = parseCursorPagination(req.query, {
      defaultPageSize: 20,
      maxPageSize: 100,
    });
    const { page, pageSize, skip } = parsePaginationQuery(req.query, {
      defaultPageSize: 20,
      maxPageSize: 100,
    });

    let announcements;
    let nextCursor = null;
    let total;

    const loadPage = async (whereBuilder, include) => {
      const baseWhere = whereBuilder(visibilityUser);
      if (useCursor) {
        const where = {
          AND: [baseWhere, buildAnnouncementCursorWhere(cursor)],
        };
        const take = limit + 1;
        return prisma.announcement.findMany({
          where,
          orderBy,
          take,
          include,
        });
      }
      total = await prisma.announcement.count({ where: baseWhere });
      return prisma.announcement.findMany({
        where: baseWhere,
        orderBy,
        skip,
        take: pageSize,
        include,
      });
    };

    try {
      announcements = await loadPage(buildVisibleAnnouncementsWhere, announcementDtoPrismaInclude);
    } catch (err) {
      if (!isPrismaAnnouncementSchemaDriftError(err)) throw err;
      announcements = await loadPage(
        buildVisibleAnnouncementsWhereLegacy,
        announcementDtoPrismaIncludeLegacy,
      );
    }

    announcements = await withLikedByCurrentUser(announcements, currentUserId);

    if (useCursor) {
      const hasMore = announcements.length > limit;
      const pageRows = hasMore ? announcements.slice(0, limit) : announcements;
      if (hasMore && pageRows.length) {
        nextCursor = encodeAnnouncementCursor(pageRows[pageRows.length - 1]);
      }
      announcements = pageRows;
      total = null;
    }

    const announcementIds = (announcements ?? [])
      .map((a) => Number(a?.id))
      .filter((id) => Number.isFinite(id));
    const readAnnouncementIdSet = await getReadAnnouncementIdSet(currentUserId, announcementIds);
    const announcementsWithReads = (announcements ?? []).map((a) => ({
      ...a,
      reads: readAnnouncementIdSet.has(Number(a.id)) ? [{ userId: currentUserId }] : [],
    }));

    const sorted = sortAnnouncementsForList(announcementsWithReads, currentUserId);
    const mapped = sorted.map((a) =>
      toAnnouncementDto(
        {
          ...a,
          targetRoles: Array.isArray(a.targetRoles) ? a.targetRoles : [],
        },
        currentUserId,
      ),
    );

    if (useCursor) {
      return res.json(
        paginatedPayload({
          total,
          page: 1,
          pageSize: limit,
          results: mapped,
          nextCursor,
        }),
      );
    }

    return res.json(
      paginatedPayload({
        total,
        page,
        pageSize,
        results: mapped,
      }),
    );
  } catch (e) {
    announcementLog("error", "announcement.list_failed", { message: e?.message ?? String(e) });
    const { page, pageSize } = parsePaginationQuery(req.query, {
      defaultPageSize: 20,
      maxPageSize: 100,
    });
    if (e?.code === "P2032") {
      return res.json(paginatedPayload({ total: 0, page, pageSize, results: [] }));
    }
    return res.status(500).json(apiErrorBody(e?.message || "Failed to fetch announcements", null));
  }
});

router.get("/unread-count", auth, async (req, res) => {
  try {
    const currentUserId = Number(req.user?.sub);
    if (!Number.isFinite(currentUserId)) {
      return res.status(401).json({ message: "Invalid user context" });
    }
    const loaded = await loadUserAnnouncementScope(prisma, currentUserId);
    if (!loaded) return res.status(404).json({ message: "User not found" });
    const visibilityUser = visibilityUserFromLoaded(loaded);
    const unreadCount = await getUnreadCount(prisma, visibilityUser);

    res.json({ unreadCount });
  } catch (e) {
    announcementLog("error", "announcement.unread_count_failed", { message: e?.message ?? String(e) });
    if (e?.code === "P2032") {
      return res.json({ unreadCount: 0 });
    }
    return res.status(500).json(apiErrorBody(e?.message || "Failed to fetch unread count", null));
  }
});

router.get("/me-visibility", auth, async (req, res) => {
  try {
    const currentUserId = Number(req.user.sub);
    const loaded = await loadUserAnnouncementScope(prisma, currentUserId);
    if (!loaded) return res.status(404).json({ message: "User not found" });
    const visibilityUser = visibilityUserFromLoaded(loaded);
    const deanPrimaryFacultyId =
      loaded.role === "DEAN" && loaded.facultyIds?.length ? loaded.facultyIds[0] : null;
    res.json({ visibilityUser, deanPrimaryFacultyId });
  } catch (error) {
    announcementLog("error", "announcement.me_visibility_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to load visibility scope", null));
  }
});

router.post(
  "/",
  auth,
  requireRole("SUPER_ADMIN", "DEAN"),
  announcementsCreateLimiter,
  idempotencyAnnouncementsPost,
  upload.array("images", 10),
  async (req, res) => {
  try {
    const createdById = Number(req.user.sub);
    const hostBase = `${req.protocol}://${req.get("host")}`;
    const uploadedImageUrls = (req.files || []).map((file) => `${hostBase}/uploads/announcements/${file.filename}`);
    const bodyImageUrls = req.body.imageUrls
      ? Array.isArray(req.body.imageUrls)
        ? req.body.imageUrls
        : [req.body.imageUrls]
      : [];
    const bodyTargetRoles = req.body.targetRoles
      ? Array.isArray(req.body.targetRoles)
        ? req.body.targetRoles
        : [req.body.targetRoles]
      : [];
    const parsed = createAnnouncementSchema.parse({
      ...req.body,
      imageUrls: [...bodyImageUrls, ...uploadedImageUrls],
      targetRoles: normalizeTargetRoles(bodyTargetRoles),
      publishedAt: req.body.publishedAt,
      expiresAt: req.body.expiresAt,
      targets: req.body.targets
        ? typeof req.body.targets === "string"
          ? JSON.parse(req.body.targets)
          : req.body.targets
        : undefined,
    });

    const result = await createAnnouncement(req.user, parsed);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }

    const [createdWithLiked] = await withLikedByCurrentUser(
      result.announcement ? [result.announcement] : [],
      createdById,
    );
    res.status(201).json(toAnnouncementDto(createdWithLiked ?? result.announcement, createdById));
  } catch (error) {
    announcementLog("error", "announcement.create_failed", { message: error?.message ?? String(error) });
    if (error instanceof multer.MulterError) {
      return res.status(400).json({ message: error.message });
    }
    if (error instanceof Error && error.message === "Only image files are allowed") {
      return res.status(400).json({ message: error.message });
    }
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: "Validation failed", issues: error.issues });
    }
    res.status(500).json(apiErrorBody("Failed to create announcement", null));
  }
});

router.get("/search", auth, async (req, res) => {
  try {
    const currentUserId = Number(req.user?.sub);
    if (!Number.isFinite(currentUserId)) {
      return res.status(401).json({ message: "Invalid user context" });
    }
    const q = String(req.query.q ?? "").trim();
    if (q.length < 2) {
      return res.json(paginatedPayload({ total: 0, page: 1, pageSize: 20, results: [] }));
    }
    const loaded = await loadUserAnnouncementScope(prisma, currentUserId);
    if (!loaded) return res.status(404).json({ message: "User not found" });
    const visibilityUser = visibilityUserFromLoaded(loaded);
    const baseWhere = buildVisibleAnnouncementsWhere(visibilityUser);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 20));
    const rows = await prisma.$queryRaw`
      SELECT id FROM "Announcement"
      WHERE "searchVector" @@ plainto_tsquery('english', ${q})
      LIMIT 200
    `;
    /** @type {{ id: number }[]} */
    const idRows = Array.isArray(rows) ? rows : [];
    const ids = idRows.map((r) => Number(r.id)).filter((n) => Number.isFinite(n));
    if (!ids.length) {
      return res.json(paginatedPayload({ total: 0, page: 1, pageSize: limit, results: [] }));
    }
    let announcements;
    try {
      announcements = await prisma.announcement.findMany({
        where: { AND: [baseWhere, { id: { in: ids } }] },
        take: limit,
        orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
        include: announcementDtoPrismaInclude,
      });
    } catch (err) {
      if (!isPrismaAnnouncementSchemaDriftError(err)) throw err;
      announcements = await prisma.announcement.findMany({
        where: {
          AND: [buildVisibleAnnouncementsWhereLegacy(visibilityUser), { id: { in: ids } }],
        },
        take: limit,
        orderBy: [{ isPinned: "desc" }, { createdAt: "desc" }],
        include: announcementDtoPrismaIncludeLegacy,
      });
    }
    announcements = await withLikedByCurrentUser(announcements, currentUserId);
    const readSet = await getReadAnnouncementIdSet(
      currentUserId,
      announcements.map((a) => a.id),
    );
    const withReads = announcements.map((a) => ({
      ...a,
      reads: readSet.has(a.id) ? [{ userId: currentUserId }] : [],
    }));
    const mapped = sortAnnouncementsForList(withReads, currentUserId).map((a) =>
      toAnnouncementDto({ ...a, targetRoles: a.targetRoles ?? [] }, currentUserId),
    );
    return res.json(paginatedPayload({ total: mapped.length, page: 1, pageSize: limit, results: mapped }));
  } catch {
    return res.json(paginatedPayload({ total: 0, page: 1, pageSize: 20, results: [] }));
  }
});

router.get("/:id/analytics", auth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid id" });
    const role = String(req.user?.role ?? "").toUpperCase();
    if (!["DEAN", "SUPER_ADMIN", "ADMIN"].includes(role)) {
      return res.status(403).json({ message: "Forbidden" });
    }
    const readCount = await prisma.announcementRead.count({ where: { announcementId: id } });
    res.json({ announcementId: id, uniqueReads: readCount, opens: readCount });
  } catch (e) {
    res.status(500).json(apiErrorBody(e?.message || "Failed", null));
  }
});

router.get("/:id/audit", auth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) return res.status(400).json({ message: "Invalid id" });
    const role = String(req.user?.role ?? "").toUpperCase();
    if (!["DEAN", "SUPER_ADMIN", "ADMIN"].includes(role)) {
      return res.status(403).json({ message: "Forbidden" });
    }
    const rows = await prisma.announcementAudit.findMany({
      where: { announcementId: id },
      orderBy: { createdAt: "desc" },
      take: 100,
      include: { actor: { select: { id: true, full_name: true } } },
    });
    res.json({ results: rows });
  } catch {
    res.json({ results: [] });
  }
});

router.post("/:id/acknowledge", auth, async (req, res) => {
  try {
    const announcementId = Number.parseInt(req.params.id, 10);
    const userId = Number(req.user.sub);
    if (!Number.isFinite(announcementId)) return res.status(400).json({ message: "Invalid id" });
    await prisma.announcementAcknowledgement.upsert({
      where: {
        announcementId_userId: { announcementId, userId },
      },
      create: { announcementId, userId },
      update: { acknowledgedAt: new Date() },
    });
    res.json({ success: true });
  } catch {
    res.status(500).json(apiErrorBody("Failed to acknowledge", null));
  }
});

router.post("/:id/like", auth, async (req, res) => {
  try {
    const announcementId = Number.parseInt(req.params.id, 10);
    const userId = Number(req.user.sub);
    if (!Number.isFinite(announcementId)) return res.status(400).json({ message: "Invalid id" });
    const loaded = await loadUserAnnouncementScope(prisma, userId);
    if (!loaded) return res.status(404).json({ message: "User not found" });
    const visibilityUser = visibilityUserFromLoaded(loaded);
    let visible;
    try {
      visible = await prisma.announcement.findFirst({
        where: { AND: [{ id: announcementId }, buildVisibleAnnouncementsWhere(visibilityUser)] },
        select: { id: true },
      });
    } catch (err) {
      if (!isPrismaAnnouncementSchemaDriftError(err)) throw err;
      visible = await prisma.announcement.findFirst({
        where: { AND: [{ id: announcementId }, buildVisibleAnnouncementsWhereLegacy(visibilityUser)] },
        select: { id: true },
      });
    }
    if (!visible) return res.status(404).json({ message: "Announcement not found" });

    const whereUnique = {
      announcementId_userId_emoji: {
        announcementId,
        userId,
        emoji: ANNOUNCEMENT_LIKE_EMOJI,
      },
    };
    const existing = await prisma.announcementReaction.findUnique({ where: whereUnique });
    let likedByCurrentUser;
    if (existing) {
      await prisma.announcementReaction.delete({ where: whereUnique });
      likedByCurrentUser = false;
    } else {
      await prisma.announcementReaction.create({
        data: { announcementId, userId, emoji: ANNOUNCEMENT_LIKE_EMOJI },
      });
      likedByCurrentUser = true;
    }
    const likes = await prisma.announcementReaction.count({
      where: { announcementId, emoji: ANNOUNCEMENT_LIKE_EMOJI },
    });
    res.json({ likes, likedByCurrentUser });
  } catch (error) {
    announcementLog("error", "announcement.like_toggle_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to toggle like", null));
  }
});

router.post("/read-bulk", auth, async (req, res) => {
  try {
    const userId = Number(req.user.sub);
    const parsed = readBulkSchema.parse(req.body ?? {});
    const result = await markAsReadBulk(userId, parsed.ids);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    res.json({ success: true, marked: result.marked });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: "Validation failed", issues: error.issues });
    }
    announcementLog("error", "announcement.read_bulk_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to mark announcements as read", null));
  }
});

router.delete("/:id", auth, requireRole("SUPER_ADMIN", "DEAN"), async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ message: "Invalid announcement id" });
    }

    try {
      await prisma.announcement.update({
        where: { id },
        data: { isActive: false, status: "ARCHIVED" },
      });
    } catch (err) {
      if (!isPrismaAnnouncementSchemaDriftError(err)) throw err;
      await prisma.announcement.update({
        where: { id },
        data: { isActive: false },
      });
    }
    res.json({ success: true, id });
  } catch (error) {
    announcementLog("error", "announcement.delete_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to delete announcement", null));
  }
});

router.get("/:id", auth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ message: "Invalid announcement id" });
    }

    const currentUserId = Number(req.user.sub);

    const loaded = await loadUserAnnouncementScope(prisma, currentUserId);
    if (!loaded) return res.status(404).json({ message: "User not found" });
    const visibilityUser = visibilityUserFromLoaded(loaded);

    const detailInclude = {
      reads: {
        where: { userId: currentUserId },
        select: { userId: true },
      },
    };
    let announcement;
    try {
      announcement = await prisma.announcement.findFirst({
        where: { AND: [{ id }, buildVisibleAnnouncementsWhere(visibilityUser)] },
        include: {
          ...announcementDtoPrismaInclude,
          ...detailInclude,
        },
      });
    } catch (err) {
      if (!isPrismaAnnouncementSchemaDriftError(err)) throw err;
      announcement = await prisma.announcement.findFirst({
        where: { AND: [{ id }, buildVisibleAnnouncementsWhereLegacy(visibilityUser)] },
        include: {
          ...announcementDtoPrismaIncludeLegacy,
          ...detailInclude,
        },
      });
    }

    if (!announcement) {
      return res.status(404).json({ message: "Announcement not found" });
    }

    const likedRow = await prisma.announcementReaction.findUnique({
      where: {
        announcementId_userId_emoji: {
          announcementId: id,
          userId: currentUserId,
          emoji: ANNOUNCEMENT_LIKE_EMOJI,
        },
      },
    });
    res.json(
      toAnnouncementDto({ ...announcement, _likedByCurrentUser: Boolean(likedRow) }, currentUserId),
    );
  } catch (error) {
    announcementLog("error", "announcement.detail_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to fetch announcement", null));
  }
});

router.patch("/:id", auth, async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ message: "Invalid announcement id" });
    }
    const normalizedTargetRoles = req.body?.targetRoles
      ? normalizeTargetRoles(
          Array.isArray(req.body.targetRoles) ? req.body.targetRoles : [req.body.targetRoles],
        )
      : undefined;
    const parsed = updateAnnouncementSchema.parse({
      ...req.body,
      ...(normalizedTargetRoles ? { targetRoles: normalizedTargetRoles } : {}),
      publishedAt: req.body?.publishedAt,
      expiresAt: req.body?.expiresAt,
    });
    const userId = Number(req.user.sub);
    const result = await updateAnnouncement(id, req.user, parsed);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }
    const [patchedWithLiked] = await withLikedByCurrentUser(
      result.announcement ? [result.announcement] : [],
      userId,
    );
    return res.json(toAnnouncementDto(patchedWithLiked ?? result.announcement, userId));
  } catch (error) {
    announcementLog("error", "announcement.patch_failed", { message: error?.message ?? String(error) });
    if (error instanceof z.ZodError) {
      return res.status(400).json({ message: "Validation failed", issues: error.issues });
    }
    return res.status(500).json(apiErrorBody("Failed to update announcement", null));
  }
});

router.patch("/:id/pin", auth, requireRole("SUPER_ADMIN", "DEAN"), async (req, res) => {
  try {
    const id = Number.parseInt(req.params.id, 10);
    if (!Number.isFinite(id)) {
      return res.status(400).json({ message: "Invalid announcement id" });
    }

    const userId = Number(req.user.sub);
    const result = await togglePin(id, req.user);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }

    const [pinnedWithLiked] = await withLikedByCurrentUser(
      result.announcement ? [result.announcement] : [],
      userId,
    );
    res.json(toAnnouncementDto(pinnedWithLiked ?? result.announcement, userId));
  } catch (error) {
    announcementLog("error", "announcement.pin_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to toggle pin", null));
  }
});

router.post("/:id/read", auth, async (req, res) => {
  try {
    const announcementId = Number(req.params.id);
    const userId = Number(req.user.sub);

    if (!Number.isFinite(announcementId)) {
      return res.status(400).json({ message: "Invalid announcement id" });
    }

    const result = await markAsRead(userId, announcementId);
    if (!result.ok) {
      return res.status(result.status).json({ message: result.message });
    }

    res.json({ success: true });
  } catch (error) {
    announcementLog("error", "announcement.read_failed", { message: error?.message ?? String(error) });
    res.status(500).json(apiErrorBody("Failed to mark as read", null));
  }
});

export default router;
