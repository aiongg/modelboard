import { afterEach, expect, it, vi } from 'vitest';
import type { UndoTop } from '../lib/state/boardStore.svelte.ts';
import { UndoOffer } from './undoOffer.svelte.ts';

const tidy = (id: number): UndoTop => ({ id, kind: 'tidy', itemKind: null });

afterEach(() => {
  vi.useRealTimers();
});

it('offers only steps recorded after the first look, while each is the last one', () => {
  vi.useFakeTimers();
  const offer = new UndoOffer();

  offer.see(tidy(3), false);
  expect(offer.chip(tidy(3))).toBeNull();

  offer.see(tidy(4), false);
  expect(offer.chip(tidy(4))).toEqual({ id: 4, message: 'Windows tidied' });
  expect(offer.chip(tidy(5))).toBeNull();

  vi.advanceTimersByTime(8000);
  expect(offer.chip(tidy(4))).toBeNull();
});

it('offers no chip for a move on large screens', () => {
  const offer = new UndoOffer();
  offer.see(null, false);
  const move: UndoTop = { id: 1, kind: 'move', itemKind: null };
  offer.see(move, false);
  expect(offer.chip(move)).toBeNull();
  offer.see({ ...move, id: 2 }, true);
  expect(offer.chip({ ...move, id: 2 })).toEqual({ id: 2, message: 'Window moved' });
});
