<script lang="ts">
  import type {
    CreatePairingCodeResponse,
    ListMachinesResponse,
    MachineMovePreview,
    MachineSummary,
    Settings,
    UpdateSettingsPatch,
  } from '@modelboard/shared';
  import { DEFAULT_MAX_RUNNING_AGENTS } from '@modelboard/shared';
  import { copyText } from '../../lib/actions/copyText.ts';
  import { moveCounts, moveJoins, moveStatus } from '../../lib/core/machineMove.ts';
  import { releaseText, releaseWarning, updateText } from '../../lib/core/machineRelease.ts';
  import { formatCountdown, installCommand } from '../../lib/core/pairing.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import StatusDot from '../atoms/StatusDot.svelte';
  import AgentLimitField from '../molecules/AgentLimitField.svelte';

  interface Props {
    machines: readonly MachineSummary[];
    /** This board's settings, which hold the limits; null until they are read. */
    settings: Settings | null;
    onChange: (patch: UpdateSettingsPatch) => void;
    /** The release this board, the hub, runs; null until the list is read. */
    hub: NonNullable<ListMachinesResponse['hub']> | null;
    /** The list has been read at least once. */
    loaded: boolean;
    /** When the list was read (epoch ms), for its times and whether an update still builds. */
    listedAt: number;
    /** Why removing or renaming a machine failed. */
    error: string | null;
    /** This board's address, as the other computer reaches it. */
    boardAddress: string;
    /** The panel for adding a machine is open. */
    adding: boolean;
    code: CreatePairingCodeResponse | null;
    /** The machine that joined while the panel was open. */
    connected: MachineSummary | null;
    preparing: boolean;
    pairingError: string | null;
    /** Ids of machines with a removal or change on its way to the hub. */
    busy: ReadonlySet<string>;
    onAdd: () => void;
    onCloseAdd: () => void;
    /** Resolves to whether the hub took the new name. */
    onRename: (machine: MachineSummary, name: string) => Promise<boolean>;
    /** Lets the machine's agents reach agents on this board, or stops them. */
    onAllowAgents: (machine: MachineSummary, allow: boolean) => void;
    /** Resolves once the hub has answered. */
    onRemove: (machine: MachineSummary) => Promise<unknown>;
    /** What moving the machine's data here would do; null when the hub did not answer. */
    onMovePreview: (machine: MachineSummary) => Promise<MachineMovePreview | null>;
    /** Starts the move; resolves to whether the hub took it. */
    onMove: (machine: MachineSummary) => Promise<boolean>;
  }

  let {
    machines,
    settings,
    onChange,
    hub,
    loaded,
    listedAt,
    error,
    boardAddress,
    adding,
    code,
    connected,
    preparing,
    pairingError,
    busy,
    onAdd,
    onCloseAdd,
    onRename,
    onAllowAgents,
    onRemove,
    onMovePreview,
    onMove,
  }: Props = $props();

  let now = $state(Date.now());
  $effect(() => {
    if (code === null) return;
    now = Date.now();
    const timer = setInterval(() => {
      now = Date.now();
    }, 1000);
    return () => {
      clearInterval(timer);
    };
  });

  const countdown = $derived(
    code === null ? null : formatCountdown(Date.parse(code.expiresAt) - now),
  );
  const command = $derived(code === null ? '' : installCommand(boardAddress, code.code));

  let copied = $state(false);
  let copyFailed = $state(false);
  let copiedTimer: ReturnType<typeof setTimeout> | undefined;
  async function copy() {
    copyFailed = !(await copyText(command));
    copied = !copyFailed;
    clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => {
      copied = false;
    }, 2000);
  }
  $effect(() => () => {
    clearTimeout(copiedTimer);
  });

  let editing = $state<string | null>(null);
  let draft = $state('');
  function startEdit(machine: MachineSummary) {
    editing = machine.id;
    draft = machine.name;
  }
  async function commitEdit(machine: MachineSummary) {
    if (editing !== machine.id || busy.has(machine.id)) return;
    const name = draft.trim();
    if (name === '' || name === machine.name) {
      editing = null;
      return;
    }
    // Keeps the field open with the typed name when the hub refuses it.
    if (await onRename(machine, name)) editing = null;
  }
  function onEditKey(event: KeyboardEvent, machine: MachineSummary) {
    if (event.key === 'Enter') {
      event.preventDefault();
      void commitEdit(machine);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      editing = null;
    }
  }
  function focusAndSelect(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  let removing = $state<MachineSummary | null>(null);
  const removeBusy = $derived(removing !== null && busy.has(removing.id));
  async function confirmRemove() {
    if (removing === null || removeBusy) return;
    await onRemove(removing);
    removing = null;
  }

  let moving = $state.raw<MachineSummary | null>(null);
  let preview = $state.raw<MachineMovePreview | null>(null);
  let previewing = $state(false);
  const moveBusy = $derived(moving !== null && busy.has(moving.id));
  async function startMove(machine: MachineSummary) {
    moving = machine;
    preview = null;
    previewing = true;
    const answer = await onMovePreview(machine);
    if (moving !== machine) return;
    preview = answer;
    previewing = false;
  }
  async function confirmMove() {
    if (moving === null || moveBusy || !preview || preview.refusal) return;
    if (await onMove(moving)) moving = null;
  }
</script>

<div class="settings">
  <h3 class="subtitle">This computer</h3>
  {#if hub}
    <p class="hint">This board runs {releaseText(hub.release, hub.releaseTime, listedAt)}.</p>
  {/if}
  {#if settings}
    <AgentLimitField
      id="agent-limit-here"
      computer="this computer"
      value={settings.maxRunningAgents ?? hub?.defaultMaxRunningAgents ?? null}
      onChange={(limit: number | null) => {
        onChange({ maxRunningAgents: limit });
      }}
    />
    <p class="hint">
      Agents working at once; more wait their turn. Idle chats don't count. Empty the field for the
      default.
    </p>
  {/if}

  <h3 class="subtitle">Connected computers</h3>
  <p class="intro">
    A computer connected here can be controlled from this board: it can start agents and run
    commands as the user that runs Modelboard on it. Only connect computers you trust.
  </p>
  <p class="intro">
    Agents on this board can message and read agents on a connected computer. Its agents can do the
    same here only when you allow it for that computer.
  </p>

  {#if !loaded}
    <p class="hint">Reading the list of machines…</p>
  {:else if machines.length === 0}
    <p class="hint">No other computer is connected.</p>
  {:else}
    <ul class="list">
      {#each machines as machine (machine.id)}
        {@const status = moveStatus(machine)}
        {@const warning = releaseWarning(machine.releaseVsHub)}
        <li class="row">
          <StatusDot tone={machine.online ? 'ok' : 'idle'} />
          <div class="info">
            {#if editing === machine.id}
              <input
                class="name-input"
                aria-label="Machine name"
                maxlength="100"
                bind:value={draft}
                use:focusAndSelect
                onkeydown={(e) => {
                  onEditKey(e, machine);
                }}
                onblur={() => void commitEdit(machine)}
              />
            {:else}
              <span
                class="name"
                role="button"
                tabindex="0"
                aria-label={`Rename ${machine.name}`}
                onclick={() => {
                  startEdit(machine);
                }}
                onkeydown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    startEdit(machine);
                  }
                }}
              >
                {machine.name}
              </span>
            {/if}
            <span class="meta">
              {machine.online ? 'Online' : 'Offline: its projects are unavailable until it returns'}
              {#if machine.release}· {releaseText(
                  machine.release,
                  machine.releaseTime,
                  listedAt,
                )}{/if}
            </span>
            {#if warning}
              <span class="warning" role="status">
                {warning}{hub ? `, which runs ${hub.release}` : ''}
              </span>
            {/if}
            {#if machine.update}
              <span class="meta">{updateText(machine.update, listedAt)}</span>
            {/if}
            {#if status}
              <span class={status.done ? 'meta' : 'move'} role="status">{status.text}</span>
              {#if status.error}<span class="error">{status.error}</span>{/if}
            {/if}
            {#if machine.mode === 'instance' && machine.online}
              <div class="actions">
                <Button
                  variant="outline"
                  disabled={busy.has(machine.id)}
                  onclick={() => void startMove(machine)}
                >
                  Move {machine.name}'s data here
                </Button>
              </div>
            {/if}
            {#if machine.mode === 'instance'}
              <span class="meta">
                Its limit on simultaneous agents is set in Modelboard on that computer.
              </span>
            {:else if settings}
              <AgentLimitField
                id={`agent-limit-${machine.id}`}
                computer={machine.name}
                value={settings.machineMaxRunningAgents[machine.id] ?? DEFAULT_MAX_RUNNING_AGENTS}
                onChange={(limit: number | null) => {
                  onChange({ machineMaxRunningAgents: { [machine.id]: limit } });
                }}
              />
            {/if}
            <label class="check">
              <input
                type="checkbox"
                checked={machine.allowAgents}
                disabled={busy.has(machine.id)}
                onchange={(event) => {
                  const box = event.currentTarget;
                  const allow = box.checked;
                  // The box shows what the hub has until it answers.
                  box.checked = machine.allowAgents;
                  onAllowAgents(machine, allow);
                }}
              />
              Let agents on {machine.name} message and read agents on this board
            </label>
          </div>
          <Button
            variant="outline"
            onclick={() => {
              removing = machine;
            }}
          >
            Remove
          </Button>
        </li>
      {/each}
    </ul>
  {/if}
  {#if error}<p class="error" role="alert">Could not change the machine: {error}</p>{/if}

  {#if !adding}
    <div>
      <Button variant="primary" size="lg" onclick={onAdd}>Add machine</Button>
    </div>
  {:else}
    <section class="panel" aria-label="Add machine">
      {#if connected}
        <p class="connected" role="status">
          <StatusDot tone="ok" /> Connected: {connected.name}
        </p>
        <div class="actions">
          <Button variant="outline" onclick={onAdd}>Add another</Button>
          <Button variant="primary" onclick={onCloseAdd}>Done</Button>
        </div>
      {:else if pairingError}
        <p class="error" role="alert">Could not make a code: {pairingError}</p>
        <div class="actions">
          <Button variant="outline" onclick={onAdd}>Try again</Button>
          <Button onclick={onCloseAdd}>Close</Button>
        </div>
      {:else if code === null || preparing}
        <p class="hint">Making a code…</p>
      {:else}
        <p class="step">
          On the other computer, open a terminal and paste this. It needs to reach this board at
          <span class="mono">{boardAddress}</span>.
        </p>
        <pre class="command" data-testid="install-command">{command}</pre>
        <div class="actions">
          <Button variant="primary" onclick={copy}>
            {copied ? 'Copied' : 'Copy command'}
          </Button>
        </div>
        {#if copyFailed}<p class="error">Copying failed. Select the command and copy it.</p>{/if}
        <p class="code">
          Code <span class="mono strong">{code.code}</span>
          {#if countdown}
            · valid for {countdown}
          {/if}
        </p>
        {#if countdown === null}
          <p class="error" role="status">This code has expired.</p>
          <div class="actions">
            <Button variant="outline" onclick={onAdd}>New code</Button>
            <Button onclick={onCloseAdd}>Close</Button>
          </div>
        {:else}
          <p class="hint">Waiting for the computer to connect. The code works once.</p>
          <div class="actions">
            <Button onclick={onCloseAdd}>Cancel</Button>
          </div>
        {/if}
      {/if}
    </section>
  {/if}
</div>

{#if removing}
  <Dialog
    open
    placement="confirm"
    label="Remove machine"
    onClose={() => {
      removing = null;
    }}
  >
    <p class="confirm">
      Remove {removing.name}? Its projects and agents leave this board and it can no longer be
      controlled from here. They keep running on that computer. You can connect it again with a new
      code.
    </p>
    <div class="actions">
      <Button
        size="lg"
        variant="outline"
        onclick={() => {
          removing = null;
        }}
      >
        Cancel
      </Button>
      <Button size="lg" variant="primary" disabled={removeBusy} onclick={confirmRemove}>
        Remove
      </Button>
    </div>
  </Dialog>
{/if}

{#if moving}
  <Dialog
    open
    placement="confirm"
    label={`Move ${moving.name}'s data here`}
    onClose={() => {
      moving = null;
    }}
  >
    {#if previewing}
      <p class="hint">Asking {moving.name} what it holds…</p>
    {:else if preview === null}
      <p class="error" role="alert">Could not ask {moving.name}{error ? `: ${error}` : '.'}</p>
    {:else}
      {@const counts = moveCounts(preview)}
      {@const joins = moveJoins(preview)}
      {#if counts}<p class="confirm">{counts} move to this board.</p>{/if}
      {#if joins.length > 0}
        <p class="confirm">
          These join a project here and get new task numbers; old keys still work:
        </p>
        <ul class="joins">
          {#each joins as join (join)}<li>{join}</li>{/each}
        </ul>
      {/if}
      {#if preview.refusal}
        <p class="error" role="alert">Can't move now: {preview.refusal}</p>
      {:else}
        <p class="confirm">
          {moving.name} restarts and pauses for a minute or two; running agents keep going. After the
          move, going back loses what was written here since.
        </p>
      {/if}
    {/if}
    <div class="actions">
      <Button
        size="lg"
        variant="outline"
        onclick={() => {
          moving = null;
        }}
      >
        Cancel
      </Button>
      <Button
        size="lg"
        variant="primary"
        disabled={moveBusy || previewing || !preview || preview.refusal !== undefined}
        onclick={confirmMove}
      >
        Move
      </Button>
    </div>
  </Dialog>
{/if}

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .subtitle {
    margin: var(--space-2) 0 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .intro,
  .step,
  .confirm {
    margin: 0;
    font-size: var(--text-sm);
  }

  .hint,
  .meta {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .warning {
    color: var(--color-warning);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .move {
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .joins {
    margin: 0;
    padding-left: var(--space-4);
    font-size: var(--text-sm);
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }

  .list {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin: 0;
    padding: 0;
    list-style: none;
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .info {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-width: 0;
  }

  .name {
    padding: var(--space-1) 0;
    overflow-wrap: anywhere;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-decoration: underline dotted transparent;
    text-underline-offset: 3px;
    cursor: text;
  }

  .name:hover,
  .name:focus-visible {
    text-decoration-color: var(--color-ink-muted);
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-height: var(--touch-min);
    font-size: var(--text-sm);
  }

  .check input {
    flex: none;
    width: 20px;
    height: 20px;
  }

  .name-input {
    min-width: 0;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    /* 16px keeps iOS from zooming in on focus. */
    font: inherit;
    font-size: max(16px, var(--text-sm));
  }

  .panel {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .command {
    margin: 0;
    padding: var(--space-3);
    overflow-x: auto;
    border-radius: var(--radius-sm);
    background: var(--color-code-bg);
    font-family: var(--font-mono, monospace);
    font-size: var(--text-xs);
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: all;
  }

  .code {
    margin: 0;
    font-size: var(--text-sm);
    font-variant-numeric: tabular-nums;
  }

  .mono {
    font-family: var(--font-mono, monospace);
  }

  .strong {
    font-weight: var(--weight-medium);
  }

  .connected {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
</style>
