'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetFooter } from '@/components/ui/sheet';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { CreateAnnouncementDTO, AnnouncementPriority, AnnouncementTargetType } from '../api/types';
import type { Announcement } from '../api/types';
import { ImagePicker } from './image-picker';
import { Icons } from '@/components/icons';
import { useAuthStore } from '@/lib/auth-store';
import { toast } from 'sonner';
import { useQuery } from '@/lib/async-query';
import { apiClient } from '@/lib/api-client';
import { AnnouncementRichEditor } from './announcement-rich-editor';
import { cn } from '@/lib/utils';

function htmlToPlain(html: string) {
  if (typeof document === 'undefined') return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const d = document.createElement('div');
  d.innerHTML = html;
  return (d.textContent || '').replace(/\s+/g, ' ').trim();
}

/** Who should see the announcement (maps to API `targetRoles`). */
type AnnouncementTargetAudience = 'ALL' | 'STUDENT' | 'TEACHER';

function normalizeAudienceRole(role: string): string {
  const u = String(role).toUpperCase();
  return u === 'LECTURER' ? 'TEACHER' : u;
}

function audienceFromTargetRoles(roles: string[] | undefined | null): AnnouncementTargetAudience {
  const list = (roles ?? []).map(normalizeAudienceRole);
  const hasStudent = list.includes('STUDENT');
  const hasTeacher = list.includes('TEACHER');
  if (hasStudent && hasTeacher) return 'ALL';
  if (hasStudent) return 'STUDENT';
  if (hasTeacher) return 'TEACHER';
  return 'ALL';
}

/** Role strings appended to FormData / DTO; backend normalizes LECTURER → TEACHER. */
function targetRolesForAudience(audience: AnnouncementTargetAudience): string[] {
  if (audience === 'STUDENT') return ['STUDENT'];
  if (audience === 'TEACHER') return ['LECTURER'];
  return ['STUDENT', 'LECTURER'];
}

interface ImageFile {
  id: string;
  file: File;
  preview: string;
}

interface CreateDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSubmit: (data: CreateAnnouncementDTO | FormData) => Promise<void>;
  editingAnnouncement?: Announcement | null;
}

type DepartmentOption = { id: string; name: string };
type DeanBatchLite = {
  id: number | string;
  name: string;
  program?: {
    department?: { id: number | string; name: string };
    departmentId?: number | string;
  };
};

export function CreateDialog({
  open,
  onOpenChange,
  onSubmit,
  editingAnnouncement = null
}: CreateDialogProps) {
  const { user } = useAuthStore();
  const isDean = user?.role === 'DEAN';

  const [step, setStep] = useState<1 | 2>(1);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [targetType, setTargetType] = useState<AnnouncementTargetType>(
    isDean ? 'DEPARTMENT' : 'ALL'
  );
  const [selectedDepartment, setSelectedDepartment] = useState('');
  const [selectedBatch, setSelectedBatch] = useState('');
  const [selectedSection, setSelectedSection] = useState('');

  const [priority, setPriority] = useState<AnnouncementPriority>('normal');
  const [targetAudience, setTargetAudience] = useState<AnnouncementTargetAudience>('ALL');
  const [formError, setFormError] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ title?: string; content?: string }>({});
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [images, setImages] = useState<ImageFile[]>([]);
  const isEditMode = Boolean(editingAnnouncement);
  const deanFacultyId = Number((user as any)?.scope?.facultyId ?? (user as any)?.facultyId ?? 0);
  const selectedBatchId = selectedBatch ? Number(selectedBatch) : 0;
  const { data: batchesPayload } = useQuery({
    queryKey: ['announcements', 'batches'],
    queryFn: () =>
      apiClient<any[] | { batches?: any[]; results?: any[]; data?: any[] }>('/batches'),
    enabled: open
  });
  const { data: sectionsPayload } = useQuery({
    queryKey: ['announcements', 'sections', selectedBatchId],
    queryFn: () =>
      apiClient<any[] | { sections?: any[]; results?: any[]; data?: any[] }>(
        `/batch-sections?batchId=${selectedBatchId}`
      ),
    enabled: open && selectedBatchId > 0
  });
  const { data: departmentsPayload } = useQuery({
    queryKey: ['announcements', 'dean', 'departments'],
    queryFn: () => apiClient<any[] | { results?: any[]; data?: any[] }>('/departments'),
    enabled: open
  });
  const { data: meVisibilityPayload } = useQuery({
    queryKey: ['announcements', 'me-visibility', 'create-dialog'],
    queryFn: () =>
      apiClient<{ deanPrimaryFacultyId: number | null }>('/announcements/me-visibility'),
    enabled: isDean && open
  });

  const handleImagesChange = useCallback((newImages: ImageFile[]) => {
    setImages(newImages);
  }, []);

  const deanBatchesRaw: any = batchesPayload as any;
  const deanBatches: DeanBatchLite[] = Array.isArray(deanBatchesRaw)
    ? deanBatchesRaw
    : (deanBatchesRaw?.batches ?? deanBatchesRaw?.results ?? deanBatchesRaw?.data ?? []);
  const allDepartmentsRaw: any = departmentsPayload as any;
  const allDepartments = Array.isArray(allDepartmentsRaw)
    ? allDepartmentsRaw
    : (allDepartmentsRaw?.departments ??
      allDepartmentsRaw?.results ??
      allDepartmentsRaw?.data ??
      []);
  const effectiveDeanFacultyId =
    Number(meVisibilityPayload?.deanPrimaryFacultyId ?? 0) || deanFacultyId || 0;

  const departmentOptions = useMemo(() => {
    // Source of truth: departments API (real names from DB), filtered by dean faculty.
    return allDepartments
      .filter((dep: any) => {
        const depFacultyId = Number(dep?.facultyId ?? dep?.faculty?.id ?? 0);
        if (effectiveDeanFacultyId > 0) return depFacultyId === effectiveDeanFacultyId;
        return true;
      })
      .filter((dep: any) => dep?.id != null)
      .map((dep: any) => ({
        id: String(dep.id),
        name: String(dep?.name ?? `Department ${dep.id}`)
      }));
  }, [allDepartments, effectiveDeanFacultyId]);
  const batchOptions = useMemo(() => {
    if (!selectedDepartment) return [];
    return deanBatches
      .filter((b: DeanBatchLite) => {
        const depId = b.program?.department?.id ?? b.program?.departmentId;
        return String(depId) === selectedDepartment;
      })
      .map((b: DeanBatchLite) => ({ id: String(b.id), name: b.name }));
  }, [deanBatches, selectedDepartment]);
  const sectionOptions = useMemo(() => {
    const raw: any = sectionsPayload as any;
    const list = Array.isArray(raw) ? raw : (raw?.sections ?? raw?.results ?? raw?.data ?? []);
    return list.map((s: { id: number | string; name: string }) => ({
      id: String(s.id),
      name: s.name
    }));
  }, [sectionsPayload]);

  const validateStep = (): boolean => {
    const nextErrors: { title?: string; content?: string } = {};
    const plainContent = htmlToPlain(content);
    if (step === 1 && (!title.trim() || !plainContent)) {
      if (!title.trim()) nextErrors.title = 'Title is required';
      if (!plainContent) nextErrors.content = 'Content is required';
    }
    setErrors(nextErrors);
    if (Object.keys(nextErrors).length > 0) {
      const focusId = nextErrors.title ? 'title' : nextErrors.content ? 'content' : null;
      if (focusId) {
        requestAnimationFrame(() => document.getElementById(focusId)?.focus());
      }
      return false;
    }
    if (step === 2) {
      if (departmentOptions.length === 0) {
        toast.error('No departments available for your faculty yet.');
        return false;
      }
      if (
        (targetType === 'DEPARTMENT' || targetType === 'BATCH' || targetType === 'SECTION') &&
        !selectedDepartment
      ) {
        toast.error('Please select a department');
        return false;
      }
      if ((targetType === 'BATCH' || targetType === 'SECTION') && !selectedBatch) {
        toast.error('Please select a batch');
        return false;
      }
      if (targetType === 'SECTION' && !selectedSection) {
        toast.error('Please select a section');
        return false;
      }
    }
    return true;
  };

  const handleSubmit = async () => {
    setFormError(null);
    if (!validateStep()) return;

    setIsSubmitting(true);
    try {
      const plain = htmlToPlain(content);
      if (isEditMode) {
        const dto: CreateAnnouncementDTO = {
          title: title.trim(),
          content: plain,
          bodyHtml: content,
          bodyMarkdown: plain,
          priority,
          targetType,
          targetRoles: targetRolesForAudience(targetAudience),
          ...(targetType === 'DEPARTMENT' && selectedDepartment
            ? { departmentId: Number(selectedDepartment) }
            : {}),
          ...(targetType === 'BATCH' && selectedBatch ? { batchId: Number(selectedBatch) } : {}),
          ...(targetType === 'SECTION' && selectedSection
            ? { sectionId: Number(selectedSection) }
            : {})
        };
        await onSubmit(dto);
      } else {
        const payload = new FormData();
        payload.append('title', title.trim());
        payload.append('content', plain);
        payload.append('bodyHtml', content);
        payload.append('bodyMarkdown', plain);
        payload.append('priority', priority);
        payload.append('targetType', targetType);
        targetRolesForAudience(targetAudience).forEach((role) => payload.append('targetRoles', role));

        if (targetType === 'DEPARTMENT' && selectedDepartment)
          payload.append('departmentId', selectedDepartment);
        if (targetType === 'BATCH' && selectedBatch) payload.append('batchId', selectedBatch);
        if (targetType === 'SECTION' && selectedSection)
          payload.append('sectionId', selectedSection);

        images.forEach((img) => payload.append('images', img.file));
        await onSubmit(payload);
      }

      toast.success(
        isEditMode ? 'Announcement updated successfully!' : 'Announcement posted successfully!'
      );
      resetForm();
      onOpenChange(false);
    } catch {
      setFormError('Failed to post announcement. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetForm = () => {
    setStep(1);
    setTitle('');
    setContent('');
    setTargetType(isDean ? 'DEPARTMENT' : 'ALL');
    setSelectedDepartment('');
    setSelectedBatch('');
    setSelectedSection('');
    setPriority('normal');
    setTargetAudience('ALL');
    setFormError(null);
    setErrors({});
    images.forEach((img) => URL.revokeObjectURL(img.preview));
    setImages([]);
  };

  React.useEffect(() => {
    if (!open) {
      // Delay reset to allow animation to complete
      const timer = setTimeout(resetForm, 300);
      return () => clearTimeout(timer);
    }
  }, [open]);

  React.useEffect(() => {
    if (!open || !editingAnnouncement) return;
    setStep(1);
    setTitle(editingAnnouncement.title ?? '');
    setContent(editingAnnouncement.content ?? '');
    setPriority((editingAnnouncement.priority ?? 'normal') as AnnouncementPriority);
    setTargetType(
      (editingAnnouncement.targetType ?? (isDean ? 'DEPARTMENT' : 'ALL')) as AnnouncementTargetType
    );
    setTargetAudience(audienceFromTargetRoles(editingAnnouncement.targetRoles));
    setSelectedDepartment(
      editingAnnouncement.targeting?.departmentId
        ? String(editingAnnouncement.targeting.departmentId)
        : ''
    );
    setSelectedBatch(
      editingAnnouncement.targeting?.batchId ? String(editingAnnouncement.targeting.batchId) : ''
    );
    setSelectedSection(
      editingAnnouncement.targeting?.sectionId
        ? String(editingAnnouncement.targeting.sectionId)
        : ''
    );
    setImages([]);
    setFormError(null);
    setErrors({});
  }, [open, editingAnnouncement, isDean]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side='right'
        aria-describedby={undefined}
        className='w-full sm:max-w-md p-0 bg-white border-l border-gray-200 shadow-xl flex flex-col'
      >
        <SheetHeader className='px-6 pt-6 pb-4 border-b border-gray-200'>
          <div className='flex items-center justify-between'>
            <SheetTitle className='text-xl font-semibold text-gray-900'>
              {isEditMode ? 'Edit Announcement' : 'New Announcement'}
            </SheetTitle>
            <button
              type='button'
              aria-label='Close announcement modal'
              onClick={() => onOpenChange(false)}
              className='rounded-md p-1 text-gray-600 hover:bg-gray-100'
            >
              <Icons.close className='size-4' />
            </button>
          </div>
          <p className='text-xs text-gray-500'>Step {step} of 2</p>
        </SheetHeader>

        <div className='max-h-[70vh] overflow-y-auto px-6 py-5 space-y-5'>
          {formError && (
            <div className='rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-700'>
              {formError}
            </div>
          )}
          {step === 1 && (
            <>
              <div className='space-y-2'>
                <Label htmlFor='title' className='text-sm font-medium text-gray-700'>
                  Title
                </Label>
                <Input
                  id='title'
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    if (errors.title) setErrors((prev) => ({ ...prev, title: undefined }));
                  }}
                  placeholder='Enter announcement title'
                  aria-invalid={!!errors.title}
                  className='bg-gray-100 border border-gray-200 rounded-lg focus-visible:ring-2 focus-visible:ring-gray-300 h-11'
                />
                {errors.title && <p className='text-xs text-red-600'>{errors.title}</p>}
              </div>

              <div className='space-y-2'>
                <div className='flex items-center justify-between'>
                  <Label htmlFor='content' className='text-sm font-medium text-gray-700'>
                    Message
                  </Label>
                  <span
                    className={`text-xs ${htmlToPlain(content).length > 3000 ? 'text-red-500 font-bold' : 'text-muted-foreground'}`}
                  >
                    {htmlToPlain(content).length} / 3000
                  </span>
                </div>
                <AnnouncementRichEditor
                  id='content'
                  value={content}
                  onChange={(html) => {
                    setContent(html);
                    if (errors.content) setErrors((prev) => ({ ...prev, content: undefined }));
                  }}
                  placeholder='Write your announcement...'
                  aria-invalid={!!errors.content}
                />
                {errors.content && <p className='text-xs text-red-600'>{errors.content}</p>}
              </div>

              <div className='space-y-2'>
                <Label className='text-sm font-medium text-gray-700'>Images (Optional)</Label>
                <div className='rounded-lg border border-dashed border-gray-300 bg-gray-50 p-4'>
                  <div className='flex items-center gap-2 text-sm text-gray-600 mb-3'>
                    <Icons.photoPlus className='size-4' />
                    Drag and drop images or click to select
                  </div>
                  <ImagePicker images={images} onImagesChange={handleImagesChange} maxImages={10} />
                </div>
              </div>
            </>
          )}

          {step === 2 && (
            <div className='space-y-5'>
              <div className='space-y-2'>
                <Label htmlFor='priority' className='text-sm font-medium text-gray-700'>
                  Priority
                </Label>
                <Select
                  value={priority}
                  onValueChange={(val: AnnouncementPriority) => setPriority(val)}
                >
                  <SelectTrigger
                    id='priority'
                    className='bg-gray-100 border border-gray-200 rounded-lg min-h-11 focus:ring-2 focus:ring-gray-300'
                  >
                    <SelectValue placeholder='Select priority' />
                  </SelectTrigger>
                  <SelectContent className='rounded-lg'>
                    <SelectItem value='normal'>Normal</SelectItem>
                    <SelectItem value='important'>Important</SelectItem>
                    <SelectItem value='urgent'>Urgent</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <div className='space-y-2'>
                <Label htmlFor='targetAudience' className='text-sm font-medium text-gray-700'>
                  Visible to
                </Label>
                <Select
                  value={targetAudience}
                  onValueChange={(val: AnnouncementTargetAudience) => setTargetAudience(val)}
                >
                  <SelectTrigger
                    id='targetAudience'
                    className='bg-gray-100 border border-gray-200 rounded-lg min-h-11 focus:ring-2 focus:ring-gray-300'
                  >
                    <SelectValue placeholder='Who should see this?' />
                  </SelectTrigger>
                  <SelectContent className='rounded-lg'>
                    <SelectItem value='ALL'>Students & teachers</SelectItem>
                    <SelectItem value='STUDENT'>Students only</SelectItem>
                    <SelectItem value='TEACHER'>Teachers only</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              <Collapsible defaultOpen className='group overflow-hidden rounded-lg border border-gray-200'>
                <CollapsibleTrigger asChild>
                  <button
                    type='button'
                    className='flex w-full items-center justify-between gap-2 px-3 py-3 text-left hover:bg-gray-50/80 rounded-t-lg'
                  >
                    <div>
                      <p className='text-sm font-medium text-gray-900'>Advanced</p>
                      <p className='text-xs text-gray-500 mt-0.5'>
                        Department, batch, and section targeting
                      </p>
                    </div>
                    <Icons.chevronDown
                      className={cn(
                        'size-4 shrink-0 text-muted-foreground transition-transform duration-200',
                        'group-data-[state=open]:rotate-180'
                      )}
                      aria-hidden
                    />
                  </button>
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className='space-y-5 border-t border-gray-200 px-3 pb-4 pt-4'>
                    <div className='space-y-2'>
                      <Label className='text-sm font-medium text-gray-700'>Target Type</Label>
                      <Select
                        value={targetType}
                        onValueChange={(val: AnnouncementTargetType) => {
                          setTargetType(val);
                          setSelectedDepartment('');
                          setSelectedBatch('');
                          setSelectedSection('');
                        }}
                      >
                        <SelectTrigger className='bg-gray-100 border border-gray-200 rounded-lg h-11 focus:ring-2 focus:ring-gray-300'>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className='rounded-lg'>
                          {!isDean && <SelectItem value='ALL'>ALL</SelectItem>}
                          <SelectItem value='DEPARTMENT'>DEPARTMENT</SelectItem>
                          <SelectItem value='BATCH'>BATCH</SelectItem>
                          <SelectItem value='SECTION'>SECTION</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>

                    {(targetType === 'DEPARTMENT' ||
                      targetType === 'BATCH' ||
                      targetType === 'SECTION') && (
                      <div className='space-y-2'>
                        <Label className='text-sm font-medium text-gray-700'>Department</Label>
                        <Select
                          value={selectedDepartment}
                          onValueChange={(val) => {
                            setSelectedDepartment(val);
                            setSelectedBatch('');
                            setSelectedSection('');
                          }}
                        >
                          <SelectTrigger className='bg-gray-100 border border-gray-200 rounded-lg h-11 focus:ring-2 focus:ring-gray-300'>
                            <SelectValue placeholder='Select department' />
                          </SelectTrigger>
                          <SelectContent className='rounded-lg'>
                            {departmentOptions.map((d: { id: string; name: string }) => (
                              <SelectItem key={d.id} value={d.id}>
                                {d.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        {departmentOptions.length === 0 && (
                          <p className='text-xs text-red-600'>
                            No departments found in your dean faculty scope.
                          </p>
                        )}
                      </div>
                    )}

                    {(targetType === 'BATCH' || targetType === 'SECTION') && (
                      <div className='space-y-2'>
                        <Label className='text-sm font-medium text-gray-700'>Batch</Label>
                        <Select
                          value={selectedBatch}
                          onValueChange={(val) => {
                            setSelectedBatch(val);
                            setSelectedSection('');
                          }}
                        >
                          <SelectTrigger className='bg-gray-100 border border-gray-200 rounded-lg h-11 focus:ring-2 focus:ring-gray-300'>
                            <SelectValue placeholder='Select batch' />
                          </SelectTrigger>
                          <SelectContent className='rounded-lg'>
                            {batchOptions.map((b) => (
                              <SelectItem key={b.id} value={b.id}>
                                {b.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}

                    {targetType === 'SECTION' && (
                      <div className='space-y-2'>
                        <Label className='text-sm font-medium text-gray-700'>Section</Label>
                        <Select value={selectedSection} onValueChange={setSelectedSection}>
                          <SelectTrigger className='bg-gray-100 border border-gray-200 rounded-lg h-11 focus:ring-2 focus:ring-gray-300'>
                            <SelectValue placeholder='Select section' />
                          </SelectTrigger>
                          <SelectContent className='rounded-lg'>
                            {sectionOptions.map((s: { id: string; name: string }) => (
                              <SelectItem key={s.id} value={s.id}>
                                {s.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                    )}
                  </div>
                </CollapsibleContent>
              </Collapsible>
            </div>
          )}
        </div>

        <SheetFooter className='px-6 pb-6 pt-4 border-t border-gray-200 gap-3 mt-auto'>
          <Button
            variant='outline'
            onClick={() => {
              if (step === 1) onOpenChange(false);
              else setStep((prev) => (prev - 1) as 1 | 2);
            }}
            className='w-full rounded-lg border-gray-300 text-gray-700 hover:bg-gray-100'
          >
            {step === 1 ? 'Cancel' : 'Back'}
          </Button>
          {step < 2 ? (
            <Button
              onClick={() => {
                if (!validateStep()) return;
                setStep((prev) => (prev + 1) as 1 | 2);
              }}
              className='w-full rounded-lg bg-black hover:bg-gray-800 text-white'
            >
              Next
            </Button>
          ) : (
            <Button
              onClick={handleSubmit}
              disabled={isSubmitting || !title.trim() || !htmlToPlain(content)}
              className='w-full rounded-lg bg-black hover:bg-gray-800 text-white'
            >
              {isSubmitting ? (
                <>
                  <Icons.spinner className='mr-2 size-4 animate-spin' />
                  Posting...
                </>
              ) : isEditMode ? (
                'Save Changes'
              ) : (
                'Post Announcement'
              )}
            </Button>
          )}
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
