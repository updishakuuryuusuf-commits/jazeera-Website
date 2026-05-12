'use client';

import React, { useMemo, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Announcement } from '../api/types';
import { AnnouncementCard } from './announcement-card';
import { AnnouncementEmpty } from './empty';
import { AnnouncementError } from './announcement-error';
import { AnnouncementListSkeleton } from './skeleton';

interface AnnouncementFeedProps {
  announcements: Announcement[];
  isLoading: boolean;
  error: Error | null;
  onRetry: () => void;
  userRole?: string;
  unreadCount: number;
  canManage?: boolean;
  canCreate?: boolean;
  onOpenCreate: () => void;
  onEditAnnouncement?: (announcement: Announcement) => void;
  onDeleteAnnouncement?: (announcement: Announcement) => void;
  onTogglePinAnnouncement?: (announcement: Announcement) => void;
  onMarkAsRead?: (id: number) => Promise<unknown>;
  readTrigger?: 'viewport' | 'click';
  onSnapshotUnreadBeforeRead?: () => void;
  onReadDiagnostic?: (id: number) => void;
  onLightboxDiagnostic?: () => void;
}

const PAGE_SIZE = 10;

export function AnnouncementFeed({
  announcements,
  isLoading,
  error,
  onRetry,
  userRole,
  unreadCount,
  canManage = false,
  canCreate = false,
  onOpenCreate,
  onEditAnnouncement,
  onDeleteAnnouncement,
  onTogglePinAnnouncement,
  onMarkAsRead,
  readTrigger = 'viewport',
  onSnapshotUnreadBeforeRead,
  onReadDiagnostic,
  onLightboxDiagnostic
}: AnnouncementFeedProps) {
  const [currentFilter, setCurrentFilter] = useState<'all' | 'pinned'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('ALL');
  const [readFilter, setReadFilter] = useState<'ALL' | 'READ' | 'UNREAD'>('ALL');
  const [dateFilter, setDateFilter] = useState<'ALL' | '7D' | '30D'>('ALL');
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const locale = useMemo(() => {
    if (typeof window === 'undefined') return 'en';
    return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  }, []);
  const i18n =
    locale === 'ar'
      ? {
          all: 'الكل',
          pinned: 'مثبّت',
          search: 'بحث',
          create: 'إنشاء',
          role: 'الدور',
          readState: 'الحالة',
          date: 'التاريخ',
          read: 'مقروء',
          unread: 'غير مقروء',
          last7d: 'آخر 7 أيام',
          last30d: 'آخر 30 يوم'
        }
      : {
          all: 'All',
          pinned: 'Pinned',
          search: 'Search',
          create: 'Create',
          role: 'Role',
          readState: 'Read State',
          date: 'Date',
          read: 'Read',
          unread: 'Unread',
          last7d: 'Last 7 days',
          last30d: 'Last 30 days'
        };

  const filteredAnnouncements = useMemo(() => {
    return announcements.filter((announcement) => {
      if (currentFilter === 'pinned' && !announcement.isPinned) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q) {
        const textMatch =
          announcement.title?.toLowerCase().includes(q) ||
          announcement.content?.toLowerCase().includes(q);
        if (!textMatch) return false;
      }
      if (roleFilter !== 'ALL' && !(announcement.targetRoles ?? []).includes(roleFilter))
        return false;
      if (readFilter === 'READ' && !announcement.isRead) return false;
      if (readFilter === 'UNREAD' && announcement.isRead) return false;
      if (dateFilter !== 'ALL') {
        const ts = new Date(announcement.publishedAt || announcement.createdAt || 0).getTime();
        const days = dateFilter === '7D' ? 7 : 30;
        if (!Number.isFinite(ts) || Date.now() - ts > days * 24 * 60 * 60 * 1000) return false;
      }
      return true;
    });
  }, [announcements, currentFilter, searchQuery, roleFilter, readFilter, dateFilter]);

  const visibleAnnouncements = useMemo(
    () => filteredAnnouncements.slice(0, visibleCount),
    [filteredAnnouncements, visibleCount]
  );

  const pinnedCount = useMemo(
    () => announcements.filter((announcement) => announcement.isPinned).length,
    [announcements]
  );

  const tabClass = (active: boolean) =>
    [
      'relative flex-1 py-3 text-center text-sm font-medium transition-colors duration-200 ease-out',
      active
        ? 'text-neutral-950 dark:text-white'
        : 'text-neutral-500 hover:text-neutral-800 dark:text-neutral-500 dark:hover:text-neutral-300'
    ].join(' ');

  return (
    <div className='mx-auto flex w-full max-w-6xl flex-col gap-8 px-0 sm:px-4 lg:flex-row lg:items-start lg:gap-10'>
      <div className='mx-auto min-h-0 w-full max-w-2xl flex-1 overflow-hidden rounded-2xl border border-neutral-200/70 bg-white/90 shadow-[0_1px_0_rgba(0,0,0,0.04)] backdrop-blur-md transition-shadow duration-300 ease-out dark:border-neutral-800/80 dark:bg-black/90 dark:shadow-[0_1px_0_rgba(255,255,255,0.04)]'>
        <header className='sticky top-0 z-10 border-b border-neutral-100 bg-white/85 px-4 backdrop-blur-xl dark:border-neutral-800/80 dark:bg-black/80'>
          {canCreate && (
            <div className='flex justify-end py-3'>
              <Button
                type='button'
                onClick={onOpenCreate}
                className='h-9 rounded-full px-4 text-sm'
                aria-label={i18n.create}
              >
                <Plus className='mr-1 h-4 w-4' />
                {i18n.create}
              </Button>
            </div>
          )}
          <div className='flex h-[52px] items-center border-b border-neutral-100 dark:border-neutral-800/80'>
            <button
              type='button'
              className={tabClass(currentFilter === 'all')}
              onClick={() => setCurrentFilter('all')}
            >
              {i18n.all}
              {currentFilter === 'all' && (
                <span className='absolute bottom-0 left-1/2 h-0.5 w-14 -translate-x-1/2 rounded-full bg-neutral-900 dark:bg-white' />
              )}
            </button>
            <button
              type='button'
              className={tabClass(currentFilter === 'pinned')}
              onClick={() => setCurrentFilter('pinned')}
            >
              {i18n.pinned}
              {currentFilter === 'pinned' && (
                <span className='absolute bottom-0 left-1/2 h-0.5 w-14 -translate-x-1/2 rounded-full bg-neutral-900 dark:bg-white' />
              )}
            </button>
          </div>
          <div className='space-y-2 py-3'>
            <div className='relative'>
              <Search className='pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-neutral-400 dark:text-neutral-500' />
              <Input
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className='h-10 border-neutral-200/80 bg-neutral-50/80 pl-10 text-sm transition-[border-color,box-shadow] duration-200 ease-out placeholder:text-neutral-400 focus-visible:border-neutral-300 focus-visible:ring-neutral-200/60 dark:border-neutral-800 dark:bg-neutral-900/50 dark:focus-visible:border-neutral-600 dark:focus-visible:ring-neutral-700/40'
                placeholder={i18n.search}
                aria-label={i18n.search}
              />
            </div>
            {canManage && (
              <div className='grid grid-cols-1 gap-2 sm:grid-cols-3'>
                <select
                  value={roleFilter}
                  onChange={(e) => setRoleFilter(e.target.value)}
                  className='h-9 rounded-md border border-neutral-200 bg-white px-2 text-xs dark:border-neutral-700 dark:bg-neutral-900'
                  aria-label={i18n.role}
                >
                  <option value='ALL'>
                    {i18n.role}: {i18n.all}
                  </option>
                  {userRole ? <option value={userRole}>{userRole}</option> : null}
                  <option value='STUDENT'>STUDENT</option>
                  <option value='TEACHER'>LECTURER</option>
                  <option value='DEAN'>DEAN</option>
                  <option value='SUPER_ADMIN'>SUPER_ADMIN</option>
                </select>
                <select
                  value={readFilter}
                  onChange={(e) => setReadFilter(e.target.value as 'ALL' | 'READ' | 'UNREAD')}
                  className='h-9 rounded-md border border-neutral-200 bg-white px-2 text-xs dark:border-neutral-700 dark:bg-neutral-900'
                  aria-label={i18n.readState}
                >
                  <option value='ALL'>
                    {i18n.readState}: {i18n.all}
                  </option>
                  <option value='READ'>{i18n.read}</option>
                  <option value='UNREAD'>{i18n.unread}</option>
                </select>
                <select
                  value={dateFilter}
                  onChange={(e) => setDateFilter(e.target.value as 'ALL' | '7D' | '30D')}
                  className='h-9 rounded-md border border-neutral-200 bg-white px-2 text-xs dark:border-neutral-700 dark:bg-neutral-900'
                  aria-label={i18n.date}
                >
                  <option value='ALL'>
                    {i18n.date}: {i18n.all}
                  </option>
                  <option value='7D'>{i18n.last7d}</option>
                  <option value='30D'>{i18n.last30d}</option>
                </select>
              </div>
            )}
          </div>
        </header>

        {error ? (
          <div className='p-4'>
            <AnnouncementError error={error} onRetry={onRetry} />
          </div>
        ) : isLoading ? (
          <div className='p-4'>
            <AnnouncementListSkeleton />
          </div>
        ) : visibleAnnouncements.length > 0 ? (
          <>
            <div className='space-y-2 px-2 py-2 sm:px-3'>
              {visibleAnnouncements.map((announcement) => (
                <AnnouncementCard
                  key={announcement.id}
                  announcement={announcement}
                  canManage={canManage}
                  onEdit={onEditAnnouncement}
                  onDelete={onDeleteAnnouncement}
                  onTogglePin={onTogglePinAnnouncement}
                  onMarkAsRead={onMarkAsRead}
                  readTrigger={readTrigger}
                  onSnapshotUnreadBeforeRead={onSnapshotUnreadBeforeRead}
                  onReadDiagnostic={onReadDiagnostic}
                  onLightboxDiagnostic={onLightboxDiagnostic}
                />
              ))}
            </div>
            {visibleAnnouncements.length < filteredAnnouncements.length && (
              <div className='border-t border-neutral-100 px-4 py-3 dark:border-neutral-800/80'>
                <button
                  type='button'
                  className='w-full rounded-full py-2.5 text-sm font-medium text-neutral-600 transition-colors duration-200 ease-out hover:bg-neutral-100/90 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-900 dark:hover:text-neutral-100'
                  onClick={() => setVisibleCount((prev) => prev + PAGE_SIZE)}
                >
                  Show more
                </button>
              </div>
            )}
          </>
        ) : (
          <div className='p-4'>
            <AnnouncementEmpty
              hasFilters={currentFilter !== 'all' || Boolean(searchQuery)}
              onClearFilters={() => {
                setCurrentFilter('all');
                setSearchQuery('');
              }}
            />
          </div>
        )}
      </div>

      <aside className='mx-auto hidden w-full max-w-xs shrink-0 lg:mx-0 lg:block lg:max-w-[240px]'>
        <div className='sticky top-4 space-y-3'>
          <section className='rounded-2xl border border-neutral-200/70 bg-white/90 p-4 shadow-[0_1px_0_rgba(0,0,0,0.04)] backdrop-blur-md transition-shadow duration-300 dark:border-neutral-800/80 dark:bg-black/90'>
            <p className='text-xs font-medium uppercase tracking-wider text-neutral-500 dark:text-neutral-400'>
              Unread
            </p>
            <p className='mt-1 text-3xl font-semibold tabular-nums tracking-tight text-neutral-950 dark:text-white'>
              {unreadCount}
            </p>
          </section>
          <section className='rounded-2xl border border-neutral-200/70 bg-white/90 p-4 shadow-[0_1px_0_rgba(0,0,0,0.04)] backdrop-blur-md dark:border-neutral-800/80 dark:bg-black/90'>
            <p className='text-xs font-medium uppercase tracking-wider text-neutral-500 dark:text-neutral-400'>
              Pinned
            </p>
            <p className='mt-2 text-sm leading-relaxed text-neutral-600 dark:text-neutral-300'>
              {pinnedCount === 0
                ? 'No pinned posts right now.'
                : `${pinnedCount} pinned announcement${pinnedCount === 1 ? '' : 's'}`}
            </p>
          </section>
        </div>
      </aside>
    </div>
  );
}
