'use client';

import { apiClient } from '@/lib/api-client';
import { useQuery, useMutation, useQueryClient } from '@/lib/async-query';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { toast } from 'sonner';
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu';
import { Icons } from '@/components/icons';
import { io, type Socket } from 'socket.io-client';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/lib/auth-store';
import {
  formatDiscussionMessageBody,
  getDiscussionMessagePlaintext
} from '@/features/discussions/decode-web-e2e-ciphertext';
import { DiscussionMessageMarkdown } from '@/features/discussions/discussion-message-markdown';
import { DiscussionReactionPillRow } from '@/features/discussions/discussion-message-reactions';
import { DiscussionAttachmentCards } from '@/features/discussions/discussion-attachment-cards';
import { uploadDiscussionFile } from '@/features/discussions/discussion-upload';
import {
  DiscussionRichComposer,
  type DiscussionMentionMember
} from '@/features/discussions/discussion-rich-composer';
import { DiscussionNotificationsPanel } from '@/features/discussions/discussion-notifications-panel';
import {
  hasQaSlashCommand,
  isDiscussionQaStyleChannel
} from '@/features/discussions/discussion-qa';

export type DiscussionChatViewProps = {
  /** When set (e.g. from `/dashboard/chat/[serverId]/[channelId]`), selects this server/channel once hybrid data is ready. */
  routeServerId?: number;
  routeChannelId?: number;
};

type DiscussionServer = {
  id: number;
  name: string;
  scopeType: string;
  scopeId: number;
  kind: string;
  defaultChannelId: number | null;
  iconUrl?: string | null;
  description?: string | null;
  e2eeEnabled?: boolean;
  myMembershipRole?: string;
};

type DiscussionChannelCategoryRow = {
  id: number;
  serverId: number;
  systemKey: string;
  name: string;
  position: number;
  isSystem: boolean;
};

type DiscussionChannelRow = {
  id: number;
  serverId: number;
  categoryId?: number | null;
  name: string;
  slug: string;
  kind: string;
  isPrivate?: boolean;
  topic?: string | null;
  /** When set, mutes map to this legacy group; otherwise the server (group) id. */
  legacyGroupId?: number | null;
  /** Decimal string of permission bitmask from the server. */
  myPermissions?: string;
};

type LegacyGroupDetail = {
  id: number;
  groupKey: string;
  name: string;
  description: string | null;
  topic: string | null;
  scopeType: string;
  scopeId: number;
  memberCount: number;
  activePinCount: number;
  myRole: string;
  myCanPost: boolean;
  myCanModerate: boolean;
  mute: { muted: boolean; until: string | null };
  qaChannel?: boolean;
};

type DiscussionGroup = {
  groupId: number;
  groupKey: string;
  name: string;
  scopeType: 'FACULTY' | 'DEPARTMENT' | 'BATCH' | 'SECTION';
  scopeId: number;
  /** Owning faculty for workspace filtering (aligned with loadUserAnnouncementScope faculty ids). */
  contextFacultyId?: number | null;
  myRole: string;
  myCanPost: boolean;
  myCanModerate: boolean;
  e2eeEnabled?: boolean;
  e2eeCurrentKeyVersion?: number;
  e2eeRotationRequired?: boolean;
  unreadCount: number;
  lastMessage: {
    id: number;
    content: string | null;
    ciphertext?: string | null;
    messageType: string;
    createdAt: string;
    sender: { id: number; full_name: string } | null;
  } | null;
};

type ThreadPreview = {
  replyCount: number;
  lastReplyAt: string | null;
  previewSenders: Array<{ id: number; full_name: string }>;
};

type MessageReaction = {
  id: number;
  messageId: number;
  userId: number;
  emoji: string;
  createdAt?: string;
  user?: { id: number; full_name: string };
};

type DiscussionMessage = {
  id: number;
  groupId?: number | null;
  groupDmId?: number | null;
  channelId?: number | null;
  serverId?: number | null;
  senderId: number | null;
  content: string | null;
  ciphertext?: string | null;
  nonce?: string | null;
  keyVersion?: number | null;
  senderDeviceId?: string | null;
  messageType: string;
  createdAt: string;
  editedAt?: string | null;
  deletedAt?: string | null;
  parentMessageId?: number | null;
  isAcceptedAnswer?: boolean;
  isAnonymous?: boolean;
  senderResolved?: { id: number; full_name: string } | null;
  threadPreview?: ThreadPreview | null;
  sender?: { id: number; full_name: string } | null;
  attachments?: Array<{
    id: number;
    fileType: string;
    accessUrl?: string;
    url?: string;
    mimeType?: string;
    size?: number;
    isE2EE?: boolean;
  }>;
  reactions?: MessageReaction[];
};

type ChannelPinRow = {
  id: number;
  messageId: number;
  pinnedAt: string;
  message: {
    id: number;
    content: string | null;
    ciphertext?: string | null;
    messageType?: string;
    sender?: { id: number; full_name: string } | null;
  };
  pinnedBy?: { id: number; full_name: string } | null;
};

type GroupDmSummary = {
  id: number;
  name: string | null;
  iconUrl?: string | null;
  createdAt: string;
  memberCount: number;
  previewMembers: { id: number; full_name: string }[];
  lastMessage: {
    id: number;
    content: string | null;
    ciphertext?: string | null;
    messageType: string;
    createdAt: string;
    sender: { id: number; full_name: string } | null;
  } | null;
  myRole: string;
};

type GroupMessagesResponse = {
  results: DiscussionMessage[];
  meta: { nextCursor: string | null; hasMore: boolean };
};

type ChannelMessagesResponse = {
  results: DiscussionMessage[];
  nextCursor: string | null;
  hasMore: boolean;
  threadRoot?: number | null;
};

function getSocketUrl(): string {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  return apiUrl.endsWith('/api') ? apiUrl.slice(0, -4) : apiUrl;
}

const QUICK_REACTIONS = ['👍', '❤️', '😂', '🎉', '🔥'];

function formatTime(input?: string | null): string {
  if (!input) return '';
  try {
    return new Date(input).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch {
    return '';
  }
}

function calendarDayKey(iso?: string | null): string {
  if (!iso) return '';
  try {
    const d = new Date(iso);
    return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  } catch {
    return '';
  }
}

function formatDateSeparatorLabel(iso?: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleString([], {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  } catch {
    return '';
  }
}

function getInitials(name: string): string {
  const words = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return 'CH';
  return words
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('');
}

/** Workspace avatar: use faculty short code (e.g. FOCS) not personal name. */
function formatFileSizeBytes(n?: number | null): string {
  if (n == null || !Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function attachmentTypeLabel(fileType: string): string {
  const u = String(fileType || '').toUpperCase();
  if (u === 'IMAGE') return 'IMG';
  if (u === 'VIDEO') return 'VID';
  return 'FILE';
}

function initialsFromFacultyCode(code: string): string {
  const c = String(code || '')
    .replace(/[^a-zA-Z0-9]/g, '')
    .toUpperCase();
  if (c.length >= 2) return c.slice(0, 2);
  if (c.length === 1) return `${c}·`;
  return 'CC';
}

function mergeMessages(
  existing: DiscussionMessage[],
  incoming: DiscussionMessage[]
): DiscussionMessage[] {
  const map = new Map<string, DiscussionMessage>();
  for (const msg of [...existing, ...incoming]) {
    map.set(String(msg.id), msg);
  }
  return Array.from(map.values()).sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );
}

function bumpThreadPreviewForReply(
  prev: DiscussionMessage[],
  parentMessageId: number,
  incoming: DiscussionMessage
): DiscussionMessage[] {
  return prev.map((m) => {
    if (m.id !== parentMessageId) return m;
    const prevPreview = m.threadPreview;
    const prevSenders = prevPreview?.previewSenders ?? [];
    const sid = incoming.sender?.id;
    const merged =
      incoming.sender && sid != null
        ? [...prevSenders.filter((s) => s.id !== sid), { id: sid, full_name: incoming.sender.full_name }]
        : [...prevSenders];
    return {
      ...m,
      threadPreview: {
        replyCount: (prevPreview?.replyCount ?? 0) + 1,
        lastReplyAt: incoming.createdAt,
        previewSenders: merged.slice(-4)
      }
    };
  });
}

function attachmentDisplayName(url?: string | null): string {
  if (!url || typeof url !== 'string') return 'File';
  try {
    const seg = url.split('/').pop()?.split('?')[0] || '';
    return seg ? decodeURIComponent(seg) : 'File';
  } catch {
    return 'File';
  }
}

function unwrapSocketMessage(
  data: DiscussionMessage | { message?: DiscussionMessage }
): DiscussionMessage | null {
  if (data && typeof data === 'object' && 'message' in data && data.message) {
    return data.message as DiscussionMessage;
  }
  if (data && typeof data === 'object' && 'id' in data) {
    return data as DiscussionMessage;
  }
  return null;
}

type ReactionSummaryRow = {
  emoji: string;
  users: Array<{ userId: number; full_name?: string | null }>;
};

function summaryToReactions(
  messageId: number,
  summary: ReactionSummaryRow[] | undefined
): MessageReaction[] {
  const out: MessageReaction[] = [];
  if (!summary) return out;
  for (const row of summary) {
    for (const u of row.users) {
      out.push({
        id: 0,
        messageId,
        userId: u.userId,
        emoji: row.emoji,
        user: { id: u.userId, full_name: u.full_name ?? '' }
      });
    }
  }
  return out;
}

const CLUSTER_GAP_MS = 5 * 60 * 1000;

function startsNewMessageCluster(
  prev: DiscussionMessage | null,
  msg: DiscussionMessage,
  gapMs = CLUSTER_GAP_MS
): boolean {
  if (!prev) return true;
  if (Number(prev.senderId) !== Number(msg.senderId)) return true;
  try {
    const t1 = new Date(prev.createdAt).getTime();
    const t2 = new Date(msg.createdAt).getTime();
    return t2 - t1 > gapMs;
  } catch {
    return true;
  }
}

const TYPING_IDLE_MS = 3000;
const TYPING_REMOTE_TTL_MS = 3000;

function formatTypingIndicatorSentence(names: string[]): string {
  const n = names.length;
  if (n === 0) return '';
  if (n === 1) return `${names[0]} is typing…`;
  if (n === 2) return `${names[0]} and ${names[1]} are typing…`;
  if (n === 3) return `${names[0]}, ${names[1]} and ${names[2]} are typing…`;
  return `${names[0]}, ${names[1]} and ${n - 2} others are typing…`;
}

function TypingIndicatorBar({ names, tone }: { names: string[]; tone: 'hybrid' | 'legacy' }) {
  if (names.length === 0) return null;
  const sentence = formatTypingIndicatorSentence(names);
  const wrap =
    tone === 'hybrid'
      ? 'border-b border-border/50 bg-muted/15 text-muted-foreground'
      : 'border-b border-zinc-800/90 bg-zinc-950/80 text-zinc-500';
  const dot = tone === 'hybrid' ? 'bg-muted-foreground/70' : 'bg-zinc-400';
  return (
    <div
      className={`flex min-h-[28px] items-center gap-2.5 px-4 py-1.5 text-[11px] ${wrap}`}
      role='status'
      aria-live='polite'
    >
      <span className='inline-flex items-center gap-0.5 pt-0.5' aria-hidden>
        {[0, 1, 2].map((i) => (
          <span
            key={i}
            className={`inline-block h-1 w-1 rounded-full ${dot} motion-safe:animate-pulse`}
            style={{ animationDelay: `${i * 160}ms` }}
          />
        ))}
      </span>
      <span className={tone === 'hybrid' ? 'text-muted-foreground' : 'text-zinc-400'}>{sentence}</span>
    </div>
  );
}

const SCOPE_ORDER = ['FACULTY', 'DEPARTMENT', 'BATCH', 'SECTION'] as const;

function roleBadgeStyles(role: string): string {
  const r = String(role || '').toUpperCase();
  if (r === 'DEAN' || r === 'ADMIN') return 'bg-amber-500/20 text-amber-200 ring-1 ring-amber-500/40';
  if (r === 'LECTURER' || r === 'TEACHER' || r === 'ADVISOR' || r === 'TA' || r === 'HEAD')
    return 'bg-[#7c4dff]/25 text-violet-200 ring-1 ring-[#7c4dff]/45';
  if (r === 'STUDENT') return 'bg-emerald-500/20 text-emerald-200 ring-1 ring-emerald-500/35';
  return 'bg-zinc-600/50 text-zinc-200 ring-1 ring-zinc-500/40';
}

/** Role pill on hybrid message rows (Slack-like blues / greens on dark UI). */
function hybridMessageRoleBadgeClass(role: string): string {
  const r = String(role || '').toUpperCase();
  if (r === 'LECTURER' || r === 'HEAD' || r === 'ADVISOR' || r === 'TA' || r === 'DEAN' || r === 'ADMIN')
    return 'rounded-md bg-sky-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-sky-300 ring-1 ring-sky-500/35';
  if (r === 'STUDENT')
    return 'rounded-md bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-emerald-300 ring-1 ring-emerald-500/30';
  return 'rounded-md bg-muted px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground ring-1 ring-border';
}

const PERM_CHANNEL_ADMIN = BigInt(1) << BigInt(31);
const PERM_PIN_MESSAGES = BigInt(1) << BigInt(12);
const PERM_MANAGE_CHANNEL = BigInt(1) << BigInt(13);
const PERM_MANAGE_MESSAGES = BigInt(1) << BigInt(10);

function channelCanPinMessages(permStr?: string | null) {
  if (!permStr) return false;
  try {
    const mask = BigInt(permStr);
    const zero = BigInt(0);
    return (mask & PERM_CHANNEL_ADMIN) !== zero || (mask & PERM_PIN_MESSAGES) !== zero;
  } catch {
    return false;
  }
}

function channelCanManageChannel(permStr?: string | null) {
  if (!permStr) return false;
  try {
    const mask = BigInt(permStr);
    const zero = BigInt(0);
    return (mask & PERM_CHANNEL_ADMIN) !== zero || (mask & PERM_MANAGE_CHANNEL) !== zero;
  } catch {
    return false;
  }
}

function channelCanManageMessages(permStr?: string | null) {
  if (!permStr) return false;
  try {
    const mask = BigInt(permStr);
    const zero = BigInt(0);
    return (
      (mask & PERM_CHANNEL_ADMIN) !== zero ||
      (mask & PERM_MANAGE_MESSAGES) !== zero ||
      (mask & PERM_PIN_MESSAGES) !== zero
    );
  } catch {
    return false;
  }
}

export function DiscussionChatView({
  routeServerId,
  routeChannelId
}: DiscussionChatViewProps = {}) {
  const user = useAuthStore((s) => s.user);
  const router = useRouter();
  const queryClient = useQueryClient();
  const [groups, setGroups] = useState<DiscussionGroup[]>([]);
  const [selectedGroupId, setSelectedGroupId] = useState<number | null>(null);
  const [servers, setServers] = useState<DiscussionServer[]>([]);
  const [selectedServerId, setSelectedServerId] = useState<number | null>(null);
  const [channels, setChannels] = useState<DiscussionChannelRow[]>([]);
  const [channelCategories, setChannelCategories] = useState<DiscussionChannelCategoryRow[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<number | null>(null);
  const [hybridSidebarTab, setHybridSidebarTab] = useState<'channels' | 'group_dms'>('channels');
  const [selectedGroupDmId, setSelectedGroupDmId] = useState<number | null>(null);
  const [threadPanelRootId, setThreadPanelRootId] = useState<number | null>(null);
  const [threadMessages, setThreadMessages] = useState<DiscussionMessage[]>([]);
  const [threadCursor, setThreadCursor] = useState<string | null>(null);
  const [threadHasMore, setThreadHasMore] = useState(false);
  const [threadLoadingMore, setThreadLoadingMore] = useState(false);
  const [threadReplyMessage, setThreadReplyMessage] = useState('');
  const [legacyThreadRootId, setLegacyThreadRootId] = useState<number | null>(null);
  const [legacyThreadMessages, setLegacyThreadMessages] = useState<DiscussionMessage[]>([]);
  const [createGdmOpen, setCreateGdmOpen] = useState(false);
  const [gdmCandidateSearch, setGdmCandidateSearch] = useState('');
  const [gdmSelectedUserIds, setGdmSelectedUserIds] = useState<number[]>([]);
  const [gdmName, setGdmName] = useState('');
  const [messages, setMessages] = useState<DiscussionMessage[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [message, setMessage] = useState('');
  const [postAsQuestion, setPostAsQuestion] = useState(false);
  const [sendAnonymously, setSendAnonymously] = useState(false);
  const channelFileInputRef = useRef<HTMLInputElement | null>(null);
  const [channelUploads, setChannelUploads] = useState<
    Array<{ clientId: string; name: string; progress: number; abort: () => void }>
  >([]);
  const [stagedChannelFiles, setStagedChannelFiles] = useState<
    Array<{ clientId: string; attachmentId: number; name: string }>
  >([]);
  const [collapsedScopes, setCollapsedScopes] = useState<Record<string, boolean>>({});
  const [headerDrawer, setHeaderDrawer] = useState<'none' | 'search' | 'members' | 'pins'>('none');
  const [notificationPanelOpen, setNotificationPanelOpen] = useState(false);
  const [memberSearch, setMemberSearch] = useState('');
  const [feedSearch, setFeedSearch] = useState('');
  /** Faculty workspace from GET /discussions/me/workspaces (loadUserAnnouncementScope). */
  const [selectedWorkspaceFacultyId, setSelectedWorkspaceFacultyId] = useState<number | null>(null);
  const [search, setSearch] = useState('');
  const [channelSearch, setChannelSearch] = useState('');
  const [groupDmListSearch, setGroupDmListSearch] = useState('');
  const [editChannelOpen, setEditChannelOpen] = useState(false);
  const [editChannelName, setEditChannelName] = useState('');
  const [editChannelTopic, setEditChannelTopic] = useState('');
  const socketRef = useRef<Socket | null>(null);
  const selectedGroupRef = useRef<number | null>(null);
  const selectedChannelRef = useRef<number | null>(null);
  const selectedServerRef = useRef<number | null>(null);
  const lastJoinedChannelRef = useRef<number | null>(null);
  const lastJoinedGroupDmRef = useRef<number | null>(null);
  const hybridSidebarTabRef = useRef<'channels' | 'group_dms'>('channels');
  const selectedGroupDmRef = useRef<number | null>(null);
  const threadPanelRootIdRef = useRef<number | null>(null);
  const legacyThreadRootIdRef = useRef<number | null>(null);
  const localTypingStopTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const localTypingChannelStartedRef = useRef(false);
  const localTypingGroupStartedRef = useRef(false);
  const hybridMessagesScrollRef = useRef<HTMLDivElement | null>(null);
  const legacyMessagesScrollRef = useRef<HTMLDivElement | null>(null);
  const shouldScrollAfterSendRef = useRef(false);
  type RemoteTyperEntry = { name: string; hideTimer: ReturnType<typeof setTimeout> | null };
  const remoteTypersRef = useRef(new Map<number, RemoteTyperEntry>());
  const [remoteTypersTick, setRemoteTypersTick] = useState(0);
  const legacyMemberNamesMapRef = useRef(new Map<number, string>());
  const channelMemberNamesMapRef = useRef(new Map<number, string>());
  const hybridModeRef = useRef(false);

  useEffect(() => {
    hybridSidebarTabRef.current = hybridSidebarTab;
  }, [hybridSidebarTab]);
  useEffect(() => {
    selectedGroupDmRef.current = selectedGroupDmId;
  }, [selectedGroupDmId]);
  useEffect(() => {
    threadPanelRootIdRef.current = threadPanelRootId;
  }, [threadPanelRootId]);
  useEffect(() => {
    if (threadPanelRootId) setHeaderDrawer('none');
  }, [threadPanelRootId]);
  useEffect(() => {
    legacyThreadRootIdRef.current = legacyThreadRootId;
  }, [legacyThreadRootId]);

  const { data: serversData, isLoading: serversLoading } = useQuery<{ results: DiscussionServer[] }>({
    queryKey: ['discussions', 'servers'],
    queryFn: () => apiClient('/discussions/servers'),
    refetchInterval: 30000
  });

  const hybrid = (serversData?.results?.length ?? 0) > 0;
  hybridModeRef.current = hybrid;

  const routeAppliedRef = useRef(false);
  useEffect(() => {
    if (!hybrid || routeAppliedRef.current) return;
    const rs = routeServerId;
    const rc = routeChannelId;
    if (
      rs == null ||
      rc == null ||
      !Number.isFinite(Number(rs)) ||
      !Number.isFinite(Number(rc)) ||
      Number(rs) <= 0 ||
      Number(rc) <= 0
    ) {
      return;
    }
    if (!serversData?.results?.some((s) => Number(s.id) === Number(rs))) return;
    setSelectedServerId(Number(rs));
    setSelectedChannelId(Number(rc));
    setHybridSidebarTab('channels');
    routeAppliedRef.current = true;
  }, [hybrid, routeServerId, routeChannelId, serversData]);

  const { data: groupDmListData, isLoading: groupDmListLoading } = useQuery<{ results: GroupDmSummary[] }>({
    queryKey: ['discussions', 'group-dms'],
    queryFn: () => apiClient('/discussions/group-dms'),
    refetchInterval: 45000
  });

  const { data: unreadCountData } = useQuery<{
    globalUnread: number;
    byGroup: Array<{ groupId: number; unreadCount: number }>;
    byGroupDm: Array<{ groupDmId: number; unreadCount: number }>;
  }>({
    queryKey: ['discussions', 'unread-count'],
    queryFn: () => apiClient('/discussions/me/notifications/unread-count'),
    refetchInterval: 60000
  });

  const { data: gdmCandidatesData, isLoading: gdmCandidatesLoading } = useQuery<{
    results: { id: number; full_name: string; email: string }[];
  }>({
    queryKey: ['discussions', 'group-dm-candidates', gdmCandidateSearch],
    queryFn: () =>
      apiClient(`/discussions/group-dms/member-candidates?q=${encodeURIComponent(gdmCandidateSearch.trim())}`),
    enabled: hybrid && createGdmOpen
  });

  const { data: channelPinsData } = useQuery<{ results: ChannelPinRow[] }>({
    queryKey: ['discussions', 'channel-pins', selectedChannelId],
    queryFn: () => apiClient(`/discussions/channels/${selectedChannelId}/pins`),
    enabled: hybrid && hybridSidebarTab === 'channels' && !!selectedChannelId
  });

  const { data: channelMembersData } = useQuery<{
    results: Array<{
      userId: number;
      role: string;
      user: {
        id: number;
        full_name: string;
        email: string;
        number: string | null;
        status: string;
        role: string | null;
      } | null;
    }>;
  }>({
    queryKey: ['discussions', 'channel-members', selectedChannelId],
    queryFn: () => apiClient(`/discussions/channels/${selectedChannelId}/members`),
    enabled: hybrid && hybridSidebarTab === 'channels' && !!selectedChannelId
  });

  const { data: serverDetailData, isLoading: serverDetailLoading } = useQuery<{
    server: DiscussionServer & { e2eeCurrentKeyVersion?: number; e2eeRotationRequired?: boolean };
    categories: DiscussionChannelCategoryRow[];
    channels: DiscussionChannelRow[];
  }>({
    queryKey: ['discussions', 'server', selectedServerId],
    queryFn: () => apiClient(`/discussions/servers/${selectedServerId}`),
    enabled: hybrid && !!selectedServerId
  });

  const {
    data: groupsData,
    isLoading: groupsLoading,
    refetch: refetchGroups
  } = useQuery<{
    results: DiscussionGroup[];
  }>({
    queryKey: ['discussions', 'groups'],
    queryFn: () => apiClient('/discussions/me/groups'),
    enabled: !hybrid,
    refetchInterval: 20000
  });

  const { data: workspacesData } = useQuery<{
    faculties: Array<{ id: number; code: string; name: string }>;
    discussionCustomStatus: string | null;
  }>({
    queryKey: ['discussions', 'me-workspaces'],
    queryFn: () => apiClient('/discussions/me/workspaces'),
    enabled: true,
    refetchInterval: 60000
  });

  const updateDiscussionStatusMutation = useMutation({
    mutationFn: (status: string | null) =>
      apiClient<{ discussionCustomStatus: string | null }>('/discussions/me/status', {
        method: 'PATCH',
        body: JSON.stringify({ status })
      }),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['discussions', 'me-workspaces'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Could not update status');
    }
  });

  const { data: legacyPinsData, isLoading: legacyPinsLoading } = useQuery<{
    results: Array<{
      id: number;
      messageId: number;
      pinnedAt: string;
      pinnedBy?: { id: number; full_name: string } | null;
      message: DiscussionMessage | null;
    }>;
  }>({
    queryKey: ['discussions', 'legacy-pins', selectedGroupId],
    queryFn: () => apiClient(`/discussions/groups/${selectedGroupId}/pins`),
    enabled: !hybrid && !!selectedGroupId
  });

  const { data: legacyMembersData } = useQuery<{
    results: Array<{
      userId: number;
      role: string;
      canPost: boolean;
      canModerate: boolean;
      user: { id: number; full_name: string; email: string; number: string; status: string; role: string | null };
    }>;
  }>({
    queryKey: ['discussions', 'legacy-members', selectedGroupId],
    queryFn: () => apiClient(`/discussions/groups/${selectedGroupId}/members`),
    enabled: !hybrid && !!selectedGroupId
  });

  useEffect(() => {
    const m = new Map<number, string>();
    for (const r of legacyMembersData?.results ?? []) {
      m.set(Number(r.userId), String(r.user.full_name || '').trim() || `Member ${r.userId}`);
    }
    legacyMemberNamesMapRef.current = m;
  }, [legacyMembersData]);

  useEffect(() => {
    const m = new Map<number, string>();
    for (const r of channelMembersData?.results ?? []) {
      if (r.user) {
        m.set(Number(r.userId), String(r.user.full_name || '').trim() || `Member ${r.userId}`);
      }
    }
    channelMemberNamesMapRef.current = m;
  }, [channelMembersData]);

  const { data: legacyGroupDetail } = useQuery<LegacyGroupDetail>({
    queryKey: ['discussions', 'group-detail', selectedGroupId],
    queryFn: () => apiClient(`/discussions/groups/${selectedGroupId}`),
    enabled: !hybrid && selectedGroupId != null && selectedGroupDmId == null
  });

  const sendGroupMessageMutation = useMutation({
    mutationFn: async (payload: {
      groupId: number;
      content: string;
      parentMessageId?: number | null;
      messageType?: string;
      postAsQuestion?: boolean;
      isAnonymous?: boolean;
    }) =>
      apiClient<DiscussionMessage>(`/discussions/groups/${payload.groupId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: payload.content,
          messageType: payload.messageType ?? 'TEXT',
          postAsQuestion: payload.postAsQuestion ?? false,
          isAnonymous: payload.isAnonymous ?? false,
          attachmentIds: [],
          parentMessageId: payload.parentMessageId ?? null,
          e2e: {
            ciphertext: btoa(unescape(encodeURIComponent(payload.content))),
            nonce: `${Date.now()}`,
            keyVersion: 1,
            senderDeviceId: 'web-default'
          }
        })
      })
  });

  const sendChannelMessageMutation = useMutation({
    mutationFn: async (payload: {
      channelId: number;
      content: string;
      keyVersion: number;
      parentMessageId?: number | null;
      attachmentIds?: number[];
      messageType?: 'TEXT' | 'MEDIA' | 'QUESTION';
      postAsQuestion?: boolean;
      isAnonymous?: boolean;
    }) =>
      apiClient<{ message: DiscussionMessage }>(`/discussions/channels/${payload.channelId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          content: payload.content,
          messageType: payload.messageType ?? 'TEXT',
          postAsQuestion: payload.postAsQuestion ?? false,
          isAnonymous: payload.isAnonymous ?? false,
          attachmentIds: payload.attachmentIds ?? [],
          parentMessageId: payload.parentMessageId ?? null,
          e2e: {
            ciphertext: btoa(unescape(encodeURIComponent(payload.content))),
            nonce: `${Date.now()}`,
            keyVersion: payload.keyVersion,
            senderDeviceId: 'web-default'
          }
        })
      })
  });

  const markGroupReadMutation = useMutation({
    mutationFn: async (groupId: number) =>
      apiClient('/discussions/me/notifications/read', {
        method: 'PATCH',
        body: JSON.stringify({ groupId })
      })
  });

  const markGroupDmReadMutation = useMutation({
    mutationFn: async (groupDmId: number) =>
      apiClient('/discussions/me/notifications/read', {
        method: 'PATCH',
        body: JSON.stringify({ groupDmId })
      })
  });

  const createGroupDmMutation = useMutation({
    mutationFn: async (payload: { name?: string | null; memberUserIds: number[] }) =>
      apiClient<{ groupDm: { id: number } }>('/discussions/group-dms', {
        method: 'POST',
        body: JSON.stringify(payload)
      }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['discussions', 'group-dms'] });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'unread-count'] });
      setCreateGdmOpen(false);
      setGdmSelectedUserIds([]);
      setGdmName('');
      setGdmCandidateSearch('');
      const srv = queryClient.getQueryData<{ results: DiscussionServer[] }>(['discussions', 'servers']);
      if ((srv?.results?.length ?? 0) > 0) {
      setHybridSidebarTab('group_dms');
      }
      if (data?.groupDm?.id) {
        setSelectedGroupId(null);
        setSelectedGroupDmId(data.groupDm.id);
      }
    }
  });

  const updateChannelMutation = useMutation({
    mutationFn: async (payload: { channelId: number; name: string; topic: string | null }) =>
      apiClient(`/discussions/channels/${payload.channelId}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: payload.name, topic: payload.topic })
      }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['discussions', 'server', selectedServerId] });
      setEditChannelOpen(false);
      toast.success('Channel updated');
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : 'Failed to update channel');
    }
  });

  useEffect(() => {
    if (!serversData?.results) return;
    setServers(serversData.results);
    setSelectedServerId((prev) => prev ?? serversData.results[0]?.id ?? null);
  }, [serversData]);

  useEffect(() => {
    if (!hybrid || !serverDetailData) return;
    setChannels(serverDetailData.channels || []);
    setChannelCategories(serverDetailData.categories ?? []);
    const def = serverDetailData.server?.defaultChannelId;
    const first = serverDetailData.channels?.[0]?.id;
    setSelectedChannelId((prev) => {
      if (prev && serverDetailData.channels?.some((c) => c.id === prev)) return prev;
      return def ?? first ?? null;
    });
  }, [hybrid, serverDetailData]);

  useEffect(() => {
    if (!groupsData?.results || hybrid) return;
    setGroups(groupsData.results);
  }, [groupsData, hybrid]);

  useEffect(() => {
    if (hybrid) return;
    const fac = workspacesData?.faculties ?? [];
    setSelectedWorkspaceFacultyId((prev) => {
      if (prev != null && fac.some((f) => f.id === prev)) return prev;
      return fac[0]?.id ?? null;
    });
  }, [hybrid, workspacesData]);

  const selected = useMemo(
    () => (selectedGroupId != null ? groups.find((g) => g.groupId === selectedGroupId) ?? null : null),
    [groups, selectedGroupId]
  );

  const selectedServer = useMemo(
    () => servers.find((s) => s.id === selectedServerId) || servers[0] || null,
    [servers, selectedServerId]
  );

  const selectedChannel = useMemo(
    () => channels.find((c) => c.id === selectedChannelId) || null,
    [channels, selectedChannelId]
  );

  const hybridQaStyleChannel = useMemo(
    () =>
      isDiscussionQaStyleChannel(
        selectedServer?.name ?? '',
        selectedChannel?.name ?? '',
        selectedChannel?.slug
      ),
    [selectedServer?.name, selectedChannel?.name, selectedChannel?.slug]
  );

  useEffect(() => {
    setPostAsQuestion(false);
    setSendAnonymously(false);
  }, [selectedChannelId, selectedGroupId]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return groups;
    return groups.filter(
      (g) => g.name.toLowerCase().includes(q) || g.scopeType.toLowerCase().includes(q)
    );
  }, [groups, search]);

  const groupsInWorkspace = useMemo(() => {
    if (selectedWorkspaceFacultyId == null) return filteredGroups;
    return filteredGroups.filter(
      (g) =>
        g.contextFacultyId == null || Number(g.contextFacultyId) === Number(selectedWorkspaceFacultyId)
    );
  }, [filteredGroups, selectedWorkspaceFacultyId]);

  useEffect(() => {
    if (hybrid) return;
    if (selectedGroupDmId != null) return;
    const list = groupsInWorkspace;
    if (list.length === 0) {
      setSelectedGroupId(null);
      return;
    }
    setSelectedGroupId((prev) => {
      if (prev != null && list.some((g) => g.groupId === prev)) return prev;
      return list[0]!.groupId;
    });
  }, [hybrid, groupsInWorkspace, selectedGroupDmId]);

  const selectedFaculty = useMemo(
    () => workspacesData?.faculties?.find((f) => f.id === selectedWorkspaceFacultyId) ?? null,
    [workspacesData, selectedWorkspaceFacultyId]
  );

  const filteredChannels = useMemo(() => {
    const q = channelSearch.trim().toLowerCase();
    if (!q) return channels;
    return channels.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        c.slug.toLowerCase().includes(q) ||
        (c.topic && c.topic.toLowerCase().includes(q))
    );
  }, [channels, channelSearch]);

  /** Group hybrid channels by server category (FACULTY, DEPARTMENT, BATCH, …). */
  const hybridChannelSections = useMemo(() => {
    const chans = filteredChannels;
    const cats = [...channelCategories].sort((a, b) => a.position - b.position || a.id - b.id);
    const knownCatIds = new Set(cats.map((c) => c.id));
    const sections: { key: string; title: string; channels: DiscussionChannelRow[] }[] = [];
    for (const cat of cats) {
      const inCat = chans.filter((c) => Number(c.categoryId) === cat.id);
      if (inCat.length === 0) continue;
      sections.push({ key: `cat-${cat.id}`, title: cat.name, channels: inCat });
    }
    const ungrouped = chans.filter(
      (c) => c.categoryId == null || !knownCatIds.has(Number(c.categoryId))
    );
    if (ungrouped.length > 0) {
      sections.push({ key: 'ungrouped', title: 'Channels', channels: ungrouped });
    }
    if (sections.length === 0 && chans.length > 0) {
      sections.push({ key: 'all', title: 'Channels', channels: chans });
    }
    return sections;
  }, [filteredChannels, channelCategories]);

  async function loadGroupMessages(groupId: number, reset = true) {
    const nextCursor = reset ? null : cursor;
    const result = await apiClient<GroupMessagesResponse>(
      `/discussions/groups/${groupId}/messages?limit=50${nextCursor ? `&cursor=${encodeURIComponent(nextCursor)}` : ''}`
    );
    setMessages((prev) => (reset ? result.results : mergeMessages(result.results, prev)));
    setCursor(result.meta.nextCursor);
    setHasMore(result.meta.hasMore);
  }

  async function loadChannelMessages(channelId: number, reset = true) {
    const nextCursor = reset ? null : cursor;
    const result = await apiClient<ChannelMessagesResponse>(
      `/discussions/channels/${channelId}/messages?limit=50${nextCursor ? `&cursor=${encodeURIComponent(nextCursor)}` : ''}`
    );
    setMessages((prev) => (reset ? result.results : mergeMessages(result.results, prev)));
    setCursor(result.nextCursor);
    setHasMore(result.hasMore);
  }

  async function loadGroupDmMessages(groupDmId: number, reset = true) {
    const nextCursor = reset ? null : cursor;
    const result = await apiClient<ChannelMessagesResponse>(
      `/discussions/group-dms/${groupDmId}/messages?limit=50${nextCursor ? `&cursor=${encodeURIComponent(nextCursor)}` : ''}`
    );
    setMessages((prev) => (reset ? result.results : mergeMessages(result.results, prev)));
    setCursor(result.nextCursor);
    setHasMore(result.hasMore);
  }

  useEffect(() => {
    setLegacyThreadRootId(null);
    setLegacyThreadMessages([]);
  }, [selectedGroupId]);

  useEffect(() => {
    if (hybrid || legacyThreadRootId == null || selectedGroupId == null) {
      setLegacyThreadMessages([]);
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const result = await apiClient<GroupMessagesResponse>(
          `/discussions/groups/${selectedGroupId}/messages?limit=80&parentMessageId=${legacyThreadRootId}`
        );
        if (!cancelled) setLegacyThreadMessages(result.results);
      } catch {
        if (!cancelled) {
          setLegacyThreadMessages([]);
          toast.error('Could not load thread');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hybrid, selectedGroupId, legacyThreadRootId]);

  const groupDmRowsWithUnread = useMemo(() => {
    const rows = groupDmListData?.results ?? [];
    const unreadMap = new Map(
      (unreadCountData?.byGroupDm ?? []).map((x) => [x.groupDmId, x.unreadCount])
    );
    return rows.map((r) => ({
      ...r,
      unreadCount: unreadMap.get(r.id) ?? 0
    }));
  }, [groupDmListData, unreadCountData]);

  const filteredGroupDmRows = useMemo(() => {
    const q = groupDmListSearch.trim().toLowerCase();
    if (!q) return groupDmRowsWithUnread;
    return groupDmRowsWithUnread.filter((gdm) => {
      const label =
        gdm.name?.trim() ||
        gdm.previewMembers
          .map((m) => m.full_name.split(' ')[0])
          .filter(Boolean)
          .slice(0, 4)
          .join(', ') ||
        `Group (${gdm.memberCount})`;
      const preview = gdm.lastMessage
        ? formatDiscussionMessageBody(gdm.lastMessage)
        : 'No messages yet';
      const memberHaystack = gdm.previewMembers.map((m) => m.full_name.toLowerCase()).join(' ');
      return (
        label.toLowerCase().includes(q) ||
        preview.toLowerCase().includes(q) ||
        memberHaystack.includes(q)
      );
    });
  }, [groupDmRowsWithUnread, groupDmListSearch]);

  const selectedGroupDm = useMemo(
    () => groupDmRowsWithUnread.find((r) => r.id === selectedGroupDmId) ?? null,
    [groupDmRowsWithUnread, selectedGroupDmId]
  );

  const hybridComposerMentionMembers = useMemo((): DiscussionMentionMember[] => {
    const me = Number(user?.id);
    if (hybridSidebarTab === 'channels' && selectedChannelId) {
      return (channelMembersData?.results ?? [])
        .filter((r) => r.user && Number(r.userId) !== me)
        .map((r) => ({
          userId: Number(r.userId),
          role: r.role,
          user: {
            full_name: r.user!.full_name,
            email: r.user!.email,
            number: r.user!.number ?? null
          }
        }));
    }
    if (hybridSidebarTab === 'group_dms' && selectedGroupDm) {
      return (selectedGroupDm.previewMembers ?? [])
        .filter((m) => Number(m.id) !== me)
        .map((m) => ({
          userId: Number(m.id),
          role: 'MEMBER',
          user: { full_name: m.full_name, number: null }
        }));
    }
    return [];
  }, [
    hybridSidebarTab,
    selectedChannelId,
    channelMembersData,
    selectedGroupDm,
    user?.id
  ]);

  const legacyComposerMentionMembers = useMemo((): DiscussionMentionMember[] => {
    const me = Number(user?.id);
    return (legacyMembersData?.results ?? [])
      .filter((r) => r.user && Number(r.userId) !== me)
      .map((r) => ({
        userId: Number(r.userId),
        role: r.role,
        user: {
          full_name: r.user.full_name,
          email: r.user.email,
          number: r.user.number
        }
      }));
  }, [legacyMembersData, user?.id]);

  const legacyMainIsGdm = !hybrid && selectedGroupDmId != null;
  const legacyGdmTitle =
    selectedGroupDm?.name?.trim() ||
    selectedGroupDm?.previewMembers
      ?.map((m) => m.full_name.split(/\s+/)[0])
      .filter(Boolean)
      .slice(0, 4)
      .join(', ') ||
    (selectedGroupDm ? `Group (${selectedGroupDm.memberCount})` : '');

  const toggleReaction = async (messageId: number, emoji: string, reactions: MessageReaction[] | undefined) => {
    const mine = reactions?.find((r) => Number(r.userId) === Number(user?.id) && r.emoji === emoji);
    const applyReactions = (next: MessageReaction[]) => {
      setMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: next } : m)));
      setThreadMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: next } : m)));
      setLegacyThreadMessages((prev) => prev.map((m) => (m.id === messageId ? { ...m, reactions: next } : m)));
    };
    try {
      if (hybrid) {
      if (mine) {
          const res = await apiClient<{ reactions: MessageReaction[] }>(
            `/discussions/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`,
            { method: 'DELETE' }
          );
          applyReactions(res.reactions ?? []);
      } else {
          const res = await apiClient<{ reactions: MessageReaction[] }>(
            `/discussions/messages/${messageId}/reactions`,
            { method: 'POST', body: JSON.stringify({ emoji }) }
          );
          applyReactions(res.reactions ?? []);
        }
        return;
      }
      if (selectedGroupDmId) {
        if (mine) {
          const res = await apiClient<{ reactions: MessageReaction[] }>(
            `/discussions/messages/${messageId}/reactions/${encodeURIComponent(emoji)}`,
            { method: 'DELETE' }
          );
          applyReactions(res.reactions ?? []);
        } else {
          const res = await apiClient<{ reactions: MessageReaction[] }>(
            `/discussions/messages/${messageId}/reactions`,
            { method: 'POST', body: JSON.stringify({ emoji }) }
          );
          applyReactions(res.reactions ?? []);
        }
        return;
      }
      const gid = selectedGroupId;
      if (!gid) return;
      if (mine) {
        const res = await apiClient<{ summary?: ReactionSummaryRow[] }>(
          `/discussions/groups/${gid}/messages/${messageId}/reactions?emoji=${encodeURIComponent(emoji)}`,
          { method: 'DELETE' }
        );
        applyReactions(summaryToReactions(messageId, res.summary));
      } else {
        const res = await apiClient<{ summary?: ReactionSummaryRow[] }>(
          `/discussions/groups/${gid}/messages/${messageId}/reactions`,
          { method: 'POST', body: JSON.stringify({ emoji }) }
        );
        applyReactions(summaryToReactions(messageId, res.summary));
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Reaction failed');
    }
  };

  const pinChannelMessage = async (messageId: number) => {
    const cid = selectedChannelId;
    if (!cid) return;
    try {
      await apiClient(`/discussions/channels/${cid}/pins`, {
        method: 'POST',
        body: JSON.stringify({ messageId })
      });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'channel-pins', cid] });
      toast.success('Message pinned');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not pin');
    }
  };

  const unpinChannelMessage = async (messageId: number) => {
    const cid = selectedChannelId;
    if (!cid) return;
    try {
      await apiClient(`/discussions/channels/${cid}/pins/${messageId}`, { method: 'DELETE' });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'channel-pins', cid] });
      toast.success('Unpinned');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Could not unpin');
    }
  };

  const loadThreadPanel = useCallback(
    async (channelId: number, rootId: number, opts?: { cursor?: string | null; prepend?: boolean }) => {
      const { cursor: c, prepend } = opts ?? {};
      const q = new URLSearchParams({ limit: '40', threadRoot: String(rootId) });
      if (c) q.set('cursor', c);
      const result = await apiClient<ChannelMessagesResponse>(
        `/discussions/channels/${channelId}/messages?${q.toString()}`
      );
      if (prepend) {
        setThreadMessages((prev) => {
          const root = prev.find((m) => m.id === rootId);
          const rest = prev.filter((m) => m.id !== rootId);
          const combined = mergeMessages(result.results, rest);
          return root ? [root, ...combined] : combined;
        });
      } else {
        setThreadMessages(result.results);
      }
      setThreadCursor(result.nextCursor);
      setThreadHasMore(Boolean(result.hasMore));
    },
    []
  );

  useEffect(() => {
    if (!hybrid || hybridSidebarTab !== 'channels' || !selectedChannelId || !threadPanelRootId) {
      setThreadMessages([]);
      setThreadCursor(null);
      setThreadHasMore(false);
      setThreadReplyMessage('');
      return;
    }
    let cancelled = false;
    setThreadCursor(null);
    setThreadHasMore(false);
    (async () => {
      try {
        await loadThreadPanel(selectedChannelId, threadPanelRootId);
      } catch {
        if (!cancelled) {
          setThreadMessages([]);
          toast.error('Could not load thread');
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [hybrid, hybridSidebarTab, selectedChannelId, threadPanelRootId, loadThreadPanel]);

  const loadOlderThreadReplies = useCallback(async () => {
    const cid = selectedChannelId;
    const root = threadPanelRootId;
    if (!cid || !root || !threadCursor || !threadHasMore || threadLoadingMore) return;
    setThreadLoadingMore(true);
    try {
      await loadThreadPanel(cid, root, { cursor: threadCursor, prepend: true });
    } catch {
      toast.error('Could not load older replies');
    } finally {
      setThreadLoadingMore(false);
    }
  }, [
    selectedChannelId,
    threadPanelRootId,
    threadCursor,
    threadHasMore,
    threadLoadingMore,
    loadThreadPanel
  ]);

  const prevChannelForThreadRef = useRef<number | null>(null);
  useEffect(() => {
    if (prevChannelForThreadRef.current !== selectedChannelId) {
      setThreadPanelRootId(null);
      setThreadMessages([]);
      prevChannelForThreadRef.current = selectedChannelId;
    }
  }, [selectedChannelId]);

  useEffect(() => {
    if (hybrid && hybridSidebarTab !== 'channels') {
      setThreadPanelRootId(null);
      setThreadMessages([]);
    }
  }, [hybrid, hybridSidebarTab]);

  useEffect(() => {
    if (hybrid) {
      selectedGroupRef.current = null;
      selectedServerRef.current = selectedServerId;
      if (hybridSidebarTab === 'group_dms') {
        selectedChannelRef.current = null;
        const gdm = selectedGroupDmId;
        if (!gdm) {
          setMessages([]);
          setCursor(null);
          setHasMore(false);
          return;
        }
        void loadGroupDmMessages(gdm, true);
        void markGroupDmReadMutation.mutateAsync(gdm).catch(() => undefined);
        return;
      }
      selectedChannelRef.current = selectedChannelId;
      const cid = selectedChannelId;
      if (!cid) {
        setMessages([]);
        return;
      }
      void loadChannelMessages(cid, true);
      if (selectedServer?.id) {
        void markGroupReadMutation.mutateAsync(selectedServer.id).catch(() => undefined);
      }
      return;
    }
    if (selectedGroupDmId) {
      selectedGroupRef.current = null;
      selectedChannelRef.current = null;
      selectedServerRef.current = null;
      void loadGroupDmMessages(selectedGroupDmId, true);
      void markGroupDmReadMutation.mutateAsync(selectedGroupDmId).catch(() => undefined);
      return;
    }
    const gid = selected?.groupId ?? null;
    selectedGroupRef.current = gid;
    selectedChannelRef.current = null;
    selectedServerRef.current = null;
    if (!gid) return;
    void loadGroupMessages(gid, true);
    void markGroupReadMutation.mutateAsync(gid).catch(() => undefined);
  }, [
    hybrid,
    hybridSidebarTab,
    selected?.groupId,
    selectedChannelId,
    selectedGroupDmId,
    selectedServer?.id,
    selectedServerId
  ]);

  useEffect(() => {
    if (!hybrid || hybridSidebarTab !== 'group_dms') return;
    const rows = groupDmListData?.results ?? [];
    if (rows.length === 0) {
      setSelectedGroupDmId(null);
      return;
    }
    setSelectedGroupDmId((prev) => {
      if (prev && rows.some((r) => r.id === prev)) return prev;
      return rows[0]?.id ?? null;
    });
  }, [hybrid, hybridSidebarTab, groupDmListData]);

  useEffect(() => {
    if (!user) return;
    const socket =
      socketRef.current ??
      io(getSocketUrl(), {
        transports: ['websocket'],
        withCredentials: true,
        reconnection: true
      });
    socketRef.current = socket;

    const handleConnect = () => {
      if (hybrid) {
        if (hybridSidebarTabRef.current === 'group_dms') {
          const gdm = selectedGroupDmRef.current;
          if (gdm) socket.emit('groupdm:join', { groupDmId: gdm }, () => undefined);
        } else {
          const cid = selectedChannelRef.current;
          if (cid) socket.emit('channel:join', { channelId: cid }, () => undefined);
        }
      } else {
        const gdm = selectedGroupDmRef.current;
        if (gdm) {
          socket.emit('groupdm:join', { groupDmId: gdm }, () => undefined);
      } else {
        const gid = selectedGroupRef.current;
        if (gid) {
          socket.emit('join:group', { groupId: gid, deviceId: 'web-default', fromVersion: 0 });
          }
        }
      }
    };

    const handleMessageNew = (raw: DiscussionMessage | { message?: DiscussionMessage }) => {
      const incoming = unwrapSocketMessage(raw);
      if (!incoming?.id) return;
      if (hybrid) {
        if (hybridSidebarTabRef.current === 'group_dms') {
          const gdm = selectedGroupDmRef.current;
          if (incoming.groupDmId && Number(incoming.groupDmId) === gdm) {
            setMessages((prev) => mergeMessages(prev, [incoming]));
          }
          queryClient.invalidateQueries({ queryKey: ['discussions', 'group-dms'] });
          return;
        }
        const cid = selectedChannelRef.current;
        if (incoming.channelId && Number(incoming.channelId) === cid) {
          const pid =
            incoming.parentMessageId != null && Number.isFinite(Number(incoming.parentMessageId))
              ? Number(incoming.parentMessageId)
              : null;
          if (pid == null) {
          setMessages((prev) => mergeMessages(prev, [incoming]));
          } else {
            setMessages((prev) => bumpThreadPreviewForReply(prev, pid, incoming));
          }
          const tr = threadPanelRootIdRef.current;
          if (tr && Number(incoming.parentMessageId) === tr) {
            setThreadMessages((prev) => mergeMessages(prev, [incoming]));
          }
          void socket.emit('message:read', {
            channelId: cid,
            messageId: incoming.id,
            upToCreatedAt: incoming.createdAt
          });
        }
        return;
      }
      if (selectedGroupDmRef.current) {
        const gdm = selectedGroupDmRef.current;
        if (incoming.groupDmId && Number(incoming.groupDmId) === gdm) {
          setMessages((prev) => mergeMessages(prev, [incoming]));
        }
        queryClient.invalidateQueries({ queryKey: ['discussions', 'group-dms'] });
        queryClient.invalidateQueries({ queryKey: ['discussions', 'unread-count'] });
        return;
      }
      if (!incoming.groupId) return;
      if (incoming.groupId === selectedGroupRef.current) {
        const parentId =
          incoming.parentMessageId != null && Number.isFinite(Number(incoming.parentMessageId))
            ? Number(incoming.parentMessageId)
            : null;
        if (parentId == null) {
        setMessages((prev) => mergeMessages(prev, [incoming]));
        } else {
          setMessages((prev) => bumpThreadPreviewForReply(prev, parentId, incoming));
          if (legacyThreadRootIdRef.current === parentId) {
            setLegacyThreadMessages((prev) => mergeMessages(prev, [incoming]));
          }
        }
        void socket.emit('message:read', {
          groupId: incoming.groupId,
          messageId: incoming.id,
          upToCreatedAt: incoming.createdAt
        });
      }
      setGroups((prev) =>
        prev.map((g) =>
          g.groupId === incoming.groupId
            ? {
                ...g,
                lastMessage: {
                  id: incoming.id,
                  content: incoming.content,
                  ciphertext: incoming.ciphertext ?? null,
                  messageType: incoming.messageType,
                  createdAt: incoming.createdAt,
                  sender: incoming.sender ?? null
                },
                unreadCount:
                  incoming.groupId === selectedGroupRef.current ? 0 : (g.unreadCount || 0) + 1
              }
            : g
        )
      );
    };

    const handleNotificationNew = (payload: {
      senderName?: string;
      groupId?: number | null;
      channelId?: number;
      groupDmId?: number;
    }) => {
      void queryClient.invalidateQueries({ queryKey: ['discussions', 'me-notifications'] });
      if (hybrid) {
        if (payload?.channelId && payload.channelId === selectedChannelRef.current) return;
        if (
          payload?.groupDmId &&
          Number(payload.groupDmId) === selectedGroupDmRef.current &&
          hybridSidebarTabRef.current === 'group_dms'
        ) {
          return;
        }
      } else {
        if (
          payload?.groupDmId &&
          Number(payload.groupDmId) === selectedGroupDmRef.current
        ) {
          return;
        }
        if (payload?.groupId && payload.groupId === selectedGroupRef.current) return;
      }
      toast.message('New message', {
        description: payload?.senderName
          ? `From ${payload.senderName}`
          : 'You received a new message'
      });
    };

    const handleUnreadUpdate = (payload: {
      byGroup?: Array<{ groupId: number; unreadCount: number }>;
      byGroupDm?: Array<{ groupDmId: number; unreadCount: number }>;
    }) => {
      if (hybrid || (payload?.byGroupDm?.length ?? 0) > 0) {
        queryClient.invalidateQueries({ queryKey: ['discussions', 'unread-count'] });
      }
      const byGroup = payload?.byGroup ?? [];
      if (byGroup.length === 0) return;
      const unreadMap = new Map(byGroup.map((x) => [x.groupId, x.unreadCount]));
      setGroups((prev) =>
        prev.map((g) => ({
          ...g,
          unreadCount: unreadMap.has(g.groupId) ? unreadMap.get(g.groupId)! : g.unreadCount
        }))
      );
    };

    const handleReactionUpdate = (payload: {
      messageId?: number;
      reactions?: MessageReaction[];
      summary?: ReactionSummaryRow[];
      emoji?: string;
      userId?: number;
      action?: 'add' | 'remove';
    }) => {
      const mid = Number(payload?.messageId);
      if (!Number.isFinite(mid)) return;
      const nextReactions =
        payload.reactions ??
        (payload.summary ? summaryToReactions(mid, payload.summary) : []);
      setMessages((prev) => prev.map((m) => (m.id === mid ? { ...m, reactions: nextReactions } : m)));
      setThreadMessages((prev) => prev.map((m) => (m.id === mid ? { ...m, reactions: nextReactions } : m)));
      setLegacyThreadMessages((prev) => prev.map((m) => (m.id === mid ? { ...m, reactions: nextReactions } : m)));
    };

    const handleMessageEdited = (payload: {
      messageId?: number;
      content?: string | null;
      ciphertext?: string | null;
      nonce?: string | null;
      editedAt?: string;
    }) => {
      const mid = Number(payload?.messageId);
      if (!Number.isFinite(mid)) return;
      const patch = {
        content: payload.content ?? null,
        ciphertext: payload.ciphertext ?? null,
        nonce: payload.nonce ?? null,
        editedAt: payload.editedAt ?? new Date().toISOString()
      };
      setMessages((prev) => prev.map((m) => (m.id === mid ? { ...m, ...patch } : m)));
      setThreadMessages((prev) => prev.map((m) => (m.id === mid ? { ...m, ...patch } : m)));
      setLegacyThreadMessages((prev) => prev.map((m) => (m.id === mid ? { ...m, ...patch } : m)));
    };

    const handleMessageDeleted = (payload: { messageId?: number; deletedAt?: string }) => {
      const mid = Number(payload?.messageId);
      if (!Number.isFinite(mid)) return;
      const deletedAt = payload.deletedAt ?? new Date().toISOString();
      setMessages((prev) =>
        prev.map((m) =>
          m.id === mid
            ? {
                ...m,
                deletedAt,
                content: null,
                ciphertext: null,
                nonce: null
              }
            : m
        )
      );
      setThreadMessages((prev) =>
        prev.map((m) =>
          m.id === mid
            ? {
                ...m,
                deletedAt,
                content: null,
                ciphertext: null,
                nonce: null
              }
            : m
        )
      );
      setLegacyThreadMessages((prev) =>
        prev.map((m) =>
          m.id === mid
            ? {
                ...m,
                deletedAt,
                content: null,
                ciphertext: null,
                nonce: null
              }
            : m
        )
      );
    };

    const handleAcceptedAnswer = (payload: {
      groupId?: number;
      parentMessageId?: number;
      acceptedMessageId?: number | null;
    }) => {
      const gid = Number(payload?.groupId);
      const parentId = Number(payload?.parentMessageId);
      const winnerRaw = payload?.acceptedMessageId;
      const winnerId =
        winnerRaw != null && Number.isFinite(Number(winnerRaw)) ? Number(winnerRaw) : null;
      if (!Number.isFinite(gid) || !Number.isFinite(parentId)) return;

      if (hybrid) {
        if (gid !== selectedServerRef.current) return;
        const apply = (prev: DiscussionMessage[]) =>
          prev.map((m) => {
            if (Number(m.parentMessageId) !== parentId) return m;
            return { ...m, isAcceptedAnswer: winnerId != null && m.id === winnerId };
          });
        setMessages(apply);
        setThreadMessages(apply);
        return;
      }

      if (gid !== selectedGroupRef.current) return;
      setLegacyThreadMessages((prev) =>
        prev.map((m) => {
          if (Number(m.parentMessageId) !== parentId) return m;
          return { ...m, isAcceptedAnswer: winnerId != null && m.id === winnerId };
        })
      );
    };

    const handleGroupDmNew = () => {
      queryClient.invalidateQueries({ queryKey: ['discussions', 'group-dms'] });
    };

    const handleChannelPinsUpdate = () => {
      const cid = selectedChannelRef.current;
      if (cid) {
        queryClient.invalidateQueries({ queryKey: ['discussions', 'channel-pins', cid] });
      }
    };

    const handleTypingUpdate = (payload: {
      channelId?: number;
      groupId?: number;
      userId?: number;
      typing?: boolean;
      userName?: string | null;
    }) => {
      const myId = Number(user?.id);
      const uid = Number(payload?.userId);
      if (!Number.isFinite(uid) || (Number.isFinite(myId) && uid === myId)) return;

      const chId = Number(payload?.channelId);
      const grpId = Number(payload?.groupId);
      const hasChannel = Number.isFinite(chId) && chId > 0;

      if (hasChannel) {
        if (hybridSidebarTabRef.current !== 'channels') return;
        if (chId !== selectedChannelRef.current) return;
      } else {
        if (!Number.isFinite(grpId)) return;
        if (grpId !== selectedGroupRef.current) return;
        if (selectedGroupDmRef.current) return;
      }

      const fromPayload =
        typeof payload.userName === 'string' && payload.userName.trim() ? payload.userName.trim() : '';
      const fromMembers = hasChannel
        ? channelMemberNamesMapRef.current.get(uid) ?? ''
        : legacyMemberNamesMapRef.current.get(uid) ?? '';
      const name = fromPayload || fromMembers || `Member ${uid}`;

      if (payload.typing) {
        const prev = remoteTypersRef.current.get(uid);
        if (prev?.hideTimer) clearTimeout(prev.hideTimer);
        const hideTimer = setTimeout(() => {
          const cur = remoteTypersRef.current.get(uid);
          if (cur?.hideTimer === hideTimer) {
            remoteTypersRef.current.delete(uid);
            setRemoteTypersTick((x) => x + 1);
          }
        }, TYPING_REMOTE_TTL_MS);
        remoteTypersRef.current.set(uid, { name, hideTimer });
        setRemoteTypersTick((x) => x + 1);
      } else {
        const prev = remoteTypersRef.current.get(uid);
        if (prev?.hideTimer) clearTimeout(prev.hideTimer);
        remoteTypersRef.current.delete(uid);
        setRemoteTypersTick((x) => x + 1);
      }
    };

    socket.on('connect', handleConnect);
    socket.on('message:new', handleMessageNew);
    socket.on('discussion:message:new', handleMessageNew);
    socket.on('groupdm:message:new', handleMessageNew);
    socket.on('notification:new', handleNotificationNew);
    socket.on('unread:update', handleUnreadUpdate);
    socket.on('reaction:update', handleReactionUpdate);
    socket.on('message:edited', handleMessageEdited);
    socket.on('message:deleted', handleMessageDeleted);
    socket.on('groupdm:new', handleGroupDmNew);
    socket.on('channel:pins:update', handleChannelPinsUpdate);
    socket.on('message:accepted-answer', handleAcceptedAnswer);
    socket.on('typing:update', handleTypingUpdate);

    const pingId = window.setInterval(() => {
      socket.emit('presence:ping', {
        activeGroupId: hybrid ? selectedServerRef.current : selectedGroupRef.current,
        activeChannelId: hybrid ? selectedChannelRef.current : undefined,
        activeGroupDmId: hybrid
          ? hybridSidebarTabRef.current === 'group_dms'
            ? selectedGroupDmRef.current ?? undefined
            : undefined
          : selectedGroupDmRef.current ?? undefined
      });
    }, 60000);

    return () => {
      window.clearInterval(pingId);
      socket.off('connect', handleConnect);
      socket.off('message:new', handleMessageNew);
      socket.off('discussion:message:new', handleMessageNew);
      socket.off('groupdm:message:new', handleMessageNew);
      socket.off('notification:new', handleNotificationNew);
      socket.off('unread:update', handleUnreadUpdate);
      socket.off('reaction:update', handleReactionUpdate);
      socket.off('message:edited', handleMessageEdited);
      socket.off('message:deleted', handleMessageDeleted);
      socket.off('groupdm:new', handleGroupDmNew);
      socket.off('channel:pins:update', handleChannelPinsUpdate);
      socket.off('message:accepted-answer', handleAcceptedAnswer);
      socket.off('typing:update', handleTypingUpdate);
      for (const v of remoteTypersRef.current.values()) {
        if (v.hideTimer) clearTimeout(v.hideTimer);
      }
      remoteTypersRef.current.clear();
      setRemoteTypersTick((x) => x + 1);
    };
  }, [user, hybrid, queryClient]);

  useEffect(() => {
    const socket = socketRef.current;
    if (!socket) return;
    if (hybrid) {
      if (hybridSidebarTab === 'group_dms') {
        const prevCh = lastJoinedChannelRef.current;
        if (prevCh != null) {
          socket.emit('channel:leave', { channelId: prevCh });
          lastJoinedChannelRef.current = null;
        }
        const prevGdm = lastJoinedGroupDmRef.current;
        const gdm = selectedGroupDmId;
        if (prevGdm != null && prevGdm !== gdm) {
          socket.emit('groupdm:leave', { groupDmId: prevGdm });
        }
        if (gdm) {
          socket.emit('groupdm:join', { groupDmId: gdm }, () => undefined);
          lastJoinedGroupDmRef.current = gdm;
        } else {
          lastJoinedGroupDmRef.current = null;
        }
        return;
      }
      const prevGdm = lastJoinedGroupDmRef.current;
      if (prevGdm != null) {
        socket.emit('groupdm:leave', { groupDmId: prevGdm });
        lastJoinedGroupDmRef.current = null;
      }
      const prev = lastJoinedChannelRef.current;
      const cid = selectedChannelId;
      if (prev != null && prev !== cid) {
        socket.emit('channel:leave', { channelId: prev });
      }
      if (cid) {
        socket.emit('channel:join', { channelId: cid }, () => undefined);
        lastJoinedChannelRef.current = cid;
      } else {
        lastJoinedChannelRef.current = null;
      }
      return;
    }
    const prevGdmLegacy = lastJoinedGroupDmRef.current;
    if (selectedGroupDmId) {
      if (prevGdmLegacy != null && prevGdmLegacy !== selectedGroupDmId) {
        socket.emit('groupdm:leave', { groupDmId: prevGdmLegacy });
      }
      socket.emit('groupdm:join', { groupDmId: selectedGroupDmId }, () => undefined);
      lastJoinedGroupDmRef.current = selectedGroupDmId;
      return;
    }
    if (prevGdmLegacy != null) {
      socket.emit('groupdm:leave', { groupDmId: prevGdmLegacy });
      lastJoinedGroupDmRef.current = null;
    }
    if (!selected?.groupId) return;
    socket.emit('join:group', {
      groupId: selected.groupId,
      deviceId: 'web-default',
      fromVersion: 0
    });
  }, [hybrid, hybridSidebarTab, selected?.groupId, selectedChannelId, selectedGroupDmId]);

  useEffect(() => {
    setChannelUploads([]);
    setStagedChannelFiles([]);
  }, [selectedChannelId]);

  const displayMessages = useMemo(() => {
    if (hybrid && hybridSidebarTab === 'channels') {
      return messages.filter((m) => m.parentMessageId == null);
    }
    return messages;
  }, [hybrid, hybridSidebarTab, messages]);

  const acceptedAnswerByRootId = useMemo(() => {
    const m = new Map<number, DiscussionMessage>();
    for (const x of messages) {
      if (x.parentMessageId && x.isAcceptedAnswer) {
        m.set(Number(x.parentMessageId), x);
      }
    }
    return m;
  }, [messages]);

  const pinnedMessageIds = useMemo(
    () => new Set((channelPinsData?.results ?? []).map((p) => p.messageId)),
    [channelPinsData]
  );

  const firstHybridPinBannerText = useMemo(() => {
    const rows = channelPinsData?.results ?? [];
    const first = rows[0];
    if (!first?.message) {
      return rows.length > 0 ? 'Pinned message' : '';
    }
    const line = formatDiscussionMessageBody(first.message).trim();
    if (!line) return 'Pinned message';
    const max = 140;
    return line.length > max ? `${line.slice(0, max)}…` : line;
  }, [channelPinsData]);

  const hybridRoleByUserId = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of channelMembersData?.results ?? []) {
      if (r.user) map.set(Number(r.userId), String(r.role || 'MEMBER'));
    }
    return map;
  }, [channelMembersData]);

  const hybridFilteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const rows = channelMembersData?.results ?? [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.user &&
        (r.user.full_name.toLowerCase().includes(q) ||
          r.user.email.toLowerCase().includes(q) ||
          String(r.user.number || '')
            .toLowerCase()
            .includes(q))
    );
  }, [channelMembersData, memberSearch]);

  const canPinInChannel = channelCanPinMessages(selectedChannel?.myPermissions);
  const canManageChannel = channelCanManageChannel(selectedChannel?.myPermissions);

  const threadPanelSubtitle = useMemo(() => {
    if (!threadPanelRootId) return null;
    const root = threadMessages.find((m) => m.id === threadPanelRootId);
    const t = (getDiscussionMessagePlaintext(root ?? {}) ?? '').trim();
    if (!t) return 'Thread';
    return t.length > 100 ? `${t.slice(0, 100)}…` : t;
  }, [threadPanelRootId, threadMessages]);

  const clearLocalTypingStopTimer = () => {
    if (localTypingStopTimerRef.current) {
      clearTimeout(localTypingStopTimerRef.current);
      localTypingStopTimerRef.current = null;
    }
  };

  const stopLocalTypingPulse = () => {
    clearLocalTypingStopTimer();
    const socket = socketRef.current;
    if (!socket?.connected) return;
    const cid = selectedChannelRef.current;
    const gid = selectedGroupRef.current;
    if (localTypingChannelStartedRef.current && cid) {
      socket.emit('typing:stop', { channelId: cid }, () => undefined);
      localTypingChannelStartedRef.current = false;
    }
    if (localTypingGroupStartedRef.current && gid) {
      socket.emit('typing:stop', { groupId: gid }, () => undefined);
      localTypingGroupStartedRef.current = false;
    }
  };

  const pulseComposerTyping = (raw: string) => {
    const hasText = raw.trim().length > 0;
    if (!hasText) {
      stopLocalTypingPulse();
      return;
    }
    const socket = socketRef.current;
    if (!socket?.connected) return;

    if (hybridModeRef.current) {
      if (hybridSidebarTabRef.current === 'group_dms') return;
      const cid = selectedChannelRef.current;
      if (!cid) return;
      if (!localTypingChannelStartedRef.current) {
        socket.emit('typing:start', { channelId: cid }, () => undefined);
        localTypingChannelStartedRef.current = true;
      }
    } else {
      if (selectedGroupDmRef.current) return;
      const gid = selectedGroupRef.current;
      if (!gid) return;
      if (!localTypingGroupStartedRef.current) {
        socket.emit('typing:start', { groupId: gid }, () => undefined);
        localTypingGroupStartedRef.current = true;
      }
    }

    clearLocalTypingStopTimer();
    localTypingStopTimerRef.current = setTimeout(() => {
      localTypingStopTimerRef.current = null;
      stopLocalTypingPulse();
    }, TYPING_IDLE_MS);
  };

  const scrollMainMessagesToBottom = useCallback(() => {
    const el = hybrid ? hybridMessagesScrollRef.current : legacyMessagesScrollRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [hybrid]);

  useEffect(() => {
    if (!shouldScrollAfterSendRef.current) return;
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        scrollMainMessagesToBottom();
        shouldScrollAfterSendRef.current = false;
      });
    });
  }, [messages, scrollMainMessagesToBottom]);

  const typingIndicatorNames = useMemo(() => {
    void remoteTypersTick;
    const names = [...remoteTypersRef.current.values()]
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
    return names;
  }, [remoteTypersTick]);

  useEffect(() => {
    stopLocalTypingPulse();
    for (const v of remoteTypersRef.current.values()) {
      if (v.hideTimer) clearTimeout(v.hideTimer);
    }
    remoteTypersRef.current.clear();
    setRemoteTypersTick((n) => n + 1);
    // Intentionally only reset when the active conversation target changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- stopLocalTypingPulse is stable via refs
  }, [selectedChannelId, selectedGroupId, selectedGroupDmId, hybridSidebarTab]);

  const maxBytesForMime = (mime: string) => {
    const m = mime || '';
    if (m.startsWith('image/')) return 10 * 1024 * 1024;
    if (m.startsWith('video/')) return 100 * 1024 * 1024;
    return 25 * 1024 * 1024;
  };

  const enqueueChannelUploads = useCallback(
    (fileList: FileList | File[]) => {
      const cid = selectedChannelId;
      if (!cid || !hybrid || hybridSidebarTab !== 'channels') return;
      const kv = serverDetailData?.server?.e2eeCurrentKeyVersion ?? 1;
      const e2ee = serverDetailData?.server?.e2eeEnabled !== false;
      const files = Array.from(fileList);
      for (const file of files) {
        const max = maxBytesForMime(file.type || 'application/octet-stream');
        if (file.size > max) {
          toast.error(`${file.name} exceeds the size limit for this file type.`);
          continue;
        }
        const clientId =
          typeof crypto !== 'undefined' && crypto.randomUUID
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random()}`;
        const { promise, abort } = uploadDiscussionFile({
          file,
          channelId: cid,
          keyVersion: kv,
          requireE2eeMetadata: e2ee,
          onProgress: (p) => {
            setChannelUploads((prev) =>
              prev.map((r) => (r.clientId === clientId ? { ...r, progress: p } : r))
            );
          }
        });
        setChannelUploads((prev) => [...prev, { clientId, name: file.name, progress: 0, abort }]);
        promise
          .then((res) => {
            setStagedChannelFiles((prev) => [
              ...prev,
              { clientId, attachmentId: res.id, name: file.name }
            ]);
            setChannelUploads((prev) => prev.filter((r) => r.clientId !== clientId));
          })
          .catch((err: Error) => {
            if (err.message === 'Upload cancelled') {
              setChannelUploads((prev) => prev.filter((r) => r.clientId !== clientId));
              return;
            }
            toast.error(err?.message || 'Upload failed');
            setChannelUploads((prev) => prev.filter((r) => r.clientId !== clientId));
          });
      }
    },
    [hybrid, hybridSidebarTab, selectedChannelId, serverDetailData?.server?.e2eeCurrentKeyVersion, serverDetailData?.server?.e2eeEnabled]
  );

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    stopLocalTypingPulse();
    const isHybridChannelThreadReply =
      hybrid && hybridSidebarTab === 'channels' && threadPanelRootId != null;
    const draft = isHybridChannelThreadReply ? threadReplyMessage : message;
    const trimmed = draft.trim();
    const channelAttachmentIds = stagedChannelFiles.map((s) => s.attachmentId);
    if (!trimmed && channelAttachmentIds.length === 0) return;
    if (hybrid && hybridSidebarTab === 'channels' && channelUploads.length > 0) {
      toast.message('Wait for uploads to finish');
      return;
    }
    const content = trimmed || ' ';
    shouldScrollAfterSendRef.current = true;
    if (isHybridChannelThreadReply) {
      setThreadReplyMessage('');
    } else {
    setMessage('');
    }

    if (hybrid) {
      if (hybridSidebarTab === 'group_dms') {
        const gdm = selectedGroupDmId;
        if (!gdm) return;
        const socket = socketRef.current;
        if (socket?.connected) {
          socket.emit(
            'message:send',
            { groupDmId: gdm, content, messageType: 'TEXT', attachmentIds: [] },
            (ack: { ok?: boolean; message?: DiscussionMessage | string }) => {
              if (ack?.ok === false) {
                toast.error(typeof ack.message === 'string' ? ack.message : 'Failed to send');
                return;
              }
              if (ack?.message && typeof ack.message === 'object') {
                setMessages((prev) => mergeMessages(prev, [ack.message as DiscussionMessage]));
              }
            }
          );
          return;
        }
        try {
          const res = await apiClient<{ message: DiscussionMessage }>(
            `/discussions/group-dms/${gdm}/messages`,
            {
              method: 'POST',
              body: JSON.stringify({ content, messageType: 'TEXT' })
            }
          );
          if (res?.message) setMessages((prev) => mergeMessages(prev, [res.message]));
        } catch (err) {
          toast.error(err instanceof Error ? err.message : 'Failed to send message');
        }
        return;
      }
      const cid = selectedChannelId;
      if (!cid) return;
      const kv = serverDetailData?.server?.e2eeCurrentKeyVersion ?? 1;
      const threadRoot = isHybridChannelThreadReply ? threadPanelRootId : null;
      const wantQaChannel =
        hybridQaStyleChannel &&
        !isHybridChannelThreadReply &&
        (postAsQuestion || hasQaSlashCommand(trimmed));
      const channelMt =
        channelAttachmentIds.length > 0 && !trimmed
          ? 'MEDIA'
          : wantQaChannel
            ? 'QUESTION'
            : 'TEXT';
      try {
        const res = await sendChannelMessageMutation.mutateAsync({
          channelId: cid,
          content,
          keyVersion: kv,
          parentMessageId: threadRoot ?? null,
          attachmentIds: channelAttachmentIds,
          messageType: channelMt,
          postAsQuestion: wantQaChannel,
          isAnonymous: wantQaChannel && sendAnonymously
        });
        setStagedChannelFiles([]);
        setPostAsQuestion(false);
        setSendAnonymously(false);
        if (res?.message) {
          const m = res.message;
          const pid =
            m.parentMessageId != null && Number.isFinite(Number(m.parentMessageId))
              ? Number(m.parentMessageId)
              : null;
          if (pid == null) {
            setMessages((prev) => mergeMessages(prev, [m]));
          } else {
            setMessages((prev) => bumpThreadPreviewForReply(prev, pid, m));
          }
          if (threadRoot) {
            setThreadMessages((prev) => mergeMessages(prev, [m]));
            setThreadReplyMessage('');
          }
        }
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to send message');
      }
      return;
    }

    if (selectedGroupDmId) {
      const gdm = selectedGroupDmId;
      const socket = socketRef.current;
      if (socket?.connected) {
        socket.emit(
          'message:send',
          { groupDmId: gdm, content, messageType: 'TEXT', attachmentIds: [] },
          (ack: { ok?: boolean; message?: DiscussionMessage | string }) => {
            if (ack?.ok === false) {
              toast.error(typeof ack.message === 'string' ? ack.message : 'Failed to send');
              return;
            }
            if (ack?.message && typeof ack.message === 'object') {
              setMessages((prev) => mergeMessages(prev, [ack.message as DiscussionMessage]));
            }
          }
        );
        return;
      }
      try {
        const res = await apiClient<{ message: DiscussionMessage }>(
          `/discussions/group-dms/${gdm}/messages`,
          {
            method: 'POST',
            body: JSON.stringify({ content, messageType: 'TEXT' })
          }
        );
        if (res?.message) setMessages((prev) => mergeMessages(prev, [res.message]));
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'Failed to send message');
      }
      return;
    }

    if (!selected?.groupId) return;
    const ingestCreatedGroupMessage = (m: DiscussionMessage) => {
      const pid =
        m.parentMessageId != null && Number.isFinite(Number(m.parentMessageId))
          ? Number(m.parentMessageId)
          : null;
      if (pid == null) {
        setMessages((prev) => mergeMessages(prev, [m]));
      } else {
        setMessages((prev) => bumpThreadPreviewForReply(prev, pid, m));
        if (legacyThreadRootIdRef.current === pid) {
          setLegacyThreadMessages((prev) => mergeMessages(prev, [m]));
        }
      }
    };
    const threadParentId = legacyThreadRootId;
    const wantQaLegacy =
      !!legacyGroupDetail?.qaChannel &&
      threadParentId == null &&
      (postAsQuestion || hasQaSlashCommand(trimmed));
    const legacyMt = wantQaLegacy ? 'QUESTION' : 'TEXT';
    const socket = socketRef.current;
    if (socket?.connected) {
      socket.emit(
        'message:send',
        {
          groupId: selected.groupId,
          content,
          messageType: legacyMt,
          postAsQuestion: wantQaLegacy,
          isAnonymous: wantQaLegacy && sendAnonymously,
          attachmentIds: [],
          ...(threadParentId != null ? { parentMessageId: threadParentId } : {}),
          e2e: {
            ciphertext: btoa(unescape(encodeURIComponent(content))),
            nonce: `${Date.now()}`,
            keyVersion: selected.e2eeCurrentKeyVersion ?? 1,
            senderDeviceId: 'web-default'
          }
        },
        (ack: { ok?: boolean; message?: DiscussionMessage }) => {
          if (!ack?.ok) {
            void sendGroupMessageMutation
              .mutateAsync({
                groupId: selected.groupId!,
                content,
                parentMessageId: threadParentId ?? null,
                messageType: legacyMt,
                postAsQuestion: wantQaLegacy,
                isAnonymous: wantQaLegacy && sendAnonymously
              })
              .then((created) => ingestCreatedGroupMessage(created))
              .catch((err) => toast.error(err?.message || 'Failed to send message'))
              .finally(() => {
                setPostAsQuestion(false);
                setSendAnonymously(false);
              });
          } else if (ack.message) {
            ingestCreatedGroupMessage(ack.message);
            setPostAsQuestion(false);
            setSendAnonymously(false);
          }
        }
      );
      return;
    }

    try {
      const created = await sendGroupMessageMutation.mutateAsync({
        groupId: selected.groupId,
        content,
        parentMessageId: threadParentId ?? null,
        messageType: legacyMt,
        postAsQuestion: wantQaLegacy,
        isAnonymous: wantQaLegacy && sendAnonymously
      });
      ingestCreatedGroupMessage(created);
      setPostAsQuestion(false);
      setSendAnonymously(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Failed to send message');
    }
  };

  const loadOlder = async () => {
    if (!hasMore || loadingMore) return;
    if (hybrid) {
      if (hybridSidebarTab === 'group_dms') {
        if (!selectedGroupDmId) return;
        setLoadingMore(true);
        try {
          await loadGroupDmMessages(selectedGroupDmId, false);
        } finally {
          setLoadingMore(false);
        }
        return;
      }
      if (!selectedChannelId) return;
      setLoadingMore(true);
      try {
        await loadChannelMessages(selectedChannelId, false);
      } finally {
        setLoadingMore(false);
      }
      return;
    }
    if (selectedGroupDmId) {
      setLoadingMore(true);
      try {
        await loadGroupDmMessages(selectedGroupDmId, false);
      } finally {
        setLoadingMore(false);
      }
      return;
    }
    if (!selected?.groupId) return;
    setLoadingMore(true);
    try {
      await loadGroupMessages(selected.groupId, false);
    } finally {
      setLoadingMore(false);
    }
  };

  const channelDisplayLabel = selectedChannel
    ? selectedChannel.name?.trim() || `#${selectedChannel.slug}`
    : '';
  const headerTitle = hybrid
    ? hybridSidebarTab === 'group_dms'
      ? selectedGroupDm
        ? selectedGroupDm.name?.trim() || `Group chat (${selectedGroupDm.memberCount})`
        : 'Group chats'
      : threadPanelRootId && selectedChannel
        ? `Thread · ${channelDisplayLabel}`
        : selectedChannel
          ? channelDisplayLabel
          : 'Select a channel'
    : legacyMainIsGdm
      ? legacyGdmTitle || 'Group chat'
    : selected?.name || 'Select a conversation';
  const headerSubtitle = hybrid
    ? hybridSidebarTab === 'group_dms'
      ? selectedGroupDm
        ? `${selectedGroupDm.memberCount} members · ${selectedGroupDm.myRole === 'OWNER' ? 'Owner' : 'Member'}`
        : '3-10 people'
      : threadPanelRootId
        ? (threadPanelSubtitle ?? 'Thread')
        : selectedChannel?.topic?.trim()
          ? selectedChannel.topic.trim()
        : selectedServer
          ? `${selectedServer.name} · ${selectedServer.scopeType}`
          : 'Discussion'
    : legacyMainIsGdm
      ? `${selectedGroupDm?.memberCount ?? 0} members · group DM`
    : selected?.scopeType || 'Discussion';
  const canSend = hybrid
    ? hybridSidebarTab === 'group_dms'
      ? !!selectedGroupDmId
      : !!selectedChannelId
    : !!(selected?.groupId || selectedGroupDmId);
  const isPending = hybrid
    ? hybridSidebarTab === 'group_dms'
      ? false
      : sendChannelMessageMutation.isPending
    : selectedGroupDmId
      ? false
    : sendGroupMessageMutation.isPending;

  const workspaceLabel =
    selectedFaculty?.name?.replace(/\s+Faculty/gi, '').trim() || 'Campus';

  const roleByUserId = useMemo(() => {
    const map = new Map<number, string>();
    for (const r of legacyMembersData?.results ?? []) {
      map.set(Number(r.userId), String(r.role || 'MEMBER'));
    }
    return map;
  }, [legacyMembersData]);

  const legacyThreadRootMessage = useMemo(() => {
    if (legacyThreadRootId == null) return null;
    return messages.find((m) => m.id === legacyThreadRootId) ?? null;
  }, [messages, legacyThreadRootId]);

  const canMarkLegacyAcceptedAnswer = useMemo(() => {
    if (!legacyGroupDetail?.qaChannel) return false;
    const r = String(legacyGroupDetail.myRole || '').toUpperCase();
    return (
      !!legacyGroupDetail.myCanModerate ||
      ['TA', 'ADVISOR', 'HEAD', 'LECTURER', 'ADMIN', 'DEAN'].includes(r)
    );
  }, [legacyGroupDetail]);

  const myLegacyRoleLabel = String(legacyGroupDetail?.myRole ?? selected?.myRole ?? 'Member');

  const filteredMembersList = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    const rows = legacyMembersData?.results ?? [];
    if (!q) return rows;
    return rows.filter(
      (r) =>
        r.user.full_name.toLowerCase().includes(q) ||
        r.user.email.toLowerCase().includes(q) ||
        String(r.user.number || '')
          .toLowerCase()
          .includes(q)
    );
  }, [legacyMembersData, memberSearch]);

  const filteredMessagesForSearchDrawer = useMemo(() => {
    const q = feedSearch.trim().toLowerCase();
    if (!q) return displayMessages.slice(-80);
    return displayMessages.filter((m) =>
      formatDiscussionMessageBody(m).toLowerCase().includes(q)
    );
  }, [displayMessages, feedSearch]);

  const pinLegacyMessage = async (messageId: number) => {
    const gid = selected?.groupId;
    if (!gid || !selected?.myCanModerate) return;
    try {
      await apiClient(`/discussions/groups/${gid}/pins`, {
        method: 'POST',
        body: JSON.stringify({ messageId })
      });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'legacy-pins', gid] });
      void queryClient.invalidateQueries({ queryKey: ['discussions', 'group-detail', gid] });
      toast.success('Pinned');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Pin failed');
    }
  };

  const unpinLegacyMessage = async (messageId: number) => {
    const gid = selected?.groupId;
    if (!gid || !selected?.myCanModerate) return;
    try {
      await apiClient(`/discussions/groups/${gid}/pins/${messageId}`, { method: 'DELETE' });
      queryClient.invalidateQueries({ queryKey: ['discussions', 'legacy-pins', gid] });
      void queryClient.invalidateQueries({ queryKey: ['discussions', 'group-detail', gid] });
      toast.success('Unpinned');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Unpin failed');
    }
  };

  const markLegacyAcceptedAnswer = async (messageId: number, accepted: boolean) => {
    const gid = selectedGroupId;
    if (!gid || legacyThreadRootId == null) return;
    try {
      await apiClient(`/discussions/groups/${gid}/messages/${messageId}/accepted-answer`, {
        method: 'POST',
        body: JSON.stringify({ accepted })
      });
      const parentId = legacyThreadRootId;
      setLegacyThreadMessages((prev) =>
        prev.map((m) => {
          if (Number(m.parentMessageId) !== parentId) return m;
          if (accepted) return { ...m, isAcceptedAnswer: m.id === messageId };
          if (m.id === messageId) return { ...m, isAcceptedAnswer: false };
          return m;
        })
      );
      toast.success(accepted ? 'Marked as answer' : 'Unmarked');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Update failed');
    }
  };

  const canMarkHybridAcceptedAnswer = useMemo(() => {
    if (!hybrid) return false;
    const r = String(selectedServer?.myMembershipRole || '').toUpperCase();
              return (
      ['TA', 'ADVISOR', 'HEAD', 'LECTURER', 'ADMIN', 'DEAN'].includes(r) ||
      channelCanManageMessages(selectedChannel?.myPermissions)
    );
  }, [hybrid, selectedServer?.myMembershipRole, selectedChannel?.myPermissions]);

  const markHybridAcceptedAnswer = async (messageId: number, accepted: boolean) => {
    const sid = selectedServerId;
    if (!sid || threadPanelRootId == null) return;
    try {
      await apiClient(`/discussions/groups/${sid}/messages/${messageId}/accepted-answer`, {
        method: 'POST',
        body: JSON.stringify({ accepted })
      });
      const parentId = threadPanelRootId;
      const patch = (prev: DiscussionMessage[]) =>
        prev.map((m) => {
          if (Number(m.parentMessageId) !== parentId) return m;
          if (accepted) return { ...m, isAcceptedAnswer: m.id === messageId };
          if (m.id === messageId) return { ...m, isAcceptedAnswer: false };
          return m;
        });
      setThreadMessages(patch);
      setMessages(patch);
      toast.success(accepted ? 'Marked as answer' : 'Unmarked');
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'Update failed');
    }
  };

  if (hybrid) {
    return (
      <div className='mx-auto flex h-full w-full max-w-[1600px] overflow-hidden p-2'>
        <div className='flex flex-1 min-h-0 min-w-0 overflow-hidden rounded-2xl border border-border bg-background shadow-sm'>
          <div className='hidden w-[260px] shrink-0 flex min-h-0 flex-col border-r border-border sm:flex'>
            <div className='shrink-0 border-b border-border/60 p-3'>
              <div className='space-y-3'>
                {hybridSidebarTab === 'channels' ? (
                  <>
                    {!serversLoading && servers.length > 1 ? (
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                <button
                  type='button'
                            className='flex w-full items-center gap-2.5 rounded-xl border border-border/80 bg-muted/25 p-2.5 text-left transition-colors hover:bg-muted/40'
                          >
                            <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-xs font-bold text-white shadow-sm'>
                              {getInitials(selectedServer?.name ?? 'CC')}
                            </div>
                            <div className='min-w-0 flex-1'>
                              <div className='truncate text-sm font-semibold text-foreground'>
                                {selectedServer?.name ?? 'Workspace'}
                              </div>
                              <div className='truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground'>
                                {selectedServer?.scopeType ?? 'Server'}
                              </div>
                            </div>
                            <Icons.chevronDown className='h-4 w-4 shrink-0 text-muted-foreground' />
                          </button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align='start' className='w-56'>
                          {servers.map((srv) => (
                            <DropdownMenuItem
                              key={srv.id}
                  onClick={() => {
                                if (srv.id === selectedServerId) return;
                    setSelectedServerId(srv.id);
                    setHybridSidebarTab('channels');
                    setThreadPanelRootId(null);
                    setThreadMessages([]);
                    setCursor(null);
                    setMessages([]);
                  }}
                            >
                              {srv.name}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                    ) : (
                      <div className='flex items-center gap-2.5 rounded-xl border border-border/80 bg-muted/25 p-2.5'>
                        <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-violet-600 text-xs font-bold text-white shadow-sm'>
                          {getInitials(selectedServer?.name ?? 'CC')}
                        </div>
                        <div className='min-w-0 flex-1'>
                          <div className='truncate text-sm font-semibold text-foreground'>
                            {selectedServer?.name ?? 'Workspace'}
                          </div>
                          <div className='truncate text-[10px] font-medium uppercase tracking-wide text-muted-foreground'>
                            {selectedServer?.scopeType ?? 'Server'}
                          </div>
                        </div>
                      </div>
                    )}
                    <div className='relative'>
                      <Icons.search className='pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground' />
                      <Input
                        placeholder='Search channels'
                        value={channelSearch}
                        onChange={(e) => setChannelSearch(e.target.value)}
                        className='h-9 rounded-lg border-transparent bg-muted/50 pl-9 text-xs shadow-none focus-visible:ring-1'
                      />
        </div>
                  </>
                ) : (
                  <>
                    <div className='flex items-start justify-between gap-2'>
                      <div className='min-w-0'>
                        <h3 className='truncate text-sm font-semibold text-foreground'>Group chats</h3>
                        <p className='mt-0.5 text-xs text-muted-foreground'>3–10 people</p>
                      </div>
                      <Button
                        type='button'
                        size='sm'
                        variant='outline'
                        className='h-8 shrink-0 text-xs'
                        onClick={() => setCreateGdmOpen(true)}
                      >
                        <Icons.userPlus className='mr-1 h-3.5 w-3.5' />
                        New
                      </Button>
                    </div>
                    <div className='relative'>
                      <Icons.search className='pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground' />
                      <Input
                        placeholder='Search group chats'
                        value={groupDmListSearch}
                        onChange={(e) => setGroupDmListSearch(e.target.value)}
                        className='h-9 rounded-lg border-transparent bg-muted/50 pl-9 text-xs shadow-none focus-visible:ring-1'
                      />
                    </div>
                  </>
                )}
                <div className='-mx-4 flex border-b border-border px-4'>
              <button
                type='button'
                onClick={() => {
                  setHybridSidebarTab('channels');
                  setThreadPanelRootId(null);
                  setThreadMessages([]);
                  setCursor(null);
                  setMessages([]);
                }}
                    className={`-mb-px flex-1 border-b-2 py-2.5 text-sm font-medium transition-colors ${
                      hybridSidebarTab === 'channels'
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                Channels
              </button>
              <button
                type='button'
                onClick={() => {
                  setHybridSidebarTab('group_dms');
                  setThreadPanelRootId(null);
                  setThreadMessages([]);
                  setCursor(null);
                  setMessages([]);
                }}
                    className={`-mb-px flex-1 border-b-2 py-2.5 text-sm font-medium transition-colors ${
                      hybridSidebarTab === 'group_dms'
                        ? 'border-primary text-primary'
                        : 'border-transparent text-muted-foreground hover:text-foreground'
                }`}
              >
                Group chats
              </button>
            </div>
                </div>
              </div>
            <div className='min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-2'>
            {hybridSidebarTab === 'channels' ? (
              serverDetailLoading ? (
                    <div className='py-2 text-xs text-muted-foreground'>Loading channels…</div>
                  ) : (
                    <>
                      {hybridChannelSections.map((section) => (
                        <details key={section.key} open className='group/section'>
                          <summary className='flex cursor-pointer list-none items-center justify-between gap-1 rounded-md px-1 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground marker:hidden [&::-webkit-details-marker]:hidden'>
                            <span className='truncate'>{section.title}</span>
                            <Icons.chevronDown className='h-3.5 w-3.5 shrink-0 transition-transform group-open/section:rotate-180' />
                          </summary>
                          <div className='mt-0.5 space-y-0.5 pb-2'>
                            {section.channels.map((ch) => {
                  const active = ch.id === selectedChannelId;
                              const title = ch.name?.trim() || ch.slug;
                              const isAnnouncement = String(ch.kind).toUpperCase() === 'ANNOUNCEMENT';
                  return (
                    <button
                      key={ch.id}
                      type='button'
                    onClick={() => {
                      const sid = selectedServerId ?? selectedServer?.id;
                      if (sid) {
                        router.push(`/dashboard/chat/${sid}/${ch.id}`);
                      }
                      setThreadPanelRootId(null);
                      setThreadMessages([]);
                      setSelectedChannelId(ch.id);
                      setCursor(null);
                      setMessages([]);
                    }}
                                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[13px] transition-colors ${
                                    active
                                      ? 'bg-primary/12 font-medium text-foreground ring-1 ring-primary/25'
                                      : 'text-foreground hover:bg-muted/60'
                                  }`}
                                >
                                  {isAnnouncement ? (
                                    <span
                                      className='flex h-5 w-5 shrink-0 items-center justify-center rounded text-[11px] font-bold text-muted-foreground'
                                      aria-hidden
                                    >
                                      @
                                    </span>
                                  ) : (
                                    <Icons.hash className='h-4 w-4 shrink-0 text-muted-foreground' />
                                  )}
                                  <span className='min-w-0 flex-1 truncate'>
                                    {isAnnouncement ? title : title.startsWith('#') ? title : `#${title}`}
                                  </span>
                    </button>
                  );
                            })}
                          </div>
                        </details>
                      ))}
                      <details open className='group/direct border-t border-border/60 pt-2'>
                        <summary className='flex cursor-pointer list-none items-center justify-between gap-1 rounded-md px-1 py-1.5 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground marker:hidden [&::-webkit-details-marker]:hidden'>
                          <span>Direct</span>
                          <Icons.chevronDown className='h-3.5 w-3.5 shrink-0 transition-transform group-open/direct:rotate-180' />
                        </summary>
                        <div className='space-y-0.5 pb-1'>
                          <button
                            type='button'
                            onClick={() => {
                              setHybridSidebarTab('group_dms');
                              setThreadPanelRootId(null);
                              setThreadMessages([]);
                              setCursor(null);
                              setMessages([]);
                            }}
                            className='flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-muted-foreground hover:bg-muted/60 hover:text-foreground'
                          >
                            <Icons.chat className='h-4 w-4 shrink-0' />
                            <span>Open group chats</span>
                          </button>
                        </div>
                      </details>
                    </>
              )
            ) : groupDmListLoading ? (
                <div className='py-2 text-xs text-muted-foreground'>Loading group chats…</div>
              ) : groupDmRowsWithUnread.length === 0 ? (
                <div className='py-2 text-xs text-muted-foreground'>
                No group chats yet. Tap New and pick at least two others.
              </div>
              ) : filteredGroupDmRows.length === 0 ? (
                <div className='py-2 text-xs text-muted-foreground'>No matching group chats.</div>
            ) : (
                filteredGroupDmRows.map((gdm) => {
                const active = gdm.id === selectedGroupDmId;
                const label =
                  gdm.name?.trim() ||
                  gdm.previewMembers
                    .map((m) => m.full_name.split(' ')[0])
                    .filter(Boolean)
                    .slice(0, 4)
                    .join(', ') ||
                  `Group (${gdm.memberCount})`;
                const preview = gdm.lastMessage
                  ? formatDiscussionMessageBody(gdm.lastMessage)
                  : 'No messages yet';
                return (
                  <button
                    key={gdm.id}
                    type='button'
                    onClick={() => {
                      setSelectedGroupDmId(gdm.id);
                      setCursor(null);
                      setMessages([]);
                    }}
                      className={`flex w-full items-start gap-2 rounded-lg p-4 text-left text-sm transition-colors ${
                        active ? 'bg-muted/70 text-foreground' : 'text-foreground hover:bg-muted/50'
                      }`}
                    >
                      <div className='min-w-0 flex-1'>
                        <div className='truncate font-medium'>{label}</div>
                        <div className='mt-0.5 truncate text-xs text-muted-foreground'>{preview}</div>
                    </div>
                    {gdm.unreadCount > 0 ? (
                        <span className='flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground'>
                        {gdm.unreadCount > 99 ? '99+' : gdm.unreadCount}
                      </span>
                    ) : null}
                  </button>
                );
              })
            )}
          </div>
            <div className='shrink-0 border-t border-border bg-muted/20 p-2.5'>
              <div className='flex items-center gap-2'>
                <Avatar className='h-9 w-9 shrink-0 border border-border'>
                  <AvatarFallback className='bg-muted text-[10px] font-semibold'>
                    {getInitials(user?.full_name ?? '?')}
                  </AvatarFallback>
                </Avatar>
                <div className='min-w-0 flex-1'>
                  <div className='truncate text-xs font-semibold text-foreground'>
                    {user?.full_name?.trim() || 'You'}
                  </div>
                  <div className='truncate text-[10px] text-muted-foreground'>
                    {workspacesData?.discussionCustomStatus?.trim() || 'Available'}
                  </div>
                </div>
                <span
                  className='h-2 w-2 shrink-0 rounded-full bg-emerald-500'
                  title='Status'
                  aria-hidden
                />
                <Button type='button' variant='ghost' size='icon' className='h-8 w-8 shrink-0' asChild>
                  <Link href='/dashboard/profile' title='Profile & settings'>
                    <Icons.settings className='h-4 w-4' />
                  </Link>
                </Button>
              </div>
            </div>
        </div>

          <div className='flex min-w-0 flex-1 overflow-hidden'>
            <div
              className={
                hybridSidebarTab === 'channels' && threadPanelRootId
                  ? 'flex min-h-0 w-[60%] max-w-[60%] shrink-0 flex-col overflow-hidden'
                  : 'flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden'
              }
            >
            <header className='shrink-0 border-b border-border px-4 pb-3 pt-3 sm:px-5'>
              <div className='flex min-w-0 items-start justify-between gap-3'>
                <div className='flex min-w-0 flex-1 items-start gap-2.5'>
                  <div className='min-w-0 flex-1'>
                    <h2 className='truncate text-lg font-semibold tracking-tight text-foreground'>
                      {hybridSidebarTab === 'channels' && selectedChannel && !threadPanelRootId ? (
                        <>
                          <span className='text-muted-foreground'>#</span>
                          {selectedChannel.slug}
                        </>
                      ) : (
                        headerTitle
                      )}
                    </h2>
                    <p className='mt-0.5 line-clamp-2 text-xs leading-snug text-muted-foreground'>{headerSubtitle}</p>
                  </div>
                </div>
                {hybridSidebarTab === 'channels' && selectedChannelId && !threadPanelRootId ? (
                  <div className='flex shrink-0 items-center gap-0.5'>
                <Button
                  type='button'
                  variant='ghost'
                  size='icon'
                      className={`h-9 w-9 rounded-lg ${
                        (channelPinsData?.results?.length ?? 0) > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-muted-foreground'
                      }`}
                      title='Pinned messages'
                      onClick={() => setHeaderDrawer((d) => (d === 'pins' ? 'none' : 'pins'))}
                    >
                      <Icons.pin className='h-4 w-4' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='h-9 w-9 rounded-lg text-muted-foreground'
                      title='Search messages'
                      onClick={() => setHeaderDrawer((d) => (d === 'search' ? 'none' : 'search'))}
                    >
                      <Icons.search className='h-4 w-4' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='h-9 w-9 rounded-lg text-muted-foreground'
                      title='Notifications & mute'
                      onClick={() => setNotificationPanelOpen(true)}
                    >
                      <Icons.notification className='h-4 w-4' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='h-9 w-9 rounded-lg text-muted-foreground'
                      title='Members'
                      onClick={() => setHeaderDrawer((d) => (d === 'members' ? 'none' : 'members'))}
                    >
                      <Icons.teams className='h-4 w-4' />
                    </Button>
                    {selectedChannel && canManageChannel ? (
                      <Button
                        type='button'
                        variant='ghost'
                        size='icon'
                        className='h-9 w-9 rounded-lg text-muted-foreground'
                        title='Edit channel'
                  onClick={() => {
                          setEditChannelName(selectedChannel.name?.trim() || '');
                          setEditChannelTopic(selectedChannel.topic?.trim() ?? '');
                          setEditChannelOpen(true);
                  }}
                >
                        <Icons.edit className='h-4 w-4' />
                </Button>
              ) : null}
                    <div className='ml-1 flex shrink-0 items-center gap-1.5 rounded-full border border-border bg-muted/40 px-2.5 py-1 text-[11px] text-muted-foreground'>
                      <span className='h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-500' title='Members' />
                      {hybridFilteredMembers.length > 0 ? `${hybridFilteredMembers.length} members` : '—'}
              </div>
            </div>
                ) : hybridSidebarTab === 'group_dms' ? (
                  <Button type='button' variant='ghost' size='icon' className='h-9 w-9 rounded-lg text-muted-foreground'>
                    <Icons.dots className='h-4 w-4' />
            </Button>
                ) : null}
          </div>
            </header>

          {hybridSidebarTab === 'channels' && selectedChannelId && (channelPinsData?.results?.length ?? 0) > 0 ? (
              <div className='mx-4 mt-2 flex shrink-0 items-center gap-2 rounded-lg border border-orange-200/70 bg-[#FDF2E9] px-3 py-2.5 text-xs text-stone-800 dark:border-orange-900/35 dark:bg-orange-950/40 dark:text-orange-50'>
                <Icons.pin className='h-3.5 w-3.5 shrink-0 text-red-600 dark:text-orange-300' aria-hidden />
                <span className='min-w-0 flex-1 truncate'>
                  <span className='font-semibold'>Pinned:</span>{' '}
                  <span className='text-stone-900/95 dark:text-orange-50/95'>{firstHybridPinBannerText}</span>
                </span>
                    <button
                      type='button'
                  className='shrink-0 text-[11px] font-semibold text-orange-900 underline-offset-2 hover:underline dark:text-orange-100'
                  onClick={() => setHeaderDrawer('pins')}
                    >
                  View all pins
                    </button>
            </div>
          ) : null}

            <div ref={hybridMessagesScrollRef} className='flex-1 space-y-4 overflow-y-auto px-6 py-4'>
            {hasMore &&
              !(hybridSidebarTab === 'channels' && threadPanelRootId) &&
              (hybridSidebarTab === 'group_dms' || selectedChannelId) && (
              <div className='flex justify-center'>
                <Button variant='outline' size='sm' onClick={loadOlder} disabled={loadingMore}>
                  {loadingMore ? 'Loading…' : 'Load older'}
                </Button>
              </div>
            )}
            {displayMessages.length === 0 ? (
                <div className='py-8 text-center text-sm text-muted-foreground'>
                {hybridSidebarTab === 'group_dms'
                  ? selectedGroupDmId
                    ? 'No messages yet.'
                    : 'Select a group chat.'
                  : selectedChannelId
                    ? threadPanelRootId
                      ? 'No messages in this thread.'
                      : 'No messages yet.'
                    : 'Pick a channel to start.'}
              </div>
            ) : (
                displayMessages.flatMap((msg, index) => {
                  const prev = index > 0 ? displayMessages[index - 1] : null;
                  const showDaySep =
                    !prev || calendarDayKey(prev.createdAt) !== calendarDayKey(msg.createdAt);
                const isMine = Number(msg.senderId) === Number(user?.id);
                const senderName = isMine ? 'You' : msg.sender?.full_name || 'Member';
                const text = formatDiscussionMessageBody(msg);
                  const acceptedReply = acceptedAnswerByRootId.get(msg.id);
                  const qAnswered = msg.messageType === 'QUESTION' && Boolean(acceptedReply);
                const showChannelMsgActions =
                  hybridSidebarTab === 'channels' && !!selectedChannelId;
                  const nodes: ReactNode[] = [];
                  if (showDaySep) {
                    nodes.push(
                      <div
                        key={`day-${msg.id}-${index}`}
                        className='flex items-center gap-3 py-3'
                        role='separator'
                      >
                        <div className='h-px flex-1 bg-border' />
                        <span className='text-[11px] font-semibold uppercase tracking-wide text-muted-foreground'>
                          {formatDateSeparatorLabel(msg.createdAt)}
                    </span>
                        <div className='h-px flex-1 bg-border' />
                      </div>
                    );
                  }
                  const senderRole =
                    msg.senderId != null ? hybridRoleByUserId.get(Number(msg.senderId)) ?? null : null;
                  nodes.push(
                    <div
                      key={msg.id}
                      className={`group/msg flex w-full gap-3 rounded-lg px-1 py-1.5 hover:bg-muted/40 ${
                        msg.messageType === 'QUESTION'
                          ? 'border border-border/80 bg-muted/25'
                          : ''
                      }`}
                    >
                      {msg.messageType === 'QUESTION' ? (
                        <div
                          className='mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-lg border border-red-500/35 bg-red-500/10 text-lg font-bold text-red-600 dark:text-red-400'
                          title='Question'
                        >
                          ?
                        </div>
                      ) : (
                        <Avatar className='mt-0.5 h-10 w-10 shrink-0 border border-border bg-muted text-xs font-bold text-foreground'>
                          <AvatarFallback className='bg-transparent'>{getInitials(senderName)}</AvatarFallback>
                        </Avatar>
                      )}
                      <div className='min-w-0 flex-1'>
                        <div className='flex flex-wrap items-baseline gap-x-2 gap-y-0.5'>
                          <span className='text-sm font-semibold text-foreground'>{senderName}</span>
                          {senderRole ? (
                            <span className={hybridMessageRoleBadgeClass(senderRole)}>
                              {senderRole === 'LECTURER'
                                ? 'Lecturer'
                                : senderRole === 'STUDENT'
                                  ? 'Student'
                                  : senderRole}
                            </span>
                          ) : null}
                          {msg.messageType === 'QUESTION' ? (
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${
                                qAnswered
                                  ? 'bg-emerald-500/15 text-emerald-600 ring-1 ring-emerald-500/35 dark:text-emerald-400'
                                  : 'bg-sky-500/15 text-sky-600 ring-1 ring-sky-500/35 dark:text-sky-400'
                              }`}
                            >
                              {qAnswered ? 'Answered' : 'Open question'}
                            </span>
                          ) : null}
                          <span className='text-[11px] tabular-nums text-muted-foreground'>
                            {formatTime(msg.createdAt)}
                          </span>
                          {isMine ? <Icons.checks className='h-3 w-3 text-muted-foreground' aria-label='Sent' /> : null}
                        </div>
                        {msg.isAnonymous ? (
                          <div className='mt-0.5 text-[11px] text-muted-foreground'>
                            Posted anonymously
                            {msg.senderResolved?.full_name ? (
                              <span className='text-foreground'> · {msg.senderResolved.full_name}</span>
                            ) : null}
                          </div>
                        ) : null}
                        <div className='mt-1 text-sm leading-relaxed text-foreground'>
                          <DiscussionMessageMarkdown text={text} tone='hybrid' />
                        </div>
                        {msg.messageType === 'QUESTION' && acceptedReply ? (
                          <div className='mt-2 rounded-md border border-emerald-500/25 bg-emerald-500/10 p-2.5 dark:bg-emerald-500/15'>
                            <div className='mb-1 flex flex-wrap items-center gap-1.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-300'>
                              <Icons.check className='h-3.5 w-3.5' />
                              Accepted answer
                              {acceptedReply.sender?.full_name ? (
                                <span className='font-normal'>· {acceptedReply.sender.full_name}</span>
                              ) : null}
                            </div>
                            <div className='text-sm leading-relaxed'>
                              <DiscussionMessageMarkdown
                                text={formatDiscussionMessageBody(acceptedReply)}
                                tone='hybrid'
                              />
                            </div>
                          </div>
                        ) : null}
                        {(msg.attachments?.length ?? 0) > 0 ? (
                          <DiscussionAttachmentCards attachments={msg.attachments ?? []} tone='hybrid' />
                        ) : null}
                        <DiscussionReactionPillRow
                          messageId={msg.id}
                          reactions={msg.reactions}
                          myUserId={user?.id}
                          tone='hybrid'
                          onToggle={toggleReaction}
                        />
                        <div className='mt-1 flex max-w-full flex-wrap items-center gap-2 opacity-0 transition-opacity group-hover/msg:opacity-100'>
                      {QUICK_REACTIONS.map((emoji) => (
                        <button
                          key={`${msg.id}-${emoji}`}
                          type='button'
                              className='rounded px-1 py-0.5 text-sm leading-none text-muted-foreground hover:bg-muted'
                          onClick={() => void toggleReaction(msg.id, emoji, msg.reactions)}
                          aria-label={`React with ${emoji}`}
                        >
                          {emoji}
                        </button>
                      ))}
                    {showChannelMsgActions ? (
                            <>
                        <button
                          type='button'
                                className='inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground'
                          onClick={() => setThreadPanelRootId(msg.id)}
                        >
                                <Icons.chat className='h-3.5 w-3.5' />
                          Thread
                        </button>
                        {canPinInChannel ? (
                          <button
                            type='button'
                                  className='inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground hover:text-foreground'
                            onClick={() =>
                              void (pinnedMessageIds.has(msg.id)
                                ? unpinChannelMessage(msg.id)
                                : pinChannelMessage(msg.id))
                            }
                          >
                                  <Icons.pin className='h-3.5 w-3.5' />
                            {pinnedMessageIds.has(msg.id) ? 'Unpin' : 'Pin'}
                          </button>
                              ) : null}
                            </>
                        ) : null}
                      </div>
                        {hybridSidebarTab === 'channels' &&
                        !threadPanelRootId &&
                        (msg.threadPreview?.replyCount ?? 0) > 0 ? (
                          <button
                            type='button'
                            className='mt-1.5 inline-flex items-center gap-2 rounded-md border border-transparent px-0 py-0.5 text-left text-[11px] text-sky-600 hover:border-border hover:bg-muted/50 dark:text-sky-400'
                            onClick={() => setThreadPanelRootId(msg.id)}
                          >
                            <span className='flex -space-x-1'>
                              {(msg.threadPreview?.previewSenders ?? []).slice(0, 3).map((s) => (
                                <Avatar
                                  key={`${msg.id}-tp-${s.id}`}
                                  className='h-5 w-5 border border-background ring-1 ring-border'
                                >
                                  <AvatarFallback className='text-[8px]'>
                                    {getInitials(s.full_name)}
                                  </AvatarFallback>
                                </Avatar>
                              ))}
                            </span>
                            <span className='font-medium'>
                              {msg.threadPreview?.replyCount}{' '}
                              {msg.threadPreview?.replyCount === 1 ? 'reply' : 'replies'}
                            </span>
                          </button>
                    ) : null}
                      </div>
                  </div>
                );
                  return nodes;
              })
            )}
          </div>

            <TypingIndicatorBar names={typingIndicatorNames} tone='hybrid' />

            <form onSubmit={handleSend} className='sticky bottom-8 z-10 shrink-0 border-t border-border bg-background/95 p-4 backdrop-blur-sm'>
              <input
                ref={channelFileInputRef}
                type='file'
                multiple
                className='hidden'
                accept='image/*,video/*,application/*,text/*'
                onChange={(e) => {
                  const f = e.target.files;
                  if (f?.length) enqueueChannelUploads(f);
                  e.target.value = '';
                }}
              />
              {hybridSidebarTab === 'channels' &&
              selectedChannelId &&
              hybridQaStyleChannel &&
              !threadPanelRootId ? (
                <div className='mb-2 flex flex-wrap items-center gap-4 text-[11px] text-muted-foreground'>
                  <label className='flex cursor-pointer items-center gap-2'>
                    <input
                      type='checkbox'
                      className='rounded border-border'
                      checked={postAsQuestion}
                      onChange={(e) => {
                        setPostAsQuestion(e.target.checked);
                        if (!e.target.checked) setSendAnonymously(false);
                      }}
                    />
                    Post as question
                  </label>
                  <label className='flex cursor-pointer items-center gap-2'>
                    <input
                      type='checkbox'
                      className='rounded border-border'
                      checked={sendAnonymously}
                      onChange={(e) => setSendAnonymously(e.target.checked)}
                      disabled={!postAsQuestion}
                    />
                    Ask anonymously
                  </label>
                </div>
            ) : null}
              <DiscussionRichComposer
                variant='hybrid'
                value={message}
                onChange={(v) => {
                  setMessage(v);
                  pulseComposerTyping(v);
                }}
                placeholder={
                  hybridSidebarTab === 'group_dms'
                    ? selectedGroupDm
                      ? `Message ${selectedGroupDm.name?.trim() || 'group'}`
                      : 'Select a group chat'
                      : selectedChannel
                      ? `Message #${selectedChannel.slug}…`
                        : 'Select a channel'
                }
                disabled={
                  !canSend || isPending || (hybridSidebarTab === 'channels' && !!threadPanelRootId)
                }
                canSend={
                  canSend &&
                  !(hybridSidebarTab === 'channels' && !!threadPanelRootId) &&
                  (hybridSidebarTab !== 'channels' ||
                    ((message.trim().length > 0 || stagedChannelFiles.length > 0) &&
                      channelUploads.length === 0))
                }
                isPending={isPending}
                mentionMembers={hybridComposerMentionMembers}
                showSendLabel
                pendingUploads={channelUploads.map((u) => ({
                  id: u.clientId,
                  fileName: u.name,
                  progress: u.progress,
                  onCancel: () => u.abort()
                }))}
                stagedFiles={stagedChannelFiles.map((s) => ({
                  id: s.clientId,
                  name: s.name,
                  onRemove: () =>
                    setStagedChannelFiles((prev) => prev.filter((x) => x.clientId !== s.clientId))
                }))}
                onAttach={() => {
                  if (hybridSidebarTab === 'channels' && selectedChannelId) {
                    channelFileInputRef.current?.click();
                  } else {
                    toast.message('Attachments are available in faculty channel chats.');
                  }
                }}
              />
            </form>
          </div>
            {hybridSidebarTab === 'channels' && threadPanelRootId ? (
              <aside className='flex min-h-0 w-[40%] min-w-[260px] max-w-[520px] shrink-0 flex-col overflow-hidden border-l border-border bg-muted/20'>
                <div className='flex shrink-0 items-center justify-between border-b border-border px-3 py-2.5'>
                  <span className='text-sm font-semibold text-foreground'>Thread</span>
                  <div className='flex items-center gap-0.5'>
              <Button
                      type='button'
                      variant='ghost'
                size='icon'
                      className='h-8 w-8 text-muted-foreground'
                      title='More'
                      onClick={() => toast.message('Thread options — coming soon.')}
                    >
                      <Icons.dots className='h-4 w-4' />
                    </Button>
                    <Button
                      type='button'
                      variant='ghost'
                      size='icon'
                      className='h-8 w-8 text-muted-foreground'
                      title='Close thread'
                      onClick={() => {
                        setThreadPanelRootId(null);
                        setThreadMessages([]);
                        setThreadReplyMessage('');
                      }}
                    >
                      <Icons.close className='h-4 w-4' />
              </Button>
            </div>
                </div>
                <div className='min-h-0 flex-1 overflow-y-auto p-3'>
                  {(() => {
                    const rootId = threadPanelRootId;
                    const rootMsg =
                      threadMessages.find((m) => m.id === rootId) ??
                      messages.find((m) => m.id === rootId) ??
                      null;
                    const replies = threadMessages.filter((m) => m.id !== rootId);
                    if (!rootMsg) {
                      return (
                        <div className='py-8 text-center text-xs text-muted-foreground'>
                          Loading thread…
                        </div>
                      );
                    }
                    const rootSender = rootMsg.sender?.full_name || 'Member';
                    const rootRole =
                      rootMsg.senderId != null
                        ? hybridRoleByUserId.get(Number(rootMsg.senderId)) ?? null
                        : null;
                    const canMarkThisThread =
                      canMarkHybridAcceptedAnswer &&
                      (hybridQaStyleChannel || rootMsg.messageType === 'QUESTION');
                    return (
                      <>
                        <p className='mb-2 text-[10px] font-medium uppercase tracking-wide text-muted-foreground'>
                          Original message
                        </p>
                        <div className='mb-4 rounded-lg border border-border bg-muted/40 p-3'>
                          <div className='flex gap-2.5'>
                            <Avatar className='h-9 w-9 shrink-0 border border-border'>
                              <AvatarFallback className='text-[10px]'>
                                {getInitials(rootSender)}
                              </AvatarFallback>
                            </Avatar>
                            <div className='min-w-0 flex-1'>
                              <div className='flex flex-wrap items-baseline gap-x-2 gap-y-0.5'>
                                <span className='text-sm font-semibold'>{rootSender}</span>
                                {rootRole ? (
                                  <span className={hybridMessageRoleBadgeClass(rootRole)}>{rootRole}</span>
                                ) : null}
                                <span className='text-[11px] tabular-nums text-muted-foreground'>
                                  {formatTime(rootMsg.createdAt)}
                                </span>
                              </div>
                              <div className='mt-1 text-sm leading-relaxed'>
                                <DiscussionMessageMarkdown text={formatDiscussionMessageBody(rootMsg)} tone='hybrid' />
                              </div>
                              {(rootMsg.attachments?.length ?? 0) > 0 ? (
                                <DiscussionAttachmentCards
                                  attachments={rootMsg.attachments ?? []}
                                  tone='hybrid'
                                />
                              ) : null}
                            </div>
                          </div>
                        </div>
                        {threadHasMore ? (
                          <div className='mb-3 flex justify-center'>
                            <Button
                              type='button'
                              variant='outline'
                              size='sm'
                              className='text-xs'
                              disabled={threadLoadingMore}
                              onClick={() => void loadOlderThreadReplies()}
                            >
                              {threadLoadingMore ? 'Loading…' : 'Load older replies'}
                            </Button>
                          </div>
                        ) : null}
                        <div className='mb-2 flex items-center gap-2'>
                          <div className='h-px flex-1 bg-border' />
                          <span className='text-[11px] font-medium text-muted-foreground'>
                            {replies.length} {replies.length === 1 ? 'reply' : 'replies'}
                          </span>
                          <div className='h-px flex-1 bg-border' />
                        </div>
                        <div className='space-y-3'>
                          {replies.map((msg) => {
                            const senderName = msg.sender?.full_name || 'Member';
                            const text = formatDiscussionMessageBody(msg);
                            const senderRole =
                              msg.senderId != null
                                ? hybridRoleByUserId.get(Number(msg.senderId)) ?? null
                                : null;
                            return (
                              <div key={msg.id} className='flex gap-2.5'>
                                <Avatar className='h-8 w-8 shrink-0 border border-border'>
                                  <AvatarFallback className='text-[9px]'>
                                    {getInitials(senderName)}
                                  </AvatarFallback>
                                </Avatar>
                                <div className='min-w-0 flex-1'>
                                  <div className='flex flex-wrap items-baseline gap-x-2'>
                                    <span className='text-xs font-semibold'>{senderName}</span>
                                    {senderRole ? (
                                      <span className={hybridMessageRoleBadgeClass(senderRole)}>
                                        {senderRole}
                                      </span>
                                    ) : null}
                                    <span className='text-[10px] tabular-nums text-muted-foreground'>
                                      {formatTime(msg.createdAt)}
                                    </span>
                                  </div>
                                  <div className='mt-0.5 text-xs leading-relaxed'>
                                    <DiscussionMessageMarkdown text={text} tone='hybrid' />
                                  </div>
                                  {(msg.attachments?.length ?? 0) > 0 ? (
                                    <DiscussionAttachmentCards
                                      attachments={msg.attachments ?? []}
                                      tone='hybrid'
                                    />
                                  ) : null}
                                  <DiscussionReactionPillRow
                                    messageId={msg.id}
                                    reactions={msg.reactions}
                                    myUserId={user?.id}
                                    tone='hybrid'
                                    onToggle={toggleReaction}
                                  />
                                  {canMarkThisThread ? (
                                    <Button
                                      type='button'
                                      size='sm'
                                      variant={msg.isAcceptedAnswer ? 'secondary' : 'default'}
                                      className='mt-1.5 h-7 gap-1 text-xs'
                                      onClick={() =>
                                        void markHybridAcceptedAnswer(msg.id, !msg.isAcceptedAnswer)
                                      }
                                    >
                                      <Icons.check className='h-3.5 w-3.5' />
                                      {msg.isAcceptedAnswer ? 'Unmark answer' : 'Mark as answer'}
                                    </Button>
                                  ) : null}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      </>
                    );
                  })()}
                </div>
                <form
                  onSubmit={handleSend}
                  className='sticky bottom-8 z-10 shrink-0 border-t border-border bg-background/95 p-3 backdrop-blur-sm'
                >
                  <DiscussionRichComposer
                    variant='hybrid'
                    value={threadReplyMessage}
                    onChange={(v) => {
                      setThreadReplyMessage(v);
                      pulseComposerTyping(v);
                    }}
                    placeholder='Reply in thread…'
                    disabled={!canSend || isPending || channelUploads.length > 0}
                    canSend={
                      canSend &&
                      (threadReplyMessage.trim().length > 0 || stagedChannelFiles.length > 0) &&
                      channelUploads.length === 0
                    }
                    isPending={isPending}
                    mentionMembers={hybridComposerMentionMembers}
                    showSendLabel
                    sendButtonLabel='Reply'
                    pendingUploads={channelUploads.map((u) => ({
                      id: u.clientId,
                      fileName: u.name,
                      progress: u.progress,
                      onCancel: () => u.abort()
                    }))}
                    stagedFiles={stagedChannelFiles.map((s) => ({
                      id: s.clientId,
                      name: s.name,
                      onRemove: () =>
                        setStagedChannelFiles((prev) => prev.filter((x) => x.clientId !== s.clientId))
                    }))}
                    onAttach={() => {
                      if (selectedChannelId) channelFileInputRef.current?.click();
                    }}
                  />
          </form>
              </aside>
            ) : null}
          {hybridSidebarTab === 'channels' && selectedChannelId && headerDrawer !== 'none' ? (
            <aside className='hidden w-[300px] shrink-0 flex-col border-l border-border bg-muted/15 lg:flex'>
              <div className='flex items-center justify-between border-b border-border px-3 py-2'>
                <span className='text-xs font-semibold uppercase tracking-wide text-muted-foreground'>
                  {headerDrawer === 'pins' && 'Pinned'}
                  {headerDrawer === 'search' && 'Search'}
                  {headerDrawer === 'members' && 'Members'}
                </span>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  className='h-7 text-xs text-muted-foreground'
                  onClick={() => setHeaderDrawer('none')}
                >
                  Close
                </Button>
              </div>
              <div className='flex-1 overflow-y-auto p-3 text-sm'>
                {headerDrawer === 'pins' ? (
                  (channelPinsData?.results ?? []).length === 0 ? (
                    <div className='py-6 text-center text-xs text-muted-foreground'>No pinned messages.</div>
                  ) : (
                    <ul className='space-y-3'>
                      {(channelPinsData?.results ?? []).map((p, idx) => (
                        <li key={p.id} className='rounded-lg border border-border bg-background p-2.5'>
                          <div className='mb-1.5 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wide text-muted-foreground'>
                            <span>Pin {idx + 1}</span>
                            <span>{formatTime(p.pinnedAt)}</span>
                          </div>
                          <p className='line-clamp-5 text-xs leading-relaxed text-foreground'>
                            {formatDiscussionMessageBody(p.message ?? {}) || `Message #${p.messageId}`}
                          </p>
                          {p.pinnedBy?.full_name ? (
                            <p className='mt-1.5 text-[10px] text-muted-foreground'>
                              Pinned by {p.pinnedBy.full_name}
                            </p>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )
                ) : null}
                {headerDrawer === 'search' ? (
                  <div className='space-y-2'>
                    <Input
                      placeholder='Search messages…'
                      value={feedSearch}
                      onChange={(e) => setFeedSearch(e.target.value)}
                      className='h-9 text-xs'
                    />
                    <ul className='space-y-2 text-xs'>
                      {filteredMessagesForSearchDrawer.map((m) => (
                        <li key={m.id} className='rounded border border-border/80 p-2 text-muted-foreground'>
                          <span className='font-medium text-foreground'>{m.sender?.full_name}</span>:{' '}
                          {formatDiscussionMessageBody(m).slice(0, 120)}
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {headerDrawer === 'members' ? (
                  <div className='space-y-2'>
                    <Input
                      placeholder='Filter members…'
                      value={memberSearch}
                      onChange={(e) => setMemberSearch(e.target.value)}
                      className='h-9 text-xs'
                    />
                    <ul className='space-y-2'>
                      {hybridFilteredMembers.map((r) =>
                        r.user ? (
                          <li
                            key={r.userId}
                            className='flex items-center gap-2 rounded-lg border border-border/80 p-2'
                          >
                            <Avatar className='h-8 w-8 border border-border'>
                              <AvatarFallback className='text-[10px]'>
                                {getInitials(r.user.full_name)}
                              </AvatarFallback>
                            </Avatar>
                            <div className='min-w-0 flex-1'>
                              <div className='truncate text-xs font-medium'>{r.user.full_name}</div>
                              <span
                                className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${roleBadgeStyles(r.role)}`}
                              >
                                {r.role}
                              </span>
                            </div>
                          </li>
                        ) : null
                      )}
                    </ul>
                  </div>
                ) : null}
              </div>
            </aside>
          ) : null}
        </div>
        </div>

        <Dialog
          open={editChannelOpen}
          onOpenChange={(open) => {
            setEditChannelOpen(open);
            if (!open) {
              setEditChannelName('');
              setEditChannelTopic('');
            }
          }}
        >
          <DialogContent className='sm:max-w-md'>
            <DialogHeader>
              <DialogTitle>Edit channel</DialogTitle>
            </DialogHeader>
            <div className='space-y-3'>
              <div className='space-y-2'>
                <Label htmlFor='edit-channel-name'>Display name</Label>
                <Input
                  id='edit-channel-name'
                  value={editChannelName}
                  onChange={(e) => setEditChannelName(e.target.value)}
                  placeholder='Channel name'
                  className='h-9 text-sm'
                  disabled={updateChannelMutation.isPending}
                />
                <p className='text-[11px] text-muted-foreground'>Technical slug (#{selectedChannel?.slug}) stays the same for links.</p>
              </div>
              <div className='space-y-2'>
                <Label htmlFor='edit-channel-topic'>Topic / description</Label>
                <Textarea
                  id='edit-channel-topic'
                  value={editChannelTopic}
                  onChange={(e) => setEditChannelTopic(e.target.value)}
                  placeholder='Optional topic shown under the channel in the list'
                  className='min-h-[88px] resize-y text-sm'
                  disabled={updateChannelMutation.isPending}
                />
              </div>
            </div>
            <DialogFooter className='gap-2 sm:gap-0'>
              <Button
                variant='outline'
                type='button'
                onClick={() => setEditChannelOpen(false)}
                disabled={updateChannelMutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type='button'
                disabled={updateChannelMutation.isPending || !editChannelName.trim() || !selectedChannelId}
                onClick={() => {
                  const id = selectedChannelId;
                  if (!id || !editChannelName.trim()) return;
                  updateChannelMutation.mutate({
                    channelId: id,
                    name: editChannelName.trim(),
                    topic: editChannelTopic.trim() === '' ? null : editChannelTopic.trim()
                  });
                }}
              >
                {updateChannelMutation.isPending ? 'Saving…' : 'Save'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={createGdmOpen} onOpenChange={setCreateGdmOpen}>
          <DialogContent className='sm:max-w-md'>
            <DialogHeader>
              <DialogTitle>New group chat</DialogTitle>
            </DialogHeader>
            <p className='text-sm text-slate-500'>
              Choose at least two other people (three including you). Up to ten total.
            </p>
            <Input
              placeholder='Search by name or email'
              value={gdmCandidateSearch}
              onChange={(e) => setGdmCandidateSearch(e.target.value)}
              className='h-9 text-sm'
            />
            <div className='max-h-40 overflow-y-auto border border-slate-200 rounded-lg divide-y divide-slate-100'>
              {gdmCandidatesLoading ? (
                <div className='p-3 text-xs text-slate-400'>Searching…</div>
              ) : (gdmCandidatesData?.results ?? []).length === 0 ? (
                <div className='p-3 text-xs text-slate-500'>
                  No matches. Try another search or confirm you share a server with others.
                </div>
              ) : (
                (gdmCandidatesData?.results ?? []).map((u) => {
                  const checked = gdmSelectedUserIds.includes(u.id);
                  return (
                    <button
                      key={u.id}
                      type='button'
                      className='w-full text-left px-3 py-2 text-sm hover:bg-slate-50 flex justify-between gap-2'
                      onClick={() => {
                        setGdmSelectedUserIds((prev) =>
                          checked ? prev.filter((id) => id !== u.id) : [...prev, u.id]
                        );
                      }}
                    >
                      <span className='min-w-0'>
                        <span className='font-medium text-slate-900'>{u.full_name}</span>
                        <span className='block text-xs text-slate-500 truncate'>{u.email}</span>
                      </span>
                      <span className='text-xs text-slate-400 shrink-0'>{checked ? '✓' : ''}</span>
                    </button>
                  );
                })
              )}
            </div>
            <Input
              placeholder='Optional name for this chat'
              value={gdmName}
              onChange={(e) => setGdmName(e.target.value)}
              className='h-9 text-sm'
            />
            <DialogFooter className='gap-2 sm:gap-0'>
              <Button variant='outline' type='button' onClick={() => setCreateGdmOpen(false)}>
                Cancel
              </Button>
              <Button
                type='button'
                disabled={gdmSelectedUserIds.length < 2 || createGroupDmMutation.isPending}
                onClick={() => {
                  if (gdmSelectedUserIds.length < 2) {
                    toast.error('Select at least two other people');
                    return;
                  }
                  void createGroupDmMutation
                    .mutateAsync({
                      memberUserIds: gdmSelectedUserIds,
                      name: gdmName.trim() ? gdmName.trim() : null
                    })
                    .catch((err) => toast.error(err instanceof Error ? err.message : 'Failed to create'));
                }}
              >
                {createGroupDmMutation.isPending ? 'Creating…' : 'Create'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  const legacyPinRows = legacyPinsData?.results ?? [];
  /** Most recent pin first (matches GET /discussions/groups/:id/pins order). */
  const firstLegacyPin = legacyPinRows[0];
  const firstLegacyPinBannerText = (() => {
    if (!firstLegacyPin?.message) {
      return legacyPinsLoading ? 'Loading pinned messages…' : 'Pinned message';
    }
    const line = formatDiscussionMessageBody(firstLegacyPin.message).trim();
    if (!line) return 'Pinned message';
    const max = 120;
    return line.length > max ? `${line.slice(0, max)}…` : line;
  })();
  const legacyActivePinCount =
    legacyGroupDetail?.activePinCount ?? legacyPinsData?.results?.length ?? 0;
  const hasLegacyPins = legacyActivePinCount > 0;

  const scopeSectionTitle = (s: string) =>
    s === 'FACULTY'
      ? 'Faculty'
      : s === 'DEPARTMENT'
        ? 'Department'
        : s === 'BATCH'
          ? 'Batch'
          : s === 'SECTION'
            ? 'Section'
            : s;

  const displayDiscussionStatus =
    workspacesData?.discussionCustomStatus?.trim() || 'Available';

  const legacyChannelHeaderTitle = legacyMainIsGdm
    ? legacyGdmTitle || 'Group chat'
    : (legacyGroupDetail?.name ?? selected?.name)?.replace(/^#\s*/, '').trim() || 'Select a channel';
  const legacyChannelTopicLine = legacyMainIsGdm
    ? ''
    : (legacyGroupDetail?.topic ?? legacyGroupDetail?.description ?? '').trim();
  const legacyChannelTopicOrKey =
    legacyChannelTopicLine ||
    (legacyGroupDetail?.groupKey ?? selected?.groupKey ?? '').slice(0, 120);

  return (
    <>
    <div className='discussion-academic-shell dark mx-auto flex h-full w-full max-w-[1600px] overflow-hidden bg-[#09090b] p-2 text-zinc-100 antialiased'>
      <div className='flex min-h-0 min-w-0 flex-1 overflow-hidden rounded-2xl border border-zinc-800 bg-[#121216] shadow-2xl ring-1 ring-black/40'>
        <aside className='hidden w-[272px] shrink-0 flex-col border-r border-zinc-800 lg:flex'>
          <div className='border-b border-zinc-800 p-3'>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type='button'
                  className='flex w-full items-center gap-3 rounded-xl p-2 text-left transition hover:bg-zinc-800/80'
                >
                  <div className='flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#7c4dff] text-sm font-bold text-white'>
                    {initialsFromFacultyCode(selectedFaculty?.code ?? '')}
            </div>
                  <div className='min-w-0 flex-1'>
                    <div className='truncate text-sm font-semibold tracking-tight'>{workspaceLabel}</div>
                    <div className='truncate text-[11px] text-zinc-500'>Workspace</div>
            </div>
                  <Icons.chevronDown className='h-4 w-4 shrink-0 text-zinc-500' />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align='start' className='w-56 border-zinc-800 bg-[#18181c] text-zinc-100'>
                <div className='px-2 py-1.5 text-[11px] font-medium uppercase tracking-wide text-zinc-500'>
                  Your faculties
          </div>
                {(workspacesData?.faculties ?? []).map((f) => (
                  <DropdownMenuItem
                    key={f.id}
                    className='cursor-pointer focus:bg-zinc-800'
                    onClick={() => setSelectedWorkspaceFacultyId(f.id)}
                  >
                    <span className='font-medium'>{f.name}</span>
                    <span className='ml-2 text-[10px] text-zinc-500'>({f.code})</span>
                  </DropdownMenuItem>
                ))}
                {(workspacesData?.faculties ?? []).length === 0 ? (
                  <DropdownMenuItem disabled className='text-zinc-500'>
                    No faculties in your announcement scope
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuContent>
            </DropdownMenu>
            <div className='relative mt-2'>
              <Icons.search className='pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500' />
            <Input
                placeholder='Search channels'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
                className='h-9 rounded-lg border-zinc-800 bg-zinc-900/80 pl-8 text-xs text-zinc-100 placeholder:text-zinc-500 focus-visible:ring-[#7c4dff]'
            />
          </div>
        </div>

          <div className='flex-1 space-y-1 overflow-y-auto px-2 py-2 pb-3'>
            {groups.length === 0 ? (
              <div className='px-2 py-6 text-center text-xs leading-relaxed text-zinc-500'>
                No discussion groups yet. Hybrid chat may be enabled for your school.
              </div>
            ) : groupsInWorkspace.length === 0 ? (
              <div className='px-2 py-4 text-center text-xs text-zinc-500'>
                No channels for this faculty in your memberships.
            </div>
          ) : null}
            {SCOPE_ORDER.map((scope) => {
              const list = groupsInWorkspace.filter((g) => g.scopeType === scope);
              if (list.length === 0) return null;
              const collapsed = collapsedScopes[scope];
              const canModerateInScope = list.some((g) => g.myCanModerate);
            return (
                <div key={scope} className='mb-1'>
                  <div className='flex items-center gap-1 px-1'>
                    <button
                      type='button'
                      className='flex min-w-0 flex-1 items-center gap-1 rounded-md py-2 text-left'
                      onClick={() =>
                        setCollapsedScopes((prev) => ({ ...prev, [scope]: !prev[scope] }))
                      }
                    >
                      {collapsed ? (
                        <Icons.chevronRight className='h-3.5 w-3.5 text-zinc-500' />
                      ) : (
                        <Icons.chevronDown className='h-3.5 w-3.5 text-zinc-500' />
                      )}
                      <span className='truncate text-[11px] font-semibold uppercase tracking-wider text-zinc-500'>
                        {scopeSectionTitle(scope)}
                      </span>
                    </button>
                    {canModerateInScope ? (
                      <button
                        type='button'
                        title='Create (coming soon)'
                        className='flex h-6 w-6 items-center justify-center rounded text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
                        onClick={() => toast.message('Channel creation is not wired yet.')}
                      >
                        <span className='text-sm leading-none'>+</span>
                      </button>
                    ) : null}
                  </div>
                  {!collapsed &&
                    list.map((conv) => {
                      const active =
                        selectedGroupDmId == null && selected?.groupId === conv.groupId;
                      const title = conv.name?.trim() || `#${conv.groupKey}`;
                      const unread = conv.unreadCount > 0;
                      return (
                        <button
                          key={conv.groupId}
                          type='button'
                          onClick={() => {
                            setSelectedGroupDmId(null);
                            setSelectedGroupId(conv.groupId);
                          }}
                          className={`flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-sm transition ${
                            active
                              ? 'border-l-[3px] border-[#7c4dff] bg-zinc-800/70 text-white'
                              : 'border-l-[3px] border-transparent text-zinc-300 hover:bg-zinc-800/50'
                          } ${unread && !active ? 'font-semibold' : ''}`}
                        >
                          <Icons.hash className='h-3.5 w-3.5 shrink-0 text-zinc-500' />
                          <span className='min-w-0 flex-1 truncate'>{title}</span>
                          {unread ? (
                            conv.unreadCount <= 1 ? (
                              <span className='h-2 w-2 shrink-0 rounded-full bg-[#7c4dff]' title='Unread' />
                            ) : (
                              <span className='flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#7c4dff] px-1 text-[10px] font-bold text-white'>
                                {conv.unreadCount > 99 ? '99+' : conv.unreadCount}
                      </span>
                            )
                          ) : null}
                        </button>
                      );
                    })}
              </div>
            );
          })}
            <div className='mt-2 border-t border-zinc-800/80 px-1 pt-2'>
              <div className='px-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-zinc-500'>
                Direct
              </div>
              {groupDmListLoading ? (
                <div className='px-2 py-2 text-xs text-zinc-500'>Loading…</div>
              ) : groupDmRowsWithUnread.length === 0 ? (
                <div className='rounded-lg px-2 py-2 text-xs text-zinc-600'>No group DMs yet.</div>
              ) : (
                groupDmRowsWithUnread.map((gdm) => {
                  const label =
                    gdm.name?.trim() ||
                    gdm.previewMembers
                      .map((m) => m.full_name.split(/\s+/)[0])
                      .filter(Boolean)
                      .slice(0, 4)
                      .join(', ') ||
                    `Group (${gdm.memberCount})`;
                  const active = selectedGroupDmId === gdm.id;
                  const unread = gdm.unreadCount > 0;
                  return (
                    <button
                      key={gdm.id}
                      type='button'
                      onClick={() => {
                        setSelectedGroupId(null);
                        setSelectedGroupDmId(gdm.id);
                      }}
                      className={`flex w-full items-center gap-2 rounded-lg px-2 py-2.5 text-left text-sm transition ${
                        active
                          ? 'border-l-[3px] border-[#7c4dff] bg-zinc-800/70 text-white'
                          : 'border-l-[3px] border-transparent text-zinc-300 hover:bg-zinc-800/50'
                      } ${unread && !active ? 'font-semibold' : ''}`}
                    >
                      <span className='text-zinc-500'>@</span>
                      <span className='min-w-0 flex-1 truncate'>{label}</span>
                      {unread ? (
                        gdm.unreadCount <= 1 ? (
                          <span className='h-2 w-2 shrink-0 rounded-full bg-[#7c4dff]' title='Unread' />
                        ) : (
                          <span className='flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-[#7c4dff] px-1 text-[10px] font-bold text-white'>
                            {gdm.unreadCount > 99 ? '99+' : gdm.unreadCount}
                          </span>
                        )
                      ) : null}
                    </button>
                  );
                })
              )}
        </div>
      </div>

          <div className='mt-auto border-t border-zinc-800 p-3'>
            <div className='flex items-center gap-2'>
              <Avatar className='h-9 w-9 shrink-0 border border-zinc-700'>
                <AvatarFallback className='bg-zinc-800 text-xs font-semibold text-zinc-100'>
                  {getInitials(user?.full_name || 'Me')}
              </AvatarFallback>
            </Avatar>
              <div className='min-w-0 flex-1'>
                <div className='truncate text-sm font-medium'>{user?.full_name ?? 'You'}</div>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type='button'
                      className='flex items-center gap-1 text-[11px] text-emerald-400 hover:underline'
                    >
                      <span className='h-1.5 w-1.5 rounded-full bg-emerald-400' />
                      {displayDiscussionStatus}
                      <Icons.chevronDown className='h-3 w-3 text-zinc-500' />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align='start' className='border-zinc-800 bg-[#18181c] text-zinc-100'>
                    {(['Available', 'In class', 'Studying', 'Do Not Disturb'] as const).map((s) => (
                      <DropdownMenuItem
                        key={s}
                        className='cursor-pointer focus:bg-zinc-800'
                        disabled={updateDiscussionStatusMutation.isPending}
                        onClick={() => {
                          const payload = s === 'Available' ? null : s;
                          void updateDiscussionStatusMutation.mutateAsync(payload);
                        }}
                      >
                        {s}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
            </div>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                className='h-8 w-8 shrink-0 text-zinc-500 hover:text-zinc-200'
                title='Account'
                onClick={() => router.push('/dashboard/account')}
              >
                <Icons.userCog className='h-4 w-4' />
              </Button>
          </div>
          </div>
        </aside>

        <div className='relative flex min-w-0 flex-1 flex-col overflow-hidden'>
          <header className='flex shrink-0 items-center gap-3 border-b border-zinc-800 px-4 py-2.5'>
            <div className='flex min-w-0 flex-1 items-center gap-2 overflow-hidden'>
              <span className='shrink-0 text-lg leading-none text-zinc-500'>
                {legacyMainIsGdm ? '@' : '#'}
              </span>
              {legacyMainIsGdm ? (
                <div className='min-w-0'>
                  <h1 className='truncate text-base font-semibold'>{legacyChannelHeaderTitle}</h1>
                  <p className='truncate text-xs text-zinc-500'>
                    {selectedGroupDm?.memberCount ?? 0} members · group DM
                  </p>
                </div>
              ) : (
                <div className='flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 sm:flex-nowrap sm:items-center'>
                  <h1 className='max-w-[min(40vw,220px)] shrink-0 truncate text-base font-semibold sm:max-w-[280px]'>
                    {legacyChannelHeaderTitle}
                  </h1>
                  {legacyChannelTopicOrKey ? (
                    <>
                      <span
                        className='hidden h-3.5 w-px shrink-0 bg-zinc-700 sm:block'
                        aria-hidden
                      />
                      <p
                        className='min-w-0 flex-1 truncate text-xs leading-snug text-zinc-500'
                        title={legacyChannelTopicLine || undefined}
                      >
                        {legacyChannelTopicOrKey}
                      </p>
                    </>
                  ) : null}
                </div>
              )}
            </div>
            <div className='flex shrink-0 items-center gap-0.5'>
          <Button
                type='button'
            variant='ghost'
            size='icon'
                disabled={legacyMainIsGdm}
                className={`h-9 w-9 shrink-0 rounded-lg ${hasLegacyPins && !legacyMainIsGdm ? 'bg-[#7c4dff]/25 text-violet-200' : 'text-zinc-400'}`}
                title='Pinned messages'
                onClick={() => {
                  setLegacyThreadRootId(null);
                  setHeaderDrawer((d) => (d === 'pins' ? 'none' : 'pins'));
                }}
              >
                <Icons.pin className='h-4 w-4' />
          </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={legacyMainIsGdm}
                className='h-9 w-9 shrink-0 rounded-lg text-zinc-400 hover:bg-zinc-800'
                title='Search messages'
                onClick={() => {
                  setLegacyThreadRootId(null);
                  setHeaderDrawer((d) => (d === 'search' ? 'none' : 'search'));
                }}
              >
                <Icons.search className='h-4 w-4' />
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={legacyMainIsGdm || !selectedGroupId}
                className={`h-9 w-9 shrink-0 rounded-lg ${
                  legacyGroupDetail?.mute?.muted
                    ? 'bg-[#7c4dff]/25 text-violet-200'
                    : 'text-zinc-400 hover:bg-zinc-800'
                }`}
                title='Notifications & mute'
                onClick={() => setNotificationPanelOpen(true)}
              >
                {legacyGroupDetail?.mute?.muted ? (
                  <Icons.bellOff className='h-4 w-4' />
                ) : (
                  <Icons.notification className='h-4 w-4' />
                )}
              </Button>
              <Button
                type='button'
                variant='ghost'
                size='icon'
                disabled={legacyMainIsGdm}
                className='h-9 w-9 shrink-0 rounded-lg text-zinc-400 hover:bg-zinc-800'
                title='Members'
                onClick={() => {
                  setLegacyThreadRootId(null);
                  setHeaderDrawer((d) => (d === 'members' ? 'none' : 'members'));
                }}
              >
                <Icons.teams className='h-4 w-4' />
              </Button>
              <div className='ml-0.5 flex shrink-0 items-center gap-1 rounded-full border border-zinc-800 bg-zinc-900/80 px-2 py-1 text-[11px] text-zinc-400'>
                <span className='h-1.5 w-1.5 shrink-0 rounded-full bg-emerald-400' title='Online in channel' />
                {legacyMainIsGdm
                  ? selectedGroupDm?.memberCount ?? '—'
                  : legacyGroupDetail?.memberCount ?? legacyMembersData?.results?.length ?? '—'}
        </div>
            </div>
          </header>

          {hasLegacyPins && !legacyMainIsGdm ? (
            <div className='flex shrink-0 items-center gap-2.5 border-b border-amber-400/25 bg-amber-500/10 px-4 py-2 text-xs text-amber-50'>
              <Icons.pin className='h-3.5 w-3.5 shrink-0 text-red-400' aria-hidden />
              <span className='min-w-0 flex-1 truncate'>
                <span className='font-semibold'>Pinned:</span>{' '}
                <span className='text-amber-100/90'>{firstLegacyPinBannerText}</span>
              </span>
              <button
                type='button'
                className='shrink-0 text-[11px] font-semibold text-amber-200 underline-offset-2 hover:text-amber-50 hover:underline'
                onClick={() => {
                  setLegacyThreadRootId(null);
                  setHeaderDrawer('pins');
                }}
              >
                View all
              </button>
            </div>
          ) : null}

          <div className='flex min-h-0 flex-1 overflow-hidden'>
            <div ref={legacyMessagesScrollRef} className='min-w-0 flex-1 overflow-y-auto px-4 py-3'>
          {hasMore && (
                <div className='mb-3 flex justify-center'>
                  <Button
                    variant='outline'
                    size='sm'
                    className='border-zinc-700 bg-transparent text-xs text-zinc-300'
                    onClick={loadOlder}
                    disabled={loadingMore}
                  >
                    {loadingMore ? 'Loading…' : 'Load older'}
              </Button>
            </div>
          )}
          {displayMessages.length === 0 ? (
                <div className='py-12 text-center text-sm text-zinc-500'>No messages yet.</div>
              ) : (
                displayMessages.flatMap((msg, index) => {
                  const prev = index > 0 ? displayMessages[index - 1] : null;
                  const showDaySep =
                    !prev || calendarDayKey(prev.createdAt) !== calendarDayKey(msg.createdAt);
                  const clusterBreak = startsNewMessageCluster(prev, msg);
              const isMine = Number(msg.senderId) === Number(user?.id);
              const senderName = isMine ? 'You' : msg.sender?.full_name || 'Member';
                  const sid = msg.senderId != null ? Number(msg.senderId) : null;
                  const roleLabel = sid != null ? roleByUserId.get(sid) || 'Member' : 'Member';
                  const deleted = !!msg.deletedAt;
                  const text = deleted ? 'This message was deleted.' : formatDiscussionMessageBody(msg);
                  const nodes: ReactNode[] = [];
                  if (showDaySep) {
                    nodes.push(
                      <div key={`day-${msg.id}-${index}`} className='flex justify-center py-3' role='separator'>
                        <span className='rounded-full bg-zinc-800/90 px-3 py-0.5 text-[11px] text-zinc-400'>
                          {formatDateSeparatorLabel(msg.createdAt)}
                        </span>
                      </div>
                    );
                  }
                  nodes.push(
                <div
                  key={msg.id}
                      className={`group/msg flex w-full gap-3 ${isMine ? 'justify-end' : 'justify-start'} py-0.5`}
                    >
                      {!isMine ? (
                        <Avatar
                          className={`mt-0.5 h-9 w-9 shrink-0 border border-zinc-700 bg-zinc-800 text-xs font-bold text-zinc-100 ${clusterBreak ? '' : 'invisible'}`}
                        >
                          <AvatarFallback className='bg-transparent'>
                            {clusterBreak ? getInitials(senderName) : ''}
                          </AvatarFallback>
                        </Avatar>
                      ) : (
                        <div className='w-9 shrink-0' />
                      )}
                      <div
                        className={`flex min-w-0 max-w-[min(720px,92%)] flex-col ${isMine ? 'items-end' : 'items-start'}`}
                      >
                        {!isMine && clusterBreak ? (
                          <div className='mb-1 flex flex-wrap items-center gap-2'>
                            <span className='text-sm font-semibold text-zinc-100'>{senderName}</span>
                  <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${roleBadgeStyles(roleLabel)}`}
                  >
                              {roleLabel}
                  </span>
                            <span className='text-[11px] text-zinc-500'>{formatTime(msg.createdAt)}</span>
                          </div>
                        ) : !isMine ? (
                          <span className='mb-0.5 text-[11px] text-zinc-500 opacity-0 transition group-hover/msg:opacity-100'>
                            {formatTime(msg.createdAt)}
                          </span>
                        ) : isMine && clusterBreak ? (
                          <div className='mb-1 flex flex-wrap items-center justify-end gap-2'>
                            <span className='text-sm font-semibold text-zinc-100'>You</span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${roleBadgeStyles(myLegacyRoleLabel)}`}
                            >
                              {myLegacyRoleLabel}
                            </span>
                            <span className='text-[11px] text-zinc-400'>{formatTime(msg.createdAt)}</span>
                          </div>
                        ) : isMine ? (
                          <span className='mb-0.5 text-[11px] text-zinc-400 opacity-0 transition group-hover/msg:opacity-100'>
                            {formatTime(msg.createdAt)}
                          </span>
                        ) : null}
                        <div
                          className={`rounded-2xl px-3.5 py-2.5 text-sm leading-relaxed ${
                            isMine
                              ? 'rounded-br-md bg-[#7c4dff] text-white'
                              : 'rounded-bl-md border border-zinc-800 bg-zinc-900/60 text-zinc-100'
                          } ${deleted ? 'italic text-zinc-500' : ''}`}
                        >
                          <div className='whitespace-normal'>
                            {deleted ? (
                              <p className='whitespace-pre-wrap'>{text}</p>
                            ) : (
                              <DiscussionMessageMarkdown text={text} tone='legacy' invertOnAccent={isMine} />
                            )}
                  </div>
                          {msg.editedAt ? (
                            <span className='mt-1 block text-[10px] text-zinc-500'>(edited)</span>
                          ) : null}
                        </div>
                        {(msg.attachments?.length ?? 0) > 0 ? (
                          <div
                            className={`mt-1.5 flex w-full max-w-full flex-col gap-1 ${isMine ? 'items-end' : 'items-start'}`}
                          >
                            {(msg.attachments ?? []).map((att) => {
                              const href = att.accessUrl || att.url;
                              const label = attachmentDisplayName(att.url);
                              return (
                                <a
                                  key={att.id}
                                  href={href || '#'}
                                  target='_blank'
                                  rel='noreferrer'
                                  onClick={(e) => {
                                    if (!href) e.preventDefault();
                                  }}
                                  className={`flex max-w-full items-center gap-2 rounded-lg border border-zinc-700/90 bg-zinc-950/90 px-2.5 py-1.5 text-xs text-zinc-200 transition hover:border-[#7c4dff]/45 hover:bg-zinc-900 ${
                                    isMine ? 'flex-row-reverse text-right' : ''
                                  }`}
                                >
                                  <span className='shrink-0 rounded bg-zinc-800 px-1 py-0.5 text-[10px] font-semibold uppercase text-zinc-400'>
                                    {attachmentTypeLabel(att.fileType)}
                                  </span>
                                  <span className='min-w-0 flex-1 truncate font-medium' title={label}>
                                    {label}
                                  </span>
                                  <span className='shrink-0 text-[10px] text-zinc-500'>
                                    {formatFileSizeBytes(att.size)}
                                  </span>
                                </a>
                              );
                            })}
                          </div>
                        ) : null}
                        {!legacyMainIsGdm && selected?.groupId && (msg.threadPreview?.replyCount ?? 0) > 0 ? (
                          <button
                            type='button'
                            onClick={() => {
                              setHeaderDrawer('none');
                              setLegacyThreadRootId(msg.id);
                            }}
                            className='mt-1.5 flex w-full max-w-full items-center gap-2 rounded-md border border-zinc-800 border-l-[3px] border-l-[#7c4dff]/80 bg-zinc-900/35 py-1.5 pl-2 pr-2 text-left text-xs text-zinc-300 transition hover:bg-zinc-900/70'
                          >
                            <div className='flex shrink-0 -space-x-1.5'>
                              {(msg.threadPreview?.previewSenders ?? []).slice(0, 3).map((s) => (
                                <Avatar
                                  key={`${msg.id}-tp-${s.id}`}
                                  className='h-6 w-6 border border-zinc-800 bg-zinc-800 text-[9px]'
                                >
                                  <AvatarFallback className='bg-transparent text-[9px]'>
                                    {getInitials(s.full_name)}
                                  </AvatarFallback>
                                </Avatar>
                              ))}
                            </div>
                            <span className='min-w-0 flex-1 truncate'>
                              <span className='font-medium text-zinc-200'>
                                {msg.threadPreview?.replyCount}{' '}
                                {msg.threadPreview?.replyCount === 1 ? 'reply' : 'replies'}
                              </span>
                              {msg.threadPreview?.lastReplyAt ? (
                                <span className='text-zinc-500'> · {formatTime(msg.threadPreview.lastReplyAt)}</span>
                              ) : null}
                            </span>
                            <Icons.chat className='h-3.5 w-3.5 shrink-0 text-zinc-500' aria-hidden />
                          </button>
                        ) : null}
                        <DiscussionReactionPillRow
                          messageId={msg.id}
                          reactions={msg.reactions}
                          myUserId={user?.id}
                          tone='legacy'
                          align={isMine ? 'end' : 'start'}
                          onToggle={toggleReaction}
                        />
                        <div
                          className={`mt-1 flex flex-wrap items-center gap-2 opacity-0 transition group-hover/msg:opacity-100 ${isMine ? 'justify-end' : 'justify-start'}`}
                        >
                          {QUICK_REACTIONS.map((emoji) => (
                            <button
                              key={`${msg.id}-q-${emoji}`}
                              type='button'
                              title='React'
                              className='rounded px-1 text-sm text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
                              onClick={() => void toggleReaction(msg.id, emoji, msg.reactions)}
                            >
                              {emoji}
                            </button>
                          ))}
                          {!legacyMainIsGdm && selected?.groupId ? (
                            <button
                              type='button'
                              className='text-[11px] text-zinc-500 hover:text-zinc-200'
                              onClick={() => {
                                setHeaderDrawer('none');
                                setLegacyThreadRootId(msg.id);
                              }}
                            >
                              Reply in thread
                            </button>
                          ) : null}
                          {selected?.myCanModerate ? (
                            <button
                              type='button'
                              className='text-[11px] text-zinc-500 hover:text-zinc-200'
                              onClick={() =>
                                void (legacyPinsData?.results?.some((p) => p.messageId === msg.id)
                                  ? unpinLegacyMessage(msg.id)
                                  : pinLegacyMessage(msg.id))
                              }
                            >
                              {legacyPinsData?.results?.some((p) => p.messageId === msg.id) ? 'Unpin' : 'Pin'}
                            </button>
                          ) : null}
                        </div>
                  </div>
                </div>
              );
                  return nodes;
            })
          )}
        </div>

            {!legacyMainIsGdm && legacyThreadRootId != null ? (
              <aside className='hidden w-[min(380px,40vw)] min-w-[260px] max-w-[420px] shrink-0 flex-col border-l border-zinc-800 bg-[#101014] lg:flex'>
                <div className='flex shrink-0 items-center justify-between gap-2 border-b border-zinc-800 px-3 py-2'>
                  <div className='min-w-0 flex-1'>
                    <p className='text-xs font-semibold uppercase tracking-wide text-zinc-500'>Thread</p>
                    <p className='truncate text-[11px] text-zinc-300'>
                      {(getDiscussionMessagePlaintext(legacyThreadRootMessage ?? {}) ?? '').trim().slice(0, 96) ||
                        `Message #${legacyThreadRootId}`}
                      {(getDiscussionMessagePlaintext(legacyThreadRootMessage ?? {}) ?? '').trim().length > 96
                        ? '…'
                        : ''}
                    </p>
                  </div>
                  <Button
                    type='button'
                    variant='ghost'
                    size='sm'
                    className='h-7 shrink-0 text-xs text-zinc-500'
                    onClick={() => setLegacyThreadRootId(null)}
                  >
                    Close
                  </Button>
                </div>
                <div className='flex min-h-0 flex-1 flex-col overflow-y-auto px-3 py-2 text-sm'>
                  {legacyThreadRootMessage ? (
                    <div className='mb-3 rounded-lg border border-zinc-800/80 bg-zinc-900/30 p-2.5'>
                      <div className='mb-1 flex flex-wrap items-center gap-2 text-[11px]'>
                        <span className='font-semibold text-zinc-100'>
                          {Number(legacyThreadRootMessage.senderId) === Number(user?.id)
                            ? 'You'
                            : legacyThreadRootMessage.sender?.full_name || 'Member'}
                        </span>
                        <span className='text-zinc-500'>{formatTime(legacyThreadRootMessage.createdAt)}</span>
                      </div>
                      <div className='text-xs leading-relaxed text-zinc-200'>
                        {legacyThreadRootMessage.deletedAt ? (
                          'This message was deleted.'
                        ) : (
                          <DiscussionMessageMarkdown
                            text={formatDiscussionMessageBody(legacyThreadRootMessage)}
                            tone='legacy'
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <p className='mb-3 text-center text-xs text-zinc-500'>Original message is not in loaded history.</p>
                  )}
                  {legacyThreadMessages.length === 0 ? (
                    <p className='py-4 text-center text-xs text-zinc-500'>No replies yet.</p>
                  ) : (
                    legacyThreadMessages.map((tm) => {
                      const tmMine = Number(tm.senderId) === Number(user?.id);
                      const tmName = tmMine ? 'You' : tm.sender?.full_name || 'Member';
                      const tmSid = tm.senderId != null ? Number(tm.senderId) : null;
                      const tmRole = tmSid != null ? roleByUserId.get(tmSid) || 'Member' : 'Member';
                      const tmDel = !!tm.deletedAt;
                      const tmText = tmDel ? 'This message was deleted.' : formatDiscussionMessageBody(tm);
                      return (
                        <div
                          key={tm.id}
                          className={`group/tmr mb-3 rounded-lg border p-2.5 last:mb-1 ${
                            tm.isAcceptedAnswer
                              ? 'border-emerald-500/35 bg-emerald-950/15'
                              : 'border-zinc-800/80 bg-zinc-900/35'
                          }`}
                        >
                          <div className='mb-1 flex flex-wrap items-center gap-2'>
                            <span className='text-xs font-semibold text-zinc-100'>{tmName}</span>
                            <span
                              className={`rounded-md px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-wide ${roleBadgeStyles(tmRole)}`}
                            >
                              {tmRole}
                            </span>
                            {tm.isAcceptedAnswer ? (
                              <span className='rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-semibold uppercase text-emerald-200'>
                                Answer
                              </span>
                            ) : null}
                            <span className='ml-auto text-[10px] text-zinc-500'>{formatTime(tm.createdAt)}</span>
                          </div>
                          <div className='text-xs leading-relaxed text-zinc-200'>
                            {tmDel ? tmText : <DiscussionMessageMarkdown text={tmText} tone='legacy' />}
                          </div>
                          {!tmDel ? (
                            <DiscussionReactionPillRow
                              messageId={tm.id}
                              reactions={tm.reactions}
                              myUserId={user?.id}
                              tone='legacy'
                              onToggle={toggleReaction}
                            />
                          ) : null}
                          <div className='mt-1 flex flex-wrap items-center gap-2 opacity-0 transition group-hover/tmr:opacity-100'>
                            {QUICK_REACTIONS.map((emoji) => (
                <button
                                key={`${tm.id}-tq-${emoji}`}
                  type='button'
                                className='rounded px-1 text-sm text-zinc-500 hover:bg-zinc-800 hover:text-zinc-200'
                                onClick={() => void toggleReaction(tm.id, emoji, tm.reactions)}
                >
                                {emoji}
                </button>
                            ))}
                            {canMarkLegacyAcceptedAnswer ? (
                <button
                  type='button'
                                className='text-[11px] text-violet-300 hover:text-violet-100'
                                onClick={() =>
                                  void markLegacyAcceptedAnswer(tm.id, !tm.isAcceptedAnswer)
                                }
                >
                                {tm.isAcceptedAnswer ? 'Unmark answer' : 'Mark as answer'}
                </button>
                            ) : null}
              </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </aside>
            ) : null}

            {headerDrawer !== 'none' ? (
              <aside className='hidden w-[300px] shrink-0 border-l border-zinc-800 bg-[#101014] lg:flex lg:flex-col'>
                <div className='flex items-center justify-between border-b border-zinc-800 px-3 py-2'>
                  <span className='text-xs font-semibold uppercase tracking-wide text-zinc-400'>
                    {headerDrawer === 'pins' && 'Pinned'}
                    {headerDrawer === 'search' && 'Search'}
                    {headerDrawer === 'members' && 'Members'}
                  </span>
                <Button
                  type='button'
                  variant='ghost'
                    size='sm'
                    className='h-7 text-xs text-zinc-500'
                    onClick={() => setHeaderDrawer('none')}
                >
                    Close
                </Button>
                </div>
                <div className='flex-1 overflow-y-auto p-3 text-sm'>
                  {headerDrawer === 'pins' ? (
                    legacyPinsLoading ? (
                      <div className='py-6 text-center text-xs text-zinc-500'>Loading pins…</div>
                    ) : legacyPinRows.length === 0 ? (
                      <div className='py-6 text-center text-xs text-zinc-500'>
                        No pinned messages in this channel.
                      </div>
                    ) : (
                      <ul className='space-y-3'>
                        {legacyPinRows.map((p, idx) => (
                          <li
                            key={p.id}
                            className='rounded-lg border border-zinc-800/90 bg-zinc-900/60 p-2.5'
                          >
                            <div className='mb-1.5 flex items-center justify-between gap-2 text-[10px] uppercase tracking-wide text-zinc-500'>
                              <span>Pin {idx + 1}</span>
                              <span>{formatTime(p.pinnedAt)}</span>
              </div>
                            <p className='line-clamp-5 text-xs leading-relaxed text-zinc-200'>
                              {formatDiscussionMessageBody(p.message ?? {}) ||
                                `Message #${p.messageId}`}
                            </p>
                            {p.pinnedBy?.full_name ? (
                              <p className='mt-1.5 text-[10px] text-zinc-500'>
                                Pinned by {p.pinnedBy.full_name}
                              </p>
                            ) : null}
                          </li>
                        ))}
                      </ul>
                    )
                  ) : null}
                  {headerDrawer === 'search' ? (
                    <div className='space-y-2'>
                      <Input
                        placeholder='Search messages…'
                        value={feedSearch}
                        onChange={(e) => setFeedSearch(e.target.value)}
                        className='h-9 border-zinc-800 bg-zinc-900 text-xs text-zinc-100'
                      />
                      <ul className='space-y-2 text-xs'>
                        {filteredMessagesForSearchDrawer.map((m) => (
                          <li key={m.id} className='rounded border border-zinc-800/80 p-2 text-zinc-400'>
                            <span className='font-medium text-zinc-300'>{m.sender?.full_name}</span>:{' '}
                            {formatDiscussionMessageBody(m).slice(0, 120)}
                          </li>
                        ))}
                      </ul>
            </div>
                  ) : null}
                  {headerDrawer === 'members' ? (
                    <div className='space-y-2'>
                      <Input
                        placeholder='Filter members…'
                        value={memberSearch}
                        onChange={(e) => setMemberSearch(e.target.value)}
                        className='h-9 border-zinc-800 bg-zinc-900 text-xs text-zinc-100'
                      />
                      <ul className='space-y-2'>
                        {filteredMembersList.map((r) => (
                          <li
                            key={r.userId}
                            className='flex items-center gap-2 rounded-lg border border-zinc-800/60 p-2'
                          >
                            <Avatar className='h-8 w-8 border border-zinc-700'>
                              <AvatarFallback className='bg-zinc-800 text-[10px]'>
                                {getInitials(r.user.full_name)}
                              </AvatarFallback>
                            </Avatar>
                            <div className='min-w-0 flex-1'>
                              <div className='truncate text-xs font-medium text-zinc-200'>{r.user.full_name}</div>
                              <span
                                className={`mt-0.5 inline-block rounded px-1.5 py-0.5 text-[9px] font-semibold uppercase ${roleBadgeStyles(r.role)}`}
                              >
                                {r.role}
                              </span>
          </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              </aside>
            ) : null}
          </div>

          <TypingIndicatorBar names={typingIndicatorNames} tone='legacy' />

          <form onSubmit={handleSend} className='sticky bottom-8 z-10 relative shrink-0 border-t border-zinc-800 bg-[#121216] p-3'>
            {!legacyMainIsGdm && legacyThreadRootId != null ? (
              <p className='mb-2 flex items-center gap-1.5 px-1 text-[11px] text-zinc-500'>
                <Icons.chat className='h-3.5 w-3.5 shrink-0' aria-hidden />
                Replying in this thread — your message will link to the conversation above.
              </p>
            ) : null}
            {!hybrid && legacyGroupDetail?.qaChannel && !legacyMainIsGdm && legacyThreadRootId == null ? (
              <div className='mb-2 flex flex-wrap items-center gap-4 px-1 text-[11px] text-zinc-500'>
                <label className='flex cursor-pointer items-center gap-2'>
                  <input
                    type='checkbox'
                    className='rounded border-zinc-700 bg-zinc-900'
                    checked={postAsQuestion}
                    onChange={(e) => {
                      setPostAsQuestion(e.target.checked);
                      if (!e.target.checked) setSendAnonymously(false);
                    }}
                  />
                  Post as question
                </label>
                <label className='flex cursor-pointer items-center gap-2'>
                  <input
                    type='checkbox'
                    className='rounded border-zinc-700 bg-zinc-900'
                    checked={sendAnonymously}
                    onChange={(e) => setSendAnonymously(e.target.checked)}
                    disabled={!postAsQuestion}
                  />
                  Ask anonymously
                </label>
              </div>
            ) : null}
            <DiscussionRichComposer
              variant='legacy'
              value={message}
              onChange={(v) => {
                setMessage(v);
                pulseComposerTyping(v);
              }}
              placeholder={
                legacyMainIsGdm
                  ? `Message @${legacyGdmTitle.split(/\s+/)[0] || 'chat'}…`
                  : legacyThreadRootId != null
                    ? 'Reply in thread…'
                    : `Message #${(selected?.name || 'channel').replace(/^#\s*/, '').split(/\s+/)[0] || 'general'}…`
              }
              disabled={(!selected?.groupId && !selectedGroupDmId) || isPending}
              canSend={!!(selected?.groupId || selectedGroupDmId)}
              isPending={isPending}
              mentionMembers={legacyMainIsGdm ? undefined : legacyComposerMentionMembers}
              onAttach={() =>
                toast.message('Upload flow — use hybrid channel or wire legacy uploads next.')
              }
            />
        </form>
      </div>
    </div>
    </div>
    <DiscussionNotificationsPanel
      open={notificationPanelOpen}
      onOpenChange={setNotificationPanelOpen}
      tone={hybrid ? 'hybrid' : 'legacy'}
      serverId={hybrid && selectedServerId != null ? selectedServerId : null}
      channels={hybrid ? channels : []}
      legacyGroupId={!hybrid && !selectedGroupDmId && selectedGroupId != null ? selectedGroupId : null}
      legacyGroupName={legacyGroupDetail?.name ?? selected?.name ?? null}
    />
    </>
  );
}
