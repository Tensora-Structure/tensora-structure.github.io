export type SupportType = 'Free' | 'Pinned' | 'Fixed' | 'RollerX' | 'RollerY';

export interface JointLoad {
  fx: number; // kN
  fy: number; // kN
  fz?: number; // kN (3D lateral Z)
  mx?: number; // kNm
  my?: number; // kNm
  mz: number; // kNm
  loadCaseId: string;
}

export interface Joint {
  id: string;
  x: number; // meters
  y: number; // meters
  z?: number; // meters (optional for 3D coordinates, defaults to 0)
  support: SupportType;
  loads: JointLoad[];
}

export type FrameType = 'Beam' | 'Column' | 'Brace';

export interface FrameLoad {
  id: string;
  type: 'UDL' | 'Point'; // Uniformly Distributed Load (kN/m) or Point Load (kN)
  direction: 'GlobalY' | 'LocalY' | 'GlobalX' | 'GlobalZ' | 'LocalZ';
  value: number; // positive is downwards for Y, positive-axis direction for X/Z
  offset?: number; // relative position along member [0, 1] for point load
  loadCaseId: string;
}

export interface SlabLoad {
  id: string;
  type: 'UDL'; // Area load (kN/m²)
  value: number;
  loadCaseId: string;
}

export type SlabEdgeCondition =
  | 'interior_continuous'
  | 'one_short_disc'
  | 'one_long_disc'
  | 'two_adj_disc'
  | 'two_short_disc'
  | 'two_long_disc'
  | 'three_disc_one_long_cont'
  | 'three_disc_one_short_cont'
  | 'four_disc'
  | 'simply_supported'
  | 'cantilever';

export type SlabExposureCondition = 'Mild' | 'Moderate' | 'Severe' | 'VerySevere' | 'Extreme';

export interface SlabOverrides {
  edgeCondition?: SlabEdgeCondition;
  thicknessMm?: number;
  rebarDia?: number;
  clearCoverMm?: number;
  exposureCondition?: SlabExposureCondition;
  liveLoad?: number;
  floorFinish?: number;
  concreteGrade?: number;
  steelGrade?: number;
}

export interface Slab {
  id: string;
  nodeIds: string[]; // Ordered list of Joint IDs forming the perimeter
  sectionId: string;
  loads: SlabLoad[];
  overrides?: SlabOverrides;
}

export interface FrameEndReleases {
  m2I?: boolean; // Minor moment release at start node I
  m3I?: boolean; // Major moment release at start node I
  m2J?: boolean; // Minor moment release at end node J
  m3J?: boolean; // Major moment release at end node J
  torsionI?: boolean;
  torsionJ?: boolean;
  axial?: boolean; // Axial release (rare, kept for completeness)
}

export interface SteelDesignOverrides {
  ky?: number; // Effective length factor about minor axis y-y (0 = auto)
  kz?: number; // Effective length factor about major axis z-z (0 = auto)
  unbracedLengthRatioLTB?: number; // Fraction of L (0 = continuously laterally braced, >0 = unbraced ratio)
  isSwayFrame?: boolean;
  framingType?: 'SMF' | 'OMF' | 'SCBF' | 'OCBF' | 'Truss';
  netAreaFactor?: number; // An / Ag for bolted net-section rupture check (default 0.90)
  deflectionLimitDenominator?: number; // e.g. 300 for L/300
}

export interface RCOverrides {
  mainBarDia?: number; // mm (SP 34: 12, 16, 20, 25, 28, 32, 36, 40)
  stirrupDia?: number; // mm (IS 456 / SP 34: 8, 10, 12, 16)
  stirrupLegs?: number; // 2, 4, 6, 8
  maxSteelPct?: number; // IS 456 Cl. 26.5.1.1 (4% beam) / Cl. 26.5.3.1 (4% lap, 6% couplers col) / IS 13920 (2.5% beam, 4% col)
  useCouplersIS16172?: boolean; // Allows 4%–6% column steel with mechanical couplers per IS 456 Amd. 5 / IS 16172
  ductileIS13920?: boolean; // Enforce IS 13920:2016 ductile detailing limits on this member
}

export interface Frame {
  id: string;
  nodeI: string; // Joint ID
  nodeJ: string; // Joint ID
  type: FrameType;
  sectionId: string; // Section ID
  loads: FrameLoad[];
  releases?: FrameEndReleases;
  rollAngleDeg?: number; // Local axis beta orientation rotation (degrees)
  steelOverrides?: SteelDesignOverrides;
  rcOverrides?: RCOverrides;
}

export interface Material {
  id: string;
  name: string;
  type: 'Concrete' | 'Steel';
  E: number; // Young's modulus in GPa (e.g., 200 for steel, 25 for concrete)
  unitWeight: number; // Unit Weight in kN/m³ (e.g., 78.5 for steel, 25 for concrete)
  f_yield_or_c: number; // Yield strength (Fy) for steel or characteristic strength (fck) for concrete in MPa
  fu?: number; // Ultimate tensile strength (Fu) for steel in MPa (e.g. 410 for E250, 490 for E350)
  poissonRatio?: number;
}

export type SectionShape =
  | 'Rectangular'
  | 'Circular'
  | 'I-Shape'
  | 'Channel'
  | 'Angle'
  | 'HollowRect'
  | 'HollowCirc'
  | 'Slab';

export interface Section {
  id: string;
  name: string;
  materialId: string;
  shape: SectionShape;
  // Rectangular: width = b, depth = h
  // Circular: depth = diameter (width = diameter)
  // I-Shape / Channel: depth = overall height h, width = flange width b, webThickness = tw, flangeThickness = tf, rootRadius = r1
  // Angle: depth = leg height h, width = leg width b, wallThickness = leg thickness t
  // HollowRect (SHS/RHS): width = b, depth = h, wallThickness = t
  // HollowCirc (CHS/Pipe): depth = outer diameter D, width = D, wallThickness = t
  // Slab: depth = thickness t, width = 1.0 unit width
  width: number; // meters
  depth: number; // meters
  webThickness?: number; // meters (tw)
  flangeThickness?: number; // meters (tf)
  wallThickness?: number; // meters (t for SHS/RHS/CHS/Angle)
  rootRadius?: number; // meters (r1 fillet radius)
  isWelded?: boolean;
  isColdFormed?: boolean;
  catalogSource?: 'IS 808' | 'Tata Steel' | 'Jindal Steel' | 'IS 800 Welded' | 'Custom';
}

export interface LoadCase {
  id: string;
  name: string;
  type: 'Dead' | 'Live' | 'Wind' | 'Quake';
  selfWeightMultiplier: number; // e.g. 1.0 for Dead, 0 for others
}

export interface LoadCombination {
  id: string;
  name: string;
  factors: Record<string, number>; // loadCaseId -> scale factor
  isServiceability?: boolean; // true for SLS combos (deflection & bearing checks)
}

export interface FrameStationResult {
  x: number; // position from nodeI along member length (m)
  axial: number; // kN (positive = tension, negative = compression)
  shear: number; // kN (major shear V2 / local Y)
  shearZ?: number; // kN (minor shear V3 / local Z)
  torsion?: number; // kNm (T1 / local X)
  moment: number; // kNm (major moment M3 / about local Z)
  momentY?: number; // kNm (minor moment M2 / about local Y)
  deflection: number; // mm (local Y perpendicular deflection)
  deflectionZ?: number; // mm (local Z perpendicular deflection)
  relDeflection?: number; // mm (chord-relative local Y sag deflection for L/d checks)
  relDeflectionZ?: number; // mm (chord-relative local Z sag deflection for L/d checks)
}

export interface SteelDesignBreakdown {
  codeApplied: string;
  designPhilosophy: 'LSD' | 'WSD';
  sectionClass: 'Class 1 (Plastic)' | 'Class 2 (Compact)' | 'Class 3 (Semi-Compact)' | 'Class 4 (Slender)';
  flangeClass: string;
  webClass: string;
  bucklingClassZ: 'a' | 'b' | 'c' | 'd';
  bucklingClassY: 'a' | 'b' | 'c' | 'd';
  governingComboId?: string;
  governingComboName?: string;
  governingStationM: number;
  axialDemandKN: number; // signed (+ tension, - compression)
  shearYDemandKN: number;
  shearZDemandKN: number;
  momentZDemandKNm: number;
  momentYDemandKNm: number;
  torsionDemandKNm: number;
  pdCompZ_KN: number;
  pdCompY_KN: number;
  pdCompKN: number;
  pdTensGrossKN: number;
  pdTensNetKN: number;
  pdTensKN: number;
  vdY_KN: number;
  vdZ_KN: number;
  mdzPlasticKNm: number;
  mdzSectionKNm: number;
  mdzLTB_KNm: number;
  mdyKNm: number;
  mcrKNm: number;
  chiLT: number;
  lambdaLT: number;
  cbFactor: number;
  cmz: number;
  cmy: number;
  kyFactor: number;
  kzFactor: number;
  kltFactor: number;
  effectiveLengthZ_M: number;
  effectiveLengthY_M: number;
  ltbUnbracedLengthM: number;
  isLaterallyRestrained: boolean;
  klrZ: number;
  klrY: number;
  klrMax: number;
  klrLimit: number;
  highShearReductionApplied: boolean;
  axialRatio: number;
  bendZRatio: number;
  bendYRatio: number;
  shearRatio: number;
  sectionStrengthRatio: number;
  combinedEq1Ratio: number;
  combinedEq2Ratio: number;
  slendernessRatio: number;
  maxDeflMm: number;
  deflLimitMm: number;
  deflectionRatio: number;
  deflectionPass: boolean;
  recommendedSectionName?: string;
}

export interface FrameDesignResult {
  ratio: number; // Unity check ratio (demand / capacity)
  status: 'Pass' | 'Fail';
  governingForce: 'Bending' | 'Shear' | 'Axial' | 'Combined' | 'LTB' | 'Slenderness' | 'Deflection';
  capacityValue: number; // kN or kNm capacity
  demandValue: number; // kN or kNm design force
  detail: string;
  governingComboId?: string;
  governingComboName?: string;

  // Steel-specific rich output
  steelDetail?: SteelDesignBreakdown;

  ptRequired?: number; // % tension steel required
  astRequired?: number; // mm² tension steel required
  ptProvided?: number; // % tension steel provided
  astProvided?: number; // mm² tension steel provided
  mainBarsText?: string; // e.g., "3-T16 (603 mm² provided)"
  shearStirrupsText?: string; // e.g., "2L-T8 @ 150 c/c"
  isConcrete?: boolean;
  sectionClass?: string; // RC section class OR Steel Table 2 class

  // Detailed RC Design Output (ETABS-style)
  astTopLeft?: number;
  astBotLeft?: number;
  astTopMid?: number;
  astBotMid?: number;
  astTopRight?: number;
  astBotRight?: number;

  astTotal?: number; // For columns

  // Exact detailing parameters for synchronized BBS / DXF / Drawings
  mainBarDia?: number; // mm
  mainBarsCount?: number; // total bars (columns) or max flexural bars
  topBarDia?: number; // mm (beams)
  topBarsCount?: number; // bars at top (beams)
  botBarDia?: number; // mm (beams)
  botBarsCount?: number; // bars at bottom (beams)
  stirrupDia?: number; // mm
  stirrupLegs?: number; // 2, 4, 6, 8
  stirrupConfig?: 'circular' | '2L' | '4L' | '6L' | '8L';
  stirrupLayoutDesc?: string; // e.g. '4-Legged (Outer + Diamond Tie)'
  stirrupReason?: string; // IS 456 / IS 13920 / SP 34 selection basis
  stirrupUnsupportedLegMm?: number; // Max unsupported transverse hoop leg h (mm, IS 13920 Cl. 7.6.1 <= 300)
  stirrupUnsupportedLegBMm?: number; // Max unsupported transverse hoop leg along B (mm)
  stirrupUnsupportedLegHMm?: number; // Max unsupported transverse hoop leg along H/D (mm)
  stirrupTieLegsB?: number; // Inner/outer tie legs restraining bars across B
  stirrupTieLegsH?: number; // Inner/outer tie legs restraining bars across H/D
  stirrupCongested?: boolean; // True if required leg count cannot physically fit longitudinal bars / clear spacing
  confiningSpacingMm?: number; // IS 13920 Cl. 6.3.5 / 7.6.1 end-zone confining spacing (mm)
  confiningZoneLengthMm?: number; // IS 13920 confining zone length l0 (col) or 2d (beam) (mm)
  confiningAshReqMm2?: number; // IS 13920 Cl. 7.6.1(c) required confining hoop area A_sh (mm²)
  sideFaceSteelReqMm2?: number; // IS 456 Cl. 26.5.1.3 (D>750) or Cl. 26.5.1.7(b) torsion (D>450) side-face steel (mm²)
  stirrupSpacingMm?: number; // mm
  clearCoverMm?: number; // mm
  torsionMomentKNm?: number; // kNm (factored design torsion)
  eqShearKN?: number; // kN (IS 456 Cl. 41.3.1 Ve)
  ldActual?: number; // Actual span / effective depth ratio
  ldLimit?: number; // Allowable span / effective depth limit (IS 456 Cl. 23.2.1 with kt, kc)
  columnShearRatio?: number; // Column shear D/C ratio (IS 456 Cl. 40.2.2)
  effectiveLengthFactorZ?: number; // Computed or overridden Kz
  effectiveLengthFactorY?: number; // Computed or overridden Ky
  computedIsSway?: boolean;
  clearLengthZ?: number;
  clearLengthY?: number;
  endSupportDepthI?: number;
  endSupportDepthJ?: number;
  isCantilever?: boolean;
  is3DBiaxial?: boolean;
  bendingRatio?: number; // Flexure D/C ratio
  shearRatio?: number; // Beam shear / torsion D/C ratio
  ldRatio?: number; // Span / effective depth ratio check (serviceability indicator)
  deflectionPass?: boolean; // Whether beam passed L/d serviceability check
  clearLengthM?: number; // Clear unsupported span / column height (IS 456 Cl. 25.1.3)
  muxEffKNm?: number; // Effective design moment Mux including e_min & e_add
  muyEffKNm?: number; // Effective design moment Muy including e_min & e_add
  pu0KN?: number; // Pure axial column capacity (kN)
  puzKN?: number; // Squash load (kN)
  eMinZMm?: number; // Minimum eccentricity Z (mm)
  eMinYMm?: number; // Minimum eccentricity Y (mm)
  eAddZMm?: number; // Slender additional eccentricity Z (mm)
  eAddYMm?: number; // Slender additional eccentricity Y (mm)
  steelRatioNote?: string; // Detailing advisory note (e.g. >4% couplers, L/d)
  remedyNote?: string; // Actionable Indian-code solution when member still fails after optimization
  codeReferences?: string; // Indian codes referenced for this member check
  flexureCapacityKNm?: number; // Exact nominal/design moment capacity (for IS 13920 SCWB ΣMc >= 1.4 ΣMb)
}

export interface FrameForcesResult {
  frameId: string;
  stations: FrameStationResult[];
  maxAxial: number; // max absolute axial force (kN)
  minAxial?: number; // signed minimum axial force (kN, negative = compression)
  maxTension?: number; // max tensile axial force (kN, positive)
  maxShear: number;
  maxShearZ?: number;
  maxMoment: number;
  maxMomentY?: number;
  maxTorsion?: number;
  maxDeflection: number;
  maxRelDeflection?: number; // max chord-relative perpendicular deflection (mm)
  design?: FrameDesignResult;
}

export interface JointDisplacementResult {
  dx: number; // mm
  dy: number; // mm
  dz?: number; // mm
  rx?: number; // rad
  ry?: number; // rad
  rz: number; // rad
}

export interface JointReactionResult {
  fx: number; // kN
  fy: number; // kN
  fz?: number; // kN
  mx?: number; // kNm
  my?: number; // kNm
  mz: number; // kNm
}

export interface SingleCaseResult {
  caseOrComboId: string;
  label: string;
  isServiceability?: boolean;
  displacements: Record<string, JointDisplacementResult>;
  reactions: Record<string, JointReactionResult>;
  frameForces: Record<string, FrameForcesResult>;
  pDeltaActive?: boolean;
  pDeltaIterations?: number;
}

export interface ModalResult {
  mode: number;
  periodSec: number;
  frequencyHz: number;
  omegaRadS: number;
  uxMassPct: number;
  uzMassPct: number;
  rzMassPct: number;
  modeShape: Record<string, { dx: number; dy: number; dz: number }>;
}

export interface StoryDriftRow {
  storyLabel: string;
  elevationM: number;
  storyHeightM: number;
  maxDriftXMm: number;
  maxDriftZMm: number;
  driftRatioX: number;
  driftRatioZ: number;
  limitRatio: number; // IS 1893: 0.004
  status: 'PASS' | 'FAIL';
  governingComboName: string;
}

export interface TallBuildingCodeSummary {
  totalHeightM: number;
  baseWidthMinM: number;
  aspectRatio: number; // H / B_min
  isTallBuilding: boolean; // H > 50 m (IS 16700:2017 Cl. 1.1)
  isBeyondIS16700Scope: boolean; // H > 250 m (wind-tunnel + peer review required)
  crackedStiffnessActive: boolean;
  windRoofDriftMm: number;
  windRoofDriftRatio: number; // Δ / H
  windRoofDriftLimitDenom: number; // 500 (IS 16700 Cl. 5.3 / IS 875 Part 3)
  windRoofDriftStatus: 'PASS' | 'FAIL' | 'N/A';
  windInterStoryRatio: number;
  windInterStoryStatus: 'PASS' | 'FAIL' | 'N/A'; // <= h/400 (0.0025)
  seismicDriftRatio: number;
  seismicDriftStory?: string;
  seismicDriftStatus: 'PASS' | 'FAIL' | 'N/A'; // <= 0.004h (IS 1893 Cl. 7.11.1)
  maxStabilityTheta: number;
  stabilityStory?: string;
  stabilityStatus: 'PASS' | 'WARN' | 'FAIL' | 'N/A'; // <=0.10 PASS, 0.10..0.25 WARN, >0.25 FAIL
  softStoreyDetected: boolean;
  softStoreyLabel?: string; // IS 1893:2016 Table 5
  torsionalIrregularity: boolean; // IS 1893:2016 Table 5(i): Mode 1 Rz-dominant or Δmax/Δavg > 1.5
  torsionalMode1RzPct?: number;
  torsionalMaxRatio?: number; // Δmax / Δavg at governing storey
  torsionalStoryLabel?: string;
  scwbCheckedJoints: number;
  scwbPassJoints: number;
  scwbMinRatio?: number; // min (ΣMc / ΣMb) vs 1.4 (IS 13920:2016 Cl. 7.2.1)
  scwbWorstJointId?: string;
  scwbStatus: 'PASS' | 'FAIL' | 'N/A';
  empiricalPeriodTaSec?: number; // IS 1893 Cl. 7.6.2 (0.075 H^0.75 RC / 0.085 H^0.75 steel)
  modalPeriodT1Sec?: number;
  periodStatus: 'PASS' | 'WARN' | 'N/A';
  recommendations: string[];
}

export interface AnalysisResults {
  isAnalyzed: boolean;
  is3D?: boolean;
  pDeltaActive?: boolean;
  pDeltaIterations?: number;
  rigidDiaphragmActive?: boolean;
  selectedCombinationId: string;
  displacements: Record<string, JointDisplacementResult>; // active view jointId -> displacements
  reactions: Record<string, JointReactionResult>; // active view jointId -> reactions
  frameForces: Record<string, FrameForcesResult>; // active view frameId -> internal force stations (+ governed design)
  caseResults?: Record<string, SingleCaseResult>; // all solved cases + combos + 'ENVELOPE'
  modalResults?: ModalResult[];
  storyDrifts?: StoryDriftRow[];
  tallBuildingSummary?: TallBuildingCodeSummary;
  massSummary?: {
    totalDeadWeightKN: number;
    totalSeismicWeightKN: number;
    centerOfMass: { x: number; z: number };
  };
  error?: string;
}

export interface SolverOptions {
  pDelta?: boolean;
  useCrackedStiffness?: boolean; // IS 1893 Cl. 6.4.3.1 & IS 16700 Table 6 (0.35 Ig beams, 0.70 Ig columns/braces)
  tolerance?: number;
  maxIterations?: number;
  analysisPlane?: 'XY' | 'XZ' | 'ZY' | '3D';
  rigidDiaphragm?: boolean;
  runModal?: boolean;
  runAllCombinations?: boolean;
}

export interface DesignSafetyFactors {
  steelGammaM0?: number;
  steelGammaM1?: number;
  concreteGammaC?: number;
  concreteGammaS?: number;
}

export type DrawingMode =
  | 'Select'
  | 'AddJoint'
  | 'AddBeam'
  | 'AddColumn'
  | 'AddBrace'
  | 'AddSlab'
  | 'AssignSupport'
  | 'AssignJointLoad'
  | 'AssignMemberLoad'
  | 'AssignSlabLoad'
  | 'Delete';

export type SteelCode =
  | 'IS 800 (India) - Recommended'
  | 'IS 800 (India) - Tata Steel Section Standard'
  | 'IS 800 (India) - Jindal Steel Section Standard'
  | 'IS 800 (India) - Limit State Design'
  | 'IS 800 (India) - Working Stress Design';

export type ConcreteCode =
  | 'IS 456 (India) - Recommended'
  | 'IS 456 (India) - Limit State Design'
  | 'IS 456 (India) - Working Stress Design';

export type ViewMode =
  | 'Model'
  | 'Extruded'
  | 'Deflection'
  | 'Axial'
  | 'Shear'
  | 'Moment'
  | 'Design'
  | 'Foundation'
  | 'BIM';

export interface GridSettings {
  xSpacing: number; // grid lines spacing in X (m)
  xLines: number; // number of grid lines in X
  ySpacing: number; // story height spacing in Y (m)
  yLines: number; // number of story levels in Y
  zSpacing?: number; // grid lines spacing in Z (m), defaults to xSpacing
  zLines?: number; // number of grid lines in Z, defaults to xLines
  customXCoords?: number[]; // optional non-uniform X grid coordinates (m)
  customYCoords?: number[]; // optional non-uniform story elevations (m)
  customZCoords?: number[]; // optional non-uniform Z grid coordinates (m)
  storyNames?: string[]; // e.g. ['Base', 'GF', 'Story 1', 'Story 2']
  rigidDiaphragm?: boolean; // ETABS rigid floor diaphragm toggle
}

export interface RCDesignSpecs {
  concreteGrade: number; // e.g. 25 for M25
  steelGrade: number;    // e.g. 500 for Fe500
  clearCoverBeam: number; // mm
  clearCoverColumn: number; // mm
  mainBarDiaBeam: number; // mm
  mainBarDiaColumn: number; // mm
  stirrupDia: number; // mm
  stirrupLegs: number; // 2 or 4
  maxColumnSteelPct?: number; // IS 456 Cl. 26.5.3.1 default 6.0% (4.0% if IS 13920)
  oneAxisMinEccentricity?: boolean; // IS 456 Cl. 25.4 & ETABS default true
  ductileIS13920?: boolean; // Optional ductile cap (4.0% max col steel)
}
