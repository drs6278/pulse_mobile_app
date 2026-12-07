import { router, useFocusEffect } from 'expo-router';
import { DateTime } from 'luxon';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Linking, TextInput, View, type ScrollViewInstance } from 'react-native';
import Supercluster from 'supercluster';

import { PulseColors, PulseSpacing } from '@/constants/pulse-theme';
import { eventCategories } from '@/lib/event-filters';
import { campusCenter, directionsUrl, eventPin, loadMapEvents, mapPeriods, mapWindow, mapZone, type MapPeriod } from '@/lib/event-map';
import { eventInterval, type PulseEvent } from '@/lib/event-query';
import { profileSessionClient } from '@/lib/profile/repository';
import { toLocal } from '@/lib/schedule/time';
import { useAuth } from '@/providers/auth-provider';
import { EventDateTimeInput } from './event-date-time-input';
import { EventMap, type MapMarker } from './event-map-view';
import { Button, PulseText, Screen, TitleHeader } from './ui';

const emptyEvents: PulseEvent[] = [];
const row = { flexDirection: 'row', flexWrap: 'wrap', gap: 8 } as const;

export function EventMapScreen() {
  const { session } = useAuth();
  const token = session?.access_token;
  const [titleSearch, setTitleSearch] = useState('');
  const [now, setNow] = useState(() => DateTime.now());
  const [period, setPeriod] = useState<MapPeriod>('Today');
  const [start, setStart] = useState(() => toLocal(now.setZone(mapZone).startOf('day')));
  const [end, setEnd] = useState(() => toLocal(now.setZone(mapZone).startOf('day').plus({ hours: 23, minutes: 59 })));
  const [allDay, setAllDay] = useState(true);
  const [categories, setCategories] = useState<string[]>([]);
  const [response, setResponse] = useState<{ key: string; token: string; events: PulseEvent[]; error: string }>();
  const [selection, setSelection] = useState<{ key: string; ids: string[] }>();
  const scroll = useRef<ScrollViewInstance>(null);
  const mapTop = useRef(0);
  const center = useRef(campusCenter);
  const [target, setTarget] = useState(campusCenter);
  const [zoom, setZoom] = useState(15);
  const [shown, setShown] = useState(50);
  const [visibleZoom, setVisibleZoom] = useState(15);
  const [linkError, setLinkError] = useState('');
  const [refresh, setRefresh] = useState(0);
  useFocusEffect(useCallback(() => { setNow(DateTime.now()); setRefresh(value => value + 1); }, []));
  useEffect(() => {
    const timer = setInterval(() => setNow(DateTime.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  let serializedWindow = '';
  let invalid = '';
  try { serializedWindow = JSON.stringify(mapWindow(period, now, start, end, allDay)); }
  catch (reason) { invalid = (reason as Error).message; }
  const key = JSON.stringify([serializedWindow, categories, titleSearch, refresh]);
  const currentResponse = response?.key === key && response.token === token ? response : undefined;
  const events = currentResponse?.events ?? emptyEvents;
  const error = currentResponse?.error ?? '';
  const loading = !!token && !!serializedWindow && !currentResponse;
  const selectedIds = selection?.key === key ? selection.ids : [];
  const setSelectedIds = useCallback((ids: string[]) => setSelection({ key, ids }), [key]);
  useEffect(() => {
    if (!token || !serializedWindow) return;
    const controller = new AbortController();
    void loadMapEvents(profileSessionClient(token), JSON.parse(serializedWindow), categories, titleSearch.trim(), controller.signal)
      .then(results => { if (!controller.signal.aborted) setResponse({ key, token, events: results, error: '' }); })
      .catch(() => { if (!controller.signal.aborted) setResponse({ key, token, events: emptyEvents, error: 'Unable to load events.' }); });
    return () => controller.abort();
  }, [token, serializedWindow, categories, titleSearch, key]);

  const groups = useMemo(() => {
    const byPin = new Map<string, { pin: NonNullable<ReturnType<typeof eventPin>>; events: PulseEvent[] }>();
    for (const event of events) {
      const pin = eventPin(event);
      if (!pin) continue;
      const id = pin.latitude + ',' + pin.longitude;
      const group = byPin.get(id) ?? { pin, events: [] };
      group.events.push(event);
      byPin.set(id, group);
    }
    return byPin;
  }, [events]);
  const clusters = useMemo(() => new Supercluster<{ id: string }>({ maxZoom: 14 }).load(
    [...groups].map(([id, { pin }]) => ({
      type: 'Feature', geometry: { type: 'Point', coordinates: [pin.longitude, pin.latitude] }, properties: { id },
    })),
  ), [groups]);
  const markers = useMemo(() => clusters.getClusters([-180, -90, 180, 90], visibleZoom).map(feature => {
    const [longitude, latitude] = feature.geometry.coordinates;
    const point = { latitude, longitude };
    if ('cluster' in feature.properties) {
      const { cluster_id, point_count } = feature.properties;
      return { ...point, id: 'cluster-' + cluster_id, label: point_count + ' venues', count: point_count, cluster: true,
        select: () => { setTarget(point); setZoom(clusters.getClusterExpansionZoom(cluster_id)); } };
    }
    const group = groups.get(feature.properties.id)!;
    return { ...point, id: feature.properties.id, label: group.events[0].location, count: group.events.length,
      select: () => setSelectedIds(group.events.map(event => event.id)) };
  }), [clusters, groups, visibleZoom, setSelectedIds]) satisfies MapMarker[];

  const pinnedCount = [...groups.values()].reduce((count, group) => count + group.events.length, 0);

  function renderEvent(event: PulseEvent, preview = false) {
    const pin = eventPin(event);
    const interval = eventInterval(event);
    const time = interval
      ? event.pulse_all_day_start ? 'All day' : [interval.start, interval.end].map(value =>
        DateTime.fromMillis(value, { zone: mapZone }).toLocaleString(DateTime.DATETIME_MED)).join(' – ')
      : event.event_date + ' · Time not listed';
    const online = event.pulse_place?.kind === 'online';
    return <View key={event.id} style={{ padding: 12, borderRadius: 12, backgroundColor: PulseColors.surface, gap: 6 }}>
      <PulseText variant="title">{event.title}</PulseText>
      <PulseText tone="muted">{time}</PulseText>
      <PulseText>{online ? 'Online' : event.location}</PulseText>
      {!online && !pin && <PulseText tone="muted">Location not pinned</PulseText>}
      <View style={row}>
        <Button compact label="View event" onPress={() => router.push({ pathname: '/event', params: { id: event.id } })} />
        {pin && !preview && <Button compact label="Show on map" onPress={() => {
          scroll.current?.scrollTo({ y: mapTop.current });
          setTarget({ ...pin });
          setZoom(17);
          setSelectedIds([event.id]);
        }} />}
        {pin && <Button compact label="Directions" onPress={() => {
          setLinkError('');
          void Linking.openURL(directionsUrl(pin)).catch(() => setLinkError('Unable to open directions.'));
        }} />}
      </View>
    </View>;
  }

  return <Screen scrollRef={scroll} header={<TitleHeader title="Event map" />} bottomBar activeTab="home" onRefresh={() => setRefresh(value => value + 1)} refreshing={loading}>
    <View style={{ padding: PulseSpacing.lg, gap: 12 }}>
      <TextInput accessibilityLabel="Search map events by title" placeholder="Search map events"
        value={titleSearch} onChangeText={setTitleSearch} autoCorrect={false}
        placeholderTextColor={PulseColors.textMuted}
        style={{ minHeight: 44, paddingHorizontal: 12, borderRadius: 10, color: PulseColors.text, backgroundColor: PulseColors.surface }} />
      <PulseText tone="muted">Erie time</PulseText>
      <View style={row}>{mapPeriods.map(value =>
        <Button compact key={value} label={value} selected={period === value} onPress={() => setPeriod(value)} />)}</View>
      {period === 'Custom' && <>
        <Button compact label={allDay ? 'All-day range' : 'Specific times'} onPress={() => setAllDay(value => !value)} />
        <EventDateTimeInput label="Start" timezone={mapZone} value={start} disabled={false} mode={allDay ? 'date' : undefined} onChange={setStart} />
        <EventDateTimeInput label="End" timezone={mapZone} value={end} disabled={false} mode={allDay ? 'date' : undefined} onChange={setEnd} />
      </>}
      <View style={row}>{eventCategories.map(category => <Button key={category} compact label={category}
        selected={categories.includes(category)}
        onPress={() => setCategories(current => current.includes(category) ? current.filter(item => item !== category) : [...current, category])} />)}</View>
      {!!invalid && <PulseText>{invalid}</PulseText>}
      {!!error && <><PulseText>{error}</PulseText><Button label="Retry" onPress={() => setRefresh(value => value + 1)} /></>}
      {!!linkError && <PulseText>{linkError}</PulseText>}
      {!loading && events.length > 0 && <PulseText tone="muted">
        {pinnedCount ? pinnedCount + ' of ' + events.length + ' events on the map' : 'These events have no map pins. See the event list below.'}
      </PulseText>}
      <View onLayout={event => { mapTop.current = event.nativeEvent.layout.y; }}>
        <EventMap target={target} zoom={zoom} markers={markers} onViewport={(point, value) => {
          center.current = point;
          setVisibleZoom(value);
        }} />
      </View>
      <View style={row}>
        <Button compact label="Back to campus" onPress={() => { setTarget({ ...campusCenter }); setZoom(15); setSelectedIds([]); }} />
        <Button compact label="Zoom in" disabled={visibleZoom >= 19} onPress={() => { setTarget({ ...center.current }); setZoom(visibleZoom + 1); }} />
        <Button compact label="Zoom out" disabled={visibleZoom <= 2} onPress={() => { setTarget({ ...center.current }); setZoom(visibleZoom - 1); }} />
      </View>
      {selectedIds.length > 0 && <>
        <Button compact label="Close map preview" onPress={() => setSelectedIds([])} />
        {events.filter(event => selectedIds.includes(event.id)).map(event => renderEvent(event, true))}
      </>}
      {!invalid && !error && <View accessibilityLiveRegion="polite"><PulseText tone="muted">
        {loading ? 'Loading events…' : events.length ? events.length + (events.length === 1 ? ' event' : ' events') : 'No events match these filters.'}
      </PulseText></View>}
      {events.slice(0, shown).map(event => renderEvent(event))}
      {shown < events.length && <Button label="Show more events" onPress={() => setShown(value => value + 50)} />}
    </View>
  </Screen>;
}
