'use client';

import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@/lib/async-query';
import { formatDistanceToNow } from 'date-fns';
import { apiClient } from '@/lib/api-client';
import { Button } from '@/components/ui/button';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Sheet, SheetContent, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { Icons } from '@/components/icons';

const ACCENT = '#534AB7';

type NotificationRow = {
  id: number;
  type: string;
  readAt: string | null;
  createdAt: string;
  payload: Record<string, unknown>;
  display?: {
    channelHash?: string | null;
    snippet?: string | null;
    groupLabel?: string | null;
    messageSenderName?: string | null;
  };
};

type ChannelRow = {
  id: number;
  slug: string;
  name: string;
  legacyGroupId?: number | null;
};

type MutedGroupRow = {
  groupId: number;
  until: string | null;
};

function isMutedEntry(row: MutedGroupRow | undefined) {
  if (!row) return false;
  if (row.until == null) return true;
  return new Date(row.until).getTime() > Date.now();
}

function muteDescription(row: MutedGroupRow | undefined, muted: boolean) {
  if (!muted) return 'Not muted';
  if (!row || row.until == null) return 'Muted permanently';
  return `Until ${new Date(row.until).toLocaleString()}`;
}

function renderSnippetWithMentions(text: string) {
  const parts = text.split(/(@\w+|#\w+)/g);
  return (
    <>
      {parts.map((part, i) =>
        i % 2 === 1 ? (
          <span key={i} className='font-medium' style={{ color: ACCENT }}>
            {part}
          </span>
        ) : (
          <span key={i}>{part}</span>
        )
      )}
    </>
  );
}

function notificationTitle(n: NotificationRow): string {
  const p = n.payload || {};
  const sender =
    (p.senderName as string) ||
    (p.pinnedByName as string) ||
    (p.reactorName as string) ||
    n.display?.messageSenderName ||
    'Someone';
  const ch = n.display?.channelHash || (p.channelSlug ? `#${p.channelSlug}` : null);
  const channelRef = ch || n.display?.groupLabel || null;

  switch (n.type) {
    case 'MENTION':
      return `${sender} mentioned you${channelRef ? ` in ${channelRef}` : ''}`;
    case 'THREAD':
      return `${sender} replied in a thread you follow`;
    case 'REACTION':
      return `${sender} reacted ${p.emoji ?? ''} to your message`;
    case 'PIN':
      return `${sender} pinned a message${channelRef ? ` in ${channelRef}` : ''}`;
    case 'ADMIN_ANNOUNCEMENT':
      return 'Admin announcement';
    case 'MESSAGE':
    default:
      return `${sender} sent a message${channelRef ? ` in ${channelRef}` : ''}`;
  }
}

type MuteDuration = '1h' | '8h' | '1w' | 'perm';

function durationToUntilIso(d: MuteDuration): string | null {
  if (d === 'perm') return null;
  const now = Date.now();
  const ms =
    d === '1h' ? 3600000 : d === '8h' ? 8 * 3600000 : d === '1w' ? 7 * 24 * 3600000 : 3600000;
  return new Date(now + ms).toISOString();
}

export function DiscussionNotificationsPanel({
  open,
  onOpenChange,
  tone,
  serverId,
  channels,
  legacyGroupId,
  legacyGroupName
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  tone: 'hybrid' | 'legacy';
  serverId: number | null;
  channels: ChannelRow[];
  legacyGroupId: number | null;
  legacyGroupName?: string | null;
}) {
  const queryClient = useQueryClient();
  const [muteDuration, setMuteDuration] = useState<MuteDuration>('perm');

  const { data: notifData, isLoading } = useQuery<{ results: NotificationRow[] }>({
    queryKey: ['discussions', 'me-notifications'],
    queryFn: async () => apiClient('/discussions/me/notifications?limit=80'),
    enabled: open
  });

  const { data: mutedData } = useQuery<{ results: Array<MutedGroupRow & { group?: { name?: string } }> }>({
    queryKey: ['discussions', 'groups-muted'],
    queryFn: async () => apiClient('/discussions/me/groups/muted'),
    enabled: open
  });

  const mutedByGroupId = useMemo(() => {
    const m = new Map<number, MutedGroupRow>();
    for (const r of mutedData?.results ?? []) {
      m.set(r.groupId, { groupId: r.groupId, until: r.until });
    }
    return m;
  }, [mutedData]);

  const markReadMutation = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      apiClient('/discussions/me/notifications/read', { method: 'PATCH', body: JSON.stringify(body) }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discussions', 'me-notifications'] });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'unread-count'] });
    }
  });

  const muteMutation = useMutation({
    mutationFn: async ({ groupId, mute, until }: { groupId: number; mute: boolean; until: string | null }) => {
      if (!mute) {
        return apiClient(`/discussions/me/groups/${groupId}/mute`, { method: 'DELETE' });
      }
      return apiClient(`/discussions/me/groups/${groupId}/mute`, {
        method: 'POST',
        body: JSON.stringify({ until })
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discussions', 'groups-muted'] });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'group-detail'] });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'server'] });
    }
  });

  const rows = notifData?.results ?? [];
  const unread = rows.filter((r) => !r.readAt);
  const read = rows.filter((r) => r.readAt);

  const surfaceCard = tone === 'hybrid' ? 'border-border/80 bg-card/95' : 'border-zinc-700 bg-zinc-900/90';
  const metaClass = tone === 'hybrid' ? 'text-muted-foreground' : 'text-zinc-500';
  const typeAccent = tone === 'hybrid' ? 'font-medium' : 'font-medium text-violet-300';

  const muteRows = useMemo(() => {
    if (tone === 'hybrid' && serverId && channels.length > 0) {
      return channels.map((ch) => {
        const gid = ch.legacyGroupId ?? serverId;
        const row = mutedByGroupId.get(gid);
        return {
          key: `ch-${ch.id}`,
          label: `#${ch.slug}`,
          subtitle: ch.name,
          groupId: gid,
          muted: isMutedEntry(row),
          row
        };
      });
    }
    if (tone === 'legacy' && legacyGroupId) {
      const row = mutedByGroupId.get(legacyGroupId);
      return [
        {
          key: `legacy-${legacyGroupId}`,
          label: legacyGroupName || 'This channel',
          subtitle: legacyGroupName || '',
          groupId: legacyGroupId,
          muted: isMutedEntry(row),
          row
        }
      ];
    }
    return [];
  }, [tone, serverId, channels, legacyGroupId, legacyGroupName, mutedByGroupId]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        className={cn(
          'flex w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-3xl',
          tone === 'legacy' && 'border-zinc-800 bg-[#14141a] text-zinc-100'
        )}
      >
        <SheetHeader className='border-b border-border/60 px-5 py-4 text-left'>
          <div className='flex items-center justify-between gap-3'>
            <SheetTitle className='text-lg font-semibold'>Notifications</SheetTitle>
            <div className='flex items-center gap-2'>
              <Button
                type='button'
                variant='ghost'
                size='sm'
                className='h-8 text-xs'
                disabled={unread.length === 0 || markReadMutation.isPending}
                onClick={() => markReadMutation.mutate({ markAll: true })}
              >
                Mark all read
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='h-8 w-8'
                onClick={() => onOpenChange(false)}
              >
                <Icons.close className='h-4 w-4' />
              </Button>
            </div>
          </div>
        </SheetHeader>

        <div className='grid min-h-0 flex-1 md:grid-cols-[1fr_280px]'>
          <ScrollArea className='h-[min(78vh,640px)] md:h-[min(82vh,720px)]'>
            <div className='space-y-6 p-4 pr-3'>
              {isLoading ? (
                <p className={cn('text-sm', metaClass)}>Loading…</p>
              ) : rows.length === 0 ? (
                <div className='flex flex-col items-center justify-center py-16'>
                  <Icons.notification className={cn('mb-3 h-10 w-10', metaClass)} />
                  <p className={cn('text-sm', metaClass)}>No notifications yet</p>
                </div>
              ) : (
                <>
                  {unread.length > 0 ? (
                    <section>
                      <h3 className={cn('mb-2 text-[11px] font-semibold uppercase tracking-wide', metaClass)}>New</h3>
                      <div className='flex flex-col gap-2'>
                        {unread.map((n) => (
                          <button
                            key={n.id}
                            type='button'
                            className={cn(
                              'rounded-xl border p-3 text-left transition-colors hover:bg-muted/40',
                              surfaceCard,
                              !n.readAt && tone === 'hybrid' && 'border-primary/25 bg-primary/5',
                              !n.readAt && tone === 'legacy' && 'border-[#534AB7]/35 bg-white/[0.07]'
                            )}
                            onClick={() => {
                              if (!n.readAt) markReadMutation.mutate({ notificationIds: [n.id] });
                            }}
                          >
                            <div className='flex gap-3'>
                              <div
                                className={cn(
                                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                                  tone === 'hybrid' ? 'bg-muted text-foreground' : 'bg-zinc-800 text-zinc-200'
                                )}
                              >
                                {(notificationTitle(n).slice(0, 2) || '?').toUpperCase()}
                              </div>
                              <div className='min-w-0 flex-1'>
                                <p className='text-sm font-medium leading-snug text-foreground'>{notificationTitle(n)}</p>
                                {n.display?.snippet ? (
                                  <div
                                    className={cn(
                                      'mt-2 rounded-md px-2 py-1.5 text-[13px] leading-snug',
                                      tone === 'hybrid' ? 'bg-muted/80 text-foreground/90' : 'bg-black/30 text-zinc-200'
                                    )}
                                  >
                                    {renderSnippetWithMentions(n.display.snippet)}
                                  </div>
                                ) : null}
                                <p className={cn('mt-2 text-[11px]', metaClass)}>
                                  {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                                  <span className='mx-1'>·</span>
                                  <span className={typeAccent} style={{ color: n.type === 'MENTION' ? ACCENT : undefined }}>
                                    {n.type}
                                  </span>
                                  {n.display?.channelHash ? (
                                    <>
                                      <span className='mx-1'>·</span>
                                      <span>{n.display.channelHash}</span>
                                    </>
                                  ) : null}
                                </p>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}

                  {read.length > 0 ? (
                    <section>
                      <h3 className={cn('mb-2 text-[11px] font-semibold uppercase tracking-wide', metaClass)}>Earlier</h3>
                      <div className='flex flex-col gap-2 opacity-90'>
                        {read.map((n) => (
                          <button
                            key={n.id}
                            type='button'
                            className={cn('rounded-xl border p-3 text-left transition-colors hover:bg-muted/30', surfaceCard)}
                            onClick={() => markReadMutation.mutate({ notificationIds: [n.id] })}
                          >
                            <div className='flex gap-3'>
                              <div
                                className={cn(
                                  'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
                                  tone === 'hybrid' ? 'bg-muted/70 text-foreground' : 'bg-zinc-800/80 text-zinc-300'
                                )}
                              >
                                {(notificationTitle(n).slice(0, 2) || '?').toUpperCase()}
                              </div>
                              <div className='min-w-0 flex-1'>
                                <p className='text-sm font-medium leading-snug'>{notificationTitle(n)}</p>
                                <p className={cn('mt-2 text-[11px]', metaClass)}>
                                  {formatDistanceToNow(new Date(n.createdAt), { addSuffix: true })}
                                  {n.display?.channelHash ? (
                                    <>
                                      <span className='mx-1'>·</span>
                                      <span>{n.display.channelHash}</span>
                                    </>
                                  ) : null}
                                </p>
                              </div>
                            </div>
                          </button>
                        ))}
                      </div>
                    </section>
                  ) : null}
                </>
              )}
            </div>
          </ScrollArea>

          <aside
            className={cn(
              'flex flex-col gap-4 border-t border-border/60 p-4 md:border-l md:border-t-0',
              tone === 'legacy' && 'border-zinc-800 bg-zinc-950/50'
            )}
          >
            <div>
              <h3 className='mb-2 text-sm font-semibold'>Mute settings</h3>
              <p className={cn('mb-3 text-[11px] leading-snug', metaClass)}>
                Muted channels still store notifications; pop-ups are suppressed while muted or Do Not Disturb.
              </p>
              <div className='mb-3 flex flex-wrap gap-1.5'>
                {(
                  [
                    ['1h', '1 hour'],
                    ['8h', '8 hours'],
                    ['1w', '1 week'],
                    ['perm', 'Permanent']
                  ] as const
                ).map(([k, label]) => (
                  <Button
                    key={k}
                    type='button'
                    size='sm'
                    variant={muteDuration === k ? 'default' : 'outline'}
                    className={cn(
                      'h-7 rounded-full px-2.5 text-[11px]',
                      muteDuration === k && 'border-transparent text-white',
                      muteDuration === k && tone === 'hybrid'
                    )}
                    style={muteDuration === k ? { backgroundColor: ACCENT } : undefined}
                    onClick={() => setMuteDuration(k)}
                  >
                    {label}
                  </Button>
                ))}
              </div>
              <div className='flex flex-col gap-3'>
                {muteRows.map((mr) => (
                  <div
                    key={mr.key}
                    className={cn(
                      'flex items-start justify-between gap-3 rounded-lg border px-3 py-2.5',
                      tone === 'hybrid' ? 'border-border/70 bg-muted/20' : 'border-zinc-800 bg-zinc-900/60'
                    )}
                  >
                    <div className='min-w-0'>
                      <p className='truncate text-sm font-medium'>{mr.label}</p>
                      <p className={cn('text-[11px]', metaClass)}>{muteDescription(mr.row, mr.muted)}</p>
                    </div>
                    <Switch
                      checked={mr.muted}
                      disabled={muteMutation.isPending}
                      onCheckedChange={(checked) => {
                        const until = durationToUntilIso(muteDuration);
                        void muteMutation.mutateAsync({
                          groupId: mr.groupId,
                          mute: checked,
                          until: checked ? until : null
                        });
                      }}
                    />
                  </div>
                ))}
                {muteRows.length === 0 ? (
                  <p className={cn('text-xs', metaClass)}>Open a channel to manage mute.</p>
                ) : null}
              </div>
            </div>

            <div className={cn('mt-auto border-t border-border/50 pt-3', tone === 'legacy' && 'border-zinc-800')}>
              <h4 className='mb-2 text-[11px] font-semibold uppercase tracking-wide'>Notification types</h4>
              <table className='w-full text-[10px]'>
                <tbody className={cn(metaClass)}>
                  {[
                    ['MESSAGE', 'New message in group (not viewing).'],
                    ['MENTION', '@handle detected in message content.'],
                    ['REACTION', 'Someone reacted to your message.'],
                    ['THREAD', 'Reply in a thread you participated in.'],
                    ['PIN', 'Moderator pinned a message.'],
                    ['Muted', 'Stored; popup suppressed when channel muted.']
                  ].map(([k, desc]) => (
                    <tr key={k} className='align-top'>
                      <td className='py-1 pr-2 font-semibold text-foreground/90'>{k}</td>
                      <td className='py-1'>{desc}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </aside>
        </div>
      </SheetContent>
    </Sheet>
  );
}
