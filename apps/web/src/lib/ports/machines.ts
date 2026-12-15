import type {
  ConnectHubInput,
  CreatePairingCodeResponse,
  HubLinkStatus,
  MachineId,
  MachineMovePreview,
  MachineSummary,
  UpdateMachineInput,
} from '@modelboard/shared';

/**
 * Which instance each project, board, item, agent, task and ask lives on. `null` is this instance, which
 * is also where an id not seen yet goes. What it learns outlives the page, so writes saved for
 * later reach the right machine after a reload, also while that machine is offline.
 */
export interface MachineRoutes {
  machineOf(id: string): MachineId | null;
  /**
   * Whether the hub holds `machine`'s data (runner mode): requests about it go to the hub's own
   * paths, never through to the machine.
   */
  hubHolds(machine: MachineId | null): boolean;
  /** `ids` live on `machine`. */
  assign(machine: MachineId | null, ids: Iterable<string>): void;
  /** `ids` live where `anchor` lives, e.g. a new item on its board's machine. */
  follow(anchor: string, ids: Iterable<string>): void;
  /**
   * The path to request for the api path `path`: on `machine` when given, else on the machine
   * the id in the path lives on.
   */
  path(path: string, machine?: MachineId | null): string;
  /** Called when a request shows whether a machine can be reached. */
  onReachable(listener: (machine: MachineId, reachable: boolean) => void): () => void;
}

/** The other instances this one passes requests through to. Rejects with `GatewayError`. */
export interface MachineGateway {
  /** Each machine with whether it answered just now; empty when none is configured. */
  list(): Promise<MachineSummary[]>;
  /** Forgets the machine and cuts its link; it can be controlled from here no more. */
  remove(id: MachineId): Promise<void>;
  /**
   * Renames the machine, or changes whether its agents may reach agents here, on the hub only;
   * answers the machine as the hub now has it.
   */
  update(id: MachineId, input: UpdateMachineInput): Promise<MachineSummary>;
  /** A one-time code that pairs one more machine with this instance. */
  createPairingCode(): Promise<CreatePairingCodeResponse>;
  /** What moving the machine's data to the hub would do, or why it can't start. */
  movePreview(id: MachineId): Promise<MachineMovePreview>;
  /** Starts the move; answers the machine with `move` set. Progress shows in `list`. */
  move(id: MachineId): Promise<MachineSummary>;
}

/** This instance's own link to a hub, as a machine. Always about this instance, never a machine's. */
export interface HubLinkGateway {
  status(): Promise<HubLinkStatus>;
  connect(input: ConnectHubInput): Promise<HubLinkStatus>;
  disconnect(): Promise<void>;
}
