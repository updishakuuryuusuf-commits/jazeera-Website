'use client';

/**
 * @deprecated Prefer `AnnouncementCard` directly. This wrapper remains for
 * backwards compatibility with older call sites and demos.
 */
import { AnnouncementCard } from './announcement-card';
import type { Announcement } from '../api/types';

export interface PostCardProps {
  announcement: Announcement;
  /** Unused; kept for API compatibility. */
  index: number;
  onMarkAsRead?: (id: number) => Promise<unknown>;
  readTrigger?: 'viewport' | 'click';
  onSnapshotUnreadBeforeRead?: () => void;
  onReadDiagnostic?: (id: number) => void;
  onLightboxDiagnostic?: () => void;
}

export function PostCard({
  announcement,
  index: _index,
  onMarkAsRead,
  readTrigger,
  onSnapshotUnreadBeforeRead,
  onReadDiagnostic,
  onLightboxDiagnostic
}: PostCardProps) {
  return (
    <AnnouncementCard
      announcement={announcement}
      onMarkAsRead={onMarkAsRead}
      readTrigger={readTrigger}
      onSnapshotUnreadBeforeRead={onSnapshotUnreadBeforeRead}
      onReadDiagnostic={onReadDiagnostic}
      onLightboxDiagnostic={onLightboxDiagnostic}
    />
  );
}
