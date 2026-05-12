'use client';

import React, { useMemo, useState } from 'react';
import Image from 'next/image';
import { Announcement } from '../api/types';
import { ImageLightbox } from './image-lightbox';

interface AnnouncementImagesProps {
  announcement: Announcement;
  onLightboxDiagnostic?: () => void;
}

export function AnnouncementImages({
  announcement,
  onLightboxDiagnostic
}: AnnouncementImagesProps) {
  const [open, setOpen] = useState(false);
  const [initialIndex, setInitialIndex] = useState(0);

  const images = useMemo(
    () =>
      announcement.imageUrls ||
      announcement.attachments?.map(
        (attachment) => attachment.thumbnailUrl || attachment.fileUrl
      ) ||
      [],
    [announcement.imageUrls, announcement.attachments]
  );

  if (!images.length) return null;

  return (
    <>
      <div className='mt-2 grid grid-cols-2 gap-2'>
        {images.slice(0, 4).map((image, idx) => (
          <button
            key={`${image}-${idx}`}
            type='button'
            className='relative aspect-video overflow-hidden rounded-xl bg-neutral-100 transition-opacity duration-200 ease-out hover:opacity-95 active:opacity-90 dark:bg-neutral-900'
            onClick={(e) => {
              e.stopPropagation();
              onLightboxDiagnostic?.();
              setInitialIndex(idx);
              setOpen(true);
            }}
          >
            <Image
              src={image}
              alt={`announcement-image-${idx + 1}`}
              fill
              className='object-cover'
              unoptimized={image.includes('localhost') || image.includes('127.0.0.1')}
            />
          </button>
        ))}
      </div>
      <ImageLightbox
        images={images}
        initialIndex={initialIndex}
        open={open}
        onOpenChange={setOpen}
      />
    </>
  );
}
