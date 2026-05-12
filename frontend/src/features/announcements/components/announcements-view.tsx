'use client';

import React, { useMemo, useState } from 'react';
import { useAuthStore } from '@/lib/auth-store';
import {
  useAnnouncements,
  useCreateAnnouncement,
  useDeleteAnnouncement,
  useMarkAsRead,
  useAnnouncementUnreadCount,
  useToggleAnnouncementPin,
  useUpdateAnnouncement
} from '../api/queries';
import { useAnnouncementSocket } from '../api/use-announcement-socket';
import {
  isAnnouncementDiagnosticsEnabled,
  useAnnouncementDiagnostics
} from '../diagnostics/use-announcement-diagnostics';
import { CreateDialog } from './create-dialog';
import { AnnouncementFeed } from './announcement-feed';
import type { Announcement, CreateAnnouncementDTO } from '../api/types';
import { toast } from 'sonner';

export function AnnouncementsView() {
  const { user } = useAuthStore();
  const diagnosticEnabled = useMemo(() => isAnnouncementDiagnosticsEnabled(), []);
  const { data: announcements = [], isLoading, error, refetch } = useAnnouncements();
  const { data: unreadData } = useAnnouncementUnreadCount();
  const createMutation = useCreateAnnouncement();
  const updateMutation = useUpdateAnnouncement();
  const deleteMutation = useDeleteAnnouncement();
  const togglePinMutation = useToggleAnnouncementPin();
  const markAsReadMutation = useMarkAsRead();

  const diagnostics = useAnnouncementDiagnostics({
    enabled: diagnosticEnabled,
    announcements,
    isLoading,
    error: error as Error | null,
    userRole: user?.role
  });

  useAnnouncementSocket({
    enabled: true,
    playSound: false,
    diagnostics: diagnostics.socketDiagnostics
  });

  const sourceAnnouncements = diagnosticEnabled ? diagnostics.safeAnnouncements : announcements;
  const unreadCount = unreadData?.unreadCount ?? 0;

  const [createOpen, setCreateOpen] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] = useState<Announcement | null>(null);
  const canManageAnnouncements = user?.role === 'DEAN' || user?.role === 'SUPER_ADMIN';

  const handleOpenCreate = () => {
    setEditingAnnouncement(null);
    setCreateOpen(true);
  };

  const handleEditAnnouncement = (announcement: Announcement) => {
    setEditingAnnouncement(announcement);
    setCreateOpen(true);
  };

  const handleDeleteAnnouncement = async (announcement: Announcement) => {
    if (!window.confirm('Delete this announcement?')) return;
    try {
      await deleteMutation.mutateAsync(Number(announcement.id));
    } catch {
      // Error toast is already handled in mutation onError.
    }
  };

  const handleTogglePinAnnouncement = async (announcement: Announcement) => {
    try {
      await togglePinMutation.mutateAsync(Number(announcement.id));
    } catch {
      // Error toast is already handled in mutation onError.
    }
  };

  const handleSubmitAnnouncement = async (data: CreateAnnouncementDTO | FormData) => {
    if (editingAnnouncement) {
      if (data instanceof FormData) {
        toast.error('Edit expects JSON payload');
        return;
      }
      await updateMutation.mutateAsync({ id: Number(editingAnnouncement.id), data });
      setEditingAnnouncement(null);
      return;
    }
    await createMutation.mutateAsync(data as any);
  };

  return (
    <div className='flex min-h-0 flex-1 bg-muted/25 p-3 sm:p-5 dark:bg-muted/10'>
      <div className='flex min-h-0 w-full flex-1 flex-col'>
        {diagnosticEnabled && (
          <div className='mb-4 rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-950'>
            Announcement diagnostics active (
            <code className='text-xs'>NEXT_PUBLIC_ANNOUNCEMENT_DIAGNOSTIC=true</code> or{' '}
            <code className='text-xs'>?announcementDiag=1</code>). Open the console for checks. Use{' '}
            <code className='text-xs'>window.__ANNOUNCEMENT_DIAG__</code> for API/socket simulations
            and <code className='text-xs'>printReport()</code>.
          </div>
        )}
        <AnnouncementFeed
          announcements={sourceAnnouncements}
          isLoading={isLoading}
          error={error as Error | null}
          onRetry={() => refetch()}
          userRole={user?.role}
          unreadCount={unreadCount}
          canCreate={canManageAnnouncements}
          canManage={canManageAnnouncements}
          onOpenCreate={handleOpenCreate}
          onEditAnnouncement={handleEditAnnouncement}
          onDeleteAnnouncement={handleDeleteAnnouncement}
          onTogglePinAnnouncement={handleTogglePinAnnouncement}
          onMarkAsRead={markAsReadMutation.mutateAsync}
          readTrigger={diagnosticEnabled ? 'click' : 'viewport'}
          onSnapshotUnreadBeforeRead={
            diagnosticEnabled ? diagnostics.snapshotUnreadBeforeRead : undefined
          }
          onReadDiagnostic={diagnosticEnabled ? diagnostics.onReadDiagnostic : undefined}
          onLightboxDiagnostic={diagnosticEnabled ? diagnostics.onLightboxDiagnostic : undefined}
        />
      </div>

      <CreateDialog
        open={createOpen}
        onOpenChange={(open) => {
          setCreateOpen(open);
          if (!open) setEditingAnnouncement(null);
        }}
        onSubmit={handleSubmitAnnouncement}
        editingAnnouncement={editingAnnouncement}
      />
    </div>
  );
}
