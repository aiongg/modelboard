import type {
  AccountSwitchResponse,
  Agent,
  Ask,
  BoardSlot,
  FolderTree,
  Task,
} from '@modelboard/shared';
import type { TaskWrite } from '../core/taskWrites.ts';
import type { ProjectFolderGateway } from '../ports/projectFolderGateway.ts';
import type { BoardSlotGateway, TaskGateway } from '../ports/taskGateway.ts';

/** Where the server's answers to writes go. */
export interface WriteAnswers {
  task(task: Task): void;
  /** A merge went through: the task merged into, and the one that closed. */
  merged(task: Task, merged: Task): void;
  /** A session a start made. */
  agent(agent: Agent): void;
  /** An account switch went through: the chats it changed, as stored. */
  accountSwitched(
    write: Extract<TaskWrite, { kind: 'switchAccount' }>,
    response: AccountSwitchResponse,
  ): void;
  ask(ask: Ask): void;
  slots(slots: readonly BoardSlot[]): void;
  folders(tree: FolderTree): void;
}

/** Sends one pending write and hands the answer to the stores before it leaves the queue. */
export const taskWriteSender =
  (
    tasks: TaskGateway,
    board: BoardSlotGateway,
    folders: ProjectFolderGateway,
    answers: WriteAnswers,
  ) =>
  async (write: TaskWrite): Promise<void> => {
    switch (write.kind) {
      case 'create':
        answers.task((await tasks.createTask(write.projectId, write.input)).task);
        return;
      case 'update':
        answers.task(await tasks.updateTask(write.taskId, write.patch));
        return;
      case 'close':
        answers.task(await tasks.closeTask(write.taskId, write.input));
        return;
      case 'reopen':
        answers.task(await tasks.reopenTask(write.taskId, write.comment));
        return;
      case 'brief':
        answers.task(await tasks.changeBrief(write.taskId, write.changeId, write.text));
        return;
      case 'seen':
        answers.task(await tasks.markSeen(write.taskId));
        return;
      case 'merge': {
        const { task, merged } = await tasks.mergeTask(write.taskId, write.into);
        answers.merged(task, merged);
        return;
      }
      case 'switchAccount': {
        const { id, account, handoffAboveTokens } = write;
        const input = { id, account, handoffAboveTokens };
        answers.accountSwitched(write, await tasks.switchAccount(write.taskId, input));
        return;
      }
      case 'start':
        answers.agent((await tasks.startSession(write.taskId, write.input)).agent);
        return;
      case 'adopt':
        answers.agent(await tasks.adopt(write.taskId, write.agentId));
        return;
      case 'closeChat':
        answers.agent(await tasks.closeChat(write.agentId, write.at));
        return;
      case 'reopenChat':
        answers.agent(await tasks.reopenChat(write.agentId));
        if (write.slot !== null) {
          answers.slots(await board.place({ kind: 'chat', id: write.agentId }, write.slot));
        }
        return;
      case 'answer':
        answers.ask(await tasks.answerAsk(write.askId, write.answer));
        return;
      case 'place':
        answers.slots(await board.place(write.ref, write.index));
        return;
      case 'remove':
        answers.slots(await board.remove(write.ref));
        return;
      case 'removeMany':
        answers.slots(await board.removeMany(write.refs));
        return;
      case 'restore':
        answers.slots(await board.restore(write.slots));
        return;
      case 'folderOp':
        answers.folders(await folders.apply(write.op));
        return;
    }
  };
