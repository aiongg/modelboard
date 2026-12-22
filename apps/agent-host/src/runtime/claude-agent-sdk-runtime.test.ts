import { describe, expect, it } from 'vitest';
import type { RuntimeOutput } from './agent-runtime.ts';
import { forwardedResourceTools } from '../tools/resources.ts';
import { forwardedTaskTools } from '../tools/tasks.ts';
import {
  isHostTool,
  makeStopHook,
  makeToolBatchHook,
  sdkToolsFor,
  userMessage,
} from './claude-agent-sdk-runtime.ts';

const stopInput = { hook_event_name: 'Stop' } as never;
const run = async (block: boolean) => {
  const outputs: RuntimeOutput[] = [];
  const hook = makeStopHook(
    () =>
      Promise.resolve(
        block ? { block: true, reason: 'End the turn with report()' } : { block: false },
      ),
    (o) => outputs.push(o),
    () => 'entry-1',
  );
  const result = await hook(stopInput, undefined, { signal: new AbortController().signal });
  return { outputs, result };
};

describe('makeStopHook', () => {
  it('stores exactly one notice with the reason when it blocks', async () => {
    const { outputs, result } = await run(true);
    expect(result).toEqual({ decision: 'block', reason: 'End the turn with report()' });
    expect(outputs).toEqual([
      {
        type: 'entry',
        entry: {
          id: 'entry-1',
          kind: 'notice',
          text: 'Stop hook feedback:\nEnd the turn with report()',
        },
      },
    ]);
  });

  it('stores nothing when it lets the turn end', async () => {
    const { outputs, result } = await run(false);
    expect(result).toEqual({});
    expect(outputs).toEqual([]);
  });
});

describe('makeToolBatchHook', () => {
  it('adds the text after the main thread’s tool calls, never after a subagent’s', async () => {
    const hook = makeToolBatchHook((names) => Promise.resolve(`after ${names.join()}`));
    const input = { hook_event_name: 'PostToolBatch', tool_calls: [{ tool_name: 'Bash' }] };
    const call = (extra: object) =>
      hook({ ...input, ...extra } as never, undefined, { signal: new AbortController().signal });
    expect(await call({})).toEqual({
      hookSpecificOutput: { hookEventName: 'PostToolBatch', additionalContext: 'after Bash' },
    });
    expect(await call({ agent_id: 'sub-1' })).toEqual({});
  });
});

describe('sdkToolsFor', () => {
  it('keeps the tools agents must not miss loaded, and defers the rest', () => {
    const run = () => Promise.resolve({ text: '' });
    const tools = sdkToolsFor([...forwardedResourceTools(run), ...forwardedTaskTools(run)]);
    const loaded = tools
      .filter((t) => t._meta?.['anthropic/alwaysLoad'] === true)
      .map((t) => t.name);
    expect(loaded.sort()).toEqual([
      'close',
      'resource_create',
      'task_close',
      'task_create',
      'task_message',
    ]);
  });
});

describe('isHostTool', () => {
  it('matches only the host MCP server tools', () => {
    expect(isHostTool('mcp__modelboard__report')).toBe(true);
    expect(isHostTool('mcp__other__report')).toBe(false);
    expect(isHostTool('Bash')).toBe(false);
  });
});

describe('userMessage', () => {
  it('asks the session to take a mid-turn message at its next step, and others as turns', () => {
    expect(userMessage({ uuid: 'u1', messages: ['hi'], midTurn: true })).toMatchObject({
      uuid: 'u1',
      priority: 'next',
    });
    expect(userMessage({ uuid: 'u2', messages: ['hi'] })).not.toHaveProperty('priority');
  });
});
