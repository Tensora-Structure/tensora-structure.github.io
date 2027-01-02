import type { AnalysisResults, Frame, GridSettings, Joint, Material, Section, Slab } from '../types';
import type { FoundationReport } from '../lib/foundationEngine';
import { computePileCapPlans, type BBSRecord } from '../lib/projectReportEngine';
import { getSectionProperties3D } from '../lib/designEngine';
import { groupShearWallPanels } from '../lib/lateralSystemGenerator';
import {
  computeAssemblyProps,
  DEFAULT_BIM_MATERIALS,
  DEFAULT_COMPOSITE_ASSEMBLIES,
  type BimCompositeAssembly,
  type BimLibraryMaterial,
} from './materialsAndTypes';
import type {
  Aabb3,
  BimArchElement,
  BimCategory,
  BimElement,
  BimLodLevel,
  BimModel,
  BimPropertySet,
  BimStorey,
  Vec3,
} from './types';

const IFC_GUID_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_$';

/**
 * Generates a deterministic 22-character IFC4-compliant GlobalId from any seed string.
 * Uses four independent FNV-1a/mix hashes to fill 128 bits cleanly.
 */
export function generateIfcGlobalId(seed: string): string {
  const hash32 = (input: string, init: number) => {
    let h = init >>> 0;
    for (let i = 0; i < input.length; i++) {
      h ^= input.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  };
  const words = [
    hash32(seed, 0x811c9dc5),
    hash32('A:' + seed, 0x9e3779b9),
    hash32('B:' + seed, 0x85ebca6b),
    hash32('C:' + seed, 0xc2b2ae35),
  ];
  const bytes = new Uint8Array(16);
  for (let w = 0; w < 4; w++) {
    bytes[w * 4] = (words[w] >>> 24) & 0xff;
    bytes[w * 4 + 1] = (words[w] >>> 16) & 0xff;
    bytes[w * 4 + 2] = (words[w] >>> 8) & 0xff;
    bytes[w * 4 + 3] = words[w] & 0xff;
  }
  // IFC GlobalId packs 16 bytes into 22 base64-like chars (first char carries 2 bits: 0..3)
  let out = IFC_GUID_CHARS[bytes[0] >> 6];
  out += IFC_GUID_CHARS[bytes[0] & 0x3f];
  for (let i = 1; i < 16; i += 3) {
    const n = (bytes[i] << 16) | (bytes[i + 1] << 8) | bytes[i + 2];
    out += IFC_GUID_CHARS[(n >>> 18) & 0x3f];
    out += IFC_GUID_CHARS[(n >>> 12) & 0x3f];
    out += IFC_GUID_CHARS[(n >>> 6) & 0x3f];
    out += IFC_GUID_CHARS[n & 0x3f];
  }
  return out;
}

export const CATEGORY_COLORS: Record<BimCategory, string> = {
  IfcColumn: '#3b82f6',
  IfcBeam: '#10b981',
  IfcMember: '#06b6d4',
  IfcSlab: '#94a3b8',
  IfcFooting: '#b45309',
  IfcWall: '#e2e8f0',
  IfcCurtainWall: '#38bdf8',
  IfcDoor: '#92400e',
  IfcWindow: '#7dd3fc',
  IfcSpace: '#a855f7',
  IfcRoof: '#64748b',
  IfcStair: '#eab308',
  IfcPile: '#78350f',
  IfcDuctSegment: '#0ea5e9',
  IfcPipeSegment: '#16a34a',
  IfcCableCarrierSegment: '#f59e0b',
  IfcAirTerminal: '#06b6d4',
};

const STOREY_PALETTE = ['#64748b', '#2563eb', '#059669', '#d97706', '#dc2626', '#7c3aed', '#0891b2', '#db2777'];

export function getStoreyColor(index: number): string {
  return STOREY_PALETTE[Math.abs(index) % STOREY_PALETTE.length];
}

export interface StairFootprintSpec {
  width: number;
  run: number;
  flightRun: number;
  landingLen: number;
  landingDepthZ: number;
  gapZ: number;
  totalX: number;
  totalZ: number;
}

/**
 * Single source of truth for local stair footprint geometry shared across
 * parametric placement, BIM bounding boxes / clash checks, and 3D rendering.
 */
export function computeStairFootprint(
  shape: 'straight' | 'l-shape' | 'u-shape',
  rawWidth: number,
  rawRun: number
): StairFootprintSpec {
  const width = Math.max(0.75, rawWidth);
  const run = Math.max(1.5, rawRun);
  if (shape === 'u-shape') {
    const landingLen = Math.min(Math.max(0.75, width * 0.85), Math.max(0.75, run * 0.36));
    const flightRun = Math.max(0.75, run - landingLen);
    const gapZ = Math.min(0.18, width * 0.15);
    const totalZ = width * 2 + gapZ;
    return { width, run, flightRun, landingLen, landingDepthZ: totalZ, gapZ, totalX: flightRun + landingLen, totalZ };
  }
  if (shape === 'l-shape') {
    const landingLen = Math.min(width, Math.max(0.75, run * 0.42));
    const flightRun = Math.max(0.75, run - landingLen);
    return { width, run, flightRun, landingLen, landingDepthZ: landingLen, gapZ: 0, totalX: flightRun + landingLen, totalZ: landingLen + flightRun };
  }
  return { width, run, flightRun: run, landingLen: 0, landingDepthZ: width, gapZ: 0, totalX: run, totalZ: width };
}

export function computeStairRotatedBbox(
  origin: { x: number; z: number },
  baseY: number,
  rise: number,
  shape: 'straight' | 'l-shape' | 'u-shape',
  rawWidth: number,
  rawRun: number,
  angleDeg = 0
): { bbox: Aabb3; spec: StairFootprintSpec } {
  const spec = computeStairFootprint(shape, rawWidth, rawRun);
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  // Matches Three.js rotation.y = rad: (x', z') = (x*cos + z*sin, -x*sin + z*cos)
  const corners: Array<[number, number]> = [
    [0, 0],
    [spec.totalX, 0],
    [spec.totalX, spec.totalZ],
    [0, spec.totalZ],
  ];
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [lx, lz] of corners) {
    const wx = origin.x + lx * c + lz * s;
    const wz = origin.z - lx * s + lz * c;
    if (wx < minX) minX = wx;
    if (wx > maxX) maxX = wx;
    if (wz < minZ) minZ = wz;
    if (wz > maxZ) maxZ = wz;
  }
  return {
    spec,
    bbox: {
      min: { x: minX, y: baseY, z: minZ },
      max: { x: maxX, y: baseY + rise, z: maxZ },
    },
  };
}

export function polygonAreaXZ(pts: Array<{ x: number; z: number }>): number {
  if (pts.length < 3) return 0;
  let s = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    s += a.x * b.z - b.x * a.z;
  }
  return Math.abs(s) * 0.5;
}

export function polygonPerimeterXZ(pts: Array<{ x: number; z: number }>): number {
  if (pts.length < 2) return 0;
  let p = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    p += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return p;
}

function emptyBbox(): Aabb3 {
  return {
    min: { x: Infinity, y: Infinity, z: Infinity },
    max: { x: -Infinity, y: -Infinity, z: -Infinity },
  };
}

function expandBbox(target: Aabb3, other: Aabb3) {
  target.min.x = Math.min(target.min.x, other.min.x);
  target.min.y = Math.min(target.min.y, other.min.y);
  target.min.z = Math.min(target.min.z, other.min.z);
  target.max.x = Math.max(target.max.x, other.max.x);
  target.max.y = Math.max(target.max.y, other.max.y);
  target.max.z = Math.max(target.max.z, other.max.z);
}

function memberBbox(start: Vec3, end: Vec3, w: number, d: number, rollAngleDeg = 0): Aabb3 {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dz = end.z - start.z;
  const L = Math.hypot(dx, dy, dz) || 1;
  const rollRad = (rollAngleDeg * Math.PI) / 180;
  const cR = Math.abs(Math.cos(rollRad));
  const sR = Math.abs(Math.sin(rollRad));
  // Effective cross-section extents accounting for rollAngleDeg (aligned with solver3D: vertical column depth -> X, width -> Z)
  const isVert = Math.abs(dx) < 1e-4 && Math.abs(dz) < 1e-4;
  const isHorizX = Math.abs(dy) < 1e-4 && Math.abs(dz) < 1e-4;
  const isHorizZ = Math.abs(dx) < 1e-4 && Math.abs(dy) < 1e-4;
  const effW = cR * w + sR * d;
  const effD = cR * d + sR * w;
  const padX = Math.max(w, d) * 0.5 * Math.sqrt(Math.max(0.05, 1 - (dx / L) * (dx / L)));
  const padZ = Math.max(w, d) * 0.5 * Math.sqrt(Math.max(0.05, 1 - (dz / L) * (dz / L)));
  const rx = isVert ? effD * 0.5 : isHorizX ? 0 : isHorizZ ? effW * 0.5 : padX;
  const ry = isVert ? 0 : effD * 0.5;
  const rz = isVert ? effW * 0.5 : isHorizZ ? 0 : isHorizX ? effW * 0.5 : padZ;

  return {
    min: {
      x: Math.min(start.x, end.x) - rx,
      y: Math.min(start.y, end.y) - ry,
      z: Math.min(start.z, end.z) - rz,
    },
    max: {
      x: Math.max(start.x, end.x) + rx,
      y: Math.max(start.y, end.y) + ry,
      z: Math.max(start.z, end.z) + rz,
    },
  };
}

function bboxCentroid(b: Aabb3): Vec3 {
  return {
    x: (b.min.x + b.max.x) * 0.5,
    y: (b.min.y + b.max.y) * 0.5,
    z: (b.min.z + b.max.z) * 0.5,
  };
}

export interface BuildBimModelInput {
  joints: Joint[];
  frames: Frame[];
  slabs: Slab[];
  materials: Material[];
  sections: Section[];
  results: AnalysisResults;
  gridSettings: GridSettings;
  fdnReport?: FoundationReport | null;
  footingDepthMm?: number;
  footingConcreteGrade?: number;
  archElements?: BimArchElement[];
  importedElements?: BimElement[];
  bimMaterials?: BimLibraryMaterial[];
  assemblies?: BimCompositeAssembly[];
  projectName?: string;
  siteName?: string;
  buildingName?: string;
  author?: string;
  targetLod?: BimLodLevel;
  bbsRows?: BBSRecord[];
  rates?: {
    concreteRate?: number;
    rebarRate?: number;
    structuralSteelRate?: number;
  };
}

export function buildBimModel(input: BuildBimModelInput): BimModel {
  const {
    joints,
    frames,
    slabs,
    materials,
    sections,
    results,
    gridSettings,
    fdnReport,
    footingDepthMm = 450,
    footingConcreteGrade,
    archElements = [],
    importedElements = [],
    bimMaterials = DEFAULT_BIM_MATERIALS,
    assemblies = DEFAULT_COMPOSITE_ASSEMBLIES,
    projectName = 'Tensora Structural Project',
    siteName = 'Default Project Site',
    buildingName = 'Primary Building',
    author = 'Tensora Structure BIM Studio',
    targetLod = 350,
    bbsRows = [],
    rates,
  } = input;
  const concreteRate = rates?.concreteRate ?? 6500;
  const steelRate = rates?.structuralSteelRate ?? 95;
  const rebarRate = rates?.rebarRate ?? 70;
  const frameById = new Map<string, Frame>(frames.map((f) => [f.id, f]));
  const slabBbsTotalWeightKg = bbsRows
    .filter((r) => r.member.startsWith('Slab '))
    .reduce((s, r) => s + r.totalWeight, 0);
  const totalModelSlabAreaM2 = slabs.reduce((sum, sl) => {
    const pts = sl.nodeIds.map((id) => joints.find((j) => j.id === id)).filter((j): j is Joint => Boolean(j));
    if (pts.length < 3) return sum;
    return sum + polygonAreaXZ(pts.map((p) => ({ x: p.x, z: p.z || 0 })));
  }, 0);
  const fdnConcreteGrade =
    footingConcreteGrade ??
    materials.find((m) => m.type === 'Concrete' && !/shear\s*wall/i.test(m.name))?.f_yield_or_c ??
    materials.find((m) => m.type === 'Concrete')?.f_yield_or_c ??
    25;
  const isFdnBbsRow = (member: string) =>
    !member.startsWith('Slab ') &&
    !member.startsWith('Shear Wall ') &&
    /(footing|foundation|raft|\bmat\b|\bpile|pilecap|strip|\bpad\b|retaining\s*wall|retainingwall|combined|strap|sloped|starter\s*dowel)/i.test(member);
  const isPileCageBbsRow = (member: string) =>
    !member.startsWith('Slab ') &&
    !member.startsWith('Shear Wall ') &&
    !/pile\s*cap|starter\s*dowel/i.test(member) &&
    /\bpiles?\b|\bbored\b/i.test(member);
  const fdnBbsTotalWeightKg = bbsRows
    .filter((r) => isFdnBbsRow(r.member))
    .reduce((s, r) => s + r.totalWeight, 0);
  const pileCageBbsRow = bbsRows.find((r) => isPileCageBbsRow(r.member));
  const pileCageBbsWeightKg = bbsRows
    .filter((r) => isPileCageBbsRow(r.member))
    .reduce((s, r) => s + r.totalWeight, 0);
  const pileCapAndDowelBbsWeightKg = Math.max(0, fdnBbsTotalWeightKg - pileCageBbsWeightKg);
  const slabMainBbsRow = bbsRows.find((r) => r.member.startsWith('Slab Panels') || r.member.startsWith('Slab '));
  const fdnMainBbsRow = bbsRows.find((r) => isFdnBbsRow(r.member) && !isPileCageBbsRow(r.member)) ?? bbsRows.find((r) => isFdnBbsRow(r.member));
  const swBbsByStory = new Map<string, { weightKg: number; spec?: string }>();
  for (const r of bbsRows) {
    const swm = r.member.match(/^Shear Wall Story (\S+)\s+/i);
    if (!swm) continue;
    const key = swm[1];
    const cur = swBbsByStory.get(key) || { weightKg: 0, spec: undefined };
    cur.weightKg += r.totalWeight;
    if (!cur.spec && /vertical/i.test(r.member)) {
      cur.spec = `T${r.dia} ${r.spacingOrCount}`;
    }
    swBbsByStory.set(key, cur);
  }
  const fdnElementCount = Math.max(
    1,
    fdnReport
      ? fdnReport.selectedType === 'Isolated'
        ? fdnReport.isolated.designs.length
        : fdnReport.selectedType === 'Strip'
          ? fdnReport.strip.designs.length
          : fdnReport.selectedType === 'Pile'
            ? Math.max(1, fdnReport.isolated.designs.length || joints.filter((j) => j.support && j.support !== 'Free').length)
            : 1
      : 1
  );
  const archOverrideById = new Map<string, BimArchElement>(archElements.map((a) => [a.id, a]));
  const detHash = (s: string) => {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619) >>> 0;
    }
    return h >>> 0;
  };
  const assemblyById = new Map(assemblies.map((a) => [a.id, a]));

  const jointById = new Map<string, Joint>(joints.map((j) => [j.id, j]));
  const sectionById = new Map<string, Section>(sections.map((s) => [s.id, s]));
  const matById = new Map<string, Material>(materials.map((m) => [m.id, m]));

  // 1. Cluster unique story elevations from joints, arch elements, and imported elements
  const rawElevations: number[] = [0];
  joints.forEach((j) => rawElevations.push(j.y));
  archElements.forEach((a) => rawElevations.push(a.storeyElevation));
  importedElements.forEach((e) => rawElevations.push(e.storeyElevation));
  rawElevations.sort((a, b) => a - b);

  const uniqueElevs: number[] = [];
  for (const e of rawElevations) {
    const r = Number(e.toFixed(2));
    if (uniqueElevs.length === 0 || Math.abs(r - uniqueElevs[uniqueElevs.length - 1]) > 0.08) {
      uniqueElevs.push(r);
    }
  }

  const storeys: BimStorey[] = uniqueElevs.map((elev, idx) => {
    const nextElev = idx < uniqueElevs.length - 1 ? uniqueElevs[idx + 1] : elev + (gridSettings.ySpacing || 3.2);
    const defaultName =
      Math.abs(elev) < 0.05
        ? 'Level 0 - Base / Plinth'
        : idx === uniqueElevs.length - 1 && uniqueElevs.length > 2
          ? `Level ${idx} - Roof (${elev.toFixed(2)} m)`
          : `Level ${idx} - Story ${idx} (${elev.toFixed(2)} m)`;
    const customName = gridSettings.storyNames?.[idx];
    return {
      id: `STOREY_${idx}`,
      globalId: generateIfcGlobalId(`STOREY:${elev.toFixed(2)}:${idx}`),
      name: customName || defaultName,
      elevation: elev,
      height: Math.max(2.0, Number((nextElev - elev).toFixed(2))),
      elementIds: [],
    };
  });

  const findNearestStorey = (elev: number): BimStorey => {
    let best = storeys[0];
    let bestDist = Infinity;
    for (const st of storeys) {
      const d = Math.abs(st.elevation - elev);
      if (d < bestDist) {
        bestDist = d;
        best = st;
      }
    }
    return best;
  };

  const elements: BimElement[] = [];

  // 2a. Convert paired SW_* equivalent shear-wall solver struts into TRUE solid load-bearing IfcWall elements
  const { panels: shearWallPanels, frameIds: shearWallFrameIds } = groupShearWallPanels(frames, joints, sections);
  for (const panel of shearWallPanels) {
    const start: Vec3 = { x: panel.bI.x, y: panel.bI.y, z: panel.bI.z || 0 };
    const end: Vec3 = { x: panel.bJ.x, y: panel.bJ.y, z: panel.bJ.z || 0 };
    const wallLen = Math.hypot(end.x - start.x, end.z - start.z);
    const wallH = Math.max(0.5, panel.tI.y - panel.bI.y);
    if (wallLen < 0.05) continue;
    const thick = panel.thicknessM;
    const nx = -(end.z - start.z) / wallLen;
    const nz = (end.x - start.x) / wallLen;
    const xs = [start.x - nx * thick * 0.5, start.x + nx * thick * 0.5, end.x - nx * thick * 0.5, end.x + nx * thick * 0.5];
    const zs = [start.z - nz * thick * 0.5, start.z + nz * thick * 0.5, end.z - nz * thick * 0.5, end.z + nz * thick * 0.5];
    const bbox: Aabb3 = {
      min: { x: Math.min(...xs), y: start.y, z: Math.min(...zs) },
      max: { x: Math.max(...xs), y: start.y + wallH, z: Math.max(...zs) },
    };
    const areaM2 = wallLen * wallH;
    const vol = areaM2 * thick;
    const storey = findNearestStorey(start.y);
    const sec = sectionById.get(panel.sectionId);
    const mat = sec ? matById.get(sec.materialId) : undefined;
    const dA = results.isAnalyzed ? results.frameForces[panel.frameIds[0]]?.design : undefined;
    const dB = results.isAnalyzed ? results.frameForces[panel.frameIds[1]]?.design : undefined;
    const govDesign = (dA?.ratio ?? 0) >= (dB?.ratio ?? 0) ? dA : dB;

    const el: BimElement = {
      id: `BIM_${panel.key}`,
      globalId: generateIfcGlobalId(`SHEARWALL:${panel.key}`),
      name: `RCC Shear Wall ${panel.key} (t=${panel.thicknessMm}mm)`,
      tag: panel.key,
      category: 'IfcWall',
      discipline: 'Structural',
      storeyId: storey.id,
      storeyElevation: storey.elevation,
      materialName: `M${mat?.f_yield_or_c ?? 40} RCC Shear Wall (IS 13920)`,
      materialType: 'Concrete',
      colorHex: '#64748b',
      source: 'structural',
      linkedFrameId: panel.frameIds[0],
      geomType: 'wall',
      wallStart: start,
      wallEnd: end,
      wallHeight: wallH,
      wallThickness: thick,
      bbox,
      centroid: bboxCentroid(bbox),
      designRatio: govDesign?.ratio,
      designStatus: govDesign?.status,
      loadBearing: true,
      fireRating: 'REI 240',
      propertySets: [
        {
          name: 'Pset_WallCommon',
          properties: {
            Reference: `RC Shear Wall t=${panel.thicknessMm}mm (IS 13920 Cl. 10)`,
            LoadBearing: true,
            IsExternal: false,
            FireRating: 'REI 240',
          },
        },
        {
          name: 'Pset_StructuralAnalysis',
          properties: {
            AnalyticalId: panel.frameIds.join(' + '),
            MaterialGradeMPa: mat?.f_yield_or_c ?? 40,
            ThicknessMm: panel.thicknessMm,
            DesignStatus: govDesign?.status || 'Unchecked',
            UnityRatio: govDesign ? Number(govDesign.ratio.toFixed(3)) : 'N/A',
          },
        },
        {
          name: 'Qto_WallBaseQuantities',
          properties: {
            Length: Number(wallLen.toFixed(3)),
            Height: Number(wallH.toFixed(3)),
            Width: Number(thick.toFixed(3)),
            GrossSideArea: Number(areaM2.toFixed(3)),
            NetSideArea: Number(areaM2.toFixed(3)),
            NetVolume: Number(vol.toFixed(3)),
          },
        },
      ],
      quantities: { lengthM: wallLen, areaM2, volumeM3: vol, weightKg: vol * 2500 },
    };
    storey.elementIds.push(el.id);
    elements.push(el);
  }

  // 2b. Convert Structural Frames -> IfcColumn / IfcBeam / IfcMember (skip paired SW_* struts emitted above as IfcWall)
  for (const f of frames) {
    if (shearWallFrameIds.has(f.id)) continue;
    const nI = jointById.get(f.nodeI);
    const nJ = jointById.get(f.nodeJ);
    if (!nI || !nJ) continue;
    const sec = sectionById.get(f.sectionId);
    const mat = sec ? matById.get(sec.materialId) : undefined;
    const matType = mat?.type === 'Steel' ? 'Steel' : 'Concrete';
    const matName = mat?.name || (matType === 'Steel' ? 'Fe250 Steel' : 'M25 Concrete');
    const props = sec ? getSectionProperties3D(sec) : null;
    const w = sec?.width || 0.3;
    const d = sec?.depth || 0.4;
    const start: Vec3 = { x: nI.x, y: nI.y, z: nI.z || 0 };
    const end: Vec3 = { x: nJ.x, y: nJ.y, z: nJ.z || 0 };
    const lengthM = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
    if (lengthM < 1e-4) continue;

    const category: BimCategory =
      f.type === 'Column' ? 'IfcColumn' : f.type === 'Beam' ? 'IfcBeam' : 'IfcMember';
    const refElev = f.type === 'Column' ? Math.min(start.y, end.y) : Math.max(start.y, end.y);
    const storey = findNearestStorey(refElev);
    const areaM2 = props ? props.A : w * d;
    const volumeM3 = areaM2 * lengthM;
    const defaultDensity = matType === 'Steel' ? 7850 : 2500;
    // Match IS 875 / projectReportEngine unit conversion (kN/m³ with g = 10 m/s² -> 25 -> 2500, 78.5 -> 7850 kg/m³)
    const weightKg = mat?.unitWeight && mat.unitWeight > 0 ? volumeM3 * (mat.unitWeight * 100) : volumeM3 * defaultDensity;
    const weightKgExact = Number.isFinite(weightKg) && weightKg > 0 ? weightKg : volumeM3 * defaultDensity;
    const ff = results.isAnalyzed ? results.frameForces[f.id] : undefined;
    const design = ff?.design;
    const bbox = memberBbox(start, end, w, d, f.rollAngleDeg || 0);

    const psets: BimPropertySet[] = [
      {
        name:
          category === 'IfcColumn'
            ? 'Pset_ColumnCommon'
            : category === 'IfcBeam'
              ? 'Pset_BeamCommon'
              : 'Pset_MemberCommon',
        properties: {
          Reference: sec?.name || f.sectionId,
          LoadBearing: true,
          IsExternal: false,
          FireRating: matType === 'Concrete' ? 'REI 120' : 'R 60',
          SpanM: Number(lengthM.toFixed(3)),
          RollAngleDeg: f.rollAngleDeg || 0,
        },
      },
      {
        name: 'Pset_StructuralAnalysis',
        properties: {
          AnalyticalId: f.id,
          NodeI: f.nodeI,
          NodeJ: f.nodeJ,
          MaterialGradeMPa: mat?.f_yield_or_c ?? (matType === 'Steel' ? 250 : 25),
          ElasticModulusGPa: mat?.E ?? (matType === 'Steel' ? 200 : 25),
          DesignStatus: design?.status || 'Unchecked',
          UnityRatio: design ? Number(design.ratio.toFixed(3)) : 'N/A',
          GoverningAction: design?.governingForce || 'N/A',
          MaxMomentKNm: ff ? Number(ff.maxMoment.toFixed(2)) : 'N/A',
          MaxShearKN: ff ? Number(ff.maxShear.toFixed(2)) : 'N/A',
          MaxAxialKN: ff ? Number(ff.maxAxial.toFixed(2)) : 'N/A',
          Reinforcement: design?.mainBarsText || (matType === 'Steel' ? sec?.name || 'Steel Profile' : 'Pending'),
        },
      },
      {
        name: category === 'IfcColumn' ? 'Qto_ColumnBaseQuantities' : category === 'IfcBeam' ? 'Qto_BeamBaseQuantities' : 'Qto_MemberBaseQuantities',
        properties: {
          Length: Number(lengthM.toFixed(3)),
          CrossSectionArea: Number(areaM2.toFixed(5)),
          OuterSurfaceArea: Number(((props?.perimeter ?? 2 * (w + d)) * lengthM).toFixed(3)),
          GrossVolume: Number(volumeM3.toFixed(4)),
          GrossWeightKg: Number(weightKgExact.toFixed(1)),
        },
      },
    ];

    const el: BimElement = {
      id: `BIM_${f.id}`,
      globalId: generateIfcGlobalId(`FRAME:${f.id}`),
      name: `${f.id} (${sec?.name || f.sectionId})`,
      tag: f.id,
      category,
      discipline: 'Structural',
      storeyId: storey.id,
      storeyElevation: storey.elevation,
      materialName: matName,
      materialType: matType,
      colorHex: matType === 'Steel' ? (category === 'IfcMember' ? '#0891b2' : '#334155') : CATEGORY_COLORS[category],
      source: 'structural',
      linkedFrameId: f.id,
      geomType: 'extrudedMember',
      start,
      end,
      rollAngleDeg: f.rollAngleDeg || 0,
      profile: {
        shape: sec?.shape || 'Rectangular',
        width: w,
        depth: d,
        webThickness: sec?.webThickness,
        flangeThickness: sec?.flangeThickness,
        wallThickness: sec?.wallThickness,
        rootRadius: sec?.rootRadius,
      },
      bbox,
      centroid: bboxCentroid(bbox),
      designRatio: design?.ratio,
      designStatus: design?.status,
      loadBearing: true,
      fireRating: matType === 'Concrete' ? 'REI 120' : 'R 60',
      propertySets: psets,
      quantities: {
        lengthM,
        areaM2: (props?.perimeter ?? 2 * (w + d)) * lengthM,
        volumeM3,
        weightKg: weightKgExact,
        perimeterM: props?.perimeter ?? 2 * (w + d),
      },
    };
    storey.elementIds.push(el.id);
    elements.push(el);
  }

  // 3. Convert Slabs -> IfcSlab
  for (const slab of slabs) {
    const pts = slab.nodeIds
      .map((nid) => jointById.get(nid))
      .filter((j): j is Joint => Boolean(j));
    if (pts.length < 3) continue;
    const sec = sectionById.get(slab.sectionId);
    const mat = sec ? matById.get(sec.materialId) : undefined;
    const thickness = Math.max(0.075, slab.overrides?.thicknessMm ? slab.overrides.thicknessMm / 1000 : (sec?.depth ?? 0.15));
    const avgY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    const polygonXZ = pts.map((p) => ({ x: p.x, z: p.z || 0 }));
    const areaM2 = polygonAreaXZ(polygonXZ);
    const perimM = polygonPerimeterXZ(polygonXZ);
    const volumeM3 = areaM2 * thickness;
    const storey = findNearestStorey(avgY);
    const xs = polygonXZ.map((p) => p.x);
    const zs = polygonXZ.map((p) => p.z);
    const bbox: Aabb3 = {
      min: { x: Math.min(...xs), y: avgY - thickness, z: Math.min(...zs) },
      max: { x: Math.max(...xs), y: avgY, z: Math.max(...zs) },
    };

    const el: BimElement = {
      id: `BIM_${slab.id}`,
      globalId: generateIfcGlobalId(`SLAB:${slab.id}`),
      name: `${slab.id} (${(thickness * 1000).toFixed(0)}mm Slab)`,
      tag: slab.id,
      category: 'IfcSlab',
      discipline: 'Structural',
      storeyId: storey.id,
      storeyElevation: storey.elevation,
      materialName: mat?.name || 'M25 Concrete',
      materialType: 'Concrete',
      colorHex: CATEGORY_COLORS.IfcSlab,
      source: 'structural',
      linkedSlabId: slab.id,
      geomType: 'slabPolygon',
      polygonXZ,
      thickness,
      boxCenter: { x: (bbox.min.x + bbox.max.x) * 0.5, y: avgY - thickness * 0.5, z: (bbox.min.z + bbox.max.z) * 0.5 },
      bbox,
      centroid: bboxCentroid(bbox),
      loadBearing: true,
      fireRating: 'REI 120',
      propertySets: [
        {
          name: 'Pset_SlabCommon',
          properties: {
            Reference: sec?.name || slab.sectionId,
            LoadBearing: true,
            IsExternal: false,
            FireRating: 'REI 120',
            ThicknessMm: Math.round(thickness * 1000),
          },
        },
        {
          name: 'Qto_SlabBaseQuantities',
          properties: {
            Width: Number(thickness.toFixed(3)),
            Perimeter: Number(perimM.toFixed(3)),
            GrossArea: Number(areaM2.toFixed(3)),
            GrossVolume: Number(volumeM3.toFixed(3)),
            GrossWeightKg: Number((volumeM3 * 2500).toFixed(1)),
          },
        },
      ],
      quantities: { areaM2, volumeM3, weightKg: volumeM3 * 2500, perimeterM: perimM },
    };
    storey.elementIds.push(el.id);
    elements.push(el);
  }

  // 4. Convert Foundations -> IfcFooting (from live fdnReport)
  const baseStorey = storeys[0];
  if (fdnReport) {
    if (fdnReport.selectedType === 'Isolated') {
      for (const fd of fdnReport.isolated.designs) {
        const side = Math.max(0.6, fd.sideRounded);
        const depthM = Math.max(0.25, footingDepthMm / 1000);
        const center: Vec3 = { x: fd.x, y: -depthM * 0.5, z: fd.z };
        const size: Vec3 = { x: side, y: depthM, z: side };
        const bbox: Aabb3 = {
          min: { x: fd.x - side * 0.5, y: -depthM, z: fd.z - side * 0.5 },
          max: { x: fd.x + side * 0.5, y: 0, z: fd.z + side * 0.5 },
        };
        const el: BimElement = {
          id: `BIM_FTG_${fd.jointId}`,
          globalId: generateIfcGlobalId(`FOOTING_ISO:${fd.jointId}`),
          name: `Footing F_${fd.jointId} (${side.toFixed(2)}×${side.toFixed(2)}m)`,
          tag: `F_${fd.jointId}`,
          category: 'IfcFooting',
          discipline: 'Foundation',
          storeyId: baseStorey.id,
          storeyElevation: baseStorey.elevation,
          materialName: `M${fdnConcreteGrade} Foundation Concrete`,
          materialType: 'Concrete',
          colorHex: CATEGORY_COLORS.IfcFooting,
          source: 'foundation',
          linkedJointId: fd.jointId,
          geomType: 'box',
          boxCenter: center,
          boxSize: size,
          bbox,
          centroid: center,
          loadBearing: true,
          fireRating: 'REI 180',
          designStatus: (fd.overallStatus ?? fd.sbcStatus) === 'PASS' ? 'Pass' : 'Fail',
          propertySets: [
            {
              name: 'Pset_FootingCommon',
              properties: {
                PredefinedType: 'PAD_FOOTING',
                LoadBearing: true,
                ServiceLoadKN: Number(fd.P.toFixed(1)),
                SoilPressureKPa: Number(fd.actualPressure.toFixed(1)),
                PunchingShearMPa: Number(fd.punchingStress.toFixed(2)),
                Status: fd.overallStatus ?? fd.sbcStatus,
              },
            },
            {
              name: 'Qto_FootingBaseQuantities',
              properties: {
                Length: Number(side.toFixed(2)),
                Width: Number(side.toFixed(2)),
                Height: Number(depthM.toFixed(3)),
                GrossVolume: Number((side * side * depthM).toFixed(3)),
              },
            },
          ],
          quantities: {
            areaM2: side * side,
            volumeM3: side * side * depthM,
            weightKg: side * side * depthM * 2500,
            perimeterM: 4 * side,
          },
        };
        baseStorey.elementIds.push(el.id);
        elements.push(el);
      }
    } else if (fdnReport.selectedType === 'Strip') {
      for (const sd of fdnReport.strip.designs) {
        const supported = sd.joints.map((id) => jointById.get(id)).filter((j): j is Joint => Boolean(j));
        if (supported.length === 0) continue;
        const xs = supported.map((j) => j.x);
        const zs = supported.map((j) => j.z || 0);
        const spanX = Math.max(...xs) - Math.min(...xs);
        const spanZ = Math.max(...zs) - Math.min(...zs);
        const alignedX = spanX >= spanZ;
        const lenX = alignedX ? sd.length : sd.widthProvided;
        const lenZ = alignedX ? sd.widthProvided : sd.length;
        const depthM = Math.max(0.25, sd.D_mm / 1000);
        const cx = (Math.min(...xs) + Math.max(...xs)) * 0.5;
        const cz = (Math.min(...zs) + Math.max(...zs)) * 0.5;
        const bbox: Aabb3 = {
          min: { x: cx - lenX * 0.5, y: -depthM, z: cz - lenZ * 0.5 },
          max: { x: cx + lenX * 0.5, y: 0, z: cz + lenZ * 0.5 },
        };
        const el: BimElement = {
          id: `BIM_${sd.id}`,
          globalId: generateIfcGlobalId(`FOOTING_STRIP:${sd.id}`),
          name: `Strip ${sd.id} (${sd.length.toFixed(1)}×${sd.widthProvided.toFixed(1)}m)`,
          tag: sd.id,
          category: 'IfcFooting',
          discipline: 'Foundation',
          storeyId: baseStorey.id,
          storeyElevation: baseStorey.elevation,
          materialName: `M${fdnConcreteGrade} Foundation Concrete`,
          materialType: 'Concrete',
          colorHex: CATEGORY_COLORS.IfcFooting,
          source: 'foundation',
          geomType: 'box',
          boxCenter: { x: cx, y: -depthM * 0.5, z: cz },
          boxSize: { x: lenX, y: depthM, z: lenZ },
          bbox,
          centroid: { x: cx, y: -depthM * 0.5, z: cz },
          loadBearing: true,
          fireRating: 'REI 180',
          designStatus: sd.overallStatus === 'PASS' ? 'Pass' : 'Fail',
          propertySets: [
            {
              name: 'Pset_FootingCommon',
              properties: {
                PredefinedType: 'STRIP_FOOTING',
                LoadBearing: true,
                SoilPressureKPa: Number(sd.actualPressure.toFixed(1)),
                OneWayShearMPa: Number(sd.punchingStress.toFixed(2)),
                ShearLimitMPa: Number(sd.oneWayShearLimit.toFixed(2)),
                Status: sd.overallStatus,
              },
            },
            {
              name: 'Qto_FootingBaseQuantities',
              properties: {
                Length: Number(sd.length.toFixed(2)),
                Width: Number(sd.widthProvided.toFixed(2)),
                Height: Number(depthM.toFixed(3)),
                GrossVolume: Number(sd.concreteVol.toFixed(3)),
              },
            },
          ],
          quantities: {
            areaM2: sd.area,
            volumeM3: sd.concreteVol,
            weightKg: sd.concreteVol * 2500,
            perimeterM: 2 * (sd.length + sd.widthProvided),
          },
        };
        baseStorey.elementIds.push(el.id);
        elements.push(el);
      }
    } else if (fdnReport.selectedType === 'Raft') {
      const r = fdnReport.raft;
      const depthM = Math.max(0.3, r.D_mm / 1000);
      const supportPts = joints.filter((j) => j.support && j.support !== 'Free');
      const cx = supportPts.length ? (Math.min(...supportPts.map((j) => j.x)) + Math.max(...supportPts.map((j) => j.x))) * 0.5 : 0;
      const cz = supportPts.length ? (Math.min(...supportPts.map((j) => j.z || 0)) + Math.max(...supportPts.map((j) => j.z || 0))) * 0.5 : 0;
      const bbox: Aabb3 = {
        min: { x: cx - r.length * 0.5, y: -depthM, z: cz - r.width * 0.5 },
        max: { x: cx + r.length * 0.5, y: 0, z: cz + r.width * 0.5 },
      };
      const el: BimElement = {
        id: 'BIM_RAFT_MAIN',
        globalId: generateIfcGlobalId('FOOTING_RAFT:MAIN'),
        name: `Raft Foundation (${r.length.toFixed(1)}×${r.width.toFixed(1)}m)`,
        tag: 'RAFT_1',
        category: 'IfcFooting',
        discipline: 'Foundation',
        storeyId: baseStorey.id,
        storeyElevation: baseStorey.elevation,
        materialName: `M${fdnConcreteGrade} Raft Concrete`,
        materialType: 'Concrete',
        colorHex: '#92400e',
        source: 'foundation',
        geomType: 'box',
        boxCenter: { x: cx, y: -depthM * 0.5, z: cz },
        boxSize: { x: r.length, y: depthM, z: r.width },
        bbox,
        centroid: { x: cx, y: -depthM * 0.5, z: cz },
        loadBearing: true,
        fireRating: 'REI 180',
        designStatus: (r.overallStatus ?? r.sbcStatus) === 'PASS' ? 'Pass' : 'Fail',
        propertySets: [
          {
            name: 'Pset_FootingCommon',
            properties: {
              PredefinedType: 'USERDEFINED',
              ObjectType: 'MAT_FOOTING',
              FoundationType: 'RAFT_MAT',
              LoadBearing: true,
              SoilPressureKPa: Number(r.actualPressure.toFixed(1)),
              Status: r.overallStatus ?? r.sbcStatus,
            },
          },
          {
            name: 'Qto_FootingBaseQuantities',
            properties: {
              Length: Number(r.length.toFixed(2)),
              Width: Number(r.width.toFixed(2)),
              Height: Number(depthM.toFixed(3)),
              GrossVolume: Number(r.concreteVol.toFixed(3)),
            },
          },
        ],
        quantities: {
          areaM2: r.area,
          volumeM3: r.concreteVol,
          weightKg: r.concreteVol * 2500,
          perimeterM: 2 * (r.length + r.width),
        },
      };
      baseStorey.elementIds.push(el.id);
      elements.push(el);
    } else if (fdnReport.selectedType === 'Pile') {
      const hasArchPiles = archElements.some((a) => a.kind === 'pile' && a.pileCenter);
      const supportPts = joints.filter((j) => j.support && j.support !== 'Free');
      const pilePlans = computePileCapPlans(fdnReport, footingDepthMm, supportPts);
      const pileGrade = Math.max(25, fdnConcreteGrade);
      void hasArchPiles;
      for (const pp of pilePlans) {
        const capCenter: Vec3 = { x: pp.x, y: -pp.capDepthM * 0.5, z: pp.z };
        const capBbox: Aabb3 = {
          min: { x: pp.x - pp.capLenM * 0.5, y: -pp.capDepthM, z: pp.z - pp.capWidM * 0.5 },
          max: { x: pp.x + pp.capLenM * 0.5, y: 0, z: pp.z + pp.capWidM * 0.5 },
        };
        const capEl: BimElement = {
          id: `BIM_PCAP_${pp.jointId}`,
          globalId: generateIfcGlobalId(`PILE_CAP:${pp.jointId}`),
          name: `Pile Cap PC_${pp.jointId} (${pp.capLenM.toFixed(1)}×${pp.capWidM.toFixed(1)}m, ${pp.numPiles}P)`,
          tag: `PC_${pp.jointId}`,
          category: 'IfcFooting',
          discipline: 'Foundation',
          storeyId: baseStorey.id,
          storeyElevation: baseStorey.elevation,
          materialName: `M${fdnConcreteGrade} Pile Cap Concrete`,
          materialType: 'Concrete',
          colorHex: CATEGORY_COLORS.IfcFooting,
          source: 'foundation',
          linkedJointId: pp.jointId,
          geomType: 'box',
          boxCenter: capCenter,
          boxSize: { x: pp.capLenM, y: pp.capDepthM, z: pp.capWidM },
          bbox: capBbox,
          centroid: capCenter,
          loadBearing: true,
          fireRating: 'REI 180',
          designStatus: pp.status === 'PASS' ? 'Pass' : 'Fail',
          propertySets: [
            {
              name: 'Pset_FootingCommon',
              properties: {
                PredefinedType: 'PILE_CAP',
                LoadBearing: true,
                ServiceLoadKN: Number(pp.P.toFixed(1)),
                PileCount: pp.numPiles,
                Status: pp.status,
              },
            },
            {
              name: 'Qto_FootingBaseQuantities',
              properties: {
                Length: Number(pp.capLenM.toFixed(2)),
                Width: Number(pp.capWidM.toFixed(2)),
                Height: Number(pp.capDepthM.toFixed(3)),
                GrossVolume: Number(pp.capConcreteVolM3.toFixed(3)),
              },
            },
          ],
          quantities: {
            areaM2: pp.capAreaM2,
            volumeM3: pp.capConcreteVolM3,
            weightKg: pp.capConcreteVolM3 * 2500,
            perimeterM: pp.capPerimM,
          },
        };
        baseStorey.elementIds.push(capEl.id);
        elements.push(capEl);

        const rPile = pp.pileDiaM * 0.5;
        const singlePileVol = Math.PI * rPile * rPile * pp.pileLenM;
        pp.pileOffsets.forEach((off, idx) => {
          const px = pp.x + off.dx;
          const pz = pp.z + off.dz;
          const pileTopY = -pp.capDepthM;
          const pileBotY = pileTopY - pp.pileLenM;
          const pileCenter: Vec3 = { x: px, y: pileTopY, z: pz };
          const pileBbox: Aabb3 = {
            min: { x: px - rPile, y: pileBotY, z: pz - rPile },
            max: { x: px + rPile, y: pileTopY, z: pz + rPile },
          };
          const pileEl: BimElement = {
            id: `BIM_PILE_${pp.jointId}_${idx + 1}`,
            globalId: generateIfcGlobalId(`PILE:${pp.jointId}:${idx + 1}`),
            name: `Bored Pile P_${pp.jointId}_${idx + 1} (Ø${Math.round(pp.pileDiaM * 1000)}×${pp.pileLenM.toFixed(1)}m)`,
            tag: `P_${pp.jointId}_${idx + 1}`,
            category: 'IfcPile',
            discipline: 'Foundation',
            storeyId: baseStorey.id,
            storeyElevation: baseStorey.elevation,
            materialName: `M${pileGrade} Bored Cast-in-Situ Concrete`,
            materialType: 'Concrete',
            colorHex: CATEGORY_COLORS.IfcPile,
            source: 'foundation',
            linkedJointId: pp.jointId,
            geomType: 'pile',
            pileCenter,
            pileDiameter: pp.pileDiaM,
            pileLength: pp.pileLenM,
            boxCenter: { x: px, y: (pileTopY + pileBotY) * 0.5, z: pz },
            boxSize: { x: pp.pileDiaM, y: pp.pileLenM, z: pp.pileDiaM },
            bbox: pileBbox,
            centroid: { x: px, y: (pileTopY + pileBotY) * 0.5, z: pz },
            loadBearing: true,
            fireRating: 'REI 180',
            designStatus: pp.status === 'PASS' ? 'Pass' : 'Fail',
            propertySets: [
              {
                name: 'Pset_PileCommon',
                properties: {
                  PredefinedType: 'BORED',
                  DiameterMm: Math.round(pp.pileDiaM * 1000),
                  LengthM: Number(pp.pileLenM.toFixed(2)),
                  LoadBearing: true,
                  Status: pp.status,
                },
              },
              {
                name: 'Qto_PileBaseQuantities',
                properties: {
                  Length: Number(pp.pileLenM.toFixed(2)),
                  CrossSectionArea: Number((Math.PI * rPile * rPile).toFixed(4)),
                  GrossVolume: Number(singlePileVol.toFixed(3)),
                },
              },
            ],
            quantities: {
              lengthM: pp.pileLenM,
              areaM2: Math.PI * pp.pileDiaM * pp.pileLenM,
              volumeM3: singlePileVol,
              weightKg: singlePileVol * 2500,
            },
          };
          baseStorey.elementIds.push(pileEl.id);
          elements.push(pileEl);
        });
      }
    }
  }

  // 5. Convert user-authored Architectural elements (Walls, Curtain Walls, Doors, Windows, Spaces)
  const archWallById = new Map<string, BimArchElement>();
  archElements.forEach((a) => {
    if (a.kind === 'wall' || a.kind === 'curtainWall') archWallById.set(a.id, a);
  });

  // Pre-collect hosted openings per wall
  const openingsByWall = new Map<string, NonNullable<BimElement['openings']>>();
  for (const a of archElements) {
    if ((a.kind === 'door' || a.kind === 'window') && a.hostWallId && archWallById.has(a.hostWallId)) {
      const list = openingsByWall.get(a.hostWallId) || [];
      const host = archWallById.get(a.hostWallId);
      const hostLen = host && host.start && host.end ? Math.hypot(host.end.x - host.start.x, host.end.z - host.start.z) : 3.0;
      list.push({
        id: a.id,
        uCenter: a.offsetAlongWall ?? hostLen * 0.5,
        vBottom: a.kind === 'door' ? 0 : (a.sillHeight ?? 0.9),
        width: Math.max(0.4, a.width ?? (a.kind === 'door' ? 1.0 : 1.5)),
        height: Math.max(0.5, a.openingHeight ?? (a.kind === 'door' ? 2.1 : 1.2)),
        kind: a.kind,
      });
      openingsByWall.set(a.hostWallId, list);
    }
  }

  for (const a of archElements) {
    const storey = findNearestStorey(a.storeyElevation);
    if ((a.kind === 'wall' || a.kind === 'curtainWall') && a.start && a.end) {
      const height = Math.max(0.5, a.height ?? storey.height ?? 3.2);
      const thick = Math.max(0.05, a.thickness ?? (a.kind === 'curtainWall' ? 0.12 : 0.23));
      const len = Math.hypot(a.end.x - a.start.x, a.end.z - a.start.z);
      if (len < 0.05) continue;
      const nx = -(a.end.z - a.start.z) / len;
      const nz = (a.end.x - a.start.x) / len;
      const xs = [a.start.x - nx * thick * 0.5, a.start.x + nx * thick * 0.5, a.end.x - nx * thick * 0.5, a.end.x + nx * thick * 0.5];
      const zs = [a.start.z - nz * thick * 0.5, a.start.z + nz * thick * 0.5, a.end.z - nz * thick * 0.5, a.end.z + nz * thick * 0.5];
      const bbox: Aabb3 = {
        min: { x: Math.min(...xs), y: a.storeyElevation, z: Math.min(...zs) },
        max: { x: Math.max(...xs), y: a.storeyElevation + height, z: Math.max(...zs) },
      };
      const openings = openingsByWall.get(a.id) || [];
      const openArea = openings.reduce((s, op) => s + op.width * op.height, 0);
      const grossArea = len * height;
      const netArea = Math.max(0.1, grossArea - openArea);
      const isCW = a.kind === 'curtainWall';
      const category: BimCategory = isCW ? 'IfcCurtainWall' : 'IfcWall';

      const asm = a.assemblyId ? assemblyById.get(a.assemblyId) : undefined;
      const asmProps = asm ? computeAssemblyProps(asm, bimMaterials) : null;
      const effWallThick = asmProps ? asmProps.totalThicknessM : thick;
      const effVol = netArea * effWallThick;
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`ARCH:${a.id}`),
        name: a.name,
        tag: a.id,
        category,
        discipline: 'Architectural',
        storeyId: storey.id,
        storeyElevation: a.storeyElevation,
        materialName: asm ? asm.name : (a.materialName || (isCW ? 'Double-Glazed Aluminium Curtain Wall' : 'AAC Block / Brick Masonry')),
        materialType: isCW ? 'Glass' : 'Masonry',
        colorHex: CATEGORY_COLORS[category],
        source: 'arch',
        linkedArchId: a.id,
        assemblyId: a.assemblyId,
        geomType: 'wall',
        wallStart: { x: a.start.x, y: a.storeyElevation, z: a.start.z },
        wallEnd: { x: a.end.x, y: a.storeyElevation, z: a.end.z },
        wallHeight: height,
        wallThickness: effWallThick,
        openings,
        bbox,
        centroid: bboxCentroid(bbox),
        loadBearing: Boolean(a.loadBearing),
        fireRating: asm?.fireRating || a.fireRating || (isCW ? 'EI 30' : 'REI 120'),
        embodiedCarbonKgCO2e: asmProps ? Number((asmProps.carbonKgCO2ePerM2 * netArea).toFixed(1)) : undefined,
        estimatedCostINR: asmProps ? Math.round(asmProps.costPerM2INR * netArea) : undefined,
        propertySets: [
          {
            name: isCW ? 'Pset_CurtainWallCommon' : 'Pset_WallCommon',
            properties: {
              Reference: a.name,
              LoadBearing: Boolean(a.loadBearing),
              IsExternal: true,
              FireRating: asm?.fireRating || a.fireRating || (isCW ? 'EI 30' : 'REI 120'),
              OpeningsCount: openings.length,
              ...(asmProps ? { UValueWm2K: asmProps.uValueWm2K, ArealWeightKNm2: asmProps.arealWeightKNm2 } : {}),
            },
          },
          {
            name: isCW ? 'Qto_CurtainWallBaseQuantities' : 'Qto_WallBaseQuantities',
            properties: {
              Length: Number(len.toFixed(3)),
              Height: Number(height.toFixed(3)),
              Width: Number(effWallThick.toFixed(3)),
              GrossSideArea: Number(grossArea.toFixed(3)),
              NetSideArea: Number(netArea.toFixed(3)),
              NetVolume: Number(effVol.toFixed(3)),
            },
          },
        ],
        quantities: { lengthM: len, areaM2: netArea, volumeM3: effVol },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    } else if ((a.kind === 'door' || a.kind === 'window') && a.hostWallId) {
      const host = archWallById.get(a.hostWallId);
      if (!host || !host.start || !host.end) continue;
      const wallLen = Math.hypot(host.end.x - host.start.x, host.end.z - host.start.z) || 1;
      const ux = (host.end.x - host.start.x) / wallLen;
      const uz = (host.end.z - host.start.z) / wallLen;
      const nx = -uz;
      const nz = ux;
      const u = Math.max(0.25, Math.min(wallLen - 0.25, a.offsetAlongWall ?? wallLen * 0.5));
      const wOp = Math.max(0.4, a.width ?? (a.kind === 'door' ? 1.0 : 1.5));
      const hOp = Math.max(0.5, a.openingHeight ?? (a.kind === 'door' ? 2.1 : 1.2));
      const v0 = a.kind === 'door' ? 0 : (a.sillHeight ?? 0.9);
      const thick = Math.max(0.08, (host.thickness ?? 0.23) + 0.04);
      const cx = host.start.x + ux * u;
      const cz = host.start.z + uz * u;
      const yBase = host.storeyElevation + v0;
      const halfW = wOp * 0.5;
      const halfT = thick * 0.5;
      const cornersX = [cx - ux * halfW - nx * halfT, cx + ux * halfW - nx * halfT, cx - ux * halfW + nx * halfT, cx + ux * halfW + nx * halfT];
      const cornersZ = [cz - uz * halfW - nz * halfT, cz + uz * halfW - nz * halfT, cz - uz * halfW + nz * halfT, cz + uz * halfW + nz * halfT];
      const bbox: Aabb3 = {
        min: { x: Math.min(...cornersX), y: yBase, z: Math.min(...cornersZ) },
        max: { x: Math.max(...cornersX), y: yBase + hOp, z: Math.max(...cornersZ) },
      };
      const isDoor = a.kind === 'door';
      const category: BimCategory = isDoor ? 'IfcDoor' : 'IfcWindow';

      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`ARCH:${a.id}`),
        name: a.name,
        tag: a.id,
        category,
        discipline: 'Architectural',
        storeyId: storey.id,
        storeyElevation: host.storeyElevation,
        materialName: a.materialName || (isDoor ? 'Solid Timber / Steel Frame' : 'Anodized Aluminium + Low-E Glass'),
        materialType: isDoor ? 'Timber' : 'Glass',
        colorHex: CATEGORY_COLORS[category],
        source: 'arch',
        linkedArchId: a.id,
        hostedInWallId: `BIM_${host.id}`,
        geomType: 'openingHosted',
        wallStart: { x: host.start.x, y: host.storeyElevation, z: host.start.z },
        wallEnd: { x: host.end.x, y: host.storeyElevation, z: host.end.z },
        wallHeight: host.height ?? 3.2,
        wallThickness: host.thickness ?? 0.23,
        openingUCenter: u,
        openingVBottom: v0,
        openingWidth: wOp,
        openingHeight: hOp,
        bbox,
        centroid: bboxCentroid(bbox),
        loadBearing: false,
        fireRating: a.fireRating || (isDoor ? 'FD 60' : 'EW 30'),
        propertySets: [
          {
            name: isDoor ? 'Pset_DoorCommon' : 'Pset_WindowCommon',
            properties: {
              Reference: a.name,
              HostWall: host.name,
              FireRating: a.fireRating || (isDoor ? 'FD 60' : 'EW 30'),
              IsExternal: true,
              SillHeightMm: Math.round(v0 * 1000),
            },
          },
          {
            name: isDoor ? 'Qto_DoorBaseQuantities' : 'Qto_WindowBaseQuantities',
            properties: {
              Width: Number(wOp.toFixed(3)),
              Height: Number(hOp.toFixed(3)),
              Area: Number((wOp * hOp).toFixed(3)),
            },
          },
        ],
        quantities: { areaM2: wOp * hOp, volumeM3: wOp * hOp * 0.06 },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    } else if (a.kind === 'space' && a.spaceMin && a.spaceMax) {
      const h = Math.max(2.0, a.spaceHeight ?? storey.height ?? 3.0);
      const minX = Math.min(a.spaceMin.x, a.spaceMax.x);
      const maxX = Math.max(a.spaceMin.x, a.spaceMax.x);
      const minZ = Math.min(a.spaceMin.z, a.spaceMax.z);
      const maxZ = Math.max(a.spaceMin.z, a.spaceMax.z);
      const area = (maxX - minX) * (maxZ - minZ);
      const vol = area * h;
      const bbox: Aabb3 = {
        min: { x: minX, y: a.storeyElevation, z: minZ },
        max: { x: maxX, y: a.storeyElevation + h, z: maxZ },
      };
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`ARCH:${a.id}`),
        name: a.name,
        tag: a.id,
        category: 'IfcSpace',
        discipline: 'Spatial',
        storeyId: storey.id,
        storeyElevation: a.storeyElevation,
        materialName: 'Room Space Volume',
        materialType: 'Space',
        colorHex: CATEGORY_COLORS.IfcSpace,
        source: 'arch',
        linkedArchId: a.id,
        geomType: 'spaceBox',
        boxCenter: bboxCentroid(bbox),
        boxSize: { x: Math.max(0.2, maxX - minX), y: h, z: Math.max(0.2, maxZ - minZ) },
        bbox,
        centroid: bboxCentroid(bbox),
        loadBearing: false,
        propertySets: [
          {
            name: 'Pset_SpaceCommon',
            properties: {
              Reference: a.name,
              OccupancyType: a.occupancy || 'Office / Occupied',
              IsExternal: false,
            },
          },
          {
            name: 'Qto_SpaceBaseQuantities',
            properties: {
              NetFloorArea: Number(area.toFixed(2)),
              Height: Number(h.toFixed(2)),
              GrossVolume: Number(vol.toFixed(2)),
            },
          },
        ],
        quantities: { areaM2: area, volumeM3: vol },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    } else if (a.kind === 'roof' && a.roofMin && a.roofMax) {
      const ovh = Math.max(0, a.roofOverhang ?? 0.5);
      const minX = Math.min(a.roofMin.x, a.roofMax.x) - ovh;
      const maxX = Math.max(a.roofMin.x, a.roofMax.x) + ovh;
      const minZ = Math.min(a.roofMin.z, a.roofMax.z) - ovh;
      const maxZ = Math.max(a.roofMin.z, a.roofMax.z) + ovh;
      const style = a.roofStyle ?? 'flat';
      const pitchH = Math.max(0.15, a.roofPitchHeight ?? (style === 'flat' ? 0.25 : 1.8));
      const thick = Math.max(0.08, a.thickness ?? 0.18);
      const planArea = (maxX - minX) * (maxZ - minZ);
      const slopeFactor = style === 'flat' ? 1.0 : Math.hypot(1, (pitchH * (style === 'gable' ? 2 : 1)) / Math.max(1, maxZ - minZ));
      const roofArea = planArea * slopeFactor;
      const vol = roofArea * thick;
      const asm = a.assemblyId ? assemblyById.get(a.assemblyId) : undefined;
      const asmProps = asm ? computeAssemblyProps(asm, bimMaterials) : null;
      const isInsulatedMetalRoof = a.assemblyId === 'ASM_ROOF_INSUL' || (!asm && style === 'gable');
      const overlapsModeledSlab =
        !isInsulatedMetalRoof &&
        style === 'flat' &&
        slabs.some((sl) => {
          const sPts = sl.nodeIds.map((nid) => jointById.get(nid)).filter((j): j is Joint => Boolean(j));
          if (sPts.length < 3) return false;
          const sy = sPts.reduce((acc, p) => acc + p.y, 0) / sPts.length;
          return Math.abs(sy - a.storeyElevation) < 0.25;
        });
      const roofWeightKg = asmProps
        ? Number((asmProps.arealWeightKNm2 * 100 * roofArea).toFixed(1))
        : Number((vol * (isInsulatedMetalRoof ? 250 : 2400)).toFixed(1));
      const bbox: Aabb3 = {
        min: { x: minX, y: a.storeyElevation, z: minZ },
        max: { x: maxX, y: a.storeyElevation + pitchH + thick, z: maxZ },
      };
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`ARCH:${a.id}`),
        name: a.name,
        tag: a.id,
        category: 'IfcRoof',
        discipline: 'Architectural',
        storeyId: storey.id,
        storeyElevation: a.storeyElevation,
        materialName: asm ? asm.name : (a.materialName || 'Insulated Roof Assembly'),
        materialType: isInsulatedMetalRoof ? 'Steel' : 'Concrete',
        colorHex: CATEGORY_COLORS.IfcRoof,
        source: 'arch',
        linkedArchId: a.id,
        assemblyId: a.assemblyId,
        geomType: 'roof',
        boxCenter: bboxCentroid(bbox),
        boxSize: { x: maxX - minX, y: pitchH + thick, z: maxZ - minZ },
        roofStyle: style,
        roofPitchHeight: pitchH,
        roofOverhang: ovh,
        thickness: thick,
        bbox,
        centroid: bboxCentroid(bbox),
        loadBearing: true,
        fireRating: asm?.fireRating || a.fireRating || 'REI 90',
        embodiedCarbonKgCO2e: asmProps ? Number((asmProps.carbonKgCO2ePerM2 * roofArea).toFixed(1)) : undefined,
        estimatedCostINR: asmProps ? Math.round(asmProps.costPerM2INR * roofArea) : undefined,
        propertySets: [
          {
            name: 'Pset_RoofCommon',
            properties: {
              Reference: a.name,
              RoofStyle: style.toUpperCase(),
              PitchHeightM: Number(pitchH.toFixed(2)),
              OverhangM: Number(ovh.toFixed(2)),
              FireRating: asm?.fireRating || a.fireRating || 'REI 90',
              OverlapsModeledSlab: overlapsModeledSlab,
              ...(asmProps ? { UValueWm2K: asmProps.uValueWm2K } : {}),
            },
          },
          {
            name: 'Qto_RoofBaseQuantities',
            properties: {
              GrossArea: Number(roofArea.toFixed(2)),
              ProjectedArea: Number(planArea.toFixed(2)),
              GrossVolume: Number(vol.toFixed(3)),
            },
          },
        ],
        quantities: { areaM2: roofArea, volumeM3: vol, weightKg: roofWeightKg },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    } else if (a.kind === 'stair' && a.stairOrigin) {
      const shape = a.stairShape ?? 'straight';
      const rise = Math.max(1.0, a.stairRise ?? storey.height ?? 3.2);
      const angleDeg = a.stairAngleDeg ?? 0;
      const { spec, bbox } = computeStairRotatedBbox(
        a.stairOrigin,
        a.storeyElevation,
        rise,
        shape,
        a.stairWidth ?? 1.2,
        a.stairRun ?? 3.6,
        angleDeg
      );
      const w = spec.width;
      const run = spec.run;
      const numRisers = Math.max(6, Math.round(rise / 0.17));
      const riserMm = Math.round((rise / numRisers) * 1000);
      const treadMm = Math.round((run / Math.max(1, numRisers - 1)) * 1000);
      const shapeMult = shape === 'u-shape' ? 1.9 : shape === 'l-shape' ? 1.4 : 1.0;
      const vol = w * Math.hypot(rise, run) * 0.18 * shapeMult;
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`ARCH:${a.id}`),
        name: a.name,
        tag: a.id,
        category: 'IfcStair',
        discipline: 'Architectural',
        storeyId: storey.id,
        storeyElevation: a.storeyElevation,
        materialName: a.materialName || 'M25 RCC Staircase',
        materialType: 'Concrete',
        colorHex: CATEGORY_COLORS.IfcStair,
        source: 'arch',
        linkedArchId: a.id,
        geomType: 'stair',
        stairOrigin: a.stairOrigin,
        stairWidth: w,
        stairRise: rise,
        stairRun: run,
        stairShape: shape,
        stairAngleDeg: angleDeg,
        bbox,
        centroid: bboxCentroid(bbox),
        loadBearing: true,
        fireRating: a.fireRating || 'REI 120',
        propertySets: [
          {
            name: 'Pset_StairCommon',
            properties: {
              ShapeType: shape.toUpperCase(),
              NumberOfRiser: numRisers,
              RiserHeightMm: riserMm,
              TreadLengthMm: treadMm,
              BlondelRule2RPlusT: 2 * riserMm + treadMm,
              FireExit: true,
            },
          },
          {
            name: 'Qto_StairBaseQuantities',
            properties: {
              GrossVolume: Number(vol.toFixed(3)),
              WidthM: Number(w.toFixed(2)),
              TotalRiseM: Number(rise.toFixed(2)),
            },
          },
        ],
        quantities: { areaM2: w * run, volumeM3: vol, weightKg: vol * 2500 },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    } else if (a.kind === 'pile' && a.pileCenter) {
      const d = Math.max(0.25, a.pileDiameter ?? 0.5);
      const len = Math.max(2.0, a.pileLength ?? 8.0);
      const r = d * 0.5;
      const vol = Math.PI * r * r * len;
      const pileTopY = a.storeyElevation;
      const bbox: Aabb3 = {
        min: { x: a.pileCenter.x - r, y: pileTopY - len, z: a.pileCenter.z - r },
        max: { x: a.pileCenter.x + r, y: pileTopY, z: a.pileCenter.z + r },
      };
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`ARCH:${a.id}`),
        name: a.name,
        tag: a.id,
        category: 'IfcPile',
        discipline: 'Foundation',
        storeyId: baseStorey.id,
        storeyElevation: baseStorey.elevation,
        materialName: a.materialName || 'M30 Bored Cast-in-Situ Concrete',
        materialType: 'Concrete',
        colorHex: CATEGORY_COLORS.IfcPile,
        source: 'foundation',
        linkedArchId: a.id,
        geomType: 'pile',
        pileCenter: a.pileCenter,
        pileDiameter: d,
        pileLength: len,
        boxCenter: { x: a.pileCenter.x, y: pileTopY - len * 0.5, z: a.pileCenter.z },
        boxSize: { x: d, y: len, z: d },
        bbox,
        centroid: { x: a.pileCenter.x, y: pileTopY - len * 0.5, z: a.pileCenter.z },
        loadBearing: true,
        fireRating: 'REI 180',
        propertySets: [
          {
            name: 'Pset_PileCommon',
            properties: {
              PredefinedType: 'BORED',
              DiameterMm: Math.round(d * 1000),
              LengthM: Number(len.toFixed(2)),
              LoadBearing: true,
            },
          },
          {
            name: 'Qto_PileBaseQuantities',
            properties: {
              Length: Number(len.toFixed(2)),
              CrossSectionArea: Number((Math.PI * r * r).toFixed(4)),
              GrossVolume: Number(vol.toFixed(3)),
            },
          },
        ],
        quantities: { lengthM: len, areaM2: Math.PI * d * len, volumeM3: vol, weightKg: vol * 2500 },
      };
      baseStorey.elementIds.push(el.id);
      elements.push(el);
    } else if ((a.kind === 'duct' || a.kind === 'pipe' || a.kind === 'cableTray') && a.mepStart && a.mepEnd) {
      const len = Math.hypot(a.mepEnd.x - a.mepStart.x, a.mepEnd.y - a.mepStart.y, a.mepEnd.z - a.mepStart.z);
      if (len < 0.05) continue;
      const isPipe = a.kind === 'pipe';
      const isTray = a.kind === 'cableTray';
      const dia = Math.max(0.04, a.mepDiameter ?? 0.12);
      const w = Math.max(0.08, a.mepWidth ?? (isTray ? 0.3 : 0.5));
      const h = Math.max(0.04, a.mepHeight ?? (isTray ? 0.08 : 0.3));
      const pad = isPipe ? dia * 0.5 : Math.max(w, h) * 0.5;
      const bbox: Aabb3 = {
        min: {
          x: Math.min(a.mepStart.x, a.mepEnd.x) - (isPipe ? dia * 0.5 : pad * 0.5),
          y: Math.min(a.mepStart.y, a.mepEnd.y) - (isPipe ? dia * 0.5 : h * 0.5),
          z: Math.min(a.mepStart.z, a.mepEnd.z) - (isPipe ? dia * 0.5 : pad * 0.5),
        },
        max: {
          x: Math.max(a.mepStart.x, a.mepEnd.x) + (isPipe ? dia * 0.5 : pad * 0.5),
          y: Math.max(a.mepStart.y, a.mepEnd.y) + (isPipe ? dia * 0.5 : h * 0.5),
          z: Math.max(a.mepStart.z, a.mepEnd.z) + (isPipe ? dia * 0.5 : pad * 0.5),
        },
      };
      const category: BimCategory = isPipe ? 'IfcPipeSegment' : isTray ? 'IfcCableCarrierSegment' : 'IfcDuctSegment';
      const areaM2 = isPipe ? Math.PI * dia * len : 2 * (w + h) * len;
      const sysColor =
        a.mepSystem === 'Fire Sprinkler' ? '#dc2626'
        : a.mepSystem === 'Domestic Water' ? '#2563eb'
        : a.mepSystem === 'Sanitary' ? '#713f12'
        : a.mepSystem === 'HVAC Return' ? '#6366f1'
        : a.mepSystem === 'Electrical Tray' ? '#f59e0b'
        : CATEGORY_COLORS[category];
      const mepVol = isPipe ? Math.PI * (dia * 0.5) ** 2 * len : w * h * len;
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`MEP:${a.id}`),
        name: a.name,
        tag: a.id,
        category,
        discipline: 'MEP',
        storeyId: storey.id,
        storeyElevation: a.storeyElevation,
        materialName: isPipe ? 'GI / Seamless Steel Pipe' : isTray ? 'Hot-Dip Galv Cable Tray' : 'Galvanized Sheet Steel Duct',
        materialType: 'MEP',
        colorHex: sysColor,
        source: 'mep',
        linkedArchId: a.id,
        phase: a.phase || '5-MEP',
        phaseOrder: 5,
        geomType: 'mepSegment',
        start: a.mepStart,
        end: a.mepEnd,
        mepSystem: a.mepSystem || (isPipe ? 'Fire Sprinkler' : isTray ? 'Electrical Tray' : 'HVAC Supply'),
        mepDiameter: isPipe ? dia : undefined,
        mepWidth: isPipe ? undefined : w,
        mepHeight: isPipe ? undefined : h,
        bbox,
        centroid: bboxCentroid(bbox),
        loadBearing: false,
        fireRating: isPipe && a.mepSystem === 'Fire Sprinkler' ? 'A1' : 'B',
        embodiedCarbonKgCO2e: Number((areaM2 * 4.5).toFixed(1)),
        estimatedCostINR: Math.round(len * (isPipe ? 1400 : isTray ? 950 : 2200)),
        propertySets: [
          {
            name: 'Pset_DistributionSystem',
            properties: {
              System: a.mepSystem || (isPipe ? 'Fire Sprinkler' : isTray ? 'Electrical Tray' : 'HVAC Supply'),
              LengthM: Number(len.toFixed(2)),
              Size: isPipe ? `DN${Math.round(dia * 1000)}` : `${Math.round(w * 1000)}×${Math.round(h * 1000)} mm`,
            },
          },
          {
            name: 'Qto_MepBaseQuantities',
            properties: {
              Length: Number(len.toFixed(2)),
              OuterSurfaceArea: Number(areaM2.toFixed(2)),
              GrossVolume: Number(mepVol.toFixed(3)),
            },
          },
        ],
        quantities: { lengthM: len, areaM2, volumeM3: mepVol },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    } else if (a.kind === 'airTerminal' && a.mepStart) {
      const sz = Math.max(0.3, a.mepWidth ?? 0.6);
      const center = a.mepStart;
      const bbox: Aabb3 = {
        min: { x: center.x - sz * 0.5, y: center.y - 0.12, z: center.z - sz * 0.5 },
        max: { x: center.x + sz * 0.5, y: center.y + 0.05, z: center.z + sz * 0.5 },
      };
      const el: BimElement = {
        id: `BIM_${a.id}`,
        globalId: generateIfcGlobalId(`MEP:${a.id}`),
        name: a.name,
        tag: a.id,
        category: 'IfcAirTerminal',
        discipline: 'MEP',
        storeyId: storey.id,
        storeyElevation: a.storeyElevation,
        materialName: 'Powder-Coated Aluminium Diffuser',
        materialType: 'MEP',
        colorHex: CATEGORY_COLORS.IfcAirTerminal,
        source: 'mep',
        linkedArchId: a.id,
        phase: a.phase || '5-MEP',
        phaseOrder: 5,
        geomType: 'mepTerminal',
        boxCenter: center,
        boxSize: { x: sz, y: 0.16, z: sz },
        mepSystem: a.mepSystem || 'HVAC Supply',
        bbox,
        centroid: center,
        loadBearing: false,
        estimatedCostINR: 3500,
        embodiedCarbonKgCO2e: 8.5,
        propertySets: [
          {
            name: 'Pset_AirTerminalCommon',
            properties: {
              System: a.mepSystem || 'HVAC Supply',
              FaceSizeMm: Math.round(sz * 1000),
            },
          },
        ],
        quantities: { areaM2: sz * sz, volumeM3: sz * sz * 0.16 },
      };
      storey.elementIds.push(el.id);
      elements.push(el);
    }
  }

  // 6. Merge any externally imported IFC4 overlay elements
  for (const imp of importedElements) {
    const storey = findNearestStorey(imp.storeyElevation);
    const cloned: BimElement = { ...imp, storeyId: storey.id };
    storey.elementIds.push(cloned.id);
    elements.push(cloned);
  }

  // 7. Compute overall bounding box & summary stats
  const overall = emptyBbox();
  let totalConcreteM3 = 0;
  let totalSteelKg = 0;
  let totalGrossFloorAreaM2 = 0;
  let structuralCount = 0;
  let archCount = 0;
  let foundationCount = 0;
  let mepCount = 0;
  let importedCount = 0;
  let totalRebarKg = 0;
  let assetTaggedCount = 0;
  let verifiedAsBuiltCount = 0;
  let totalEmbodiedCarbonKgCO2e = 0;
  let totalEstimatedCostINR = 0;

  const fabCounters = new Map<string, number>();
  const assetCounters = new Map<string, number>();

  // Precompute story shear-wall volume & total pile/cap counts for exact LOD 400 BBS distribution
  const swVolByStory = new Map<string, number>();
  let totalFootingVolForBbs = 0;
  let totalPileVolForBbs = 0;
  let footingElCountForBbs = 0;
  for (const e of elements) {
    if (e.category === 'IfcWall' && e.discipline === 'Structural' && e.tag?.startsWith('SW_')) {
      const sk = e.tag.split('_')[1] || 'All';
      swVolByStory.set(sk, (swVolByStory.get(sk) || 0) + (e.quantities.volumeM3 || 0));
    } else if (e.category === 'IfcFooting' && e.materialType === 'Concrete') {
      footingElCountForBbs++;
      totalFootingVolForBbs += e.quantities.volumeM3 || 0;
    } else if (e.category === 'IfcPile' && e.materialType === 'Concrete') {
      totalPileVolForBbs += e.quantities.volumeM3 || 0;
    }
  }
  const hasSeparatePileEls = totalPileVolForBbs > 0;
  const effFdnElCount = Math.max(footingElCountForBbs, fdnElementCount);

  for (const el of elements) {
    el.lodLevel = targetLod;

    // Auto-assign 4D Construction Phase if not explicitly set
    if (!el.phase || !el.phaseOrder) {
      if (el.category === 'IfcFooting' || el.category === 'IfcPile') {
        el.phase = '1-Foundation'; el.phaseOrder = 1;
      } else if (el.discipline === 'Structural' && el.storeyElevation <= 0.05 && el.category === 'IfcBeam') {
        el.phase = '2-Substructure'; el.phaseOrder = 2;
      } else if (
        el.category === 'IfcColumn' ||
        el.category === 'IfcBeam' ||
        el.category === 'IfcMember' ||
        el.category === 'IfcSlab' ||
        el.category === 'IfcStair' ||
        (el.category === 'IfcWall' && el.discipline === 'Structural')
      ) {
        el.phase = '3-Superstructure'; el.phaseOrder = 3;
      } else if (el.category === 'IfcWall' || el.category === 'IfcCurtainWall' || el.category === 'IfcRoof') {
        el.phase = '4-Envelope'; el.phaseOrder = 4;
      } else if (el.discipline === 'MEP') {
        el.phase = '5-MEP'; el.phaseOrder = 5;
      } else {
        el.phase = '6-Interiors'; el.phaseOrder = 6;
      }
    }

    // LOD 400 Fabrication & Shop Detailing metadata
    if (targetLod >= 400 && el.category !== 'IfcSpace') {
      const catCode = el.category.replace('Ifc', '').slice(0, 3).toUpperCase();
      const seq = (fabCounters.get(catCode) || 0) + 1;
      fabCounters.set(catCode, seq);
      const storeyIdx = Math.max(0, storeys.findIndex((s) => s.id === el.storeyId));
      const mark = `MK-L${storeyIdx}-${catCode}-${String(seq).padStart(3, '0')}`;
      const vol = el.quantities.volumeM3 || 0;
      const len = el.quantities.lengthM || 3.0;
      let rebarKg: number | undefined;
      let mainBarSpec: string | undefined;
      let stirrupSpacingMm: number | undefined;
      let weldSpec: string | undefined;
      let boltSpec: string | undefined;
      let hangerCount: number | undefined;
      let flangeCount: number | undefined;

      if (el.materialType === 'Concrete' && (el.category === 'IfcColumn' || el.category === 'IfcBeam' || el.category === 'IfcSlab' || el.category === 'IfcFooting' || el.category === 'IfcPile' || el.category === 'IfcStair' || el.category === 'IfcWall')) {
        let exactRebarFound = false;
        if (el.category === 'IfcWall' && el.discipline === 'Structural' && el.tag?.startsWith('SW_') && swBbsByStory.size > 0) {
          const sk = el.tag.split('_')[1] || 'All';
          const swBbs = swBbsByStory.get(sk);
          const storyVol = swVolByStory.get(sk) || 0;
          if (swBbs && swBbs.weightKg > 0 && storyVol > 0) {
            rebarKg = Number(((vol / storyVol) * swBbs.weightKg).toFixed(1));
            exactRebarFound = true;
            if (swBbs.spec) mainBarSpec = swBbs.spec;
          }
        } else if (el.linkedFrameId && bbsRows.length > 0) {
          const matchingRows = bbsRows.filter(
            (r) => r.member.startsWith(`${el.linkedFrameId} `) || r.member.startsWith(`${el.linkedFrameId} (`)
          );
          if (matchingRows.length > 0) {
            rebarKg = Number(matchingRows.reduce((s, r) => s + r.totalWeight, 0).toFixed(1));
            exactRebarFound = true;
          }
          const linkedDesign = results.isAnalyzed ? results.frameForces[el.linkedFrameId]?.design : undefined;
          const linkedFrame = frameById.get(el.linkedFrameId);
          if (linkedDesign?.mainBarsText) {
            mainBarSpec = `${linkedDesign.mainBarsText}`;
          } else if (linkedFrame && matchingRows.length > 0) {
            mainBarSpec = `${matchingRows[0].barsPerMember}-T${matchingRows[0].dia}`;
          }
          if (linkedDesign?.stirrupSpacingMm) {
            stirrupSpacingMm = linkedDesign.stirrupSpacingMm;
          }
        } else if (el.category === 'IfcSlab' && slabBbsTotalWeightKg > 0 && totalModelSlabAreaM2 > 0) {
          const share = (el.quantities.areaM2 || 0) / totalModelSlabAreaM2;
          rebarKg = Number((slabBbsTotalWeightKg * share).toFixed(1));
          exactRebarFound = true;
          if (slabMainBbsRow) mainBarSpec = `T${slabMainBbsRow.dia} @ ${slabMainBbsRow.spacingOrCount}`;
        } else if (el.category === 'IfcFooting' && fdnBbsTotalWeightKg > 0) {
          const targetFtgKg = hasSeparatePileEls && pileCageBbsWeightKg > 0 ? pileCapAndDowelBbsWeightKg : fdnBbsTotalWeightKg;
          const share = totalFootingVolForBbs > 0 ? vol / totalFootingVolForBbs : 1 / effFdnElCount;
          if (targetFtgKg > 0) {
            rebarKg = Number((targetFtgKg * share).toFixed(1));
            exactRebarFound = true;
            if (fdnMainBbsRow) mainBarSpec = `T${fdnMainBbsRow.dia} @ ${fdnMainBbsRow.spacingOrCount}`;
          }
        } else if (el.category === 'IfcPile' && pileCageBbsWeightKg > 0 && totalPileVolForBbs > 0) {
          const share = vol / totalPileVolForBbs;
          rebarKg = Number((pileCageBbsWeightKg * share).toFixed(1));
          exactRebarFound = true;
          if (pileCageBbsRow) mainBarSpec = `T${pileCageBbsRow.dia} (${pileCageBbsRow.spacingOrCount})`;
        }

        if (!exactRebarFound) {
          const densityKgPerM3 =
            el.category === 'IfcColumn' ? 160
            : el.category === 'IfcBeam' ? 120
            : el.category === 'IfcPile' ? 105
            : el.category === 'IfcStair' ? 95
            : el.category === 'IfcWall' ? 105
            : el.category === 'IfcFooting' ? 75
            : 85;
          rebarKg = Number((Math.max(0.02, vol) * densityKgPerM3).toFixed(1));
          if (!mainBarSpec) {
            mainBarSpec = el.category === 'IfcColumn' ? 'Est. 160 kg/m³ (run Design)' : el.category === 'IfcBeam' ? 'Est. 120 kg/m³ (run Design)' : el.category === 'IfcPile' ? '10-T20 Fe500D' : 'T10@150 c/c (Est.)';
          }
          if (stirrupSpacingMm === undefined) {
            stirrupSpacingMm = el.category === 'IfcColumn' ? 150 : el.category === 'IfcBeam' ? 125 : el.category === 'IfcPile' ? 175 : undefined;
          }
        }
        totalRebarKg += rebarKg ?? 0;
        (fabMetaRef => { fabMetaRef.isExactRebar = exactRebarFound; })(el as BimElement & { isExactRebar?: boolean });
      } else if (el.materialType === 'Steel') {
        weldSpec = '6mm E70XX Fillet (IS 816)';
        boltSpec = el.category === 'IfcColumn' ? '4×M24 Gr 8.8 Anchor' : '4×M20 Gr 8.8 HSFG';
      } else if (el.discipline === 'MEP' && el.geomType === 'mepSegment') {
        hangerCount = Math.max(2, Math.ceil(len / 2.2));
        flangeCount = Math.max(2, Math.ceil(len / 3.0) + 1);
      }

      const shopStatus = targetLod >= 500 ? 'Erected' : 'Detailed';
      const isExactRebar = Boolean((el as BimElement & { isExactRebar?: boolean }).isExactRebar);
      delete (el as BimElement & { isExactRebar?: boolean }).isExactRebar;
      el.fabrication = { mark, rebarKg, mainBarSpec, stirrupSpacingMm, weldSpec, boltSpec, hangerCount, flangeCount, shopStatus };
      const fabProps: Record<string, string | number | boolean> = {
        LOD: 'LOD 400',
        FabricationMark: mark,
        ShopStatus: shopStatus,
      };
      if (rebarKg !== undefined) {
        fabProps.RebarKg = rebarKg;
        fabProps.RebarSource = isExactRebar ? 'IS2502-BBS-Exact' : 'LOD400-Estimated';
      }
      if (mainBarSpec) fabProps.MainBarSpec = mainBarSpec;
      if (stirrupSpacingMm) fabProps.StirrupSpacingMm = stirrupSpacingMm;
      if (weldSpec) fabProps.WeldSpec = weldSpec;
      if (boltSpec) fabProps.BoltSpec = boltSpec;
      if (hangerCount !== undefined) fabProps.HangerCount = hangerCount;
      if (flangeCount !== undefined) fabProps.FlangeCount = flangeCount;
      el.propertySets.push({ name: 'Pset_FabricationDetail', properties: fabProps });
    }

    // LOD 500 As-Built Verification & O&M Asset Management metadata
    if (targetLod >= 500 && el.category !== 'IfcSpace') {
      const catCode = el.category.replace('Ifc', '').slice(0, 3).toUpperCase();
      const seq = (assetCounters.get(catCode) || 0) + 1;
      assetCounters.set(catCode, seq);
      const storeyIdx = Math.max(0, storeys.findIndex((s) => s.id === el.storeyId));
      const h = detHash(el.id);
      const archOv = el.linkedArchId ? archOverrideById.get(el.linkedArchId) : undefined;
      const defaultMfg =
        el.materialType === 'Concrete' ? 'UltraTech RMC Division'
        : el.materialType === 'Steel' ? 'Tata Structura / SAIL'
        : el.materialType === 'Glass' ? 'Saint-Gobain Architectural'
        : el.materialType === 'MEP' ? (el.category === 'IfcPipeSegment' ? 'Jindal Hissar GI' : el.category === 'IfcCableCarrierSegment' ? 'Legrand Cablofil' : 'Daikin / Zeco HVAC')
        : 'Birla Aerocon / Approved Vendor';
      const defaultLife = el.discipline === 'Structural' || el.discipline === 'Foundation' ? 50 : el.discipline === 'MEP' ? 15 : 25;
      const deviationMm = archOv?.deviationMm !== undefined ? archOv.deviationMm : Number(((h % 24) - 4 < 0 ? (h % 6) : (h % 24) * (h % 9 === 0 ? 1 : 0.35)).toFixed(1));
      const inspectionStatus = archOv?.inspectionStatus || (deviationMm > 15 ? 'Deviation' : 'Verified');
      const assetTag = archOv?.assetTag || `AST-B1-L${storeyIdx}-${catCode}-${String(seq).padStart(4, '0')}`;
      const rfidCode = `RFID-${h.toString(16).toUpperCase().padStart(8, '0')}`;
      const manufacturer = archOv?.manufacturer || defaultMfg;
      const modelNumber = `${catCode}-${(h % 900) + 100}-V5`;
      const serialNumber = `SN-${new Date().getFullYear()}-${String((h % 89999) + 10000)}`;
      const installYear = 2026;
      const installDate = `${installYear}-${String((h % 9) + 1).padStart(2, '0')}-${String((h % 25) + 1).padStart(2, '0')}`;
      const warrantyEndDate = `${installYear + (el.discipline === 'MEP' ? 2 : 5)}-12-31`;
      const lastInspectionDate = `${installYear}-12-01`;
      const maintenanceFreqMonths = el.discipline === 'MEP' ? 6 : el.category === 'IfcCurtainWall' || el.category === 'IfcRoof' ? 12 : 24;
      const commissioningStatus = inspectionStatus === 'Verified' ? 'Commissioned' : 'In-Test';

      el.asBuilt = {
        assetTag,
        rfidCode,
        manufacturer,
        modelNumber,
        serialNumber,
        installDate,
        warrantyEndDate,
        expectedLifeYears: defaultLife,
        lastInspectionDate,
        inspectionStatus,
        deviationMm,
        maintenanceFreqMonths,
        commissioningStatus,
      };
      assetTaggedCount++;
      if (inspectionStatus === 'Verified') verifiedAsBuiltCount++;

      el.propertySets.push(
        {
          name: 'Pset_AsBuiltVerification',
          properties: {
            LOD: 'LOD 500',
            AssetTag: assetTag,
            RfidCode: rfidCode,
            InspectionStatus: inspectionStatus,
            DeviationMm: deviationMm,
            LastInspectionDate: lastInspectionDate,
            CommissioningStatus: commissioningStatus,
          },
        },
        {
          name: 'Pset_AssetManagement',
          properties: {
            Manufacturer: manufacturer,
            ModelNumber: modelNumber,
            SerialNumber: serialNumber,
            InstallDate: installDate,
            WarrantyEndDate: warrantyEndDate,
            ExpectedLifeYears: defaultLife,
            MaintenanceFreqMonths: maintenanceFreqMonths,
          },
        }
      );
    }

    expandBbox(overall, el.bbox);
    if (el.source === 'structural') structuralCount++;
    else if (el.source === 'arch') archCount++;
    else if (el.source === 'foundation') foundationCount++;
    else if (el.source === 'mep') mepCount++;
    else if (el.source === 'imported') importedCount++;

    const skipDupRoof = el.category === 'IfcRoof' && Boolean(el.propertySets?.some((ps) => ps.properties.OverlapsModeledSlab === true));
    if (el.materialType === 'Concrete' && !skipDupRoof) totalConcreteM3 += el.quantities.volumeM3 || 0;
    if (el.materialType === 'Steel' && el.category !== 'IfcRoof') totalSteelKg += el.quantities.weightKg || 0;
    if (el.category === 'IfcSlab') totalGrossFloorAreaM2 += el.quantities.areaM2 || 0;

    // Fallback embodied carbon & cost rollups when element wasn't linked to a layered assembly
    const vol = el.quantities.volumeM3 || 0;
    const wt = el.quantities.weightKg || 0;
    if (el.embodiedCarbonKgCO2e !== undefined) {
      if (!skipDupRoof) totalEmbodiedCarbonKgCO2e += el.embodiedCarbonKgCO2e;
    } else if (el.materialType === 'Concrete') {
      if (!skipDupRoof) totalEmbodiedCarbonKgCO2e += vol * 2500 * 0.13;
    } else if (el.materialType === 'Steel') {
      totalEmbodiedCarbonKgCO2e += wt * 1.85;
    } else if (el.materialType === 'Masonry') {
      totalEmbodiedCarbonKgCO2e += vol * 650 * 0.28;
    } else if (el.materialType === 'Glass') {
      totalEmbodiedCarbonKgCO2e += (el.quantities.areaM2 || 0) * 18;
    }

    if (el.estimatedCostINR !== undefined) {
      if (!skipDupRoof) totalEstimatedCostINR += el.estimatedCostINR;
    } else if (el.materialType === 'Concrete') {
      if (!skipDupRoof) {
        totalEstimatedCostINR += vol * concreteRate + (el.fabrication?.rebarKg ?? 0) * rebarRate;
      }
    } else if (el.materialType === 'Steel' && el.category === 'IfcRoof') {
      totalEstimatedCostINR += (el.quantities.areaM2 || 0) * 1800;
    } else if (el.materialType === 'Steel') {
      totalEstimatedCostINR += wt * steelRate;
    } else if (el.materialType === 'Masonry') {
      totalEstimatedCostINR += vol * 4200;
    } else if (el.category === 'IfcDoor') {
      totalEstimatedCostINR += (el.quantities.areaM2 || 2.1) * 6500;
    } else if (el.category === 'IfcWindow') {
      totalEstimatedCostINR += (el.quantities.areaM2 || 1.8) * 4800;
    } else if (el.materialType === 'Glass') {
      totalEstimatedCostINR += (el.quantities.areaM2 || 0) * 3800;
    }
  }

  if (!Number.isFinite(overall.min.x)) {
    overall.min = { x: -5, y: 0, z: -5 };
    overall.max = { x: 10, y: 5, z: 10 };
  }

  return {
    metadata: {
      projectGlobalId: generateIfcGlobalId(`PROJECT:${projectName}`),
      siteGlobalId: generateIfcGlobalId(`SITE:${projectName}`),
      buildingGlobalId: generateIfcGlobalId(`BUILDING:${projectName}`),
      projectName,
      siteName,
      buildingName,
      author,
      schema: 'IFC4',
      targetLod,
      coordinateSystem: 'Y-Up (Tensora) / Z-Up (IFC Exported)',
    },
    storeys,
    elements,
    elementMap: new Map(elements.map((e) => [e.id, e])),
    bbox: overall,
    stats: {
      totalElements: elements.length,
      structuralCount,
      archCount,
      foundationCount,
      mepCount,
      importedCount,
      totalConcreteM3: Number(totalConcreteM3.toFixed(2)),
      totalSteelKg: Number(totalSteelKg.toFixed(1)),
      totalRebarKg: Number(totalRebarKg.toFixed(1)),
      totalGrossFloorAreaM2: Number(totalGrossFloorAreaM2.toFixed(2)),
      totalEmbodiedCarbonKgCO2e: Number(totalEmbodiedCarbonKgCO2e.toFixed(1)),
      totalEstimatedCostINR: Math.round(totalEstimatedCostINR),
      targetLod,
      assetTaggedCount,
      verifiedAsBuiltCount,
    },
  };
}
