import React, { useState } from 'react';
import {
  Joint,
  Frame,
  Material,
  Section,
  LoadCase,
  LoadCombination,
  GridSettings,
  SupportType,
  AnalysisResults,
  SectionShape,
} from '../types';
import { calculateFoundationDesign } from '../lib/foundationEngine';
import {
  autoDesignSlabIS456,
  deriveSlabPanelGeometryAndEdgeCondition,
  designSlabIS456,
  SLAB_EDGE_CONDITION_LABELS,
  type SlabEdgeCondition,
  type SlabExposureCondition,
} from '../lib/designEngine';
import { generateProjectTakeoff } from '../lib/projectReportEngine';
import { STEEL_CATALOG, catalogEntryToSection } from '../lib/steelSections';
import {
  Settings,
  Hammer,
  Database,
  Grid3X3,
  Layers,
  ArrowRight,
  Plus,
  Trash2,
  Calculator,
  IndianRupee,
  Activity,
  Square,
} from 'lucide-react';
import ResultsPanel from './ResultsPanel';
import { Slab } from '../types';
import type { SyncedFoundationOverride } from './FoundationWorkspace';

interface PropertyPanelProps {
  joints: Joint[];
  frames: Frame[];
  results: AnalysisResults;
  materials: Material[];
  sections: Section[];
  loadCases: LoadCase[];
  combinations: LoadCombination[];
  gridSettings: GridSettings;
  selectedJointId: string | null;
  selectedFrameId: string | null;
  setGridSettings: (settings: GridSettings) => void;
  onUpdateJoint: (joint: Joint) => void;
  onUpdateFrame: (frame: Frame) => void;
  selectedSlabId?: string | null;
  setSelectedSlabId?: (id: string | null) => void;
  slabs?: Slab[];
  onUpdateSlab?: (slab: Slab) => void;
  onAutoDesignSlabs?: (slabIds?: string[]) => void;
  onAddSection: (section: Section) => void;
  onDeleteSection: (id: string) => void;
  onAddMaterial: (material: Material) => void;
  onAddLoadCase: (lc: LoadCase) => void;
  onUpdateCombination: (combo: LoadCombination) => void;
  activeLoadCaseId: string;
  setActiveLoadCaseId: (id: string) => void;
  activeComboId: string;
  setActiveComboId: (id: string) => void;
  // Lifted states
  slabLx: number;
  setSlabLx: (val: number) => void;
  slabLy: number;
  setSlabLy: (val: number) => void;
  slabLiveLoad: number;
  setSlabLiveLoad: (val: number) => void;
  slabFF: number;
  setSlabFF: (val: number) => void;
  slabThickness: number;
  setSlabThickness: (val: number) => void;
  slabRebarDia: number;
  setSlabRebarDia: (val: number) => void;
  footingP: number;
  setFootingP: (val: number) => void;
  footingSbc: number;
  setFootingSbc: (val: number) => void;
  footingConcreteGrade: number;
  setFootingConcreteGrade: (val: number) => void;
  footingRebarDia: number;
  setFootingRebarDia: (val: number) => void;
  footingDepth: number;
  setFootingDepth: (val: number) => void;
  foundationType: string;
  setFoundationType: (val: string) => void;
  isolatedWidthManual: number;
  setIsolatedWidthManual: (val: number) => void;
  stripWidthManual: number;
  setStripWidthManual: (val: number) => void;
  raftLengthManual: number;
  setRaftLengthManual: (val: number) => void;
  raftWidthManual: number;
  setRaftWidthManual: (val: number) => void;
  concreteRate: number;
  setConcreteRate: (val: number) => void;
  rebarRate: number;
  setRebarRate: (val: number) => void;
  structuralSteelRate: number;
  setStructuralSteelRate: (val: number) => void;
  isDesigned: boolean;
  onRunDesign: () => void;
  onOpenFoundationStudio?: () => void;
  activeTab?: TabType;
  setActiveTab?: (tab: TabType) => void;

  // Custom IS 456 RC design specs props
  rcConcreteGrade: number;
  setRcConcreteGrade: (val: number) => void;
  rcSteelGrade: number;
  setRcSteelGrade: (val: number) => void;
  rcClearCoverBeam: number;
  setRcClearCoverBeam: (val: number) => void;
  rcClearCoverColumn: number;
  setRcClearCoverColumn: (val: number) => void;
  rcMainBarDiaBeam: number;
  setRcMainBarDiaBeam: (val: number) => void;
  rcMainBarDiaColumn: number;
  setRcMainBarDiaColumn: (val: number) => void;
  rcStirrupDia: number;
  setRcStirrupDia: (val: number) => void;
  rcStirrupLegs: number;
  setRcStirrupLegs: (val: number) => void;
  rcDuctileIS13920?: boolean;
  setRcDuctileIS13920?: (val: boolean) => void;
  syncedFoundationOverride?: SyncedFoundationOverride | null;
  onAutoAssignIS875Loads: (params: {
    wallThickness: number;
    storeyHeight: number;
    masonryDensity: number;
  }) => void;
  selectedFrameIds?: string[];
  onBatchAssignFrames?: (frameIds: string[], patch: Partial<Frame>) => void;
  onClearFrameSelection?: () => void;
  displayedCaseId?: string;
  onSelectCaseOrCombo?: (id: string) => void;
  onAutoGenerateCombos?: () => void;
  onOptimizeSteel?: () => void;
}

type TabType = 'selection' | 'sections' | 'combos' | 'grids' | 'calcs' | 'boq' | 'results';

export default function PropertyPanel({
  joints,
  frames,
  results,
  materials,
  sections,
  loadCases,
  combinations,
  gridSettings,
  selectedJointId,
  selectedFrameId,
  selectedSlabId,
  setSelectedSlabId,
  slabs,
  onUpdateSlab,
  onAutoDesignSlabs,
  setGridSettings,
  onUpdateJoint,
  onUpdateFrame,
  onAddSection,
  onDeleteSection,
  onAddLoadCase,
  onUpdateCombination,
  activeLoadCaseId,
  setActiveLoadCaseId,
  activeComboId,
  setActiveComboId,
  // Lifted props
  slabLx,
  setSlabLx,
  slabLy,
  setSlabLy,
  slabLiveLoad,
  setSlabLiveLoad,
  slabFF,
  setSlabFF,
  slabThickness,
  setSlabThickness,
  slabRebarDia,
  setSlabRebarDia,
  footingP,
  setFootingP,
  footingSbc,
  setFootingSbc,
  footingConcreteGrade,
  setFootingConcreteGrade,
  footingRebarDia,
  setFootingRebarDia,
  footingDepth,
  setFootingDepth,
  foundationType,
  setFoundationType,
  isolatedWidthManual,
  setIsolatedWidthManual,
  stripWidthManual,
  setStripWidthManual,
  raftLengthManual,
  setRaftLengthManual,
  raftWidthManual,
  setRaftWidthManual,
  concreteRate,
  setConcreteRate,
  rebarRate,
  setRebarRate,
  structuralSteelRate,
  setStructuralSteelRate,
  isDesigned,
  onRunDesign,
  onOpenFoundationStudio,
  activeTab: propsActiveTab,
  setActiveTab: propsSetActiveTab,
  rcConcreteGrade,
  setRcConcreteGrade,
  rcSteelGrade,
  setRcSteelGrade,
  rcClearCoverBeam,
  setRcClearCoverBeam,
  rcClearCoverColumn,
  setRcClearCoverColumn,
  rcMainBarDiaBeam,
  setRcMainBarDiaBeam,
  rcMainBarDiaColumn,
  setRcMainBarDiaColumn,
  rcStirrupDia,
  setRcStirrupDia,
  rcStirrupLegs,
  setRcStirrupLegs,
  rcDuctileIS13920 = false,
  setRcDuctileIS13920,
  syncedFoundationOverride = null,
  onAutoAssignIS875Loads,
  selectedFrameIds = [],
  onBatchAssignFrames,
  onClearFrameSelection,
  displayedCaseId,
  onSelectCaseOrCombo,
  onAutoGenerateCombos,
  onOptimizeSteel,
}: PropertyPanelProps) {
  const [localActiveTab, setLocalActiveTab] = useState<TabType>('selection');
  const activeTab = propsActiveTab !== undefined ? propsActiveTab : localActiveTab;
  const setActiveTab = propsSetActiveTab !== undefined ? propsSetActiveTab : setLocalActiveTab;

  // --- INDIAN MASONRY WALL LOAD ESTIMATOR STATE ---
  const [wallThickness, setWallThickness] = useState<number>(230); // mm (standard outer wall)
  const [wallHeight, setWallHeight] = useState<number>(3.0); // m
  const [masonryDensity, setMasonryDensity] = useState<number>(19); // kN/m³ (Standard Fly Ash/Red Brick)
  const [manualSlabEdge, setManualSlabEdge] = useState<SlabEdgeCondition>('two_adj_disc');
  const [manualSlabExposure, setManualSlabExposure] = useState<SlabExposureCondition>('Mild');

  // Selected item references
  const selectedJoint = joints.find((j) => j.id === selectedJointId);
  const selectedFrame = frames.find((f) => f.id === selectedFrameId);
  const selectedSlab = slabs?.find((s) => s.id === selectedSlabId);

  // New Section Form state (Defaulting to Indian Standard ISMB 250)
  const [newSectName, setNewSectName] = useState('ISMB 250 Steel');
  const [newSectShape, setNewSectShape] = useState<SectionShape>('I-Shape');
  const [newSectMatId, setNewSectMatId] = useState(materials[0]?.id || '');
  const [newSectWidth, setNewSectWidth] = useState('0.125'); // m (125mm flange)
  const [newSectDepth, setNewSectDepth] = useState('0.250'); // m (250mm height)
  const [newSectTw, setNewSectTw] = useState('0.0069'); // tw (6.9mm web)
  const [newSectTf, setNewSectTf] = useState('0.0125'); // tf (12.5mm flange)
  const [newSectWallT, setNewSectWallT] = useState('0.0060'); // wall t for SHS/RHS/CHS/Angle
  const [catalogFilterSource, setCatalogFilterSource] = useState<'ALL' | 'IS 808' | 'Tata Steel' | 'Jindal Steel'>('ALL');
  const [selectedCatalogEntryName, setSelectedCatalogEntryName] = useState<string>(STEEL_CATALOG[4]?.designation || STEEL_CATALOG[0].designation);
  const [batchSectionId, setBatchSectionId] = useState<string>(sections[0]?.id || '');
  const [newLcName, setNewLcName] = useState('WIND Z');
  const [newLcType, setNewLcType] = useState<'Dead' | 'Live' | 'Wind' | 'Quake'>('Wind');

  // Sidebar load editing states for selected joint
  const [sidebarJointFx, setSidebarJointFx] = useState('0');
  const [sidebarJointFy, setSidebarJointFy] = useState('-10');
  const [sidebarJointMz, setSidebarJointMz] = useState('0');
  const [sidebarJointCaseId, setSidebarJointCaseId] = useState(loadCases[0]?.id || 'LC1');

  // Sidebar load editing states for selected frame member
  const [sidebarFrameLoadType, setSidebarFrameLoadType] = useState<'UDL' | 'Point'>('UDL');
  const [sidebarFrameLoadDir, setSidebarFrameLoadDir] = useState<'GlobalY' | 'LocalY' | 'GlobalX' | 'GlobalZ' | 'LocalZ'>('GlobalY');
  const [sidebarFrameLoadVal, setSidebarFrameLoadVal] = useState('15');
  const [sidebarFrameLoadOffset, setSidebarFrameLoadOffset] = useState('0.5');
  const [sidebarFrameCaseId, setSidebarFrameCaseId] = useState(loadCases[0]?.id || 'LC1');
  const [sidebarSlabLoadVal, setSidebarSlabLoadVal] = useState('2.0');
  const [sidebarSlabCaseId, setSidebarSlabCaseId] = useState(loadCases[1]?.id || loadCases[0]?.id || 'LC2');

  const handleDeleteJointLoad = (caseId: string) => {
    if (selectedJoint) {
      onUpdateJoint({
        ...selectedJoint,
        loads: selectedJoint.loads.filter((l) => l.loadCaseId !== caseId),
      });
    }
  };

  const handleAddJointLoad = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedJoint) {
      const fx = parseFloat(sidebarJointFx) || 0;
      const fy = parseFloat(sidebarJointFy) || 0;
      const mz = parseFloat(sidebarJointMz) || 0;
      const caseId = sidebarJointCaseId;

      const existing = selectedJoint.loads.find((l) => l.loadCaseId === caseId);
      const filtered = selectedJoint.loads.filter((l) => l.loadCaseId !== caseId);
      onUpdateJoint({
        ...selectedJoint,
        loads: [
          ...filtered,
          {
            fx,
            fy,
            fz: existing?.fz ?? 0,
            mx: existing?.mx ?? 0,
            my: existing?.my ?? 0,
            mz,
            loadCaseId: caseId,
          },
        ],
      });
    }
  };

  const handleDeleteFrameLoad = (loadId: string) => {
    if (selectedFrame) {
      onUpdateFrame({
        ...selectedFrame,
        loads: selectedFrame.loads.filter((l) => l.id !== loadId),
      });
    }
  };

  const handleAddFrameLoad = (e: React.FormEvent) => {
    e.preventDefault();
    if (selectedFrame) {
      const value = parseFloat(sidebarFrameLoadVal) || 0;
      const offset = parseFloat(sidebarFrameLoadOffset) || 0.5;
      const type = sidebarFrameLoadType;
      const direction = sidebarFrameLoadDir;
      const caseId = sidebarFrameCaseId;
      const loadId = `L_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

      const filtered = selectedFrame.loads.filter((l) => !(l.loadCaseId === caseId && l.type === type));
      onUpdateFrame({
        ...selectedFrame,
        loads: [
          ...filtered,
          { id: loadId, type, direction, value, offset, loadCaseId: caseId },
        ],
      });
    }
  };

  // Handlers
  const handleGridChange = (field: keyof GridSettings, val: number) => {
    const minVal = (field === 'xLines' || field === 'yLines' || field === 'zLines') ? 2 : 0.5;
    const clearPatch: Partial<GridSettings> =
      field === 'xSpacing' || field === 'xLines'
        ? { customXCoords: undefined }
        : field === 'ySpacing' || field === 'yLines'
          ? { customYCoords: undefined }
          : field === 'zSpacing' || field === 'zLines'
            ? { customZCoords: undefined }
            : {};
    setGridSettings({
      ...gridSettings,
      ...clearPatch,
      [field]: Math.max(minVal, val),
    });
  };

  const handleJointSupportChange = (support: SupportType) => {
    if (selectedJoint) {
      onUpdateJoint({
        ...selectedJoint,
        support,
      });
    }
  };

  const handleJointCoordinateChange = (field: 'x' | 'y' | 'z', val: number) => {
    if (selectedJoint) {
      onUpdateJoint({
        ...selectedJoint,
        [field]: val,
      });
    }
  };

  const handleFrameSectionChange = (sectionId: string) => {
    if (selectedFrame) {
      onUpdateFrame({
        ...selectedFrame,
        sectionId,
      });
    }
  };

  const handleCreateSection = (e: React.FormEvent) => {
    e.preventDefault();
    const id = `S_${Date.now().toString(36).slice(-4)}_${sections.length + 1}`;
    const isFlanged = newSectShape === 'I-Shape' || newSectShape === 'Channel';
    const isHollowOrAngle = newSectShape === 'HollowRect' || newSectShape === 'HollowCirc' || newSectShape === 'Angle';
    onAddSection({
      id,
      name: newSectName,
      materialId: newSectMatId || materials[0]?.id || 'M1',
      shape: newSectShape,
      width: parseFloat(newSectWidth) || 0.2,
      depth: parseFloat(newSectDepth) || 0.4,
      webThickness: isFlanged ? parseFloat(newSectTw) : undefined,
      flangeThickness: isFlanged ? parseFloat(newSectTf) : undefined,
      wallThickness: isHollowOrAngle ? parseFloat(newSectWallT) : undefined,
      catalogSource: 'Custom',
    });
    // Reset defaults to a quick concrete beam
    setNewSectName('B_300x500 Concrete');
    setNewSectShape('Rectangular');
    setNewSectMatId(materials.find((m) => m.type === 'Concrete')?.id || materials[0]?.id || '');
    setNewSectWidth('0.30');
    setNewSectDepth('0.50');
  };

  const handleComboFactorChange = (comboId: string, caseId: string, factor: number) => {
    const combo = combinations.find((c) => c.id === comboId);
    if (combo) {
      onUpdateCombination({
        ...combo,
        factors: {
          ...combo.factors,
          [caseId]: factor,
        },
      });
    }
  };

  return (
    <div id="property-panel" className="w-64 lg:w-72 xl:w-80 bg-white border-l border-[#D1D1D1] flex flex-col flex-shrink-0 h-full overflow-hidden text-slate-800 text-[11px]">
      {/* Tab Selectors */}
      <div id="property-tabs" className="grid grid-cols-4 bg-[#F0F0F0] border-b border-[#D1D1D1] text-[9px] text-slate-600 font-bold">
        <button
          id="tab-selection"
          onClick={() => setActiveTab('selection')}
          className={`flex flex-col items-center gap-1 py-1.5 border-b border-r border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'selection'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <Settings className="w-3.5 h-3.5" />
          <span>Inspect</span>
        </button>
        <button
          id="tab-sections"
          onClick={() => setActiveTab('sections')}
          className={`flex flex-col items-center gap-1 py-1.5 border-b border-r border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'sections'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <Hammer className="w-3.5 h-3.5" />
          <span>Sections</span>
        </button>
        <button
          id="tab-combos"
          onClick={() => setActiveTab('combos')}
          className={`flex flex-col items-center gap-1 py-1.5 border-b border-r border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'combos'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <Layers className="w-3.5 h-3.5" />
          <span>Loads</span>
        </button>
        <button
          id="tab-results"
          onClick={() => setActiveTab('results')}
          className={`flex flex-col items-center gap-1 py-1.5 border-b border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'results'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <Activity className="w-3.5 h-3.5" />
          <span>Results</span>
        </button>
        <button
          id="tab-grids"
          onClick={() => setActiveTab('grids')}
          className={`flex flex-col items-center gap-1 py-1.5 border-r border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'grids'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <Grid3X3 className="w-3.5 h-3.5" />
          <span>Grids</span>
        </button>
        <button
          id="tab-calcs"
          onClick={() => setActiveTab('calcs')}
          className={`flex flex-col items-center gap-1 py-1.5 border-r border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'calcs'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <Calculator className="w-3.5 h-3.5" />
          <span>Calcs</span>
        </button>
        <button
          id="tab-boq"
          onClick={() => setActiveTab('boq')}
          className={`flex flex-col items-center gap-1 py-1.5 border-r border-[#D1D1D1] font-bold cursor-pointer transition-colors ${
            activeTab === 'boq'
              ? 'border-b-2 border-b-[#004A99] text-[#004A99] bg-white'
              : 'border-transparent bg-[#F0F0F0] hover:text-slate-900 hover:bg-[#EAEAEA]'
          }`}
        >
          <IndianRupee className="w-3.5 h-3.5" />
          <span>Cost/BOQ</span>
        </button>
        <div className="bg-[#F0F0F0] border-b border-[#D1D1D1]"></div>
      </div>

      {/* Tab Panels */}
      <div className="flex-1 overflow-y-auto p-3.5 space-y-4">
        {/* TAB 1: INSPECTOR */}
        {activeTab === 'selection' && (
          <div id="inspector-tab-panel" className="space-y-4">
            {!selectedJoint && !selectedFrame && !selectedSlab && selectedFrameIds.length === 0 ? (
              <div className="text-center py-12 text-slate-400 text-xs">
                <Database className="w-8 h-8 mx-auto stroke-1 mb-2 opacity-60 text-slate-300" />
                No element selected.<br />
                Click an element on the canvas in<br />
                <strong className="text-slate-600">Select & Edit</strong> mode (Shift+Click for multi-select).
              </div>
            ) : null}

            {/* ETABS Multi-Select Batch Assignment Panel */}
            {selectedFrameIds.length > 1 && onBatchAssignFrames && (
              <div className="bg-sky-50 border border-sky-300 rounded p-2.5 space-y-2 shadow-sm">
                <div className="flex items-center justify-between border-b border-sky-200 pb-1">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase">
                    Batch Assign ({selectedFrameIds.length} Frames)
                  </span>
                  {onClearFrameSelection && (
                    <button
                      type="button"
                      onClick={onClearFrameSelection}
                      className="text-[9px] text-rose-600 hover:underline font-bold cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                <div className="flex gap-1.5">
                  <select
                    value={sections.some((s) => s.id === batchSectionId) ? batchSectionId : (sections[0]?.id || '')}
                    onChange={(e) => setBatchSectionId(e.target.value)}
                    className="flex-1 bg-white border border-sky-300 rounded px-1.5 py-1 text-[10px] font-semibold"
                  >
                    {sections.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() =>
                      onBatchAssignFrames(selectedFrameIds, {
                        sectionId: sections.some((s) => s.id === batchSectionId) ? batchSectionId : sections[0]?.id,
                      })
                    }
                    className="px-2 py-1 bg-[#004A99] text-white text-[10px] font-bold rounded cursor-pointer hover:bg-[#003366]"
                  >
                    Assign
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onBatchAssignFrames(selectedFrameIds, { releases: { m3I: true, m3J: true, m2I: true, m2J: true } })}
                    className="px-2 py-1 bg-emerald-600 hover:bg-emerald-700 text-white text-[9px] font-bold rounded cursor-pointer"
                  >
                    Pin-Pin Truss Ends
                  </button>
                  <button
                    type="button"
                    onClick={() => onBatchAssignFrames(selectedFrameIds, { releases: {} })}
                    className="px-2 py-1 bg-slate-700 hover:bg-slate-800 text-white text-[9px] font-bold rounded cursor-pointer"
                  >
                    Fixed Moment Ends
                  </button>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onBatchAssignFrames(selectedFrameIds, { rollAngleDeg: 0 })}
                    className="px-2 py-1 bg-white border border-sky-300 text-sky-900 text-[9px] font-bold rounded cursor-pointer hover:bg-sky-100"
                  >
                    Roll 0° (Standard)
                  </button>
                  <button
                    type="button"
                    onClick={() => onBatchAssignFrames(selectedFrameIds, { rollAngleDeg: 90 })}
                    className="px-2 py-1 bg-white border border-sky-300 text-sky-900 text-[9px] font-bold rounded cursor-pointer hover:bg-sky-100"
                  >
                    Rotate 90° Axis
                  </button>
                </div>
              </div>
            )}

            {/* Selected Joint Node properties */}
            
            {/* Selected Slab properties */}
            {selectedSlab && (
              <div className="space-y-4 animate-in slide-in-from-right-4 duration-300 relative z-0">
                <div className="flex items-center gap-2 border-b border-slate-100 pb-2">
                  <Square className="w-4 h-4 text-teal-600" />
                  <h3 className="text-xs font-bold text-slate-800 uppercase tracking-wider">
                    Slab {selectedSlab.id}
                  </h3>
                </div>

                {/* Section Assignment */}
                <div className="bg-slate-50 border border-slate-200 rounded p-3">
                  <h4 className="text-[10px] font-bold text-slate-700 uppercase tracking-wider mb-2">Section Property</h4>
                  <select
                    value={selectedSlab.sectionId}
                    onChange={(e) => {
                      if (onUpdateSlab) {
                        const nextOverrides = selectedSlab.overrides ? { ...selectedSlab.overrides } : undefined;
                        if (nextOverrides) delete nextOverrides.thicknessMm;
                        onUpdateSlab({ ...selectedSlab, sectionId: e.target.value, overrides: nextOverrides });
                      }
                    }}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1.5 text-xs text-slate-800 focus:outline-none focus:border-emerald-500 transition-colors"
                  >
                    {sections.filter(s => s.shape === 'Slab' || s.shape === 'Rectangular').map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.id})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Slab Loads Assignment */}
                <div className="bg-slate-50 border border-slate-200 rounded p-3">
                  <div className="flex items-center justify-between mb-2">
                    <h4 className="text-[10px] font-bold text-slate-700 uppercase tracking-wider">Area Loads</h4>
                  </div>
                  
                  <div className="space-y-2 mb-3">
                    {selectedSlab.loads.map((l: any) => {
                      const lc = loadCases.find(c => c.id === l.loadCaseId);
                      return (
                        <div key={l.id} className="flex justify-between items-center text-xs bg-white p-2 rounded border border-slate-100 group shadow-sm relative overflow-hidden">
                          <div className="absolute left-0 top-0 bottom-0 w-0.5 bg-teal-500"></div>
                          <div>
                            <span className="font-mono text-slate-600">{l.loadCaseId} ({lc?.name}): </span>
                            <span className="font-bold text-slate-800">{l.value} kN/m²</span>
                          </div>
                          <button
                            onClick={() => {
                              if (onUpdateSlab) {
                                onUpdateSlab({
                                  ...selectedSlab,
                                  loads: selectedSlab.loads.filter((sl: any) => sl.id !== l.id)
                                });
                              }
                            }}
                            className="text-red-500 hover:text-red-700 opacity-0 group-hover:opacity-100 transition-opacity"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      );
                    })}
                    {selectedSlab.loads.length === 0 && (
                      <div className="text-[10px] text-slate-400 text-center py-1">No loads applied</div>
                    )}
                  </div>

                  {onUpdateSlab && (
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        const val = parseFloat(sidebarSlabLoadVal) || 0;
                        const filtered = selectedSlab.loads.filter((sl) => sl.loadCaseId !== sidebarSlabCaseId);
                        onUpdateSlab({
                          ...selectedSlab,
                          loads: [
                            ...filtered,
                            {
                              id: `SL_${selectedSlab.id}_${sidebarSlabCaseId}_${Date.now()}`,
                              type: 'UDL',
                              value: val,
                              loadCaseId: sidebarSlabCaseId,
                            },
                          ],
                        });
                      }}
                      className="bg-teal-50/60 border border-teal-200 rounded p-2 space-y-1.5"
                    >
                      <span className="text-[9px] font-bold text-teal-800 uppercase block">Add / Update Area Load</span>
                      <div className="grid grid-cols-2 gap-1.5">
                        <select
                          value={sidebarSlabCaseId}
                          onChange={(e) => setSidebarSlabCaseId(e.target.value)}
                          className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[10px]"
                        >
                          {loadCases.map((lc) => (
                            <option key={lc.id} value={lc.id}>{lc.name}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          step="0.1"
                          value={sidebarSlabLoadVal}
                          onChange={(e) => setSidebarSlabLoadVal(e.target.value)}
                          placeholder="kN/m²"
                          className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[10px] font-mono"
                        />
                      </div>
                      <button
                        type="submit"
                        className="w-full py-1 bg-teal-700 hover:bg-teal-800 text-white text-[10px] font-bold rounded-sm cursor-pointer"
                      >
                        Assign Area Load (kN/m²)
                      </button>
                    </form>
                  )}
                </div>

                {/* Semi-Automated IS 456 Slab Design & Overrides */}
                {(() => {
                  const derived = deriveSlabPanelGeometryAndEdgeCondition(
                    selectedSlab,
                    slabs || [selectedSlab],
                    joints,
                    frames,
                    sections,
                    materials,
                    loadCases,
                    { concreteGrade: rcConcreteGrade, thicknessMm: slabThickness, liveLoad: slabLiveLoad, floorFinish: slabFF }
                  );
                  const ov = selectedSlab.overrides || {};
                  const exposure: SlabExposureCondition = ov.exposureCondition ?? 'Mild';
                  const rebarDia = ov.rebarDia ?? slabRebarDia;
                  const sd = designSlabIS456({
                    lx: derived.lx,
                    ly: derived.ly,
                    liveLoad: derived.liveLoad,
                    floorFinish: derived.floorFinish,
                    thicknessMm: derived.thicknessMm,
                    rebarDia,
                    concreteGrade: derived.concreteGrade,
                    steelGrade: ov.steelGrade ?? rcSteelGrade,
                    edgeCondition: derived.edgeCondition,
                    exposureCondition: exposure,
                    clearCoverMm: ov.clearCoverMm,
                    discontinuousCorners: ov.edgeCondition ? undefined : derived.discontinuousCorners,
                  });
                  const hasUserOverride = Boolean(
                    ov.edgeCondition || ov.thicknessMm || ov.rebarDia || ov.exposureCondition || ov.clearCoverMm || ov.liveLoad !== undefined || ov.floorFinish !== undefined
                  );
                  return (
                    <div className="bg-sky-50 border border-sky-200 rounded p-3 space-y-2 text-[10px]">
                      <div className="flex items-center justify-between gap-2 border-b border-sky-200 pb-1">
                        <span className="font-bold text-sky-800 uppercase tracking-wider">IS 456 Slab Design</span>
                        <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold ${hasUserOverride ? 'bg-amber-100 text-amber-800 border border-amber-300' : 'bg-emerald-100 text-emerald-800 border border-emerald-300'}`}>
                          {hasUserOverride ? 'User Override' : 'Auto IS 456'}
                        </span>
                      </div>

                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[9.5px] text-slate-700 font-mono">
                        <span>Span: <strong>{derived.lx.toFixed(2)}×{derived.ly.toFixed(2)}m</strong></span>
                        <span>Area: <strong>{derived.areaM2.toFixed(1)} m²</strong></span>
                        <span>LL/FF: <strong>{derived.liveLoad.toFixed(1)}/{derived.floorFinish.toFixed(1)}</strong> kN/m²</span>
                        <span>Type: <strong>{sd.isTwoWay ? 'Two-Way' : 'One-Way'} ({sd.r.toFixed(2)})</strong></span>
                      </div>

                      {onUpdateSlab && (
                        <div className="space-y-1.5 pt-1 border-t border-sky-200/70">
                          <div>
                            <label className="text-[8.5px] font-semibold text-slate-600 block">
                              Edge Continuity (Auto: {SLAB_EDGE_CONDITION_LABELS[derived.autoEdgeCondition].split(':')[0]})
                            </label>
                            <select
                              value={ov.edgeCondition ?? ''}
                              onChange={(e) => {
                                const val = e.target.value as SlabEdgeCondition | '';
                                const nextOv = { ...ov, edgeCondition: val || undefined };
                                if (!val) delete nextOv.edgeCondition;
                                onUpdateSlab({ ...selectedSlab, overrides: Object.keys(nextOv).length ? nextOv : undefined });
                              }}
                              className="w-full bg-white border border-slate-300 rounded-sm p-1 text-[9.5px] text-slate-800"
                            >
                              <option value="">Auto-Detect ({SLAB_EDGE_CONDITION_LABELS[derived.autoEdgeCondition]})</option>
                              {(Object.keys(SLAB_EDGE_CONDITION_LABELS) as SlabEdgeCondition[]).map((k) => (
                                <option key={k} value={k}>{SLAB_EDGE_CONDITION_LABELS[k]}</option>
                              ))}
                            </select>
                          </div>

                          <div className="grid grid-cols-3 gap-1.5">
                            <div>
                              <label className="text-[8.5px] font-semibold text-slate-600 block">Depth (mm)</label>
                              <input
                                type="number"
                                min={75}
                                step={5}
                                value={derived.thicknessMm}
                                onChange={(e) => {
                                  const v = Math.max(75, parseInt(e.target.value, 10) || derived.thicknessMm);
                                  onUpdateSlab({ ...selectedSlab, overrides: { ...ov, thicknessMm: v } });
                                }}
                                className="w-full bg-white border border-slate-300 rounded-sm p-1 text-[9.5px] font-mono"
                              />
                            </div>
                            <div>
                              <label className="text-[8.5px] font-semibold text-slate-600 block">Bar (mm)</label>
                              <select
                                value={rebarDia}
                                onChange={(e) => onUpdateSlab({ ...selectedSlab, overrides: { ...ov, rebarDia: parseInt(e.target.value, 10) } })}
                                className="w-full bg-white border border-slate-300 rounded-sm p-1 text-[9.5px] font-mono"
                              >
                                <option value={8}>T8</option>
                                <option value={10}>T10</option>
                                <option value={12}>T12</option>
                                <option value={16}>T16</option>
                              </select>
                            </div>
                            <div>
                              <label className="text-[8.5px] font-semibold text-slate-600 block">Exposure</label>
                              <select
                                value={exposure}
                                onChange={(e) => onUpdateSlab({ ...selectedSlab, overrides: { ...ov, exposureCondition: e.target.value as SlabExposureCondition } })}
                                className="w-full bg-white border border-slate-300 rounded-sm p-1 text-[9.5px]"
                              >
                                <option value="Mild">Mild (20mm)</option>
                                <option value="Moderate">Mod (30mm)</option>
                                <option value="Severe">Sev (45mm)</option>
                                <option value="VerySevere">V.Sev (50mm)</option>
                                <option value="Extreme">Ext (75mm)</option>
                              </select>
                            </div>
                          </div>

                          <div className="flex gap-1.5">
                            {onAutoDesignSlabs && (
                              <button
                                type="button"
                                onClick={() => onAutoDesignSlabs([selectedSlab.id])}
                                className="flex-1 py-1 bg-sky-700 hover:bg-sky-800 text-white text-[9.5px] font-bold rounded-sm cursor-pointer"
                              >
                                ⚡ Auto-Design Slab
                              </button>
                            )}
                            {hasUserOverride && (
                              <button
                                type="button"
                                onClick={() => onUpdateSlab({ ...selectedSlab, overrides: undefined })}
                                className="px-2 py-1 bg-slate-200 hover:bg-slate-300 text-slate-700 text-[9.5px] font-semibold rounded-sm cursor-pointer"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                        </div>
                      )}

                      <div className="space-y-0.5 pt-1 border-t border-sky-200/70 font-mono text-[9.5px]">
                        <div className="flex justify-between"><span>M+ / M- (Short X):</span><span>{sd.Mux.toFixed(1)} / {(sd.MuxNeg ?? 0).toFixed(1)} kNm/m</span></div>
                        {sd.isTwoWay && <div className="flex justify-between"><span>M+ / M- (Long Y):</span><span>{sd.Muy.toFixed(1)} / {(sd.MuyNeg ?? 0).toFixed(1)} kNm/m</span></div>}
                        <div className="flex justify-between font-bold text-sky-900"><span>Short Bot / Top:</span><span>T{sd.rebarDia}@{sd.spacingMainX} / @{sd.spacingTopX}</span></div>
                        <div className="flex justify-between"><span>{sd.isTwoWay ? 'Long Bot / Top:' : 'Dist. Steel:'}</span><span>T{sd.distBarDia}@{sd.spacingMainY}{sd.isTwoWay ? ` / @${sd.spacingTopY}` : ''}</span></div>
                        <div className="flex justify-between"><span>Shear τv / τallow:</span><span className={sd.shearPass ? 'text-emerald-700' : 'text-red-600 font-bold'}>{sd.shearStressMPa.toFixed(2)} / {sd.shearAllowMPa.toFixed(2)} MPa</span></div>
                        <div className="flex justify-between"><span>Deflection L/d:</span><span className={sd.deflectionPass ? 'text-emerald-700 font-semibold' : 'text-amber-700 font-bold'}>{sd.actualL_d.toFixed(1)} / {sd.limitL_d} {sd.deflectionPass ? 'PASS' : 'FAIL'}</span></div>
                        <div className="flex justify-between"><span>Max Bar (D/8):</span><span className={sd.barDiaPass ? 'text-emerald-700' : 'text-red-600 font-bold'}>T{sd.rebarDia} ≤ {sd.maxAllowedBarDiaMm.toFixed(1)}mm</span></div>
                      </div>

                      {sd.designFail && (
                        <div className="text-[9px] font-bold text-red-700 bg-red-50 border border-red-200 rounded p-1.5 leading-snug">
                          ⚠ {sd.failMessage}
                        </div>
                      )}
                      {sd.warnings.length > 0 && (
                        <div className="text-[8.5px] text-amber-800 bg-amber-50 border border-amber-200 rounded p-1 leading-snug">
                          {sd.warnings.join(' ')}
                        </div>
                      )}
                      {sd.torsionMeshNote && (
                        <div className="text-[8.5px] text-slate-600 leading-snug">{sd.torsionMeshNote}</div>
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {selectedJoint && (
              <div id="joint-properties-panel" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[#D1D1D1] pb-1.5">
                  <h4 className="font-bold text-xs text-[#004A99] flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-[#004A99]"></span>
                    Joint Node: {selectedJoint.id}
                  </h4>
                </div>

                {/* Coordinates */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                    Coordinates (meters)
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-0.5">X (m)</label>
                      <input
                        id="prop-joint-x"
                        type="number"
                        step="0.5"
                        value={selectedJoint.x}
                        onChange={(e) => handleJointCoordinateChange('x', parseFloat(e.target.value) || 0)}
                        className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-0.5">Y (m)</label>
                      <input
                        id="prop-joint-y"
                        type="number"
                        step="0.5"
                        value={selectedJoint.y}
                        onChange={(e) => handleJointCoordinateChange('y', parseFloat(e.target.value) || 0)}
                        className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] text-slate-500 block mb-0.5">Z (m)</label>
                      <input
                        id="prop-joint-z"
                        type="number"
                        step="0.5"
                        value={selectedJoint.z || 0}
                        onChange={(e) => handleJointCoordinateChange('z', parseFloat(e.target.value) || 0)}
                        className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                      />
                    </div>
                  </div>
                </div>

                {/* Supports */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                    Boundary Support Restraint
                  </span>
                  <select
                    id="prop-joint-support"
                    value={selectedJoint.support}
                    onChange={(e: any) => handleJointSupportChange(e.target.value)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1.5 text-xs text-slate-800 font-semibold"
                  >
                    <option value="Free">Free Joint (floating)</option>
                    <option value="Pinned">Pinned Support (DX, DY, DZ fixed)</option>
                    <option value="Fixed">Fixed Support (All 6 DOFs fixed)</option>
                    <option value="RollerX">Roller Support (DY fixed, X/Z free)</option>
                    <option value="RollerY">Vertical Roller (DX fixed, Y free)</option>
                  </select>
                </div>

                {/* Node applied loads list */}
                <div className="space-y-1.5 pt-1">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                    Nodal Joint Loads
                  </span>
                  {selectedJoint.loads.length === 0 ? (
                    <div className="text-[10px] text-slate-400 italic">
                      No loads assigned to this joint.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {selectedJoint.loads.map((l, i) => {
                        const lc = loadCases.find((c) => c.id === l.loadCaseId);
                        return (
                          <div
                            key={i}
                            className="bg-[#F9F9F9] border border-[#D1D1D1] rounded-sm p-2 flex items-center justify-between text-xs font-mono text-slate-600"
                          >
                            <div className="w-full">
                              <div className="flex items-center justify-between">
                                <div className="text-[9px] uppercase font-bold text-[#004A99]">
                                  Case: {lc?.name || l.loadCaseId}
                                </div>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteJointLoad(l.loadCaseId)}
                                  className="text-rose-600 hover:text-rose-800 p-0.5 cursor-pointer"
                                  title="Delete load"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                              <div className="grid grid-cols-3 gap-1 mt-1 text-[10px] text-slate-700">
                                <span>Fx: {l.fx}kN</span>
                                <span>Fy: {l.fy}kN</span>
                                {Math.abs(l.fz || 0) > 1e-3 && <span>Fz: {l.fz}kN</span>}
                                {Math.abs(l.mx || 0) > 1e-3 && <span>Mx: {l.mx}kNm</span>}
                                {Math.abs(l.my || 0) > 1e-3 && <span>My: {l.my}kNm</span>}
                                <span>Mz: {l.mz}kNm</span>
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Sidebar Add Joint Load Form */}
                  <form onSubmit={handleAddJointLoad} className="bg-[#F0F5FA] border border-[#BDD1E5] rounded p-2.5 mt-2 space-y-2">
                    <span className="text-[10px] font-bold text-[#004A99] uppercase block pb-0.5">
                      Add / Update Joint Load
                    </span>
                    <div className="space-y-1.5">
                      <div>
                        <label className="text-[9px] text-slate-500 block mb-0.5">Load Case</label>
                        <select
                          value={sidebarJointCaseId}
                          onChange={(e) => setSidebarJointCaseId(e.target.value)}
                          className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-medium"
                        >
                          {loadCases.map((lc) => (
                            <option key={lc.id} value={lc.id}>
                              {lc.name} ({lc.type})
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-3 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">Fx (kN)</label>
                          <input
                            type="number"
                            step="any"
                            value={sidebarJointFx}
                            onChange={(e) => setSidebarJointFx(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">Fy (kN)</label>
                          <input
                            type="number"
                            step="any"
                            value={sidebarJointFy}
                            onChange={(e) => setSidebarJointFy(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">Mz (kNm)</label>
                          <input
                            type="number"
                            step="any"
                            value={sidebarJointMz}
                            onChange={(e) => setSidebarJointMz(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        className="w-full py-1.5 px-2 bg-[#004A99] hover:bg-[#003B7A] text-white text-[11px] font-bold rounded-sm transition flex items-center justify-center gap-1 cursor-pointer mt-1"
                      >
                        <Plus className="w-3 h-3" /> Assign Load
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {/* Selected Frame Member properties */}
            {selectedFrame && (
              <div id="frame-properties-panel" className="space-y-3">
                <div className="flex items-center justify-between border-b border-[#D1D1D1] pb-1.5">
                  <h4 className="font-bold text-xs text-emerald-800 flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-600"></span>
                    {selectedFrame.id.startsWith('SW_')
                      ? `RCC Shear Wall Panel (Paired Strut): ${selectedFrame.id}`
                      : `Frame Member: ${selectedFrame.id}`}
                  </h4>
                </div>

                {/* Connectivity */}
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                    Joint Connectivity Link
                  </span>
                  <div className="flex items-center justify-around bg-[#F9F9F9] border border-[#D1D1D1] rounded-sm p-1.5 text-xs font-mono font-bold text-slate-800">
                    <span>{selectedFrame.nodeI}</span>
                    <ArrowRight className="w-3.5 h-3.5 text-[#004A99]" />
                    <span>{selectedFrame.nodeJ}</span>
                  </div>
                </div>

                {/* Section selection */}
                {selectedFrame.id.startsWith('SW_') ? (
                  <div className="p-2 rounded border border-slate-300 bg-slate-100 text-[10px] text-slate-700 leading-snug">
                    <span className="font-bold text-slate-900">RCC Shear Wall (IS 13920 Cl. 10)</span> — modeled as paired diagonal equivalent struts (<span className="font-mono">{selectedFrame.id}</span>). Deleting removes the full wall panel cleanly.
                  </div>
                ) : (
                <div className="space-y-1.5">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                    Structural Section &amp; Role Assignment
                  </span>
                  <div className="grid grid-cols-3 gap-1">
                    {(['Beam', 'Column', 'Brace'] as const).map((fType) => (
                      <button
                        key={fType}
                        type="button"
                        onClick={() => onUpdateFrame({ ...selectedFrame, type: fType })}
                        className={`py-1 text-[10px] font-bold rounded-sm border cursor-pointer ${
                          selectedFrame.type === fType
                            ? 'bg-[#004A99] text-white border-[#004A99]'
                            : 'bg-[#F8FAFC] text-slate-600 border-[#C5C5C5] hover:bg-slate-100'
                        }`}
                      >
                        {fType}
                      </button>
                    ))}
                  </div>
                  <select
                    id="prop-frame-section"
                    value={selectedFrame.sectionId}
                    onChange={(e) => handleFrameSectionChange(e.target.value)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1.5 text-xs text-slate-800 font-semibold"
                  >
                    {sections.map((sect) => {
                      const mat = materials.find((m) => m.id === sect.materialId);
                      return (
                        <option key={sect.id} value={sect.id}>
                          {sect.name} ({sect.shape} - {mat?.name})
                        </option>
                      );
                    })}
                  </select>
                </div>
                )}

                {/* ETABS End Moment Releases & Local Axis Orientation (hidden on SW_ shear-wall equivalent struts) */}
                {!selectedFrame.id.startsWith('SW_') && (
                <div className="space-y-1.5 pt-1 border-t border-[#EAEAEA]">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                      End Releases &amp; Local Axis
                    </span>
                    <div className="flex gap-1">
                      <button
                        type="button"
                        onClick={() => onUpdateFrame({ ...selectedFrame, releases: { m3I: true, m3J: true, m2I: true, m2J: true } })}
                        className="px-1.5 py-0.5 text-[9px] bg-emerald-50 text-emerald-700 border border-emerald-200 rounded font-bold cursor-pointer hover:bg-emerald-100"
                      >
                        Pin-Pin
                      </button>
                      <button
                        type="button"
                        onClick={() => onUpdateFrame({ ...selectedFrame, releases: {} })}
                        className="px-1.5 py-0.5 text-[9px] bg-slate-100 text-slate-700 border border-slate-300 rounded font-bold cursor-pointer hover:bg-slate-200"
                      >
                        Fixed
                      </button>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-1 text-[10px] bg-[#F9F9F9] p-1.5 rounded border border-[#D1D1D1]">
                    {(
                      [
                        ['m3I', 'Release M3 Start (I)'],
                        ['m3J', 'Release M3 End (J)'],
                        ['m2I', 'Release M2 Start (I)'],
                        ['m2J', 'Release M2 End (J)'],
                        ['torsionI', 'Release Torsion (I)'],
                        ['torsionJ', 'Release Torsion (J)'],
                      ] as const
                    ).map(([key, label]) => (
                      <label key={key} className="flex items-center gap-1 cursor-pointer text-slate-700">
                        <input
                          type="checkbox"
                          checked={Boolean(selectedFrame.releases?.[key])}
                          onChange={(e) =>
                            onUpdateFrame({
                              ...selectedFrame,
                              releases: { ...(selectedFrame.releases || {}), [key]: e.target.checked },
                            })
                          }
                        />
                        <span>{label}</span>
                      </label>
                    ))}
                  </div>
                  <div className="flex items-center justify-between gap-2 text-[10px]">
                    <span className="text-slate-600 font-semibold">Roll Angle (β°):</span>
                    <div className="flex items-center gap-1">
                      {[0, 90].map((deg) => (
                        <button
                          key={deg}
                          type="button"
                          onClick={() => onUpdateFrame({ ...selectedFrame, rollAngleDeg: deg })}
                          className={`px-1.5 py-0.5 rounded border text-[9px] font-bold cursor-pointer ${(selectedFrame.rollAngleDeg || 0) === deg ? 'bg-[#004A99] text-white border-[#004A99]' : 'bg-white text-slate-600 border-slate-300'}`}
                        >
                          {deg}°
                        </button>
                      ))}
                      <input
                        type="number"
                        step="15"
                        value={selectedFrame.rollAngleDeg || 0}
                        onChange={(e) => onUpdateFrame({ ...selectedFrame, rollAngleDeg: parseFloat(e.target.value) || 0 })}
                        className="w-12 bg-white border border-[#C5C5C5] rounded px-1 py-0.5 text-right font-mono text-[10px]"
                      />
                    </div>
                  </div>
                </div>
                )}

                {/* Design Overwrites (IS 800 Steel / IS 456 Concrete Effective Length & Sway/Braced) */}
                {(() => {
                  const sec = sections.find((s) => s.id === selectedFrame.sectionId);
                  const mat = sec ? materials.find((m) => m.id === sec.materialId) : undefined;
                  const ov = selectedFrame.steelOverrides || {};
                  const fDesign = results.isAnalyzed ? results.frameForces[selectedFrame.id]?.design : undefined;
                  if (mat?.type === 'Concrete') {
                    const rcOv = selectedFrame.rcOverrides || {};
                    return (
                      <div className="space-y-1.5 pt-1 border-t border-[#EAEAEA]">
                        <span className="text-[10px] font-bold text-indigo-800 uppercase tracking-wider block">
                          IS 456 / SP 34 Concrete Design Overwrites
                        </span>
                        <div className="grid grid-cols-2 gap-1.5 bg-indigo-50/50 border border-indigo-200 rounded p-2 text-[10px]">
                          <div>
                            <label className="text-[9px] text-slate-600 block">Eff. Len Ky (0=Auto)</label>
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              value={ov.ky ?? 0}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  steelOverrides: { ...ov, ky: parseFloat(e.target.value) || 0 },
                                })
                              }
                              className="w-full bg-white border border-indigo-200 rounded px-1 py-0.5 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] text-slate-600 block">Eff. Len Kz (0=Auto)</label>
                            <input
                              type="number"
                              step="0.05"
                              min="0"
                              value={ov.kz ?? 0}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  steelOverrides: { ...ov, kz: parseFloat(e.target.value) || 0 },
                                })
                              }
                              className="w-full bg-white border border-indigo-200 rounded px-1 py-0.5 font-mono"
                            />
                          </div>
                          <div>
                            <label className="text-[9px] text-slate-600 block">Main Bar (mm, SP 34)</label>
                            <select
                              value={rcOv.mainBarDia ?? ''}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  rcOverrides: {
                                    ...rcOv,
                                    mainBarDia: e.target.value ? Number(e.target.value) : undefined,
                                  },
                                })
                              }
                              className="w-full bg-white border border-indigo-200 rounded px-1 py-0.5 font-mono text-[9px]"
                            >
                              <option value="">Auto/Global</option>
                              {[12, 16, 20, 25, 28, 32, 36, 40].map((d) => (
                                <option key={d} value={d}>T{d}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[9px] text-slate-600 block">Tie / Stirrup (SP 34)</label>
                            <select
                              value={rcOv.stirrupDia ?? ''}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  rcOverrides: {
                                    ...rcOv,
                                    stirrupDia: e.target.value ? Number(e.target.value) : undefined,
                                  },
                                })
                              }
                              className="w-full bg-white border border-indigo-200 rounded px-1 py-0.5 font-mono text-[9px]"
                            >
                              <option value="">Auto/Global</option>
                              {[8, 10, 12, 16].map((d) => (
                                <option key={d} value={d}>T{d}</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[9px] text-slate-600 block">Stirrup Legs</label>
                            <select
                              value={rcOv.stirrupLegs ?? ''}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  rcOverrides: {
                                    ...rcOv,
                                    stirrupLegs: e.target.value ? Number(e.target.value) : undefined,
                                  },
                                })
                              }
                              className="w-full bg-white border border-indigo-200 rounded px-1 py-0.5 font-mono text-[9px]"
                            >
                              <option value="">Auto/Global</option>
                              {[2, 4, 6, 8].map((l) => (
                                <option key={l} value={l}>{l}L</option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="text-[9px] text-slate-600 block">Max Steel % (Code)</label>
                            <input
                              type="number"
                              step="0.5"
                              min="0.8"
                              max="6.0"
                              placeholder="Auto"
                              value={rcOv.maxSteelPct ?? ''}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  rcOverrides: {
                                    ...rcOv,
                                    maxSteelPct: e.target.value ? parseFloat(e.target.value) : undefined,
                                  },
                                })
                              }
                              className="w-full bg-white border border-indigo-200 rounded px-1 py-0.5 font-mono"
                            />
                          </div>
                          <div className="col-span-2 flex items-center justify-between pt-0.5">
                            <span className="text-[9px] text-slate-600">Frame Sway Classification:</span>
                            <select
                              value={ov.isSwayFrame === undefined ? 'auto' : ov.isSwayFrame ? 'sway' : 'braced'}
                              onChange={(e) =>
                                onUpdateFrame({
                                  ...selectedFrame,
                                  steelOverrides: {
                                    ...ov,
                                    isSwayFrame: e.target.value === 'auto' ? undefined : e.target.value === 'sway',
                                  },
                                })
                              }
                              className="bg-white border border-indigo-200 rounded px-1 py-0.5 text-[9px]"
                            >
                              <option value="auto">Auto (DSM)</option>
                              <option value="braced">Braced (Non-Sway)</option>
                              <option value="sway">Unbraced (Sway)</option>
                            </select>
                          </div>
                          {selectedFrame.type === 'Column' && (
                            <label className="col-span-2 flex items-center gap-1.5 text-[9px] text-slate-700 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={Boolean(rcOv.useCouplersIS16172)}
                                onChange={(e) =>
                                  onUpdateFrame({
                                    ...selectedFrame,
                                    rcOverrides: {
                                      ...rcOv,
                                      useCouplersIS16172: e.target.checked,
                                      maxSteelPct: e.target.checked ? 6.0 : undefined,
                                    },
                                  })
                                }
                              />
                              <span>Allow 4–6% steel w/ couplers (IS 16172 / Amd. 5)</span>
                            </label>
                          )}
                        </div>
                        {fDesign && fDesign.isConcrete && (
                          <div className={`p-2 rounded border text-[9.5px] space-y-0.5 ${fDesign.status === 'Pass' ? 'bg-emerald-50/70 border-emerald-300' : 'bg-rose-50/80 border-rose-300'}`}>
                            <div className="flex justify-between font-bold">
                              <span className={fDesign.status === 'Pass' ? 'text-emerald-800' : 'text-rose-800'}>
                                IS 456 U.C. = {(fDesign.ratio * 100).toFixed(1)}% ({fDesign.status})
                              </span>
                              <span className="text-slate-600">{fDesign.governingForce}</span>
                            </div>
                            <div className="text-[9px] text-slate-700 font-mono">
                              pt={fDesign.ptProvided?.toFixed(2) ?? fDesign.ptRequired?.toFixed(2) ?? '-'}% · {fDesign.mainBarsText || '-'}
                            </div>
                            <div className="text-[9px] text-slate-600 font-mono">
                              {fDesign.shearStirrupsText || '-'} · Kz={fDesign.effectiveLengthFactorZ?.toFixed(2) ?? '-'}, Ky={fDesign.effectiveLengthFactorY?.toFixed(2) ?? '-'}
                              {fDesign.clearLengthM ? `, lu=${fDesign.clearLengthM.toFixed(2)}m` : ''}
                            </div>
                            {fDesign.codeReferences && (
                              <div className="text-[8.5px] text-indigo-700">Codes: {fDesign.codeReferences}</div>
                            )}
                            {fDesign.status === 'Fail' && fDesign.remedyNote && (
                              <div className="mt-1 p-1.5 rounded bg-amber-50 border border-amber-300 text-[8.5px] text-amber-900 font-medium">
                                Solution: {fDesign.remedyNote}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  }
                  return (
                    <div className="space-y-1.5 pt-1 border-t border-[#EAEAEA]">
                      <span className="text-[10px] font-bold text-sky-800 uppercase tracking-wider block">
                        IS 800 Steel Design Overwrites
                      </span>
                      <div className="grid grid-cols-2 gap-1.5 bg-sky-50/50 border border-sky-200 rounded p-2 text-[10px]">
                        <div>
                          <label className="text-[9px] text-slate-600 block">Eff. Len Ky (0=Auto)</label>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            value={ov.ky ?? 0}
                            onChange={(e) =>
                              onUpdateFrame({
                                ...selectedFrame,
                                steelOverrides: { ...ov, ky: parseFloat(e.target.value) || 0 },
                              })
                            }
                            className="w-full bg-white border border-sky-200 rounded px-1 py-0.5 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-600 block">Eff. Len Kz (0=Auto)</label>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            value={ov.kz ?? 0}
                            onChange={(e) =>
                              onUpdateFrame({
                                ...selectedFrame,
                                steelOverrides: { ...ov, kz: parseFloat(e.target.value) || 0 },
                              })
                            }
                            className="w-full bg-white border border-sky-200 rounded px-1 py-0.5 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-600 block">Unbraced L_LT/L (0=Braced)</label>
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="2"
                            placeholder="Auto"
                            value={ov.unbracedLengthRatioLTB ?? ''}
                            onChange={(e) =>
                              onUpdateFrame({
                                ...selectedFrame,
                                steelOverrides: {
                                  ...ov,
                                  unbracedLengthRatioLTB: e.target.value === '' ? undefined : Math.max(0, parseFloat(e.target.value) || 0),
                                },
                              })
                            }
                            className="w-full bg-white border border-sky-200 rounded px-1 py-0.5 font-mono"
                          />
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-600 block">Net Area Factor An/Ag</label>
                          <input
                            type="number"
                            step="0.05"
                            min="0.5"
                            max="1.0"
                            value={ov.netAreaFactor ?? 0.9}
                            onChange={(e) =>
                              onUpdateFrame({
                                ...selectedFrame,
                                steelOverrides: { ...ov, netAreaFactor: Math.min(1, Math.max(0.5, parseFloat(e.target.value) || 0.9)) },
                              })
                            }
                            className="w-full bg-white border border-sky-200 rounded px-1 py-0.5 font-mono"
                          />
                        </div>
                      </div>

                      {fDesign && !fDesign.isConcrete && fDesign.steelDetail && (
                        <div className={`p-2 rounded border text-[9.5px] space-y-1 ${fDesign.status === 'Pass' ? 'bg-emerald-50/70 border-emerald-300' : 'bg-rose-50/80 border-rose-300'}`}>
                          <div className="flex justify-between font-bold">
                            <span className={fDesign.status === 'Pass' ? 'text-emerald-800' : 'text-rose-800'}>
                              IS 800 U.C. = {(fDesign.ratio * 100).toFixed(1)}% ({fDesign.status})
                            </span>
                            <span className="text-slate-600">{fDesign.governingForce}</span>
                          </div>
                          <div className="text-slate-700 font-mono text-[9px]">
                            {fDesign.steelDetail.sectionClass} · Curve {fDesign.steelDetail.bucklingClassZ}/{fDesign.steelDetail.bucklingClassY}
                          </div>
                          <div className="grid grid-cols-2 gap-x-2 text-[9px] font-mono text-slate-600">
                            <span>Pd: {fDesign.steelDetail.pdCompKN.toFixed(0)} kN</span>
                            <span>Td: {fDesign.steelDetail.pdTensKN.toFixed(0)} kN</span>
                            <span>Mdz(LTB): {fDesign.steelDetail.mdzLTB_KNm.toFixed(1)} kNm</span>
                            <span>VdY: {fDesign.steelDetail.vdY_KN.toFixed(1)} kN</span>
                            <span>KL/r max: {fDesign.steelDetail.klrMax.toFixed(1)}</span>
                            <span>Defl: {fDesign.steelDetail.maxDeflMm.toFixed(1)}mm</span>
                          </div>
                          {fDesign.steelDetail.recommendedSectionName && onOptimizeSteel && (
                            <button
                              type="button"
                              onClick={onOptimizeSteel}
                              className="w-full mt-1 py-1 bg-[#004A99] hover:bg-[#003366] text-white font-bold rounded text-[9px] cursor-pointer"
                            >
                              Auto-Size Steel Sections (Rec: {fDesign.steelDetail.recommendedSectionName})
                            </button>
                          )}
                          {fDesign.codeReferences && (
                            <div className="text-[8.5px] text-sky-700">Codes: {fDesign.codeReferences}</div>
                          )}
                          {fDesign.status === 'Fail' && fDesign.remedyNote && (
                            <div className="mt-1 p-1.5 rounded bg-amber-50 border border-amber-300 text-[8.5px] text-amber-900 font-medium">
                              Solution: {fDesign.remedyNote}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Element loads list */}
                <div className="space-y-1.5 pt-1">
                  <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                    Applied Frame Forces
                  </span>
                  {selectedFrame.loads.length === 0 ? (
                    <div className="text-[10px] text-slate-400 italic">
                      No direct member loads assigned.
                    </div>
                  ) : (
                    <div className="space-y-1.5 max-h-36 overflow-y-auto pr-1">
                      {selectedFrame.loads.map((l) => {
                        const lc = loadCases.find((c) => c.id === l.loadCaseId);
                        return (
                          <div
                            key={l.id}
                            className="bg-[#F9F9F9] border border-[#D1D1D1] rounded-sm p-2 flex flex-col gap-1 text-xs text-slate-600 font-mono"
                          >
                            <div className="flex justify-between items-center">
                              <div className="text-[9px] uppercase font-bold text-[#004A99]">
                                Case: {lc?.name || l.loadCaseId}
                              </div>
                              <button
                                type="button"
                                onClick={() => handleDeleteFrameLoad(l.id)}
                                className="text-rose-600 hover:text-rose-800 p-0.5 cursor-pointer"
                                title="Delete load"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                            <div className="flex justify-between items-center text-[10px] text-slate-700">
                              <span>Type: <strong>{l.type}</strong></span>
                              <span>Val: <strong className="text-pink-600">{l.value} {l.type === 'UDL' ? 'kN/m' : 'kN'}</strong></span>
                            </div>
                            <div className="text-[9px] text-slate-400">
                              Dir: {l.direction} {l.type === 'Point' ? `| At offset: ${l.offset}` : ''}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Sidebar Add Frame Load Form */}
                  <form onSubmit={handleAddFrameLoad} className="bg-[#F3FAF5] border border-[#BDDFCA] rounded p-2.5 mt-2 space-y-2">
                    <span className="text-[10px] font-bold text-emerald-800 uppercase block pb-0.5">
                      Add / Update Frame Load
                    </span>
                    <div className="space-y-1.5">
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">Load Case</label>
                          <select
                            value={sidebarFrameCaseId}
                            onChange={(e) => setSidebarFrameCaseId(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-medium"
                          >
                            {loadCases.map((lc) => (
                              <option key={lc.id} value={lc.id}>
                                {lc.name} ({lc.type})
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">Load Type</label>
                          <select
                            value={sidebarFrameLoadType}
                            onChange={(e: any) => setSidebarFrameLoadType(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-medium"
                          >
                            <option value="UDL">Distributed (UDL)</option>
                            <option value="Point">Point Load</option>
                          </select>
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">Direction</label>
                          <select
                            value={sidebarFrameLoadDir}
                            onChange={(e: any) => setSidebarFrameLoadDir(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-medium"
                          >
                            <option value="GlobalY">Gravity (-Y)</option>
                            <option value="LocalY">Perpendicular (Local Y)</option>
                            <option value="GlobalX">Wind (+X)</option>
                            <option value="GlobalZ">Lateral (+Z)</option>
                            <option value="LocalZ">Out-of-Plane (Local Z)</option>
                          </select>
                        </div>
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">
                            {sidebarFrameLoadType === 'UDL' ? 'Value (kN/m)' : 'Value (kN)'}
                          </label>
                          <input
                            type="number"
                            step="any"
                            value={sidebarFrameLoadVal}
                            onChange={(e) => setSidebarFrameLoadVal(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                          />
                        </div>
                      </div>

                      {sidebarFrameLoadType === 'Point' && (
                        <div>
                          <label className="text-[9px] text-slate-500 block mb-0.5">
                            Relative Offset [0-1]
                          </label>
                          <input
                            type="number"
                            step="0.05"
                            min="0"
                            max="1"
                            value={sidebarFrameLoadOffset}
                            onChange={(e) => setSidebarFrameLoadOffset(e.target.value)}
                            className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                          />
                        </div>
                      )}

                      <button
                        type="submit"
                        className="w-full py-1.5 px-2 bg-emerald-700 hover:bg-emerald-800 text-white text-[11px] font-bold rounded-sm transition flex items-center justify-center gap-1 cursor-pointer mt-1"
                      >
                        <Plus className="w-3 h-3" /> Assign Load
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 2: SECTIONS & SHAPES MANAGER */}
        {activeTab === 'sections' && (
          <div id="sections-tab-panel" className="space-y-4">
            {/* Active sections list */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                Defined Section Properties
              </span>
              <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
                {sections.map((sect) => {
                  const mat = materials.find((m) => m.id === sect.materialId);
                  return (
                    <div
                      key={sect.id}
                      className="bg-[#F9F9F9] border border-[#D1D1D1] rounded-sm p-2 flex items-center justify-between text-xs"
                    >
                      <div>
                        <div className="font-bold text-slate-800">{sect.name}</div>
                        <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                          Shape: {sect.shape} | mat: {mat?.name}
                        </div>
                        <div className="text-[10px] text-slate-500 font-mono">
                          Dims: {sect.width}m x {sect.depth}m
                        </div>
                      </div>
                      {sections.length > 1 && (
                        <button
                          id={`delete-section-btn-${sect.id}`}
                          onClick={() => onDeleteSection(sect.id)}
                          className="text-slate-400 hover:text-rose-600 p-1 rounded hover:bg-slate-200 cursor-pointer transition-colors"
                          title="Delete Section Property"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ETABS / Indian Standard Steel Catalog Importer */}
            <div className="bg-sky-50/60 border border-sky-200 rounded p-2.5 space-y-2">
              <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-sky-200 pb-0.5">
                Standard Steel Catalog Import (IS 808 / Tata / JSPL)
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={catalogFilterSource}
                  onChange={(e: any) => {
                    const src = e.target.value;
                    setCatalogFilterSource(src);
                    const filtered = src === 'ALL' ? STEEL_CATALOG : STEEL_CATALOG.filter((c) => c.catalogSource === src);
                    if (filtered[0]) setSelectedCatalogEntryName(filtered[0].designation);
                  }}
                  className="bg-white border border-sky-300 rounded px-1.5 py-1 text-[10px] font-semibold"
                >
                  <option value="ALL">All Indian Catalogs</option>
                  <option value="IS 808">IS 808 (ISMB / ISHB / ISLB / ISMC / ISA)</option>
                  <option value="Tata Steel">Tata Structura (SHS / RHS / CHS)</option>
                  <option value="Jindal Steel">Jindal Steel JSPL (NPB / WPB)</option>
                </select>
                <select
                  value={newSectMatId || materials.find((m) => m.type === 'Steel')?.id || materials[0]?.id || ''}
                  onChange={(e) => setNewSectMatId(e.target.value)}
                  className="bg-white border border-sky-300 rounded px-1.5 py-1 text-[10px]"
                >
                  {(materials.some((m) => m.type === 'Steel') ? materials.filter((m) => m.type === 'Steel') : materials).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name} ({m.f_yield_or_c}MPa)
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex gap-1.5">
                <select
                  value={selectedCatalogEntryName}
                  onChange={(e) => setSelectedCatalogEntryName(e.target.value)}
                  className="flex-1 bg-white border border-sky-300 rounded px-1.5 py-1 text-[10px] font-mono font-bold text-slate-800"
                >
                  {(catalogFilterSource === 'ALL' ? STEEL_CATALOG : STEEL_CATALOG.filter((c) => c.catalogSource === catalogFilterSource)).map((entry) => (
                    <option key={entry.designation} value={entry.designation}>
                      {entry.designation} ({entry.massKgPerM} kg/m · {entry.shape})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => {
                    const entry = STEEL_CATALOG.find((c) => c.designation === selectedCatalogEntryName);
                    const steelMat = materials.find((m) => m.id === newSectMatId && m.type === 'Steel')
                      || materials.find((m) => m.type === 'Steel')
                      || materials[0];
                    if (entry && steelMat) {
                      const existing = sections.find(
                        (s) =>
                          (s.name === entry.designation || s.name === `${entry.designation} (${entry.catalogSource})`) &&
                          s.materialId === steelMat.id
                      );
                      if (!existing) {
                        onAddSection(catalogEntryToSection(entry, steelMat.id, `S_CAT_${Date.now().toString(36).slice(-4)}_${sections.length + 1}`));
                      }
                    }
                  }}
                  className="px-2.5 py-1 bg-[#004A99] hover:bg-[#003366] text-white text-[10px] font-bold rounded cursor-pointer whitespace-nowrap"
                >
                  + Import
                </button>
              </div>
            </div>

            {/* Create new Section form */}
            <form id="create-section-form" onSubmit={handleCreateSection} className="space-y-3 pt-3 border-t border-[#D1D1D1]">
              <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                Define Custom Property
              </span>

              <div>
                <label className="text-[10px] text-slate-500 block mb-0.5">Section Name</label>
                <input
                  id="sect-form-name"
                  type="text"
                  value={newSectName}
                  onChange={(e) => setNewSectName(e.target.value)}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-medium"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-500 block mb-0.5">Shape Profile</label>
                  <select
                    id="sect-form-shape"
                    value={newSectShape}
                    onChange={(e: any) => {
                      const shape = e.target.value as SectionShape;
                      setNewSectShape(shape);
                      const concreteMat = materials.find((m) => m.type === 'Concrete');
                      const steelMat = materials.find((m) => m.type === 'Steel');
                      if (shape === 'Circular' || shape === 'Rectangular') {
                        if (concreteMat) setNewSectMatId(concreteMat.id);
                      } else if (steelMat) {
                        setNewSectMatId(steelMat.id);
                      }
                      if (shape === 'I-Shape') {
                        setNewSectName('ISMB 250 Steel');
                        setNewSectWidth('0.125');
                        setNewSectDepth('0.250');
                        setNewSectTw('0.0069');
                        setNewSectTf('0.0125');
                      } else if (shape === 'Channel') {
                        setNewSectName('ISMC 200 Channel');
                        setNewSectWidth('0.075');
                        setNewSectDepth('0.200');
                        setNewSectTw('0.0062');
                        setNewSectTf('0.0114');
                      } else if (shape === 'Angle') {
                        setNewSectName('ISA 75x75x8 Angle');
                        setNewSectWidth('0.075');
                        setNewSectDepth('0.075');
                        setNewSectWallT('0.008');
                      } else if (shape === 'HollowRect') {
                        setNewSectName('SHS 150x150x6.0');
                        setNewSectWidth('0.150');
                        setNewSectDepth('0.150');
                        setNewSectWallT('0.006');
                      } else if (shape === 'HollowCirc') {
                        setNewSectName('CHS 165.1x5.4');
                        setNewSectWidth('0.1651');
                        setNewSectDepth('0.1651');
                        setNewSectWallT('0.0054');
                      } else if (shape === 'Circular') {
                        setNewSectName('Circular Column 300 (IS 456)');
                        setNewSectWidth('0.30');
                        setNewSectDepth('0.30');
                      } else {
                        setNewSectName('Concrete Beam 300x500 (IS 456)');
                        setNewSectWidth('0.30');
                        setNewSectDepth('0.50');
                      }
                    }}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value="Rectangular">Rectangular (Concrete/Solid)</option>
                    <option value="Circular">Circular Solid</option>
                    <option value="I-Shape">I-Shape (ISMB/ISHB/NPB)</option>
                    <option value="Channel">Channel (ISMC)</option>
                    <option value="Angle">Equal/Unequal Angle (ISA)</option>
                    <option value="HollowRect">Box / Tube (SHS / RHS)</option>
                    <option value="HollowCirc">Pipe / Circular Tube (CHS)</option>
                  </select>
                </div>
                <div>
                  <label className="text-[10px] text-slate-500 block mb-0.5">Material</label>
                  <select
                    id="sect-form-material"
                    value={newSectMatId}
                    onChange={(e) => setNewSectMatId(e.target.value)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    {materials.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name} ({m.type})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="text-[10px] text-slate-500 block mb-0.5">Width / Flange b (m)</label>
                  <input
                    id="sect-form-width"
                    type="number"
                    step="0.01"
                    value={newSectWidth}
                    onChange={(e) => setNewSectWidth(e.target.value)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[10px] text-slate-500 block mb-0.5">Depth / Diameter h (m)</label>
                  <input
                    id="sect-form-depth"
                    type="number"
                    step="0.01"
                    value={newSectDepth}
                    onChange={(e) => setNewSectDepth(e.target.value)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                  />
                </div>
              </div>

              {(newSectShape === 'I-Shape' || newSectShape === 'Channel') && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">Web tw (m)</label>
                    <input
                      id="sect-form-tw"
                      type="number"
                      step="0.001"
                      value={newSectTw}
                      onChange={(e) => setNewSectTw(e.target.value)}
                      className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs font-mono text-slate-800"
                    />
                  </div>
                  <div>
                    <label className="text-[10px] text-slate-500 block mb-0.5">Flange tf (m)</label>
                    <input
                      id="sect-form-tf"
                      type="number"
                      step="0.001"
                      value={newSectTf}
                      onChange={(e) => setNewSectTf(e.target.value)}
                      className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs font-mono text-slate-800"
                    />
                  </div>
                </div>
              )}

              {(newSectShape === 'HollowRect' || newSectShape === 'HollowCirc' || newSectShape === 'Angle') && (
                <div>
                  <label className="text-[10px] text-slate-500 block mb-0.5">Wall / Leg Thickness t (m)</label>
                  <input
                    id="sect-form-wall-t"
                    type="number"
                    step="0.001"
                    value={newSectWallT}
                    onChange={(e) => setNewSectWallT(e.target.value)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs font-mono text-slate-800"
                  />
                </div>
              )}

              <button
                id="btn-submit-section"
                type="submit"
                className="w-full bg-[#004A99] hover:bg-[#003B7A] text-white font-bold rounded-sm py-1.5 text-xs flex items-center justify-center gap-1 cursor-pointer transition-colors shadow-sm"
              >
                <Plus className="w-4 h-4" /> Add Section Assignment
              </button>
            </form>
          </div>
        )}

        {/* TAB 3: LOAD CASES & COMBINATIONS */}
        {activeTab === 'combos' && (
          <div id="loads-tab-panel" className="space-y-4">
            {/* Active Load Case select */}
            <div className="space-y-1.5">
              <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                Active Draw Load Case
              </span>
              <select
                id="active-load-case-select"
                value={activeLoadCaseId}
                onChange={(e) => setActiveLoadCaseId(e.target.value)}
                className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1.5 text-xs text-slate-800 font-semibold"
              >
                {loadCases.map((lc) => (
                  <option key={lc.id} value={lc.id}>
                    {lc.name} ({lc.type})
                  </option>
                ))}
              </select>
              <p className="text-[10px] text-slate-500 leading-normal italic mt-0.5">
                New joint/member loads you draw will belong to this active case.
              </p>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newLcName.trim()) return;
                  const newId = `LC_${Date.now().toString(36).slice(-4)}`;
                  onAddLoadCase({
                    id: newId,
                    name: newLcName.trim().toUpperCase(),
                    type: newLcType,
                    selfWeightMultiplier: 0,
                  });
                  setActiveLoadCaseId(newId);
                  setNewLcName('');
                }}
                className="flex gap-1 pt-1"
              >
                <input
                  type="text"
                  placeholder="Case Name (e.g. WLZ)"
                  value={newLcName}
                  onChange={(e) => setNewLcName(e.target.value)}
                  className="flex-1 bg-white border border-[#C5C5C5] rounded-sm px-1.5 py-0.5 text-[10px]"
                />
                <select
                  value={newLcType}
                  onChange={(e: any) => setNewLcType(e.target.value)}
                  className="bg-white border border-[#C5C5C5] rounded-sm px-1 py-0.5 text-[10px]"
                >
                  <option value="Dead">Dead</option>
                  <option value="Live">Live</option>
                  <option value="Wind">Wind</option>
                  <option value="Quake">Quake</option>
                </select>
                <button
                  type="submit"
                  className="px-2 py-0.5 bg-[#004A99] text-white text-[10px] font-bold rounded-sm cursor-pointer hover:bg-[#003366]"
                >
                  +Case
                </button>
              </form>
            </div>

            {/* Load Combinations manager */}
            <div className="space-y-1.5 pt-2 border-t border-[#D1D1D1]">
              <div className="flex items-center justify-between border-b border-[#EAEAEA] pb-0.5">
                <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                  Active Analysis Combination
                </span>
                {onAutoGenerateCombos && (
                  <button
                    type="button"
                    onClick={onAutoGenerateCombos}
                    className="text-[9px] px-1.5 py-0.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold rounded cursor-pointer"
                  >
                    Auto IS Combos
                  </button>
                )}
              </div>
              <select
                id="active-combo-select"
                value={activeComboId}
                onChange={(e) => {
                  if (onSelectCaseOrCombo) onSelectCaseOrCombo(e.target.value);
                  else setActiveComboId(e.target.value);
                }}
                className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1.5 text-xs text-slate-800 font-bold"
              >
                {combinations.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Scale Factors detail editing */}
            <div className="space-y-1.5 pt-2">
              <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
                Combination Scale Factors
              </span>
              <div className="space-y-2">
                {combinations.map((combo) => (
                  <div
                    key={combo.id}
                    className="bg-[#F9F9F9] p-2.5 rounded border border-[#D1D1D1] text-xs text-slate-800"
                  >
                    <div className="font-bold text-[#004A99] mb-2">{combo.name}</div>
                    <div className="space-y-1.5">
                      {loadCases.map((lc) => (
                        <div key={lc.id} className="flex items-center justify-between">
                          <span className="text-[11px] text-slate-500">{lc.name} ({lc.type}):</span>
                          <input
                            id={`factor-input-${combo.id}-${lc.id}`}
                            type="number"
                            step="0.1"
                            value={combo.factors[lc.id] !== undefined ? combo.factors[lc.id] : 0}
                            onChange={(e) =>
                              handleComboFactorChange(combo.id, lc.id, parseFloat(e.target.value) || 0)
                            }
                            className="w-16 bg-white border border-[#C5C5C5] rounded-sm px-1 py-0.5 text-right font-mono text-xs text-slate-800"
                          />
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: GRIDS GRIDSPACING */}
        {activeTab === 'grids' && (
          <div id="grids-tab-panel" className="space-y-3">
            <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider block border-b border-[#EAEAEA] pb-0.5">
              CAD Snap Grid Layout
            </span>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-600 block">X Grid Spacing (meters)</label>
              <div className="flex gap-2">
                <input
                  id="grid-x-spacing"
                  type="number"
                  step="1"
                  value={gridSettings.xSpacing}
                  onChange={(e) => handleGridChange('xSpacing', parseFloat(e.target.value) || 0.5)}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                />
                <span className="flex items-center text-xs text-slate-500">meters</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-600 block">Number of X Lines</label>
              <input
                id="grid-x-lines"
                type="number"
                value={gridSettings.xLines}
                onChange={(e) => handleGridChange('xLines', parseInt(e.target.value) || 2)}
                className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
              />
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[#D1D1D1]">
              <label className="text-xs font-semibold text-slate-600 block">Y Grid Spacing (meters)</label>
              <div className="flex gap-2">
                <input
                  id="grid-y-spacing"
                  type="number"
                  step="1"
                  value={gridSettings.ySpacing}
                  onChange={(e) => handleGridChange('ySpacing', parseFloat(e.target.value) || 0.5)}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                />
                <span className="flex items-center text-xs text-slate-500">meters</span>
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-semibold text-slate-600 block">Number of Y Lines (Storeys)</label>
              <input
                id="grid-y-lines"
                type="number"
                value={gridSettings.yLines}
                onChange={(e) => handleGridChange('yLines', parseInt(e.target.value) || 2)}
                className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
              />
            </div>

            <div className="space-y-1.5 pt-2 border-t border-[#D1D1D1]">
              <label className="text-xs font-semibold text-slate-600 block">Z Grid Spacing &amp; Lines (Depth)</label>
              <div className="grid grid-cols-2 gap-2">
                <input
                  type="number"
                  step="1"
                  value={gridSettings.zSpacing ?? gridSettings.xSpacing}
                  onChange={(e) =>
                    setGridSettings({
                      ...gridSettings,
                      customZCoords: undefined,
                      zSpacing: Math.max(0.5, parseFloat(e.target.value) || 0.5),
                    })
                  }
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                />
                <input
                  type="number"
                  value={gridSettings.zLines ?? gridSettings.xLines}
                  onChange={(e) =>
                    setGridSettings({
                      ...gridSettings,
                      customZCoords: undefined,
                      zLines: Math.max(2, parseInt(e.target.value) || 2),
                    })
                  }
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                />
              </div>
            </div>

            <div className="pt-2 border-t border-[#D1D1D1]">
              <label className="flex items-start gap-2 cursor-pointer bg-indigo-50/70 border border-indigo-200 rounded p-2">
                <input
                  type="checkbox"
                  checked={Boolean(gridSettings.rigidDiaphragm)}
                  onChange={(e) => setGridSettings({ ...gridSettings, rigidDiaphragm: e.target.checked })}
                  className="mt-0.5"
                />
                <span className="text-[10px] leading-tight text-slate-700">
                  <strong className="text-indigo-900 block">Rigid Floor Diaphragm (ETABS)</strong>
                  Constrains floor joints at each story level to translate/rotate rigidly in X-Z plane during lateral loads.
                </span>
              </label>
            </div>
            
            <p className="text-[10px] text-slate-500 leading-normal italic pt-2">
              Modifying spacing will dynamically update the snapping grid on the CAD canvas immediately.
            </p>
          </div>
        )}

        {/* TAB 5: ENGINEERING DESIGN CALCULATORS */}
        {activeTab === 'calcs' && (
          <div id="calcs-tab-panel" className="space-y-4 pb-8">
            {/* IS 456 RC Structure Design Specifications */}
            <div className="border border-indigo-200 rounded p-3 bg-indigo-50/50 space-y-2.5">
              <span className="text-[10px] font-bold text-indigo-700 uppercase tracking-wider block border-b border-indigo-100 pb-1 flex items-center justify-between">
                <span>IS 456 Design Specifications</span>
                <span className="bg-indigo-100 text-indigo-800 px-1 rounded text-[9px]">User Inputs</span>
              </span>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Concrete Grade</label>
                  <select
                    value={rcConcreteGrade}
                    onChange={(e) => setRcConcreteGrade(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value={20}>M20 (20 MPa)</option>
                    <option value={25}>M25 (25 MPa)</option>
                    <option value={30}>M30 (30 MPa)</option>
                    <option value={35}>M35 (35 MPa)</option>
                    <option value={40}>M40 (40 MPa)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Steel Rebar Grade</label>
                  <select
                    value={rcSteelGrade}
                    onChange={(e) => setRcSteelGrade(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value={250}>Fe 250 (Mild Steel)</option>
                    <option value={415}>Fe 415 (Deformed)</option>
                    <option value={500}>Fe 500 (TMT)</option>
                    <option value={550}>Fe 550 (High Strength)</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Clear Cover Beam (mm)</label>
                  <input
                    type="number"
                    value={rcClearCoverBeam}
                    onChange={(e) => setRcClearCoverBeam(Math.max(15, parseInt(e.target.value) || 25))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Clear Cover Column (mm)</label>
                  <input
                    type="number"
                    value={rcClearCoverColumn}
                    onChange={(e) => setRcClearCoverColumn(Math.max(20, parseInt(e.target.value) || 40))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Beam Bar Dia (mm)</label>
                  <select
                    value={rcMainBarDiaBeam}
                    onChange={(e) => setRcMainBarDiaBeam(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value={12}>12 mm</option>
                    <option value={16}>16 mm</option>
                    <option value={20}>20 mm</option>
                    <option value={25}>25 mm</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Column Bar Dia (mm)</label>
                  <select
                    value={rcMainBarDiaColumn}
                    onChange={(e) => setRcMainBarDiaColumn(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value={12}>12 mm</option>
                    <option value={16}>16 mm</option>
                    <option value={20}>20 mm</option>
                    <option value={25}>25 mm</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Stirrup Dia (mm)</label>
                  <select
                    value={rcStirrupDia}
                    onChange={(e) => setRcStirrupDia(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value={6}>6 mm</option>
                    <option value={8}>8 mm</option>
                    <option value={10}>10 mm</option>
                    <option value={12}>12 mm</option>
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[10px] font-semibold text-slate-600 block">Stirrup Legs</label>
                  <select
                    value={rcStirrupLegs}
                    onChange={(e) => setRcStirrupLegs(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                  >
                    <option value={2}>2 Legs</option>
                    <option value={4}>4 Legs</option>
                    <option value={6}>6 Legs</option>
                    <option value={8}>8 Legs</option>
                  </select>
                </div>
              </div>

              {setRcDuctileIS13920 && (
                <label className="flex items-start gap-2 p-2 rounded border border-indigo-200 bg-indigo-50/70 text-[10px] text-indigo-950 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rcDuctileIS13920}
                    onChange={(e) => setRcDuctileIS13920(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    <span className="font-bold">IS 13920:2016 Ductile Detailing</span> — enforces 135° confining zones (l₀ / 2d), tighter hoop spacing, and tension laps in design, BBS &amp; detailing.
                  </span>
                </label>
              )}
              <div className="pt-0.5 text-[9.5px] text-slate-500 italic">
                Specs apply live — click <span className="font-semibold text-indigo-700">run analysis</span> to recompute designs.
              </div>
            </div>


            {/* Masonry Wall Load Estimator */}
            <div className="border border-slate-200 rounded p-3 bg-slate-50 space-y-2">
              <span className="text-[10px] font-bold text-emerald-700 uppercase tracking-wider block border-b border-emerald-100 pb-1 flex items-center justify-between">
                <span>Wall Load UDL Calculator</span>
                <span className="bg-emerald-100 text-emerald-800 px-1 rounded text-[9px]">IS 875 Part 1</span>
              </span>
              
              <div className="space-y-1.5">
                <label className="text-[10px] font-semibold text-slate-600 block">Wall Thickness (mm)</label>
                <select
                  value={wallThickness}
                  onChange={(e) => setWallThickness(parseInt(e.target.value))}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                >
                  <option value={230}>230mm (9" Outer Main Wall)</option>
                  <option value={115}>115mm (4.5" Inner Partition)</option>
                  <option value={150}>150mm (6" Light AAC Wall)</option>
                  <option value={100}>100mm (4" Core Brick)</option>
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-semibold text-slate-600 block">Storey Ceiling Height (m)</label>
                <input
                  type="number"
                  step="0.1"
                  value={wallHeight}
                  onChange={(e) => setWallHeight(Math.max(0.1, parseFloat(e.target.value) || 3.0))}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                />
              </div>

              <div className="space-y-1.5">
                <label className="text-[10px] font-semibold text-slate-600 block">Masonry Density (kN/m³)</label>
                <select
                  value={masonryDensity}
                  onChange={(e) => setMasonryDensity(parseInt(e.target.value))}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                >
                  <option value={19}>19 kN/m³ (Red Clay/Fly Ash Brick)</option>
                  <option value={8}>8 kN/m³ (Lightweight AAC Blocks)</option>
                  <option value={22}>22 kN/m³ (Solid Concrete Blocks)</option>
                </select>
              </div>

              {(() => {
                const calculatedLoad = Number(
                  (
                    (wallThickness / 1000) * masonryDensity * wallHeight
                  ).toFixed(2)
                );
                return (
                  <>
                    <div className="p-2 bg-emerald-50 rounded border border-emerald-200 mt-2">
                      <div className="flex justify-between items-center">
                        <span className="text-[10px] text-slate-600 font-bold">Calculated Beam Load UDL:</span>
                        <span className="text-xs font-mono font-bold text-emerald-700">
                          {calculatedLoad} kN/m
                        </span>
                      </div>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => {
                          if (!selectedFrame || selectedFrame.type !== 'Beam') {
                            alert("Please select a Beam member on the canvas to apply a masonry wall UDL.");
                            return;
                          }
                          const deadCase = loadCases.find((lc) => lc.type === 'Dead' || lc.id === 'LC1');
                          const targetCaseId = deadCase ? deadCase.id : activeLoadCaseId;
                          const newLoad = {
                            id: `WallUDL_${Date.now()}`,
                            type: 'UDL' as const,
                            direction: 'GlobalY' as const,
                            value: calculatedLoad, // Downward load is positive in our solver for GlobalY
                            loadCaseId: targetCaseId,
                          };
                          onUpdateFrame({
                            ...selectedFrame,
                            loads: [
                              ...selectedFrame.loads.filter(
                                (l) => !(l.id.startsWith('WallUDL_') && l.loadCaseId === targetCaseId)
                              ),
                              newLoad,
                            ],
                          });
                          alert(`Applied downward wall UDL of ${calculatedLoad} kN/m (${targetCaseId}) to beam ${selectedFrame.id}.`);
                        }}
                        disabled={!selectedFrame || selectedFrame.type !== 'Beam'}
                        className={`flex-1 py-1.5 px-2 text-[10px] uppercase font-bold rounded flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                          selectedFrame && selectedFrame.type === 'Beam'
                            ? 'bg-slate-800 text-white hover:bg-slate-900'
                            : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                        }`}
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Manual</span>
                      </button>

                      <button
                        onClick={() => {
                          onAutoAssignIS875Loads({
                            wallThickness,
                            storeyHeight: wallHeight,
                            masonryDensity,
                          });
                        }}
                        className="flex-1 py-1.5 px-2 text-[10px] uppercase font-bold bg-emerald-600 hover:bg-emerald-700 text-white rounded transition-all flex items-center justify-center gap-1 cursor-pointer shadow-sm"
                      >
                        <span>⚡ Auto-Assign All</span>
                      </button>
                    </div>
                  </>
                );
              })()}
            </div>

            {/* Slab Reinforcement Designer (Semi-Automated IS 456 Annex D + Manual Override) */}
            <div className="border border-slate-200 rounded p-3 bg-slate-50 space-y-2">
              <span className="text-[10px] font-bold text-sky-700 uppercase tracking-wider block border-b border-sky-100 pb-1 flex items-center justify-between">
                <span>Concrete Slab Reinforcement</span>
                <span className="bg-sky-100 text-sky-800 px-1 rounded text-[9px]">IS 456 Annex D</span>
              </span>

              {slabs && slabs.length > 0 && (
                <div className="bg-white border border-sky-200 rounded p-2 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[9.5px] font-bold text-sky-900">
                      Modeled Slabs ({slabs.length}) — Auto-Derived
                    </span>
                    {onAutoDesignSlabs && (
                      <button
                        type="button"
                        onClick={() => onAutoDesignSlabs()}
                        className="px-2 py-0.5 bg-sky-700 hover:bg-sky-800 text-white text-[9px] font-bold rounded cursor-pointer"
                      >
                        ⚡ Auto-Design All
                      </button>
                    )}
                  </div>
                  <div className="max-h-36 overflow-y-auto divide-y divide-slate-100 border border-slate-100 rounded text-[9px] font-mono">
                    {slabs.map((sl) => {
                      const drv = deriveSlabPanelGeometryAndEdgeCondition(
                        sl, slabs, joints, frames, sections, materials, loadCases,
                        { concreteGrade: rcConcreteGrade, thicknessMm: slabThickness, liveLoad: slabLiveLoad, floorFinish: slabFF }
                      );
                      const res = designSlabIS456({
                        lx: drv.lx,
                        ly: drv.ly,
                        liveLoad: drv.liveLoad,
                        floorFinish: drv.floorFinish,
                        thicknessMm: drv.thicknessMm,
                        rebarDia: sl.overrides?.rebarDia ?? slabRebarDia,
                        concreteGrade: drv.concreteGrade,
                        steelGrade: sl.overrides?.steelGrade ?? rcSteelGrade,
                        edgeCondition: drv.edgeCondition,
                        exposureCondition: sl.overrides?.exposureCondition ?? 'Mild',
                        clearCoverMm: sl.overrides?.clearCoverMm,
                        discontinuousCorners: sl.overrides?.edgeCondition ? undefined : drv.discontinuousCorners,
                      });
                      const ok = !res.designFail && res.deflectionPass;
                      return (
                        <button
                          key={sl.id}
                          type="button"
                          onClick={() => {
                            setSelectedSlabId?.(sl.id);
                            setActiveTab('selection');
                          }}
                          title="Click to inspect & override this slab panel"
                          className="w-full px-1.5 py-1 flex items-center justify-between gap-1 text-left hover:bg-sky-50 cursor-pointer"
                        >
                          <span className="truncate font-semibold text-slate-800">{sl.id}</span>
                          <span className="text-slate-500">{drv.lx.toFixed(1)}×{drv.ly.toFixed(1)}</span>
                          <span>{drv.thicknessMm}mm</span>
                          <span className="text-sky-800">T{res.rebarDia}@{Math.min(res.spacingMainX, res.spacingTopX)}</span>
                          <span className={`px-1 rounded font-bold ${res.designFail ? 'bg-red-100 text-red-700' : ok ? 'bg-emerald-100 text-emerald-700' : 'bg-amber-100 text-amber-800'}`}>
                            {res.designFail ? 'FAIL' : ok ? 'OK' : 'L/d'}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                  <div className="text-[8.5px] text-slate-500">Click any panel to inspect or override edge continuity, cover, thickness, or bar dia.</div>
                </div>
              )}

              <div className="text-[9px] font-bold text-slate-500 uppercase pt-1">
                {slabs && slabs.length > 0 ? 'Quick Standalone Panel Calculator' : 'Panel Inputs & Semi-Auto Designer'}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Short Span Lx (m)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={slabLx}
                    onChange={(e) => setSlabLx(Math.max(0.5, parseFloat(e.target.value) || 3.0))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Long Span Ly (m)</label>
                  <input
                    type="number"
                    step="0.1"
                    value={slabLy}
                    onChange={(e) => setSlabLy(Math.max(0.5, parseFloat(e.target.value) || 4.0))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Edge Condition (Table 26/27)</label>
                  <select
                    value={manualSlabEdge}
                    onChange={(e) => setManualSlabEdge(e.target.value as SlabEdgeCondition)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[10px] text-slate-800"
                  >
                    {(Object.keys(SLAB_EDGE_CONDITION_LABELS) as SlabEdgeCondition[]).map((k) => (
                      <option key={k} value={k}>{SLAB_EDGE_CONDITION_LABELS[k]}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Exposure (Table 16 Cover)</label>
                  <select
                    value={manualSlabExposure}
                    onChange={(e) => setManualSlabExposure(e.target.value as SlabExposureCondition)}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[10px] text-slate-800"
                  >
                    <option value="Mild">Mild (20 mm)</option>
                    <option value="Moderate">Moderate (30 mm)</option>
                    <option value="Severe">Severe (45 mm)</option>
                    <option value="VerySevere">Very Severe (50 mm)</option>
                    <option value="Extreme">Extreme (75 mm)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Live Load (kN/m²)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={slabLiveLoad}
                    onChange={(e) => setSlabLiveLoad(Math.max(0, parseFloat(e.target.value) || 0))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Floor Finish (kN/m²)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={slabFF}
                    onChange={(e) => setSlabFF(Math.max(0, parseFloat(e.target.value) || 0))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Slab Depth D (mm)</label>
                  <input
                    type="number"
                    value={slabThickness}
                    onChange={(e) => setSlabThickness(Math.max(75, parseInt(e.target.value) || 125))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500">Bar Diameter (mm)</label>
                  <select
                    value={slabRebarDia}
                    onChange={(e) => setSlabRebarDia(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800"
                  >
                    <option value={8}>8 mm TMT</option>
                    <option value={10}>10 mm TMT</option>
                    <option value={12}>12 mm TMT</option>
                    <option value={16}>16 mm TMT</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  const auto = autoDesignSlabIS456({
                    lx: slabLx,
                    ly: slabLy,
                    liveLoad: slabLiveLoad,
                    floorFinish: slabFF,
                    concreteGrade: rcConcreteGrade,
                    steelGrade: rcSteelGrade,
                    edgeCondition: manualSlabEdge,
                    exposureCondition: manualSlabExposure,
                  });
                  setSlabThickness(auto.thicknessMm);
                  setSlabRebarDia(auto.rebarDia);
                }}
                className="w-full py-1 bg-sky-700 hover:bg-sky-800 text-white text-[10px] font-bold rounded-sm cursor-pointer"
              >
                ⚡ Auto-Size Slab per IS 456 (D &amp; Bar Dia)
              </button>

              {/* Design Calculations for Slab (Shared IS 456 Annex D Engine) */}
              {(() => {
                const sd = designSlabIS456({
                  lx: slabLx,
                  ly: slabLy,
                  liveLoad: slabLiveLoad,
                  floorFinish: slabFF,
                  thicknessMm: slabThickness,
                  rebarDia: slabRebarDia,
                  concreteGrade: rcConcreteGrade,
                  steelGrade: rcSteelGrade,
                  edgeCondition: manualSlabEdge,
                  exposureCondition: manualSlabExposure,
                });

                return (
                  <div className="p-2 bg-sky-50 rounded border border-sky-200 mt-2 text-[10px] space-y-1">
                    <div className="flex justify-between font-bold text-slate-700">
                      <span>Slab Type:</span>
                      <span className="text-sky-800">{sd.isTwoWay ? 'Two-Way Slab' : 'One-Way Slab'} (r = {sd.r.toFixed(2)})</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Grade / Cover:</span>
                      <span className="font-mono">M{rcConcreteGrade}/Fe{rcSteelGrade} · {sd.clearCoverMm}mm</span>
                    </div>
                    <div className="flex justify-between">
                      <span>Total Factored Load:</span>
                      <span className="font-mono">{sd.totalFactoredLoad.toFixed(2)} kN/m²</span>
                    </div>
                    <div className="flex justify-between">
                      <span>M+ / M- (Short X):</span>
                      <span className="font-mono">{sd.Mux.toFixed(2)} / {(sd.MuxNeg ?? 0).toFixed(2)} kNm/m</span>
                    </div>
                    {sd.isTwoWay && (
                      <div className="flex justify-between">
                        <span>M+ / M- (Long Y):</span>
                        <span className="font-mono">{sd.Muy.toFixed(2)} / {(sd.MuyNeg ?? 0).toFixed(2)} kNm/m</span>
                      </div>
                    )}
                    <div className="flex justify-between items-center text-xs font-bold pt-1 border-t border-sky-100">
                      <span>Short Bot / Top:</span>
                      <span className="text-sky-700 font-mono">
                        {sd.designFail ? 'FAIL' : `T${sd.rebarDia}@${sd.spacingMainX} / @${sd.spacingTopX}`}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-[10px] text-slate-700">
                      <span>{sd.isTwoWay ? 'Long Bot / Top:' : 'Distribution Steel:'}</span>
                      <span className="font-mono font-semibold">
                        T{sd.distBarDia}@{sd.spacingMainY}{sd.isTwoWay ? ` / @${sd.spacingTopY}` : ''}
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-[9px]">
                      <span>Shear τv / τallow:</span>
                      <span className={`font-mono font-semibold ${sd.shearPass ? 'text-green-600' : 'text-red-600'}`}>
                        {sd.shearStressMPa.toFixed(2)} / {sd.shearAllowMPa.toFixed(2)} MPa
                      </span>
                    </div>
                    <div className="flex justify-between items-center text-[9px] pt-0.5">
                      <span>Deflection Check (L/d):</span>
                      <span className={`font-semibold ${sd.deflectionPass ? 'text-green-600' : 'text-amber-600'}`}>
                        {sd.deflectionPass ? `PASS (L/d = ${sd.actualL_d.toFixed(1)} ≤ ${sd.limitL_d})` : `FAIL (L/d = ${sd.actualL_d.toFixed(1)} > ${sd.limitL_d})`}
                      </span>
                    </div>
                    {sd.torsionMeshNote && (
                      <div className="text-[8.5px] text-slate-600 leading-tight">{sd.torsionMeshNote}</div>
                    )}
                    {sd.designFail && (
                      <div className="text-red-600 font-bold text-[9px] uppercase mt-1 leading-tight">
                        ⚠️ {sd.failMessage}
                      </div>
                    )}
                    {sd.warnings.length > 0 && (
                      <div className="text-amber-700 text-[8.5px] leading-tight">
                        {sd.warnings.join(' ')}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Dynamic IS 456 & IS 1904 & IS 2911 Foundation Design Suite */}
            <div className="border border-slate-200 rounded p-3 bg-slate-50 space-y-2">
              <span className="text-[10px] font-bold text-amber-700 uppercase tracking-wider block border-b border-amber-100 pb-1 flex items-center justify-between">
                <span>Foundation Design Suite</span>
                <span className="bg-amber-100 text-amber-800 px-1 rounded text-[9px]">IS-456 / IS-6403</span>
              </span>

              {onOpenFoundationStudio && (
                <button
                  type="button"
                  onClick={onOpenFoundationStudio}
                  className="w-full py-1.5 px-2 rounded bg-amber-700 hover:bg-amber-800 text-white text-[10px] font-bold cursor-pointer transition shadow-xs"
                >
                  Open Interactive Foundation Studio →
                </button>
              )}

              {/* Foundation Type Selector */}
              <div className="space-y-1">
                <label className="text-[10px] font-bold text-slate-700 block">Foundation Selection Type</label>
                <select
                  value={foundationType}
                  onChange={(e) => setFoundationType(e.target.value)}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-semibold"
                >
                  <option value="Auto">Auto (Determine by Soil & Loads)</option>
                  <option value="Isolated">Isolated Footing (IS 456 Cl 34)</option>
                  <option value="Strip">Strip Footing (Continuous)</option>
                  <option value="Raft">Raft / Mat Foundation (IS 1904)</option>
                  <option value="Pile">Pile Foundation (IS 2911)</option>
                </select>
              </div>

              {/* Inputs */}
              <div className="space-y-1">
                <label className="text-[10px] font-semibold text-slate-600 block">Base Column Axial Load P (kN)</label>
                <div className="flex gap-2">
                  <input
                    type="number"
                    value={footingP}
                    onChange={(e) => setFootingP(Math.max(10, parseInt(e.target.value) || 200))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800 font-mono"
                  />
                  <span className="flex items-center text-[10px] text-slate-500 font-bold">kN</span>
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[10px] font-semibold text-slate-600 block">Soil Safe Bearing Capacity (SBC)</label>
                <select
                  value={footingSbc}
                  onChange={(e) => setFootingSbc(parseInt(e.target.value))}
                  className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-xs text-slate-800"
                >
                  <option value={50}>50 kN/m² (Soft Clay/Very Poor Soil)</option>
                  <option value={80}>80 kN/m² (Loose Sand/Poor Soil)</option>
                  <option value={110}>110 kN/m² (Medium Silt/Clay)</option>
                  <option value={150}>150 kN/m² (Medium Soil Standard)</option>
                  <option value={200}>200 kN/m² (Stiff Clay/Dense Sand)</option>
                  <option value={300}>300 kN/m² (Hard Murrum/Rocky)</option>
                </select>
              </div>

              <div className="grid grid-cols-3 gap-1.5">
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500 block">Concrete</label>
                  <select
                    value={footingConcreteGrade}
                    onChange={(e) => setFootingConcreteGrade(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800"
                  >
                    <option value={20}>M20</option>
                    <option value={25}>M25</option>
                    <option value={30}>M30</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500 block">Rebar Dia</label>
                  <select
                    value={footingRebarDia}
                    onChange={(e) => setFootingRebarDia(parseInt(e.target.value))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800"
                  >
                    <option value={10}>10 mm</option>
                    <option value={12}>12 mm</option>
                    <option value={16}>16 mm</option>
                    <option value={20}>20 mm</option>
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="text-[9px] font-semibold text-slate-500 block">Depth D (mm)</label>
                  <input
                    type="number"
                    value={footingDepth}
                    onChange={(e) => setFootingDepth(Math.max(150, parseInt(e.target.value) || 300))}
                    className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono"
                  />
                </div>
              </div>

              {/* Dynamic Design Output based on selected type */}
              {(() => {
                const report = calculateFoundationDesign(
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

                const showAutoIndicator = foundationType === 'Auto';

                return (
                  <div className="space-y-2 mt-2">
                    {/* Synced Foundation Studio Override Banner (1st Priority) */}
                    {syncedFoundationOverride && (
                      <div className={`p-2.5 rounded border text-[10px] space-y-1.5 ${syncedFoundationOverride.designStatus === 'FAIL' ? 'bg-rose-50/90 border-rose-300 text-rose-950' : 'bg-blue-50/90 border-blue-300 text-slate-900'}`}>
                        <div className="flex items-start justify-between gap-1.5 border-b border-blue-200/80 pb-1">
                          <div>
                            <div className="font-bold text-[#004A99] uppercase text-[9px] tracking-wide">
                              {syncedFoundationOverride.foundationTypeLabel || syncedFoundationOverride.label}
                            </div>
                            <div className="text-[8.5px] font-semibold text-slate-600">
                              {syncedFoundationOverride.isManualEdit
                                ? 'Synced from Foundation Studio — Manual Priority'
                                : 'Synced from Foundation Studio — Optimized'}
                            </div>
                          </div>
                          {syncedFoundationOverride.designStatus && (
                            <span className={`px-1.5 py-0.5 rounded text-[8.5px] font-bold border ${syncedFoundationOverride.designStatus === 'PASS' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-rose-100 text-rose-800 border-rose-300'}`}>
                              {syncedFoundationOverride.designStatus}
                            </span>
                          )}
                        </div>
                        <div className="text-[9.5px] leading-snug space-y-0.5">
                          <div><span className="font-semibold">Dims:</span> {syncedFoundationOverride.detailingSummary.dimensionsText}</div>
                          <div><span className="font-semibold">Steel:</span> {syncedFoundationOverride.detailingSummary.steelText}</div>
                        </div>
                        {syncedFoundationOverride.keyDimensions && syncedFoundationOverride.keyDimensions.length > 0 && (
                          <div className="grid grid-cols-2 gap-1 pt-0.5">
                            {syncedFoundationOverride.keyDimensions.slice(0, 6).map((kd, idx) => (
                              <div key={idx} className="bg-white/80 border border-blue-100 rounded px-1.5 py-0.5">
                                <span className="text-[8px] text-slate-500 block leading-tight">{kd.label}</span>
                                <span className="font-mono font-bold text-[9.5px] text-slate-900">{kd.value}</span>
                              </div>
                            ))}
                          </div>
                        )}
                        {syncedFoundationOverride.designMetrics && (
                          <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[8.5px] font-mono text-slate-700 pt-0.5 border-t border-blue-100">
                            {syncedFoundationOverride.designMetrics.concreteGrade && <span>M{syncedFoundationOverride.designMetrics.concreteGrade}</span>}
                            {syncedFoundationOverride.designMetrics.steelGrade && <span>Fe{syncedFoundationOverride.designMetrics.steelGrade}</span>}
                            {syncedFoundationOverride.designMetrics.sbcKPa !== undefined && <span>SBC {syncedFoundationOverride.designMetrics.sbcKPa} kPa</span>}
                            {syncedFoundationOverride.designMetrics.maxPressureKPa !== undefined && <span>q={syncedFoundationOverride.designMetrics.maxPressureKPa.toFixed(1)} kPa</span>}
                            {syncedFoundationOverride.designMetrics.maxSettlementMm !== undefined && <span>s={syncedFoundationOverride.designMetrics.maxSettlementMm.toFixed(1)} mm</span>}
                            {syncedFoundationOverride.designMetrics.punchingStressMPa !== undefined && (
                              <span>v_p={syncedFoundationOverride.designMetrics.punchingStressMPa.toFixed(2)}{syncedFoundationOverride.designMetrics.punchingLimitMPa !== undefined ? `/${syncedFoundationOverride.designMetrics.punchingLimitMPa.toFixed(2)}` : ''} MPa</span>
                            )}
                          </div>
                        )}
                        {syncedFoundationOverride.pileSchedule && syncedFoundationOverride.pileSchedule.length > 0 && (
                          <div className="text-[8.5px] font-mono text-slate-700 bg-white/70 border border-blue-100 rounded px-1.5 py-1">
                            {syncedFoundationOverride.pileSchedule.length} pile group(s) ·{' '}
                            {syncedFoundationOverride.pileSchedule.reduce((s, g) => s + g.pileCount, 0)} piles total ·{' '}
                            Concrete {syncedFoundationOverride.concreteVolM3.toFixed(2)} m³
                          </div>
                        )}
                        {syncedFoundationOverride.checksSummary && syncedFoundationOverride.checksSummary.length > 0 && (
                          <div className="space-y-0.5 pt-0.5 border-t border-blue-100">
                            {syncedFoundationOverride.checksSummary.slice(0, 5).map((ch, idx) => (
                              <div key={idx} className="flex justify-between items-center text-[8.5px] gap-1">
                                <span className="truncate text-slate-700">{ch.label}</span>
                                <span className={`font-mono font-bold shrink-0 ${ch.status === 'PASS' ? 'text-emerald-700' : ch.status === 'WARN' ? 'text-amber-700' : 'text-rose-700'}`}>
                                  {ch.demand}/{ch.limit} {ch.status}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                        <div className="text-[8px] text-slate-500 italic">
                          Active in Structural Report, BOQ, BBS &amp; Detailing (takes 1st priority over quick-estimate below).
                        </div>
                      </div>
                    )}

                    {/* Dimension Overrides Panel */}
                    <div className="bg-slate-100 border border-slate-200 p-2 rounded text-[10px] space-y-1.5">
                      <div className="font-bold text-slate-700 uppercase text-[9px] flex justify-between items-center">
                        <span>📐 Manual Dimension Adjuster</span>
                        <span className="text-[8px] bg-slate-200 px-1 py-0.2 rounded text-slate-600">Interactive</span>
                      </div>
                      
                      {report.selectedType === 'Isolated' && (
                        <div className="space-y-1">
                          <label className="text-[9px] font-semibold text-slate-600 block">Footing Width / Side (meters):</label>
                          <div className="flex gap-2 items-center">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              value={isolatedWidthManual || ''}
                              placeholder={`${report.isolated.criticalDesign.sideRounded.toFixed(1)} (Auto)`}
                              onChange={(e) => setIsolatedWidthManual(Math.max(0, parseFloat(e.target.value) || 0))}
                              className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono font-bold"
                            />
                            {isolatedWidthManual > 0 && (
                              <button
                                onClick={() => setIsolatedWidthManual(0)}
                                className="text-[8px] bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 px-1.5 py-1 rounded cursor-pointer font-bold transition-colors"
                                title="Reset to auto"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                          <span className="text-[8px] text-slate-500 block">Enter desired width. Soil bearing and punching shear recalculate in real-time.</span>
                        </div>
                      )}

                      {report.selectedType === 'Strip' && (
                        <div className="space-y-1">
                          <label className="text-[9px] font-semibold text-slate-600 block">Strip Footing Width (meters):</label>
                          <div className="flex gap-2 items-center">
                            <input
                              type="number"
                              step="0.1"
                              min="0"
                              value={stripWidthManual || ''}
                              placeholder={`${(report.strip.designs[0]?.widthProvided || 1.2).toFixed(1)} (Auto)`}
                              onChange={(e) => setStripWidthManual(Math.max(0, parseFloat(e.target.value) || 0))}
                              className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono font-bold"
                            />
                            {stripWidthManual > 0 && (
                              <button
                                onClick={() => setStripWidthManual(0)}
                                className="text-[8px] bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 px-1.5 py-1 rounded cursor-pointer font-bold transition-colors"
                                title="Reset to auto"
                              >
                                Reset
                              </button>
                            )}
                          </div>
                          <span className="text-[8px] text-slate-500 block">Modifies strip footing width continuously. Transverse steel recalculates automatically.</span>
                        </div>
                      )}

                      {report.selectedType === 'Raft' && (
                        <div className="space-y-1">
                          <div className="grid grid-cols-2 gap-2">
                            <div className="space-y-0.5">
                              <label className="text-[8px] font-semibold text-slate-600 block">Raft Length X (m):</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={raftLengthManual || ''}
                                placeholder={`${report.raft.length.toFixed(1)} (Auto)`}
                                onChange={(e) => setRaftLengthManual(Math.max(0, parseFloat(e.target.value) || 0))}
                                className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono font-bold"
                              />
                            </div>
                            <div className="space-y-0.5">
                              <label className="text-[8px] font-semibold text-slate-600 block">Raft Width Z (m):</label>
                              <input
                                type="number"
                                step="0.1"
                                min="0"
                                value={raftWidthManual || ''}
                                placeholder={`${report.raft.width.toFixed(1)} (Auto)`}
                                onChange={(e) => setRaftWidthManual(Math.max(0, parseFloat(e.target.value) || 0))}
                                className="w-full bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono font-bold"
                              />
                            </div>
                          </div>
                          {(raftLengthManual > 0 || raftWidthManual > 0) && (
                            <button
                              onClick={() => { setRaftLengthManual(0); setRaftWidthManual(0); }}
                              className="w-full text-center text-[8px] bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 py-1 rounded cursor-pointer mt-1 font-bold transition-colors"
                            >
                              Reset Both to Auto
                            </button>
                          )}
                          <span className="text-[8px] text-slate-500 block">Adjust raft layout footprint. Soil average pressure adapts instantly.</span>
                        </div>
                      )}

                      {report.selectedType === 'Pile' && (
                        <span className="text-[8px] text-[#A21F1F] block italic font-medium">Deep Piles transfer loading down to hard rock strata. Driving depths are determined by site geotech boring logs.</span>
                      )}
                    </div>

                    {/* Auto-Reasoning Box */}
                    {showAutoIndicator && (
                      <div className="p-2 bg-amber-50/80 border border-amber-200 rounded text-[9px] text-amber-900 leading-tight">
                        <span className="font-bold uppercase block text-amber-800 mb-0.5">💡 Auto-Selection Recommendation:</span>
                        {report.reasoning}
                        <div className="mt-1 font-semibold text-[#004A99]">
                          Selected: <span className="underline font-bold text-xs">{report.selectedType} Foundation</span>
                        </div>
                      </div>
                    )}

                    {/* Rendering Calculation details for active selection */}
                    {report.selectedType === 'Isolated' && (() => {
                      const cd = report.isolated.criticalDesign;
                      const allowablePunching = cd.punchingLimit;
                      const sizeStatus = cd.overallStatus ? cd.overallStatus === 'PASS' : (cd.sbcStatus === 'PASS' && cd.punchingStress <= allowablePunching);
                      const dEffActual = Math.max(80, footingDepth - 50 - footingRebarDia / 2);

                      return (
                        <div className="p-2.5 bg-sky-50 rounded border border-sky-200 text-[10px] space-y-1.5 text-slate-800">
                          <div className="font-bold text-[#004A99] uppercase text-[9px] border-b border-sky-200 pb-0.5 flex justify-between">
                            <span>Isolated Footing Calculation</span>
                            <span>{cd.jointId} (Max Load)</span>
                          </div>
                          <div className="flex justify-between font-medium">
                            <span>Design Status:</span>
                            <span className={sizeStatus ? 'text-green-700 font-bold' : 'text-red-700 font-bold'}>
                              {sizeStatus ? 'PASS' : cd.sbcStatus === 'FAIL' ? 'FAIL (Increase Width)' : 'FAIL (Increase Depth)'}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Footprint Dimension:</span>
                            <span className="font-bold font-mono text-slate-900">{cd.sideRounded.toFixed(1)}m × {cd.sideRounded.toFixed(1)}m</span>
                          </div>
                          <div className="flex justify-between">
                            <span>SBC / Gross Pres:</span>
                            <span className="font-mono">{footingSbc} / {cd.actualPressure.toFixed(1)} kN/m²</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Two-Way Punching:</span>
                            <span className={`font-mono ${cd.punchingStress <= allowablePunching ? '' : 'text-red-700 font-bold'}`}>{cd.punchingStress.toFixed(2)} MPa</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Punching Limit:</span>
                            <span className="font-mono">{allowablePunching.toFixed(2)} MPa</span>
                          </div>
                          <div className="flex justify-between font-bold border-t border-sky-200 pt-1.5 text-slate-700">
                            <span>Recommended Bars:</span>
                            <span className="text-[#004A99] font-mono">T{footingRebarDia} @ {cd.spacingRounded}mm C/C</span>
                          </div>
                          <div className="flex justify-between items-center text-[9px] pt-0.5">
                            <span>Thickness D:</span>
                            <span className="font-mono text-slate-600 font-bold">{footingDepth}mm (d={dEffActual.toFixed(0)}mm)</span>
                          </div>
                        </div>
                      );
                    })()}

                    {report.selectedType === 'Strip' && (() => {
                      const cd = report.strip.designs[0] || {
                        length: 4.5,
                        P_total: footingP * 2,
                        widthProvided: 1.2,
                        actualPressure: footingP * 2 / (4.5 * 1.2),
                        sbcStatus: 'PASS' as const,
                        overallStatus: 'PASS' as const,
                        D_mm: footingDepth,
                        spacingTransverse: 175,
                        punchingStress: 0.2,
                        oneWayShearLimit: 0.36,
                        momentFail: false,
                      };

                      return (
                        <div className="p-2.5 bg-emerald-50 rounded border border-emerald-200 text-[10px] space-y-1.5 text-slate-800">
                          <div className="font-bold text-emerald-800 uppercase text-[9px] border-b border-emerald-200 pb-0.5">
                            Strip Footing Calculation
                          </div>
                          <div className="flex justify-between font-medium">
                            <span>Overall Status:</span>
                            <span className={cd.overallStatus === 'PASS' ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                              {cd.overallStatus}
                            </span>
                          </div>
                          <div className="flex justify-between font-medium">
                            <span>SBC Status:</span>
                            <span className={cd.sbcStatus === 'PASS' ? 'text-emerald-700 font-bold' : 'text-red-700 font-bold'}>
                              {cd.sbcStatus}
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>One-Way Shear:</span>
                            <span className={`font-mono ${cd.punchingStress <= cd.oneWayShearLimit ? 'text-emerald-700' : 'text-red-700 font-bold'}`}>
                              {cd.punchingStress.toFixed(2)} / {cd.oneWayShearLimit.toFixed(2)} MPa
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Total Length of Strip:</span>
                            <span className="font-bold font-mono">{cd.length.toFixed(1)} m</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Strip Width Provided:</span>
                            <span className="font-bold font-mono text-slate-900">{cd.widthProvided.toFixed(1)} m</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Total Group Load:</span>
                            <span className="font-mono">{cd.P_total.toFixed(0)} kN</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Actual Soil Pressure:</span>
                            <span className="font-mono">{cd.actualPressure.toFixed(1)} kN/m²</span>
                          </div>
                          <div className="flex justify-between font-bold border-t border-emerald-200 pt-1.5 text-slate-700">
                            <span>Transverse Bars:</span>
                            <span className="text-emerald-800 font-mono">T{footingRebarDia} @ {cd.spacingTransverse}mm C/C</span>
                          </div>
                          <div className="text-[9px] text-slate-500 italic mt-0.5 leading-normal">
                            *Continuous longitudinal steel acts as a stiff beam resisting differential settlement.
                          </div>
                        </div>
                      );
                    })()}

                    {report.selectedType === 'Raft' && (() => {
                      const cd = report.raft;

                      return (
                        <div className="p-2.5 bg-indigo-50 rounded border border-indigo-200 text-[10px] space-y-1.5 text-slate-800">
                          <div className="font-bold text-indigo-800 uppercase text-[9px] border-b border-indigo-200 pb-0.5">
                            Raft Foundation Calculation
                          </div>
                          <div className="flex justify-between font-medium">
                            <span>Overall Status:</span>
                            <span className={cd.overallStatus === 'PASS' ? 'text-indigo-700 font-bold' : 'text-red-700 font-bold'}>
                              {cd.overallStatus} (SBC: {cd.sbcStatus})
                            </span>
                          </div>
                          <div className="flex justify-between">
                            <span>Raft Plan Size:</span>
                            <span className="font-bold font-mono text-indigo-950">{cd.length.toFixed(1)}m × {cd.width.toFixed(1)}m</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Total Structure Load:</span>
                            <span className="font-mono">{cd.P_total.toFixed(0)} kN</span>
                          </div>
                          <div className="flex justify-between">
                            <span>Average Soil Pressure:</span>
                            <span className="font-mono">{cd.actualPressure.toFixed(1)} kN/m²</span>
                          </div>
                          <div className="flex justify-between font-bold border-t border-indigo-200 pt-1.5 text-slate-700">
                            <span>Main Mesh (Bottom/Top):</span>
                            <span className="text-indigo-800 font-mono">T{Math.max(12, footingRebarDia)} @ {cd.spacingDir1}mm C/C</span>
                          </div>
                          <div className="text-[9px] text-slate-500 italic mt-0.5 leading-normal">
                            *Conforms to IS 1904. Raft slab thickness is {cd.D_mm}mm with heavy bottom + top mesh for uniform distribution.
                          </div>
                        </div>
                      );
                    })()}

                    {report.selectedType === 'Pile' && (
                      <div className="p-2.5 bg-rose-50 rounded border border-rose-200 text-[10px] space-y-1.5 text-slate-800">
                        <div className="font-bold text-rose-800 uppercase text-[9px] border-b border-rose-200 pb-0.5 flex justify-between">
                          <span>Pile Foundation Recommendation</span>
                          <span className="font-mono font-bold text-rose-700">IS 2911</span>
                        </div>
                        <p className="text-[10px] leading-relaxed text-rose-900 font-medium">
                          {report.pile.message}
                        </p>
                        <div className="p-1 bg-white/70 border border-rose-100 rounded text-[9px] text-slate-500">
                          Order of Preference: Isolated ➔ Strip ➔ Raft ➔ <strong>[Pile Selected]</strong>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>
          </div>
        )}

        {/* TAB 6: MATERIALS BOQ & INDUSTRIAL PRICING ESTIMATOR */}
        {activeTab === 'boq' && (
          <div id="boq-tab-panel" className="space-y-4 pb-8">
            <div className="border border-slate-200 rounded p-3 bg-slate-50 space-y-3">
              <span className="text-[10px] font-bold text-blue-700 uppercase tracking-wider block border-b border-blue-100 pb-1 flex items-center justify-between">
                <span>Industrial Cost Estimator</span>
                <span className="bg-blue-100 text-blue-800 px-1 rounded text-[9px]">Market Rates (INR)</span>
              </span>

              <div className="space-y-2">
                <div className="flex justify-between items-center gap-2">
                  <span className="text-[10px] text-slate-600 font-semibold w-2/3">M{rcConcreteGrade} Concrete (₹/m³)</span>
                  <input
                    type="number"
                    value={concreteRate}
                    onChange={(e) => setConcreteRate(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-1/3 bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono text-right"
                  />
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-[10px] text-slate-600 font-semibold w-2/3">Rebar Steel TMT (₹/kg)</span>
                  <input
                    type="number"
                    value={rebarRate}
                    onChange={(e) => setRebarRate(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-1/3 bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono text-right"
                  />
                </div>
                <div className="flex justify-between items-center gap-2">
                  <span className="text-[10px] text-slate-600 font-semibold w-2/3">Structural ISMB (₹/kg)</span>
                  <input
                    type="number"
                    value={structuralSteelRate}
                    onChange={(e) => setStructuralSteelRate(Math.max(0, parseInt(e.target.value) || 0))}
                    className="w-1/3 bg-white border border-[#C5C5C5] rounded-sm p-1 text-[11px] text-slate-800 font-mono text-right"
                  />
                </div>
              </div>
            </div>

            {/* Unified Live Project Takeoff (matches Structural Report) */}
            {(() => {
              const takeoff = generateProjectTakeoff({
                joints,
                frames,
                slabs: slabs || [],
                loadCases,
                materials,
                sections,
                results,
                rcDesignSpecs: {
                  concreteGrade: rcConcreteGrade,
                  steelGrade: rcSteelGrade,
                  clearCoverBeam: rcClearCoverBeam,
                  clearCoverColumn: rcClearCoverColumn,
                  mainBarDiaBeam: rcMainBarDiaBeam,
                  mainBarDiaColumn: rcMainBarDiaColumn,
                  stirrupDia: rcStirrupDia,
                  stirrupLegs: rcStirrupLegs,
                  ductileIS13920: rcDuctileIS13920,
                },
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
              });

              const gradeEntries = Object.entries(takeoff.concreteByGrade).sort((a, b) => Number(a[0]) - Number(b[0]));

              return (
                <div className="space-y-3">
                  <div className="border border-slate-200 rounded p-3 bg-white space-y-2">
                    <span className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block border-b border-slate-100 pb-0.5">
                      Bill of Quantities (BOQ) Take-off
                    </span>

                    <div className="space-y-1.5 text-xs">
                      {frames.length === 0 ? (
                        <div className="text-center py-6 text-slate-400 italic text-[11px]">
                          No members found in the current structural model. Generate a model via the Wizard or Demo Models first.
                        </div>
                      ) : (
                        <>
                          {takeoff.totalConcreteVolOverall > 0 && (
                            <div className="space-y-1">
                              <div className="flex justify-between items-center font-semibold text-slate-800">
                                <span>Total Concrete (All Elements):</span>
                                <span className="font-mono font-bold text-slate-950">{takeoff.totalConcreteVolOverall.toFixed(2)} m³</span>
                              </div>
                              {takeoff.rccColumnVol > 0 && (
                                <div className="flex justify-between text-[10px] text-slate-500 pl-3">
                                  <span>• Columns:</span>
                                  <span className="font-mono">{takeoff.rccColumnVol.toFixed(2)} m³</span>
                                </div>
                              )}
                              {takeoff.rccBeamVol > 0 && (
                                <div className="flex justify-between text-[10px] text-slate-500 pl-3">
                                  <span>• Beams:</span>
                                  <span className="font-mono">{takeoff.rccBeamVol.toFixed(2)} m³</span>
                                </div>
                              )}
                              {takeoff.rccShearWallVol > 0 && (
                                <div className="flex justify-between text-[10px] text-slate-500 pl-3">
                                  <span>• Shear Walls (IS 13920):</span>
                                  <span className="font-mono">{takeoff.rccShearWallVol.toFixed(2)} m³</span>
                                </div>
                              )}
                              {takeoff.rccSlabVol > 0 && (
                                <div className="flex justify-between text-[10px] text-slate-500 pl-3">
                                  <span>• Slabs ({takeoff.numSlabPanels} panels):</span>
                                  <span className="font-mono">{takeoff.rccSlabVol.toFixed(2)} m³</span>
                                </div>
                              )}
                              {takeoff.rccFootingVol > 0 && (
                                <div className="flex justify-between text-[10px] text-slate-500 pl-3 gap-1">
                                  <span className="truncate">
                                    • Foundations ({syncedFoundationOverride?.foundationTypeLabel || takeoff.fdnReport.selectedType}
                                    {syncedFoundationOverride ? (syncedFoundationOverride.isManualEdit ? ' · Manual' : ' · Synced') : ''}):
                                  </span>
                                  <span className="font-mono shrink-0">{takeoff.rccFootingVol.toFixed(2)} m³</span>
                                </div>
                              )}
                              {takeoff.pccBlindingVol > 0 && (
                                <div className="flex justify-between text-[10px] text-slate-500 pl-3">
                                  <span>• PCC Blinding (M10):</span>
                                  <span className="font-mono">{takeoff.pccBlindingVol.toFixed(2)} m³</span>
                                </div>
                              )}
                              {gradeEntries.length > 0 && (
                                <div className="text-[9px] text-slate-400 pl-3 pt-0.5">
                                  Frame Grades: {gradeEntries.map(([g, v]) => `M${g}: ${v.toFixed(2)}m³`).join(', ')}
                                </div>
                              )}
                            </div>
                          )}

                          {takeoff.totalBbsRebarWeight > 0 && (
                            <div className="flex justify-between items-center font-semibold text-slate-800 pt-1 border-t border-slate-100">
                              <span>Total BBS Rebar Steel:</span>
                              <span className="font-mono font-bold text-slate-950">{takeoff.totalBbsRebarWeight.toFixed(0)} kg</span>
                            </div>
                          )}

                          {takeoff.totalStructuralSteelWeight > 0 && (
                            <div className="space-y-1 pt-1 border-t border-slate-100">
                              <div className="flex justify-between items-center font-semibold text-slate-800">
                                <span>Structural Steel (Sections):</span>
                                <span className="font-mono font-bold text-slate-950">{takeoff.totalStructuralSteelWeight.toFixed(0)} kg</span>
                              </div>
                              <div className="flex justify-between text-[10px] text-slate-500 pl-3">
                                <span>• Surface Paint / Primer Area:</span>
                                <span className="font-mono">{takeoff.totalSteelPaintAreaM2.toFixed(1)} m²</span>
                              </div>
                            </div>
                          )}

                          {takeoff.totalFormworkArea > 0 && (
                            <div className="flex justify-between items-center text-[11px] text-slate-600 pt-1 border-t border-slate-100">
                              <span>Formwork / Shuttering:</span>
                              <span className="font-mono font-semibold">{takeoff.totalFormworkArea.toFixed(1)} m²</span>
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {takeoff.costs.grandTotal > 0 && (
                    <div className="border border-slate-200 rounded p-3 bg-gradient-to-br from-slate-50 to-[#F0F5FA] space-y-2">
                      <span className="text-[10px] font-bold text-slate-700 uppercase tracking-wider block border-b border-blue-100 pb-0.5">
                        Structural Estimate Summary (IS 1200)
                      </span>

                      <div className="space-y-1 text-slate-600 text-[11px]">
                        {takeoff.costs.concreteOverall > 0 && (
                          <div className="flex justify-between">
                            <span>Concrete Cost (RCC):</span>
                            <span className="font-mono">₹{takeoff.costs.concreteOverall.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                          </div>
                        )}
                        {takeoff.costs.pccBlinding > 0 && (
                          <div className="flex justify-between">
                            <span>PCC Blinding Cost:</span>
                            <span className="font-mono">₹{takeoff.costs.pccBlinding.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                          </div>
                        )}
                        {takeoff.costs.rebar > 0 && (
                          <div className="flex justify-between">
                            <span>Rebar Steel Cost:</span>
                            <span className="font-mono">₹{takeoff.costs.rebar.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                          </div>
                        )}
                        {takeoff.costs.structuralSteel > 0 && (
                          <div className="flex justify-between">
                            <span>Structural Steel Cost:</span>
                            <span className="font-mono">₹{takeoff.costs.structuralSteel.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                          </div>
                        )}
                        {takeoff.costs.formworkOverall > 0 && (
                          <div className="flex justify-between">
                            <span>Formwork Cost:</span>
                            <span className="font-mono">₹{takeoff.costs.formworkOverall.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                          </div>
                        )}
                        {takeoff.costs.excavation > 0 && (
                          <div className="flex justify-between">
                            <span>Excavation Cost:</span>
                            <span className="font-mono">₹{takeoff.costs.excavation.toLocaleString('en-IN', { maximumFractionDigits: 0 })}</span>
                          </div>
                        )}

                        <div className="flex justify-between items-center pt-2 mt-1 border-t border-blue-200 text-xs font-bold text-blue-900">
                          <span className="flex items-center gap-1">
                            <IndianRupee className="w-3.5 h-3.5" />
                            <span>Total Estimated Cost:</span>
                          </span>
                          <span className="text-sm font-mono text-blue-800 font-extrabold">
                            ₹{takeoff.costs.grandTotal.toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                          </span>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </div>
        )}

        {activeTab === 'results' && (
          <div id="results-tab-panel" className="space-y-4">
            <ResultsPanel
              joints={joints}
              frames={frames}
              sections={sections}
              results={results}
              isDesigned={isDesigned}
              onRunDesign={onRunDesign}
              displayedCaseId={displayedCaseId}
              onSelectCaseOrCombo={onSelectCaseOrCombo}
            />
          </div>
        )}
      </div>
    </div>
  );
}
