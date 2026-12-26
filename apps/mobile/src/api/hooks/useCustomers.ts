import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { apiRequest, isConnectivityError } from '../client';
import { offlineError, retryUnlessOffline } from '../offline-query';
import type { Customer } from '@me-and-mech/shared';
import type { PaginatedResult } from '../types';
import { cacheCustomers, readCachedCustomers, readCachedCustomer } from '../../offline/read-cache';
import { toList } from '../../utils/to-list';

// networkMode 'always': the query function must run offline too, so it can answer from the SQLite cache.

export function useCustomers(search?: string) {
  return useQuery({
    queryKey: ['customers', search ?? ''],
    networkMode: 'always',
    retry: retryUnlessOffline,
    queryFn: async (): Promise<PaginatedResult<Customer> | Customer[]> => {
      const fromCache = () => readCachedCustomers(search) as unknown as Customer[];
      const net = await NetInfo.fetch();
      if (!net.isConnected) return fromCache();
      try {
        const result = await apiRequest<PaginatedResult<Customer>>(
          `/customers${search ? `?search=${encodeURIComponent(search)}` : ''}`,
        );
        cacheCustomers(toList(result));
        return result;
      } catch (err) {
        if (isConnectivityError(err)) return fromCache();
        throw err;
      }
    },
  });
}

export function useCustomer(id: string | undefined) {
  return useQuery({
    queryKey: ['customer', id],
    enabled: !!id,
    networkMode: 'always',
    retry: retryUnlessOffline,
    queryFn: async (): Promise<Customer> => {
      const fromCache = (): Customer => {
        const row = readCachedCustomer(id as string);
        if (!row) throw offlineError();
        return row as unknown as Customer;
      };
      const net = await NetInfo.fetch();
      if (!net.isConnected) return fromCache();
      try {
        const customer = await apiRequest<Customer>(`/customers/${id}`);
        cacheCustomers([customer]);
        return customer;
      } catch (err) {
        if (isConnectivityError(err)) return fromCache();
        throw err;
      }
    },
  });
}

export function useCreateCustomer() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; phone: string; city?: string }) =>
      apiRequest<Customer>('/customers', { method: 'POST', body: input }),
    onSuccess: (customer) => {
      cacheCustomers([customer]);
      queryClient.invalidateQueries({ queryKey: ['customers'] });
    },
  });
}
