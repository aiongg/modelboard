const RENAMED_KEYS: Readonly<Record<string, string>> = {
  workspaceId: 'projectId',
  workspacePath: 'projectPath',
};

/**
 * `value` with the names of releases from before workspaces were called projects replaced by
 * today's: the keys `workspaceId` and `workspacePath` at any depth, and the `workspace.upserted`
 * event. Workers keep running across a deploy on the release they started with, and paired
 * machines update after their hub, so messages from them can still use the old names, as can
 * what a browser saved before the update. Each boundary that reads such messages or records
 * passes them through here first. Transcript entries are
 * left as written: they hold the model's own tool inputs. Remove after the next release.
 */
export const withProjectNames = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(withProjectNames);
  if (typeof value !== 'object' || value === null) return value;
  // Only plain objects: a stored upload's Blob, say, stays as it is.
  const proto: unknown = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return value;
  const object = value as Record<string, unknown>;
  if (object['type'] === 'agent.entry') return value;
  const legacyUpsert = object['type'] === 'workspace.upserted';
  return Object.fromEntries(
    Object.entries(object).map(([key, field]) => {
      if (legacyUpsert && key === 'type') return [key, 'project.upserted'];
      if (legacyUpsert && key === 'workspace') return ['project', withProjectNames(field)];
      return [RENAMED_KEYS[key] ?? key, withProjectNames(field)];
    }),
  );
};
