import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_ZOOM,
  buildStartPointGeoJson,
  buildTrackLineGeoJson,
  createAccuracyCircleGeoJson,
  isRailwayStyleLayer,
  shouldAppendSampledPoint,
  shouldHideBaseStyleLayer,
} from "./mapUtils";

describe("mapUtils (MapLibre track & railway layers, excluding oneway/river markers)", () => {
  it("uses city/ward scale (~5-10km) default zoom", () => {
    expect(DEFAULT_MAP_ZOOM).toBeGreaterThanOrEqual(11.5);
    expect(DEFAULT_MAP_ZOOM).toBeLessThanOrEqual(13.5);
  });

  it("hides road oneway/direction arrows and river/waterway markings while keeping rail layers", () => {
    expect(shouldHideBaseStyleLayer("road_oneway")).toBe(true);
    expect(shouldHideBaseStyleLayer("highway_arrow_direction")).toBe(true);
    expect(shouldHideBaseStyleLayer("waterway_river")).toBe(true);
    expect(shouldHideBaseStyleLayer("waterway-stream")).toBe(true);
    expect(shouldHideBaseStyleLayer("water_name_line")).toBe(true);

    expect(shouldHideBaseStyleLayer("rail_line")).toBe(false);
    expect(shouldHideBaseStyleLayer("transit_railway")).toBe(false);
    expect(shouldHideBaseStyleLayer("poi_station")).toBe(false);
    expect(shouldHideBaseStyleLayer("road_primary")).toBe(false);
  });

  it("identifies railway line layers properly", () => {
    expect(isRailwayStyleLayer("railway_transit", "line")).toBe(true);
    expect(isRailwayStyleLayer("rail_dash", "line")).toBe(true);
    expect(isRailwayStyleLayer("rail_label", "symbol")).toBe(false);
    expect(isRailwayStyleLayer("road_primary", "line")).toBe(false);
  });

  it("builds segmented track GeoJSON and start point feature", () => {
    const points = [
      { lat: 35.681, lng: 139.767, timestamp: "2026-11-30T01:00:00Z", segmentIndex: 0 },
      { lat: 35.685, lng: 139.77, timestamp: "2026-11-30T01:10:00Z", segmentIndex: 0 },
      { lat: 35.7, lng: 139.78, timestamp: "2026-11-30T01:20:00Z", segmentIndex: 1 },
      { lat: 35.705, lng: 139.785, timestamp: "2026-11-30T01:30:00Z", segmentIndex: 1 },
    ];
    const lines = buildTrackLineGeoJson(points);
    expect(lines.features).toHaveLength(2);

    const start = buildStartPointGeoJson(points);
    expect(start.features).toHaveLength(1);
    expect(start.features[0].geometry.type).toBe("Point");
  });

  it("skips auto-sampled points that are too close to the previous point", () => {
    const points = [
      { lat: 35.681236, lng: 139.767125, timestamp: "2026-11-30T01:00:00Z" },
    ];
    // ~5 meters away -> skip
    expect(
      shouldAppendSampledPoint(points, { lat: 35.68128, lng: 139.767125 }, 30)
    ).toBe(false);
    // ~111 meters away -> append
    expect(
      shouldAppendSampledPoint(points, { lat: 35.682236, lng: 139.767125 }, 30)
    ).toBe(true);
  });

  it("generates accuracy circle polygon only when accuracy >= 10m", () => {
    expect(
      createAccuracyCircleGeoJson({ lat: 35.68, lng: 139.76 }, 5).features
    ).toHaveLength(0);
    expect(
      createAccuracyCircleGeoJson({ lat: 35.68, lng: 139.76 }, 45).features
    ).toHaveLength(1);
  });
});
