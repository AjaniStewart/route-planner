import { useEffect, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { LatLng } from '../services/polyline';
import type { Crossing, RoutePoi } from '../analysis/interruptions';

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';

/** Cambridge, MA — near enough to the water and the river to look intentional. */
const DEFAULT_CENTER: [number, number] = [-71.0942, 42.3601];
const DEFAULT_ZOOM = 14;

const ROUTE_SOURCE = 'route';
const CROSSING_SOURCE = 'crossings';
const POI_SOURCE = 'pois';
const HOVER_SOURCE = 'hover';

export interface MapViewProps {
  waypoints: LatLng[];
  shape: LatLng[];
  crossings: Crossing[];
  waterPois: RoutePoi[];
  /** Point highlighted by the elevation chart, if any. */
  hoverPoint: LatLng | null;
  /**
   * Target to fly to. `nonce` is what triggers the move, so selecting the same
   * address twice still recentres the map, and unrelated re-renders never do.
   */
  flyTo: { lat: number; lon: number; nonce: number } | null;
  onMapClick: (point: LatLng) => void;
  onWaypointMove: (index: number, point: LatLng) => void;
  onWaypointDelete: (index: number) => void;
  /** Reports the map centre so address search can bias results to the view. */
  onCenterChange?: (center: LatLng) => void;
}

function lineFeature(shape: LatLng[]): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features:
      shape.length >= 2
        ? [
            {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'LineString',
                coordinates: shape.map((p) => [p.lon, p.lat]),
              },
            },
          ]
        : [],
  };
}

function pointFeatures(
  points: ReadonlyArray<{ lat: number; lon: number; kind?: string }>,
): GeoJSON.FeatureCollection {
  return {
    type: 'FeatureCollection',
    features: points.map((p) => ({
      type: 'Feature',
      properties: { kind: p.kind ?? '' },
      geometry: { type: 'Point', coordinates: [p.lon, p.lat] },
    })),
  };
}

export function MapView({
  waypoints,
  shape,
  crossings,
  waterPois,
  hoverPoint,
  flyTo,
  onMapClick,
  onWaypointMove,
  onWaypointDelete,
  onCenterChange,
}: MapViewProps) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<maplibregl.Map | null>(null);
  const markers = useRef<maplibregl.Marker[]>([]);

  /**
   * Whether the style has loaded and the route/POI sources exist.
   *
   * This must be state, not a ref: sources are created in the map's `load`
   * handler, which can fire *after* the first waypoints arrive. A data effect
   * running before then would find no source, silently skip the update, and
   * never retry — leaving a route with visible markers but no line. Making it
   * state re-runs those effects the moment the style is ready.
   */
  const [styleReady, setStyleReady] = useState(false);

  // Handlers are read through a ref so the map is built exactly once; rebinding
  // listeners on every render would drop clicks mid-interaction.
  const handlers = useRef({ onMapClick, onWaypointMove, onWaypointDelete, onCenterChange });
  handlers.current = { onMapClick, onWaypointMove, onWaypointDelete, onCenterChange };

  useEffect(() => {
    if (!container.current || map.current) return;

    const instance = new maplibregl.Map({
      container: container.current,
      style: STYLE_URL,
      center: DEFAULT_CENTER,
      zoom: DEFAULT_ZOOM,
    });
    map.current = instance;

    instance.addControl(new maplibregl.NavigationControl({ showCompass: false }), 'top-right');
    instance.addControl(
      new maplibregl.GeolocateControl({ trackUserLocation: false }),
      'top-right',
    );
    instance.addControl(new maplibregl.ScaleControl({ unit: 'imperial' }), 'bottom-left');

    instance.on('load', () => {
      instance.addSource(ROUTE_SOURCE, { type: 'geojson', data: lineFeature([]) });
      instance.addSource(CROSSING_SOURCE, { type: 'geojson', data: pointFeatures([]) });
      instance.addSource(POI_SOURCE, { type: 'geojson', data: pointFeatures([]) });
      instance.addSource(HOVER_SOURCE, { type: 'geojson', data: pointFeatures([]) });

      // Casing beneath the line keeps it legible over both parkland and asphalt.
      instance.addLayer({
        id: 'route-casing',
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 8, 'line-opacity': 0.9 },
      });
      instance.addLayer({
        id: 'route-line',
        type: 'line',
        source: ROUTE_SOURCE,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: { 'line-color': '#f04e23', 'line-width': 4.5 },
      });

      instance.addLayer({
        id: 'poi-dots',
        type: 'circle',
        source: POI_SOURCE,
        paint: {
          'circle-radius': 5,
          'circle-color': [
            'match',
            ['get', 'kind'],
            'drinking_water', '#0ea5e9',
            'toilets', '#8b5cf6',
            '#64748b',
          ],
          'circle-stroke-width': 2,
          'circle-stroke-color': '#ffffff',
        },
      });

      instance.addLayer({
        id: 'crossing-dots',
        type: 'circle',
        source: CROSSING_SOURCE,
        paint: {
          'circle-radius': 5,
          'circle-color': '#eab308',
          'circle-stroke-width': 2,
          'circle-stroke-color': '#1f2937',
        },
      });

      instance.addLayer({
        id: 'hover-dot',
        type: 'circle',
        source: HOVER_SOURCE,
        paint: {
          'circle-radius': 7,
          'circle-color': '#111827',
          'circle-stroke-width': 3,
          'circle-stroke-color': '#ffffff',
        },
      });

      instance.getCanvas().style.cursor = 'crosshair';
      setStyleReady(true);

      const center = instance.getCenter();
      handlers.current.onCenterChange?.({ lat: center.lat, lon: center.lng });
    });

    instance.on('moveend', () => {
      const center = instance.getCenter();
      handlers.current.onCenterChange?.({ lat: center.lat, lon: center.lng });
    });

    instance.on('click', (event) => {
      handlers.current.onMapClick({ lat: event.lngLat.lat, lon: event.lngLat.lng });
    });

    // The map is created before the CSS grid has settled its final track sizes,
    // so MapLibre's initial measurement is too small and the canvas paints into
    // a corner of its container. Watching the element keeps the canvas matched
    // to it here and on every later window resize.
    const observer = new ResizeObserver(() => instance.resize());
    observer.observe(container.current);

    return () => {
      observer.disconnect();
      instance.remove();
      map.current = null;
      setStyleReady(false);
    };
  }, []);

  // Each of these depends on `styleReady` so the data is (re)applied as soon as
  // the sources exist, not only when the data itself changes.

  // Recentre on a searched address. Keyed on the nonce, not the coordinates.
  useEffect(() => {
    if (!flyTo || !map.current) return;
    map.current.flyTo({
      center: [flyTo.lon, flyTo.lat],
      // Close enough to see individual streets without losing the surroundings.
      zoom: Math.max(map.current.getZoom(), 15),
      duration: 900,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [flyTo?.nonce]);

  // Route line.
  useEffect(() => {
    if (!styleReady) return;
    const source = map.current?.getSource(ROUTE_SOURCE) as maplibregl.GeoJSONSource | undefined;
    source?.setData(lineFeature(shape));
  }, [shape, styleReady]);

  // Crossings and amenities.
  useEffect(() => {
    if (!styleReady) return;
    const source = map.current?.getSource(CROSSING_SOURCE) as
      | maplibregl.GeoJSONSource
      | undefined;
    source?.setData(pointFeatures(crossings));
  }, [crossings, styleReady]);

  useEffect(() => {
    if (!styleReady) return;
    const source = map.current?.getSource(POI_SOURCE) as maplibregl.GeoJSONSource | undefined;
    source?.setData(pointFeatures(waterPois));
  }, [waterPois, styleReady]);

  useEffect(() => {
    if (!styleReady) return;
    const source = map.current?.getSource(HOVER_SOURCE) as maplibregl.GeoJSONSource | undefined;
    source?.setData(pointFeatures(hoverPoint ? [hoverPoint] : []));
  }, [hoverPoint, styleReady]);

  // Waypoint markers. Rebuilt whenever the waypoint list changes; a running
  // route has few enough waypoints that reconciling them individually would add
  // complexity without a measurable gain.
  useEffect(() => {
    const instance = map.current;
    if (!instance) return;

    for (const marker of markers.current) marker.remove();
    markers.current = [];

    waypoints.forEach((point, index) => {
      const el = document.createElement('div');
      el.className = 'waypoint-marker';
      const isStart = index === 0;
      const isEnd = index === waypoints.length - 1 && waypoints.length > 1;
      el.classList.add(isStart ? 'is-start' : isEnd ? 'is-end' : 'is-mid');
      el.textContent = isStart ? 'S' : isEnd ? 'F' : '';
      el.title = 'Drag to move · right-click to remove';

      const marker = new maplibregl.Marker({ element: el, draggable: true })
        .setLngLat([point.lon, point.lat])
        .addTo(instance);

      marker.on('dragend', () => {
        const { lat, lng } = marker.getLngLat();
        handlers.current.onWaypointMove(index, { lat, lon: lng });
      });

      el.addEventListener('contextmenu', (event) => {
        event.preventDefault();
        event.stopPropagation();
        handlers.current.onWaypointDelete(index);
      });
      // The map's own click handler would otherwise append a waypoint on top of
      // the one being grabbed.
      el.addEventListener('click', (event) => event.stopPropagation());

      markers.current.push(marker);
    });
    // `styleReady` is a dependency for the same reason as the source effects:
    // `map.current` is a ref, so without it a run that happened before the map
    // existed would never be retried.
  }, [waypoints, styleReady]);

  return <div ref={container} className="map-container" />;
}
