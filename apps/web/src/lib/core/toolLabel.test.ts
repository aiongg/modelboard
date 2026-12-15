import { describe, expect, it } from 'vitest';
import { toolLabel } from './toolLabel.ts';

describe('toolLabel', () => {
  it('labels the host tools, falling back to the spaced name', () => {
    expect(toolLabel('mcp__modelboard__task_create')).toBe('Create task');
    expect(toolLabel('mcp__modelboard__brand_new_tool')).toBe('brand new tool');
  });
  it('names other MCP tools by server and tool', () => {
    expect(toolLabel('mcp__claude_ai_Gmail__search_threads')).toBe('Gmail: search threads');
  });
  it('leaves built-in tools unchanged', () => {
    expect(toolLabel('Bash')).toBe('Bash');
  });
});
