import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  EmbedHelper,
  GitHistoryProjectFolder,
  InvalidInputError,
  makeHistoryUseCases,
  NotFoundError,
  SemanticUnavailableError,
  SqliteTranscriptIndex,
  UnavailableError,
} from '../src/index.ts';
import type { HistoryDeps, HitSource, SemanticSearch, TranscriptIndex } from '../src/index.ts';
import { main as historyMain } from '../src/infrastructure/history/history-cli.ts';
import { HistorySearchQuery, HistoryUsageQuery } from '@modelboard/shared';
import type { HistorySearchParams, HistoryUsageParams } from '@modelboard/shared';

// A tiny index that the history indexer builds from invented transcripts.

const SID_A = '11111111-2222-3333-4444-555555555555';
const SID_B = '66666666-7777-8888-9999-000000000000';
const SID_C = '12121212-3434-5656-7878-909090909090';
const AGENT = 'a0123456789abcdef';

let tmp: string;
let env: NodeJS.ProcessEnv;
let index: SqliteTranscriptIndex;

let n = 0;
const rec = (
  sid: string,
  type: 'user' | 'assistant',
  content: unknown,
  at: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  parentUuid: null,
  isSidechain: false,
  type,
  uuid: `u${++n}`,
  timestamp: at,
  cwd: '/work/alpha',
  sessionId: sid,
  message: { role: type, content },
  ...extra,
});

const call = (
  sid: string,
  rid: string,
  text: string,
  tool: string,
  at: string,
  extra: Record<string, unknown> = {},
): Record<string, unknown> =>
  rec(
    sid,
    'assistant',
    [
      { type: 'text', text },
      { type: 'tool_use', id: `t${rid}`, name: tool, input: {} },
    ],
    at,
    {
      requestId: rid,
      message: {
        role: 'assistant',
        model: 'model-one',
        id: `m${rid}`,
        usage: { input_tokens: 10, output_tokens: 5, cache_read_input_tokens: 100 },
        content: [
          { type: 'text', text },
          { type: 'tool_use', id: `t${rid}`, name: tool, input: {} },
        ],
      },
      ...extra,
    },
  );

const filler = (word: string) =>
  `${Array.from({ length: 60 }, (_, i) => `${word}${i}`).join(' ')}.`;

const write = (path: string, records: Record<string, unknown>[]): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, records.map((r) => `${JSON.stringify(r)}\n`).join(''));
};

// `modelboard-history <args>`, run in this process; returns what it prints.
const cli = (args: string[]): string => {
  let out = '';
  const status = historyMain(args, {
    env,
    out: (s) => {
      out += s;
    },
    err: () => undefined,
  });
  expect(status).toBe(0);
  return out;
};

beforeAll(() => {
  process.env['TZ'] = 'UTC'; // usage_daily days are local dates
  tmp = mkdtempSync(join(tmpdir(), 'modelboard-history-'));
  env = {
    PATH: process.env['PATH'],
    HOME: tmp,
    TZ: 'UTC',
    CLAUDE_CONFIG_DIR: join(tmp, 'claude'),
    MODELBOARD_HISTORY_DIR: join(tmp, 'history'),
    XDG_CONFIG_HOME: join(tmp, 'config'),
    XDG_DATA_HOME: join(tmp, 'data'),
  };
  const projects = join(tmp, 'claude', 'projects');
  // A: six turns, so it has several chunks; one Bash call per answer; a subagent.
  const a: Record<string, unknown>[] = [
    { type: 'session-owner', accountUuid: 'acct-a', sessionId: SID_A },
  ];
  for (let t = 0; t < 6; t++) {
    const at = (s: number) => `2026-11-01T10:0${t}:${String(s).padStart(2, '0')}Z`;
    a.push(
      rec(SID_A, 'user', `Question ${t} about the walrus credentials. ${filler('ask')}`, at(0), {
        origin: { kind: 'human' },
      }),
      call(
        SID_A,
        `r${t}`,
        `Answer ${t}: rotate them with the broker. ${filler('reply')}`,
        'Bash',
        at(1),
      ),
    );
  }
  a.push({ type: 'ai-title', aiTitle: 'Walrus credential rotation', sessionId: SID_A });
  write(join(projects, '-work-alpha', `${SID_A}.jsonl`), a);
  write(join(projects, '-work-alpha', SID_A, 'subagents', `agent-${AGENT}.jsonl`), [
    rec(SID_A, 'user', 'Survey the quokka module for walrus usage', '2026-11-01T10:30:00Z', {
      isSidechain: true,
    }),
    rec(
      SID_A,
      'assistant',
      [{ type: 'text', text: 'Quokka survey done.' }],
      '2026-11-01T10:31:00Z',
      {
        isSidechain: true,
      },
    ),
  ]);
  writeFileSync(
    join(projects, '-work-alpha', SID_A, 'subagents', `agent-${AGENT}.meta.json`),
    JSON.stringify({ agentType: 'Explore', description: 'Quokka survey' }),
  );
  // B: in a Claude worktree of /work/beta, another account.
  const cwdB = '/work/beta/.claude/worktrees/feature';
  write(join(projects, '-work-beta', `${SID_B}.jsonl`), [
    { type: 'session-owner', accountUuid: 'acct-b', sessionId: SID_B },
    rec(SID_B, 'user', 'Is the walrus zebra pipeline ready?', '2026-11-05T09:00:00Z', {
      cwd: cwdB,
    }),
    rec(
      SID_B,
      'assistant',
      [{ type: 'text', text: 'Zebra pipeline is ready.' }],
      '2026-11-05T09:01:00Z',
      {
        cwd: cwdB,
      },
    ),
  ]);
  // C: older.
  write(join(projects, '-work-alpha', `${SID_C}.jsonl`), [
    rec(SID_C, 'user', 'An early walrus note', '2026-10-01T08:00:00Z'),
  ]);
  cli(['update']);
  index = new SqliteTranscriptIndex(join(tmp, 'history', 'index.db'));
});

afterAll(async () => {
  await index.close();
  rmSync(tmp, { recursive: true, force: true });
});

const uuids: Record<string, string> = { '/cfg/alice': 'acct-a', '/cfg/bob': 'acct-b' };

const deps = (over: Partial<HistoryDeps> = {}): HistoryDeps => ({
  index,
  semantic: null,
  projectFolders: new GitHistoryProjectFolder(),
  accounts: {
    list: () =>
      Promise.resolve(
        ['alice', 'bob'].map((name) => ({
          name,
          label: name,
          identity: null,
          signedIn: true,
          active: false,
        })),
      ),
    configDir: (name) => Promise.resolve(`/cfg/${name}`),
  },
  accountUuids: { uuidOf: (dir) => Promise.resolve(uuids[dir] ?? null) },
  homeDir: '/home/nobody',
  roots: ['/work'],
  ...over,
});

const search = (params: HistorySearchParams, over: Partial<HistoryDeps> = {}) =>
  makeHistoryUseCases(deps(over)).search(HistorySearchQuery.parse(params));

describe('history search', () => {
  it('finds keyword hits like the command line, grouped by conversation with marked words', async () => {
    const res = await search({ q: 'walrus', limit: 30 });
    expect(res.mode).toBe('fts');
    expect(res.note).toBeNull();
    expect(res.indexedAt).not.toBeNull();

    // Same hits, order, scores and snippets as `modelboard-history search`.
    const py = JSON.parse(
      cli(['search', '--mode', 'fts', '--json', '--limit', '30', 'walrus']),
    ) as {
      hits: { ref: string; score: number; snippet: string }[];
    };
    const raw = await index.keywordSearch(
      'walrus',
      { cwds: null, accountUuids: null, since: null, until: null, mainOnly: false },
      { limit: 30, perSession: 3 },
    );
    expect(raw.hits.map((h) => [h.ref, h.score, h.snippet])).toEqual(
      py.hits.map((h) => [h.ref, h.score, h.snippet]),
    );

    const a = res.conversations.find((g) => g.id === SID_A);
    expect(a).toMatchObject({
      title: 'Walrus credential rotation',
      project: { key: '/work/alpha', name: 'alpha', folder: 'alpha' },
      worktree: null,
      account: 'alice',
    });
    expect(a?.hits.length).toBeLessThanOrEqual(3);
    for (const g of res.conversations) {
      for (const h of g.hits) {
        expect(h.snippet.highlights.length).toBeGreaterThan(0);
        for (const [s, e] of h.snippet.highlights) {
          expect(h.snippet.text.slice(s, e).toLowerCase()).toBe('walrus');
        }
        expect(h.snippet.text).not.toMatch(/[«»]/);
      }
    }
    const b = res.conversations.find((g) => g.id === SID_B);
    expect(b).toMatchObject({
      project: { key: '/work/beta' },
      worktree: '/work/beta/.claude/worktrees/feature',
      account: 'bob',
    });
    // Each snippet comes from its own chunk, not the first chunk that matches.
    const seqs = new Set(a?.hits.map((h) => h.snippet.text));
    expect(seqs.size).toBe(a?.hits.length);
  });

  it('applies scope, project, account and date filters', async () => {
    const ids = async (params: Omit<HistorySearchParams, 'q'>) =>
      (await search({ q: 'walrus', ...params })).conversations.map((g) => g.id).sort();
    const withAgent = await search({ q: 'quokka' });
    expect(withAgent.conversations[0]?.hits[0]?.agent).toEqual({ id: AGENT, type: 'Explore' });
    expect((await search({ q: 'quokka', scope: 'main' })).conversations).toEqual([]);
    expect(await ids({ project: '/work/beta' })).toEqual([SID_B]);
    expect(await ids({ project: '/work/nowhere' })).toEqual([]);
    expect(await ids({ account: 'bob' })).toEqual([SID_B]);
    expect(await ids({ account: 'carol' })).toEqual([]);
    expect(await ids({ since: '2026-11-02' })).toEqual([SID_B]);
    expect(await ids({ until: '2026-10-01' })).toEqual([SID_C]);
  });

  it('falls back to any of the words with a note, and rejects malformed FTS syntax', async () => {
    const res = await search({ q: 'zebra nonexistentword' });
    expect(res.note).toMatch(/any of them/);
    expect(res.conversations.map((g) => g.id)).toEqual([SID_B]);
    await expect(search({ q: '"unterminated' })).rejects.toBeInstanceOf(InvalidInputError);
  });

  it('falls back to keywords with a note when the meaning-based helper fails', async () => {
    const withVectors: TranscriptIndex = {
      indexedAt: () => index.indexedAt(),
      hasEmbeddings: () => Promise.resolve(true),
      keywordSearch: (...args) => index.keywordSearch(...args),
      conversationRefs: (ids) => index.conversationRefs(ids),
      mainCwds: () => index.mainCwds(),
      conversations: (options) => index.conversations(options),
      conversation: (id) => index.conversation(id),
      chunks: (...args) => index.chunks(...args),
      usage: (filters) => index.usage(filters),
    };
    const failing: SemanticSearch = {
      search: () => Promise.reject(new SemanticUnavailableError('the search helper took too long')),
      similar: () =>
        Promise.reject(new SemanticUnavailableError('the search helper took too long')),
    };
    const res = await search(
      { q: 'zebra', mode: 'hybrid' },
      { index: withVectors, semantic: failing },
    );
    expect(res.mode).toBe('fts');
    expect(res.note).toBe(
      'meaning-based search is unavailable (the search helper took too long); showing keyword results',
    );
    expect(res.conversations.map((g) => g.id)).toEqual([SID_B]);
    const noVectors = await search({ q: 'zebra', mode: 'vec' }, { semantic: failing });
    expect(noVectors.note).toBe('no embeddings yet; showing keyword results');
    await expect(
      makeHistoryUseCases(deps({ index: withVectors, semantic: failing })).similar({
        ref: `${SID_A}:0`,
        limit: 10,
        scope: 'all',
      }),
    ).rejects.toBeInstanceOf(UnavailableError);
  });

  it('reports a missing index as unavailable', async () => {
    const missing = new SqliteTranscriptIndex(join(tmp, 'none', 'index.db'));
    try {
      await expect(search({ q: 'walrus' }, { index: missing })).rejects.toThrow(
        /no history index yet/,
      );
    } finally {
      await missing.close();
    }
  });
});

describe('history reader', () => {
  it('shows a conversation header and pages through its chunks', async () => {
    const history = makeHistoryUseCases(deps());
    const { conversation: c } = await history.conversation(SID_A);
    expect(c).toMatchObject({
      id: SID_A,
      title: 'Walrus credential rotation',
      accounts: ['alice'],
      turns: 6,
      model: 'model-one',
      parent: null,
      subagents: [{ id: AGENT, type: 'Explore', description: 'Quokka survey' }],
    });
    expect(c.usage.calls).toBe(6);
    expect(c.context).toHaveLength(6);
    expect(c.chunks).toBeGreaterThanOrEqual(3);

    const seen: number[] = [];
    const tools: Record<string, number> = {};
    let from: number | null = 0;
    while (from !== null) {
      const page = await history.chunks(SID_A, { from, limit: 2 });
      expect(page.total).toBe(c.chunks);
      expect(page.chunks.length).toBeLessThanOrEqual(2);
      for (const chunk of page.chunks) {
        seen.push(chunk.seq);
        for (const [k, v] of Object.entries(chunk.tools)) tools[k] = (tools[k] ?? 0) + v;
      }
      from = page.next;
    }
    expect(seen).toEqual([...Array(c.chunks).keys()]);
    expect(tools).toEqual({ Bash: 6 });

    const first = await history.chunks(SID_A, { from: 0, limit: 40 });
    expect(first.next).toBeNull();
    expect(first.chunks[0]?.messages[0]).toMatchObject({ role: 'owner', cont: false });
    expect(first.chunks[0]?.messages[0]?.text).toMatch(/^Question 0 about the walrus/);
    expect(first.chunks.flatMap((ch) => ch.messages.map((m) => m.role))).toContain('claude');

    const sub = await history.conversation(AGENT);
    expect(sub.conversation).toMatchObject({ id: AGENT, parent: SID_A, agentType: 'Explore' });
    expect(sub.conversation.accounts).toEqual(['alice']);
    await expect(history.conversation('a999999999')).rejects.toBeInstanceOf(NotFoundError);
  });

  it('lists conversations, projects and accounts for the filters', async () => {
    const history = makeHistoryUseCases(deps());
    const page1 = await history.conversations({ limit: 2 });
    expect(page1.conversations.map((c) => c.id)).toEqual([SID_B, SID_A]);
    expect(page1.next).not.toBeNull();
    const page2 = await history.conversations({ limit: 2, before: page1.next ?? undefined });
    expect(page2.conversations.map((c) => c.id)).toEqual([SID_C]);
    expect(page2.next).toBeNull();
    const byBob = await history.conversations({ limit: 50, account: 'bob' });
    expect(byBob.conversations.map((c) => c.id)).toEqual([SID_B]);

    const { projects } = await history.projects();
    expect(projects.map((p) => [p.key, p.name, p.conversations])).toEqual([
      ['/work/beta', 'beta', 1],
      ['/work/alpha', 'alpha', 2],
    ]);
    expect(await history.accounts()).toEqual({ accounts: [{ name: 'alice' }, { name: 'bob' }] });
  });
});

describe('history usage', () => {
  const usage = (q: HistoryUsageParams = {}) =>
    makeHistoryUseCases(deps()).usage(HistoryUsageQuery.parse(q));

  it('sums the calls by day, account, project and conversation, with filters', async () => {
    const all = await usage();
    // Six calls of 10 input, 5 output and 100 cache-read tokens, by a model with no price.
    expect(all.totals).toMatchObject({ calls: 6, tokens: 690, cost: 0, unpricedTokens: 690 });
    expect(all.days.map((d) => [d.day, d.usage.tokens])).toEqual([['2026-11-01', 690]]);
    expect(all.models).toEqual([{ model: 'model-one', usage: all.totals }]);
    expect(all.accounts).toEqual([{ name: 'alice', usage: all.totals }]);
    expect(all.projects.map((p) => [p.project?.key, p.usage.tokens])).toEqual([
      ['/work/alpha', 690],
    ]);
    expect(all.conversations).toMatchObject([
      { id: SID_A, title: 'Walrus credential rotation', turns: 6, project: { name: 'alpha' } },
    ]);
    expect(all.pricesAsOf).toMatch(/^\d{4}-\d\d-\d\d$/);

    const tokens = async (q: HistoryUsageParams) => (await usage(q)).totals.tokens;
    expect(await tokens({ project: '/work/alpha', account: 'alice' })).toBe(690);
    expect(await tokens({ since: '2026-11-01', until: '2026-11-01' })).toBe(690);
    expect(await tokens({ project: '/work/beta' })).toBe(0);
    expect(await tokens({ account: 'bob' })).toBe(0);
    expect(await tokens({ since: '2026-11-02' })).toBe(0);
    expect(() => HistoryUsageQuery.parse({ since: '2026-11-02', until: '2026-11-01' })).toThrow();
  });
});

describe('EmbedHelper', () => {
  let dir: string;
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'modelboard-helper-'));
  });
  afterAll(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  /** A stand-in for `python embed.py serve` that answers each request line with `reply`. */
  const stub = (name: string, reply: string): string => {
    const path = join(dir, name);
    writeFileSync(
      path,
      `#!/usr/bin/env node
const rl = require('node:readline').createInterface({ input: process.stdin });
rl.on('line', (line) => { const { id, op } = JSON.parse(line); ${reply} });
`,
    );
    chmodSync(path, 0o755);
    return path;
  };

  const filters = { cwds: null, accountUuids: null, since: null, until: null, mainOnly: false };
  const request = {
    query: 'walrus',
    mode: 'hybrid' as const,
    limit: 5,
    perSession: 3,
    filters,
  };
  const result = { hits: [], note: null };
  const fakeHits = (): HitSource & { ranked: (readonly [number, number])[] } => {
    const h = {
      ranked: [] as (readonly [number, number])[],
      ftsCandidates: () => Promise.resolve([5, 7]),
      rankedHits: (_q: string, ranked: readonly (readonly [number, number])[]) => {
        h.ranked = [...ranked];
        return Promise.resolve(result);
      },
      chunkOfRef: (ref: string) =>
        ref === 'abc:0'
          ? Promise.resolve({ sessionId: 's', chunkId: 3 })
          : Promise.resolve({ sessionId: 's', chunkId: null }),
    };
    return h;
  };
  const helper = (command: string, timeoutMs = 5_000, hits: HitSource = fakeHits()) =>
    new EmbedHelper({
      script: 'embed.py',
      python: () => Promise.resolve(command),
      hits,
      timeoutMs,
      memAvailableGb: () => 64,
      log: () => undefined,
    });

  it('fuses the helper vector ranking with keyword candidates', async () => {
    const hits = fakeHits();
    const h = helper(
      stub('ok', `console.log(JSON.stringify({ id, hits: [[3, 0.9], [5, 0.8]] }));`),
      5_000,
      hits,
    );
    try {
      expect(await h.search(request)).toBe(result);
      expect(hits.ranked.map(([id]) => id)).toEqual([5, 3, 7]);
      await h.search({ ...request, mode: 'vec' });
      expect(hits.ranked).toEqual([
        [3, 0.9],
        [5, 0.8],
      ]);
    } finally {
      h.stop();
    }
  });

  it('asks the helper for chunks near a stored chunk, outside its own session', async () => {
    const hits = fakeHits();
    const h = helper(
      stub(
        'similar',
        `console.log(JSON.stringify(op === 'similar' ? { id, hits: [[9, 0.5]] } : { id, error: 'op' }));`,
      ),
      5_000,
      hits,
    );
    try {
      await h.similar('abc:0', filters, 5);
      expect(hits.ranked).toEqual([[9, 0.5]]);
      await expect(h.similar('abc', filters, 5)).rejects.toBeInstanceOf(SemanticUnavailableError);
    } finally {
      h.stop();
    }
  });

  it('fails as unavailable on an error reply, a missing command, or a slow answer', async () => {
    const erring = helper(
      stub('err', `console.log(JSON.stringify({ id, error: 'no embeddings yet' }));`),
    );
    const missing = helper(join(dir, 'no-such-command'));
    const slow = helper(stub('slow', ''), 200);
    try {
      await expect(erring.search(request)).rejects.toThrow(
        new SemanticUnavailableError('no embeddings yet'),
      );
      await expect(missing.search(request)).rejects.toBeInstanceOf(SemanticUnavailableError);
      await expect(slow.search(request)).rejects.toThrow('the search helper took too long');
      // While the timed-out request may still finish, others fail at once.
      await expect(slow.search(request)).rejects.toThrow('the search model is still loading');
    } finally {
      erring.stop();
      missing.stop();
      slow.stop();
    }
  });
});
