import { toolLabel } from './toolLabel.ts';

/** An approval ask's text in parts the owner can read. */
export interface ApprovalText {
  /** The tool, e.g. "Bash"; the prompt's own sentence when it has one. */
  readonly label: string;
  /** The command, path or other main input, in full; '' when the call has no input to show. */
  readonly main: string;
  /** Why it was held; null when not said. */
  readonly reason: string | null;
  /** The call's other inputs. */
  readonly rest: readonly { readonly name: string; readonly value: string }[];
  /** The ask holds only the start of the input. */
  readonly truncated: boolean;
}

/** The input that names a call best, whatever the tool; the first one a call has counts. */
const MAIN_FIELDS = ['command', 'file_path', 'notebook_path', 'url', 'pattern', 'query'];

const INPUT_START = '\n\n```json\n';
const INPUT_END = '\n```';

/** The string inputs of JSON cut off somewhere, the last one perhaps in part. */
const partialFields = (json: string): Record<string, unknown> => {
  const fields: Record<string, unknown> = {};
  for (const [, name = '', raw = ''] of json.matchAll(
    /^ {2}"([^"\\]+)": "((?:[^"\\\n]|\\(?:u[\da-fA-F]{4}|[^u\n]))*)/gm,
  )) {
    fields[name] = JSON.parse(`"${raw}"`) as string;
  }
  return fields;
};

const readInput = (json: string): { fields: Record<string, unknown>; truncated: boolean } => {
  try {
    const parsed: unknown = JSON.parse(json);
    const fields = typeof parsed === 'object' && parsed !== null ? { ...parsed } : {};
    return { fields, truncated: false };
  } catch {
    return { fields: partialFields(json), truncated: true };
  }
};

/**
 * Reads the text the agent host gives an approval ask (`approvalAsk`): "Allow <tool>?" or the
 * prompt's sentence, perhaps the reason, then the call's input as a JSON block.
 */
export const approvalText = (text: string): ApprovalText => {
  const at = text.lastIndexOf(INPUT_START);
  const [title = '', ...reasons] = (at < 0 ? text : text.slice(0, at)).split('\n\n');
  const tool = /^Allow (\S+)\?$/.exec(title)?.[1];
  const block = at < 0 ? '{}' : text.slice(at + INPUT_START.length);
  const { fields, truncated } = readInput(
    block.endsWith(INPUT_END) ? block.slice(0, -INPUT_END.length) : block,
  );
  const isText = (name: string): boolean => {
    const value = fields[name];
    return typeof value === 'string' && value.trim() !== '';
  };
  const main = MAIN_FIELDS.find(isText) ?? Object.keys(fields).find(isText);
  const shown = (value: unknown): string =>
    typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return {
    label: tool === undefined ? title : toolLabel(tool),
    main: main === undefined ? '' : shown(fields[main]).trim(),
    reason: reasons.length === 0 ? null : reasons.join('\n\n'),
    rest: Object.entries(fields)
      .filter(([name]) => name !== main)
      .map(([name, value]) => ({ name: name.replaceAll('_', ' '), value: shown(value) })),
    truncated,
  };
};
