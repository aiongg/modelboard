import { popRail, pushRail, type RailStack, type RailTarget } from '../lib/core/railStack.ts';

/**
 * What the task view's context rail shows: the overview, or the target opened last over it,
 * with a back stack in memory. `reveal` opens the rail when a target opens while it is closed.
 */
export class RailNav {
  stack = $state.raw<RailStack>([]);
  readonly #reveal: () => void;

  constructor(reveal: () => void) {
    this.#reveal = reveal;
  }

  /** The shown target; null: the overview. */
  get current(): RailTarget | null {
    return this.stack.at(-1) ?? null;
  }

  readonly open = (target: RailTarget): void => {
    this.stack = pushRail(this.stack, target);
    this.#reveal();
  };

  readonly back = (): void => {
    this.stack = popRail(this.stack);
  };

  /** Back to the overview. */
  readonly home = (): void => {
    this.stack = [];
  };
}
