import { apiClient } from '@/lib/api-client';

export interface Program {
  id: number;
  name: string;
  code: string;
  level: 'UNDERGRADUATE' | 'POSTGRADUATE';
  departmentId: number;
  department?: {
    id: number;
    name: string;
  };
  created_at: string;
  updated_at: string;
}

export interface ProgramsResponse {
  message: string;
  programs: Program[];
}

export interface CreateProgramPayload {
  name: string;
  code: string;
  level: 'UNDERGRADUATE' | 'POSTGRADUATE';
  departmentId: number;
}

export const fetchPrograms = async () => {
  return apiClient<ProgramsResponse>('/programs');
};

export const createProgram = async (payload: CreateProgramPayload) => {
  return apiClient<{ message: string; program: Program }>('/programs', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
};

export interface UpdateProgramPayload extends CreateProgramPayload {
  id: number;
}

export const updateProgram = async (payload: UpdateProgramPayload) => {
  const { id, ...body } = payload;
  return apiClient<{ message: string; program: Program }>(`/programs/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });
};

export const deleteProgram = async (id: number) => {
  return apiClient<{ message: string }>(`/programs/${id}`, { method: 'DELETE' });
};
