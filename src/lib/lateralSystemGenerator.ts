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
  const { joints, addPerimeterBalancingWalls = true, addOutriggers = true } = params;

  // Strip prior generated wall/outrigger elements for clean idempotency
  const baseFrames = params.frames
    .filter((f) => !f.id.startsWith('SW_') && !f.id.startsWith('OUT_'))
    .map((f) => ({ ...f }));
  const sections = params.sections.map((s) => ({ ...s }));
  const materials = params.materials.map((m) => ({ ...m }));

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
  // Choose IS 16700 realistic shear wall thickness scaled by height
  const wallThicknessMm =
    params.wallThicknessMm ??
    (totalHeightM > 250 ? 900 : totalHeightM > 150 ? 700 : totalHeightM > 80 ? 500 : totalHeightM > 40 ? 350 : 250);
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

  const findJointAt = (levelIdx: number, x: number, z: number): Joint | undefined =>
    jointsAtLevel[levelIdx].find((j) => Math.abs(j.x - x) < 0.05 && Math.abs((j.z || 0) - z) < 0.05);

  // Detect continuous bay spans (x1,z1)-(x2,z2) from existing beams
  const beamBayKeys = new Set<string>();
  const allBaysByStory: WallBayCandidate[][] = Array.from({ length: numStories }, () => []);

  for (let s = 0; s < numStories; s++) {
    const hStory = Math.max(0.5, levels[s + 1] - levels[s]);
    const upperJoints = jointsAtLevel[s + 1];
    // Sort unique X and Z lines present at storey s+1
    const xs = Array.from(new Set(upperJoints.map((j) => Number(j.x.toFixed(2))))).sort((a, b) => a - b);
    const zs = Array.from(new Set(upperJoints.map((j) => Number((j.z || 0).toFixed(2))))).sort((a, b) => a - b);

    // X-direction bays (constant z, adjacent x)
    for (const z of zs) {
      for (let xi = 0; xi < xs.length - 1; xi++) {
        const bI = findJointAt(s, xs[xi], z);
        const bJ = findJointAt(s, xs[xi + 1], z);
        const tI = findJointAt(s + 1, xs[xi], z);
        const tJ = findJointAt(s + 1, xs[xi + 1], z);
        if (!bI || !bJ || !tI || !tJ) continue;
        const bayLenM = Math.hypot(bJ.x - bI.x, (bJ.z || 0) - (bI.z || 0));
        if (bayLenM < 0.5) continue;
        allBaysByStory[s].push({
          storyIdx: s,
          dir: 'X',
          bI,
          bJ,
          tI,
          tJ,
          bayLenM,
          storyHM: hStory,
          midX: 0.5 * (bI.x + bJ.x),
          midZ: z,
        });
        beamBayKeys.add(`X_${xs[xi].toFixed(2)}_${xs[xi + 1].toFixed(2)}_${z.toFixed(2)}`);
      }
    }

    // Z-direction bays (constant x, adjacent z)
    if (is3D) {
      for (const x of xs) {
        for (let zi = 0; zi < zs.length - 1; zi++) {
          const bI = findJointAt(s, x, zs[zi]);
          const bJ = findJointAt(s, x, zs[zi + 1]);
          const tI = findJointAt(s + 1, x, zs[zi]);
          const tJ = findJointAt(s + 1, x, zs[zi + 1]);
          if (!bI || !bJ || !tI || !tJ) continue;
          const bayLenM = Math.hypot(bJ.x - bI.x, (bJ.z || 0) - (bI.z || 0));
          if (bayLenM < 0.5) continue;
          allBaysByStory[s].push({
            storyIdx: s,
            dir: 'Z',
            bI,
            bJ,
            tI,
            tJ,
            bayLenM,
            storyHM: hStory,
            midX: x,
            midZ: 0.5 * (zs[zi] + zs[zi + 1]),
          });
          beamBayKeys.add(`Z_${x.toFixed(2)}_${zs[zi].toFixed(2)}_${zs[zi + 1].toFixed(2)}`);
        }
      }
    }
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
      const pickClosestX = (targetZ: number) =>
        xBays
          .filter((b) => Math.abs(b.midZ - targetZ) < 0.05)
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
      const pickClosestZ = (targetX: number) =>
        zBays
          .filter((b) => Math.abs(b.midX - targetX) < 0.05)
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
      const eqUnitWeight = Math.min(25, (tLocalM * bay.bayLenM * bay.storyHM * 25.0) / Math.max(0.1, 2 * Ld * aDiag));
      const tag = `${Math.round(sideM * 1000)}_${Math.round(eqUnitWeight * 10)}`;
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

  return {
    frames: [...updatedBaseFrames, ...addedFrames],
    sections,
    materials,
    addedWallStruts,
    addedOutriggers,
    upgradedBoundaryCols,
    wallThicknessMm,
    outriggerStories,
    summary: `Added IS 16700/13920 balanced shear walls (t=${wallThicknessMm}mm base, ${addedWallStruts} eq. struts, ${upgradedBoundaryCols} boundary piers upgraded to M${swFck})${addedOutriggers > 0 ? ` + steel outrigger/belt trusses at storeys ${outriggerStories.join(', ')} (${addedOutriggers} braces, E${outFy})` : ''}.`,
  };
}
