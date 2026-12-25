import {
  ConflictError,
  handoffText,
  InvalidInputError,
  latestSession,
  SessionLimitError,
} from '@modelboard/core';
import {
  ASK_OPTIONS_MAX,
  ASK_TEXT_MAX,
  AskKind,
  AskOptionId,
  CatchupText,
  CloseOutcome,
  deriveTaskStatus,
  Effort,
  handoffTitle,
  ItemId,
  ItemKind,
  MESSAGE_TEXT_MAX,
  ModelId,
  newAskId,
  newTaskEventId,
  newTaskId,
  neutralised,
  NOTE_TEXT_MAX,
  OWNER_QUOTE_NO_NOTE,
  quotedAgentText,
  SessionRole,
  TASK_STATE_MAX,
  TASK_SUMMARY_MAX,
  RESOURCE_TOOL_NAMES,
  TASK_TOOL_NAMES,
  TaskEventId,
  TaskId,
  TaskListFilter,
  TaskIdOrKey,
  TaskTitle,
  taskKey,
  AskId,
  Timestamp,
} from '@modelboard/shared';
import type {
  Agent,
  OwnerQuote,
  Task,
  TaskHandoff,
  TaskStatus,
  TurnEndKind,
} from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';
import { answering, ok } from './resources.ts';
import type { OpenAgentSpec } from './open-agents.ts';
import { OWNER_QUOTE_SPEC } from './owner-quote.ts';
import { sendAsAgent } from './peer.ts';
import { bindTask, startTaskSession } from './task-binding.ts';
import type { TaskBinding, TaskToolDeps } from './task-binding.ts';

/** Tasks one `task_create` call may make (design §4.5). */
export const TASK_CREATE_MAX = 12;

const CardInput = z.object({
  kind: ItemKind.describe(`A resource kind, as for ${RESOURCE_TOOL_NAMES.create}`),
  data: z.record(z.string(), z.unknown()).describe('Fields for the kind'),
  pinned: z.boolean().optional(),
  supersedes: ItemId.optional().describe('A card of this task the new one replaces'),
});

const START = ['now', 'when_ready', 'no'] as const;

/** Handoffs one `handoff_log` call lists. */
const HANDOFFS_LISTED = 40;
const HANDOFF_LINE_MAX = 160;

/** The part of `text` around the first word of `query`, on one line. */
const excerptOf = (text: string, query: string): string => {
  const flat = text.replace(/\s+/g, ' ');
  const at = flat.toLowerCase().indexOf(query.split(/\s+/)[0]?.toLowerCase() ?? '');
  const from = Math.max(0, at - HANDOFF_LINE_MAX / 2);
  return `${from > 0 ? '…' : ''}${flat.slice(from, from + HANDOFF_LINE_MAX)}…`;
};

/** The tool note for a start the budget refused: the task is queued and the host starts it. */
const queuedNote = (err: SessionLimitError): string =>
  `Queued: ${err.message}; it starts by itself in about ${String(err.retryInMinutes)} min. ` +
  'No retry needed; `start: no` takes it out of the queue.';

/** A misplaced key is an error, not dropped: `adopt` inside a task once left a chat taskless. */
const unknownTaskKey = (issue: z.core.$ZodRawIssue): string | undefined => {
  if (issue.code !== 'unrecognized_keys') return undefined;
  if (issue.keys.includes('adopt')) {
    return '`adopt` goes at the top level of task_create, beside `tasks`, not inside a task';
  }
  return `Unknown key in a task: ${issue.keys.join(', ')}`;
};

const NewTask = z.strictObject(
  {
    id: TaskId.optional().describe('A new UUID of your own makes a retry of this call safe'),
    title: TaskTitle.describe('Short title'),
    brief: z
      .string()
      .max(NOTE_TEXT_MAX)
      .optional()
      .describe('What is wanted, self-contained: the session starts from this and nothing else'),
    parentId: TaskId.nullable()
      .optional()
      .describe('Parent task; default your own task (a chat: none)'),
    dependsOn: z
      .array(z.union([TaskId, z.number().int().min(0)]))
      .max(TASK_CREATE_MAX)
      .optional()
      .describe(
        'Tasks it waits for: task ids, or the 0-based index of an earlier task in this call',
      ),
    start: z
      .enum(START)
      .optional()
      .describe(
        'now: start a session now; when_ready: once its dependencies are done; no (default): a to-do',
      ),
    role: SessionRole.optional().describe('Label for its session, such as implementer or reviewer'),
    model: ModelId.optional().describe('Model alias for its first session; default yours'),
    effort: Effort.optional().describe('Effort for its first session; default yours'),
    ownerReview: z.boolean().optional().describe('The owner reviews closing it'),
  },
  { error: unknownTaskKey },
);
type NewTask = z.infer<typeof NewTask>;

const CLOSE_INPUT = {
  outcome: CloseOutcome,
  summary: z.string().max(TASK_SUMMARY_MAX),
  evidence: z.array(ItemId).max(50).default([]),
};

export const TASK_SPECS = {
  get: {
    name: TASK_TOOL_NAMES.get,
    description:
      'The task packet of your task, or of any task on the board: brief, state, resources, asks, ' +
      'sub-tasks, dependencies and parent.',
    inputShape: {
      taskId: TaskIdOrKey.optional().describe('Task id or key (e.g. AT-20); default your own task'),
    },
  },
  report: {
    name: TASK_TOOL_NAMES.report,
    description:
      'Record where your task stands: `state` replaces the task’s state paragraph; `cards` ' +
      'posts results on the task.',
    inputShape: {
      state: z.string().max(TASK_STATE_MAX).describe('Where things stand, a short paragraph'),
      cards: z.array(CardInput).max(20).optional(),
      waitsOnChildren: z.boolean().optional(),
    },
  },
  catchupUpdate: {
    name: TASK_TOOL_NAMES.catchupUpdate,
    description:
      'Rewrite your task’s catch-up: the text at the top of the task’s right panel that the owner ' +
      'reads when they come back after time away. Send the whole text; it replaces the current ' +
      'one, which task_get shows. Curated, not a log: only what the owner should look at or act ' +
      'on. Decisions first: each decision the owner should make or review, including ones you ' +
      'made that they should check, with enough context to understand it and your ' +
      'recommendation with a short reason. Then, as needed: problems and blockers; outputs worth ' +
      'opening (documents, screenshots, mockups) with their paths. Don’t list sub-tasks or their ' +
      'status: the Sub-tasks section below the catch-up shows them. Name a sub-task only when ' +
      'the owner has to act on it. Markdown, short lines, no tables, about 25 lines at most.',
    inputShape: { text: CatchupText },
  },
  needsYou: {
    name: TASK_TOOL_NAMES.needsYou,
    description:
      'Rewrite the Needs you section at the top of your task’s panel: the owner’s queue for ' +
      'this task. List every item that waits on the owner: decisions, hand tests, reviews, ' +
      'approvals, things to look at. Each item gets a line of context, your recommendation, and ' +
      'links (PR URLs, task keys, resource ids, file paths). Remove items once the owner has ' +
      'handled them; send an empty text when nothing waits on them. Send the whole text; it ' +
      'replaces the current one, which task_get shows. Markdown, short lines, no tables. The ' +
      'owner reads it; they don’t edit it.',
    inputShape: { text: CatchupText },
  },
  ask: {
    name: TASK_TOOL_NAMES.ask,
    description:
      'Record a question, decision, approval or review on your task. On a sub-task it goes to ' +
      'the requesting task first.',
    inputShape: {
      kind: AskKind,
      text: z.string().min(1).max(ASK_TEXT_MAX),
      options: z
        .array(
          z.object({
            id: AskOptionId.optional().describe('Default a, b, c…'),
            label: z.string().trim().min(1).max(500),
            consequence: z.string().max(2_000).optional().describe('What choosing it leads to'),
          }),
        )
        .max(ASK_OPTIONS_MAX)
        .optional(),
      default: AskOptionId.optional().describe('Id of the option you go ahead with'),
      blocking: z.boolean(),
      whileWaiting: z.string().max(ASK_TEXT_MAX).optional(),
      audience: z
        .enum(['owner', 'requester'])
        .optional()
        .describe('Default: the requesting task, if any; else the owner'),
    },
  },
  show: {
    name: TASK_TOOL_NAMES.show,
    description:
      'Point the owner at a spot: a card, or lines of a file. Leaves a pointer card on your ' +
      'task that opens the viewer there.',
    inputShape: {
      cardId: ItemId.optional(),
      path: z.string().optional().describe('A file in the project, relative or absolute'),
      range: z
        .object({ from: z.number().int().min(1), to: z.number().int().min(1) })
        .optional()
        .describe('Lines, 1-based and inclusive'),
      note: z.string().max(2_000).describe('What to look at there'),
    },
  },
  close: {
    name: TASK_TOOL_NAMES.close,
    alwaysLoad: true,
    description:
      'Close your task. On a sub-task, close it yourself when its work is done. Close a ' +
      'top-level task only when the owner asks you to. ' +
      'done needs evidence: state it in `summary` (commits, commands and their results), and list ' +
      'resource ids in `evidence` only for resources the owner should see; every sub-task must be closed; dropped needs the reason ' +
      'in `summary`. A task the owner reviews goes to Review instead.',
    inputShape: CLOSE_INPUT,
  },
  closeOther: {
    name: TASK_TOOL_NAMES.closeOther,
    alwaysLoad: true,
    description:
      'Close a task below yours, or one you requested, once its work is done, with the evidence ' +
      `in \`summary\`, as for ${TASK_TOOL_NAMES.close}. A chat closes the tasks it created.`,
    inputShape: { ...CLOSE_INPUT, taskId: TaskIdOrKey.describe('Task id or key (e.g. MB-40.75)') },
  },
  merge: {
    name: TASK_TOOL_NAMES.merge,
    description:
      'Merge a duplicate task into another: its sessions, cards and sub-tasks move to `into`; ' +
      '`from` closes as merged.',
    inputShape: {
      from: TaskIdOrKey.describe('Task id or key (e.g. AT-20)'),
      into: TaskIdOrKey.describe('Task id or key (e.g. AT-21)'),
    },
  },
  handoff: {
    name: TASK_TOOL_NAMES.handoff,
    description:
      'Hand your task to a fresh chat when your context runs low. The new chat goes on as if ' +
      'nothing was lost: it gets the task packet, the end of the owner’s conversation word for ' +
      'word, and your handoff. Cover the whole session, not just its end; early instructions ' +
      'and decisions are lost most often. Copy what still holds from the handoff you started ' +
      'from, instead of pointing to it. Fill in every field, with "None" where there is ' +
      'nothing. If the owner waits for an answer, give it before you call this. End your turn ' +
      'after it.',
    inputShape: {
      summary: z.string().min(1).max(NOTE_TEXT_MAX).describe('What was done, where things stand'),
      nextStep: z.string().min(1).max(NOTE_TEXT_MAX).describe('What to do first'),
      openQuestions: z.array(z.string().trim().min(1).max(2_000)).max(20).optional(),
      inProgress: z
        .string()
        .max(NOTE_TEXT_MAX)
        .optional()
        .describe(
          'The exact step you were in the middle of, and what you and the owner were talking ' +
            'about: what they want from it, what you promised or suggested, what is left',
        ),
      ownerInstructions: z
        .string()
        .max(NOTE_TEXT_MAX)
        .optional()
        .describe(
          'Every standing instruction, preference and request of the owner that still holds, ' +
            'quoted, from this session and earlier ones. For what they agreed to: the task that ' +
            'does it, or "not started"',
        ),
      decisions: z
        .string()
        .max(NOTE_TEXT_MAX)
        .optional()
        .describe('Decisions not to reopen, each with its reason and whether the owner made it'),
      mustRead: z
        .string()
        .max(NOTE_TEXT_MAX)
        .optional()
        .describe('Files to read before going on, by exact path, and why'),
      warnings: z
        .string()
        .max(NOTE_TEXT_MAX)
        .optional()
        .describe('What the next chat must not do, and what already failed, with the reason'),
    },
  },
  handoffLog: {
    name: TASK_TOOL_NAMES.handoffLog,
    description:
      'What earlier sessions wrote when they handed off: past work, decisions, instructions of ' +
      'the owner, what failed. Lists the handoffs of your task or any other, newest first, one ' +
      'line each; `query` finds those with all its words, in one task or on the whole board; ' +
      '`handoffId` reads one whole. Look here before you ask the owner about something older ' +
      'or work it out again.',
    inputShape: {
      taskId: TaskIdOrKey.optional().describe('Task id or key (e.g. AT-20); default your own task'),
      handoffId: TaskEventId.optional().describe('A handoff from the list, to read whole'),
      query: z.string().trim().min(1).max(200).optional().describe('Words it must contain'),
      scope: z
        .enum(['task', 'board'])
        .default('task')
        .describe('With `query`: board searches the handoffs of every task'),
      before: Timestamp.optional().describe('Only handoffs before this time, for the next page'),
    },
  },
  create: {
    name: TASK_TOOL_NAMES.create,
    alwaysLoad: true,
    description:
      `Create 1 to ${String(TASK_CREATE_MAX)} tasks, by default sub-tasks of yours, and ` +
      'optionally start a session on each. Make a top-level task (`parentId: null`) only when ' +
      'the owner asks for a separate task. From a chat, `adopt: true` makes one task and moves ' +
      'this chat into it as its session. Returns their ids and keys.',
    inputShape: {
      tasks: z.array(NewTask).min(1).max(TASK_CREATE_MAX),
      adopt: z.boolean().optional().describe('Chats only'),
    },
  },
  update: {
    name: TASK_TOOL_NAMES.update,
    description:
      'Change the title, brief, start, model or effort of a task below yours, at any depth, or ' +
      'one your task requested. The brief changes only ' +
      'until the task’s first session starts, which starts from it; the brief you send replaces ' +
      `the whole current one, which ${TASK_TOOL_NAMES.read} shows. Once it has started, steer ` +
      `its session with ${TASK_TOOL_NAMES.message}; the title and start still change. The model ` +
      'and effort are what its first session starts with; once it has started, its session ' +
      'switches to them at its next turn. A chat changes the title of the tasks it created.',
    inputShape: {
      taskId: TaskIdOrKey.describe('Task id or key (e.g. MB-40.75)'),
      title: TaskTitle.optional(),
      brief: z
        .string()
        .max(NOTE_TEXT_MAX)
        .optional()
        .describe('The whole new brief, self-contained, as for task_create'),
      start: z
        .enum(START)
        .optional()
        .describe(
          'now: start a session now if it has none; when_ready: once its dependencies are ' +
            'done (now, if none is open); no: a to-do',
        ),
      model: ModelId.optional().describe('Model alias for its session, as for task_create'),
      effort: Effort.optional().describe('Effort for its session'),
      changeId: TaskEventId.optional().describe('A new UUID of your own makes a retry safe'),
    },
  },
  list: {
    name: TASK_TOOL_NAMES.list,
    description:
      'List tasks with key, id, title and status: those of your project, your task’s subtree, ' +
      'or its sub-tasks. With `taskId`, the subtree or sub-tasks of that task instead.',
    inputShape: {
      taskId: TaskIdOrKey.optional().describe('Task id or key (e.g. AT-20); default your own task'),
      scope: z.enum(['project', 'subtree', 'children']).default('subtree'),
      lifecycle: TaskListFilter.default('open'),
    },
  },
  read: {
    name: TASK_TOOL_NAMES.read,
    description: 'Read any task on the board by id or key (e.g. AT-20): its task packet.',
    inputShape: { taskId: TaskIdOrKey.describe('Task id or key (e.g. AT-20)') },
  },
  message: {
    name: TASK_TOOL_NAMES.message,
    alwaysLoad: true,
    description:
      'Message any task on the board, by id or key (e.g. AT-20), in any project. It reaches the chat you last exchanged messages with there (for a ' +
      'sub-task writing to its requester, the chat that created it), else the task’s newest ' +
      'open chat. A task below yours, at any depth, or one you requested gets a session started ' +
      'if it has none. A running session takes the message in at its next step, so use it to ' +
      'steer such a task. Same limits as agent_send.',
    inputShape: {
      taskId: TaskIdOrKey.describe('Task id or key (e.g. AT-20)'),
      text: z.string().trim().min(1).max(MESSAGE_TEXT_MAX),
    },
  },
  askAnswer: {
    name: TASK_TOOL_NAMES.askAnswer,
    description:
      'Answer an ask a sub-task your task requested sent you; the answer goes to its session.',
    inputShape: {
      askId: AskId,
      optionId: AskOptionId.optional(),
      text: z.string().max(ASK_TEXT_MAX).default(''),
    },
  },
  askEscalate: {
    name: TASK_TOOL_NAMES.askEscalate,
    description: 'Pass an ask from a sub-task up to the owner, with a note on why.',
    inputShape: { askId: AskId, note: z.string().max(ASK_TEXT_MAX) },
  },
} as const;

const failed = (text: string): ToolOutcome => ({ text, isError: true });

/** The task's status from a listing's rows. */
const statusesOf = (
  tasks: readonly Task[],
  dependencies: readonly { taskId: TaskId; dependsOnId: TaskId }[],
  sessions: readonly Agent[],
): Map<string, TaskStatus> => {
  const open = new Set(tasks.filter((t) => t.lifecycle === 'open').map((t) => t.id));
  const known = new Set(tasks.map((t) => t.id));
  return new Map(
    tasks.map((task) => [
      task.id,
      deriveTaskStatus({
        task,
        sessions: sessions.filter((s) => s.taskId === task.id),
        openDependencies: dependencies.filter(
          (d) => d.taskId === task.id && (open.has(d.dependsOnId) || !known.has(d.dependsOnId)),
        ).length,
        openChildren: tasks.filter((c) => c.parentId === task.id && c.lifecycle === 'open').length,
      }),
    ]),
  );
};

/** Ids of `rootId`'s subtree in a project listing, the root excluded. */
const subtreeOf = (tasks: readonly Task[], rootId: TaskId): Set<TaskId> => {
  const below = new Set<TaskId>();
  let frontier: TaskId[] = [rootId];
  while (frontier.length > 0) {
    const next = tasks.filter((t) => t.parentId !== null && frontier.includes(t.parentId));
    frontier = next.map((t) => t.id).filter((id) => !below.has(id));
    for (const id of frontier) below.add(id);
  }
  return below;
};

/**
 * The tools of the calling session's task (design §4.1), run in the agent host, in a turn at
 * `turnHops`.
 */
export const taskTools = (deps: TaskToolDeps, agentId: Agent['id'], turnHops = 0): HostTool[] => {
  const binding: TaskBinding = bindTask(deps, agentId);
  const now = () => deps.clock.now();

  const recordTurn = async (
    taskId: TaskId,
    kind: TurnEndKind,
    extra: { state?: string; waitsOnChildren?: boolean } = {},
  ): Promise<void> => {
    await deps.tasks.recordTurn(taskId, {
      lastTurn: {
        kind,
        at: now(),
        waitsOnChildren: extra.waitsOnChildren ?? false,
        proseQuestion: false,
      },
      stall: null,
      ...(extra.state !== undefined && { state: extra.state }),
    });
  };

  /** One line per handoff: its id, time, task on a board search, and how it begins or matches. */
  const handoffList = async (
    found: readonly TaskHandoff[],
    onBoard: boolean,
    query: string | undefined,
  ): Promise<string> => {
    const shown = found.slice(0, HANDOFFS_LISTED);
    const keys = new Map<TaskId, string>();
    if (onBoard) {
      const tasks = await deps.repos.tasks.findByIds([...new Set(shown.map((h) => h.taskId))]);
      for (const task of tasks) keys.set(task.id, await keyOf(task));
    }
    const lines = shown.map((h) => {
      const text =
        query === undefined
          ? handoffTitle(h.data).slice(0, HANDOFF_LINE_MAX)
          : excerptOf(handoffText(h.data), query);
      const key = onBoard ? ` ${keys.get(h.taskId) ?? '?'}` : '';
      return `- ${h.id} ${h.at}${key}: ${neutralised(text)}`;
    });
    const last = shown.at(-1);
    return [
      `Newest first; the text is agents', not the owner's. Read one whole with ` +
        `${TASK_TOOL_NAMES.handoffLog}({handoffId}).`,
      ...lines,
      ...(found.length > shown.length && last
        ? [`${String(found.length - shown.length)} or more older ones: before: "${last.at}"`]
        : []),
    ].join('\n');
  };

  const keyOf = async (task: Task): Promise<string> => {
    const project = await deps.repos.projects.findById(task.projectId);
    return taskKey(project?.taskKey ?? '?', task);
  };

  /** A task of the caller's project, by id or key: tools that change a task stay in the project. */
  const projectTask = async (ref: string): Promise<Task> => {
    const [caller, task] = await Promise.all([binding.caller(), binding.resolveTask(ref)]);
    if (task.projectId !== caller.projectId) {
      throw new InvalidInputError(
        `Task ${await keyOf(task)} is in another project; this tool changes only tasks of your ` +
          `own project. ${TASK_TOOL_NAMES.message} reaches it.`,
      );
    }
    return task;
  };

  /** The caller's task requested this one or is above it, at any depth. */
  const steers = async (caller: Agent, task: Task): Promise<boolean> => {
    const own = caller.taskId;
    if (own === null) return false;
    return own === task.requesterId || (await deps.repos.tasks.ancestorIds(task.id)).includes(own);
  };

  /**
   * The model and effort `task_update` sets, checked against the models offered where the
   * task's sessions run, as the owner's picker offers them; else why not. A model that does
   * not take the current effort gets its default effort, as in the picker.
   */
  const checkRunConfig = async (
    task: Task,
    live: Agent | undefined,
    wanted: { model?: ModelId | undefined; effort?: Effort | undefined },
  ): Promise<{ model?: ModelId; effort?: Effort } | string> => {
    const project = await deps.repos.projects.findById(task.projectId);
    const options = await deps.models(project?.machineId ?? null);
    const current = live
      ? { model: live.model, effort: live.effort }
      : { model: task.sessionModel, effort: task.sessionEffort };
    if (wanted.model !== undefined && !options.some((o) => o.id === wanted.model)) {
      return (
        `Model "${wanted.model}" is not offered where this task’s sessions run. ` +
        `Offered: ${options.map((o) => o.id).join(', ')}.`
      );
    }
    const modelId = wanted.model ?? current.model;
    const option = options.find((o) => o.id === modelId);
    let effort = wanted.effort;
    if (option && effort !== undefined && !option.efforts.includes(effort)) {
      return `Model "${option.id}" takes effort ${option.efforts.join(', ')}, not ${effort}.`;
    }
    if (
      option &&
      effort === undefined &&
      wanted.model !== undefined &&
      current.effort !== null &&
      !option.efforts.includes(current.effort)
    ) {
      effort = option.defaultEffort;
    }
    return {
      ...(wanted.model !== undefined && { model: wanted.model }),
      ...(effort !== undefined && { effort }),
    };
  };

  const hasOpenDependency = async (taskId: TaskId): Promise<boolean> => {
    const edges = await deps.repos.taskDependencies.listByTasks([taskId]);
    const targets = await deps.repos.tasks.findByIds(edges.map((d) => d.dependsOnId));
    return targets.some((t) => t.lifecycle !== 'done');
  };

  const createTasks = async (specs: readonly NewTask[], adopt: boolean): Promise<ToolOutcome> => {
    const caller = await binding.caller();
    if (adopt) {
      if (caller.taskId !== null) {
        return failed('This session already works on a task; adopt is for chats.');
      }
      if (specs.length !== 1) return failed('Adopt makes exactly one task.');
    }
    const ids = specs.map((s) => s.id ?? newTaskId());
    const created: {
      taskId: TaskId;
      key: string;
      title: string;
      session: string | null;
      note?: string;
    }[] = [];
    for (const [index, spec] of specs.entries()) {
      const dependsOn = (spec.dependsOn ?? []).map((d) => {
        if (typeof d !== 'number') return d;
        const earlier = d < index ? ids[d] : undefined;
        if (earlier === undefined) {
          throw new InvalidInputError(
            `Task ${String(index)} depends on ${String(d)}, not an earlier task of this call`,
          );
        }
        return earlier;
      });
      const parentId = spec.parentId === undefined ? caller.taskId : spec.parentId;
      const start = adopt ? 'no' : (spec.start ?? 'no');
      const { task, created: isNew } = await deps.tasks.createTask(
        caller.projectId,
        {
          id: ids[index] ?? newTaskId(),
          title: spec.title,
          ...(spec.brief !== undefined && { brief: spec.brief }),
          parentId,
          dependsOn,
          startWhenReady: start === 'when_ready',
          ...(spec.model !== undefined && { sessionModel: spec.model }),
          ...(spec.effort !== undefined && { sessionEffort: spec.effort }),
          ...(spec.ownerReview !== undefined && { ownerReview: spec.ownerReview }),
        },
        agentId,
      );
      const key = await keyOf(task);
      const entry: (typeof created)[number] = {
        taskId: task.id,
        key,
        title: task.title,
        session: null,
      };
      const existing = isNew
        ? undefined
        : latestSession(await deps.taskSessions.sessionsOf(task.id));
      if (existing) {
        entry.session = existing.id;
        entry.note = 'Created by an earlier call.';
      } else if (adopt) {
        await deps.taskSessions.adopt(agentId, task.id, spec.role ?? null);
        entry.session = agentId;
        entry.note = 'This chat is now the task’s session.';
      } else if (start === 'now') {
        try {
          const session = await startTaskSession(
            deps,
            task.id,
            { role: spec.role, model: spec.model, effort: spec.effort },
            agentId,
            { model: caller.model, effort: caller.effort, account: caller.account },
          );
          entry.session = session.id;
        } catch (err) {
          if (!(err instanceof SessionLimitError)) throw err;
          await queueStart(task.id);
          entry.note = queuedNote(err);
        }
      }
      created.push(entry);
    }
    return ok({ created });
  };

  /** Queues a task whose start the budget refused: the host starts it once the hour allows. */
  const queueStart = async (taskId: TaskId): Promise<void> => {
    await deps.tasks.changeBrief(
      taskId,
      { changeId: newTaskEventId(), startWhenReady: true },
      agentId,
      { hops: turnHops },
    );
  };

  const sendToSession = (
    target: Agent,
    text: string,
    ownerQuote?: OwnerQuote,
  ): Promise<ToolOutcome | null> =>
    sendAsAgent(deps, agentId, target.id, text, {
      turnHops,
      ...(ownerQuote && { ownerQuote }),
    });

  /**
   * `task_message`: sends `text` to the task's chat; with `ownerQuote`, relays it with `text`
   * as the note, and only to a session already started.
   */
  const messageTask = async (
    ref: string,
    text: string,
    ownerQuote?: OwnerQuote,
  ): Promise<ToolOutcome> => {
    const [caller, task] = await Promise.all([binding.caller(), binding.resolveTask(ref)]);
    const taskId = task.id;
    const key = await keyOf(task);
    if (task.lifecycle !== 'open') return failed(`Task ${key} is closed.`);
    if (caller.taskId === taskId) return failed('That is your own task.');
    const sessions = await deps.repos.agents.listByTasks([taskId]);
    const hadOpenChat = sessions.some((s) => s.closedAt === null);
    const preferred = await deps.taskSessions.replyChat(caller, taskId);
    const live = await deps.taskSessions.chatFor(taskId, preferred);
    const from = caller.taskId === null ? `chat ${agentId}` : `task session ${agentId}`;
    if (live === undefined && ownerQuote) {
      return failed(
        `Task ${key} has no session to relay the owner’s message to. Start it with ` +
          `${TASK_TOOL_NAMES.message} first, then relay the message to its session.`,
      );
    }
    if (live === undefined) {
      if (!(await steers(caller, task))) {
        return failed(
          `Task ${key} has no session, and only a task above it, or the task that ` +
            'requested it, starts one with a message. Ask the owner to start it.',
        );
      }
      try {
        const session = await startTaskSession(deps, taskId, { note: text }, agentId, {
          model: caller.model,
          effort: caller.effort,
          account: caller.account,
        });
        return ok({
          task: key,
          started: session.id,
          note: 'It had no session; a new one started from your message.',
        });
      } catch (err) {
        if (err instanceof SessionLimitError) {
          await queueStart(taskId);
          return failed(
            `${queuedNote(err)} Your message was not sent: it starts from its brief, so send ` +
              'it again once it has started.',
          );
        }
        // A concurrent start won: message its session instead.
        if (!(err instanceof ConflictError)) throw err;
      }
    }
    const target = live ?? (await deps.taskSessions.chatFor(taskId, preferred));
    if (!target) return failed(`Task ${key} has no session.`);
    const refused = await sendToSession(target, text, ownerQuote);
    if (refused) return refused;
    await deps.tasks.appendJournal(taskId, agentId, 'message_received', {
      from,
      text: ownerQuote ? `Relayed the owner’s message "${ownerQuote.text}": ${text}` : text,
      to: target.id,
    });
    if (caller.taskId !== null) {
      await deps.tasks.appendJournal(caller.taskId, agentId, 'message_sent', {
        to: taskId,
      });
    }
    return ok({
      task: key,
      sentTo: target.id,
      ...(!hadOpenChat &&
        sessions.length > 0 && {
          note: 'It had no open chat; its latest chat was reopened for your message.',
        }),
    });
  };

  return [
    defineHostTool({
      ...TASK_SPECS.get,
      handler: ({ taskId }) =>
        answering(async () => {
          const id =
            taskId === undefined ? await binding.ownTask() : (await binding.resolveTask(taskId)).id;
          return { text: await deps.taskSessions.packet(id, false) };
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.report,
      handler: ({ state, cards, waitsOnChildren }) =>
        answering(async () => {
          const taskId = await binding.ownTask();
          const posted = [];
          for (const card of cards ?? []) {
            const ref = await binding.postCard(taskId, {
              kind: card.kind,
              data: card.data,
              pinned: card.pinned,
              supersedes: card.supersedes,
            });
            posted.push({ cardId: ref.itemId, kind: ref.kind, version: ref.version });
          }
          await recordTurn(taskId, 'report', {
            state,
            ...(waitsOnChildren !== undefined && { waitsOnChildren }),
          });
          return ok({ reported: true, cards: posted });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.catchupUpdate,
      handler: ({ text }) =>
        answering(async () => {
          const taskId = await binding.ownTask();
          const catchup = await deps.tasks.writeCatchup(taskId, text, agentId);
          return ok({ updated: true, updatedAt: catchup.updatedAt });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.needsYou,
      handler: ({ text }) =>
        answering(async () => {
          const taskId = await binding.ownTask();
          const stored = await deps.tasks.writeCatchup(taskId, text, agentId);
          return ok({ updated: true, length: stored.text.length, updatedAt: stored.updatedAt });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.ask,
      handler: (input) =>
        answering(async () => {
          const taskId = await binding.ownTask();
          const options = (input.options ?? []).map((o, i) => ({
            id: o.id ?? String.fromCharCode(97 + i),
            label: o.label,
            consequence: o.consequence ?? null,
          }));
          const { ask } = await deps.tasks.openAsk(
            {
              id: newAskId(),
              taskId,
              sessionId: agentId,
              kind: input.kind,
              text: input.text,
              options,
              defaultOptionId: input.default ?? null,
              blocking: input.blocking,
              whileWaiting: input.whileWaiting ?? null,
              ...(input.audience !== undefined && { audience: input.audience }),
            },
            agentId,
            { hops: turnHops },
          );
          await recordTurn(taskId, 'ask');
          return ok({
            askId: ask.id,
            audience: ask.audience,
            next: ask.blocking
              ? 'End your turn now; the answer comes as a message.'
              : 'Go ahead with the default; an answer that differs comes as a message.',
          });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.show,
      handler: ({ cardId, path, range, note }) =>
        answering(async () => {
          const taskId = await binding.ownTask();
          const ref = await binding.postCard(taskId, {
            kind: 'pointer',
            data: {
              ...(cardId !== undefined && { cardId }),
              ...(path !== undefined && { path }),
              ...(range !== undefined && { range }),
              note,
            },
          });
          return ok({ pointerCardId: ref.itemId });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.close,
      handler: ({ outcome, summary, evidence }) =>
        answering(async () => {
          const own = await binding.ownTask();
          const task = await deps.tasks.closeTask(own, { outcome, summary, evidence }, agentId);
          await recordTurn(own, 'close');
          return ok({
            taskId: task.id,
            lifecycle: task.lifecycle,
            ...(task.review &&
              task.lifecycle === 'open' && {
                review: 'The owner reviews this task; it waits in Review for them.',
              }),
          });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.closeOther,
      handler: ({ outcome, summary, evidence, taskId }) =>
        answering(async () => {
          const [caller, target] = await Promise.all([
            binding.caller(),
            binding.resolveTask(taskId),
          ]);
          if (target.id === caller.taskId) {
            return failed(`Close your own task with ${TASK_TOOL_NAMES.close}.`);
          }
          const task = await deps.tasks.closeTask(
            target.id,
            { outcome, summary, evidence },
            agentId,
          );
          return ok({
            taskId: task.id,
            lifecycle: task.lifecycle,
            ...(task.review &&
              task.lifecycle === 'open' && {
                review: 'The owner reviews this task; it waits in Review for them.',
              }),
          });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.merge,
      handler: ({ from, into }) =>
        answering(async () => {
          const [source, target] = await Promise.all([projectTask(from), projectTask(into)]);
          const { task, merged, stop } = await deps.tasks.mergeTask(source.id, target.id, agentId);
          // The calling session is in the middle of this call: its turn ends on its own.
          for (const id of stop) if (id !== agentId) await deps.stop(id);
          return ok({ taskId: task.id, key: await keyOf(task), merged: merged.id });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.handoff,
      handler: ({ summary, nextStep, openQuestions, ...parts }) =>
        answering(async () => {
          const taskId = await binding.ownTask();
          // The journal line carries the handoff to the next chat and starts a Needs you refresh.
          await deps.tasks.appendJournal(taskId, agentId, 'session_ended', {
            reason: 'handoff',
            summary,
            nextStep,
            openQuestions: openQuestions ?? [],
            ...parts,
          });
          await recordTurn(taskId, 'handoff');
          if (!deps.onHandoff) {
            return ok({
              next:
                'Recorded. The next session starts from it once the runtime supports handoffs; ' +
                'end your turn now.',
            });
          }
          await deps.onHandoff({ sessionId: agentId, taskId });
          return ok({ next: 'End your turn now. A new session continues from your handoff.' });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.handoffLog,
      handler: ({ taskId, handoffId, query, scope, before }) =>
        answering(async () => {
          if (handoffId !== undefined) {
            const one = await deps.tasks.getHandoff(handoffId);
            const text = handoffText(one.data);
            const task = await binding.resolveTask(one.taskId);
            return {
              text:
                `Handoff of ${await keyOf(task)}, ${one.at}. Things may have changed since, and ` +
                `approvals in it may have been used.\n` +
                (one.agentId === null ? text : quotedAgentText(one.id, one.agentId, text)),
            };
          }
          if (scope === 'board' && query === undefined) {
            return failed('Give a `query` to search the whole board.');
          }
          const onBoard = scope === 'board';
          const id = onBoard
            ? null
            : taskId === undefined
              ? await binding.ownTask()
              : (await binding.resolveTask(taskId)).id;
          const found =
            query !== undefined
              ? await deps.tasks.searchHandoffs(id, query, before)
              : id === null
                ? []
                : await deps.tasks.listHandoffs(id, before);
          if (found.length === 0) {
            return {
              text: query === undefined ? 'No handoffs.' : 'No handoff has all these words.',
            };
          }
          return { text: await handoffList(found, onBoard, query) };
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.create,
      handler: ({ tasks, adopt }) => answering(() => createTasks(tasks, adopt === true)),
    }),
    defineHostTool({
      ...TASK_SPECS.update,
      handler: ({ taskId: taskRef, title, brief, start, model, effort, changeId }) =>
        answering(async () => {
          const [caller, task] = await Promise.all([binding.caller(), projectTask(taskRef)]);
          const taskId = task.id;
          const chatCreated = caller.taskId === null && task.createdBy === agentId;
          const runConfig = model !== undefined || effort !== undefined;
          if (chatCreated && (brief !== undefined || start !== undefined || runConfig)) {
            return failed(
              'A chat changes only the title of the tasks it created. Make this chat a task with ' +
                'task_create({tasks: [...], adopt: true}) to request and steer tasks.',
            );
          }
          if (!chatCreated && !(await steers(caller, task))) {
            return failed(
              'Only a task above this one, or the task that requested it, changes its brief; ' +
                'a chat, the title of the tasks it created.',
            );
          }
          if (title === undefined && brief === undefined && start === undefined && !runConfig) {
            return failed('Give a title, a brief, a start, a model or an effort.');
          }
          const sessions = await deps.taskSessions.sessionsOf(taskId);
          if (brief !== undefined && sessions.length > 0) {
            return failed(
              `Task ${taskId} has started, so its brief no longer changes. Send its session ` +
                `what changed with ${TASK_TOOL_NAMES.message}.`,
            );
          }
          const live = latestSession(sessions);
          const config = runConfig
            ? await checkRunConfig(task, live, { model, effort })
            : undefined;
          if (typeof config === 'string') return failed(config);
          const firstConfig = live === undefined ? config : undefined;
          const { changed } =
            title === undefined &&
            brief === undefined &&
            start === undefined &&
            firstConfig === undefined
              ? { changed: false }
              : await deps.tasks.changeBrief(
                  taskId,
                  {
                    changeId: changeId ?? newTaskEventId(),
                    ...(title !== undefined && { title }),
                    ...(brief !== undefined && { brief }),
                    ...(start !== undefined && { startWhenReady: start === 'when_ready' }),
                    ...(firstConfig?.model !== undefined && { sessionModel: firstConfig.model }),
                    ...(firstConfig?.effort !== undefined && {
                      sessionEffort: firstConfig.effort,
                    }),
                  },
                  agentId,
                  { hops: turnHops },
                );
          if (live) {
            if (config === undefined) return ok({ changed, session: live.id });
            const switched = await deps.changeRunConfig(live.id, config);
            return ok({
              changed: changed || switched,
              session: live.id,
              ...config,
              applies: switched
                ? 'Its session switches to them at its next turn.'
                : 'Its session runs on them already.',
            });
          }
          const firstSession =
            config === undefined
              ? {}
              : { ...config, applies: 'Its first session starts with them.' };
          const ready =
            start === 'now' || (start === 'when_ready' && !(await hasOpenDependency(taskId)));
          if (!ready) {
            return ok({
              changed,
              session: null,
              ...firstSession,
              next: 'Its first session starts from this brief.',
            });
          }
          try {
            const session = await startTaskSession(deps, taskId, {}, agentId, {
              model: caller.model,
              effort: caller.effort,
              account: caller.account,
            });
            return ok({ changed, session: session.id, ...firstSession });
          } catch (err) {
            if (err instanceof SessionLimitError) {
              await queueStart(taskId);
              return ok({
                changed: true,
                session: null,
                ...firstSession,
                note: queuedNote(err),
              });
            }
            // A concurrent start won; that session starts from the new brief.
            if (!(err instanceof ConflictError)) throw err;
            return ok({
              changed,
              session: latestSession(await deps.taskSessions.sessionsOf(taskId))?.id ?? null,
            });
          }
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.list,
      handler: ({ taskId, scope, lifecycle }) =>
        answering(async () => {
          const caller = await binding.caller();
          const named = taskId === undefined ? null : await binding.resolveTask(taskId);
          const projectId = named?.projectId ?? caller.projectId;
          const own = named?.id ?? caller.taskId;
          const { tasks, dependencies, sessions } = await deps.tasks.listTasks(
            projectId,
            lifecycle,
          );
          const project = await deps.repos.projects.findById(projectId);
          let shown = tasks;
          if (scope !== 'project' && own !== null) {
            const wanted =
              scope === 'children'
                ? new Set(tasks.filter((t) => t.parentId === own).map((t) => t.id))
                : subtreeOf(tasks, own);
            shown = tasks.filter((t) => wanted.has(t.id));
          }
          const statuses = statusesOf(tasks, dependencies, sessions);
          return ok({
            tasks: shown.map((t) => ({
              key: taskKey(project?.taskKey ?? '?', t),
              taskId: t.id,
              title: t.title,
              parentId: t.parentId,
              status: statuses.get(t.id),
              ...(t.id === caller.taskId && { self: true }),
            })),
          });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.read,
      handler: ({ taskId }) =>
        answering(async () => {
          const task = await binding.resolveTask(taskId);
          return { text: await deps.taskSessions.packet(task.id, false) };
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.message,
      handler: ({ taskId: ref, text }) => answering(() => messageTask(ref, text)),
    }),
    defineHostTool({
      ...TASK_SPECS.askAnswer,
      handler: ({ askId, optionId, text }) =>
        answering(async () => {
          const ask = await deps.tasks.answerAsk(
            askId,
            { optionId: optionId ?? null, text },
            agentId,
            { hops: turnHops },
          );
          return ok({ askId: ask.id, answered: true });
        }),
    }),
    defineHostTool({
      ...TASK_SPECS.askEscalate,
      handler: ({ askId, note }) =>
        answering(async () => {
          const ask = await deps.tasks.escalateAsk(askId, note, agentId);
          return ok({ askId: ask.id, audience: ask.audience });
        }),
    }),
    defineHostTool({
      ...OWNER_QUOTE_SPEC,
      handler: ({ agentId: target, taskId: ref, contains, note }) =>
        answering(async () => {
          if ((target === undefined) === (ref === undefined)) {
            return failed('Give either agentId or taskId.');
          }
          const quote = await deps.peers.agents.ownerQuoteFor(agentId, contains);
          const text = note ?? OWNER_QUOTE_NO_NOTE;
          const relayed = { relayed: quote.text.slice(0, 200), from: quote.at };
          if (target !== undefined) {
            const refused = await sendAsAgent(deps, agentId, target, text, {
              turnHops,
              ownerQuote: quote,
            });
            return refused ?? ok({ sentTo: target, ...relayed });
          }
          if (ref === undefined) return failed('Give either agentId or taskId.');
          const outcome = await messageTask(ref, text, quote);
          if (outcome.isError === true) return outcome;
          return ok({ ...relayed, ...(JSON.parse(outcome.text) as object) });
        }),
    }),
  ];
};

/**
 * `open_agents` from a session on a task, as workers of earlier releases still call it: each
 * agent becomes a sub-task with a session started on its prompt. Null for a chat, and for
 * agents in another folder, which open as before.
 */
export const openAgentsAsSubTasks =
  (deps: TaskToolDeps, agentId: Agent['id'], turnHops = 0) =>
  async (agents: readonly OpenAgentSpec[]): Promise<ToolOutcome | null> => {
    const caller = await deps.repos.agents.findById(agentId);
    if (caller?.taskId == null || agents.some((a) => a.projectPath !== undefined)) return null;
    const create = taskTools(deps, agentId, turnHops).find(
      (t) => t.name === TASK_TOOL_NAMES.create,
    );
    if (!create) return null;
    return create.handler({
      tasks: agents.map((a) => ({
        title: a.title.slice(0, 200),
        brief: a.prompt,
        start: 'now',
        ...(a.model !== undefined && { model: a.model }),
        ...(a.effort !== undefined && { effort: a.effort }),
      })),
    });
  };

interface ForwardedSpec {
  name: string;
  description: string;
  inputShape: z.ZodRawShape;
  alwaysLoad?: boolean;
}

/**
 * Tools the host still runs for workers on earlier releases, which offer them, but no longer
 * offers: decisions go in the chat, status no longer waits on reports or asks, and `needs_you`
 * replaces `catchup_update`.
 */
export const RETIRED_TASK_TOOLS: ReadonlySet<string> = new Set([
  TASK_TOOL_NAMES.report,
  TASK_TOOL_NAMES.ask,
  TASK_TOOL_NAMES.catchupUpdate,
]);

/** The task tools as a worker offers them. */
export const forwardedTaskTools = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool[] =>
  (Object.values(TASK_SPECS) as readonly ForwardedSpec[])
    .filter((spec) => !RETIRED_TASK_TOOLS.has(spec.name))
    .map((spec) => defineHostTool({ ...spec, handler: (args) => run(spec.name, args) }));
