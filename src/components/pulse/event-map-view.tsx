import { useEffect, useRef } from 'react';
import { Platform, Text, View } from 'react-native';
import MapView, { Marker, PROVIDER_GOOGLE } from 'react-native-maps';
import type { Coordinate } from '@/lib/event-map';

export type MapMarker = Coordinate & { id: string; label: string; count: number; cluster?: boolean; select: () => void };
export type EventMapProps = {
  target: Coordinate;
  markers: MapMarker[];
  zoom?: number;
  onViewport?: (center: Coordinate, zoom: number) => void;
  onReady?: (ready: boolean) => void;
  onPick?: (point: Coordinate) => void;
};

export function EventMap({ target, markers, zoom = 15, onViewport, onPick, onReady }: EventMapProps) {
  const map = useRef<MapView>(null);
  const delta = 360 / 2 ** zoom;
  useEffect(() => {
    map.current?.animateToRegion({ ...target, latitudeDelta: delta, longitudeDelta: delta }, 250);
  }, [target, delta]);
  return <MapView ref={map} provider={Platform.OS === 'android' ? PROVIDER_GOOGLE : undefined}
    onMapReady={() => onReady?.(true)} style={{ height: 300 }} accessibilityLabel="Event map"
    initialRegion={{ ...target, latitudeDelta: delta, longitudeDelta: delta }}
    onPress={onPick ? event => onPick(event.nativeEvent.coordinate) : undefined}
    onRegionChangeComplete={region => onViewport?.(
      { latitude: region.latitude, longitude: region.longitude },
      Math.round(Math.log2(360 / region.longitudeDelta)),
    )}>
    {markers.map(marker => <Marker key={marker.id} coordinate={marker} title={marker.label}
      pinColor="#ff4d8d" onPress={marker.select}>
      {marker.count > 1 && <View style={{ width: 32, height: 32, borderRadius: 16, backgroundColor: '#ff4d8d', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: '#18131b', fontWeight: 'bold' }}>{marker.count}</Text>
      </View>}
    </Marker>)}
  </MapView>;
}
