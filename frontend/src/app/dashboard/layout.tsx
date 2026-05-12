'use client';

import KBar from '@/components/kbar';
import AppSidebar from '@/components/layout/app-sidebar';
import Header from '@/components/layout/header';
import { SidebarInset, SidebarProvider } from '@/components/ui/sidebar';
import { RoleGuard } from '@/components/auth/role-guard';
import { usePathname } from 'next/navigation';

import { InfobarProvider } from '@/components/ui/infobar';
export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const isChatRoute = pathname?.startsWith('/dashboard/chat');

  return (
    <KBar>
      <RoleGuard>
        <SidebarProvider defaultOpen={true}>
          <AppSidebar />
          <SidebarInset className={isChatRoute ? 'h-dvh overflow-hidden' : undefined}>
            <Header />
            <main className={isChatRoute ? 'flex min-h-0 flex-1 overflow-hidden p-2 md:p-3' : 'overflow-auto p-4 md:p-6'}>
              <InfobarProvider>{children}</InfobarProvider>
            </main>
          </SidebarInset>
        </SidebarProvider>
      </RoleGuard>
    </KBar>
  );
}
