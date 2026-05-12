import { apiClient } from '@/lib/api-client';

export interface Department {
  id: number;
  name: string;
  code: string;
  description?: string;
  facultyId: number;
  faculty?: {
    id: number;
    name: string;
  };
  levels?: {
    id: number;
    level: string;
  }[];
  created_at?: string;
  updated_at?: string;
}

export interface DepartmentsResponse {
  message: string;
  departments: Department[];
}

export const fetchDepartments = async () => {
  return apiClient<DepartmentsResponse>('/departments');
};

export interface CreateDepartmentPayload {
  name: string;
  code: string;
  facultyId: number;
}

export const createDepartment = async (payload: CreateDepartmentPayload) => {
  return apiClient<{ message: string; department: Department }>('/departments', {
    method: 'POST',
    body: JSON.stringify(payload)
  });
};

export interface UpdateDepartmentPayload extends CreateDepartmentPayload {
  id: number;
}

export const updateDepartment = async (payload: UpdateDepartmentPayload) => {
  const { id, ...body } = payload;
  return apiClient<{ message: string; department: Department }>(`/departments/${id}`, {
    method: 'PUT',
    body: JSON.stringify(body)
  });
};

export const deleteDepartment = async (id: number) => {
  return apiClient<{ message: string }>(`/departments/${id}`, { method: 'DELETE' });
};
