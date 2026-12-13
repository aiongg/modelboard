// Synthetic Claude Code session file lines, shaped like the real ones (field names and
// nesting) with made-up content. Never copy lines from real session files: the repo is public.

let counter = 0;
const nextUuid = (): string => {
  counter++;
  const hex = counter.toString(16).padStart(12, '0');
  return `00000000-0000-4000-8000-${hex}`;
};

const SESSION_ID = '11111111-2222-4333-8444-555555555555';

/** The bookkeeping fields every conversation line carries; they make lines realistically long. */
const envelope = (type: string, uuid: string, extra: Record<string, unknown>) => ({
  parentUuid: null,
  isSidechain: false,
  userType: 'external',
  cwd: '/work/project',
  sessionId: SESSION_ID,
  version: '2.0.0',
  gitBranch: 'main',
  type,
  uuid,
  timestamp: '2026-01-02T03:04:05.000Z',
  ...extra,
});

export type Line = Record<string, unknown>;

export const userLine = (content: unknown, extra: Line = {}, uuid = nextUuid()): Line =>
  envelope('user', uuid, { message: { role: 'user', content }, ...extra });

export const assistantLine = (messageId: string, block: unknown, uuid = nextUuid()): Line =>
  envelope('assistant', uuid, {
    requestId: 'req_1',
    message: {
      id: messageId,
      type: 'message',
      role: 'assistant',
      model: 'claude-test',
      content: [block],
      stop_reason: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    },
  });

export const toolResultLine = (toolUseId: string, content: unknown, isError = false): Line =>
  userLine([{ type: 'tool_result', tool_use_id: toolUseId, content, is_error: isError }], {
    sourceToolAssistantUUID: 'x',
  });

/** The line where a running turn took in a prompt sent during it. */
export const queuedCommandLine = (sourceUuid: string, prompt: unknown, uuid = nextUuid()): Line =>
  envelope('attachment', uuid, {
    attachment: { type: 'queued_command', prompt, source_uuid: sourceUuid, commandMode: 'prompt' },
  });

export const text = (t: string) => ({ type: 'text', text: t });
export const thinking = (t: string) => ({ type: 'thinking', thinking: t, signature: 'sig' });
export const toolUse = (id: string, name = 'Bash', input: unknown = { command: 'ls' }) => ({
  type: 'tool_use',
  id,
  name,
  input,
});

/** Lines Claude Code writes that are not conversation. */
export const bookkeeping = (): Line[] => [
  { type: 'queue-operation', operation: 'enqueue', sessionId: SESSION_ID },
  { type: 'last-prompt', lastPrompt: 'hello', sessionId: SESSION_ID },
  { type: 'ai-title', aiTitle: 'A title', sessionId: SESSION_ID },
];

export const jsonl = (lines: readonly Line[]): string =>
  lines.map((l) => JSON.stringify(l) + '\n').join('');
