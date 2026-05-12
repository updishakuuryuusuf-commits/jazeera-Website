'use client';

import { useState, useEffect, useCallback } from 'react';
import Image from 'next/image';
import { Button } from '@/components/ui/button';
import { Icons } from '@/components/icons';

interface ImageLightboxProps {
  images: string[];
  initialIndex?: number;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export function ImageLightbox({
  images,
  initialIndex = 0,
  open,
  onOpenChange
}: ImageLightboxProps) {
  const [currentIndex, setCurrentIndex] = useState(initialIndex);

  const goToPrevious = useCallback(() => {
    setCurrentIndex((prev) => (prev > 0 ? prev - 1 : images.length - 1));
  }, [images.length]);

  const goToNext = useCallback(() => {
    setCurrentIndex((prev) => (prev < images.length - 1 ? prev + 1 : 0));
  }, [images.length]);

  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onOpenChange(false);
      if (e.key === 'ArrowLeft') goToPrevious();
      if (e.key === 'ArrowRight') goToNext();
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open, onOpenChange, goToPrevious, goToNext]);

  useEffect(() => {
    setCurrentIndex(initialIndex);
  }, [initialIndex]);

  if (!open || images.length === 0) return null;

  const currentImage = images[currentIndex];

  return (
    <>
      {/* Backdrop */}
      <div
        role='button'
        tabIndex={0}
        aria-label='Close gallery'
        className='fixed inset-0 z-50 bg-black/90 backdrop-blur-sm'
        onClick={() => onOpenChange(false)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onOpenChange(false);
          }
        }}
      />

      {/* Close Button */}
      <Button
        variant='ghost'
        size='icon'
        className='fixed top-4 right-4 z-50 h-10 w-10 rounded-full bg-black/50 hover:bg-black/70 text-white'
        onClick={() => onOpenChange(false)}
      >
        <Icons.close className='size-5' />
      </Button>

      {/* Previous Button */}
      {images.length > 1 && (
        <Button
          variant='ghost'
          size='icon'
          className='fixed left-4 top-1/2 -translate-y-1/2 z-50 h-12 w-12 rounded-full bg-black/50 hover:bg-black/70 text-white'
          onClick={(e) => {
            e.stopPropagation();
            goToPrevious();
          }}
        >
          <Icons.chevronLeft className='size-6' />
        </Button>
      )}

      {/* Next Button */}
      {images.length > 1 && (
        <Button
          variant='ghost'
          size='icon'
          className='fixed right-4 top-1/2 -translate-y-1/2 z-50 h-12 w-12 rounded-full bg-black/50 hover:bg-black/70 text-white'
          onClick={(e) => {
            e.stopPropagation();
            goToNext();
          }}
        >
          <Icons.chevronRight className='size-6' />
        </Button>
      )}

      {/* Image Container */}
      <div
        role='presentation'
        className='fixed inset-0 z-50 flex items-center justify-center p-8'
        onClick={(e) => {
          if (e.target === e.currentTarget) onOpenChange(false);
        }}
        onKeyDown={(e) => {
          if (e.target === e.currentTarget && (e.key === 'Enter' || e.key === ' ')) {
            e.preventDefault();
            onOpenChange(false);
          }
        }}
      >
        <div
          className='relative max-h-full max-w-full'
          role='presentation'
          onClick={(e) => e.stopPropagation()}
        >
          {/* Main Image */}
          <Image
            src={currentImage}
            alt={`Attachment ${currentIndex + 1} of ${images.length}`}
            width={1200}
            height={800}
            className='max-h-[85vh] h-auto w-auto rounded-lg object-contain shadow-2xl'
            priority
            unoptimized={currentImage.includes('localhost') || currentImage.includes('127.0.0.1')}
          />

          {/* Counter */}
          {images.length > 1 && (
            <div className='absolute bottom-4 left-1/2 -translate-x-1/2 bg-black/60 px-3 py-1.5 rounded-full text-sm text-white'>
              {currentIndex + 1} / {images.length}
            </div>
          )}
        </div>
      </div>

      {/* Thumbnails Strip */}
      {images.length > 1 && (
        <div className='fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex gap-2 max-w-[80vw] overflow-x-auto p-2 bg-black/60 rounded-xl'>
          {images.map((img, idx) => (
            <button
              key={idx}
              className={`relative w-16 h-16 rounded-lg overflow-hidden flex-shrink-0 border-2 transition-all ${
                idx === currentIndex
                  ? 'border-white'
                  : 'border-transparent opacity-60 hover:opacity-100'
              }`}
              onClick={(e) => {
                e.stopPropagation();
                setCurrentIndex(idx);
              }}
            >
              <Image
                src={img}
                alt={`Thumbnail ${idx + 1}`}
                fill
                className='object-cover'
                unoptimized={img.includes('localhost') || img.includes('127.0.0.1')}
              />
            </button>
          ))}
        </div>
      )}
    </>
  );
}
