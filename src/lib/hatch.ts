// Hatched material for countries with no data, so "no data" can never be
// mistaken for a low value. Polygon cap UVs are normalised to each country's
// bounding box, so the texture repeat is scaled per country to keep the stripe
// spacing roughly constant on the globe.

import { CanvasTexture, DoubleSide, MeshBasicMaterial, RepeatWrapping, SRGBColorSpace } from 'three';
import type { CountryFeature } from './countries';
import { NO_DATA } from './scale';

const DEG_PER_TILE = 3;

let canvas: HTMLCanvasElement | undefined;
function stripeCanvas(): HTMLCanvasElement {
  if (canvas) return canvas;
  canvas = document.createElement('canvas');
  canvas.width = canvas.height = 64;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = NO_DATA.base;
  ctx.fillRect(0, 0, 64, 64);
  ctx.strokeStyle = NO_DATA.stripe;
  ctx.lineWidth = 10;
  // Diagonal stripes that tile seamlessly.
  for (let o = -64; o <= 128; o += 32) {
    ctx.beginPath();
    ctx.moveTo(o, 64);
    ctx.lineTo(o + 64, 0);
    ctx.stroke();
  }
  return canvas;
}

function bbox(f: CountryFeature): [number, number] {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  for (const poly of polys) for (const [x, y] of poly[0]) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return [maxX - minX, maxY - minY];
}

const cache = new Map<string, MeshBasicMaterial>();

export function hatchMaterial(f: CountryFeature): MeshBasicMaterial {
  const key = f.properties.iso3;
  let m = cache.get(key);
  if (!m) {
    const tex = new CanvasTexture(stripeCanvas());
    tex.colorSpace = SRGBColorSpace;
    tex.wrapS = tex.wrapT = RepeatWrapping;
    const [w, h] = bbox(f);
    tex.repeat.set(Math.max(1, w / DEG_PER_TILE), Math.max(1, h / DEG_PER_TILE));
    m = new MeshBasicMaterial({ map: tex, side: DoubleSide }); // unlit, like three-globe's default caps
    cache.set(key, m);
  }
  return m;
}
