import type { AgentId } from '@modelboard/shared';
import { untrack } from 'svelte';
import { isOverlayRoute, sessionPath } from '../lib/routing/routes.ts';
import type { Router } from '../lib/routing/router.svelte.ts';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';

/**
 * Takes the page from the chat it shows to the one that continues it, once a message the owner
 * sent here arrives there. One that arrived before the owner came to this chat does not count:
 * they came to read it. Text in the composer, or something lying over the chat (`uncovered`
 * false, an overlay route), delays the move until it is gone.
 */
export const followContinuation = (
  agents: AgentsStore,
  router: Router,
  chat: () => AgentId | null,
  uncovered: () => boolean = () => true,
): void => {
  $effect(() => {
    const id = chat();
    if (id !== null) {
      untrack(() => {
        agents.forgetContinuation(id);
      });
    }
  });

  $effect(() => {
    const id = chat();
    const next = id === null ? undefined : agents.continuedIn.get(id);
    const agent = next === undefined ? undefined : agents.get(next);
    if (id === null || !agent || !uncovered() || isOverlayRoute(router.route)) return;
    if ((agents.drafts.get(id) ?? '').trim() !== '' || agents.draftAttachments.has(id)) return;
    untrack(() => {
      router.navigate(sessionPath(agent.id, agent.taskId), { replace: true });
    });
  });
};
