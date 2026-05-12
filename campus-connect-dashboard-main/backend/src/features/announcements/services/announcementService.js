import { prisma } from "../../../db/prisma.js";
import {
  validateHierarchy,
  InvalidHierarchyError,
  OutsideFacultyError,
} from "../../../utils/validateHierarchy.js";
import { loadUserAnnouncementScope } from "../../../utils/userAnnouncementScope.js";
import {
  canUserSeeAnnouncement,
} from "./announcementVisibility.service.js";
import { sanitizeAnnouncementHtml } from "./announcementHtml.js";
import { mergeAnnouncementTargetRows, replaceAnnouncementTargets } from "./announcementTargets.service.js";
import { announcementLog } from "../announcementLogger.js";
import {
  emitAnnouncementRealtimeEvent,
  emitAnnouncementUpdatedFanout,
} from "./announcementRealtime.service.js";
import { enqueueAnnouncementJobs } from "./announcementJobs.service.js";
import {
  isAnnouncementNew,
  previewAnnouncementSnapshot,
  ANNOUNCEMENT_LIKE_EMOJI,
} from "../dto/announcementDto.js";

const announcementEngagementCountInclude = {
  _count: {
    select: {
      comments: { where: { deletedAt: null } },
      reactions: { where: { emoji: ANNOUNCEMENT_LIKE_EMOJI } },
    },
  },
};

export const CREATE_ANNOUNCEMENT_ROLES = new Set(["SUPER_ADMIN", "DEAN"]);
export const DEAN_SCOPE_FORBIDDEN = "Dean can only manage their faculty";
export const MAX_PINNED_PER_CREATOR = 2;

const ANNOUNCEMENT_TARGET_ROLE_OPTIONS = new Set([
  "SUPER_ADMIN",
  "ADMIN",
  "DEAN",
  "LECTURER",
  "TEACHER",
  "STUDENT",
]);
const DEAN_ALLOWED_TARGET_ROLES = new Set(["STUDENT", "TEACHER", "LECTURER"]);

/**
 * Default audience when the client omits `targetRoles` (matches prior “all roles in scope” intent).
 * @param {string} creatorRole
 * @returns {string[]}
 */
export function defaultTargetRolesForCreator(creatorRole) {
  const r = String(creatorRole ?? "").toUpperCase();
  if (r === "DEAN") {
    return ["STUDENT", "TEACHER"];
  }
  return ["STUDENT", "TEACHER", "ADMIN", "DEAN", "SUPER_ADMIN"];
}

/**
 * @param {unknown} input
 * @returns {string[]}
 */
export function normalizeTargetRoles(input) {
  const list = Array.isArray(input) ? input : input != null ? [input] : [];
  const normalized = list
    .flatMap((item) => {
      if (typeof item !== "string") return [];
      const trimmed = item.trim();
      if (!trimmed) return [];
      if (trimmed.startsWith("[") && trimmed.endsWith("]")) {
        try {
          const parsed = JSON.parse(trimmed);
          return Array.isArray(parsed) ? parsed : [trimmed];
        } catch {
          return [trimmed];
        }
      }
      return [trimmed];
    })
    .map((item) => String(item).toUpperCase())
    .map((item) => (item === "LECTURER" ? "TEACHER" : item))
    .filter((item) => ANNOUNCEMENT_TARGET_ROLE_OPTIONS.has(item));
  return Array.from(new Set(normalized));
}

/**
 * @param {string} role
 * @param {string[]} targetRoles
 */
export function validateDeanTargetRoles(role, targetRoles) {
  if (String(role).toUpperCase() !== "DEAN") return { ok: true };
  const disallowed = targetRoles.filter((r) => !DEAN_ALLOWED_TARGET_ROLES.has(r));
  if (disallowed.length > 0) {
    return {
      ok: false,
      status: 400,
      message: "Dean can only target STUDENT and LECTURER users",
    };
  }
  return { ok: true };
}

export function validateDeanTargetType(role, targetType) {
  if (String(role).toUpperCase() !== "DEAN") return { ok: true };
  if (!["DEPARTMENT", "BATCH", "SECTION"].includes(String(targetType).toUpperCase())) {
    return {
      ok: false,
      status: 400,
      message: "Dean targetType must be one of: DEPARTMENT, BATCH, SECTION",
    };
  }
  return { ok: true };
}

/** @param {unknown} value */
export function normalizePublishedAt(value) {
  if (value == null || value === "") return null;
  const parsed = new Date(String(value));
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

/** @param {unknown} value */
export function normalizeExpiresAt(value) {
  return normalizePublishedAt(value);
}

/** @param {unknown} p */
export function toPrismaPriority(p) {
  const u = String(p ?? "normal").toUpperCase();
  if (u === "IMPORTANT") return "IMPORTANT";
  if (u === "URGENT") return "URGENT";
  return "NORMAL";
}

/**
 * @param {{ publishedAt?: string | null; status?: string }} parsed
 */
export function deriveInitialStatus(parsed) {
  if (parsed.status === "DRAFT") return "DRAFT";
  const pub = normalizePublishedAt(parsed.publishedAt);
  if (pub && pub.getTime() > Date.now()) return "SCHEDULED";
  return "PUBLISHED";
}

/**
 * @param {{ scopeType: string; scopeId: number }[]} targets
 * @param {import("@prisma/client").PrismaClient} prismaClient
 * @param {string|number|undefined|null} facultyScope
 */
async function validateExtraTargets(prismaClient, targets, facultyScope) {
  for (const t of targets) {
    const st = String(t.scopeType).toUpperCase();
    const sid = Number(t.scopeId);
    if (!Number.isFinite(sid)) {
      return { ok: false, status: 400, message: "Invalid target scopeId" };
    }
    /** @type {Record<string, number | null>} */
    const targeting = {
      facultyId: null,
      departmentId: null,
      batchId: null,
      sectionId: null,
    };
    if (st === "FACULTY") targeting.facultyId = sid;
    else if (st === "DEPARTMENT") targeting.departmentId = sid;
    else if (st === "BATCH") targeting.batchId = sid;
    else if (st === "SECTION") targeting.sectionId = sid;
    else {
      return { ok: false, status: 400, message: "Invalid target scopeType" };
    }
    try {
      await validateHierarchy(prismaClient, targeting, facultyScope);
    } catch (err) {
      if (err instanceof InvalidHierarchyError || err instanceof OutsideFacultyError) {
        return { ok: false, status: err.status, message: err.message };
      }
      throw err;
    }
  }
  return { ok: true };
}

/**
 * @param {import("jsonwebtoken").JwtPayload & { sub: string; role: string }} user
 * @param {object} parsed
 */
export async function prepareCreateAnnouncementData(user, parsed) {
  const role = String(user.role);
  const userId = Number(user.sub);

  if (!CREATE_ANNOUNCEMENT_ROLES.has(role)) {
    return { ok: false, status: 403, message: "Only SUPER_ADMIN or DEAN may create announcements" };
  }

  const title = typeof parsed.title === "string" ? parsed.title.trim() : "";
  const content = typeof parsed.content === "string" ? parsed.content.trim() : "";
  if (!title || !content) {
    return { ok: false, status: 400, message: "title and content are required" };
  }
  if (!parsed.targetType) {
    return { ok: false, status: 400, message: "targetType is required" };
  }

  const targetType = parsed.targetType;
  const deanTargetTypeCheck = validateDeanTargetType(role, targetType);
  if (!deanTargetTypeCheck.ok) return deanTargetTypeCheck;

  const rawDepartmentId = parsed.departmentId ?? null;
  const rawBatchId = parsed.batchId ?? null;
  const rawSectionId = parsed.sectionId ?? null;

  /** @type {number | null} */
  let facultyIdForTargeting = null;
  /** @type {string | number | undefined} */
  let facultyScope;

  if (role === "DEAN") {
    const dean = await prisma.deanProfile.findUnique({
      where: { userId },
      select: { facultyId: true },
    });
    if (!dean) {
      return { ok: false, status: 403, message: "Dean profile not found" };
    }
    facultyIdForTargeting = dean.facultyId;
    facultyScope = dean.facultyId;
  } else {
    facultyIdForTargeting = parsed.facultyId ?? null;
    facultyScope = undefined;
  }

  let sanitizedTargeting;
  try {
    sanitizedTargeting = await validateHierarchy(
      prisma,
      {
        facultyId: facultyIdForTargeting,
        departmentId: rawDepartmentId,
        batchId: rawBatchId,
        sectionId: rawSectionId,
      },
      facultyScope,
    );
  } catch (err) {
    if (err instanceof InvalidHierarchyError || err instanceof OutsideFacultyError) {
      return { ok: false, status: err.status, message: err.message };
    }
    throw err;
  }

  const extraTargets = Array.isArray(parsed.targets)
    ? parsed.targets
        .map((t) => ({
          scopeType: String(t?.scopeType ?? "").toUpperCase(),
          scopeId: Number(t?.scopeId),
        }))
        .filter((t) => ["FACULTY", "DEPARTMENT", "BATCH", "SECTION"].includes(t.scopeType) && Number.isFinite(t.scopeId))
    : [];

  const extraCheck = await validateExtraTargets(prisma, extraTargets, facultyScope);
  if (!extraCheck.ok) return extraCheck;

  const imageUrls = Array.isArray(parsed.imageUrls)
    ? parsed.imageUrls.filter((u) => typeof u === "string" && u.trim().length > 0).slice(0, 20)
    : [];
  let targetRoles = normalizeTargetRoles(parsed.targetRoles ?? []);
  if (targetRoles.length === 0) {
    targetRoles = defaultTargetRolesForCreator(role);
  }
  const publishedAt = normalizePublishedAt(parsed.publishedAt);
  const expiresAt = normalizeExpiresAt(parsed.expiresAt);
  const isPinned = parsed.isPinned === true;
  const status = deriveInitialStatus(parsed);
  const bodyMarkdown =
    typeof parsed.bodyMarkdown === "string" && parsed.bodyMarkdown.trim()
      ? parsed.bodyMarkdown.trim()
      : content;
  const bodyHtml = sanitizeAnnouncementHtml(parsed.bodyHtml ?? null);

  const deanRoleCheck = validateDeanTargetRoles(role, targetRoles);
  if (!deanRoleCheck.ok) return deanRoleCheck;

  const payload = {
    title,
    content,
    bodyMarkdown,
    bodyHtml,
    priority: toPrismaPriority(parsed.priority),
    targetType,
    status,
    facultyId: sanitizedTargeting.facultyId,
    departmentId: sanitizedTargeting.departmentId,
    batchId: sanitizedTargeting.batchId,
    sectionId: sanitizedTargeting.sectionId,
    imageUrls,
    targetRoles,
    publishedAt,
    expiresAt,
    isPinned,
    acknowledgementRequired: Boolean(parsed.acknowledgementRequired),
    commentsEnabled: Boolean(parsed.commentsEnabled),
    extraTargets,
  };

  announcementLog("info", "announcement.prepare_create", {
    userId,
    role,
    targetType,
    status,
    facultyScope: facultyScope ?? null,
  });

  return { ok: true, data: payload };
}

/**
 * @param {import("@prisma/client").PrismaClient | import("@prisma/client").Prisma.TransactionClient} db
 * @param {number} actorId
 * @param {number} announcementId
 * @param {string} action
 * @param {unknown} [before]
 * @param {unknown} [after]
 */
export async function writeAnnouncementAudit(db, actorId, announcementId, action, before, after) {
  try {
    await db.announcementAudit.create({
      data: {
        announcementId,
        actorId,
        action,
        before: before === undefined ? undefined : JSON.parse(JSON.stringify(before)),
        after: after === undefined ? undefined : JSON.parse(JSON.stringify(after)),
      },
    });
  } catch (err) {
    announcementLog("warn", "announcement.audit_skip", {
      announcementId,
      message: err?.message ?? String(err),
    });
  }
}

/**
 * @param {import("jsonwebtoken").JwtPayload & { sub: string; role: string }} user
 * @param {object} parsed
 */
export async function createAnnouncement(user, parsed) {
  const prep = await prepareCreateAnnouncementData(user, parsed);
  if (!prep.ok) return prep;

  const createdById = Number(user.sub);
  const createdByRole = String(user.role);
  const { extraTargets, ...rowData } = prep.data;

  if (rowData.isPinned) {
    const pinnedByCreator = await prisma.announcement.count({
      where: { createdById, isPinned: true, isActive: true },
    });
    if (pinnedByCreator >= MAX_PINNED_PER_CREATOR) {
      return {
        ok: false,
        status: 400,
        message: `A creator can pin at most ${MAX_PINNED_PER_CREATOR} announcements`,
      };
    }
  }

  const announcement = await prisma.$transaction(async (tx) => {
    const baseCreate = {
      ...rowData,
      createdById,
      createdByRole,
    };
    const created = await tx.announcement.create({
      data: baseCreate,
      include: {
        createdBy: { select: { id: true, full_name: true } },
        reads: { select: { userId: true } },
        targets: { select: { scopeType: true, scopeId: true } },
        ...announcementEngagementCountInclude,
      },
    });
    const merged = mergeAnnouncementTargetRows(created, extraTargets);
    await replaceAnnouncementTargets(tx, created.id, merged);
    await writeAnnouncementAudit(tx, createdById, created.id, "CREATE", null, {
      snapshot: previewAnnouncementSnapshot(created),
    });
    return tx.announcement.findUnique({
      where: { id: created.id },
      include: {
        createdBy: { select: { id: true, full_name: true } },
        reads: { select: { userId: true } },
        targets: { select: { scopeType: true, scopeId: true } },
        ...announcementEngagementCountInclude,
      },
    });
  });

  if (!announcement) {
    return { ok: false, status: 500, message: "Failed to create announcement" };
  }
  await enqueueAnnouncementJobs(announcement);
  await emitAnnouncementRealtimeEvent(announcement);
  return { ok: true, announcement };
}

/**
 * @param {number} announcementId
 * @param {import("jsonwebtoken").JwtPayload & { sub: string; role: string }} jwtUser
 * @param {object} parsed
 */
export async function updateAnnouncement(announcementId, jwtUser, parsed) {
  const userId = Number(jwtUser.sub);
  const role = String(jwtUser.role).toUpperCase();
  const announcement = await prisma.announcement.findUnique({
    where: { id: announcementId },
    include: { targets: { select: { scopeType: true, scopeId: true } } },
  });
  if (!announcement) {
    return { ok: false, status: 404, message: "Announcement not found" };
  }

  const isPrivileged = role === "SUPER_ADMIN" || role === "ADMIN" || role === "DEAN";
  if (!isPrivileged && announcement.createdById !== userId) {
    return { ok: false, status: 403, message: "You do not have permission to edit this announcement" };
  }

  const loaded = await loadUserAnnouncementScope(prisma, userId);
  if (!loaded) return { ok: false, status: 404, message: "User not found" };
  const visibilityUser = visibilityUserFromLoaded(loaded);
  if (!canUserSeeAnnouncement(visibilityUser, announcement) && !isPrivileged) {
    return { ok: false, status: 403, message: "Announcement is outside your visibility scope" };
  }

  const beforeSnap = previewAnnouncementSnapshot(announcement);

  const targetRoles =
    parsed.targetRoles !== undefined
      ? normalizeTargetRoles(parsed.targetRoles)
      : normalizeTargetRoles(announcement.targetRoles);
  const publishedAt =
    parsed.publishedAt !== undefined ? normalizePublishedAt(parsed.publishedAt) : announcement.publishedAt;
  const expiresAt =
    parsed.expiresAt !== undefined ? normalizeExpiresAt(parsed.expiresAt) : announcement.expiresAt;
  const isPinned = parsed.isPinned != null ? parsed.isPinned === true : announcement.isPinned;
  if (targetRoles.length === 0) {
    return { ok: false, status: 400, message: "At least one target role is required" };
  }
  const deanRoleCheck = validateDeanTargetRoles(role, targetRoles);
  if (!deanRoleCheck.ok) return deanRoleCheck;

  const targetType = parsed.targetType ?? announcement.targetType;
  const deanTargetTypeCheck = validateDeanTargetType(role, targetType);
  if (!deanTargetTypeCheck.ok) return deanTargetTypeCheck;
  const deanFacultyId = role === "DEAN" ? (loaded.facultyIds?.[0] ?? null) : null;
  const rawFaculty = role === "DEAN" ? deanFacultyId : (parsed.facultyId ?? announcement.facultyId ?? null);
  const rawDepartment = parsed.departmentId ?? announcement.departmentId ?? null;
  const rawBatch = parsed.batchId ?? announcement.batchId ?? null;
  const rawSection = parsed.sectionId ?? announcement.sectionId ?? null;
  const facultyScope = role === "DEAN" ? (loaded.facultyIds?.[0] ?? undefined) : undefined;
  let sanitizedTargeting;
  try {
    sanitizedTargeting = await validateHierarchy(
      prisma,
      {
        facultyId: rawFaculty,
        departmentId: rawDepartment,
        batchId: rawBatch,
        sectionId: rawSection,
      },
      facultyScope,
    );
  } catch (err) {
    if (err instanceof InvalidHierarchyError || err instanceof OutsideFacultyError) {
      return { ok: false, status: err.status, message: err.message };
    }
    throw err;
  }

  const extraTargets =
    parsed.targets !== undefined
      ? Array.isArray(parsed.targets)
        ? parsed.targets
            .map((t) => ({
              scopeType: String(t?.scopeType ?? "").toUpperCase(),
              scopeId: Number(t?.scopeId),
            }))
            .filter(
              (t) =>
                ["FACULTY", "DEPARTMENT", "BATCH", "SECTION"].includes(t.scopeType) && Number.isFinite(t.scopeId),
            )
        : []
      : null;

  if (extraTargets != null) {
    const extraCheck = await validateExtraTargets(prisma, extraTargets, facultyScope);
    if (!extraCheck.ok) return extraCheck;
  }

  if (isPinned) {
    const pinnedByCreator = await prisma.announcement.count({
      where: {
        createdById: announcement.createdById,
        isPinned: true,
        isActive: true,
        id: { not: announcementId },
      },
    });
    if (pinnedByCreator >= MAX_PINNED_PER_CREATOR) {
      return {
        ok: false,
        status: 400,
        message: `A creator can pin at most ${MAX_PINNED_PER_CREATOR} announcements`,
      };
    }
  }

  let nextStatus = announcement.status;
  if (parsed.status != null) {
    const allowed = new Set(["DRAFT", "SCHEDULED", "PUBLISHED", "EXPIRED", "ARCHIVED"]);
    if (allowed.has(String(parsed.status))) {
      nextStatus = String(parsed.status);
    }
  } else if (publishedAt && publishedAt.getTime() > Date.now()) {
    nextStatus = "SCHEDULED";
  } else if (publishedAt && publishedAt.getTime() <= Date.now() && announcement.status === "SCHEDULED") {
    nextStatus = "PUBLISHED";
  }

  const bodyMarkdown =
    parsed.bodyMarkdown !== undefined
      ? String(parsed.bodyMarkdown).trim()
      : announcement.bodyMarkdown ?? undefined;
  const bodyHtmlSanitized =
    parsed.bodyHtml !== undefined ? sanitizeAnnouncementHtml(parsed.bodyHtml) : undefined;

  const data = {
    ...(parsed.title != null ? { title: parsed.title.trim() } : {}),
    ...(parsed.content != null ? { content: parsed.content.trim() } : {}),
    ...(bodyMarkdown !== undefined ? { bodyMarkdown } : {}),
    ...(parsed.bodyHtml !== undefined ? { bodyHtml: bodyHtmlSanitized } : {}),
    ...(parsed.priority != null ? { priority: toPrismaPriority(parsed.priority) } : {}),
    targetType,
    facultyId: sanitizedTargeting.facultyId,
    departmentId: sanitizedTargeting.departmentId,
    batchId: sanitizedTargeting.batchId,
    sectionId: sanitizedTargeting.sectionId,
    targetRoles,
    publishedAt,
    expiresAt,
    isPinned,
    status: nextStatus,
    version: { increment: 1 },
    ...(parsed.acknowledgementRequired != null
      ? { acknowledgementRequired: Boolean(parsed.acknowledgementRequired) }
      : {}),
    ...(parsed.commentsEnabled != null ? { commentsEnabled: Boolean(parsed.commentsEnabled) } : {}),
  };

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.announcement.update({
      where: { id: announcementId },
      data,
      include: {
        createdBy: { select: { id: true, full_name: true, role: { select: { name: true } } } },
        reads: { where: { userId }, select: { userId: true } },
        targets: { select: { scopeType: true, scopeId: true } },
        ...announcementEngagementCountInclude,
      },
    });
    const targetsToWrite =
      extraTargets != null ? mergeAnnouncementTargetRows(row, extraTargets) : mergeAnnouncementTargetRows(row, []);
    await replaceAnnouncementTargets(tx, announcementId, targetsToWrite);
    await writeAnnouncementAudit(tx, userId, announcementId, "UPDATE", beforeSnap, {
      snapshot: previewAnnouncementSnapshot(row),
    });
    return tx.announcement.findUnique({
      where: { id: announcementId },
      include: {
        createdBy: { select: { id: true, full_name: true, role: { select: { name: true } } } },
        reads: { where: { userId }, select: { userId: true } },
        targets: { select: { scopeType: true, scopeId: true } },
        ...announcementEngagementCountInclude,
      },
    });
  });

  if (updated) {
    await enqueueAnnouncementJobs(updated);
    await emitAnnouncementUpdatedFanout(updated);
  }
  return { ok: true, announcement: updated };
}

/**
 * @param {number} announcementId
 * @param {import("jsonwebtoken").JwtPayload & { sub: string; role: string }} jwtUser
 */
export async function togglePin(announcementId, jwtUser) {
  const userId = Number(jwtUser.sub);
  const role = String(jwtUser.role);

  if (!CREATE_ANNOUNCEMENT_ROLES.has(role)) {
    return { ok: false, status: 403, message: "Only SUPER_ADMIN or DEAN may pin announcements" };
  }

  const loaded = await loadUserAnnouncementScope(prisma, userId);
  if (!loaded) {
    return { ok: false, status: 404, message: "User not found" };
  }
  const visibilityUser = visibilityUserFromLoaded(loaded);

  const announcement = await prisma.announcement.findUnique({
    where: { id: announcementId },
    include: { targets: { select: { scopeType: true, scopeId: true } } },
  });
  if (!announcement) {
    return { ok: false, status: 404, message: "Announcement not found" };
  }

  if (!canUserSeeAnnouncement(visibilityUser, announcement)) {
    return { ok: false, status: 403, message: "Announcement is outside your visibility scope" };
  }

  if (role === "DEAN") {
    const dean = await prisma.deanProfile.findUnique({
      where: { userId },
      select: { facultyId: true },
    });
    if (!dean) {
      return { ok: false, status: 403, message: DEAN_SCOPE_FORBIDDEN };
    }
    try {
      await validateHierarchy(
        prisma,
        {
          facultyId: dean.facultyId,
          departmentId: announcement.departmentId,
          batchId: announcement.batchId,
          sectionId: announcement.sectionId,
        },
        dean.facultyId,
      );
    } catch (err) {
      if (err instanceof InvalidHierarchyError || err instanceof OutsideFacultyError) {
        return { ok: false, status: err.status, message: err.message };
      }
      throw err;
    }
  }

  const willPin = !announcement.isPinned;
  const currentPinnedCount = await prisma.announcement.count({
    where: {
      createdById: announcement.createdById,
      isPinned: true,
      isActive: true,
      id: { not: announcement.id },
    },
  });

  announcementLog("info", "announcement.pin_toggle", {
    announcementId,
    role,
    userId,
    pinnedCount: currentPinnedCount,
    willPin,
  });

  if (willPin && currentPinnedCount >= MAX_PINNED_PER_CREATOR) {
    return {
      ok: false,
      status: 400,
      message: `A creator can pin at most ${MAX_PINNED_PER_CREATOR} announcements`,
    };
  }

  const beforeSnap = { isPinned: announcement.isPinned };

  const updated = await prisma.$transaction(async (tx) => {
    const row = await tx.announcement.update({
      where: { id: announcementId },
      data: { isPinned: willPin, version: { increment: 1 } },
    });
    await writeAnnouncementAudit(tx, userId, announcementId, "PIN_TOGGLE", beforeSnap, {
      isPinned: row.isPinned,
    });
    return row;
  });

  await emitAnnouncementUpdatedFanout(updated);
  return { ok: true, announcement: { ...updated, reads: [] } };
}

/**
 * @param {number} userId
 * @param {number} announcementId
 */
export async function markAsRead(userId, announcementId) {
  const loaded = await loadUserAnnouncementScope(prisma, userId);
  if (!loaded) {
    return { ok: false, status: 404, message: "User not found" };
  }
  const visibilityUser = visibilityUserFromLoaded(loaded);

  const announcement = await prisma.announcement.findUnique({
    where: { id: announcementId },
    include: { targets: { select: { scopeType: true, scopeId: true } } },
  });
  if (!announcement) {
    return { ok: false, status: 404, message: "Announcement not found" };
  }

  if (!canUserSeeAnnouncement(visibilityUser, announcement)) {
    return { ok: false, status: 403, message: "Announcement is outside your visibility scope" };
  }

  await prisma.announcementRead.upsert({
    where: {
      announcementId_userId: { announcementId, userId },
    },
    create: { announcementId, userId },
    update: {},
  });

  return { ok: true };
}

/**
 * @param {number} userId
 * @param {number[]} announcementIds
 */
export async function markAsReadBulk(userId, announcementIds) {
  const loaded = await loadUserAnnouncementScope(prisma, userId);
  if (!loaded) {
    return { ok: false, status: 404, message: "User not found" };
  }
  const visibilityUser = visibilityUserFromLoaded(loaded);
  const ids = [...new Set(announcementIds.map((n) => Number(n)).filter((n) => Number.isFinite(n)))];
  if (ids.length === 0) {
    return { ok: true, marked: [] };
  }
  if (ids.length > 200) {
    return { ok: false, status: 400, message: "Too many ids (max 200)" };
  }

  const announcements = await prisma.announcement.findMany({
    where: { id: { in: ids } },
    include: { targets: { select: { scopeType: true, scopeId: true } } },
  });
  const visible = announcements.filter((a) => canUserSeeAnnouncement(visibilityUser, a));
  const visibleIds = visible.map((a) => a.id);
  if (!visibleIds.length) {
    return { ok: true, marked: [] };
  }

  await prisma.announcementRead.createMany({
    data: visibleIds.map((announcementId) => ({ announcementId, userId })),
    skipDuplicates: true,
  });

  return { ok: true, marked: visibleIds };
}

/**
 * @param {number} userId
 * @param {number[]} announcementIds
 * @returns {Promise<Set<number>>}
 */
export async function getReadAnnouncementIdSet(userId, announcementIds) {
  if (!announcementIds.length) return new Set();
  const rows = await prisma.announcementRead.findMany({
    where: {
      userId,
      announcementId: { in: announcementIds },
    },
    select: { announcementId: true },
  });
  return new Set(rows.map((r) => Number(r.announcementId)).filter((n) => Number.isFinite(n)));
}

/** @param {Awaited<ReturnType<typeof loadUserAnnouncementScope>>} loaded */
export function visibilityUserFromLoaded(loaded) {
  return {
    id: loaded.userId,
    role: loaded.role,
    facultyIds: loaded.facultyIds,
    departmentIds: loaded.departmentIds,
    batchIds: loaded.batchIds,
    sectionIds: loaded.sectionIds,
  };
}

/** @param {import("@prisma/client").Announcement[]} rows @param {number} userId */
export function sortAnnouncementsForList(rows, userId) {
  return [...rows].sort((a, b) => {
    if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
    const aNew = isAnnouncementNew(a, userId);
    const bNew = isAnnouncementNew(b, userId);
    if (aNew !== bNew) return aNew ? -1 : 1;
    return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
  });
}