/**
 * Discord-style REST endpoints for the hybrid academic discussion module.
 *
 * Mounted at `/api/discussions` alongside the legacy `/groups/...` paths in
 * `discussions.js`. These endpoints expose servers, categories, channels, and
 * channel-scoped messages.
 *
 *   GET    /servers
 *   GET    /servers/:serverId
 *   GET    /servers/:serverId/channels
 *   GET    /channels/:channelId
 *   PATCH  /channels/:channelId  (name, topic — requires MANAGE_CHANNEL; e.g. Dean)
 *   GET    /channels/:channelId/messages  (?threadRoot=messageId for thread slice)
 *   GET    /channels/:channelId/pins
 *   POST   /channels/:channelId/pins
 *   DELETE /channels/:channelId/pins/:messageId
 *   POST   /channels/:channelId/messages
 *   GET    /messages/:messageId/reactions
 *   POST   /messages/:messageId/reactions
 *   DELETE /messages/:messageId/reactions/:emoji  (URL-encoded emoji; preferred)
 *   DELETE /messages/:messageId/reactions          (body: { emoji } — legacy)
 *   PATCH  /messages/:messageId
 *   DELETE /messages/:messageId
 *
 * Authorization is delegated to the permission engine in `permissions.js`.
 */

import crypto from "crypto";
import express from "express";
import { z } from "zod";
import { prisma } from "../../db/prisma.js";
import { apiErrorBody, prismaSchemaDriftHint } from "../../utils/apiEnvelope.js";
import { getIo } from "../../socket/hub.js";
import {
  PERMISSION_BITS,
  computeChannelPermissions,
  computeServerPermissions,
  hasPermission,
  requireChannelPermission,
} from "../../features/discussions/permissions.js";
import { assertMessageReactionAllowed } from "../../features/discussions/messageAccess.js";
import { extractMentionHandles, resolveMentionUserIds } from "../../features/discussions/mentionResolution.js";
import {
  anonymousSafeSenderName,
  applyAnonymousSenderPolicy,
  deriveQuestionFields,
} from "../../features/discussions/discussionMessagePublic.js";

const router = express.Router();

const reactionBodySchema = z.object({
  emoji: z.string().trim().min(1).max(64),
});

const MAX_HISTORY_LIMIT = 100;

const sendChannelMessageSchema = z.object({
  content: z.string().trim().max(20000).optional().nullable(),
  messageType: z.enum(["TEXT", "MEDIA", "SYSTEM", "QUESTION"]).default("TEXT"),
  postAsQuestion: z.boolean().optional().default(false),
  isAnonymous: z.boolean().optional().default(false),
  attachmentIds: z.array(z.number().int().positive()).default([]),
  parentMessageId: z.number().int().positive().optional().nullable(),
  e2e: z
    .object({
      ciphertext: z.string().min(1),
      nonce: z.string().min(1),
      keyVersion: z.number().int().positive(),
      senderDeviceId: z.string().min(1).max(128),
    })
    .optional(),
});

const editMessageSchema = z.object({
  content: z.string().trim().max(20000).optional().nullable(),
});

const patchChannelSchema = z
  .object({
    name: z.string().trim().min(1).max(191).optional(),
    topic: z.union([z.string(), z.null()]).optional(),
  })
  .strict();

function parseLimit(input) {
  const n = Number(input ?? 50);
  if (!Number.isFinite(n) || n <= 0) return 50;
  return Math.min(n, MAX_HISTORY_LIMIT);
}

function encodeCursor(createdAt, id) {
  return Buffer.from(JSON.stringify({ createdAt, id })).toString("base64url");
}

function decodeCursor(cursor) {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(String(cursor), "base64url").toString("utf8"));
    if (!parsed?.createdAt || !Number.isFinite(Number(parsed?.id))) return null;
    const dt = new Date(parsed.createdAt);
    if (Number.isNaN(dt.getTime())) return null;
    return { createdAt: dt, id: Number(parsed.id) };
  } catch {
    return null;
  }
}

function getCallerUserId(req) {
  return Number(req.user?.id ?? req.user?.sub) || null;
}

const ATTACHMENT_SIGNING_SECRET =
  process.env.DISCUSSION_ATTACHMENT_SIGNING_SECRET || process.env.JWT_SECRET || "dev-secret";
const ATTACHMENT_URL_TTL_SECONDS = Number(process.env.DISCUSSION_ATTACHMENT_URL_TTL_SECONDS || 900);

function buildAttachmentAccessUrl(req, attachmentId, userId) {
  const expiresAt = Date.now() + Math.max(60, ATTACHMENT_URL_TTL_SECONDS) * 1000;
  const payload = `${Number(attachmentId)}.${Number(userId)}.${Number(expiresAt)}`;
  const sig = crypto.createHmac("sha256", ATTACHMENT_SIGNING_SECRET).update(payload).digest("hex");
  const token = Buffer.from(`${payload}.${sig}`, "utf8").toString("base64url");
  return `${req.protocol}://${req.get("host")}/api/discussions/attachments/${attachmentId}/download?token=${token}`;
}

/** Adds signed accessUrl + isE2EE on each attachment for channel API responses. */
function enrichMessagesAttachments(req, messages, userId) {
  const uid = Number(userId);
  if (!Number.isFinite(uid)) return messages;
  return messages.map((m) => ({
    ...m,
    attachments: (m.attachments ?? []).map((a) => ({
      ...a,
      size: Number(a.size),
      accessUrl: buildAttachmentAccessUrl(req, a.id, uid),
      isE2EE: Boolean(a.ciphertextHash != null || a.keyVersion != null),
    })),
  }));
}

function mapChannelMessagesForViewer(messages, userId, membership) {
  const uid = Number(userId);
  if (!Number.isFinite(uid)) return messages;
  return messages.map((m) => applyAnonymousSenderPolicy(m, uid, membership));
}

async function getServerVisibleChannels(serverId, userId) {
  const channels = await prisma.discussionChannel.findMany({
    where: { serverId, archivedAt: null },
    orderBy: [{ position: "asc" }, { id: "asc" }],
  });
  const visible = [];
  for (const channel of channels) {
    const perms = await computeChannelPermissions({
      userId,
      channelId: channel.id,
    });
    if (hasPermission(perms, PERMISSION_BITS.VIEW_CHANNEL)) {
      visible.push({ ...channel, myPermissions: perms.toString() });
    }
  }
  return visible;
}

router.get("/servers", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));

    const memberships = await prisma.discussionGroupMembership.findMany({
      where: {
        userId,
        leftAt: null,
        isActive: true,
        group: { status: "ACTIVE", kind: "FACULTY_SERVER" },
      },
      select: {
        groupId: true,
        role: true,
        group: {
          select: {
            id: true,
            name: true,
            scopeType: true,
            scopeId: true,
            kind: true,
            iconUrl: true,
            description: true,
            defaultChannelId: true,
            ownerId: true,
            e2eeEnabled: true,
          },
        },
      },
      orderBy: { joinedAt: "asc" },
    });

    const seen = new Set();
    const servers = [];
    for (const m of memberships) {
      if (seen.has(m.groupId)) continue;
      seen.add(m.groupId);
      servers.push({
        id: m.group.id,
        name: m.group.name,
        scopeType: m.group.scopeType,
        scopeId: m.group.scopeId,
        kind: m.group.kind,
        iconUrl: m.group.iconUrl,
        description: m.group.description,
        defaultChannelId: m.group.defaultChannelId,
        ownerId: m.group.ownerId,
        e2eeEnabled: m.group.e2eeEnabled,
        myMembershipRole: m.role,
      });
    }

    return res.json({ results: servers });
  } catch (error) {
    console.error("GET /discussions/servers failed", error);
    return res.status(500).json(apiErrorBody("Failed to list servers", null));
  }
});

router.get("/servers/:serverId", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));

    const serverId = Number(req.params.serverId);
    if (!Number.isInteger(serverId) || serverId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid serverId", null));
    }

    const server = await prisma.discussionGroup.findFirst({
      where: { id: serverId, kind: { in: ["FACULTY_SERVER", "USER_SERVER"] } },
      select: {
        id: true,
        name: true,
        scopeType: true,
        scopeId: true,
        kind: true,
        iconUrl: true,
        description: true,
        defaultChannelId: true,
        ownerId: true,
        e2eeEnabled: true,
        e2eeCurrentKeyVersion: true,
        e2eeRotationRequired: true,
        status: true,
      },
    });
    if (!server) return res.status(404).json(apiErrorBody("Server not found", null));

    const perms = await computeServerPermissions({ userId, serverId });
    if (!hasPermission(perms, PERMISSION_BITS.VIEW_CHANNEL)) {
      const membership = await prisma.discussionGroupMembership.findFirst({
        where: { groupId: serverId, userId, leftAt: null, isActive: true },
        select: { role: true },
      });
      if (!membership) {
        return res.status(403).json(apiErrorBody("Forbidden", null));
      }
    }

    const [categories, channels, roles] = await Promise.all([
      prisma.discussionChannelCategory.findMany({
        where: { serverId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      }),
      getServerVisibleChannels(serverId, userId),
      prisma.discussionRole.findMany({
        where: { serverId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      }),
    ]);

    return res.json({
      server,
      categories,
      channels,
      roles: roles.map((r) => ({ ...r, permissions: r.permissions.toString() })),
      myServerPermissions: perms.toString(),
    });
  } catch (error) {
    console.error("GET /discussions/servers/:serverId failed", error);
    return res.status(500).json(apiErrorBody("Failed to load server", null));
  }
});

router.get("/servers/:serverId/channels", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));

    const serverId = Number(req.params.serverId);
    if (!Number.isInteger(serverId) || serverId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid serverId", null));
    }
    const channels = await getServerVisibleChannels(serverId, userId);
    return res.json({ results: channels });
  } catch (error) {
    console.error("GET /discussions/servers/:serverId/channels failed", error);
    return res.status(500).json(apiErrorBody("Failed to list channels", null));
  }
});

router.get("/channels/:channelId", requireChannelPermission(PERMISSION_BITS.VIEW_CHANNEL), async (req, res) => {
  try {
    const channelId = req.discussionChannelId;
    const channel = await prisma.discussionChannel.findUnique({
      where: { id: channelId },
      include: {
        category: true,
      },
    });
    if (!channel) return res.status(404).json(apiErrorBody("Channel not found", null));
    return res.json({
      channel,
      myPermissions: req.discussionChannelPermissions.toString(),
    });
  } catch (error) {
    console.error("GET /discussions/channels/:channelId failed", error);
    return res.status(500).json(apiErrorBody("Failed to load channel", null));
  }
});

router.get(
  "/channels/:channelId/members",
  requireChannelPermission(PERMISSION_BITS.VIEW_CHANNEL),
  async (req, res) => {
    try {
      const channelId = req.discussionChannelId;
      const userId = getCallerUserId(req);
      if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));

      const channel = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { serverId: true },
      });
      if (!channel) return res.status(404).json(apiErrorBody("Channel not found", null));

      const rows = await prisma.discussionGroupMembership.findMany({
        where: { groupId: channel.serverId, leftAt: null, isActive: true },
        include: {
          user: {
            select: {
              id: true,
              full_name: true,
              email: true,
              number: true,
              status: true,
              role: { select: { name: true } },
            },
          },
        },
        orderBy: { joinedAt: "asc" },
      });
      const results = rows.map((r) => ({
        userId: r.userId,
        role: r.role,
        canPost: r.canPost,
        canModerate: r.canModerate,
        joinedAt: r.joinedAt,
        user: r.user
          ? {
              id: r.user.id,
              full_name: r.user.full_name,
              email: r.user.email,
              number: r.user.number,
              status: r.user.status,
              role: r.user.role?.name ?? null,
            }
          : null,
      }));
      return res.json({ results });
    } catch (error) {
      console.error("GET /discussions/channels/:channelId/members failed", error);
      return res.status(500).json(apiErrorBody("Failed to list channel members", null));
    }
  },
);

router.patch(
  "/channels/:channelId",
  requireChannelPermission(PERMISSION_BITS.MANAGE_CHANNEL),
  async (req, res) => {
    try {
      const channelId = req.discussionChannelId;
      const parsed = patchChannelSchema.safeParse(req.body ?? {});
      if (!parsed.success) {
        return res.status(400).json(apiErrorBody("Invalid request body", parsed.error.issues));
      }
      let { name, topic } = parsed.data;
      if (name === undefined && topic === undefined) {
        return res.status(400).json(apiErrorBody("Provide name and/or topic to update", null));
      }
      if (topic !== undefined && topic !== null) {
        const t = String(topic).trim();
        if (t.length > 1024) {
          return res.status(400).json(apiErrorBody("topic exceeds 1024 characters", null));
        }
        topic = t === "" ? null : t;
      }

      const existing = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { id: true, archivedAt: true },
      });
      if (!existing) return res.status(404).json(apiErrorBody("Channel not found", null));
      if (existing.archivedAt) {
        return res.status(410).json(apiErrorBody("Channel is archived", null));
      }

      const channel = await prisma.discussionChannel.update({
        where: { id: channelId },
        data: {
          ...(name !== undefined ? { name } : {}),
          ...(topic !== undefined ? { topic } : {}),
        },
        include: { category: true },
      });

      try {
        const io = getIo();
        if (io) {
          io.to(`channel:${channelId}`).emit("channel:update", {
            channelId,
            channel,
          });
        }
      } catch (emitErr) {
        console.warn("channel:update socket emit failed", emitErr?.message);
      }

      return res.json({
        channel,
        myPermissions: req.discussionChannelPermissions.toString(),
      });
    } catch (error) {
      console.error("PATCH /discussions/channels/:channelId failed", error);
      return res.status(500).json(apiErrorBody("Failed to update channel", null));
    }
  },
);

router.get(
  "/channels/:channelId/messages",
  requireChannelPermission(PERMISSION_BITS.READ_MESSAGE_HISTORY),
  async (req, res) => {
    try {
      const userId = getCallerUserId(req);
      if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
      const channelId = req.discussionChannelId;
      const channelForMember = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { serverId: true },
      });
      const channelMembership = channelForMember
        ? await prisma.discussionGroupMembership.findFirst({
            where: {
              groupId: channelForMember.serverId,
              userId,
              leftAt: null,
              isActive: true,
            },
          })
        : null;
      const limit = parseLimit(req.query.limit);
      const cursor = decodeCursor(req.query.cursor);
      const threadRootRaw =
        req.query.threadRoot != null
          ? Number(req.query.threadRoot)
          : req.query.parentId != null
            ? Number(req.query.parentId)
            : null;
      const threadRoot =
        Number.isInteger(threadRootRaw) && threadRootRaw > 0 ? threadRootRaw : null;

      const msgInclude = {
        sender: { select: { id: true, full_name: true } },
        attachments: true,
        reactions: { include: { user: { select: { id: true, full_name: true } } } },
      };

      /** Thread slice: root + replies (cursor loads older replies before the window). */
      if (threadRoot) {
        const root = await prisma.discussionMessage.findFirst({
          where: { id: threadRoot, channelId, deletedAt: null },
          include: msgInclude,
        });
        if (!root) {
          return res.json({
            results: [],
            nextCursor: null,
            hasMore: false,
            threadRoot,
          });
        }
        const whereReplies = {
          channelId,
          deletedAt: null,
          parentMessageId: threadRoot,
          ...(cursor
            ? {
                OR: [
                  { createdAt: { lt: cursor.createdAt } },
                  { createdAt: cursor.createdAt, id: { lt: cursor.id } },
                ],
              }
            : {}),
        };
        const replies = await prisma.discussionMessage.findMany({
          where: whereReplies,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: limit + 1,
          include: msgInclude,
        });
        const hasMore = replies.length > limit;
        const slice = hasMore ? replies.slice(0, limit) : replies;
        const nextCursor =
          hasMore && slice.length > 0
            ? encodeCursor(slice[slice.length - 1].createdAt, slice[slice.length - 1].id)
            : null;
        const repliesAsc = slice.slice().reverse();
        const combined = cursor ? repliesAsc : [root, ...repliesAsc];
        return res.json({
          results: mapChannelMessagesForViewer(
            enrichMessagesAttachments(req, combined, userId),
            userId,
            channelMembership
          ),
          nextCursor,
          hasMore,
          threadRoot,
        });
      }

      const baseWhere = {
        channelId,
        deletedAt: null,
        parentMessageId: null,
        ...(cursor
          ? {
              OR: [
                { createdAt: { lt: cursor.createdAt } },
                { createdAt: cursor.createdAt, id: { lt: cursor.id } },
              ],
            }
          : {}),
      };

      const messages = await prisma.discussionMessage.findMany({
        where: baseWhere,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        include: msgInclude,
      });

      const hasMore = messages.length > limit;
      const pageRows = hasMore ? messages.slice(0, limit) : messages;
      const nextCursor =
        hasMore && pageRows.length
          ? encodeCursor(pageRows[pageRows.length - 1].createdAt, pageRows[pageRows.length - 1].id)
          : null;

      let resultsPayload = pageRows.slice().reverse();
      if (resultsPayload.length > 0) {
        const rootIds = resultsPayload.map((m) => m.id);
        const [countRows, recentReplies] = await Promise.all([
          prisma.discussionMessage.groupBy({
            by: ["parentMessageId"],
            where: { channelId, deletedAt: null, parentMessageId: { in: rootIds } },
            _count: { id: true },
          }),
          prisma.discussionMessage.findMany({
            where: { channelId, deletedAt: null, parentMessageId: { in: rootIds } },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 400,
            select: {
              parentMessageId: true,
              createdAt: true,
              senderId: true,
              isAnonymous: true,
              sender: { select: { id: true, full_name: true } },
            },
          }),
        ]);
        const previewByRoot = new Map();
        for (const row of countRows) {
          previewByRoot.set(row.parentMessageId, {
            replyCount: row._count.id,
            lastReplyAt: null,
            previewSenders: [],
          });
        }
        for (const r of recentReplies) {
          const pid = r.parentMessageId;
          if (pid == null) continue;
          const pr = previewByRoot.get(pid);
          if (!pr) continue;
          if (!pr.lastReplyAt) pr.lastReplyAt = r.createdAt.toISOString();
          if (pr.previewSenders.length < 3 && (r.senderId || r.isAnonymous)) {
            const sid = r.isAnonymous ? 0 : Number(r.senderId);
            const name = r.isAnonymous ? "Anonymous" : r.sender?.full_name ?? "Member";
            if (!pr.previewSenders.some((s) => s.id === sid && s.full_name === name)) {
              pr.previewSenders.push({
                id: sid,
                full_name: name,
              });
            }
          }
        }
        resultsPayload = resultsPayload.map((m) => ({
          ...m,
          threadPreview: previewByRoot.get(m.id) ?? null,
        }));
      }

      return res.json({
        results: mapChannelMessagesForViewer(
          enrichMessagesAttachments(req, resultsPayload, userId),
          userId,
          channelMembership
        ),
        nextCursor,
        hasMore,
        threadRoot: null,
      });
    } catch (error) {
      console.error("GET /discussions/channels/:channelId/messages failed", error);
      const hint = prismaSchemaDriftHint(error);
      return res.status(500).json(apiErrorBody(`Failed to load messages.${hint}`, null));
    }
  },
);

router.get(
  "/channels/:channelId/pins",
  requireChannelPermission(PERMISSION_BITS.VIEW_CHANNEL),
  async (req, res) => {
    try {
      const channelId = req.discussionChannelId;
      const channel = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { serverId: true },
      });
      if (!channel) return res.status(404).json(apiErrorBody("Channel not found", null));
      const rows = await prisma.discussionPinnedMessage.findMany({
        where: {
          groupId: channel.serverId,
          unpinnedAt: null,
          message: { channelId, deletedAt: null },
        },
        orderBy: { pinnedAt: "desc" },
        take: 50,
        include: {
          message: {
            include: {
              sender: { select: { id: true, full_name: true } },
            },
          },
          pinnedBy: { select: { id: true, full_name: true } },
        },
      });
      return res.json({ results: rows });
    } catch (error) {
      console.error("GET /discussions/channels/:channelId/pins failed", error);
      return res.status(500).json(apiErrorBody("Failed to load pins", null));
    }
  },
);

router.post(
  "/channels/:channelId/pins",
  requireChannelPermission(PERMISSION_BITS.PIN_MESSAGES),
  async (req, res) => {
    try {
      const userId = getCallerUserId(req);
      const channelId = req.discussionChannelId;
      const messageId = Number(req.body?.messageId);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        return res.status(400).json(apiErrorBody("messageId is required", null));
      }
      const channel = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { serverId: true, slug: true, name: true },
      });
      if (!channel) return res.status(404).json(apiErrorBody("Channel not found", null));
      const msg = await prisma.discussionMessage.findFirst({
        where: {
          id: messageId,
          channelId,
          groupId: channel.serverId,
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!msg) return res.status(404).json(apiErrorBody("Message not found in this channel", null));
      const existing = await prisma.discussionPinnedMessage.findFirst({
        where: { messageId, unpinnedAt: null },
      });
      if (existing) {
        return res.status(409).json(apiErrorBody("Message is already pinned", null));
      }
      const pin = await prisma.discussionPinnedMessage.create({
        data: {
          groupId: channel.serverId,
          messageId,
          pinnedById: userId,
        },
        include: {
          message: { include: { sender: { select: { id: true, full_name: true } } } },
          pinnedBy: { select: { id: true, full_name: true } },
        },
      });
      try {
        const io = getIo();
        if (io) {
          io.to(`channel:${channelId}`).emit("channel:pins:update", { channelId, action: "pin", pin });
        }
      } catch (emitErr) {
        console.warn("channel pin socket emit failed", emitErr?.message);
      }
      const pinMembers = await prisma.discussionGroupMembership.findMany({
        where: {
          groupId: channel.serverId,
          leftAt: null,
          isActive: true,
          userId: { not: userId },
        },
        select: { userId: true },
      });
      if (pinMembers.length > 0) {
        const pinner = await prisma.user.findUnique({
          where: { id: userId },
          select: { full_name: true },
        });
        await prisma.discussionNotification.createMany({
          data: pinMembers.map((m) => ({
            userId: m.userId,
            groupId: channel.serverId,
            messageId,
            type: "PIN",
            payload: {
              groupId: channel.serverId,
              channelId,
              channelSlug: channel.slug ?? null,
              messageId,
              pinnedById: userId,
              pinnedByName: pinner?.full_name ?? pin.pinnedBy?.full_name ?? null,
            },
          })),
        });
      }
      return res.status(201).json({ pin });
    } catch (error) {
      console.error("POST /discussions/channels/:channelId/pins failed", error);
      return res.status(500).json(apiErrorBody("Failed to pin message", null));
    }
  },
);

router.delete(
  "/channels/:channelId/pins/:messageId",
  requireChannelPermission(PERMISSION_BITS.PIN_MESSAGES),
  async (req, res) => {
    try {
      const userId = getCallerUserId(req);
      const channelId = req.discussionChannelId;
      const messageId = Number(req.params.messageId);
      if (!Number.isInteger(messageId) || messageId <= 0) {
        return res.status(400).json(apiErrorBody("Invalid messageId", null));
      }
      const channel = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { serverId: true },
      });
      if (!channel) return res.status(404).json(apiErrorBody("Channel not found", null));
      const pinRow = await prisma.discussionPinnedMessage.findFirst({
        where: {
          groupId: channel.serverId,
          messageId,
          unpinnedAt: null,
          message: { channelId },
        },
        select: { id: true },
      });
      if (!pinRow) {
        return res.status(404).json(apiErrorBody("Active pin not found", null));
      }
      await prisma.discussionPinnedMessage.update({
        where: { id: pinRow.id },
        data: { unpinnedAt: new Date() },
      });
      try {
        const io = getIo();
        if (io) {
          io.to(`channel:${channelId}`).emit("channel:pins:update", {
            channelId,
            action: "unpin",
            messageId,
          });
        }
      } catch (emitErr) {
        console.warn("channel unpin socket emit failed", emitErr?.message);
      }
      return res.json({ ok: true });
    } catch (error) {
      console.error("DELETE /discussions/channels/:channelId/pins/:messageId failed", error);
      return res.status(500).json(apiErrorBody("Failed to unpin message", null));
    }
  },
);

router.post(
  "/channels/:channelId/messages",
  requireChannelPermission(PERMISSION_BITS.SEND_MESSAGES),
  async (req, res) => {
    try {
      const userId = getCallerUserId(req);
      const channelId = req.discussionChannelId;
      const parseResult = sendChannelMessageSchema.safeParse(req.body);
      if (!parseResult.success) {
        return res.status(400).json(apiErrorBody("Invalid request body", parseResult.error.issues));
      }
      const body = parseResult.data;

      const channel = await prisma.discussionChannel.findUnique({
        where: { id: channelId },
        select: { id: true, serverId: true, server: { select: { id: true, e2eeEnabled: true } } },
      });
      if (!channel) return res.status(404).json(apiErrorBody("Channel not found", null));

      const channelMembership = await prisma.discussionGroupMembership.findFirst({
        where: {
          groupId: channel.serverId,
          userId,
          leftAt: null,
          isActive: true,
        },
      });

      if (body.parentMessageId != null) {
        const parent = await prisma.discussionMessage.findFirst({
          where: {
            id: body.parentMessageId,
            channelId,
            deletedAt: null,
            parentMessageId: null,
          },
          select: { id: true },
        });
        if (!parent) {
          return res
            .status(400)
            .json(apiErrorBody("parentMessageId must be a root message in this channel", null));
        }
      }

      const isEncrypted = !!body.e2e;
      const parentMessageId = body.parentMessageId ?? null;
      const attachmentIds = body.attachmentIds ?? [];

      let effectiveContent = "";
      let messageType = "TEXT";
      let isAnonymousFlag = false;

      if (isEncrypted) {
        effectiveContent = String(body.content ?? "").trim();
        const hasTextEnc = effectiveContent.length > 0;
        messageType =
          attachmentIds.length > 0 && !hasTextEnc ? "MEDIA" : String(body.messageType || "TEXT").toUpperCase();
        isAnonymousFlag = false;
      } else {
        const derived = deriveQuestionFields({
          content: body.content ?? "",
          messageType: body.messageType,
          postAsQuestion: body.postAsQuestion,
          isAnonymous: body.isAnonymous,
          parentMessageId,
        });
        effectiveContent = derived.contentStored.trim();
        const hasTextBody = effectiveContent.length > 0;
        messageType =
          attachmentIds.length > 0 && !hasTextBody ? "MEDIA" : derived.messageType;
        isAnonymousFlag = derived.isAnonymous;
        if (messageType !== "QUESTION") isAnonymousFlag = false;
        if (messageType === "QUESTION" && !hasTextBody) {
          return res.status(400).json(apiErrorBody("Question text is required", null));
        }
      }

      const hasText = effectiveContent.length > 0;
      if (!isEncrypted && !hasText && attachmentIds.length === 0) {
        return res
          .status(400)
          .json(apiErrorBody("Either content or attachmentIds is required", null));
      }
      if (isEncrypted && !hasText && attachmentIds.length === 0) {
        return res
          .status(400)
          .json(apiErrorBody("Either content or attachmentIds is required", null));
      }
      if (attachmentIds.length > 0) {
        const pendingRows = await prisma.discussionAttachment.findMany({
          where: {
            id: { in: attachmentIds },
            uploadedById: userId,
            status: "PENDING",
            messageId: null,
            OR: [{ groupId: channel.serverId }, { groupId: null }],
          },
        });
        if (pendingRows.length !== attachmentIds.length) {
          return res
            .status(400)
            .json(apiErrorBody("Some attachments are invalid, already used, or not owned by user", null));
        }
      }

      const message = await prisma.$transaction(async (tx) => {
        const created = await tx.discussionMessage.create({
          data: {
            groupId: channel.serverId,
            channelId,
            senderId: userId,
            content: isEncrypted ? null : hasText ? effectiveContent : null,
            messageType,
            isAnonymous: isAnonymousFlag,
            parentMessageId: body.parentMessageId ?? null,
            keyVersion: body.e2e?.keyVersion ?? null,
            nonce: body.e2e?.nonce ?? null,
            ciphertext: body.e2e?.ciphertext ?? null,
            senderDeviceId: body.e2e?.senderDeviceId ?? null,
          },
          include: {
            sender: { select: { id: true, full_name: true } },
            attachments: true,
          },
        });

        if (attachmentIds.length > 0) {
          await tx.discussionAttachment.updateMany({
            where: { id: { in: attachmentIds }, uploadedById: userId, messageId: null },
            data: {
              messageId: created.id,
              groupId: channel.serverId,
              status: "LINKED",
            },
          });
        }

        const recipientRows = await tx.discussionGroupMembership.findMany({
          where: {
            groupId: channel.serverId,
            leftAt: null,
            isActive: true,
            userId: { not: userId },
          },
          select: {
            userId: true,
            user: { select: { number: true, full_name: true } },
          },
        });
        const memberRows = recipientRows.map((r) => ({
          userId: r.userId,
          number: r.user?.number ?? "",
          full_name: r.user?.full_name ?? "",
        }));
        const memberIdSet = new Set(memberRows.map((m) => Number(m.userId)));
        const recipientIds = recipientRows.map((r) => Number(r.userId)).filter(Boolean);
        const plaintext = isEncrypted ? "" : hasText ? effectiveContent : "";
        const handles = extractMentionHandles(plaintext);
        const mentionUserIds = new Set(
          resolveMentionUserIds(handles, memberRows, userId).filter((id) => memberIdSet.has(id))
        );
        const messageRecipients = recipientIds.filter((rid) => !mentionUserIds.has(rid));
        if (messageRecipients.length > 0) {
          await tx.discussionNotification.createMany({
            data: messageRecipients.map((uid) => ({
              userId: uid,
              groupId: channel.serverId,
              messageId: created.id,
              type: "MESSAGE",
              payload: {
                groupId: channel.serverId,
                channelId,
                messageId: created.id,
                senderId: userId,
                senderName: anonymousSafeSenderName({
                  isAnonymous: isAnonymousFlag,
                  sender: created.sender,
                }),
              },
            })),
          });
        }
        if (mentionUserIds.size > 0) {
          await tx.discussionNotification.createMany({
            data: [...mentionUserIds].map((recipientId) => ({
              userId: recipientId,
              groupId: channel.serverId,
              messageId: created.id,
              type: "MENTION",
              payload: {
                groupId: channel.serverId,
                channelId,
                messageId: created.id,
                senderId: userId,
                senderName: anonymousSafeSenderName({
                  isAnonymous: isAnonymousFlag,
                  sender: created.sender,
                }),
              },
            })),
          });
        }

        return tx.discussionMessage.findUnique({
          where: { id: created.id },
          include: {
            sender: { select: { id: true, full_name: true } },
            attachments: true,
          },
        });
      });

      if (!message) {
        return res.status(500).json(apiErrorBody("Failed to create message", null));
      }

      const rawOut = enrichMessagesAttachments(
        req,
        [{ ...message, channelId, serverId: channel.serverId }],
        userId
      )[0];
      const outPayload = applyAnonymousSenderPolicy(rawOut, userId, channelMembership);
      const wsPayload = rawOut.isAnonymous
        ? applyAnonymousSenderPolicy(rawOut, null, null, { broadcast: true })
        : rawOut;
      try {
        const io = getIo();
        if (io) {
          io.to(`channel:${channelId}`).emit("message:new", wsPayload);
          io.to(`channel:${channelId}`).emit("discussion:message:new", wsPayload);
        }
      } catch (emitErr) {
        console.warn("Socket emit failed for channel message:new", emitErr?.message);
      }

      return res.status(201).json({ message: outPayload });
    } catch (error) {
      console.error("POST /discussions/channels/:channelId/messages failed", error);
      return res.status(500).json(apiErrorBody("Failed to send message", null));
    }
  },
);

router.patch("/messages/:messageId", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid messageId", null));
    }
    const parseResult = editMessageSchema.safeParse(req.body);
    if (!parseResult.success) {
      return res.status(400).json(apiErrorBody("Invalid request body", parseResult.error.issues));
    }
    const message = await prisma.discussionMessage.findUnique({
      where: { id: messageId },
      select: { id: true, senderId: true, channelId: true, deletedAt: true },
    });
    if (!message) return res.status(404).json(apiErrorBody("Message not found", null));
    if (message.deletedAt) {
      return res.status(410).json(apiErrorBody("Message deleted", null));
    }
    if (message.senderId !== userId) {
      return res.status(403).json(apiErrorBody("Cannot edit other users' messages", null));
    }

    const updated = await prisma.discussionMessage.update({
      where: { id: messageId },
      data: { content: parseResult.data.content ?? null, editedAt: new Date() },
    });

    try {
      const io = getIo();
      if (io && message.channelId) {
        io.to(`channel:${message.channelId}`).emit("message:edit", { message: updated });
      }
    } catch (emitErr) {
      console.warn("Socket emit failed for message:edit", emitErr?.message);
    }
    return res.json({ message: updated });
  } catch (error) {
    console.error("PATCH /discussions/messages/:messageId failed", error);
    return res.status(500).json(apiErrorBody("Failed to edit message", null));
  }
});

router.delete("/messages/:messageId", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid messageId", null));
    }
    const message = await prisma.discussionMessage.findUnique({
      where: { id: messageId },
      select: { id: true, senderId: true, channelId: true, deletedAt: true },
    });
    if (!message) return res.status(404).json(apiErrorBody("Message not found", null));
    if (message.deletedAt) return res.json({ message });

    const isAuthor = message.senderId === userId;
    if (!isAuthor) {
      if (!message.channelId) return res.status(403).json(apiErrorBody("Forbidden", null));
      const perms = await computeChannelPermissions({ userId, channelId: message.channelId });
      if (!hasPermission(perms, PERMISSION_BITS.MANAGE_MESSAGES)) {
        return res.status(403).json(apiErrorBody("Forbidden", null));
      }
    }
    const updated = await prisma.discussionMessage.update({
      where: { id: messageId },
      data: { deletedAt: new Date() },
    });
    try {
      const io = getIo();
      if (io && message.channelId) {
        io.to(`channel:${message.channelId}`).emit("message:delete", { messageId });
      }
    } catch (emitErr) {
      console.warn("Socket emit failed for message:delete", emitErr?.message);
    }
    return res.json({ message: updated });
  } catch (error) {
    console.error("DELETE /discussions/messages/:messageId failed", error);
    return res.status(500).json(apiErrorBody("Failed to delete message", null));
  }
});

async function loadReactionsForMessage(messageId) {
  return prisma.discussionMessageReaction.findMany({
    where: { messageId },
    include: { user: { select: { id: true, full_name: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
}

async function emitReactionSocket(messageId, event, payload) {
  const msg = await prisma.discussionMessage.findUnique({
    where: { id: messageId },
    select: { channelId: true, groupDmId: true },
  });
  if (!msg) return;
  const io = getIo();
  if (!io) return;
  if (msg.channelId) {
    io.to(`channel:${msg.channelId}`).emit(event, payload);
  }
  if (msg.groupDmId) {
    io.to(`groupdm:${msg.groupDmId}`).emit(event, payload);
  }
}

router.get("/messages/:messageId/reactions", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid messageId", null));
    }
    try {
      await assertMessageReactionAllowed(userId, messageId);
    } catch (e) {
      const code = e?.statusCode ?? 500;
      if (code === 404) return res.status(404).json(apiErrorBody(e.message, null));
      if (code === 403) return res.status(403).json(apiErrorBody(e.message, null));
      throw e;
    }
    const reactions = await loadReactionsForMessage(messageId);
    return res.json({ reactions });
  } catch (error) {
    console.error("GET /discussions/messages/:messageId/reactions failed", error);
    return res.status(500).json(apiErrorBody("Failed to list reactions", null));
  }
});

router.delete("/messages/:messageId/reactions/:emoji", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid messageId", null));
    }
    let emoji;
    try {
      emoji = decodeURIComponent(String(req.params.emoji ?? "")).trim();
    } catch {
      return res.status(400).json(apiErrorBody("Invalid emoji in path", null));
    }
    if (!emoji) {
      return res.status(400).json(apiErrorBody("emoji is required", null));
    }
    try {
      await assertMessageReactionAllowed(userId, messageId);
    } catch (e) {
      const code = e?.statusCode ?? 500;
      if (code === 404) return res.status(404).json(apiErrorBody(e.message, null));
      if (code === 403) return res.status(403).json(apiErrorBody(e.message, null));
      throw e;
    }
    await prisma.discussionMessageReaction.deleteMany({
      where: { messageId, userId, emoji },
    });
    const reactions = await loadReactionsForMessage(messageId);
    await emitReactionSocket(messageId, "reaction:update", {
      messageId,
      reactions,
      emoji,
      userId,
      action: "remove",
    });
    return res.json({ reactions });
  } catch (error) {
    console.error("DELETE /discussions/messages/:messageId/reactions/:emoji failed", error);
    return res.status(500).json(apiErrorBody("Failed to remove reaction", null));
  }
});

router.post("/messages/:messageId/reactions", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid messageId", null));
    }
    const parsed = reactionBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(apiErrorBody("Invalid request body", parsed.error.issues));
    }
    const emoji = parsed.data.emoji;
    try {
      await assertMessageReactionAllowed(userId, messageId);
    } catch (e) {
      const code = e?.statusCode ?? 500;
      if (code === 404) return res.status(404).json(apiErrorBody(e.message, null));
      if (code === 403) return res.status(403).json(apiErrorBody(e.message, null));
      throw e;
    }
    try {
      await prisma.discussionMessageReaction.create({
        data: { messageId, userId, emoji },
      });
    } catch (err) {
      if (err?.code === "P2002") {
        return res.status(409).json(apiErrorBody("Reaction already exists", null));
      }
      throw err;
    }
    const reactions = await loadReactionsForMessage(messageId);
    const targetMsg = await prisma.discussionMessage.findUnique({
      where: { id: messageId },
      select: { senderId: true, groupId: true, channelId: true },
    });
    const reactor = await prisma.user.findUnique({
      where: { id: userId },
      select: { full_name: true },
    });
    if (targetMsg && targetMsg.senderId !== userId) {
      await prisma.discussionNotification.create({
        data: {
          userId: targetMsg.senderId,
          groupId: targetMsg.groupId,
          messageId,
          type: "REACTION",
          payload: {
            groupId: targetMsg.groupId,
            channelId: targetMsg.channelId,
            messageId,
            reactorId: userId,
            reactorName: reactor?.full_name ?? null,
            emoji,
          },
        },
      });
    }
    await emitReactionSocket(messageId, "reaction:update", {
      messageId,
      reactions,
      emoji,
      userId,
      action: "add",
    });
    return res.status(201).json({ reactions });
  } catch (error) {
    console.error("POST /discussions/messages/:messageId/reactions failed", error);
    return res.status(500).json(apiErrorBody("Failed to add reaction", null));
  }
});

router.delete("/messages/:messageId/reactions", async (req, res) => {
  try {
    const userId = getCallerUserId(req);
    if (!userId) return res.status(401).json(apiErrorBody("Unauthorized", null));
    const messageId = Number(req.params.messageId);
    if (!Number.isInteger(messageId) || messageId <= 0) {
      return res.status(400).json(apiErrorBody("Invalid messageId", null));
    }
    const parsed = reactionBodySchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json(apiErrorBody("Invalid request body", parsed.error.issues));
    }
    const emoji = parsed.data.emoji;
    try {
      await assertMessageReactionAllowed(userId, messageId);
    } catch (e) {
      const code = e?.statusCode ?? 500;
      if (code === 404) return res.status(404).json(apiErrorBody(e.message, null));
      if (code === 403) return res.status(403).json(apiErrorBody(e.message, null));
      throw e;
    }
    await prisma.discussionMessageReaction.deleteMany({
      where: { messageId, userId, emoji },
    });
    const reactions = await loadReactionsForMessage(messageId);
    await emitReactionSocket(messageId, "reaction:update", {
      messageId,
      reactions,
      emoji,
      userId,
      action: "remove",
    });
    return res.json({ reactions });
  } catch (error) {
    console.error("DELETE /discussions/messages/:messageId/reactions failed", error);
    return res.status(500).json(apiErrorBody("Failed to remove reaction", null));
  }
});

export default router;
