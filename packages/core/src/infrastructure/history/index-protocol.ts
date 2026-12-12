import type { IndexErrorKind, IndexQueries } from './index-queries.ts';

type Method =
  | 'indexedAt'
  | 'hasEmbeddings'
  | 'keywordSearch'
  | 'ftsCandidates'
  | 'rankedHits'
  | 'chunkOfRef'
  | 'conversationRefs'
  | 'mainCwds'
  | 'conversations'
  | 'conversation'
  | 'chunks'
  | 'usage';

/** A call of an IndexQueries method, posted to the worker. */
export type IndexRequest = {
  [M in Method]: { id: number; method: M; args: Parameters<IndexQueries[M]> };
}[Method];

export type IndexResult<M extends Method> = ReturnType<IndexQueries[M]>;

export type IndexReply =
  | { id: number; value: unknown }
  | { id: number; error: { kind: IndexErrorKind | 'internal'; message: string } };

export type { Method as IndexMethod };
