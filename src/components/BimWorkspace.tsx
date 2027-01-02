import React, { useEffect, useMemo, useRef, useState } from 'react';
import type * as THREE from 'three';
import {
  AlertTriangle,
  ArrowLeftRight,
  Box,
  Camera,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Cpu,
  Download,
  Eye,
  EyeOff,
  FileCode2,
  FileSpreadsheet,
  GitCompare,
  Layers,
  LayoutGrid,
  Maximize2,
  PanelLeftClose,
  PanelRightClose,
  Pause,
  Play,
  Plus,
  Printer,
  Redo2,
  Ruler,
  Save,
  Scissors,
  Search,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  Undo2,
  Upload,
} from 'lucide-react';
import type {
  AnalysisResults,
  Frame,
  GridSettings,
  Joint,
  LoadCase,
  LoadCombination,
  Material,
  Section,
  Slab,
} from '../types';
import type { FoundationReport } from '../lib/foundationEngine';
import {
  BIM_LOD_LEVELS,
  CONSTRUCTION_PHASES,
  type BimArchElement,
  type BimCategory,
  type BimClash,
  type BimColorMode,
  type BimElement,
  type BimIssue,
  type BimLodLevel,
  type BimMeasurePoint,
  type BimRevisionSnapshot,
  type BimSectionCut,
  type BimValidationResult,
  type BimValidationRule,
  type BimViewPreset,
  type ConstructionPhase,
  type Vec3,
} from '../bim/types';
import type { BBSRecord } from '../lib/projectReportEngine';
import { buildBimBoqReport, exportBimBoqCsv } from '../bim/bimBoqEngine';
import { buildBimModel, generateIfcGlobalId } from '../bim/modelBuilder';
import {
  exportIdsXml,
  exportToCobieCsv,
  exportToSamJson,
  importFromIFCX,
  importIssuesFromBcfJson,
} from '../bim/ifcEngine';
import {
  buildClashMatrix,
  createIssueFromClash,
  DEFAULT_IDS_RULES,
  detectClashes,
  diffBimModels,
  exportIssuesToBcfJson,
  runIdsValidation,
  takeRevisionSnapshot,
} from '../bim/clashAndValidator';
import {
  bimAssemblyToSlabSection,
  bimMaterialToStructuralMaterial,
  computeAssemblyProps,
  syncMaterialsFromStructural,
  type BimCompositeAssembly,
  type BimLibraryMaterial,
  type BimMaterialCategory,
} from '../bim/materialsAndTypes';
import {
  applyTypologyToExistingModel,
  buildSampleBimScript,
  detectBuildingProfile,
  generateParametricBuilding,
  runBimScriptCommands,
  SAMPLE_BIM_SCRIPT,
  VERTICAL_BUILDING_PRESETS,
  type BuildingCategoryTag,
  type ParametricPresetId,
  type VerticalBuildingPresetMeta,
} from '../bim/parametricBuilder';
import { generateBimSheet, generateSheetPackHtml, type DrawingSheetKind } from '../bim/drawingGenerator';
import { downloadBlob, exportObjectToGlbOrGltf, exportObjectToObj } from '../bim/exporters3d';
import {
  connectRustWasmAdapter,
  createBuiltinAdapter,
  createExternalViewerAdapter,
  type BimComputeAdapter,
} from '../bim/wasmBridge';
import BimViewport3D, { type BimFocusRequest } from './BimViewport3D';

type StudioMode = '3d' | 'materials' | 'sheets' | 'schedules' | 'parametric';

interface BimWorkspaceProps {
  joints: Joint[];
  frames: Frame[];
  slabs: Slab[];
  materials: Material[];
  sections: Section[];
  loadCases: LoadCase[];
  combinations: LoadCombination[];
  results: AnalysisResults;
  gridSettings: GridSettings;
  fdnReport: FoundationReport | null;
  footingDepthMm: number;
  footingConcreteGrade?: number;
  archElements: BimArchElement[];
  setArchElements: React.Dispatch<React.SetStateAction<BimArchElement[]>>;
  importedElements: BimElement[];
  setImportedElements: React.Dispatch<React.SetStateAction<BimElement[]>>;
  issues: BimIssue[];
  setIssues: React.Dispatch<React.SetStateAction<BimIssue[]>>;
  bimMaterials: BimLibraryMaterial[];
  setBimMaterials: React.Dispatch<React.SetStateAction<BimLibraryMaterial[]>>;
  bimAssemblies: BimCompositeAssembly[];
  setBimAssemblies: React.Dispatch<React.SetStateAction<BimCompositeAssembly[]>>;
  onTransferMaterialToStructural: (mat: Material) => void;
  onTransferSectionToStructural: (sec: Section) => void;
  onTransferStructuralModel: (payload: {
    joints: Joint[];
    frames: Frame[];
    slabs: Slab[];
    gridSettings: GridSettings;
    extraSections: Section[];
  }) => void;
  onJumpToStructuralMember?: (info: { frameId?: string; slabId?: string; jointId?: string }) => void;
  bbsRows?: BBSRecord[];
  rates?: {
    concreteRate?: number;
    rebarRate?: number;
    structuralSteelRate?: number;
  };
  wastage?: {
    concretePct?: number;
    rebarPct?: number;
    steelPct?: number;
  };
}

const ALL_CATEGORIES: Array<{ id: BimCategory; label: string }> = [
  { id: 'IfcColumn', label: 'Columns' },
  { id: 'IfcBeam', label: 'Beams' },
  { id: 'IfcMember', label: 'Braces' },
  { id: 'IfcSlab', label: 'Slabs' },
  { id: 'IfcFooting', label: 'Footings' },
  { id: 'IfcPile', label: 'Piles' },
  { id: 'IfcWall', label: 'Walls' },
  { id: 'IfcCurtainWall', label: 'Curtain Walls' },
  { id: 'IfcRoof', label: 'Roofs' },
  { id: 'IfcStair', label: 'Stairs' },
  { id: 'IfcDoor', label: 'Doors' },
  { id: 'IfcWindow', label: 'Windows' },
  { id: 'IfcDuctSegment', label: 'HVAC Ducts' },
  { id: 'IfcPipeSegment', label: 'Pipes' },
  { id: 'IfcCableCarrierSegment', label: 'Cable Trays' },
  { id: 'IfcAirTerminal', label: 'Diffusers' },
  { id: 'IfcSpace', label: 'Spaces' },
];

function downloadTextFile(content: string, fileName: string, mime = 'text/plain;charset=utf-8') {
  downloadBlob(new Blob([content], { type: mime }), fileName);
}

export default function BimWorkspace({
  joints,
  frames,
  slabs,
  materials,
  sections,
  loadCases,
  combinations,
  results,
  gridSettings,
  fdnReport,
  footingDepthMm,
  footingConcreteGrade,
  archElements,
  setArchElements,
  importedElements,
  setImportedElements,
  issues,
  setIssues,
  bimMaterials,
  setBimMaterials,
  bimAssemblies,
  setBimAssemblies,
  onTransferMaterialToStructural,
  onTransferSectionToStructural,
  onTransferStructuralModel,
  onJumpToStructuralMember,
  bbsRows = [],
  rates,
  wastage,
}: BimWorkspaceProps) {
  const [studioMode, setStudioMode] = useState<StudioMode>('3d');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 3200);
  };

  // Editable project metadata & target vertical BIM LOD (100 → 500)
  const [projectName, setProjectName] = useState('Tensora Structural Project');
  const [siteName, setSiteName] = useState('Default Project Site');
  const [buildingName, setBuildingName] = useState('Primary Building');
  const [authorName, setAuthorName] = useState('Tensora Structure BIM Studio');
  const [targetLod, setTargetLod] = useState<BimLodLevel>(350);

  // Undo / Redo stack for architectural & MEP authoring (no nested setState inside updaters)
  const [undoStack, setUndoStack] = useState<BimArchElement[][]>([]);
  const [redoStack, setRedoStack] = useState<BimArchElement[][]>([]);
  const mutateArch = (updater: (prev: BimArchElement[]) => BimArchElement[]) => {
    const next = updater(archElements);
    setUndoStack((u) => [...u.slice(-29), archElements]);
    setRedoStack([]);
    setArchElements(next);
  };
  const handleUndo = () => {
    if (undoStack.length === 0) return;
    const last = undoStack[undoStack.length - 1];
    setUndoStack(undoStack.slice(0, -1));
    setRedoStack((r) => [...r, archElements]);
    setArchElements(last);
    notify('Undo applied.');
  };
  const handleRedo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack(redoStack.slice(0, -1));
    setUndoStack((u) => [...u, archElements]);
    setArchElements(next);
    notify('Redo applied.');
  };

  // Engine adapter
  const [adapter, setAdapter] = useState<BimComputeAdapter>(() => createBuiltinAdapter());
  const [wasmUrlInput, setWasmUrlInput] = useState('');
  const [externalViewerUrlInput, setExternalViewerUrlInput] = useState('');
  const [engineMsg, setEngineMsg] = useState<string | null>(null);
  const externalIframeRef = useRef<HTMLIFrameElement>(null);

  // Unified BIM Model
  const model = useMemo(
    () =>
      buildBimModel({
        joints,
        frames,
        slabs,
        materials,
        sections,
        results,
        gridSettings,
        fdnReport,
        footingDepthMm,
        footingConcreteGrade,
        archElements,
        importedElements,
        bimMaterials,
        assemblies: bimAssemblies,
        projectName,
        siteName,
        buildingName,
        author: authorName,
        targetLod,
        bbsRows,
        rates,
      }),
    [joints, frames, slabs, materials, sections, results, gridSettings, fdnReport, footingDepthMm, footingConcreteGrade, archElements, importedElements, bimMaterials, bimAssemblies, projectName, siteName, buildingName, authorName, targetLod, bbsRows, rates]
  );

  const bimBoq = useMemo(
    () =>
      buildBimBoqReport(
        model,
        bbsRows,
        {
          concreteRate: rates?.concreteRate ?? 6500,
          rebarRate: rates?.rebarRate ?? 70,
          structuralSteelRate: rates?.structuralSteelRate ?? 95,
        },
        wastage
      ),
    [model, bbsRows, rates, wastage]
  );

  // Panel / Viewport state
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [leftTab, setLeftTab] = useState<'tree' | 'author' | 'issues'>('tree');
  const [rightTab, setRightTab] = useState<'props' | 'clashes' | 'ids' | 'exchange'>('props');
  const [selectedElementId, setSelectedElementId] = useState<string | null>(null);
  const [hiddenCategories, setHiddenCategories] = useState<Set<BimCategory>>(() => new Set());
  const [hiddenStoreyIds, setHiddenStoreyIds] = useState<Set<string>>(() => new Set());
  const [manuallyHiddenIds, setManuallyHiddenIds] = useState<Set<string>>(() => new Set());
  const [treeSearch, setTreeSearch] = useState('');
  const [expandedStoreys, setExpandedStoreys] = useState<Record<string, boolean>>({ STOREY_0: true, STOREY_1: true });
  const [colorMode, setColorMode] = useState<BimColorMode>('category');
  const [showEdges, setShowEdges] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [showSpaces, setShowSpaces] = useState(true);
  const [showRebar, setShowRebar] = useState(false);
  const [showConnections, setShowConnections] = useState(true);
  const [showLevels, setShowLevels] = useState(false);
  const [xrayMode, setXrayMode] = useState(false);
  const [showClashMarkers, setShowClashMarkers] = useState(true);
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [projection, setProjection] = useState<'perspective' | 'orthographic'>('perspective');
  const [activeTool, setActiveTool] = useState<'select' | 'measure'>('select');
  const [measurePoints, setMeasurePoints] = useState<BimMeasurePoint[]>([]);
  const [showSectionMenu, setShowSectionMenu] = useState(false);
  const [showSunMenu, setShowSunMenu] = useState(false);
  const [sunEnabled, setSunEnabled] = useState(false);
  const [sunAzimuth, setSunAzimuth] = useState(45);
  const [sunElevation, setSunElevation] = useState(48);
  const [activePhaseMax, setActivePhaseMax] = useState(6);
  const [isPlaying4D, setIsPlaying4D] = useState(false);
  const [sectionCut, setSectionCut] = useState<BimSectionCut>({
    xEnabled: false, xValue: 0.5, xFlip: false,
    yEnabled: false, yValue: 0.5, yFlip: false,
    zEnabled: false, zValue: 0.5, zFlip: false,
  });
  const [presetRequest, setPresetRequest] = useState<{ id: number; preset: BimViewPreset | 'Fit' } | null>({ id: 1, preset: 'Iso' });
  const [focusRequest, setFocusRequest] = useState<BimFocusRequest | null>(null);
  const reqSeqRef = useRef(2);
  const cameraApiRef = useRef<(() => { position: Vec3; target: Vec3 } | null) | null>(null);
  const screenshotApiRef = useRef<(() => string | null) | null>(null);
  const exportModelRef = useRef<THREE.Object3D | null>(null);

  // 4D construction sequencing playback
  useEffect(() => {
    if (!isPlaying4D) return;
    const timer = window.setInterval(() => {
      setActivePhaseMax((p) => {
        if (p >= 6) {
          setIsPlaying4D(false);
          return 6;
        }
        return p + 1;
      });
    }, 1100);
    return () => window.clearInterval(timer);
  }, [isPlaying4D]);

  // Clash / IDS / Revision Diff / File Refs
  const [clashTolMm, setClashTolMm] = useState(25);
  const [clashClearanceMm, setClashClearanceMm] = useState(0);
  const [includeStructJoints, setIncludeStructJoints] = useState(false);
  const [hideApprovedClashes, setHideApprovedClashes] = useState(false);
  const [clashes, setClashes] = useState<BimClash[]>([]);
  const [clashesRan, setClashesRan] = useState(false);
  const [idsRules, setIdsRules] = useState<BimValidationRule[]>(() => DEFAULT_IDS_RULES);
  const [idsResults, setIdsResults] = useState<BimValidationResult[]>([]);
  const [baselineSnapshot, setBaselineSnapshot] = useState<BimRevisionSnapshot | null>(null);
  const [importSummary, setImportSummary] = useState<{ fileName: string; schema: string; entities: number; elements: number; warnings: string[] } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const ifcxInputRef = useRef<HTMLInputElement>(null);
  const bcfInputRef = useRef<HTMLInputElement>(null);
  const projectLoadRef = useRef<HTMLInputElement>(null);
  const matImportRef = useRef<HTMLInputElement>(null);

  // Authoring state
  const [archKind, setArchKind] = useState<BimArchElement['kind']>('wall');
  const [archName, setArchName] = useState('');
  const [archElev, setArchElev] = useState<number>(0);
  const [archAssemblyId, setArchAssemblyId] = useState<string>('ASM_WALL_AAC230');
  const [archX1, setArchX1] = useState('0');
  const [archZ1, setArchZ1] = useState('0');
  const [archX2, setArchX2] = useState('6');
  const [archZ2, setArchZ2] = useState('0');
  const archHeight = '3.2';
  const archThick = '0.23';
  const archFireRating = 'REI 120';
  const archLoadBearing = false;
  const [archHostWallId, setArchHostWallId] = useState('');
  const [archOffset, setArchOffset] = useState('2.0');
  const [archOpWidth, setArchOpWidth] = useState('1.2');
  const [archOpHeight, setArchOpHeight] = useState('2.1');
  const [archSill, setArchSill] = useState('0.9');
  const archOccupancy = 'Office';
  const [archRoofStyle, setArchRoofStyle] = useState<'flat' | 'gable' | 'shed'>('gable');
  const [archRoofPitch, setArchRoofPitch] = useState('1.8');
  const [archRoofOverhang, setArchRoofOverhang] = useState('0.5');
  const [archStairShape, setArchStairShape] = useState<'straight' | 'l-shape' | 'u-shape'>('straight');
  const [archStairWidth, setArchStairWidth] = useState('1.2');
  const [archStairRun, setArchStairRun] = useState('3.6');
  const [archPileDia, setArchPileDia] = useState('0.5');
  const [archPileLen, setArchPileLen] = useState('8.0');
  const [archMepSystem, setArchMepSystem] = useState<NonNullable<BimArchElement['mepSystem']>>('HVAC Supply');
  const [archMepSize, setArchMepSize] = useState('0.45');
  const [archMepElevOff, setArchMepElevOff] = useState('2.7');

  // BCF Issue form
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDesc, setIssueDesc] = useState('');
  const [issuePriority, setIssuePriority] = useState<BimIssue['priority']>('High');
  const [issueType, setIssueType] = useState<BimIssue['type']>('Coordination');
  const [issueAssignee, setIssueAssignee] = useState('Structural Lead');
  const [issueFilter, setIssueFilter] = useState('ALL');
  const [copiedGuid, setCopiedGuid] = useState(false);

  // Materials form
  const [newMatName, setNewMatName] = useState('');
  const [newMatCat, setNewMatCat] = useState<BimMaterialCategory>('Concrete');
  const [newMatDensity, setNewMatDensity] = useState('2500');
  const [newMatStrength, setNewMatStrength] = useState('30');
  const [newMatE, setNewMatE] = useState('27.39');
  const [newMatLambda, setNewMatLambda] = useState('1.65');
  const [newMatCarbon, setNewMatCarbon] = useState('0.14');
  const [newMatCost, setNewMatCost] = useState('7200');
  const [newMatUnit, setNewMatUnit] = useState<'m3' | 'kg' | 'm2'>('m3');
  const [newAsmName, setNewAsmName] = useState('');
  const [newAsmType, setNewAsmType] = useState<'Wall' | 'Slab' | 'Roof'>('Wall');

  // 2D Sheets
  const [sheetKind, setSheetKind] = useState<DrawingSheetKind>('plan');
  const [sheetStoreyId, setSheetStoreyId] = useState<string>('STOREY_0');
  const generatedSheet = useMemo(
    () => (studioMode === 'sheets' ? generateBimSheet(model, sheetKind, sheetStoreyId) : null),
    [studioMode, model, sheetKind, sheetStoreyId]
  );

  // Schedules
  const [scheduleGroupBy, setScheduleGroupBy] = useState<'category' | 'storey' | 'material' | 'elements'>('category');
  const [scheduleSearch, setScheduleSearch] = useState('');

  // Parametric & Scripting
  const [scriptText, setScriptText] = useState<string>(SAMPLE_BIM_SCRIPT);
  const [scriptLogs, setScriptLogs] = useState<string[]>([]);
  const [pBaysX, setPBaysX] = useState('3');
  const [pBaysZ, setPBaysZ] = useState('2');
  const [pStories, setPStories] = useState('3');
  const [pRoofType, setPRoofType] = useState<'flat' | 'gable' | 'shed'>('flat');
  const [pIncludePiles, setPIncludePiles] = useState(false);
  const [pTargetLod, setPTargetLod] = useState<BimLodLevel>(500);
  const [pOverrideParams, setPOverrideParams] = useState(false);
  const [pSearch, setPSearch] = useState('');
  const [pStructFilter, setPStructFilter] = useState<'ALL' | 'RCC' | 'Steel'>('ALL');
  const [pCategoryFilter, setPCategoryFilter] = useState<'ALL' | BuildingCategoryTag>('ALL');
  const [pIncEnvelope, setPIncEnvelope] = useState(true);
  const [pIncOpenings, setPIncOpenings] = useState(true);
  const [pIncInteriors, setPIncInteriors] = useState(true);
  const [pIncMep, setPIncMep] = useState(true);
  const [pIncRoof, setPIncRoof] = useState(true);
  const [pIncPilesAuto, setPIncPilesAuto] = useState(false);
  const [pReplaceArch, setPReplaceArch] = useState(true);
  const [pShowStandalone, setPShowStandalone] = useState(false);
  const [pStandalonePreset, setPStandalonePreset] = useState<ParametricPresetId>('office_g3');

  const applyTargetLod = (lod: BimLodLevel) => {
    setTargetLod(lod);
    if (lod >= 400) setShowConnections(true);
    setIdsRules((prev) =>
      prev.map((r) => {
        if (r.id === 'IDS_LOD400_FAB_MARK') return { ...r, enabled: lod >= 400 };
        if (r.id === 'IDS_LOD500_ASSET_TAG' || r.id === 'IDS_LOD500_VERIFIED') return { ...r, enabled: lod >= 500 };
        return r;
      })
    );
    const meta = BIM_LOD_LEVELS.find((l) => l.level === lod);
    if (meta) notify(`${meta.code}: ${meta.label}`);
  };

  const hiddenElementIds = useMemo(() => {
    const out = new Set<string>(manuallyHiddenIds);
    for (const el of model.elements) {
      if (hiddenCategories.has(el.category) || hiddenStoreyIds.has(el.storeyId)) out.add(el.id);
    }
    return out;
  }, [model.elements, hiddenCategories, hiddenStoreyIds, manuallyHiddenIds]);

  const selectedElement = selectedElementId ? model.elementMap.get(selectedElementId) || null : null;
  const selectedArch = selectedElement?.linkedArchId ? archElements.find((a) => a.id === selectedElement.linkedArchId) || null : null;
  const hostableWalls = archElements.filter((a) => a.kind === 'wall' || a.kind === 'curtainWall');

  const triggerPreset = (preset: BimViewPreset | 'Fit') => {
    setPresetRequest({ id: reqSeqRef.current++, preset });
  };

  const focusOnElement = (el: BimElement) => {
    const sx = el.bbox.max.x - el.bbox.min.x;
    const sy = el.bbox.max.y - el.bbox.min.y;
    const sz = el.bbox.max.z - el.bbox.min.z;
    setSelectedElementId(el.id);
    setFocusRequest({ id: reqSeqRef.current++, target: el.centroid, radius: Math.max(1.2, Math.hypot(sx, sy, sz) * 0.55) });
  };

  const handleIsolateSelected = () => {
    if (!selectedElementId) return;
    const targetStorey = model.storeys.find((s) => s.id === selectedElementId);
    if (targetStorey) {
      const keep = new Set(targetStorey.elementIds);
      setManuallyHiddenIds(new Set(model.elements.filter((e) => !keep.has(e.id)).map((e) => e.id)));
    } else {
      setManuallyHiddenIds(new Set(model.elements.filter((e) => e.id !== selectedElementId).map((e) => e.id)));
    }
    notify('Isolated selected element.');
  };
  const handleHideSelected = () => {
    if (!selectedElementId) return;
    setManuallyHiddenIds((p) => { const n = new Set(p); n.add(selectedElementId); return n; });
  };
  const handleShowAll = () => {
    setManuallyHiddenIds(new Set());
    setHiddenCategories(new Set());
    setHiddenStoreyIds(new Set());
    notify('All elements visible.');
  };

  // Keyboard shortcuts
  useEffect(() => {
    if (studioMode !== '3d') return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if ((e.ctrlKey || e.metaKey) && (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))) {
        e.preventDefault();
        handleRedo();
      } else if (e.key === 'Escape') {
        setActiveTool('select');
        setMeasurePoints([]);
        setSelectedElementId(null);
      } else if (e.key.toLowerCase() === 'h' && e.shiftKey) {
        handleShowAll();
      } else if (e.key.toLowerCase() === 'h' && selectedElementId) {
        handleHideSelected();
      } else if (e.key.toLowerCase() === 'i' && selectedElementId) {
        handleIsolateSelected();
      } else if (e.key.toLowerCase() === 'f') {
        triggerPreset('Fit');
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && selectedArch) {
        mutateArch((prev) => prev.filter((a) => a.id !== selectedArch.id && a.hostWallId !== selectedArch.id));
        setSelectedElementId(null);
        notify(`Deleted ${selectedArch.name}.`);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Polyline Measure summary (distance + cumulative length + polygon area for 3+ points)
  const measureSummary = useMemo(() => {
    if (measurePoints.length < 2) return null;
    let totalLen = 0;
    for (let i = 1; i < measurePoints.length; i++) {
      const a = measurePoints[i - 1];
      const b = measurePoints[i];
      totalLen += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    }
    const lastA = measurePoints[measurePoints.length - 2];
    const lastB = measurePoints[measurePoints.length - 1];
    let area = 0;
    if (measurePoints.length >= 3) {
      for (let i = 0; i < measurePoints.length; i++) {
        const a = measurePoints[i];
        const b = measurePoints[(i + 1) % measurePoints.length];
        area += a.x * b.z - b.x * a.z;
      }
      area = Math.abs(area) * 0.5;
    }
    return {
      dx: lastB.x - lastA.x,
      dy: lastB.y - lastA.y,
      dz: lastB.z - lastA.z,
      lastDist: Math.hypot(lastB.x - lastA.x, lastB.y - lastA.y, lastB.z - lastA.z),
      totalLen,
      area,
      count: measurePoints.length,
    };
  }, [measurePoints]);

  // Invalidate stale clash detections whenever model geometry, LOD, or clash tolerances change
  useEffect(() => {
    setClashes([]);
    setClashesRan(false);
  }, [
    model.elements.length,
    model.bbox.min.x,
    model.bbox.min.y,
    model.bbox.min.z,
    model.bbox.max.x,
    model.bbox.max.y,
    model.bbox.max.z,
    targetLod,
    archElements,
    importedElements,
    clashTolMm,
    clashClearanceMm,
    includeStructJoints,
  ]);

  // Actions
  const handleRunClashes = async () => {
    const found = adapter.status.kind === 'rust-wasm-module'
      ? await adapter.runClashes(model.elements, clashTolMm, {
          clearanceMm: clashClearanceMm,
          includeStructuralJoints: includeStructJoints,
        })
      : detectClashes(model.elements, {
          toleranceMm: clashTolMm,
          clearanceMm: clashClearanceMm,
          includeStructuralJoints: includeStructJoints,
        });
    setClashes(found.map((c) => ({ ...c, status: 'Active' })));
    setClashesRan(true);
    setRightTab('clashes');
    if (found.length > 0) setShowClashMarkers(true);
  };

  const clashMatrix = useMemo(() => buildClashMatrix(clashes), [clashes]);
  const visibleClashes = hideApprovedClashes ? clashes.filter((c) => c.status !== 'Approved' && c.status !== 'Resolved') : clashes;

  const handleRunIds = () => {
    const curClashes = clashesRan ? clashes : detectClashes(model.elements, { toleranceMm: clashTolMm, clearanceMm: clashClearanceMm, includeStructuralJoints: includeStructJoints });
    if (!clashesRan) { setClashes(curClashes.map((c) => ({ ...c, status: 'Active' }))); setClashesRan(true); }
    setIdsResults(runIdsValidation(model.elements, idsRules, curClashes));
    setRightTab('ids');
  };

  const diffResult = useMemo(
    () => (baselineSnapshot ? diffBimModels(baselineSnapshot, model) : null),
    [baselineSnapshot, model]
  );

  // Exports
  const handleExportIfc4 = async () => downloadTextFile(await adapter.exportIfc4(model), 'Tensora_BIM_Studio_IFC4.ifc', 'application/x-step;charset=utf-8');
  const handleExportIfcx = async () => downloadTextFile(await adapter.exportIfcx(model), 'Tensora_BIM_Studio.ifcx', 'application/json;charset=utf-8');
  const handleExportSamJson = () => downloadTextFile(exportToSamJson({ projectName: model.metadata.projectName, joints, frames, slabs, materials, sections, loadCases, combinations, results }), 'Tensora_Structural_Model.samjson', 'application/json;charset=utf-8');
  const handleExportGlb = async (binary: boolean) => {
    if (!exportModelRef.current) { notify('Switch to 3D Model mode to export mesh.'); return; }
    try {
      const { blob, ext } = await exportObjectToGlbOrGltf(exportModelRef.current, binary);
      downloadBlob(blob, `Tensora_BIM_Model.${ext}`);
      notify(`Exported ${ext.toUpperCase()} 3D model.`);
    } catch (err) {
      notify(`3D export error: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const handleExportObj = () => {
    if (!exportModelRef.current) { notify('Switch to 3D Model mode to export OBJ.'); return; }
    downloadTextFile(exportObjectToObj(exportModelRef.current), 'Tensora_BIM_Model.obj', 'text/plain;charset=utf-8');
    notify('Exported OBJ 3D model.');
  };
  const handleScreenshot = () => {
    const url = screenshotApiRef.current?.();
    if (!url) { notify('Screenshot unavailable.'); return; }
    const a = document.createElement('a');
    a.href = url;
    a.download = `Tensora_BIM_View_${new Date().toISOString().slice(0, 10)}.png`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    notify('Saved 3D viewport PNG screenshot.');
  };
  const handleSaveProjectJson = () => {
    const payload = {
      format: 'TENSORA-BIM-PROJECT',
      version: '2.0',
      savedAt: new Date().toISOString(),
      metadata: { projectName, siteName, buildingName, authorName, targetLod },
      archElements,
      bimMaterials,
      bimAssemblies,
      issues,
    };
    downloadTextFile(JSON.stringify(payload, null, 2), `${projectName.replace(/\s+/g, '_')}.tensora-bim.json`, 'application/json');
    notify('Saved BIM Studio project file.');
  };
  const handleLoadProjectJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const data = JSON.parse(await file.text());
      if (data.metadata) {
        if (data.metadata.projectName) setProjectName(String(data.metadata.projectName));
        if (data.metadata.siteName) setSiteName(String(data.metadata.siteName));
        if (data.metadata.buildingName) setBuildingName(String(data.metadata.buildingName));
        if (data.metadata.authorName) setAuthorName(String(data.metadata.authorName));
        if ([100, 200, 300, 350, 400, 500].includes(Number(data.metadata.targetLod))) {
          applyTargetLod(Number(data.metadata.targetLod) as BimLodLevel);
        }
      }
      if (Array.isArray(data.archElements)) mutateArch(() => data.archElements);
      if (Array.isArray(data.bimMaterials)) setBimMaterials(data.bimMaterials);
      if (Array.isArray(data.bimAssemblies)) setBimAssemblies(data.bimAssemblies);
      if (Array.isArray(data.issues)) setIssues(data.issues);
      notify(`Loaded project ${file.name}.`);
    } catch {
      notify('Failed to load project JSON.');
    } finally {
      e.target.value = '';
    }
  };

  // Imports
  const handleImportIfc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = await adapter.parseIfc(await file.text());
      setImportedElements(imported.elements);
      setImportSummary({ fileName: file.name, schema: imported.schemaDetected, entities: imported.entityCount, elements: imported.elements.length, warnings: imported.warnings });
      setRightTab('exchange');
      setTimeout(() => triggerPreset('Fit'), 80);
    } catch (err) {
      setImportSummary({ fileName: file.name, schema: 'ERROR', entities: 0, elements: 0, warnings: [err instanceof Error ? err.message : 'Failed to parse IFC.'] });
    } finally {
      e.target.value = '';
    }
  };
  const handleImportIfcx = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = importFromIFCX(await file.text());
      setImportedElements(imported.elements);
      setImportSummary({ fileName: file.name, schema: imported.schemaDetected, entities: imported.entityCount, elements: imported.elements.length, warnings: imported.warnings });
      notify(`Imported ${imported.elements.length} element(s) from IFCX.`);
    } catch {
      notify('Invalid IFCX JSON file.');
    } finally {
      e.target.value = '';
    }
  };
  const handleImportBcf = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const imported = importIssuesFromBcfJson(await file.text());
      setIssues((prev) => [...imported, ...prev]);
      setLeftTab('issues');
      notify(`Imported ${imported.length} BCF issue(s).`);
    } catch {
      notify('Invalid BCF JSON file.');
    } finally {
      e.target.value = '';
    }
  };

  // Authoring handlers
  const handleAddArchElement = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `ARCH_${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const label = archName.trim() || `${archKind.toUpperCase()} ${archElements.length + 1}`;
    const x1 = Number.isFinite(parseFloat(archX1)) ? parseFloat(archX1) : 0;
    const z1 = Number.isFinite(parseFloat(archZ1)) ? parseFloat(archZ1) : 0;
    const x2 = archX2.trim() === '' ? 6 : Number.isFinite(parseFloat(archX2)) ? parseFloat(archX2) : 6;
    const z2 = Number.isFinite(parseFloat(archZ2)) ? parseFloat(archZ2) : 0;
    let next: BimArchElement | null = null;

    if (archKind === 'wall' || archKind === 'curtainWall') {
      if (Math.hypot(x2 - x1, z2 - z1) < 0.2) { alert('Wall length must be at least 0.2 m.'); return; }
      next = {
        id, kind: archKind, name: label, storeyElevation: archElev,
        assemblyId: archKind === 'wall' ? archAssemblyId : undefined,
        start: { x: x1, z: z1 }, end: { x: x2, z: z2 },
        height: Math.max(0.5, parseFloat(archHeight) || 3.2),
        thickness: Math.max(0.05, parseFloat(archThick) || (archKind === 'curtainWall' ? 0.12 : 0.23)),
        fireRating: archFireRating || (archKind === 'curtainWall' ? 'EI 30' : 'REI 120'),
        loadBearing: archLoadBearing,
      };
      if (!archHostWallId) setArchHostWallId(id);
    } else if (archKind === 'door' || archKind === 'window') {
      const wall = hostableWalls.find((w) => w.id === archHostWallId) ?? hostableWalls[0];
      if (!wall) { alert('Create a Wall or Curtain Wall first.'); return; }
      const wallId = wall.id;
      next = {
        id, kind: archKind, name: label, storeyElevation: wall.storeyElevation,
        hostWallId: wallId, offsetAlongWall: Math.max(0.3, parseFloat(archOffset) || 1.5),
        sillHeight: archKind === 'door' ? 0 : Math.max(0, parseFloat(archSill) || 0.9),
        width: Math.max(0.5, parseFloat(archOpWidth) || (archKind === 'door' ? 1.0 : 1.5)),
        openingHeight: Math.max(0.5, parseFloat(archOpHeight) || (archKind === 'door' ? 2.1 : 1.2)),
        fireRating: archFireRating || (archKind === 'door' ? 'FD 60' : 'EW 30'),
      };
    } else if (archKind === 'roof') {
      next = {
        id, kind: 'roof', name: label, storeyElevation: archElev,
        assemblyId: bimAssemblies.find((a) => a.appliesTo === 'Roof')?.id,
        roofMin: { x: Math.min(x1, x2), z: Math.min(z1, z2) },
        roofMax: { x: Math.max(x1, x2), z: Math.max(z1, z2) },
        roofStyle: archRoofStyle, roofPitchHeight: Math.max(0.15, parseFloat(archRoofPitch) || 1.8),
        roofOverhang: Math.max(0, parseFloat(archRoofOverhang) || 0.5),
        thickness: 0.18, fireRating: 'REI 90',
      };
    } else if (archKind === 'stair') {
      next = {
        id, kind: 'stair', name: label, storeyElevation: archElev,
        stairOrigin: { x: x1, z: z1 }, stairWidth: Math.max(0.8, parseFloat(archStairWidth) || 1.2),
        stairRise: Math.max(1.0, parseFloat(archHeight) || 3.2),
        stairRun: Math.max(2.0, parseFloat(archStairRun) || 3.6),
        stairShape: archStairShape,
      };
    } else if (archKind === 'pile') {
      next = {
        id, kind: 'pile', name: label, storeyElevation: 0,
        pileCenter: { x: x1, z: z1 },
        pileDiameter: Math.max(0.25, parseFloat(archPileDia) || 0.5),
        pileLength: Math.max(2.0, parseFloat(archPileLen) || 8.0),
      };
    } else if (archKind === 'duct' || archKind === 'pipe' || archKind === 'cableTray') {
      const yRun = archElev + Math.max(1.2, parseFloat(archMepElevOff) || 2.7);
      const sz = Math.max(0.05, parseFloat(archMepSize) || (archKind === 'pipe' ? 0.12 : 0.45));
      next = {
        id, kind: archKind, name: label, storeyElevation: archElev,
        mepStart: { x: x1, y: yRun, z: z1 }, mepEnd: { x: x2, y: yRun, z: z2 },
        mepSystem: archMepSystem,
        mepDiameter: archKind === 'pipe' ? sz : undefined,
        mepWidth: archKind === 'pipe' ? undefined : sz,
        mepHeight: archKind === 'pipe' ? undefined : (archKind === 'cableTray' ? 0.08 : 0.28),
      };
    } else if (archKind === 'airTerminal') {
      const yRun = archElev + Math.max(1.5, parseFloat(archMepElevOff) || 2.7);
      next = {
        id, kind: 'airTerminal', name: label, storeyElevation: archElev,
        mepStart: { x: x1, y: yRun, z: z1 }, mepSystem: archMepSystem, mepWidth: 0.6,
      };
    } else {
      next = {
        id, kind: 'space', name: label, storeyElevation: archElev,
        spaceMin: { x: Math.min(x1, x2), z: Math.min(z1, z2) },
        spaceMax: { x: Math.max(x1, x2), z: Math.max(z1, z2) },
        spaceHeight: Math.max(2.0, parseFloat(archHeight) || 3.0),
        occupancy: archOccupancy || 'Office',
      };
    }

    if (next) {
      mutateArch((prev) => [...prev, next!]);
      setSelectedElementId(`BIM_${id}`);
      setArchName('');
      notify(`Added ${next.kind}: ${next.name}`);
    }
  };

  const handleAutoEncloseBuilding = () => {
    const structElems = model.elements.filter((e) => e.source === 'structural');
    if (structElems.length === 0) { alert('No structural elements available.'); return; }
    const minX = Math.min(...structElems.map((e) => e.bbox.min.x));
    const maxX = Math.max(...structElems.map((e) => e.bbox.max.x));
    const minZ = Math.min(...structElems.map((e) => e.bbox.min.z));
    const maxZ = Math.max(...structElems.map((e) => e.bbox.max.z));
    const maxY = Math.max(...structElems.map((e) => e.bbox.max.y));
    const h = Math.max(2.8, gridSettings.ySpacing || 3.2);
    const stamp = Date.now().toString(36).slice(-4).toUpperCase();
    const wSouth = `WALL_S_${stamp}`;
    const wNorth = `WALL_N_${stamp}`;
    const spanX = Math.max(1, maxX - minX);
    const additions: BimArchElement[] = [
      { id: wSouth, kind: 'wall', name: `Ext Wall South @ ${archElev}m`, storeyElevation: archElev, assemblyId: 'ASM_WALL_AAC230', start: { x: minX, z: maxZ }, end: { x: maxX, z: maxZ }, height: h, thickness: 0.23, fireRating: 'REI 180', loadBearing: false },
      { id: wNorth, kind: 'wall', name: `Ext Wall North @ ${archElev}m`, storeyElevation: archElev, assemblyId: 'ASM_WALL_AAC230', start: { x: minX, z: minZ }, end: { x: maxX, z: minZ }, height: h, thickness: 0.23, fireRating: 'REI 180', loadBearing: false },
      { id: `CW_E_${stamp}`, kind: 'curtainWall', name: `Curtain Wall East @ ${archElev}m`, storeyElevation: archElev, start: { x: maxX, z: minZ }, end: { x: maxX, z: maxZ }, height: h, thickness: 0.12, fireRating: 'EI 30', loadBearing: false },
      { id: `WALL_W_${stamp}`, kind: 'wall', name: `Ext Wall West @ ${archElev}m`, storeyElevation: archElev, assemblyId: 'ASM_WALL_AAC230', start: { x: minX, z: minZ }, end: { x: minX, z: maxZ }, height: h, thickness: 0.23, fireRating: 'REI 180', loadBearing: false },
      { id: `DOOR_${stamp}`, kind: 'door', name: 'Main Entrance Door', storeyElevation: archElev, hostWallId: wSouth, offsetAlongWall: spanX * 0.5, width: Math.min(1.8, spanX * 0.35), openingHeight: Math.min(2.2, h - 0.3), fireRating: 'FD 60' },
      { id: `WIN_${stamp}`, kind: 'window', name: 'North Ribbon Window', storeyElevation: archElev, hostWallId: wNorth, offsetAlongWall: spanX * 0.5, sillHeight: 0.9, width: Math.min(2.4, spanX * 0.45), openingHeight: Math.min(1.3, h - 1.2), fireRating: 'EW 30' },
      { id: `ROOF_${stamp}`, kind: 'roof', name: 'Flat Insulated Roof', storeyElevation: maxY, assemblyId: 'ASM_ROOF_RCC', roofMin: { x: minX, z: minZ }, roofMax: { x: maxX, z: maxZ }, roofStyle: 'flat', roofPitchHeight: 0.35, roofOverhang: 0.4, thickness: 0.18, fireRating: 'REI 120' },
    ];
    mutateArch((prev) => [...prev, ...additions]);
    setArchHostWallId(wSouth);
    setLeftTab('tree');
    notify(`Enclosed level @ ${archElev}m.`);
  };

  const handleAutoRouteMep = () => {
    const structElems = model.elements.filter((e) => e.source === 'structural');
    if (structElems.length === 0) { alert('No structural bounds found.'); return; }
    const minX = Math.min(...structElems.map((e) => e.bbox.min.x)) + 0.4;
    const maxX = Math.max(...structElems.map((e) => e.bbox.max.x)) - 0.4;
    const minZ = Math.min(...structElems.map((e) => e.bbox.min.z)) + 0.4;
    const maxZ = Math.max(...structElems.map((e) => e.bbox.max.z)) - 0.4;
    const midZ = (minZ + maxZ) * 0.5;
    const hY = archElev + Math.max(2.3, (gridSettings.ySpacing || 3.2) - 0.55);
    const stamp = Date.now().toString(36).slice(-4).toUpperCase();
    const mepItems: BimArchElement[] = [
      { id: `DUCT_${stamp}`, kind: 'duct', name: `HVAC Main Supply @${archElev}m`, storeyElevation: archElev, mepStart: { x: minX, y: hY, z: midZ }, mepEnd: { x: maxX, y: hY, z: midZ }, mepSystem: 'HVAC Supply', mepWidth: 0.5, mepHeight: 0.28 },
      { id: `PIPE_${stamp}`, kind: 'pipe', name: `Fire Sprinkler Main @${archElev}m`, storeyElevation: archElev, mepStart: { x: minX, y: hY - 0.22, z: midZ + 0.8 }, mepEnd: { x: maxX, y: hY - 0.22, z: midZ + 0.8 }, mepSystem: 'Fire Sprinkler', mepDiameter: 0.12 },
      { id: `TRAY_${stamp}`, kind: 'cableTray', name: `Electrical Tray @${archElev}m`, storeyElevation: archElev, mepStart: { x: minX, y: hY + 0.05, z: Math.max(minZ + 0.3, midZ - 0.8) }, mepEnd: { x: maxX, y: hY + 0.05, z: Math.max(minZ + 0.3, midZ - 0.8) }, mepSystem: 'Electrical Tray', mepWidth: 0.35, mepHeight: 0.08 },
      { id: `DIFF1_${stamp}`, kind: 'airTerminal', name: `Supply Diffuser 1`, storeyElevation: archElev, mepStart: { x: minX + (maxX - minX) * 0.33, y: hY - 0.16, z: midZ }, mepSystem: 'HVAC Supply', mepWidth: 0.6 },
      { id: `DIFF2_${stamp}`, kind: 'airTerminal', name: `Supply Diffuser 2`, storeyElevation: archElev, mepStart: { x: minX + (maxX - minX) * 0.67, y: hY - 0.16, z: midZ }, mepSystem: 'HVAC Supply', mepWidth: 0.6 },
    ];
    mutateArch((prev) => [...prev, ...mepItems]);
    notify(`Auto-routed HVAC, Sprinkler, Cable Tray & Diffusers @ ${archElev}m.`);
  };

  const handleDuplicateSelectedArch = () => {
    if (!selectedArch) return;
    const copyId = `ARCH_${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const dz = 1.5;
    const clone: BimArchElement = {
      ...selectedArch,
      id: copyId,
      name: `${selectedArch.name} (Copy)`,
      start: selectedArch.start ? { x: selectedArch.start.x, z: selectedArch.start.z + dz } : undefined,
      end: selectedArch.end ? { x: selectedArch.end.x, z: selectedArch.end.z + dz } : undefined,
      mepStart: selectedArch.mepStart ? { ...selectedArch.mepStart, z: selectedArch.mepStart.z + dz } : undefined,
      mepEnd: selectedArch.mepEnd ? { ...selectedArch.mepEnd, z: selectedArch.mepEnd.z + dz } : undefined,
      pileCenter: selectedArch.pileCenter ? { x: selectedArch.pileCenter.x + 1.5, z: selectedArch.pileCenter.z } : undefined,
      stairOrigin: selectedArch.stairOrigin ? { x: selectedArch.stairOrigin.x + 1.5, z: selectedArch.stairOrigin.z } : undefined,
    };
    mutateArch((prev) => [...prev, clone]);
    setSelectedElementId(`BIM_${copyId}`);
    notify(`Duplicated "${selectedArch.name}".`);
  };

  const handlePatchSelectedArch = (patch: Partial<BimArchElement>) => {
    if (!selectedArch) return;
    mutateArch((prev) => prev.map((a) => (a.id === selectedArch.id ? { ...a, ...patch } : a)));
  };

  const handleDeleteArchElement = (archId: string) => {
    mutateArch((prev) => prev.filter((a) => a.id !== archId && a.hostWallId !== archId));
    if (selectedElementId === `BIM_${archId}`) setSelectedElementId(null);
  };

  // Materials / Parametric / Schedules handlers
  const handlePullStructuralMaterials = () => {
    setBimMaterials((prev) => syncMaterialsFromStructural(materials, prev));
    notify(`Synced ${materials.length} structural material(s).`);
  };
  const handlePushMaterialToStructural = (bm: BimLibraryMaterial) => {
    const sm = bimMaterialToStructuralMaterial(bm, materials.map((m) => m.id));
    if (!sm) { notify('Only Concrete and Steel can transfer to the solver.'); return; }
    onTransferMaterialToStructural(sm);
    setBimMaterials((prev) => prev.map((x) => (x.id === bm.id ? { ...x, linkedStructuralMaterialId: sm.id } : x)));
    notify(`Transferred "${sm.name}" → Structural Materials.`);
  };
  const handleAddBimMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMatName.trim()) return;
    const dens = Math.max(10, parseFloat(newMatDensity) || 2500);
    setBimMaterials((prev) => [
      ...prev,
      {
        id: `BM_CUST_${Date.now().toString(36).slice(-5).toUpperCase()}`,
        name: newMatName.trim(), category: newMatCat, densityKgM3: dens, unitWeightKNm3: Number((dens / 100).toFixed(2)),
        elasticModulusGPa: parseFloat(newMatE) || undefined, strengthMPa: parseFloat(newMatStrength) || undefined,
        thermalLambdaWmK: Math.max(0.01, parseFloat(newMatLambda) || 0.5), embodiedCarbonKgCO2ePerKg: parseFloat(newMatCarbon) || 0.2,
        costPerUnitINR: Math.max(0, parseFloat(newMatCost) || 0), costUnit: newMatUnit,
        fireRating: newMatCat === 'Concrete' ? 'REI 120' : newMatCat === 'Steel' ? 'R 60' : 'B',
        colorHex: newMatCat === 'Steel' ? '#3b82f6' : newMatCat === 'Timber' ? '#b45309' : '#cbd5e1', source: 'custom',
      },
    ]);
    setNewMatName('');
    notify('Added custom material.');
  };
  const handlePushAssemblyToSlabSection = (asm: BimCompositeAssembly) => {
    const concMat = materials.find((m) => m.type === 'Concrete') || materials[0];
    if (!concMat) return;
    const sec = bimAssemblyToSlabSection(asm, bimMaterials, concMat.id, sections.map((s) => s.id));
    onTransferSectionToStructural(sec);
    notify(`Transferred "${asm.name}" → Section "${sec.name}".`);
  };
  const handleAddCustomAssembly = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAsmName.trim()) return;
    const structMat = bimMaterials.find((m) => m.category === (newAsmType === 'Roof' ? 'Insulation' : 'Concrete'))?.id || bimMaterials[0].id;
    const finishMat = bimMaterials.find((m) => m.category === 'Finish')?.id || bimMaterials[0].id;
    setBimAssemblies((prev) => [
      ...prev,
      {
        id: `ASM_${Date.now().toString(36).slice(-5).toUpperCase()}`, name: newAsmName.trim(), appliesTo: newAsmType, fireRating: 'REI 120',
        layers: [
          { materialId: finishMat, thicknessMm: 15, function: 'Finish' },
          { materialId: structMat, thicknessMm: newAsmType === 'Wall' ? 200 : 150, function: 'Structure' },
          { materialId: finishMat, thicknessMm: 15, function: 'Finish' },
        ],
      },
    ]);
    setNewAsmName('');
  };
  const handleImportMaterialsJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { materials?: BimLibraryMaterial[]; assemblies?: BimCompositeAssembly[] };
      if (Array.isArray(parsed.materials)) setBimMaterials(parsed.materials);
      if (Array.isArray(parsed.assemblies)) setBimAssemblies(parsed.assemblies);
      notify(`Imported material library from ${file.name}.`);
    } catch { notify('Invalid JSON.'); } finally { e.target.value = ''; }
  };

  const detectedProfile = useMemo(
    () => detectBuildingProfile(joints, frames, slabs, materials, sections),
    [joints, frames, slabs, materials, sections]
  );

  const loadPresetIntoInputs = (meta: VerticalBuildingPresetMeta) => {
    setPBaysX(String(meta.defaults.baysX));
    setPBaysZ(String(meta.defaults.baysZ));
    setPStories(String(detectedProfile.hasModel ? detectedProfile.stories : meta.defaults.stories));
    setPRoofType(meta.defaults.roofType);
    setPIncludePiles(meta.defaults.includePiles);
    setPOverrideParams(true);
    setPStandalonePreset(meta.id);
    setPShowStandalone(true);
    notify(`Loaded #${meta.rank} ${meta.name} into standalone frame controls.`);
  };

  const handleApplyToCurrentModel = (preset: ParametricPresetId) => {
    if (!detectedProfile.hasModel) {
      notify('No active structural model detected — use "Create Standalone Frame" below first.');
      setPShowStandalone(true);
      return;
    }
    const applied = applyTypologyToExistingModel(
      preset,
      joints,
      frames,
      slabs,
      materials,
      sections,
      {
        targetLod: pTargetLod,
        includeEnvelope: pIncEnvelope,
        includeOpenings: pIncOpenings,
        includeInteriors: pIncInteriors,
        includeMep: pIncMep,
        includeRoof: pIncRoof,
        includePiles: pIncPilesAuto,
      }
    );
    mutateArch((prev) => {
      if (pReplaceArch) return applied.archElements;
      const existingIds = new Set(prev.map((a) => a.id));
      const idMap = new Map<string, string>();
      const suffix = `_${Date.now().toString(36).slice(-4).toUpperCase()}`;
      const remapped = applied.archElements.map((a) => {
        if (!existingIds.has(a.id)) {
          existingIds.add(a.id);
          return a;
        }
        let nextId = `${a.id}${suffix}`;
        let bump = 1;
        while (existingIds.has(nextId)) {
          nextId = `${a.id}${suffix}_${bump++}`;
        }
        existingIds.add(nextId);
        idMap.set(a.id, nextId);
        return { ...a, id: nextId };
      });
      return [
        ...prev,
        ...remapped.map((a) => (a.hostWallId && idMap.has(a.hostWallId) ? { ...a, hostWallId: idMap.get(a.hostWallId)! } : a)),
      ];
    });
    applyTargetLod(pTargetLod);
    notify(`Applied ${applied.archElements.length} arch/MEP elements (${applied.name}) — original structure untouched!`);
    setStudioMode('3d');
    setTimeout(() => triggerPreset('Fit'), 80);
  };

  const handleRunPreset = (preset: ParametricPresetId, transferToStructural: boolean) => {
    if (transferToStructural && detectedProfile.hasModel) {
      const ok = window.confirm(
        `This will REPLACE your current ${detectedProfile.gPlusLabel} (${detectedProfile.stories}S, ${frames.length} members) structural model with a new standalone frame.\n\nTo add architecture, interiors & MEP without changing your structure, click "Apply to Current Model" instead.\n\nContinue replacing?`
      );
      if (!ok) return;
    }
    const gen = generateParametricBuilding(
      preset,
      materials,
      sections,
      pOverrideParams
        ? {
            baysX: Math.max(1, parseInt(pBaysX, 10) || 3),
            baysZ: Math.max(1, parseInt(pBaysZ, 10) || 2),
            stories: Math.max(1, parseInt(pStories, 10) || 3),
            roofType: pRoofType,
            includePiles: pIncludePiles,
            targetLod: pTargetLod,
          }
        : { targetLod: pTargetLod }
    );
    mutateArch(() => gen.archElements);
    applyTargetLod(gen.targetLod);
    if (transferToStructural) {
      onTransferStructuralModel(gen.structural);
      notify(`Created standalone "${gen.name}" & replaced DSM model.`);
    } else notify(`Generated BIM shell "${gen.name}".`);
    setStudioMode('3d');
    setTimeout(() => triggerPreset('Fit'), 80);
  };

  const filteredPresets = useMemo(() => {
    const q = pSearch.trim().toLowerCase();
    return VERTICAL_BUILDING_PRESETS.filter((meta) => {
      if (pStructFilter !== 'ALL' && meta.structureType !== pStructFilter) return false;
      if (pCategoryFilter !== 'ALL' && meta.category !== pCategoryFilter) return false;
      if (!q) return true;
      return (
        meta.name.toLowerCase().includes(q) ||
        meta.description.toLowerCase().includes(q) ||
        meta.category.toLowerCase().includes(q) ||
        meta.isCodeNote.toLowerCase().includes(q) ||
        meta.costRangeINRPerSqft.toLowerCase().includes(q)
      );
    });
  }, [pSearch, pStructFilter, pCategoryFilter]);
  const handleRunScript = () => {
    const log = runBimScriptCommands(scriptText);
    setScriptLogs(log.messages);
    if (log.ok) {
      mutateArch((prev) => (log.clearedArch ? log.addedArchElements : [...prev, ...log.addedArchElements]));
      notify(`Executed ${log.messages.length} command(s).`);
    }
  };

  const handleCreateIssue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueTitle.trim()) return;
    setIssues((prev) => [
      {
        id: `ISS_${Date.now().toString(36).slice(-5).toUpperCase()}`,
        guid: generateIfcGlobalId(`ISSUE:${issueTitle}:${Date.now()}`),
        title: issueTitle.trim(), description: issueDesc.trim() || 'Coordination issue.',
        status: 'Open', priority: issuePriority, type: issueType,
        assignedTo: issueAssignee.trim() || 'BIM Coordinator',
        createdAt: new Date().toISOString().split('T')[0],
        elementIds: selectedElement ? [selectedElement.id] : [],
        viewpoint: cameraApiRef.current?.() || undefined,
      },
      ...prev,
    ]);
    setIssueTitle(''); setIssueDesc('');
  };

  // Schedules aggregation + element-level schedule
  const scheduleRows = useMemo(() => {
    const concRate = rates?.concreteRate ?? 6500;
    const stlRate = rates?.structuralSteelRate ?? 95;
    if (scheduleGroupBy === 'elements') {
      const q = scheduleSearch.trim().toLowerCase();
      return model.elements
        .filter((el) => !q || el.name.toLowerCase().includes(q) || el.category.toLowerCase().includes(q) || el.materialName.toLowerCase().includes(q))
        .map((el) => ({
          label: `${el.name} [${el.category.replace('Ifc', '')}]`,
          count: 1,
          area: el.quantities.areaM2 || 0,
          volume: el.quantities.volumeM3 || 0,
          weight: el.quantities.weightKg || 0,
          carbon:
            el.embodiedCarbonKgCO2e ??
            (el.materialType === 'Concrete'
              ? (el.quantities.volumeM3 || 0) * 325
              : el.materialType === 'Steel'
                ? (el.quantities.weightKg || 0) * 1.85
                : 0),
          cost:
            el.estimatedCostINR ??
            (el.materialType === 'Concrete'
              ? (el.quantities.volumeM3 || 0) * concRate
              : el.materialType === 'Steel'
                ? (el.quantities.weightKg || 0) * stlRate
                : 0),
        }));
    }
    const buckets = new Map<string, { label: string; count: number; area: number; volume: number; weight: number; carbon: number; cost: number }>();
    for (const el of model.elements) {
      const key = scheduleGroupBy === 'category' ? el.category : scheduleGroupBy === 'storey' ? (model.storeys.find((s) => s.id === el.storeyId)?.name || el.storeyId) : el.materialName;
      const b = buckets.get(key) || { label: key, count: 0, area: 0, volume: 0, weight: 0, carbon: 0, cost: 0 };
      b.count++; b.area += el.quantities.areaM2 || 0; b.volume += el.quantities.volumeM3 || 0; b.weight += el.quantities.weightKg || 0;
      b.carbon += el.embodiedCarbonKgCO2e ?? (el.materialType === 'Concrete' ? (el.quantities.volumeM3 || 0) * 325 : el.materialType === 'Steel' ? (el.quantities.weightKg || 0) * 1.85 : 0);
      b.cost += el.estimatedCostINR ?? (el.materialType === 'Concrete' ? (el.quantities.volumeM3 || 0) * concRate : el.materialType === 'Steel' ? (el.quantities.weightKg || 0) * stlRate : 0);
      buckets.set(key, b);
    }
    return Array.from(buckets.values()).sort((a, b) => b.cost - a.cost);
  }, [model, scheduleGroupBy, scheduleSearch, rates?.concreteRate, rates?.structuralSteelRate]);

  const handlePrintSheetPack = () => {
    const html = generateSheetPackHtml(model);
    const w = window.open('', '_blank');
    if (w) {
      w.document.open();
      w.document.write(html);
      w.document.close();
    } else {
      downloadTextFile(html, `${projectName.replace(/\s+/g, '_')}_SheetSet.html`, 'text/html');
      notify('Downloaded A3 sheet pack HTML.');
    }
  };

  const handleConnectWasm = async () => {
    try {
      const next = await connectRustWasmAdapter(wasmUrlInput);
      setAdapter(next);
      setEngineMsg(`Connected: ${next.status.name} (v${next.status.version})`);
    } catch (err) {
      setEngineMsg(`Connection failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const handleConnectExternalViewer = () => {
    try {
      const next = createExternalViewerAdapter(externalViewerUrlInput);
      setAdapter(next);
      setEngineMsg(`Attached: ${next.status.endpointOrUrl}`);
    } catch (err) {
      setEngineMsg(`Invalid URL: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const handleSendIfcToExternalViewer = async () => {
    if (!externalIframeRef.current || !adapter.postModelToExternalViewer) return;
    adapter.postModelToExternalViewer(externalIframeRef.current, await adapter.exportIfc4(model));
    setEngineMsg('Pushed IFC4 payload to external viewer.');
  };

  const searchLower = treeSearch.trim().toLowerCase();
  const idsPassedCount = idsResults.filter((r) => r.status === 'PASS').length;
  const idsFailedCount = idsResults.filter((r) => r.status === 'FAIL').length;
  const filteredIssues = issueFilter === 'ALL' ? issues : issues.filter((i) => i.status === issueFilter);

  return (
    <div id="bim-workspace-root" className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#F3F3F3] text-slate-800 text-[11px] select-none relative">
      {toastMsg && (
        <div className="absolute top-11 right-4 z-50 bg-[#004A99] text-white text-[10.5px] font-bold px-3 py-1.5 rounded-sm shadow-lg border border-blue-900">
          {toastMsg}
        </div>
      )}

      {/* TOP STUDIO MODE SWITCHER BAR */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 bg-[#E8EEF5] border-b border-[#B8CBE0]">
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-bold text-[#004A99] uppercase text-[10px] tracking-wider mr-1">BIM Studio</span>
          {([
            ['3d', '3D Model', Box],
            ['materials', 'Materials & Assemblies', ArrowLeftRight],
            ['sheets', '2D Sheets', LayoutGrid],
            ['schedules', 'Schedules & Carbon', FileSpreadsheet],
            ['parametric', 'Parametric & Script', Sparkles],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStudioMode(id)}
              className={`px-2 py-0.5 rounded-sm border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${studioMode === id ? 'bg-[#004A99] border-[#003366] text-white' : 'bg-white border-[#C4D3E3] text-slate-700 hover:bg-[#F0F5FA]'}`}
            >
              <Icon className="w-3 h-3" /> {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1">
          <div className="flex items-center bg-white border border-[#C4D3E3] rounded-sm p-0.5 mr-1" title="Vertical Building BIM Level of Development (LOD 100–500)">
            {BIM_LOD_LEVELS.map((l) => (
              <button
                key={l.level}
                type="button"
                onClick={() => applyTargetLod(l.level)}
                title={`${l.code} — ${l.label}: ${l.description}`}
                className={`px-1.5 py-0.5 text-[9px] font-mono font-bold rounded-xs cursor-pointer ${targetLod === l.level ? 'bg-emerald-700 text-white' : 'text-slate-600 hover:bg-slate-100'}`}
              >
                {l.level}
              </button>
            ))}
          </div>
          <button type="button" disabled={undoStack.length === 0} onClick={handleUndo} className="p-1 bg-white border border-[#C4D3E3] rounded-sm disabled:opacity-40 cursor-pointer" title="Undo (Ctrl+Z)"><Undo2 className="w-3 h-3" /></button>
          <button type="button" disabled={redoStack.length === 0} onClick={handleRedo} className="p-1 bg-white border border-[#C4D3E3] rounded-sm disabled:opacity-40 cursor-pointer" title="Redo (Ctrl+Y)"><Redo2 className="w-3 h-3" /></button>
          <button type="button" onClick={handleSaveProjectJson} className="px-1.5 py-0.5 bg-white border border-[#C4D3E3] rounded-sm text-[9.5px] font-bold flex items-center gap-1 cursor-pointer" title="Save .tensora-bim.json"><Save className="w-3 h-3" /> Save</button>
          <button type="button" onClick={() => projectLoadRef.current?.click()} className="px-1.5 py-0.5 bg-white border border-[#C4D3E3] rounded-sm text-[9.5px] font-bold cursor-pointer">Load</button>
          <input ref={projectLoadRef} type="file" accept=".json" onChange={handleLoadProjectJson} className="hidden" />
          <button type="button" onClick={handleExportIfc4} className="px-2 py-0.5 bg-[#004A99] text-white rounded-sm text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"><Download className="w-3 h-3" /> IFC4</button>
          <button type="button" onClick={() => handleExportGlb(true)} className="px-1.5 py-0.5 bg-white border border-[#C4D3E3] text-[#004A99] rounded-sm text-[9.5px] font-bold cursor-pointer">GLB</button>
          <button type="button" onClick={handleExportSamJson} className="px-1.5 py-0.5 bg-white border border-[#C4D3E3] rounded-sm text-[9.5px] font-bold cursor-pointer">SAM</button>
        </div>
      </div>

      {/* MODE 1: 3D MODEL WORKSPACE */}
      {studioMode === '3d' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-1.5 px-2.5 py-1 bg-[#F0F0F0] border-b border-[#D1D1D1]">
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" onClick={() => setShowLeftPanel((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold flex items-center gap-0.5 cursor-pointer ${showLeftPanel ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]' : 'bg-white border-[#D1D1D1]'}`}><PanelLeftClose className="w-3 h-3" />Tree</button>
              <div className="flex items-center bg-white border border-[#D1D1D1] rounded-sm p-0.5 gap-0.5">
                {(['Iso', 'Top', 'Front', 'Back', 'Left', 'Right', 'Fit'] as const).map((p) => (
                  <button key={p} type="button" onClick={() => triggerPreset(p)} className="px-1 py-0.5 text-[9px] font-bold text-slate-600 hover:bg-[#E8F0FE] hover:text-[#004A99] rounded-sm cursor-pointer">{p === 'Fit' ? <Maximize2 className="w-3 h-3 inline" /> : p}</button>
                ))}
              </div>
              <button type="button" onClick={() => setProjection((p) => (p === 'perspective' ? 'orthographic' : 'perspective'))} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9px] font-bold cursor-pointer">{projection === 'perspective' ? 'Persp' : 'Ortho'}</button>
              <div className="flex items-center bg-white border border-[#D1D1D1] rounded-sm p-0.5 gap-0.5">
                <button type="button" onClick={() => setActiveTool('select')} className={`px-1.5 py-0.5 text-[9px] font-bold rounded-sm cursor-pointer ${activeTool === 'select' ? 'bg-[#004A99] text-white' : 'text-slate-600'}`}>Pick</button>
                <button type="button" onClick={() => { setActiveTool('measure'); setMeasurePoints([]); }} className={`px-1.5 py-0.5 text-[9px] font-bold rounded-sm cursor-pointer flex items-center gap-0.5 ${activeTool === 'measure' ? 'bg-[#004A99] text-white' : 'text-slate-600'}`}><Ruler className="w-3 h-3" />Meas</button>
              </div>
              <button type="button" disabled={!selectedElementId} onClick={handleIsolateSelected} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9px] font-bold disabled:opacity-40 cursor-pointer" title="Isolate selected (I)">Isolate</button>
              <button type="button" disabled={!selectedElementId} onClick={handleHideSelected} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9px] font-bold disabled:opacity-40 cursor-pointer" title="Hide selected (H)">Hide</button>
              <button type="button" onClick={handleShowAll} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9px] font-bold cursor-pointer" title="Show all (Shift+H)">All</button>
              <select value={colorMode} onChange={(e) => setColorMode(e.target.value as BimColorMode)} className="bg-white border border-[#D1D1D1] rounded-sm text-[9.5px] font-bold text-[#004A99] py-0.5 px-1 cursor-pointer">
                <option value="category">Color: Category</option>
                <option value="material">Color: Material</option>
                <option value="storey">Color: Storey</option>
                <option value="designRatio">Color: Design U.C.</option>
                <option value="clash">Color: Clashes</option>
                <option value="asBuilt">Color: As-Built (LOD 500)</option>
              </select>
              <div className="flex items-center gap-1 bg-white border border-[#D1D1D1] rounded-sm px-1 py-0.5">
                <Layers className="w-3 h-3 text-slate-500" />
                <input type="range" min="0" max="2" step="0.05" value={explodeFactor} onChange={(e) => setExplodeFactor(parseFloat(e.target.value))} className="w-11 h-1 accent-[#004A99]" title="Explode Storeys" />
              </div>
              <div className="relative">
                <button type="button" onClick={() => { setShowSectionMenu((v) => !v); setShowSunMenu(false); }} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-bold flex items-center gap-0.5 cursor-pointer ${sectionCut.xEnabled || sectionCut.yEnabled || sectionCut.zEnabled ? 'bg-rose-50 border-rose-400 text-rose-800' : 'bg-white border-[#D1D1D1]'}`}><Scissors className="w-3 h-3" />Cut</button>
                {showSectionMenu && (
                  <div className="absolute left-0 top-full mt-1 bg-white border border-[#D1D1D1] shadow-xl rounded-sm p-2 w-56 z-40 space-y-1.5">
                    <div className="flex justify-between font-bold text-[9.5px] text-[#004A99]"><span>3D Section Planes</span><button type="button" onClick={() => setSectionCut({ xEnabled: false, xValue: 0.5, xFlip: false, yEnabled: false, yValue: 0.5, yFlip: false, zEnabled: false, zValue: 0.5, zFlip: false })} className="text-rose-600 cursor-pointer">Reset</button></div>
                    {(['x', 'y', 'z'] as const).map((ax) => (
                      <div key={ax} className="space-y-0.5">
                        <div className="flex justify-between text-[9.5px]">
                          <label className="font-bold flex items-center gap-1"><input type="checkbox" checked={Boolean(sectionCut[`${ax}Enabled` as keyof BimSectionCut])} onChange={(e) => setSectionCut((p) => ({ ...p, [`${ax}Enabled`]: e.target.checked }))} /> {ax.toUpperCase()}-Cut</label>
                          <button type="button" onClick={() => setSectionCut((p) => ({ ...p, [`${ax}Flip`]: !p[`${ax}Flip` as keyof BimSectionCut] }))} className="text-[8.5px] px-1 border border-[#D1D1D1] rounded-xs cursor-pointer">Flip</button>
                        </div>
                        <input type="range" min="0" max="1" step="0.01" value={sectionCut[`${ax}Value` as keyof BimSectionCut] as number} onChange={(e) => setSectionCut((p) => ({ ...p, [`${ax}Value`]: parseFloat(e.target.value) }))} className="w-full accent-[#004A99]" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative">
                <button type="button" onClick={() => { setShowSunMenu((v) => !v); setShowSectionMenu(false); }} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-bold flex items-center gap-0.5 cursor-pointer ${sunEnabled ? 'bg-amber-50 border-amber-400 text-amber-800' : 'bg-white border-[#D1D1D1]'}`}><Sun className="w-3 h-3" />Sun</button>
                {showSunMenu && (
                  <div className="absolute left-0 top-full mt-1 bg-white border border-[#D1D1D1] shadow-xl rounded-sm p-2 w-52 z-40 space-y-1.5 text-[9.5px]">
                    <label className="font-bold flex items-center gap-1"><input type="checkbox" checked={sunEnabled} onChange={(e) => setSunEnabled(e.target.checked)} /> Enable Sun Shadows</label>
                    <div><span>Azimuth: {sunAzimuth}°</span><input type="range" min="0" max="360" value={sunAzimuth} onChange={(e) => setSunAzimuth(parseInt(e.target.value, 10))} className="w-full accent-amber-600" /></div>
                    <div><span>Elevation: {sunElevation}°</span><input type="range" min="8" max="85" value={sunElevation} onChange={(e) => setSunElevation(parseInt(e.target.value, 10))} className="w-full accent-amber-600" /></div>
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setXrayMode((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${xrayMode ? 'bg-cyan-50 border-cyan-400 text-cyan-900' : 'bg-white border-[#D1D1D1]'}`}>X-Ray</button>
              <button type="button" onClick={() => setShowRebar((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${showRebar ? 'bg-rose-50 border-rose-400 text-rose-800' : 'bg-white border-[#D1D1D1]'}`}>Rebar</button>
              <button type="button" onClick={() => setShowConnections((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${showConnections ? 'bg-slate-200 border-slate-400' : 'bg-white border-[#D1D1D1]'}`}>Conn</button>
              <button type="button" onClick={() => setShowLevels((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${showLevels ? 'bg-blue-50 border-blue-400 text-[#004A99]' : 'bg-white border-[#D1D1D1]'}`}>Levels</button>
              <button type="button" onClick={() => setShowEdges((v) => !v)} className={`px-1 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${showEdges ? 'bg-slate-200 border-slate-400' : 'bg-white border-[#D1D1D1]'}`}>Edges</button>
              <button type="button" onClick={() => setShowGrid((v) => !v)} className={`px-1 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${showGrid ? 'bg-slate-200 border-slate-400' : 'bg-white border-[#D1D1D1]'}`}>Grid</button>
              <button type="button" onClick={() => setShowSpaces((v) => !v)} className={`px-1 py-0.5 rounded-sm border text-[9px] font-bold cursor-pointer ${showSpaces ? 'bg-purple-50 border-purple-300 text-purple-800' : 'bg-white border-[#D1D1D1]'}`}>Spaces</button>
              <button type="button" onClick={handleScreenshot} className="p-1 bg-white border border-[#D1D1D1] rounded-sm cursor-pointer" title="Capture PNG Screenshot"><Camera className="w-3 h-3" /></button>
            </div>
            <button type="button" onClick={() => setShowRightPanel((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold flex items-center gap-0.5 cursor-pointer ${showRightPanel ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]' : 'bg-white border-[#D1D1D1]'}`}>Insp<PanelRightClose className="w-3 h-3" /></button>
          </div>

          {measureSummary && (
            <div className="flex items-center justify-between bg-amber-50 border-b border-amber-300 px-3 py-0.5 font-mono text-[9.5px] text-amber-900">
              <span>
                <strong>Seg: {measureSummary.lastDist.toFixed(3)} m</strong> · Total ({measureSummary.count} pts): <strong>{measureSummary.totalLen.toFixed(3)} m</strong>
                {measureSummary.area > 0.01 && <> · Poly Area: <strong>{measureSummary.area.toFixed(2)} m²</strong></>}
                {' '}· ΔX {measureSummary.dx.toFixed(2)}, ΔY {measureSummary.dy.toFixed(2)}, ΔZ {measureSummary.dz.toFixed(2)}
              </span>
              <button type="button" onClick={() => setMeasurePoints([])} className="text-rose-700 font-bold cursor-pointer">Clear</button>
            </div>
          )}

          <div className="flex-1 flex min-h-0 min-w-0 overflow-hidden relative">
            {showLeftPanel && (
              <aside className="w-52 lg:w-60 xl:w-64 bg-white border-r border-[#D1D1D1] flex flex-col flex-shrink-0 min-h-0">
                <div className="grid grid-cols-3 border-b border-[#D1D1D1] bg-[#F0F0F0] text-[10px] font-bold">
                  {([['tree', 'Tree'], ['author', 'Author'], ['issues', `BCF (${issues.length})`]] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setLeftTab(id)} className={`py-1.5 border-b-2 cursor-pointer ${leftTab === id ? 'border-[#004A99] text-[#004A99] bg-white' : 'border-transparent text-slate-600'}`}>{label}</button>
                  ))}
                </div>

                {leftTab === 'tree' && (
                  <div className="flex-1 flex flex-col min-h-0 p-2 gap-2">
                    <input type="text" value={treeSearch} onChange={(e) => setTreeSearch(e.target.value)} placeholder="Search name, category, GlobalId..." className="w-full" />
                    <div className="flex flex-wrap gap-1 border-b border-[#EAEAEA] pb-2 max-h-24 overflow-y-auto">
                      {ALL_CATEGORIES.map((c) => {
                        const count = model.elements.filter((e) => e.category === c.id).length;
                        if (count === 0) return null;
                        const hidden = hiddenCategories.has(c.id);
                        return <button key={c.id} type="button" onClick={() => setHiddenCategories((p) => { const n = new Set(p); if (n.has(c.id)) n.delete(c.id); else n.add(c.id); return n; })} className={`px-1 py-0.5 rounded-sm border text-[8.5px] font-semibold cursor-pointer ${hidden ? 'bg-slate-100 text-slate-400 line-through' : 'bg-[#F0F5FA] border-[#BDD1E5] text-[#004A99]'}`}>{c.label} ({count})</button>;
                      })}
                    </div>
                    <div className="flex-1 overflow-y-auto space-y-1 text-[10px]">
                      <div className="font-bold text-[#004A99]">▾ {model.metadata.projectName}</div>
                      <div className="pl-2 font-semibold text-slate-600">▾ {model.metadata.buildingName}</div>
                      <div className="pl-3 space-y-1">
                        {model.storeys.map((st) => {
                          const isExp = expandedStoreys[st.id] ?? true;
                          const stHidden = hiddenStoreyIds.has(st.id);
                          const els = st.elementIds.map((eid) => model.elementMap.get(eid)).filter((e): e is BimElement => Boolean(e) && (!searchLower || e!.name.toLowerCase().includes(searchLower) || e!.category.toLowerCase().includes(searchLower) || e!.globalId.toLowerCase().includes(searchLower)));
                          return (
                            <div key={st.id} className="border border-[#EAEAEA] rounded-sm">
                              <div className="flex items-center justify-between bg-[#F9F9F9] px-1.5 py-1">
                                <button type="button" onClick={() => setExpandedStoreys((p) => ({ ...p, [st.id]: !isExp }))} className="flex items-center gap-1 font-bold truncate cursor-pointer">
                                  {isExp ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}<span className="truncate">{st.name}</span>
                                </button>
                                <div className="flex items-center gap-1">
                                  <span className="font-mono text-[8.5px] text-slate-400">{els.length}</span>
                                  <button type="button" onClick={() => setHiddenStoreyIds((p) => { const n = new Set(p); if (n.has(st.id)) n.delete(st.id); else n.add(st.id); return n; })} className="cursor-pointer">{stHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}</button>
                                </div>
                              </div>
                              {isExp && (
                                <div className="max-h-40 overflow-y-auto divide-y divide-[#F3F3F3]">
                                  {els.map((el) => (
                                    <div key={el.id} className={`flex items-center justify-between px-1.5 py-0.5 cursor-pointer ${selectedElementId === el.id ? 'bg-[#E8F0FE] text-[#004A99] font-bold' : 'hover:bg-slate-50'}`} onClick={() => { focusOnElement(el); setRightTab('props'); }}>
                                      <span className={`truncate ${hiddenElementIds.has(el.id) ? 'line-through text-slate-400' : ''}`}><span className="text-[8px] font-mono text-slate-400 mr-1">{el.category.replace('Ifc', '').slice(0, 3).toUpperCase()}</span>{el.name}</span>
                                      <button type="button" onClick={(ev) => { ev.stopPropagation(); setManuallyHiddenIds((p) => { const n = new Set(p); if (n.has(el.id)) n.delete(el.id); else n.add(el.id); return n; }); }} className="cursor-pointer text-slate-400">{manuallyHiddenIds.has(el.id) ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}</button>
                                    </div>
                                  ))}
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}

                {leftTab === 'author' && (
                  <div className="flex-1 overflow-y-auto p-2 space-y-2 text-[9.5px]">
                    <div className="grid grid-cols-2 gap-1">
                      <button type="button" onClick={handleAutoEncloseBuilding} className="py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Enclose @{archElev}m</button>
                      <button type="button" onClick={handleAutoRouteMep} className="py-1 bg-cyan-700 text-white font-bold rounded-sm cursor-pointer">+ Auto-MEP @{archElev}m</button>
                    </div>
                    <form onSubmit={handleAddArchElement} className="space-y-1.5 border border-[#D1D1D1] rounded-sm p-2 bg-[#F9F9F9]">
                      <div className="grid grid-cols-2 gap-1">
                        <select value={archKind} onChange={(e) => setArchKind(e.target.value as BimArchElement['kind'])}>
                          <option value="wall">Wall (Layered)</option>
                          <option value="curtainWall">Curtain Wall</option>
                          <option value="roof">Roof</option>
                          <option value="stair">Stair</option>
                          <option value="pile">Pile</option>
                          <option value="door">Door (Hosted)</option>
                          <option value="window">Window (Hosted)</option>
                          <option value="space">Room / Space</option>
                          <option value="duct">HVAC Duct (MEP)</option>
                          <option value="pipe">Pipe (MEP)</option>
                          <option value="cableTray">Cable Tray (MEP)</option>
                          <option value="airTerminal">Air Diffuser (MEP)</option>
                        </select>
                        <select value={archElev} onChange={(e) => setArchElev(parseFloat(e.target.value))}>
                          {model.storeys.map((st) => <option key={st.id} value={st.elevation}>{st.elevation.toFixed(2)} m</option>)}
                        </select>
                      </div>
                      <input type="text" value={archName} onChange={(e) => setArchName(e.target.value)} placeholder="Name / Mark" className="w-full" />
                      {archKind === 'wall' && (
                        <select value={archAssemblyId} onChange={(e) => setArchAssemblyId(e.target.value)} className="w-full">
                          {bimAssemblies.filter((a) => a.appliesTo === 'Wall').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      )}
                      {(archKind === 'duct' || archKind === 'pipe' || archKind === 'cableTray' || archKind === 'airTerminal') && (
                        <div className="grid grid-cols-2 gap-1">
                          <select value={archMepSystem} onChange={(e) => setArchMepSystem(e.target.value as NonNullable<BimArchElement['mepSystem']>)}>
                            <option value="HVAC Supply">HVAC Supply</option>
                            <option value="HVAC Return">HVAC Return</option>
                            <option value="Fire Sprinkler">Fire Sprinkler</option>
                            <option value="Domestic Water">Domestic Water</option>
                            <option value="Sanitary">Sanitary</option>
                            <option value="Electrical Tray">Electrical Tray</option>
                          </select>
                          <input type="number" step="0.05" value={archMepSize} onChange={(e) => setArchMepSize(e.target.value)} placeholder="Size/Dia (m)" />
                          <input type="number" step="0.1" value={archMepElevOff} onChange={(e) => setArchMepElevOff(e.target.value)} placeholder="Elev offset (m)" className="col-span-2" />
                        </div>
                      )}
                      {archKind !== 'door' && archKind !== 'window' && (
                        <div className="grid grid-cols-2 gap-1">
                          <input type="number" step="0.5" value={archX1} onChange={(e) => setArchX1(e.target.value)} placeholder="X1 / Origin" />
                          <input type="number" step="0.5" value={archZ1} onChange={(e) => setArchZ1(e.target.value)} placeholder="Z1 / Origin" />
                          {archKind !== 'pile' && archKind !== 'stair' && archKind !== 'airTerminal' && (
                            <>
                              <input type="number" step="0.5" value={archX2} onChange={(e) => setArchX2(e.target.value)} placeholder="X2" />
                              <input type="number" step="0.5" value={archZ2} onChange={(e) => setArchZ2(e.target.value)} placeholder="Z2" />
                            </>
                          )}
                        </div>
                      )}
                      {archKind === 'roof' && (
                        <div className="grid grid-cols-3 gap-1">
                          <select value={archRoofStyle} onChange={(e) => setArchRoofStyle(e.target.value as 'flat' | 'gable' | 'shed')}><option value="gable">Gable</option><option value="shed">Shed</option><option value="flat">Flat</option></select>
                          <input type="number" step="0.1" value={archRoofPitch} onChange={(e) => setArchRoofPitch(e.target.value)} title="Pitch height" />
                          <input type="number" step="0.1" value={archRoofOverhang} onChange={(e) => setArchRoofOverhang(e.target.value)} title="Overhang" />
                        </div>
                      )}
                      {archKind === 'stair' && (
                        <div className="grid grid-cols-3 gap-1">
                          <select value={archStairShape} onChange={(e) => setArchStairShape(e.target.value as 'straight' | 'l-shape' | 'u-shape')}><option value="straight">Straight</option><option value="l-shape">L-Shape</option><option value="u-shape">U-Shape</option></select>
                          <input type="number" step="0.1" value={archStairWidth} onChange={(e) => setArchStairWidth(e.target.value)} title="Width" />
                          <input type="number" step="0.2" value={archStairRun} onChange={(e) => setArchStairRun(e.target.value)} title="Run" />
                        </div>
                      )}
                      {archKind === 'pile' && (
                        <div className="grid grid-cols-2 gap-1">
                          <input type="number" step="0.05" value={archPileDia} onChange={(e) => setArchPileDia(e.target.value)} placeholder="Dia (m)" />
                          <input type="number" step="0.5" value={archPileLen} onChange={(e) => setArchPileLen(e.target.value)} placeholder="Length (m)" />
                        </div>
                      )}
                      {(archKind === 'door' || archKind === 'window') && (
                        <>
                          <select value={archHostWallId || hostableWalls[0]?.id || ''} onChange={(e) => setArchHostWallId(e.target.value)} className="w-full">
                            {hostableWalls.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
                          </select>
                          <div className="grid grid-cols-2 gap-1">
                            <input type="number" step="0.1" value={archOffset} onChange={(e) => setArchOffset(e.target.value)} placeholder="Offset" />
                            <input type="number" step="0.1" value={archOpWidth} onChange={(e) => setArchOpWidth(e.target.value)} placeholder="Width" />
                            <input type="number" step="0.1" value={archOpHeight} onChange={(e) => setArchOpHeight(e.target.value)} placeholder="Height" />
                            {archKind === 'window' && <input type="number" step="0.1" value={archSill} onChange={(e) => setArchSill(e.target.value)} placeholder="Sill" />}
                          </div>
                        </>
                      )}
                      <button type="submit" className="w-full py-1 bg-emerald-700 text-white font-bold rounded-sm flex items-center justify-center gap-1 cursor-pointer"><Plus className="w-3 h-3" /> Add {archKind}</button>
                    </form>
                    <div className="space-y-1">
                      <div className="font-bold text-slate-600 uppercase text-[9px]">Authored / MEP ({archElements.length})</div>
                      {archElements.map((a) => (
                        <div key={a.id} className="flex items-center justify-between border border-[#EAEAEA] bg-white rounded-sm px-1.5 py-0.5">
                          <button type="button" onClick={() => { const el = model.elementMap.get(`BIM_${a.id}`); if (el) { focusOnElement(el); setRightTab('props'); } }} className="truncate text-left cursor-pointer hover:text-[#004A99] font-semibold">
                            <span className="font-mono text-[8px] text-slate-400 mr-1">{a.kind.slice(0, 4).toUpperCase()}</span>{a.name}
                          </button>
                          <button type="button" onClick={() => handleDeleteArchElement(a.id)} className="text-rose-600 cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {leftTab === 'issues' && (
                  <div className="flex-1 flex flex-col min-h-0 p-2 gap-1.5 text-[9.5px]">
                    <form onSubmit={handleCreateIssue} className="space-y-1 border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2">
                      <input type="text" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} placeholder="Issue title..." className="w-full" />
                      <input type="text" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} placeholder="Description..." className="w-full" />
                      <div className="grid grid-cols-2 gap-1">
                        <select value={issuePriority} onChange={(e) => setIssuePriority(e.target.value as BimIssue['priority'])}><option value="Critical">Critical</option><option value="High">High</option><option value="Normal">Normal</option><option value="Low">Low</option></select>
                        <select value={issueType} onChange={(e) => setIssueType(e.target.value as BimIssue['type'])}><option value="Coordination">Coord</option><option value="Clash">Clash</option><option value="Design">Design</option><option value="IDS">IDS</option><option value="RFI">RFI</option></select>
                      </div>
                      <input type="text" value={issueAssignee} onChange={(e) => setIssueAssignee(e.target.value)} placeholder="Assignee" className="w-full" />
                      <div className="flex gap-1">
                        <button type="submit" className="flex-1 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Log</button>
                        <button type="button" disabled={issues.length === 0} onClick={() => downloadTextFile(exportIssuesToBcfJson(issues, model.metadata.projectName), 'Tensora_Issues.bcf.json', 'application/json')} className="px-1.5 py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm disabled:opacity-40 cursor-pointer">Export</button>
                        <button type="button" onClick={() => bcfInputRef.current?.click()} className="px-1.5 py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">Import</button>
                        <input ref={bcfInputRef} type="file" accept=".json" onChange={handleImportBcf} className="hidden" />
                      </div>
                    </form>
                    <select value={issueFilter} onChange={(e) => setIssueFilter(e.target.value)} className="w-full">
                      <option value="ALL">All ({issues.length})</option><option value="Open">Open</option><option value="In Progress">In Progress</option><option value="Resolved">Resolved</option><option value="Closed">Closed</option>
                    </select>
                    <div className="flex-1 overflow-y-auto space-y-1">
                      {filteredIssues.map((iss) => (
                        <div key={iss.id} className="border border-[#D1D1D1] bg-white rounded-sm p-1.5 space-y-1">
                          <div className="flex justify-between gap-1">
                            <button type="button" onClick={() => { if (iss.viewpoint) setFocusRequest({ id: reqSeqRef.current++, position: iss.viewpoint.position, target: iss.viewpoint.target }); if (iss.elementIds[0]) setSelectedElementId(iss.elementIds[0]); }} className="font-bold text-left text-[#004A99] hover:underline cursor-pointer">{iss.title}</button>
                            <button type="button" onClick={() => setIssues((p) => p.filter((x) => x.id !== iss.id))} className="text-rose-500 cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                          </div>
                          <div className="flex justify-between">
                            <span className="px-1 bg-slate-100 rounded-xs text-[8px] font-bold">{iss.priority} · {iss.type}</span>
                            <select value={iss.status} onChange={(e) => setIssues((p) => p.map((x) => (x.id === iss.id ? { ...x, status: e.target.value as BimIssue['status'] } : x)))} className="text-[8.5px] p-0.5"><option value="Open">Open</option><option value="In Progress">In Progress</option><option value="Resolved">Resolved</option><option value="Closed">Closed</option></select>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </aside>
            )}

            <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
              {adapter.status.kind === 'external-viewer-iframe' && adapter.status.endpointOrUrl ? (
                <div className="flex-1 flex flex-col min-h-0 bg-slate-900">
                  <div className="flex items-center justify-between px-3 py-1.5 bg-[#004A99] text-white text-[10px]">
                    <span className="font-bold">External WebGPU Viewer: {adapter.status.endpointOrUrl}</span>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={handleSendIfcToExternalViewer} className="px-2 py-0.5 bg-white text-[#004A99] font-bold rounded-sm cursor-pointer">Push IFC4</button>
                      <button type="button" onClick={() => setAdapter(createBuiltinAdapter())} className="px-2 py-0.5 bg-rose-600 text-white font-bold rounded-sm cursor-pointer">Back</button>
                    </div>
                  </div>
                  <iframe ref={externalIframeRef} src={adapter.status.endpointOrUrl} title="External WebGPU BIM Viewer" className="flex-1 w-full border-0 bg-white" sandbox="allow-scripts allow-same-origin allow-downloads" />
                </div>
              ) : (
                <BimViewport3D
                  model={model} gridSettings={gridSettings} hiddenElementIds={hiddenElementIds}
                  selectedElementId={selectedElementId} onSelectElement={(id) => { setSelectedElementId(id); if (id) setRightTab('props'); }}
                  colorMode={colorMode} showEdges={showEdges} showGrid={showGrid} showSpaces={showSpaces} showClashMarkers={showClashMarkers}
                  clashes={visibleClashes} explodeFactor={explodeFactor} sectionCut={sectionCut} projection={projection} activeTool={activeTool}
                  measurePoints={measurePoints} onAddMeasurePoint={(pt) => setMeasurePoints((prev) => [...prev, pt])}
                  presetRequest={presetRequest} focusRequest={focusRequest}
                  cameraApiRef={cameraApiRef} screenshotApiRef={screenshotApiRef} exportModelRef={exportModelRef}
                  showRebar={showRebar} showConnections={showConnections} showLevels={showLevels}
                  xrayMode={xrayMode} sunEnabled={sunEnabled} sunAzimuth={sunAzimuth} sunElevation={sunElevation}
                  activePhaseMax={activePhaseMax}
                  targetLod={targetLod}
                />
              )}

              {/* 4D CONSTRUCTION SEQUENCING BAR */}
              <div className="flex items-center gap-2 px-3 py-1 bg-[#F9F9F9] border-t border-[#D1D1D1] text-[9.5px]">
                <button
                  type="button"
                  onClick={() => {
                    if (!isPlaying4D && activePhaseMax >= 6) setActivePhaseMax(1);
                    setIsPlaying4D((v) => !v);
                  }}
                  className="px-1.5 py-0.5 bg-[#004A99] text-white font-bold rounded-sm flex items-center gap-1 cursor-pointer"
                >
                  {isPlaying4D ? <Pause className="w-2.5 h-2.5" /> : <Play className="w-2.5 h-2.5" />} 4D Vertical
                </button>
                <input
                  type="range"
                  min="1"
                  max="6"
                  step="1"
                  value={activePhaseMax}
                  onChange={(e) => { setIsPlaying4D(false); setActivePhaseMax(parseInt(e.target.value, 10)); }}
                  className="flex-1 max-w-xs accent-[#004A99] cursor-pointer"
                />
                <span className="font-bold text-[#004A99]">
                  {CONSTRUCTION_PHASES.find((p) => p.order === activePhaseMax)?.label}
                </span>
                <span className="text-slate-400 ml-auto hidden md:inline font-mono">
                  Shortcuts: F=Fit · I=Isolate · H=Hide · Shift+H=All · Ctrl+Z/Y=Undo/Redo · Del=Delete
                </span>
              </div>
            </div>

            {showRightPanel && (
              <aside className="w-56 lg:w-64 xl:w-72 bg-white border-l border-[#D1D1D1] flex flex-col flex-shrink-0 min-h-0">
                <div className="grid grid-cols-4 border-b border-[#D1D1D1] bg-[#F0F0F0] text-[9.5px] font-bold">
                  {([['props', 'Props'], ['clashes', `Clash${visibleClashes.length ? `(${visibleClashes.length})` : ''}`], ['ids', 'IDS'], ['exchange', 'Xchg']] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setRightTab(id)} className={`py-1.5 border-b-2 cursor-pointer ${rightTab === id ? 'border-[#004A99] text-[#004A99] bg-white' : 'border-transparent text-slate-600'}`}>{label}</button>
                  ))}
                </div>
                <div className="flex-1 overflow-y-auto p-2.5 space-y-2 text-[9.5px]">
                  {/* PROPERTIES & INLINE EDITOR */}
                  {rightTab === 'props' && (
                    selectedElement ? (
                      <>
                        <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2 space-y-1">
                          <div className="flex justify-between gap-1">
                            <span className="font-bold text-[#004A99] truncate">{selectedElement.name}</span>
                            <span className="px-1 bg-white border border-[#BDD1E5] rounded-xs font-mono text-[8px]">{selectedElement.category}</span>
                          </div>
                          <div className="flex justify-between font-mono text-[8.5px] text-slate-600">
                            <span className="truncate">{selectedElement.globalId}</span>
                            <button type="button" onClick={() => { navigator.clipboard?.writeText(selectedElement.globalId); setCopiedGuid(true); setTimeout(() => setCopiedGuid(false), 1200); }} className="text-[#004A99] cursor-pointer"><Copy className="w-2.5 h-2.5 inline" /> {copiedGuid ? 'OK' : 'GUID'}</button>
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[9px] pt-1 border-t border-[#BDD1E5]">
                            <div>LOD: <strong className="text-emerald-700">LOD {selectedElement.lodLevel ?? targetLod}</strong></div>
                            <div>Phase: <strong>{selectedElement.phase?.split('-')[1] || '3'}</strong></div>
                            <div>Disc: <strong>{selectedElement.discipline}</strong></div>
                            <div>Fire: <strong>{selectedElement.fireRating || 'N/A'}</strong></div>
                            <div className="col-span-2 truncate">Mat: <strong>{selectedElement.materialName}</strong></div>
                          </div>
                          <div className="flex gap-1 pt-1">
                            {(selectedElement.linkedFrameId || selectedElement.linkedSlabId || selectedElement.linkedJointId) && onJumpToStructuralMember && (
                              <button type="button" onClick={() => onJumpToStructuralMember({ frameId: selectedElement.linkedFrameId, slabId: selectedElement.linkedSlabId, jointId: selectedElement.linkedJointId })} className="flex-1 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">Open in Structural</button>
                            )}
                            {selectedArch && (
                              <>
                                <button type="button" onClick={handleDuplicateSelectedArch} className="px-2 py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">Clone</button>
                                <button type="button" onClick={() => handleDeleteArchElement(selectedArch.id)} className="px-2 py-1 bg-rose-600 text-white font-bold rounded-sm cursor-pointer">Del</button>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Inline Property Editor for Authored Arch/MEP elements */}
                        {selectedArch && (
                          <div className="border border-emerald-200 bg-emerald-50/40 rounded-sm p-2 space-y-1.5">
                            <div className="font-bold text-emerald-900 uppercase text-[9px]">Inline Element Editor</div>
                            <input type="text" value={selectedArch.name} onChange={(e) => handlePatchSelectedArch({ name: e.target.value })} className="w-full" />
                            <div className="grid grid-cols-2 gap-1">
                              <select value={selectedArch.phase || '4-Envelope'} onChange={(e) => handlePatchSelectedArch({ phase: e.target.value as ConstructionPhase })}>
                                {CONSTRUCTION_PHASES.map((cp) => <option key={cp.id} value={cp.id}>{cp.label}</option>)}
                              </select>
                              <input type="text" value={selectedArch.fireRating || ''} onChange={(e) => handlePatchSelectedArch({ fireRating: e.target.value })} placeholder="Fire Rating" />
                              {(selectedArch.kind === 'wall' || selectedArch.kind === 'curtainWall' || selectedArch.kind === 'space') && (
                                <>
                                  <div><label className="text-[8.5px] text-slate-500 block">Height (m)</label><input type="number" step="0.1" value={selectedArch.height ?? selectedArch.spaceHeight ?? 3.2} onChange={(e) => handlePatchSelectedArch(selectedArch.kind === 'space' ? { spaceHeight: parseFloat(e.target.value) || 3 } : { height: parseFloat(e.target.value) || 3.2 })} className="w-full" /></div>
                                  {selectedArch.kind !== 'space' && <div><label className="text-[8.5px] text-slate-500 block">Thick (m)</label><input type="number" step="0.01" value={selectedArch.thickness ?? 0.23} onChange={(e) => handlePatchSelectedArch({ thickness: parseFloat(e.target.value) || 0.2 })} className="w-full" /></div>}
                                </>
                              )}
                              {selectedArch.kind === 'roof' && (
                                <>
                                  <select value={selectedArch.roofStyle || 'flat'} onChange={(e) => handlePatchSelectedArch({ roofStyle: e.target.value as 'flat' | 'gable' | 'shed' })}><option value="flat">Flat</option><option value="gable">Gable</option><option value="shed">Shed</option></select>
                                  <input type="number" step="0.1" value={selectedArch.roofPitchHeight ?? 1.5} onChange={(e) => handlePatchSelectedArch({ roofPitchHeight: parseFloat(e.target.value) || 1.2 })} />
                                </>
                              )}
                              {selectedArch.kind === 'stair' && (
                                <>
                                  <select value={selectedArch.stairShape || 'straight'} onChange={(e) => handlePatchSelectedArch({ stairShape: e.target.value as 'straight' | 'l-shape' | 'u-shape' })}><option value="straight">Straight</option><option value="l-shape">L-Shape</option><option value="u-shape">U-Shape</option></select>
                                  <input type="number" step="0.1" value={selectedArch.stairWidth ?? 1.2} onChange={(e) => handlePatchSelectedArch({ stairWidth: parseFloat(e.target.value) || 1.2 })} />
                                </>
                              )}
                              {(selectedArch.kind === 'door' || selectedArch.kind === 'window') && (
                                <>
                                  <div><label className="text-[8.5px] text-slate-500 block">Offset (m)</label><input type="number" step="0.1" value={selectedArch.offsetAlongWall ?? 1.5} onChange={(e) => handlePatchSelectedArch({ offsetAlongWall: parseFloat(e.target.value) || 1 })} className="w-full" /></div>
                                  <div><label className="text-[8.5px] text-slate-500 block">Width (m)</label><input type="number" step="0.1" value={selectedArch.width ?? 1.2} onChange={(e) => handlePatchSelectedArch({ width: parseFloat(e.target.value) || 1 })} className="w-full" /></div>
                                </>
                              )}
                              {targetLod >= 500 && (
                                <>
                                  <div><label className="text-[8.5px] text-slate-500 block">Asset Tag (500)</label><input type="text" value={selectedArch.assetTag ?? selectedElement.asBuilt?.assetTag ?? ''} onChange={(e) => handlePatchSelectedArch({ assetTag: e.target.value })} className="w-full font-mono" /></div>
                                  <div><label className="text-[8.5px] text-slate-500 block">Manufacturer</label><input type="text" value={selectedArch.manufacturer ?? selectedElement.asBuilt?.manufacturer ?? ''} onChange={(e) => handlePatchSelectedArch({ manufacturer: e.target.value })} className="w-full" /></div>
                                  <div><label className="text-[8.5px] text-slate-500 block">QA Status</label><select value={selectedArch.inspectionStatus ?? selectedElement.asBuilt?.inspectionStatus ?? 'Verified'} onChange={(e) => handlePatchSelectedArch({ inspectionStatus: e.target.value as 'Verified' | 'Deviation' | 'Pending' })} className="w-full"><option value="Verified">Verified</option><option value="Deviation">Deviation</option><option value="Pending">Pending</option></select></div>
                                  <div><label className="text-[8.5px] text-slate-500 block">Dev (mm)</label><input type="number" step="0.5" value={selectedArch.deviationMm ?? selectedElement.asBuilt?.deviationMm ?? 0} onChange={(e) => handlePatchSelectedArch({ deviationMm: parseFloat(e.target.value) || 0 })} className="w-full font-mono" /></div>
                                </>
                              )}
                            </div>
                          </div>
                        )}

                        {selectedElement.propertySets.map((ps) => (
                          <div key={ps.name} className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                            <div className="bg-[#F0F0F0] px-2 py-0.5 font-bold text-[#004A99] text-[9px] border-b border-[#D1D1D1]">{ps.name}</div>
                            <table className="w-full text-[9px] font-mono">
                              <tbody>
                                {Object.entries(ps.properties).map(([k, v]) => (
                                  <tr key={k} className="border-b border-[#F3F3F3] last:border-b-0"><td className="px-1.5 py-0.5 text-slate-500 font-sans w-1/2">{k}</td><td className="px-1.5 py-0.5 text-right font-semibold">{String(v)}</td></tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </>
                    ) : (
                      <div className="space-y-2.5">
                        <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2 space-y-1.5">
                          <div className="font-bold text-[#004A99] uppercase text-[9.5px]">Project Metadata</div>
                          <input type="text" value={projectName} onChange={(e) => setProjectName(e.target.value)} placeholder="Project Name" className="w-full" />
                          <input type="text" value={siteName} onChange={(e) => setSiteName(e.target.value)} placeholder="Site Name" className="w-full" />
                          <input type="text" value={buildingName} onChange={(e) => setBuildingName(e.target.value)} placeholder="Building Name" className="w-full" />
                          <input type="text" value={authorName} onChange={(e) => setAuthorName(e.target.value)} placeholder="Author" className="w-full" />
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 font-mono text-[9.5px]">
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">Elements</div><strong>{model.stats.totalElements}</strong></div>
                          <div className="bg-emerald-50 p-1.5 border border-emerald-200 rounded-sm"><div className="text-[8.5px] text-emerald-700 font-sans">Target LOD</div><strong className="text-emerald-900">LOD {model.stats.targetLod}</strong></div>
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">MEP Items</div><strong>{model.stats.mepCount}</strong></div>
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">Concrete</div><strong>{model.stats.totalConcreteM3} m³</strong></div>
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">Steel / Rebar</div><strong>{model.stats.totalSteelKg} / {model.stats.totalRebarKg} kg</strong></div>
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">As-Built QA</div><strong>{model.stats.verifiedAsBuiltCount}/{model.stats.assetTaggedCount}</strong></div>
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">Carbon</div><strong>{(model.stats.totalEmbodiedCarbonKgCO2e / 1000).toFixed(2)} t</strong></div>
                          <div className="bg-slate-50 p-1.5 border border-[#D1D1D1] rounded-sm"><div className="text-[8.5px] text-slate-500 font-sans">Est. Cost (5D)</div><strong>₹{(model.stats.totalEstimatedCostINR / 1e5).toFixed(2)} L</strong></div>
                        </div>
                      </div>
                    )
                  )}

                  {/* CLASH DETECTION + MATRIX */}
                  {rightTab === 'clashes' && (
                    <div className="space-y-2">
                      <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Clash Check & Matrix</div>
                        <div className="grid grid-cols-2 gap-1">
                          <div><label className="text-[8.5px] text-slate-500 block">Tol (mm)</label><input type="number" min="5" value={clashTolMm} onChange={(e) => setClashTolMm(Math.max(5, parseInt(e.target.value, 10) || 25))} className="w-full" /></div>
                          <div><label className="text-[8.5px] text-slate-500 block">Clear (mm)</label><input type="number" min="0" value={clashClearanceMm} onChange={(e) => setClashClearanceMm(Math.max(0, parseInt(e.target.value, 10) || 0))} className="w-full" /></div>
                        </div>
                        <label className="flex items-center gap-1 text-[9px]"><input type="checkbox" checked={includeStructJoints} onChange={(e) => setIncludeStructJoints(e.target.checked)} /> Include beam/col nodes</label>
                        <label className="flex items-center gap-1 text-[9px]"><input type="checkbox" checked={hideApprovedClashes} onChange={(e) => setHideApprovedClashes(e.target.checked)} /> Hide Approved / Resolved</label>
                        <button type="button" onClick={handleRunClashes} className="w-full py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">Run Clash Check</button>
                      </div>
                      {clashMatrix.categories.length > 0 && (
                        <div className="border border-[#D1D1D1] rounded-sm overflow-x-auto bg-white">
                          <table className="w-full text-[8px] font-mono border-collapse">
                            <thead>
                              <tr className="bg-slate-100"><th className="p-1 text-left">×</th>{clashMatrix.categories.map((c) => <th key={c} className="p-1">{c.replace('Ifc', '').slice(0, 4)}</th>)}</tr>
                            </thead>
                            <tbody>
                              {clashMatrix.categories.map((r) => (
                                <tr key={r} className="border-t border-slate-100">
                                  <td className="p-1 font-bold bg-slate-50">{r.replace('Ifc', '').slice(0, 4)}</td>
                                  {clashMatrix.categories.map((c) => {
                                    const n = clashMatrix.counts[r]?.[c] || 0;
                                    return <td key={c} className={`p-1 text-center ${n > 0 ? 'bg-rose-100 text-rose-800 font-bold' : 'text-slate-300'}`}>{n || '·'}</td>;
                                  })}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                      {visibleClashes.map((c) => (
                        <div key={c.id} className="border border-[#D1D1D1] bg-white rounded-sm p-1.5 space-y-1">
                          <div className="flex justify-between items-center gap-1">
                            <span className={`px-1 rounded-xs text-[8px] font-bold ${c.severity === 'Critical' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{c.severity} {c.penetrationDepthMm}mm</span>
                            <select value={c.status || 'Active'} onChange={(e) => setClashes((p) => p.map((x) => (x.id === c.id ? { ...x, status: e.target.value as BimClash['status'] } : x)))} className="text-[8px] p-0.5"><option value="Active">Active</option><option value="Approved">Approved</option><option value="Resolved">Resolved</option></select>
                            <button type="button" onClick={() => { setIssues((p) => [createIssueFromClash(c), ...p]); setLeftTab('issues'); }} className="text-[8.5px] text-[#004A99] font-bold cursor-pointer">+Iss</button>
                          </div>
                          <button type="button" onClick={() => { setColorMode('clash'); setShowClashMarkers(true); setSelectedElementId(c.elementAId); setFocusRequest({ id: reqSeqRef.current++, target: c.midpoint, radius: 1.6 }); }} className="text-left font-semibold hover:text-[#004A99] cursor-pointer block leading-snug">{c.pairLabel}: {c.elementAName} × {c.elementBName}</button>
                        </div>
                      ))}
                      {clashesRan && visibleClashes.length === 0 && <div className="p-2 bg-emerald-50 border border-emerald-200 rounded-sm text-emerald-800 font-bold text-center"><CheckCircle2 className="w-3.5 h-3.5 inline mr-1" /> Clean!</div>}
                    </div>
                  )}

                  {/* IDS RULES + XML EXPORT */}
                  {rightTab === 'ids' && (
                    <div className="space-y-2">
                      <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" /> IDS Validator ({idsRules.length} Rules)</div>
                        <div className="space-y-1 max-h-36 overflow-y-auto">
                          {idsRules.map((r) => <label key={r.id} className="flex items-start gap-1 text-[9px]"><input type="checkbox" checked={r.enabled} onChange={(e) => setIdsRules((p) => p.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} /><span><strong>{r.name}</strong></span></label>)}
                        </div>
                        <div className="flex gap-1">
                          <button type="button" onClick={handleRunIds} className="flex-1 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">Run Audit</button>
                          <button type="button" onClick={() => downloadTextFile(exportIdsXml(idsRules, projectName), 'Tensora_Spec.ids', 'application/xml')} className="px-2 py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer" title="Export buildingSMART IDS 1.0 XML">.ids XML</button>
                        </div>
                      </div>
                      {idsResults.length > 0 && <div className="flex justify-between px-2 py-1 bg-slate-50 border border-[#D1D1D1] rounded-sm font-bold"><span className="text-emerald-700">PASS: {idsPassedCount}</span><span className="text-rose-700">FAIL: {idsFailedCount}</span></div>}
                      {idsResults.map((res) => (
                        <div key={res.ruleId} className="border border-[#D1D1D1] bg-white rounded-sm p-1.5 space-y-0.5">
                          <div className="flex justify-between gap-1"><strong>{res.ruleName}</strong><span className={`px-1 rounded-xs text-[8px] font-bold ${res.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{res.status}</span></div>
                          <div className="text-[8.5px] text-slate-500">{res.message}</div>
                          {res.failedElementIds.length > 0 && <div className="flex flex-wrap gap-1 pt-0.5">{res.failedElementIds.slice(0, 6).map((fid) => { const el = model.elementMap.get(fid); return <button key={fid} type="button" onClick={() => el && focusOnElement(el)} className="px-1 bg-rose-50 border border-rose-200 text-rose-800 rounded-xs text-[8px] font-mono cursor-pointer">{el?.tag || fid}</button>; })}</div>}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* EXCHANGE, DIFF & WASM */}
                  {rightTab === 'exchange' && (
                    <div className="space-y-2">
                      <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1">
                        <div className="font-bold text-[#004A99] uppercase text-[9px] flex items-center gap-1"><FileCode2 className="w-3 h-3" /> Multi-Format Export</div>
                        <div className="grid grid-cols-2 gap-1">
                          <button type="button" onClick={handleExportIfc4} className="py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">IFC4 (.ifc)</button>
                          <button type="button" onClick={handleExportIfcx} className="py-1 bg-white border border-[#D1D1D1] text-[#004A99] font-bold rounded-sm cursor-pointer">IFCX (.ifcx)</button>
                          <button type="button" onClick={() => handleExportGlb(true)} className="py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">GLB (3D)</button>
                          <button type="button" onClick={() => handleExportGlb(false)} className="py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">glTF (JSON)</button>
                          <button type="button" onClick={handleExportObj} className="py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">OBJ Mesh</button>
                          <button type="button" onClick={handleExportSamJson} className="py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">SAM-JSON</button>
                          <button type="button" onClick={() => downloadTextFile(exportToCobieCsv(model), `${projectName.replace(/\s+/g, '_')}_COBie_LOD${targetLod}.csv`, 'text/csv')} className="col-span-2 py-1 bg-emerald-800 text-white font-bold rounded-sm cursor-pointer">COBie Handover CSV (LOD 500)</button>
                        </div>
                        <div className="grid grid-cols-2 gap-1 pt-1">
                          <button type="button" onClick={() => fileInputRef.current?.click()} className="py-1 bg-emerald-700 text-white font-bold rounded-sm cursor-pointer"><Upload className="w-2.5 h-2.5 inline" /> Import IFC</button>
                          <button type="button" onClick={() => ifcxInputRef.current?.click()} className="py-1 bg-emerald-600 text-white font-bold rounded-sm cursor-pointer"><Upload className="w-2.5 h-2.5 inline" /> Import IFCX</button>
                        </div>
                        <input ref={fileInputRef} type="file" accept=".ifc,.txt" onChange={handleImportIfc} className="hidden" />
                        <input ref={ifcxInputRef} type="file" accept=".ifcx,.json" onChange={handleImportIfcx} className="hidden" />
                        {importSummary && (
                          <div className="bg-white border border-[#D1D1D1] p-1 text-[8.5px] rounded-sm">
                            <div className="font-bold truncate">{importSummary.fileName}</div>
                            <div className="font-mono">{importSummary.schema} · {importSummary.elements} elems</div>
                            {importedElements.length > 0 && <button type="button" onClick={() => { setImportedElements([]); setImportSummary(null); }} className="text-rose-600 font-bold cursor-pointer">Clear Overlay</button>}
                          </div>
                        )}
                      </div>

                      {/* Revision Diff / Model Comparison */}
                      <div className="border border-amber-200 bg-amber-50/50 rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-amber-900 uppercase text-[9px] flex items-center gap-1"><GitCompare className="w-3 h-3" /> Revision Diff (Baseline)</div>
                        <button type="button" onClick={() => { setBaselineSnapshot(takeRevisionSnapshot(model, `Rev @ ${new Date().toLocaleTimeString()}`)); notify('Captured baseline revision snapshot.'); }} className="w-full py-1 bg-amber-700 text-white font-bold rounded-sm cursor-pointer">
                          {baselineSnapshot ? 'Update Baseline Snapshot' : 'Capture Baseline Snapshot'}
                        </button>
                        {diffResult && (
                          <div className="bg-white border border-amber-200 rounded-sm p-1.5 font-mono text-[8.5px] space-y-0.5">
                            <div className="font-sans font-bold text-slate-700">vs {diffResult.baselineLabel}</div>
                            <div className="text-emerald-700">+{diffResult.addedIds.length} added · <span className="text-rose-700">-{diffResult.removedIds.length} removed</span> · <span className="text-amber-700">~{diffResult.modifiedIds.length} mod</span></div>
                            <div>ΔCost: <strong>₹{diffResult.deltaCostINR.toLocaleString('en-IN')}</strong></div>
                            <div>ΔCarbon: <strong>{diffResult.deltaCarbonKgCO2e} kgCO₂e</strong></div>
                            <div>ΔConc: <strong>{diffResult.deltaConcreteM3} m³</strong> · ΔSteel: <strong>{diffResult.deltaSteelKg} kg</strong></div>
                          </div>
                        )}
                      </div>

                      {/* Rust / WASM / WebGPU Bridge */}
                      <div className="border border-indigo-200 bg-indigo-50/50 rounded-sm p-2 space-y-1">
                        <div className="font-bold text-indigo-900 uppercase text-[9px] flex items-center gap-1"><Cpu className="w-3 h-3" /> Rust / WASM / WebGPU</div>
                        <div className="text-[8.5px] font-mono">WASM: {adapter.status.wasmSupported ? 'YES' : 'NO'} · WebGPU: {adapter.status.webGpuSupported ? 'YES' : 'NO'}</div>
                        <input type="text" value={wasmUrlInput} onChange={(e) => setWasmUrlInput(e.target.value)} placeholder="https://host/bim_wasm.js" className="w-full" />
                        <button type="button" onClick={handleConnectWasm} className="w-full py-1 bg-indigo-700 text-white font-bold rounded-sm cursor-pointer">Connect WASM Kernel</button>
                        <input type="text" value={externalViewerUrlInput} onChange={(e) => setExternalViewerUrlInput(e.target.value)} placeholder="https://viewer.example.com" className="w-full" />
                        <button type="button" onClick={handleConnectExternalViewer} className="w-full py-1 bg-white border border-indigo-300 text-indigo-900 font-bold rounded-sm cursor-pointer">External WebGPU Bridge</button>
                        {engineMsg && <div className="text-[8.5px] font-mono bg-white p-1 border border-indigo-200 rounded-sm">{engineMsg}</div>}
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </>
      )}

      {/* MODE 2: MATERIALS & ASSEMBLIES */}
      {studioMode === 'materials' && (
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-0">
          <div className="bg-white border border-[#D1D1D1] rounded-sm flex flex-col overflow-hidden">
            <div className="bg-[#F0F0F0] border-b border-[#D1D1D1] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#004A99] uppercase text-[10.5px]">BIM Material Library ({bimMaterials.length})</span>
              <div className="flex gap-1.5">
                <button type="button" onClick={handlePullStructuralMaterials} className="px-2 py-0.5 bg-[#004A99] text-white text-[9.5px] font-bold rounded-sm cursor-pointer">← Pull Structural ({materials.length})</button>
                <button type="button" onClick={() => downloadTextFile(JSON.stringify({ materials: bimMaterials, assemblies: bimAssemblies }, null, 2), 'Tensora_Material_Library.json', 'application/json')} className="px-2 py-0.5 bg-white border border-[#D1D1D1] text-[9.5px] font-bold rounded-sm cursor-pointer">Export</button>
                <button type="button" onClick={() => matImportRef.current?.click()} className="px-2 py-0.5 bg-white border border-[#D1D1D1] text-[9.5px] font-bold rounded-sm cursor-pointer">Import</button>
                <input ref={matImportRef} type="file" accept=".json" onChange={handleImportMaterialsJson} className="hidden" />
              </div>
            </div>
            <div className="overflow-auto max-h-80">
              <table className="w-full text-[9.5px] border-collapse font-mono">
                <thead className="bg-slate-50 border-b border-[#D1D1D1] font-sans text-slate-600 sticky top-0">
                  <tr><th className="p-1.5 text-left">Material</th><th className="p-1.5">Cat</th><th className="p-1.5 text-right">kg/m³</th><th className="p-1.5 text-right">λ</th><th className="p-1.5 text-right">CO₂e/kg</th><th className="p-1.5 text-right">₹/unit</th><th className="p-1.5 text-center">Transfer</th></tr>
                </thead>
                <tbody>
                  {bimMaterials.map((bm) => (
                    <tr key={bm.id} className="border-b border-[#F1F5F9] hover:bg-slate-50">
                      <td className="p-1.5 font-sans font-semibold flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-xs border border-slate-400 inline-block" style={{ backgroundColor: bm.colorHex }} />{bm.name}</td>
                      <td className="p-1.5 text-center">{bm.category}</td>
                      <td className="p-1.5 text-right">{bm.densityKgM3}</td>
                      <td className="p-1.5 text-right">{bm.thermalLambdaWmK}</td>
                      <td className="p-1.5 text-right">{bm.embodiedCarbonKgCO2ePerKg}</td>
                      <td className="p-1.5 text-right">{bm.costPerUnitINR}/{bm.costUnit}</td>
                      <td className="p-1.5 text-center">{(bm.category === 'Concrete' || bm.category === 'Steel') ? <button type="button" onClick={() => handlePushMaterialToStructural(bm)} className="px-1.5 py-0.5 bg-emerald-700 text-white rounded-xs font-sans font-bold text-[8.5px] cursor-pointer">→ Solver</button> : <span className="text-slate-400">Arch</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={handleAddBimMaterial} className="p-2.5 bg-[#F9F9F9] border-t border-[#D1D1D1] grid grid-cols-4 gap-1.5 text-[9.5px]">
              <input type="text" value={newMatName} onChange={(e) => setNewMatName(e.target.value)} placeholder="New material name" className="col-span-2" />
              <select value={newMatCat} onChange={(e) => setNewMatCat(e.target.value as BimMaterialCategory)}>{(['Concrete', 'Steel', 'Masonry', 'Timber', 'Glass', 'Insulation', 'Finish', 'Aluminium', 'Waterproofing'] as const).map((c) => <option key={c} value={c}>{c}</option>)}</select>
              <select value={newMatUnit} onChange={(e) => setNewMatUnit(e.target.value as 'm3' | 'kg' | 'm2')}><option value="m3">₹/m³</option><option value="kg">₹/kg</option><option value="m2">₹/m²</option></select>
              <input type="number" step="10" value={newMatDensity} onChange={(e) => setNewMatDensity(e.target.value)} placeholder="kg/m³" />
              <input type="number" step="0.1" value={newMatStrength} onChange={(e) => setNewMatStrength(e.target.value)} placeholder="MPa" />
              <input type="number" step="0.1" value={newMatE} onChange={(e) => setNewMatE(e.target.value)} placeholder="E (GPa)" />
              <input type="number" step="0.01" value={newMatLambda} onChange={(e) => setNewMatLambda(e.target.value)} placeholder="λ" />
              <input type="number" step="0.01" value={newMatCarbon} onChange={(e) => setNewMatCarbon(e.target.value)} placeholder="CO₂e/kg" />
              <input type="number" step="10" value={newMatCost} onChange={(e) => setNewMatCost(e.target.value)} placeholder="Cost ₹" />
              <button type="submit" className="col-span-2 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Add Custom Material</button>
            </form>
          </div>

          <div className="bg-white border border-[#D1D1D1] rounded-sm flex flex-col overflow-hidden">
            <div className="bg-[#F0F0F0] border-b border-[#D1D1D1] px-3 py-2 flex items-center justify-between"><span className="font-bold text-[#004A99] uppercase text-[10.5px]">Multi-Layer Assemblies</span><span className="text-[9px] text-slate-500">ISO 6946 U-Value & Cost</span></div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 max-h-96">
              {bimAssemblies.map((asm) => {
                const props = computeAssemblyProps(asm, bimMaterials);
                return (
                  <div key={asm.id} className="border border-[#D1D1D1] rounded-sm p-2 bg-[#F9F9F9] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div><span className="font-bold">{asm.name}</span><span className="ml-1.5 px-1 py-0.5 bg-blue-50 border border-blue-200 text-[#004A99] rounded-xs text-[8.5px] font-bold">{asm.appliesTo}</span></div>
                      {(asm.appliesTo === 'Slab' || asm.appliesTo === 'Roof') && <button type="button" onClick={() => handlePushAssemblyToSlabSection(asm)} className="px-2 py-0.5 bg-emerald-700 text-white rounded-sm text-[9px] font-bold cursor-pointer">→ Slab Section</button>}
                    </div>
                    <div className="flex flex-wrap gap-1">{asm.layers.map((l, idx) => <span key={idx} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-xs text-[8.5px] font-mono">{l.thicknessMm}mm {bimMaterials.find((m) => m.id === l.materialId)?.name.split(' ')[0] || l.materialId}</span>)}</div>
                    <div className="grid grid-cols-4 gap-1 font-mono text-[9px] pt-1 border-t border-[#E5E5E5]"><span>Thk: <strong>{props.totalThicknessMm}mm</strong></span><span>DL: <strong>{props.arealWeightKNm2} kN/m²</strong></span><span>U: <strong>{props.uValueWm2K}</strong></span><span>₹<strong>{props.costPerM2INR}</strong>/m²</span></div>
                  </div>
                );
              })}
            </div>
            <form onSubmit={handleAddCustomAssembly} className="p-2.5 bg-[#F9F9F9] border-t border-[#D1D1D1] flex gap-1.5">
              <input type="text" value={newAsmName} onChange={(e) => setNewAsmName(e.target.value)} placeholder="New assembly name..." className="flex-1" />
              <select value={newAsmType} onChange={(e) => setNewAsmType(e.target.value as 'Wall' | 'Slab' | 'Roof')}><option value="Wall">Wall</option><option value="Slab">Slab</option><option value="Roof">Roof</option></select>
              <button type="submit" className="px-3 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Add</button>
            </form>
          </div>
        </div>
      )}

      {/* MODE 3: 2D DRAWINGS & PRINTABLE SHEET PACK */}
      {studioMode === 'sheets' && generatedSheet && (
        <div className="flex-1 flex flex-col min-h-0 p-3 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#D1D1D1] rounded-sm px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {([['plan', 'Floor Plan'], ['section_x', 'Section X-X'], ['section_z', 'Section Z-Z'], ['elev_south', 'South'], ['elev_north', 'North'], ['elev_east', 'East'], ['elev_west', 'West']] as const).map(([k, lbl]) => (
                <button key={k} type="button" onClick={() => setSheetKind(k)} className={`px-2 py-0.5 rounded-sm border text-[10px] font-bold cursor-pointer ${sheetKind === k ? 'bg-[#004A99] text-white border-[#003366]' : 'bg-[#F9F9F9] border-[#D1D1D1]'}`}>{lbl}</button>
              ))}
              {sheetKind === 'plan' && <select value={sheetStoreyId} onChange={(e) => setSheetStoreyId(e.target.value)} className="ml-1">{model.storeys.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[9.5px] text-slate-500">{generatedSheet.sheetNumber} · {generatedSheet.scaleLabel}</span>
              <button type="button" onClick={() => downloadTextFile(generatedSheet.svg, `${generatedSheet.sheetNumber}_${sheetKind}.svg`, 'image/svg+xml')} className="px-2 py-0.5 bg-[#004A99] text-white font-bold rounded-sm text-[10px] cursor-pointer">SVG</button>
              <button type="button" onClick={() => downloadTextFile(generatedSheet.dxf, `${generatedSheet.sheetNumber}_${sheetKind}.dxf`, 'application/dxf')} className="px-2 py-0.5 bg-emerald-700 text-white font-bold rounded-sm text-[10px] cursor-pointer">DXF</button>
              <button type="button" onClick={handlePrintSheetPack} className="px-2 py-0.5 bg-white border border-[#D1D1D1] font-bold rounded-sm text-[10px] flex items-center gap-1 cursor-pointer"><Printer className="w-3 h-3" /> A3 Sheet Set (PDF)</button>
            </div>
          </div>
          <div className="flex-1 bg-slate-200 border border-[#D1D1D1] rounded-sm p-3 flex items-center justify-center min-h-0 overflow-auto">
            <div className="w-full max-w-5xl bg-white shadow-xl aspect-[3/2]" dangerouslySetInnerHTML={{ __html: generatedSheet.svg }} />
          </div>
        </div>
      )}

      {/* MODE 4: SCHEDULES, COST & CARBON */}
      {studioMode === 'schedules' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
          <div className="grid grid-cols-2 md:grid-cols-8 gap-2">
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">Elements</div><div className="text-base font-bold font-mono text-[#004A99]">{model.stats.totalElements}</div></div>
            <div className="bg-emerald-50 border border-emerald-200 rounded-sm p-2"><div className="text-[8.5px] text-emerald-700 uppercase font-bold">Target LOD</div><div className="text-base font-bold font-mono text-emerald-900">{model.stats.targetLod}</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">MEP Items</div><div className="text-base font-bold font-mono text-cyan-700">{model.stats.mepCount}</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">GFA</div><div className="text-base font-bold font-mono">{model.stats.totalGrossFloorAreaM2} m²</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">Rebar (400)</div><div className="text-xs font-bold font-mono mt-1">{model.stats.totalRebarKg} kg</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">As-Built (500)</div><div className="text-xs font-bold font-mono mt-1 text-emerald-700">{model.stats.verifiedAsBuiltCount}/{model.stats.assetTaggedCount}</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">Carbon</div><div className="text-base font-bold font-mono text-emerald-700">{(model.stats.totalEmbodiedCarbonKgCO2e / 1000).toFixed(2)} t</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-2"><div className="text-[8.5px] text-slate-500 uppercase font-bold">5D Est. Cost</div><div className="text-base font-bold font-mono text-amber-800">₹{(model.stats.totalEstimatedCostINR / 1e5).toFixed(2)}L</div></div>
          </div>
          <div className="bg-white border border-[#D1D1D1] rounded-sm overflow-hidden">
            <div className="bg-[#F0F0F0] border-b border-[#D1D1D1] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-1.5">
                {(['category', 'storey', 'material', 'elements'] as const).map((g) => (
                  <button key={g} type="button" onClick={() => setScheduleGroupBy(g)} className={`px-2 py-0.5 rounded-sm border text-[9.5px] font-bold capitalize cursor-pointer ${scheduleGroupBy === g ? 'bg-[#004A99] text-white border-[#003366]' : 'bg-white border-[#D1D1D1]'}`}>{g === 'elements' ? 'Element-by-Element' : g}</button>
                ))}
                {scheduleGroupBy === 'elements' && <input type="text" value={scheduleSearch} onChange={(e) => setScheduleSearch(e.target.value)} placeholder="Filter rows..." className="w-40 ml-2" />}
              </div>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => downloadTextFile(exportBimBoqCsv(bimBoq), `${projectName.replace(/\s+/g, '_')}_BIM_BOQ_BBS.csv`, 'text/csv')} className="px-2 py-0.5 bg-amber-700 text-white rounded-sm text-[9.5px] font-bold cursor-pointer">BIM BOQ CSV</button>
                <button type="button" onClick={() => downloadTextFile([`Group,Count,Area_m2,Volume_m3,Weight_kg,Carbon_kgCO2e,Cost_INR`, ...scheduleRows.map((r) => `"${(/^[=+\-@\t\r]/.test(r.label) ? `'${r.label}` : r.label).replace(/"/g, '""')}",${r.count},${r.area.toFixed(2)},${r.volume.toFixed(3)},${r.weight.toFixed(1)},${r.carbon.toFixed(1)},${Math.round(r.cost)}`)].join('\n'), `Tensora_Schedule_${scheduleGroupBy}.csv`, 'text/csv')} className="px-2 py-0.5 bg-emerald-700 text-white rounded-sm text-[9.5px] font-bold cursor-pointer">CSV</button>
                <button type="button" onClick={() => downloadTextFile(exportToCobieCsv(model), `${projectName.replace(/\s+/g, '_')}_COBie_LOD${targetLod}.csv`, 'text/csv')} className="px-2 py-0.5 bg-[#004A99] text-white rounded-sm text-[9.5px] font-bold cursor-pointer">COBie CSV</button>
                <button type="button" onClick={() => downloadTextFile(JSON.stringify(scheduleRows, null, 2), `Tensora_Schedule_${scheduleGroupBy}.json`, 'application/json')} className="px-2 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9.5px] font-bold cursor-pointer">JSON</button>
              </div>
            </div>
            <div className="max-h-[420px] overflow-auto">
              <table className="w-full text-[10px] font-mono border-collapse">
                <thead className="bg-slate-50 border-b border-[#D1D1D1] font-sans text-slate-700 sticky top-0">
                  <tr><th className="p-2 text-left capitalize">{scheduleGroupBy}</th><th className="p-2 text-right">Count</th><th className="p-2 text-right">Area (m²)</th><th className="p-2 text-right">Vol (m³)</th><th className="p-2 text-right">Wt (kg)</th><th className="p-2 text-right">CO₂e (kg)</th><th className="p-2 text-right">Cost (₹)</th></tr>
                </thead>
                <tbody>
                  {scheduleRows.map((r, i) => (
                    <tr key={`${r.label}_${i}`} className="border-b border-[#E5E5E5] hover:bg-slate-50">
                      <td className="p-1.5 font-sans font-semibold">{r.label}</td><td className="p-1.5 text-right">{r.count}</td><td className="p-1.5 text-right">{r.area.toFixed(2)}</td><td className="p-1.5 text-right">{r.volume.toFixed(3)}</td><td className="p-1.5 text-right">{r.weight.toFixed(1)}</td><td className="p-1.5 text-right text-emerald-700">{r.carbon.toFixed(1)}</td><td className="p-1.5 text-right font-bold">₹{Math.round(r.cost).toLocaleString('en-IN')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Automated Multi-Discipline BIM BOQ & IS 2502 Rebar Summary */}
          <div className="bg-white border border-[#D1D1D1] rounded-sm overflow-hidden">
            <div className="bg-[#EEF4FA] border-b border-[#D1D1D1] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <span className="font-bold text-[#004A99] text-[10.5px] uppercase">Automated BIM BOQ &amp; IS 2502 Rebar Schedule</span>
                <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold ${bimBoq.rebarSource === 'IS2502-BBS' ? 'bg-emerald-100 text-emerald-800 border border-emerald-300' : 'bg-amber-100 text-amber-800 border border-amber-300'}`}>
                  {bimBoq.rebarSource === 'IS2502-BBS' ? 'Exact IS 2502 BBS Synced' : 'Preliminary LOD 400 Est.'}
                </span>
              </div>
              <div className="text-[10px] font-mono font-bold text-slate-800">
                Concrete: {bimBoq.totalConcreteGrossM3.toFixed(2)} m³ · Rebar: {bimBoq.totalRebarGrossKg.toFixed(0)} kg · Total: ₹{Math.round(bimBoq.grandTotalCostINR).toLocaleString('en-IN')}
              </div>
            </div>
            <div className="max-h-[280px] overflow-auto">
              <table className="w-full text-[10px] font-mono border-collapse">
                <thead className="bg-slate-50 border-b border-[#D1D1D1] font-sans text-slate-700 sticky top-0">
                  <tr>
                    <th className="p-1.5 text-left">Code</th>
                    <th className="p-1.5 text-left">Discipline</th>
                    <th className="p-1.5 text-left">Description</th>
                    <th className="p-1.5 text-right">Net Qty</th>
                    <th className="p-1.5 text-right">Gross Qty</th>
                    <th className="p-1.5 text-right">Rate (₹)</th>
                    <th className="p-1.5 text-right">Amount (₹)</th>
                    <th className="p-1.5 text-center">Source</th>
                  </tr>
                </thead>
                <tbody>
                  {bimBoq.items.map((it) => (
                    <tr key={it.code} className="border-b border-[#E5E5E5] hover:bg-slate-50">
                      <td className="p-1.5 font-bold text-[#004A99]">{it.code}</td>
                      <td className="p-1.5 font-sans">{it.discipline}</td>
                      <td className="p-1.5 font-sans">{it.description}</td>
                      <td className="p-1.5 text-right">{it.netQty.toFixed(2)} {it.unit}</td>
                      <td className="p-1.5 text-right">{it.grossQty.toFixed(2)} {it.unit}</td>
                      <td className="p-1.5 text-right">{it.rateINR.toLocaleString('en-IN')}</td>
                      <td className="p-1.5 text-right font-bold">₹{Math.round(it.amountINR).toLocaleString('en-IN')}</td>
                      <td className="p-1.5 text-center font-sans text-[8.5px]">
                        <span className={`px-1 rounded ${it.source === 'IS2502-BBS' ? 'bg-emerald-100 text-emerald-800' : it.source === 'BIM-Model' ? 'bg-sky-100 text-sky-800' : 'bg-amber-100 text-amber-800'}`}>
                          {it.source}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* MODE 5: PARAMETRIC & SCRIPTING */}
      {studioMode === 'parametric' && (
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-0">
          <div className="bg-white border border-[#D1D1D1] rounded-sm p-3 flex flex-col gap-2.5 min-h-0 lg:max-h-[calc(100vh-180px)]">
            <div className="border-b border-[#EAEAEA] pb-1.5 flex items-start justify-between gap-2">
              <div>
                <div className="font-bold text-[#004A99] uppercase text-[11px]">
                  Architectural &amp; MEP Typology Optimizers ({VERTICAL_BUILDING_PRESETS.length} Indian Templates)
                </div>
                <div className="text-[9.5px] text-slate-500">
                  Auto-detects your active <span className="font-bold text-slate-700">G+n</span> structure and applies envelope, partitions, stairs, MEP risers &amp; piles <span className="font-bold text-emerald-700">without modifying your structural frame</span>. Ranked #1 cheapest/most common → #{VERTICAL_BUILDING_PRESETS.length} most expensive/niche.
                </div>
              </div>
              <span className="px-1.5 py-0.5 bg-blue-50 border border-blue-200 text-[#004A99] rounded-xs text-[9px] font-mono font-bold whitespace-nowrap">
                {filteredPresets.length}/{VERTICAL_BUILDING_PRESETS.length}
              </span>
            </div>

            {/* Detected Active Model Banner */}
            {detectedProfile.hasModel ? (
              <div className="bg-emerald-50 border border-emerald-200 rounded-sm px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 text-[9.5px]">
                <div className="font-bold text-emerald-900">
                  Detected Model: <span className="font-mono px-1.5 py-0.2 bg-emerald-700 text-white rounded-xs">{detectedProfile.gPlusLabel} ({detectedProfile.stories}S)</span>{' '}
                  · {detectedProfile.widthX.toFixed(1)}×{detectedProfile.depthZ.toFixed(1)} m · {detectedProfile.dominantStructure} Frame
                </div>
                <div className="font-mono text-[8.5px] text-emerald-800">
                  {detectedProfile.columnCount}C / {detectedProfile.beamCount}B / {detectedProfile.slabCount}Sl · {detectedProfile.baseColumnsXZ.length} base cols · ~{detectedProfile.approxGrossAreaSqft.toLocaleString('en-IN')} sq.ft
                </div>
              </div>
            ) : (
              <div className="bg-amber-50 border border-amber-200 rounded-sm px-2.5 py-1.5 text-[9.5px] text-amber-900 font-semibold">
                No active structural frame detected — expand &ldquo;Standalone Frame Generator&rdquo; below to create a new building, or model your structure in the main canvas first.
              </div>
            )}

            {/* Non-destructive Layer Checkboxes */}
            <div className="bg-[#F6F8FB] border border-[#D8E1EC] rounded-sm p-2 space-y-1.5">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <div className="flex items-center gap-2">
                  <label className="text-[9px] text-emerald-700 font-bold">Target LOD</label>
                  <select value={pTargetLod} onChange={(e) => setPTargetLod(parseInt(e.target.value, 10) as BimLodLevel)} className="font-mono font-bold border-emerald-400 text-[9.5px]">
                    {BIM_LOD_LEVELS.map((l) => <option key={l.level} value={l.level}>{l.code} ({l.shortLabel})</option>)}
                  </select>
                </div>
                <label className="flex items-center gap-1 text-[9px] font-semibold text-slate-700 cursor-pointer">
                  <input type="checkbox" checked={pReplaceArch} onChange={(e) => setPReplaceArch(e.target.checked)} />
                  Replace previous arch/MEP shell
                </label>
              </div>
              <div className="flex flex-wrap gap-x-3 gap-y-1 text-[9px] font-semibold text-slate-700">
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pIncEnvelope} onChange={(e) => setPIncEnvelope(e.target.checked)} /> Envelope / Glass</label>
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pIncOpenings} onChange={(e) => setPIncOpenings(e.target.checked)} /> Doors &amp; Windows</label>
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pIncInteriors} onChange={(e) => setPIncInteriors(e.target.checked)} /> Partitions, Spaces &amp; Stairs</label>
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pIncMep} onChange={(e) => setPIncMep(e.target.checked)} /> MEP Risers &amp; Mains</label>
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pIncRoof} onChange={(e) => setPIncRoof(e.target.checked)} /> Roof</label>
                <label className="flex items-center gap-1 cursor-pointer"><input type="checkbox" checked={pIncPilesAuto} onChange={(e) => setPIncPilesAuto(e.target.checked)} /> Under-Column Piles</label>
              </div>
            </div>

            <div className="flex items-center gap-1.5 flex-wrap">
              <div className="relative flex-1 min-w-[140px]">
                <Search className="w-3 h-3 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={pSearch}
                  onChange={(e) => setPSearch(e.target.value)}
                  placeholder="Search typology, IS code, cost..."
                  className="w-full pl-6 pr-2 py-1 text-[9.5px] border border-[#D1D1D1] rounded-sm bg-white"
                />
              </div>
              <div className="flex items-center border border-[#D1D1D1] rounded-sm overflow-hidden text-[9px] font-bold">
                {(['ALL', 'RCC', 'Steel'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPStructFilter(st)}
                    className={`px-2 py-1 cursor-pointer ${pStructFilter === st ? 'bg-[#004A99] text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}
                  >
                    {st === 'ALL' ? 'All' : st}
                  </button>
                ))}
              </div>
              <select
                value={pCategoryFilter}
                onChange={(e) => setPCategoryFilter(e.target.value as 'ALL' | BuildingCategoryTag)}
                className="text-[9.5px] border border-[#D1D1D1] rounded-sm py-1 px-1.5 bg-white"
              >
                <option value="ALL">All Sectors</option>
                <option value="Residential">Residential</option>
                <option value="Commercial">Commercial</option>
                <option value="Institutional">Institutional</option>
                <option value="Industrial">Industrial</option>
                <option value="Hospitality">Hospitality</option>
                <option value="Healthcare">Healthcare</option>
                <option value="Special / Infrastructure">Special / Infrastructure</option>
              </select>
            </div>

            <div className="space-y-1.5 overflow-y-auto pr-1 flex-1 min-h-64">
              {filteredPresets.map((meta) => {
                const d = meta.defaults;
                const commonCls =
                  meta.commonality === 'Very High' || meta.commonality === 'High'
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                    : meta.commonality === 'Medium-High' || meta.commonality === 'Medium'
                      ? 'bg-sky-50 text-sky-700 border-sky-200'
                      : meta.commonality === 'Medium-Low' || meta.commonality === 'Low'
                        ? 'bg-amber-50 text-amber-800 border-amber-200'
                        : 'bg-rose-50 text-rose-700 border-rose-200';
                const matchesModel =
                  detectedProfile.hasModel &&
                  (detectedProfile.dominantStructure === meta.structureType || detectedProfile.dominantStructure === 'Mixed');
                const glazedLabel =
                  d.curtainWallSides.length === 0 ? 'Masonry/Opaque'
                  : d.curtainWallSides.length === 4 ? '360° Curtain Wall'
                  : `${d.curtainWallSides.length}-Side Glazed`;
                return (
                  <div key={meta.id} className="border border-[#D1D1D1] hover:border-emerald-600/60 bg-[#F9F9F9] rounded-sm p-2 flex items-center justify-between gap-2 transition-colors">
                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="flex items-center gap-1.5 flex-wrap">
                        <span className="px-1.5 py-0.2 bg-slate-800 text-white rounded-xs text-[8.5px] font-mono font-bold">#{meta.rank}</span>
                        <span className="font-bold text-[10.5px] text-slate-900">{meta.name}</span>
                        <span className={`px-1 py-0.2 rounded-xs text-[8px] font-bold border ${meta.structureType === 'Steel' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-stone-100 text-stone-700 border-stone-300'}`}>
                          {meta.structureType}
                        </span>
                        {detectedProfile.hasModel && (
                          <span className={`px-1 py-0.2 rounded-xs text-[8px] font-semibold border ${matchesModel ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-slate-100 text-slate-600 border-slate-300'}`}>
                            {matchesModel ? `Matches ${detectedProfile.dominantStructure}` : 'Envelope/MEP Only'}
                          </span>
                        )}
                        <span className={`px-1 py-0.2 rounded-xs text-[8px] font-semibold border ${commonCls}`}>
                          {meta.commonality}
                        </span>
                        <span className="text-[9px] font-mono font-bold text-[#004A99] bg-blue-50 border border-blue-200 px-1 rounded-xs">
                          {meta.costRangeINRPerSqft}
                        </span>
                      </div>
                      <div className="text-[9.5px] text-slate-600 leading-snug">{meta.description}</div>
                      <div className="text-[8.5px] font-mono text-slate-500 flex flex-wrap gap-x-2 gap-y-0.5">
                        <span className="text-emerald-800 font-semibold">
                          {detectedProfile.hasModel
                            ? `Fits ${detectedProfile.gPlusLabel} (${detectedProfile.stories}S) · ${detectedProfile.widthX.toFixed(1)}×${detectedProfile.depthZ.toFixed(1)}m`
                            : 'Load or create frame'}
                        </span>
                        <span>{glazedLabel}</span>
                        <span>Roof: {d.roofType}</span>
                        <span>LL ref {d.liveLoadKNm2} kN/m²</span>
                        <span className="text-slate-600">{meta.isCodeNote}</span>
                      </div>
                    </div>
                    <div className="flex flex-col gap-1 flex-shrink-0">
                      <button
                        type="button"
                        onClick={() => handleApplyToCurrentModel(meta.id)}
                        className="px-2 py-1 bg-emerald-700 hover:bg-emerald-800 text-white text-[9.5px] font-bold rounded-sm cursor-pointer whitespace-nowrap"
                        title="Keep your exact structural model intact and apply architectural envelope, interiors, stairs, roof & MEP"
                      >
                        Apply to Model
                      </button>
                      <button
                        type="button"
                        onClick={() => loadPresetIntoInputs(meta)}
                        className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] text-[#004A99] text-[8.5px] font-bold rounded-sm cursor-pointer whitespace-nowrap"
                        title="Load this typology into the optional standalone frame generator below"
                      >
                        New Standalone
                      </button>
                    </div>
                  </div>
                );
              })}
              {filteredPresets.length === 0 && (
                <div className="text-center py-6 text-[10px] text-slate-400">No building typologies match your filter.</div>
              )}
            </div>

            {/* Optional Standalone Structural Frame Generator (collapsed by default, confirms before replacing!) */}
            <div className="border border-amber-300 bg-amber-50/50 rounded-sm p-2">
              <button
                type="button"
                onClick={() => setPShowStandalone((v) => !v)}
                className="w-full flex items-center justify-between text-[9.5px] font-bold text-amber-900 cursor-pointer"
              >
                <span>Standalone Frame Generator (optional — replaces active structural model)</span>
                <span>{pShowStandalone ? '▲ Hide' : '▼ Expand'}</span>
              </button>
              {pShowStandalone && (
                <div className="mt-2 space-y-2">
                  <div className="flex items-center justify-between text-[9px] text-amber-900">
                    <label className="flex items-center gap-1 font-semibold cursor-pointer">
                      <input type="checkbox" checked={pOverrideParams} onChange={(e) => setPOverrideParams(e.target.checked)} />
                      Manual dimensions
                    </label>
                    <span className="text-slate-500">Prompts before overwriting your current model.</span>
                  </div>
                  <div className={`grid grid-cols-5 gap-2 text-[10px] ${pOverrideParams ? '' : 'opacity-60'}`}>
                    <div><label className="text-[9px] text-slate-500 block">Bays X</label><input type="number" min="1" max="8" disabled={!pOverrideParams} value={pBaysX} onChange={(e) => setPBaysX(e.target.value)} className="w-full" /></div>
                    <div><label className="text-[9px] text-slate-500 block">Bays Z</label><input type="number" min="1" max="6" disabled={!pOverrideParams} value={pBaysZ} onChange={(e) => setPBaysZ(e.target.value)} className="w-full" /></div>
                    <div><label className="text-[9px] text-slate-500 block">Stories</label><input type="number" min="1" max="20" disabled={!pOverrideParams} value={pStories} onChange={(e) => setPStories(e.target.value)} className="w-full" /></div>
                    <div><label className="text-[9px] text-slate-500 block">Roof</label><select disabled={!pOverrideParams} value={pRoofType} onChange={(e) => setPRoofType(e.target.value as 'flat' | 'gable' | 'shed')} className="w-full"><option value="flat">Flat</option><option value="gable">Gable</option><option value="shed">Shed</option></select></div>
                    <label className="flex items-center gap-1 mt-3 font-semibold cursor-pointer"><input type="checkbox" disabled={!pOverrideParams} checked={pIncludePiles} onChange={(e) => setPIncludePiles(e.target.checked)} /> Piles</label>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={pStandalonePreset}
                      onChange={(e) => setPStandalonePreset(e.target.value as ParametricPresetId)}
                      className="flex-1 text-[9px] border border-amber-400 rounded-xs py-1 px-1.5 bg-white"
                    >
                      {VERTICAL_BUILDING_PRESETS.map((meta) => (
                        <option key={meta.id} value={meta.id}>#{meta.rank} {meta.name} ({meta.structureType})</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => handleRunPreset(pStandalonePreset, true)}
                      className="px-2.5 py-1 bg-amber-700 hover:bg-amber-800 text-white text-[9px] font-bold rounded-xs cursor-pointer whitespace-nowrap"
                    >
                      Create Standalone Frame
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>

          <div className="bg-white border border-[#D1D1D1] rounded-sm p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-1.5">
              <span className="font-bold text-[#004A99] uppercase text-[11px]">JSON Automation Console</span>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setScriptText(buildSampleBimScript(detectedProfile))} className="px-2 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9.5px] font-bold cursor-pointer">Sample</button>
                <button type="button" onClick={handleRunScript} className="px-2.5 py-0.5 bg-emerald-700 text-white rounded-sm text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"><Play className="w-3 h-3" /> Run</button>
              </div>
            </div>
            <textarea value={scriptText} onChange={(e) => setScriptText(e.target.value)} spellCheck={false} className="flex-1 min-h-60 font-mono text-[10px] p-2 bg-slate-900 text-emerald-300 border border-slate-700 rounded-sm focus:outline-none" />
            <div className="text-[9px] text-slate-500 font-mono">add_wall, add_curtain_wall, add_roof, add_stair, add_pile, add_space, add_duct, add_pipe, add_cable_tray, clear_arch</div>
            {scriptLogs.length > 0 && <div className="bg-slate-50 border border-[#D1D1D1] rounded-sm p-2 font-mono text-[9.5px] space-y-0.5 max-h-28 overflow-y-auto">{scriptLogs.map((l, i) => <div key={i}>{l}</div>)}</div>}
          </div>
        </div>
      )}
    </div>
  );
}
