import type { BoardSlot, BoardSlotRef } from '@modelboard/shared';
import { isEditableTarget, isOverlayOpen } from '../lib/actions/keyboard.ts';
import { stripTransition } from '../lib/actions/stripTransition.ts';
import { neighbourSlot, stripMove, type BoardDirection } from '../lib/core/boardNav.ts';
import { matchShortcut, type Bindings, type ShortcutId } from '../lib/core/shortcuts.ts';
import type { SwipeStep } from '../lib/core/swipe.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import { chatViewPath, isOverlayRoute, taskPath } from '../lib/routing/routes.ts';
import type { BoardSlotsStore } from '../lib/state/boardSlotsStore.svelte.ts';

const DIRECTIONS: Partial<Record<ShortcutId, BoardDirection>> = {
  tileLeft: 'left',
  tileRight: 'right',
  tileUp: 'up',
  tileDown: 'down',
};

const pathOf = (ref: BoardSlotRef): string =>
  ref.kind === 'task' ? taskPath(ref.id) : chatViewPath(ref.id);

/**
 * Moving between the board's pinned tasks and chats from the task view: the header's Pinned
 * list, Alt+arrows, swipes, and the strip move between them.
 */
export class PinnedNav {
  readonly #slots: BoardSlotsStore;
  readonly #router: Router;

  constructor(slots: BoardSlotsStore, router: Router) {
    this.#slots = slots;
    this.#router = router;
  }

  #filled(): number[] {
    return this.#slots.slots.map((s) => s.index);
  }

  #slot(index: number): BoardSlot | undefined {
    return this.#slots.slots.find((s) => s.index === index);
  }

  /** Goes from `ref`'s slot to slot `index`, the views sliding as on the board. */
  go(ref: BoardSlotRef | null, index: number): void {
    const target = this.#slot(index);
    if (!target) return;
    const path = pathOf(target.ref);
    const from = ref === null ? null : this.#slots.slotOf(ref);
    if (from === null || from === index) {
      this.#router.navigate(path);
      return;
    }
    stripTransition(stripMove(from, index), () => {
      this.#router.navigate(path);
    });
  }

  /**
   * Small screens' swipe: to the next or previous pinned item in board order, sliding
   * sideways. It takes the place of the current history entry, so back still leads home.
   */
  step(ref: BoardSlotRef | null, step: SwipeStep): void {
    const from = ref === null ? null : this.#slots.slotOf(ref);
    if (from === null) return;
    const to = neighbourSlot(this.#filled(), from, step === 'next' ? 'right' : 'left');
    const target = to === null ? undefined : this.#slot(to);
    if (!target) return;
    stripTransition(step, () => {
      this.#router.navigate(pathOf(target.ref), { replace: true });
    });
  }

  /** The page's window `keydown` listener: Alt+arrows move to the neighbouring pinned item. */
  keydown(ref: () => BoardSlotRef | null, bindings: Bindings, mac: boolean) {
    return (event: KeyboardEvent): void => {
      if (event.defaultPrevented || isOverlayRoute(this.#router.route)) return;
      const id = matchShortcut(event, { typing: isEditableTarget(event.target), mac }, bindings);
      const direction = id === null ? undefined : DIRECTIONS[id];
      const current = ref();
      // Looking for an overlay searches the whole page, so only a shortcut pays for it.
      if (direction === undefined || current === null || isOverlayOpen()) return;
      const from = this.#slots.slotOf(current);
      if (from === null) return;
      event.preventDefault();
      const to = neighbourSlot(this.#filled(), from, direction);
      if (to !== null) this.go(current, to);
    };
  }
}
