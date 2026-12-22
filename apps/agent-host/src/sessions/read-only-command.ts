/**
 * Proves that a shell command only reads files, and lists what it reads. It knows a small part of
 * the shell, where bash and zsh agree, and answers null for everything else: a caller treats null
 * as "ask the owner".
 */

/** A file or folder the command reads, absolute; or a folder it changes to. */
export type CommandPaths = readonly string[];

interface Word {
  text: string;
  /** The name when the word has the form `name=value`; `text` is then only the value. */
  assigns: string | null;
}

type Separator = ';' | '&&' | '|';

interface Command {
  words: Word[];
  /** What joins it to the command before it. */
  after: Separator;
}

/**
 * Names a command may assign. Others may mean something to the shell or to a program it runs
 * (`PATH`, and `path` in zsh).
 */
const VARIABLE = /^(?:[a-z]|file|out|output|log|dir|src|res|results?)\d?$/i;
/** Values that mean the same in an unquoted `$name`: nothing to split or expand. */
const VALUE = /^[\w./-]+$/;
const PLAIN = /[\w./,:+@%=-]/;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\0-\x08\x0b-\x1f\x7f]/;

/** The variable at `$` in `source[at]`, and where the text goes on; null when it is not plain. */
const variableAt = (
  source: string,
  at: number,
  variables: ReadonlyMap<string, string>,
): { value: string; end: number } | null => {
  const match = /^\$(?:([A-Za-z_]\w*)|\{([A-Za-z_]\w*)\})/.exec(source.slice(at));
  if (!match) return null;
  const value = variables.get(match[1] ?? match[2] ?? '');
  const end = at + match[0].length;
  // zsh reads `$f:h` and `$f[1]` as parts of the value.
  if (value === undefined || /[:[]/.test(source[end] ?? '')) return null;
  return { value, end };
};

/** The commands in order, with variables replaced by the values the command itself gave them. */
const parseCommands = (source: string): Command[] | null => {
  if (CONTROL.test(source)) return null;
  const variables = new Map<string, string>();
  const commands: Command[] = [];
  let words: Word[] = [];
  let after: Separator = ';';
  let i = 0;

  /** Ends the current command; false when it is not one this parser knows. */
  const endCommand = (next: Separator): boolean => {
    const [first] = words;
    if (!first) {
      // Only empty lines and a trailing `;` may leave a command empty.
      if (after !== ';' || next !== ';') return false;
      return true;
    }
    if (first.assigns !== null) {
      if (words.length > 1 || after === '|' || next === '|') return false;
      if (!VARIABLE.test(first.assigns) || !VALUE.test(first.text)) return false;
      variables.set(first.assigns, first.text);
    }
    commands.push({ words, after });
    words = [];
    after = next;
    return true;
  };

  while (i < source.length) {
    const c = source[i] ?? '';
    if (c === ' ' || c === '\t') {
      i += 1;
      continue;
    }
    if (c === ';' || c === '\n') {
      if (!endCommand(';')) return null;
      i += 1;
      continue;
    }
    if (c === '|' || c === '&') {
      const both = source.startsWith('&&', i);
      if (c === '&' ? !both : /[|&]/.test(source[i + 1] ?? '')) return null;
      if (!endCommand(both ? '&&' : '|')) return null;
      i += both ? 2 : 1;
      continue;
    }

    const start = i;
    let text = '';
    let assigns: string | null = null;
    while (i < source.length && !/[\s;|&]/.test(source[i] ?? '')) {
      const d = source[i] ?? '';
      if (d === "'") {
        const end = source.indexOf("'", i + 1);
        if (end < 0) return null;
        text += source.slice(i + 1, end);
        i = end + 1;
      } else if (d === '"') {
        i += 1;
        while (source[i] !== '"') {
          const e = source[i];
          if (e === undefined || e === '`' || e === '!') return null;
          if (e === '$') {
            const variable = variableAt(source, i, variables);
            if (!variable) return null;
            text += variable.value;
            i = variable.end;
          } else if (e === '\\') {
            const escaped = source[i + 1];
            if (escaped === undefined || escaped === '\n') return null;
            text += /["\\$`]/.test(escaped) ? escaped : `\\${escaped}`;
            i += 2;
          } else {
            text += e;
            i += 1;
          }
        }
        i += 1;
      } else if (d === '$') {
        const variable = variableAt(source, i, variables);
        if (!variable) return null;
        text += variable.value;
        i = variable.end;
      } else if (PLAIN.test(d)) {
        i += 1;
        if (d === '=' && words.length === 0 && /^[A-Za-z_]\w*$/.test(source.slice(start, i - 1))) {
          assigns = text;
          text = '';
        } else {
          text += d;
        }
      } else {
        return null;
      }
    }
    // zsh replaces `=name` by the path of that program; a line of `=` names none.
    if (source[start] === '=' && !/^=+$/.test(source.slice(start, i))) return null;
    words.push({ text, assigns });
  }
  if (!endCommand(';')) return null;
  return commands;
};

/** The index after the delimiter that ends the pattern or replacement starting at `from`. */
const delimitedEnd = (script: string, from: number, delimiter: string): number | null => {
  let i = from;
  while (script[i] !== delimiter) {
    if (i >= script.length || script[i] === '\n') return null;
    i += script[i] === '\\' ? 2 : 1;
  }
  // Implementations differ on a delimiter inside `[…]`: it must not be in one.
  const unescaped = script.slice(from, i).replace(/\\./g, '');
  return unescaped.replace(/\[\^?\]?[^\]]*\]/g, '').includes('[') ? null : i + 1;
};

/** Whether a sed script only prints, deletes, quits and substitutes. */
const readOnlySed = (script: string): boolean => {
  let i = 0;
  const take = (pattern: RegExp): boolean => {
    const match = pattern.exec(script.slice(i));
    if (!match) return false;
    i += match[0].length;
    return true;
  };
  /** Takes an address if there is one; false when it is malformed. */
  const address = (): boolean => {
    if (script[i] !== '/') {
      take(/^(?:\d+(?:~\d+)?|\$)/);
      return true;
    }
    const end = delimitedEnd(script, i + 1, '/');
    if (end === null) return false;
    i = end;
    take(/^I/);
    return true;
  };
  for (;;) {
    take(/^[\s;]+/);
    if (i >= script.length) return true;
    if (!address()) return false;
    if (take(/^ *, */)) {
      const from = i;
      if (!take(/^[+~]\d+/) && (!address() || i === from)) return false;
    }
    take(/^ *!? */);
    if (take(/^s/)) {
      const delimiter = script[i] ?? '';
      if (!/[/|#,:@%]/.test(delimiter)) return false;
      const middle = delimitedEnd(script, i + 1, delimiter);
      const end = middle === null ? null : delimitedEnd(script, middle, delimiter);
      if (end === null) return false;
      i = end;
      take(/^[gpI\d]+/);
    } else if (!take(/^[pdq=]/)) {
      return false;
    }
    if (!/^ *(?:[;\n]|$)/.test(script.slice(i))) return false;
  }
};

interface Program {
  /** One-letter options without a value. */
  flags: string;
  /** One-letter options with a value. */
  valued: string;
  long?: RegExp;
  /** `-20` is a count. */
  count?: boolean;
  /** The option that gives the script or pattern; without it, the first operand is that. */
  expression?: string;
  /** Checks a script. */
  accepts?: (expression: string) => boolean;
}

/** Only options that write no file, start no program and name no file to read. */
const PROGRAMS: ReadonlyMap<string, Program> = new Map<string, Program>([
  ['cat', { flags: 'nAbsvetET', valued: '' }],
  ['head', { flags: 'qv', valued: 'nc', count: true }],
  ['tail', { flags: 'qv', valued: 'nc', count: true }],
  ['wc', { flags: 'lwcmL', valued: '' }],
  ['cut', { flags: 's', valued: 'cbfd', long: /^--complement$/ }],
  ['sort', { flags: 'nrufhVbgs', valued: 'kt' }],
  [
    'grep',
    {
      flags: 'nivcoEFPrlLwxhHqsa',
      valued: 'ABCme',
      count: true,
      long: /^--(?:include|exclude|exclude-dir)=/,
      expression: 'e',
    },
  ],
  ['sed', { flags: 'nEr', valued: 'e', expression: 'e', accepts: readOnlySed }],
]);

/** The files the program reads, as written; null for an option or script it may not have. */
const operandsOf = (name: string, args: readonly string[]): string[] | null => {
  const program = PROGRAMS.get(name);
  if (!program) return null;
  const operands: string[] = [];
  const expressions: string[] = [];
  let recursive = false;
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i] ?? '';
    if (arg === '--') {
      operands.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('-') || arg === '-') {
      operands.push(arg);
      continue;
    }
    if (arg.startsWith('--')) {
      if (program.long?.test(arg) !== true) return null;
      continue;
    }
    if (program.count === true && /^-\d+$/.test(arg)) continue;
    for (let j = 1; j < arg.length; j += 1) {
      const option = arg[j] ?? '';
      if (program.flags.includes(option)) {
        recursive ||= name === 'grep' && option === 'r';
        continue;
      }
      if (!program.valued.includes(option)) return null;
      let value = arg.slice(j + 1);
      if (value === '') {
        i += 1;
        const next = args[i];
        if (next === undefined) return null;
        value = next;
      }
      if (option === program.expression) expressions.push(value);
      break;
    }
  }
  if (program.expression !== undefined && expressions.length === 0) {
    const first = operands.shift();
    if (first === undefined) return null;
    expressions.push(first);
  }
  if (program.accepts && !expressions.every(program.accepts)) return null;
  // Without a file, a recursive grep reads the current folder.
  if (recursive && operands.length === 0) operands.push('.');
  return operands.filter((operand) => operand !== '-');
};

/** Every path the command reads or changes to; null unless it provably does nothing else. */
export const readOnlyCommandPaths = (source: string): CommandPaths | null => {
  const commands = parseCommands(source);
  if (!commands || commands.length === 0) return null;
  const paths: string[] = [];
  /** Known once the command itself changes to an absolute folder. */
  let folder: string | null = null;
  const add = (path: string): string | null => {
    const absolute = path.startsWith('/') ? path : folder === null ? null : `${folder}/${path}`;
    if (path === '' || absolute === null || absolute.split('/').includes('..')) return null;
    paths.push(absolute);
    return absolute;
  };
  /** Whether everything so far in this `&&` list always succeeds. */
  let certain = true;
  for (const [index, { words, after }] of commands.entries()) {
    if (after === ';') certain = true;
    const [first, ...rest] = words;
    if (!first) return null;
    const args = rest.map((word) => word.text);
    if (first.assigns !== null) {
      if (!certain) return null;
      continue;
    }
    if (first.text === 'cd') {
      const [target] = args;
      const piped = after === '|' || commands[index + 1]?.after === '|';
      if (!certain || piped || args.length !== 1 || target?.startsWith('/') !== true) return null;
      folder = add(target);
      if (folder === null) return null;
      continue;
    }
    certain = false;
    if (first.text === 'echo') continue;
    const operands = operandsOf(first.text, args);
    if (!operands?.every((operand) => add(operand) !== null)) return null;
  }
  return paths;
};
