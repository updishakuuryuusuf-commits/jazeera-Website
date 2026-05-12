import { useMutation, useQuery, useQueryClient } from '@/lib/async-query';
import {
  createProgram,
  deleteProgram,
  fetchPrograms,
  updateProgram,
  type CreateProgramPayload,
  type UpdateProgramPayload
} from './service';

export const usePrograms = () =>
  useQuery({
    queryKey: ['programs'],
    queryFn: fetchPrograms
  });

export const useCreateProgram = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: CreateProgramPayload) => createProgram(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['programs'] });
    }
  });
};

export const useUpdateProgram = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (payload: UpdateProgramPayload) => updateProgram(payload),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['programs'] });
    }
  });
};

export const useDeleteProgram = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => deleteProgram(id),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['programs'] });
    }
  });
};
