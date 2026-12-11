import {
  fileMedia,
  GRID_SIZE,
  ITEM_KIND_SPECS,
  MESSAGE_ATTACHMENTS_MAX,
  newUploadId,
  UPLOAD_MAX_BYTES,
  uploadPath,
  type AgentId,
  type ItemId,
  type Size,
  type WorkspaceId,
} from '@modelboard/shared';
import type { AgentsStore } from '../lib/state/agentsStore.svelte.ts';
import type { BoardStore } from '../lib/state/boardStore.svelte.ts';
import type { UploadsStore } from '../lib/state/uploadsStore.svelte.ts';

/** Images open small beside the agent, in portrait for phone screenshots. */
const IMAGE_WINDOW: Size = { width: 288, height: 384 };

export interface AgentUploadActions {
  /** Shows each file in a new window right of the agent's, attaches it, and uploads it. */
  attach(files: readonly File[]): void;
  retry(itemId: ItemId): void;
  /** Takes the item out of the draft; one still uploading is cancelled and its window closed. */
  detach(itemId: ItemId): void;
}

export const agentUploadActions = (
  board: BoardStore,
  agents: AgentsStore,
  uploads: UploadsStore,
  workspaceId: WorkspaceId,
  agentId: AgentId,
): AgentUploadActions => ({
  attach(files) {
    const window = [...board.items.values()].find(
      (item) => item.kind === 'agent' && item.data.agentId === agentId,
    );
    let room = MESSAGE_ATTACHMENTS_MAX - (agents.draftAttachments.get(agentId)?.length ?? 0);
    let x = window ? window.x + window.width + GRID_SIZE : 0;
    const y = window?.y ?? 0;
    const problems: string[] = [];
    for (const file of files) {
      const name = file.name === '' ? 'file' : file.name;
      if (file.size > UPLOAD_MAX_BYTES) {
        problems.push(`${name} is over ${String(UPLOAD_MAX_BYTES / 1024 / 1024)} MB`);
        continue;
      }
      if (room <= 0) {
        problems.push(`${name}: a message takes ${String(MESSAGE_ATTACHMENTS_MAX)} items at most`);
        continue;
      }
      const uploadId = newUploadId();
      const path = uploadPath(uploadId, name);
      const size =
        fileMedia(path)?.kind === 'image' ? IMAGE_WINDOW : ITEM_KIND_SPECS.file.defaultSize;
      const itemId = board.createFileAt({ x, y, ...size }, path);
      if (itemId === null) {
        problems.push(`${name}: the board hasn't loaded yet`);
        continue;
      }
      x += size.width + GRID_SIZE;
      room -= 1;
      agents.attachItem(agentId, itemId);
      uploads.start({ itemId, uploadId, workspaceId, name, file });
    }
    if (problems.length > 0) agents.showError(agentId, `Couldn't attach ${problems.join('; ')}`);
  },
  retry(itemId) {
    uploads.retry(itemId);
  },
  detach(itemId) {
    if (uploads.cancel(itemId)) board.deleteItem(itemId, { undoable: false });
    agents.detachItem(agentId, itemId);
  },
});
