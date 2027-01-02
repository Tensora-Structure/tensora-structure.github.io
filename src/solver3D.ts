import {
  AnalysisResults,
  ConcreteCode,
  DesignSafetyFactors,
  Frame,
  FrameDesignResult,
  FrameForcesResult,
  FrameLoad,
  FrameStationResult,
  Joint,
  JointDisplacementResult,
  JointReactionResult,
  LoadCase,
  LoadCombination,
  Material,
  ModalResult,
  RCDesignSpecs,
  Section,
  SingleCaseResult,
  Slab,
  SolverOptions,
  SteelCode,
  StoryDriftRow,
  TallBuildingCodeSummary,
} from './types';
import { checkFrameCapacity, getSectionProperties3D } from './lib/designEngine';

interface LocalMemberAxes {
  L: number;
  R: number[][]; // 3x3 rotation matrix [ex; ey; ez]
}

function computeMemberAxes(nodeI: Joint, nodeJ: Joint, rollAngleDeg: number = 0): LocalMemberAxes | null {
  const dx = nodeJ.x - nodeI.x;
  const dy = nodeJ.y - nodeI.y;
  const dz = (nodeJ.z || 0) - (nodeI.z || 0);
  const L = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (L < 1e-6) return null;

  const ex = [dx / L, dy / L, dz / L];
  let ey: number[];
  let ez: number[];

  const horizLen = Math.hypot(dx, dz);
  if (horizLen < 1e-6 * L) {
    const cy = dy >= 0 ? 1 : -1;
    ey = [-cy, 0, 0];
    ez = [0, 0, 1];
  } else {
    const crossZ = [-ex[2], 0, ex[0]];
    const normZ = Math.hypot(crossZ[0], crossZ[2]);
    ez = [crossZ[0] / normZ, 0, crossZ[2] / normZ];
    ey = [
      ez[1] * ex[2] - ez[2] * ex[1],
      ez[2] * ex[0] - ez[0] * ex[2],
      ez[0] * ex[1] - ez[1] * ex[0],
    ];
  }

  // Apply local roll angle (beta angle) around longitudinal axis ex
  if (Math.abs(rollAngleDeg) > 1e-6) {
    const rad = (rollAngleDeg * Math.PI) / 180;
    const c = Math.cos(rad);
    const s = Math.sin(rad);
    const eyRot = [
      ey[0] * c + ez[0] * s,
      ey[1] * c + ez[1] * s,
      ey[2] * c + ez[2] * s,
    ];
    const ezRot = [
      -ey[0] * s + ez[0] * c,
      -ey[1] * s + ez[1] * c,
      -ey[2] * s + ez[2] * c,
    ];
    ey = eyRot;
    ez = ezRot;
  }

  return { L, R: [ex, ey, ez] };
}

function buildLocalStiffness12(
  A: number,
  Iz: number,
  Iy: number,
  J: number,
  E: number,
  G: number,
  L: number
): number[][] {
  const k = Array.from({ length: 12 }, () => Array(12).fill(0));
  const AE_L = (A * E) / L;
  const GJ_L = (G * J) / L;

  const EIz = E * Iz;
  const az1 = (12 * EIz) / (L * L * L);
  const az2 = (6 * EIz) / (L * L);
  const az3 = (4 * EIz) / L;
  const az4 = (2 * EIz) / L;

  const EIy = E * Iy;
  const ay1 = (12 * EIy) / (L * L * L);
  const ay2 = (6 * EIy) / (L * L);
  const ay3 = (4 * EIy) / L;
  const ay4 = (2 * EIy) / L;

  // Axial (0, 6)
  k[0][0] = AE_L; k[0][6] = -AE_L;
  k[6][0] = -AE_L; k[6][6] = AE_L;

  // Torsion (3, 9)
  k[3][3] = GJ_L; k[3][9] = -GJ_L;
  k[9][3] = -GJ_L; k[9][9] = GJ_L;

  // Bending in x'-y' plane (1: uy_i, 5: rz_i, 7: uy_j, 11: rz_j)
  k[1][1] = az1;  k[1][5] = az2;   k[1][7] = -az1; k[1][11] = az2;
  k[5][1] = az2;  k[5][5] = az3;   k[5][7] = -az2; k[5][11] = az4;
  k[7][1] = -az1; k[7][5] = -az2;  k[7][7] = az1;  k[7][11] = -az2;
  k[11][1] = az2; k[11][5] = az4;  k[11][7] = -az2; k[11][11] = az3;

  // Bending in x'-z' plane (2: uz_i, 4: ry_i, 8: uz_j, 10: ry_j)
  k[2][2] = ay1;   k[2][4] = -ay2;  k[2][8] = -ay1;  k[2][10] = -ay2;
  k[4][2] = -ay2;  k[4][4] = ay3;   k[4][8] = ay2;   k[4][10] = ay4;
  k[8][2] = -ay1;  k[8][4] = ay2;   k[8][8] = ay1;   k[8][10] = ay2;
  k[10][2] = -ay2; k[10][4] = ay4;  k[10][8] = ay2;  k[10][10] = ay3;

  return k;
}

function buildGeometricStiffness12(P_tension: number, L: number): number[][] {
  const kg = Array.from({ length: 12 }, () => Array(12).fill(0));
  const c1 = (6 * P_tension) / (5 * L);
  const c2 = P_tension / 10;
  const c3 = (2 * P_tension * L) / 15;
  const c4 = -(P_tension * L) / 30;

  kg[1][1] = c1;  kg[1][5] = c2;   kg[1][7] = -c1; kg[1][11] = c2;
  kg[5][1] = c2;  kg[5][5] = c3;   kg[5][7] = -c2; kg[5][11] = c4;
  kg[7][1] = -c1; kg[7][5] = -c2;  kg[7][7] = c1;  kg[7][11] = -c2;
  kg[11][1] = c2; kg[11][5] = c4;  kg[11][7] = -c2; kg[11][11] = c3;

  kg[2][2] = c1;   kg[2][4] = -c2;  kg[2][8] = -c1;  kg[2][10] = -c2;
  kg[4][2] = -c2;  kg[4][4] = c3;   kg[4][8] = c2;   kg[4][10] = c4;
  kg[8][2] = -c1;  kg[8][4] = c2;   kg[8][8] = c1;   kg[8][10] = c2;
  kg[10][2] = -c2; kg[10][4] = c4;  kg[10][8] = c2;  kg[10][10] = c3;

  return kg;
}

function getReleasedDofIndices(frame: Frame): number[] {
  const r = frame.releases;
  if (!r) return [];
  const rel: number[] = [];
  if (r.m2I) rel.push(4);
  if (r.m3I) rel.push(5);
  if (r.m2J) rel.push(10);
  if (r.m3J) rel.push(11);
  // Release at most one torsion end if both requested so free body spin doesn't zero-pivot
  if (r.torsionI) rel.push(3);
  else if (r.torsionJ) rel.push(9);
  if (r.axial) rel.push(6);
  return rel;
}

/**
 * Exact static condensation of 12x12 local stiffness matrix & arbitrary FEF vectors for member end releases.
 */
function condenseLocalReleases(
  kRaw: number[][],
  relIndices: number[]
): {
  kEff: number[][];
  recoverDisplacements: (uLocal: number[], fFefRaw: number[]) => number[];
  condenseForceVector: (fFefRaw: number[]) => number[];
} {
  if (relIndices.length === 0) {
    return {
      kEff: kRaw,
      recoverDisplacements: (u) => u,
      condenseForceVector: (f) => f,
    };
  }

  const relSet = new Set(relIndices);
  const kept: number[] = [];
  for (let i = 0; i < 12; i++) {
    if (!relSet.has(i)) kept.push(i);
  }

  const nr = relIndices.length;
  const nk = kept.length;
  const Krr = Array.from({ length: nr }, (_, r) =>
    Array.from({ length: nr }, (_, c) => kRaw[relIndices[r]][relIndices[c]])
  );
  const KrrInv = invertSmallMatrix(Krr);
  if (!KrrInv) {
    return {
      kEff: kRaw,
      recoverDisplacements: (u) => u,
      condenseForceVector: (f) => f,
    };
  }

  // K_kr (nk x nr) and K_rk (nr x nk)
  // K_kk_eff = K_kk - K_kr * K_rr^-1 * K_rk
  const kEff = Array.from({ length: 12 }, () => Array(12).fill(0));
  // Helper M_mat = K_kr * K_rr^-1 (nk x nr)
  const M_mat = Array.from({ length: nk }, () => Array(nr).fill(0));
  for (let i = 0; i < nk; i++) {
    for (let j = 0; j < nr; j++) {
      let s = 0;
      for (let m = 0; m < nr; m++) {
        s += kRaw[kept[i]][relIndices[m]] * KrrInv[m][j];
      }
      M_mat[i][j] = s;
    }
  }

  for (let i = 0; i < nk; i++) {
    for (let j = 0; j < nk; j++) {
      let corr = 0;
      for (let m = 0; m < nr; m++) {
        corr += M_mat[i][m] * kRaw[relIndices[m]][kept[j]];
      }
      kEff[kept[i]][kept[j]] = kRaw[kept[i]][kept[j]] - corr;
    }
  }

  const condenseForceVector = (fFefRaw: number[]): number[] => {
    const out = Array(12).fill(0);
    for (let i = 0; i < nk; i++) {
      let corr = 0;
      for (let m = 0; m < nr; m++) {
        corr += M_mat[i][m] * fFefRaw[relIndices[m]];
      }
      out[kept[i]] = fFefRaw[kept[i]] - corr;
    }
    return out;
  };

  const recoverDisplacements = (uLocal: number[], fFefRaw: number[]): number[] => {
    const out = [...uLocal];
    const rhs = Array(nr).fill(0);
    for (let m = 0; m < nr; m++) {
      let sumKrkUk = 0;
      for (let j = 0; j < nk; j++) {
        sumKrkUk += kRaw[relIndices[m]][kept[j]] * uLocal[kept[j]];
      }
      rhs[m] = -(sumKrkUk + fFefRaw[relIndices[m]]);
    }
    for (let r = 0; r < nr; r++) {
      let val = 0;
      for (let m = 0; m < nr; m++) {
        val += KrrInv[r][m] * rhs[m];
      }
      out[relIndices[r]] = val;
    }
    return out;
  };

  return { kEff, recoverDisplacements, condenseForceVector };
}

function invertSmallMatrix(mat: number[][]): number[][] | null {
  const n = mat.length;
  if (n === 0) return [];
  const aug = mat.map((row, i) => [
    ...row,
    ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)),
  ]);

  for (let i = 0; i < n; i++) {
    let maxRow = i;
    let maxVal = Math.abs(aug[i][i]);
    for (let k = i + 1; k < n; k++) {
      if (Math.abs(aug[k][i]) > maxVal) {
        maxVal = Math.abs(aug[k][i]);
        maxRow = k;
      }
    }
    if (maxVal < 1e-12) return null;
    if (maxRow !== i) {
      const tmp = aug[i];
      aug[i] = aug[maxRow];
      aug[maxRow] = tmp;
    }
    const piv = aug[i][i];
    for (let j = 0; j < 2 * n; j++) aug[i][j] /= piv;
    for (let k = 0; k < n; k++) {
      if (k === i) continue;
      const f = aug[k][i];
      if (Math.abs(f) < 1e-16) continue;
      for (let j = 0; j < 2 * n; j++) aug[k][j] -= f * aug[i][j];
    }
  }
  return aug.map((row) => row.slice(n));
}

function transformMatrix12ToGlobal(kLocal: number[][], R: number[][]): number[][] {
  const kGlobal = Array.from({ length: 12 }, () => Array(12).fill(0));
  const temp = Array.from({ length: 12 }, () => Array(12).fill(0));

  for (let br = 0; br < 4; br++) {
    const rOff = br * 3;
    for (let c = 0; c < 12; c++) {
      const bc = Math.floor(c / 3);
      const lc = c % 3;
      const cOff = bc * 3;
      for (let i = 0; i < 3; i++) {
        let sum = 0;
        for (let m = 0; m < 3; m++) {
          sum += kLocal[rOff + i][cOff + m] * R[m][lc];
        }
        temp[rOff + i][c] = sum;
      }
    }
  }

  for (let r = 0; r < 12; r++) {
    const br = Math.floor(r / 3);
    const lr = r % 3;
    const rOff = br * 3;
    for (let c = 0; c < 12; c++) {
      let sum = 0;
      for (let m = 0; m < 3; m++) {
        sum += R[m][lr] * temp[rOff + m][c];
      }
      kGlobal[r][c] = sum;
    }
  }

  return kGlobal;
}

function transformVec12ToLocal(vGlobal: number[], R: number[][]): number[] {
  const out = Array(12).fill(0);
  for (let b = 0; b < 4; b++) {
    const off = b * 3;
    for (let i = 0; i < 3; i++) {
      out[off + i] = R[i][0] * vGlobal[off] + R[i][1] * vGlobal[off + 1] + R[i][2] * vGlobal[off + 2];
    }
  }
  return out;
}

function transformVec12ToGlobal(vLocal: number[], R: number[][]): number[] {
  const out = Array(12).fill(0);
  for (let b = 0; b < 4; b++) {
    const off = b * 3;
    for (let i = 0; i < 3; i++) {
      out[off + i] = R[0][i] * vLocal[off] + R[1][i] * vLocal[off + 1] + R[2][i] * vLocal[off + 2];
    }
  }
  return out;
}

function projectLoadToLocal(
  direction: FrameLoad['direction'],
  value: number,
  R: number[][]
): { wx: number; wy: number; wz: number } {
  if (direction === 'LocalY') {
    return { wx: 0, wy: -value, wz: 0 };
  }
  if (direction === 'LocalZ') {
    return { wx: 0, wy: 0, wz: value };
  }
  let gx = 0, gy = 0, gz = 0;
  if (direction === 'GlobalY') gy = -value;
  else if (direction === 'GlobalX') gx = value;
  else if (direction === 'GlobalZ') gz = value;

  return {
    wx: R[0][0] * gx + R[0][1] * gy + R[0][2] * gz,
    wy: R[1][0] * gx + R[1][1] * gy + R[1][2] * gz,
    wz: R[2][0] * gx + R[2][1] * gy + R[2][2] * gz,
  };
}

/**
 * Distributes slab area loads (and slab self-weight if enabled in LoadCase)
 * to perimeter beam elements using IS 456 Cl. 24.5 tributary area distribution.
 */
function distributeSlabLoadsToFrames(
  joints: Joint[],
  frames: Frame[],
  slabs: Slab[],
  sections: Section[],
  materials: Material[],
  loadCases: LoadCase[]
): { loadsMap: Record<string, FrameLoad[]>; slabSupportedFrameIds: Set<string> } {
  const map: Record<string, FrameLoad[]> = {};
  const slabSupportedFrameIds = new Set<string>();
  for (const f of frames) {
    map[f.id] = [...f.loads];
  }

  if (!slabs || slabs.length === 0) return { loadsMap: map, slabSupportedFrameIds };

  const jointById = new Map(joints.map((j) => [j.id, j]));

  for (const slab of slabs) {
    const slabJoints = slab.nodeIds.map((id) => jointById.get(id)).filter(Boolean) as Joint[];
    if (slabJoints.length < 3) continue;

    let area = 0;
    for (let i = 0; i < slabJoints.length; i++) {
      const j1 = slabJoints[i];
      const j2 = slabJoints[(i + 1) % slabJoints.length];
      area += j1.x * (j2.z || 0) - j2.x * (j1.z || 0);
    }
    area = Math.abs(area / 2);
    if (area <= 1e-6) continue;

    const perimeterFrames = frames.filter((f) => {
      const idxI = slab.nodeIds.indexOf(f.nodeI);
      const idxJ = slab.nodeIds.indexOf(f.nodeJ);
      if (idxI === -1 || idxJ === -1) return false;
      const diff = Math.abs(idxI - idxJ);
      return diff === 1 || diff === slab.nodeIds.length - 1;
    });
    if (perimeterFrames.length === 0) continue;

    perimeterFrames.forEach((pf) => slabSupportedFrameIds.add(pf.id));

    const frameLengths = perimeterFrames.map((f) => {
      const ji = jointById.get(f.nodeI)!;
      const jj = jointById.get(f.nodeJ)!;
      return Math.hypot(ji.x - jj.x, ji.y - jj.y, (ji.z || 0) - (jj.z || 0));
    });
    const totalLength = frameLengths.reduce((s, len) => s + len, 0);
    if (totalLength <= 1e-6) continue;

    const effectiveAreaLoads: { value: number; loadCaseId: string; id: string }[] = slab.loads.map((sl) => ({
      id: sl.id,
      value: sl.value,
      loadCaseId: sl.loadCaseId,
    }));

    const slabSection = sections.find((s) => s.id === slab.sectionId);
    const slabMat = slabSection ? materials.find((m) => m.id === slabSection.materialId) : undefined;
    if (slabSection && slabMat) {
      const slabThkM = slab.overrides?.thicknessMm ? slab.overrides.thicknessMm / 1000 : (slabSection.depth || 0.15);
      const slabWeightPerM2 = slabThkM * slabMat.unitWeight;
      for (const lc of loadCases) {
        if (Math.abs(lc.selfWeightMultiplier) > 1e-6) {
          effectiveAreaLoads.push({
            id: `SW_${lc.id}`,
            value: slabWeightPerM2 * lc.selfWeightMultiplier,
            loadCaseId: lc.id,
          });
        }
      }
    }

    const isFourEdgeRect = (() => {
      if (perimeterFrames.length !== 4) return false;
      const sorted = [...frameLengths].sort((a, b) => a - b);
      const sMin = sorted[0];
      const lMax = sorted[3];
      if (sMin <= 1e-4) return false;
      const oppPairsMatch =
        Math.abs(sorted[1] - sMin) <= 0.05 * lMax &&
        Math.abs(sorted[3] - sorted[2]) <= 0.05 * lMax;
      const areaMatches = Math.abs(sMin * lMax - area) / area < 0.05;
      return oppPairsMatch && areaMatches;
    })();
    let shortLen = 0;
    let longLen = 0;
    if (isFourEdgeRect) {
      shortLen = Math.min(...frameLengths);
      longLen = Math.max(...frameLengths);
    }

    for (const sLoad of effectiveAreaLoads) {
      const q = sLoad.value;
      if (Math.abs(q) < 1e-9) continue;

      if (isFourEdgeRect && shortLen > 1e-4) {
        const r = longLen / shortLen;
        const isOneWay = r > 2.0;

        perimeterFrames.forEach((pf, idx) => {
          const len = frameLengths[idx];
          const isShortEdge = Math.abs(len - shortLen) < Math.abs(len - longLen) && Math.abs(shortLen - longLen) > 1e-3;
          let wPerM = 0;

          if (Math.abs(shortLen - longLen) <= 1e-3) {
            wPerM = (q * shortLen) / 4;
          } else if (isOneWay) {
            wPerM = isShortEdge ? 0 : (q * shortLen) / 2;
          } else {
            wPerM = isShortEdge
              ? (q * shortLen) / 4
              : (q * shortLen * 0.5) * (1 - shortLen / (2 * longLen));
          }

          if (Math.abs(wPerM) > 1e-9) {
            map[pf.id].push({
              id: `SlabEq_${slab.id}_${sLoad.id}`,
              type: 'UDL',
              direction: 'GlobalY',
              value: wPerM,
              loadCaseId: sLoad.loadCaseId,
            });
          }
        });
      } else {
        const totalForce = area * q;
        const forcePerMeter = totalForce / totalLength;
        for (const pf of perimeterFrames) {
          map[pf.id].push({
            id: `SlabEq_${slab.id}_${sLoad.id}`,
            type: 'UDL',
            direction: 'GlobalY',
            value: forcePerMeter,
            loadCaseId: sLoad.loadCaseId,
          });
        }
      }
    }
  }

  return { loadsMap: map, slabSupportedFrameIds };
}

interface SkylinePattern {
  numRedDof: number;
  nActive: number;
  redToActive: Int32Array;
  activeToRed: Int32Array;
  oldToNew: Int32Array;
  newToOld: Int32Array;
  topRow: Int32Array;
  colStart: Int32Array;
  nnz: number;
}

interface SkylineFactor {
  pattern: SkylinePattern;
  val: Float64Array;
  scale: Float64Array;
}

const MAX_SKYLINE_NNZ = 60_000_000; // ~480 MB Float64Array safety cap

function computeMemberProjectedDofs(
  dofs: number[],
  diagMap: DiaphragmConstraintMap,
  redToActive: Int32Array
): number[] {
  const seen = new Set<number>();
  if (!diagMap.active) {
    for (let i = 0; i < dofs.length; i++) {
      const a = redToActive[dofs[i]];
      if (a >= 0) seen.add(a);
    }
  } else {
    for (let i = 0; i < dofs.length; i++) {
      const terms = diagMap.fullToReduced[dofs[i]];
      for (let t = 0; t < terms.length; t++) {
        const a = redToActive[terms[t].idx];
        if (a >= 0) seen.add(a);
      }
    }
  }
  return Array.from(seen);
}

/**
 * Builds an upper-triangular column-profile (skyline) sparsity pattern with
 * Reverse Cuthill-McKee (RCM) bandwidth reduction over active reduced DOFs.
 */
function buildSkylinePattern(
  diagMap: DiaphragmConstraintMap,
  reducedLocked: boolean[],
  zeroLockMask: boolean[] | null,
  memberList: MemberAssemblyData[]
): SkylinePattern | null {
  const numRedDof = diagMap.reducedDofCount;
  const redToActive = new Int32Array(numRedDof).fill(-1);
  let nActive = 0;
  for (let r = 0; r < numRedDof; r++) {
    if (!reducedLocked[r] && !(zeroLockMask && zeroLockMask[r])) {
      redToActive[r] = nActive++;
    }
  }
  const activeToRed = new Int32Array(nActive);
  for (let r = 0; r < numRedDof; r++) {
    const a = redToActive[r];
    if (a >= 0) activeToRed[a] = r;
  }

  if (nActive === 0) {
    return {
      numRedDof,
      nActive: 0,
      redToActive,
      activeToRed,
      oldToNew: new Int32Array(0),
      newToOld: new Int32Array(0),
      topRow: new Int32Array(0),
      colStart: new Int32Array(1),
      nnz: 0,
    };
  }

  const adj: Set<number>[] = Array.from({ length: nActive }, () => new Set<number>());
  const memActiveDofs: number[][] = new Array(memberList.length);
  for (let mIdx = 0; mIdx < memberList.length; mIdx++) {
    const uList = computeMemberProjectedDofs(memberList[mIdx].dofs, diagMap, redToActive);
    memActiveDofs[mIdx] = uList;
    for (let i = 0; i < uList.length; i++) {
      const ui = uList[i];
      for (let j = i + 1; j < uList.length; j++) {
        const uj = uList[j];
        adj[ui].add(uj);
        adj[uj].add(ui);
      }
    }
  }

  // Reverse Cuthill-McKee ordering
  const degree = new Int32Array(nActive);
  const adjArr: number[][] = new Array(nActive);
  for (let i = 0; i < nActive; i++) {
    const arr = Array.from(adj[i]);
    degree[i] = arr.length;
    adjArr[i] = arr;
  }
  for (let i = 0; i < nActive; i++) {
    adjArr[i].sort((a, b) => degree[a] - degree[b] || a - b);
  }

  const visited = new Uint8Array(nActive);
  const cmOrder = new Int32Array(nActive);
  let cmPos = 0;
  const queue = new Int32Array(nActive);

  while (cmPos < nActive) {
    let start = -1;
    let minDeg = Infinity;
    for (let i = 0; i < nActive; i++) {
      if (!visited[i] && degree[i] < minDeg) {
        minDeg = degree[i];
        start = i;
      }
    }
    if (start < 0) break;
    let qHead = 0;
    let qTail = 0;
    visited[start] = 1;
    queue[qTail++] = start;
    while (qHead < qTail) {
      const u = queue[qHead++];
      cmOrder[cmPos++] = u;
      const nbrs = adjArr[u];
      for (let k = 0; k < nbrs.length; k++) {
        const v = nbrs[k];
        if (!visited[v]) {
          visited[v] = 1;
          queue[qTail++] = v;
        }
      }
    }
  }

  const newToOld = new Int32Array(nActive);
  const oldToNew = new Int32Array(nActive);
  for (let k = 0; k < nActive; k++) {
    const oldIdx = cmOrder[nActive - 1 - k];
    newToOld[k] = oldIdx;
    oldToNew[oldIdx] = k;
  }

  const topRow = new Int32Array(nActive);
  for (let j = 0; j < nActive; j++) topRow[j] = j;
  for (let mIdx = 0; mIdx < memActiveDofs.length; mIdx++) {
    const uList = memActiveDofs[mIdx];
    if (uList.length === 0) continue;
    let minNew = nActive;
    for (let i = 0; i < uList.length; i++) {
      const p = oldToNew[uList[i]];
      if (p < minNew) minNew = p;
    }
    for (let i = 0; i < uList.length; i++) {
      const p = oldToNew[uList[i]];
      if (minNew < topRow[p]) topRow[p] = minNew;
    }
  }

  const colStart = new Int32Array(nActive + 1);
  let running = 0;
  for (let j = 0; j < nActive; j++) {
    colStart[j] = running;
    running += j - topRow[j] + 1;
    if (running > MAX_SKYLINE_NNZ) return null;
  }
  colStart[nActive] = running;

  return {
    numRedDof,
    nActive,
    redToActive,
    activeToRed,
    oldToNew,
    newToOld,
    topRow,
    colStart,
    nnz: running,
  };
}

/**
 * Assembles member stiffness matrices directly into the symmetric skyline Float64Array,
 * applies Jacobi diagonal scaling, and runs exact Cholesky R^T R factorization.
 * By Sylvester's law of inertia, any non-positive pivot guarantees singularity or buckling.
 */
function assembleAndFactorSkyline(
  pattern: SkylinePattern,
  diagMap: DiaphragmConstraintMap,
  memberList: MemberAssemblyData[],
  memberKgList: (number[][] | null)[] | null
): { factor: SkylineFactor | null; reason?: 'buckled' | 'singular' } {
  const { nActive, redToActive, oldToNew, topRow, colStart, nnz } = pattern;
  if (nActive === 0) {
    return { factor: { pattern, val: new Float64Array(0), scale: new Float64Array(0) } };
  }

  const val = new Float64Array(nnz);
  const diagOrig = new Float64Array(nActive);

  for (let mIdx = 0; mIdx < memberList.length; mIdx++) {
    const mem = memberList[mIdx];
    const kEl = mem.kGlobal;
    const kg = memberKgList ? memberKgList[mIdx] : null;
    const dofs = mem.dofs;

    if (!diagMap.active) {
      const mapped = new Int32Array(12);
      for (let i = 0; i < 12; i++) {
        const a = redToActive[dofs[i]];
        mapped[i] = a >= 0 ? oldToNew[a] : -1;
      }
      for (let r = 0; r < 12; r++) {
        const pr = mapped[r];
        if (pr < 0) continue;
        const kr = kEl[r];
        const kgr = kg ? kg[r] : null;
        for (let c = 0; c < 12; c++) {
          const pc = mapped[c];
          if (pc < 0 || pr > pc) continue;
          const v = kgr ? kr[c] + kgr[c] : kr[c];
          if (pr === pc) diagOrig[pr] += v;
          val[colStart[pc] + (pr - topRow[pc])] += v;
        }
      }
    } else {
      const termLists: { pr: number; coeff: number }[][] = new Array(12);
      for (let i = 0; i < 12; i++) {
        const terms = diagMap.fullToReduced[dofs[i]];
        const mappedTerms: { pr: number; coeff: number }[] = [];
        for (let t = 0; t < terms.length; t++) {
          const a = redToActive[terms[t].idx];
          if (a >= 0) mappedTerms.push({ pr: oldToNew[a], coeff: terms[t].coeff });
        }
        termLists[i] = mappedTerms;
      }
      for (let r = 0; r < 12; r++) {
        const tiList = termLists[r];
        if (tiList.length === 0) continue;
        const kr = kEl[r];
        const kgr = kg ? kg[r] : null;
        for (let c = 0; c < 12; c++) {
          const tjList = termLists[c];
          if (tjList.length === 0) continue;
          const kij = kgr ? kr[c] + kgr[c] : kr[c];
          if (kij === 0) continue;
          for (let ti = 0; ti < tiList.length; ti++) {
            const pti = tiList[ti];
            for (let tj = 0; tj < tjList.length; tj++) {
              const ptj = tjList[tj];
              if (pti.pr > ptj.pr) continue;
              const v = pti.coeff * kij * ptj.coeff;
              if (pti.pr === ptj.pr) diagOrig[pti.pr] += v;
              val[colStart[ptj.pr] + (pti.pr - topRow[ptj.pr])] += v;
            }
          }
        }
      }
    }
  }

  const scale = new Float64Array(nActive);
  for (let j = 0; j < nActive; j++) {
    const dj = diagOrig[j];
    if (!Number.isFinite(dj) || dj <= 1e-12) {
      return { factor: null, reason: dj <= 0 ? 'buckled' : 'singular' };
    }
    scale[j] = 1.0 / Math.sqrt(dj);
  }

  for (let j = 0; j < nActive; j++) {
    const tj = topRow[j];
    const csJ = colStart[j];
    const sj = scale[j];
    const height = j - tj;
    for (let m = 0; m <= height; m++) {
      val[csJ + m] *= scale[tj + m] * sj;
    }
  }

  for (let j = 0; j < nActive; j++) {
    const tj = topRow[j];
    const csJ = colStart[j];
    const height = j - tj;
    for (let i = tj; i < j; i++) {
      const ti = topRow[i];
      const csI = colStart[i];
      const ks = ti > tj ? ti : tj;
      let sum = val[csJ + (i - tj)];
      const offI = csI + (ks - ti);
      const offJ = csJ + (ks - tj);
      const cnt = i - ks;
      for (let m = 0; m < cnt; m++) {
        sum -= val[offI + m] * val[offJ + m];
      }
      val[csJ + (i - tj)] = sum / val[csI + (i - ti)];
    }
    let diagSum = val[csJ + height];
    for (let m = 0; m < height; m++) {
      const rv = val[csJ + m];
      diagSum -= rv * rv;
    }
    if (!Number.isFinite(diagSum) || diagSum <= 1e-13) {
      return { factor: null, reason: diagSum <= 0 ? 'buckled' : 'singular' };
    }
    val[csJ + height] = Math.sqrt(diagSum);
  }

  return { factor: { pattern, val, scale } };
}

function solveSkylineRHS(
  factor: SkylineFactor,
  diagMap: DiaphragmConstraintMap,
  F_full: number[]
): number[] | null {
  const { pattern, val, scale } = factor;
  const { numRedDof, nActive, redToActive, activeToRed, oldToNew, newToOld, topRow, colStart } = pattern;
  if (nActive === 0) return expandDisplacementFromReduced(Array(numRedDof).fill(0), diagMap);

  const b = new Float64Array(nActive);
  const numDof = F_full.length;
  if (!diagMap.active) {
    for (let d = 0; d < numDof; d++) {
      const fv = F_full[d];
      if (fv === 0) continue;
      const a = redToActive[d];
      if (a >= 0) b[oldToNew[a]] = fv;
    }
  } else {
    for (let d = 0; d < numDof; d++) {
      const fv = F_full[d];
      if (fv === 0) continue;
      const terms = diagMap.fullToReduced[d];
      for (let t = 0; t < terms.length; t++) {
        const a = redToActive[terms[t].idx];
        if (a >= 0) b[oldToNew[a]] += terms[t].coeff * fv;
      }
    }
  }

  for (let j = 0; j < nActive; j++) b[j] *= scale[j];

  // Forward substitution: R^T * y = b
  for (let j = 0; j < nActive; j++) {
    const tj = topRow[j];
    const csJ = colStart[j];
    const height = j - tj;
    let sum = b[j];
    for (let m = 0; m < height; m++) sum -= val[csJ + m] * b[tj + m];
    b[j] = sum / val[csJ + height];
  }

  // Back substitution: R * x = y
  for (let j = nActive - 1; j >= 0; j--) {
    const tj = topRow[j];
    const csJ = colStart[j];
    const height = j - tj;
    const xj = b[j] / val[csJ + height];
    b[j] = xj;
    for (let m = 0; m < height; m++) b[tj + m] -= val[csJ + m] * xj;
  }

  const uRed = Array(numRedDof).fill(0);
  for (let j = 0; j < nActive; j++) {
    const xVal = b[j] * scale[j];
    if (!Number.isFinite(xVal)) return null;
    uRed[activeToRed[newToOld[j]]] = xVal;
  }
  return expandDisplacementFromReduced(uRed, diagMap);
}

function computeReducedElasticDiagonal(
  diagMap: DiaphragmConstraintMap,
  memberList: MemberAssemblyData[]
): Float64Array {
  const redDiag = new Float64Array(diagMap.reducedDofCount);
  for (let mIdx = 0; mIdx < memberList.length; mIdx++) {
    const mem = memberList[mIdx];
    const kEl = mem.kGlobal;
    const dofs = mem.dofs;
    if (!diagMap.active) {
      for (let r = 0; r < 12; r++) redDiag[dofs[r]] += kEl[r][r];
    } else {
      for (let r = 0; r < 12; r++) {
        const tiList = diagMap.fullToReduced[dofs[r]];
        for (let c = 0; c < 12; c++) {
          const kij = kEl[r][c];
          if (kij === 0) continue;
          const tjList = diagMap.fullToReduced[dofs[c]];
          for (let ti = 0; ti < tiList.length; ti++) {
            const pti = tiList[ti];
            for (let tj = 0; tj < tjList.length; tj++) {
              const ptj = tjList[tj];
              if (pti.idx === ptj.idx) redDiag[pti.idx] += pti.coeff * kij * ptj.coeff;
            }
          }
        }
      }
    }
  }
  return redDiag;
}

/**
 * Symmetric Cyclic Jacobi Eigenvalue Solver for A * V = V * D.
 */
function jacobiEigenSymmetric(matInput: number[][], maxSweeps: number = 40): { eigenvalues: number[]; eigenvectors: number[][] } {
  const n = matInput.length;
  const A: number[][] = matInput.map((r) => [...r]);
  const V: number[][] = Array.from({ length: n }, (_, i) => Array.from({ length: n }, (_, j) => (i === j ? 1 : 0)));

  for (let sweep = 0; sweep < maxSweeps; sweep++) {
    let offDiagMax = 0;
    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const val = Math.abs(A[p][q]);
        if (val > offDiagMax) offDiagMax = val;
      }
    }
    if (offDiagMax < 1e-10) break;

    for (let p = 0; p < n - 1; p++) {
      for (let q = p + 1; q < n; q++) {
        const apq = A[p][q];
        if (Math.abs(apq) < 1e-12) continue;

        const tau = (A[q][q] - A[p][p]) / (2 * apq);
        const t = tau >= 0 ? 1 / (tau + Math.sqrt(1 + tau * tau)) : -1 / (-tau + Math.sqrt(1 + tau * tau));
        const c = 1 / Math.sqrt(1 + t * t);
        const s = t * c;

        const app = A[p][p];
        const aqq = A[q][q];
        A[p][p] = app - t * apq;
        A[q][q] = aqq + t * apq;
        A[p][q] = 0;
        A[q][p] = 0;

        for (let r = 0; r < n; r++) {
          if (r === p || r === q) continue;
          const arp = A[r][p];
          const arq = A[r][q];
          A[r][p] = c * arp - s * arq;
          A[p][r] = A[r][p];
          A[r][q] = s * arp + c * arq;
          A[q][r] = A[r][q];
        }

        for (let r = 0; r < n; r++) {
          const vrp = V[r][p];
          const vrq = V[r][q];
          V[r][p] = c * vrp - s * vrq;
          V[r][q] = s * vrp + c * vrq;
        }
      }
    }
  }

  return {
    eigenvalues: A.map((row, i) => row[i]),
    eigenvectors: V,
  };
}

interface MemberAssemblyData {
  frame: Frame;
  section: Section;
  material: Material;
  idxI: number;
  idxJ: number;
  axes: LocalMemberAxes;
  E: number;
  Iz: number;
  Iy: number;
  kLocalRaw: number[][];
  kLocalEff: number[][];
  kGlobal: number[][];
  dofs: number[];
  recoverDisplacements: (uLocal: number[], fFefRaw: number[]) => number[];
  condenseForceVector: (fFefRaw: number[]) => number[];
}

interface DiaphragmConstraintMap {
  active: boolean;
  reducedDofCount: number;
  // For each full DOF [0..6*numNodes-1]: list of (reducedIdx, coeff)
  fullToReduced: { idx: number; coeff: number }[][];
  diaphragms: { y: number; xm: number; zm: number; nodeIndices: number[] }[];
}

function buildDiaphragmMap(
  joints: Joint[],
  isPlanarXY: boolean,
  isPlanarZY: boolean,
  enabled: boolean
): DiaphragmConstraintMap {
  const numDof = 6 * joints.length;
  if (!enabled) {
    return {
      active: false,
      reducedDofCount: numDof,
      fullToReduced: Array.from({ length: numDof }, (_, d) => [{ idx: d, coeff: 1 }]),
      diaphragms: [],
    };
  }

  // Group free joints on each elevated story above lowest support (or min Y) with >= 2 joints
  const supY = joints.filter((j) => j.support && j.support !== 'Free').map((j) => j.y);
  const baseElevY = supY.length > 0 ? Math.min(...supY) : joints.length > 0 ? Math.min(...joints.map((j) => j.y)) : 0;
  const storyGroups = new Map<number, number[]>();
  joints.forEach((j, idx) => {
    if (j.y <= baseElevY + 0.05 || j.support !== 'Free') return;
    const key = Math.round(j.y * 20) / 20;
    if (!storyGroups.has(key)) storyGroups.set(key, []);
    storyGroups.get(key)!.push(idx);
  });

  const validStories = Array.from(storyGroups.entries()).filter(([, idxs]) => idxs.length >= 2);
  if (validStories.length === 0) {
    return {
      active: false,
      reducedDofCount: numDof,
      fullToReduced: Array.from({ length: numDof }, (_, d) => [{ idx: d, coeff: 1 }]),
      diaphragms: [],
    };
  }

  const fullToReduced: { idx: number; coeff: number }[][] = Array.from({ length: numDof }, () => []);
  const diaphragms: { y: number; xm: number; zm: number; nodeIndices: number[] }[] = [];
  const constrainedFullDofs = new Set<number>();

  let nextReduced = 0;
  // Map all unconstrained DOFs first? Let's allocate master DOFs cleanly after non-slave DOFs!
  const slaveMappings = new Map<number, { masterSlot: number; ux?: number; uz?: number; ry?: number; dzRel?: number; dxRel?: number }>();

  validStories.forEach(([yVal, nodeIndices]) => {
    let xm = 0;
    let zm = 0;
    nodeIndices.forEach((nIdx) => {
      xm += joints[nIdx].x;
      zm += joints[nIdx].z || 0;
    });
    xm /= nodeIndices.length;
    zm /= nodeIndices.length;

    const slot = diaphragms.length;
    diaphragms.push({ y: yVal, xm, zm, nodeIndices });

    nodeIndices.forEach((nIdx) => {
      const base = 6 * nIdx;
      const dx = joints[nIdx].x - xm;
      const dz = (joints[nIdx].z || 0) - zm;
      if (!isPlanarZY) {
        constrainedFullDofs.add(base); // ux
        slaveMappings.set(base, { masterSlot: slot, ux: 1, dzRel: dz });
      }
      if (!isPlanarXY) {
        constrainedFullDofs.add(base + 2); // uz
        slaveMappings.set(base + 2, { masterSlot: slot, uz: 1, dxRel: dx });
      }
      if (!isPlanarXY && !isPlanarZY) {
        constrainedFullDofs.add(base + 4); // ry
        slaveMappings.set(base + 4, { masterSlot: slot, ry: 1 });
      }
    });
  });

  // Assign indices for regular kept DOFs
  const directMap = Array(numDof).fill(-1);
  for (let d = 0; d < numDof; d++) {
    if (!constrainedFullDofs.has(d)) {
      directMap[d] = nextReduced++;
      fullToReduced[d] = [{ idx: directMap[d], coeff: 1 }];
    }
  }

  // Allocate master DOFs for each diaphragm
  const diagMasterDofs = diaphragms.map(() => {
    const uxIdx = !isPlanarZY ? nextReduced++ : -1;
    const uzIdx = !isPlanarXY ? nextReduced++ : -1;
    const ryIdx = !isPlanarXY && !isPlanarZY ? nextReduced++ : -1;
    return { uxIdx, uzIdx, ryIdx };
  });

  slaveMappings.forEach((m, fullDof) => {
    const md = diagMasterDofs[m.masterSlot];
    const terms: { idx: number; coeff: number }[] = [];
    if (m.ux && md.uxIdx >= 0) {
      terms.push({ idx: md.uxIdx, coeff: 1 });
      if (md.ryIdx >= 0 && Math.abs(m.dzRel || 0) > 1e-9) {
        terms.push({ idx: md.ryIdx, coeff: m.dzRel! });
      }
    } else if (m.uz && md.uzIdx >= 0) {
      terms.push({ idx: md.uzIdx, coeff: 1 });
      if (md.ryIdx >= 0 && Math.abs(m.dxRel || 0) > 1e-9) {
        terms.push({ idx: md.ryIdx, coeff: -m.dxRel! });
      }
    } else if (m.ry && md.ryIdx >= 0) {
      terms.push({ idx: md.ryIdx, coeff: 1 });
    }
    fullToReduced[fullDof] = terms;
  });

  return {
    active: true,
    reducedDofCount: nextReduced,
    fullToReduced,
    diaphragms,
  };
}

function expandDisplacementFromReduced(U_red: number[], diagMap: DiaphragmConstraintMap): number[] {
  if (!diagMap.active) return U_red;
  return diagMap.fullToReduced.map((terms) => {
    let val = 0;
    for (const t of terms) val += t.coeff * U_red[t.idx];
    return val;
  });
}

function computeMemberLoadVectors(
  mem: MemberAssemblyData,
  combinedLoads: { type: 'UDL' | 'Point'; dir: FrameLoad['direction']; val: number; offset: number }[]
): {
  fLocalFefRaw: number[];
  fLocalFefEff: number[];
  activeLocalLoads: { type: 'UDL' | 'Point'; wx: number; wy: number; wz: number; offset: number }[];
} {
  const L = mem.axes.L;
  const fLocalFefRaw = Array(12).fill(0);
  const activeLocalLoads: { type: 'UDL' | 'Point'; wx: number; wy: number; wz: number; offset: number }[] = [];

  for (const load of combinedLoads) {
    const { wx, wy, wz } = projectLoadToLocal(load.dir, load.val, mem.axes.R);

    if (load.type === 'UDL') {
      const Ai = (-wx * L) / 2;
      const Aj = (-wx * L) / 2;

      const Vyi = (-wy * L) / 2;
      const Mzi = (-wy * L * L) / 12;
      const Vyj = (-wy * L) / 2;
      const Mzj = (wy * L * L) / 12;

      const Vzi = (-wz * L) / 2;
      const Myi = (wz * L * L) / 12;
      const Vzj = (-wz * L) / 2;
      const Myj = (-wz * L * L) / 12;

      fLocalFefRaw[0] += Ai;  fLocalFefRaw[1] += Vyi; fLocalFefRaw[2] += Vzi;
      fLocalFefRaw[4] += Myi; fLocalFefRaw[5] += Mzi;
      fLocalFefRaw[6] += Aj;  fLocalFefRaw[7] += Vyj; fLocalFefRaw[8] += Vzj;
      fLocalFefRaw[10] += Myj; fLocalFefRaw[11] += Mzj;

      activeLocalLoads.push({ type: 'UDL', wx, wy, wz, offset: 0 });
    } else {
      const aRatio = Math.max(0, Math.min(1, load.offset));
      const a = aRatio * L;
      const b = L - a;

      const Ai = (-wx * b) / L;
      const Aj = (-wx * a) / L;

      const Vyi = (-wy * b * b * (3 * a + b)) / (L * L * L);
      const Mzi = (-wy * a * b * b) / (L * L);
      const Vyj = (-wy * a * a * (3 * b + a)) / (L * L * L);
      const Mzj = (wy * a * a * b) / (L * L);

      const Vzi = (-wz * b * b * (3 * a + b)) / (L * L * L);
      const Myi = (wz * a * b * b) / (L * L);
      const Vzj = (-wz * a * a * (3 * b + a)) / (L * L * L);
      const Myj = (-wz * a * a * b) / (L * L);

      fLocalFefRaw[0] += Ai;  fLocalFefRaw[1] += Vyi; fLocalFefRaw[2] += Vzi;
      fLocalFefRaw[4] += Myi; fLocalFefRaw[5] += Mzi;
      fLocalFefRaw[6] += Aj;  fLocalFefRaw[7] += Vyj; fLocalFefRaw[8] += Vzj;
      fLocalFefRaw[10] += Myj; fLocalFefRaw[11] += Mzj;

      activeLocalLoads.push({ type: 'Point', wx, wy, wz, offset: aRatio });
    }
  }

  return {
    fLocalFefRaw,
    fLocalFefEff: mem.condenseForceVector(fLocalFefRaw),
    activeLocalLoads,
  };
}

function evaluateMemberStations(
  mem: MemberAssemblyData,
  U: number[],
  fLocalFefRaw: number[],
  activeLocalLoads: { type: 'UDL' | 'Point'; wx: number; wy: number; wz: number; offset: number }[],
  jointsMap: Map<string, Joint>,
  jointDegrees: Map<string, number>,
  kgLocalRaw?: number[][] | null
): FrameForcesResult {
  const { frame, idxI, idxJ, axes, E, Iz, Iy, kLocalRaw, recoverDisplacements } = mem;
  const L = axes.L;
  const EIz = E * Iz;
  const EIy = E * Iy;

  const nodeI = jointsMap.get(frame.nodeI);
  const nodeJ = jointsMap.get(frame.nodeJ);
  const isFreeTipJ = (jointDegrees.get(frame.nodeJ) || 0) <= 1 && nodeJ?.support === 'Free';
  const isFreeTipI = (jointDegrees.get(frame.nodeI) || 0) <= 1 && nodeI?.support === 'Free';

  const uGlobal = [
    U[6 * idxI], U[6 * idxI + 1], U[6 * idxI + 2], U[6 * idxI + 3], U[6 * idxI + 4], U[6 * idxI + 5],
    U[6 * idxJ], U[6 * idxJ + 1], U[6 * idxJ + 2], U[6 * idxJ + 3], U[6 * idxJ + 4], U[6 * idxJ + 5],
  ];
  const uLocalKept = transformVec12ToLocal(uGlobal, axes.R);
  const relIndices = kgLocalRaw ? getReleasedDofIndices(frame) : [];
  const uLocal =
    kgLocalRaw && relIndices.length > 0
      ? condenseLocalReleases(
          kLocalRaw.map((row, r) => row.map((v, c) => v + kgLocalRaw[r][c])),
          relIndices
        ).recoverDisplacements(uLocalKept, fLocalFefRaw)
      : recoverDisplacements(uLocalKept, fLocalFefRaw);

  const fLocal = Array(12).fill(0);
  for (let r = 0; r < 12; r++) {
    let sum = fLocalFefRaw[r];
    for (let c = 0; c < 12; c++) {
      const kVal = kgLocalRaw ? kLocalRaw[r][c] + kgLocalRaw[r][c] : kLocalRaw[r][c];
      sum += kVal * uLocal[c];
    }
    fLocal[r] = sum;
  }

  const Ni = -fLocal[0];
  const Vyi = fLocal[1];
  const Vzi = fLocal[2];
  const Ti = -fLocal[3];
  const Myi = -fLocal[4];
  const Mzi = -fLocal[5];

  const numStations = 21;
  const stations: FrameStationResult[] = [];
  let maxAxial = 0;
  let minAxial = Infinity;
  let maxTension = -Infinity;
  let maxShear = 0;
  let maxShearZ = 0;
  let maxMoment = 0;
  let maxMomentY = 0;
  const maxTorsion = Math.abs(Ti);
  let maxDeflection = 0;
  let maxRelDeflection = 0;

  for (let s = 0; s < numStations; s++) {
    const x = (s / (numStations - 1)) * L;
    const xi = x / L;

    let axForce = Ni;
    let vyForce = Vyi;
    let vzForce = Vzi;
    let mzForce = Mzi + Vyi * x;
    let myForce = Myi - Vzi * x;

    for (const ld of activeLocalLoads) {
      if (ld.type === 'UDL') {
        if (x > 0) {
          axForce -= ld.wx * x;
          vyForce += ld.wy * x;
          vzForce += ld.wz * x;
          mzForce += (ld.wy * x * x) / 2;
          myForce -= (ld.wz * x * x) / 2;
        }
      } else {
        const dist = ld.offset * L;
        if (x > dist) {
          axForce -= ld.wx;
          vyForce += ld.wy;
          vzForce += ld.wz;
          mzForce += ld.wy * (x - dist);
          myForce -= ld.wz * (x - dist);
        }
      }
    }

    const h1 = 1 - 3 * xi * xi + 2 * Math.pow(xi, 3);
    const h2 = L * (xi - 2 * xi * xi + Math.pow(xi, 3));
    const h3 = 3 * xi * xi - 2 * Math.pow(xi, 3);
    const h4 = L * (-xi * xi + Math.pow(xi, 3));

    const defLocalY_nodal = h1 * uLocal[1] + h2 * uLocal[5] + h3 * uLocal[7] + h4 * uLocal[11];
    const defLocalZ_nodal = h1 * uLocal[2] - h2 * uLocal[4] + h3 * uLocal[8] - h4 * uLocal[10];

    let loadDefY = 0;
    let loadDefZ = 0;
    for (const ld of activeLocalLoads) {
      if (ld.type === 'UDL') {
        const geomFactor = x * x * Math.pow(L - x, 2);
        loadDefY += (ld.wy * geomFactor) / (24 * EIz);
        loadDefZ += (ld.wz * geomFactor) / (24 * EIy);
      } else {
        const a = ld.offset * L;
        const b = L - a;
        const shapeFactor = x < a
          ? (b * b * x * x * (3 * a * L - (3 * a + b) * x)) / (6 * Math.pow(L, 3))
          : (a * a * Math.pow(L - x, 2) * (3 * b * L - (3 * b + a) * (L - x))) / (6 * Math.pow(L, 3));
        loadDefY += (ld.wy * shapeFactor) / EIz;
        loadDefZ += (ld.wz * shapeFactor) / EIy;
      }
    }

    const defY_m = defLocalY_nodal + loadDefY;
    const defZ_m = defLocalZ_nodal + loadDefZ;
    const defY_mm = defY_m * 1000;
    const defZ_mm = defZ_m * 1000;

    let baseRelY_m: number;
    let baseRelZ_m: number;
    if (frame.type === 'Column') {
      // Inter-story relative lateral deflection perpendicular to column axis
      baseRelY_m = uLocal[1];
      baseRelZ_m = uLocal[2];
    } else if (isFreeTipJ && !isFreeTipI) {
      baseRelY_m = uLocal[1];
      baseRelZ_m = uLocal[2];
    } else if (isFreeTipI && !isFreeTipJ) {
      baseRelY_m = uLocal[7];
      baseRelZ_m = uLocal[8];
    } else {
      // Chord-relative member sag deflection between displaced ends
      baseRelY_m = uLocal[1] * (1 - xi) + uLocal[7] * xi;
      baseRelZ_m = uLocal[2] * (1 - xi) + uLocal[8] * xi;
    }
    const relDefY_mm = (defY_m - baseRelY_m) * 1000;
    const relDefZ_mm = (defZ_m - baseRelZ_m) * 1000;

    stations.push({
      x,
      axial: axForce,
      shear: vyForce,
      shearZ: vzForce,
      torsion: Ti,
      moment: mzForce,
      momentY: myForce,
      deflection: defY_mm,
      deflectionZ: defZ_mm,
      relDeflection: relDefY_mm,
      relDeflectionZ: relDefZ_mm,
    });

    maxAxial = Math.max(maxAxial, Math.abs(axForce));
    minAxial = Math.min(minAxial, axForce);
    maxTension = Math.max(maxTension, axForce);
    maxShear = Math.max(maxShear, Math.abs(vyForce));
    maxShearZ = Math.max(maxShearZ, Math.abs(vzForce));
    maxMoment = Math.max(maxMoment, Math.abs(mzForce));
    maxMomentY = Math.max(maxMomentY, Math.abs(myForce));
    maxDeflection = Math.max(maxDeflection, Math.hypot(defY_mm, defZ_mm));
    maxRelDeflection = Math.max(maxRelDeflection, Math.hypot(relDefY_mm, relDefZ_mm));
  }

  return {
    frameId: frame.id,
    stations,
    maxAxial,
    minAxial: Number.isFinite(minAxial) ? minAxial : 0,
    maxTension: Number.isFinite(maxTension) ? maxTension : 0,
    maxShear,
    maxShearZ,
    maxMoment,
    maxMomentY,
    maxTorsion,
    maxDeflection,
    maxRelDeflection,
  };
}

/**
 * Solves Julian-Lawrence / IS 800 Annex E alignment chart for non-sway (braced) frames: K in [0.5, 1.0].
 * Eliminates tan() poles by multiplying through by sin(alpha).
 */
function solveNonSwayK(GA: number, GB: number): number {
  const ga = Math.max(0.01, Math.min(100, GA));
  const gb = Math.max(0.01, Math.min(100, GB));
  const gFn = (K: number) => {
    const a = Math.PI / K;
    const s = Math.sin(a);
    const c = Math.cos(a);
    return (ga * gb * 0.25) * a * a * a * s + ((ga + gb) * 0.5) * a * (s - a * c) + 2 * (1 - c) - a * s;
  };
  let lo = 0.5005;
  let hi = 0.9995;
  if (gFn(lo) >= 0) return 0.5;
  if (gFn(hi) <= 0) return 1.0;
  for (let it = 0; it < 28; it++) {
    const mid = 0.5 * (lo + hi);
    if (gFn(mid) > 0) hi = mid;
    else lo = mid;
  }
  return Math.max(0.5, Math.min(1.0, 0.5 * (lo + hi)));
}

/**
 * Solves Julian-Lawrence / IS 800 Annex E alignment chart for sway (unbraced) frames: K >= 1.0.
 */
function solveSwayK(GA: number, GB: number): number {
  const ga = Math.max(0.01, Math.min(100, GA));
  const gb = Math.max(0.01, Math.min(100, GB));
  // Pure cantilever flagpole (fixed at one end, free/unrestrained beamless top)
  if ((ga <= 1.5 && gb >= 50) || (gb <= 1.5 && ga >= 50)) return 2.0;
  const gFn = (K: number) => {
    const a = Math.PI / K;
    const s = Math.sin(a);
    const c = Math.cos(a);
    return (ga * gb * a * a - 36) * s - 6 * (ga + gb) * a * c;
  };
  let lo = 1.0005;
  let hi = 4.0;
  if (gFn(hi) > 0) return 2.2;
  for (let it = 0; it < 28; it++) {
    const mid = 0.5 * (lo + hi);
    if (gFn(mid) > 0) lo = mid;
    else hi = mid;
  }
  return Math.max(1.0, Math.min(2.2, 0.5 * (lo + hi)));
}

/**
 * Direct Stiffness Method (DSM) story bracing & joint rotational stiffness evaluation
 * for automatic effective length factors Kz, Ky and sway/non-sway classification.
 */
function computeFrameEffectiveLengths(
  joints: Joint[],
  _frames: Frame[],
  slabs: Slab[],
  memberList: MemberAssemblyData[],
  isPlanarXY: boolean,
  isPlanarZY: boolean,
  pDeltaEnabled: boolean = false
): Map<string, {
  computedKz: number;
  computedKy: number;
  computedIsSway: boolean;
  clearLengthM: number;
  clearLengthZ: number;
  clearLengthY: number;
  endSupportDepthI: number;
  endSupportDepthJ: number;
}> {
  const result = new Map<string, {
    computedKz: number;
    computedKy: number;
    computedIsSway: boolean;
    clearLengthM: number;
    clearLengthZ: number;
    clearLengthY: number;
    endSupportDepthI: number;
    endSupportDepthJ: number;
  }>();
  const jointsMap = new Map<string, Joint>();
  for (const j of joints) jointsMap.set(j.id, j);

  const nodeMembers = new Map<string, { mem: MemberAssemblyData; isEndI: boolean }[]>();
  const horizontalLinks = new Map<string, Set<string>>();
  for (const j of joints) {
    nodeMembers.set(j.id, []);
    horizontalLinks.set(j.id, new Set<string>());
  }

  for (const mem of memberList) {
    nodeMembers.get(mem.frame.nodeI)?.push({ mem, isEndI: true });
    nodeMembers.get(mem.frame.nodeJ)?.push({ mem, isEndI: false });

    // Non-column members horizontally couple top joints (beams, rafters, purlins, girts)
    if (mem.frame.type !== 'Column') {
      horizontalLinks.get(mem.frame.nodeI)?.add(mem.frame.nodeJ);
      horizontalLinks.get(mem.frame.nodeJ)?.add(mem.frame.nodeI);
    }
  }

  // Slabs also horizontally couple perimeter corner joints on floor diaphragms
  for (const slab of slabs) {
    for (let i = 0; i < slab.nodeIds.length; i++) {
      for (let j = i + 1; j < slab.nodeIds.length; j++) {
        horizontalLinks.get(slab.nodeIds[i])?.add(slab.nodeIds[j]);
        horizontalLinks.get(slab.nodeIds[j])?.add(slab.nodeIds[i]);
      }
    }
  }

  const supportsTranslationAlong = (j: Joint, dirX: number, dirZ: number): boolean => {
    if (j.support === 'Fixed' || j.support === 'Pinned') return true;
    if (j.support === 'RollerY') {
      if (isPlanarZY) return Math.abs(dirZ) > 0.3 && Math.abs(dirX) < 0.7;
      return Math.abs(dirX) > 0.3 && Math.abs(dirZ) < 0.7;
    }
    return false;
  };

  const isPlaneBracedForColumn = (
    topJoint: Joint,
    botJoint: Joint,
    hx: number,
    hz: number
  ): boolean => {
    if (supportsTranslationAlong(topJoint, hx, hz)) return true;
    const yMin = Math.min(topJoint.y, botJoint.y);
    const yMax = Math.max(topJoint.y, botJoint.y);
    const colH = Math.max(0.2, yMax - yMin);

    // Collect top joints of diagonal braces that span this story vertically and have component along [hx, hz]
    const bracedTopNodes = new Set<string>();
    for (const mem of memberList) {
      if (mem.frame.type !== 'Brace') continue;
      const nI = jointsMap.get(mem.frame.nodeI);
      const nJ = jointsMap.get(mem.frame.nodeJ);
      if (!nI || !nJ) continue;
      const byMin = Math.min(nI.y, nJ.y);
      const byMax = Math.max(nI.y, nJ.y);
      const overlap = Math.min(yMax, byMax) - Math.max(yMin, byMin);
      if (overlap < 0.4 * colH) continue;

      const proj = Math.abs(mem.axes.R[0][0] * hx + mem.axes.R[0][2] * hz);
      if (proj < 0.15) continue;
      bracedTopNodes.add(nI.y >= nJ.y ? nI.id : nJ.id);
    }

    if (bracedTopNodes.size === 0) return false;
    if (bracedTopNodes.has(topJoint.id)) return true;

    // BFS across beams/purlins/slabs connected to topJoint
    const visited = new Set<string>([topJoint.id]);
    const queue: string[] = [topJoint.id];
    let head = 0;
    while (head < queue.length) {
      const curr = queue[head++];
      if (bracedTopNodes.has(curr)) return true;
      const neighbors = horizontalLinks.get(curr);
      if (!neighbors) continue;
      for (const nxt of neighbors) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    return false;
  };

  const computeJointG = (
    joint: Joint,
    hx: number,
    hz: number,
    isBraced: boolean,
    isConcreteCol: boolean
  ): number => {
    // IS 456 Annex E Fig 26/27: monolithic concrete footing base G ≈ 0.25 vs steel baseplate G = 1.0
    if (joint.support === 'Fixed') return isConcreteCol ? 0.25 : 1.0;
    if (joint.support === 'Pinned' || joint.support === 'RollerX' || joint.support === 'RollerY') return 10.0;

    // Moment rotation axis perpendicular to vertical buckling plane [hx, 0, hz] and global Y [0, 1, 0]
    const rotAxis: [number, number, number] = [-hz, 0, hx];
    let kcSum = 0;
    let kbSum = 0;

    const attached = nodeMembers.get(joint.id) || [];
    for (const { mem, isEndI } of attached) {
      const R = mem.axes.R;
      const ex = R[0], ey = R[1], ez = R[2];
      const L = mem.axes.L;
      const E = mem.E;

      if (mem.frame.type === 'Column') {
        // Projection of column bending EI onto plane [hx, hz]
        const weightY = ey[0] * hx + ey[2] * hz;
        const weightZ = ez[0] * hx + ez[2] * hz;
        const EI_plane = E * (mem.Iz * weightY * weightY + mem.Iy * weightZ * weightZ);
        kcSum += EI_plane / L;
      } else if (mem.frame.type === 'Beam') {
        const rel = mem.frame.releases;
        const relNearZ = isEndI ? Boolean(rel?.m3I) : Boolean(rel?.m3J);
        const relNearY = isEndI ? Boolean(rel?.m2I) : Boolean(rel?.m2J);
        const farJointId = isEndI ? mem.frame.nodeJ : mem.frame.nodeI;
        const farJoint = jointsMap.get(farJointId);
        const relFarZ = isEndI ? Boolean(rel?.m3J) : Boolean(rel?.m3I);

        const dotZ = ez[0] * rotAxis[0] + ez[2] * rotAxis[2];
        const dotY = ey[0] * rotAxis[0] + ey[2] * rotAxis[2];
        const cosPlan = Math.abs(ex[0] * hx + ex[2] * hz);
        if (cosPlan < 0.15) continue;

        let kb = 0;
        if (Math.abs(dotZ) >= Math.abs(dotY)) {
          if (!relNearZ) {
            const alpha = (farJoint?.support === 'Pinned' || farJoint?.support === 'RollerX' || farJoint?.support === 'RollerY' || relFarZ)
              ? (isBraced ? 1.5 : 0.5)
              : farJoint?.support === 'Fixed'
                ? (isBraced ? 2.0 : 0.67)
                : 1.0;
            kb = alpha * ((E * mem.Iz * dotZ * dotZ) / L);
          }
        } else {
          if (!relNearY) {
            kb = (E * mem.Iy * dotY * dotY) / L;
          }
        }
        kbSum += kb;
      }
    }

    if (kbSum <= 1e-6) return 100.0;
    return Math.max(0.05, Math.min(20.0, kcSum / kbSum));
  };

  for (const mem of memberList) {
    const L = mem.axes.L;
    if (mem.frame.type !== 'Column') {
      // Compute supporting column widths at beam end joints for face-of-support shear/moment cutoff (IS 456 Cl. 22.6)
      const getSupportColDepthAtJoint = (jId: string, exBeam: number[]): number => {
        const attached = nodeMembers.get(jId) || [];
        let maxDim = 0;
        for (const { mem: other } of attached) {
          if (other.frame.type !== 'Column') continue;
          const eyC = other.axes.R[1], ezC = other.axes.R[2];
          const d = other.section.depth || 0.30;
          const w = (other.section.shape === 'Circular' || other.section.shape === 'HollowCirc')
            ? d
            : (other.section.width || 0.23);
          const projY = Math.abs(eyC[0] * exBeam[0] + eyC[2] * exBeam[2]);
          const projZ = Math.abs(ezC[0] * exBeam[0] + ezC[2] * exBeam[2]);
          const colAlongBeam = Math.max(projY * d + projZ * w, Math.min(w, d));
          maxDim = Math.max(maxDim, colAlongBeam);
        }
        return Math.min(0.15 * L, maxDim);
      };
      const endI = getSupportColDepthAtJoint(mem.frame.nodeI, mem.axes.R[0]);
      const endJ = getSupportColDepthAtJoint(mem.frame.nodeJ, mem.axes.R[0]);
      const clearSpan = Math.max(0.70 * L, L - 0.5 * (endI + endJ));
      result.set(mem.frame.id, {
        computedKz: 1.0,
        computedKy: 1.0,
        computedIsSway: false,
        clearLengthM: clearSpan,
        clearLengthZ: clearSpan,
        clearLengthY: clearSpan,
        endSupportDepthI: endI,
        endSupportDepthJ: endJ,
      });
      continue;
    }

    const nI = jointsMap.get(mem.frame.nodeI);
    const nJ = jointsMap.get(mem.frame.nodeJ);
    if (!nI || !nJ) {
      result.set(mem.frame.id, {
        computedKz: 1.0,
        computedKy: 1.0,
        computedIsSway: false,
        clearLengthM: L,
        clearLengthZ: L,
        clearLengthY: L,
        endSupportDepthI: 0,
        endSupportDepthJ: 0,
      });
      continue;
    }
    const isConcreteCol = mem.material.type === 'Concrete';
    const topJoint = nI.y >= nJ.y ? nI : nJ;
    const botJoint = nI.y >= nJ.y ? nJ : nI;

    // Local bending about z (deflection along ey)
    const ey = mem.axes.R[1];
    const hZLen = Math.hypot(ey[0], ey[2]);
    const hZx = hZLen > 1e-4 ? ey[0] / hZLen : 1;
    const hZz = hZLen > 1e-4 ? ey[2] / hZLen : 0;

    // Local bending about y (deflection along ez)
    const ez = mem.axes.R[2];
    const hYLen = Math.hypot(ez[0], ez[2]);
    const hYx = hYLen > 1e-4 ? ez[0] / hYLen : 0;
    const hYz = hYLen > 1e-4 ? ez[2] / hYLen : 1;

    // IS 456 Cl. 25.1.3 Clear unsupported column height in each plane (subtract half deepest framing beam at top & bottom joints)
    const getClearHeightInPlane = (hx: number, hz: number): number => {
      const maxBeamDepthAt = (jointId: string): number => {
        let dMax = 0;
        const attached = nodeMembers.get(jointId) || [];
        for (const { mem: bMem } of attached) {
          if (bMem.frame.type !== 'Beam') continue;
          const cosB = Math.abs(bMem.axes.R[0][0] * hx + bMem.axes.R[0][2] * hz);
          if (cosB > 0.30) {
            dMax = Math.max(dMax, bMem.section.depth || 0);
          }
        }
        return dMax;
      };
      const topBeamDepth = maxBeamDepthAt(topJoint.id);
      const botBeamDepth = maxBeamDepthAt(botJoint.id);
      return Math.max(0.45 * L, L - 0.5 * topBeamDepth - 0.5 * botBeamDepth);
    };
    const clearLengthZ = getClearHeightInPlane(hZx, hZz);
    const clearLengthY = getClearHeightInPlane(hYx, hYz);
    const clearLengthM = Math.min(clearLengthZ, clearLengthY);

    const planeZActive = !(isPlanarXY && Math.abs(hZz) > 0.9) && !(isPlanarZY && Math.abs(hZx) > 0.9);
    const planeYActive = !(isPlanarXY && Math.abs(hYz) > 0.9) && !(isPlanarZY && Math.abs(hYx) > 0.9);

    let computedKz = 1.0;
    let isSwayZ = false;
    if (planeZActive) {
      const bracedZ = (pDeltaEnabled && isConcreteCol) || isPlaneBracedForColumn(topJoint, botJoint, hZx, hZz);
      const gaZ = computeJointG(nI, hZx, hZz, bracedZ, isConcreteCol);
      const gbZ = computeJointG(nJ, hZx, hZz, bracedZ, isConcreteCol);
      computedKz = bracedZ ? solveNonSwayK(gaZ, gbZ) : solveSwayK(gaZ, gbZ);
      isSwayZ = !bracedZ;
    }

    let computedKy = 1.0;
    let isSwayY = false;
    if (planeYActive) {
      const bracedY = (pDeltaEnabled && isConcreteCol) || isPlaneBracedForColumn(topJoint, botJoint, hYx, hYz);
      const gaY = computeJointG(nI, hYx, hYz, bracedY, isConcreteCol);
      const gbY = computeJointG(nJ, hYx, hYz, bracedY, isConcreteCol);
      computedKy = bracedY ? solveNonSwayK(gaY, gbY) : solveSwayK(gaY, gbY);
      isSwayY = !bracedY;
    }

    result.set(mem.frame.id, {
      computedKz: Number(computedKz.toFixed(3)),
      computedKy: Number(computedKy.toFixed(3)),
      computedIsSway: isSwayZ || isSwayY,
      clearLengthM,
      clearLengthZ,
      clearLengthY,
      endSupportDepthI: 0,
      endSupportDepthJ: 0,
    });
  }

  return result;
}

/**
 * Computes modal natural frequencies, periods, mass participation ratios, and mode shapes via static Guyan condensation + Jacobi eigensolver.
 */
function runModalAnalysis(
  joints: Joint[],
  frames: Frame[],
  slabs: Slab[],
  materials: Material[],
  sections: Section[],
  loadCases: LoadCase[],
  numDof: number,
  solverLockedDofs: boolean[],
  isPlanarXY: boolean,
  isPlanarZY: boolean,
  solveModalUnitLoads: (F_fullList: number[][]) => number[][] | null
): { modalResults: ModalResult[]; massSummary: { totalDeadWeightKN: number; totalSeismicWeightKN: number; centerOfMass: { x: number; z: number } } } {
  const g = 9.80665; // m/s²
  const jointById = new Map(joints.map((j) => [j.id, j]));
  const jointIdToIndex: Record<string, number> = {};
  joints.forEach((j, idx) => { jointIdToIndex[j.id] = idx; });

  const deadCaseIds = new Set(loadCases.filter((lc) => lc.type === 'Dead').map((lc) => lc.id));
  const liveCaseIds = new Set(loadCases.filter((lc) => lc.type === 'Live').map((lc) => lc.id));
  const swMultSum = loadCases.reduce((s, lc) => s + Math.max(0, lc.selfWeightMultiplier || 0), 0);

  const nodalDeadKN = Array(joints.length).fill(0);
  const nodalSeismicKN = Array(joints.length).fill(0);

  for (const f of frames) {
    const nI = jointById.get(f.nodeI);
    const nJ = jointById.get(f.nodeJ);
    if (!nI || !nJ) continue;
    const L = Math.hypot(nJ.x - nI.x, nJ.y - nI.y, (nJ.z || 0) - (nI.z || 0));
    const sec = sections.find((s) => s.id === f.sectionId);
    const mat = sec ? materials.find((m) => m.id === sec.materialId) : undefined;
    const props = sec ? getSectionProperties3D(sec) : undefined;
    const swKN = props && mat ? props.A * L * mat.unitWeight * swMultSum : 0;

    let dl = swKN;
    let ll = 0;
    for (const fl of f.loads) {
      if (fl.direction === 'GlobalX' || fl.direction === 'GlobalZ' || fl.direction === 'LocalZ') continue;
      const mag = fl.type === 'UDL' ? Math.abs(fl.value) * L : Math.abs(fl.value);
      if (deadCaseIds.has(fl.loadCaseId)) dl += mag;
      else if (liveCaseIds.has(fl.loadCaseId)) ll += mag;
    }

    const iIdx = jointIdToIndex[f.nodeI];
    const jIdx = jointIdToIndex[f.nodeJ];
    nodalDeadKN[iIdx] += 0.5 * dl;
    nodalDeadKN[jIdx] += 0.5 * dl;
    nodalSeismicKN[iIdx] += 0.5 * (dl + 0.25 * ll);
    nodalSeismicKN[jIdx] += 0.5 * (dl + 0.25 * ll);
  }

  for (const slab of slabs) {
    const pts = slab.nodeIds.map((id) => jointById.get(id)).filter((j): j is Joint => Boolean(j));
    if (pts.length < 3) continue;
    let area = 0;
    for (let i = 0; i < pts.length; i++) {
      const j1 = pts[i];
      const j2 = pts[(i + 1) % pts.length];
      area += j1.x * (j2.z || 0) - j2.x * (j1.z || 0);
    }
    area = Math.abs(area / 2);
    const sec = sections.find((s) => s.id === slab.sectionId);
    const mat = sec ? materials.find((m) => m.id === sec.materialId) : undefined;
    const slabThkM = slab.overrides?.thicknessMm ? slab.overrides.thicknessMm / 1000 : (sec?.depth ?? 0.15);
    const slabSw = slabThkM * (mat?.unitWeight ?? 25.0) * swMultSum;
    const sDL = slab.loads.filter((l) => deadCaseIds.has(l.loadCaseId)).reduce((s, l) => s + Math.max(0, l.value), 0);
    const sLL = slab.loads.filter((l) => liveCaseIds.has(l.loadCaseId)).reduce((s, l) => s + Math.max(0, l.value), 0);
    const llFactor = sLL > 3.0 ? 0.50 : 0.25;
    const dlShare = ((slabSw + sDL) * area) / pts.length;
    const seisShare = ((slabSw + sDL + llFactor * sLL) * area) / pts.length;
    pts.forEach((p) => {
      const idx = jointIdToIndex[p.id];
      nodalDeadKN[idx] += dlShare;
      nodalSeismicKN[idx] += seisShare;
    });
  }

  joints.forEach((j, idx) => {
    j.loads.forEach((jl) => {
      if (jl.fy < 0) {
        if (deadCaseIds.has(jl.loadCaseId)) {
          nodalDeadKN[idx] += Math.abs(jl.fy);
          nodalSeismicKN[idx] += Math.abs(jl.fy);
        } else if (liveCaseIds.has(jl.loadCaseId)) {
          nodalSeismicKN[idx] += 0.25 * Math.abs(jl.fy);
        }
      }
    });
  });

  const supElevs = joints.filter((j) => j.support && j.support !== 'Free').map((j) => j.y);
  const modalBaseElevY = supElevs.length > 0 ? Math.min(...supElevs) : joints.length > 0 ? Math.min(...joints.map((j) => j.y)) : 0;
  let totalDeadWeightKN = 0;
  let totalSeismicWeightKN = 0;
  let sumWX = 0;
  let sumWZ = 0;
  joints.forEach((j, idx) => {
    totalDeadWeightKN += nodalDeadKN[idx];
    if (j.y > modalBaseElevY + 0.05) {
      totalSeismicWeightKN += nodalSeismicKN[idx];
      sumWX += nodalSeismicKN[idx] * j.x;
      sumWZ += nodalSeismicKN[idx] * (j.z || 0);
    }
  });
  const centerOfMass = {
    x: totalSeismicWeightKN > 1e-6 ? sumWX / totalSeismicWeightKN : 0,
    z: totalSeismicWeightKN > 1e-6 ? sumWZ / totalSeismicWeightKN : 0,
  };

  // Master mass DOFs: active translational X and Z (only when elevated above base & positive mass)
  // Collect per-joint entries so any downsampling keeps X and Z paired and conserves total story mass!
  const candidateNodes: { jIdx: number; massT: number; hasX: boolean; hasZ: boolean; storyKey: number }[] = [];
  joints.forEach((j, idx) => {
    if (j.y <= modalBaseElevY + 0.05 || j.support !== 'Free') return;
    const hasX = !isPlanarZY && !solverLockedDofs[6 * idx];
    const hasZ = !isPlanarXY && !solverLockedDofs[6 * idx + 2];
    if (!hasX && !hasZ) return;
    const massT = Math.max(0.05, nodalSeismicKN[idx] / g);
    candidateNodes.push({ jIdx: idx, massT, hasX, hasZ, storyKey: Math.round(j.y * 20) / 20 });
  });

  if (candidateNodes.length === 0) {
    return { modalResults: [], massSummary: { totalDeadWeightKN, totalSeismicWeightKN, centerOfMass } };
  }

  const totalCandidateDofs = candidateNodes.reduce((s, n) => s + (n.hasX ? 1 : 0) + (n.hasZ ? 1 : 0), 0);
  let selectedNodes = candidateNodes;
  let massScaleByNode = candidateNodes.map(() => 1.0);

  if (totalCandidateDofs > 48) {
    const dofsPerNode = (!isPlanarXY && !isPlanarZY) ? 2 : 1;
    const maxNodes = Math.max(2, Math.floor(48 / dofsPerNode));
    const byStory = new Map<number, typeof candidateNodes>();
    candidateNodes.forEach((cn) => {
      if (!byStory.has(cn.storyKey)) byStory.set(cn.storyKey, []);
      byStory.get(cn.storyKey)!.push(cn);
    });
    const stories = Array.from(byStory.entries());
    const perStory = Math.max(1, Math.floor(maxNodes / Math.max(1, stories.length)));
    selectedNodes = [];
    massScaleByNode = [];
    stories.forEach(([, list]) => {
      const totalStoryMass = list.reduce((s, n) => s + n.massT, 0);
      const step = Math.max(1, Math.ceil(list.length / perStory));
      const picked = list.filter((_, i) => i % step === 0);
      const pickedMass = picked.reduce((s, n) => s + n.massT, 0);
      const scale = pickedMass > 1e-9 ? totalStoryMass / pickedMass : 1.0;
      picked.forEach((n) => {
        selectedNodes.push(n);
        massScaleByNode.push(scale);
      });
    });
  }

  const masterDofs: number[] = [];
  const masterMasses: number[] = []; // metric tonnes (kN / (m/s^2) = kN*s^2/m)
  const masterDir: ('x' | 'z')[] = [];
  const masterJointIdx: number[] = [];

  selectedNodes.forEach((cn, k) => {
    const scaledMass = cn.massT * massScaleByNode[k];
    if (cn.hasX) {
      masterDofs.push(6 * cn.jIdx);
      masterMasses.push(scaledMass);
      masterDir.push('x');
      masterJointIdx.push(cn.jIdx);
    }
    if (cn.hasZ) {
      masterDofs.push(6 * cn.jIdx + 2);
      masterMasses.push(scaledMass);
      masterDir.push('z');
      masterJointIdx.push(cn.jIdx);
    }
  });

  if (masterDofs.length === 0) {
    return { modalResults: [], massSummary: { totalDeadWeightKN, totalSeismicWeightKN, centerOfMass } };
  }

  const mCount = masterDofs.length;
  const unitLoads = masterDofs.map((dof) => {
    const vec = Array(numDof).fill(0);
    vec[dof] = 1.0;
    return vec;
  });

  const solCols = solveModalUnitLoads(unitLoads);
  if (!solCols) {
    return { modalResults: [], massSummary: { totalDeadWeightKN, totalSeismicWeightKN, centerOfMass } };
  }

  // Symmetric flexibility matrix F_mm (mCount x mCount)
  const F_mm = Array.from({ length: mCount }, (_, r) =>
    Array.from({ length: mCount }, (_, c) => 0.5 * (solCols[c][masterDofs[r]] + solCols[r][masterDofs[c]]))
  );

  const effMasses = masterMasses;

  // Eigenproblem F_mm * M * phi = (1/omega^2) * phi -> symmetric D_mat = M^{1/2} * F_mm * M^{1/2} has eigenvalues mu = 1 / omega^2
  const sqrtM = effMasses.map((m) => Math.sqrt(Math.max(1e-6, m)));
  const D_sym = Array.from({ length: mCount }, (_, r) =>
    Array.from({ length: mCount }, (_, c) => sqrtM[r] * F_mm[r][c] * sqrtM[c])
  );

  const { eigenvalues, eigenvectors } = jacobiEigenSymmetric(D_sym);

  // mu = 1/omega^2 -> larger mu = lower frequency = fundamental Mode 1!
  const modesRaw = eigenvalues
    .map((mu, idx) => ({ mu, colIdx: idx }))
    .filter((item) => item.mu > 1e-10)
    .sort((a, b) => b.mu - a.mu);

  const totalMassX = Math.max(1e-6, effMasses.reduce((s, m, k) => s + (masterDir[k] === 'x' ? m : 0), 0));
  const totalMassZ = Math.max(1e-6, effMasses.reduce((s, m, k) => s + (masterDir[k] === 'z' ? m : 0), 0));

  // Total mass polar moment of inertia about Center of Mass (computed from full candidateNodes before downsampling)
  let totalIp = 0;
  if (!isPlanarXY && !isPlanarZY) {
    candidateNodes.forEach((cn) => {
      const j = joints[cn.jIdx];
      const dx = j.x - centerOfMass.x;
      const dz = (j.z || 0) - centerOfMass.z;
      totalIp += cn.massT * (dx * dx + dz * dz);
    });
  }

  const modalResults: ModalResult[] = modesRaw.slice(0, Math.min(8, modesRaw.length)).map((item, modeIdx) => {
    const omega = 1.0 / Math.sqrt(item.mu);
    const freqHz = omega / (2 * Math.PI);
    const periodSec = 1.0 / Math.max(1e-6, freqHz);

    const vCol = eigenvectors.map((row) => row[item.colIdx]);
    const phi = vCol.map((val, k) => val / sqrtM[k]);

    let LmX = 0;
    let LmZ = 0;
    let LmRz = 0;
    let genM = 0;
    for (let k = 0; k < mCount; k++) {
      const m = effMasses[k];
      genM += m * phi[k] * phi[k];
      const dir = masterDir[k];
      const j = joints[masterJointIdx[k]];
      if (dir === 'x') {
        LmX += m * phi[k];
        if (!isPlanarXY && !isPlanarZY) LmRz += m * ((j.z || 0) - centerOfMass.z) * phi[k];
      } else {
        LmZ += m * phi[k];
        if (!isPlanarXY && !isPlanarZY) LmRz -= m * (j.x - centerOfMass.x) * phi[k];
      }
    }

    const uxMassPct = !isPlanarZY ? Math.min(100, ((LmX * LmX) / (Math.max(1e-12, genM) * totalMassX)) * 100) : 0;
    const uzMassPct = !isPlanarXY ? Math.min(100, ((LmZ * LmZ) / (Math.max(1e-12, genM) * totalMassZ)) * 100) : 0;
    const rzMassPct = (!isPlanarXY && !isPlanarZY && totalIp > 1e-6)
      ? Math.min(100, ((LmRz * LmRz) / (Math.max(1e-12, genM) * totalIp)) * 100)
      : 0;

    // Normalize modeShape to max displacement = 1.0 across joints
    const modeShape: Record<string, { dx: number; dy: number; dz: number }> = {};
    let maxPhi = 1e-9;
    phi.forEach((p) => { maxPhi = Math.max(maxPhi, Math.abs(p)); });

    joints.forEach((j) => {
      modeShape[j.id] = { dx: 0, dy: 0, dz: 0 };
    });
    for (let k = 0; k < mCount; k++) {
      const dofIdx = masterDofs[k];
      const jIdx = Math.floor(dofIdx / 6);
      const localDof = dofIdx % 6;
      const j = joints[jIdx];
      if (!j) continue;
      if (localDof === 0) modeShape[j.id].dx = phi[k] / maxPhi;
      else if (localDof === 2) modeShape[j.id].dz = phi[k] / maxPhi;
    }

    return {
      mode: modeIdx + 1,
      periodSec,
      frequencyHz: freqHz,
      omegaRadS: omega,
      uxMassPct,
      uzMassPct,
      rzMassPct,
      modeShape,
    };
  });

  return {
    modalResults,
    massSummary: {
      totalDeadWeightKN,
      totalSeismicWeightKN,
      centerOfMass,
    },
  };
}

/**
 * Computes ETABS-style Story Drifts against IS 1893 Cl. 7.11.1 (0.004 * story height).
 */
function computeStoryDrifts(
  joints: Joint[],
  caseResults: Record<string, SingleCaseResult>,
  activeComboId: string,
  loadCases: LoadCase[] = [],
  combosSolved: { id: string; factors: Record<string, number>; isServiceability?: boolean; isRawCase?: boolean }[] = []
): StoryDriftRow[] {
  const levels = Array.from(new Set(joints.map((j) => Number((j.y).toFixed(2))))).sort((a, b) => a - b);
  if (levels.length < 2) return [];

  const comboEntriesAll = Object.values(caseResults).filter((cr) => cr.caseOrComboId !== 'ENVELOPE');
  if (comboEntriesAll.length === 0) return [];

  // Per IS 1893:2016 Cl. 7.11.1, story drift (0.004h) uses unfactored (partial load factor 1.0) design lateral loads
  const latIds = new Set(loadCases.filter((lc) => lc.type === 'Wind' || lc.type === 'Quake').map((lc) => lc.id));
  const rawLatEntries = comboEntriesAll.filter((cr) => {
    const cMeta = combosSolved.find((c) => c.id === cr.caseOrComboId);
    if (!cMeta?.isRawCase) return false;
    return Object.keys(cMeta.factors).some((id) => latIds.has(id) && Math.abs(cMeta.factors[id]) > 1e-4);
  });
  const serviceEntries = comboEntriesAll.filter((cr) => {
    const cMeta = combosSolved.find((c) => c.id === cr.caseOrComboId);
    return Boolean(cMeta?.isServiceability && !cMeta?.isRawCase);
  });
  const driftEntries =
    rawLatEntries.length > 0
      ? [...rawLatEntries, ...serviceEntries]
      : comboEntriesAll;

  const rows: StoryDriftRow[] = [];
  for (let i = 1; i < levels.length; i++) {
    const yTop = levels[i];
    const yBot = levels[i - 1];
    const hStory = Math.max(0.5, yTop - yBot);

    const topJoints = joints.filter((j) => Math.abs(j.y - yTop) < 0.05);
    const botJoints = joints.filter((j) => Math.abs(j.y - yBot) < 0.05);
    if (topJoints.length === 0) continue;

    let maxDriftXMm = 0;
    let maxDriftZMm = 0;
    let govComboName = caseResults[activeComboId]?.label || activeComboId;

    for (const cr of driftEntries) {
      const cMeta = combosSolved.find((c) => c.id === cr.caseOrComboId);
      // Scale back factored ULS lateral factor if falling back to ULS combinations
      let latScale = 1.0;
      if (rawLatEntries.length === 0 && cMeta && !cMeta.isServiceability) {
        const maxLatF = Math.max(1.0, ...Array.from(latIds).map((id) => Math.abs(cMeta.factors[id] || 0)));
        latScale = maxLatF;
      }

      const avgTopDx = topJoints.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / topJoints.length;
      const avgTopDz = topJoints.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / topJoints.length;
      const avgBotDx = botJoints.length > 0 ? botJoints.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / botJoints.length : 0;
      const avgBotDz = botJoints.length > 0 ? botJoints.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / botJoints.length : 0;

      const dX = Math.abs(avgTopDx - avgBotDx) / latScale;
      const dZ = Math.abs(avgTopDz - avgBotDz) / latScale;
      if (Math.max(dX, dZ) > Math.max(maxDriftXMm, maxDriftZMm)) {
        maxDriftXMm = dX;
        maxDriftZMm = dZ;
        govComboName = cr.label;
      }
    }

    const driftRatioX = (maxDriftXMm / 1000) / hStory;
    const driftRatioZ = (maxDriftZMm / 1000) / hStory;
    const limitRatio = 0.004;
    rows.push({
      storyLabel: yTop === levels[levels.length - 1] ? `Roof (${yTop.toFixed(1)}m)` : `Story ${i} (${yTop.toFixed(1)}m)`,
      elevationM: yTop,
      storyHeightM: hStory,
      maxDriftXMm,
      maxDriftZMm,
      driftRatioX,
      driftRatioZ,
      limitRatio,
      status: Math.max(driftRatioX, driftRatioZ) <= limitRatio ? 'PASS' : 'FAIL',
      governingComboName: govComboName,
    });
  }

  return rows;
}

/**
 * Evaluates IS 16700:2017, IS 1893 (Part 1):2016, IS 875 (Part 3):2015, and IS 13920:2016
 * tall-building lateral serviceability, stability, soft-storey, SCWB, and period checks.
 */
function computeTallBuildingSummary(params: {
  joints: Joint[];
  frames: Frame[];
  sections: Section[];
  materials: Material[];
  loadCases: LoadCase[];
  combosToSolve: { id: string; factors: Record<string, number>; isServiceability?: boolean; isRawCase?: boolean }[];
  caseResults: Record<string, SingleCaseResult>;
  activeRes: SingleCaseResult;
  storyDrifts: StoryDriftRow[];
  modalResults: ModalResult[];
  isPlanarXY: boolean;
  isPlanarZY: boolean;
  pDeltaEnabled: boolean;
  useCrackedStiffness: boolean;
}): TallBuildingCodeSummary {
  const {
    joints,
    frames,
    sections,
    materials,
    loadCases,
    combosToSolve,
    caseResults,
    activeRes,
    storyDrifts,
    modalResults,
    isPlanarXY,
    isPlanarZY,
    pDeltaEnabled,
    useCrackedStiffness,
  } = params;

  const ys = joints.map((j) => j.y);
  const xs = joints.map((j) => j.x);
  const zs = joints.map((j) => j.z || 0);
  const minY = ys.length > 0 ? Math.min(...ys) : 0;
  const maxY = ys.length > 0 ? Math.max(...ys) : 0;
  const spanX = xs.length > 0 ? Math.max(...xs) - Math.min(...xs) : 0;
  const spanZ = zs.length > 0 ? Math.max(...zs) - Math.min(...zs) : 0;
  const totalHeightM = Math.max(0, maxY - minY);
  const baseWidthMinM = isPlanarXY
    ? Math.max(0.5, spanX)
    : isPlanarZY
      ? Math.max(0.5, spanZ)
      : Math.max(0.5, Math.min(spanX > 0.1 ? spanX : spanZ, spanZ > 0.1 ? spanZ : spanX));
  const aspectRatio = totalHeightM / baseWidthMinM;
  const isTallBuilding = totalHeightM > 50;
  const isBeyondIS16700Scope = totalHeightM > 250;

  // Identify lateral (Wind / Quake) load cases and select unfactored SLS/raw drift case
  const windIds = new Set(loadCases.filter((lc) => lc.type === 'Wind').map((lc) => lc.id));
  const latIds = new Set(loadCases.filter((lc) => lc.type === 'Wind' || lc.type === 'Quake').map((lc) => lc.id));
  const hasLateralLoad = latIds.size > 0;

  const comboEntries = Object.values(caseResults).filter((cr) => cr.caseOrComboId !== 'ENVELOPE');
  const rawWindEntries = comboEntries.filter((cr) => {
    const meta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
    return Boolean(meta?.isRawCase && Object.keys(meta.factors).some((id) => windIds.has(id) && Math.abs(meta.factors[id]) > 1e-4));
  });
  const rawLatEntries = comboEntries.filter((cr) => {
    const meta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
    return Boolean(meta?.isRawCase && Object.keys(meta.factors).some((id) => latIds.has(id) && Math.abs(meta.factors[id]) > 1e-4));
  });
  const slsLatEntries = comboEntries.filter((cr) => {
    const meta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
    return Boolean(meta?.isServiceability && !meta?.isRawCase && Object.keys(meta.factors).some((id) => latIds.has(id) && Math.abs(meta.factors[id]) > 1e-4));
  });
  const windEntries =
    rawWindEntries.length > 0
      ? rawWindEntries
      : rawLatEntries.length > 0
        ? rawLatEntries
        : slsLatEntries.length > 0
          ? slsLatEntries
          : hasLateralLoad
            ? comboEntries.filter((cr) => {
                const meta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
                return Boolean(meta && Object.keys(meta.factors).some((id) => latIds.has(id) && Math.abs(meta.factors[id]) > 1e-4));
              })
            : [];

  let windRoofDriftMm = 0;
  let windInterStoryRatio = 0;
  const levels = Array.from(new Set(joints.map((j) => Number(j.y.toFixed(2))))).sort((a, b) => a - b);
  const roofJoints = levels.length >= 2 ? joints.filter((j) => Math.abs(j.y - levels[levels.length - 1]) < 0.05) : [];

  for (const cr of windEntries) {
    const meta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
    let scale = 1.0;
    if (meta && !meta.isRawCase && !meta.isServiceability) {
      scale = Math.max(1.0, ...Array.from(latIds).map((id) => Math.abs(meta.factors[id] || 0)));
    }
    if (roofJoints.length > 0) {
      const avgDx = roofJoints.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / roofJoints.length;
      const avgDz = roofJoints.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / roofJoints.length;
      const rMag = Math.max(Math.abs(avgDx), Math.abs(avgDz)) / scale;
      if (rMag > windRoofDriftMm) windRoofDriftMm = rMag;
    }
    for (let i = 1; i < levels.length; i++) {
      const hSt = Math.max(0.5, levels[i] - levels[i - 1]);
      const topJ = joints.filter((j) => Math.abs(j.y - levels[i]) < 0.05);
      const botJ = joints.filter((j) => Math.abs(j.y - levels[i - 1]) < 0.05);
      if (topJ.length === 0 || botJ.length === 0) continue;
      const avgTx = topJ.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / topJ.length;
      const avgTz = topJ.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / topJ.length;
      const avgBx = botJ.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / botJ.length;
      const avgBz = botJ.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / botJ.length;
      const rInter = Math.max(Math.abs(avgTx - avgBx), Math.abs(avgTz - avgBz)) / (scale * hSt * 1000);
      if (rInter > windInterStoryRatio) windInterStoryRatio = rInter;
    }
  }

  const windRoofDriftRatio = totalHeightM > 0.5 ? (windRoofDriftMm / 1000) / totalHeightM : 0;
  const windRoofDriftStatus: TallBuildingCodeSummary['windRoofDriftStatus'] =
    windEntries.length === 0 || totalHeightM < 1.0 ? 'N/A' : windRoofDriftRatio <= 1 / 500 ? 'PASS' : 'FAIL';
  const windInterStoryStatus: TallBuildingCodeSummary['windInterStoryStatus'] =
    windEntries.length === 0 || levels.length < 2 ? 'N/A' : windInterStoryRatio <= 1 / 400 ? 'PASS' : 'FAIL';

  // Seismic inter-storey drift (IS 1893:2016 Cl. 7.11.1 — 0.004h)
  let seismicDriftRatio = 0;
  let seismicDriftStory: string | undefined;
  for (const sd of storyDrifts) {
    const r = Math.max(sd.driftRatioX, sd.driftRatioZ);
    if (r > seismicDriftRatio) {
      seismicDriftRatio = r;
      seismicDriftStory = sd.storyLabel;
    }
  }
  const seismicDriftStatus: TallBuildingCodeSummary['seismicDriftStatus'] =
    storyDrifts.length === 0 || !hasLateralLoad ? 'N/A' : seismicDriftRatio <= 0.004 ? 'PASS' : 'FAIL';

  // Soft-storey irregularity check (IS 1893:2016 Table 5: K_i < 0.70 K_{i+1} ~ driftRatio_i > 1.43 driftRatio_{i+1})
  let softStoreyDetected = false;
  let softStoreyLabel: string | undefined;
  if (hasLateralLoad && storyDrifts.length >= 3) {
    for (let i = 0; i < storyDrifts.length - 1; i++) {
      const rCur = Math.max(storyDrifts[i].driftRatioX, storyDrifts[i].driftRatioZ);
      const rAbove = Math.max(storyDrifts[i + 1].driftRatioX, storyDrifts[i + 1].driftRatioZ);
      if (rAbove > 1e-4 && rCur > 1.43 * rAbove) {
        softStoreyDetected = true;
        softStoreyLabel = storyDrifts[i].storyLabel;
        break;
      }
    }
  }

  // Torsional irregularity check (IS 1893:2016 Table 5(i): Δmax / Δavg > 1.5 OR Mode 1 torsion-dominant)
  const torsionalMode1RzPct = modalResults[0]?.rzMassPct;
  const mode1TorsionDominant = Boolean(
    modalResults[0] &&
    modalResults[0].rzMassPct > 20 &&
    modalResults[0].rzMassPct >= Math.max(modalResults[0].uxMassPct, modalResults[0].uzMassPct)
  );
  let torsionalMaxRatio = 1.0;
  let torsionalStoryLabel: string | undefined;
  if (hasLateralLoad && levels.length >= 2) {
    for (const cr of windEntries) {
      for (let i = 1; i < levels.length; i++) {
        const topJ = joints.filter((j) => Math.abs(j.y - levels[i]) < 0.05);
        const botJ = joints.filter((j) => Math.abs(j.y - levels[i - 1]) < 0.05);
        if (topJ.length < 2) continue;
        // Measure storey drift along both X and Z across plan joints
        const avgBotX = botJ.length > 0 ? botJ.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / botJ.length : 0;
        const avgBotZ = botJ.length > 0 ? botJ.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / botJ.length : 0;
        const driftsX = topJ.map((j) => Math.abs((cr.displacements[j.id]?.dx || 0) - avgBotX));
        const driftsZ = topJ.map((j) => Math.abs((cr.displacements[j.id]?.dz || 0) - avgBotZ));
        const checkDir = (arr: number[]) => {
          const avg = arr.reduce((s, v) => s + v, 0) / arr.length;
          const mx = Math.max(...arr);
          if (avg > 0.5 && mx / avg > torsionalMaxRatio) {
            torsionalMaxRatio = mx / avg;
            torsionalStoryLabel =
              i === levels.length - 1 ? `Roof (${levels[i].toFixed(1)}m)` : `Story ${i} (${levels[i].toFixed(1)}m)`;
          }
        };
        checkDir(driftsX);
        checkDir(driftsZ);
      }
    }
  }
  const torsionalIrregularity = mode1TorsionDominant || torsionalMaxRatio > 1.5;

  // Storey stability coefficient θ_i = (P_i * Δ_i) / (V_i * h_i) (IS 16700:2017 Cl. 5.5)
  const jointById = new Map(joints.map((j) => [j.id, j]));
  const gravityCase =
    comboEntries.find((cr) => {
      const meta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
      return Boolean(meta?.isServiceability && !meta?.isRawCase);
    }) || activeRes;
  const gravityMeta = combosToSolve.find((c) => c.id === gravityCase.caseOrComboId);
  const gravScale =
    gravityMeta && !gravityMeta.isServiceability && !gravityMeta.isRawCase
      ? Math.max(1.0, ...Object.values(gravityMeta.factors).map((v) => Math.abs(v || 0)))
      : 1.0;

  let maxStabilityTheta = 0;
  let stabilityStory: string | undefined;

  if (windEntries.length > 0 && levels.length >= 2) {
    // Evaluate θ_i = (P_i * Δ_i) / (V_i * h_i) per lateral load case so V_i and Δ_i ALWAYS come from the SAME case!
    const vertAndBraceFrames = frames.filter((f) => f.type === 'Column' || f.type === 'Brace');
    for (const cr of windEntries) {
      const latShearMeta = combosToSolve.find((c) => c.id === cr.caseOrComboId);
      const latShearScale =
        latShearMeta && !latShearMeta.isRawCase && !latShearMeta.isServiceability
          ? Math.max(1.0, ...Array.from(latIds).map((id) => Math.abs(latShearMeta.factors[id] || 0)))
          : 1.0;

      for (let i = 1; i < levels.length; i++) {
        const hSt = Math.max(0.5, levels[i] - levels[i - 1]);
        const topJ = joints.filter((j) => Math.abs(j.y - levels[i]) < 0.05);
        const botJ = joints.filter((j) => Math.abs(j.y - levels[i - 1]) < 0.05);
        if (topJ.length === 0 || botJ.length === 0) continue;

        const avgTx = topJ.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / topJ.length;
        const avgTz = topJ.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / topJ.length;
        const avgBx = botJ.reduce((s, j) => s + (cr.displacements[j.id]?.dx || 0), 0) / botJ.length;
        const avgBz = botJ.reduce((s, j) => s + (cr.displacements[j.id]?.dz || 0), 0) / botJ.length;
        const driftCaseMm = Math.hypot(avgTx - avgBx, avgTz - avgBz) / latShearScale;

        const yMid = 0.5 * (levels[i - 1] + levels[i]);
        let P_story = 0;
        let V_storyX = 0;
        let V_storyZ = 0;
        for (const cf of vertAndBraceFrames) {
          const nI = jointById.get(cf.nodeI);
          const nJ = jointById.get(cf.nodeJ);
          if (!nI || !nJ) continue;
          const yMinC = Math.min(nI.y, nJ.y);
          const yMaxC = Math.max(nI.y, nJ.y);
          if (yMinC <= yMid && yMaxC >= yMid) {
            const dx = nJ.x - nI.x;
            const dy = nJ.y - nI.y;
            const dz = (nJ.z || 0) - (nI.z || 0);
            const Lc = Math.max(1e-6, Math.hypot(dx, dy, dz));
            const ffG = gravityCase.frameForces[cf.id];
            if (ffG) {
              const pAxial = Math.max(0, -(ffG.minAxial ?? -ffG.maxAxial)) / gravScale;
              P_story += cf.type === 'Column' ? pAxial : pAxial * (Math.abs(dy) / Lc);
            }
            const ffL = cr.frameForces[cf.id];
            if (ffL) {
              if (cf.type === 'Column') {
                V_storyX += Math.abs(ffL.maxShear) / latShearScale;
                V_storyZ += Math.abs(ffL.maxShearZ || 0) / latShearScale;
              } else {
                const fAx = Math.abs(ffL.maxAxial) / latShearScale;
                V_storyX += (fAx * Math.abs(dx)) / Lc;
                V_storyZ += (fAx * Math.abs(dz)) / Lc;
              }
            }
          }
        }
        const V_story = Math.hypot(V_storyX, V_storyZ);
        if (V_story > 1.0 && P_story > 1.0 && driftCaseMm > 1e-6) {
          const theta = (P_story * (driftCaseMm / 1000)) / (V_story * hSt);
          if (Number.isFinite(theta) && theta > maxStabilityTheta) {
            maxStabilityTheta = theta;
            stabilityStory =
              i === levels.length - 1 ? `Roof (${levels[i].toFixed(1)}m)` : `Story ${i} (${levels[i].toFixed(1)}m)`;
          }
        }
      }
    }
  }
  const stabilityStatus: TallBuildingCodeSummary['stabilityStatus'] =
    !hasLateralLoad || levels.length < 2
      ? 'N/A'
      : maxStabilityTheta > 0.25
        ? 'FAIL'
        : maxStabilityTheta > 0.10
          ? 'WARN'
          : 'PASS';

  // Strong-Column / Weak-Beam check (IS 13920:2016 Cl. 7.2.1: ΣMc >= 1.4 ΣMb)
  const secMap = new Map(sections.map((s) => [s.id, s]));
  const matMap = new Map(materials.map((m) => [m.id, m]));
  const framesAtJoint = new Map<string, Frame[]>();
  for (const f of frames) {
    const sec = secMap.get(f.sectionId);
    const mat = sec ? matMap.get(sec.materialId) : undefined;
    if (mat?.type !== 'Concrete') continue;
    if (!framesAtJoint.has(f.nodeI)) framesAtJoint.set(f.nodeI, []);
    if (!framesAtJoint.has(f.nodeJ)) framesAtJoint.set(f.nodeJ, []);
    framesAtJoint.get(f.nodeI)!.push(f);
    framesAtJoint.get(f.nodeJ)!.push(f);
  }
  let scwbCheckedJoints = 0;
  let scwbPassJoints = 0;
  let scwbMinRatio: number | undefined;
  let scwbWorstJointId: string | undefined;
  for (const j of joints) {
    if (j.y <= minY + 0.05 || j.y >= maxY - 0.05) continue; // Base & roof exempt per IS 13920
    const conn = framesAtJoint.get(j.id);
    if (!conn || conn.length < 2) continue;
    const cols = conn.filter((f) => f.type === 'Column');
    const bms = conn.filter((f) => f.type === 'Beam');
    if (cols.length === 0 || bms.length === 0) continue;
    let sumMc = 0;
    let sumMb = 0;
    let hasAll = true;
    for (const c of cols) {
      const mc = activeRes.frameForces[c.id]?.design?.flexureCapacityKNm;
      if (mc === undefined || !Number.isFinite(mc)) { hasAll = false; break; }
      sumMc += mc;
    }
    for (const b of bms) {
      const mb = activeRes.frameForces[b.id]?.design?.flexureCapacityKNm;
      if (mb === undefined || !Number.isFinite(mb)) { hasAll = false; break; }
      sumMb += mb;
    }
    if (!hasAll || sumMb < 1e-3) continue;
    scwbCheckedJoints++;
    const ratio = sumMc / sumMb;
    if (ratio >= 1.4) scwbPassJoints++;
    if (scwbMinRatio === undefined || ratio < scwbMinRatio) {
      scwbMinRatio = ratio;
      scwbWorstJointId = j.id;
    }
  }
  const scwbStatus: TallBuildingCodeSummary['scwbStatus'] =
    scwbCheckedJoints === 0 ? 'N/A' : scwbPassJoints === scwbCheckedJoints ? 'PASS' : 'FAIL';

  // Empirical fundamental period check (IS 1893:2016 Cl. 7.6.2)
  const concCount = frames.filter((f) => {
    const s = secMap.get(f.sectionId);
    const m = s ? matMap.get(s.materialId) : undefined;
    return m?.type === 'Concrete';
  }).length;
  const isPredomConcrete = concCount >= frames.length * 0.5;
  const empiricalPeriodTaSec =
    totalHeightM > 1.0 ? (isPredomConcrete ? 0.075 : 0.085) * Math.pow(totalHeightM, 0.75) : undefined;
  const modalPeriodT1Sec = modalResults[0]?.periodSec;
  const periodStatus: TallBuildingCodeSummary['periodStatus'] =
    !empiricalPeriodTaSec || !modalPeriodT1Sec
      ? 'N/A'
      : modalPeriodT1Sec > 2.0 * empiricalPeriodTaSec
        ? 'WARN'
        : 'PASS';

  const recommendations: string[] = [];
  if (isBeyondIS16700Scope) {
    recommendations.push(
      `IS 16700:2017 Cl. 1.1: H=${totalHeightM.toFixed(1)} m exceeds 250 m — site-specific wind-tunnel study (IS 875 Part 3:2015), site-specific seismic spectrum, and independent peer review are mandatory.`
    );
  } else if (isTallBuilding) {
    recommendations.push(
      `IS 16700:2017 applies (H=${totalHeightM.toFixed(1)} m > 50 m): verify dynamic wind acceleration, core/shear-wall lateral stiffness, and HSC concrete creep/shrinkage (IS 10262:2019).`
    );
  }
  if ((isTallBuilding || hasLateralLoad) && !useCrackedStiffness && isPredomConcrete) {
    recommendations.push(
      `IS 1893:2016 Cl. 6.4.3.1 / IS 16700:2017 Table 6: Enable cracked stiffness modifiers (beams 0.35 Ig, columns 0.70 Ig) in Solver Options for code-compliant drift and modal period checks.`
    );
  }
  if (windRoofDriftStatus === 'FAIL') {
    recommendations.push(
      `IS 16700:2017 Cl. 5.3 / IS 875 Part 3 Wind Drift FAIL (Δ/H = 1/${Math.round(1 / Math.max(1e-9, windRoofDriftRatio))} > 1/500): add RCC shear walls / central core (IS 13920 Cl. 10), outrigger + belt trusses, or a tuned mass damper.`
    );
  }
  if (windInterStoryStatus === 'FAIL') {
    recommendations.push(
      `IS 16700:2017 inter-storey wind drift exceeds h/400 (Δ/h = ${windInterStoryRatio.toFixed(5)}): stiffen lateral-force-resisting system with shear walls or bracing.`
    );
  }
  if (seismicDriftStatus === 'FAIL') {
    recommendations.push(
      `IS 1893:2016 Cl. 7.11.1 Seismic Drift FAIL at ${seismicDriftStory} (Δ/h = ${seismicDriftRatio.toFixed(5)} > 0.00400): stiffen frame with shear core, bracing, or deeper columns/beams.`
    );
  }
  if (stabilityStatus === 'FAIL') {
    recommendations.push(
      `IS 16700:2017 Cl. 5.5 Stability Index θ=${maxStabilityTheta.toFixed(3)} > 0.25 at ${stabilityStory}: excessive P-Delta sway — stiffen building laterally with shear walls/outriggers/core.`
    );
  } else if (stabilityStatus === 'WARN' && !pDeltaEnabled) {
    recommendations.push(
      `IS 16700:2017 Cl. 5.5 Stability Index θ=${maxStabilityTheta.toFixed(3)} (>0.10) at ${stabilityStory}: enable Second-Order P-Delta analysis in Solver Options.`
    );
  }
  if (softStoreyDetected) {
    recommendations.push(
      `IS 1893:2016 Table 5 Soft-Storey Irregularity detected near ${softStoreyLabel}: increase column/wall stiffness at that level to eliminate sudden stiffness drop.`
    );
  }
  if (torsionalIrregularity) {
    const parts: string[] = [];
    if (mode1TorsionDominant && torsionalMode1RzPct !== undefined) {
      parts.push(`Mode 1 torsion-dominant (Rz=${torsionalMode1RzPct.toFixed(1)}%)`);
    }
    if (torsionalMaxRatio > 1.5) {
      parts.push(`Δmax/Δavg=${torsionalMaxRatio.toFixed(2)} > 1.50 @ ${torsionalStoryLabel}`);
    }
    recommendations.push(
      `IS 1893:2016 Table 5(i) Torsional Irregularity (${parts.join(', ')}): add balanced perimeter shear walls or a stiff central core (+ outriggers) to align CoM and CoR.`
    );
  }
  if (scwbStatus === 'FAIL') {
    recommendations.push(
      `IS 13920:2016 Cl. 7.2.1 Strong-Column / Weak-Beam FAIL (${scwbCheckedJoints - scwbPassJoints}/${scwbCheckedJoints} joint(s) below ΣMc/ΣMb = 1.4, min ${scwbMinRatio?.toFixed(2)} @ ${scwbWorstJointId}): strengthen columns relative to beams.`
    );
  }
  if (periodStatus === 'WARN' && empiricalPeriodTaSec && modalPeriodT1Sec) {
    recommendations.push(
      `IS 1893:2016 Cl. 7.6.2 Period Warning: T1=${modalPeriodT1Sec.toFixed(2)} s > 2×Ta (${(2 * empiricalPeriodTaSec).toFixed(2)} s) — bare frame is too flexible; add shear walls/bracing/outriggers.`
    );
  }
  if (aspectRatio > 10 && totalHeightM > 30) {
    recommendations.push(
      `Slenderness Advisory (H/B = ${aspectRatio.toFixed(1)} > 10): pair moment frame with a central core, outrigger trusses, or composite CFST mega-columns (IS 11384:1985).`
    );
  }

  return {
    totalHeightM,
    baseWidthMinM,
    aspectRatio,
    isTallBuilding,
    isBeyondIS16700Scope,
    crackedStiffnessActive: useCrackedStiffness,
    windRoofDriftMm,
    windRoofDriftRatio,
    windRoofDriftLimitDenom: 500,
    windRoofDriftStatus,
    windInterStoryRatio,
    windInterStoryStatus,
    seismicDriftRatio,
    seismicDriftStory,
    seismicDriftStatus,
    maxStabilityTheta,
    stabilityStory,
    stabilityStatus,
    softStoreyDetected,
    softStoreyLabel,
    torsionalIrregularity,
    torsionalMode1RzPct,
    torsionalMaxRatio: torsionalMaxRatio > 1.001 ? torsionalMaxRatio : undefined,
    torsionalStoryLabel,
    scwbCheckedJoints,
    scwbPassJoints,
    scwbMinRatio,
    scwbWorstJointId,
    scwbStatus,
    empiricalPeriodTaSec,
    modalPeriodT1Sec,
    periodStatus,
    recommendations,
  };
}

export function solveStructure3D(
  joints: Joint[],
  frames: Frame[],
  slabs: Slab[],
  materials: Material[],
  sections: Section[],
  loadCases: LoadCase[],
  combinations: LoadCombination[],
  combinationId: string,
  steelCode: SteelCode = 'IS 800 (India) - Recommended',
  concreteCode: ConcreteCode = 'IS 456 (India) - Recommended',
  designSpecs?: RCDesignSpecs,
  solverOptions?: SolverOptions,
  safetyFactors?: DesignSafetyFactors
): AnalysisResults {
  const selectedCombo = combinations.find((c) => c.id === combinationId) || combinations[0];
  if (!selectedCombo) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'No valid load combinations defined.',
    };
  }

  const numNodes = joints.length;
  if (numNodes === 0) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'Structural model has no joints.',
    };
  }

  if (frames.length === 0) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'Structural model has no frame members.',
    };
  }

  // Detect planar vs full 3D geometry
  const xs = joints.map((j) => j.x);
  const ys = joints.map((j) => j.y);
  const zs = joints.map((j) => j.z || 0);
  const spanX = Math.max(...xs) - Math.min(...xs);
  const spanY = Math.max(...ys) - Math.min(...ys);
  const spanZ = Math.max(...zs) - Math.min(...zs);

  const isPlanarXY = spanZ < 1e-4;
  const isPlanarZY = !isPlanarXY && spanX < 1e-4 && spanY >= 1e-4;
  const is3D = !isPlanarXY && !isPlanarZY;

  const { loadsMap: equivalentFrameLoads, slabSupportedFrameIds } = distributeSlabLoadsToFrames(
    joints,
    frames,
    slabs,
    sections,
    materials,
    loadCases
  );

  const jointById = new Map<string, Joint>();
  const jointIdToIndex: Record<string, number> = {};
  joints.forEach((j, idx) => {
    jointById.set(j.id, j);
    jointIdToIndex[j.id] = idx;
  });

  const numDof = 6 * numNodes;
  const elasticDiag = new Float64Array(numDof);
  const connectedJointIds = new Set<string>();
  const memberList: MemberAssemblyData[] = [];

  for (const frame of frames) {
    const nodeI = jointById.get(frame.nodeI);
    const nodeJ = jointById.get(frame.nodeJ);
    if (!nodeI || !nodeJ) continue;

    const axes = computeMemberAxes(nodeI, nodeJ, frame.rollAngleDeg || 0);
    if (!axes) continue;

    const section = sections.find((s) => s.id === frame.sectionId);
    if (!section) continue;
    const material = materials.find((m) => m.id === section.materialId);
    if (!material) continue;

    connectedJointIds.add(nodeI.id);
    connectedJointIds.add(nodeJ.id);

    const idxI = jointIdToIndex[nodeI.id];
    const idxJ = jointIdToIndex[nodeJ.id];
    const props = getSectionProperties3D(section);

    const E = material.E * 1e6;
    const nu = material.poissonRatio ?? (material.type === 'Steel' ? 0.30 : 0.20);
    const G = E / (2 * (1 + nu));
    const L = axes.L;

    // Cracked stiffness modifiers (IS 1893:2016 Cl. 6.4.3.1 & IS 16700:2017 Table 6) when requested
    const useCracked = Boolean(solverOptions?.useCrackedStiffness);
    const iCrackedFactor =
      useCracked && material.type === 'Concrete'
        ? frame.type === 'Beam'
          ? 0.35
          : 0.70
        : 1.0;
    const effIz = props.Iz * iCrackedFactor;
    const effIy = props.Iy * iCrackedFactor;
    // Cracked torsional stiffness (0.10 J) for concrete beams prevents artificial 3D compatibility torsion traps
    const effJ = material.type === 'Concrete' && frame.type === 'Beam' ? 0.10 * props.J : props.J;
    const kLocalRaw = buildLocalStiffness12(props.A, effIz, effIy, effJ, E, G, L);
    const relIndices = getReleasedDofIndices(frame);
    const { kEff: kLocalEff, recoverDisplacements, condenseForceVector } = condenseLocalReleases(kLocalRaw, relIndices);
    const kGlobal = transformMatrix12ToGlobal(kLocalEff, axes.R);

    const dofs = [
      6 * idxI, 6 * idxI + 1, 6 * idxI + 2, 6 * idxI + 3, 6 * idxI + 4, 6 * idxI + 5,
      6 * idxJ, 6 * idxJ + 1, 6 * idxJ + 2, 6 * idxJ + 3, 6 * idxJ + 4, 6 * idxJ + 5,
    ];

    for (let r = 0; r < 12; r++) {
      elasticDiag[dofs[r]] += kGlobal[r][r];
    }

    memberList.push({
      frame,
      section,
      material,
      idxI,
      idxJ,
      axes,
      E,
      Iz: effIz,
      Iy: effIy,
      kLocalRaw,
      kLocalEff,
      kGlobal,
      dofs,
      recoverDisplacements,
      condenseForceVector,
    });
  }

  const jointsMap = new Map<string, Joint>();
  for (const j of joints) jointsMap.set(j.id, j);
  const jointDegrees = new Map<string, number>();
  for (const f of frames) {
    jointDegrees.set(f.nodeI, (jointDegrees.get(f.nodeI) || 0) + 1);
    jointDegrees.set(f.nodeJ, (jointDegrees.get(f.nodeJ) || 0) + 1);
  }
  const pDeltaEnabled = Boolean(solverOptions?.pDelta);
  const effLengthMap = computeFrameEffectiveLengths(joints, frames, slabs, memberList, isPlanarXY, isPlanarZY, pDeltaEnabled);

  // Check unloaded orphan joint loads once
  for (const j of joints) {
    const hasLoad = j.loads.some((jl) => Math.hypot(jl.fx || 0, jl.fy || 0, jl.fz || 0, jl.mx || 0, jl.my || 0, jl.mz || 0) > 1e-9);
    if (hasLoad && !connectedJointIds.has(j.id)) {
      return {
        isAnalyzed: false,
        selectedCombinationId: combinationId,
        displacements: {},
        reactions: {},
        frameForces: {},
        error: `Loaded joint ${j.id} is not connected to any structural frame member.`,
      };
    }
  }

  // Boundary conditions
  const supportRestrainedDofs: boolean[] = Array(numDof).fill(false);
  const hardLockedDofs: boolean[] = Array(numDof).fill(false); // supports, planar locks, orphan nodes
  const solverLockedDofs: boolean[] = Array(numDof).fill(false);

  for (const j of joints) {
    const base = 6 * jointIdToIndex[j.id];
    if (j.support === 'Fixed') {
      for (let d = 0; d < 6; d++) supportRestrainedDofs[base + d] = true;
    } else if (j.support === 'Pinned') {
      supportRestrainedDofs[base] = true;
      supportRestrainedDofs[base + 1] = true;
      supportRestrainedDofs[base + 2] = true;
    } else if (j.support === 'RollerX') {
      supportRestrainedDofs[base + 1] = true;
    } else if (j.support === 'RollerY') {
      supportRestrainedDofs[isPlanarZY ? base + 2 : base] = true;
    }

    for (let d = 0; d < 6; d++) {
      if (supportRestrainedDofs[base + d]) {
        solverLockedDofs[base + d] = true;
        hardLockedDofs[base + d] = true;
      }
    }

    if (isPlanarXY) {
      solverLockedDofs[base + 2] = true;
      solverLockedDofs[base + 3] = true;
      solverLockedDofs[base + 4] = true;
      hardLockedDofs[base + 2] = true;
      hardLockedDofs[base + 3] = true;
      hardLockedDofs[base + 4] = true;
    } else if (isPlanarZY) {
      solverLockedDofs[base] = true;
      solverLockedDofs[base + 4] = true;
      solverLockedDofs[base + 5] = true;
      hardLockedDofs[base] = true;
      hardLockedDofs[base + 4] = true;
      hardLockedDofs[base + 5] = true;
    }

    if (!connectedJointIds.has(j.id)) {
      for (let d = 0; d < 6; d++) {
        solverLockedDofs[base + d] = true;
        hardLockedDofs[base + d] = true;
      }
    }

    // Lock purely decoupled pinned-truss rotational DOFs when K diagonal is ~0 after end-releases
    for (let rot = 3; rot <= 5; rot++) {
      if (!solverLockedDofs[base + rot] && Math.abs(elasticDiag[base + rot]) < 1e-9) {
        const hasRotLoad = j.loads.some((l) => Math.abs(rot === 3 ? (l.mx || 0) : rot === 4 ? (l.my || 0) : l.mz) > 1e-9);
        if (!hasRotLoad) solverLockedDofs[base + rot] = true;
      }
    }
  }

  // Optional Rigid Diaphragm transformation
  const rigidDiaphragmRequested = Boolean(solverOptions?.rigidDiaphragm);
  const diagMap = buildDiaphragmMap(joints, isPlanarXY, isPlanarZY, rigidDiaphragmRequested);

  // Determine which combinations AND individual load cases to solve
  const combosToSolve: { id: string; label: string; factors: Record<string, number>; isServiceability?: boolean; isRawCase?: boolean }[] = [];
  if (solverOptions?.runAllCombinations === false) {
    combosToSolve.push({
      id: selectedCombo.id,
      label: selectedCombo.name,
      factors: selectedCombo.factors,
      isServiceability: selectedCombo.isServiceability ?? selectedCombo.name.toLowerCase().includes('service'),
    });
  } else {
    combinations.forEach((c) => {
      combosToSolve.push({
        id: c.id,
        label: c.name,
        factors: c.factors,
        isServiceability: c.isServiceability ?? c.name.toLowerCase().includes('service'),
      });
    });
    if (!combosToSolve.some((c) => c.id === selectedCombo.id)) {
      combosToSolve.unshift({
        id: selectedCombo.id,
        label: selectedCombo.name,
        factors: selectedCombo.factors,
        isServiceability: selectedCombo.isServiceability ?? selectedCombo.name.toLowerCase().includes('service'),
      });
    }
    // Also solve each pure load case (unit factor) so ETABS users can inspect DL, LL, WL, EQ individually
    loadCases.forEach((lc) => {
      combosToSolve.push({
        id: `CASE_${lc.id}`,
        label: `Case: ${lc.name}`,
        factors: { [lc.id]: 1.0 },
        isServiceability: true,
        isRawCase: true,
      });
    });
  }

  // Helper to assemble F_uncon and per-member FEFs for any factors map
  const buildForceDataForFactors = (factors: Record<string, number>) => {
    const F_uncon = Array(numDof).fill(0);
    const memberFefs: { fLocalFefRaw: number[]; activeLocalLoads: { type: 'UDL' | 'Point'; wx: number; wy: number; wz: number; offset: number }[] }[] = [];

    for (const mem of memberList) {
      const props = getSectionProperties3D(mem.section);
      const combinedLoads: { type: 'UDL' | 'Point'; dir: FrameLoad['direction']; val: number; offset: number }[] = [];
      const eqLoads = equivalentFrameLoads[mem.frame.id] || mem.frame.loads;
      for (const l of eqLoads) {
        const factor = factors[l.loadCaseId] || 0;
        if (Math.abs(factor) > 1e-6) {
          combinedLoads.push({
            type: l.type,
            dir: l.direction,
            val: l.value * factor,
            offset: l.offset ?? 0.5,
          });
        }
      }
      for (const lc of loadCases) {
        const factor = factors[lc.id] || 0;
        const swMult = lc.selfWeightMultiplier;
        if (Math.abs(factor * swMult) > 1e-6) {
          const sw = props.A * mem.material.unitWeight;
          combinedLoads.push({
            type: 'UDL',
            dir: 'GlobalY',
            val: sw * factor * swMult,
            offset: 0,
          });
        }
      }

      const { fLocalFefRaw, fLocalFefEff, activeLocalLoads } = computeMemberLoadVectors(mem, combinedLoads);
      const fGlobalFef = transformVec12ToGlobal(fLocalFefEff, mem.axes.R);
      const dofs = [
        6 * mem.idxI, 6 * mem.idxI + 1, 6 * mem.idxI + 2, 6 * mem.idxI + 3, 6 * mem.idxI + 4, 6 * mem.idxI + 5,
        6 * mem.idxJ, 6 * mem.idxJ + 1, 6 * mem.idxJ + 2, 6 * mem.idxJ + 3, 6 * mem.idxJ + 4, 6 * mem.idxJ + 5,
      ];
      for (let r = 0; r < 12; r++) {
        F_uncon[dofs[r]] -= fGlobalFef[r];
      }
      memberFefs.push({ fLocalFefRaw, activeLocalLoads });
    }

    for (const j of joints) {
      const base = 6 * jointIdToIndex[j.id];
      for (const jl of j.loads) {
        const factor = factors[jl.loadCaseId] || 0;
        if (Math.abs(factor) > 1e-6) {
          F_uncon[base] += (jl.fx || 0) * factor;
          F_uncon[base + 1] += (jl.fy || 0) * factor;
          F_uncon[base + 2] += (jl.fz || 0) * factor;
          F_uncon[base + 3] += (jl.mx || 0) * factor;
          F_uncon[base + 4] += (jl.my || 0) * factor;
          F_uncon[base + 5] += (jl.mz || 0) * factor;
        }
      }
    }

    return { F_uncon, memberFefs };
  };

  // Locked mask in reduced DOF space (prevent single pin-released node from locking a shared rigid diaphragm master DOF)
  const reducedLocked = Array(diagMap.reducedDofCount).fill(false);
  const directLockedSet = new Set<number>();
  for (let d = 0; d < numDof; d++) {
    const terms = diagMap.fullToReduced[d];
    if (terms.length === 1 && terms[0].coeff === 1) {
      if (hardLockedDofs[d]) {
        reducedLocked[terms[0].idx] = true;
      } else if (solverLockedDofs[d]) {
        directLockedSet.add(terms[0].idx);
      }
    }
  }
  const diaphragmMasterIndices = new Set<number>();
  if (diagMap.active) {
    for (let d = 0; d < numDof; d++) {
      const terms = diagMap.fullToReduced[d];
      if (terms.length > 1) {
        terms.forEach((t) => diaphragmMasterIndices.add(t.idx));
      }
    }
  }
  directLockedSet.forEach((rIdx) => {
    if (!diaphragmMasterIndices.has(rIdx)) {
      reducedLocked[rIdx] = true;
    }
  });

  // Build reduced elastic diagonal & zero-pivot mask for linear solves
  const builtForces = combosToSolve.map((c) => buildForceDataForFactors(c.factors));
  const redDiagElastic = computeReducedElasticDiagonal(diagMap, memberList);
  const linearZeroLock = Array(diagMap.reducedDofCount).fill(false);
  for (let r = 0; r < diagMap.reducedDofCount; r++) {
    if (!reducedLocked[r] && Math.abs(redDiagElastic[r]) < 1e-11) {
      let hasForce = false;
      for (let bIdx = 0; bIdx < builtForces.length; bIdx++) {
        const fVec = builtForces[bIdx].F_uncon;
        let fRed = 0;
        if (!diagMap.active) {
          fRed = fVec[r];
        } else {
          for (let d = 0; d < numDof; d++) {
            const fv = fVec[d];
            if (fv === 0) continue;
            const terms = diagMap.fullToReduced[d];
            for (let t = 0; t < terms.length; t++) {
              if (terms[t].idx === r) fRed += terms[t].coeff * fv;
            }
          }
        }
        if (Math.abs(fRed) >= 1e-9) {
          hasForce = true;
          break;
        }
      }
      if (!hasForce) linearZeroLock[r] = true;
    }
  }

  const linearPattern = buildSkylinePattern(diagMap, reducedLocked, linearZeroLock, memberList);
  if (!linearPattern) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'Structural stiffness profile exceeds safe memory budget. Enable rigid diaphragms or simplify the mesh.',
    };
  }
  const linearAssembled = assembleAndFactorSkyline(linearPattern, diagMap, memberList, null);
  const linearFactor = linearAssembled.factor;
  const U_linearList = linearFactor
    ? builtForces.map((b) => solveSkylineRHS(linearFactor, diagMap, b.F_uncon))
    : null;

  if (!linearFactor || !U_linearList || U_linearList.some((u) => !u)) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'Structural model is unstable or singular. Check support boundary conditions, end releases, and frame connectivity.',
    };
  }

  const U_linearValid = U_linearList as number[][];
  const pDeltaPattern = linearPattern;

  // P-Delta refinement
  const tol = Math.max(1e-8, solverOptions?.tolerance || 1e-5);
  const maxIter = solverOptions?.maxIterations || 15;

  const caseResults: Record<string, SingleCaseResult> = {};

  for (let cIdx = 0; cIdx < combosToSolve.length; cIdx++) {
    const combo = combosToSolve[cIdx];
    const { F_uncon, memberFefs } = builtForces[cIdx];
    let U = U_linearValid[cIdx];
    let lastMemberKgList: (number[][] | null)[] | null = null;
    let lastMemberKgLocalList: (number[][] | null)[] | null = null;
    let pDeltaIterations = 0;

    if (pDeltaEnabled && !combo.isRawCase) {
      if (!pDeltaPattern) {
        return {
          isAnalyzed: false,
          selectedCombinationId: combinationId,
          displacements: {},
          reactions: {},
          frameForces: {},
          error: 'P-Delta stiffness profile exceeds safe memory budget.',
        };
      }
      let converged = false;
      let lastRelErr = 0;
      for (let iter = 1; iter <= maxIter; iter++) {
        pDeltaIterations = iter;
        const memberKgList: (number[][] | null)[] = new Array(memberList.length);
        const memberKgLocalList: (number[][] | null)[] = new Array(memberList.length);

        for (let mIdx = 0; mIdx < memberList.length; mIdx++) {
          const mem = memberList[mIdx];
          const dofs = mem.dofs;
          const uGlobal = dofs.map((d) => U[d]);
          const uLocalKept = transformVec12ToLocal(uGlobal, mem.axes.R);
          const uLocal = mem.recoverDisplacements(uLocalKept, memberFefs[mIdx].fLocalFefRaw);
          let f0 = 0;
          let f6 = 0;
          for (let c = 0; c < 12; c++) {
            f0 += mem.kLocalRaw[0][c] * uLocal[c];
            f6 += mem.kLocalRaw[6][c] * uLocal[c];
          }
          const N_i = -(f0 + memberFefs[mIdx].fLocalFefRaw[0]);
          const N_j = f6 + memberFefs[mIdx].fLocalFefRaw[6];
          const P_avg = 0.5 * (N_i + N_j);

          // Equivalent shear-wall panel diagonals (SW_*) represent continuum in-plane shear stiffness;
          // exclude them from K_g to prevent rigid-diaphragm wedging artifacts while real columns/beams/outriggers retain exact P-Delta.
          if (mem.frame.id.startsWith('SW_')) {
            memberKgList[mIdx] = null;
            memberKgLocalList[mIdx] = null;
            continue;
          }
          const kgLocalRaw = buildGeometricStiffness12(P_avg, mem.axes.L);
          const relIndices = getReleasedDofIndices(mem.frame);
          let kgLocalEff = kgLocalRaw;
          if (relIndices.length > 0) {
            const kCombRaw = mem.kLocalRaw.map((row, r) => row.map((v, c) => v + kgLocalRaw[r][c]));
            const { kEff: kCombEff } = condenseLocalReleases(kCombRaw, relIndices);
            kgLocalEff = kCombEff.map((row, r) => row.map((v, c) => v - mem.kLocalEff[r][c]));
          }
          memberKgLocalList[mIdx] = kgLocalRaw;
          memberKgList[mIdx] = transformMatrix12ToGlobal(kgLocalEff, mem.axes.R);
        }

        const pdAssembled = assembleAndFactorSkyline(pDeltaPattern, diagMap, memberList, memberKgList);
        if (!pdAssembled.factor) {
          return {
            isAnalyzed: false,
            selectedCombinationId: combinationId,
            displacements: {},
            reactions: {},
            frameForces: {},
            error: `Structure buckled or became unstable under P-Delta effects (${combo.label}).`,
          };
        }
        const U_next = solveSkylineRHS(pdAssembled.factor, diagMap, F_uncon);
        if (!U_next) {
          return {
            isAnalyzed: false,
            selectedCombinationId: combinationId,
            displacements: {},
            reactions: {},
            frameForces: {},
            error: `Structure buckled or became unstable under P-Delta effects (${combo.label}).`,
          };
        }

        // Belt-and-suspenders positive external work check (prevents inverted post-buckling solutions)
        let work = 0;
        let normF2 = 0;
        let normU2 = 0;
        for (let d = 0; d < numDof; d++) {
          const ud = U_next[d];
          if (ud !== 0) {
            work += F_uncon[d] * ud;
            normF2 += F_uncon[d] * F_uncon[d];
            normU2 += ud * ud;
          }
        }
        if (work < 0 && Math.abs(work) > 1e-9 * Math.sqrt(normF2 * normU2)) {
          return {
            isAnalyzed: false,
            selectedCombinationId: combinationId,
            displacements: {},
            reactions: {},
            frameForces: {},
            error: `Structure buckled or became unstable under P-Delta effects (${combo.label}).`,
          };
        }

        lastMemberKgList = memberKgList;
        lastMemberKgLocalList = memberKgLocalList;
        let maxDiff = 0;
        let maxNorm = 0;
        for (let d = 0; d < numDof; d++) {
          maxDiff = Math.max(maxDiff, Math.abs(U_next[d] - U[d]));
          maxNorm = Math.max(maxNorm, Math.abs(U_next[d]));
        }
        U = U_next;
        lastRelErr = maxDiff / Math.max(1e-9, maxNorm);
        if (lastRelErr < tol) {
          converged = true;
          break;
        }
      }
      if (!converged && lastRelErr > 1e-2) {
        return {
          isAnalyzed: false,
          selectedCombinationId: combinationId,
          displacements: {},
          reactions: {},
          frameForces: {},
          error: `P-Delta analysis failed to converge within ${maxIter} iterations (${combo.label}, residual ${(lastRelErr * 100).toFixed(2)}%). Frame may be near critical buckling load.`,
        };
      }
    }

    // Reactions: R = sum_m (kGlobal + kgGlobal) * uGlobal - F_uncon (sparse O(numMembers))
    const R_vec = Array(numDof).fill(0);
    for (let mIdx = 0; mIdx < memberList.length; mIdx++) {
      const mem = memberList[mIdx];
      const dofs = mem.dofs;
      const kEl = mem.kGlobal;
      const kg = lastMemberKgList ? lastMemberKgList[mIdx] : null;
      for (let r = 0; r < 12; r++) {
        let sum = 0;
        const kr = kEl[r];
        const kgr = kg ? kg[r] : null;
        for (let c = 0; c < 12; c++) {
          sum += (kgr ? kr[c] + kgr[c] : kr[c]) * U[dofs[c]];
        }
        R_vec[dofs[r]] += sum;
      }
    }
    for (let d = 0; d < numDof; d++) R_vec[d] -= F_uncon[d];

    const displacements: Record<string, JointDisplacementResult> = {};
    const reactions: Record<string, JointReactionResult> = {};
    for (const j of joints) {
      const base = 6 * jointIdToIndex[j.id];
      displacements[j.id] = {
        dx: U[base] * 1000,
        dy: U[base + 1] * 1000,
        dz: U[base + 2] * 1000,
        rx: U[base + 3],
        ry: U[base + 4],
        rz: U[base + 5],
      };

      if (j.support !== 'Free') {
        reactions[j.id] = {
          fx: supportRestrainedDofs[base] ? R_vec[base] : 0,
          fy: supportRestrainedDofs[base + 1] ? R_vec[base + 1] : 0,
          fz: supportRestrainedDofs[base + 2] && (is3D || isPlanarZY) ? R_vec[base + 2] : 0,
          mx: supportRestrainedDofs[base + 3] && (is3D || isPlanarZY) ? R_vec[base + 3] : 0,
          my: supportRestrainedDofs[base + 4] && is3D ? R_vec[base + 4] : 0,
          mz: supportRestrainedDofs[base + 5] ? R_vec[base + 5] : 0,
        };
      } else {
        reactions[j.id] = { fx: 0, fy: 0, fz: 0, mx: 0, my: 0, mz: 0 };
      }
    }

    const frameForces: Record<string, FrameForcesResult> = {};
    for (let mIdx = 0; mIdx < memberList.length; mIdx++) {
      const mem = memberList[mIdx];
      frameForces[mem.frame.id] = evaluateMemberStations(
        mem,
        U,
        memberFefs[mIdx].fLocalFefRaw,
        memberFefs[mIdx].activeLocalLoads,
        jointsMap,
        jointDegrees,
        lastMemberKgLocalList ? lastMemberKgLocalList[mIdx] : null
      );
    }

    caseResults[combo.id] = {
      caseOrComboId: combo.id,
      label: combo.label,
      isServiceability: combo.isServiceability,
      displacements,
      reactions,
      frameForces,
      pDeltaActive: pDeltaEnabled,
      pDeltaIterations,
    };
  }

  // Evaluate Code Design across ULS combinations (+ SLS deflection check for Steel)
  const ulsCombos = combosToSolve.filter((c) => !c.isServiceability && !c.isRawCase);
  const strengthCombos = ulsCombos.length > 0 ? ulsCombos : combosToSolve.filter((c) => !c.isRawCase);
  const slsCombos = combosToSolve.filter((c) => c.isServiceability && !c.isRawCase);

  const isConcreteWSD = concreteCode === 'IS 456 (India) - Working Stress Design';
  const isSteelWSD = steelCode === 'IS 800 (India) - Working Stress Design';
  const nonRawCombos = combosToSolve.filter((c) => !c.isRawCase);
  const wsdCombos = slsCombos.length > 0 ? slsCombos : nonRawCombos;

  const governingDesignByFrame: Record<string, FrameDesignResult> = {};

  for (const mem of memberList) {
    const fId = mem.frame.id;
    const hasSupportingSlab = slabSupportedFrameIds.has(fId);
    const kInfo = effLengthMap.get(fId);
    const isCantilever =
      ((jointDegrees.get(mem.frame.nodeJ) || 0) <= 1 && jointsMap.get(mem.frame.nodeJ)?.support === 'Free') ||
      ((jointDegrees.get(mem.frame.nodeI) || 0) <= 1 && jointsMap.get(mem.frame.nodeI)?.support === 'Free');
    const useWsdCombos =
      (mem.material.type === 'Concrete' && isConcreteWSD) ||
      (mem.material.type === 'Steel' && isSteelWSD);
    const evalCombos = useWsdCombos ? wsdCombos : strengthCombos;

    // Find worst chord-relative SLS deflection across serviceability combinations
    let slsMaxDeflMm: number | undefined = undefined;
    if (slsCombos.length > 0) {
      slsMaxDeflMm = 0;
      for (const sc of slsCombos) {
        const ff = caseResults[sc.id]?.frameForces[fId];
        if (ff) slsMaxDeflMm = Math.max(slsMaxDeflMm, ff.maxRelDeflection ?? ff.maxDeflection);
      }
    }

    let worstDesign: FrameDesignResult | null = null;
    for (const uc of evalCombos) {
      const ff = caseResults[uc.id]?.frameForces[fId];
      if (!ff) continue;
      const dRes = checkFrameCapacity(
        mem.frame,
        mem.section,
        mem.material,
        mem.axes.L,
        ff.stations,
        steelCode,
        concreteCode,
        designSpecs,
        safetyFactors,
        is3D || isPlanarZY,
        {
          hasSupportingSlab,
          slsMaxDeflectionMm: slsMaxDeflMm,
          governingComboId: uc.id,
          governingComboName: uc.label,
          computedKz: kInfo?.computedKz,
          computedKy: kInfo?.computedKy,
          computedIsSway: kInfo?.computedIsSway,
          isCantilever,
          clearLengthM: kInfo?.clearLengthM,
          clearLengthZ: kInfo?.clearLengthZ,
          clearLengthY: kInfo?.clearLengthY,
          endSupportDepthI: kInfo?.endSupportDepthI,
          endSupportDepthJ: kInfo?.endSupportDepthJ,
          pDeltaActive: pDeltaEnabled,
        }
      );
      ff.design = dRes;
      if (!worstDesign || dRes.ratio > worstDesign.ratio) {
        worstDesign = dRes;
      }
    }

    if (worstDesign) {
      governingDesignByFrame[fId] = worstDesign;
      // Attach governing design onto ALL solved combinations so Display 'Design' shows true worst-case ratio regardless of active combo view!
      for (const sc of combosToSolve) {
        const ff = caseResults[sc.id]?.frameForces[fId];
        if (ff) {
          ff.design = worstDesign;
        }
      }
    }
  }

  // Build 'ENVELOPE' summary result if multiple combos exist
  if (combosToSolve.length > 1) {
    const envDisps: Record<string, JointDisplacementResult> = {};
    const envReacts: Record<string, JointReactionResult> = {};
    const envFrameForces: Record<string, FrameForcesResult> = {};

    const pickAbsMax = (a: number, b: number) => (Math.abs(a) >= Math.abs(b) ? a : b);

    for (const j of joints) {
      let dx = 0, dy = 0, dz = 0, rx = 0, ry = 0, rz = 0;
      let rfx = 0, rfy = 0, rfz = 0, rmx = 0, rmy = 0, rmz = 0;
      for (const uc of strengthCombos) {
        const cr = caseResults[uc.id];
        if (!cr) continue;
        const d = cr.displacements[j.id];
        const r = cr.reactions[j.id];
        if (d) {
          dx = pickAbsMax(dx, d.dx); dy = pickAbsMax(dy, d.dy); dz = pickAbsMax(dz, d.dz || 0);
          rx = pickAbsMax(rx, d.rx || 0); ry = pickAbsMax(ry, d.ry || 0); rz = pickAbsMax(rz, d.rz);
        }
        if (r) {
          rfx = pickAbsMax(rfx, r.fx); rfy = pickAbsMax(rfy, r.fy); rfz = pickAbsMax(rfz, r.fz || 0);
          rmx = pickAbsMax(rmx, r.mx || 0); rmy = pickAbsMax(rmy, r.my || 0); rmz = pickAbsMax(rmz, r.mz);
        }
      }
      envDisps[j.id] = { dx, dy, dz, rx, ry, rz };
      envReacts[j.id] = { fx: rfx, fy: rfy, fz: rfz, mx: rmx, my: rmy, mz: rmz };
    }

    for (const mem of memberList) {
      const fId = mem.frame.id;
      const firstFf = caseResults[selectedCombo.id]?.frameForces[fId];
      if (!firstFf) continue;
      const stations: FrameStationResult[] = firstFf.stations.map((st, sIdx) => {
        let ax = 0, sh = 0, shZ = 0, tor = 0, mom = 0, momY = 0, def = 0, defZ = 0, relDef = 0, relDefZ = 0;
        for (const uc of strengthCombos) {
          const s = caseResults[uc.id]?.frameForces[fId]?.stations[sIdx];
          if (!s) continue;
          ax = pickAbsMax(ax, s.axial);
          sh = pickAbsMax(sh, s.shear);
          shZ = pickAbsMax(shZ, s.shearZ || 0);
          tor = pickAbsMax(tor, s.torsion || 0);
          mom = pickAbsMax(mom, s.moment);
          momY = pickAbsMax(momY, s.momentY || 0);
          def = pickAbsMax(def, s.deflection);
          defZ = pickAbsMax(defZ, s.deflectionZ || 0);
          relDef = pickAbsMax(relDef, s.relDeflection ?? s.deflection);
          relDefZ = pickAbsMax(relDefZ, s.relDeflectionZ ?? s.deflectionZ ?? 0);
        }
        return { x: st.x, axial: ax, shear: sh, shearZ: shZ, torsion: tor, moment: mom, momentY: momY, deflection: def, deflectionZ: defZ, relDeflection: relDef, relDeflectionZ: relDefZ };
      });
      envFrameForces[fId] = {
        frameId: fId,
        stations,
        maxAxial: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxAxial || 0)),
        minAxial: Math.min(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.minAxial ?? 0)),
        maxTension: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxTension ?? 0)),
        maxShear: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxShear || 0)),
        maxShearZ: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxShearZ || 0)),
        maxMoment: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxMoment || 0)),
        maxMomentY: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxMomentY || 0)),
        maxTorsion: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxTorsion || 0)),
        maxDeflection: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxDeflection || 0)),
        maxRelDeflection: Math.max(...strengthCombos.map((uc) => caseResults[uc.id]?.frameForces[fId]?.maxRelDeflection ?? caseResults[uc.id]?.frameForces[fId]?.maxDeflection ?? 0)),
        design: governingDesignByFrame[fId],
      };
    }

    caseResults['ENVELOPE'] = {
      caseOrComboId: 'ENVELOPE',
      label: 'Design Envelope (All ULS Combos)',
      displacements: envDisps,
      reactions: envReacts,
      frameForces: envFrameForces,
      pDeltaActive: pDeltaEnabled,
    };
  }

  // Modal & Story Drift checks (reuses the cached Cholesky skyline factor!)
  const runModal = solverOptions?.runModal !== false;
  const { modalResults, massSummary } = runModal
    ? runModalAnalysis(
        joints,
        frames,
        slabs,
        materials,
        sections,
        loadCases,
        numDof,
        solverLockedDofs,
        isPlanarXY,
        isPlanarZY,
        (unitLoads) => {
          const sols = unitLoads.map((u) => solveSkylineRHS(linearFactor, diagMap, u));
          return sols.some((s) => !s) ? null : (sols as number[][]);
        }
      )
    : { modalResults: [], massSummary: { totalDeadWeightKN: 0, totalSeismicWeightKN: 0, centerOfMass: { x: 0, z: 0 } } };

  const storyDrifts = computeStoryDrifts(joints, caseResults, selectedCombo.id, loadCases, combosToSolve);
  const activeRes = caseResults[selectedCombo.id];
  const tallBuildingSummary = computeTallBuildingSummary({
    joints,
    frames,
    sections,
    materials,
    loadCases,
    combosToSolve,
    caseResults,
    activeRes,
    storyDrifts,
    modalResults,
    isPlanarXY,
    isPlanarZY,
    pDeltaEnabled,
    useCrackedStiffness: Boolean(solverOptions?.useCrackedStiffness),
  });

  return {
    isAnalyzed: true,
    is3D,
    pDeltaActive: pDeltaEnabled,
    pDeltaIterations: activeRes.pDeltaIterations || 0,
    rigidDiaphragmActive: diagMap.active,
    selectedCombinationId: selectedCombo.id,
    displacements: activeRes.displacements,
    reactions: activeRes.reactions,
    frameForces: activeRes.frameForces,
    caseResults,
    modalResults,
    storyDrifts,
    tallBuildingSummary,
    massSummary,
  };
}
