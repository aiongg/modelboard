// Merging a keyword ranking with a vector ranking. Shared by the server's helper and the command
// line; erasable TypeScript only.

/** Candidates taken from each ranking before fusion, and from the vector ranking per query. */
export const CANDIDATES = 200;
const RRF_K = 60;

/** Reciprocal rank fusion of ranked chunk-id lists: [chunkId, score], best first. */
export const rrf = (...rankings: readonly (readonly number[])[]): [number, number][] => {
  const score = new Map<number, number>();
  for (const ranking of rankings) {
    ranking.forEach((cid, i) => {
      score.set(cid, (score.get(cid) ?? 0) + 1 / (RRF_K + i + 1));
    });
  }
  // Array.prototype.sort is stable, so ties keep first-seen order.
  return [...score].sort((x, y) => y[1] - x[1]);
};
