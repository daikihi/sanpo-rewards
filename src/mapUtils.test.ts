import { describe, expect, it } from "vitest";
import {
  DEFAULT_MAP_ZOOM,
  SUBWAY_DETAIL_ZOOM,
  SUBWAY_RAIL_FILTER,
  buildStartPointGeoJson,
  buildTrackLineGeoJson,
  classifyRailFeature,
  createAccuracyCircleGeoJson,
  isRailwayStyleLayer,
  shouldAppendSampledPoint,
  shouldHideBaseStyleLayer,
} from "./mapUtils";

describe("mapUtils (MapLibre track & railway layers, excluding oneway/river markers)", () => {
  it("uses city/ward scale (~5-10km) default zoom and z14+ zoom for subway detail", () => {
    expect(DEFAULT_MAP_ZOOM).toBeGreaterThanOrEqual(11.5);
    expect(DEFAULT_MAP_ZOOM).toBeLessThanOrEqual(13.5);
    expect(SUBWAY_DETAIL_ZOOM).toBeGreaterThanOrEqual(14);
  });

  it("hides road oneway/direction arrows, river/waterway markings, and base rail lines while keeping station labels", () => {
    expect(shouldHideBaseStyleLayer("road_oneway", "symbol")).toBe(true);
    expect(shouldHideBaseStyleLayer("highway_arrow_direction", "symbol")).toBe(true);
    expect(shouldHideBaseStyleLayer("waterway_river", "line")).toBe(true);
    expect(shouldHideBaseStyleLayer("waterway-stream", "line")).toBe(true);
    expect(shouldHideBaseStyleLayer("water_name_line", "symbol")).toBe(true);
    // Base railway lines are hidden to prevent double-rendering beneath custom layers
    expect(shouldHideBaseStyleLayer("railway", "line")).toBe(true);
    expect(shouldHideBaseStyleLayer("railway_transit", "line")).toBe(true);

    // Station labels and normal roads stay visible
    expect(shouldHideBaseStyleLayer("poi_station", "symbol")).toBe(false);
    expect(shouldHideBaseStyleLayer("road_primary", "line")).toBe(false);
  });

  it("strictly separates subways from heavy-rail underground tunnels", () => {
    // True subway (Tokyo Metro / Toei)
    expect(
      classifyRailFeature({ class: "transit", subclass: "subway", brunnel: "tunnel" })
    ).toBe("subway");
    expect(
      classifyRailFeature({ class: "transit", subclass: "subway" })
    ).toBe("subway");

    // Heavy rail underground tunnel (e.g. JR Keiyo / Sobu Rapid) MUST NOT be classified as subway
    expect(
      classifyRailFeature({ class: "rail", subclass: "rail", brunnel: "tunnel" })
    ).toBe("tunnel");
    expect(
      classifyRailFeature({ class: "rail", brunnel: "tunnel" })
    ).toBe("tunnel");

    // Ground heavy rail & surface transit
    expect(classifyRailFeature({ class: "rail", subclass: "rail" })).toBe("ground");
    expect(classifyRailFeature({ class: "transit", subclass: "monorail" })).toBe("ground");

    // Non-rail road
    expect(classifyRailFeature({ class: "primary", brunnel: "tunnel" })).toBe("other");

    // Subway filter must strictly match subclass === "subway" (no brunnel === "tunnel" clause)
    expect(JSON.stringify(SUBWAY_RAIL_FILTER)).toContain("subway");
    expect(JSON.stringify(SUBWAY_RAIL_FILTER)).not.toContain("tunnel");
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
    expect(
      shouldAppendSampledPoint(points, { lat: 35.68128, lng: 139.767125 }, 30)
    ).toBe(false);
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
