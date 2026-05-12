import { Worker, Queue } from "bullmq";
import { prisma } from "../db/prisma.js";
import { announcementLog } from "../features/announcements/announcementLogger.js";
import {
  emitAnnouncementRealtimeEvent,
  emitAnnouncementExpired,
} from "../features/announcements/services/announcementRealtime.service.js";
import {
  getBullConnection,
  isAnnouncementSchedulerEnabled,
} from "../features/announcements/services/announcementJobs.service.js";

/** @type {Worker[]} */
const workers = [];

export function startAnnouncementBullWorkers() {
  if (!isAnnouncementSchedulerEnabled()) {
    announcementLog("info", "announcement.bullmq_skipped", { reason: "scheduler_off_or_no_redis" });
    return async () => {};
  }
  const connection = getBullConnection();
  if (!connection) return async () => {};

  const publishWorker = new Worker(
    "announcement-publish",
    async (job) => {
      const announcementId = Number(job.data?.announcementId);
      if (!Number.isFinite(announcementId)) return;
      const row = await prisma.announcement.findUnique({ where: { id: announcementId } });
      if (!row || row.status !== "SCHEDULED") return;
      const updated = await prisma.announcement.update({
        where: { id: announcementId },
        data: { status: "PUBLISHED", version: { increment: 1 } },
      });
      await emitAnnouncementRealtimeEvent(updated);
      announcementLog("info", "announcement.worker_published", { announcementId });
    },
    { connection },
  );

  const expireWorker = new Worker(
    "announcement-expire",
    async (job) => {
      const announcementId = Number(job.data?.announcementId);
      if (!Number.isFinite(announcementId)) return;
      const row = await prisma.announcement.findUnique({ where: { id: announcementId } });
      if (!row) return;
      const updated = await prisma.announcement.update({
        where: { id: announcementId },
        data: { status: "EXPIRED", version: { increment: 1 } },
      });
      await emitAnnouncementExpired(updated);
      announcementLog("info", "announcement.worker_expired", { announcementId });
    },
    { connection },
  );

  const digestQueue = new Queue("announcement-email-digest", { connection });
  digestQueue
    .add("daily", {}, { repeat: { pattern: "0 7 * * *" }, removeOnComplete: true })
    .catch(() => {});

  const digestWorker = new Worker(
    "announcement-email-digest",
    async () => {
      announcementLog("info", "announcement.digest_tick", { note: "wire email provider (Resend/SES)" });
    },
    { connection },
  );

  workers.push(publishWorker, expireWorker, digestWorker);

  return async () => {
    await Promise.all(workers.map((w) => w.close()));
    workers.length = 0;
  };
}
