import {
  PROVISIONAL_SEQ_MIN,
  SPAN,
  type AgentEntry,
  type AgentEntryDraft,
  type AgentId,
  type EntryId,
} from '@modelboard/shared';
import type { AgentMark } from '@modelboard/core';
import type { FileUserLine, SessionFileView } from '../runtime/session-file.ts';

/*
 * Position keys (`seq`) for a transcript assembled from session files, metadata marks, legacy
 * rows and the worker's live tail. See `transcript-seq.ts` in shared for the bands.
 *
 * Within a session band, `local` is:
 * - file entry from the line at byte offset `o`, block `b`: `o + 1 + b` (b capped at 63);
 * - mark anchored after an item on line `o`: `o + 65 + k`, k its rank by mark seq among the
 *   marks resolved to that line (directly or through other marks);
 * - mark with no anchor: before everything in its band, `k - HEAD_ROOM` (band 0: `1 + k`).
 * Band 0 also holds legacy rows at `HEAD_ROOM + legacy seq * 1024`, with marks after them as
 * above.
 *
 * A mark whose anchor is in no file (a line that was never written, or not yet) goes by time:
 * after the last item of its band that is no newer than it and has nothing newer before it, or
 * at the band's head. Lines appended later always get higher keys than it, so a reader that has
 * fetched up to it misses none of them; it only moves up, when its anchor or an older line lands.
 * A live mark whose anchor is not in a file keeps its provisional seq.
 *
 * A line holding an item is at least 65 bytes plus the marks anchored there, so keys never
 * reach the next line's.
 *
 * A rewind (`Agent.rewinds`) cuts the transcript: nothing from its first dropped key up to the
 * head of the band the conversation continues in is shown. That band's file starts with a copy of
 * the conversation kept (`copiedBytes`), which is shown where it was first written: the copy's
 * items are left out, and marks following them go to the band's head.
 */

const MAX_BLOCK = 63;
const MARK_GAP = 65;
/** Room for marks with nothing before them: just below their band, or band 0's legacy rows. */
const HEAD_ROOM = 2 ** 32;
const LEGACY_SCALE = 1024;
const PROVISIONAL_TICKS_PER_MS = 256;

export const fileKey = (ordinal: number, lineOffset: number, block: number): number =>
  ordinal * SPAN + lineOffset + 1 + Math.min(block, MAX_BLOCK);

export const legacyKey = (legacySeq: number): number => HEAD_ROOM + legacySeq * LEGACY_SCALE;

const headKey = (ordinal: number, rank: number): number =>
  ordinal === 0 ? 1 + rank : ordinal * SPAN - HEAD_ROOM + rank;

/** The next provisional seq after `prev`: increasing, and across worker restarts too. */
export const nextProvisionalSeq = (prev: number, nowMs: number): number =>
  Math.max(prev + 1, PROVISIONAL_SEQ_MIN + nowMs * PROVISIONAL_TICKS_PER_MS);

/** One Claude session of the agent; `file` is null when it could not be read. */
export interface TranscriptBand {
  /** From 1, in the order the agent's sessions started. */
  ordinal: number;
  file: SessionFileView | null;
  /** Bytes at the start of the file copied from earlier bands by a rewind; not shown. */
  copiedBytes?: number | undefined;
}

/** The keys a rewind drops: from `fromSeq` up to the head of band `untilOrdinal`. */
export interface TranscriptCut {
  fromSeq: number;
  untilOrdinal: number;
  /** When the rewind happened: marks with no session written since belong to `untilOrdinal`. */
  at: string;
}

/** How much of band `ordinal`'s file a rewind copied there from earlier bands. */
export const copiedBytesOf = (
  rewinds: readonly { untilOrdinal: number; copiedBytes: number }[],
  ordinal: number,
): number => rewinds.findLast((r) => r.untilOrdinal === ordinal)?.copiedBytes ?? 0;

/** The first key of band `ordinal`'s head, which a cut up to that band keeps. */
export const bandHeadKey = (ordinal: number): number => headKey(ordinal, 0);

/** A metadata row: user message, permission request, turn result or notice. */
export interface TranscriptMark {
  entry: AgentEntryDraft;
  /** Write order within the agent. */
  seq: number;
  sessionOrdinal: number | null;
  /** The item it follows; null when nothing preceded it in its session. */
  afterEntryId: string | null;
  /** User messages: the uuid of the file line that carries the message, and its block. */
  claudeUuid: string | null;
  blockIndex: number | null;
  /**
   * User messages: the mark holds the text to show, which wins over the line's. Set while the
   * file has not confirmed the text, and for good when the line holds more than the text
   * (attachments, a pickup's context).
   */
  ownText?: boolean;
}

export interface TranscriptSources {
  agentId: AgentId;
  bands: readonly TranscriptBand[];
  marks: readonly TranscriptMark[];
  /** Archived entries kept from before transcripts were read from files; band 0. */
  legacy?: readonly AgentEntry[];
  /**
   * Rows a worker of an earlier release wrote after the archive: not confirmed by a file yet,
   * so they follow everything with provisional seqs, in creation order.
   */
  lateLegacy?: readonly AgentEntry[];
  /** Entries the worker emitted that may not be in a file yet, with provisional seqs. */
  live?: readonly AgentEntry[];
  /** The agent's rewinds, oldest first. */
  cuts?: readonly TranscriptCut[];
}

/**
 * A stored mark as the merge reads it. A user message whose text was cleared (the file holds
 * it) gets an empty text, which the merge replaces with the file's when it finds the line.
 */
export const toTranscriptMark = (mark: AgentMark): TranscriptMark => ({
  entry: {
    ...(mark.kind === 'user_message' && {
      text: '',
      source: 'user',
      attachments: [],
      pickup: null,
      handoff: false,
      manualHandoff: false,
      midTurn: false,
    }),
    ...mark.data,
    ...(mark.kind === 'user_message' && { sent: true }),
    // The prompt line takes its first message's uuid; the others went in with that one.
    ...(mark.kind === 'user_message' &&
      mark.claudeUuid !== null &&
      mark.claudeUuid !== mark.id && { joinsPrompt: true }),
    id: mark.id,
    agentId: mark.agentId,
    kind: mark.kind,
    createdAt: mark.createdAt,
  } as AgentEntryDraft,
  seq: mark.seq,
  sessionOrdinal: mark.sessionOrdinal,
  afterEntryId: mark.afterEntryId,
  claudeUuid: mark.claudeUuid,
  blockIndex: mark.blockIndex,
  ownText: mark.kind === 'user_message' && typeof mark.data['text'] === 'string',
});

/** How an image the user sent shows in the transcript; the session file holds its bytes. */
export const IMAGE_TEXT = '[image]';

const blocksText = (blocks: readonly (string | null)[]): string =>
  blocks.map((b) => b ?? IMAGE_TEXT).join('\n');

/**
 * Blocks of a line that no message claims, as messages: each text with the images just before
 * it, and images after the last text with that text.
 */
const blockGroups = (blocks: readonly (string | null)[]): { block: number; end: number }[] => {
  const groups: { block: number; end: number }[] = [];
  let start = 0;
  blocks.forEach((text, i) => {
    if (text === null) return;
    groups.push({ block: start, end: i + 1 });
    start = i + 1;
  });
  const last = groups.at(-1);
  if (start < blocks.length) {
    if (last) last.end = blocks.length;
    else groups.push({ block: start, end: blocks.length });
  }
  return groups;
};

type Base =
  | { kind: 'line'; ordinal: number; lineOffset: number }
  | { kind: 'legacy'; seq: number }
  | { kind: 'head'; ordinal: number };

const COMPACTED_TEXT = 'Conversation compacted';

const baseKey = (base: Base): string => {
  switch (base.kind) {
    case 'line':
      return `l:${String(base.ordinal)}:${String(base.lineOffset)}`;
    case 'legacy':
      return `g:${String(base.seq)}`;
    case 'head':
      return `h:${String(base.ordinal)}`;
  }
};

/** Items in key order, each with the newest creation time up to it, to place marks by time. */
interface Timeline {
  until: number[];
  bases: Base[];
}

const timelineOf = (items: { order: number; time: number; base: Base }[]): Timeline => {
  items.sort((a, b) => a.order - b.order);
  let newest = -Infinity;
  const until: number[] = [];
  for (const item of items) {
    newest = Math.max(newest, item.time);
    until.push(newest);
  }
  return { until, bases: items.map((i) => i.base) };
};

/** The last item with nothing newer than `time` up to it; null if the first is newer. */
const lastBefore = ({ until, bases }: Timeline, time: number): Base | null => {
  let lo = 0;
  let hi = until.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((until[mid] ?? Infinity) <= time) lo = mid + 1;
    else hi = mid;
  }
  return bases[lo - 1] ?? null;
};

/**
 * Assembles an agent's transcript and keys every entry. Pure: the same sources give the same
 * entries and seqs, and appending to a file never changes the seq of anything already keyed.
 * Returns the entries sorted by seq.
 */
export function mergeTranscript(sources: TranscriptSources): AgentEntry[] {
  const { agentId } = sources;
  const out = new Map<string, AgentEntry>();
  /** Where each item id sits, for anchors. */
  const positions = new Map<string, Base>();
  const userLines = new Map<string, { ordinal: number; line: FileUserLine }>();

  /** Whether the item is in a band's copy of earlier bands; what follows it goes to the head. */
  const copied = (ordinal: number, lineOffset: number): boolean =>
    lineOffset < (sources.bands.find((b) => b.ordinal === ordinal)?.copiedBytes ?? 0);
  for (const { ordinal, file } of sources.bands) {
    if (!file) continue;
    const head: Base = { kind: 'head', ordinal };
    for (const item of file.entries()) {
      if (copied(ordinal, item.lineOffset)) {
        // Assistant items keep their ids in the copy: the original's place wins.
        if (!positions.has(item.entry.id)) positions.set(item.entry.id, head);
        continue;
      }
      positions.set(item.entry.id, { kind: 'line', ordinal, lineOffset: item.lineOffset });
      out.set(item.entry.id, {
        ...item.entry,
        agentId,
        createdAt: item.createdAt,
        seq: fileKey(ordinal, item.lineOffset, item.block),
      });
    }
    for (const line of file.userLines()) {
      if (copied(ordinal, line.lineOffset)) {
        if (!positions.has(line.uuid)) positions.set(line.uuid, head);
        continue;
      }
      positions.set(line.uuid, { kind: 'line', ordinal, lineOffset: line.lineOffset });
      if (!userLines.has(line.uuid)) userLines.set(line.uuid, { ordinal, line });
    }
    for (const c of file.compactions()) {
      const id = `compacted:${c.uuid}` as EntryId;
      if (copied(ordinal, c.lineOffset)) {
        if (!positions.has(c.uuid)) positions.set(c.uuid, head);
        if (!positions.has(id)) positions.set(id, head);
        continue;
      }
      const base: Base = { kind: 'line', ordinal, lineOffset: c.lineOffset };
      positions.set(c.uuid, base);
      positions.set(id, base);
      out.set(id, {
        id,
        agentId,
        kind: 'notice',
        text: COMPACTED_TEXT,
        createdAt: c.createdAt,
        seq: fileKey(ordinal, c.lineOffset, 0),
      });
    }
  }

  const cuts = sources.cuts ?? [];
  /** A mark's band: one written with no session after a rewind waits in the band it continues in. */
  const bandOf = (mark: TranscriptMark): number => {
    if (mark.sessionOrdinal !== null) return mark.sessionOrdinal;
    const time = Date.parse(mark.entry.createdAt);
    return cuts.findLast((c) => Date.parse(c.at) <= time)?.untilOrdinal ?? 0;
  };

  // User messages found in a file take their line's key.
  const marksByLine = new Map<string, TranscriptMark[]>();
  const anchored: TranscriptMark[] = [];
  for (const mark of sources.marks) {
    const found = mark.claudeUuid !== null ? userLines.get(mark.claudeUuid) : undefined;
    if (mark.entry.kind === 'user_message' && found) {
      const list = marksByLine.get(found.line.uuid) ?? [];
      list.push(mark);
      marksByLine.set(found.line.uuid, list);
    } else {
      anchored.push(mark);
    }
  }
  for (const { ordinal, line } of userLines.values()) {
    const marks = (marksByLine.get(line.uuid) ?? []).toSorted(
      (a, b) => (a.blockIndex ?? 0) - (b.blockIndex ?? 0),
    );
    marks.forEach((mark, i) => {
      // A message runs from its block up to the next message's: its text, then any images.
      const block = mark.blockIndex ?? 0;
      const end = marks[i + 1]?.blockIndex ?? line.blocks.length;
      positions.set(mark.entry.id, { kind: 'line', ordinal, lineOffset: line.lineOffset });
      // A string line that carries several messages holds them joined: keep each mark's text.
      const fileText =
        mark.ownText === true || (line.isString && marks.length > 1)
          ? undefined
          : blocksText(line.blocks.slice(block, Math.max(end, block + 1)));
      out.set(mark.entry.id, {
        ...mark.entry,
        ...(mark.entry.kind === 'user_message' && fileText !== undefined ? { text: fileText } : {}),
        // The file has its line: the turn took it in, or it ran.
        ...(mark.entry.kind === 'user_message' && {
          inFile: true,
          ...(mark.entry.awaitingStep === true && { awaitingStep: false }),
        }),
        seq: fileKey(ordinal, line.lineOffset, block),
      });
    });
    if (line.isString && marks.length > 0) continue;
    const first = marks[0]?.blockIndex ?? line.blocks.length;
    for (const { block, end } of blockGroups(line.blocks.slice(0, first))) {
      const id = (block === 0 ? line.uuid : `${line.uuid}:${String(block)}`) as EntryId;
      out.set(id, {
        id,
        agentId,
        kind: 'user_message',
        text: blocksText(line.blocks.slice(block, end)),
        source: 'user',
        attachments: [],
        pickup: null,
        handoff: false,
        manualHandoff: false,
        midTurn: line.midTurn === true,
        inFile: true,
        createdAt: line.createdAt,
        seq: fileKey(ordinal, line.lineOffset, block),
      });
    }
  }

  // A legacy row with a mark's id is that mark rewritten by an earlier release's worker (a
  // permission decided after the prune moved the request): its fields are the newer ones. The
  // prune has reconciled user messages, which keep the mark's.
  const markIds = new Set(sources.marks.map((m) => m.entry.id as string));
  const rewrites = new Map<string, AgentEntry>();
  const unplaced = (rows: readonly AgentEntry[]): AgentEntry[] =>
    rows.filter((row) => {
      if (!markIds.has(row.id)) return !positions.has(row.id);
      rewrites.set(row.id, row);
      return false;
    });
  const withRewrite = (mark: TranscriptMark): AgentEntryDraft => {
    const row = rewrites.get(mark.entry.id);
    return row && mark.entry.kind !== 'user_message' ? row : mark.entry;
  };
  const legacy = unplaced(sources.legacy ?? []);
  const late = unplaced(sources.lateLegacy ?? []);
  for (const row of legacy) positions.set(row.id, { kind: 'legacy', seq: row.seq });

  const timelines = new Map<number, Timeline>();
  const timeline = (ordinal: number): Timeline => {
    const known = timelines.get(ordinal);
    if (known) return known;
    const items: { order: number; time: number; base: Base }[] = [];
    if (ordinal === 0) {
      for (const row of legacy) {
        const base: Base = { kind: 'legacy', seq: row.seq };
        items.push({ order: row.seq, time: Date.parse(row.createdAt), base });
      }
    }
    const file = sources.bands.find((b) => b.ordinal === ordinal)?.file;
    if (file) {
      const add = (x: { lineOffset: number; createdAt: string }): void => {
        if (copied(ordinal, x.lineOffset)) return;
        const base: Base = { kind: 'line', ordinal, lineOffset: x.lineOffset };
        items.push({ order: x.lineOffset, time: Date.parse(x.createdAt), base });
      };
      for (const item of file.entries()) add(item);
      for (const line of file.userLines()) add(line);
      for (const c of file.compactions()) add(c);
    }
    const made = timelineOf(items);
    timelines.set(ordinal, made);
    return made;
  };

  // Other marks follow their anchor, through other marks if need be, or else go by time.
  const markById = new Map(anchored.map((m) => [m.entry.id as string, m]));
  const resolved = new Map<string, Base>();
  /** Marks placed by time, directly or through the mark they follow. */
  const byTime = new Set<string>();
  const resolve = (mark: TranscriptMark, seen: Set<string>): Base => {
    const done = resolved.get(mark.entry.id);
    if (done) return done;
    let base: Base;
    const anchor = mark.afterEntryId;
    const ordinal = bandOf(mark);
    if (anchor === null) {
      base = { kind: 'head', ordinal };
    } else {
      const known = positions.get(anchor);
      const via = markById.get(anchor);
      if (known) {
        base = known;
      } else if (via && !seen.has(anchor)) {
        base = resolve(via, seen.add(mark.entry.id));
        if (byTime.has(anchor)) byTime.add(mark.entry.id);
      } else {
        const time = Date.parse(mark.entry.createdAt);
        base = lastBefore(timeline(ordinal), time) ?? { kind: 'head', ordinal };
        byTime.add(mark.entry.id);
      }
    }
    resolved.set(mark.entry.id, base);
    return base;
  };
  const liveSeq = new Map((sources.live ?? []).map((e) => [e.id as string, e.seq]));
  const groups = new Map<string, { base: Base; marks: TranscriptMark[] }>();
  for (const mark of anchored) {
    const base = resolve(mark, new Set());
    // A message still waiting for the turn's next step keeps the place it is shown at live.
    const awaiting = mark.entry.kind === 'user_message' && mark.entry.awaitingStep === true;
    const live = byTime.has(mark.entry.id) || awaiting ? liveSeq.get(mark.entry.id) : undefined;
    if (live !== undefined) {
      out.set(mark.entry.id, { ...withRewrite(mark), seq: live });
      continue;
    }
    const key = baseKey(base);
    const group = groups.get(key) ?? { base, marks: [] };
    group.marks.push(mark);
    groups.set(key, group);
  }
  for (const { base, marks } of groups.values()) {
    marks.sort((a, b) => a.seq - b.seq);
    marks.forEach((mark, rank) => {
      let seq: number;
      switch (base.kind) {
        case 'line':
          seq = base.ordinal * SPAN + base.lineOffset + MARK_GAP + rank;
          break;
        case 'legacy':
          seq = legacyKey(base.seq) + MARK_GAP + rank;
          break;
        case 'head':
          seq = headKey(base.ordinal, rank);
          break;
      }
      out.set(mark.entry.id, { ...withRewrite(mark), seq });
    });
  }

  for (const row of legacy) {
    if (!out.has(row.id)) out.set(row.id, { ...row, seq: legacyKey(row.seq) });
  }
  let lateSeq = 0;
  const lateOrder = late.toSorted(
    (a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt) || a.seq - b.seq,
  );
  for (const row of lateOrder) {
    if (out.has(row.id)) continue;
    lateSeq = nextProvisionalSeq(lateSeq, Date.parse(row.createdAt));
    out.set(row.id, { ...row, seq: lateSeq });
  }

  for (const entry of sources.live ?? []) {
    const known = out.get(entry.id);
    if (!known) {
      out.set(entry.id, entry);
    } else if (
      known.kind === 'tool_call' &&
      known.result === null &&
      entry.kind === 'tool_call' &&
      entry.result !== null
    ) {
      // The call is on disk but its result not yet.
      out.set(entry.id, { ...known, result: entry.result });
    }
  }

  const dropped = (seq: number): boolean =>
    cuts.some((c) => seq >= c.fromSeq && seq < bandHeadKey(c.untilOrdinal));
  return [...out.values()].filter((e) => !dropped(e.seq)).sort((a, b) => a.seq - b.seq);
}

/** The entries after `after`, at most `limit` of them; `entries` sorted by seq. */
export const entriesAfter = (
  entries: readonly AgentEntry[],
  after: number,
  limit: number,
): AgentEntry[] => {
  let lo = 0;
  let hi = entries.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if ((entries[mid]?.seq ?? Infinity) <= after) lo = mid + 1;
    else hi = mid;
  }
  return entries.slice(lo, lo + limit);
};

/** The entries whose seq differs from what was sent before, as `agent.rekeyed` carries them. */
export const changedSeqs = (
  previous: ReadonlyMap<string, number>,
  entries: readonly AgentEntry[],
): { id: EntryId; seq: number }[] =>
  entries.flatMap((e) => {
    const before = previous.get(e.id);
    return before !== undefined && before !== e.seq ? [{ id: e.id, seq: e.seq }] : [];
  });
