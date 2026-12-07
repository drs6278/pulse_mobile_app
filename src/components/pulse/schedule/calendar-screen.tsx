import { router, useFocusEffect, type Href } from 'expo-router';
import { DateTime } from 'luxon';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { AppState, FlatList, Pressable, StyleSheet, View } from 'react-native';
import { PulseColors as C, PulseRadius, PulseSpacing } from '@/constants/pulse-theme';
import { useCalendarEntries } from '@/hooks/use-calendar-entries';
import { fetchCalendarCandidates, type PulseEvent } from '@/lib/event-query';
import { eventWhen } from '@/lib/event-time';
import { freeWindows } from '@/lib/schedule/availability';
import { rankEvents } from '@/lib/schedule/recommendations';
import { defaultPreferences } from '@/lib/schedule/time';
import { hasMultipleOccurrences } from '@/lib/schedule/import/review';
import { scheduleError } from '@/lib/schedule/repository';
import { setRSVP } from '@/lib/rsvp-repository';
import { supabase } from '@/lib/supabase';
import { useEvents } from '@/providers/events-provider';
import { useSchedule } from '@/providers/schedule-provider';
import { useRSVPs } from '@/providers/rsvp-provider';
import { ActionSheet, Button, EmptyState, ErrorState, IconButton, InfoCard, InfoRow, InlineMessage, LoadingState, PreviewLink, PulseIcon, PulseText, Screen, SegmentedControl, TitleHeader } from '../ui';
import { CalendarNavigation } from './calendar-navigation';
import { fitLabels } from './fit-labels';

type Entry = { id: string; title: string; location: string | null | undefined; start: number; end: number; allDay: boolean; href: Href; kind: string };


export default function CalendarScreen() {
  const schedule = useSchedule(), rsvps = useRSVPs();
  const preferences = schedule.data?.preferences ?? defaultPreferences();
  const zone = preferences.timezone;
  const [selected, setSelected] = useState(() => DateTime.now().setZone(zone).toISODate()!);
  const list = useRef<FlatList<Entry>>(null);
  const [menu, setMenu] = useState(false);
  const [rsvpError, setRSVPError] = useState<string | null>(null), [canceling, setCanceling] = useState(false);
  async function cancelUnavailable(eventId: string) {
    setCanceling(true); setRSVPError(null);
    try { await rsvps.mutate(userId => setRSVP(supabase, userId, eventId, 'cancelled')); }
    catch (reason) { setRSVPError(scheduleError(reason)); }
    finally { setCanceling(false); }
  }
  const day = DateTime.fromISO(selected, { zone }).startOf('day');
  const first = day.startOf('week');
  const range = { start: first.toMillis(), end: first.plus({ days: 7 }).toMillis() };
  const calendar = useCalendarEntries(range);
  const refreshSchedule = schedule.refresh, refreshRSVPs = rsvps.refresh;
  const refresh = useCallback(() => { refreshSchedule(); refreshRSVPs(); }, [refreshSchedule, refreshRSVPs]);
  useFocusEffect(useCallback(() => {
    refresh();
    const timer = setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 60000);
    return () => clearInterval(timer);
  }, [refresh]));
  const selectedRange = { start: day.toMillis(), end: day.plus({ days: 1 }).toMillis() };
  const entries: Entry[] = [
    ...calendar.occurrences.map(item => ({ id: item.id, title: item.title, location: item.location, start: item.start, end: item.end, allDay: item.allDay, href: { pathname: '/schedule-entry' as const, params: { id: item.seriesId, ...(schedule.data?.series.some(series => series.id === item.seriesId && hasMultipleOccurrences(series)) ? { occurrence: item.recurrenceKey } : {}) } }, kind: item.kind })),
    ...calendar.events.map(item => ({ id: `event:${item.event.id}`, title: item.event.title, location: item.event.location, start: item.start, end: item.end, allDay: !!item.event.pulse_all_day_start, href: { pathname: '/event' as const, params: { id: String(item.event.id) } }, kind: 'Pulse event' })),
  ].filter(item => item.start < selectedRange.end && selectedRange.start < item.end).sort((a, b) => a.start - b.start || a.id.localeCompare(b.id));
  const windows = calendar.complete ? freeWindows(calendar.busy, {
    start: DateTime.fromISO(`${selected}T${preferences.day_start}`, { zone }).toMillis(),
    end: DateTime.fromISO(`${selected}T${preferences.day_end}`, { zone }).toMillis(),
  }, preferences.minimum_gap) : [];
  const time = (value: number) => DateTime.fromMillis(value, { zone }).toFormat('h:mm a');
  const isToday = selected === DateTime.now().setZone(zone).toISODate();
  const addHref = { pathname: '/schedule-entry' as const, params: { date: selected } };
  const header = <TitleHeader title="Your calendar" right={<>
    <IconButton icon="refresh" label="Refresh calendar" onPress={refresh} />
    <IconButton icon="more" label="Schedule options" onPress={() => setMenu(true)} />
  </>} />;
  return <Screen scroll={false} header={header} bottomBar activeTab="calendar">
    <CalendarNavigation selected={selected} zone={zone} onSelect={value => { setSelected(value); list.current?.scrollToOffset({ offset: 0, animated: false }); }} />
    <FlatList ref={list} refreshing={calendar.loading} onRefresh={refresh} data={entries} keyExtractor={item => item.id} contentContainerStyle={styles.content}
      ListHeaderComponent={<View style={styles.section}>
        <View style={styles.dayHeader}>
          <View style={styles.fill}>
            <PulseText variant="label" tone="accent">{isToday ? 'Today' : day.toFormat('cccc')}</PulseText>
            <PulseText variant="title" accessibilityRole="header">{day.toFormat(isToday ? 'cccc, MMMM d' : 'MMMM d')}</PulseText>
            <PulseText variant="caption" tone="muted">Times in {zone.replace(/_/g, ' ')}</PulseText>
          </View>
          <Button compact variant="primary" icon="add" label="Add" accessibilityLabel="Add a class or commitment" href={addHref} />
        </View>
        {calendar.error ? <ErrorState message={calendar.error} onRetry={refresh} retryLabel="Retry calendar" /> : calendar.loading && !entries.length && <LoadingState label="Loading schedule" />}
        {!!calendar.unknown.length && <InlineMessage text={`${calendar.unknown.length} RSVP(s) have unknown times or are unavailable. Availability cannot be confirmed.`} />}
      </View>}
      ItemSeparatorComponent={() => <View style={styles.separator} />}
      renderItem={({ item }) => <EntryCard entry={item} zone={zone} endsAfterDay={item.end > selectedRange.end} />}
      ListEmptyComponent={!calendar.loading && !calendar.error ? <EmptyState title="Nothing scheduled" message="Add a class or commitment, or RSVP to a Pulse event to see it here." action={<Button label="Add entry" icon="add" href={addHref} />} /> : undefined}
      ListFooterComponent={<View style={styles.footer}>
        {!!calendar.unknown.length && <View style={styles.section}>
          <PulseText variant="heading" accessibilityRole="header">Needs attention</PulseText>
          {calendar.unknown.map(item => <InfoCard key={String(item.event_id)}>
            <InfoRow icon="info" title={item.event?.title ?? 'Unavailable RSVP'} detail="Time unavailable. Review this RSVP before relying on free-time suggestions." href={{ pathname: '/event', params: { id: String(item.event_id) } }} />
            <Button compact variant="danger" label="Cancel RSVP" accessibilityLabel={`Cancel RSVP: ${item.event?.title ?? 'unavailable event'}`} disabled={canceling} onPress={() => void cancelUnavailable(String(item.event_id))} />
          </InfoCard>)}
          <InlineMessage text={rsvpError} error />
        </View>}
        <CollapsibleSection title="Free time" summary={calendar.complete ? `${windows.length} free ${windows.length === 1 ? 'window' : 'windows'} ${isToday ? 'today' : 'this day'}` : 'Availability is not confirmed'}>
          {!calendar.complete ? <InlineMessage text="Load a complete schedule and known RSVP times to calculate availability." />
            : windows.length ? <InfoCard>{windows.map(window => <InfoRow key={window.start} icon="clock" title={`${time(window.start)} – ${time(window.end)}`} detail={duration(window.end - window.start)} />)}</InfoCard>
            : <InlineMessage text="No free windows meet your preferences on this day." />}
          {calendar.complete && <PulseText variant="caption" tone="muted">Free time reflects your saved schedule and going RSVPs; it does not include other device calendars.</PulseText>}
        </CollapsibleSection>
        <CollapsibleSection title="Activities this week" summary="Events that fit around your schedule">
          <Recommendations start={range.start} end={range.end} calendar={calendar} />
        </CollapsibleSection>
      </View>} />
    {menu && <ActionSheet visible title="Schedule options" onClose={() => setMenu(false)} actions={[
      { label: 'Import schedule', onPress: () => router.push('/import-schedule') },
      { label: 'Manage entries', onPress: () => router.push({ pathname: '/schedule-settings', params: { section: 'entries' } }) },
      { label: 'Preferences', onPress: () => router.push({ pathname: '/schedule-settings', params: { section: 'preferences' } }) },
    ]} />}
  </Screen>;
}

function duration(ms: number) {
  const minutes = Math.round(ms / 60000), hours = Math.floor(minutes / 60), rest = minutes % 60;
  return [hours && `${hours} hr`, rest && `${rest} min`].filter(Boolean).join(' ') || '0 min';
}

// One calendar entry: a time tile, then the same title/detail stack as the event page's info rows.
function EntryCard({ entry, zone, endsAfterDay }: { entry: Entry; zone: string; endsAfterDay: boolean }) {
  const start = DateTime.fromMillis(entry.start, { zone }), end = DateTime.fromMillis(entry.end, { zone });
  const isEvent = entry.kind === 'Pulse event';
  return <PreviewLink href={entry.href} label={`Open ${entry.title}`} style={styles.entry}>
    <View style={[styles.timeTile, isEvent && styles.eventTile]}>
      <PulseText variant="label" tone={isEvent ? 'accent' : 'default'}>{entry.allDay ? 'All day' : start.toFormat('h:mm')}</PulseText>
      {!entry.allDay && <PulseText variant="caption" tone="muted">{start.toFormat('a')}</PulseText>}
    </View>
    <View style={styles.fill}>
      <PulseText variant="label" tone={isEvent ? 'accent' : 'muted'}>{entry.kind}</PulseText>
      <PulseText variant="body" numberOfLines={2}>{entry.title}</PulseText>
      {!entry.allDay && <View style={styles.detail}><PulseIcon name="clock" size={14} /><PulseText variant="caption" tone="muted">{start.toFormat('h:mm a')} – {end.toFormat(endsAfterDay ? 'ccc h:mm a' : 'h:mm a')}</PulseText></View>}
      {!!entry.location && <View style={styles.detail}><PulseIcon name="pin" size={14} /><PulseText variant="caption" tone="muted" numberOfLines={1}>{entry.location}</PulseText></View>}
    </View>
    <PulseIcon name="next" size={18} />
  </PreviewLink>;
}

function CollapsibleSection({ title, summary, children }: { title: string; summary?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return <View style={styles.section}>
    <Pressable accessibilityRole="button" accessibilityLabel={title} accessibilityState={{ expanded: open }} onPress={() => setOpen(!open)} style={({ pressed }) => [styles.collapsible, pressed && styles.pressed]}>
      <View style={styles.fill}>
        <PulseText variant="heading">{title}</PulseText>
        {!open && !!summary && <PulseText variant="label" tone="muted">{summary}</PulseText>}
      </View>
      <PulseIcon name={open ? 'chevronUp' : 'chevronDown'} size={20} color={C.accent} />
    </Pressable>
    {open && children}
  </View>;
}

function Recommendations({ start, end, calendar }: { start: number; end: number; calendar: ReturnType<typeof useCalendarEntries> }) {
  const schedule = useSchedule(), rsvps = useRSVPs(), discovery = useEvents();
  const [fitsOnly, setFitsOnly] = useState(true);
  const key = `${schedule.userId}:${start}:${end}`;
  const [result, setResult] = useState<{ key: string; events: PulseEvent[]; error: string | null } | null>(null);
  useEffect(() => {
    const controller = new AbortController(); let active = true;
    void fetchCalendarCandidates(supabase, new Date(start).toISOString(), new Date(end).toISOString(), controller.signal)
      .then(events => { if (active) setResult({ key, events, error: null }); })
      .catch(error => { if (active) setResult({ key, events: [], error: scheduleError(error) }); });
    return () => { active = false; controller.abort(); };
  }, [key, start, end, schedule.data, rsvps.data]);
  const current = result?.key === key ? result : null;
  const candidates = rankEvents((current?.events ?? []).filter(event => !discovery.filters.categories.length || discovery.filters.categories.includes(event.category as typeof discovery.filters.categories[number])), calendar.busy, calendar.complete && !!current && !current.error, schedule.data?.preferences.categories ?? [], (rsvps.data ?? []).filter(item => item.status === 'going').map(item => String(item.event_id)), fitsOnly);
  return <View style={styles.section}>
    <SegmentedControl label="Show activities" options={['fits', 'all'] as const} value={fitsOnly ? 'fits' : 'all'} onChange={value => setFitsOnly(value === 'fits')} formatLabel={value => value === 'fits' ? 'Fits my schedule' : 'All'} />
    <PulseText variant="caption" tone="muted">Uses your current category filter and category interests. Events without verified times are omitted.</PulseText>
    {!current ? <LoadingState label="Loading activities" /> : current.error ? <InlineMessage error text={current.error} /> : <>
      {!calendar.complete && <InlineMessage text="Compatibility is unknown until your schedule and RSVPs finish loading successfully." />}
      {!candidates.length ? <InlineMessage text="No matching activities in this range." />
        : <InfoCard>{candidates.slice(0, 20).map(item => {
          const when = eventWhen(item.event);
          return <InfoRow key={String(item.event.id)} icon="date" title={item.event.title} detail={`${item.event.category} · ${when.date}${when.time ? ` · ${when.time}` : ''}`} extra={fitLabels[item.compatibility]} href={{ pathname: '/event', params: { id: String(item.event.id) } }} />;
        })}</InfoCard>}
      {candidates.length > 20 && <InlineMessage text={`Showing the top 20 of ${candidates.length} ranked activities.`} />}
    </>}
  </View>;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  content: { padding: PulseSpacing.lg, flexGrow: 1 },
  section: { gap: PulseSpacing.md, paddingBottom: PulseSpacing.lg },
  footer: { paddingTop: PulseSpacing.xl, gap: PulseSpacing.sm },
  dayHeader: { flexDirection: 'row', alignItems: 'flex-end', gap: PulseSpacing.md },
  separator: { height: PulseSpacing.md },
  entry: { padding: PulseSpacing.md, flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.md, borderRadius: PulseRadius.lg, borderWidth: 1, borderColor: C.border, backgroundColor: C.surface },
  timeTile: { width: 64, minHeight: 56, paddingVertical: PulseSpacing.sm, alignItems: 'center', justifyContent: 'center', borderRadius: PulseRadius.md, backgroundColor: C.surfaceRaised },
  eventTile: { borderWidth: 1, borderColor: C.accent },
  detail: { flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.xs },
  collapsible: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: PulseSpacing.md },
  pressed: { opacity: 0.55 },
});
