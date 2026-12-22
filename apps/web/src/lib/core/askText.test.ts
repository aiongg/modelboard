import { describe, expect, it } from 'vitest';
import { approvalText } from './askText.ts';

const text = (head: string, json: string) => `${head}\n\n\`\`\`json\n${json}\n\`\`\``;

describe('approvalText', () => {
  it('reads the tool, the whole command, the reason and the other inputs', () => {
    const input = { description: 'Push', command: 'git push\ngit log "x"', timeout: 5 };
    expect(
      approvalText(text('Allow Bash?\n\nPushes to main', JSON.stringify(input, null, 2))),
    ).toEqual({
      label: 'Bash',
      main: 'git push\ngit log "x"',
      reason: 'Pushes to main',
      rest: [
        { name: 'description', value: 'Push' },
        { name: 'timeout', value: '5' },
      ],
      truncated: false,
    });
  });

  it('shows the start of an input the host cut off, and says so', () => {
    const json = JSON.stringify({ file_path: '/a/b.ts', content: 'one\ntwo\nthree' }, null, 2);
    const cut = `${json.slice(0, json.indexOf('three') - 1)}\n…`;
    const read = approvalText(text('Claude wants to write b.ts', cut));
    expect(read.label).toBe('Claude wants to write b.ts');
    expect(read.main).toBe('/a/b.ts');
    expect(read.rest).toEqual([{ name: 'content', value: 'one\ntwo' }]);
    expect(read.truncated).toBe(true);
  });
});
