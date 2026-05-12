'use client';

import { useEffect } from 'react';
import { io, type Socket } from 'socket.io-client';
import { useQueryClient } from '@/lib/async-query';
import { toast } from 'sonner';
import { useAuthStore } from '@/lib/auth-store';
import type { Announcement } from './types';
import type {
  AnnouncementRealtimePayload,
  AnnouncementUpdatedPayload,
  AnnouncementExpiredPayload
} from './socket-payloads';

let announcementSocket: Socket | null = null;

function getSocketUrl(): string {
  const apiUrl = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api';
  return apiUrl.endsWith('/api') ? apiUrl.slice(0, -4) : apiUrl;
}

function playNotificationSound() {
  if (typeof window === 'undefined') return;
  const AudioContextCtor =
    window.AudioContext ||
    (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioContextCtor) return;

  const context = new AudioContextCtor();
  const oscillator = context.createOscillator();
  const gain = context.createGain();

  oscillator.type = 'sine';
  oscillator.frequency.value = 880;
  gain.gain.value = 0.04;

  oscillator.connect(gain);
  gain.connect(context.destination);

  oscillator.start();
  oscillator.stop(context.currentTime + 0.12);
}

function getJwtToken(explicitToken?: string | null): string | null {
  if (explicitToken) return explicitToken;
  if (typeof window === 'undefined') return null;
  return (
    window.sessionStorage.getItem('auth_token') || window.localStorage.getItem('auth_token') || null
  );
}

const IS_NEW_DAYS = Number(process.env.NEXT_PUBLIC_ANNOUNCEMENT_NEW_DAYS) || 7;

function toAnnouncement(payload: AnnouncementRealtimePayload): Announcement {
  return {
    id: payload.id,
    title: payload.title,
    content: payload.content,
    priority: payload.priority,
    targetType: payload.targetType,
    status: payload.status as Announcement['status'],
    expiresAt: payload.expiresAt ?? undefined,
    targeting: payload.targeting,
    imageUrls: payload.imageUrls ?? [],
    targetRoles: payload.targetRoles ?? [],
    isActive: payload.isActive !== false,
    createdAt: payload.createdAt,
    createdBy: {
      id: 'system',
      name: 'System',
      role: 'SUPER_ADMIN'
    },
    isRead: false
  };
}

function isAnnouncementNewForSort(a: Announcement): boolean {
  if (a.isRead) return false;
  const created = a.createdAt || a.created_at;
  if (!created) return false;
  const ageMs = Date.now() - new Date(created).getTime();
  return ageMs >= 0 && ageMs < IS_NEW_DAYS * 24 * 60 * 60 * 1000;
}

/** Same ordering as the API list: pinned → new → createdAt desc */
export function sortAnnouncementsForDisplay(list: Announcement[]): Announcement[] {
  return [...list].sort((a, b) => {
    const ap = a.isPinned === true;
    const bp = b.isPinned === true;
    if (ap !== bp) return ap ? -1 : 1;
    const aNew = isAnnouncementNewForSort(a);
    const bNew = isAnnouncementNewForSort(b);
    if (aNew !== bNew) return aNew ? -1 : 1;
    const ac = new Date(a.createdAt || a.created_at || 0).getTime();
    const bc = new Date(b.createdAt || b.created_at || 0).getTime();
    return bc - ac;
  });
}

export type AnnouncementSocketDiagnostics = {
  /** When set, `announcement:new` is only merged if this returns true (integration / diagnostic mode). */
  shouldAcceptNewAnnouncement?: (payload: AnnouncementRealtimePayload) => boolean;
  onAnnouncementNew?: (payload: AnnouncementRealtimePayload, accepted: boolean) => void;
  onAnnouncementUpdated?: (payload: AnnouncementUpdatedPayload) => void;
  onDuplicateBlocked?: (id: string | number) => void;
};

type UseAnnouncementSocketOptions = {
  enabled?: boolean;
  token?: string | null;
  playSound?: boolean;
  diagnostics?: AnnouncementSocketDiagnostics;
};

export function disconnectAnnouncementSocket() {
  if (announcementSocket) {
    announcementSocket.disconnect();
    announcementSocket = null;
  }
}

export function getAnnouncementSocket(): Socket | null {
  return announcementSocket;
}

export function useAnnouncementSocket(options: UseAnnouncementSocketOptions = {}) {
  const { enabled = true, token = null, playSound = false, diagnostics } = options;
  const queryClient = useQueryClient();
  const isAuthenticated = useAuthStore((state) => state.isAuthenticated);

  useEffect(() => {
    if (!enabled || !isAuthenticated) {
      disconnectAnnouncementSocket();
      return;
    }

    const jwtToken = getJwtToken(token);
    const socket =
      announcementSocket ??
      io(getSocketUrl(), {
        transports: ['websocket'],
        withCredentials: true,
        reconnection: true,
        reconnectionAttempts: Infinity,
        reconnectionDelay: 1000,
        reconnectionDelayMax: 5000,
        auth: jwtToken ? { token: jwtToken } : undefined
      });

    announcementSocket = socket;

    const handleAnnouncement = (payload: AnnouncementRealtimePayload) => {
      const accept =
        diagnostics?.shouldAcceptNewAnnouncement == null
          ? true
          : diagnostics.shouldAcceptNewAnnouncement(payload);
      diagnostics?.onAnnouncementNew?.(payload, accept);
      if (!accept) {
        return;
      }

      queryClient.setQueryData<Announcement[]>(['announcements'], (current = []) => {
        const alreadyExists = current.some((item) => String(item.id) === String(payload.id));
        if (alreadyExists) {
          diagnostics?.onDuplicateBlocked?.(payload.id);
          return current;
        }
        const next = [toAnnouncement(payload), ...current];
        return sortAnnouncementsForDisplay(next);
      });

      toast.success('New announcement', {
        description: payload.title
      });

      if (playSound) {
        playNotificationSound();
      }
      queryClient.invalidateQueries({ queryKey: ['announcements', 'unread-count'] });
    };

    const handleAnnouncementUpdated = (payload: AnnouncementUpdatedPayload) => {
      if (payload == null || payload.id == null) return;
      diagnostics?.onAnnouncementUpdated?.(payload);
      queryClient.setQueryData<Announcement[]>(['announcements'], (current = []) => {
        const idx = current.findIndex((item) => String(item.id) === String(payload.id));
        if (idx === -1) return current;
        const next = [...current];
        const prev = next[idx]!;
        next[idx] = {
          ...prev,
          isPinned: payload.isPinned,
          updatedAt: payload.updatedAt,
          ...(payload.status != null ? { status: payload.status as Announcement['status'] } : {}),
          ...(payload.expiresAt !== undefined ? { expiresAt: payload.expiresAt } : {})
        };
        return sortAnnouncementsForDisplay(next);
      });
    };

    const handleAnnouncementExpired = (payload: AnnouncementExpiredPayload) => {
      if (payload?.id == null) return;
      queryClient.setQueryData<Announcement[]>(['announcements'], (current = []) =>
        current.filter((item) => String(item.id) !== String(payload.id))
      );
      queryClient.invalidateQueries({ queryKey: ['announcements', 'unread-count'] });
    };

    socket.on('announcement:new', handleAnnouncement);
    socket.on('announcement:updated', handleAnnouncementUpdated);
    socket.on('announcement:expired', handleAnnouncementExpired);

    return () => {
      socket.off('announcement:new', handleAnnouncement);
      socket.off('announcement:updated', handleAnnouncementUpdated);
      socket.off('announcement:expired', handleAnnouncementExpired);
    };
  }, [enabled, isAuthenticated, playSound, queryClient, token, diagnostics]);
}
