/**
 * Clean-room Pile Foundation Design & Interactive Pile Plan Engine
 *
 * Standards referenced:
 *   - IS 2911 (Part 1 / Sec 1–4):2010 — Design and Construction of Pile Foundations
 *   - IS 2911 (Part 4):2013           — Load Test on Piles (driving set & verification QC)
 *   - IS 456:2000                     — Plain and Reinforced Concrete (Pile Cap & Structural Capacity)
 *   - IS 1893 (Part 1):2016           — Earthquake Resistant Design (foundation lateral checks)
 *   - SP 34:1987                      — Handbook on Concrete Reinforcement and Detailing
 *
 * Coordinate convention (aligned with Tensora 3D structural model):
 *   - Plan horizontal axes: X (m) and Z (m)
 *   - Vertical axis:        Y (m), positive upwards (support reaction +fy resists downward load)
 *   - Borehole depths (topDepthM, bottomDepthM, gwtDepthM, cutOffLevelM, tipDepthM) are positive
 *     downwards from each borehole's ground surface (m).
 */

import { AnalysisResults, Frame, Joint, Section } from '../types';
import { getIS456TauC, getIS456TauCMax } from './designEngine';

// ---------------------------------------------------------------------------
// 1. Standard Catalogs & Data Models
// ---------------------------------------------------------------------------

export type SoilType =
  | 'Sand'
  | 'Silt'
  | 'Clay'
  | 'SoftClayFill'
  | 'Gravel'
  | 'WeatheredRock'
  | 'HardRock';

export type PileType =
  | 'BoredCastInSitu'
  | 'DrivenCastInSitu'
  | 'PrecastSquare'
  | 'UnderReamed';

export type PileShape = 'Round' | 'Square';

export type SoundingAlgorithm = 'Quadrants' | 'MaxAngle' | 'Monopoly';

export type CheckStatus = 'PASS' | 'FAIL' | 'WARN';

export type DrivingQCStatus = 'Good' | 'NeedsReview' | 'Deviation' | 'Unassessed';

export const INDIAN_PILE_DIAMETERS_MM = [
  300, 400, 450, 500, 600, 750, 900, 1000, 1200, 1500,
] as const;

export const INDIAN_PRECAST_SQUARE_MM = [
  250, 300, 350, 400, 450, 500,
] as const;

export interface SoilLayer {
  id: string;
  name: string;
  soilType: SoilType;
  topDepthM: number;
  bottomDepthM: number;
  gamma_kNm3: number;
  c_kPa: number;
  phiDeg: number;
  sptN: number;
  qu_MPa?: number;
  rqdPct?: number;
  negativeSkinFriction?: boolean;
}

export interface Borehole {
  id: string;
  name: string;
  x_m: number;
  z_m: number;
  groundLevelM: number;
  gwtDepthM: number;
  layers: SoilLayer[];
}

export interface PileLoadPoint {
  id: string;
  jointId: string;
  name: string;
  x_m: number;
  z_m: number;
  compressionKN: number;
  tensionKN: number;
  shearXKN: number;
  shearZKN: number;
  momentXKNm: number;
  momentZKNm: number;
  colB_m: number;
  colH_m: number;
  governingComboId?: string;
  tensionSourceComboId?: string;
}

export interface PileOption {
  id: string;
  pileType: PileType;
  shape: PileShape;
  sizeMm: number;
  bulbDiaMm?: number;
  fckMPa: number;
  fyMPa: number;
  coverMm: number;
  tipDepthM: number;
  costPerM3Concrete: number;
  drillingCostPerM: number;
  steelRatePerKg: number;
}

export interface PileSettings {
  soundingAlgo: SoundingAlgorithm;
  maxDistanceM: number;
  monopolyDistanceM: number;
  maxAngleDeg: number;
  groupingAuto: boolean;
  maxGroupEdgeM: number;
  manualGroups: string[][];
  separatedGroups: string[][];
  spacingFactor: number; // 2.5..4.0
  cutOffLevelM: number;
  includeTension: boolean;
  includeNegativeSkinFriction: boolean;
  fosCompression: number; // default 2.5
  fosTension: number; // default 3.0
  lateralHeadCondition: 'Fixed' | 'Free';
  maxLateralDeflMm: number; // 5 standard or 12 tall/lateral
  costBudgetPct: number; // default 5
  preferCoherence: boolean;
  maxDistinctTips?: number;
  maxDistinctSizes?: number;
  capConcreteGrade: number;
  steelGrade: number;
}

export interface PileCapProposal {
  id: string;
  groupKey: string;
  loadPointIds: string[];
  pileCount: number; // 1..20
  quarterTurns: number; // 0..3
  sizeMm: number;
  shape: PileShape;
  pileType: PileType;
  tipDepthM: number;
  spacingFactor: number;
  locked?: boolean;
  manualBoreholeIds?: string[];
  manualCapDepthMm?: number;
  manualCapLengthX_m?: number;
  manualCapWidthZ_m?: number;
  manualPileCoords?: Array<{ x_m: number; z_m: number }>;
  capConcreteGradeOverride?: number;
}

export interface DrivingRecord {
  pileMark: string;
  locationId: string;
  measuredSizeMm?: number;
  measuredTipLevelM?: number;
  finalSetBlowsPer250mm?: number;
  endTrendDropPct?: number;
  energyKJ?: number;
  remarks?: string;
  overrideStatus?: 'Good' | 'NeedsReview' | 'Deviation';
  overrideReason?: string;
}

export interface PileLayerContribution {
  layerId: string;
  name: string;
  soilType: SoilType;
  zTopM: number;
  zBottomM: number;
  thicknessM: number;
  sigmaVMidActualKPa: number;
  sigmaVMidEffKPa: number;
  fsKPa: number;
  skinResistanceKN: number;
  isNegativeSkinFriction: boolean;
  qpAtTipKPa: number;
}

export interface SinglePileCapacityResult {
  boreholeId: string;
  boreholeName: string;
  pileType: PileType;
  shape: PileShape;
  sizeMm: number;
  tipDepthM: number;
  cutOffLevelM: number;
  embeddedLengthM: number;
  areaM2: number;
  perimeterM: number;
  inertiaM4: number;
  bulbDiaMm?: number;
  tipSoilType: SoilType;
  isRockSocketed: boolean;
  endBearingKN: number;
  bulbBearingKN: number;
  positiveSkinFrictionKN: number;
  negativeSkinFrictionKN: number;
  potentialNsfKN: number;
  ultimateCompressionKN: number;
  geoSafeCompressionKN: number;
  structSafeCompressionKN: number;
  allowableCompressionKN: number;
  governingCompressionMode: 'Geotechnical' | 'Structural';
  pileEffectiveWeightKN: number;
  ultimateTensionKN: number;
  geoSafeTensionKN: number;
  structSafeTensionKN: number;
  allowableTensionKN: number;
  // Lateral capacity (IS 2911 Part 1/Sec 2 Annex C)
  lateralSoilModel: 'Granular' | 'Cohesive';
  subgradeParamName: 'n_h' | 'k_1';
  subgradeParamKNm3: number;
  stiffnessFactorM: number; // T or R
  depthToFixityM: number;
  geoAllowableLateralKN: number;
  structAllowableLateralKN: number;
  allowableLateralKN: number;
  maxBendingMomentKNm: number;
  layerBreakdown: PileLayerContribution[];
  warnings: string[];
}

export interface BoreholeSelectionResult {
  boreholes: Borehole[];
  distancesM: Record<string, number>;
  method: SoundingAlgorithm | 'Manual';
  maxAngularGapDeg: number;
  warnings: string[];
}

export interface GabrielEdge {
  fromId: string;
  toId: string;
  lengthM: number;
}

export interface PileGroupCluster {
  groupKey: string;
  loadPointIds: string[];
  centroidX: number;
  centroidZ: number;
}

export interface EffectiveGroupsResult {
  groups: PileGroupCluster[];
  gabrielEdges: GabrielEdge[];
  activeEdges: GabrielEdge[];
  warnings: string[];
}

export interface PilePatternCoord {
  index: number;
  localX: number;
  localZ: number;
  x_m: number;
  z_m: number;
}

export interface EvaluatedPile {
  locationId: string;
  index: number;
  groupKey: string;
  capId: string;
  x_m: number;
  z_m: number;
  dx_m: number;
  dz_m: number;
  compressionDemandKN: number;
  tensionDemandKN: number;
  lateralDemandKN: number;
  compUtilization: number;
  tensUtilization: number;
  latUtilization: number;
  status: CheckStatus;
}

export interface PileCapCheckItem {
  code: string;
  label: string;
  demand: number;
  capacity: number;
  unit: string;
  ratio: number;
  status: CheckStatus;
  note?: string;
}

export interface PileCapStructuralDesign {
  capLengthX_m: number;
  capWidthZ_m: number;
  capDepthMm: number;
  effectiveDepthMm: number;
  pileEmbedmentMm: number;
  edgeFromCenterM: number;
  clearEdgeDistanceMm: number;
  capSelfWeightKN: number;
  muxKNm: number;
  muzKNm: number;
  astX_mm2PerM: number;
  astZ_mm2PerM: number;
  astMin_mm2PerM: number;
  barDiaX_mm: number;
  barSpacingX_mm: number;
  barDiaZ_mm: number;
  barSpacingZ_mm: number;
  oneWayShearX_MPa: number;
  oneWayShearZ_MPa: number;
  oneWayShearLimitX_MPa: number;
  oneWayShearLimitZ_MPa: number;
  colPunchingStress_MPa: number;
  colPunchingLimit_MPa: number;
  pilePunchingStress_MPa: number;
  pilePunchingLimit_MPa: number;
  hangerSteelKg: number;
  topDistSteelKg: number;
  concreteVolM3: number;
  rebarKg: number;
  excavationM3: number;
}

export interface PileCapCostBreakdown {
  pileConcreteINR: number;
  pileDrillingINR: number;
  pileRebarINR: number;
  capConcreteINR: number;
  capRebarINR: number;
  excavationINR: number;
  totalINR: number;
  pileConcreteVolM3: number;
  pileRebarKg: number;
  capConcreteVolM3: number;
  capRebarKg: number;
  excavationM3: number;
}

export interface EvaluatedPileCapGroup {
  proposal: PileCapProposal;
  option: PileOption;
  members: PileLoadPoint[];
  centroidX: number;
  centroidZ: number;
  principalAngleRad: number;
  selectedBoreholes: Borehole[];
  boreholeCapacities: SinglePileCapacityResult[];
  governingBoreholeId: string;
  governingCapacity: SinglePileCapacityResult;
  status: CheckStatus;
  piles: EvaluatedPile[];
  totalCompressionKN: number;
  totalTensionKN: number;
  totalShearXKN: number;
  totalShearZKN: number;
  totalMomentXKNm: number;
  totalMomentZKNm: number;
  maxCompUtilization: number;
  maxTensUtilization: number;
  maxLatUtilization: number;
  actualMinSpacingM: number;
  requiredMinSpacingM: number;
  converseLabarreEta: number;
  groupEfficiency: number;
  blockCapacityKN: number | null;
  blockSafeCapacityKN: number | null;
  capDesign: PileCapStructuralDesign;
  cost: PileCapCostBreakdown;
  costINR: number;
  checks: PileCapCheckItem[];
  warnings: string[];
}

export interface PilePlanOptimizationResult {
  proposals: PileCapProposal[];
  evaluatedGroups: EvaluatedPileCapGroup[];
  totalCostINR: number;
  optimalCostRefINR: number;
  distinctSizes: number[];
  distinctTipLevels: number[];
  unsolvedGroupKeys: string[];
  summary: {
    groupCount: number;
    totalPiles: number;
    passGroups: number;
    warnGroups: number;
    failGroups: number;
    coherenceSwapsApplied: number;
    neighborSizeMismatches: number;
    neighborTipMismatches: number;
    totalConcreteM3: number;
    totalRebarKg: number;
    notes: string[];
  };
}

export interface PileNumberingOptions {
  primaryAxis: 'X' | 'Z';
  ascX: boolean;
  ascZ: boolean;
  bandTolM: number;
  mode: 'Fill' | 'Renumber' | 'Clear';
  prefix: string;
  suffix: string;
  startNum: number;
  padWidth: number;
  existingMarks?: Record<string, string>;
}

export interface DrivingQCOptions {
  sizeTolMm?: number;
  sizeTolPct?: number;
  tipLevelTolM?: number;
  minFinalSetBlowsPer250mm?: number;
  maxEndTrendDropPct?: number;
  expectedEnergyKJ?: number;
  energyTolPct?: number;
  peerTipTolPct?: number;
  minPeerCount?: number;
}

export interface EvaluatedDrivingRecord {
  pileMark: string;
  locationId: string;
  groupKey?: string;
  status: DrivingQCStatus;
  peerCount: number;
  peerMedianTipM?: number;
  checks: { name: string; status: DrivingQCStatus; message: string }[];
  notes: string[];
  overrideApplied: boolean;
}

export interface DrivingQCSummary {
  records: EvaluatedDrivingRecord[];
  counts: Record<DrivingQCStatus, number>;
}

// ---------------------------------------------------------------------------
// 2. Internal Numeric & Geometry Helpers
// ---------------------------------------------------------------------------

const GAMMA_WATER = 9.81; // kN/m³
const GAMMA_CONCRETE = 25.0; // kN/m³
const STEEL_DENSITY_KG_M3 = 7850;
const EXCAVATION_RATE_INR_M3 = 350;

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

function safeDiv(num: number, den: number, fallback = 0): number {
  if (!Number.isFinite(num) || !Number.isFinite(den) || Math.abs(den) < 1e-12) {
    return fallback;
  }
  return num / den;
}

function lerpTable(table: readonly [number, number][], x: number): number {
  if (table.length === 0) return 0;
  if (x <= table[0][0]) return table[0][1];
  const last = table[table.length - 1];
  if (x >= last[0]) return last[1];
  for (let i = 0; i < table.length - 1; i++) {
    const [x1, y1] = table[i];
    const [x2, y2] = table[i + 1];
    if (x >= x1 && x <= x2) {
      return y1 + safeDiv(x - x1, x2 - x1) * (y2 - y1);
    }
  }
  return last[1];
}

function roundUpTo(val: number, step: number): number {
  if (step <= 0) return val;
  return Math.ceil((val - 1e-9) / step) * step;
}

function roundDownTo(val: number, step: number): number {
  if (step <= 0) return val;
  return Math.floor((val + 1e-9) / step) * step;
}

function canonicalPairKey(a: string, b: string): string {
  return a < b ? `${a}\0${b}` : `${b}\0${a}`;
}

function sortLayers(layers: SoilLayer[]): SoilLayer[] {
  return [...layers]
    .filter((l) => Number.isFinite(l.topDepthM) && Number.isFinite(l.bottomDepthM) && l.bottomDepthM > l.topDepthM)
    .sort((a, b) => a.topDepthM - b.topDepthM);
}

// ---------------------------------------------------------------------------
// 3. Default Indian Presets & Model Adapter
// ---------------------------------------------------------------------------

/**
 * Creates standard default settings compliant with IS 2911:2010 & IS 456:2000.
 */
export function createDefaultPileSettings(): PileSettings {
  return {
    soundingAlgo: 'Quadrants',
    maxDistanceM: 35,
    monopolyDistanceM: 25,
    maxAngleDeg: 135,
    groupingAuto: true,
    maxGroupEdgeM: 4.0,
    manualGroups: [],
    separatedGroups: [],
    spacingFactor: 3.0,
    cutOffLevelM: 1.5,
    includeTension: true,
    includeNegativeSkinFriction: true,
    fosCompression: 2.5,
    fosTension: 3.0,
    lateralHeadCondition: 'Fixed',
    maxLateralDeflMm: 5.0,
    costBudgetPct: 5.0,
    preferCoherence: true,
    capConcreteGrade: 30,
    steelGrade: 500,
  };
}

/**
 * Realistic default Indian unit rates (INR) by concrete grade & pile type.
 */
export function getDefaultConcreteRateINR(fckMPa: number): number {
  const f = Math.max(20, fckMPa);
  if (f <= 25) return 6200;
  if (f <= 30) return 6900;
  if (f <= 35) return 7600;
  if (f <= 40) return 8300;
  return 9000;
}

export function getDefaultDrillingRateINR(pileType: PileType, sizeMm: number): number {
  const dFactor = Math.max(0.6, sizeMm / 600);
  switch (pileType) {
    case 'BoredCastInSitu':
      return Math.round(1800 * dFactor);
    case 'DrivenCastInSitu':
      return Math.round(1500 * dFactor);
    case 'PrecastSquare':
      return Math.round(1250 * dFactor);
    case 'UnderReamed':
      return Math.round(2200 * dFactor);
  }
}

/**
 * Builds a default catalog of Indian standard pile options across diameters & types.
 */
export function createDefaultPileCatalog(settings?: Partial<PileSettings>): PileOption[] {
  const fck = Math.max(25, settings?.capConcreteGrade ?? 30);
  const fy = Math.max(415, settings?.steelGrade ?? 500);
  const steelRatePerKg = 72;
  const costPerM3Concrete = getDefaultConcreteRateINR(fck);
  const out: PileOption[] = [];

  for (const d of [300, 400, 450, 500, 600, 750, 900, 1000, 1200]) {
    out.push({
      id: `BCIS_${d}`,
      pileType: 'BoredCastInSitu',
      shape: 'Round',
      sizeMm: d,
      fckMPa: fck,
      fyMPa: fy,
      coverMm: 50,
      tipDepthM: 15,
      costPerM3Concrete,
      drillingCostPerM: getDefaultDrillingRateINR('BoredCastInSitu', d),
      steelRatePerKg,
    });
  }

  for (const d of [400, 450, 500, 600]) {
    out.push({
      id: `DCIS_${d}`,
      pileType: 'DrivenCastInSitu',
      shape: 'Round',
      sizeMm: d,
      fckMPa: fck,
      fyMPa: fy,
      coverMm: 50,
      tipDepthM: 12,
      costPerM3Concrete,
      drillingCostPerM: getDefaultDrillingRateINR('DrivenCastInSitu', d),
      steelRatePerKg,
    });
  }

  for (const s of [300, 350, 400, 450, 500]) {
    out.push({
      id: `PRE_${s}`,
      pileType: 'PrecastSquare',
      shape: 'Square',
      sizeMm: s,
      fckMPa: Math.max(35, fck),
      fyMPa: fy,
      coverMm: 50,
      tipDepthM: 12,
      costPerM3Concrete: getDefaultConcreteRateINR(Math.max(35, fck)) + 700,
      drillingCostPerM: getDefaultDrillingRateINR('PrecastSquare', s),
      steelRatePerKg,
    });
  }

  for (const d of [300, 400, 450]) {
    out.push({
      id: `UR_${d}`,
      pileType: 'UnderReamed',
      shape: 'Round',
      sizeMm: d,
      bulbDiaMm: Math.round(d * 2.5),
      fckMPa: Math.max(25, fck),
      fyMPa: fy,
      coverMm: 50,
      tipDepthM: 6,
      costPerM3Concrete,
      drillingCostPerM: getDefaultDrillingRateINR('UnderReamed', d),
      steelRatePerKg,
    });
  }

  return out;
}

/**
 * Generates three realistic Indian soil profile presets positioned around a building center:
 *   1. BH-1: Indo-Gangetic Alluvial Clay & Dense Sand
 *   2. BH-2: Coastal Soft Clay Fill over Weathered & Hard Rock
 *   3. BH-3: Dense Murrum / Gravelly Sand & Hard Rock Strata
 */
export function createDefaultIndianBoreholes(centerX = 0, centerZ = 0): Borehole[] {
  return [
    {
      id: 'BH-1',
      name: 'BH-1 (Alluvial Clay & Sand)',
      x_m: centerX - 6,
      z_m: centerZ - 4,
      groundLevelM: 0,
      gwtDepthM: 2.5,
      layers: [
        {
          id: 'bh1-l1',
          name: 'Silty Clay Fill',
          soilType: 'SoftClayFill',
          topDepthM: 0,
          bottomDepthM: 2.5,
          gamma_kNm3: 17.0,
          c_kPa: 18,
          phiDeg: 0,
          sptN: 4,
          negativeSkinFriction: true,
        },
        {
          id: 'bh1-l2',
          name: 'Medium Stiff Alluvial Clay',
          soilType: 'Clay',
          topDepthM: 2.5,
          bottomDepthM: 7.5,
          gamma_kNm3: 18.5,
          c_kPa: 52,
          phiDeg: 0,
          sptN: 10,
        },
        {
          id: 'bh1-l3',
          name: 'Medium Silty Sand',
          soilType: 'Sand',
          topDepthM: 7.5,
          bottomDepthM: 14.0,
          gamma_kNm3: 19.2,
          c_kPa: 0,
          phiDeg: 32,
          sptN: 18,
        },
        {
          id: 'bh1-l4',
          name: 'Dense River Sand',
          soilType: 'Sand',
          topDepthM: 14.0,
          bottomDepthM: 24.0,
          gamma_kNm3: 20.0,
          c_kPa: 0,
          phiDeg: 36,
          sptN: 34,
        },
        {
          id: 'bh1-l5',
          name: 'Very Dense Sand & Gravel',
          soilType: 'Gravel',
          topDepthM: 24.0,
          bottomDepthM: 32.0,
          gamma_kNm3: 21.0,
          c_kPa: 0,
          phiDeg: 39,
          sptN: 50,
        },
      ],
    },
    {
      id: 'BH-2',
      name: 'BH-2 (Coastal Soft Clay & Rock)',
      x_m: centerX + 7,
      z_m: centerZ - 2,
      groundLevelM: 0,
      gwtDepthM: 1.5,
      layers: [
        {
          id: 'bh2-l1',
          name: 'Soft Marine Clay / Fill',
          soilType: 'SoftClayFill',
          topDepthM: 0,
          bottomDepthM: 5.0,
          gamma_kNm3: 16.0,
          c_kPa: 16,
          phiDeg: 0,
          sptN: 3,
          negativeSkinFriction: true,
        },
        {
          id: 'bh2-l2',
          name: 'Sandy Silt',
          soilType: 'Silt',
          topDepthM: 5.0,
          bottomDepthM: 9.5,
          gamma_kNm3: 18.2,
          c_kPa: 0,
          phiDeg: 29,
          sptN: 12,
        },
        {
          id: 'bh2-l3',
          name: 'Stiff Residual Clay',
          soilType: 'Clay',
          topDepthM: 9.5,
          bottomDepthM: 14.5,
          gamma_kNm3: 19.2,
          c_kPa: 85,
          phiDeg: 0,
          sptN: 18,
        },
        {
          id: 'bh2-l4',
          name: 'Highly Weathered Basalt',
          soilType: 'WeatheredRock',
          topDepthM: 14.5,
          bottomDepthM: 18.5,
          gamma_kNm3: 22.5,
          c_kPa: 0,
          phiDeg: 38,
          sptN: 60,
          qu_MPa: 8,
          rqdPct: 35,
        },
        {
          id: 'bh2-l5',
          name: 'Fresh Hard Basalt',
          soilType: 'HardRock',
          topDepthM: 18.5,
          bottomDepthM: 28.0,
          gamma_kNm3: 26.0,
          c_kPa: 0,
          phiDeg: 42,
          sptN: 100,
          qu_MPa: 35,
          rqdPct: 78,
        },
      ],
    },
    {
      id: 'BH-3',
      name: 'BH-3 (Dense Murrum & Hard Strata)',
      x_m: centerX,
      z_m: centerZ + 8,
      groundLevelM: 0,
      gwtDepthM: 4.5,
      layers: [
        {
          id: 'bh3-l1',
          name: 'Topsoil / Sandy Silt',
          soilType: 'Silt',
          topDepthM: 0,
          bottomDepthM: 2.0,
          gamma_kNm3: 17.8,
          c_kPa: 5,
          phiDeg: 28,
          sptN: 8,
        },
        {
          id: 'bh3-l2',
          name: 'Hard Murrum / Gravelly Sand',
          soilType: 'Gravel',
          topDepthM: 2.0,
          bottomDepthM: 8.0,
          gamma_kNm3: 20.5,
          c_kPa: 0,
          phiDeg: 37,
          sptN: 38,
        },
        {
          id: 'bh3-l3',
          name: 'Weathered Granite / Gneiss',
          soilType: 'WeatheredRock',
          topDepthM: 8.0,
          bottomDepthM: 12.5,
          gamma_kNm3: 23.0,
          c_kPa: 0,
          phiDeg: 40,
          sptN: 70,
          qu_MPa: 12,
          rqdPct: 48,
        },
        {
          id: 'bh3-l4',
          name: 'Sound Hard Granite',
          soilType: 'HardRock',
          topDepthM: 12.5,
          bottomDepthM: 24.0,
          gamma_kNm3: 26.5,
          c_kPa: 0,
          phiDeg: 44,
          sptN: 100,
          qu_MPa: 45,
          rqdPct: 84,
        },
      ],
    },
  ];
}

function getColumnDimensionsM(
  jointId: string,
  frames: Frame[],
  sections: Section[]
): { colB_m: number; colH_m: number } {
  const connected =
    frames.find((f) => f.type === 'Column' && (f.nodeI === jointId || f.nodeJ === jointId)) ??
    frames.find((f) => f.nodeI === jointId || f.nodeJ === jointId);
  if (!connected) return { colB_m: 0.3, colH_m: 0.3 };
  const sec = sections.find((s) => s.id === connected.sectionId);
  if (!sec) return { colB_m: 0.3, colH_m: 0.3 };
  return {
    colB_m: Math.max(0.15, sec.width || 0.3),
    colH_m: Math.max(0.15, sec.depth || 0.3),
  };
}

function inferPileServiceScale(comboId?: string): number {
  const id = (comboId || '').toLowerCase();
  if (id.includes('sls') || id.includes('service') || id.includes('unfactored')) return 1.0;
  const m = id.match(/1\.\d+/);
  if (m) {
    const f = Number(m[0]);
    if (Number.isFinite(f) && f >= 1.0 && f <= 2.0) return 1.0 / f;
  }
  return 1.0 / 1.5;
}

/**
 * Extracts service-level pile load points directly from Tensora's structural model & analysis results.
 * Compression, shear, and moment components are taken CONCURRENTLY from the single governing
 * serviceability combination for each support (never mixing peak components from different combos).
 * Uplift tension (`tensionKN`) separately tracks the worst net tension across ALL real combinations
 * (including ULS overturning cases such as 0.9DL ± 1.5EQ scaled to service level by 1/1.5) so tension
 * piles are never masked.
 */
export function extractPileLoadPointsFromModel(
  joints: Joint[],
  frames: Frame[],
  sections: Section[],
  results: AnalysisResults,
  fallbackLoadKN = 500
): PileLoadPoint[] {
  const supportJoints = joints.filter((j) => j.support && j.support !== 'Free');
  const realCombos = results.caseResults
    ? Object.values(results.caseResults).filter(
        (cr) =>
          !(cr.caseOrComboId || '').startsWith('CASE_') &&
          !(cr.caseOrComboId || '').toLowerCase().startsWith('case_') &&
          cr.caseOrComboId !== 'ENVELOPE'
      )
    : [];
  const serviceCases = realCombos.filter((cr) => Boolean(cr.isServiceability));
  const activeIsService = Boolean(
    results.caseResults?.[results.selectedCombinationId]?.isServiceability ||
      (results.selectedCombinationId || '').toLowerCase().includes('service') ||
      (results.selectedCombinationId || '').toLowerCase().includes('sls')
  );
  const serviceScale = activeIsService ? 1.0 : inferPileServiceScale(results.selectedCombinationId);

  return supportJoints.map((j, idx) => {
    const { colB_m, colH_m } = getColumnDimensionsM(j.id, frames, sections);
    let compressionKN = 0;
    let tensionKN = 0;
    let shearXKN = 0;
    let shearZKN = 0;
    let momentXKNm = 0;
    let momentZKNm = 0;
    let governingComboId: string | undefined;
    let tensionSourceComboId: string | undefined;

    if (results.isAnalyzed) {
      const candidateCases = serviceCases.length > 0 ? serviceCases : realCombos;
      if (candidateCases.length > 0) {
        let bestScore = -Infinity;
        for (const sc of candidateCases) {
          const r = sc.reactions[j.id];
          if (!r) continue;
          const scale = sc.isServiceability ? 1.0 : inferPileServiceScale(sc.caseOrComboId);
          const fy = (Number.isFinite(r.fy) ? r.fy : 0) * scale;
          const fx = (Number.isFinite(r.fx) ? r.fx : 0) * scale;
          const fz = (Number.isFinite(r.fz ?? 0) ? (r.fz ?? 0) : 0) * scale;
          const mx = (Number.isFinite(r.mx ?? 0) ? (r.mx ?? 0) : 0) * scale;
          const mz = (Number.isFinite(r.mz) ? r.mz : 0) * scale;
          const score =
            Math.max(0, fy) +
            0.5 * (Math.abs(mx) + Math.abs(mz)) +
            0.5 * (Math.abs(fx) + Math.abs(fz));
          if (score > bestScore) {
            bestScore = score;
            compressionKN = Math.max(0, fy);
            shearXKN = fx;
            shearZKN = fz;
            momentXKNm = mx;
            momentZKNm = mz;
            governingComboId = sc.caseOrComboId;
          }
        }

        // Preserve worst uplift across ALL real combos (incl. 0.9DL ± 1.5EQ scaled to service level)
        for (const cr of realCombos) {
          const r = cr.reactions[j.id];
          if (!r || !Number.isFinite(r.fy) || r.fy >= 0) continue;
          const scale = cr.isServiceability ? 1.0 : 1.0 / 1.5;
          const uplift = -r.fy * scale;
          if (uplift > tensionKN) {
            tensionKN = uplift;
            tensionSourceComboId = cr.caseOrComboId;
          }
        }
      } else if (results.reactions[j.id]) {
        const r = results.reactions[j.id];
        const fy = (Number.isFinite(r.fy) ? r.fy : 0) * serviceScale;
        compressionKN = Math.max(0, fy);
        tensionKN = Math.max(0, -fy);
        shearXKN = (Number.isFinite(r.fx) ? r.fx : 0) * serviceScale;
        shearZKN = (Number.isFinite(r.fz ?? 0) ? (r.fz ?? 0) : 0) * serviceScale;
        momentXKNm = (Number.isFinite(r.mx ?? 0) ? (r.mx ?? 0) : 0) * serviceScale;
        momentZKNm = (Number.isFinite(r.mz) ? r.mz : 0) * serviceScale;
        governingComboId = results.selectedCombinationId || undefined;
        if (tensionKN > 0) tensionSourceComboId = governingComboId;
      } else {
        compressionKN = Math.max(0, fallbackLoadKN);
      }
    } else {
      compressionKN = Math.max(0, fallbackLoadKN);
    }

    return {
      id: `PT_${j.id}`,
      jointId: j.id,
      name: j.id || `C${idx + 1}`,
      x_m: j.x,
      z_m: j.z ?? 0,
      compressionKN,
      tensionKN,
      shearXKN,
      shearZKN,
      momentXKNm,
      momentZKNm,
      colB_m,
      colH_m,
      ...(governingComboId ? { governingComboId } : {}),
      ...(tensionSourceComboId ? { tensionSourceComboId } : {}),
    };
  });
}

// ---------------------------------------------------------------------------
// 4. IS 2911 (Part 1 Sec 1–4):2010 Single-Pile Capacity Engine
// ---------------------------------------------------------------------------

/** IS 2911 Fig. 1 / Meyerhof N_q lookup table for granular end bearing. */
const IS2911_NQ_TABLE: readonly [number, number][] = [
  [20, 10],
  [24, 13],
  [28, 18],
  [30, 22],
  [32, 32],
  [34, 45],
  [36, 65],
  [38, 90],
  [40, 130],
  [42, 165],
];

/** IS 2911 adhesion / reduction factor alpha vs undrained cohesion c_u (kPa). */
const IS2911_ALPHA_TABLE: readonly [number, number][] = [
  [0, 0.8],
  [40, 0.8],
  [60, 0.65],
  [80, 0.55],
  [100, 0.48],
  [150, 0.38],
  [200, 0.3],
];

/** IS 2911 Annex C Table: modulus of horizontal subgrade reaction n_h (kN/m³) dry/above GWT. */
const IS2911_NH_TABLE: readonly [number, number][] = [
  [4, 1500],
  [10, 3000],
  [30, 9000],
  [50, 20000],
];

/** IS 2911 Annex C Table: cohesive constant k_1 (kN/m³) for 0.3 m reference pile. */
const IS2911_K1_TABLE: readonly [number, number][] = [
  [25, 2000],
  [50, 4500],
  [100, 10000],
  [200, 24000],
  [400, 48000],
];

function isGranularSoil(t: SoilType): boolean {
  return t === 'Sand' || t === 'Gravel' || t === 'Silt';
}

function isCohesiveSoil(t: SoilType): boolean {
  return t === 'Clay' || t === 'SoftClayFill';
}

function isRockSoil(t: SoilType): boolean {
  return t === 'WeatheredRock' || t === 'HardRock';
}

function effectivePhiDeg(layer: SoilLayer): number {
  if (layer.phiDeg > 0) return clamp(layer.phiDeg, 20, 45);
  if (layer.sptN > 0) return clamp(27 + 0.3 * layer.sptN, 28, 42);
  return 28;
}

function effectiveCohesionKPa(layer: SoilLayer): number {
  if (layer.c_kPa > 0) return layer.c_kPa;
  if (layer.sptN > 0) return 5.0 * layer.sptN; // conservative undrained correlation
  return 15;
}

function rockJointFactor(rqdPct: number): number {
  return clamp(0.15 + 0.85 * (clamp(rqdPct, 0, 100) / 100), 0.15, 1.0);
}

function rockStrengthParams(layer: SoilLayer): { quMPa: number; rqdPct: number; nj: number } {
  const defaultQu = layer.soilType === 'HardRock' ? 25 : 6;
  const defaultRqd = layer.soilType === 'HardRock' ? 75 : 35;
  const quMPa = layer.qu_MPa && layer.qu_MPa > 0 ? layer.qu_MPa : defaultQu;
  const rqdPct = layer.rqdPct !== undefined && Number.isFinite(layer.rqdPct) ? layer.rqdPct : defaultRqd;
  return { quMPa, rqdPct, nj: rockJointFactor(rqdPct) };
}

function getEffectiveUnitWeight(layer: SoilLayer, depthM: number, gwtDepthM: number): number {
  const gamma = Math.max(10, layer.gamma_kNm3 || 18);
  return depthM >= gwtDepthM ? Math.max(1.0, gamma - GAMMA_WATER) : gamma;
}

function findLayerAtDepth(layers: SoilLayer[], depthM: number): SoilLayer {
  if (layers.length === 0) {
    return {
      id: 'default-clay',
      name: 'Assumed Stiff Clay',
      soilType: 'Clay',
      topDepthM: 0,
      bottomDepthM: 100,
      gamma_kNm3: 18.5,
      c_kPa: 50,
      phiDeg: 0,
      sptN: 10,
    };
  }
  for (const l of layers) {
    if (depthM >= l.topDepthM - 1e-9 && depthM <= l.bottomDepthM + 1e-9) {
      return l;
    }
  }
  return depthM < layers[0].topDepthM ? layers[0] : layers[layers.length - 1];
}

/**
 * Integrates effective vertical overburden stress sigma'_v from ground surface (0) down to targetDepthM,
 * splitting cleanly at layer boundaries and groundwater table.
 */
function integrateOverburdenKPa(layers: SoilLayer[], gwtDepthM: number, targetDepthM: number): number {
  if (targetDepthM <= 0 || layers.length === 0) return 0;
  let sigma = 0;
  let cursor = 0;

  for (const layer of layers) {
    if (cursor >= targetDepthM) break;
    const z0 = Math.max(cursor, layer.topDepthM);
    const z1 = Math.min(targetDepthM, layer.bottomDepthM);
    if (z1 <= z0) continue;

    // Fill any unlogged gap with previous/current layer density
    if (z0 > cursor) {
      const gapLayer = findLayerAtDepth(layers, (cursor + z0) * 0.5);
      sigma += integrateSegmentOverburden(gapLayer, cursor, z0, gwtDepthM);
    }
    sigma += integrateSegmentOverburden(layer, z0, z1, gwtDepthM);
    cursor = z1;
  }

  if (cursor < targetDepthM) {
    sigma += integrateSegmentOverburden(layers[layers.length - 1], cursor, targetDepthM, gwtDepthM);
  }
  return sigma;
}

function integrateSegmentOverburden(
  layer: SoilLayer,
  zStart: number,
  zEnd: number,
  gwtDepthM: number
): number {
  if (zEnd <= zStart) return 0;
  if (gwtDepthM <= zStart) {
    return (zEnd - zStart) * getEffectiveUnitWeight(layer, zEnd, gwtDepthM);
  }
  if (gwtDepthM >= zEnd) {
    return (zEnd - zStart) * getEffectiveUnitWeight(layer, zStart, gwtDepthM);
  }
  return (
    (gwtDepthM - zStart) * Math.max(10, layer.gamma_kNm3 || 18) +
    (zEnd - gwtDepthM) * Math.max(1.0, (layer.gamma_kNm3 || 18) - GAMMA_WATER)
  );
}

/**
 * Computes single-pile geotechnical (compression, uplift/tension, negative skin friction, lateral)
 * and structural working capacity per IS 2911 (Part 1 Sec 1–4):2010 and IS 456:2000.
 */
export function computeIS2911SinglePileCapacity(
  borehole: Borehole,
  opt: PileOption,
  settings: PileSettings
): SinglePileCapacityResult {
  const warnings: string[] = [];
  const layers = sortLayers(borehole.layers);
  if (layers.length === 0) {
    warnings.push(`Borehole ${borehole.name} has no soil layers; assumed default medium clay.`);
  }

  const D = Math.max(0.2, opt.sizeMm / 1000);
  const isRound = opt.shape === 'Round';
  const areaM2 = isRound ? (Math.PI * D * D) / 4 : D * D;
  const perimeterM = isRound ? Math.PI * D : 4 * D;
  const inertiaM4 = isRound ? (Math.PI * Math.pow(D, 4)) / 64 : Math.pow(D, 4) / 12;

  const cutOffLevelM = Math.max(0, settings.cutOffLevelM);
  const tipDepthM = Math.max(cutOffLevelM + 0.5, opt.tipDepthM);
  const embeddedLengthM = tipDepthM - cutOffLevelM;
  const gwtDepthM = Math.max(0, borehole.gwtDepthM);

  const maxLoggedDepth = layers.length > 0 ? layers[layers.length - 1].bottomDepthM : tipDepthM;
  if (tipDepthM > maxLoggedDepth + 0.05) {
    warnings.push(
      `Pile tip (${tipDepthM.toFixed(1)} m) extends below ${borehole.name} log depth (${maxLoggedDepth.toFixed(1)} m); bottom layer extrapolated.`
    );
  }

  const isDriven = opt.pileType === 'DrivenCastInSitu' || opt.pileType === 'PrecastSquare';
  const kEarth = isDriven ? 1.5 : 1.0;

  // Build sorted split depths between cutOffLevelM and tipDepthM (at layer boundaries & GWT)
  const splitSet = new Set<number>([cutOffLevelM, tipDepthM]);
  if (gwtDepthM > cutOffLevelM && gwtDepthM < tipDepthM) splitSet.add(gwtDepthM);
  for (const l of layers) {
    if (l.topDepthM > cutOffLevelM && l.topDepthM < tipDepthM) splitSet.add(l.topDepthM);
    if (l.bottomDepthM > cutOffLevelM && l.bottomDepthM < tipDepthM) splitSet.add(l.bottomDepthM);
  }
  const splits = [...splitSet].sort((a, b) => a - b);

  // Critical depth cap per IS 2911 Annex B: 15D (loose/medium) or 20D (dense sand)
  const tipLayer = findLayerAtDepth(layers, tipDepthM);
  const tipPhiForCrit = isGranularSoil(tipLayer.soilType) ? effectivePhiDeg(tipLayer) : 30;
  const critDepthGran = (tipPhiForCrit >= 35 ? 20 : 15) * D;

  let positiveSkinFrictionKN = 0;
  let negativeSkinFrictionKN = 0;
  let potentialNsfKN = 0;
  const layerBreakdown: PileLayerContribution[] = [];

  for (let i = 0; i < splits.length - 1; i++) {
    const z0 = splits[i];
    const z1 = splits[i + 1];
    const thicknessM = z1 - z0;
    if (thicknessM <= 1e-6) continue;
    const zMid = (z0 + z1) * 0.5;
    const layer = findLayerAtDepth(layers, zMid);

    const sigmaActualMid = integrateOverburdenKPa(layers, gwtDepthM, zMid);
    const critZ = isGranularSoil(layer.soilType)
      ? (effectivePhiDeg(layer) >= 35 ? 20 : 15) * D
      : Number.POSITIVE_INFINITY;
    const sigmaEffMid = integrateOverburdenKPa(layers, gwtDepthM, Math.min(zMid, critZ));

    let fsKPa = 0;
    let qpAtTipKPa = 0;

    if (isRockSoil(layer.soilType)) {
      const { quMPa, nj } = rockStrengthParams(layer);
      fsKPa = Math.min(1500, 0.05 * quMPa * 1000 * nj);
      qpAtTipKPa = Math.min(15000, 0.25 * quMPa * 1000 * nj);
    } else if (isGranularSoil(layer.soilType)) {
      if (layer.soilType === 'Silt' && layer.phiDeg <= 0 && layer.c_kPa > 0) {
        const cu = effectiveCohesionKPa(layer);
        const alpha = lerpTable(IS2911_ALPHA_TABLE, cu);
        fsKPa = alpha * cu;
        qpAtTipKPa = 9 * cu;
      } else {
        const phi = effectivePhiDeg(layer);
        const deltaRad = (0.75 * phi * Math.PI) / 180;
        const nq = lerpTable(IS2911_NQ_TABLE, phi);
        fsKPa = Math.min(200, kEarth * sigmaEffMid * Math.tan(deltaRad));
        qpAtTipKPa = Math.min(11000, sigmaEffMid * nq);
      }
    } else {
      // Cohesive: Clay or SoftClayFill
      const cu = effectiveCohesionKPa(layer);
      const alpha = lerpTable(IS2911_ALPHA_TABLE, cu);
      fsKPa = alpha * cu;
      qpAtTipKPa = 9 * cu;
    }

    const skinKN = fsKPa * perimeterM * thicknessM;
    const isNsfLayer = layer.soilType === 'SoftClayFill' || layer.negativeSkinFriction === true;
    if (isNsfLayer) {
      potentialNsfKN += skinKN;
    }
    const applyNsf = isNsfLayer && settings.includeNegativeSkinFriction;
    if (applyNsf) {
      negativeSkinFrictionKN += skinKN;
    } else {
      positiveSkinFrictionKN += skinKN;
    }

    layerBreakdown.push({
      layerId: layer.id,
      name: layer.name,
      soilType: layer.soilType,
      zTopM: z0,
      zBottomM: z1,
      thicknessM,
      sigmaVMidActualKPa: sigmaActualMid,
      sigmaVMidEffKPa: sigmaEffMid,
      fsKPa,
      skinResistanceKN: skinKN,
      isNegativeSkinFriction: applyNsf,
      qpAtTipKPa,
    });
  }

  // Tip end bearing
  const sigmaTipEff = integrateOverburdenKPa(layers, gwtDepthM, Math.min(tipDepthM, critDepthGran));
  let tipUnitBearingKPa = 0;
  let bulbBearingKN = 0;
  const bulbDiaMm =
    opt.pileType === 'UnderReamed' ? Math.max(opt.sizeMm * 1.5, opt.bulbDiaMm ?? Math.round(opt.sizeMm * 2.5)) : undefined;

  if (isRockSoil(tipLayer.soilType)) {
    const { quMPa, nj } = rockStrengthParams(tipLayer);
    tipUnitBearingKPa = Math.min(15000, 0.25 * quMPa * 1000 * nj);
  } else if (isGranularSoil(tipLayer.soilType)) {
    if (tipLayer.soilType === 'Silt' && tipLayer.phiDeg <= 0 && tipLayer.c_kPa > 0) {
      tipUnitBearingKPa = 9 * effectiveCohesionKPa(tipLayer);
    } else {
      const phi = effectivePhiDeg(tipLayer);
      const nq = lerpTable(IS2911_NQ_TABLE, phi);
      tipUnitBearingKPa = Math.min(11000, sigmaTipEff * nq);
    }
  } else {
    tipUnitBearingKPa = 9 * effectiveCohesionKPa(tipLayer);
  }

  const endBearingKN = tipUnitBearingKPa * areaM2;

  // Under-reamed bulb bearing contribution (IS 2911 Part 1/Sec 3)
  if (opt.pileType === 'UnderReamed' && bulbDiaMm) {
    const dBulb = bulbDiaMm / 1000;
    const areaBulb = (Math.PI / 4) * Math.max(0, dBulb * dBulb - D * D);
    const bulbDepth = Math.max(cutOffLevelM + 0.5, tipDepthM - 0.5 * D);
    const bulbLayer = findLayerAtDepth(layers, bulbDepth);
    let qpBulb = tipUnitBearingKPa;
    if (isCohesiveSoil(bulbLayer.soilType)) {
      qpBulb = 9 * effectiveCohesionKPa(bulbLayer);
    } else if (isGranularSoil(bulbLayer.soilType)) {
      const phiB = effectivePhiDeg(bulbLayer);
      const sB = integrateOverburdenKPa(layers, gwtDepthM, Math.min(bulbDepth, (phiB >= 35 ? 20 : 15) * D));
      qpBulb = Math.min(11000, sB * lerpTable(IS2911_NQ_TABLE, phiB));
    }
    bulbBearingKN = qpBulb * areaBulb;
  }

  const ultimateCompressionKN = endBearingKN + bulbBearingKN + positiveSkinFrictionKN;
  const fosComp = Math.max(1.5, settings.fosCompression || 2.5);
  const geoSafeCompressionKN = Math.max(0, ultimateCompressionKN / fosComp - negativeSkinFrictionKN);

  // Effective pile self-weight (submerged below GWT)
  const dryLen = Math.max(0, Math.min(tipDepthM, gwtDepthM) - cutOffLevelM);
  const subLen = Math.max(0, embeddedLengthM - dryLen);
  let bulbExtraVolM3 = 0;
  if (opt.pileType === 'UnderReamed' && bulbDiaMm) {
    const dBulb = bulbDiaMm / 1000;
    bulbExtraVolM3 = (Math.PI / 12) * Math.max(0, dBulb * dBulb - D * D) * (0.5 * D);
  }
  const pileEffectiveWeightKN =
    areaM2 * (dryLen * GAMMA_CONCRETE + subLen * (GAMMA_CONCRETE - GAMMA_WATER)) +
    bulbExtraVolM3 * (tipDepthM > gwtDepthM ? GAMMA_CONCRETE - GAMMA_WATER : GAMMA_CONCRETE);

  // Uplift / tension capacity (IS 2911 Cl. 6.4)
  const fosTens = Math.max(1.5, settings.fosTension || 3.0);
  const ultimateTensionKN = 0.7 * positiveSkinFrictionKN + pileEffectiveWeightKN;
  const geoSafeTensionKN = Math.max(0, ultimateTensionKN / fosTens);

  // Structural capacity (IS 456 Cl. 39.3 & IS 2911)
  const fck = Math.max(20, opt.fckMPa || 30);
  const fy = Math.max(250, opt.fyMPa || 500);
  const agMm2 = areaM2 * 1e6;
  const minSteelPct = opt.pileType === 'PrecastSquare' ? 0.8 : 0.4;
  const ascMm2 = (minSteelPct / 100) * agMm2;
  const acMm2 = Math.max(0, agMm2 - ascMm2);
  const pStructUltKN = (0.4 * fck * acMm2 + 0.67 * fy * ascMm2) / 1000;
  const structSafeCompressionKN = pStructUltKN / 1.5;
  const structSafeTensionKN = (0.87 * fy * ascMm2) / (1000 * 1.5);

  const allowableCompressionKN = Math.min(geoSafeCompressionKN, structSafeCompressionKN);
  const governingCompressionMode: 'Geotechnical' | 'Structural' =
    geoSafeCompressionKN <= structSafeCompressionKN ? 'Geotechnical' : 'Structural';
  const allowableTensionKN = Math.min(geoSafeTensionKN, structSafeTensionKN);

  // Lateral capacity (IS 2911 Part 1/Sec 2 Annex C)
  const ecKPa = 5000 * Math.sqrt(fck) * 1000; // 5000*sqrt(fck) MPa -> kN/m²
  const eiKNm2 = ecKPa * inertiaM4;
  const latEvalDepth = Math.min(tipDepthM, cutOffLevelM + Math.min(5 * D, 5.0));
  const nearSurfaceLayer = findLayerAtDepth(layers, (cutOffLevelM + latEvalDepth) * 0.5);
  const submergedNearSurface = gwtDepthM <= (cutOffLevelM + latEvalDepth) * 0.5;

  const isCohesiveLateral = isCohesiveSoil(nearSurfaceLayer.soilType);
  let lateralSoilModel: 'Granular' | 'Cohesive';
  let subgradeParamName: 'n_h' | 'k_1';
  let subgradeParamKNm3: number;
  let stiffnessFactorM: number;
  let depthToFixityM: number;

  if (isCohesiveLateral) {
    lateralSoilModel = 'Cohesive';
    subgradeParamName = 'k_1';
    const cu = effectiveCohesionKPa(nearSurfaceLayer);
    const k1Ref = lerpTable(IS2911_K1_TABLE, cu);
    // Reference pile width 0.3 m adjustment (conservative)
    subgradeParamKNm3 = Math.max(800, k1Ref * clamp(0.3 / D, 0.35, 1.0));
    // IS 2911 Part 1/Sec 2:2010 Annex C: R = [EI / (K * D)]^(1/4), with K in kN/m³ and D in m -> R in m
    stiffnessFactorM = Math.pow(safeDiv(eiKNm2, subgradeParamKNm3 * D, 1), 0.25);
    depthToFixityM =
      settings.lateralHeadCondition === 'Fixed' ? 1.9 * stiffnessFactorM : 1.4 * stiffnessFactorM;
  } else {
    lateralSoilModel = 'Granular';
    subgradeParamName = 'n_h';
    const sptEff =
      isRockSoil(nearSurfaceLayer.soilType)
        ? 50
        : Math.max(4, nearSurfaceLayer.sptN || 10);
    const nhDry = lerpTable(IS2911_NH_TABLE, sptEff);
    subgradeParamKNm3 = Math.max(1000, submergedNearSurface ? 0.6 * nhDry : nhDry);
    stiffnessFactorM = Math.pow(safeDiv(eiKNm2, subgradeParamKNm3, 1), 0.2);
    depthToFixityM =
      settings.lateralHeadCondition === 'Fixed' ? 1.95 * stiffnessFactorM : 1.8 * stiffnessFactorM;
  }

  let effectiveLf = Math.max(0.5, depthToFixityM);
  let shortPileFactor = 1.0;
  if (embeddedLengthM < effectiveLf) {
    // Short/rigid pile warning — reduce stiffness response conservatively
    shortPileFactor = Math.max(0.35, Math.pow(embeddedLengthM / effectiveLf, 2));
    effectiveLf = Math.max(0.5, embeddedLengthM);
    warnings.push(
      `Pile length (${embeddedLengthM.toFixed(1)} m) is less than depth to fixity L_f (${depthToFixityM.toFixed(1)} m); short-pile reduction applied.`
    );
  }

  const maxDeflM = Math.max(0.001, (settings.maxLateralDeflMm || 5.0) / 1000);
  const headFactor = settings.lateralHeadCondition === 'Fixed' ? 12 : 3;
  const geoAllowableLateralKN =
    shortPileFactor * safeDiv(headFactor * eiKNm2 * maxDeflM, Math.pow(effectiveLf, 3), 0);

  // Structural flexural moment check of circular pile shaft (effective tension steel ~0.4*Asc & lever arm ~0.6*coreD)
  const coreD = Math.max(0.1, D - 2 * ((opt.coverMm || 50) / 1000) - 0.016);
  const leverArmM = 0.6 * coreD;
  const muShaftKNm = 0.87 * fy * (ascMm2 * 0.4) * leverArmM * 1e-3;
  const mAllowShaftKNm = Math.max(15, muShaftKNm / 1.5);
  const momentCoef = settings.lateralHeadCondition === 'Fixed' ? 0.5 : 1.0;
  const structAllowableLateralKN = safeDiv(mAllowShaftKNm, momentCoef * effectiveLf, 0);

  const allowableLateralKN = Math.max(0, Math.min(geoAllowableLateralKN, structAllowableLateralKN));
  const maxBendingMomentKNm = allowableLateralKN * momentCoef * effectiveLf;

  if (negativeSkinFrictionKN > 0) {
    warnings.push(
      `Negative skin friction drag load (${negativeSkinFrictionKN.toFixed(0)} kN) deducted per IS 2911 Cl. 6.5.`
    );
  }

  return {
    boreholeId: borehole.id,
    boreholeName: borehole.name,
    pileType: opt.pileType,
    shape: opt.shape,
    sizeMm: opt.sizeMm,
    tipDepthM,
    cutOffLevelM,
    embeddedLengthM,
    areaM2,
    perimeterM,
    inertiaM4,
    bulbDiaMm,
    tipSoilType: tipLayer.soilType,
    isRockSocketed: isRockSoil(tipLayer.soilType),
    endBearingKN,
    bulbBearingKN,
    positiveSkinFrictionKN,
    negativeSkinFrictionKN,
    potentialNsfKN,
    ultimateCompressionKN,
    geoSafeCompressionKN,
    structSafeCompressionKN,
    allowableCompressionKN,
    governingCompressionMode,
    pileEffectiveWeightKN,
    ultimateTensionKN,
    geoSafeTensionKN,
    structSafeTensionKN,
    allowableTensionKN,
    lateralSoilModel,
    subgradeParamName,
    subgradeParamKNm3,
    stiffnessFactorM,
    depthToFixityM: effectiveLf,
    geoAllowableLateralKN,
    structAllowableLateralKN,
    allowableLateralKN,
    maxBendingMomentKNm,
    layerBreakdown,
    warnings,
  };
}

// ---------------------------------------------------------------------------
// 5. Spatial Sounding Selection & Gabriel Graph Grouping
// ---------------------------------------------------------------------------

function normalizeAngleDeg(rad: number): number {
  let deg = (rad * 180) / Math.PI;
  while (deg < 0) deg += 360;
  while (deg >= 360) deg -= 360;
  return deg;
}

function computeMaxClockwiseGapDeg(anglesDeg: number[]): { maxGap: number; startAngle: number; endAngle: number } {
  if (anglesDeg.length === 0) return { maxGap: 360, startAngle: 0, endAngle: 360 };
  if (anglesDeg.length === 1) return { maxGap: 360, startAngle: anglesDeg[0], endAngle: anglesDeg[0] + 360 };
  const sorted = [...anglesDeg].sort((a, b) => a - b);
  let maxGap = -1;
  let startAngle = sorted[0];
  let endAngle = sorted[0];
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    const b = i === sorted.length - 1 ? sorted[0] + 360 : sorted[i + 1];
    const gap = b - a;
    if (gap > maxGap) {
      maxGap = gap;
      startAngle = a;
      endAngle = b;
    }
  }
  return { maxGap, startAngle, endAngle };
}

function angleIsInsideArc(angleDeg: number, startDeg: number, endDeg: number): boolean {
  let a = angleDeg;
  while (a < startDeg) a += 360;
  return a > startDeg + 1e-6 && a < endDeg - 1e-6;
}

/**
 * Selects governing boreholes for a load point using Monopoly, 4-Quadrant nearest,
 * MaxAngle clockwise angular gap closure, or explicit manual override.
 */
export function selectBoreholesForPoint(
  pt: Pick<PileLoadPoint, 'x_m' | 'z_m'>,
  boreholes: Borehole[],
  settings: PileSettings,
  manualOverrideIds?: string[]
): BoreholeSelectionResult {
  const warnings: string[] = [];
  if (boreholes.length === 0) {
    return {
      boreholes: [],
      distancesM: {},
      method: manualOverrideIds && manualOverrideIds.length > 0 ? 'Manual' : settings.soundingAlgo,
      maxAngularGapDeg: 360,
      warnings: ['No boreholes available in site model.'],
    };
  }

  const distList = boreholes
    .map((bh) => {
      const dx = bh.x_m - pt.x_m;
      const dz = bh.z_m - pt.z_m;
      return {
        bh,
        dist: Math.hypot(dx, dz),
        angleDeg: normalizeAngleDeg(Math.atan2(dz, dx)),
      };
    })
    .sort((a, b) => a.dist - b.dist);

  const distancesM: Record<string, number> = {};
  for (const item of distList) distancesM[item.bh.id] = item.dist;

  // Manual override
  if (manualOverrideIds && manualOverrideIds.length > 0) {
    const idSet = new Set(manualOverrideIds);
    const chosen = distList.filter((d) => idSet.has(d.bh.id));
    for (const id of manualOverrideIds) {
      if (!distancesM[id] && distancesM[id] !== 0) {
        warnings.push(`Manual borehole ID "${id}" not found.`);
      }
    }
    if (chosen.length > 0) {
      const gap = computeMaxClockwiseGapDeg(chosen.map((c) => c.angleDeg)).maxGap;
      return {
        boreholes: chosen.map((c) => c.bh),
        distancesM,
        method: 'Manual',
        maxAngularGapDeg: gap,
        warnings,
      };
    }
    warnings.push('No valid manual boreholes matched; falling back to automatic sounding selection.');
  }

  if (settings.soundingAlgo === 'Monopoly') {
    const nearest = distList[0];
    const limit = Math.max(0.5, settings.monopolyDistanceM || settings.maxDistanceM || 25);
    if (nearest.dist > limit) {
      warnings.push(
        `Nearest borehole ${nearest.bh.name} (${nearest.dist.toFixed(1)} m) exceeds monopoly radius (${limit.toFixed(1)} m).`
      );
    }
    return {
      boreholes: [nearest.bh],
      distancesM,
      method: 'Monopoly',
      maxAngularGapDeg: 360,
      warnings,
    };
  }

  const maxDist = Math.max(1, settings.maxDistanceM || 35);
  let pool = distList.filter((d) => d.dist <= maxDist);
  if (pool.length === 0) {
    warnings.push(
      `No boreholes within ${maxDist.toFixed(1)} m; using closest available borehole ${distList[0].bh.name} (${distList[0].dist.toFixed(1)} m).`
    );
    pool = [distList[0]];
  }

  if (settings.soundingAlgo === 'Quadrants') {
    const picked = new Map<number, (typeof distList)[number]>();
    for (const item of pool) {
      const dx = item.bh.x_m - pt.x_m;
      const dz = item.bh.z_m - pt.z_m;
      const quad = dx >= 0 ? (dz >= 0 ? 0 : 3) : dz >= 0 ? 1 : 2;
      if (!picked.has(quad)) {
        picked.set(quad, item);
      }
    }
    const chosen = [...picked.values()].sort((a, b) => a.dist - b.dist);
    const gap = computeMaxClockwiseGapDeg(chosen.map((c) => c.angleDeg)).maxGap;
    return {
      boreholes: chosen.map((c) => c.bh),
      distancesM,
      method: 'Quadrants',
      maxAngularGapDeg: gap,
      warnings,
    };
  }

  // MaxAngle clockwise angular gap closure
  const targetMaxGap = clamp(settings.maxAngleDeg || 135, 30, 359);
  const chosen = [pool[0]];
  const usedIds = new Set<string>([pool[0].bh.id]);

  while (chosen.length < pool.length) {
    const gapInfo = computeMaxClockwiseGapDeg(chosen.map((c) => c.angleDeg));
    if (gapInfo.maxGap <= targetMaxGap) break;

    const filler = pool.find(
      (cand) => !usedIds.has(cand.bh.id) && angleIsInsideArc(cand.angleDeg, gapInfo.startAngle, gapInfo.endAngle)
    );
    if (!filler) break;
    chosen.push(filler);
    usedIds.add(filler.bh.id);
  }

  const finalGap = computeMaxClockwiseGapDeg(chosen.map((c) => c.angleDeg)).maxGap;
  if (finalGap > targetMaxGap && chosen.length >= 1) {
    warnings.push(
      `Angular gap (${finalGap.toFixed(0)}°) exceeds target max (${targetMaxGap.toFixed(0)}°) due to borehole layout.`
    );
  }

  return {
    boreholes: chosen.map((c) => c.bh),
    distancesM,
    method: 'MaxAngle',
    maxAngularGapDeg: finalGap,
    warnings,
  };
}

/**
 * Exact Gabriel graph: edge (i, j) exists iff no third point k satisfies
 * (xk - xi)(xk - xj) + (zk - zi)(zk - zj) <= 0.
 */
export function buildGabrielGraph(
  points: Pick<PileLoadPoint, 'id' | 'x_m' | 'z_m'>[]
): GabrielEdge[] {
  const edges: GabrielEdge[] = [];
  const n = points.length;

  for (let i = 0; i < n; i++) {
    const pi = points[i];
    for (let j = i + 1; j < n; j++) {
      const pj = points[j];
      let blocked = false;
      for (let k = 0; k < n; k++) {
        if (k === i || k === j) continue;
        const pk = points[k];
        const dot = (pk.x_m - pi.x_m) * (pk.x_m - pj.x_m) + (pk.z_m - pi.z_m) * (pk.z_m - pj.z_m);
        if (dot <= 1e-9) {
          blocked = true;
          break;
        }
      }
      if (!blocked) {
        edges.push({
          fromId: pi.id,
          toId: pj.id,
          lengthM: Math.hypot(pj.x_m - pi.x_m, pj.z_m - pi.z_m),
        });
      }
    }
  }
  return edges;
}

/**
 * Computes transitively closed effective column groups from auto Gabriel edges (<= maxGroupEdgeM),
 * manualGroups, and separatedGroups, returning diagnostics for non-connected manual overrides.
 */
export function computeEffectiveGroups(
  points: PileLoadPoint[],
  settings: PileSettings
): EffectiveGroupsResult {
  const warnings: string[] = [];
  const byId = new Map<string, PileLoadPoint>(points.map((p) => [p.id, p]));
  const gabrielEdges = buildGabrielGraph(points);
  const gabrielPairSet = new Set<string>(gabrielEdges.map((e) => canonicalPairKey(e.fromId, e.toId)));

  // Build explicit separation pairs
  const separatedPairs = new Set<string>();
  for (const sep of settings.separatedGroups || []) {
    const valid = sep.filter((id) => byId.has(id));
    for (let i = 0; i < valid.length; i++) {
      for (let j = i + 1; j < valid.length; j++) {
        separatedPairs.add(canonicalPairKey(valid[i], valid[j]));
      }
    }
  }

  // Adjacency list for connected components
  const adj = new Map<string, Set<string>>();
  for (const p of points) adj.set(p.id, new Set<string>());
  const activeEdges: GabrielEdge[] = [];

  if (settings.groupingAuto) {
    const maxLen = Math.max(0.05, settings.maxGroupEdgeM || 0);
    for (const edge of gabrielEdges) {
      if (edge.lengthM <= maxLen + 1e-6) {
        if (!separatedPairs.has(canonicalPairKey(edge.fromId, edge.toId))) {
          adj.get(edge.fromId)?.add(edge.toId);
          adj.get(edge.toId)?.add(edge.fromId);
          activeEdges.push(edge);
        }
      }
    }
  }

  // Union-find style edge addition for manual groups (respecting explicit separation conflicts)
  for (let gIdx = 0; gIdx < (settings.manualGroups || []).length; gIdx++) {
    const grp = settings.manualGroups[gIdx].filter((id) => byId.has(id));
    if (grp.length < 2) continue;

    // Warn if manual group is not connected through Gabriel graph
    const subVisited = new Set<string>([grp[0]]);
    const queue = [grp[0]];
    const grpSet = new Set(grp);
    while (queue.length > 0) {
      const curr = queue.shift()!;
      for (const nxt of grp) {
        if (!subVisited.has(nxt) && grpSet.has(nxt) && gabrielPairSet.has(canonicalPairKey(curr, nxt))) {
          subVisited.add(nxt);
          queue.push(nxt);
        }
      }
    }
    if (subVisited.size < grpSet.size) {
      warnings.push(
        `Manual group #${gIdx + 1} (${grp.join(', ')}) spans points not connected on the Gabriel graph.`
      );
    }

    for (let i = 0; i < grp.length - 1; i++) {
      const a = grp[i];
      const b = grp[i + 1];
      const key = canonicalPairKey(a, b);
      if (separatedPairs.has(key)) {
        warnings.push(`Conflict: "${a}" and "${b}" appear in both manualGroups and separatedGroups.`);
        continue;
      }
      adj.get(a)?.add(b);
      adj.get(b)?.add(a);
    }
  }

  // Extract connected components deterministically
  const visited = new Set<string>();
  const groups: PileGroupCluster[] = [];

  for (const p of [...points].sort((a, b) => a.id.localeCompare(b.id))) {
    if (visited.has(p.id)) continue;
    const comp: string[] = [];
    const stack = [p.id];
    visited.add(p.id);
    while (stack.length > 0) {
      const cur = stack.pop()!;
      comp.push(cur);
      for (const nxt of adj.get(cur) || []) {
        if (!visited.has(nxt)) {
          visited.add(nxt);
          stack.push(nxt);
        }
      }
    }
    comp.sort();
    const members = comp.map((id) => byId.get(id)!);
    const centroidX = safeDiv(members.reduce((s, m) => s + m.x_m, 0), members.length);
    const centroidZ = safeDiv(members.reduce((s, m) => s + m.z_m, 0), members.length);
    groups.push({
      groupKey: comp.join('|'),
      loadPointIds: comp,
      centroidX,
      centroidZ,
    });
  }

  return { groups, gabrielEdges, activeEdges, warnings };
}

// ---------------------------------------------------------------------------
// 6. Pile-Group Patterns (N = 1..20), Rigid Cap Analysis & IS 456 Cap Design
// ---------------------------------------------------------------------------

function rectGrid(cols: number, rows: number): [number, number][] {
  const pts: [number, number][] = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      pts.push([c - (cols - 1) * 0.5, r - (rows - 1) * 0.5]);
    }
  }
  return pts;
}

function staggeredRows(counts: number[]): [number, number][] {
  const pts: [number, number][] = [];
  const dy = Math.sqrt(3) * 0.5;
  const totalH = (counts.length - 1) * dy;
  for (let r = 0; r < counts.length; r++) {
    const cnt = counts[r];
    const z = r * dy - totalH * 0.5;
    for (let c = 0; c < cnt; c++) {
      pts.push([c - (cnt - 1) * 0.5, z]);
    }
  }
  return pts;
}

function hexConcentricPattern(rings: number): [number, number][] {
  // Produces 1 (rings=0), 7 (rings=1), 19 (rings=2) exact unit-spacing hex points
  const pts: [number, number][] = [];
  const dy = Math.sqrt(3) * 0.5;
  for (let q = -rings; q <= rings; q++) {
    const rMin = Math.max(-rings, -q - rings);
    const rMax = Math.min(rings, -q + rings);
    for (let r = rMin; r <= rMax; r++) {
      pts.push([q + r * 0.5, r * dy]);
    }
  }
  return pts;
}

function rawNormalizedPattern(pileCount: number): [number, number][] {
  const n = clamp(Math.round(pileCount), 1, 25);
  switch (n) {
    case 1:
      return [[0, 0]];
    case 2:
      return [[-0.5, 0], [0.5, 0]];
    case 3: {
      // Equilateral triangle of exact side length 1.0 centered at (0,0)
      const R = 1 / Math.sqrt(3);
      return [
        [0, R],
        [-0.5, -R * 0.5],
        [0.5, -R * 0.5],
      ];
    }
    case 4:
      return rectGrid(2, 2);
    case 5:
      // 4 outer + 1 center (quincunx with min c/c = 1.0)
      return [[0, 0], [-1, 0], [1, 0], [0, -1], [0, 1]];
    case 6:
      return rectGrid(3, 2);
    case 7:
      return hexConcentricPattern(1);
    case 8:
      // 3x3 ring without center
      return rectGrid(3, 3).filter(([x, z]) => Math.abs(x) > 1e-6 || Math.abs(z) > 1e-6);
    case 9:
      return rectGrid(3, 3);
    case 10:
      return staggeredRows([3, 4, 3]);
    case 11:
      return staggeredRows([4, 3, 4]);
    case 12:
      return rectGrid(4, 3);
    case 13:
      return staggeredRows([4, 5, 4]);
    case 14:
      return staggeredRows([4, 3, 4, 3]);
    case 15:
      return rectGrid(5, 3);
    case 16:
      return rectGrid(4, 4);
    case 17:
      return staggeredRows([3, 4, 3, 4, 3]);
    case 18:
      return staggeredRows([4, 5, 4, 5]);
    case 19:
      return hexConcentricPattern(2);
    case 20:
      return rectGrid(5, 4);
    case 21:
      return staggeredRows([4, 5, 3, 5, 4]);
    case 22:
      return staggeredRows([5, 6, 6, 5]);
    case 23:
      return staggeredRows([5, 4, 5, 4, 5]);
    case 24:
      return rectGrid(6, 4);
    case 25:
    default:
      return rectGrid(5, 5);
  }
}

/**
 * Generates centered, rotated pile coordinates for N = 1..20 piles at exact minimum c/c spacingM.
 */
export function generatePileCapPattern(
  pileCount: number,
  centerX: number,
  centerZ: number,
  spacingM: number,
  principalAngleRad = 0,
  quarterTurns = 0
): PilePatternCoord[] {
  const s = Math.max(0.25, spacingM);
  const raw = rawNormalizedPattern(pileCount);
  const mx = safeDiv(raw.reduce((acc, p) => acc + p[0], 0), raw.length);
  const mz = safeDiv(raw.reduce((acc, p) => acc + p[1], 0), raw.length);

  const turns = ((Math.round(quarterTurns) % 4) + 4) % 4;
  const theta = principalAngleRad + turns * (Math.PI / 2);
  const cosT = Math.cos(theta);
  const sinT = Math.sin(theta);

  return raw.map(([rx, rz], index) => {
    const ux = (rx - mx) * s;
    const uz = (rz - mz) * s;
    const localX = ux * cosT - uz * sinT;
    const localZ = ux * sinT + uz * cosT;
    return {
      index,
      localX,
      localZ,
      x_m: centerX + localX,
      z_m: centerZ + localZ,
    };
  });
}

function estimateRequiredSpacingFactor(
  opt: PileOption,
  cap: SinglePileCapacityResult,
  requestedFactor: number
): number {
  const baseMin =
    opt.pileType === 'UnderReamed'
      ? 2.0 * safeDiv(cap.bulbDiaMm ?? opt.sizeMm * 2.5, opt.sizeMm, 2.5)
      : cap.isRockSocketed
      ? 2.5
      : 3.0;
  return Math.max(baseMin, requestedFactor);
}

function estimateConverseLabarreEta(pileCount: number, diameterM: number, spacingM: number): number {
  if (pileCount <= 1) return 1.0;
  const m = Math.ceil(Math.sqrt(pileCount));
  const n = Math.max(1, Math.ceil(pileCount / m));
  const thetaDeg = (Math.atan(safeDiv(diameterM, Math.max(0.1, spacingM))) * 180) / Math.PI;
  const eta = 1 - (thetaDeg * ((n - 1) * m + (m - 1) * n)) / (90 * m * n);
  return clamp(eta, 0.55, 1.0);
}

function pickCapBarAndSpacing(astReqMm2PerM: number, preferredDiaMm = 16): { diaMm: number; spacingMm: number } {
  const dias = Array.from(new Set([preferredDiaMm, 12, 16, 20, 25, 28, 32])).sort((a, b) => a - b);
  const ordered = Array.from(new Set([preferredDiaMm, ...dias.filter((d) => d >= preferredDiaMm), ...dias]));
  for (const d of ordered) {
    if (d < Math.min(preferredDiaMm, 12)) continue;
    const barArea = (Math.PI * d * d) / 4;
    const rawSpacing = safeDiv(barArea * 1000, Math.max(1, astReqMm2PerM), 300);
    if (rawSpacing >= 100 || d === 32) {
      return {
        diaMm: d,
        spacingMm: clamp(roundDownTo(rawSpacing, 25), 75, 300),
      };
    }
  }
  return { diaMm: 32, spacingMm: 75 };
}

function computeFlexuralAstMm2PerM(muKNmPerM: number, fck: number, fy: number, dEffMm: number, Dmm: number): {
  ast: number;
  astMin: number;
  momentExceeded: boolean;
} {
  const b = 1000;
  const minRatio = fy <= 250 ? 0.0015 : 0.0012;
  const astMin = minRatio * b * Dmm;
  const xuMaxOverD = fy <= 250 ? 0.53 : fy <= 415 ? 0.48 : fy <= 500 ? 0.46 : 0.44;
  const ruLim = 0.3616 * xuMaxOverD * (1 - 0.416 * xuMaxOverD);
  const muLim = ruLim * fck * b * dEffMm * dEffMm * 1e-6;
  const disc = 1 - safeDiv(4.6 * Math.max(0, muKNmPerM) * 1e6, fck * b * dEffMm * dEffMm, 0);

  if (muKNmPerM <= muLim && disc > 0) {
    const astCalc = safeDiv(0.5 * fck * b * dEffMm, fy) * (1 - Math.sqrt(disc));
    return { ast: Math.max(astMin, astCalc), astMin, momentExceeded: false };
  }
  const astFallback = safeDiv(Math.max(0, muKNmPerM) * 1e6, 0.87 * fy * 0.8 * dEffMm, astMin);
  return { ast: Math.max(astMin, astFallback), astMin, momentExceeded: true };
}

function computePrincipalAngleRad(members: PileLoadPoint[], cx: number, cz: number): number {
  if (members.length < 2) return 0;
  let ixx = 0;
  let izz = 0;
  let ixz = 0;
  for (const m of members) {
    const dx = m.x_m - cx;
    const dz = m.z_m - cz;
    ixx += dz * dz;
    izz += dx * dx;
    ixz += dx * dz;
  }
  if (Math.abs(izz - ixx) < 1e-9 && Math.abs(ixz) < 1e-9) return 0;
  return 0.5 * Math.atan2(2 * ixz, izz - ixx);
}

/**
 * Evaluates a single pile-cap proposal against IS 2911:2010 geotechnical/lateral/group limits,
 * IS 456:2000 pile-cap flexure/one-way shear/punching shear, and Indian DSR-aligned BOQ cost.
 */
export function evaluatePileCapGroup(
  proposal: PileCapProposal,
  members: PileLoadPoint[],
  boreholes: Borehole[],
  settings: PileSettings,
  optInput?: PileOption
): EvaluatedPileCapGroup {
  // User manual cap depth takes 1st priority: evaluate strictly without auto-bumping!
  if (proposal.manualCapDepthMm !== undefined && proposal.manualCapDepthMm > 0) {
    return evaluatePileCapGroupAtDepth(
      proposal,
      members,
      boreholes,
      settings,
      optInput,
      Math.max(300, Math.round(proposal.manualCapDepthMm))
    );
  }
  const startCapDepthMm = Math.max(
    Math.max(300, roundUpTo((optInput?.sizeMm ?? proposal.sizeMm) * 1.1 + 150, 50)),
    450
  );
  let lastEval: EvaluatedPileCapGroup | null = null;
  // Auto-deepen pile cap when structural shear/punching/flexure governs (IS 456 Cl. 31.6 / 34.2.4)
  for (let depthMm = startCapDepthMm; depthMm <= 4000; depthMm += 100) {
    const ev = evaluatePileCapGroupAtDepth(proposal, members, boreholes, settings, optInput, depthMm);
    lastEval = ev;
    const hardGeoFail =
      ev.maxCompUtilization > 1.0 + 1e-6 ||
      ev.maxLatUtilization > 1.0 + 1e-6 ||
      ev.maxTensUtilization > 1.35;
    if (hardGeoFail) {
      return ev; // Deepening cap adds self-weight and cannot fix pile compression/lateral geotechnical capacity
    }
    const capStructuralFail = ev.checks.some(
      (c) =>
        c.status === 'FAIL' &&
        (c.label.includes('Punching') || c.label.includes('One-Way Shear') || c.label.includes('Flexure'))
    ) || ev.warnings.some((w) => w.includes('Mu > Mu,lim'));
    if (!capStructuralFail && ev.maxTensUtilization <= 1.0 + 1e-6) {
      return ev;
    }
  }
  return lastEval!;
}

function evaluatePileCapGroupAtDepth(
  proposal: PileCapProposal,
  members: PileLoadPoint[],
  boreholes: Borehole[],
  settings: PileSettings,
  optInput: PileOption | undefined,
  forcedCapDepthMm: number
): EvaluatedPileCapGroup {
  const warnings: string[] = [];
  const checks: PileCapCheckItem[] = [];
  const fckCap = Math.max(20, proposal.capConcreteGradeOverride ?? settings.capConcreteGrade ?? 30);
  const fy = Math.max(250, settings.steelGrade || 500);

  const option: PileOption = optInput ?? {
    id: `${proposal.pileType}_${proposal.sizeMm}_${proposal.tipDepthM}`,
    pileType: proposal.pileType,
    shape: proposal.shape,
    sizeMm: proposal.sizeMm,
    bulbDiaMm: proposal.pileType === 'UnderReamed' ? Math.round(proposal.sizeMm * 2.5) : undefined,
    fckMPa: Math.max(25, fckCap),
    fyMPa: fy,
    coverMm: 50,
    tipDepthM: proposal.tipDepthM,
    costPerM3Concrete: getDefaultConcreteRateINR(Math.max(25, fckCap)),
    drillingCostPerM: getDefaultDrillingRateINR(proposal.pileType, proposal.sizeMm),
    steelRatePerKg: 72,
  };

  const countMembers = Math.max(1, members.length);
  const centroidX = safeDiv(members.reduce((s, m) => s + m.x_m, 0), countMembers);
  const centroidZ = safeDiv(members.reduce((s, m) => s + m.z_m, 0), countMembers);
  const principalAngleRad = computePrincipalAngleRad(members, centroidX, centroidZ);

  // Union of selected boreholes across all member load points (or explicit manual override)
  let selectedBoreholes: Borehole[] = [];
  if (proposal.manualBoreholeIds && proposal.manualBoreholeIds.length > 0) {
    const res = selectBoreholesForPoint({ x_m: centroidX, z_m: centroidZ }, boreholes, settings, proposal.manualBoreholeIds);
    selectedBoreholes = res.boreholes;
    warnings.push(...res.warnings);
  } else {
    const bhMap = new Map<string, Borehole>();
    for (const m of members) {
      const res = selectBoreholesForPoint(m, boreholes, settings);
      for (const bh of res.boreholes) bhMap.set(bh.id, bh);
      warnings.push(...res.warnings);
    }
    selectedBoreholes = [...bhMap.values()];
  }

  // Evaluate single-pile capacity on every selected borehole; governing = minimum compression capacity
  const boreholeCapacities: SinglePileCapacityResult[] =
    selectedBoreholes.length > 0
      ? selectedBoreholes.map((bh) => computeIS2911SinglePileCapacity(bh, option, settings))
      : [
          computeIS2911SinglePileCapacity(
            {
              id: 'FALLBACK',
              name: 'Default Soil',
              x_m: centroidX,
              z_m: centroidZ,
              groundLevelM: 0,
              gwtDepthM: 3,
              layers: [
                {
                  id: 'fb-l1',
                  name: 'Assumed Stiff Clay',
                  soilType: 'Clay',
                  topDepthM: 0,
                  bottomDepthM: Math.max(20, option.tipDepthM + 5),
                  gamma_kNm3: 18.5,
                  c_kPa: 50,
                  phiDeg: 0,
                  sptN: 12,
                },
              ],
            },
            option,
            settings
          ),
        ];

  const governingComp = boreholeCapacities.reduce((min, cur) =>
    cur.allowableCompressionKN < min.allowableCompressionKN ? cur : min
  );
  const governingTens = boreholeCapacities.reduce((min, cur) =>
    cur.allowableTensionKN < min.allowableTensionKN ? cur : min
  );
  const governingLat = boreholeCapacities.reduce((min, cur) =>
    cur.allowableLateralKN < min.allowableLateralKN ? cur : min
  );

  // Merge governing minima cleanly
  const governingCapacity: SinglePileCapacityResult = {
    ...governingComp,
    allowableTensionKN: governingTens.allowableTensionKN,
    geoSafeTensionKN: governingTens.geoSafeTensionKN,
    allowableLateralKN: governingLat.allowableLateralKN,
    geoAllowableLateralKN: governingLat.geoAllowableLateralKN,
  };
  warnings.push(...governingComp.warnings);

  const D = Math.max(0.2, option.sizeMm / 1000);
  const requiredSpacingFactor = estimateRequiredSpacingFactor(option, governingCapacity, 2.5);
  const appliedSpacingFactor = Math.max(2.0, proposal.spacingFactor || settings.spacingFactor || 3.0);
  const spacingM = appliedSpacingFactor * D;
  const requiredMinSpacingM = requiredSpacingFactor * D;

  const isManualPiles = Boolean(proposal.manualPileCoords && proposal.manualPileCoords.length > 0);
  const groupOriginX = isManualPiles
    ? proposal.manualPileCoords!.reduce((s, pt) => s + pt.x_m, 0) / proposal.manualPileCoords!.length
    : centroidX;
  const groupOriginZ = isManualPiles
    ? proposal.manualPileCoords!.reduce((s, pt) => s + pt.z_m, 0) / proposal.manualPileCoords!.length
    : centroidZ;
  const pileCoords: PilePatternCoord[] = isManualPiles
    ? proposal.manualPileCoords!.map((pt, index) => ({
        index,
        localX: pt.x_m - groupOriginX,
        localZ: pt.z_m - groupOriginZ,
        x_m: pt.x_m,
        z_m: pt.z_m,
      }))
    : generatePileCapPattern(
        proposal.pileCount,
        centroidX,
        centroidZ,
        spacingM,
        principalAngleRad,
        proposal.quarterTurns
      );
  const N = pileCoords.length;

  // Actual minimum center-to-center spacing
  let actualMinSpacingM = Number.POSITIVE_INFINITY;
  for (let i = 0; i < N; i++) {
    for (let j = i + 1; j < N; j++) {
      const dist = Math.hypot(pileCoords[i].x_m - pileCoords[j].x_m, pileCoords[i].z_m - pileCoords[j].z_m);
      if (dist < actualMinSpacingM) actualMinSpacingM = dist;
    }
  }
  if (!Number.isFinite(actualMinSpacingM)) actualMinSpacingM = spacingM;

  // Cap plan geometry & minimum depth (IS 456 Cl. 34.1.2 & pile embedment)
  const pileEmbedmentMm = 100;
  const capDepthMm = Math.max(300, forcedCapDepthMm);
  const dEffMm = Math.max(150, capDepthMm - pileEmbedmentMm - 25);
  const edgeFromCenterM = Math.max(0.5 * D + 0.15, D);

  let minPX = pileCoords[0].localX;
  let maxPX = pileCoords[0].localX;
  let minPZ = pileCoords[0].localZ;
  let maxPZ = pileCoords[0].localZ;
  for (const pc of pileCoords) {
    if (pc.localX < minPX) minPX = pc.localX;
    if (pc.localX > maxPX) maxPX = pc.localX;
    if (pc.localZ < minPZ) minPZ = pc.localZ;
    if (pc.localZ > maxPZ) maxPZ = pc.localZ;
  }

  const autoCapLengthX_m = roundUpTo(maxPX - minPX + 2 * edgeFromCenterM, 0.05);
  const autoCapWidthZ_m = roundUpTo(maxPZ - minPZ + 2 * edgeFromCenterM, 0.05);
  const capLengthX_m =
    proposal.manualCapLengthX_m !== undefined && proposal.manualCapLengthX_m > 0
      ? proposal.manualCapLengthX_m
      : autoCapLengthX_m;
  const capWidthZ_m =
    proposal.manualCapWidthZ_m !== undefined && proposal.manualCapWidthZ_m > 0
      ? proposal.manualCapWidthZ_m
      : autoCapWidthZ_m;
  const capSelfWeightKN = capLengthX_m * capWidthZ_m * (capDepthMm / 1000) * GAMMA_CONCRETE;
  const clearEdgeX_m = Math.min(capLengthX_m * 0.5 - maxPX, capLengthX_m * 0.5 + minPX) - 0.5 * D;
  const clearEdgeZ_m = Math.min(capWidthZ_m * 0.5 - maxPZ, capWidthZ_m * 0.5 + minPZ) - 0.5 * D;
  const clearEdgeDistanceMm = Math.min(clearEdgeX_m, clearEdgeZ_m) * 1000;

  // Combined forces about group centroid (including cap embedment shear moments + self-weight)
  const totalCompMembers = members.reduce((s, m) => s + Math.max(0, m.compressionKN), 0);
  const totalTensionKN = members.reduce((s, m) => s + Math.max(0, m.tensionKN), 0);
  const totalShearXKN = members.reduce((s, m) => s + m.shearXKN, 0);
  const totalShearZKN = members.reduce((s, m) => s + m.shearZKN, 0);
  const totalCompressionKN = totalCompMembers + capSelfWeightKN;
  const shearArmM = capDepthMm / 1000;

  // Convert support reactions ON the structure (r.fx, r.fz, r.mx, r.mz) to overturning
  // moments on the pile cap about its centroid at depth shearArmM below the column base.
  // Sign convention for pile axial distribution q_i = P/N + betaX*dx + betaZ*dz:
  //   +totalMomentZKNm compresses +X piles; +totalMomentXKNm compresses +Z piles.
  //   Column-on-cap shear is (-r.fx, -r.fz), moment is (+r.mz about Z, -r.mx about X):
  //     +X wind -> r.fx < 0, r.mz > 0 -> totalMomentZKNm = r.mz - r.fx*h > 0 (+X leeward comp)
  //     +Z wind -> r.fz < 0, r.mx < 0 -> totalMomentXKNm = -r.mx - r.fz*h > 0 (+Z leeward comp)
  let totalMomentXKNm = -totalShearZKN * shearArmM;
  let totalMomentZKNm = -totalShearXKN * shearArmM;
  let torsionKNm = 0;

  for (const m of members) {
    const dx = m.x_m - groupOriginX;
    const dz = m.z_m - groupOriginZ;
    const pDown = Math.max(0, m.compressionKN);
    totalMomentXKNm += -m.momentXKNm + dz * pDown;
    totalMomentZKNm += m.momentZKNm + dx * pDown;
    torsionKNm += dx * m.shearZKN - dz * m.shearXKN;
  }

  // Group efficiency (Converse-Labarre) & cohesive block failure check (IS 2911 Cl. 6.6)
  const converseLabarreEta = estimateConverseLabarreEta(N, D, actualMinSpacingM);
  const groupEfficiency = governingCapacity.isRockSocketed ? 1.0 : converseLabarreEta;
  const effAllowableCompKN = governingCapacity.allowableCompressionKN * groupEfficiency;
  const effAllowableTensKN = governingCapacity.allowableTensionKN * groupEfficiency;
  const effAllowableLatKN = governingCapacity.allowableLateralKN;

  // Block failure capacity for cohesive groups
  let blockCapacityKN: number | null = null;
  let blockSafeCapacityKN: number | null = null;
  if (N >= 2 && isCohesiveSoil(governingCapacity.tipSoilType)) {
    const bg = maxPX - minPX + D;
    const lg = maxPZ - minPZ + D;
    const pg = 2 * (bg + lg);
    const ag = bg * lg;
    const govBh = selectedBoreholes.find((b) => b.id === governingCapacity.boreholeId);
    const layers = govBh ? sortLayers(govBh.layers) : [];
    const tipL = findLayerAtDepth(layers, option.tipDepthM);
    const cp = effectiveCohesionKPa(tipL);
    let sumCuDz = 0;
    for (const lc of governingCapacity.layerBreakdown) {
      if (isCohesiveSoil(lc.soilType) && !lc.isNegativeSkinFriction) {
        const lObj = layers.find((ly) => ly.id === lc.layerId);
        sumCuDz += (lObj ? effectiveCohesionKPa(lObj) : cp) * lc.thicknessM;
      }
    }
    blockCapacityKN = 9 * cp * ag + pg * sumCuDz;
    blockSafeCapacityKN = Math.max(
      0,
      blockCapacityKN / Math.max(1.5, settings.fosCompression || 2.5) -
        N * governingCapacity.negativeSkinFrictionKN
    );
  }

  // Rigid cap coupled biaxial load distribution (includes product of inertia Ixz = Σ xi·zi for rotated caps!)
  const sumDx2 = pileCoords.reduce((s, p) => s + p.localX * p.localX, 0);
  const sumDz2 = pileCoords.reduce((s, p) => s + p.localZ * p.localZ, 0);
  const sumDxDz = pileCoords.reduce((s, p) => s + p.localX * p.localZ, 0);
  const sumR2 = sumDx2 + sumDz2;
  const detI = sumDx2 * sumDz2 - sumDxDz * sumDxDz;
  let betaX = 0;
  let betaZ = 0;
  if (detI > 1e-9) {
    betaX = (totalMomentZKNm * sumDz2 - totalMomentXKNm * sumDxDz) / detI;
    betaZ = (totalMomentXKNm * sumDx2 - totalMomentZKNm * sumDxDz) / detI;
  } else if (sumDx2 > 1e-9) {
    betaX = totalMomentZKNm / sumDx2;
  } else if (sumDz2 > 1e-9) {
    betaZ = totalMomentXKNm / sumDz2;
  }

  const avgShearX = safeDiv(totalShearXKN, N);
  const avgShearZ = safeDiv(totalShearZKN, N);

  const piles: EvaluatedPile[] = [];
  let maxCompUtilization = 0;
  let maxTensUtilization = 0;
  let maxLatUtilization = 0;

  for (const pc of pileCoords) {
    const mzTerm = betaX * pc.localX;
    const mxTerm = betaZ * pc.localZ;

    // Gravity/max compression load case
    const pGravity = totalCompressionKN / N + mzTerm + mxTerm;
    const compDemand = Math.max(0, pGravity);

    // Uplift / tension case (moment reversal can induce tension even under net compression)
    let tensDemand = Math.max(0, -pGravity);
    if (settings.includeTension && totalTensionKN > 0) {
      const netUplift = totalTensionKN - capSelfWeightKN;
      const pUplift = Math.max(0, netUplift) / N + Math.abs(mzTerm) + Math.abs(mxTerm);
      if (pUplift > tensDemand) tensDemand = pUplift;
    }

    // Lateral shear + torsional component
    const tVx = sumR2 > 1e-9 ? (-torsionKNm * pc.localZ) / sumR2 : 0;
    const tVz = sumR2 > 1e-9 ? (torsionKNm * pc.localX) / sumR2 : 0;
    const latDemand = Math.hypot(avgShearX + tVx, avgShearZ + tVz);

    const compUtil = safeDiv(compDemand, Math.max(1e-6, effAllowableCompKN), compDemand > 0 ? 99 : 0);
    const tensUtil = settings.includeTension
      ? safeDiv(tensDemand, Math.max(1e-6, effAllowableTensKN), tensDemand > 0 ? 99 : 0)
      : 0;
    const latUtil = safeDiv(latDemand, Math.max(1e-6, effAllowableLatKN), latDemand > 0 ? 99 : 0);

    maxCompUtilization = Math.max(maxCompUtilization, compUtil);
    maxTensUtilization = Math.max(maxTensUtilization, tensUtil);
    maxLatUtilization = Math.max(maxLatUtilization, latUtil);

    const pWorst = Math.max(compUtil, tensUtil, latUtil);
    const pStatus: CheckStatus = pWorst <= 1.0 ? 'PASS' : 'FAIL';

    piles.push({
      locationId: `${proposal.id}_P${pc.index + 1}`,
      index: pc.index,
      groupKey: proposal.groupKey,
      capId: proposal.id,
      x_m: pc.x_m,
      z_m: pc.z_m,
      dx_m: pc.localX,
      dz_m: pc.localZ,
      compressionDemandKN: compDemand,
      tensionDemandKN: tensDemand,
      lateralDemandKN: latDemand,
      compUtilization: compUtil,
      tensUtilization: tensUtil,
      latUtilization: latUtil,
      status: pStatus,
    });
  }

  // Structural Pile-Cap Design (IS 456 Cl. 34.1.2, 34.2, 31.6)
  // Free-body cuts at each column's actual faces (multi-column exact equilibrium + partial pile overlap)
  const dEffM = dEffMm / 1000;
  const halfCapX = capLengthX_m * 0.5;
  const halfCapZ = capWidthZ_m * 0.5;
  const pileForceFracOnSide = (center: number, cut: number, dir: 1 | -1): number => {
    const dSigned = (center - cut) * dir; // positive when pile center is on side `dir`
    const r = 0.5 * D;
    if (dSigned >= r) return 1;
    if (dSigned <= -r) return 0;
    if (option.shape === 'Round') {
      const dist = -dSigned; // positive when less than half inside
      const clampedD = clamp(dist / r, -1, 1);
      const areaFrac = (Math.acos(clampedD) - clampedD * Math.sqrt(Math.max(0, 1 - clampedD * clampedD))) / Math.PI;
      return clamp(areaFrac, 0, 1);
    }
    return clamp((dSigned + r) / D, 0, 1);
  };
  const colOverlapOnSide = (center: number, width: number, cut: number, dir: 1 | -1): { frac: number; arm: number } => {
    const lo = center - 0.5 * width;
    const hi = center + 0.5 * width;
    const sLo = dir === 1 ? Math.max(lo, cut) : lo;
    const sHi = dir === 1 ? hi : Math.min(hi, cut);
    if (sHi <= sLo + 1e-9) return { frac: 0, arm: 0 };
    const frac = (sHi - sLo) / Math.max(1e-6, width);
    const mid = 0.5 * (sLo + sHi);
    return { frac, arm: Math.abs(mid - cut) };
  };

  const isMultiCol = members.length > 1;
  const colEntries = members.length > 0
    ? members.map((m) => ({
        colDx: m.x_m - groupOriginX,
        colDz: m.z_m - groupOriginZ,
        colB: Math.max(0.2, m.colB_m),
        colH: Math.max(0.2, m.colH_m),
        pu: 1.5 * Math.max(0, m.compressionKN),
        mux: 1.5 * (m.momentXKNm || 0),
        muz: 1.5 * (m.momentZKNm || 0),
        id: m.jointId,
      }))
    : [{ colDx: 0, colDz: 0, colB: 0.3, colH: 0.3, pu: 1.5 * totalCompMembers, mux: 0, muz: 0, id: 'C1' }];

  const evalAxisCuts = (axis: 'X' | 'Z') => {
    const cuts: Array<{ cut: number; dir: 1 | -1 }> = [];
    const sorted = [...colEntries].sort((a, b) => (axis === 'X' ? a.colDx - b.colDx : a.colDz - b.colDz));
    for (const c of sorted) {
      const pos = axis === 'X' ? c.colDx : c.colDz;
      const w = axis === 'X' ? c.colB : c.colH;
      cuts.push({ cut: pos + 0.5 * w, dir: 1 });
      cuts.push({ cut: pos - 0.5 * w, dir: -1 });
    }
    if (isMultiCol) {
      for (let i = 0; i < sorted.length - 1; i++) {
        const p1 = axis === 'X' ? sorted[i].colDx : sorted[i].colDz;
        const p2 = axis === 'X' ? sorted[i + 1].colDx : sorted[i + 1].colDz;
        if (Math.abs(p2 - p1) > 0.05) {
          const mid = 0.5 * (p1 + p2);
          cuts.push({ cut: mid, dir: 1 });
          cuts.push({ cut: mid, dir: -1 });
        }
      }
    }
    let maxM = 0;
    let maxV = 0;
    let govAv = Number.POSITIVE_INFINITY;
    for (const { cut, dir } of cuts) {
      let mNet = 0;
      for (const p of piles) {
        const pCoord = axis === 'X' ? p.dx_m : p.dz_m;
        const dSigned = (pCoord - cut) * dir;
        if (dSigned > 0) {
          const pNet = Math.max(0, p.compressionDemandKN - (isMultiCol ? capSelfWeightKN / N : 0));
          mNet += 1.5 * pNet * dSigned;
        }
      }
      if (isMultiCol) {
        for (const c of colEntries) {
          const ov = colOverlapOnSide(axis === 'X' ? c.colDx : c.colDz, axis === 'X' ? c.colB : c.colH, cut, dir);
          if (ov.frac > 0) mNet -= c.pu * ov.frac * ov.arm;
        }
      }
      maxM = Math.max(maxM, Math.abs(mNet));

      const cutV = cut + dir * dEffM;
      let vNet = 0;
      let minAvCut = Number.POSITIVE_INFINITY;
      for (const p of piles) {
        const pCoord = axis === 'X' ? p.dx_m : p.dz_m;
        const frac = pileForceFracOnSide(pCoord, cutV, dir);
        if (frac > 1e-6) {
          const pNet = Math.max(0, p.compressionDemandKN - (isMultiCol ? capSelfWeightKN / N : 0));
          vNet += 1.5 * pNet * frac;
          const av = (pCoord - cut) * dir;
          if (av > 0.01) minAvCut = Math.min(minAvCut, av);
        }
      }
      if (isMultiCol) {
        for (const c of colEntries) {
          const ov = colOverlapOnSide(axis === 'X' ? c.colDx : c.colDz, axis === 'X' ? c.colB : c.colH, cutV, dir);
          if (ov.frac > 0) vNet -= c.pu * ov.frac;
        }
      }
      if (Math.abs(vNet) > maxV) {
        maxV = Math.abs(vNet);
        govAv = minAvCut;
      }
    }
    return { maxM, maxV, govAv };
  };

  const axisX = evalAxisCuts('X');
  const axisZ = evalAxisCuts('Z');
  const muxPerM = safeDiv(axisX.maxM, Math.max(0.5, capWidthZ_m));
  const muzPerM = safeDiv(axisZ.maxM, Math.max(0.5, capLengthX_m));
  const govVx = axisX.maxV;
  const govVz = axisZ.maxV;
  const govAvMinX = axisX.govAv;
  const govAvMinZ = axisZ.govAv;

  const flexX = computeFlexuralAstMm2PerM(muxPerM, fckCap, fy, dEffMm, capDepthMm);
  const flexZ = computeFlexuralAstMm2PerM(muzPerM, fckCap, fy, dEffMm, capDepthMm);

  const barsX = pickCapBarAndSpacing(flexX.ast, 16);
  const barsZ = pickCapBarAndSpacing(flexZ.ast, 16);

  const astProvX = safeDiv((Math.PI * barsX.diaMm * barsX.diaMm * 0.25) * 1000, barsX.spacingMm);
  const astProvZ = safeDiv((Math.PI * barsZ.diaMm * barsZ.diaMm * 0.25) * 1000, barsZ.spacingMm);
  const rebarDeficitX = astProvX + 1e-3 < flexX.ast;
  const rebarDeficitZ = astProvZ + 1e-3 < flexZ.ast;

  const tauCMax = getIS456TauCMax(fckCap);
  const tauCXBase = getIS456TauC(fckCap, (astProvX / (1000 * dEffMm)) * 100);
  const tauCZBase = getIS456TauC(fckCap, (astProvZ / (1000 * dEffMm)) * 100);

  // IS 456 Cl. 40.3 short-span strut shear enhancement when a_v <= 2d
  const boostX = Number.isFinite(govAvMinX) && govAvMinX > 0.05 && govAvMinX <= 2 * dEffM ? clamp((2 * dEffM) / govAvMinX, 1.0, 2.5) : 1.0;
  const boostZ = Number.isFinite(govAvMinZ) && govAvMinZ > 0.05 && govAvMinZ <= 2 * dEffM ? clamp((2 * dEffM) / govAvMinZ, 1.0, 2.5) : 1.0;
  const oneWayShearLimitX_MPa = Math.min(tauCMax, tauCXBase * boostX);
  const oneWayShearLimitZ_MPa = Math.min(tauCMax, tauCZBase * boostZ);

  const oneWayShearX_MPa = safeDiv(govVx * 1000, capWidthZ_m * 1000 * dEffMm);
  const oneWayShearZ_MPa = safeDiv(govVz * 1000, capLengthX_m * 1000 * dEffMm);

  // Punching shear at d/2 around ALL columns (IS 456 Cl. 31.6.3, edge-clipped + moment transfer)
  let colPunchingStress_MPa = 0;
  let colPunchingLimit_MPa = 0.25 * Math.sqrt(fckCap);
  let worstColPunchRatio = -1;
  for (const c of colEntries) {
    const betaC = safeDiv(Math.min(c.colB, c.colH), Math.max(c.colB, c.colH), 1);
    const ks = Math.min(1.0, 0.5 + betaC);
    const limMPa = ks * 0.25 * Math.sqrt(fckCap);
    const critColB = c.colB + dEffM;
    const critColH = c.colH + dEffM;
    const xLoRaw = c.colDx - critColB * 0.5;
    const xHiRaw = c.colDx + critColB * 0.5;
    const zLoRaw = c.colDz - critColH * 0.5;
    const zHiRaw = c.colDz + critColH * 0.5;
    const xLo = Math.max(-halfCapX, xLoRaw);
    const xHi = Math.min(halfCapX, xHiRaw);
    const zLo = Math.max(-halfCapZ, zLoRaw);
    const zHi = Math.min(halfCapZ, zHiRaw);
    const effPerimM =
      (xHiRaw <= halfCapX + 1e-6 ? Math.max(0, zHi - zLo) : 0) +
      (xLoRaw >= -halfCapX - 1e-6 ? Math.max(0, zHi - zLo) : 0) +
      (zHiRaw <= halfCapZ + 1e-6 ? Math.max(0, xHi - xLo) : 0) +
      (zLoRaw >= -halfCapZ - 1e-6 ? Math.max(0, xHi - xLo) : 0);
    const colPerimMm = Math.max(200, (effPerimM > 0.05 ? effPerimM : 2 * (critColB + critColH)) * 1000);
    const pilesInsideCol = piles.reduce((s, p) => {
      const fx = pileForceFracOnSide(p.dx_m, xLo, 1) * pileForceFracOnSide(p.dx_m, xHi, -1);
      const fz = pileForceFracOnSide(p.dz_m, zLo, 1) * pileForceFracOnSide(p.dz_m, zHi, -1);
      return s + 1.5 * Math.max(0, p.compressionDemandKN) * fx * fz;
    }, 0);
    const colPunchForceKN = Math.max(0, c.pu - pilesInsideCol);
    const b1_mm = Math.max(100, (xHi - xLo) * 1000);
    const b2_mm = Math.max(100, (zHi - zLo) * 1000);
    const gammaVx = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b1_mm / b2_mm));
    const gammaVz = 1 - 1 / (1 + (2 / 3) * Math.sqrt(b2_mm / b1_mm));
    const Jcx = (dEffMm * Math.pow(b1_mm, 3)) / 6 + (b1_mm * Math.pow(dEffMm, 3)) / 6 + (dEffMm * b2_mm * Math.pow(b1_mm, 2)) / 2;
    const Jcz = (dEffMm * Math.pow(b2_mm, 3)) / 6 + (b2_mm * Math.pow(dEffMm, 3)) / 6 + (dEffMm * b1_mm * Math.pow(b2_mm, 2)) / 2;
    const directStress = safeDiv(colPunchForceKN * 1000, colPerimMm * dEffMm);
    const momStress =
      (gammaVx * Math.abs(c.muz) * 1e6 * (b1_mm * 0.5)) / Math.max(1e-6, Jcx) +
      (gammaVz * Math.abs(c.mux) * 1e6 * (b2_mm * 0.5)) / Math.max(1e-6, Jcz);
    const totStress = directStress + momStress;
    const ratio = safeDiv(totStress, limMPa, 0);
    if (ratio > worstColPunchRatio) {
      worstColPunchRatio = ratio;
      colPunchingStress_MPa = totStress;
      colPunchingLimit_MPa = limMPa;
    }
  }

  // Punching shear at d/2 around ALL piles (edge-clipped; pick worst utilization so corner piles govern on N=5!)
  const pilePunchingLimit_MPa = 0.25 * Math.sqrt(fckCap);
  let pilePunchingStress_MPa = 0;
  if (N > 1) {
    const fullPilePerimM = option.shape === 'Round' ? Math.PI * (D + dEffM) : 4 * (D + dEffM);
    for (const p of piles) {
      const edgeXPos = Math.min(halfCapX, p.dx_m + 0.5 * D + 0.5 * dEffM);
      const edgeXNeg = Math.max(-halfCapX, p.dx_m - 0.5 * D - 0.5 * dEffM);
      const edgeZPos = Math.min(halfCapZ, p.dz_m + 0.5 * D + 0.5 * dEffM);
      const edgeZNeg = Math.max(-halfCapZ, p.dz_m - 0.5 * D - 0.5 * dEffM);
      const trimmedPilePerimM =
        (edgeXPos < halfCapX - 1e-6 ? edgeZPos - edgeZNeg : 0) +
        (edgeXNeg > -halfCapX + 1e-6 ? edgeZPos - edgeZNeg : 0) +
        (edgeZPos < halfCapZ - 1e-6 ? edgeXPos - edgeXNeg : 0) +
        (edgeZNeg > -halfCapZ + 1e-6 ? edgeXPos - edgeXNeg : 0);
      const effPilePerimMm = Math.max(200, Math.min(fullPilePerimM, trimmedPilePerimM > 0 ? trimmedPilePerimM : fullPilePerimM) * 1000);
      const stress = safeDiv(1.5 * Math.max(0, p.compressionDemandKN) * 1000, effPilePerimMm * dEffMm);
      if (stress > pilePunchingStress_MPa) {
        pilePunchingStress_MPa = stress;
      }
    }
  }

  // Cap quantities (concrete, bottom mat, top distribution, side/hanger ties, excavation)
  const capConcreteVolM3 = capLengthX_m * capWidthZ_m * (capDepthMm / 1000);
  const barWtX = (barsX.diaMm * barsX.diaMm) / 162.2;
  const barWtZ = (barsZ.diaMm * barsZ.diaMm) / 162.2;
  const numBarsX = Math.ceil((capWidthZ_m * 1000) / barsX.spacingMm) + 1;
  const numBarsZ = Math.ceil((capLengthX_m * 1000) / barsZ.spacingMm) + 1;
  const lenBarX = Math.max(0.5, capLengthX_m - 0.15 + 0.6); // end anchorage hooks
  const lenBarZ = Math.max(0.5, capWidthZ_m - 0.15 + 0.6);
  const mainMatKg = numBarsX * lenBarX * barWtX + numBarsZ * lenBarZ * barWtZ;
  // Nominal top distribution mat (0.15% / direction simplified ~ 20% of main mat, min 10mm @ 200)
  const topDistSteelKg = Math.max(
    0.2 * mainMatKg,
    ((Math.ceil((capWidthZ_m * 1000) / 200) + 1) * Math.max(0.5, capLengthX_m - 0.15) +
      (Math.ceil((capLengthX_m * 1000) / 200) + 1) * Math.max(0.5, capWidthZ_m - 0.15)) *
      (100 / 162.2)
  );
  // Lateral perimeter ties / side-face hanger reinforcement (SP 34: deeper caps >= 600 mm)
  const tieLayers = capDepthMm >= 600 ? Math.max(2, Math.floor(capDepthMm / 250)) : 2;
  const capPerimM = 2 * (capLengthX_m + capWidthZ_m);
  const hangerSteelKg = tieLayers * capPerimM * ((12 * 12) / 162.2) + (capDepthMm >= 600 ? 0.08 * mainMatKg : 0);
  const capRebarKg = mainMatKg + topDistSteelKg + hangerSteelKg;
  const excavationM3 = (capLengthX_m + 1.0) * (capWidthZ_m + 1.0) * (settings.cutOffLevelM + capDepthMm / 1000);

  const capDesign: PileCapStructuralDesign = {
    capLengthX_m,
    capWidthZ_m,
    capDepthMm,
    effectiveDepthMm: dEffMm,
    pileEmbedmentMm,
    edgeFromCenterM,
    clearEdgeDistanceMm,
    capSelfWeightKN,
    muxKNm: muxPerM,
    muzKNm: muzPerM,
    astX_mm2PerM: flexX.ast,
    astZ_mm2PerM: flexZ.ast,
    astMin_mm2PerM: flexX.astMin,
    barDiaX_mm: barsX.diaMm,
    barSpacingX_mm: barsX.spacingMm,
    barDiaZ_mm: barsZ.diaMm,
    barSpacingZ_mm: barsZ.spacingMm,
    oneWayShearX_MPa,
    oneWayShearZ_MPa,
    oneWayShearLimitX_MPa,
    oneWayShearLimitZ_MPa,
    colPunchingStress_MPa,
    colPunchingLimit_MPa,
    pilePunchingStress_MPa,
    pilePunchingLimit_MPa,
    hangerSteelKg,
    topDistSteelKg,
    concreteVolM3: capConcreteVolM3,
    rebarKg: capRebarKg,
    excavationM3,
  };

  // Pile shaft quantities & INR BOQ cost
  const pileVolSingleM3 =
    governingCapacity.areaM2 * governingCapacity.embeddedLengthM +
    (option.pileType === 'UnderReamed' && governingCapacity.bulbDiaMm
      ? (Math.PI / 12) *
        Math.max(0, Math.pow(governingCapacity.bulbDiaMm / 1000, 2) - D * D) *
        (0.5 * D)
      : 0);
  const pileConcreteVolM3 = N * pileVolSingleM3;
  const minPileSteelPct = option.pileType === 'PrecastSquare' ? 0.8 : 0.4;
  // Longitudinal + spiral links (~1.25 factor for ties/helical reinforcement & laps)
  const pileRebarKg =
    pileConcreteVolM3 * (minPileSteelPct / 100) * STEEL_DENSITY_KG_M3 * 1.25;

  const capConcreteRate = getDefaultConcreteRateINR(fckCap);
  const pileConcreteINR = pileConcreteVolM3 * option.costPerM3Concrete;
  const pileDrillingINR = N * governingCapacity.embeddedLengthM * option.drillingCostPerM;
  const pileRebarINR = pileRebarKg * option.steelRatePerKg;
  const capConcreteINR = capConcreteVolM3 * capConcreteRate;
  const capRebarINR = capRebarKg * option.steelRatePerKg;
  const excavationINR = excavationM3 * EXCAVATION_RATE_INR_M3;
  const totalINR =
    pileConcreteINR + pileDrillingINR + pileRebarINR + capConcreteINR + capRebarINR + excavationINR;

  const cost: PileCapCostBreakdown = {
    pileConcreteINR,
    pileDrillingINR,
    pileRebarINR,
    capConcreteINR,
    capRebarINR,
    excavationINR,
    totalINR,
    pileConcreteVolM3,
    pileRebarKg,
    capConcreteVolM3,
    capRebarKg,
    excavationM3,
  };

  // Populate structured Indian-code checks
  checks.push({
    code: 'IS 2911 Cl. 6.2–6.5',
    label: 'Pile Compression Capacity',
    demand: Math.max(...piles.map((p) => p.compressionDemandKN)),
    capacity: effAllowableCompKN,
    unit: 'kN',
    ratio: maxCompUtilization,
    status: maxCompUtilization <= 1.0 ? 'PASS' : 'FAIL',
    note: `Gov: ${governingCapacity.boreholeName} (${governingCapacity.governingCompressionMode}, η_g=${groupEfficiency.toFixed(2)})`,
  });

  if (settings.includeTension) {
    checks.push({
      code: 'IS 2911 Cl. 6.4',
      label: 'Pile Uplift / Tension Capacity',
      demand: Math.max(...piles.map((p) => p.tensionDemandKN)),
      capacity: effAllowableTensKN,
      unit: 'kN',
      ratio: maxTensUtilization,
      status: maxTensUtilization <= 1.0 ? 'PASS' : 'FAIL',
    });
  }

  checks.push({
    code: 'IS 2911 Annex C',
    label: `Lateral Capacity (${settings.lateralHeadCondition}, δ≤${settings.maxLateralDeflMm}mm)`,
    demand: Math.max(...piles.map((p) => p.lateralDemandKN)),
    capacity: effAllowableLatKN,
    unit: 'kN',
    ratio: maxLatUtilization,
    status: maxLatUtilization <= 1.0 ? 'PASS' : 'FAIL',
  });

  if (blockSafeCapacityKN !== null) {
    const blockRatio = safeDiv(totalCompressionKN, Math.max(1e-6, blockSafeCapacityKN), 99);
    checks.push({
      code: 'IS 2911 Cl. 6.6.2',
      label: 'Cohesive Block Shear Failure',
      demand: totalCompressionKN,
      capacity: blockSafeCapacityKN,
      unit: 'kN',
      ratio: blockRatio,
      status: blockRatio <= 1.0 ? 'PASS' : 'FAIL',
    });
  }

  const spacingRatio = safeDiv(requiredMinSpacingM, actualMinSpacingM, 99);
  checks.push({
    code: 'IS 2911 Cl. 6.6.1',
    label: 'Minimum Pile Spacing',
    demand: requiredMinSpacingM,
    capacity: actualMinSpacingM,
    unit: 'm',
    ratio: spacingRatio,
    status: actualMinSpacingM >= requiredMinSpacingM - 1e-4 ? 'PASS' : 'FAIL',
    note: `Actual ${actualMinSpacingM.toFixed(2)} m vs req ${requiredMinSpacingM.toFixed(2)} m`,
  });

  const minClearEdgeMm = Math.max(150, 0.5 * option.sizeMm);
  checks.push({
    code: 'IS 456 Cl. 34.1.2',
    label: 'Pile Cap Edge Clearance',
    demand: minClearEdgeMm,
    capacity: clearEdgeDistanceMm,
    unit: 'mm',
    ratio: safeDiv(minClearEdgeMm, clearEdgeDistanceMm, 99),
    status: clearEdgeDistanceMm >= minClearEdgeMm - 1 ? 'PASS' : 'FAIL',
  });

  const oneWayRatio = Math.max(
    safeDiv(oneWayShearX_MPa, oneWayShearLimitX_MPa, 0),
    safeDiv(oneWayShearZ_MPa, oneWayShearLimitZ_MPa, 0)
  );
  checks.push({
    code: 'IS 456 Cl. 34.2.4',
    label: 'Cap One-Way Shear (1.0d)',
    demand: Math.max(oneWayShearX_MPa, oneWayShearZ_MPa),
    capacity: Math.min(oneWayShearLimitX_MPa, oneWayShearLimitZ_MPa),
    unit: 'MPa',
    ratio: oneWayRatio,
    status:
      oneWayShearX_MPa <= oneWayShearLimitX_MPa && oneWayShearZ_MPa <= oneWayShearLimitZ_MPa
        ? 'PASS'
        : 'FAIL',
  });

  const colPunchRatio = safeDiv(colPunchingStress_MPa, colPunchingLimit_MPa, 0);
  checks.push({
    code: 'IS 456 Cl. 31.6.3',
    label: 'Column Punching Shear (d/2)',
    demand: colPunchingStress_MPa,
    capacity: colPunchingLimit_MPa,
    unit: 'MPa',
    ratio: colPunchRatio,
    status: colPunchRatio <= 1.0 ? 'PASS' : 'FAIL',
  });

  if (N > 1) {
    const pilePunchRatio = safeDiv(pilePunchingStress_MPa, pilePunchingLimit_MPa, 0);
    checks.push({
      code: 'IS 456 Cl. 31.6.3',
      label: 'Max Corner Pile Punching (d/2)',
      demand: pilePunchingStress_MPa,
      capacity: pilePunchingLimit_MPa,
      unit: 'MPa',
      ratio: pilePunchRatio,
      status: pilePunchRatio <= 1.0 ? 'PASS' : 'FAIL',
    });
  }

  if (rebarDeficitX || rebarDeficitZ) {
    checks.push({
      code: 'IS 456 Cl. 26.5 / 38.1',
      label: 'Cap Flexural Reinforcement Provided >= Required',
      demand: Math.max(rebarDeficitX ? flexX.ast : 0, rebarDeficitZ ? flexZ.ast : 0),
      capacity: Math.min(rebarDeficitX ? astProvX : Infinity, rebarDeficitZ ? astProvZ : Infinity),
      unit: 'mm²/m',
      ratio: Math.max(safeDiv(flexX.ast, Math.max(1, astProvX), 99), safeDiv(flexZ.ast, Math.max(1, astProvZ), 99)),
      status: 'FAIL',
      note: `X: ${astProvX.toFixed(0)}/${flexX.ast.toFixed(0)}, Z: ${astProvZ.toFixed(0)}/${flexZ.ast.toFixed(0)} mm²/m`,
    });
  }

  if (flexX.momentExceeded || flexZ.momentExceeded) {
    warnings.push(
      `Pile cap depth (${capDepthMm} mm) is under-deep for singly reinforced flexure (Mu > Mu,lim); increase cap thickness.`
    );
  }

  const anyFail =
    checks.some((c) => c.status === 'FAIL') ||
    flexX.momentExceeded ||
    flexZ.momentExceeded ||
    rebarDeficitX ||
    rebarDeficitZ;
  const anyWarn = warnings.length > 0 && !anyFail;
  const status: CheckStatus = anyFail ? 'FAIL' : anyWarn ? 'WARN' : 'PASS';

  return {
    proposal: {
      ...proposal,
      spacingFactor: appliedSpacingFactor,
    },
    option,
    members,
    centroidX,
    centroidZ,
    principalAngleRad,
    selectedBoreholes,
    boreholeCapacities,
    governingBoreholeId: governingCapacity.boreholeId,
    governingCapacity,
    status,
    piles,
    totalCompressionKN,
    totalTensionKN,
    totalShearXKN,
    totalShearZKN,
    totalMomentXKNm,
    totalMomentZKNm,
    maxCompUtilization,
    maxTensUtilization,
    maxLatUtilization,
    actualMinSpacingM,
    requiredMinSpacingM,
    converseLabarreEta,
    groupEfficiency,
    blockCapacityKN,
    blockSafeCapacityKN,
    capDesign,
    cost,
    costINR: totalINR,
    checks,
    warnings: [...new Set(warnings)],
  };
}

// ---------------------------------------------------------------------------
// 7. Interactive Two-Phase Smart Pile-Plan Optimizer
// ---------------------------------------------------------------------------

function collectCandidateTipDepths(boreholes: Borehole[], cutOffLevelM: number): number[] {
  const depthSet = new Set<number>();
  const maxBhDepth = boreholes.reduce(
    (mx, bh) => Math.max(mx, ...bh.layers.map((l) => l.bottomDepthM), 15),
    15
  );

  // Standard practical depths in meters
  for (let d = 6; d <= Math.min(36, Math.ceil(maxBhDepth)); d += 3) {
    if (d > cutOffLevelM + 2.0) depthSet.add(Number(d.toFixed(1)));
  }

  // Add rock socket & dense strata targets from borehole logs
  for (const bh of boreholes) {
    for (const l of bh.layers) {
      if (l.soilType === 'WeatheredRock' || l.soilType === 'HardRock') {
        const socket = Math.min(l.bottomDepthM, l.topDepthM + 2.0);
        if (socket > cutOffLevelM + 2.0) depthSet.add(Number(socket.toFixed(1)));
      }
      if ((l.soilType === 'Sand' || l.soilType === 'Gravel') && l.sptN >= 25) {
        const embed = Math.min(l.bottomDepthM, l.topDepthM + 2.5);
        if (embed > cutOffLevelM + 2.0) depthSet.add(Number(embed.toFixed(1)));
      }
    }
  }

  const depths = [...depthSet].sort((a, b) => a - b);
  return depths.length > 0 ? depths : [9, 12, 15, 18];
}

function buildNeighborAdjacency(groups: PileGroupCluster[]): Map<string, Set<string>> {
  const adj = new Map<string, Set<string>>();
  for (const g of groups) adj.set(g.groupKey, new Set<string>());
  if (groups.length < 2) return adj;
  const gEdges = buildGabrielGraph(
    groups.map((g) => ({ id: g.groupKey, x_m: g.centroidX, z_m: g.centroidZ }))
  );
  for (const e of gEdges) {
    adj.get(e.fromId)?.add(e.toId);
    adj.get(e.toId)?.add(e.fromId);
  }
  return adj;
}

function coherenceMetrics(
  evaluated: EvaluatedPileCapGroup[],
  neighborAdj: Map<string, Set<string>>
): {
  distinctSizes: number[];
  distinctTips: number[];
  neighborSizeMismatches: number;
  neighborTipMismatches: number;
  score: number;
} {
  const byKey = new Map(evaluated.map((e) => [e.proposal.groupKey, e]));
  const sizeSet = new Set<number>();
  const tipSet = new Set<number>();
  for (const e of evaluated) {
    sizeSet.add(e.proposal.sizeMm);
    tipSet.add(Number(e.proposal.tipDepthM.toFixed(1)));
  }

  let neighborSizeMismatches = 0;
  let neighborTipMismatches = 0;
  const seen = new Set<string>();
  for (const [k, nbrs] of neighborAdj) {
    const a = byKey.get(k);
    if (!a) continue;
    for (const nk of nbrs) {
      const pk = canonicalPairKey(k, nk);
      if (seen.has(pk)) continue;
      seen.add(pk);
      const b = byKey.get(nk);
      if (!b) continue;
      if (a.proposal.sizeMm !== b.proposal.sizeMm) neighborSizeMismatches++;
      if (Math.abs(a.proposal.tipDepthM - b.proposal.tipDepthM) > 0.15) neighborTipMismatches++;
    }
  }

  const score =
    tipSet.size * 120 + sizeSet.size * 80 + neighborTipMismatches * 25 + neighborSizeMismatches * 15;
  return {
    distinctSizes: [...sizeSet].sort((a, b) => a - b),
    distinctTips: [...tipSet].sort((a, b) => a - b),
    neighborSizeMismatches,
    neighborTipMismatches,
    score,
  };
}

/**
 * Two-phase pile-plan optimizer:
 *   Phase 1: Minimum-cost feasible pile configuration per unlocked group.
 *   Phase 2: Spatial coherence unification across Gabriel-neighbor groups within `costBudgetPct`.
 */
export function optimizePilePlan(
  points: PileLoadPoint[],
  boreholes: Borehole[],
  settings: PileSettings,
  currentProposals?: PileCapProposal[],
  catalog?: PileOption[]
): PilePlanOptimizationResult {
  const { groups, warnings: groupWarnings } = computeEffectiveGroups(points, settings);
  const byId = new Map(points.map((p) => [p.id, p]));
  const lockedMap = new Map<string, PileCapProposal>();
  for (const p of currentProposals || []) {
    if (p.locked) lockedMap.set(p.groupKey, p);
  }

  const baseCatalog = catalog && catalog.length > 0 ? catalog : createDefaultPileCatalog(settings);
  const tipDepths = collectCandidateTipDepths(boreholes, settings.cutOffLevelM);
  const maxPileCounts = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 12, 16, 20, 24, 25];

  const feasiblePool = new Map<string, EvaluatedPileCapGroup[]>();
  const selectedEvaluated = new Map<string, EvaluatedPileCapGroup>();
  const unsolvedGroupKeys: string[] = [];
  const notes: string[] = [...groupWarnings];

  // Phase 1: Evaluate candidate combinations & choose minimum-cost feasible option per unlocked group
  for (let gi = 0; gi < groups.length; gi++) {
    const grp = groups[gi];
    const members = grp.loadPointIds.map((id) => byId.get(id)!).filter(Boolean);
    const locked = lockedMap.get(grp.groupKey);

    if (locked) {
      const ev = evaluatePileCapGroup(locked, members, boreholes, settings);
      selectedEvaluated.set(grp.groupKey, ev);
      feasiblePool.set(grp.groupKey, [ev]);
      if (ev.status === 'FAIL') {
        unsolvedGroupKeys.push(grp.groupKey);
        notes.push(`Locked group ${grp.groupKey} fails checks; unlock or modify manually.`);
      }
      continue;
    }

    const candidates: EvaluatedPileCapGroup[] = [];
    let bestFallback: EvaluatedPileCapGroup | null = null;
    let bestFallbackPenalty = Number.POSITIVE_INFINITY;

    for (const baseOpt of baseCatalog) {
      for (const tipDepthM of tipDepths) {
        const opt: PileOption = {
          ...baseOpt,
          id: `${baseOpt.id}_${tipDepthM}`,
          tipDepthM,
        };
        for (const pileCount of maxPileCounts) {
          // Enforce sensible single-pile group minimums when multi-column group
          if (members.length > 1 && pileCount < 2) continue;

          const proposal: PileCapProposal = {
            id: `PC${gi + 1}`,
            groupKey: grp.groupKey,
            loadPointIds: grp.loadPointIds,
            pileCount,
            quarterTurns: 0,
            sizeMm: opt.sizeMm,
            shape: opt.shape,
            pileType: opt.pileType,
            tipDepthM,
            spacingFactor: settings.spacingFactor,
          };

          const ev = evaluatePileCapGroup(proposal, members, boreholes, settings, opt);
          if (ev.status !== 'FAIL') {
            candidates.push(ev);
          } else {
            const worstRatio = Math.max(
              ev.maxCompUtilization,
              ev.maxTensUtilization,
              ev.maxLatUtilization,
              ...ev.checks.map((c) => c.ratio)
            );
            if (worstRatio < bestFallbackPenalty) {
              bestFallbackPenalty = worstRatio;
              bestFallback = ev;
            }
          }
        }
      }
    }

    candidates.sort((a, b) => a.costINR - b.costINR);
    if (candidates.length === 0) {
      // Escalate concrete grade (M30..M60), spacing factor (for group efficiency), and large-diameter bored piles
      const baseGrade = Math.max(20, settings.capConcreteGrade || 30);
      const gradeEscalations = [30, 35, 40, 45, 50, 60].filter((g) => g > baseGrade);
      const spacingTiers = Array.from(new Set([settings.spacingFactor, 3.5, 4.0].filter((sf) => sf >= settings.spacingFactor)));
      const maxBhDepth = boreholes.reduce(
        (mx, bh) => Math.max(mx, ...bh.layers.map((l) => l.bottomDepthM), 15),
        15
      );
      const escTips = Array.from(new Set([...tipDepths, Math.max(tipDepths[tipDepths.length - 1] ?? 18, Number(maxBhDepth.toFixed(1)))])).sort((a, b) => a - b);

      for (const escGrade of [baseGrade, ...gradeEscalations]) {
        const escSettings: PileSettings = { ...settings, capConcreteGrade: escGrade };
        const extraLarge: PileOption[] = [1350, 1500].map((d) => ({
          id: `BCIS_${d}`,
          pileType: 'BoredCastInSitu',
          shape: 'Round',
          sizeMm: d,
          fckMPa: Math.max(35, escGrade),
          fyMPa: Math.max(415, settings.steelGrade ?? 500),
          coverMm: 50,
          tipDepthM: escTips[escTips.length - 1] ?? 18,
          costPerM3Concrete: getDefaultConcreteRateINR(Math.max(35, escGrade)),
          drillingCostPerM: getDefaultDrillingRateINR('BoredCastInSitu', d),
          steelRatePerKg: 72,
        }));
        const basePool = catalog.length > 0 ? catalog : createDefaultPileCatalog(escSettings);
        const escalatedPool = basePool.map((o) => ({
          ...o,
          fckMPa: Math.max(o.fckMPa, escGrade),
          costPerM3Concrete: getDefaultConcreteRateINR(Math.max(o.fckMPa, escGrade)),
        }));
        const escCatalog = [...escalatedPool, ...extraLarge.filter((xl) => !escalatedPool.some((p) => p.sizeMm === xl.sizeMm && p.pileType === xl.pileType))];

        for (const sf of spacingTiers) {
          for (const baseOpt of escCatalog) {
            for (const tipDepthM of escTips) {
              const opt: PileOption = { ...baseOpt, id: `${baseOpt.id}_${tipDepthM}`, tipDepthM };
              for (const pileCount of maxPileCounts) {
                if (members.length > 1 && pileCount < 2) continue;
                const proposal: PileCapProposal = {
                  id: `PC${gi + 1}`,
                  groupKey: grp.groupKey,
                  loadPointIds: grp.loadPointIds,
                  pileCount,
                  quarterTurns: 0,
                  sizeMm: opt.sizeMm,
                  shape: opt.shape,
                  pileType: opt.pileType,
                  tipDepthM,
                  spacingFactor: sf,
                  capConcreteGradeOverride: escGrade > baseGrade ? escGrade : undefined,
                };
                const ev = evaluatePileCapGroup(proposal, members, boreholes, escSettings, opt);
                if (ev.status !== 'FAIL') {
                  candidates.push(ev);
                } else {
                  const worstRatio = Math.max(
                    ev.maxCompUtilization,
                    ev.maxTensUtilization,
                    ev.maxLatUtilization,
                    ...ev.checks.map((c) => c.ratio)
                  );
                  if (worstRatio < bestFallbackPenalty) {
                    bestFallbackPenalty = worstRatio;
                    bestFallback = ev;
                  }
                }
              }
            }
          }
          if (candidates.length > 0) {
            candidates.sort((a, b) => a.costINR - b.costINR);
            if (escGrade > baseGrade) {
              notes.push(`Group ${grp.groupKey}: Upgraded pile cap concrete to M${escGrade} (spacing ${sf.toFixed(1)}d) to clear IS 456 / IS 2911 checks.`);
            } else if (sf > settings.spacingFactor) {
              notes.push(`Group ${grp.groupKey}: Widened pile spacing to ${sf.toFixed(1)}d to improve group efficiency.`);
            }
            break;
          }
        }
        if (candidates.length > 0) break;
      }
    }
    feasiblePool.set(grp.groupKey, candidates);

    if (candidates.length > 0) {
      selectedEvaluated.set(grp.groupKey, candidates[0]);
    } else if (bestFallback) {
      selectedEvaluated.set(grp.groupKey, bestFallback);
      unsolvedGroupKeys.push(grp.groupKey);
      const failingChecks = bestFallback.checks
        .filter((c) => c.status === 'FAIL')
        .map((c) => c.label)
        .join(', ');
      notes.push(
        `Group ${grp.groupKey}: No feasible pile option in catalog (failing: ${failingChecks || 'capacity'}). Consider deeper rock-socketing, larger diameter (1200–1500 mm), or higher grade concrete.`
      );
    }
  }

  const optimalCostRefINR = [...selectedEvaluated.values()].reduce((s, e) => s + e.costINR, 0);
  const budgetCapINR = optimalCostRefINR * (1 + Math.max(0, settings.costBudgetPct || 0) / 100);

  // Phase 2: Spatial coherence unification within budget
  const neighborAdj = buildNeighborAdjacency(groups);
  let coherenceSwapsApplied = 0;

  if (settings.preferCoherence && groups.length > 1) {
    let improved = true;
    let iter = 0;

    while (improved && iter < 12) {
      improved = false;
      iter++;
      const currentList = [...selectedEvaluated.values()];
      const currentTotal = currentList.reduce((s, e) => s + e.costINR, 0);
      const curMetrics = coherenceMetrics(currentList, neighborAdj);

      // Candidate target tips & sizes taken from current plan
      const targetTips = [...new Set(currentList.map((e) => Number(e.proposal.tipDepthM.toFixed(1))))];
      const targetSizes = [...new Set(currentList.map((e) => e.proposal.sizeMm))];

      let bestMove: { groupKey: string; next: EvaluatedPileCapGroup; scoreDelta: number; costDelta: number } | null = null;

      for (const grp of groups) {
        if (lockedMap.has(grp.groupKey)) continue;
        const cur = selectedEvaluated.get(grp.groupKey);
        if (!cur) continue;
        const pool = feasiblePool.get(grp.groupKey) || [];
        if (pool.length <= 1) continue;

        const maxDistinctTipsHit =
          settings.maxDistinctTips !== undefined && curMetrics.distinctTips.length > settings.maxDistinctTips;
        const maxDistinctSizesHit =
          settings.maxDistinctSizes !== undefined && curMetrics.distinctSizes.length > settings.maxDistinctSizes;

        for (const cand of pool) {
          if (
            cand.proposal.sizeMm === cur.proposal.sizeMm &&
            Math.abs(cand.proposal.tipDepthM - cur.proposal.tipDepthM) < 0.05
          ) {
            continue;
          }
          // Only explore candidates that align toward existing plan sizes or tips
          const matchesTip = targetTips.some((t) => Math.abs(t - cand.proposal.tipDepthM) < 0.05);
          const matchesSize = targetSizes.includes(cand.proposal.sizeMm);
          if (!matchesTip && !matchesSize) continue;

          const newTotal = currentTotal - cur.costINR + cand.costINR;
          if (newTotal > budgetCapINR + 1e-2) continue;

          const trial = currentList.map((e) => (e.proposal.groupKey === grp.groupKey ? cand : e));
          const trialMetrics = coherenceMetrics(trial, neighborAdj);

          const tipReduced =
            maxDistinctTipsHit && trialMetrics.distinctTips.length < curMetrics.distinctTips.length;
          const sizeReduced =
            maxDistinctSizesHit && trialMetrics.distinctSizes.length < curMetrics.distinctSizes.length;
          const scoreDelta = curMetrics.score - trialMetrics.score;
          const costDelta = cand.costINR - cur.costINR;

          if (scoreDelta > 0 || tipReduced || sizeReduced) {
            if (
              !bestMove ||
              scoreDelta > bestMove.scoreDelta ||
              (scoreDelta === bestMove.scoreDelta && costDelta < bestMove.costDelta)
            ) {
              bestMove = { groupKey: grp.groupKey, next: cand, scoreDelta, costDelta };
            }
          }
        }
      }

      if (bestMove) {
        selectedEvaluated.set(bestMove.groupKey, bestMove.next);
        coherenceSwapsApplied++;
        improved = true;
      }
    }
  }

  const evaluatedGroups = groups
    .map((g) => selectedEvaluated.get(g.groupKey))
    .filter((e): e is EvaluatedPileCapGroup => Boolean(e));

  const finalMetrics = coherenceMetrics(evaluatedGroups, neighborAdj);
  const totalCostINR = evaluatedGroups.reduce((s, e) => s + e.costINR, 0);
  const totalPiles = evaluatedGroups.reduce((s, e) => s + e.piles.length, 0);
  const passGroups = evaluatedGroups.filter((e) => e.status === 'PASS').length;
  const warnGroups = evaluatedGroups.filter((e) => e.status === 'WARN').length;
  const failGroups = evaluatedGroups.filter((e) => e.status === 'FAIL').length;

  return {
    proposals: evaluatedGroups.map((e) => e.proposal),
    evaluatedGroups,
    totalCostINR,
    optimalCostRefINR,
    distinctSizes: finalMetrics.distinctSizes,
    distinctTipLevels: finalMetrics.distinctTips,
    unsolvedGroupKeys,
    summary: {
      groupCount: evaluatedGroups.length,
      totalPiles,
      passGroups,
      warnGroups,
      failGroups,
      coherenceSwapsApplied,
      neighborSizeMismatches: finalMetrics.neighborSizeMismatches,
      neighborTipMismatches: finalMetrics.neighborTipMismatches,
      totalConcreteM3: evaluatedGroups.reduce(
        (s, e) => s + e.cost.pileConcreteVolM3 + e.cost.capConcreteVolM3,
        0
      ),
      totalRebarKg: evaluatedGroups.reduce(
        (s, e) => s + e.cost.pileRebarKg + e.cost.capRebarKg,
        0
      ),
      notes,
    },
  };
}

// ---------------------------------------------------------------------------
// 8. Spatial Pile Numbering, Driving QC & CSV / DXF Exporters
// ---------------------------------------------------------------------------

/**
 * Assigns spatially ordered pile marks with bounded-band grouping and collision-safe numeric reservation.
 */
export function assignPileMarks(
  evaluatedGroups: EvaluatedPileCapGroup[],
  options: PileNumberingOptions
): Record<string, string> {
  const existing = { ...(options.existingMarks || {}) };
  if (options.mode === 'Clear') {
    return {};
  }

  const allPiles = evaluatedGroups.flatMap((g) => g.piles);
  const bandTol = Math.max(0.01, options.bandTolM || 0.5);
  const primaryVal = (p: EvaluatedPile) => (options.primaryAxis === 'X' ? p.x_m : p.z_m);
  const secondaryVal = (p: EvaluatedPile) => (options.primaryAxis === 'X' ? p.z_m : p.x_m);
  const primaryAsc = options.primaryAxis === 'X' ? options.ascX : options.ascZ;
  const secondaryAsc = options.primaryAxis === 'X' ? options.ascZ : options.ascX;

  // Sort along primary axis first, then partition into bounded bands
  const primarySorted = [...allPiles].sort((a, b) =>
    primaryAsc ? primaryVal(a) - primaryVal(b) : primaryVal(b) - primaryVal(a)
  );

  const bands: EvaluatedPile[][] = [];
  for (const pile of primarySorted) {
    const pv = primaryVal(pile);
    const lastBand = bands[bands.length - 1];
    if (!lastBand || Math.abs(pv - primaryVal(lastBand[0])) > bandTol) {
      bands.push([pile]);
    } else {
      lastBand.push(pile);
    }
  }

  const ordered: EvaluatedPile[] = [];
  for (const band of bands) {
    band.sort((a, b) => {
      const diff = secondaryAsc
        ? secondaryVal(a) - secondaryVal(b)
        : secondaryVal(b) - secondaryVal(a);
      return Math.abs(diff) > 1e-6 ? diff : a.locationId.localeCompare(b.locationId);
    });
    ordered.push(...band);
  }

  const prefix = options.prefix || '';
  const suffix = options.suffix || '';
  const pad = Math.max(1, Math.min(6, Math.round(options.padWidth || 1)));
  const result: Record<string, string> = options.mode === 'Fill' ? { ...existing } : {};

  // Reserve existing numeric marks matching prefix/suffix when running in Fill mode
  const reservedNums = new Set<number>();
  if (options.mode === 'Fill') {
    for (const mark of Object.values(result)) {
      if (mark && mark.startsWith(prefix) && mark.endsWith(suffix)) {
        const inner = mark.slice(prefix.length, mark.length - suffix.length);
        if (/^\d+$/.test(inner)) {
          reservedNums.add(parseInt(inner, 10));
        }
      }
    }
  }

  let nextNum = Math.max(1, Math.round(options.startNum || 1));
  for (const pile of ordered) {
    if (options.mode === 'Fill' && result[pile.locationId]?.trim()) {
      continue;
    }
    while (reservedNums.has(nextNum)) nextNum++;
    const numStr = String(nextNum).padStart(pad, '0');
    result[pile.locationId] = `${prefix}${numStr}${suffix}`;
    reservedNums.add(nextNum);
    nextNum++;
  }

  return result;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? (s[mid - 1] + s[mid]) * 0.5 : s[mid];
}

function escalateQCStatus(cur: DrivingQCStatus, next: DrivingQCStatus): DrivingQCStatus {
  const rank: Record<DrivingQCStatus, number> = {
    Unassessed: 0,
    Good: 1,
    NeedsReview: 2,
    Deviation: 3,
  };
  return rank[next] > rank[cur] ? next : cur;
}

/**
 * Evaluates pile driving / installation QC records per IS 2911 (Part 4):2013 practice,
 * including final set blows/250 mm, end-trend drop, size/tip deviations, hammer energy,
 * manual overrides, and peer borehole neighborhood tip-level comparison (>= 3 peers, ±10%).
 */
export function evaluateDrivingRecords(
  records: DrivingRecord[],
  evaluatedGroups: EvaluatedPileCapGroup[],
  _boreholes: Borehole[],
  options?: DrivingQCOptions
): DrivingQCSummary {
  const sizeTolMm = options?.sizeTolMm ?? 25;
  const sizeTolPct = options?.sizeTolPct ?? 5;
  const tipTolM = options?.tipLevelTolM ?? 0.5;
  const minSetBlows = options?.minFinalSetBlowsPer250mm ?? 15;
  const maxTrendDropPct = options?.maxEndTrendDropPct ?? 25;
  const energyTolPct = options?.energyTolPct ?? 15;
  const peerTipTolPct = options?.peerTipTolPct ?? 10;
  const minPeerCount = options?.minPeerCount ?? 3;

  // Map locationId -> group & selected borehole IDs
  const locMap = new Map<string, { group: EvaluatedPileCapGroup; bhIds: string[] }>();
  for (const grp of evaluatedGroups) {
    const bhIds = grp.selectedBoreholes.map((b) => b.id);
    for (const p of grp.piles) {
      locMap.set(p.locationId, { group: grp, bhIds });
    }
  }

  // Index measured tip levels by borehole ID for peer neighborhood comparison
  const tipsByBorehole = new Map<string, { locationId: string; tipM: number }[]>();
  for (const rec of records) {
    if (rec.measuredTipLevelM === undefined || !Number.isFinite(rec.measuredTipLevelM)) continue;
    const info = locMap.get(rec.locationId);
    if (!info) continue;
    for (const bhId of info.bhIds) {
      if (!tipsByBorehole.has(bhId)) tipsByBorehole.set(bhId, []);
      tipsByBorehole.get(bhId)!.push({ locationId: rec.locationId, tipM: rec.measuredTipLevelM });
    }
  }

  const counts: Record<DrivingQCStatus, number> = {
    Good: 0,
    NeedsReview: 0,
    Deviation: 0,
    Unassessed: 0,
  };

  const out: EvaluatedDrivingRecord[] = records.map((rec) => {
    const checks: { name: string; status: DrivingQCStatus; message: string }[] = [];
    const notes: string[] = [];
    const info = locMap.get(rec.locationId);
    let status: DrivingQCStatus = 'Unassessed';
    let hasData = false;

    if (!info) {
      notes.push(`Pile location "${rec.locationId}" not matched to any evaluated pile cap.`);
    }

    // 1. Measured size check
    if (rec.measuredSizeMm !== undefined && Number.isFinite(rec.measuredSizeMm) && info) {
      hasData = true;
      const designMm = info.group.proposal.sizeMm;
      const diffMm = Math.abs(rec.measuredSizeMm - designMm);
      const tolMm = Math.max(sizeTolMm, (sizeTolPct / 100) * designMm);
      const st: DrivingQCStatus = diffMm <= tolMm ? 'Good' : diffMm <= tolMm * 2 ? 'NeedsReview' : 'Deviation';
      status = escalateQCStatus(status, st);
      checks.push({
        name: 'Pile Size',
        status: st,
        message: `Measured ${rec.measuredSizeMm} mm vs design ${designMm} mm (Δ=${diffMm.toFixed(0)} mm)`,
      });
    }

    // 2. Measured tip level check
    if (rec.measuredTipLevelM !== undefined && Number.isFinite(rec.measuredTipLevelM) && info) {
      hasData = true;
      const designTip = info.group.proposal.tipDepthM;
      const diffM = Math.abs(rec.measuredTipLevelM - designTip);
      const st: DrivingQCStatus = diffM <= tipTolM ? 'Good' : diffM <= tipTolM * 2 ? 'NeedsReview' : 'Deviation';
      status = escalateQCStatus(status, st);
      checks.push({
        name: 'Tip Level',
        status: st,
        message: `Measured ${rec.measuredTipLevelM.toFixed(2)} m vs design ${designTip.toFixed(2)} m (Δ=${diffM.toFixed(2)} m)`,
      });
    }

    // 3. Final set blows per 250 mm
    if (rec.finalSetBlowsPer250mm !== undefined && Number.isFinite(rec.finalSetBlowsPer250mm)) {
      hasData = true;
      const b = rec.finalSetBlowsPer250mm;
      const st: DrivingQCStatus = b >= minSetBlows ? 'Good' : b >= minSetBlows * 0.75 ? 'NeedsReview' : 'Deviation';
      status = escalateQCStatus(status, st);
      checks.push({
        name: 'Final Set',
        status: st,
        message: `${b.toFixed(1)} blows/250 mm (min required ${minSetBlows})`,
      });
    }

    // 4. End-trend drop (%)
    if (rec.endTrendDropPct !== undefined && Number.isFinite(rec.endTrendDropPct)) {
      hasData = true;
      const d = rec.endTrendDropPct;
      const st: DrivingQCStatus = d <= maxTrendDropPct ? 'Good' : d <= maxTrendDropPct * 1.4 ? 'NeedsReview' : 'Deviation';
      status = escalateQCStatus(status, st);
      checks.push({
        name: 'End-Trend Drop',
        status: st,
        message: `${d.toFixed(1)}% drop (limit ≤ ${maxTrendDropPct}%)`,
      });
    }

    // 5. Hammer energy check
    if (
      rec.energyKJ !== undefined &&
      Number.isFinite(rec.energyKJ) &&
      options?.expectedEnergyKJ !== undefined &&
      options.expectedEnergyKJ > 0
    ) {
      hasData = true;
      const pctDiff = (Math.abs(rec.energyKJ - options.expectedEnergyKJ) / options.expectedEnergyKJ) * 100;
      const st: DrivingQCStatus = pctDiff <= energyTolPct ? 'Good' : pctDiff <= energyTolPct * 1.8 ? 'NeedsReview' : 'Deviation';
      status = escalateQCStatus(status, st);
      checks.push({
        name: 'Hammer Energy',
        status: st,
        message: `${rec.energyKJ.toFixed(1)} kJ vs expected ${options.expectedEnergyKJ.toFixed(1)} kJ (Δ=${pctDiff.toFixed(1)}%)`,
      });
    }

    // 6. Peer borehole neighborhood comparison (>= 3 peers, ±10% tolerance)
    let peerCount = 0;
    let peerMedianTipM: number | undefined;
    if (rec.measuredTipLevelM !== undefined && Number.isFinite(rec.measuredTipLevelM) && info) {
      const peerVals = new Map<string, number>();
      for (const bhId of info.bhIds) {
        for (const item of tipsByBorehole.get(bhId) || []) {
          if (item.locationId !== rec.locationId) peerVals.set(item.locationId, item.tipM);
        }
      }
      peerCount = peerVals.size;
      if (peerCount >= minPeerCount) {
        peerMedianTipM = median([...peerVals.values()]);
        const pctVar = safeDiv(Math.abs(rec.measuredTipLevelM - peerMedianTipM), Math.max(0.5, Math.abs(peerMedianTipM))) * 100;
        const st: DrivingQCStatus = pctVar <= peerTipTolPct ? 'Good' : pctVar <= peerTipTolPct * 2 ? 'NeedsReview' : 'Deviation';
        status = escalateQCStatus(status, st);
        checks.push({
          name: 'Peer Borehole Comparison',
          status: st,
          message: `Tip ${rec.measuredTipLevelM.toFixed(2)} m vs ${peerCount}-peer median ${peerMedianTipM.toFixed(2)} m (Δ=${pctVar.toFixed(1)}%, tol ±${peerTipTolPct}%)`,
        });
      } else {
        notes.push(`Insufficient peers (${peerCount} < ${minPeerCount}) sharing borehole(s) for statistical tip check.`);
      }
    }

    if (!hasData && !rec.overrideStatus) {
      status = 'Unassessed';
    }

    let overrideApplied = false;
    if (rec.overrideStatus) {
      overrideApplied = true;
      status = rec.overrideStatus;
      notes.push(
        `Manual override → ${rec.overrideStatus}${rec.overrideReason ? `: ${rec.overrideReason}` : ''}`
      );
    }

    if (rec.remarks) notes.push(rec.remarks);
    counts[status]++;

    return {
      pileMark: rec.pileMark,
      locationId: rec.locationId,
      groupKey: info?.group.proposal.groupKey,
      status,
      peerCount,
      peerMedianTipM,
      checks,
      notes,
      overrideApplied,
    };
  });

  return { records: out, counts };
}

function csvEscape(val: string | number | undefined | null): string {
  let s = val === undefined || val === null ? '' : String(val);
  if (typeof val !== 'number' && s.length > 0 && /^[=+\-@\t\r\n]/.test(s)) {
    const isPureSignedNumber = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$/.test(s);
    if (!isPureSignedNumber) {
      s = `'${s}`;
    }
  }
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/**
 * Exports complete pile schedule & verification results as RFC-4180 CSV.
 */
export function exportPilePlanCSV(
  evaluatedGroups: EvaluatedPileCapGroup[],
  pileMarks: Record<string, string>
): string {
  const header = [
    'PileMark',
    'LocationID',
    'CapID',
    'GroupKey',
    'X_m',
    'Z_m',
    'PileType',
    'Shape',
    'Size_mm',
    'TipDepth_m',
    'EmbeddedLen_m',
    'CompressionDemand_kN',
    'AllowableComp_kN',
    'TensionDemand_kN',
    'AllowableTens_kN',
    'LateralDemand_kN',
    'AllowableLat_kN',
    'CompUtil',
    'TensUtil',
    'LatUtil',
    'GroupEfficiency',
    'GoverningBorehole',
    'CapLxB_m',
    'CapDepth_mm',
    'PileStatus',
    'CapStatus',
  ];

  const rows: string[] = [header.join(',')];
  for (const grp of evaluatedGroups) {
    const capDim = `${grp.capDesign.capLengthX_m.toFixed(2)}x${grp.capDesign.capWidthZ_m.toFixed(2)}`;
    const effComp = grp.governingCapacity.allowableCompressionKN * grp.groupEfficiency;
    const effTens = grp.governingCapacity.allowableTensionKN * grp.groupEfficiency;
    for (const p of grp.piles) {
      rows.push(
        [
          pileMarks[p.locationId] || p.locationId,
          p.locationId,
          grp.proposal.id,
          grp.proposal.groupKey,
          p.x_m.toFixed(3),
          p.z_m.toFixed(3),
          grp.proposal.pileType,
          grp.proposal.shape,
          grp.proposal.sizeMm,
          grp.proposal.tipDepthM.toFixed(2),
          grp.governingCapacity.embeddedLengthM.toFixed(2),
          p.compressionDemandKN.toFixed(1),
          effComp.toFixed(1),
          p.tensionDemandKN.toFixed(1),
          effTens.toFixed(1),
          p.lateralDemandKN.toFixed(1),
          grp.governingCapacity.allowableLateralKN.toFixed(1),
          p.compUtilization.toFixed(3),
          p.tensUtilization.toFixed(3),
          p.latUtilization.toFixed(3),
          grp.groupEfficiency.toFixed(3),
          grp.governingCapacity.boreholeName,
          capDim,
          grp.capDesign.capDepthMm,
          p.status,
          grp.status,
        ]
          .map(csvEscape)
          .join(',')
      );
    }
  }
  return rows.join('\n');
}

function dxfLine(layer: string, x1: number, y1: number, x2: number, y2: number): string {
  return [
    '0', 'LINE',
    '8', layer,
    '10', x1.toFixed(4), '20', y1.toFixed(4), '30', '0.0',
    '11', x2.toFixed(4), '21', y2.toFixed(4), '31', '0.0',
  ].join('\n');
}

function dxfRect(layer: string, cx: number, cy: number, lx: number, ly: number, angleRad = 0): string {
  const hw = lx * 0.5;
  const hh = ly * 0.5;
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  const corners: [number, number][] = [
    [-hw, -hh],
    [hw, -hh],
    [hw, hh],
    [-hw, hh],
  ].map(([dx, dy]) => [cx + dx * cos - dy * sin, cy + dx * sin + dy * cos]);

  return [0, 1, 2, 3]
    .map((i) => {
      const a = corners[i];
      const b = corners[(i + 1) % 4];
      return dxfLine(layer, a[0], a[1], b[0], b[1]);
    })
    .join('\n');
}

function dxfCircle(layer: string, cx: number, cy: number, radius: number): string {
  return [
    '0', 'CIRCLE',
    '8', layer,
    '10', cx.toFixed(4), '20', cy.toFixed(4), '30', '0.0',
    '40', radius.toFixed(4),
  ].join('\n');
}

function dxfText(layer: string, x: number, y: number, height: number, text: string): string {
  const clean = text.replace(/[\r\n]/g, ' ');
  return [
    '0', 'TEXT',
    '8', layer,
    '10', x.toFixed(4), '20', y.toFixed(4), '30', '0.0',
    '40', height.toFixed(4),
    '1', clean,
  ].join('\n');
}

/**
 * Exports a clean ASCII R12 DXF drawing (AC1009) with separate layers:
 *   PILES, PILE_CAPS, BOREHOLES, LABELS, DIMENSIONS, GRID
 * Units: meters. Ready to open directly in AutoCAD, LibreCAD, or QCAD.
 */
export function exportPilePlanDXF(
  evaluatedGroups: EvaluatedPileCapGroup[],
  boreholes: Borehole[],
  pileMarks: Record<string, string>
): string {
  const layers: { name: string; color: number }[] = [
    { name: 'GRID', color: 8 },
    { name: 'PILE_CAPS', color: 5 },
    { name: 'PILES', color: 1 },
    { name: 'BOREHOLES', color: 3 },
    { name: 'LABELS', color: 7 },
    { name: 'DIMENSIONS', color: 2 },
  ];

  const layerEntries = layers
    .map((l) =>
      [
        '0', 'LAYER',
        '2', l.name,
        '70', '0',
        '62', String(l.color),
        '6', 'CONTINUOUS',
      ].join('\n')
    )
    .join('\n');

  const entities: string[] = [];

  // Compute plan bounds for reference grid
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  const expand = (x: number, z: number) => {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };
  for (const grp of evaluatedGroups) {
    expand(grp.centroidX - grp.capDesign.capLengthX_m, grp.centroidZ - grp.capDesign.capWidthZ_m);
    expand(grp.centroidX + grp.capDesign.capLengthX_m, grp.centroidZ + grp.capDesign.capWidthZ_m);
  }
  for (const bh of boreholes) expand(bh.x_m, bh.z_m);
  if (!Number.isFinite(minX)) {
    minX = -5;
    maxX = 5;
    minZ = -5;
    maxZ = 5;
  }

  const gMinX = Math.floor((minX - 2) / 5) * 5;
  const gMaxX = Math.ceil((maxX + 2) / 5) * 5;
  const gMinZ = Math.floor((minZ - 2) / 5) * 5;
  const gMaxZ = Math.ceil((maxZ + 2) / 5) * 5;

  for (let gx = gMinX; gx <= gMaxX; gx += 5) {
    entities.push(dxfLine('GRID', gx, gMinZ, gx, gMaxZ));
  }
  for (let gz = gMinZ; gz <= gMaxZ; gz += 5) {
    entities.push(dxfLine('GRID', gMinX, gz, gMaxX, gz));
  }

  // Boreholes
  for (const bh of boreholes) {
    entities.push(dxfCircle('BOREHOLES', bh.x_m, bh.z_m, 0.35));
    entities.push(dxfLine('BOREHOLES', bh.x_m - 0.55, bh.z_m, bh.x_m + 0.55, bh.z_m));
    entities.push(dxfLine('BOREHOLES', bh.x_m, bh.z_m - 0.55, bh.x_m, bh.z_m + 0.55));
    entities.push(dxfText('LABELS', bh.x_m + 0.45, bh.z_m + 0.25, 0.25, bh.id));
  }

  // Pile caps, piles, marks & dimension callouts
  for (const grp of evaluatedGroups) {
    const cap = grp.capDesign;
    const manualCoords = grp.proposal.manualPileCoords;
    const capCx =
      manualCoords && manualCoords.length > 0
        ? manualCoords.reduce((s, p) => s + p.x_m, 0) / manualCoords.length
        : grp.centroidX;
    const capCz =
      manualCoords && manualCoords.length > 0
        ? manualCoords.reduce((s, p) => s + p.z_m, 0) / manualCoords.length
        : grp.centroidZ;
    entities.push(dxfRect('PILE_CAPS', capCx, capCz, cap.capLengthX_m, cap.capWidthZ_m, 0));

    // Dimension lines & labels outside cap
    const dimY = capCz - cap.capWidthZ_m * 0.5 - 0.45;
    entities.push(
      dxfLine('DIMENSIONS', capCx - cap.capLengthX_m * 0.5, dimY, capCx + cap.capLengthX_m * 0.5, dimY)
    );
    entities.push(
      dxfText('DIMENSIONS', capCx - 0.4, dimY - 0.28, 0.2, `${cap.capLengthX_m.toFixed(2)} m`)
    );

    const dimX = capCx + cap.capLengthX_m * 0.5 + 0.45;
    entities.push(
      dxfLine('DIMENSIONS', dimX, capCz - cap.capWidthZ_m * 0.5, dimX, capCz + cap.capWidthZ_m * 0.5)
    );
    entities.push(
      dxfText('DIMENSIONS', dimX + 0.12, capCz - 0.1, 0.2, `${cap.capWidthZ_m.toFixed(2)} m`)
    );

    entities.push(
      dxfText(
        'LABELS',
        grp.centroidX - cap.capLengthX_m * 0.5,
        grp.centroidZ + cap.capWidthZ_m * 0.5 + 0.2,
        0.24,
        `${grp.proposal.id} (${grp.piles.length}x${grp.proposal.sizeMm} L=${grp.proposal.tipDepthM.toFixed(1)}m D=${cap.capDepthMm}mm)`
      )
    );

    const sizeM = Math.max(0.2, grp.proposal.sizeMm / 1000);
    for (const p of grp.piles) {
      if (grp.proposal.shape === 'Round') {
        entities.push(dxfCircle('PILES', p.x_m, p.z_m, sizeM * 0.5));
      } else {
        entities.push(dxfRect('PILES', p.x_m, p.z_m, sizeM, sizeM, 0));
      }
      const mark = pileMarks[p.locationId] || `P${p.index + 1}`;
      entities.push(dxfText('LABELS', p.x_m + sizeM * 0.55, p.z_m - 0.08, 0.18, mark));
    }
  }

  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1009',
    '9', '$INSUNITS', '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'TABLES',
    '0', 'TABLE',
    '2', 'LAYER',
    '70', String(layers.length),
    layerEntries,
    '0', 'ENDTAB',
    '0', 'ENDSEC',
    '0', 'SECTION',
    '2', 'ENTITIES',
    entities.join('\n'),
    '0', 'ENDSEC',
    '0', 'EOF',
  ].join('\n');
}
