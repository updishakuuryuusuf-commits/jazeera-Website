import React from 'react';
import { Button } from '@/components/ui/button';
import { Icons } from '@/components/icons';
import { motion } from 'framer-motion';

interface AnnouncementEmptyProps {
  hasFilters?: boolean;
  onClearFilters?: () => void;
}

export function AnnouncementEmpty({ hasFilters, onClearFilters }: AnnouncementEmptyProps) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.3 }}
      className='text-center py-24 border-2 border-dashed rounded-[40px] bg-muted/20 border-border transition-all hover:bg-muted/30'
    >
      <div className='w-16 h-16 rounded-full bg-muted flex items-center justify-center mx-auto mb-6 shadow-sm'>
        <Icons.speakerphone className='size-8 text-muted-foreground/30' />
      </div>
      <h3 className='text-xl font-black text-foreground mb-2'>
        {hasFilters ? 'No matches found' : 'No announcements yet'}
      </h3>
      <p className='text-[15px] text-muted-foreground font-medium mb-8 max-w-xs mx-auto leading-relaxed'>
        {hasFilters
          ? "Try adjusting your filters or search terms to find what you're looking for."
          : 'When your department posts a notice, it will appear here in your feed.'}
      </p>

      {hasFilters && (
        <Button
          variant='outline'
          onClick={onClearFilters}
          className='rounded-2xl border-border font-black px-8 h-12 hover:bg-background transition-all hover:scale-105 active:scale-95'
        >
          <Icons.xCircle className='mr-2 size-4' /> Clear All Filters
        </Button>
      )}
    </motion.div>
  );
}
