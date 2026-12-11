import type { JourneyMeCurrentResponse, JourneyMeTasksResponse } from '@jornada/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it, vi } from 'vitest';
import { journeyKeys } from '../api';
import { toggleTaskIn } from '../staff/tab/CaseTasks';
import { IDS, caseDetail, patientCase, task } from '../test/fixtures';
import { applyTaskCompletion } from './patient';
import { handleCaseUpdated } from './realtime';
import { isRecentLocalCaseEdit, markLocalCaseEdit } from './staff';

describe('local edit registry', () => {
  it('remembers own edits for a few seconds', () => {
    markLocalCaseEdit('c1', 1_000);
    expect(isRecentLocalCaseEdit('c1', 2_000)).toBe(true);
    expect(isRecentLocalCaseEdit('c1', 10_000)).toBe(false);
    expect(isRecentLocalCaseEdit('other', 2_000)).toBe(false);
  });
});

describe('handleCaseUpdated', () => {
  it('invalidates lists and the case detail, except right after our own edit', () => {
    const qc = new QueryClient();
    const spy = vi.spyOn(qc, 'invalidateQueries');
    handleCaseUpdated(qc, { caseId: 'case-x', patientId: 'pat-x', reason: 'exam.submitted' });
    const keys = spy.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    expect(keys).toEqual(
      expect.arrayContaining([
        JSON.stringify(journeyKeys.me),
        JSON.stringify(journeyKeys.stats),
        JSON.stringify(journeyKeys.casesAll),
        JSON.stringify(journeyKeys.patient('pat-x')),
        JSON.stringify(journeyKeys.case('case-x')),
      ]),
    );
    // Never restarts a request already in flight.
    expect(spy.mock.calls.every(([, options]) => options?.cancelRefetch === false)).toBe(true);

    spy.mockClear();
    markLocalCaseEdit('case-y');
    handleCaseUpdated(qc, { caseId: 'case-y', patientId: 'pat-y', reason: 'case.updated' });
    const after = spy.mock.calls.map(([filters]) => JSON.stringify(filters?.queryKey));
    expect(after).not.toContain(JSON.stringify(journeyKeys.case('case-y')));
    expect(after).toContain(JSON.stringify(journeyKeys.patient('pat-y')));
  });

  it('tolerates empty payloads', () => {
    expect(() => handleCaseUpdated(new QueryClient(), null)).not.toThrow();
  });
});

describe('applyTaskCompletion (patient optimistic update)', () => {
  it('marks the task in every list, removes it from the Home todo and bumps the progress', () => {
    const qc = new QueryClient();
    const list: JourneyMeTasksResponse = {
      caseId: IDS.case,
      procedureName: 'Mastopexia com prótese',
      phase: 'pre',
      currentPhase: 'pre',
      readOnly: false,
      progress: { done: 3, total: 6 },
      items: [task({ id: IDS.taskRead, kind: 'reading' }), task()],
    };
    qc.setQueryData(journeyKeys.meTasks('pre'), list);
    qc.setQueryData<JourneyMeCurrentResponse>(journeyKeys.meCurrent, { case: patientCase() });

    const snapshot = applyTaskCompletion(qc, IDS.taskRead, true, 'pre');
    const nextList = qc.getQueryData<JourneyMeTasksResponse>(journeyKeys.meTasks('pre'))!;
    expect(nextList.progress.done).toBe(4);
    expect(nextList.items[0]!.completedAt).not.toBeNull();
    const current = qc.getQueryData<JourneyMeCurrentResponse>(journeyKeys.meCurrent)!.case!;
    expect(current.todo.map((i) => i.id)).toEqual(['exams']);
    expect(current.tasks.pre.done).toBe(4);
    expect(snapshot).toHaveLength(2);
  });
});

describe('toggleTaskIn (team optimistic update)', () => {
  it('toggles completion and keeps counters within bounds', () => {
    const detail = caseDetail();
    const done = toggleTaskIn(detail, IDS.taskCheck, true, '2026-12-10T12:00:00.000Z');
    expect(done.tasks.find((x) => x.id === IDS.taskCheck)!.completedAt).toBe('2026-12-10T12:00:00.000Z');
    expect(done.taskProgress.pre.done).toBe(1);
    expect(toggleTaskIn(done, IDS.taskCheck, true)).toBe(done);
    const undone = toggleTaskIn(done, IDS.taskCheck, false);
    expect(undone.taskProgress.pre.done).toBe(0);
    expect(toggleTaskIn(detail, 'missing', true)).toBe(detail);
  });
});
