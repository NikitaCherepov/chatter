import { db } from '../db.js';
db.function('text_contains', { deterministic: true }, (text, query) =>
  String(text ?? '')
    .toLocaleLowerCase()
    .includes(String(query ?? '').toLocaleLowerCase())
    ? 1
    : 0,
);
export function parseListPage(query: Record<string, unknown>, defaultLimit = 50) {
  const limit = query.limit === undefined ? defaultLimit : Number(query.limit);
  const offset = query.offset === undefined ? 0 : Number(query.offset);
  const search = typeof query.query === 'string' ? query.query.trim() : '';
  if (
    !Number.isSafeInteger(limit) ||
    limit < 1 ||
    limit > 500 ||
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    search.length > 300
  )
    return null;
  return { limit, offset, search };
}

export type ListPage = NonNullable<ReturnType<typeof parseListPage>>;
