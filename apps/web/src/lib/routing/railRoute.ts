import { AgentId, EntryId, ItemId, TaskId } from '@modelboard/shared';
import type { RailTarget } from '../core/railStack.ts';

/**
 * Small screens show a task's context rail, and what is opened in it, as screens of their own
 * with routes, so the browser's back leaves them: the task's path with `rail` in the query.
 * `rail=` alone is the overview; a target adds its kind and fields.
 */
export interface RailRoute {
  /** Null: the overview. */
  readonly target: RailTarget | null;
}

/** The query string (without `?`) that shows `target` in the rail; null for the overview. */
export const railSearch = (target: RailTarget | null): string => {
  const params = new URLSearchParams({ rail: target?.kind ?? '' });
  switch (target?.kind) {
    case undefined:
    case 'handoffs':
      break;
    case 'card':
      params.set('id', target.cardId);
      if (target.taskId !== undefined) params.set('task', target.taskId);
      break;
    case 'task':
      params.set('id', target.taskId);
      break;
    case 'session':
      params.set('agent', target.agentId);
      if (target.entryId !== undefined) params.set('entry', target.entryId);
      break;
    case 'step':
      params.set('agent', target.agentId);
      params.set('tool', target.toolUseId);
      break;
    case 'file':
      params.set('path', target.path);
      if (target.from !== undefined) params.set('from', String(target.from));
      if (target.to !== undefined) params.set('to', String(target.to));
      if (target.note !== undefined) params.set('note', target.note);
      break;
  }
  return params.toString();
};

const lineOf = (value: string | null): number | undefined => {
  const line = value === null ? NaN : Number(value);
  return Number.isInteger(line) && line > 0 ? line : undefined;
};

const targetOf = (params: URLSearchParams): RailTarget | null => {
  const kind = params.get('rail');
  const id = params.get('id') ?? '';
  const agent = AgentId.safeParse(params.get('agent') ?? '');
  switch (kind) {
    case 'card': {
      const cardId = ItemId.safeParse(id);
      if (!cardId.success) return null;
      const taskId = TaskId.safeParse(params.get('task'));
      return taskId.success
        ? { kind: 'card', cardId: cardId.data, taskId: taskId.data }
        : { kind: 'card', cardId: cardId.data };
    }
    case 'task': {
      const taskId = TaskId.safeParse(id);
      return taskId.success ? { kind: 'task', taskId: taskId.data } : null;
    }
    case 'session': {
      if (!agent.success) return null;
      const entryId = EntryId.safeParse(params.get('entry'));
      return entryId.success
        ? { kind: 'session', agentId: agent.data, entryId: entryId.data }
        : { kind: 'session', agentId: agent.data };
    }
    case 'step': {
      const toolUseId = params.get('tool') ?? '';
      return agent.success && toolUseId !== ''
        ? { kind: 'step', agentId: agent.data, toolUseId }
        : null;
    }
    case 'file': {
      const path = params.get('path');
      if (path === null) return null;
      const note = params.get('note');
      return {
        kind: 'file',
        path,
        from: lineOf(params.get('from')),
        to: lineOf(params.get('to')),
        ...(note === null ? {} : { note }),
      };
    }
    case 'handoffs':
      return { kind: 'handoffs' };
    default:
      return null;
  }
};

/** The rail a query string (with or without `?`) shows; null when it shows none. */
export const railOfSearch = (search: string): RailRoute | null => {
  const params = new URLSearchParams(search);
  return params.has('rail') ? { target: targetOf(params) } : null;
};

/** The query names a card to show, as a search hit's link (`/t/:id?card=…`) does. */
export const searchHasCard = (search: string): boolean => new URLSearchParams(search).has('card');
