import { getIS456TauC, getIS456TauCMax } from './designEngine';
import {
  checkPunchingShearIS456,
  computeIS6403BearingCapacity,
  computeIS8009Settlement,
  solveZeroTensionBiaxialPressure,
  type BarSpacingSpec,
  type BbsRow,
  type BearingCapacityResult,
  type BiaxialPressureResult,
  type ConsolidationLayer,
  type ExposureCondition,
  type FoundationCheckItem,
  type PunchingShearResult,
  type RaftColumnLoad,
  type RaftDesignStrip,
  type SettlementResult,
  type SoilProfileParams,
} from './foundationStudioEngine';

/**
 * Clean-room Advanced Geotechnical & Foundation Engineering Engine (Indian Standards)
 * Standards implemented:
 *  - IS 2950 (Pt 1):1981  Design and construction of raft foundations
 *  - IS 2911:2010         Design and construction of pile foundations
 *  - IS 456:2000          Plain and reinforced concrete (Table 18, Cl. 26.2.1, 31.6, 34, 38, 40, Annex F)
 *  - IS 6403:1981         Bearing capacity of shallow foundations
 *  - IS 8009 (Pt 1):1976  Settlement calculation (including Terzaghi time-rate consolidation)
 *  - IS 1904:1986         General requirements for foundations in soils
 *  - IS 14458 (Pt 1 & 2):1998 Retaining walls for hill areas — design guidelines
 *  - IS 1893 (Pt 3):2014  Seismic earth pressure (Mononobe-Okabe dynamic increment)
 *  - IS 2502:1963         Code of practice for bending and fixing of bars (BBS)
 *
 * Sign conventions:
 *  - Plan coordinates: X along length L_m ([-L/2, +L/2]), Z along width B_m ([-B/2, +B/2]).
 *  - Axial load P_kN: positive downward (compression).
 *  - Bending moment Mx_kNm: produces stress gradient along X (+Mx pushes +X down).
 *  - Bending moment Mz_kNm: produces stress gradient along Z (+Mz pushes +Z down).
 *  - 2D contour grids: indexed [iz][ix] (rows along Z, columns along X).
 */

// ---------------------------------------------------------------------------
// INTERNAL CONSTANTS & UTILITIES
// ---------------------------------------------------------------------------

const STEEL_DENSITY_KG_PER_M3 = 7850;
const WATER_UNIT_WEIGHT_KN_M3 = 9.81;
const MIN_BAR_DIAS = [8, 10, 12, 16, 20, 25, 32] as const;

const ACM_CORNERS: ReadonlyArray<[number, number]> = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

const GAUSS_PTS_3: ReadonlyArray<number> = [-Math.sqrt(3 / 5), 0, Math.sqrt(3 / 5)];
const GAUSS_WTS_3: ReadonlyArray<number> = [5 / 9, 8 / 9, 5 / 9];

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.max(min, Math.min(max, value));
}

function safeDiv(num: number, den: number, fallback = 0): number {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-12) {
    return fallback;
  }
  return num / den;
}

function degToRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

function radToDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

function roundDown(value: number, step: number): number {
  if (step <= 0 || !Number.isFinite(value)) return value;
  return Math.floor((value + 1e-9) / step) * step;
}

function barArea_mm2(diaMm: number): number {
  return (Math.PI * diaMm * diaMm) / 4;
}

function barWeightPerM(diaMm: number): number {
  return (barArea_mm2(diaMm) / 1e6) * STEEL_DENSITY_KG_PER_M3;
}

function makeBbsRow(
  mark: string,
  description: string,
  diaMm: number,
  shape: BbsRow['shape'],
  count: number,
  cuttingLengthMm: number,
  spacingMm?: number
): BbsRow {
  const safeCount = Math.max(0, Math.round(count));
  const safeCut = Math.max(0, cuttingLengthMm);
  const totalLengthM = (safeCount * safeCut) / 1000;
  const weightKg = totalLengthM * barWeightPerM(diaMm);
  return {
    mark,
    description,
    diaMm,
    shape,
    spacingMm,
    count: safeCount,
    cuttingLengthMm: safeCut,
    totalLengthM,
    weightKg,
  };
}

function makeCheck(
  id: string,
  category: FoundationCheckItem['category'],
  name: string,
  clause: string,
  demand: number,
  capacity: number,
  unit: string,
  note?: string
): FoundationCheckItem {
  const ratio = safeDiv(demand, Math.max(1e-9, capacity), demand > 1e-9 ? 99 : 0);
  return {
    id,
    category,
    name,
    clause,
    demand: Number.isFinite(demand) ? demand : 0,
    capacity: Number.isFinite(capacity) ? capacity : 0,
    unit,
    ratio: Number.isFinite(ratio) ? ratio : 99,
    status: ratio <= 1.0 + 1e-6 ? 'PASS' : 'FAIL',
    note,
  };
}

function makeWarnCheck(
  id: string,
  category: FoundationCheckItem['category'],
  name: string,
  clause: string,
  demand: number,
  capacity: number,
  unit: string,
  note?: string
): FoundationCheckItem {
  const ratio = safeDiv(demand, Math.max(1e-9, capacity), demand > 1e-9 ? 99 : 0);
  return {
    id,
    category,
    name,
    clause,
    demand: Number.isFinite(demand) ? demand : 0,
    capacity: Number.isFinite(capacity) ? capacity : 0,
    unit,
    ratio: Number.isFinite(ratio) ? ratio : 99,
    status: ratio <= 1.0 + 1e-6 ? 'PASS' : 'WARN',
    note,
  };
}

function makeFosCheck(
  id: string,
  category: FoundationCheckItem['category'],
  name: string,
  clause: string,
  fosProvided: number,
  fosRequired: number,
  note?: string
): FoundationCheckItem {
  const ratio = fosProvided <= 1e-9 ? 99 : safeDiv(fosRequired, fosProvided, 99);
  return {
    id,
    category,
    name,
    clause,
    demand: fosRequired,
    capacity: Math.min(99.9, Number.isFinite(fosProvided) ? fosProvided : 99.9),
    unit: 'FOS',
    ratio: Number.isFinite(ratio) ? ratio : 99,
    status: fosProvided + 1e-6 >= fosRequired ? 'PASS' : 'FAIL',
    note,
  };
}

// ---------------------------------------------------------------------------
// INTERNAL IS 456:2000 REINFORCEMENT & SERVICEABILITY HELPERS
// ---------------------------------------------------------------------------

/** IS 456:2000 Cl. 38.1 limiting neutral axis depth ratio xu,max / d */
function getIS456XuMaxRatio(fy_MPa: number): number {
  const fy = Math.max(200, fy_MPa);
  if (Math.abs(fy - 250) < 1) return 0.53;
  if (Math.abs(fy - 415) < 1) return 0.48;
  if (Math.abs(fy - 500) < 1) return 0.46;
  if (Math.abs(fy - 550) < 1) return 0.44;
  return clamp(0.0035 / (0.0055 + (0.87 * fy) / 200000), 0.35, 0.55);
}

/** IS 456:2000 Cl. 40.2.1.1 solid slab/footing shear strength factor ks */
function getIS456SlabShearFactor(D_mm: number): number {
  if (D_mm >= 300) return 1.0;
  if (D_mm <= 150) return 1.3;
  return 1.3 - ((D_mm - 150) / 150) * 0.3;
}

/** IS 456:2000 Cl. 26.2.1.1 design bond stress tau_bd (MPa) */
function getIS456TauBd(fck_MPa: number, fy_MPa: number): number {
  const pts: ReadonlyArray<[number, number]> = [
    [15, 1.0],
    [20, 1.2],
    [25, 1.4],
    [30, 1.5],
    [35, 1.7],
    [40, 1.9],
  ];
  const f = Math.max(15, fck_MPa);
  let base = 1.9;
  if (f <= 15) {
    base = 1.0;
  } else if (f < 40) {
    for (let i = 0; i < pts.length - 1; i++) {
      const [f1, t1] = pts[i];
      const [f2, t2] = pts[i + 1];
      if (f >= f1 && f <= f2) {
        base = t1 + ((f - f1) / (f2 - f1)) * (t2 - t1);
        break;
      }
    }
  }
  return fy_MPa >= 400 ? base * 1.6 : base;
}

/** IS 456:2000 Cl. 26.2.1 development length Ld in tension (mm) */
function getIS456DevelopmentLength(diaMm: number, fy_MPa: number, fck_MPa: number): number {
  const sigmaS = 0.87 * Math.max(200, fy_MPa);
  const tauBd = Math.max(0.5, getIS456TauBd(fck_MPa, fy_MPa));
  return (diaMm * sigmaS) / (4 * tauBd);
}

/** IS 456:2000 Cl. 26.5.2.1 minimum flexural steel ratio */
function getIS456MinSteelRatio(fy_MPa: number): number {
  return fy_MPa >= 400 ? 0.0012 : 0.0015;
}

/** IS 456:2000 Cl. 38.1 rectangular section flexural design */
function solveIS456Flexure(
  Mu_kNm: number,
  b_mm: number,
  d_mm: number,
  fck_MPa: number,
  fy_MPa: number
): { MuLim_kNm: number; AstReq_mm2: number; isSinglyOk: boolean } {
  const b = Math.max(10, b_mm);
  const d = Math.max(20, d_mm);
  const fck = Math.max(15, fck_MPa);
  const fy = Math.max(250, fy_MPa);
  const xuRatio = getIS456XuMaxRatio(fy);
  const muLimNmm = 0.36 * fck * b * d * d * xuRatio * (1 - 0.42 * xuRatio);
  const MuLim_kNm = muLimNmm / 1e6;
  const muAbs = Math.max(0, Math.abs(Mu_kNm));
  const muNmm = muAbs * 1e6;

  if (muAbs < 1e-6) {
    return { MuLim_kNm, AstReq_mm2: 0, isSinglyOk: true };
  }
  if (muNmm <= muLimNmm) {
    const disc = Math.max(0, 1 - (4.6 * muNmm) / (fck * b * d * d));
    const AstReq_mm2 = 0.5 * (fck / fy) * (1 - Math.sqrt(disc)) * b * d;
    return { MuLim_kNm, AstReq_mm2, isSinglyOk: true };
  }
  const astLim =
    0.5 * (fck / fy) * (1 - Math.sqrt(Math.max(0, 1 - (4.6 * muLimNmm) / (fck * b * d * d)))) * b * d;
  const excess = muNmm - muLimNmm;
  const lever = Math.max(20, d - 50);
  const AstReq_mm2 = astLim + excess / (0.87 * fy * lever);
  return { MuLim_kNm, AstReq_mm2, isSinglyOk: false };
}

/** Exact IS 456:2000 Cl. 38.1 parabolic-rectangular stress block integration for tapered/trapezoidal section */
function solveIS456TrapezoidFlexure(
  Mu_kNm: number,
  d_mm: number,
  fck_MPa: number,
  fy_MPa: number,
  widthAtDepthMm: (u_mm: number) => number
): { MuLim_kNm: number; AstReq_mm2: number; xu_mm: number; xuMax_mm: number; isSinglyOk: boolean } {
  const d = Math.max(25, d_mm);
  const fck = Math.max(15, fck_MPa);
  const fy = Math.max(250, fy_MPa);
  const xuMax = getIS456XuMaxRatio(fy) * d;
  const muAbsNmm = Math.max(0, Math.abs(Mu_kNm)) * 1e6;

  const evalBlock = (xu: number): { forceN: number; momentNmm: number } => {
    if (xu <= 1e-6) return { forceN: 0, momentNmm: 0 };
    const nSlices = 40;
    const dy = xu / nSlices;
    let forceN = 0;
    let momentNmm = 0;
    for (let i = 0; i < nSlices; i++) {
      const y = (i + 0.5) * dy;
      const eps = 0.0035 * ((xu - y) / xu);
      const ratio = eps / 0.002;
      const sigma = 0.446 * fck * (eps >= 0.002 ? 1.0 : Math.max(0, 2 * ratio - ratio * ratio));
      const df = sigma * Math.max(10, widthAtDepthMm(y)) * dy;
      forceN += df;
      momentNmm += df * (d - y);
    }
    return { forceN, momentNmm };
  };

  const lim = evalBlock(xuMax);
  const MuLim_kNm = lim.momentNmm / 1e6;

  if (muAbsNmm < 1e-3) {
    return { MuLim_kNm, AstReq_mm2: 0, xu_mm: 0, xuMax_mm: xuMax, isSinglyOk: true };
  }

  if (muAbsNmm > lim.momentNmm) {
    const excess = muAbsNmm - lim.momentNmm;
    const astLim = lim.forceN / (0.87 * fy);
    const lever = Math.max(20, d - 50);
    return {
      MuLim_kNm,
      AstReq_mm2: astLim + excess / (0.87 * fy * lever),
      xu_mm: xuMax,
      xuMax_mm: xuMax,
      isSinglyOk: false,
    };
  }

  let lo = 0;
  let hi = xuMax;
  for (let iter = 0; iter < 40; iter++) {
    const mid = 0.5 * (lo + hi);
    const m = evalBlock(mid).momentNmm;
    if (m < muAbsNmm) lo = mid;
    else hi = mid;
  }
  const xu = 0.5 * (lo + hi);
  const sol = evalBlock(xu);
  return {
    MuLim_kNm,
    AstReq_mm2: sol.forceN / (0.87 * fy),
    xu_mm: xu,
    xuMax_mm: xuMax,
    isSinglyOk: true,
  };
}

/** Select practical bar diameter and spacing per meter width respecting IS 456 limits */
function selectBarSpacing(
  astReq_mm2pm: number,
  d_mm: number,
  preferredDiaMm?: number,
  minSpacingMm = 90,
  maxSpacingHardMm = 300
): BarSpacingSpec {
  const maxSp = Math.max(minSpacingMm, Math.min(maxSpacingHardMm, 3 * d_mm));
  const req = Math.max(1, astReq_mm2pm);
  const candidates = preferredDiaMm
    ? [preferredDiaMm, ...MIN_BAR_DIAS.filter((dia) => dia > preferredDiaMm)]
    : [12, 16, 20, 25, 32];

  for (const dia of candidates) {
    const ab = barArea_mm2(dia);
    const exactSp = (1000 * ab) / req;
    if (exactSp >= minSpacingMm) {
      const sp = Math.min(maxSp, Math.max(minSpacingMm, roundDown(exactSp, 25)));
      const astProv = (1000 * ab) / sp;
      if (astProv + 1e-6 >= req) {
        return { diaMm: dia, spacingMm: sp, astProvided_mm2pm: astProv };
      }
      const spTight = Math.max(minSpacingMm, roundDown(exactSp, 10));
      const astProvTight = (1000 * ab) / spTight;
      if (astProvTight + 1e-6 >= req) {
        return { diaMm: dia, spacingMm: spTight, astProvided_mm2pm: astProvTight };
      }
    }
  }
  const fallbackDia = 32;
  const sp = 75;
  return {
    diaMm: fallbackDia,
    spacingMm: sp,
    astProvided_mm2pm: (1000 * barArea_mm2(fallbackDia)) / sp,
  };
}

/** IS 456:2000 Annex F surface crack width estimate (mm) under SLS moment */
function computeIS456CrackWidth(
  Msls_kNmpm: number,
  D_mm: number,
  d_mm: number,
  cover_mm: number,
  diaMm: number,
  spacingMm: number,
  astProv_mm2pm: number,
  fck_MPa: number
): number {
  const M = Math.max(0, Math.abs(Msls_kNmpm));
  if (M < 1e-6 || astProv_mm2pm <= 1e-6 || d_mm <= 10) return 0;

  const b = 1000;
  const Es = 200000;
  const Ec = 5000 * Math.sqrt(Math.max(15, fck_MPa));
  const m = Math.max(6, Es / (0.5 * Ec));

  const mAs = m * astProv_mm2pm;
  const disc = mAs * mAs + 2 * b * mAs * d_mm;
  const x = (-mAs + Math.sqrt(Math.max(0, disc))) / b;

  const lever = Math.max(10, d_mm - x / 3);
  const fs = (M * 1e6) / (astProv_mm2pm * lever);
  const eps1 = ((D_mm - x) / Math.max(1, d_mm - x)) * (fs / Es);
  const stiffening =
    (b * (D_mm - x) * (D_mm - x)) / Math.max(1, 3 * Es * astProv_mm2pm * (d_mm - x));
  const epsM = Math.max(0, eps1 - stiffening);

  const halfS = spacingMm / 2;
  const distToCenter = cover_mm + diaMm / 2;
  const aCr = Math.max(cover_mm, Math.sqrt(halfS * halfS + distToCenter * distToCenter) - diaMm / 2);
  const denom = 1 + (2 * (aCr - cover_mm)) / Math.max(1, D_mm - x);
  return Math.max(0, (3 * aCr * epsM) / Math.max(1, denom));
}

function getCrackWidthLimit(exposure: ExposureCondition = 'Moderate'): number {
  return exposure === 'Mild' ? 0.3 : 0.2;
}

/** Integrate nonnegative piecewise-linear soil pressure plane over [x1,x2]x[z1,z2] */
function integrateBiaxialPlane(
  plane: { a: number; b: number; c: number },
  x1: number,
  x2: number,
  z1: number,
  z2: number,
  refX: number,
  refZ: number
): { force_kN: number; momentX_kNm: number; momentZ_kNm: number } {
  if (x2 <= x1 + 1e-9 || z2 <= z1 + 1e-9) {
    return { force_kN: 0, momentX_kNm: 0, momentZ_kNm: 0 };
  }
  const nSub = 24;
  const dx = (x2 - x1) / nSub;
  const dz = (z2 - z1) / nSub;
  const dA = dx * dz;
  let force = 0;
  let mX = 0;
  let mZ = 0;
  for (let iz = 0; iz < nSub; iz++) {
    const z = z1 + (iz + 0.5) * dz;
    for (let ix = 0; ix < nSub; ix++) {
      const x = x1 + (ix + 0.5) * dx;
      const q = Math.max(0, plane.a + plane.b * x + plane.c * z);
      if (q > 0) {
        const df = q * dA;
        force += df;
        mX += df * (x - refX);
        mZ += df * (z - refZ);
      }
    }
  }
  return { force_kN: force, momentX_kNm: mX, momentZ_kNm: mZ };
}

/** Integrate a 2D pressure grid masked by active elements over [x1,x2]x[z1,z2] */
function integrateMaskedPressureGrid(
  nodesX: number[],
  nodesZ: number[],
  qGrid: number[][],
  elemActive: Uint8Array,
  x1: number,
  x2: number,
  z1: number,
  z2: number,
  refX: number,
  refZ: number
): { force_kN: number; momentX_kNm: number; momentZ_kNm: number } {
  const nxNodes = nodesX.length;
  const nzNodes = nodesZ.length;
  const nx = nxNodes - 1;
  const nz = nzNodes - 1;
  if (nx < 1 || nz < 1 || x2 <= x1 + 1e-9 || z2 <= z1 + 1e-9) {
    return { force_kN: 0, momentX_kNm: 0, momentZ_kNm: 0 };
  }
  const hx = nodesX[1] - nodesX[0];
  const hz = nodesZ[1] - nodesZ[0];
  const xMin = Math.max(nodesX[0], x1);
  const xMax = Math.min(nodesX[nx], x2);
  const zMin = Math.max(nodesZ[0], z1);
  const zMax = Math.min(nodesZ[nz], z2);
  if (xMax <= xMin + 1e-9 || zMax <= zMin + 1e-9) {
    return { force_kN: 0, momentX_kNm: 0, momentZ_kNm: 0 };
  }

  const subX = Math.max(8, Math.ceil(((xMax - xMin) / Math.max(1e-6, hx)) * 4));
  const subZ = Math.max(8, Math.ceil(((zMax - zMin) / Math.max(1e-6, hz)) * 4));
  const dx = (xMax - xMin) / subX;
  const dz = (zMax - zMin) / subZ;
  const dA = dx * dz;
  let force = 0;
  let mX = 0;
  let mZ = 0;

  for (let iz = 0; iz < subZ; iz++) {
    const z = zMin + (iz + 0.5) * dz;
    const ez = clamp(Math.floor((z - nodesZ[0]) / hz), 0, nz - 1);
    const v = clamp((z - nodesZ[ez]) / hz, 0, 1);
    for (let ix = 0; ix < subX; ix++) {
      const x = xMin + (ix + 0.5) * dx;
      const ex = clamp(Math.floor((x - nodesX[0]) / hx), 0, nx - 1);
      if (!elemActive[ez * nx + ex]) continue;
      const u = clamp((x - nodesX[ex]) / hx, 0, 1);
      const q00 = qGrid[ez][ex];
      const q10 = qGrid[ez][ex + 1];
      const q11 = qGrid[ez + 1][ex + 1];
      const q01 = qGrid[ez + 1][ex];
      const q =
        (1 - u) * (1 - v) * q00 +
        u * (1 - v) * q10 +
        u * v * q11 +
        (1 - u) * v * q01;
      if (q > 0) {
        const df = q * dA;
        force += df;
        mX += df * (x - refX);
        mZ += df * (z - refZ);
      }
    }
  }
  return { force_kN: force, momentX_kNm: mX, momentZ_kNm: mZ };
}

// ---------------------------------------------------------------------------
// INTERNAL 4-NODE ACM/MZC PLATE ELEMENT & BANDED CHOLESKY SOLVER
// ---------------------------------------------------------------------------

/** Evaluate 12 ACM shape functions and first derivatives at (xi, eta) for half-sides (a, b) */
function evalAcmShapeAndFirstDeriv(
  xi: number,
  eta: number,
  a: number,
  b: number
): { N: Float64Array; dNdx: Float64Array; dNdz: Float64Array } {
  const N = new Float64Array(12);
  const dNdx = new Float64Array(12);
  const dNdz = new Float64Array(12);

  for (let i = 0; i < 4; i++) {
    const xiI = ACM_CORNERS[i][0];
    const etaI = ACM_CORNERS[i][1];
    const t = xiI * xi;
    const s = etaI * eta;
    const base = i * 3;

    N[base] = 0.125 * (1 + t) * (1 + s) * (2 + t + s - t * t - s * s);
    dNdx[base] = (xiI / a) * 0.125 * (1 + s) * (3 + s - s * s - 3 * t * t);
    dNdz[base] = (etaI / b) * 0.125 * (1 + t) * (3 + t - t * t - 3 * s * s);

    const pT = (t - 1) * (t + 1) * (t + 1);
    N[base + 1] = (a / 8) * xiI * pT * (1 + s);
    dNdx[base + 1] = 0.125 * (3 * t * t + 2 * t - 1) * (1 + s);
    dNdz[base + 1] = (a / (8 * b)) * xiI * etaI * pT;

    const pS = (s - 1) * (s + 1) * (s + 1);
    N[base + 2] = (b / 8) * etaI * (1 + t) * pS;
    dNdx[base + 2] = (b / (8 * a)) * xiI * etaI * pS;
    dNdz[base + 2] = 0.125 * (1 + t) * (3 * s * s + 2 * s - 1);
  }
  return { N, dNdx, dNdz };
}

/** Evaluate 3x12 Kirchhoff curvature matrix B = [-d2N/dx2, -d2N/dz2, -2*d2N/dxdz] */
function evalAcmCurvatureB(xi: number, eta: number, a: number, b: number, B: Float64Array): void {
  const invA2 = 1 / (a * a);
  const invB2 = 1 / (b * b);
  const invAB = 1 / (a * b);

  for (let i = 0; i < 4; i++) {
    const xiI = ACM_CORNERS[i][0];
    const etaI = ACM_CORNERS[i][1];
    const t = xiI * xi;
    const s = etaI * eta;
    const c = i * 3;

    B[c] = -invA2 * (-0.75 * t * (1 + s));
    B[12 + c] = -invB2 * (-0.75 * s * (1 + t));
    B[24 + c] = -2 * invAB * (0.125 * xiI * etaI * (4 - 3 * t * t - 3 * s * s));

    B[c + 1] = -invA2 * ((a / 8) * xiI * (6 * t + 2) * (1 + s));
    B[12 + c + 1] = 0;
    B[24 + c + 1] = -2 * invAB * ((a / 8) * etaI * (3 * t * t + 2 * t - 1));

    B[c + 2] = 0;
    B[12 + c + 2] = -invB2 * ((b / 8) * etaI * (6 * s + 2) * (1 + t));
    B[24 + c + 2] = -2 * invAB * ((b / 8) * xiI * (3 * s * s + 2 * s - 1));
  }
}

/** Build exact 12x12 bending stiffness matrix Ke via 3x3 Gauss quadrature */
function buildAcmElementStiffness(hx: number, hz: number, D0: number, nu: number): Float64Array {
  const a = hx / 2;
  const b = hz / 2;
  const Ke = new Float64Array(144);
  const B = new Float64Array(36);
  const DB = new Float64Array(36);
  const d00 = D0;
  const d01 = D0 * nu;
  const d22 = D0 * (1 - nu) * 0.5;
  const jac = a * b;

  for (let gi = 0; gi < 3; gi++) {
    const xi = GAUSS_PTS_3[gi];
    const wx = GAUSS_WTS_3[gi];
    for (let gj = 0; gj < 3; gj++) {
      const eta = GAUSS_PTS_3[gj];
      const wt = wx * GAUSS_WTS_3[gj] * jac;
      evalAcmCurvatureB(xi, eta, a, b, B);

      for (let j = 0; j < 12; j++) {
        const b0 = B[j];
        const b1 = B[12 + j];
        const b2 = B[24 + j];
        DB[j] = d00 * b0 + d01 * b1;
        DB[12 + j] = d01 * b0 + d00 * b1;
        DB[24 + j] = d22 * b2;
      }

      for (let r = 0; r < 12; r++) {
        const br0 = B[r] * wt;
        const br1 = B[12 + r] * wt;
        const br2 = B[24 + r] * wt;
        const rowOff = r * 12;
        for (let c = r; c < 12; c++) {
          Ke[rowOff + c] += br0 * DB[c] + br1 * DB[12 + c] + br2 * DB[24 + c];
        }
      }
    }
  }
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < r; c++) {
      Ke[r * 12 + c] = Ke[c * 12 + r];
    }
  }
  return Ke;
}

/** Symmetric lower-banded Cholesky solver: mat[row * bw + (row - col)] */
function solveBandedCholesky(
  mat: Float64Array,
  n: number,
  bw: number,
  rhs: Float64Array
): Float64Array | null {
  const L = new Float64Array(mat.length);
  for (let i = 0; i < n; i++) {
    const jStart = Math.max(0, i - bw + 1);
    const iOff = i * bw;
    for (let j = jStart; j <= i; j++) {
      let sum = mat[iOff + (i - j)];
      const kStart = Math.max(0, i - bw + 1, j - bw + 1);
      const jOff = j * bw;
      for (let k = kStart; k < j; k++) {
        sum -= L[iOff + (i - k)] * L[jOff + (j - k)];
      }
      if (i === j) {
        if (sum <= 1e-12 || !Number.isFinite(sum)) return null;
        L[iOff] = Math.sqrt(sum);
      } else {
        L[iOff + (i - j)] = sum / L[jOff];
      }
    }
  }

  const y = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let sum = rhs[i];
    const jStart = Math.max(0, i - bw + 1);
    const iOff = i * bw;
    for (let j = jStart; j < i; j++) {
      sum -= L[iOff + (i - j)] * y[j];
    }
    y[i] = sum / L[iOff];
  }

  const x = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let sum = y[i];
    const kEnd = Math.min(n - 1, i + bw - 1);
    for (let k = i + 1; k <= kEnd; k++) {
      sum -= L[k * bw + (k - i)] * x[k];
    }
    x[i] = sum / L[i * bw];
  }
  return x;
}

/** Exact Wood-Armer (1968) orthogonal plate design moments (+M = sagging, bottom tension) */
function computeWoodArmerPair(
  mx: number,
  mz: number,
  mxy: number
): { mxBot: number; mzBot: number; mxTop: number; mzTop: number } {
  const absXY = Math.abs(mxy);
  const xy2 = mxy * mxy;

  const solvePositive = (a: number, b: number): [number, number] => {
    let ra = a + absXY;
    let rb = b + absXY;
    if (ra < 0 && rb < 0) return [0, 0];
    if (ra < 0) {
      ra = 0;
      rb = Math.abs(a) > 1e-9 ? b + xy2 / Math.abs(a) : b;
    } else if (rb < 0) {
      rb = 0;
      ra = Math.abs(b) > 1e-9 ? a + xy2 / Math.abs(b) : a;
    }
    return [Math.max(0, ra), Math.max(0, rb)];
  };

  const [mxBot, mzBot] = solvePositive(mx, mz);
  const [mxTop, mzTop] = solvePositive(-mx, -mz);
  return { mxBot, mzBot, mxTop, mzTop };
}

// ---------------------------------------------------------------------------
// 1. COUPLED PILED-RAFT HYBRID FEM — IS 2950 (PT 1):1981 + IS 2911:2010
// ---------------------------------------------------------------------------

export interface RaftOpening {
  x_m: number; // center X relative to raft center
  z_m: number; // center Z relative to raft center
  w_m: number; // width along X
  h_m: number; // height along Z
}

export interface LShapeCutout {
  corner: 'NE' | 'NW' | 'SE' | 'SW';
  w_m: number; // notch width along X
  h_m: number; // notch depth along Z
}

export interface RaftPileSpec {
  id: string;
  x_m: number;
  z_m: number;
  diaMm: number;
  lengthM: number;
  E_GPa?: number;
  efficiencyFactor?: number;
  qGeoAllowKN: number;
  qGeoUltKN?: number;
}

export interface PiledRaftInput {
  L_m: number;
  B_m: number;
  D_mm: number;
  Df_m?: number;
  columns: RaftColumnLoad[];
  piles: RaftPileSpec[];
  soil: SoilProfileParams;
  ks_kNm3?: number;
  openings?: RaftOpening[];
  lShapeCutout?: LShapeCutout;
  nx?: number;
  nz?: number;
  fck_MPa?: number;
  fy_MPa?: number;
  cover_mm?: number;
  gammaConc_kNm3?: number;
  includeSelfWeight?: boolean;
  maxIterations?: number;
  clayLayers?: ConsolidationLayer[];
  exposureCondition?: ExposureCondition;
  /** Factor applied when Pu_kN is omitted on a column (defaults to 1.5; envelope uses 1.0 for ULS combos). */
  ulsLoadFactorOverride?: number;
  /** Apply automatic IS 2911 spacing-based Converse-Labarre pile group efficiency when efficiencyFactor is omitted. */
  autoGroupEfficiency?: boolean;
  /** Internal mode used by envelope solver to avoid running dummy SLS/ULS paired solves. */
  solveMode?: 'both' | 'slsOnly' | 'ulsOnly';
}

export interface PileReactionResult {
  id: string;
  x_m: number;
  z_m: number;
  loadKN: number;
  capacityKN: number;
  ratio: number;
  yielded: boolean;
}

export interface PiledRaftPeakWoodArmer {
  peakMxBot_kNmpm: number;
  peakMxTop_kNmpm: number;
  peakMzBot_kNmpm: number;
  peakMzTop_kNmpm: number;
  suggestedBotX: BarSpacingSpec;
  suggestedTopX: BarSpacingSpec;
  suggestedBotZ: BarSpacingSpec;
  suggestedTopZ: BarSpacingSpec;
}

export interface PiledRaftResult {
  nodesX: number[];
  nodesZ: number[];
  activeMask: boolean[][]; // [iz][ix]
  wGridMm: number[][];     // [iz][ix] SLS settlement (mm, + downward)
  qGridKPa: number[][];    // [iz][ix] SLS soil pressure (kPa, >= 0)
  mxGrid: number[][];      // [iz][ix] ULS M_xx (kNm/m, + sagging)
  mzGrid: number[][];      // [iz][ix] ULS M_zz (kNm/m, + sagging)
  mxyGrid: number[][];     // [iz][ix] ULS M_xz (kNm/m)
  woodArmerGrids: {
    mxBot: number[][];
    mxTop: number[][];
    mzBot: number[][];
    mzTop: number[][];
  };
  totalLoadKN: number;
  pileLoadTotalKN: number;
  raftSoilLoadTotalKN: number;
  pileLoadSharePct: number;
  raftLoadSharePct: number;
  upliftNodeCount: number;
  equilibriumErrorPct: number;
  pileReactions: PileReactionResult[];
  punchingChecks: PunchingShearResult[];
  peakWoodArmer: PiledRaftPeakWoodArmer;
  designStrips: RaftDesignStrip[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
  concreteVol: number;
  pileConcreteVol: number;
  rebarWeightKg: number;
  bbsRows: BbsRow[];
  bearingCapacity: BearingCapacityResult;
  settlement: SettlementResult;
  rigidity: {
    kr_IS2950: number;
    characteristicLength_m: number;
    classification: 'Rigid' | 'Semi-Rigid' | 'Flexible';
  };
  summary: {
    ksUsed_kNm3: number;
    maxSettlement_mm: number;
    minSettlement_mm: number;
    differentialSettlement_mm: number;
    qMax_kPa: number;
    qAvg_kPa: number;
    activeNodeCount: number;
    totalNodeCount: number;
    slsIterations: number;
    ulsIterations: number;
    overturningUnstable: boolean;
  };
}

function isElementInsideCutout(
  xc: number,
  zc: number,
  L: number,
  B: number,
  openings?: RaftOpening[],
  lShapeCutout?: LShapeCutout
): boolean {
  if (lShapeCutout && lShapeCutout.w_m > 0 && lShapeCutout.h_m > 0) {
    const w = Math.min(L * 0.9, lShapeCutout.w_m);
    const h = Math.min(B * 0.9, lShapeCutout.h_m);
    switch (lShapeCutout.corner) {
      case 'NE':
        if (xc > L / 2 - w && zc > B / 2 - h) return true;
        break;
      case 'NW':
        if (xc < -L / 2 + w && zc > B / 2 - h) return true;
        break;
      case 'SE':
        if (xc > L / 2 - w && zc < -B / 2 + h) return true;
        break;
      case 'SW':
        if (xc < -L / 2 + w && zc < -B / 2 + h) return true;
        break;
    }
  }
  if (openings) {
    for (const op of openings) {
      if (op.w_m <= 0 || op.h_m <= 0) continue;
      if (Math.abs(xc - op.x_m) < op.w_m / 2 && Math.abs(zc - op.z_m) < op.h_m / 2) {
        return true;
      }
    }
  }
  return false;
}

/** Converse-Labarre pile group efficiency estimate for closely spaced groups (IS 2911) */
function computePileSpacingEfficiency(pile: RaftPileSpec, allPiles: RaftPileSpec[]): number {
  if (allPiles.length <= 1) return 1.0;
  const diaM = Math.max(0.15, pile.diaMm / 1000);
  let minDist = Infinity;
  let neighbors = 0;
  for (const other of allPiles) {
    if (other === pile) continue;
    const d = Math.hypot(pile.x_m - other.x_m, pile.z_m - other.z_m);
    if (d > 1e-6) {
      minDist = Math.min(minDist, d);
      if (d <= 6 * diaM) neighbors++;
    }
  }
  if (!Number.isFinite(minDist) || minDist >= 5 * diaM) return 1.0;
  const thetaDeg = radToDeg(Math.atan(diaM / Math.max(diaM * 1.1, minDist)));
  const nEff = Math.min(4, Math.max(2, neighbors + 1));
  const eff = 1 - (thetaDeg / 90) * ((nEff - 1) / nEff);
  return clamp(eff, 0.55, 1.0);
}

/**
 * Coupled Piled-Raft Hybrid FEM solver (IS 2950 Part 1:1981 + IS 2911:2010)
 * using 4-node ACM/MZC Kirchhoff plate elements (3x3 Gauss) with lower-banded
 * Cholesky factorization, opening/L-shape cutouts, tension-cut-off Winkler soil
 * springs, and nonlinear capped elastic-perfectly-plastic pile springs.
 */
export function solvePiledRaftWinklerFEM(input: PiledRaftInput): PiledRaftResult {
  const L = Math.max(1.0, input.L_m);
  const B = Math.max(1.0, input.B_m);
  const D_mm = Math.max(250, input.D_mm);
  const t_m = D_mm / 1000;
  const Df_m = Math.max(t_m, input.Df_m ?? t_m + 0.6);
  const fck = Math.max(15, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const cover_mm = Math.max(40, input.cover_mm ?? 50);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const includeSW = input.includeSelfWeight ?? true;
  const ulsFactor = input.ulsLoadFactorOverride ?? 1.5;
  const nx = Math.round(clamp(input.nx ?? 16, 8, 24));
  const nz = Math.round(clamp(input.nz ?? 16, 8, 24));
  const maxIter = Math.round(clamp(input.maxIterations ?? 25, 4, 40));

  const hx = L / nx;
  const hz = B / nz;
  const a = hx / 2;
  const b = hz / 2;
  const nXNodes = nx + 1;
  const nZNodes = nz + 1;
  const nNodes = nXNodes * nZNodes;
  const nDof = 3 * nNodes;
  const bw = 3 * nXNodes + 6;

  const nodesX: number[] = [];
  const nodesZ: number[] = [];
  for (let ix = 0; ix < nXNodes; ix++) nodesX.push(-L / 2 + ix * hx);
  for (let iz = 0; iz < nZNodes; iz++) nodesZ.push(-B / 2 + iz * hz);

  // Build element & node active masks (skipping openings and L-shape notches)
  const elemActive = new Uint8Array(nx * nz);
  const nodeActive = new Uint8Array(nNodes);
  const tribArea = new Float64Array(nNodes);
  let activeElemCount = 0;

  for (let ez = 0; ez < nz; ez++) {
    const zc = -B / 2 + (ez + 0.5) * hz;
    for (let ex = 0; ex < nx; ex++) {
      const xc = -L / 2 + (ex + 0.5) * hx;
      const insideCutout = isElementInsideCutout(xc, zc, L, B, input.openings, input.lShapeCutout);
      if (!insideCutout) {
        elemActive[ez * nx + ex] = 1;
        activeElemCount++;
        const n0 = ez * nXNodes + ex;
        const n1 = ez * nXNodes + ex + 1;
        const n2 = (ez + 1) * nXNodes + ex + 1;
        const n3 = (ez + 1) * nXNodes + ex;
        const qArea = 0.25 * hx * hz;
        for (const ni of [n0, n1, n2, n3]) {
          nodeActive[ni] = 1;
          tribArea[ni] += qArea;
        }
      }
    }
  }

  // Guard against degenerate cutout wiping out all elements
  if (activeElemCount === 0) {
    elemActive.fill(1);
    nodeActive.fill(1);
    activeElemCount = nx * nz;
    for (let ez = 0; ez < nz; ez++) {
      for (let ex = 0; ex < nx; ex++) {
        const qArea = 0.25 * hx * hz;
        tribArea[ez * nXNodes + ex] += qArea;
        tribArea[ez * nXNodes + ex + 1] += qArea;
        tribArea[(ez + 1) * nXNodes + ex + 1] += qArea;
        tribArea[(ez + 1) * nXNodes + ex] += qArea;
      }
    }
  }

  const activeMask: boolean[][] = Array.from({ length: nZNodes }, (_, iz) =>
    Array.from({ length: nXNodes }, (_, ix) => nodeActive[iz * nXNodes + ix] === 1)
  );
  let activeNodeCount = 0;
  let activeArea_m2 = 0;
  for (let n = 0; n < nNodes; n++) {
    if (nodeActive[n]) {
      activeNodeCount++;
      activeArea_m2 += tribArea[n];
    }
  }

  const findNearestActiveElement = (x: number, z: number): { ex: number; ez: number } => {
    const cx = clamp(x, -L / 2, L / 2);
    const cz = clamp(z, -B / 2, B / 2);
    const ex0 = clamp(Math.floor((cx + L / 2) / hx), 0, nx - 1);
    const ez0 = clamp(Math.floor((cz + B / 2) / hz), 0, nz - 1);
    if (elemActive[ez0 * nx + ex0]) return { ex: ex0, ez: ez0 };
    let bestEx = ex0;
    let bestEz = ez0;
    let bestDist = Infinity;
    for (let ez = 0; ez < nz; ez++) {
      const zc = -B / 2 + (ez + 0.5) * hz;
      for (let ex = 0; ex < nx; ex++) {
        if (!elemActive[ez * nx + ex]) continue;
        const xc = -L / 2 + (ex + 0.5) * hx;
        const d = (xc - cx) * (xc - cx) + (zc - cz) * (zc - cz);
        if (d < bestDist) {
          bestDist = d;
          bestEx = ex;
          bestEz = ez;
        }
      }
    }
    return { ex: bestEx, ez: bestEz };
  };

  // Bearing capacity & Winkler subgrade modulus
  const bearingCapacity = computeIS6403BearingCapacity(
    input.soil,
    Math.min(L, B),
    Math.max(L, B),
    Df_m,
    0
  );
  const ks = Math.max(
    500,
    input.ks_kNm3 ?? Math.max(5000, 120 * Math.max(50, bearingCapacity.qAllowableUsed))
  );

  // Plate flexural rigidity D0 = E t^3 / (12 (1 - nu^2))
  const Ec_kPa = 5000 * Math.sqrt(fck) * 1000;
  const nuC = 0.2;
  const D0 = (Ec_kPa * Math.pow(t_m, 3)) / (12 * (1 - nuC * nuC));
  const Ke = buildAcmElementStiffness(hx, hz, D0, nuC);

  // Assemble lower-banded plate stiffness over active elements only
  const Kplate = new Float64Array(nDof * bw);
  const elemDofs = new Int32Array(12);
  for (let ez = 0; ez < nz; ez++) {
    for (let ex = 0; ex < nx; ex++) {
      if (!elemActive[ez * nx + ex]) continue;
      const nodes = [
        ez * nXNodes + ex,
        ez * nXNodes + ex + 1,
        (ez + 1) * nXNodes + ex + 1,
        (ez + 1) * nXNodes + ex,
      ];
      for (let i = 0; i < 4; i++) {
        elemDofs[i * 3] = nodes[i] * 3;
        elemDofs[i * 3 + 1] = nodes[i] * 3 + 1;
        elemDofs[i * 3 + 2] = nodes[i] * 3 + 2;
      }
      for (let r = 0; r < 12; r++) {
        const gR = elemDofs[r];
        for (let c = 0; c < 12; c++) {
          const gC = elemDofs[c];
          if (gR >= gC) {
            const diff = gR - gC;
            if (diff < bw) Kplate[gR * bw + diff] += Ke[r * 12 + c];
          }
        }
      }
    }
  }

  // Regularize orphan DOFs cleanly with tiny stiffness 1e-6
  for (let n = 0; n < nNodes; n++) {
    if (!nodeActive[n]) {
      Kplate[n * 3 * bw] = 1e-6;
      Kplate[(n * 3 + 1) * bw] = 1e-6;
      Kplate[(n * 3 + 2) * bw] = 1e-6;
    }
  }

  // Precompute pile spring properties & exact ACM coupling vectors
  interface PreparedPile {
    spec: RaftPileSpec;
    active: boolean;
    kElastic: number;
    qAllow: number;
    qCapUlt: number;
    dofs: number[];
    N: Float64Array;
    vol_m3: number;
  }

  let pileOpeningConflicts = 0;
  let pileConcreteVol = 0;
  const preparedPiles: PreparedPile[] = (input.piles ?? []).map((p) => {
    const diaM = Math.max(0.15, p.diaMm / 1000);
    const lenM = Math.max(1.0, p.lengthM);
    const areaM2 = (Math.PI * diaM * diaM) / 4;
    const E_kPa = Math.max(10, p.E_GPa ?? 5 * Math.sqrt(fck)) * 1e6;
    const eff =
      p.efficiencyFactor !== undefined
        ? clamp(p.efficiencyFactor, 0.1, 1.5)
        : input.autoGroupEfficiency
        ? computePileSpacingEfficiency(p, input.piles)
        : 1.0;
    const kElastic = ((E_kPa * areaM2) / lenM) * eff;
    // IS 2911 Cl. 6.6: pile group efficiency reduces both axial capacity and stiffness consistently
    const qAllow = Math.max(1, p.qGeoAllowKN * eff);
    const qCapUlt = Math.max(qAllow, (p.qGeoUltKN ?? p.qGeoAllowKN * 2.5) * eff);
    const vol_m3 = areaM2 * lenM;
    pileConcreteVol += vol_m3;

    const ex = clamp(Math.floor((clamp(p.x_m, -L / 2, L / 2) + L / 2) / hx), 0, nx - 1);
    const ez = clamp(Math.floor((clamp(p.z_m, -B / 2, B / 2) + B / 2) / hz), 0, nz - 1);
    const inActive =
      p.x_m >= -L / 2 - 1e-4 &&
      p.x_m <= L / 2 + 1e-4 &&
      p.z_m >= -B / 2 - 1e-4 &&
      p.z_m <= B / 2 + 1e-4 &&
      elemActive[ez * nx + ex] === 1;

    if (!inActive) {
      pileOpeningConflicts++;
      return {
        spec: p,
        active: false,
        kElastic,
        qAllow,
        qCapUlt,
        dofs: [],
        N: new Float64Array(12),
        vol_m3,
      };
    }

    const xCenter = -L / 2 + (ex + 0.5) * hx;
    const zCenter = -B / 2 + (ez + 0.5) * hz;
    const xi = clamp((p.x_m - xCenter) / a, -1, 1);
    const eta = clamp((p.z_m - zCenter) / b, -1, 1);
    const { N } = evalAcmShapeAndFirstDeriv(xi, eta, a, b);
    const nodes = [
      ez * nXNodes + ex,
      ez * nXNodes + ex + 1,
      (ez + 1) * nXNodes + ex + 1,
      (ez + 1) * nXNodes + ex,
    ];
    const dofs: number[] = [];
    for (let i = 0; i < 4; i++) {
      dofs.push(nodes[i] * 3, nodes[i] * 3 + 1, nodes[i] * 3 + 2);
    }
    return { spec: p, active: true, kElastic, qAllow, qCapUlt, dofs, N, vol_m3 };
  });

  // Assemble load vector via exact ACM shape functions (tracks columns in cutouts)
  let colOpeningConflicts = 0;
  const assembleLoadVector = (isUls: boolean): { F: Float64Array; totalP: number } => {
    const F = new Float64Array(nDof);
    let totalP = 0;
    if (!isUls && includeSW) {
      const qSw = t_m * gammaConc;
      for (let n = 0; n < nNodes; n++) {
        if (!nodeActive[n]) continue;
        const fSw = tribArea[n] * qSw;
        F[n * 3] += fSw;
        totalP += fSw;
      }
    }

    for (const col of input.columns) {
      const xc = clamp(col.x_m, -L / 2, L / 2);
      const zc = clamp(col.z_m, -B / 2, B / 2);
      const exRaw = clamp(Math.floor((xc + L / 2) / hx), 0, nx - 1);
      const ezRaw = clamp(Math.floor((zc + B / 2) / hz), 0, nz - 1);
      let ex = exRaw;
      let ez = ezRaw;
      if (!elemActive[ezRaw * nx + exRaw]) {
        if (!isUls) colOpeningConflicts++;
        const fallback = findNearestActiveElement(xc, zc);
        ex = fallback.ex;
        ez = fallback.ez;
      }
      const xCenter = -L / 2 + (ex + 0.5) * hx;
      const zCenter = -B / 2 + (ez + 0.5) * hz;
      const xi = elemActive[ezRaw * nx + exRaw] ? clamp((xc - xCenter) / a, -1, 1) : 0;
      const eta = elemActive[ezRaw * nx + exRaw] ? clamp((zc - zCenter) / b, -1, 1) : 0;
      const { N, dNdx, dNdz } = evalAcmShapeAndFirstDeriv(xi, eta, a, b);

      const P = isUls ? (col.Pu_kN ?? ulsFactor * col.P_kN) : col.P_kN;
      const Mx = isUls ? (col.Mux_kNm ?? ulsFactor * (col.Mx_kNm ?? 0)) : (col.Mx_kNm ?? 0);
      const Mz = isUls ? (col.Muz_kNm ?? ulsFactor * (col.Mz_kNm ?? 0)) : (col.Mz_kNm ?? 0);
      totalP += P;

      const nodes = [
        ez * nXNodes + ex,
        ez * nXNodes + ex + 1,
        (ez + 1) * nXNodes + ex + 1,
        (ez + 1) * nXNodes + ex,
      ];
      for (let i = 0; i < 4; i++) {
        const gBase = nodes[i] * 3;
        for (let k = 0; k < 3; k++) {
          const lIdx = i * 3 + k;
          F[gBase + k] += P * N[lIdx] + Mx * dNdx[lIdx] + Mz * dNdz[lIdx];
        }
      }
    }
    return { F, totalP };
  };

  // Coupled nonlinear solver: tension cut-off Winkler soil + capped secant pile springs
  const runCoupledSolve = (
    F: Float64Array,
    initialSoilActive?: Uint8Array
  ): {
    U: Float64Array;
    soilActive: Uint8Array;
    pileForces: Float64Array;
    pileYielded: Uint8Array;
    iters: number;
    unstable: boolean;
  } => {
    const soilActive = initialSoilActive
      ? new Uint8Array(initialSoilActive)
      : new Uint8Array(nodeActive);
    const nPiles = preparedPiles.length;
    const pileKSec = new Float64Array(nPiles);
    const pileForces = new Float64Array(nPiles);
    const pileYielded = new Uint8Array(nPiles);
    for (let i = 0; i < nPiles; i++) {
      pileKSec[i] = preparedPiles[i].active ? preparedPiles[i].kElastic : 0;
    }

    let lastU = new Float64Array(nDof);
    let unstable = false;
    let iters = 0;

    for (let it = 1; it <= maxIter; it++) {
      iters = it;
      const K = new Float64Array(Kplate);

      // Soil Winkler springs
      let activeSoilCount = 0;
      for (let n = 0; n < nNodes; n++) {
        if (!nodeActive[n]) continue;
        if (soilActive[n]) {
          activeSoilCount++;
          K[n * 3 * bw] += ks * tribArea[n];
        } else {
          K[n * 3 * bw] += 1e-6 * ks * tribArea[n];
        }
      }

      // Coupled pile springs kSec * N * N^T
      let activePileCount = 0;
      for (let p = 0; p < nPiles; p++) {
        const pp = preparedPiles[p];
        const kSec = pileKSec[p];
        if (!pp.active || kSec <= 1e-9) continue;
        activePileCount++;
        const { dofs, N } = pp;
        for (let r = 0; r < 12; r++) {
          const gR = dofs[r];
          const kNr = kSec * N[r];
          for (let c = 0; c < 12; c++) {
            const gC = dofs[c];
            if (gR >= gC) {
              const diff = gR - gC;
              if (diff < bw) K[gR * bw + diff] += kNr * N[c];
            }
          }
        }
      }

      if (activeSoilCount + activePileCount < 3) {
        unstable = true;
        for (let n = 0; n < nNodes; n++) {
          if (nodeActive[n]) K[n * 3 * bw] += ks * tribArea[n];
        }
      }

      const sol = solveBandedCholesky(K, nDof, bw, F);
      if (!sol) {
        unstable = true;
        break;
      }
      lastU = sol;

      // Update soil tension cut-off state
      let soilChanged = 0;
      const nextSoil = new Uint8Array(nNodes);
      for (let n = 0; n < nNodes; n++) {
        if (!nodeActive[n]) continue;
        nextSoil[n] = lastU[n * 3] >= -1e-9 ? 1 : 0;
        if (nextSoil[n] !== soilActive[n]) soilChanged++;
      }

      // Update capped nonlinear pile secant stiffnesses
      let maxPileRelErr = 0;
      for (let p = 0; p < nPiles; p++) {
        const pp = preparedPiles[p];
        if (!pp.active) {
          pileForces[p] = 0;
          pileYielded[p] = 0;
          continue;
        }
        let wp = 0;
        for (let j = 0; j < 12; j++) wp += pp.N[j] * lastU[pp.dofs[j]];

        const oldForce = pileKSec[p] * Math.max(0, wp);
        const targetForce = wp > 0 ? Math.min(pp.kElastic * wp, pp.qCapUlt) : 0;
        const relErr = Math.abs(oldForce - targetForce) / Math.max(1.0, pp.qCapUlt);
        maxPileRelErr = Math.max(maxPileRelErr, relErr);

        const nextK = wp <= 1e-10 ? 0 : Math.min(pp.kElastic, pp.qCapUlt / wp);
        // Gentle damping only when toggling sharply from unloaded to yielded
        pileKSec[p] = it > 6 && pileKSec[p] > 0 && nextK > 0 ? 0.8 * nextK + 0.2 * pileKSec[p] : nextK;
        pileForces[p] = targetForce;
        pileYielded[p] = wp > 0 && pp.kElastic * wp >= pp.qCapUlt * (1 - 1e-3) ? 1 : 0;
      }

      for (let n = 0; n < nNodes; n++) soilActive[n] = nextSoil[n];
      if ((soilChanged === 0 && maxPileRelErr < 1e-4) || unstable) {
        break;
      }
    }

    // Recompute final exact pile forces from converged displacements
    for (let p = 0; p < nPiles; p++) {
      const pp = preparedPiles[p];
      if (!pp.active) {
        pileForces[p] = 0;
        pileYielded[p] = 0;
        continue;
      }
      let wp = 0;
      for (let j = 0; j < 12; j++) wp += pp.N[j] * lastU[pp.dofs[j]];
      pileForces[p] = wp > 0 ? Math.min(pp.kElastic * wp, pp.qCapUlt) : 0;
      pileYielded[p] = wp > 0 && pp.kElastic * wp >= pp.qCapUlt * (1 - 1e-3) ? 1 : 0;
    }

    return { U: lastU, soilActive, pileForces, pileYielded, iters, unstable };
  };

  // 1) SLS solve (or direct ULS solve when solveMode === 'ulsOnly' so equilibrium/stability reflect ULS loads accurately)
  const runMode = input.solveMode ?? 'both';
  const slsLoad = runMode === 'ulsOnly' ? assembleLoadVector(true) : assembleLoadVector(false);
  const slsSol = runCoupledSolve(slsLoad.F);

  const wGridMm: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const qGridKPa: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  let maxW = -Infinity;
  let minW = Infinity;
  let qMax_kPa = 0;
  let raftSoilLoadTotalKN = 0;
  let upliftNodeCount = 0;

  for (let iz = 0; iz < nZNodes; iz++) {
    for (let ix = 0; ix < nXNodes; ix++) {
      const n = iz * nXNodes + ix;
      if (!nodeActive[n]) continue;
      const w_m = slsSol.U[n * 3];
      const w_mm = w_m * 1000;
      wGridMm[iz][ix] = w_mm;
      maxW = Math.max(maxW, w_mm);
      minW = Math.min(minW, w_mm);
      if (w_m < -1e-9) {
        upliftNodeCount++;
        qGridKPa[iz][ix] = 0;
      } else {
        const q = Math.max(0, ks * w_m);
        qGridKPa[iz][ix] = q;
        qMax_kPa = Math.max(qMax_kPa, q);
        raftSoilLoadTotalKN += q * tribArea[n];
      }
    }
  }
  if (!Number.isFinite(maxW)) maxW = 0;
  if (!Number.isFinite(minW)) minW = 0;

  let pileLoadTotalKN = 0;
  const pileReactions: PileReactionResult[] = preparedPiles.map((pp, idx) => {
    const loadKN = slsSol.pileForces[idx];
    pileLoadTotalKN += loadKN;
    const capacityKN = Math.max(1e-6, pp.qAllow);
    return {
      id: pp.spec.id,
      x_m: pp.spec.x_m,
      z_m: pp.spec.z_m,
      loadKN,
      capacityKN,
      ratio: safeDiv(loadKN, capacityKN, 0),
      yielded: slsSol.pileYielded[idx] === 1,
    };
  });

  const totalLoadKN = slsLoad.totalP;
  const pileLoadSharePct =
    Math.abs(totalLoadKN) > 1e-6 ? clamp((pileLoadTotalKN / totalLoadKN) * 100, 0, 200) : 0;
  const raftLoadSharePct =
    Math.abs(totalLoadKN) > 1e-6 ? clamp((raftSoilLoadTotalKN / totalLoadKN) * 100, 0, 200) : 0;
  const equilibriumErrorPct =
    Math.abs(totalLoadKN) > 1e-6
      ? (Math.abs(pileLoadTotalKN + raftSoilLoadTotalKN - totalLoadKN) / Math.abs(totalLoadKN)) * 100
      : 0;
  const qAvg_kPa = safeDiv(raftSoilLoadTotalKN, activeArea_m2, 0);

  // 2) ULS solve (without self-weight for structural moments & punching shear)
  const ulsLoad = runMode === 'both' ? assembleLoadVector(true) : slsLoad;
  const ulsSol =
    runMode === 'ulsOnly'
      ? slsSol
      : runMode === 'slsOnly'
        ? slsSol
        : runCoupledSolve(ulsLoad.F, slsSol.soilActive);

  const qUlsGrid: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  for (let iz = 0; iz < nZNodes; iz++) {
    for (let ix = 0; ix < nXNodes; ix++) {
      const n = iz * nXNodes + ix;
      if (!nodeActive[n]) continue;
      const w_m = ulsSol.U[n * 3];
      qUlsGrid[iz][ix] = w_m > 0 ? ks * w_m : 0;
    }
  }

  // Recover nodal bending moments M = D * B * u_e averaged over active incident elements
  const mxSum = new Float64Array(nNodes);
  const mzSum = new Float64Array(nNodes);
  const mxySum = new Float64Array(nNodes);
  const nCnt = new Int32Array(nNodes);
  const Bmat = new Float64Array(36);
  const ue = new Float64Array(12);

  for (let ez = 0; ez < nz; ez++) {
    for (let ex = 0; ex < nx; ex++) {
      if (!elemActive[ez * nx + ex]) continue;
      const nodes = [
        ez * nXNodes + ex,
        ez * nXNodes + ex + 1,
        (ez + 1) * nXNodes + ex + 1,
        (ez + 1) * nXNodes + ex,
      ];
      for (let i = 0; i < 4; i++) {
        ue[i * 3] = ulsSol.U[nodes[i] * 3];
        ue[i * 3 + 1] = ulsSol.U[nodes[i] * 3 + 1];
        ue[i * 3 + 2] = ulsSol.U[nodes[i] * 3 + 2];
      }
      for (let i = 0; i < 4; i++) {
        evalAcmCurvatureB(ACM_CORNERS[i][0], ACM_CORNERS[i][1], a, b, Bmat);
        let kxx = 0;
        let kzz = 0;
        let kxz = 0;
        for (let c = 0; c < 12; c++) {
          kxx += Bmat[c] * ue[c];
          kzz += Bmat[12 + c] * ue[c];
          kxz += Bmat[24 + c] * ue[c];
        }
        const ni = nodes[i];
        mxSum[ni] += D0 * (kxx + nuC * kzz);
        mzSum[ni] += D0 * (nuC * kxx + kzz);
        mxySum[ni] += D0 * (1 - nuC) * 0.5 * kxz;
        nCnt[ni]++;
      }
    }
  }

  const mxGrid: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const mzGrid: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const mxyGrid: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const mxBot: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const mxTop: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const mzBot: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const mzTop: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));

  const dX_mm = Math.max(100, D_mm - cover_mm - 10);
  const dZ_mm = Math.max(100, D_mm - cover_mm - 26);
  const dAvg_mm = 0.5 * (dX_mm + dZ_mm);
  const minAstPm = getIS456MinSteelRatio(fy) * 1000 * D_mm;

  let peakMxBot = 0;
  let peakMxTop = 0;
  let peakMzBot = 0;
  let peakMzTop = 0;

  for (let iz = 0; iz < nZNodes; iz++) {
    for (let ix = 0; ix < nXNodes; ix++) {
      const n = iz * nXNodes + ix;
      if (!nodeActive[n] || nCnt[n] === 0) continue;
      const mx = mxSum[n] / nCnt[n];
      const mz = mzSum[n] / nCnt[n];
      const mxy = mxySum[n] / nCnt[n];
      mxGrid[iz][ix] = mx;
      mzGrid[iz][ix] = mz;
      mxyGrid[iz][ix] = mxy;

      const wa = computeWoodArmerPair(mx, mz, mxy);
      mxBot[iz][ix] = wa.mxBot;
      mxTop[iz][ix] = wa.mxTop;
      mzBot[iz][ix] = wa.mzBot;
      mzTop[iz][ix] = wa.mzTop;

      peakMxBot = Math.max(peakMxBot, wa.mxBot);
      peakMxTop = Math.max(peakMxTop, wa.mxTop);
      peakMzBot = Math.max(peakMzBot, wa.mzBot);
      peakMzTop = Math.max(peakMzTop, wa.mzTop);
    }
  }

  const suggestedBotX = selectBarSpacing(
    Math.max(minAstPm, solveIS456Flexure(peakMxBot, 1000, dX_mm, fck, fy).AstReq_mm2),
    dX_mm,
    16
  );
  const suggestedTopX = selectBarSpacing(
    Math.max(minAstPm, solveIS456Flexure(peakMxTop, 1000, dX_mm, fck, fy).AstReq_mm2),
    dX_mm,
    16
  );
  const suggestedBotZ = selectBarSpacing(
    Math.max(minAstPm, solveIS456Flexure(peakMzBot, 1000, dZ_mm, fck, fy).AstReq_mm2),
    dZ_mm,
    16
  );
  const suggestedTopZ = selectBarSpacing(
    Math.max(minAstPm, solveIS456Flexure(peakMzTop, 1000, dZ_mm, fck, fy).AstReq_mm2),
    dZ_mm,
    16
  );

  // Design strips through clustered column lines & mid-bays
  const clusterLines = (coords: number[], tol = 0.6): number[] => {
    const sorted = [...coords].sort((p, q) => p - q);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) > tol) out.push(v);
      else out[out.length - 1] = 0.5 * (out[out.length - 1] + v);
    }
    return out;
  };
  const colZLines = clusterLines(input.columns.map((c) => c.z_m));
  const colXLines = clusterLines(input.columns.map((c) => c.x_m));
  const designStrips: RaftDesignStrip[] = [];

  const addStrip = (dir: 'X' | 'Z', kind: 'Column' | 'MidBay', coord: number, idx: number) => {
    const halfW = kind === 'Column' ? Math.max(0.75, Math.min(1.5, (dir === 'X' ? B : L) / 6)) : 0.75;
    let peakBot = 0;
    let peakTop = 0;
    if (dir === 'X') {
      for (let ix = 0; ix < nXNodes; ix++) {
        let sumB = 0;
        let sumT = 0;
        let cnt = 0;
        for (let iz = 0; iz < nZNodes; iz++) {
          if (!nodeActive[iz * nXNodes + ix]) continue;
          if (Math.abs(nodesZ[iz] - coord) <= halfW + hz * 0.5) {
            sumB += mxBot[iz][ix];
            sumT += mxTop[iz][ix];
            cnt++;
          }
        }
        if (cnt > 0) {
          peakBot = Math.max(peakBot, sumB / cnt);
          peakTop = Math.max(peakTop, sumT / cnt);
        }
      }
      const astB = Math.max(minAstPm, solveIS456Flexure(peakBot, 1000, dX_mm, fck, fy).AstReq_mm2);
      const astT = Math.max(minAstPm, solveIS456Flexure(peakTop, 1000, dX_mm, fck, fy).AstReq_mm2);
      designStrips.push({
        id: `X-${kind === 'Column' ? 'CS' : 'MB'}${idx + 1}`,
        direction: 'X',
        kind,
        coord_m: coord,
        width_m: 2 * halfW,
        mBotPeak_kNmpm: peakBot,
        mTopPeak_kNmpm: peakTop,
        astBotReq_mm2pm: astB,
        astTopReq_mm2pm: astT,
        barsBot: selectBarSpacing(astB, dX_mm, 16),
        barsTop: selectBarSpacing(astT, dX_mm, 16),
      });
    } else {
      for (let iz = 0; iz < nZNodes; iz++) {
        let sumB = 0;
        let sumT = 0;
        let cnt = 0;
        for (let ix = 0; ix < nXNodes; ix++) {
          if (!nodeActive[iz * nXNodes + ix]) continue;
          if (Math.abs(nodesX[ix] - coord) <= halfW + hx * 0.5) {
            sumB += mzBot[iz][ix];
            sumT += mzTop[iz][ix];
            cnt++;
          }
        }
        if (cnt > 0) {
          peakBot = Math.max(peakBot, sumB / cnt);
          peakTop = Math.max(peakTop, sumT / cnt);
        }
      }
      const astB = Math.max(minAstPm, solveIS456Flexure(peakBot, 1000, dZ_mm, fck, fy).AstReq_mm2);
      const astT = Math.max(minAstPm, solveIS456Flexure(peakTop, 1000, dZ_mm, fck, fy).AstReq_mm2);
      designStrips.push({
        id: `Z-${kind === 'Column' ? 'CS' : 'MB'}${idx + 1}`,
        direction: 'Z',
        kind,
        coord_m: coord,
        width_m: 2 * halfW,
        mBotPeak_kNmpm: peakBot,
        mTopPeak_kNmpm: peakTop,
        astBotReq_mm2pm: astB,
        astTopReq_mm2pm: astT,
        barsBot: selectBarSpacing(astB, dZ_mm, 16),
        barsTop: selectBarSpacing(astT, dZ_mm, 16),
      });
    }
  };
  colZLines.forEach((z, i) => addStrip('X', 'Column', z, i));
  for (let i = 0; i < colZLines.length - 1; i++) {
    if (colZLines[i + 1] - colZLines[i] > 1.5) addStrip('X', 'MidBay', 0.5 * (colZLines[i] + colZLines[i + 1]), i);
  }
  colXLines.forEach((x, i) => addStrip('Z', 'Column', x, i));
  for (let i = 0; i < colXLines.length - 1; i++) {
    if (colXLines[i + 1] - colXLines[i] > 1.5) addStrip('Z', 'MidBay', 0.5 * (colXLines[i] + colXLines[i + 1]), i);
  }

  // Per-column two-way punching shear (includes soil + any piles inside d/2 perimeter)
  const punchingChecks: PunchingShearResult[] = input.columns.map((col) =>
    checkPunchingShearIS456({
      columnId: col.id,
      colX_m: col.x_m,
      colZ_m: col.z_m,
      colB_mm: col.colB_mm,
      colH_mm: col.colH_mm,
      slabL_m: L,
      slabB_m: B,
      dAvg_mm,
      fck_MPa: fck,
      Pu_kN: col.Pu_kN ?? ulsFactor * col.P_kN,
      Mux_kNm: col.Mux_kNm ?? ulsFactor * (col.Mx_kNm ?? 0),
      Muz_kNm: col.Muz_kNm ?? ulsFactor * (col.Mz_kNm ?? 0),
      soilIntegralInside: (x1, x2, z1, z2, rx, rz) => {
        const res = integrateMaskedPressureGrid(nodesX, nodesZ, qUlsGrid, elemActive, x1, x2, z1, z2, rx, rz);
        // Add upward ULS reactions of piles strictly inside the critical punching zone
        for (let p = 0; p < preparedPiles.length; p++) {
          const pp = preparedPiles[p];
          if (!pp.active) continue;
          if (pp.spec.x_m >= x1 && pp.spec.x_m <= x2 && pp.spec.z_m >= z1 && pp.spec.z_m <= z2) {
            const rp = ulsSol.pileForces[p];
            res.force_kN += rp;
            res.momentX_kNm += rp * (pp.spec.x_m - rx);
            res.momentZ_kNm += rp * (pp.spec.z_m - rz);
          }
        }
        return res;
      },
    })
  );

  // IS 2950 rigidity factor & settlement
  const EsSoil = Math.max(500, input.soil.Es_kPa ?? (input.soil.phiDeg >= 20 ? 25000 : 10000));
  const shortB = Math.min(L, B);
  const kr_IS2950 = (Ec_kPa * Math.pow(t_m, 3)) / (12 * EsSoil * Math.pow(shortB, 3));
  const characteristicLength_m = Math.pow(D0 / ks, 0.25);
  const classification: 'Rigid' | 'Semi-Rigid' | 'Flexible' =
    kr_IS2950 >= 0.5 ? 'Rigid' : kr_IS2950 >= 0.1 ? 'Semi-Rigid' : 'Flexible';

  let maxColSpacing = shortB;
  if (colXLines.length > 1 || colZLines.length > 1) {
    maxColSpacing = 0;
    for (let i = 0; i < colXLines.length - 1; i++) maxColSpacing = Math.max(maxColSpacing, colXLines[i + 1] - colXLines[i]);
    for (let i = 0; i < colZLines.length - 1; i++) maxColSpacing = Math.max(maxColSpacing, colZLines[i + 1] - colZLines[i]);
  }

  const settlement = computeIS8009Settlement({
    qNet_kPa: Math.max(0, qAvg_kPa - bearingCapacity.overburdenQ_kPa),
    B_m: shortB,
    L_m: Math.max(L, B),
    Df_m,
    soilType: input.soil.soilType ?? (input.soil.phiDeg >= 20 ? 'Sand' : 'Clay'),
    foundationType: 'Raft',
    Es_kPa: input.soil.Es_kPa,
    nu: input.soil.nu,
    isRigid: classification === 'Rigid',
    clayLayers: input.clayLayers,
    spanBetweenCols_m: maxColSpacing,
    gamma_kNm3: input.soil.gamma_kNm3,
    gammaSat_kNm3: input.soil.gammaSat_kNm3,
    gwtDepth_m: input.soil.gwtDepth_m,
  });

  // Quantities & IS 2502 BBS rows (scaled by active area ratio)
  // Reconcile rebarWeightKg 1:1 with exact Σ(bbsRow.weightKg) from bar layout × cut length × unit weight
  const areaRatio = activeArea_m2 / (L * B);
  const concreteVol = activeArea_m2 * t_m;

  const bbsRows: BbsRow[] = [];
  const raftBarCutMm = (spanM: number, diaMm: number) =>
    Math.max(200, spanM * 1000 - 2 * cover_mm + 2 * Math.max(150, D_mm - 2 * cover_mm - 2 * diaMm));
  const cntXBot = Math.max(2, Math.round((B * 1000 / suggestedBotX.spacingMm + 1) * areaRatio));
  const cntXTop = Math.max(2, Math.round((B * 1000 / suggestedTopX.spacingMm + 1) * areaRatio));
  const cntZBot = Math.max(2, Math.round((L * 1000 / suggestedBotZ.spacingMm + 1) * areaRatio));
  const cntZTop = Math.max(2, Math.round((L * 1000 / suggestedTopZ.spacingMm + 1) * areaRatio));

  bbsRows.push(makeBbsRow('R-XB', 'Raft Bottom Mesh (X-dir)', suggestedBotX.diaMm, 'U-Bar', cntXBot, raftBarCutMm(L, suggestedBotX.diaMm), suggestedBotX.spacingMm));
  bbsRows.push(makeBbsRow('R-XT', 'Raft Top Mesh (X-dir)', suggestedTopX.diaMm, 'U-Bar', cntXTop, raftBarCutMm(L, suggestedTopX.diaMm), suggestedTopX.spacingMm));
  bbsRows.push(makeBbsRow('R-ZB', 'Raft Bottom Mesh (Z-dir)', suggestedBotZ.diaMm, 'U-Bar', cntZBot, raftBarCutMm(B, suggestedBotZ.diaMm), suggestedBotZ.spacingMm));
  bbsRows.push(makeBbsRow('R-ZT', 'Raft Top Mesh (Z-dir)', suggestedTopZ.diaMm, 'U-Bar', cntZTop, raftBarCutMm(B, suggestedTopZ.diaMm), suggestedTopZ.spacingMm));

  const rebarWeightRaftKg = bbsRows.reduce((s, r) => s + r.weightKg, 0);

  let pileRebarKg = 0;
  if (preparedPiles.length > 0) {
    // Nominal minimum 0.4% longitudinal steel per IS 2911 Pt 1 Cl. 6.11.2 + helical links
    const avgDia = preparedPiles.reduce((s, p) => s + p.spec.diaMm, 0) / preparedPiles.length;
    const avgLenM = preparedPiles.reduce((s, p) => s + p.spec.lengthM, 0) / preparedPiles.length;
    const mainDia = avgDia >= 600 ? 16 : 12;
    const reqLongArea = 0.004 * barArea_mm2(avgDia);
    const barsPerPile = Math.max(6, Math.ceil(reqLongArea / barArea_mm2(mainDia)));
    const longCutMm = (avgLenM + 0.75) * 1000;
    const longRow = makeBbsRow('P-L', 'Pile Main Longitudinal Bars (0.4% min)', mainDia, 'Straight', preparedPiles.length * barsPerPile, longCutMm);
    const linkDia = 8;
    const linkSp = 150;
    const linksPerPile = Math.max(6, Math.ceil((avgLenM * 1000) / linkSp));
    const linkCutMm = Math.PI * Math.max(100, avgDia - 150) + 160;
    const linkRow = makeBbsRow('P-S', 'Pile Lateral Spirals / Links', linkDia, 'Stirrup', preparedPiles.length * linksPerPile, linkCutMm, linkSp);
    bbsRows.push(longRow, linkRow);
    pileRebarKg = longRow.weightKg + linkRow.weightKg;
  }
  const rebarWeightKg = rebarWeightRaftKg + pileRebarKg;

  // Code checks
  const maxPunch = punchingChecks.reduce<PunchingShearResult | null>(
    (best, p) => (!best || p.ratio > best.ratio ? p : best),
    null
  );
  const maxPile = pileReactions.reduce<PileReactionResult | null>(
    (best, p) => (!best || p.ratio > best.ratio ? p : best),
    null
  );
  const peakDesignM = Math.max(peakMxBot, peakMxTop, peakMzBot, peakMzTop);
  const muLimAvg = solveIS456Flexure(0, 1000, dAvg_mm, fck, fy).MuLim_kNm;
  const grossSbcAllow = bearingCapacity.qAllowableUsed + bearingCapacity.overburdenQ_kPa;

  const checks: FoundationCheckItem[] = [
    makeCheck(
      'pr-sbc',
      'Geotechnical',
      'Peak raft soil contact pressure (gross)',
      'IS 6403:1981 & IS 2950 (Pt 1)',
      qMax_kPa,
      grossSbcAllow,
      'kPa'
    ),
    makeCheck(
      'pr-settlement-fem',
      'Geotechnical',
      'Peak FEM settlement vs IS 1904 limit',
      'IS 1904:1986 Table 1',
      Math.max(0, maxW),
      settlement.permissible_mm,
      'mm'
    ),
    makeCheck(
      'pr-uplift',
      'Stability',
      'Zero-tension soil contact area fraction',
      'IS 1904:1986',
      0.5,
      1 - upliftNodeCount / Math.max(1, activeNodeCount),
      'ratio'
    ),
    makeCheck(
      'pr-eq',
      'Serviceability',
      'Vertical equilibrium residual (pile + soil)',
      'Coupled FEM Verification',
      equilibriumErrorPct,
      1.0,
      '%'
    ),
    makeCheck(
      'pr-flex',
      'Flexure',
      'Peak Wood-Armer moment vs Mu,lim',
      'IS 456:2000 Cl. 38.1',
      peakDesignM,
      muLimAvg,
      'kNm/m'
    ),
  ];

  if (maxPile) {
    checks.push(
      makeCheck(
        'pr-pile-cap',
        'Geotechnical',
        `Critical pile SLS load (${maxPile.id}${maxPile.yielded ? ', yielded' : ''})`,
        'IS 2911 (Pt 1):2010',
        maxPile.loadKN,
        maxPile.capacityKN,
        'kN'
      )
    );
  }
  if (maxPunch) {
    checks.push(
      makeCheck(
        'pr-punch-max',
        'Shear',
        `Critical punching shear (${maxPunch.columnId}, ${maxPunch.condition})`,
        'IS 456:2000 Cl. 31.6',
        maxPunch.tauV_MPa,
        maxPunch.limit_MPa,
        'MPa'
      )
    );
  }
  if (pileOpeningConflicts > 0) {
    checks.push(
      makeWarnCheck(
        'pr-pile-cutout',
        'Detailing',
        'Piles located inside opening/outside mat',
        'Geometry Check',
        pileOpeningConflicts,
        0,
        'count',
        'Excluded from active stiffness matrix'
      )
    );
  }
  if (colOpeningConflicts > 0) {
    checks.push(
      makeWarnCheck(
        'pr-col-cutout',
        'Detailing',
        'Columns located inside opening',
        'Geometry Check',
        colOpeningConflicts,
        0,
        'count',
        'Load shifted to nearest active element'
      )
    );
  }

  return {
    nodesX,
    nodesZ,
    activeMask,
    wGridMm,
    qGridKPa,
    mxGrid,
    mzGrid,
    mxyGrid,
    woodArmerGrids: { mxBot, mxTop, mzBot, mzTop },
    totalLoadKN,
    pileLoadTotalKN,
    raftSoilLoadTotalKN,
    pileLoadSharePct,
    raftLoadSharePct,
    upliftNodeCount,
    equilibriumErrorPct,
    pileReactions,
    punchingChecks,
    peakWoodArmer: {
      peakMxBot_kNmpm: peakMxBot,
      peakMxTop_kNmpm: peakMxTop,
      peakMzBot_kNmpm: peakMzBot,
      peakMzTop_kNmpm: peakMzTop,
      suggestedBotX,
      suggestedTopX,
      suggestedBotZ,
      suggestedTopZ,
    },
    designStrips,
    checks,
    overallStatus: checks.every((c) => c.status !== 'FAIL') && !slsSol.unstable && !ulsSol.unstable ? 'PASS' : 'FAIL',
    concreteVol,
    pileConcreteVol,
    rebarWeightKg,
    bbsRows,
    bearingCapacity,
    settlement,
    rigidity: {
      kr_IS2950,
      characteristicLength_m,
      classification,
    },
    summary: {
      ksUsed_kNm3: ks,
      maxSettlement_mm: maxW,
      minSettlement_mm: minW,
      differentialSettlement_mm: maxW - minW,
      qMax_kPa,
      qAvg_kPa,
      activeNodeCount,
      totalNodeCount: nNodes,
      slsIterations: slsSol.iters,
      ulsIterations: ulsSol.iters,
      overturningUnstable: slsSol.unstable || ulsSol.unstable,
    },
  };
}

export interface PiledRaftOptimizationResult {
  input: PiledRaftInput;
  result: PiledRaftResult;
  changed: boolean;
  notes: string[];
}

/**
 * Estimates a conservative allowable single-pile load (kN) from IS 2911 static soil parameters
 * when no baseline pile exists or when scaling pile diameter/length from a user-supplied pile.
 */
function estimateScaledPileCapacityKN(
  diaMm: number,
  lengthM: number,
  soil: SoilProfileParams,
  baseline?: { diaMm: number; lengthM: number; qGeoAllowKN: number }
): number {
  const D = Math.max(0.2, diaMm / 1000);
  const L = Math.max(2.0, lengthM);
  if (baseline && baseline.qGeoAllowKN > 0 && baseline.diaMm > 0 && baseline.lengthM > 0) {
    const d0 = baseline.diaMm / 1000;
    const l0 = baseline.lengthM;
    const shaftShare = soil.phiDeg < 15 ? 0.72 : 0.55;
    const baseShare = 1 - shaftShare;
    const shaftRatio = (D * L) / (d0 * l0);
    const baseRatio = (D * D) / (d0 * d0);
    // Account modestly for higher effective overburden with depth
    const depthGain = Math.min(1.8, Math.pow(L / l0, 0.35));
    const scale = shaftShare * shaftRatio * depthGain + baseShare * baseRatio * (soil.phiDeg >= 15 ? depthGain : 1.0);
    return Math.round(baseline.qGeoAllowKN * clamp(scale, 0.25, 8.0));
  }
  const Ab = (Math.PI * D * D) / 4;
  const As = Math.PI * D * L;
  const gammaEff = Math.max(6, soil.gamma_kNm3 - (soil.gwtDepth_m < L * 0.5 ? 9.81 : 0));
  const sigmaV = Math.min(20 * D * gammaEff, gammaEff * L);
  let qUltKN = 0;
  if (soil.phiDeg < 15) {
    const cu = Math.max(15, soil.c_kPa);
    const alpha = clamp(1.0 - 0.005 * (cu - 25), 0.35, 0.85);
    qUltKN = 9 * cu * Ab + alpha * cu * As;
  } else {
    const phiRad = (clamp(soil.phiDeg, 15, 42) * Math.PI) / 180;
    const nq = Math.exp(Math.PI * Math.tan(phiRad)) * Math.pow(Math.tan(Math.PI / 4 + phiRad / 2), 2);
    const qBase = Math.min(11000, sigmaV * nq);
    const kLat = 1.0;
    const delta = 0.75 * phiRad;
    const qSkin = Math.min(120, kLat * (sigmaV * 0.5) * Math.tan(delta));
    qUltKN = qBase * Ab + qSkin * As + Math.max(0, soil.c_kPa) * 0.5 * As;
  }
  return Math.max(50, Math.round(qUltKN / 2.5));
}

function buildUniformRaftPiles(
  L_m: number,
  B_m: number,
  nxP: number,
  nzP: number,
  diaMm: number,
  lengthM: number,
  qGeoAllowKN: number,
  openings?: RaftOpening[],
  lShapeCutout?: LShapeCutout
): RaftPileSpec[] {
  const edge = Math.max(0.6, (diaMm / 1000) * 1.25);
  const spanX = Math.max(0.4, L_m - 2 * edge);
  const spanZ = Math.max(0.4, B_m - 2 * edge);
  const piles: RaftPileSpec[] = [];
  let idx = 1;
  for (let iz = 0; iz < nzP; iz++) {
    const z_m = nzP === 1 ? 0 : -spanZ / 2 + (iz * spanZ) / (nzP - 1);
    for (let ix = 0; ix < nxP; ix++) {
      const x_m = nxP === 1 ? 0 : -spanX / 2 + (ix * spanX) / (nxP - 1);
      if (isElementInsideCutout(x_m, z_m, L_m, B_m, openings, lShapeCutout)) continue;
      piles.push({
        id: `P${idx++}`,
        x_m: Number(x_m.toFixed(3)),
        z_m: Number(z_m.toFixed(3)),
        diaMm,
        lengthM,
        qGeoAllowKN,
      });
    }
  }
  return piles;
}

/**
 * Optimizes a Coupled Piled-Raft foundation (IS 2950 Part 1:1981 + IS 2911:2010 + IS 456:2000)
 * starting from the user's current raft & pile layout:
 *  Phase A: Keeps user's piles & plan; thickens raft D_mm for punching/flexure/rigidity.
 *  Phase B: Keeps user's pile XY positions; increases pile length/diameter (scaled from user's qGeoAllowKN).
 *  Phase C: Expands pile grid density (respecting min spacing >= 2.5d and cutouts).
 *  Phase D: Expands raft plan (L, B) and/or escalates concrete grade fck_MPa (up to M60).
 * Always re-solves the winning design on the user's original FEM mesh resolution.
 */
export function optimizePiledRaftIS2950(input: PiledRaftInput): PiledRaftOptimizationResult {
  const initial = solvePiledRaftWinklerFEM(input);
  if (initial.overallStatus === 'PASS') {
    return {
      input,
      result: initial,
      changed: false,
      notes: ['Current piled-raft already satisfies all IS 2950 / IS 2911 / IS 456 checks.'],
    };
  }

  const baseL = Math.max(1.0, input.L_m);
  const baseB = Math.max(1.0, input.B_m);
  const baseD = Math.max(300, Math.round(input.D_mm / 50) * 50);
  const baseFck = Math.max(20, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const cover = Math.max(50, input.cover_mm ?? 50);
  const fullNx = Math.round(clamp(input.nx ?? 16, 8, 24));
  const fullNz = Math.round(clamp(input.nz ?? 16, 8, 24));
  const searchNx = Math.min(fullNx, 10);
  const searchNz = Math.min(fullNz, 10);

  const baselinePile = input.piles.length > 0
    ? {
        diaMm: Math.round(input.piles.reduce((s, p) => s + p.diaMm, 0) / input.piles.length),
        lengthM: Number((input.piles.reduce((s, p) => s + p.lengthM, 0) / input.piles.length).toFixed(1)),
        qGeoAllowKN: Math.round(input.piles.reduce((s, p) => s + p.qGeoAllowKN, 0) / input.piles.length),
      }
    : undefined;

  const baseDia = baselinePile?.diaMm ?? 500;
  const baseLen = baselinePile?.lengthM ?? 12;
  const diaTiers = Array.from(
    new Set([baseDia, 500, 600, 750, 900, 1000, 1200].filter((d) => d >= baseDia))
  ).sort((a, b) => a - b);
  const lenTiers = Array.from(
    new Set([baseLen, baseLen + 4, baseLen + 8, baseLen + 12, Math.min(36, baseLen + 18)].map((l) => Math.min(36, Math.round(l))))
  ).sort((a, b) => a - b);
  const fckTiers = Array.from(
    new Set([baseFck, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))
  ).sort((a, b) => a - b);
  const depthTiers: number[] = [];
  for (let d = baseD; d <= 2200; d += d < 1200 ? 150 : 250) depthTiers.push(d);
  if (depthTiers[depthTiers.length - 1] < 2200) depthTiers.push(2200);

  let bestInput: PiledRaftInput = input;
  let bestRatio = Math.max(
    ...initial.checks.map((c) => c.ratio),
    initial.summary.overturningUnstable ? 99 : 0
  );

  const tryCandidate = (
    cand: PiledRaftInput
  ): { hit: PiledRaftOptimizationResult | null; fastRes: PiledRaftResult } => {
    const fastRes = solvePiledRaftWinklerFEM({ ...cand, nx: searchNx, nz: searchNz });
    const maxR = Math.max(
      ...fastRes.checks.map((c) => c.ratio),
      fastRes.summary.overturningUnstable ? 99 : 0
    );
    if (maxR < bestRatio) {
      bestRatio = maxR;
      bestInput = { ...cand, nx: fullNx, nz: fullNz };
    }
    if (fastRes.overallStatus === 'PASS') {
      const fullCand: PiledRaftInput = { ...cand, nx: fullNx, nz: fullNz };
      const fullRes = solvePiledRaftWinklerFEM(fullCand);
      if (fullRes.overallStatus === 'PASS') {
        const notes: string[] = [];
        if (fullCand.D_mm !== input.D_mm) notes.push(`Raft thickness: ${input.D_mm} → ${fullCand.D_mm} mm`);
        if (Math.abs(fullCand.L_m - baseL) > 1e-3 || Math.abs(fullCand.B_m - baseB) > 1e-3) {
          notes.push(`Plan: ${baseL.toFixed(1)}×${baseB.toFixed(1)}m → ${fullCand.L_m.toFixed(1)}×${fullCand.B_m.toFixed(1)}m`);
        }
        if ((fullCand.fck_MPa ?? baseFck) !== baseFck) {
          notes.push(`Concrete grade: M${baseFck} → M${fullCand.fck_MPa}`);
        }
        if (fullCand.piles.length !== input.piles.length) {
          notes.push(`Pile count: ${input.piles.length} → ${fullCand.piles.length}`);
        }
        if (fullCand.piles.length > 0) {
          const dEnd = fullCand.piles[0].diaMm;
          const lEnd = fullCand.piles[0].lengthM;
          if (dEnd !== baseDia || lEnd !== baseLen) {
            notes.push(`Pile size: Ø${baseDia}×${baseLen}m → Ø${dEnd}×${lEnd}m`);
          }
        }
        notes.push('All IS 2950 / IS 2911 / IS 456 piled-raft checks PASS on full FEM mesh.');
        return { hit: { input: fullCand, result: fullRes, changed: true, notes }, fastRes };
      }
      // Borderline coarse pass -> step depth slightly on full mesh
      for (let bump = 150; bump <= 450; bump += 150) {
        const bumpedD = Math.min(2600, fullCand.D_mm + bump);
        const bumpedCand: PiledRaftInput = {
          ...fullCand,
          D_mm: bumpedD,
          Df_m: input.Df_m !== undefined ? Math.max(input.Df_m, bumpedD / 1000) : undefined,
        };
        const bumpedRes = solvePiledRaftWinklerFEM(bumpedCand);
        if (bumpedRes.overallStatus === 'PASS') {
          return {
            hit: {
              input: bumpedCand,
              result: bumpedRes,
              changed: true,
              notes: [
                `Raft thickness bumped to ${bumpedD} mm to confirm PASS on full ${fullNx}×${fullNz} mesh.`,
                `Piles: ${bumpedCand.piles.length} × Ø${bumpedCand.piles[0]?.diaMm ?? baseDia}mm × ${bumpedCand.piles[0]?.lengthM ?? baseLen}m.`,
              ],
            },
            fastRes,
          };
        }
      }
    }
    return { hit: null, fastRes };
  };

  // Phase A: Keep user's exact pile layout & plan; step D_mm
  if (input.piles.length > 0) {
    for (const D_mm of depthTiers) {
      const { hit } = tryCandidate({
        ...input,
        D_mm,
        Df_m: input.Df_m !== undefined ? Math.max(input.Df_m, D_mm / 1000) : undefined,
        fck_MPa: baseFck,
        fy_MPa: fy,
        cover_mm: cover,
      });
      if (hit) return hit;
    }

    // Phase B: Keep user's exact pile XY positions; upgrade pile dia & length (scaled capacity)
    for (const diaMm of diaTiers) {
      for (const lengthM of lenTiers) {
        if (diaMm === baseDia && lengthM === baseLen) continue;
        const scaledPiles: RaftPileSpec[] = input.piles.map((p) => ({
          ...p,
          diaMm,
          lengthM,
          qGeoAllowKN: estimateScaledPileCapacityKN(diaMm, lengthM, input.soil, {
            diaMm: p.diaMm,
            lengthM: p.lengthM,
            qGeoAllowKN: p.qGeoAllowKN,
          }),
        }));
        for (const D_mm of depthTiers) {
          const { hit } = tryCandidate({
            ...input,
            D_mm,
            Df_m: input.Df_m !== undefined ? Math.max(input.Df_m, D_mm / 1000) : undefined,
            piles: scaledPiles,
            fck_MPa: baseFck,
            fy_MPa: fy,
            cover_mm: cover,
          });
          if (hit) return hit;
          if (D_mm >= baseD + 300 && bestRatio > 1.25) break;
        }
      }
    }
  }

  // Phase C: Increase uniform pile grid density (skipping cutouts & obeying >= 2.5d spacing)
  const gridOptions: Array<[number, number]> = [
    [2, 2],
    [3, 3],
    [4, 4],
    [5, 5],
    [6, 6],
  ];
  for (const fck of fckTiers) {
    for (const dPlan of fck === baseFck ? [0, 2.0] : [0, 2.0, 4.0]) {
      const L = Number((baseL + dPlan).toFixed(2));
      const B = Number((baseB + dPlan).toFixed(2));
      for (const [nxP, nzP] of gridOptions) {
        for (const diaMm of diaTiers) {
          const edge = Math.max(0.6, (diaMm / 1000) * 1.25);
          const minPitchX = nxP > 1 ? (L - 2 * edge) / (nxP - 1) : 99;
          const minPitchZ = nzP > 1 ? (B - 2 * edge) / (nzP - 1) : 99;
          if (Math.min(minPitchX, minPitchZ) < 2.5 * (diaMm / 1000)) continue;
          if (nxP * nzP < input.piles.length && fck === baseFck && dPlan === 0) continue;

          for (const lengthM of lenTiers) {
            const qAllow = estimateScaledPileCapacityKN(diaMm, lengthM, input.soil, baselinePile);
            const gridPiles = buildUniformRaftPiles(
              L,
              B,
              nxP,
              nzP,
              diaMm,
              lengthM,
              qAllow,
              input.openings,
              input.lShapeCutout
            );
            if (gridPiles.length === 0) continue;
            // Probe initial/moderate depth first, then deepen only if punching/flexure needs it
            for (const D_mm of depthTiers) {
              const { hit, fastRes } = tryCandidate({
                ...input,
                L_m: L,
                B_m: B,
                D_mm,
                Df_m: input.Df_m !== undefined ? Math.max(input.Df_m, D_mm / 1000) : undefined,
                piles: gridPiles,
                fck_MPa: fck,
                fy_MPa: fy,
                cover_mm: cover,
                autoGroupEfficiency: input.autoGroupEfficiency ?? true,
              });
              if (hit) return hit;
              // Skip deeper D sweep when pile count/length itself fails capacity heavily
              const pileOrGeoFail = fastRes.checks.some(
                (c) => (c.id === 'pr-pile-cap' || c.id === 'pr-settlement-fem' || c.id === 'pr-sbc') && c.status === 'FAIL'
              );
              if (pileOrGeoFail && D_mm >= baseD + 150) break;
            }
          }
        }
      }
    }
  }

  const finalFallback = solvePiledRaftWinklerFEM({ ...bestInput, nx: fullNx, nz: fullNz });
  const failing = finalFallback.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    input: bestInput,
    result: finalFallback,
    changed:
      bestInput.D_mm !== input.D_mm ||
      bestInput.L_m !== input.L_m ||
      bestInput.B_m !== input.B_m ||
      bestInput.piles.length !== input.piles.length ||
      (bestInput.fck_MPa ?? baseFck) !== baseFck,
    notes: [
      `Could not achieve full PASS within 6×6 piles, Ø1200mm×36m, +4m plan, D≤2200mm, M60.`,
      `Remaining failing checks: ${failing.join('; ') || 'see check table'}.`,
      `Remediation: socket piles into deeper rock strata (update qGeoAllowKN from borehole IS 2911 log), expand raft plan, or increase fck_MPa.`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 2. MULTI-COMBINATION RAFT ENVELOPE SOLVER — IS 456 TABLE 18 + IS 2950
// ---------------------------------------------------------------------------

export interface RaftLoadCombo {
  id: string;
  name: string;
  isSLS: boolean;
  isLateral: boolean;
  columns: RaftColumnLoad[];
}

export interface RaftEnvelopeInput {
  L_m: number;
  B_m: number;
  D_mm: number;
  Df_m?: number;
  soil: SoilProfileParams;
  ks_kNm3?: number;
  piles?: RaftPileSpec[];
  openings?: RaftOpening[];
  lShapeCutout?: LShapeCutout;
  combos: RaftLoadCombo[];
  nx?: number;
  nz?: number;
  fck_MPa?: number;
  fy_MPa?: number;
  cover_mm?: number;
  gammaConc_kNm3?: number;
  includeSelfWeight?: boolean;
  maxIterations?: number;
  clayLayers?: ConsolidationLayer[];
  exposureCondition?: ExposureCondition;
  autoGroupEfficiency?: boolean;
}

export interface RaftEnvelopeComboSummary {
  id: string;
  name: string;
  isSLS: boolean;
  isLateral: boolean;
  qMax_kPa: number;
  sbcAllow_kPa: number;
  wMax_mm: number;
  diffSettlement_mm: number;
  peakMxBot_kNmpm: number;
  peakMxTop_kNmpm: number;
  peakMzBot_kNmpm: number;
  peakMzTop_kNmpm: number;
  maxPunchRatio: number;
  maxPileRatio: number;
  upliftNodeCount: number;
  equilibriumErrorPct: number;
  overallStatus: 'PASS' | 'FAIL';
}

export interface RaftEnvelopeResult {
  nodesX: number[];
  nodesZ: number[];
  activeMask: boolean[][];
  qMaxEnvelope_kPa: number;
  qMaxGridEnvelope: number[][];
  wMaxEnvelope_mm: number;
  wMinEnvelope_mm: number;
  diffSettlementMax_mm: number;
  wGridEnvelopeMm: number[][];
  mxBotEnvelope: number[][];
  mxTopEnvelope: number[][];
  mzBotEnvelope: number[][];
  mzTopEnvelope: number[][];
  peakMxBot_kNmpm: number;
  peakMxTop_kNmpm: number;
  peakMzBot_kNmpm: number;
  peakMzTop_kNmpm: number;
  suggestedBotX: BarSpacingSpec;
  suggestedTopX: BarSpacingSpec;
  suggestedBotZ: BarSpacingSpec;
  suggestedTopZ: BarSpacingSpec;
  worstPunchingByColumn: Array<{
    columnId: string;
    check: PunchingShearResult;
    governingComboId: string;
  }>;
  worstPileById: Array<{
    id: string;
    loadKN: number;
    capacityKN: number;
    ratio: number;
    yielded: boolean;
    governingComboId: string;
  }>;
  governingCombos: {
    qMax: string;
    wMax: string;
    mxBot: string;
    mxTop: string;
    mzBot: string;
    mzTop: string;
    punching: string;
    pile: string;
  };
  comboSummaries: RaftEnvelopeComboSummary[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
  concreteVol: number;
  pileConcreteVol: number;
  rebarWeightKg: number;
}

/**
 * Runs the coupled piled-raft/pure-raft FEM solver across all SLS & ULS load combinations
 * (IS 456 Table 18), applying the IS 1893 +25% SBC rule for lateral SLS combos and
 * enveloping soil pressures, settlements, Wood-Armer moments, punching shear, and piles.
 */
export function solveRaftEnvelopeFEM(input: RaftEnvelopeInput): RaftEnvelopeResult {
  const fck = Math.max(15, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const cover_mm = Math.max(40, input.cover_mm ?? 50);
  const D_mm = Math.max(250, input.D_mm);
  const dX_mm = Math.max(100, D_mm - cover_mm - 10);
  const dZ_mm = Math.max(100, D_mm - cover_mm - 26);
  const minAstPm = getIS456MinSteelRatio(fy) * 1000 * D_mm;

  if (!input.combos || input.combos.length === 0) {
    const emptyBar = selectBarSpacing(minAstPm, dX_mm, 16);
    return {
      nodesX: [],
      nodesZ: [],
      activeMask: [],
      qMaxEnvelope_kPa: 0,
      qMaxGridEnvelope: [],
      wMaxEnvelope_mm: 0,
      wMinEnvelope_mm: 0,
      diffSettlementMax_mm: 0,
      wGridEnvelopeMm: [],
      mxBotEnvelope: [],
      mxTopEnvelope: [],
      mzBotEnvelope: [],
      mzTopEnvelope: [],
      peakMxBot_kNmpm: 0,
      peakMxTop_kNmpm: 0,
      peakMzBot_kNmpm: 0,
      peakMzTop_kNmpm: 0,
      suggestedBotX: emptyBar,
      suggestedTopX: emptyBar,
      suggestedBotZ: emptyBar,
      suggestedTopZ: emptyBar,
      worstPunchingByColumn: [],
      worstPileById: [],
      governingCombos: {
        qMax: 'NONE',
        wMax: 'NONE',
        mxBot: 'NONE',
        mxTop: 'NONE',
        mzBot: 'NONE',
        mzTop: 'NONE',
        punching: 'NONE',
        pile: 'NONE',
      },
      comboSummaries: [],
      checks: [makeCheck('env-empty', 'Serviceability', 'Load combinations provided', 'IS 456 Table 18', 1, 0, 'combos')],
      overallStatus: 'FAIL',
      concreteVol: 0,
      pileConcreteVol: 0,
      rebarWeightKg: 0,
    };
  }

  const hasSLS = input.combos.some((c) => c.isSLS);
  const hasULS = input.combos.some((c) => !c.isSLS);

  let nodesX: number[] = [];
  let nodesZ: number[] = [];
  let activeMask: boolean[][] = [];
  let qMaxGridEnvelope: number[][] = [];
  let wGridEnvelopeMm: number[][] = [];
  let mxBotEnvelope: number[][] = [];
  let mxTopEnvelope: number[][] = [];
  let mzBotEnvelope: number[][] = [];
  let mzTopEnvelope: number[][] = [];

  let qMaxEnv = 0;
  let wMaxEnv = -Infinity;
  let wMinEnv = Infinity;
  let diffSettEnv = 0;
  let peakMxBot = 0;
  let peakMxTop = 0;
  let peakMzBot = 0;
  let peakMzTop = 0;
  let maxSbcRatio = 0;
  let maxSbcDemand = 0;
  let maxSbcCap = 1;
  let maxEqErr = 0;
  let permissibleSett_mm = 75;
  let concreteVol = 0;
  let pileConcreteVol = 0;
  let maxRebarWeightKg = 0;

  const governingCombos = {
    qMax: '',
    wMax: '',
    mxBot: '',
    mxTop: '',
    mzBot: '',
    mzTop: '',
    punching: '',
    pile: '',
  };

  const punchMap = new Map<string, { columnId: string; check: PunchingShearResult; governingComboId: string }>();
  const pileMap = new Map<
    string,
    { id: string; loadKN: number; capacityKN: number; ratio: number; yielded: boolean; governingComboId: string }
  >();
  const comboSummaries: RaftEnvelopeComboSummary[] = [];

  let globalWorstPunchRatio = 0;
  let globalWorstPileRatio = 0;

  for (const combo of input.combos) {
    const res = solvePiledRaftWinklerFEM({
      L_m: input.L_m,
      B_m: input.B_m,
      D_mm: input.D_mm,
      Df_m: input.Df_m,
      columns: combo.columns,
      piles: input.piles ?? [],
      soil: input.soil,
      ks_kNm3: input.ks_kNm3,
      openings: input.openings,
      lShapeCutout: input.lShapeCutout,
      nx: input.nx,
      nz: input.nz,
      fck_MPa: fck,
      fy_MPa: fy,
      cover_mm,
      gammaConc_kNm3: input.gammaConc_kNm3,
      includeSelfWeight: combo.isSLS ? (input.includeSelfWeight ?? true) : false,
      maxIterations: input.maxIterations,
      clayLayers: input.clayLayers,
      exposureCondition: input.exposureCondition,
      ulsLoadFactorOverride: combo.isSLS ? 1.5 : 1.0,
      autoGroupEfficiency: input.autoGroupEfficiency,
      solveMode: hasSLS && hasULS ? (combo.isSLS ? 'slsOnly' : 'ulsOnly') : 'both',
    });

    if (nodesX.length === 0) {
      nodesX = res.nodesX;
      nodesZ = res.nodesZ;
      activeMask = res.activeMask;
      const nzN = nodesZ.length;
      const nxN = nodesX.length;
      qMaxGridEnvelope = Array.from({ length: nzN }, () => new Array<number>(nxN).fill(0));
      wGridEnvelopeMm = Array.from({ length: nzN }, () => new Array<number>(nxN).fill(0));
      mxBotEnvelope = Array.from({ length: nzN }, () => new Array<number>(nxN).fill(0));
      mxTopEnvelope = Array.from({ length: nzN }, () => new Array<number>(nxN).fill(0));
      mzBotEnvelope = Array.from({ length: nzN }, () => new Array<number>(nxN).fill(0));
      mzTopEnvelope = Array.from({ length: nzN }, () => new Array<number>(nxN).fill(0));
      concreteVol = res.concreteVol;
      pileConcreteVol = res.pileConcreteVol;
      permissibleSett_mm = res.settlement.permissible_mm;
    }

    const useForSLS = combo.isSLS || !hasSLS;
    const useForULS = !combo.isSLS || !hasULS;

    const sbcAllow =
      (combo.isLateral ? 1.25 : 1.0) * res.bearingCapacity.qAllowableUsed +
      res.bearingCapacity.overburdenQ_kPa;

    let comboMaxPunch = 0;
    let comboMaxPile = 0;
    maxEqErr = Math.max(maxEqErr, res.equilibriumErrorPct);
    if (useForULS) {
      maxRebarWeightKg = Math.max(maxRebarWeightKg, res.rebarWeightKg);
    }

    if (useForSLS) {
      for (let iz = 0; iz < nodesZ.length; iz++) {
        for (let ix = 0; ix < nodesX.length; ix++) {
          qMaxGridEnvelope[iz][ix] = Math.max(qMaxGridEnvelope[iz][ix], res.qGridKPa[iz][ix]);
          if (Math.abs(res.wGridMm[iz][ix]) > Math.abs(wGridEnvelopeMm[iz][ix])) {
            wGridEnvelopeMm[iz][ix] = res.wGridMm[iz][ix];
          }
        }
      }
      if (res.summary.qMax_kPa >= qMaxEnv) {
        qMaxEnv = res.summary.qMax_kPa;
        governingCombos.qMax = combo.id;
      }
      const sbcRatio = safeDiv(res.summary.qMax_kPa, Math.max(1e-6, sbcAllow), 99);
      if (sbcRatio > maxSbcRatio) {
        maxSbcRatio = sbcRatio;
        maxSbcDemand = res.summary.qMax_kPa;
        maxSbcCap = sbcAllow;
      }
      if (res.summary.maxSettlement_mm >= wMaxEnv) {
        wMaxEnv = res.summary.maxSettlement_mm;
        governingCombos.wMax = combo.id;
      }
      wMinEnv = Math.min(wMinEnv, res.summary.minSettlement_mm);
      diffSettEnv = Math.max(diffSettEnv, res.summary.differentialSettlement_mm);

      for (const p of res.pileReactions) {
        comboMaxPile = Math.max(comboMaxPile, p.ratio);
        const prev = pileMap.get(p.id);
        if (!prev || p.ratio > prev.ratio) {
          pileMap.set(p.id, { ...p, governingComboId: combo.id });
        }
        if (p.ratio >= globalWorstPileRatio) {
          globalWorstPileRatio = p.ratio;
          governingCombos.pile = combo.id;
        }
      }
    }

    if (useForULS) {
      for (let iz = 0; iz < nodesZ.length; iz++) {
        for (let ix = 0; ix < nodesX.length; ix++) {
          mxBotEnvelope[iz][ix] = Math.max(mxBotEnvelope[iz][ix], res.woodArmerGrids.mxBot[iz][ix]);
          mxTopEnvelope[iz][ix] = Math.max(mxTopEnvelope[iz][ix], res.woodArmerGrids.mxTop[iz][ix]);
          mzBotEnvelope[iz][ix] = Math.max(mzBotEnvelope[iz][ix], res.woodArmerGrids.mzBot[iz][ix]);
          mzTopEnvelope[iz][ix] = Math.max(mzTopEnvelope[iz][ix], res.woodArmerGrids.mzTop[iz][ix]);
        }
      }
      if (res.peakWoodArmer.peakMxBot_kNmpm >= peakMxBot) {
        peakMxBot = res.peakWoodArmer.peakMxBot_kNmpm;
        governingCombos.mxBot = combo.id;
      }
      if (res.peakWoodArmer.peakMxTop_kNmpm >= peakMxTop) {
        peakMxTop = res.peakWoodArmer.peakMxTop_kNmpm;
        governingCombos.mxTop = combo.id;
      }
      if (res.peakWoodArmer.peakMzBot_kNmpm >= peakMzBot) {
        peakMzBot = res.peakWoodArmer.peakMzBot_kNmpm;
        governingCombos.mzBot = combo.id;
      }
      if (res.peakWoodArmer.peakMzTop_kNmpm >= peakMzTop) {
        peakMzTop = res.peakWoodArmer.peakMzTop_kNmpm;
        governingCombos.mzTop = combo.id;
      }

      for (const pc of res.punchingChecks) {
        comboMaxPunch = Math.max(comboMaxPunch, pc.ratio);
        const prev = punchMap.get(pc.columnId);
        if (!prev || pc.ratio > prev.check.ratio) {
          punchMap.set(pc.columnId, { columnId: pc.columnId, check: pc, governingComboId: combo.id });
        }
        if (pc.ratio >= globalWorstPunchRatio) {
          globalWorstPunchRatio = pc.ratio;
          governingCombos.punching = combo.id;
        }
      }
    }

    const comboOk =
      (!useForSLS || (res.summary.qMax_kPa <= sbcAllow + 1e-6 && res.summary.maxSettlement_mm <= permissibleSett_mm + 1e-6 && comboMaxPile <= 1.0 + 1e-6)) &&
      (!useForULS || comboMaxPunch <= 1.0 + 1e-6) &&
      !res.summary.overturningUnstable &&
      res.equilibriumErrorPct <= 1.0 + 1e-6;

    comboSummaries.push({
      id: combo.id,
      name: combo.name,
      isSLS: combo.isSLS,
      isLateral: combo.isLateral,
      qMax_kPa: res.summary.qMax_kPa,
      sbcAllow_kPa: sbcAllow,
      wMax_mm: res.summary.maxSettlement_mm,
      diffSettlement_mm: res.summary.differentialSettlement_mm,
      peakMxBot_kNmpm: res.peakWoodArmer.peakMxBot_kNmpm,
      peakMxTop_kNmpm: res.peakWoodArmer.peakMxTop_kNmpm,
      peakMzBot_kNmpm: res.peakWoodArmer.peakMzBot_kNmpm,
      peakMzTop_kNmpm: res.peakWoodArmer.peakMzTop_kNmpm,
      maxPunchRatio: comboMaxPunch,
      maxPileRatio: comboMaxPile,
      upliftNodeCount: res.upliftNodeCount,
      equilibriumErrorPct: res.equilibriumErrorPct,
      overallStatus: comboOk ? 'PASS' : 'FAIL',
    });
  }

  if (!Number.isFinite(wMaxEnv)) wMaxEnv = 0;
  if (!Number.isFinite(wMinEnv)) wMinEnv = 0;

  const astReqBotX = Math.max(minAstPm, solveIS456Flexure(peakMxBot, 1000, dX_mm, fck, fy).AstReq_mm2);
  const astReqTopX = Math.max(minAstPm, solveIS456Flexure(peakMxTop, 1000, dX_mm, fck, fy).AstReq_mm2);
  const astReqBotZ = Math.max(minAstPm, solveIS456Flexure(peakMzBot, 1000, dZ_mm, fck, fy).AstReq_mm2);
  const astReqTopZ = Math.max(minAstPm, solveIS456Flexure(peakMzTop, 1000, dZ_mm, fck, fy).AstReq_mm2);
  const suggestedBotX = selectBarSpacing(astReqBotX, dX_mm, 16);
  const suggestedTopX = selectBarSpacing(astReqTopX, dX_mm, 16);
  const suggestedBotZ = selectBarSpacing(astReqBotZ, dZ_mm, 16);
  const suggestedTopZ = selectBarSpacing(astReqTopZ, dZ_mm, 16);

  const worstPunchingByColumn = Array.from(punchMap.values());
  const worstPileById = Array.from(pileMap.values());

  const muLimX = solveIS456Flexure(0, 1000, dX_mm, fck, fy).MuLim_kNm;
  const muLimZ = solveIS456Flexure(0, 1000, dZ_mm, fck, fy).MuLim_kNm;
  const peakMx = Math.max(peakMxBot, peakMxTop);
  const peakMz = Math.max(peakMzBot, peakMzTop);
  const flexXRatio = peakMx / Math.max(1e-6, muLimX);
  const flexZRatio = peakMz / Math.max(1e-6, muLimZ);
  const govFlexDemand = flexZRatio > flexXRatio ? peakMz : peakMx;
  const govFlexCap = flexZRatio > flexXRatio ? muLimZ : muLimX;
  const checks: FoundationCheckItem[] = [
    makeCheck(
      'env-sbc',
      'Geotechnical',
      `Envelope soil pressure (${governingCombos.qMax || 'SLS'})`,
      'IS 6403 & IS 1893 (+25% lateral)',
      maxSbcDemand,
      maxSbcCap,
      'kPa'
    ),
    makeCheck(
      'env-sett',
      'Geotechnical',
      `Envelope peak settlement (${governingCombos.wMax || 'SLS'})`,
      'IS 1904:1986 Table 1',
      Math.max(0, wMaxEnv),
      permissibleSett_mm,
      'mm'
    ),
    makeCheck(
      'env-flex',
      'Flexure',
      `Envelope peak Wood-Armer moment (${flexZRatio > flexXRatio ? 'Z-dir' : 'X-dir'}) vs Mu,lim`,
      'IS 456:2000 Cl. 38.1',
      govFlexDemand,
      govFlexCap,
      'kNm/m'
    ),
    makeCheck(
      'env-eq',
      'Serviceability',
      'Worst combo equilibrium residual',
      'FEM Statics Verification',
      maxEqErr,
      1.0,
      '%'
    ),
  ];
  const maxEnvAstReq = Math.max(astReqBotX, astReqTopX, astReqBotZ, astReqTopZ);
  const minEnvAstDeficit =
    suggestedBotX.astProvided_mm2pm + 1e-3 < astReqBotX ||
    suggestedTopX.astProvided_mm2pm + 1e-3 < astReqTopX ||
    suggestedBotZ.astProvided_mm2pm + 1e-3 < astReqBotZ ||
    suggestedTopZ.astProvided_mm2pm + 1e-3 < astReqTopZ;
  if (minEnvAstDeficit) {
    const worstAstProv = Math.min(
      suggestedBotX.astProvided_mm2pm,
      suggestedTopX.astProvided_mm2pm,
      suggestedBotZ.astProvided_mm2pm,
      suggestedTopZ.astProvided_mm2pm
    );
    checks.push(
      makeCheck(
        'env-rebar-cap',
        'Flexure',
        'Provided raft reinforcement >= required Ast (max Ø32 @ 75)',
        'IS 456:2000 Cl. 26.3.3 / 38.1',
        maxEnvAstReq,
        worstAstProv,
        'mm²/m'
      )
    );
  }

  const worstPunch = worstPunchingByColumn.reduce<(typeof worstPunchingByColumn)[0] | null>(
    (b, x) => (!b || x.check.ratio > b.check.ratio ? x : b),
    null
  );
  if (worstPunch) {
    checks.push(
      makeCheck(
        'env-punch',
        'Shear',
        `Envelope punching (${worstPunch.columnId}, ${worstPunch.governingComboId})`,
        'IS 456:2000 Cl. 31.6',
        worstPunch.check.tauV_MPa,
        worstPunch.check.limit_MPa,
        'MPa'
      )
    );
  }
  const worstPile = worstPileById.reduce<(typeof worstPileById)[0] | null>(
    (b, x) => (!b || x.ratio > b.ratio ? x : b),
    null
  );
  if (worstPile) {
    checks.push(
      makeCheck(
        'env-pile',
        'Geotechnical',
        `Envelope pile load (${worstPile.id}, ${worstPile.governingComboId})`,
        'IS 2911 (Pt 1):2010',
        worstPile.loadKN,
        worstPile.capacityKN,
        'kN'
      )
    );
  }

  return {
    nodesX,
    nodesZ,
    activeMask,
    qMaxEnvelope_kPa: qMaxEnv,
    qMaxGridEnvelope,
    wMaxEnvelope_mm: wMaxEnv,
    wMinEnvelope_mm: wMinEnv,
    diffSettlementMax_mm: diffSettEnv,
    wGridEnvelopeMm,
    mxBotEnvelope,
    mxTopEnvelope,
    mzBotEnvelope,
    mzTopEnvelope,
    peakMxBot_kNmpm: peakMxBot,
    peakMxTop_kNmpm: peakMxTop,
    peakMzBot_kNmpm: peakMzBot,
    peakMzTop_kNmpm: peakMzTop,
    suggestedBotX,
    suggestedTopX,
    suggestedBotZ,
    suggestedTopZ,
    worstPunchingByColumn,
    worstPileById,
    governingCombos,
    comboSummaries,
    checks,
    overallStatus:
      checks.every((c) => c.status !== 'FAIL') && comboSummaries.every((s) => s.overallStatus !== 'FAIL')
        ? 'PASS'
        : 'FAIL',
    concreteVol,
    pileConcreteVol,
    rebarWeightKg: maxRebarWeightKg,
  };
}

// ---------------------------------------------------------------------------
// 3. SLOPED / TRAPEZOIDAL FOOTING DESIGNER — IS 456:2000 CL. 34.1.2, 34.2, 31.6, 38
// ---------------------------------------------------------------------------

export interface SlopedFootingLoad {
  P_kN: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
}

export interface SlopedFootingInput {
  L_m: number;
  B_m: number;
  edgeDepth_mm: number;      // enforced >= 150 mm per IS 456 Cl. 34.1.2
  totalDepth_mm: number;     // full depth at column pedestal
  pedestalMargin_mm?: number;// flat collar width around column per side (default 75 mm)
  colB_mm: number;           // column dim along X
  colH_mm: number;           // column dim along Z
  fck_MPa: number;
  fy_MPa: number;
  cover_mm: number;          // clear cover (enforced >= 50 mm in contact with soil)
  barDiaX_mm: number;
  barDiaZ_mm: number;
  soil: SoilProfileParams;
  Df_m?: number;
  sls: SlopedFootingLoad;
  uls?: SlopedFootingLoad;
  isLateral?: boolean;
  exposureCondition?: ExposureCondition;
  gammaConc_kNm3?: number;
  colFy_MPa?: number;
  colBarDia_mm?: number;
  colBarCount?: number;
  clayLayers?: ConsolidationLayer[];
}

export interface SlopedFootingResult {
  L_m: number;
  B_m: number;
  edgeDepthUsed_mm: number;
  totalDepthUsed_mm: number;
  topCollarL_m: number;
  topCollarB_m: number;
  slopeAngleXDeg: number;
  slopeAngleZDeg: number;
  frustumVol_m3: number;
  flatPadVol_m3: number;
  savingsPct: number;
  dXMax_mm: number;
  dZMax_mm: number;
  dCritX_mm: number;
  dCritZ_mm: number;
  dPunch_mm: number;
  bearingCapacity: BearingCapacityResult;
  soilPressureSls: BiaxialPressureResult;
  settlement: SettlementResult;
  flexureX: {
    Mu_kNm: number;
    MuLim_kNm: number;
    bTopFace_mm: number;
    AstReq_mm2: number;
    xu_mm: number;
    bars: BarSpacingSpec;
    totalBars: number;
    astProvided_mm2: number;
  };
  flexureZ: {
    Mu_kNm: number;
    MuLim_kNm: number;
    bTopFace_mm: number;
    AstReq_mm2: number;
    xu_mm: number;
    bars: BarSpacingSpec;
    totalBars: number;
    astProvided_mm2: number;
    centralBandFraction: number;
    centralBandBars: number;
  };
  oneWayShearX: {
    xCritFromFace_mm: number;
    dCrit_mm: number;
    bTopAtCut_mm: number;
    shearArea_mm2: number;
    Vu_kN: number;
    tauV_MPa: number;
    tauC_MPa: number;
    tauCMax_MPa: number;
    ratio: number;
    status: 'PASS' | 'FAIL';
  };
  oneWayShearZ: {
    zCritFromFace_mm: number;
    dCrit_mm: number;
    bTopAtCut_mm: number;
    shearArea_mm2: number;
    Vu_kN: number;
    tauV_MPa: number;
    tauC_MPa: number;
    tauCMax_MPa: number;
    ratio: number;
    status: 'PASS' | 'FAIL';
  };
  punchingCheck: PunchingShearResult;
  crackWidthX_mm: number;
  crackWidthZ_mm: number;
  rebarWeightKg: number;
  checks: FoundationCheckItem[];
  bbsRows: BbsRow[];
  overallStatus: 'PASS' | 'FAIL';
}

/**
 * Designs a sloped/trapezoidal reinforced concrete isolated footing per
 * IS 456:2000 Cl. 34.1.2, 34.2, 34.3.1, 34.4, 31.6, 38, 26.2.1 & Annex F,
 * including exact frustum concrete volume, trapezoidal stress-block flexure,
 * reduced-section one-way shear at 1.0d, and sloping-depth punching shear at d/2.
 */
export function designSlopedFootingIS456(input: SlopedFootingInput): SlopedFootingResult {
  const L = Math.max(0.5, input.L_m);
  const B = Math.max(0.5, input.B_m);
  const colB_mm = Math.max(150, input.colB_mm);
  const colH_mm = Math.max(150, input.colH_mm);
  const colB_m = colB_mm / 1000;
  const colH_m = colH_mm / 1000;
  const fck = Math.max(15, input.fck_MPa);
  const fy = Math.max(250, input.fy_MPa);
  const cover_mm = Math.max(50, input.cover_mm);
  const diaX = Math.max(8, input.barDiaX_mm);
  const diaZ = Math.max(8, input.barDiaZ_mm);
  const margin_mm = Math.max(0, input.pedestalMargin_mm ?? 75);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const exposure: ExposureCondition = input.exposureCondition ?? 'Moderate';

  // IS 456 Cl. 34.1.2 minimum edge depth of sloped footing >= 150 mm
  const rawEdgeMm = input.edgeDepth_mm;
  const edgeDepthUsed_mm = Math.max(150, rawEdgeMm);
  const totalDepthUsed_mm = Math.max(edgeDepthUsed_mm, input.totalDepth_mm);
  const slopeH_mm = totalDepthUsed_mm - edgeDepthUsed_mm;
  const slopeH_m = slopeH_mm / 1000;
  const Df_m = Math.max(totalDepthUsed_mm / 1000, input.Df_m ?? totalDepthUsed_mm / 1000 + 0.6);

  // Flat top collar dimensions & slope projections
  const topCollarL_m = Math.min(L, (colB_mm + 2 * margin_mm) / 1000);
  const topCollarB_m = Math.min(B, (colH_mm + 2 * margin_mm) / 1000);
  const projX_m = Math.max(0, (L - topCollarL_m) / 2);
  const projZ_m = Math.max(0, (B - topCollarB_m) / 2);
  const slopeAngleXDeg = projX_m > 1e-6 ? radToDeg(Math.atan(slopeH_m / projX_m)) : 0;
  const slopeAngleZDeg = projZ_m > 1e-6 ? radToDeg(Math.atan(slopeH_m / projZ_m)) : 0;

  // Exact frustum volume vs flat rectangular pad
  const A_bot = L * B;
  const A_top = topCollarL_m * topCollarB_m;
  const frustumVol_m3 =
    A_bot * (edgeDepthUsed_mm / 1000) +
    (slopeH_m / 3) * (A_top + A_bot + Math.sqrt(A_top * A_bot));
  const flatPadVol_m3 = A_bot * (totalDepthUsed_mm / 1000);
  const savingsPct = flatPadVol_m3 > 1e-9 ? ((flatPadVol_m3 - frustumVol_m3) / flatPadVol_m3) * 100 : 0;

  // Concrete self-weight + backfill above sloping shoulders
  const selfWeight_kN = frustumVol_m3 * gammaConc;
  const colArea = colB_m * colH_m;
  const soilVolAbove = Math.max(
    0,
    L * B * Df_m - frustumVol_m3 - Math.max(0, Df_m - totalDepthUsed_mm / 1000) * colArea
  );
  const gammaSoil = Math.max(12, input.soil.gamma_kNm3);
  const backfillWt_kN = soilVolAbove * gammaSoil;

  // Helper: exact total depth D(x,z) in mm on rectangular frustum
  const depthAtMm = (x_m: number, z_m: number): number => {
    const rx = projX_m > 1e-6 ? Math.max(0, Math.abs(x_m) - topCollarL_m / 2) / projX_m : 0;
    const rz = projZ_m > 1e-6 ? Math.max(0, Math.abs(z_m) - topCollarB_m / 2) / projZ_m : 0;
    const r = clamp(Math.max(rx, rz), 0, 1);
    return totalDepthUsed_mm - r * slopeH_mm;
  };

  // Effective depths at column face
  const dXMax_mm = Math.max(50, totalDepthUsed_mm - cover_mm - diaX / 2);
  const dZMax_mm = Math.max(50, totalDepthUsed_mm - cover_mm - diaX - diaZ / 2);
  const dAvgMax_mm = 0.5 * (dXMax_mm + dZMax_mm);

  // SLS loads & geotechnical checks
  const slsP_net = Math.max(0, input.sls.P_kN);
  const slsHx = input.sls.Hx_kN ?? 0;
  const slsHz = input.sls.Hz_kN ?? 0;
  const totalDepthM = totalDepthUsed_mm / 1000;
  const slsMxBase = (input.sls.Mx_kNm ?? 0) + slsHx * totalDepthM;
  const slsMzBase = (input.sls.Mz_kNm ?? 0) + slsHz * totalDepthM;
  const slsPTotal = slsP_net + selfWeight_kN + backfillWt_kN;

  const hResultant = Math.hypot(slsHx, slsHz);
  const inclDeg = slsPTotal > 1e-6 ? radToDeg(Math.atan(hResultant / slsPTotal)) : 0;
  const bearingCapacity = computeIS6403BearingCapacity(
    input.soil,
    Math.min(L, B),
    Math.max(L, B),
    Df_m,
    inclDeg
  );
  const sbcFactor = input.isLateral ? 1.25 : 1.0;
  const grossSbcAllow = sbcFactor * bearingCapacity.qAllowableUsed + bearingCapacity.overburdenQ_kPa;

  const soilPressureSls = solveZeroTensionBiaxialPressure(slsPTotal, slsMxBase, slsMzBase, L, B, 25);

  const settlement = computeIS8009Settlement({
    qNet_kPa: Math.max(0, soilPressureSls.qAvg - bearingCapacity.overburdenQ_kPa),
    B_m: Math.min(L, B),
    L_m: Math.max(L, B),
    Df_m,
    soilType: input.soil.soilType ?? (input.soil.phiDeg >= 20 ? 'Sand' : 'Clay'),
    foundationType: 'Isolated',
    Es_kPa: input.soil.Es_kPa,
    nu: input.soil.nu,
    isRigid: true,
    clayLayers: input.clayLayers,
    gamma_kNm3: input.soil.gamma_kNm3,
    gammaSat_kNm3: input.soil.gammaSat_kNm3,
    gwtDepth_m: input.soil.gwtDepth_m,
  });

  // Stability FOS: overturning & sliding
  const fosReq = input.isLateral ? 1.2 : 1.5;
  const resMx = slsPTotal * (L / 2);
  const resMz = slsPTotal * (B / 2);
  const fosOtX = Math.abs(slsMxBase) > 1e-6 ? resMx / Math.abs(slsMxBase) : 99.9;
  const fosOtZ = Math.abs(slsMzBase) > 1e-6 ? resMz / Math.abs(slsMzBase) : 99.9;
  const mu =
    input.soil.frictionCoeff ?? clamp(Math.tan(degToRad(input.soil.phiDeg * (2 / 3))), 0.25, 0.7);
  const ca = (input.soil.adhesionFactor ?? 0.5) * Math.max(0, input.soil.c_kPa);
  const slideCap = mu * slsPTotal + ca * L * B * soilPressureSls.contactAreaRatio;
  const fosSlide = hResultant > 1e-6 ? slideCap / hResultant : 99.9;

  // ULS net soil pressure for structural design
  const ulsIn: SlopedFootingLoad = input.uls ?? {
    P_kN: 1.5 * input.sls.P_kN,
    Mx_kNm: 1.5 * (input.sls.Mx_kNm ?? 0),
    Mz_kNm: 1.5 * (input.sls.Mz_kNm ?? 0),
    Hx_kN: 1.5 * slsHx,
    Hz_kN: 1.5 * slsHz,
  };
  const ulsMxBase = (ulsIn.Mx_kNm ?? 0) + (ulsIn.Hx_kN ?? 0) * totalDepthM;
  const ulsMzBase = (ulsIn.Mz_kNm ?? 0) + (ulsIn.Hz_kN ?? 0) * totalDepthM;
  const soilPressureUls = solveZeroTensionBiaxialPressure(
    Math.max(0, ulsIn.P_kN),
    ulsMxBase,
    ulsMzBase,
    L,
    B,
    25
  );

  // Critical cantilever moments at column face (governing +/- side)
  const momFaceXPos = integrateBiaxialPlane(soilPressureUls.plane, colB_m / 2, L / 2, -B / 2, B / 2, colB_m / 2, 0);
  const momFaceXNeg = integrateBiaxialPlane(soilPressureUls.plane, -L / 2, -colB_m / 2, -B / 2, B / 2, -colB_m / 2, 0);
  const MuX_kNm = Math.max(Math.abs(momFaceXPos.momentX_kNm), Math.abs(momFaceXNeg.momentX_kNm));

  const momFaceZPos = integrateBiaxialPlane(soilPressureUls.plane, -L / 2, L / 2, colH_m / 2, B / 2, 0, colH_m / 2);
  const momFaceZNeg = integrateBiaxialPlane(soilPressureUls.plane, -L / 2, L / 2, -B / 2, -colH_m / 2, 0, -colH_m / 2);
  const MuZ_kNm = Math.max(Math.abs(momFaceZPos.momentZ_kNm), Math.abs(momFaceZNeg.momentZ_kNm));

  // Trapezoidal compression zone width function at vertical plane cutting at normalized ratio t in [0,1]
  const makeSectionWidthFn = (t: number, fullW_mm: number, topW_mm: number) => {
    const hRem_mm = Math.max(0, slopeH_mm * (1 - t));
    const bTop_mm = topW_mm + t * (fullW_mm - topW_mm);
    return {
      bTop_mm,
      hRem_mm,
      widthAt: (u_mm: number) => {
        if (hRem_mm <= 1e-6 || u_mm >= hRem_mm) return fullW_mm;
        return bTop_mm + (Math.max(0, u_mm) / hRem_mm) * (fullW_mm - bTop_mm);
      },
    };
  };

  // Flexure at column face using exact IS 456 stress block on true frustum cross-section
  const secFaceX = makeSectionWidthFn(0, B * 1000, topCollarB_m * 1000);
  const flexX = solveIS456TrapezoidFlexure(MuX_kNm, dXMax_mm, fck, fy, secFaceX.widthAt);
  const minAstX = getIS456MinSteelRatio(fy) * (B * 1000) * (0.5 * (totalDepthUsed_mm + edgeDepthUsed_mm));
  const astReqXTotal = Math.max(minAstX, flexX.AstReq_mm2);
  const barsX = selectBarSpacing(astReqXTotal / B, dXMax_mm, diaX, 85, 300);
  const totalBarsX = Math.max(3, Math.ceil(((B * 1000 - 2 * cover_mm) / barsX.spacingMm) + 1));
  const astProvX = totalBarsX * barArea_mm2(barsX.diaMm);

  const secFaceZ = makeSectionWidthFn(0, L * 1000, topCollarL_m * 1000);
  const flexZ = solveIS456TrapezoidFlexure(MuZ_kNm, dZMax_mm, fck, fy, secFaceZ.widthAt);
  const minAstZ = getIS456MinSteelRatio(fy) * (L * 1000) * (0.5 * (totalDepthUsed_mm + edgeDepthUsed_mm));
  const astReqZTotal = Math.max(minAstZ, flexZ.AstReq_mm2);
  const barsZ = selectBarSpacing(astReqZTotal / L, dZMax_mm, diaZ, 85, 300);
  const totalBarsZ = Math.max(3, Math.ceil(((L * 1000 - 2 * cover_mm) / barsZ.spacingMm) + 1));
  const astProvZ = totalBarsZ * barArea_mm2(barsZ.diaMm);

  // Central band rule (IS 456 Cl. 34.3.1)
  const betaRatio = Math.max(L, B) / Math.max(0.1, Math.min(L, B));
  const centralBandFraction = Math.abs(L - B) < 1e-3 ? 1.0 : clamp(2 / (betaRatio + 1), 0.1, 1.0);
  const centralBandBars = Math.ceil(totalBarsZ * centralBandFraction);

  // One-way shear at 1.0 * d (iterated for sloping thickness) using exact trapezoidal concrete area
  const evalOneWayShear = (dir: 'X' | 'Z') => {
    const faceDist = dir === 'X' ? colB_m / 2 : colH_m / 2;
    const halfSpan = dir === 'X' ? L / 2 : B / 2;
    const halfTop = dir === 'X' ? topCollarL_m / 2 : topCollarB_m / 2;
    const proj = dir === 'X' ? projX_m : projZ_m;
    const fullW_mm = (dir === 'X' ? B : L) * 1000;
    const topW_mm = (dir === 'X' ? topCollarB_m : topCollarL_m) * 1000;
    const dOffset = dir === 'X' ? cover_mm + diaX / 2 : cover_mm + diaX + diaZ / 2;
    const astProv = dir === 'X' ? astProvX : astProvZ;

    let dCrit_mm = dir === 'X' ? dXMax_mm : dZMax_mm;
    for (let it = 0; it < 12; it++) {
      const coord = Math.min(halfSpan, faceDist + dCrit_mm / 1000);
      const t = proj > 1e-6 ? clamp((coord - halfTop) / proj, 0, 1) : 0;
      dCrit_mm = Math.max(50, totalDepthUsed_mm - t * slopeH_mm - dOffset);
    }
    const coord = Math.min(halfSpan, faceDist + dCrit_mm / 1000);
    const t = proj > 1e-6 ? clamp((coord - halfTop) / proj, 0, 1) : 0;
    const D_cut_mm = totalDepthUsed_mm - t * slopeH_mm;
    const dFinal_mm = Math.max(50, D_cut_mm - dOffset);
    const sec = makeSectionWidthFn(t, fullW_mm, topW_mm);
    const hSlopeEff = Math.min(dFinal_mm, sec.hRem_mm);
    const hFlangeEff = Math.max(0, dFinal_mm - sec.hRem_mm);
    const bAtFlangeTop = sec.widthAt(hSlopeEff);
    const shearArea_mm2 = Math.max(
      100,
      0.5 * (sec.bTop_mm + bAtFlangeTop) * hSlopeEff + fullW_mm * hFlangeEff
    );

    const vuPos =
      coord < halfSpan
        ? dir === 'X'
          ? integrateBiaxialPlane(soilPressureUls.plane, coord, halfSpan, -B / 2, B / 2, 0, 0).force_kN
          : integrateBiaxialPlane(soilPressureUls.plane, -L / 2, L / 2, coord, halfSpan, 0, 0).force_kN
        : 0;
    const vuNeg =
      coord < halfSpan
        ? dir === 'X'
          ? integrateBiaxialPlane(soilPressureUls.plane, -halfSpan, -coord, -B / 2, B / 2, 0, 0).force_kN
          : integrateBiaxialPlane(soilPressureUls.plane, -L / 2, L / 2, -halfSpan, -coord, 0, 0).force_kN
        : 0;
    const Vu_kN = Math.max(vuPos, vuNeg);
    const ptPct = (100 * astProv) / shearArea_mm2;
    const tauC_MPa = getIS456SlabShearFactor(D_cut_mm) * getIS456TauC(fck, ptPct);
    const tauCMax_MPa = getIS456TauCMax(fck);
    const tauV_MPa = (Vu_kN * 1000) / shearArea_mm2;
    const limit = Math.min(tauC_MPa, tauCMax_MPa);
    const ratio = safeDiv(tauV_MPa, Math.max(1e-6, limit), 99);
    return {
      critFromFace_mm: Math.max(0, (coord - faceDist) * 1000),
      dCrit_mm: dFinal_mm,
      bTopAtCut_mm: sec.bTop_mm,
      shearArea_mm2,
      Vu_kN,
      tauV_MPa,
      tauC_MPa,
      tauCMax_MPa,
      ratio,
      status: (tauV_MPa <= limit + 1e-6 ? 'PASS' : 'FAIL') as 'PASS' | 'FAIL',
    };
  };

  const owX = evalOneWayShear('X');
  const owZ = evalOneWayShear('Z');

  // Two-way punching shear at d/2 on sloping footing depth (iterated)
  const dOffsetAvg = cover_mm + 0.75 * diaX + 0.25 * diaZ;
  let dPunch_mm = dAvgMax_mm;
  for (let it = 0; it < 12; it++) {
    const px = Math.min(L / 2, colB_m / 2 + dPunch_mm / 2000);
    const pz = Math.min(B / 2, colH_m / 2 + dPunch_mm / 2000);
    // Average footing depth around the four midpoints of the d/2 perimeter
    const D_avg_perim = 0.5 * (depthAtMm(px, 0) + depthAtMm(0, pz));
    dPunch_mm = Math.max(50, D_avg_perim - dOffsetAvg);
  }
  const punchingCheck = checkPunchingShearIS456({
    columnId: 'COL-1',
    colX_m: 0,
    colZ_m: 0,
    colB_mm,
    colH_mm,
    slabL_m: L,
    slabB_m: B,
    dAvg_mm: dPunch_mm,
    fck_MPa: fck,
    Pu_kN: Math.max(0, ulsIn.P_kN),
    Mux_kNm: ulsIn.Mx_kNm ?? 0,
    Muz_kNm: ulsIn.Mz_kNm ?? 0,
    soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
      integrateBiaxialPlane(soilPressureUls.plane, x1, x2, z1, z2, rx, rz),
  });

  // Development length (Cl. 26.2.1), column bearing stress & dowels (Cl. 34.4)
  const ldX_mm = getIS456DevelopmentLength(barsX.diaMm, fy, fck);
  const ldZ_mm = getIS456DevelopmentLength(barsZ.diaMm, fy, fck);
  const availX_mm = Math.max(0, ((L - colB_m) / 2) * 1000 - cover_mm);
  const availZ_mm = Math.max(0, ((B - colH_m) / 2) * 1000 - cover_mm);
  const hookBendX_mm = Math.max(0, edgeDepthUsed_mm - 2 * cover_mm - barsX.diaMm);
  const hookBendZ_mm = Math.max(0, edgeDepthUsed_mm - 2 * cover_mm - barsZ.diaMm);

  const A1_mm2 = colB_mm * colH_mm;
  const A2_mm2 =
    Math.min(L * 1000, colB_mm + 4 * totalDepthUsed_mm) *
    Math.min(B * 1000, colH_mm + 4 * totalDepthUsed_mm);
  const bearFactor = Math.min(2.0, Math.sqrt(safeDiv(A2_mm2, A1_mm2, 1)));
  const bearStress_MPa = safeDiv(Math.max(0, ulsIn.P_kN) * 1000, A1_mm2, 0);
  const bearAllow_MPa = 0.45 * fck * bearFactor;

  const colFy = input.colFy_MPa ?? fy;
  const colBarDia = input.colBarDia_mm ?? 16;
  const minDowelArea = 0.005 * A1_mm2;
  const dowelCount = Math.max(
    4,
    input.colBarCount ?? Math.ceil(minDowelArea / barArea_mm2(colBarDia))
  );

  // Serviceability crack width (Annex F) under unfactored SLS moment
  const momSlsX = Math.max(
    Math.abs(integrateBiaxialPlane(soilPressureSls.plane, colB_m / 2, L / 2, -B / 2, B / 2, colB_m / 2, 0).momentX_kNm),
    Math.abs(integrateBiaxialPlane(soilPressureSls.plane, -L / 2, -colB_m / 2, -B / 2, B / 2, -colB_m / 2, 0).momentX_kNm)
  );
  const momSlsZ = Math.max(
    Math.abs(integrateBiaxialPlane(soilPressureSls.plane, -L / 2, L / 2, colH_m / 2, B / 2, 0, colH_m / 2).momentZ_kNm),
    Math.abs(integrateBiaxialPlane(soilPressureSls.plane, -L / 2, L / 2, -B / 2, -colH_m / 2, 0, -colH_m / 2).momentZ_kNm)
  );
  const cwLimit = getCrackWidthLimit(exposure);
  const crackWidthX_mm = computeIS456CrackWidth(
    momSlsX / B,
    totalDepthUsed_mm,
    dXMax_mm,
    cover_mm,
    barsX.diaMm,
    barsX.spacingMm,
    astProvX / B,
    fck
  );
  const crackWidthZ_mm = computeIS456CrackWidth(
    momSlsZ / L,
    totalDepthUsed_mm,
    dZMax_mm,
    cover_mm,
    barsZ.diaMm,
    barsZ.spacingMm,
    astProvZ / L,
    fck
  );

  // IS 2502 Bar Bending Schedule
  const cutX_mm = L * 1000 - 2 * cover_mm + (availX_mm < ldX_mm ? 2 * hookBendX_mm : 0);
  const cutZ_mm = B * 1000 - 2 * cover_mm + (availZ_mm < ldZ_mm ? 2 * hookBendZ_mm : 0);
  const ldCompDowel_mm = 0.8 * getIS456DevelopmentLength(colBarDia, colFy, fck);
  const dowelCut_mm = totalDepthUsed_mm - cover_mm + Math.max(300, ldCompDowel_mm) + Math.max(300, 12 * colBarDia);
  const colCover = Math.min(40, cover_mm);
  const tieLen_mm = 2 * (colB_mm - 2 * colCover + colH_mm - 2 * colCover) + 160;
  const bbsRows: BbsRow[] = [
    makeBbsRow('SF-X', 'Bottom Main Bars (X-dir)', barsX.diaMm, availX_mm < ldX_mm ? 'U-Bar' : 'Straight', totalBarsX, cutX_mm, barsX.spacingMm),
    makeBbsRow('SF-Z', 'Bottom Main Bars (Z-dir)', barsZ.diaMm, availZ_mm < ldZ_mm ? 'U-Bar' : 'Straight', totalBarsZ, cutZ_mm, barsZ.spacingMm),
    makeBbsRow('SF-D', 'Column Starter Dowels (Cl. 34.4)', colBarDia, 'L-Bar', dowelCount, dowelCut_mm),
    makeBbsRow('SF-T', 'Dowel Lateral Ties', 8, 'Stirrup', 3, tieLen_mm, 150),
  ];
  const rebarWeightKg = bbsRows.reduce((s, r) => s + r.weightKg, 0);

  // Checks list
  const checks: FoundationCheckItem[] = [
    makeCheck(
      'sf-edge-depth',
      'Detailing',
      'Minimum edge thickness >= 150 mm',
      'IS 456:2000 Cl. 34.1.2',
      150,
      rawEdgeMm,
      'mm',
      rawEdgeMm < 150 ? 'Input edge depth < 150 mm; clamped for calculation' : undefined
    ),
    makeCheck(
      'sf-sbc',
      'Geotechnical',
      'Peak gross soil pressure vs SBC',
      'IS 6403:1981',
      soilPressureSls.qMax,
      grossSbcAllow,
      'kPa'
    ),
    makeCheck(
      'sf-sett',
      'Geotechnical',
      'Total settlement vs IS 1904 limit',
      'IS 8009 (Pt 1):1976 & IS 1904',
      settlement.totalSettlement_mm,
      settlement.permissible_mm,
      'mm'
    ),
    makeFosCheck('sf-otx', 'Stability', 'Overturning FOS (X-dir)', 'IS 1904:1986', fosOtX, fosReq),
    makeFosCheck('sf-otz', 'Stability', 'Overturning FOS (Z-dir)', 'IS 1904:1986', fosOtZ, fosReq),
    makeFosCheck('sf-slide', 'Stability', 'Sliding FOS', 'IS 1904:1986', fosSlide, fosReq),
    makeCheck(
      'sf-flex-x',
      'Flexure',
      'Face flexure X (trapezoidal stress block)',
      'IS 456:2000 Cl. 38.1',
      MuX_kNm,
      flexX.MuLim_kNm,
      'kNm'
    ),
    makeCheck(
      'sf-flex-z',
      'Flexure',
      'Face flexure Z (trapezoidal stress block)',
      'IS 456:2000 Cl. 38.1',
      MuZ_kNm,
      flexZ.MuLim_kNm,
      'kNm'
    ),
    makeCheck(
      'sf-ow-x',
      'Shear',
      'One-way shear X at 1.0d (sloping trapezoid)',
      'IS 456:2000 Cl. 34.2.3.1 & 40.1',
      owX.tauV_MPa,
      Math.min(owX.tauC_MPa, owX.tauCMax_MPa),
      'MPa'
    ),
    makeCheck(
      'sf-ow-z',
      'Shear',
      'One-way shear Z at 1.0d (sloping trapezoid)',
      'IS 456:2000 Cl. 34.2.3.1 & 40.1',
      owZ.tauV_MPa,
      Math.min(owZ.tauC_MPa, owZ.tauCMax_MPa),
      'MPa'
    ),
    makeCheck(
      'sf-punch',
      'Shear',
      `Two-way punching at d/2 (d=${dPunch_mm.toFixed(0)} mm)`,
      'IS 456:2000 Cl. 31.6',
      punchingCheck.tauV_MPa,
      punchingCheck.limit_MPa,
      'MPa'
    ),
    makeCheck(
      'sf-bearing-col',
      'Flexure',
      'Column-footing bearing stress',
      'IS 456:2000 Cl. 34.4',
      bearStress_MPa,
      bearAllow_MPa,
      'MPa'
    ),
    makeCheck(
      'sf-ld-x',
      'Detailing',
      'Anchorage length X (incl. hook if needed)',
      'IS 456:2000 Cl. 26.2.1',
      ldX_mm,
      availX_mm + (availX_mm < ldX_mm ? hookBendX_mm : 0),
      'mm'
    ),
    makeCheck(
      'sf-ld-z',
      'Detailing',
      'Anchorage length Z (incl. hook if needed)',
      'IS 456:2000 Cl. 26.2.1',
      ldZ_mm,
      availZ_mm + (availZ_mm < ldZ_mm ? hookBendZ_mm : 0),
      'mm'
    ),
    makeCheck(
      'sf-cw-x',
      'Serviceability',
      'Surface crack width X (Annex F)',
      'IS 456:2000 Annex F',
      crackWidthX_mm,
      cwLimit,
      'mm'
    ),
    ...(astProvX + 1e-3 < astReqXTotal
      ? [
          makeCheck(
            'sf-ast-x',
            'Flexure',
            'Provided X steel >= required Ast (max Ø32 @ 85)',
            'IS 456:2000 Cl. 26.3.3 / 38.1',
            astReqXTotal,
            astProvX,
            'mm²'
          ),
        ]
      : []),
    ...(astProvZ + 1e-3 < astReqZTotal
      ? [
          makeCheck(
            'sf-ast-z',
            'Flexure',
            'Provided Z steel >= required Ast (max Ø32 @ 85)',
            'IS 456:2000 Cl. 26.3.3 / 38.1',
            astReqZTotal,
            astProvZ,
            'mm²'
          ),
        ]
      : []),
    makeCheck(
      'sf-cw-z',
      'Serviceability',
      'Surface crack width Z (Annex F)',
      'IS 456:2000 Annex F',
      crackWidthZ_mm,
      cwLimit,
      'mm'
    ),
  ];

  return {
    L_m: L,
    B_m: B,
    edgeDepthUsed_mm,
    totalDepthUsed_mm,
    topCollarL_m,
    topCollarB_m,
    slopeAngleXDeg,
    slopeAngleZDeg,
    frustumVol_m3,
    flatPadVol_m3,
    savingsPct,
    dXMax_mm,
    dZMax_mm,
    dCritX_mm: owX.dCrit_mm,
    dCritZ_mm: owZ.dCrit_mm,
    dPunch_mm,
    bearingCapacity,
    soilPressureSls,
    settlement,
    flexureX: {
      Mu_kNm: MuX_kNm,
      MuLim_kNm: flexX.MuLim_kNm,
      bTopFace_mm: secFaceX.bTop_mm,
      AstReq_mm2: astReqXTotal,
      xu_mm: flexX.xu_mm,
      bars: barsX,
      totalBars: totalBarsX,
      astProvided_mm2: astProvX,
    },
    flexureZ: {
      Mu_kNm: MuZ_kNm,
      MuLim_kNm: flexZ.MuLim_kNm,
      bTopFace_mm: secFaceZ.bTop_mm,
      AstReq_mm2: astReqZTotal,
      xu_mm: flexZ.xu_mm,
      bars: barsZ,
      totalBars: totalBarsZ,
      astProvided_mm2: astProvZ,
      centralBandFraction,
      centralBandBars,
    },
    oneWayShearX: {
      xCritFromFace_mm: owX.critFromFace_mm,
      dCrit_mm: owX.dCrit_mm,
      bTopAtCut_mm: owX.bTopAtCut_mm,
      shearArea_mm2: owX.shearArea_mm2,
      Vu_kN: owX.Vu_kN,
      tauV_MPa: owX.tauV_MPa,
      tauC_MPa: owX.tauC_MPa,
      tauCMax_MPa: owX.tauCMax_MPa,
      ratio: owX.ratio,
      status: owX.status,
    },
    oneWayShearZ: {
      zCritFromFace_mm: owZ.critFromFace_mm,
      dCrit_mm: owZ.dCrit_mm,
      bTopAtCut_mm: owZ.bTopAtCut_mm,
      shearArea_mm2: owZ.shearArea_mm2,
      Vu_kN: owZ.Vu_kN,
      tauV_MPa: owZ.tauV_MPa,
      tauC_MPa: owZ.tauC_MPa,
      tauCMax_MPa: owZ.tauCMax_MPa,
      ratio: owZ.ratio,
      status: owZ.status,
    },
    punchingCheck,
    crackWidthX_mm,
    crackWidthZ_mm,
    rebarWeightKg,
    checks,
    bbsRows,
    overallStatus: checks.every((c) => c.status !== 'FAIL') && !soilPressureSls.overturningUnstable ? 'PASS' : 'FAIL',
  };
}

/**
 * Optimizes a sloped / trapezoidal pad footing (plan dimensions, pedestal depth,
 * edge thickness, bar diameters, and concrete grade) until all IS 456 / IS 6403 checks PASS.
 */
export function optimizeSlopedFootingIS456(input: SlopedFootingInput): {
  input: SlopedFootingInput;
  result: SlopedFootingResult;
  changed?: boolean;
  notes?: string[];
} {
  const aspect = clamp(input.L_m / Math.max(0.5, input.B_m), 0.6, 2.0);
  const baseFck = Math.max(20, input.fck_MPa);
  const fckTiers = Array.from(new Set([baseFck, 25, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))).sort((a, b) => a - b);
  const baseDia = Math.max(input.barDiaX_mm, input.barDiaZ_mm);
  const diaTiers = Array.from(new Set([baseDia, 12, 16, 20, 25, 32].filter((d) => d >= baseDia))).sort((a, b) => a - b);
  const startB = Math.max(input.colH_mm / 1000 + 0.6, input.B_m - 0.2);

  let bestInput = input;
  let bestResult = designSlopedFootingIS456(input);
  let bestRatio = Math.max(...bestResult.checks.map((c) => c.ratio), bestResult.overallStatus === 'PASS' ? 0 : 99);
  if (bestResult.overallStatus === 'PASS') {
    return {
      input: bestInput,
      result: bestResult,
      changed: false,
      notes: ['Current sloped footing already satisfies all checks.'],
    };
  }

  for (const fck_MPa of fckTiers) {
    for (const barDia of diaTiers) {
      let B_m = Number(startB.toFixed(2));
      while (B_m <= 14.0) {
        const L_m = Number(Math.max(input.colB_mm / 1000 + 0.6, B_m * aspect).toFixed(2));
        if (L_m > 14.0) break;
        for (let totalDepth_mm = Math.max(400, input.totalDepth_mm); totalDepth_mm <= 2200; totalDepth_mm += totalDepth_mm >= 1400 ? 100 : 50) {
          let curGeoOnlyFail = false;
          const edgeCandidates = Array.from(
            new Set([
              Math.max(200, input.edgeDepth_mm),
              Math.max(250, Math.round((totalDepth_mm * 0.4) / 25) * 25),
              Math.max(300, Math.round((totalDepth_mm * 0.5) / 25) * 25),
              Math.max(350, Math.round((totalDepth_mm * 0.65) / 25) * 25),
            ])
          ).sort((a, b) => a - b);
          for (const edgeDepth_mm of edgeCandidates) {
            const trial: SlopedFootingInput = {
              ...input,
              L_m,
              B_m,
              totalDepth_mm,
              edgeDepth_mm: Math.min(totalDepth_mm - 50, edgeDepth_mm),
              fck_MPa,
              barDiaX_mm: barDia,
              barDiaZ_mm: barDia,
              cover_mm: Math.max(50, input.cover_mm),
            };
            const res = designSlopedFootingIS456(trial);
            if (res.overallStatus === 'PASS') {
              const notes: string[] = [];
              if (fck_MPa !== baseFck) notes.push(`Concrete grade: M${baseFck} → M${fck_MPa}`);
              if (barDia !== baseDia) notes.push(`Bar size: Ø${baseDia} → Ø${barDia} mm`);
              notes.push(`Sized to ${L_m.toFixed(2)}×${B_m.toFixed(2)}m, H=${totalDepth_mm}mm, h_edge=${trial.edgeDepth_mm}mm.`);
              return { input: trial, result: res, changed: true, notes };
            }
            const maxR = Math.max(...res.checks.map((c) => c.ratio));
            if (maxR < bestRatio) {
              bestRatio = maxR;
              bestInput = trial;
              bestResult = res;
            }
            const stabFail = res.checks.some((c) => c.category === 'Stability' && c.status === 'FAIL');
            const geoFail = res.checks.some((c) => (c.id === 'sf-sbc' || c.id === 'sf-sett') && c.status === 'FAIL');
            if (geoFail && !stabFail) {
              curGeoOnlyFail = true;
              break;
            }
          }
          // Check CURRENT trial's geo failure (NOT stale bestResult!)
          if (curGeoOnlyFail && totalDepth_mm >= 650) break;
        }
        B_m = Number((B_m + (B_m < 6 ? 0.2 : 0.4)).toFixed(2));
      }
    }
  }
  const failing = bestResult.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    input: bestInput,
    result: bestResult,
    changed: bestInput !== input,
    notes: [
      `No passing sloped footing found within 14m×14m, H≤2200mm, M60, Ø32.`,
      `Remaining failing checks: ${failing.join('; ') || 'see check table'}.`,
      `Remediation: deepen Df_m, increase pedestal/plan area, or switch to Raft/Pile Foundation.`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 4. CANTILEVER RETAINING WALL DESIGNER — IS 14458 (PT 1 & 2):1998 + IS 1893 PT 3
// ---------------------------------------------------------------------------

export interface RetainingWallInput {
  stemHeight_m: number;
  stemTopThk_mm: number;
  stemBotThk_mm: number;
  baseWidth_m: number;
  toeProj_m: number;
  baseThk_mm: number;
  shearKeyDepth_mm?: number;
  shearKeyThk_mm?: number;
  backfillGamma: number;        // kN/m^3
  backfillPhiDeg: number;       // degrees
  backfillCohesion?: number;    // kPa
  backfillSlopeDeg?: number;    // degrees
  surcharge_kPa?: number;       // kPa
  gwtAboveBase_m?: number;      // height above bottom of base slab (m)
  seismicKh?: number;           // horizontal seismic coefficient alpha_h
  seismicKv?: number;           // vertical seismic coefficient alpha_v
  foundationSoil: SoilProfileParams;
  fck_MPa: number;
  fy_MPa: number;
  coverEarth_mm?: number;       // default 50 mm
  coverExposed_mm?: number;     // default 40 mm
  wallLength_m?: number;        // default 1.0 m
  wallFrictionDeg?: number;     // optional Coulomb/M-O delta (0 = Rankine)
  includePassiveFront?: boolean;
  gammaConc_kNm3?: number;
  backfillSatGamma?: number;
  exposureCondition?: ExposureCondition;
}

export interface RetainingWallMemberDesign {
  Mu_kNmpm: number;
  MuLim_kNmpm: number;
  Vu_kNpm: number;
  d_mm: number;
  astReq_mm2pm: number;
  bars: BarSpacingSpec;
  tauV_MPa: number;
  tauC_MPa: number;
  tauCMax_MPa: number;
  crackWidth_mm?: number;
}

export interface RetainingWallResult {
  geometry: {
    stemHeight_m: number;
    H_total_m: number;
    H_prime_m: number;
    baseWidth_m: number;
    toeProj_m: number;
    heelProj_m: number;
    stemTopThk_mm: number;
    stemBotThk_mm: number;
    baseThk_mm: number;
    shearKeyDepth_mm: number;
    shearKeyThk_mm: number;
    wallLength_m: number;
  };
  earthPressure: {
    method: 'Rankine' | 'Coulomb';
    Ka: number;
    Kp: number;
    Kae: number;
    deltaKae: number;
    PaStatic_kNpm: number;
    PqStatic_kNpm: number;
    PwWater_kNpm: number;
    PaDynamicSoil_kNpm: number;
    PaDynamicSurcharge_kNpm: number;
    PpKeyFactored_kNpm: number;
    centroidDynamic_m: number;
  };
  stability: {
    static: {
      totalVertical_kNpm: number;
      totalHorizontal_kNpm: number;
      Mres_kNmpm: number;
      Mot_kNmpm: number;
      fosOverturning: number;
      fosSliding: number;
      xBar_m: number;
      eccentricity_m: number;
      qToe_kPa: number;
      qHeel_kPa: number;
      qMax_kPa: number;
      isPartialContact: boolean;
    };
    seismic?: {
      totalVertical_kNpm: number;
      totalHorizontal_kNpm: number;
      Mres_kNmpm: number;
      Mot_kNmpm: number;
      fosOverturning: number;
      fosSliding: number;
      xBar_m: number;
      eccentricity_m: number;
      qToe_kPa: number;
      qHeel_kPa: number;
      qMax_kPa: number;
      isPartialContact: boolean;
    };
    bearingCapacity: BearingCapacityResult;
  };
  design: {
    stemBase: RetainingWallMemberDesign;
    stemMid: RetainingWallMemberDesign;
    toeSlab: RetainingWallMemberDesign;
    heelSlab: RetainingWallMemberDesign;
    shearKey?: RetainingWallMemberDesign;
    distSteelAstReq_mm2pm: number;
    distBars: BarSpacingSpec;
  };
  quantities: {
    concreteVolPerM_m3: number;
    totalConcreteVol_m3: number;
    rebarWeightPerM_kg: number;
    totalRebarWeight_kg: number;
  };
  bbsRows: BbsRow[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
}

/** Compute Rankine/Coulomb active coefficient Ka and Mononobe-Okabe dynamic Kae */
function computeEarthPressureCoeffs(
  phiDeg: number,
  betaDeg: number,
  deltaDeg: number,
  kh: number,
  kv: number
): { method: 'Rankine' | 'Coulomb'; Ka: number; Kae: number; deltaKae: number } {
  const phi = degToRad(clamp(phiDeg, 1, 50));
  const beta = degToRad(clamp(betaDeg, 0, Math.min(35, phiDeg - 0.5)));
  const delta = degToRad(clamp(deltaDeg, 0, Math.min(phiDeg * 0.75, 30)));
  const method: 'Rankine' | 'Coulomb' = delta > 1e-4 ? 'Coulomb' : 'Rankine';

  let Ka: number;
  if (method === 'Rankine') {
    const cosB = Math.cos(beta);
    const cosP = Math.cos(phi);
    const root = Math.sqrt(Math.max(0, cosB * cosB - cosP * cosP));
    Ka = cosB * ((cosB - root) / Math.max(1e-6, cosB + root));
  } else {
    const num = Math.cos(phi) * Math.cos(phi);
    const radTerm = Math.max(
      0,
      (Math.sin(phi + delta) * Math.sin(phi - beta)) /
        Math.max(1e-6, Math.cos(delta) * Math.cos(beta))
    );
    const den = Math.cos(delta) * Math.pow(1 + Math.sqrt(radTerm), 2);
    Ka = num / Math.max(1e-6, den);
  }

  let Kae = Ka;
  if (kh > 1e-6) {
    const psi = Math.atan(kh / Math.max(0.2, 1 - kv));
    const effAngle = Math.max(0.01, phi - beta - psi);
    const cosPhiPsi = Math.cos(phi - psi);
    const cosPsi = Math.cos(psi);
    const cosDelPsi = Math.max(0.1, Math.cos(delta + psi));
    const num = cosPhiPsi * cosPhiPsi;
    const rad = Math.max(
      0,
      (Math.sin(phi + delta) * Math.sin(effAngle)) /
        Math.max(1e-6, cosDelPsi * Math.cos(beta))
    );
    const den = cosPsi * cosDelPsi * Math.pow(1 + Math.sqrt(rad), 2);
    Kae = Math.max(Ka, num / Math.max(1e-6, den));
  }

  return { method, Ka: clamp(Ka, 0.05, 1.5), Kae: clamp(Kae, 0.05, 2.5), deltaKae: Math.max(0, Kae - Ka) };
}

/**
 * Designs a cantilever retaining wall per IS 14458 (Part 1 & 2):1998, IS 1893 (Part 3)
 * Mononobe-Okabe dynamic earth pressure, IS 6403 bearing capacity, and IS 456:2000 LSM.
 */
export function designRetainingWallIS14458(input: RetainingWallInput): RetainingWallResult {
  const stemH = Math.max(0.8, input.stemHeight_m);
  const stemTopMm = Math.max(150, input.stemTopThk_mm);
  const stemBotMm = Math.max(stemTopMm, input.stemBotThk_mm);
  const baseW = Math.max(0.8, input.baseWidth_m);
  const stemBotM = stemBotMm / 1000;
  const stemTopM = stemTopMm / 1000;
  const toeProj = clamp(input.toeProj_m, 0, Math.max(0, baseW - stemBotM));
  const heelProj = Math.max(0, baseW - toeProj - stemBotM);
  const baseThkMm = Math.max(200, input.baseThk_mm);
  const baseThkM = baseThkMm / 1000;
  const keyDepthMm = Math.max(0, input.shearKeyDepth_mm ?? 0);
  const keyDepthM = keyDepthMm / 1000;
  const keyThkMm = keyDepthMm > 0 ? Math.max(200, input.shearKeyThk_mm ?? stemBotMm) : 0;
  const keyThkM = keyThkMm / 1000;

  const wallLengthM = Math.max(0.1, input.wallLength_m ?? 1.0);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const gammaBack = Math.max(10, input.backfillGamma);
  const gammaBackSat = Math.max(gammaBack, input.backfillSatGamma ?? gammaBack + 2.0);
  const gammaBackSub = Math.max(1.0, gammaBackSat - WATER_UNIT_WEIGHT_KN_M3);
  const phiBack = clamp(input.backfillPhiDeg, 1, 50);
  const cBack = Math.max(0, input.backfillCohesion ?? 0);
  const betaDeg = clamp(input.backfillSlopeDeg ?? 0, 0, Math.min(35, phiBack - 0.5));
  const deltaDeg = clamp(input.wallFrictionDeg ?? 0, 0, Math.min(phiBack * 0.75, 30));
  const qSurch = Math.max(0, input.surcharge_kPa ?? 0);
  const H_total = stemH + baseThkM;
  const hRise = heelProj * Math.tan(degToRad(betaDeg));
  const H_prime = H_total + hRise;
  const hw = clamp(input.gwtAboveBase_m ?? 0, 0, H_total);

  const kh = Math.max(0, input.seismicKh ?? 0);
  const kv = Math.max(0, input.seismicKv ?? 0);
  const hasSeismic = kh > 1e-6;

  const fck = Math.max(15, input.fck_MPa);
  const fy = Math.max(250, input.fy_MPa);
  const coverEarth = Math.max(40, input.coverEarth_mm ?? 50);
  const coverExp = Math.max(30, input.coverExposed_mm ?? 40);
  const exposure: ExposureCondition = input.exposureCondition ?? 'Moderate';

  // Active & passive earth pressure coefficients
  const ep = computeEarthPressureCoeffs(phiBack, betaDeg, deltaDeg, kh, kv);
  const phiFdnRad = degToRad(clamp(input.foundationSoil.phiDeg, 0, 50));
  const Kp = Math.pow(Math.tan(Math.PI / 4 + phiFdnRad / 2), 2);
  const sqrtKa = Math.sqrt(ep.Ka);
  const sqrtKp = Math.sqrt(Kp);
  const paInclRad = degToRad(deltaDeg > 0 ? deltaDeg : betaDeg);

  // Integrate static active soil thrust on virtual plane (depth y = 0 at top -> H_prime at base soffit)
  const integrateActive = (yMax: number) => {
    const nSeg = 40;
    const dy = yMax / nSeg;
    let force = 0;
    let moment = 0; // about y = yMax
    const zWaterTop = Math.max(0, H_prime - hw);
    for (let i = 0; i < nSeg; i++) {
      const y = (i + 0.5) * dy;
      const sigmaV =
        y <= zWaterTop
          ? y * gammaBack
          : zWaterTop * gammaBack + (y - zWaterTop) * gammaBackSub;
      // Include surcharge inside Rankine cohesive formula so tension crack depth accounts for surcharge
      const pa = Math.max(0, ep.Ka * (sigmaV + (cBack > 0 ? qSurch : 0)) - 2 * cBack * sqrtKa);
      const df = pa * dy;
      force += df;
      moment += df * (yMax - y);
    }
    return { force, moment };
  };

  const actFull = integrateActive(H_prime);
  const PaStatic_total = actFull.force;
  const PaStatic_h = PaStatic_total * Math.cos(paInclRad);
  const PaStatic_v = PaStatic_total * Math.sin(paInclRad);
  const MaStatic_h = actFull.moment * Math.cos(paInclRad);

  const PqStatic_total = cBack > 0 ? 0 : ep.Ka * qSurch * H_prime;
  const PqStatic_h = PqStatic_total * Math.cos(paInclRad);
  const PqStatic_v = PqStatic_total * Math.sin(paInclRad);
  const MqStatic_h = PqStatic_h * (H_prime / 2);

  // Hydrostatic water pressure
  const PwWater = 0.5 * WATER_UNIT_WEIGHT_KN_M3 * hw * hw;
  const MwWater = PwWater * (hw / 3);
  const upliftForce = WATER_UNIT_WEIGHT_KN_M3 * hw * baseW;
  const upliftMoment = upliftForce * (baseW / 2);

  // Dynamic seismic increment (IS 1893 Pt 3: soil increment at 0.5 H', surcharge at 0.66 H')
  const gammaEffBack =
    hw > 0
      ? ((H_prime - hw) * gammaBack + hw * gammaBackSub) / Math.max(0.1, H_prime)
      : gammaBack;
  const epPlus = computeEarthPressureCoeffs(phiBack, betaDeg, deltaDeg, kh, -kv);
  const epMinus = computeEarthPressureCoeffs(phiBack, betaDeg, deltaDeg, kh, kv);
  const soilDynMinus = 0.5 * gammaEffBack * H_prime * H_prime * (1 - kv) * epMinus.deltaKae;
  const soilDynPlus = 0.5 * gammaEffBack * H_prime * H_prime * (1 + kv) * epPlus.deltaKae;
  const PaDynamicSoil = Math.max(soilDynMinus, soilDynPlus);
  const govDeltaKae = soilDynMinus >= soilDynPlus ? epMinus.deltaKae : epPlus.deltaKae;
  const govKvFactor = soilDynMinus >= soilDynPlus ? 1 - kv : 1 + kv;
  const PaDynamicSurcharge = qSurch * H_prime * govKvFactor * govDeltaKae;
  const centroidDynamic_m = 0.5 * H_prime;
  const centroidDynQ_m = 0.66 * H_prime;

  // Conservative factored passive resistance (shear key + optional toe front soil)
  const gammaFdn = Math.max(10, input.foundationSoil.gamma_kNm3);
  const cFdn = Math.max(0, input.foundationSoil.c_kPa);
  const passiveFactor = 0.5; // IS 14458 Pt 1 conservative partial mobilization factor
  const PpKeyRaw =
    keyDepthM > 0
      ? 0.5 * gammaFdn * Kp * ((baseThkM + keyDepthM) * (baseThkM + keyDepthM) - baseThkM * baseThkM) +
        2 * cFdn * sqrtKp * keyDepthM
      : 0;
  const PpFrontRaw = input.includePassiveFront
    ? 0.5 * gammaFdn * Kp * baseThkM * baseThkM + 2 * cFdn * sqrtKp * baseThkM
    : 0;
  const PpKeyFactored = passiveFactor * PpKeyRaw;
  const PpTotalFactored = passiveFactor * (PpKeyRaw + PpFrontRaw);

  // Gravity components & restoring moments about toe (x = 0)
  const wBase = baseW * baseThkM * gammaConc;
  const mBase = wBase * (baseW / 2);

  const wStemRect = stemTopM * stemH * gammaConc;
  const mStemRect = wStemRect * (toeProj + stemTopM / 2);
  const yStemRect = baseThkM + stemH / 2;

  const batterM = Math.max(0, stemBotM - stemTopM);
  const wStemTri = 0.5 * batterM * stemH * gammaConc;
  const mStemTri = wStemTri * (toeProj + stemTopM + batterM / 3);
  const yStemTri = baseThkM + stemH / 3;

  const wKey = keyDepthM * keyThkM * gammaConc;
  const keyX = toeProj + stemBotM / 2;
  const mKey = wKey * keyX;

  const wConc = wBase + wStemRect + wStemTri + wKey;
  const mConc = mBase + mStemRect + mStemTri + mKey;
  const yConcCentroid =
    (wBase * (baseThkM / 2) + wStemRect * yStemRect + wStemTri * yStemTri - wKey * (keyDepthM / 2)) /
    Math.max(1e-6, wConc);

  // Soil over heel (total saturated weight paired with base hydrostatic uplift below)
  const hDryHeel = Math.max(0, stemH - Math.max(0, hw - baseThkM));
  const hSubHeel = Math.max(0, Math.min(stemH, hw - baseThkM));
  const wSoilHeel = heelProj * (hDryHeel * gammaBack + hSubHeel * gammaBackSat);
  const mSoilHeel = wSoilHeel * (toeProj + stemBotM + heelProj / 2);

  const wSlopeWedge = 0.5 * heelProj * hRise * gammaBack;
  const mSlopeWedge = wSlopeWedge * (toeProj + stemBotM + (2 / 3) * heelProj);

  const gammaBatterAvg = (hDryHeel * gammaBack + hSubHeel * gammaBackSat) / Math.max(0.1, stemH);
  const wBatterSoil = 0.5 * batterM * stemH * gammaBatterAvg;
  const mBatterSoil = wBatterSoil * (toeProj + stemTopM + (2 / 3) * batterM);

  const wSurchHeel = qSurch * heelProj;
  const mSurchHeel = wSurchHeel * (toeProj + stemBotM + heelProj / 2);

  const wVertStatic = wConc + wSoilHeel + wSlopeWedge + wBatterSoil + wSurchHeel + PaStatic_v + PqStatic_v - upliftForce;
  const mResStatic =
    mConc +
    mSoilHeel +
    mSlopeWedge +
    mBatterSoil +
    mSurchHeel +
    (PaStatic_v + PqStatic_v) * baseW -
    upliftMoment;
  const hStatic = PaStatic_h + PqStatic_h + PwWater;
  const mOtStatic = MaStatic_h + MqStatic_h + MwWater;

  const mu =
    input.foundationSoil.frictionCoeff ??
    clamp(Math.tan(degToRad(input.foundationSoil.phiDeg * (2 / 3))), 0.3, 0.65);
  const ca = (input.foundationSoil.adhesionFactor ?? 0.5) * cFdn;

  const evalPressureAndFos = (N_eff: number, H_drv: number, Mres: number, Mot: number) => {
    const fosOt = H_drv > 1e-6 && Mot > 1e-6 ? Mres / Mot : 99.9;
    const contactWEst = N_eff > 1e-6 ? Math.min(baseW, Math.max(0.1, 3 * ((Mres - Mot) / N_eff))) : 0;
    const resistSlide = mu * Math.max(0, N_eff) + ca * contactWEst + PpTotalFactored;
    const fosSlide = H_drv > 1e-6 ? resistSlide / H_drv : 99.9;

    const xBar = N_eff > 1e-6 ? (Mres - Mot) / N_eff : 0;
    const e = baseW / 2 - xBar;
    let qToe = 0;
    let qHeel = 0;
    let isPartial = false;
    if (N_eff <= 1e-6 || xBar <= 0) {
      isPartial = true;
      qToe = 0;
      qHeel = 0;
    } else if (Math.abs(e) <= baseW / 6 + 1e-6) {
      qToe = (N_eff / baseW) * (1 + (6 * e) / baseW);
      qHeel = (N_eff / baseW) * (1 - (6 * e) / baseW);
      isPartial = false;
    } else if (e > baseW / 6) {
      isPartial = true;
      qToe = (2 * N_eff) / Math.max(0.05, 3 * xBar);
      qHeel = 0;
    } else {
      isPartial = true;
      qHeel = (2 * N_eff) / Math.max(0.05, 3 * (baseW - xBar));
      qToe = 0;
    }
    return {
      totalVertical_kNpm: N_eff,
      totalHorizontal_kNpm: H_drv,
      Mres_kNmpm: Mres,
      Mot_kNmpm: Mot,
      fosOverturning: fosOt,
      fosSliding: fosSlide,
      xBar_m: xBar,
      eccentricity_m: e,
      qToe_kPa: qToe,
      qHeel_kPa: qHeel,
      qMax_kPa: Math.max(qToe, qHeel),
      isPartialContact: isPartial,
    };
  };

  const stabStatic = evalPressureAndFos(wVertStatic, hStatic, mResStatic, mOtStatic);

  // Seismic stability (if kh > 0)
  let stabSeismic: RetainingWallResult['stability']['seismic'];
  if (hasSeismic) {
    const hWallInertia = wConc * kh;
    const mWallInertia = hWallInertia * Math.max(0.2, yConcCentroid);
    const wSeisMass = wConc + wSoilHeel + wSlopeWedge + wBatterSoil;
    const mSeisMass = mConc + mSoilHeel + mSlopeWedge + mBatterSoil;
    const wVertSeis = Math.max(0, wVertStatic - wSeisMass * kv);
    const mResSeis = Math.max(0, mResStatic - mSeisMass * kv);
    const hSeis = hStatic + PaDynamicSoil + PaDynamicSurcharge + hWallInertia;
    const mOtSeis =
      mOtStatic +
      PaDynamicSoil * centroidDynamic_m +
      PaDynamicSurcharge * centroidDynQ_m +
      mWallInertia;
    stabSeismic = evalPressureAndFos(wVertSeis, hSeis, mResSeis, mOtSeis);
  }

  // IS 6403 bearing capacity check (width = effective base width B, Df = baseThkM)
  const fdnInclDeg =
    stabStatic.totalVertical_kNpm > 1e-6
      ? radToDeg(Math.atan(stabStatic.totalHorizontal_kNpm / stabStatic.totalVertical_kNpm))
      : 0;
  const bearingCapacity = computeIS6403BearingCapacity(
    input.foundationSoil,
    baseW,
    Math.max(baseW * 10, wallLengthM),
    baseThkM,
    fdnInclDeg
  );
  const sbcStaticAllow = bearingCapacity.qAllowableUsed + bearingCapacity.overburdenQ_kPa;
  const sbcSeismicAllow = 1.25 * bearingCapacity.qAllowableUsed + bearingCapacity.overburdenQ_kPa;

  // --- STRUCTURAL DESIGN (IS 456:2000 LSM) ---
  // Helper: lateral earth + water + surcharge force/moment on stem down to depth z from top of stem
  const stemDemandAt = (z_m: number) => {
    const zWaterTop = Math.max(0, stemH - Math.max(0, hw - baseThkM));
    const nSeg = 32;
    const dz = z_m / nSeg;
    let vStatic = 0;
    let mStatic = 0;
    for (let i = 0; i < nSeg; i++) {
      const y = (i + 0.5) * dz;
      const sigV =
        qSurch +
        (y <= zWaterTop ? y * gammaBack : zWaterTop * gammaBack + (y - zWaterTop) * gammaBackSub);
      const pa = Math.max(0, ep.Ka * sigV - 2 * cBack * sqrtKa);
      const pw = y > zWaterTop ? WATER_UNIT_WEIGHT_KN_M3 * (y - zWaterTop) : 0;
      const df = (pa * Math.cos(paInclRad) + pw) * dz;
      vStatic += df;
      mStatic += df * (z_m - y);
    }
    let vSeis = vStatic;
    let mSeis = mStatic;
    if (hasSeismic) {
      const zFrac = z_m / Math.max(0.1, H_prime);
      const dynSoil = 0.5 * gammaEffBack * z_m * z_m * govKvFactor * govDeltaKae;
      const dynQ = qSurch * z_m * govKvFactor * govDeltaKae;
      const dynStem = (0.5 * (stemTopM + (stemTopM + batterM * zFrac)) * z_m * gammaConc) * kh;
      vSeis += dynSoil + dynQ + dynStem;
      mSeis += dynSoil * (0.5 * z_m) + dynQ * (0.66 * z_m) + dynStem * (0.45 * z_m);
    }
    return {
      Mu_kNmpm: Math.max(1.5 * mStatic, hasSeismic ? 1.2 * mSeis : 0),
      Vu_kNpm: Math.max(1.5 * vStatic, hasSeismic ? 1.2 * vSeis : 0),
      Msls_kNmpm: mStatic,
    };
  };

  const designMember = (
    D_mm: number,
    cover: number,
    Mu: number,
    Vu: number,
    Msls: number,
    prefDia: number
  ): RetainingWallMemberDesign => {
    const dEst_mm = Math.max(60, D_mm - cover - prefDia / 2);
    const flexEst = solveIS456Flexure(Mu, 1000, dEst_mm, fck, fy);
    const minAst = getIS456MinSteelRatio(fy) * 1000 * D_mm;
    const astReqEst = Math.max(minAst, flexEst.AstReq_mm2);
    const bars = selectBarSpacing(astReqEst, dEst_mm, prefDia, 85, 300);
    // Recompute effective depth using the actual selected bar diameter
    const d_mm = Math.max(60, D_mm - cover - bars.diaMm / 2);
    const flex = solveIS456Flexure(Mu, 1000, d_mm, fck, fy);
    const astReq = Math.max(minAst, flex.AstReq_mm2);
    const ptPct = (100 * bars.astProvided_mm2pm) / (1000 * d_mm);
    const tauC_MPa = getIS456SlabShearFactor(D_mm) * getIS456TauC(fck, ptPct);
    const tauCMax_MPa = getIS456TauCMax(fck);
    const tauV_MPa = (Vu * 1000) / (1000 * d_mm);
    const crackWidth_mm = computeIS456CrackWidth(
      Msls,
      D_mm,
      d_mm,
      cover,
      bars.diaMm,
      bars.spacingMm,
      bars.astProvided_mm2pm,
      fck
    );
    return {
      Mu_kNmpm: Mu,
      MuLim_kNmpm: flex.MuLim_kNm,
      Vu_kNpm: Vu,
      d_mm,
      astReq_mm2pm: astReq,
      bars,
      tauV_MPa,
      tauC_MPa,
      tauCMax_MPa,
      crackWidth_mm,
    };
  };

  // Stem base (shear checked at d above base slab)
  const dStemBaseEst = Math.max(100, stemBotMm - coverEarth - 8);
  const stemBaseDem = stemDemandAt(stemH);
  const stemBaseShearDem = stemDemandAt(Math.max(0.1, stemH - dStemBaseEst / 1000));
  const stemBase = designMember(
    stemBotMm,
    coverEarth,
    stemBaseDem.Mu_kNmpm,
    stemBaseShearDem.Vu_kNpm,
    stemBaseDem.Msls_kNmpm,
    16
  );

  // Stem mid-height (curtailment check)
  const stemMidMm = 0.5 * (stemTopMm + stemBotMm);
  const stemMidDem = stemDemandAt(stemH * 0.5);
  const stemMid = designMember(
    stemMidMm,
    coverEarth,
    stemMidDem.Mu_kNmpm,
    stemMidDem.Vu_kNpm,
    stemMidDem.Msls_kNmpm,
    12
  );

  // Toe slab (net upward soil pressure under toe, bottom tension)
  const govStab =
    stabSeismic && stabSeismic.qMax_kPa > stabStatic.qMax_kPa ? stabSeismic : stabStatic;
  const qAtX = (x: number): number => {
    if (govStab.isPartialContact) {
      if (govStab.eccentricity_m > baseW / 6 && govStab.xBar_m > 0) {
        const contact = Math.max(0.05, 3 * govStab.xBar_m);
        return x >= contact ? 0 : Math.max(0, govStab.qToe_kPa * (1 - x / contact));
      }
      if (govStab.eccentricity_m < -baseW / 6 && govStab.xBar_m < baseW) {
        const contact = Math.max(0.05, 3 * (baseW - govStab.xBar_m));
        const xStart = baseW - contact;
        return x <= xStart ? 0 : Math.max(0, govStab.qHeel_kPa * ((x - xStart) / contact));
      }
      return 0;
    }
    const q = govStab.qToe_kPa + ((govStab.qHeel_kPa - govStab.qToe_kPa) * x) / baseW;
    return Math.max(0, q);
  };
  const baseFactor = govStab === stabSeismic ? 1.2 : 1.5;
  const dBaseEst = Math.max(100, baseThkMm - coverEarth - 8);
  const swBaseKPa = baseThkM * gammaConc;

  const uBaseKPa = WATER_UNIT_WEIGHT_KN_M3 * hw;
  const evalToe = () => {
    if (toeProj <= 0.05) return { Mu: 0, Vu: 0, Msls: 0 };
    const q0 = qAtX(0) + uBaseKPa;
    const qFace = qAtX(toeProj) + uBaseKPa;
    const mUp = toeProj * toeProj * ((2 * q0 + qFace) / 6);
    const pDown = swBaseKPa * toeProj;
    const mDown = pDown * (toeProj / 2);
    const Msls = Math.max(0, mUp - mDown);
    const xCrit = Math.max(0, toeProj - dBaseEst / 1000);
    const qCrit = qAtX(xCrit) + uBaseKPa;
    const vCrit = Math.max(0, 0.5 * (q0 + qCrit) * xCrit - swBaseKPa * xCrit);
    return {
      Mu: Math.max(0, baseFactor * (mUp - mDown)),
      Vu: Math.max(0, baseFactor * vCrit),
      Msls,
    };
  };
  const toeDem = evalToe();
  const toeSlab = designMember(baseThkMm, coverEarth, toeDem.Mu, toeDem.Vu, toeDem.Msls, 12);

  // Heel slab (net downward load over heel, TOP tension!)
  const evalHeel = () => {
    if (heelProj <= 0.05) return { Mu: 0, Vu: 0, Msls: 0 };
    const qHeelFace = qAtX(toeProj + stemBotM) + uBaseKPa;
    const qHeelEnd = qAtX(baseW) + uBaseKPa;
    const downUni =
      swBaseKPa +
      hDryHeel * gammaBack +
      hSubHeel * gammaBackSat +
      qSurch;
    const slopeLoadHeel = 0.5 * heelProj * hRise * gammaBack;
    const mDown = Math.max(0, downUni) * (heelProj * heelProj / 2) + slopeLoadHeel * ((2 / 3) * heelProj);
    const mUp = heelProj * heelProj * ((qHeelFace + 2 * qHeelEnd) / 6);
    const Msls = Math.max(0, mDown - mUp);
    const Mu = Math.max(0, 1.5 * mDown - 0.9 * mUp);
    // IS 456 Cl. 34.2.4 / IS 14458: heel 1-way shear critical section is at the stem face (tension on top)
    const xCrit = heelProj;
    const qCrit = qAtX(baseW - xCrit) + uBaseKPa;
    const vDown = Math.max(0, downUni) * xCrit + 0.5 * (xCrit / heelProj) * slopeLoadHeel;
    const vUp = 0.5 * (qCrit + qHeelEnd) * xCrit;
    const Vu = Math.max(0, 1.5 * vDown - 0.9 * vUp);
    return { Mu, Vu, Msls };
  };
  const heelDem = evalHeel();
  const heelSlab = designMember(baseThkMm, coverEarth, heelDem.Mu, heelDem.Vu, heelDem.Msls, 12);

  // Optional shear key design (bending & shear at base soffit)
  let shearKeyDesign: RetainingWallMemberDesign | undefined;
  if (keyDepthMm > 0 && keyThkMm > 0) {
    const vuKey = 1.5 * PpKeyFactored;
    const muKey = vuKey * (keyDepthM / 2);
    shearKeyDesign = designMember(keyThkMm, coverEarth, muKey, vuKey, PpKeyFactored * (keyDepthM / 2), 12);
  }

  // Distribution / temperature steel (0.12% HYSD / 0.15% mild per IS 456 Cl. 26.5.2.1)
  const distRatio = getIS456MinSteelRatio(fy);
  const distSteelAstReq = distRatio * 1000 * Math.max(stemTopMm, stemMidMm);
  const distBars = selectBarSpacing(distSteelAstReq, Math.max(100, stemMidMm - coverExp - 5), 10, 100, 300);

  // Development length of stem main bars into base slab
  const ldStem = getIS456DevelopmentLength(stemBase.bars.diaMm, fy, fck);
  const availStemAnc = baseThkMm - coverEarth + Math.max(300, 16 * stemBase.bars.diaMm);

  // Quantities & IS 2502 BBS rows scaled by wallLength_m
  const concreteVolPerM_m3 = wConc / gammaConc;
  const totalConcreteVol_m3 = concreteVolPerM_m3 * wallLengthM;

  const bbsRows: BbsRow[] = [];
  const cntStemMain = Math.max(2, Math.ceil((wallLengthM * 1000) / stemBase.bars.spacingMm + 1));
  const stemCutMm = stemH * 1000 + baseThkMm - coverEarth - coverExp + Math.max(300, Math.round(ldStem * 0.5));
  bbsRows.push(makeBbsRow('RW-SM', 'Stem Earth-Face Main Vertical', stemBase.bars.diaMm, 'L-Bar', cntStemMain, stemCutMm, stemBase.bars.spacingMm));

  const cntStemDist = Math.max(2, Math.ceil((stemH * 1000) / distBars.spacingMm + 1));
  bbsRows.push(makeBbsRow('RW-SD', 'Stem Horizontal Distribution (both faces)', distBars.diaMm, 'Straight', 2 * cntStemDist, wallLengthM * 1000, distBars.spacingMm));

  const cntStemOuter = Math.max(2, Math.ceil((wallLengthM * 1000) / distBars.spacingMm + 1));
  bbsRows.push(makeBbsRow('RW-SO', 'Stem Exposed-Face Vertical (temp.)', distBars.diaMm, 'Straight', cntStemOuter, stemH * 1000 + 300, distBars.spacingMm));

  const cntToe = Math.max(2, Math.ceil((wallLengthM * 1000) / toeSlab.bars.spacingMm + 1));
  const toeCutMm = (toeProj + stemBotM) * 1000 + Math.round(ldStem * 0.5) + baseThkMm - 2 * coverEarth;
  bbsRows.push(makeBbsRow('RW-TM', 'Toe Slab Bottom Main Bars', toeSlab.bars.diaMm, 'L-Bar', cntToe, toeCutMm, toeSlab.bars.spacingMm));

  const cntHeel = Math.max(2, Math.ceil((wallLengthM * 1000) / heelSlab.bars.spacingMm + 1));
  const heelCutMm = (heelProj + stemBotM) * 1000 + Math.round(ldStem * 0.5) + baseThkMm - 2 * coverEarth;
  bbsRows.push(makeBbsRow('RW-HM', 'Heel Slab Top Main Bars', heelSlab.bars.diaMm, 'L-Bar', cntHeel, heelCutMm, heelSlab.bars.spacingMm));

  const cntBaseDist = Math.max(2, Math.ceil((baseW * 1000) / distBars.spacingMm + 1));
  bbsRows.push(makeBbsRow('RW-BD', 'Base Slab Longitudinal Distribution', distBars.diaMm, 'Straight', 2 * cntBaseDist, wallLengthM * 1000, distBars.spacingMm));

  if (shearKeyDesign && keyDepthMm > 0) {
    const cntKey = Math.max(2, Math.ceil((wallLengthM * 1000) / shearKeyDesign.bars.spacingMm + 1));
    const keyCutMm = 2 * (keyDepthMm + baseThkMm - coverEarth) + Math.max(150, keyThkMm - 2 * coverEarth);
    bbsRows.push(makeBbsRow('RW-SK', 'Shear Key U-Bars', shearKeyDesign.bars.diaMm, 'U-Bar', cntKey, keyCutMm, shearKeyDesign.bars.spacingMm));
  }

  const totalRebarWeight_kg = bbsRows.reduce((s, r) => s + r.weightKg, 0);
  const rebarWeightPerM_kg = totalRebarWeight_kg / wallLengthM;

  // IS-code checks
  const cwLimit = getCrackWidthLimit(exposure);
  const checks: FoundationCheckItem[] = [
    makeFosCheck('rw-ot-stat', 'Stability', 'Static overturning FOS', 'IS 14458 (Pt 1):1998', stabStatic.fosOverturning, 1.5),
    makeFosCheck('rw-sl-stat', 'Stability', 'Static sliding FOS', 'IS 14458 (Pt 1):1998', stabStatic.fosSliding, 1.5),
    makeCheck('rw-sbc-stat', 'Geotechnical', 'Static toe/max pressure vs SBC', 'IS 6403:1981', stabStatic.qMax_kPa, sbcStaticAllow, 'kPa'),
    makeWarnCheck('rw-kern-stat', 'Stability', 'Static eccentricity inside middle-third (e <= B/6)', 'IS 14458 (Pt 1):1998', Math.abs(stabStatic.eccentricity_m), baseW / 6, 'm'),
    makeCheck('rw-stem-flex', 'Flexure', 'Stem base flexure vs Mu,lim', 'IS 456:2000 Cl. 38.1', stemBase.Mu_kNmpm, stemBase.MuLim_kNmpm, 'kNm/m'),
    makeCheck('rw-stem-shear', 'Shear', 'Stem base one-way shear', 'IS 456:2000 Cl. 40.1', stemBase.tauV_MPa, Math.min(stemBase.tauC_MPa, stemBase.tauCMax_MPa), 'MPa'),
    makeCheck('rw-stem-cw', 'Serviceability', 'Stem earth-face crack width', 'IS 456:2000 Annex F', stemBase.crackWidth_mm ?? 0, cwLimit, 'mm'),
    makeCheck('rw-stem-ld', 'Detailing', 'Stem bar anchorage into base', 'IS 456:2000 Cl. 26.2.1', ldStem, availStemAnc, 'mm'),
    makeCheck('rw-stem-mid', 'Flexure', 'Stem mid-height flexure', 'IS 456:2000 Cl. 38.1', stemMid.Mu_kNmpm, stemMid.MuLim_kNmpm, 'kNm/m'),
    makeCheck('rw-toe-flex', 'Flexure', 'Toe slab flexure', 'IS 456:2000 Cl. 38.1', toeSlab.Mu_kNmpm, toeSlab.MuLim_kNmpm, 'kNm/m'),
    makeCheck('rw-toe-shear', 'Shear', 'Toe slab one-way shear', 'IS 456:2000 Cl. 40.1', toeSlab.tauV_MPa, Math.min(toeSlab.tauC_MPa, toeSlab.tauCMax_MPa), 'MPa'),
    makeCheck('rw-heel-flex', 'Flexure', 'Heel slab flexure (top tension)', 'IS 456:2000 Cl. 38.1', heelSlab.Mu_kNmpm, heelSlab.MuLim_kNmpm, 'kNm/m'),
    makeCheck('rw-heel-shear', 'Shear', 'Heel slab one-way shear', 'IS 456:2000 Cl. 40.1', heelSlab.tauV_MPa, Math.min(heelSlab.tauC_MPa, heelSlab.tauCMax_MPa), 'MPa'),
    ...(stemBase.bars.astProvided_mm2pm + 1e-3 < stemBase.astReq_mm2pm
      ? [makeCheck('rw-stem-ast', 'Flexure', 'Stem base Ast provided >= required', 'IS 456:2000 Cl. 38.1', stemBase.astReq_mm2pm, stemBase.bars.astProvided_mm2pm, 'mm²/m')]
      : []),
    ...(stemMid.bars.astProvided_mm2pm + 1e-3 < stemMid.astReq_mm2pm
      ? [makeCheck('rw-mid-ast', 'Flexure', 'Stem mid Ast provided >= required', 'IS 456:2000 Cl. 38.1', stemMid.astReq_mm2pm, stemMid.bars.astProvided_mm2pm, 'mm²/m')]
      : []),
    ...(toeSlab.bars.astProvided_mm2pm + 1e-3 < toeSlab.astReq_mm2pm
      ? [makeCheck('rw-toe-ast', 'Flexure', 'Toe slab Ast provided >= required', 'IS 456:2000 Cl. 38.1', toeSlab.astReq_mm2pm, toeSlab.bars.astProvided_mm2pm, 'mm²/m')]
      : []),
    ...(heelSlab.bars.astProvided_mm2pm + 1e-3 < heelSlab.astReq_mm2pm
      ? [makeCheck('rw-heel-ast', 'Flexure', 'Heel slab Ast provided >= required', 'IS 456:2000 Cl. 38.1', heelSlab.astReq_mm2pm, heelSlab.bars.astProvided_mm2pm, 'mm²/m')]
      : []),
  ];

  if (stabSeismic) {
    checks.push(
      makeFosCheck('rw-ot-seis', 'Stability', 'Seismic overturning FOS (Mononobe-Okabe)', 'IS 1893 (Pt 3) & IS 14458', stabSeismic.fosOverturning, 1.2),
      makeFosCheck('rw-sl-seis', 'Stability', 'Seismic sliding FOS (Mononobe-Okabe)', 'IS 1893 (Pt 3) & IS 14458', stabSeismic.fosSliding, 1.2),
      makeCheck('rw-sbc-seis', 'Geotechnical', 'Seismic peak bearing vs 1.25×SBC', 'IS 1893:2016', stabSeismic.qMax_kPa, sbcSeismicAllow, 'kPa')
    );
  }
  if (shearKeyDesign) {
    checks.push(
      makeCheck('rw-key-flex', 'Flexure', 'Shear key flexure', 'IS 456:2000 Cl. 38.1', shearKeyDesign.Mu_kNmpm, shearKeyDesign.MuLim_kNmpm, 'kNm/m'),
      makeCheck('rw-key-shear', 'Shear', 'Shear key one-way shear', 'IS 456:2000 Cl. 40.1', shearKeyDesign.tauV_MPa, Math.min(shearKeyDesign.tauC_MPa, shearKeyDesign.tauCMax_MPa), 'MPa')
    );
  }

  return {
    geometry: {
      stemHeight_m: stemH,
      H_total_m: H_total,
      H_prime_m: H_prime,
      baseWidth_m: baseW,
      toeProj_m: toeProj,
      heelProj_m: heelProj,
      stemTopThk_mm: stemTopMm,
      stemBotThk_mm: stemBotMm,
      baseThk_mm: baseThkMm,
      shearKeyDepth_mm: keyDepthMm,
      shearKeyThk_mm: keyThkMm,
      wallLength_m: wallLengthM,
    },
    earthPressure: {
      method: ep.method,
      Ka: ep.Ka,
      Kp,
      Kae: ep.Kae,
      deltaKae: govDeltaKae,
      PaStatic_kNpm: PaStatic_h,
      PqStatic_kNpm: PqStatic_h,
      PwWater_kNpm: PwWater,
      PaDynamicSoil_kNpm: PaDynamicSoil,
      PaDynamicSurcharge_kNpm: PaDynamicSurcharge,
      PpKeyFactored_kNpm: PpKeyFactored,
      centroidDynamic_m,
    },
    stability: {
      static: stabStatic,
      seismic: stabSeismic,
      bearingCapacity,
    },
    design: {
      stemBase,
      stemMid,
      toeSlab,
      heelSlab,
      shearKey: shearKeyDesign,
      distSteelAstReq_mm2pm: distSteelAstReq,
      distBars,
    },
    quantities: {
      concreteVolPerM_m3,
      totalConcreteVol_m3,
      rebarWeightPerM_kg,
      totalRebarWeight_kg,
    },
    bbsRows,
    checks,
    overallStatus: checks.every((c) => c.status !== 'FAIL') ? 'PASS' : 'FAIL',
  };
}

/**
 * Optimizes a cantilever retaining wall (stem thickness, base width, toe projection,
 * base thickness for Ld anchorage, shear key depth & thickness for sliding/key checks,
 * and concrete grade) until ALL static & seismic IS 14458 / IS 456 / IS 1893 checks PASS.
 */
export function optimizeRetainingWallIS14458(input: RetainingWallInput): {
  input: RetainingWallInput;
  result: RetainingWallResult;
  changed?: boolean;
  notes?: string[];
} {
  let bestInput = input;
  let bestResult = designRetainingWallIS14458(input);
  if (bestResult.overallStatus === 'PASS') {
    return {
      input: bestInput,
      result: bestResult,
      changed: false,
      notes: ['Current retaining wall already satisfies all IS 14458 / IS 456 / IS 1893 checks.'],
    };
  }

  let bestRatio = Math.max(...bestResult.checks.map((c) => c.ratio));
  const H = Math.max(1.0, input.stemHeight_m);
  const baseFck = Math.max(20, input.fck_MPa);
  const fckTiers = Array.from(new Set([baseFck, 25, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))).sort((a, b) => a - b);

  const baseWMin = Math.max(input.baseWidth_m, Number((0.5 * H).toFixed(2)));
  const baseWMax = Number((1.8 * H).toFixed(2));
  const userKeyDepth = input.shearKeyDepth_mm ?? 0;
  const keyDepths = Array.from(new Set([userKeyDepth, 450, 750, 1050, 1350, 1650, 2000])).sort((a, b) => a - b);
  const baseKeyThk = Math.max(300, input.shearKeyThk_mm ?? 350);
  const keyThks = Array.from(new Set([baseKeyThk, 450, 600, 750, 900, 1050, 1200].filter((t) => t >= baseKeyThk))).sort((a, b) => a - b);

  const makeNotes = (win: RetainingWallInput): string[] => {
    const out: string[] = [];
    if (win.baseWidth_m !== input.baseWidth_m) out.push(`Base width: ${input.baseWidth_m.toFixed(2)} → ${win.baseWidth_m.toFixed(2)} m`);
    if (win.toeProj_m !== input.toeProj_m) out.push(`Toe projection: ${input.toeProj_m.toFixed(2)} → ${win.toeProj_m.toFixed(2)} m`);
    if (win.baseThk_mm !== input.baseThk_mm) out.push(`Base thickness: ${input.baseThk_mm} → ${win.baseThk_mm} mm`);
    if (win.stemBotThk_mm !== input.stemBotThk_mm) out.push(`Stem base thk: ${input.stemBotThk_mm} → ${win.stemBotThk_mm} mm`);
    if ((win.shearKeyDepth_mm ?? 0) !== userKeyDepth) {
      out.push(`Shear key: ${userKeyDepth} → ${win.shearKeyDepth_mm ?? 0} mm (thk ${win.shearKeyThk_mm ?? baseKeyThk} mm)`);
    }
    if (win.fck_MPa !== baseFck) out.push(`Concrete grade: M${baseFck} → M${win.fck_MPa}`);
    out.push('All static & seismic IS 14458 / IS 456 / IS 1893 checks PASS.');
    return out;
  };

  for (const fck_MPa of fckTiers) {
    for (let baseThk_mm = Math.max(350, input.baseThk_mm); baseThk_mm <= 1600; baseThk_mm += baseThk_mm >= 1100 ? 100 : 50) {
      for (let stemBotThk_mm = Math.max(input.stemTopThk_mm, input.stemBotThk_mm); stemBotThk_mm <= 1800; stemBotThk_mm += stemBotThk_mm >= 1100 ? 100 : 50) {
        // Quick stem-only check first to skip wasting base sweeps when stem itself fails
        const stemProbeIn: RetainingWallInput = {
          ...input,
          fck_MPa,
          baseThk_mm,
          stemBotThk_mm,
          baseWidth_m: baseWMin,
          toeProj_m: Number((0.28 * baseWMin).toFixed(2)),
          shearKeyDepth_mm: keyDepths[keyDepths.length - 1],
          shearKeyThk_mm: Math.max(baseKeyThk, 600),
        };
        const stemProbe = designRetainingWallIS14458(stemProbeIn);
        if (stemProbe.overallStatus === 'PASS') {
          return { input: stemProbeIn, result: stemProbe, changed: true, notes: makeNotes(stemProbeIn) };
        }
        const stemFail = stemProbe.checks.some(
          (c) =>
            (c.id === 'rw-stem-flex' ||
              c.id === 'rw-stem-shear' ||
              c.id === 'rw-stem-cw' ||
              c.id === 'rw-stem-ld' ||
              c.id === 'rw-stem-mid') &&
            c.status === 'FAIL'
        );
        if (stemFail) {
          const r = Math.max(...stemProbe.checks.map((c) => c.ratio));
          if (r < bestRatio) {
            bestRatio = r;
            bestInput = stemProbeIn;
            bestResult = stemProbe;
          }
          // Thicker stem can reduce bar dia and lower Ld, so continue probing stemBotThk_mm
          continue;
        }

        const baseCandidates = Array.from(new Set([input.baseWidth_m, baseWMin])).filter((w) => w >= 1.0 && w <= baseWMax);
        for (let bw = baseWMin + 0.2; bw <= baseWMax + 1e-6; bw = Number((bw + (bw < 6 ? 0.2 : 0.35)).toFixed(2))) {
          baseCandidates.push(bw);
        }

        for (const baseWidth_m of baseCandidates) {
          for (const toeFrac of [0.22, 0.28, 0.34, 0.40, 0.46]) {
            const toeProj_m = Number((baseWidth_m * toeFrac).toFixed(2));
            for (const shearKeyDepth_mm of keyDepths) {
              const ktList =
                shearKeyDepth_mm > 0
                  ? keyThks.filter((kt) => kt >= Math.min(keyThks[keyThks.length - 1], Math.round((shearKeyDepth_mm * 0.35) / 50) * 50))
                  : [baseKeyThk];
              for (const shearKeyThk_mm of ktList.length > 0 ? ktList : [baseKeyThk]) {
                const trial: RetainingWallInput = {
                  ...input,
                  fck_MPa,
                  baseThk_mm,
                  stemBotThk_mm,
                  baseWidth_m,
                  toeProj_m,
                  shearKeyDepth_mm,
                  shearKeyThk_mm,
                };
                const res = designRetainingWallIS14458(trial);
                if (res.overallStatus === 'PASS') {
                  return { input: trial, result: res, changed: true, notes: makeNotes(trial) };
                }
                const maxR = Math.max(...res.checks.map((c) => c.ratio));
                if (maxR < bestRatio) {
                  bestRatio = maxR;
                  bestInput = trial;
                  bestResult = res;
                }
                // If shear key itself didn't fail, no need to thicken key further for this key depth
                const keyStructFail = res.checks.some(
                  (c) => (c.id === 'rw-key-flex' || c.id === 'rw-key-shear') && c.status === 'FAIL'
                );
                if (!keyStructFail) break;
              }
            }
          }
        }
      }
    }
  }

  const failing = bestResult.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    input: bestInput,
    result: bestResult,
    changed: bestInput !== input,
    notes: [
      `No passing retaining wall found within B≤${baseWMax}m, base≤1600mm, stem≤1800mm, key≤2000mm, M60.`,
      `Remaining failing checks: ${failing.join('; ') || 'see check table'}.`,
      `Remediation: add counterforts/buttresses, relieve groundwater behind stem, improve backfill/foundation soil, or use pile-supported wall.`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 5. IS 8009 (PART 1):1976 TIME-RATE CONSOLIDATION CURVE (TERZAGHI 1D)
// ---------------------------------------------------------------------------

export interface ConsolidationTimeInput {
  ultimateConsolidationMm: number;
  drainagePathH_m: number; // total compressible layer thickness H (halved automatically for Double drainage)
  drainage: 'Single' | 'Double';
  cv_m2PerYear: number;
  monthsList?: number[];
}

export interface ConsolidationTimePoint {
  months: number;
  years: number;
  Tv: number;
  UvPct: number;
  settlementMm: number;
}

export interface ConsolidationTimeResult {
  points: ConsolidationTimePoint[];
  t50Months: number;
  t90Months: number;
  t95Months: number;
  drainagePathM: number;
}

const DEFAULT_CONSOLIDATION_MONTHS: ReadonlyArray<number> = [
  0.5, 1, 3, 6, 12, 18, 24, 36, 48, 60, 84, 120, 180, 240,
];

/** Exact Terzaghi 1D degree of consolidation U_v(T_v) in [0, 1] using 30-term Fourier series + Casagrande-Taylor small-Tv */
function evalTerzaghiUv(Tv: number): number {
  if (!Number.isFinite(Tv) || Tv <= 0) return 0;
  if (Tv < 0.01) {
    return clamp(Math.sqrt((4 * Tv) / Math.PI), 0, 1);
  }
  let sum = 0;
  for (let m = 0; m < 30; m++) {
    const M = (Math.PI / 2) * (2 * m + 1);
    const term = (2 / (M * M)) * Math.exp(-M * M * Tv);
    sum += term;
    if (term < 1e-12) break;
  }
  return clamp(1 - sum, 0, 1);
}

/** Invert Terzaghi U_v(T_v) accurately by bisection */
function solveTvForUv(targetUv: number): number {
  const u = clamp(targetUv, 0, 0.9999);
  if (u <= 0) return 0;
  if (u <= 0.1) return (Math.PI / 4) * u * u;
  let lo = 0;
  let hi = 5.0;
  while (evalTerzaghiUv(hi) < u && hi < 50) hi *= 2;
  for (let i = 0; i < 60; i++) {
    const mid = 0.5 * (lo + hi);
    if (evalTerzaghiUv(mid) < u) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

/**
 * Computes Terzaghi 1D time-rate consolidation settlement curve per IS 8009 (Part 1):1976.
 */
export function computeConsolidationTimeCurve(
  params: ConsolidationTimeInput
): ConsolidationTimeResult {
  const ultMm = Math.max(0, Number.isFinite(params.ultimateConsolidationMm) ? params.ultimateConsolidationMm : 0);
  const layerH = Math.max(0, Number.isFinite(params.drainagePathH_m) ? params.drainagePathH_m : 0);
  const drainagePathM = params.drainage === 'Double' ? layerH / 2 : layerH;
  const cv = Math.max(0, Number.isFinite(params.cv_m2PerYear) ? params.cv_m2PerYear : 0);
  const monthsList = params.monthsList && params.monthsList.length > 0
    ? [...params.monthsList]
    : [...DEFAULT_CONSOLIDATION_MONTHS];

  const denom = drainagePathM * drainagePathM;
  const points: ConsolidationTimePoint[] = monthsList.map((rawM) => {
    const months = Math.max(0, Number.isFinite(rawM) ? rawM : 0);
    const years = months / 12;
    const Tv = denom > 1e-12 && cv > 1e-12 ? (cv * years) / denom : 0;
    const uv = denom <= 1e-12 ? (ultMm > 0 ? 1 : 0) : evalTerzaghiUv(Tv);
    return {
      months,
      years,
      Tv,
      UvPct: uv * 100,
      settlementMm: uv * ultMm,
    };
  });

  const tvToMonths = (targetUv: number): number => {
    if (cv <= 1e-12 || denom <= 1e-12) return 0;
    const tv = solveTvForUv(targetUv);
    return ((tv * denom) / cv) * 12;
  };

  return {
    points,
    t50Months: tvToMonths(0.5),
    t90Months: tvToMonths(0.9),
    t95Months: tvToMonths(0.95),
    drainagePathM,
  };
}
