import {
  completePomodoro,
  createInitialPomodoro,
  formatTimer,
  getRemainingSeconds,
  pausePomodoro,
  POMODORO_DURATIONS,
  resetPomodoro,
  startPomodoro,
} from './pomodoro';

describe('pomodoro state machine', () => {
  it('starts, counts down, pauses, and resets cleanly', () => {
    const init = createInitialPomodoro('focus');
    expect(getRemainingSeconds(init, 1000)).toBe(POMODORO_DURATIONS.focus);
    expect(formatTimer(25 * 60)).toBe('۲۵:۰۰');

    const started = startPomodoro(init, 10_000);
    expect(started.running).toBe(true);
    expect(getRemainingSeconds(started, 20_000)).toBe(25 * 60 - 10);

    const paused = pausePomodoro(started, 20_000);
    expect(paused.running).toBe(false);
    expect(paused.remainingSec).toBe(25 * 60 - 10);

    const reset = resetPomodoro(paused, 'shortBreak');
    expect(reset.mode).toBe('shortBreak');
    expect(reset.remainingSec).toBe(5 * 60);
  });

  it('logs completed focus sessions and transitions to breaks', () => {
    const startMs = Date.parse('2026-12-08T10:00:00Z');
    const started = startPomodoro(createInitialPomodoro('focus'), startMs);
    const endMs = startMs + 25 * 60 * 1000;

    const { nextState, loggedFocus } = completePomodoro(started, endMs);
    expect(loggedFocus).toEqual({
      startAt: '2026-12-08T10:00:00.000Z',
      endAt: '2026-12-08T10:25:00.000Z',
    });
    expect(nextState.completedSessions).toBe(1);
    expect(nextState.mode).toBe('shortBreak');
    expect(nextState.running).toBe(false);
  });
});
