/** Which fields of each entity changed locally and are not saved yet. Plain, not reactive. */
export class ChangedFields<Id, Field> {
  readonly #changed = new Map<Id, Set<Field>>();

  add(id: Id, fields: readonly Field[]): void {
    const set = this.#changed.get(id) ?? new Set<Field>();
    for (const f of fields) set.add(f);
    this.#changed.set(id, set);
  }

  has(id: Id): boolean {
    return this.#changed.has(id);
  }

  /** Returns and forgets the entity's changed fields. */
  take(id: Id): Field[] {
    const fields = this.#changed.get(id);
    this.#changed.delete(id);
    return fields ? [...fields] : [];
  }

  delete(id: Id): void {
    this.#changed.delete(id);
  }
}

/** Ids in `current` that `incoming` no longer contains. */
export const missingIds = <Id>(current: Iterable<Id>, incoming: Iterable<{ id: Id }>): Id[] => {
  const keep = new Set<Id>();
  for (const item of incoming) keep.add(item.id);
  return [...current].filter((id) => !keep.has(id));
};
