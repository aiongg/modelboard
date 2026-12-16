/** SQLite and PostgreSQL word a unique violation differently; neither message holds a value. */
export const isUniqueViolation = (err: unknown): boolean => {
  const e = err as { code?: unknown; message?: unknown } | null;
  return (
    e?.code === '23505' ||
    e?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    (typeof e?.message === 'string' && /unique/i.test(e.message))
  );
};
