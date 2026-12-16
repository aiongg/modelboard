import { NotFoundError } from '@modelboard/core';
import type {
  AgentMark,
  AgentSession,
  Repositories,
  TranscriptReader,
  TransactionRunner,
} from '@modelboard/core';
import { ENTRIES_PAGE_MAX } from '@modelboard/shared';
import type {
  AgentEntry,
  AgentEntryKind,
  AgentId,
  EntryId,
  SubagentStep,
} from '@modelboard/shared';
import { readdir, readFile, stat } from 'node:fs/promises';
import type { Logger } from 'pino';
import { matchUserMarks, metadataMarks } from './legacy-entries.ts';
import type { SessionFileIndex } from '../runtime/session-file.ts';
import { SessionFileIndexes } from './session-files.ts';
import { parseSubagentMeta, runEntries, stepFromRun, summariseRun } from './subagent-steps.ts';
import type { RunSummary, SubagentMeta } from './subagent-steps.ts';
import {
  copiedBytesOf,
  entriesAfter,
  mergeTranscript,
  toTranscriptMark,
} from './transcript-merge.ts';
import type { TranscriptBand, TranscriptMark } from './transcript-merge.ts';
import { findSessionFile } from './transcripts.ts';

const META_SUFFIX = '.meta.json';

const MISSING_TEXT = 'Claude Code removed this part of the conversation.';

export interface TranscriptServiceDeps {
  repos: Pick<Repositories, 'agents' | 'projects' | 'sessions' | 'marks' | 'legacyEntries'>;
  /** Reads marks and legacy rows together, so a prune moving rows between them is seen whole. */
  tx: TransactionRunner;
  /** Every Claude config directory a session file may be in. */
  configDirs: () => Promise<string[]>;
  /** The worker's live tail; null when the agent has no worker. */
  liveTail: (agentId: AgentId) => Promise<AgentEntry[] | null>;
  logger: Pick<Logger, 'warn'>;
  /** The session file index cache; by default one of its own, of the default size. */
  indexes?: SessionFileIndexes;
}

/** One of an agent's Claude sessions and its file; null when no copy of the file exists. */
export interface SessionFile {
  session: AgentSession;
  file: SessionFileIndex | null;
}

const missingNotice = (agentId: AgentId, session: AgentSession): TranscriptMark => ({
  entry: {
    id: `transcript-missing:${session.claudeSessionId}` as EntryId,
    agentId,
    kind: 'notice',
    text: MISSING_TEXT,
    createdAt: session.createdAt,
  },
  // Before every real mark (they count from 1), so it heads its session.
  seq: 0,
  sessionOrdinal: session.ordinal,
  afterEntryId: null,
  claudeUuid: null,
  blockIndex: null,
});

/**
 * The metadata an earlier release's worker wrote since the last prune, as marks, so it shows
 * where it happened: a user message at its line (its id is not the line's uuid), the rest after
 * the content they followed. Rows that follow content no file holds yet stay at the end.
 */
const placeLateMetadata = (
  marks: readonly AgentMark[],
  rows: readonly AgentEntry[],
  late: readonly AgentEntry[],
  files: readonly SessionFile[],
): AgentMark[] => {
  if (late.length === 0) return [];
  const lateIds = new Set(late.map((row) => row.id));
  const markIds = new Set(marks.map((m) => m.id));
  const candidates = metadataMarks(rows, files.at(-1)?.session.ordinal ?? null).filter(
    (m) => lateIds.has(m.id) && !markIds.has(m.id),
  );
  const lines = candidates.some((m) => m.kind === 'user_message')
    ? files.flatMap(({ file }) => (file ? [...file.userLines()] : []))
    : [];
  const matches = new Map(matchUserMarks([...marks, ...candidates], lines).map((m) => [m.id, m]));
  return candidates.flatMap((mark) => {
    const match = matches.get(mark.id);
    if (match) return [{ ...mark, ...match }];
    const anchor = mark.afterEntryId;
    const inFile = anchor !== null && files.some(({ file }) => file?.entry(anchor) !== undefined);
    return inFile ? [mark] : [];
  });
};

const ofKinds = (
  entries: AgentEntry[],
  kinds: readonly AgentEntryKind[] | undefined,
): AgentEntry[] => (kinds === undefined ? entries : entries.filter((e) => kinds.includes(e.kind)));

/**
 * Serves agent transcripts read from Claude Code's session files, merged with the marks stored
 * in the database, archived rows from before, and the worker's live tail.
 */
export class TranscriptService implements TranscriptReader {
  readonly #d: TranscriptServiceDeps;
  readonly #indexes: SessionFileIndexes;
  /** Meta files of finished subagent runs, which no longer change. */
  readonly #metas = new Map<string, SubagentMeta>();
  /** Derived run summaries by file path, valid while the file's size and mtime match. */
  readonly #summaries = new Map<string, { key: string; summary: RunSummary }>();

  constructor(deps: TranscriptServiceDeps) {
    this.#d = deps;
    this.#indexes = deps.indexes ?? new SessionFileIndexes(deps.logger);
  }

  /** The agent's entries with seq above `after`, at most ENTRIES_PAGE_MAX of them. */
  async listEntries(agentId: AgentId, after: number): Promise<AgentEntry[]> {
    return entriesAfter(await this.#merged(agentId), after, ENTRIES_PAGE_MAX);
  }

  async listFirst(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    return ofKinds(await this.#merged(agentId), kinds).slice(0, limit);
  }

  async listRecent(
    agentId: AgentId,
    limit: number,
    kinds?: readonly AgentEntryKind[],
  ): Promise<AgentEntry[]> {
    return ofKinds(await this.#merged(agentId), kinds).slice(-limit);
  }

  /** The agent's whole transcript, in seq order. */
  listAll(agentId: AgentId): Promise<AgentEntry[]> {
    return this.#merged(agentId);
  }

  async findEntry(agentId: AgentId, entryId: EntryId): Promise<AgentEntry | null> {
    return (await this.#merged(agentId)).find((e) => e.id === entryId) ?? null;
  }

  /**
   * The entries of the subagent run that tool call `toolUseId` started, in file order; empty
   * when no session file of the agent holds that run.
   */
  async stepEntries(agentId: AgentId, toolUseId: string): Promise<AgentEntry[]> {
    for (const { file } of await this.sessionFiles(agentId)) {
      if (file === null) continue;
      const run = (await this.#subagentRuns(file)).get(toolUseId);
      if (run === undefined) continue;
      const index = await this.#indexes.get(run.path);
      return index === null ? [] : runEntries(agentId, index.entries());
    }
    return [];
  }

  /** The session file's subagent runs by the id of the tool call that started each. */
  async #subagentRuns(
    file: SessionFileIndex,
  ): Promise<Map<string, { meta: SubagentMeta; path: string }>> {
    const dir = `${file.path.replace(/\.jsonl$/, '')}/subagents`;
    let names: string[];
    try {
      names = await readdir(dir);
    } catch {
      return new Map();
    }
    const runs = new Map<string, { meta: SubagentMeta; path: string }>();
    await Promise.all(
      names
        .filter((n) => n.endsWith(META_SUFFIX))
        .map(async (name) => {
          const metaPath = `${dir}/${name}`;
          let meta = this.#metas.get(metaPath) ?? null;
          if (meta === null) {
            try {
              meta = parseSubagentMeta(await readFile(metaPath, 'utf8'));
            } catch {
              return;
            }
            if (meta === null) return;
            // Only a finished run's meta stays as it is.
            if (meta.finished) this.#metas.set(metaPath, meta);
          }
          const path = `${metaPath.slice(0, -META_SUFFIX.length)}.jsonl`;
          runs.set(meta.toolUseId, { meta, path });
        }),
    );
    return runs;
  }

  /** The run's summary, recomputed only when its file changed. */
  async #runSummary(path: string): Promise<RunSummary | null> {
    let key: string;
    try {
      const { size, mtimeMs } = await stat(path);
      key = `${String(size)}:${String(mtimeMs)}`;
    } catch {
      return null;
    }
    const cached = this.#summaries.get(path);
    if (cached?.key === key) return cached.summary;
    const index = await this.#indexes.get(path);
    if (index === null) return null;
    const summary = summariseRun(index.entries());
    this.#summaries.set(path, { key, summary });
    return summary;
  }

  /** Refines the step line of each Agent call with what the subagent's file says. */
  async #withSubagentSteps(
    entries: AgentEntry[],
    files: readonly SessionFile[],
    workerLive: boolean,
  ): Promise<AgentEntry[]> {
    const calls = entries.filter(
      (e): e is Extract<AgentEntry, { kind: 'tool_call' }> =>
        e.kind === 'tool_call' && e.subagent !== null,
    );
    if (calls.length === 0) return entries;
    const steps = new Map<string, SubagentStep>();
    await Promise.all(
      files.map(async ({ file }) => {
        if (file === null) return;
        const runs = await this.#subagentRuns(file);
        await Promise.all(
          calls.map(async (call) => {
            const run = runs.get(call.toolUseId);
            if (run === undefined || call.subagent === null) return;
            const summary = await this.#runSummary(run.path);
            if (summary === null) return;
            steps.set(call.toolUseId, stepFromRun(call.subagent, run.meta, summary, workerLive));
          }),
        );
      }),
    );
    return entries.map((e) => {
      const step = e.kind === 'tool_call' ? steps.get(e.toolUseId) : undefined;
      return e.kind === 'tool_call' && step ? { ...e, subagent: step } : e;
    });
  }

  /** The agent's whole transcript, oldest first. */
  async #merged(agentId: AgentId): Promise<AgentEntry[]> {
    const [agent, files, [marks, rows], live] = await Promise.all([
      this.#d.repos.agents.findById(agentId),
      this.sessionFiles(agentId),
      this.#d.tx.run((repos) =>
        Promise.all([repos.marks.listByAgent(agentId), repos.legacyEntries.listByAgent(agentId)]),
      ),
      this.#d.liveTail(agentId),
    ]);
    const rewinds = agent?.rewinds ?? [];
    const bands: TranscriptBand[] = files.map(({ session, file }) => ({
      ordinal: session.ordinal,
      file,
      copiedBytes: copiedBytesOf(rewinds, session.ordinal),
    }));
    // Workers of an earlier release keep writing legacy rows after the migration, until they
    // exit. Every archived transcript has marks (its user messages), and the migration and the
    // prune give marks the time of the rows they come from, so rows newer than the newest mark
    // were written later: they are not in the archive but still on their way to the file.
    const newestMark = marks.reduce((t, m) => Math.max(t, Date.parse(m.createdAt)), -Infinity);
    const isLate = (row: AgentEntry): boolean => Date.parse(row.createdAt) > newestMark;
    const legacy = rows.filter((row) => !isLate(row));
    const late = rows.filter(isLate);
    const firstLegacySeq = legacy.find((e) => !(e.kind === 'tool_call' && e.parentToolUseId))?.seq;
    const transcriptMarks = marks.map((m) => {
      const mark = toTranscriptMark(m);
      // A mark copied from the archive that nothing preceded opens the archive band, not its
      // session's band, which comes after every archived row.
      return firstLegacySeq !== undefined &&
        m.afterEntryId === null &&
        m.sessionOrdinal === 1 &&
        m.seq < firstLegacySeq
        ? { ...mark, sessionOrdinal: 0 }
        : mark;
    });
    const placed = placeLateMetadata(marks, rows, late, files);
    transcriptMarks.push(...placed.map(toTranscriptMark));
    const placedIds = new Set(placed.map((m) => m.id));
    const latest = files.at(-1);
    for (const { session, file } of files) {
      // While a worker runs, its newest session's file may not be written yet.
      if (file === null && !(live !== null && session === latest?.session)) {
        transcriptMarks.push(missingNotice(agentId, session));
      }
    }
    const merged = mergeTranscript({
      agentId,
      bands,
      marks: transcriptMarks,
      legacy,
      lateLegacy: late.filter((row) => !placedIds.has(row.id)),
      live: live ?? [],
      cuts: rewinds,
    });
    return this.#withSubagentSteps(merged, files, live !== null);
  }

  /** The agent's sessions in order, each with its file's index brought up to date. */
  async sessionFiles(agentId: AgentId): Promise<SessionFile[]> {
    const { repos } = this.#d;
    const [agent, sessions, dirs] = await Promise.all([
      repos.agents.findById(agentId),
      repos.sessions.listByAgent(agentId),
      this.#d.configDirs(),
    ]);
    if (!agent) throw new NotFoundError('agent', agentId);
    if (sessions.length === 0) return [];
    const project = await repos.projects.findById(agent.projectId);
    if (!project) throw new NotFoundError('project', agent.projectId);
    const files = await Promise.all(
      sessions.map(async (session) => ({
        session,
        file: await this.#locate(session, project.path, dirs),
      })),
    );
    this.#indexes.evict(new Set(files.flatMap((f) => (f.file ? [f.file] : []))));
    return files;
  }

  /**
   * The session's file: in its recorded config dir if it is there, else the most recently
   * modified copy in any config dir (`findSessionFile`).
   */
  async #locate(
    session: AgentSession,
    cwd: string,
    dirs: readonly string[],
  ): Promise<SessionFileIndex | null> {
    const path = await findSessionFile(session.claudeSessionId, cwd, session.configDir, dirs);
    return path === null ? null : this.#indexes.get(path);
  }
}
