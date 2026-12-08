import { api, ApiError } from '../api';
import type { Service } from '../types';
import type { SystemInfo } from '../../components/pages/SystemPage/types';

export type MetricPoint = {
  ts: number;
  cpu: number;
  mem: number;
  swap: number;
  disk: number;
};

export type MetricsResponse = {
  range: string;
  points: MetricPoint[];
};

export type MetricsRange = '24h' | '3d' | '7d';

export type ServiceAction = 'start' | 'stop' | 'restart';

export async function readServices(signal?: AbortSignal): Promise<Service[]> {
  const { services } = await api<{ services: Service[] }>('/api/status', { signal, cache: 'no-store' });
  const failure = services.find(item => item.service === 'docker' && item.state === 'error');
  if (failure) throw new Error(failure.status);
  return services;
}

// Only repeat observations. The command that triggered them may already have succeeded.
export async function waitForStatus(read: (signal: AbortSignal) => Promise<boolean>, signal: AbortSignal) {
  while (!signal.aborted) {
    try {
      if (await read(signal)) return;
    } catch (error) {
      if (signal.aborted || (error instanceof ApiError && error.status < 500)) throw error;
    }
    if (!signal.aborted) await new Promise(resolve => setTimeout(resolve, 2000));
  }
  signal.throwIfAborted();
}

export function serviceActionReady(services: Service[], target: string, action: ServiceAction) {
  const ready = (name: string) => services.some(item => item.service === name &&
    item.state === 'running' && (!item.health || item.health === 'healthy'));
  const service = services.find(item => item.service === target);
  const targetReady = action === 'stop' ? !service || service.state === 'exited' : ready(target);
  // Starting or stopping local voice also recreates the backend with new settings.
  return targetReady && (target !== 'voice' || action === 'restart' || ready('backend'));
}

export const systemService = {
  getInfo: () => api<SystemInfo>('/api/system'),

  getMetrics: (range: MetricsRange = '24h') =>
    api<MetricsResponse>(`/api/system/metrics?range=${range}`),
};
