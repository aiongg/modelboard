<script lang="ts">
  import { SET_PASSWORD_COMMAND } from '@modelboard/shared';
  import Button from '../components/atoms/Button.svelte';
  import LoginForm from '../components/molecules/LoginForm.svelte';
  import { getAuthStore } from '../lib/state/context.ts';

  const auth = getAuthStore();
</script>

<main class="page">
  <h1 class="title">Modelboard</h1>
  {#if auth.state.kind === 'checking'}
    <p class="text" role="status">Checking your session…</p>
  {:else if auth.state.kind === 'not_configured'}
    <p class="text">No password is set yet. In a terminal on the box, run:</p>
    <code class="command">{SET_PASSWORD_COMMAND}</code>
    <Button
      onclick={() => {
        void auth.check();
      }}
    >
      Check again
    </Button>
  {:else if auth.state.kind === 'failed'}
    <p class="text" role="alert">Couldn't reach the server: {auth.state.message}</p>
    <Button
      variant="primary"
      onclick={() => {
        void auth.check();
      }}
    >
      Retry
    </Button>
  {:else if auth.state.kind === 'unauthenticated'}
    <LoginForm
      busy={auth.state.busy}
      error={auth.state.error}
      onSubmit={(password: string) => {
        void auth.login(password);
      }}
    />
  {/if}
</main>

<style>
  .page {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    min-height: 100dvh;
    padding: 0 16px;
  }

  .title {
    margin: 0;
    font-size: var(--text-md);
  }

  .text {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  .command {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-sm);
    background: var(--color-surface-hover);
    font-size: var(--text-sm);
    user-select: all;
  }
</style>
