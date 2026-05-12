'use client';

import React from 'react';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select';
import { Label } from '@/components/ui/label';

export type AudienceLevel = 'ALL' | 'STUDENTS' | 'TEACHERS' | 'SPECIFIC';

interface AudienceSelectorProps {
  isAdmin: boolean;
  audienceType: AudienceLevel;
  setAudienceType: (val: AudienceLevel) => void;
  selectedFaculty: string;
  setSelectedFaculty: (val: string) => void;
  selectedDepartment: string;
  setSelectedDepartment: (val: string) => void;
  selectedBatch: string;
  setSelectedBatch: (val: string) => void;
  selectedSection: string;
  setSelectedSection: (val: string) => void;
}

// Mock Data for demonstration purposes of UI/UX dependent dropdowns
const MOCK_FACULTIES = [
  { id: 'f1', name: 'Faculty of Engineering' },
  { id: 'f2', name: 'Faculty of Science' }
];
const MOCK_DEPARTMENTS: Record<string, any[]> = {
  f1: [
    { id: 'd1', name: 'Computer Engineering' },
    { id: 'd2', name: 'Civil Engineering' }
  ],
  f2: [{ id: 'd3', name: 'Physics' }]
};
const MOCK_BATCHES: Record<string, any[]> = {
  d1: [
    { id: 'b1', name: 'Batch 2024' },
    { id: 'b2', name: 'Batch 2025' }
  ],
  d2: [{ id: 'b4', name: 'Batch 2022' }],
  d3: [{ id: 'b3', name: 'Batch 2023' }]
};
const MOCK_SECTIONS: Record<string, any[]> = {
  b1: [
    { id: 's1', name: 'Section A' },
    { id: 's2', name: 'Section B' }
  ],
  b2: [{ id: 's3', name: 'Section A' }]
};

export function AudienceSelector({
  isAdmin,
  audienceType,
  setAudienceType,
  selectedFaculty,
  setSelectedFaculty,
  selectedDepartment,
  setSelectedDepartment,
  selectedBatch,
  setSelectedBatch,
  selectedSection,
  setSelectedSection
}: AudienceSelectorProps) {
  return (
    <div className='space-y-4 p-5 bg-muted/20 border border-border/50 rounded-2xl'>
      <div className='space-y-2'>
        <Label className='text-sm font-medium text-foreground'>Target Audience Category</Label>
        <Select
          value={audienceType}
          onValueChange={(val: any) => {
            setAudienceType(val);
            setSelectedFaculty('');
            setSelectedDepartment('');
            setSelectedBatch('');
            setSelectedSection('');
          }}
        >
          <SelectTrigger className='rounded-xl border-border bg-background focus-visible:ring-[#4F46E5] h-11'>
            <SelectValue placeholder='Select audience' />
          </SelectTrigger>
          <SelectContent className='rounded-xl border-border'>
            {isAdmin && <SelectItem value='ALL'>Everyone</SelectItem>}
            <SelectItem value='STUDENTS'>All Students</SelectItem>
            {isAdmin && <SelectItem value='TEACHERS'>All Teachers</SelectItem>}
            <SelectItem value='SPECIFIC'>Specific Groups</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {audienceType === 'SPECIFIC' && (
        <div className='space-y-4 pt-4 border-t border-border/50'>
          <div className='space-y-2 animate-in fade-in'>
            <Label className='text-xs font-bold text-muted-foreground uppercase tracking-wider'>
              Faculty
            </Label>
            <Select
              value={selectedFaculty}
              onValueChange={(val) => {
                setSelectedFaculty(val);
                setSelectedDepartment('');
                setSelectedBatch('');
                setSelectedSection('');
              }}
            >
              <SelectTrigger className='rounded-xl border-border bg-background h-10'>
                <SelectValue placeholder='Select Faculty...' />
              </SelectTrigger>
              <SelectContent className='rounded-xl border-border'>
                <SelectItem value='all'>Any Faculty</SelectItem>
                {MOCK_FACULTIES.map((v) => (
                  <SelectItem key={v.id} value={v.id}>
                    {v.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {selectedFaculty && selectedFaculty !== 'all' && (
            <div className='space-y-2 animate-in fade-in slide-in-from-top-2'>
              <Label className='text-xs font-bold text-muted-foreground uppercase tracking-wider'>
                Department
              </Label>
              <Select
                value={selectedDepartment}
                onValueChange={(val) => {
                  setSelectedDepartment(val);
                  setSelectedBatch('');
                  setSelectedSection('');
                }}
              >
                <SelectTrigger className='rounded-xl border-border bg-background h-10'>
                  <SelectValue placeholder='Select Department...' />
                </SelectTrigger>
                <SelectContent className='rounded-xl border-border'>
                  <SelectItem value='all'>Any Department</SelectItem>
                  {MOCK_DEPARTMENTS[selectedFaculty]?.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {selectedDepartment && selectedDepartment !== 'all' && (
            <div className='space-y-2 animate-in fade-in slide-in-from-top-2'>
              <Label className='text-xs font-bold text-muted-foreground uppercase tracking-wider'>
                Batch
              </Label>
              <Select
                value={selectedBatch}
                onValueChange={(val) => {
                  setSelectedBatch(val);
                  setSelectedSection('');
                }}
              >
                <SelectTrigger className='rounded-xl border-border bg-background h-10'>
                  <SelectValue placeholder='Select Batch...' />
                </SelectTrigger>
                <SelectContent className='rounded-xl border-border'>
                  <SelectItem value='all'>Any Batch</SelectItem>
                  {MOCK_BATCHES[selectedDepartment]?.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          {selectedBatch && selectedBatch !== 'all' && (
            <div className='space-y-2 animate-in fade-in slide-in-from-top-2'>
              <Label className='text-xs font-bold text-muted-foreground uppercase tracking-wider'>
                Batch Section
              </Label>
              <Select value={selectedSection} onValueChange={setSelectedSection}>
                <SelectTrigger className='rounded-xl border-border bg-background h-10'>
                  <SelectValue placeholder='Select Section...' />
                </SelectTrigger>
                <SelectContent className='rounded-xl border-border'>
                  <SelectItem value='all'>Any Section</SelectItem>
                  {MOCK_SECTIONS[selectedBatch]?.map((v) => (
                    <SelectItem key={v.id} value={v.id}>
                      {v.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
