import type {
  AgentEntry,
  ConfigChange,
  AgentId,
  EntryId,
  ItemId,
  ItemKind,
  MessageAttachment,
  MessageId,
  MessageSource,
  OwnerQuote,
  SubagentStep,
  WorkflowProgress,
  Timestamp,
  ToolResult,
} from '@modelboard/shared';
import { isProvisionalSeq } from '@modelboard/shared';
import { boardWrite, type WrittenItem } from './boardWrites.ts';
import {
  isRoutedMessage,
  isStopHookFeedback,
  ownerQuoteNote,
  receivedText,
  routedSender,
  isTaskPacket,
  isTaskToolCall,
  packetBrief,
  type PacketBrief,
} from './protocol.ts';
import { summariseTools } from './toolSummary.ts';
import { WORKFLOW_TOOL } from './workflow.ts';
import type { RunChoice } from './runChoice.ts';

type EntryOf<K extends AgentEntry['kind']> = Extract<AgentEntry, { kind: K }>;
export type ToolCallEntry = EntryOf<'tool_call'>;
export type PermissionRequestEntry = EntryOf<'permission_request'>;

/** Text an agent is streaming into an entry that is not stored yet. */
export interface LiveDelta {
  readonly entryId: EntryId;
  readonly kind: 'text' | 'thinking';
  readonly text: string;
}

/** A message typed on this device that the server has not echoed back as an entry yet. */
export interface OutgoingMessage {
  readonly id: MessageId;
  readonly text: string;
  readonly createdAt: Timestamp;
  readonly attachments: readonly MessageAttachment[];
  /** `sent`: the api accepted it; the entry is on its way. */
  readonly state: 'sending' | 'sent' | 'failed';
  /** The chat this message picks up from, when it opens a new chat. */
  readonly pickedUpFrom?: PickedUpFrom;
  /** A handoff request: no text of its own, the server sends the handoff instruction. */
  readonly handoff?: boolean;
  /** The model and effort the owner chose with this message; its turn runs on them. */
  readonly run?: RunChoice;
}

/** The chat a message picked up from: its window, if it has one, and its title. */
export interface PickedUpFrom {
  readonly itemId: ItemId | null;
  readonly title: string;
}

export interface ToolStep {
  readonly kind: 'tool';
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
  readonly result: ToolResult | null;
  /** The tool call's id, which names its sub-agent run. */
  readonly toolUseId: string;
  /** Set on Agent calls: the sub-agent run's step line. */
  readonly subagent: SubagentStep | null;
  /** Set on a Workflow call whose run ended: its agents' final states. */
  readonly workflow: WorkflowProgress | null;
  /** Calls a subagent made inside this call. */
  readonly children: readonly ToolStep[];
}

export interface ThinkingStep {
  readonly kind: 'thinking';
  readonly id: string;
  readonly text: string;
}

export type Step = ToolStep | ThinkingStep;

/**
 * How a user message stands: `delivered`, `next_step` and `queued` are stored entries
 * (`next_step`: sent into the running turn, which reads it at its next step; `queued`: waits for
 * the running turn to end, so it runs next); the rest are still on this device.
 */
export type Delivery = 'delivered' | 'next_step' | 'queued' | OutgoingMessage['state'];

/**
 * A board item attached to a user message. Kind and title come from the host's snapshot; they
 * are null while the message is still on this device, and when the item was gone at send time.
 */
export interface AttachedItem {
  readonly itemId: ItemId;
  readonly kind: ItemKind | null;
  readonly title: string | null;
}

export type TranscriptGroup =
  | {
      readonly kind: 'user';
      readonly id: string;
      /** The entry's transcript position; null for a message the server has not echoed. */
      readonly seq: number | null;
      readonly text: string;
      /** When it was written. */
      readonly at: Timestamp;
      readonly attachments: readonly AttachedItem[];
      readonly source: MessageSource;
      readonly delivery: Delivery;
      /** Shown as a marker; the context the agent got with the message is not shown. */
      readonly pickedUpFrom: PickedUpFrom | null;
      /**
       * A handoff request, shown as a marker; the reply follows. `automatic`: the agent host
       * sent it by itself; `manual`: the user asked for it.
       */
      readonly handoff: 'automatic' | 'manual' | null;
      /** The task packet a session starts with, shown as its brief. */
      readonly packet: PacketBrief | null;
    }
  | {
      /** A message from another agent, or one the host routed from sub-tasks: shown folded. */
      readonly kind: 'received';
      readonly id: string;
      /** Without the markers that quote an agent's text. */
      readonly text: string;
      readonly source: Exclude<MessageSource, 'user'>;
      /** Who it is from when the text names it (a sub-task); else the source says. */
      readonly from: string | null;
      readonly at: Timestamp;
      readonly delivery: Delivery;
      /** A message the owner typed that the sender relays; `text` is the sender's note. */
      readonly ownerQuote: OwnerQuote | null;
    }
  | {
      readonly kind: 'text';
      readonly id: string;
      readonly text: string;
      readonly streaming: boolean;
      /** When it was written; null while it streams. */
      readonly at: Timestamp | null;
    }
  | {
      readonly kind: 'steps';
      /** The first entry's id, stable while the fold grows. */
      readonly id: string;
      readonly steps: readonly Step[];
      /** "Read 3 files, ran 2 commands", or "4 steps". */
      readonly label: string;
      /** Some tool call has no result yet. */
      readonly pending: boolean;
      /** Some tool call failed. */
      readonly failed: boolean;
    }
  | {
      /** A top-level Workflow call, where it ran in the turn, out of the steps fold. */
      readonly kind: 'workflow';
      readonly id: string;
      readonly step: ToolStep;
    }
  | { readonly kind: 'permission'; readonly id: string; readonly request: PermissionRequestEntry }
  | {
      /** Board items the turn created or changed, once each, after its reply. */
      readonly kind: 'written';
      readonly id: string;
      readonly items: readonly WrittenItem[];
    }
  | {
      readonly kind: 'notice';
      readonly id: string;
      readonly text: string;
      readonly tone: 'info' | 'error';
    }
  | {
      /** The model or effort changed. */
      readonly kind: 'config';
      readonly id: string;
      readonly change: ConfigChange;
      /** ISO time of the change. */
      readonly at: string;
    };

export interface TranscriptInput {
  readonly entries: readonly AgentEntry[];
  readonly delta?: LiveDelta | null;
  readonly outbox?: readonly OutgoingMessage[];
}

interface MutableToolStep {
  kind: 'tool';
  id: string;
  name: string;
  input: unknown;
  result: ToolResult | null;
  toolUseId: string;
  subagent: SubagentStep | null;
  workflow: WorkflowProgress | null;
  children: MutableToolStep[];
}

type MutableStep = MutableToolStep | ThinkingStep;

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

const foldLabel = (steps: readonly MutableStep[]): string => {
  const tools = steps.filter((s) => s.kind === 'tool');
  return summariseTools(tools.map((t) => t.name)) ?? plural(steps.length, 'step', 'steps');
};

const someTool = (steps: readonly MutableToolStep[], test: (s: MutableToolStep) => boolean) => {
  const visit = (list: readonly MutableToolStep[]): boolean =>
    list.some((s) => test(s) || visit(s.children));
  return visit(steps);
};

/**
 * Turns a transcript into what the chat shows: user bubbles, folded messages from other agents,
 * assistant text, and one fold per run of steps (thinking, tool calls with their subagent calls nested) between two texts.
 * A workflow the agent started stands alone where it ran, between the folds before and after it.
 * Permission requests, notices and failed turns stand alone; finished turns show nothing.
 * The board items a turn wrote with the board tools follow its reply, minus those it deleted.
 *
 * The host stores a message sent during a turn right away. One it sent into the turn
 * (`midTurn`) shows after the turn's output until the turn takes it in (`awaitingStep`), then
 * where the turn took it in, delivered. Any other waits for the turn to end: it shows after the
 * turn's output, marked queued until then. A message that went in one prompt with the one before
 * it (`joinsPrompt`) shows with that one. A message Claude's session file holds (`inFile`) has
 * gone in, so it shows where it is: a turn the session ran without Modelboard has no turn result.
 */
export const groupTranscript = ({
  entries,
  delta = null,
  outbox = [],
}: TranscriptInput): TranscriptGroup[] => {
  const groups: TranscriptGroup[] = [];
  const toolsById = new Map<string, MutableToolStep>();
  let fold: { id: string; steps: MutableStep[] } | null = null;
  let turnOpen = false;
  let held: EntryOf<'user_message'>[] = [];
  /** The last user message waits for its turn; one that joined its prompt waits with it. */
  let lastHeld = false;

  const folds: { index: number; id: string; steps: MutableStep[] }[] = [];
  let written: { id: string; items: Map<ItemId, WrittenItem> } | null = null;

  // Folds are finished after the loop: subagent calls may still join one after it closes.
  const closeFold = () => {
    if (!fold) return;
    folds.push({ index: groups.length, ...fold });
    groups.push({ kind: 'notice', id: fold.id, text: '', tone: 'info' });
    fold = null;
  };

  const flushWritten = () => {
    if (written && written.items.size > 0) {
      closeFold();
      groups.push({ kind: 'written', id: written.id, items: [...written.items.values()] });
    }
    written = null;
  };

  const noteWrite = (entry: ToolCallEntry) => {
    const write = boardWrite(entry);
    if (write?.type === 'deleted') {
      written?.items.delete(write.itemId);
    } else if (write) {
      written ??= { id: `${entry.id}:written`, items: new Map() };
      const before = written.items.get(write.item.itemId);
      written.items.set(write.item.itemId, {
        itemId: write.item.itemId,
        kind: write.item.kind ?? before?.kind ?? null,
        title: write.item.title ?? before?.title ?? null,
        taskId: write.item.taskId ?? before?.taskId ?? null,
      });
    }
  };

  const addStep = (id: string, step: MutableStep) => {
    fold ??= { id, steps: [] };
    fold.steps.push(step);
  };

  const pushUser = (entry: EntryOf<'user_message'>, delivery: Delivery) => {
    flushWritten();
    closeFold();
    const packet = isTaskPacket(entry.text) ? packetBrief(entry.text) : null;
    if (entry.source !== 'user' && packet === null && !entry.handoff) {
      const ownerQuote = ('peer' in entry.source ? undefined : entry.source.ownerQuote) ?? null;
      groups.push({
        kind: 'received',
        id: entry.id,
        text: ownerQuote ? ownerQuoteNote(entry.text) : receivedText(entry.text),
        source: entry.source,
        from: routedSender(entry.text),
        at: entry.createdAt,
        delivery,
        ownerQuote,
      });
      return;
    }
    // The owner's answer to an ask, routed back: nothing new to show.
    if (isRoutedMessage(entry.text)) return;
    groups.push({
      kind: 'user',
      id: entry.id,
      seq: entry.seq,
      text: entry.text,
      at: entry.createdAt,
      attachments: entry.attachments.map(({ itemId, item }) => ({
        itemId,
        kind: item?.kind ?? null,
        title: item?.title ?? null,
      })),
      source: entry.source,
      delivery,
      // A fork's first message carries a note, not a pickup.
      pickedUpFrom:
        entry.pickup && !entry.pickup.fork
          ? { itemId: entry.pickup.itemId, title: entry.pickup.title }
          : null,
      handoff: entry.handoff ? (entry.manualHandoff ? 'manual' : 'automatic') : null,
      packet,
    });
  };

  const endTurn = () => {
    turnOpen = false;
    lastHeld = false;
    if (held.length === 0) return;
    for (const message of held) pushUser(message, 'delivered');
    // A queued message runs next. One sent into the turn that it never took in runs next only
    // if the host moves it there; until then it opens no turn.
    turnOpen = held.some((m) => !(m.midTurn && m.awaitingStep === true));
    held = [];
  };

  for (const entry of entries) {
    switch (entry.kind) {
      case 'user_message': {
        // The Stop hook's feedback continues the turn it held, out of sight.
        if (isStopHookFeedback(entry.text, entry.source)) break;
        if (entry.joinsPrompt === true && !lastHeld) {
          // Part of the prompt that opened the running turn.
          pushUser(entry, 'delivered');
        } else if (
          turnOpen &&
          entry.inFile !== true &&
          (!entry.midTurn || entry.awaitingStep === true)
        ) {
          held.push(entry);
          lastHeld = true;
        } else {
          pushUser(entry, 'delivered');
          turnOpen = true;
          lastHeld = false;
        }
        break;
      }
      case 'assistant_text':
        closeFold();
        if (entry.text.trim() !== '') {
          groups.push({
            kind: 'text',
            id: entry.id,
            text: entry.text,
            streaming: false,
            at: entry.createdAt,
          });
        }
        break;
      case 'thinking':
        if (entry.text.trim() !== '') {
          addStep(entry.id, { kind: 'thinking', id: entry.id, text: entry.text });
        }
        break;
      case 'tool_call': {
        const step: MutableToolStep = {
          kind: 'tool',
          id: entry.id,
          name: entry.name,
          input: entry.input,
          result: entry.result,
          toolUseId: entry.toolUseId,
          subagent: entry.subagent,
          workflow: entry.workflow,
          children: [],
        };
        toolsById.set(entry.toolUseId, step);
        noteWrite(entry);
        const parent = entry.parentToolUseId ? toolsById.get(entry.parentToolUseId) : undefined;
        if (parent) {
          parent.children.push(step);
        } else if (!entry.parentToolUseId && isTaskToolCall(entry.name, entry.result)) {
          // Left out of the chat; the context rail shows what it produced.
        } else if (!entry.parentToolUseId && entry.name === WORKFLOW_TOOL) {
          closeFold();
          groups.push({ kind: 'workflow', id: entry.id, step });
        } else {
          addStep(entry.id, step);
        }
        break;
      }
      case 'permission_request':
        closeFold();
        groups.push({ kind: 'permission', id: entry.id, request: entry });
        break;
      case 'turn_result':
        flushWritten();
        if (entry.isError) {
          closeFold();
          groups.push({
            kind: 'notice',
            id: entry.id,
            text: entry.error ?? 'The turn failed.',
            tone: 'error',
          });
        }
        endTurn();
        break;
      case 'notice': {
        // The host stores the Stop hook's feedback as a notice; it continues the turn it held.
        if (isStopHookFeedback(entry.text, 'user')) break;
        flushWritten();
        closeFold();
        groups.push(
          entry.config
            ? { kind: 'config', id: entry.id, change: entry.config, at: entry.createdAt }
            : { kind: 'notice', id: entry.id, text: entry.text, tone: 'info' },
        );
        endTurn();
        break;
      }
    }
  }

  const stored = new Set<string>(entries.map((e) => e.id));
  if (delta?.kind === 'text' && delta.text.trim() !== '' && !stored.has(delta.entryId)) {
    closeFold();
    groups.push({
      kind: 'text',
      id: delta.entryId,
      text: delta.text,
      streaming: true,
      at: null,
    });
  }
  flushWritten();
  closeFold();
  for (const { index, id, steps } of folds) {
    const tools = steps.filter((s) => s.kind === 'tool');
    groups[index] = {
      kind: 'steps',
      id,
      steps,
      label: foldLabel(steps),
      pending: someTool(tools, (s) => s.result === null),
      failed: someTool(tools, (s) => s.result?.isError === true),
    };
  }
  for (const message of held) {
    pushUser(message, message.midTurn && message.awaitingStep === true ? 'next_step' : 'queued');
  }
  for (const message of outbox) {
    if (stored.has(message.id)) continue;
    groups.push({
      kind: 'user',
      id: message.id,
      seq: null,
      text: message.text,
      at: message.createdAt,
      attachments: message.attachments.map(({ itemId }) => ({ itemId, kind: null, title: null })),
      source: 'user',
      delivery: message.state,
      pickedUpFrom: message.pickedUpFrom ?? null,
      handoff: message.handoff === true ? 'manual' : null,
      packet: null,
    });
  }
  return groups;
};

/**
 * Who sent a message, as its bubble names them after "from": another agent here by its title,
 * one on another machine as "<title> on <machine>"; null for the user's own.
 */
export const messageSender = (
  source: MessageSource,
  agentTitle: (id: AgentId) => string | null,
): string | null => {
  if (source === 'user') return null;
  if (!('peer' in source)) return agentTitle(source.agentId) ?? 'another agent';
  const { title, machineName } = source.peer;
  return `${title === '' ? 'an agent' : title} on ${machineName === '' ? 'another computer' : machineName}`;
};

/** True while the agent waits on a permission request the user has not answered. */
export const hasPendingPermission = (entries: readonly AgentEntry[]): boolean =>
  entries.some((e) => e.kind === 'permission_request' && e.decision === 'pending');

/** True once the chat has a message, so a model or account change rereads the whole chat. */
export const hasTurns = (entries: readonly AgentEntry[]): boolean =>
  entries.some((e) => e.kind === 'user_message' || e.kind === 'turn_result');

/** Entries the host may still update in place: a call awaiting its result, an open request. */
export const isOpenEntry = (entry: AgentEntry): boolean =>
  (entry.kind === 'tool_call' && entry.result === null) ||
  (entry.kind === 'permission_request' && entry.decision === 'pending');

/** `list` with `incoming` added or replaced by id, in `seq` order. */
export const mergeEntries = (
  list: readonly AgentEntry[],
  incoming: readonly AgentEntry[],
): AgentEntry[] => {
  const byId = new Map(list.map((e) => [e.id, e]));
  for (const entry of incoming) {
    // A worker of an earlier release republishes placed entries with provisional seqs.
    const known = byId.get(entry.id);
    const keep = known && !isProvisionalSeq(known.seq) && isProvisionalSeq(entry.seq);
    byId.set(entry.id, keep ? { ...entry, seq: known.seq } : entry);
  }
  return [...byId.values()].sort((a, b) => a.seq - b.seq);
};

/**
 * The `after` cursor for a resync: the seq of the last final entry before the first entry that
 * may still change (open) or has a provisional seq, so no final entry that changed or was added
 * meanwhile lies above it; 0 when no final entry precedes it, the last seq when none is open or
 * provisional. Provisional seqs are above every final seq, so they are never the cursor.
 */
export const resyncCursor = (list: readonly AgentEntry[]): number => {
  let cursor = 0;
  for (const e of list) {
    if (isProvisionalSeq(e.seq)) return cursor;
    if (isOpenEntry(e)) return Math.min(cursor, e.seq - 1);
    cursor = e.seq;
  }
  return cursor;
};

/** `list` with the listed entries moved to their final seq, in `seq` order; unknown ids are ignored. */
export const rekeyEntries = (
  list: readonly AgentEntry[],
  seqs: readonly { id: string; seq: number }[],
): AgentEntry[] => {
  const byId = new Map(seqs.map((s) => [s.id, s.seq]));
  return list.map((e) => ({ ...e, seq: byId.get(e.id) ?? e.seq })).sort((a, b) => a.seq - b.seq);
};
