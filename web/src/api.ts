import { useQuery } from '@tanstack/react-query';
import type {
  BirdsResponse,
  LoftsResponse,
  OverviewResponse,
  RaceDetailResponse,
  RaceListItem,
  TimersResponse,
} from '../../src/shared/api';

export class ApiError extends Error {
  constructor(readonly status: number) {
    super(`request failed with status ${status}`);
  }
}

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path);
  if (!response.ok) throw new ApiError(response.status);
  return (await response.json()) as T;
}

export const useOverview = () =>
  useQuery({ queryKey: ['overview'], queryFn: () => get<OverviewResponse>('/api/overview') });

export const useRaces = () => useQuery({ queryKey: ['races'], queryFn: () => get<RaceListItem[]>('/api/races') });

export const useRace = (raceId: string) =>
  useQuery({
    queryKey: ['race', raceId],
    queryFn: () => get<RaceDetailResponse>(`/api/races/${encodeURIComponent(raceId)}`),
    retry: (count, error) => !(error instanceof ApiError && error.status === 404) && count < 1,
  });

export const useTimers = () => useQuery({ queryKey: ['timers'], queryFn: () => get<TimersResponse>('/api/timers') });

export const useBirds = () => useQuery({ queryKey: ['birds'], queryFn: () => get<BirdsResponse>('/api/birds') });

export const useLofts = () => useQuery({ queryKey: ['lofts'], queryFn: () => get<LoftsResponse>('/api/lofts') });
