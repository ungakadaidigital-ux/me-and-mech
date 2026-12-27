import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { randomUUID } from 'expo-crypto';
import NetInfo from '@react-native-community/netinfo';
import { apiRequest } from '../client';
import { enqueueMutation } from '../../offline/sync';
import { getDb } from '../../offline/db';
import type { JobCard } from '@me-and-mech/shared';
import type { PaginatedResult, JobCardListItem } from '../types';

export function useJobCards() {
  return useQuery({
    queryKey: ['job-cards'],
    queryFn: () => apiRequest<PaginatedResult<JobCardListItem>>('/jobs'),
  });
}

export function useJobCard(id: string | undefined) {
  return useQuery({
    queryKey: ['job-card', id],
    queryFn: () => apiRequest<JobCard>(`/jobs/${id}`),
    enabled: !!id,
  });
}

export interface JobCardItemInput {
  item_type: 'labour' | 'part';
  description: string;
  quantity: number;
  rate: string;
}

interface CreateJobCardInput {
  customer_id: string;
  vehicle_id: string;
  job_type: string;
  km?: number;
  notes?: string;
  /**
   * Idempotency key (backend migration 038: unique per workshop). The SCREEN must create it once per
   * "save" attempt and re-send the same value on every retry; it is replaced only after a success.
   * The fallback below only protects callers that forget, and gives no protection against retries.
   */
  client_request_id?: string;
  items: JobCardItemInput[];
}

/**
 * PKG-040 — offline-first job card creation. This is the single most
 * important write in the app to keep working offline (a mechanic mid-job
 * with no signal must still be able to record it). If the device is
 * offline: writes an optimistic row to cache_job_cards (is_local_only=1,
 * a client-generated UUID as its id) and enqueues the real create call.
 * If online: creates directly, no queue involved. A network error while
 * "online" is surfaced to the caller and is NOT queued; the caller retries
 * with the SAME client_request_id, so a first request that did reach the
 * server returns the existing job card instead of creating a duplicate.
 */
export function useCreateJobCard() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (input: CreateJobCardInput) => {
      const body: CreateJobCardInput = { ...input, client_request_id: input.client_request_id ?? randomUUID() };
      const net = await NetInfo.fetch();

      if (net.isConnected) {
        return apiRequest<JobCard>('/jobs', { method: 'POST', body });
      }

      // Offline path — optimistic local record + queue (the queued body carries the same key, so replay is idempotent).
      const localId = `local_${randomUUID()}`;
      const db = getDb();
      db.runSync(
        `INSERT INTO cache_job_cards (id, customer_id, vehicle_id, status, job_type, items_json, is_local_only, updated_at) VALUES (?, ?, ?, 'draft', ?, ?, 1, ?)`,
        [localId, body.customer_id, body.vehicle_id, body.job_type, JSON.stringify(body.items), new Date().toISOString()],
      );
      enqueueMutation('job_card', '/jobs', 'POST', body);

      // Return a shape consistent enough for the UI to react immediately — the real
      // server ID arrives after sync, at which point queries are invalidated (see
      // sync.ts) and this local row is superseded.
      return {
        id: localId,
        workshopId: '',
        customerId: body.customer_id,
        vehicleId: body.vehicle_id,
        jobDate: new Date().toISOString(),
        jobType: body.job_type,
        status: 'draft' as const,
        items: [],
        createdAt: new Date().toISOString(),
      } satisfies JobCard;
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['job-cards'] }),
  });
}

export function useUpdateJobCardStatus() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ id, status }: { id: string; status: 'draft' | 'in_progress' }) =>
      apiRequest<JobCard>(`/jobs/${id}/status`, { method: 'PATCH', body: { status } }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['job-card', variables.id] });
      queryClient.invalidateQueries({ queryKey: ['job-cards'] });
    },
  });
}

export function useAddJobCardItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ jobCardId, item }: { jobCardId: string; item: JobCardItemInput }) =>
      apiRequest<unknown>(`/jobs/${jobCardId}/items`, { method: 'POST', body: item }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['job-card', variables.jobCardId] });
      queryClient.invalidateQueries({ queryKey: ['job-cards'] });
    },
  });
}

export function useRemoveJobCardItem() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({ jobCardId, itemId }: { jobCardId: string; itemId: string }) =>
      apiRequest<void>(`/jobs/${jobCardId}/items/${itemId}`, { method: 'DELETE' }),
    onSuccess: (_data, variables) => {
      queryClient.invalidateQueries({ queryKey: ['job-card', variables.jobCardId] });
      queryClient.invalidateQueries({ queryKey: ['job-cards'] });
    },
  });
}
