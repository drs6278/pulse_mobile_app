import type { SupabaseClient } from '@supabase/supabase-js';
import { DateTime } from 'luxon';
import type { EventPlace } from './event-map';
import type { EventSort } from './event-filters';

export type PulseEvent = {
  club_id?: string | null;
  pulse_visibility?: 'public' | 'club_only' | 'private';
  id: string;
  title: string;
  event_date: string;
  location: string;
  pulse_place?: EventPlace | null;
  category: string;
  created_by?: string | null;
  pulse_age_min?: number;
  pulse_starts_at?: string | null;
  pulse_ends_at?: string | null;
  pulse_timezone?: string | null;
  pulse_cancelled?: boolean;
  pulse_revision?: number;
  pulse_all_day_start?: string | null;
  pulse_all_day_end?: string | null;
  pulse_image_path?: string | null;
};
// PostgREST casts avoid losing precision when an existing backend uses bigint IDs.
export const eventColumns = 'id::text,title,event_date,location,category';
export const eventDetailsColumns = `${eventColumns},pulse_starts_at,pulse_ends_at,pulse_timezone,pulse_cancelled,pulse_revision,pulse_all_day_start,pulse_all_day_end,created_by,pulse_age_min,club_id`;
export const EVENTS_PER_PAGE = 20;
// Optional until the event-photo migration is applied everywhere.
export const eventPhotoColumn = 'pulse_image_path';
export const missingColumn = (error: { code?: string } | null) => ['42703', 'PGRST204'].includes(error?.code ?? '');

// Loads one event with as much detail as the server supports. `allowBasic`
// accepts servers without scheduling columns, for read-only screens.
export async function fetchEventById(client: SupabaseClient, id: string, signal: AbortSignal, { allowBasic = false } = {}) {
  const photoDetails = `${eventDetailsColumns},${eventPhotoColumn}`;
  const visibilityDetails = `${photoDetails},pulse_visibility`;
  const attempts = [`${visibilityDetails},pulse_place`, visibilityDetails, photoDetails, eventDetailsColumns,
    ...(allowBasic ? [eventColumns] : [])];
  for (const [index, columns] of attempts.entries()) {
    const { data, error } = await client.from('events').select(columns).eq('id', id).abortSignal(signal).maybeSingle<PulseEvent>();
    if (!error) return data;
    if (!missingColumn(error) || index === attempts.length - 1) throw error;
  }
  return null;
}

export function eventInterval(event: PulseEvent) {
  if (event.pulse_all_day_start && event.pulse_all_day_end) {
    const start = DateTime.fromISO(event.pulse_all_day_start, { zone: event.pulse_timezone ?? 'UTC' }).startOf('day').toMillis();
    const end = DateTime.fromISO(event.pulse_all_day_end, { zone: event.pulse_timezone ?? 'UTC' }).startOf('day').toMillis();
    return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
  }
  if (!event.pulse_starts_at || !event.pulse_ends_at) return null;
  const start = Date.parse(event.pulse_starts_at), end = Date.parse(event.pulse_ends_at);
  return Number.isFinite(start) && Number.isFinite(end) && end > start ? { start, end } : null;
}

// Separate from the discovery page: compatibility must see every bounded candidate.
export async function fetchCalendarCandidates(client: SupabaseClient, start: string, end: string, signal: AbortSignal) {
  const events: PulseEvent[] = [];
  for (let page = 0; page < 20; page++) {
    const dateStart = DateTime.fromISO(start).minus({ days: 2 }).toISODate();
    const dateEnd = DateTime.fromISO(end).plus({ days: 2 }).toISODate();
    const { data, error } = await client.from('events').select(eventDetailsColumns)
      .or(`and(pulse_starts_at.lt.${end},pulse_ends_at.gt.${start}),and(pulse_all_day_start.lte.${dateEnd},pulse_all_day_end.gte.${dateStart})`).eq('pulse_cancelled', false)
      .order('pulse_starts_at').order('id').range(page * 500, page * 500 + 499).abortSignal(signal).returns<PulseEvent[]>();
    if (error) throw error;
    events.push(...(data ?? []).filter(event => { const interval = eventInterval(event); return interval && interval.start < Date.parse(end) && Date.parse(start) < interval.end; }));
    if ((data?.length ?? 0) < 500) return events;
  }
  throw new Error('Too many events in this date range. Choose a smaller range.');
}

type EventSearch = { categories: string[]; start: string; end: string | null; title: string };

// Ranked sorts run server-side; each RPC applies the same filters as the date query below.
const rankedSorts = { top: 'list_top_events', going: 'list_most_attended_events' } as const;

// "Fits my schedule" is ranked on the device against your schedule, so it loads
// this many of the soonest matches (with their times) and pages through them locally.
export const FIT_SORT_LIMIT = 200;

export async function fetchEvents(client: SupabaseClient, search: EventSearch, page: number, signal: AbortSignal, sort: EventSort = 'date') {
  const fits = sort === 'fits';
  const first = fits ? 0 : page * EVENTS_PER_PAGE;
  const last = fits ? FIT_SORT_LIMIT - 1 : first + EVENTS_PER_PAGE - 1;
  const run = (columns: string) => {
    let query = client.from('events').select(columns, { count: 'exact' })
      .gte('event_date', search.start)
      .order('event_date', { ascending: true }).order('id', { ascending: true });
    if (search.categories.length) query = query.in('category', search.categories);
    if (search.end) query = query.lte('event_date', search.end);
    if (search.title) query = query.ilike('title', `%${search.title}%`);
    return query.range(first, last).abortSignal(signal).returns<PulseEvent[]>();
  };
  // Fit ranking needs start/end times; older servers fall back to fewer columns.
  const attempts = fits
    ? [`${eventDetailsColumns},${eventPhotoColumn}`, eventDetailsColumns, `${eventColumns},${eventPhotoColumn}`, eventColumns]
    : [`${eventColumns},${eventPhotoColumn}`, eventColumns];
  let response = await run(attempts[0]);
  for (const columns of attempts.slice(1)) {
    if (!response.error || !missingColumn(response.error)) break;
    response = await run(columns);
  }
  const { data, error, count } = response;
  if (error) throw error;
  if (fits) return { events: data ?? [], count: data?.length ?? 0 };
  if (sort !== 'date') {
    const ranked = await client.rpc(rankedSorts[sort], { p_start: search.start, p_end: search.end, p_categories: search.categories, p_title: search.title, p_offset: first }).abortSignal(signal);
    if (ranked.error) throw ranked.error;
    return { events: (ranked.data ?? []) as PulseEvent[], count: count ?? 0 };
  }
  return { events: data ?? [], count: count ?? 0 };
}
