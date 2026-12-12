/* eslint-disable @typescript-eslint/no-non-null-assertion, @typescript-eslint/prefer-nullish-coalescing -- the port keeps Python's `or` (empty strings fall through) and indexes regex groups and arrays it has just checked */
// What of a Claude Code transcript gets indexed: redaction, cleaning, the facts outside the text of
// a record, and the grouping of turns into chunks. Cut positions, lengths and hashes must equal
// what existing index files hold (existing indexes and embeddings key on them), so lengths count code points
// and whitespace follows Python. Erasable TypeScript only.

import { createHash } from 'node:crypto';
import { MAX, MIN, MSG_CAP, PIECE, TARGET } from './index-schema.ts';
import {
  BOUNDARY as B,
  PY_SPACE,
  WORD,
  collapseSpace,
  cpLen,
  cpRfind,
  cpSlice,
  pyLstrip,
  pyRstrip,
  pyStrip,
  truthy,
} from './text-compat.ts';

// ---------------------------------------------------------------- redaction

const REDACT: RegExp[] = [
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----.*?(?:-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/gsu,
  new RegExp(`${B}sk-ant-[A-Za-z0-9_-]{8,}`, 'gu'),
  new RegExp(`${B}sk-(?:proj-)?[A-Za-z0-9_-]{20,}`, 'gu'),
  new RegExp(`${B}gh[pousr]_[A-Za-z0-9]{20,}`, 'gu'),
  new RegExp(`${B}github_pat_[A-Za-z0-9_]{20,}`, 'gu'),
  new RegExp(`${B}(?:AKIA|ASIA)[A-Z0-9]{16}${B}`, 'gu'),
  new RegExp(`${B}xox[abposr]-[A-Za-z0-9-]{10,}`, 'gu'),
  new RegExp(`${B}AIza[0-9A-Za-z_-]{35}`, 'gu'),
  new RegExp(`${B}eyJ[A-Za-z0-9_-]{8,}\\.eyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}`, 'gu'),
  new RegExp(`(?<=${B}Bearer )[A-Za-z0-9._~+/=-]{20,}`, 'gu'),
  new RegExp(`${B}ops_[A-Za-z0-9_-]{30,}`, 'gu'),
];
const NAMEPART = `[${WORD}.-]`;
const SP = `[${PY_SPACE}]`;
const ASSIGN = new RegExp(
  `(${B}${NAMEPART}*(?:token|secret|passw(?:or)?d|api[_-]?key|apikey|access[_-]?key)${NAMEPART}*` +
    `["']?${SP}*(?::|=|=>)${SP}*["']?)([A-Za-z0-9+/_.=~-]{16,})`,
  'giu',
);
const DIGIT = /\p{Nd}/u;
const LETTER = /[A-Za-z]/;

export const redact = (text: string): string => {
  let t = text;
  for (const rx of REDACT) t = t.replace(rx, '[REDACTED]');
  // A random-looking value has letters and digits; plain words and identifiers such as
  // `get_token_from_env` stay.
  return t.replace(ASSIGN, (m: string, head: string, v: string) =>
    DIGIT.test(v) && LETTER.test(v) ? `${head}[REDACTED]` : m,
  );
};

// ---------------------------------------------------------------- cleaning

// Wrappers Claude Code or hooks inject into user messages; dropped with their content.
const DROP_TAGS = [
  'system-reminder',
  'task-notification',
  'local-command-stdout',
  'local-command-stderr',
  'local-command-caveat',
  'user-prompt-submit-hook',
  'bash-stdout',
  'bash-stderr',
  'artifact-view-context',
  'cross-session-message',
  'agent-message',
  'ide_opened_file',
  'ide_selection',
  'ide_diagnostics',
  'command-message',
  'command-name',
  'command-args',
  'command-contents',
  'post-tool-use-hook',
  'session-start-hook',
];
const DROP_RE = new RegExp(`<(${DROP_TAGS.join('|')})${B}[^>]*>.*?</\\1>`, 'gsu');
const UNCLOSED_RE = new RegExp(`<(?:system-reminder|task-notification)${B}[\\s\\S]*$`, 'u');
const CMD_NAME = new RegExp(`<command-name>${SP}*(.*?)${SP}*</command-name>`, 'su');
const CMD_ARGS = new RegExp(`<command-args>${SP}*(.*?)${SP}*</command-args>`, 'su');
const BASH_IN = /<bash-input>(.*?)<\/bash-input>/gsu;
const SKIP_PREFIXES = [
  '[Request interrupted by user',
  'This session is being continued from a previous conversation',
  'Caveat: The messages below were generated',
  '[SYSTEM NOTIFICATION',
];

/** Owner-typed part of a user message, or '' when nothing typed remains. */
export const cleanOwnerText = (input: string): string => {
  let text = input;
  let cmd = '';
  const m = CMD_NAME.exec(text);
  if (m) {
    const a = CMD_ARGS.exec(text);
    const args = a ? pyStrip(a[1] ?? '') : '';
    // A bare command (/clear, /exit) says nothing; a command with arguments carries what the
    // owner typed.
    if (args) cmd = `${m[1] ?? ''} ${args}`;
  }
  text = text.replace(BASH_IN, (_m: string, g: string) => `! ${pyStrip(g)}`);
  text = text.replace(DROP_RE, '');
  text = text.replace(UNCLOSED_RE, '');
  text = pyStrip(cmd ? `${cmd}\n\n${text}` : text);
  return SKIP_PREFIXES.some((p) => text.startsWith(p)) ? '' : text;
};

export const cleanAssistantText = (input: string): string => {
  const text = pyStrip(input.replace(DROP_RE, ''));
  return text === 'No response requested.' || text === '(no content)' ? '' : text;
};

// ---------------------------------------------------------------- parsing

/** (project, session_id, agent_id) for a transcript path under the projects folder, or null. */
export const classify = (
  path: string,
  projects: string,
): [string, string, string | null] | null => {
  const rel = relative(path, projects).split('/');
  const [project, second, third] = rel;
  const last = rel[rel.length - 1]!;
  if (rel.length === 2 && last.endsWith('.jsonl')) return [project!, last.slice(0, -6), null];
  if (
    rel.length >= 4 &&
    third === 'subagents' &&
    last.startsWith('agent-') &&
    last.endsWith('.jsonl')
  ) {
    return [project!, second!, last.slice(6, -6)];
  }
  return null;
};

/** os.path.relpath for absolute paths without symlink resolution. */
const relative = (path: string, base: string): string => {
  const a = path.split('/').filter(Boolean);
  const b = base.split('/').filter(Boolean);
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...Array<string>(b.length - i).fill('..'), ...a.slice(i)].join('/') || '.';
};

export const WANT_TYPES = new Set([
  'user',
  'assistant',
  'ai-title',
  'custom-title',
  'session-owner',
  'pr-link',
  'derived-from',
  'system',
]);
/** Substrings that mark a wanted record whose line does not lead with "type". */
export const PROBES = [
  '"type":"user"',
  '"type":"assistant"',
  '"subtype":"compact_boundary"',
  '"type":"session-owner"',
  '"type":"pr-link"',
  '"type":"derived-from"',
].map((s) => Buffer.from(s));
const LEAD_TYPE = Buffer.from('{"type":"');
const COMPACT = Buffer.from('"compact_boundary"');

/** Record type read from the line head when it leads with "type"; null otherwise. */
export const quickType = (line: Buffer): string | null => {
  if (line.subarray(0, 9).equals(LEAD_TYPE)) {
    const end = line.indexOf(0x22, 9);
    if (end > 0 && end < 80) return line.toString('latin1', 9, end);
  }
  return null;
};

/** Whether a line can hold a record the indexer wants (index_file's pre-filter). */
export const wanted = (line: Buffer): boolean => {
  const qt = quickType(line);
  if (qt !== null) return WANT_TYPES.has(qt) && !(qt === 'system' && !line.includes(COMPACT));
  return PROBES.some((p) => line.includes(p));
};

export type Rec = Record<string, unknown>;

export interface Pr {
  n: number | null;
  url: string;
  repo: string | null;
}
export interface Derived {
  id: string;
  via: string | null;
}
export interface Compaction {
  ts: string | null;
  pre_tokens: number | null;
}

/** Facts of one transcript file carried across incremental reads (the files table's columns). */
export interface FileMeta {
  cwd?: string;
  custom_title?: string;
  ai_title?: string;
  first_prompt?: string;
  first_ts?: string;
  last_ts?: string;
  account_uuid?: string;
  git_branch?: string;
  model?: string;
  turns: number;
  prs: Pr[];
  derived_from: Derived[];
  compactions: Compaction[];
}

export interface Call {
  ts: string;
  model: string | null;
  account_uuid: string | null;
  input: number;
  output: number;
  cache_read: number;
  cache_write_5m: number;
  cache_write_1h: number;
  web_search: number;
  tools: Map<string, number>;
}

const isObj = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const toInt = (v: unknown, dflt: number | null = 0): number | null =>
  typeof v === 'number' && Number.isInteger(v) ? v : dflt;
const toStr = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null);

/**
 * Facts outside the text of one decoded record: account, branch, PRs, chains, compactions into
 * meta, and the API usage of an assistant record into calls ({request_id: call}). The
 * session-owner, pr-link, derived-from and compact_boundary records are internal Claude Code
 * formats, so every field is optional.
 */
export const noteRecord = (r: Rec, meta: FileMeta, calls: Map<string, Call>): void => {
  const t = r['type'];
  if (t === 'session-owner') {
    const acct = toStr(r['accountUuid']);
    if (acct) meta.account_uuid = acct;
  } else if (t === 'pr-link') {
    const url = toStr(r['prUrl']);
    if (url && meta.prs.every((p) => p.url !== url)) {
      meta.prs.push({ n: toInt(r['prNumber'], null), url, repo: toStr(r['prRepository']) });
    }
  } else if (t === 'derived-from') {
    const sessions = r['sessions'];
    for (const x of Array.isArray(sessions) ? (sessions as unknown[]) : []) {
      const sid = isObj(x) ? toStr(x['id']) : null;
      if (sid && meta.derived_from.every((d) => d.id !== sid)) {
        meta.derived_from.push({ id: sid, via: toStr((x as Rec)['via']) });
      }
    }
  } else if (t === 'system') {
    if (r['subtype'] === 'compact_boundary') {
      const cm = r['compactMetadata'];
      meta.compactions.push({
        ts: toStr(r['timestamp']),
        pre_tokens: isObj(cm) ? toInt(cm['preTokens'], null) : null,
      });
    }
  } else if (t === 'user' || t === 'assistant') {
    const branch = toStr(r['gitBranch']);
    if (branch) meta.git_branch = branch;
    if (t === 'assistant') noteCall(r, meta, calls);
  }
};

const noteCall = (r: Rec, meta: FileMeta, calls: Map<string, Call>): void => {
  // One API request is written as several assistant records (one per content block) that repeat
  // its requestId and usage: the last record's values win, tool counts add up. Sidechain records
  // count too: older Claude Code versions wrote subagent calls into the main transcript.
  const msg = r['message'];
  if (!isObj(msg) || msg['model'] === '<synthetic>') return;
  const usage = msg['usage'];
  const rid = toStr(r['requestId']) ?? toStr(msg['id']);
  const ts = toStr(r['timestamp']);
  if (!isObj(usage) || !rid || !ts) return;
  const cc = usage['cache_creation'];
  let w5: number;
  let w1h: number;
  if (isObj(cc)) {
    w5 = toInt(cc['ephemeral_5m_input_tokens'])!;
    w1h = toInt(cc['ephemeral_1h_input_tokens'])!;
  } else {
    w5 = toInt(usage['cache_creation_input_tokens'])!;
    w1h = 0;
  }
  const stu = usage['server_tool_use'];
  const model = toStr(msg['model']);
  const call: Call = calls.get(rid) ?? ({ tools: new Map<string, number>() } as Call);
  Object.assign(call, {
    ts,
    model,
    account_uuid: meta.account_uuid ?? null,
    input: toInt(usage['input_tokens']),
    output: toInt(usage['output_tokens']),
    cache_read: toInt(usage['cache_read_input_tokens']),
    cache_write_5m: w5,
    cache_write_1h: w1h,
    web_search: isObj(stu) ? toInt(stu['web_search_requests']) : 0,
  });
  const content = msg['content'];
  for (const b of Array.isArray(content) ? (content as unknown[]) : []) {
    if (isObj(b) && b['type'] === 'tool_use' && toStr(b['name'])) {
      const name = b['name'] as string;
      call.tools.set(name, (call.tools.get(name) ?? 0) + 1);
    }
  }
  calls.set(rid, call);
  if (model) meta.model = model;
};

/** One text piece of a message: [role, text, uuid, ts]. */
export type Piece = [role: Role, text: string, uuid: unknown, ts: unknown];
export type Role = 'owner' | 'claude' | 'brief' | 'agent';

/** Pieces from one decoded record; updates meta in place. */
export const parseRecord = (r: Rec, subagent: boolean, meta: FileMeta): Piece[] => {
  const t = r['type'];
  if (t === 'ai-title') {
    if (truthy(r['aiTitle'])) meta.ai_title = r['aiTitle'] as string;
    return [];
  }
  if (t === 'custom-title') {
    if (truthy(r['customTitle'])) meta.custom_title = r['customTitle'] as string;
    return [];
  }
  if (t !== 'user' && t !== 'assistant') return [];
  if (
    truthy(r['isMeta']) ||
    truthy(r['isCompactSummary']) ||
    truthy(r['isVisibleInTranscriptOnly'])
  ) {
    return [];
  }
  if (!subagent && truthy(r['isSidechain'])) return [];
  if (truthy(r['cwd']) && !truthy(meta.cwd)) meta.cwd = r['cwd'] as string;
  const message = truthy(r['message']) ? r['message'] : {};
  const msg: Rec = isObj(message) ? message : {};
  const content = msg['content'];
  let texts: string[];
  if (typeof content === 'string') texts = [content];
  else if (Array.isArray(content)) {
    texts = (content as unknown[])
      .filter((b): b is Rec => isObj(b) && b['type'] === 'text')
      .map((b) => (b['text'] === undefined ? '' : typeof b['text'] === 'string' ? b['text'] : ''));
  } else return [];
  let role: Role;
  if (t === 'user') {
    const origin = r['origin'];
    if (isObj(origin) && (origin['kind'] === 'task-notification' || origin['kind'] === 'peer'))
      return [];
    texts = texts.map(cleanOwnerText);
    role = subagent ? 'brief' : 'owner';
  } else {
    if (msg['model'] === '<synthetic>') return [];
    texts = texts.map(cleanAssistantText);
    role = subagent ? 'agent' : 'claude';
  }
  let text = texts.filter((x) => x).join('\n\n');
  if (!text) return [];
  if (cpLen(text) > MSG_CAP)
    text = `${cpSlice(text, 0, MSG_CAP)}\n[... message truncated in the index]`;
  text = redact(text);
  const ts = r['timestamp'];
  if (truthy(ts)) {
    if (meta.first_ts === undefined) meta.first_ts = ts as string;
    meta.last_ts = ts as string;
  }
  // Title fallback: the first owner message, preferring typed text over a slash command such as
  // `/pickup <handoff path>`.
  const fp = meta.first_prompt;
  if (role === 'owner' && (!fp || (fp.startsWith('/') && !text.startsWith('/')))) {
    meta.first_prompt = cpSlice(collapseSpace(text), 0, 100);
  }
  if (role === 'owner') meta.turns += 1;
  return [[role, text, r['uuid'] ?? null, ts ?? null]];
};

// ---------------------------------------------------------------- chunking

const LABELS: Record<Role, string> = {
  owner: 'Owner',
  claude: 'Claude',
  brief: 'Brief',
  agent: 'Agent',
};

export const splitLong = (input: string, size = PIECE): string[] => {
  const parts: string[] = [];
  let text = input;
  while (cpLen(text) > MAX) {
    const win = cpSlice(text, 0, size);
    let cut = -1;
    for (const sep of ['\n\n', '\n', '. ', ' ']) {
      const i = cpRfind(win, sep);
      if (i > Math.floor(size / 2)) {
        cut = i + sep.length;
        break;
      }
    }
    if (cut < 0) cut = size;
    parts.push(pyRstrip(cpSlice(text, 0, cut)));
    text = pyLstrip(cpSlice(text, cut));
  }
  parts.push(text);
  return parts.filter((p) => p);
};

/** A piece of a chunk: [role, text, uuid, ts, cont]; cont marks a continuation of a turn begun in an earlier chunk. */
export type ChunkPiece = [role: Role, text: string, uuid: unknown, ts: unknown, cont: boolean];

/**
 * Groups pieces into chunks. Cuts depend only on the pieces seen so far, so reading a file in
 * several runs gives the same chunks as one run.
 */
export class Chunker {
  cur: ChunkPiece[];
  done: ChunkPiece[][] = [];
  readonly #lens: number[];

  constructor(pending: ChunkPiece[] = []) {
    this.cur = pending;
    this.#lens = pending.map((p) => cpLen(p[1]));
  }

  #len(): number {
    return this.#lens.reduce((a, b) => a + b, 0);
  }

  add(role: Role, text: string, uuid: unknown, ts: unknown): void {
    const len = cpLen(text);
    const parts = len > MAX ? splitLong(text) : [text];
    parts.forEach((part, i) => {
      let cont = i > 0;
      const partLen = len > MAX ? cpLen(part) : len;
      if (this.cur.length) {
        const n = this.#len();
        const last = this.cur[this.cur.length - 1]![0];
        if ((n >= TARGET && role !== last) || (n + partLen > MAX && n >= MIN)) {
          this.flush();
          cont = cont || role === last;
        }
      }
      this.cur.push([role, part, uuid, ts, cont]);
      this.#lens.push(partLen);
    });
  }

  flush(): void {
    if (this.cur.length) {
      this.done.push(this.cur);
      this.cur = [];
      this.#lens.length = 0;
    }
  }
}

export const render = (pieces: readonly ChunkPiece[]): string => {
  const out: string[] = [];
  let prev: Role | null = null;
  pieces.forEach(([role, text, , , cont], i) => {
    if (role !== prev) out.push(`${LABELS[role]}${i === 0 && cont ? ' (continued)' : ''}: ${text}`);
    else out.push(text);
    prev = role;
  });
  return out.join('\n\n');
};

/** (uuid, ts, text, hash) of a chunk; hash is sha256 of the text. */
export const chunkRow = (pieces: readonly ChunkPiece[]): [unknown, unknown, string, string] => {
  const text = render(pieces);
  const first = pieces[0]!;
  return [first[2], first[3], text, createHash('sha256').update(text, 'utf8').digest('hex')];
};
