import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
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
  Layers,
  Maximize2,
  PanelLeftClose,
  PanelRightClose,
  Plus,
  Ruler,
  Scissors,
  ShieldCheck,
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
  connectRustWasmAdapter,
  createBuiltinAdapter,
  createExternalViewerAdapter,
  type BimComputeAdapter,
} from '../bim/wasmBridge';
import BimViewport3D, { type BimFocusRequest } from './BimViewport3D';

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
  onJumpToStructuralMember?: (info: { frameId?: string; slabId?: string; jointId?: string }) => void;
}

const ALL_CATEGORIES: Array<{ id: BimCategory; label: string }> = [
  { id: 'IfcColumn', label: 'Columns' },
  { id: 'IfcBeam', label: 'Beams' },
  { id: 'IfcMember', label: 'Braces' },
  { id: 'IfcSlab', label: 'Slabs' },
  { id: 'IfcFooting', label: 'Footings' },
  { id: 'IfcWall', label: 'Walls' },
  { id: 'IfcCurtainWall', label: 'Curtain Walls' },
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
  onJumpToStructuralMember,
}: BimWorkspaceProps) {
  // Engine bridge adapter (built-in TS clean-room by default; swappable to Rust/WASM or isolated open-bim-suite viewer)
  const [adapter, setAdapter] = useState<BimComputeAdapter>(() => createBuiltinAdapter());
  const [wasmUrlInput, setWasmUrlInput] = useState('');
  const [externalViewerUrlInput, setExternalViewerUrlInput] = useState('');
  const [engineMsg, setEngineMsg] = useState<string | null>(null);
  const externalIframeRef = useRef<HTMLIFrameElement>(null);

  // Build unified BIM model synced to Tensora's live structural state + authored architectural layer + imported IFC overlay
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
      }),
    [joints, frames, slabs, materials, sections, results, gridSettings, fdnReport, footingDepthMm, archElements, importedElements]
  );

  // Layout & panel tabs
  const [showLeftPanel, setShowLeftPanel] = useState(true);
  const [showRightPanel, setShowRightPanel] = useState(true);
  const [leftTab, setLeftTab] = useState<'tree' | 'author' | 'issues'>('tree');
  const [rightTab, setRightTab] = useState<'props' | 'clashes' | 'ids' | 'exchange'>('props');

  // Viewport controls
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

  // Clash detection state
  const [clashTolMm, setClashTolMm] = useState(25);
  const [clashClearanceMm, setClashClearanceMm] = useState(0);
  const [includeStructJoints, setIncludeStructJoints] = useState(false);
  const [clashes, setClashes] = useState<BimClash[]>([]);
  const [clashesRan, setClashesRan] = useState(false);

  // IDS validation state
  const [idsRules, setIdsRules] = useState<BimValidationRule[]>(() => DEFAULT_IDS_RULES);
  const [idsResults, setIdsResults] = useState<BimValidationResult[]>([]);

  // Import status
  const [importSummary, setImportSummary] = useState<{ fileName: string; schema: string; entities: number; elements: number; warnings: string[] } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Architectural authoring form state
  const [archKind, setArchKind] = useState<BimArchElement['kind']>('wall');
  const [archName, setArchName] = useState('');
  const [archElev, setArchElev] = useState<number>(0);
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

  // Issue creation form state
  const [issueTitle, setIssueTitle] = useState('');
  const [issueDesc, setIssueDesc] = useState('');
  const [issuePriority, setIssuePriority] = useState<BimIssue['priority']>('High');
  const [issueType, setIssueType] = useState<BimIssue['type']>('Coordination');
  const [issueAssignee, setIssueAssignee] = useState('Structural Lead');
  const [issueFilter, setIssueFilter] = useState<string>('ALL');

  const [copiedGuid, setCopiedGuid] = useState(false);

  const hiddenElementIds = useMemo(() => {
    const out = new Set<string>(manuallyHiddenIds);
    for (const el of model.elements) {
      if (hiddenCategories.has(el.category) || hiddenStoreyIds.has(el.storeyId)) {
        out.add(el.id);
      }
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
    setFocusRequest({
      id: reqSeqRef.current++,
      target: el.centroid,
      radius: Math.max(1.2, Math.hypot(sx, sy, sz) * 0.55),
    });
  };

  const toggleCategory = (cat: BimCategory) => {
    setHiddenCategories((prev) => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  };

  const toggleStoreyVisibility = (stId: string) => {
    setHiddenStoreyIds((prev) => {
      const next = new Set(prev);
      if (next.has(stId)) next.delete(stId);
      else next.add(stId);
      return next;
    });
  };

  const toggleElementVisibility = (elId: string) => {
    setManuallyHiddenIds((prev) => {
      const next = new Set(prev);
      if (next.has(elId)) next.delete(elId);
      else next.add(elId);
      return next;
    });
  };

  // Measurement readout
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
    const found =
      adapter.status.kind === 'rust-wasm-module'
        ? await adapter.runClashes(model.elements, clashTolMm)
        : detectClashes(model.elements, {
            toleranceMm: clashTolMm,
            clearanceMm: clashClearanceMm,
            includeStructuralJoints: includeStructJoints,
          });
    setClashes(found);
    setClashesRan(true);
    setRightTab('clashes');
    if (found.length > 0) setShowClashMarkers(true);
  };

  const handleRunIds = () => {
    const currentClashes = clashesRan
      ? clashes
      : detectClashes(model.elements, {
          toleranceMm: clashTolMm,
          clearanceMm: clashClearanceMm,
          includeStructuralJoints: includeStructJoints,
        });
    if (!clashesRan) {
      setClashes(currentClashes);
      setClashesRan(true);
    }
    const res = runIdsValidation(model.elements, idsRules, currentClashes);
    setIdsResults(res);
    setRightTab('ids');
  };

  const handleExportIfc4 = async () => {
    const step = await adapter.exportIfc4(model);
    downloadTextFile(step, 'Tensora_BIM_Model_IFC4.ifc', 'application/x-step;charset=utf-8');
  };

  const handleExportIfcx = async () => {
    const json = await adapter.exportIfcx(model);
    downloadTextFile(json, 'Tensora_BIM_Model.ifcx', 'application/json;charset=utf-8');
  };

  const handleExportSamJson = () => {
    const json = exportToSamJson({
      projectName: model.metadata.projectName,
      joints,
      frames,
      slabs,
      materials,
      sections,
      loadCases,
      combinations,
      results,
    });
    downloadTextFile(json, 'Tensora_Structural_Model.samjson', 'application/json;charset=utf-8');
  };

  const handleImportIfc = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const imported = await adapter.parseIfc(text);
      setImportedElements(imported.elements);
      setImportSummary({
        fileName: file.name,
        schema: imported.schemaDetected,
        entities: imported.entityCount,
        elements: imported.elements.length,
        warnings: imported.warnings,
      });
      setRightTab('exchange');
      setTimeout(() => triggerPreset('Fit'), 80);
    } catch (err) {
      setImportSummary({
        fileName: file.name,
        schema: 'ERROR',
        entities: 0,
        elements: 0,
        warnings: [err instanceof Error ? err.message : 'Failed to parse IFC file.'],
      });
    } finally {
      e.target.value = '';
    }
  };

  const handleAddArchElement = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `ARCH_${Date.now().toString(36).slice(-5).toUpperCase()}`;
    const label = archName.trim() || `${archKind.charAt(0).toUpperCase() + archKind.slice(1)} ${archElements.length + 1}`;
    if (archKind === 'wall' || archKind === 'curtainWall') {
      const x1 = parseFloat(archX1) || 0;
      const z1 = parseFloat(archZ1) || 0;
      const x2 = parseFloat(archX2) || 6;
      const z2 = parseFloat(archZ2) || 0;
      if (Math.hypot(x2 - x1, z2 - z1) < 0.2) {
        alert('Wall length must be at least 0.2 m.');
        return;
      }
      const next: BimArchElement = {
        id,
        kind: archKind,
        name: label,
        storeyElevation: archElev,
        start: { x: x1, z: z1 },
        end: { x: x2, z: z2 },
        height: Math.max(0.5, parseFloat(archHeight) || 3.2),
        thickness: Math.max(0.05, parseFloat(archThick) || (archKind === 'curtainWall' ? 0.12 : 0.23)),
        fireRating: archFireRating || (archKind === 'curtainWall' ? 'EI 30' : 'REI 120'),
        loadBearing: archLoadBearing,
      };
      setArchElements((prev) => [...prev, next]);
      if (!archHostWallId) setArchHostWallId(id);
      setSelectedElementId(`BIM_${id}`);
    } else if (archKind === 'door' || archKind === 'window') {
      const wallId = archHostWallId || hostableWalls[0]?.id;
      if (!wallId) {
        alert('Create a Wall or Curtain Wall first to host a Door or Window.');
        return;
      }
      const wall = hostableWalls.find((w) => w.id === wallId)!;
      const next: BimArchElement = {
        id,
        kind: archKind,
        name: label,
        storeyElevation: wall.storeyElevation,
        hostWallId: wallId,
        offsetAlongWall: Math.max(0.3, parseFloat(archOffset) || 1.5),
        sillHeight: archKind === 'door' ? 0 : Math.max(0, parseFloat(archSill) || 0.9),
        width: Math.max(0.5, parseFloat(archOpWidth) || (archKind === 'door' ? 1.0 : 1.5)),
        openingHeight: Math.max(0.5, parseFloat(archOpHeight) || (archKind === 'door' ? 2.1 : 1.2)),
        fireRating: archFireRating || (archKind === 'door' ? 'FD 60' : 'EW 30'),
      };
      setArchElements((prev) => [...prev, next]);
      setSelectedElementId(`BIM_${id}`);
    } else {
      const x1 = parseFloat(archX1) || 0;
      const z1 = parseFloat(archZ1) || 0;
      const x2 = parseFloat(archX2) || 5;
      const z2 = parseFloat(archZ2) || 4;
      const next: BimArchElement = {
        id,
        kind: 'space',
        name: label,
        storeyElevation: archElev,
        spaceMin: { x: Math.min(x1, x2), z: Math.min(z1, z2) },
        spaceMax: { x: Math.max(x1, x2), z: Math.max(z1, z2) },
        spaceHeight: Math.max(2.0, parseFloat(archHeight) || 3.0),
        occupancy: archOccupancy || 'Office',
      };
      setArchElements((prev) => [...prev, next]);
      setSelectedElementId(`BIM_${id}`);
    }
    setArchName('');
  };

  const handleAutoEncloseBuilding = () => {
    const structElems = model.elements.filter((e) => e.source === 'structural');
    if (structElems.length === 0) {
      alert('No structural elements available to enclose.');
      return;
    }
    const minX = Math.min(...structElems.map((e) => e.bbox.min.x));
    const maxX = Math.max(...structElems.map((e) => e.bbox.max.x));
    const minZ = Math.min(...structElems.map((e) => e.bbox.min.z));
    const maxZ = Math.max(...structElems.map((e) => e.bbox.max.z));
    const h = Math.max(2.8, gridSettings.ySpacing || 3.2);
    const stamp = Date.now().toString(36).slice(-4).toUpperCase();
    const wSouth = `WALL_S_${stamp}`;
    const wEast = `WALL_E_${stamp}`;
    const wNorth = `WALL_N_${stamp}`;
    const wWest = `WALL_W_${stamp}`;
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const additions: BimArchElement[] = [
      { id: wSouth, kind: 'wall', name: `Ext Wall South @ ${archElev}m`, storeyElevation: archElev, start: { x: minX, z: maxZ }, end: { x: maxX, z: maxZ }, height: h, thickness: 0.23, fireRating: 'REI 120', loadBearing: false },
      { id: wNorth, kind: 'wall', name: `Ext Wall North @ ${archElev}m`, storeyElevation: archElev, start: { x: minX, z: minZ }, end: { x: maxX, z: minZ }, height: h, thickness: 0.23, fireRating: 'REI 120', loadBearing: false },
      { id: wEast, kind: 'curtainWall', name: `Curtain Wall East @ ${archElev}m`, storeyElevation: archElev, start: { x: maxX, z: minZ }, end: { x: maxX, z: maxZ }, height: h, thickness: 0.12, fireRating: 'EI 30', loadBearing: false },
      { id: wWest, kind: 'wall', name: `Ext Wall West @ ${archElev}m`, storeyElevation: archElev, start: { x: minX, z: minZ }, end: { x: minX, z: maxZ }, height: h, thickness: 0.23, fireRating: 'REI 120', loadBearing: false },
      { id: `DOOR_${stamp}`, kind: 'door', name: 'Main Entrance Door', storeyElevation: archElev, hostWallId: wSouth, offsetAlongWall: spanX * 0.5, width: Math.min(1.8, spanX * 0.35), openingHeight: Math.min(2.2, h - 0.3), fireRating: 'FD 60' },
      { id: `WIN_${stamp}`, kind: 'window', name: 'North Ribbon Window', storeyElevation: archElev, hostWallId: wNorth, offsetAlongWall: spanX * 0.5, sillHeight: 0.9, width: Math.min(2.4, spanX * 0.45), openingHeight: Math.min(1.3, h - 1.2), fireRating: 'EW 30' },
      { id: `SPACE_${stamp}`, kind: 'space', name: `Main Floor Zone @ ${archElev}m`, storeyElevation: archElev, spaceMin: { x: minX + 0.2, z: minZ + 0.2 }, spaceMax: { x: maxX - 0.2, z: maxZ - 0.2 }, spaceHeight: Math.max(2.4, h - 0.15), occupancy: 'Office' },
    ];
    if (spanZ > 0.5) {
      setArchElements((prev) => [...prev, ...additions]);
      setArchHostWallId(wSouth);
      setLeftTab('tree');
    }
  };

  const handleDeleteArchElement = (archId: string) => {
    setArchElements((prev) => prev.filter((a) => a.id !== archId && a.hostWallId !== archId));
    if (selectedElementId === `BIM_${archId}`) setSelectedElementId(null);
  };

  const handleCreateIssue = (e: React.FormEvent) => {
    e.preventDefault();
    if (!issueTitle.trim()) return;
    const snap = cameraApiRef.current?.() || undefined;
    const next: BimIssue = {
      id: `ISS_${Date.now().toString(36).slice(-5).toUpperCase()}`,
      guid: generateIfcGlobalId(`ISSUE:${issueTitle}:${Date.now()}`),
      title: issueTitle.trim(),
      description: issueDesc.trim() || 'Coordination note created inside Tensora BIM.',
      status: 'Open',
      priority: issuePriority,
      type: issueType,
      assignedTo: issueAssignee.trim() || 'BIM Coordinator',
      createdAt: new Date().toISOString().split('T')[0],
      elementIds: selectedElement ? [selectedElement.id] : [],
      viewpoint: snap,
    };
    setIssues((prev) => [next, ...prev]);
    setIssueTitle('');
    setIssueDesc('');
  };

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
    const ifc = await adapter.exportIfc4(model);
    adapter.postModelToExternalViewer(externalIframeRef.current, ifc);
    setEngineMsg('Sent live IFC4 model payload to external WebGPU viewer iframe.');
  };

  const searchLower = treeSearch.trim().toLowerCase();
  const idsPassedCount = idsResults.filter((r) => r.status === 'PASS').length;
  const idsFailedCount = idsResults.filter((r) => r.status === 'FAIL').length;
  const filteredIssues = issueFilter === 'ALL' ? issues : issues.filter((i) => i.status === issueFilter);

  return (
    <div id="bim-workspace-root" className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#F3F3F3] text-slate-800 text-[11px] select-none">
      {/* BIM SUB-RIBBON TOOLBAR */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1 bg-[#F0F0F0] border-b border-[#D1D1D1]">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => setShowLeftPanel((v) => !v)}
            className={`px-1.5 py-0.5 rounded-sm border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${showLeftPanel ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]' : 'bg-white border-[#D1D1D1] text-slate-600'}`}
            title="Toggle Spatial Tree / Authoring / Issues panel"
          >
            <PanelLeftClose className="w-3 h-3" /> Model
          </button>

          <div className="flex items-center bg-white border border-[#D1D1D1] rounded-sm p-0.5 gap-0.5">
            {(['Iso', 'Top', 'Front', 'Back', 'Left', 'Right', 'Fit'] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => triggerPreset(p)}
                className="px-1.5 py-0.5 text-[9.5px] font-bold text-slate-600 hover:bg-[#E8F0FE] hover:text-[#004A99] rounded-sm cursor-pointer"
                title={p === 'Fit' ? 'Fit BIM model to viewport' : `${p} View`}
              >
                {p === 'Fit' ? <Maximize2 className="w-3 h-3 inline" /> : p}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => setProjection((p) => (p === 'perspective' ? 'orthographic' : 'perspective'))}
            className="px-1.5 py-0.5 bg-white border border-[#D1D1D1] hover:bg-slate-50 rounded-sm text-[9.5px] font-bold text-slate-700 cursor-pointer"
            title="Switch Perspective / Orthographic camera"
          >
            {projection === 'perspective' ? 'Persp' : 'Ortho'}
          </button>

          <div className="flex items-center bg-white border border-[#D1D1D1] rounded-sm p-0.5 gap-0.5">
            <button
              type="button"
              onClick={() => setActiveTool('select')}
              className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-sm cursor-pointer flex items-center gap-0.5 ${activeTool === 'select' ? 'bg-[#004A99] text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <Box className="w-3 h-3" /> Pick
            </button>
            <button
              type="button"
              onClick={() => {
                setActiveTool('measure');
                setMeasurePoints([]);
              }}
              className={`px-1.5 py-0.5 text-[9.5px] font-bold rounded-sm cursor-pointer flex items-center gap-0.5 ${activeTool === 'measure' ? 'bg-[#004A99] text-white' : 'text-slate-600 hover:bg-slate-100'}`}
            >
              <Ruler className="w-3 h-3" /> Measure
            </button>
          </div>

          {measureSummary && (
            <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-300 px-2 py-0.5 rounded-sm font-mono text-[9.5px] text-amber-900">
              <strong>Dist: {measureSummary.dist.toFixed(3)} m</strong>
              <span className="text-amber-700">
                (ΔX {measureSummary.dx.toFixed(2)}, ΔY {measureSummary.dy.toFixed(2)}, ΔZ {measureSummary.dz.toFixed(2)})
              </span>
              <button type="button" onClick={() => setMeasurePoints([])} className="text-rose-700 font-bold hover:underline cursor-pointer">×</button>
            </div>
          )}

          <div className="flex items-center gap-1 bg-white border border-[#D1D1D1] rounded-sm px-1.5 py-0.5">
            <span className="text-[9px] font-bold text-slate-400 uppercase">Color:</span>
            <select
              value={colorMode}
              onChange={(e) => setColorMode(e.target.value as BimColorMode)}
              className="border-0 bg-transparent text-[10px] font-bold text-[#004A99] p-0 focus:outline-none cursor-pointer"
            >
              <option value="category">By Category</option>
              <option value="material">By Material</option>
              <option value="storey">By Storey</option>
              <option value="designRatio">By Design U.C.</option>
              <option value="clash">By Clash Status</option>
            </select>
          </div>

          <div className="flex items-center gap-1 bg-white border border-[#D1D1D1] rounded-sm px-1.5 py-0.5">
            <Layers className="w-3 h-3 text-slate-500" />
            <span className="text-[9px] font-bold text-slate-500">Explode:</span>
            <input
              type="range"
              min="0"
              max="2"
              step="0.05"
              value={explodeFactor}
              onChange={(e) => setExplodeFactor(parseFloat(e.target.value))}
              className="w-14 h-1 accent-[#004A99] cursor-pointer"
            />
            <span className="font-mono text-[9px] w-7 text-right">{explodeFactor.toFixed(1)}×</span>
          </div>

          <div className="relative">
            <button
              type="button"
              onClick={() => setShowSectionMenu((v) => !v)}
              className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold flex items-center gap-1 cursor-pointer ${
                sectionCut.xEnabled || sectionCut.yEnabled || sectionCut.zEnabled
                  ? 'bg-rose-50 border-rose-400 text-rose-800'
                  : 'bg-white border-[#D1D1D1] text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Scissors className="w-3 h-3" /> Section Cut
            </button>
            {showSectionMenu && (
              <div className="absolute left-0 top-full mt-1 bg-white border border-[#D1D1D1] shadow-xl rounded-sm p-2.5 w-60 z-40 space-y-2">
                <div className="flex justify-between items-center border-b border-[#EAEAEA] pb-1">
                  <span className="font-bold text-[10px] text-[#004A99] uppercase">3D Section Planes</span>
                  <button
                    type="button"
                    onClick={() =>
                      setSectionCut({
                        xEnabled: false, xValue: 0.5, xFlip: false,
                        yEnabled: false, yValue: 0.5, yFlip: false,
                        zEnabled: false, zValue: 0.5, zFlip: false,
                      })
                    }
                    className="text-[9px] text-rose-600 hover:underline cursor-pointer"
                  >
                    Reset
                  </button>
                </div>
                {(['x', 'y', 'z'] as const).map((axis) => {
                  const enKey = `${axis}Enabled` as keyof BimSectionCut;
                  const valKey = `${axis}Value` as keyof BimSectionCut;
                  const flipKey = `${axis}Flip` as keyof BimSectionCut;
                  return (
                    <div key={axis} className="space-y-0.5">
                      <div className="flex items-center justify-between text-[10px]">
                        <label className="flex items-center gap-1 font-bold cursor-pointer">
                          <input
                            type="checkbox"
                            checked={Boolean(sectionCut[enKey])}
                            onChange={(e) => setSectionCut((prev) => ({ ...prev, [enKey]: e.target.checked }))}
                          />
                          {axis.toUpperCase()}-Plane Cut
                        </label>
                        <button
                          type="button"
                          onClick={() => setSectionCut((prev) => ({ ...prev, [flipKey]: !prev[flipKey] }))}
                          className="text-[9px] px-1 border border-[#D1D1D1] rounded-sm bg-slate-50 hover:bg-slate-100 cursor-pointer"
                        >
                          Flip
                        </button>
                      </div>
                      <input
                        type="range"
                        min="0"
                        max="1"
                        step="0.01"
                        value={sectionCut[valKey] as number}
                        disabled={!sectionCut[enKey]}
                        onChange={(e) => setSectionCut((prev) => ({ ...prev, [valKey]: parseFloat(e.target.value) }))}
                        className="w-full accent-[#004A99] cursor-pointer"
                      />
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <button type="button" onClick={() => setShowEdges((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showEdges ? 'bg-slate-200 border-slate-400 text-slate-900' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Edges</button>
          <button type="button" onClick={() => setShowGrid((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showGrid ? 'bg-slate-200 border-slate-400 text-slate-900' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Grid</button>
          <button type="button" onClick={() => setShowSpaces((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showSpaces ? 'bg-purple-50 border-purple-300 text-purple-800' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Spaces</button>
          <button type="button" onClick={() => setShowClashMarkers((v) => !v)} className={`px-1.5 py-0.5 rounded-sm border text-[9.5px] font-bold cursor-pointer ${showClashMarkers && clashes.length > 0 ? 'bg-rose-50 border-rose-300 text-rose-800' : 'bg-white border-[#D1D1D1] text-slate-500'}`}>Clashes ({clashes.length})</button>
        </div>

        <div className="flex items-center gap-1.5">
          <span
            className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-mono font-bold flex items-center gap-1 ${
              adapter.status.kind === 'ts-cleanroom'
                ? 'bg-emerald-50 border-emerald-300 text-emerald-800'
                : 'bg-indigo-50 border-indigo-300 text-indigo-800'
            }`}
            title={adapter.status.notes}
          >
            <Cpu className="w-3 h-3" />
            {adapter.status.kind === 'ts-cleanroom' ? 'TS Clean-Room' : adapter.status.kind === 'rust-wasm-module' ? 'Rust/WASM' : 'WebGPU Bridge'}
          </span>
          <button type="button" onClick={handleExportIfc4} className="px-2 py-0.5 bg-[#004A99] hover:bg-[#003366] text-white rounded-sm text-[9.5px] font-bold flex items-center gap-1 cursor-pointer" title="Export IFC4 STEP (.ifc)">
            <Download className="w-3 h-3" /> IFC4
          </button>
          <button type="button" onClick={handleExportIfcx} className="px-2 py-0.5 bg-white hover:bg-slate-50 border border-[#D1D1D1] text-[#004A99] rounded-sm text-[9.5px] font-bold cursor-pointer" title="Export IFCX JSON (.ifcx)">
            IFCX
          </button>
          <button type="button" onClick={handleExportSamJson} className="px-2 py-0.5 bg-white hover:bg-slate-50 border border-[#D1D1D1] text-slate-700 rounded-sm text-[9.5px] font-bold cursor-pointer" title="Export SAM-JSON (.samjson)">
            SAM-JSON
          </button>
          <button
            type="button"
            onClick={() => setShowRightPanel((v) => !v)}
            className={`px-1.5 py-0.5 rounded-sm border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${showRightPanel ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]' : 'bg-white border-[#D1D1D1] text-slate-600'}`}
          >
            Inspector <PanelRightClose className="w-3 h-3" />
          </button>
        </div>
      </div>

      {/* MAIN 3-COLUMN BIM WORKSPACE */}
      <div className="flex-1 flex min-h-0 relative">
        {/* LEFT PANEL: SPATIAL TREE / AUTHORING / BCF ISSUES */}
        {showLeftPanel && (
          <aside className="w-64 bg-white border-r border-[#D1D1D1] flex flex-col flex-shrink-0 min-h-0">
            <div className="grid grid-cols-3 border-b border-[#D1D1D1] bg-[#F0F0F0] text-[10px] font-bold">
              {([
                ['tree', 'Spatial Tree'],
                ['author', 'Authoring'],
                ['issues', `Issues (${issues.length})`],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setLeftTab(id)}
                  className={`py-1.5 border-b-2 cursor-pointer transition-colors ${
                    leftTab === id ? 'border-[#004A99] text-[#004A99] bg-white' : 'border-transparent text-slate-600 hover:bg-slate-200/50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            {leftTab === 'tree' && (
              <div className="flex-1 flex flex-col min-h-0 p-2 gap-2">
                <input
                  type="text"
                  value={treeSearch}
                  onChange={(e) => setTreeSearch(e.target.value)}
                  placeholder="Filter elements, tags, GlobalId..."
                  className="w-full"
                />
                {/* Category Filter Chips */}
                <div className="flex flex-wrap gap-1 border-b border-[#EAEAEA] pb-2">
                  {ALL_CATEGORIES.map((c) => {
                    const count = model.elements.filter((e) => e.category === c.id).length;
                    if (count === 0) return null;
                    const hidden = hiddenCategories.has(c.id);
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => toggleCategory(c.id)}
                        className={`px-1.5 py-0.5 rounded-sm border text-[9px] font-semibold cursor-pointer ${
                          hidden ? 'bg-slate-100 border-slate-300 text-slate-400 line-through' : 'bg-[#F0F5FA] border-[#BDD1E5] text-[#004A99]'
                        }`}
                      >
                        {c.label} ({count})
                      </button>
                    );
                  })}
                </div>
                {/* Hierarchy Tree */}
                <div className="flex-1 overflow-y-auto space-y-1 text-[10px]">
                  <div className="font-bold text-[#004A99] px-1">▾ {model.metadata.projectName}</div>
                  <div className="pl-2.5 text-slate-600 font-semibold">▾ {model.metadata.siteName}</div>
                  <div className="pl-5 text-slate-700 font-semibold">▾ {model.metadata.buildingName}</div>
                  <div className="pl-5 space-y-1">
                    {model.storeys.map((st) => {
                      const isExp = expandedStoreys[st.id] ?? true;
                      const stHidden = hiddenStoreyIds.has(st.id);
                      const els = st.elementIds
                        .map((eid) => model.elementMap.get(eid))
                        .filter((e): e is BimElement => {
                          if (!e) return false;
                          if (!searchLower) return true;
                          return (
                            e.name.toLowerCase().includes(searchLower) ||
                            e.category.toLowerCase().includes(searchLower) ||
                            e.globalId.toLowerCase().includes(searchLower)
                          );
                        });
                      return (
                        <div key={st.id} className="border border-[#EAEAEA] rounded-sm">
                          <div className="flex items-center justify-between bg-[#F9F9F9] px-1.5 py-1">
                            <button
                              type="button"
                              onClick={() => setExpandedStoreys((p) => ({ ...p, [st.id]: !isExp }))}
                              className="flex items-center gap-1 font-bold text-slate-800 truncate cursor-pointer text-left"
                            >
                              {isExp ? <ChevronDown className="w-3 h-3 flex-shrink-0" /> : <ChevronRight className="w-3 h-3 flex-shrink-0" />}
                              <span className="truncate">{st.name}</span>
                            </button>
                            <div className="flex items-center gap-1 flex-shrink-0">
                              <span className="font-mono text-[9px] text-slate-400">{els.length}</span>
                              <button type="button" onClick={() => toggleStoreyVisibility(st.id)} className="text-slate-500 hover:text-[#004A99] cursor-pointer" title="Toggle storey visibility">
                                {stHidden ? <EyeOff className="w-3 h-3" /> : <Eye className="w-3 h-3" />}
                              </button>
                            </div>
                          </div>
                          {isExp && (
                            <div className="max-h-44 overflow-y-auto divide-y divide-[#F3F3F3]">
                              {els.map((el) => {
                                const elHid = hiddenElementIds.has(el.id);
                                return (
                                  <div
                                    key={el.id}
                                    className={`flex items-center justify-between px-2 py-0.5 cursor-pointer ${
                                      selectedElementId === el.id ? 'bg-[#E8F0FE] text-[#004A99] font-bold' : 'hover:bg-slate-50 text-slate-700'
                                    }`}
                                    onClick={() => {
                                      focusOnElement(el);
                                      setRightTab('props');
                                    }}
                                  >
                                    <div className="truncate pr-1">
                                      <span className="text-[8.5px] font-mono text-slate-400 mr-1">{el.category.replace('Ifc', '').slice(0, 3).toUpperCase()}</span>
                                      <span className={elHid ? 'line-through text-slate-400' : ''}>{el.name}</span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={(ev) => {
                                        ev.stopPropagation();
                                        toggleElementVisibility(el.id);
                                      }}
                                      className="text-slate-400 hover:text-[#004A99] cursor-pointer flex-shrink-0"
                                    >
                                      {manuallyHiddenIds.has(el.id) ? <EyeOff className="w-2.5 h-2.5" /> : <Eye className="w-2.5 h-2.5" />}
                                    </button>
                                  </div>
                                );
                              })}
                              {els.length === 0 && <div className="px-2 py-1 text-[9px] text-slate-400 italic">No matching elements</div>}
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
              <div className="flex-1 overflow-y-auto p-2.5 space-y-3 text-[10px]">
                <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2 space-y-1.5">
                  <div className="font-bold text-[#004A99] uppercase text-[9.5px]">Quick Perimeter Enclosure</div>
                  <p className="text-[9.5px] text-slate-600 leading-snug">
                    Generate exterior walls, glazed curtain wall, entrance door, ribbon window &amp; room zone around the structural footprint at the selected elevation.
                  </p>
                  <button
                    type="button"
                    onClick={handleAutoEncloseBuilding}
                    className="w-full py-1 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer"
                  >
                    + Auto-Enclose Level @ {archElev}m
                  </button>
                </div>

                <form onSubmit={handleAddArchElement} className="space-y-2 border border-[#D1D1D1] rounded-sm p-2 bg-[#F9F9F9]">
                  <div className="font-bold text-slate-700 uppercase text-[9.5px] border-b border-[#EAEAEA] pb-1">
                    Add Architectural Element
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <div>
                      <label className="text-[9px] text-slate-500 block">Element Type</label>
                      <select value={archKind} onChange={(e) => setArchKind(e.target.value as BimArchElement['kind'])} className="w-full">
                        <option value="wall">Wall (IfcWall)</option>
                        <option value="curtainWall">Curtain Wall</option>
                        <option value="door">Door (Hosted)</option>
                        <option value="window">Window (Hosted)</option>
                        <option value="space">Room / Space</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[9px] text-slate-500 block">Storey Level (m)</label>
                      <select value={archElev} onChange={(e) => setArchElev(parseFloat(e.target.value))} className="w-full">
                        {model.storeys.map((st) => (
                          <option key={st.id} value={st.elevation}>{st.elevation.toFixed(2)} m</option>
                        ))}
                      </select>
                    </div>
                  </div>
                  <div>
                    <label className="text-[9px] text-slate-500 block">Name / Mark</label>
                    <input type="text" value={archName} onChange={(e) => setArchName(e.target.value)} placeholder="e.g. Exterior Wall W1" className="w-full" />
                  </div>

                  {(archKind === 'wall' || archKind === 'curtainWall' || archKind === 'space') && (
                    <>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block">{archKind === 'space' ? 'Min X (m)' : 'Start X (m)'}</label>
                          <input type="number" step="0.5" value={archX1} onChange={(e) => setArchX1(e.target.value)} className="w-full" />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block">{archKind === 'space' ? 'Min Z (m)' : 'Start Z (m)'}</label>
                          <input type="number" step="0.5" value={archZ1} onChange={(e) => setArchZ1(e.target.value)} className="w-full" />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block">{archKind === 'space' ? 'Max X (m)' : 'End X (m)'}</label>
                          <input type="number" step="0.5" value={archX2} onChange={(e) => setArchX2(e.target.value)} className="w-full" />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block">{archKind === 'space' ? 'Max Z (m)' : 'End Z (m)'}</label>
                          <input type="number" step="0.5" value={archZ2} onChange={(e) => setArchZ2(e.target.value)} className="w-full" />
                        </div>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block">Height (m)</label>
                          <input type="number" step="0.1" value={archHeight} onChange={(e) => setArchHeight(e.target.value)} className="w-full" />
                        </div>
                        {archKind !== 'space' ? (
                          <div>
                            <label className="text-[9px] text-slate-500 block">Thickness (m)</label>
                            <input type="number" step="0.01" value={archThick} onChange={(e) => setArchThick(e.target.value)} className="w-full" />
                          </div>
                        ) : (
                          <div>
                            <label className="text-[9px] text-slate-500 block">Occupancy</label>
                            <input type="text" value={archOccupancy} onChange={(e) => setArchOccupancy(e.target.value)} className="w-full" />
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {(archKind === 'door' || archKind === 'window') && (
                    <>
                      <div>
                        <label className="text-[9px] text-slate-500 block">Host Wall</label>
                        <select value={archHostWallId || hostableWalls[0]?.id || ''} onChange={(e) => setArchHostWallId(e.target.value)} className="w-full">
                          {hostableWalls.map((w) => (
                            <option key={w.id} value={w.id}>{w.name} (@{w.storeyElevation}m)</option>
                          ))}
                          {hostableWalls.length === 0 && <option value="">No walls yet</option>}
                        </select>
                      </div>
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block">Offset Along Wall (m)</label>
                          <input type="number" step="0.1" value={archOffset} onChange={(e) => setArchOffset(e.target.value)} className="w-full" />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block">Width (m)</label>
                          <input type="number" step="0.1" value={archOpWidth} onChange={(e) => setArchOpWidth(e.target.value)} className="w-full" />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block">Opening Height (m)</label>
                          <input type="number" step="0.1" value={archOpHeight} onChange={(e) => setArchOpHeight(e.target.value)} className="w-full" />
                        </div>
                        {archKind === 'window' && (
                          <div>
                            <label className="text-[9px] text-slate-500 block">Sill Height (m)</label>
                            <input type="number" step="0.1" value={archSill} onChange={(e) => setArchSill(e.target.value)} className="w-full" />
                          </div>
                        )}
                      </div>
                    </>
                  )}

                  {archKind !== 'space' && (
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex-1">
                        <label className="text-[9px] text-slate-500 block">Fire Rating</label>
                        <input type="text" value={archFireRating} onChange={(e) => setArchFireRating(e.target.value)} className="w-full" />
                      </div>
                      {(archKind === 'wall' || archKind === 'curtainWall') && (
                        <label className="flex items-center gap-1 mt-3 text-[9.5px] font-semibold cursor-pointer">
                          <input type="checkbox" checked={archLoadBearing} onChange={(e) => setArchLoadBearing(e.target.checked)} />
                          Load Bearing
                        </label>
                      )}
                    </div>
                  )}

                  <button type="submit" className="w-full py-1 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-sm flex items-center justify-center gap-1 cursor-pointer">
                    <Plus className="w-3 h-3" /> Add {archKind}
                  </button>
                </form>

                {/* Authored List */}
                <div className="space-y-1">
                  <div className="font-bold text-slate-600 uppercase text-[9.5px]">Authored Elements ({archElements.length})</div>
                  {archElements.map((a) => (
                    <div key={a.id} className="flex items-center justify-between border border-[#EAEAEA] bg-white rounded-sm px-2 py-1">
                      <button
                        type="button"
                        onClick={() => {
                          const el = model.elementMap.get(`BIM_${a.id}`);
                          if (el) focusOnElement(el);
                        }}
                        className="truncate text-left cursor-pointer hover:text-[#004A99] font-semibold"
                      >
                        <span className="font-mono text-[8.5px] text-slate-400 mr-1">{a.kind.toUpperCase()}</span>
                        {a.name}
                      </button>
                      <button type="button" onClick={() => handleDeleteArchElement(a.id)} className="text-rose-600 hover:text-rose-800 cursor-pointer">
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  ))}
                  {archElements.length === 0 && <div className="text-[9.5px] text-slate-400 italic">No architectural elements yet.</div>}
                </div>
              </div>
            )}

            {leftTab === 'issues' && (
              <div className="flex-1 flex flex-col min-h-0 p-2 gap-2 text-[10px]">
                <form onSubmit={handleCreateIssue} className="space-y-1.5 border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2">
                  <div className="font-bold text-[#004A99] uppercase text-[9.5px]">New BCF Issue</div>
                  <input type="text" value={issueTitle} onChange={(e) => setIssueTitle(e.target.value)} placeholder="Issue title..." className="w-full" />
                  <input type="text" value={issueDesc} onChange={(e) => setIssueDesc(e.target.value)} placeholder="Description / action..." className="w-full" />
                  <div className="grid grid-cols-2 gap-1">
                    <select value={issuePriority} onChange={(e) => setIssuePriority(e.target.value as BimIssue['priority'])}>
                      <option value="Critical">Critical</option>
                      <option value="High">High</option>
                      <option value="Normal">Normal</option>
                      <option value="Low">Low</option>
                    </select>
                    <select value={issueType} onChange={(e) => setIssueType(e.target.value as BimIssue['type'])}>
                      <option value="Coordination">Coordination</option>
                      <option value="Clash">Clash</option>
                      <option value="Design">Design</option>
                      <option value="IDS">IDS</option>
                      <option value="RFI">RFI</option>
                    </select>
                  </div>
                  <input type="text" value={issueAssignee} onChange={(e) => setIssueAssignee(e.target.value)} placeholder="Assigned to" className="w-full" />
                  <div className="flex gap-1">
                    <button type="submit" className="flex-1 py-1 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer">
                      + Log Issue
                    </button>
                    <button
                      type="button"
                      disabled={issues.length === 0}
                      onClick={() => downloadTextFile(exportIssuesToBcfJson(issues, model.metadata.projectName), 'Tensora_Issues.bcf.json', 'application/json')}
                      className="px-2 py-1 bg-white border border-[#D1D1D1] text-slate-700 font-bold rounded-sm disabled:opacity-40 cursor-pointer"
                      title="Export BCF-compatible JSON"
                    >
                      BCF
                    </button>
                  </div>
                </form>

                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-600 uppercase text-[9px]">Filter Status:</span>
                  <select value={issueFilter} onChange={(e) => setIssueFilter(e.target.value)} className="w-28">
                    <option value="ALL">All ({issues.length})</option>
                    <option value="Open">Open</option>
                    <option value="In Progress">In Progress</option>
                    <option value="Resolved">Resolved</option>
                    <option value="Closed">Closed</option>
                  </select>
                </div>

                <div className="flex-1 overflow-y-auto space-y-1.5">
                  {filteredIssues.map((iss) => (
                    <div key={iss.id} className="border border-[#D1D1D1] bg-white rounded-sm p-2 space-y-1">
                      <div className="flex items-start justify-between gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            if (iss.viewpoint) {
                              setFocusRequest({ id: reqSeqRef.current++, position: iss.viewpoint.position, target: iss.viewpoint.target });
                            }
                            if (iss.elementIds[0]) setSelectedElementId(iss.elementIds[0]);
                          }}
                          className="font-bold text-left text-[#004A99] hover:underline cursor-pointer leading-snug"
                        >
                          {iss.title}
                        </button>
                        <button type="button" onClick={() => setIssues((p) => p.filter((x) => x.id !== iss.id))} className="text-rose-500 hover:text-rose-700 cursor-pointer">
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <div className="text-[9.5px] text-slate-600 leading-snug">{iss.description}</div>
                      <div className="flex items-center justify-between gap-1 pt-0.5">
                        <span className={`px-1 py-0.5 rounded-xs text-[8.5px] font-bold ${iss.priority === 'Critical' ? 'bg-rose-100 text-rose-800' : iss.priority === 'High' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-700'}`}>
                          {iss.priority} · {iss.type}
                        </span>
                        <select
                          value={iss.status}
                          onChange={(e) => setIssues((p) => p.map((x) => (x.id === iss.id ? { ...x, status: e.target.value as BimIssue['status'] } : x)))}
                          className="text-[9px] p-0.5"
                        >
                          <option value="Open">Open</option>
                          <option value="In Progress">In Progress</option>
                          <option value="Resolved">Resolved</option>
                          <option value="Closed">Closed</option>
                        </select>
                      </div>
                    </div>
                  ))}
                  {filteredIssues.length === 0 && <div className="text-center text-slate-400 italic py-4">No BCF issues logged.</div>}
                </div>
              </div>
            )}
          </aside>
        )}

        {/* CENTER 3D BIM VIEWPORT (or isolated External OpenAEC WebGPU Viewer iframe) */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 relative">
          {adapter.status.kind === 'external-viewer-iframe' && adapter.status.endpointOrUrl ? (
            <div className="flex-1 flex flex-col min-h-0 bg-slate-900">
              <div className="flex items-center justify-between px-3 py-1.5 bg-[#004A99] text-white text-[10px]">
                <span className="font-bold">OpenAEC WebGPU Viewer Bridge (Isolated LGPL Origin): {adapter.status.endpointOrUrl}</span>
                <div className="flex gap-1.5">
                  <button type="button" onClick={handleSendIfcToExternalViewer} className="px-2 py-0.5 bg-white text-[#004A99] font-bold rounded-sm cursor-pointer">
                    Push Live IFC4 Model
                  </button>
                  <button type="button" onClick={() => setAdapter(createBuiltinAdapter())} className="px-2 py-0.5 bg-rose-600 text-white font-bold rounded-sm cursor-pointer">
                    Back to Built-In 3D
                  </button>
                </div>
              </div>
              <iframe
                ref={externalIframeRef}
                src={adapter.status.endpointOrUrl}
                title="OpenAEC WebGPU BIM Viewer"
                className="flex-1 w-full border-0 bg-white"
                sandbox="allow-scripts allow-same-origin allow-downloads"
              />
            </div>
          ) : (
            <BimViewport3D
              model={model}
              gridSettings={gridSettings}
              hiddenElementIds={hiddenElementIds}
              selectedElementId={selectedElementId}
              onSelectElement={(id) => {
                setSelectedElementId(id);
                if (id) setRightTab('props');
              }}
              colorMode={colorMode}
              showEdges={showEdges}
              showGrid={showGrid}
              showSpaces={showSpaces}
              showClashMarkers={showClashMarkers}
              clashes={clashes}
              explodeFactor={explodeFactor}
              sectionCut={sectionCut}
              projection={projection}
              activeTool={activeTool}
              measurePoints={measurePoints}
              onAddMeasurePoint={(pt) => setMeasurePoints((prev) => (prev.length >= 2 ? [pt] : [...prev, pt]))}
              presetRequest={presetRequest}
              focusRequest={focusRequest}
              cameraApiRef={cameraApiRef}
            />
          )}
        </div>

        {/* RIGHT INSPECTOR PANEL: PROPERTIES / CLASHES / IDS / EXCHANGE */}
        {showRightPanel && (
          <aside className="w-72 bg-white border-l border-[#D1D1D1] flex flex-col flex-shrink-0 min-h-0">
            <div className="grid grid-cols-4 border-b border-[#D1D1D1] bg-[#F0F0F0] text-[9.5px] font-bold">
              {([
                ['props', 'Props'],
                ['clashes', `Clash${clashes.length ? ` (${clashes.length})` : ''}`],
                ['ids', 'IDS'],
                ['exchange', 'Exchange'],
              ] as const).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRightTab(id)}
                  className={`py-1.5 border-b-2 cursor-pointer transition-colors ${
                    rightTab === id ? 'border-[#004A99] text-[#004A99] bg-white' : 'border-transparent text-slate-600 hover:bg-slate-200/50'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5 text-[10px]">
              {/* PROPERTIES & QTO */}
              {rightTab === 'props' && (
                selectedElement ? (
                  <>
                    <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2 space-y-1">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-[#004A99] text-[10.5px] truncate">{selectedElement.name}</span>
                        <span className="px-1 py-0.5 bg-white border border-[#BDD1E5] rounded-xs font-mono text-[8.5px] text-[#004A99]">
                          {selectedElement.category}
                        </span>
                      </div>
                      <div className="flex items-center justify-between font-mono text-[9px] text-slate-600">
                        <span className="truncate">GUID: {selectedElement.globalId}</span>
                        <button
                          type="button"
                          onClick={() => {
                            navigator.clipboard?.writeText(selectedElement.globalId);
                            setCopiedGuid(true);
                            setTimeout(() => setCopiedGuid(false), 1200);
                          }}
                          className="flex items-center gap-0.5 text-[#004A99] hover:underline cursor-pointer flex-shrink-0"
                        >
                          <Copy className="w-2.5 h-2.5" /> {copiedGuid ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-1 text-[9.5px] pt-1 border-t border-[#BDD1E5]">
                        <div><span className="text-slate-500">Discipline:</span> <strong>{selectedElement.discipline}</strong></div>
                        <div><span className="text-slate-500">Elev:</span> <strong className="font-mono">{selectedElement.storeyElevation.toFixed(2)}m</strong></div>
                        <div><span className="text-slate-500">Material:</span> <strong>{selectedElement.materialName}</strong></div>
                        <div><span className="text-slate-500">Fire:</span> <strong>{selectedElement.fireRating || 'N/A'}</strong></div>
                      </div>
                      <div className="flex gap-1 pt-1">
                        {(selectedElement.linkedFrameId || selectedElement.linkedSlabId || selectedElement.linkedJointId) && onJumpToStructuralMember && (
                          <button
                            type="button"
                            onClick={() =>
                              onJumpToStructuralMember({
                                frameId: selectedElement.linkedFrameId,
                                slabId: selectedElement.linkedSlabId,
                                jointId: selectedElement.linkedJointId,
                              })
                            }
                            className="flex-1 py-1 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer text-[9.5px]"
                          >
                            Open in Structural View
                          </button>
                        )}
                        {selectedElement.linkedArchId && (
                          <button
                            type="button"
                            onClick={() => handleDeleteArchElement(selectedElement.linkedArchId!)}
                            className="px-2 py-1 bg-rose-600 hover:bg-rose-700 text-white font-bold rounded-sm cursor-pointer text-[9.5px]"
                          >
                            Delete
                          </button>
                        )}
                      </div>
                    </div>

                    {selectedElement.propertySets.map((ps) => (
                      <div key={ps.name} className="border border-[#D1D1D1] rounded-sm overflow-hidden">
                        <div className="bg-[#F0F0F0] px-2 py-1 font-bold text-[#004A99] text-[9.5px] border-b border-[#D1D1D1]">
                          {ps.name}
                        </div>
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
                  <div className="space-y-2.5">
                    <div className="bg-[#F0F5FA] border border-[#BDD1E5] rounded-sm p-2.5 space-y-1">
                      <div className="font-bold text-[#004A99] uppercase text-[9.5px]">Federated BIM Summary</div>
                      <div className="grid grid-cols-2 gap-1.5 font-mono text-[10px]">
                        <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]">
                          <div className="text-[8.5px] text-slate-500 font-sans">Total Elements</div>
                          <div className="font-bold text-slate-900">{model.stats.totalElements}</div>
                        </div>
                        <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]">
                          <div className="text-[8.5px] text-slate-500 font-sans">Storeys</div>
                          <div className="font-bold text-slate-900">{model.storeys.length}</div>
                        </div>
                        <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]">
                          <div className="text-[8.5px] text-slate-500 font-sans">Concrete Vol.</div>
                          <div className="font-bold text-slate-900">{model.stats.totalConcreteM3} m³</div>
                        </div>
                        <div className="bg-white p-1.5 rounded-sm border border-[#D1D1D1]">
                          <div className="text-[8.5px] text-slate-500 font-sans">Steel Mass</div>
                          <div className="font-bold text-slate-900">{model.stats.totalSteelKg} kg</div>
                        </div>
                      </div>
                      <div className="text-[9px] text-slate-600 pt-1">
                        Struct: {model.stats.structuralCount} · Fdn: {model.stats.foundationCount} · Arch: {model.stats.archCount} · Imported: {model.stats.importedCount}
                      </div>
                    </div>
                    <p className="text-[9.5px] text-slate-500 italic">
                      Click any element in the 3D BIM viewport or Spatial Tree to inspect IFC GlobalId, PropertySets, Qto quantities, and linked IS-code design results.
                    </p>
                  </div>
                )
              )}

              {/* CLASH DETECTION */}
              {rightTab === 'clashes' && (
                <div className="space-y-2.5">
                  <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-2">
                    <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1">
                      <AlertTriangle className="w-3 h-3" /> 3D Hard / Clearance Clash Check
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                      <div>
                        <label className="text-[9px] text-slate-500 block">Tolerance (mm)</label>
                        <input type="number" min="5" value={clashTolMm} onChange={(e) => setClashTolMm(Math.max(5, parseInt(e.target.value, 10) || 25))} className="w-full" />
                      </div>
                      <div>
                        <label className="text-[9px] text-slate-500 block">Clearance (mm)</label>
                        <input type="number" min="0" value={clashClearanceMm} onChange={(e) => setClashClearanceMm(Math.max(0, parseInt(e.target.value, 10) || 0))} className="w-full" />
                      </div>
                    </div>
                    <label className="flex items-center gap-1.5 text-[9.5px] cursor-pointer">
                      <input type="checkbox" checked={includeStructJoints} onChange={(e) => setIncludeStructJoints(e.target.checked)} />
                      Include connected beam/column nodes
                    </label>
                    <button type="button" onClick={handleRunClashes} className="w-full py-1 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer">
                      Run Clash Detection
                    </button>
                  </div>

                  {clashesRan && (
                    <div className="flex items-center justify-between text-[9.5px] font-bold bg-slate-50 border border-[#D1D1D1] rounded-sm px-2 py-1">
                      <span className="text-rose-700">Crit: {clashes.filter((c) => c.severity === 'Critical').length}</span>
                      <span className="text-amber-700">Maj: {clashes.filter((c) => c.severity === 'Major').length}</span>
                      <span className="text-slate-600">Min: {clashes.filter((c) => c.severity === 'Minor').length}</span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {clashes.map((c) => (
                      <div key={c.id} className="border border-[#D1D1D1] bg-white rounded-sm p-2 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className={`px-1 py-0.5 rounded-xs text-[8.5px] font-bold ${c.severity === 'Critical' ? 'bg-rose-100 text-rose-800' : c.severity === 'Major' ? 'bg-amber-100 text-amber-800' : 'bg-yellow-100 text-yellow-800'}`}>
                            {c.severity} · {c.penetrationDepthMm}mm
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setIssues((prev) => [createIssueFromClash(c), ...prev]);
                              setLeftTab('issues');
                            }}
                            className="text-[9px] text-[#004A99] font-bold hover:underline cursor-pointer"
                          >
                            + Issue
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setColorMode('clash');
                            setShowClashMarkers(true);
                            setSelectedElementId(c.elementAId);
                            setFocusRequest({ id: reqSeqRef.current++, target: c.midpoint, radius: 1.6 });
                          }}
                          className="text-left font-semibold text-slate-800 hover:text-[#004A99] cursor-pointer block leading-snug"
                        >
                          {c.pairLabel}: {c.elementAName} × {c.elementBName}
                        </button>
                      </div>
                    ))}
                    {clashesRan && clashes.length === 0 && (
                      <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-sm text-emerald-800 text-center font-bold flex items-center justify-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5" /> Zero clashes detected!
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* IDS VALIDATOR */}
              {rightTab === 'ids' && (
                <div className="space-y-2.5">
                  <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-2">
                    <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1">
                      <ShieldCheck className="w-3.5 h-3.5" /> OpenBIM / IDS Rule Validator
                    </div>
                    <div className="space-y-1 max-h-36 overflow-y-auto">
                      {idsRules.map((r) => (
                        <label key={r.id} className="flex items-start gap-1.5 text-[9.5px] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={r.enabled}
                            onChange={(e) => setIdsRules((prev) => prev.map((x) => (x.id === r.id ? { ...x, enabled: e.target.checked } : x)))}
                            className="mt-0.5"
                          />
                          <span>
                            <strong className="text-slate-800">{r.name}</strong>
                            <span className="block text-[8.5px] text-slate-400">{r.specification}</span>
                          </span>
                        </label>
                      ))}
                    </div>
                    <div className="flex gap-1">
                      <button type="button" onClick={handleRunIds} className="flex-1 py-1 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer">
                        Run IDS Audit
                      </button>
                      {idsResults.length > 0 && (
                        <button
                          type="button"
                          onClick={() => downloadTextFile(JSON.stringify({ project: model.metadata.projectName, generatedAt: new Date().toISOString(), results: idsResults }, null, 2), 'Tensora_IDS_Report.json', 'application/json')}
                          className="px-2 py-1 bg-white border border-[#D1D1D1] font-bold rounded-sm cursor-pointer"
                        >
                          JSON
                        </button>
                      )}
                    </div>
                  </div>

                  {idsResults.length > 0 && (
                    <div className="flex items-center justify-between px-2 py-1 bg-slate-50 border border-[#D1D1D1] rounded-sm font-bold text-[9.5px]">
                      <span className="text-emerald-700">PASS: {idsPassedCount}</span>
                      <span className="text-rose-700">FAIL: {idsFailedCount}</span>
                      <span className="text-slate-500">Total: {idsResults.length}</span>
                    </div>
                  )}

                  <div className="space-y-1.5">
                    {idsResults.map((res) => (
                      <div key={res.ruleId} className="border border-[#D1D1D1] bg-white rounded-sm p-2 space-y-1">
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-bold text-slate-800 leading-tight">{res.ruleName}</span>
                          <span className={`px-1.5 py-0.5 rounded-xs text-[8.5px] font-bold ${res.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : res.status === 'FAIL' ? 'bg-rose-100 text-rose-800' : 'bg-slate-100 text-slate-500'}`}>
                            {res.status}
                          </span>
                        </div>
                        <div className="text-[9px] text-slate-500">{res.message}</div>
                        {res.failedElementIds.length > 0 && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {res.failedElementIds.slice(0, 8).map((fid) => {
                              const el = model.elementMap.get(fid);
                              return (
                                <button
                                  key={fid}
                                  type="button"
                                  onClick={() => el && focusOnElement(el)}
                                  className="px-1 py-0.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xs text-[8.5px] font-mono cursor-pointer hover:bg-rose-100"
                                >
                                  {el?.tag || fid}
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* EXCHANGE & RUST/WASM BRIDGE */}
              {rightTab === 'exchange' && (
                <div className="space-y-3">
                  <div className="border border-[#D1D1D1] bg-[#F9F9F9] rounded-sm p-2 space-y-1.5">
                    <div className="font-bold text-[#004A99] uppercase text-[9.5px] flex items-center gap-1">
                      <FileCode2 className="w-3.5 h-3.5" /> OpenBIM Export / Import
                    </div>
                    <button type="button" onClick={handleExportIfc4} className="w-full py-1.5 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded-sm cursor-pointer">
                      Export IFC4 STEP (.ifc)
                    </button>
                    <button type="button" onClick={handleExportIfcx} className="w-full py-1 bg-white hover:bg-slate-50 border border-[#D1D1D1] text-[#004A99] font-bold rounded-sm cursor-pointer">
                      Export IFCX Graph (.ifcx)
                    </button>
                    <button type="button" onClick={handleExportSamJson} className="w-full py-1 bg-white hover:bg-slate-50 border border-[#D1D1D1] text-slate-700 font-bold rounded-sm cursor-pointer">
                      Export SAM-JSON (.samjson)
                    </button>
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="w-full py-1.5 bg-emerald-700 hover:bg-emerald-800 text-white font-bold rounded-sm flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Upload className="w-3 h-3" /> Import IFC4 / IFC2x3 (.ifc)
                    </button>
                    <input ref={fileInputRef} type="file" accept=".ifc,.txt" onChange={handleImportIfc} className="hidden" />

                    {importSummary && (
                      <div className="bg-white border border-[#D1D1D1] rounded-sm p-1.5 text-[9px] space-y-0.5">
                        <div className="font-bold text-slate-800 truncate">{importSummary.fileName}</div>
                        <div className="font-mono text-slate-600">
                          Schema: {importSummary.schema} · {importSummary.entities} ents · {importSummary.elements} elems
                        </div>
                        {importSummary.warnings.map((w, i) => (
                          <div key={i} className="text-amber-700">{w}</div>
                        ))}
                        {importedElements.length > 0 && (
                          <button type="button" onClick={() => { setImportedElements([]); setImportSummary(null); }} className="text-rose-600 font-bold hover:underline cursor-pointer">
                            Clear Imported Overlay
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  {/* Pluggable Rust / WASM / OpenAEC Engine Bridge */}
                  <div className="border border-indigo-200 bg-indigo-50/50 rounded-sm p-2 space-y-2">
                    <div className="font-bold text-indigo-900 uppercase text-[9.5px] flex items-center gap-1">
                      <Cpu className="w-3.5 h-3.5" /> Rust / WASM / OpenAEC Engine
                    </div>
                    <div className="text-[9px] text-slate-700 space-y-0.5">
                      <div>Active: <strong>{adapter.status.name}</strong></div>
                      <div className="font-mono">
                        WASM: {adapter.status.wasmSupported ? 'YES' : 'NO'} · WebGPU: {adapter.status.webGpuSupported ? 'YES' : 'NO'}
                      </div>
                      <p className="text-[8.5px] text-slate-500 leading-snug pt-0.5">{adapter.status.notes}</p>
                    </div>

                    <div className="space-y-1 pt-1 border-t border-indigo-200">
                      <label className="text-[9px] font-bold text-indigo-900 block">Custom Rust/WASM ES Module URL</label>
                      <input
                        type="text"
                        value={wasmUrlInput}
                        onChange={(e) => setWasmUrlInput(e.target.value)}
                        placeholder="https://host/tensora_bim_wasm.js"
                        className="w-full"
                      />
                      <button type="button" onClick={handleConnectWasm} className="w-full py-1 bg-indigo-700 hover:bg-indigo-800 text-white font-bold rounded-sm cursor-pointer">
                        Connect Rust/WASM Kernel
                      </button>
                    </div>

                    <div className="space-y-1 pt-1 border-t border-indigo-200">
                      <label className="text-[9px] font-bold text-indigo-900 block">Hosted open-bim-suite WebGPU URL</label>
                      <input
                        type="text"
                        value={externalViewerUrlInput}
                        onChange={(e) => setExternalViewerUrlInput(e.target.value)}
                        placeholder="https://open-3d-viewer.open-aec.com"
                        className="w-full"
                      />
                      <button type="button" onClick={handleConnectExternalViewer} className="w-full py-1 bg-white hover:bg-indigo-100 border border-indigo-300 text-indigo-900 font-bold rounded-sm cursor-pointer">
                        Open in LGPL-Isolated Bridge
                      </button>
                    </div>

                    {adapter.status.kind !== 'ts-cleanroom' && (
                      <button type="button" onClick={() => { setAdapter(createBuiltinAdapter()); setEngineMsg('Reverted to built-in TS engine.'); }} className="w-full py-1 bg-slate-200 hover:bg-slate-300 text-slate-800 font-bold rounded-sm cursor-pointer">
                        Reset to Built-In TS Engine
                      </button>
                    )}

                    {engineMsg && <div className="text-[9px] font-mono bg-white border border-indigo-200 rounded-sm p-1 text-indigo-900">{engineMsg}</div>}
                  </div>
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
