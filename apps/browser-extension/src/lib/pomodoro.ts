import { toPersianDigits } from './jalali';

export type PomodoroMode = 'focus' | 'shortBreak' | 'longBreak';

export const POMODORO_DURATIONS: Record<PomodoroMode, number> = {
  focus: 25 * 60,
  shortBreak: 5 * 60,
  longBreak: 15 * 60,
};

export interface PomodoroState {
  mode: PomodoroMode;
  running: boolean;
  /** Remaining seconds when paused. */
  remainingSec: number;
  /** Epoch ms when the running timer started. */
  startedAtMs: number | null;
  /** Epoch ms when the running timer will finish. */
  endAtMs: number | null;
  completedSessions: number;
}

export function createInitialPomodoro(
  mode: PomodoroMode = 'focus',
): PomodoroState {
  return {
    mode,
    running: false,
    remainingSec: POMODORO_DURATIONS[mode],
    startedAtMs: null,
    endAtMs: null,
    completedSessions: 0,
  };
}

export function getRemainingSeconds(
  state: PomodoroState,
  nowMs = Date.now(),
): number {
  if (!state.running || state.endAtMs === null) {
    return Math.max(0, Math.round(state.remainingSec));
  }
  return Math.max(0, Math.ceil((state.endAtMs - nowMs) / 1000));
}

export function startPomodoro(
  state: PomodoroState,
  nowMs = Date.now(),
): PomodoroState {
  if (state.running) return state;
  const remaining =
    state.remainingSec > 0
      ? state.remainingSec
      : POMODORO_DURATIONS[state.mode];
  return {
    ...state,
    running: true,
    remainingSec: remaining,
    startedAtMs: state.startedAtMs ?? nowMs,
    endAtMs: nowMs + remaining * 1000,
  };
}

export function pausePomodoro(
  state: PomodoroState,
  nowMs = Date.now(),
): PomodoroState {
  if (!state.running) return state;
  return {
    ...state,
    running: false,
    remainingSec: getRemainingSeconds(state, nowMs),
    endAtMs: null,
  };
}

export function resetPomodoro(
  state: PomodoroState,
  mode: PomodoroMode = state.mode,
): PomodoroState {
  return {
    ...state,
    mode,
    running: false,
    remainingSec: POMODORO_DURATIONS[mode],
    startedAtMs: null,
    endAtMs: null,
  };
}

export function completePomodoro(
  state: PomodoroState,
  nowMs = Date.now(),
): {
  nextState: PomodoroState;
  loggedFocus: { startAt: string; endAt: string } | null;
} {
  const shouldLog = state.mode === 'focus';
  const durationMs = POMODORO_DURATIONS[state.mode] * 1000;
  const endMs = state.endAtMs ?? nowMs;
  const startMs = state.startedAtMs ?? endMs - durationMs;

  const loggedFocus =
    shouldLog && endMs - startMs >= 60_000
      ? {
          startAt: new Date(startMs).toISOString(),
          endAt: new Date(endMs).toISOString(),
        }
      : null;

  const nextSessions = shouldLog
    ? state.completedSessions + 1
    : state.completedSessions;
  const nextMode: PomodoroMode = shouldLog
    ? nextSessions % 4 === 0
      ? 'longBreak'
      : 'shortBreak'
    : 'focus';

  return {
    nextState: {
      mode: nextMode,
      running: false,
      remainingSec: POMODORO_DURATIONS[nextMode],
      startedAtMs: null,
      endAtMs: null,
      completedSessions: nextSessions,
    },
    loggedFocus,
  };
}

export function formatTimer(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return toPersianDigits(
    `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`,
  );
}
