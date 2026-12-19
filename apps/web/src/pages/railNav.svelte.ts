import type { BoardItem, ItemId, MockupItem } from '@modelboard/shared';
import { popRail, pushRail, type RailStack, type RailTarget } from '../lib/core/railStack.ts';
import { railOfSearch, railSearch, searchHasCard } from '../lib/routing/railRoute.ts';
import type { Router } from '../lib/routing/router.svelte.ts';

/** What the task view's context rail shows, and how the chat and the rail open targets in it. */
export interface RailNavigation {
  /** The shown target; null: the overview. */
  readonly current: RailTarget | null;
  readonly open: (target: RailTarget) => void;
  readonly back: () => void;
  /** Shows the overview, opening the rail if it is closed. */
  readonly overview: () => void;
}

/**
 * Large screens: the overview, or the target opened last over it, with a back stack in memory.
 * `reveal` opens the rail when a target opens while it is closed.
 */
export class RailNav implements RailNavigation {
  stack = $state.raw<RailStack>([]);
  readonly #reveal: () => void;

  constructor(reveal: () => void) {
    this.#reveal = reveal;
  }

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

  readonly overview = (): void => {
    this.stack = [];
    this.#reveal();
  };
}

/** Goes back in the browser's history, or to `parent` in its place after a deep link. */
export const goBack = (router: Router, parent: string): void => {
  if (router.from !== null) router.back();
  else router.navigate(parent, { replace: true });
};

/**
 * Small screens: the rail and each target opened in it are screens with routes
 * (`lib/routing/railRoute.ts`) over the task at `path`, so the browser's back steps through
 * them.
 */
export class RouteRailNav implements RailNavigation {
  readonly #router: Router;
  readonly #path: () => string;

  constructor(router: Router, path: () => string) {
    this.#router = router;
    this.#path = path;
  }

  get current(): RailTarget | null {
    return railOfSearch(this.#router.search)?.target ?? null;
  }

  readonly open = (target: RailTarget): void => {
    const path = this.#path();
    // A search hit's `?card=` gives way to the task, so back from the card leads there.
    if (searchHasCard(this.#router.search)) {
      this.#router.navigate(path, { replace: true });
    }
    this.#router.navigate(`${path}?${railSearch(target)}`);
  };

  readonly overview = (): void => {
    const rail = railOfSearch(this.#router.search);
    if (rail !== null && rail.target === null) return;
    this.#router.navigate(`${this.#path()}?${railSearch(null)}`);
  };

  readonly back = (): void => {
    const path = this.#path();
    goBack(this.#router, this.current === null ? path : `${path}?${railSearch(null)}`);
  };
}

/**
 * `nav`, except that a mockup card opens large over the chat and the rail (`onMockup`): a page
 * built for a desktop window does not fit in the rail.
 */
export const withMockups = (
  nav: RailNavigation,
  cardOf: (id: ItemId) => BoardItem | undefined,
  onMockup: (card: MockupItem) => void,
): RailNavigation => ({
  get current() {
    return nav.current;
  },
  open: (target) => {
    const card = target.kind === 'card' ? cardOf(target.cardId) : undefined;
    if (card?.kind === 'mockup') onMockup(card);
    else nav.open(target);
  },
  back: nav.back,
  overview: nav.overview,
});
