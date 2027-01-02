import { AnalysisResults, Frame, Joint, Section } from '../types';
import { getIS456TauC } from './designEngine';

export interface FootingDesign {
  jointId: string;
  x: number;
  z: number;
  P: number; // kN
  Pu: number; // kN
  A_req: number; // m²
  sideRounded: number; // m
  area: number; // m²
  actualPressure: number; // kN/m² (including 10% self-weight surcharge)
  sbcStatus: 'PASS' | 'FAIL';
  astRequired: number; // mm²/m
  spacingRounded: number; // mm
  punchingStress: number; // MPa
  punchingLimit: number; // MPa
  oneWayShearStress: number; // MPa
  oneWayShearLimit?: number; // MPa
  oneWayShearFail?: boolean;
  momentFail?: boolean;
  overallStatus?: 'PASS' | 'FAIL';
  concreteVol: number; // m³
  steelWeight: number; // kg
  colSizeM: number; // m
  mx?: number; // kNm (about X axis, eccentricity along Z)
  mz?: number; // kNm (about Z axis, eccentricity along X)
  upliftForceKN?: number; // max net uplift tension across real SLS/ULS combos
  upliftFail?: boolean;
  overturningFail?: boolean;
}

export interface StripFootingDesign {
  id: string;
  joints: string[]; // member support joints included
  length: number; // m
  P_total: number; // kN
  Pu_total: number; // kN
  widthRequired: number; // m
  widthProvided: number; // m
  area: number; // m²
  actualPressure: number; // kN/m²
  sbcStatus: 'PASS' | 'FAIL';
  D_mm: number; // mm
  d_eff_mm: number; // mm
  astTransverse: number; // mm²/m
  spacingTransverse: number; // mm
  punchingStress: number; // MPa (one-way critical shear)
  oneWayShearLimit: number; // MPa (IS 456 Table 19 tau_c)
  momentFail: boolean;
  overallStatus: 'PASS' | 'FAIL';
  concreteVol: number; // m³
  steelWeight: number; // kg
}

export interface RaftFootingDesign {
  length: number; // m (along X)
  width: number; // m (along Z)
  area: number; // m²
  P_total: number; // kN
  Pu_total: number; // kN
  actualPressure: number; // kN/m²
  sbcStatus: 'PASS' | 'FAIL';
  D_mm: number; // mm
  d_eff_mm: number; // mm
  astRequiredDir1: number; // mm²/m
  astRequiredDir2: number; // mm²/m
  spacingDir1: number; // mm
  spacingDir2: number; // mm
  concreteVol: number; // m³
  steelWeight: number; // kg
  momentFail?: boolean;
  overallStatus?: 'PASS' | 'FAIL';
}

export interface FoundationReport {
  selectedType: 'Isolated' | 'Strip' | 'Raft' | 'Pile';
  autoType: 'Isolated' | 'Strip' | 'Raft' | 'Pile';
  reasoning: string;
  isolated: {
    designs: FootingDesign[];
    criticalDesign: FootingDesign;
    totalConcreteVol: number;
    totalSteelWeight: number;
  };
  strip: {
    designs: StripFootingDesign[];
    totalConcreteVol: number;
    totalSteelWeight: number;
  };
  raft: RaftFootingDesign;
  pile: {
    message: string;
  };
}

function getSupportColumnDims(jointId: string, frames: Frame[], sections?: Section[]): { b: number; h: number } {
  if (!sections || sections.length === 0) return { b: 0.30, h: 0.30 };
  const connectedCol = frames.find(
    (f) => f.type === 'Column' && (f.nodeI === jointId || f.nodeJ === jointId)
  ) || frames.find((f) => f.nodeI === jointId || f.nodeJ === jointId);

  if (!connectedCol) return { b: 0.30, h: 0.30 };
  const sec = sections.find((s) => s.id === connectedCol.sectionId);
  if (!sec) return { b: 0.30, h: 0.30 };
  return {
    b: Math.max(0.15, sec.width || 0.30),
    h: Math.max(0.15, sec.depth || 0.30),
  };
}

function inferServiceLoadFactor(comboId?: string, hasFactoredCombos = false): number {
  const id = (comboId || '').toLowerCase();
  if (id.includes('sls') || id.includes('service') || id.includes('unfactored')) return 1.0;
  if (id === 'envelope') return hasFactoredCombos ? 1.5 : 1.0;
  const m = id.match(/1\.\d+/);
  if (m) {
    const f = Number(m[0]);
    if (Number.isFinite(f) && f >= 1.0 && f <= 2.0) return f;
  }
  return 1.5;
}

function solve3x3(A: number[][], b: number[]): number[] | null {
  const M = [
    [A[0][0], A[0][1], A[0][2], b[0]],
    [A[1][0], A[1][1], A[1][2], b[1]],
    [A[2][0], A[2][1], A[2][2], b[2]],
  ];
  for (let col = 0; col < 3; col++) {
    let pivotRow = col;
    let pivotAbs = Math.abs(M[col][col]);
    for (let r = col + 1; r < 3; r++) {
      const v = Math.abs(M[r][col]);
      if (v > pivotAbs) {
        pivotAbs = v;
        pivotRow = r;
      }
    }
    if (pivotAbs < 1e-12) return null;
    if (pivotRow !== col) {
      const tmp = M[col];
      M[col] = M[pivotRow];
      M[pivotRow] = tmp;
    }
    const diag = M[col][col];
    for (let r = col + 1; r < 3; r++) {
      const factor = M[r][col] / diag;
      for (let c = col; c < 4; c++) {
        M[r][c] -= factor * M[col][c];
      }
    }
  }
  const x = [0, 0, 0];
  for (let i = 2; i >= 0; i--) {
    let s = M[i][3];
    for (let j = i + 1; j < 3; j++) s -= M[i][j] * x[j];
    x[i] = s / M[i][i];
    if (!Number.isFinite(x[i])) return null;
  }
  return x;
}

/**
 * Zero-tension biaxial bearing pressure solver (IS 1904 / IS 456).
 * Returns peak corner pressure (kN/m²), or Infinity if net uplift/overturning (e_x >= L/2 or e_z >= B/2).
 */
function calcBiaxialBearingMax(
  pVert: number,
  mAboutZAbs: number,
  mAboutXAbs: number,
  L_x: number,
  B_z: number
): number {
  if (pVert <= 1e-6) {
    return pVert < -1e-6 || mAboutZAbs > 1e-6 || mAboutXAbs > 1e-6
      ? Number.POSITIVE_INFINITY
      : 0;
  }
  const ex = Math.abs(mAboutZAbs) / pVert;
  const ez = Math.abs(mAboutXAbs) / pVert;
  if (ex >= L_x * 0.5 - 1e-9 || ez >= B_z * 0.5 - 1e-9) {
    return Number.POSITIVE_INFINITY;
  }
  // Exact full-contact kern formula: e_x/(L/6) + e_z/(B/6) <= 1
  if (ex / (L_x / 6) + ez / (B_z / 6) <= 1.0 + 1e-9) {
    return (pVert / (L_x * B_z)) * (1 + (6 * ex) / L_x + (6 * ez) / B_z);
  }
  // Exact partial-contact zero-tension Newton solve on a 24x24 grid
  const n = 24;
  const dx = L_x / n;
  const dz = B_z / n;
  const dA = dx * dz;
  const targetMx = pVert * ex;
  const targetMz = pVert * ez;
  let q0 = pVert / (L_x * B_z);
  let ax = (12 * targetMx) / (B_z * Math.pow(L_x, 3));
  let az = (12 * targetMz) / (L_x * Math.pow(B_z, 3));

  const evalRes = (c0: number, cx: number, cz: number) => {
    let f0 = 0, f1 = 0, f2 = 0;
    let j00 = 0, j01 = 0, j02 = 0, j11 = 0, j12 = 0, j22 = 0;
    let active = 0;
    for (let iz = 0; iz < n; iz++) {
      const z = -B_z * 0.5 + (iz + 0.5) * dz;
      for (let ix = 0; ix < n; ix++) {
        const x = -L_x * 0.5 + (ix + 0.5) * dx;
        const q = c0 + cx * x + cz * z;
        if (q > 0) {
          active++;
          const qdA = q * dA;
          f0 += qdA;
          f1 += qdA * x;
          f2 += qdA * z;
          j00 += dA;
          j01 += dA * x;
          j02 += dA * z;
          j11 += dA * x * x;
          j12 += dA * x * z;
          j22 += dA * z * z;
        }
      }
    }
    return {
      active,
      r: [f0 - pVert, f1 - targetMx, f2 - targetMz],
      J: [
        [j00, j01, j02],
        [j01, j11, j12],
        [j02, j12, j22],
      ],
    };
  };

  for (let iter = 0; iter < 40; iter++) {
    const cur = evalRes(q0, ax, az);
    const errNorm = Math.max(
      Math.abs(cur.r[0]) / Math.max(1, pVert),
      Math.abs(cur.r[1]) / Math.max(1, pVert * L_x),
      Math.abs(cur.r[2]) / Math.max(1, pVert * B_z)
    );
    if (errNorm < 1e-5) break;
    if (cur.active < 3) return Number.POSITIVE_INFINITY;
    const step = solve3x3(cur.J, [-cur.r[0], -cur.r[1], -cur.r[2]]);
    if (!step) return Number.POSITIVE_INFINITY;
    const curObj = cur.r[0] ** 2 + (cur.r[1] / L_x) ** 2 + (cur.r[2] / B_z) ** 2;
    let alpha = 1.0;
    while (alpha >= 1 / 64) {
      const trial = evalRes(q0 + alpha * step[0], ax + alpha * step[1], az + alpha * step[2]);
      const trialObj = trial.r[0] ** 2 + (trial.r[1] / L_x) ** 2 + (trial.r[2] / B_z) ** 2;
      if (trial.active >= 3 && trialObj < curObj) break;
      alpha *= 0.5;
    }
    q0 += alpha * step[0];
    ax += alpha * step[1];
    az += alpha * step[2];
  }
  const finalRes = evalRes(q0, ax, az);
  const finalErr = Math.abs(finalRes.r[0]) / Math.max(1, pVert);
  if (finalErr > 0.05 || finalRes.active < 3) return Number.POSITIVE_INFINITY;
  const qCorner = Math.max(
    0,
    q0 + ax * (L_x * 0.5) + az * (B_z * 0.5),
    q0 + ax * (L_x * 0.5) - az * (B_z * 0.5),
    q0 - ax * (L_x * 0.5) + az * (B_z * 0.5),
    q0 - ax * (L_x * 0.5) - az * (B_z * 0.5)
  );
  return Number.isFinite(qCorner) ? qCorner : Number.POSITIVE_INFINITY;
}

export function calculateFoundationDesign(
  joints: Joint[],
  frames: Frame[],
  results: AnalysisResults,
  footingP: number, // column axial load default fallback (kN)
  footingSbc: number, // Soil Bearing Capacity in kN/m²
  footingConcreteGrade: number, // fck (e.g. 25 for M25)
  footingRebarDia: number, // mm
  footingDepth: number, // thickness D in mm
  forcedType: string, // 'Auto' | 'Isolated' | 'Strip' | 'Raft' | 'Pile'
  isolatedWidthManual?: number,
  stripWidthManual?: number,
  raftLengthManual?: number,
  raftWidthManual?: number,
  sections?: Section[],
  steelGrade: number = 500
): FoundationReport {
  const supportJoints = joints.filter((j) => j.support && j.support !== 'Free');
  const fck = Math.max(15, footingConcreteGrade || 25);
  const fy = Math.max(250, steelGrade || 500);
  const sbc = Math.max(10, footingSbc || 150);
  const depthMm = Math.max(150, footingDepth || 350);
  const rebarDia = Math.max(8, footingRebarDia || 12);

  // 1. Determine signed unfactored SERVICE & ULS reactions at each support (exclude CASE_* & ENVELOPE)
  const realCombos = results.caseResults
    ? Object.values(results.caseResults).filter(
        (cr) =>
          !(cr.caseOrComboId || '').startsWith('CASE_') &&
          !(cr.caseOrComboId || '').toLowerCase().startsWith('case_') &&
          cr.caseOrComboId !== 'ENVELOPE'
      )
    : [];
  const serviceCaseEntries = realCombos.filter((cr) => Boolean(cr.isServiceability));
  const ulsCaseEntries = realCombos.filter((cr) => !cr.isServiceability);
  const activeIsService = Boolean(
    results.caseResults?.[results.selectedCombinationId]?.isServiceability ||
      (results.selectedCombinationId || '').toLowerCase().includes('service') ||
      (results.selectedCombinationId || '').toLowerCase().includes('sls')
  );
  const reactionServiceScale = activeIsService
    ? 1.0
    : 1.0 / inferServiceLoadFactor(results.selectedCombinationId, ulsCaseEntries.length > 0);

  const individualLoads: Record<string, number> = {};
  const individualMoments: Record<string, { mx: number; mz: number }> = {};
  const individualUls: Record<string, { Pu: number; Mux: number; Muz: number }> = {};
  const individualUplift: Record<string, { slsUplift: number; ulsUplift: number }> = {};
  supportJoints.forEach((j) => {
    let P = footingP;
    let mxBase = 0;
    let mzBase = 0;
    let Pu = 1.5 * footingP;
    let Mux = 0;
    let Muz = 0;
    let hasExplicitUls = false;
    let minFySls = Infinity;
    let minFyUls = Infinity;

    if (results.isAnalyzed) {
      if (serviceCaseEntries.length > 0) {
        let maxCompScore = -Infinity;
        let hasCompression = false;
        let govP = 0;
        let govMx = 0;
        let govMz = 0;
        for (const sc of serviceCaseEntries) {
          const r = sc.reactions[j.id];
          if (!r) continue;
          const fy = Number.isFinite(r.fy) ? r.fy : 0;
          const mx = Number.isFinite(r.mx || 0) ? (r.mx || 0) : 0;
          const mz = Number.isFinite(r.mz || 0) ? (r.mz || 0) : 0;
          if (fy < minFySls) minFySls = fy;
          if (fy > 0) {
            hasCompression = true;
            const wEst = Math.max(1.0, Math.sqrt((1.10 * Math.max(25, fy)) / sbc));
            const score = (1.10 * fy) / (wEst * wEst) + (6 * (Math.abs(mx) + Math.abs(mz))) / Math.pow(wEst, 3);
            if (score > maxCompScore) {
              maxCompScore = score;
              govP = fy;
              govMx = mx;
              govMz = mz;
            }
          } else if (!hasCompression && fy <= minFySls) {
            govP = fy; // preserve signed uplift when no compression combo exists
            govMx = mx;
            govMz = mz;
          }
        }
        P = govP;
        mxBase = govMx;
        mzBase = govMz;
      } else if (ulsCaseEntries.length > 0) {
        let maxSlsScore = -Infinity;
        let hasSlsComp = false;
        let govP = 0;
        let govMx = 0;
        let govMz = 0;
        for (const uc of ulsCaseEntries) {
          const r = uc.reactions[j.id];
          if (!r) continue;
          const scFactor = 1.0 / inferServiceLoadFactor(uc.caseOrComboId, true);
          const fy = (Number.isFinite(r.fy) ? r.fy : 0) * scFactor;
          const mx = (Number.isFinite(r.mx || 0) ? (r.mx || 0) : 0) * scFactor;
          const mz = (Number.isFinite(r.mz || 0) ? (r.mz || 0) : 0) * scFactor;
          if (fy < minFySls) minFySls = fy;
          if (fy > 0) {
            hasSlsComp = true;
            const wEst = Math.max(1.0, Math.sqrt((1.10 * Math.max(25, fy)) / sbc));
            const score = (1.10 * fy) / (wEst * wEst) + (6 * (Math.abs(mx) + Math.abs(mz))) / Math.pow(wEst, 3);
            if (score > maxSlsScore) {
              maxSlsScore = score;
              govP = fy;
              govMx = mx;
              govMz = mz;
            }
          } else if (!hasSlsComp && fy <= minFySls) {
            govP = fy;
            govMx = mx;
            govMz = mz;
          }
        }
        P = govP;
        mxBase = govMx;
        mzBase = govMz;
      } else if (results.reactions[j.id]) {
        const r = results.reactions[j.id];
        const fy = (Number.isFinite(r.fy) ? r.fy : 0) * reactionServiceScale;
        P = fy;
        minFySls = fy;
        mxBase = (Number.isFinite(r.mx || 0) ? (r.mx || 0) : 0) * reactionServiceScale;
        mzBase = (Number.isFinite(r.mz || 0) ? (r.mz || 0) : 0) * reactionServiceScale;
      }

      if (ulsCaseEntries.length > 0) {
        hasExplicitUls = true;
        let maxUlsScore = -Infinity;
        let hasUlsComp = false;
        let govPu = 0;
        let govMux = 0;
        let govMuz = 0;
        for (const uc of ulsCaseEntries) {
          const r = uc.reactions[j.id];
          if (!r) continue;
          const fy = Number.isFinite(r.fy) ? r.fy : 0;
          const mx = Number.isFinite(r.mx || 0) ? (r.mx || 0) : 0;
          const mz = Number.isFinite(r.mz || 0) ? (r.mz || 0) : 0;
          if (fy < minFyUls) minFyUls = fy;
          if (fy > 0) {
            hasUlsComp = true;
            const wEst = Math.max(1.0, Math.sqrt((1.10 * Math.max(25, fy / 1.5)) / sbc));
            const score = fy / (wEst * wEst) + (6 * (Math.abs(mx) + Math.abs(mz))) / Math.pow(wEst, 3);
            if (score > maxUlsScore) {
              maxUlsScore = score;
              govPu = fy;
              govMux = mx;
              govMuz = mz;
            }
          } else if (!hasUlsComp && fy <= minFyUls) {
            govPu = fy; // preserve signed ULS uplift
            govMux = mx;
            govMuz = mz;
          }
        }
        Pu = govPu;
        Mux = govMux;
        Muz = govMuz;
      } else if (!activeIsService && results.reactions[j.id]) {
        const r = results.reactions[j.id];
        hasExplicitUls = true;
        Pu = Number.isFinite(r.fy) ? r.fy : 0;
        Mux = Number.isFinite(r.mx || 0) ? (r.mx || 0) : 0;
        Muz = Number.isFinite(r.mz || 0) ? (r.mz || 0) : 0;
        minFyUls = Pu;
      }
    } else {
      const xs = supportJoints.map((s) => s.x);
      const zs = supportJoints.map((s) => s.z || 0);
      if (xs.length > 1) {
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minZ = Math.min(...zs), maxZ = Math.max(...zs);
        const spanZ = maxZ - minZ;
        const isMinX = Math.abs(j.x - minX) < 0.05;
        const isMaxX = Math.abs(j.x - maxX) < 0.05;
        const isMinZ = Math.abs((j.z || 0) - minZ) < 0.05;
        const isMaxZ = Math.abs((j.z || 0) - maxZ) < 0.05;

        if (spanZ < 0.05) {
          // 2D line of columns
          P = (isMinX || isMaxX) ? footingP * 0.75 : footingP * 1.25;
        } else {
          const isCorner = (isMinX || isMaxX) && (isMinZ || isMaxZ);
          const isEdge = (isMinX || isMaxX || isMinZ || isMaxZ) && !isCorner;
          if (isCorner) P = footingP * 0.5;
          else if (isEdge) P = footingP * 1.0;
          else P = footingP * 1.5;
        }
      }
    }

    if (!hasExplicitUls) {
      Pu = 1.5 * P;
      Mux = 1.5 * mxBase;
      Muz = 1.5 * mzBase;
    }

    individualLoads[j.id] = P;
    individualMoments[j.id] = { mx: mxBase, mz: mzBase };
    individualUls[j.id] = { Pu, Mux, Muz };
    individualUplift[j.id] = {
      slsUplift: Number.isFinite(minFySls) && minFySls < 0 ? -minFySls : 0,
      ulsUplift: Number.isFinite(minFyUls) && minFyUls < 0 ? -minFyUls : 0,
    };
  });

  // 2. Isolated Footing Design (IS 456 Cl. 34)
  const minRatio = fy <= 250 ? 0.0015 : 0.0012;
  const minAst = minRatio * 1000 * depthMm;
  const barArea = (Math.PI * rebarDia * rebarDia) / 4;
  const barWeightPerM = (rebarDia * rebarDia) / 162.2;
  const xuMaxOverD = fy <= 250 ? 0.53 : fy <= 415 ? 0.48 : fy <= 500 ? 0.46 : 0.44;
  const ruLim = 0.3616 * xuMaxOverD * (1 - 0.416 * xuMaxOverD);

  const isolatedDesigns: FootingDesign[] = supportJoints.map((j) => {
    const P = individualLoads[j.id] !== undefined ? individualLoads[j.id] : footingP;
    const momSls = individualMoments[j.id] || { mx: 0, mz: 0 };
    const uls = individualUls[j.id] || { Pu: 1.5 * P, Mux: 1.5 * momSls.mx, Muz: 1.5 * momSls.mz };
    const upliftInfo = individualUplift[j.id] || { slsUplift: 0, ulsUplift: 0 };
    const Pu = uls.Pu;
    const pForArea = Math.max(25.0, P);
    const A_req = (1.10 * pForArea) / sbc; // including 10% self-weight surcharge
    const side = Math.sqrt(A_req);
    let sideRounded = (isolatedWidthManual && isolatedWidthManual > 0)
      ? isolatedWidthManual
      : Math.max(1.0, Math.ceil(side * 10) / 10);

    // Exact zero-tension biaxial bearing pressure (IS 1904 / IS 456); returns Infinity if e >= B/2
    const calcMaxPressure = (w: number) =>
      P <= 1e-6
        ? Number.POSITIVE_INFINITY
        : calcBiaxialBearingMax(1.10 * P, Math.abs(momSls.mz), Math.abs(momSls.mx), w, w);
    if (!isolatedWidthManual || isolatedWidthManual <= 0) {
      while (calcMaxPressure(sideRounded) > sbc && sideRounded < 12.0) {
        sideRounded = Number((sideRounded + 0.1).toFixed(1));
      }
    }
    const area = sideRounded * sideRounded;
    // Credit footing dead weight (0.9 * DL per IS 456 Cl. 36.4.1) against raw column uplift
    const footingSelfWtKN = area * (depthMm / 1000) * 25.0;
    const netSlsUpliftKN = Math.max(0, upliftInfo.slsUplift - footingSelfWtKN);
    const netUlsUpliftKN = Math.max(0, upliftInfo.ulsUplift - 0.9 * footingSelfWtKN);
    const upliftForceKN = Math.max(netSlsUpliftKN, netUlsUpliftKN);
    const upliftFail = netSlsUpliftKN > 1e-6 || netUlsUpliftKN > 1e-6;

    // Gross soil pressure including 10% self-weight surcharge + biaxial base moments (zero-tension checked)
    const actualPressure = calcMaxPressure(sideRounded);
    const qu = calcBiaxialBearingMax(Pu, Math.abs(uls.Muz), Math.abs(uls.Mux), sideRounded, sideRounded);
    const overturningFail = !Number.isFinite(actualPressure) || !Number.isFinite(qu);
    const sbcStatus = !overturningFail && !upliftFail && actualPressure <= sbc ? 'PASS' : 'FAIL';

    const colDims = getSupportColumnDims(j.id, frames, sections);
    const colSize = Math.max(colDims.b, colDims.h);
    const betaC = Math.min(colDims.b, colDims.h) / Math.max(colDims.b, colDims.h);
    const ks = Math.min(1.0, 0.5 + betaC);
    const punchingLimit = ks * 0.25 * Math.sqrt(fck);

    // Never fall back to linear Navier pressure when overturning (e >= B/2)
    const quCalc = Number.isFinite(qu) ? qu : 0;
    const projection = Math.max(0, (sideRounded - Math.min(colDims.b, colDims.h)) / 2);
    const Mu = (quCalc * projection * projection) / 2; // kNm/m

    const b = 1000;
    const d_eff = Math.max(80, depthMm - 50 - rebarDia / 2);
    const muLim = ruLim * fck * b * d_eff * d_eff * 1e-6;
    let astRequired = minAst;
    let momentFail = overturningFail;
    const term = 1 - (4.6 * Mu * 1e6) / (fck * b * d_eff * d_eff);
    if (!overturningFail && Mu <= muLim && term > 0) {
      astRequired = Math.max(minAst, ((0.5 * fck * b * d_eff) / fy) * (1 - Math.sqrt(term)));
    } else if (!overturningFail) {
      momentFail = true;
      astRequired = Math.max(minAst, (Mu * 1e6) / (0.87 * fy * 0.8 * d_eff));
    }

    // Two-way punching shear at d/2 from column face including IS 456 Cl. 31.6.3.1 unbalanced moment transfer
    const critSideB = colDims.b + d_eff / 1000; // along X (b1)
    const critSideH = colDims.h + d_eff / 1000; // along Z (b2)
    const criticalArea = critSideB * critSideH;
    const punchingForce = Math.max(0, Pu) * Math.max(0, 1 - criticalArea / area);
    const punchingPerimeter = 2 * (critSideB + critSideH) * 1000; // mm
    const b1_mm = critSideB * 1000;
    const b2_mm = critSideH * 1000;
    const gammaVx = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b1_mm / b2_mm));
    const gammaVz = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b2_mm / b1_mm));
    const Jcx = (d_eff * Math.pow(b1_mm, 3)) / 6 + (b1_mm * Math.pow(d_eff, 3)) / 6 + (d_eff * b2_mm * Math.pow(b1_mm, 2)) / 2;
    const Jcz = (d_eff * Math.pow(b2_mm, 3)) / 6 + (b2_mm * Math.pow(d_eff, 3)) / 6 + (d_eff * b1_mm * Math.pow(b2_mm, 2)) / 2;
    const directPunchStress = (punchingForce * 1000) / (punchingPerimeter * d_eff);
    const momentPunchX = (gammaVx * Math.abs(uls.Muz) * 1e6 * (b1_mm * 0.5)) / Math.max(1e-6, Jcx);
    const momentPunchZ = (gammaVz * Math.abs(uls.Mux) * 1e6 * (b2_mm * 0.5)) / Math.max(1e-6, Jcz);
    const punchingStress = directPunchStress + momentPunchX + momentPunchZ;

    // One-way beam shear at d from column face (IS 456 Cl. 34.2.4.1a)
    const oneWayArm = Math.max(0, projection - d_eff / 1000);
    const oneWayShearForce = quCalc * oneWayArm; // kN/m
    const oneWayShearStress = (oneWayShearForce * 1000) / (b * d_eff);

    const spacingRounded = Math.min(
      300,
      Math.max(75, Math.floor(((barArea * 1000) / astRequired) / 25) * 25)
    );
    const astProvided = (1000 / spacingRounded) * barArea;
    const rebarDeficitFail = astProvided + 1e-3 < astRequired;
    const oneWayShearLimit = getIS456TauC(fck, (astProvided / (b * d_eff)) * 100);
    const oneWayShearFail = oneWayShearStress > oneWayShearLimit;
    const overallStatus: 'PASS' | 'FAIL' =
      sbcStatus === 'PASS' &&
      !upliftFail &&
      !overturningFail &&
      punchingStress <= punchingLimit &&
      !oneWayShearFail &&
      !momentFail &&
      !rebarDeficitFail
        ? 'PASS'
        : 'FAIL';

    const numBars = Math.ceil((sideRounded * 1000) / spacingRounded) + 1;
    const lenBar = Math.max(0.5, sideRounded - 0.1 + 0.3); // width - 2*50mm cover + end hooks
    const steelWeight = 2 * numBars * lenBar * barWeightPerM;

    return {
      jointId: j.id,
      x: j.x,
      z: j.z || 0,
      P,
      Pu,
      A_req,
      sideRounded,
      area,
      actualPressure,
      sbcStatus,
      astRequired,
      spacingRounded,
      punchingStress,
      punchingLimit,
      oneWayShearStress,
      oneWayShearLimit,
      oneWayShearFail,
      momentFail,
      overallStatus,
      concreteVol: area * (depthMm / 1000),
      steelWeight,
      colSizeM: colSize,
      mx: momSls.mx,
      mz: momSls.mz,
      upliftForceKN,
      upliftFail,
      overturningFail,
    };
  });

  const fallbackSide = Math.max(1.0, Math.ceil(Math.sqrt((1.10 * footingP) / sbc) * 10) / 10);
  const isolatedUtil = (d: FootingDesign) =>
    Math.max(
      d.actualPressure / sbc,
      d.punchingStress / Math.max(1e-6, d.punchingLimit),
      d.oneWayShearLimit ? d.oneWayShearStress / Math.max(1e-6, d.oneWayShearLimit) : 0,
      d.momentFail ? 1.01 : 0
    );
  const criticalDesign: FootingDesign = isolatedDesigns.length > 0
    ? [...isolatedDesigns].sort((a, b) => {
        const failDiff = Number(b.overallStatus === 'FAIL') - Number(a.overallStatus === 'FAIL');
        if (failDiff !== 0) return failDiff;
        const utilDiff = isolatedUtil(b) - isolatedUtil(a);
        if (Math.abs(utilDiff) > 1e-4) return utilDiff;
        return b.P - a.P;
      })[0]
    : {
        jointId: 'J1',
        x: 0,
        z: 0,
        P: footingP,
        Pu: 1.5 * footingP,
        A_req: (1.10 * footingP) / sbc,
        sideRounded: fallbackSide,
        area: fallbackSide * fallbackSide,
        actualPressure: (1.10 * footingP) / (fallbackSide * fallbackSide),
        sbcStatus: 'PASS',
        astRequired: minAst,
        spacingRounded: 150,
        punchingStress: 0.1,
        punchingLimit: 0.25 * Math.sqrt(fck),
        oneWayShearStress: 0.05,
        oneWayShearLimit: getIS456TauC(fck, 0.2),
        oneWayShearFail: false,
        momentFail: false,
        overallStatus: 'PASS',
        concreteVol: fallbackSide * fallbackSide * (depthMm / 1000),
        steelWeight: 2 * (Math.ceil((fallbackSide * 1000) / 150) + 1) * Math.max(0.5, fallbackSide - 0.1 + 0.3) * barWeightPerM,
        colSizeM: 0.30,
      };

  const totalIsolatedConcreteVol = isolatedDesigns.reduce((sum, fd) => sum + fd.concreteVol, 0);
  const totalIsolatedSteelWeight = isolatedDesigns.reduce((sum, fd) => sum + fd.steelWeight, 0);

  // 3. Strip Footing Design — pick orientation (X-lines or Z-lines) that links columns best
  const xGroups: Record<string, Joint[]> = {};
  const zGroups: Record<string, Joint[]> = {};
  supportJoints.forEach((j) => {
    const rx = (Math.round(j.x * 5) / 5).toFixed(1);
    const rz = (Math.round((j.z || 0) * 5) / 5).toFixed(1);
    if (!xGroups[`X_${rx}`]) xGroups[`X_${rx}`] = [];
    xGroups[`X_${rx}`].push(j);
    if (!zGroups[`Z_${rz}`]) zGroups[`Z_${rz}`] = [];
    zGroups[`Z_${rz}`].push(j);
  });

  const useZAligned = Object.keys(xGroups).length <= Object.keys(zGroups).length;
  const chosenGroups = useZAligned ? Object.values(xGroups) : Object.values(zGroups);

  const stripDesigns: StripFootingDesign[] = chosenGroups.map((group, idx) => {
    const coords = group.map((j) => (useZAligned ? (j.z || 0) : j.x));
    const minC = Math.min(...coords);
    const maxC = Math.max(...coords);
    const length = Math.max(1.5, (maxC - minC) + 1.0);

    const P_total = group.reduce((sum, j) => sum + (individualLoads[j.id] !== undefined ? individualLoads[j.id] : footingP), 0);
    const Pu_total = group.reduce((sum, j) => sum + (individualUls[j.id] ? individualUls[j.id].Pu : 1.5 * footingP), 0);
    const stripUplift = group.some((j) => (individualUplift[j.id]?.slsUplift || 0) > 1e-6 || (individualUplift[j.id]?.ulsUplift || 0) > 1e-6);

    const widthRequired = (1.10 * Math.max(25, P_total)) / (length * sbc);
    const widthProvided = (stripWidthManual && stripWidthManual > 0)
      ? stripWidthManual
      : Math.max(1.0, Math.ceil(widthRequired * 10) / 10);
    const area = length * widthProvided;
    const actualPressure = P_total > 0 ? (1.10 * P_total) / area : Number.POSITIVE_INFINITY;
    const sbcStatus = !stripUplift && P_total > 0 && actualPressure <= sbc ? 'PASS' : 'FAIL';

    const avgColSize = group.reduce((s, j) => {
      const dims = getSupportColumnDims(j.id, frames, sections);
      return s + (useZAligned ? dims.b : dims.h);
    }, 0) / Math.max(1, group.length);
    const qu = Pu_total / area;
    const projection = Math.max(0, (widthProvided - avgColSize) / 2);
    const Mu_trans = (qu * projection * projection) / 2;

    const b = 1000;
    const d_eff = Math.max(80, depthMm - 50 - rebarDia / 2);
    const muLimStrip = ruLim * fck * b * d_eff * d_eff * 1e-6;
    let astTransverse = minAst;
    let momentFail = false;
    const term = 1 - (4.6 * Mu_trans * 1e6) / (fck * b * d_eff * d_eff);
    if (Mu_trans <= muLimStrip && term > 0) {
      astTransverse = Math.max(minAst, ((0.5 * fck * b * d_eff) / fy) * (1 - Math.sqrt(term)));
    } else {
      momentFail = true;
      astTransverse = Math.max(minAst, (Mu_trans * 1e6) / (0.87 * fy * 0.8 * d_eff));
    }

    const spacingTransverse = Math.min(
      300,
      Math.max(75, Math.floor(((barArea * 1000) / astTransverse) / 25) * 25)
    );
    const astTransProv = (1000 / spacingTransverse) * barArea;
    const stripRebarDeficitFail = astTransProv + 1e-3 < astTransverse;
    const oneWayShearLimit = getIS456TauC(fck, (astTransProv / (b * d_eff)) * 100);

    // One-way critical shear at distance d from column face (IS 456 Cl. 34.2.4.1a)
    const oneWayShearForce = qu * Math.max(0, projection - d_eff / 1000);
    const oneWayShearStress = (oneWayShearForce * 1000) / (b * d_eff);

    // Longitudinal strip bending, 1-way shear & column punching (IS 456 Cl. 34.2 & 31.6)
    const colPositions = group
      .map((j) => (useZAligned ? (j.z || 0) : j.x))
      .sort((a, b) => a - b);
    let maxLongSpan = 0;
    for (let i = 0; i < colPositions.length - 1; i++) {
      maxLongSpan = Math.max(maxLongSpan, colPositions[i + 1] - colPositions[i]);
    }
    const wLongUls = qu * widthProvided;
    const MuLong = maxLongSpan > 0.1 ? (wLongUls * maxLongSpan * maxLongSpan) / 10 : 0;
    const dLongMm = Math.max(80, d_eff - rebarDia);
    const muLimLong = ruLim * fck * (widthProvided * 1000) * dLongMm * dLongMm * 1e-6;
    const longMomentFail = MuLong > muLimLong;
    const longTerm = 1 - (4.6 * MuLong * 1e6) / (fck * (widthProvided * 1000) * dLongMm * dLongMm);
    const astLongReqTotal =
      MuLong <= 1e-6
        ? minAst * widthProvided
        : !longMomentFail && longTerm > 0
          ? Math.max(minAst * widthProvided, ((0.5 * fck * (widthProvided * 1000) * dLongMm) / fy) * (1 - Math.sqrt(longTerm)))
          : Math.max(minAst * widthProvided, (MuLong * 1e6) / (0.87 * fy * 0.8 * dLongMm));
    const astLongReqPm = Math.max(minAst, astLongReqTotal / Math.max(0.5, widthProvided));
    const longDia = astLongReqPm > (barArea * 1000) / 75 ? Math.max(16, rebarDia) : Math.max(10, rebarDia);
    const longBarArea = (Math.PI * longDia * longDia) / 4;
    const longSpacing = Math.min(300, Math.max(75, Math.floor(((longBarArea * 1000) / astLongReqPm) / 25) * 25));
    const astLongProvPm = (1000 / longSpacing) * longBarArea;
    const longRebarDeficitFail = astLongProvPm + 1e-3 < astLongReqPm;
    const maxColPuStrip = Math.max(...group.map((j) => individualUls[j.id]?.Pu ?? 1.5 * footingP));
    const stripPunchCrit = Math.pow(avgColSize + d_eff / 1000, 2);
    const stripPunchStress = (Math.max(0, maxColPuStrip - qu * stripPunchCrit) * 1000) / (4 * (avgColSize + d_eff / 1000) * 1000 * d_eff);
    const stripPunchLimit = 0.25 * Math.sqrt(fck);
    const stripPunchFail = stripPunchStress > stripPunchLimit;
    const stripLongShearStress = maxLongSpan > 0.1 ? (wLongUls * Math.max(0, maxLongSpan / 2 - avgColSize / 2 - dLongMm / 1000) * 1000) / (widthProvided * 1000 * dLongMm) : 0;
    const stripLongShearLim = getIS456TauC(fck, (astLongProvPm / (b * dLongMm)) * 100);
    const stripLongShearFail = stripLongShearStress > stripLongShearLim;
    const stripShearStressGov = Math.max(oneWayShearStress, stripLongShearStress);
    const overallStatus: 'PASS' | 'FAIL' =
      sbcStatus === 'PASS' &&
      oneWayShearStress <= oneWayShearLimit &&
      !stripLongShearFail &&
      !stripPunchFail &&
      !momentFail &&
      !longMomentFail &&
      !stripRebarDeficitFail &&
      !longRebarDeficitFail
        ? 'PASS'
        : 'FAIL';

    const concreteVol = area * (depthMm / 1000);
    const numTransverseBars = Math.ceil((length * 1000) / spacingTransverse) + 1;
    const transSteel = numTransverseBars * Math.max(0.5, widthProvided - 0.1 + 0.3) * barWeightPerM;

    // Longitudinal distribution/main steel meeting IS 456 Cl. 26.5.2.1 min 0.12% & longitudinal bending
    const numLongBars = Math.ceil((widthProvided * 1000) / longSpacing) + 1;
    const longBarWtPerM = (longDia * longDia) / 162.2;
    const longSteel = numLongBars * Math.max(0.5, length - 0.1 + 0.3) * longBarWtPerM;
    const steelWeight = transSteel + longSteel;

    return {
      id: `SF${idx + 1}`,
      joints: group.map((j) => j.id),
      length,
      P_total,
      Pu_total,
      widthRequired,
      widthProvided,
      area,
      actualPressure,
      sbcStatus,
      D_mm: depthMm,
      d_eff_mm: d_eff,
      astTransverse,
      spacingTransverse,
      punchingStress: stripShearStressGov,
      oneWayShearLimit,
      momentFail: momentFail || longMomentFail,
      overallStatus,
      concreteVol,
      steelWeight,
    };
  });

  const totalStripConcreteVol = stripDesigns.reduce((sum, sd) => sum + sd.concreteVol, 0);
  const totalStripSteelWeight = stripDesigns.reduce((sum, sd) => sum + sd.steelWeight, 0);

  // 4. Raft Foundation Design (IS 1904 / IS 2950)
  const xs = supportJoints.map((j) => j.x);
  const zs = supportJoints.map((j) => j.z || 0);
  const minX = xs.length > 0 ? Math.min(...xs) : 0;
  const maxX = xs.length > 0 ? Math.max(...xs) : 3.0;
  const minZ = zs.length > 0 ? Math.min(...zs) : 0;
  const maxZ = zs.length > 0 ? Math.max(...zs) : 3.0;

  const raftLength = (raftLengthManual && raftLengthManual > 0)
    ? raftLengthManual
    : Math.max(2.0, (maxX - minX) + 1.2);
  const raftWidth = (raftWidthManual && raftWidthManual > 0)
    ? raftWidthManual
    : Math.max(2.0, (maxZ - minZ) + 1.2);
  const raftArea = raftLength * raftWidth;

  // Use concurrent signed sum across each real combo so uplift cancels compression rather than inflating total raft load
  let P_total_raft = supportJoints.reduce(
    (sum, j) => sum + (individualLoads[j.id] !== undefined ? individualLoads[j.id] : footingP),
    0
  );
  if (results.isAnalyzed && serviceCaseEntries.length > 0 && supportJoints.length > 0) {
    let bestSlsSum = -Infinity;
    for (const sc of serviceCaseEntries) {
      const s = supportJoints.reduce((acc, j) => acc + (Number.isFinite(sc.reactions[j.id]?.fy) ? sc.reactions[j.id].fy : 0), 0);
      if (s > bestSlsSum) bestSlsSum = s;
    }
    if (Number.isFinite(bestSlsSum)) P_total_raft = bestSlsSum;
  }
  let Pu_total_raft = 1.5 * P_total_raft;
  if (results.isAnalyzed && ulsCaseEntries.length > 0 && supportJoints.length > 0) {
    let bestUlsSum = -Infinity;
    for (const uc of ulsCaseEntries) {
      const s = supportJoints.reduce((acc, j) => acc + (Number.isFinite(uc.reactions[j.id]?.fy) ? uc.reactions[j.id].fy : 0), 0);
      if (s > bestUlsSum) bestUlsSum = s;
    }
    if (Number.isFinite(bestUlsSum)) Pu_total_raft = bestUlsSum;
  }
  // Strictly honor manual depthMm (user modification is 1st priority; flag < 300mm rather than silently bumping)
  const raftD_mm = depthMm;
  const raftMinThkFail = raftD_mm < 300;
  const raftSelfWeightPressure = (raftD_mm / 1000) * 25.0;
  const xCenterRaft = 0.5 * (minX + maxX);
  const zCenterRaft = 0.5 * (minZ + maxZ);
  // Real signed resultant moments per SLS combo (symmetric rafts produce ~0 eccentricity, not |sum|!)
  const calcRaftComboPressure = (
    pFn: (j: Joint) => number,
    mFn: (j: Joint) => { mx: number; mz: number }
  ): number => {
    let pSum = 0;
    let mzSum = 0;
    let mxSum = 0;
    for (const j of supportJoints) {
      const pJ = pFn(j);
      const mJ = mFn(j);
      pSum += pJ;
      mzSum += pJ * (j.x - xCenterRaft) + mJ.mz;
      mxSum += pJ * ((j.z || 0) - zCenterRaft) + mJ.mx;
    }
    const totV = pSum + raftSelfWeightPressure * raftArea;
    return pSum > 0
      ? calcBiaxialBearingMax(totV, Math.abs(mzSum), Math.abs(mxSum), raftLength, raftWidth)
      : Number.POSITIVE_INFINITY;
  };
  let raftPressure = Number.POSITIVE_INFINITY;
  if (results.isAnalyzed && serviceCaseEntries.length > 0 && supportJoints.length > 0) {
    let worstP = 0;
    for (const sc of serviceCaseEntries) {
      const q = calcRaftComboPressure(
        (j) => (Number.isFinite(sc.reactions[j.id]?.fy) ? sc.reactions[j.id].fy : 0),
        (j) => ({
          mx: Number.isFinite(sc.reactions[j.id]?.mx) ? sc.reactions[j.id].mx : 0,
          mz: Number.isFinite(sc.reactions[j.id]?.mz) ? sc.reactions[j.id].mz : 0,
        })
      );
      if (q > worstP) worstP = q;
    }
    raftPressure = worstP;
  } else {
    raftPressure = calcRaftComboPressure(
      (j) => (individualLoads[j.id] !== undefined ? individualLoads[j.id] : footingP),
      (j) => individualMoments[j.id] || { mx: 0, mz: 0 }
    );
  }
  const raftOverturningFail = !Number.isFinite(raftPressure);
  const raftSbcStatus = !raftOverturningFail && P_total_raft > 0 && raftPressure <= sbc ? 'PASS' : 'FAIL';

  const raftBarDia = Math.max(12, rebarDia);
  const raft_d_eff = Math.max(100, raftD_mm - 50 - raftBarDia / 2);

  const qu_raft = Pu_total_raft / raftArea;
  const span_est = Math.max(2.5, Math.min(raftLength, raftWidth) / 2);
  const Mu_raft = (qu_raft * span_est * span_est) / 10;

  const b_raft = 1000;
  const minAstRaft = minRatio * b_raft * raftD_mm;
  const muLimRaft = ruLim * fck * b_raft * raft_d_eff * raft_d_eff * 1e-6;
  let astRequiredRaft = minAstRaft;
  let raftMomentFail = false;
  const raftTerm = 1 - (4.6 * Mu_raft * 1e6) / (fck * b_raft * raft_d_eff * raft_d_eff);
  if (Mu_raft <= muLimRaft && raftTerm > 0) {
    astRequiredRaft = Math.max(minAstRaft, ((0.5 * fck * b_raft * raft_d_eff) / fy) * (1 - Math.sqrt(raftTerm)));
  } else {
    raftMomentFail = true;
    astRequiredRaft = Math.max(minAstRaft, (Mu_raft * 1e6) / (0.87 * fy * 0.8 * raft_d_eff));
  }

  const raftBarArea = (Math.PI * raftBarDia * raftBarDia) / 4;
  const spacingRaft = Math.min(
    300,
    Math.max(75, Math.floor(((raftBarArea * 1000) / astRequiredRaft) / 25) * 25)
  );
  const astRaftProv = (1000 / spacingRaft) * raftBarArea;
  const raftRebarDeficitFail = astRaftProv + 1e-3 < astRequiredRaft;

  // Raft punching shear around each column with edge/corner perimeter clipping & unbalanced moment transfer (IS 456 Cl. 31.6)
  let raftPunchFail = false;
  const raftMinX = xCenterRaft - raftLength / 2;
  const raftMaxX = xCenterRaft + raftLength / 2;
  const raftMinZ = zCenterRaft - raftWidth / 2;
  const raftMaxZ = zCenterRaft + raftWidth / 2;
  for (const j of supportJoints) {
    const colDims = getSupportColumnDims(j.id, frames, sections);
    const betaC = Math.min(colDims.b, colDims.h) / Math.max(colDims.b, colDims.h);
    const ks = Math.min(1.0, 0.5 + betaC);
    const lim = ks * 0.25 * Math.sqrt(fck);
    const halfB = (colDims.b + raft_d_eff / 1000) / 2;
    const halfH = (colDims.h + raft_d_eff / 1000) / 2;
    const leftAvail = Math.max(0, j.x - raftMinX);
    const rightAvail = Math.max(0, raftMaxX - j.x);
    const jz = j.z || 0;
    const frontAvail = Math.max(0, jz - raftMinZ);
    const backAvail = Math.max(0, raftMaxZ - jz);
    const effB = Math.min(halfB, leftAvail) + Math.min(halfB, rightAvail);
    const effH = Math.min(halfH, frontAvail) + Math.min(halfH, backAvail);
    const nX = Math.max(1, (frontAvail >= halfH ? 1 : 0) + (backAvail >= halfH ? 1 : 0));
    const nZ = Math.max(1, (leftAvail >= halfB ? 1 : 0) + (rightAvail >= halfB ? 1 : 0));
    const bo = Math.max(0.2, nX * effB + nZ * effH);
    const ulsRec = individualUls[j.id];
    const pJ = Math.max(0, ulsRec?.Pu ?? 1.5 * footingP);
    const vPunch = Math.max(0, pJ - qu_raft * effB * effH);
    const muTot = Math.hypot(ulsRec?.Mux ?? 0, ulsRec?.Muz ?? 0);
    const momAmpl = vPunch > 1e-3 ? 1 + (1.2 * muTot) / (vPunch * Math.max(0.2, 0.5 * (effB + effH))) : 1;
    const stress = ((vPunch * 1000) / (bo * 1000 * raft_d_eff)) * momAmpl;
    if (stress > lim) raftPunchFail = true;
  }
  const raftOneWayShearStress = (qu_raft * Math.max(0, span_est / 2 - raft_d_eff / 1000) * 1000) / (1000 * raft_d_eff);
  const raftOneWayShearLimit = getIS456TauC(fck, (astRaftProv / (b_raft * raft_d_eff)) * 100);
  const raftOneWayFail = raftOneWayShearStress > raftOneWayShearLimit;

  const raftConcreteVol = raftArea * (raftD_mm / 1000);
  const numBarsDir1 = Math.ceil((raftWidth * 1000) / spacingRaft) + 1;
  const numBarsDir2 = Math.ceil((raftLength * 1000) / spacingRaft) + 1;
  const raftBarWt = (raftBarDia * raftBarDia) / 162.2;
  const lenBarX = Math.max(0.5, raftLength - 0.1 + 0.3);
  const lenBarZ = Math.max(0.5, raftWidth - 0.1 + 0.3);
  const singleMeshWt = numBarsDir1 * lenBarX * raftBarWt + numBarsDir2 * lenBarZ * raftBarWt;
  const raftSteelWeight = 2 * singleMeshWt; // top + bottom dual mesh

  const raftDesign: RaftFootingDesign = {
    length: raftLength,
    width: raftWidth,
    area: raftArea,
    P_total: P_total_raft,
    Pu_total: Pu_total_raft,
    actualPressure: raftPressure,
    sbcStatus: raftSbcStatus,
    D_mm: raftD_mm,
    d_eff_mm: raft_d_eff,
    astRequiredDir1: astRequiredRaft,
    astRequiredDir2: astRequiredRaft,
    spacingDir1: spacingRaft,
    spacingDir2: spacingRaft,
    concreteVol: raftConcreteVol,
    steelWeight: raftSteelWeight,
    momentFail: raftMomentFail,
    overallStatus:
      raftSbcStatus === 'PASS' &&
      !raftOverturningFail &&
      !raftMomentFail &&
      !raftMinThkFail &&
      !raftRebarDeficitFail &&
      !raftPunchFail &&
      !raftOneWayFail
        ? 'PASS'
        : 'FAIL',
  };

  // 5. Auto-Selection Decision Algorithm
  let autoSelectedType: 'Isolated' | 'Strip' | 'Raft' | 'Pile' = 'Isolated';
  let reasoning = '';

  const totalIsolatedAreaRequired = isolatedDesigns.reduce((sum, d) => sum + d.A_req, 0);
  const footprintArea = raftLength * raftWidth;
  const areaRatio = footprintArea > 0 ? totalIsolatedAreaRequired / footprintArea : 0;

  let columnsVeryClose = false;
  for (let i = 0; i < supportJoints.length; i++) {
    for (let j = i + 1; j < supportJoints.length; j++) {
      const j1 = supportJoints[i];
      const j2 = supportJoints[j];
      const dist = Math.hypot(j1.x - j2.x, (j1.z || 0) - (j2.z || 0));
      if (dist > 0.05 && dist < 2.5) {
        columnsVeryClose = true;
        break;
      }
    }
    if (columnsVeryClose) break;
  }

  const anyPunchingFail = isolatedDesigns.some((d) => d.punchingStress > d.punchingLimit);
  const anyOneWayShearFail = isolatedDesigns.some((d) => Boolean(d.oneWayShearFail));

  if (sbc < 75) {
    autoSelectedType = 'Pile';
    reasoning = `Selected Pile Foundation under IS 2911 as Soil SBC is very poor (${sbc} kN/m² < 75 kN/m²), which cannot safely support shallow footings without excessive settlement.`;
  } else if (sbc < 100 || areaRatio > 0.65) {
    autoSelectedType = 'Raft';
    reasoning = `Selected Raft (Mat) Foundation under IS 1904 / IS 2950. Soil SBC is low (${sbc} kN/m²) and/or isolated footing area covers ${Math.round(areaRatio * 100)}% (> 65%) of the plan footprint.`;
  } else if (columnsVeryClose || areaRatio > 0.40 || sbc < 125) {
    autoSelectedType = 'Strip';
    reasoning = `Selected Continuous Strip Footing under IS 456 Cl. 34. Footings would crowd/overlap because column spacing is tight (< 2.5m) or required footing area is ${Math.round(areaRatio * 100)}% of plan area.`;
  } else {
    autoSelectedType = 'Isolated';
    reasoning = `Selected Isolated Column Footings under IS 456. Soil SBC is adequate (${sbc} kN/m² >= 125 kN/m²) and footing footprint is ${Math.round(areaRatio * 100)}% (< 40%) of plan area.${anyPunchingFail || anyOneWayShearFail ? ' Note: increase footing thickness D to satisfy shear check.' : ''}`;
  }

  const validTypes = ['Isolated', 'Strip', 'Raft', 'Pile'] as const;
  const finalSelectedType = forcedType !== 'Auto' && (validTypes as readonly string[]).includes(forcedType)
    ? (forcedType as 'Isolated' | 'Strip' | 'Raft' | 'Pile')
    : autoSelectedType;

  return {
    selectedType: finalSelectedType,
    autoType: autoSelectedType,
    reasoning,
    isolated: {
      designs: isolatedDesigns,
      criticalDesign,
      totalConcreteVol: totalIsolatedConcreteVol,
      totalSteelWeight: totalIsolatedSteelWeight,
    },
    strip: {
      designs: stripDesigns,
      totalConcreteVol: totalStripConcreteVol,
      totalSteelWeight: totalStripSteelWeight,
    },
    raft: raftDesign,
    pile: {
      message: `Deep Pile Foundation recommended per IS 2911 (Part 1/Sec 2). Bored cast-in-situ RC piles should extend to competent bearing strata to carry service load ~${criticalDesign.P.toFixed(0)} kN per column with pile caps.`,
    },
  };
}

export interface FoundationSelectionOptimizationResult {
  recommendedType: 'Isolated' | 'Strip' | 'Raft' | 'Pile';
  recommendedDepthMm: number;
  recommendedIsolatedWidthM?: number;
  recommendedStripWidthM?: number;
  recommendedRaftLengthM?: number;
  recommendedRaftWidthM?: number;
  report: FoundationReport;
  notes: string[];
}

/**
 * Optimizes shallow foundation type, footing depth, and un-locked plan widths starting from
 * the engineer's current inputs. Any manually supplied width/length override is preserved
 * as first priority and never silently overwritten.
 */
export function optimizeFoundationSelection(
  joints: Joint[],
  frames: Frame[],
  results: AnalysisResults,
  footingP: number,
  footingSbc: number,
  footingConcreteGrade: number,
  footingRebarDia: number,
  footingDepth: number,
  forcedType: string,
  isolatedWidthManual?: number,
  stripWidthManual?: number,
  raftLengthManual?: number,
  raftWidthManual?: number,
  sections?: Section[],
  steelGrade: number = 500
): FoundationSelectionOptimizationResult {
  const startDepth = Math.max(150, Math.round((footingDepth || 350) / 50) * 50);
  const isPass = (rep: FoundationReport): boolean => {
    if (rep.selectedType === 'Isolated') return rep.isolated.designs.every((d) => d.overallStatus === 'PASS');
    if (rep.selectedType === 'Strip') return rep.strip.designs.every((d) => d.overallStatus === 'PASS');
    if (rep.selectedType === 'Raft') return rep.raft.overallStatus === 'PASS';
    return true;
  };

  const initial = calculateFoundationDesign(
    joints, frames, results, footingP, footingSbc, footingConcreteGrade, footingRebarDia,
    footingDepth, forcedType, isolatedWidthManual, stripWidthManual, raftLengthManual, raftWidthManual,
    sections, steelGrade
  );
  if (isPass(initial)) {
    return {
      recommendedType: initial.selectedType,
      recommendedDepthMm: footingDepth,
      recommendedIsolatedWidthM: isolatedWidthManual,
      recommendedStripWidthM: stripWidthManual,
      recommendedRaftLengthM: raftLengthManual,
      recommendedRaftWidthM: raftWidthManual,
      report: initial,
      notes: [`Current ${initial.selectedType} foundation already passes all checks.`],
    };
  }

  // First keep user's forcedType (or autoType) and step depth D up to 2000mm
  const lockedType = forcedType !== 'Auto' ? forcedType : initial.selectedType;
  for (let d = Math.max(startDepth, lockedType === 'Raft' ? 300 : startDepth); d <= 2000; d += 50) {
    const rep = calculateFoundationDesign(
      joints, frames, results, footingP, footingSbc, footingConcreteGrade, footingRebarDia,
      d, lockedType, isolatedWidthManual, stripWidthManual, raftLengthManual, raftWidthManual,
      sections, steelGrade
    );
    if (isPass(rep)) {
      return {
        recommendedType: rep.selectedType,
        recommendedDepthMm: d,
        recommendedIsolatedWidthM: isolatedWidthManual,
        recommendedStripWidthM: stripWidthManual,
        recommendedRaftLengthM: raftLengthManual,
        recommendedRaftWidthM: raftWidthManual,
        report: rep,
        notes: [`Kept ${rep.selectedType} type and manual plan overrides; increased depth ${footingDepth} → ${d} mm to PASS.`],
      };
    }
  }

  // If forcedType was 'Auto', escalate foundation type Isolated -> Strip -> Raft -> Pile
  if (forcedType === 'Auto') {
    for (const nextType of ['Strip', 'Raft'] as const) {
      if (nextType === initial.selectedType) continue;
      for (let d = Math.max(startDepth, nextType === 'Raft' ? 300 : 350); d <= 2000; d += 50) {
        const rep = calculateFoundationDesign(
          joints, frames, results, footingP, footingSbc, footingConcreteGrade, footingRebarDia,
          d, nextType, isolatedWidthManual, stripWidthManual, raftLengthManual, raftWidthManual,
          sections, steelGrade
        );
        if (isPass(rep)) {
          return {
            recommendedType: nextType,
            recommendedDepthMm: d,
            recommendedIsolatedWidthM: isolatedWidthManual,
            recommendedStripWidthM: stripWidthManual,
            recommendedRaftLengthM: raftLengthManual,
            recommendedRaftWidthM: raftWidthManual,
            report: rep,
            notes: [`Upgraded ${initial.selectedType} → ${nextType} (D=${d} mm) to satisfy bearing/shear/flexure checks.`],
          };
        }
      }
    }
  }

  return {
    recommendedType: forcedType === 'Auto' ? 'Pile' : initial.selectedType,
    recommendedDepthMm: footingDepth,
    recommendedIsolatedWidthM: isolatedWidthManual,
    recommendedStripWidthM: stripWidthManual,
    recommendedRaftLengthM: raftLengthManual,
    recommendedRaftWidthM: raftWidthManual,
    report: initial,
    notes: [
      `Shallow ${initial.selectedType} did not converge to PASS within D≤2000 mm while preserving manual overrides.`,
      forcedType === 'Auto'
        ? 'Recommend switching to Deep Pile Foundation (IS 2911) or Piled-Raft.'
        : 'Relax manual plan override, increase concrete grade, or switch foundation type.',
    ],
  };
}
