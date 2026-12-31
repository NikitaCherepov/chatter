import { desktopModel, desktopModelsEnabled } from './desktop-models.js';

export const desktopEmbedding = {
  provider: 'local', model: 'e5-small', baseUrl: '', apiKeyId: null,
  inputPricePerMillion: 0, openrouterProviderSlug: null,
} as const;

export function requireDesktopEmbedding(model: unknown) {
  if (!desktopModelsEnabled() || model !== desktopEmbedding.model) throw new Error('desktop_embedding_unavailable');
  return desktopEmbedding;
}

export async function embedOnDesktop(texts: string[], kind: 'query' | 'passage', signal?: AbortSignal) {
  const vectors = await desktopModel<number[][]>(desktopEmbedding.model, { texts, kind }, signal);
  if (!Array.isArray(vectors) || vectors.length !== texts.length) throw new Error('embedding_count_mismatch');
  if (vectors.some(v => !Array.isArray(v) || v.length !== 384 || !v.every(Number.isFinite))) {
    throw new Error('invalid_desktop_embedding');
  }
  return vectors;
}
