import { describe, it, expect } from 'vitest';
import { detectRisks } from './recommendations';

// Frozen clock so every scenario is deterministic.
const NOW = new Date('2026-12-15T10:00:00.000Z');
const at = (min) => new Date(NOW.getTime() + min * 60000).toISOString();

let n = 0;
const task = (o = {}) => ({
  id: `t${++n}`,
  title: `Task ${n}`,
  deadline: null,
  estimatedMinutes: 30,
  done: false,
  recurrence: null,
  streak: 0,
  lastCompletedDate: null,
  deadlinePushCount: 0,
  ...o,
});
const event = (startMin, endMin, title = 'Meeting') => ({
  title,
  start: at(startMin),
  end: at(endMin),
});
const daily = (o = {}) =>
  task({ recurrence: 'daily', streak: 5, lastCompletedDate: '2026-12-14', ...o });

const scenarios = [
  // --- Imminent deadlines ---
  { name: 'due in 30 min -> deadline_imminent (medium)',
    tasks: [task({ deadline: at(30) })], expected: ['deadline_imminent'], severity: 'medium' },
  { name: 'due in 15 min -> deadline_imminent (high)',
    tasks: [task({ deadline: at(15) })], expected: ['deadline_imminent'], severity: 'high' },
  { name: 'due in exactly 60 min (boundary) -> deadline_imminent',
    tasks: [task({ deadline: at(60) })], expected: ['deadline_imminent'], severity: 'medium' },
  { name: 'due in 90 min -> no risk',
    tasks: [task({ deadline: at(90) })], expected: [] },
  { name: 'already overdue -> no risk',
    tasks: [task({ deadline: at(-10) })], expected: [] },
  { name: 'completed task due in 10 min -> no risk',
    tasks: [task({ deadline: at(10), done: true })], expected: [] },
  { name: 'task with no deadline -> no risk',
    tasks: [task()], expected: [] },

  // --- Calendar clashes ---
  { name: 'meeting exactly covers the task window -> calendar_clash',
    tasks: [task({ deadline: at(120) })], events: [event(90, 120)], expected: ['calendar_clash'] },
  { name: 'meeting partially overlaps the task window -> calendar_clash',
    tasks: [task({ deadline: at(120) })], events: [event(60, 100)], expected: ['calendar_clash'] },
  { name: 'meeting fully contains the task window -> calendar_clash',
    tasks: [task({ deadline: at(120) })], events: [event(80, 140)], expected: ['calendar_clash'] },
  { name: 'meeting ends exactly when task window starts (back-to-back) -> no clash',
    tasks: [task({ deadline: at(120) })], events: [event(30, 90)], expected: [] },
  { name: 'meeting starts exactly at the task deadline -> no clash',
    tasks: [task({ deadline: at(120) })], events: [event(120, 150)], expected: [] },
  { name: 'all-day event (date-only strings) overlapping the window -> calendar_clash',
    tasks: [task({ deadline: at(120) })],
    events: [{ title: 'Holiday', start: '2026-12-15', end: '2026-12-16' }],
    expected: ['calendar_clash'] },

  // --- Streaks ---
  { name: 'daily streak, not done today, 1.5h left -> streak_at_risk (high)',
    tasks: [daily({ deadline: at(90) })], expected: ['streak_at_risk'], severity: 'high' },
  { name: 'daily streak, not done today, 4h left -> streak_at_risk (medium)',
    tasks: [daily({ deadline: at(240) })], expected: ['streak_at_risk'], severity: 'medium' },
  { name: 'streak task due in 30 min -> one notice only, not also deadline_imminent',
    tasks: [daily({ deadline: at(30) })], expected: ['streak_at_risk'], severity: 'high' },
  { name: 'streak already completed today -> no risk',
    tasks: [daily({ deadline: at(90), lastCompletedDate: '2026-12-15' })], expected: [] },
  { name: 'streak task with 8h left (outside 6h window) -> no risk',
    tasks: [daily({ deadline: at(480) })], expected: [] },
  { name: 'daily task with streak 0 -> no streak risk',
    tasks: [daily({ deadline: at(240), streak: 0 })], expected: [] },

  // --- Schedule conflicts ---
  { name: 'two tasks that cannot both fit -> schedule_conflict, short by 30 min',
    tasks: [task({ deadline: at(120), estimatedMinutes: 90 }),
            task({ deadline: at(150), estimatedMinutes: 90 })],
    expected: ['schedule_conflict'],
    check: (r) => expect(r[0].minutesShort).toBe(30) },
  { name: 'two tasks that fit comfortably -> no risk',
    tasks: [task({ deadline: at(120) }), task({ deadline: at(150) })], expected: [] },
  { name: 'missing estimates default to 30 min each -> conflict short by 10',
    tasks: [task({ deadline: at(80), estimatedMinutes: undefined }),
            task({ deadline: at(80), estimatedMinutes: undefined }),
            task({ deadline: at(80), estimatedMinutes: undefined })],
    expected: ['schedule_conflict'],
    check: (r) => expect(r[0].minutesShort).toBe(10) },
  { name: 'several overlapping conflicts -> only one surfaced',
    tasks: [task({ deadline: at(120), estimatedMinutes: 100 }),
            task({ deadline: at(120), estimatedMinutes: 100 }),
            task({ deadline: at(130), estimatedMinutes: 100 })],
    expected: ['schedule_conflict'] },

  // --- Repeated delays ---
  { name: 'deadline pushed back 3 times -> repeatedly_delayed (low)',
    tasks: [task({ deadline: at(300), deadlinePushCount: 3 })],
    expected: ['repeatedly_delayed'], severity: 'low' },
  { name: 'deadline pushed back only 2 times -> no risk',
    tasks: [task({ deadline: at(300), deadlinePushCount: 2 })], expected: [] },

  // --- Ordering ---
  { name: 'mixed risks are returned high -> medium -> low',
    tasks: [task({ deadline: at(15) }),
            task({ deadline: at(300) }),
            task({ deadline: at(600), deadlinePushCount: 3 })],
    events: [event(280, 300)],
    expected: ['deadline_imminent', 'calendar_clash', 'repeatedly_delayed'] },

  // --- Edge case: past events on overdue tasks ---
  { name: 'overdue task + meeting that already happened -> no clash notice',
    tasks: [task({ deadline: at(-10) })], events: [event(-35, -15)], expected: [] },
];

describe('detectRisks', () => {
  it.each(scenarios)('$name', (s) => {
    const risks = detectRisks(s.tasks, s.events ?? [], NOW);
    expect(risks.map((r) => r.type)).toEqual(s.expected);
    if (s.severity) expect(risks[0].severity).toBe(s.severity);
    if (s.check) s.check(risks);
  });
});
