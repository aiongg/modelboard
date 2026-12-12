type TabNumber = 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

export type ShortcutId =
  | 'omniSearch'
  | 'omniSearchSlash'
  | 'goToFile'
  | 'newAgent'
  | 'newNote'
  | 'newFile'
  | 'newDiff'
  | `tab${TabNumber}`
  | 'previousWindow'
  | 'nextWindow'
  | 'zoomToWindow'
  | 'levelWork'
  | 'levelScan'
  | 'levelOverview'
  | 'screenLeft'
  | 'screenRight'
  | 'screenUp'
  | 'screenDown'
  | 'undo'
  | 'focusField'
  | 'escape';

export interface ShortcutSpec {
  readonly id: ShortcutId;
  readonly label: string;
  /**
   * Modifiers and a key joined by `+`: `Mod+K`, `Shift+Enter`, `A`, `/`. `Mod` is Cmd on a
   * Mac and Ctrl elsewhere; the key is a `KeyboardEvent.key` value.
   */
  readonly binding: string;
  /** Fires while the focus is in a text field. */
  readonly whileTyping: boolean;
  /** Fires again while the key is held down. */
  readonly repeats: boolean;
}

const TAB_NUMBERS: readonly TabNumber[] = [1, 2, 3, 4, 5, 6, 7, 8, 9];

/** Every global shortcut, in the order a match is looked for. */
export const SHORTCUTS: readonly ShortcutSpec[] = [
  { id: 'omniSearch', label: 'Search', binding: 'Mod+K', whileTyping: true, repeats: false },
  { id: 'omniSearchSlash', label: 'Search', binding: '/', whileTyping: false, repeats: false },
  { id: 'goToFile', label: 'Go to file', binding: 'Mod+P', whileTyping: true, repeats: false },
  { id: 'newAgent', label: 'New agent', binding: 'A', whileTyping: false, repeats: false },
  { id: 'newNote', label: 'New note', binding: 'N', whileTyping: false, repeats: false },
  { id: 'newFile', label: 'New file window', binding: 'F', whileTyping: false, repeats: false },
  { id: 'newDiff', label: 'New diff window', binding: 'D', whileTyping: false, repeats: false },
  ...TAB_NUMBERS.map((n): ShortcutSpec => ({
    id: `tab${n}`,
    label: `Workspace tab ${String(n)}`,
    binding: String(n),
    whileTyping: false,
    repeats: false,
  })),
  {
    id: 'previousWindow',
    label: 'Previous window',
    binding: '[',
    whileTyping: false,
    repeats: true,
  },
  { id: 'nextWindow', label: 'Next window', binding: ']', whileTyping: false, repeats: true },
  {
    id: 'zoomToWindow',
    label: "Go to the active window's screen",
    binding: 'Shift+2',
    whileTyping: false,
    repeats: false,
  },
  ...(
    [
      ['levelWork', 'Work level (large screens)', 'Alt+1'],
      ['levelScan', 'Scan level (large screens)', 'Alt+2'],
      ['levelOverview', 'Overview level (large screens)', 'Alt+3'],
      ['screenLeft', 'Screen to the left (Work)', 'Alt+ArrowLeft'],
      ['screenRight', 'Screen to the right (Work)', 'Alt+ArrowRight'],
      ['screenUp', 'Screen above (Work)', 'Alt+ArrowUp'],
      ['screenDown', 'Screen below (Work)', 'Alt+ArrowDown'],
    ] as const
  ).map(([id, label, binding]): ShortcutSpec => ({
    id,
    label,
    binding,
    whileTyping: false,
    repeats: false,
  })),
  {
    id: 'undo',
    label: 'Undo the last window change',
    binding: 'Mod+Z',
    whileTyping: false,
    repeats: false,
  },
  {
    id: 'focusField',
    label: "Type in the active window's text field",
    binding: 'Enter',
    whileTyping: false,
    repeats: false,
  },
  {
    id: 'escape',
    label: 'Leave the text field, or close',
    binding: 'Escape',
    whileTyping: true,
    repeats: false,
  },
];

/** The binding of every shortcut; null leaves it unbound. */
export type Bindings = Readonly<Record<ShortcutId, string | null>>;

/** The default bindings with the user's `overrides` on top. */
export const resolveBindings = (
  overrides: Readonly<Partial<Record<ShortcutId, string | null>>> = {},
): Bindings => {
  const bindings = {} as Record<ShortcutId, string | null>;
  for (const spec of SHORTCUTS) {
    const override = overrides[spec.id];
    bindings[spec.id] = override === undefined ? spec.binding : override;
  }
  return bindings;
};

/** The workspace tab (1-9) a shortcut switches to, or null. */
export const tabNumber = (id: ShortcutId): number | null =>
  id.startsWith('tab') ? Number(id.slice(3)) : null;

/** What matching reads from a `KeyboardEvent`. */
export interface KeyPress {
  readonly key: string;
  readonly code: string;
  readonly ctrlKey: boolean;
  readonly metaKey: boolean;
  readonly altKey: boolean;
  readonly shiftKey: boolean;
  readonly repeat: boolean;
  readonly isComposing: boolean;
}

export interface KeyContext {
  /** The focus is in a text field. */
  readonly typing: boolean;
  readonly mac: boolean;
}

interface Chord {
  readonly ctrl: boolean;
  readonly meta: boolean;
  readonly alt: boolean;
  readonly shift: boolean;
  /** Lower case for a single character. */
  readonly key: string;
}

const parseBinding = (binding: string, mac: boolean): Chord => {
  // The key itself may be `+`, as in `Mod++`.
  const split = binding.lastIndexOf('+', binding.length - 2);
  const mods = split === -1 ? [] : binding.slice(0, split).split('+');
  const key = split === -1 ? binding : binding.slice(split + 1);
  const has = (name: string) => mods.some((m) => m.toLowerCase() === name);
  return {
    ctrl: has('ctrl') || (!mac && has('mod')),
    meta: has('meta') || has('cmd') || (mac && has('mod')),
    alt: has('alt'),
    shift: has('shift'),
    key: key.length === 1 ? key.toLowerCase() : key,
  };
};

const LETTER = /^[a-z]$/;

/**
 * The pressed key as bindings name it. Layouts without Latin letters, and Alt on a Mac, turn
 * letters and digits into other characters, so those fall back to the physical key.
 */
const pressedKey = (press: KeyPress): string => {
  const key = press.key.length === 1 ? press.key.toLowerCase() : press.key;
  if (/^[\x20-\x7e]$/.test(key)) return key;
  const physical = /^(?:Key([A-Z])|Digit([0-9]))$/.exec(press.code);
  if (physical) return (physical[1] ?? physical[2] ?? '').toLowerCase();
  return key;
};

const matches = (chord: Chord, press: KeyPress, key: string): boolean => {
  const typed = chord.key.toLowerCase() === key.toLowerCase();
  // Digits also match by key position: Shift+2 types a different character on each layout,
  // and some layouts need Shift for the digits themselves.
  const byPosition = /^[0-9]$/.test(chord.key) && press.code === `Digit${chord.key}`;
  if (!typed && !byPosition) return false;
  if (chord.ctrl !== press.ctrlKey || chord.meta !== press.metaKey) return false;
  if (chord.alt !== press.altKey) return false;
  if (chord.shift || !press.shiftKey) return chord.shift === press.shiftKey;
  // A typed symbol such as `/` or `[` needs Shift on some layouts; the character says enough.
  return typed && key.length === 1 && !LETTER.test(key) && key !== ' ';
};

/** The shortcut `press` triggers with these bindings, or null. */
export const matchShortcut = (
  press: KeyPress,
  context: KeyContext,
  bindings: Bindings,
): ShortcutId | null => {
  if (press.isComposing) return null;
  const key = pressedKey(press);
  for (const spec of SHORTCUTS) {
    const binding = bindings[spec.id];
    if (binding === null || binding === '') continue;
    if (context.typing && !spec.whileTyping) continue;
    if (press.repeat && !spec.repeats) continue;
    if (matches(parseBinding(binding, context.mac), press, key)) return spec.id;
  }
  return null;
};

/** How a key shows to people, and its `aria-keyshortcuts` value. */
export interface KeyLabel {
  readonly text: string;
  readonly aria: string;
}

const ARIA_KEYS: Readonly<Record<string, string>> = { ' ': 'Space', '+': 'Plus' };

/** `⌘K` on a Mac, `Ctrl+K` elsewhere. */
export const keyLabel = (binding: string, mac: boolean): KeyLabel => {
  const chord = parseBinding(binding, mac);
  const key = chord.key.length === 1 ? chord.key.toUpperCase() : chord.key;
  const text = mac
    ? `${chord.ctrl ? '⌃' : ''}${chord.alt ? '⌥' : ''}${chord.shift ? '⇧' : ''}${chord.meta ? '⌘' : ''}${key}`
    : [chord.ctrl && 'Ctrl', chord.alt && 'Alt', chord.shift && 'Shift', chord.meta && 'Meta', key]
        .filter(Boolean)
        .join('+');
  const aria = [
    chord.ctrl && 'Control',
    chord.alt && 'Alt',
    chord.shift && 'Shift',
    chord.meta && 'Meta',
    ARIA_KEYS[key] ?? key,
  ]
    .filter(Boolean)
    .join('+');
  return { text, aria };
};

/** The label of a shortcut's current binding, or null when it is unbound. */
export const shortcutLabel = (
  bindings: Bindings,
  id: ShortcutId,
  mac: boolean,
): KeyLabel | null => {
  const binding = bindings[id];
  return binding ? keyLabel(binding, mac) : null;
};
