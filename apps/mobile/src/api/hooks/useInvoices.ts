import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { apiRequest } from '../client';
import type { Invoice } from '@me-and-mech/shared';

export function useInvoice(id: string | undefined) {
  return useQuery({
    queryKey: ['invoice', id],
    queryFn: () => apiRequest<Invoice>(`/invoices/${id}`),
    enabled: !!id,
  });
}

export function useGenerateInvoice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (jobCardId: string) => apiRequest<Invoice>(`/jobs/${jobCardId}/invoice`, { method: 'POST' }),
    onSuccess: (_data, jobCardId) => {
      queryClient.invalidateQueries({ queryKey: ['job-card', jobCardId] });
      queryClient.invalidateQueries({ queryKey: ['job-cards'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
    },
  });
}

export function useMarkInvoicePaid() {
  const queryClient = useQueryClient();
  return useMutation({
    // Deliberately NOT routed through the offline queue — the backend
    // route for this has no subscriptionGuard and no reason to ever be
    // blocked, but it still needs a live connection to actually record
    // the payment; the mobile UI should show a clear "needs connection"
    // state for this specific action rather than silently queueing it,
    // since payment confirmation shouldn't feel "maybe pending."
    mutationFn: (invoiceId: string) => apiRequest<Invoice>(`/invoices/${invoiceId}/mark-paid`, { method: 'POST' }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['invoice', data.id] });
      const jobCardId = (data as unknown as { jobCardId?: string }).jobCardId;
      if (jobCardId) queryClient.invalidateQueries({ queryKey: ['job-card', jobCardId] });
      queryClient.invalidateQueries({ queryKey: ['job-cards'] });
      queryClient.invalidateQueries({ queryKey: ['reports'] });
    },
  });
}

export interface SendInvoiceWhatsAppResult {
  sent: boolean;
  reason?: string;
}

export function useSendInvoiceWhatsApp() {
  const queryClient = useQueryClient();
  return useMutation({
    // The recipient is decided by the server (the invoice's own customer) — nothing is sent from the app.
    mutationFn: (invoiceId: string) =>
      apiRequest<SendInvoiceWhatsAppResult>(`/invoices/${invoiceId}/send-whatsapp`, { method: 'POST' }),
    onSuccess: (data, invoiceId) => {
      if (data.sent) {
        queryClient.invalidateQueries({ queryKey: ['invoice', invoiceId] });
      }
    },
  });
}

export function useInvoicePdfUrl() {
  return useMutation({
    mutationFn: (invoiceId: string) => apiRequest<{ url: string }>(`/invoices/${invoiceId}/pdf`),
  });
}
