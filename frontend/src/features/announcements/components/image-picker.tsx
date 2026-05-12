'use client';

import { useRef, useState, useCallback } from 'react';
import Image from 'next/image';
import { Icons } from '@/components/icons';
import { cn } from '@/lib/utils';

interface ImageFile {
  id: string;
  file: File;
  preview: string;
}

interface ImagePickerProps {
  images: ImageFile[];
  onImagesChange: (images: ImageFile[]) => void;
  maxImages?: number;
  className?: string;
}

const MAX_FILE_SIZE = 5 * 1024 * 1024; // 5MB
const ACCEPTED_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];

export function ImagePicker({
  images,
  onImagesChange,
  maxImages = 5,
  className
}: ImagePickerProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const validateFile = useCallback((file: File): string | null => {
    if (!ACCEPTED_TYPES.includes(file.type)) {
      return 'Only JPEG, PNG, GIF, and WebP images are allowed';
    }
    if (file.size > MAX_FILE_SIZE) {
      return 'Image must be less than 5MB';
    }
    return null;
  }, []);

  const createPreview = useCallback((file: File): string => {
    return URL.createObjectURL(file);
  }, []);

  const handleFiles = useCallback(
    (files: FileList | null) => {
      setError(null);

      if (!files || files.length === 0) return;

      const currentCount = images.length;
      const remainingSlots = maxImages - currentCount;

      if (remainingSlots <= 0) {
        setError(`Maximum ${maxImages} images allowed`);
        return;
      }

      const filesToAdd = Array.from(files).slice(0, remainingSlots);
      const newImages: ImageFile[] = [];

      for (const file of filesToAdd) {
        const validationError = validateFile(file);
        if (validationError) {
          setError(validationError);
          continue;
        }

        const preview = createPreview(file);
        newImages.push({
          id: `${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          file,
          preview
        });
      }

      if (newImages.length > 0) {
        onImagesChange([...images, ...newImages]);
      }
    },
    [images, maxImages, onImagesChange, validateFile, createPreview]
  );

  const removeImage = useCallback(
    (id: string) => {
      const imageToRemove = images.find((img) => img.id === id);
      if (imageToRemove) {
        URL.revokeObjectURL(imageToRemove.preview);
      }
      onImagesChange(images.filter((img) => img.id !== id));
    },
    [images, onImagesChange]
  );

  const handleDragOver = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  }, []);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
  }, []);

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setIsDragging(false);
      handleFiles(e.dataTransfer.files);
    },
    [handleFiles]
  );

  return (
    <div className={cn('space-y-3', className)}>
      {/* Hidden file input */}
      <input
        ref={inputRef}
        type='file'
        accept={ACCEPTED_TYPES.join(',')}
        multiple
        className='hidden'
        onChange={(e) => handleFiles(e.target.files)}
      />

      {/* Drop zone / Add button */}
      {images.length < maxImages && (
        <div
          role='button'
          tabIndex={0}
          aria-label='Upload images'
          className={cn(
            'relative flex cursor-pointer flex-col items-center justify-center gap-3 rounded-xl border-2 border-dashed p-6 transition-all outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2',
            isDragging
              ? 'border-primary bg-primary/5'
              : 'border-border hover:border-primary/50 hover:bg-muted/50',
            error && 'border-destructive/50 bg-destructive/5'
          )}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
        >
          <div className='flex size-12 items-center justify-center rounded-full bg-primary/10'>
            <Icons.media className='size-6 text-primary' />
          </div>
          <div className='text-center'>
            <p className='text-sm font-medium text-foreground'>
              <span className='text-primary'>Click to upload</span> or drag and drop
            </p>
            <p className='mt-1 text-xs text-muted-foreground'>
              JPEG, PNG, GIF, WebP up to 5MB • Max {maxImages} images
            </p>
          </div>
        </div>
      )}

      {/* Error message */}
      {error && <p className='text-sm text-red-600'>{error}</p>}

      {/* Image previews */}
      {images.length > 0 && (
        <div className='grid grid-cols-3 sm:grid-cols-5 gap-3'>
          {images.map((img) => (
            <div
              key={img.id}
              className='relative aspect-square rounded-lg overflow-hidden group bg-gray-100'
            >
              <Image src={img.preview} alt='Preview' fill className='object-cover' />
              {/* Remove button */}
              <button
                type='button'
                className='absolute top-1 right-1 w-6 h-6 rounded-full bg-black/60 hover:bg-red-600 text-white flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity'
                onClick={(e) => {
                  e.stopPropagation();
                  removeImage(img.id);
                }}
              >
                <Icons.close className='size-4' />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Image count indicator */}
      {images.length > 0 && images.length < maxImages && (
        <p className='text-xs text-gray-500'>
          {images.length} of {maxImages} images added
        </p>
      )}
    </div>
  );
}
