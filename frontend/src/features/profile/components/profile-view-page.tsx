'use client';
import { useAuthStore } from '@/lib/auth-store';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';

export default function ProfileViewPage() {
  const user = useAuthStore((state) => state.user);

  if (!user) return null;

  // Backend returns full_name; fallback to name for compatibility
  const displayName = user.full_name || (user as any).name || 'Unknown User';
  const initials = displayName
    .split(' ')
    .map((n: string) => n[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

  const roleColors: Record<string, string> = {
    STUDENT: 'bg-blue-100 text-blue-800',
    TEACHER: 'bg-green-100 text-green-800',
    DEAN: 'bg-purple-100 text-purple-800',
    SUPER_ADMIN: 'bg-red-100 text-red-800'
  };

  return (
    <div className='flex w-full flex-col p-4 space-y-6'>
      <h2 className='text-3xl font-bold tracking-tight'>Your Profile</h2>
      <Card className='max-w-2xl'>
        <CardHeader className='flex flex-row items-center gap-4'>
          <Avatar className='h-20 w-20'>
            <AvatarFallback className='text-2xl bg-primary/10 text-primary font-bold'>
              {initials}
            </AvatarFallback>
          </Avatar>
          <div className='space-y-2'>
            <CardTitle className='text-2xl'>{displayName}</CardTitle>
            <span
              className={`inline-flex items-center rounded-full px-3 py-1 text-xs font-semibold ${roleColors[user.role] ?? 'bg-gray-100 text-gray-800'}`}
            >
              {user.role}
            </span>
          </div>
        </CardHeader>
        <CardContent className='space-y-4'>
          <div className='grid grid-cols-2 gap-4'>
            <div>
              <p className='text-sm font-medium text-muted-foreground'>Email</p>
              <p className='text-base'>{user.email}</p>
            </div>
            <div>
              <p className='text-sm font-medium text-muted-foreground'>User ID</p>
              <p className='text-base font-mono'>#{user.id}</p>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
