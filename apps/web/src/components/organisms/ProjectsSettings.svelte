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
  }

  interface Props {
    projects: readonly ProjectRow[];
    /** Rejects with the server's reason, e.g. a key another project has. */
    onSave: (id: ProjectId, patch: { key?: ProjectKey; color?: ProjectColor }) => Promise<void>;
  }

  let { projects, onSave }: Props = $props();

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
  <p class="hint">A key starts the task numbers, as in MD-12. Each key is used by one project.</p>
  {#each projects as project (project.id)}
    <section class="project" style:--project="var(--project-{project.color})">
      <div class="head">
        <span class="swatch"></span>
        <span class="name">{project.label}</span>
      </div>
      <div class="path">{project.path}</div>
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
    overflow: hidden;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    text-overflow: ellipsis;
    white-space: nowrap;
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
