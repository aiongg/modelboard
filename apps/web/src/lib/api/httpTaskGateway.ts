import {
  AgentResponse,
  apiPaths,
  AskResponse,
  BoardSlotsResponse,
  CatchupRefreshResponse,
  ClosedTasksResponse,
  CreateTaskResponse,
  ListTasksResponse,
  MergeTaskResponse,
  StartTaskSessionResponse,
  TaskDependenciesResponse,
  TaskDetailResponse,
  TaskResponse,
} from '@modelboard/shared';
import type { MachineRoutes } from '../ports/machines.ts';
import type { BoardSlotGateway, TaskGateway } from '../ports/taskGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpTaskGateway = (http: HttpClient, routes?: MachineRoutes): TaskGateway => ({
  async listTasks(projectId, lifecycle) {
    const response = await http.get(apiPaths.projectTasks(projectId, lifecycle), ListTasksResponse);
    routes?.follow(projectId, [
      ...response.tasks.map((t) => t.id),
      ...response.asks.map((a) => a.id),
      ...response.sessions.map((s) => s.id),
    ]);
    return response;
  },
  async listClosed(machine) {
    const { tasks } = await http.on(machine).get(apiPaths.closedTasks(), ClosedTasksResponse);
    routes?.assign(
      machine,
      tasks.map((t) => t.id),
    );
    return tasks;
  },
  async getTask(id) {
    const detail = await http.get(apiPaths.task(id), TaskDetailResponse);
    routes?.follow(id, [
      ...detail.cards.map((c) => c.id),
      ...detail.asks.map((a) => a.id),
      ...detail.children.map((t) => t.id),
      ...detail.sessions.map((s) => s.id),
    ]);
    return detail;
  },
  async createTask(projectId, input) {
    routes?.follow(projectId, [input.id, ...(input.briefItemId ? [input.briefItemId] : [])]);
    return http.post(apiPaths.projectTasks(projectId), input, CreateTaskResponse);
  },
  async updateTask(id, patch) {
    return (await http.patch(apiPaths.task(id), patch, TaskResponse)).task;
  },
  async closeTask(id, input) {
    return (await http.post(apiPaths.taskClose(id), input, TaskResponse)).task;
  },
  async reopenTask(id, comment) {
    return (await http.post(apiPaths.taskReopen(id), { comment }, TaskResponse)).task;
  },
  async mergeTask(id, into) {
    return http.post(apiPaths.taskMerge(id), { into }, MergeTaskResponse);
  },
  async markSeen(id) {
    return (await http.post(apiPaths.taskSeen(id), {}, TaskResponse)).task;
  },
  async startSession(id, input) {
    routes?.follow(id, [input.sessionId]);
    return http.post(apiPaths.taskSessions(id), input, StartTaskSessionResponse);
  },
  async adopt(id, agentId) {
    return (await http.post(apiPaths.taskAdopt(id), { agentId }, AgentResponse)).agent;
  },
  async closeChat(agentId, requestedAt) {
    return (await http.post(apiPaths.agentClose(agentId), { requestedAt }, AgentResponse)).agent;
  },
  async setDependencies(id, dependsOn) {
    await http.put(apiPaths.taskDependencies(id), { dependsOn }, TaskDependenciesResponse);
  },
  async changeBrief(id, changeId, text) {
    return (await http.put(apiPaths.taskBrief(id), { changeId, text }, TaskResponse)).task;
  },
  async answerAsk(id, answer) {
    return (await http.post(apiPaths.askAnswer(id), answer, AskResponse)).ask;
  },
  async refreshCatchup(id) {
    return http.post(apiPaths.taskCatchupRefresh(id), {}, CatchupRefreshResponse);
  },
});

/** Board slots are this instance's own, so they never go to a machine. */
export const createHttpBoardSlotGateway = (http: HttpClient): BoardSlotGateway => ({
  async list() {
    return (await http.on(null).get(apiPaths.boardSlots(), BoardSlotsResponse)).slots;
  },
  async place(ref, index) {
    return (
      await http.on(null).post(apiPaths.boardSlotsPlace(), { ref, index }, BoardSlotsResponse)
    ).slots;
  },
  async remove(ref) {
    return (await http.on(null).post(apiPaths.boardSlotsRemove(), { ref }, BoardSlotsResponse))
      .slots;
  },
});
