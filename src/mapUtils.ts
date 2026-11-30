import { calculateHaversineDistanceMeters } from "./calculator";
import { GeoPoint, TrackPoint } from "./types";

export const OPENFREEMAP_STYLE_URL =
  "https://tiles.openfreemap.org/styles/positron";

// Default center (Tokyo Station) and zoom (~5-10km city/ward scale)
export const DEFAULT_MAP_CENTER: [number, number] = [139.767125, 35.681236];
export const DEFAULT_MAP_ZOOM = 12.2;
// OpenFreeMap / OpenMapTiles includes `subclass: "subway"` vector features from z14+
export const SUBWAY_DETAIL_ZOOM = 14.2;

export const MIN_AUTO_SAMPLE_DISTANCE_METERS = 30;
export const AUTO_SAMPLE_INTERVAL_MS = 20_000;

export const GROUND_RAIL_LAYER_ID = "sanpo-rewards-rail-ground";
export const GROUND_RAIL_TIES_LAYER_ID = "sanpo-rewards-rail-ties";
export const TUNNEL_RAIL_LAYER_ID = "sanpo-rewards-rail-tunnel";
export const SUBWAY_RAIL_LAYER_ID = "sanpo-rewards-rail-subway";

/**
 * Determines whether a base OpenFreeMap style layer should be hidden
 * per v0.2 map spec: exclude road oneway/direction arrows, river/waterway markings,
 * and base railway line layers (which are replaced by our clean custom railway layers
 * to avoid double-rendering rail tunnels on top of ground rail).
 */
export function shouldHideBaseStyleLayer(
  layerId: string,
  layerType?: string
): boolean {
  const id = layerId.toLowerCase();
  // Exclude road direction / oneway arrows
  if (
    id.includes("oneway") ||
    id.includes("arrow") ||
    id.includes("direction")
  ) {
    return true;
  }
  // Exclude river / waterway markings and labels
  if (
    id.includes("waterway") ||
    id.includes("river") ||
    id.includes("stream") ||
    id.includes("canal") ||
    id.includes("water_name") ||
    id.includes("water-name")
  ) {
    return true;
  }
  // Hide base railway line layers so our ground/tunnel/subway layers render cleanly without stacking
  if (
    layerType === "line" &&
    (id.includes("rail") || id.includes("transit"))
  ) {
    return true;
  }
  return false;
}

export function isRailwayStyleLayer(
  layerId: string,
  layerType: string
): boolean {
  if (layerType !== "line") return false;
  const id = layerId.toLowerCase();
  return id.includes("rail") || id.includes("transit");
}

/**
 * Filter specifications for OpenMapTiles `transportation` source-layer.
 * Strictly separates:
 * - Ground railway (non-subway, non-tunnel)
 * - Underground/tunnel heavy railway (non-subway, brunnel == "tunnel")
 * - True subway lines (`subclass == "subway"` only; never matches JR/heavy-rail tunnels)
 */
export const GROUND_RAIL_FILTER = [
  "all",
  ["in", ["get", "class"], ["literal", ["rail", "transit"]]],
  ["!=", ["coalesce", ["get", "subclass"], ""], "subway"],
  ["!=", ["coalesce", ["get", "brunnel"], ""], "tunnel"],
] as const;

export const TUNNEL_RAIL_FILTER = [
  "all",
  ["in", ["get", "class"], ["literal", ["rail", "transit"]]],
  ["!=", ["coalesce", ["get", "subclass"], ""], "subway"],
  ["==", ["coalesce", ["get", "brunnel"], ""], "tunnel"],
] as const;

export const SUBWAY_RAIL_FILTER = [
  "==",
  ["coalesce", ["get", "subclass"], ""],
  "subway",
] as const;

export interface RailFeatureProps {
  class?: string;
  subclass?: string;
  brunnel?: string;
}

export type ClassifiedRailKind = "ground" | "tunnel" | "subway" | "other";

/**
 * Pure helper mirroring the MapLibre railway filter expressions for deterministic unit testing.
 */
export function classifyRailFeature(
  props: RailFeatureProps
): ClassifiedRailKind {
  if (props.subclass === "subway") {
    return "subway";
  }
  if (props.class !== "rail" && props.class !== "transit") {
    return "other";
  }
  if (props.brunnel === "tunnel") {
    return "tunnel";
  }
  return "ground";
}

export function buildTrackLineGeoJson(
  trackPoints: readonly TrackPoint[]
): GeoJSON.FeatureCollection {
  const bySegment = new Map<number, [number, number][]>();
  for (const pt of trackPoints) {
    const seg = pt.segmentIndex ?? 0;
    const coords = bySegment.get(seg) ?? [];
    coords.push([pt.lng, pt.lat]);
    bySegment.set(seg, coords);
  }

  const features: GeoJSON.Feature[] = [];
  for (const [segmentIndex, coords] of bySegment.entries()) {
    if (coords.length < 2) continue;
    features.push({
      type: "Feature",
      properties: { segmentIndex },
      geometry: {
        type: "LineString",
        coordinates: coords,
      },
    });
  }

  return { type: "FeatureCollection", features };
}

export function buildStartPointGeoJson(
  trackPoints: readonly TrackPoint[]
): GeoJSON.FeatureCollection {
  if (trackPoints.length === 0) {
    return { type: "FeatureCollection", features: [] };
  }
  const first = trackPoints[0];
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { label: "スタート" },
        geometry: {
          type: "Point",
          coordinates: [first.lng, first.lat],
        },
      },
    ],
  };
}

export function buildCurrentPointGeoJson(
  currentPoint: GeoPoint | null
): GeoJSON.FeatureCollection {
  if (!currentPoint) {
    return { type: "FeatureCollection", features: [] };
  }
  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: { label: "現在地" },
        geometry: {
          type: "Point",
          coordinates: [currentPoint.lng, currentPoint.lat],
        },
      },
    ],
  };
}

export function createAccuracyCircleGeoJson(
  center: GeoPoint | null,
  accuracyMeters?: number,
  steps = 36
): GeoJSON.FeatureCollection {
  if (
    !center ||
    !accuracyMeters ||
    !Number.isFinite(accuracyMeters) ||
    accuracyMeters < 10
  ) {
    return { type: "FeatureCollection", features: [] };
  }
  const radius = Math.min(accuracyMeters, 500);
  const earthRadius = 6_371_000;
  const latRad = (center.lat * Math.PI) / 180;
  const lngRad = (center.lng * Math.PI) / 180;
  const angularDist = radius / earthRadius;
  const coords: [number, number][] = [];

  for (let i = 0; i <= steps; i++) {
    const bearing = (2 * Math.PI * i) / steps;
    const sinLat =
      Math.sin(latRad) * Math.cos(angularDist) +
      Math.cos(latRad) * Math.sin(angularDist) * Math.cos(bearing);
    const pointLat = Math.asin(sinLat);
    const pointLng =
      lngRad +
      Math.atan2(
        Math.sin(bearing) * Math.sin(angularDist) * Math.cos(latRad),
        Math.cos(angularDist) - Math.sin(latRad) * Math.sin(pointLat)
      );
    coords.push([(pointLng * 180) / Math.PI, (pointLat * 180) / Math.PI]);
  }

  return {
    type: "FeatureCollection",
    features: [
      {
        type: "Feature",
        properties: {},
        geometry: {
          type: "Polygon",
          coordinates: [coords],
        },
      },
    ],
  };
}

export function shouldAppendSampledPoint(
  existingPoints: readonly TrackPoint[],
  candidate: GeoPoint,
  minDistanceMeters: number = MIN_AUTO_SAMPLE_DISTANCE_METERS
): boolean {
  if (existingPoints.length === 0) return true;
  const last = existingPoints[existingPoints.length - 1];
  return calculateHaversineDistanceMeters(last, candidate) >= minDistanceMeters;
}
