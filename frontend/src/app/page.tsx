'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Button } from '@/components/ui/button';

/**
 * Home route: client-side fallback when config redirects are skipped (e.g. some client navigations).
 * Primary redirect is also declared in `next.config.ts` for full document requests.
 */
export default function HomePage() {
  const router = useRouter();

  useEffect(() => {
    router.replace('/dashboard');
  }, [router]);

  return (
    <div className='flex min-h-svh flex-col items-center justify-center gap-6 p-6'>
      <div className='text-center'>
        <h1 className='text-2xl font-semibold tracking-tight'>Campus Connect</h1>
        <p className='text-muted-foreground mt-2 text-sm'>Redirecting to your dashboard…</p>
      </div>
      <div className='flex flex-wrap justify-center gap-3'>
        <Button asChild>
          <Link href='/dashboard'>Open dashboard</Link>
        </Button>
        <Button variant='outline' asChild>
          <Link href='/auth/sign-in'>Sign in</Link>
        </Button>
      </div>
    </div>
  );
}
