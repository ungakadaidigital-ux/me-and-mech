import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import NetInfo from '@react-native-community/netinfo';
import { apiRequest, isConnectivityError } from '../client';
import { offlineError, retryUnlessOffline } from '../offline-query';
import type { Vehicle } from '@me-and-mech/shared';
import { cacheVehicles, readCachedVehicles } from '../../offline/read-cache';

export function useVehiclesForCustomer(customerId: string | undefined) {
  return useQuery({
    queryKey: ['vehicles', customerId],
    enabled: !!customerId,
    networkMode: 'always',
    retry: retryUnlessOffline,
    queryFn: async (): Promise<Vehicle[]> => {
      const fromCache = (): Vehicle[] => {
        const rows = readCachedVehicles(customerId as string);
        // Nothing cached for this customer: say so instead of pretending they have no vehicles.
        if (rows.length === 0) throw offlineError();
        return rows as unknown as Vehicle[];
      };
      const net = await NetInfo.fetch();
      if (!net.isConnected) return fromCache();
      try {
        const list = await apiRequest<Vehicle[]>(`/vehicles?customer_id=${customerId}`);
        cacheVehicles(customerId as string, list);
        return list;
      } catch (err) {
        if (isConnectivityError(err)) return fromCache();
        throw err;
      }
    },
  });
}

export function useVehicle(id: string | undefined) {
  return useQuery({
    queryKey: ['vehicle', id],
    queryFn: () => apiRequest<Vehicle>(`/vehicles/${id}`),
    enabled: !!id,
  });
}

export function useCreateVehicle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (input: { customer_id: string; vehicle_number: string; make?: string; model?: string }) =>
      apiRequest<Vehicle>('/vehicles', { method: 'POST', body: input }),
    onSuccess: (vehicle, variables) => {
      cacheVehicles(variables.customer_id, [vehicle]);
      queryClient.invalidateQueries({ queryKey: ['vehicles', variables.customer_id] });
    },
  });
}
