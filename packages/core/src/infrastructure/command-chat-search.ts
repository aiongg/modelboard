import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { z } from 'zod';
import type { ChatSearch, ChatSearchHit } from '../domain/ports.ts';

const run = promisify(execFile);

export const CHAT_SEARCH_LIMIT = 50;

const SearchOutput = z.object({
  hits: z.array(z.looseObject({ session_id: z.string().min(1), snippet: z.string() })),
});

/** The search tool marks matched words as «word». */
export const stripMatchMarkers = (snippet: string): string => snippet.replace(/[«»]/g, '');

export const parseSearchOutput = (stdout: string): ChatSearchHit[] =>
  SearchOutput.parse(JSON.parse(stdout)).hits.map((hit) => ({
    claudeSessionId: hit.session_id,
    snippet: stripMatchMarkers(hit.snippet),
  }));

export interface CommandChatSearchOptions {
  timeoutMs?: number;
}

/**
 * Searches transcripts with an external command (run without a shell):
 * `<cmd> search --mode fts --main-only --json --limit 50 --project <path> -- <words…>`.
 * A missing, failing or slow command yields no hits.
 */
export class CommandChatSearch implements ChatSearch {
  readonly #command: string;
  readonly #timeoutMs: number;

  constructor(command: string, options: CommandChatSearchOptions = {}) {
    this.#command = command;
    this.#timeoutMs = options.timeoutMs ?? 5_000;
  }

  async search(projectPath: string, query: string): Promise<ChatSearchHit[]> {
    const words = query.split(/\s+/).filter((w) => w !== '');
    if (words.length === 0) return [];
    const args = [
      'search',
      '--mode',
      'fts',
      '--main-only',
      '--json',
      '--limit',
      String(CHAT_SEARCH_LIMIT),
      '--project',
      projectPath,
      '--',
      ...words,
    ];
    try {
      const { stdout } = await run(this.#command, args, {
        timeout: this.#timeoutMs,
        encoding: 'utf8',
        maxBuffer: 4 * 1024 * 1024,
      });
      return parseSearchOutput(stdout);
    } catch {
      return [];
    }
  }
}

/** For processes that never search transcripts. */
export const NO_CHAT_SEARCH: ChatSearch = { search: () => Promise.resolve([]) };
