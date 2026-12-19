<script lang="ts">
  import { NewAccountName } from '@modelboard/shared';
  import type { MachineId } from '@modelboard/shared';
  import type { AccountGroup, AccountRow } from '../../lib/core/accountGroups.ts';
  import { labelFor, planName } from '../../lib/core/accountGroups.ts';
  import { currentAccountMark } from '../../lib/core/currentAccount.ts';
  import Button from '../atoms/Button.svelte';
  import Dialog from '../atoms/Dialog.svelte';
  import StatusDot from '../atoms/StatusDot.svelte';
  import TextInput from '../atoms/TextInput.svelte';
  import AccountSignIn from '../molecules/AccountSignIn.svelte';
  import QuotaDetails from '../molecules/QuotaDetails.svelte';
  import type { PlanUsage } from '../types.ts';

  type Machine = MachineId | null;

  interface Props {
    groups: readonly AccountGroup[];
    /** This computer's account is chosen automatically. */
    automatic?: boolean;
    /** A request for the account is running. */
    busy: (machine: Machine, name: string) => boolean;
    /** Why the account's last request failed. */
    error: (machine: Machine, name: string) => string | null;
    /** The account's plan usage, read on any machine that has it. */
    usage: (machine: Machine, name: string) => PlanUsage | null;
    /** `label` null removes the label. */
    onRename: (machine: Machine, name: string, label: string | null) => void;
    /** `name` null: new chats use whichever account `claude-account` reports as active. */
    onMakeDefault: (machine: Machine, name: string | null) => void;
    /** Creates the account and starts its sign-in; resolves to whether it was created. */
    onAdd: (machine: Machine, name: string) => Promise<boolean>;
    onSignIn: (machine: Machine, name: string) => void;
    onSubmitCode: (machine: Machine, name: string, code: string) => void;
    onCloseSignIn: (machine: Machine, name: string) => void;
    /** Resolves once the machine has answered. */
    onSignOut: (machine: Machine, name: string) => Promise<unknown>;
  }

  let {
    groups,
    automatic = false,
    busy,
    error,
    usage,
    onRename,
    onMakeDefault,
    onAdd,
    onSignIn,
    onSubmitCode,
    onCloseSignIn,
    onSignOut,
  }: Props = $props();

  let now = $state(Date.now());
  $effect(() => {
    const timer = setInterval(() => {
      now = Date.now();
    }, 30_000);
    return () => {
      clearInterval(timer);
    };
  });

  const keyOf = (machine: Machine, name: string) => `${machine ?? ''}/${name}`;

  let editing = $state<string | null>(null);
  let draft = $state('');
  function startEdit(machine: Machine, row: AccountRow) {
    editing = keyOf(machine, row.name);
    draft = row.label ?? '';
  }
  function commitEdit(machine: Machine, row: AccountRow) {
    if (editing !== keyOf(machine, row.name)) return;
    editing = null;
    const label = labelFor(row.name, draft);
    if (label !== row.label) onRename(machine, row.name, label);
  }
  function onEditKey(event: KeyboardEvent, machine: Machine, row: AccountRow) {
    if (event.key === 'Enter') {
      event.preventDefault();
      commitEdit(machine, row);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      editing = null;
    }
  }
  function focusAndSelect(node: HTMLInputElement) {
    node.focus();
    node.select();
  }

  /** The instance whose add form is open. */
  let adding = $state<{ machine: Machine } | null>(null);
  let newName = $state('');
  const nameCheck = $derived(NewAccountName.safeParse(newName.trim()));
  const addBusy = $derived(
    adding !== null && nameCheck.success && busy(adding.machine, nameCheck.data),
  );
  const nameProblem = $derived(
    newName.trim() === '' || nameCheck.success
      ? null
      : 'Use lowercase letters, digits, - and _, starting with a letter or digit.',
  );
  async function add(event: SubmitEvent) {
    event.preventDefault();
    if (adding === null || !nameCheck.success || addBusy) return;
    if (await onAdd(adding.machine, nameCheck.data)) {
      adding = null;
      newName = '';
    }
  }

  let signingOut = $state<{ machine: Machine; row: AccountRow; place: string } | null>(null);
  const signOutBusy = $derived(
    signingOut !== null && busy(signingOut.machine, signingOut.row.name),
  );
  async function confirmSignOut() {
    if (signingOut === null || signOutBusy) return;
    await onSignOut(signingOut.machine, signingOut.row.name);
    signingOut = null;
  }

  const statusTone = (row: AccountRow) =>
    row.signedIn === true ? 'ok' : row.signedIn === false ? 'warning' : 'idle';
  const statusText = (row: AccountRow) =>
    row.signedIn === true ? 'Signed in' : row.signedIn === false ? 'Signed out' : 'Sign-in unknown';
  const meta = (row: AccountRow) =>
    [
      statusText(row),
      row.email === row.title ? null : row.email,
      row.plan === null ? null : planName(row.plan),
      row.sameLoginAs.length === 0 ? null : `Same login as ${row.sameLoginAs.join(', ')}`,
    ]
      .filter((part) => part !== null)
      .join(' · ');
  const place = (group: AccountGroup) =>
    group.machine === null ? 'this computer' : group.machineName;
</script>

<div class="settings">
  <p class="intro">
    Each computer has its own Claude accounts and signs them in itself. Plan usage belongs to the
    account, so it shows the same wherever the account is.
  </p>

  {#each groups as group (group.machine ?? '')}
    <section class="group" aria-label={`Accounts on ${place(group)}`}>
      {#if groups.length > 1}
        <h3 class="subtitle">
          <StatusDot tone={group.online ? 'ok' : 'idle'} />
          {group.machine === null ? 'This computer' : group.machineName}
        </h3>
      {/if}
      {#if !group.online}
        <p class="hint">Offline: its accounts can be changed once it is back.</p>
      {:else if group.error}
        <p class="error" role="alert">Could not read the accounts: {group.error}</p>
      {/if}

      {#if group.rows === null}
        {#if group.online}<p class="hint">Reading the accounts…</p>{/if}
      {:else if group.rows.length === 0}
        <p class="hint">No accounts. Add one to sign in to Claude here.</p>
      {:else}
        <p class="hint">
          {#if group.missingDefault}
            New chats use {group.missingDefault}, which {place(group)} does not have.
          {:else if group.followsActive}
            New chats use the account <span class="mono">claude-account</span> reports as active.
          {/if}
        </p>
        <ul class="list">
          {#each group.rows as row (row.name)}
            {@const key = keyOf(group.machine, row.name)}
            {@const plan = usage(group.machine, row.name)}
            {@const rowBusy = busy(group.machine, row.name)}
            {@const rowError = error(group.machine, row.name)}
            <li class="row">
              <div class="head">
                <StatusDot tone={statusTone(row)} />
                {#if editing === key}
                  <input
                    class="name-input"
                    aria-label={`Label for ${row.name}`}
                    maxlength="60"
                    bind:value={draft}
                    use:focusAndSelect
                    onkeydown={(e) => {
                      onEditKey(e, group.machine, row);
                    }}
                    onblur={() => {
                      commitEdit(group.machine, row);
                    }}
                  />
                {:else}
                  <button
                    type="button"
                    class="name"
                    aria-label={`Rename ${row.title}`}
                    disabled={!group.online || !group.ownSettings}
                    onclick={() => {
                      startEdit(group.machine, row);
                    }}
                  >
                    {row.title}
                  </button>
                {/if}
                {#if row.isDefault}
                  <span class="badge">
                    {group.machine === null
                      ? currentAccountMark({ autoAccount: automatic })
                      : group.automaticDefault
                        ? currentAccountMark({ autoAccount: true })
                        : 'Default'}
                  </span>
                {/if}
              </div>
              <p class="meta">
                {#if row.label !== null && row.email !== null}<span>{row.label}</span> ·{/if}
                {meta(row)}
              </p>
              {#if plan}<QuotaDetails usage={plan} {now} compact />{/if}

              {#if row.login}
                <AccountSignIn
                  login={row.login}
                  busy={rowBusy}
                  email={row.email}
                  {now}
                  onRetry={() => {
                    onSignIn(group.machine, row.name);
                  }}
                  onSubmit={(code: string) => {
                    onSubmitCode(group.machine, row.name, code);
                  }}
                  onClose={() => {
                    onCloseSignIn(group.machine, row.name);
                  }}
                />
              {/if}
              {#if rowError}<p class="error" role="alert">{rowError}</p>{/if}

              {#if group.online}
                <div class="actions">
                  {#if !group.ownSettings || (automatic && group.machine === null)}
                    <!-- Its new chats follow its active account, or are chosen automatically. -->
                  {:else if !row.isDefault}
                    <Button
                      variant="outline"
                      onclick={() => {
                        onMakeDefault(group.machine, row.name);
                      }}
                    >
                      Use for new chats
                    </Button>
                  {:else if !group.followsActive}
                    <Button
                      variant="outline"
                      onclick={() => {
                        onMakeDefault(group.machine, null);
                      }}
                    >
                      Use the active account
                    </Button>
                  {/if}
                  {#if row.login === null}
                    {#if row.signedIn === true}
                      <Button
                        variant="outline"
                        disabled={rowBusy}
                        onclick={() => {
                          signingOut = { machine: group.machine, row, place: place(group) };
                        }}
                      >
                        Sign out
                      </Button>
                    {:else}
                      <Button
                        variant="primary"
                        disabled={rowBusy}
                        onclick={() => {
                          onSignIn(group.machine, row.name);
                        }}
                      >
                        {rowBusy ? 'Starting…' : 'Sign in'}
                      </Button>
                    {/if}
                  {/if}
                </div>
              {/if}
            </li>
          {/each}
        </ul>
      {/if}

      {#if group.online && group.rows !== null}
        {#if adding?.machine === group.machine}
          <form class="add" onsubmit={add} aria-label="Add account">
            <label for="new-account-name">New account name</label>
            <TextInput
              id="new-account-name"
              bind:value={newName}
              autocomplete="off"
              autocapitalize="off"
              spellcheck="false"
              maxlength={32}
              placeholder="e.g. work"
            />
            {#if nameProblem}<p class="error">{nameProblem}</p>{/if}
            <p class="hint">Adding it starts its sign-in.</p>
            <div class="actions">
              <Button type="submit" variant="primary" disabled={!nameCheck.success || addBusy}>
                {addBusy ? 'Adding…' : 'Add and sign in'}
              </Button>
              <Button
                onclick={() => {
                  adding = null;
                  newName = '';
                }}
              >
                Cancel
              </Button>
            </div>
          </form>
        {:else}
          <div>
            <Button
              variant="outline"
              onclick={() => {
                adding = { machine: group.machine };
                newName = '';
              }}
            >
              Add account{groups.length > 1 ? ` on ${place(group)}` : ''}
            </Button>
          </div>
        {/if}
      {/if}
    </section>
  {/each}
</div>

{#if signingOut}
  <Dialog
    open
    placement="confirm"
    label="Sign out"
    onClose={() => {
      signingOut = null;
    }}
  >
    <p class="confirm">
      Sign {signingOut.row.title} out on {signingOut.place}? Chats there that use it stop working
      until it is signed in again.
    </p>
    <div class="actions">
      <Button
        size="lg"
        variant="outline"
        onclick={() => {
          signingOut = null;
        }}
      >
        Cancel
      </Button>
      <Button size="lg" variant="primary" disabled={signOutBusy} onclick={confirmSignOut}>
        Sign out
      </Button>
    </div>
  </Dialog>
{/if}

<style>
  .settings {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }

  .group {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .subtitle {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    margin: var(--space-2) 0 0;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
  }

  .intro,
  .confirm {
    margin: 0;
    font-size: var(--text-sm);
  }

  .hint,
  .meta {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    overflow-wrap: anywhere;
  }

  .hint:empty {
    display: none;
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }

  .mono {
    font-family: var(--font-mono);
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
    flex-direction: column;
    gap: var(--space-1);
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
  }

  .name {
    min-width: 0;
    min-height: var(--control-size);
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
    font-weight: var(--weight-medium);
    text-align: left;
    overflow-wrap: anywhere;
    text-decoration: underline dotted transparent;
    text-underline-offset: 3px;
    cursor: text;
  }

  .name:hover:not(:disabled),
  .name:focus-visible {
    text-decoration-color: var(--color-ink-muted);
  }

  .name:disabled {
    cursor: default;
  }

  .name-input {
    flex: 1;
    min-width: 0;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
    font-size: var(--text-sm);
  }

  .badge {
    flex: none;
    padding: 0 var(--space-2);
    border-radius: var(--radius-sm);
    background: var(--color-accent-soft);
    font-size: var(--text-xs);
    line-height: 20px;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .row .actions {
    margin-top: var(--space-1);
  }

  .add {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    font-size: var(--text-sm);
  }
</style>
