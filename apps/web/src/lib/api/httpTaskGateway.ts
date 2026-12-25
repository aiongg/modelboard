import {
  AccountSwitchPlanResponse,
  AccountSwitchResponse,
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
  TaskHandoffsResponse,
  TaskResponse,
} from '@modelboard/shared';
import type { BoardSlotGateway, TaskGateway } from '../ports/taskGateway.ts';
import type { HttpClient } from './httpClient.ts';

export const createHttpTaskGateway = (http: HttpClient): TaskGateway => ({
  async listTasks(projectId, lifecycle) {
    return http.get(apiPaths.projectTasks(projectId, lifecycle), ListTasksResponse);
  },
  async listClosed() {
    const { tasks } = await http.get(apiPaths.closedTasks(), ClosedTasksResponse);
    return tasks;
  },
  async getTask(id) {
    return http.get(apiPaths.task(id), TaskDetailResponse);
  },
  async listHandoffs(id) {
    return (await http.get(apiPaths.taskHandoffs(id), TaskHandoffsResponse)).handoffs;
  },
  async createTask(projectId, input) {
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
  async previewAccountSwitch(id, account, handoffAboveTokens) {
    const query = { ...(account !== null && { account }), handoffAboveTokens };
    const path = apiPaths.taskAccountSwitch(id, query);
    return (await http.get(path, AccountSwitchPlanResponse)).plan;
  },
  async switchAccount(id, input) {
    return http.post(apiPaths.taskAccountSwitch(id), input, AccountSwitchResponse);
  },
  async markSeen(id) {
    return (await http.post(apiPaths.taskSeen(id), {}, TaskResponse)).task;
  },
  async startSession(id, input) {
    return http.post(apiPaths.taskSessions(id), input, StartTaskSessionResponse);
  },
  async adopt(id, agentId) {
    return (await http.post(apiPaths.taskAdopt(id), { agentId }, AgentResponse)).agent;
  },
  async closeChat(agentId, requestedAt) {
    return (await http.post(apiPaths.agentClose(agentId), { requestedAt }, AgentResponse)).agent;
  },
  async reopenChat(agentId) {
    return (await http.post(apiPaths.agentReopen(agentId), {}, AgentResponse)).agent;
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
  async removeMany(refs) {
    return (await http.on(null).post(apiPaths.boardSlotsRemoveMany(), { refs }, BoardSlotsResponse))
      .slots;
  },
  async restore(slots) {
    return (await http.on(null).post(apiPaths.boardSlotsRestore(), { slots }, BoardSlotsResponse))
      .slots;
  },
});
