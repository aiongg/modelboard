<script lang="ts">
  import type { McpServer, McpServerStatus, ProjectId } from '@modelboard/shared';
  import {
    emptyMcpForm,
    formFromServer,
    mcpFormChanged,
    mcpStatusLabel,
    projectsInFolder,
    scopeLabel,
    type McpForm,
    type OAuthReturn,
  } from '../../lib/core/mcpForm.ts';
  import { errorMessage } from '../../lib/ports/errors.ts';
  import type { TextDrafts } from '../../lib/state/textDrafts.svelte.ts';

  interface Props {
    servers: readonly McpServer[];
    loaded: boolean;
    error: string | null;
    projects: readonly { id: ProjectId; key: string; label: string; path: string }[];
    /** The key of a project, for the scope of a server. */
    projectKey: (id: ProjectId) => string;
    /** The hub's home folder, so paths in the list read as `~/…`. */
    home: string;
    statusOf: (serverId: string) => McpServerStatus | undefined;
    /** Whether the server has a stored key. */
    hasKey: (serverId: string) => boolean;
    /** Keeps the form across reloads. The key being typed is never kept. */
    drafts: TextDrafts;
    newId: () => string;
    /** The result of a sign-in the browser just came back from. */
    notice: OAuthReturn | null;
    /** Starts the sign-in; the browser leaves this page. */
    onConnect: (id: string) => Promise<void>;
    onDisconnect: (id: string) => Promise<void>;
    /** Rejects with the reason to show. `key` is empty when the field was left alone. */
    onSave: (form: McpForm, key: string) => Promise<void>;
    onToggle: (server: McpServer, on: boolean) => Promise<void>;
    /** Asks the host to connect to the server again. */
    onCheck: (id: string) => Promise<void>;
    onRemove: (id: string) => Promise<void>;
  }

  let {
    servers,
    loaded,
    error,
    projects,
    projectKey,
    home,
    statusOf,
    hasKey,
    drafts,
    newId,
    notice,
    onConnect,
    onDisconnect,
    onSave,
    onToggle,
    onCheck,
    onRemove,
  }: Props = $props();

  const NEW_DRAFT = 'mcp:new';
  const draftKey = (id: string, isNew: boolean): string => (isNew ? NEW_DRAFT : `mcp:${id}`);

  const readDraft = (key: string): McpForm | null => {
    const text = drafts.get(key);
    if (text === '') return null;
    try {
      const value = JSON.parse(text) as Partial<McpForm>;
      return typeof value.id === 'string' ? { ...emptyMcpForm(value.id), ...value } : null;
    } catch {
      return null;
    }
  };

  const restored = readDraft(NEW_DRAFT);
  let form = $state<McpForm | null>(restored);
  let isNew = $state(restored !== null);
  /** What is typed in the key field. Not in the form, so it is never saved to a draft. */
  let typedKey = $state('');
  let formError = $state<string | null>(null);
  let rowError = $state<string | null>(null);
  let busy = $state(false);
  let confirming = $state(false);
  let disconnecting = $state(false);

  const saved = $derived(form && !isNew ? servers.find((s) => s.id === form?.id) : undefined);

  async function connect() {
    if (!form) return;
    busy = true;
    formError = null;
    try {
      await onConnect(form.id);
    } catch (e) {
      formError = errorMessage(e);
      busy = false;
    }
  }

  async function disconnect() {
    if (!form) return;
    busy = true;
    formError = null;
    try {
      await onDisconnect(form.id);
    } catch (e) {
      formError = errorMessage(e);
    } finally {
      busy = false;
      disconnecting = false;
    }
  }

  function changeTransport() {
    if (form?.transport === 'stdio' && form.auth === 'oauth') form.auth = 'none';
  }

  $effect(() => {
    if (form) drafts.set(draftKey(form.id, isNew), JSON.stringify($state.snapshot(form)));
  });

  function open(server: McpServer | null) {
    const id = server?.id ?? newId();
    const fresh = server ? formFromServer(server) : emptyMcpForm(id);
    isNew = server === null;
    form = readDraft(draftKey(id, isNew)) ?? fresh;
    typedKey = '';
    formError = null;
    confirming = false;
    disconnecting = false;
  }

  function close() {
    if (form) drafts.set(draftKey(form.id, isNew), '');
    form = null;
    typedKey = '';
  }

  async function save() {
    if (!form) return;
    busy = true;
    formError = null;
    try {
      await onSave($state.snapshot(form), typedKey);
      close();
    } catch (e) {
      formError = errorMessage(e);
    } finally {
      busy = false;
    }
  }

  async function remove() {
    if (!form) return;
    busy = true;
    formError = null;
    try {
      await onRemove(form.id);
      close();
    } catch (e) {
      formError = errorMessage(e);
    } finally {
      busy = false;
      confirming = false;
    }
  }

  async function toggle(server: McpServer, on: boolean) {
    rowError = null;
    try {
      await onToggle(server, on);
    } catch (e) {
      rowError = errorMessage(e);
    }
  }

  async function check(server: McpServer) {
    rowError = null;
    try {
      await onCheck(server.id);
    } catch (e) {
      rowError = errorMessage(e);
    }
  }

  const sortedProjects = $derived([...projects].sort((a, b) => a.label.localeCompare(b.label)));
  const folderMatches = $derived(form ? projectsInFolder(form.folder, projects) : []);

  function toggleProject(id: ProjectId, on: boolean) {
    if (!form) return;
    const rest = form.projectIds.filter((p) => p !== id);
    form.projectIds = on ? [...rest, id] : rest;
  }

  const AUTH_LABEL = { none: 'No auth', api_key: 'API key', oauth: 'OAuth' } as const;
</script>

<div class="mcp">
  {#if form}
    <form
      class="form"
      onsubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      <h3>{isNew ? 'Add MCP server' : 'Edit MCP server'}</h3>

      <label class="field">
        <span class="caption">Name</span>
        <input
          bind:value={form.name}
          autocapitalize="none"
          autocomplete="off"
          spellcheck="false"
          placeholder="github"
        />
        <span class="help">Lower-case letters, digits, - and _. Tools are named after it.</span>
      </label>

      <label class="field">
        <span class="caption">Available in</span>
        <select bind:value={form.scopeKind}>
          <option value="all">All projects</option>
          <option value="projects">Selected projects</option>
          <option value="folder">Projects in a folder</option>
        </select>
      </label>

      {#if form.scopeKind === 'projects'}
        <fieldset class="projects">
          <legend class="caption">Projects</legend>
          {#each sortedProjects as project (project.id)}
            <label class="check">
              <input
                type="checkbox"
                checked={form.projectIds.includes(project.id)}
                onchange={(event) => {
                  toggleProject(project.id, event.currentTarget.checked);
                }}
              />
              <span>{project.label}</span>
            </label>
          {/each}
        </fieldset>
      {:else if form.scopeKind === 'folder'}
        <label class="field">
          <span class="caption">Folder</span>
          <input
            bind:value={form.folder}
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            placeholder="/home/me/src"
          />
          <span class="help">
            {#if form.folder.trim() === ''}
              Every project whose folder is this one or inside it.
            {:else if folderMatches.length === 0}
              No project is in this folder yet.
            {:else}
              Matches: {folderMatches.map((p) => p.key).join(', ')}
            {/if}
          </span>
        </label>
      {/if}

      <label class="field">
        <span class="caption">Transport</span>
        <select bind:value={form.transport} onchange={changeTransport}>
          <option value="http">HTTP</option>
          <option value="stdio">Command (stdio)</option>
        </select>
      </label>

      {#if form.transport === 'http'}
        <label class="field">
          <span class="caption">URL</span>
          <input
            type="url"
            bind:value={form.url}
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            placeholder="https://example.com/mcp"
          />
        </label>
      {:else}
        <label class="field">
          <span class="caption">Command</span>
          <input
            bind:value={form.command}
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            placeholder="npx"
          />
        </label>
        <label class="field">
          <span class="caption">Arguments, one per line</span>
          <textarea
            bind:value={form.args}
            rows="3"
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"></textarea>
        </label>
      {/if}

      <label class="field">
        <span class="caption">Authentication</span>
        <select bind:value={form.auth}>
          <option value="none">None</option>
          <option value="api_key">API key</option>
          <option value="oauth" disabled={form.transport === 'stdio'}>OAuth</option>
        </select>
      </label>

      {#if form.auth === 'api_key'}
        <label class="field">
          <span class="caption">{form.transport === 'http' ? 'Header name' : 'Variable name'}</span>
          <input
            bind:value={form.keyName}
            autocapitalize="none"
            autocomplete="off"
            spellcheck="false"
            placeholder={form.transport === 'http' ? 'Authorization' : 'API_KEY'}
          />
        </label>
        {#if form.transport === 'http'}
          <label class="check">
            <input type="checkbox" bind:checked={form.bearer} />
            <span>Send as “Bearer &lt;key&gt;”</span>
          </label>
        {/if}
        <label class="field">
          <span class="caption">Key</span>
          <input
            type="password"
            bind:value={typedKey}
            autocomplete="new-password"
            autocapitalize="none"
            spellcheck="false"
            placeholder={!isNew && hasKey(form.id) ? 'Saved. Type to replace.' : 'Paste the key'}
          />
          <span class="help">
            {!isNew && hasKey(form.id)
              ? 'Saved. It is never shown again.'
              : 'It is stored encrypted and never shown again.'}
          </span>
        </label>
      {:else if form.auth === 'oauth'}
        {#if saved === undefined || mcpFormChanged(form, saved)}
          <p class="help">Save first, then Connect.</p>
        {:else}
          <div class="actions">
            {#if saved.oauthSecretId !== null}
              <span class="confirm">Signed in.</span>
              {#if disconnecting}
                <span class="confirm">Disconnect {form.name}?</span>
                <button
                  type="button"
                  class="danger"
                  disabled={busy}
                  onclick={() => void disconnect()}
                >
                  Disconnect
                </button>
                <button
                  type="button"
                  class="secondary"
                  onclick={() => {
                    disconnecting = false;
                  }}
                >
                  Keep
                </button>
              {:else}
                <button
                  type="button"
                  class="danger"
                  disabled={busy}
                  onclick={() => {
                    disconnecting = true;
                  }}
                >
                  Disconnect
                </button>
              {/if}
            {:else}
              <button
                type="button"
                class="secondary"
                disabled={busy}
                onclick={() => void connect()}
              >
                Connect
              </button>
            {/if}
          </div>
        {/if}
      {/if}

      <label class="check">
        <input type="checkbox" bind:checked={form.enabled} />
        <span>Enabled</span>
      </label>

      {#if formError}<p class="error" role="alert">{formError}</p>{/if}

      <div class="actions">
        <button type="submit" class="primary" disabled={busy}>Save</button>
        <button type="button" class="secondary" disabled={busy} onclick={close}>Cancel</button>
      </div>

      {#if !isNew}
        <div class="actions">
          {#if confirming}
            <span class="confirm">Delete {form.name}? Its key is deleted too.</span>
            <button type="button" class="danger" disabled={busy} onclick={() => void remove()}>
              Delete
            </button>
            <button
              type="button"
              class="secondary"
              onclick={() => {
                confirming = false;
              }}
            >
              Keep
            </button>
          {:else}
            <button
              type="button"
              class="danger"
              disabled={busy}
              onclick={() => {
                confirming = true;
              }}
            >
              Delete server
            </button>
          {/if}
        </div>
      {/if}
    </form>
  {:else}
    {#if notice}
      <p class={notice.kind === 'error' ? 'error' : 'help'} role="status">{notice.message}</p>
    {/if}
    {#if error}<p class="error" role="alert">{error}</p>{/if}
    {#if rowError}<p class="error" role="alert">{rowError}</p>{/if}
    {#if loaded && servers.length === 0}
      <p class="help">No MCP servers yet.</p>
    {/if}
    <ul class="list">
      {#each servers as server (server.id)}
        {@const status = statusOf(server.id)}
        <li class="row">
          <button
            type="button"
            class="open"
            onclick={() => {
              open(server);
            }}
          >
            <span
              class="dot"
              class:ok={server.enabled && status?.state === 'connected'}
              class:bad={server.enabled && status?.state === 'error'}
            ></span>
            <span class="text">
              <span class="name">{server.name}</span>
              <span class="meta">
                {scopeLabel(server.scope, projectKey, home)} ·
                {server.transport === 'http' ? 'HTTP' : 'stdio'} · {AUTH_LABEL[server.auth]} · {mcpStatusLabel(
                  server,
                  status,
                )}
              </span>
            </span>
          </button>
          <button
            type="button"
            class="check-now"
            disabled={status?.state === 'checking'}
            onclick={() => void check(server)}
          >
            Check now
          </button>
          <input
            type="checkbox"
            class="switch"
            role="switch"
            aria-label="Enable {server.name}"
            checked={server.enabled}
            onchange={(event) => void toggle(server, event.currentTarget.checked)}
          />
        </li>
      {/each}
    </ul>
    <button
      type="button"
      class="primary"
      onclick={() => {
        open(null);
      }}
    >
      Add server
    </button>
    <p class="help">Agents on paired machines don't get these tools yet.</p>
    <p class="help">A server that echoes its key in tool output can expose it to agents.</p>
  {/if}
</div>

<style>
  .mcp,
  .form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  h3 {
    margin: 0;
    font-size: var(--text-base);
  }

  .list {
    display: flex;
    flex-direction: column;
    margin: 0;
    padding: 0;
    list-style: none;
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding-right: var(--space-3);
  }

  .row + .row {
    border-top: 1px solid var(--color-border-strong);
  }

  .open {
    display: flex;
    flex: 1;
    align-items: center;
    gap: var(--space-2);
    min-width: 0;
    padding: var(--space-3);
    border: 0;
    background: transparent;
    color: inherit;
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .dot {
    flex: none;
    width: 10px;
    height: 10px;
    border-radius: 50%;
    background: var(--color-ink-muted);
  }

  .dot.ok {
    background: var(--color-success);
  }

  .dot.bad {
    background: var(--color-danger, #c2413a);
  }

  .text {
    display: flex;
    flex-direction: column;
    min-width: 0;
  }

  .name {
    font-weight: var(--weight-medium);
  }

  .meta,
  .help {
    margin: 0;
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .help {
    white-space: normal;
  }

  .check-now {
    flex: none;
    padding: 0 var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-ink-muted);
    font: inherit;
    font-size: var(--text-xs);
    cursor: pointer;
  }

  .projects {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
    margin: 0;
    padding: 0;
    border: 0;
  }

  .switch {
    flex: none;
    width: 20px;
    height: 20px;
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }

  .caption {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
  }

  input:not([type='checkbox']),
  select,
  textarea {
    max-width: 100%;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    /* 16px keeps iOS from zooming in on focus. */
    font: inherit;
    font-size: max(16px, var(--text-sm));
  }

  .check {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .confirm {
    font-size: var(--text-sm);
  }

  .primary,
  .secondary,
  .danger {
    align-self: flex-start;
    padding: var(--space-1) var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: transparent;
    color: inherit;
    font: inherit;
    cursor: pointer;
  }

  .primary {
    border-color: var(--color-accent, currentColor);
    color: var(--color-accent, inherit);
  }

  .danger {
    border-color: var(--color-danger, #c2413a);
    color: var(--color-danger, #c2413a);
  }

  button:disabled {
    color: var(--color-ink-muted);
    cursor: default;
  }

  .error {
    margin: 0;
    white-space: pre-line;
    color: var(--color-danger, #c2413a);
    font-size: var(--text-sm);
  }
</style>
