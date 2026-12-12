// Worker thread of SqliteTranscriptIndex: owns the read-only connection and answers one query
// at a time, so a slow search never holds the server's event loop.

import { parentPort, workerData } from 'node:worker_threads';
import { IndexQueries, IndexQueryError } from './index-queries.ts';
import type { IndexRequest, IndexReply } from './index-protocol.ts';

const queries = new IndexQueries((workerData as { path: string }).path);

const run = (req: IndexRequest): unknown => {
  switch (req.method) {
    case 'indexedAt':
      return queries.indexedAt();
    case 'hasEmbeddings':
      return queries.hasEmbeddings();
    case 'keywordSearch':
      return queries.keywordSearch(...req.args);
    case 'ftsCandidates':
      return queries.ftsCandidates(...req.args);
    case 'rankedHits':
      return queries.rankedHits(...req.args);
    case 'chunkOfRef':
      return queries.chunkOfRef(...req.args);
    case 'conversationRefs':
      return queries.conversationRefs(...req.args);
    case 'mainCwds':
      return queries.mainCwds();
    case 'conversations':
      return queries.conversations(...req.args);
    case 'conversation':
      return queries.conversation(...req.args);
    case 'chunks':
      return queries.chunks(...req.args);
    case 'usage':
      return queries.usage(...req.args);
  }
};

parentPort?.on('message', (req: IndexRequest) => {
  let reply: IndexReply;
  try {
    reply = { id: req.id, value: run(req) };
  } catch (err) {
    reply = {
      id: req.id,
      error: {
        kind: err instanceof IndexQueryError ? err.kind : 'internal',
        message: err instanceof Error ? err.message : String(err),
      },
    };
  }
  parentPort?.postMessage(reply);
});
