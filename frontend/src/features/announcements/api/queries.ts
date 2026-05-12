import { useMutation, useQuery, useQueryClient } from '@/lib/async-query';
import {
  getAnnouncements,
  createAnnouncement,
  markAnnouncementAsRead,
  deleteAnnouncement,
  getAnnouncementUnreadCount,
  togglePinAnnouncement,
  updateAnnouncement
} from './service';
import { Announcement, CreateAnnouncementDTO } from './types';
import { toast } from 'sonner';

export const useAnnouncements = () => {
  return useQuery({
    queryKey: ['announcements'],
    queryFn: getAnnouncements,
    refetchInterval: 120_000,
    staleTime: 60_000
  });
};

export const useAnnouncementUnreadCount = () => {
  return useQuery({
    queryKey: ['announcements', 'unread-count'],
    queryFn: getAnnouncementUnreadCount,
    refetchInterval: 120_000,
    staleTime: 60_000
  });
};

export const useCreateAnnouncement = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (data: CreateAnnouncementDTO | FormData) => createAnnouncement(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
      toast.success('Announcement posted successfully');
    },
    onError: (error: any) => {
      toast.error('Failed to post announcement', {
        description: error.message
      });
    }
  });
};

export const useMarkAsRead = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number) => markAnnouncementAsRead(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
      queryClient.invalidateQueries({ queryKey: ['announcements', 'unread-count'] });
    }
  });
};

export const useDeleteAnnouncement = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number) => deleteAnnouncement(id),
    onMutate: async (id: number) => {
      await queryClient.cancelQueries({ queryKey: ['announcements'] });
      const previous = queryClient.getQueryData<Announcement[]>(['announcements']);
      queryClient.setQueryData<Announcement[]>(['announcements'], (current = []) =>
        current.filter((item) => String(item.id) !== String(id))
      );
      return { previous };
    },
    onError: (error: any, _id, context: unknown) => {
      const previous =
        context && typeof context === 'object' && 'previous' in context
          ? (context as { previous: Announcement[] }).previous
          : undefined;
      if (previous) {
        queryClient.setQueryData(['announcements'], previous);
      }
      toast.error('Failed to delete announcement', {
        description: error.message
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
      toast.success('Announcement deleted');
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
    }
  });
};

export const useToggleAnnouncementPin = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (id: number) => togglePinAnnouncement(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
      toast.success('Announcement pin status updated');
    },
    onError: (error: any) => {
      toast.error('Failed to update pin status', {
        description: error.message
      });
    }
  });
};

export const useUpdateAnnouncement = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ id, data }: { id: number; data: Partial<CreateAnnouncementDTO> }) =>
      updateAnnouncement(id, data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['announcements'] });
      toast.success('Announcement updated');
    },
    onError: (error: any) => {
      toast.error('Failed to update announcement', {
        description: error.message
      });
    }
  });
};
