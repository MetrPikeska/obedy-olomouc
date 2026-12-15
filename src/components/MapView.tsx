"use client";

import "maplibre-gl/dist/maplibre-gl.css";

import * as maplibregl from "maplibre-gl";
import type { GeoJSONSource, Map as MLMap, MapLayerMouseEvent } from "maplibre-gl";
import { useEffect, useRef } from "react";

import { OLOMOUC_CENTER } from "@/lib/config";
import type { Isochrones, Reach } from "@/lib/isochrone";
import type { RestaurantPin } from "@/lib/types";

const STYLE = "https://tiles.openfreemap.org/styles/positron";

// Turbopack cannot resolve MapLibre's worker via import.meta.url; serve it from /public
if (typeof window !== "undefined") {
  maplibregl.setWorkerUrl(new URL("/maplibre-gl-worker.mjs", window.location.origin).href);
}

type Stop = { px: number; fill: string; ring: string; ringPx: number };

// square stops: red ring = menu today, grey = no menu, amber frame = selected
const STOP_MENU: Stop = { px: 22, fill: "#141518", ring: "#d42a1f", ringPx: 4 };
const STOP_OTHER: Stop = { px: 12, fill: "#7b818a", ring: "#ffffff", ringPx: 1.5 };
const STOP_SELECTED: Stop = { px: 36, fill: "rgba(255,178,26,0.35)", ring: "#141518", ringPx: 3 };

function stopCanvas({ px, fill, ring, ringPx }: Stop, ratio = 2) {
  const n = px * ratio;
  const c = document.createElement("canvas");
  c.width = c.height = n;
  const g = c.getContext("2d")!;
  g.fillStyle = ring;
  g.fillRect(0, 0, n, n);
  const r = ringPx * ratio;
  g.fillStyle = fill;
  g.fillRect(r, r, n - 2 * r, n - 2 * r);
  return c;
}

/** Square stop marker drawn once into an RGBA bitmap for a symbol layer. */
function stopSquare(stop: Stop) {
  const c = stopCanvas(stop);
  const n = c.width;
  return { width: n, height: n, data: new Uint8Array(c.getContext("2d")!.getImageData(0, 0, n, n).data.buffer) };
}

type LegendState = { menu: boolean; others: boolean; selected: boolean; reach: Reach | null };

/** Legend in the map field; it lists only what the map currently draws. */
class LegendControl implements maplibregl.IControl {
  private el?: HTMLDivElement;
  private state: LegendState = { menu: false, others: false, selected: false, reach: null };

  onAdd() {
    this.el = document.createElement("div");
    this.el.className = "maplibregl-ctrl";
    Object.assign(this.el.style, {
      background: "rgba(255,255,255,0.94)",
      boxShadow: "0 0 0 2px rgba(0,0,0,0.1)",
      padding: "6px 8px",
      font: "12px/1.35 system-ui, sans-serif",
      color: "#141518",
      display: "grid",
      gridTemplateColumns: "22px auto",
      alignItems: "center",
      columnGap: "6px",
      rowGap: "3px",
    });
    this.render();
    return this.el;
  }

  onRemove() {
    this.el?.remove();
  }

  update(next: Partial<LegendState>) {
    this.state = { ...this.state, ...next };
    this.render();
  }

  private render() {
    const el = this.el;
    if (!el) return;
    el.replaceChildren();
    const row = (symbol: HTMLElement, label: string) => {
      const cell = document.createElement("span");
      Object.assign(cell.style, { display: "grid", placeItems: "center" });
      cell.append(symbol);
      const text = document.createElement("span");
      text.textContent = label;
      el.append(cell, text);
    };
    const square = (stop: Stop, cssPx: number) => {
      const img = document.createElement("img");
      img.src = stopCanvas(stop).toDataURL();
      img.alt = "";
      img.width = img.height = cssPx;
      return img;
    };
    const box = (css: Partial<CSSStyleDeclaration>, text = "") => {
      const b = document.createElement("span");
      b.textContent = text;
      Object.assign(b.style, { display: "grid", placeItems: "center", boxSizing: "border-box", ...css });
      return b;
    };
    const { menu, others, selected, reach } = this.state;
    // sizes as drawn around zoom 14, where the map opens
    if (menu) {
      row(square(STOP_MENU, 16), "podnik s dnešním menu");
      row(
        box(
          { width: "20px", height: "20px", borderRadius: "50%", background: "#141518", border: "3px solid #d42a1f", color: "#fff", fontSize: "10px", fontWeight: "700" },
          "5",
        ),
        "shluk podniků s menu (počet)",
      );
    }
    if (others) {
      row(square(STOP_OTHER, 9), "podnik bez menu");
      row(
        box(
          { width: "20px", height: "20px", borderRadius: "50%", background: "#fff", border: "1.5px solid #7b818a", color: "#4a4f57", fontSize: "10px", fontWeight: "700" },
          "12",
        ),
        "shluk podniků bez menu (počet)",
      );
    }
    if (selected) row(square(STOP_SELECTED, 20), "vybraný podnik");
    if (reach) {
      row(box({ width: "18px", height: "12px", background: "rgba(255,178,26,0.16)", border: "1.5px dashed #141518" }), `dosah pěšky za ${reach} min`);
      row(box({ width: "12px", height: "12px", borderRadius: "50%", background: "#ffb21a", border: "2.5px solid #141518" }), "výchozí bod");
    }
    el.style.display = el.childElementCount ? "grid" : "none";
  }
}

function toGeoJSON(pins: RestaurantPin[]): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: pins.map((p) => ({
      type: "Feature",
      id: p.id,
      geometry: { type: "Point", coordinates: [p.lon, p.lat] },
      properties: {
        slug: p.slug,
        name: p.name,
        menu: p.has_menu_today ? 1 : 0,
        rating: p.avg_rating ?? 0,
        n: p.n_reviews,
        cheapest: p.cheapest ?? 0,
      },
    })),
  };
}

const withoutMenu = (pins: RestaurantPin[]) => pins.filter((p) => !p.has_menu_today);
const withMenu = (pins: RestaurantPin[]) => pins.filter((p) => p.has_menu_today);

type Props = {
  pins: RestaurantPin[];
  selected?: string | null;
  onSelect?: (slug: string) => void;
  /** single-restaurant mini map */
  focus?: { lon: number; lat: number };
  className?: string;
  /** walking isochrones around `origin`; only the `reach` ring is drawn */
  isochrones?: Isochrones | null;
  reach?: Reach | null;
  origin?: [number, number] | null;
};

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function originGeoJSON(origin: [number, number] | null | undefined): GeoJSON.FeatureCollection {
  return origin
    ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: { type: "Point", coordinates: origin }, properties: {} }] }
    : EMPTY;
}

type Overlay = { isochrones?: Isochrones | null; reach?: Reach | null; origin?: [number, number] | null };

/** Show the chosen reach ring and the origin dot, and frame the ring. */
function applyOverlay(m: MLMap, { isochrones, reach, origin }: Overlay) {
  (m.getSource("iso") as GeoJSONSource).setData(isochrones ?? EMPTY);
  (m.getSource("origin") as GeoJSONSource).setData(originGeoJSON(isochrones ? origin : null));
  const f = ["==", ["get", "min"], reach ?? -1] as maplibregl.ExpressionSpecification;
  m.setFilter("iso-fill", f);
  m.setFilter("iso-line", f);
  const ring = isochrones?.features.find((x) => x.properties.min === reach);
  if (ring) {
    const b = new maplibregl.LngLatBounds();
    const polys = ring.geometry.type === "Polygon" ? [ring.geometry.coordinates] : ring.geometry.coordinates;
    polys.forEach((poly) => poly[0].forEach((c) => b.extend(c as [number, number])));
    m.fitBounds(b, { padding: 32, maxZoom: 16, duration: 600 });
  }
}

export default function MapView({ pins, selected, onSelect, focus, className, isochrones, reach, origin }: Props) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MLMap | null>(null);
  const legend = useRef<LegendControl | null>(null);
  const onSelectRef = useRef(onSelect);
  useEffect(() => {
    onSelectRef.current = onSelect;
  }, [onSelect]);
  // latest reach overlay, read by the load handler when props arrive before the style
  const overlay = useRef({ isochrones, reach, origin });
  const pinsRef = useRef(pins);
  useEffect(() => {
    overlay.current = { isochrones, reach, origin };
    pinsRef.current = pins;
  }, [isochrones, reach, origin, pins]);

  useEffect(() => {
    if (!box.current) return;
    const m = new maplibregl.Map({
      container: box.current,
      style: STYLE,
      center: focus ? [focus.lon, focus.lat] : OLOMOUC_CENTER,
      zoom: focus ? 16 : 13.3,
      attributionControl: { compact: true },
      cooperativeGestures: Boolean(focus),
    });
    map.current = m;
    m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "top-right");
    if (!focus) {
      legend.current = new LegendControl();
      m.addControl(legend.current, "top-left");
    }
    m.addControl(new maplibregl.ScaleControl({ maxWidth: 100, unit: "metric" }), focus ? "bottom-left" : "top-left");
    if (!focus) {
      m.addControl(
        new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true }, trackUserLocation: false }),
        "top-right",
      );
    }

    m.on("load", () => {
      // walking reach under the stops: amber like the board, dashed edge like a fare zone
      const o = overlay.current;
      m.addSource("iso", { type: "geojson", data: o.isochrones ?? EMPTY });
      m.addSource("origin", { type: "geojson", data: originGeoJSON(o.isochrones ? o.origin : null) });
      const reachFilter = ["==", ["get", "min"], o.reach ?? -1] as maplibregl.ExpressionSpecification;
      m.addLayer({ id: "iso-fill", type: "fill", source: "iso", filter: reachFilter, paint: { "fill-color": "#ffb21a", "fill-opacity": 0.16 } });
      m.addLayer({
        id: "iso-line",
        type: "line",
        source: "iso",
        filter: reachFilter,
        paint: { "line-color": "#141518", "line-width": 1.5, "line-dasharray": [3, 2] },
      });
      m.addLayer({
        id: "origin",
        type: "circle",
        source: "origin",
        paint: { "circle-radius": 6, "circle-color": "#ffb21a", "circle-stroke-color": "#141518", "circle-stroke-width": 2.5 },
      });
      applyOverlay(m, overlay.current);
      m.addSource("pins", { type: "geojson", data: toGeoJSON(pinsRef.current) });
      // generalisation: places with a menu merge only where their stops would overlap,
      // places without a menu merge into larger clusters; both split up at street level
      m.addSource("menu", {
        type: "geojson",
        data: toGeoJSON(withMenu(pinsRef.current)),
        cluster: true,
        clusterMaxZoom: 14,
        clusterRadius: 20,
      });
      m.addSource("others", {
        type: "geojson",
        data: toGeoJSON(withoutMenu(pinsRef.current)),
        cluster: true,
        clusterMaxZoom: 15,
        clusterRadius: 40,
      });
      m.addImage("stop-menu", stopSquare(STOP_MENU), { pixelRatio: 2 });
      m.addImage("stop-other", stopSquare(STOP_OTHER), { pixelRatio: 2 });
      m.addImage("stop-selected", stopSquare(STOP_SELECTED), { pixelRatio: 2 });
      const size = (lo: number, hi: number) =>
        ["interpolate", ["linear"], ["zoom"], 12, lo, 16, hi] as maplibregl.ExpressionSpecification;
      m.addLayer({
        id: "pins-other",
        type: "symbol",
        source: "others",
        filter: ["!", ["has", "point_count"]],
        layout: { "icon-image": "stop-other", "icon-size": size(0.5, 1), "icon-allow-overlap": true },
      });
      m.addLayer({
        id: "others-cluster",
        type: "circle",
        source: "others",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#ffffff",
          "circle-stroke-color": "#7b818a",
          "circle-stroke-width": 1.5,
          "circle-opacity": 0.9,
          "circle-radius": ["step", ["get", "point_count"], 10, 10, 13, 30, 16, 80, 20],
        },
      });
      m.addLayer({
        id: "others-cluster-count",
        type: "symbol",
        source: "others",
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-size": 11,
          "text-font": ["Noto Sans Bold"],
          "text-allow-overlap": true,
        },
        paint: { "text-color": "#4a4f57" },
      });
      m.addLayer({
        id: "pins-selected",
        type: "symbol",
        source: "pins",
        filter: ["==", ["get", "slug"], ""],
        layout: { "icon-image": "stop-selected", "icon-allow-overlap": true, "icon-ignore-placement": true },
      });
      m.addLayer({
        id: "pins-menu",
        type: "symbol",
        source: "menu",
        filter: ["!", ["has", "point_count"]],
        layout: {
          "icon-image": "stop-menu",
          "icon-size": size(0.55, 1),
          "icon-allow-overlap": true,
        },
      });
      m.addLayer({
        id: "menu-cluster",
        type: "circle",
        source: "menu",
        filter: ["has", "point_count"],
        paint: {
          "circle-color": "#141518",
          "circle-stroke-color": "#d42a1f",
          "circle-stroke-width": 3,
          "circle-radius": ["step", ["get", "point_count"], 11, 5, 14, 10, 17],
        },
      });
      m.addLayer({
        id: "menu-cluster-count",
        type: "symbol",
        source: "menu",
        filter: ["has", "point_count"],
        layout: {
          "text-field": ["get", "point_count_abbreviated"],
          "text-size": 12,
          "text-font": ["Noto Sans Bold"],
          "text-allow-overlap": true,
        },
        paint: { "text-color": "#ffffff" },
      });
      m.addLayer({
        id: "pins-label",
        type: "symbol",
        source: "pins",
        filter: ["==", ["get", "menu"], 1],
        minzoom: 14.5,
        layout: {
          "text-field": ["get", "name"],
          "text-size": 13,
          "text-offset": [0, 1.2],
          "text-anchor": "top",
          "text-font": ["Noto Sans Bold"],
          "text-optional": true,
        },
        paint: { "text-color": "#141518", "text-halo-color": "#ffffff", "text-halo-width": 2 },
      });

      for (const [layer, source] of [["others-cluster", "others"], ["menu-cluster", "menu"]]) {
        m.on("click", layer, async (e: MapLayerMouseEvent) => {
          const f = e.features?.[0];
          if (!f || f.geometry.type !== "Point") return;
          const zoom = await (m.getSource(source) as GeoJSONSource).getClusterExpansionZoom(f.properties.cluster_id as number);
          m.easeTo({ center: f.geometry.coordinates as [number, number], zoom, duration: 500 });
        });
      }
      for (const layer of ["pins-menu", "pins-other", "others-cluster", "menu-cluster"]) {
        m.on("mouseenter", layer, () => (m.getCanvas().style.cursor = "pointer"));
        m.on("mouseleave", layer, () => (m.getCanvas().style.cursor = ""));
        m.on("click", layer, (e: MapLayerMouseEvent) => {
          const f = e.features?.[0];
          if (f?.properties.slug) onSelectRef.current?.(f.properties.slug as string);
        });
      }
    });
    return () => m.remove();
    // map is created once; pins updates are handled below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const src = map.current?.getSource("pins") as GeoJSONSource | undefined;
    src?.setData(toGeoJSON(pins));
    (map.current?.getSource("others") as GeoJSONSource | undefined)?.setData(toGeoJSON(withoutMenu(pins)));
    (map.current?.getSource("menu") as GeoJSONSource | undefined)?.setData(toGeoJSON(withMenu(pins)));
  }, [pins]);

  useEffect(() => {
    const m = map.current;
    if (m?.getSource("iso")) applyOverlay(m, { isochrones, reach, origin }); // else the load handler does it
  }, [isochrones, reach, origin]);

  useEffect(() => {
    legend.current?.update({
      menu: pins.some((p) => p.has_menu_today),
      others: pins.some((p) => !p.has_menu_today),
      selected: Boolean(selected && pins.some((p) => p.slug === selected)),
      reach: isochrones?.features.some((f) => f.properties.min === reach) ? (reach ?? null) : null,
    });
  }, [pins, selected, isochrones, reach]);

  useEffect(() => {
    const m = map.current;
    if (!m || !selected) return;
    const apply = () => {
      if (m.getLayer("pins-selected")) m.setFilter("pins-selected", ["==", ["get", "slug"], selected]);
      const p = pins.find((x) => x.slug === selected);
      if (p) m.easeTo({ center: [p.lon, p.lat], zoom: Math.max(m.getZoom(), 15), duration: 600 });
    };
    if (m.isStyleLoaded()) apply();
    else m.once("idle", apply);
  }, [selected, pins]);

  return <div ref={box} className={className ?? "h-full w-full"} />;
}
