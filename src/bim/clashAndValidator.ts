import type {
  Aabb3,
  BimClash,
  BimElement,
  BimIssue,
  BimValidationResult,
  BimValidationRule,
} from './types';
import { generateIfcGlobalId } from './modelBuilder';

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

      // Skip connected structural beam/column/brace joints by default (handled by connection detailing)
      if (
        !includeStruct &&
        a.discipline === 'Structural' &&
        b.discipline === 'Structural' &&
        (a.category === 'IfcBeam' || a.category === 'IfcColumn' || a.category === 'IfcMember' || a.category === 'IfcSlab') &&
        (b.category === 'IfcBeam' || b.category === 'IfcColumn' || b.category === 'IfcMember' || b.category === 'IfcSlab')
      ) {
        continue;
      }

      // Skip column <-> footing / pile direct contact at y=0 base (expected bearing)
      if (
        (a.category === 'IfcColumn' && (b.category === 'IfcFooting' || b.category === 'IfcPile')) ||
        ((a.category === 'IfcFooting' || a.category === 'IfcPile') && b.category === 'IfcColumn')
      ) {
        const col = a.category === 'IfcColumn' ? a : b;
        const ftg = a.category === 'IfcFooting' || a.category === 'IfcPile' ? a : b;
        if (Math.abs(col.bbox.min.y - ftg.bbox.max.y) < 0.05) continue;
      }

      const ov = boxOverlap(a.bbox, b.bbox, clearanceM);
      if (!ov) continue;

      const minPen = Math.min(ov.dx, ov.dy, ov.dz);
      if (minPen < tolM) continue;

      // Ignore wall-slab resting flush contact (small vertical seat overlap)
      if (
        ((a.category === 'IfcWall' || a.category === 'IfcCurtainWall') && b.category === 'IfcSlab') ||
        ((b.category === 'IfcWall' || b.category === 'IfcCurtainWall') && a.category === 'IfcSlab')
      ) {
        if (ov.dy < 0.25 && minPen === ov.dy) continue;
      }

      const penMm = Math.round(minPen * 1000);
      const vol = ov.dx * ov.dy * ov.dz;
      const isClearance = clearanceM > 0 && boxOverlap(a.bbox, b.bbox, 0) === null;
      const severity: BimClash['severity'] =
        isClearance ? 'Minor' : penMm >= 100 ? 'Critical' : penMm >= 40 ? 'Major' : 'Minor';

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
    appliesTo: ['IfcColumn', 'IfcBeam', 'IfcMember', 'IfcSlab', 'IfcFooting', 'IfcPile', 'IfcRoof', 'IfcStair', 'IfcWall', 'IfcCurtainWall'],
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

export function createIssueFromClash(clash: BimClash): BimIssue {
  return {
    id: `ISS_${Date.now().toString(36).slice(-5).toUpperCase()}`,
    guid: generateIfcGlobalId(`ISSUE:${clash.id}:${Date.now()}`),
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
