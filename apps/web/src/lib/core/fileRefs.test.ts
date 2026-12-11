import { describe, expect, it } from 'vitest';
import { findFileRefs, parseFileRef } from './fileRefs.ts';

describe('parseFileRef', () => {
  it('reads paths with and without lines', () => {
    expect(parseFileRef('src/a/b.ts')).toEqual({ path: 'src/a/b.ts' });
    expect(parseFileRef('src/b.ts:42')).toEqual({ path: 'src/b.ts', line: 42 });
    expect(parseFileRef('src/b.ts:42-60')).toEqual({ path: 'src/b.ts', line: 42 });
    expect(parseFileRef('src/b.ts:42:7')).toEqual({ path: 'src/b.ts', line: 42 });
    expect(parseFileRef('./x.rs')).toEqual({ path: 'x.rs' });
    expect(parseFileRef('package.json')).toEqual({ path: 'package.json' });
    expect(parseFileRef('docs/Makefile')).toEqual({ path: 'docs/Makefile' });
    expect(parseFileRef('Dockerfile')).toEqual({ path: 'Dockerfile' });
    expect(parseFileRef('justfile:3')).toEqual({ path: 'justfile', line: 3 });
    expect(parseFileRef('app/.env.example')).toEqual({ path: 'app/.env.example' });
  });

  it('links absolute paths only inside the workspace folder', () => {
    expect(parseFileRef('/w/proj/src/a.ts:5', '/w/proj/')).toEqual({ path: 'src/a.ts', line: 5 });
    expect(parseFileRef('/w/proj-other/src/a.ts', '/w/proj')).toBeNull();
    expect(parseFileRef('/etc/hosts.conf', '/w/proj')).toBeNull();
    expect(parseFileRef('/w/proj/a.ts')).toBeNull();
  });

  it('rejects what is not a file', () => {
    for (const text of [
      'e.g.',
      'e.g',
      'i.e',
      '1.2.3',
      'v1.2.3',
      'a/b',
      'and/or',
      'TCP/IP',
      '1/2',
      'Node.js',
      'example.com',
      'foo.',
      'src/',
      'http://x.com/a/b.ts',
      'https://x.com/a.ts',
      'httpfoo/a.ts',
      '//x.com/a.ts',
      'www.x.com/a.ts',
      '../a.ts',
      'a/../b.ts',
      'src/a.ts:0',
      'two words.ts',
      '',
    ]) {
      expect(parseFileRef(text), text).toBeNull();
    }
  });
});

describe('findFileRefs', () => {
  it('finds references in prose, without trailing punctuation', () => {
    const text = 'See src/a.ts:42, then (lib/b.svelte) and e.g. foo/c.md. Done: 1.2.3 or a/b.';
    expect(findFileRefs(text).map((m) => m.text)).toEqual([
      'src/a.ts:42',
      'lib/b.svelte',
      'foo/c.md',
    ]);
    const [first] = findFileRefs(text);
    expect(first && text.slice(first.start, first.end)).toBe('src/a.ts:42');
  });

  it('skips URLs', () => {
    expect(findFileRefs('open https://example.com/a/b.ts now')).toEqual([]);
  });
});
