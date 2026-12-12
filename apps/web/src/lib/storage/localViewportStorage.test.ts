import type { BoardId } from '@modelboard/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createLocalViewportStorage } from './localViewportStorage.ts';

const board = 'b1' as BoardId;

describe('local viewport storage', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('loads views saved before the levels, and keeps the level view', () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    });
    const storage = createLocalViewportStorage();
    data.set(`modelboard:viewport:${board}`, JSON.stringify({ x: 5, y: 6, zoom: 0.5 }));
    expect(storage.load(board)).toEqual({ viewport: { x: 5, y: 6, zoom: 0.5 }, levels: null });

    const levels = {
      level: 'scan',
      cell: { col: -1, row: 2 },
      scanCentre: { x: 1, y: 2 },
    } as const;
    storage.save(board, { viewport: { x: 1, y: 2, zoom: 0.3 }, levels });
    expect(storage.load(board)).toEqual({ viewport: { x: 1, y: 2, zoom: 0.3 }, levels });

    data.set(
      `modelboard:viewport:${board}`,
      JSON.stringify({ x: 5, y: 6, zoom: 0.5, levels: { level: 'zoomed' } }),
    );
    expect(storage.load(board)?.levels).toBeNull();
  });
});
