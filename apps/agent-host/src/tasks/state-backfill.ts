import { readFile } from 'node:fs/promises';
import { latestSession } from '@modelboard/core';
import type { Clock, Repositories, TaskUseCases } from '@modelboard/core';
import type { Agent, Task } from '@modelboard/shared';
import type { Logger } from 'pino';
import { findSessionFile } from '../sessions/transcripts.ts';

/** Marks the job done in the database, so it runs once per database. */
export const STATE_BACKFILL_JOB = 'backfill-task-state';

const STATE_MAX = 400;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** The text blocks of one transcript line, if it is the main thread's assistant message. */
const assistantText = (line: string): string | null => {
  if (!line.includes('"assistant"')) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(line);
  } catch {
    return null;
  }
  if (!isRecord(parsed) || parsed['type'] !== 'assistant') return null;
  if (parsed['isSidechain'] === true || parsed['isApiErrorMessage'] === true) return null;
  const message = parsed['message'];
  if (!isRecord(message) || message['model'] === '<synthetic>') return null;
  const content = message['content'];
  if (!Array.isArray(content)) return null;
  const text = content
    .flatMap((block) =>
      isRecord(block) && block['type'] === 'text' && typeof block['text'] === 'string'
        ? [block['text']]
        : [],
    )
    .join('\n\n')
    .trim();
  return text === '' ? null : text;
};

const HEADING = /^#{1,6}\s/;
const RULE = /^([-*_]\s*){3,}$/;

/** One Markdown line as plain text. */
const plainLine = (line: string): string =>
  line
    .replace(/^>\s?/, '')
    .replace(/^([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/, '')
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])\*(\S(?:.*?\S)?)\*(?=[\s).,:;!?]|$)/g, '$1$2')
    .trim();

const clip = (text: string, max: number): string => {
  if (text.length <= max) return text;
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
};

/**
 * A task state from a Claude transcript (JSONL): the first paragraph of the last assistant text
 * on the main thread, as plain text, at most 400 characters. Headings, rules and code blocks are
 * left out. Null when there is no such text.
 */
export const stateFromTranscript = (jsonl: string): string | null => {
  const lines = jsonl.split('\n');
  for (let i = lines.length - 1; i >= 0; i--) {
    const text = assistantText(lines[i] ?? '');
    if (text === null) continue;
    const prose = text.replace(/^(```|~~~)[^\n]*\n[\s\S]*?^\1[^\n]*$/gm, '');
    for (const paragraph of prose.split(/\n\s*\n/)) {
      const words = paragraph
        .split('\n')
        .map((line) => line.trim())
        .filter((line) => line !== '' && !HEADING.test(line) && !RULE.test(line))
        .map(plainLine)
        .filter((line) => line !== '')
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (words !== '') return clip(words, STATE_MAX);
    }
  }
  return null;
};

export interface StateBackfillDeps {
  repos: Pick<Repositories, 'tasks' | 'agents' | 'projects' | 'settings'>;
  tasks: Pick<TaskUseCases, 'recordTurn'>;
  /** Claude config dirs a transcript may be in. */
  configDirs: () => Promise<string[]>;
  clock: Clock;
  logger: Pick<Logger, 'info'>;
  read?: (path: string) => Promise<string>;
}

export interface StateBackfillResult {
  filled: number;
  skipped: number;
}

/**
 * Gives each open task with an empty state, written by the conversion from older data, a state
 * from its newest session's transcript, once per database. Null when it ran before.
 */
export const backfillTaskStates = async (
  deps: StateBackfillDeps,
): Promise<StateBackfillResult | null> => {
  const { repos } = deps;
  if (await repos.settings.jobDone(STATE_BACKFILL_JOB)) return null;
  const empty = (task: Task | undefined): boolean => task?.state.trim() === '';
  const tasks = (await repos.tasks.listOpen()).filter(empty);
  const result: StateBackfillResult = { filled: 0, skipped: 0 };
  if (tasks.length > 0) {
    const [agents, projects, dirs] = await Promise.all([
      repos.agents.listByTasks(tasks.map((t) => t.id)),
      repos.projects.list(),
      deps.configDirs(),
    ]);
    const paths = new Map(projects.map((p) => [p.id, p.path]));
    const byTask = new Map<string, Agent[]>();
    for (const agent of agents) {
      if (agent.taskId !== null)
        byTask.set(agent.taskId, [...(byTask.get(agent.taskId) ?? []), agent]);
    }
    const read = deps.read ?? ((path: string) => readFile(path, 'utf8'));
    for (const task of tasks) {
      const sessions = byTask.get(task.id);
      if (!sessions) continue;
      const state = await stateOf(latestSession(sessions), paths, dirs, read);
      // A session may have reported since the listing.
      if (state === null || !empty(await repos.tasks.findById(task.id))) {
        result.skipped++;
        continue;
      }
      await deps.tasks.recordTurn(task.id, { state });
      result.filled++;
    }
  }
  await repos.settings.markJobDone(STATE_BACKFILL_JOB, deps.clock.now());
  deps.logger.info(result, 'filled empty task states from transcripts');
  return result;
};

const stateOf = async (
  agent: Agent | undefined,
  paths: ReadonlyMap<string, string>,
  dirs: readonly string[],
  read: (path: string) => Promise<string>,
): Promise<string | null> => {
  const cwd = agent ? paths.get(agent.projectId) : undefined;
  if (!agent?.claudeSessionId || cwd === undefined) return null;
  const path = await findSessionFile(agent.claudeSessionId, cwd, null, dirs);
  if (path === null) return null;
  try {
    return stateFromTranscript(await read(path));
  } catch {
    return null;
  }
};
