import { describe, expect, it } from 'vitest';
import { CreateNoteInput, UpdateNotePatch } from './note.ts';

describe('note schemas', () => {
  it('rejects an empty or unknown-field patch', () => {
    expect(UpdateNotePatch.safeParse({}).success).toBe(false);
    expect(UpdateNotePatch.safeParse({ boardId: 'x' }).success).toBe(false);
    expect(UpdateNotePatch.safeParse({ text: 'hi' }).success).toBe(true);
  });

  it('requires a uuid id and finite coordinates on create', () => {
    const id = crypto.randomUUID();
    expect(CreateNoteInput.safeParse({ id, x: 0, y: 0 }).success).toBe(true);
    expect(CreateNoteInput.safeParse({ id: 'nope', x: 0, y: 0 }).success).toBe(false);
    expect(CreateNoteInput.safeParse({ id, x: Infinity, y: 0 }).success).toBe(false);
  });
});
