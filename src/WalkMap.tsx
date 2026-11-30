import { useEffect, useMemo, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { calculateTrackDistanceKm, estimateFareFromKm } from "./calculator";
import {
  AUTO_SAMPLE_INTERVAL_MS,
  DEFAULT_MAP_CENTER,
  DEFAULT_MAP_ZOOM,
  GROUND_RAIL_FILTER,
  GROUND_RAIL_LAYER_ID,
  GROUND_RAIL_TIES_LAYER_ID,
  OPENFREEMAP_STYLE_URL,
  SUBWAY_DETAIL_ZOOM,
  SUBWAY_RAIL_FILTER,
  SUBWAY_RAIL_LAYER_ID,
  TUNNEL_RAIL_FILTER,
  TUNNEL_RAIL_LAYER_ID,
  buildCurrentPointGeoJson,
  buildStartPointGeoJson,
  buildTrackLineGeoJson,
  createAccuracyCircleGeoJson,
  shouldAppendSampledPoint,
  shouldHideBaseStyleLayer,
} from "./mapUtils";
import { GeoPoint, TrackPoint } from "./types";

const TRACK_SOURCE_ID = "sanpo-rewards-track-source";
const START_SOURCE_ID = "sanpo-rewards-start-source";
const CURRENT_SOURCE_ID = "sanpo-rewards-current-source";
const ACCURACY_SOURCE_ID = "sanpo-rewards-accuracy-source";

interface WalkMapProps {
  activeTrack: TrackPoint[];
  selectedWalkTrack?: TrackPoint[];
  selectedWalkTitle?: string;
  farePerKmYen: number;
  onChangeActiveTrack: (next: TrackPoint[]) => void;
  onApplyDistanceToForm: (distanceKm: number, trackPoints: TrackPoint[]) => void;
  onCurrentLocationChange?: (location: GeoPoint | null) => void;
}

export function WalkMap({
  activeTrack,
  selectedWalkTrack = [],
  selectedWalkTitle,
  farePerKmYen,
  onChangeActiveTrack,
  onApplyDistanceToForm,
  onCurrentLocationChange,
}: WalkMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const isStyleReadyRef = useRef(false);
  const activeTrackRef = useRef<TrackPoint[]>(activeTrack);
  const tapAddModeRef = useRef(false);
  const onChangeActiveTrackRef = useRef(onChangeActiveTrack);

  const [viewMode, setViewMode] = useState<"active" | "selected">("active");
  const [currentPoint, setCurrentPoint] = useState<
    (GeoPoint & { accuracyMeters?: number }) | null
  >(null);
  const [isSampling, setIsSampling] = useState(false);
  const [tapAddMode, setTapAddMode] = useState(false);
  const [currentZoom, setCurrentZoom] = useState(DEFAULT_MAP_ZOOM);
  const [mapStatus, setMapStatus] = useState(
    "OpenFreeMap（移動経路・鉄道網）を読み込み中…"
  );
  const [geoMessage, setGeoMessage] = useState("");
  const [mapError, setMapError] = useState("");

  useEffect(() => {
    activeTrackRef.current = activeTrack;
  }, [activeTrack]);

  useEffect(() => {
    tapAddModeRef.current = tapAddMode;
  }, [tapAddMode]);

  useEffect(() => {
    onChangeActiveTrackRef.current = onChangeActiveTrack;
  }, [onChangeActiveTrack]);

  const hasSelectedWalkTrack = selectedWalkTrack.length > 0;
  const effectiveViewMode =
    viewMode === "selected" && hasSelectedWalkTrack ? "selected" : "active";

  const displayedTrack = useMemo(
    () =>
      effectiveViewMode === "selected" ? selectedWalkTrack : activeTrack,
    [effectiveViewMode, selectedWalkTrack, activeTrack]
  );

  const displayedDistanceKm = useMemo(
    () => calculateTrackDistanceKm(displayedTrack),
    [displayedTrack]
  );

  const estimatedFareYen = useMemo(
    () => estimateFareFromKm(displayedDistanceKm, farePerKmYen),
    [displayedDistanceKm, farePerKmYen]
  );

  const latestDisplayPoint = useMemo<GeoPoint | null>(() => {
    if (currentPoint) {
      return { lat: currentPoint.lat, lng: currentPoint.lng };
    }
    if (displayedTrack.length > 0) {
      const last = displayedTrack[displayedTrack.length - 1];
      return { lat: last.lat, lng: last.lng };
    }
    return null;
  }, [currentPoint, displayedTrack]);

  const syncGeoJsonSources = (
    map: maplibregl.Map,
    points: readonly TrackPoint[],
    current: (GeoPoint & { accuracyMeters?: number }) | null
  ) => {
    if (!isStyleReadyRef.current) return;

    const trackSource = map.getSource(TRACK_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    trackSource?.setData(buildTrackLineGeoJson(points));

    const startSource = map.getSource(START_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    startSource?.setData(buildStartPointGeoJson(points));

    const resolvedCurrent =
      current ??
      (points.length > 0
        ? {
            lat: points[points.length - 1].lat,
            lng: points[points.length - 1].lng,
          }
        : null);

    const currentSource = map.getSource(CURRENT_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    currentSource?.setData(buildCurrentPointGeoJson(resolvedCurrent));

    const accuracySource = map.getSource(ACCURACY_SOURCE_ID) as
      | maplibregl.GeoJSONSource
      | undefined;
    accuracySource?.setData(
      createAccuracyCircleGeoJson(current, current?.accuracyMeters)
    );
  };

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let map: maplibregl.Map;
    try {
      const initialFocus =
        activeTrackRef.current[activeTrackRef.current.length - 1];
      map = new maplibregl.Map({
        container,
        style: OPENFREEMAP_STYLE_URL,
        center: initialFocus
          ? [initialFocus.lng, initialFocus.lat]
          : DEFAULT_MAP_CENTER,
        zoom: DEFAULT_MAP_ZOOM,
        attributionControl: { compact: true },
      });
    } catch {
      setMapError(
        "このブラウザ環境では WebGL 地図を描画できませんでした。距離の手入力は引き続き利用できます。"
      );
      return;
    }

    mapRef.current = map;
    map.addControl(
      new maplibregl.NavigationControl({ showCompass: true }),
      "top-right"
    );
    map.addControl(
      new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }),
      "bottom-left"
    );

    map.on("load", () => {
      isStyleReadyRef.current = true;
      setMapStatus("OpenFreeMap 表示中（移動経路・鉄道網）");

      const style = map.getStyle();
      const hasOpenMapTiles = Boolean(style.sources?.openmaptiles);

      // 1. Hide excluded base layers (road oneway/direction arrows, river/waterway markings,
      //    and base railway line layers so our custom railway layers never double-stack).
      for (const layer of style.layers ?? []) {
        if (shouldHideBaseStyleLayer(layer.id, layer.type)) {
          try {
            map.setLayoutProperty(layer.id, "visibility", "none");
          } catch {
            // Ignore layers without visibility layout property
          }
        }
      }

      // 2. Railway network highlight layers:
      //    - Ground railway (solid orange + ties)
      //    - Underground heavy-rail tunnel (dashed orange, distinct from subway)
      //    - True subway (`subclass == "subway"` only, dashed purple; OpenFreeMap supplies at z14+)
      //    No road direction arrows and no river/waterway highlight layers are added.
      if (hasOpenMapTiles) {
        const groundRailFilter =
          GROUND_RAIL_FILTER as unknown as maplibregl.FilterSpecification;
        const tunnelRailFilter =
          TUNNEL_RAIL_FILTER as unknown as maplibregl.FilterSpecification;
        const subwayFilter =
          SUBWAY_RAIL_FILTER as unknown as maplibregl.FilterSpecification;

        if (!map.getLayer(GROUND_RAIL_LAYER_ID)) {
          map.addLayer({
            id: GROUND_RAIL_LAYER_ID,
            type: "line",
            source: "openmaptiles",
            "source-layer": "transportation",
            filter: groundRailFilter,
            paint: {
              "line-color": "#c2410c",
              "line-width": ["interpolate", ["linear"], ["zoom"], 10, 2, 14, 4],
              "line-opacity": 0.9,
            },
          });
        }

        if (!map.getLayer(GROUND_RAIL_TIES_LAYER_ID)) {
          map.addLayer({
            id: GROUND_RAIL_TIES_LAYER_ID,
            type: "line",
            source: "openmaptiles",
            "source-layer": "transportation",
            filter: groundRailFilter,
            paint: {
              "line-color": "#fff7ed",
              "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1, 14, 1.8],
              "line-dasharray": [2, 3],
              "line-opacity": 0.95,
            },
          });
        }

        if (!map.getLayer(TUNNEL_RAIL_LAYER_ID)) {
          map.addLayer({
            id: TUNNEL_RAIL_LAYER_ID,
            type: "line",
            source: "openmaptiles",
            "source-layer": "transportation",
            filter: tunnelRailFilter,
            paint: {
              "line-color": "#c2410c",
              "line-width": ["interpolate", ["linear"], ["zoom"], 10, 1.8, 14, 3.2],
              "line-dasharray": [2.5, 2.5],
              "line-opacity": 0.65,
            },
          });
        }

        if (!map.getLayer(SUBWAY_RAIL_LAYER_ID)) {
          map.addLayer({
            id: SUBWAY_RAIL_LAYER_ID,
            type: "line",
            source: "openmaptiles",
            "source-layer": "transportation",
            filter: subwayFilter,
            paint: {
              "line-color": "#7c3aed",
              "line-width": ["interpolate", ["linear"], ["zoom"], 12, 2.2, 14, 3.6, 16, 4.4],
              "line-dasharray": [3, 2],
              "line-opacity": 0.92,
            },
          });
        }
      }

      // 3. Accuracy circle, walk track line, start marker, and current location marker
      map.addSource(ACCURACY_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "sanpo-rewards-accuracy-fill",
        type: "fill",
        source: ACCURACY_SOURCE_ID,
        paint: {
          "fill-color": "#1a6994",
          "fill-opacity": 0.14,
        },
      });

      map.addSource(TRACK_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "sanpo-rewards-track-line",
        type: "line",
        source: TRACK_SOURCE_ID,
        layout: {
          "line-cap": "round",
          "line-join": "round",
        },
        paint: {
          "line-color": "#1d7a4c",
          "line-width": 4.5,
          "line-opacity": 0.92,
        },
      });

      map.addSource(START_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "sanpo-rewards-start-point",
        type: "circle",
        source: START_SOURCE_ID,
        paint: {
          "circle-radius": 7.5,
          "circle-color": "#1d7a4c",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#ffffff",
        },
      });

      map.addSource(CURRENT_SOURCE_ID, {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });
      map.addLayer({
        id: "sanpo-rewards-current-halo",
        type: "circle",
        source: CURRENT_SOURCE_ID,
        paint: {
          "circle-radius": 13,
          "circle-color": "#1a6994",
          "circle-opacity": 0.22,
        },
      });
      map.addLayer({
        id: "sanpo-rewards-current-point",
        type: "circle",
        source: CURRENT_SOURCE_ID,
        paint: {
          "circle-radius": 6.5,
          "circle-color": "#1a6994",
          "circle-stroke-width": 2.5,
          "circle-stroke-color": "#ffffff",
        },
      });

      syncGeoJsonSources(map, activeTrackRef.current, null);
    });

    map.on("zoomend", () => {
      setCurrentZoom(Number(map.getZoom().toFixed(1)));
    });

    map.on("click", (e) => {
      if (!tapAddModeRef.current) return;
      const nextPt: TrackPoint = {
        lat: Number(e.lngLat.lat.toFixed(6)),
        lng: Number(e.lngLat.lng.toFixed(6)),
        timestamp: new Date().toISOString(),
        segmentIndex: 0,
        source: "manual",
      };
      const nextTrack = [...activeTrackRef.current, nextPt];
      onChangeActiveTrackRef.current(nextTrack);
      setViewMode("active");
      setGeoMessage(
        `地図タップで経路点を追加しました（全 ${nextTrack.length} 点）`
      );
    });

    map.on("error", () => {
      setMapStatus(
        "地図タイルの読み込みに一部時間がかかっています（経路記録は継続できます）"
      );
    });

    return () => {
      isStyleReadyRef.current = false;
      map.remove();
      mapRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    syncGeoJsonSources(map, displayedTrack, currentPoint);
  }, [displayedTrack, currentPoint]);

  useEffect(() => {
    onCurrentLocationChange?.(latestDisplayPoint);
  }, [latestDisplayPoint, onCurrentLocationChange]);

  const recordOneShotPosition = (
    source: "manual" | "auto",
    flyToOnSuccess: boolean
  ) => {
    if (typeof navigator === "undefined" || !("geolocation" in navigator)) {
      setGeoMessage("このブラウザは位置情報（Geolocation API）に対応していません。");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = Number(pos.coords.latitude.toFixed(6));
        const lng = Number(pos.coords.longitude.toFixed(6));
        const accuracyMeters = Number.isFinite(pos.coords.accuracy)
          ? Math.round(pos.coords.accuracy)
          : undefined;

        const loc = { lat, lng, accuracyMeters };
        setCurrentPoint(loc);

        const prevPoints = activeTrackRef.current;
        if (source === "auto" && !shouldAppendSampledPoint(prevPoints, loc)) {
          setGeoMessage(
            `現在地を更新しました（前回地点から30m未満のため経路点はそのまま）`
          );
          return;
        }

        const nextPoint: TrackPoint = {
          lat,
          lng,
          timestamp: new Date().toISOString(),
          segmentIndex: 0,
          accuracyMeters,
          source,
        };
        const nextTrack = [...prevPoints, nextPoint];
        onChangeActiveTrackRef.current(nextTrack);
        setViewMode("active");

        if (flyToOnSuccess && mapRef.current) {
          mapRef.current.flyTo({
            center: [lng, lat],
            zoom: Math.max(mapRef.current.getZoom(), DEFAULT_MAP_ZOOM),
            duration: 500,
          });
        }

        const km = calculateTrackDistanceKm(nextTrack);
        setGeoMessage(
          `現在地を記録しました（${nextTrack.length}点 / 計 ${km} km${accuracyMeters ? `・精度約${accuracyMeters}m` : ""}）`
        );
      },
      (err) => {
        const reason =
          err.code === 1
            ? "位置情報の許可が拒否されました。"
            : err.code === 2
              ? "現在地を取得できませんでした。"
              : "位置情報の取得がタイムアウトしました。";
        setGeoMessage(`${reason} 地図タップ追加や距離の手入力も利用できます。`);
        if (source === "auto" && err.code === 1) {
          setIsSampling(false);
        }
      },
      {
        enableHighAccuracy: true,
        timeout: 10_000,
        maximumAge: 5_000,
      }
    );
  };

  // Lightweight foreground-only interval sampling
  useEffect(() => {
    if (!isSampling) return;

    recordOneShotPosition("auto", true);

    const timerId = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      recordOneShotPosition("auto", false);
    }, AUTO_SAMPLE_INTERVAL_MS);

    const handleVisibility = () => {
      if (document.visibilityState === "visible") {
        recordOneShotPosition("auto", false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);

    return () => {
      window.clearInterval(timerId);
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [isSampling]);

  const isSubwayZoomVisible = currentZoom >= 14;

  const handleToggleSubwayZoom = () => {
    const map = mapRef.current;
    if (!map) return;
    map.easeTo({
      zoom: isSubwayZoomVisible ? DEFAULT_MAP_ZOOM : SUBWAY_DETAIL_ZOOM,
      duration: 450,
    });
  };

  const handleFitBounds = () => {
    const map = mapRef.current;
    if (!map) return;
    const coords: [number, number][] = displayedTrack.map((p) => [p.lng, p.lat]);
    if (currentPoint) {
      coords.push([currentPoint.lng, currentPoint.lat]);
    }
    if (coords.length === 0) {
      map.flyTo({ center: DEFAULT_MAP_CENTER, zoom: DEFAULT_MAP_ZOOM, duration: 400 });
      return;
    }
    if (coords.length === 1) {
      map.flyTo({ center: coords[0], zoom: DEFAULT_MAP_ZOOM, duration: 400 });
      return;
    }
    const bounds = new maplibregl.LngLatBounds(coords[0], coords[0]);
    for (const c of coords) bounds.extend(c);
    map.fitBounds(bounds, { padding: 48, maxZoom: 15, duration: 450 });
  };

  const handleClearTrack = () => {
    onChangeActiveTrack([]);
    setGeoMessage("記録中の移動経路をクリアしました。");
  };

  return (
    <section className="panel-card map-panel" aria-label="おさんぽ地図と移動経路">
      <div className="section-header">
        <div>
          <h2 className="section-title">
            <span aria-hidden="true">🗺️</span>
            <span>おさんぽ地図（経路・鉄道網）</span>
          </h2>
          <p className="chart-subtitle">
            数km〜10km圏スケールで移動経路と鉄道網（地上・地下鉄）を表示します。画面を開いている間のワンショット取得・軽量サンプリングに対応。
          </p>
        </div>

        {hasSelectedWalkTrack && (
          <div className="segmented-control" role="group" aria-label="表示する経路">
            <button
              type="button"
              className={`pill-button${effectiveViewMode === "active" ? " is-active" : ""}`}
              aria-pressed={effectiveViewMode === "active"}
              onClick={() => setViewMode("active")}
            >
              今の経路（{activeTrack.length}点）
            </button>
            <button
              type="button"
              className={`pill-button${effectiveViewMode === "selected" ? " is-active" : ""}`}
              aria-pressed={effectiveViewMode === "selected"}
              onClick={() => setViewMode("selected")}
            >
              選択ウォークの経路
            </button>
          </div>
        )}
      </div>

      <div className="map-toolbar">
        <button
          type="button"
          className="primary-button map-tool-btn"
          onClick={() => recordOneShotPosition("manual", true)}
        >
          <span aria-hidden="true">📍 </span>現在地を1点記録
        </button>
        <button
          type="button"
          className={`secondary-button map-tool-btn${isSampling ? " is-sampling" : ""}`}
          aria-pressed={isSampling}
          onClick={() => setIsSampling((prev) => !prev)}
        >
          <span aria-hidden="true">{isSampling ? "⏹ " : "▶️ "}</span>
          {isSampling ? "軽量記録を停止" : "軽量記録を開始（20秒間隔）"}
        </button>
        <button
          type="button"
          className={`secondary-button map-tool-btn${tapAddMode ? " is-active-tool" : ""}`}
          aria-pressed={tapAddMode}
          onClick={() => setTapAddMode((prev) => !prev)}
        >
          <span aria-hidden="true">✏️ </span>
          {tapAddMode ? "地図タップ追加：ON" : "地図タップで点追加"}
        </button>
        <button
          type="button"
          className={`secondary-button map-tool-btn${isSubwayZoomVisible ? " is-active-tool" : ""}`}
          aria-pressed={isSubwayZoomVisible}
          onClick={handleToggleSubwayZoom}
        >
          <span aria-hidden="true">🚇 </span>
          {isSubwayZoomVisible ? "広域スケールに戻す" : "地下鉄を表示（拡大）"}
        </button>
        <button
          type="button"
          className="secondary-button map-tool-btn"
          onClick={handleFitBounds}
        >
          全体を表示
        </button>
        {activeTrack.length > 0 && effectiveViewMode === "active" && (
          <button
            type="button"
            className="delete-outline-button"
            onClick={handleClearTrack}
          >
            経路クリア
          </button>
        )}
      </div>

      {mapError ? (
        <div className="empty-state" style={{ marginBlockStart: 12 }}>
          {mapError}
        </div>
      ) : (
        <div className="map-canvas-wrap">
          <div
            ref={containerRef}
            className={`map-canvas${tapAddMode ? " is-tap-mode" : ""}`}
            aria-label="移動経路と鉄道網の地図"
          />
          <div className="map-legend" aria-label="地図の凡例">
            <span className="map-legend-item">
              <span className="map-swatch map-swatch--track" aria-hidden="true" />
              移動経路
            </span>
            <span className="map-legend-item">
              <span className="map-swatch map-swatch--start" aria-hidden="true" />
              スタート
            </span>
            <span className="map-legend-item">
              <span className="map-swatch map-swatch--current" aria-hidden="true" />
              現在地
            </span>
            <span className="map-legend-item">
              <span className="map-swatch map-swatch--rail" aria-hidden="true" />
              地上鉄道
            </span>
            <span className="map-legend-item">
              <span className="map-swatch map-swatch--rail-tunnel" aria-hidden="true" />
              鉄道（地下区間）
            </span>
            <span className="map-legend-item">
              <span className="map-swatch map-swatch--subway" aria-hidden="true" />
              地下鉄{isSubwayZoomVisible ? "" : "（拡大で表示）"}
            </span>
          </div>
          <p className="map-subway-note">
            ※ 地下鉄路線は地図データの仕様上、ズーム拡大（z14以上）しないと表示されません（上の「地下鉄を表示（拡大）」ボタンでも切り替えられます）。
          </p>
        </div>
      )}

      <div className="map-footer-bar">
        <div className="map-metrics">
          <span>
            {effectiveViewMode === "selected" && selectedWalkTitle
              ? `表示中：${selectedWalkTitle}`
              : `記録点：${displayedTrack.length} 点`}
          </span>
          <strong>計測距離：{displayedDistanceKm} km</strong>
          <span>
            想定運賃目安（{farePerKmYen}円/km）：
            <strong>{estimatedFareYen.toLocaleString()} 円</strong>
          </span>
        </div>

        <button
          type="button"
          className="secondary-button map-apply-btn"
          disabled={displayedTrack.length < 2}
          onClick={() =>
            onApplyDistanceToForm(displayedDistanceKm, displayedTrack)
          }
        >
          この距離（{displayedDistanceKm} km）をフォームへ反映
        </button>
      </div>

      <p className="map-status-note" role="status" aria-live="polite">
        {geoMessage || mapStatus}
      </p>
    </section>
  );
}
