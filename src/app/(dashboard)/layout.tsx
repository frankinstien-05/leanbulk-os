import { AppDataProvider } from '@/lib/store/AppDataProvider';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  return <AppDataProvider>{children}</AppDataProvider>;
}
