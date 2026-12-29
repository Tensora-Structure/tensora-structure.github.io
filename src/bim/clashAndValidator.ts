import type {
  Aabb3,
  BimCategory,
  BimClash,
  BimClashMatrix,
  BimDiffResult,
  BimElement,
  BimIssue,
  BimModel,
  BimRevisionSnapshot,
  BimValidationResult,
  BimValidationRule,
  Vec3,
} from './types';
import { generateIfcGlobalId } from './modelBuilder';

function segDist3D(a1: Vec3, a2: Vec3, b1: Vec3, b2: Vec3): number {
  const ux = a2.x - a1.x, uy = a2.y - a1.y, uz = a2.z - a1.z;
  const vx = b2.x - b1.x, vy = b2.y - b1.y, vz = b2.z - b1.z;
  const wx = a1.x - b1.x, wy = a1.y - b1.y, wz = a1.z - b1.z;
  const a = ux * ux + uy * uy + uz * uz;
  const b = ux * vx + uy * vy + uz * vz;
  const c = vx * vx + vy * vy + vz * vz;
  const d = ux * wx + uy * wy + uz * wz;
  const e = vx * wx + vy * wy + vz * wz;
  const D = a * c - b * b;
  let sc: number, sN: number, sD = D;
  let tc: number, tN: number, tD = D;
  if (D < 1e-8) {
    sN = 0; sD = 1; tN = e; tD = c;
  } else {
    sN = b * e - c * d;
    tN = a * e - b * d;
    if (sN < 0) { sN = 0; tN = e; tD = c; }
    else if (sN > sD) { sN = sD; tN = e + b; tD = c; }
  }
  if (tN < 0) {
    tN = 0;
    if (-d < 0) sN = 0;
    else if (-d > a) sN = sD;
    else { sN = -d; sD = a; }
  } else if (tN > tD) {
    tN = tD;
    if (-d + b < 0) sN = 0;
    else if (-d + b > a) sN = sD;
    else { sN = -d + b; sD = a; }
  }
  sc = Math.abs(sN) < 1e-8 ? 0 : sN / sD;
  tc = Math.abs(tN) < 1e-8 ? 0 : tN / tD;
  return Math.hypot(wx + sc * ux - tc * vx, wy + sc * uy - tc * vy, wz + sc * uz - tc * vz);
}

function getLinearEndpointsAndRadius(el: BimElement): { p1: Vec3; p2: Vec3; r: number } | null {
  if (el.geomType === 'mepSegment' && el.start && el.end) {
    const r = el.category === 'IfcPipeSegment' ? (el.mepDiameter ?? 0.1) * 0.5 : Math.max(el.mepWidth ?? 0.3, el.mepHeight ?? 0.2) * 0.5;
    return { p1: el.start, p2: el.end, r };
  }
  if (el.geomType === 'extrudedMember' && el.start && el.end) {
    const r = Math.max(el.profile?.width ?? 0.2, el.profile?.depth ?? 0.2) * 0.5;
    return { p1: el.start, p2: el.end, r };
  }
  return null;
}

function shareMemberJoint(a: BimElement, b: BimElement): boolean {
  const ptsA = [a.start, a.end].filter((p): p is Vec3 => Boolean(p));
  const ptsB = [b.start, b.end].filter((p): p is Vec3 => Boolean(p));
  for (const pa of ptsA) {
    for (const pb of ptsB) {
      if (Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z) < 0.25) return true;
    }
  }
  // Slab / wall structural bearing contact check at edge/top/bottom
  if (a.category === 'IfcSlab' || b.category === 'IfcSlab' || a.category === 'IfcWall' || b.category === 'IfcWall') {
    const ovY = Math.min(a.bbox.max.y, b.bbox.max.y) - Math.max(a.bbox.min.y, b.bbox.min.y);
    if (ovY <= 0.35) return true;
  }
  return false;
}

function boxOverlap(a: Aabb3, b: Aabb3, clearanceM: number): { box: Aabb3; dx: number; dy: number; dz: number } | null {
  const minX = Math.max(a.min.x - clearanceM, b.min.x);
  const minY = Math.max(a.min.y - clearanceM, b.min.y);
  const minZ = Math.max(a.min.z - clearanceM, b.min.z);
  const maxX = Math.min(a.max.x + clearanceM, b.max.x);
  const maxY = Math.min(a.max.y + clearanceM, b.max.y);
  const maxZ = Math.min(a.max.z + clearanceM, b.max.z);
  const dx = maxX - minX;
  const dy = maxY - minY;
  const dz = maxZ - minZ;
  if (dx <= 0 || dy <= 0 || dz <= 0) return null;
  return {
    box: { min: { x: minX, y: minY, z: minZ }, max: { x: maxX, y: maxY, z: maxZ } },
    dx,
    dy,
    dz,
  };
}

/**
 * Clean-room 3D spatial clash detection engine.
 * Skips valid intentional joints/hosting (e.g. door inside its host wall, beam-column node overlap
 * smaller than structural seat tolerance, room space volumes).
 */
export function detectClashes(
  elements: BimElement[],
  options?: {
    toleranceMm?: number; // minimum penetration depth to report as clash
    clearanceMm?: number; // optional soft clearance envelope
    includeStructuralJoints?: boolean;
  }
): BimClash[] {
  const tolM = Math.max(0.005, (options?.toleranceMm ?? 25) / 1000);
  const clearanceM = Math.max(0, (options?.clearanceMm ?? 0) / 1000);
  const includeStruct = Boolean(options?.includeStructuralJoints);

  // Exclude IfcSpace volumes from physical clashes
  const solid = elements.filter((e) => e.category !== 'IfcSpace');
  const clashes: BimClash[] = [];

  for (let i = 0; i < solid.length; i++) {
    const a = solid[i];
    for (let j = i + 1; j < solid.length; j++) {
      const b = solid[j];

      // Skip hosted opening <-> host wall
      if (a.hostedInWallId === b.id || b.hostedInWallId === a.id) continue;

      // Skip two openings hosted in the same wall unless overlapping heavily
      if (a.category === b.category && (a.category === 'IfcFooting' || a.category === 'IfcSlab')) {
        // Adjacent slabs sharing an edge shouldn't trigger clashes
      }

      // Skip connected structural joints by default, while still catching disconnected mid-span intersections
      if (
        !includeStruct &&
        a.discipline === 'Structural' &&
        b.discipline === 'Structural' &&
        (a.category === 'IfcBeam' || a.category === 'IfcColumn' || a.category === 'IfcMember' || a.category === 'IfcSlab' || a.category === 'IfcWall') &&
        (b.category === 'IfcBeam' || b.category === 'IfcColumn' || b.category === 'IfcMember' || b.category === 'IfcSlab' || b.category === 'IfcWall') &&
        shareMemberJoint(a, b)
      ) {
        continue;
      }

      // Skip connected wall-to-wall corner / T junctions
      if (
        (a.category === 'IfcWall' || a.category === 'IfcCurtainWall') &&
        (b.category === 'IfcWall' || b.category === 'IfcCurtainWall') &&
        a.wallStart && a.wallEnd && b.wallStart && b.wallEnd
      ) {
        const wPtsA = [a.wallStart, a.wallEnd];
        const wPtsB = [b.wallStart, b.wallEnd];
        const sharesCorner = wPtsA.some((pa) => wPtsB.some((pb) => Math.hypot(pa.x - pb.x, pa.z - pb.z) < 0.3));
        if (sharesCorner) continue;
      }

      // Skip intentional infill wall <-> column / plinth beam / roof bearing contact when !includeStruct
      if (!includeStruct) {
        const isWallA = a.category === 'IfcWall' || a.category === 'IfcCurtainWall';
        const isWallB = b.category === 'IfcWall' || b.category === 'IfcCurtainWall';
        if ((isWallA && (b.category === 'IfcColumn' || b.category === 'IfcMember')) || (isWallB && (a.category === 'IfcColumn' || a.category === 'IfcMember'))) {
          const wall = isWallA ? a : b;
          const mem = isWallA ? b : a;
          const memSpan = mem.category === 'IfcMember'
            ? Math.max(mem.profile?.width ?? 0.2, mem.profile?.depth ?? 0.2)
            : Math.max(mem.bbox.max.x - mem.bbox.min.x, mem.bbox.max.z - mem.bbox.min.z);
          if ((wall.wallThickness ?? 0.25) <= memSpan + 0.15) continue;
        }
        if ((isWallA && b.category === 'IfcBeam') || (isWallB && a.category === 'IfcBeam')) {
          const ovY = Math.min(a.bbox.max.y, b.bbox.max.y) - Math.max(a.bbox.min.y, b.bbox.min.y);
          if (ovY <= 0.45) continue;
        }
        if (
          ((a.category === 'IfcBeam' || a.category === 'IfcMember') && b.category === 'IfcRoof') ||
          ((b.category === 'IfcBeam' || b.category === 'IfcMember') && a.category === 'IfcRoof')
        ) {
          const ovY = Math.min(a.bbox.max.y, b.bbox.max.y) - Math.max(a.bbox.min.y, b.bbox.min.y);
          if (ovY <= 0.45) continue;
        }
      }

      // Skip intentional same-system MEP tee junctions (vertical riser <-> horizontal main, or duct <-> air terminal)
      if (a.discipline === 'MEP' && b.discipline === 'MEP') {
        const isDuctTerm =
          (a.category === 'IfcDuctSegment' && b.category === 'IfcAirTerminal') ||
          (b.category === 'IfcDuctSegment' && a.category === 'IfcAirTerminal');
        if (isDuctTerm) continue;
        if (a.category === b.category && a.start && a.end && b.start && b.end) {
          const aVert = Math.abs(a.end.y - a.start.y) > Math.hypot(a.end.x - a.start.x, a.end.z - a.start.z);
          const bVert = Math.abs(b.end.y - b.start.y) > Math.hypot(b.end.x - b.start.x, b.end.z - b.start.z);
          if (aVert !== bVert) continue;
        }
      }

      // Skip column / brace-end <-> footing / pile direct contact at y=0 base (expected bearing)
      if (
        ((a.category === 'IfcColumn' || a.category === 'IfcMember') && (b.category === 'IfcFooting' || b.category === 'IfcPile')) ||
        ((a.category === 'IfcFooting' || a.category === 'IfcPile') && (b.category === 'IfcColumn' || b.category === 'IfcMember'))
      ) {
        const col = a.category === 'IfcColumn' || a.category === 'IfcMember' ? a : b;
        const ftg = a.category === 'IfcFooting' || a.category === 'IfcPile' ? a : b;
        const endY = col.category === 'IfcMember' && col.start && col.end ? Math.min(col.start.y, col.end.y) : col.bbox.min.y;
        if (Math.abs(endY - ftg.bbox.max.y) < 0.15) continue;
      }

      const rawOv = boxOverlap(a.bbox, b.bbox, 0);
      const ov = rawOv || (clearanceM > 0 ? boxOverlap(a.bbox, b.bbox, clearanceM) : null);
      if (!ov) continue;

      // Exact segment-to-segment distance filter prevents false-positive AABB clashes on skew pipes/braces
      const linA = getLinearEndpointsAndRadius(a);
      const linB = getLinearEndpointsAndRadius(b);
      if (linA && linB) {
        const segD = segDist3D(linA.p1, linA.p2, linB.p1, linB.p2);
        const rawPen = linA.r + linB.r - segD;
        if (rawPen <= -clearanceM) continue;
        if (rawPen < tolM && (clearanceM <= 0 || rawPen < -1e-4)) continue;
      }

      const minPen = Math.min(ov.dx, ov.dy, ov.dz);
      const isClearance = rawOv === null && clearanceM > 0;
      if (!isClearance && minPen < tolM) continue;
      if (isClearance) {
        // Compute true gap between AABBs; ignore flush touching (gap ~ 0)
        const gx = Math.max(0, a.bbox.min.x - b.bbox.max.x, b.bbox.min.x - a.bbox.max.x);
        const gy = Math.max(0, a.bbox.min.y - b.bbox.max.y, b.bbox.min.y - a.bbox.max.y);
        const gz = Math.max(0, a.bbox.min.z - b.bbox.max.z, b.bbox.min.z - a.bbox.max.z);
        const actualGap = Math.hypot(gx, gy, gz);
        if (actualGap <= 1e-4 || actualGap > clearanceM + 1e-4) continue;
      }

      // Ignore wall-slab resting flush contact (small vertical seat overlap)
      if (
        ((a.category === 'IfcWall' || a.category === 'IfcCurtainWall') && b.category === 'IfcSlab') ||
        ((b.category === 'IfcWall' || b.category === 'IfcCurtainWall') && a.category === 'IfcSlab')
      ) {
        if (ov.dy < 0.25 && minPen === ov.dy) continue;
      }

      const penMm = isClearance
        ? Math.round(Math.max(0, clearanceM - Math.hypot(Math.max(0, a.bbox.min.x - b.bbox.max.x, b.bbox.min.x - a.bbox.max.x), Math.max(0, a.bbox.min.y - b.bbox.max.y, b.bbox.min.y - a.bbox.max.y), Math.max(0, a.bbox.min.z - b.bbox.max.z, b.bbox.min.z - a.bbox.max.z))) * 1000)
        : Math.round(minPen * 1000);
      const vol = ov.dx * ov.dy * ov.dz;
      // Vertical MEP riser penetrating a horizontal floor slab requires a fire-stop sleeve (Minor coordination item, not Critical hard clash)
      const isVerticalRiserSlabSleeve = (() => {
        if (includeStruct || isClearance) return false;
        const mep = a.discipline === 'MEP' && b.category === 'IfcSlab' ? a : b.discipline === 'MEP' && a.category === 'IfcSlab' ? b : null;
        const slab = a.category === 'IfcSlab' ? a : b.category === 'IfcSlab' ? b : null;
        if (!mep || !slab || !mep.start || !mep.end) return false;
        const dy = Math.abs(mep.end.y - mep.start.y);
        const horiz = Math.hypot(mep.end.x - mep.start.x, mep.end.z - mep.start.z);
        const slabThk = slab.bbox.max.y - slab.bbox.min.y;
        return dy >= 1.5 && dy > 3 * horiz && slabThk <= 0.35;
      })();
      const severity: BimClash['severity'] =
        isClearance || isVerticalRiserSlabSleeve ? 'Minor' : penMm >= 100 ? 'Critical' : penMm >= 40 ? 'Major' : 'Minor';

      clashes.push({
        id: `CLASH_${clashes.length + 1}`,
        elementAId: a.id,
        elementAName: a.name,
        elementACategory: a.category,
        elementBId: b.id,
        elementBName: b.name,
        elementBCategory: b.category,
        type: isClearance ? 'Clearance' : 'Hard',
        severity,
        penetrationDepthMm: penMm,
        overlapVolumeM3: Number(vol.toFixed(4)),
        midpoint: {
          x: (ov.box.min.x + ov.box.max.x) * 0.5,
          y: (ov.box.min.y + ov.box.max.y) * 0.5,
          z: (ov.box.min.z + ov.box.max.z) * 0.5,
        },
        overlapBox: ov.box,
        pairLabel: `${a.category.replace('Ifc', '')} ↔ ${b.category.replace('Ifc', '')}`,
      });
    }
  }

  clashes.sort((x, y) => y.penetrationDepthMm - x.penetrationDepthMm);
  return clashes;
}

export const DEFAULT_IDS_RULES: BimValidationRule[] = [
  {
    id: 'IDS_GLOBALID',
    name: 'IFC GlobalId Present (22 chars)',
    specification: 'IFC4 Schema / BIM Basis ILS',
    enabled: true,
    severity: 'Error',
    appliesTo: 'ALL',
    checkType: 'hasGlobalId',
  },
  {
    id: 'IDS_MATERIAL',
    name: 'Material Assigned',
    specification: 'BIM Basis ILS §3.4',
    enabled: true,
    severity: 'Error',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcFooting', 'IfcPile', 'IfcRoof', 'IfcStair', 'IfcWall', 'IfcCurtainWall', 'IfcDuctSegment', 'IfcPipeSegment', 'IfcCableCarrierSegment'],
    checkType: 'hasMaterial',
  },
  {
    id: 'IDS_STOREY',
    name: 'Spatial Storey Assigned',
    specification: 'BIM Basis ILS §3.2',
    enabled: true,
    severity: 'Error',
    appliesTo: 'ALL',
    checkType: 'storeyAssigned',
  },
  {
    id: 'IDS_LOADBEARING',
    name: 'LoadBearing Flag Populated',
    specification: 'BIM Basis ILS §3.5',
    enabled: true,
    severity: 'Warning',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcWall'],
    checkType: 'hasLoadBearingFlag',
  },
  {
    id: 'IDS_FIRERATING',
    name: 'Fire Rating Defined',
    specification: 'NBC / Life Safety IDS',
    enabled: true,
    severity: 'Warning',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcSlab', 'IfcWall', 'IfcDoor'],
    checkType: 'hasFireRating',
  },
  {
    id: 'IDS_VOLUME',
    name: 'Positive Net Volume',
    specification: 'Qto Quantity Take-off Check',
    enabled: true,
    severity: 'Warning',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcFooting', 'IfcPile', 'IfcRoof', 'IfcStair', 'IfcWall'],
    checkType: 'hasPositiveVolume',
  },
  {
    id: 'IDS_DESIGN_OK',
    name: 'Structural Design Ratio ≤ 1.0',
    specification: 'IS 456 / IS 800 Compliance',
    enabled: true,
    severity: 'Error',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcFooting'],
    checkType: 'designRatioOk',
  },
  {
    id: 'IDS_OPENING_HOST',
    name: 'Doors/Windows Hosted Inside Wall Bounds',
    specification: 'Architectural Integrity IDS',
    enabled: true,
    severity: 'Error',
    appliesTo: ['IfcDoor', 'IfcWindow'],
    checkType: 'hostedOpeningValid',
  },
  {
    id: 'IDS_NO_CRITICAL_CLASH',
    name: 'Zero Critical Hard Clashes',
    specification: 'Federated Coordination Check',
    enabled: true,
    severity: 'Error',
    appliesTo: 'ALL',
    checkType: 'noCriticalClashes',
  },
  {
    id: 'IDS_STAIR_BLONDEL',
    name: 'Stair Ergonomics (2R+T ∈ 550–680 mm)',
    specification: 'NBC / ISO 21542 Accessibility',
    enabled: true,
    severity: 'Warning',
    appliesTo: ['IfcStair'],
    checkType: 'stairBlondelOk',
  },
  {
    id: 'IDS_SPACE_DAYLIGHT',
    name: 'Room Daylight / Window-to-Floor ≥ 10%',
    specification: 'NBC Part 8 Daylight Guideline',
    enabled: true,
    severity: 'Info',
    appliesTo: ['IfcSpace'],
    checkType: 'spaceDaylightOk',
  },
  {
    id: 'IDS_PHASE_ASSIGNED',
    name: '4D Construction Phase Assigned',
    specification: '4D Sequencing / Vertical BIM Plan',
    enabled: true,
    severity: 'Info',
    appliesTo: 'ALL',
    checkType: 'hasPhase',
  },
  {
    id: 'IDS_LOD400_FAB_MARK',
    name: 'Fabrication Shop Mark Assigned (LOD 400+)',
    specification: 'LOD 400 Fabrication & Detailing',
    enabled: false,
    severity: 'Warning',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcFooting', 'IfcPile', 'IfcWall', 'IfcCurtainWall', 'IfcRoof', 'IfcStair', 'IfcDuctSegment', 'IfcPipeSegment', 'IfcCableCarrierSegment', 'IfcAirTerminal'],
    checkType: 'hasFabricationMark',
  },
  {
    id: 'IDS_LOD500_ASSET_TAG',
    name: 'As-Built Asset Tag & RFID Present (LOD 500)',
    specification: 'LOD 500 / COBie Facility Handover',
    enabled: false,
    severity: 'Error',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcFooting', 'IfcPile', 'IfcWall', 'IfcCurtainWall', 'IfcDoor', 'IfcWindow', 'IfcRoof', 'IfcStair', 'IfcDuctSegment', 'IfcPipeSegment', 'IfcCableCarrierSegment', 'IfcAirTerminal'],
    checkType: 'hasAssetTag',
  },
  {
    id: 'IDS_LOD500_VERIFIED',
    name: 'As-Built Tolerance Verified ≤ 15mm (LOD 500)',
    specification: 'LOD 500 Field Verification QA',
    enabled: false,
    severity: 'Warning',
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcFooting', 'IfcPile', 'IfcWall', 'IfcCurtainWall', 'IfcRoof', 'IfcStair', 'IfcDuctSegment', 'IfcPipeSegment', 'IfcCableCarrierSegment', 'IfcAirTerminal'],
    checkType: 'asBuiltVerified',
  },
];

export function runIdsValidation(
  elements: BimElement[],
  rules: BimValidationRule[],
  clashes: BimClash[]
): BimValidationResult[] {
  const elementMap = new Map(elements.map((e) => [e.id, e]));
  const criticalClashElemIds = new Set<string>();
  clashes.forEach((c) => {
    if (c.severity === 'Critical') {
      criticalClashElemIds.add(c.elementAId);
      criticalClashElemIds.add(c.elementBId);
    }
  });

  return rules.map((rule) => {
    if (!rule.enabled) {
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        specification: rule.specification,
        severity: rule.severity,
        checkedCount: 0,
        passedCount: 0,
        failedElementIds: [],
        status: 'SKIP',
        message: 'Rule disabled.',
      };
    }

    if (rule.checkType === 'noCriticalClashes') {
      const failed = Array.from(criticalClashElemIds);
      const ok = failed.length === 0;
      return {
        ruleId: rule.id,
        ruleName: rule.name,
        specification: rule.specification,
        severity: rule.severity,
        checkedCount: elements.length,
        passedCount: Math.max(0, elements.length - failed.length),
        failedElementIds: failed,
        status: ok ? 'PASS' : 'FAIL',
        message: ok ? 'No critical hard clashes detected.' : `${failed.length} element(s) involved in critical clash(es).`,
      };
    }

    const targets = rule.appliesTo === 'ALL'
      ? elements
      : elements.filter((e) => rule.appliesTo.includes(e.category));

    const failed: string[] = [];
    for (const el of targets) {
      let ok = true;
      switch (rule.checkType) {
        case 'hasGlobalId':
          ok = typeof el.globalId === 'string' && el.globalId.length === 22;
          break;
        case 'hasMaterial':
          ok = Boolean(el.materialName && el.materialName.trim().length > 0);
          break;
        case 'storeyAssigned':
          ok = Boolean(el.storeyId && el.storeyId.trim().length > 0);
          break;
        case 'hasLoadBearingFlag':
          ok = typeof el.loadBearing === 'boolean';
          break;
        case 'hasFireRating':
          ok = Boolean(el.fireRating && el.fireRating.trim().length > 0);
          break;
        case 'hasPositiveVolume':
          ok = (el.quantities.volumeM3 ?? 0) > 1e-6;
          break;
        case 'designRatioOk':
          ok = el.designStatus !== 'Fail' && (el.designRatio === undefined || el.designRatio <= 1.0);
          break;
        case 'hostedOpeningValid': {
          const wall = el.hostedInWallId ? elementMap.get(el.hostedInWallId) : undefined;
          if (!wall || !wall.wallStart || !wall.wallEnd) {
            ok = false;
          } else {
            const wLen = Math.hypot(wall.wallEnd.x - wall.wallStart.x, wall.wallEnd.z - wall.wallStart.z);
            const u = el.openingUCenter ?? 0;
            const halfW = (el.openingWidth ?? 1) * 0.5;
            const v0 = el.openingVBottom ?? 0;
            const hOp = el.openingHeight ?? 1;
            ok = u - halfW >= -0.01 && u + halfW <= wLen + 0.01 && v0 + hOp <= (wall.wallHeight ?? 3.2) + 0.01;
          }
          break;
        }
        case 'stairBlondelOk': {
          const ps = el.propertySets.find((p) => p.name === 'Pset_StairCommon');
          const bVal = Number(ps?.properties.BlondelRule2RPlusT ?? 610);
          ok = bVal >= 550 && bVal <= 680;
          break;
        }
        case 'spaceDaylightOk': {
          const floorArea = el.quantities.areaM2 ?? 0;
          if (floorArea <= 0) { ok = true; break; }
          const winArea = elements
            .filter((x) => {
              if (x.category !== 'IfcWindow' && x.category !== 'IfcCurtainWall') return false;
              if (Math.abs(x.storeyElevation - el.storeyElevation) >= 0.5) return false;
              const pad = 1.0;
              return (
                x.centroid.x >= el.bbox.min.x - pad &&
                x.centroid.x <= el.bbox.max.x + pad &&
                x.centroid.z >= el.bbox.min.z - pad &&
                x.centroid.z <= el.bbox.max.z + pad
              );
            })
            .reduce((s, x) => s + (x.quantities.areaM2 ?? 0), 0);
          ok = winArea / floorArea >= 0.1;
          break;
        }
        case 'hasPhase':
          ok = Boolean(el.phase && el.phaseOrder);
          break;
        case 'hasFabricationMark':
          ok = Boolean(el.fabrication?.mark);
          break;
        case 'hasAssetTag':
          ok = Boolean(el.asBuilt?.assetTag && el.asBuilt?.rfidCode);
          break;
        case 'asBuiltVerified':
          ok = Boolean(el.asBuilt && el.asBuilt.inspectionStatus === 'Verified' && el.asBuilt.deviationMm <= 15);
          break;
      }
      if (!ok) failed.push(el.id);
    }

    return {
      ruleId: rule.id,
      ruleName: rule.name,
      specification: rule.specification,
      severity: rule.severity,
      checkedCount: targets.length,
      passedCount: targets.length - failed.length,
      failedElementIds: failed,
      status: failed.length === 0 ? 'PASS' : 'FAIL',
      message:
        targets.length === 0
          ? 'No applicable elements in model.'
          : failed.length === 0
            ? `All ${targets.length} element(s) passed.`
            : `${failed.length} of ${targets.length} element(s) failed.`,
    };
  });
}

let issueSeqCounter = 0;

export function createIssueFromClash(clash: BimClash): BimIssue {
  issueSeqCounter++;
  const uniq = `${Date.now().toString(36).slice(-4)}_${issueSeqCounter.toString(36)}`.toUpperCase();
  return {
    id: `ISS_${uniq}`,
    guid: generateIfcGlobalId(`ISSUE:${clash.id}:${Date.now()}:${issueSeqCounter}`),
    title: `${clash.severity} Clash: ${clash.pairLabel} (${clash.penetrationDepthMm}mm)`,
    description: `${clash.elementAName} intersects ${clash.elementBName} with ${clash.penetrationDepthMm} mm overlap (${clash.overlapVolumeM3} m³).`,
    status: 'Open',
    priority: clash.severity === 'Critical' ? 'Critical' : clash.severity === 'Major' ? 'High' : 'Normal',
    type: 'Clash',
    assignedTo: 'BIM Coordinator',
    createdAt: new Date().toISOString().split('T')[0],
    elementIds: [clash.elementAId, clash.elementBId],
    viewpoint: {
      position: {
        x: clash.midpoint.x + 5,
        y: clash.midpoint.y + 4,
        z: clash.midpoint.z + 5,
      },
      target: { ...clash.midpoint },
    },
  };
}

export function exportIssuesToBcfJson(issues: BimIssue[], projectName: string): string {
  return JSON.stringify(
    {
      format: 'BCF-JSON',
      version: '3.0-compatible',
      project: projectName,
      exportedAt: new Date().toISOString(),
      topics: issues.map((iss) => ({
        guid: iss.guid,
        topic_id: iss.id,
        topic_type: iss.type,
        topic_status: iss.status,
        priority: iss.priority,
        title: iss.title,
        description: iss.description,
        assigned_to: iss.assignedTo,
        creation_date: iss.createdAt,
        reference_links: iss.elementIds,
        viewpoints: iss.viewpoint
          ? [
              {
                perspective_camera: {
                  camera_view_point: iss.viewpoint.position,
                  camera_target: iss.viewpoint.target,
                },
              },
            ]
          : [],
      })),
    },
    null,
    2
  );
}

/**
 * Builds a category × category clash count matrix (Navisworks-style matrix view).
 */
export function buildClashMatrix(clashes: BimClash[]): BimClashMatrix {
  const catSet = new Set<BimCategory>();
  const counts: Record<string, Record<string, number>> = {};
  for (const c of clashes) {
    if (c.status === 'Resolved' || c.status === 'Approved') continue;
    catSet.add(c.elementACategory);
    catSet.add(c.elementBCategory);
    counts[c.elementACategory] = counts[c.elementACategory] || {};
    counts[c.elementBCategory] = counts[c.elementBCategory] || {};
    counts[c.elementACategory][c.elementBCategory] = (counts[c.elementACategory][c.elementBCategory] || 0) + 1;
    if (c.elementACategory !== c.elementBCategory) {
      counts[c.elementBCategory][c.elementACategory] = (counts[c.elementBCategory][c.elementACategory] || 0) + 1;
    }
  }
  return { categories: Array.from(catSet).sort(), counts };
}

/**
 * Captures a lightweight baseline revision snapshot for model comparison / diff.
 */
export function takeRevisionSnapshot(model: BimModel, label: string): BimRevisionSnapshot {
  const elements: BimRevisionSnapshot['elements'] = {};
  for (const el of model.elements) {
    const vol = el.quantities.volumeM3 ?? 0;
    const hash = `${el.name}|${el.materialName}|${vol.toFixed(3)}|${el.bbox.min.x.toFixed(2)},${el.bbox.min.y.toFixed(2)},${el.bbox.min.z.toFixed(2)}|${el.bbox.max.x.toFixed(2)},${el.bbox.max.y.toFixed(2)},${el.bbox.max.z.toFixed(2)}`;
    elements[el.id] = { name: el.name, category: el.category, volumeM3: vol, hash };
  }
  return {
    label,
    timestamp: new Date().toISOString(),
    totalCostINR: model.stats.totalEstimatedCostINR,
    totalCarbonKgCO2e: model.stats.totalEmbodiedCarbonKgCO2e,
    totalConcreteM3: model.stats.totalConcreteM3,
    totalSteelKg: model.stats.totalSteelKg,
    elements,
  };
}

/**
 * Computes added, removed, and modified elements + KPI deltas against a baseline snapshot.
 */
export function diffBimModels(baseline: BimRevisionSnapshot, current: BimModel): BimDiffResult {
  const addedIds: string[] = [];
  const removedIds: string[] = [];
  const modifiedIds: string[] = [];
  const addedNames: string[] = [];
  const removedNames: string[] = [];
  const modifiedNames: string[] = [];

  for (const el of current.elements) {
    const prev = baseline.elements[el.id];
    const vol = el.quantities.volumeM3 ?? 0;
    const hash = `${el.name}|${el.materialName}|${vol.toFixed(3)}|${el.bbox.min.x.toFixed(2)},${el.bbox.min.y.toFixed(2)},${el.bbox.min.z.toFixed(2)}|${el.bbox.max.x.toFixed(2)},${el.bbox.max.y.toFixed(2)},${el.bbox.max.z.toFixed(2)}`;
    if (!prev) {
      addedIds.push(el.id);
      addedNames.push(el.name);
    } else if (prev.hash !== hash) {
      modifiedIds.push(el.id);
      modifiedNames.push(el.name);
    }
  }
  for (const [id, prev] of Object.entries(baseline.elements)) {
    if (!current.elementMap.has(id)) {
      removedIds.push(id);
      removedNames.push(prev.name);
    }
  }

  return {
    baselineLabel: baseline.label,
    addedIds,
    removedIds,
    modifiedIds,
    addedNames,
    removedNames,
    modifiedNames,
    deltaCostINR: Math.round(current.stats.totalEstimatedCostINR - baseline.totalCostINR),
    deltaCarbonKgCO2e: Number((current.stats.totalEmbodiedCarbonKgCO2e - baseline.totalCarbonKgCO2e).toFixed(1)),
    deltaConcreteM3: Number((current.stats.totalConcreteM3 - baseline.totalConcreteM3).toFixed(2)),
    deltaSteelKg: Number((current.stats.totalSteelKg - baseline.totalSteelKg).toFixed(1)),
  };
}
