import type { AgentId, BoardItem, ItemId, Point } from '@modelboard/shared';
import {
  NO_DWELL,
  dwellRemaining,
  stepDwell,
  type DropCandidate,
  type DwellState,
} from '../lib/core/attachDrop.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';

/** How long an agent window says why it refused a drop. */
const FLASH_MS = 1000;

/** Dropping a moved window on an agent window: dwell over it, then release to attach. */
export class WindowDrop {
  #dwell = $state<DwellState>(NO_DWELL);
  /** The agent window showing why the last drop was refused. */
  #refused = $state<{ itemId: ItemId; text: string } | null>(null);
  #dwellTimer: ReturnType<typeof setTimeout> | undefined;
  #flashTimer: ReturnType<typeof setTimeout> | undefined;
  #movingId: ItemId | null = null;
  #lastPoint: Point | null = null;
  #cancelled = false;

  readonly #board: () => Pick<BoardStore, 'items'>;
  readonly #agents: Pick<AgentsStore, 'get' | 'draftAttachments'>;
  readonly #attach: (agentId: AgentId, itemId: ItemId) => boolean;
  readonly #attached: (target: ItemId) => void;

  /**
   * `attach` attaches the dropped window to the agent's draft, false when it can't;
   * `attached` is told the agent window that took it.
   */
  constructor(
    board: () => Pick<BoardStore, 'items'>,
    agents: Pick<AgentsStore, 'get' | 'draftAttachments'>,
    attach: (agentId: AgentId, itemId: ItemId) => boolean,
    attached: (target: ItemId) => void,
  ) {
    this.#board = board;
    this.#agents = agents;
    this.#attach = attach;
    this.#attached = attached;
  }

  /** A window is being dragged. */
  get moving(): boolean {
    return this.#movingId !== null;
  }

  /** The dragged window rests on an agent window long enough to attach to it on release. */
  get armed(): boolean {
    return this.#dwell.armed;
  }

  /** The dragged window's pointer is at `world`. */
  move(itemId: ItemId, world: Point): void {
    if (this.#movingId !== itemId) {
      this.#movingId = itemId;
      this.#cancelled = false;
      this.#dwell = NO_DWELL;
    }
    this.#lastPoint = world;
    this.#step();
  }

  /** The drag ends; on `release`, drops onto the armed agent window. True when it was dropped. */
  end(itemId: ItemId, release: boolean): boolean {
    const dwell = this.#dwell;
    const target = dwell.armed && release && this.#movingId === itemId ? dwell.targetId : null;
    clearTimeout(this.#dwellTimer);
    this.#movingId = null;
    this.#lastPoint = null;
    this.#dwell = NO_DWELL;
    if (target === null) return false;
    const targetItem = this.#board().items.get(target);
    if (targetItem?.kind !== 'agent') return false;
    if (this.#attach(targetItem.data.agentId, itemId)) {
      this.#attached(target);
    } else {
      const already = (this.#agents.draftAttachments.get(targetItem.data.agentId) ?? []).some(
        (a) => a.itemId === itemId,
      );
      this.#refused = { itemId: target, text: already ? 'Already attached' : "Can't attach" };
      clearTimeout(this.#flashTimer);
      this.#flashTimer = setTimeout(() => {
        this.#refused = null;
      }, FLASH_MS);
    }
    return true;
  }

  /** The drag goes on, but its release drops nothing. */
  cancel(): void {
    this.#cancelled = true;
    this.#step();
  }

  /** What the window says about a drop on it, or null. */
  hint(item: BoardItem): string | null {
    if (this.#refused?.itemId === item.id) return this.#refused.text;
    const dwell = this.#dwell;
    if (item.kind !== 'agent' || !dwell.armed || dwell.targetId !== item.id) return null;
    return `Attach to ${this.#agents.get(item.data.agentId)?.title ?? 'agent'}`;
  }

  dispose(): void {
    clearTimeout(this.#dwellTimer);
    clearTimeout(this.#flashTimer);
  }

  #candidates(): DropCandidate[] {
    return [...this.#board().items.values()]
      .filter((i) => i.kind === 'agent')
      .map((i) => ({ id: i.id, rect: i, z: i.z }));
  }

  #step(): void {
    clearTimeout(this.#dwellTimer);
    if (this.#movingId === null) return;
    const now = performance.now();
    this.#dwell = stepDwell(
      this.#dwell,
      this.#cancelled ? null : this.#lastPoint,
      now,
      this.#candidates(),
      this.#movingId,
    );
    const wait = dwellRemaining(this.#dwell, now);
    if (wait !== null) {
      this.#dwellTimer = setTimeout(() => {
        this.#step();
      }, wait);
    }
  }
}
