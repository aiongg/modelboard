/** Ids in `current` that `incoming` no longer contains. */
export const missingIds = <Id>(current: Iterable<Id>, incoming: Iterable<{ id: Id }>): Id[] => {
  const keep = new Set<Id>();
  for (const item of incoming) keep.add(item.id);
  return [...current].filter((id) => !keep.has(id));
};
