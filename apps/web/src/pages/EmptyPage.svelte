<script lang="ts">
  import FolderOpen from '@lucide/svelte/icons/folder-open';
  import Button from '../components/atoms/Button.svelte';
  import Icon from '../components/atoms/Icon.svelte';
  import ProjectListItem from '../components/molecules/ProjectListItem.svelte';
  import { baseName } from '../lib/core/tabs.ts';
  import { getMachinesStore, getProjectsStore } from '../lib/state/context.ts';
  import { projectMachine } from './projectMachine.ts';

  interface Props {
    onOpenFolder: () => void;
    onSelectProject: (id: string) => void;
  }

  let { onOpenFolder, onSelectProject }: Props = $props();

  const projects = getProjectsStore();
  const machines = getMachinesStore();

  const RECENT_LIMIT = 8;
  const recent = $derived(projects.recent.slice(0, RECENT_LIMIT));
</script>

<div class="page">
  <div class="card">
    <h1 class="title">Open a folder</h1>
    <p class="text">Each folder on this machine gets its own board for notes and agents.</p>
    <Button variant="primary" size="lg" onclick={onOpenFolder}>
      <Icon icon={FolderOpen} size={18} />
      Open folder…
    </Button>
    {#if recent.length > 0}
      <h2 class="recent-title">Recent</h2>
      <div class="recent">
        {#each recent as project (project.id)}
          <ProjectListItem
            name={baseName(project.path)}
            path={projects.pathOf(project)}
            open={project.open}
            {...projectMachine(projects, machines, project)}
            onSelect={() => {
              onSelectProject(project.id);
            }}
          />
        {/each}
      </div>
    {/if}
  </div>
</div>

<style>
  .page {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    place-items: center;
    height: 100%;
    padding: var(--space-4);
    overflow-y: auto;
    background: var(--color-canvas);
  }

  .card {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    width: min(440px, 100%);
  }

  .title {
    margin: 0;
    font-size: 1.375rem;
    font-weight: var(--weight-medium);
  }

  .text {
    margin: 0 0 var(--space-2);
    color: var(--color-ink-muted);
    font-size: var(--text-sm);
    text-align: center;
  }

  .recent-title {
    align-self: flex-start;
    margin: var(--space-5) 0 0;
    color: var(--color-ink-muted);
    font-size: var(--text-xs);
    font-weight: var(--weight-medium);
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }

  .recent {
    display: flex;
    flex-direction: column;
    width: 100%;
  }
</style>
