import type {
  ConnectHubInput,
  CreatePairingCodeResponse,
  HubLinkStatus,
  ListMachinesResponse,
  MachineId,
  MachineMovePreview,
  MachineSummary,
  UpdateMachineInput,
} from '@modelboard/shared';

/** The machines paired with the hub. Rejects with `GatewayError`. */
export interface MachineGateway {
  /** Each machine with whether it answered just now, and the hub's own release. */
  list(): Promise<ListMachinesResponse>;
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
