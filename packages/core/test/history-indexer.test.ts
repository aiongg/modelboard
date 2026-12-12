/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-misused-spread -- rows from SQLite are untyped and the test counts code points on purpose */
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  writeFileSync,
  appendFileSync,
  renameSync,
  unlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import Database from 'better-sqlite3';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { main } from '../src/infrastructure/history/history-cli.ts';
import {
  acquireUpdateLock,
  cmdUpdate,
  connectWritable,
} from '../src/infrastructure/history/index-writer.ts';
import { historyPaths, MAX } from '../src/infrastructure/history/index-schema.ts';
import { IndexQueries } from '../src/infrastructure/history/index-queries.ts';
import { pyJsonDumps } from '../src/infrastructure/history/text-compat.ts';
import {
  cleanOwnerText,
  redact,
  splitLong,
} from '../src/infrastructure/history/transcript-parse.ts';

// The indexer on invented transcripts: what gets indexed, incremental reads, change detection,
// usage facts, the exclude list, migration and the update lock. Existing index files stay valid, so
// the text rules below equal what those files hold.

let tmp: string;
let env: NodeJS.ProcessEnv;
let projects: string;
const paths = () => historyPaths(env);

const compact = (o: unknown): string => JSON.stringify(o); // the compact form Claude Code writes
const SID = '11111111-2222-3333-4444-555555555555';
let n = 0;
const rec = (kind: string, content: unknown, extra: Record<string, unknown> = {}): string => {
  n += 1;
  return compact({
    parentUuid: null,
    isSidechain: false,
    type: kind,
    uuid: `u${n}`,
    timestamp: `2026-11-01T10:${String(n).padStart(2, '0')}:00Z`,
    cwd: '/work/demo',
    sessionId: SID,
    message: { role: kind, content },
    ...extra,
  });
};
const write = (path: string, lines: string[]): void => {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, lines.map((x) => `${x}\n`).join(''));
};
const update = (reindex = false): void => {
  expect(
    cmdUpdate(paths(), { reindex, verbose: false }, { out: () => undefined, err: () => undefined }),
  ).toBe(0);
};
const db = (): Database.Database => new Database(paths().dbPath);
const chunks = () =>
  db()
    .prepare(
      'SELECT f.agent_id, c.seq, c.text, c.hash FROM chunks c JOIN files f ON f.id=c.file_id ORDER BY f.path, c.seq',
    )
    .all();
const all = (sql: string, ...args: unknown[]) =>
  db()
    .prepare(sql)
    .all(...args) as Record<string, unknown>[];

beforeAll(() => {
  process.env['TZ'] = 'UTC';
  tmp = mkdtempSync(join(tmpdir(), 'modelboard-indexer-'));
  projects = join(tmp, 'claude', 'projects');
  env = {
    HOME: tmp,
    CLAUDE_CONFIG_DIR: join(tmp, 'claude'),
    XDG_DATA_HOME: join(tmp, 'data'),
    XDG_CONFIG_HOME: join(tmp, 'config'),
    MODELBOARD_HISTORY_ROOTS: '/work',
  };
});
afterAll(() => {
  rmSync(tmp, { recursive: true, force: true });
});

describe('text rules', () => {
  it('redacts secrets of common shapes, with Python word boundaries', () => {
    expect(
      redact('key sk-ant-abcdefgh12345 and éAKIAABCDEFGHIJKLMNOP x AKIAABCDEFGHIJKLMNOPQ'),
    ).toBe('key [REDACTED] and éAKIAABCDEFGHIJKLMNOP x AKIAABCDEFGHIJKLMNOPQ');
    expect(
      redact(
        'api_key = abcd1234efgh5678ijkl and token: plainwordplainwordplain and password="Passw0rdPassw0rdPassw0rd"',
      ),
    ).toBe('api_key = [REDACTED] and token: plainwordplainwordplain and password="[REDACTED]"');
    expect(
      redact('Authorization: Bearer abcdefghij0123456789xyz and ñBearer abcdefghij0123456789xyz'),
    ).toBe('Authorization: Bearer [REDACTED] and ñBearer abcdefghij0123456789xyz');
    expect(
      redact(
        '-----BEGIN RSA PRIVATE KEY-----\nabc\n-----END RSA PRIVATE KEY----- tail -----BEGIN PRIVATE KEY-----\nunterminated',
      ),
    ).toBe('[REDACTED] tail [REDACTED]');
    expect(
      redact('ghp_abcdefghijklmnopqrstuv xoxb-1234567890-abc é_sk-proj-abcdefghijklmnopqrstu'),
    ).toBe('[REDACTED] [REDACTED] é_sk-proj-abcdefghijklmnopqrstu');
  });

  it('cleans owner text and measures chunk pieces in code points', () => {
    expect(
      cleanOwnerText(
        '<command-name>/pickup</command-name><command-args> x y </command-args> hello <system-reminder>zz</system-reminder> <bash-input> ls </bash-input>',
      ),
    ).toBe('/pickup x y\n\n hello  ! ls');
    // Python strips U+001C and does not strip U+FEFF.
    expect(cleanOwnerText('\x1chi\x1c﻿')).toBe('hi\x1c﻿');
    const text = `${'😀 word '.repeat(120)}\n\n${'é 😀 sentence. '.repeat(200)}`;
    expect(splitLong(text).map((p) => [...p].length)).toEqual([839, 1399, 1400]);
  });

  it('writes JSON as Python does', () => {
    expect(pyJsonDumps([['claude', 'é😀', null, 'x', true]])).toBe(
      '[["claude", "\\u00e9\\ud83d\\ude00", null, "x", true]]',
    );
    expect(
      pyJsonDumps(
        new Map([
          ['b', 1],
          ['a', 2],
        ]),
        true,
      ),
    ).toBe('{"a": 2, "b": 1}');
  });
});

describe('indexing', () => {
  const main1 = () => join(projects, '-work-demo', `${SID}.jsonl`);
  const subPath = () => join(projects, '-work-demo', SID, 'subagents', 'agent-abc123def.jsonl');
  const longReply = Array.from(
    { length: 200 },
    (_, i) => `Sentence ${i} about the zebrafish pipeline.`,
  ).join(' ');
  let lines: string[];

  it('indexes typed and assistant text only, reads incrementally, and survives a rewrite', () => {
    lines = [
      compact({ type: 'api-request', sessionId: SID, params: { x: 'y'.repeat(5000) } }),
      rec(
        'user',
        'How do we rotate the walrus credentials?\n<system-reminder>secret plumbing</system-reminder>',
        {
          origin: { kind: 'human' },
        },
      ),
      rec('assistant', [
        { type: 'thinking', thinking: 'private musing about narwhals' },
        { type: 'text', text: 'Use the broker wrapper. token=abcDEF1234567890ghijKLMN' },
        { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls octopus' } },
      ]),
      rec('user', [{ type: 'tool_result', tool_use_id: 't1', content: 'octopus-output' }]),
      rec('user', 'Base directory for this skill: platypus', { isMeta: true }),
      rec('assistant', [{ type: 'text', text: longReply }]),
      rec('user', '<task-notification><summary>badger done</summary></task-notification>', {
        origin: { kind: 'task-notification' },
      }),
      compact({ type: 'ai-title', aiTitle: 'Walrus credential rotation', sessionId: SID }),
    ];
    write(main1(), lines.slice(0, 3));
    write(subPath(), [
      rec('user', 'Brief: survey the quokka module', { isSidechain: true }),
      rec('assistant', [{ type: 'text', text: 'Quokka survey done.' }], { isSidechain: true }),
    ]);
    writeFileSync(
      `${subPath().slice(0, -6)}.meta.json`,
      JSON.stringify({ agentType: 'Explore', description: 'Quokka survey' }),
    );
    write(join(projects, '-work-hidden', `${SID}.jsonl`), [rec('user', 'hidden mongoose topic')]);
    mkdirSync(dirname(paths().excludeFile), { recursive: true });
    writeFileSync(paths().excludeFile, '# comment\n*hidden*\n');
    update();
    // The rest arrives later, with a partial last line.
    appendFileSync(
      main1(),
      lines
        .slice(3)
        .map((x) => `${x}\n`)
        .join('') + lines[1]!.slice(0, 20),
    );
    update();
    const first = chunks();
    const text = first.map((c) => (c as { text: string }).text).join('\n');
    expect(text).toContain('Owner: How do we rotate');
    for (const gone of [
      'secret plumbing',
      'narwhals',
      'octopus',
      'platypus',
      'badger',
      'abcDEF1234567890ghijKLMN',
      'mongoose',
    ]) {
      expect(text).not.toContain(gone);
    }
    expect(text).toContain('token=[REDACTED]');
    expect(text).toContain('Brief: Brief: survey the quokka');
    const mainChunks = first.filter((c) => (c as { agent_id: unknown }).agent_id === null) as {
      text: string;
    }[];
    expect(mainChunks.length).toBeGreaterThanOrEqual(3);
    for (const c of mainChunks) expect([...c.text].length).toBeLessThanOrEqual(MAX + 200);

    update(true);
    expect(chunks()).toEqual(first);
    // A slimmed rewrite (new inode, smaller, api-request line gone) keeps chunk text and hashes.
    write(`${main1()}.new`, lines.slice(1));
    renameSync(`${main1()}.new`, main1());
    update();
    expect(chunks()).toEqual(first);

    const p = paths();
    expect(statSync(p.dataDir).mode & 0o777).toBe(0o700);
    expect(statSync(p.dbPath).mode & 0o777).toBe(0o600);
    const q = new IndexQueries(p.dbPath);
    const f = { cwds: null, accountUuids: null, since: null, until: null, mainOnly: false };
    const hits = q.keywordSearch('walrus rotate', f, { limit: 10, perSession: 3 }).hits;
    expect(hits[0]?.ref).toBe(`${SID}:0`);
    expect(
      q.keywordSearch('quokka', { ...f, mainOnly: true }, { limit: 10, perSession: 3 }).hits,
    ).toEqual([]);
    expect(q.keywordSearch('quokka', f, { limit: 10, perSession: 3 }).hits[0]?.ref).toMatch(
      /^abc123def:/,
    );
    q.close();
  });

  it('prints search hits with the project relative to the configured root', () => {
    let out = '';
    const status = main(['search', '--mode', 'fts', '--json', 'walrus', 'rotate'], {
      env,
      out: (s) => {
        out += s;
      },
      err: () => undefined,
    });
    expect(status).toBe(0);
    const res = JSON.parse(out) as { hits: { ref: string; title: string; project: string }[] };
    expect(res.hits[0]).toMatchObject({
      ref: `${SID}:0`,
      title: 'Walrus credential rotation',
      project: 'demo',
    });
  });
});

describe('usage and facts', () => {
  const SID2 = '66666666-7777-8888-9999-000000000000';
  const call = (
    rid: string,
    model: string,
    out: number,
    blocks: unknown[],
    ts: string,
    extra: Record<string, unknown> = {},
    ws = 0,
  ): string => {
    const r: Record<string, unknown> = {
      parentUuid: null,
      isSidechain: false,
      type: 'assistant',
      uuid: `c-${rid}-${out}`,
      timestamp: ts,
      cwd: '/work/usage',
      sessionId: SID2,
      requestId: rid,
      gitBranch: 'feat-y',
      message: {
        model,
        id: `msg_${rid}`,
        role: 'assistant',
        content: blocks,
        usage: {
          input_tokens: 3,
          output_tokens: out,
          cache_read_input_tokens: 100,
          cache_creation_input_tokens: 50,
          cache_creation: { ephemeral_5m_input_tokens: 0, ephemeral_1h_input_tokens: 50 },
          server_tool_use: { web_search_requests: ws },
        },
      },
      ...extra,
    };
    if (rid.startsWith('no-request-id')) delete r['requestId'];
    return compact(r);
  };
  const tool = (name: string) => [{ type: 'tool_use', id: 't', name, input: {} }];
  const owner = (acct: string) =>
    compact({ type: 'session-owner', accountUuid: acct, sessionId: SID2 });
  const pr = {
    type: 'pr-link',
    sessionId: SID2,
    prNumber: 7,
    prUrl: 'https://example.com/o/r/pull/7',
    prRepository: 'o/r',
  };
  const ulines = [
    owner('acct-a'),
    rec('user', 'Plan the heron migration', {
      cwd: '/work/usage',
      sessionId: SID2,
      gitBranch: 'feat-x',
    }),
    call(
      'r1',
      'model-one',
      5,
      [{ type: 'text', text: 'Heron plan follows.' }],
      '2026-11-02T09:00:00Z',
    ),
    call('r1', 'model-one', 7, tool('Bash'), '2026-11-02T09:00:01Z'),
    call('r1', 'model-one', 8, tool('Bash'), '2026-11-02T09:00:02Z'),
    // The second read starts here, in the middle of request r1.
    call('r1', 'model-one', 9, tool('Read'), '2026-11-02T09:00:03Z'),
    owner('acct-b'),
    compact(pr),
    compact(pr),
    compact({ ...pr, prNumber: 8, prUrl: 'https://example.com/o/r/pull/8' }),
    compact({
      type: 'derived-from',
      v: 1,
      sessionId: SID2,
      sessions: [{ type: 'claude_code_session', id: 'old-session', via: 'clear' }],
    }),
    compact({
      parentUuid: null,
      type: 'system',
      subtype: 'compact_boundary',
      timestamp: '2026-11-02T10:00:00Z',
      compactMetadata: { trigger: 'auto', preTokens: 150000 },
    }),
    compact({ parentUuid: null, type: 'system', subtype: 'turn_duration', durationMs: 5 }),
    call(
      'r2',
      'model-two',
      4,
      [{ type: 'text', text: 'sidechain egret notes' }],
      '2026-11-02T10:01:00Z',
      { isSidechain: true },
    ),
    call('r3', '<synthetic>', 0, [{ type: 'text', text: 'API error' }], '2026-11-02T10:02:00Z'),
    call('no-request-id', 'model-three', 6, tool('WebSearch'), '2026-11-03T08:00:00Z', {}, 2),
    rec('user', 'Second heron question', { cwd: '/work/usage', sessionId: SID2 }),
  ];
  const umain = () => join(projects, '-work-usage', `${SID2}.jsonl`);
  const usub = () => join(projects, '-work-usage', SID2, 'subagents', 'agent-sub999.jsonl');
  let before: unknown[];
  const usage = () =>
    all(
      'SELECT f.path, c.request_id, c.ts, c.model, c.account_uuid, c.input, c.output, c.cache_read, c.cache_write_5m, c.cache_write_1h, c.web_search, c.tools FROM calls c JOIN files f ON f.id=c.file_id ORDER BY 1, 2',
    );

  it('records one call per request, merged across reads, with file facts', () => {
    write(umain(), ulines.slice(0, 5));
    write(usub(), [
      call('s1', 'model-two', 2, tool('Grep'), '2026-11-02T09:30:00Z', { isSidechain: true }),
    ]);
    update();
    appendFileSync(
      umain(),
      ulines
        .slice(5)
        .map((x) => `${x}\n`)
        .join(''),
    );
    update();
    const fm = all('SELECT * FROM files WHERE path=?', umain())[0]!;
    expect([fm['account_uuid'], fm['git_branch'], fm['turns'], fm['model']]).toEqual([
      'acct-b',
      'feat-y',
      2,
      'model-three',
    ]);
    expect(JSON.parse(fm['prs'] as string)).toEqual([
      { n: 7, url: 'https://example.com/o/r/pull/7', repo: 'o/r' },
      { n: 8, url: 'https://example.com/o/r/pull/8', repo: 'o/r' },
    ]);
    expect(JSON.parse(fm['derived_from'] as string)).toEqual([{ id: 'old-session', via: 'clear' }]);
    expect(JSON.parse(fm['compactions'] as string)).toEqual([
      { ts: '2026-11-02T10:00:00Z', pre_tokens: 150000 },
    ]);
    const calls = Object.fromEntries(
      all('SELECT * FROM calls WHERE file_id=?', fm['id']).map((r) => [r['request_id'], r]),
    );
    expect(Object.keys(calls).sort()).toEqual(['msg_no-request-id', 'r1', 'r2']);
    const r1 = calls.r1 as Record<string, unknown>;
    expect([
      r1['output'],
      r1['input'],
      r1['cache_read'],
      r1['cache_write_5m'],
      r1['cache_write_1h'],
    ]).toEqual([9, 3, 100, 0, 50]);
    expect([r1['account_uuid'], r1['ts']]).toEqual(['acct-a', '2026-11-02T09:00:03Z']);
    expect(r1['tools']).toBe('{"Bash": 2, "Read": 1}');
    expect((calls.r2 as Record<string, unknown>)['account_uuid']).toBe('acct-b');
    expect((calls['msg_no-request-id'] as Record<string, unknown>)['web_search']).toBe(2);
    expect(
      chunks()
        .map((c) => (c as { text: string }).text)
        .join('\n'),
    ).not.toContain('egret');
    expect(
      all(
        'SELECT day, model, account_uuid, calls, output FROM usage_daily WHERE file_id=? ORDER BY day, model',
        fm['id'],
      ).map((r) => Object.values(r)),
    ).toEqual([
      ['2026-11-02', 'model-one', 'acct-a', 1, 9],
      ['2026-11-02', 'model-two', 'acct-b', 1, 4],
      ['2026-11-03', 'model-three', 'acct-b', 1, 6],
    ]);
    const fs = all('SELECT * FROM files WHERE path=?', usub())[0]!;
    expect([fs['agent_id'], fs['account_uuid'], fs['turns']]).toEqual(['sub999', null, 0]);
    expect(
      all('SELECT request_id, account_uuid, tools FROM calls WHERE file_id=?', fs['id']),
    ).toEqual([{ request_id: 's1', account_uuid: null, tools: '{"Grep": 1}' }]);
  });

  it('filters by account and working directory', () => {
    const q = new IndexQueries(paths().dbPath);
    const f = { cwds: null, accountUuids: null, since: null, until: null, mainOnly: false };
    const sessions = (over: object) =>
      new Set(
        q
          .keywordSearch('heron', { ...f, ...over }, { limit: 50, perSession: 3 })
          .hits.map((h) => h.sessionId),
      );
    expect(sessions({ accountUuids: ['acct-a'] })).toEqual(new Set([SID2]));
    expect(sessions({ accountUuids: ['acct-b'] })).toEqual(new Set([SID2]));
    expect(sessions({})).toEqual(new Set([SID2]));
    expect(sessions({ accountUuids: ['acct-z'] }).size).toBe(0);
    expect(sessions({ accountUuids: [] }).size).toBe(0);
    expect(sessions({ cwds: ['/work/usage'] })).toEqual(new Set([SID2]));
    expect(sessions({ cwds: ['/work/demo'] }).size).toBe(0);
    expect(sessions({ cwds: [] }).size).toBe(0);
    q.close();
    let out = '';
    main(['stats'], {
      env,
      out: (s) => {
        out += s;
      },
      err: () => undefined,
    });
    expect(out).toContain('4 API requests, 2 accounts');
  });

  it('gives the same calls from a full re-read', () => {
    before = usage();
    update(true);
    expect(usage()).toEqual(before);
  });

  it('sums Haiku 5.5 calls over 100,000 tokens under their own model id', () => {
    const d = db();
    const fid = (d.prepare('SELECT id FROM files WHERE path=?').get(umain()) as { id: number }).id;
    const ins = d.prepare(
      "INSERT INTO calls(file_id, request_id, ts, model, input, cache_read) VALUES (?,?,'2026-11-04T09:00:00Z','claude-haiku-5-5',?,?)",
    );
    ins.run(fid, 'h1', 60000, 30000);
    ins.run(fid, 'h2', 70000, 40000);
    ins.run(fid, 'h3', 10, 5);
    // A new read of the file rebuilds its daily rows with the split.
    appendFileSync(
      umain(),
      `${rec('user', 'Third heron question', { cwd: '/work/usage', sessionId: SID2 })}\n`,
    );
    update();
    const tiers = () =>
      all(
        "SELECT model, calls, input FROM usage_daily WHERE file_id=? AND day='2026-11-04' ORDER BY model",
        fid,
      ).map((r) => Object.values(r));
    // calls rows are rebuilt only for files whose calls changed: the next full re-read drops them.
    expect(tiers()).toEqual([]);
    d.prepare(
      "INSERT INTO usage_daily VALUES ('2026-11-04', ?, 'claude-haiku-5-5', '', 3, 130010, 0, 75005, 0, 0, '', '')",
    ).run(fid);
    d.prepare("DELETE FROM meta WHERE key='usage_tiers'").run();
    update();
    expect(tiers()).toEqual([
      ['claude-haiku-5-5', 2, 60010],
      ['claude-haiku-5-5 (>100k)', 1, 70000],
    ]);
    d.close();
  });
});

describe('maintenance', () => {
  it('migrates a schema 1 index after a parser bump, keeping chunks and vectors', () => {
    const d = db();
    const snap = chunks();
    const hash = (snap[0] as { hash: string }).hash;
    d.prepare('INSERT OR REPLACE INTO embeddings VALUES (?,?,?,?)').run(
      hash,
      'google/embeddinggemma-2',
      256,
      Buffer.alloc(1024, 1),
    );
    for (const c of [
      'account_uuid',
      'git_branch',
      'prs',
      'derived_from',
      'compactions',
      'turns',
      'model',
    ]) {
      d.exec(`ALTER TABLE files DROP COLUMN ${c}`);
    }
    d.exec('DROP TABLE calls; DROP TABLE usage_daily');
    d.prepare("UPDATE meta SET value='2' WHERE key='parser_version'").run();
    d.close();
    update();
    expect(chunks()).toEqual(snap);
    expect(all('SELECT count(*) AS n FROM embeddings WHERE hash=?', hash)[0]?.['n']).toBe(1);
    expect(all('SELECT count(*) AS n FROM calls')[0]?.['n']).toBeGreaterThan(0);
  });

  it('keeps the interrupted-re-read flag until a pass completes, and chunks of files gone from disk', () => {
    const d = db();
    d.prepare("INSERT OR REPLACE INTO meta VALUES ('reindex_in_progress', 'x')").run();
    d.close();
    const snap = chunks();
    update();
    expect(all("SELECT * FROM meta WHERE key='reindex_in_progress'")).toEqual([]);
    expect(chunks()).toEqual(snap);

    const gone = join(projects, '-work-usage', '77777777-0000-0000-0000-000000000000.jsonl');
    write(gone, [rec('user', 'Ibis archive question', { cwd: '/work/usage' })]);
    update();
    unlinkSync(gone);
    update();
    const row = all('SELECT id FROM files WHERE path=? AND missing=1', gone);
    expect(row.length).toBe(1);
    const e = db();
    e.prepare("UPDATE meta SET value='2' WHERE key='parser_version'").run();
    e.close();
    update();
    expect(all('SELECT count(*) AS n FROM chunks WHERE file_id=?', row[0]?.['id'])[0]?.['n']).toBe(
      1,
    );
  });

  it('lets one update run at a time', () => {
    const release = acquireUpdateLock(paths().dataDir);
    expect(release).not.toBeNull();
    expect(acquireUpdateLock(paths().dataDir)).toBeNull();
    // An update that finds the lock held exits quietly and writes nothing.
    expect(
      cmdUpdate(
        paths(),
        { reindex: true, verbose: true },
        { out: () => undefined, err: () => undefined },
      ),
    ).toBe(0);
    expect(all("SELECT * FROM meta WHERE key='reindex_in_progress'")).toEqual([]);
    release?.();
    const again = acquireUpdateLock(paths().dataDir);
    expect(again).not.toBeNull();
    again?.();
    connectWritable(paths()).close();
  });
});
