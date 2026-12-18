/** One-line descriptions of tool calls, for step rows and permission cards. */

const MAX_SUMMARY = 120;

const asRecord = (input: unknown): Record<string, unknown> =>
  typeof input === 'object' && input !== null ? (input as Record<string, unknown>) : {};

const firstLine = (text: string): string => {
  const line = text.trim().split('\n')[0] ?? '';
  return line.length > MAX_SUMMARY ? `${line.slice(0, MAX_SUMMARY - 1)}…` : line;
};

/** The last two segments of a path, enough to recognise a file. */
export const pathTail = (path: string): string => {
  const parts = path.split('/').filter(Boolean);
  return parts.length <= 2 ? path : `…/${parts.slice(-2).join('/')}`;
};

/** Which input field names the call best, per tool. */
const SUMMARY_FIELD: Record<string, { field: string; path?: boolean }> = {
  Read: { field: 'file_path', path: true },
  Write: { field: 'file_path', path: true },
  Edit: { field: 'file_path', path: true },
  MultiEdit: { field: 'file_path', path: true },
  NotebookEdit: { field: 'notebook_path', path: true },
  Bash: { field: 'command' },
  Grep: { field: 'pattern' },
  Glob: { field: 'pattern' },
  WebFetch: { field: 'url' },
  WebSearch: { field: 'query' },
  Task: { field: 'description' },
  Agent: { field: 'description' },
};

/** A short description of what a tool call does, e.g. the file it reads or the command. */
export const toolInputSummary = (name: string, input: unknown): string => {
  const record = asRecord(input);
  // A question for the user (`questions: [{ question }]`) reads best as its first question.
  const questions = record['questions'];
  const question = Array.isArray(questions) ? asRecord(questions[0])['question'] : undefined;
  if (typeof question === 'string' && question.trim() !== '') return firstLine(question);
  if (name === 'Workflow') {
    const script = typeof record['script'] === 'string' ? record['script'] : '';
    const metaName = /\bname:\s*['"`]([^'"`\n]+)['"`]/.exec(script)?.[1];
    if (metaName !== undefined) return metaName;
  }
  const known = SUMMARY_FIELD[name];
  const value = known ? record[known.field] : undefined;
  if (typeof value === 'string' && value.trim() !== '') {
    return known?.path ? pathTail(value) : firstLine(value);
  }
  const anyString = Object.values(record).find(
    (v): v is string => typeof v === 'string' && v.trim() !== '',
  );
  return anyString ? firstLine(anyString) : '';
};

type Category = 'read' | 'run' | 'edit' | 'search' | 'web' | 'agent';

const CATEGORY: Record<string, Category> = {
  Read: 'read',
  Bash: 'run',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Grep: 'search',
  Glob: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Task: 'agent',
  Agent: 'agent',
};

const PHRASE: Record<Category, [verb: string, one: string, many: string]> = {
  read: ['read', 'file', 'files'],
  run: ['ran', 'command', 'commands'],
  edit: ['edited', 'file', 'files'],
  search: ['ran', 'search', 'searches'],
  web: ['made', 'web request', 'web requests'],
  agent: ['ran', 'subagent', 'subagents'],
};

/** Most categories a summary names before it falls back to a step count. */
const MAX_CATEGORIES = 3;

/**
 * "Read 3 files, ran 2 commands" for a list of tool names, or null when a tool has no known
 * category or the mix is too varied to say briefly.
 */
export const summariseTools = (names: readonly string[]): string | null => {
  if (names.length === 0) return null;
  const counts = new Map<Category, number>();
  for (const name of names) {
    const category = CATEGORY[name];
    if (!category) return null;
    counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  if (counts.size > MAX_CATEGORIES) return null;
  const text = [...counts]
    .map(([category, n]) => {
      const [verb, one, many] = PHRASE[category];
      return `${verb} ${n} ${n === 1 ? one : many}`;
    })
    .join(', ');
  return text.charAt(0).toUpperCase() + text.slice(1);
};
