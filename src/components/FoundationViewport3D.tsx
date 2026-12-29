import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import {
  AlertTriangle,
  Box,
  Compass,
  Grid,
  Layers,
  RotateCcw,
} from 'lucide-react';

export interface RaftColumn3D {
  id?: string;
  x_m: number;
  z_m: number;
  colB_mm: number;
  colH_mm: number;
}

export interface RaftPile3D {
  id?: string;
  x_m: number;
  z_m: number;
  diaMm: number;
  lengthM: number;
  ratio: number;
}

export interface RaftSceneData {
  type: 'raft';
  nodesX: number[];
  nodesZ: number[];
  /** SLS settlement grid [iz][ix] in mm (+ downward). */
  wGridMm: number[][];
  /** Soil contact pressure grid [iz][ix] in kPa (>= 0). */
  qGridKPa: number[][];
  /** Optional mask ([nz][nx] nodes or [nz-1][nx-1] cells) for openings or L-shape cutouts. */
  activeMask?: boolean[][];
  /** Optional raft slab thickness in mm (default 600). */
  thicknessMm?: number;
  /** Scalar field driving vertex heatmap colors (default 'pressure'). */
  colorBy?: 'pressure' | 'settlement';
  /** Optional column stubs extruded upward above the raft top face. */
  columns?: RaftColumn3D[];
  /** Optional pile shafts underneath for coupled piled-raft viewing. */
  piles?: RaftPile3D[];
}

export interface PadSceneData {
  type: 'pad';
  L_m: number;
  B_m: number;
  D_mm: number;
  /** Perimeter thickness in mm for sloped/tapered footings. */
  edgeDepth_mm?: number;
  /** Optional flat pedestal collar margin beyond column faces in mm (default 75). */
  pedestalMargin_mm?: number;
  colB_mm: number;
  colH_mm: number;
  colOffsetX_m?: number;
  colOffsetZ_m?: number;
  /** PCC blinding projection beyond footing edges in meters (default 0.15). */
  pccOffset_m?: number;
  /** PCC blinding thickness in mm (default 100). */
  pccThickness_mm?: number;
  /** Bottom reinforcement bar diameter in mm (default 16). */
  barDiaMm?: number;
  /** Bottom reinforcement spacing in mm (default 150). */
  barSpacingMm?: number;
  /** Bottom clear cover in mm (default 50). */
  coverMm?: number;
  /** Number of vertical starter dowel bars around column perimeter (default 8). */
  starterBars?: number;
}

export interface PileItem3D {
  id?: string;
  x_m: number;
  z_m: number;
  diaMm: number;
  lengthM: number;
  shape: 'Round' | 'Square';
  bulbDiaMm?: number;
  ratio: number;
}

export interface PileCap3D {
  id: string;
  x_m: number;
  z_m: number;
  L_m: number;
  B_m: number;
  D_mm: number;
  colB_mm?: number;
  colH_mm?: number;
  piles: PileItem3D[];
}

export interface BoreholeLayer3D {
  topDepthM: number;
  bottomDepthM: number;
  soilType: string;
}

export interface Borehole3D {
  id: string;
  x_m: number;
  z_m: number;
  gwtDepthM: number;
  layers: BoreholeLayer3D[];
}

export interface PilesSceneData {
  type: 'piles';
  caps: PileCap3D[];
  boreholes?: Borehole3D[];
}

export type FoundationScene3D = RaftSceneData | PadSceneData | PilesSceneData;

export interface FoundationViewport3DProps {
  scene: FoundationScene3D;
  className?: string;
  height?: number | string;
  defaultExaggeration?: number;
  defaultWireframe?: boolean;
  defaultShowRebar?: boolean;
  title?: string;
}

type ViewPreset = 'iso' | 'top' | 'reset';

const HEATMAP_STOPS = [
  new THREE.Color('#2563eb'), // Blue (low)
  new THREE.Color('#06b6d4'), // Cyan
  new THREE.Color('#22c55e'), // Green
  new THREE.Color('#eab308'), // Yellow
  new THREE.Color('#dc2626'), // Red (high)
];
const UPLIFT_COLOR = new THREE.Color('#7c3aed');

const HEATMAP_GRADIENT_CSS =
  'linear-gradient(90deg, #2563eb 0%, #06b6d4 25%, #22c55e 50%, #eab308 75%, #dc2626 100%)';

function safeNum(v: number | undefined, fallback = 0): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : fallback;
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, v));
}

function sampleHeatmapColor(t: number, out: THREE.Color): THREE.Color {
  const u = clamp(Number.isFinite(t) ? t : 0, 0, 1) * (HEATMAP_STOPS.length - 1);
  const idx = Math.min(HEATMAP_STOPS.length - 2, Math.floor(u));
  const frac = u - idx;
  return out.lerpColors(HEATMAP_STOPS[idx], HEATMAP_STOPS[idx + 1], frac);
}

function getUtilizationHex(ratio: number): string {
  const r = safeNum(ratio, 0);
  if (r > 1.0) return '#e11d48'; // Rose (> 1.0)
  if (r >= 0.75) return '#f59e0b'; // Amber (0.75–1.0)
  return '#10b981'; // Emerald (< 0.75)
}

function getSoilLayerHex(soilType: string): string {
  const s = (soilType || '').toLowerCase();
  if (s.includes('rock') || s.includes('granite') || s.includes('basalt') || s.includes('shale') || s.includes('limestone')) {
    return '#64748b';
  }
  if (s.includes('gravel') || s.includes('cobble') || s.includes('gw') || s.includes('gp') || s.includes('gm')) {
    return '#9ca3af';
  }
  if (s.includes('sand') || s.includes('sw') || s.includes('sp') || s.includes('sm')) {
    if (s.includes('dense') || s.includes('coarse')) return '#c29361';
    return '#d8b48a';
  }
  if (s.includes('silt') || s.includes('ml') || s.includes('mh')) {
    return '#a8a29e';
  }
  if (s.includes('clay') || s.includes('ch') || s.includes('cl')) {
    if (s.includes('stiff') || s.includes('hard')) return '#8d6e63';
    if (s.includes('soft') || s.includes('marine')) return '#a1887f';
    return '#b08968';
  }
  if (s.includes('fill') || s.includes('topsoil') || s.includes('organic') || s.includes('peat')) {
    return '#7f6d5d';
  }
  return '#b8a089';
}

function disposeObjectTree(root: THREE.Object3D): void {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();

  root.traverse((obj) => {
    const anyObj = obj as unknown as {
      geometry?: THREE.BufferGeometry;
      material?: THREE.Material | THREE.Material[];
    };
    if (anyObj.geometry && typeof anyObj.geometry.dispose === 'function') {
      geometries.add(anyObj.geometry);
    }
    if (anyObj.material) {
      if (Array.isArray(anyObj.material)) {
        anyObj.material.forEach((m) => {
          if (m && typeof m.dispose === 'function') materials.add(m);
        });
      } else if (typeof anyObj.material.dispose === 'function') {
        materials.add(anyObj.material);
      }
    }
  });

  geometries.forEach((g) => g.dispose());
  materials.forEach((m) => m.dispose());
  root.clear();
}

function createReferenceGrid(
  centerX: number,
  centerZ: number,
  spanX: number,
  spanZ: number,
  y: number,
  divisions?: number
): THREE.Group {
  const grp = new THREE.Group();
  const sX = Math.max(2, spanX);
  const sZ = Math.max(2, spanZ);
  const maxSpan = Math.max(sX, sZ);
  const step = divisions && divisions > 0
    ? maxSpan / divisions
    : maxSpan <= 6
      ? 0.5
      : maxSpan <= 16
        ? 1
        : maxSpan <= 40
          ? 2
          : 5;

  const halfX = Math.ceil((sX * 0.5) / step) * step;
  const halfZ = Math.ceil((sZ * 0.5) / step) * step;

  const planeGeo = new THREE.PlaneGeometry(halfX * 2, halfZ * 2);
  planeGeo.rotateX(-Math.PI / 2);
  const planeMat = new THREE.MeshBasicMaterial({
    color: '#94a3b8',
    transparent: true,
    opacity: 0.1,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const plane = new THREE.Mesh(planeGeo, planeMat);
  plane.position.set(centerX, y, centerZ);
  plane.renderOrder = 0;
  grp.add(plane);

  const verts: number[] = [];
  for (let x = -halfX; x <= halfX + 1e-6; x += step) {
    verts.push(centerX + x, y + 0.002, centerZ - halfZ, centerX + x, y + 0.002, centerZ + halfZ);
  }
  for (let z = -halfZ; z <= halfZ + 1e-6; z += step) {
    verts.push(centerX - halfX, y + 0.002, centerZ + z, centerX + halfX, y + 0.002, centerZ + z);
  }
  const gridGeo = new THREE.BufferGeometry();
  gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
  const gridMat = new THREE.LineBasicMaterial({
    color: '#94a3b8',
    transparent: true,
    opacity: 0.5,
  });
  grp.add(new THREE.LineSegments(gridGeo, gridMat));

  // Crisp perimeter border
  const borderPts = [
    new THREE.Vector3(centerX - halfX, y + 0.004, centerZ - halfZ),
    new THREE.Vector3(centerX + halfX, y + 0.004, centerZ - halfZ),
    new THREE.Vector3(centerX + halfX, y + 0.004, centerZ + halfZ),
    new THREE.Vector3(centerX - halfX, y + 0.004, centerZ + halfZ),
  ];
  const borderGeo = new THREE.BufferGeometry().setFromPoints(borderPts);
  const borderMat = new THREE.LineBasicMaterial({
    color: '#64748b',
    transparent: true,
    opacity: 0.6,
  });
  grp.add(new THREE.LineLoop(borderGeo, borderMat));

  return grp;
}

function getGridVal(grid: number[][] | undefined, iz: number, ix: number): number {
  const v = grid?.[iz]?.[ix];
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

function isRaftCellActive(
  activeMask: boolean[][] | undefined,
  iz: number,
  ix: number,
  nz: number,
  nx: number
): boolean {
  if (!activeMask || activeMask.length === 0) return true;
  if (activeMask.length === nz - 1 && (activeMask[0]?.length ?? 0) === nx - 1) {
    return activeMask[iz]?.[ix] !== false;
  }
  if (activeMask.length >= nz && (activeMask[0]?.length ?? 0) >= nx) {
    return (
      activeMask[iz]?.[ix] !== false &&
      activeMask[iz]?.[ix + 1] !== false &&
      activeMask[iz + 1]?.[ix] !== false &&
      activeMask[iz + 1]?.[ix + 1] !== false
    );
  }
  return activeMask[iz]?.[ix] !== false;
}

function sampleBilinear(
  nodesX: number[],
  nodesZ: number[],
  grid: number[][],
  x: number,
  z: number
): number {
  const nx = nodesX.length;
  const nz = nodesZ.length;
  if (nx === 0 || nz === 0) return 0;

  const findBracket = (arr: number[], val: number): [number, number, number] => {
    if (arr.length === 1) return [0, 0, 0];
    if (val <= arr[0]) return [0, 0, 0];
    if (val >= arr[arr.length - 1]) return [arr.length - 1, arr.length - 1, 0];
    for (let i = 0; i < arr.length - 1; i++) {
      const a = arr[i];
      const b = arr[i + 1];
      const lo = Math.min(a, b);
      const hi = Math.max(a, b);
      if (val >= lo && val <= hi) {
        const t = Math.abs(b - a) > 1e-9 ? (val - a) / (b - a) : 0;
        return [i, i + 1, clamp(t, 0, 1)];
      }
    }
    return [0, 0, 0];
  };

  const [ix0, ix1, tx] = findBracket(nodesX, x);
  const [iz0, iz1, tz] = findBracket(nodesZ, z);
  const v00 = getGridVal(grid, iz0, ix0);
  const v10 = getGridVal(grid, iz0, ix1);
  const v01 = getGridVal(grid, iz1, ix0);
  const v11 = getGridVal(grid, iz1, ix1);
  const top = v00 * (1 - tx) + v10 * tx;
  const bot = v01 * (1 - tx) + v11 * tx;
  return top * (1 - tz) + bot * tz;
}

function computeRaftStats(data: RaftSceneData) {
  const nx = data.nodesX.length;
  const nz = data.nodesZ.length;
  const colorBy = data.colorBy ?? 'pressure';
  const sourceGrid = colorBy === 'settlement' ? data.wGridMm : data.qGridKPa;

  let minScalar = Infinity;
  let maxScalar = -Infinity;
  let maxAbsW = 0;
  let upliftNodes = 0;
  let activeCells = 0;

  const activeNode = Array.from({ length: nz }, () => new Array<boolean>(nx).fill(false));
  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      if (isRaftCellActive(data.activeMask, iz, ix, nz, nx)) {
        activeCells++;
        activeNode[iz][ix] = true;
        activeNode[iz][ix + 1] = true;
        activeNode[iz + 1][ix] = true;
        activeNode[iz + 1][ix + 1] = true;
      }
    }
  }

  for (let iz = 0; iz < nz; iz++) {
    for (let ix = 0; ix < nx; ix++) {
      if (activeCells > 0 && !activeNode[iz][ix]) continue;
      const val = getGridVal(sourceGrid, iz, ix);
      const w = getGridVal(data.wGridMm, iz, ix);
      if (val < minScalar) minScalar = val;
      if (val > maxScalar) maxScalar = val;
      if (Math.abs(w) > maxAbsW) maxAbsW = Math.abs(w);
      if (w < -1e-4) upliftNodes++;
    }
  }

  if (!Number.isFinite(minScalar) || !Number.isFinite(maxScalar)) {
    minScalar = 0;
    maxScalar = 1;
  }

  const minX = nx > 0 ? Math.min(...data.nodesX) : -5;
  const maxX = nx > 0 ? Math.max(...data.nodesX) : 5;
  const minZ = nz > 0 ? Math.min(...data.nodesZ) : -5;
  const maxZ = nz > 0 ? Math.max(...data.nodesZ) : 5;

  return {
    colorBy,
    minScalar,
    maxScalar,
    maxAbsW,
    upliftNodes,
    activeCells,
    minX,
    maxX,
    minZ,
    maxZ,
    spanX: Math.max(1, maxX - minX),
    spanZ: Math.max(1, maxZ - minZ),
  };
}

function buildRaftGroup(
  data: RaftSceneData,
  exaggeration: number,
  wireframe: boolean
): THREE.Group {
  const group = new THREE.Group();
  const { nodesX, nodesZ, wGridMm, qGridKPa, activeMask } = data;
  const nx = nodesX.length;
  const nz = nodesZ.length;
  if (nx < 2 || nz < 2) {
    group.add(createReferenceGrid(0, 0, 10, 10, 0));
    return group;
  }

  const stats = computeRaftStats(data);
  const colorBy = stats.colorBy;
  const scalarGrid = colorBy === 'settlement' ? wGridMm : qGridKPa;
  const denom = Math.max(1e-6, stats.maxScalar - stats.minScalar);
  const thicknessM = clamp(safeNum(data.thicknessMm, 600) / 1000, 0.15, 3.0);
  const cx = 0.5 * (stats.minX + stats.maxX);
  const cz = 0.5 * (stats.minZ + stats.maxZ);
  const span = Math.max(stats.spanX, stats.spanZ);

  // Translucent ground reference plane & grid at y = 0
  group.add(createReferenceGrid(cx, cz, stats.spanX + 2.4, stats.spanZ + 2.4, 0));

  // Deformed top surface geometry (non-indexed triangles for crisp per-face shading & accurate uplift borders)
  const topPos: number[] = [];
  const topCol: number[] = [];
  const botPos: number[] = [];
  const botCol: number[] = [];
  const sidePos: number[] = [];
  const sideCol: number[] = [];
  const meshLinePos: number[] = [];
  const upliftLinePos: number[] = [];

  const yAt = (iz: number, ix: number) => -(getGridVal(wGridMm, iz, ix) / 1000) * exaggeration;
  const cTmp = new THREE.Color();
  const cAt = (iz: number, ix: number, out: THREE.Color): THREE.Color => {
    const val = getGridVal(scalarGrid, iz, ix);
    const t = stats.maxScalar - stats.minScalar < 1e-6 ? 0.5 : (val - stats.minScalar) / denom;
    sampleHeatmapColor(t, out);
    if (getGridVal(wGridMm, iz, ix) < -1e-4) {
      out.lerp(UPLIFT_COLOR, 0.45);
    }
    return out;
  };

  const pushTri = (
    posArr: number[],
    colArr: number[],
    iz0: number,
    ix0: number,
    iz1: number,
    ix1: number,
    iz2: number,
    ix2: number,
    yOffset: number,
    darken = 1.0
  ) => {
    const pts: Array<[number, number]> = [
      [iz0, ix0],
      [iz1, ix1],
      [iz2, ix2],
    ];
    for (const [iz, ix] of pts) {
      posArr.push(nodesX[ix], yAt(iz, ix) + yOffset, nodesZ[iz]);
      cAt(iz, ix, cTmp);
      colArr.push(cTmp.r * darken, cTmp.g * darken, cTmp.b * darken);
    }
  };

  const pushSideQuad = (
    izA: number,
    ixA: number,
    izB: number,
    ixB: number
  ) => {
    const xA = nodesX[ixA];
    const zA = nodesZ[izA];
    const yA = yAt(izA, ixA);
    const xB = nodesX[ixB];
    const zB = nodesZ[izB];
    const yB = yAt(izB, ixB);

    const cA = cAt(izA, ixA, new THREE.Color()).multiplyScalar(0.72);
    const cB = cAt(izB, ixB, new THREE.Color()).multiplyScalar(0.72);

    sidePos.push(
      xA, yA, zA,
      xB, yB, zB,
      xB, yB - thicknessM, zB,
      xA, yA, zA,
      xB, yB - thicknessM, zB,
      xA, yA - thicknessM, zA
    );
    sideCol.push(
      cA.r, cA.g, cA.b,
      cB.r, cB.g, cB.b,
      cB.r * 0.82, cB.g * 0.82, cB.b * 0.82,
      cA.r, cA.g, cA.b,
      cB.r * 0.82, cB.g * 0.82, cB.b * 0.82,
      cA.r * 0.82, cA.g * 0.82, cA.b * 0.82
    );
  };

  const activeGrid: boolean[][] = Array.from({ length: nz - 1 }, (_, iz) =>
    Array.from({ length: nx - 1 }, (_, ix) => isRaftCellActive(activeMask, iz, ix, nz, nx))
  );

  const lineLift = Math.max(0.008, span * 0.0012);

  for (let iz = 0; iz < nz - 1; iz++) {
    for (let ix = 0; ix < nx - 1; ix++) {
      if (!activeGrid[iz][ix]) continue;

      // Top face (CCW facing +Y in right-handed Three.js where +Z is down/front)
      pushTri(topPos, topCol, iz, ix, iz + 1, ix, iz + 1, ix + 1, 0, 1.0);
      pushTri(topPos, topCol, iz, ix, iz + 1, ix + 1, iz, ix + 1, 0, 1.0);

      // Bottom face (opposite winding facing -Y)
      pushTri(botPos, botCol, iz, ix, iz + 1, ix + 1, iz + 1, ix, -thicknessM, 0.72);
      pushTri(botPos, botCol, iz, ix, iz, ix + 1, iz + 1, ix + 1, -thicknessM, 0.72);

      // Exposed boundary skirts (supports outer edges and interior openings/cutouts)
      if (iz === 0 || !activeGrid[iz - 1][ix]) pushSideQuad(iz, ix + 1, iz, ix);
      if (iz === nz - 2 || !activeGrid[iz + 1][ix]) pushSideQuad(iz + 1, ix, iz + 1, ix + 1);
      if (ix === 0 || !activeGrid[iz][ix - 1]) pushSideQuad(iz, ix, iz + 1, ix);
      if (ix === nx - 2 || !activeGrid[iz][ix + 1]) pushSideQuad(iz + 1, ix + 1, iz, ix + 1);

      const x0 = nodesX[ix];
      const x1 = nodesX[ix + 1];
      const z0 = nodesZ[iz];
      const z1 = nodesZ[iz + 1];
      const y00 = yAt(iz, ix) + lineLift;
      const y10 = yAt(iz, ix + 1) + lineLift;
      const y01 = yAt(iz + 1, ix) + lineLift;
      const y11 = yAt(iz + 1, ix + 1) + lineLift;

      // Mesh line segments
      meshLinePos.push(
        x0, y00, z0, x1, y10, z0,
        x0, y01, z1, x1, y11, z1,
        x0, y00, z0, x0, y01, z1,
        x1, y10, z0, x1, y11, z1
      );

      // Uplift wireframe overlay (violet) for cells touching any uplift node
      const cellUplift =
        getGridVal(wGridMm, iz, ix) < -1e-4 ||
        getGridVal(wGridMm, iz, ix + 1) < -1e-4 ||
        getGridVal(wGridMm, iz + 1, ix) < -1e-4 ||
        getGridVal(wGridMm, iz + 1, ix + 1) < -1e-4;
      if (cellUplift) {
        const uLift = lineLift * 2.1;
        upliftLinePos.push(
          x0, y00 + uLift, z0, x1, y10 + uLift, z0,
          x1, y10 + uLift, z0, x1, y11 + uLift, z1,
          x1, y11 + uLift, z1, x0, y01 + uLift, z1,
          x0, y01 + uLift, z1, x0, y00 + uLift, z0,
          x0, y00 + uLift, z0, x1, y11 + uLift, z1
        );
      }
    }
  }

  const makeColoredMesh = (pos: number[], col: number[], opacity: number, isWire: boolean) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.62,
      metalness: 0.04,
      side: THREE.DoubleSide,
      transparent: opacity < 1,
      opacity,
      wireframe: isWire,
      polygonOffset: !isWire,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    return new THREE.Mesh(geo, mat);
  };

  if (topPos.length > 0) {
    const slabOpacity = wireframe ? 0.25 : data.piles && data.piles.length > 0 ? 0.86 : 0.96;
    const topMesh = makeColoredMesh(topPos, topCol, slabOpacity, wireframe);
    topMesh.renderOrder = 2;
    group.add(topMesh);

    const botMesh = makeColoredMesh(botPos, botCol, slabOpacity, wireframe);
    botMesh.renderOrder = 1;
    group.add(botMesh);

    if (sidePos.length > 0) {
      const sideMesh = makeColoredMesh(sidePos, sideCol, wireframe ? 0.2 : 0.94, wireframe);
      sideMesh.renderOrder = 1;
      group.add(sideMesh);
    }
  }

  if (meshLinePos.length > 0) {
    const gridGeo = new THREE.BufferGeometry();
    gridGeo.setAttribute('position', new THREE.Float32BufferAttribute(meshLinePos, 3));
    const gridMat = new THREE.LineBasicMaterial({
      color: wireframe ? '#0f172a' : '#1e293b',
      transparent: true,
      opacity: wireframe ? 0.65 : 0.22,
    });
    const gridLines = new THREE.LineSegments(gridGeo, gridMat);
    gridLines.renderOrder = 3;
    group.add(gridLines);
  }

  if (upliftLinePos.length > 0) {
    const uGeo = new THREE.BufferGeometry();
    uGeo.setAttribute('position', new THREE.Float32BufferAttribute(upliftLinePos, 3));
    const uMat = new THREE.LineBasicMaterial({
      color: '#7c3aed',
      transparent: true,
      opacity: 0.95,
    });
    const uLines = new THREE.LineSegments(uGeo, uMat);
    uLines.renderOrder = 4;
    group.add(uLines);
  }

  // Column stubs extruded upward above deformed top surface
  if (data.columns && data.columns.length > 0) {
    const stubH = clamp(span * 0.13, 0.9, 2.2);
    const colMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.72,
      metalness: 0.05,
      transparent: wireframe,
      opacity: wireframe ? 0.35 : 1,
    });
    const edgeMat = new THREE.LineBasicMaterial({ color: '#334155' });
    for (const col of data.columns) {
      const cb = Math.max(0.15, safeNum(col.colB_mm, 400) / 1000);
      const ch = Math.max(0.15, safeNum(col.colH_mm, 400) / 1000);
      const x = safeNum(col.x_m, 0);
      const z = safeNum(col.z_m, 0);
      const localW = sampleBilinear(nodesX, nodesZ, wGridMm, x, z);
      const topY = -(localW / 1000) * exaggeration;

      const geo = new THREE.BoxGeometry(cb, stubH, ch);
      const mesh = new THREE.Mesh(geo, colMat);
      mesh.position.set(x, topY + stubH * 0.5, z);
      mesh.renderOrder = 3;
      const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geo), edgeMat);
      mesh.add(edges);
      group.add(mesh);
    }
  }

  // Optional pile shafts underneath for coupled piled-raft viewing
  if (data.piles && data.piles.length > 0) {
    const ringMat = new THREE.LineBasicMaterial({ color: '#0f172a', transparent: true, opacity: 0.45 });
    for (const p of data.piles) {
      const dia = Math.max(0.2, safeNum(p.diaMm, 500) / 1000);
      const len = Math.max(1.0, safeNum(p.lengthM, 10));
      const x = safeNum(p.x_m, 0);
      const z = safeNum(p.z_m, 0);
      const localW = sampleBilinear(nodesX, nodesZ, wGridMm, x, z);
      const topY = -(localW / 1000) * exaggeration - thicknessM;
      const colorHex = getUtilizationHex(p.ratio);

      const geo = new THREE.CylinderGeometry(dia * 0.5, dia * 0.5, len, 16);
      const mat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.52,
        metalness: 0.08,
        transparent: wireframe,
        opacity: wireframe ? 0.45 : 0.92,
        wireframe,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(x, topY - len * 0.5, z);
      mesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 35), ringMat));
      group.add(mesh);
    }
  }

  return group;
}

function buildSlopedPadGeometry(
  L: number,
  B: number,
  D: number,
  edgeD: number,
  colB: number,
  colH: number,
  ox: number,
  oz: number,
  botY: number,
  pedestalMarginM = 0.075
): THREE.BufferGeometry {
  const halfL = L * 0.5;
  const halfB = B * 0.5;
  const shoulder = Math.max(0.025, pedestalMarginM);
  const sxMin = clamp(ox - (colB * 0.5 + shoulder), -halfL + 0.04, halfL - 0.08);
  const sxMax = clamp(ox + (colB * 0.5 + shoulder), sxMin + 0.04, halfL - 0.04);
  const szMin = clamp(oz - (colH * 0.5 + shoulder), -halfB + 0.04, halfB - 0.08);
  const szMax = clamp(oz + (colH * 0.5 + shoulder), szMin + 0.04, halfB - 0.04);

  const y0 = botY;
  const yE = botY + edgeD;
  const yT = botY + D;

  const b0 = [-halfL, y0, -halfB];
  const b1 = [halfL, y0, -halfB];
  const b2 = [halfL, y0, halfB];
  const b3 = [-halfL, y0, halfB];

  const e0 = [-halfL, yE, -halfB];
  const e1 = [halfL, yE, -halfB];
  const e2 = [halfL, yE, halfB];
  const e3 = [-halfL, yE, halfB];

  const t0 = [sxMin, yT, szMin];
  const t1 = [sxMax, yT, szMin];
  const t2 = [sxMax, yT, szMax];
  const t3 = [sxMin, yT, szMax];

  const pos: number[] = [];
  const quad = (a: number[], b: number[], c: number[], d: number[]) => {
    pos.push(...a, ...b, ...c, ...a, ...c, ...d);
  };

  // Bottom (-Y)
  quad(b0, b1, b2, b3);
  // Perimeter vertical faces
  quad(b0, e0, e1, b1); // -Z
  quad(b1, e1, e2, b2); // +X
  quad(b2, e2, e3, b3); // +Z
  quad(b3, e3, e0, b0); // -X
  // Sloped top facets
  quad(e0, t0, t1, e1); // -Z
  quad(e1, t1, t2, e2); // +X
  quad(e2, t2, t3, e3); // +Z
  quad(e3, t3, t0, e0); // -X
  // Flat top pedestal shoulder (+Y)
  quad(t0, t3, t2, t1);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}

function createBentRebarCurve(
  pStart: THREE.Vector3,
  pEnd: THREE.Vector3,
  hookHeight: number,
  bendRadius: number
): THREE.CurvePath<THREE.Vector3> {
  const dir = pEnd.clone().sub(pStart);
  const len = dir.length();
  dir.normalize();
  const r = Math.min(bendRadius, Math.max(0.01, len * 0.12), Math.max(0.01, hookHeight * 0.45));
  const up = new THREE.Vector3(0, 1, 0);

  const a = pStart.clone().addScaledVector(up, hookHeight);
  const b = pStart.clone().addScaledVector(up, r);
  const c = pStart.clone().addScaledVector(dir, r);
  const d = pEnd.clone().addScaledVector(dir, -r);
  const e = pEnd.clone().addScaledVector(up, r);
  const f = pEnd.clone().addScaledVector(up, hookHeight);

  const path = new THREE.CurvePath<THREE.Vector3>();
  if (hookHeight > r + 0.005) path.add(new THREE.LineCurve3(a, b));
  path.add(new THREE.QuadraticBezierCurve3(b, pStart.clone(), c));
  path.add(new THREE.LineCurve3(c, d));
  path.add(new THREE.QuadraticBezierCurve3(d, pEnd.clone(), e));
  if (hookHeight > r + 0.005) path.add(new THREE.LineCurve3(e, f));
  return path;
}

function buildPadGroup(
  data: PadSceneData,
  wireframe: boolean,
  showRebar: boolean
): THREE.Group {
  const group = new THREE.Group();

  const L = Math.max(0.8, safeNum(data.L_m, 2.2));
  const B = Math.max(0.8, safeNum(data.B_m, 2.0));
  const D = clamp(safeNum(data.D_mm, 550) / 1000, 0.25, 2.5);
  const hasSlope =
    typeof data.edgeDepth_mm === 'number' &&
    Number.isFinite(data.edgeDepth_mm) &&
    data.edgeDepth_mm > 0 &&
    data.edgeDepth_mm / 1000 < D - 0.03;
  const edgeD = hasSlope ? clamp(data.edgeDepth_mm! / 1000, 0.15, D - 0.03) : D;

  const colB = clamp(safeNum(data.colB_mm, 400) / 1000, 0.15, L - 0.15);
  const colH = clamp(safeNum(data.colH_mm, 400) / 1000, 0.15, B - 0.15);
  const ox = clamp(safeNum(data.colOffsetX_m, 0), -(L - colB) * 0.45, (L - colB) * 0.45);
  const oz = clamp(safeNum(data.colOffsetZ_m, 0), -(B - colH) * 0.45, (B - colH) * 0.45);
  const pccOffset = clamp(safeNum(data.pccOffset_m, 0.15), 0.05, 0.5);
  const pccT = clamp(safeNum(data.pccThickness_mm, 100) / 1000, 0.05, 0.3);
  const cover = clamp(safeNum(data.coverMm, 50) / 1000, 0.03, 0.1);
  const barDia = clamp(safeNum(data.barDiaMm, 16) / 1000, 0.01, 0.036);
  const spacing = clamp(safeNum(data.barSpacingMm, 150) / 1000, 0.075, 0.35);

  // Finished Ground Level (GL) sits cleanly at y = 0 above footing embedment
  const glEmbed = Math.min(0.45, Math.max(0.25, D * 0.5));
  const topY = -glEmbed;
  const botY = topY - D;
  const stubH = Math.max(1.0, glEmbed + 0.78);

  // 100 mm M10 PCC blinding layer
  const pccGeo = new THREE.BoxGeometry(L + 2 * pccOffset, pccT, B + 2 * pccOffset);
  const pccMat = new THREE.MeshStandardMaterial({
    color: '#b4bcc5',
    roughness: 0.92,
    metalness: 0.0,
    transparent: wireframe,
    opacity: wireframe ? 0.45 : 0.95,
    wireframe,
  });
  const pccMesh = new THREE.Mesh(pccGeo, pccMat);
  pccMesh.position.set(0, botY - pccT * 0.5, 0);
  pccMesh.renderOrder = 0;
  pccMesh.add(
    new THREE.LineSegments(
      new THREE.EdgesGeometry(pccGeo),
      new THREE.LineBasicMaterial({ color: '#475569' })
    )
  );
  group.add(pccMesh);

  // Ground-level dashed frame at y = 0
  const frameL = L + 2 * pccOffset + 0.85;
  const frameB = B + 2 * pccOffset + 0.85;
  const glPlaneGeo = new THREE.PlaneGeometry(frameL, frameB);
  glPlaneGeo.rotateX(-Math.PI / 2);
  const glPlaneMat = new THREE.MeshBasicMaterial({
    color: '#64748b',
    transparent: true,
    opacity: 0.07,
    side: THREE.DoubleSide,
    depthWrite: false,
  });
  const glPlane = new THREE.Mesh(glPlaneGeo, glPlaneMat);
  glPlane.position.y = 0;
  glPlane.renderOrder = 0;
  group.add(glPlane);

  const dashedPts = [
    new THREE.Vector3(-frameL * 0.5, 0.002, -frameB * 0.5),
    new THREE.Vector3(frameL * 0.5, 0.002, -frameB * 0.5),
    new THREE.Vector3(frameL * 0.5, 0.002, frameB * 0.5),
    new THREE.Vector3(-frameL * 0.5, 0.002, frameB * 0.5),
    new THREE.Vector3(-frameL * 0.5, 0.002, -frameB * 0.5),
  ];
  const dashedGeo = new THREE.BufferGeometry().setFromPoints(dashedPts);
  const dashedMat = new THREE.LineDashedMaterial({
    color: '#0f766e',
    dashSize: 0.22,
    gapSize: 0.14,
  });
  const glLine = new THREE.Line(dashedGeo, dashedMat);
  glLine.computeLineDistances();
  glLine.renderOrder = 3;
  group.add(glLine);

  // Steel Rebar Cage + 90° upturned anchorage hooks + column starter dowels
  if (showRebar) {
    const rebarGroup = new THREE.Group();
    const xBarMat = new THREE.MeshStandardMaterial({ color: '#1d4ed8', metalness: 0.55, roughness: 0.35 });
    const zBarMat = new THREE.MeshStandardMaterial({ color: '#0f766e', metalness: 0.55, roughness: 0.35 });
    const starterMat = new THREE.MeshStandardMaterial({ color: '#b91c1c', metalness: 0.5, roughness: 0.35 });
    const tieMat = new THREE.LineBasicMaterial({ color: '#334155' });

    const rBar = Math.max(0.007, barDia * 0.52);
    const bendR = Math.max(0.024, barDia * 2.1);
    const maxEdgeHook = Math.max(0.04, edgeD - cover - rBar);
    const hookH = Math.min(maxEdgeHook, Math.max(0.05, 12 * barDia));
    const maxBars = 24;

    // X-direction bottom layer bars (running along X, spaced along Z)
    const spanZ = Math.max(0.1, B - 2 * cover);
    const nX = Math.min(maxBars, Math.max(2, Math.floor(spanZ / spacing) + 1));
    const yX = botY + cover + rBar;
    const xStart = -L * 0.5 + cover;
    const xEnd = L * 0.5 - cover;

    // Build one representative bent bar geometry and instance positions along Z
    const xCurve = createBentRebarCurve(
      new THREE.Vector3(xStart, yX, 0),
      new THREE.Vector3(xEnd, yX, 0),
      hookH,
      bendR
    );
    const xBarGeo = new THREE.TubeGeometry(xCurve, 28, rBar, 8, false);
    for (let i = 0; i < nX; i++) {
      const z = -B * 0.5 + cover + (spanZ * i) / (nX - 1);
      const mesh = new THREE.Mesh(xBarGeo, xBarMat);
      mesh.position.z = z;
      mesh.renderOrder = 1;
      rebarGroup.add(mesh);
    }

    // Z-direction bottom layer bars (stacked directly above X bars)
    const spanX = Math.max(0.1, L - 2 * cover);
    const nZ = Math.min(maxBars, Math.max(2, Math.floor(spanX / spacing) + 1));
    const yZ = yX + barDia * 1.15;
    const zStart = -B * 0.5 + cover;
    const zEnd = B * 0.5 - cover;

    const zCurve = createBentRebarCurve(
      new THREE.Vector3(0, yZ, zStart),
      new THREE.Vector3(0, yZ, zEnd),
      Math.max(0.04, hookH - barDia * 1.15),
      bendR
    );
    const zBarGeo = new THREE.TubeGeometry(zCurve, 28, rBar, 8, false);
    for (let i = 0; i < nZ; i++) {
      const x = -L * 0.5 + cover + (spanX * i) / (nZ - 1);
      const mesh = new THREE.Mesh(zBarGeo, zBarMat);
      mesh.position.x = x;
      mesh.renderOrder = 1;
      rebarGroup.add(mesh);
    }

    // Column starter dowel bars (vertical + outward 90° L-foot seated on bottom mesh)
    const colCover = 0.04;
    const dHalfX = Math.max(0.05, colB * 0.5 - colCover);
    const dHalfZ = Math.max(0.05, colH * 0.5 - colCover);
    const starterYBot = yZ + barDia * 0.9;
    const starterYTop = topY + stubH + 0.16;
    const starterDia = Math.max(0.009, barDia * 0.62);
    const baseLeg = clamp(Math.min(0.28, L * 0.18, B * 0.18), 0.14, 0.32);

    const starterPositions: Array<[number, number, number, number]> = [
      [-dHalfX, -dHalfZ, -1, -1],
      [dHalfX, -dHalfZ, 1, -1],
      [dHalfX, dHalfZ, 1, 1],
      [-dHalfX, dHalfZ, -1, 1],
    ];
    const requestedStarters = clamp(Math.round(safeNum(data.starterBars, 8)), 4, 16);
    if (requestedStarters >= 8) {
      starterPositions.push(
        [0, -dHalfZ, 0, -1],
        [dHalfX, 0, 1, 0],
        [0, dHalfZ, 0, 1],
        [-dHalfX, 0, -1, 0]
      );
    }

    for (const [lx, lz, dirX, dirZ] of starterPositions) {
      const px = ox + lx;
      const pz = oz + lz;
      const outDir = new THREE.Vector3(dirX, 0, dirZ).normalize();
      const legEndX = clamp(px + outDir.x * baseLeg, -L * 0.5 + cover + 0.02, L * 0.5 - cover - 0.02);
      const legEndZ = clamp(pz + outDir.z * baseLeg, -B * 0.5 + cover + 0.02, B * 0.5 - cover - 0.02);

      const pTop = new THREE.Vector3(px, starterYTop, pz);
      const pBend = new THREE.Vector3(px, starterYBot + 0.04, pz);
      const pCorner = new THREE.Vector3(px, starterYBot, pz);
      const pHorizStart = new THREE.Vector3(
        px + (legEndX - px) * 0.18,
        starterYBot,
        pz + (legEndZ - pz) * 0.18
      );
      const pEnd = new THREE.Vector3(legEndX, starterYBot, legEndZ);

      const path = new THREE.CurvePath<THREE.Vector3>();
      path.add(new THREE.LineCurve3(pTop, pBend));
      path.add(new THREE.QuadraticBezierCurve3(pBend, pCorner, pHorizStart));
      path.add(new THREE.LineCurve3(pHorizStart, pEnd));
      const dowelGeo = new THREE.TubeGeometry(path, 20, starterDia, 8, false);
      const dowelMesh = new THREE.Mesh(dowelGeo, starterMat);
      dowelMesh.renderOrder = 1;
      rebarGroup.add(dowelMesh);
    }

    // Column lateral ties / stirrups
    const tieYLevels = [
      botY + D * 0.45,
      topY - 0.06,
      topY + 0.18,
      topY + 0.42,
      topY + 0.66,
      topY + Math.min(stubH - 0.08, 0.9),
    ];
    for (const ty of tieYLevels) {
      if (ty < starterYBot + 0.05 || ty > topY + stubH - 0.04) continue;
      const pts = [
        new THREE.Vector3(ox - dHalfX, ty, oz - dHalfZ),
        new THREE.Vector3(ox + dHalfX, ty, oz - dHalfZ),
        new THREE.Vector3(ox + dHalfX, ty, oz + dHalfZ),
        new THREE.Vector3(ox - dHalfX, ty, oz + dHalfZ),
      ];
      const tieGeo = new THREE.BufferGeometry().setFromPoints(pts);
      const tie = new THREE.LineLoop(tieGeo, tieMat);
      tie.renderOrder = 1;
      rebarGroup.add(tie);
    }

    group.add(rebarGroup);
  }

  // Translucent footing concrete volume
  const padGeo = hasSlope
    ? buildSlopedPadGeometry(L, B, D, edgeD, colB, colH, ox, oz, botY, safeNum(data.pedestalMargin_mm, 75) / 1000)
    : new THREE.BoxGeometry(L, D, B);
  const padMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.65,
    metalness: 0.04,
    transparent: true,
    opacity: wireframe ? 0.14 : showRebar ? 0.28 : 0.88,
    depthWrite: !showRebar && !wireframe,
    wireframe,
  });
  const padMesh = new THREE.Mesh(padGeo, padMat);
  if (!hasSlope) padMesh.position.set(0, botY + D * 0.5, 0);
  padMesh.renderOrder = 2;
  const padEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(padGeo, 15),
    new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.85 })
  );
  padEdges.renderOrder = 3;
  padMesh.add(padEdges);
  group.add(padMesh);

  // Translucent column stub rising through ground level
  const colGeo = new THREE.BoxGeometry(colB, stubH, colH);
  const colMat = new THREE.MeshStandardMaterial({
    color: '#cbd5e1',
    roughness: 0.68,
    metalness: 0.04,
    transparent: true,
    opacity: wireframe ? 0.16 : showRebar ? 0.34 : 0.9,
    depthWrite: !showRebar && !wireframe,
    wireframe,
  });
  const colMesh = new THREE.Mesh(colGeo, colMat);
  colMesh.position.set(ox, topY + stubH * 0.5, oz);
  colMesh.renderOrder = 2;
  const colEdges = new THREE.LineSegments(
    new THREE.EdgesGeometry(colGeo),
    new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.8 })
  );
  colEdges.renderOrder = 3;
  colMesh.add(colEdges);
  group.add(colMesh);

  return group;
}

function createUnderReamBulbGeometry(shaftRadius: number, bulbRadius: number): THREE.LatheGeometry {
  const halfH = Math.max(shaftRadius * 1.4, (bulbRadius - shaftRadius) * 1.15);
  const pts = [
    new THREE.Vector2(shaftRadius * 0.98, -halfH),
    new THREE.Vector2(bulbRadius, -halfH * 0.14),
    new THREE.Vector2(bulbRadius, halfH * 0.14),
    new THREE.Vector2(shaftRadius * 0.98, halfH),
  ];
  return new THREE.LatheGeometry(pts, 20);
}

function computePilesBounds(data: PilesSceneData) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = -2;
  const maxY = 1.6;
  let totalPiles = 0;
  let maxRatio = 0;
  const gwtVals: number[] = [];

  for (const cap of data.caps) {
    const cx = safeNum(cap.x_m, 0);
    const cz = safeNum(cap.z_m, 0);
    const L = Math.max(0.5, safeNum(cap.L_m, 2));
    const B = Math.max(0.5, safeNum(cap.B_m, 2));
    const D = Math.max(0.3, safeNum(cap.D_mm, 800) / 1000);
    minX = Math.min(minX, cx - L * 0.5);
    maxX = Math.max(maxX, cx + L * 0.5);
    minZ = Math.min(minZ, cz - B * 0.5);
    maxZ = Math.max(maxZ, cz + B * 0.5);
    minY = Math.min(minY, -D);

    for (const p of cap.piles) {
      totalPiles++;
      const px = safeNum(p.x_m, cx);
      const pz = safeNum(p.z_m, cz);
      const rad = Math.max(0.15, (safeNum(p.bulbDiaMm, p.diaMm) || 500) / 2000);
      const len = Math.max(1.0, safeNum(p.lengthM, 10));
      minX = Math.min(minX, px - rad);
      maxX = Math.max(maxX, px + rad);
      minZ = Math.min(minZ, pz - rad);
      maxZ = Math.max(maxZ, pz + rad);
      minY = Math.min(minY, -D - len);
      if (Number.isFinite(p.ratio) && p.ratio > maxRatio) maxRatio = p.ratio;
    }
  }

  if (data.boreholes) {
    for (const bh of data.boreholes) {
      const bx = safeNum(bh.x_m, 0);
      const bz = safeNum(bh.z_m, 0);
      minX = Math.min(minX, bx - 0.8);
      maxX = Math.max(maxX, bx + 0.8);
      minZ = Math.min(minZ, bz - 0.8);
      maxZ = Math.max(maxZ, bz + 0.8);
      if (Number.isFinite(bh.gwtDepthM) && bh.gwtDepthM >= 0) {
        gwtVals.push(bh.gwtDepthM);
      }
      for (const layer of bh.layers) {
        minY = Math.min(minY, -safeNum(layer.bottomDepthM, 0));
      }
    }
  }

  if (!Number.isFinite(minX)) {
    minX = -5;
    maxX = 5;
    minZ = -5;
    maxZ = 5;
  }

  const avgGwt = gwtVals.length > 0 ? gwtVals.reduce((a, b) => a + b, 0) / gwtVals.length : null;
  return {
    minX,
    maxX,
    minZ,
    maxZ,
    minY,
    maxY,
    spanX: Math.max(2, maxX - minX),
    spanZ: Math.max(2, maxZ - minZ),
    totalPiles,
    maxRatio,
    avgGwt,
  };
}

function buildPilesGroup(data: PilesSceneData, wireframe: boolean): THREE.Group {
  const group = new THREE.Group();
  const bounds = computePilesBounds(data);
  const cx = 0.5 * (bounds.minX + bounds.maxX);
  const cz = 0.5 * (bounds.minZ + bounds.maxZ);
  const maxSpan = Math.max(bounds.spanX, bounds.spanZ);

  // Ground reference plane & grid at y = 0
  group.add(createReferenceGrid(cx, cz, bounds.spanX + 3.0, bounds.spanZ + 3.0, 0));

  // Translucent blue GWT plane across site when boreholes are present
  if (bounds.avgGwt !== null) {
    const gwtW = bounds.spanX + 2.4;
    const gwtD = bounds.spanZ + 2.4;
    const gwtGeo = new THREE.PlaneGeometry(gwtW, gwtD);
    gwtGeo.rotateX(-Math.PI / 2);
    const gwtMat = new THREE.MeshStandardMaterial({
      color: '#0284c7',
      transparent: true,
      opacity: 0.2,
      roughness: 0.2,
      metalness: 0.1,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const gwtPlane = new THREE.Mesh(gwtGeo, gwtMat);
    gwtPlane.position.set(cx, -bounds.avgGwt, cz);
    gwtPlane.renderOrder = 2;
    group.add(gwtPlane);

    const gwtBorderPts = [
      new THREE.Vector3(cx - gwtW * 0.5, -bounds.avgGwt, cz - gwtD * 0.5),
      new THREE.Vector3(cx + gwtW * 0.5, -bounds.avgGwt, cz - gwtD * 0.5),
      new THREE.Vector3(cx + gwtW * 0.5, -bounds.avgGwt, cz + gwtD * 0.5),
      new THREE.Vector3(cx - gwtW * 0.5, -bounds.avgGwt, cz + gwtD * 0.5),
    ];
    const gwtBorderGeo = new THREE.BufferGeometry().setFromPoints(gwtBorderPts);
    const gwtBorder = new THREE.LineLoop(
      gwtBorderGeo,
      new THREE.LineBasicMaterial({ color: '#0369a1', transparent: true, opacity: 0.85 })
    );
    gwtBorder.renderOrder = 3;
    group.add(gwtBorder);
  }

  // Borehole soil strata cylinders
  if (data.boreholes && data.boreholes.length > 0) {
    const bhRad = clamp(maxSpan * 0.032, 0.35, 0.72);
    const ringMat = new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.55 });
    const collarMat = new THREE.MeshStandardMaterial({ color: '#0f172a', roughness: 0.5 });

    for (const bh of data.boreholes) {
      const bx = safeNum(bh.x_m, 0);
      const bz = safeNum(bh.z_m, 0);

      for (const layer of bh.layers) {
        const top = Math.max(0, safeNum(layer.topDepthM, 0));
        const bot = Math.max(top + 0.05, safeNum(layer.bottomDepthM, top + 1));
        const h = bot - top;
        const geo = new THREE.CylinderGeometry(bhRad, bhRad, h, 20, 1, false);
        const mat = new THREE.MeshStandardMaterial({
          color: getSoilLayerHex(layer.soilType),
          transparent: true,
          opacity: wireframe ? 0.16 : 0.34,
          roughness: 0.9,
          depthWrite: false,
          wireframe,
        });
        const cyl = new THREE.Mesh(geo, mat);
        cyl.position.set(bx, -(top + h * 0.5), bz);
        cyl.renderOrder = 1;
        cyl.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo, 30), ringMat));
        group.add(cyl);
      }

      // Ground-surface borehole marker collar + vertical flag pin
      const collarGeo = new THREE.CylinderGeometry(bhRad * 0.55, bhRad * 0.55, 0.14, 14);
      const collar = new THREE.Mesh(collarGeo, collarMat);
      collar.position.set(bx, 0.07, bz);
      group.add(collar);

      const pinGeo = new THREE.CylinderGeometry(0.035, 0.035, 0.85, 8);
      const pin = new THREE.Mesh(pinGeo, collarMat);
      pin.position.set(bx, 0.5, bz);
      group.add(pin);

      // Borehole-specific GWT ring marker
      if (Number.isFinite(bh.gwtDepthM) && bh.gwtDepthM >= 0) {
        const gwtRingGeo = new THREE.TorusGeometry(bhRad * 1.06, 0.03, 8, 24);
        gwtRingGeo.rotateX(Math.PI / 2);
        const gwtRing = new THREE.Mesh(
          gwtRingGeo,
          new THREE.MeshBasicMaterial({ color: '#0284c7' })
        );
        gwtRing.position.set(bx, -bh.gwtDepthM, bz);
        group.add(gwtRing);
      }
    }
  }

  // Pile caps, column stubs, and pile shafts
  const edgeDarkMat = new THREE.LineBasicMaterial({ color: '#1e293b', transparent: true, opacity: 0.65 });
  const capEdgeMat = new THREE.LineBasicMaterial({ color: '#334155', transparent: true, opacity: 0.88 });
  const stubH = clamp(maxSpan * 0.11, 1.0, 2.0);

  for (const cap of data.caps) {
    const capX = safeNum(cap.x_m, 0);
    const capZ = safeNum(cap.z_m, 0);
    const L = Math.max(0.6, safeNum(cap.L_m, 2.0));
    const B = Math.max(0.6, safeNum(cap.B_m, 2.0));
    const D = clamp(safeNum(cap.D_mm, 800) / 1000, 0.3, 3.0);

    // Translucent-ish concrete cap so pile head embedment reads cleanly
    const capGeo = new THREE.BoxGeometry(L, D, B);
    const capMat = new THREE.MeshStandardMaterial({
      color: '#cbd5e1',
      roughness: 0.68,
      metalness: 0.04,
      transparent: true,
      opacity: wireframe ? 0.18 : 0.72,
      depthWrite: !wireframe,
      wireframe,
    });
    const capMesh = new THREE.Mesh(capGeo, capMat);
    capMesh.position.set(capX, -D * 0.5, capZ);
    capMesh.renderOrder = 2;
    capMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(capGeo), capEdgeMat));
    group.add(capMesh);

    // Column stub rising above pile cap
    const colB = clamp(safeNum(cap.colB_mm, 0) > 0 ? cap.colB_mm! / 1000 : Math.min(0.55, L * 0.3), 0.25, L);
    const colH = clamp(safeNum(cap.colH_mm, 0) > 0 ? cap.colH_mm! / 1000 : Math.min(0.55, B * 0.3), 0.25, B);
    const colGeo = new THREE.BoxGeometry(colB, stubH, colH);
    const colMat = new THREE.MeshStandardMaterial({
      color: '#e2e8f0',
      roughness: 0.72,
      metalness: 0.04,
      transparent: wireframe,
      opacity: wireframe ? 0.35 : 0.96,
      wireframe,
    });
    const colMesh = new THREE.Mesh(colGeo, colMat);
    colMesh.position.set(capX, stubH * 0.5, capZ);
    colMesh.renderOrder = 3;
    colMesh.add(new THREE.LineSegments(new THREE.EdgesGeometry(colGeo), capEdgeMat));
    group.add(colMesh);

    // Pile shafts under cap (colored by utilization ratio)
    const embed = Math.min(0.08, D * 0.25);
    for (const p of cap.piles) {
      const px = safeNum(p.x_m, capX);
      const pz = safeNum(p.z_m, capZ);
      const dia = Math.max(0.2, safeNum(p.diaMm, 500) / 1000);
      const len = Math.max(1.0, safeNum(p.lengthM, 10));
      const shaftLen = len + embed;
      const colorHex = getUtilizationHex(p.ratio);

      const pileMat = new THREE.MeshStandardMaterial({
        color: colorHex,
        roughness: 0.48,
        metalness: 0.08,
        transparent: wireframe,
        opacity: wireframe ? 0.45 : 0.95,
        wireframe,
      });

      const shaftGeo =
        p.shape === 'Square'
          ? new THREE.BoxGeometry(dia, shaftLen, dia)
          : new THREE.CylinderGeometry(dia * 0.5, dia * 0.5, shaftLen, 20);
      const shaft = new THREE.Mesh(shaftGeo, pileMat);
      shaft.position.set(px, -D + embed - shaftLen * 0.5, pz);
      shaft.renderOrder = 1;
      shaft.add(new THREE.LineSegments(new THREE.EdgesGeometry(shaftGeo, 35), edgeDarkMat));
      group.add(shaft);

      // Under-reamed bulb geometry when bulbDiaMm > diaMm
      if (typeof p.bulbDiaMm === 'number' && Number.isFinite(p.bulbDiaMm) && p.bulbDiaMm > p.diaMm * 1.05) {
        const bulbRad = p.bulbDiaMm / 2000;
        const shaftRad = dia * 0.5;
        const bulbGeo = createUnderReamBulbGeometry(shaftRad, bulbRad);
        const bulb = new THREE.Mesh(bulbGeo, pileMat);
        const bulbOffsetFromBottom = Math.min(len * 0.4, Math.max(bulbRad * 1.4, dia * 1.8));
        bulb.position.set(px, -D - len + bulbOffsetFromBottom, pz);
        bulb.renderOrder = 1;
        bulb.add(new THREE.LineSegments(new THREE.EdgesGeometry(bulbGeo, 28), edgeDarkMat));
        group.add(bulb);
      }
    }
  }

  return group;
}

function getDefaultRaftExaggeration(data: RaftSceneData): number {
  const stats = computeRaftStats(data);
  if (stats.maxAbsW <= 0.05) return 50;
  const span = Math.max(stats.spanX, stats.spanZ);
  const ideal = Math.round(((span * 0.09) / (stats.maxAbsW / 1000)) / 5) * 5;
  return clamp(ideal, 5, 250);
}

export const FoundationViewport3D: React.FC<FoundationViewport3DProps> = ({
  scene: sceneData,
  className = '',
  height = 420,
  defaultExaggeration,
  defaultWireframe = false,
  defaultShowRebar = true,
  title,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<THREE.WebGLRenderer | null>(null);
  const threeSceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const contentGroupRef = useRef<THREE.Group | null>(null);
  const lastFitKeyRef = useRef<string>('');

  const [webglError, setWebglError] = useState<string | null>(null);
  const [wireframe, setWireframe] = useState<boolean>(defaultWireframe);
  const [showRebar, setShowRebar] = useState<boolean>(defaultShowRebar);
  const [exaggeration, setExaggeration] = useState<number>(() => {
    if (typeof defaultExaggeration === 'number' && Number.isFinite(defaultExaggeration)) {
      return clamp(defaultExaggeration, 1, 500);
    }
    return sceneData.type === 'raft' ? getDefaultRaftExaggeration(sceneData) : 50;
  });

  // Reset exaggeration sensibly when switching into a new raft dataset
  const sceneFootprintKey = useMemo(() => {
    if (sceneData.type === 'raft') {
      const s = computeRaftStats(sceneData);
      return `raft:${s.minX.toFixed(2)}:${s.maxX.toFixed(2)}:${s.minZ.toFixed(2)}:${s.maxZ.toFixed(2)}:${sceneData.piles?.length ?? 0}`;
    }
    if (sceneData.type === 'pad') {
      return `pad:${safeNum(sceneData.L_m).toFixed(2)}:${safeNum(sceneData.B_m).toFixed(2)}:${safeNum(sceneData.D_mm).toFixed(0)}`;
    }
    const b = computePilesBounds(sceneData);
    return `piles:${b.minX.toFixed(1)}:${b.maxX.toFixed(1)}:${b.minZ.toFixed(1)}:${b.maxZ.toFixed(1)}:${b.minY.toFixed(1)}:${sceneData.caps.length}`;
  }, [sceneData]);

  useEffect(() => {
    if (typeof defaultExaggeration === 'number' && Number.isFinite(defaultExaggeration)) {
      setExaggeration(clamp(defaultExaggeration, 1, 500));
    } else if (sceneData.type === 'raft') {
      setExaggeration(getDefaultRaftExaggeration(sceneData));
    } else {
      setExaggeration(50);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sceneFootprintKey, sceneData.type, defaultExaggeration]);

  const raftStats = useMemo(
    () => (sceneData.type === 'raft' ? computeRaftStats(sceneData) : null),
    [sceneData]
  );

  const pilesBounds = useMemo(
    () => (sceneData.type === 'piles' ? computePilesBounds(sceneData) : null),
    [sceneData]
  );

  const uniqueSoilLegend = useMemo(() => {
    if (sceneData.type !== 'piles' || !sceneData.boreholes) return [];
    const seen = new Map<string, string>();
    for (const bh of sceneData.boreholes) {
      for (const layer of bh.layers) {
        const key = (layer.soilType || 'Soil').trim();
        if (key && !seen.has(key)) seen.set(key, getSoilLayerHex(key));
        if (seen.size >= 4) break;
      }
      if (seen.size >= 4) break;
    }
    return Array.from(seen.entries());
  }, [sceneData]);

  const fitCamera = useCallback((preset: ViewPreset) => {
    const cam = cameraRef.current;
    const ctl = controlsRef.current;
    const grp = contentGroupRef.current;
    if (!cam || !ctl || !grp) return;

    const box = new THREE.Box3().setFromObject(grp);
    if (box.isEmpty()) {
      cam.position.set(8, 6, 8);
      ctl.target.set(0, 0, 0);
      ctl.update();
      return;
    }

    const center = new THREE.Vector3();
    const size = new THREE.Vector3();
    box.getCenter(center);
    box.getSize(size);
    const maxDim = Math.max(2.0, size.x, size.y, size.z);
    const fovRad = THREE.MathUtils.degToRad(cam.fov);
    const fitDist = Math.max(3.2, (maxDim / (2 * Math.tan(fovRad * 0.5))) * 1.42);

    const dir =
      preset === 'top'
        ? new THREE.Vector3(0, 1, 0.001).normalize()
        : new THREE.Vector3(0.95, 0.68, 1.05).normalize();

    cam.near = Math.max(0.05, fitDist * 0.005);
    cam.far = Math.max(250, fitDist * 18);
    cam.position.copy(center).addScaledVector(dir, fitDist);
    cam.updateProjectionMatrix();
    ctl.target.copy(center);
    ctl.update();
  }, []);

  // Initialize Three.js WebGL context once
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
    } catch (err) {
      setWebglError(err instanceof Error ? err.message : 'WebGL could not be initialized.');
      return;
    }

    const w = Math.max(120, container.clientWidth);
    const h = Math.max(120, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(w, h);
    renderer.setClearColor('#EEF2F6', 1);
    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const onContextLost = (e: Event) => {
      e.preventDefault();
      setWebglError('WebGL rendering context was lost. Please reload or reopen the 3D view.');
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    const threeScene = new THREE.Scene();
    threeScene.background = new THREE.Color('#EEF2F6');

    const hemiLight = new THREE.HemisphereLight('#ffffff', '#94a3b8', 1.05);
    threeScene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight('#ffffff', 0.92);
    keyLight.position.set(18, 28, 22);
    threeScene.add(keyLight);

    const fillLight = new THREE.DirectionalLight('#cbd5e1', 0.52);
    fillLight.position.set(-16, 12, -18);
    threeScene.add(fillLight);

    const camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 400);
    camera.position.set(10, 8, 10);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.maxPolarAngle = Math.PI * 0.98;
    controls.enablePan = true;
    controls.target.set(0, 0, 0);
    controls.update();

    const contentGroup = new THREE.Group();
    threeScene.add(contentGroup);

    rendererRef.current = renderer;
    threeSceneRef.current = threeScene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    contentGroupRef.current = contentGroup;

    const handleResize = () => {
      if (!container || !rendererRef.current || !cameraRef.current) return;
      const cw = Math.max(120, container.clientWidth);
      const ch = Math.max(120, container.clientHeight);
      rendererRef.current.setSize(cw, ch);
      cameraRef.current.aspect = cw / ch;
      cameraRef.current.updateProjectionMatrix();
    };

    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    ro?.observe(container);
    window.addEventListener('resize', handleResize);

    let rafId = 0;
    const animate = () => {
      rafId = requestAnimationFrame(animate);
      controls.update();
      renderer.render(threeScene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      disposeObjectTree(contentGroup);
      threeScene.clear();
      controls.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
      rendererRef.current = null;
      threeSceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      contentGroupRef.current = null;
    };
  }, []);

  // Rebuild geometry whenever scene data or visualization parameters change
  useEffect(() => {
    const contentGroup = contentGroupRef.current;
    if (!contentGroup || webglError) return;

    disposeObjectTree(contentGroup);

    let built: THREE.Group;
    if (sceneData.type === 'raft') {
      built = buildRaftGroup(sceneData, exaggeration, wireframe);
    } else if (sceneData.type === 'pad') {
      built = buildPadGroup(sceneData, wireframe, showRebar);
    } else {
      built = buildPilesGroup(sceneData, wireframe);
    }
    contentGroup.add(built);

    // Auto-fit camera only on initial load or structural footprint change
    if (lastFitKeyRef.current !== sceneFootprintKey) {
      lastFitKeyRef.current = sceneFootprintKey;
      fitCamera('iso');
    }
  }, [sceneData, exaggeration, wireframe, showRebar, sceneFootprintKey, fitCamera, webglError]);

  const modeLabel =
    sceneData.type === 'raft'
      ? 'RAFT / MAT 3D'
      : sceneData.type === 'pad'
        ? 'ISOLATED PAD 3D'
        : 'PILE GROUP 3D';

  const summaryBadge = useMemo(() => {
    if (sceneData.type === 'raft' && raftStats) {
      return `w_max ${raftStats.maxAbsW.toFixed(1)} mm · ${raftStats.activeCells} cells`;
    }
    if (sceneData.type === 'pad') {
      return `${safeNum(sceneData.L_m).toFixed(2)}×${safeNum(sceneData.B_m).toFixed(2)} m · D=${Math.round(safeNum(sceneData.D_mm))} mm`;
    }
    if (sceneData.type === 'piles' && pilesBounds) {
      return `${sceneData.caps.length} cap${sceneData.caps.length === 1 ? '' : 's'} · ${pilesBounds.totalPiles} piles · U.C.≤${pilesBounds.maxRatio.toFixed(2)}`;
    }
    return '';
  }, [sceneData, raftStats, pilesBounds]);

  const containerStyle: React.CSSProperties =
    typeof height === 'number' ? { height: `${height}px` } : { height };

  if (webglError) {
    return (
      <div
        style={containerStyle}
        className={`flex items-center justify-center rounded border border-[#D1D1D1] bg-[#EEF2F6] p-6 text-center ${className}`}
      >
        <div className="max-w-sm rounded border border-rose-200 bg-[#F8FAFC] p-4 shadow-xs space-y-1.5">
          <div className="flex items-center justify-center gap-1.5 text-xs font-bold text-rose-700">
            <AlertTriangle className="h-4 w-4" />
            <span>3D WebGL Viewport Unavailable</span>
          </div>
          <p className="text-[11px] text-slate-600">{webglError}</p>
          <p className="text-[10px] text-slate-500">
            2D engineering drawings, calculations, and tables remain available.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      style={containerStyle}
      className={`relative w-full overflow-hidden rounded border border-[#D1D1D1] bg-[#EEF2F6] select-none ${className}`}
    >
      <div ref={containerRef} className="h-full w-full" />

      {/* Top-Left Title & Engineering Readout Badge */}
      <div className="absolute top-2.5 left-2.5 flex flex-col gap-1.5 pointer-events-none">
        <div className="flex items-center gap-1.5 rounded border border-[#D1D1D1] bg-[#F8FAFC]/95 px-2 py-1 shadow-xs backdrop-blur-xs">
          <span className="rounded bg-[#004A99] px-1.5 py-0.5 font-mono text-[9px] font-bold tracking-wide text-white">
            {modeLabel}
          </span>
          {title && (
            <span className="text-[10px] font-bold text-slate-800">{title}</span>
          )}
          {summaryBadge && (
            <span className="border-l border-[#D1D1D1] pl-1.5 font-mono text-[9.5px] font-semibold text-slate-700">
              {summaryBadge}
            </span>
          )}
        </div>

        {/* Raft Deformation Exaggeration Slider */}
        {sceneData.type === 'raft' && (
          <div className="pointer-events-auto flex items-center gap-2 rounded border border-[#D1D1D1] bg-[#F8FAFC]/95 px-2 py-1 shadow-xs backdrop-blur-xs">
            <label
              htmlFor="fdn-3d-exagg"
              className="text-[9.5px] font-bold text-slate-600 whitespace-nowrap"
            >
              Z-Scale
            </label>
            <input
              id="fdn-3d-exagg"
              type="range"
              min={1}
              max={500}
              step={1}
              value={exaggeration}
              onChange={(e) => setExaggeration(Number(e.target.value))}
              className="h-1.5 w-24 cursor-pointer accent-[#004A99]"
            />
            <span className="w-10 text-right font-mono text-[9.5px] font-bold text-[#004A99]">
              {exaggeration}×
            </span>
          </div>
        )}
      </div>

      {/* Top-Right Compact CAD Toolbar */}
      <div className="absolute top-2.5 right-2.5 flex items-center gap-1 rounded border border-[#D1D1D1] bg-[#F8FAFC]/95 p-1 shadow-xs backdrop-blur-xs">
        <button
          type="button"
          onClick={() => fitCamera('iso')}
          className="flex items-center gap-1 rounded px-1.5 py-1 text-[9.5px] font-bold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99] cursor-pointer transition"
          title="Isometric View"
        >
          <Box className="h-3 w-3" />
          <span>Iso</span>
        </button>
        <button
          type="button"
          onClick={() => fitCamera('top')}
          className="flex items-center gap-1 rounded px-1.5 py-1 text-[9.5px] font-bold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99] cursor-pointer transition"
          title="Top Plan View"
        >
          <Compass className="h-3 w-3" />
          <span>Top</span>
        </button>
        <button
          type="button"
          onClick={() => fitCamera('reset')}
          className="flex items-center gap-1 rounded px-1.5 py-1 text-[9.5px] font-bold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99] cursor-pointer transition"
          title="Reset Camera"
        >
          <RotateCcw className="h-3 w-3" />
          <span>Reset</span>
        </button>
        <div className="mx-0.5 h-3.5 w-px bg-[#D1D1D1]" />
        <button
          type="button"
          onClick={() => setWireframe((v) => !v)}
          className={`flex items-center gap-1 rounded px-1.5 py-1 text-[9.5px] font-bold cursor-pointer transition ${
            wireframe
              ? 'bg-[#004A99] text-white'
              : 'text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99]'
          }`}
          title="Toggle Wireframe Overlay"
        >
          <Grid className="h-3 w-3" />
          <span>Wire</span>
        </button>
        {sceneData.type === 'pad' && (
          <button
            type="button"
            onClick={() => setShowRebar((v) => !v)}
            className={`flex items-center gap-1 rounded px-1.5 py-1 text-[9.5px] font-bold cursor-pointer transition ${
              showRebar
                ? 'bg-[#004A99] text-white'
                : 'text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99]'
            }`}
            title="Toggle Steel Reinforcement Cage"
          >
            <Layers className="h-3 w-3" />
            <span>Rebar</span>
          </button>
        )}
      </div>

      {/* Bottom-Left Color Legend Bar */}
      <div className="pointer-events-none absolute bottom-2.5 left-2.5 flex flex-wrap items-center gap-2 rounded border border-[#D1D1D1] bg-[#F8FAFC]/95 px-2.5 py-1 text-[9px] text-slate-700 shadow-xs backdrop-blur-xs">
        {sceneData.type === 'raft' && raftStats && (
          <>
            <span className="font-bold uppercase text-slate-500">
              {raftStats.colorBy === 'settlement' ? 'Settlement (mm)' : 'Pressure (kPa)'}:
            </span>
            <span className="font-mono font-semibold text-slate-700">
              {raftStats.minScalar.toFixed(1)}
            </span>
            <span
              className="h-2 w-24 rounded-xs border border-slate-300"
              style={{ background: HEATMAP_GRADIENT_CSS }}
            />
            <span className="font-mono font-semibold text-slate-700">
              {raftStats.maxScalar.toFixed(1)}
            </span>
            {raftStats.upliftNodes > 0 && (
              <span className="ml-1 flex items-center gap-1 border-l border-[#D1D1D1] pl-2 font-mono font-semibold text-violet-700">
                <i className="inline-block h-2.5 w-2.5 rounded-xs border border-[#7c3aed] bg-[#7c3aed]/25" />
                Uplift ({raftStats.upliftNodes})
              </span>
            )}
            {sceneData.piles && sceneData.piles.length > 0 && (
              <span className="ml-1 flex items-center gap-1.5 border-l border-[#D1D1D1] pl-2">
                <i className="inline-block h-2 w-2 rounded-full bg-[#10b981]" />&lt;0.75
                <i className="inline-block h-2 w-2 rounded-full bg-[#f59e0b]" />0.75–1
                <i className="inline-block h-2 w-2 rounded-full bg-[#e11d48]" />&gt;1
              </span>
            )}
          </>
        )}

        {sceneData.type === 'pad' && (
          <>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-xs border border-slate-400 bg-[#cbd5e1]/60" />
              Concrete
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#b4bcc5]" />
              PCC M10
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2 w-3 rounded-xs bg-[#1d4ed8]" />
              X-Rebar
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2 w-3 rounded-xs bg-[#0f766e]" />
              Z-Rebar
            </span>
            <span className="flex items-center gap-1">
              <i className="inline-block h-2 w-3 rounded-xs bg-[#b91c1c]" />
              Dowels
            </span>
            <span className="flex items-center gap-1 border-l border-[#D1D1D1] pl-2 font-mono text-[#0f766e]">
              --- GL (0.0 m)
            </span>
          </>
        )}

        {sceneData.type === 'piles' && (
          <>
            <span className="font-bold uppercase text-slate-500">Pile U.C.:</span>
            <span className="flex items-center gap-1 font-mono">
              <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#10b981]" />
              &lt;0.75
            </span>
            <span className="flex items-center gap-1 font-mono">
              <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#f59e0b]" />
              0.75–1.0
            </span>
            <span className="flex items-center gap-1 font-mono">
              <i className="inline-block h-2.5 w-2.5 rounded-xs bg-[#e11d48]" />
              &gt;1.0
            </span>
            {pilesBounds?.avgGwt !== null && pilesBounds?.avgGwt !== undefined && (
              <span className="ml-1 flex items-center gap-1 border-l border-[#D1D1D1] pl-2 font-mono text-[#0369a1]">
                <i className="inline-block h-2.5 w-2.5 rounded-xs border border-[#0369a1] bg-[#0284c7]/35" />
                GWT -{pilesBounds.avgGwt.toFixed(1)} m
              </span>
            )}
            {uniqueSoilLegend.length > 0 && (
              <span className="ml-1 flex items-center gap-1.5 border-l border-[#D1D1D1] pl-2">
                {uniqueSoilLegend.map(([name, hex]) => (
                  <span key={name} className="flex items-center gap-1">
                    <i
                      className="inline-block h-2.5 w-2.5 rounded-xs border border-slate-500/40"
                      style={{ backgroundColor: hex, opacity: 0.7 }}
                    />
                    <span>{name}</span>
                  </span>
                ))}
              </span>
            )}
          </>
        )}
      </div>

      {/* Bottom-Right Orbit Controls Hint */}
      <div className="pointer-events-none absolute bottom-2.5 right-2.5 hidden sm:block rounded border border-[#D1D1D1] bg-[#F8FAFC]/95 px-2 py-1 text-[9px] text-slate-500 shadow-xs backdrop-blur-xs">
        Left-Drag: Orbit · Right-Drag: Pan · Wheel: Zoom
      </div>
    </div>
  );
};

export default FoundationViewport3D;
