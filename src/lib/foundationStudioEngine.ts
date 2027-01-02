import { getIS456TauC, getIS456TauCMax } from './designEngine';

/**
 * Clean-room Indian Standards Shallow & Mat/Raft Foundation Engineering Engine
 * Standards implemented:
 *  - IS 6403:1981   Code of practice for determination of bearing capacity of shallow foundations
 *  - IS 8009 (Pt 1) Calculation of settlements of foundations — shallow foundations
 *  - IS 1904:1986   Design and construction of foundations in soils — general requirements
 *  - IS 456:2000    Plain and reinforced concrete — code of practice
 *  - IS 1893:2016   Criteria for earthquake resistant design of structures (+25% SBC rule)
 *  - IS 2950 (Pt 1) Design and construction of raft foundations
 *
 * Sign conventions across all functions:
 *  - Plan coordinates: X along length L_m ([-L/2, +L/2]), Z along width B_m ([-B/2, +B/2]).
 *  - Axial load P_kN: positive downward (compression).
 *  - Bending moment Mx_kNm: produces stress gradient along X (eccentricity ex = Mx / P, +Mx pushes +X down).
 *  - Bending moment Mz_kNm: produces stress gradient along Z (eccentricity ez = Mz / P, +Mz pushes +Z down).
 *  - 2D contour grids: indexed [iz][ix] where iz corresponds to Z rows and ix to X columns.
 */

// ---------------------------------------------------------------------------
// SHARED TYPES & UTILITIES
// ---------------------------------------------------------------------------

export type CheckStatus = 'PASS' | 'FAIL' | 'WARN';
export type ExposureCondition = 'Mild' | 'Moderate' | 'Severe';
export type ShearFailureMode = 'Auto' | 'General' | 'Local';
export type FootingShape = 'Rectangle' | 'Square' | 'Strip' | 'Circle';
export type SoilClassification = 'Sand' | 'Clay' | 'Layered';

export interface FoundationCheckItem {
  id: string;
  category: 'Geotechnical' | 'Stability' | 'Flexure' | 'Shear' | 'Detailing' | 'Serviceability';
  name: string;
  clause: string;
  demand: number;
  capacity: number;
  unit: string;
  ratio: number; // <= 1.0 indicates PASS
  status: CheckStatus;
  note?: string;
}

export interface BbsRow {
  mark: string;
  description: string;
  diaMm: number;
  shape: 'Straight' | 'L-Bar' | 'U-Bar' | 'Stirrup' | 'Dowel';
  spacingMm?: number;
  count: number;
  cuttingLengthMm: number;
  totalLengthM: number;
  weightKg: number;
}

export interface FoundationLoadCase {
  name: string;
  P_kN: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
  isLateral?: boolean;
}

export interface LoadComponent {
  P_kN: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
}

export interface FoundationLoadSet {
  DL: LoadComponent;
  LL?: LoadComponent;
  WLx?: LoadComponent;
  WLz?: LoadComponent;
  ELx?: LoadComponent;
  ELz?: LoadComponent;
}

export interface BarSpacingSpec {
  diaMm: number;
  spacingMm: number;
  astProvided_mm2pm: number;
  barCount?: number;
}

export interface SectionProfilePoint {
  pos_m: number;
  q_kPa: number;
  Mu_kNm: number;
  Vu_kN: number;
}

export interface PunchingShearResult {
  columnId: string;
  condition: 'Interior' | 'Edge' | 'Corner';
  activeSides: number;
  dAvg_mm: number;
  b0_mm: number;
  b1_mm: number;
  b2_mm: number;
  centroidX_m: number;
  centroidZ_m: number;
  Vu_kN: number;
  MuxUnbal_kNm: number;
  MuzUnbal_kNm: number;
  gammaVx: number;
  gammaVz: number;
  jcX_mm4: number;
  jcZ_mm4: number;
  directStress_MPa: number;
  momentStress_MPa: number;
  tauV_MPa: number;
  ks: number;
  tauCPrime_MPa: number;
  limit_MPa: number;
  ratio: number;
  status: 'PASS' | 'FAIL';
}

const STEEL_DENSITY_KG_PER_M3 = 7850;
const WATER_UNIT_WEIGHT_KN_M3 = 9.81;
const MIN_BAR_DIAS = [8, 10, 12, 16, 20, 25, 32] as const;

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

function roundUp(value: number, step: number): number {
  if (step <= 0 || !Number.isFinite(value)) return value;
  return Math.ceil((value - 1e-9) / step) * step;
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

function makeCheck(
  id: string,
  category: FoundationCheckItem['category'],
  name: string,
  clause: string,
  demand: number,
  capacity: number,
  unit: string,
  invertRatio = false,
  note?: string
): FoundationCheckItem {
  const ratio = invertRatio
    ? capacity <= 1e-9
      ? demand > 1e-9 ? 99 : 0
      : safeDiv(demand, capacity, 99)
    : safeDiv(demand, Math.max(1e-9, capacity), demand > 1e-9 ? 99 : 0);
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
// IS 456:2000 MATERIAL & REINFORCEMENT HELPERS
// ---------------------------------------------------------------------------

/** IS 456:2000 Cl. 38.1 limiting neutral axis ratio xu,max / d */
function getIS456XuMaxRatio(fy_MPa: number): number {
  const fy = Math.max(200, fy_MPa);
  if (Math.abs(fy - 250) < 1) return 0.53;
  if (Math.abs(fy - 415) < 1) return 0.48;
  if (Math.abs(fy - 500) < 1) return 0.46;
  if (Math.abs(fy - 550) < 1) return 0.44;
  return clamp(0.0035 / (0.0055 + (0.87 * fy) / 200000), 0.35, 0.55);
}

/** IS 456:2000 Cl. 40.2.1.1 solid slab/footing shear strength enhancement factor ks */
function getIS456SlabShearFactor(D_mm: number): number {
  if (D_mm >= 300) return 1.0;
  if (D_mm <= 150) return 1.3;
  return 1.3 - ((D_mm - 150) / 150) * 0.3;
}

/** IS 456:2000 Cl. 26.2.1.1 design bond stress tau_bd (MPa) */
function getIS456TauBd(fck_MPa: number, fy_MPa: number): number {
  const pts: [number, number][] = [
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
  // +60% for deformed HYSD bars (Fe415/500/550) per Cl. 26.2.1.1
  return fy_MPa >= 400 ? base * 1.6 : base;
}

/** IS 456:2000 Cl. 26.2.1 development length Ld in tension (mm) */
function getIS456DevelopmentLength(diaMm: number, fy_MPa: number, fck_MPa: number): number {
  const sigmaS = 0.87 * Math.max(200, fy_MPa);
  const tauBd = Math.max(0.5, getIS456TauBd(fck_MPa, fy_MPa));
  return (diaMm * sigmaS) / (4 * tauBd);
}

/** IS 456:2000 Cl. 26.5.2.1 minimum flexural reinforcement ratio */
function getIS456MinSteelRatio(fy_MPa: number): number {
  return fy_MPa >= 400 ? 0.0012 : 0.0015;
}

interface FlexureCalcResult {
  MuLim_kNm: number;
  AstReq_mm2: number;
  isSinglyOk: boolean;
  AscReq_mm2: number;
}

/** IS 456:2000 Cl. 38.1 rectangular section flexural steel design */
function solveIS456Flexure(
  Mu_kNm: number,
  b_mm: number,
  d_mm: number,
  fck_MPa: number,
  fy_MPa: number,
  dPrime_mm = 50
): FlexureCalcResult {
  const b = Math.max(10, b_mm);
  const d = Math.max(20, d_mm);
  const fck = Math.max(15, fck_MPa);
  const fy = Math.max(250, fy_MPa);
  const xuRatio = getIS456XuMaxRatio(fy);
  const muLimNmm = 0.36 * fck * b * d * d * xuRatio * (1 - 0.42 * xuRatio);
  const MuLim_kNm = muLimNmm / 1e6;
  const MuAbs = Math.max(0, Math.abs(Mu_kNm));
  const muNmm = MuAbs * 1e6;

  if (MuAbs < 1e-6) {
    return { MuLim_kNm, AstReq_mm2: 0, isSinglyOk: true, AscReq_mm2: 0 };
  }

  if (muNmm <= muLimNmm) {
    const disc = Math.max(0, 1 - (4.6 * muNmm) / (fck * b * d * d));
    const AstReq_mm2 = 0.5 * (fck / fy) * (1 - Math.sqrt(disc)) * b * d;
    return { MuLim_kNm, AstReq_mm2, isSinglyOk: true, AscReq_mm2: 0 };
  }

  // Doubly reinforced calculation for beams (for footings, depth check fails when !isSinglyOk)
  const astLim = 0.5 * (fck / fy) * (1 - Math.sqrt(Math.max(0, 1 - (4.6 * muLimNmm) / (fck * b * d * d)))) * b * d;
  const lever = Math.max(20, d - dPrime_mm);
  const epsSc = 0.0035 * Math.max(0.1, (xuRatio * d - dPrime_mm) / Math.max(1, xuRatio * d));
  const fsc = Math.min(0.87 * fy, epsSc * 200000);
  const excessNmm = muNmm - muLimNmm;
  const AscReq_mm2 = excessNmm / Math.max(10, fsc * lever);
  const AstReq_mm2 = astLim + (AscReq_mm2 * fsc) / (0.87 * fy);
  return { MuLim_kNm, AstReq_mm2, isSinglyOk: false, AscReq_mm2 };
}

/** Select practical bar spacing per meter width respecting IS 456 spacing limits */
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
  // Long-term modular ratio per IS 456 Cl. B-1.3 / Annex F (creep-adjusted Ec)
  const Ec = 5000 * Math.sqrt(Math.max(15, fck_MPa));
  const m = Math.max(6, Es / (0.5 * Ec));

  // Cracked elastic neutral axis depth x: (b/2) x^2 + m Ast x - m Ast d = 0
  const mAs = m * astProv_mm2pm;
  const disc = mAs * mAs + 2 * b * mAs * d_mm;
  const x = (-mAs + Math.sqrt(Math.max(0, disc))) / b;

  const lever = Math.max(10, d_mm - x / 3);
  const fs = (M * 1e6) / (astProv_mm2pm * lever);
  const eps1 = ((D_mm - x) / Math.max(1, d_mm - x)) * (fs / Es);
  const stiffening = (b * (D_mm - x) * (D_mm - x)) / Math.max(1, 3 * Es * astProv_mm2pm * (d_mm - x));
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

/** Generate IS 456:2000 Table 18 SLS & ULS load combinations from unfactored load components */
export function generateIS456LoadCombos(loads: FoundationLoadSet): {
  sls: FoundationLoadCase[];
  uls: FoundationLoadCase[];
} {
  const zero: Required<LoadComponent> = { P_kN: 0, Mx_kNm: 0, Mz_kNm: 0, Hx_kN: 0, Hz_kN: 0 };
  const norm = (c?: LoadComponent): Required<LoadComponent> => ({
    P_kN: c?.P_kN ?? 0,
    Mx_kNm: c?.Mx_kNm ?? 0,
    Mz_kNm: c?.Mz_kNm ?? 0,
    Hx_kN: c?.Hx_kN ?? 0,
    Hz_kN: c?.Hz_kN ?? 0,
  });
  const isNonZero = (c: Required<LoadComponent>) =>
    Math.abs(c.P_kN) + Math.abs(c.Mx_kNm) + Math.abs(c.Mz_kNm) + Math.abs(c.Hx_kN) + Math.abs(c.Hz_kN) > 1e-6;

  const DL = norm(loads.DL);
  const LL = norm(loads.LL ?? zero);
  const laterals: Array<{ label: string; c: Required<LoadComponent> }> = [
    { label: 'WLx', c: norm(loads.WLx) },
    { label: 'WLz', c: norm(loads.WLz) },
    { label: 'ELx', c: norm(loads.ELx) },
    { label: 'ELz', c: norm(loads.ELz) },
  ].filter((x) => isNonZero(x.c));

  const combine = (
    name: string,
    fD: number,
    fL: number,
    lat: Required<LoadComponent> | null,
    fLat: number,
    isLateral: boolean
  ): FoundationLoadCase => {
    const l = lat ?? zero;
    return {
      name,
      P_kN: fD * DL.P_kN + fL * LL.P_kN + fLat * l.P_kN,
      Mx_kNm: fD * DL.Mx_kNm + fL * LL.Mx_kNm + fLat * l.Mx_kNm,
      Mz_kNm: fD * DL.Mz_kNm + fL * LL.Mz_kNm + fLat * l.Mz_kNm,
      Hx_kN: fD * DL.Hx_kN + fL * LL.Hx_kN + fLat * l.Hx_kN,
      Hz_kN: fD * DL.Hz_kN + fL * LL.Hz_kN + fLat * l.Hz_kN,
      isLateral,
    };
  };

  const sls: FoundationLoadCase[] = [combine('1.0 DL + 1.0 LL', 1.0, 1.0, null, 0, false)];
  const uls: FoundationLoadCase[] = [combine('1.5 (DL + LL)', 1.5, 1.5, null, 0, false)];

  for (const lat of laterals) {
    for (const sgn of [1, -1]) {
      const sTag = sgn > 0 ? '+' : '-';
      sls.push(combine(`1.0 DL ${sTag} 1.0 ${lat.label}`, 1.0, 0, lat.c, sgn * 1.0, true));
      sls.push(combine(`0.9 DL ${sTag} 1.0 ${lat.label}`, 0.9, 0, lat.c, sgn * 1.0, true));
      if (isNonZero(LL)) {
        sls.push(combine(`1.0 DL + 0.8 LL ${sTag} 0.8 ${lat.label}`, 1.0, 0.8, lat.c, sgn * 0.8, true));
      }
      uls.push(combine(`1.2 (DL + LL ${sTag} ${lat.label})`, 1.2, 1.2, lat.c, sgn * 1.2, true));
      uls.push(combine(`1.5 (DL ${sTag} ${lat.label})`, 1.5, 0, lat.c, sgn * 1.5, true));
      uls.push(combine(`0.9 DL ${sTag} 1.5 ${lat.label}`, 0.9, 0, lat.c, sgn * 1.5, true));
    }
  }
  return { sls, uls };
}

/** Resolve SLS and ULS load combination lists from any input format */
function resolveLoadCases(input: {
  loadSet?: FoundationLoadSet;
  slsLoads?: FoundationLoadCase[];
  ulsLoads?: FoundationLoadCase[];
  P_kN?: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
}): { sls: FoundationLoadCase[]; uls: FoundationLoadCase[] } {
  if (input.slsLoads && input.slsLoads.length > 0 && input.ulsLoads && input.ulsLoads.length > 0) {
    return { sls: input.slsLoads, uls: input.ulsLoads };
  }
  if (input.loadSet) {
    const gen = generateIS456LoadCombos(input.loadSet);
    return {
      sls: input.slsLoads && input.slsLoads.length > 0 ? input.slsLoads : gen.sls,
      uls: input.ulsLoads && input.ulsLoads.length > 0 ? input.ulsLoads : gen.uls,
    };
  }
  const slsBase: FoundationLoadCase = {
    name: 'SLS Service',
    P_kN: input.P_kN ?? 0,
    Mx_kNm: input.Mx_kNm ?? 0,
    Mz_kNm: input.Mz_kNm ?? 0,
    Hx_kN: input.Hx_kN ?? 0,
    Hz_kN: input.Hz_kN ?? 0,
    isLateral: false,
  };
  const ulsBase: FoundationLoadCase = {
    name: '1.5 SLS (ULS)',
    P_kN: 1.5 * slsBase.P_kN,
    Mx_kNm: 1.5 * (slsBase.Mx_kNm ?? 0),
    Mz_kNm: 1.5 * (slsBase.Mz_kNm ?? 0),
    Hx_kN: 1.5 * (slsBase.Hx_kN ?? 0),
    Hz_kN: 1.5 * (slsBase.Hz_kN ?? 0),
    isLateral: false,
  };
  return {
    sls: input.slsLoads && input.slsLoads.length > 0 ? input.slsLoads : [slsBase],
    uls: input.ulsLoads && input.ulsLoads.length > 0 ? input.ulsLoads : [ulsBase],
  };
}

/** Internal helper: effective vertical stress at depth below GL */
function computeEffectiveOverburden(
  depthFromGL_m: number,
  gamma_kNm3: number,
  gammaSat_kNm3: number,
  gwtDepth_m: number
): number {
  const z = Math.max(0, depthFromGL_m);
  const gwt = Math.max(0, gwtDepth_m);
  const gammaSub = Math.max(1.0, gammaSat_kNm3 - WATER_UNIT_WEIGHT_KN_M3);
  if (z <= gwt) return z * gamma_kNm3;
  return gwt * gamma_kNm3 + (z - gwt) * gammaSub;
}

// ---------------------------------------------------------------------------
// 1. SOIL BEARING CAPACITY — IS 6403:1981
// ---------------------------------------------------------------------------

export interface SoilProfileParams {
  c_kPa: number;
  phiDeg: number;
  gamma_kNm3: number;
  gammaSat_kNm3: number;
  gwtDepth_m: number;
  shearMode?: ShearFailureMode;
  fos?: number;
  presumedSbc_kPa?: number;
  shape?: FootingShape;
  frictionCoeff?: number;
  adhesionFactor?: number;
  Es_kPa?: number;
  nu?: number;
  soilType?: SoilClassification;
}

export interface BearingCapacityResult {
  qNetUltimate: number;
  qNetSafe: number;
  qGrossSafe: number;
  qAllowableUsed: number;
  overburdenQ_kPa: number;
  gammaSub_kNm3: number;
  Nc: number;
  Nq: number;
  Ngamma: number;
  sc: number;
  sq: number;
  sg: number;
  dc: number;
  dq: number;
  dg: number;
  ic: number;
  iq: number;
  ig: number;
  wPrime: number;
  shearModeUsed: 'General' | 'Local' | 'Interpolated';
  effectivePhiDeg: number;
  effectiveCKPa: number;
  usedOverride: boolean;
  codeRef: string;
}

/**
 * Computes net ultimate, net safe, and gross safe bearing capacity per IS 6403:1981 Cl. 5.1.2.
 */
export function computeIS6403BearingCapacity(
  soil: SoilProfileParams,
  B_m: number,
  L_m: number,
  Df_m: number,
  inclinationDeg = 0
): BearingCapacityResult {
  const dim1 = Math.max(0.1, B_m);
  const dim2 = Math.max(0.1, L_m);
  const B = Math.min(dim1, dim2);
  const L = Math.max(dim1, dim2);
  const Df = Math.max(0, Df_m);
  const fos = Math.max(1.0, soil.fos ?? 2.5);
  const cRaw = Math.max(0, soil.c_kPa);
  const phiRaw = clamp(soil.phiDeg, 0, 50);
  const gamma = Math.max(1.0, soil.gamma_kNm3);
  const gammaSat = Math.max(gamma, soil.gammaSat_kNm3);
  const gammaSub = Math.max(1.0, gammaSat - WATER_UNIT_WEIGHT_KN_M3);
  const mode = soil.shearMode ?? 'Auto';

  // Shear failure reduction factor (IS 6403:1981 Cl. 5.1.2.3)
  let mobFactor = 1.0;
  let shearModeUsed: 'General' | 'Local' | 'Interpolated' = 'General';
  if (mode === 'General') {
    mobFactor = 1.0;
    shearModeUsed = 'General';
  } else if (mode === 'Local') {
    mobFactor = 2 / 3;
    shearModeUsed = 'Local';
  } else {
    if (phiRaw >= 36) {
      mobFactor = 1.0;
      shearModeUsed = 'General';
    } else if (phiRaw <= 29) {
      mobFactor = 2 / 3;
      shearModeUsed = 'Local';
    } else {
      mobFactor = 2 / 3 + (1 / 3) * ((phiRaw - 29) / 7);
      shearModeUsed = 'Interpolated';
    }
  }

  const effectiveCKPa = mobFactor * cRaw;
  const tanPhiEff = mobFactor * Math.tan((phiRaw * Math.PI) / 180);
  const phiRad = Math.atan(tanPhiEff);
  const effectivePhiDeg = (phiRad * 180) / Math.PI;

  // Bearing capacity factors (IS 6403 Table 1 / Cl. 5.1.2)
  let Nq: number;
  let Nc: number;
  let Ngamma: number;
  const tan45Plus = Math.tan(Math.PI / 4 + phiRad / 2);
  if (effectivePhiDeg < 1e-4) {
    Nq = 1.0;
    Nc = 5.14;
    Ngamma = 0.0;
  } else {
    Nq = Math.exp(Math.PI * tanPhiEff) * tan45Plus * tan45Plus;
    Nc = (Nq - 1) / tanPhiEff;
    Ngamma = 2 * (Nq + 1) * tanPhiEff;
  }

  // Shape factors (IS 6403 Table 1)
  const inferredShape: FootingShape =
    soil.shape ??
    (L / B >= 10 ? 'Strip' : Math.abs(L / B - 1) < 1e-3 ? 'Square' : 'Rectangle');

  let sc = 1.0;
  let sq = 1.0;
  let sg = 1.0;
  if (inferredShape === 'Square') {
    sc = 1.3;
    sq = 1.2;
    sg = 0.8;
  } else if (inferredShape === 'Circle') {
    sc = 1.3;
    sq = 1.2;
    sg = 0.6;
  } else if (inferredShape === 'Rectangle') {
    const bl = B / L;
    sc = 1 + 0.2 * bl;
    sq = 1 + 0.2 * bl;
    sg = Math.max(0.6, 1 - 0.4 * bl);
  }

  // Depth factors (IS 6403 Cl. 5.1.2.1)
  const sqrtNphi = tan45Plus;
  const dfOverB = Df / B;
  const dc = 1 + 0.2 * dfOverB * sqrtNphi;
  const dq = effectivePhiDeg < 10 ? 1.0 : 1 + 0.1 * dfOverB * sqrtNphi;
  const dg = dq;

  // Inclination factors (IS 6403 Cl. 5.1.2.1)
  const alphaDeg = clamp(inclinationDeg, 0, 89.9);
  const ic = Math.pow(1 - alphaDeg / 90, 2);
  const iq = ic;
  const ig = effectivePhiDeg > 1e-4 ? Math.pow(Math.max(0, 1 - alphaDeg / effectivePhiDeg), 2) : alphaDeg < 1e-4 ? 1 : 0;

  // Water table correction (IS 6403 Cl. 5.1.2.2)
  const gwt = Math.max(0, soil.gwtDepth_m);
  let overburdenQ_kPa: number;
  let wPrime: number;
  if (gwt <= Df) {
    overburdenQ_kPa = gwt * gamma + (Df - gwt) * gammaSub;
    wPrime = 0.5;
  } else if (gwt < Df + B) {
    overburdenQ_kPa = Df * gamma;
    wPrime = clamp(0.5 + 0.5 * ((gwt - Df) / B), 0.5, 1.0);
  } else {
    overburdenQ_kPa = Df * gamma;
    wPrime = 1.0;
  }

  const qNetUltimate = Math.max(
    0,
    effectiveCKPa * Nc * sc * dc * ic +
      overburdenQ_kPa * (Nq - 1) * sq * dq * iq +
      0.5 * B * gamma * Ngamma * sg * dg * ig * wPrime
  );
  const qNetSafe = qNetUltimate / fos;
  const qGrossSafe = qNetSafe + overburdenQ_kPa;
  const usedOverride = soil.presumedSbc_kPa !== undefined && soil.presumedSbc_kPa > 0;
  const qAllowableUsed = usedOverride ? soil.presumedSbc_kPa! : qNetSafe;

  return {
    qNetUltimate,
    qNetSafe,
    qGrossSafe,
    qAllowableUsed,
    overburdenQ_kPa,
    gammaSub_kNm3: gammaSub,
    Nc,
    Nq,
    Ngamma,
    sc,
    sq,
    sg,
    dc,
    dq,
    dg,
    ic,
    iq,
    ig,
    wPrime,
    shearModeUsed,
    effectivePhiDeg,
    effectiveCKPa,
    usedOverride,
    codeRef: usedOverride
      ? 'User Presumed SBC Override (IS 1904:1986 Table 1)'
      : 'IS 6403:1981 Cl. 5.1.2 & Table 1',
  };
}

// ---------------------------------------------------------------------------
// 2. SETTLEMENT ANALYSIS — IS 8009 (PART 1):1976 & IS 1904:1986 TABLE 1
// ---------------------------------------------------------------------------

export interface ConsolidationLayer {
  thickness_m: number;
  depthToMid_m: number; // z below footing base to mid-height of layer
  cc: number;
  e0: number;
  sigma0_kPa?: number;
  cr?: number;
  pc_kPa?: number;
}

export interface SettlementInput {
  qNet_kPa: number;
  B_m: number;
  L_m: number;
  Df_m: number;
  soilType: SoilClassification;
  foundationType: 'Isolated' | 'Combined' | 'Strap' | 'Raft';
  Es_kPa?: number;
  nu?: number;
  isRigid?: boolean;
  rigidityFactor?: number;
  clayLayers?: ConsolidationLayer[];
  gamma_kNm3?: number;
  gammaSat_kNm3?: number;
  gwtDepth_m?: number;
  spanBetweenCols_m?: number;
  differentialRatio?: number;
}

export interface SettlementResult {
  immediateSettlement_mm: number;
  consolidationSettlement_mm: number;
  totalSettlement_mm: number;
  permissible_mm: number;
  differentialSettlement_mm: number;
  angularDistortion: number;
  angularDistortionLimit: number;
  influenceFactorIf: number;
  rigidityFactor: number;
  depthFactor: number;
  layerBreakdown: Array<{
    layerIndex: number;
    sigma0_kPa: number;
    deltaSigma_kPa: number;
    sc_mm: number;
  }>;
  status: 'PASS' | 'FAIL';
  codeRef: string;
  notes: string[];
}

/**
 * Elastic immediate + primary consolidation settlement per IS 8009 (Part 1):1976
 * checked against permissible limits in IS 1904:1986 Table 1.
 */
export function computeIS8009Settlement(params: SettlementInput): SettlementResult {
  const B = Math.max(0.1, Math.min(params.B_m, params.L_m));
  const L = Math.max(0.1, Math.max(params.B_m, params.L_m));
  const Df = Math.max(0, params.Df_m);
  const qNet = Math.max(0, params.qNet_kPa);
  const isRaft = params.foundationType === 'Raft';
  const notes: string[] = [];

  const Es = Math.max(
    500,
    params.Es_kPa ?? (params.soilType === 'Sand' ? 25000 : params.soilType === 'Clay' ? 10000 : 18000)
  );
  const nu = clamp(params.nu ?? (params.soilType === 'Sand' ? 0.30 : 0.42), 0.0, 0.49);

  // Steinbrenner center influence factor for flexible uniformly loaded rectangle on elastic half-space
  const m = L / B;
  const root = Math.sqrt(1 + m * m);
  const influenceFactorIf = (2 / Math.PI) * (m * Math.log((1 + root) / m) + Math.log(m + root));

  const isRigid = params.isRigid ?? true;
  const rigidityFactor = params.rigidityFactor ?? (isRigid ? 0.8 : 1.0);

  // Depth factor per IS 8009 Part 1 Fig. 12 / Fox correction approximation
  const dfRatio = Df / Math.sqrt(B * L);
  const depthFactor = clamp(1 / (1 + 0.33 * dfRatio), 0.5, 1.0);

  const immediateSettlement_mm =
    ((qNet * B * (1 - nu * nu)) / Es) * influenceFactorIf * rigidityFactor * depthFactor * 1000;

  // Primary consolidation in clay layer(s) using 2:1 stress distribution
  const gamma = Math.max(1.0, params.gamma_kNm3 ?? 18);
  const gammaSat = Math.max(gamma, params.gammaSat_kNm3 ?? 20);
  const gwt = params.gwtDepth_m ?? 10;

  let consolidationSettlement_mm = 0;
  const layerBreakdown: SettlementResult['layerBreakdown'] = [];
  if (params.clayLayers && params.clayLayers.length > 0) {
    params.clayLayers.forEach((layer, idx) => {
      const H = Math.max(0, layer.thickness_m);
      const z = Math.max(0, layer.depthToMid_m);
      const e0 = Math.max(0.05, layer.e0);
      const cc = Math.max(0, layer.cc);
      const sigma0 = Math.max(
        1.0,
        layer.sigma0_kPa && layer.sigma0_kPa > 0
          ? layer.sigma0_kPa
          : computeEffectiveOverburden(Df + z, gamma, gammaSat, gwt)
      );
      const deltaSigma = (qNet * B * L) / Math.max(1e-6, (B + z) * (L + z));
      const finalSigma = sigma0 + deltaSigma;

      let sc_m = 0;
      if (deltaSigma > 1e-6 && H > 0) {
        if (layer.pc_kPa && layer.pc_kPa > sigma0 && layer.cr !== undefined && layer.cr >= 0) {
          if (finalSigma <= layer.pc_kPa) {
            sc_m = (layer.cr / (1 + e0)) * H * Math.log10(finalSigma / sigma0);
          } else {
            sc_m =
              (layer.cr / (1 + e0)) * H * Math.log10(layer.pc_kPa / sigma0) +
              (cc / (1 + e0)) * H * Math.log10(finalSigma / layer.pc_kPa);
          }
        } else {
          sc_m = (cc / (1 + e0)) * H * Math.log10(finalSigma / sigma0);
        }
      }
      const sc_mm = Math.max(0, sc_m * 1000);
      consolidationSettlement_mm += sc_mm;
      layerBreakdown.push({ layerIndex: idx, sigma0_kPa: sigma0, deltaSigma_kPa: deltaSigma, sc_mm });
    });
  } else if (params.soilType === 'Clay') {
    notes.push('No consolidation clay layers supplied; only elastic immediate settlement computed.');
  }

  const totalSettlement_mm = immediateSettlement_mm + consolidationSettlement_mm;

  // IS 1904:1986 Table 1 limits for RCC framed buildings
  const isClayControlled = params.soilType === 'Clay' || (params.clayLayers && params.clayLayers.length > 0);
  const permissible_mm = isRaft
    ? isClayControlled ? 100 : 75
    : isClayControlled ? 75 : 50;

  const diffRatio = params.differentialRatio ?? (isRaft ? 0.33 : 0.5);
  const differentialSettlement_mm = totalSettlement_mm * diffRatio;
  const span = Math.max(0.5, params.spanBetweenCols_m ?? 5.0);
  const angularDistortion = (differentialSettlement_mm / 1000) / span;
  const angularDistortionLimit = 1 / 500;

  if (angularDistortion > angularDistortionLimit) {
    notes.push(`Estimated angular distortion (${angularDistortion.toExponential(2)}) exceeds IS 1904 guideline 1/500.`);
  }

  return {
    immediateSettlement_mm,
    consolidationSettlement_mm,
    totalSettlement_mm,
    permissible_mm,
    differentialSettlement_mm,
    angularDistortion,
    angularDistortionLimit,
    influenceFactorIf,
    rigidityFactor,
    depthFactor,
    layerBreakdown,
    status: totalSettlement_mm <= permissible_mm + 1e-6 ? 'PASS' : 'FAIL',
    codeRef: 'IS 8009 (Part 1):1976 & IS 1904:1986 Table 1',
    notes,
  };
}

// ---------------------------------------------------------------------------
// 3. ZERO-TENSION BIAXIAL SOIL PRESSURE SOLVER — IS 1904:1986
// ---------------------------------------------------------------------------

interface PlaneCoeffs {
  a: number;
  b: number;
  c: number;
}

export interface BiaxialPressureResult {
  qMax: number;
  qMin: number;
  qAvg: number;
  ex_m: number;
  ez_m: number;
  kernRatio: number;
  isPartialContact: boolean;
  contactAreaRatio: number;
  overturningUnstable: boolean;
  equilibriumErrorPct: number;
  gridX: number[];
  gridZ: number[];
  qGrid: number[][]; // [iz][ix]
  plane: PlaneCoeffs; // q(x,z) = max(0, a + b*x + c*z)
}

function solve3x3(A: number[][], rhs: number[]): number[] | null {
  const m = [
    [A[0][0], A[0][1], A[0][2], rhs[0]],
    [A[1][0], A[1][1], A[1][2], rhs[1]],
    [A[2][0], A[2][1], A[2][2], rhs[2]],
  ];
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let r = i + 1; r < 3; r++) {
      if (Math.abs(m[r][i]) > Math.abs(m[piv][i])) piv = r;
    }
    if (Math.abs(m[piv][i]) < 1e-14) return null;
    if (piv !== i) {
      const tmp = m[i];
      m[i] = m[piv];
      m[piv] = tmp;
    }
    const diag = m[i][i];
    for (let c = i; c < 4; c++) m[i][c] /= diag;
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const f = m[r][i];
      for (let c = i; c < 4; c++) m[r][c] -= f * m[i][c];
    }
  }
  return [m[0][3], m[1][3], m[2][3]];
}

/**
 * Solves biaxial footing soil pressure q(x,z) = max(0, a + b*x + c*z) with zero tension.
 * Uses exact closed-form Navier inside kern (|ex|/L + |ez|/B <= 1/6) and damped
 * Newton-Raphson on a normalized quadrature grid outside kern.
 */
export function solveZeroTensionBiaxialPressure(
  P_kN: number,
  Mx_kNm: number,
  Mz_kNm: number,
  L_m: number,
  B_m: number,
  gridN = 25
): BiaxialPressureResult {
  const L = Math.max(0.05, L_m);
  const B = Math.max(0.05, B_m);
  const n = Math.round(clamp(gridN, 9, 61));

  const gridX: number[] = [];
  const gridZ: number[] = [];
  for (let i = 0; i < n; i++) {
    gridX.push(-L / 2 + (i / (n - 1)) * L);
    gridZ.push(-B / 2 + (i / (n - 1)) * B);
  }

  const zeroGrid = () => Array.from({ length: n }, () => new Array<number>(n).fill(0));
  if (!Number.isFinite(P_kN) || P_kN <= 1e-6) {
    return {
      qMax: 0,
      qMin: 0,
      qAvg: 0,
      ex_m: 0,
      ez_m: 0,
      kernRatio: 99,
      isPartialContact: true,
      contactAreaRatio: 0,
      overturningUnstable: Math.abs(Mx_kNm) > 1e-3 || Math.abs(Mz_kNm) > 1e-3 || P_kN < -1e-6,
      equilibriumErrorPct: 0,
      gridX,
      gridZ,
      qGrid: zeroGrid(),
      plane: { a: 0, b: 0, c: 0 },
    };
  }

  const ex = Mx_kNm / P_kN;
  const ez = Mz_kNm / P_kN;
  const qAvg = P_kN / (L * B);
  const kernRatio = Math.abs(ex) / L + Math.abs(ez) / B;

  // Case 1: Inside kern — exact Navier solution
  if (kernRatio <= 1 / 6 + 1e-9) {
    const a = qAvg;
    const b = (12 * qAvg * ex) / (L * L);
    const c = (12 * qAvg * ez) / (B * B);
    const qMax = qAvg * (1 + 6 * kernRatio);
    const qMin = Math.max(0, qAvg * (1 - 6 * kernRatio));
    const qGrid = gridZ.map((z) => gridX.map((x) => Math.max(0, a + b * x + c * z)));
    return {
      qMax,
      qMin,
      qAvg,
      ex_m: ex,
      ez_m: ez,
      kernRatio,
      isPartialContact: false,
      contactAreaRatio: 1.0,
      overturningUnstable: false,
      equilibriumErrorPct: 0,
      gridX,
      gridZ,
      qGrid,
      plane: { a, b, c },
    };
  }

  // Case 2: Outside kern — zero-tension damped Newton-Raphson in normalized coords u,v in [-1, 1]
  const eu = clamp(ex / (L / 2), -0.999, 0.999);
  const ev = clamp(ez / (B / 2), -0.999, 0.999);
  const clearlyUnstable = Math.abs(ex) >= 0.49 * L || Math.abs(ez) >= 0.49 * B;

  // Refine quadrature grid automatically when load approaches footing edge
  const maxRel = Math.max(Math.abs(ex) / L, Math.abs(ez) / B);
  const mQ = maxRel > 0.42 ? 81 : maxRel > 0.32 ? 55 : Math.max(31, n);
  const du = 2 / mQ;
  const dv = 2 / mQ;
  const dA = du * dv;
  const us = new Float64Array(mQ);
  const vs = new Float64Array(mQ);
  for (let i = 0; i < mQ; i++) {
    us[i] = -1 + (i + 0.5) * du;
    vs[i] = -1 + (i + 0.5) * dv;
  }

  // Initial guess from uniaxial wedge formula or shifted linear plane
  let an: number;
  let bn: number;
  let cn: number;
  if (Math.abs(eu) >= Math.abs(ev) && Math.abs(eu) > 1 / 3 && Math.abs(ev) < 0.1) {
    const cx = Math.max(0.05, 3 * (1 - Math.abs(eu)));
    const pPeak = 8 / (2 * cx);
    bn = (Math.sign(eu) * pPeak) / cx;
    an = pPeak - bn * Math.sign(eu);
    cn = (3 * ev) / Math.max(0.1, cx);
  } else if (Math.abs(ev) > 1 / 3 && Math.abs(eu) < 0.1) {
    const cz = Math.max(0.05, 3 * (1 - Math.abs(ev)));
    const pPeak = 8 / (2 * cz);
    cn = (Math.sign(ev) * pPeak) / cz;
    an = pPeak - cn * Math.sign(ev);
    bn = (3 * eu) / Math.max(0.1, cz);
  } else {
    // Active corner seed: linear ramp reaching peak at corner (sgn(eu), sgn(ev))
    const edgeMargin = Math.max(0.08, 1 - 0.5 * (Math.abs(eu) + Math.abs(ev)));
    const peak = clamp(3 / edgeMargin, 3, 40);
    bn = Math.sign(eu) * (peak * 0.65);
    cn = Math.sign(ev) * (peak * 0.65);
    an = peak * (0.2 - 0.5 * (Math.abs(eu) + Math.abs(ev)));
  }

  const evalResAndJac = (pa: number, pb: number, pc: number) => {
    let r0 = -4;
    let r1 = -4 * eu;
    let r2 = -4 * ev;
    let j00 = 0;
    let j01 = 0;
    let j02 = 0;
    let j11 = 0;
    let j12 = 0;
    let j22 = 0;
    let activeCount = 0;

    for (let j = 0; j < mQ; j++) {
      const v = vs[j];
      const base = pa + pc * v;
      for (let i = 0; i < mQ; i++) {
        const u = us[i];
        const p = base + pb * u;
        if (p > 0) {
          activeCount++;
          const pd = p * dA;
          r0 += pd;
          r1 += pd * u;
          r2 += pd * v;
          j00 += dA;
          j01 += dA * u;
          j02 += dA * v;
          j11 += dA * u * u;
          j12 += dA * u * v;
          j22 += dA * v * v;
        }
      }
    }
    const err2 = r0 * r0 + r1 * r1 + r2 * r2;
    return {
      r: [r0, r1, r2],
      J: [
        [j00, j01, j02],
        [j01, j11, j12],
        [j02, j12, j22],
      ],
      err2,
      activeCount,
    };
  };

  let state = evalResAndJac(an, bn, cn);
  // Guarantee initial contact region exists
  if (state.activeCount < 3) {
    an = 2;
    bn = 3 * eu;
    cn = 3 * ev;
    state = evalResAndJac(an, bn, cn);
  }

  let lambda = 1e-7;
  let converged = false;
  for (let iter = 0; iter < 60; iter++) {
    const errRel = Math.max(Math.abs(state.r[0]), Math.abs(state.r[1]), Math.abs(state.r[2])) / 4;
    if (errRel < 1e-6) {
      converged = true;
      break;
    }
    const Jd = [
      [state.J[0][0] + lambda, state.J[0][1], state.J[0][2]],
      [state.J[1][0], state.J[1][1] + lambda, state.J[1][2]],
      [state.J[2][0], state.J[2][1], state.J[2][2] + lambda],
    ];
    const step = solve3x3(Jd, [-state.r[0], -state.r[1], -state.r[2]]);
    if (!step) {
      lambda = Math.min(1e3, lambda * 10);
      continue;
    }
    let alpha = 1.0;
    let accepted = false;
    while (alpha >= 1 / 256) {
      const cand = evalResAndJac(an + alpha * step[0], bn + alpha * step[1], cn + alpha * step[2]);
      if (cand.activeCount > 0 && cand.err2 < state.err2) {
        an += alpha * step[0];
        bn += alpha * step[1];
        cn += alpha * step[2];
        state = cand;
        lambda = Math.max(1e-10, lambda * 0.3);
        accepted = true;
        break;
      }
      alpha *= 0.5;
    }
    if (!accepted) {
      lambda = Math.min(1e4, lambda * 10);
      if (lambda >= 1e4) break;
    }
  }

  const a = an * qAvg;
  const b = (bn * qAvg) / (L / 2);
  const c = (cn * qAvg) / (B / 2);

  // Corner values determine exact qMax & qMin for piecewise-linear nonnegative plane
  const corners = [
    Math.max(0, a + b * (-L / 2) + c * (-B / 2)),
    Math.max(0, a + b * (L / 2) + c * (-B / 2)),
    Math.max(0, a + b * (L / 2) + c * (B / 2)),
    Math.max(0, a + b * (-L / 2) + c * (B / 2)),
  ];
  const qMax = Math.max(...corners);
  const qMin = Math.min(...corners);
  const contactAreaRatio = clamp(state.activeCount / (mQ * mQ), 0, 1);
  const equilibriumErrorPct =
    (Math.max(Math.abs(state.r[0]), Math.abs(state.r[1]), Math.abs(state.r[2])) / 4) * 100;
  const overturningUnstable = clearlyUnstable || (!converged && equilibriumErrorPct > 0.5) || equilibriumErrorPct > 0.5;

  const qGrid = gridZ.map((z) => gridX.map((x) => Math.max(0, a + b * x + c * z)));

  return {
    qMax,
    qMin,
    qAvg,
    ex_m: ex,
    ez_m: ez,
    kernRatio,
    isPartialContact: true,
    contactAreaRatio,
    overturningUnstable,
    equilibriumErrorPct,
    gridX,
    gridZ,
    qGrid,
    plane: { a, b, c },
  };
}

/** Integrate nonnegative plane q(x,z) = max(0, a + b*x + c*z) over [x1,x2] x [z1,z2] */
function integratePressurePlane(
  plane: PlaneCoeffs,
  x1: number,
  x2: number,
  z1: number,
  z2: number,
  momentRefX?: number,
  momentRefZ?: number,
  samples = 24
): { force_kN: number; momentX_kNm: number; momentZ_kNm: number } {
  if (x2 <= x1 + 1e-9 || z2 <= z1 + 1e-9) {
    return { force_kN: 0, momentX_kNm: 0, momentZ_kNm: 0 };
  }
  const dx = (x2 - x1) / samples;
  const dz = (z2 - z1) / samples;
  const dA = dx * dz;
  const rx = momentRefX ?? 0;
  const rz = momentRefZ ?? 0;
  let force = 0;
  let mX = 0;
  let mZ = 0;
  for (let j = 0; j < samples; j++) {
    const z = z1 + (j + 0.5) * dz;
    const base = plane.a + plane.c * z;
    for (let i = 0; i < samples; i++) {
      const x = x1 + (i + 0.5) * dx;
      const q = base + plane.b * x;
      if (q > 0) {
        const df = q * dA;
        force += df;
        mX += df * (x - rx);
        mZ += df * (z - rz);
      }
    }
  }
  return { force_kN: force, momentX_kNm: mX, momentZ_kNm: mZ };
}

/** Integrate arbitrary 2D gridded soil pressure qGrid[iz][ix] over [x1,x2] x [z1,z2] */
function integratePressureGrid(
  gridX: number[],
  gridZ: number[],
  qGrid: number[][],
  x1: number,
  x2: number,
  z1: number,
  z2: number,
  momentRefX = 0,
  momentRefZ = 0
): { force_kN: number; momentX_kNm: number; momentZ_kNm: number } {
  if (x2 <= x1 + 1e-9 || z2 <= z1 + 1e-9 || gridX.length < 2 || gridZ.length < 2) {
    return { force_kN: 0, momentX_kNm: 0, momentZ_kNm: 0 };
  }
  const nx = gridX.length;
  const nz = gridZ.length;
  const xMin = gridX[0];
  const xMax = gridX[nx - 1];
  const zMin = gridZ[0];
  const zMax = gridZ[nz - 1];
  const dxG = (xMax - xMin) / (nx - 1);
  const dzG = (zMax - zMin) / (nz - 1);

  const sampleBilinear = (x: number, z: number): number => {
    const fx = clamp((x - xMin) / Math.max(1e-9, dxG), 0, nx - 1 - 1e-9);
    const fz = clamp((z - zMin) / Math.max(1e-9, dzG), 0, nz - 1 - 1e-9);
    const ix = Math.floor(fx);
    const iz = Math.floor(fz);
    const tx = fx - ix;
    const tz = fz - iz;
    const q00 = qGrid[iz][ix];
    const q10 = qGrid[iz][ix + 1];
    const q01 = qGrid[iz + 1][ix];
    const q11 = qGrid[iz + 1][ix + 1];
    return (
      (1 - tx) * (1 - tz) * q00 +
      tx * (1 - tz) * q10 +
      (1 - tx) * tz * q01 +
      tx * tz * q11
    );
  };

  const samples = 20;
  const dx = (x2 - x1) / samples;
  const dz = (z2 - z1) / samples;
  const dA = dx * dz;
  let force = 0;
  let mX = 0;
  let mZ = 0;
  for (let j = 0; j < samples; j++) {
    const z = z1 + (j + 0.5) * dz;
    for (let i = 0; i < samples; i++) {
      const x = x1 + (i + 0.5) * dx;
      const q = Math.max(0, sampleBilinear(x, z));
      const df = q * dA;
      force += df;
      mX += df * (x - momentRefX);
      mZ += df * (z - momentRefZ);
    }
  }
  return { force_kN: force, momentX_kNm: mX, momentZ_kNm: mZ };
}

// ---------------------------------------------------------------------------
// SHARED TWO-WAY PUNCHING SHEAR CHECK — IS 456:2000 CL. 31.6 (WITH CLIPPING)
// ---------------------------------------------------------------------------

/**
 * Checks two-way punching shear at d/2 around a rectangular column with automatic
 * 4-sided (interior), 3-sided (edge), and 2-sided (corner) critical perimeter clipping
 * plus unbalanced biaxial moment transfer.
 */
export function checkPunchingShearIS456(params: {
  columnId: string;
  colX_m: number;
  colZ_m: number;
  colB_mm: number;
  colH_mm: number;
  slabL_m: number;
  slabB_m: number;
  dAvg_mm: number;
  fck_MPa: number;
  Pu_kN: number;
  Mux_kNm?: number;
  Muz_kNm?: number;
  soilIntegralInside: (x1: number, x2: number, z1: number, z2: number, refX: number, refZ: number) => {
    force_kN: number;
    momentX_kNm: number;
    momentZ_kNm: number;
  };
}): PunchingShearResult {
  const {
    columnId,
    colX_m,
    colZ_m,
    colB_mm,
    colH_mm,
    slabL_m,
    slabB_m,
    dAvg_mm,
    fck_MPa,
    Pu_kN,
  } = params;
  const Mux = params.Mux_kNm ?? 0;
  const Muz = params.Muz_kNm ?? 0;
  const cB = Math.max(0.05, colB_mm / 1000);
  const cH = Math.max(0.05, colH_mm / 1000);
  const d_mm = Math.max(50, dAvg_mm);
  const d_m = d_mm / 1000;

  const halfL = slabL_m / 2;
  const halfB = slabB_m / 2;
  const idealXMin = colX_m - cB / 2 - d_m / 2;
  const idealXMax = colX_m + cB / 2 + d_m / 2;
  const idealZMin = colZ_m - cH / 2 - d_m / 2;
  const idealZMax = colZ_m + cH / 2 + d_m / 2;

  const openLeft = idealXMin <= -halfL + 1e-4;
  const openRight = idealXMax >= halfL - 1e-4;
  const openBottom = idealZMin <= -halfB + 1e-4;
  const openTop = idealZMax >= halfB - 1e-4;

  const xMin = openLeft ? -halfL : idealXMin;
  const xMax = openRight ? halfL : idealXMax;
  const zMin = openBottom ? -halfB : idealZMin;
  const zMax = openTop ? halfB : idealZMax;

  interface Segment {
    x1: number;
    z1: number;
    x2: number;
    z2: number;
    horiz: boolean; // parallel to X
  }
  const segs: Segment[] = [];
  if (!openLeft) segs.push({ x1: xMin, z1: zMin, x2: xMin, z2: zMax, horiz: false });
  if (!openRight) segs.push({ x1: xMax, z1: zMin, x2: xMax, z2: zMax, horiz: false });
  if (!openBottom) segs.push({ x1: xMin, z1: zMin, x2: xMax, z2: zMin, horiz: true });
  if (!openTop) segs.push({ x1: xMin, z1: zMax, x2: xMax, z2: zMax, horiz: true });

  // Safety fallback if footing is barely larger than column
  const activeSides = segs.length;
  const condition: PunchingShearResult['condition'] =
    activeSides >= 4 ? 'Interior' : activeSides === 3 ? 'Edge' : 'Corner';

  const b1_mm = Math.max(1, (xMax - xMin) * 1000);
  const b2_mm = Math.max(1, (zMax - zMin) * 1000);

  let b0_mm = 0;
  let sumX = 0;
  let sumZ = 0;
  for (const s of segs) {
    const len_mm = Math.hypot(s.x2 - s.x1, s.z2 - s.z1) * 1000;
    b0_mm += len_mm;
    sumX += len_mm * ((s.x1 + s.x2) / 2);
    sumZ += len_mm * ((s.z1 + s.z2) / 2);
  }
  const centroidX_m = b0_mm > 1e-6 ? sumX / b0_mm : colX_m;
  const centroidZ_m = b0_mm > 1e-6 ? sumZ / b0_mm : colZ_m;

  // Polar moments of inertia Jcx, Jcz of active shear perimeter segments (mm^4)
  let jcX_mm4 = 0;
  let jcZ_mm4 = 0;
  let maxArmX_mm = 0;
  let maxArmZ_mm = 0;
  for (const s of segs) {
    const len_mm = Math.hypot(s.x2 - s.x1, s.z2 - s.z1) * 1000;
    const xm_mm = ((s.x1 + s.x2) / 2 - centroidX_m) * 1000;
    const zm_mm = ((s.z1 + s.z2) / 2 - centroidZ_m) * 1000;
    if (s.horiz) {
      jcX_mm4 += (d_mm * Math.pow(len_mm, 3)) / 12 + d_mm * len_mm * xm_mm * xm_mm;
      jcZ_mm4 += (len_mm * Math.pow(d_mm, 3)) / 12 + d_mm * len_mm * zm_mm * zm_mm;
    } else {
      jcX_mm4 += (len_mm * Math.pow(d_mm, 3)) / 12 + d_mm * len_mm * xm_mm * xm_mm;
      jcZ_mm4 += (d_mm * Math.pow(len_mm, 3)) / 12 + d_mm * len_mm * zm_mm * zm_mm;
    }
    maxArmX_mm = Math.max(
      maxArmX_mm,
      Math.abs(s.x1 - centroidX_m) * 1000,
      Math.abs(s.x2 - centroidX_m) * 1000
    );
    maxArmZ_mm = Math.max(
      maxArmZ_mm,
      Math.abs(s.z1 - centroidZ_m) * 1000,
      Math.abs(s.z2 - centroidZ_m) * 1000
    );
  }

  const soilInside = params.soilIntegralInside(xMin, xMax, zMin, zMax, centroidX_m, centroidZ_m);
  const Vu_kN = Math.max(0, Pu_kN - soilInside.force_kN);
  const MuxUnbal_kNm = Mux + Pu_kN * (colX_m - centroidX_m) - soilInside.momentX_kNm;
  const MuzUnbal_kNm = Muz + Pu_kN * (colZ_m - centroidZ_m) - soilInside.momentZ_kNm;

  const gammaVx = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b1_mm / b2_mm));
  const gammaVz = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b2_mm / b1_mm));

  // IS 456 Cl. 31.6.3.1 punching shear strength
  const betaC = Math.min(colB_mm, colH_mm) / Math.max(1, Math.max(colB_mm, colH_mm));
  const ks = Math.min(0.5 + betaC, 1.0);
  const tauCPrime_MPa = 0.25 * Math.sqrt(Math.max(15, fck_MPa));
  const limit_MPa = ks * tauCPrime_MPa;

  if (b0_mm < 1e-3 || activeSides === 0) {
    return {
      columnId,
      condition,
      activeSides,
      dAvg_mm: d_mm,
      b0_mm: 0,
      b1_mm,
      b2_mm,
      centroidX_m,
      centroidZ_m,
      Vu_kN,
      MuxUnbal_kNm,
      MuzUnbal_kNm,
      gammaVx,
      gammaVz,
      jcX_mm4: 0,
      jcZ_mm4: 0,
      directStress_MPa: Vu_kN > 1e-3 ? 99 : 0,
      momentStress_MPa: 0,
      tauV_MPa: Vu_kN > 1e-3 ? 99 : 0,
      ks,
      tauCPrime_MPa,
      limit_MPa,
      ratio: Vu_kN > 1e-3 ? 99 : 0,
      status: Vu_kN > 1e-3 ? 'FAIL' : 'PASS',
    };
  }

  const directStress_MPa = (Vu_kN * 1000) / (b0_mm * d_mm);
  const stressMx = jcX_mm4 > 1e-3 ? (gammaVx * Math.abs(MuxUnbal_kNm) * 1e6 * maxArmX_mm) / jcX_mm4 : 0;
  const stressMz = jcZ_mm4 > 1e-3 ? (gammaVz * Math.abs(MuzUnbal_kNm) * 1e6 * maxArmZ_mm) / jcZ_mm4 : 0;
  const momentStress_MPa = stressMx + stressMz;
  const tauV_MPa = directStress_MPa + momentStress_MPa;
  const ratio = safeDiv(tauV_MPa, limit_MPa, 99);

  return {
    columnId,
    condition,
    activeSides,
    dAvg_mm: d_mm,
    b0_mm,
    b1_mm,
    b2_mm,
    centroidX_m,
    centroidZ_m,
    Vu_kN,
    MuxUnbal_kNm,
    MuzUnbal_kNm,
    gammaVx,
    gammaVz,
    jcX_mm4,
    jcZ_mm4,
    directStress_MPa,
    momentStress_MPa,
    tauV_MPa,
    ks,
    tauCPrime_MPa,
    limit_MPa,
    ratio,
    status: tauV_MPa <= limit_MPa + 1e-6 ? 'PASS' : 'FAIL',
  };
}

// ---------------------------------------------------------------------------
// 4. ISOLATED PAD FOOTING IS-CODE DESIGNER — IS 456:2000
// ---------------------------------------------------------------------------

export interface PadFootingInput {
  L_m: number;
  B_m: number;
  D_mm: number;
  soilAbove_m?: number;
  Df_m?: number;
  colB_mm: number; // along X
  colH_mm: number; // along Z
  colOffsetX_m?: number;
  colOffsetZ_m?: number;
  fck_MPa?: number;
  fy_MPa?: number;
  gammaConc_kNm3?: number;
  gammaSoil_kNm3?: number;
  cover_mm?: number;
  barDiaX_mm?: number;
  barDiaZ_mm?: number;
  xBarIsOuter?: boolean;
  exposureCondition?: ExposureCondition;
  soil: SoilProfileParams;
  loadSet?: FoundationLoadSet;
  slsLoads?: FoundationLoadCase[];
  ulsLoads?: FoundationLoadCase[];
  P_kN?: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
}

export interface PadFootingResult {
  geometry: {
    L_m: number;
    B_m: number;
    D_mm: number;
    soilAbove_m: number;
    Df_m: number;
    colB_mm: number;
    colH_mm: number;
    colOffsetX_m: number;
    colOffsetZ_m: number;
    cover_mm: number;
    dx_mm: number;
    dz_mm: number;
    dAvg_mm: number;
    xBarIsOuter: boolean;
  };
  bearingCapacity: BearingCapacityResult;
  settlement: SettlementResult;
  slsPressure: BiaxialPressureResult;
  ulsPressure: BiaxialPressureResult;
  governingSlsCombo: string;
  governingUlsCombo: string;
  sbcAllowableGoverning_kPa: number;
  flexure: {
    Mux_kNm: number;
    Muz_kNm: number;
    MuLimX_kNm: number;
    MuLimZ_kNm: number;
    astMinX_mm2: number;
    astMinZ_mm2: number;
    astReqX_mm2: number;
    astReqZ_mm2: number;
    barsX: BarSpacingSpec;
    barsZ: BarSpacingSpec;
    centralBandAxis: 'X' | 'Z' | 'None';
    centralBandFraction: number;
    centralBandWidth_m: number;
    centralBandBars?: BarSpacingSpec;
    outerBandBars?: BarSpacingSpec;
  };
  oneWayShear: {
    VuX_kN: number;
    tauVX_MPa: number;
    tauCX_MPa: number;
    tauCMax_MPa: number;
    ksFactor: number;
    statusX: 'PASS' | 'FAIL';
    VuZ_kN: number;
    tauVZ_MPa: number;
    tauCZ_MPa: number;
    statusZ: 'PASS' | 'FAIL';
  };
  punchingShear: PunchingShearResult;
  bearingAndDowels: {
    A1_mm2: number;
    A2_mm2: number;
    sqrtRatio: number;
    bearingDemand_MPa: number;
    bearingLimit_MPa: number;
    dowelAreaReq_mm2: number;
    dowelCount: number;
    dowelDiaMm: number;
    dowelAreaProv_mm2: number;
    status: 'PASS' | 'FAIL';
  };
  developmentLength: {
    LdX_mm: number;
    availX_mm: number;
    hookedAvailX_mm: number;
    statusX: 'PASS' | 'FAIL';
    LdZ_mm: number;
    availZ_mm: number;
    hookedAvailZ_mm: number;
    statusZ: 'PASS' | 'FAIL';
  };
  stability: {
    fosSlideMin: number;
    fosSlideReq: number;
    slideStatus: 'PASS' | 'FAIL';
    fosOverturnXMin: number;
    fosOverturnZMin: number;
    fosOverturnReq: number;
    overturnStatus: 'PASS' | 'FAIL';
    minContactAreaRatio: number;
  };
  crackWidth: {
    wCrX_mm: number;
    wCrZ_mm: number;
    limit_mm: number;
    status: 'PASS' | 'FAIL';
  };
  quantities: {
    concreteVol_m3: number;
    excavationVol_m3: number;
    formworkArea_m2: number;
    rebarWeightKg: number;
  };
  bbsRows: BbsRow[];
  profileX: SectionProfilePoint[];
  profileZ: SectionProfilePoint[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
  optimizedParams?: {
    fck_MPa: number;
    barDiaX_mm: number;
    barDiaZ_mm: number;
    soilAbove_m: number;
  };
  optimizedNotes?: string[];
}

/**
 * Full IS 456:2000 + IS 6403:1981 + IS 8009:1976 + IS 1904:1986 isolated rectangular pad footing design.
 */
export function designIsolatedPadIS456(input: PadFootingInput): PadFootingResult {
  const L = Math.max(0.4, input.L_m);
  const B = Math.max(0.4, input.B_m);
  const D_mm = Math.max(100, input.D_mm);
  const D_m = D_mm / 1000;
  const soilAbove_m = Math.max(0, input.soilAbove_m ?? 0.9);
  const Df_m = Math.max(D_m, input.Df_m ?? soilAbove_m + D_m);
  const colB_mm = Math.max(100, input.colB_mm);
  const colH_mm = Math.max(100, input.colH_mm);
  const cB = colB_mm / 1000;
  const cH = colH_mm / 1000;
  const colOffX = input.colOffsetX_m ?? 0;
  const colOffZ = input.colOffsetZ_m ?? 0;
  const fck = Math.max(15, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const gammaSoil = Math.max(10, input.gammaSoil_kNm3 ?? 18);
  const cover_mm = Math.max(40, input.cover_mm ?? 50);
  const barDiaX = input.barDiaX_mm ?? 12;
  const barDiaZ = input.barDiaZ_mm ?? 12;
  const exposure: ExposureCondition = input.exposureCondition ?? 'Moderate';

  const xBarIsOuter = input.xBarIsOuter ?? L >= B;
  const dx_mm = Math.max(50, xBarIsOuter ? D_mm - cover_mm - barDiaX / 2 : D_mm - cover_mm - barDiaZ - barDiaX / 2);
  const dz_mm = Math.max(50, xBarIsOuter ? D_mm - cover_mm - barDiaX - barDiaZ / 2 : D_mm - cover_mm - barDiaZ / 2);
  const dAvg_mm = (dx_mm + dz_mm) / 2;
  const dx_m = dx_mm / 1000;
  const dz_m = dz_mm / 1000;

  const { sls: slsCombos, uls: ulsCombos } = resolveLoadCases(input);
  const wConc = L * B * D_m * gammaConc;
  const wSoil = Math.max(0, L * B - cB * cH) * soilAbove_m * gammaSoil;
  const wSw = wConc + wSoil;

  // Geotechnical bearing capacity (IS 6403)
  const bearingCapacity = computeIS6403BearingCapacity(input.soil, B, L, Df_m, 0);
  const sbcBase = bearingCapacity.qAllowableUsed;
  const overburden = bearingCapacity.overburdenQ_kPa;

  // Soil shear sliding parameters (IS 1904 Cl. 17)
  const phiRad = (clamp(input.soil.phiDeg, 0, 50) * Math.PI) / 180;
  const mu = input.soil.frictionCoeff ?? clamp(Math.tan((2 / 3) * phiRad), 0.30, 0.65);
  const cAdhesion = (input.soil.adhesionFactor ?? 0.5) * Math.max(0, input.soil.c_kPa);

  // Evaluate all SLS load combos for bearing pressure, sliding, overturning, uplift
  let govSlsIdx = 0;
  let govSlsRatio = -1;
  let govSlsPress = solveZeroTensionBiaxialPressure(wSw, 0, 0, L, B, 25);
  let govSbcAllow = sbcBase;
  let minContactAreaRatio = 1.0;
  let fosSlideMin = 99;
  let fosSlideReqGov = 1.5;
  let fosOtXMin = 99;
  let fosOtZMin = 99;
  let fosOtReqGov = 1.4;
  let maxSlsQForSettlement = 0;

  for (let i = 0; i < slsCombos.length; i++) {
    const lc = slsCombos[i];
    const isLat = Boolean(lc.isLateral);
    const swFac = isLat && lc.name.startsWith('0.9') ? 0.9 : 1.0;
    const pTot = lc.P_kN + swFac * wSw;
    const mxBase = (lc.Mx_kNm ?? 0) + lc.P_kN * colOffX + (lc.Hx_kN ?? 0) * D_m;
    const mzBase = (lc.Mz_kNm ?? 0) + lc.P_kN * colOffZ + (lc.Hz_kN ?? 0) * D_m;
    const press = solveZeroTensionBiaxialPressure(pTot, mxBase, mzBase, L, B, 25);
    const sbcAllow = isLat ? sbcBase * 1.25 : sbcBase;
    // Gross safe = allowed net SBC + overburden (matches pTot containing wSw)
    const grossAllow = sbcAllow + overburden;
    const ratio = safeDiv(press.qMax, grossAllow, 99);

    if (ratio > govSlsRatio) {
      govSlsRatio = ratio;
      govSlsIdx = i;
      govSlsPress = press;
      govSbcAllow = sbcAllow;
    }
    if (!isLat) {
      maxSlsQForSettlement = Math.max(maxSlsQForSettlement, Math.max(0, press.qAvg - overburden));
    }
    minContactAreaRatio = Math.min(minContactAreaRatio, press.contactAreaRatio);

    // Sliding check
    const Hres = Math.hypot(lc.Hx_kN ?? 0, lc.Hz_kN ?? 0);
    const Aeff = L * B * press.contactAreaRatio;
    const Fres = mu * Math.max(0, pTot) + cAdhesion * Aeff;
    const fSlide = Hres < 1e-6 ? 99 : Fres / Hres;
    const fSlideReq = isLat ? 1.2 : 1.5;
    if (fSlide / fSlideReq < fosSlideMin / fosSlideReqGov) {
      fosSlideMin = fSlide;
      fosSlideReqGov = fSlideReq;
    }

    // Overturning check about X & Z footing edges
    const mxApply = (lc.Mx_kNm ?? 0) + (lc.Hx_kN ?? 0) * D_m;
    const mzApply = (lc.Mz_kNm ?? 0) + (lc.Hz_kN ?? 0) * D_m;
    const sX = mxApply >= 0 ? 1 : -1;
    const sZ = mzApply >= 0 ? 1 : -1;
    const mResX = Math.max(0, lc.P_kN * (L / 2 - sX * colOffX) + swFac * wSw * (L / 2));
    const mResZ = Math.max(0, lc.P_kN * (B / 2 - sZ * colOffZ) + swFac * wSw * (B / 2));
    const mOtX = Math.abs(mxApply);
    const mOtZ = Math.abs(mzApply);
    const fOtX = mOtX < 1e-6 ? 99 : mResX / mOtX;
    const fOtZ = mOtZ < 1e-6 ? 99 : mResZ / mOtZ;
    const fOtReq = isLat ? 1.2 : 1.4;
    if (Math.min(fOtX, fOtZ) / fOtReq < Math.min(fosOtXMin, fosOtZMin) / fosOtReqGov) {
      fosOtXMin = fOtX;
      fosOtZMin = fOtZ;
      fosOtReqGov = fOtReq;
    }
  }

  // Settlement check (IS 8009 Part 1)
  const inferredSoilType: SoilClassification =
    input.soil.soilType ?? (input.soil.phiDeg >= 20 ? 'Sand' : 'Clay');
  const settlement = computeIS8009Settlement({
    qNet_kPa: maxSlsQForSettlement > 0 ? maxSlsQForSettlement : Math.max(0, govSlsPress.qAvg - overburden),
    B_m: B,
    L_m: L,
    Df_m,
    soilType: inferredSoilType,
    foundationType: 'Isolated',
    Es_kPa: input.soil.Es_kPa,
    nu: input.soil.nu,
    isRigid: true,
    gamma_kNm3: input.soil.gamma_kNm3,
    gammaSat_kNm3: input.soil.gammaSat_kNm3,
    gwtDepth_m: input.soil.gwtDepth_m,
  });

  // Column face coordinates
  const xL = colOffX - cB / 2;
  const xR = colOffX + cB / 2;
  const zB = colOffZ - cH / 2;
  const zT = colOffZ + cH / 2;

  // Evaluate all ULS combinations for flexure, 1-way shear, punching shear, bearing
  let govUlsIdx = 0;
  let govUlsScore = -1;
  let govUlsPress = solveZeroTensionBiaxialPressure(Math.max(0, ulsCombos[0].P_kN), 0, 0, L, B, 25);
  let Mux_kNm = 0;
  let Muz_kNm = 0;
  let VuX_kN = 0;
  let VuZ_kN = 0;
  let maxPu_kN = 0;
  let govPunch: PunchingShearResult | null = null;

  for (let i = 0; i < ulsCombos.length; i++) {
    const lc = ulsCombos[i];
    const pu = Math.max(0, lc.P_kN);
    maxPu_kN = Math.max(maxPu_kN, pu);
    const mxBase = (lc.Mx_kNm ?? 0) + pu * colOffX + (lc.Hx_kN ?? 0) * D_m;
    const mzBase = (lc.Mz_kNm ?? 0) + pu * colOffZ + (lc.Hz_kN ?? 0) * D_m;
    const press = solveZeroTensionBiaxialPressure(pu, mxBase, mzBase, L, B, 25);

    const mRight = integratePressurePlane(press.plane, xR, L / 2, -B / 2, B / 2, xR, 0);
    const mLeft = integratePressurePlane(press.plane, -L / 2, xL, -B / 2, B / 2, xL, 0);
    const mux = Math.max(Math.abs(mRight.momentX_kNm), Math.abs(mLeft.momentX_kNm));

    const mTop = integratePressurePlane(press.plane, -L / 2, L / 2, zT, B / 2, 0, zT);
    const mBot = integratePressurePlane(press.plane, -L / 2, L / 2, -B / 2, zB, 0, zB);
    const muz = Math.max(Math.abs(mTop.momentZ_kNm), Math.abs(mBot.momentZ_kNm));

    const vRight = integratePressurePlane(press.plane, xR + dx_m, L / 2, -B / 2, B / 2);
    const vLeft = integratePressurePlane(press.plane, -L / 2, xL - dx_m, -B / 2, B / 2);
    const vx = Math.max(vRight.force_kN, vLeft.force_kN);

    const vTop = integratePressurePlane(press.plane, -L / 2, L / 2, zT + dz_m, B / 2);
    const vBot = integratePressurePlane(press.plane, -L / 2, L / 2, -B / 2, zB - dz_m);
    const vz = Math.max(vTop.force_kN, vBot.force_kN);

    const punch = checkPunchingShearIS456({
      columnId: 'C1',
      colX_m: colOffX,
      colZ_m: colOffZ,
      colB_mm,
      colH_mm,
      slabL_m: L,
      slabB_m: B,
      dAvg_mm,
      fck_MPa: fck,
      Pu_kN: pu,
      Mux_kNm: (lc.Mx_kNm ?? 0) + (lc.Hx_kN ?? 0) * D_m,
      Muz_kNm: (lc.Mz_kNm ?? 0) + (lc.Hz_kN ?? 0) * D_m,
      soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
        integratePressurePlane(press.plane, x1, x2, z1, z2, rx, rz, 20),
    });

    Mux_kNm = Math.max(Mux_kNm, mux);
    Muz_kNm = Math.max(Muz_kNm, muz);
    VuX_kN = Math.max(VuX_kN, vx);
    VuZ_kN = Math.max(VuZ_kN, vz);

    if (!govPunch || punch.ratio > govPunch.ratio) {
      govPunch = punch;
    }

    const score = mux + muz + vx + vz + punch.ratio * 500;
    if (score > govUlsScore) {
      govUlsScore = score;
      govUlsIdx = i;
      govUlsPress = press;
    }
  }

  const punchingShear = govPunch!;

  // Flexure design (separate dx, dz!)
  const minRatio = getIS456MinSteelRatio(fy);
  const astMinX_mm2 = minRatio * (B * 1000) * D_mm;
  const astMinZ_mm2 = minRatio * (L * 1000) * D_mm;
  const flexX = solveIS456Flexure(Mux_kNm, B * 1000, dx_mm, fck, fy);
  const flexZ = solveIS456Flexure(Muz_kNm, L * 1000, dz_mm, fck, fy);
  const astReqX_mm2 = Math.max(astMinX_mm2, flexX.AstReq_mm2);
  const astReqZ_mm2 = Math.max(astMinZ_mm2, flexZ.AstReq_mm2);

  const barsX = selectBarSpacing(astReqX_mm2 / B, dx_mm, barDiaX);
  const barsZ = selectBarSpacing(astReqZ_mm2 / L, dz_mm, barDiaZ);

  // Central band concentration (IS 456:2000 Cl. 34.3.1)
  const beta = Math.max(L, B) / Math.min(L, B);
  const centralBandFraction = beta > 1.01 ? 2 / (beta + 1) : 1.0;
  let centralBandAxis: 'X' | 'Z' | 'None' = 'None';
  let centralBandWidth_m = Math.min(L, B);
  let centralBandBars: BarSpacingSpec | undefined;
  let outerBandBars: BarSpacingSpec | undefined;

  if (beta > 1.05) {
    const shortSide = Math.min(L, B);
    const outerWidth = Math.max(0.1, Math.max(L, B) - shortSide);
    centralBandWidth_m = shortSide;
    if (L > B) {
      // Short direction is Z (bars running along Z distributed across L)
      centralBandAxis = 'Z';
      const astCentralPm = (astReqZ_mm2 * centralBandFraction) / shortSide;
      const astOuterPm = (astReqZ_mm2 * (1 - centralBandFraction)) / outerWidth;
      centralBandBars = selectBarSpacing(astCentralPm, dz_mm, barsZ.diaMm);
      outerBandBars = selectBarSpacing(Math.max(minRatio * 1000 * D_mm, astOuterPm), dz_mm, barsZ.diaMm);
    } else {
      centralBandAxis = 'X';
      const astCentralPm = (astReqX_mm2 * centralBandFraction) / shortSide;
      const astOuterPm = (astReqX_mm2 * (1 - centralBandFraction)) / outerWidth;
      centralBandBars = selectBarSpacing(astCentralPm, dx_mm, barsX.diaMm);
      outerBandBars = selectBarSpacing(Math.max(minRatio * 1000 * D_mm, astOuterPm), dx_mm, barsX.diaMm);
    }
  }

  // One-way shear (IS 456 Table 19 & Table 20, separate dx/dz & pt!)
  const ksFactor = getIS456SlabShearFactor(D_mm);
  const tauCMax_MPa = getIS456TauCMax(fck);
  const ptX = (barsX.astProvided_mm2pm / (1000 * dx_mm)) * 100;
  const ptZ = (barsZ.astProvided_mm2pm / (1000 * dz_mm)) * 100;
  const tauCX_MPa = ksFactor * getIS456TauC(fck, ptX);
  const tauCZ_MPa = ksFactor * getIS456TauC(fck, ptZ);
  const tauVX_MPa = (VuX_kN * 1000) / (B * 1000 * dx_mm);
  const tauVZ_MPa = (VuZ_kN * 1000) / (L * 1000 * dz_mm);
  const statusX: 'PASS' | 'FAIL' = tauVX_MPa <= Math.min(tauCX_MPa, tauCMax_MPa) + 1e-6 ? 'PASS' : 'FAIL';
  const statusZ: 'PASS' | 'FAIL' = tauVZ_MPa <= Math.min(tauCZ_MPa, tauCMax_MPa) + 1e-6 ? 'PASS' : 'FAIL';

  // Bearing stress & column dowels (IS 456 Cl. 34.4)
  const A2_mm2 = colB_mm * colH_mm;
  const x1Lo = Math.max(-L / 2, xL - 2 * D_m);
  const x1Hi = Math.min(L / 2, xR + 2 * D_m);
  const z1Lo = Math.max(-B / 2, zB - 2 * D_m);
  const z1Hi = Math.min(B / 2, zT + 2 * D_m);
  const A1_mm2 = Math.max(A2_mm2, (x1Hi - x1Lo) * (z1Hi - z1Lo) * 1e6);
  const sqrtRatio = Math.min(2.0, Math.sqrt(A1_mm2 / A2_mm2));
  const bearingLimit_MPa = 0.45 * fck * sqrtRatio;
  const bearingDemand_MPa = (maxPu_kN * 1000) / A2_mm2;
  const excessForceN = Math.max(0, maxPu_kN * 1000 - bearingLimit_MPa * A2_mm2);
  const dowelStressReq = excessForceN / Math.max(100, 0.67 * fy);
  const dowelMin = 0.005 * A2_mm2;
  const dowelAreaReq_mm2 = Math.max(dowelMin, dowelStressReq);
  const dowelDiaMm = dowelAreaReq_mm2 > 1200 ? 16 : 12;
  const dowelCount = Math.max(4, Math.ceil(dowelAreaReq_mm2 / barArea_mm2(dowelDiaMm)));
  const dowelAreaProv_mm2 = dowelCount * barArea_mm2(dowelDiaMm);

  // Development length (IS 456 Cl. 26.2.1 & bend anchorage 8*phi)
  const LdX_mm = getIS456DevelopmentLength(barsX.diaMm, fy, fck);
  const LdZ_mm = getIS456DevelopmentLength(barsZ.diaMm, fy, fck);
  const availX_mm = Math.max(0, Math.min(L / 2 - xR, xL - (-L / 2)) * 1000 - cover_mm);
  const availZ_mm = Math.max(0, Math.min(B / 2 - zT, zB - (-B / 2)) * 1000 - cover_mm);
  const verticalLegX_mm = Math.max(0, D_mm - 2 * cover_mm - barsX.diaMm);
  const verticalLegZ_mm = Math.max(0, D_mm - 2 * cover_mm - barsZ.diaMm);
  const hookedAvailX_mm = availX_mm + Math.min(verticalLegX_mm, 12 * barsX.diaMm) + 8 * barsX.diaMm;
  const hookedAvailZ_mm = availZ_mm + Math.min(verticalLegZ_mm, 12 * barsZ.diaMm) + 8 * barsZ.diaMm;
  const ldStatusX: 'PASS' | 'FAIL' = hookedAvailX_mm + 1 >= LdX_mm ? 'PASS' : 'FAIL';
  const ldStatusZ: 'PASS' | 'FAIL' = hookedAvailZ_mm + 1 >= LdZ_mm ? 'PASS' : 'FAIL';

  // Crack width under governing SLS combo (IS 456 Annex F)
  const slsGov = slsCombos[govSlsIdx];
  const slsPressPure = solveZeroTensionBiaxialPressure(
    Math.max(0, slsGov.P_kN),
    (slsGov.Mx_kNm ?? 0) + slsGov.P_kN * colOffX + (slsGov.Hx_kN ?? 0) * D_m,
    (slsGov.Mz_kNm ?? 0) + slsGov.P_kN * colOffZ + (slsGov.Hz_kN ?? 0) * D_m,
    L,
    B,
    25
  );
  const mSlsX =
    Math.max(
      Math.abs(integratePressurePlane(slsPressPure.plane, xR, L / 2, -B / 2, B / 2, xR, 0).momentX_kNm),
      Math.abs(integratePressurePlane(slsPressPure.plane, -L / 2, xL, -B / 2, B / 2, xL, 0).momentX_kNm)
    ) / B;
  const mSlsZ =
    Math.max(
      Math.abs(integratePressurePlane(slsPressPure.plane, -L / 2, L / 2, zT, B / 2, 0, zT).momentZ_kNm),
      Math.abs(integratePressurePlane(slsPressPure.plane, -L / 2, L / 2, -B / 2, zB, 0, zB).momentZ_kNm)
    ) / L;
  const crackLimit = getCrackWidthLimit(exposure);
  const wCrX_mm = computeIS456CrackWidth(
    mSlsX, D_mm, dx_mm, cover_mm, barsX.diaMm, barsX.spacingMm, barsX.astProvided_mm2pm, fck
  );
  const wCrZ_mm = computeIS456CrackWidth(
    mSlsZ, D_mm, dz_mm, cover_mm, barsZ.diaMm, barsZ.spacingMm, barsZ.astProvided_mm2pm, fck
  );

  // Build 1D BMD/SFD/Pressure profiles along X and Z from governing ULS plane
  const nProf = 25;
  const profileX: SectionProfilePoint[] = [];
  const profileZ: SectionProfilePoint[] = [];
  for (let i = 0; i < nProf; i++) {
    const x = -L / 2 + (i / (nProf - 1)) * L;
    const qStrip = integratePressurePlane(govUlsPress.plane, Math.max(-L / 2, x - 0.02), Math.min(L / 2, x + 0.02), -B / 2, B / 2, 0, 0, 8).force_kN / Math.max(0.01, Math.min(L / 2, x + 0.02) - Math.max(-L / 2, x - 0.02)) / B;
    const secL = integratePressurePlane(govUlsPress.plane, -L / 2, x, -B / 2, B / 2, x, 0, 12);
    const secR = integratePressurePlane(govUlsPress.plane, x, L / 2, -B / 2, B / 2, x, 0, 12);
    const isRight = x >= colOffX;
    profileX.push({
      pos_m: x,
      q_kPa: qStrip,
      Mu_kNm: isRight ? Math.abs(secR.momentX_kNm) : Math.abs(secL.momentX_kNm),
      Vu_kN: isRight ? secR.force_kN : -secL.force_kN,
    });

    const z = -B / 2 + (i / (nProf - 1)) * B;
    const qStripZ = integratePressurePlane(govUlsPress.plane, -L / 2, L / 2, Math.max(-B / 2, z - 0.02), Math.min(B / 2, z + 0.02), 0, 0, 8).force_kN / Math.max(0.01, Math.min(B / 2, z + 0.02) - Math.max(-B / 2, z - 0.02)) / L;
    const secB = integratePressurePlane(govUlsPress.plane, -L / 2, L / 2, -B / 2, z, 0, z, 12);
    const secT = integratePressurePlane(govUlsPress.plane, -L / 2, L / 2, z, B / 2, 0, z, 12);
    const isTop = z >= colOffZ;
    profileZ.push({
      pos_m: z,
      q_kPa: qStripZ,
      Mu_kNm: isTop ? Math.abs(secT.momentZ_kNm) : Math.abs(secB.momentZ_kNm),
      Vu_kN: isTop ? secT.force_kN : -secB.force_kN,
    });
  }

  // BBS & quantities
  const bbsRows: BbsRow[] = [];
  const hookLegX = Math.max(0, Math.min(verticalLegX_mm, 12 * barsX.diaMm));
  const cutX = Math.round((L * 1000 - 2 * cover_mm) + 2 * hookLegX);
  if (centralBandAxis === 'X' && centralBandBars && outerBandBars) {
    const cntCentralX = Math.floor((centralBandWidth_m * 1000) / centralBandBars.spacingMm) + 1;
    const outerSpanX_mm = Math.max(0, (B - centralBandWidth_m) * 1000 - 2 * cover_mm);
    const cntOuterX = Math.max(2, Math.floor(outerSpanX_mm / outerBandBars.spacingMm));
    bbsRows.push({
      mark: 'BX1',
      description: 'Bottom X bars (Central Band Cl. 34.3.1)',
      diaMm: centralBandBars.diaMm,
      shape: hookLegX > 0 ? 'U-Bar' : 'Straight',
      spacingMm: centralBandBars.spacingMm,
      count: cntCentralX,
      cuttingLengthMm: cutX,
      totalLengthM: (cntCentralX * cutX) / 1000,
      weightKg: (cntCentralX * cutX * barWeightPerM(centralBandBars.diaMm)) / 1000,
    });
    bbsRows.push({
      mark: 'BX2',
      description: 'Bottom X bars (Outer Bands)',
      diaMm: outerBandBars.diaMm,
      shape: hookLegX > 0 ? 'U-Bar' : 'Straight',
      spacingMm: outerBandBars.spacingMm,
      count: cntOuterX,
      cuttingLengthMm: cutX,
      totalLengthM: (cntOuterX * cutX) / 1000,
      weightKg: (cntOuterX * cutX * barWeightPerM(outerBandBars.diaMm)) / 1000,
    });
  } else {
    const countX = Math.floor((B * 1000 - 2 * cover_mm) / barsX.spacingMm) + 1;
    bbsRows.push({
      mark: 'BX1',
      description: 'Bottom bars parallel to X',
      diaMm: barsX.diaMm,
      shape: hookLegX > 0 ? 'U-Bar' : 'Straight',
      spacingMm: barsX.spacingMm,
      count: countX,
      cuttingLengthMm: cutX,
      totalLengthM: (countX * cutX) / 1000,
      weightKg: (countX * cutX * barWeightPerM(barsX.diaMm)) / 1000,
    });
  }

  const hookLegZ = Math.max(0, Math.min(verticalLegZ_mm, 12 * barsZ.diaMm));
  const cutZ = Math.round((B * 1000 - 2 * cover_mm) + 2 * hookLegZ);
  if (centralBandAxis === 'Z' && centralBandBars && outerBandBars) {
    const cntCentral = Math.floor((centralBandWidth_m * 1000) / centralBandBars.spacingMm) + 1;
    const outerSpan_mm = Math.max(0, (L - centralBandWidth_m) * 1000 - 2 * cover_mm);
    const cntOuter = Math.max(2, Math.floor(outerSpan_mm / outerBandBars.spacingMm));
    bbsRows.push({
      mark: 'BZ1',
      description: 'Bottom Z bars (Central Band Cl. 34.3.1)',
      diaMm: centralBandBars.diaMm,
      shape: hookLegZ > 0 ? 'U-Bar' : 'Straight',
      spacingMm: centralBandBars.spacingMm,
      count: cntCentral,
      cuttingLengthMm: cutZ,
      totalLengthM: (cntCentral * cutZ) / 1000,
      weightKg: (cntCentral * cutZ * barWeightPerM(centralBandBars.diaMm)) / 1000,
    });
    bbsRows.push({
      mark: 'BZ2',
      description: 'Bottom Z bars (Outer Bands)',
      diaMm: outerBandBars.diaMm,
      shape: hookLegZ > 0 ? 'U-Bar' : 'Straight',
      spacingMm: outerBandBars.spacingMm,
      count: cntOuter,
      cuttingLengthMm: cutZ,
      totalLengthM: (cntOuter * cutZ) / 1000,
      weightKg: (cntOuter * cutZ * barWeightPerM(outerBandBars.diaMm)) / 1000,
    });
  } else {
    const countZ = Math.floor((L * 1000 - 2 * cover_mm) / barsZ.spacingMm) + 1;
    bbsRows.push({
      mark: 'BZ1',
      description: 'Bottom bars parallel to Z',
      diaMm: barsZ.diaMm,
      shape: hookLegZ > 0 ? 'U-Bar' : 'Straight',
      spacingMm: barsZ.spacingMm,
      count: countZ,
      cuttingLengthMm: cutZ,
      totalLengthM: (countZ * cutZ) / 1000,
      weightKg: (countZ * cutZ * barWeightPerM(barsZ.diaMm)) / 1000,
    });
  }

  const dowelCut = Math.round(getIS456DevelopmentLength(dowelDiaMm, fy, fck) + D_mm - cover_mm + 300);
  bbsRows.push({
    mark: 'D1',
    description: 'Column starter dowels',
    diaMm: dowelDiaMm,
    shape: 'Dowel',
    count: dowelCount,
    cuttingLengthMm: dowelCut,
    totalLengthM: (dowelCount * dowelCut) / 1000,
    weightKg: (dowelCount * dowelCut * barWeightPerM(dowelDiaMm)) / 1000,
  });

  const rebarWeightKg = bbsRows.reduce((s, r) => s + r.weightKg, 0);
  const concreteVol_m3 = L * B * D_m;
  const excavationVol_m3 = (L + 0.6) * (B + 0.6) * (Df_m + 0.1);
  const formworkArea_m2 = 2 * (L + B) * D_m;

  // Assemble IS-code checks
  const checks: FoundationCheckItem[] = [
    makeCheck(
      'pad-min-depth',
      'Detailing',
      'Minimum edge thickness',
      'IS 456:2000 Cl. 34.1.2',
      150,
      D_mm,
      'mm'
    ),
    makeCheck(
      'pad-min-cover',
      'Detailing',
      'Minimum clear cover',
      'IS 456:2000 Cl. 26.4.2.2',
      50,
      cover_mm,
      'mm'
    ),
    makeCheck(
      'pad-sbc',
      'Geotechnical',
      'Maximum bearing pressure (gross)',
      slsCombos[govSlsIdx].isLateral ? 'IS 6403 / IS 1893 (+25% SBC)' : 'IS 6403:1981 Cl. 5.1.2',
      govSlsPress.qMax,
      govSbcAllow + overburden,
      'kPa',
      false,
      `Governing: ${slsCombos[govSlsIdx].name}`
    ),
    makeCheck(
      'pad-settlement',
      'Geotechnical',
      'Total foundation settlement',
      'IS 8009 (Pt 1) & IS 1904 Table 1',
      settlement.totalSettlement_mm,
      settlement.permissible_mm,
      'mm'
    ),
    makeCheck(
      'pad-contact',
      'Stability',
      'Minimum base contact ratio',
      'IS 1904:1986',
      0.5,
      minContactAreaRatio,
      'ratio',
      false,
      govSlsPress.overturningUnstable ? 'Overturning instability detected' : undefined
    ),
    makeFosCheck(
      'pad-sliding',
      'Stability',
      'Sliding stability FOS',
      'IS 1904:1986 Cl. 17',
      fosSlideMin,
      fosSlideReqGov
    ),
    makeFosCheck(
      'pad-overturn-x',
      'Stability',
      'Overturning stability FOS (X)',
      'IS 456:2000 Cl. 20.1',
      fosOtXMin,
      fosOtReqGov
    ),
    makeFosCheck(
      'pad-overturn-z',
      'Stability',
      'Overturning stability FOS (Z)',
      'IS 456:2000 Cl. 20.1',
      fosOtZMin,
      fosOtReqGov
    ),
    makeCheck(
      'pad-flex-x',
      'Flexure',
      'Moment capacity X (singly reinforced)',
      'IS 456:2000 Cl. 38.1',
      Mux_kNm,
      flexX.MuLim_kNm,
      'kNm'
    ),
    makeCheck(
      'pad-flex-z',
      'Flexure',
      'Moment capacity Z (singly reinforced)',
      'IS 456:2000 Cl. 38.1',
      Muz_kNm,
      flexZ.MuLim_kNm,
      'kNm'
    ),
    makeCheck(
      'pad-1way-x',
      'Shear',
      'One-way shear X at 1.0 dx',
      'IS 456 Table 19 & 20',
      tauVX_MPa,
      Math.min(tauCX_MPa, tauCMax_MPa),
      'MPa'
    ),
    makeCheck(
      'pad-1way-z',
      'Shear',
      'One-way shear Z at 1.0 dz',
      'IS 456 Table 19 & 20',
      tauVZ_MPa,
      Math.min(tauCZ_MPa, tauCMax_MPa),
      'MPa'
    ),
    makeCheck(
      'pad-punch',
      'Shear',
      `Two-way punching shear (${punchingShear.condition})`,
      'IS 456:2000 Cl. 31.6',
      punchingShear.tauV_MPa,
      punchingShear.limit_MPa,
      'MPa'
    ),
    makeCheck(
      'pad-bearing',
      'Detailing',
      'Column-footing bearing stress',
      'IS 456:2000 Cl. 34.4',
      bearingDemand_MPa,
      bearingLimit_MPa,
      'MPa'
    ),
    makeCheck(
      'pad-ld-x',
      'Detailing',
      'Development length X (hooked)',
      'IS 456:2000 Cl. 26.2.1',
      LdX_mm,
      hookedAvailX_mm,
      'mm'
    ),
    makeCheck(
      'pad-ld-z',
      'Detailing',
      'Development length Z (hooked)',
      'IS 456:2000 Cl. 26.2.1',
      LdZ_mm,
      hookedAvailZ_mm,
      'mm'
    ),
    makeCheck(
      'pad-crack',
      'Serviceability',
      'Surface crack width',
      'IS 456:2000 Annex F',
      Math.max(wCrX_mm, wCrZ_mm),
      crackLimit,
      'mm'
    ),
  ];

  const overallStatus: 'PASS' | 'FAIL' =
    checks.every((c) => c.status !== 'FAIL') && !govSlsPress.overturningUnstable ? 'PASS' : 'FAIL';

  return {
    geometry: {
      L_m: L,
      B_m: B,
      D_mm,
      soilAbove_m,
      Df_m,
      colB_mm,
      colH_mm,
      colOffsetX_m: colOffX,
      colOffsetZ_m: colOffZ,
      cover_mm,
      dx_mm,
      dz_mm,
      dAvg_mm,
      xBarIsOuter,
    },
    bearingCapacity,
    settlement,
    slsPressure: govSlsPress,
    ulsPressure: govUlsPress,
    governingSlsCombo: slsCombos[govSlsIdx].name,
    governingUlsCombo: ulsCombos[govUlsIdx].name,
    sbcAllowableGoverning_kPa: govSbcAllow,
    flexure: {
      Mux_kNm,
      Muz_kNm,
      MuLimX_kNm: flexX.MuLim_kNm,
      MuLimZ_kNm: flexZ.MuLim_kNm,
      astMinX_mm2,
      astMinZ_mm2,
      astReqX_mm2,
      astReqZ_mm2,
      barsX,
      barsZ,
      centralBandAxis,
      centralBandFraction,
      centralBandWidth_m,
      centralBandBars,
      outerBandBars,
    },
    oneWayShear: {
      VuX_kN,
      tauVX_MPa,
      tauCX_MPa,
      tauCMax_MPa,
      ksFactor,
      statusX,
      VuZ_kN,
      tauVZ_MPa,
      tauCZ_MPa,
      statusZ,
    },
    punchingShear,
    bearingAndDowels: {
      A1_mm2,
      A2_mm2,
      sqrtRatio,
      bearingDemand_MPa,
      bearingLimit_MPa,
      dowelAreaReq_mm2,
      dowelCount,
      dowelDiaMm,
      dowelAreaProv_mm2,
      status: bearingDemand_MPa <= bearingLimit_MPa + 1e-6 ? 'PASS' : 'FAIL',
    },
    developmentLength: {
      LdX_mm,
      availX_mm,
      hookedAvailX_mm,
      statusX: ldStatusX,
      LdZ_mm,
      availZ_mm,
      hookedAvailZ_mm,
      statusZ: ldStatusZ,
    },
    stability: {
      fosSlideMin,
      fosSlideReq: fosSlideReqGov,
      slideStatus: fosSlideMin + 1e-6 >= fosSlideReqGov ? 'PASS' : 'FAIL',
      fosOverturnXMin: fosOtXMin,
      fosOverturnZMin: fosOtZMin,
      fosOverturnReq: fosOtReqGov,
      overturnStatus: Math.min(fosOtXMin, fosOtZMin) + 1e-6 >= fosOtReqGov ? 'PASS' : 'FAIL',
      minContactAreaRatio,
    },
    crackWidth: {
      wCrX_mm,
      wCrZ_mm,
      limit_mm: crackLimit,
      status: Math.max(wCrX_mm, wCrZ_mm) <= crackLimit + 1e-6 ? 'PASS' : 'FAIL',
    },
    quantities: {
      concreteVol_m3,
      excavationVol_m3,
      formworkArea_m2,
      rebarWeightKg,
    },
    bbsRows,
    profileX,
    profileZ,
    checks,
    overallStatus,
  };
}

/**
 * Searches economic rounded (L, B, D) pad dimensions meeting every IS 456, IS 6403,
 * IS 8009, and IS 1904 requirement, starting from the user's concrete grade, bar size,
 * embedment depth, and aspect ratio and escalating only as needed.
 */
export function autoSizePadFootingIS456(input: PadFootingInput): PadFootingResult {
  const { sls } = resolveLoadCases(input);
  const maxP = Math.max(10, ...sls.map((c) => c.P_kN));
  const aspect =
    input.L_m > 0.2 && input.B_m > 0.2
      ? clamp(input.L_m / input.B_m, 0.5, 2.5)
      : clamp(input.colB_mm / Math.max(100, input.colH_mm), 0.75, 1.5);

  const baseFck = Math.max(20, input.fck_MPa ?? 25);
  const fckTiers = Array.from(
    new Set([baseFck, 25, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))
  ).sort((a, b) => a - b);
  const baseDiaX = input.barDiaX_mm ?? 12;
  const baseDiaZ = input.barDiaZ_mm ?? 12;
  const baseDia = Math.max(baseDiaX, baseDiaZ);
  const diaTiers = Array.from(
    new Set([baseDia, 12, 16, 20, 25, 32].filter((d) => d >= baseDia))
  ).sort((a, b) => a - b);
  // Never silently bury a footing deeper than the engineer's specified foundation depth (Df / soilAbove_m).
  const baseSoilAbove = input.soilAbove_m ?? 0.9;
  const coverMm = Math.max(50, input.cover_mm ?? 50);

  const probeSbc = computeIS6403BearingCapacity(
    input.soil,
    1.5,
    1.5,
    input.Df_m ?? baseSoilAbove + 0.45
  ).qAllowableUsed;
  const estArea = (maxP * 1.15) / Math.max(25, probeSbc);
  const minB = Math.max(0.6, input.colH_mm / 1000 + 0.4);
  const startB = Math.max(minB, Math.sqrt(estArea / aspect) * 0.85);

  let bestPass: PadFootingResult | null = null;
  let bestFallback: PadFootingResult | null = null;
  let bestFailRatio = Infinity;

  const trySearch = (
    fck_MPa: number,
    barDiaX: number,
    barDiaZ: number,
    soilAbove_m: number,
    maxDim: number,
    maxD: number
  ) => {
    const dfBase = input.Df_m !== undefined ? Math.max(input.Df_m, soilAbove_m + 0.35) : undefined;
    let B = roundUp(startB, 0.1);
    while (B <= maxDim) {
      const L = Math.max(input.colB_mm / 1000 + 0.4, roundUp(B * aspect, 0.1));
      if (L > maxDim) break;

      const dStart = 250;
      for (let D = dStart; D <= maxD; D += D >= 1200 ? 100 : 50) {
        const trial: PadFootingInput = {
          ...input,
          L_m: L,
          B_m: B,
          D_mm: D,
          fck_MPa,
          barDiaX_mm: barDiaX,
          barDiaZ_mm: barDiaZ,
          soilAbove_m,
          Df_m: dfBase,
          cover_mm: coverMm,
        };
        const res = designIsolatedPadIS456(trial);
        const maxRatio = Math.max(...res.checks.map((c) => c.ratio));

        if (res.overallStatus === 'PASS') {
          const notes: string[] = [];
          if (fck_MPa !== baseFck) notes.push(`Concrete grade upgraded M${baseFck} → M${fck_MPa}`);
          if (barDiaX !== baseDiaX || barDiaZ !== baseDiaZ) {
            notes.push(`Bar size updated Ø${baseDiaX}/${baseDiaZ} → Ø${barDiaX}/${barDiaZ} mm`);
          }
          notes.push(`Sized to ${L.toFixed(2)} × ${B.toFixed(2)} × ${D} mm (overall PASS).`);
          const decorated: PadFootingResult = {
            ...res,
            optimizedParams: { fck_MPa, barDiaX_mm: barDiaX, barDiaZ_mm: barDiaZ, soilAbove_m },
            optimizedNotes: notes,
          };
          if (!bestPass || decorated.quantities.concreteVol_m3 < bestPass.quantities.concreteVol_m3) {
            bestPass = decorated;
          }
          break;
        }
        if (maxRatio < bestFailRatio) {
          bestFailRatio = maxRatio;
          bestFallback = {
            ...res,
            optimizedParams: { fck_MPa, barDiaX_mm: barDiaX, barDiaZ_mm: barDiaZ, soilAbove_m },
          };
        }

        // Only break out of D early on pure SBC/settlement failure when stability checks already pass;
        // thicker pads add stabilizing dead weight that can fix overturning, contact ratio, and sliding.
        const stabFail = res.checks.some(
          (c) =>
            (c.id === 'pad-contact' ||
              c.id === 'pad-overturn-x' ||
              c.id === 'pad-overturn-z' ||
              c.id === 'pad-sliding') &&
            c.status === 'FAIL'
        );
        const geoFail = res.checks.some(
          (c) => (c.id === 'pad-sbc' || c.id === 'pad-settlement') && c.status === 'FAIL'
        );
        if (geoFail && !stabFail && D >= 450) break;
      }

      if (bestPass && L * B * 0.25 > bestPass.quantities.concreteVol_m3) break;
      const bStep = B < 4.0 ? 0.15 : B < 8.0 ? 0.25 : 0.4;
      B = roundUp(B + bStep, 0.1);
    }
  };

  // Pass 1: Respect user's concrete grade and bar sizes
  trySearch(baseFck, baseDiaX, baseDiaZ, baseSoilAbove, 12, 1800);
  // Pass 2: Escalate bar sizes while keeping user's concrete grade
  if (!bestPass) {
    for (const dia of diaTiers) {
      if (dia === baseDiaX && dia === baseDiaZ) continue;
      trySearch(baseFck, dia, dia, baseSoilAbove, 14, 2000);
      if (bestPass) break;
    }
  }
  // Pass 3: Escalate concrete grade (M25..M60) and bar sizes (up to Ø32) with wider plan/depth bounds
  if (!bestPass) {
    for (const fck of fckTiers) {
      if (fck === baseFck) continue;
      for (const dia of diaTiers) {
        trySearch(fck, dia, dia, baseSoilAbove, 16, 2400);
        if (bestPass) break;
      }
      if (bestPass) break;
    }
  }

  if (bestPass) return bestPass;

  const fallback = bestFallback ?? designIsolatedPadIS456(input);
  const failingLabels = fallback.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    ...fallback,
    optimizedNotes: [
      `No passing isolated pad found within 16m × 16m × 2400mm / M60 / Ø32 limits.`,
      `Remaining failing checks: ${failingLabels.join('; ') || 'see check table'}.`,
      `Remediation: consider deeper Df_m, shear key/ground improvement, Combined/Raft footing, or Pile Foundation (IS 2911).`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 5A. TWO-COLUMN COMBINED FOOTING IS-CODE DESIGNER — IS 456:2000
// ---------------------------------------------------------------------------

export interface CombinedColumnSpec {
  id: string;
  colB_mm: number;
  colH_mm: number;
  zOffset_m?: number;
  P_kN: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
  Pu_kN?: number;
  Mux_kNm?: number;
  Muz_kNm?: number;
}

export interface CombinedFootingInput {
  col1: CombinedColumnSpec;
  col2: CombinedColumnSpec;
  colSpacing_m: number;
  leftOverhang_m?: number;  // distance from left footing edge to Col 1 center
  rightOverhang_m?: number; // distance from Col 2 center to right footing edge
  B_m: number;
  D_mm: number;
  soilAbove_m?: number;
  Df_m?: number;
  fck_MPa?: number;
  fy_MPa?: number;
  gammaConc_kNm3?: number;
  gammaSoil_kNm3?: number;
  cover_mm?: number;
  barDiaX_mm?: number;
  barDiaZ_mm?: number;
  exposureCondition?: ExposureCondition;
  soil: SoilProfileParams;
}

export interface ShearStirrupDesign {
  required: boolean;
  tauV_MPa: number;
  tauC_MPa: number;
  tauCMax_MPa: number;
  Vus_kN: number;
  diaMm: number;
  legs: number;
  spacingMm: number;
  status: 'PASS' | 'FAIL';
}

export interface CombinedFootingResult {
  geometry: {
    L_m: number;
    B_m: number;
    D_mm: number;
    colSpacing_m: number;
    leftOverhang_m: number;
    rightOverhang_m: number;
    col1X_m: number;
    col2X_m: number;
    loadCogFromCol1_m: number;
    footingCentroidFromCol1_m: number;
    Df_m: number;
  };
  bearingCapacity: BearingCapacityResult;
  settlement: SettlementResult;
  slsPressure: BiaxialPressureResult;
  ulsPressure: BiaxialPressureResult;
  longitudinalProfile: SectionProfilePoint[];
  flexure: {
    MuHogMax_kNm: number;
    MuSagMax_kNm: number;
    astXTopReq_mm2: number;
    astXBotReq_mm2: number;
    barsXTop: BarSpacingSpec;
    barsXBot: BarSpacingSpec;
    MuTransCol1_kNmpm: number;
    MuTransCol2_kNmpm: number;
    barsZCol1: BarSpacingSpec;
    barsZCol2: BarSpacingSpec;
    barsZMid: BarSpacingSpec;
  };
  oneWayShear: ShearStirrupDesign;
  punchingCol1: PunchingShearResult;
  punchingCol2: PunchingShearResult;
  crackWidth: {
    topMid_mm: number;
    botCant_mm: number;
    limit_mm: number;
    status: 'PASS' | 'FAIL';
  };
  quantities: {
    concreteVol_m3: number;
    excavationVol_m3: number;
    formworkArea_m2: number;
    rebarWeightKg: number;
  };
  bbsRows: BbsRow[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
  optimizedParams?: {
    fck_MPa: number;
    barDiaX_mm: number;
    barDiaZ_mm: number;
    leftOverhang_m: number;
    rightOverhang_m: number;
  };
  optimizedNotes?: string[];
}

function designShearStirrups(
  Vu_kN: number,
  b_mm: number,
  d_mm: number,
  fck_MPa: number,
  fy_MPa: number,
  ptPercent: number,
  isSlab: boolean
): ShearStirrupDesign {
  const b = Math.max(100, b_mm);
  const d = Math.max(50, d_mm);
  const ks = isSlab ? getIS456SlabShearFactor(d + 58) : 1.0;
  const tauC_MPa = ks * getIS456TauC(fck_MPa, ptPercent);
  const tauCMax_MPa = getIS456TauCMax(fck_MPa);
  const tauV_MPa = (Math.max(0, Vu_kN) * 1000) / (b * d);

  if (tauV_MPa <= tauC_MPa + 1e-6) {
    return {
      required: false,
      tauV_MPa,
      tauC_MPa,
      tauCMax_MPa,
      Vus_kN: 0,
      diaMm: b > 800 ? 10 : 8,
      legs: Math.max(2, Math.min(8, Math.round(b / 350) * 2)),
      spacingMm: Math.min(300, roundDown(0.75 * d, 25)),
      status: 'PASS',
    };
  }
  if (tauV_MPa > tauCMax_MPa + 1e-6) {
    return {
      required: true,
      tauV_MPa,
      tauC_MPa,
      tauCMax_MPa,
      Vus_kN: Math.max(0, Vu_kN - (tauC_MPa * b * d) / 1000),
      diaMm: 12,
      legs: Math.max(2, Math.min(8, Math.round(b / 300) * 2)),
      spacingMm: 100,
      status: 'FAIL',
    };
  }

  const Vus_kN = Math.max(0, Vu_kN - (tauC_MPa * b * d) / 1000);
  const fyStir = Math.min(415, Math.max(250, fy_MPa));
  const legs = isSlab ? Math.max(4, Math.min(10, Math.ceil(b / 350) * 2)) : Math.max(2, b >= 450 ? 4 : 2);
  const maxSp = Math.max(75, Math.min(300, roundDown(0.75 * d, 25)));

  for (const dia of [8, 10, 12, 16]) {
    const asv = legs * barArea_mm2(dia);
    const sv = (0.87 * fyStir * asv * d) / Math.max(1, Vus_kN * 1000);
    if (sv >= 90) {
      return {
        required: true,
        tauV_MPa,
        tauC_MPa,
        tauCMax_MPa,
        Vus_kN,
        diaMm: dia,
        legs,
        spacingMm: Math.max(90, Math.min(maxSp, roundDown(sv, 15))),
        status: 'PASS',
      };
    }
  }
  const fbLegs = legs + 2;
  const fbAsv = fbLegs * barArea_mm2(16);
  const fbSv = (0.87 * fyStir * fbAsv * d) / Math.max(1, Vus_kN * 1000);
  return {
    required: true,
    tauV_MPa,
    tauC_MPa,
    tauCMax_MPa,
    Vus_kN,
    diaMm: 16,
    legs: fbLegs,
    spacingMm: Math.max(75, Math.min(maxSp, roundDown(fbSv, 15))),
    status: fbSv >= 75 ? 'PASS' : 'FAIL',
  };
}

/**
 * IS 456:2000 rectangular two-column combined footing design with CoG eccentricity,
 * exact 1D equilibrium BMD/SFD, top/bottom steel, transverse strips, stirrups, and
 * clipped two-way punching shear checks for both columns.
 */
export function designCombinedFootingIS456(input: CombinedFootingInput): CombinedFootingResult {
  const c1 = input.col1;
  const c2 = input.col2;
  const spacing = Math.max(0.5, input.colSpacing_m);
  const leftOH = Math.max(c1.colB_mm / 2000, input.leftOverhang_m ?? 0.6);
  const rightOH = Math.max(c2.colB_mm / 2000, input.rightOverhang_m ?? 0.6);
  const L = leftOH + spacing + rightOH;
  const B = Math.max(0.6, input.B_m);
  const D_mm = Math.max(250, input.D_mm);
  const D_m = D_mm / 1000;
  const soilAbove = Math.max(0, input.soilAbove_m ?? 0.9);
  const Df_m = Math.max(D_m, input.Df_m ?? soilAbove + D_m);
  const fck = Math.max(15, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const gammaSoil = Math.max(10, input.gammaSoil_kNm3 ?? 18);
  const cover_mm = Math.max(50, input.cover_mm ?? 50);
  const diaX = input.barDiaX_mm ?? 16;
  const diaZ = input.barDiaZ_mm ?? 12;
  const exposure: ExposureCondition = input.exposureCondition ?? 'Moderate';

  const dx_mm = Math.max(80, D_mm - cover_mm - diaX / 2);
  const dz_mm = Math.max(80, D_mm - cover_mm - diaX - diaZ / 2);
  const dAvg_mm = (dx_mm + dz_mm) / 2;
  const dx_m = dx_mm / 1000;

  // Column coordinates relative to footing center
  const col1X = -L / 2 + leftOH;
  const col2X = col1X + spacing;
  const col1Z = c1.zOffset_m ?? 0;
  const col2Z = c2.zOffset_m ?? 0;

  const wSw = L * B * (D_m * gammaConc + soilAbove * gammaSoil);
  const pTotSls = Math.max(0, c1.P_kN + c2.P_kN);
  const mxTotSls =
    c1.P_kN * col1X +
    c2.P_kN * col2X +
    (c1.Mx_kNm ?? 0) +
    (c2.Mx_kNm ?? 0) +
    ((c1.Hx_kN ?? 0) + (c2.Hx_kN ?? 0)) * D_m;
  const mzTotSls =
    c1.P_kN * col1Z +
    c2.P_kN * col2Z +
    (c1.Mz_kNm ?? 0) +
    (c2.Mz_kNm ?? 0) +
    ((c1.Hz_kN ?? 0) + (c2.Hz_kN ?? 0)) * D_m;

  const loadCogFromCol1_m =
    pTotSls > 1e-6
      ? (c2.P_kN * spacing +
          (c1.Mx_kNm ?? 0) +
          (c2.Mx_kNm ?? 0) +
          ((c1.Hx_kN ?? 0) + (c2.Hx_kN ?? 0)) * D_m) /
        pTotSls
      : spacing / 2;
  const footingCentroidFromCol1_m = L / 2 - leftOH;

  const bearingCapacity = computeIS6403BearingCapacity(input.soil, Math.min(B, L), Math.max(B, L), Df_m, 0);
  const slsPressure = solveZeroTensionBiaxialPressure(pTotSls + wSw, mxTotSls, mzTotSls, L, B, 29);

  const settlement = computeIS8009Settlement({
    qNet_kPa: Math.max(0, slsPressure.qAvg - bearingCapacity.overburdenQ_kPa),
    B_m: Math.min(B, L),
    L_m: Math.max(B, L),
    Df_m,
    soilType: input.soil.soilType ?? (input.soil.phiDeg >= 20 ? 'Sand' : 'Clay'),
    foundationType: 'Combined',
    Es_kPa: input.soil.Es_kPa,
    nu: input.soil.nu,
    isRigid: true,
    spanBetweenCols_m: spacing,
    gamma_kNm3: input.soil.gamma_kNm3,
    gammaSat_kNm3: input.soil.gammaSat_kNm3,
    gwtDepth_m: input.soil.gwtDepth_m,
  });

  // ULS loads (use explicit factored if provided, else 1.5x SLS)
  const Pu1 = Math.max(0, c1.Pu_kN ?? 1.5 * c1.P_kN);
  const Pu2 = Math.max(0, c2.Pu_kN ?? 1.5 * c2.P_kN);
  const Mux1 = c1.Mux_kNm ?? 1.5 * (c1.Mx_kNm ?? 0);
  const Mux2 = c2.Mux_kNm ?? 1.5 * (c2.Mx_kNm ?? 0);
  const Muz1 = c1.Muz_kNm ?? 1.5 * (c1.Mz_kNm ?? 0);
  const Muz2 = c2.Muz_kNm ?? 1.5 * (c2.Mz_kNm ?? 0);
  const PuTot = Pu1 + Pu2;
  const MuxTot = Pu1 * col1X + Pu2 * col2X + Mux1 + Mux2;
  const MuzTot = Pu1 * col1Z + Pu2 * col2Z + Muz1 + Muz2;

  const ulsPressure = solveZeroTensionBiaxialPressure(PuTot, MuxTot, MuzTot, L, B, 29);

  // Exact 1D equilibrium BMD & SFD along X (81 stations)
  const nSt = 81;
  const dxSt = L / (nSt - 1);
  const longitudinalProfile: SectionProfilePoint[] = [];
  const c1B = c1.colB_mm / 1000;
  const c2B = c2.colB_mm / 1000;
  let MuHogMax_kNm = 0; // negative M -> top tension
  let MuSagMax_kNm = 0; // positive M -> bottom tension
  let VuCrit_kN = 0;

  let V = 0;
  let M = 0;
  for (let i = 0; i < nSt; i++) {
    const x = -L / 2 + i * dxSt;
    const xPrev = i === 0 ? x : -L / 2 + (i - 1) * dxSt;
    const wUp =
      i === 0
        ? integratePressurePlane(ulsPressure.plane, x, Math.min(L / 2, x + 0.02), -B / 2, B / 2, 0, 0, 6).force_kN /
          Math.max(0.005, Math.min(L / 2, x + 0.02) - x)
        : integratePressurePlane(ulsPressure.plane, xPrev, x, -B / 2, B / 2, 0, 0, 6).force_kN / dxSt;

    if (i > 0) {
      const segLen = dxSt;
      const soilF = integratePressurePlane(ulsPressure.plane, xPrev, x, -B / 2, B / 2, 0, 0, 6).force_kN;
      // Column loads distributed uniformly across colB
      const ov1 = Math.max(0, Math.min(x, col1X + c1B / 2) - Math.max(xPrev, col1X - c1B / 2));
      const ov2 = Math.max(0, Math.min(x, col2X + c2B / 2) - Math.max(xPrev, col2X - c2B / 2));
      const pSeg = (ov1 / Math.max(0.05, c1B)) * Pu1 + (ov2 / Math.max(0.05, c2B)) * Pu2;
      const dV = soilF - pSeg;
      const xMid = (xPrev + x) / 2;
      // Moment jump from concentrated column moments when passing centroid (+Mx pushes +X down -> +M step)
      const jumpM1 = xPrev < col1X && x >= col1X ? Mux1 : 0;
      const jumpM2 = xPrev < col2X && x >= col2X ? Mux2 : 0;
      M += (V + 0.5 * dV) * segLen + jumpM1 + jumpM2;
      V += dV;
      // Check critical 1-way shear sections (at 1.0*dx from each column face)
      const inCritLeft = Math.abs(xMid - (col1X - c1B / 2 - dx_m)) < dxSt;
      const inCrit1In = Math.abs(xMid - (col1X + c1B / 2 + dx_m)) < dxSt;
      const inCrit2In = Math.abs(xMid - (col2X - c2B / 2 - dx_m)) < dxSt;
      const inCritRight = Math.abs(xMid - (col2X + c2B / 2 + dx_m)) < dxSt;
      if (inCritLeft || inCrit1In || inCrit2In || inCritRight) {
        VuCrit_kN = Math.max(VuCrit_kN, Math.abs(V));
      }
    }

    if (M < 0) MuHogMax_kNm = Math.max(MuHogMax_kNm, Math.abs(M));
    if (M > 0) MuSagMax_kNm = Math.max(MuSagMax_kNm, M);

    longitudinalProfile.push({
      pos_m: x,
      q_kPa: wUp / B,
      Mu_kNm: M,
      Vu_kN: V,
    });
  }

  // Longitudinal flexure
  const minRatio = getIS456MinSteelRatio(fy);
  const astMinX = minRatio * B * 1000 * D_mm;
  const flexTop = solveIS456Flexure(MuHogMax_kNm, B * 1000, dx_mm, fck, fy);
  const flexBot = solveIS456Flexure(MuSagMax_kNm, B * 1000, dx_mm, fck, fy);
  const astXTopReq_mm2 = Math.max(astMinX, flexTop.AstReq_mm2);
  const astXBotReq_mm2 = Math.max(astMinX, flexBot.AstReq_mm2);
  const barsXTop = selectBarSpacing(astXTopReq_mm2 / B, dx_mm, diaX);
  const barsXBot = selectBarSpacing(astXBotReq_mm2 / B, dx_mm, diaX);

  // Transverse strips under Col 1 & Col 2
  const strip1Lo = Math.max(-L / 2, col1X - c1B / 2 - 0.75 * dx_m);
  const strip1Hi = Math.min((col1X + col2X) / 2, col1X + c1B / 2 + 0.75 * dx_m);
  const strip1W = Math.max(0.3, strip1Hi - strip1Lo);
  const strip2Lo = Math.max((col1X + col2X) / 2, col2X - c2B / 2 - 0.75 * dx_m);
  const strip2Hi = Math.min(L / 2, col2X + c2B / 2 + 0.75 * dx_m);
  const strip2W = Math.max(0.3, strip2Hi - strip2Lo);

  const c1H = c1.colH_mm / 1000;
  const c2H = c2.colH_mm / 1000;
  const mZ1 = Math.max(
    Math.abs(integratePressurePlane(ulsPressure.plane, strip1Lo, strip1Hi, col1Z + c1H / 2, B / 2, 0, col1Z + c1H / 2).momentZ_kNm),
    Math.abs(integratePressurePlane(ulsPressure.plane, strip1Lo, strip1Hi, -B / 2, col1Z - c1H / 2, 0, col1Z - c1H / 2).momentZ_kNm)
  );
  const mZ2 = Math.max(
    Math.abs(integratePressurePlane(ulsPressure.plane, strip2Lo, strip2Hi, col2Z + c2H / 2, B / 2, 0, col2Z + c2H / 2).momentZ_kNm),
    Math.abs(integratePressurePlane(ulsPressure.plane, strip2Lo, strip2Hi, -B / 2, col2Z - c2H / 2, 0, col2Z - c2H / 2).momentZ_kNm)
  );
  // IS 456 Cl. 34.2.3: transverse strip must distribute full column load Pu across footing width B
  const cantZ1 = Math.max(0, B / 2 - (col1Z + c1H / 2), (col1Z - c1H / 2) + B / 2);
  const cantZ2 = Math.max(0, B / 2 - (col2Z + c2H / 2), (col2Z - c2H / 2) + B / 2);
  const wZ1 = Pu1 / Math.max(0.3, B);
  const wZ2 = Pu2 / Math.max(0.3, B);
  const MuTransCol1_kNmpm = Math.max(mZ1 / strip1W, (0.5 * wZ1 * cantZ1 * cantZ1) / strip1W);
  const MuTransCol2_kNmpm = Math.max(mZ2 / strip2W, (0.5 * wZ2 * cantZ2 * cantZ2) / strip2W);
  const astMinZpm = minRatio * 1000 * D_mm;
  const barsZCol1 = selectBarSpacing(
    Math.max(astMinZpm, solveIS456Flexure(MuTransCol1_kNmpm, 1000, dz_mm, fck, fy).AstReq_mm2),
    dz_mm,
    diaZ
  );
  const barsZCol2 = selectBarSpacing(
    Math.max(astMinZpm, solveIS456Flexure(MuTransCol2_kNmpm, 1000, dz_mm, fck, fy).AstReq_mm2),
    dz_mm,
    diaZ
  );
  const barsZMid = selectBarSpacing(astMinZpm, dz_mm, Math.min(12, diaZ));
  // Transverse one-way shear at d_z from column face, Ld check, and column bearing stress (IS 456 Cl. 34.4)
  const vuTrans1_kNpm = (wZ1 * Math.max(0, cantZ1 - dz_mm / 1000)) / strip1W;
  const vuTrans2_kNpm = (wZ2 * Math.max(0, cantZ2 - dz_mm / 1000)) / strip2W;
  const shearTrans1 = designShearStirrups(vuTrans1_kNpm, 1000, dz_mm, fck, fy, (barsZCol1.astProvided_mm2pm / (1000 * dz_mm)) * 100, true);
  const shearTrans2 = designShearStirrups(vuTrans2_kNpm, 1000, dz_mm, fck, fy, (barsZCol2.astProvided_mm2pm / (1000 * dz_mm)) * 100, true);
  const combLdZ1 = getIS456DevelopmentLength(barsZCol1.diaMm, fy, fck);
  const combLdZ2 = getIS456DevelopmentLength(barsZCol2.diaMm, fy, fck);
  const combAvailZ1 = cantZ1 * 1000 - cover_mm + Math.max(0, Math.min(D_mm - 2 * cover_mm - barsZCol1.diaMm, 12 * barsZCol1.diaMm)) + 8 * barsZCol1.diaMm;
  const combAvailZ2 = cantZ2 * 1000 - cover_mm + Math.max(0, Math.min(D_mm - 2 * cover_mm - barsZCol2.diaMm, 12 * barsZCol2.diaMm)) + 8 * barsZCol2.diaMm;
  const combBearing = (colBmm: number, colHmm: number, cx: number, cz: number, Pu: number) => {
    const a2 = colBmm * colHmm;
    const x1 = Math.max(-L / 2, cx - colBmm / 2000 - 2 * D_m);
    const x2 = Math.min(L / 2, cx + colBmm / 2000 + 2 * D_m);
    const z1 = Math.max(-B / 2, cz - colHmm / 2000 - 2 * D_m);
    const z2 = Math.min(B / 2, cz + colHmm / 2000 + 2 * D_m);
    const a1 = Math.max(a2, (x2 - x1) * (z2 - z1) * 1e6);
    const lim = 0.45 * fck * Math.min(2.0, Math.sqrt(a1 / Math.max(1, a2)));
    return { demand: (Pu * 1000) / Math.max(1, a2), limit: lim };
  };
  const brg1 = combBearing(c1.colB_mm, c1.colH_mm, col1X, col1Z, Pu1);
  const brg2 = combBearing(c2.colB_mm, c2.colH_mm, col2X, col2Z, Pu2);

  // One-way shear with auto-stirrup design
  const ptTopX = (barsXTop.astProvided_mm2pm / (1000 * dx_mm)) * 100;
  const oneWayShear = designShearStirrups(VuCrit_kN, B * 1000, dx_mm, fck, fy, ptTopX, true);

  // Per-column punching shear with edge/corner clipping & unbalanced moment transfer
  const punchingCol1 = checkPunchingShearIS456({
    columnId: c1.id,
    colX_m: col1X,
    colZ_m: col1Z,
    colB_mm: c1.colB_mm,
    colH_mm: c1.colH_mm,
    slabL_m: L,
    slabB_m: B,
    dAvg_mm,
    fck_MPa: fck,
    Pu_kN: Pu1,
    Mux_kNm: Mux1,
    Muz_kNm: Muz1,
    soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
      integratePressurePlane(ulsPressure.plane, x1, x2, z1, z2, rx, rz, 18),
  });
  const punchingCol2 = checkPunchingShearIS456({
    columnId: c2.id,
    colX_m: col2X,
    colZ_m: col2Z,
    colB_mm: c2.colB_mm,
    colH_mm: c2.colH_mm,
    slabL_m: L,
    slabB_m: B,
    dAvg_mm,
    fck_MPa: fck,
    Pu_kN: Pu2,
    Mux_kNm: Mux2,
    Muz_kNm: Muz2,
    soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
      integratePressurePlane(ulsPressure.plane, x1, x2, z1, z2, rx, rz, 18),
  });

  // Service crack widths (approximate SLS moments = ULS / 1.5)
  const crackLimit = getCrackWidthLimit(exposure);
  const topMid_mm = computeIS456CrackWidth(
    MuHogMax_kNm / (1.5 * B), D_mm, dx_mm, cover_mm, barsXTop.diaMm, barsXTop.spacingMm, barsXTop.astProvided_mm2pm, fck
  );
  const botCant_mm = computeIS456CrackWidth(
    MuSagMax_kNm / (1.5 * B), D_mm, dx_mm, cover_mm, barsXBot.diaMm, barsXBot.spacingMm, barsXBot.astProvided_mm2pm, fck
  );

  // BBS & quantities
  const bbsRows: BbsRow[] = [];
  const cntTop = Math.floor((B * 1000 - 2 * cover_mm) / barsXTop.spacingMm) + 1;
  const cntBot = Math.floor((B * 1000 - 2 * cover_mm) / barsXBot.spacingMm) + 1;
  const cutLong = Math.round(L * 1000 - 2 * cover_mm + 2 * Math.max(150, D_mm - 2 * cover_mm));
  bbsRows.push({
    mark: 'TX1',
    description: 'Top main longitudinal bars (X)',
    diaMm: barsXTop.diaMm,
    shape: 'U-Bar',
    spacingMm: barsXTop.spacingMm,
    count: cntTop,
    cuttingLengthMm: cutLong,
    totalLengthM: (cntTop * cutLong) / 1000,
    weightKg: (cntTop * cutLong * barWeightPerM(barsXTop.diaMm)) / 1000,
  });
  bbsRows.push({
    mark: 'BX1',
    description: 'Bottom main longitudinal bars (X)',
    diaMm: barsXBot.diaMm,
    shape: 'U-Bar',
    spacingMm: barsXBot.spacingMm,
    count: cntBot,
    cuttingLengthMm: cutLong,
    totalLengthM: (cntBot * cutLong) / 1000,
    weightKg: (cntBot * cutLong * barWeightPerM(barsXBot.diaMm)) / 1000,
  });
  const cutTrans = Math.round(B * 1000 - 2 * cover_mm + 2 * Math.max(150, D_mm - 2 * cover_mm));
  const cntZ1 = Math.floor((strip1W * 1000) / barsZCol1.spacingMm) + 1;
  const cntZ2 = Math.floor((strip2W * 1000) / barsZCol2.spacingMm) + 1;
  const midLen = Math.max(0, L - strip1W - strip2W);
  const cntZMid = midLen > 0.1 ? Math.floor((midLen * 1000) / barsZMid.spacingMm) + 1 : 0;
  bbsRows.push({
    mark: 'BZ1',
    description: `Transverse bottom strip under ${c1.id}`,
    diaMm: barsZCol1.diaMm,
    shape: 'U-Bar',
    spacingMm: barsZCol1.spacingMm,
    count: cntZ1,
    cuttingLengthMm: cutTrans,
    totalLengthM: (cntZ1 * cutTrans) / 1000,
    weightKg: (cntZ1 * cutTrans * barWeightPerM(barsZCol1.diaMm)) / 1000,
  });
  bbsRows.push({
    mark: 'BZ2',
    description: `Transverse bottom strip under ${c2.id}`,
    diaMm: barsZCol2.diaMm,
    shape: 'U-Bar',
    spacingMm: barsZCol2.spacingMm,
    count: cntZ2,
    cuttingLengthMm: cutTrans,
    totalLengthM: (cntZ2 * cutTrans) / 1000,
    weightKg: (cntZ2 * cutTrans * barWeightPerM(barsZCol2.diaMm)) / 1000,
  });
  if (cntZMid > 0) {
    bbsRows.push({
      mark: 'BZ3',
      description: 'Transverse bottom bars (intermediate)',
      diaMm: barsZMid.diaMm,
      shape: 'U-Bar',
      spacingMm: barsZMid.spacingMm,
      count: cntZMid,
      cuttingLengthMm: cutTrans,
      totalLengthM: (cntZMid * cutTrans) / 1000,
      weightKg: (cntZMid * cutTrans * barWeightPerM(barsZMid.diaMm)) / 1000,
    });
  }
  if (oneWayShear.required) {
    const cntSt = Math.floor((L * 1000 - 2 * cover_mm) / oneWayShear.spacingMm) + 1;
    const perLegLen = Math.round(D_mm - 2 * cover_mm + 2 * 100);
    const totalLegs = cntSt * oneWayShear.legs;
    bbsRows.push({
      mark: 'SV1',
      description: `${oneWayShear.legs}-leg shear links`,
      diaMm: oneWayShear.diaMm,
      shape: 'Stirrup',
      spacingMm: oneWayShear.spacingMm,
      count: totalLegs,
      cuttingLengthMm: perLegLen,
      totalLengthM: (totalLegs * perLegLen) / 1000,
      weightKg: (totalLegs * perLegLen * barWeightPerM(oneWayShear.diaMm)) / 1000,
    });
  }

  // Sliding check
  const phiRad = (clamp(input.soil.phiDeg, 0, 50) * Math.PI) / 180;
  const mu = input.soil.frictionCoeff ?? clamp(Math.tan((2 / 3) * phiRad), 0.30, 0.65);
  const cAdhesion = (input.soil.adhesionFactor ?? 0.5) * Math.max(0, input.soil.c_kPa);
  const Hres = Math.hypot((c1.Hx_kN ?? 0) + (c2.Hx_kN ?? 0), (c1.Hz_kN ?? 0) + (c2.Hz_kN ?? 0));
  const fosSlide = Hres < 1e-6 ? 99 : (mu * (pTotSls + wSw) + cAdhesion * L * B * slsPressure.contactAreaRatio) / Hres;

  const checks: FoundationCheckItem[] = [
    makeCheck(
      'comb-sbc',
      'Geotechnical',
      'Maximum bearing pressure (gross)',
      'IS 6403:1981 Cl. 5.1.2',
      slsPressure.qMax,
      bearingCapacity.qAllowableUsed + bearingCapacity.overburdenQ_kPa,
      'kPa'
    ),
    makeCheck(
      'comb-settlement',
      'Geotechnical',
      'Total settlement',
      'IS 8009 (Pt 1) & IS 1904 Table 1',
      settlement.totalSettlement_mm,
      settlement.permissible_mm,
      'mm'
    ),
    makeFosCheck('comb-slide', 'Stability', 'Sliding stability FOS', 'IS 1904:1986 Cl. 17', fosSlide, 1.5),
    makeCheck(
      'comb-contact',
      'Stability',
      'Base contact ratio',
      'IS 1904:1986',
      0.5,
      slsPressure.contactAreaRatio,
      'ratio'
    ),
    makeCheck(
      'comb-flex-top',
      'Flexure',
      'Hogging moment capacity (top steel)',
      'IS 456:2000 Cl. 38.1',
      MuHogMax_kNm,
      flexTop.MuLim_kNm,
      'kNm'
    ),
    makeCheck(
      'comb-flex-bot',
      'Flexure',
      'Sagging moment capacity (bottom steel)',
      'IS 456:2000 Cl. 38.1',
      MuSagMax_kNm,
      flexBot.MuLim_kNm,
      'kNm'
    ),
    makeCheck(
      'comb-1way',
      'Shear',
      oneWayShear.required ? 'One-way shear (with stirrups <= tau_c,max)' : 'One-way shear (unreinforced)',
      'IS 456:2000 Cl. 40.4 / Table 20',
      oneWayShear.tauV_MPa,
      oneWayShear.required ? oneWayShear.tauCMax_MPa : oneWayShear.tauC_MPa,
      'MPa'
    ),
    makeCheck(
      'comb-punch-1',
      'Shear',
      `Punching shear ${c1.id} (${punchingCol1.condition})`,
      'IS 456:2000 Cl. 31.6',
      punchingCol1.tauV_MPa,
      punchingCol1.limit_MPa,
      'MPa'
    ),
    makeCheck(
      'comb-trans-1way-1',
      'Shear',
      `Transverse 1-way shear ${c1.id}`,
      'IS 456:2000 Cl. 34.2.4 / Table 19',
      shearTrans1.tauV_MPa,
      shearTrans1.required ? shearTrans1.tauCMax_MPa : shearTrans1.tauC_MPa,
      'MPa'
    ),
    makeCheck(
      'comb-trans-1way-2',
      'Shear',
      `Transverse 1-way shear ${c2.id}`,
      'IS 456:2000 Cl. 34.2.4 / Table 19',
      shearTrans2.tauV_MPa,
      shearTrans2.required ? shearTrans2.tauCMax_MPa : shearTrans2.tauC_MPa,
      'MPa'
    ),
    makeCheck(
      'comb-ld-z',
      'Detailing',
      'Transverse bar anchorage (Ld)',
      'IS 456:2000 Cl. 26.2.1',
      Math.max(combLdZ1, combLdZ2),
      Math.min(combAvailZ1, combAvailZ2),
      'mm'
    ),
    makeCheck(
      'comb-brg-1',
      'Detailing',
      `Column bearing stress ${c1.id}`,
      'IS 456:2000 Cl. 34.4',
      brg1.demand,
      brg1.limit,
      'MPa'
    ),
    makeCheck(
      'comb-brg-2',
      'Detailing',
      `Column bearing stress ${c2.id}`,
      'IS 456:2000 Cl. 34.4',
      brg2.demand,
      brg2.limit,
      'MPa'
    ),
    makeCheck(
      'comb-punch-2',
      'Shear',
      `Punching shear ${c2.id} (${punchingCol2.condition})`,
      'IS 456:2000 Cl. 31.6',
      punchingCol2.tauV_MPa,
      punchingCol2.limit_MPa,
      'MPa'
    ),
    makeCheck(
      'comb-crack',
      'Serviceability',
      'Surface crack width',
      'IS 456:2000 Annex F',
      Math.max(topMid_mm, botCant_mm),
      crackLimit,
      'mm'
    ),
  ];

  const rebarWeightKg = bbsRows.reduce((s, r) => s + r.weightKg, 0);
  const overallStatus: 'PASS' | 'FAIL' =
    checks.every((c) => c.status !== 'FAIL') && !slsPressure.overturningUnstable ? 'PASS' : 'FAIL';

  return {
    geometry: {
      L_m: L,
      B_m: B,
      D_mm,
      colSpacing_m: spacing,
      leftOverhang_m: leftOH,
      rightOverhang_m: rightOH,
      col1X_m: col1X,
      col2X_m: col2X,
      loadCogFromCol1_m,
      footingCentroidFromCol1_m,
      Df_m,
    },
    bearingCapacity,
    settlement,
    slsPressure,
    ulsPressure,
    longitudinalProfile,
    flexure: {
      MuHogMax_kNm,
      MuSagMax_kNm,
      astXTopReq_mm2,
      astXBotReq_mm2,
      barsXTop,
      barsXBot,
      MuTransCol1_kNmpm,
      MuTransCol2_kNmpm,
      barsZCol1,
      barsZCol2,
      barsZMid,
    },
    oneWayShear,
    punchingCol1,
    punchingCol2,
    crackWidth: {
      topMid_mm,
      botCant_mm,
      limit_mm: crackLimit,
      status: Math.max(topMid_mm, botCant_mm) <= crackLimit + 1e-6 ? 'PASS' : 'FAIL',
    },
    quantities: {
      concreteVol_m3: L * B * D_m,
      excavationVol_m3: (L + 0.8) * (B + 0.8) * (Df_m + 0.1),
      formworkArea_m2: 2 * (L + B) * D_m,
      rebarWeightKg,
    },
    bbsRows,
    checks,
    overallStatus,
  };
}

/**
 * CoG-alignment optimizer for a rectangular two-column combined footing.
 * Aligns footing centroid with the resultant SLS column load (including moments & base shear arm)
 * while respecting boundary overhang and starting from user concrete grade / bar diameters.
 */
export function optimizeCombinedFootingLayout(input: CombinedFootingInput): CombinedFootingResult {
  const c1 = input.col1;
  const c2 = input.col2;
  const spacing = Math.max(0.5, input.colSpacing_m);
  const pTot = Math.max(10, c1.P_kN + c2.P_kN);
  const sumHx = (c1.Hx_kN ?? 0) + (c2.Hx_kN ?? 0);
  const dApprox = Math.max(0.4, (input.D_mm || 600) / 1000);
  const xCogForD = (dM: number) =>
    Math.max(
      c1.colB_mm / 2000,
      Math.min(
        spacing - c2.colB_mm / 2000,
        (c2.P_kN * spacing + (c1.Mx_kNm ?? 0) + (c2.Mx_kNm ?? 0) + sumHx * dM) / pTot
      )
    );
  const leftMin = roundUp(c1.colB_mm / 2000 + 0.1, 0.05);
  const rightMin = roundUp(c2.colB_mm / 2000 + 0.15, 0.05);
  const userLeft = roundUp(Math.max(leftMin, input.leftOverhang_m ?? 0.5), 0.05);

  const leftCandidates = Array.from(
    new Set([
      userLeft,
      roundUp(Math.max(leftMin, 0.45), 0.05),
      roundUp(Math.max(leftMin, 0.8), 0.05),
      roundUp(Math.max(leftMin, 1.2), 0.05),
      roundUp(Math.max(leftMin, 1.8), 0.05),
      roundUp(Math.max(leftMin, 2.5), 0.05),
    ])
  );

  const baseFck = Math.max(20, input.fck_MPa ?? 25);
  const fckTiers = Array.from(
    new Set([baseFck, 25, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))
  ).sort((a, b) => a - b);
  const baseDiaX = input.barDiaX_mm ?? 16;
  const baseDiaZ = input.barDiaZ_mm ?? 12;
  const diaPairs: Array<[number, number]> = [
    [baseDiaX, baseDiaZ],
    [16, 16],
    [20, 16],
    [25, 20],
    [25, 25],
    [32, 25],
    [32, 32],
  ];

  let bestPass: CombinedFootingResult | null = null;
  let bestFallback: CombinedFootingResult | null = null;
  let bestRatio = Infinity;

  const tryPass = (
    fck_MPa: number,
    diaX: number,
    diaZ: number,
    leftOHList: number[],
    maxB: number,
    maxD: number
  ) => {
    for (const leftOH of leftOHList) {
      const xCog = xCogForD(dApprox);
      const L_ideal = 2 * (leftOH + xCog);
      const rightOH = Math.max(rightMin, roundUp(L_ideal - leftOH - spacing, 0.1));
      const L_try = leftOH + spacing + rightOH;
      const probeSbc = computeIS6403BearingCapacity(input.soil, 2.0, L_try, input.Df_m ?? 1.5).qAllowableUsed;
      const startB = Math.max(1.2, roundUp((pTot * 1.15) / Math.max(25, probeSbc * L_try), 0.1));

      let B = startB;
      while (B <= maxB) {
        for (let D = 400; D <= maxD; D += D >= 1400 ? 100 : 50) {
          const res = designCombinedFootingIS456({
            ...input,
            leftOverhang_m: leftOH,
            rightOverhang_m: rightOH,
            B_m: B,
            D_mm: D,
            fck_MPa,
            barDiaX_mm: diaX,
            barDiaZ_mm: diaZ,
          });
          if (res.overallStatus === 'PASS') {
            const notes: string[] = [];
            if (fck_MPa !== baseFck) notes.push(`Concrete grade upgraded M${baseFck} → M${fck_MPa}`);
            if (diaX !== baseDiaX || diaZ !== baseDiaZ) {
              notes.push(`Bar sizes updated Ø${baseDiaX}/${baseDiaZ} → Ø${diaX}/${diaZ} mm`);
            }
            notes.push(`Sized to ${L_try.toFixed(2)} × ${B.toFixed(2)} × ${D} mm (left OH ${leftOH.toFixed(2)}m, right OH ${rightOH.toFixed(2)}m).`);
            const decorated: CombinedFootingResult = {
              ...res,
              optimizedParams: {
                fck_MPa,
                barDiaX_mm: diaX,
                barDiaZ_mm: diaZ,
                leftOverhang_m: leftOH,
                rightOverhang_m: rightOH,
              },
              optimizedNotes: notes,
            };
            if (!bestPass || decorated.quantities.concreteVol_m3 < bestPass.quantities.concreteVol_m3) {
              bestPass = decorated;
            }
            break;
          }
          const maxR = Math.max(...res.checks.map((c) => c.ratio));
          if (maxR < bestRatio) {
            bestRatio = maxR;
            bestFallback = {
              ...res,
              optimizedParams: {
                fck_MPa,
                barDiaX_mm: diaX,
                barDiaZ_mm: diaZ,
                leftOverhang_m: leftOH,
                rightOverhang_m: rightOH,
              },
            };
          }
          const stabFail = res.checks.some(
            (c) => (c.id === 'comb-contact' || c.id === 'comb-slide') && c.status === 'FAIL'
          );
          const geoFail = res.checks.some(
            (c) => (c.id === 'comb-sbc' || c.id === 'comb-settlement') && c.status === 'FAIL'
          );
          if (geoFail && !stabFail && D >= 600) break;
        }
        if (bestPass && L_try * B * 0.4 > bestPass.quantities.concreteVol_m3) break;
        B = roundUp(B + (B < 6.0 ? 0.2 : 0.4), 0.1);
      }
      if (bestPass) return;
    }
  };

  // Pass 1: respect user overhang, concrete grade, and bar sizes
  tryPass(baseFck, baseDiaX, baseDiaZ, leftCandidates.slice(0, 3), 10.0, 1800);
  // Pass 2: allow wider overhang & larger bars while keeping user's concrete grade
  if (!bestPass) {
    for (const [dx, dz] of diaPairs) {
      tryPass(baseFck, dx, dz, leftCandidates, 14.0, 2200);
      if (bestPass) break;
    }
  }
  // Pass 3: escalate concrete grade up to M60 and plan/depth bounds
  if (!bestPass) {
    for (const fck of fckTiers) {
      if (fck === baseFck) continue;
      for (const [dx, dz] of diaPairs) {
        tryPass(fck, dx, dz, leftCandidates, 16.0, 2600);
        if (bestPass) break;
      }
      if (bestPass) break;
    }
  }

  if (bestPass) return bestPass;

  const fallback = bestFallback ?? designCombinedFootingIS456(input);
  const failingLabels = fallback.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    ...fallback,
    optimizedNotes: [
      `No passing combined footing found within B≤16m, D≤2600mm, M60, Ø32 limits.`,
      `Remaining failing checks: ${failingLabels.join('; ') || 'see check table'}.`,
      `Remediation: consider Strap/Raft foundation, deeper embedment Df_m, or Pile Foundation (IS 2911).`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 5B. STRAP (CANTILEVER) FOOTING IS-CODE DESIGNER — IS 456:2000 / SP 34
// ---------------------------------------------------------------------------

export interface StrapFootingInput {
  col1: CombinedColumnSpec; // Exterior / property-line column
  col2: CombinedColumnSpec; // Interior column
  colSpacing_m: number;     // c/c distance between Col 1 & Col 2
  pad1L_m: number;          // along X (starts flush at property line x = 0)
  pad1B_m: number;          // along Z
  pad1D_mm: number;
  pad2L_m: number;          // along X (centered under Col 2)
  pad2B_m: number;          // along Z
  pad2D_mm: number;
  strapWidth_mm: number;
  strapDepth_mm: number;
  soilAbove_m?: number;
  Df_m?: number;
  fck_MPa?: number;
  fy_MPa?: number;
  gammaConc_kNm3?: number;
  gammaSoil_kNm3?: number;
  cover_mm?: number;
  soil: SoilProfileParams;
}

export interface StrapFootingResult {
  equilibrium: {
    xCol1_m: number;
    xPad1Center_m: number;
    xCol2_m: number;
    strapEccentricity_m: number;
    R1_sls_kN: number;
    R2_sls_kN: number;
    R1_uls_kN: number;
    R2_uls_kN: number;
    q1_sls_kPa: number;
    q2_sls_kPa: number;
    q1_uls_kPa: number;
    q2_uls_kPa: number;
  };
  bearingCapacityPad1: BearingCapacityResult;
  bearingCapacityPad2: BearingCapacityResult;
  strapProfile: SectionProfilePoint[];
  pad1Design: {
    MuZ_kNmpm: number;
    barsZ: BarSpacingSpec;
    MuX_kNmpm: number;
    barsX: BarSpacingSpec;
    shearZ: ShearStirrupDesign;
    punching: PunchingShearResult;
  };
  pad2Design: {
    Mu_kNmpm: number;
    barsX: BarSpacingSpec;
    barsZ: BarSpacingSpec;
    shear: ShearStirrupDesign;
    punching: PunchingShearResult;
  };
  strapBeam: {
    width_mm: number;
    depth_mm: number;
    dEff_mm: number;
    MuHogMax_kNm: number;
    MuSagMax_kNm: number;
    MuLim_kNm: number;
    VuMax_kN: number;
    astTopReq_mm2: number;
    astBotReq_mm2: number;
    ascTopComp_mm2: number;
    isDoublyReinforced: boolean;
    topBarDiaMm: number;
    topBarCount: number;
    botBarDiaMm: number;
    botBarCount: number;
    sideFaceBarsPerFace: number;
    stirrups: ShearStirrupDesign;
  };
  quantities: {
    concreteVol_m3: number;
    excavationVol_m3: number;
    rebarWeightKg: number;
  };
  bbsRows: BbsRow[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
  optimizedParams?: {
    pad1L_m: number;
    pad1B_m: number;
    pad1D_mm: number;
    pad2L_m: number;
    pad2B_m: number;
    pad2D_mm: number;
    strapWidth_mm: number;
    strapDepth_mm: number;
    fck_MPa: number;
  };
  optimizedNotes?: string[];
}

/**
 * IS 456 / SP 34 cantilever strap footing design: solves static equilibrium (R1, R2) for
 * uniform concentric soil pressures on both pads and designs Pad 1, Pad 2, and the
 * rigid connecting RCC strap beam (top/bottom flexural steel + closed stirrups).
 */
export function designStrapFootingIS456(input: StrapFootingInput): StrapFootingResult {
  const c1 = input.col1;
  const c2 = input.col2;
  const spacing = Math.max(1.0, input.colSpacing_m);
  const L1 = Math.max(c1.colB_mm / 1000 + 0.3, input.pad1L_m);
  const B1 = Math.max(c1.colH_mm / 1000 + 0.4, input.pad1B_m);
  const D1_mm = Math.max(250, input.pad1D_mm);
  const L2 = Math.max(c2.colB_mm / 1000 + 0.4, input.pad2L_m);
  const B2 = Math.max(c2.colH_mm / 1000 + 0.4, input.pad2B_m);
  const D2_mm = Math.max(250, input.pad2D_mm);
  const bw_mm = Math.max(250, input.strapWidth_mm);
  const Ds_mm = Math.max(Math.max(D1_mm, D2_mm), input.strapDepth_mm);
  const fck = Math.max(15, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const gammaSoil = Math.max(10, input.gammaSoil_kNm3 ?? 18);
  const cover_mm = Math.max(50, input.cover_mm ?? 50);
  const soilAbove = Math.max(0, input.soilAbove_m ?? 0.9);
  const Df_m = Math.max(Math.max(D1_mm, D2_mm) / 1000, input.Df_m ?? soilAbove + Math.max(D1_mm, D2_mm) / 1000);

  // Geometry measured from property line x = 0
  const xCol1 = c1.colB_mm / 2000;
  const xPad1Center = L1 / 2;
  const xCol2 = xCol1 + spacing;
  const lever = Math.max(0.5, xCol2 - xPad1Center);
  const strapEcc = xPad1Center - xCol1;

  // Clear strap span between pads
  const clearStart = L1;
  const clearEnd = Math.max(clearStart, xCol2 - L2 / 2);
  const clearLen = Math.max(0, clearEnd - clearStart);
  const wStrapSls = (bw_mm / 1000) * (Ds_mm / 1000) * gammaConc;
  const wStrapUls = 1.5 * wStrapSls;
  const wPad1Sls = L1 * B1 * ((D1_mm / 1000) * gammaConc + soilAbove * gammaSoil);
  const wPad2Sls = L2 * B2 * ((D2_mm / 1000) * gammaConc + soilAbove * gammaSoil);
  const strapWeightClear = wStrapSls * clearLen;
  const xStrapMid = clearStart + clearLen / 2;

  // SLS equilibrium (moments about xCol2; include horizontal shear moments Hx*Ds and transverse Mz+Hz*Ds)
  const strapH1x = c1.Hx_kN ?? 0;
  const strapH2x = c2.Hx_kN ?? 0;
  const strapH1z = c1.Hz_kN ?? 0;
  const strapH2z = c2.Hz_kN ?? 0;
  const strapMzTot = (c1.Mz_kNm ?? 0) + (c2.Mz_kNm ?? 0) + (strapH1z + strapH2z) * (Ds_mm / 1000);
  const strapMxTot = (c1.Mx_kNm ?? 0) + (c2.Mx_kNm ?? 0) + (strapH1x + strapH2x) * (Ds_mm / 1000);
  const R1_sls_kN =
    (c1.P_kN * (xCol2 - xCol1) +
      wPad1Sls * lever +
      strapWeightClear * (xCol2 - xStrapMid) -
      strapMxTot) /
    lever;
  const R2_sls_kN = c1.P_kN + c2.P_kN + wPad1Sls + wPad2Sls + strapWeightClear - R1_sls_kN;
  const eZ1Sls = Math.abs(R1_sls_kN) > 1e-6 ? Math.abs(c1.Mz_kNm ?? 0) + Math.abs(strapH1z) * (Ds_mm / 1000) : 0;
  const eZ2Sls = Math.abs(R2_sls_kN) > 1e-6 ? Math.abs(c2.Mz_kNm ?? 0) + Math.abs(strapH2z) * (Ds_mm / 1000) : 0;
  const q1_sls_kPa = R1_sls_kN <= 0 ? 0 : solveZeroTensionBiaxialPressure(R1_sls_kN, 0, eZ1Sls, L1, B1, 12).qMax;
  const q2_sls_kPa = R2_sls_kN <= 0 ? 0 : solveZeroTensionBiaxialPressure(R2_sls_kN, 0, eZ2Sls, L2, B2, 12).qMax;
  const strapOtResSls = Math.max(0, c1.P_kN * (xCol2 - xCol1) + wPad1Sls * lever + strapWeightClear * (xCol2 - xStrapMid));
  const strapOtDemSls = Math.max(0, strapMxTot);
  const fosOtStrap = strapOtDemSls < 1e-6 ? 99 : strapOtResSls / strapOtDemSls;
  const strapHres = Math.hypot(strapH1x + strapH2x, strapH1z + strapH2z);
  const strapPhiRad = (clamp(input.soil.phiDeg, 0, 50) * Math.PI) / 180;
  const strapMu = input.soil.frictionCoeff ?? clamp(Math.tan((2 / 3) * strapPhiRad), 0.30, 0.65);
  const strapCadh = (input.soil.adhesionFactor ?? 0.5) * Math.max(0, input.soil.c_kPa);
  const fosSlideStrap = strapHres < 1e-6 ? 99 : (strapMu * (R1_sls_kN + R2_sls_kN) + strapCadh * (L1 * B1 + L2 * B2)) / strapHres;

  // ULS equilibrium (net pad loads exclude pad SW which directly counters uniform soil pressure, keep strap beam SW)
  const Pu1 = Math.max(0, c1.Pu_kN ?? 1.5 * c1.P_kN);
  const Pu2 = Math.max(0, c2.Pu_kN ?? 1.5 * c2.P_kN);
  const Mux1 = (c1.Mux_kNm ?? 1.5 * (c1.Mx_kNm ?? 0)) + 1.5 * strapH1x * (Ds_mm / 1000);
  const Mux2 = (c2.Mux_kNm ?? 1.5 * (c2.Mx_kNm ?? 0)) + 1.5 * strapH2x * (Ds_mm / 1000);
  const R1_uls_kN =
    (Pu1 * (xCol2 - xCol1) + wStrapUls * clearLen * (xCol2 - xStrapMid) - Mux1 - Mux2) / lever;
  const R2_uls_kN = Pu1 + Pu2 + wStrapUls * clearLen - R1_uls_kN;
  const q1_uls_kPa = Math.max(0, R1_uls_kN / (L1 * B1));
  const q2_uls_kPa = Math.max(0, R2_uls_kN / (L2 * B2));

  // Bearing capacities & settlement (IS 8009 Pt 1)
  const bc1 = computeIS6403BearingCapacity(input.soil, Math.min(L1, B1), Math.max(L1, B1), Df_m, 0);
  const bc2 = computeIS6403BearingCapacity(input.soil, Math.min(L2, B2), Math.max(L2, B2), Df_m, 0);
  const sett1 = computeIS8009Settlement({
    qNet_kPa: Math.max(0, q1_sls_kPa - bc1.overburdenQ_kPa),
    B_m: Math.min(L1, B1),
    L_m: Math.max(L1, B1),
    Df_m,
    soilType: input.soil.soilType,
    foundationType: 'Strap',
    Es_kPa: input.soil.Es_kPa,
    nu: input.soil.nu,
    gamma_kNm3: input.soil.gamma_kNm3,
    gammaSat_kNm3: input.soil.gammaSat_kNm3,
    gwtDepth_m: input.soil.gwtDepth_m,
    spanBetweenCols_m: spacing,
  });
  const sett2 = computeIS8009Settlement({
    qNet_kPa: Math.max(0, q2_sls_kPa - bc2.overburdenQ_kPa),
    B_m: Math.min(L2, B2),
    L_m: Math.max(L2, B2),
    Df_m,
    soilType: input.soil.soilType,
    foundationType: 'Strap',
    Es_kPa: input.soil.Es_kPa,
    nu: input.soil.nu,
    gamma_kNm3: input.soil.gamma_kNm3,
    gammaSat_kNm3: input.soil.gammaSat_kNm3,
    gwtDepth_m: input.soil.gwtDepth_m,
    spanBetweenCols_m: spacing,
  });
  void strapMzTot;

  // Strap beam 1D BMD & SFD from x = 0 to x = xCol2 + L2/2 (61 stations)
  const xEnd = xCol2 + L2 / 2;
  const nSt = 61;
  const dx = xEnd / (nSt - 1);
  const strapProfile: SectionProfilePoint[] = [];
  let MuHogMax_kNm = 0;
  let MuSagMax_kNm = 0;
  let VuMax_kN = 0;
  const w1Uls = R1_uls_kN / L1;
  const w2Uls = R2_uls_kN / L2;
  const c1B = c1.colB_mm / 1000;
  const c2B = c2.colB_mm / 1000;

  let V = 0;
  let M = 0;
  for (let i = 0; i < nSt; i++) {
    const x = i * dx;
    const xPrev = i === 0 ? 0 : (i - 1) * dx;
    if (i > 0) {
      const ovPad1 = Math.max(0, Math.min(x, L1) - Math.max(xPrev, 0));
      const ovPad2 = Math.max(0, Math.min(x, xCol2 + L2 / 2) - Math.max(xPrev, xCol2 - L2 / 2));
      const ovClear = Math.max(0, Math.min(x, clearEnd) - Math.max(xPrev, clearStart));
      const ovC1 = Math.max(0, Math.min(x, xCol1 + c1B / 2) - Math.max(xPrev, xCol1 - c1B / 2));
      const ovC2 = Math.max(0, Math.min(x, xCol2 + c2B / 2) - Math.max(xPrev, xCol2 - c2B / 2));
      const fUp = ovPad1 * w1Uls + ovPad2 * w2Uls;
      const fDn = (ovC1 / Math.max(0.05, c1B)) * Pu1 + (ovC2 / Math.max(0.05, c2B)) * Pu2 + ovClear * wStrapUls;
      const dV = fUp - fDn;
      const jM1 = xPrev < xCol1 && x >= xCol1 ? Mux1 : 0;
      const jM2 = xPrev < xCol2 && x >= xCol2 ? Mux2 : 0;
      M += (V + 0.5 * dV) * dx + jM1 + jM2;
      V += dV;
    }
    if (M < 0) MuHogMax_kNm = Math.max(MuHogMax_kNm, Math.abs(M));
    if (M > 0) MuSagMax_kNm = Math.max(MuSagMax_kNm, M);
    VuMax_kN = Math.max(VuMax_kN, Math.abs(V));

    const qLocal = x <= L1 ? q1_uls_kPa : x >= xCol2 - L2 / 2 ? q2_uls_kPa : 0;
    strapProfile.push({ pos_m: x, q_kPa: qLocal, Mu_kNm: M, Vu_kN: V });
  }

  // Strap beam design (high hogging top tension!)
  const dStrap_mm = Math.max(150, Ds_mm - cover_mm - 10 - 12.5);
  const flexStrapHog = solveIS456Flexure(MuHogMax_kNm, bw_mm, dStrap_mm, fck, fy, cover_mm + 20);
  const flexStrapSag = solveIS456Flexure(MuSagMax_kNm, bw_mm, dStrap_mm, fck, fy, cover_mm + 20);
  const astBeamMin = (0.85 * bw_mm * dStrap_mm) / fy;
  const astTopReq_mm2 = Math.max(astBeamMin, flexStrapHog.AstReq_mm2);
  const astBotReq_mm2 = Math.max(astBeamMin, flexStrapSag.AstReq_mm2, flexStrapHog.AscReq_mm2);

  const pickBeamBars = (astReq: number): { dia: number; count: number } => {
    for (const dia of [16, 20, 25, 32]) {
      const cnt = Math.max(2, Math.ceil(astReq / barArea_mm2(dia)));
      const clearNeeded = cnt * dia + (cnt - 1) * Math.max(25, dia) + 2 * (cover_mm + 12);
      if (clearNeeded <= bw_mm + 5) return { dia, count: cnt };
    }
    return { dia: 25, count: Math.max(2, Math.ceil(astReq / barArea_mm2(25))) };
  };
  const topBars = pickBeamBars(astTopReq_mm2);
  const botBars = pickBeamBars(astBotReq_mm2);
  const topAstProv = topBars.count * barArea_mm2(topBars.dia);
  const ptStrap = (topAstProv / (bw_mm * dStrap_mm)) * 100;
  const stirrups = designShearStirrups(VuMax_kN, bw_mm, dStrap_mm, fck, fy, ptStrap, false);
  // Side-face reinforcement if depth > 750 mm (IS 456 Cl. 26.5.1.3)
  const sideFaceBarsPerFace = Ds_mm > 750 ? Math.max(2, Math.ceil((0.0005 * bw_mm * Ds_mm) / barArea_mm2(12))) : 0;

  // Pad 1 design (cantilever in Z from face of strap beam!)
  const minRatio = getIS456MinSteelRatio(fy);
  const d1_mm = Math.max(100, D1_mm - cover_mm - 8);
  const cantZ1 = Math.max(0.05, (B1 - bw_mm / 1000) / 2);
  const MuZ1_pm = 0.5 * q1_uls_kPa * cantZ1 * cantZ1;
  const barsZ1 = selectBarSpacing(
    Math.max(minRatio * 1000 * D1_mm, solveIS456Flexure(MuZ1_pm, 1000, d1_mm, fck, fy).AstReq_mm2),
    d1_mm,
    12
  );
  const barsX1 = selectBarSpacing(minRatio * 1000 * D1_mm, Math.max(80, d1_mm - 12), 12);
  const vuZ1 = q1_uls_kPa * Math.max(0, cantZ1 - d1_mm / 1000);
  const shearZ1 = designShearStirrups(vuZ1, 1000, d1_mm, fck, fy, (barsZ1.astProvided_mm2pm / (1000 * d1_mm)) * 100, true);
  const punch1 = checkPunchingShearIS456({
    columnId: c1.id,
    colX_m: xCol1 - xPad1Center,
    colZ_m: 0,
    colB_mm: c1.colB_mm,
    colH_mm: c1.colH_mm,
    slabL_m: L1,
    slabB_m: B1,
    dAvg_mm: d1_mm,
    fck_MPa: fck,
    Pu_kN: Pu1,
    Mux_kNm: Mux1,
    soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
      integratePressurePlane({ a: q1_uls_kPa, b: 0, c: 0 }, x1, x2, z1, z2, rx, rz, 12),
  });

  // Pad 2 design (concentric pad centered under Col 2)
  const d2_mm = Math.max(100, D2_mm - cover_mm - 8);
  const cantX2 = Math.max(0.05, (L2 - c2.colB_mm / 1000) / 2);
  const cantZ2 = Math.max(0.05, (B2 - c2.colH_mm / 1000) / 2);
  const Mu2_pm = 0.5 * q2_uls_kPa * Math.pow(Math.max(cantX2, cantZ2), 2);
  const barsX2 = selectBarSpacing(
    Math.max(minRatio * 1000 * D2_mm, solveIS456Flexure(Mu2_pm, 1000, d2_mm, fck, fy).AstReq_mm2),
    d2_mm,
    12
  );
  const barsZ2 = selectBarSpacing(
    Math.max(minRatio * 1000 * D2_mm, solveIS456Flexure(0.5 * q2_uls_kPa * cantZ2 * cantZ2, 1000, d2_mm - 12, fck, fy).AstReq_mm2),
    Math.max(80, d2_mm - 12),
    12
  );
  const vu2 = q2_uls_kPa * Math.max(0, Math.max(cantX2, cantZ2) - d2_mm / 1000);
  const shear2 = designShearStirrups(vu2, 1000, d2_mm, fck, fy, (barsX2.astProvided_mm2pm / (1000 * d2_mm)) * 100, true);
  const punch2 = checkPunchingShearIS456({
    columnId: c2.id,
    colX_m: 0,
    colZ_m: 0,
    colB_mm: c2.colB_mm,
    colH_mm: c2.colH_mm,
    slabL_m: L2,
    slabB_m: B2,
    dAvg_mm: d2_mm,
    fck_MPa: fck,
    Pu_kN: Pu2,
    Mux_kNm: Mux2,
    soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
      integratePressurePlane({ a: q2_uls_kPa, b: 0, c: 0 }, x1, x2, z1, z2, rx, rz, 12),
  });

  // Quantities & BBS
  const strapVol = (bw_mm / 1000) * (Ds_mm / 1000) * clearLen;
  const strapOverlapExtra =
    (bw_mm / 1000) * Math.max(0, Ds_mm - D1_mm) / 1000 * L1 +
    (bw_mm / 1000) * Math.max(0, Ds_mm - D2_mm) / 1000 * L2;
  const concreteVol_m3 = L1 * B1 * (D1_mm / 1000) + L2 * B2 * (D2_mm / 1000) + strapVol + strapOverlapExtra;
  const excavationVol_m3 =
    ((L1 + 0.6) * (B1 + 0.6) + (L2 + 0.6) * (B2 + 0.6) + (bw_mm / 1000 + 0.4) * clearLen) * (Df_m + 0.1);

  const strapTotalLen_mm = Math.round(xEnd * 1000 - 2 * cover_mm + 2 * 300);
  const bbsRows: BbsRow[] = [
    {
      mark: 'ST-T',
      description: 'Strap beam top main bars (hogging)',
      diaMm: topBars.dia,
      shape: 'L-Bar',
      count: topBars.count,
      cuttingLengthMm: strapTotalLen_mm,
      totalLengthM: (topBars.count * strapTotalLen_mm) / 1000,
      weightKg: (topBars.count * strapTotalLen_mm * barWeightPerM(topBars.dia)) / 1000,
    },
    {
      mark: 'ST-B',
      description: 'Strap beam bottom bars',
      diaMm: botBars.dia,
      shape: 'L-Bar',
      count: botBars.count,
      cuttingLengthMm: strapTotalLen_mm,
      totalLengthM: (botBars.count * strapTotalLen_mm) / 1000,
      weightKg: (botBars.count * strapTotalLen_mm * barWeightPerM(botBars.dia)) / 1000,
    },
    {
      mark: 'ST-V',
      description: `Strap closed stirrups (${stirrups.legs}-leg)`,
      diaMm: stirrups.diaMm,
      shape: 'Stirrup',
      spacingMm: stirrups.spacingMm,
      count: Math.floor((xEnd * 1000) / stirrups.spacingMm) + 1,
      cuttingLengthMm: Math.round(
        2 * (bw_mm + Ds_mm - 4 * cover_mm) +
          20 * stirrups.diaMm +
          (stirrups.legs >= 4 ? Math.ceil((stirrups.legs - 2) / 2) * (2 * (Ds_mm - 2 * cover_mm) + 0.5 * (bw_mm - 2 * cover_mm) + 20 * stirrups.diaMm) : 0)
      ),
      totalLengthM:
        ((Math.floor((xEnd * 1000) / stirrups.spacingMm) + 1) *
          (2 * (bw_mm + Ds_mm - 4 * cover_mm) +
            20 * stirrups.diaMm +
            (stirrups.legs >= 4 ? Math.ceil((stirrups.legs - 2) / 2) * (2 * (Ds_mm - 2 * cover_mm) + 0.5 * (bw_mm - 2 * cover_mm) + 20 * stirrups.diaMm) : 0))) /
        1000,
      weightKg:
        ((Math.floor((xEnd * 1000) / stirrups.spacingMm) + 1) *
          (2 * (bw_mm + Ds_mm - 4 * cover_mm) +
            20 * stirrups.diaMm +
            (stirrups.legs >= 4 ? Math.ceil((stirrups.legs - 2) / 2) * (2 * (Ds_mm - 2 * cover_mm) + 0.5 * (bw_mm - 2 * cover_mm) + 20 * stirrups.diaMm) : 0)) *
          barWeightPerM(stirrups.diaMm)) /
        1000,
    },
    ...(sideFaceBarsPerFace > 0
      ? [{
          mark: 'ST-SF',
          description: `Strap side-face reinforcement (${sideFaceBarsPerFace}/face, IS 456 Cl. 26.5.1.3)`,
          diaMm: 12,
          shape: 'Straight' as const,
          count: sideFaceBarsPerFace * 2,
          cuttingLengthMm: Math.round(xEnd * 1000 - 2 * cover_mm),
          totalLengthM: (sideFaceBarsPerFace * 2 * Math.round(xEnd * 1000 - 2 * cover_mm)) / 1000,
          weightKg: (sideFaceBarsPerFace * 2 * Math.round(xEnd * 1000 - 2 * cover_mm) * barWeightPerM(12)) / 1000,
        }]
      : []),
  ];
  const pad1ZCnt = Math.floor((L1 * 1000) / barsZ1.spacingMm) + 1;
  const pad1XCnt = Math.floor((B1 * 1000) / barsX1.spacingMm) + 1;
  const pad2XCnt = Math.floor((B2 * 1000) / barsX2.spacingMm) + 1;
  const pad2ZCnt = Math.floor((L2 * 1000) / barsZ2.spacingMm) + 1;
  const addPadRow = (mark: string, desc: string, dia: number, sp: number, cnt: number, cut: number) => {
    bbsRows.push({
      mark,
      description: desc,
      diaMm: dia,
      shape: 'U-Bar',
      spacingMm: sp,
      count: cnt,
      cuttingLengthMm: cut,
      totalLengthM: (cnt * cut) / 1000,
      weightKg: (cnt * cut * barWeightPerM(dia)) / 1000,
    });
  };
  addPadRow('P1-Z', 'Pad 1 bottom transverse (Z)', barsZ1.diaMm, barsZ1.spacingMm, pad1ZCnt, Math.round(B1 * 1000 + 250));
  addPadRow('P1-X', 'Pad 1 bottom longitudinal (X)', barsX1.diaMm, barsX1.spacingMm, pad1XCnt, Math.round(L1 * 1000 + 250));
  addPadRow('P2-X', 'Pad 2 bottom main (X)', barsX2.diaMm, barsX2.spacingMm, pad2XCnt, Math.round(L2 * 1000 + 250));
  addPadRow('P2-Z', 'Pad 2 bottom main (Z)', barsZ2.diaMm, barsZ2.spacingMm, pad2ZCnt, Math.round(B2 * 1000 + 250));
  const rebarWeightKg = bbsRows.reduce((s, r) => s + r.weightKg, 0);

  const checks: FoundationCheckItem[] = [
    makeCheck(
      'strap-sbc-1',
      'Geotechnical',
      'Pad 1 bearing pressure (gross)',
      'IS 6403:1981 Cl. 5.1.2',
      q1_sls_kPa,
      bc1.qAllowableUsed + bc1.overburdenQ_kPa,
      'kPa'
    ),
    makeCheck(
      'strap-sbc-2',
      'Geotechnical',
      'Pad 2 bearing pressure (gross)',
      'IS 6403:1981 Cl. 5.1.2',
      q2_sls_kPa,
      bc2.qAllowableUsed + bc2.overburdenQ_kPa,
      'kPa'
    ),
    makeCheck(
      'strap-r1-pos',
      'Stability',
      'Pad 1 net reaction positive (no uplift)',
      'IS 1904:1986',
      R1_sls_kN < 0 ? Math.abs(R1_sls_kN) : 0,
      R1_sls_kN < 0 ? 0.01 : Math.max(1, c1.P_kN),
      'kN'
    ),
    makeCheck(
      'strap-r2-pos',
      'Stability',
      'Pad 2 net reaction positive (no uplift)',
      'IS 1904:1986',
      R2_sls_kN < 0 ? Math.abs(R2_sls_kN) : 0,
      R2_sls_kN < 0 ? 0.01 : Math.max(1, c2.P_kN),
      'kN'
    ),
    makeCheck(
      'strap-beam-shear',
      'Shear',
      'Strap beam shear stress vs tau_c,max',
      'IS 456:2000 Table 20 & Cl. 40.4',
      stirrups.tauV_MPa,
      stirrups.tauCMax_MPa,
      'MPa'
    ),
    makeCheck(
      'strap-beam-flex',
      'Flexure',
      'Strap beam hogging moment vs Mu,cap',
      'IS 456:2000 Cl. 38.1 / Annex G',
      MuHogMax_kNm,
      flexStrapHog.isSinglyOk
        ? flexStrapHog.MuLim_kNm
        : (() => {
            const dPrime = cover_mm + 20;
            const xuMax = getIS456XuMaxRatio(fy) * dStrap_mm;
            const epsSc = 0.0035 * Math.max(0, 1 - dPrime / Math.max(1, xuMax));
            const fsc = Math.min(0.87 * fy, epsSc * 200000);
            const ascCap = Math.min(botBars.count * barArea_mm2(botBars.dia), 0.04 * bw_mm * Ds_mm);
            return (
              flexStrapHog.MuLim_kNm +
              (ascCap * Math.max(0, fsc - 0.45 * fck) * Math.max(50, dStrap_mm - dPrime)) / 1e6
            );
          })(),
      'kNm',
      false,
      !flexStrapHog.isSinglyOk ? 'Designed as doubly reinforced strap beam' : undefined
    ),
    makeCheck(
      'strap-sett-1',
      'Geotechnical',
      'Pad 1 total settlement',
      'IS 8009 (Pt 1) & IS 1904',
      sett1.totalSettlement_mm,
      sett1.permissible_mm,
      'mm'
    ),
    makeCheck(
      'strap-sett-2',
      'Geotechnical',
      'Pad 2 total settlement',
      'IS 8009 (Pt 1) & IS 1904',
      sett2.totalSettlement_mm,
      sett2.permissible_mm,
      'mm'
    ),
    makeFosCheck('strap-slide', 'Stability', 'Sliding stability FOS', 'IS 1904:1986 Cl. 17', fosSlideStrap, 1.5),
    makeFosCheck('strap-ot', 'Stability', 'Overturning stability FOS', 'IS 1904:1986 Cl. 17', fosOtStrap, 1.5),
    makeCheck(
      'strap-p1-1way',
      'Shear',
      'Pad 1 one-way shear Z',
      'IS 456:2000 Table 19',
      shearZ1.tauV_MPa,
      shearZ1.tauC_MPa,
      'MPa'
    ),
    makeCheck(
      'strap-p2-1way',
      'Shear',
      'Pad 2 one-way shear',
      'IS 456:2000 Table 19',
      shear2.tauV_MPa,
      shear2.tauC_MPa,
      'MPa'
    ),
    makeCheck(
      'strap-p1-punch',
      'Shear',
      `Pad 1 punching shear (${punch1.condition})`,
      'IS 456:2000 Cl. 31.6',
      punch1.tauV_MPa,
      punch1.limit_MPa,
      'MPa'
    ),
    makeCheck(
      'strap-p2-punch',
      'Shear',
      `Pad 2 punching shear (${punch2.condition})`,
      'IS 456:2000 Cl. 31.6',
      punch2.tauV_MPa,
      punch2.limit_MPa,
      'MPa'
    ),
  ];

  return {
    equilibrium: {
      xCol1_m: xCol1,
      xPad1Center_m: xPad1Center,
      xCol2_m: xCol2,
      strapEccentricity_m: strapEcc,
      R1_sls_kN,
      R2_sls_kN,
      R1_uls_kN,
      R2_uls_kN,
      q1_sls_kPa,
      q2_sls_kPa,
      q1_uls_kPa,
      q2_uls_kPa,
    },
    bearingCapacityPad1: bc1,
    bearingCapacityPad2: bc2,
    strapProfile,
    pad1Design: {
      MuZ_kNmpm: MuZ1_pm,
      barsZ: barsZ1,
      MuX_kNmpm: 0,
      barsX: barsX1,
      shearZ: shearZ1,
      punching: punch1,
    },
    pad2Design: {
      Mu_kNmpm: Mu2_pm,
      barsX: barsX2,
      barsZ: barsZ2,
      shear: shear2,
      punching: punch2,
    },
    strapBeam: {
      width_mm: bw_mm,
      depth_mm: Ds_mm,
      dEff_mm: dStrap_mm,
      MuHogMax_kNm,
      MuSagMax_kNm,
      MuLim_kNm: flexStrapHog.MuLim_kNm,
      VuMax_kN,
      astTopReq_mm2,
      astBotReq_mm2,
      ascTopComp_mm2: flexStrapHog.AscReq_mm2,
      isDoublyReinforced: !flexStrapHog.isSinglyOk,
      topBarDiaMm: topBars.dia,
      topBarCount: topBars.count,
      botBarDiaMm: botBars.dia,
      botBarCount: botBars.count,
      sideFaceBarsPerFace,
      stirrups,
    },
    quantities: {
      concreteVol_m3,
      excavationVol_m3,
      rebarWeightKg,
    },
    bbsRows,
    checks,
    overallStatus: checks.every((c) => c.status !== 'FAIL') && R1_sls_kN > 0 && R2_sls_kN > 0 ? 'PASS' : 'FAIL',
  };
}

/**
 * Optimizes exterior Pad 1, interior Pad 2, rigid strap beam dimensions, and concrete grade
 * independently so all IS 456 / IS 6403 bearing, punching, shear, flexure & equilibrium checks PASS.
 */
export function optimizeStrapFootingIS456(input: StrapFootingInput): StrapFootingResult {
  const baseFck = Math.max(20, input.fck_MPa ?? 25);
  const fckTiers = Array.from(
    new Set([baseFck, 25, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))
  ).sort((a, b) => a - b);
  const spacing = Math.max(1.0, input.colSpacing_m);
  const c1 = input.col1;
  const c2 = input.col2;
  const pTot = Math.max(20, c1.P_kN + c2.P_kN);
  const xCol1 = c1.colB_mm / 2000;
  const xCol2 = xCol1 + spacing;
  const DfEst = input.Df_m ?? (input.soilAbove_m ?? 0.9) + 0.6;
  const probeSbc = computeIS6403BearingCapacity(input.soil, 2.0, 2.5, DfEst).qAllowableUsed;

  const pad1LMin = Math.max(1.0, roundUp(c1.colB_mm / 1000 + 0.5, 0.1));
  const pad1LMax = Math.min(5.0, Math.max(pad1LMin + 0.4, roundUp(spacing * 0.65, 0.1)));
  const round2 = (v: number) => Number(v.toFixed(2));
  const pad1LCandidates: number[] = [];
  for (let l1 = pad1LMin; l1 <= pad1LMax + 1e-6; l1 = round2(roundUp(l1 + 0.25, 0.1))) {
    pad1LCandidates.push(l1);
  }
  const strapSizes: Array<[number, number]> = [
    [Math.max(350, input.strapWidth_mm), Math.max(600, input.strapDepth_mm)],
    [450, 900],
    [550, 1100],
    [650, 1300],
    [750, 1550],
    [850, 1800],
    [1000, 2100],
  ];
  const padDepths = [450, 550, 650, 750, 900, 1050, 1250, 1450, 1650];

  let bestFallback: StrapFootingResult | null = null;
  let bestRatio = Infinity;

  for (const fck_MPa of fckTiers) {
    for (const pad1L of pad1LCandidates) {
      const lever = Math.max(0.5, xCol2 - pad1L / 2);
      const estR1Raw =
        (c1.P_kN * spacing - (c1.Mx_kNm ?? 0) - (c2.Mx_kNm ?? 0)) / lever;
      const estR1 = Math.max(20, estR1Raw * 1.15);
      const estR2 = Math.max(20, (pTot - Math.max(0, estR1Raw)) * 1.15);
      const minB1 = Math.max(c1.colH_mm / 1000 + 0.5, roundUp(estR1 / Math.max(25, probeSbc * pad1L), 0.1));
      const minS2 = Math.max(
        c2.colB_mm / 1000 + 0.5,
        c2.colH_mm / 1000 + 0.5,
        roundUp(Math.sqrt(estR2 / Math.max(25, probeSbc)), 0.1)
      );

      // Step 1: Size Pad 1 B and Pad 2 square side independently to pass SBC & R2 > 0
      let pad1B = Math.min(10.0, minB1);
      let pad2S = Math.min(10.0, minS2);
      let sbcOk = false;
      for (let g = 0; g < 35; g++) {
        const probe = designStrapFootingIS456({
          ...input,
          pad1L_m: pad1L,
          pad1B_m: pad1B,
          pad1D_mm: 600,
          pad2L_m: pad2S,
          pad2B_m: pad2S,
          pad2D_mm: 600,
          strapWidth_mm: strapSizes[0][0],
          strapDepth_mm: Math.max(600, strapSizes[0][1]),
          fck_MPa,
        });
        const sbc1Fail = probe.checks.some((c) => c.id === 'strap-sbc-1' && c.status === 'FAIL');
        const sbc2Fail = probe.checks.some((c) => c.id === 'strap-sbc-2' && c.status === 'FAIL');
        const r2Fail = probe.equilibrium.R2_sls_kN <= 0;
        const maxR = Math.max(...probe.checks.map((c) => c.ratio));
        if (maxR < bestRatio) {
          bestRatio = maxR;
          bestFallback = {
            ...probe,
            optimizedParams: {
              pad1L_m: pad1L,
              pad1B_m: pad1B,
              pad1D_mm: 600,
              pad2L_m: pad2S,
              pad2B_m: pad2S,
              pad2D_mm: 600,
              strapWidth_mm: strapSizes[0][0],
              strapDepth_mm: Math.max(600, strapSizes[0][1]),
              fck_MPa,
            },
          };
        }
        if (r2Fail) break; // R2 uplift needs smaller pad1L (longer lever)
        if (!sbc1Fail && !sbc2Fail) {
          sbcOk = true;
          break;
        }
        if (sbc1Fail) pad1B = round2(roundUp(pad1B + 0.25, 0.1));
        if (sbc2Fail) pad2S = round2(roundUp(pad2S + 0.25, 0.1));
        if (pad1B > 10.5 || pad2S > 10.5) break;
      }
      if (!sbcOk) continue;

      // Step 2: Independently step pad depths (with small extra plan margin if needed) and strap beam size
      for (const extraPlan of [0, 0.4, 0.8]) {
        const p1B = round2(roundUp(pad1B + extraPlan, 0.1));
        const p2S = round2(roundUp(pad2S + extraPlan, 0.1));
        if (p1B > 11.5 || p2S > 11.5) continue;

        let p1D = padDepths[0];
        let p2D = padDepths[0];
        for (let di = 0; di < padDepths.length; di++) {
          const dTry = padDepths[di];
          const pCheck = designStrapFootingIS456({
            ...input,
            pad1L_m: pad1L,
            pad1B_m: p1B,
            pad1D_mm: p1D,
            pad2L_m: p2S,
            pad2B_m: p2S,
            pad2D_mm: p2D,
            strapWidth_mm: strapSizes[0][0],
            strapDepth_mm: Math.max(Math.max(p1D, p2D), strapSizes[0][1]),
            fck_MPa,
          });
          const p1Fail = pCheck.checks.some(
            (c) => (c.id === 'strap-p1-1way' || c.id === 'strap-p1-punch') && c.status === 'FAIL'
          );
          const p2Fail = pCheck.checks.some(
            (c) => (c.id === 'strap-p2-1way' || c.id === 'strap-p2-punch') && c.status === 'FAIL'
          );
          if (!p1Fail && !p2Fail) break;
          if (p1Fail) p1D = dTry;
          if (p2Fail) p2D = dTry;
        }

        for (const [sw0, sd0] of strapSizes) {
          const sw = sw0;
          const sd = Math.max(Math.max(p1D, p2D), sd0);
          const res = designStrapFootingIS456({
            ...input,
            pad1L_m: pad1L,
            pad1B_m: p1B,
            pad1D_mm: p1D,
            pad2L_m: p2S,
            pad2B_m: p2S,
            pad2D_mm: p2D,
            strapWidth_mm: sw,
            strapDepth_mm: sd,
            fck_MPa,
          });
          if (res.overallStatus === 'PASS') {
            const notes: string[] = [];
            if (fck_MPa !== baseFck) notes.push(`Concrete grade upgraded M${baseFck} → M${fck_MPa}`);
            notes.push(
              `Pad 1: ${pad1L.toFixed(2)}×${p1B.toFixed(2)}×${p1D}mm, Pad 2: ${p2S.toFixed(2)}×${p2S.toFixed(2)}×${p2D}mm, Strap: ${sw}×${sd}mm.`
            );
            return {
              ...res,
              optimizedParams: {
                pad1L_m: pad1L,
                pad1B_m: p1B,
                pad1D_mm: p1D,
                pad2L_m: p2S,
                pad2B_m: p2S,
                pad2D_mm: p2D,
                strapWidth_mm: sw,
                strapDepth_mm: sd,
                fck_MPa,
              },
              optimizedNotes: notes,
            };
          }
          const maxR = Math.max(...res.checks.map((c) => c.ratio));
          if (maxR < bestRatio) {
            bestRatio = maxR;
            bestFallback = {
              ...res,
              optimizedParams: {
                pad1L_m: pad1L,
                pad1B_m: p1B,
                pad1D_mm: p1D,
                pad2L_m: p2S,
                pad2B_m: p2S,
                pad2D_mm: p2D,
                strapWidth_mm: sw,
                strapDepth_mm: sd,
                fck_MPa,
              },
            };
          }
          // Current iteration's SBC check (NOT stale bestFallback!)
          const curSbcFail = res.checks.some(
            (c) => (c.id === 'strap-sbc-1' || c.id === 'strap-sbc-2') && c.status === 'FAIL'
          );
          if (curSbcFail && sd >= 1100) break;
        }
      }
    }
  }

  const fallback = bestFallback ?? designStrapFootingIS456(input);
  const failingLabels = fallback.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    ...fallback,
    optimizedNotes: [
      `No passing strap footing found within Pad≤11.5m, D≤1650mm, Strap≤1000×2100mm, M60 limits.`,
      `Remaining failing checks: ${failingLabels.join('; ') || 'see check table'}.`,
      `Remediation: increase column spacing/offset, deepen Df_m, or switch to Combined/Raft/Pile Foundation.`,
    ],
  };
}

// ---------------------------------------------------------------------------
// 6. 2D RAFT / MAT FOUNDATION WINKLER FEM SOLVER — IS 2950 (PART 1):1981
// ---------------------------------------------------------------------------

export interface RaftColumnLoad {
  id: string;
  x_m: number;     // relative to raft center [-L/2, +L/2]
  z_m: number;     // relative to raft center [-B/2, +B/2]
  colB_mm: number; // along X
  colH_mm: number; // along Z
  P_kN: number;    // SLS downward axial force
  Mx_kNm?: number; // SLS moment creating slope along X
  Mz_kNm?: number; // SLS moment creating slope along Z
  Pu_kN?: number;  // Optional ULS factored axial force (defaults to 1.5*P)
  Mux_kNm?: number;
  Muz_kNm?: number;
}

export interface RaftWinklerInput {
  L_m: number;              // length along X
  B_m: number;              // width along Z
  D_mm: number;             // mat thickness (mm)
  Df_m?: number;            // depth of founding below GL
  columns: RaftColumnLoad[];
  soil: SoilProfileParams;
  ks_kNm3?: number;         // Winkler subgrade reaction modulus (kN/m^3)
  nx?: number;              // mesh divisions along X (clamped 8..24, default 16)
  nz?: number;              // mesh divisions along Z (clamped 8..24, default 16)
  fck_MPa?: number;
  fy_MPa?: number;
  cover_mm?: number;
  gammaConc_kNm3?: number;
  includeSelfWeight?: boolean;
  maxUpliftIterations?: number;
  clayLayers?: ConsolidationLayer[];
}

export interface RaftDesignStrip {
  id: string;
  direction: 'X' | 'Z';
  kind: 'Column' | 'MidBay';
  coord_m: number;     // Z coord for X-strip, X coord for Z-strip
  width_m: number;
  mBotPeak_kNmpm: number;
  mTopPeak_kNmpm: number;
  astBotReq_mm2pm: number;
  astTopReq_mm2pm: number;
  barsBot: BarSpacingSpec;
  barsTop: BarSpacingSpec;
}

export interface RaftWinklerResult {
  nodesX: number[];
  nodesZ: number[];
  wGridMm: number[][];        // [iz][ix] SLS settlement (mm, + downward)
  qGridKPa: number[][];       // [iz][ix] SLS soil contact pressure (kPa, >= 0)
  mxGrid: number[][];         // [iz][ix] ULS M_xx (kNm/m, + sagging bottom tension)
  mzGrid: number[][];         // [iz][ix] ULS M_zz (kNm/m, + sagging bottom tension)
  mxyGrid: number[][];        // [iz][ix] ULS M_xz twisting (kNm/m)
  woodArmer: {
    mxBot: number[][];
    mxTop: number[][];
    mzBot: number[][];
    mzTop: number[][];
    astXBot: number[][];      // mm^2/m
    astXTop: number[][];
    astZBot: number[][];
    astZTop: number[][];
    peakMxBot_kNmpm: number;
    peakMxTop_kNmpm: number;
    peakMzBot_kNmpm: number;
    peakMzTop_kNmpm: number;
    suggestedBotX: BarSpacingSpec;
    suggestedTopX: BarSpacingSpec;
    suggestedBotZ: BarSpacingSpec;
    suggestedTopZ: BarSpacingSpec;
  };
  designStrips: RaftDesignStrip[];
  punchingChecks: PunchingShearResult[];
  rigidity: {
    kr_IS2950: number;
    characteristicLength_m: number;
    rigidSpacingThreshold_m: number;
    maxColumnSpacing_m: number;
    classification: 'Rigid' | 'Semi-Rigid' | 'Flexible';
    clause: string;
  };
  bearingCapacity: BearingCapacityResult;
  settlement: SettlementResult;
  summary: {
    ksUsed_kNm3: number;
    maxSettlement_mm: number;
    minSettlement_mm: number;
    differentialSettlement_mm: number;
    qMax_kPa: number;
    qAvg_kPa: number;
    upliftNodeCount: number;
    totalNodeCount: number;
    upliftIterations: number;
    equilibriumErrorPct: number;
    overturningUnstable: boolean;
  };
  quantities: {
    concreteVol_m3: number;
    excavationVol_m3: number;
    rebarWeightKg: number;
  };
  bbsRows: BbsRow[];
  checks: FoundationCheckItem[];
  overallStatus: 'PASS' | 'FAIL';
}

export function buildRaftBbsRows(
  L_m: number,
  B_m: number,
  D_mm: number,
  coverEffMm: number,
  woodArmer: {
    suggestedBotX: BarSpacingSpec;
    suggestedTopX: BarSpacingSpec;
    suggestedBotZ: BarSpacingSpec;
    suggestedTopZ: BarSpacingSpec;
  }
): { bbsRows: BbsRow[]; rebarWeightKg: number } {
  const cEff = Math.max(40, coverEffMm);
  const makeMeshRow = (
    mark: string,
    description: string,
    spec: BarSpacingSpec,
    spanRunM: number,
    distSpanM: number
  ): BbsRow => {
    const count = Math.max(2, Math.ceil((distSpanM * 1000) / Math.max(50, spec.spacingMm)) + 1);
    // IS 2502 Shape Code 21 U-bar with 90-degree bend deduction (2 * 2d)
    const legMm = Math.max(150, D_mm - 2 * cEff - 2 * spec.diaMm);
    const cutMm = Math.max(500, spanRunM * 1000 - 2 * cEff + 2 * legMm);
    const totalLengthM = (count * cutMm) / 1000;
    return {
      mark,
      description,
      diaMm: spec.diaMm,
      shape: 'U-Bar',
      count,
      spacingMm: Math.round(spec.spacingMm),
      cuttingLengthMm: Math.round(cutMm),
      totalLengthM,
      weightKg: totalLengthM * barWeightPerM(spec.diaMm),
    };
  };

  const bbsRows: BbsRow[] = [
    makeMeshRow('RM-XB', 'Raft Bottom Mesh X', woodArmer.suggestedBotX, L_m, B_m),
    makeMeshRow('RM-XT', 'Raft Top Mesh X', woodArmer.suggestedTopX, L_m, B_m),
    makeMeshRow('RM-ZB', 'Raft Bottom Mesh Z', woodArmer.suggestedBotZ, B_m, L_m),
    makeMeshRow('RM-ZT', 'Raft Top Mesh Z', woodArmer.suggestedTopZ, B_m, L_m),
  ];
  const rebarWeightKg = bbsRows.reduce((s, r) => s + r.weightKg, 0);
  return { bbsRows, rebarWeightKg };
}

// 4-node ACM/MZC non-conforming rectangular plate element corners (xi, eta)
const ACM_CORNERS: ReadonlyArray<[number, number]> = [
  [-1, -1],
  [1, -1],
  [1, 1],
  [-1, 1],
];

// 3x3 Gauss-Legendre points & weights (exact for polynomial degree <= 5)
const GAUSS_PTS_3: ReadonlyArray<number> = [-Math.sqrt(3 / 5), 0, Math.sqrt(3 / 5)];
const GAUSS_WTS_3: ReadonlyArray<number> = [5 / 9, 8 / 9, 5 / 9];

/** Evaluate ACM shape functions N (12) and first derivatives dN/dx, dN/dz at (xi, eta) */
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

    // N_w and derivatives
    N[base] = 0.125 * (1 + t) * (1 + s) * (2 + t + s - t * t - s * s);
    const dNwDt = 0.125 * (1 + s) * (3 + s - s * s - 3 * t * t);
    const dNwDs = 0.125 * (1 + t) * (3 + t - t * t - 3 * s * s);
    dNdx[base] = (xiI / a) * dNwDt;
    dNdz[base] = (etaI / b) * dNwDs;

    // N_{dw/dx} and derivatives
    const pT = (t - 1) * (t + 1) * (t + 1);
    const dpTDt = 3 * t * t + 2 * t - 1;
    N[base + 1] = (a / 8) * xiI * pT * (1 + s);
    dNdx[base + 1] = 0.125 * dpTDt * (1 + s); // xiI^2 = 1, a/a = 1
    dNdz[base + 1] = (a / (8 * b)) * xiI * etaI * pT;

    // N_{dw/dz} and derivatives
    const pS = (s - 1) * (s + 1) * (s + 1);
    const dpSDs = 3 * s * s + 2 * s - 1;
    N[base + 2] = (b / 8) * etaI * (1 + t) * pS;
    dNdx[base + 2] = (b / (8 * a)) * xiI * etaI * pS;
    dNdz[base + 2] = 0.125 * (1 + t) * dpSDs;
  }
  return { N, dNdx, dNdz };
}

/** Evaluate 3x12 curvature matrix B = [-d2N/dx2, -d2N/dz2, -2 d2N/dxdz] at (xi, eta) */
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

    // Column c: w DOF
    const d2NwDxi2 = -0.75 * t * (1 + s);
    const d2NwDeta2 = -0.75 * s * (1 + t);
    const d2NwDxiEta = 0.125 * xiI * etaI * (4 - 3 * t * t - 3 * s * s);
    B[c] = -invA2 * d2NwDxi2;
    B[12 + c] = -invB2 * d2NwDeta2;
    B[24 + c] = -2 * invAB * d2NwDxiEta;

    // Column c+1: dw/dx DOF
    const d2NwxDxi2 = (a / 8) * xiI * (6 * t + 2) * (1 + s);
    const d2NwxDxiEta = (a / 8) * etaI * (3 * t * t + 2 * t - 1);
    B[c + 1] = -invA2 * d2NwxDxi2;
    B[12 + c + 1] = 0;
    B[24 + c + 1] = -2 * invAB * d2NwxDxiEta;

    // Column c+2: dw/dz DOF
    const d2NwzDeta2 = (b / 8) * etaI * (6 * s + 2) * (1 + t);
    const d2NwzDxiEta = (b / 8) * xiI * (3 * s * s + 2 * s - 1);
    B[c + 2] = 0;
    B[12 + c + 2] = -invB2 * d2NwzDeta2;
    B[24 + c + 2] = -2 * invAB * d2NwzDxiEta;
  }
}

/** Exact 12x12 bending stiffness matrix Ke of rectangular ACM plate element */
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

      // DB = D * B (3x12)
      for (let j = 0; j < 12; j++) {
        const b0 = B[j];
        const b1 = B[12 + j];
        const b2 = B[24 + j];
        DB[j] = d00 * b0 + d01 * b1;
        DB[12 + j] = d01 * b0 + d00 * b1;
        DB[24 + j] = d22 * b2;
      }

      // Ke += wt * B^T * DB
      for (let r = 0; r < 12; r++) {
        const br0 = B[r] * wt;
        const br1 = B[12 + r] * wt;
        const br2 = B[24 + r] * wt;
        const rowOff = r * 12;
        for (let c = r; c < 12; c++) {
          const val = br0 * DB[c] + br1 * DB[12 + c] + br2 * DB[24 + c];
          Ke[rowOff + c] += val;
        }
      }
    }
  }

  // Mirror upper triangle to lower triangle for exact symmetry
  for (let r = 0; r < 12; r++) {
    for (let c = 0; c < r; c++) {
      Ke[r * 12 + c] = Ke[c * 12 + r];
    }
  }
  return Ke;
}

/**
 * Symmetric banded Cholesky solver (lower-banded storage: mat[row * bw + (row - col)]).
 * Solves A * x = rhs in-place on a copy of A, returning null if matrix is not SPD.
 */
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

  // Forward substitution L * y = rhs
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

  // Back substitution L^T * x = y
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

/** Exact Wood-Armer (1968) orthogonal reinforcement moments (+M = bottom tension) */
function computeWoodArmerPair(mx: number, mz: number, mxy: number): {
  mxBot: number;
  mzBot: number;
  mxTop: number;
  mzTop: number;
} {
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

/**
 * 2D Kirchhoff plate bending finite-element solver on a Winkler elastic foundation
 * with iterative zero-tension soil uplift, Wood-Armer design moments, design strips,
 * truncated-perimeter column punching shear, and IS 2950 rigidity classification.
 */
export function solveRaftWinklerFEM(input: RaftWinklerInput): RaftWinklerResult {
  const L = Math.max(1.0, input.L_m);
  const B = Math.max(1.0, input.B_m);
  const D_mm = Math.max(250, input.D_mm);
  const t_m = D_mm / 1000;
  const Df_m = Math.max(t_m, input.Df_m ?? t_m + 0.6);
  const fck = Math.max(15, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const cover_mm = Math.max(50, input.cover_mm ?? 50);
  const gammaConc = Math.max(20, input.gammaConc_kNm3 ?? 25);
  const includeSW = input.includeSelfWeight ?? true;
  const nx = Math.round(clamp(input.nx ?? 16, 8, 24));
  const nz = Math.round(clamp(input.nz ?? 16, 8, 24));
  const maxIter = Math.round(clamp(input.maxUpliftIterations ?? 8, 1, 15));

  const hx = L / nx;
  const hz = B / nz;
  const nXNodes = nx + 1;
  const nZNodes = nz + 1;
  const nNodes = nXNodes * nZNodes;
  const nDof = 3 * nNodes;
  const bw = 3 * nXNodes + 6; // max (row - col) + 1 across any element: 3*(nXNodes+1)+2+1

  const nodesX: number[] = [];
  const nodesZ: number[] = [];
  for (let ix = 0; ix < nXNodes; ix++) nodesX.push(-L / 2 + ix * hx);
  for (let iz = 0; iz < nZNodes; iz++) nodesZ.push(-B / 2 + iz * hz);

  const bearingCapacity = computeIS6403BearingCapacity(input.soil, Math.min(L, B), Math.max(L, B), Df_m, 0);
  const ks = Math.max(
    500,
    input.ks_kNm3 ?? Math.max(5000, 120 * Math.max(50, bearingCapacity.qAllowableUsed))
  );

  // Concrete flexural rigidity (IS 456: Ec = 5000 sqrt(fck) MPa, nu = 0.20)
  const Ec_kPa = 5000 * Math.sqrt(fck) * 1000;
  const nuC = 0.20;
  const D0 = (Ec_kPa * Math.pow(t_m, 3)) / (12 * (1 - nuC * nuC));
  const Ke = buildAcmElementStiffness(hx, hz, D0, nuC);

  // Pre-assemble base plate stiffness matrix (lower banded)
  const Kplate = new Float64Array(nDof * bw);
  const elemDofs = new Int32Array(12);
  for (let ez = 0; ez < nz; ez++) {
    for (let ex = 0; ex < nx; ex++) {
      const n0 = ez * nXNodes + ex;
      const n1 = ez * nXNodes + ex + 1;
      const n2 = (ez + 1) * nXNodes + ex + 1;
      const n3 = (ez + 1) * nXNodes + ex;
      const nodes = [n0, n1, n2, n3];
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
            if (diff < bw) {
              Kplate[gR * bw + diff] += Ke[r * 12 + c];
            }
          }
        }
      }
    }
  }

  // Nodal tributary areas for lumped Winkler soil springs & self-weight
  const tribArea = new Float64Array(nNodes);
  for (let iz = 0; iz < nZNodes; iz++) {
    const fz = iz === 0 || iz === nz ? 0.5 : 1.0;
    for (let ix = 0; ix < nXNodes; ix++) {
      const fx = ix === 0 || ix === nx ? 0.5 : 1.0;
      tribArea[iz * nXNodes + ix] = fx * fz * hx * hz;
    }
  }

  // Assemble nodal load vector via exact ACM shape functions (preserves P, Mx, Mz statics!)
  const assembleLoadVector = (isUls: boolean): { F: Float64Array; totalP: number } => {
    const F = new Float64Array(nDof);
    let totalP = 0;
    if (!isUls && includeSW) {
      const qSw = t_m * gammaConc;
      for (let n = 0; n < nNodes; n++) {
        const fSw = tribArea[n] * qSw;
        F[n * 3] += fSw;
        totalP += fSw;
      }
    }
    const a = hx / 2;
    const b = hz / 2;
    for (const col of input.columns) {
      const xc = clamp(col.x_m, -L / 2, L / 2);
      const zc = clamp(col.z_m, -B / 2, B / 2);
      const ex = clamp(Math.floor((xc + L / 2) / hx), 0, nx - 1);
      const ez = clamp(Math.floor((zc + B / 2) / hz), 0, nz - 1);
      const xCenter = -L / 2 + (ex + 0.5) * hx;
      const zCenter = -B / 2 + (ez + 0.5) * hz;
      const xi = clamp((xc - xCenter) / a, -1, 1);
      const eta = clamp((zc - zCenter) / b, -1, 1);

      const { N, dNdx, dNdz } = evalAcmShapeAndFirstDeriv(xi, eta, a, b);
      const P = isUls ? (col.Pu_kN ?? 1.5 * col.P_kN) : col.P_kN;
      const Mx = isUls ? (col.Mux_kNm ?? 1.5 * (col.Mx_kNm ?? 0)) : (col.Mx_kNm ?? 0);
      const Mz = isUls ? (col.Muz_kNm ?? 1.5 * (col.Mz_kNm ?? 0)) : (col.Mz_kNm ?? 0);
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

  // Iterative tension cut-off solver
  const runWinklerSolve = (
    F: Float64Array,
    initialActive?: Uint8Array
  ): { U: Float64Array; active: Uint8Array; iters: number; unstable: boolean } => {
    const active = initialActive ? new Uint8Array(initialActive) : new Uint8Array(nNodes).fill(1);
    let lastU = new Float64Array(nDof);
    let unstable = false;
    let iters = 0;

    for (let it = 1; it <= maxIter; it++) {
      iters = it;
      const K = new Float64Array(Kplate);
      let activeCount = 0;
      for (let n = 0; n < nNodes; n++) {
        if (active[n]) {
          activeCount++;
          K[n * 3 * bw] += ks * tribArea[n];
        } else {
          // Tiny stabilization spring prevents rank deficiency on completely lifted zones
          K[n * 3 * bw] += 1e-6 * ks * tribArea[n];
        }
      }
      if (activeCount < 3) {
        unstable = true;
        // Restore all springs softly so we never return NaN
        for (let n = 0; n < nNodes; n++) K[n * 3 * bw] += ks * tribArea[n];
      }

      const sol = solveBandedCholesky(K, nDof, bw, F);
      if (!sol) {
        unstable = true;
        break;
      }
      lastU = sol;

      let changed = 0;
      const next = new Uint8Array(nNodes);
      for (let n = 0; n < nNodes; n++) {
        const w = lastU[n * 3];
        next[n] = w >= -1e-9 ? 1 : 0;
        if (next[n] !== active[n]) changed++;
      }
      if (changed === 0 || unstable) {
        return { U: lastU, active: next, iters, unstable };
      }
      for (let n = 0; n < nNodes; n++) active[n] = next[n];
    }
    return { U: lastU, active, iters, unstable };
  };

  // 1) SLS solve (with self-weight for settlement, soil pressure, uplift)
  const slsLoad = assembleLoadVector(false);
  const slsSol = runWinklerSolve(slsLoad.F);

  const wGridMm: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const qGridKPa: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  let maxW = -Infinity;
  let minW = Infinity;
  let qMax_kPa = 0;
  let sumSoilR = 0;
  let upliftNodeCount = 0;

  for (let iz = 0; iz < nZNodes; iz++) {
    for (let ix = 0; ix < nXNodes; ix++) {
      const n = iz * nXNodes + ix;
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
        sumSoilR += q * tribArea[n];
      }
    }
  }
  const equilibriumErrorPct =
    Math.abs(slsLoad.totalP) > 1e-6
      ? (Math.abs(sumSoilR - slsLoad.totalP) / Math.abs(slsLoad.totalP)) * 100
      : 0;
  const qAvg_kPa = Math.max(0, sumSoilR / (L * B));

  // 2) ULS solve (without self-weight for net structural moments & punching shear)
  const ulsLoad = assembleLoadVector(true);
  const ulsSol = runWinklerSolve(ulsLoad.F, slsSol.active);

  const qUlsGrid: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  for (let iz = 0; iz < nZNodes; iz++) {
    for (let ix = 0; ix < nXNodes; ix++) {
      const n = iz * nXNodes + ix;
      const w_m = ulsSol.U[n * 3];
      qUlsGrid[iz][ix] = w_m > 0 ? ks * w_m : 0;
    }
  }

  // Recover nodal bending moments M = D * B * u_e averaged across incident elements
  const mxSum = new Float64Array(nNodes);
  const mzSum = new Float64Array(nNodes);
  const mxySum = new Float64Array(nNodes);
  const nCnt = new Int32Array(nNodes);
  const Bmat = new Float64Array(36);
  const ue = new Float64Array(12);
  const a = hx / 2;
  const b = hz / 2;

  for (let ez = 0; ez < nz; ez++) {
    for (let ex = 0; ex < nx; ex++) {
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
        const mx = D0 * (kxx + nuC * kzz);
        const mz = D0 * (nuC * kxx + kzz);
        const mxy = D0 * (1 - nuC) * 0.5 * kxz;
        const ni = nodes[i];
        mxSum[ni] += mx;
        mzSum[ni] += mz;
        mxySum[ni] += mxy;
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
  const astXBot: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const astXTop: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const astZBot: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));
  const astZTop: number[][] = Array.from({ length: nZNodes }, () => new Array<number>(nXNodes).fill(0));

  const dX_mm = Math.max(100, D_mm - cover_mm - 10);
  const dZ_mm = Math.max(100, D_mm - cover_mm - 26);
  const dAvg_mm = (dX_mm + dZ_mm) / 2;
  const minAstPm = getIS456MinSteelRatio(fy) * 1000 * D_mm;

  let peakMxBot = 0;
  let peakMxTop = 0;
  let peakMzBot = 0;
  let peakMzTop = 0;
  let totalSteelMm2M2 = 0;

  for (let iz = 0; iz < nZNodes; iz++) {
    for (let ix = 0; ix < nXNodes; ix++) {
      const n = iz * nXNodes + ix;
      const div = Math.max(1, nCnt[n]);
      const mx = mxSum[n] / div;
      const mz = mzSum[n] / div;
      const mxy = mxySum[n] / div;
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

      const axb = Math.max(minAstPm, solveIS456Flexure(wa.mxBot, 1000, dX_mm, fck, fy).AstReq_mm2);
      const axt = Math.max(minAstPm, solveIS456Flexure(wa.mxTop, 1000, dX_mm, fck, fy).AstReq_mm2);
      const azb = Math.max(minAstPm, solveIS456Flexure(wa.mzBot, 1000, dZ_mm, fck, fy).AstReq_mm2);
      const azt = Math.max(minAstPm, solveIS456Flexure(wa.mzTop, 1000, dZ_mm, fck, fy).AstReq_mm2);

      astXBot[iz][ix] = axb;
      astXTop[iz][ix] = axt;
      astZBot[iz][ix] = azb;
      astZTop[iz][ix] = azt;

      totalSteelMm2M2 += (axb + axt + azb + azt) * tribArea[n];
    }
  }

  const suggestedBotX = selectBarSpacing(Math.max(minAstPm, solveIS456Flexure(peakMxBot, 1000, dX_mm, fck, fy).AstReq_mm2), dX_mm, 16);
  const suggestedTopX = selectBarSpacing(Math.max(minAstPm, solveIS456Flexure(peakMxTop, 1000, dX_mm, fck, fy).AstReq_mm2), dX_mm, 16);
  const suggestedBotZ = selectBarSpacing(Math.max(minAstPm, solveIS456Flexure(peakMzBot, 1000, dZ_mm, fck, fy).AstReq_mm2), dZ_mm, 16);
  const suggestedTopZ = selectBarSpacing(Math.max(minAstPm, solveIS456Flexure(peakMzTop, 1000, dZ_mm, fck, fy).AstReq_mm2), dZ_mm, 16);

  // Design strips through column lines & mid-bays
  const clusterLines = (coords: number[], tol = 0.6): number[] => {
    const sorted = [...coords].sort((p, q) => p - q);
    const out: number[] = [];
    for (const v of sorted) {
      if (out.length === 0 || Math.abs(v - out[out.length - 1]) > tol) {
        out.push(v);
      } else {
        out[out.length - 1] = 0.5 * (out[out.length - 1] + v);
      }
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
      const dEff = dX_mm;
      const astB = Math.max(minAstPm, solveIS456Flexure(peakBot, 1000, dEff, fck, fy).AstReq_mm2);
      const astT = Math.max(minAstPm, solveIS456Flexure(peakTop, 1000, dEff, fck, fy).AstReq_mm2);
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
        barsBot: selectBarSpacing(astB, dEff, 16),
        barsTop: selectBarSpacing(astT, dEff, 16),
      });
    } else {
      for (let iz = 0; iz < nZNodes; iz++) {
        let sumB = 0;
        let sumT = 0;
        let cnt = 0;
        for (let ix = 0; ix < nXNodes; ix++) {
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
      const dEff = dZ_mm;
      const astB = Math.max(minAstPm, solveIS456Flexure(peakBot, 1000, dEff, fck, fy).AstReq_mm2);
      const astT = Math.max(minAstPm, solveIS456Flexure(peakTop, 1000, dEff, fck, fy).AstReq_mm2);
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
        barsBot: selectBarSpacing(astB, dEff, 16),
        barsTop: selectBarSpacing(astT, dEff, 16),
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

  // Per-column punching shear checks using ULS Winkler soil pressure grid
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
      Pu_kN: col.Pu_kN ?? 1.5 * col.P_kN,
      Mux_kNm: col.Mux_kNm ?? 1.5 * (col.Mx_kNm ?? 0),
      Muz_kNm: col.Muz_kNm ?? 1.5 * (col.Mz_kNm ?? 0),
      soilIntegralInside: (x1, x2, z1, z2, rx, rz) =>
        integratePressureGrid(nodesX, nodesZ, qUlsGrid, x1, x2, z1, z2, rx, rz),
    })
  );

  // IS 2950 Part 1:1981 rigidity factor Kr & characteristic length
  const EsSoil = Math.max(
    500,
    input.soil.Es_kPa ?? (input.soil.phiDeg >= 20 ? 25000 : 10000)
  );
  const shortB = Math.min(L, B);
  const kr_IS2950 = (Ec_kPa * Math.pow(t_m, 3)) / (12 * EsSoil * Math.pow(shortB, 3));
  const characteristicLength_m = Math.pow(D0 / ks, 0.25);
  const rigidSpacingThreshold_m = 1.75 * characteristicLength_m;

  let maxColSpacing = 0;
  for (let i = 0; i < colXLines.length - 1; i++) maxColSpacing = Math.max(maxColSpacing, colXLines[i + 1] - colXLines[i]);
  for (let i = 0; i < colZLines.length - 1; i++) maxColSpacing = Math.max(maxColSpacing, colZLines[i + 1] - colZLines[i]);
  if (maxColSpacing === 0) maxColSpacing = shortB;

  const classification: 'Rigid' | 'Semi-Rigid' | 'Flexible' =
    kr_IS2950 >= 0.5 || maxColSpacing <= rigidSpacingThreshold_m
      ? 'Rigid'
      : kr_IS2950 >= 0.1 || maxColSpacing <= 2.5 * characteristicLength_m
      ? 'Semi-Rigid'
      : 'Flexible';

  // IS 8009 settlement & IS 1904 raft limit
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

  // Quantities reconciled 1:1 with IS 2502 Shape Code 21 Raft BBS rows
  const concreteVol_m3 = L * B * t_m;
  const excavationVol_m3 = (L + 1.0) * (B + 1.0) * (Df_m + 0.1);
  const { bbsRows, rebarWeightKg } = buildRaftBbsRows(L, B, D_mm, Math.max(40, cover_mm), {
    suggestedBotX,
    suggestedTopX,
    suggestedBotZ,
    suggestedTopZ,
  });
  void totalSteelMm2M2;

  // IS-code check list
  const maxPunch = punchingChecks.reduce<PunchingShearResult | null>(
    (best, p) => (!best || p.ratio > best.ratio ? p : best),
    null
  );
  const peakDesignM = Math.max(peakMxBot, peakMxTop, peakMzBot, peakMzTop);
  const muLimAvg = solveIS456Flexure(0, 1000, dAvg_mm, fck, fy).MuLim_kNm;
  const checks: FoundationCheckItem[] = [
    makeCheck(
      'raft-sbc',
      'Geotechnical',
      'Peak soil contact pressure (gross)',
      'IS 6403:1981 & IS 2950 (Pt 1)',
      qMax_kPa,
      bearingCapacity.qAllowableUsed + bearingCapacity.overburdenQ_kPa,
      'kPa'
    ),
    makeCheck(
      'raft-settlement-fem',
      'Geotechnical',
      'Peak FEM settlement vs IS 1904 limit',
      'IS 1904:1986 Table 1',
      Math.max(0, maxW),
      settlement.permissible_mm,
      'mm'
    ),
    makeCheck(
      'raft-settlement-8009',
      'Geotechnical',
      'IS 8009 total settlement (consolidation+elastic)',
      'IS 8009 (Pt 1):1976',
      settlement.totalSettlement_mm,
      settlement.permissible_mm,
      'mm'
    ),
    makeCheck(
      'raft-uplift',
      'Stability',
      'Zero-tension contact area fraction',
      'IS 1904:1986',
      0.5,
      1 - upliftNodeCount / Math.max(1, nNodes),
      'ratio'
    ),
    makeCheck(
      'raft-eq',
      'Serviceability',
      'Vertical equilibrium residual',
      'FEM Statics Verification',
      equilibriumErrorPct,
      1.0,
      '%'
    ),
    makeCheck(
      'raft-flex',
      'Flexure',
      'Peak Wood-Armer moment vs Mu,lim',
      'IS 456:2000 Cl. 38.1',
      peakDesignM,
      muLimAvg,
      'kNm/m'
    ),
  ];

  if (maxPunch) {
    checks.push(
      makeCheck(
        'raft-punch-max',
        'Shear',
        `Critical punching shear (${maxPunch.columnId}, ${maxPunch.condition})`,
        'IS 456:2000 Cl. 31.6',
        maxPunch.tauV_MPa,
        maxPunch.limit_MPa,
        'MPa'
      )
    );
  }

  return {
    nodesX,
    nodesZ,
    wGridMm,
    qGridKPa,
    mxGrid,
    mzGrid,
    mxyGrid,
    woodArmer: {
      mxBot,
      mxTop,
      mzBot,
      mzTop,
      astXBot,
      astXTop,
      astZBot,
      astZTop,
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
    punchingChecks,
    rigidity: {
      kr_IS2950,
      characteristicLength_m,
      rigidSpacingThreshold_m,
      maxColumnSpacing_m: maxColSpacing,
      classification,
      clause: 'IS 2950 (Part 1):1981 Cl. 7.2 & Cl. 7.3',
    },
    bearingCapacity,
    settlement,
    summary: {
      ksUsed_kNm3: ks,
      maxSettlement_mm: Number.isFinite(maxW) ? maxW : 0,
      minSettlement_mm: Number.isFinite(minW) ? minW : 0,
      differentialSettlement_mm: Number.isFinite(maxW - minW) ? maxW - minW : 0,
      qMax_kPa,
      qAvg_kPa,
      upliftNodeCount,
      totalNodeCount: nNodes,
      upliftIterations: slsSol.iters,
      equilibriumErrorPct,
      overturningUnstable: slsSol.unstable,
    },
    quantities: {
      concreteVol_m3,
      excavationVol_m3,
      rebarWeightKg,
    },
    bbsRows,
    checks,
    overallStatus: checks.every((c) => c.status !== 'FAIL') && !slsSol.unstable ? 'PASS' : 'FAIL',
  };
}

export interface RaftOptimizationResult {
  input: RaftWinklerInput;
  result: RaftWinklerResult;
  changed: boolean;
  notes: string[];
}

/**
 * Optimizes a Raft / Mat foundation starting from the user's current (L, B, D, fck, fy, cover):
 *  1) Thickens D_mm to solve punching, flexure, rigidity, and uplift.
 *  2) Expands plan dimensions (L, B) symmetrically to solve SBC, settlement, and uplift.
 *  3) Escalates concrete grade fck_MPa (up to M60) only if still failing.
 * Always re-solves the final candidate on the user's original FEM mesh resolution.
 */
export function optimizeRaftFoundationIS456(input: RaftWinklerInput): RaftOptimizationResult {
  const initial = solveRaftWinklerFEM(input);
  if (initial.overallStatus === 'PASS') {
    return {
      input,
      result: initial,
      changed: false,
      notes: ['Current raft already satisfies all IS 2950 / IS 456 / IS 8009 checks.'],
    };
  }

  const baseL = Math.max(1.0, input.L_m);
  const baseB = Math.max(1.0, input.B_m);
  const baseD = Math.max(250, Math.round(input.D_mm / 50) * 50);
  const baseFck = Math.max(20, input.fck_MPa ?? 25);
  const fy = Math.max(250, input.fy_MPa ?? 500);
  const cover = Math.max(50, input.cover_mm ?? 50);
  const fullNx = Math.round(clamp(input.nx ?? 16, 8, 24));
  const fullNz = Math.round(clamp(input.nz ?? 16, 8, 24));
  const searchNx = Math.min(fullNx, 12);
  const searchNz = Math.min(fullNz, 12);

  const fckTiers = Array.from(
    new Set([baseFck, 30, 35, 40, 45, 50, 60].filter((g) => g >= baseFck))
  ).sort((a, b) => a - b);
  const planDeltas = [0, 1.0, 2.0, 3.0, 4.0, 6.0, 8.0, 10.0, 12.0];
  const depthCandidates: number[] = [];
  for (let d = baseD; d <= 2400; d += d < 1200 ? 100 : 150) {
    depthCandidates.push(d);
  }
  if (depthCandidates[depthCandidates.length - 1] < 2400) depthCandidates.push(2400);

  let bestInput: RaftWinklerInput = input;
  let bestRatio = Math.max(...initial.checks.map((c) => c.ratio), initial.summary.overturningUnstable ? 99 : 0);

  const verifyFullMesh = (cand: RaftWinklerInput): RaftWinklerResult =>
    solveRaftWinklerFEM({
      ...cand,
      nx: fullNx,
      nz: fullNz,
    });

  const buildNotes = (win: RaftWinklerInput): string[] => {
    const out: string[] = [];
    if (win.D_mm !== input.D_mm) out.push(`Slab thickness: ${input.D_mm} → ${win.D_mm} mm`);
    if (Math.abs(win.L_m - baseL) > 1e-3 || Math.abs(win.B_m - baseB) > 1e-3) {
      out.push(`Plan dimensions: ${baseL.toFixed(1)}×${baseB.toFixed(1)}m → ${win.L_m.toFixed(1)}×${win.B_m.toFixed(1)}m`);
    }
    if ((win.fck_MPa ?? baseFck) !== baseFck) {
      out.push(`Concrete grade: M${baseFck} → M${win.fck_MPa}`);
    }
    out.push('All IS 2950 / IS 456 / IS 8009 raft checks PASS on full FEM mesh.');
    return out;
  };

  for (const fck of fckTiers) {
    for (const dPlan of planDeltas) {
      const L = Number((baseL + dPlan).toFixed(2));
      const B = Number((baseB + dPlan).toFixed(2));
      for (const D_mm of depthCandidates) {
        const Df_m = input.Df_m !== undefined ? Math.max(input.Df_m, D_mm / 1000) : undefined;
        const fastTrial: RaftWinklerInput = {
          ...input,
          L_m: L,
          B_m: B,
          D_mm,
          Df_m,
          fck_MPa: fck,
          fy_MPa: fy,
          cover_mm: cover,
          nx: searchNx,
          nz: searchNz,
        };
        const fastRes = solveRaftWinklerFEM(fastTrial);
        const fastMaxR = Math.max(
          ...fastRes.checks.map((c) => c.ratio),
          fastRes.summary.overturningUnstable ? 99 : 0
        );

        if (fastRes.overallStatus === 'PASS') {
          const fullCand: RaftWinklerInput = {
            ...input,
            L_m: L,
            B_m: B,
            D_mm,
            Df_m,
            fck_MPa: fck,
            fy_MPa: fy,
            cover_mm: cover,
            nx: fullNx,
            nz: fullNz,
          };
          const fullRes = verifyFullMesh(fullCand);
          if (fullRes.overallStatus === 'PASS') {
            return {
              input: fullCand,
              result: fullRes,
              changed: true,
              notes: buildNotes(fullCand),
            };
          }
          // Borderline pass on coarse mesh failed full mesh: bump depth up to +300mm to confirm
          for (let bump = 100; bump <= 300; bump += 100) {
            const bumpedD = Math.min(2600, D_mm + bump);
            const bumpedCand: RaftWinklerInput = {
              ...fullCand,
              D_mm: bumpedD,
              Df_m: input.Df_m !== undefined ? Math.max(input.Df_m, bumpedD / 1000) : undefined,
            };
            const bumpedRes = verifyFullMesh(bumpedCand);
            if (bumpedRes.overallStatus === 'PASS') {
              return {
                input: bumpedCand,
                result: bumpedRes,
                changed: true,
                notes: buildNotes(bumpedCand),
              };
            }
          }
        }

        if (fastMaxR < bestRatio) {
          bestRatio = fastMaxR;
          bestInput = {
            ...input,
            L_m: L,
            B_m: B,
            D_mm,
            Df_m,
            fck_MPa: fck,
            fy_MPa: fy,
            cover_mm: cover,
            nx: fullNx,
            nz: fullNz,
          };
        }

        // If SBC/settlement-8009 fails at larger D without uplift/instability, move to wider (L, B)
        const geoOnlyFail =
          !fastRes.summary.overturningUnstable &&
          fastRes.checks.some(
            (c) => (c.id === 'raft-sbc' || c.id === 'raft-settlement-8009') && c.status === 'FAIL'
          ) &&
          !fastRes.checks.some(
            (c) => (c.id === 'raft-punch-max' || c.id === 'raft-flex' || c.id === 'raft-uplift') && c.status === 'FAIL'
          );
        if (geoOnlyFail && D_mm >= baseD + 200) break;
      }
    }
  }

  const finalFallback = verifyFullMesh(bestInput);
  const failing = finalFallback.checks
    .filter((c) => c.status === 'FAIL')
    .map((c) => `${c.name} (ratio ${c.ratio.toFixed(2)})`);
  return {
    input: bestInput,
    result: finalFallback,
    changed:
      bestInput.L_m !== input.L_m ||
      bestInput.B_m !== input.B_m ||
      bestInput.D_mm !== input.D_mm ||
      (bestInput.fck_MPa ?? baseFck) !== baseFck,
    notes: [
      `Could not achieve full PASS for shallow raft within +12m overhang, D≤2400mm, M60.`,
      `Remaining failing checks: ${failing.join('; ') || (finalFallback.summary.overturningUnstable ? 'Overturning instability' : 'see checks')}.`,
      `Remediation: switch to Piled-Raft (optimizePiledRaftIS2950), Pile Foundation (IS 2911), or deepen Df_m / improve subgrade.`,
    ],
  };
}
