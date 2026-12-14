import { ItemId, TaskId } from '@modelboard/shared';

/**
 * A mockup card shown large over a task's chat and context rail: `mockup=<cardId>` in the
 * task's query, beside what it already holds (the chat, the rail's route on small screens), so
 * the browser's back closes it. `of` names the card's task when it is another one (a
 * sub-task's card opened from the sub-task panel).
 */
export interface MockupRoute {
  readonly cardId: ItemId;
  /** Null: the task the page shows. */
  readonly taskId: TaskId | null;
}

/** The mockup a query string (with or without `?`) shows; null when none. */
export const mockupOfSearch = (search: string): MockupRoute | null => {
  const params = new URLSearchParams(search);
  const cardId = ItemId.safeParse(params.get('mockup'));
  if (!cardId.success) return null;
  const taskId = TaskId.safeParse(params.get('of'));
  return { cardId: cardId.data, taskId: taskId.success ? taskId.data : null };
};

/** The query (with `?`) showing `mockup` over what `search` shows; a search hit's `card` goes. */
export const withMockup = (search: string, mockup: MockupRoute): string => {
  const params = new URLSearchParams(search);
  params.delete('card');
  params.set('mockup', mockup.cardId);
  if (mockup.taskId === null) params.delete('of');
  else params.set('of', mockup.taskId);
  return `?${params.toString()}`;
};

/** The query (with `?`, or empty) of `search` with the mockup closed. */
export const withoutMockup = (search: string): string => {
  const params = new URLSearchParams(search);
  params.delete('mockup');
  params.delete('of');
  const rest = params.toString();
  return rest === '' ? '' : `?${rest}`;
};
