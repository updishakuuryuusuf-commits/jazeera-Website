import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';

export function PostSkeleton() {
  return (
    <Card className='bg-background border-border shadow-none rounded-[32px] overflow-hidden mb-6'>
      <CardContent className='p-6'>
        <div className='flex items-center gap-3 mb-6'>
          <Skeleton className='h-10 w-10 rounded-full' />
          <div className='space-y-2'>
            <Skeleton className='h-4 w-32 rounded' />
            <Skeleton className='h-3 w-20 rounded' />
          </div>
        </div>

        <Skeleton className='h-5 w-3/4 mb-3 rounded' />
        <div className='space-y-2 mb-6'>
          <Skeleton className='h-3 w-full rounded' />
          <Skeleton className='h-3 w-full rounded' />
          <Skeleton className='h-3 w-2/3 rounded' />
        </div>

        <div className='flex gap-2 mb-6'>
          <Skeleton className='h-6 w-20 rounded-full' />
          <Skeleton className='h-6 w-24 rounded-full' />
        </div>

        <div className='flex gap-6 pt-4 border-t border-border'>
          <Skeleton className='h-5 w-12 rounded' />
          <Skeleton className='h-5 w-12 rounded' />
          <Skeleton className='h-5 w-12 rounded' />
        </div>
      </CardContent>
    </Card>
  );
}

export function AnnouncementListSkeleton() {
  return (
    <div className='space-y-4'>
      <PostSkeleton />
      <PostSkeleton />
      <PostSkeleton />
    </div>
  );
}
