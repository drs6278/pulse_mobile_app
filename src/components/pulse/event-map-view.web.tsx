import { useEffect, useRef, useState } from 'react';
import type { Map as MapLibreMap, Marker } from 'maplibre-gl';
import type { EventMapProps } from './event-map-view';
import { PulseText } from './ui/text';
import 'maplibre-gl/dist/maplibre-gl.css';

export function EventMap(props: EventMapProps) {
  const container = useRef<HTMLDivElement>(null);
  const current = useRef(props);
  const [map, setMap] = useState<MapLibreMap | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => { current.current = props; }, [props]);

  useEffect(() => {
    let disposed = false;
    let instance: MapLibreMap | undefined;
    void import('maplibre-gl').then(({ Map, NavigationControl, getVersion, setWorkerUrl }) => {
      if (disposed || !container.current) return;
      // Metro emits the client bundle without MapLibre's adjacent module worker.
      // Use the worker from the same published version as the renderer.
      setWorkerUrl('https://cdn.jsdelivr.net/npm/maplibre-gl@' + getVersion() + '/dist/maplibre-gl-worker.mjs');
      const { target, zoom = 15 } = current.current;
      instance = new Map({
        container: container.current,
        style: 'https://tiles.openfreemap.org/styles/liberty',
        center: [target.longitude, target.latitude],
        // GL zoom uses 512-pixel tiles. Match the shared 256-pixel zoom scale.
        zoom: zoom - 1,
        maxZoom: 18,
        scrollZoom: false,
        dragRotate: false,
        pitchWithRotate: false,
        touchPitch: false,
      });
      instance.touchZoomRotate.disableRotation();
      instance.addControl(new NavigationControl({ showCompass: false }));
      const markReady = () => {
        setFailed(false);
        current.current.onReady?.(true);
      };
      instance.on('load', markReady);
      instance.on('idle', markReady);
      instance.on('error', () => {
        if (!instance?.loaded()) {
          setFailed(true);
          current.current.onReady?.(false);
        }
      });
      instance.on('moveend', () => {
        if (!instance) return;
        const point = instance.getCenter().wrap();
        current.current.onViewport?.({ latitude: point.lat, longitude: point.lng }, Math.round(instance.getZoom()) + 1);
      });
      instance.on('click', event => {
        const point = event.lngLat.wrap();
        current.current.onPick?.({ latitude: point.lat, longitude: point.lng });
      });
      setMap(instance);
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => { disposed = true; instance?.remove(); };
  }, []);

  const { target, zoom = 15, markers } = props;
  useEffect(() => { map?.jumpTo({ center: [target.longitude, target.latitude], zoom: zoom - 1 }); }, [map, target, zoom]);
  useEffect(() => {
    if (!map) return;
    let disposed = false;
    const active: Marker[] = [];
    void import('maplibre-gl').then(({ Marker }) => {
      if (disposed) return;
      for (const marker of markers) {
        const button = document.createElement('button');
        button.type = 'button';
        button.title = marker.label;
        button.setAttribute('aria-label', marker.label);
        button.style.cssText = 'padding:0;border:0;background:none;cursor:pointer';
        const badge = document.createElement('span');
        badge.setAttribute('aria-hidden', 'true');
        badge.style.cssText = 'display:grid;place-items:center;box-sizing:border-box;background:#ff4d8d;color:#18131b;border:2px solid white;width:32px;height:32px;font-weight:bold;box-shadow:0 2px 5px #0007';
        if (marker.cluster) {
          badge.style.borderRadius = '50%';
          badge.textContent = String(marker.count);
        } else {
          button.style.paddingBottom = '7px';
          badge.style.borderRadius = '50% 50% 50% 0';
          badge.style.transform = 'rotate(-45deg)';
          const center = document.createElement('span');
          center.style.transform = 'rotate(45deg)';
          center.textContent = marker.count > 1 ? String(marker.count) : '?';
          badge.append(center);
        }
        button.append(badge);
        button.addEventListener('click', event => {
          event.stopPropagation();
          marker.select();
        });
        active.push(new Marker({ element: button, anchor: marker.cluster ? 'center' : 'bottom' }).setLngLat([marker.longitude, marker.latitude]).addTo(map));
      }
    }).catch(() => { if (!disposed) setFailed(true); });
    return () => {
      disposed = true;
      active.forEach(marker => marker.remove());
    };
  }, [map, markers]);

  return <>
    {failed && <PulseText tone="muted">Street map unavailable. Event results are still available.</PulseText>}
    <div ref={container} aria-label="Event map" style={{ height: 300, width: '100%', isolation: 'isolate' }} />
  </>;
}
