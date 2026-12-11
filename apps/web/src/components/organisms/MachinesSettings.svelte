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
    /** Why removing a machine failed. */
    removeError: string | null;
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
    onRemove: (machine: MachineSummary) => Promise<void> | void;
  }

  let {
    machines,
    loaded,
    removeError,
    boardAddress,
    adding,
    code,
    connected,
    preparing,
    pairingError,
    onAdd,
    onCloseAdd,
    onRemove,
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
            <span class="name">{machine.name}</span>
            <span class="meta">
              {machine.online
                ? 'Online'
                : 'Offline: its workspaces are unavailable until it returns'}
              {#if machine.release}· release {machine.release}{/if}
            </span>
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
  {#if removeError}<p class="error" role="alert">
      Could not remove the machine: {removeError}
    </p>{/if}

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
    overflow-wrap: anywhere;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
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
