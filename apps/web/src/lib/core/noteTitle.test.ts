import { expect, it } from 'vitest';
import { splitNoteTitle } from './noteTitle.ts';

it('takes only a leading heading as the title', () => {
  expect(splitNoteTitle('# The **plan**\n\n- one')).toEqual({ title: 'The plan', body: '- one' });
  expect(splitNoteTitle('intro\n# Later')).toEqual({ title: null, body: 'intro\n# Later' });
  expect(splitNoteTitle('#hashtag')).toEqual({ title: null, body: '#hashtag' });
});
