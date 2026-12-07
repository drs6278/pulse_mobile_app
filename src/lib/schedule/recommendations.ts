import { eventInterval, type PulseEvent } from '../event-query';
import { compatibility } from './availability';
import type { Compatibility, Interval } from './types';

const fitOrder: Record<Compatibility, number> = { compatible: 0, unknown: 1, conflicting: 2 };

/**
 * Orders an already date-sorted list for the "Fits my schedule" sort: events that fit first,
 * then ones that can't be checked, then conflicts, then canceled events. Date order is kept
 * within each group. An RSVP never conflicts with itself, so pass RSVP'd events with `eventId`.
 */
export function sortByScheduleFit(events: PulseEvent[], busy: (Interval & { eventId?: string })[], complete: boolean) {
  return events.map((event, index) => {
    const others = busy.filter(item => item.eventId !== String(event.id));
    return { event, index, fit: event.pulse_cancelled ? 'unknown' as const : compatibility(eventInterval(event), others, complete) };
  }).sort((a, b) => Number(!!a.event.pulse_cancelled) - Number(!!b.event.pulse_cancelled) || fitOrder[a.fit] - fitOrder[b.fit] || a.index - b.index)
    .map(({ event, fit }) => ({ event, fit }));
}

export function rankEvents(events: PulseEvent[], busy: Interval[], complete: boolean, interests: string[], attending: string[], fitsOnly: boolean) {
  const order = { compatible: 0, unknown: 1, conflicting: 2 };
  return events.filter(event => !event.pulse_cancelled && !attending.includes(String(event.id))).map(event => ({ event, compatibility: compatibility(eventInterval(event), busy, complete) }))
    .filter(item => !fitsOnly || item.compatibility === 'compatible')
    .sort((a, b) => order[a.compatibility] - order[b.compatibility] || Number(interests.includes(b.event.category)) - Number(interests.includes(a.event.category)) || (eventInterval(a.event)?.start ?? Infinity) - (eventInterval(b.event)?.start ?? Infinity) || String(a.event.id).localeCompare(String(b.event.id)));
}
