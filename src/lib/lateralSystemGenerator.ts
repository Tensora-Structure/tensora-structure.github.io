import { Frame, Joint, Material, Section } from '../types';

export interface LateralSystemResult {
  frames: Frame[];
  sections: Section[];
  materials: Material[];
  addedWallStruts: number;
  addedOutriggers: number;
  upgradedBoundaryCols: number;
  wallThicknessMm: number;
  outriggerStories: number[];
  summary: string;
}

export interface ShearWallPanelInfo {
  key: string;
  storyTag: string;
  dir: 'X' | 'Z';
  bI: Joint;
  bJ: Joint;
  tI: Joint;
  tJ: Joint;
  thicknessMm: number;
  thicknessM: number;
  frameIds: [string, string];
  sectionId: string;
}

/**
 * Reconstructs solid RCC shear-wall panels from paired Smith & Coull equivalent
 * diagonal solver struts (`SW_{story}_{dir}_{idx}_A` & `_B`) so Canvas, BIM 3D,
 * and IFC4 exports render true solid concrete shear walls rather than steel-like X-braces.
 */
export function groupShearWallPanels(
  frames: Frame[],
  joints: Joint[],
  sections: Section[]
): { panels: ShearWallPanelInfo[]; frameIds: Set<string> } {
  const jointById = new Map(joints.map((j) => [j.id, j]));
  const secById = new Map(sections.map((s) => [s.id, s]));
  const pairs = new Map<string, { a?: Frame; b?: Frame }>();

  for (const f of frames) {
    if (!f.id.startsWith('SW_')) continue;
    const m = f.id.match(/^(SW_([^_]+)_([XZ])_\d+)_([AB])$/);
    if (!m) continue;
    const key = m[1];
    const slot = pairs.get(key) || {};
    if (m[4] === 'A') slot.a = f;
    else slot.b = f;
    pairs.set(key, slot);
  }

  const panels: ShearWallPanelInfo[] = [];
  const frameIds = new Set<string>();

  for (const [key, pair] of pairs.entries()) {
    if (!pair.a || !pair.b) continue;
    const pts = [
      jointById.get(pair.a.nodeI),
      jointById.get(pair.a.nodeJ),
      jointById.get(pair.b.nodeI),
      jointById.get(pair.b.nodeJ),
    ].filter((j): j is Joint => Boolean(j));
    if (pts.length < 4) continue;
    const unique = Array.from(new Map(pts.map((j) => [j.id, j])).values());
    if (unique.length !== 4) continue;

    // Split cleanly into 2 lower (bI, bJ) and 2 upper (tI, tJ) corner joints ordered along the wall axis
    const byY = [...unique].sort((u, v) => u.y - v.y);
    const bot = byY.slice(0, 2);
    const top = byY.slice(2, 4);
    const dir: 'X' | 'Z' = key.includes('_Z_') ? 'Z' : 'X';
    const order = (u: Joint, v: Joint) =>
      dir === 'Z' ? (u.z || 0) - (v.z || 0) : u.x - v.x;
    bot.sort(order);
    top.sort(order);

    const sec = secById.get(pair.a.sectionId);
    const tMatch = sec?.name.match(/t\s*=\s*(\d+(?:\.\d+)?)\s*mm/i);
    const thicknessMm = tMatch ? Math.round(parseFloat(tMatch[1])) : 250;
    panels.push({
      key,
      storyTag: key.split('_')[1] || '1',
      dir,
      bI: bot[0],
      bJ: bot[1],
      tI: top[0],
      tJ: top[1],
      thicknessMm,
      thicknessM: Math.max(0.15, thicknessMm / 1000),
      frameIds: [pair.a.id, pair.b.id],
      sectionId: pair.a.sectionId,
    });
    frameIds.add(pair.a.id);
    frameIds.add(pair.b.id);
  }

  return { panels, frameIds };
}

/**
 * IS 16700:2017 / IS 13920:2016 Cl. 10 / Smith & Coull Equivalent Shear-Wall Core & Outrigger Generator.
 *
 * Adds:
 * 1) Balanced RCC shear-wall bays (modeled as exact shear-equivalent pinned X-diagonals
 *    with A_d = t_w * L_d^3 / (4*(1+nu)*B*H) and exact matched wall self-weight unitWeight,
 *    plus upgraded boundary-element piers per IS 13920 Cl. 10.4).
 * 2) Steel outrigger & belt trusses (IS 800 / IS 2062 E350) at ~H/3, ~2H/3, and roof cap
 *    for tall buildings (>= 12 storeys) to engage outer columns, slash drift, and control torsion.
 *
 * Idempotent: removes prior `SW_` / `OUT_` auto-generated braces before inserting fresh ones.
 */
export function generateLateralCoreAndOutriggers(params: {
  joints: Joint[];
  frames: Frame[];
  sections: Section[];
  materials: Material[];
  wallThicknessMm?: number;
  addPerimeterBalancingWalls?: boolean;
  addOutriggers?: boolean;
}): LateralSystemResult {
  const { joints, addPerimeterBalancingWalls = true } = params;

  // Strip prior generated wall/outrigger elements for clean idempotency
  const baseFrames = params.frames
    .filter((f) => !f.id.startsWith('SW_') && !f.id.startsWith('OUT_'))
    .map((f) => ({ ...f }));
  const sections = params.sections.map((s) => ({ ...s }));
  const materials = params.materials.map((m) => ({ ...m }));

  // Detect dominant framing material so RCC structures strictly prefer shear walls over steel braces
  const secByIdCheck = new Map(sections.map((s) => [s.id, s]));
  const matByIdCheck = new Map(materials.map((m) => [m.id, m]));
  let rccCount = 0;
  let steelCount = 0;
  for (const f of baseFrames) {
    const s = secByIdCheck.get(f.sectionId);
    const m = s ? matByIdCheck.get(s.materialId) : undefined;
    if (m?.type === 'Steel') steelCount++;
    else if (m?.type === 'Concrete') rccCount++;
  }
  const isSteelDominant = steelCount > rccCount;

  const levels = Array.from(new Set(joints.map((j) => Number(j.y.toFixed(2))))).sort((a, b) => a - b);
  if (levels.length < 2) {
    return {
      frames: baseFrames,
      sections,
      materials,
      addedWallStruts: 0,
      addedOutriggers: 0,
      upgradedBoundaryCols: 0,
      wallThicknessMm: 0,
      outriggerStories: [],
      summary: 'Need at least 2 storey levels to generate shear walls or outriggers.',
    };
  }

  const totalHeightM = levels[levels.length - 1] - levels[0];
  const numStories = levels.length - 1;
  // In RCC practice (IS 13920 Cl. 10 / IS 16700), solid shear walls come BEFORE braces:
  // steel outriggers/belt trusses default ON only for steel frames >=12S or supertall hybrid >=20S (H>=65m).
  const addOutriggers =
    params.addOutriggers !== undefined
      ? params.addOutriggers
      : isSteelDominant
        ? numStories >= 12
        : numStories >= 20 && totalHeightM >= 65;
  // Choose IS 16700 realistic shear wall thickness scaled by height
  const wallThicknessMm =
    params.wallThicknessMm ??
    (totalHeightM > 250 ? 1100 : totalHeightM > 200 ? 900 : totalHeightM > 150 ? 750 : totalHeightM > 80 ? 500 : totalHeightM > 40 ? 350 : 250);
  const tWallM = wallThicknessMm / 1000;

  const is3D = new Set(joints.map((j) => Number((j.z || 0).toFixed(2)))).size > 1;
  const jointById = new Map(joints.map((j) => [j.id, j]));

  // Map storey index -> joints at that elevation
  const jointsAtLevel: Joint[][] = levels.map((elev) =>
    joints.filter((j) => Math.abs(j.y - elev) < 0.05)
  );

  // Map each horizontal grid bay (pair of existing beam endpoints) on every storey
  interface WallBayCandidate {
    storyIdx: number; // 0-based (connects level storyIdx -> storyIdx+1)
    dir: 'X' | 'Z';
    bI: Joint;
    bJ: Joint;
    tI: Joint;
    tJ: Joint;
    bayLenM: number;
    storyHM: number;
    midX: number;
    midZ: number;
  }

  // Map each horizontal frame bay directly from Beam/Column connectivity so both orthogonal
  // AND skewed/non-orthogonal/radial/arbitrary irregular buildings receive balanced cores & outriggers.
  const allBaysByStory: WallBayCandidate[][] = Array.from({ length: numStories }, () => []);
  const levelIdxOf = (y: number): number => {
    for (let i = 0; i < levels.length; i++) {
      if (Math.abs(levels[i] - y) < 0.05) return i;
    }
    return -1;
  };
  const colDownMap = new Map<string, Joint>(); // upperJointId -> lowerJoint at level s-1
  for (const f of baseFrames) {
    if (f.type !== 'Column') continue;
    const nI = jointById.get(f.nodeI);
    const nJ = jointById.get(f.nodeJ);
    if (!nI || !nJ) continue;
    const li = levelIdxOf(nI.y);
    const lj = levelIdxOf(nJ.y);
    if (li >= 0 && lj === li + 1) colDownMap.set(nJ.id, nI);
    else if (lj >= 0 && li === lj + 1) colDownMap.set(nI.id, nJ);
  }

  for (const f of baseFrames) {
    if (f.type !== 'Beam') continue;
    const tI = jointById.get(f.nodeI);
    const tJ = jointById.get(f.nodeJ);
    if (!tI || !tJ) continue;
    const li = levelIdxOf(tI.y);
    const lj = levelIdxOf(tJ.y);
    if (li < 1 || li !== lj) continue;
    const s = li - 1;
    const bI = colDownMap.get(tI.id);
    const bJ = colDownMap.get(tJ.id);
    if (!bI || !bJ) continue;
    const dx = tJ.x - tI.x;
    const dz = (tJ.z || 0) - (tI.z || 0);
    const bayLenM = Math.hypot(dx, dz);
    if (bayLenM < 0.5) continue;
    const dir: 'X' | 'Z' = !is3D || Math.abs(dx) >= Math.abs(dz) ? 'X' : 'Z';
    const hStory = Math.max(0.5, levels[s + 1] - levels[s]);
    allBaysByStory[s].push({
      storyIdx: s,
      dir,
      bI,
      bJ,
      tI,
      tJ,
      bayLenM,
      storyHM: hStory,
      midX: 0.5 * (tI.x + tJ.x),
      midZ: 0.5 * ((tI.z || 0) + (tJ.z || 0)),
    });
  }

  // Pick shear-wall bays on every storey (continuous core + outer balancing walls for torsion control!)
  const topJoints = jointsAtLevel[numStories];
  const topMinX = Math.min(...topJoints.map((j) => j.x));
  const topMaxX = Math.max(...topJoints.map((j) => j.x));
  const topMinZ = Math.min(...topJoints.map((j) => j.z || 0));
  const topMaxZ = Math.max(...topJoints.map((j) => j.z || 0));
  const topCx = 0.5 * (topMinX + topMaxX);
  const topCz = 0.5 * (topMinZ + topMaxZ);

  const selectedWallBay = (s: number): WallBayCandidate[] => {
    const bays = allBaysByStory[s];
    const picked: WallBayCandidate[] = [];
    const seen = new Set<string>();
    const addBay = (b: WallBayCandidate | undefined) => {
      if (!b) return;
      const key = `${b.dir}_${b.bI.id}_${b.bJ.id}`;
      if (!seen.has(key)) {
        seen.add(key);
        picked.push(b);
      }
    };

    const xBays = bays.filter((b) => b.dir === 'X');
    const zBays = bays.filter((b) => b.dir === 'Z');

    // Perimeter balanced X-walls (front and back faces) to maximize torsional inertia J_rz!
    if (xBays.length > 0) {
      const zMin = Math.min(...xBays.map((b) => b.midZ));
      const zMax = Math.max(...xBays.map((b) => b.midZ));
      const zBand = Math.max(0.05, (zMax - zMin) * 0.25);
      const pickClosestX = (targetZ: number) =>
        xBays
          .filter((b) => Math.abs(b.midZ - targetZ) <= zBand)
          .sort((a, b) => Math.abs(a.midX - topCx) - Math.abs(b.midX - topCx))[0];
      if (addPerimeterBalancingWalls && Math.abs(zMax - zMin) > 0.5) {
        addBay(pickClosestX(zMin));
        addBay(pickClosestX(zMax));
      } else {
        addBay(xBays.sort((a, b) => Math.hypot(a.midX - topCx, a.midZ - topCz) - Math.hypot(b.midX - topCx, b.midZ - topCz))[0]);
      }
    }

    // Perimeter balanced Z-walls (left and right faces) to eliminate asymmetric torsion!
    if (zBays.length > 0) {
      const xMin = Math.min(...zBays.map((b) => b.midX));
      const xMax = Math.max(...zBays.map((b) => b.midX));
      const xBand = Math.max(0.05, (xMax - xMin) * 0.25);
      const pickClosestZ = (targetX: number) =>
        zBays
          .filter((b) => Math.abs(b.midX - targetX) <= xBand)
          .sort((a, b) => Math.abs(a.midZ - topCz) - Math.abs(b.midZ - topCz))[0];
      if (addPerimeterBalancingWalls && Math.abs(xMax - xMin) > 0.5) {
        addBay(pickClosestZ(xMin));
        addBay(pickClosestZ(xMax));
      } else {
        addBay(zBays.sort((a, b) => Math.hypot(a.midX - topCx, a.midZ - topCz) - Math.hypot(b.midX - topCx, b.midZ - topCz))[0]);
      }
    }

    return picked;
  };

  // Ensure HSC concrete material (IS 16700 / IS 10262) for shear walls & boundary elements
  const swFck = totalHeightM > 200 ? 80 : totalHeightM > 100 ? 60 : 40;
  const getOrCreateMat = (id: string, name: string, type: 'Concrete' | 'Steel', f: number, E: number, unitWeight: number, fu?: number): Material => {
    const existing = materials.find((m) => m.id === id);
    if (existing) return existing;
    const mat: Material = { id, name, type, E, unitWeight, f_yield_or_c: f, fu, poissonRatio: type === 'Steel' ? 0.3 : 0.2 };
    materials.push(mat);
    return mat;
  };

  const swWallMatBase = (eqUnitWeight: number, tag: string) =>
    getOrCreateMat(
      `M_SW_${tag}`,
      `M${swFck} Shear Wall Eq. (IS 13920 / IS 16700)`,
      'Concrete',
      swFck,
      Number((5 * Math.sqrt(swFck)).toFixed(2)),
      Number(eqUnitWeight.toFixed(2))
    );

  const boundaryMat = getOrCreateMat(
    `M_SW_COL_M${swFck}`,
    `M${swFck} Wall Boundary Concrete (IS 13920)`,
    'Concrete',
    swFck,
    Number((5 * Math.sqrt(swFck)).toFixed(2)),
    25.0
  );

  // Heavy structural steel for outriggers & belt trusses (IS 2062 E350 / E410)
  const outFy = totalHeightM > 200 ? 410 : 350;
  const outMat = getOrCreateMat(
    `M_OUT_E${outFy}`,
    `IS 2062 E${outFy} Outrigger Steel`,
    'Steel',
    outFy,
    200,
    78.5,
    outFy >= 410 ? 540 : 490
  );

  const outSecId = totalHeightM > 200 ? 'S_OUT_BOX600' : 'S_OUT_BOX400';
  if (!sections.some((s) => s.id === outSecId)) {
    const dim = totalHeightM > 200 ? 0.6 : 0.4;
    const thk = totalHeightM > 200 ? 0.04 : 0.025;
    sections.push({
      id: outSecId,
      name: `Outrigger BOX ${Math.round(dim * 1000)}x${Math.round(thk * 1000)} (IS 800)`,
      materialId: outMat.id,
      shape: 'HollowRect',
      width: dim,
      depth: dim,
      wallThickness: thk,
      isWelded: true,
      catalogSource: 'IS 800 Welded',
    });
  }

  // Track boundary columns to ensure IS 13920 Cl. 10.4 / IS 16700 flexural couple stiffness
  const boundaryColIds = new Set<string>();
  const addedFrames: Frame[] = [];
  let addedWallStruts = 0;

  // Grade wall thickness slightly down in upper third for realism
  const swSectionCache = new Map<string, string>();
  const nuConc = 0.2;

  for (let s = 0; s < numStories; s++) {
    const tLocalM = s < numStories * 0.4 ? tWallM : s < numStories * 0.75 ? tWallM * 0.8 : tWallM * 0.65;
    const picked = selectedWallBay(s);
    for (let bi = 0; bi < picked.length; bi++) {
      const bay = picked[bi];
      const Ld = Math.hypot(bay.bayLenM, bay.storyHM);
      // Exact Smith & Coull equivalent X-brace area matching solid wall panel shear stiffness G*t*B/H
      const aDiag = (tLocalM * Math.pow(Ld, 3)) / (4 * (1 + nuConc) * bay.bayLenM * bay.storyHM);
      const sideM = Math.sqrt(Math.max(0.04, aDiag));
      // Preserve exact physical shear-wall self-weight (t_w * B * H * 25 kN/m³) split over 2 diagonals
      const eqUnitWeight = (tLocalM * bay.bayLenM * bay.storyHM * 25.0) / Math.max(0.1, 2 * Ld * aDiag);
      const tag = `${Math.round(sideM * 1000)}_${Math.round(tLocalM * 1000)}_${Math.round(eqUnitWeight * 10)}_M${Math.round(swFck)}`;
      let secId = swSectionCache.get(tag);
      if (!secId) {
        const wMat = swWallMatBase(eqUnitWeight, tag);
        secId = `S_SW_${tag}`;
        if (!sections.some((sec) => sec.id === secId)) {
          sections.push({
            id: secId,
            name: `RC Shear Wall Eq. t=${Math.round(tLocalM * 1000)}mm (IS 13920)`,
            materialId: wMat.id,
            shape: 'Rectangular',
            width: Number(sideM.toFixed(3)),
            depth: Number(sideM.toFixed(3)),
          });
        }
        swSectionCache.set(tag, secId);
      }

      const releases = { m2I: true, m3I: true, m2J: true, m3J: true };
      addedFrames.push({
        id: `SW_${s + 1}_${bay.dir}_${bi}_A`,
        nodeI: bay.bI.id,
        nodeJ: bay.tJ.id,
        type: 'Brace',
        sectionId: secId,
        loads: [],
        releases,
      });
      addedFrames.push({
        id: `SW_${s + 1}_${bay.dir}_${bi}_B`,
        nodeI: bay.bJ.id,
        nodeJ: bay.tI.id,
        type: 'Brace',
        sectionId: secId,
        loads: [],
        releases,
      });
      addedWallStruts += 2;

      // Mark end columns as wall boundary elements
      for (const col of baseFrames) {
        if (col.type !== 'Column') continue;
        const ni = col.nodeI;
        const nj = col.nodeJ;
        const hitsI = (ni === bay.bI.id && nj === bay.tI.id) || (ni === bay.tI.id && nj === bay.bI.id);
        const hitsJ = (ni === bay.bJ.id && nj === bay.tJ.id) || (ni === bay.tJ.id && nj === bay.bJ.id);
        if (hitsI || hitsJ) boundaryColIds.add(col.id);
      }
    }
  }

  // Upgrade boundary elements to minimum IS 16700/13920 pier size (lower 40% >= 1800mm if supertall > 200m)
  let upgradedBoundaryCols = 0;
  const colTargetDim = (elevM: number): number => {
    if (totalHeightM > 200) return elevM < totalHeightM * 0.4 ? 1.8 : elevM < totalHeightM * 0.75 ? 1.4 : 1.0;
    if (totalHeightM > 100) return elevM < totalHeightM * 0.4 ? 1.2 : 0.9;
    if (totalHeightM > 50) return 0.75;
    return 0.5;
  };
  const pierSecCache = new Map<number, string>();
  const updatedBaseFrames = baseFrames.map((f) => {
    if (!boundaryColIds.has(f.id)) return f;
    const curSec = sections.find((sec) => sec.id === f.sectionId);
    const nI = jointById.get(f.nodeI);
    const nJ = jointById.get(f.nodeJ);
    const elev = Math.min(nI?.y ?? 0, nJ?.y ?? 0);
    const reqDim = colTargetDim(elev);
    if (curSec && Math.min(curSec.width, curSec.depth) >= reqDim - 0.01) return f;
    const dimMm = Math.round(reqDim * 1000);
    let secId = pierSecCache.get(dimMm);
    if (!secId) {
      secId = `S_SW_PIER_${dimMm}_M${swFck}`;
      if (!sections.some((sec) => sec.id === secId)) {
        sections.push({
          id: secId,
          name: `RC Boundary Pier ${dimMm}x${dimMm} (M${swFck})`,
          materialId: boundaryMat.id,
          shape: 'Rectangular',
          width: reqDim,
          depth: reqDim,
        });
      }
      pierSecCache.set(dimMm, secId);
    }
    upgradedBoundaryCols++;
    return { ...f, sectionId: secId };
  });

  // Outrigger & belt trusses (IS 16700:2017) at ~H/3, ~2H/3, and roof cap for tall buildings >= 12 storeys
  const outriggerStories: number[] = [];
  let addedOutriggers = 0;
  if (addOutriggers && numStories >= 12) {
    const candidates =
      totalHeightM > 200
        ? [Math.round(numStories * 0.30), Math.round(numStories * 0.62), numStories - 1]
        : [Math.round(numStories * 0.50), numStories - 1];
    const uniqueOutStories = Array.from(new Set(candidates.filter((st) => st >= 1 && st < numStories)));
    for (const s of uniqueOutStories) {
      const bays = allBaysByStory[s];
      if (bays.length === 0) continue;
      outriggerStories.push(s + 1);
      const releases = { m2I: true, m3I: true, m2J: true, m3J: true };
      bays.forEach((bay, bi) => {
        const hasWallStrut = addedFrames.some(
          (af) =>
            af.id.startsWith('SW_') &&
            ((af.nodeI === bay.bI.id && af.nodeJ === bay.tJ.id) ||
              (af.nodeI === bay.bJ.id && af.nodeJ === bay.tI.id) ||
              (af.nodeI === bay.tJ.id && af.nodeJ === bay.bI.id) ||
              (af.nodeI === bay.tI.id && af.nodeJ === bay.bJ.id))
        );
        if (hasWallStrut) return;
        addedFrames.push({
          id: `OUT_${s + 1}_${bay.dir}_${bi}_A`,
          nodeI: bay.bI.id,
          nodeJ: bay.tJ.id,
          type: 'Brace',
          sectionId: outSecId,
          loads: [],
          releases,
        });
        addedFrames.push({
          id: `OUT_${s + 1}_${bay.dir}_${bi}_B`,
          nodeI: bay.bJ.id,
          nodeJ: bay.tI.id,
          type: 'Brace',
          sectionId: outSecId,
          loads: [],
          releases,
        });
        addedOutriggers += 2;
      });
    }
  }

  const wallPanelCount = Math.round(addedWallStruts / 2);
  return {
    frames: [...updatedBaseFrames, ...addedFrames],
    sections,
    materials,
    addedWallStruts,
    addedOutriggers,
    upgradedBoundaryCols,
    wallThicknessMm,
    outriggerStories,
    summary: `Added IS 13920/16700 balanced RCC shear walls (t=${wallThicknessMm}mm base, ${wallPanelCount} solid shear-wall panel${wallPanelCount === 1 ? '' : 's'}, ${upgradedBoundaryCols} boundary piers upgraded to M${swFck})${addedOutriggers > 0 ? ` + optional steel outrigger/belt trusses at storeys ${outriggerStories.join(', ')} (${addedOutriggers} braces, E${outFy})` : ' — pure RCC shear walls (no steel braces added)'}.`,
  };
}
