import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PermissionAsk } from '../src/runtime/agent-runtime.ts';
import { readsOwnOutput } from '../src/sessions/own-output.ts';
import { transcriptPath } from '../src/sessions/transcripts.ts';

const SESSION = '11111111-1111-4111-8111-111111111111';
const OTHER = '22222222-2222-4222-8222-222222222222';

let root = '';
let cwd = '';
let configDir = '';
/** The session's folder as agents see it, through the account's linked `projects`. */
let own = '';
let other = '';

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'own-output-')));
  cwd = join(root, 'work/app');
  configDir = join(root, '.claude-b');
  await mkdir(join(cwd, 'src'), { recursive: true });
  await mkdir(join(cwd, '.claude'));
  await writeFile(join(cwd, '.claude/settings.json'), '{}');
  await mkdir(join(root, '.claude/projects'), { recursive: true });
  await mkdir(configDir);
  await symlink(join(root, '.claude/projects'), join(configDir, 'projects'));
  const sessions = dirname(transcriptPath(configDir, cwd, SESSION));
  own = join(sessions, SESSION, 'tool-results');
  other = join(sessions, OTHER, 'tool-results');
  await mkdir(own, { recursive: true });
  await mkdir(other, { recursive: true });
  await writeFile(join(own, 'a.txt'), 'output');
  await writeFile(join(other, 'b.txt'), 'output');
  await writeFile(join(root, 'secret.txt'), 'secret');
  await symlink(join(root, 'secret.txt'), join(own, 'link.txt'));
});

afterAll(() => rm(root, { recursive: true, force: true }));

/** `OWN`, `OTHER`, `CWD` and `ROOT` in a command stand for the test's folders. */
const fill = (command: string): string =>
  command
    .replaceAll('OWN', own)
    .replaceAll('OTHER', other)
    .replaceAll('CWD', cwd)
    .replaceAll('ROOT', root);

const check = async (command: string, over: Partial<PermissionAsk> = {}, file = 'OWN/a.txt') =>
  readsOwnOutput(
    {
      toolName: 'Bash',
      input: { command: fill(command) },
      title: null,
      reason: `Claude requested permissions to edit ${await realpath(fill(file))} which is a sensitive file. More text.`,
      toolUseId: null,
      subagentId: null,
      signal: new AbortController().signal,
      ...over,
    },
    { sessionId: SESSION, configDir, cwd },
  );

describe('readsOwnOutput', () => {
  it.each([
    // The shapes agents used.
    `f=OWN/a.txt; sed -n '25,$p' $f | tail -c +29000 | head -c 29000`,
    `F=OWN/a.txt; grep -n "^==" $F; sed -n '/^== warm/,/^==[^w]*$/p' $F | cut -c1-260 | head -30; cd CWD; grep -rn "merge" src --include='*.ts' | head -20`,
    `F=OWN/a.txt\nsed -n '129,$p' $F | cut -c1-560 | head -c 29000`,
    `F=OWN/a.txt; grep -n '^##' $F | wc -l; sed -n '/^## data/,$p' $F | grep -A2 -E '^## (one|two)' | cut -c1-900 | head -150`,
    `sed 1,24d OWN/a.txt | cut -c1-2600`,
    `F=OWN/a.txt; sed -n '235,$p' $F`,
    `F=OWN/a.txt; grep -n '^## \\|^### ' $F; sed -n '/^## Now/,/^## Tests/p' $F | head -130; echo ======; sed -n '/^## Tests/,/^## [^T]/p' $F`,
    `sed -n '/^diff --git a\\/crates/,$p' OWN/a.txt | cut -c1-260 | head -330`,
    `P=OWN; grep -n '^diff --git\\|^=== \\|^@@' $P/a.txt; sed -n '/^=== 1/,/^=== 2/p' $P/a.txt | head -260; echo; echo ======`,
    `sed -n '/^diff --git a\\/x\\/y.rs/,$p' OWN/a.txt; sed -n '/^a\\/b/,/^c\\/d/p' OWN/a.txt | head -150`,
    // Near them.
    `cd CWD && f="OWN/a.txt" && sed -E 's/a|b/w/g; 3q' "\${f}" | sort -rn`,
    `sed 's|/x|/e|gp' OWN/a.txt`,
  ])('allows %s', async (command) => {
    expect(await check(command)).toBe(true);
  });

  it.each([
    `sed -i 1d OWN/a.txt`,
    `sed -n -i.bak 1p OWN/a.txt`,
    `sed --in-place 1d OWN/a.txt`,
    `f=-i; sed $f 1d OWN/a.txt`,
    `sed -f OWN/a.txt OWN/a.txt`,
    `sed 'w ROOT/x' OWN/a.txt`,
    `sed -n '1,3w ROOT/x' OWN/a.txt`,
    `sed -n '1p;w ROOT/x' OWN/a.txt`,
    `sed '1e touch x' OWN/a.txt`,
    `sed 's/a/b/w ROOT/x' OWN/a.txt`,
    `sed 's/a/touch x/e' OWN/a.txt`,
    `sed 's/a/b/ge' OWN/a.txt`,
    `sed -n '/[/]w x/p' OWN/a.txt`,
    `sed 1d OWN/a.txt > ROOT/x`,
    `sed 1d OWN/a.txt >> OWN/a.txt`,
    `sed 1d < OWN/a.txt`,
    `sed 1d $(echo OWN/a.txt)`,
    `sed 1d "$(echo OWN/a.txt)"`,
    'sed 1d `echo OWN/a.txt`',
    `cat <(sed 1d OWN/a.txt)`,
    `sed 1d OWN/a.txt; rm x`,
    `sed 1d OWN/a.txt\nrm x`,
    `sed 1d OWN/a.txt && rm x`,
    `sed 1d OWN/a.txt || cat OWN/a.txt`,
    `sed 1d OWN/a.txt & cat OWN/a.txt`,
    `sed 1d OWN/a.txt | tee x`,
    `sed 1d OWN/a.txt | xargs rm`,
    `eval 'sed 1d OWN/a.txt'`,
    `sort -o x OWN/a.txt`,
    `sort --compress-program=x OWN/a.txt`,
    `PATH=OWN; sed 1d OWN/a.txt`,
    `path=OWN; sed 1d OWN/a.txt`,
    `f=OWN/a.txt sed 1d OWN/a.txt`,
    `grep x OWN/a.txt && f=OTHER/b.txt; f=OWN/a.txt; cat $f`,
    `f=OWN/a.txt; cat $f:h`,
    `sed 1d $f`,
    `sed 1d OWN/*.txt`,
    `sed 1d ~/a.txt`,
    `sed 1d a.txt`,
    `sed 1d OWN/a.txt 'unclosed`,
    // Files that are not the session's own.
    `sed 1d OWN/a.txt OTHER/b.txt`,
    `sed 1d OWN/../../${OTHER}/tool-results/b.txt`,
    `sed 1d OWN/../a.txt`,
    `sed 1d OWN/link.txt`,
    `sed 1d OWN/missing.txt`,
    `sed 1d OWN/a.txt ROOT/secret.txt`,
    `sed 1d OWN/a.txt CWD/.claude/settings.json`,
    `grep -r x ROOT OWN/a.txt`,
  ])('asks for %s', async (command) => {
    expect(await check(command)).toBe(false);
  });

  it('asks when the prompt is about something else', async () => {
    const read = 'sed 1d OWN/a.txt';
    expect(await check(read, { toolName: 'Edit' })).toBe(false);
    expect(await check(read, { reason: null })).toBe(false);
    expect(await check(read, { reason: 'A rule asks first.' })).toBe(false);
    expect(await check(read, { askRule: true })).toBe(false);
    expect(await check(read, {}, 'OTHER/b.txt')).toBe(false);
    expect(await check(read, {}, 'OWN/link.txt')).toBe(false);
  });
});
