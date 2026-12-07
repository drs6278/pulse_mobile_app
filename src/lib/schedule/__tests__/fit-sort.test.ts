import { expect, test } from '@jest/globals';
import type { PulseEvent } from '../../event-query';
import { sortByScheduleFit } from '../recommendations';

const at = (hour: number) => `2026-12-08T${String(hour).padStart(2, '0')}:00:00Z`;
const event = (id: string, start: number, end: number, extra: Partial<PulseEvent> = {}): PulseEvent =>
  ({ id, title: id, event_date: '2026-12-08', location: '', category: 'Other', pulse_starts_at: at(start), pulse_ends_at: at(end), ...extra });
const busy = (start: number, end: number, eventId?: string) => ({ start: Date.parse(at(start)), end: Date.parse(at(end)), eventId });

test('fits first, then unchecked, then conflicts, then canceled; date order kept within each group', () => {
  const events = [
    event('conflict', 9, 10),
    event('canceled', 12, 13, { pulse_cancelled: true }),
    event('no-time', 0, 0, { pulse_starts_at: null, pulse_ends_at: null }),
    event('fits-early', 11, 12),
    event('fits-late', 14, 15),
  ];
  const ranked = sortByScheduleFit(events, [busy(9, 10)], true);
  expect(ranked.map(item => [item.event.id, item.fit])).toEqual([
    ['fits-early', 'compatible'],
    ['fits-late', 'compatible'],
    ['no-time', 'unknown'],
    ['conflict', 'conflicting'],
    ['canceled', 'unknown'],
  ]);
});

test('an event you already RSVP’d to does not conflict with itself', () => {
  const ranked = sortByScheduleFit([event('going', 9, 10)], [busy(9, 10, 'going')], true);
  expect(ranked[0].fit).toBe('compatible');
});

test('an incomplete schedule keeps the date order and marks everything unchecked', () => {
  const ranked = sortByScheduleFit([event('a', 9, 10), event('b', 11, 12)], [busy(9, 10)], false);
  expect(ranked.map(item => [item.event.id, item.fit])).toEqual([['a', 'unknown'], ['b', 'unknown']]);
});
