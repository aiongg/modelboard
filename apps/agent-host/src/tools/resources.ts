import {
  DomainError,
  kindHandler,
  notesTaskId,
  StaleVersionError,
  TEXT_EDITS_MAX,
  TextEdit,
} from '@modelboard/core';
import type { BoardItemRef, BoardOperations, BoardUpdateInput, ItemScope } from '@modelboard/core';
import {
  ITEM_KINDS,
  ItemId,
  ItemKind,
  RESOURCE_TOOL_NAMES,
  TaskId,
  TaskIdOrKey,
} from '@modelboard/shared';
import type { AgentId } from '@modelboard/shared';
import { z } from 'zod';
import { defineHostTool } from '../runtime/agent-runtime.ts';
import type { HostTool, ToolOutcome } from '../runtime/agent-runtime.ts';
import type { TaskBinding } from './task-binding.ts';

const handlers = ITEM_KINDS.map(kindHandler);

/** `name (optional): description` for each field of a kind's input schema but deprecated ones. */
const fieldDocs = (schema: z.ZodObject): string =>
  Object.entries(schema.shape as Record<string, z.ZodType>)
    .flatMap(([name, field]) => {
      const optional = field.safeParse(undefined).success ? ' (optional)' : '';
      // `.partial()` wraps described fields in an undescribed optional.
      const inner = field instanceof z.ZodOptional ? (field.unwrap() as z.ZodType) : field;
      if (field.meta()?.deprecated === true || inner.meta()?.deprecated === true) return [];
      return [`${name}${optional}: ${field.description ?? inner.description ?? ''}`];
    })
    .join('; ');

const kindDocs = handlers.map((h) => `${h.kind}: ${h.description}`).join('; ');

export const creatable = handlers.flatMap((h) => (h.create ? [h.kind] : []));
/** Kinds agents post with `resource_create`; handoff and pointer cards come from their tools. */
const postable = (kind: ItemKind): boolean => kind !== 'handoff' && kind !== 'pointer';
/** Create fields of the kinds `keep` accepts, for tool descriptions. */
const createDocsFor = (keep: (kind: ItemKind) => boolean): string =>
  handlers
    .flatMap((h) =>
      h.create && keep(h.kind) ? [`${h.kind} { ${fieldDocs(h.create.input)} }`] : [],
    )
    .join('; ');
const updateDocs = handlers
  .flatMap((h) => (h.updateData ? [`${h.kind} { ${fieldDocs(h.updateData)} }`] : []))
  .join('; ');
const details = handlers.flatMap((h) =>
  Object.entries(h.readDetails).map(([name, doc]) => ({ kind: h.kind, name, doc })),
);
export const DetailName = z.enum(details.map((d) => d.name) as [string, ...string[]]);
const detailDocs = details.map((d) => `"${d.name}" (${d.kind}) ${d.doc}`).join('; ');

export const ok = (value: unknown): ToolOutcome => ({ text: JSON.stringify(value) });

/** Domain errors become tool errors the agent can act on; anything else is the host's fault. */
export const answering = async (work: () => Promise<ToolOutcome>): Promise<ToolOutcome> => {
  try {
    return await work();
  } catch (err) {
    if (err instanceof DomainError) return { text: err.message, isError: true };
    throw err;
  }
};

/**
 * Applies a change; when someone changed the item since the caller's version, answers with the
 * current content instead.
 */
export const updateOrStale = async (
  board: BoardOperations,
  agentId: AgentId,
  itemId: ItemId,
  input: BoardUpdateInput,
  scope: ItemScope,
  shown: (value: BoardItemRef) => object = (value) => value,
): Promise<ToolOutcome> => {
  try {
    return ok(shown(await board.update(agentId, itemId, input, scope)));
  } catch (err) {
    if (!(err instanceof StaleVersionError)) throw err;
    const current = shown(await board.read(agentId, itemId, undefined, scope));
    return {
      text:
        'Not written: it changed since your version. Merge your change into the current ' +
        `content and update again with its version. Current: ${JSON.stringify(current)}`,
      isError: true,
    };
  }
};

/** An item as the resource tools show it: its id is `resourceId`. */
const asResource = <T extends { itemId: ItemId }>({ itemId, ...rest }: T) => ({
  resourceId: itemId,
  ...rest,
});

const PROJECT = 'project';

/** The id a task id or key names; an id passes as is, since a project's Notes to-do has no row. */
const taskIdOf = async (binding: TaskBinding, ref: string): Promise<TaskId> => {
  const id = TaskId.safeParse(ref);
  return id.success ? id.data : (await binding.resolveTask(ref)).id;
};

export const RESOURCE_SPECS = {
  list: {
    name: RESOURCE_TOOL_NAMES.list,
    description:
      'List resources: resourceId, kind, version, taskId and a one-line summary, oldest first. ' +
      'Default your task’s resources (in a chat, the project’s "Notes" to-do); `scope` lists ' +
      `another task of your project (by id or key), or "${PROJECT}" every task's. Kinds: ${kindDocs}.`,
    inputShape: {
      scope: z
        .union([z.literal(PROJECT), TaskIdOrKey])
        .optional()
        .describe(
          `A task of your project (id or key, e.g. AT-20), or "${PROJECT}"; default your task`,
        ),
      kinds: z.array(ItemKind).optional().describe('Only these kinds; default all'),
    },
  },
  read: {
    name: RESOURCE_TOOL_NAMES.read,
    description:
      'Read one resource of your project: its content and version. Pass the version to ' +
      `${RESOURCE_TOOL_NAMES.update} when you change its data. Details: ${detailDocs}.`,
    inputShape: {
      resourceId: ItemId,
      detail: DetailName.optional().describe('Include more than the default content'),
    },
  },
  create: {
    name: RESOURCE_TOOL_NAMES.create,
    alwaysLoad: true,
    description:
      'Add a resource to your task (in a chat, to the project’s "Notes" to-do): something ' +
      'the owner should see or keep (note, finding, test result, diff, image, mockup, link, file…), shown in ' +
      'the task’s Resources. Working material for yourself or other agents goes in `.thoughts/` files, not here. Change a note you keep with ' +
      `${RESOURCE_TOOL_NAMES.update} rather than adding a new one. A long document (report, research, spec) ` +
      "goes in a file in the project's `.thoughts/` folder, added as a file resource, not as a " +
      'note; so does any other file you wrote that the owner should see. `supersedes` ' +
      'replaces an older resource of the same task with this newer version. ' +
      `Data by kind: ${createDocsFor(postable)}. Returns the resourceId, version and taskId.`,
    inputShape: {
      kind: z.enum(creatable.filter(postable) as [ItemKind, ...ItemKind[]]),
      data: z.record(z.string(), z.unknown()).describe('Fields for the kind, as listed above'),
      taskId: TaskIdOrKey.optional().describe(
        'A task of your project, by id or key (e.g. AT-20); default your own task',
      ),
      pinned: z.boolean().optional().describe('Show it first among the task’s resources'),
      supersedes: ItemId.optional().describe('The resource this one replaces'),
    },
  },
  update: {
    name: RESOURCE_TOOL_NAMES.update,
    description:
      'Change a resource of your project, such as ticking a step in a checklist note ' +
      '(`- [ ]` to `- [x]`). ' +
      '`data` fields replace the resource’s fields (a note’s text is replaced whole) and need ' +
      'the `version` from your last read, create or update; a note also takes find-and-replace ' +
      '`edits`. If the owner or another agent changed it since, nothing is written and you get ' +
      'the current content and version: merge your change into it and try again. Editable ' +
      `data by kind: ${updateDocs}. Returns the new version (and the text length after edits).`,
    inputShape: {
      resourceId: ItemId,
      version: z.string().optional().describe('Version the data change is based on'),
      data: z.record(z.string(), z.unknown()).optional(),
      edits: z.array(TextEdit).min(1).max(TEXT_EDITS_MAX).optional(),
    },
  },
  delete: {
    name: RESOURCE_TOOL_NAMES.delete,
    description:
      'Remove a resource that is wrong or no longer useful. Prefer superseding a result.',
    inputShape: { resourceId: ItemId },
  },
} as const;

/**
 * The resource tools for one agent, run where the agent host's use cases are. Reads reach the
 * whole project; writes go where `binding.mayWriteResources` allows.
 */
export const resourceTools = (board: BoardOperations, binding: TaskBinding): HostTool[] => {
  const agentId: AgentId = binding.agentId;
  return [
    defineHostTool({
      ...RESOURCE_SPECS.list,
      handler: ({ scope, kinds }) =>
        answering(async () => {
          const keep = (item: { kind: ItemKind }) => kinds?.includes(item.kind) ?? true;
          if (scope === PROJECT) {
            const { project, items } = await board.list(agentId, { kinds });
            return ok({ project, resources: items.map(asResource) });
          }
          // A chat lists the Notes to-do without making it.
          const caller = await binding.caller();
          const task =
            scope === undefined
              ? (caller.taskId ?? notesTaskId(caller.projectId))
              : await taskIdOf(binding, scope);
          const cards = await board.listCards(agentId, [task]);
          return ok({ resources: cards.filter(keep).map(asResource) });
        }),
    }),
    defineHostTool({
      ...RESOURCE_SPECS.read,
      handler: ({ resourceId, detail }) =>
        answering(async () => ok(asResource(await board.read(agentId, resourceId, detail)))),
    }),
    defineHostTool({
      ...RESOURCE_SPECS.create,
      handler: ({ kind, data, taskId, pinned, supersedes }) =>
        answering(async () => {
          const task =
            taskId === undefined
              ? await board.defaultCardTask(agentId)
              : await taskIdOf(binding, taskId);
          await binding.mayWriteResources(task);
          const ref: BoardItemRef = await binding.postCard(task, {
            kind,
            data,
            pinned,
            supersedes,
          });
          return ok({ ...asResource(ref), taskId: task });
        }),
    }),
    defineHostTool({
      ...RESOURCE_SPECS.update,
      handler: ({ resourceId, version, data, edits }) =>
        answering(async () => {
          await binding.mayWriteResource(resourceId);
          const input = { version, data, edits };
          return updateOrStale(board, agentId, resourceId, input, {}, asResource);
        }),
    }),
    defineHostTool({
      ...RESOURCE_SPECS.delete,
      handler: ({ resourceId }) =>
        answering(async () => {
          await binding.mayWriteResource(resourceId);
          return ok({ deleted: await board.delete(agentId, resourceId) });
        }),
    }),
  ];
};

/** The resource tools as a worker offers them: `run` asks the agent host to run one. */
export const forwardedResourceTools = (
  run: (name: string, args: unknown) => Promise<ToolOutcome>,
): HostTool[] =>
  (
    Object.values(RESOURCE_SPECS) as readonly {
      name: string;
      description: string;
      inputShape: z.ZodRawShape;
      alwaysLoad?: boolean;
    }[]
  ).map((spec) => defineHostTool({ ...spec, handler: (args) => run(spec.name, args) }));
