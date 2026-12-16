import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { MachineId, MachineMode } from '@modelboard/shared';
import type { Logger } from 'pino';
import { z } from 'zod';

const PairedMachine = z.object({
  id: MachineId,
  name: z.string().min(1),
  /** sha256 of the machine's credential, hex. */
  credentialHash: z.string().regex(/^[0-9a-f]{64}$/),
  pairedAt: z.iso.datetime(),
  /** Its agents may reach agents on other computers (the peer tools); off until the user allows it. */
  allowAgents: z.boolean().default(false),
  /** How the machine runs; `instance` until it moves to the hub's database. */
  mode: MachineMode.default('instance'),
  /**
   * Paired, and not yet moved: on a link, the hub moves it to runner mode by itself unless it
   * holds tasks or chats, which wait for the owner's move.
   */
  moveOnLink: z.boolean().default(false),
});
export type PairedMachine = z.infer<typeof PairedMachine>;

const RegistryFile = z.object({ machines: z.array(PairedMachine) });

const digest = (credential: string): Buffer => createHash('sha256').update(credential).digest();

/**
 * The machines paired with this instance, kept in a file only this instance writes (mode 0600).
 * It holds credential hashes, never credentials.
 */
export class MachineRegistry {
  #machines: PairedMachine[] = [];
  #loaded: Promise<void> | undefined;
  #writes: Promise<void> = Promise.resolve();

  constructor(
    readonly path: string,
    private readonly logger: Logger,
  ) {}

  /**
   * A file that is there but unreadable fails every call rather than reading as empty: an empty
   * list would tell every machine it was removed, and the next write would lose the rest.
   */
  #load(): Promise<void> {
    this.#loaded ??= (async () => {
      let text: string;
      try {
        text = await readFile(this.path, 'utf8');
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') return;
        throw err;
      }
      let parsed;
      try {
        parsed = RegistryFile.safeParse(JSON.parse(text));
      } catch {
        parsed = null;
      }
      if (!parsed?.success) {
        this.logger.error({ path: this.path }, 'paired machines file is invalid');
        throw new Error(`${this.path} is invalid`);
      }
      this.#machines = parsed.data.machines;
    })().catch((err: unknown) => {
      this.#loaded = undefined;
      throw err;
    });
    return this.#loaded;
  }

  /** Writes are queued so the file always ends up with the latest list. */
  #save(): Promise<void> {
    const contents = `${JSON.stringify({ machines: this.#machines }, null, 2)}\n`;
    const write = this.#writes.then(async () => {
      await mkdir(dirname(this.path), { recursive: true, mode: 0o700 });
      const tmp = `${this.path}.${process.pid}.tmp`;
      await writeFile(tmp, contents, { mode: 0o600 });
      await chmod(tmp, 0o600);
      await rename(tmp, this.path);
    });
    this.#writes = write.catch(() => undefined);
    return write;
  }

  async list(): Promise<readonly PairedMachine[]> {
    await this.#load();
    return this.#machines;
  }

  async get(id: string): Promise<PairedMachine | undefined> {
    await this.#load();
    return this.#machines.find((m) => m.id === id);
  }

  async findByCredential(credential: string): Promise<PairedMachine | undefined> {
    await this.#load();
    const hash = digest(credential);
    return this.#machines.find((m) => timingSafeEqual(Buffer.from(m.credentialHash, 'hex'), hash));
  }

  /** Pairs a new machine; the credential is returned once and never stored. */
  async add(name: string, now: Date): Promise<{ machine: PairedMachine; credential: string }> {
    await this.#load();
    const credential = randomBytes(32).toString('base64url');
    const machine: PairedMachine = {
      id: randomUUID(),
      name,
      credentialHash: digest(credential).toString('hex'),
      pairedAt: now.toISOString(),
      allowAgents: false,
      mode: 'instance',
      moveOnLink: true,
    };
    this.#machines = [...this.#machines, machine];
    await this.#save();
    return { machine, credential };
  }

  /** The updated machine, or undefined when there is no such machine. */
  async update(
    id: string,
    fields: Partial<Pick<PairedMachine, 'name' | 'allowAgents' | 'mode' | 'moveOnLink'>>,
  ): Promise<PairedMachine | undefined> {
    await this.#load();
    const current = this.#machines.find((m) => m.id === id);
    if (!current) return undefined;
    const updated = { ...current, ...fields };
    this.#machines = this.#machines.map((m) => (m.id === id ? updated : m));
    await this.#save();
    return updated;
  }

  /** False when there was no such machine. */
  async remove(id: string): Promise<boolean> {
    await this.#load();
    const rest = this.#machines.filter((m) => m.id !== id);
    if (rest.length === this.#machines.length) return false;
    this.#machines = rest;
    await this.#save();
    return true;
  }
}
