import { createContext, useContext } from 'react';
import * as api from './api';

function client(apiFetch: api.JsonFetch, connectChatGpt: (connectionId?: number) => Promise<unknown> | null) {
  return {
    apiFetch, connectChatGpt,
    setPreferredModel: (id: string | null) => api.setPreferredModel(id, apiFetch),
  };
}

export const activeApi = client(api.apiFetch, connectionId => {
  const connection = api.loadServerConnection();
  const tokens = api.loadTokens();
  if (!connection || !tokens) return null;
  return api.trackDesktopOperation(window.electronAPI.connectChatGpt({
    apiBase: api.API_BASE, accessToken: tokens.access_token, serverKey: connection.key, connectionId,
  }));
});

// While a server workspace is active, only the main process holds the PC owner's credentials.
async function requestOnPc<T>(path: string, options: Parameters<api.JsonFetch>[1] = {}): Promise<T> {
  options.signal?.throwIfAborted();
  const request = window.electronAPI.manageLocalModels(options.method ?? 'GET', path, options.body);
  const { status, data } = await (options.body != null || options.method === 'DELETE' ? api.trackDesktopOperation(request) : request);
  options.signal?.throwIfAborted();
  if (status >= 400) throw new api.ApiError(status, data?.error || 'unknown_error', data);
  return data as T;
}

export const localApi = window.electronAPI?.localSession ? activeApi : client(requestOnPc, connectionId =>
  api.trackDesktopOperation(window.electronAPI.connectChatGpt({ local: true, connectionId })));

export const ApiContext = createContext(activeApi);
export const useApi = () => useContext(ApiContext);
