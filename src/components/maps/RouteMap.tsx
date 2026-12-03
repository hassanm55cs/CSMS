import { useEffect, useRef, useState, type MutableRefObject } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import 'maplibre-gl/dist/maplibre-gl.css';
import { maplibreGL } from '@maplibre/maplibre-gl-leaflet';
import { setWorkerUrl } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';

setWorkerUrl(workerUrl);

export type LatLngPoint = {
  latitude: number;
  longitude: number;
  label?: string;
};

export type RouteStep = {
  instruction: string;
  distanceMeters: number;
};

export type RouteSummary = {
  distanceKm: number;
  durationMinutes: number;
  steps: RouteStep[];
};

interface RouteMapProps {
  /** Primary point (e.g. customer or selected branch) */
  destination?: LatLngPoint | null;
  /** Origin point (e.g. driver current location) — draws a free OSRM driving route when paired with destination */
  origin?: LatLngPoint | null;
  /** Optional branch location marker */
  branch?: LatLngPoint | null;
  /** Allow clicking on the map to pick coordinates */
  onPickLocation?: (latitude: number, longitude: number) => void;
  /** Show turn-by-turn navigation steps below the map */
  showTurnByTurn?: boolean;
  /** Show the C/D marker key on live driver tracking maps. */
  showTrackingLegend?: boolean;
  /** Show a handoff to the device's navigation app (used by the assigned driver). */
  navigationEnabled?: boolean;
  /** Let the navigation app use its live device location as the route origin. */
  navigationFromCurrentLocation?: boolean;
  /** Keep the map centered on the moving origin as GPS updates arrive. */
  followOrigin?: boolean;
  height?: number;
  className?: string;
}

const DEFAULT_CENTER: [number, number] = [30.0444, 31.2357]; // Cairo fallback

function escapeHtml(value: string): string {
  return value.replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character] ?? character);
}

function createPinIcon(color: string, glyph: string) {
  return L.divIcon({
    className: 'csms-map-pin',
    html: `<div style="width:30px;height:30px;border-radius:50%;background:${color};color:#fff;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;border:2.5px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,0.35);">${glyph}</div>`,
    iconSize: [30, 30],
    iconAnchor: [15, 15],
  });
}

function formatStepInstruction(step: any): string {
  const type = step?.maneuver?.type ?? '';
  const modifier = step?.maneuver?.modifier ? ` ${step.maneuver.modifier}` : '';
  const road = step?.name ? ` onto ${step.name}` : '';
  if (type === 'depart') return `Head${modifier}${road}`.trim();
  if (type === 'arrive') return 'Arrive at destination';
  if (type === 'turn') return `Turn${modifier}${road}`.trim();
  if (type === 'roundabout') return `Enter roundabout${road}`.trim();
  return `${type || 'Continue'}${modifier}${road}`.trim();
}

export function RouteMap({
  destination,
  origin,
  branch,
  onPickLocation,
  showTurnByTurn = false,
  showTrackingLegend = false,
  navigationEnabled = false,
  navigationFromCurrentLocation = false,
  followOrigin = false,
  height = 280,
  className = '',
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);
  const destinationMarkerRef = useRef<L.Marker | null>(null);
  const originMarkerRef = useRef<L.Marker | null>(null);
  const branchMarkerRef = useRef<L.Marker | null>(null);
  const destinationLabelRef = useRef<L.Tooltip | null>(null);
  const originLabelRef = useRef<L.Tooltip | null>(null);
  const routeLineRef = useRef<L.Polyline | null>(null);
  const routeRequestRef = useRef<AbortController | null>(null);
  const routeRequestDestinationRef = useRef<string | null>(null);
  const markerAnimationRef = useRef<number | null>(null);
  const fittedRouteRef = useRef(false);
  const initialViewRef = useRef(false);
  const destinationRef = useRef<string | null>(null);
  const lastRoutedOriginRef = useRef<{ latitude: number; longitude: number; destinationKey: string; at: number } | null>(null);
  const pickHandlerRef = useRef(onPickLocation);
  pickHandlerRef.current = onPickLocation;

  const [routeSummary, setRouteSummary] = useState<RouteSummary | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  const [routeError, setRouteError] = useState(false);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: 12,
      zoomControl: true,
    });

    maplibreGL({ style: 'https://tiles.openfreemap.org/styles/liberty' }).addTo(map);

    const group = L.layerGroup().addTo(map);
    map.on('click', (event: L.LeafletMouseEvent) => {
      if (pickHandlerRef.current) {
        pickHandlerRef.current(
          Number(event.latlng.lat.toFixed(6)),
          Number(event.latlng.lng.toFixed(6)),
        );
      }
    });

    mapRef.current = map;
    layerGroupRef.current = group;

    const invalidateSize = () => requestAnimationFrame(() => map.invalidateSize({ pan: false }));
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(invalidateSize)
      : null;
    resizeObserver?.observe(containerRef.current);
    const resizeTimer = window.setTimeout(invalidateSize, 180);

    return () => {
      window.clearTimeout(resizeTimer);
      resizeObserver?.disconnect();
      routeRequestRef.current?.abort();
      if (markerAnimationRef.current !== null) cancelAnimationFrame(markerAnimationRef.current);
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
      destinationLabelRef.current = null;
      originLabelRef.current = null;
    };
  }, []);

  // Keep Leaflet markers mounted and only move the points that changed.
  // Rebuilding the layer group on each GPS update made the driver pin flicker.
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    const destinationKey = destination ? `${destination.latitude}:${destination.longitude}` : null;
    if (destinationRef.current !== destinationKey) {
      destinationRef.current = destinationKey;
      fittedRouteRef.current = false;
      initialViewRef.current = false;
      lastRoutedOriginRef.current = null;
    }

    const updateMarker = (
      markerRef: MutableRefObject<L.Marker | null>,
      point: LatLngPoint | null | undefined,
      color: string,
      glyph: string,
      animate = false,
    ) => {
      if (!point) {
        if (markerRef.current) group.removeLayer(markerRef.current);
        markerRef.current = null;
        return;
      }

      if (!markerRef.current) {
        markerRef.current = L.marker([point.latitude, point.longitude], {
          icon: createPinIcon(color, glyph, glyph === 'C' && showTrackingLegend ? point.label || 'Customer' : undefined),
          zIndexOffset: glyph === 'C' ? 1000 : 0,
        }).addTo(group);
        markerRef.current.bindTooltip(point.label || glyph, {
          direction: glyph === 'C' ? 'right' : 'top',
          offset: glyph === 'C' ? [18, 0] : [0, -14],
          opacity: 0.98,
        });
        return;
      }

      const marker = markerRef.current;
      const start = marker.getLatLng();
      const target = L.latLng(point.latitude, point.longitude);
      const labelChanged = point.label && marker.getTooltip()?.getContent() !== point.label;
      if (labelChanged) {
        marker.setTooltipContent(point.label);
      }
      if (start.distanceTo(target) < 1) return;

      if (!animate || start.distanceTo(target) > 1200) {
        marker.setLatLng(target);
        return;
      }

      if (markerAnimationRef.current !== null) cancelAnimationFrame(markerAnimationRef.current);
      const startedAt = performance.now();
      const duration = 850;
      const step = (now: number) => {
        const progress = Math.min(1, (now - startedAt) / duration);
        const eased = 1 - Math.pow(1 - progress, 3);
        marker.setLatLng([
          start.lat + (target.lat - start.lat) * eased,
          start.lng + (target.lng - start.lng) * eased,
        ]);
        if (progress < 1) markerAnimationRef.current = requestAnimationFrame(step);
        else markerAnimationRef.current = null;
      };
      markerAnimationRef.current = requestAnimationFrame(step);
    };

    updateMarker(destinationMarkerRef, destination, '#dc2626', 'C');
    updateMarker(originMarkerRef, origin, '#2563eb', 'D', true);
    updateMarker(branchMarkerRef, branch, '#059669', 'B');

    const updateTrackingLabel = (
      labelRef: MutableRefObject<L.Tooltip | null>,
      point: LatLngPoint | null | undefined,
      markerLetter: 'C' | 'D',
      fallbackLabel: string,
    ) => {
      if (!showTrackingLegend || !point) {
        if (labelRef.current) map.removeLayer(labelRef.current);
        labelRef.current = null;
        return;
      }

      const content = `${markerLetter} · ${point.label || fallbackLabel}`;
      if (!labelRef.current) {
        labelRef.current = L.tooltip({
          permanent: true,
          direction: 'right',
          offset: [18, 0],
          opacity: 1,
          className: 'csms-tracking-label',
        })
          .setLatLng([point.latitude, point.longitude])
          .setContent(escapeHtml(content))
          .addTo(map);
        return;
      }

      labelRef.current.setLatLng([point.latitude, point.longitude]);
      if (labelRef.current.getContent() !== escapeHtml(content)) {
        labelRef.current.setContent(escapeHtml(content));
      }
    };

    updateTrackingLabel(destinationLabelRef, destination, 'C', 'Customer location');
    updateTrackingLabel(originLabelRef, origin, 'D', 'Driver location');

    if (!initialViewRef.current) {
      const bounds = [destination, origin, branch]
        .filter((point): point is LatLngPoint => Boolean(point))
        .map(point => [point.latitude, point.longitude] as [number, number]);
      if (bounds.length === 1) map.setView(bounds[0], 14);
      else if (bounds.length > 1) map.fitBounds(bounds, { padding: [36, 36], maxZoom: 15 });
      if (bounds.length > 0) initialViewRef.current = true;
    }
  }, [
    destination?.latitude, destination?.longitude, destination?.label,
    origin?.latitude, origin?.longitude, origin?.label,
    branch?.latitude, branch?.longitude, branch?.label,
    showTrackingLegend,
  ]);

  // Recalculate the road route only when the driver has moved enough or at most
  // every 15 seconds. GPS marker animation remains immediate between route calls.
  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    if (!origin || !destination) {
      routeRequestRef.current?.abort();
      routeRequestRef.current = null;
      routeRequestDestinationRef.current = null;
      lastRoutedOriginRef.current = null;
      fittedRouteRef.current = false;
      if (routeLineRef.current) group.removeLayer(routeLineRef.current);
      routeLineRef.current = null;
      setRouteSummary(null);
      setRouteError(false);
      setRouteLoading(false);
      return;
    }

    const destinationKey = `${destination.latitude}:${destination.longitude}`;
    if (routeRequestRef.current) {
      if (routeRequestDestinationRef.current === destinationKey) return;
      routeRequestRef.current.abort();
      routeRequestRef.current = null;
    }
    const previous = lastRoutedOriginRef.current;
    const movedMeters = previous
      ? L.latLng(previous.latitude, previous.longitude).distanceTo([origin.latitude, origin.longitude])
      : Number.POSITIVE_INFINITY;
    const destinationChanged = previous?.destinationKey !== destinationKey;
    const refreshDue = !previous || destinationChanged || movedMeters >= 120 || Date.now() - previous.at >= 15000;
    if (!refreshDue) return;

    lastRoutedOriginRef.current = {
      latitude: origin.latitude,
      longitude: origin.longitude,
      destinationKey,
      at: Date.now(),
    };
    routeRequestRef.current?.abort();
    const controller = new AbortController();
    routeRequestRef.current = controller;
    routeRequestDestinationRef.current = destinationKey;
    const routeOrigin = origin;
    const routeDestination = destination;
    setRouteLoading(true);
    setRouteError(false);

    const updateRouteLine = (points: L.LatLngExpression[], fallback = false) => {
      const style: L.PolylineOptions = fallback
        ? { color: '#2563eb', weight: 3, dashArray: '6 8', opacity: 0.7 }
        : { color: '#2563eb', weight: 4, opacity: 0.85 };
      if (routeLineRef.current) {
        routeLineRef.current.setLatLngs(points);
        routeLineRef.current.setStyle(style);
      } else {
        routeLineRef.current = L.polyline(points, style).addTo(group);
      }
      if (!fittedRouteRef.current) {
        map.fitBounds(routeLineRef.current.getBounds(), { padding: [36, 36], maxZoom: 15 });
        fittedRouteRef.current = true;
      } else if (followOrigin) {
        map.panTo([routeOrigin.latitude, routeOrigin.longitude], { animate: true, duration: 0.45 });
      }
    };

    const loadRoute = async () => {
      try {
        const url = `https://router.project-osrm.org/route/v1/driving/${routeOrigin.longitude},${routeOrigin.latitude};${routeDestination.longitude},${routeDestination.latitude}?overview=full&geometries=geojson&steps=true`;
        const response = await fetch(url, { signal: controller.signal });
        if (!response.ok) throw new Error('Route unavailable');
        const data = await response.json();
        const route = data?.routes?.[0];
        if (!route) throw new Error('No road route found');

        const coords: [number, number][] = (route.geometry?.coordinates ?? []).map(
          ([lng, lat]: [number, number]) => [lat, lng],
        );
        if (controller.signal.aborted) return;
        if (coords.length > 1) updateRouteLine(coords);

        const rawSteps = route.legs?.[0]?.steps ?? [];
        setRouteSummary({
          distanceKm: Number((route.distance / 1000).toFixed(1)),
          durationMinutes: Math.max(1, Math.round(route.duration / 60)),
          steps: rawSteps.map((s: any) => ({
            instruction: formatStepInstruction(s),
            distanceMeters: Math.round(s.distance ?? 0),
          })),
        });
      } catch {
        if (!controller.signal.aborted) {
          setRouteError(true);
          updateRouteLine([
            [routeOrigin.latitude, routeOrigin.longitude],
            [routeDestination.latitude, routeDestination.longitude],
          ], true);
          setRouteSummary(null);
        }
      } finally {
        if (routeRequestRef.current === controller) {
          routeRequestRef.current = null;
          routeRequestDestinationRef.current = null;
          setRouteLoading(false);
        }
      }
    };

    void loadRoute();
  }, [
    destination?.latitude, destination?.longitude,
    origin?.latitude, origin?.longitude,
    followOrigin,
  ]);

  const externalNavUrl = navigationEnabled && destination
    ? `https://www.google.com/maps/dir/?api=1${!navigationFromCurrentLocation && origin ? `&origin=${origin.latitude},${origin.longitude}` : ''}&destination=${destination.latitude},${destination.longitude}&travelmode=driving&dir_action=navigate`
    : null;

  return (
    <div className={className}>
      <div
        ref={containerRef}
        className="w-full rounded-2xl overflow-hidden border"
        style={{ height, borderColor: 'var(--border)', zIndex: 1 }}
      />
      {showTrackingLegend && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 mt-2 text-xs" style={{ color: 'var(--text-2)' }}>
          <span><strong style={{ color: '#dc2626' }}>C</strong> · Customer location</span>
          {origin && <span><strong style={{ color: '#2563eb' }}>D</strong> · Driver location</span>}
        </div>
      )}
      {(routeSummary || routeLoading || externalNavUrl) && (
        <div className="flex flex-wrap items-center justify-between gap-2 mt-2 text-xs" style={{ color: 'var(--text-3)' }}>
          <div>
            {routeLoading && !routeSummary
              ? 'Calculating road route…'
              : routeSummary
                ? <>Road distance: <strong style={{ color: 'var(--text)' }}>{routeSummary.distanceKm} km</strong> · ETA: <strong style={{ color: 'var(--text)' }}>{routeSummary.durationMinutes} min</strong></>
                : routeError
                  ? 'Road route is unavailable; the driver can still open turn-by-turn navigation.'
                : destination
                  ? `Target: ${destination.latitude.toFixed(5)}, ${destination.longitude.toFixed(5)}`
                  : null}
          </div>
          {externalNavUrl && (
            <a
              href={externalNavUrl}
              target="_blank"
              rel="noreferrer"
              className="font-semibold underline"
              style={{ color: 'var(--primary)' }}
            >
              Navigate in Google Maps →
            </a>
          )}
        </div>
      )}
      {showTurnByTurn && routeSummary && routeSummary.steps.length > 0 && (
        <details className="mt-3 rounded-xl border p-3 text-xs" style={{ borderColor: 'var(--border)', background: 'var(--surface-2)' }}>
          <summary className="cursor-pointer font-semibold" style={{ color: 'var(--text)' }}>
            Turn-by-turn directions ({routeSummary.steps.length} steps)
          </summary>
          <ol className="mt-2 space-y-1.5 list-decimal list-inside" style={{ color: 'var(--text-2)' }}>
            {routeSummary.steps.map((step, idx) => (
              <li key={idx}>
                {step.instruction}
                {step.distanceMeters > 0 && (
                  <span className="ml-1 font-mono" style={{ color: 'var(--text-4)' }}>
                    ({step.distanceMeters >= 1000 ? `${(step.distanceMeters / 1000).toFixed(1)} km` : `${step.distanceMeters} m`})
                  </span>
                )}
              </li>
            ))}
          </ol>
        </details>
      )}
    </div>
  );
}
