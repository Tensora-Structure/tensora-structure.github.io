import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Box,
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
  Layers,
  LayoutGrid,
  Maximize2,
  PanelLeftClose,
  PanelRightClose,
  Play,
  Plus,
  Ruler,
  Scissors,
  ShieldCheck,
  Sparkles,
  Trash2,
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
import type {
  BimArchElement,
  BimCategory,
  BimClash,
  BimColorMode,
  BimElement,
  BimIssue,
  BimMeasurePoint,
  BimSectionCut,
  BimValidationResult,
  BimValidationRule,
  BimViewPreset,
  Vec3,
} from '../bim/types';
import { buildBimModel, generateIfcGlobalId } from '../bim/modelBuilder';
import { exportToSamJson } from '../bim/ifcEngine';
import {
  createIssueFromClash,
  DEFAULT_IDS_RULES,
  detectClashes,
  exportIssuesToBcfJson,
  runIdsValidation,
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
  generateParametricBuilding,
  runBimScriptCommands,
  SAMPLE_BIM_SCRIPT,
  type ParametricPresetId,
} from '../bim/parametricBuilder';
import { generateBimSheet, type DrawingSheetKind } from '../bim/drawingGenerator';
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
  { id: 'IfcSpace', label: 'Spaces' },
];

function downloadTextFile(content: string, fileName: string, mime = 'text/plain;charset=utf-8') {
  const blob = new Blob([content], { type: mime });
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => window.URL.revokeObjectURL(url), 1000);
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
}: BimWorkspaceProps) {
  const [studioMode, setStudioMode] = useState<StudioMode>('3d');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const notify = (msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg((prev) => (prev === msg ? null : prev)), 3200);
  };

  // Engine bridge adapter
  const [adapter, setAdapter] = useState<BimComputeAdapter>(() => createBuiltinAdapter());
  const [wasmUrlInput, setWasmUrlInput] = useState('');
  const [externalViewerUrlInput, setExternalViewerUrlInput] = useState('');
  const [engineMsg, setEngineMsg] = useState<string | null>(null);
  const externalIframeRef = useRef<HTMLIFrameElement>(null);

  // Unified BIM Model synced live with Structural Model + Material Library + Assemblies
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
        archElements,
        importedElements,
        bimMaterials,
        assemblies: bimAssemblies,
      }),
    [joints, frames, slabs, materials, sections, results, gridSettings, fdnReport, footingDepthMm, archElements, importedElements, bimMaterials, bimAssemblies]
  );

  // 3D Mode Layout
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [leftTab, setLeftTab] = useState<'tree' | 'author' | 'issues'>('tree');
  const [rightTab, setRightTab] = useState<'props' | 'clashes' | 'ids' | 'exchange'>('props');

  // Viewport State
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
  const [showClashMarkers, setShowClashMarkers] = useState(true);
  const [explodeFactor, setExplodeFactor] = useState(0);
  const [projection, setProjection] = useState<'perspective' | 'orthographic'>('perspective');
  const [activeTool, setActiveTool] = useState<'select' | 'measure'>('select');
  const [measurePoints, setMeasurePoints] = useState<BimMeasurePoint[]>([]);
  const [showSectionMenu, setShowSectionMenu] = useState(false);
  const [sectionCut, setSectionCut] = useState<BimSectionCut>({
    xEnabled: false, xValue: 0.5, xFlip: false,
    yEnabled: false, yValue: 0.5, yFlip: false,
    zEnabled: false, zValue: 0.5, zFlip: false,
  });
  const [presetRequest, setPresetRequest] = useState<{ id: number; preset: BimViewPreset | 'Fit' } | null>({ id: 1, preset: 'Iso' });
  const [focusRequest, setFocusRequest] = useState<BimFocusRequest | null>(null);
  const reqSeqRef = useRef(2);
  const cameraApiRef = useRef<(() => { position: Vec3; target: Vec3 } | null) | null>(null);

  // Clash / IDS / Import
  const [clashTolMm, setClashTolMm] = useState(25);
  const [clashClearanceMm, setClashClearanceMm] = useState(0);
  const [includeStructJoints, setIncludeStructJoints] = useState(false);
  const [clashes, setClashes] = useState<BimClash[]>([]);
  const [clashesRan, setClashesRan] = useState(false);
  const [idsRules, setIdsRules] = useState<BimValidationRule[]>(() => DEFAULT_IDS_RULES);
  const [idsResults, setIdsResults] = useState<BimValidationResult[]>([]);
  const [importSummary, setImportSummary] = useState<{ fileName: string; schema: string; entities: number; elements: number; warnings: string[] } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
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
  const [archHeight, setArchHeight] = useState('3.2');
  const [archThick, setArchThick] = useState('0.23');
  const [archFireRating, setArchFireRating] = useState('REI 120');
  const [archLoadBearing, setArchLoadBearing] = useState(false);
  const [archHostWallId, setArchHostWallId] = useState('');
  const [archOffset, setArchOffset] = useState('2.0');
  const [archOpWidth, setArchOpWidth] = useState('1.2');
  const [archOpHeight, setArchOpHeight] = useState('2.1');
  const [archSill, setArchSill] = useState('0.9');
  const [archOccupancy, setArchOccupancy] = useState('Office');
  const [archRoofStyle, setArchRoofStyle] = useState<'flat' | 'gable' | 'shed'>('gable');
  const [archRoofPitch, setArchRoofPitch] = useState('1.8');
  const [archRoofOverhang, setArchRoofOverhang] = useState('0.5');
  const [archStairShape, setArchStairShape] = useState<'straight' | 'u-shape'>('straight');
  const [archStairWidth, setArchStairWidth] = useState('1.2');
  const [archStairRun, setArchStairRun] = useState('3.6');
  const [archPileDia, setArchPileDia] = useState('0.5');
  const [archPileLen, setArchPileLen] = useState('8.0');

  // BCF Issue form
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDesc, setIssueDesc] = useState('');
  const [issuePriority, setIssuePriority] = useState<BimIssue['priority']>('High');
  const [issueType, setIssueType] = useState<BimIssue['type']>('Coordination');
  const [issueAssignee, setIssueAssignee] = useState('Structural Lead');
  const [issueFilter, setIssueFilter] = useState('ALL');
  const [copiedGuid, setCopiedGuid] = useState(false);

  // Materials Library form state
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

  // 2D Sheets state
  const [sheetKind, setSheetKind] = useState<DrawingSheetKind>('plan');
  const [sheetStoreyId, setSheetStoreyId] = useState<string>('STOREY_0');
  const generatedSheet = useMemo(
    () => (studioMode === 'sheets' ? generateBimSheet(model, sheetKind, sheetStoreyId) : null),
    [studioMode, model, sheetKind, sheetStoreyId]
  );

  // Schedules grouping
  const [scheduleGroupBy, setScheduleGroupBy] = useState<'category' | 'storey' | 'material'>('category');

  // Parametric & Scripting state
  const [scriptText, setScriptText] = useState<string>(SAMPLE_BIM_SCRIPT);
  const [scriptLogs, setScriptLogs] = useState<string[]>([]);
  const [pBaysX, setPBaysX] = useState('3');
  const [pBaysZ, setPBaysZ] = useState('2');
  const [pStories, setPStories] = useState('3');
  const [pRoofType, setPRoofType] = useState<'flat' | 'gable' | 'shed'>('flat');
  const [pIncludePiles, setPIncludePiles] = useState(false);

  const hiddenElementIds = useMemo(() => {
    const out = new Set<string>(manuallyHiddenIds);
    for (const el of model.elements) {
      if (hiddenCategories.has(el.category) || hiddenStoreyIds.has(el.storeyId)) out.add(el.id);
    }
    return out;
  }, [model.elements, hiddenCategories, hiddenStoreyIds, manuallyHiddenIds]);

  const selectedElement = selectedElementId ? model.elementMap.get(selectedElementId) || null : null;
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

  const toggleCategory = (cat: BimCategory) => {
    setHiddenCategories((prev) => {
      const n = new Set(prev);
      if (n.has(cat)) n.delete(cat); else n.add(cat);
      return n;
    });
  };
  const toggleStoreyVisibility = (stId: string) => {
    setHiddenStoreyIds((prev) => {
      const n = new Set(prev);
      if (n.has(stId)) n.delete(stId); else n.add(stId);
      return n;
    });
  };
  const toggleElementVisibility = (elId: string) => {
    setManuallyHiddenIds((prev) => {
      const n = new Set(prev);
      if (n.has(elId)) n.delete(elId); else n.add(elId);
      return n;
    });
  };

  const measureSummary = useMemo(() => {
    if (measurePoints.length < 2) return null;
    const a = measurePoints[measurePoints.length - 2];
    const b = measurePoints[measurePoints.length - 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const dz = b.z - a.z;
    return { dx, dy, dz, dist: Math.hypot(dx, dy, dz) };
  }, [measurePoints]);

  // Actions
  const handleRunClashes = async () => {
    const found = adapter.status.kind === 'rust-wasm-module'
      ? await adapter.runClashes(model.elements, clashTolMm)
      : detectClashes(model.elements, { toleranceMm: clashTolMm, clearanceMm: clashClearanceMm, includeStructuralJoints: includeStructJoints });
    setClashes(found);
    setClashesRan(true);
    setRightTab('clashes');
    if (found.length > 0) setShowClashMarkers(true);
  };

  const handleRunIds = () => {
    const curClashes = clashesRan ? clashes : detectClashes(model.elements, { toleranceMm: clashTolMm, clearanceMm: clashClearanceMm, includeStructuralJoints: includeStructJoints });
    if (!clashesRan) { setClashes(curClashes); setClashesRan(true); }
    setIdsResults(runIdsValidation(model.elements, idsRules, curClashes));
    setRightTab('ids');
  };

  const handleExportIfc4 = async () => downloadTextFile(await adapter.exportIfc4(model), 'Tensora_BIM_Studio_IFC4.ifc', 'application/x-step;charset=utf-8');
  const handleExportIfcx = async () => downloadTextFile(await adapter.exportIfcx(model), 'Tensora_BIM_Studio.ifcx', 'application/json;charset=utf-8');
  const handleExportSamJson = () => downloadTextFile(exportToSamJson({ projectName: model.metadata.projectName, joints, frames, slabs, materials, sections, loadCases, combinations, results }), 'Tensora_Structural_Model.samjson', 'application/json;charset=utf-8');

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
      setImportSummary({ fileName: file.name, schema: 'ERROR', entities: 0, elements: 0, warnings: [err instanceof Error ? err.message : 'Failed to parse IFC file.'] });
    } finally {
      e.target.value = '';
    }
  };

  const handleAddArchElement = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `ARCH_${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const label = archName.trim() || `${archKind.toUpperCase()} ${archElements.length + 1}`;
    const x1 = parseFloat(archX1) || 0;
    const z1 = parseFloat(archZ1) || 0;
    const x2 = parseFloat(archX2) || 6;
    const z2 = parseFloat(archZ2) || 0;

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
      const wallId = archHostWallId || hostableWalls[0]?.id;
      if (!wallId) { alert('Create a Wall or Curtain Wall first.'); return; }
      const wall = hostableWalls.find((w) => w.id === wallId)!;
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
      setArchElements((prev) => [...prev, next!]);
      setSelectedElementId(`BIM_${id}`);
      setArchName('');
      notify(`Added ${next.kind}: ${next.name}`);
    }
  };

  const handleAutoEncloseBuilding = () => {
    const structElems = model.elements.filter((e) => e.source === 'structural');
    if (structElems.length === 0) { alert('No structural elements available to enclose.'); return; }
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
    setArchElements((prev) => [...prev, ...additions]);
    setArchHostWallId(wSouth);
    setLeftTab('tree');
    notify(`Enclosed level @ ${archElev}m with walls, curtain wall, door, window & roof.`);
  };

  const handleDeleteArchElement = (archId: string) => {
    setArchElements((prev) => prev.filter((a) => a.id !== archId && a.hostWallId !== archId));
    if (selectedElementId === `BIM_${archId}`) setSelectedElementId(null);
  };

  const handleCreateIssue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueTitle.trim()) return;
    const next: BimIssue = {
      id: `ISS_${Date.now().toString(36).slice(-5).toUpperCase()}`,
      guid: generateIfcGlobalId(`ISSUE:${issueTitle}:${Date.now()}`),
      title: issueTitle.trim(),
      description: issueDesc.trim() || 'Coordination note created inside Tensora BIM Studio.',
      status: 'Open', priority: issuePriority, type: issueType,
      assignedTo: issueAssignee.trim() || 'BIM Coordinator',
      createdAt: new Date().toISOString().split('T')[0],
      elementIds: selectedElement ? [selectedElement.id] : [],
      viewpoint: cameraApiRef.current?.() || undefined,
    };
    setIssues((prev) => [next, ...prev]);
    setIssueTitle(''); setIssueDesc('');
  };

  // Materials Library actions
  const handlePullStructuralMaterials = () => {
    setBimMaterials((prev) => syncMaterialsFromStructural(materials, prev));
    notify(`Synced ${materials.length} structural material(s) into BIM Material Library.`);
  };

  const handlePushMaterialToStructural = (bm: BimLibraryMaterial) => {
    const sm = bimMaterialToStructuralMaterial(bm, materials.map((m) => m.id));
    if (!sm) { notify('Only Concrete and Steel materials can transfer to the DSM solver.'); return; }
    onTransferMaterialToStructural(sm);
    setBimMaterials((prev) => prev.map((x) => (x.id === bm.id ? { ...x, linkedStructuralMaterialId: sm.id } : x)));
    notify(`Transferred "${sm.name}" → Structural Materials.`);
  };

  const handleAddBimMaterial = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newMatName.trim()) return;
    const dens = Math.max(10, parseFloat(newMatDensity) || 2500);
    const mat: BimLibraryMaterial = {
      id: `BM_CUST_${Date.now().toString(36).slice(-5).toUpperCase()}`,
      name: newMatName.trim(),
      category: newMatCat,
      densityKgM3: dens,
      unitWeightKNm3: Number((dens / 100).toFixed(2)),
      elasticModulusGPa: parseFloat(newMatE) || undefined,
      strengthMPa: parseFloat(newMatStrength) || undefined,
      thermalLambdaWmK: Math.max(0.01, parseFloat(newMatLambda) || 0.5),
      embodiedCarbonKgCO2ePerKg: parseFloat(newMatCarbon) || 0.2,
      costPerUnitINR: Math.max(0, parseFloat(newMatCost) || 0),
      costUnit: newMatUnit,
      fireRating: newMatCat === 'Concrete' ? 'REI 120' : newMatCat === 'Steel' ? 'R 60' : 'B',
      colorHex: newMatCat === 'Steel' ? '#3b82f6' : newMatCat === 'Timber' ? '#b45309' : newMatCat === 'Glass' ? '#7dd3fc' : '#cbd5e1',
      source: 'custom',
    };
    setBimMaterials((prev) => [...prev, mat]);
    setNewMatName('');
    notify(`Added custom BIM material "${mat.name}".`);
  };

  const handlePushAssemblyToSlabSection = (asm: BimCompositeAssembly) => {
    const concMat = materials.find((m) => m.type === 'Concrete') || materials[0];
    if (!concMat) return;
    const sec = bimAssemblyToSlabSection(asm, bimMaterials, concMat.id, sections.map((s) => s.id));
    onTransferSectionToStructural(sec);
    notify(`Transferred assembly "${asm.name}" → Structural Section "${sec.name}".`);
  };

  const handleAddCustomAssembly = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAsmName.trim()) return;
    const structMat = bimMaterials.find((m) => m.category === (newAsmType === 'Roof' ? 'Insulation' : 'Concrete'))?.id || bimMaterials[0].id;
    const finishMat = bimMaterials.find((m) => m.category === 'Finish')?.id || bimMaterials[0].id;
    const next: BimCompositeAssembly = {
      id: `ASM_${Date.now().toString(36).slice(-5).toUpperCase()}`,
      name: newAsmName.trim(),
      appliesTo: newAsmType,
      fireRating: 'REI 120',
      layers: [
        { materialId: finishMat, thicknessMm: 15, function: 'Finish' },
        { materialId: structMat, thicknessMm: newAsmType === 'Wall' ? 200 : 150, function: 'Structure' },
        { materialId: finishMat, thicknessMm: 15, function: 'Finish' },
      ],
    };
    setBimAssemblies((prev) => [...prev, next]);
    setNewAsmName('');
    notify(`Created composite assembly "${next.name}".`);
  };

  const handleImportMaterialsJson = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as { materials?: BimLibraryMaterial[]; assemblies?: BimCompositeAssembly[] };
      if (Array.isArray(parsed.materials)) setBimMaterials(parsed.materials);
      if (Array.isArray(parsed.assemblies)) setBimAssemblies(parsed.assemblies);
      notify(`Imported material library from ${file.name}.`);
    } catch {
      notify('Invalid material library JSON file.');
    } finally {
      e.target.value = '';
    }
  };

  // Parametric Preset runner
  const handleRunPreset = (preset: ParametricPresetId, transferToStructural: boolean) => {
    const gen = generateParametricBuilding(preset, materials, sections, {
      baysX: Math.max(1, parseInt(pBaysX, 10) || 3),
      baysZ: Math.max(1, parseInt(pBaysZ, 10) || 2),
      stories: Math.max(1, parseInt(pStories, 10) || 3),
      roofType: pRoofType,
      includePiles: pIncludePiles,
    });
    setArchElements(gen.archElements);
    if (transferToStructural) {
      onTransferStructuralModel(gen.structural);
      notify(`Generated "${gen.name}" & transferred structural frame to DSM solver!`);
    } else {
      notify(`Generated architectural BIM preset "${gen.name}" (${gen.archElements.length} elements).`);
    }
    setStudioMode('3d');
    setTimeout(() => triggerPreset('Fit'), 80);
  };

  const handleRunScript = () => {
    const log = runBimScriptCommands(scriptText);
    setScriptLogs(log.messages);
    if (log.ok) {
      setArchElements((prev) => (log.clearedArch ? log.addedArchElements : [...prev, ...log.addedArchElements]));
      notify(`Executed ${log.messages.length} command(s).`);
    }
  };

  // Schedules aggregation
  const scheduleRows = useMemo(() => {
    const buckets = new Map<string, { label: string; count: number; area: number; volume: number; weight: number; carbon: number; cost: number }>();
    for (const el of model.elements) {
      const key =
        scheduleGroupBy === 'category'
          ? el.category
          : scheduleGroupBy === 'storey'
            ? (model.storeys.find((s) => s.id === el.storeyId)?.name || el.storeyId)
            : el.materialName;
      const b = buckets.get(key) || { label: key, count: 0, area: 0, volume: 0, weight: 0, carbon: 0, cost: 0 };
      b.count++;
      b.area += el.quantities.areaM2 || 0;
      b.volume += el.quantities.volumeM3 || 0;
      b.weight += el.quantities.weightKg || 0;
      b.carbon += el.embodiedCarbonKgCO2e ?? (el.materialType === 'Concrete' ? (el.quantities.volumeM3 || 0) * 325 : el.materialType === 'Steel' ? (el.quantities.weightKg || 0) * 1.85 : 0);
      b.cost += el.estimatedCostINR ?? (el.materialType === 'Concrete' ? (el.quantities.volumeM3 || 0) * 6500 : el.materialType === 'Steel' ? (el.quantities.weightKg || 0) * 95 : 0);
      buckets.set(key, b);
    }
    return Array.from(buckets.values()).sort((a, b) => b.cost - a.cost);
  }, [model, scheduleGroupBy]);

  const exportScheduleCsv = () => {
    const lines = [
      `Group (${scheduleGroupBy}),Count,Area_m2,Volume_m3,Weight_kg,EmbodiedCarbon_kgCO2e,EstimatedCost_INR`,
      ...scheduleRows.map((r) => `"${r.label.replace(/"/g, '""')}",${r.count},${r.area.toFixed(2)},${r.volume.toFixed(3)},${r.weight.toFixed(1)},${r.carbon.toFixed(1)},${Math.round(r.cost)}`),
    ];
    downloadTextFile(lines.join('\n'), `Tensora_BIM_Schedule_${scheduleGroupBy}.csv`, 'text/csv;charset=utf-8');
  };

  // Engine handlers
  const handleConnectWasm = async () => {
    try {
      setEngineMsg('Connecting to Rust/WASM module...');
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
      setEngineMsg(`External WebGPU viewer attached: ${next.status.endpointOrUrl}`);
    } catch (err) {
      setEngineMsg(`Invalid viewer URL: ${err instanceof Error ? err.message : String(err)}`);
    }
  };
  const handleSendIfcToExternalViewer = async () => {
    if (!externalIframeRef.current || !adapter.postModelToExternalViewer) return;
    adapter.postModelToExternalViewer(externalIframeRef.current, await adapter.exportIfc4(model));
    setEngineMsg('Sent live IFC4 model payload to external WebGPU viewer iframe.');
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
        <div className="flex items-center gap-1">
          <span className="font-bold text-[#004A99] uppercase text-[10px] tracking-wider mr-1.5">BIM Studio</span>
          {([
            ['3d', '3D Model', Box],
            ['materials', 'Materials & Assemblies', ArrowLeftRight],
            ['sheets', '2D Sheets (Plan/Sec/Elev)', LayoutGrid],
            ['schedules', 'Schedules & Carbon', FileSpreadsheet],
            ['parametric', 'Parametric & Script', Sparkles],
          ] as const).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setStudioMode(id)}
              className={`px-2 py-0.5 rounded-sm border text-[10px] font-bold flex items-center gap-1 cursor-pointer transition-colors ${
                studioMode === id
                  ? 'bg-[#004A99] border-[#003366] text-white shadow-xs'
                  : 'bg-white border-[#C4D3E3] text-slate-700 hover:bg-[#F0F5FA] hover:text-[#004A99]'
              }`}
            >
              <Icon className="w-3 h-3" /> {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1.5">
          <span className="px-1.5 py-0.5 rounded-sm border text-[9px] font-mono font-bold bg-white border-[#C4D3E3] text-[#004A99] flex items-center gap-1">
            <Cpu className="w-3 h-3" />
            {adapter.status.kind === 'ts-cleanroom' ? 'TS Engine' : adapter.status.kind === 'rust-wasm-module' ? 'Rust/WASM' : 'WebGPU Bridge'}
          </span>
          <button type="button" onClick={handleExportIfc4} className="px-2 py-0.5 bg-[#004A99] hover:bg-[#003366] text-white rounded-sm text-[9.5px] font-bold flex items-center gap-1 cursor-pointer">
            <Download className="w-3 h-3" /> IFC4
          </button>
          <button type="button" onClick={handleExportIfcx} className="px-2 py-0.5 bg-white hover:bg-slate-50 border border-[#D1D1D1] text-[#004A99] rounded-sm text-[9.5px] font-bold cursor-pointer">
            IFCX
          </button>
          <button type="button" onClick={handleExportSamJson} className="px-2 py-0.5 bg-white hover:bg-slate-50 border border-[#D1D1D1] text-slate-700 rounded-sm text-[9.5px] font-bold cursor-pointer">
            SAM-JSON
          </button>
        </div>
      </div>

      {/* MODE 1: 3D MODEL WORKSPACE */}
      {studioMode === '3d' && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 bg-[#F0F0F0] border-b border-[#D1D1D1]">
            <div className="flex flex-wrap items-center gap-1.5">
              <button type="button" onClick={() => setShowLeftPanel((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${showLeftPanel ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]' : 'bg-white border-[#D1D1D1] text-slate-600'}`}>
                <PanelLeftClose className="w-3 h-3" /> Model
              </button>
              <div className="flex items-center bg-white border border-[#D1D1D1] rounded-sm p-0.5 gap-0.5">
                {(['Iso', 'Top', 'Front', 'Back', 'Left', 'Right', 'Fit'] as const).map((p) => (
                  <button key={p} type="button" onClick={() => triggerPreset(p)} className="px-1.5 py-0.5 text-[9.5px] font-bold text-slate-600 hover:bg-[#E8F0FE] hover:text-[#004A99] rounded-sm cursor-pointer">
                    {p === 'Fit' ? <Maximize2 className="w-3 h-3 inline" /> : p}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => setProjection((p) => (p === 'perspective' ? 'orthographic' : 'perspective'))} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9.5px] font-bold text-slate-700 cursor-pointer">
                {projection === 'perspective' ? 'Persp' : 'Ortho'}
              </button>
              <div className="flex items-center bg-white border border-[#D1D1D1] rounded-sm p-0.5 gap-0.5">
                <button type="button" onClick={() => setActiveTool('select')} className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-sm cursor-pointer flex items-center gap-0.5 ${activeTool === 'select' ? 'bg-[#004A99] text-white' : 'text-slate-600'}`}>
                  <Box className="w-3 h-3" /> Pick
                </button>
                <button type="button" onClick={() => { setActiveTool('measure'); setMeasurePoints([]); }} className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-sm cursor-pointer flex items-center gap-0.5 ${activeTool === 'measure' ? 'bg-[#004A99] text-white' : 'text-slate-600'}`}>
                  <Ruler className="w-3 h-3" /> Measure
                </button>
              </div>
              {measureSummary && (
                <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-sm font-mono text-[9.5px] text-amber-900">
                  <strong>{measureSummary.dist.toFixed(3)} m</strong>
                  <span>(ΔX {measureSummary.dx.toFixed(2)}, ΔY {measureSummary.dy.toFixed(2)}, ΔZ {measureSummary.dz.toFixed(2)})</span>
                  <button type="button" onClick={() => setMeasurePoints([])} className="text-rose-700 font-bold cursor-pointer">×</button>
                </div>
              )}
              <div className="flex items-center gap-1 bg-white border border-[#D1D1D1] rounded-sm px-1.5 py-0.5">
                <span className="text-[9px] font-bold text-slate-400 uppercase">Color:</span>
                <select value={colorMode} onChange={(e) => setColorMode(e.target.value as BimColorMode)} className="border-0 bg-transparent text-[10px] font-bold text-[#004A99] p-0 cursor-pointer">
                  <option value="category">By Category</option>
                  <option value="material">By Material</option>
                  <option value="storey">By Storey</option>
                  <option value="designRatio">By Design U.C.</option>
                  <option value="clash">By Clash</option>
                </select>
              </div>
              <div className="flex items-center gap-1 bg-white border border-[#D1D1D1] rounded-sm px-1.5 py-0.5">
                <Layers className="w-3 h-3 text-slate-500" />
                <input type="range" min="0" max="2" step="0.05" value={explodeFactor} onChange={(e) => setExplodeFactor(parseFloat(e.target.value))} className="w-14 h-1 accent-[#004A99] cursor-pointer" />
                <span className="font-mono text-[9px] w-7 text-right">{explodeFactor.toFixed(1)}×</span>
              </div>
              <div className="relative">
                <button type="button" onClick={() => setShowSectionMenu((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold flex items-center gap-1 cursor-pointer ${sectionCut.xEnabled || sectionCut.yEnabled || sectionCut.zEnabled ? 'bg-rose-50 border-rose-400 text-rose-800' : 'bg-white border-[#D1D1D1] text-slate-700'}`}>
                  <Scissors className="w-3 h-3" /> Section Cut
                </button>
                {showSectionMenu && (
                  <div className="absolute left-0 top-full mt-1 bg-white border border-[#D1D1D1] shadow-xl rounded-sm p-2.5 w-60 z-40 space-y-2">
                    <div className="flex justify-between items-center border-b border-[#EAEAEA] pb-1">
                      <span className="font-bold text-[10px] text-[#004A99] uppercase">3D Section Planes</span>
                      <button type="button" onClick={() => setSectionCut({ xEnabled: false, xValue: 0.5, xFlip: false, yEnabled: false, yValue: 0.5, yFlip: false, zEnabled: false, zValue: 0.5, zFlip: false })} className="text-[9px] text-rose-600 cursor-pointer">Reset</button>
                    </div>
                    {(['x', 'y', 'z'] as const).map((axis) => {
                      const enKey = `${axis}Enabled` as keyof BimSectionCut;
                      const valKey = `${axis}Value` as keyof BimSectionCut;
                      const flipKey = `${axis}Flip` as keyof BimSectionCut;
                      return (
                        <div key={axis} className="space-y-0.5">
                          <div className="flex items-center justify-between text-[10px]">
                            <label className="flex items-center gap-1 font-bold cursor-pointer">
                              <input type="checkbox" checked={Boolean(sectionCut[enKey])} onChange={(e) => setSectionCut((p) => ({ ...p, [enKey]: e.target.checked }))} />
                              {axis.toUpperCase()}-Plane Cut
                            </label>
                            <button type="button" onClick={() => setSectionCut((p) => ({ ...p, [flipKey]: !p[flipKey] }))} className="text-[9px] px-1 border border-[#D1D1D1] rounded-sm bg-slate-50 cursor-pointer">Flip</button>
                          </div>
                          <input type="range" min="0" max="1" step="0.01" value={sectionCut[valKey] as number} disabled={!sectionCut[enKey]} onChange={(e) => setSectionCut((p) => ({ ...p, [valKey]: parseFloat(e.target.value) }))} className="w-full accent-[#004A99]" />
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
              <button type="button" onClick={() => setShowEdges((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showEdges ? 'bg-slate-200 border-slate-400' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Edges</button>
              <button type="button" onClick={() => setShowGrid((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showGrid ? 'bg-slate-200 border-slate-400' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Grid</button>
              <button type="button" onClick={() => setShowSpaces((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showSpaces ? 'bg-purple-50 border-purple-300 text-purple-800' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Spaces</button>
              <button type="button" onClick={() => setShowClashMarkers((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showClashMarkers && clashes.length > 0 ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Clashes ({clashes.length})</button>
            </div>
            <button type="button" onClick={() => setShowRightPanel((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${showRightPanel ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]' : 'bg-white border-[#D1D1D1] text-slate-600'}`}>
              Inspector <PanelRightClose className="w-3 h-3" />
            </button>
          </div>

          <div className="flex-1 flex min-h-0 relative">
            {showLeftPanel && (
              <aside className="w-64 bg-white border-r border-[#D1D1D1] flex flex-col flex-shrink-0 min-h-0">
                <div className="grid grid-cols-3 border-b border-[#D1D1D1] bg-[#F0F0F0] text-[10px] font-bold">
                  {([['tree', 'Spatial Tree'], ['author', 'Authoring'], ['issues', `Issues (${issues.length})`]] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setLeftTab(id)} className={`py-1.5 border-b-2 cursor-pointer ${leftTab === id ? 'border-[#004A99] text-[#004A99] bg-white' : 'border-transparent text-slate-600'}`}>
                      {label}
                    </button>
                  ))}
                </div>

                {leftTab === 'tree' && (
                  <div className="flex-1 flex flex-col min-h-0 p-2 gap-2">
                    <input type="text" value={treeSearch} onChange={(e) => setTreeSearch(e.target.value)} placeholder="Filter elements, tags, GlobalId..." className="w-full" />
                    <div className="flex flex-wrap gap-1 border-b border-[#EAEAEA] pb-2">
                      {ALL_CATEGORIES.map((c) => {
                        const count = model.elements.filter((e) => e.category === c.id).length;
                        if (count === 0) return null;
                        const hidden = hiddenCategories.has(c.id);
                        return (
                          <button key={c.id} type="button" onClick={() => toggleCategory(c.id)} className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-semibold cursor-pointer ${hidden ? 'bg-slate-100 border-slate-300 text-slate-400 line-through' : 'bg-[#F0F5FA] border-[#BDD1E5] text-[#004A99]'}`}>
                            {c.label} ({count})
                          </button>
                        );
                      })}
                    </div>
                    <div className="flex-1 overflow-y-auto space-y-1 text-[10px]">
                      <div className="font-bold text-[#004A99] px-1">▾ {model.metadata.projectName}</div>
                      <div className="pl-2.5 text-slate-600 font-semibold">▾ {model.metadata.buildingName}</div>
                      <div className="pl-4 space-y-1">
                        {model.storeys.map((st) => {
                          const isExp = expandedStoreys[st.id] ?? true;
                          const stHidden = hiddenStoreyIds.has(st.id);
                          const els = st.elementIds.map((eid) => model.elementMap.get(eid)).filter((e): e is BimElement => Boolean(e) && (!searchLower || e!.name.toLowerCase().includes(searchLower) || e!.category.toLowerCase().includes(searchLower) || e!.globalId.toLowerCase().includes(searchLower)));
                          return (
                            <div key={st.id} className="border border-[#EAEAEA] rounded-sm">
                              <div className="flex items-center justify-between bg-[#F9F9F9] px-1.5 py-1">
                                <button type="button" onClick={() => setExpandedStoreys((p) => ({ ...p, [st.id]: !isExp }))} className="flex items-center gap-1 font-bold text-slate-800 truncate cursor-pointer text-left">
                                  {isExp ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />}
                                  <span className="truncate">{st.name}</span>
                                </button>
                                <div className="flex items-center gap-1">
                                  <span className="font-mono text-[9px] text-slate-400">{els.length}</span>
                                  <button type="button" onClick={() => toggleStoreyVisibility(st.id)} className="text-slate-500 hover:text-[#004A99] cursor-pointer">
                                    {stHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                                  </button>
                                </div>
                              </div>
                              {isExp && (
                                <div className="max-h-44 overflow-y-auto divide-y divide-[#F3F3F3]">
                                  {els.map((el) => (
                                    <div key={el.id} className={`flex items-center justify-between px-2 py-0.5 cursor-pointer ${selectedElementId === el.id ? 'bg-[#E8F0FE] text-[#004A99] font-bold' : 'hover:bg-slate-50 text-slate-700'}`} onClick={() => { focusOnElement(el); setRightTab('props'); }}>
                                      <div className="truncate pr-1">
                                        <span className="text-[8.5px] font-mono text-slate-400 mr-1">{el.category.replace('Ifc', '').slice(0, 3).toUpperCase()}</span>
                                        <span className={hiddenElementIds.has(el.id) ? 'line-through text-slate-400' : ''}>{el.name}</span>
                                      </div>
                                      <button type="button" onClick={(ev) => { ev.stopPropagation(); toggleElementVisibility(el.id); }} className="text-slate-400 hover:text-[#004A99] cursor-pointer">
                                        {manuallyHiddenIds.has(el.id) ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}
                                      </button>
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
                  <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 text-[10px]">
                    <button type="button" onClick={handleAutoEncloseBuilding} className="w-full py-1.5 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer">
                      + Auto-Enclose Level @ {archElev}m (incl. Roof)
                    </button>
                    <form onSubmit={handleAddArchElement} className="space-y-2 border border-[#D1D1D1] rounded-sm p-2 bg-[#F9F9F9]">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block">Element</label>
                          <select value={archKind} onChange={(e) => setArchKind(e.target.value as BimArchElement['kind'])} className="w-full">
                            <option value="wall">Wall (Layered)</option>
                            <option value="curtainWall">Curtain Wall</option>
                            <option value="roof">Roof (Flat/Gable/Shed)</option>
                            <option value="stair">Stair (Straight/U)</option>
                            <option value="pile">Pile Foundation</option>
                            <option value="door">Door (Hosted)</option>
                            <option value="window">Window (Hosted)</option>
                            <option value="space">Room / Space</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block">Storey (m)</label>
                          <select value={archElev} onChange={(e) => setArchElev(parseFloat(e.target.value))} className="w-full">
                            {model.storeys.map((st) => <option key={st.id} value={st.elevation}>{st.elevation.toFixed(2)} m</option>)}
                          </select>
                        </div>
                      </div>
                      <input type="text" value={archName} onChange={(e) => setArchName(e.target.value)} placeholder="Name / Mark" className="w-full" />
                      {archKind === 'wall' && (
                        <select value={archAssemblyId} onChange={(e) => setArchAssemblyId(e.target.value)} className="w-full">
                          {bimAssemblies.filter((a) => a.appliesTo === 'Wall').map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                        </select>
                      )}
                      {archKind !== 'door' && archKind !== 'window' && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <div><label className="text-[9px] text-slate-500 block">{archKind === 'pile' ? 'Center X' : archKind === 'stair' ? 'Origin X' : 'X1 (m)'}</label><input type="number" step="0.5" value={archX1} onChange={(e) => setArchX1(e.target.value)} className="w-full" /></div>
                          <div><label className="text-[9px] text-slate-500 block">{archKind === 'pile' ? 'Center Z' : archKind === 'stair' ? 'Origin Z' : 'Z1 (m)'}</label><input type="number" step="0.5" value={archZ1} onChange={(e) => setArchZ1(e.target.value)} className="w-full" /></div>
                          {archKind !== 'pile' && archKind !== 'stair' && (
                            <>
                              <div><label className="text-[9px] text-slate-500 block">X2 (m)</label><input type="number" step="0.5" value={archX2} onChange={(e) => setArchX2(e.target.value)} className="w-full" /></div>
                              <div><label className="text-[9px] text-slate-500 block">Z2 (m)</label><input type="number" step="0.5" value={archZ2} onChange={(e) => setArchZ2(e.target.value)} className="w-full" /></div>
                            </>
                          )}
                        </div>
                      )}
                      {archKind === 'roof' && (
                        <div className="grid grid-cols-3 gap-1">
                          <select value={archRoofStyle} onChange={(e) => setArchRoofStyle(e.target.value as 'flat' | 'gable' | 'shed')}>
                            <option value="gable">Gable</option>
                            <option value="shed">Shed</option>
                            <option value="flat">Flat</option>
                          </select>
                          <input type="number" step="0.1" value={archRoofPitch} onChange={(e) => setArchRoofPitch(e.target.value)} title="Pitch height (m)" />
                          <input type="number" step="0.1" value={archRoofOverhang} onChange={(e) => setArchRoofOverhang(e.target.value)} title="Overhang (m)" />
                        </div>
                      )}
                      {archKind === 'stair' && (
                        <div className="grid grid-cols-3 gap-1">
                          <select value={archStairShape} onChange={(e) => setArchStairShape(e.target.value as 'straight' | 'u-shape')}>
                            <option value="straight">Straight</option>
                            <option value="u-shape">U-Shape</option>
                          </select>
                          <input type="number" step="0.1" value={archStairWidth} onChange={(e) => setArchStairWidth(e.target.value)} title="Width (m)" />
                          <input type="number" step="0.2" value={archStairRun} onChange={(e) => setArchStairRun(e.target.value)} title="Run (m)" />
                        </div>
                      )}
                      {archKind === 'pile' && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <div><label className="text-[9px] text-slate-500 block">Diameter (m)</label><input type="number" step="0.05" value={archPileDia} onChange={(e) => setArchPileDia(e.target.value)} className="w-full" /></div>
                          <div><label className="text-[9px] text-slate-500 block">Length (m)</label><input type="number" step="0.5" value={archPileLen} onChange={(e) => setArchPileLen(e.target.value)} className="w-full" /></div>
                        </div>
                      )}
                      {(archKind === 'wall' || archKind === 'curtainWall' || archKind === 'space' || archKind === 'stair') && (
                        <div className="grid grid-cols-2 gap-1.5">
                          <div><label className="text-[9px] text-slate-500 block">{archKind === 'stair' ? 'Rise (m)' : 'Height (m)'}</label><input type="number" step="0.1" value={archHeight} onChange={(e) => setArchHeight(e.target.value)} className="w-full" /></div>
                          {archKind === 'space'
                            ? <div><label className="text-[9px] text-slate-500 block">Occupancy</label><input type="text" value={archOccupancy} onChange={(e) => setArchOccupancy(e.target.value)} className="w-full" /></div>
                            : archKind !== 'stair' && <div><label className="text-[9px] text-slate-500 block">Thickness (m)</label><input type="number" step="0.01" value={archThick} onChange={(e) => setArchThick(e.target.value)} className="w-full" /></div>}
                        </div>
                      )}
                      {(archKind === 'door' || archKind === 'window') && (
                        <>
                          <select value={archHostWallId || hostableWalls[0]?.id || ''} onChange={(e) => setArchHostWallId(e.target.value)} className="w-full">
                            {hostableWalls.map((w) => <option key={w.id} value={w.id}>{w.name} (@{w.storeyElevation}m)</option>)}
                            {hostableWalls.length === 0 && <option value="">No walls yet</option>}
                          </select>
                          <div className="grid grid-cols-2 gap-1.5">
                            <div><label className="text-[9px] text-slate-500 block">Offset (m)</label><input type="number" step="0.1" value={archOffset} onChange={(e) => setArchOffset(e.target.value)} className="w-full" /></div>
                            <div><label className="text-[9px] text-slate-500 block">Width (m)</label><input type="number" step="0.1" value={archOpWidth} onChange={(e) => setArchOpWidth(e.target.value)} className="w-full" /></div>
                            <div><label className="text-[9px] text-slate-500 block">Height (m)</label><input type="number" step="0.1" value={archOpHeight} onChange={(e) => setArchOpHeight(e.target.value)} className="w-full" /></div>
                            {archKind === 'window' && <div><label className="text-[9px] text-slate-500 block">Sill (m)</label><input type="number" step="0.1" value={archSill} onChange={(e) => setArchSill(e.target.value)} className="w-full" /></div>}
                          </div>
                        </>
                      )}
                      {(archKind === 'wall' || archKind === 'curtainWall') && (
                        <div className="flex items-center justify-between gap-2">
                          <input type="text" value={archFireRating} onChange={(e) => setArchFireRating(e.target.value)} placeholder="Fire Rating" className="w-24" />
                          <label className="flex items-center gap-1 text-[9.5px] font-semibold cursor-pointer">
                            <input type="checkbox" checked={archLoadBearing} onChange={(e) => setArchLoadBearing(e.target.checked)} /> Load Bearing
                          </label>
                        </div>
                      )}
                      <button type="submit" className="w-full py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-sm flex items-center justify-center gap-1 cursor-pointer">
                        <Plus className="w-3 h-3" /> Add {archKind}
                      </button>
                    </form>
                    <div className="space-y-1">
                      <div className="font-bold text-slate-600 uppercase text-[9px]">Authored ({archElements.length})</div>
                      {archElements.map((a) => (
                        <div key={a.id} className="flex items-center justify-between border border-[#EAEAEA] bg-white rounded-sm px-2 py-1">
                          <button type="button" onClick={() => { const el = model.elementMap.get(`BIM_${a.id}`); if (el) focusOnElement(el); }} className="truncate text-left cursor-pointer hover:text-[#004A99] font-semibold">
                            <span className="font-mono text-[8.5px] text-slate-400 mr-1">{a.kind.toUpperCase()}</span>{a.name}
                          </button>
                          <button type="button" onClick={() => handleDeleteArchElement(a.id)} className="text-rose-600 cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {leftTab === 'issues' && (
                  <div className="flex-1 flex flex-col min-h-0 p-2 gap-2 text-[10px]">
                    <form onSubmit={handleCreateIssue} className="space-y-1.5 border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2">
                      <input type="text" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} placeholder="Issue title..." className="w-full" />
                      <input type="text" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} placeholder="Action / description..." className="w-full" />
                      <div className="grid grid-cols-2 gap-1">
                        <select value={issuePriority} onChange={(e) => setIssuePriority(e.target.value as BimIssue['priority'])}><option value="Critical">Critical</option><option value="High">High</option><option value="Normal">Normal</option><option value="Low">Low</option></select>
                        <select value={issueType} onChange={(e) => setIssueType(e.target.value as BimIssue['type'])}><option value="Coordination">Coordination</option><option value="Clash">Clash</option><option value="Design">Design</option><option value="IDS">IDS</option><option value="RFI">RFI</option></select>
                      </div>
                      <input type="text" value={issueAssignee} onChange={(e) => setIssueAssignee(e.target.value)} placeholder="Assignee" className="w-full" />
                      <div className="flex gap-1">
                        <button type="submit" className="flex-1 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Log Issue</button>
                        <button type="button" disabled={issues.length === 0} onClick={() => downloadTextFile(exportIssuesToBcfJson(issues, model.metadata.projectName), 'Tensora_Issues.bcf.json', 'application/json')} className="px-2 py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm disabled:opacity-40 cursor-pointer">BCF</button>
                      </div>
                    </form>
                    <select value={issueFilter} onChange={(e) => setIssueFilter(e.target.value)} className="w-full">
                      <option value="ALL">All Statuses ({issues.length})</option>
                      <option value="Open">Open</option><option value="In Progress">In Progress</option><option value="Resolved">Resolved</option><option value="Closed">Closed</option>
                    </select>
                    <div className="flex-1 overflow-y-auto space-y-1.5">
                      {filteredIssues.map((iss) => (
                        <div key={iss.id} className="border border-[#D1D1D1] bg-white rounded-sm p-2 space-y-1">
                          <div className="flex items-start justify-between gap-1">
                            <button type="button" onClick={() => { if (iss.viewpoint) setFocusRequest({ id: reqSeqRef.current++, position: iss.viewpoint.position, target: iss.viewpoint.target }); if (iss.elementIds[0]) setSelectedElementId(iss.elementIds[0]); }} className="font-bold text-left text-[#004A99] hover:underline cursor-pointer">
                              {iss.title}
                            </button>
                            <button type="button" onClick={() => setIssues((p) => p.filter((x) => x.id !== iss.id))} className="text-rose-500 cursor-pointer"><Trash2 className="w-3 h-3" /></button>
                          </div>
                          <div className="text-[9px] text-slate-600">{iss.description}</div>
                          <div className="flex items-center justify-between">
                            <span className="px-1 py-0.5 bg-slate-100 rounded-xs text-[8.5px] font-bold">{iss.priority} · {iss.type}</span>
                            <select value={iss.status} onChange={(e) => setIssues((p) => p.map((x) => (x.id === iss.id ? { ...x, status: e.target.value as BimIssue['status'] } : x)))} className="text-[9px] p-0.5">
                              <option value="Open">Open</option><option value="In Progress">In Progress</option><option value="Resolved">Resolved</option><option value="Closed">Closed</option>
                            </select>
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
                    <span className="font-bold">External WebGPU Viewer Bridge: {adapter.status.endpointOrUrl}</span>
                    <div className="flex gap-1.5">
                      <button type="button" onClick={handleSendIfcToExternalViewer} className="px-2 py-0.5 bg-white text-[#004A99] font-bold rounded-sm cursor-pointer">Push Live IFC4</button>
                      <button type="button" onClick={() => setAdapter(createBuiltinAdapter())} className="px-2 py-0.5 bg-rose-600 text-white font-bold rounded-sm cursor-pointer">Back to 3D</button>
                    </div>
                  </div>
                  <iframe ref={externalIframeRef} src={adapter.status.endpointOrUrl} title="External WebGPU BIM Viewer" className="flex-1 w-full border-0 bg-white" sandbox="allow-scripts allow-same-origin allow-downloads" />
                </div>
              ) : (
                <BimViewport3D
                  model={model} gridSettings={gridSettings} hiddenElementIds={hiddenElementIds}
                  selectedElementId={selectedElementId} onSelectElement={(id) => { setSelectedElementId(id); if (id) setRightTab('props'); }}
                  colorMode={colorMode} showEdges={showEdges} showGrid={showGrid} showSpaces={showSpaces} showClashMarkers={showClashMarkers}
                  clashes={clashes} explodeFactor={explodeFactor} sectionCut={sectionCut} projection={projection} activeTool={activeTool}
                  measurePoints={measurePoints} onAddMeasurePoint={(pt) => setMeasurePoints((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]))}
                  presetRequest={presetRequest} focusRequest={focusRequest} cameraApiRef={cameraApiRef}
                />
              )}
            </div>

            {showRightPanel && (
              <aside className="w-72 bg-white border-l border-[#D1D1D1] flex flex-col flex-shrink-0 min-h-0">
                <div className="grid grid-cols-4 border-b border-[#D1D1D1] bg-[#F0F0F0] text-[9.5px] font-bold">
                  {([['props', 'Props'], ['clashes', `Clash${clashes.length ? `(${clashes.length})` : ''}`], ['ids', 'IDS'], ['exchange', 'Exchange']] as const).map(([id, label]) => (
                    <button key={id} type="button" onClick={() => setRightTab(id)} className={`py-1.5 border-b-2 cursor-pointer ${rightTab === id ? 'border-[#004A99] text-[#004A99] bg-white' : 'border-transparent text-slate-600'}`}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 text-[10px]">
                  {rightTab === 'props' && (
                    selectedElement ? (
                      <>
                        <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2 space-y-1">
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-bold text-[#004A99] truncate">{selectedElement.name}</span>
                            <span className="px-1 py-0.5 bg-white border border-[#BDD1E5] rounded-xs font-mono text-[8.5px] text-[#004A99]">{selectedElement.category}</span>
                          </div>
                          <div className="flex items-center justify-between font-mono text-[9px] text-slate-600">
                            <span className="truncate">GUID: {selectedElement.globalId}</span>
                            <button type="button" onClick={() => { navigator.clipboard?.writeText(selectedElement.globalId); setCopiedGuid(true); setTimeout(() => setCopiedGuid(false), 1200); }} className="flex items-center gap-0.5 text-[#004A99] cursor-pointer">
                              <Copy className="w-2.5 h-2.5" /> {copiedGuid ? 'Copied' : 'Copy'}
                            </button>
                          </div>
                          <div className="grid grid-cols-2 gap-1 text-[9px] pt-1 border-t border-[#BDD1E5]">
                            <div>Disc: <strong>{selectedElement.discipline}</strong></div>
                            <div>Elev: <strong className="font-mono">{selectedElement.storeyElevation.toFixed(2)}m</strong></div>
                            <div>Mat: <strong>{selectedElement.materialName}</strong></div>
                            <div>Fire: <strong>{selectedElement.fireRating || 'N/A'}</strong></div>
                            {selectedElement.embodiedCarbonKgCO2e !== undefined && <div>Carbon: <strong className="font-mono">{selectedElement.embodiedCarbonKgCO2e} kgCO₂e</strong></div>}
                            {selectedElement.estimatedCostINR !== undefined && <div>Cost: <strong className="font-mono">₹{selectedElement.estimatedCostINR.toLocaleString('en-IN')}</strong></div>}
                          </div>
                          <div className="flex gap-1 pt-1">
                            {(selectedElement.linkedFrameId || selectedElement.linkedSlabId || selectedElement.linkedJointId) && onJumpToStructuralMember && (
                              <button type="button" onClick={() => onJumpToStructuralMember({ frameId: selectedElement.linkedFrameId, slabId: selectedElement.linkedSlabId, jointId: selectedElement.linkedJointId })} className="flex-1 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer text-[9.5px]">
                                Open in Structural View
                              </button>
                            )}
                            {selectedElement.linkedArchId && (
                              <button type="button" onClick={() => handleDeleteArchElement(selectedElement.linkedArchId!)} className="px-2 py-1 bg-rose-600 text-white font-bold rounded-sm cursor-pointer text-[9.5px]">Delete</button>
                            )}
                          </div>
                        </div>
                        {selectedElement.propertySets.map((ps) => (
                          <div key={ps.name} className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                            <div className="bg-[#F0F0F0] px-2 py-1 font-bold text-[#004A99] text-[9.5px] border-b border-[#D1D1D1]">{ps.name}</div>
                            <table className="w-full text-[9.5px] font-mono">
                              <tbody>
                                {Object.entries(ps.properties).map(([k, v]) => (
                                  <tr key={k} className="border-b border-[#F3F3F3] last:border-b-0">
                                    <td className="px-2 py-0.5 text-slate-500 font-sans w-1/2">{k}</td>
                                    <td className="px-2 py-0.5 text-slate-800 text-right font-semibold">{String(v)}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        ))}
                      </>
                    ) : (
                      <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2.5 space-y-2">
                        <div className="font-bold text-[#004A99] uppercase text-[9.5px]">Model KPIs</div>
                        <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                          <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]"><div className="text-[8.5px] text-slate-500 font-sans">Elements</div><div className="font-bold">{model.stats.totalElements}</div></div>
                          <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]"><div className="text-[8.5px] text-slate-500 font-sans">Storeys</div><div className="font-bold">{model.storeys.length}</div></div>
                          <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]"><div className="text-[8.5px] text-slate-500 font-sans">Concrete</div><div className="font-bold">{model.stats.totalConcreteM3} m³</div></div>
                          <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]"><div className="text-[8.5px] text-slate-500 font-sans">Steel</div><div className="font-bold">{model.stats.totalSteelKg} kg</div></div>
                          <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]"><div className="text-[8.5px] text-slate-500 font-sans">Carbon</div><div className="font-bold">{(model.stats.totalEmbodiedCarbonKgCO2e / 1000).toFixed(2)} tCO₂e</div></div>
                          <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]"><div className="text-[8.5px] text-slate-500 font-sans">Est. Cost</div><div className="font-bold">₹{(model.stats.totalEstimatedCostINR / 1e5).toFixed(2)} L</div></div>
                        </div>
                      </div>
                    )
                  )}

                  {rightTab === 'clashes' && (
                    <div className="space-y-2">
                      <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1"><AlertTriangle className="w-3 h-3" /> Clash Check</div>
                        <div className="grid grid-cols-2 gap-1.5">
                          <div><label className="text-[9px] text-slate-500 block">Tolerance (mm)</label><input type="number" min="5" value={clashTolMm} onChange={(e) => setClashTolMm(Math.max(5, parseInt(e.target.value, 10) || 25))} className="w-full" /></div>
                          <div><label className="text-[9px] text-slate-500 block">Clearance (mm)</label><input type="number" min="0" value={clashClearanceMm} onChange={(e) => setClashClearanceMm(Math.max(0, parseInt(e.target.value, 10) || 0))} className="w-full" /></div>
                        </div>
                        <label className="flex items-center gap-1 text-[9.5px]"><input type="checkbox" checked={includeStructJoints} onChange={(e) => setIncludeStructJoints(e.target.checked)} /> Include beam/col nodes</label>
                        <button type="button" onClick={handleRunClashes} className="w-full py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">Run Clash Check</button>
                      </div>
                      {clashes.map((c) => (
                        <div key={c.id} className="border border-[#D1D1D1] bg-white rounded-sm p-2 space-y-1">
                          <div className="flex justify-between">
                            <span className={`px-1 py-0.5 rounded-xs text-[8.5px] font-bold ${c.severity === 'Critical' ? 'bg-rose-100 text-rose-800' : 'bg-amber-100 text-amber-800'}`}>{c.severity} · {c.penetrationDepthMm}mm</span>
                            <button type="button" onClick={() => { setIssues((p) => [createIssueFromClash(c), ...p]); setLeftTab('issues'); }} className="text-[9px] text-[#004A99] font-bold cursor-pointer">+ Issue</button>
                          </div>
                          <button type="button" onClick={() => { setColorMode('clash'); setShowClashMarkers(true); setSelectedElementId(c.elementAId); setFocusRequest({ id: reqSeqRef.current++, target: c.midpoint, radius: 1.6 }); }} className="text-left font-semibold hover:text-[#004A99] cursor-pointer">
                            {c.pairLabel}: {c.elementAName} × {c.elementBName}
                          </button>
                        </div>
                      ))}
                      {clashesRan && clashes.length === 0 && <div className="p-2.5 bg-emerald-50 border border-emerald-200 rounded-sm text-emerald-800 font-bold text-center"><CheckCircle2 className="w-3.5 h-3.5 inline mr-1" /> Zero clashes!</div>}
                    </div>
                  )}

                  {rightTab === 'ids' && (
                    <div className="space-y-2">
                      <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1"><ShieldCheck className="w-3.5 h-3.5" /> IDS Rule Audit</div>
                        <div className="space-y-1 max-h-36 overflow-y-auto">
                          {idsRules.map((r) => (
                            <label key={r.id} className="flex items-start gap-1.5 text-[9.5px]">
                              <input type="checkbox" checked={r.enabled} onChange={(e) => setIdsRules((p) => p.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))} />
                              <span><strong>{r.name}</strong></span>
                            </label>
                          ))}
                        </div>
                        <button type="button" onClick={handleRunIds} className="w-full py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">Run IDS Audit</button>
                      </div>
                      {idsResults.length > 0 && <div className="flex justify-between px-2 py-1 bg-slate-50 border border-[#D1D1D1] rounded-sm font-bold text-[9.5px]"><span className="text-emerald-700">PASS: {idsPassedCount}</span><span className="text-rose-700">FAIL: {idsFailedCount}</span></div>}
                      {idsResults.map((res) => (
                        <div key={res.ruleId} className="border border-[#D1D1D1] bg-white rounded-sm p-2 space-y-0.5">
                          <div className="flex justify-between"><strong>{res.ruleName}</strong><span className={`px-1 rounded-xs text-[8.5px] font-bold ${res.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>{res.status}</span></div>
                          <div className="text-[9px] text-slate-500">{res.message}</div>
                          {res.failedElementIds.length > 0 && (
                            <div className="flex flex-wrap gap-1 pt-0.5">
                              {res.failedElementIds.slice(0, 6).map((fid) => {
                                const el = model.elementMap.get(fid);
                                return <button key={fid} type="button" onClick={() => el && focusOnElement(el)} className="px-1 bg-rose-50 border border-rose-200 text-rose-800 rounded-xs text-[8.5px] font-mono cursor-pointer">{el?.tag || fid}</button>;
                              })}
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {rightTab === 'exchange' && (
                    <div className="space-y-2.5">
                      <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1"><FileCode2 className="w-3.5 h-3.5" /> OpenBIM Files</div>
                        <button type="button" onClick={handleExportIfc4} className="w-full py-1.5 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">Export IFC4 STEP (.ifc)</button>
                        <button type="button" onClick={handleExportIfcx} className="w-full py-1 bg-white border border-[#D1D1D1] text-[#004A99] font-bold rounded-sm cursor-pointer">Export IFCX (.ifcx)</button>
                        <button type="button" onClick={handleExportSamJson} className="w-full py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer">Export SAM-JSON (.samjson)</button>
                        <button type="button" onClick={() => fileInputRef.current?.click()} className="w-full py-1.5 bg-emerald-700 text-white font-bold rounded-sm flex items-center justify-center gap-1 cursor-pointer"><Upload className="w-3 h-3" /> Import IFC4 / IFC2x3</button>
                        <input ref={fileInputRef} type="file" accept=".ifc,.txt" onChange={handleImportIfc} className="hidden" />
                        {importSummary && (
                          <div className="bg-white border border-[#D1D1D1] rounded-sm p-1.5 text-[9px]">
                            <div className="font-bold truncate">{importSummary.fileName}</div>
                            <div className="font-mono text-slate-600">{importSummary.schema} · {importSummary.entities} ents · {importSummary.elements} elems</div>
                            {importedElements.length > 0 && <button type="button" onClick={() => { setImportedElements([]); setImportSummary(null); }} className="text-rose-600 font-bold cursor-pointer">Clear Overlay</button>}
                          </div>
                        )}
                      </div>
                      <div className="border border-indigo-200 bg-indigo-50/50 rounded-sm p-2 space-y-1.5">
                        <div className="font-bold text-indigo-900 uppercase text-[9.5px] flex items-center gap-1"><Cpu className="w-3.5 h-3.5" /> Rust / WASM / WebGPU Bridge</div>
                        <div className="text-[9px] font-mono">WASM: {adapter.status.wasmSupported ? 'YES' : 'NO'} · WebGPU: {adapter.status.webGpuSupported ? 'YES' : 'NO'}</div>
                        <input type="text" value={wasmUrlInput} onChange={(e) => setWasmUrlInput(e.target.value)} placeholder="https://host/tensora_bim_wasm.js" className="w-full" />
                        <button type="button" onClick={handleConnectWasm} className="w-full py-1 bg-indigo-700 text-white font-bold rounded-sm cursor-pointer">Connect Rust/WASM</button>
                        <input type="text" value={externalViewerUrlInput} onChange={(e) => setExternalViewerUrlInput(e.target.value)} placeholder="https://viewer.example.com" className="w-full" />
                        <button type="button" onClick={handleConnectExternalViewer} className="w-full py-1 bg-white border border-indigo-300 text-indigo-900 font-bold rounded-sm cursor-pointer">Open External WebGPU Bridge</button>
                        {engineMsg && <div className="text-[9px] font-mono bg-white border border-indigo-200 p-1 rounded-sm">{engineMsg}</div>}
                      </div>
                    </div>
                  )}
                </div>
              </aside>
            )}
          </div>
        </>
      )}

      {/* MODE 2: TRANSFERABLE MATERIALS & COMPOSITE ASSEMBLIES */}
      {studioMode === 'materials' && (
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-0">
          {/* Material Library */}
          <div className="bg-white border border-[#D1D1D1] rounded-sm flex flex-col overflow-hidden">
            <div className="bg-[#F0F0F0] border-b border-[#D1D1D1] px-3 py-2 flex flex-wrap items-center justify-between gap-2">
              <span className="font-bold text-[#004A99] uppercase text-[10.5px]">BIM Material Library ({bimMaterials.length})</span>
              <div className="flex gap-1.5">
                <button type="button" onClick={handlePullStructuralMaterials} className="px-2 py-0.5 bg-[#004A99] text-white text-[9.5px] font-bold rounded-sm cursor-pointer">← Pull Structural ({materials.length})</button>
                <button type="button" onClick={() => downloadTextFile(JSON.stringify({ materials: bimMaterials, assemblies: bimAssemblies }, null, 2), 'Tensora_Material_Library.json', 'application/json')} className="px-2 py-0.5 bg-white border border-[#D1D1D1] text-[9.5px] font-bold rounded-sm cursor-pointer">Export JSON</button>
                <button type="button" onClick={() => matImportRef.current?.click()} className="px-2 py-0.5 bg-white border border-[#D1D1D1] text-[9.5px] font-bold rounded-sm cursor-pointer">Import</button>
                <input ref={matImportRef} type="file" accept=".json" onChange={handleImportMaterialsJson} className="hidden" />
              </div>
            </div>
            <div className="overflow-auto max-h-80">
              <table className="w-full text-[9.5px] border-collapse font-mono">
                <thead className="bg-slate-50 border-b border-[#D1D1D1] font-sans text-slate-600 sticky top-0">
                  <tr>
                    <th className="p-1.5 text-left">Material</th>
                    <th className="p-1.5">Cat</th>
                    <th className="p-1.5 text-right">kg/m³</th>
                    <th className="p-1.5 text-right">λ W/mK</th>
                    <th className="p-1.5 text-right">kgCO₂e/kg</th>
                    <th className="p-1.5 text-right">₹/unit</th>
                    <th className="p-1.5 text-center">Transfer</th>
                  </tr>
                </thead>
                <tbody>
                  {bimMaterials.map((bm) => (
                    <tr key={bm.id} className="border-b border-[#F1F5F9] hover:bg-slate-50">
                      <td className="p-1.5 font-sans font-semibold flex items-center gap-1.5">
                        <span className="w-2.5 h-2.5 rounded-xs border border-slate-400 inline-block flex-shrink-0" style={{ backgroundColor: bm.colorHex }} />
                        <span>{bm.name}</span>
                      </td>
                      <td className="p-1.5 text-center">{bm.category}</td>
                      <td className="p-1.5 text-right">{bm.densityKgM3}</td>
                      <td className="p-1.5 text-right">{bm.thermalLambdaWmK}</td>
                      <td className="p-1.5 text-right">{bm.embodiedCarbonKgCO2ePerKg}</td>
                      <td className="p-1.5 text-right">{bm.costPerUnitINR}/{bm.costUnit}</td>
                      <td className="p-1.5 text-center">
                        {(bm.category === 'Concrete' || bm.category === 'Steel') ? (
                          <button type="button" onClick={() => handlePushMaterialToStructural(bm)} className="px-1.5 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-xs font-sans font-bold text-[8.5px] cursor-pointer">
                            → Solver
                          </button>
                        ) : <span className="text-slate-400 text-[8.5px]">Arch</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <form onSubmit={handleAddBimMaterial} className="p-2.5 bg-[#F9F9F9] border-t border-[#D1D1D1] grid grid-cols-4 gap-1.5 text-[9.5px]">
              <input type="text" value={newMatName} onChange={(e) => setNewMatName(e.target.value)} placeholder="New material name" className="col-span-2" />
              <select value={newMatCat} onChange={(e) => setNewMatCat(e.target.value as BimMaterialCategory)}>
                {(['Concrete', 'Steel', 'Masonry', 'Timber', 'Glass', 'Insulation', 'Finish', 'Aluminium', 'Waterproofing'] as const).map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select value={newMatUnit} onChange={(e) => setNewMatUnit(e.target.value as 'm3' | 'kg' | 'm2')}><option value="m3">₹/m³</option><option value="kg">₹/kg</option><option value="m2">₹/m²</option></select>
              <input type="number" step="10" value={newMatDensity} onChange={(e) => setNewMatDensity(e.target.value)} placeholder="kg/m³" />
              <input type="number" step="0.1" value={newMatStrength} onChange={(e) => setNewMatStrength(e.target.value)} placeholder="MPa" />
              <input type="number" step="0.1" value={newMatE} onChange={(e) => setNewMatE(e.target.value)} placeholder="E (GPa)" />
              <input type="number" step="0.01" value={newMatLambda} onChange={(e) => setNewMatLambda(e.target.value)} placeholder="λ" />
              <input type="number" step="0.01" value={newMatCarbon} onChange={(e) => setNewMatCarbon(e.target.value)} placeholder="kgCO₂e/kg" />
              <input type="number" step="10" value={newMatCost} onChange={(e) => setNewMatCost(e.target.value)} placeholder="Cost ₹" />
              <button type="submit" className="col-span-2 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Add Custom Material</button>
            </form>
          </div>

          {/* Composite Assemblies */}
          <div className="bg-white border border-[#D1D1D1] rounded-sm flex flex-col overflow-hidden">
            <div className="bg-[#F0F0F0] border-b border-[#D1D1D1] px-3 py-2 flex items-center justify-between">
              <span className="font-bold text-[#004A99] uppercase text-[10.5px]">Multi-Layer Assemblies (Wall / Slab / Roof)</span>
              <span className="text-[9px] text-slate-500">ISO 6946 U-Value &amp; Cost</span>
            </div>
            <div className="flex-1 overflow-y-auto p-2.5 space-y-2 max-h-96">
              {bimAssemblies.map((asm) => {
                const props = computeAssemblyProps(asm, bimMaterials);
                return (
                  <div key={asm.id} className="border border-[#D1D1D1] rounded-sm p-2 bg-[#F9F9F9] space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-800">{asm.name}</span>
                        <span className="ml-1.5 px-1 py-0.5 bg-blue-50 border border-blue-200 text-[#004A99] rounded-xs text-[8.5px] font-bold">{asm.appliesTo}</span>
                      </div>
                      {(asm.appliesTo === 'Slab' || asm.appliesTo === 'Roof') && (
                        <button type="button" onClick={() => handlePushAssemblyToSlabSection(asm)} className="px-2 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-sm text-[9px] font-bold cursor-pointer">
                          → Slab Section
                        </button>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {asm.layers.map((l, idx) => {
                        const mat = bimMaterials.find((m) => m.id === l.materialId);
                        return (
                          <span key={idx} className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] rounded-xs text-[8.5px] font-mono">
                            {l.thicknessMm}mm {mat?.name.split(' ')[0] || l.materialId} ({l.function})
                          </span>
                        );
                      })}
                    </div>
                    <div className="grid grid-cols-4 gap-1 font-mono text-[9px] text-slate-700 pt-1 border-t border-[#E5E5E5]">
                      <span>Thk: <strong>{props.totalThicknessMm}mm</strong></span>
                      <span>DL: <strong>{props.arealWeightKNm2} kN/m²</strong></span>
                      <span>U: <strong>{props.uValueWm2K} W/m²K</strong></span>
                      <span>₹<strong>{props.costPerM2INR}</strong>/m²</span>
                    </div>
                  </div>
                );
              })}
            </div>
            <form onSubmit={handleAddCustomAssembly} className="p-2.5 bg-[#F9F9F9] border-t border-[#D1D1D1] flex gap-1.5 text-[10px]">
              <input type="text" value={newAsmName} onChange={(e) => setNewAsmName(e.target.value)} placeholder="New layered assembly name..." className="flex-1" />
              <select value={newAsmType} onChange={(e) => setNewAsmType(e.target.value as 'Wall' | 'Slab' | 'Roof')}><option value="Wall">Wall</option><option value="Slab">Slab</option><option value="Roof">Roof</option></select>
              <button type="submit" className="px-3 py-1 bg-[#004A99] text-white font-bold rounded-sm cursor-pointer">+ Add</button>
            </form>
          </div>
        </div>
      )}

      {/* MODE 3: 2D DRAWINGS & SHEETS */}
      {studioMode === 'sheets' && generatedSheet && (
        <div className="flex-1 flex flex-col min-h-0 p-3 gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-white border border-[#D1D1D1] rounded-sm px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-1.5">
              {([
                ['plan', 'Floor Plan'],
                ['section_x', 'Section X-X'],
                ['section_z', 'Section Z-Z'],
                ['elev_south', 'South Elev'],
                ['elev_north', 'North Elev'],
                ['elev_east', 'East Elev'],
                ['elev_west', 'West Elev'],
              ] as const).map(([k, lbl]) => (
                <button key={k} type="button" onClick={() => setSheetKind(k)} className={`px-2 py-0.5 rounded-sm border text-[10px] font-bold cursor-pointer ${sheetKind === k ? 'bg-[#004A99] text-white border-[#003366]' : 'bg-[#F9F9F9] border-[#D1D1D1] text-slate-700'}`}>
                  {lbl}
                </button>
              ))}
              {sheetKind === 'plan' && (
                <select value={sheetStoreyId} onChange={(e) => setSheetStoreyId(e.target.value)} className="ml-2">
                  {model.storeys.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              <span className="font-mono text-[9.5px] text-slate-500">Sheet {generatedSheet.sheetNumber} · Scale {generatedSheet.scaleLabel}</span>
              <button type="button" onClick={() => downloadTextFile(generatedSheet.svg, `${generatedSheet.sheetNumber}_${sheetKind}.svg`, 'image/svg+xml')} className="px-2.5 py-0.5 bg-[#004A99] text-white font-bold rounded-sm text-[10px] cursor-pointer">Export SVG</button>
              <button type="button" onClick={() => downloadTextFile(generatedSheet.dxf, `${generatedSheet.sheetNumber}_${sheetKind}.dxf`, 'application/dxf')} className="px-2.5 py-0.5 bg-emerald-700 text-white font-bold rounded-sm text-[10px] cursor-pointer">Export DXF</button>
            </div>
          </div>
          <div className="flex-1 bg-slate-200 border border-[#D1D1D1] rounded-sm p-3 flex items-center justify-center min-h-0 overflow-auto">
            <div className="w-full max-w-5xl bg-white shadow-xl aspect-[3/2]" dangerouslySetInnerHTML={{ __html: generatedSheet.svg }} />
          </div>
        </div>
      )}

      {/* MODE 4: QUANTITY SCHEDULES, COST & EMBODIED CARBON */}
      {studioMode === 'schedules' && (
        <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-0">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-3"><div className="text-[9.5px] text-slate-500 uppercase font-bold">Total Elements</div><div className="text-xl font-bold font-mono text-[#004A99]">{model.stats.totalElements}</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-3"><div className="text-[9.5px] text-slate-500 uppercase font-bold">Gross Floor Area</div><div className="text-xl font-bold font-mono">{model.stats.totalGrossFloorAreaM2} m²</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-3"><div className="text-[9.5px] text-slate-500 uppercase font-bold">Concrete / Steel</div><div className="text-sm font-bold font-mono mt-1">{model.stats.totalConcreteM3} m³ / {model.stats.totalSteelKg} kg</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-3"><div className="text-[9.5px] text-slate-500 uppercase font-bold">Embodied Carbon</div><div className="text-xl font-bold font-mono text-emerald-700">{(model.stats.totalEmbodiedCarbonKgCO2e / 1000).toFixed(2)} tCO₂e</div></div>
            <div className="bg-white border border-[#D1D1D1] rounded-sm p-3"><div className="text-[9.5px] text-slate-500 uppercase font-bold">Estimated Cost</div><div className="text-xl font-bold font-mono text-amber-800">₹{(model.stats.totalEstimatedCostINR / 1e5).toFixed(2)} L</div></div>
          </div>

          <div className="bg-white border border-[#D1D1D1] rounded-sm overflow-hidden">
            <div className="bg-[#F0F0F0] border-b border-[#D1D1D1] px-3 py-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5">
                <span className="font-bold text-[#004A99] uppercase text-[10px] mr-2">Group By:</span>
                {(['category', 'storey', 'material'] as const).map((g) => (
                  <button key={g} type="button" onClick={() => setScheduleGroupBy(g)} className={`px-2 py-0.5 rounded-sm border text-[9.5px] font-bold capitalize cursor-pointer ${scheduleGroupBy === g ? 'bg-[#004A99] text-white border-[#003366]' : 'bg-white border-[#D1D1D1]'}`}>{g}</button>
                ))}
              </div>
              <button type="button" onClick={exportScheduleCsv} className="px-2.5 py-0.5 bg-emerald-700 text-white rounded-sm text-[10px] font-bold cursor-pointer">Export CSV</button>
            </div>
            <table className="w-full text-[10.5px] font-mono border-collapse">
              <thead className="bg-slate-50 border-b border-[#D1D1D1] font-sans text-slate-700">
                <tr>
                  <th className="p-2 text-left capitalize">{scheduleGroupBy}</th>
                  <th className="p-2 text-right">Count</th>
                  <th className="p-2 text-right">Area (m²)</th>
                  <th className="p-2 text-right">Volume (m³)</th>
                  <th className="p-2 text-right">Weight (kg)</th>
                  <th className="p-2 text-right">Carbon (kgCO₂e)</th>
                  <th className="p-2 text-right">Est. Cost (₹)</th>
                </tr>
              </thead>
              <tbody>
                {scheduleRows.map((r) => (
                  <tr key={r.label} className="border-b border-[#E5E5E5] hover:bg-slate-50">
                    <td className="p-2 font-sans font-semibold">{r.label}</td>
                    <td className="p-2 text-right">{r.count}</td>
                    <td className="p-2 text-right">{r.area.toFixed(2)}</td>
                    <td className="p-2 text-right">{r.volume.toFixed(3)}</td>
                    <td className="p-2 text-right">{r.weight.toFixed(1)}</td>
                    <td className="p-2 text-right text-emerald-700">{r.carbon.toFixed(1)}</td>
                    <td className="p-2 text-right font-bold">₹{Math.round(r.cost).toLocaleString('en-IN')}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* MODE 5: PARAMETRIC GENERATOR & SAFE AUTOMATION SCRIPTING */}
      {studioMode === 'parametric' && (
        <div className="flex-1 overflow-y-auto p-4 grid grid-cols-1 lg:grid-cols-2 gap-4 min-h-0">
          <div className="bg-white border border-[#D1D1D1] rounded-sm p-3 space-y-3">
            <div className="font-bold text-[#004A99] uppercase text-[11px] border-b border-[#EAEAEA] pb-1.5">
              Parametric Building Generators (Arch + Structural)
            </div>
            <div className="grid grid-cols-5 gap-2 text-[10px]">
              <div><label className="text-[9px] text-slate-500 block">Bays X</label><input type="number" min="1" max="8" value={pBaysX} onChange={(e) => setPBaysX(e.target.value)} className="w-full" /></div>
              <div><label className="text-[9px] text-slate-500 block">Bays Z</label><input type="number" min="1" max="6" value={pBaysZ} onChange={(e) => setPBaysZ(e.target.value)} className="w-full" /></div>
              <div><label className="text-[9px] text-slate-500 block">Stories</label><input type="number" min="1" max="10" value={pStories} onChange={(e) => setPStories(e.target.value)} className="w-full" /></div>
              <div>
                <label className="text-[9px] text-slate-500 block">Roof</label>
                <select value={pRoofType} onChange={(e) => setPRoofType(e.target.value as 'flat' | 'gable' | 'shed')} className="w-full">
                  <option value="flat">Flat</option><option value="gable">Gable</option><option value="shed">Shed</option>
                </select>
              </div>
              <label className="flex items-center gap-1 mt-3 font-semibold cursor-pointer">
                <input type="checkbox" checked={pIncludePiles} onChange={(e) => setPIncludePiles(e.target.checked)} /> Piles
              </label>
            </div>
            <div className="space-y-2">
              {([
                ['office_g3', 'Multi-Bay RCC Office', 'Moment frame + slabs + curtain walls + ribbon windows + core stairs + flat roof.'],
                ['portal_warehouse', 'Industrial Steel Portal Warehouse', 'ISMB columns/rafters + diagonal bracing + gable insulated roof + loading bay door.'],
                ['villa_g1', 'Modern Residential Villa', 'RCC frame + cavity insulated walls + punch windows + living zones + pitched roof.'],
                ['tower_pile_g5', 'Mid-Rise Core Tower + Piles', 'Multi-storey concrete tower with deep bored pile foundation & full stair core.'],
              ] as const).map(([id, title, desc]) => (
                <div key={id} className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold text-slate-800">{title}</div>
                    <div className="text-[9.5px] text-slate-500">{desc}</div>
                  </div>
                  <div className="flex flex-col gap-1 flex-shrink-0">
                    <button type="button" onClick={() => handleRunPreset(id, true)} className="px-2.5 py-1 bg-[#004A99] hover:bg-[#003366] text-white text-[9.5px] font-bold rounded-sm cursor-pointer">
                      Generate + Transfer to Solver
                    </button>
                    <button type="button" onClick={() => handleRunPreset(id, false)} className="px-2.5 py-0.5 bg-white border border-[#D1D1D1] text-slate-700 text-[9px] font-bold rounded-sm cursor-pointer">
                      BIM Shell Only
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white border border-[#D1D1D1] rounded-sm p-3 flex flex-col gap-2">
            <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-1.5">
              <span className="font-bold text-[#004A99] uppercase text-[11px]">Declarative BIM Automation Console (JSON)</span>
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setScriptText(SAMPLE_BIM_SCRIPT)} className="px-2 py-0.5 bg-white border border-[#D1D1D1] rounded-sm text-[9.5px] font-bold cursor-pointer">Load Sample</button>
                <button type="button" onClick={handleRunScript} className="px-2.5 py-0.5 bg-emerald-700 hover:bg-emerald-800 text-white rounded-sm text-[9.5px] font-bold flex items-center gap-1 cursor-pointer">
                  <Play className="w-3 h-3" /> Run Script
                </button>
              </div>
            </div>
            <textarea
              value={scriptText}
              onChange={(e) => setScriptText(e.target.value)}
              spellCheck={false}
              className="flex-1 min-h-60 font-mono text-[10px] p-2 bg-slate-900 text-emerald-300 border border-slate-700 rounded-sm focus:outline-none"
            />
            <div className="text-[9px] text-slate-500">
              Supported commands: <code className="font-mono">add_wall</code>, <code className="font-mono">add_curtain_wall</code>, <code className="font-mono">add_roof</code>, <code className="font-mono">add_stair</code>, <code className="font-mono">add_pile</code>, <code className="font-mono">add_space</code>, <code className="font-mono">clear_arch</code>.
            </div>
            {scriptLogs.length > 0 && (
              <div className="bg-slate-50 border border-[#D1D1D1] rounded-sm p-2 font-mono text-[9.5px] space-y-0.5 max-h-28 overflow-y-auto">
                {scriptLogs.map((l, i) => <div key={i}>{l}</div>)}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
