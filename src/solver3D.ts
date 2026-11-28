import {
  AnalysisResults,
  ConcreteCode,
  DesignSafetyFactors,
  Frame,
  FrameForcesResult,
  FrameLoad,
  FrameStationResult,
  Joint,
  JointDisplacementResult,
  JointReactionResult,
  LoadCase,
  LoadCombination,
  Material,
  RCDesignSpecs,
  Section,
  Slab,
  SolverOptions,
  SteelCode,
} from './types';
import { checkFrameCapacity, getSectionProperties3D } from './lib/designEngine';

interface LocalMemberAxes {
  L: number;
  R: number[][]; // 3x3 rotation matrix [ex; ey; ez]
}

function computeMemberAxes(nodeI: Joint, nodeJ: Joint): LocalMemberAxes | null {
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
    // Vertical member: reference vector V_ref = [0, 0, 1] (+Z)
    // ey = normalize(V_ref x ex) => for upward column [0, 1, 0], ey = [-1, 0, 0], ez = [0, 0, 1]
    const cy = dy >= 0 ? 1 : -1;
    ey = [-cy, 0, 0];
    ez = [0, 0, 1];
  } else {
    // Non-vertical member: ez = normalize(ex x [0, 1, 0])
    const crossZ = [-ex[2], 0, ex[0]];
    const normZ = Math.hypot(crossZ[0], crossZ[2]);
    ez = [crossZ[0] / normZ, 0, crossZ[2] / normZ];
    // ey = ez x ex (guaranteed to have positive global Y component)
    ey = [
      ez[1] * ex[2] - ez[2] * ex[1],
      ez[2] * ex[0] - ez[0] * ex[2],
      ez[0] * ex[1] - ez[1] * ex[0],
    ];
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
  // duz/dx' = -ry => coupling terms have opposite sign from x'-y'
  k[2][2] = ay1;   k[2][4] = -ay2;  k[2][8] = -ay1;  k[2][10] = -ay2;
  k[4][2] = -ay2;  k[4][4] = ay3;   k[4][8] = ay2;   k[4][10] = ay4;
  k[8][2] = -ay1;  k[8][4] = ay2;   k[8][8] = ay1;   k[8][10] = ay2;
  k[10][2] = -ay2; k[10][4] = ay4;  k[10][8] = ay2;  k[10][10] = ay3;

  return k;
}

function buildGeometricStiffness12(P_tension: number, L: number): number[][] {
  // P_tension > 0 stiffens, P_tension < 0 (compression) softens
  const kg = Array.from({ length: 12 }, () => Array(12).fill(0));
  const c1 = (6 * P_tension) / (5 * L);
  const c2 = P_tension / 10;
  const c3 = (2 * P_tension * L) / 15;
  const c4 = -(P_tension * L) / 30;

  // x'-y' plane (1, 5, 7, 11)
  kg[1][1] = c1;  kg[1][5] = c2;   kg[1][7] = -c1; kg[1][11] = c2;
  kg[5][1] = c2;  kg[5][5] = c3;   kg[5][7] = -c2; kg[5][11] = c4;
  kg[7][1] = -c1; kg[7][5] = -c2;  kg[7][7] = c1;  kg[7][11] = -c2;
  kg[11][1] = c2; kg[11][5] = c4;  kg[11][7] = -c2; kg[11][11] = c3;

  // x'-z' plane (2, 4, 8, 10)
  kg[2][2] = c1;   kg[2][4] = -c2;  kg[2][8] = -c1;  kg[2][10] = -c2;
  kg[4][2] = -c2;  kg[4][4] = c3;   kg[4][8] = c2;   kg[4][10] = c4;
  kg[8][2] = -c1;  kg[8][4] = c2;   kg[8][8] = c1;   kg[8][10] = c2;
  kg[10][2] = -c2; kg[10][4] = c4;  kg[10][8] = c2;  kg[10][10] = c3;

  return kg;
}

/**
 * Block-diagonal transformation: kGlobal = T^T * kLocal * T where T = diag(R, R, R, R).
 */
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
): Record<string, FrameLoad[]> {
  const map: Record<string, FrameLoad[]> = {};
  for (const f of frames) {
    map[f.id] = [...f.loads];
  }

  if (!slabs || slabs.length === 0) return map;

  const jointById = new Map(joints.map((j) => [j.id, j]));

  for (const slab of slabs) {
    const slabJoints = slab.nodeIds.map((id) => jointById.get(id)).filter(Boolean) as Joint[];
    if (slabJoints.length < 3) continue;

    // Polygon area in X-Z plane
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

    const frameLengths = perimeterFrames.map((f) => {
      const ji = jointById.get(f.nodeI)!;
      const jj = jointById.get(f.nodeJ)!;
      return Math.hypot(ji.x - jj.x, ji.y - jj.y, (ji.z || 0) - (jj.z || 0));
    });
    const totalLength = frameLengths.reduce((s, len) => s + len, 0);
    if (totalLength <= 1e-6) continue;

    // Collect effective area loads (explicit slab loads + self weight from section if active)
    const effectiveAreaLoads: { value: number; loadCaseId: string; id: string }[] = slab.loads.map((sl) => ({
      id: sl.id,
      value: sl.value,
      loadCaseId: sl.loadCaseId,
    }));

    const slabSection = sections.find((s) => s.id === slab.sectionId);
    const slabMat = slabSection ? materials.find((m) => m.id === slabSection.materialId) : undefined;
    if (slabSection && slabMat) {
      const slabWeightPerM2 = (slabSection.depth || 0.15) * slabMat.unitWeight;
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

    const isFourEdgeRect = perimeterFrames.length === 4;
    let shortLen = 0;
    let longLen = 0;
    if (isFourEdgeRect) {
      shortLen = Math.min(...frameLengths);
      longLen = Math.max(...frameLengths);
    }

    for (const sLoad of effectiveAreaLoads) {
      const q = sLoad.value; // kN/m²
      if (Math.abs(q) < 1e-9) continue;

      if (isFourEdgeRect && shortLen > 1e-4) {
        const r = longLen / shortLen;
        const isOneWay = r >= 2.0;

        perimeterFrames.forEach((pf, idx) => {
          const len = frameLengths[idx];
          const isShortEdge = Math.abs(len - shortLen) <= 0.05 * longLen && Math.abs(shortLen - longLen) > 1e-3;
          let wPerM = 0;

          if (Math.abs(shortLen - longLen) <= 1e-3) {
            // Square slab: 4 equal triangular tributaries (Area/4 per edge -> q * L / 4)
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

  return map;
}

/**
 * Gaussian elimination with scaled partial pivoting. Returns null on singular/unstable matrix.
 */
function solveLinearSystem(A: number[][], B: number[]): number[] | null {
  const n = B.length;
  if (n === 0) return [];

  const a = A.map((row) => [...row]);
  const b = [...B];

  // Row scaling factors to handle mixed axial/bending/rotational magnitudes reliably
  const rowScale = Array(n).fill(1);
  for (let i = 0; i < n; i++) {
    let maxRow = 0;
    for (let j = 0; j < n; j++) {
      const val = Math.abs(a[i][j]);
      if (val > maxRow) maxRow = val;
    }
    if (maxRow < 1e-12) return null;
    rowScale[i] = maxRow;
  }

  for (let i = 0; i < n; i++) {
    let maxRatio = 0;
    let maxRow = i;
    for (let k = i; k < n; k++) {
      const ratio = Math.abs(a[k][i]) / rowScale[k];
      if (ratio > maxRatio) {
        maxRatio = ratio;
        maxRow = k;
      }
    }

    if (maxRatio < 1e-11 || Math.abs(a[maxRow][i]) < 1e-12) {
      return null;
    }

    if (maxRow !== i) {
      const tmpRow = a[maxRow];
      a[maxRow] = a[i];
      a[i] = tmpRow;

      const tmpB = b[maxRow];
      b[maxRow] = b[i];
      b[i] = tmpB;

      const tmpS = rowScale[maxRow];
      rowScale[maxRow] = rowScale[i];
      rowScale[i] = tmpS;
    }

    const pivot = a[i][i];
    for (let k = i + 1; k < n; k++) {
      const factor = a[k][i] / pivot;
      if (Math.abs(factor) < 1e-16) continue;
      a[k][i] = 0;
      for (let j = i + 1; j < n; j++) {
        a[k][j] -= factor * a[i][j];
      }
      b[k] -= factor * b[i];
    }
  }

  const x = Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let sum = b[i];
    for (let j = i + 1; j < n; j++) {
      sum -= a[i][j] * x[j];
    }
    if (Math.abs(a[i][i]) < 1e-12) return null;
    x[i] = sum / a[i][i];
    if (!Number.isFinite(x[i])) return null;
  }

  return x;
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
  kLocal: number[][];
  fLocalFef: number[];
  activeLocalLoads: { type: 'UDL' | 'Point'; wx: number; wy: number; wz: number; offset: number }[];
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
  const selectedCombo = combinations.find((c) => c.id === combinationId);
  if (!selectedCombo) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'Selected load combination not found.',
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

  const equivalentFrameLoads = distributeSlabLoadsToFrames(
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
  const K_elastic: number[][] = Array.from({ length: numDof }, () => Array(numDof).fill(0));
  const F_uncon: number[] = Array(numDof).fill(0);

  const connectedJointIds = new Set<string>();
  const memberList: MemberAssemblyData[] = [];

  for (const frame of frames) {
    const nodeI = jointById.get(frame.nodeI);
    const nodeJ = jointById.get(frame.nodeJ);
    if (!nodeI || !nodeJ) continue;

    const axes = computeMemberAxes(nodeI, nodeJ);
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

    const E = material.E * 1e6; // GPa -> kN/m²
    const nu = material.type === 'Steel' ? 0.30 : 0.20;
    const G = E / (2 * (1 + nu));
    const L = axes.L;

    const kLocal = buildLocalStiffness12(props.A, props.Iz, props.Iy, props.J, E, G, L);
    const kGlobal = transformMatrix12ToGlobal(kLocal, axes.R);

    const dofs = [
      6 * idxI, 6 * idxI + 1, 6 * idxI + 2, 6 * idxI + 3, 6 * idxI + 4, 6 * idxI + 5,
      6 * idxJ, 6 * idxJ + 1, 6 * idxJ + 2, 6 * idxJ + 3, 6 * idxJ + 4, 6 * idxJ + 5,
    ];

    for (let r = 0; r < 12; r++) {
      const gr = dofs[r];
      for (let c = 0; c < 12; c++) {
        K_elastic[gr][dofs[c]] += kGlobal[r][c];
      }
    }

    // Collect combined member loads
    const combinedLoads: { type: 'UDL' | 'Point'; dir: FrameLoad['direction']; val: number; offset: number }[] = [];
    const eqLoads = equivalentFrameLoads[frame.id] || frame.loads;
    for (const l of eqLoads) {
      const factor = selectedCombo.factors[l.loadCaseId] || 0;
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
      const factor = selectedCombo.factors[lc.id] || 0;
      const swMult = lc.selfWeightMultiplier;
      if (Math.abs(factor * swMult) > 1e-6) {
        const sw = props.A * material.unitWeight; // kN/m
        combinedLoads.push({
          type: 'UDL',
          dir: 'GlobalY',
          val: sw * factor * swMult,
          offset: 0,
        });
      }
    }

    const fLocalFef = Array(12).fill(0);
    const activeLocalLoads: { type: 'UDL' | 'Point'; wx: number; wy: number; wz: number; offset: number }[] = [];

    for (const load of combinedLoads) {
      const { wx, wy, wz } = projectLoadToLocal(load.dir, load.val, axes.R);

      if (load.type === 'UDL') {
        const Ai = (-wx * L) / 2;
        const Aj = (-wx * L) / 2;

        // x'-y' plane FEF
        const Vyi = (-wy * L) / 2;
        const Mzi = (-wy * L * L) / 12;
        const Vyj = (-wy * L) / 2;
        const Mzj = (wy * L * L) / 12;

        // x'-z' plane FEF (rz -> -ry)
        const Vzi = (-wz * L) / 2;
        const Myi = (wz * L * L) / 12;
        const Vzj = (-wz * L) / 2;
        const Myj = (-wz * L * L) / 12;

        fLocalFef[0] += Ai;  fLocalFef[1] += Vyi; fLocalFef[2] += Vzi;
        fLocalFef[4] += Myi; fLocalFef[5] += Mzi;
        fLocalFef[6] += Aj;  fLocalFef[7] += Vyj; fLocalFef[8] += Vzj;
        fLocalFef[10] += Myj; fLocalFef[11] += Mzj;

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

        fLocalFef[0] += Ai;  fLocalFef[1] += Vyi; fLocalFef[2] += Vzi;
        fLocalFef[4] += Myi; fLocalFef[5] += Mzi;
        fLocalFef[6] += Aj;  fLocalFef[7] += Vyj; fLocalFef[8] += Vzj;
        fLocalFef[10] += Myj; fLocalFef[11] += Mzj;

        activeLocalLoads.push({ type: 'Point', wx, wy, wz, offset: aRatio });
      }
    }

    const fGlobalFef = transformVec12ToGlobal(fLocalFef, axes.R);
    for (let r = 0; r < 12; r++) {
      F_uncon[dofs[r]] -= fGlobalFef[r];
    }

    memberList.push({
      frame,
      section,
      material,
      idxI,
      idxJ,
      axes,
      E,
      Iz: props.Iz,
      Iy: props.Iy,
      kLocal,
      fLocalFef,
      activeLocalLoads,
    });
  }

  // Nodal joint loads
  for (const j of joints) {
    const base = 6 * jointIdToIndex[j.id];
    let hasNonZeroLoad = false;
    for (const jl of j.loads) {
      const factor = selectedCombo.factors[jl.loadCaseId] || 0;
      if (Math.abs(factor) > 1e-6) {
        const fx = (jl.fx || 0) * factor;
        const fy = (jl.fy || 0) * factor;
        const fz = (jl.fz || 0) * factor;
        const mx = (jl.mx || 0) * factor;
        const my = (jl.my || 0) * factor;
        const mz = (jl.mz || 0) * factor;

        if (Math.hypot(fx, fy, fz, mx, my, mz) > 1e-9) hasNonZeroLoad = true;
        F_uncon[base] += fx;
        F_uncon[base + 1] += fy;
        F_uncon[base + 2] += fz;
        F_uncon[base + 3] += mx;
        F_uncon[base + 4] += my;
        F_uncon[base + 5] += mz;
      }
    }
    if (hasNonZeroLoad && !connectedJointIds.has(j.id)) {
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

  // Support restraints + planar/orphan constraints
  const supportRestrainedDofs: boolean[] = Array(numDof).fill(false);
  const solverLockedDofs: boolean[] = Array(numDof).fill(false);

  for (const j of joints) {
    const base = 6 * jointIdToIndex[j.id];

    if (j.support === 'Fixed') {
      for (let d = 0; d < 6; d++) supportRestrainedDofs[base + d] = true;
    } else if (j.support === 'Pinned') {
      supportRestrainedDofs[base] = true;     // ux
      supportRestrainedDofs[base + 1] = true; // uy
      supportRestrainedDofs[base + 2] = true; // uz
    } else if (j.support === 'RollerX') {
      supportRestrainedDofs[base + 1] = true; // uy
    } else if (j.support === 'RollerY') {
      supportRestrainedDofs[isPlanarZY ? base + 2 : base] = true; // ux (or uz in ZY view)
    }

    for (let d = 0; d < 6; d++) {
      if (supportRestrainedDofs[base + d]) solverLockedDofs[base + d] = true;
    }

    // Lock out-of-plane DOFs automatically for strictly planar 2D models
    if (isPlanarXY) {
      solverLockedDofs[base + 2] = true; // uz
      solverLockedDofs[base + 3] = true; // rx
      solverLockedDofs[base + 4] = true; // ry
    } else if (isPlanarZY) {
      solverLockedDofs[base] = true;     // ux
      solverLockedDofs[base + 4] = true; // ry
      solverLockedDofs[base + 5] = true; // rz
    }

    // Isolate genuinely unloaded orphan construction joints
    if (!connectedJointIds.has(j.id)) {
      for (let d = 0; d < 6; d++) solverLockedDofs[base + d] = true;
    }
  }

  const applyBoundaryConditionsAndSolve = (K_mat: number[][]): number[] | null => {
    const K_mod = K_mat.map((row) => [...row]);
    const F_mod = [...F_uncon];
    for (let d = 0; d < numDof; d++) {
      if (solverLockedDofs[d]) {
        for (let c = 0; c < numDof; c++) {
          K_mod[d][c] = 0;
        }
        K_mod[d][d] = 1.0;
        F_mod[d] = 0.0;
      }
    }
    return solveLinearSystem(K_mod, F_mod);
  };

  let U = applyBoundaryConditionsAndSolve(K_elastic);
  if (!U) {
    return {
      isAnalyzed: false,
      selectedCombinationId: combinationId,
      displacements: {},
      reactions: {},
      frameForces: {},
      error: 'Structural model is unstable or singular. Check support boundary conditions and frame connectivity.',
    };
  }

  // Optional Second-Order P-Delta Iteration
  const pDeltaEnabled = Boolean(solverOptions?.pDelta);
  const tol = Math.max(1e-8, solverOptions?.tolerance || 1e-5);
  const maxIter = solverOptions?.maxIterations || 15;
  let pDeltaIterations = 0;

  if (pDeltaEnabled) {
    for (let iter = 1; iter <= maxIter; iter++) {
      pDeltaIterations = iter;
      const K_total = K_elastic.map((row) => [...row]);

      for (const mem of memberList) {
        const dofs = [
          6 * mem.idxI, 6 * mem.idxI + 1, 6 * mem.idxI + 2, 6 * mem.idxI + 3, 6 * mem.idxI + 4, 6 * mem.idxI + 5,
          6 * mem.idxJ, 6 * mem.idxJ + 1, 6 * mem.idxJ + 2, 6 * mem.idxJ + 3, 6 * mem.idxJ + 4, 6 * mem.idxJ + 5,
        ];
        const uGlobal = dofs.map((d) => U![d]);
        const uLocal = transformVec12ToLocal(uGlobal, mem.axes.R);
        // Average axial tension in member
        let f0 = 0;
        let f6 = 0;
        for (let c = 0; c < 12; c++) {
          f0 += mem.kLocal[0][c] * uLocal[c];
          f6 += mem.kLocal[6][c] * uLocal[c];
        }
        const N_i = -(f0 + mem.fLocalFef[0]);
        const N_j = f6 + mem.fLocalFef[6];
        const P_avg = 0.5 * (N_i + N_j);

        const kgLocal = buildGeometricStiffness12(P_avg, mem.axes.L);
        const kgGlobal = transformMatrix12ToGlobal(kgLocal, mem.axes.R);
        for (let r = 0; r < 12; r++) {
          const gr = dofs[r];
          for (let c = 0; c < 12; c++) {
            K_total[gr][dofs[c]] += kgGlobal[r][c];
          }
        }
      }

      const U_next = applyBoundaryConditionsAndSolve(K_total);
      if (!U_next) {
        return {
          isAnalyzed: false,
          selectedCombinationId: combinationId,
          displacements: {},
          reactions: {},
          frameForces: {},
          error: 'Structure buckled or became unstable under P-Delta second-order effects.',
        };
      }

      let maxDiff = 0;
      let maxNorm = 0;
      for (let d = 0; d < numDof; d++) {
        maxDiff = Math.max(maxDiff, Math.abs(U_next[d] - U[d]));
        maxNorm = Math.max(maxNorm, Math.abs(U_next[d]));
      }
      U = U_next;
      if (maxDiff / Math.max(1e-9, maxNorm) < tol) break;
    }
  }

  // Reactions: R = K_elastic * U - F_uncon
  const R_vec = Array(numDof).fill(0);
  for (let r = 0; r < numDof; r++) {
    let sum = 0;
    for (let c = 0; c < numDof; c++) {
      sum += K_elastic[r][c] * U[c];
    }
    R_vec[r] = sum - F_uncon[r];
  }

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

  // Member Forces & Code Capacity Checks
  const frameForces: Record<string, FrameForcesResult> = {};

  for (const mem of memberList) {
    const { frame, section, material, idxI, idxJ, axes, E, Iz, Iy, kLocal, fLocalFef, activeLocalLoads } = mem;
    const L = axes.L;
    const EIz = E * Iz;
    const EIy = E * Iy;

    const uGlobal = [
      U[6 * idxI], U[6 * idxI + 1], U[6 * idxI + 2], U[6 * idxI + 3], U[6 * idxI + 4], U[6 * idxI + 5],
      U[6 * idxJ], U[6 * idxJ + 1], U[6 * idxJ + 2], U[6 * idxJ + 3], U[6 * idxJ + 4], U[6 * idxJ + 5],
    ];
    const uLocal = transformVec12ToLocal(uGlobal, axes.R);

    const fLocal = Array(12).fill(0);
    for (let r = 0; r < 12; r++) {
      let sum = fLocalFef[r];
      for (let c = 0; c < 12; c++) {
        sum += kLocal[r][c] * uLocal[c];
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
    let maxTorsion = Math.abs(Ti);
    let maxDeflection = 0;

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

      const defY_mm = (defLocalY_nodal + loadDefY) * 1000;
      const defZ_mm = (defLocalZ_nodal + loadDefZ) * 1000;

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
      });

      maxAxial = Math.max(maxAxial, Math.abs(axForce));
      minAxial = Math.min(minAxial, axForce);
      maxTension = Math.max(maxTension, axForce);
      maxShear = Math.max(maxShear, Math.abs(vyForce));
      maxShearZ = Math.max(maxShearZ, Math.abs(vzForce));
      maxMoment = Math.max(maxMoment, Math.abs(mzForce));
      maxMomentY = Math.max(maxMomentY, Math.abs(myForce));
      maxDeflection = Math.max(maxDeflection, Math.hypot(defY_mm, defZ_mm));
    }

    const designResult = checkFrameCapacity(
      frame,
      section,
      material,
      L,
      stations,
      steelCode,
      concreteCode,
      designSpecs,
      safetyFactors,
      is3D || isPlanarZY
    );

    frameForces[frame.id] = {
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
      design: designResult,
    };
  }

  return {
    isAnalyzed: true,
    is3D,
    pDeltaActive: pDeltaEnabled,
    pDeltaIterations,
    selectedCombinationId: combinationId,
    displacements,
    reactions,
    frameForces,
  };
}
