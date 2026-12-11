<script lang="ts">
  import type { CreatePairingCodeResponse, MachineSummary } from '@modelboard/shared';
  import { copyText } from '../../lib/actions/copyText.ts';
  import { formatCountdown, installCommand } from '../../lib/core/pairing.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import StatusDot from '../atoms/StatusDot.svelte';

  interface Props {
    machines: readonly MachineSummary[];
    /** The list has been read at least once. */
    loaded: boolean;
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
    onAdd: () => void;
    onCloseAdd: () => void;
    /** Resolves to whether the hub took the new name. */
    onRename: (machine: MachineSummary, name: string) => Promise<boolean> | boolean;
    /** Lets the machine's agents reach agents on this board, or stops them. */
    onAllowAgents: (machine: MachineSummary, allow: boolean) => Promise<boolean> | boolean;
    onRemove: (machine: MachineSummary) => Promise<void> | void;
  }

  let {
    machines,
    loaded,
    error,
    boardAddress,
    adding,
    code,
    connected,
    preparing,
    pairingError,
    onAdd,
    onCloseAdd,
    onRename,
    onAllowAgents,
    onRemove,
  }: Props = $props();

  /** Machines whose setting is being changed: the box waits for the hub's answer. */
  let allowing = $state<ReadonlySet<string>>(new Set());
  async function setAllowAgents(machine: MachineSummary, allow: boolean) {
    allowing = new Set([...allowing, machine.id]);
    try {
      await onAllowAgents(machine, allow);
    } finally {
      allowing = new Set([...allowing].filter((id) => id !== machine.id));
    }
  }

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
  let saving = false;
  function startEdit(machine: MachineSummary) {
    editing = machine.id;
    draft = machine.name;
  }
  async function commitEdit(machine: MachineSummary) {
    if (editing !== machine.id || saving) return;
    const name = draft.trim();
    if (name === '' || name === machine.name) {
      editing = null;
      return;
    }
    saving = true;
    try {
      // Keeps the field open with the typed name when the hub refuses it.
      if (await onRename(machine, name)) editing = null;
    } finally {
      saving = false;
    }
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
  let removeBusy = $state(false);
  async function confirmRemove() {
    if (removing === null) return;
    removeBusy = true;
    try {
      await onRemove(removing);
    } finally {
      removeBusy = false;
      removing = null;
    }
  }
</script>

<div class="settings">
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
              {machine.online
                ? 'Online'
                : 'Offline: its workspaces are unavailable until it returns'}
              {#if machine.release}· release {machine.release}{/if}
            </span>
            <label class="check">
              <input
                type="checkbox"
                checked={machine.allowAgents}
                disabled={allowing.has(machine.id)}
                onchange={(event) => {
                  const box = event.currentTarget;
                  const allow = box.checked;
                  // The box shows what the hub has until it answers.
                  box.checked = machine.allowAgents;
                  void setAllowAgents(machine, allow);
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
      Remove {removing.name}? Its workspaces and agents leave this board and it can no longer be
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
