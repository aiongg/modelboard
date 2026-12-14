import { EVIDENCE_KINDS } from '@modelboard/shared';
import type { CloseOutcome, ItemId, Task } from '@modelboard/shared';
import { ConflictError, InvalidInputError } from './errors.ts';

export interface CloseRequest {
  task: Pick<Task, 'id' | 'lifecycle' | 'ownerReview' | 'review'>;
  outcome: CloseOutcome;
  summary: string;
  evidence: readonly ItemId[];
  /** The owner closes without the checks agents get. */
  byOwner: boolean;
  /** Tasks below this one still open. */
  openDescendants: number;
  /** The kinds of the cards of the task and its subtree, by id. */
  cardKinds: ReadonlyMap<ItemId, string>;
}

/**
 * What closing does: nothing (already closed so, or already in Review so: a retry), ask the
 * owner for Review (an agent closing an `ownerReview` task), or close. Throws when an agent's
 * close breaks a rule: `done` needs a summary stating the evidence (listed cards must be evidence
 * kinds on the task or its subtree), every
 * sub-task must be closed, and `dropped` needs a reason.
 */
export const decideClose = (request: CloseRequest): 'unchanged' | 'review' | 'close' => {
  const { task, outcome, summary, evidence, byOwner } = request;
  if (task.lifecycle === outcome) return 'unchanged';
  if (task.lifecycle !== 'open') {
    throw new ConflictError('task', task.id, `already closed as ${task.lifecycle}`);
  }
  if (byOwner) return 'close';
  if (outcome === 'dropped' && summary.trim() === '') {
    throw new InvalidInputError('Dropping a task needs a reason in the summary');
  }
  if (outcome === 'done') {
    if (summary.trim() === '') {
      throw new InvalidInputError('Closing a task as done needs the evidence in the summary');
    }
    for (const id of evidence) {
      const kind = request.cardKinds.get(id);
      if (kind === undefined) {
        throw new InvalidInputError(`Card ${id} is not on this task or its sub-tasks`);
      }
      if (!EVIDENCE_KINDS.has(kind)) {
        throw new InvalidInputError(`A ${kind} card is not evidence`);
      }
    }
  }
  if (request.openDescendants > 0) {
    throw new InvalidInputError(
      `Close its ${String(request.openDescendants)} open sub-task(s) first`,
    );
  }
  if (task.ownerReview) return task.review?.outcome === outcome ? 'unchanged' : 'review';
  return 'close';
};
