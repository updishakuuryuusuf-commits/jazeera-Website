'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import PageContainer from '@/components/layout/page-container';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useDepartments } from '@/features/departments/api/queries';
import { useCreateProgram } from '@/features/programs/api/queries';
import { toast } from 'sonner';

export default function NewProgramPage() {
  const router = useRouter();
  const { data: departmentsData, isLoading: departmentsLoading } = useDepartments();
  const createProgram = useCreateProgram();
  const departments = departmentsData?.departments || [];

  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [level, setLevel] = useState<'UNDERGRADUATE' | 'POSTGRADUATE'>('UNDERGRADUATE');
  const [departmentId, setDepartmentId] = useState<string>('');

  const selectedDepartment = useMemo(
    () => departments.find((d) => String(d.id) === departmentId),
    [departments, departmentId]
  );

  const levelOptions = useMemo(() => {
    const levels = selectedDepartment?.levels || [];
    if (!levels.length) return ['UNDERGRADUATE', 'POSTGRADUATE'];
    return levels.map((l) => l.level) as Array<'UNDERGRADUATE' | 'POSTGRADUATE'>;
  }, [selectedDepartment]);

  const canSubmit =
    name.trim().length > 1 &&
    code.trim().length > 1 &&
    departmentId &&
    levelOptions.includes(level) &&
    !createProgram.isPending;

  function onDepartmentChange(value: string) {
    setDepartmentId(value);
    const dept = departments.find((d) => String(d.id) === value);
    const supported = (dept?.levels || []).map((l) => l.level);
    if (supported.length > 0 && !supported.includes(level)) {
      setLevel(supported[0] as 'UNDERGRADUATE' | 'POSTGRADUATE');
    }
  }

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canSubmit) return;
    try {
      await createProgram.mutateAsync({
        name: name.trim(),
        code: code.trim().toUpperCase(),
        level,
        departmentId: Number(departmentId)
      });
      toast.success('Program created successfully');
      router.push('/dashboard/programs');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Failed to create program';
      toast.error(message);
    }
  }

  return (
    <PageContainer
      pageTitle='Add Program'
      pageDescription='Create a new academic program and assign it to a department.'
    >
      <Card className='max-w-2xl'>
        <CardHeader>
          <CardTitle>New Program</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className='space-y-4'>
            <div className='space-y-2'>
              <Label htmlFor='program-name'>Program Name</Label>
              <Input
                id='program-name'
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder='e.g. BSc Computer Science'
                required
              />
            </div>

            <div className='space-y-2'>
              <Label htmlFor='program-code'>Program Code</Label>
              <Input
                id='program-code'
                value={code}
                onChange={(e) => setCode(e.target.value)}
                placeholder='e.g. BSC-CS'
                required
              />
            </div>

            <div className='space-y-2'>
              <Label>Department</Label>
              <Select value={departmentId} onValueChange={onDepartmentChange} disabled={departmentsLoading}>
                <SelectTrigger>
                  <SelectValue placeholder={departmentsLoading ? 'Loading departments...' : 'Select department'} />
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
                value={level}
                onValueChange={(v) => setLevel(v as 'UNDERGRADUATE' | 'POSTGRADUATE')}
              >
                <SelectTrigger>
                  <SelectValue placeholder='Select level' />
                </SelectTrigger>
                <SelectContent>
                  {levelOptions.map((l) => (
                    <SelectItem key={l} value={l}>
                      {l}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className='flex items-center justify-end gap-2 pt-2'>
              <Button asChild type='button' variant='outline'>
                <Link href='/dashboard/programs'>Cancel</Link>
              </Button>
              <Button type='submit' disabled={!canSubmit}>
                {createProgram.isPending ? 'Creating...' : 'Create Program'}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </PageContainer>
  );
}
