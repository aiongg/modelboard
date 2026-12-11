import { describe, expect, it } from 'vitest';
import { breadcrumbs, folderInputText, splitPathInput } from './folderPath.ts';

const home = '/home/me';

describe('folder path input', () => {
  it('splits a typed path into the folder to list and the partial name', () => {
    expect(splitPathInput('~/src/mod', home)).toEqual({ dir: '/home/me/src', partial: 'mod' });
    expect(splitPathInput('~/', home)).toEqual({ dir: '/home/me', partial: '' });
    expect(splitPathInput('~', home)).toEqual({ dir: '/home/me', partial: '' });
    expect(splitPathInput('/srv/x', home)).toEqual({ dir: '/srv', partial: 'x' });
    expect(splitPathInput('mod', home)).toEqual({ dir: null, partial: 'mod' });
    expect(folderInputText('/home/me/src', home)).toBe('~/src/');
    expect(folderInputText(home, home)).toBe('~/');
  });

  it('builds breadcrumbs from the home folder down', () => {
    expect(breadcrumbs('/home/me/src/app', home)).toEqual([
      { label: '~', path: '/home/me' },
      { label: 'src', path: '/home/me/src' },
      { label: 'app', path: '/home/me/src/app' },
    ]);
    expect(breadcrumbs(home, home)).toEqual([{ label: '~', path: '/home/me' }]);
  });
});
