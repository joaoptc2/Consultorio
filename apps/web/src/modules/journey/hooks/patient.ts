/**
 * Patient-side queries and mutations (`/api/m/journey/me/*`). Task completion is optimistic: the
 * checkbox flips immediately and is rolled back if the API refuses.
 */
import type {
  JourneyExamDto,
  JourneyMeCurrentResponse,
  JourneyMeExamsResponse,
  JourneyMeTasksResponse,
  JourneyTaskDto,
  JourneyTaskPhase,
} from '@jornada/shared';
import { type QueryClient, type QueryKey, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/core/api';
import { journeyKeys, journeyPaths } from '../api';

export function useMyCurrentCase() {
  return useQuery({
    queryKey: journeyKeys.meCurrent,
    queryFn: ({ signal }) => api.get<JourneyMeCurrentResponse>(journeyPaths.meCurrent, { signal }),
  });
}

/** Tasks of a phase; without `phase` the API picks the patient's current phase. */
export function useMyTasks(phase: JourneyTaskPhase | null) {
  return useQuery({
    queryKey: journeyKeys.meTasks(phase ?? 'current'),
    queryFn: ({ signal }) => api.get<JourneyMeTasksResponse>(journeyPaths.meTasks, { signal, query: { phase: phase ?? undefined } }),
  });
}

export function useMyTask(id: string | null) {
  return useQuery({
    queryKey: journeyKeys.meTask(id ?? ''),
    queryFn: ({ signal }) => api.get<JourneyTaskDto>(journeyPaths.meTask(id!), { signal }),
    enabled: Boolean(id),
  });
}

export function useMyExams() {
  return useQuery({
    queryKey: journeyKeys.meExams,
    queryFn: ({ signal }) => api.get<JourneyMeExamsResponse>(journeyPaths.meExams, { signal }),
  });
}

type Snapshot = [QueryKey, unknown][];

/** Applies `completed` to every cached copy of the task (lists, single task, Home todo). */
export function applyTaskCompletion(qc: QueryClient, taskId: string, completed: boolean, phaseHint?: JourneyTaskPhase): Snapshot {
  const snapshot: Snapshot = [];
  const now = new Date().toISOString();

  for (const [key, data] of qc.getQueriesData<JourneyMeTasksResponse>({ queryKey: journeyKeys.meTasksAll })) {
    if (!data) continue;
    const task = data.items.find((i) => i.id === taskId);
    if (!task || Boolean(task.completedAt) === completed) continue;
    snapshot.push([key, data]);
    qc.setQueryData<JourneyMeTasksResponse>(key, {
      ...data,
      progress: { ...data.progress, done: Math.max(0, data.progress.done + (completed ? 1 : -1)) },
      items: data.items.map((i) => (i.id === taskId ? { ...i, completedAt: completed ? now : null, overdue: completed ? false : i.overdue } : i)),
    });
  }

  const single = qc.getQueryData<JourneyTaskDto>(journeyKeys.meTask(taskId));
  if (single && Boolean(single.completedAt) !== completed) {
    snapshot.push([journeyKeys.meTask(taskId), single]);
    qc.setQueryData<JourneyTaskDto>(journeyKeys.meTask(taskId), { ...single, completedAt: completed ? now : null });
  }

  const current = qc.getQueryData<JourneyMeCurrentResponse>(journeyKeys.meCurrent);
  if (current?.case && completed) {
    const c = current.case;
    const hasTodo = c.todo.some((item) => item.taskId === taskId);
    const phase = phaseHint ?? single?.phase;
    if (hasTodo || phase) {
      snapshot.push([journeyKeys.meCurrent, current]);
      qc.setQueryData<JourneyMeCurrentResponse>(journeyKeys.meCurrent, {
        case: {
          ...c,
          todo: c.todo.filter((item) => item.taskId !== taskId),
          tasks: phase ? { ...c.tasks, [phase]: { ...c.tasks[phase], done: Math.min(c.tasks[phase].total, c.tasks[phase].done + 1) } } : c.tasks,
        },
      });
    }
  }
  return snapshot;
}

function restore(qc: QueryClient, snapshot: Snapshot | undefined) {
  for (const [key, data] of snapshot ?? []) qc.setQueryData(key, data);
}

export interface CompleteTaskInput {
  taskId: string;
  phase?: JourneyTaskPhase;
  /** Required for `upload` tasks (files sent first through `POST /api/files`). */
  fileIds?: string[];
}

export function useCompleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, fileIds }: CompleteTaskInput) =>
      api.post<JourneyTaskDto>(journeyPaths.meTaskComplete(taskId), fileIds && fileIds.length > 0 ? { fileIds } : {}),
    onMutate: async ({ taskId, phase, fileIds }) => {
      // Uploads are not optimistic: the files must be accepted first.
      if (fileIds && fileIds.length > 0) return { snapshot: [] as Snapshot };
      await qc.cancelQueries({ queryKey: journeyKeys.me });
      return { snapshot: applyTaskCompletion(qc, taskId, true, phase) };
    },
    onError: (_error, _input, context) => restore(qc, context?.snapshot),
    onSuccess: (task) => {
      qc.setQueryData(journeyKeys.meTask(task.id), task);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: journeyKeys.me }),
  });
}

export function useUncompleteTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId }: { taskId: string; phase?: JourneyTaskPhase }) => api.post<JourneyTaskDto>(journeyPaths.meTaskUncomplete(taskId)),
    onMutate: async ({ taskId, phase }) => {
      await qc.cancelQueries({ queryKey: journeyKeys.me });
      return { snapshot: applyTaskCompletion(qc, taskId, false, phase) };
    },
    onError: (_error, _input, context) => restore(qc, context?.snapshot),
    onSuccess: (task) => {
      qc.setQueryData(journeyKeys.meTask(task.id), task);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: journeyKeys.me }),
  });
}

/** Attaches uploaded files to an exam (status → submitted) and refreshes Home counters. */
export function useSubmitExamFiles() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ examId, fileIds }: { examId: string; fileIds: string[] }) =>
      api.post<JourneyExamDto>(journeyPaths.meExamFiles(examId), { fileIds }),
    onSuccess: (exam) => {
      qc.setQueryData<JourneyMeExamsResponse>(journeyKeys.meExams, (data) =>
        data ? { ...data, items: data.items.map((i) => (i.id === exam.id ? exam : i)) } : data,
      );
    },
    onSettled: () => qc.invalidateQueries({ queryKey: journeyKeys.me }),
  });
}
