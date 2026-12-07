import { useState } from 'react';
import { View } from 'react-native';
import { campusCenter, campusVenues, type Coordinate } from '@/lib/event-map';
import type { EventDraft } from '@/lib/event-create';
import { EventMap } from './event-map-view';
import { Button, PulseText } from './ui';

export function EventLocationPicker({ draft, busy, change }: {
  draft: EventDraft; busy: boolean; change: (values: Partial<EventDraft>) => void;
}) {
  const [picker, setPicker] = useState<'venues' | 'pin'>();
  const [point, setPoint] = useState<Coordinate>(draft.place?.kind === 'physical' ? draft.place : campusCenter);
  const [target, setTarget] = useState(point);
  const [ready, setReady] = useState(false);
  const [zoom, setZoom] = useState(15);
  function select(point: Coordinate, venueId?: string, name?: string) {
    change({ place: { kind: 'physical', latitude: point.latitude, longitude: point.longitude, ...(venueId ? { venueId } : {}) }, location: name ?? (draft.place?.kind === 'online' ? '' : draft.location) });
    setPicker(undefined);
  }
  function move(latitude: number, longitude: number) {
    const step = 90 / 2 ** zoom;
    setTarget({
      latitude: Math.max(-85, Math.min(85, point.latitude + latitude * step)),
      longitude: ((point.longitude + longitude * step + 540) % 360) - 180,
    });
  }
  return <View style={{ gap: 8 }}>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
      <Button label="Campus venue" compact disabled={busy} onPress={() => setPicker(picker === 'venues' ? undefined : 'venues')} />
      <Button label="Drop pin" compact disabled={busy} onPress={() => { setReady(false); setPicker(picker === 'pin' ? undefined : 'pin'); }} />
      <Button label="Online" compact disabled={busy} onPress={() => { change({ place: { kind: 'online' }, location: 'Online' }); setPicker(undefined); }} />
    </View>
    {draft.place?.kind === 'physical' && <PulseText tone="muted">Pin set. Anyone who can open the event can see its exact location.</PulseText>}
    {picker === 'venues' && campusVenues.map(({ id, name, latitude, longitude }) =>
      <Button key={id} label={name} disabled={busy} onPress={() => select({ latitude, longitude }, id, name)} />)}
    {picker === 'pin' && <>
      <PulseText tone="muted">Tap the map or position its center over the venue.</PulseText>
      <View style={{ position: 'relative' }}>
        <EventMap target={target} zoom={zoom} markers={[]} onViewport={setPoint} onReady={setReady} onPick={point => { setPoint(point); setTarget(point); }} />
        {ready && <View pointerEvents="none" style={{ position: 'absolute', top: 141, left: '50%', marginLeft: -9, width: 18, height: 18, borderColor: '#ff4d8d', borderWidth: 3, borderRadius: 9 }} />}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Button label="Zoom in" compact disabled={zoom >= 19} onPress={() => { setTarget(point); setZoom(zoom + 1); }} />
        <Button label="Zoom out" compact disabled={zoom <= 2} onPress={() => { setTarget(point); setZoom(zoom - 1); }} />
        <Button label="North" compact disabled={!ready || busy} onPress={() => move(1, 0)} />
        <Button label="South" compact disabled={!ready || busy} onPress={() => move(-1, 0)} />
        <Button label="West" compact disabled={!ready || busy} onPress={() => move(0, -1)} />
        <Button label="East" compact disabled={!ready || busy} onPress={() => move(0, 1)} />
        <Button label="Place pin here" compact disabled={busy || !ready} onPress={() => select(point)} />
      </View>
    </>}
  </View>;
}
