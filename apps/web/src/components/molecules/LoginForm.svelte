<script lang="ts">
  import Button from '../atoms/Button.svelte';

  interface Props {
    busy: boolean;
    error: string | null;
    onSubmit: (password: string) => void;
  }

  let { busy, error, onSubmit }: Props = $props();
  let password = $state('');

  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (password === '' || busy) return;
    onSubmit(password);
    password = '';
  }
</script>

<form class="login" onsubmit={submit}>
  <label class="label" for="login-password">Password</label>
  <!-- svelte-ignore a11y_autofocus -->
  <input
    id="login-password"
    class="input"
    type="password"
    autocomplete="current-password"
    autofocus
    bind:value={password}
    disabled={busy}
  />
  {#if error}<p class="error" role="alert">{error}</p>{/if}
  <Button variant="primary" type="submit" disabled={busy || password === ''}>
    {busy ? 'Logging in…' : 'Log in'}
  </Button>
</form>

<style>
  .login {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: min(320px, 100%);
  }

  .label {
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
  }

  .input {
    min-height: var(--control-size-sm);
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
  }

  .error {
    margin: 0;
    color: var(--color-danger);
    font-size: var(--text-sm);
  }
</style>
