<script lang="ts">
  import {
    PROJECT_COLORS,
    ProjectKey as ProjectKeySchema,
    type ProjectColor,
    type ProjectId,
    type ProjectKey,
  } from '@modelboard/shared';
  import { errorMessage } from '../../lib/ports/errors.ts';

  interface ProjectRow {
    id: ProjectId;
    label: string;
    path: string;
    key: string;
    color: ProjectColor;
    /** Why the project cannot be deleted now (`3 open tasks`); null when it can. */
    deleteBlock: string | null;
    /** Every folder of the project, on any machine; more than one when combined. */
    folders: readonly { id: ProjectId; path: string; machineName: string | null }[];
  }

  interface Props {
    projects: readonly ProjectRow[];
    /** Rejects with the server's reason, e.g. a key another project has. */
    onSave: (id: ProjectId, patch: { key?: ProjectKey; color?: ProjectColor }) => Promise<void>;
    /** Puts `id`'s project into `target`'s, which keeps its name, key and colour. */
    onCombine: (id: ProjectId, target: ProjectId) => void;
    /** Takes a folder out of the project it is combined into, or matched into by its remote. */
    onSeparate: (id: ProjectId) => void;
    /** Deletes the project; its closed tasks and chats stay searchable. */
    onDelete: (id: ProjectId) => Promise<void>;
    /** Opens Edit groups: the owner's folders of projects. */
    onEditGroups: () => void;
  }

  let { projects, onSave, onCombine, onSeparate, onDelete, onEditGroups }: Props = $props();

  /** The project whose delete is waiting for a confirm. */
  let confirming = $state<ProjectId | null>(null);

  async function run(id: ProjectId, action: () => Promise<void>) {
    busy = id;
    errors[id] = undefined;
    try {
      await action();
    } catch (error) {
      errors[id] = errorMessage(error);
    } finally {
      busy = null;
      confirming = null;
    }
  }

  /** Keys typed and not saved yet, by project. */
  let drafts = $state<Record<string, string | undefined>>({});
  let errors = $state<Record<string, string | undefined>>({});
  let busy = $state<ProjectId | null>(null);

  async function save(id: ProjectId, patch: { key?: ProjectKey; color?: ProjectColor }) {
    busy = id;
    errors[id] = undefined;
    try {
      await onSave(id, patch);
      if (patch.key !== undefined) drafts[id] = undefined;
    } catch (error) {
      errors[id] = errorMessage(error);
    } finally {
      busy = null;
    }
  }

  function commitKey(project: ProjectRow) {
    const draft = drafts[project.id];
    if (draft === undefined || draft === project.key) {
      drafts[project.id] = undefined;
      return;
    }
    const parsed = ProjectKeySchema.safeParse(draft);
    if (!parsed.success) {
      errors[project.id] = 'Use 2 to 4 capital letters.';
      return;
    }
    void save(project.id, { key: parsed.data });
  }
</script>

<div class="projects">
  <button type="button" class="groups" onclick={onEditGroups}>
    <span class="groups-label">Edit groups</span>
    <span class="groups-hint">Put projects in folders</span>
  </button>
  <p class="hint">A key starts the task numbers, as in MD-12. Each key is used by one project.</p>
  {#each projects as project (project.id)}
    <section class="project" style:--project="var(--project-{project.color})">
      <div class="head">
        <span class="swatch"></span>
        <span class="name">{project.label}</span>
      </div>
      {#each project.folders as folder (folder.id)}
        <div class="path">
          <span class="folder">{folder.path}</span>
          {#if folder.machineName}<span class="machine">{folder.machineName}</span>{/if}
          {#if project.folders.length > 1}
            <button
              type="button"
              class="link"
              onclick={() => {
                onSeparate(folder.id);
              }}
            >
              Separate
            </button>
          {/if}
        </div>
      {/each}
      <label class="field">
        <span class="caption">Key</span>
        <input
          class="key-input"
          value={drafts[project.id] ?? project.key}
          maxlength="4"
          autocapitalize="characters"
          autocomplete="off"
          spellcheck="false"
          disabled={busy === project.id}
          aria-invalid={errors[project.id] !== undefined}
          oninput={(event) => {
            drafts[project.id] = event.currentTarget.value.toUpperCase();
            errors[project.id] = undefined;
          }}
          onblur={() => {
            commitKey(project);
          }}
          onkeydown={(event) => {
            if (event.key === 'Enter') event.currentTarget.blur();
          }}
        />
      </label>
      <div class="field">
        <span class="caption">Colour</span>
        <div class="colors" role="radiogroup" aria-label="Colour of {project.label}">
          {#each PROJECT_COLORS as color (color)}
            <button
              type="button"
              class="color"
              role="radio"
              aria-checked={project.color === color}
              aria-label={color}
              style:--project="var(--project-{color})"
              disabled={busy === project.id}
              onclick={() => {
                if (project.color !== color) void save(project.id, { color });
              }}
            ></button>
          {/each}
        </div>
      </div>
      {#if projects.length > 1}
        <label class="field">
          <span class="caption">Combine with…</span>
          <select
            class="combine"
            value=""
            onchange={(event) => {
              const target = event.currentTarget.value as ProjectId;
              event.currentTarget.value = '';
              if (target !== ('' as string)) onCombine(project.id, target);
            }}
          >
            <option value="">Choose a project</option>
            {#each projects.filter((p) => p.id !== project.id) as other (other.id)}
              <option value={other.id}>{other.key} · {other.label}</option>
            {/each}
          </select>
        </label>
      {/if}
      <div class="delete">
        {#if confirming === project.id}
          <span class="confirm">Delete {project.label}? Its closed tasks stay searchable.</span>
          <button
            type="button"
            class="danger"
            disabled={busy === project.id}
            onclick={() => {
              void run(project.id, () => onDelete(project.id));
            }}
          >
            Delete
          </button>
          <button
            type="button"
            class="link"
            onclick={() => {
              confirming = null;
            }}
          >
            Cancel
          </button>
        {:else}
          <button
            type="button"
            class="danger"
            disabled={busy === project.id || project.deleteBlock !== null}
            onclick={() => {
              confirming = project.id;
            }}
          >
            Delete project
          </button>
          {#if project.deleteBlock}<span class="reason">
              Can't delete: {project.deleteBlock}.
            </span>{/if}
        {/if}
      </div>
      {#if errors[project.id]}
        <p class="error" role="alert">{errors[project.id]}</p>
      {/if}
    </section>
  {/each}
</div>

<style>
  .projects {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }

  .groups {
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: 2px;
    padding: var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: var(--color-ink);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }

  .groups:hover {
    background: var(--color-surface-hover);
  }

  .groups-label {
    color: var(--color-accent);
    font-weight: var(--weight-medium);
  }

  .groups-hint {
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .hint {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .project {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    padding: var(--space-3);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
  }

  .head {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    font-weight: var(--weight-medium);
  }

  .swatch {
    flex: none;
    width: 12px;
    height: 12px;
    border-radius: 50%;
    background: var(--project);
  }

  .path {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .folder {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .machine {
    flex: none;
  }

  .link {
    flex: none;
    margin-left: auto;
    padding: var(--space-1) var(--space-2);
    border: 0;
    background: transparent;
    color: var(--color-accent, inherit);
    font: inherit;
    text-decoration: underline;
    cursor: pointer;
  }

  .reason {
    margin: 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
  }

  .delete {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2);
  }

  .confirm {
    font-size: var(--text-sm);
  }

  .danger {
    padding: var(--space-1) var(--space-3);
    border: 1px solid var(--color-danger, #c2413a);
    border-radius: var(--radius-sm);
    background: transparent;
    color: var(--color-danger, #c2413a);
    font: inherit;
    cursor: pointer;
  }

  .danger:disabled {
    border-color: var(--color-border-strong);
    color: var(--color-ink-muted);
    cursor: default;
  }

  .combine {
    max-width: 100%;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    font: inherit;
    font-size: max(16px, var(--text-sm));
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

  .key-input {
    width: 6em;
    padding: var(--space-1) var(--space-2);
    border: 1px solid var(--color-border-strong);
    border-radius: var(--radius-sm);
    background: var(--color-surface);
    color: inherit;
    /* 16px keeps iOS from zooming in on focus. */
    font: inherit;
    font-size: max(16px, var(--text-sm));
    letter-spacing: 0.05em;
  }

  .key-input[aria-invalid='true'] {
    border-color: var(--color-danger, #c2413a);
  }

  .colors {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }

  .color {
    width: 36px;
    height: 36px;
    padding: 0;
    border: 2px solid transparent;
    border-radius: 50%;
    background: var(--project);
    background-clip: content-box;
    box-shadow: inset 0 0 0 3px var(--color-surface);
    cursor: pointer;
  }

  .color[aria-checked='true'] {
    border-color: var(--color-ink);
  }

  .error {
    margin: 0;
    color: var(--color-danger, #c2413a);
    font-size: var(--text-sm);
  }
</style>
