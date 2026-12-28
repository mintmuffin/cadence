/**
 * Material 3 Expressive organic shape library (normalized to 0..100 viewBox).
 */

function scallopPath(lobes: number, outerR: number, innerR: number, smooth = 0.42): string {
  const cx = 50;
  const cy = 50;
  const total = lobes * 2;
  const pts: [number, number][] = [];
  for (let i = 0; i < total; i++) {
    const angle = (i * Math.PI * 2) / total - Math.PI / 2;
    const r = i % 2 === 0 ? outerR : innerR;
    pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
  }
  let d = '';
  for (let i = 0; i < total; i++) {
    const p0 = pts[(i - 1 + total) % total];
    const p1 = pts[i];
    const p2 = pts[(i + 1) % total];
    const p3 = pts[(i + 2) % total];
    if (i === 0) d += `M ${p1[0].toFixed(2)} ${p1[1].toFixed(2)} `;
    const c1x = p1[0] + (p2[0] - p0[0]) * (smooth / 2);
    const c1y = p1[1] + (p2[1] - p0[1]) * (smooth / 2);
    const c2x = p2[0] - (p3[0] - p1[0]) * (smooth / 2);
    const c2y = p2[1] - (p3[1] - p1[1]) * (smooth / 2);
    d += `C ${c1x.toFixed(2)} ${c1y.toFixed(2)}, ${c2x.toFixed(2)} ${c2y.toFixed(2)}, ${p2[0].toFixed(2)} ${p2[1].toFixed(2)} `;
  }
  return d + 'Z';
}

export const M3E_SHAPES = {
  circle: 'M 50 4 A 46 46 0 1 0 50 96 A 46 46 0 1 0 50 4 Z',
  softSquare:
    'M 50 5 C 78 5 95 16 95 50 C 95 84 78 95 50 95 C 22 95 5 84 5 50 C 5 16 22 5 50 5 Z',
  clover4: scallopPath(4, 48, 30, 0.56),
  cookie6: scallopPath(6, 47, 36, 0.52),
  cookie7: scallopPath(7, 47, 37, 0.52),
  cookie9: scallopPath(9, 47, 39, 0.50),
  cookie12: scallopPath(12, 47, 41, 0.46),
  sunnyBurst: scallopPath(8, 49, 34, 0.35),
  pill: 'M 26 16 L 74 16 A 34 34 0 0 1 74 84 L 26 84 A 34 34 0 0 1 26 16 Z',
  gem: 'M 50 4 L 88 26 L 94 58 L 50 96 L 6 58 L 12 26 Z',
} as const;

export type M3EShapeKey = keyof typeof M3E_SHAPES;
