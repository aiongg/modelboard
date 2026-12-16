import type { HistoryUsageResponse, MachineId } from '@modelboard/shared';
import {
  EMPTY_USAGE_INPUT,
  localDay,
  mergeUsage,
  usageParams,
  type MergedUsage,
  type UsageInput,
} from '../core/usageReport.ts';
import { errorMessage } from '../ports/errors.ts';
import type { HistoryGateway } from '../ports/historyGateway.ts';
import type { KeyedStorage } from '../ports/keyedStorage.ts';
import type { MachineAnswer } from './historyStore.svelte.ts';

export interface UsageStoreOptions {
  /** The machines to ask, this instance (null) first; offline ones left out. */
  readonly machines: () => readonly (MachineId | null)[];
  /** What to call an account of a machine in the report (its login email). */
  readonly accountTitle?: (machine: MachineId | null, name: string) => string;
  /** The device's local date, YYYY-MM-DD. */
  readonly today?: () => string;
}

const SAVED_KEY = 'usage';

/**
 * The Usage screen: the range and filters picked (kept across reloads) and each machine's
 * answer. Every machine is asked at once and its answer shown as it arrives, so a slow one
 * never holds up the others.
 */
export class UsageStore {
  input = $state<UsageInput>(EMPTY_USAGE_INPUT);
  /** Answers to the last request, one per machine asked. */
  answers = $state.raw<readonly MachineAnswer<HistoryUsageResponse>[]>([]);
  /** The day the last request counted from. */
  today = $state('');

  readonly merged: MergedUsage = $derived(
    mergeUsage(
      this.answers.flatMap((a) =>
        a.kind === 'done' ? [{ machine: a.machine, usage: a.value }] : [],
      ),
      (machine, name) => this.#accountTitle(machine, name),
    ),
  );
  readonly loading = $derived(this.answers.some((a) => a.kind === 'pending'));
  /** Machines whose answer arrived, for naming machines only when there are several. */
  readonly answered = $derived(this.answers.filter((a) => a.kind === 'done').length);
  /** The last request's report, shown while none of the new answers has arrived. */
  #before = $state.raw<MergedUsage | null>(null);
  /** What to show: the answers so far, or the last request's while none has arrived yet. */
  readonly shown: MergedUsage | null = $derived(
    this.answered > 0 ? this.merged : this.loading ? this.#before : this.merged,
  );

  readonly #gateway: HistoryGateway;
  readonly #storage: KeyedStorage<UsageInput>;
  readonly #machines: () => readonly (MachineId | null)[];
  readonly #today: () => string;
  readonly #accountTitle: (machine: MachineId | null, name: string) => string;
  #request: AbortController | null = null;

  constructor(
    gateway: HistoryGateway,
    storage: KeyedStorage<UsageInput>,
    options: UsageStoreOptions,
  ) {
    this.#gateway = gateway;
    this.#storage = storage;
    this.#machines = options.machines;
    this.#today = options.today ?? (() => localDay());
    this.#accountTitle = options.accountTitle ?? ((_m, name) => name);
    const saved = storage.loadAll().find(([key]) => key === SAVED_KEY)?.[1];
    if (saved) this.input = { ...EMPTY_USAGE_INPUT, ...saved };
  }

  /** Changes the range or filters, saves them and asks again. */
  set(patch: Partial<UsageInput>): void {
    this.input = { ...this.input, ...patch };
    this.#storage.save(SAVED_KEY, this.input);
    this.load();
  }

  /** Asks every machine for the current range and filters, cancelling the request before. */
  load(): void {
    this.#request?.abort();
    const controller = new AbortController();
    this.#request = controller;
    this.today = this.#today();
    const params = usageParams(this.input, this.today);
    const machines = this.#machines();
    if (this.answered > 0) this.#before = this.merged;
    this.answers = machines.map((machine) => ({ machine, kind: 'pending' }));
    for (const machine of machines) {
      this.#gateway.usage(machine, params, controller.signal).then(
        (value) => {
          if (!controller.signal.aborted) this.#answer({ machine, kind: 'done', value });
        },
        (error: unknown) => {
          if (controller.signal.aborted) return;
          this.#answer({ machine, kind: 'failed', message: errorMessage(error) });
        },
      );
    }
  }

  #answer(answer: MachineAnswer<HistoryUsageResponse>): void {
    this.answers = this.answers.map((a) => (a.machine === answer.machine ? answer : a));
  }

  dispose(): void {
    this.#request?.abort();
  }
}
