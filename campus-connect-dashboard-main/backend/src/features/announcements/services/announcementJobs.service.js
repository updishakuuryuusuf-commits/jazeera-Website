import IORedis from "ioredis";
import { Queue } from "bullmq";
import { announcementLog } from "../announcementLogger.js";

/** @type {IORedis | null} */
let connection = null;

/** @type {Queue | null} */
let publishQueue = null;

/** @type {Queue | null} */
let expireQueue = null;

export function isAnnouncementSchedulerEnabled() {
  return process.env.ANNOUNCEMENTS_SCHEDULER === "on" && Boolean(process.env.REDIS_URL);
}

export function getBullConnection() {
  if (!isAnnouncementSchedulerEnabled()) return null;
  if (!connection) {
    connection = new IORedis(process.env.REDIS_URL, {
      maxRetriesPerRequest: null,
      enableReadyCheck: false,
    });
  }
  return connection;
}

export function getPublishQueue() {
  const conn = getBullConnection();
  if (!conn) return null;
  if (!publishQueue) {
    publishQueue = new Queue("announcement-publish", { connection: conn });
  }
  return publishQueue;
}

export function getExpireQueue() {
  const conn = getBullConnection();
  if (!conn) return null;
  if (!expireQueue) {
    expireQueue = new Queue("announcement-expire", { connection: conn });
  }
  return expireQueue;
}

/**
 * @param {import("@prisma/client").Announcement} announcement
 */
export async function enqueueAnnouncementJobs(announcement) {
  if (!isAnnouncementSchedulerEnabled()) return;
  const pubAt = announcement.publishedAt ? new Date(announcement.publishedAt).getTime() : null;
  const now = Date.now();
  try {
    if (announcement.status === "SCHEDULED" && pubAt && pubAt > now) {
      const q = getPublishQueue();
      if (q) {
        await q.add(
          "publish",
          { announcementId: announcement.id },
          { jobId: `publish:${announcement.id}`, delay: pubAt - now, removeOnComplete: true },
        );
        announcementLog("info", "announcement.job_publish_scheduled", {
          announcementId: announcement.id,
          delayMs: pubAt - now,
        });
      }
    }
    if (announcement.expiresAt) {
      const ex = new Date(announcement.expiresAt).getTime();
      if (ex > now) {
        const q = getExpireQueue();
        if (q) {
          await q.add(
            "expire",
            { announcementId: announcement.id },
            { jobId: `expire:${announcement.id}`, delay: ex - now, removeOnComplete: true },
          );
          announcementLog("info", "announcement.job_expire_scheduled", {
            announcementId: announcement.id,
            delayMs: ex - now,
          });
        }
      }
    }
  } catch (err) {
    announcementLog("warn", "announcement.job_enqueue_failed", {
      announcementId: announcement.id,
      message: err?.message ?? String(err),
    });
  }
}
