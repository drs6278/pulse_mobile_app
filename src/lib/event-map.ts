import { DateTime } from 'luxon';
import type { SupabaseClient } from '@supabase/supabase-js';
import { wallTime } from './schedule/time';
import type { PulseEvent } from './event-query';

export type Coordinate = { latitude: number; longitude: number };
export type EventPlace = ({ kind: 'physical'; venueId?: string } & Coordinate) | { kind: 'online'; url?: string };
export const campusCenter = { latitude: 42.1196, longitude: -79.981 };
export const mapZone = 'America/New_York';
export const mapPeriods = ['Today', 'Tonight', 'Tomorrow', 'This Weekend', 'Next 7 Days', 'Custom'] as const;
export type MapPeriod = typeof mapPeriods[number];

export function mapWindow(period: MapPeriod, now: DateTime, customStart: string, customEnd: string, allDay: boolean) {
  const local = now.setZone(mapZone);
  const today = local.startOf('day');
  let start: DateTime = today;
  let end: DateTime = today.plus({ days: 1 });
  if (period === 'Tonight') {
    const night = local.hour < 4 ? today.minus({ days: 1 }) : today;
    start = night.set({ hour: 18 });
    end = night.plus({ days: 1 }).set({ hour: 4 });
  }
  if (period === 'Tomorrow') {
    start = end;
    end = start.plus({ days: 1 });
  }
  if (period === 'This Weekend') {
    start = today.plus({ days: 6 - today.weekday });
    end = start.plus({ days: 2 });
  }
  if (period === 'Next 7 Days') end = today.plus({ days: 7 });
  if (period === 'Custom') {
    start = DateTime.fromISO(customStart, { zone: mapZone });
    end = DateTime.fromISO(customEnd, { zone: mapZone });
    if (allDay) {
      start = start.startOf('day');
      end = end.startOf('day').plus({ days: 1 });
    } else {
      start = wallTime(customStart, mapZone) ?? DateTime.invalid('Invalid start');
      end = wallTime(customEnd, mapZone) ?? DateTime.invalid('Invalid end');
    }
  }
  if (!start.isValid || !end.isValid || end <= start || end > start.plus({ days: 31 })) {
    throw new Error('Choose an end after the start within 31 calendar days.');
  }
  const includeDates = start.equals(start.startOf('day')) && end.equals(end.startOf('day'));
  return {
    p_start: start.toUTC().toISO()!, p_end: end.toUTC().toISO()!,
    p_date_start: includeDates ? start.toISODate() : null,
    p_date_end: includeDates ? end.toISODate() : null,
  };
}

export async function loadMapEvents(client: SupabaseClient, window: ReturnType<typeof mapWindow>, categories: string[], title: string, signal: AbortSignal) {
  const results: PulseEvent[] = [];
  const size = 500;
  for (let offset = 0; ; offset += size) {
    const { data, error } = await client.rpc('list_pulse_map_events', { ...window, p_categories: categories, p_title: title })
      .order('map_sort').order('id').range(offset, offset + size - 1).abortSignal(signal);
    if (error) throw error;
    if (!Array.isArray(data)) throw new Error('Invalid event results.');
    results.push(...data as PulseEvent[]);
    if (data.length < size) return results;
  }
}

export function httpsLink(value: string) {
  try {
    const url = new URL(value.trim());
    return url.protocol === 'https:' && !!url.hostname && !url.username && !url.password;
  } catch {
    return false;
  }
}

// Behrend campus map, Penn State OPP building footprints, and OpenStreetMap venue points.
export const campusVenues = [
  { id: 'junker', name: 'Junker Center', latitude: 42.12013, longitude: -79.97815, aliases: ['junker', 'junker main gym'] },
  { id: 'erie-hall', name: 'Erie Hall', latitude: 42.12056, longitude: -79.98403, aliases: [] },
  { id: 'reed', name: 'Reed Union Building', latitude: 42.11937, longitude: -79.98375, aliases: ['reed union', 'reed', 'reed 110'] },
  { id: 'kochel', name: 'Kochel Center', latitude: 42.120109, longitude: -79.981966, aliases: ['the irvin kochel center'] },
  { id: 'burke', name: 'Burke Center', latitude: 42.118735, longitude: -79.979828, aliases: ['jack burke research and economic development center'] },
  { id: 'smith', name: 'Smith Chapel', latitude: 42.11984, longitude: -79.97978, aliases: ['the smith chapel', 'smith chapel & carillon'] },
  { id: 'lilley', name: 'Lilley Library', latitude: 42.12027, longitude: -79.98164, aliases: ['john m. lilley library'] },
];

export function eventPin(event: PulseEvent): Coordinate | undefined {
  if (event.pulse_place?.kind === 'online') return undefined;
  if (event.pulse_place?.kind === 'physical') {
    const place = event.pulse_place;
    return campusVenues.find(venue => venue.id === place.venueId) ?? place;
  }
  const location = event.location.trim().toLowerCase().replace(/\s+/g, ' ');
  return campusVenues.find(venue => venue.name.toLowerCase() === location || venue.aliases.includes(location));
}

export function directionsUrl(pin: Coordinate) {
  return 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(pin.latitude + ',' + pin.longitude);
}
