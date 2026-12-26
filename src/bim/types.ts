import type { SectionShape } from '../types';

export type BimCategory =
  | 'IfcColumn'
  | 'IfcBeam'
  | 'IfcMember'
  | 'IfcSlab'
  | 'IfcFooting'
  | 'IfcWall'
  | 'IfcCurtainWall'
  | 'IfcDoor'
  | 'IfcWindow'
  | 'IfcSpace'
  | 'IfcRoof'
  | 'IfcStair'
  | 'IfcPile'
  | 'IfcDuctSegment'
  | 'IfcPipeSegment'
  | 'IfcCableCarrierSegment'
  | 'IfcAirTerminal';

export type BimDiscipline = 'Structural' | 'Architectural' | 'Foundation' | 'Spatial' | 'MEP';

export type ConstructionPhase =
  | '1-Foundation'
  | '2-Substructure'
  | '3-Superstructure'
  | '4-Envelope'
  | '5-MEP'
  | '6-Interiors';

export const CONSTRUCTION_PHASES: Array<{ id: ConstructionPhase; order: number; label: string }> = [
  { id: '1-Foundation', order: 1, label: '1. Foundation & Piles' },
  { id: '2-Substructure', order: 2, label: '2. Ground / Plinth' },
  { id: '3-Superstructure', order: 3, label: '3. Frame, Slabs & Stairs' },
  { id: '4-Envelope', order: 4, label: '4. Walls, Facade & Roof' },
  { id: '5-MEP', order: 5, label: '5. MEP Systems' },
  { id: '6-Interiors', order: 6, label: '6. Doors, Windows & Spaces' },
];

export type BimLodLevel = 100 | 200 | 300 | 350 | 400 | 500;

export const BIM_LOD_LEVELS: Array<{
  level: BimLodLevel;
  code: string;
  label: string;
  shortLabel: string;
  description: string;
}> = [
  { level: 100, code: 'LOD 100', label: 'Conceptual Massing', shortLabel: 'Mass', description: 'Per-storey vertical mass blocks, gross footprint & envelope volume.' },
  { level: 200, code: 'LOD 200', label: 'Schematic Design', shortLabel: 'Schem', description: 'Approximate prismatic structural frame, slabs, generic wall & roof shells.' },
  { level: 300, code: 'LOD 300', label: 'Detailed Design', shortLabel: 'Detail', description: 'Exact section profiles, polygon slabs, hosted openings, stairs, piles & Pset/Qto.' },
  { level: 350, code: 'LOD 350', label: 'Construction Coordination', shortLabel: 'Coord', description: 'LOD 300 + vertical MEP risers, floor ducts/pipes/trays, diffusers & clash interfaces.' },
  { level: 400, code: 'LOD 400', label: 'Fabrication & Shop Detailing', shortLabel: 'Fab', description: 'LOD 350 + 3D rebar cages, steel plates/bolts, MEP flanges/hangers, purlins & shop marks.' },
  { level: 500, code: 'LOD 500', label: 'As-Built & Handover', shortLabel: 'As-Built', description: 'LOD 400 + asset tags, RFID, manufacturer/warranty/O&M Psets, deviations & COBie export.' },
];

export type BimColorMode =
  | 'category'
  | 'material'
  | 'storey'
  | 'designRatio'
  | 'clash'
  | 'asBuilt';

export type BimViewPreset = 'Iso' | 'Top' | 'Front' | 'Back' | 'Left' | 'Right';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Aabb3 {
  min: Vec3;
  max: Vec3;
}

export interface BimPropertySet {
  name: string;
  properties: Record<string, string | number | boolean>;
}

export interface BimSectionProfile {
  shape: SectionShape;
  width: number; // m
  depth: number; // m
  webThickness?: number; // m
  flangeThickness?: number; // m
  wallThickness?: number; // m
  rootRadius?: number; // m
}

export interface BimElement {
  id: string;
  globalId: string; // 22-char IFC GlobalId
  name: string;
  tag?: string;
  category: BimCategory;
  discipline: BimDiscipline;
  storeyId: string;
  storeyElevation: number; // m
  materialName: string;
  materialType: 'Concrete' | 'Steel' | 'Masonry' | 'Glass' | 'Timber' | 'Space' | 'MEP';
  colorHex: string;
  source: 'structural' | 'foundation' | 'arch' | 'mep' | 'imported';
  phase?: ConstructionPhase;
  phaseOrder?: number;
  linkedFrameId?: string;
  linkedSlabId?: string;
  linkedJointId?: string;
  linkedArchId?: string;
  hostedInWallId?: string;
  // Geometry representations (Y-up in meters, matching Tensora solver coords)
  geomType: 'extrudedMember' | 'slabPolygon' | 'box' | 'wall' | 'openingHosted' | 'spaceBox' | 'roof' | 'stair' | 'pile' | 'mepSegment' | 'mepTerminal';
  start?: Vec3;
  end?: Vec3;
  rollAngleDeg?: number;
  profile?: BimSectionProfile;
  polygonXZ?: Array<{ x: number; z: number }>;
  thickness?: number; // m (for slab/wall/footing/curtain wall)
  boxCenter?: Vec3;
  boxSize?: Vec3;
  // Hosted openings (in local wall coordinates: u along wall from start, v above wall base)
  openings?: Array<{
    id: string;
    uCenter: number;
    vBottom: number;
    width: number;
    height: number;
    kind: 'door' | 'window';
  }>;
  // Wall reference frame for hosted doors/windows
  wallStart?: Vec3;
  wallEnd?: Vec3;
  wallHeight?: number;
  wallThickness?: number;
  openingUCenter?: number;
  openingVBottom?: number;
  openingWidth?: number;
  openingHeight?: number;
  // Parametric Roof / Stair / Pile geometry fields
  roofStyle?: 'flat' | 'gable' | 'shed';
  roofPitchHeight?: number;
  roofOverhang?: number;
  stairOrigin?: { x: number; z: number };
  stairWidth?: number;
  stairRise?: number;
  stairRun?: number;
  stairShape?: 'straight' | 'l-shape' | 'u-shape';
  stairAngleDeg?: number;
  pileCenter?: { x: number; z: number };
  pileDiameter?: number;
  pileLength?: number;
  // MEP fields
  mepSystem?: 'HVAC Supply' | 'HVAC Return' | 'Chilled Water' | 'Domestic Water' | 'Fire Sprinkler' | 'Sanitary' | 'Electrical Tray';
  mepDiameter?: number;
  mepWidth?: number;
  mepHeight?: number;
  assemblyId?: string;
  embodiedCarbonKgCO2e?: number;
  estimatedCostINR?: number;
  // Spatial metadata
  bbox: Aabb3;
  centroid: Vec3;
  // LOD 400 fabrication & LOD 500 as-built / O&M handover
  lodLevel?: BimLodLevel;
  fabrication?: {
    mark: string;
    rebarKg?: number;
    mainBarSpec?: string;
    stirrupSpacingMm?: number;
    weldSpec?: string;
    boltSpec?: string;
    hangerCount?: number;
    flangeCount?: number;
    shopStatus: 'Pending' | 'Detailed' | 'Fabricated' | 'Erected';
  };
  asBuilt?: {
    assetTag: string;
    rfidCode: string;
    manufacturer: string;
    modelNumber: string;
    serialNumber: string;
    installDate: string;
    warrantyEndDate: string;
    expectedLifeYears: number;
    lastInspectionDate: string;
    inspectionStatus: 'Verified' | 'Deviation' | 'Pending';
    deviationMm: number;
    maintenanceFreqMonths: number;
    commissioningStatus: 'Commissioned' | 'In-Test' | 'Not Started';
  };
  // Engineering & BIM data
  designRatio?: number;
  designStatus?: 'Pass' | 'Fail';
  loadBearing: boolean;
  fireRating?: string;
  propertySets: BimPropertySet[];
  quantities: {
    lengthM?: number;
    areaM2?: number;
    volumeM3?: number;
    weightKg?: number;
    perimeterM?: number;
  };
}

export interface BimStorey {
  id: string;
  globalId: string;
  name: string;
  elevation: number; // m
  height: number; // m
  elementIds: string[];
}

export interface BimProjectMetadata {
  projectGlobalId: string;
  siteGlobalId: string;
  buildingGlobalId: string;
  projectName: string;
  siteName: string;
  buildingName: string;
  author: string;
  schema: 'IFC4';
  targetLod: BimLodLevel;
  coordinateSystem: 'Y-Up (Tensora) / Z-Up (IFC Exported)';
}

export interface BimModel {
  metadata: BimProjectMetadata;
  storeys: BimStorey[];
  elements: BimElement[];
  elementMap: Map<string, BimElement>;
  bbox: Aabb3;
  stats: {
    totalElements: number;
    structuralCount: number;
    archCount: number;
    foundationCount: number;
    mepCount: number;
    importedCount: number;
    totalConcreteM3: number;
    totalSteelKg: number;
    totalRebarKg: number;
    totalGrossFloorAreaM2: number;
    totalEmbodiedCarbonKgCO2e: number;
    totalEstimatedCostINR: number;
    targetLod: BimLodLevel;
    assetTaggedCount: number;
    verifiedAsBuiltCount: number;
  };
}

export interface BimArchElement {
  id: string;
  kind: 'wall' | 'curtainWall' | 'door' | 'window' | 'space' | 'roof' | 'stair' | 'pile' | 'duct' | 'pipe' | 'cableTray' | 'airTerminal';
  name: string;
  storeyElevation: number; // m
  assemblyId?: string;
  phase?: ConstructionPhase;
  // For wall / curtainWall:
  start?: { x: number; z: number };
  end?: { x: number; z: number };
  height?: number; // m
  thickness?: number; // m
  materialName?: string;
  fireRating?: string;
  loadBearing?: boolean;
  // For door / window hosted inside a wall:
  hostWallId?: string;
  offsetAlongWall?: number; // m from wall start to opening center
  sillHeight?: number; // m above wall base
  width?: number; // m
  openingHeight?: number; // m
  // For space / room:
  spaceMin?: { x: number; z: number };
  spaceMax?: { x: number; z: number };
  spaceHeight?: number; // m
  occupancy?: string;
  // For parametric roof:
  roofMin?: { x: number; z: number };
  roofMax?: { x: number; z: number };
  roofStyle?: 'flat' | 'gable' | 'shed';
  roofPitchHeight?: number;
  roofOverhang?: number;
  // For parametric stair:
  stairOrigin?: { x: number; z: number };
  stairWidth?: number;
  stairRise?: number;
  stairRun?: number;
  stairShape?: 'straight' | 'l-shape' | 'u-shape';
  stairAngleDeg?: number;
  // For deep pile foundation:
  pileCenter?: { x: number; z: number };
  pileDiameter?: number;
  pileLength?: number;
  // For MEP duct / pipe / cableTray / airTerminal:
  mepStart?: Vec3;
  mepEnd?: Vec3;
  mepSystem?: 'HVAC Supply' | 'HVAC Return' | 'Chilled Water' | 'Domestic Water' | 'Fire Sprinkler' | 'Sanitary' | 'Electrical Tray';
  mepDiameter?: number; // m (pipes)
  mepWidth?: number; // m (ducts/trays)
  mepHeight?: number; // m (ducts/trays)
  // Optional LOD 400/500 overrides edited inline
  assetTag?: string;
  manufacturer?: string;
  inspectionStatus?: 'Verified' | 'Deviation' | 'Pending';
  deviationMm?: number;
}

export interface BimSectionCut {
  xEnabled: boolean;
  xValue: number; // 0..1 normalized across model bbox
  xFlip: boolean;
  yEnabled: boolean;
  yValue: number; // 0..1 normalized
  yFlip: boolean;
  zEnabled: boolean;
  zValue: number; // 0..1 normalized
  zFlip: boolean;
}

export interface BimClash {
  id: string;
  elementAId: string;
  elementAName: string;
  elementACategory: BimCategory;
  elementBId: string;
  elementBName: string;
  elementBCategory: BimCategory;
  type: 'Hard' | 'Clearance';
  severity: 'Critical' | 'Major' | 'Minor';
  penetrationDepthMm: number;
  overlapVolumeM3: number;
  midpoint: Vec3;
  overlapBox: Aabb3;
  pairLabel: string;
  status?: 'New' | 'Active' | 'Approved' | 'Resolved';
}

export interface BimClashMatrix {
  categories: BimCategory[];
  counts: Record<string, Record<string, number>>;
}

export interface BimRevisionSnapshot {
  label: string;
  timestamp: string;
  totalCostINR: number;
  totalCarbonKgCO2e: number;
  totalConcreteM3: number;
  totalSteelKg: number;
  elements: Record<string, { name: string; category: BimCategory; volumeM3: number; hash: string }>;
}

export interface BimDiffResult {
  baselineLabel: string;
  addedIds: string[];
  removedIds: string[];
  modifiedIds: string[];
  addedNames: string[];
  removedNames: string[];
  modifiedNames: string[];
  deltaCostINR: number;
  deltaCarbonKgCO2e: number;
  deltaConcreteM3: number;
  deltaSteelKg: number;
}

export interface BimValidationRule {
  id: string;
  name: string;
  specification: string; // e.g., 'IFC4 / IS 456 / BIM Basis'
  enabled: boolean;
  severity: 'Error' | 'Warning' | 'Info';
  appliesTo: BimCategory[] | 'ALL';
  checkType:
    | 'hasGlobalId'
    | 'hasMaterial'
    | 'hasFireRating'
    | 'hasPositiveVolume'
    | 'hasLoadBearingFlag'
    | 'designRatioOk'
    | 'storeyAssigned'
    | 'hostedOpeningValid'
    | 'noCriticalClashes'
    | 'stairBlondelOk'
    | 'spaceDaylightOk'
    | 'hasPhase'
    | 'hasFabricationMark'
    | 'hasAssetTag'
    | 'asBuiltVerified';
}

export interface BimValidationResult {
  ruleId: string;
  ruleName: string;
  specification: string;
  severity: 'Error' | 'Warning' | 'Info';
  checkedCount: number;
  passedCount: number;
  failedElementIds: string[];
  status: 'PASS' | 'FAIL' | 'SKIP';
  message: string;
}

export interface BimIssue {
  id: string;
  guid: string;
  title: string;
  description: string;
  status: 'Open' | 'In Progress' | 'Resolved' | 'Closed';
  priority: 'Critical' | 'High' | 'Normal' | 'Low';
  type: 'Clash' | 'Design' | 'IDS' | 'Coordination' | 'RFI';
  assignedTo: string;
  createdAt: string;
  elementIds: string[];
  viewpoint?: {
    position: Vec3;
    target: Vec3;
  };
}

export interface BimMeasurePoint {
  x: number;
  y: number;
  z: number;
}

export interface BimImportedResult {
  elements: BimElement[];
  storeys: Array<{ name: string; elevation: number }>;
  archElements: BimArchElement[];
  warnings: string[];
  schemaDetected: string;
  entityCount: number;
}

export type BimEngineKind = 'ts-cleanroom' | 'rust-wasm-module' | 'external-viewer-iframe';

export interface BimEngineStatus {
  kind: BimEngineKind;
  name: string;
  version: string;
  ready: boolean;
  webGpuSupported: boolean;
  wasmSupported: boolean;
  endpointOrUrl?: string;
  notes: string;
}
