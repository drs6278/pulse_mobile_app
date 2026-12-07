import { expect, test } from '@jest/globals';
import { DateTime } from 'luxon';
import { eventPin, mapWindow } from '../event-map';

const local = (value: string) => DateTime.fromISO(value, { zone: 'America/New_York' });

test('Tonight continues across midnight and uses wall time across DST', () => {
  const window = mapWindow('Tonight', local('2026-11-01T02:30'), '', '', false);
  expect(window).toMatchObject({
    p_start: '2026-10-31T22:00:00.000Z',
    p_end: '2026-11-01T09:00:00.000Z',
    p_date_start: null,
  });
});

test('Sunday uses the current weekend and includes both dates', () => {
  expect(mapWindow('This Weekend', local('2026-12-06T12:00'), '', '', false)).toMatchObject({
    p_date_start: '2026-12-05',
    p_date_end: '2026-12-07',
  });
});

test('the seven-day view includes today and the following six dates', () => {
  expect(mapWindow('Next 7 Days', local('2026-12-06'), '', '', true)).toMatchObject({
    p_date_start: '2026-12-06',
    p_date_end: '2026-12-13',
  });
});

test('custom all-day ranges include the selected end date and reject more than 31 days', () => {
  expect(mapWindow('Custom', local('2026-12-06'), '2026-12-06', '2026-12-06', true).p_date_end).toBe('2026-12-07');
  expect(() => mapWindow('Custom', local('2026-12-06'), '2026-12-06', '2027-01-06', true)).toThrow('31 calendar days');
});

test('only exact legacy aliases resolve and online events never get a pin', () => {
  const event = { id: '1', title: 'Basketball', location: '  Junker Main   Gym ', category: 'Sports', event_date: '2026-12-06' };
  expect(eventPin(event)).toMatchObject({ latitude: 42.12013 });
  expect(eventPin({ ...event, location: 'Reed 110' })).toMatchObject({ latitude: 42.11937 });
  expect(eventPin({ ...event, location: 'Near Junker Center' })).toBeUndefined();
  expect(eventPin({ ...event, pulse_place: { kind: 'online' } })).toBeUndefined();
});
