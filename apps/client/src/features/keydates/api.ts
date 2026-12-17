import type { components } from '@solo/api-client';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { businessKeys } from '@/features/businesses/api';
import { api, unwrap } from '@/services/api/client';

export type KeyDatesYear = components['schemas']['KeyDatesYear'];
export type YearKeyDate = components['schemas']['YearKeyDate'];
export type KeyDateStatus = components['schemas']['KeyDateStatus'];

/**
 * Every key date in the financial year containing `date` (today's year when null), passed and ahead.
 * Under the dashboard's keys, so any financial change refreshes it.
 */
export function useKeyDatesYear(businessId: string, date: string | null) {
  return useQuery({
    queryKey: [...businessKeys.dashboard(businessId), 'key-dates', 'year', date ?? 'current'],
    queryFn: () =>
      unwrap(
        api.GET('/api/v1/businesses/{business_id}/key-dates/year', {
          params: { path: { business_id: businessId }, query: date ? { date } : {} },
        }),
      ),
    placeholderData: keepPreviousData,
  });
}
