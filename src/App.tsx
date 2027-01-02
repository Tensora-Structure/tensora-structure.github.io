const StructuralDetailing = React.lazy(() =>
  import('./components/StructuralDetailing').then((m) => ({ default: m.StructuralDetailing }))
);
import React, { useState, useEffect, useRef, useMemo } from 'react';
import {
  Joint,
  Frame,
  Material,
  Section,
  LoadCase,
  LoadCombination,
  GridSettings,
  DrawingMode,
  ViewMode,
  AnalysisResults,
  SupportType,
  SteelCode,
  ConcreteCode,
  Slab,
  RCDesignSpecs,
} from './types';
import { solveStructure } from './solver';
import {
  autoDesignSlabIS456,
  deriveSlabPanelGeometryAndEdgeCondition,
  getSectionProperties3D,
} from './lib/designEngine';
import { generateProjectTakeoff } from './lib/projectReportEngine';
import { STEEL_CATALOG, STEEL_MATERIAL_PRESETS, CONCRETE_MATERIAL_PRESETS, catalogEntryToSection } from './lib/steelSections';
import { optimizeSteelStructure } from './lib/steelOptimizer';
import { optimizeRccStructure } from './lib/rccOptimizer';
import { generateLateralCoreAndOutriggers, groupShearWallPanels } from './lib/lateralSystemGenerator';
import { calculateFoundationDesign } from './lib/foundationEngine';
import { buildBimModel } from './bim/modelBuilder';
import { buildBimBoqReport } from './bim/bimBoqEngine';
import type { BimArchElement, BimElement, BimIssue } from './bim/types';
import {
  DEFAULT_BIM_MATERIALS,
  DEFAULT_COMPOSITE_ASSEMBLIES,
  type BimCompositeAssembly,
  type BimLibraryMaterial,
} from './bim/materialsAndTypes';
import { shapeToPngBase64 } from './utils/shapeToPng';
import { AuthUser } from './lib/googleAuth';

// Components
import Toolbar from './components/Toolbar';
import Canvas from './components/Canvas';
import PropertyPanel from './components/PropertyPanel';
import { BbsShapeSketch } from './components/BbsShapeSketch';
import { ShearWallDetailing } from './components/ShearWallDetailing';
const BimWorkspace = React.lazy(() => import('./components/BimWorkspace'));
const FoundationWorkspace = React.lazy(() => import('./components/FoundationWorkspace'));
import type { SyncedFoundationOverride } from './components/FoundationWorkspace';

// Icons
import {
  FileText,
  Sparkles,
  FileSpreadsheet,
} from 'lucide-react';

// --- INITIAL CONCRETE & STEEL MATERIALS ---
const INITIAL_MATERIALS: Material[] = [
  {
    id: 'M1',
    name: 'Fe 250 (E250A) Steel (IS 800 Structural)',
    type: 'Steel',
    E: 200, // GPa
    unitWeight: 78.5, // kN/m³
    f_yield_or_c: 250, // MPa
    fu: 410,
    poissonRatio: 0.3,
  },
  {
    id: 'M5',
    name: 'E350 / Fe 490 High-Strength Steel (IS 2062)',
    type: 'Steel',
    E: 200, // GPa
    unitWeight: 78.5, // kN/m³
    f_yield_or_c: 350, // MPa
    fu: 490,
    poissonRatio: 0.3,
  },
  {
    id: 'M2',
    name: 'M25 Concrete (IS 456 Slab/Beam/Col)',
    type: 'Concrete',
    E: 25.0, // GPa (5000 * sqrt(25) MPa = 25000 MPa)
    unitWeight: 25.0, // kN/m³
    f_yield_or_c: 25, // f_ck = 25 MPa
  },
  {
    id: 'M3',
    name: 'M20 Concrete (IS 456 Low-rise)',
    type: 'Concrete',
    E: 22.36, // GPa (5000 * sqrt(20) = 22360 MPa)
    unitWeight: 25.0, // kN/m³
    f_yield_or_c: 20, // f_ck = 20 MPa
  },
  {
    id: 'M4',
    name: 'M30 Concrete (IS 456 High-strength)',
    type: 'Concrete',
    E: 27.38, // GPa (5000 * sqrt(30) = 27386 MPa)
    unitWeight: 25.0, // kN/m³
    f_yield_or_c: 30, // f_ck = 30 MPa
  },
];

// --- INITIAL SECTION DIMENSIONS ---
const INITIAL_SECTIONS: Section[] = [
  {
    id: 'S_SLAB1',
    name: 'Concrete Slab 150mm',
    materialId: 'M2', // M25 concrete
    shape: 'Slab',
    width: 1.0,
    depth: 0.15, // 150mm thickness
  },
  {
    id: 'S1',
    name: 'ISMB 300',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.140, // meters (140mm flange width)
    depth: 0.300, // meters (300mm depth)
    webThickness: 0.0075, // tw (7.5mm web)
    flangeThickness: 0.0124, // tf (12.4mm flange)
    rootRadius: 0.014,
    catalogSource: 'IS 808',
  },
  {
    id: 'S2',
    name: 'Concrete Beam 230x300 (IS 456 Standard)',
    materialId: 'M2',
    shape: 'Rectangular',
    width: 0.23, // 230mm
    depth: 0.30, // 300mm
  },
  {
    id: 'S3',
    name: 'Concrete Column 300x300 (IS 456 Standard)',
    materialId: 'M2',
    shape: 'Rectangular',
    width: 0.30, // 300mm
    depth: 0.30, // 300mm
  },
  {
    id: 'S4',
    name: 'Concrete Column 230x300 (IS 456 Standard 9"x12")',
    materialId: 'M2',
    shape: 'Rectangular',
    width: 0.23, // 230mm
    depth: 0.30, // 300mm
  },
  {
    id: 'S5',
    name: 'ISMB 200',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.100, // 100mm width
    depth: 0.200, // 200mm depth
    webThickness: 0.0057,
    flangeThickness: 0.0108,
    rootRadius: 0.011,
    catalogSource: 'IS 808',
  },
  {
    id: 'S6',
    name: 'ISHB 250',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.250,
    depth: 0.250,
    webThickness: 0.0069,
    flangeThickness: 0.0097,
    rootRadius: 0.012,
    catalogSource: 'IS 808',
  },
  {
    id: 'S7',
    name: 'SHS 150x150x6.0',
    materialId: 'M5',
    shape: 'HollowRect',
    width: 0.150,
    depth: 0.150,
    wallThickness: 0.006,
    isColdFormed: true,
    catalogSource: 'Tata Steel',
  },
  {
    id: 'S8',
    name: 'ISMB 400',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.140,
    depth: 0.400,
    webThickness: 0.0089,
    flangeThickness: 0.0160,
    rootRadius: 0.014,
    catalogSource: 'IS 808',
  },
  {
    id: 'S9',
    name: 'ISHB 350',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.250,
    depth: 0.350,
    webThickness: 0.0083,
    flangeThickness: 0.0116,
    rootRadius: 0.012,
    catalogSource: 'IS 808',
  },
  {
    id: 'S10',
    name: 'Concrete Beam 230x450 (IS 456 Office)',
    materialId: 'M2',
    shape: 'Rectangular',
    width: 0.23,
    depth: 0.45,
  },
  {
    id: 'S11',
    name: 'Concrete Column 300x400 (IS 456 Office)',
    materialId: 'M2',
    shape: 'Rectangular',
    width: 0.30,
    depth: 0.40,
  },
  {
    id: 'S12',
    name: 'ISMB 500',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.180,
    depth: 0.500,
    webThickness: 0.0102,
    flangeThickness: 0.0172,
    rootRadius: 0.017,
    catalogSource: 'IS 808',
  },
  {
    id: 'S13',
    name: 'ISHB 450',
    materialId: 'M1',
    shape: 'I-Shape',
    width: 0.250,
    depth: 0.450,
    webThickness: 0.0098,
    flangeThickness: 0.0137,
    rootRadius: 0.015,
    catalogSource: 'IS 808',
  },
];

// --- INITIAL LOAD CASES ---
const INITIAL_LOAD_CASES: LoadCase[] = [
  {
    id: 'LC1',
    name: 'Dead Load (D)',
    type: 'Dead',
    selfWeightMultiplier: 1.0, // Automatically includes structural self-weight of beams, columns, braces & slabs
  },
  {
    id: 'LC2',
    name: 'Live Load (L)',
    type: 'Live',
    selfWeightMultiplier: 0.0,
  },
  {
    id: 'LC3',
    name: 'Wind Load (W)',
    type: 'Wind',
    selfWeightMultiplier: 0.0,
  },
  {
    id: 'LC4',
    name: 'Seismic Load (Eq)',
    type: 'Quake',
    selfWeightMultiplier: 0.0,
  },
];

// --- INITIAL CODE COMBINATIONS (IS 800 / IS 456) ---
const INITIAL_COMBINATIONS: LoadCombination[] = [
  {
    id: 'COMBO_IS_LIMIT_STATE1',
    name: 'IS Limit State: 1.5D + 1.5L',
    factors: { LC1: 1.5, LC2: 1.5, LC3: 0.0, LC4: 0.0 },
  },
  {
    id: 'COMBO_IS_LIMIT_STATE_DL',
    name: 'IS Limit State: 1.5D',
    factors: { LC1: 1.5, LC2: 0.0, LC3: 0.0, LC4: 0.0 },
  },
  {
    id: 'COMBO_IS_LIMIT_STATE2',
    name: 'IS Limit State: 1.2D + 1.2L + 1.2W',
    factors: { LC1: 1.2, LC2: 1.2, LC3: 1.2, LC4: 0.0 },
  },
  {
    id: 'COMBO_IS_LIMIT_STATE3',
    name: 'IS Limit State: 1.2D + 1.2L + 1.2Eq',
    factors: { LC1: 1.2, LC2: 1.2, LC3: 0.0, LC4: 1.2 },
  },
  {
    id: 'COMBO_IS_LIMIT_STATE4',
    name: 'IS Limit State: 1.5D + 1.5W',
    factors: { LC1: 1.5, LC2: 0.0, LC3: 1.5, LC4: 0.0 },
  },
  {
    id: 'COMBO_IS_LIMIT_STATE5',
    name: 'IS Limit State: 1.5D + 1.5Eq',
    factors: { LC1: 1.5, LC2: 0.0, LC3: 0.0, LC4: 1.5 },
  },
  {
    id: 'COMBO_IS_UPLIFT_W',
    name: 'IS Stability: 0.9D + 1.5W',
    factors: { LC1: 0.9, LC2: 0.0, LC3: 1.5, LC4: 0.0 },
  },
  {
    id: 'COMBO_IS_UPLIFT_EQ',
    name: 'IS Stability: 0.9D + 1.5Eq',
    factors: { LC1: 0.9, LC2: 0.0, LC3: 0.0, LC4: 1.5 },
  },
  {
    id: 'COMBO_IS_SERVICE1',
    name: 'IS Serviceability: 1.0D + 1.0L',
    factors: { LC1: 1.0, LC2: 1.0, LC3: 0.0, LC4: 0.0 },
    isServiceability: true,
  },
];

function computePolygonAreaXZ(pts: { x: number; z?: number }[]): number {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * (b.z || 0) - b.x * (a.z || 0);
  }
  return Math.abs(sum) * 0.5;
}

function computeIS1893SaOverG(T: number, soil: 'I' | 'II' | 'III'): number {
  let saG = 2.5;
  if (soil === 'I') {
    if (T < 0.1) saG = 1.0 + 15 * T;
    else if (T <= 0.40) saG = 2.5;
    else saG = 1.0 / T;
  } else if (soil === 'II') {
    if (T < 0.1) saG = 1.0 + 15 * T;
    else if (T <= 0.55) saG = 2.5;
    else saG = 1.36 / T;
  } else {
    if (T < 0.1) saG = 1.0 + 15 * T;
    else if (T <= 0.67) saG = 2.5;
    else saG = 1.67 / T;
  }
  return Math.max(0.35, saG);
}

// --- PRE-LOADED PORTAL FRAME (DEFAULT) ---
const INITIAL_JOINTS: Joint[] = [
  { id: 'J1', x: 0.0, y: 0.0, support: 'Fixed', loads: [] },
  { id: 'J2', x: 0.0, y: 4.0, support: 'Free', loads: [] },
  { id: 'J3', x: 6.0, y: 4.0, support: 'Free', loads: [] },
  { id: 'J4', x: 6.0, y: 0.0, support: 'Fixed', loads: [] },
];

const INITIAL_FRAMES: Frame[] = [
  {
    id: 'Column_C1',
    nodeI: 'J1',
    nodeJ: 'J2',
    type: 'Column',
    sectionId: 'S6', // ISHB 250 wide-flange column
    loads: [],
  },
  {
    id: 'Beam_B1',
    nodeI: 'J2',
    nodeJ: 'J3',
    type: 'Beam',
    sectionId: 'S1', // ISMB 300 steel beam (roof/deck laterally braced)
    steelOverrides: { unbracedLengthRatioLTB: 0 },
    loads: [
      {
        id: 'L1',
        type: 'UDL',
        direction: 'GlobalY',
        value: 8, // 8 kN/m live load
        loadCaseId: 'LC2',
      },
      {
        id: 'L2',
        type: 'UDL',
        direction: 'GlobalY',
        value: 10, // 10 kN/m dead load
        loadCaseId: 'LC1',
      },
    ],
  },
  {
    id: 'Column_C2',
    nodeI: 'J4',
    nodeJ: 'J3',
    type: 'Column',
    sectionId: 'S6', // ISHB 250 wide-flange column
    loads: [],
  },
];

export default function App({ user, onSignOut }: { user?: AuthUser; onSignOut?: () => void }) {
  // Model state variables
  const [joints, setJoints] = useState<Joint[]>([]);
  const [frames, setFrames] = useState<Frame[]>([]);
  const [slabs, setSlabs] = useState<Slab[]>([]);
  const [materials, setMaterials] = useState<Material[]>(INITIAL_MATERIALS);
  const [sections, setSections] = useState<Section[]>(INITIAL_SECTIONS);
  const [loadCases, setLoadCases] = useState<LoadCase[]>(INITIAL_LOAD_CASES);
  const [combinations, setCombinations] = useState<LoadCombination[]>(INITIAL_COMBINATIONS);
  
  // Viewpoint and Analysis Plane state variables
  const [viewpoint, setViewpoint] = useState<'Top' | 'Front' | 'Side' | '3D'>('Top');
  const [analysisPlane, setAnalysisPlane] = useState<'XZ' | 'XY' | 'ZY'>('XZ');
  
  // Viewport Settings
  const [gridSettings, setGridSettings] = useState<GridSettings>({
    xSpacing: 3,
    xLines: 7,
    ySpacing: 4,
    yLines: 5,
    rigidDiaphragm: true,
  });

  // CAD Modes
  const [drawingMode, setDrawingMode] = useState<DrawingMode>('Select');
  const [viewMode, setViewMode] = useState<ViewMode>('Model');
  const [propertyTab, setPropertyTab] = useState<'selection' | 'sections' | 'combos' | 'grids' | 'calcs' | 'boq' | 'results'>('selection');

  // Load selection context
  const [activeLoadCaseId, setActiveLoadCaseId] = useState<string>('LC2'); // Default to live load case
  const [activeComboId, setActiveComboId] = useState<string>('COMBO_IS_LIMIT_STATE1'); // Default Indian Standard Limit State

  // Selected item context
  const [selectedJointId, setSelectedJointId] = useState<string | null>(null);
  const [selectedFrameId, setSelectedFrameId] = useState<string | null>(null);
  const [selectedFrameIds, setSelectedFrameIds] = useState<string[]>([]);
  const [selectedSlabId, setSelectedSlabId] = useState<string | null>(null);
  const [displayedCaseId, setDisplayedCaseId] = useState<string>('COMBO_IS_LIMIT_STATE1');
  const [showModelExplorer, setShowModelExplorer] = useState<boolean>(true);
  const [showStoriesModal, setShowStoriesModal] = useState<boolean>(false);

  // Full-scale BIM tab persistent workspace state
  const [bimArchElements, setBimArchElements] = useState<BimArchElement[]>([]);
  const [bimImportedElements, setBimImportedElements] = useState<BimElement[]>([]);
  const [bimIssues, setBimIssues] = useState<BimIssue[]>([]);
  const [bimMaterials, setBimMaterials] = useState<BimLibraryMaterial[]>(() => DEFAULT_BIM_MATERIALS);
  const [bimAssemblies, setBimAssemblies] = useState<BimCompositeAssembly[]>(() => DEFAULT_COMPOSITE_ASSEMBLIES);

  // Active Draw Sections (ETABS Properties of Object box)
  const [activeDrawBeamSectionId, setActiveDrawBeamSectionId] = useState<string>('S2');
  const [activeDrawColSectionId, setActiveDrawColSectionId] = useState<string>('S3');
  const [activeDrawBraceSectionId, setActiveDrawBraceSectionId] = useState<string>('S7');

  // Design standard codes (Defaulting to Indian Standards)
  const [steelCode, setSteelCode] = useState<SteelCode>('IS 800 (India) - Recommended');
  const [concreteCode, setConcreteCode] = useState<ConcreteCode>('IS 456 (India) - Recommended');

  // --- LIFTED SLAB, FOOTING & MATERIAL COST STATES ---
  const [slabLx, setSlabLx] = useState<number>(3.5); // short span (m)
  const [slabLy, setSlabLy] = useState<number>(4.5); // long span (m)
  const [slabLiveLoad, setSlabLiveLoad] = useState<number>(2.0); // kN/m²
  const [slabFF, setSlabFF] = useState<number>(1.0); // floor finish kN/m²
  const [slabThickness, setSlabThickness] = useState<number>(125); // mm
  const [slabRebarDia, setSlabRebarDia] = useState<number>(8); // mm rebar

  const [footingP, setFootingP] = useState<number>(350); // Column axial load (kN)
  const [footingSbc, setFootingSbc] = useState<number>(150); // SBC (kN/m²)
  const [footingConcreteGrade, setFootingConcreteGrade] = useState<number>(25); // M25 standard
  const [footingRebarDia, setFootingRebarDia] = useState<number>(12); // mm rebar
  const [footingDepth, setFootingDepth] = useState<number>(350); // mm thickness
  const [foundationType, setFoundationType] = useState<string>('Auto'); // Auto, Isolated, Strip, Raft, Pile
  const [syncedFoundationOverride, setSyncedFoundationOverride] = useState<SyncedFoundationOverride | null>(null);
  
  // Manual dimension overrides
  const [isolatedWidthManual, setIsolatedWidthManual] = useState<number>(0); // 0 means auto
  const [stripWidthManual, setStripWidthManual] = useState<number>(0); // 0 means auto
  const [raftLengthManual, setRaftLengthManual] = useState<number>(0); // 0 means auto
  const [raftWidthManual, setRaftWidthManual] = useState<number>(0); // 0 means auto

  const [concreteRate, setConcreteRate] = useState<number>(6500); // INR per m³
  const [rebarRate, setRebarRate] = useState<number>(65); // INR per kg
  const [structuralSteelRate, setStructuralSteelRate] = useState<number>(75); // INR per kg

  // --- USER CUSTOM IS 456 RC DESIGN SPECIFICATIONS ---
  const [rcConcreteGrade, setRcConcreteGrade] = useState<number>(25); // fck = 25 MPa (M25)
  const [rcSteelGrade, setRcSteelGrade] = useState<number>(500); // fy = 500 MPa (Fe 500)
  const [rcClearCoverBeam, setRcClearCoverBeam] = useState<number>(25); // mm
  const [rcClearCoverColumn, setRcClearCoverColumn] = useState<number>(40); // mm
  const [rcMainBarDiaBeam, setRcMainBarDiaBeam] = useState<number>(16); // mm
  const [rcMainBarDiaColumn, setRcMainBarDiaColumn] = useState<number>(20); // mm
  const [rcStirrupDia, setRcStirrupDia] = useState<number>(8); // mm
  const [rcStirrupLegs, setRcStirrupLegs] = useState<number>(2); // 2-legged
  const [rcDuctileIS13920, setRcDuctileIS13920] = useState<boolean>(false); // IS 13920:2016 ductile detailing toggle

  // Top Dropdown Menu State
  const [activeMenu, setActiveMenu] = useState<string | null>(null);

  // Modal dialog states
  const [showMaterialsModal, setShowMaterialsModal] = useState(false);
  const [showSectionsModal, setShowSectionsModal] = useState(false);
  const [showLoadsModal, setShowLoadsModal] = useState(false);
  const [showCombosModal, setShowCombosModal] = useState(false);
  const [showWindModal, setShowWindModal] = useState(false);
  const [showSeismicModal, setShowSeismicModal] = useState(false);
  const [showReplicateModal, setShowReplicateModal] = useState(false);
  const [showSolverModal, setShowSolverModal] = useState(false);
  const [showDesignPrefsModal, setShowDesignPrefsModal] = useState(false);

  // 1. Wind Parameters (IS 875 Part 3:2015)
  const [windVb, setWindVb] = useState(39); // Basic speed m/s
  const [windK1, setWindK1] = useState(1.0); // risk factor
  const [windK2, setWindK2] = useState(1.0); // height terrain factor
  const [windAutoK2, setWindAutoK2] = useState(true); // auto compute k2 by story height
  const [windK3, setWindK3] = useState(1.0); // topography factor
  const [windK4, setWindK4] = useState(1.0); // cyclonic factor
  const [windCf, setWindCf] = useState(1.2); // force coefficient
  const [windDirection, setWindDirection] = useState<'X' | 'Z'>('X');

  // 2. Seismic Parameters (IS 1893 Part 1:2016)
  const [seismicZone, setSeismicZone] = useState<'II' | 'III' | 'IV' | 'V'>('III');
  const [seismicI, setSeismicI] = useState(1.2); // Importance factor
  const [seismicR, setSeismicR] = useState(5.0); // Response Reduction (SMRF = 5, OMRF = 3)
  const [seismicSoil, setSeismicSoil] = useState<'I' | 'II' | 'III'>('II'); // Type II Medium Soil
  const [seismicDirection, setSeismicDirection] = useState<'X' | 'Z'>('X');

  // Editable Define Modal quick form states
  const [newMatName, setNewMatName] = useState('Fe 300 (E300) Steel');
  const [newMatType, setNewMatType] = useState<'Steel' | 'Concrete'>('Steel');
  const [newMatFy, setNewMatFy] = useState('300');
  const [newMatE, setNewMatE] = useState('200');
  const [modalLcName, setModalLcName] = useState('WL_Z (+Z Wind)');
  const [modalLcType, setModalLcType] = useState<'Dead' | 'Live' | 'Wind' | 'Quake'>('Wind');
  const [modalLcSw, setModalLcSw] = useState('0');

  // 3. Replicate Parameters
  const [repDx, setRepDx] = useState('0.0');
  const [repDy, setRepDy] = useState('3.2');
  const [repDz, setRepDz] = useState('0.0');
  const [repNum, setRepNum] = useState(1);

  // 4. Solver Settings
  const [solverPDelta, setSolverPDelta] = useState(false);
  const [solverCrackedStiffness, setSolverCrackedStiffness] = useState(false);
  const [solverTol, setSolverTol] = useState(1e-5);

  // 5. Design Preferences & Safety Factors
  const [steelGammaM0, setSteelGammaM0] = useState(1.10);
  const [steelGammaM1, setSteelGammaM1] = useState(1.25);
  const [concreteGammaC, setConcreteGammaC] = useState(1.50);
  const [concreteGammaS, setConcreteGammaS] = useState(1.15);

  // Structure Generator Wizard
  const [showWizard, setShowWizard] = useState(false);
  const [wizardType, setWizardType] = useState<'residential' | 'commercial' | 'warehouse'>('residential');
  const [wizardXSpacings, setWizardXSpacings] = useState<string>('5, 5, 5');
  const [wizardZSpacings, setWizardZSpacings] = useState<string>('4, 4');
  const [wizardYSpacings, setWizardYSpacings] = useState<string>('3.2, 3.2, 3.2');
  const [wizardSupport, setWizardSupport] = useState<SupportType>('Fixed');
  const [wizardBeamLoad, setWizardBeamLoad] = useState<number>(15.0); // kN/m

  // Analysis result state
  const [results, setResults] = useState<AnalysisResults>({
    isAnalyzed: false,
    selectedCombinationId: 'COMBO_IS_LIMIT_STATE1',
    displacements: {},
    reactions: {},
    frameForces: {},
  });
  const [isDesigned, setIsDesigned] = useState(false);
  const skipNextResetRef = useRef(false);

  // Modal displays
  const [showDesignReport, setShowDesignReport] = useState(false);

  const [reportTab, setReportTab] = useState<'summary' | 'analysis' | 'shearwall' | 'slab' | 'boq' | 'bbs' | 'detailing'>('summary');

  // Reset stale analysis & design outputs whenever structural geometry, loads, codes, or solver settings change
  // NOTE: Switching activeComboId or displayedCaseId does NOT invalidate multi-case solved results!
  useEffect(() => {
    if (skipNextResetRef.current) {
      skipNextResetRef.current = false;
      return;
    }
    setResults((prev) => ({
      ...prev,
      isAnalyzed: false,
    }));
    setIsDesigned(false);
  }, [
    joints,
    frames,
    slabs,
    materials,
    sections,
    loadCases,
    combinations,
    gridSettings,
    steelCode,
    concreteCode,
    rcConcreteGrade,
    rcSteelGrade,
    rcClearCoverBeam,
    rcClearCoverColumn,
    rcMainBarDiaBeam,
    rcMainBarDiaColumn,
    rcStirrupDia,
    rcStirrupLegs,
    rcDuctileIS13920,
    solverPDelta,
    solverCrackedStiffness,
    solverTol,
    steelGammaM0,
    steelGammaM1,
    concreteGammaC,
    concreteGammaS,
  ]);

  // Instant ETABS-style Load Case / Combination switcher without re-solving DSM equations
  const handleSelectCaseOrCombo = (caseOrComboId: string) => {
    setDisplayedCaseId(caseOrComboId);
    if (combinations.some((c) => c.id === caseOrComboId)) {
      setActiveComboId(caseOrComboId);
    }
    if (results.isAnalyzed && results.caseResults?.[caseOrComboId]) {
      const picked = results.caseResults[caseOrComboId];
      // Preserve envelope governed design checks on each frame
      const mergedFrameForces: typeof picked.frameForces = {};
      for (const fId of Object.keys(picked.frameForces)) {
        mergedFrameForces[fId] = {
          ...picked.frameForces[fId],
          design: results.frameForces[fId]?.design ?? picked.frameForces[fId].design,
        };
      }
      setResults((prev) => ({
        ...prev,
        selectedCombinationId: caseOrComboId,
        displacements: picked.displacements,
        reactions: picked.reactions,
        frameForces: mergedFrameForces,
      }));
    }
  };

  // Shared active RC Design Specifications object
  const rcDesignSpecs: RCDesignSpecs = {
    concreteGrade: rcConcreteGrade,
    steelGrade: rcSteelGrade,
    clearCoverBeam: rcClearCoverBeam,
    clearCoverColumn: rcClearCoverColumn,
    mainBarDiaBeam: rcMainBarDiaBeam,
    mainBarDiaColumn: rcMainBarDiaColumn,
    stirrupDia: rcStirrupDia,
    stirrupLegs: rcStirrupLegs,
    ductileIS13920: rcDuctileIS13920,
  };

  // CAD Action: Run 3D / 2D stiffness analysis solver
  const handleRunAnalysis = () => {
    if (joints.length === 0) {
      alert("Error: Cannot run analysis. The model is empty. Please add joints and frames, or select 'demo models' from the top menu to load a pre-built structure.");
      return;
    }
    try {
      const solverResults = solveStructure(
        joints,
        frames,
        slabs,
        materials,
        sections,
        loadCases,
        combinations,
        activeComboId,
        steelCode,
        concreteCode,
        rcDesignSpecs,
        {
          pDelta: solverPDelta,
          useCrackedStiffness: solverCrackedStiffness,
          tolerance: solverTol,
          analysisPlane: viewpoint === '3D' ? '3D' : analysisPlane,
          rigidDiaphragm: Boolean(gridSettings.rigidDiaphragm),
          runModal: true,
          runAllCombinations: true,
        },
        {
          steelGammaM0,
          steelGammaM1,
          concreteGammaC,
          concreteGammaS,
        }
      );
      if (solverResults.error) {
        alert(`Solver failed: ${solverResults.error}`);
        return;
      }
      setResults(solverResults);
      setDisplayedCaseId(solverResults.selectedCombinationId || activeComboId);
      setPropertyTab('results');
      setViewMode('Deflection');
    } catch (e: unknown) {
      alert(`Solver failed: ${(e as Error)?.message || 'Check structural stability'}`);
    }
  };

  // IS 875 Auto-Assignment of Masonry Wall Loads on Beams
  // Structural beam self-weight is automatically applied by the solver via LC1 (selfWeightMultiplier = 1.0).
  const handleAutoAssignIS875Loads = (params: {
    wallThickness: number;
    storeyHeight: number;
    masonryDensity: number;
  }) => {
    const wallLoad = Number(((params.wallThickness / 1000) * params.masonryDensity * params.storeyHeight).toFixed(2));

    let assignedCount = 0;
    const updatedFrames = frames.map((frame) => {
      if (frame.type !== 'Beam') return frame;
      assignedCount++;

      // Remove prior auto-assigned and manual wall UDLs without wiping commercial steel floor dead/live loads
      const frameSec = sections.find((s) => s.id === frame.sectionId);
      const frameMat = frameSec ? materials.find((m) => m.id === frameSec.materialId) : undefined;
      const isConcreteBeam = frameMat?.type === 'Concrete';
      const otherLoads = frame.loads.filter((load) => {
        if (load.id.startsWith('IS875_WALL_') || load.id.startsWith('WallUDL_')) return false;
        if (
          isConcreteBeam &&
          load.loadCaseId === 'LC1' &&
          (load.id.startsWith('L_BX') || load.id.startsWith('L_BZ'))
        ) {
          return false;
        }
        return true;
      });
      const newWallLoad = {
        id: `IS875_WALL_${frame.id}_${Date.now()}`,
        type: 'UDL' as const,
        direction: 'GlobalY' as const,
        value: wallLoad,
        loadCaseId: 'LC1',
      };

      return {
        ...frame,
        loads: [...otherLoads, newWallLoad],
      };
    });

    setFrames(updatedFrames);
    alert(`Auto-assigned IS 875 Masonry Wall Load (${wallLoad.toFixed(2)} kN/m) in LC1 to ${assignedCount} beams.\n(Beam self-weight is automatically included via Dead Load multiplier.)`);
  };

  // ETABS-style Automated Steel Section Optimizer (Design -> Re-analyze -> Converge)
  const handleOptimizeSteel = () => {
    if (joints.length === 0 || frames.length === 0) {
      alert('Please build a structural model before optimizing steel sections.');
      return;
    }
    const steelFramesCount = frames.filter((f) => {
      const s = sections.find((sec) => sec.id === f.sectionId);
      const m = s ? materials.find((mat) => mat.id === s.materialId) : undefined;
      return m?.type !== 'Concrete';
    }).length;
    if (steelFramesCount === 0) {
      alert('No structural steel members found to optimize. Assign steel sections (e.g. ISMB, ISHB, SHS) first.');
      return;
    }

    const opt = optimizeSteelStructure({
      joints,
      frames,
      slabs,
      materials,
      sections,
      loadCases,
      combinations,
      activeComboId,
      steelCode,
      concreteCode,
      designSpecs: rcDesignSpecs,
      solverOptions: {
        pDelta: solverPDelta,
        useCrackedStiffness: solverCrackedStiffness,
        tolerance: solverTol,
        analysisPlane: viewpoint === '3D' ? '3D' : analysisPlane,
        rigidDiaphragm: Boolean(gridSettings.rigidDiaphragm),
        runModal: true,
        runAllCombinations: true,
      },
      safetyFactors: {
        steelGammaM0,
        steelGammaM1,
        concreteGammaC,
        concreteGammaS,
      },
      targetMaxRatio: 0.90,
      allowDownsize: true,
    });

    skipNextResetRef.current = true;
    setMaterials(opt.materials);
    setSections(opt.sections);
    setFrames(opt.frames);
    setResults(opt.results);
    setDisplayedCaseId(opt.results.selectedCombinationId || activeComboId);
    setIsDesigned(true);
    setViewMode('Design');
    setPropertyTab('results');

    const failingSteel = opt.frames.filter((f) => {
      const s = opt.sections.find((sec) => sec.id === f.sectionId);
      const m = s ? opt.materials.find((mat) => mat.id === s.materialId) : undefined;
      const d = opt.results.frameForces[f.id]?.design;
      return m?.type !== 'Concrete' && (d?.status === 'Fail' || (d?.ratio ?? 0) > 1.0);
    });
    const anyFail = failingSteel.length > 0;
    const otherRccFails = opt.frames.filter((f) => {
      const s = opt.sections.find((sec) => sec.id === f.sectionId);
      const m = s ? opt.materials.find((mat) => mat.id === s.materialId) : undefined;
      const d = opt.results.frameForces[f.id]?.design;
      return m?.type === 'Concrete' && (d?.status === 'Fail' || (d?.ratio ?? 0) > 1.0);
    }).length;
    const changedSummary = opt.changedMembers.length > 0
      ? opt.changedMembers.slice(0, 8).map((c) => `• ${c.frameId}: ${c.oldSectionName} -> ${c.newSectionName} (U.C. ${(c.newRatio * 100).toFixed(0)}%)`).join('\n')
      : 'All steel members already near optimum.';
    const steelRemedySummary = anyFail
      ? `\n\nRecommended Engineering Solution (${failingSteel.length} member(s) still red):\n• ${opt.results.frameForces[failingSteel[0].id]?.design?.remedyNote || 'Step to welded BOX mega-column, add bracing/outriggers (IS 1893:2016), or use composite CFST column (IS 11384:1985).'}`
      : '';
    const tallStlRecs = opt.results.tallBuildingSummary?.recommendations?.slice(0, 3) || [];
    const tallStlSummary = tallStlRecs.length > 0 ? `\n\nIS 16700 / IS 1893 / IS 875 Checks:\n${tallStlRecs.map((r) => `• ${r}`).join('\n')}` : '';
    const steelOverrideCount = frames.filter((f) => {
      const s = sections.find((sec) => sec.id === f.sectionId);
      const m = s ? materials.find((mat) => mat.id === s.materialId) : undefined;
      return m?.type !== 'Concrete' && f.steelOverrides && Object.values(f.steelOverrides).some((v) => v !== undefined && v !== 0);
    }).length;
    const outriggerCount = frames.filter((f) => f.id.startsWith('OUT_')).length;
    const overrideNote = (steelOverrideCount > 0 || outriggerCount > 0)
      ? `\nUser Priority: ${steelOverrideCount} steel override member(s) kept as constraints${outriggerCount > 0 ? `, ${outriggerCount} OUT_* outrigger(s) protected from downsizing` : ''}.`
      : '';
    alert(
      `IS 800 / IS 2062 (E250–E450) Steel Auto-Optimizer finished in ${opt.iterations} DSM pass(es) (${!anyFail ? 'All Steel PASS <= 1.00 — red cleared' : `${failingSteel.length} member(s) hit max welded BOX/E450 limit`}):${overrideNote}\n${changedSummary}${steelRemedySummary}${tallStlSummary}${otherRccFails > 0 ? `\n\nNote: ${otherRccFails} RCC member(s) still fail — click "Optimize RCC" as well.` : ''}`
    );
  };

  // IS 456 Automated RCC Section Optimizer (Replaces failing RCC members with standard Indian sizes & grades)
  const handleOptimizeRcc = () => {
    if (joints.length === 0 || frames.length === 0) {
      alert('Please build a structural model before optimizing RCC sections.');
      return;
    }
    const rccFramesCount = frames.filter((f) => {
      const s = sections.find((sec) => sec.id === f.sectionId);
      const m = s ? materials.find((mat) => mat.id === s.materialId) : undefined;
      return m?.type === 'Concrete';
    }).length;
    if (rccFramesCount === 0) {
      alert('No RCC (Concrete) members found to optimize. Assign concrete sections (e.g. M20/M25/M30 Rectangular or Circular) first.');
      return;
    }

    const opt = optimizeRccStructure({
      joints,
      frames,
      slabs,
      materials,
      sections,
      loadCases,
      combinations,
      activeComboId,
      steelCode,
      concreteCode,
      designSpecs: rcDesignSpecs,
      solverOptions: {
        pDelta: solverPDelta,
        useCrackedStiffness: solverCrackedStiffness,
        tolerance: solverTol,
        analysisPlane: viewpoint === '3D' ? '3D' : analysisPlane,
        rigidDiaphragm: Boolean(gridSettings.rigidDiaphragm),
        runModal: true,
        runAllCombinations: true,
      },
      safetyFactors: {
        steelGammaM0,
        steelGammaM1,
        concreteGammaC,
        concreteGammaS,
      },
      targetMaxRatio: 0.88,
      allowDownsize: false,
      allowGradeUpgrade: true,
    });

    skipNextResetRef.current = true;
    setMaterials(opt.materials);
    setSections(opt.sections);
    setFrames(opt.frames);
    setResults(opt.results);
    setDisplayedCaseId(opt.results.selectedCombinationId || activeComboId);
    setIsDesigned(true);
    setViewMode('Design');
    setPropertyTab('results');

    const otherSteelFails = opt.frames.filter((f) => {
      const s = opt.sections.find((sec) => sec.id === f.sectionId);
      const m = s ? opt.materials.find((mat) => mat.id === s.materialId) : undefined;
      return m?.type !== 'Concrete' && (opt.results.frameForces[f.id]?.design?.ratio ?? 0) > 1.0;
    }).length;
    const breakdown = `Rebar %/Detailing only: ${opt.rebarOnlyCount} | Grade + Rebar %: ${opt.gradeOnlyCount} | Size + Grade + Rebar %: ${opt.resizedCount}`;
    const changedSummary = opt.changedMembers.length > 0
      ? opt.changedMembers
          .slice(0, 10)
          .map((c) => `• ${c.frameId} [${c.action}]: ${c.oldSectionName} (${c.oldPtPct.toFixed(2)}%, ${(c.oldRatio * 100).toFixed(0)}%) -> ${c.newSectionName} (${c.newPtPct.toFixed(2)}%, ${(c.newRatio * 100).toFixed(0)}%)`)
          .join('\n') + (opt.changedMembers.length > 10 ? `\n…and ${opt.changedMembers.length - 10} more member(s).` : '')
      : 'All RCC members already PASS IS 456 / IS 13920 checks!';
    const remedySummary = opt.unsolvedMembers.length > 0
      ? `\n\nAction Required (${opt.unsolvedMembers.length} member(s) stayed red at codal limit):\n` +
        Array.from(new Set(opt.unsolvedMembers.map((u) => `• ${u.memberType}: ${u.remedyNote}`))).slice(0, 4).join('\n')
      : '';
    const tallRccRecs = opt.results.tallBuildingSummary?.recommendations?.slice(0, 4) || [];
    const tallRccSummary = tallRccRecs.length > 0 ? `\n\nIS 16700 / IS 1893 / IS 13920 Checks:\n${tallRccRecs.map((r) => `• ${r}`).join('\n')}` : '';
    const rcOverrideCount = frames.filter((f) => f.rcOverrides && Object.values(f.rcOverrides).some((v) => v !== undefined)).length;
    const couplerCount = frames.filter((f) => Boolean(f.rcOverrides?.useCouplersIS16172)).length;
    const rcPriorityNote = rcOverrideCount > 0
      ? `\nUser Priority: ${rcOverrideCount} member(s) with manual rcOverrides preserved (${couplerCount} with IS 16172 couplers explicitly enabled).`
      : '';
    alert(
      `Indian Code RCC Optimizer (IS 456 / IS 13920 / SP 16 / SP 34 / IS 16172 / IS 10262 / IS 16700) — ${opt.iterations} DSM pass(es):\n${breakdown}${rcPriorityNote}\nStatus: ${opt.remainingFailCount === 0 ? 'All RCC Members PASS — red cleared!' : `${opt.remainingFailCount} member(s) still exceed codal limits`}\n\n${changedSummary}${remedySummary}${tallRccSummary}${otherSteelFails > 0 ? `\n\nNote: ${otherSteelFails} Steel member(s) still fail — click "Optimize Steel" as well.` : ''}`
    );
  };

  // Unified 1-click optimizer to clear BOTH failing RCC and Steel red members (P-M / LTB > 1.00) in the live model
  const handleOptimizeAllRed = () => {
    if (joints.length === 0 || frames.length === 0) return;
    let curFrames = frames;
    let curSections = sections;
    let curMaterials = materials;
    let curResults = results;
    const solverOpts = {
      pDelta: solverPDelta,
      useCrackedStiffness: solverCrackedStiffness,
      tolerance: solverTol,
      analysisPlane: viewpoint === '3D' ? ('3D' as const) : analysisPlane,
      rigidDiaphragm: Boolean(gridSettings.rigidDiaphragm),
      runModal: true,
      runAllCombinations: true,
    };
    const safety = { steelGammaM0, steelGammaM1, concreteGammaC, concreteGammaS };
    const rccCount = curFrames.filter((f) => {
      const s = curSections.find((sec) => sec.id === f.sectionId);
      const m = s ? curMaterials.find((mat) => mat.id === s.materialId) : undefined;
      return m?.type === 'Concrete';
    }).length;
    const steelCount = curFrames.length - rccCount;
    let rccChanged = 0;
    let steelChanged = 0;

    if (rccCount > 0) {
      const rOpt = optimizeRccStructure({
        joints, frames: curFrames, slabs, materials: curMaterials, sections: curSections,
        loadCases, combinations, activeComboId, steelCode, concreteCode,
        designSpecs: rcDesignSpecs, solverOptions: solverOpts, safetyFactors: safety,
        targetMaxRatio: 0.88, allowDownsize: false, allowGradeUpgrade: true,
      });
      curFrames = rOpt.frames;
      curSections = rOpt.sections;
      curMaterials = rOpt.materials;
      curResults = rOpt.results;
      rccChanged = rOpt.changedMembers.length;
    }
    if (steelCount > 0) {
      const sOpt = optimizeSteelStructure({
        joints, frames: curFrames, slabs, materials: curMaterials, sections: curSections,
        loadCases, combinations, activeComboId, steelCode, concreteCode,
        designSpecs: rcDesignSpecs, solverOptions: solverOpts, safetyFactors: safety,
        targetMaxRatio: 0.90, allowDownsize: false,
      });
      curFrames = sOpt.frames;
      curSections = sOpt.sections;
      curMaterials = sOpt.materials;
      curResults = sOpt.results;
      steelChanged = sOpt.changedMembers.length;
    }

    skipNextResetRef.current = true;
    setMaterials(curMaterials);
    setSections(curSections);
    setFrames(curFrames);
    setResults(curResults);
    setDisplayedCaseId(curResults.selectedCombinationId || activeComboId);
    setIsDesigned(true);
    setViewMode('Design');
    setPropertyTab('results');

    const remainingRed = curFrames.filter((f) => {
      const d = curResults.frameForces[f.id]?.design;
      return d && (d.status === 'Fail' || d.ratio > 1.0);
    });
    if (remainingRed.length === 0) {
      alert(`All red members cleared! (RCC updated: ${rccChanged}, Steel updated: ${steelChanged}). Every member now has P-M / LTB Ratio <= 1.00.`);
    } else {
      const notes = Array.from(
        new Set(remainingRed.map((f) => curResults.frameForces[f.id]?.design?.remedyNote).filter(Boolean))
      ).slice(0, 3);
      alert(
        `Updated RCC: ${rccChanged}, Steel: ${steelChanged}. ${remainingRed.length} member(s) still exceed codal limits (P-M / LTB > 1.00):\n` +
        remainingRed.slice(0, 6).map((f) => `• ${f.id}: ${(curResults.frameForces[f.id]?.design?.ratio ?? 0).toFixed(2)}`).join('\n') +
        (notes.length > 0 ? `\n\nRecommended action:\n${notes.map((n) => `• ${n}`).join('\n')}` : '')
      );
    }
  };

  // IS 13920 / IS 16700 Balanced RCC Shear-Wall Core Generator (pure shear walls preferred over braces for RCC)
  const handleAddLateralCore = () => {
    if (joints.length === 0 || frames.length === 0) {
      alert('Please build a structural model before adding RCC shear walls / core.');
      return;
    }
    const baseFramesOnly = frames.filter((f) => !f.id.startsWith('SW_') && !f.id.startsWith('OUT_'));
    const rccCount = baseFramesOnly.filter((f) => {
      const s = sections.find((sec) => sec.id === f.sectionId);
      return materials.find((m) => m.id === s?.materialId)?.type === 'Concrete';
    }).length;
    const steelCount = baseFramesOnly.filter((f) => {
      const s = sections.find((sec) => sec.id === f.sectionId);
      return materials.find((m) => m.id === s?.materialId)?.type === 'Steel';
    }).length;
    const isSteelBuilding = steelCount > rccCount;
    const levels = Array.from(new Set<number>(joints.map((j) => Number(j.y.toFixed(2))))).sort((a, b) => a - b);
    const numStories = Math.max(0, levels.length - 1);
    const totalHeightM = levels.length >= 2 ? levels[levels.length - 1] - levels[0] : 0;

    let includeSteelOutriggers = false;
    if (isSteelBuilding) {
      includeSteelOutriggers = numStories >= 12;
    } else if (numStories >= 20 && totalHeightM >= 65) {
      includeSteelOutriggers = window.confirm(
        `This RCC structure is ${numStories} storeys (${totalHeightM.toFixed(1)} m tall).\n\nClick OK to add RCC Shear Walls + optional steel outrigger/belt trusses (IS 16700 hybrid core+outrigger).\nClick Cancel to add pure RCC Shear Walls & boundary piers ONLY (recommended, no steel braces).`
      );
    }

    const gen = generateLateralCoreAndOutriggers({
      joints,
      frames,
      sections,
      materials,
      addPerimeterBalancingWalls: true,
      addOutriggers: includeSteelOutriggers,
    });
    if (gen.addedWallStruts === 0 && gen.addedOutriggers === 0) {
      alert(gen.summary);
      return;
    }
    setMaterials(gen.materials);
    setSections(gen.sections);
    setFrames(gen.frames);
    alert(`${gen.summary}\n\nNow click "run analysis" (enable Cracked Stiffness & P-Delta in Solver Options for tall buildings) to verify H/500 wind drift, 0.004h seismic drift, θ, and torsion.`);
  };

  // CAD Action: Perform code member design checking (IS 800 / IS 456)
  const handleRunDesignChecks = () => {
    if (!results.isAnalyzed) {
      alert("Error: Direct Stiffness Method (DSM) structural analysis must be run first.\n\nPlease click 'run analysis' in the top toolbar first before running member design checks.");
      return;
    }
    setIsDesigned(true);
    setViewMode('Design');
    setPropertyTab('results');
  };

  const bimFdnReport = useMemo(() => {
    if (viewMode !== 'BIM' || !joints.some((j) => j.support && j.support !== 'Free')) return null;
    return calculateFoundationDesign(
      joints,
      frames,
      results,
      footingP,
      footingSbc,
      footingConcreteGrade,
      footingRebarDia,
      footingDepth,
      foundationType,
      isolatedWidthManual,
      stripWidthManual,
      raftLengthManual,
      raftWidthManual,
      sections,
      rcSteelGrade
    );
  }, [
    viewMode,
    joints,
    frames,
    results,
    footingP,
    footingSbc,
    footingConcreteGrade,
    footingRebarDia,
    footingDepth,
    foundationType,
    isolatedWidthManual,
    stripWidthManual,
    raftLengthManual,
    raftWidthManual,
    sections,
    rcSteelGrade,
  ]);

  const bimTakeoffBbsRows = useMemo(() => {
    if (viewMode !== 'BIM') return [];
    return generateProjectTakeoff({
      joints,
      frames,
      slabs,
      loadCases,
      materials,
      sections,
      results,
      rcDesignSpecs,
      slabLx,
      slabLy,
      slabLiveLoad,
      slabFF,
      slabThickness,
      slabRebarDia,
      footingP,
      footingSbc,
      footingConcreteGrade,
      footingRebarDia,
      footingDepth,
      foundationType,
      isolatedWidthManual,
      stripWidthManual,
      raftLengthManual,
      raftWidthManual,
      concreteRate,
      rebarRate,
      structuralSteelRate,
      customFoundationBbsOverride: syncedFoundationOverride || undefined,
    }).bbsRows;
  }, [
    viewMode,
    joints,
    frames,
    slabs,
    loadCases,
    materials,
    sections,
    results,
    rcConcreteGrade,
    rcSteelGrade,
    rcClearCoverBeam,
    rcClearCoverColumn,
    rcMainBarDiaBeam,
    rcMainBarDiaColumn,
    rcStirrupDia,
    rcStirrupLegs,
    rcDuctileIS13920,
    slabLx,
    slabLy,
    slabLiveLoad,
    slabFF,
    slabThickness,
    slabRebarDia,
    footingP,
    footingSbc,
    footingConcreteGrade,
    footingRebarDia,
    footingDepth,
    foundationType,
    isolatedWidthManual,
    stripWidthManual,
    raftLengthManual,
    raftWidthManual,
    concreteRate,
    rebarRate,
    structuralSteelRate,
    syncedFoundationOverride,
  ]);

  // CAD Action: Reset structural model
  const handleClearAll = () => {
    setJoints([]);
    setFrames([]);
    setSlabs([]);
    setSyncedFoundationOverride(null);
    setSelectedJointId(null);
    setSelectedFrameId(null);
    setSelectedFrameIds([]);
    setSelectedSlabId(null);
    setIsDesigned(false);
    setResults({
      isAnalyzed: false,
      selectedCombinationId: activeComboId,
      displacements: {},
      reactions: {},
      frameForces: {},
    });
  };

  // CAD Action: Load pre-designed demo models
  const handleLoadDemo = (type: 'portal' | 'multiStory' | 'bridge') => {
    setSelectedJointId(null);
    setSelectedFrameId(null);
    setSelectedFrameIds([]);
    setSelectedSlabId(null);
    setSlabs([]);
    setSyncedFoundationOverride(null);
    setIsDesigned(false);

    if (type === 'portal') {
      setJoints(INITIAL_JOINTS);
      setFrames(INITIAL_FRAMES);
    } else if (type === 'multiStory') {
      // 3-story, 2-bay concrete office building frame
      const storyHeight = 3.5;
      const bayWidth = 5.0;

      const newJoints: Joint[] = [];
      const newFrames: Frame[] = [];

      // Create joints grid
      for (let story = 0; story <= 3; story++) {
        for (let bay = 0; bay <= 2; bay++) {
          const id = `J_S${story}_B${bay}`;
          const isBase = story === 0;
          newJoints.push({
            id,
            x: bay * bayWidth,
            y: story * storyHeight,
            support: isBase ? 'Fixed' : 'Free',
            loads: [],
          });
        }
      }

      // Create members (Columns and Beams)
      let beamCount = 1;
      let colCount = 1;

      for (let story = 1; story <= 3; story++) {
        for (let bay = 0; bay <= 2; bay++) {
          // Columns below
          const idNodeBelow = `J_S${story - 1}_B${bay}`;
          const idNodeCurrent = `J_S${story}_B${bay}`;
          newFrames.push({
            id: `Column_C${colCount++}`,
            nodeI: idNodeBelow,
            nodeJ: idNodeCurrent,
            type: 'Column',
            sectionId: 'S11', // concrete column 300x400 (IS 456 Office)
            loads: [],
          });

          // Horizontal beams
          if (bay > 0) {
            const idNodePrev = `J_S${story}_B${bay - 1}`;
            const bId = beamCount++;
            newFrames.push({
              id: `Beam_B${bId}`,
              nodeI: idNodePrev,
              nodeJ: idNodeCurrent,
              type: 'Beam',
              sectionId: 'S10', // concrete beam 230x450 (IS 456 Office)
              loads: [
                {
                  id: `L_B${bId}_D`,
                  type: 'UDL',
                  direction: 'GlobalY',
                  value: 12.0, // office dead + partition loads
                  loadCaseId: 'LC1',
                },
                {
                  id: `L_B${bId}_L`,
                  type: 'UDL',
                  direction: 'GlobalY',
                  value: 10.0, // office live load
                  loadCaseId: 'LC2',
                },
              ],
            });
          }
        }
      }

      // Apply a lateral wind load on the left joints at roof and upper floors
      const roofLeftNode = newJoints.find((j) => j.id === 'J_S3_B0');
      if (roofLeftNode) {
        roofLeftNode.loads.push({ fx: 40.0, fy: 0, mz: 0, loadCaseId: 'LC3' }); // 40kN horizontal wind load
      }
      const floor2LeftNode = newJoints.find((j) => j.id === 'J_S2_B0');
      if (floor2LeftNode) {
        floor2LeftNode.loads.push({ fx: 25.0, fy: 0, mz: 0, loadCaseId: 'LC3' });
      }

      setJoints(newJoints);
      setFrames(newFrames);

    } else if (type === 'bridge') {
      // Continuous highway steel truss bridge spans (12m span total)
      const newJoints: Joint[] = [
        { id: 'T_A0', x: 0.0, y: 0.0, support: 'Fixed', loads: [] },
        { id: 'T_A1', x: 3.0, y: 0.0, support: 'Free', loads: [] },
        { id: 'T_A2', x: 6.0, y: 0.0, support: 'Pinned', loads: [] }, // continuous center support
        { id: 'T_A3', x: 9.0, y: 0.0, support: 'Free', loads: [] },
        { id: 'T_A4', x: 12.0, y: 0.0, support: 'RollerX', loads: [] },

        // Top chord joints
        { id: 'T_B0', x: 1.5, y: 2.0, support: 'Free', loads: [] },
        { id: 'T_B1', x: 4.5, y: 2.0, support: 'Free', loads: [] },
        { id: 'T_B2', x: 7.5, y: 2.0, support: 'Free', loads: [] },
        { id: 'T_B3', x: 10.5, y: 2.0, support: 'Free', loads: [] },
      ];

      // Diagonals, Top, and Bottom chords
      const newFrames: Frame[] = [
        // Bottom chords
        { id: 'Chord_B01', nodeI: 'T_A0', nodeJ: 'T_A1', type: 'Beam', sectionId: 'S1', loads: [] },
        { id: 'Chord_B12', nodeI: 'T_A1', nodeJ: 'T_A2', type: 'Beam', sectionId: 'S1', loads: [] },
        { id: 'Chord_B23', nodeI: 'T_A2', nodeJ: 'T_A3', type: 'Beam', sectionId: 'S1', loads: [] },
        { id: 'Chord_B34', nodeI: 'T_A3', nodeJ: 'T_A4', type: 'Beam', sectionId: 'S1', loads: [] },

        // Top chords
        { id: 'Chord_T01', nodeI: 'T_B0', nodeJ: 'T_B1', type: 'Beam', sectionId: 'S1', loads: [] },
        { id: 'Chord_T12', nodeI: 'T_B1', nodeJ: 'T_B2', type: 'Beam', sectionId: 'S1', loads: [] },
        { id: 'Chord_T23', nodeI: 'T_B2', nodeJ: 'T_B3', type: 'Beam', sectionId: 'S1', loads: [] },

        // Diagonals & Verticals
        { id: 'Diag_D1', nodeI: 'T_A0', nodeJ: 'T_B0', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D2', nodeI: 'T_B0', nodeJ: 'T_A1', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D3', nodeI: 'T_A1', nodeJ: 'T_B1', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D4', nodeI: 'T_B1', nodeJ: 'T_A2', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D5', nodeI: 'T_A2', nodeJ: 'T_B2', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D6', nodeI: 'T_B2', nodeJ: 'T_A3', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D7', nodeI: 'T_A3', nodeJ: 'T_B3', type: 'Brace', sectionId: 'S1', loads: [] },
        { id: 'Diag_D8', nodeI: 'T_B3', nodeJ: 'T_A4', type: 'Brace', sectionId: 'S1', loads: [] },
      ];

      // Traffic loads on bottom joints
      newJoints.find((j) => j.id === 'T_A1')?.loads.push({ fx: 0, fy: -80, mz: 0, loadCaseId: 'LC2' }); // heavy vehicle
      newJoints.find((j) => j.id === 'T_A3')?.loads.push({ fx: 0, fy: -60, mz: 0, loadCaseId: 'LC2' });

      setJoints(newJoints);
      setFrames(newFrames);
    }
    setViewpoint('Front');
    setAnalysisPlane('XY');
  };

  // CAD Action: Generate custom structure from wizard
  const handleGenerateWizardStructure = () => {
    const newJoints: Joint[] = [];
    const newFrames: Frame[] = [];
    const newSlabs: Slab[] = [];
    const parseSpacings = (str: string, defaultVal: number) => {
      const parts = str.split(',').map(s => parseFloat(s.trim()));
      const valid = parts.filter(n => !isNaN(n) && n > 0);
      return valid.length > 0 ? valid : [defaultVal];
    };
    const xSpacings = parseSpacings(wizardXSpacings, 5);
    const ySpacings = parseSpacings(wizardYSpacings, 3);
    const zSpacings = parseSpacings(wizardZSpacings, 4);

    const xCoords = [0];
    xSpacings.forEach(s => xCoords.push(xCoords[xCoords.length - 1] + s));
    const yCoords = [0];
    ySpacings.forEach(s => yCoords.push(yCoords[yCoords.length - 1] + s));
    const zCoords = [0];
    zSpacings.forEach(s => zCoords.push(zCoords[zCoords.length - 1] + s));

    const wizardBays = xSpacings.length;
    const wizardZBays = zSpacings.length;
    const wizardStories = ySpacings.length;

    // Clear selections & results
    setSelectedJointId(null);
    setSelectedFrameId(null);
    setSelectedFrameIds([]);
    setSelectedSlabId(null);
    setIsDesigned(false);
    setSyncedFoundationOverride(null);
    setResults({
      isAnalyzed: false,
      selectedCombinationId: activeComboId,
      displacements: {},
      reactions: {},
      frameForces: {},
    });

    if (wizardType === 'residential') {
      // Residential Concrete Frame in 3D
      // Generate joints grid in 3D (X, Y, Z)
      for (let story = 0; story <= wizardStories; story++) {
        for (let bay = 0; bay <= wizardBays; bay++) {
          for (let zBay = 0; zBay <= wizardZBays; zBay++) {
            const id = `Node_S${story}_X${bay}_Z${zBay}`;
            const isBase = story === 0;
            const newJoint: Joint = {
              id,
              x: xCoords[bay],
              y: yCoords[story],
              z: zCoords[zBay],
              support: isBase ? wizardSupport : 'Free',
              loads: [],
            };

            // Wind lateral loads (applied at exterior windward nodes)
            if (story > 0) {
              const tribY = story === wizardStories
                ? ySpacings[story - 1] / 2
                : (ySpacings[story - 1] + ySpacings[story]) / 2;
              const tribZ = zBay === 0
                ? zSpacings[0] / 2
                : zBay === wizardZBays
                  ? zSpacings[wizardZBays - 1] / 2
                  : (zSpacings[zBay - 1] + zSpacings[zBay]) / 2;

              // Wind pressure ~ 1.2 kN/m2 per IS 875 Part 3 (applied on primary X windward face in LC3)
              const windFx = bay === 0 ? 1.2 * tribZ * tribY : 0;
              if (windFx > 0) {
                newJoint.loads.push({ fx: windFx, fy: 0, fz: 0, mz: 0, loadCaseId: 'LC3' });
              }
            }

            newJoints.push(newJoint);
          }
        }
      }

      // Generate members
      let beamCount = 1;
      let colCount = 1;
      for (let story = 1; story <= wizardStories; story++) {
        for (let bay = 0; bay <= wizardBays; bay++) {
          for (let zBay = 0; zBay <= wizardZBays; zBay++) {
            const idNodeBelow = `Node_S${story - 1}_X${bay}_Z${zBay}`;
            const idNodeCurrent = `Node_S${story}_X${bay}_Z${zBay}`;
            
            // Columns
            newFrames.push({
              id: `Column_C${colCount++}`,
              nodeI: idNodeBelow,
              nodeJ: idNodeCurrent,
              type: 'Column',
              sectionId: 'S11', 
              loads: [],
            });

            // Superimposed masonry wall DL on beams (deduct 450mm beam depth from clear story height)
            const wallHeight = story === wizardStories ? 1.0 : Math.max(0.5, ySpacings[story - 1] - 0.45);
            const wallLoadWizard = 0.23 * 19.0 * wallHeight;

            // Beams in X direction
            if (bay > 0) {
              const idNodePrev = `Node_S${story}_X${bay - 1}_Z${zBay}`;
              const bNum = beamCount++;

              newFrames.push({
                id: `Beam_X_B${bNum}`,
                nodeI: idNodePrev,
                nodeJ: idNodeCurrent,
                type: 'Beam',
                sectionId: 'S10',
                loads: [
                  { id: `L_BX${bNum}_D`, type: 'UDL', direction: 'GlobalY', value: Number(wallLoadWizard.toFixed(2)), loadCaseId: 'LC1' }
                ],
              });
            }

            // Beams in Z direction
            if (zBay > 0) {
              const idNodePrevZ = `Node_S${story}_X${bay}_Z${zBay - 1}`;
              const bNum = beamCount++;

              newFrames.push({
                id: `Beam_Z_B${bNum}`,
                nodeI: idNodePrevZ,
                nodeJ: idNodeCurrent,
                type: 'Beam',
                sectionId: 'S10',
                loads: [
                  { id: `L_BZ${bNum}_D`, type: 'UDL', direction: 'GlobalY', value: Number(wallLoadWizard.toFixed(2)), loadCaseId: 'LC1' }
                ],
              });
              if (bay > 0 && zBay > 0) {
                newSlabs.push({
                  id: `Slab_S${story}_X${bay}_Z${zBay}`,
                  nodeIds: [
                    `Node_S${story}_X${bay - 1}_Z${zBay - 1}`,
                    `Node_S${story}_X${bay}_Z${zBay - 1}`,
                    `Node_S${story}_X${bay}_Z${zBay}`,
                    `Node_S${story}_X${bay - 1}_Z${zBay}`
                  ],
                  sectionId: 'S_SLAB1',
                  loads: [
                    { id: `L_Slab${story}${bay}${zBay}_D`, type: 'UDL', value: 1.0, loadCaseId: 'LC1' }, // Floor finish DL (slab self-weight is automatic via LC1)
                    { id: `L_Slab${story}${bay}${zBay}_L`, type: 'UDL', value: 2.0, loadCaseId: 'LC2' } // Live Load
                  ]
                });
              }

            }
          }
        }
      }
      
      // Calculate Total Seismic Weight (including beams, columns, slabs self-weight + DL + 25% LL per IS 1893)
      const jointMap = new Map<string, Joint>(newJoints.map(j => [j.id, j]));
      const storyWeights = new Array(wizardStories + 1).fill(0);
      newFrames.forEach(f => {
        const jI = jointMap.get(f.nodeI);
        const jJ = jointMap.get(f.nodeJ);
        if (!jI || !jJ) return;
        const length = Math.hypot(jJ.x - jI.x, jJ.y - jI.y, (jJ.z || 0) - (jI.z || 0));
        const sec = sections.find(s => s.id === f.sectionId);
        const mat = materials.find(m => m.id === sec?.materialId);
        const area = sec ? getSectionProperties3D(sec).A : 0.069;
        const swPerM = area * (mat?.unitWeight ?? 25.0);
        if (f.type === 'Beam') {
          const loadDL = f.loads.filter(l => l.loadCaseId === 'LC1').reduce((s, l) => s + l.value, 0);
          const loadLL = f.loads.filter(l => l.loadCaseId === 'LC2').reduce((s, l) => s + l.value, 0);
          const effLoad = swPerM + loadDL + (loadLL > 3.0 ? 0.50 : 0.25) * loadLL;
          const storyIndex = parseInt(f.nodeI.split('_')[1].replace('S', ''), 10);
          if (storyIndex >= 1 && storyIndex <= wizardStories) {
            storyWeights[storyIndex] += effLoad * length;
          }
        } else if (f.type === 'Column') {
          const storyLow = parseInt(f.nodeI.split('_')[1].replace('S', ''), 10);
          const storyHigh = parseInt(f.nodeJ.split('_')[1].replace('S', ''), 10);
          const colW = swPerM * length;
          if (storyLow >= 1 && storyLow <= wizardStories) storyWeights[storyLow] += 0.5 * colW;
          if (storyHigh >= 1 && storyHigh <= wizardStories) storyWeights[storyHigh] += 0.5 * colW;
        }
      });
      newSlabs.forEach(slab => {
        const pts = slab.nodeIds.map(nid => jointMap.get(nid)).filter((j): j is Joint => Boolean(j));
        if (pts.length < 3) return;
        const slabArea = computePolygonAreaXZ(pts);
        const sec = sections.find(s => s.id === slab.sectionId);
        const mat = materials.find(m => m.id === sec?.materialId);
        const slabSw = (sec?.depth ?? 0.15) * (mat?.unitWeight ?? 25.0);
        const slabDL = slab.loads.filter(l => l.loadCaseId === 'LC1').reduce((s, l) => s + l.value, 0);
        const slabLL = slab.loads.filter(l => l.loadCaseId === 'LC2').reduce((s, l) => s + l.value, 0);
        const llFactor = slabLL > 3.0 ? 0.50 : 0.25;
        const storyIndex = parseInt(slab.nodeIds[0].split('_')[1].replace('S', ''), 10);
        if (storyIndex >= 1 && storyIndex <= wizardStories) {
          storyWeights[storyIndex] += (slabSw + slabDL + llFactor * slabLL) * slabArea;
        }
      });

      const totalSeismicWeight = storyWeights.reduce((s, w) => s + w, 0);
      const zZoneMap: Record<'II' | 'III' | 'IV' | 'V', number> = { II: 0.10, III: 0.16, IV: 0.24, V: 0.36 };
      const hMaxWiz = yCoords[wizardStories] || 3.0;
      const xsAllWiz = newJoints.map(j => j.x);
      const dWidthWiz = Math.max(1.0, Math.max(...xsAllWiz) - Math.min(...xsAllWiz));
      const tWiz = 0.09 * hMaxWiz / Math.sqrt(dWidthWiz);
      const saOverGWiz = computeIS1893SaOverG(tWiz, seismicSoil);
      const ah = ((zZoneMap[seismicZone] || 0.16) / 2) * (seismicI / Math.max(1, seismicR)) * saOverGWiz;
      const baseShear = ah * totalSeismicWeight; // IS 1893:2016 Design Horizontal Seismic Coefficient Ah
      let sumWh2 = 0;
      for (let i = 1; i <= wizardStories; i++) {
        sumWh2 += storyWeights[i] * Math.pow(yCoords[i], 2);
      }

      if (sumWh2 > 0) {
        for (let i = 1; i <= wizardStories; i++) {
          const Qi = baseShear * (storyWeights[i] * Math.pow(yCoords[i], 2)) / sumWh2;
          const storyNodes = newJoints.filter(j => Math.abs(j.y - yCoords[i]) < 1e-4);
          if (storyNodes.length > 0 && Qi > 0) {
            const perNodeQi = Qi / storyNodes.length;
            storyNodes.forEach(node => {
              node.loads.push({ fx: perNodeQi, fy: 0, mz: 0, loadCaseId: 'LC4' }); // Use LC4 for Seismic
            });
          }
        }
      }

      setJoints(newJoints);
      setFrames(newFrames);
      setSlabs(newSlabs);
      setShowWizard(false);
      setViewpoint('3D');
      setAnalysisPlane('XY');

    } else if (wizardType === 'commercial') {
      // Commercial heavy steel frame in 3D
      for (let story = 0; story <= wizardStories; story++) {
        for (let bay = 0; bay <= wizardBays; bay++) {
          for (let zBay = 0; zBay <= wizardZBays; zBay++) {
            const id = `Node_S${story}_X${bay}_Z${zBay}`;
            const isBase = story === 0;
            newJoints.push({
              id,
              x: xCoords[bay],
              y: yCoords[story],
              z: zCoords[zBay],
              support: isBase ? wizardSupport : 'Free',
              loads: [],
            });
          }
        }
      }

      let beamCount = 1;
      let colCount = 1;
      let braceCount = 1;
      for (let story = 1; story <= wizardStories; story++) {
        for (let bay = 0; bay <= wizardBays; bay++) {
          for (let zBay = 0; zBay <= wizardZBays; zBay++) {
            const idNodeBelow = `Node_S${story - 1}_X${bay}_Z${zBay}`;
            const idNodeCurrent = `Node_S${story}_X${bay}_Z${zBay}`;
            
            // Columns
            newFrames.push({
              id: `Column_C${colCount++}`,
              nodeI: idNodeBelow,
              nodeJ: idNodeCurrent,
              type: 'Column',
              sectionId: 'S9', // ISHB 350 wide-flange steel column for multi-story commercial frame
              loads: [],
            });

            // Beams in X
            if (bay > 0) {
              const idNodePrev = `Node_S${story}_X${bay - 1}_Z${zBay}`;
              const bNum = beamCount++;
              newFrames.push({
                id: `Beam_X_B${bNum}`,
                nodeI: idNodePrev,
                nodeJ: idNodeCurrent,
                type: 'Beam',
                sectionId: 'S1', // ISMB 300 steel beam
                loads: [
                  {
                    id: `L_BX${bNum}_D`,
                    type: 'UDL',
                    direction: 'GlobalY',
                    value: Number((wizardBeamLoad * 0.5).toFixed(1)),
                    loadCaseId: 'LC1',
                  },
                  {
                    id: `L_BX${bNum}_L`,
                    type: 'UDL',
                    direction: 'GlobalY',
                    value: Number((wizardBeamLoad * 0.5).toFixed(1)),
                    loadCaseId: 'LC2',
                  }
                ],
              });

              // X-Bracing in first and last X bays for outer faces (diagonal across bay)
              if ((bay === 1 || bay === wizardBays) && (zBay === 0 || zBay === wizardZBays)) {
                newFrames.push({
                  id: `Brace_X_D${braceCount++}`,
                  nodeI: `Node_S${story - 1}_X${bay - 1}_Z${zBay}`,
                  nodeJ: idNodeCurrent,
                  type: 'Brace',
                  sectionId: 'S7', // SHS 150x150x6.0 hollow brace
                  releases: { m3I: true, m3J: true, m2I: true, m2J: true },
                  loads: [],
                });
              }
            }

            // Beams in Z
            if (zBay > 0) {
              const idNodePrevZ = `Node_S${story}_X${bay}_Z${zBay - 1}`;
              const bNum = beamCount++;
              newFrames.push({
                id: `Beam_Z_B${bNum}`,
                nodeI: idNodePrevZ,
                nodeJ: idNodeCurrent,
                type: 'Beam',
                sectionId: 'S1', // ISMB 300 steel beam
                loads: [
                  {
                    id: `L_BZ${bNum}_D`,
                    type: 'UDL',
                    direction: 'GlobalY',
                    value: Number((wizardBeamLoad * 0.5).toFixed(1)),
                    loadCaseId: 'LC1',
                  },
                  {
                    id: `L_BZ${bNum}_L`,
                    type: 'UDL',
                    direction: 'GlobalY',
                    value: Number((wizardBeamLoad * 0.5).toFixed(1)),
                    loadCaseId: 'LC2',
                  }
                ],
              });

              // Z-Bracing in first and last Z bays for outer faces (diagonal across bay)
              if ((zBay === 1 || zBay === wizardZBays) && (bay === 0 || bay === wizardBays)) {
                newFrames.push({
                  id: `Brace_Z_D${braceCount++}`,
                  nodeI: `Node_S${story - 1}_X${bay}_Z${zBay - 1}`,
                  nodeJ: idNodeCurrent,
                  type: 'Brace',
                  sectionId: 'S7', // SHS 150x150x6.0 hollow brace
                  releases: { m3I: true, m3J: true, m2I: true, m2J: true },
                  loads: [],
                });
              }
              if (bay > 0 && zBay > 0) {
                newSlabs.push({
                  id: `Slab_S${story}_X${bay}_Z${zBay}`,
                  nodeIds: [
                    `Node_S${story}_X${bay - 1}_Z${zBay - 1}`,
                    `Node_S${story}_X${bay}_Z${zBay - 1}`,
                    `Node_S${story}_X${bay}_Z${zBay}`,
                    `Node_S${story}_X${bay - 1}_Z${zBay}`
                  ],
                  sectionId: 'S_SLAB1', 
                  loads: [
                    { id: `L_Slab${story}${bay}${zBay}_D`, type: 'UDL', value: 1.0, loadCaseId: 'LC1' }, // Floor finish DL (slab self-weight is automatic via LC1)
                    { id: `L_Slab${story}${bay}${zBay}_L`, type: 'UDL', value: 2.0, loadCaseId: 'LC2' }
                  ]
                });
              }

            }
          }
        }
        
        // Wind loads on the left face (X = 0) at this floor level
        for (let zBay = 0; zBay <= wizardZBays; zBay++) {
          const leftNode = newJoints.find(j => j.id === `Node_S${story}_X0_Z${zBay}`);
          if (leftNode) {
            leftNode.loads.push({
              fx: Number((10.0 * story).toFixed(1)), // dynamic wind load
              fy: 0,
              mz: 0,
              loadCaseId: 'LC3',
            });
          }
        }
      }
      setJoints(newJoints);
      setFrames(newFrames);
      setSlabs(newSlabs);
      setShowWizard(false);
      setViewpoint('3D');
      setAnalysisPlane('XY');

    } else if (wizardType === 'warehouse') {
      // Industrial Gable Warehouse (Multiple frames in 3D)
      const span = xCoords[xCoords.length - 1];
      const colHeight = yCoords[yCoords.length - 1];
      const ridgeHeight = colHeight + 2.0; // pitch ridge
      const useHeavyIndustrial = span * colHeight > 110 || wizardBeamLoad > 10;
      const whColSec = useHeavyIndustrial ? 'S13' : 'S9'; // ISHB 450 / ISHB 350
      const whRafSec = span > 15 || wizardBeamLoad > 10 || colHeight > 7.5 ? 'S12' : 'S8'; // ISMB 500 / ISMB 400
      const eaveWindKn = Number((colHeight * 2.5).toFixed(1));

      // Generate joints for multiple frames spaced in Z
      for (let zBay = 0; zBay <= wizardZBays; zBay++) {
        const zVal = zCoords[zBay];
        newJoints.push({ id: `Port_A0_Z${zBay}`, x: 0.0, y: 0.0, z: zVal, support: wizardSupport, loads: [] });
        newJoints.push({ id: `Port_A1_Z${zBay}`, x: 0.0, y: colHeight, z: zVal, support: 'Free', loads: [] });
        newJoints.push({ id: `Port_Ridge_Z${zBay}`, x: span / 2, y: ridgeHeight, z: zVal, support: 'Free', loads: [] });
        newJoints.push({ id: `Port_B1_Z${zBay}`, x: span, y: colHeight, z: zVal, support: 'Free', loads: [] });
        newJoints.push({ id: `Port_B0_Z${zBay}`, x: span, y: 0.0, z: zVal, support: wizardSupport, loads: [] });

        // Columns (ISHB 350 / ISHB 450 wide-flange columns)
        newFrames.push({ id: `Col_Left_Z${zBay}`, nodeI: `Port_A0_Z${zBay}`, nodeJ: `Port_A1_Z${zBay}`, type: 'Column', sectionId: whColSec, loads: [] });
        newFrames.push({ id: `Col_Right_Z${zBay}`, nodeI: `Port_B0_Z${zBay}`, nodeJ: `Port_B1_Z${zBay}`, type: 'Column', sectionId: whColSec, loads: [] });

        // Rafters (pitched beams, ISMB 400 / ISMB 500 laterally restrained at purlin intervals)
        newFrames.push({
          id: `Rafter_Left_Z${zBay}`,
          nodeI: `Port_A1_Z${zBay}`,
          nodeJ: `Port_Ridge_Z${zBay}`,
          type: 'Beam',
          sectionId: whRafSec,
          steelOverrides: { unbracedLengthRatioLTB: 0.25 },
          loads: [
            {
              id: `L_Raf_L1_Z${zBay}`,
              type: 'UDL',
              direction: 'GlobalY',
              value: wizardBeamLoad,
              loadCaseId: 'LC1',
            }
          ],
        });
        newFrames.push({
          id: `Rafter_Right_Z${zBay}`,
          nodeI: `Port_Ridge_Z${zBay}`,
          nodeJ: `Port_B1_Z${zBay}`,
          type: 'Beam',
          sectionId: whRafSec,
          steelOverrides: { unbracedLengthRatioLTB: 0.25 },
          loads: [
            {
              id: `L_Raf_R1_Z${zBay}`,
              type: 'UDL',
              direction: 'GlobalY',
              value: wizardBeamLoad,
              loadCaseId: 'LC1',
            }
          ],
        });

        // Wind load on eave (IS 875 Part 3 tributary wind force)
        const eaveNode = newJoints.find(j => j.id === `Port_A1_Z${zBay}`);
        if (eaveNode) {
          eaveNode.loads.push({
            fx: eaveWindKn,
            fy: 0,
            mz: 0,
            loadCaseId: 'LC3',
          });
        }

        // Purlins/Girts & Longitudinal Wall Bracing in Z direction
        if (zBay > 0) {
          newFrames.push({ id: `Girt_Eave_Left_Z${zBay}`, nodeI: `Port_A1_Z${zBay - 1}`, nodeJ: `Port_A1_Z${zBay}`, type: 'Beam', sectionId: 'S5', loads: [] });
          newFrames.push({ id: `Purlin_Ridge_Z${zBay}`, nodeI: `Port_Ridge_Z${zBay - 1}`, nodeJ: `Port_Ridge_Z${zBay}`, type: 'Beam', sectionId: 'S5', loads: [] });
          newFrames.push({ id: `Girt_Eave_Right_Z${zBay}`, nodeI: `Port_B1_Z${zBay - 1}`, nodeJ: `Port_B1_Z${zBay}`, type: 'Beam', sectionId: 'S5', loads: [] });
          if (zBay === 1 || zBay === wizardZBays) {
            newFrames.push({
              id: `Brace_Wall_Left_Z${zBay}`,
              nodeI: `Port_A0_Z${zBay - 1}`,
              nodeJ: `Port_A1_Z${zBay}`,
              type: 'Brace',
              sectionId: 'S7',
              releases: { m3I: true, m3J: true, m2I: true, m2J: true },
              loads: [],
            });
            newFrames.push({
              id: `Brace_Wall_Right_Z${zBay}`,
              nodeI: `Port_B0_Z${zBay - 1}`,
              nodeJ: `Port_B1_Z${zBay}`,
              type: 'Brace',
              sectionId: 'S7',
              releases: { m3I: true, m3J: true, m2I: true, m2J: true },
              loads: [],
            });
          }
        }
      }

      setJoints(newJoints);
      setFrames(newFrames);
      setSlabs(newSlabs);
      setShowWizard(false);
      setViewpoint('3D');
      setAnalysisPlane('XY');
    }
  };

  // CAD Action: Add a joint (node)
  const handleAddJoint = (x: number, y: number, z?: number): string => {
    let maxIdNum = 0;
    joints.forEach((j) => {
      const match = j.id.match(/^J(\d+)$/);
      if (match) {
        const num = parseInt(match[1]);
        if (num > maxIdNum) maxIdNum = num;
      }
    });
    const id = `J${maxIdNum + 1}`;
    const newJoint: Joint = {
      id,
      x,
      y,
      z: z ?? 0,
      support: 'Free',
      loads: [],
    };
    setJoints((prev) => [...prev, newJoint]);
    return id;
  };

  
  const handleAddSlab = (nodeIds: string[]) => {
    let num = slabs.length + 1;
    let id = `Slab_SL${num}`;
    while (slabs.some(s => s.id === id)) {
      num++;
      id = `Slab_SL${num}`;
    }

    const newSlab: Slab = {
      id,
      nodeIds,
      sectionId: 'S_SLAB1', // default slab section
      loads: [
        { id: `L_${id}_D`, type: 'UDL', value: 1.0, loadCaseId: 'LC1' }, // Floor finish DL (slab self-weight is automatic via LC1)
        { id: `L_${id}_L`, type: 'UDL', value: 2.0, loadCaseId: 'LC2' }
      ]
    };
    setSlabs(prev => [...prev, newSlab]);
  };

  // CAD Action: Add a frame element (Beam / Column / Brace)
  const handleAddFrame = (nodeI: string, nodeJ: string, type: 'Beam' | 'Column' | 'Brace') => {
    // Check if member already exists
    const exists = frames.find(
      (f) =>
        (f.nodeI === nodeI && f.nodeJ === nodeJ) || (f.nodeI === nodeJ && f.nodeJ === nodeI)
    );
    if (exists) return;

    let num = 1;
    const prefix = type === 'Column' ? 'Column_C' : type === 'Brace' ? 'Brace_BR' : 'Beam_B';
    let id = `${prefix}${num}`;
    while (frames.some((f) => f.id === id || f.id === `${type}_${num}`)) {
      num++;
      id = `${prefix}${num}`;
    }

    const defaultSect = type === 'Column'
      ? (sections.some(s => s.id === activeDrawColSectionId) ? activeDrawColSectionId : 'S3')
      : type === 'Brace'
        ? (sections.some(s => s.id === activeDrawBraceSectionId) ? activeDrawBraceSectionId : 'S7')
        : (sections.some(s => s.id === activeDrawBeamSectionId) ? activeDrawBeamSectionId : 'S2');

    const newFrame: Frame = {
      id,
      nodeI,
      nodeJ,
      type,
      sectionId: defaultSect,
      loads: [],
      releases: type === 'Brace' ? { m3I: true, m3J: true, m2I: true, m2J: true } : undefined,
    };
    setFrames((prev) => [...prev, newFrame]);
  };

  // CAD Action: Add a vertical column safely (handles joint creations and updates atomically)
  const handleAddVerticalColumn = (x: number, z: number, yBottom: number, yTop: number) => {
    const jointBottom = joints.find(j => Math.abs(j.x - x) < 0.01 && Math.abs(j.y - yBottom) < 0.01 && Math.abs((j.z || 0) - z) < 0.01);
    const jointTop = joints.find(j => Math.abs(j.x - x) < 0.01 && Math.abs(j.y - yTop) < 0.01 && Math.abs((j.z || 0) - z) < 0.01);

    const nextJoints = [...joints];
    let jBottomId = '';
    let jTopId = '';

    if (jointBottom) {
      jBottomId = jointBottom.id;
    } else {
      let maxNum = 0;
      nextJoints.forEach(j => {
        const m = j.id.match(/^J(\d+)$/);
        if (m) {
          const num = parseInt(m[1], 10);
          if (num > maxNum) maxNum = num;
        }
      });
      jBottomId = `J${maxNum + 1}`;
      nextJoints.push({
        id: jBottomId,
        x,
        y: yBottom,
        z,
        support: yBottom === 0 ? 'Fixed' : 'Free', // auto-fix column base
        loads: [],
      });
    }

    if (jointTop) {
      jTopId = jointTop.id;
    } else {
      let maxNum = 0;
      nextJoints.forEach(j => {
        const m = j.id.match(/^J(\d+)$/);
        if (m) {
          const num = parseInt(m[1], 10);
          if (num > maxNum) maxNum = num;
        }
      });
      jTopId = `J${maxNum + 1}`;
      nextJoints.push({
        id: jTopId,
        x,
        y: yTop,
        z,
        support: 'Free',
        loads: [],
      });
    }

    if (nextJoints.length !== joints.length) {
      setJoints(nextJoints);
    }

    setFrames((prevFrames) => {
      const exists = prevFrames.find(
        (f) =>
          (f.nodeI === jBottomId && f.nodeJ === jTopId) || (f.nodeI === jTopId && f.nodeJ === jBottomId)
      );
      if (exists) return prevFrames;

      let colNum = 1;
      let id = `Column_C${colNum}`;
      while (prevFrames.some((f) => f.id === id || f.id === `Column_${colNum}`)) {
        colNum++;
        id = `Column_C${colNum}`;
      }
      return [
        ...prevFrames,
        {
          id,
          nodeI: jBottomId,
          nodeJ: jTopId,
          type: 'Column',
          sectionId: sections.some(s => s.id === activeDrawColSectionId) ? activeDrawColSectionId : 'S3',
          loads: [],
        }
      ];
    });
  };

  // CAD Action: Delete Joint (removes associated frames and slabs too)
  const handleDeleteJoint = (jointId: string) => {
    const removedFrameIds = new Set(frames.filter((f) => f.nodeI === jointId || f.nodeJ === jointId).map((f) => f.id));
    const removedSlabIds = new Set(slabs.filter((s) => s.nodeIds.includes(jointId)).map((s) => s.id));
    setJoints((prev) => prev.filter((j) => j.id !== jointId));
    setFrames((prev) => prev.filter((f) => f.nodeI !== jointId && f.nodeJ !== jointId));
    setSlabs((prev) => prev.filter((s) => !s.nodeIds.includes(jointId)));
    if (selectedJointId === jointId) setSelectedJointId(null);
    if (selectedFrameId && removedFrameIds.has(selectedFrameId)) setSelectedFrameId(null);
    if (removedFrameIds.size > 0) setSelectedFrameIds((prev) => prev.filter((id) => !removedFrameIds.has(id)));
    if (selectedSlabId && removedSlabIds.has(selectedSlabId)) setSelectedSlabId(null);
  };

  // CAD Action: Delete Frame
  const handleDeleteSlab = (id: string) => {
    setSlabs(prev => prev.filter(s => s.id !== id));
    if (selectedSlabId === id) setSelectedSlabId(null);
  };
  
  const handleDeleteFrame = (frameId: string) => {
    const { panels } = groupShearWallPanels(frames, joints, sections);
    const parentPanel = panels.find((p) => p.frameIds.includes(frameId));
    const toDelete = new Set<string>(parentPanel ? parentPanel.frameIds : [frameId]);
    setFrames((prev) => prev.filter((f) => !toDelete.has(f.id)));
    setSelectedFrameIds((prev) => prev.filter((id) => !toDelete.has(id)));
    if (selectedFrameId && toDelete.has(selectedFrameId)) setSelectedFrameId(null);
  };

  // Multi-select frame toggle (ETABS Shift/Ctrl click)
  const handleToggleFrameSelection = (frameId: string, additive: boolean) => {
    setSelectedFrameId(frameId);
    if (additive) {
      setSelectedFrameIds((prev) =>
        prev.includes(frameId) ? prev.filter((id) => id !== frameId) : [...prev, frameId]
      );
    } else {
      setSelectedFrameIds([frameId]);
    }
  };

  // ETABS Batch Assign properties to multiple selected frames
  const handleBatchAssignFrames = (frameIds: string[], patch: Partial<Frame>) => {
    const idSet = new Set(frameIds);
    setFrames((prev) =>
      prev.map((f) => (idSet.has(f.id) ? { ...f, ...patch } : f))
    );
  };

  // Add Material Property
  const handleAddMaterial = (material: Material) => {
    setMaterials((prev) => [...prev, material]);
  };

  // Add Load Case Pattern
  const handleAddLoadCase = (lc: LoadCase) => {
    setLoadCases((prev) => (prev.some((x) => x.id === lc.id) ? prev : [...prev, lc]));
  };

  // Auto-generate complete IS 800:2007 Table 4 / IS 456 ULS + SLS Load Combinations
  const handleAutoGenerateCombos = () => {
    const dlIds = loadCases.filter((c) => c.type === 'Dead').map((c) => c.id);
    const llIds = loadCases.filter((c) => c.type === 'Live').map((c) => c.id);
    const wlCases = loadCases.filter((c) => c.type === 'Wind');
    const eqCases = loadCases.filter((c) => c.type === 'Quake');

    const baseFactors = (): Record<string, number> => {
      const f: Record<string, number> = {};
      loadCases.forEach((c) => { f[c.id] = 0; });
      return f;
    };
    const nextCombos: LoadCombination[] = [];
    const pushCombo = (id: string, name: string, mut: (f: Record<string, number>) => void, isServiceability = false) => {
      const f = baseFactors();
      mut(f);
      nextCombos.push({ id, name, factors: f, isServiceability });
    };

    pushCombo('COMBO_IS_LIMIT_STATE1', 'IS ULS: 1.5 DL + 1.5 LL', (f) => {
      dlIds.forEach((id) => { f[id] = 1.5; });
      llIds.forEach((id) => { f[id] = 1.5; });
    });
    pushCombo('COMBO_IS_LIMIT_STATE_DL', 'IS ULS: 1.5 DL', (f) => {
      dlIds.forEach((id) => { f[id] = 1.5; });
    });

    wlCases.forEach((w, idx) => {
      const tag = w.name.split(' ')[0] || w.id;
      pushCombo(`COMBO_ULS_WL_${idx}_A`, `IS ULS: 1.2 DL + 1.2 LL + 1.2 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.2; });
        llIds.forEach((id) => { f[id] = 1.2; });
        f[w.id] = 1.2;
      });
      pushCombo(`COMBO_ULS_WL_${idx}_B`, `IS ULS: 1.5 DL + 1.5 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.5; });
        f[w.id] = 1.5;
      });
      pushCombo(`COMBO_ULS_WL_${idx}_REV`, `IS ULS: 1.5 DL - 1.5 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.5; });
        f[w.id] = -1.5;
      });
      pushCombo(`COMBO_ULS_UPLIFT_WL_${idx}`, `IS Stability: 0.9 DL + 1.5 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 0.9; });
        f[w.id] = 1.5;
      });
    });

    eqCases.forEach((eq, idx) => {
      const tag = eq.name.split(' ')[0] || eq.id;
      pushCombo(`COMBO_ULS_EQ_${idx}_A`, `IS ULS: 1.2 DL + 1.2 LL + 1.2 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.2; });
        llIds.forEach((id) => { f[id] = 1.2; });
        f[eq.id] = 1.2;
      });
      pushCombo(`COMBO_ULS_EQ_${idx}_B`, `IS ULS: 1.5 DL + 1.5 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.5; });
        f[eq.id] = 1.5;
      });
      pushCombo(`COMBO_ULS_EQ_${idx}_REV`, `IS ULS: 1.5 DL - 1.5 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.5; });
        f[eq.id] = -1.5;
      });
      pushCombo(`COMBO_ULS_UPLIFT_EQ_${idx}`, `IS Stability: 0.9 DL + 1.5 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 0.9; });
        f[eq.id] = 1.5;
      });
    });

    pushCombo('COMBO_IS_SERVICE1', 'IS SLS: 1.0 DL + 1.0 LL', (f) => {
      dlIds.forEach((id) => { f[id] = 1.0; });
      llIds.forEach((id) => { f[id] = 1.0; });
    }, true);

    wlCases.forEach((w, idx) => {
      const tag = w.name.split(' ')[0] || w.id;
      pushCombo(`COMBO_IS_SERVICE_WL_${idx}`, `IS SLS: 1.0 DL + 0.8 LL + 0.8 ${tag}`, (f) => {
        dlIds.forEach((id) => { f[id] = 1.0; });
        llIds.forEach((id) => { f[id] = 0.8; });
        f[w.id] = 0.8;
      }, true);
    });

    setCombinations(nextCombos);
    setActiveComboId(nextCombos[0].id);
    setDisplayedCaseId(nextCombos[0].id);
    alert(`Generated ${nextCombos.length} IS 800 / IS 456 ULS & SLS load combinations covering all active Load Cases.`);
  };

  // Assign Support condition to Joint
  const handleAssignSupport = (jointId: string, support: SupportType) => {
    setJoints((prev) =>
      prev.map((j) => (j.id === jointId ? { ...j, support } : j))
    );
  };

  // Assign Load to Joint
  const handleAssignJointLoad = (
    jointId: string,
    fx: number,
    fy: number,
    mz: number,
    loadCaseId: string
  ) => {
    setJoints((prev) =>
      prev.map((j) => {
        if (j.id === jointId) {
          // Remove previous load of same case if existing, preserving out-of-plane components
          const existing = j.loads.find((l) => l.loadCaseId === loadCaseId);
          const filtered = j.loads.filter((l) => l.loadCaseId !== loadCaseId);
          return {
            ...j,
            loads: [
              ...filtered,
              {
                fx,
                fy,
                fz: existing?.fz ?? 0,
                mx: existing?.mx ?? 0,
                my: existing?.my ?? 0,
                mz,
                loadCaseId,
              },
            ],
          };
        }
        return j;
      })
    );
  };

  // Assign Load to Frame Member
  const handleAssignFrameLoad = (
    frameId: string,
    type: 'UDL' | 'Point',
    dir: 'GlobalY' | 'LocalY' | 'GlobalX' | 'GlobalZ' | 'LocalZ',
    value: number,
    offset: number,
    loadCaseId: string
  ) => {
    setFrames((prev) =>
      prev.map((f) => {
        if (f.id === frameId) {
          const loadId = `L_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
          // Filter to remove duplicates of the same type/case
          const filtered = f.loads.filter(
            (l) => !(l.loadCaseId === loadCaseId && l.type === type)
          );
          return {
            ...f,
            loads: [
              ...filtered,
              { id: loadId, type, direction: dir, value, offset, loadCaseId },
            ],
          };
        }
        return f;
      })
    );
  };

  // Model update triggers from sidebar
  const handleUpdateJoint = (updatedJoint: Joint) => {
    setJoints((prev) => prev.map((j) => (j.id === updatedJoint.id ? updatedJoint : j)));
  };

  const handleUpdateFrame = (updatedFrame: Frame) => {
    setFrames((prev) => prev.map((f) => (f.id === updatedFrame.id ? updatedFrame : f)));
  };

  const ensureSlabSection = (
    curSections: Section[],
    thicknessMm: number,
    baseSectionId: string
  ): { sections: Section[]; sectionId: string } => {
    const depthM = Number((thicknessMm / 1000).toFixed(3));
    const baseSec = curSections.find((s) => s.id === baseSectionId);
    const matId =
      baseSec && materials.some((m) => m.id === baseSec.materialId && m.type === 'Concrete')
        ? baseSec.materialId
        : materials.find((m) => m.type === 'Concrete')?.id || materials[0]?.id || 'M2';
    const existing = curSections.find(
      (s) => s.shape === 'Slab' && s.materialId === matId && Math.abs(s.depth - depthM) < 0.002
    );
    if (existing) return { sections: curSections, sectionId: existing.id };
    let newId = `S_SLAB_${thicknessMm}`;
    let idx = 1;
    while (curSections.some((s) => s.id === newId)) newId = `S_SLAB_${thicknessMm}_${idx++}`;
    const created: Section = {
      id: newId,
      name: `Concrete Slab ${thicknessMm}mm`,
      materialId: matId,
      shape: 'Slab',
      width: 1.0,
      depth: depthM,
    };
    return { sections: [...curSections, created], sectionId: newId };
  };

  const handleUpdateSlab = (updatedSlab: Slab) => {
    const manualThk = updatedSlab.overrides?.thicknessMm;
    if (manualThk && manualThk >= 75) {
      const res = ensureSlabSection(sections, Math.round(manualThk), updatedSlab.sectionId);
      setSections(res.sections);
      setSlabs((prev) =>
        prev.map((s) => (s.id === updatedSlab.id ? { ...updatedSlab, sectionId: res.sectionId } : s))
      );
      return;
    }
    setSlabs((prev) => prev.map((s) => (s.id === updatedSlab.id ? updatedSlab : s)));
  };

  const handleAutoDesignSlabs = (slabIds?: string[]) => {
    if (slabs.length === 0) return;
    const targets = slabIds && slabIds.length > 0 ? new Set(slabIds) : null;
    let nextSections = sections;
    let firstUpdated: { lx: number; ly: number; ll: number; ff: number; t: number; d: number } | null = null;
    const nextSlabs = slabs.map((sl) => {
      if (targets && !targets.has(sl.id)) return sl;
      const derived = deriveSlabPanelGeometryAndEdgeCondition(
        sl, slabs, joints, frames, nextSections, materials, loadCases,
        { concreteGrade: rcDesignSpecs.concreteGrade, thicknessMm: slabThickness, liveLoad: slabLiveLoad, floorFinish: slabFF }
      );
      const auto = autoDesignSlabIS456({
        lx: derived.lx,
        ly: derived.ly,
        liveLoad: derived.liveLoad,
        floorFinish: derived.floorFinish,
        concreteGrade: derived.concreteGrade,
        steelGrade: sl.overrides?.steelGrade ?? rcDesignSpecs.steelGrade,
        edgeCondition: derived.edgeCondition,
        exposureCondition: sl.overrides?.exposureCondition ?? 'Mild',
        clearCoverMm: sl.overrides?.clearCoverMm,
        discontinuousCorners: sl.overrides?.edgeCondition ? undefined : derived.discontinuousCorners,
      });
      const ensured = ensureSlabSection(nextSections, auto.thicknessMm, sl.sectionId);
      nextSections = ensured.sections;
      if (!firstUpdated) {
        firstUpdated = { lx: derived.lx, ly: derived.ly, ll: derived.liveLoad, ff: derived.floorFinish, t: auto.thicknessMm, d: auto.rebarDia };
      }
      return {
        ...sl,
        sectionId: ensured.sectionId,
        overrides: {
          ...sl.overrides,
          thicknessMm: auto.thicknessMm,
          rebarDia: auto.rebarDia,
        },
      };
    });
    setSections(nextSections);
    setSlabs(nextSlabs);
    if (firstUpdated) {
      const f = firstUpdated as { lx: number; ly: number; ll: number; ff: number; t: number; d: number };
      setSlabLx(f.lx);
      setSlabLy(f.ly);
      setSlabLiveLoad(f.ll);
      setSlabFF(f.ff);
      setSlabThickness(f.t);
      setSlabRebarDia(f.d);
    }
  };

  const handleUpdateCombination = (combo: LoadCombination) => {
    setCombinations((prev) => prev.map((c) => (c.id === combo.id ? combo : c)));
  };

  const handleAddSection = (sect: Section) => {
    setSections((prev) => [...prev, sect]);
  };

  const handleDeleteSection = (sectId: string) => {
    // Ensure section isn't the last one
    if (sections.length <= 1) return;
    const remaining = sections.filter((s) => s.id !== sectId);
    setSections(remaining);
    // Re-route any frames, slabs, and active drawing presets with deleted section
    const fallbackSect = remaining[0]?.id || '';
    const fallbackSlabSect = remaining.find((s) => s.shape === 'Slab')?.id || fallbackSect;
    setFrames((prev) =>
      prev.map((f) => (f.sectionId === sectId ? { ...f, sectionId: fallbackSect } : f))
    );
    setSlabs((prev) =>
      prev.map((sl) => (sl.sectionId === sectId ? { ...sl, sectionId: fallbackSlabSect } : sl))
    );
    if (activeDrawBeamSectionId === sectId) setActiveDrawBeamSectionId(fallbackSect);
    if (activeDrawColSectionId === sectId) setActiveDrawColSectionId(fallbackSect);
    if (activeDrawBraceSectionId === sectId) setActiveDrawBraceSectionId(fallbackSect);
  };

  const ensureLateralCombos = (newLcId: string, labelTag: string, lcType: 'Wind' | 'Quake') => {
    setCombinations((prev) => {
      const alreadyPresent = prev.some((c) => Math.abs((c.factors as Record<string, number>)[newLcId] || 0) > 1e-6);
      if (alreadyPresent) return prev;
      const dlIds = loadCases.filter((c) => c.type === 'Dead').map((c) => c.id);
      const llIds = loadCases.filter((c) => c.type === 'Live').map((c) => c.id);
      const makeFactors = (mut: (f: Record<string, number>) => void) => {
        const f: Record<string, number> = {};
        loadCases.forEach((c) => { f[c.id] = 0; });
        f[newLcId] = 0;
        mut(f);
        return f;
      };
      const additions: LoadCombination[] = [
        {
          id: `COMBO_ULS_${newLcId}_A`,
          name: `IS ULS: 1.2 DL + 1.2 LL + 1.2 ${labelTag}`,
          factors: makeFactors((f) => {
            dlIds.forEach((id) => { f[id] = 1.2; });
            llIds.forEach((id) => { f[id] = 1.2; });
            f[newLcId] = 1.2;
          }),
          isServiceability: false,
        },
        {
          id: `COMBO_ULS_${newLcId}_B`,
          name: `IS ULS: 1.5 DL + 1.5 ${labelTag}`,
          factors: makeFactors((f) => {
            dlIds.forEach((id) => { f[id] = 1.5; });
            f[newLcId] = 1.5;
          }),
          isServiceability: false,
        },
        {
          id: `COMBO_ULS_${newLcId}_REV`,
          name: `IS ULS: 1.5 DL - 1.5 ${labelTag}`,
          factors: makeFactors((f) => {
            dlIds.forEach((id) => { f[id] = 1.5; });
            f[newLcId] = -1.5;
          }),
          isServiceability: false,
        },
        {
          id: `COMBO_ULS_UPLIFT_${newLcId}`,
          name: `IS Stability: 0.9 DL + 1.5 ${labelTag}`,
          factors: makeFactors((f) => {
            dlIds.forEach((id) => { f[id] = 0.9; });
            f[newLcId] = 1.5;
          }),
          isServiceability: false,
        },
      ];
      if (lcType === 'Wind') {
        additions.push({
          id: `COMBO_SLS_${newLcId}`,
          name: `IS SLS: 1.0 DL + 0.8 LL + 0.8 ${labelTag}`,
          factors: makeFactors((f) => {
            dlIds.forEach((id) => { f[id] = 1.0; });
            llIds.forEach((id) => { f[id] = 0.8; });
            f[newLcId] = 0.8;
          }),
          isServiceability: true,
        });
      }
      return [...prev, ...additions];
    });
  };

  // Auto-Generate Wind Loads (IS 875 Part 3:2015) for +X or +Z direction
  const handleGenerateWindLoads = (dir: 'X' | 'Z' = windDirection) => {
    if (joints.length === 0) {
      alert('Please define structural joints first.');
      return;
    }

    const heights = Array.from(new Set<number>(joints.map(j => Math.round(j.y * 100) / 100)))
      .filter(y => y > 0)
      .sort((a, b) => a - b);

    if (heights.length === 0) {
      alert('No floors or elevated joints found to apply wind loads (heights > 0m).');
      return;
    }

    const xVals = joints.map(j => j.x);
    const zVals = joints.map(j => j.z || 0);
    const xSpan = Math.max(...xVals) - Math.min(...xVals);
    const zSpan = Math.max(...zVals) - Math.min(...zVals);
    const is3DModel = zSpan > 0.1;

    if (dir === 'Z' && !is3DModel) {
      alert('Z-direction wind load requires a 3D model with non-zero Z depth. Switch to a 3D frame or use +X Wind.');
      return;
    }

    const targetLcId = dir === 'X' ? 'LC3' : 'LC_WLZ';
    if (dir === 'Z' && !loadCases.some(c => c.id === 'LC_WLZ')) {
      handleAddLoadCase({ id: 'LC_WLZ', name: 'Wind Load Z (Wz)', type: 'Wind', selfWeightMultiplier: 0 });
      ensureLateralCombos('LC_WLZ', 'Wz', 'Wind');
    }

    // IS 875 Part 3:2015 Table 2 Terrain Category 2 piecewise linear k2 lookup
    const getIS875K2 = (h: number): number => {
      if (h <= 10) return 1.00;
      if (h <= 15) return 1.00 + (1.05 - 1.00) * (h - 10) / 5;
      if (h <= 20) return 1.05 + (1.07 - 1.05) * (h - 15) / 5;
      if (h <= 30) return 1.07 + (1.12 - 1.07) * (h - 20) / 10;
      if (h <= 50) return 1.12 + (1.17 - 1.12) * (h - 30) / 20;
      if (h <= 100) return 1.17 + (1.24 - 1.17) * (h - 50) / 50;
      return 1.24;
    };

    const targetJointLoads: Record<string, number> = {};
    heights.forEach((y, index) => {
      const jointsAtHeight = joints.filter(j => Math.abs(j.y - y) < 0.05);
      if (jointsAtHeight.length === 0) return;

      const hBelow = index === 0 ? y : (y - heights[index - 1]);
      const hAbove = index === heights.length - 1 ? 0 : (heights[index + 1] - y);
      const hTrib = hBelow / 2 + hAbove / 2;

      const k2 = windAutoK2 ? getIS875K2(y) : windK2;
      const Vz = windVb * windK1 * k2 * windK3 * windK4;
      const pz = 0.6 * Vz * Vz * 1e-3; // kN/m2

      if (dir === 'X') {
        const minX = Math.min(...jointsAtHeight.map(j => j.x));
        const windwardJoints = jointsAtHeight
          .filter(j => Math.abs(j.x - minX) < 0.05)
          .sort((a, b) => (a.z || 0) - (b.z || 0));

        if (!is3DModel || windwardJoints.length === 1) {
          const tribWidth = is3DModel ? Math.max(zSpan, 1.0) : 5.0;
          const Fw = windCf * (hTrib * tribWidth) * pz;
          const perJoint = Fw / Math.max(1, windwardJoints.length);
          windwardJoints.forEach(j => {
            targetJointLoads[j.id] = parseFloat(((targetJointLoads[j.id] || 0) + perJoint).toFixed(2));
          });
        } else {
          windwardJoints.forEach((j, idx) => {
            const zPrev = idx > 0 ? (windwardJoints[idx - 1].z || 0) : (j.z || 0);
            const zNext = idx < windwardJoints.length - 1 ? (windwardJoints[idx + 1].z || 0) : (j.z || 0);
            const tribZ = ((j.z || 0) - zPrev) / 2 + (zNext - (j.z || 0)) / 2;
            const Fw = windCf * (hTrib * Math.max(tribZ, 0.5)) * pz;
            targetJointLoads[j.id] = parseFloat(((targetJointLoads[j.id] || 0) + Fw).toFixed(2));
          });
        }
      } else {
        const minZ = Math.min(...jointsAtHeight.map(j => j.z || 0));
        const windwardJoints = jointsAtHeight
          .filter(j => Math.abs((j.z || 0) - minZ) < 0.05)
          .sort((a, b) => a.x - b.x);
        if (windwardJoints.length === 1) {
          const Fw = windCf * (hTrib * Math.max(xSpan, 1.0)) * pz;
          targetJointLoads[windwardJoints[0].id] = parseFloat(Fw.toFixed(2));
        } else {
          windwardJoints.forEach((j, idx) => {
            const xPrev = idx > 0 ? windwardJoints[idx - 1].x : j.x;
            const xNext = idx < windwardJoints.length - 1 ? windwardJoints[idx + 1].x : j.x;
            const tribX = (j.x - xPrev) / 2 + (xNext - j.x) / 2;
            const Fw = windCf * (hTrib * Math.max(tribX, 0.5)) * pz;
            targetJointLoads[j.id] = parseFloat(((targetJointLoads[j.id] || 0) + Fw).toFixed(2));
          });
        }
      }
    });

    const updatedJoints = joints.map(joint => {
      const filteredLoads = joint.loads.filter(l => l.loadCaseId !== targetLcId);
      if (targetJointLoads[joint.id] !== undefined) {
        filteredLoads.push({
          fx: dir === 'X' ? targetJointLoads[joint.id] : 0,
          fy: 0,
          fz: dir === 'Z' ? targetJointLoads[joint.id] : 0,
          mz: 0,
          loadCaseId: targetLcId,
        });
      }
      return { ...joint, loads: filteredLoads };
    });

    setJoints(updatedJoints);
    setActiveLoadCaseId(targetLcId);
    alert(`Generated IS 875 Part 3 (+${dir}) wind loads in ${targetLcId} (Vb = ${windVb} m/s, ${windAutoK2 ? 'Auto k2' : `k2=${windK2}`}).`);
  };

  // Auto-Generate Seismic Loads (IS 1893:2016) along +X or +Z
  const handleGenerateSeismicLoads = (dir: 'X' | 'Z' = seismicDirection) => {
    if (joints.length === 0 || frames.length === 0) {
      alert('Please define structural joints and frame elements first.');
      return;
    }

    const jointWeights: Record<string, number> = {};
    joints.forEach(j => {
      jointWeights[j.id] = 0;
    });

    const jointMap = new Map<string, Joint>(joints.map(j => [j.id, j]));

    const deadCaseIds = new Set(loadCases.filter(c => c.type === 'Dead').map(c => c.id));
    const liveCaseIds = new Set(loadCases.filter(c => c.type === 'Live').map(c => c.id));
    const deadSwMult = loadCases.reduce((sum, c) => sum + (c.type === 'Dead' ? (c.selfWeightMultiplier ?? 0) : 0), 0);

    // Determine IS 1893 Table 10 live load factor (0.50 if floor LL > 3.0 kN/m², else 0.25)
    const maxSlabLL = slabs.reduce((mx, sl) => {
      const ll = sl.loads.filter(l => liveCaseIds.has(l.loadCaseId)).reduce((s, l) => s + Math.max(0, l.value), 0);
      return Math.max(mx, ll);
    }, 0);
    const defaultLlFactor = maxSlabLL > 3.0 ? 0.50 : 0.25;

    // 1. Frame self-weight + frame gravity loads (DL + 0.25/0.50 LL)
    frames.forEach(f => {
      const nI = jointMap.get(f.nodeI);
      const nJ = jointMap.get(f.nodeJ);
      if (!nI || !nJ) return;
      const L = Math.hypot(nJ.x - nI.x, nJ.y - nI.y, (nJ.z || 0) - (nI.z || 0));
      const sect = sections.find(s => s.id === f.sectionId);
      const mat = sect ? materials.find(m => m.id === sect.materialId) : undefined;
      const unitWeight = mat?.unitWeight ?? 25.0;
      const A = sect ? getSectionProperties3D(sect).A : 0.05;

      let memberGravityW = A * L * unitWeight * deadSwMult;
      f.loads.forEach(l => {
        if (l.direction === 'GlobalX' || l.direction === 'GlobalZ' || l.direction === 'LocalZ') return;
        const mag = l.type === 'UDL' ? Math.abs(l.value) * L : Math.abs(l.value);
        if (deadCaseIds.has(l.loadCaseId)) memberGravityW += mag;
        else if (liveCaseIds.has(l.loadCaseId)) memberGravityW += defaultLlFactor * mag;
      });

      jointWeights[f.nodeI] = (jointWeights[f.nodeI] || 0) + memberGravityW / 2;
      jointWeights[f.nodeJ] = (jointWeights[f.nodeJ] || 0) + memberGravityW / 2;
    });

    // 2. Nodal gravity loads (DL + IS 1893 Table 10 LL factor)
    joints.forEach(j => {
      j.loads.forEach(l => {
        if (l.fy < 0) {
          if (deadCaseIds.has(l.loadCaseId)) jointWeights[j.id] += Math.abs(l.fy);
          else if (liveCaseIds.has(l.loadCaseId)) jointWeights[j.id] += defaultLlFactor * Math.abs(l.fy);
        }
      });
    });

    // 3. Slab self-weight + DL + IS 1893 Table 10 live load factor (0.25 if LL <= 3, 0.50 if LL > 3)
    slabs.forEach(slab => {
      const pts = slab.nodeIds.map(id => jointMap.get(id)).filter((j): j is Joint => Boolean(j));
      if (pts.length < 3) return;
      const area = computePolygonAreaXZ(pts);
      if (area <= 0) return;

      const sect = sections.find(s => s.id === slab.sectionId);
      const mat = sect ? materials.find(m => m.id === sect.materialId) : undefined;
      const slabSw = (sect?.depth ?? 0.15) * (mat?.unitWeight ?? 25.0) * deadSwMult;
      const slabDL = slab.loads.filter(l => deadCaseIds.has(l.loadCaseId)).reduce((s, l) => s + Math.max(0, l.value), 0);
      const slabLL = slab.loads.filter(l => liveCaseIds.has(l.loadCaseId)).reduce((s, l) => s + Math.max(0, l.value), 0);
      const llFactor = slabLL > 3.0 ? 0.50 : 0.25;
      const slabW = (slabSw + slabDL + llFactor * slabLL) * area;
      const share = slabW / pts.length;
      pts.forEach(p => {
        jointWeights[p.id] = (jointWeights[p.id] || 0) + share;
      });
    });

    const sortedElevatedY = joints.filter(j => j.y > 0.05).map(j => j.y).sort((a, b) => a - b);
    const heights: number[] = [];
    sortedElevatedY.forEach(y => {
      if (heights.length === 0 || Math.abs(y - heights[heights.length - 1]) >= 0.05) {
        heights.push(Number((Math.round(y * 100) / 100).toFixed(2)));
      }
    });

    if (heights.length === 0) {
      alert('No floor stories found (heights > 0m) to apply seismic loads.');
      return;
    }

    const storyWeights = new Map<number, number>();
    heights.forEach(y => storyWeights.set(y, 0));
    const jointStoryMap = new Map<string, number>();

    joints.forEach(j => {
      if (j.y <= 0.05) return;
      const yStory = heights.find(h => Math.abs(h - j.y) < 0.05);
      if (yStory !== undefined) {
        jointStoryMap.set(j.id, yStory);
        storyWeights.set(yStory, (storyWeights.get(yStory) || 0) + (jointWeights[j.id] || 0));
      }
    });

    const totalW = Array.from(storyWeights.values()).reduce((sum, val) => sum + val, 0);
    if (totalW <= 0) {
      alert('Total seismic weight above base is zero. Assign section properties and loads first.');
      return;
    }

    // Fundamental period T = 0.09h / sqrt(d) (IS 1893:2016 Cl. 7.6.2)
    const hMax = heights[heights.length - 1];
    const axisCoords = dir === 'X' ? joints.map(j => j.x) : joints.map(j => j.z || 0);
    const dWidth = Math.max(1.0, Math.max(...axisCoords) - Math.min(...axisCoords));
    const T = 0.09 * (hMax / Math.sqrt(dWidth));
    const targetLcId = dir === 'X' ? 'LC4' : 'LC_EQZ';
    if (dir === 'Z' && !loadCases.some(c => c.id === 'LC_EQZ')) {
      handleAddLoadCase({ id: 'LC_EQZ', name: 'Seismic Load Z (EqZ)', type: 'Quake', selfWeightMultiplier: 0 });
      ensureLateralCombos('LC_EQZ', 'EqZ', 'Quake');
    }

    const Sa_g = computeIS1893SaOverG(T, seismicSoil);

    let Z = 0.16;
    if (seismicZone === 'II') Z = 0.10;
    else if (seismicZone === 'III') Z = 0.16;
    else if (seismicZone === 'IV') Z = 0.24;
    else if (seismicZone === 'V') Z = 0.36;

    const Ah = (Z / 2) * (seismicI / seismicR) * Sa_g;
    const V_b = Ah * totalW;

    const sumW_h2 = heights.reduce((sum, h) => sum + (storyWeights.get(h) || 0) * h * h, 0);

    // Distribute story lateral force Qi across all joints on that floor diaphragm
    const targetJointIdsSeismic: Record<string, number> = {};
    heights.forEach(y => {
      const jointsAtHeight = joints.filter(j => jointStoryMap.get(j.id) === y);
      if (jointsAtHeight.length === 0) return;

      const storyW = storyWeights.get(y) || 0;
      const Qi = sumW_h2 > 0 ? V_b * (storyW * y * y) / sumW_h2 : 0;
      const perJointQi = Qi / jointsAtHeight.length;

      jointsAtHeight.forEach(j => {
        targetJointIdsSeismic[j.id] = parseFloat(perJointQi.toFixed(2));
      });
    });

    const updatedJoints = joints.map(joint => {
      const filteredLoads = joint.loads.filter(l => l.loadCaseId !== targetLcId);
      if (targetJointIdsSeismic[joint.id] !== undefined) {
        filteredLoads.push({
          fx: dir === 'X' ? targetJointIdsSeismic[joint.id] : 0,
          fy: 0,
          fz: dir === 'Z' ? targetJointIdsSeismic[joint.id] : 0,
          mz: 0,
          loadCaseId: targetLcId,
        });
      }
      return { ...joint, loads: filteredLoads };
    });

    setJoints(updatedJoints);
    setActiveLoadCaseId(targetLcId);
    alert(`Generated IS 1893 (+${dir}) base shear in ${targetLcId}:\nTotal Seismic Weight W = ${totalW.toFixed(1)} kN\nBase Shear Vb = ${V_b.toFixed(2)} kN\nPeriod T = ${T.toFixed(3)}s, Sa/g = ${Sa_g.toFixed(2)}, Ah = ${Ah.toFixed(4)}.`);
  };

  // Replicate selected element (CAD array tool)
  const handleReplicate = () => {
    if (!selectedJointId && !selectedFrameId) {
      alert('Please select a joint or frame member to replicate.');
      return;
    }
    
    const dx = parseFloat(repDx) || 0;
    const dy = parseFloat(repDy) || 0;
    const dz = parseFloat(repDz) || 0;
    const num = parseInt(repNum as any) || 1;

    if (num < 1) return;
    if (dx === 0 && dy === 0 && dz === 0) {
      alert('Please specify a non-zero offset (dX, dY, or dZ) before replicating.');
      return;
    }

    const addedJoints: Joint[] = [];

    if (selectedJointId) {
      const sourceJoint = joints.find(j => j.id === selectedJointId);
      if (!sourceJoint) return;

      let maxNum = 0;
      joints.forEach(j => {
        const m = j.id.match(/^J(\d+)$/);
        if (m) maxNum = Math.max(maxNum, parseInt(m[1]));
      });

      let currentX = sourceJoint.x;
      let currentY = sourceJoint.y;
      let currentZ = sourceJoint.z || 0;

      for (let i = 1; i <= num; i++) {
        currentX += dx;
        currentY += dy;
        currentZ += dz;
        
        let testNum = maxNum + 1;
        let idCandidate = `J${testNum}`;
        while (joints.some(j => j.id === idCandidate) || addedJoints.some(j => j.id === idCandidate)) {
          testNum++;
          idCandidate = `J${testNum}`;
        }
        maxNum = testNum;

        addedJoints.push({
          id: idCandidate,
          x: currentX,
          y: currentY,
          z: currentZ,
          support: 'Free',
          loads: [],
        });
      }
      setJoints(prev => [...prev, ...addedJoints]);
      setShowReplicateModal(false);
      alert(`Replicated selected joint ${num} times.`);
    } else if (selectedFrameId) {
      const sourceFrame = frames.find(f => f.id === selectedFrameId);
      if (!sourceFrame) return;

      const nodeI = joints.find(j => j.id === sourceFrame.nodeI);
      const nodeJ = joints.find(j => j.id === sourceFrame.nodeJ);
      if (!nodeI || !nodeJ) return;

      let currentNodeIX = nodeI.x;
      let currentNodeIY = nodeI.y;
      let currentNodeIZ = nodeI.z || 0;
      let currentNodeJX = nodeJ.x;
      let currentNodeJY = nodeJ.y;
      let currentNodeJZ = nodeJ.z || 0;

      let jointMaxNum = 0;
      joints.forEach(j => {
        const m = j.id.match(/^J(\d+)$/);
        if (m) jointMaxNum = Math.max(jointMaxNum, parseInt(m[1]));
      });

      let frameMaxNum = 0;
      frames.forEach(f => {
        const m = f.id.match(/^(Beam|Column|Brace)_(?:BR|B|C)?(\d+)$/);
        if (m) {
          frameMaxNum = Math.max(frameMaxNum, parseInt(m[2], 10));
        }
      });

      const nextJoints = [...joints];
      const nextFrames = [...frames];

      for (let i = 1; i <= num; i++) {
        currentNodeIX += dx;
        currentNodeIY += dy;
        currentNodeIZ += dz;
        currentNodeJX += dx;
        currentNodeJY += dy;
        currentNodeJZ += dz;

        // Check if joints already exist at target 3D coordinates
        const targetNodeI = nextJoints.find(j =>
          Math.abs(j.x - currentNodeIX) < 0.05 &&
          Math.abs(j.y - currentNodeIY) < 0.05 &&
          Math.abs((j.z || 0) - currentNodeIZ) < 0.05
        );
        const targetNodeJ = nextJoints.find(j =>
          Math.abs(j.x - currentNodeJX) < 0.05 &&
          Math.abs(j.y - currentNodeJY) < 0.05 &&
          Math.abs((j.z || 0) - currentNodeJZ) < 0.05
        );

        let nodeIId = '';
        let nodeJId = '';

        if (targetNodeI) {
          nodeIId = targetNodeI.id;
        } else {
          let testNum = jointMaxNum + 1;
          nodeIId = `J${testNum}`;
          while (nextJoints.some(j => j.id === nodeIId)) {
            testNum++;
            nodeIId = `J${testNum}`;
          }
          jointMaxNum = testNum;

          const newJ: Joint = { id: nodeIId, x: currentNodeIX, y: currentNodeIY, z: currentNodeIZ, support: 'Free', loads: [] };
          nextJoints.push(newJ);
        }

        if (targetNodeJ) {
          nodeJId = targetNodeJ.id;
        } else {
          let testNum = jointMaxNum + 1;
          nodeJId = `J${testNum}`;
          while (nextJoints.some(j => j.id === nodeJId)) {
            testNum++;
            nodeJId = `J${testNum}`;
          }
          jointMaxNum = testNum;

          const newJ: Joint = { id: nodeJId, x: currentNodeJX, y: currentNodeJY, z: currentNodeJZ, support: 'Free', loads: [] };
          nextJoints.push(newJ);
        }

        let testNum = frameMaxNum + 1;
        const prefix = sourceFrame.type === 'Column' ? 'Column_C' : sourceFrame.type === 'Beam' ? 'Beam_B' : `${sourceFrame.type}_`;
        let idCandidate = `${prefix}${testNum}`;
        while (nextFrames.some(f => f.id === idCandidate || f.id === `${sourceFrame.type}_${testNum}`)) {
          testNum++;
          idCandidate = `${prefix}${testNum}`;
        }
        frameMaxNum = testNum;

        const newF: Frame = {
          id: idCandidate,
          nodeI: nodeIId,
          nodeJ: nodeJId,
          type: sourceFrame.type,
          sectionId: sourceFrame.sectionId,
          loads: [],
          releases: sourceFrame.releases ? { ...sourceFrame.releases } : undefined,
          rollAngleDeg: sourceFrame.rollAngleDeg,
          steelOverrides: sourceFrame.steelOverrides ? { ...sourceFrame.steelOverrides } : undefined,
          rcOverrides: sourceFrame.rcOverrides ? { ...sourceFrame.rcOverrides } : undefined,
        };
        nextFrames.push(newF);
      }

      setJoints(nextJoints);
      setFrames(nextFrames);
      setShowReplicateModal(false);
      alert(`Replicated selected frame member and associated joints ${num} times.`);
    }
  };

  return (
    <div id="app-root-container" className="flex flex-col h-dvh w-full bg-[#F3F3F3] text-slate-800 overflow-hidden font-sans select-none text-[11px]">
      {/* 1. WINDOWS CAD APPLICATION TITLE BAR & DECORATIVE MENU */}
      <div id="desktop-title-bar" className="bg-[#004A99] text-white px-3 py-1.5 flex items-center justify-between gap-2 select-none flex-shrink-0 text-sm font-bold tracking-wider relative min-w-0">
        <span className="truncate md:mx-auto">Tensora Structure</span>
        {user && (
          <div className="md:absolute md:right-3 flex items-center gap-2 text-[11px] font-normal tracking-normal shrink-0">
            {user.picture && (
              <img src={user.picture} alt="" className="w-5 h-5 rounded-full bg-white/20" referrerPolicy="no-referrer" />
            )}
            <span className="hidden sm:inline max-w-[160px] truncate">{user.email}</span>
            {onSignOut && (
              <button
                onClick={onSignOut}
                className="bg-white/15 hover:bg-white/25 rounded px-2 py-0.5 cursor-pointer transition whitespace-nowrap"
              >
                Sign out
              </button>
            )}
          </div>
        )}
      </div>

      <header id="main-header" className="bg-white border-b border-[#D1D1D1] flex flex-col select-none flex-shrink-0 z-20 min-w-0">
        {/* Top Desktop-style menu options */}
        <div id="desktop-menu-bar" className="flex flex-wrap items-center px-3 py-1 border-b border-[#E5E5E5] text-[11px] font-medium text-slate-700 gap-x-2.5 gap-y-1 relative min-w-0" onMouseLeave={() => setActiveMenu(null)}>
          {/* FILE MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-file"
              onClick={() => setActiveMenu(activeMenu === 'file' ? null : 'file')}
              className={`font-bold text-[#004A99] cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'file' ? 'bg-slate-100' : ''}`}
            >
              File
            </button>
            {activeMenu === 'file' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="file-item-new"
                  onClick={() => { handleClearAll(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-semibold hover:bg-[#E8F0FE] hover:text-[#004A99] transition-colors"
                >
                  📄 New Blank Model (Reset)
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <div className="px-3 py-0.5 text-[9px] font-bold text-slate-400 uppercase">Open Demo Models</div>
                <button
                  id="file-item-demo-portal"
                  onClick={() => { handleLoadDemo('portal'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🏢 1-Story Portal Frame
                </button>
                <button
                  id="file-item-demo-multi"
                  onClick={() => { handleLoadDemo('multiStory'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🏙️ 3-Story Multi-Bay Frame
                </button>
                <button
                  id="file-item-demo-bridge"
                  onClick={() => { handleLoadDemo('bridge'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🌉 Continuous Bridge Truss
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <button
                  id="file-item-report"
                  onClick={() => {
                    if (!results.isAnalyzed) {
                      alert('Please run structural analysis first (click "run analysis" in the top toolbar) before generating reports.');
                      return;
                    }
                    if (!isDesigned) {
                      setIsDesigned(true);
                    }
                    setShowDesignReport(true);
                    setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  📋 Generate Structural Report...
                </button>
              </div>
            )}
          </div>

          {/* EDIT MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-edit"
              onClick={() => setActiveMenu(activeMenu === 'edit' ? null : 'edit')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'edit' ? 'bg-slate-100' : ''}`}
            >
              Edit
            </button>
            {activeMenu === 'edit' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="edit-item-replicate"
                  onClick={() => { setShowReplicateModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-[#004A99] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🔄 Replicate / Array Tool...
                </button>
                <button
                  id="edit-item-delete"
                  onClick={() => {
                    if (selectedJointId) handleDeleteJoint(selectedJointId);
                    else if (selectedFrameId) handleDeleteFrame(selectedFrameId);
                    else if (selectedSlabId) {
                      setSlabs((prev) => prev.filter((s) => s.id !== selectedSlabId));
                      setSelectedSlabId(null);
                    }
                    else alert('Please select a joint, member, or slab first.');
                    setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] text-rose-700 hover:bg-rose-50"
                >
                  ❌ Delete Selected Element
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <div className="px-3 py-1 text-[9px] text-slate-500 italic leading-snug">
                  Select a frame/joint and click Replicate to copy it with custom floor-to-floor heights or bay spacing.
                </div>
              </div>
            )}
          </div>

          {/* DEFINE MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-define"
              onClick={() => setActiveMenu(activeMenu === 'define' ? null : 'define')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'define' ? 'bg-slate-100' : ''}`}
            >
              Define
            </button>
            {activeMenu === 'define' && (
              <div className="absolute left-0 mt-1 w-64 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="define-item-materials"
                  onClick={() => { setShowMaterialsModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🧱 Material Properties (IS 800 / IS 456)
                </button>
                <button
                  id="define-item-sections"
                  onClick={() => { setShowSectionsModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  📐 Frame Section Profiles (Steel & RC)
                </button>
                <button
                  id="define-item-stories"
                  onClick={() => { setShowStoriesModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99] font-semibold"
                >
                  🏢 Story Elevations, Grid &amp; Diaphragms...
                </button>
                <button
                  id="define-item-loads"
                  onClick={() => { setShowLoadsModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  ⚖️ Load Patterns & Load Cases
                </button>
                <button
                  id="define-item-combos"
                  onClick={() => { setShowCombosModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🔗 Load Combinations (Limit States)
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <div className="px-3 py-0.5 text-[9px] font-bold text-slate-400 uppercase">Indian Code Inputs</div>
                <button
                  id="define-item-wind"
                  onClick={() => { setShowWindModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  💨 Indian Wind Parameters (IS 875:3)...
                </button>
                <button
                  id="define-item-seismic"
                  onClick={() => { setShowSeismicModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-amber-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  🫨 Indian Seismic Parameters (IS 1893)...
                </button>
              </div>
            )}
          </div>

          {/* DRAW MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-draw"
              onClick={() => setActiveMenu(activeMenu === 'draw' ? null : 'draw')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'draw' ? 'bg-slate-100' : ''}`}
            >
              Draw
            </button>
            {activeMenu === 'draw' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="draw-item-select"
                  onClick={() => { setDrawingMode('Select'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🖱️ Select / Modify Mode
                </button>
                <button
                  id="draw-item-joint"
                  onClick={() => { setDrawingMode('AddJoint'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🔴 Draw Joint Node (Click Snap)
                </button>
                <button
                  id="draw-item-beam"
                  onClick={() => { setDrawingMode('AddBeam'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ➖ Draw Horizontal Beam
                </button>
                <button
                  id="draw-item-column"
                  onClick={() => { setDrawingMode('AddColumn'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🔳 Draw Vertical Column
                </button>
                <button
                  id="draw-item-brace"
                  onClick={() => { setDrawingMode('AddBrace'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  📐 Draw Diagonal Brace / Strut
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <button
                  id="draw-item-wizard"
                  onClick={() => { setShowWizard(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50"
                >
                  🏢 Structure Generator Wizard...
                </button>
              </div>
            )}
          </div>

          {/* SELECT MENU (ETABS Batch Selection) */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-select"
              onClick={() => setActiveMenu(activeMenu === 'select' ? null : 'select')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'select' ? 'bg-slate-100' : ''}`}
            >
              Select
            </button>
            {activeMenu === 'select' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  onClick={() => { setSelectedFrameIds(frames.map(f => f.id)); setSelectedFrameId(frames[0]?.id || null); setDrawingMode('Select'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ✅ Select All Frames ({frames.length})
                </button>
                <button
                  onClick={() => {
                    const ids = frames.filter(f => f.type === 'Beam').map(f => f.id);
                    setSelectedFrameIds(ids); setSelectedFrameId(ids[0] || null); setDrawingMode('Select'); setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ➖ Select All Beams
                </button>
                <button
                  onClick={() => {
                    const ids = frames.filter(f => f.type === 'Column').map(f => f.id);
                    setSelectedFrameIds(ids); setSelectedFrameId(ids[0] || null); setDrawingMode('Select'); setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🔳 Select All Columns
                </button>
                <button
                  onClick={() => {
                    const ids = frames.filter(f => f.type === 'Brace').map(f => f.id);
                    setSelectedFrameIds(ids); setSelectedFrameId(ids[0] || null); setDrawingMode('Select'); setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  📐 Select All Braces
                </button>
                <button
                  onClick={() => {
                    const ids = frames.filter(f => {
                      const s = sections.find(sec => sec.id === f.sectionId);
                      const m = s ? materials.find(mat => mat.id === s.materialId) : undefined;
                      return m?.type !== 'Concrete';
                    }).map(f => f.id);
                    setSelectedFrameIds(ids); setSelectedFrameId(ids[0] || null); setDrawingMode('Select'); setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-sky-700 hover:bg-sky-50"
                >
                  🔩 Select All Steel Members
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <button
                  onClick={() => { setSelectedFrameIds([]); setSelectedFrameId(null); setSelectedJointId(null); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] text-slate-600 hover:bg-slate-100"
                >
                  ✖ Clear Selection
                </button>
              </div>
            )}
          </div>

          {/* ASSIGN MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-assign"
              onClick={() => setActiveMenu(activeMenu === 'assign' ? null : 'assign')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'assign' ? 'bg-slate-100' : ''}`}
            >
              Assign
            </button>
            {activeMenu === 'assign' && (
              <div className="absolute left-0 mt-1 w-64 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <div className="px-3 py-0.5 text-[9px] font-bold text-slate-400 uppercase">Boundary Conditions</div>
                <button
                  id="assign-item-fixed"
                  onClick={() => {
                    if (selectedJointId) {
                      handleAssignSupport(selectedJointId, 'Fixed');
                      alert(`Assigned Fixed support to ${selectedJointId}`);
                    } else alert('Please select a joint first.');
                    setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ⚓ Support: Fixed Base
                </button>
                <button
                  id="assign-item-pinned"
                  onClick={() => {
                    if (selectedJointId) {
                      handleAssignSupport(selectedJointId, 'Pinned');
                      alert(`Assigned Pinned support to ${selectedJointId}`);
                    } else alert('Please select a joint first.');
                    setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🔺 Support: Pinned Base
                </button>
                <button
                  id="assign-item-roller"
                  onClick={() => {
                    if (selectedJointId) {
                      handleAssignSupport(selectedJointId, 'RollerX');
                      alert(`Assigned Roller support to ${selectedJointId}`);
                    } else alert('Please select a joint first.');
                    setActiveMenu(null);
                  }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ⚪ Support: Roller Base
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <div className="px-3 py-0.5 text-[9px] font-bold text-slate-400 uppercase">Loads Assignment</div>
                <button
                  id="assign-item-node-load"
                  onClick={() => { setDrawingMode('AssignJointLoad'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ⬇️ Point Force Load on Selected Joint...
                </button>
                <button
                  id="assign-item-member-load"
                  onClick={() => { setDrawingMode('AssignMemberLoad'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  📊 Distributed (UDL) Load on Frame...
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <div className="px-3 py-0.5 text-[9px] font-bold text-[#004A99] uppercase">★ Automated Load Generation</div>
                <button
                  id="assign-item-gen-wind"
                  onClick={() => { handleGenerateWindLoads(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-blue-700 hover:bg-blue-50"
                >
                  💨 Auto-Generate Wind Loads (IS 875:3)
                </button>
                <button
                  id="assign-item-gen-seismic"
                  onClick={() => { handleGenerateSeismicLoads(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-amber-700 hover:bg-amber-50"
                >
                  🫨 Auto-Generate Seismic Loads (IS 1893)
                </button>
              </div>
            )}
          </div>

          {/* ANALYZE MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-analyze"
              onClick={() => setActiveMenu(activeMenu === 'analyze' ? null : 'analyze')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'analyze' ? 'bg-slate-100' : ''}`}
            >
              Analyze
            </button>
            {activeMenu === 'analyze' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="analyze-item-run"
                  onClick={() => { handleRunAnalysis(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-[#004A99] hover:bg-[#E8F0FE] hover:text-[#004A99]"
                >
                  ▶️ Run Analysis (Linear Static)
                </button>
                <button
                  id="analyze-item-settings"
                  onClick={() => { setShowSolverModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ⚙️ Solver Options & P-Delta...
                </button>
              </div>
            )}
          </div>

          {/* DISPLAY MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-display"
              onClick={() => setActiveMenu(activeMenu === 'display' ? null : 'display')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'display' ? 'bg-slate-100' : ''}`}
            >
              Display
            </button>
            {activeMenu === 'display' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="display-item-model"
                  onClick={() => { setViewMode('Model'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  💻 Show Structural Model
                </button>
                <button
                  id="display-item-extrude"
                  onClick={() => { setViewMode('Extruded'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  3️⃣ Show 3D Extruded Profiles
                </button>
                <button
                  id="display-item-bim"
                  onClick={() => { setViewMode('BIM'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] font-bold text-[#004A99]"
                >
                  🏢 Open Full-Scale BIM Workspace
                </button>
                <button
                  id="display-item-deflect"
                  onClick={() => { setViewMode('Deflection'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🪱 Show Deflected Shape
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <div className="px-3 py-0.5 text-[9px] font-bold text-slate-400 uppercase">Forces Diagrams</div>
                <button
                  id="display-item-moment"
                  onClick={() => { setViewMode('Moment'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] text-amber-700 font-semibold"
                >
                  📈 Bending Moment M33 Diagram
                </button>
                <button
                  id="display-item-shear"
                  onClick={() => { setViewMode('Shear'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] text-teal-700 font-semibold"
                >
                  📉 Shear Force V22 Diagram
                </button>
                <button
                  id="display-item-axial"
                  onClick={() => { setViewMode('Axial'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] text-blue-700 font-semibold"
                >
                  📊 Axial Force P Diagram
                </button>
              </div>
            )}
          </div>

          {/* DESIGN MENU */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-design"
              onClick={() => setActiveMenu(activeMenu === 'design' ? null : 'design')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition ${activeMenu === 'design' ? 'bg-slate-100' : ''}`}
            >
              Design
            </button>
            {activeMenu === 'design' && (
              <div className="absolute left-0 mt-1 w-64 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <div className="px-3 py-0.5 text-[9px] font-bold text-slate-400 uppercase">Active Design Codes</div>
                <button
                  id="design-item-steel-rec"
                  onClick={() => { setSteelCode('IS 800 (India) - Recommended'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Steel: IS 800 - Recommended</span>
                  {steelCode === 'IS 800 (India) - Recommended' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <button
                  id="design-item-steel-tata"
                  onClick={() => { setSteelCode('IS 800 (India) - Tata Steel Section Standard'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Steel: IS 800 - Tata Steel Standard</span>
                  {steelCode === 'IS 800 (India) - Tata Steel Section Standard' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <button
                  id="design-item-steel-jindal"
                  onClick={() => { setSteelCode('IS 800 (India) - Jindal Steel Section Standard'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Steel: IS 800 - Jindal Steel Standard</span>
                  {steelCode === 'IS 800 (India) - Jindal Steel Section Standard' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <button
                  id="design-item-steel-lsd"
                  onClick={() => { setSteelCode('IS 800 (India) - Limit State Design'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Steel: IS 800 - Limit State Design</span>
                  {steelCode === 'IS 800 (India) - Limit State Design' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <button
                  id="design-item-steel-wsd"
                  onClick={() => { setSteelCode('IS 800 (India) - Working Stress Design'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Steel: IS 800 - Working Stress Design</span>
                  {steelCode === 'IS 800 (India) - Working Stress Design' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <button
                  id="design-item-concrete-rec"
                  onClick={() => { setConcreteCode('IS 456 (India) - Recommended'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Concrete: IS 456 - Recommended</span>
                  {concreteCode === 'IS 456 (India) - Recommended' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <button
                  id="design-item-concrete-lsd"
                  onClick={() => { setConcreteCode('IS 456 (India) - Limit State Design'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Concrete: IS 456 - Limit State Design</span>
                  {concreteCode === 'IS 456 (India) - Limit State Design' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <button
                  id="design-item-concrete-wsd"
                  onClick={() => { setConcreteCode('IS 456 (India) - Working Stress Design'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE] flex items-center justify-between"
                >
                  <span>Concrete: IS 456 - Working Stress Design</span>
                  {concreteCode === 'IS 456 (India) - Working Stress Design' && <span className="text-green-600 text-xs">✓</span>}
                </button>
                <div className="border-b border-[#E5E5E5] my-1"></div>
                <button
                  id="design-item-run"
                  onClick={() => { handleRunDesignChecks(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-emerald-700 hover:bg-[#E8F0FE]"
                >
                  📈 Run Member Design Checks
                </button>
                <button
                  id="design-item-optimize-steel"
                  onClick={() => { handleOptimizeSteel(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-sky-700 hover:bg-sky-50"
                >
                  ⚡ Auto-Size Steel Sections (Optimizer)...
                </button>
                <button
                  id="design-item-add-core"
                  onClick={() => { handleAddLateralCore(); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] font-bold text-indigo-700 hover:bg-indigo-50"
                >
                  🏗 Add RCC Shear Walls / Core (IS 13920 / IS 16700)
                </button>
                <button
                  id="design-item-prefs"
                  onClick={() => { setShowDesignPrefsModal(true); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  ⚖️ Design Preferences & Safety...
                </button>
              </div>
            )}
          </div>

          <span className="text-slate-300">|</span>

          {/* BIM STUDIO TAB (positioned directly before demo models) */}
          <button
            id="menu-btn-bim-studio"
            onClick={() => {
              setViewMode('BIM');
              setActiveMenu(null);
            }}
            className={`cursor-pointer px-2.5 py-0.5 rounded transition font-bold border ${
              viewMode === 'BIM'
                ? 'bg-[#004A99] text-white border-[#003366] shadow-xs'
                : 'bg-[#E8F0FE] text-[#004A99] border-[#B8D1F3] hover:bg-[#D2E3FC]'
            }`}
            title="Open Full-Scale BIM Studio (3D, Materials & Assemblies, 2D Sheets, Schedules, Parametric & IFC)"
          >
            BIM Studio
          </button>

          <button
            id="menu-btn-foundation-studio"
            onClick={() => {
              setViewMode('Foundation');
              setActiveMenu(null);
            }}
            className={`cursor-pointer px-2.5 py-0.5 rounded transition font-bold border ${
              viewMode === 'Foundation'
                ? 'bg-amber-700 text-white border-amber-800 shadow-xs'
                : 'bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100'
            }`}
            title="Open Interactive Foundation & Pile Plan Studio (IS 456 / IS 1904 / IS 2950 Winkler FEM / IS 6403 / IS 8009 / IS 2911)"
          >
            Foundation Studio
          </button>

          <span className="text-slate-300">|</span>

          {/* DEMO MODELS */}
          <div className="relative inline-block text-left">
            <button
              id="menu-btn-demo"
              onClick={() => setActiveMenu(activeMenu === 'demo' ? null : 'demo')}
              className={`cursor-pointer hover:bg-slate-100 px-2 py-0.5 rounded transition font-bold text-slate-700 ${activeMenu === 'demo' ? 'bg-slate-100' : ''}`}
            >
              demo models
            </button>
            {activeMenu === 'demo' && (
              <div className="absolute left-0 mt-1 w-56 rounded-sm bg-white shadow-2xl border border-[#D1D1D1] z-50 py-1 text-slate-800 font-sans">
                <button
                  id="demo-item-portal"
                  onClick={() => { handleLoadDemo('portal'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🏢 1-Story Portal Frame
                </button>
                <button
                  id="demo-item-multistory"
                  onClick={() => { handleLoadDemo('multiStory'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🏢 3-Story Multi-Bay Frame
                </button>
                <button
                  id="demo-item-bridge"
                  onClick={() => { handleLoadDemo('bridge'); setActiveMenu(null); }}
                  className="w-full text-left px-3 py-1.5 text-[11px] hover:bg-[#E8F0FE]"
                >
                  🌉 Continuous Bridge Truss
                </button>
              </div>
            )}
          </div>

          <span className="text-slate-300">|</span>

          {/* RESET CLEAR */}
          <button
            id="menu-btn-reset-clear"
            onClick={handleClearAll}
            className="cursor-pointer hover:bg-rose-50 hover:text-rose-700 text-slate-700 px-2 py-0.5 rounded transition font-bold"
          >
            reset clear
          </button>

          <span className="text-slate-300">|</span>

          {/* RUN ANALYSIS */}
          <button
            id="menu-btn-run-analysis"
            onClick={handleRunAnalysis}
            className={`cursor-pointer px-2 py-0.5 rounded transition font-bold ${
              results.isAnalyzed
                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                : 'bg-[#004A99]/10 text-[#004A99] hover:bg-[#004A99]/20'
            }`}
          >
            run analysis
          </button>

          <span className="text-slate-300">|</span>

          {/* RUN DESIGN */}
          <button
            id="menu-btn-run-design"
            onClick={handleRunDesignChecks}
            className={`cursor-pointer px-2 py-0.5 rounded transition font-bold ${
              isDesigned
                ? 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                : 'bg-[#004A99]/10 text-[#004A99] hover:bg-[#004A99]/20'
            }`}
          >
            run design
          </button>

          <span className="text-slate-300">|</span>

          <div className="flex items-center gap-1">
            <button
              id="btn-optimize-steel-top"
              onClick={handleOptimizeSteel}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-sky-700 hover:bg-sky-800 text-white cursor-pointer transition-all shadow-xs whitespace-nowrap"
              title="ETABS-style iterative Steel Auto-Selection Optimizer (IS 800)"
            >
              ⚡ Optimize Steel
            </button>
            <button
              id="btn-optimize-rcc-top"
              onClick={handleOptimizeRcc}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-teal-700 hover:bg-teal-800 text-white cursor-pointer transition-all shadow-xs whitespace-nowrap"
              title="3-stage Indian-code RCC optimizer (rebar %, concrete grade, standard sizes)"
            >
              🧱 Optimize RCC
            </button>
            <button
              id="btn-add-core-top"
              onClick={handleAddLateralCore}
              className="flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[9.5px] font-bold bg-indigo-700 hover:bg-indigo-800 text-white cursor-pointer transition-all shadow-xs whitespace-nowrap"
              title="Add balanced IS 13920 / IS 16700 solid RCC shear walls & boundary piers (pure RCC walls, no steel braces)"
            >
              + Core
            </button>
          </div>
        </div>
 
        {/* Dynamic CAD Toolbar Actions Bar */}
        <div id="desktop-actions-bar" className="flex flex-wrap items-center justify-between px-3 py-1.5 bg-[#F9F9F9] gap-x-3 gap-y-1.5 border-b border-[#D1D1D1] min-w-0">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            <span className="text-[10px] uppercase font-bold text-slate-400">Display:</span>
            <div className="flex flex-wrap items-center gap-0.5 bg-white p-0.5 border border-[#D1D1D1] rounded">
              {[
                { id: 'Model' as ViewMode, label: 'Model' },
                { id: 'Extruded' as ViewMode, label: '3D Extrude' },
                { id: 'Deflection' as ViewMode, label: 'Deflection' },
                { id: 'Moment' as ViewMode, label: 'Moment (M)' },
                { id: 'Shear' as ViewMode, label: 'Shear (V)' },
                { id: 'Axial' as ViewMode, label: 'Axial (P)' },
                { id: 'Design' as ViewMode, label: 'Design Checks' },
                { id: 'Foundation' as ViewMode, label: 'Foundation' },
                { id: 'BIM' as ViewMode, label: 'BIM' },
              ].map((mode) => (
                <button
                  key={mode.id}
                  id={`viewmode-btn-${mode.id}`}
                  onClick={() => {
                    if (mode.id === 'Design') {
                      if (!isDesigned) {
                        handleRunDesignChecks();
                      } else {
                        setViewMode('Design');
                      }
                    } else if (['Deflection', 'Moment', 'Shear', 'Axial'].includes(mode.id)) {
                      if (!results.isAnalyzed) {
                        alert("Please run structural analysis first (click 'run analysis' in the top toolbar) to view internal force/deflection diagrams.");
                      } else {
                        setViewMode(mode.id);
                      }
                    } else {
                      setViewMode(mode.id);
                    }
                  }}
                  className={`px-1.5 py-0.5 text-[9px] md:text-[10px] font-bold rounded-sm cursor-pointer transition-colors ${
                    viewMode === mode.id
                      ? 'bg-[#004A99] text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
          </div>
 
          {/* MIDDLE COLUMN: ACTIVE INTERNATIONAL DESIGN CODES & STRUCTURE GENERATOR WIZARD */}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 bg-white px-2 py-1 border border-[#D1D1D1] rounded shadow-sm min-w-0">
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">Steel:</span>
              <select
                id="select-steel-code"
                value={steelCode}
                onChange={(e) => setSteelCode(e.target.value as SteelCode)}
                className="bg-[#F3F3F3] border border-[#D1D1D1] rounded px-1 py-0.5 text-[9px] font-bold text-[#004A99] focus:outline-none cursor-pointer max-w-[190px] xl:max-w-[230px]"
              >
                <option value="IS 800 (India) - Recommended">★ IS 800 (India) - Recommended</option>
                <option value="IS 800 (India) - Tata Steel Section Standard">★ IS 800 (India) - Tata Steel Section Standard</option>
                <option value="IS 800 (India) - Jindal Steel Section Standard">★ IS 800 (India) - Jindal Steel Section Standard</option>
                <option value="IS 800 (India) - Limit State Design">★ IS 800 (India) - Limit State Design</option>
                <option value="IS 800 (India) - Working Stress Design">★ IS 800 (India) - Working Stress Design</option>
              </select>
            </div>
 
            <span className="text-slate-300">|</span>
 
            <div className="flex items-center gap-1 min-w-0">
              <span className="text-[9px] font-bold text-slate-400 uppercase whitespace-nowrap">Concrete:</span>
              <select
                id="select-concrete-code"
                value={concreteCode}
                onChange={(e) => setConcreteCode(e.target.value as ConcreteCode)}
                className="bg-[#F3F3F3] border border-[#D1D1D1] rounded px-1 py-0.5 text-[9px] font-bold text-[#004A99] focus:outline-none cursor-pointer max-w-[180px] xl:max-w-[215px]"
              >
                <option value="IS 456 (India) - Recommended">★ IS 456 (India) - Recommended</option>
                <option value="IS 456 (India) - Limit State Design">★ IS 456 (India) - Limit State Design</option>
                <option value="IS 456 (India) - Working Stress Design">★ IS 456 (India) - Working Stress Design</option>
              </select>
            </div>
 
            <span className="text-slate-300">|</span>
 
            <button
              id="btn-actions-wizard"
              onClick={() => setShowWizard(true)}
              className="flex items-center gap-1 px-2.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold shadow-sm transition-all cursor-pointer uppercase tracking-wider"
            >
              🏢 Structure Wizard
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setShowModelExplorer((prev) => !prev)}
              className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer transition-all ${showModelExplorer ? 'bg-[#004A99] text-white border-[#004A99]' : 'bg-white border-[#D1D1D1] text-slate-700 hover:bg-slate-50'}`}
              title="Toggle ETABS Model Explorer Tree"
            >
              🗂️ Model Tree
            </button>

            {/* Quick Design Report summary trigger */}
            <button
              id="header-btn-report"
              onClick={() => {
                if (!results.isAnalyzed) {
                  alert('Please run structural analysis first (click "run analysis" in the top toolbar) before generating reports.');
                  return;
                }
                if (!isDesigned) {
                  setIsDesigned(true);
                }
                setShowDesignReport(true);
              }}
              className="flex items-center gap-1 px-2.5 py-0.5 rounded text-[10px] font-semibold bg-white border border-[#D1D1D1] text-slate-700 hover:bg-slate-50 cursor-pointer transition-all"
            >
              <FileText className="w-3.5 h-3.5 text-slate-500" />
              <span>Structural Report</span>
            </button>
          </div>
        </div>

        {/* ETABS Active Properties-of-Object Drawing Strip */}
        {(drawingMode === 'AddBeam' || drawingMode === 'AddColumn' || drawingMode === 'AddBrace') && (
          <div className="flex items-center justify-between px-3 py-1 bg-[#E8F0FE] border-b border-[#B8D1F3] text-[10px] text-[#004A99] font-semibold">
            <div className="flex items-center gap-2">
              <span className="font-bold uppercase tracking-wider">Properties of Object ({drawingMode}):</span>
              <select
                value={
                  drawingMode === 'AddColumn'
                    ? activeDrawColSectionId
                    : drawingMode === 'AddBrace'
                      ? activeDrawBraceSectionId
                      : activeDrawBeamSectionId
                }
                onChange={(e) => {
                  if (drawingMode === 'AddColumn') setActiveDrawColSectionId(e.target.value);
                  else if (drawingMode === 'AddBrace') setActiveDrawBraceSectionId(e.target.value);
                  else setActiveDrawBeamSectionId(e.target.value);
                }}
                className="bg-white border border-[#9BBCE8] rounded px-2 py-0.5 text-[10px] font-mono font-bold text-slate-800"
              >
                {sections.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name} ({s.shape})
                  </option>
                ))}
              </select>
              {drawingMode === 'AddBrace' && (
                <span className="bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded text-[9px] font-bold">
                  Auto Pin-Pin Releases Active
                </span>
              )}
            </div>
            <span className="text-[9px] text-slate-600">
              Click joints or grid snaps on canvas to draw. Switch section anytime.
            </span>
          </div>
        )}
      </header>

      {/* 2. SPLIT WORKSPACE WINDOW */}
      <div id="split-workspace-container" className="flex-1 flex min-h-0 min-w-0 overflow-hidden relative bg-[#F3F3F3]">
        {viewMode === 'Foundation' ? (
          <React.Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center bg-[#F3F3F3] text-[#004A99] font-bold text-xs">
                Loading Interactive Foundation &amp; Pile Plan Studio...
              </div>
            }
          >
            <FoundationWorkspace
              joints={joints}
              frames={frames}
              sections={sections}
              results={results}
              footingP={footingP}
              footingSbc={footingSbc}
              footingConcreteGrade={footingConcreteGrade}
              footingRebarDia={footingRebarDia}
              footingDepth={footingDepth}
              rcSteelGrade={rcSteelGrade}
              foundationType={foundationType}
              activeOverrideLabel={syncedFoundationOverride?.label ?? null}
              onSyncFoundationTakeoff={(override) => {
                setSyncedFoundationOverride(override);
                // RetainingWall is an additive structure — never overwrite building footing depth/grade/width from it.
                if (override?.modelSync && override.moduleKey !== 'RetainingWall') {
                  const ms = override.modelSync;
                  if (ms.sbc !== undefined) setFootingSbc(Math.max(25, Math.round(ms.sbc)));
                  if (ms.depthMm !== undefined) setFootingDepth(Math.max(150, Math.round(ms.depthMm)));
                  if (ms.fck !== undefined) setFootingConcreteGrade(Math.max(15, Math.round(ms.fck)));
                  if (ms.rebarDia !== undefined) setFootingRebarDia(Math.max(8, Math.round(ms.rebarDia)));
                  if (ms.foundationType !== undefined) setFoundationType(ms.foundationType);
                  if (ms.isolatedWidthM !== undefined) {
                    const supCount = joints.filter((j) => j.support && j.support !== 'Free').length;
                    setIsolatedWidthManual(supCount > 1 ? 0 : Math.max(0, Number(ms.isolatedWidthM.toFixed(2))));
                  }
                  if (ms.stripWidthM !== undefined) setStripWidthManual(Math.max(0, Number(ms.stripWidthM.toFixed(2))));
                  if (ms.raftLengthM !== undefined) setRaftLengthManual(Math.max(0, Number(ms.raftLengthM.toFixed(2))));
                  if (ms.raftWidthM !== undefined) setRaftWidthManual(Math.max(0, Number(ms.raftWidthM.toFixed(2))));
                }
              }}
              onSyncToApp={(vals) => {
                // User modification & Foundation Studio design are 1st priority — never silently bump depth or width here.
                if (vals.sbc !== undefined) setFootingSbc(Math.max(25, Math.round(vals.sbc)));
                if (vals.depthMm !== undefined) setFootingDepth(Math.max(150, Math.round(vals.depthMm)));
                if (vals.fck !== undefined) setFootingConcreteGrade(Math.max(15, Math.round(vals.fck)));
                if (vals.rebarDia !== undefined) setFootingRebarDia(Math.max(8, Math.round(vals.rebarDia)));
                if (vals.foundationType !== undefined) setFoundationType(vals.foundationType);
                if (vals.isolatedWidthM !== undefined) {
                  const supCount = joints.filter((j) => j.support && j.support !== 'Free').length;
                  setIsolatedWidthManual(supCount > 1 ? 0 : Math.max(0, Number(vals.isolatedWidthM.toFixed(2))));
                }
                if (vals.stripWidthM !== undefined) setStripWidthManual(Math.max(0, Number(vals.stripWidthM.toFixed(2))));
                if (vals.raftLengthM !== undefined) setRaftLengthManual(Math.max(0, Number(vals.raftLengthM.toFixed(2))));
                if (vals.raftWidthM !== undefined) setRaftWidthManual(Math.max(0, Number(vals.raftWidthM.toFixed(2))));
              }}
              onBackToModel={() => setViewMode('Model')}
            />
          </React.Suspense>
        ) : viewMode === 'BIM' ? (
          <React.Suspense
            fallback={
              <div className="flex-1 flex items-center justify-center bg-[#F3F3F3] text-[#004A99] font-bold text-xs">
                Loading 3D WebGL BIM Workspace...
              </div>
            }
          >
            <BimWorkspace
              joints={joints}
              frames={frames}
              slabs={slabs}
              materials={materials}
              sections={sections}
              loadCases={loadCases}
              combinations={combinations}
              results={results}
              gridSettings={gridSettings}
              fdnReport={bimFdnReport}
              footingDepthMm={footingDepth}
              footingConcreteGrade={footingConcreteGrade}
              archElements={bimArchElements}
              setArchElements={setBimArchElements}
              importedElements={bimImportedElements}
              setImportedElements={setBimImportedElements}
              issues={bimIssues}
              setIssues={setBimIssues}
              bimMaterials={bimMaterials}
              setBimMaterials={setBimMaterials}
              bimAssemblies={bimAssemblies}
              setBimAssemblies={setBimAssemblies}
              bbsRows={bimTakeoffBbsRows}
              rates={{ concreteRate, rebarRate, structuralSteelRate }}
              onTransferMaterialToStructural={(mat) => {
                setMaterials((prev) => (prev.some((m) => m.id === mat.id) ? prev.map((m) => (m.id === mat.id ? mat : m)) : [...prev, mat]));
              }}
              onTransferSectionToStructural={(sec) => {
                setSections((prev) => (prev.some((s) => s.id === sec.id) ? prev.map((s) => (s.id === sec.id ? sec : s)) : [...prev, sec]));
              }}
              onTransferStructuralModel={({ joints: nextJ, frames: nextF, slabs: nextS, gridSettings: nextG, extraSections }) => {
                if (extraSections.length > 0) {
                  setSections((prev) => {
                    const existingIds = new Set(prev.map((s) => s.id));
                    return [...prev, ...extraSections.filter((es) => !existingIds.has(es.id))];
                  });
                }
                setJoints(nextJ);
                setFrames(nextF);
                setSlabs(nextS);
                setGridSettings(nextG);
                setSyncedFoundationOverride(null);
                setSelectedJointId(null);
                setSelectedFrameId(null);
                setSelectedFrameIds([]);
                setSelectedSlabId(null);
              }}
              onJumpToStructuralMember={({ frameId, slabId, jointId }) => {
                setViewMode('Model');
                setPropertyTab('selection');
                if (frameId) {
                  setSelectedFrameId(frameId);
                  setSelectedFrameIds([frameId]);
                  setSelectedJointId(null);
                  setSelectedSlabId(null);
                } else if (slabId) {
                  setSelectedSlabId(slabId);
                  setSelectedFrameId(null);
                  setSelectedJointId(null);
                } else if (jointId) {
                  setSelectedJointId(jointId);
                  setSelectedFrameId(null);
                  setSelectedSlabId(null);
                }
              }}
            />
          </React.Suspense>
        ) : (
        <>
        {/* LEFT TOOLBAR */}
        <Toolbar
          activeMode={drawingMode}
          setActiveMode={setDrawingMode}
        />

        {/* COLLAPSIBLE ETABS MODEL EXPLORER TREE */}
        {showModelExplorer && (
          <aside className="w-40 lg:w-44 xl:w-52 bg-white border-r border-[#D1D1D1] flex flex-col flex-shrink-0 text-[10px] select-none overflow-hidden">
            <div className="px-2.5 py-1.5 bg-[#F0F0F0] border-b border-[#D1D1D1] font-bold text-[#004A99] uppercase tracking-wider flex items-center justify-between">
              <span>Model Explorer</span>
              <span className="font-mono text-[9px] text-slate-500">{joints.length}J / {frames.length}F</span>
            </div>
            <div className="flex-1 overflow-y-auto p-2 space-y-2.5">
              <div>
                <div className="font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>▾ Model Summary</span>
                </div>
                <div className="pl-2 space-y-0.5 text-slate-600 font-mono text-[9.5px]">
                  <div className="flex justify-between"><span>Joints:</span><span className="font-bold">{joints.length}</span></div>
                  <div className="flex justify-between"><span>Beams / Cols:</span><span className="font-bold">{frames.filter(f => f.type === 'Beam').length} / {frames.filter(f => f.type === 'Column').length}</span></div>
                  <div className="flex justify-between"><span>Braces / Slabs:</span><span className="font-bold">{frames.filter(f => f.type === 'Brace').length} / {slabs.length}</span></div>
                  <div className="flex justify-between">
                    <span>Diaphragm:</span>
                    <button onClick={() => setGridSettings({ ...gridSettings, rigidDiaphragm: !gridSettings.rigidDiaphragm })} className={`font-bold px-1 rounded cursor-pointer ${gridSettings.rigidDiaphragm ? 'bg-indigo-100 text-indigo-800' : 'bg-slate-100 text-slate-500'}`}>
                      {gridSettings.rigidDiaphragm ? 'Rigid' : 'Off'}
                    </button>
                  </div>
                </div>
              </div>

              <div>
                <div className="font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>▾ Story Levels</span>
                  <button onClick={() => setShowStoriesModal(true)} className="text-[9px] text-[#004A99] hover:underline cursor-pointer">Edit</button>
                </div>
                <div className="pl-2 space-y-0.5 font-mono text-[9.5px] text-slate-600">
                  {Array.from(new Set<number>(joints.map(j => Number(j.y.toFixed(2))))).sort((a, b) => b - a).map((y) => (
                    <div key={y} className="flex justify-between">
                      <span>{y === 0 ? 'Base' : `Level @`}</span>
                      <span className="font-bold">{y.toFixed(2)} m</span>
                    </div>
                  ))}
                  {joints.length === 0 && <div className="text-slate-400 italic">No nodes yet</div>}
                </div>
              </div>

              <div>
                <div className="font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>▾ Section Profiles ({sections.length})</span>
                  <button onClick={() => setPropertyTab('sections')} className="text-[9px] text-[#004A99] hover:underline cursor-pointer">+Add</button>
                </div>
                <div className="pl-2 space-y-0.5 text-[9.5px] text-slate-600 max-h-28 overflow-y-auto">
                  {sections.map(s => (
                    <div
                      key={s.id}
                      onClick={() => {
                        const ids = frames.filter(f => f.sectionId === s.id).map(f => f.id);
                        if (ids.length > 0) {
                          setSelectedFrameIds(ids);
                          setSelectedFrameId(ids[0]);
                          setPropertyTab('selection');
                        } else {
                          setPropertyTab('sections');
                        }
                      }}
                      className="truncate px-1 py-0.5 rounded hover:bg-sky-50 cursor-pointer flex justify-between"
                      title="Click to select all members using this section"
                    >
                      <span className="truncate font-semibold">{s.name}</span>
                      <span className="font-mono text-slate-400 ml-1">({frames.filter(f => f.sectionId === s.id).length})</span>
                    </div>
                  ))}
                </div>
              </div>

              <div>
                <div className="font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>▾ Load Cases ({loadCases.length})</span>
                  <button onClick={() => setPropertyTab('combos')} className="text-[9px] text-[#004A99] hover:underline cursor-pointer">Edit</button>
                </div>
                <div className="pl-2 space-y-0.5 text-[9.5px] text-slate-600">
                  {loadCases.map(lc => {
                    const targetCaseKey = results.caseResults?.[`CASE_${lc.id}`] ? `CASE_${lc.id}` : lc.id;
                    return (
                      <div
                        key={lc.id}
                        onClick={() => {
                          setActiveLoadCaseId(lc.id);
                          if (results.isAnalyzed && results.caseResults?.[targetCaseKey]) handleSelectCaseOrCombo(targetCaseKey);
                        }}
                        className={`px-1 py-0.5 rounded cursor-pointer flex justify-between ${displayedCaseId === targetCaseKey ? 'bg-sky-100 text-[#004A99] font-bold' : 'hover:bg-slate-100'}`}
                      >
                        <span className="truncate">{lc.name}</span>
                        <span className="font-mono text-[8.5px]">{lc.type}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="font-bold text-slate-700 mb-1 flex items-center justify-between">
                  <span>▾ Load Combos ({combinations.length})</span>
                </div>
                <div className="pl-2 space-y-0.5 text-[9.5px] text-slate-600 max-h-32 overflow-y-auto">
                  {results.isAnalyzed && results.caseResults?.['ENVELOPE'] && (
                    <div
                      onClick={() => handleSelectCaseOrCombo('ENVELOPE')}
                      className={`px-1 py-0.5 rounded cursor-pointer font-bold ${displayedCaseId === 'ENVELOPE' ? 'bg-emerald-100 text-emerald-800' : 'text-emerald-700 hover:bg-emerald-50'}`}
                    >
                      ★ Envelope (All Combos)
                    </div>
                  )}
                  {combinations.map(c => (
                    <div
                      key={c.id}
                      onClick={() => handleSelectCaseOrCombo(c.id)}
                      className={`truncate px-1 py-0.5 rounded cursor-pointer ${displayedCaseId === c.id ? 'bg-[#004A99] text-white font-bold' : 'hover:bg-slate-100'}`}
                    >
                      {c.name}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </aside>
        )}

        {/* CENTER VISUAL CAD STAGE & BOTTOM DATA SPLIT */}
        <div id="cad-results-split" className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden relative">
          <Canvas
            joints={joints}
            frames={frames}
            sections={sections}
            gridSettings={gridSettings}
            drawingMode={drawingMode}
            viewMode={viewMode}
            selectedJointId={selectedJointId}
            selectedFrameId={selectedFrameId}
            selectedFrameIds={selectedFrameIds}
            selectedSlabId={selectedSlabId}
            results={results}
            displayedCaseId={displayedCaseId}
            setSelectedJointId={setSelectedJointId}
            setSelectedFrameId={setSelectedFrameId}
            onToggleFrameSelection={handleToggleFrameSelection}
            setSelectedSlabId={setSelectedSlabId}
            onAddJoint={handleAddJoint}
            onAddFrame={handleAddFrame}
            onAddSlab={handleAddSlab}
            slabs={slabs}
            onAddVerticalColumn={handleAddVerticalColumn}
            onDeleteJoint={handleDeleteJoint}
            onDeleteFrame={handleDeleteFrame}
            onDeleteSlab={handleDeleteSlab}
            onAssignSupport={handleAssignSupport}
            onAssignJointLoad={handleAssignJointLoad}
            onAssignFrameLoad={handleAssignFrameLoad}
            activeLoadCaseId={activeLoadCaseId}
            viewpoint={viewpoint}
            setViewpoint={setViewpoint}
            analysisPlane={analysisPlane}
            setAnalysisPlane={setAnalysisPlane}
            onOptimizeAllRed={handleOptimizeAllRed}
            onSelectMemberForInspect={(frameId) => {
              setSelectedFrameId(frameId);
              setSelectedJointId(null);
              setPropertyTab('selection');
            }}
          />
        </div>

        {/* RIGHT PROPERTY INSPECTOR PANEL */}
        <PropertyPanel
          joints={joints}
          frames={frames}
          results={results}
          materials={materials}
          sections={sections}
          loadCases={loadCases}
          combinations={combinations}
          gridSettings={gridSettings}
          selectedJointId={selectedJointId}
          selectedFrameId={selectedFrameId}
          selectedSlabId={selectedSlabId}
          setSelectedSlabId={setSelectedSlabId}
          slabs={slabs}
          onUpdateSlab={handleUpdateSlab}
          onAutoDesignSlabs={handleAutoDesignSlabs}
          setGridSettings={setGridSettings}
          onUpdateJoint={handleUpdateJoint}
          onUpdateFrame={handleUpdateFrame}
          onAddSection={handleAddSection}
          onDeleteSection={handleDeleteSection}
          onAddMaterial={handleAddMaterial}
          onAddLoadCase={handleAddLoadCase}
          onUpdateCombination={handleUpdateCombination}
          selectedFrameIds={selectedFrameIds}
          onBatchAssignFrames={handleBatchAssignFrames}
          onClearFrameSelection={() => { setSelectedFrameIds([]); setSelectedFrameId(null); }}
          displayedCaseId={displayedCaseId}
          onSelectCaseOrCombo={handleSelectCaseOrCombo}
          onAutoGenerateCombos={handleAutoGenerateCombos}
          onOptimizeSteel={handleOptimizeSteel}
          activeLoadCaseId={activeLoadCaseId}
          setActiveLoadCaseId={setActiveLoadCaseId}
          activeComboId={activeComboId}
          setActiveComboId={setActiveComboId}
          slabLx={slabLx}
          setSlabLx={setSlabLx}
          slabLy={slabLy}
          setSlabLy={setSlabLy}
          slabLiveLoad={slabLiveLoad}
          setSlabLiveLoad={setSlabLiveLoad}
          slabFF={slabFF}
          setSlabFF={setSlabFF}
          slabThickness={slabThickness}
          setSlabThickness={setSlabThickness}
          slabRebarDia={slabRebarDia}
          setSlabRebarDia={setSlabRebarDia}
          footingP={footingP}
          setFootingP={setFootingP}
          footingSbc={footingSbc}
          setFootingSbc={setFootingSbc}
          footingConcreteGrade={footingConcreteGrade}
          setFootingConcreteGrade={setFootingConcreteGrade}
          footingRebarDia={footingRebarDia}
          setFootingRebarDia={setFootingRebarDia}
          footingDepth={footingDepth}
          setFootingDepth={setFootingDepth}
          foundationType={foundationType}
          setFoundationType={setFoundationType}
          isolatedWidthManual={isolatedWidthManual}
          setIsolatedWidthManual={setIsolatedWidthManual}
          stripWidthManual={stripWidthManual}
          setStripWidthManual={setStripWidthManual}
          raftLengthManual={raftLengthManual}
          setRaftLengthManual={setRaftLengthManual}
          raftWidthManual={raftWidthManual}
          setRaftWidthManual={setRaftWidthManual}
          concreteRate={concreteRate}
          setConcreteRate={setConcreteRate}
          rebarRate={rebarRate}
          setRebarRate={setRebarRate}
          structuralSteelRate={structuralSteelRate}
          setStructuralSteelRate={setStructuralSteelRate}
          isDesigned={isDesigned}
          onRunDesign={handleRunDesignChecks}
          onOpenFoundationStudio={() => setViewMode('Foundation')}
          activeTab={propertyTab}
          setActiveTab={setPropertyTab}
          rcConcreteGrade={rcConcreteGrade}
          setRcConcreteGrade={(newGrade: number) => {
            const prevGrade = rcConcreteGrade;
            setRcConcreteGrade(newGrade);
            setMaterials((prev) =>
              prev.map((m) =>
                m.id === 'M2' || (m.type === 'Concrete' && Math.abs(m.f_yield_or_c - prevGrade) < 0.5 && !m.name.toLowerCase().includes('footing'))
                  ? {
                      ...m,
                      name: m.id === 'M2' ? `M${newGrade} Concrete (IS 456 Slab/Beam/Col)` : m.name.replace(/\bM\d{2,3}\b/, `M${newGrade}`),
                      f_yield_or_c: newGrade,
                      E: Number((5 * Math.sqrt(newGrade)).toFixed(2)),
                    }
                  : m
              )
            );
          }}
          rcSteelGrade={rcSteelGrade}
          setRcSteelGrade={setRcSteelGrade}
          rcClearCoverBeam={rcClearCoverBeam}
          setRcClearCoverBeam={setRcClearCoverBeam}
          rcClearCoverColumn={rcClearCoverColumn}
          setRcClearCoverColumn={setRcClearCoverColumn}
          rcMainBarDiaBeam={rcMainBarDiaBeam}
          setRcMainBarDiaBeam={setRcMainBarDiaBeam}
          rcMainBarDiaColumn={rcMainBarDiaColumn}
          setRcMainBarDiaColumn={setRcMainBarDiaColumn}
          rcStirrupDia={rcStirrupDia}
          setRcStirrupDia={setRcStirrupDia}
          rcStirrupLegs={rcStirrupLegs}
          setRcStirrupLegs={setRcStirrupLegs}
          rcDuctileIS13920={rcDuctileIS13920}
          setRcDuctileIS13920={setRcDuctileIS13920}
          syncedFoundationOverride={syncedFoundationOverride}
          onAutoAssignIS875Loads={handleAutoAssignIS875Loads}
        />
        </>
        )}

        {/* 4. MODAL OVERLAY: GRAPHICAL DESIGN REPORT */}
        {showDesignReport && (() => {
          const takeoff = generateProjectTakeoff({
            joints,
            frames,
            slabs,
            loadCases,
            materials,
            sections,
            results,
            rcDesignSpecs,
            slabLx,
            slabLy,
            slabLiveLoad,
            slabFF,
            slabThickness,
            slabRebarDia,
            footingP,
            footingSbc,
            footingConcreteGrade,
            footingRebarDia,
            footingDepth,
            foundationType,
            isolatedWidthManual,
            stripWidthManual,
            raftLengthManual,
            raftWidthManual,
            concreteRate,
            rebarRate,
            structuralSteelRate,
            customFoundationBbsOverride: syncedFoundationOverride ?? undefined,
          });

            const {
            beams,
            columns,
            concreteBeams,
            concreteColumns,
            slabDesign,
            modeledSlabDesigns,
            shearWallDesigns,
            hasModeledSlabs,
            numSlabPanels,
            totalSlabArea,
            slabConcreteVol,
            fdnReport,
            numFootings,
            footingDepthEffectiveMm,
            memberDetails,
            bbsRows,
            weightByDia,
            totalBbsRebarWeight,
            totalStructuralSteelWeight,
            totalSteelPaintAreaM2,
            concreteByGrade,
            rccFootingVol,
            rccColumnVol,
            rccBeamVol,
            rccShearWallVol,
            rccSlabVol,
            pccBlindingVol,
            totalConcreteVolOverall,
            totalExcavationVolume,
            footingFormworkArea,
            columnFormworkArea,
            beamFormworkArea,
            shearWallFormworkArea,
            slabFormworkArea,
            totalFormworkArea,
            rates,
            costs,
          } = takeoff;

          const {
            r,
            isTwoWay,
            dEffMm: d_slab,
            selfWeight,
            totalFactoredLoad,
            Mux,
            Muy,
            astMin,
            astMainX: astRequired,
            astMainY,
            spacingMainX: roundedSpacingMain,
            spacingMainY: roundedSpacingDist,
            distBarDia,
            actualL_d,
            limitL_d,
            deflectionPass,
          } = slabDesign;

          const footingSideRounded =
            fdnReport.selectedType === 'Isolated'
              ? fdnReport.isolated.criticalDesign.sideRounded
              : fdnReport.selectedType === 'Strip'
                ? (fdnReport.strip.designs[0]?.widthProvided ?? 1.2)
                : fdnReport.selectedType === 'Raft'
                  ? Math.max(fdnReport.raft.length, fdnReport.raft.width)
                  : 1.5;

          const totalFootingConcreteVol = syncedFoundationOverride
            ? rccFootingVol
            : fdnReport.selectedType === 'Isolated'
              ? fdnReport.isolated.totalConcreteVol
              : fdnReport.selectedType === 'Strip'
                ? fdnReport.strip.totalConcreteVol
                : fdnReport.selectedType === 'Raft'
                  ? fdnReport.raft.concreteVol
                  : rccFootingVol;

          const activeFoundationLabel = syncedFoundationOverride
            ? (syncedFoundationOverride.foundationTypeLabel || syncedFoundationOverride.label)
            : fdnReport.selectedType === 'Isolated'
              ? `Isolated Column Foundations (x${numFootings})`
              : fdnReport.selectedType === 'Strip'
                ? `Continuous Strip Foundations (x${fdnReport.strip.designs.length})`
                : fdnReport.selectedType === 'Raft'
                  ? 'Monolithic Raft/Mat Foundation'
                  : `Bored RC Pile & Caps (x${numFootings})`;

          const activeFoundationDims = syncedFoundationOverride
            ? syncedFoundationOverride.detailingSummary.dimensionsText
            : fdnReport.selectedType === 'Isolated'
              ? `${footingSideRounded.toFixed(2)}m x ${footingSideRounded.toFixed(2)}m (d=${footingDepthEffectiveMm}mm)`
              : fdnReport.selectedType === 'Strip'
                ? `Width ${footingSideRounded.toFixed(2)}m (Thickness ${footingDepthEffectiveMm}mm)`
                : fdnReport.selectedType === 'Raft'
                  ? `${fdnReport.raft.length.toFixed(1)}m x ${fdnReport.raft.width.toFixed(1)}m (Thickness: ${fdnReport.raft.D_mm}mm)`
                  : `Cap Depth ${footingDepthEffectiveMm}mm`;

          const activeFoundationSbc = syncedFoundationOverride?.designMetrics?.sbcKPa ?? footingSbc;
          const activeFoundationGrade = syncedFoundationOverride?.designMetrics?.concreteGrade ?? footingConcreteGrade;
          const activeFoundationFy = syncedFoundationOverride?.designMetrics?.steelGrade ?? rcDesignSpecs.steelGrade;
          const activeFoundationRebarDia = syncedFoundationOverride?.designMetrics?.rebarDiaMm ?? footingRebarDia;
          const activeReportTab = reportTab === 'shearwall' && shearWallDesigns.length === 0 ? 'summary' : reportTab;

          const totalSlabSteelWeight = bbsRows
            .filter(row => {
              const ml = row.member.toLowerCase();
              return (
                ml.includes('slab') &&
                !ml.includes('raft') &&
                !ml.includes('retaining') &&
                !ml.includes('heel') &&
                !ml.includes('toe')
              );
            })
            .reduce((sum, row) => sum + row.totalWeight, 0);

          const totalFootingSteelWeight = bbsRows
            .filter(row => {
              const ml = row.member.toLowerCase();
              return (
                ml.includes('footing') ||
                ml.includes('raft') ||
                ml.includes('pile') ||
                ml.includes('combined') ||
                ml.includes('strap') ||
                ml.includes('retaining') ||
                ml.includes('sloped') ||
                ml.includes('stem') ||
                ml.includes('heel') ||
                ml.includes('toe')
              );
            })
            .reduce((sum, row) => sum + row.totalWeight, 0);

          const totalShearWallSteelWeight = bbsRows
            .filter(row => row.member.toLowerCase().includes('shear wall'))
            .reduce((sum, row) => sum + row.totalWeight, 0);

          const rateRccFooting = rates.rccFooting;
          const rateRccColumn = rates.rccColumn;
          const rateRccBeam = rates.rccBeam;
          const rateRccShearWall = rates.rccShearWall;
          const rateRccSlab = rates.rccSlab;
          const ratePccBlinding = rates.pccBlinding;
          const rateFormworkFooting = rates.formworkFooting;
          const rateFormworkColumn = rates.formworkColumn;
          const rateFormworkBeam = rates.formworkBeam;
          const rateFormworkShearWall = rates.formworkShearWall;
          const rateFormworkSlab = rates.formworkSlab;

          const costExcavation = costs.excavation;
          const costPccBlinding = costs.pccBlinding;
          const costFootingConcrete = costs.rccFooting;
          const costColumnConcrete = costs.rccColumn;
          const costBeamConcrete = costs.rccBeam;
          const costShearWallConcrete = costs.rccShearWall;
          const costSlabConcrete = costs.rccSlab;
          const costFormworkFooting = costs.formworkFooting;
          const costFormworkColumn = costs.formworkColumn;
          const costFormworkBeam = costs.formworkBeam;
          const costFormworkShearWall = costs.formworkShearWall;
          const costFormworkSlab = costs.formworkSlab;
          const costRebar = costs.rebar;
          const costStructuralSteel = costs.structuralSteel;
          const grandTotalCostVal = costs.grandTotal;

          const activeGrades = Object.keys(concreteByGrade).map(Number).sort((a, b) => a - b);
          const concreteGradeLabel = activeGrades.length > 0
            ? activeGrades.map(g => `M${g}`).join('/')
            : `M${rcDesignSpecs.concreteGrade}`;

          const handleExportToExcel = async () => {
            try {
            // Sheet 1: Summary & Sizes
            const summaryData: any[][] = [
              ["TENSORA STRUCTURE - DESIGN DOSSIER SUMMARY"],
              ["Project Name", "Tensora Structure"],
              ["Export Date", new Date().toLocaleDateString('en-IN')],
              [],
              ["1. KEY METRICS SUMMARY"],
              ["Metric Description", "Quantity/Value", "Unit"],
              ["Column Members", columns.length, "Nos"],
              ["Beam Members", beams.length, "Nos"],
              ["Estimated Slab Panels", numSlabPanels, "Nos"],
              ["Foundation Footings (SBC Verified)", numFootings, "Nos"],
              ["Total Excavation Volume (IS 1200 Part I)", parseFloat(totalExcavationVolume.toFixed(2)), "m³"],
              ["Total Concrete Volume (IS 1200 Part II)", parseFloat(totalConcreteVolOverall.toFixed(2)), "m³"],
              ["Total Rebar Steel Weight (IS 1200 Part V)", parseFloat(totalBbsRebarWeight.toFixed(1)), "kg"],
              ["Total Structural Steel Weight (IS 1200 Part XIV)", parseFloat(totalStructuralSteelWeight.toFixed(1)), "kg"],
              ["Structural Steel Paint / Primer Area (m²)", parseFloat(totalSteelPaintAreaM2.toFixed(1)), "m²"],
              ["Total Formwork / Shuttering Area (IS 1200 Part V)", parseFloat(totalFormworkArea.toFixed(1)), "m²"],
              ["Grand Total Structural Cost Estimate", parseFloat(grandTotalCostVal.toFixed(2)), "INR"],
              [],
              ["2. STRUCTURAL MEMBER SIZING TAKEOFF SCHEDULE"],
              ["Type", "Member ID", "Assigned Profile/Section", "Dimensions", "Length / Span (m)", "Concrete Volume (m³)", "Rebar Weight (kg)", "Steel Weight (kg)"]
            ];

            // Slab Row
            summaryData.push([
              "Slab",
              "SLAB_TYP",
              hasModeledSlabs ? `Modeled Floor Slab Panels (x${numSlabPanels})` : `Estimated Slab Panels (x${numSlabPanels})`,
              `${slabDesign.shortSpan.toFixed(1)}m x ${slabDesign.longSpan.toFixed(1)}m (D=${slabThickness}mm)`,
              `Area: ${totalSlabArea.toFixed(1)} m²`,
              parseFloat(slabConcreteVol.toFixed(2)),
              parseFloat(totalSlabSteelWeight.toFixed(1)),
              0
            ]);

            // Footing Row
            summaryData.push([
              "Footing",
              syncedFoundationOverride ? "FTG_SYNC" : "FTG_TYP",
              syncedFoundationOverride
                ? `${activeFoundationLabel} (${syncedFoundationOverride.isManualEdit ? 'Manual Priority' : 'Optimized'})`
                : activeFoundationLabel,
              activeFoundationDims,
              `SBC: ${activeFoundationSbc} kN/m²`,
              parseFloat(totalFootingConcreteVol.toFixed(2)),
              parseFloat(totalFootingSteelWeight.toFixed(1)),
              0
            ]);

            // Shear Wall summary row (separate from columns/beams/slabs/footings)
            if (shearWallDesigns.length > 0) {
              summaryData.push([
                "Shear Wall",
                "SW_CORE",
                `IS 13920:2016 Shear Wall Panels (x${shearWallDesigns.length})`,
                `${shearWallDesigns.filter((w) => w.needsBoundaryElement).length} w/ SBE · ${shearWallDesigns.filter((w) => w.status === 'Pass').length}/${shearWallDesigns.length} PASS`,
                `Formwork: ${shearWallFormworkArea.toFixed(1)} m²`,
                parseFloat(rccShearWallVol.toFixed(2)),
                parseFloat(totalShearWallSteelWeight.toFixed(1)),
                0
              ]);
            }

            // Member details rows
            memberDetails.forEach(m => {
              summaryData.push([
                m.type,
                m.id,
                m.sectionName,
                m.sizeLabel,
                parseFloat(m.length.toFixed(2)),
                m.concreteVol > 0 ? parseFloat(m.concreteVol.toFixed(2)) : "-",
                m.rebarWeight > 0 ? parseFloat(m.rebarWeight.toFixed(1)) : "-",
                m.steelWeight > 0 ? parseFloat(m.steelWeight.toFixed(1)) : "-"
              ]);
            });

            // Sheet 2: Stress & Code Design
            const stressData: any[][] = [
              ["TENSORA STRUCTURE - STRESS & SAFETY CODE DESIGN CHECKS"],
              ["Applied Concrete Standard", concreteCode],
              ["Applied Steel Standard", steelCode],
              [],
              ["Member ID", "Type", "Section Profile", "Governing Combo", "Max Unity Ratio (Demand/Capacity)", "Design Status", "Override / Code Flags", "Rebar / Stirrups / Confining / Side-Face", "Analytical Check / Failure Check Formula Applied", "Remedy Note"]
            ];

            frames.forEach(f => {
              const forces = results.frameForces[f.id];
              const sect = sections.find(s => s.id === f.sectionId);
              const d = forces?.design;
              const flags: string[] = [];
              if (f.rcOverrides && Object.values(f.rcOverrides).some((v) => v !== undefined)) flags.push("Manual RC");
              if (f.rcOverrides?.useCouplersIS16172) flags.push("IS 16172 Couplers");
              if (f.rcOverrides?.ductileIS13920 ?? rcDesignSpecs.ductileIS13920) flags.push("IS 13920 Ductile");
              if (f.steelOverrides && Object.values(f.steelOverrides).some((v) => v !== undefined && v !== 0)) flags.push("Manual Steel");
              const rcDetailParts: string[] = [];
              if (d?.mainBarsText) rcDetailParts.push(d.mainBarsText);
              if (d?.shearStirrupsText) rcDetailParts.push(`Stirrups: ${d.shearStirrupsText}`);
              if (d?.confiningSpacingMm) rcDetailParts.push(`Conf: @${d.confiningSpacingMm}mm (Ash=${(d.confiningAshReqMm2 ?? 0).toFixed(0)}mm²)`);
              if ((d?.sideFaceSteelReqMm2 ?? 0) > 0) rcDetailParts.push(`Side-face: ${d!.sideFaceSteelReqMm2!.toFixed(0)}mm²`);
              stressData.push([
                f.id,
                f.type,
                sect ? sect.name : "N/A",
                d?.governingComboName || "Active",
                d ? parseFloat(d.ratio.toFixed(3)) : "N/A",
                d ? d.status.toUpperCase() : "UNSOLVED",
                flags.join(", ") || "-",
                rcDetailParts.join(" | ") || "-",
                d ? d.detail : "Run structural solver to inspect analytical checks.",
                d?.remedyNote || "-"
              ]);
            });

            // Sheet 3: Slab & Footing Design
            const slabFootingData: any[][] = [
              ["TENSORA STRUCTURE - SLAB & FOUNDATION DESIGN DOSSIER"],
              [],
              ["1. SLAB REINFORCEMENT DESIGN (IS 456 Annex D)"],
              ["Design Parameter", "Calculated Value", "Unit / Reference Limit"],
              ["Slab Classification", isTwoWay ? "Two-Way Slab" : "One-Way Slab", `Aspect Ratio Ly/Lx = ${r.toFixed(2)}`],
              ["Panel Clear Dimensions", `${slabDesign.shortSpan.toFixed(2)}m x ${slabDesign.longSpan.toFixed(2)}m`, `Total Slab Thickness = ${slabThickness} mm (d_eff = ${d_slab.toFixed(0)} mm)`],
              ["Slab Self Weight (Dead Load)", parseFloat(selfWeight.toFixed(2)), "kN/m² (Density = 25 kN/m³)"],
              ["Floor Finish (FF)", parseFloat(slabFF.toFixed(2)), "kN/m²"],
              ["Imposed Live Load (IS 875)", parseFloat(slabLiveLoad.toFixed(2)), "kN/m²"],
              ["Ultimate Factored Load (1.5x)", parseFloat(totalFactoredLoad.toFixed(2)), "kN/m²"],
              ["Max Bending Moment (Mux / Muy)", `${Mux.toFixed(2)} / ${Muy.toFixed(2)}`, "kNm/m"],
              ["Required Tensile Steel (Ast,x / Ast,y)", `${astRequired.toFixed(1)} / ${astMainY.toFixed(1)}`, "mm²/m"],
              ["Minimum Code Steel (Ast,min)", parseFloat(astMin.toFixed(1)), "mm²/m (0.12% gross area per IS 456)"],
              ["Slab Main Steel Layout (Short Span)", `T${slabDesign.rebarDia} @ ${roundedSpacingMain}mm C/C`, "Main tension face steel spacing"],
              ["Slab Transverse / Dist. Steel (Long Span)", `T${isTwoWay ? slabDesign.rebarDia : distBarDia} @ ${roundedSpacingDist}mm C/C`, isTwoWay ? "Long-span bending steel" : "Distribution temperature steel"],
              ["L/d Deflection Safety Status", (deflectionPass ? "PASS" : "FAIL"), `Span/effective depth ratio L/d: ${actualL_d.toFixed(1)} (Limit: ${limitL_d})`],
              ...(modeledSlabDesigns.length > 0
                ? [
                    [],
                    ["1.1 INDIVIDUAL MODELED SLAB PANELS SCHEDULE (IS 456:2000 Annex D)"],
                    ["Slab ID", "Span Lx x Ly (m)", "D (mm)", "Edge Condition", "LL / FF (kN/m²)", "Mux / Muy (kNm/m)", "Ast,x / Ast,y (mm²/m)", "Short-Span Steel", "Long-Span / Dist. Steel", "Cover (mm)", "L/d", "Torsion Corners", "Overrides", "Status"],
                    ...modeledSlabDesigns.map(({ slab: sl, derived, des }) => {
                      const ov = sl.overrides;
                      const ovTags: string[] = [];
                      if (ov?.edgeCondition) ovTags.push("Edge");
                      if (ov?.thicknessMm) ovTags.push("D");
                      if (ov?.rebarDia) ovTags.push("Ø");
                      if (ov?.clearCoverMm) ovTags.push("Cov");
                      if (ov?.exposureCondition) ovTags.push("Exp");
                      if (ov?.liveLoad !== undefined) ovTags.push("LL");
                      if (ov?.floorFinish !== undefined) ovTags.push("FF");
                      if (ov?.steelGrade !== undefined) ovTags.push("fy");
                      return [
                        sl.id,
                        `${derived.lx.toFixed(2)} x ${derived.ly.toFixed(2)}`,
                        derived.thicknessMm,
                        derived.edgeCondition,
                        `${derived.liveLoad.toFixed(1)} / ${derived.floorFinish.toFixed(1)}`,
                        `${des.Mux.toFixed(2)} / ${des.Muy.toFixed(2)}`,
                        `${des.astMainX.toFixed(0)} / ${des.astMainY.toFixed(0)}`,
                        `T${des.rebarDia} @ ${des.spacingMainX}mm`,
                        `T${des.isTwoWay ? des.rebarDia : des.distBarDia} @ ${des.spacingMainY}mm`,
                        des.clearCoverMm,
                        `${des.actualL_d.toFixed(1)}/${des.limitL_d}`,
                        des.torsionCornersCount ?? 0,
                        ovTags.length > 0 ? `Manual (${ovTags.join('/')})` : "Auto IS 456",
                        !des.designFail && des.deflectionPass ? "PASS" : "FAIL",
                      ];
                    }),
                  ]
                : []),
              [],
              ["2. FOUNDATION SCHEDULE DETAILS (IS 456:2000 & IS 6403)"],
              ["Design Parameter", "Calculated Value", "Unit / Code Reference"],
              ["Foundation Layout Type", activeFoundationLabel, syncedFoundationOverride ? (syncedFoundationOverride.isManualEdit ? "Synced from Foundation Studio — Manual Priority" : "Synced from Foundation Studio — Optimized") : "Selected structural class"],
              ["Soil Safe Bearing Capacity (SBC)", activeFoundationSbc, "kN/m² (SBC limit pressure)"],
              ["Concrete Grade", `M${activeFoundationGrade}`, `fck = ${activeFoundationGrade} N/mm²`],
              ["Steel Grade", `Fe${activeFoundationFy}`, `fy = ${activeFoundationFy} N/mm²`],
              ["Two-Way Punching Shear Stress Limit", parseFloat((0.25 * Math.sqrt(activeFoundationGrade)).toFixed(3)), "MPa (IS 456 Limit)"],
              []
            ];

            // Foundation Schedule details — Synced Foundation Studio override takes 1st priority!
            if (syncedFoundationOverride) {
              slabFootingData.push([`2.1 Synced Foundation Studio Design (${syncedFoundationOverride.isManualEdit ? "Manual Priority" : "Optimized"})`]);
              slabFootingData.push(["Property", "Value", "Remarks"]);
              slabFootingData.push(["Module / Type", syncedFoundationOverride.foundationTypeLabel || syncedFoundationOverride.label, syncedFoundationOverride.label]);
              slabFootingData.push(["Design Status", syncedFoundationOverride.designStatus || "N/A", syncedFoundationOverride.isManualEdit ? "User manual modifications applied" : "Auto-optimized"]);
              slabFootingData.push(["Dimensions Summary", syncedFoundationOverride.detailingSummary.dimensionsText, syncedFoundationOverride.detailingSummary.notes || ""]);
              slabFootingData.push(["Reinforcement Summary", syncedFoundationOverride.detailingSummary.steelText, "Exact IS 2502 BBS synced"]);
              slabFootingData.push(["Concrete Volume", parseFloat(syncedFoundationOverride.concreteVolM3.toFixed(2)), "m³"]);
              slabFootingData.push(["Excavation Volume", parseFloat(syncedFoundationOverride.excavationVolM3.toFixed(2)), "m³"]);
              slabFootingData.push(["Formwork Area", parseFloat(syncedFoundationOverride.formworkAreaM2.toFixed(2)), "m²"]);
              if (syncedFoundationOverride.pccVolM3 !== undefined) {
                slabFootingData.push(["PCC Blinding Volume", parseFloat(syncedFoundationOverride.pccVolM3.toFixed(2)), "m³"]);
              }
              if (syncedFoundationOverride.keyDimensions && syncedFoundationOverride.keyDimensions.length > 0) {
                syncedFoundationOverride.keyDimensions.forEach((kd) => {
                  slabFootingData.push([kd.label, kd.value, "Key Dimension"]);
                });
              }
              if (syncedFoundationOverride.checksSummary && syncedFoundationOverride.checksSummary.length > 0) {
                slabFootingData.push([]);
                slabFootingData.push(["2.2 Synced Geotechnical & Structural Checks"]);
                slabFootingData.push(["Check", "Demand", "Limit", "Status"]);
                syncedFoundationOverride.checksSummary.forEach((ch) => {
                  slabFootingData.push([ch.label, ch.demand, ch.limit, ch.status]);
                });
              }
              if (syncedFoundationOverride.pileSchedule && syncedFoundationOverride.pileSchedule.length > 0) {
                slabFootingData.push([]);
                slabFootingData.push(["2.3 Synced Pile Group Schedule"]);
                slabFootingData.push(["Group ID", "Pile Count", "Pile Dia (mm)", "Length (m)", "Cap Size (m)", "Cap Depth (mm)", "Max Comp (kN)", "Max Tens (kN)", "Status"]);
                syncedFoundationOverride.pileSchedule.forEach((ps) => {
                  slabFootingData.push([
                    ps.groupId, ps.pileCount, ps.pileDiaMm, Number(ps.pileLengthM.toFixed(2)),
                    ps.capSizeM, ps.capDepthMm, Number(ps.maxCompKN.toFixed(1)), Number(ps.maxTensKN.toFixed(1)), ps.status
                  ]);
                });
              }
            } else if (fdnReport.selectedType === 'Isolated') {
              slabFootingData.push(["2.1 Detailed Isolated Footing Schedule"]);
              slabFootingData.push(["Footing ID", "Location (X, Z)", "Service Axial Load P (kN)", "Ultimate Load Pu (kN)", "Design Sizing (L x B)", "Depth D (mm)", "Max Soil Contact Pressure (kN/m²)", "Mesh Reinforcement", "Punching Stress (MPa)", "One-Way Shear (MPa)", "Status"]);
              fdnReport.isolated.designs.forEach(fd => {
                slabFootingData.push([
                  fd.jointId,
                  `X=${fd.x.toFixed(1)}m, Z=${fd.z.toFixed(1)}m`,
                  parseFloat(fd.P.toFixed(1)),
                  parseFloat(fd.Pu.toFixed(1)),
                  `${fd.sideRounded.toFixed(2)}m x ${fd.sideRounded.toFixed(2)}m`,
                  footingDepth,
                  parseFloat(fd.actualPressure.toFixed(1)),
                  `T${footingRebarDia} @ ${fd.spacingRounded}mm C/C`,
                  parseFloat(fd.punchingStress.toFixed(2)),
                  parseFloat(fd.oneWayShearStress.toFixed(2)),
                  fd.overallStatus ?? fd.sbcStatus
                ]);
              });
            } else if (fdnReport.selectedType === 'Strip') {
              slabFootingData.push(["2.1 Detailed Continuous Strip Footing Schedule"]);
              slabFootingData.push(["Strip ID", "Supported Joints", "Combined Load P (kN)", "Ultimate Load Pu (kN)", "Length L (m)", "Provided Width B (m)", "Depth D (mm)", "Max Soil Pressure (kN/m²)", "Transverse Main Steel", "SBC Status"]);
              fdnReport.strip.designs.forEach(sd => {
                slabFootingData.push([
                  sd.id,
                  sd.joints.join(', '),
                  parseFloat(sd.P_total.toFixed(1)),
                  parseFloat(sd.Pu_total.toFixed(1)),
                  parseFloat(sd.length.toFixed(2)),
                  parseFloat(sd.widthProvided.toFixed(2)),
                  sd.D_mm,
                  parseFloat(sd.actualPressure.toFixed(1)),
                  `T${footingRebarDia} @ ${sd.spacingTransverse}mm C/C`,
                  sd.sbcStatus
                ]);
              });
            } else if (fdnReport.selectedType === 'Raft') {
              slabFootingData.push(["2.1 Monolithic Raft / Mat Foundation Specifications"]);
              slabFootingData.push(["Property Name", "Design Sizing Value", "Unit / Code Limit Check"]);
              slabFootingData.push(["Total Combined Axial Load", parseFloat(fdnReport.raft.P_total.toFixed(1)), "kN"]);
              slabFootingData.push(["Raft Length L", parseFloat(fdnReport.raft.length.toFixed(2)), "m"]);
              slabFootingData.push(["Raft Width B", parseFloat(fdnReport.raft.width.toFixed(2)), "m"]);
              slabFootingData.push(["Concrete Depth D", fdnReport.raft.D_mm, "mm"]);
              slabFootingData.push(["Average Soil Contact Pressure", parseFloat(fdnReport.raft.actualPressure.toFixed(1)), `kN/m² (SBC limit: ${footingSbc} kN/m²)`]);
              slabFootingData.push(["Soil Bearing Check Status", fdnReport.raft.sbcStatus, fdnReport.raft.sbcStatus === 'PASS' ? "SAFE" : "EXCEEDED"]);
              slabFootingData.push(["Required Mesh Steel Layout", `T${Math.max(12, footingRebarDia)} @ ${fdnReport.raft.spacingDir1}mm C/C`, "Both directions top & bottom face"]);
            } else {
              slabFootingData.push(["2.1 Bored RC Pile Foundation Schedule"]);
              slabFootingData.push(["Property / Specification", "Value", "Remarks"]);
              slabFootingData.push(["Foundation Class", "IS 2911 Friction / End-Bearing Piles", "Deep foundation design"]);
              slabFootingData.push(["Number of Pile Caps / Supports", numFootings, "Corresponds to column support nodes"]);
              slabFootingData.push(["Recommended Pile Cap / Footing Depth", `${footingDepth} mm`, "Use Foundation Studio (Pile Plan) for site borehole layout"]);
              slabFootingData.push(["Status Message", fdnReport.pile.message, "Structural recommendations"]);
            }

            // Sheet 4: BOQ
            const boqData: any[][] = [
              ["TENSORA STRUCTURE - BILL OF QUANTITIES (BOQ) AS PER CPWD DSR GUIDELINES"],
              [],
              ["Item Code", "CPWD DSR Schedule Item Description (IS-1200 Specification)", "Quantity", "Unit", "Rate (₹)", "Amount (₹)"],
              ["SUB-HEAD II: EARTH WORK (As per IS-1200 Part I)"],
              [
                "DSR 2.8.1",
                "Earthwork in excavation by mechanical/manual means in foundation trenches of width up to 1.5 m, including getting out, ramming, and disposal of surplus excavated earth up to 1.5 m depth.",
                parseFloat(totalExcavationVolume.toFixed(2)),
                "m³",
                rates.excavation,
                parseFloat(costExcavation.toFixed(0))
              ],
              ["SUB-HEAD V: REINFORCED CEMENT CONCRETE (As per IS-1200 Part II & V)"],
              ...(pccBlindingVol > 0
                ? [[
                    "DSR 4.1.8",
                    "Providing and laying PCC 1:4:8 (M10) leveling course / blinding below foundations (100 mm thick, 150 mm projection all round).",
                    parseFloat(pccBlindingVol.toFixed(2)),
                    "m³",
                    parseFloat(ratePccBlinding.toFixed(0)),
                    parseFloat(costPccBlinding.toFixed(0)),
                  ]]
                : []),
              [
                "DSR 5.1.1",
                `Providing and laying in position machine-mixed design mix M${activeFoundationGrade} grade concrete in foundations and footings, excluding cost of centering, shuttering, and steel reinforcement.`,
                parseFloat(rccFootingVol.toFixed(2)),
                "m³",
                parseFloat(rateRccFooting.toFixed(0)),
                parseFloat(costFootingConcrete.toFixed(0))
              ],
              [
                "DSR 5.1.2",
                `RCC ${concreteGradeLabel} grade in columns, pillars, and piers, including hoisting, compacting, and finishing complete, excluding cost of reinforcement and shuttering.`,
                parseFloat(rccColumnVol.toFixed(2)),
                "m³",
                parseFloat(rateRccColumn.toFixed(0)),
                parseFloat(costColumnConcrete.toFixed(0))
              ],
              [
                "DSR 5.1.3",
                `RCC ${concreteGradeLabel} grade in beams, plinth beams, and girders, including hoisting, compacting, and finishing complete, excluding cost of reinforcement and shuttering.`,
                parseFloat(rccBeamVol.toFixed(2)),
                "m³",
                parseFloat(rateRccBeam.toFixed(0)),
                parseFloat(costBeamConcrete.toFixed(0))
              ],
              ...(rccShearWallVol > 0
                ? [[
                    "DSR 5.1.3A",
                    `RCC ${concreteGradeLabel} grade in load-bearing shear walls / lift cores (IS 13920 Cl. 10), excluding reinforcement and shuttering.`,
                    parseFloat(rccShearWallVol.toFixed(2)),
                    "m³",
                    parseFloat(rateRccShearWall.toFixed(0)),
                    parseFloat(costShearWallConcrete.toFixed(0)),
                  ]]
                : []),
              [
                "DSR 5.1.4",
                `RCC M${rcDesignSpecs.concreteGrade} grade in suspended floors, roofs, slabs, and balconies, including hoisting, compacting, and finishing complete, excluding cost of reinforcement and shuttering.`,
                parseFloat(rccSlabVol.toFixed(2)),
                "m³",
                parseFloat(rateRccSlab.toFixed(0)),
                parseFloat(costSlabConcrete.toFixed(0))
              ],
              ["SUB-HEAD V: CENTERING & SHUTTERING (FORMWORK as per IS-1200 Part V)"],
              [
                "DSR 5.9.1",
                `Centering and shuttering (formwork) using waterproof plywood including propping, strutting, and removal of forms for: ${activeFoundationLabel}.`,
                parseFloat(footingFormworkArea.toFixed(1)),
                "m²",
                rateFormworkFooting,
                parseFloat(costFormworkFooting.toFixed(0))
              ],
              [
                "DSR 5.9.2",
                "Centering and shuttering (formwork) using waterproof plywood for: Columns, pillars, and piers.",
                parseFloat(columnFormworkArea.toFixed(1)),
                "m²",
                rateFormworkColumn,
                parseFloat(costFormworkColumn.toFixed(0))
              ],
              [
                "DSR 5.9.3",
                "Centering and shuttering (formwork) using waterproof plywood for: Beams, plinth beams, and girders.",
                parseFloat(beamFormworkArea.toFixed(1)),
                "m²",
                rateFormworkBeam,
                parseFloat(costFormworkBeam.toFixed(0))
              ],
              ...(shearWallFormworkArea > 0
                ? [[
                    "DSR 5.9.4",
                    "Centering and shuttering (formwork) using waterproof plywood for: Shear walls / core walls (both faces).",
                    parseFloat(shearWallFormworkArea.toFixed(1)),
                    "m²",
                    rateFormworkShearWall,
                    parseFloat(costFormworkShearWall.toFixed(0)),
                  ]]
                : []),
              [
                "DSR 5.9.5",
                "Centering and shuttering (formwork) using waterproof plywood for: Suspended floors, roofs, and flat slabs.",
                parseFloat(slabFormworkArea.toFixed(1)),
                "m²",
                rateFormworkSlab,
                parseFloat(costFormworkSlab.toFixed(0))
              ],
              ["SUB-HEAD V: REINFORCEMENT (STEEL as per IS-1200 Part VIII)"],
              [
                "DSR 5.22.1",
                `Steel reinforcement for RCC work including straightening, cutting, bending, binding, placing and securing in position complete, using Thermo-Mechanically Treated (TMT) Fe ${rcDesignSpecs.steelGrade} bars.`,
                parseFloat(totalBbsRebarWeight.toFixed(0)),
                "kg",
                rebarRate,
                parseFloat(costRebar.toFixed(0))
              ]
            ];

            if (totalStructuralSteelWeight > 0) {
              boqData.push(["SUB-HEAD X: STEEL WORK (As per IS-1200 Part XIV)"]);
              boqData.push([
                "DSR 10.1",
                "Structural steel work in single sections, including cutting, hoisting, fixing in position, and applying a priming coat of approved steel primer complete.",
                parseFloat(totalStructuralSteelWeight.toFixed(0)),
                "kg",
                structuralSteelRate,
                parseFloat(costStructuralSteel.toFixed(0))
              ]);
            }

            boqData.push([]);
            boqData.push([
              "GRAND TOTAL",
              "GRAND TOTAL ESTIMATED STRUCTURAL INVESTMENT VALUE (INR)",
              "-",
              "-",
              "-",
              parseFloat(grandTotalCostVal.toFixed(0))
            ]);

            // Sheet 5: BBS
            const bbsDiaSummaryRows = Object.keys(weightByDia)
              .map(Number)
              .filter(d => weightByDia[d] > 0)
              .sort((a, b) => a - b)
              .map(d => [`Ø${d} mm Steel Total Weight`, parseFloat(weightByDia[d].toFixed(1)), "kg"]);

            const bbsData: any[][] = [
              ["TENSORA STRUCTURE - BAR BENDING SCHEDULE (BBS) AS PER IS-2502:1963"],
              [],
              ["Rebar Grade", `Fe ${rcDesignSpecs.steelGrade} TMT Reinforcement Bars`, ""],
              ...bbsDiaSummaryRows,
              ["Total TMT Steel Weight", parseFloat(totalBbsRebarWeight.toFixed(1)), "kg"],
              [],
              ["Member ID / Mark", "IS-2502 Shape Code", "Bending Formula (IS-2502)", "Shape Sketch", "Ø (mm)", "Spacing / Nos", "Cut L (m)", "Qty Mem.", "Bars/Mem", "Tot L (m)", "Unit Wt (kg/m)", "Total Wt (kg)"]
            ];



            const { default: ExcelJS } = await import('exceljs');
            const wb = new ExcelJS.Workbook();
            const wsSummary = wb.addWorksheet("Summary & Sizes");
            const wsStress = wb.addWorksheet("Stress & Code Design");
            const wsSteel = wb.addWorksheet("Steel IS 800 Details");
            const wsModal = wb.addWorksheet("Modal & Story Drift");
            const wsSlabFooting = wb.addWorksheet("Slab & Footing Design");
            const wsBOQ = wb.addWorksheet("BOQ");
            const wsBBS = wb.addWorksheet("BBS");
            const wsStirrups = wb.addWorksheet("Stirrup & Tie Schedule");
            if (shearWallDesigns.length > 0) {
              const wsShearWalls = wb.addWorksheet("Shear Wall Design");
              wsShearWalls.addRow(["TENSORA STRUCTURE - SHEAR WALL DESIGN & DETAILING (IS 13920:2016 Cl. 10)"]);
              wsShearWalls.addRow(["Total Panels", shearWallDesigns.length, "PASS", shearWallDesigns.filter((w) => w.status === 'Pass').length, "FAIL", shearWallDesigns.filter((w) => w.status === 'Fail').length, "Unanalyzed", shearWallDesigns.filter((w) => w.status === 'Unanalyzed').length]);
              wsShearWalls.addRow([]);
              wsShearWalls.addRow([
                "Wall ID", "Story", "Dir", "Lw (m)", "Hw (m)", "tw (mm)", "Hw/Lw", "M/Fe",
                "Pu (kN)", "Vu (kN)", "Mu (kNm)", "tau_v (MPa)", "tau_c (MPa)", "tau_c,max (MPa)",
                "Vert Curtain", "Horiz Curtain", "Curtains", "SBE Req.", "BE Size (mm)", "BE Main Bars",
                "BE Conf. Ties", "Ash Req (mm²)", "Unity Ratio", "Status", "Governing Check", "Remedy Note"
              ]);
              shearWallDesigns.forEach((w) => {
                wsShearWalls.addRow([
                  w.id, w.storyTag, w.orientation,
                  Number(w.Lw_m.toFixed(2)), Number(w.Hw_m.toFixed(2)), w.tw_mm, Number(w.aspectRatioHwLw.toFixed(2)),
                  `M${w.fck}/Fe${w.fy}`,
                  w.Pu_kN !== null ? Number(w.Pu_kN.toFixed(1)) : "Unanalyzed",
                  w.Vu_kN !== null ? Number(w.Vu_kN.toFixed(1)) : "Unanalyzed",
                  w.Mu_kNm !== null ? Number(w.Mu_kNm.toFixed(1)) : "Unanalyzed",
                  w.tauV_MPa !== null ? Number(w.tauV_MPa.toFixed(3)) : "Unanalyzed",
                  Number(w.tauC_MPa.toFixed(3)),
                  Number(w.tauCMax_MPa.toFixed(3)),
                  `T${w.vertBarDia}@${w.vertBarSpacingMm} (${w.rhoVertPct.toFixed(2)}%)`,
                  `T${w.horizBarDia}@${w.horizBarSpacingMm} (${w.rhoHorizPct.toFixed(2)}%)`,
                  w.curtains,
                  w.needsBoundaryElement ? "YES" : "NO",
                  w.needsBoundaryElement ? `${w.beLengthMm}x${w.beWidthMm}` : "-",
                  w.needsBoundaryElement ? w.beMainBars : "-",
                  w.needsBoundaryElement ? `${w.beTieLegs}L-T${w.beTieDiaMm}@${w.beTieSpacingMm}` : "-",
                  w.needsBoundaryElement ? Number(w.beAshReqMm2.toFixed(0)) : 0,
                  w.unityRatio !== null ? Number(w.unityRatio.toFixed(3)) : "N/A",
                  w.status.toUpperCase(),
                  w.governingCheck,
                  w.remedyNote || "-"
                ]);
              });
              wsShearWalls.columns = [
                { width: 16 }, { width: 10 }, { width: 6 }, { width: 8 }, { width: 8 }, { width: 8 }, { width: 8 }, { width: 10 },
                { width: 11 }, { width: 11 }, { width: 12 }, { width: 11 }, { width: 11 }, { width: 13 },
                { width: 18 }, { width: 18 }, { width: 9 }, { width: 9 }, { width: 14 }, { width: 14 },
                { width: 15 }, { width: 13 }, { width: 11 }, { width: 11 }, { width: 22 }, { width: 34 },
              ];
            }

            summaryData.forEach(row => wsSummary.addRow(row));
            stressData.forEach(row => wsStress.addRow(row));
            slabFootingData.forEach(row => wsSlabFooting.addRow(row));
            const boqAmountRows: number[] = [];
            boqData.forEach((row) => {
              const added = wsBOQ.addRow(row);
              const rn = added.number;
              if (typeof row[2] === 'number' && typeof row[4] === 'number' && typeof row[5] === 'number') {
                const effRate = row[2] > 0 ? Number((row[5] / row[2]).toFixed(2)) : row[4];
                if (Math.abs(Math.round(row[2] * row[4]) - row[5]) > 1) {
                  added.getCell(5).value = effRate;
                }
                added.getCell(6).value = { formula: `ROUND(C${rn}*E${rn},0)`, result: row[5] };
                boqAmountRows.push(rn);
              } else if (row[0] === 'GRAND TOTAL' && boqAmountRows.length > 0 && typeof row[5] === 'number') {
                added.getCell(6).value = {
                  formula: `SUM(${boqAmountRows.map((rNum) => `F${rNum}`).join(',')})`,
                  result: row[5],
                };
              }
            });

            // Sheet 2B: Steel IS 800 Detailed Breakdown
            wsSteel.addRow(["TENSORA STRUCTURE - IS 800 STRUCTURAL STEEL DESIGN DETAILS"]);
            wsSteel.addRow(["Member ID", "Type", "Section", "Class", "Curve Z/Y", "Pd Comp (kN)", "Td Tens (kN)", "VdY (kN)", "Mdz Sec (kNm)", "Mdz LTB (kNm)", "chiLT", "Eq1 Ratio", "Eq2 Ratio", "KL/r Max", "Defl (mm)", "Unity Ratio", "Status", "Governing Combo"]);
            frames.forEach((f) => {
              const sd = results.frameForces[f.id]?.design?.steelDetail;
              const d = results.frameForces[f.id]?.design;
              const sect = sections.find((s) => s.id === f.sectionId);
              if (!sd || !d) return;
              wsSteel.addRow([
                f.id, f.type, sect?.name || f.sectionId, sd.sectionClass,
                `${sd.bucklingClassZ}/${sd.bucklingClassY}`,
                Number(sd.pdCompKN.toFixed(2)), Number(sd.pdTensKN.toFixed(2)), Number(sd.vdY_KN.toFixed(2)),
                Number(sd.mdzSectionKNm.toFixed(2)), Number(sd.mdzLTB_KNm.toFixed(2)), Number(sd.chiLT.toFixed(3)),
                Number(sd.combinedEq1Ratio.toFixed(3)), Number(sd.combinedEq2Ratio.toFixed(3)),
                Number(sd.klrMax.toFixed(1)), Number(sd.maxDeflMm.toFixed(2)),
                Number(d.ratio.toFixed(3)), d.status.toUpperCase(), sd.governingComboName || "Active"
              ]);
            });

            // Sheet 2C: Modal Analysis & Story Drifts
            wsModal.addRow(["TENSORA STRUCTURE - MODAL PERIODS & IS 1893 STORY DRIFT REPORT"]);
            wsModal.addRow(["Mode", "Period T (s)", "Frequency (Hz)", "Ux Mass %", "Uz Mass %", "Rz Torsion %"]);
            (results.modalResults || []).forEach((m) => {
              wsModal.addRow([`Mode ${m.mode}`, Number(m.periodSec.toFixed(4)), Number(m.frequencyHz.toFixed(3)), Number(m.uxMassPct.toFixed(1)), Number(m.uzMassPct.toFixed(1)), Number(m.rzMassPct.toFixed(1))]);
            });
            wsModal.addRow([]);
            wsModal.addRow(["Story Level", "Elevation (m)", "Story Ht (m)", "Drift X (mm)", "Drift Ratio X", "Drift Z (mm)", "Drift Ratio Z", "Limit Ratio", "Status"]);
            (results.storyDrifts || []).forEach((sd) => {
              wsModal.addRow([sd.storyLabel, Number(sd.elevationM.toFixed(2)), Number(sd.storyHeightM.toFixed(2)), Number(sd.maxDriftXMm.toFixed(2)), Number(sd.driftRatioX.toFixed(5)), Number(sd.maxDriftZMm.toFixed(2)), Number(sd.driftRatioZ.toFixed(5)), sd.limitRatio, sd.status]);
            });

            // Write BBS headers
            for (let i = 0; i < bbsData.length; i++) {
              wsBBS.addRow(bbsData[i]);
            }

            // Write BBS Rows with cached embedded shape images
            const bbsImageCache = new Map<string, number>();
            for (const r of bbsRows) {
              const row = wsBBS.addRow([
                r.member,
                `${r.shapeCode} (${r.shapeName})`,
                r.bendingFormula,
                "", // Image placeholder
                r.dia,
                r.spacingOrCount,
                parseFloat(r.cutLength.toFixed(2)),
                r.membersCount,
                r.barsPerMember,
                parseFloat(r.totalLength.toFixed(1)),
                parseFloat(r.unitWeight.toFixed(3)),
                parseFloat(r.totalWeight.toFixed(1))
              ]);

              const memberKind: 'Beam' | 'Column' =
                r.member.toLowerCase().includes('beam') || r.member.toLowerCase().includes('stirrup') ? 'Beam' : 'Column';
              const cacheKey = `${r.is2502ShapeCode}:${r.stirrupConfig ?? ''}:${memberKind}`;
              let imageId = bbsImageCache.get(cacheKey);
              if (imageId === undefined) {
                const imgBase64 = await shapeToPngBase64(r.is2502ShapeCode, r.stirrupConfig, memberKind);
                if (imgBase64) {
                  imageId = wb.addImage({
                    base64: imgBase64.replace(/^data:image\/\w+;base64,/, ''),
                    extension: 'png',
                  });
                  bbsImageCache.set(cacheKey, imageId);
                }
              }
              if (imageId !== undefined) {
                wsBBS.addImage(imageId, {
                  tl: { col: 3.14, row: row.number - 1 + 0.095 },
                  ext: { width: 90, height: 54 },
                });
                row.height = 50; // 50pt (~66.7px) — centered sketch margin top & bottom
              }
              row.alignment = { vertical: 'middle' };
            }

            // Adjust column widths for BBS
            wsBBS.columns = [
              { width: 25 },
              { width: 30 },
              { width: 25 },
              { width: 17 },
              { width: 10 },
              { width: 15 },
              { width: 10 },
              { width: 10 },
              { width: 10 },
              { width: 10 },
              { width: 12 },
              { width: 12 },
            ];

            // Sheet 6: Stirrup & Lateral Tie Leg Schedule (2L / 4L / 6L / 8L)
            wsStirrups.addRow(["TENSORA STRUCTURE - STIRRUP & LATERAL TIE LEG SCHEDULE (IS 456 / IS 13920 / SP 34)"]);
            wsStirrups.addRow(["Member ID", "Type", "Size (mm)", "Main Bars", "Legs", "Stirrup/Tie Dia (mm)", "Confining Spacing (mm)", "Mid/Uniform Spacing (mm)", "Max Unsupported Leg h (mm)", "BBS Cut L/Set (m)", "Layout Configuration", "IS-Code Selection Basis"]);
            [...concreteColumns, ...concreteBeams].forEach((m) => {
              const sect = sections.find((s) => s.id === m.sectionId);
              const d = results.frameForces[m.id]?.design;
              const isCol = m.type === 'Column' || (m.type === 'Brace' && !m.id.startsWith('SW_'));
              const tieRow = bbsRows.find((r) =>
                r.member.startsWith(isCol ? `${m.id} Column Ties` : `${m.id} Shear Stirrups`) &&
                !r.member.toLowerCase().includes('confin')
              ) || bbsRows.find((r) => r.member.startsWith(isCol ? `${m.id} Column Ties` : `${m.id} Shear Stirrups`));
              const confRow = bbsRows.find((r) =>
                r.member.startsWith(isCol ? `${m.id} Column Ties` : `${m.id} Shear Stirrups`) &&
                r.member.toLowerCase().includes('confin')
              );
              const sizeLabel = sect
                ? sect.shape === 'Circular'
                  ? `Ø${Math.round(sect.depth * 1000)}`
                  : `${Math.round(sect.width * 1000)}×${Math.round(sect.depth * 1000)}`
                : '-';
              const legsLabel = d?.stirrupConfig === 'circular' || tieRow?.stirrupConfig === 'circular'
                ? 'Circular Hoop'
                : `${d?.stirrupLegs ?? tieRow?.stirrupLegs ?? rcDesignSpecs.stirrupLegs}L`;
              const confSp = d?.confiningSpacingMm ?? (confRow?.spacingOrCount.match(/@\s*(\d+)/)?.[1] || 'N/A');
              const midSp = d?.stirrupSpacingMm ?? Number(tieRow?.spacingOrCount.match(/@\s*(\d+)/)?.[1] || 150);
              wsStirrups.addRow([
                m.id,
                m.type,
                sizeLabel,
                d?.mainBarsText || '-',
                legsLabel,
                d?.stirrupDia ?? tieRow?.dia ?? rcDesignSpecs.stirrupDia,
                confSp,
                midSp,
                d?.stirrupUnsupportedLegMm ?? tieRow?.stirrupUnsupportedLegMm ?? '-',
                tieRow ? Number(tieRow.cutLength.toFixed(2)) : '-',
                d?.stirrupLayoutDesc ?? tieRow?.stirrupLayoutDesc ?? '-',
                d?.stirrupReason ?? tieRow?.stirrupReason ?? 'IS 456 / SP 34 default',
              ]);
            });
            wsStirrups.columns = [
              { width: 14 }, { width: 10 }, { width: 12 }, { width: 22 }, { width: 14 }, { width: 14 },
              { width: 16 }, { width: 16 }, { width: 18 }, { width: 14 }, { width: 34 }, { width: 48 },
            ];

            const buffer = await wb.xlsx.writeBuffer();
            const blob = new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement("a");
            a.href = url;
            a.download = "Tensora_Structure_Project_Dossier.xlsx";
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            setTimeout(() => window.URL.revokeObjectURL(url), 1000);
            } catch (err) {
              console.error('Excel export failed:', err);
              alert(`Excel export failed: ${err instanceof Error ? err.message : String(err)}`);
            }
          };

          return (
            <div id="design-report-backdrop" className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center z-50 p-4">
              <div id="design-report-modal" className="bg-white border border-[#D1D1D1] rounded-sm p-6 max-w-5xl w-full max-h-[90vh] flex flex-col gap-4 text-slate-800 shadow-2xl">
                {/* Modal Header */}
                <div className="flex items-center justify-between border-b border-[#D1D1D1] pb-3">
                  <div>
                    <h3 className="font-bold text-base text-[#004A99] flex items-center gap-1.5">
                      <FileText className="w-5 h-5 text-[#004A99]" />
                      Comprehensive Structural Project Design & DETAILED BOQ/BBS REPORT
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      Fully automated code verification, reinforcement layouts, cost takeoff, and bar bending schedule.
                    </p>
                  </div>
                  <button
                    id="close-report-btn"
                    onClick={() => setShowDesignReport(false)}
                    className="text-slate-600 hover:text-slate-900 font-bold text-xs bg-[#F3F3F3] px-3 py-1.5 rounded-sm border border-[#D1D1D1] hover:bg-[#E5E5E5] cursor-pointer"
                  >
                    Close Report
                  </button>
                </div>



                {/* Sub-Tabs Selector */}
                <div className="flex flex-wrap border-b border-[#E5E5E5] gap-1 text-[11px] font-bold screen-only">
                  <button
                    onClick={() => setReportTab('summary')}
                    className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'summary' ? 'border-[#004A99] text-[#004A99] bg-[#F4F8FC]' : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-[#F9F9F9]'}`}
                  >
                    🏠 Summary & Sizes
                  </button>
                  <button
                    onClick={() => setReportTab('analysis')}
                    className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'analysis' ? 'border-[#004A99] text-[#004A99] bg-[#F4F8FC]' : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-[#F9F9F9]'}`}
                  >
                    📊 Stress & Code Design
                  </button>
                  {shearWallDesigns.length > 0 && (
                    <button
                      onClick={() => setReportTab('shearwall')}
                      className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'shearwall' ? 'border-indigo-700 text-indigo-800 bg-indigo-50' : 'border-transparent text-indigo-700 hover:bg-indigo-50/50'}`}
                    >
                      🧱 Shear Walls ({shearWallDesigns.length})
                    </button>
                  )}
                  <button
                    onClick={() => setReportTab('slab')}
                    className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'slab' ? 'border-[#004A99] text-[#004A99] bg-[#F4F8FC]' : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-[#F9F9F9]'}`}
                  >
                    📐 Slab & Footing Design
                  </button>
                  <button
                    onClick={() => setReportTab('boq')}
                    className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'boq' ? 'border-[#004A99] text-[#004A99] bg-[#F4F8FC]' : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-[#F9F9F9]'}`}
                  >
                    🧾 Bill of Quantities (BOQ)
                  </button>
                  <button
                    onClick={() => setReportTab('bbs')}
                    className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'bbs' ? 'border-[#004A99] text-[#004A99] bg-[#F4F8FC]' : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-[#F9F9F9]'}`}
                  >
                    ⛓️ Bar Bending Schedule (BBS)
                  </button>
                  <button
                    onClick={() => setReportTab('detailing')}
                    className={`px-3.5 py-2 flex items-center gap-1 border-b-2 transition-all cursor-pointer ${activeReportTab === 'detailing' ? 'border-[#004A99] text-[#004A99] bg-[#F4F8FC]' : 'border-transparent text-slate-600 hover:text-slate-900 hover:bg-[#F9F9F9]'}`}
                  >
                    🏗️ Structural Detailing
                  </button>
                </div>

                {/* TAB CONTENT AREA */}
                <div className="flex-1 overflow-auto pr-1 text-[11px] space-y-4">
                  {/* TAB 1: SUMMARY & MEMBER SIZES */}
                  {activeReportTab === 'summary' && (
                    <div className="space-y-4">
                      <div className={`grid ${shearWallDesigns.length > 0 ? 'grid-cols-5' : 'grid-cols-4'} gap-3`}>
                        <div className="bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                          <span className="text-[10px] uppercase font-bold text-slate-500">Columns Count</span>
                          <div className="text-xl font-bold mt-1 text-slate-900">{columns.length}</div>
                        </div>
                        <div className="bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                          <span className="text-[10px] uppercase font-bold text-slate-500">Beams Count</span>
                          <div className="text-xl font-bold mt-1 text-slate-900">{beams.length}</div>
                        </div>
                        {shearWallDesigns.length > 0 && (
                          <div className="bg-indigo-50/70 p-3 rounded-sm border border-indigo-200">
                            <span className="text-[10px] uppercase font-bold text-indigo-700">Shear Walls</span>
                            <div className="text-xl font-bold mt-1 text-indigo-950">{shearWallDesigns.length}</div>
                          </div>
                        )}
                        <div className="bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                          <span className="text-[10px] uppercase font-bold text-slate-500">{hasModeledSlabs ? 'Slab Panels (Modeled)' : 'Slab Panels (Est)'}</span>
                          <div className="text-xl font-bold mt-1 text-slate-900">{numSlabPanels}</div>
                        </div>
                        <div className="bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                          <span className="text-[10px] uppercase font-bold text-slate-500">{syncedFoundationOverride ? 'Foundation (Synced)' : 'Footings (SBC Verified)'}</span>
                          <div className="text-xl font-bold mt-1 text-slate-900">
                            {syncedFoundationOverride?.pileSchedule?.length
                              ? `${syncedFoundationOverride.pileSchedule.length} Grp`
                              : numFootings}
                          </div>
                        </div>
                      </div>

                      <div className="space-y-2">
                        <h4 className="font-bold text-slate-800 text-xs border-b border-[#E5E5E5] pb-1">Structural Element Sizing Takeoff</h4>
                        <div className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                          <table className="w-full text-left text-xs font-mono">
                            <thead className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                              <tr>
                                <th className="p-2">Type</th>
                                <th className="p-2">Member ID</th>
                                <th className="p-2">Assigned Profile/Section</th>
                                <th className="p-2">Cross-Section Dimensions</th>
                                <th className="p-2 text-right">Length/Span (m)</th>
                                <th className="p-2 text-right">Concrete Volume (m³)</th>
                              </tr>
                            </thead>
                            <tbody>
                              {/* Slabs row */}
                              <tr className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] bg-sky-50/40">
                                <td className="p-2 font-bold text-sky-800">Slab</td>
                                <td className="p-2">SLAB_TYP</td>
                                <td className="p-2 text-slate-600">{hasModeledSlabs ? `Modeled Floor Slab Panels (x${numSlabPanels})` : `Estimated Slab Panels (x${numSlabPanels})`}</td>
                                <td className="p-2 font-bold">{slabDesign.shortSpan.toFixed(1)}m x {slabDesign.longSpan.toFixed(1)}m (D={slabThickness}mm)</td>
                                <td className="p-2 text-right">Area: {totalSlabArea.toFixed(1)} m²</td>
                                <td className="p-2 text-right font-bold">{slabConcreteVol.toFixed(2)}</td>
                              </tr>
                              {/* Footing row */}
                              <tr className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] bg-amber-50/40">
                                <td className="p-2 font-bold text-amber-800">Footing</td>
                                <td className="p-2">{syncedFoundationOverride ? 'FTG_SYNC' : 'FTG_TYP'}</td>
                                <td className="p-2 text-slate-600">
                                  {activeFoundationLabel}
                                  {syncedFoundationOverride && (
                                    <span className={`ml-1.5 px-1.5 py-0.5 rounded text-[8.5px] font-bold font-sans border ${syncedFoundationOverride.isManualEdit ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-blue-100 text-blue-900 border-blue-300'}`}>
                                      {syncedFoundationOverride.isManualEdit ? 'Manual Priority' : 'Optimized'}
                                    </span>
                                  )}
                                </td>
                                <td className="p-2 font-bold">{activeFoundationDims}</td>
                                <td className="p-2 text-right">SBC: {activeFoundationSbc} kN/m²</td>
                                <td className="p-2 text-right font-bold">{totalFootingConcreteVol.toFixed(2)}</td>
                              </tr>
                              {/* Shear Wall summary row */}
                              {shearWallDesigns.length > 0 && (
                                <tr className="border-b border-[#E5E5E5] hover:bg-indigo-50/50 bg-indigo-50/30">
                                  <td className="p-2 font-bold text-indigo-800">Shear Wall</td>
                                  <td className="p-2">SW_CORE</td>
                                  <td className="p-2 text-slate-600">IS 13920:2016 Shear Walls (x{shearWallDesigns.length})</td>
                                  <td className="p-2 font-bold">
                                    {shearWallDesigns.filter((w) => w.needsBoundaryElement).length} w/ SBE · {shearWallDesigns.filter((w) => w.status === 'Pass').length}/{shearWallDesigns.length} PASS
                                  </td>
                                  <td className="p-2 text-right">FW: {shearWallFormworkArea.toFixed(1)} m²</td>
                                  <td className="p-2 text-right font-bold">{rccShearWallVol.toFixed(2)}</td>
                                </tr>
                              )}
                              {/* Column / Beam rows */}
                              {memberDetails.map((m) => (
                                <tr key={m.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9]">
                                  <td className={`p-2 font-bold ${m.type === 'Column' ? 'text-indigo-800' : 'text-emerald-800'}`}>
                                    {m.type}
                                  </td>
                                  <td className="p-2">{m.id}</td>
                                  <td className="p-2 text-slate-600">{m.sectionName}</td>
                                  <td className="p-2 font-bold">{m.sizeLabel}</td>
                                  <td className="p-2 text-right">{m.length.toFixed(2)}</td>
                                  <td className="p-2 text-right font-bold">{m.concreteVol > 0 ? m.concreteVol.toFixed(2) : '-'}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 2: STRESS & CODE DESIGN */}
                  {activeReportTab === 'analysis' && (
                    <div className="space-y-4">
                      <div className="bg-[#F9F9F9] p-3 rounded border border-[#D1D1D1] space-y-1">
                        <div className="font-bold text-slate-800">Analysis Safety Code Checks Overview:</div>
                        <div>
                          Applied Codes: <strong>{concreteCode}</strong> for Concrete, <strong>{steelCode}</strong> for Steel
                          {rcDesignSpecs.ductileIS13920 && (
                            <span className="ml-2 px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 border border-indigo-300 text-[9.5px] font-bold">
                              IS 13920:2016 Ductile Active
                            </span>
                          )}
                        </div>
                        <div className="text-[10px] text-slate-500">Live member design envelopes synced with user `rcOverrides` / `steelOverrides`, stirrup legs, confining hoops (`A_sh`), torsion side-face steel &amp; governing load combination.</div>
                      </div>

                      <div className="border border-[#D1D1D1] rounded-sm overflow-x-auto">
                        <table className="w-full text-left text-[10.5px] font-mono">
                          <thead className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                            <tr>
                              <th className="p-2">Member ID</th>
                              <th className="p-2">Section Profile</th>
                              <th className="p-2">Governing Combo</th>
                              <th className="p-2 text-center">Unity Ratio</th>
                              <th className="p-2 text-center">Status</th>
                              <th className="p-2">Detailing / Stirrups / Overrides</th>
                              <th className="p-2">Analytical Check &amp; Remedy</th>
                            </tr>
                          </thead>
                          <tbody>
                            {frames.map((f) => {
                              const forces = results.frameForces[f.id];
                              const sect = sections.find((s) => s.id === f.sectionId);
                              const d = forces?.design;
                              const hasRcOv = Boolean(f.rcOverrides && Object.values(f.rcOverrides).some((v) => v !== undefined));
                              const hasSteelOv = Boolean(f.steelOverrides && Object.values(f.steelOverrides).some((v) => v !== undefined && v !== 0));
                              const memberDuctile = Boolean(f.rcOverrides?.ductileIS13920 ?? rcDesignSpecs.ductileIS13920);
                              return (
                                <tr key={f.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] align-top">
                                  <td className="p-2 font-bold text-[#004A99]">
                                    <div>{f.id}</div>
                                    <div className="flex flex-wrap gap-0.5 mt-0.5 font-sans">
                                      {hasRcOv && <span className="px-1 py-0 bg-amber-100 text-amber-900 border border-amber-300 rounded text-[8px] font-bold">Manual RC</span>}
                                      {hasSteelOv && <span className="px-1 py-0 bg-amber-100 text-amber-900 border border-amber-300 rounded text-[8px] font-bold">Manual Steel</span>}
                                      {f.rcOverrides?.useCouplersIS16172 && <span className="px-1 py-0 bg-purple-100 text-purple-900 border border-purple-300 rounded text-[8px] font-bold">Couplers</span>}
                                      {d?.isConcrete && memberDuctile && <span className="px-1 py-0 bg-indigo-100 text-indigo-800 border border-indigo-200 rounded text-[8px] font-bold">IS13920</span>}
                                    </div>
                                  </td>
                                  <td className="p-2 text-slate-600">{sect?.name}</td>
                                  <td className="p-2 font-sans text-[10px] text-slate-600">{d?.governingComboName || 'Active'}</td>
                                  <td className="p-2 text-center font-bold text-[#004A99]">
                                    {d ? d.ratio.toFixed(3) : 'N/A'}
                                  </td>
                                  <td className="p-2 text-center">
                                    {d ? (
                                      d.status === 'Pass' ? (
                                        <span className="text-emerald-700 font-bold bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded-sm text-[9.5px]">
                                          PASS
                                        </span>
                                      ) : (
                                        <span className="text-rose-700 font-bold bg-rose-50 border border-rose-300 px-2 py-0.5 rounded-sm text-[9.5px]">
                                          FAIL
                                        </span>
                                      )
                                    ) : (
                                      <span className="text-slate-500 italic">Unsolved</span>
                                    )}
                                  </td>
                                  <td className="p-2 text-[9.5px] text-slate-700 space-y-0.5">
                                    {d?.mainBarsText && <div className="font-semibold text-slate-900">{d.mainBarsText}</div>}
                                    {d?.shearStirrupsText && <div>Stirrups: {d.shearStirrupsText}</div>}
                                    {d?.confiningSpacingMm !== undefined && (
                                      <div className="text-indigo-800">
                                        Conf. @{d.confiningSpacingMm}mm{d.confiningZoneLengthMm ? ` (l₀=${d.confiningZoneLengthMm}mm)` : ''}{d.confiningAshReqMm2 ? ` · A_sh=${d.confiningAshReqMm2.toFixed(0)}mm²` : ''}
                                      </div>
                                    )}
                                    {(d?.sideFaceSteelReqMm2 ?? 0) > 0 && (
                                      <div className="text-teal-800">Side-face (torsion/web): {d!.sideFaceSteelReqMm2!.toFixed(0)} mm²</div>
                                    )}
                                    {!d?.mainBarsText && !d?.shearStirrupsText && <span className="text-slate-400">—</span>}
                                  </td>
                                  <td className="p-2 text-slate-600 font-sans text-[10px] leading-normal">
                                    <div>{d ? d.detail : 'Run solver first to view analytical checks.'}</div>
                                    {d?.remedyNote && d.status === 'Fail' && (
                                      <div className="text-[9.5px] text-rose-700 font-medium mt-0.5">Remedy: {d.remedyNote}</div>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 2B: DEDICATED SHEAR WALL DESIGN & DETAILING (IS 13920:2016 Cl. 10) */}
                  {activeReportTab === 'shearwall' && shearWallDesigns.length > 0 && (() => {
                    const swPass = shearWallDesigns.filter((w) => w.status === 'Pass').length;
                    const swFail = shearWallDesigns.filter((w) => w.status === 'Fail').length;
                    const swUnan = shearWallDesigns.filter((w) => w.status === 'Unanalyzed').length;
                    const swSbe = shearWallDesigns.filter((w) => w.needsBoundaryElement).length;
                    const maxRatio = shearWallDesigns.reduce<number | null>((acc, w) => {
                      if (w.unityRatio === null) return acc;
                      return acc === null ? w.unityRatio : Math.max(acc, w.unityRatio);
                    }, null);
                    return (
                      <div className="space-y-4">
                        <div className="bg-indigo-50/70 border border-indigo-200 rounded p-3 space-y-1">
                          <div className="font-bold text-indigo-900 text-xs flex items-center justify-between">
                            <span>SHEAR WALL DESIGN &amp; DETAILING REPORT (SEPARATE SCHEDULE)</span>
                            <span className="bg-indigo-100 text-indigo-900 border border-indigo-300 text-[9px] px-2 py-0.5 rounded-full">IS 13920:2016 Cl. 10 · IS 456:2000</span>
                          </div>
                          <p className="text-[10px] text-slate-600">
                            Dedicated checks for physical shear wall panels recovered from paired core struts: thickness, aspect ratio, distributed vertical/horizontal curtains, shear stress (τ<sub>v</sub> vs τ<sub>c</sub>/τ<sub>c,max</sub>), axial-flexure capacity, and Special Boundary Elements (SBE).
                          </p>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
                          <div className="bg-white p-2.5 rounded border border-slate-200">
                            <span className="text-[9px] uppercase font-bold text-slate-500">Panels</span>
                            <div className="text-lg font-bold text-slate-900">{shearWallDesigns.length}</div>
                          </div>
                          <div className="bg-emerald-50/70 p-2.5 rounded border border-emerald-200">
                            <span className="text-[9px] uppercase font-bold text-emerald-700">PASS</span>
                            <div className="text-lg font-bold text-emerald-900">{swPass}</div>
                          </div>
                          <div className="bg-rose-50/70 p-2.5 rounded border border-rose-200">
                            <span className="text-[9px] uppercase font-bold text-rose-700">FAIL</span>
                            <div className="text-lg font-bold text-rose-900">{swFail}</div>
                          </div>
                          <div className="bg-slate-50 p-2.5 rounded border border-slate-200">
                            <span className="text-[9px] uppercase font-bold text-slate-500">Unanalyzed</span>
                            <div className="text-lg font-bold text-slate-700">{swUnan}</div>
                          </div>
                          <div className="bg-indigo-50/70 p-2.5 rounded border border-indigo-200">
                            <span className="text-[9px] uppercase font-bold text-indigo-700">SBE Req.</span>
                            <div className="text-lg font-bold text-indigo-900">{swSbe}</div>
                          </div>
                          <div className="bg-white p-2.5 rounded border border-slate-200">
                            <span className="text-[9px] uppercase font-bold text-slate-500">Max Ratio</span>
                            <div className="text-lg font-bold font-mono text-[#004A99]">{maxRatio !== null ? maxRatio.toFixed(2) : 'N/A'}</div>
                          </div>
                        </div>

                        <div className="border border-slate-200 rounded-sm overflow-x-auto bg-white">
                          <table className="w-full text-left text-[10px] font-mono">
                            <thead className="bg-slate-100 text-slate-700 border-b border-slate-200 font-sans">
                              <tr>
                                <th className="p-2">Wall ID / Story</th>
                                <th className="p-2">Lw × Hw × tw</th>
                                <th className="p-2 text-right">Pu / Vu / Mu</th>
                                <th className="p-2 text-right">τv / τc / τc,max</th>
                                <th className="p-2">Vert / Horiz Curtains</th>
                                <th className="p-2">Boundary Element &amp; Hoops</th>
                                <th className="p-2 text-center">Ratio</th>
                                <th className="p-2 text-center">Status</th>
                                <th className="p-2">Governing Check / Remedy</th>
                              </tr>
                            </thead>
                            <tbody>
                              {shearWallDesigns.map((w) => (
                                <tr key={w.id} className="border-b border-slate-100 hover:bg-indigo-50/30 align-top">
                                  <td className="p-2 font-bold text-indigo-900">
                                    <div>{w.id}</div>
                                    <div className="text-[9px] text-slate-500 font-sans">{w.storyTag} · Dir {w.orientation} · M{w.fck}/Fe{w.fy}</div>
                                  </td>
                                  <td className="p-2 whitespace-nowrap">
                                    {w.Lw_m.toFixed(2)}×{w.Hw_m.toFixed(2)}m × {w.tw_mm}mm
                                    <div className="text-[8.5px] text-slate-500">Hw/Lw={w.aspectRatioHwLw.toFixed(2)}</div>
                                  </td>
                                  <td className="p-2 text-right whitespace-nowrap">
                                    {w.Pu_kN !== null && w.Vu_kN !== null && w.Mu_kNm !== null
                                      ? `${w.Pu_kN.toFixed(0)}kN / ${w.Vu_kN.toFixed(0)}kN / ${w.Mu_kNm.toFixed(0)}kNm`
                                      : <span className="italic text-slate-400">Unanalyzed</span>}
                                  </td>
                                  <td className="p-2 text-right whitespace-nowrap">
                                    {w.tauV_MPa !== null
                                      ? <span className={w.shearStressOk === false ? 'text-rose-700 font-bold' : 'text-slate-800'}>{w.tauV_MPa.toFixed(2)} / {w.tauC_MPa.toFixed(2)} / {w.tauCMax_MPa.toFixed(2)}</span>
                                      : <span className="text-slate-400">— / {w.tauC_MPa.toFixed(2)} / {w.tauCMax_MPa.toFixed(2)}</span>}
                                  </td>
                                  <td className="p-2 whitespace-nowrap">
                                    <div>V: {w.curtains}C T{w.vertBarDia}@{w.vertBarSpacingMm} ({w.rhoVertPct.toFixed(2)}%)</div>
                                    <div>H: {w.curtains}C T{w.horizBarDia}@{w.horizBarSpacingMm} ({w.rhoHorizPct.toFixed(2)}%)</div>
                                  </td>
                                  <td className="p-2 font-sans text-[9.5px]">
                                    {w.needsBoundaryElement ? (
                                      <>
                                        <div className="font-bold text-indigo-900">SBE {w.beLengthMm}×{w.beWidthMm} mm</div>
                                        <div>{w.beMainBars} · {w.beTieLegs}L-T{w.beTieDiaMm}@{w.beTieSpacingMm} (A_sh={w.beAshReqMm2.toFixed(0)}mm²)</div>
                                      </>
                                    ) : (
                                      <span className="text-slate-500">Not Required</span>
                                    )}
                                  </td>
                                  <td className="p-2 text-center font-bold">{w.unityRatio !== null ? w.unityRatio.toFixed(2) : '—'}</td>
                                  <td className="p-2 text-center">
                                    <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${w.status === 'Pass' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : w.status === 'Fail' ? 'bg-rose-50 text-rose-700 border-rose-300' : 'bg-slate-100 text-slate-600 border-slate-300'}`}>
                                      {w.status.toUpperCase()}
                                    </span>
                                  </td>
                                  <td className="p-2 font-sans text-[9.5px] text-slate-600">
                                    <div className="font-semibold text-slate-800">{w.governingCheck}</div>
                                    {w.remedyNote && <div className="text-rose-700 mt-0.5">{w.remedyNote}</div>}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>

                        <ShearWallDetailing
                          shearWallDesigns={shearWallDesigns}
                          title="Shear Wall Elevation, Plan Cross-Section & DXF Export"
                        />
                      </div>
                    );
                  })()}

                  {/* TAB 3: SLAB & FOOTING DESIGN */}
                  {activeReportTab === 'slab' && (
                    <div className="grid grid-cols-2 gap-4">
                      {/* Slab Details */}
                      <div className="border border-slate-200 rounded p-4 bg-slate-50 space-y-3">
                        <h4 className="font-bold text-sky-800 text-xs border-b border-sky-200 pb-1 flex items-center justify-between">
                          <span>CONCRETE SLAB REINFORCEMENT DESIGN</span>
                          <span className="bg-sky-100 text-sky-900 text-[9px] px-2 py-0.5 rounded-full">IS 456 Annex D</span>
                        </h4>

                        <div className="space-y-1.5 text-[11px]">
                          <div className="flex justify-between font-bold text-slate-700">
                            <span>Slab Classification:</span>
                            <span className="text-sky-800">{isTwoWay ? 'Two-Way Slab' : 'One-Way Slab'} (Ly/Lx = {r.toFixed(2)})</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Panel Clear Dimensions:</span>
                            <span>{slabDesign.shortSpan.toFixed(2)}m x {slabDesign.longSpan.toFixed(2)}m (Thickness: {slabThickness}mm)</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Applied Dead Load (Self + FF):</span>
                            <span>{(selfWeight + slabFF).toFixed(2)} kN/m²</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Applied Live Load (IS 875):</span>
                            <span>{slabLiveLoad.toFixed(2)} kN/m²</span>
                          </div>
                          <div className="flex justify-between font-bold text-slate-800 pt-1 border-t border-slate-200">
                            <span>Ultimate Factored Load (1.5x):</span>
                            <span>{totalFactoredLoad.toFixed(2)} kN/m²</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Design Moments M<sub>ux</sub> / M<sub>uy</sub>:</span>
                            <span className="font-mono">{Mux.toFixed(2)} / {Muy.toFixed(2)} kNm/m</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Req. Steel A<sub>st,x</sub> / A<sub>st,y</sub>:</span>
                            <span className="font-mono">{astRequired.toFixed(1)} / {astMainY.toFixed(1)} mm²/m</span>
                          </div>
                          <div className="flex justify-between text-slate-600">
                            <span>Min. Code Steel A<sub>st,min</sub>:</span>
                            <span className="font-mono">{astMin.toFixed(1)} mm²/m</span>
                          </div>
                          <div className="flex justify-between items-center text-xs font-bold pt-1.5 border-t border-sky-300 text-sky-950">
                            <span>Short-Span Steel:</span>
                            <span className="font-mono font-bold bg-sky-100 px-2 py-0.5 rounded">
                              T{slabDesign.rebarDia} @ {roundedSpacingMain}mm C/C
                            </span>
                          </div>
                          <div className="flex justify-between items-center text-xs font-semibold text-slate-700">
                            <span>{isTwoWay ? 'Long-Span Steel:' : 'Distribution Steel:'}</span>
                            <span className="font-mono bg-slate-200/80 px-2 py-0.5 rounded">
                              T{isTwoWay ? slabDesign.rebarDia : distBarDia} @ {roundedSpacingDist}mm C/C
                            </span>
                          </div>
                          <div className="flex justify-between pt-1 text-[10px]">
                            <span>L/d Deflection Check (M{rcDesignSpecs.concreteGrade}/Fe{rcDesignSpecs.steelGrade}):</span>
                            <span className={deflectionPass ? 'text-emerald-700 font-bold' : 'text-amber-700 font-bold'}>
                              {deflectionPass ? 'PASS' : 'FAIL (Increase Depth)'} (L/d = {actualL_d.toFixed(1)} / {limitL_d})
                            </span>
                          </div>
                        </div>
                      </div>

                      {/* All Individual Modeled Slab Panels (live with user overrides!) */}
                      {modeledSlabDesigns.length > 0 && (
                        <div className="border border-sky-200 rounded p-4 bg-white space-y-2.5 col-span-2">
                          <h4 className="font-bold text-sky-900 text-xs border-b border-sky-200 pb-1 flex items-center justify-between">
                            <span>ALL MODELED SLAB PANELS ({modeledSlabDesigns.length} Panel{modeledSlabDesigns.length > 1 ? 's' : ''} — LIVE WITH OVERRIDES)</span>
                            <span className="bg-sky-100 text-sky-900 text-[9px] px-2 py-0.5 rounded-full">IS 456:2000 Annex D · Table 26</span>
                          </h4>
                          <div className="overflow-x-auto">
                            <table className="w-full text-left text-[10px] font-mono border border-slate-200">
                              <thead className="bg-sky-50 text-slate-700 border-b border-slate-200 font-sans">
                                <tr>
                                  <th className="p-1.5">Slab ID</th>
                                  <th className="p-1.5">Lx × Ly (m)</th>
                                  <th className="p-1.5 text-center">D (mm)</th>
                                  <th className="p-1.5">Edge Cond.</th>
                                  <th className="p-1.5 text-right">LL / FF</th>
                                  <th className="p-1.5 text-right">Mux / Muy</th>
                                  <th className="p-1.5">Short-Span</th>
                                  <th className="p-1.5">Long / Dist.</th>
                                  <th className="p-1.5 text-center">L/d</th>
                                  <th className="p-1.5 text-center">Source</th>
                                  <th className="p-1.5 text-center">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {modeledSlabDesigns.map(({ slab: sl, derived, des }) => {
                                  const ov = sl.overrides;
                                  const hasOv = Boolean(
                                    ov?.edgeCondition || ov?.thicknessMm || ov?.rebarDia || ov?.clearCoverMm ||
                                    ov?.exposureCondition || ov?.liveLoad !== undefined || ov?.floorFinish !== undefined || ov?.steelGrade !== undefined
                                  );
                                  const ok = !des.designFail && des.deflectionPass;
                                  return (
                                    <tr key={sl.id} className="border-b border-slate-100 hover:bg-sky-50/40">
                                      <td className="p-1.5 font-bold text-sky-900">{sl.id}</td>
                                      <td className="p-1.5 whitespace-nowrap">{derived.lx.toFixed(2)}×{derived.ly.toFixed(2)}</td>
                                      <td className="p-1.5 text-center">{derived.thicknessMm}</td>
                                      <td className="p-1.5 font-sans text-[9.5px]">{derived.edgeCondition}</td>
                                      <td className="p-1.5 text-right">{derived.liveLoad.toFixed(1)}/{derived.floorFinish.toFixed(1)}</td>
                                      <td className="p-1.5 text-right">{des.Mux.toFixed(1)}/{des.Muy.toFixed(1)}</td>
                                      <td className="p-1.5 font-bold">T{des.rebarDia}@{des.spacingMainX}</td>
                                      <td className="p-1.5">T{des.isTwoWay ? des.rebarDia : des.distBarDia}@{des.spacingMainY}</td>
                                      <td className="p-1.5 text-center">{des.actualL_d.toFixed(1)}/{des.limitL_d}</td>
                                      <td className="p-1.5 text-center font-sans">
                                        <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${hasOv ? 'bg-amber-100 text-amber-900 border-amber-300' : 'bg-slate-100 text-slate-600 border-slate-300'}`}>
                                          {hasOv ? 'Manual Override' : 'Auto'}
                                        </span>
                                      </td>
                                      <td className="p-1.5 text-center font-sans">
                                        <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${ok ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-rose-50 text-rose-700 border-rose-300'}`}>
                                          {ok ? 'PASS' : 'FAIL'}
                                        </span>
                                      </td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                          </div>
                        </div>
                      )}

                      {/* Footing details */}
                      <div className="border border-slate-200 rounded p-4 bg-slate-50 space-y-3 col-span-2">
                        <h4 className="font-bold text-amber-800 text-sm border-b border-amber-200 pb-1.5 flex items-center justify-between flex-wrap gap-2">
                          <span>{syncedFoundationOverride ? 'SYNCED FOUNDATION STUDIO DESIGN (1ST PRIORITY)' : 'INDIVIDUAL FOUNDATION DESIGN SCHEDULE (FOR EVERY BASE SUPPORT)'}</span>
                          {syncedFoundationOverride ? (
                            <span className={`text-[9px] px-2.5 py-0.5 rounded-full font-bold border ${syncedFoundationOverride.isManualEdit ? 'bg-amber-100 text-amber-950 border-amber-300' : 'bg-blue-100 text-blue-950 border-blue-300'}`}>
                              {syncedFoundationOverride.isManualEdit
                                ? 'Synced from Foundation Studio — Manual Priority'
                                : 'Synced from Foundation Studio — Optimized'}
                            </span>
                          ) : (
                            <span className="bg-amber-100 text-amber-900 text-[9px] px-2.5 py-0.5 rounded-full font-semibold">Limit State Design - IS 456:2000 &amp; IS 6403</span>
                          )}
                        </h4>

                        <div className="p-3 bg-amber-50 rounded border border-amber-200 text-xs text-slate-700 leading-normal mb-3">
                          <p className="font-semibold text-amber-900 mb-1">Design Criteria & Code Compliance:</p>
                          <ul className="list-disc list-inside space-y-0.5 pl-1 text-[11px]">
                            <li>Net allowable Safe Bearing Capacity (SBC) of soil: <strong>{activeFoundationSbc} kN/m²</strong></li>
                            <li>Concrete grade: <strong>M{activeFoundationGrade}</strong> (f<sub>ck</sub> = {activeFoundationGrade} N/mm²), Steel grade: <strong>Fe{activeFoundationFy}</strong> (f<sub>y</sub> = {activeFoundationFy} N/mm²), Rebar: <strong>Ø{activeFoundationRebarDia} mm</strong></li>
                            <li>Two-way punching shear stress limit = <code className="font-mono text-[10px] bg-amber-100 px-1 py-0.2 rounded">0.25 × √fck</code> = <strong>{(0.25 * Math.sqrt(activeFoundationGrade)).toFixed(3)} MPa</strong></li>
                          </ul>
                        </div>

                        <div className="overflow-x-auto">
                          {syncedFoundationOverride ? (
                            <div className="bg-white p-4 rounded border border-blue-200 space-y-3 font-sans">
                              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-blue-100 pb-2">
                                <div>
                                  <div className="font-bold text-sm text-[#004A99]">
                                    {syncedFoundationOverride.foundationTypeLabel || syncedFoundationOverride.label}
                                  </div>
                                  <div className="text-[11px] text-slate-600">{syncedFoundationOverride.detailingSummary.dimensionsText}</div>
                                  <div className="text-[11px] font-mono text-slate-800 mt-0.5">{syncedFoundationOverride.detailingSummary.steelText}</div>
                                </div>
                                {syncedFoundationOverride.designStatus && (
                                  <span className={`px-3 py-1 rounded text-xs font-bold border ${syncedFoundationOverride.designStatus === 'PASS' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-rose-50 text-rose-700 border-rose-300'}`}>
                                    {syncedFoundationOverride.designStatus}
                                  </span>
                                )}
                              </div>

                              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px]">
                                <div className="bg-blue-50/50 border border-blue-100 rounded p-2">
                                  <span className="text-[9px] text-slate-500 uppercase font-bold block">Concrete Vol</span>
                                  <span className="font-mono font-bold text-slate-900">{syncedFoundationOverride.concreteVolM3.toFixed(2)} m³</span>
                                </div>
                                <div className="bg-blue-50/50 border border-blue-100 rounded p-2">
                                  <span className="text-[9px] text-slate-500 uppercase font-bold block">Excavation Vol</span>
                                  <span className="font-mono font-bold text-slate-900">{syncedFoundationOverride.excavationVolM3.toFixed(2)} m³</span>
                                </div>
                                <div className="bg-blue-50/50 border border-blue-100 rounded p-2">
                                  <span className="text-[9px] text-slate-500 uppercase font-bold block">Formwork Area</span>
                                  <span className="font-mono font-bold text-slate-900">{syncedFoundationOverride.formworkAreaM2.toFixed(1)} m²</span>
                                </div>
                                <div className="bg-blue-50/50 border border-blue-100 rounded p-2">
                                  <span className="text-[9px] text-slate-500 uppercase font-bold block">PCC Blinding</span>
                                  <span className="font-mono font-bold text-slate-900">{(syncedFoundationOverride.pccVolM3 ?? 0).toFixed(2)} m³</span>
                                </div>
                              </div>

                              {syncedFoundationOverride.keyDimensions && syncedFoundationOverride.keyDimensions.length > 0 && (
                                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px]">
                                  {syncedFoundationOverride.keyDimensions.map((kd, idx) => (
                                    <div key={idx} className="bg-slate-50 border border-slate-200 rounded p-2">
                                      <span className="text-[9px] text-slate-500 block">{kd.label}</span>
                                      <span className="font-mono font-bold text-slate-900">{kd.value}</span>
                                    </div>
                                  ))}
                                </div>
                              )}

                              {syncedFoundationOverride.designMetrics && (
                                <div className="flex flex-wrap gap-3 text-[10px] font-mono bg-slate-50 border border-slate-200 rounded p-2">
                                  {syncedFoundationOverride.designMetrics.depthMm !== undefined && <span><strong>Depth D:</strong> {syncedFoundationOverride.designMetrics.depthMm} mm</span>}
                                  {syncedFoundationOverride.designMetrics.maxPressureKPa !== undefined && <span><strong>Max q:</strong> {syncedFoundationOverride.designMetrics.maxPressureKPa.toFixed(1)} kN/m²</span>}
                                  {syncedFoundationOverride.designMetrics.maxSettlementMm !== undefined && <span><strong>Settlement:</strong> {syncedFoundationOverride.designMetrics.maxSettlementMm.toFixed(1)} mm</span>}
                                  {syncedFoundationOverride.designMetrics.punchingStressMPa !== undefined && (
                                    <span><strong>Punching:</strong> {syncedFoundationOverride.designMetrics.punchingStressMPa.toFixed(2)}{syncedFoundationOverride.designMetrics.punchingLimitMPa !== undefined ? ` / ${syncedFoundationOverride.designMetrics.punchingLimitMPa.toFixed(2)}` : ''} MPa</span>
                                  )}
                                  {syncedFoundationOverride.designMetrics.mainSteelText && <span><strong>Main Steel:</strong> {syncedFoundationOverride.designMetrics.mainSteelText}</span>}
                                </div>
                              )}

                              {syncedFoundationOverride.checksSummary && syncedFoundationOverride.checksSummary.length > 0 && (
                                <table className="w-full text-left text-[10px] border border-slate-200 font-mono">
                                  <thead className="bg-slate-100 text-slate-700 font-sans">
                                    <tr>
                                      <th className="p-1.5">Geotechnical / Structural Check</th>
                                      <th className="p-1.5 text-right">Demand</th>
                                      <th className="p-1.5 text-right">Limit</th>
                                      <th className="p-1.5 text-center">Status</th>
                                    </tr>
                                  </thead>
                                  <tbody>
                                    {syncedFoundationOverride.checksSummary.map((ch, idx) => (
                                      <tr key={idx} className="border-t border-slate-100">
                                        <td className="p-1.5 font-sans">{ch.label}</td>
                                        <td className="p-1.5 text-right">{ch.demand}</td>
                                        <td className="p-1.5 text-right">{ch.limit}</td>
                                        <td className="p-1.5 text-center font-sans">
                                          <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${ch.status === 'PASS' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : ch.status === 'WARN' ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-rose-50 text-rose-700 border-rose-300'}`}>
                                            {ch.status}
                                          </span>
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              )}

                              {syncedFoundationOverride.pileSchedule && syncedFoundationOverride.pileSchedule.length > 0 && (
                                <div className="space-y-1">
                                  <div className="text-[10px] font-bold uppercase text-slate-700">Synced Pile Group Schedule (IS 2911)</div>
                                  <table className="w-full text-left text-[10px] border border-slate-200 font-mono">
                                    <thead className="bg-rose-50 text-slate-700 font-sans">
                                      <tr>
                                        <th className="p-1.5">Group ID</th>
                                        <th className="p-1.5 text-right">Piles</th>
                                        <th className="p-1.5 text-right">Ø (mm)</th>
                                        <th className="p-1.5 text-right">Length (m)</th>
                                        <th className="p-1.5">Cap Size (m)</th>
                                        <th className="p-1.5 text-right">Cap D (mm)</th>
                                        <th className="p-1.5 text-right">Max Comp (kN)</th>
                                        <th className="p-1.5 text-right">Max Tens (kN)</th>
                                        <th className="p-1.5 text-center">Status</th>
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {syncedFoundationOverride.pileSchedule.map((ps) => (
                                        <tr key={ps.groupId} className="border-t border-slate-100">
                                          <td className="p-1.5 font-bold text-rose-900">{ps.groupId}</td>
                                          <td className="p-1.5 text-right">{ps.pileCount}</td>
                                          <td className="p-1.5 text-right">{ps.pileDiaMm}</td>
                                          <td className="p-1.5 text-right">{ps.pileLengthM.toFixed(1)}</td>
                                          <td className="p-1.5">{ps.capSizeM}</td>
                                          <td className="p-1.5 text-right">{ps.capDepthMm}</td>
                                          <td className="p-1.5 text-right">{ps.maxCompKN.toFixed(1)}</td>
                                          <td className="p-1.5 text-right">{ps.maxTensKN.toFixed(1)}</td>
                                          <td className="p-1.5 text-center font-sans">
                                            <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${ps.status === 'PASS' ? 'bg-emerald-50 text-emerald-700 border-emerald-300' : 'bg-rose-50 text-rose-700 border-rose-300'}`}>
                                              {ps.status}
                                            </span>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>
                              )}

                              {syncedFoundationOverride.detailingSummary.notes && (
                                <div className="text-[10px] text-slate-600 italic">{syncedFoundationOverride.detailingSummary.notes}</div>
                              )}
                            </div>
                          ) : fdnReport.selectedType === 'Isolated' && (
                            <table className="w-full text-left text-[11px] border-collapse bg-white rounded border border-slate-200 font-mono">
                              <thead>
                                <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold font-sans">
                                  <th className="p-2 border-r border-slate-200">Footing ID</th>
                                  <th className="p-2 border-r border-slate-200">Location (X, Z)</th>
                                  <th className="p-2 border-r border-slate-200 text-right">Service Load (P)</th>
                                  <th className="p-2 border-r border-slate-200 text-right">Ult. Load (Pu)</th>
                                  <th className="p-2 border-r border-slate-200 text-center">Design Footprint</th>
                                  <th className="p-2 border-r border-slate-200 text-right">Soil Pres.</th>
                                  <th className="p-2 border-r border-slate-200 text-center">Mesh Rebar Detail</th>
                                  <th className="p-2 border-r border-slate-200 text-center">Punching Stress</th>
                                  <th className="p-2 text-center font-bold">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {fdnReport.isolated.designs.map((fd) => (
                                  <tr key={fd.jointId} className="border-b border-slate-200 hover:bg-slate-50">
                                    <td className="p-2 border-r border-slate-200 font-bold text-amber-900 font-sans">{fd.jointId}</td>
                                    <td className="p-2 border-r border-slate-200 font-mono text-slate-500 text-[10px]">X={fd.x.toFixed(1)}m, Z={fd.z.toFixed(1)}m</td>
                                    <td className="p-2 border-r border-slate-200 text-right font-mono font-bold text-slate-700">{fd.P.toFixed(1)} kN</td>
                                    <td className="p-2 border-r border-slate-200 text-right font-mono text-slate-500">{fd.Pu.toFixed(1)} kN</td>
                                    <td className="p-2 border-r border-slate-200 text-center font-mono text-amber-950 font-semibold bg-amber-50/55">
                                      {fd.sideRounded.toFixed(2)}m x {fd.sideRounded.toFixed(2)}m
                                      <span className="text-[9px] text-slate-400 block mt-0.5">D={footingDepth}mm (d={Math.max(80, footingDepth - 50 - footingRebarDia / 2).toFixed(0)}mm)</span>
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-right font-mono">
                                      <span className={fd.sbcStatus === 'PASS' ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-bold'}>
                                        {fd.actualPressure.toFixed(1)} kN/m²
                                      </span>
                                      <span className="text-[9px] text-slate-400 block font-sans">Ratio: {(fd.actualPressure / footingSbc).toFixed(2)}</span>
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-center font-mono font-bold text-slate-700 bg-amber-50/10">
                                      T{footingRebarDia} @ {fd.spacingRounded}mm C/C
                                      <span className="text-[9px] text-slate-400 font-normal block mt-0.5 font-sans">Both Ways (Bottom Mesh)</span>
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-center font-mono">
                                      <span className={fd.punchingStress <= fd.punchingLimit ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-bold'}>
                                        {fd.punchingStress.toFixed(2)} MPa
                                      </span>
                                      <span className="text-[9px] text-slate-400 block font-sans">Limit: {fd.punchingLimit.toFixed(2)} MPa</span>
                                    </td>
                                    <td className="p-2 text-center font-bold font-sans">
                                      {(fd.overallStatus ? fd.overallStatus === 'PASS' : fd.sbcStatus === 'PASS' && fd.punchingStress <= fd.punchingLimit) ? (
                                        <span className="text-emerald-700 font-semibold bg-emerald-50 border border-emerald-300 px-2 py-0.5 rounded text-[9px] block">
                                          PASS
                                        </span>
                                      ) : (
                                        <span className="text-rose-700 font-semibold bg-rose-50 border border-rose-300 px-2 py-0.5 rounded text-[9px] block">
                                          FAIL
                                        </span>
                                      )}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}

                          {!syncedFoundationOverride && fdnReport.selectedType === 'Strip' && (
                            <table className="w-full text-left text-[11px] border-collapse bg-white rounded border border-slate-200 font-mono">
                              <thead>
                                <tr className="bg-slate-100 border-b border-slate-200 text-slate-700 font-bold font-sans">
                                  <th className="p-2 border-r border-slate-200">Strip Mark</th>
                                  <th className="p-2 border-r border-slate-200">Supported Nodes</th>
                                  <th className="p-2 border-r border-slate-200 text-right">Combined Load (P)</th>
                                  <th className="p-2 border-r border-slate-200 text-right">Combined Ult. (Pu)</th>
                                  <th className="p-2 border-r border-slate-200 text-center">Plan Dimensions</th>
                                  <th className="p-2 border-r border-slate-200 text-right">Soil Pressure</th>
                                  <th className="p-2 border-r border-slate-200 text-center">Transverse Main Steel</th>
                                  <th className="p-2 border-r border-slate-200 text-center">Punching Shear</th>
                                  <th className="p-2 text-center font-bold">Status</th>
                                </tr>
                              </thead>
                              <tbody>
                                {fdnReport.strip.designs.map((sd) => (
                                  <tr key={sd.id} className="border-b border-slate-200 hover:bg-slate-50">
                                    <td className="p-2 border-r border-slate-200 font-bold text-amber-900 font-sans">{sd.id}</td>
                                    <td className="p-2 border-r border-slate-200 text-slate-600 text-[10px] truncate max-w-[150px]" title={sd.joints.join(', ')}>
                                      {sd.joints.join(', ')}
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-right font-mono font-bold text-slate-700">{sd.P_total.toFixed(1)} kN</td>
                                    <td className="p-2 border-r border-slate-200 text-right font-mono text-slate-500">{sd.Pu_total.toFixed(1)} kN</td>
                                    <td className="p-2 border-r border-slate-200 text-center font-mono text-amber-950 font-semibold bg-amber-50/55">
                                      {sd.length.toFixed(2)}m × {sd.widthProvided.toFixed(2)}m
                                      <span className="text-[9px] text-slate-400 block mt-0.5">D={sd.D_mm}mm</span>
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-right font-mono">
                                      <span className={sd.sbcStatus === 'PASS' ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-bold'}>
                                        {sd.actualPressure.toFixed(1)} kN/m²
                                      </span>
                                      <span className="text-[9px] text-slate-400 block font-sans">Ratio: {(sd.actualPressure / footingSbc).toFixed(2)}</span>
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-center font-mono font-bold text-slate-700 bg-amber-50/10">
                                      T{footingRebarDia} @ {sd.spacingTransverse}mm C/C
                                    </td>
                                    <td className="p-2 border-r border-slate-200 text-center font-mono">
                                      <span className={sd.punchingStress <= sd.oneWayShearLimit ? 'text-emerald-700 font-semibold' : 'text-rose-700 font-bold'}>
                                        {sd.punchingStress.toFixed(2)} MPa
                                      </span>
                                      <span className="text-[9px] text-slate-400 block font-sans">Limit: {sd.oneWayShearLimit.toFixed(2)} MPa</span>
                                    </td>
                                    <td className="p-2 text-center font-bold font-sans">
                                      <span className={`px-2 py-0.5 rounded text-[9px] block font-semibold ${sd.overallStatus === 'PASS' ? 'text-emerald-700 bg-emerald-50 border border-emerald-300' : 'text-rose-700 bg-rose-50 border border-rose-300'}`}>
                                        {sd.overallStatus}
                                      </span>
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          )}

                          {!syncedFoundationOverride && fdnReport.selectedType === 'Raft' && (
                            <div className="bg-white p-4 rounded border border-slate-200 space-y-3 font-sans">
                              <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1.5 border-r border-slate-100 pr-4">
                                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Plan & Loading Properties</p>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Total Structural Vertical Load (P):</span>
                                    <span className="font-mono font-bold text-slate-800">{fdnReport.raft.P_total.toFixed(1)} kN</span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Total Factored Load (Pu):</span>
                                    <span className="font-mono text-slate-600">{fdnReport.raft.Pu_total.toFixed(1)} kN</span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Raft Footprint (Length × Width):</span>
                                    <span className="font-mono font-bold text-amber-900">{fdnReport.raft.length.toFixed(2)}m × {fdnReport.raft.width.toFixed(2)}m</span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Total Base Contact Area:</span>
                                    <span className="font-mono text-slate-800">{fdnReport.raft.area.toFixed(1)} m²</span>
                                  </div>
                                </div>

                                <div className="space-y-1.5 pl-4">
                                  <p className="text-[10px] text-slate-400 font-bold uppercase tracking-wider">Geotechnical & Structural Verification</p>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Average Soil Contact Pressure:</span>
                                    <span className={`font-mono font-bold ${fdnReport.raft.sbcStatus === 'PASS' ? 'text-emerald-700' : 'text-rose-700'}`}>
                                      {fdnReport.raft.actualPressure.toFixed(1)} kN/m²
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Soil Capacity Status (SBC={footingSbc}):</span>
                                    <span className={`font-bold px-1.5 py-0.2 text-[10px] rounded ${fdnReport.raft.sbcStatus === 'PASS' ? 'bg-emerald-50 border border-emerald-300 text-emerald-800' : 'bg-rose-50 border border-rose-300 text-rose-800'}`}>
                                      {fdnReport.raft.sbcStatus}
                                    </span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Mesh Reinforcement (Dir X / Dir Z):</span>
                                    <span className="font-mono font-bold text-[#004A99]">T{Math.max(12, footingRebarDia)} @ {fdnReport.raft.spacingDir1}mm C/C</span>
                                  </div>
                                  <div className="flex justify-between text-xs">
                                    <span className="text-slate-600">Raft Concrete Depth (Thickness):</span>
                                    <span className="font-mono text-slate-800">{fdnReport.raft.D_mm} mm</span>
                                  </div>
                                </div>
                              </div>
                            </div>
                          )}

                          {!syncedFoundationOverride && fdnReport.selectedType === 'Pile' && (
                            <div className="bg-white p-4 rounded border border-slate-200 font-sans space-y-3">
                              <div className="text-xs font-semibold text-rose-900 border-b border-rose-100 pb-1 flex items-center gap-1.5">
                                <span>🏗️ Bored RC Cast-In-Situ Friction Piles Schedule</span>
                              </div>
                              <p className="text-xs text-slate-600 leading-relaxed font-normal">
                                {fdnReport.pile.message}
                              </p>
                              <div className="grid grid-cols-3 gap-3 pt-1">
                                <div className="bg-rose-50/40 p-2 rounded border border-rose-100">
                                  <span className="text-[9px] uppercase font-bold text-slate-500 block">Total Pile Caps</span>
                                  <span className="text-xs font-bold text-slate-800">{numFootings} Nos</span>
                                </div>
                                <div className="bg-rose-50/40 p-2 rounded border border-rose-100">
                                  <span className="text-[9px] uppercase font-bold text-slate-500 block">Pile Diameter (Assumed)</span>
                                  <span className="text-xs font-bold text-slate-800">450 mm</span>
                                </div>
                                <div className="bg-rose-50/40 p-2 rounded border border-rose-100">
                                  <span className="text-[9px] uppercase font-bold text-slate-500 block">Design Length per Pile</span>
                                  <span className="text-xs font-bold text-slate-800">12.0 m</span>
                                </div>
                              </div>
                            </div>
                          )}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* TAB 4: BILL OF QUANTITIES (BOQ) */}
                  {activeReportTab === 'boq' && (
                    <div className="space-y-4">
                      {/* Price settings */}
                      <div className="bg-blue-50/50 p-3 rounded border border-blue-200 grid grid-cols-3 gap-3">
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-600 block">{concreteGradeLabel} Concrete Rate (₹/m³)</label>
                          <input
                            type="number"
                            value={concreteRate}
                            onChange={(e) => setConcreteRate(Math.max(0, parseInt(e.target.value) || 0))}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] font-mono"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-600 block">Rebar Steel Rate (₹/kg)</label>
                          <input
                            type="number"
                            value={rebarRate}
                            onChange={(e) => setRebarRate(Math.max(0, parseInt(e.target.value) || 0))}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] font-mono"
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-bold text-slate-600 block">Structural Steel Rate (₹/kg)</label>
                          <input
                            type="number"
                            value={structuralSteelRate}
                            onChange={(e) => setStructuralSteelRate(Math.max(0, parseInt(e.target.value) || 0))}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] font-mono"
                          />
                        </div>
                      </div>

                      {/* BIM-Synced Multi-Discipline BOQ Snapshot */}
                      {(() => {
                        const reportBimModel = buildBimModel({
                          joints, frames, slabs, materials, sections, results, gridSettings, fdnReport,
                          footingDepthMm: footingDepth,
                          footingConcreteGrade,
                          archElements: bimArchElements,
                          importedElements: bimImportedElements,
                          bimMaterials,
                          assemblies: bimAssemblies,
                          targetLod: 400,
                          bbsRows,
                          rates: { concreteRate, rebarRate, structuralSteelRate },
                        });
                        const reportBimBoq = buildBimBoqReport(
                          reportBimModel,
                          bbsRows,
                          { concreteRate, rebarRate, structuralSteelRate }
                        );
                        return (
                          <div className="bg-emerald-50/60 border border-emerald-200 rounded-sm p-2.5 flex flex-wrap items-center justify-between gap-2 text-[10px]">
                            <div>
                              <span className="font-bold text-emerald-900 uppercase">BIM-Synced BOQ Rollup (LOD 400): </span>
                              <span className="font-mono text-slate-700">
                                Concrete {reportBimBoq.totalConcreteNetM3.toFixed(2)} m³ · Rebar {reportBimBoq.totalRebarNetKg.toFixed(0)} kg ({reportBimBoq.rebarSource}) · Steel {reportBimBoq.structuralSteelKg.toFixed(0)} kg · GFA {reportBimBoq.totalGrossFloorAreaM2.toFixed(1)} m² · Carbon {(reportBimBoq.totalEmbodiedCarbonKgCO2e / 1000).toFixed(2)} tCO₂e
                              </span>
                            </div>
                            <div className="font-mono font-bold text-emerald-900">
                              All-Discipline Est.: ₹{Math.round(reportBimBoq.grandTotalCostINR).toLocaleString('en-IN')}
                            </div>
                          </div>
                        );
                      })()}

                      {/* Detailed BOQ schedule complying with IS-1200 & CPWD Specifications */}
                      <div className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                        <table className="w-full text-left text-[11px] font-mono">
                          <thead className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                            <tr>
                              <th className="p-2">Item Code</th>
                              <th className="p-2">CPWD DSR Schedule Item Description (IS-1200)</th>
                              <th className="p-2 text-right">Quantity</th>
                              <th className="p-2 text-center">Unit</th>
                              <th className="p-2 text-right">Rate (₹)</th>
                              <th className="p-2 text-right">Amount (₹)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {/* CPWD Earthwork Head */}
                            <tr className="bg-slate-50 border-b border-slate-300 font-bold text-slate-800">
                              <td className="p-2" colSpan={6}>SUB-HEAD II: EARTH WORK (As per IS-1200 Part I)</td>
                            </tr>
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 2.8.1</td>
                              <td className="p-2 font-sans text-slate-700">
                                Earthwork in excavation by mechanical/manual means in foundation trenches of width up to 1.5 m, including getting out, ramming, and disposal of surplus excavated earth up to 1.5 m depth.
                              </td>
                              <td className="p-2 text-right">{totalExcavationVolume.toFixed(2)}</td>
                              <td className="p-2 text-center">m³</td>
                              <td className="p-2 text-right">{rates.excavation}</td>
                              <td className="p-2 text-right font-bold">{costExcavation.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>

                            {/* CPWD RCC Head */}
                            <tr className="bg-slate-50 border-b border-slate-300 font-bold text-slate-800">
                              <td className="p-2" colSpan={6}>SUB-HEAD V: REINFORCED CEMENT CONCRETE (As per IS-1200 Part II & V)</td>
                            </tr>
                            {pccBlindingVol > 0 && (
                              <tr className="border-b border-slate-200">
                                <td className="p-2 font-bold text-[#004A99]">DSR 4.1.8</td>
                                <td className="p-2 font-sans text-slate-700">
                                  Providing and laying PCC 1:4:8 (M10) leveling course / blinding below foundations (100 mm thick, 150 mm projection all round).
                                </td>
                                <td className="p-2 text-right">{pccBlindingVol.toFixed(2)}</td>
                                <td className="p-2 text-center">m³</td>
                                <td className="p-2 text-right">{ratePccBlinding.toFixed(0)}</td>
                                <td className="p-2 text-right font-bold">{costPccBlinding.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                              </tr>
                            )}
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.1.1</td>
                              <td className="p-2 font-sans text-slate-700">
                                Providing and laying in position machine-mixed design mix M{activeFoundationGrade} grade concrete in foundations and footings, excluding cost of centering, shuttering, and steel reinforcement.
                              </td>
                              <td className="p-2 text-right">{rccFootingVol.toFixed(2)}</td>
                              <td className="p-2 text-center">m³</td>
                              <td className="p-2 text-right">{rateRccFooting.toFixed(0)}</td>
                              <td className="p-2 text-right font-bold">{costFootingConcrete.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.1.2</td>
                              <td className="p-2 font-sans text-slate-700">
                                RCC {concreteGradeLabel} grade in columns, pillars, and piers, including hoisting, compacting, and finishing complete, excluding cost of reinforcement and shuttering.
                              </td>
                              <td className="p-2 text-right">{rccColumnVol.toFixed(2)}</td>
                              <td className="p-2 text-center">m³</td>
                              <td className="p-2 text-right">{rateRccColumn.toFixed(0)}</td>
                              <td className="p-2 text-right font-bold">{costColumnConcrete.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.1.3</td>
                              <td className="p-2 font-sans text-slate-700">
                                RCC {concreteGradeLabel} grade in beams, plinth beams, and girders, including hoisting, compacting, and finishing complete, excluding cost of reinforcement and shuttering.
                              </td>
                              <td className="p-2 text-right">{rccBeamVol.toFixed(2)}</td>
                              <td className="p-2 text-center">m³</td>
                              <td className="p-2 text-right">{rateRccBeam.toFixed(0)}</td>
                              <td className="p-2 text-right font-bold">{costBeamConcrete.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>
                            {rccShearWallVol > 0 && (
                              <tr className="border-b border-slate-200">
                                <td className="p-2 font-bold text-[#004A99]">DSR 5.1.3A</td>
                                <td className="p-2 font-sans text-slate-700">
                                  RCC {concreteGradeLabel} grade in load-bearing shear walls / lift cores (IS 13920 Cl. 10), excluding reinforcement and shuttering.
                                </td>
                                <td className="p-2 text-right">{rccShearWallVol.toFixed(2)}</td>
                                <td className="p-2 text-center">m³</td>
                                <td className="p-2 text-right">{rateRccShearWall.toFixed(0)}</td>
                                <td className="p-2 text-right font-bold">{costShearWallConcrete.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                              </tr>
                            )}
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.1.4</td>
                              <td className="p-2 font-sans text-slate-700">
                                RCC M{rcDesignSpecs.concreteGrade} grade in suspended floors, roofs, slabs, and balconies, including hoisting, compacting, and finishing complete, excluding cost of reinforcement and shuttering.
                              </td>
                              <td className="p-2 text-right">{rccSlabVol.toFixed(2)}</td>
                              <td className="p-2 text-center">m³</td>
                              <td className="p-2 text-right">{rateRccSlab.toFixed(0)}</td>
                              <td className="p-2 text-right font-bold">{costSlabConcrete.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>

                            {/* CPWD Formwork Head */}
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.9.1</td>
                              <td className="p-2 font-sans text-slate-700">
                                Centering and shuttering (formwork) using waterproof plywood including propping, strutting, and removal of forms for: {activeFoundationLabel}.
                              </td>
                              <td className="p-2 text-right">{footingFormworkArea.toFixed(1)}</td>
                              <td className="p-2 text-center">m²</td>
                              <td className="p-2 text-right">{rateFormworkFooting}</td>
                              <td className="p-2 text-right font-bold">{costFormworkFooting.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.9.2</td>
                              <td className="p-2 font-sans text-slate-700">
                                Centering and shuttering (formwork) using waterproof plywood for: Columns, pillars, and piers.
                              </td>
                              <td className="p-2 text-right">{columnFormworkArea.toFixed(1)}</td>
                              <td className="p-2 text-center">m²</td>
                              <td className="p-2 text-right">{rateFormworkColumn}</td>
                              <td className="p-2 text-right font-bold">{costFormworkColumn.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.9.3</td>
                              <td className="p-2 font-sans text-slate-700">
                                Centering and shuttering (formwork) using waterproof plywood for: Beams, plinth beams, and girders.
                              </td>
                              <td className="p-2 text-right">{beamFormworkArea.toFixed(1)}</td>
                              <td className="p-2 text-center">m²</td>
                              <td className="p-2 text-right">{rateFormworkBeam}</td>
                              <td className="p-2 text-right font-bold">{costFormworkBeam.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>
                            {shearWallFormworkArea > 0 && (
                              <tr className="border-b border-slate-200">
                                <td className="p-2 font-bold text-[#004A99]">DSR 5.9.4</td>
                                <td className="p-2 font-sans text-slate-700">
                                  Centering and shuttering (formwork) using waterproof plywood for: Shear walls / core walls (both faces).
                                </td>
                                <td className="p-2 text-right">{shearWallFormworkArea.toFixed(1)}</td>
                                <td className="p-2 text-center">m²</td>
                                <td className="p-2 text-right">{rateFormworkShearWall}</td>
                                <td className="p-2 text-right font-bold">{costFormworkShearWall.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                              </tr>
                            )}
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.9.5</td>
                              <td className="p-2 font-sans text-slate-700">
                                Centering and shuttering (formwork) using waterproof plywood for: Suspended floors, roofs, and flat slabs.
                              </td>
                              <td className="p-2 text-right">{slabFormworkArea.toFixed(1)}</td>
                              <td className="p-2 text-center">m²</td>
                              <td className="p-2 text-right">{rateFormworkSlab}</td>
                              <td className="p-2 text-right font-bold">{costFormworkSlab.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>

                            {/* Reinforcement Head */}
                            <tr className="border-b border-slate-200">
                              <td className="p-2 font-bold text-[#004A99]">DSR 5.22.1</td>
                              <td className="p-2 font-sans text-slate-700">
                                Steel reinforcement for RCC work including straightening, cutting, bending, binding, placing and securing in position complete, using Thermo-Mechanically Treated (TMT) Fe {rcDesignSpecs.steelGrade} bars.
                              </td>
                              <td className="p-2 text-right">{totalBbsRebarWeight.toFixed(0)}</td>
                              <td className="p-2 text-center">kg</td>
                              <td className="p-2 text-right">{rebarRate}</td>
                              <td className="p-2 text-right font-bold">{costRebar.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                            </tr>

                            {/* CPWD Structural Steel Head */}
                            {totalStructuralSteelWeight > 0 && (
                              <>
                                <tr className="bg-slate-50 border-b border-slate-300 font-bold text-slate-800">
                                  <td className="p-2" colSpan={6}>SUB-HEAD X: STEEL WORK (As per IS-1200 Part XIV)</td>
                                </tr>
                                <tr className="border-b border-slate-200">
                                  <td className="p-2 font-bold text-[#004A99]">DSR 10.1</td>
                                  <td className="p-2 font-sans text-slate-700">
                                    Structural steel work in single sections, including cutting, hoisting, fixing in position, and applying a priming coat of approved steel primer complete.
                                  </td>
                                  <td className="p-2 text-right">{totalStructuralSteelWeight.toFixed(0)}</td>
                                  <td className="p-2 text-center">kg</td>
                                  <td className="p-2 text-right">{structuralSteelRate}</td>
                                  <td className="p-2 text-right font-bold">{costStructuralSteel.toLocaleString('en-IN', {maximumFractionDigits: 0})}</td>
                                </tr>
                              </>
                            )}

                            {/* Summary row */}
                            <tr className="bg-slate-100 border-t-2 border-slate-400 font-bold text-xs text-slate-900">
                              <td className="p-3 font-sans" colSpan={2}>GRAND TOTAL STRUCTURAL ESTIMATE AS PER IS-1200 (INR)</td>
                              <td className="p-3 text-right" colSpan={4}>
                                <span className="text-[#004A99] text-sm">
                                  ₹ {grandTotalCostVal.toLocaleString('en-IN', {maximumFractionDigits: 0})} /-
                                </span>
                              </td>
                            </tr>
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 5: BAR BENDING SCHEDULE (BBS) */}
                  {activeReportTab === 'bbs' && (
                    <div className="space-y-4">
                      {/* BBS Quick Summary Category */}
                      <div className="bg-[#F9F9F9] p-3 rounded border border-[#D1D1D1] flex flex-wrap items-center justify-between gap-3 text-center">
                        {Object.keys(weightByDia).map(Number).sort((a, b) => a - b)
                          .filter(d => (weightByDia[d] || 0) > 0)
                          .map(d => (
                            <div key={d} className="flex-1 min-w-[85px] border-r border-slate-200 pr-2 last:border-r-0">
                              <span className="text-[9px] uppercase font-bold text-slate-500">Ø{d} mm Steel</span>
                              <div className="text-sm font-bold text-slate-900">{(weightByDia[d] || 0).toFixed(0)} kg</div>
                            </div>
                          ))}
                        <div className="flex-1 min-w-[110px]">
                          <span className="text-[9px] uppercase font-bold text-blue-700">Total Steel TMT (Fe{rcDesignSpecs.steelGrade})</span>
                          <div className="text-sm font-bold text-blue-900">{totalBbsRebarWeight.toFixed(0)} kg</div>
                        </div>
                      </div>

                      {/* BBS Schedule table */}
                      <div className="border border-[#D1D1D1] rounded-sm overflow-x-auto">
                        <table className="w-full text-left text-[10px] font-mono">
                          <thead className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                            <tr className="bg-slate-200 text-slate-800 font-bold">
                              <th className="p-2 text-left">Member ID / Mark</th>
                              <th className="p-2 text-left">IS-2502 Shape Code</th>
                              <th className="p-2 text-left">Bending Formula (IS-2502)</th>
                              <th className="p-2 text-center">Shape Sketch</th>
                              <th className="p-2 text-center">Ø (mm)</th>
                              <th className="p-2 text-left">Spacing / Nos</th>
                              <th className="p-2 text-right">Cut L (m)</th>
                              <th className="p-2 text-center">Qty Mem.</th>
                              <th className="p-2 text-center">Bars/Mem</th>
                              <th className="p-2 text-right">Tot L (m)</th>
                              <th className="p-2 text-right">Unit Wt (kg/m)</th>
                              <th className="p-2 text-right text-blue-950 font-bold">Total Wt (kg)</th>
                            </tr>
                          </thead>
                          <tbody>
                            {bbsRows.map((r, idx) => (
                              <tr key={idx} className="border-b border-slate-200 hover:bg-slate-50 align-middle">
                                <td className="p-2 font-bold text-slate-900 font-sans align-middle">{r.member}</td>
                                <td className="p-2 text-amber-900 font-bold align-middle">{r.shapeCode} <span className="text-[9px] text-slate-500 block font-normal font-sans">{r.shapeName}</span></td>
                                <td className="p-2 text-slate-600 font-mono text-[9px] align-middle">{r.bendingFormula}</td>
                                <td className="p-1.5 text-center align-middle bg-slate-50/50"><div className="w-16 h-10 mx-auto flex items-center justify-center overflow-hidden"><BbsShapeSketch shapeCode={r.is2502ShapeCode} stirrupConfig={r.stirrupConfig} memberKind={r.member.toLowerCase().includes('beam') || r.member.toLowerCase().includes('stirrup') ? 'Beam' : 'Column'} /></div></td>
                                <td className="p-2 text-center font-bold text-slate-800">{r.dia}</td>
                                <td className="p-2 text-slate-600 font-sans">{r.spacingOrCount}</td>
                                <td className="p-2 text-right font-bold text-slate-900">{r.cutLength.toFixed(2)}</td>
                                <td className="p-2 text-center">{r.membersCount}</td>
                                <td className="p-2 text-center">{r.barsPerMember}</td>
                                <td className="p-2 text-right font-bold">{r.totalLength.toFixed(1)}</td>
                                <td className="p-2 text-right text-slate-500">{(r.unitWeight).toFixed(3)}</td>
                                <td className="p-2 text-right font-bold text-blue-900 bg-blue-50/20">{r.totalWeight.toFixed(1)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {/* TAB 6: STRUCTURAL DETAILING (Rendered cleanly inside scrollable modal body) */}
                  {activeReportTab === 'detailing' && (
                    <React.Suspense
                      fallback={
                        <div className="p-6 text-center text-xs text-slate-500">
                          Loading Structural Detailing...
                        </div>
                      }
                    >
                      <StructuralDetailing
                        joints={joints}
                        beams={concreteBeams}
                        columns={concreteColumns}
                        steelMembers={frames.filter((f) => {
                          const s = sections.find((sec) => sec.id === f.sectionId);
                          const m = s ? materials.find((mat) => mat.id === s.materialId) : undefined;
                          return m?.type !== 'Concrete';
                        })}
                        sections={sections}
                        materials={materials}
                        results={results}
                        bbsRows={bbsRows}
                        fdnReport={fdnReport}
                        slabLx={slabDesign.shortSpan}
                        slabLy={slabDesign.longSpan}
                        slabThickness={slabDesign.thicknessMm}
                        slabDesign={slabDesign}
                        concreteGrade={rcDesignSpecs.concreteGrade}
                        steelGrade={rcDesignSpecs.steelGrade}
                        ductileIS13920={Boolean(rcDesignSpecs.ductileIS13920)}
                        footingDepth={footingDepthEffectiveMm}
                        footingRebarDia={activeFoundationRebarDia}
                        clearCoverBeam={rcDesignSpecs.clearCoverBeam}
                        clearCoverColumn={rcDesignSpecs.clearCoverColumn}
                        shearWallDesigns={shearWallDesigns}
                        syncedFoundationOverride={syncedFoundationOverride}
                        foundationOverrideSummary={syncedFoundationOverride?.detailingSummary}
                      />
                    </React.Suspense>
                  )}
                </div>

                {/* Footer and print actions */}
                <div className="flex justify-between items-center pt-3 border-t border-[#D1D1D1]">
                  <div className="flex items-center gap-1.5 text-slate-500 text-[10px]">
                    <Sparkles className="w-4 h-4 text-[#004A99]" />
                    <span>Generated natively in conformity with IS 456, IS 800 &amp; IS 1893 guidelines.</span>
                  </div>
                  <div className="flex gap-2">
                    <button
                      onClick={handleExportToExcel}
                      className="px-4 py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-sm text-xs cursor-pointer flex items-center gap-1.5 transition-all shadow-xs"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Export to Excel (.xlsx)
                    </button>

                    <button
                      onClick={() => setShowDesignReport(false)}
                      className="px-4 py-1.5 bg-slate-100 hover:bg-slate-200 border border-slate-300 font-bold rounded-sm text-xs cursor-pointer text-slate-700"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </div>
          );
        })()}

        {/* 4b. STRUCTURE GENERATOR WIZARD MODAL */}
        {showWizard && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-lg flex flex-col max-h-[90vh]">
              {/* Header */}
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-4 bg-[#004A99] text-white select-none">
                <div className="flex items-center gap-2">
                  <span className="text-lg">🏢</span>
                  <h3 className="font-bold text-sm uppercase tracking-wider">
                    Structure Generator Wizard
                  </h3>
                </div>
                <button
                  onClick={() => setShowWizard(false)}
                  className="text-white hover:text-slate-200 font-bold text-sm bg-white/10 px-2.5 py-1 rounded cursor-pointer"
                >
                  ✕
                </button>
              </div>

              {/* Body */}
              <div className="p-4 overflow-auto space-y-4 text-xs">
                <p className="text-slate-600 leading-normal">
                  Select a template type to generate a complete structural analysis model. The wizard will automatically create joints, members, section assignments, load combinations, and apply gravity and wind forces.
                </p>

                {/* Structure Type Select */}
                <div className="space-y-1.5">
                  <label className="block font-bold text-slate-700 uppercase tracking-wider text-[10px]">
                    Target Structural Type:
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: 'residential', title: 'Concrete Residential', desc: 'Concrete frames with standard live/dead gravity load patterns', icon: '🏢' },
                      { id: 'commercial', title: 'Steel Commercial', desc: 'Steel frames with horizontal beams, vertical columns, bracing, and wind load cases', icon: '🏙️' },
                      { id: 'warehouse', title: 'Industrial Portal', desc: 'Industrial steel columns with pitching roof rafter profiles', icon: '🏭' },
                    ].map((t) => (
                      <button
                        key={t.id}
                        onClick={() => {
                          setWizardType(t.id as any);
                          if (t.id === 'warehouse') {
                            setWizardXSpacings('16');
                            setWizardYSpacings('6.5');
                            setWizardZSpacings('5, 5, 5');
                            setWizardBeamLoad(6.0);
                          } else {
                            setWizardXSpacings('5, 5, 5');
                            setWizardYSpacings('3.2, 3.2, 3.2');
                            setWizardZSpacings('4, 4');
                            setWizardBeamLoad(15.0);
                          }
                        }}
                        className={`flex flex-col items-center p-3 rounded border text-center cursor-pointer transition-all ${
                          wizardType === t.id
                            ? 'bg-[#E8F0FE] border-[#004A99] text-[#004A99] font-bold shadow-sm'
                            : 'bg-[#F9F9F9] border-[#D1D1D1] text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <span className="text-xl mb-1">{t.icon}</span>
                        <span className="font-bold text-[11px] leading-tight block">{t.title}</span>
                        <span className="text-[9px] text-slate-500 font-normal leading-tight mt-1">{t.desc}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Configuration Fields */}
                <div className="grid grid-cols-2 gap-3 bg-[#F9F9F9] p-3 rounded border border-[#D1D1D1]">
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase">
                      X-grid spacing (East-West)
                    </label>
                    <input
                      type="text"
                      value={wizardXSpacings}
                      onChange={(e) => setWizardXSpacings(e.target.value)}
                      placeholder="e.g. 5, 5, 5"
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1.5 text-xs font-semibold focus:outline-none focus:border-[#004A99]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase">
                      Height of stories
                    </label>
                    <input
                      type="text"
                      value={wizardYSpacings}
                      onChange={(e) => setWizardYSpacings(e.target.value)}
                      placeholder="e.g. 3, 3.5, 3"
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1.5 text-xs font-semibold focus:outline-none focus:border-[#004A99]"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[10px] font-bold text-slate-500 uppercase">
                      Z-grid spacing (North-South)
                    </label>
                    <input
                      type="text"
                      value={wizardZSpacings}
                      onChange={(e) => setWizardZSpacings(e.target.value)}
                      placeholder="e.g. 4, 4"
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1.5 text-xs font-semibold focus:outline-none focus:border-[#004A99]"
                    />
                  </div>
                  <div className="space-y-1 col-span-2 grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase">Base Support</label>
                      <select
                        value={wizardSupport}
                        onChange={(e) => setWizardSupport(e.target.value as SupportType)}
                        className="w-full bg-white border border-[#D1D1D1] rounded p-1.5 text-xs font-semibold focus:outline-none focus:border-[#004A99] cursor-pointer"
                      >
                        <option value="Fixed">Fixed Support</option>
                        <option value="Pinned">Pinned Support</option>
                        <option value="RollerX">Roller Support (Vert. Fixed)</option>
                        <option value="RollerY">Roller Support (Horiz. Fixed)</option>
                      </select>
                    </div>

                    <div className="space-y-1">
                      <label className="block text-[10px] font-bold text-slate-500 uppercase">Design Beam Load (kN/m)</label>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        max="100"
                        value={wizardBeamLoad}
                        onChange={(e) => setWizardBeamLoad(Math.max(0, parseFloat(e.target.value) || 0))}
                        className="w-full bg-white border border-[#D1D1D1] rounded p-1.5 text-xs font-semibold focus:outline-none focus:border-[#004A99]"
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Footer */}
              <div className="flex items-center justify-end gap-2 p-4 border-t border-[#D1D1D1] bg-[#F9F9F9]">
                <button
                  onClick={() => setShowWizard(false)}
                  className="px-4 py-2 text-xs font-semibold bg-white border border-[#D1D1D1] hover:bg-slate-50 rounded text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  onClick={handleGenerateWizardStructure}
                  className="px-5 py-2 text-xs font-bold bg-[#004A99] hover:bg-[#003B7A] text-white rounded cursor-pointer shadow-sm uppercase tracking-wider"
                >
                  🔨 Generate Structure
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE MATERIAL PROPERTIES MODAL --- */}
        {showMaterialsModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 font-sans">
                  🧱 Material Properties (IS 800 / IS 456)
                </span>
                <button onClick={() => setShowMaterialsModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-slate-500 leading-normal font-sans">
                  Define concrete grades (IS 456) and structural steel grades (IS 800) with their yield strengths (fy, fck) and density.
                </p>
                <div className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] font-bold text-[10px] text-slate-500 uppercase">
                      <tr>
                        <th className="p-2">Material ID</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Type</th>
                        <th className="p-2 text-right">Unit Weight (kN/m³)</th>
                        <th className="p-2 text-right">Strength (MPa)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {materials.map(m => (
                        <tr key={m.id} className="border-b border-[#E5E5E5] font-mono hover:bg-[#F9F9F9]">
                          <td className="p-2 font-bold text-[#004A99]">{m.id}</td>
                          <td className="p-2 font-bold">{m.name}</td>
                          <td className="p-2">{m.type}</td>
                          <td className="p-2 text-right">{m.unitWeight.toFixed(1)}</td>
                          <td className="p-2 text-right font-bold">{m.f_yield_or_c} MPa</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="bg-[#F9F9F9] border border-[#D1D1D1] p-3 rounded-sm space-y-2 font-sans">
                  <div className="font-bold text-[10px] text-[#004A99] uppercase">Add Standard Grade or Custom Material:</div>
                  <div className="flex flex-wrap gap-1">
                    {STEEL_MATERIAL_PRESETS.slice(0, 5).map((preset, i) => (
                      <button
                        key={`st-${i}`}
                        type="button"
                        onClick={() => {
                          if (!materials.some((m) => m.name === preset.name)) {
                            handleAddMaterial({ ...preset, id: `M_${Date.now().toString(36).slice(-3)}_S${i}` });
                          }
                        }}
                        className="px-1.5 py-0.5 bg-white hover:bg-sky-50 border border-sky-200 text-sky-900 rounded text-[9px] font-bold cursor-pointer"
                      >
                        + {preset.name.split(' ')[0]} {preset.name.split(' ')[1]} ({preset.f_yield_or_c}MPa)
                      </button>
                    ))}
                    {CONCRETE_MATERIAL_PRESETS.slice(0, 3).map((preset, i) => (
                      <button
                        key={`rc-${i}`}
                        type="button"
                        onClick={() => {
                          if (!materials.some((m) => m.name === preset.name)) {
                            handleAddMaterial({ ...preset, id: `M_${Date.now().toString(36).slice(-3)}_C${i}` });
                          }
                        }}
                        className="px-1.5 py-0.5 bg-white hover:bg-slate-100 border border-slate-300 text-slate-800 rounded text-[9px] font-bold cursor-pointer"
                      >
                        + {preset.name.split(' ')[0]} ({preset.f_yield_or_c}MPa)
                      </button>
                    ))}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!newMatName.trim()) return;
                      const fy = parseFloat(newMatFy) || 250;
                      const fu =
                        newMatType === 'Steel'
                          ? fy >= 450 ? 590 : fy >= 410 ? 540 : fy >= 350 ? 490 : fy >= 300 ? 440 : 410
                          : fy;
                      const E = parseFloat(newMatE) || (newMatType === 'Steel' ? 200 : 25);
                      handleAddMaterial({
                        id: `M_${Date.now().toString(36).slice(-4)}`,
                        name: newMatName.trim(),
                        type: newMatType,
                        E,
                        unitWeight: newMatType === 'Steel' ? 78.5 : 25.0,
                        f_yield_or_c: fy,
                        fu: newMatType === 'Steel' ? fu : undefined,
                      });
                    }}
                    className="grid grid-cols-5 gap-1.5 pt-1"
                  >
                    <input
                      type="text"
                      placeholder="Name"
                      value={newMatName}
                      onChange={(e) => setNewMatName(e.target.value)}
                      className="col-span-2 bg-white border border-[#D1D1D1] rounded px-1.5 py-1 text-[10px]"
                    />
                    <select
                      value={newMatType}
                      onChange={(e: any) => {
                        const t = e.target.value;
                        setNewMatType(t);
                        setNewMatE(t === 'Steel' ? '200' : '25');
                      }}
                      className="bg-white border border-[#D1D1D1] rounded px-1 py-1 text-[10px]"
                    >
                      <option value="Steel">Steel</option>
                      <option value="Concrete">Concrete</option>
                    </select>
                    <input
                      type="number"
                      placeholder="Fy/fck"
                      value={newMatFy}
                      onChange={(e) => setNewMatFy(e.target.value)}
                      className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 text-[10px] font-mono"
                    />
                    <button
                      type="submit"
                      className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-[10px] cursor-pointer"
                    >
                      + Add
                    </button>
                  </form>
                </div>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowMaterialsModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer font-sans">
                  Close Properties
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE SECTIONS MODAL --- */}
        {showSectionsModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-lg max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 font-sans">
                  📐 Section Profiles Manager
                </span>
                <button onClick={() => setShowSectionsModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-slate-500 leading-normal font-sans">
                  View and verify member profiles assigned to beams, columns, and diagonal braces.
                </p>
                <div className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] font-bold text-[10px] text-slate-500 uppercase">
                      <tr>
                        <th className="p-2">Section ID</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Shape</th>
                        <th className="p-2 text-right">Dimensions (mm)</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sections.map(s => (
                        <tr key={s.id} className="border-b border-[#E5E5E5] font-mono hover:bg-[#F9F9F9]">
                          <td className="p-2 font-bold text-[#004A99]">{s.id}</td>
                          <td className="p-2 font-bold">{s.name}</td>
                          <td className="p-2">{s.shape}</td>
                          <td className="p-2 text-right font-bold">
                            {s.shape === 'Circular' || s.shape === 'HollowCirc'
                              ? `Ø ${Math.round(s.depth * 1000)}${s.wallThickness ? `×${(s.wallThickness * 1000).toFixed(1)}` : ''}`
                              : `${Math.round(s.width * 1000)}×${Math.round(s.depth * 1000)}${s.wallThickness ? `×${(s.wallThickness * 1000).toFixed(1)}` : ''}`} mm
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <div className="bg-sky-50/70 border border-sky-200 p-2.5 rounded-sm space-y-1.5 font-sans">
                  <div className="font-bold text-[10px] text-[#004A99] uppercase">Quick Import Standard Steel Catalog Section:</div>
                  <div className="flex flex-wrap gap-1 max-h-24 overflow-y-auto">
                    {STEEL_CATALOG.slice(0, 14).map((entry) => {
                      const already = sections.some(
                        (s) => s.name === entry.designation || s.name === `${entry.designation} (${entry.catalogSource})`
                      );
                      return (
                        <button
                          key={entry.designation}
                          type="button"
                          disabled={already}
                          onClick={() => {
                            const mat = materials.find((m) => m.type === 'Steel') || materials[0];
                            if (mat && !already) handleAddSection(catalogEntryToSection(entry, mat.id, `S_IMP_${Date.now().toString(36).slice(-4)}_${sections.length + 1}`));
                          }}
                          className={`px-1.5 py-0.5 rounded text-[9px] font-bold border ${already ? 'bg-slate-100 text-slate-400 border-slate-200' : 'bg-white text-sky-900 border-sky-300 hover:bg-sky-100 cursor-pointer'}`}
                        >
                          {already ? '✓ ' : '+ '}{entry.designation}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowSectionsModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer font-sans">
                  Close Properties
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE STORY ELEVATIONS, GRID & DIAPHRAGM MODAL --- */}
        {showStoriesModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider">🏢 Story Elevations, Grid &amp; Diaphragms</span>
                <button onClick={() => setShowStoriesModal(false)} className="text-white hover:text-slate-200 font-bold text-sm cursor-pointer">✕</button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">X Spacing (m)</label>
                    <input type="number" step="0.5" value={gridSettings.xSpacing} onChange={(e) => setGridSettings({ ...gridSettings, xSpacing: Math.max(0.5, parseFloat(e.target.value) || 3), customXCoords: undefined })} className="w-full border border-[#C5C5C5] rounded px-2 py-1 font-mono" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Z Spacing (m)</label>
                    <input type="number" step="0.5" value={gridSettings.zSpacing ?? gridSettings.xSpacing} onChange={(e) => setGridSettings({ ...gridSettings, zSpacing: Math.max(0.5, parseFloat(e.target.value) || 3), customZCoords: undefined })} className="w-full border border-[#C5C5C5] rounded px-2 py-1 font-mono" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Story Ht Y (m)</label>
                    <input type="number" step="0.2" value={gridSettings.ySpacing} onChange={(e) => setGridSettings({ ...gridSettings, ySpacing: Math.max(0.5, parseFloat(e.target.value) || 3), customYCoords: undefined })} className="w-full border border-[#C5C5C5] rounded px-2 py-1 font-mono" />
                  </div>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">X Grid Lines</label>
                    <input type="number" min="2" value={gridSettings.xLines} onChange={(e) => setGridSettings({ ...gridSettings, xLines: Math.max(2, parseInt(e.target.value) || 2), customXCoords: undefined })} className="w-full border border-[#C5C5C5] rounded px-2 py-1 font-mono" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Z Grid Lines</label>
                    <input type="number" min="2" value={gridSettings.zLines ?? gridSettings.xLines} onChange={(e) => setGridSettings({ ...gridSettings, zLines: Math.max(2, parseInt(e.target.value) || 2), customZCoords: undefined })} className="w-full border border-[#C5C5C5] rounded px-2 py-1 font-mono" />
                  </div>
                  <div>
                    <label className="text-[10px] font-bold text-slate-600 block">Story Levels</label>
                    <input type="number" min="2" value={gridSettings.yLines} onChange={(e) => setGridSettings({ ...gridSettings, yLines: Math.max(2, parseInt(e.target.value) || 2), customYCoords: undefined })} className="w-full border border-[#C5C5C5] rounded px-2 py-1 font-mono" />
                  </div>
                </div>
                <label className="flex items-start gap-2 bg-indigo-50 border border-indigo-200 rounded p-2.5 cursor-pointer">
                  <input type="checkbox" checked={Boolean(gridSettings.rigidDiaphragm)} onChange={(e) => setGridSettings({ ...gridSettings, rigidDiaphragm: e.target.checked })} className="mt-0.5" />
                  <span className="text-[10.5px] leading-snug text-slate-700">
                    <strong className="text-indigo-900 block">Enable Rigid Floor Diaphragm Constraint (IS 1893)</strong>
                    Couples lateral ΔX, ΔZ and floor torsion θY across all nodes on each story level using master-slave rigid transformation.
                  </span>
                </label>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowStoriesModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer">Apply &amp; Close</button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE LOAD CASE PATTERNS MODAL --- */}
        {showLoadsModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5 font-sans">
                  ⚖️ Load Patterns & Cases
                </span>
                <button onClick={() => setShowLoadsModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-slate-500 leading-normal font-sans">
                  Configure structural loading cases and their automatic self-weight multipliers.
                </p>
                <div className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                  <table className="w-full text-left">
                    <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] font-bold text-[10px] text-slate-500 uppercase">
                      <tr>
                        <th className="p-2">Case ID</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Type</th>
                        <th className="p-2 text-right">Self Weight Mult.</th>
                      </tr>
                    </thead>
                    <tbody>
                      {loadCases.map(lc => (
                        <tr key={lc.id} className="border-b border-[#E5E5E5] font-mono hover:bg-[#F9F9F9]">
                          <td className="p-2 font-bold text-[#004A99]">{lc.id}</td>
                          <td className="p-2 font-bold">{lc.name}</td>
                          <td className="p-2">{lc.type}</td>
                          <td className="p-2 text-right font-bold">{lc.selfWeightMultiplier.toFixed(1)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!modalLcName.trim()) return;
                    const newId = `LC_${Date.now().toString(36).slice(-4)}`;
                    handleAddLoadCase({
                      id: newId,
                      name: modalLcName.trim(),
                      type: modalLcType,
                      selfWeightMultiplier: parseFloat(modalLcSw) || 0,
                    });
                    setModalLcName('');
                  }}
                  className="grid grid-cols-5 gap-1.5 pt-1 font-sans"
                >
                  <input type="text" placeholder="Case Name" value={modalLcName} onChange={(e) => setModalLcName(e.target.value)} className="col-span-2 bg-white border border-[#D1D1D1] rounded px-1.5 py-1 text-[10px]" />
                  <select value={modalLcType} onChange={(e: any) => setModalLcType(e.target.value)} className="bg-white border border-[#D1D1D1] rounded px-1 py-1 text-[10px]">
                    <option value="Dead">Dead</option>
                    <option value="Live">Live</option>
                    <option value="Wind">Wind</option>
                    <option value="Quake">Quake</option>
                  </select>
                  <input type="number" step="0.1" value={modalLcSw} onChange={(e) => setModalLcSw(e.target.value)} className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 text-[10px] font-mono" title="Self-weight multiplier" />
                  <button type="submit" className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded text-[10px] cursor-pointer">+ Add</button>
                </form>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowLoadsModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer font-sans">
                  Close Properties
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE LOAD COMBINATIONS MODAL --- */}
        {showCombosModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-lg max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  🔗 Load Combinations (IS 800 & IS 456 Limit States)
                </span>
                <button onClick={() => setShowCombosModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-3 text-xs">
                <p className="text-slate-500 leading-normal">
                  View structural ultimate and serviceability design combinations based on Indian Standard partial safety factors.
                </p>
                <div className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] font-bold text-[10px] text-slate-500 uppercase">
                      <tr>
                        <th className="p-2">Combo ID</th>
                        <th className="p-2">Name</th>
                        <th className="p-2">Equation Type</th>
                        <th className="p-2">Factors Definition</th>
                      </tr>
                    </thead>
                    <tbody>
                      {combinations.map(c => {
                        const factorsMap = c.factors as Record<string, number>;
                        const isSLS = Boolean(c.isServiceability) || c.name.toLowerCase().includes('service') || Object.values(factorsMap).every(f => Math.abs(f) <= 1.0);
                        const factorTerms = Object.entries(factorsMap)
                          .filter(([, factor]) => Math.abs(factor) > 1e-6)
                          .map(([lcId, factor]) => {
                            const caseName = loadCases.find(lc => lc.id === lcId)?.name.split(' ')[0] || lcId;
                            return `${factor}×${caseName}`;
                          });
                        return (
                          <tr key={c.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9]">
                            <td className="p-2 font-bold text-[#004A99]">{c.id}</td>
                            <td className="p-2 font-bold text-slate-800">{c.name}</td>
                            <td className="p-2 text-[10px]">{isSLS ? 'SLS (Service)' : 'ULS (Strength)'}</td>
                            <td className="p-2 text-slate-600 font-bold text-[10px] leading-snug">
                              {factorTerms.join(' + ')}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
              <div className="flex justify-between items-center p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={handleAutoGenerateCombos} className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold px-3 py-1.5 rounded-sm cursor-pointer">
                  ⚡ Auto-Generate IS 800/456 Combos
                </button>
                <button onClick={() => setShowCombosModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer">
                  Close Properties
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE INDIAN WIND PARAMETERS (IS 875:3) MODAL --- */}
        {showWindModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  💨 IS 875 Part 3: 2015 Wind Loading Parameters
                </span>
                <button onClick={() => setShowWindModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-4 text-xs">
                <p className="text-slate-500 leading-normal">
                  Configure Indian Standard wind load parameters. Basic wind speed (Vb) is selected according to location. Design speed Vz = Vb * k1 * k2 * k3 * k4.
                </p>

                <div className="grid grid-cols-2 gap-3 bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Basic wind speed Vb (m/s)</label>
                    <select
                      value={windVb}
                      onChange={(e) => setWindVb(parseInt(e.target.value) || 39)}
                      className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-bold text-[#004A99] focus:outline-none"
                    >
                      <option value="33">Bengaluru (33 m/s)</option>
                      <option value="39">Hyderabad (39 m/s)</option>
                      <option value="44">Mumbai (44 m/s)</option>
                      <option value="47">New Delhi (47 m/s)</option>
                      <option value="50">Kolkata / Chennai (50 m/s)</option>
                      <option value="55">Gale Coast (55 m/s)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Risk Coefficient (k1)</label>
                    <input
                      type="number"
                      step="0.01"
                      value={windK1}
                      onChange={(e) => setWindK1(parseFloat(e.target.value) || 1.0)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>

                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-1">
                      <label className="block text-[9px] font-bold text-slate-500 uppercase">Terrain/Height (k2)</label>
                      <label className="flex items-center gap-1 text-[9px] font-bold text-[#004A99] cursor-pointer">
                        <input
                          type="checkbox"
                          checked={windAutoK2}
                          onChange={(e) => setWindAutoK2(e.target.checked)}
                        />
                        Auto Table 2
                      </label>
                    </div>
                    <input
                      type="number"
                      step="0.01"
                      disabled={windAutoK2}
                      value={windK2}
                      onChange={(e) => setWindK2(parseFloat(e.target.value) || 1.0)}
                      className={`w-full border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold ${windAutoK2 ? 'bg-slate-100 text-slate-400 cursor-not-allowed' : 'bg-white text-slate-800'}`}
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Topography (k3)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={windK3}
                      onChange={(e) => setWindK3(parseFloat(e.target.value) || 1.0)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Importance factor (k4)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={windK4}
                      onChange={(e) => setWindK4(parseFloat(e.target.value) || 1.0)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Force Coefficient (Cf)</label>
                    <input
                      type="number"
                      step="0.1"
                      value={windCf}
                      onChange={(e) => setWindCf(parseFloat(e.target.value) || 1.2)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>

                  <div className="space-y-1 col-span-2">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Wind Attack Direction</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setWindDirection('X')} className={`py-1 rounded border text-[10px] font-bold cursor-pointer ${windDirection === 'X' ? 'bg-[#004A99] text-white border-[#004A99]' : 'bg-white text-slate-700 border-[#D1D1D1]'}`}>+X Axis (LC3)</button>
                      <button type="button" onClick={() => setWindDirection('Z')} className={`py-1 rounded border text-[10px] font-bold cursor-pointer ${windDirection === 'Z' ? 'bg-[#004A99] text-white border-[#004A99]' : 'bg-white text-slate-700 border-[#D1D1D1]'}`}>+Z Axis (LC_WLZ)</button>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => { handleGenerateWindLoads(windDirection); setShowWindModal(false); }}
                  className="w-full py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded shadow-sm text-center uppercase tracking-wider cursor-pointer"
                >
                  ⚡ Apply &amp; Auto-Generate +{windDirection} Wind Loads
                </button>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowWindModal(false)} className="bg-slate-700 text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-slate-800 cursor-pointer">
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DEFINE INDIAN SEISMIC PARAMETERS (IS 1893) MODAL --- */}
        {showSeismicModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-md max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  🫨 IS 1893 Part 1: 2016 Seismic Loading Parameters
                </span>
                <button onClick={() => setShowSeismicModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-4 text-xs">
                <p className="text-slate-500 leading-normal font-sans">
                  Configure Indian Standard seismic parameters. Base shear coefficient is computed as Ah = (Z/2) * (I/R) * (Sa/g), where lateral forces are distributed based on joint masses.
                </p>

                <div className="grid grid-cols-2 gap-3 bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Seismic Zone Factor (Z)</label>
                    <select
                      value={seismicZone}
                      onChange={(e) => setSeismicZone(e.target.value as any)}
                      className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="II">Zone II (Z = 0.10) - Bengaluru</option>
                      <option value="III">Zone III (Z = 0.16) - Mumbai/Kolkata</option>
                      <option value="IV">Zone IV (Z = 0.24) - Delhi/Patna</option>
                      <option value="V">Zone V (Z = 0.36) - Srinagar/Guwahati</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Importance Factor (I)</label>
                    <select
                      value={seismicI}
                      onChange={(e) => setSeismicI(parseFloat(e.target.value) || 1.2)}
                      className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="1.0">Residential (I = 1.0)</option>
                      <option value="1.2">Commercial / Office (I = 1.2)</option>
                      <option value="1.5">Critical Infrastructure (I = 1.5)</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Response Reduction (R)</label>
                    <select
                      value={seismicR}
                      onChange={(e) => setSeismicR(parseFloat(e.target.value) || 5.0)}
                      className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="5.0">SMRF (R = 5.0) - Special RC Frame</option>
                      <option value="3.0">OMRF (R = 3.0) - Ordinary RC Frame</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Foundation Soil Type</label>
                    <select
                      value={seismicSoil}
                      onChange={(e) => setSeismicSoil(e.target.value as any)}
                      className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-bold text-slate-800 focus:outline-none"
                    >
                      <option value="I">Type I - Rock / Hard Soil</option>
                      <option value="II">Type II - Medium Soil</option>
                      <option value="III">Type III - Soft Soil</option>
                    </select>
                  </div>

                  <div className="space-y-1 col-span-2">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Seismic Excitation Axis</label>
                    <div className="grid grid-cols-2 gap-2">
                      <button type="button" onClick={() => setSeismicDirection('X')} className={`py-1 rounded border text-[10px] font-bold cursor-pointer ${seismicDirection === 'X' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-700 border-[#D1D1D1]'}`}>+X Axis (EQX / LC4)</button>
                      <button type="button" onClick={() => setSeismicDirection('Z')} className={`py-1 rounded border text-[10px] font-bold cursor-pointer ${seismicDirection === 'Z' ? 'bg-amber-600 text-white border-amber-600' : 'bg-white text-slate-700 border-[#D1D1D1]'}`}>+Z Axis (EQZ / LC_EQZ)</button>
                    </div>
                  </div>
                </div>

                <button
                  onClick={() => { handleGenerateSeismicLoads(seismicDirection); setShowSeismicModal(false); }}
                  className="w-full py-2 bg-amber-600 hover:bg-amber-700 text-white font-bold rounded shadow-sm text-center uppercase tracking-wider cursor-pointer"
                >
                  ⚡ Apply &amp; Auto-Generate +{seismicDirection} Base Shear (IS 1893)
                </button>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowSeismicModal(false)} className="bg-slate-700 text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-slate-800 cursor-pointer">
                  Close
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- REPLICATE ARRAY TOOL MODAL --- */}
        {showReplicateModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  🔄 ETABS Replicate / Array Tool
                </span>
                <button onClick={() => setShowReplicateModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-4 text-xs font-sans">
                <p className="text-slate-500 leading-normal">
                  Copy selected nodes or member frames linearly by specifying structural offsets (dx, dy, dz) and the number of repetitions.
                </p>

                <div className="grid grid-cols-4 gap-2 bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Delta X (dx m)</label>
                    <input
                      type="text"
                      value={repDx}
                      onChange={(e) => setRepDx(e.target.value)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Delta Y (dy m)</label>
                    <input
                      type="text"
                      value={repDy}
                      onChange={(e) => setRepDy(e.target.value)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Delta Z (dz m)</label>
                    <input
                      type="text"
                      value={repDz}
                      onChange={(e) => setRepDz(e.target.value)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-slate-800"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Copies</label>
                    <input
                      type="number"
                      min="1"
                      max="10"
                      value={repNum}
                      onChange={(e) => setRepNum(Math.max(1, parseInt(e.target.value) || 1))}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold text-[#004A99]"
                    />
                  </div>
                </div>

                <button
                  onClick={handleReplicate}
                  className="w-full py-2 bg-[#004A99] hover:bg-[#003B7A] text-white font-bold rounded shadow-sm text-center uppercase tracking-wider cursor-pointer text-xs"
                >
                  ➕ Replicate Selection
                </button>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1]">
                <button onClick={() => setShowReplicateModal(false)} className="bg-slate-700 text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-slate-800 cursor-pointer">
                  Cancel
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- SOLVER ENGINE CONFIG MODAL --- */}
        {showSolverModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  ⚙️ Direct Stiffness (DSM) & P-Delta Settings
                </span>
                <button onClick={() => setShowSolverModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-4 text-xs">
                <p className="text-slate-500 leading-normal">
                  Configure the linear static Direct Stiffness Method ([K]&#123;&#916;&#125; = &#123;F&#125;) solver tolerance and enable Second-Order geometric stiffness P-Delta checks.
                </p>

                <div className="bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1] space-y-3">
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700">Include Second-Order P-Delta effects</label>
                    <input
                      type="checkbox"
                      checked={solverPDelta}
                      onChange={(e) => setSolverPDelta(e.target.checked)}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <label className="font-bold text-slate-700">
                      Cracked Stiffness (IS 1893 Cl. 6.4.3.1 / IS 16700)
                      <span className="block text-[9px] font-normal text-slate-500">0.35 Ig beams · 0.70 Ig columns/braces</span>
                    </label>
                    <input
                      type="checkbox"
                      checked={solverCrackedStiffness}
                      onChange={(e) => setSolverCrackedStiffness(e.target.checked)}
                      className="w-4 h-4 cursor-pointer"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Newton Raphson Convergence Tolerance</label>
                    <input
                      type="number"
                      value={solverTol}
                      step="1e-6"
                      onChange={(e) => setSolverTol(parseFloat(e.target.value) || 1e-5)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1.5 font-mono text-xs font-bold"
                    />
                  </div>
                </div>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1] gap-2">
                <button onClick={() => setShowSolverModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-5 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer">
                  Save Solver Options
                </button>
              </div>
            </div>
          </div>
        )}

        {/* --- DESIGN SAFETY FACTORS MODAL --- */}
        {showDesignPrefsModal && (
          <div className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center z-50 p-4">
            <div className="bg-white rounded-sm border border-[#999999] shadow-2xl w-full max-w-sm max-h-[90dvh] overflow-y-auto flex flex-col text-slate-800 font-sans">
              <div className="flex items-center justify-between border-b border-[#D1D1D1] p-3 bg-[#004A99] text-white">
                <span className="font-bold text-xs uppercase tracking-wider flex items-center gap-1.5">
                  ⚖️ Design Preferences & Partial Safety Factors
                </span>
                <button onClick={() => setShowDesignPrefsModal(false)} className="text-white hover:text-slate-200 font-bold text-sm">✕</button>
              </div>
              <div className="p-4 space-y-4 text-xs font-sans">
                <p className="text-slate-500 leading-normal font-sans">
                  Customize the safety limit factors defined by IS 800 (Table 4) and IS 456 (Clause 38.1).
                </p>

                <div className="grid grid-cols-2 gap-3 bg-[#F9F9F9] p-3 rounded-sm border border-[#D1D1D1]">
                  <div className="space-y-1 col-span-2">
                    <div className="font-bold text-[#004A99] uppercase text-[9px] border-b border-[#D1D1D1] pb-1">Steel (IS 800:2007) Factors</div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Yield / Buckling (γ_m0)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={steelGammaM0}
                      onChange={(e) => setSteelGammaM0(parseFloat(e.target.value) || 1.10)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Ultimate Rupture (γ_m1)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={steelGammaM1}
                      onChange={(e) => setSteelGammaM1(parseFloat(e.target.value) || 1.25)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold"
                    />
                  </div>

                  <div className="space-y-1 col-span-2 pt-2">
                    <div className="font-bold text-[#004A99] uppercase text-[9px] border-b border-[#D1D1D1] pb-1">Concrete (IS 456:2000) Factors</div>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Concrete Material (gamma c)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={concreteGammaC}
                      onChange={(e) => setConcreteGammaC(parseFloat(e.target.value) || 1.50)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[9px] font-bold text-slate-500 uppercase">Steel Rebar Material (gamma s)</label>
                    <input
                      type="number"
                      step="0.05"
                      value={concreteGammaS}
                      onChange={(e) => setConcreteGammaS(parseFloat(e.target.value) || 1.15)}
                      className="w-full bg-white border border-[#D1D1D1] rounded p-1 font-mono text-center font-bold"
                    />
                  </div>
                </div>
              </div>
              <div className="flex justify-end p-3 bg-[#F9F9F9] border-t border-[#D1D1D1] gap-2">
                <button onClick={() => setShowDesignPrefsModal(false)} className="bg-[#004A99] text-white text-xs font-bold px-4 py-1.5 rounded-sm hover:bg-[#003B7A] cursor-pointer">
                  Save Preferences
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* 5. CAD DESKTOP BOTTOM STATUS BAR */}
      <footer id="desktop-status-bar" className="min-h-6 py-0.5 bg-[#FFFFFF] border-t border-[#D1D1D1] flex flex-wrap items-center justify-between gap-x-3 gap-y-0.5 px-3 text-[10px] text-slate-500 font-medium select-none flex-shrink-0">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
          <span className="flex items-center gap-1 text-[#004A99] font-bold">
            <span className="w-1.5 h-1.5 rounded-full bg-green-500"></span>
            Ready
          </span>
          <span className="hidden md:inline">Grid Settings: {gridSettings.xSpacing}m x {gridSettings.ySpacing}m ({gridSettings.xLines}x{gridSettings.yLines} Nodes)</span>
          <span>Active Load Case: <strong className="text-slate-700">{loadCases.find(lc => lc.id === activeLoadCaseId)?.name}</strong></span>
          {results.isAnalyzed && (
            <span className="text-emerald-700 font-bold bg-emerald-50 px-2 py-0.2 border border-emerald-300 rounded-sm">
              ✔ STATE SOLVED
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-slate-500">
          <span className="hidden lg:inline">Osnap: END, MID, GRID</span>
          <span className="bg-[#EAEAEA] text-slate-700 px-1.5 py-0.2 border border-[#C5C5C5]">
            {viewpoint === '3D' || joints.some((j) => Math.abs(j.z || 0) > 0.01)
              ? `3D Space Frame${viewpoint !== '3D' ? ` (${viewpoint} View)` : ''}`
              : `2D-${analysisPlane} Plane`}
          </span>
          {results.pDeltaActive && (
            <span className="bg-amber-50 text-amber-800 font-bold px-1.5 py-0.2 border border-amber-300">
              P-Δ Active ({results.pDeltaIterations ?? 1} iter)
            </span>
          )}
          <span className="bg-[#EAEAEA] text-slate-700 px-1.5 py-0.2 border border-[#C5C5C5]">METRIC</span>
        </div>
      </footer>
    </div>
  );
}
