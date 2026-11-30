import { provideHttpClient } from '@angular/common/http';
import {
  HttpTestingController,
  provideHttpClientTesting,
} from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import type {
  PlannerList,
  PlannerTask,
} from '@all-in-one/applets/planner/contracts';
import { toIsoDate } from '@all-in-one/shared/schemas';
import { TaskDetail } from './task-detail';

const today = toIsoDate(new Date());
const WORK = '0190f5e2-0000-7000-8000-00000000000b';

const lists: PlannerList[] = [
  {
    id: WORK,
    name: 'کار',
    color: 'sky',
    isInbox: false,
    folderId: null,
    sortOrder: 0,
    role: 'OWNER',
    shared: false,
    openCount: 1,
    sections: [],
  },
];

const makeTask = (over: Partial<PlannerTask> = {}): PlannerTask => ({
  id: 't1',
  listId: WORK,
  sectionId: null,
  title: 'خرید میوه',
  content: '',
  externalSourceId: null,
  recurrenceRule: null,
  reminders: [],
  links: [],
  timeZone: null,
  endTime: null,
  kind: 'TASK',
  date: today,
  time: '18:00',
  priority: 'HIGH',
  done: false,
  wontDo: false,
  completedAt: null,
  deletedAt: null,
  tags: [],
  checklist: [],
  assigneeId: null,
  createdById: 'u',
  commentCount: 0,
  sortOrder: 0,
  createdAt: '2026-10-29T00:00:00.000Z',
  ...over,
});

describe('TaskDetail', () => {
  async function setup(task: PlannerTask) {
    TestBed.configureTestingModule({
      imports: [TaskDetail],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(TaskDetail);
    fixture.componentRef.setInput('task', task);
    fixture.componentRef.setInput('lists', lists);
    const http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    http.expectOne(`/api/planner/tasks/${task.id}/comments`).flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    return { fixture, http, el: fixture.nativeElement as HTMLElement };
  }

  afterEach(() => {
    TestBed.inject(HttpTestingController).verify();
    TestBed.resetTestingModule();
  });

  it('shows a clean scannable summary and hides empty optional panels by default', async () => {
    const { el } = await setup(makeTask());
    const text = el.textContent ?? '';
    expect(text).toContain('زمان‌بندی');
    expect(text).toContain('امروز');
    expect(text).toContain('اولویت');
    expect(text).toContain('زیاد');
    expect(text).toContain('فهرست و برچسب');
    expect(text).toContain('کار');
    // Expanded panels and empty optional sections start closed.
    expect(el.querySelector('#task-panel-schedule')).toBeNull();
    expect(el.querySelector('#task-panel-priority')).toBeNull();
    expect(el.querySelector('#task-panel-organize')).toBeNull();
    expect(el.querySelector('#task-edit-scope')).toBeNull();
    expect(el.querySelector('input[aria-label="زیرکار تازه"]')).toBeNull();
    expect(el.querySelector('input[aria-label="لینک تازه"]')).toBeNull();
    expect(el.querySelector('input[aria-label="پیام تازه"]')).toBeNull();
  });

  it('reveals schedule controls on tap and keeps recurrence clean when not repeating', async () => {
    const { fixture, el } = await setup(makeTask({ time: null }));
    const trigger = el.querySelector(
      'button[aria-controls="task-panel-schedule"]',
    ) as HTMLButtonElement;
    trigger.click();
    fixture.detectChanges();
    expect(el.querySelector('#task-panel-schedule')).not.toBeNull();
    expect(el.querySelector('#task-date')).not.toBeNull();
    // Without time, reminder/duration stay out of the way with a short hint.
    expect(el.querySelector('#task-reminder')).toBeNull();
    expect(el.textContent).toContain('ساعت را مشخص کن');
    // Non-recurring embedded recurrence editor hides idle buttons.
    expect(el.textContent).not.toContain('ثبت تنظیمات تکرار');
    expect(el.textContent).not.toContain('تنظیمات پیشرفته');
  });

  it('auto-surfaces populated subtasks and links and lets users open empty sections on demand', async () => {
    const { fixture, el } = await setup(
      makeTask({
        checklist: [
          {
            id: 'c1',
            title: 'سیب',
            done: true,
            completedAt: null,
            sortOrder: 0,
          },
          {
            id: 'c2',
            title: 'موز',
            done: false,
            completedAt: null,
            sortOrder: 1,
          },
        ],
        links: ['https://example.com/list'],
      }),
    );
    expect(el.textContent).toContain('سیب');
    expect(el.textContent).toContain('example.com/list');
    // Comments are still empty, so hidden until requested.
    expect(el.querySelector('input[aria-label="پیام تازه"]')).toBeNull();
    const commentTrigger = [...el.querySelectorAll('button')].find((b) =>
      b.textContent?.includes('گفتگو'),
    ) as HTMLButtonElement;
    commentTrigger.click();
    fixture.detectChanges();
    expect(el.querySelector('input[aria-label="پیام تازه"]')).not.toBeNull();
  });

  it('emits toggled when the hero checkbox is clicked', async () => {
    const { fixture, el } = await setup(makeTask());
    const toggled = vi.fn();
    fixture.componentInstance.toggled.subscribe(toggled);
    (
      el.querySelector(
        'aio-checkbox button, aio-checkbox [role=checkbox]',
      ) as HTMLElement
    ).click();
    expect(toggled).toHaveBeenCalledWith(true);
  });

  it('shows the recurring edit scope banner only for recurring tasks', async () => {
    const { el } = await setup(
      makeTask({
        repeatRule: 'RRULE:FREQ=DAILY',
        seriesId: 'series-1',
      }),
    );
    expect(el.querySelector('#task-edit-scope')).not.toBeNull();
  });

  it('saves title and description edits through the explicit save button', async () => {
    const { fixture, http, el } = await setup(makeTask());
    const changed = vi.fn();
    fixture.componentInstance.changed.subscribe(changed);
    const saveButton = () =>
      [...el.querySelectorAll('button')].find(
        (b) => b.textContent?.trim() === 'ذخیره',
      ) as HTMLButtonElement;
    expect(saveButton().disabled).toBe(true);

    const textarea = el.querySelector('#task-content') as HTMLTextAreaElement;
    textarea.value = 'سیب و پرتقال بگیر';
    textarea.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(saveButton().disabled).toBe(false);

    saveButton().click();
    const req = http.expectOne('/api/planner/tasks/t1');
    expect(req.request.method).toBe('PATCH');
    expect(req.request.body).toEqual({
      recurrenceScope: 'OCCURRENCE',
      content: 'سیب و پرتقال بگیر',
    });
    const updated = makeTask({ content: 'سیب و پرتقال بگیر' });
    req.flush(updated);
    await fixture.whenStable();
    expect(changed).toHaveBeenCalledWith(updated);
  });

  it('shows Start Focus only when the task has a duration', async () => {
    const first = await setup(makeTask({ durationMin: null }));
    expect(first.el.textContent).not.toContain('شروع تمرکز');
    TestBed.inject(HttpTestingController).verify();
    TestBed.resetTestingModule();

    const second = await setup(makeTask({ durationMin: 30 }));
    expect(second.el.textContent).toContain('شروع تمرکز');
  });
  describe("Won't do closes the panel (PG-023)", () => {
    const button = (el: HTMLElement, label: string) =>
      [...el.querySelectorAll('button')].find((b) =>
        b.textContent?.includes(label),
      ) as HTMLButtonElement;

    it('asks the host to close after a successful save', async () => {
      const task = makeTask();
      const { fixture, http, el } = await setup(task);
      let closed = 0;
      const changed: PlannerTask[] = [];
      fixture.componentInstance.closeRequested.subscribe(() => closed++);
      fixture.componentInstance.changed.subscribe((t) => changed.push(t));
      button(el, 'انجامش نمی‌دهم').click();
      const req = http.expectOne(`/api/planner/tasks/${task.id}`);
      expect(req.request.body).toEqual({ wontDo: true });
      req.flush({ ...task, wontDo: true });
      await fixture.whenStable();
      expect(changed.map((t) => t.wontDo)).toEqual([true]);
      expect(closed).toBe(1);
    });

    it('stays open when the save fails', async () => {
      const task = makeTask();
      const { fixture, http, el } = await setup(task);
      let closed = 0;
      fixture.componentInstance.closeRequested.subscribe(() => closed++);
      button(el, 'انجامش نمی‌دهم').click();
      http
        .expectOne(`/api/planner/tasks/${task.id}`)
        .flush({ message: 'x' }, { status: 500, statusText: 'Error' });
      await fixture.whenStable();
      expect(closed).toBe(0);
    });

    it('keeps the panel open when reopening', async () => {
      const task = makeTask({ wontDo: true });
      const { fixture, http, el } = await setup(task);
      let closed = 0;
      fixture.componentInstance.closeRequested.subscribe(() => closed++);
      button(el, 'بازکردن').click();
      http
        .expectOne(`/api/planner/tasks/${task.id}`)
        .flush({ ...task, wontDo: false });
      await fixture.whenStable();
      expect(closed).toBe(0);
    });
  });
});
