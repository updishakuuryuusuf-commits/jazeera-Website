import { apiClient } from '@/lib/api-client';
import { Announcement, CreateAnnouncementDTO } from './types';

let diagnosticForceApiFailure = false;

/** Used by announcement page diagnostics (`__ANNOUNCEMENT_DIAG__`). */
export function setAnnouncementDiagnosticForceApiFailure(value: boolean) {
  diagnosticForceApiFailure = value;
}

export const getAnnouncements = async () => {
  if (diagnosticForceApiFailure) {
    throw new Error('Simulated announcements API failure (diagnostics)');
  }
  const response = await apiClient<
    Announcement[] | { data?: Announcement[]; results?: Announcement[] }
  >('/announcements');
  if (Array.isArray(response)) return response;
  if (Array.isArray(response?.results)) return response.results;
  return Array.isArray(response?.data) ? response.data : [];
};

export type AnnouncementMeVisibilityResponse = {
  visibilityUser: {
    id: number;
    role: string;
    facultyIds?: number[];
    departmentIds?: number[];
    batchIds?: number[];
    sectionIds?: number[];
  };
  deanPrimaryFacultyId: number | null;
};

export const getAnnouncementMeVisibility = async () => {
  return apiClient<AnnouncementMeVisibilityResponse>('/announcements/me-visibility');
};

export const getAnnouncementUnreadCount = async () => {
  return apiClient<{ unreadCount: number }>('/announcements/unread-count');
};

export const createAnnouncement = async (data: CreateAnnouncementDTO | FormData) => {
  if (data instanceof FormData) {
    return apiClient<Announcement>('/announcements', { method: 'POST', body: data }, true);
  }
  return apiClient<Announcement>(
    '/announcements',
    {
      method: 'POST',
      body: JSON.stringify(data)
    },
    false
  );
};

export const deleteAnnouncement = async (id: number) => {
  return apiClient<{ success: boolean; id?: number }>(`/announcements/${id}`, {
    method: 'DELETE'
  });
};

export const updateAnnouncement = async (id: number, data: Partial<CreateAnnouncementDTO>) => {
  return apiClient<Announcement>(`/announcements/${id}`, {
    method: 'PATCH',
    body: JSON.stringify(data)
  });
};

export const togglePinAnnouncement = async (id: number) => {
  return apiClient<Announcement>(`/announcements/${id}/pin`, {
    method: 'PATCH'
  });
};

export const markAnnouncementAsRead = async (id: number) => {
  return apiClient<{ success: boolean }>(`/announcements/${id}/read`, {
    method: 'POST'
  });
};

/** Toggle heart reaction on an announcement (idempotent per user). */
export const toggleAnnouncementLike = async (id: number) => {
  return apiClient<{ likes: number; likedByCurrentUser: boolean }>(`/announcements/${id}/like`, {
    method: 'POST'
  });
};

export const markAnnouncementsReadBulk = async (ids: number[]) => {
  return apiClient<{ success: boolean; marked: number[] }>(`/announcements/read-bulk`, {
    method: 'POST',
    body: JSON.stringify({ ids })
  });
};
