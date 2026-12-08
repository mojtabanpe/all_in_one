import {
  completePomodoro,
  createInitialPomodoro,
  formatTimer,
  getRemainingSeconds,
  normalizePomodoroState,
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
    expect(paused.activeMs).toBe(10_000);

    const reset = resetPomodoro(paused, 'shortBreak');
    expect(reset.mode).toBe('shortBreak');
    expect(reset.remainingSec).toBe(5 * 60);
    expect(reset.activeMs).toBe(0);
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
    expect(nextState.activeMs).toBe(0);
  });

  it('excludes paused duration from the logged focus session (regression F2)', () => {
    const t0 = Date.parse('2026-12-08T10:00:00Z');
    // Start at t=0, pause at t=60s (remaining 1440s)
    const s1 = startPomodoro(createInitialPomodoro('focus'), t0);
    const p1 = pausePomodoro(s1, t0 + 60_000);
    expect(p1.remainingSec).toBe(1440);
    expect(p1.activeMs).toBe(60_000);

    // Idle paused for 4 minutes, resume at t=300s, complete at t=1740s
    const s2 = startPomodoro(p1, t0 + 300_000);
    expect(s2.endAtMs).toBe(t0 + 1_740_000);

    const { loggedFocus } = completePomodoro(s2, t0 + 1_740_000);
    expect(loggedFocus).not.toBeNull();
    const spanMs =
      Date.parse(loggedFocus!.endAt) - Date.parse(loggedFocus!.startAt);
    // Exact 25m active focus (1500s), NOT 29m (1740s)
    expect(spanMs).toBe(25 * 60 * 1000);
    expect(loggedFocus).toEqual({
      startAt: new Date(t0 + 240_000).toISOString(),
      endAt: new Date(t0 + 1_740_000).toISOString(),
    });
  });

  it('excludes multiple pause gaps across a focus session', () => {
    const t0 = Date.parse('2026-12-08T12:00:00Z');
    let state = startPomodoro(createInitialPomodoro('focus'), t0);
    // 5m active, 10m pause
    state = pausePomodoro(state, t0 + 5 * 60_000);
    state = startPomodoro(state, t0 + 15 * 60_000);
    // 10m active, 20m pause
    state = pausePomodoro(state, t0 + 25 * 60_000);
    state = startPomodoro(state, t0 + 45 * 60_000);
    // remaining 10m active -> ends at t0 + 55m
    const { loggedFocus } = completePomodoro(state, t0 + 55 * 60_000);
    expect(loggedFocus).not.toBeNull();
    const spanMs =
      Date.parse(loggedFocus!.endAt) - Date.parse(loggedFocus!.startAt);
    expect(spanMs).toBe(25 * 60 * 1000);
  });

  it('normalizes legacy persisted state without activeMs', () => {
    const legacy = normalizePomodoroState({
      mode: 'focus',
      running: false,
      remainingSec: 900,
      completedSessions: 2,
    });
    expect(legacy.activeMs).toBe(600_000);
    expect(legacy.completedSessions).toBe(2);
    expect(legacy.segmentStartedAtMs).toBeNull();
  });
});
