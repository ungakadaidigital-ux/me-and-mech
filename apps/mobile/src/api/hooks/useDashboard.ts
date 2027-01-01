import { useQuery } from '@tanstack/react-query';
import { apiRequest } from '../client';

/** GET /reports/dashboard. Amounts are money strings such as "405.00". */
export interface DashboardSummary {
  todayJobs: number;
  openJobs: number;
  completedToday: number;
  collectionToday: string;
  pendingCount: number;
  pendingAmount: string;
  revenue30Amount: string;
}

export function useDashboardSummary() {
  return useQuery({
    // Starts with 'reports' so the existing invalidations (invoice generated / marked paid) refresh it.
    queryKey: ['reports', 'dashboard'],
    queryFn: () => apiRequest<DashboardSummary>('/reports/dashboard'),
  });
}
