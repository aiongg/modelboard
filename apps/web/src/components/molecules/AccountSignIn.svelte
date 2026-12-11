<script lang="ts">
  import type { AccountLogin } from '@modelboard/shared';
  import { copyText } from '../../lib/actions/copyText.ts';
  import { formatClock } from '../../lib/core/quota.ts';
  import Button from '../atoms/Button.svelte';
  import TextInput from '../atoms/TextInput.svelte';

  interface Props {
    login: AccountLogin;
    /** A request for the account is running. */
    busy: boolean;
    /** The account's email once signed in. */
    email: string | null;
    now: number;
    onRetry: () => void;
    onSubmit: (code: string) => void;
    /** Cancels a running sign-in, or puts a finished one away. */
    onClose: () => void;
  }

  let { login, busy, email, now, onRetry, onSubmit, onClose }: Props = $props();
  const codeId = $props.id();

  // Held here only: a sign-in code is a secret, so it is not saved for a reload.
  let code = $state('');
  const trimmed = $derived(code.trim());

  let copied = $state(false);
  async function copy() {
    if (login.url === null) return;
    copied = await copyText(login.url);
  }

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (trimmed === '' || busy) return;
    onSubmit(trimmed);
    code = '';
  }
</script>

<section class="sign-in" aria-label="Sign in">
  {#if login.state === 'starting'}
    <p class="hint" role="status">Starting the sign-in…</p>
    <div class="actions"><Button onclick={onClose}>Cancel</Button></div>
  {:else if login.state === 'waiting' && login.url !== null}
    <ol class="steps">
      <li>
        <span>Open the sign-in page and sign in with this account.</span>
        <span class="actions">
          <a class="open" href={login.url} target="_blank" rel="noopener noreferrer">
            Open sign-in page
          </a>
          <Button variant="outline" onclick={copy}>{copied ? 'Copied' : 'Copy link'}</Button>
        </span>
      </li>
      <li>
        <form class="code" onsubmit={submit}>
          <label for={codeId}>Paste the code the page shows.</label>
          <TextInput
            id={codeId}
            bind:value={code}
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
            enterkeyhint="done"
            placeholder="Code"
            disabled={busy}
          />
          <span class="actions">
            <Button type="submit" variant="primary" disabled={trimmed === '' || busy}>
              {busy ? 'Checking…' : 'Sign in'}
            </Button>
            <Button onclick={onClose}>Cancel</Button>
          </span>
        </form>
      </li>
    </ol>
    <p class="hint">
      This sign-in stops at {formatClock(Date.parse(login.expiresAt), now)} if no code comes.
    </p>
  {:else if login.state === 'checking'}
    <p class="hint" role="status">Checking the code…</p>
  {:else if login.state === 'succeeded'}
    <p class="done" role="status">Signed in{email ? ` as ${email}` : ''}.</p>
    <div class="actions"><Button onclick={onClose}>Done</Button></div>
  {:else}
    <p class="error" role="alert">{login.error ?? 'The sign-in failed.'}</p>
    <div class="actions">
      <Button variant="primary" disabled={busy} onclick={onRetry}>Try again</Button>
      <Button onclick={onClose}>Close</Button>
    </div>
  {/if}
</section>

<style>
  .sign-in {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-canvas);
    font-size: var(--text-sm);
  }

  .steps {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    margin: 0;
    padding-left: var(--space-4);
  }

  .steps li {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .code {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .open {
    display: inline-flex;
    align-items: center;
    min-height: var(--control-size-sm);
    padding: 0 var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-accent);
    color: var(--color-ink-inverse);
    font-weight: var(--weight-medium);
    text-decoration: none;
  }

  .open:hover {
    background: var(--color-accent-hover);
  }

  .hint {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .done {
    margin: 0;
  }

  .error {
    margin: 0;
    color: var(--color-danger);
  }
</style>
