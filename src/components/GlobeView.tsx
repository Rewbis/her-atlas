import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Globe, { type GlobeMethods } from 'react-globe.gl';
import { CanvasTexture, Color, MeshPhongMaterial, SRGBColorSpace, type Material } from 'three';
import type { CountryFeature } from '../lib/countries';
import type { NotableWoman } from '../lib/data';
import { formatLifespan } from '../lib/data';
import { hatchMaterial } from '../lib/hatch';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

const IDLE_RESUME_MS = 10_000;
const ROTATE_SPEED = 0.35; // OrbitControls units; ~170s per revolution at 60fps

const COLOURS = {
  ocean: '#0f2a44',
  side: 'rgba(20, 30, 45, 0.35)',
  stroke: 'rgba(15, 25, 40, 0.55)',
  strokeSelected: '#ffffff',
  woman: '#f5f5ff',
  womanHighlight: '#ff5fd2',
};

const ALT = { base: 0.006, hover: 0.014, selected: 0.02, points: 0.024 };
const DOT_PX = 6;
const DOT_HIT_PX = 7; // hit radius in screen pixels (bigger than the dot, so it's clickable)
const GLOBE_RADIUS = 100; // three-globe world units
const CAMERA_FOV_DEG = 50; // three-render-objects default

/** Fill for a country: a colour string, or null for "no data" (drawn hatched). */
export type FillFn = (iso3: string) => string | null;

interface Props {
  countries: CountryFeature[];
  fill: FillFn;
  /** Extra tooltip line for a country, e.g. "26% (2023)". Plain text. */
  describe: (iso3: string) => string;
  selectedIso3: string | null;
  onSelectCountry: (iso3: string) => void;
  /** Where to fly to. A new object (even with the same coords) flies again. */
  focus: { lat: number; lng: number } | null;
  women: NotableWoman[];
  highlightedWomanId: string | null;
  onSelectWoman: (w: NotableWoman) => void;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

// three-globe ignores particlesColor when a texture is set, so the colour is
// baked into the texture: one per colour.
const dotTextures = new Map<string, CanvasTexture>();
function getDotTexture(fill: string) {
  const cached = dotTextures.get(fill);
  if (cached) return cached;
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const ctx = c.getContext('2d')!;
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.arc(32, 32, 26, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = '#1a1a2e'; // dark rim keeps dots visible over pale countries
  ctx.lineWidth = 8;
  ctx.stroke();
  const tex = new CanvasTexture(c);
  tex.colorSpace = SRGBColorSpace;
  dotTextures.set(fill, tex);
  return tex;
}

export default function GlobeView({
  countries, fill, describe, selectedIso3, onSelectCountry, focus, women, highlightedWomanId, onSelectWoman,
}: Props) {
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const containerRef = useRef<HTMLDivElement>(null);
  const idleTimer = useRef<number | undefined>(undefined);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const [altitude, setAltitude] = useState(2.4);
  const reducedMotion = usePrefersReducedMotion();

  const globeMaterial = useMemo(
    () => new MeshPhongMaterial({ color: new Color(COLOURS.ocean), shininess: 4 }),
    [],
  );

  // Track container size so the canvas fills its slot.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      setSize({ width: Math.round(width), height: Math.round(height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const setAutoRotate = useCallback(
    (on: boolean) => {
      const controls = globeRef.current?.controls();
      if (!controls) return;
      controls.autoRotate = on && !reducedMotion;
      controls.autoRotateSpeed = ROTATE_SPEED;
    },
    [reducedMotion],
  );

  // Any interaction stops rotation; it resumes after 10s with nothing happening.
  // `paused` survives interactions that happen before the globe is ready.
  const paused = useRef(false);
  const noteInteraction = useCallback(() => {
    paused.current = true;
    setAutoRotate(false);
    window.clearTimeout(idleTimer.current);
    idleTimer.current = window.setTimeout(() => {
      paused.current = false;
      setAutoRotate(true);
    }, IDLE_RESUME_MS);
  }, [setAutoRotate]);

  useEffect(() => {
    if (!ready) return;
    setAutoRotate(!paused.current);
  }, [ready, setAutoRotate]);

  useEffect(() => {
    if (!ready) return;
    const controls = globeRef.current?.controls();
    if (!controls) return;
    controls.addEventListener('start', noteInteraction);
    return () => controls.removeEventListener('start', noteInteraction);
  }, [ready, noteInteraction]);

  // Track zoom (rounded) so the points' hit radius can stay constant in pixels.
  useEffect(() => {
    if (!ready) return;
    const g = globeRef.current;
    const controls = g?.controls();
    if (!g || !controls) return;
    const onChange = () => {
      const a = Math.round(g.pointOfView().altitude * 20) / 20;
      setAltitude((prev) => (prev === a ? prev : a));
    };
    controls.addEventListener('change', onChange);
    return () => controls.removeEventListener('change', onChange);
  }, [ready]);

  // globe.gl's lineHoverPrecision also sets the Points raycast threshold, in
  // world units. Convert the wanted pixel radius at the globe's surface.
  const hoverPrecision = useMemo(() => {
    const h = size.height || 1;
    const dist = Math.max(altitude, 0.05) * GLOBE_RADIUS; // camera to surface
    const worldPerPx = (2 * Math.tan((CAMERA_FOV_DEG * Math.PI) / 360) * dist) / h;
    return DOT_HIT_PX * worldPerPx;
  }, [altitude, size.height]);

  useEffect(() => () => window.clearTimeout(idleTimer.current), []);

  // Fly to whatever the app focuses (a country's label point or a woman's birthplace).
  const flyTo = useCallback(
    (lat: number, lng: number) => {
      const ms = reducedMotion ? 0 : 900;
      globeRef.current?.pointOfView({ lat, lng, altitude: 1.8 }, ms);
      window.setTimeout(() => setAltitude(1.8), ms);
    },
    [reducedMotion],
  );

  useEffect(() => {
    if (!ready || !focus) return;
    noteInteraction();
    flyTo(focus.lat, focus.lng);
  }, [ready, focus, flyTo, noteInteraction]);

  const handleReady = useCallback(() => {
    globeRef.current?.pointOfView({ lat: 20, lng: 10, altitude: 2.4 }, 0);
    if (import.meta.env.DEV) (window as unknown as { __globe?: GlobeMethods }).__globe = globeRef.current;
    setReady(true);
  }, []);

  const setCursor = (pointer: boolean) => {
    if (containerRef.current) containerRef.current.style.cursor = pointer ? 'pointer' : 'grab';
  };

  const handlePolygonHover = useCallback((obj: object | null) => {
    // Not counted as interaction: hover also changes when the globe rotates
    // under a still cursor. Real pointer movement is caught by onPointerMove.
    const iso3 = (obj as CountryFeature | null)?.properties.iso3 ?? null;
    setHovered(iso3);
    setCursor(!!iso3);
  }, []);

  const handlePolygonClick = useCallback(
    (obj: object) => {
      noteInteraction();
      onSelectCountry((obj as CountryFeature).properties.iso3);
    },
    [noteInteraction, onSelectCountry],
  );

  const capColor = useCallback((obj: object) => fill((obj as CountryFeature).properties.iso3) ?? '#000', [fill]);

  const capMaterial = useCallback(
    (obj: object) => {
      const f = obj as CountryFeature;
      // Returning nothing falls back to polygonCapColor (three-globe checks truthiness).
      return (fill(f.properties.iso3) === null ? hatchMaterial(f) : undefined) as Material;
    },
    [fill],
  );

  const polygonAltitude = useCallback(
    (obj: object) => {
      const iso3 = (obj as CountryFeature).properties.iso3;
      if (iso3 === selectedIso3) return ALT.selected;
      return iso3 === hovered ? ALT.hover : ALT.base;
    },
    [hovered, selectedIso3],
  );

  const strokeColor = useCallback(
    (obj: object) => ((obj as CountryFeature).properties.iso3 === selectedIso3 ? COLOURS.strokeSelected : COLOURS.stroke),
    [selectedIso3],
  );

  const polygonLabel = useCallback(
    (obj: object) => {
      const p = (obj as CountryFeature).properties;
      return `<div class="globe-tooltip"><strong>${escapeHtml(p.name)}</strong><br>${escapeHtml(describe(p.iso3))}</div>`;
    },
    [describe],
  );

  // Women as one particle set (a single draw call), plus a highlighted one.
  const particleSets = useMemo(() => {
    const hi = highlightedWomanId ? women.filter((w) => w.id === highlightedWomanId) : [];
    return hi.length ? [women, hi] : [women];
  }, [women, highlightedWomanId]);

  const particleLabel = useCallback((obj: object) => {
    const w = obj as NotableWoman;
    const life = formatLifespan(w.born, w.died);
    const occ = w.occupations.slice(0, 2).join(', ');
    return `<div class="globe-tooltip"><strong>${escapeHtml(w.name)}</strong>${life ? ` (${escapeHtml(life)})` : ''}${occ ? `<br>${escapeHtml(occ)}` : ''}</div>`;
  }, []);

  const handleParticleClick = useCallback(
    (obj: object) => {
      noteInteraction();
      onSelectWoman(obj as NotableWoman);
    },
    [noteInteraction, onSelectWoman],
  );

  return (
    <div
      ref={containerRef}
      className="globe-container"
      onPointerDown={noteInteraction}
      onPointerMove={noteInteraction}
      onWheel={noteInteraction}
      // The canvas is not a useful a11y target; the panel, controls and (later)
      // the country search/list view provide the keyboard path.
      aria-hidden="true"
    >
      {size.width > 0 && (
        <Globe
          ref={globeRef}
          width={size.width}
          height={size.height}
          backgroundColor="rgba(0,0,0,0)"
          globeMaterial={globeMaterial}
          showAtmosphere
          atmosphereColor="#9fc6ff"
          atmosphereAltitude={0.15}
          polygonsData={countries}
          polygonCapColor={capColor}
          polygonCapMaterial={capMaterial}
          polygonSideColor={() => COLOURS.side}
          polygonStrokeColor={strokeColor}
          polygonAltitude={polygonAltitude}
          polygonsTransitionDuration={reducedMotion ? 0 : 200}
          polygonLabel={polygonLabel}
          onPolygonHover={handlePolygonHover}
          onPolygonClick={handlePolygonClick}
          particlesData={particleSets}
          particleLat="lat"
          particleLng="lng"
          particleAltitude={ALT.points}
          particlesSize={(set: object) => (set === women ? DOT_PX : 13)}
          particlesSizeAttenuation={false}
          particlesTexture={(set: object) => getDotTexture(set === women ? COLOURS.woman : COLOURS.womanHighlight)}
          particleLabel={particleLabel}
          onParticleHover={(p: object | null) => setCursor(!!p)}
          onParticleClick={handleParticleClick}
          lineHoverPrecision={hoverPrecision}
          onGlobeReady={handleReady}
        />
      )}
    </div>
  );
}
