import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Globe, { type GlobeMethods } from 'react-globe.gl';
import { MeshPhongMaterial, Color } from 'three';
import type { CountryFeature } from '../lib/countries';
import { usePrefersReducedMotion } from '../hooks/usePrefersReducedMotion';

const IDLE_RESUME_MS = 10_000;
const ROTATE_SPEED = 0.35; // OrbitControls units; ~170s per revolution at 60fps

// Colours are placeholders until the choropleth arrives in milestone 3.
const COLOURS = {
  ocean: '#0f2a44',
  land: '#c9d3dd',
  landHover: '#f2c14e',
  landSelected: '#e8833a',
  side: 'rgba(20, 30, 45, 0.35)',
  stroke: '#3b4a5c',
};

interface Props {
  countries: CountryFeature[];
  selectedIso3: string | null;
  onSelect: (country: CountryFeature) => void;
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

export default function GlobeView({ countries, selectedIso3, onSelect }: Props) {
  const globeRef = useRef<GlobeMethods | undefined>(undefined);
  const containerRef = useRef<HTMLDivElement>(null);
  const idleTimer = useRef<number | undefined>(undefined);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const [hovered, setHovered] = useState<CountryFeature | null>(null);
  const [ready, setReady] = useState(false);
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

  // Start rotation once the globe is ready, and re-apply when reduced-motion changes.
  useEffect(() => {
    if (!ready) return;
    setAutoRotate(!paused.current);
  }, [ready, setAutoRotate]);

  // Orbit drags/zooms count as interaction.
  useEffect(() => {
    if (!ready) return;
    const controls = globeRef.current?.controls();
    if (!controls) return;
    controls.addEventListener('start', noteInteraction);
    return () => controls.removeEventListener('start', noteInteraction);
  }, [ready, noteInteraction]);

  useEffect(() => () => window.clearTimeout(idleTimer.current), []);

  const handleReady = useCallback(() => {
    globeRef.current?.pointOfView({ lat: 20, lng: 10, altitude: 2.4 }, 0);
    if (import.meta.env.DEV) (window as unknown as { __globe?: GlobeMethods }).__globe = globeRef.current;
    setReady(true);
  }, []);

  const handleHover = useCallback(
    (obj: object | null) => {
      const country = obj as CountryFeature | null;
      // Not counted as interaction: hover also changes when the globe rotates
      // under a still cursor. Real pointer movement is caught by onPointerMove.
      setHovered(country);
      if (containerRef.current) containerRef.current.style.cursor = country ? 'pointer' : 'grab';
    },
    [],
  );

  const handleClick = useCallback(
    (obj: object) => {
      const country = obj as CountryFeature;
      noteInteraction();
      onSelect(country);
      globeRef.current?.pointOfView(
        { lat: country.properties.labelLat, lng: country.properties.labelLng, altitude: 1.8 },
        reducedMotion ? 0 : 900,
      );
    },
    [noteInteraction, onSelect, reducedMotion],
  );

  const capColor = useCallback(
    (obj: object) => {
      const f = obj as CountryFeature;
      if (f.properties.iso3 === selectedIso3) return COLOURS.landSelected;
      if (hovered && f.properties.iso3 === hovered.properties.iso3) return COLOURS.landHover;
      return COLOURS.land;
    },
    [hovered, selectedIso3],
  );

  const altitude = useCallback(
    (obj: object) => {
      const f = obj as CountryFeature;
      if (f.properties.iso3 === selectedIso3) return 0.02;
      return hovered && f.properties.iso3 === hovered.properties.iso3 ? 0.015 : 0.006;
    },
    [hovered, selectedIso3],
  );

  return (
    <div
      ref={containerRef}
      className="globe-container"
      onPointerDown={noteInteraction}
      onPointerMove={noteInteraction}
      onWheel={noteInteraction}
      // The canvas itself is not a useful a11y target; the country search and
      // list view (later milestones) provide the keyboard/non-WebGL path.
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
          polygonSideColor={() => COLOURS.side}
          polygonStrokeColor={() => COLOURS.stroke}
          polygonAltitude={altitude}
          polygonsTransitionDuration={reducedMotion ? 0 : 200}
          polygonLabel={(obj: object) => {
            const p = (obj as CountryFeature).properties;
            return `<div class="globe-tooltip">${escapeHtml(p.name)}</div>`;
          }}
          onPolygonHover={handleHover}
          onPolygonClick={handleClick}
          onGlobeReady={handleReady}
        />
      )}
    </div>
  );
}
