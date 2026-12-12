<script lang="ts">
  import type { ConnectHubInput, HubLinkStatus } from '@modelboard/shared';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import TextInput from '../atoms/TextInput.svelte';

  interface Props {
    /** Null until the first answer. */
    status: HubLinkStatus | null;
    busy: boolean;
    error: string | null;
    /** Resolves to whether this computer is now linked; the form clears when it is. */
    onConnect: (input: ConnectHubInput) => Promise<boolean>;
    onDisconnect: () => void;
  }

  let { status, busy, error, onConnect, onDisconnect }: Props = $props();

  let url = $state('');
  let code = $state('');
  let name = $state('');
  let confirming = $state(false);

  const linked = $derived(status !== null && status.state !== 'none' && status.state !== 'removed');
  const ready = $derived(url.trim() !== '' && code.trim() !== '');

  async function connect(event: SubmitEvent) {
    event.preventDefault();
    if (!ready || busy) return;
    const input = {
      url: url.trim(),
      code: code.trim(),
      ...(name.trim() ? { name: name.trim() } : {}),
    };
    if (await onConnect(input)) {
      url = '';
      code = '';
      name = '';
    }
  }
</script>

<div class="settings">
  <h3 class="subtitle">This computer as a machine</h3>
  <p class="intro">
    Connect this Modelboard to another board, so that board can control this computer: start agents
    and run commands here as the user that runs Modelboard. Get the address and a code from the
    other board under Settings, Machines, Add machine.
  </p>

  {#if status === null}
    <p class="hint">{error ? '' : 'Reading the link status…'}</p>
  {:else if linked}
    <div class="status" role="status">
      {#if status.state === 'online'}
        <p class="state">Connected to <span class="mono">{status.hubUrl}</span></p>
        {#if status.name}<p class="hint">Listed there as {status.name}.</p>{/if}
      {:else}
        <p class="state">Connecting to <span class="mono">{status.hubUrl}</span>…</p>
        <p class="hint">
          {status.error
            ? `The last try failed: ${status.error}. It keeps trying.`
            : 'It keeps trying until the other board answers.'}
        </p>
      {/if}
    </div>
    <div>
      <Button
        variant="outline"
        disabled={busy}
        onclick={() => {
          confirming = true;
        }}
      >
        Disconnect
      </Button>
    </div>
  {:else}
    {#if status.state === 'removed'}
      <p class="error" role="status">
        The other board removed this computer. It is no longer connected. Connect again with a new
        code.
      </p>
    {/if}
    <form class="form" onsubmit={connect}>
      <label class="field">
        <span class="label">Address of the other board</span>
        <TextInput
          bind:value={url}
          type="url"
          inputmode="url"
          placeholder="https://board.example.com"
          autocapitalize="off"
          autocomplete="off"
          spellcheck={false}
          aria-label="Address of the other board"
        />
      </label>
      <label class="field">
        <span class="label">Code</span>
        <TextInput
          bind:value={code}
          placeholder="ABCD-EFGH-JKMN"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck={false}
          aria-label="Pairing code"
        />
      </label>
      <label class="field">
        <span class="label">Name on that board (optional)</span>
        <TextInput
          bind:value={name}
          placeholder="This computer's host name"
          autocomplete="off"
          aria-label="Name on that board"
        />
      </label>
      <div>
        <Button variant="primary" size="lg" type="submit" disabled={!ready || busy}>
          {busy ? 'Connecting…' : 'Connect to another board'}
        </Button>
      </div>
    </form>
  {/if}
  {#if error}<p class="error" role="alert">{error}</p>{/if}
</div>

{#if confirming}
  <Dialog
    open
    placement="confirm"
    label="Disconnect"
    onClose={() => {
      confirming = false;
    }}
  >
    <p class="confirm">
      Disconnect from {status?.hubUrl}? That board can no longer control this computer. Agents
      already running here keep running.
    </p>
    <div class="actions">
      <Button
        size="lg"
        variant="outline"
        onclick={() => {
          confirming = false;
        }}
      >
        Cancel
      </Button>
      <Button
        size="lg"
        variant="primary"
        onclick={() => {
          confirming = false;
          onDisconnect();
        }}
      >
        Disconnect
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
  .confirm,
  .state {
    margin: 0;
    font-size: var(--text-sm);
  }

  .hint {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }

  .status {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .mono {
    font-family: var(--font-mono, monospace);
    overflow-wrap: anywhere;
  }

  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .label {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  .actions {
    display: flex;
    gap: var(--space-2);
  }
</style>
