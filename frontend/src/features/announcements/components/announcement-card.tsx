'use client';

import React, { memo, useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Icons } from '@/components/icons';
import { cn } from '@/lib/utils';
import { Announcement } from '../api/types';
import { AnnouncementHeader } from './announcement-header';
import { AnnouncementContent } from './announcement-content';
import { AnnouncementImages } from './announcement-images';

interface AnnouncementCardProps {
  announcement: Announcement;
  onMarkAsRead?: (id: number) => Promise<unknown>;
  canManage?: boolean;
  onEdit?: (announcement: Announcement) => void;
  onDelete?: (announcement: Announcement) => void;
  onTogglePin?: (announcement: Announcement) => void;
  readTrigger?: 'viewport' | 'click';
  onSnapshotUnreadBeforeRead?: () => void;
  onReadDiagnostic?: (id: number) => void;
  onLightboxDiagnostic?: () => void;
}

function priorityBarClass(priority: Announcement['priority'] | undefined) {
  switch (priority) {
    case 'urgent':
      return 'border-l-destructive bg-destructive/5';
    case 'important':
      return 'border-l-amber-500 bg-amber-500/[0.07] dark:bg-amber-500/10';
    default:
      return 'border-l-transparent';
  }
}

function AnnouncementCardBase({
  announcement,
  onMarkAsRead,
  canManage = false,
  onEdit,
  onDelete,
  onTogglePin,
  readTrigger = 'viewport',
  onSnapshotUnreadBeforeRead,
  onReadDiagnostic,
  onLightboxDiagnostic
}: AnnouncementCardProps) {
  const cardRef = useRef<HTMLDivElement | null>(null);
  const [isRead, setIsRead] = useState(Boolean(announcement.isRead));

  useEffect(() => {
    setIsRead(Boolean(announcement.isRead));
  }, [announcement.id, announcement.isRead]);

  useEffect(() => {
    if (readTrigger !== 'viewport' || !cardRef.current) return;
    if (isRead || !onMarkAsRead) return;

    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (!entry?.isIntersecting) return;
        void (async () => {
          try {
            onSnapshotUnreadBeforeRead?.();
            await onMarkAsRead(Number(announcement.id));
            setIsRead(true);
            onReadDiagnostic?.(Number(announcement.id));
          } catch {
            // Non-blocking read marker.
          }
        })();
      },
      { threshold: 0.5 }
    );

    observer.observe(cardRef.current);
    return () => observer.disconnect();
  }, [
    announcement.id,
    isRead,
    onMarkAsRead,
    onReadDiagnostic,
    onSnapshotUnreadBeforeRead,
    readTrigger
  ]);

  const onClickMarkRead = async () => {
    if (readTrigger !== 'click' || isRead || !onMarkAsRead) return;
    try {
      onSnapshotUnreadBeforeRead?.();
      await onMarkAsRead(Number(announcement.id));
      setIsRead(true);
      onReadDiagnostic?.(Number(announcement.id));
    } catch {
      // Non-blocking read marker.
    }
  };

  return (
    <div
      ref={cardRef}
      role='article'
      tabIndex={readTrigger === 'click' && !isRead ? 0 : undefined}
      className={cn(
        'w-full',
        readTrigger === 'click' &&
          !isRead &&
          'cursor-pointer rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2'
      )}
      onClick={() => void onClickMarkRead()}
      onKeyDown={
        readTrigger === 'click' && !isRead
          ? (e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                void onClickMarkRead();
              }
            }
          : undefined
      }
    >
      <Card
        className={cn(
          'gap-0 overflow-hidden border-border/80 py-0 shadow-sm transition-colors hover:border-border',
          'border-l-4',
          priorityBarClass(announcement.priority),
          !isRead && 'ring-1 ring-transparent hover:ring-border/80'
        )}
      >
        <CardContent className='space-y-3 p-4 sm:p-5'>
          <div className='flex items-start justify-between gap-2'>
            <AnnouncementHeader announcement={announcement} />
            {canManage && (
              <DropdownMenu modal={false}>
                <DropdownMenuTrigger asChild onClick={(e) => e.stopPropagation()}>
                  <Button variant='ghost' size='icon' className='size-8 shrink-0 rounded-full'>
                    <Icons.moreHorizontal className='size-4' />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align='end'>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      onTogglePin?.(announcement);
                    }}
                  >
                    {announcement.isPinned ? (
                      <>
                        <Icons.pinOff className='mr-2 size-4' />
                        Unpin
                      </>
                    ) : (
                      <>
                        <Icons.pin className='mr-2 size-4' />
                        Pin
                      </>
                    )}
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit?.(announcement);
                    }}
                  >
                    <Icons.edit className='mr-2 size-4' />
                    Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    className='text-destructive focus:text-destructive'
                    onClick={(e) => {
                      e.stopPropagation();
                      onDelete?.(announcement);
                    }}
                  >
                    <Icons.trash className='mr-2 size-4' />
                    Delete
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <div className='pl-[44px] sm:pl-[46px]'>
            <AnnouncementContent announcement={announcement} showTargetingDetails={canManage} />
            <AnnouncementImages
              announcement={announcement}
              onLightboxDiagnostic={onLightboxDiagnostic}
            />
            {(announcement.priority === 'urgent' || announcement.priority === 'important') && (
              <p className='pt-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground'>
                {announcement.priority === 'urgent' ? 'Urgent' : 'Important'}
              </p>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export const AnnouncementCard = memo(AnnouncementCardBase);
