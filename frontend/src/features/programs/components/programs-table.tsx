'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { useDeleteProgram, usePrograms, useUpdateProgram } from '../api/queries';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle
} from '@/components/ui/sheet';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { useDepartments } from '@/features/departments/api/queries';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle
} from '@/components/ui/alert-dialog';

export function ProgramsTable() {
  const { data, isLoading } = usePrograms();
  const updateMutation = useUpdateProgram();
  const deleteMutation = useDeleteProgram();
  const { data: departmentsData } = useDepartments();
  const programs = data?.programs || [];
  const departments = departmentsData?.departments || [];
  const [editingProgram, setEditingProgram] = useState<any | null>(null);
  const [deletingProgram, setDeletingProgram] = useState<any | null>(null);
  const [form, setForm] = useState({
    name: '',
    code: '',
    level: 'UNDERGRADUATE' as 'UNDERGRADUATE' | 'POSTGRADUATE',
    departmentId: ''
  });

  useEffect(() => {
    if (!editingProgram) return;
    setForm({
      name: editingProgram.name || '',
      code: editingProgram.code || '',
      level: editingProgram.level || 'UNDERGRADUATE',
      departmentId: String(editingProgram.departmentId || '')
    });
  }, [editingProgram]);

  async function handleEditSubmit() {
    if (!editingProgram) return;
    if (!form.name.trim() || !form.code.trim() || !form.departmentId) {
      toast.error('Please fill all required fields');
      return;
    }
    try {
      await updateMutation.mutateAsync({
        id: editingProgram.id,
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        level: form.level,
        departmentId: Number(form.departmentId)
      });
      toast.success('Program updated successfully');
      setEditingProgram(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to update program');
    }
  }

  async function handleDeleteConfirm() {
    if (!deletingProgram) return;
    try {
      await deleteMutation.mutateAsync(deletingProgram.id);
      toast.success('Program deleted successfully');
      setDeletingProgram(null);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : 'Failed to delete program');
    }
  }

  if (isLoading) {
    return (
      <div className='flex h-48 w-full items-center justify-center rounded-xl border bg-background'>
        <div className='h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent' />
      </div>
    );
  }

  return (
    <div className='rounded-xl border bg-background'>
      <table className='w-full text-sm'>
        <thead className='bg-muted/50 border-b'>
          <tr className='text-muted-foreground'>
            <th className='px-6 py-3 text-left font-medium'>Program Name</th>
            <th className='px-6 py-3 text-left font-medium'>Code</th>
            <th className='px-6 py-3 text-left font-medium'>Level</th>
            <th className='px-6 py-3 text-left font-medium'>Department</th>
            <th className='px-6 py-3 text-center font-medium'>Created</th>
            <th className='px-6 py-3 text-right font-medium'>Actions</th>
          </tr>
        </thead>
        <tbody>
          {programs.map((p) => (
            <tr key={p.id} className='border-b last:border-0 hover:bg-muted/40 transition'>
              <td className='px-6 py-4 font-medium'>{p.name}</td>
              <td className='px-6 py-4'>
                <Badge variant='outline'>{p.code}</Badge>
              </td>
              <td className='px-6 py-4'>
                <Badge variant='secondary'>{p.level}</Badge>
              </td>
              <td className='px-6 py-4 text-muted-foreground'>{p.department?.name}</td>
              <td className='px-6 py-4 text-center text-muted-foreground'>
                {new Date(p.created_at).toLocaleDateString()}
              </td>
              <td className='px-6 py-4 text-right space-x-2'>
                <Button variant='ghost' size='sm' onClick={() => setEditingProgram(p)}>
                  Edit
                </Button>
                <Button
                  variant='ghost'
                  size='sm'
                  className='text-red-500'
                  onClick={() => setDeletingProgram(p)}
                >
                  Delete
                </Button>
              </td>
            </tr>
          ))}
          {programs.length === 0 && (
            <tr>
              <td colSpan={6} className='text-center py-10 text-muted-foreground'>
                No academic programs found.
              </td>
            </tr>
          )}
        </tbody>
      </table>

      <Sheet open={!!editingProgram} onOpenChange={(open) => !open && setEditingProgram(null)}>
        <SheetContent className='flex flex-col'>
          <SheetHeader>
            <SheetTitle>Edit Program</SheetTitle>
            <SheetDescription>Update program details.</SheetDescription>
          </SheetHeader>
          <div className='flex-1 space-y-4 overflow-auto py-2'>
            <div className='space-y-2'>
              <Label>Program Name</Label>
              <Input
                value={form.name}
                onChange={(e) => setForm((prev) => ({ ...prev, name: e.target.value }))}
                placeholder='Program name'
              />
            </div>
            <div className='space-y-2'>
              <Label>Program Code</Label>
              <Input
                value={form.code}
                onChange={(e) => setForm((prev) => ({ ...prev, code: e.target.value }))}
                placeholder='Program code'
              />
            </div>
            <div className='space-y-2'>
              <Label>Department</Label>
              <Select
                value={form.departmentId}
                onValueChange={(value) => setForm((prev) => ({ ...prev, departmentId: value }))}
              >
                <SelectTrigger>
                  <SelectValue placeholder='Select department' />
                </SelectTrigger>
                <SelectContent>
                  {departments.map((department) => (
                    <SelectItem key={department.id} value={String(department.id)}>
                      {department.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className='space-y-2'>
              <Label>Level</Label>
              <Select
                value={form.level}
                onValueChange={(value) =>
                  setForm((prev) => ({
                    ...prev,
                    level: value as 'UNDERGRADUATE' | 'POSTGRADUATE'
                  }))
                }
              >
                <SelectTrigger>
                  <SelectValue placeholder='Select level' />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value='UNDERGRADUATE'>UNDERGRADUATE</SelectItem>
                  <SelectItem value='POSTGRADUATE'>POSTGRADUATE</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
          <SheetFooter>
            <Button type='button' variant='outline' onClick={() => setEditingProgram(null)}>
              Cancel
            </Button>
            <Button onClick={handleEditSubmit} disabled={updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </SheetFooter>
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deletingProgram} onOpenChange={(open) => !open && setDeletingProgram(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Program</AlertDialogTitle>
            <AlertDialogDescription>
              {`Are you sure you want to delete "${deletingProgram?.name}"? This action cannot be undone.`}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className='bg-red-600 text-white hover:bg-red-700'
              onClick={handleDeleteConfirm}
            >
              Delete
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
