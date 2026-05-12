'use client';

import { useState } from 'react';
import { ChevronLeft, ChevronRight, Plus, Calendar as CalendarIcon } from 'lucide-react';
import { format, startOfWeek, endOfWeek, eachDayOfInterval, isSameDay } from 'date-fns';

const TODAY = new Date(2026, 3, 16);

export default function CalendarPage() {
  const [selectedDay, setSelectedDay] = useState(TODAY);

  const weekStart = startOfWeek(selectedDay, { weekStartsOn: 1 });
  const weekDays = eachDayOfInterval({
    start: weekStart,
    end: endOfWeek(selectedDay, { weekStartsOn: 1 })
  });

  const timeSlots = Array.from({ length: 12 }, (_, i) => `${9 + i}:00`);

  return (
    <div className='w-full h-full flex rounded-xl border bg-background overflow-hidden'>
      {/* Sidebar */}
      <aside className='w-[260px] border-r flex flex-col bg-background'>
        {/* Mini Calendar */}
        <div className='px-5 pt-6 pb-4'>
          <div className='flex items-center justify-between mb-2'>
            <span className='text-sm font-semibold text-foreground'>
              {format(selectedDay, 'MMMM yyyy')}
            </span>
            <div className='flex gap-1'>
              <button className='p-1 hover:bg-muted rounded'>
                <ChevronLeft className='h-4 w-4 text-muted-foreground' />
              </button>
              <button className='p-1 hover:bg-muted rounded'>
                <ChevronRight className='h-4 w-4 text-muted-foreground' />
              </button>
            </div>
          </div>

          <div className='grid grid-cols-7 gap-y-1 text-xs text-muted-foreground mb-1'>
            {['M', 'T', 'W', 'T', 'F', 'S', 'S'].map((d, i) => (
              <div key={i} className='text-center font-medium'>
                {d}
              </div>
            ))}

            {Array.from({ length: 35 }).map((_, i) => {
              const day = new Date(selectedDay.getFullYear(), selectedDay.getMonth(), i - 2);

              const isCurrentMonth = day.getMonth() === selectedDay.getMonth();

              return (
                <div
                  key={i}
                  onClick={() => setSelectedDay(day)}
                  className={`h-7 w-7 flex items-center justify-center mx-auto rounded cursor-pointer transition
                    ${
                      isSameDay(day, selectedDay)
                        ? 'bg-primary text-primary-foreground font-semibold'
                        : isCurrentMonth
                          ? 'text-foreground'
                          : 'text-muted-foreground/40'
                    }`}
                >
                  {day.getDate()}
                </div>
              );
            })}
          </div>
        </div>

        {/* Filters */}
        <div className='flex-1 overflow-auto px-5 pb-6 space-y-6'>
          <div>
            <p className='text-xs font-medium text-muted-foreground mb-2'>Classes</p>
            {['C++', 'Intro to Computer'].map((item) => (
              <label key={item} className='flex items-center gap-2 text-xs mb-1'>
                <input type='checkbox' defaultChecked className='accent-primary' />
                <span>{item}</span>
              </label>
            ))}
          </div>

          <div>
            <p className='text-xs font-medium text-muted-foreground mb-2'>Event Type</p>
            {['Meeting', 'Lecture', 'Discussion', 'Exam'].map((item) => (
              <label key={item} className='flex items-center gap-2 text-xs mb-1'>
                <input type='checkbox' defaultChecked className='accent-primary' />
                <span>{item}</span>
              </label>
            ))}
          </div>
        </div>
      </aside>

      {/* Main */}
      <main className='flex-1 flex flex-col min-h-0'>
        {/* Toolbar */}
        <div className='flex items-center gap-2 px-6 py-4 border-b shrink-0'>
          <button className='border rounded px-2 py-1 hover:bg-muted'>
            <ChevronLeft className='w-4 h-4' />
          </button>

          <button className='border rounded px-3 py-1 text-sm hover:bg-muted'>Today</button>

          <button className='border rounded px-2 py-1 hover:bg-muted'>
            <ChevronRight className='w-4 h-4' />
          </button>

          <button className='ml-2 bg-primary text-white px-3 py-1 rounded flex items-center gap-1'>
            <Plus className='w-4 h-4' /> Add
          </button>

          <button className='border px-3 py-1 rounded flex items-center gap-2 text-sm ml-2'>
            <CalendarIcon className='w-4 h-4' />
            Sync
          </button>

          <div className='flex-1' />

          <div className='flex border rounded text-xs'>
            <button className='px-3 py-1 text-muted-foreground'>Day</button>
            <button className='px-3 py-1 bg-primary text-white'>Week</button>
            <button className='px-3 py-1 text-muted-foreground'>Month</button>
          </div>
        </div>

        {/* Calendar Grid */}
        <div className='flex flex-1 overflow-hidden'>
          {/* Time Column */}
          <div className='w-[60px] shrink-0 border-r pt-10'>
            {timeSlots.map((time) => (
              <div key={time} className='h-14 text-xs text-muted-foreground text-right pr-2'>
                {time}
              </div>
            ))}
          </div>

          {/* Days */}
          <div className='flex-1 flex flex-col overflow-auto'>
            {/* Header */}
            <div className='flex border-b sticky top-0 bg-background z-10'>
              {weekDays.map((day, i) => (
                <div
                  key={i}
                  className={`flex-1 text-center py-2 text-xs border-l
                    ${
                      isSameDay(day, selectedDay) ? 'bg-muted font-medium' : 'text-muted-foreground'
                    }`}
                >
                  <div>{format(day, 'EEE')}</div>
                  <div>{format(day, 'd')}</div>
                </div>
              ))}
            </div>

            {/* Grid */}
            <div className='flex flex-1'>
              {weekDays.map((day, i) => (
                <div key={i} className='flex-1 border-l relative'>
                  {/* Example Event */}
                  {isSameDay(day, selectedDay) && (
                    <div className='absolute top-[80px] left-2 right-2 bg-primary/10 text-primary text-xs px-2 py-1 rounded'>
                      C++ Class · 9:00
                    </div>
                  )}

                  {/* Current Time Line */}
                  {isSameDay(day, TODAY) && (
                    <div className='absolute top-[120px] left-0 right-0 flex items-center'>
                      <div className='w-2 h-2 bg-primary rounded-full -ml-1'></div>
                      <div className='h-[1px] w-full bg-primary' />
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
