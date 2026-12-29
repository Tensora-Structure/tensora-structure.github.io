import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Anchor,
  Box,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Download,
  FileSpreadsheet,
  FileText,
  GitBranch,
  Hash,
  Layers,
  Lock,
  Maximize2,
  Minus,
  PackageCheck,
  Plus,
  RefreshCw,
  RotateCw,
  Sliders,
  Sparkles,
  Trash2,
  Unlock,
  XCircle,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { AnalysisResults, Frame, Joint, Section } from '../types';
import { FoundationViewport3D } from './FoundationViewport3D';
import {
  openPrintableFoundationReport,
  type FoundationBbsRow,
  type FoundationBoqRow,
  type FoundationCheckRow,
} from '../lib/foundationReportExporter';
import {
  Borehole,
  CheckStatus,
  DrivingQCOptions,
  DrivingQCStatus,
  DrivingRecord,
  EvaluatedDrivingRecord,
  EvaluatedPileCapGroup,
  INDIAN_PILE_DIAMETERS_MM,
  INDIAN_PRECAST_SQUARE_MM,
  PileCapProposal,
  PileLoadPoint,
  PileNumberingOptions,
  PilePlanOptimizationResult,
  PileSettings,
  PileType,
  SoilLayer,
  SoilType,
  SoundingAlgorithm,
  assignPileMarks,
  computeEffectiveGroups,
  createDefaultIndianBoreholes,
  createDefaultPileSettings,
  evaluateDrivingRecords,
  evaluatePileCapGroup,
  exportPilePlanCSV,
  exportPilePlanDXF,
  extractPileLoadPointsFromModel,
  optimizePilePlan,
} from '../lib/pilePlanEngine';

export interface PilePlanTakeoffPayload {
  module: 'Pile Plan Studio';
  capCount: number;
  totalPiles: number;
  concreteVol_m3: number;
  pileConcreteVol_m3: number;
  capConcreteVol_m3: number;
  excavationVol_m3: number;
  formworkArea_m2?: number;
  pccVol_m3?: number;
  rebarWeightKg: number;
  totalCostINR: number;
  summary: string;
  boqRows: FoundationBoqRow[];
  bbsRows: FoundationBbsRow[];
  foundationTypeLabel?: string;
  designStatus?: 'PASS' | 'FAIL';
  isManualEdit?: boolean;
  silent?: boolean;
  keyDimensions?: { label: string; value: string }[];
  checksSummary?: { label: string; demand: string; limit: string; status: 'PASS' | 'FAIL' | 'WARN' }[];
  pileSchedule?: {
    groupId: string;
    pileCount: number;
    pileDiaMm: number;
    pileLengthM: number;
    capSizeM: string;
    capDepthMm: number;
    maxCompKN: number;
    maxTensKN: number;
    status: 'PASS' | 'FAIL';
  }[];
  designMetrics?: {
    concreteGrade?: number;
    steelGrade?: number;
    sbcKPa?: number;
    depthMm?: number;
    maxPressureKPa?: number;
    maxSettlementMm?: number;
    punchingStressMPa?: number;
    punchingLimitMPa?: number;
    rebarDiaMm?: number;
    mainSteelText?: string;
  };
  modelSync?: {
    sbc?: number;
    depthMm?: number;
    fck?: number;
    rebarDia?: number;
    foundationType?: string;
    isolatedWidthM?: number;
    stripWidthM?: number;
    raftLengthM?: number;
    raftWidthM?: number;
  };
}

export interface PilePlanStudioViewProps {
  joints: Joint[];
  frames: Frame[];
  sections: Section[];
  results: AnalysisResults;
  fallbackLoadKN?: number;
  defaultConcreteGrade?: number;
  defaultSteelGrade?: number;
  onExportTakeoff?: (payload: PilePlanTakeoffPayload) => void;
}

type RightTab = 'Inspect' | 'Boreholes' | 'Optimize' | 'Numbering' | 'DrivingQC';
type DirectionFilter = 'Compression' | 'Tension';
type BoreholePresetKey = 'alluvial' | 'coastal' | 'murrum';

const SOIL_TYPES: SoilType[] = [
  'SoftClayFill',
  'Clay',
  'Silt',
  'Sand',
  'Gravel',
  'WeatheredRock',
  'HardRock',
];

const SOIL_COLOR_MAP: Record<SoilType, string> = {
  SoftClayFill: '#C084FC',
  Clay: '#B45309',
  Silt: '#CA8A04',
  Sand: '#EAB308',
  Gravel: '#94A3B8',
  WeatheredRock: '#64748B',
  HardRock: '#334155',
};

const PILE_TYPE_LABELS: Record<PileType, string> = {
  BoredCastInSitu: 'Bored Cast-in-Situ',
  DrivenCastInSitu: 'Driven Cast-in-Situ',
  PrecastSquare: 'Precast Square',
  UnderReamed: 'Under-Reamed',
};

const QC_STATUS_COLORS: Record<DrivingQCStatus, { fill: string; stroke: string; badge: string }> = {
  Good: {
    fill: '#DCFCE7',
    stroke: '#16A34A',
    badge: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  },
  NeedsReview: {
    fill: '#FEF3C7',
    stroke: '#D97706',
    badge: 'bg-amber-50 text-amber-700 border-amber-200',
  },
  Deviation: {
    fill: '#FFE4E6',
    stroke: '#E11D48',
    badge: 'bg-rose-50 text-rose-700 border-rose-200',
  },
  Unassessed: {
    fill: '#F1F5F9',
    stroke: '#94A3B8',
    badge: 'bg-slate-100 text-slate-600 border-slate-200',
  },
};

const CHECK_BADGE_CLASSES: Record<CheckStatus, string> = {
  PASS: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  WARN: 'bg-amber-50 text-amber-700 border-amber-200',
  FAIL: 'bg-rose-50 text-rose-700 border-rose-200',
};

interface HoverTooltip {
  x: number;
  y: number;
  title: string;
  lines: string[];
  accent: string;
}

function formatINR(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  return `₹${Math.round(value).toLocaleString('en-IN')}`;
}

function formatINRCompact(value: number): string {
  if (!Number.isFinite(value)) return '₹0';
  const abs = Math.abs(value);
  const sign = value < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}k`;
  return `${sign}₹${Math.round(abs)}`;
}

function getUtilColor(util: number): { fill: string; stroke: string } {
  if (!Number.isFinite(util) || util < 0.75) {
    return { fill: '#10B981', stroke: '#047857' };
  }
  if (util <= 0.9) {
    return { fill: '#0284C7', stroke: '#0369A1' };
  }
  if (util <= 1.0) {
    return { fill: '#F59E0B', stroke: '#B45309' };
  }
  return { fill: '#E11D48', stroke: '#9F1239' };
}

function computePointsCenter(points: PileLoadPoint[]): { cx: number; cz: number } {
  if (points.length === 0) return { cx: 0, cz: 0 };
  const sumX = points.reduce((s, p) => s + p.x_m, 0);
  const sumZ = points.reduce((s, p) => s + p.z_m, 0);
  return { cx: sumX / points.length, cz: sumZ / points.length };
}

function buildPresetBoreholeProfile(preset: BoreholePresetKey, idPrefix: string): {
  label: string;
  gwtDepthM: number;
  layers: SoilLayer[];
} {
  if (preset === 'coastal') {
    return {
      label: 'Coastal Soft Clay & Rock',
      gwtDepthM: 1.5,
      layers: [
        {
          id: `${idPrefix}-l1`,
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
          id: `${idPrefix}-l2`,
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
          id: `${idPrefix}-l3`,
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
          id: `${idPrefix}-l4`,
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
          id: `${idPrefix}-l5`,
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
    };
  }
  if (preset === 'murrum') {
    return {
      label: 'Dense Murrum & Hard Rock',
      gwtDepthM: 4.5,
      layers: [
        {
          id: `${idPrefix}-l1`,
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
          id: `${idPrefix}-l2`,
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
          id: `${idPrefix}-l3`,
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
          id: `${idPrefix}-l4`,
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
    };
  }
  return {
    label: 'Alluvial Clay & Sand',
    gwtDepthM: 2.5,
    layers: [
      {
        id: `${idPrefix}-l1`,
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
        id: `${idPrefix}-l2`,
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
        id: `${idPrefix}-l3`,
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
        id: `${idPrefix}-l4`,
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
        id: `${idPrefix}-l5`,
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
  };
}

function downloadTextFile(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function chooseGridStep(scalePxPerM: number): number {
  const targetPx = 80;
  const rawStep = targetPx / Math.max(4, scalePxPerM);
  const steps = [0.5, 1, 2, 5, 10, 20, 50];
  for (const s of steps) {
    if (s >= rawStep) return s;
  }
  return 50;
}

function numOrFallback(val: string, fallback: number): number {
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function optionalNum(val: string): number | undefined {
  if (val.trim() === '') return undefined;
  const n = Number(val);
  return Number.isFinite(n) ? n : undefined;
}

export function PilePlanStudioView({
  joints,
  frames,
  sections,
  results,
  fallbackLoadKN = 500,
  defaultConcreteGrade = 30,
  defaultSteelGrade = 500,
  onExportTakeoff,
}: PilePlanStudioViewProps) {
  const modelPoints = useMemo(() => {
    try {
      return extractPileLoadPointsFromModel(joints, frames, sections, results, fallbackLoadKN);
    } catch {
      return [];
    }
  }, [joints, frames, sections, results, fallbackLoadKN]);

  const modelPointsKey = useMemo(
    () =>
      modelPoints
        .map(
          (p) =>
            `${p.id}:${p.x_m.toFixed(2)},${p.z_m.toFixed(2)},${p.compressionKN.toFixed(0)},${p.tensionKN.toFixed(0)}`
        )
        .join('|'),
    [modelPoints]
  );

  const [customPoints, setCustomPoints] = useState<PileLoadPoint[]>([]);
  const loadPoints = useMemo(() => [...modelPoints, ...customPoints], [modelPoints, customPoints]);

  const initialCenter = useMemo(() => computePointsCenter(modelPoints), []);
  const [settings, setSettings] = useState<PileSettings>(() => ({
    ...createDefaultPileSettings(),
    capConcreteGrade: Math.max(20, defaultConcreteGrade),
    steelGrade: Math.max(250, defaultSteelGrade),
  }));
  const [boreholes, setBoreholes] = useState<Borehole[]>(() =>
    createDefaultIndianBoreholes(initialCenter.cx, initialCenter.cz)
  );
  const [proposals, setProposals] = useState<PileCapProposal[]>([]);
  const [isManualEdit, setIsManualEdit] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [hasSyncedOnce, setHasSyncedOnce] = useState(false);
  const [optBanner, setOptBanner] = useState<{ text: string; tone: 'pass' | 'warn' | 'fail' } | null>(null);
  const [optResult, setOptResult] = useState<PilePlanOptimizationResult | null>(null);
  const [pileMarks, setPileMarks] = useState<Record<string, string>>({});
  const [drivingRecords, setDrivingRecords] = useState<DrivingRecord[]>([]);
  const [qcOptions, setQcOptions] = useState<DrivingQCOptions>({
    sizeTolMm: 25,
    sizeTolPct: 5,
    tipLevelTolM: 0.5,
    minFinalSetBlowsPer250mm: 15,
    maxEndTrendDropPct: 25,
    expectedEnergyKJ: 60,
    energyTolPct: 15,
    peerTipTolPct: 10,
    minPeerCount: 3,
  });
  const [qcEvaluatedVersion, setQcEvaluatedVersion] = useState(0);

  const [numberingOpts, setNumberingOpts] = useState<PileNumberingOptions>({
    primaryAxis: 'X',
    ascX: true,
    ascZ: true,
    bandTolM: 0.75,
    mode: 'Renumber',
    prefix: 'P-',
    suffix: '',
    startNum: 1,
    padWidth: 2,
  });

  const [selectedGroupKey, setSelectedGroupKey] = useState<string | null>(null);
  const [selectedBoreholeId, setSelectedBoreholeId] = useState<string | null>(
    () => boreholes[0]?.id ?? null
  );
  const [rightTab, setRightTab] = useState<RightTab>('Inspect');

  // Layer toggles
  const [showBoreholes, setShowBoreholes] = useState(true);
  const [showLinks, setShowLinks] = useState(true);
  const [showGabriel, setShowGabriel] = useState(true);
  const [showGroups, setShowGroups] = useState(true);
  const [showMarks, setShowMarks] = useState(true);
  const [showQcHalos, setShowQcHalos] = useState(false);
  const [direction, setDirection] = useState<DirectionFilter>('Compression');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const planSvgRef = useRef<SVGSVGElement | null>(null);

  // Status toast
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const notify = useCallback((msg: string) => {
    setToastMsg(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 3200);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  const updateSettingsManual = useCallback(
    (updater: (prev: PileSettings) => PileSettings) => {
      setSettings(updater);
      setIsManualEdit(true);
      setHasSyncedOnce(true);
    },
    []
  );

  // Auto-run 2-phase optimizer on mount and when structural model load points change
  const lastAutoOptSigRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastAutoOptSigRef.current === modelPointsKey) return;
    lastAutoOptSigRef.current = modelPointsKey;

    if (loadPoints.length === 0) {
      setProposals([]);
      setOptResult(null);
      setSelectedGroupKey(null);
      return;
    }

    // User modification is 1st priority: keep any manual proposals locked during re-sync
    const seedProposals = isManualEdit ? proposals.map((p) => ({ ...p, locked: true })) : [];
    const res = optimizePilePlan(loadPoints, boreholes, settings, seedProposals);
    setOptResult(res);
    setProposals(res.proposals);
    setSelectedGroupKey((prev) =>
      prev && res.proposals.some((p) => p.groupKey === prev)
        ? prev
        : res.proposals[0]?.groupKey ?? null
    );
    setPileMarks((prev) =>
      Object.keys(prev).length > 0
        ? prev
        : assignPileMarks(res.evaluatedGroups, {
            ...numberingOpts,
            mode: 'Renumber',
            existingMarks: {},
          })
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [modelPointsKey]);

  // Compute effective groups & Gabriel edges reactively
  const effectiveGroupsResult = useMemo(
    () => computeEffectiveGroups(loadPoints, settings),
    [loadPoints, settings]
  );

  // Build reactive EvaluatedPileCapGroup[] from current proposals, boreholes & settings
  const evaluatedGroups: EvaluatedPileCapGroup[] = useMemo(() => {
    if (loadPoints.length === 0) return [];
    const ptById = new Map<string, PileLoadPoint>(loadPoints.map((p) => [p.id, p]));
    const propByKey = new Map<string, PileCapProposal>(proposals.map((p) => [p.groupKey, p]));

    return effectiveGroupsResult.groups
      .map((grp, idx) => {
        const members = grp.loadPointIds
          .map((id) => ptById.get(id))
          .filter((p): p is PileLoadPoint => Boolean(p));
        if (members.length === 0) return null;

        const existing = propByKey.get(grp.groupKey);
        const proposal: PileCapProposal = existing
          ? { ...existing, loadPointIds: grp.loadPointIds }
          : {
              id: `CAP-${idx + 1}`,
              groupKey: grp.groupKey,
              loadPointIds: grp.loadPointIds,
              pileCount: Math.min(20, Math.max(1, members.length * 2)),
              quarterTurns: 0,
              sizeMm: 600,
              shape: 'Round',
              pileType: 'BoredCastInSitu',
              tipDepthM: 15,
              spacingFactor: settings.spacingFactor || 3.0,
              locked: false,
            };

        return evaluatePileCapGroup(proposal, members, boreholes, settings);
      })
      .filter((g): g is EvaluatedPileCapGroup => Boolean(g));
  }, [loadPoints, proposals, effectiveGroupsResult, boreholes, settings]);

  // Keep selectedGroupKey valid
  useEffect(() => {
    if (evaluatedGroups.length === 0) {
      if (selectedGroupKey !== null) setSelectedGroupKey(null);
      return;
    }
    if (!selectedGroupKey || !evaluatedGroups.some((g) => g.proposal.groupKey === selectedGroupKey)) {
      setSelectedGroupKey(evaluatedGroups[0].proposal.groupKey);
    }
  }, [evaluatedGroups, selectedGroupKey]);

  const selectedGroup = useMemo(
    () => evaluatedGroups.find((g) => g.proposal.groupKey === selectedGroupKey) ?? null,
    [evaluatedGroups, selectedGroupKey]
  );

  const selectedBorehole = useMemo(
    () => boreholes.find((b) => b.id === selectedBoreholeId) ?? boreholes[0] ?? null,
    [boreholes, selectedBoreholeId]
  );

  // QC evaluation (recomputes whenever records, groups, options or explicit button click change)
  const qcSummary = useMemo(() => {
    void qcEvaluatedVersion;
    return evaluateDrivingRecords(drivingRecords, evaluatedGroups, boreholes, qcOptions);
  }, [drivingRecords, evaluatedGroups, boreholes, qcOptions, qcEvaluatedVersion]);

  const qcByLocation = useMemo(() => {
    const map = new Map<string, EvaluatedDrivingRecord>();
    for (const r of qcSummary.records) {
      map.set(r.locationId, r);
    }
    return map;
  }, [qcSummary]);

  // KPI metrics
  const kpis = useMemo(() => {
    const capCount = evaluatedGroups.length;
    const totalPiles = evaluatedGroups.reduce((s, g) => s + g.piles.length, 0);
    const failing = evaluatedGroups.filter((g) => g.status === 'FAIL').length;
    const distinctSizes = new Set(evaluatedGroups.map((g) => g.proposal.sizeMm));
    const distinctTips = new Set(
      evaluatedGroups.map((g) => Number(g.proposal.tipDepthM.toFixed(2)))
    );
    const totalCostINR = evaluatedGroups.reduce((s, g) => s + g.costINR, 0);
    return {
      capCount,
      totalPiles,
      failing,
      distinctSizes: distinctSizes.size,
      distinctTips: distinctTips.size,
      totalCostINR,
    };
  }, [evaluatedGroups]);

  // Flat list of all evaluated piles (for Numbering & DrivingQC)
  const allPilesFlat = useMemo(
    () =>
      evaluatedGroups.flatMap((g) =>
        g.piles.map((p) => ({
          pile: p,
          group: g,
          mark: pileMarks[p.locationId] || p.locationId,
        }))
      ),
    [evaluatedGroups, pileMarks]
  );

  const buildTakeoffFromGroups = useCallback(
    (
      groups: EvaluatedPileCapGroup[],
      totalCostOverride?: number,
      manualFlag: boolean = isManualEdit,
      silent: boolean = false
    ): PilePlanTakeoffPayload => {
      let pileConcreteVol = 0;
      let capConcreteVol = 0;
      let excavationVol = 0;
      let formworkArea = 0;
      let pccVol = 0;
      let pileConcreteINR = 0;
      let pileDrillingINR = 0;
      let pileRebarINR = 0;
      let capConcreteINR = 0;
      let capRebarINR = 0;
      let excavationINR = 0;
      let totalDrillM = 0;
      let totalPiles = 0;
      let maxCapDepthMm = 600;
      let minCapDepthMm = Infinity;
      let maxCapBarDiaMm = 16;
      let maxPunchStress = 0;
      let minPunchLimit = Infinity;
      const bbsRows: FoundationBbsRow[] = [];
      let pileRebarBbsKg = 0;
      let capRebarBbsKg = 0;
      const pileSchedule: NonNullable<PilePlanTakeoffPayload['pileSchedule']> = [];
      const checksPool: { label: string; demand: string; limit: string; status: 'PASS' | 'FAIL' | 'WARN'; ratio: number }[] = [];

      for (const g of groups) {
        pileConcreteVol += g.cost.pileConcreteVolM3;
        capConcreteVol += g.cost.capConcreteVolM3;
        excavationVol += g.cost.excavationM3;
        pileConcreteINR += g.cost.pileConcreteINR;
        pileDrillingINR += g.cost.pileDrillingINR;
        pileRebarINR += g.cost.pileRebarINR;
        capConcreteINR += g.cost.capConcreteINR;
        capRebarINR += g.cost.capRebarINR;
        excavationINR += g.cost.excavationINR;
        const pCount = g.piles.length || g.proposal.pileCount;
        totalPiles += pCount;
        const pLen = Math.max(1.0, g.proposal.tipDepthM - settings.cutOffLevelM);
        totalDrillM += pCount * Math.max(0.5, pLen);

        const cd = g.capDesign;
        const capDepthM = cd.capDepthMm / 1000;
        formworkArea += 2 * (cd.capLengthX_m + cd.capWidthZ_m) * capDepthM;
        pccVol += (cd.capLengthX_m + 0.3) * (cd.capWidthZ_m + 0.3) * 0.1;
        maxCapDepthMm = Math.max(maxCapDepthMm, cd.capDepthMm);
        minCapDepthMm = Math.min(minCapDepthMm, cd.capDepthMm);
        maxCapBarDiaMm = Math.max(maxCapBarDiaMm, cd.barDiaX_mm, cd.barDiaZ_mm);

        const capPunch = Math.max(cd.colPunchingStress_MPa, cd.pilePunchingStress_MPa);
        const capPunchLim = Math.min(cd.colPunchingLimit_MPa, cd.pilePunchingLimit_MPa);
        if (capPunch >= maxPunchStress) {
          maxPunchStress = capPunch;
          minPunchLimit = Math.min(minPunchLimit, capPunchLim);
        }

        const unitWtX = ((Math.PI * cd.barDiaX_mm * cd.barDiaX_mm) / 4 / 1e6) * 7850;
        const unitWtZ = ((Math.PI * cd.barDiaZ_mm * cd.barDiaZ_mm) / 4 / 1e6) * 7850;
        const hookLegM = Math.max(0.2, capDepthM - 0.15);
        const cntX = Math.max(2, Math.ceil((cd.capWidthZ_m * 1000) / Math.max(50, cd.barSpacingX_mm)) + 1);
        const cntZ = Math.max(2, Math.ceil((cd.capLengthX_m * 1000) / Math.max(50, cd.barSpacingZ_mm)) + 1);
        const cutX = Math.max(0.5, cd.capLengthX_m - 0.1 + 2 * hookLegM);
        const cutZ = Math.max(0.5, cd.capWidthZ_m - 0.1 + 2 * hookLegM);
        const wtX = cntX * cutX * unitWtX;
        const wtZ = cntZ * cutZ * unitWtZ;
        capRebarBbsKg += wtX + wtZ;
        bbsRows.push({
          mark: `${g.proposal.id}-BX`,
          member: `Cap ${g.proposal.id} Bottom X`,
          shapeCode: 'IS-2502: 41',
          diaMm: cd.barDiaX_mm,
          spacingOrCount: `@${Math.round(cd.barSpacingX_mm)} c/c`,
          cutLengthM: cutX,
          totalCount: cntX,
          totalLengthM: cntX * cutX,
          unitWtKgM: unitWtX,
          totalWeightKg: wtX,
        });
        bbsRows.push({
          mark: `${g.proposal.id}-BZ`,
          member: `Cap ${g.proposal.id} Bottom Z`,
          shapeCode: 'IS-2502: 41',
          diaMm: cd.barDiaZ_mm,
          spacingOrCount: `@${Math.round(cd.barSpacingZ_mm)} c/c`,
          cutLengthM: cutZ,
          totalCount: cntZ,
          totalLengthM: cntZ * cutZ,
          unitWtKgM: unitWtZ,
          totalWeightKg: wtZ,
        });

        // Cap top distribution mesh (IS 456 Cl. 26.5.2.1 min reinforcement / tie mat)
        const topDia = 12;
        const topSpcMm = 200;
        const topUw = ((Math.PI * topDia * topDia) / 4 / 1e6) * 7850;
        const topCntX = Math.max(2, Math.ceil((cd.capWidthZ_m * 1000) / topSpcMm) + 1);
        const topCntZ = Math.max(2, Math.ceil((cd.capLengthX_m * 1000) / topSpcMm) + 1);
        const topCutX = Math.max(0.5, cd.capLengthX_m - 0.1 + 0.3);
        const topCutZ = Math.max(0.5, cd.capWidthZ_m - 0.1 + 0.3);
        const wtTopX = topCntX * topCutX * topUw;
        const wtTopZ = topCntZ * topCutZ * topUw;
        capRebarBbsKg += wtTopX + wtTopZ;
        bbsRows.push({
          mark: `${g.proposal.id}-TX`,
          member: `Cap ${g.proposal.id} Top Dist X`,
          shapeCode: 'IS-2502: 20',
          diaMm: topDia,
          spacingOrCount: `@${topSpcMm} c/c`,
          cutLengthM: topCutX,
          totalCount: topCntX,
          totalLengthM: topCntX * topCutX,
          unitWtKgM: topUw,
          totalWeightKg: wtTopX,
        });
        bbsRows.push({
          mark: `${g.proposal.id}-TZ`,
          member: `Cap ${g.proposal.id} Top Dist Z`,
          shapeCode: 'IS-2502: 20',
          diaMm: topDia,
          spacingOrCount: `@${topSpcMm} c/c`,
          cutLengthM: topCutZ,
          totalCount: topCntZ,
          totalLengthM: topCntZ * topCutZ,
          unitWtKgM: topUw,
          totalWeightKg: wtTopZ,
        });

        // Pile main longitudinal reinforcement cage
        const pAreaMm2 =
          g.proposal.shape === 'Square'
            ? g.proposal.sizeMm * g.proposal.sizeMm
            : (Math.PI * g.proposal.sizeMm * g.proposal.sizeMm) / 4;
        const minPct = g.proposal.pileType === 'PrecastSquare' ? 0.008 : 0.004;
        const mainDia = g.proposal.sizeMm >= 750 ? 20 : 16;
        const mainBarArea = (Math.PI * mainDia * mainDia) / 4;
        const barsPerPile = Math.max(6, Math.ceil((minPct * pAreaMm2) / mainBarArea));
        const mainCutLen = pLen + 0.75; // embedment + anchorage into cap
        const mainUw = ((Math.PI * mainDia * mainDia) / 4 / 1e6) * 7850;
        const totalMainCount = barsPerPile * pCount;
        const wtMain = totalMainCount * mainCutLen * mainUw;
        pileRebarBbsKg += wtMain;
        bbsRows.push({
          mark: `${g.proposal.id}-PM`,
          member: `Cap ${g.proposal.id} Pile Main Cage`,
          shapeCode: 'IS-2502: 24',
          diaMm: mainDia,
          spacingOrCount: `${barsPerPile}x${pCount} Nos`,
          cutLengthM: mainCutLen,
          totalCount: totalMainCount,
          totalLengthM: totalMainCount * mainCutLen,
          unitWtKgM: mainUw,
          totalWeightKg: wtMain,
        });

        // Pile spiral / lateral links
        const tieDia = g.proposal.sizeMm >= 750 ? 10 : 8;
        const tieUw = ((Math.PI * tieDia * tieDia) / 4 / 1e6) * 7850;
        const tiesPerPile = Math.ceil(pLen / 0.15) + 1;
        const dCore = Math.max(0.15, g.proposal.sizeMm / 1000 - 0.1);
        const tieCutLen =
          g.proposal.shape === 'Square' ? 4 * dCore + 0.16 : Math.PI * dCore + 0.16;
        const totalTieCount = tiesPerPile * pCount;
        const wtTies = totalTieCount * tieCutLen * tieUw;
        pileRebarBbsKg += wtTies;
        bbsRows.push({
          mark: `${g.proposal.id}-PT`,
          member: `Cap ${g.proposal.id} Pile Spiral/Ties`,
          shapeCode: 'IS-2502: 61',
          diaMm: tieDia,
          spacingOrCount: '@150 c/c',
          cutLengthM: tieCutLen,
          totalCount: totalTieCount,
          totalLengthM: totalTieCount * tieCutLen,
          unitWtKgM: tieUw,
          totalWeightKg: wtTies,
        });

        // Column-to-cap starter dowels (prevents duplicate dowels in projectReportEngine)
        const dowelDia = 16;
        const dowelUw = ((Math.PI * dowelDia * dowelDia) / 4 / 1e6) * 7850;
        const colsInCap = Math.max(1, g.members.length);
        const dowelsPerCol = 8;
        const totalDowels = colsInCap * dowelsPerCol;
        const dowelCutLen = Math.max(1.2, capDepthM - 0.1 + 0.85);
        const wtDowels = totalDowels * dowelCutLen * dowelUw;
        capRebarBbsKg += wtDowels;
        bbsRows.push({
          mark: `${g.proposal.id}-SD`,
          member: `Cap ${g.proposal.id} Starter Dowels`,
          shapeCode: 'IS-2502: 24',
          diaMm: dowelDia,
          spacingOrCount: `${dowelsPerCol}x${colsInCap} Nos`,
          cutLengthM: dowelCutLen,
          totalCount: totalDowels,
          totalLengthM: totalDowels * dowelCutLen,
          unitWtKgM: dowelUw,
          totalWeightKg: wtDowels,
        });

        const maxComp = g.piles.reduce((m, p) => Math.max(m, p.compressionDemandKN), 0);
        const maxTens = g.piles.reduce((m, p) => Math.max(m, p.tensionDemandKN), 0);
        pileSchedule.push({
          groupId: g.proposal.id,
          pileCount: pCount,
          pileDiaMm: g.proposal.sizeMm,
          pileLengthM: Number(pLen.toFixed(1)),
          capSizeM: `${cd.capLengthX_m.toFixed(2)}×${cd.capWidthZ_m.toFixed(2)}`,
          capDepthMm: Math.round(cd.capDepthMm),
          maxCompKN: Number(maxComp.toFixed(1)),
          maxTensKN: Number(maxTens.toFixed(1)),
          status: g.status === 'FAIL' ? 'FAIL' : 'PASS',
        });

        for (const ck of g.checks) {
          checksPool.push({
            label: `${g.proposal.id}: ${ck.label}`,
            demand: `${ck.demand.toFixed(ck.unit === 'MPa' || ck.unit === 'm' ? 2 : 1)} ${ck.unit}`,
            limit: `${ck.capacity.toFixed(ck.unit === 'MPa' || ck.unit === 'm' ? 2 : 1)} ${ck.unit}`,
            status: ck.status,
            ratio: Number.isFinite(ck.ratio) ? ck.ratio : 0,
          });
        }
      }

      const bbsRebarSum = bbsRows.reduce((s, r) => s + r.totalWeightKg, 0);
      const pileRate = pileRebarBbsKg > 0 && pileRebarINR > 0 ? pileRebarINR / Math.max(1, groups.reduce((s, g) => s + g.cost.pileRebarKg, 0)) : 78;
      const capRate = capRebarBbsKg > 0 && capRebarINR > 0 ? capRebarINR / Math.max(1, groups.reduce((s, g) => s + g.cost.capRebarKg, 0)) : 78;
      const pileRebarCost = Math.round(pileRebarBbsKg * pileRate);
      const capRebarCost = Math.round(capRebarBbsKg * capRate);

      const capCount = groups.length;
      const boqRows: FoundationBoqRow[] = [
        {
          item: 'Pile Boring / Driving',
          spec: `${totalPiles} piles (IS 2911 Pt 1)`,
          quantity: Number(totalDrillM.toFixed(1)),
          unit: 'm',
          rateINR: totalDrillM > 0 ? Math.round(pileDrillingINR / totalDrillM) : 0,
          amountINR: Math.round(pileDrillingINR),
        },
        {
          item: 'Pile Shaft Concrete',
          spec: 'Tremie / cast-in-situ concrete',
          quantity: Number(pileConcreteVol.toFixed(2)),
          unit: 'm³',
          rateINR: pileConcreteVol > 0 ? Math.round(pileConcreteINR / pileConcreteVol) : 0,
          amountINR: Math.round(pileConcreteINR),
        },
        {
          item: `Pile Reinforcement (Fe${settings.steelGrade})`,
          spec: 'Main cage + helical/lateral ties',
          quantity: Number(pileRebarBbsKg.toFixed(1)),
          unit: 'kg',
          rateINR: Math.round(pileRate),
          amountINR: pileRebarCost,
        },
        {
          item: 'Pile Cap Excavation',
          spec: 'Pit excavation incl. cut-off dressing',
          quantity: Number(excavationVol.toFixed(2)),
          unit: 'm³',
          rateINR: excavationVol > 0 ? Math.round(excavationINR / excavationVol) : 0,
          amountINR: Math.round(excavationINR),
        },
        {
          item: `Pile Cap Concrete (M${settings.capConcreteGrade})`,
          spec: `${capCount} caps per IS 456:2000`,
          quantity: Number(capConcreteVol.toFixed(2)),
          unit: 'm³',
          rateINR: capConcreteVol > 0 ? Math.round(capConcreteINR / capConcreteVol) : 0,
          amountINR: Math.round(capConcreteINR),
        },
        {
          item: `Pile Cap Reinforcement (Fe${settings.steelGrade})`,
          spec: 'Bottom main mats, top dist. & starter dowels',
          quantity: Number(capRebarBbsKg.toFixed(1)),
          unit: 'kg',
          rateINR: Math.round(capRate),
          amountINR: capRebarCost,
        },
        {
          item: 'PCC Blinding (M10)',
          spec: '100 mm levelling course under pile caps',
          quantity: Number(pccVol.toFixed(2)),
          unit: 'm³',
          rateINR: 5200,
          amountINR: Math.round(pccVol * 5200),
        },
        {
          item: 'Pile Cap Formwork',
          spec: 'Vertical side shuttering for pile caps',
          quantity: Number(formworkArea.toFixed(2)),
          unit: 'm²',
          rateINR: 480,
          amountINR: Math.round(formworkArea * 480),
        },
      ];
      const totalCostINR = totalCostOverride ?? boqRows.reduce((s, r) => s + r.amountINR, 0);
      const anyFail = groups.some((g) => g.status === 'FAIL');
      const uniqueSizes = Array.from(new Set(groups.map((g) => g.proposal.sizeMm))).sort((a, b) => a - b);
      const uniqueLengths = Array.from(
        new Set(groups.map((g) => Number(Math.max(1, g.proposal.tipDepthM - settings.cutOffLevelM).toFixed(1))))
      ).sort((a, b) => a - b);

      checksPool.sort((a, b) => {
        const sRank = (st: 'PASS' | 'FAIL' | 'WARN') => (st === 'FAIL' ? 0 : st === 'WARN' ? 1 : 2);
        return sRank(a.status) - sRank(b.status) || b.ratio - a.ratio;
      });
      const checksSummary = checksPool.slice(0, 18).map(({ label, demand, limit, status }) => ({
        label,
        demand,
        limit,
        status,
      }));

      const firstCd = groups[0]?.capDesign;
      const mainSteelText = firstCd
        ? `Cap Bot X T${firstCd.barDiaX_mm}@${Math.round(firstCd.barSpacingX_mm)}, Z T${firstCd.barDiaZ_mm}@${Math.round(firstCd.barSpacingZ_mm)} + Pile Cages`
        : 'Per Pile Schedule';

      return {
        module: 'Pile Plan Studio',
        capCount,
        totalPiles,
        concreteVol_m3: pileConcreteVol + capConcreteVol,
        pileConcreteVol_m3: pileConcreteVol,
        capConcreteVol_m3: capConcreteVol,
        excavationVol_m3: excavationVol,
        formworkArea_m2: formworkArea,
        pccVol_m3: pccVol,
        rebarWeightKg: bbsRebarSum,
        totalCostINR,
        summary: `${capCount} pile caps, ${totalPiles} piles${manualFlag ? ' (Manual Override)' : ''} — ${formatINR(totalCostINR)} · ${anyFail ? 'FAIL' : 'PASS'}`,
        boqRows,
        bbsRows,
        foundationTypeLabel: 'IS 2911 Pile Foundation',
        designStatus: anyFail ? 'FAIL' : 'PASS',
        isManualEdit: manualFlag,
        silent,
        keyDimensions: [
          { label: 'Pile Caps / Piles', value: `${capCount} caps / ${totalPiles} piles` },
          { label: 'Pile Sizes', value: uniqueSizes.length ? uniqueSizes.map((d) => `${d} mm`).join(', ') : '—' },
          { label: 'Pile Lengths', value: uniqueLengths.length ? uniqueLengths.map((l) => `${l} m`).join(', ') : '—' },
          {
            label: 'Cap Depth Range',
            value:
              capCount > 0
                ? minCapDepthMm === maxCapDepthMm
                  ? `${Math.round(maxCapDepthMm)} mm`
                  : `${Math.round(minCapDepthMm)}–${Math.round(maxCapDepthMm)} mm`
                : '—',
          },
          { label: 'Cut-Off Level', value: `${settings.cutOffLevelM.toFixed(2)} m` },
          { label: 'Grades', value: `M${settings.capConcreteGrade} / Fe${settings.steelGrade}` },
        ],
        checksSummary,
        pileSchedule,
        designMetrics: {
          concreteGrade: settings.capConcreteGrade,
          steelGrade: settings.steelGrade,
          depthMm: Math.round(maxCapDepthMm),
          punchingStressMPa: Number(maxPunchStress.toFixed(2)),
          punchingLimitMPa: Number.isFinite(minPunchLimit) ? Number(minPunchLimit.toFixed(2)) : undefined,
          rebarDiaMm: Math.round(maxCapBarDiaMm),
          mainSteelText,
        },
        modelSync: {
          foundationType: 'Pile',
          depthMm: Math.round(maxCapDepthMm),
          fck: Math.round(settings.capConcreteGrade),
          rebarDia: Math.round(maxCapBarDiaMm),
        },
      };
    },
    [isManualEdit, settings.capConcreteGrade, settings.cutOffLevelM, settings.steelGrade]
  );

  // Automatic debounced live sync to main Structural Report after any manual edit or prior sync
  useEffect(() => {
    if (!onExportTakeoff || !autoSync || (!isManualEdit && !hasSyncedOnce) || evaluatedGroups.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      onExportTakeoff(buildTakeoffFromGroups(evaluatedGroups, kpis.totalCostINR, isManualEdit, true));
    }, 350);
    return () => window.clearTimeout(timer);
  }, [onExportTakeoff, autoSync, isManualEdit, hasSyncedOnce, evaluatedGroups, kpis.totalCostINR, buildTakeoffFromGroups]);

  // Run optimizer handler
  const handleOptimize = useCallback(() => {
    if (loadPoints.length === 0) {
      notify('Add at least one load point or model support before optimizing.');
      return;
    }
    const beforeFail = evaluatedGroups.filter((g) => g.status === 'FAIL').length;
    const beforeCost = kpis.totalCostINR;
    const res = optimizePilePlan(loadPoints, boreholes, settings, proposals);
    setOptResult(res);
    setProposals(res.proposals);
    const anyUnlockedManual = proposals.some((p) => p.locked);
    if (!anyUnlockedManual) {
      setIsManualEdit(false);
    }
    const afterFail = res.evaluatedGroups.filter((g) => g.status === 'FAIL').length;
    if (res.evaluatedGroups.length > 0) {
      setPileMarks((prev) =>
        assignPileMarks(res.evaluatedGroups, {
          ...numberingOpts,
          mode: Object.keys(prev).length > 0 ? 'Fill' : 'Renumber',
          existingMarks: prev,
        })
      );
      setHasSyncedOnce(true);
      if (onExportTakeoff) {
        onExportTakeoff(buildTakeoffFromGroups(res.evaluatedGroups, res.totalCostINR, anyUnlockedManual, false));
      }
    }
    const unsolvedCount = res.unsolvedGroupKeys.length;
    if (afterFail > 0 || unsolvedCount > 0) {
      setOptBanner({
        tone: 'fail',
        text: `Optimizer finished with ${afterFail} failing cap(s) (${beforeFail} → ${afterFail} FAIL). Increase max pile count/depth/borehole strata or unlock constrained caps.`,
      });
    } else {
      setOptBanner({
        tone: 'pass',
        text: `Optimized: ${beforeFail} → 0 FAIL · ${res.summary.groupCount} caps, ${res.summary.totalPiles} piles · ${formatINRCompact(beforeCost)} → ${formatINRCompact(res.totalCostINR)} (Synced to Report).`,
      });
    }
    const deltaPct =
      res.optimalCostRefINR > 0
        ? ((res.totalCostINR - res.optimalCostRefINR) / res.optimalCostRefINR) * 100
        : 0;
    notify(
      `Optimized ${res.summary.groupCount} cap(s), ${res.summary.totalPiles} piles (${beforeFail}→${afterFail} FAIL) — ${formatINRCompact(res.totalCostINR)} (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}% vs ref)`
    );
  }, [buildTakeoffFromGroups, evaluatedGroups, kpis.totalCostINR, loadPoints, boreholes, settings, proposals, numberingOpts, notify, onExportTakeoff]);

  // Update a single group's proposal field
  const updateSelectedProposal = useCallback(
    (patch: Partial<PileCapProposal>, markManual = true) => {
      if (!selectedGroup) return;
      const key = selectedGroup.proposal.groupKey;
      if (markManual) {
        setIsManualEdit(true);
        setHasSyncedOnce(true);
      }
      setProposals((prev) => {
        const exists = prev.some((p) => p.groupKey === key);
        if (!exists) {
          return [...prev, { ...selectedGroup.proposal, ...patch }];
        }
        return prev.map((p) => (p.groupKey === key ? { ...p, ...patch } : p));
      });
    },
    [selectedGroup]
  );

  const updateSelectedCapOverride = useCallback(
    (patch: { capDepthMm?: number; capLengthX_m?: number; capWidthZ_m?: number } | null) => {
      if (!selectedGroup) return;
      if (patch === null) {
        updateSelectedProposal(
          {
            manualCapDepthMm: undefined,
            manualCapLengthX_m: undefined,
            manualCapWidthZ_m: undefined,
          },
          false
        );
        return;
      }
      const nextPatch: Partial<PileCapProposal> = {};
      if (patch.capDepthMm !== undefined) nextPatch.manualCapDepthMm = patch.capDepthMm;
      if (patch.capLengthX_m !== undefined) nextPatch.manualCapLengthX_m = patch.capLengthX_m;
      if (patch.capWidthZ_m !== undefined) nextPatch.manualCapWidthZ_m = patch.capWidthZ_m;
      updateSelectedProposal(nextPatch, true);
    },
    [selectedGroup, updateSelectedProposal]
  );

  // Add custom load point
  const handleAddCustomPoint = useCallback(() => {
    const idx = customPoints.length + 1;
    const base = computePointsCenter(loadPoints);
    const offsetX = ((idx - 1) % 3) * 5.0 - (loadPoints.length === 0 ? 5 : 0);
    const offsetZ = Math.floor((idx - 1) / 3) * 5.0;
    const newPt: PileLoadPoint = {
      id: `PT-C${idx}`,
      jointId: `CUSTOM-${idx}`,
      name: `Custom C${idx}`,
      x_m: Number((base.cx + (loadPoints.length === 0 ? 0 : offsetX + 4)).toFixed(2)),
      z_m: Number((base.cz + offsetZ).toFixed(2)),
      compressionKN: fallbackLoadKN > 0 ? Math.round(fallbackLoadKN * 1.4) : 750,
      tensionKN: 45,
      shearXKN: 32,
      shearZKN: 24,
      momentXKNm: 40,
      momentZKNm: 55,
      colB_m: 0.45,
      colH_m: 0.45,
    };
    const nextPoints = [...loadPoints, newPt];
    setCustomPoints((prev) => [...prev, newPt]);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
    const res = optimizePilePlan(nextPoints, boreholes, settings, proposals);
    setOptResult(res);
    setProposals(res.proposals);
    const grp = res.evaluatedGroups.find((g) => g.proposal.loadPointIds.includes(newPt.id));
    if (grp) setSelectedGroupKey(grp.proposal.groupKey);
    notify(`Added ${newPt.name} (${newPt.compressionKN} kN) at (${newPt.x_m}, ${newPt.z_m}) m`);
  }, [customPoints.length, loadPoints, fallbackLoadKN, boreholes, settings, proposals, notify]);

  const handleDeleteCustomPoint = useCallback(
    (ptId: string) => {
      setCustomPoints((prev) => prev.filter((p) => p.id !== ptId));
      setIsManualEdit(true);
      setHasSyncedOnce(true);
      notify(`Removed custom point ${ptId}`);
    },
    [notify]
  );

  const handleResetFromModel = useCallback(() => {
    setCustomPoints([]);
    setIsManualEdit(false);
    setOptBanner(null);
    const center = computePointsCenter(modelPoints);
    const seededBh = createDefaultIndianBoreholes(center.cx, center.cz);
    const freshSettings: PileSettings = {
      ...createDefaultPileSettings(),
      capConcreteGrade: Math.max(20, defaultConcreteGrade),
      steelGrade: Math.max(250, defaultSteelGrade),
    };
    setBoreholes(seededBh);
    setSelectedBoreholeId(seededBh[0]?.id ?? null);
    setSettings(freshSettings);
    setDrivingRecords([]);
    if (modelPoints.length > 0) {
      const res = optimizePilePlan(modelPoints, seededBh, freshSettings, []);
      setOptResult(res);
      setProposals(res.proposals);
      setSelectedGroupKey(res.proposals[0]?.groupKey ?? null);
      setPileMarks(
        assignPileMarks(res.evaluatedGroups, {
          ...numberingOpts,
          mode: 'Renumber',
          existingMarks: {},
        })
      );
      if (hasSyncedOnce && onExportTakeoff) {
        onExportTakeoff(buildTakeoffFromGroups(res.evaluatedGroups, res.totalCostINR, false, true));
      }
      notify(`Reset from structural model (${modelPoints.length} support point(s))`);
    } else {
      setProposals([]);
      setOptResult(null);
      setPileMarks({});
      setSelectedGroupKey(null);
      notify('Reset to empty model — click "+ Add Point" to test piles');
    }
  }, [modelPoints, defaultConcreteGrade, defaultSteelGrade, numberingOpts, notify, hasSyncedOnce, onExportTakeoff, buildTakeoffFromGroups]);

  const handleExportCSV = useCallback(() => {
    if (evaluatedGroups.length === 0) {
      notify('No evaluated piles to export.');
      return;
    }
    const csv = exportPilePlanCSV(evaluatedGroups, pileMarks);
    downloadTextFile('tensora-pile-plan.csv', csv, 'text/csv;charset=utf-8');
    notify('Exported tensora-pile-plan.csv');
  }, [evaluatedGroups, pileMarks, notify]);

  const handleExportDXF = useCallback(() => {
    if (evaluatedGroups.length === 0 && boreholes.length === 0) {
      notify('Nothing to export to DXF.');
      return;
    }
    const dxf = exportPilePlanDXF(evaluatedGroups, boreholes, pileMarks);
    downloadTextFile('tensora-pile-plan.dxf', dxf, 'application/dxf;charset=utf-8');
    notify('Exported tensora-pile-plan.dxf (AutoCAD R12)');
  }, [evaluatedGroups, boreholes, pileMarks, notify]);

  const buildPileAggregates = useCallback(() => {
    let pileConcreteVol = 0;
    let pileRebarKg = 0;
    let capConcreteVol = 0;
    let capRebarKg = 0;
    let excavationVol = 0;
    let pileConcreteINR = 0;
    let pileDrillingINR = 0;
    let pileRebarINR = 0;
    let capConcreteINR = 0;
    let capRebarINR = 0;
    let excavationINR = 0;
    let totalDrillM = 0;
    let pccVol = 0;

    for (const g of evaluatedGroups) {
      pileConcreteVol += g.cost.pileConcreteVolM3;
      pileRebarKg += g.cost.pileRebarKg;
      capConcreteVol += g.cost.capConcreteVolM3;
      capRebarKg += g.cost.capRebarKg;
      excavationVol += g.cost.excavationM3;
      pileConcreteINR += g.cost.pileConcreteINR;
      pileDrillingINR += g.cost.pileDrillingINR;
      pileRebarINR += g.cost.pileRebarINR;
      capConcreteINR += g.cost.capConcreteINR;
      capRebarINR += g.cost.capRebarINR;
      excavationINR += g.cost.excavationINR;
      totalDrillM +=
        g.piles.length * Math.max(0.5, g.proposal.tipDepthM - settings.cutOffLevelM);
      pccVol += (g.capDesign.capLengthX_m + 0.3) * (g.capDesign.capWidthZ_m + 0.3) * 0.1;
    }

    const boqRows: FoundationBoqRow[] = [
      {
        item: 'Pile Boring / Driving',
        spec: `${kpis.totalPiles} piles (IS 2911 Pt 1)`,
        quantity: Number(totalDrillM.toFixed(1)),
        unit: 'm',
        rateINR: totalDrillM > 0 ? Math.round(pileDrillingINR / totalDrillM) : 0,
        amountINR: Math.round(pileDrillingINR),
      },
      {
        item: 'Pile Shaft Concrete',
        spec: `Tremie / cast-in-situ concrete`,
        quantity: Number(pileConcreteVol.toFixed(2)),
        unit: 'm³',
        rateINR: pileConcreteVol > 0 ? Math.round(pileConcreteINR / pileConcreteVol) : 0,
        amountINR: Math.round(pileConcreteINR),
      },
      {
        item: `Pile Reinforcement (Fe${settings.steelGrade})`,
        spec: 'Main cage + helical/lateral ties',
        quantity: Number(pileRebarKg.toFixed(1)),
        unit: 'kg',
        rateINR: pileRebarKg > 0 ? Math.round(pileRebarINR / pileRebarKg) : 0,
        amountINR: Math.round(pileRebarINR),
      },
      {
        item: 'Pile Cap Excavation',
        spec: 'Pit excavation incl. cut-off dressing',
        quantity: Number(excavationVol.toFixed(2)),
        unit: 'm³',
        rateINR: excavationVol > 0 ? Math.round(excavationINR / excavationVol) : 0,
        amountINR: Math.round(excavationINR),
      },
      {
        item: 'PCC Blinding (M10/M15)',
        spec: '100 mm levelling course beneath pile caps',
        quantity: Number(pccVol.toFixed(2)),
        unit: 'm³',
        rateINR: 5200,
        amountINR: Math.round(pccVol * 5200),
      },
      {
        item: `Pile Cap Concrete (M${settings.capConcreteGrade})`,
        spec: `${kpis.capCount} caps per IS 456:2000`,
        quantity: Number(capConcreteVol.toFixed(2)),
        unit: 'm³',
        rateINR: capConcreteVol > 0 ? Math.round(capConcreteINR / capConcreteVol) : 0,
        amountINR: Math.round(capConcreteINR),
      },
      {
        item: `Pile Cap Reinforcement (Fe${settings.steelGrade})`,
        spec: 'Bottom main mats, top dist. & hangers',
        quantity: Number(capRebarKg.toFixed(1)),
        unit: 'kg',
        rateINR: capRebarKg > 0 ? Math.round(capRebarINR / capRebarKg) : 0,
        amountINR: Math.round(capRebarINR),
      },
    ];

    return {
      pileConcreteVol,
      capConcreteVol,
      concreteVol: pileConcreteVol + capConcreteVol,
      excavationVol,
      rebarWeightKg: pileRebarKg + capRebarKg,
      boqRows,
    };
  }, [evaluatedGroups, kpis.capCount, kpis.totalPiles, settings.capConcreteGrade, settings.cutOffLevelM, settings.steelGrade]);

  const handleExportReportPdf = useCallback(() => {
    if (evaluatedGroups.length === 0) {
      notify('No evaluated pile caps to include in report.');
      return;
    }
    const agg = buildPileAggregates();
    const checks: FoundationCheckRow[] = [];
    const bbsRows: FoundationBbsRow[] = [];
    const notes: string[] = [];

    for (const g of evaluatedGroups) {
      const cd = g.capDesign;
      const shapeSym = g.proposal.shape === 'Square' ? '□' : 'Ø';
      notes.push(
        `Cap ${g.proposal.id}: ${g.proposal.pileCount}×${shapeSym}${g.proposal.sizeMm} ${PILE_TYPE_LABELS[g.proposal.pileType]} | Tip ${g.proposal.tipDepthM.toFixed(1)}m | Cap ${cd.capLengthX_m.toFixed(2)}×${cd.capWidthZ_m.toFixed(2)}×${(cd.capDepthMm / 1000).toFixed(2)}m | Gov BH ${g.governingCapacity.boreholeName} | Qa,comp=${g.governingCapacity.allowableCompressionKN.toFixed(0)} kN, Qa,tens=${g.governingCapacity.allowableTensionKN.toFixed(0)} kN, Qa,lat=${g.governingCapacity.allowableLateralKN.toFixed(1)} kN | MaxU: C=${(g.maxCompUtilization * 100).toFixed(0)}%, T=${(g.maxTensUtilization * 100).toFixed(0)}%, L=${(g.maxLatUtilization * 100).toFixed(0)}% | ${g.status}.`
      );

      for (const ck of g.checks) {
        checks.push({
          category: g.proposal.id,
          name: `${g.proposal.id} — ${ck.label}`,
          clause: ck.code,
          demand: `${ck.demand.toFixed(ck.unit === 'MPa' || ck.unit === 'm' ? 2 : 1)} ${ck.unit}`,
          capacity: `${ck.capacity.toFixed(ck.unit === 'MPa' || ck.unit === 'm' ? 2 : 1)} ${ck.unit}`,
          ratio: Number.isFinite(ck.ratio) ? ck.ratio : 0,
          status: ck.status,
          note: ck.note,
        });
      }

      const unitWtX = ((Math.PI * cd.barDiaX_mm * cd.barDiaX_mm) / 4 / 1e6) * 7850;
      const unitWtZ = ((Math.PI * cd.barDiaZ_mm * cd.barDiaZ_mm) / 4 / 1e6) * 7850;
      const cntX = Math.max(2, Math.ceil((cd.capWidthZ_m * 1000) / Math.max(50, cd.barSpacingX_mm)) + 1);
      const cntZ = Math.max(2, Math.ceil((cd.capLengthX_m * 1000) / Math.max(50, cd.barSpacingZ_mm)) + 1);
      const cutX = Math.max(0.5, cd.capLengthX_m + 0.5);
      const cutZ = Math.max(0.5, cd.capWidthZ_m + 0.5);
      bbsRows.push({
        mark: `${g.proposal.id}-BX`,
        member: `Cap ${g.proposal.id} Bottom X`,
        shapeCode: 'IS-2502: 21',
        diaMm: cd.barDiaX_mm,
        spacingOrCount: `@${Math.round(cd.barSpacingX_mm)} c/c`,
        cutLengthM: cutX,
        totalCount: cntX,
        totalLengthM: cntX * cutX,
        unitWtKgM: unitWtX,
        totalWeightKg: cntX * cutX * unitWtX,
      });
      bbsRows.push({
        mark: `${g.proposal.id}-BZ`,
        member: `Cap ${g.proposal.id} Bottom Z`,
        shapeCode: 'IS-2502: 21',
        diaMm: cd.barDiaZ_mm,
        spacingOrCount: `@${Math.round(cd.barSpacingZ_mm)} c/c`,
        cutLengthM: cutZ,
        totalCount: cntZ,
        totalLengthM: cntZ * cutZ,
        unitWtKgM: unitWtZ,
        totalWeightKg: cntZ * cutZ * unitWtZ,
      });
      if (cd.topDistSteelKg > 0) {
        const uw10 = ((Math.PI * 10 * 10) / 4 / 1e6) * 7850;
        const topLen = cd.topDistSteelKg / uw10;
        bbsRows.push({
          mark: `${g.proposal.id}-TD`,
          member: `Cap ${g.proposal.id} Top Distribution Mat`,
          shapeCode: 'IS-2502: 00',
          diaMm: 10,
          spacingOrCount: '@200 c/c (both ways)',
          cutLengthM: Math.max(0.5, cd.capLengthX_m - 0.15),
          totalCount: Math.max(2, Math.round(topLen / Math.max(0.5, cd.capLengthX_m - 0.15))),
          totalLengthM: topLen,
          unitWtKgM: uw10,
          totalWeightKg: cd.topDistSteelKg,
        });
      }
      if (cd.hangerSteelKg > 0) {
        const uw12 = ((Math.PI * 12 * 12) / 4 / 1e6) * 7850;
        const hLen = cd.hangerSteelKg / uw12;
        bbsRows.push({
          mark: `${g.proposal.id}-HG`,
          member: `Cap ${g.proposal.id} Side-Face & Hanger Ties`,
          shapeCode: 'IS-2502: 51',
          diaMm: 12,
          spacingOrCount: `${Math.max(2, Math.floor(cd.capDepthMm / 250))} perimeter layers`,
          cutLengthM: Math.max(1.0, 2 * (cd.capLengthX_m + cd.capWidthZ_m)),
          totalCount: Math.max(2, Math.round(hLen / Math.max(1.0, 2 * (cd.capLengthX_m + cd.capWidthZ_m)))),
          totalLengthM: hLen,
          unitWtKgM: uw12,
          totalWeightKg: cd.hangerSteelKg,
        });
      }
      if (g.cost.pileRebarKg > 0) {
        const uw16 = ((Math.PI * 16 * 16) / 4 / 1e6) * 7850;
        const pLen = g.cost.pileRebarKg / uw16;
        const pileLenM = Math.max(1.0, g.proposal.tipDepthM - settings.cutOffLevelM + 0.6);
        bbsRows.push({
          mark: `${g.proposal.id}-PC`,
          member: `Pile Cage & Links (${g.piles.length} piles incl. starter dowels)`,
          shapeCode: 'IS-2502: 00',
          diaMm: 16,
          spacingOrCount: `${g.piles.length} cages`,
          cutLengthM: pileLenM,
          totalCount: Math.max(1, Math.round(pLen / pileLenM)),
          totalLengthM: pLen,
          unitWtKgM: uw16,
          totalWeightKg: g.cost.pileRebarKg,
        });
      }
    }

    const schedulePreviewLimit = 60;
    const pileScheduleLines = allPilesFlat.slice(0, schedulePreviewLimit).map(
      ({ pile, group, mark }) =>
        `${mark} (${group.proposal.id}, ${group.proposal.shape === 'Square' ? '□' : 'Ø'}${group.proposal.sizeMm}, L=${(group.proposal.tipDepthM - settings.cutOffLevelM).toFixed(1)}m) @ (${pile.x_m.toFixed(2)}, ${pile.z_m.toFixed(2)})m — Pc=${pile.compressionDemandKN.toFixed(0)}kN (${(pile.compUtilization * 100).toFixed(0)}%), Pt=${pile.tensionDemandKN.toFixed(0)}kN (${(pile.tensUtilization * 100).toFixed(0)}%), H=${pile.lateralDemandKN.toFixed(1)}kN`
    );
    if (pileScheduleLines.length > 0) {
      notes.push(
        `Pile Schedule (${pileScheduleLines.length}${allPilesFlat.length > schedulePreviewLimit ? ` of ${allPilesFlat.length}` : ''} piles): ${pileScheduleLines.join(' | ')}`
      );
    }

    const overallStatus: 'PASS' | 'FAIL' | 'WARN' =
      kpis.failing > 0 ? 'FAIL' : evaluatedGroups.some((g) => g.status === 'WARN') ? 'WARN' : 'PASS';

    openPrintableFoundationReport({
      title: 'Pile Foundation Plan & IS 2911 Design Report',
      projectCode: 'IS2911-PILE-PLAN',
      preparedBy: 'Tensora Foundation Studio',
      dateStr: new Date().toISOString().slice(0, 10),
      moduleType: 'Pile Plan Studio',
      codesApplied: ['IS 2911 (Pt 1 / Sec 1–4):2010', 'IS 2911 (Pt 4):2013', 'IS 456:2000', 'IS 2502:1963', 'SP 34:1987'],
      geometrySummary: [
        { label: 'Pile Caps', value: String(kpis.capCount) },
        { label: 'Total Piles', value: String(kpis.totalPiles) },
        { label: 'Distinct Sizes', value: `${kpis.distinctSizes} (${Array.from(new Set(evaluatedGroups.map((g) => g.proposal.sizeMm))).join(', ')} mm)` },
        { label: 'Distinct Tip Depths', value: `${kpis.distinctTips}` },
        { label: 'Cut-Off Level (COL)', value: `${settings.cutOffLevelM.toFixed(2)} m` },
        { label: 'Boreholes / Sounding', value: `${boreholes.length} BH (${settings.soundingAlgo})` },
      ],
      inputsTable: [
        { param: 'Cap Concrete / Steel Grade', value: `M${settings.capConcreteGrade} / Fe${settings.steelGrade}` },
        { param: 'Spacing Factor', value: settings.spacingFactor.toFixed(2), unit: '× D' },
        { param: 'FOS (Compression / Tension)', value: `${settings.fosCompression} / ${settings.fosTension}` },
        { param: 'Lateral Head Condition', value: settings.lateralHeadCondition },
        { param: 'Max Lateral Deflection', value: String(settings.maxLateralDeflMm), unit: 'mm' },
        { param: 'Tension / NSF Enabled', value: `${settings.includeTension ? 'Yes' : 'No'} / ${settings.includeNegativeSkinFriction ? 'Yes' : 'No'}` },
      ],
      kpis: [
        { label: 'Overall Status', value: overallStatus, status: overallStatus },
        { label: 'Caps / Piles', value: `${kpis.capCount} / ${kpis.totalPiles}` },
        { label: 'Failing Caps', value: String(kpis.failing), status: kpis.failing > 0 ? 'FAIL' : 'PASS' },
        { label: 'Total Concrete', value: `${agg.concreteVol.toFixed(2)} m³` },
        { label: 'Total Steel', value: `${Math.round(agg.rebarWeightKg)} kg` },
        { label: 'Estimated Cost', value: formatINR(kpis.totalCostINR) },
      ],
      checks,
      bbsRows,
      boqRows: agg.boqRows,
      notes,
      svgHtml: planSvgRef.current?.outerHTML,
    });
    notify('Opened printable pile foundation calculation report');
  }, [allPilesFlat, boreholes.length, buildPileAggregates, evaluatedGroups, kpis, notify, settings]);

  const handleExportTakeoff = useCallback(() => {
    if (!onExportTakeoff) return;
    setHasSyncedOnce(true);
    onExportTakeoff(buildTakeoffFromGroups(evaluatedGroups, kpis.totalCostINR, isManualEdit, false));
    notify(`Synced pile plan (${kpis.capCount} caps, ${kpis.totalPiles} piles${isManualEdit ? ', Manual' : ''}) to Structural Report`);
  }, [buildTakeoffFromGroups, evaluatedGroups, isManualEdit, kpis.capCount, kpis.totalPiles, kpis.totalCostINR, notify, onExportTakeoff]);

  const pileScene3D = useMemo(
    () => ({
      type: 'piles' as const,
      caps: evaluatedGroups.map((g) => ({
        id: g.proposal.id,
        x_m: g.centroidX,
        z_m: g.centroidZ,
        L_m: g.capDesign.capLengthX_m,
        B_m: g.capDesign.capWidthZ_m,
        D_mm: g.capDesign.capDepthMm,
        colB_mm: Math.max(...g.members.map((m) => m.colB_m * 1000), 400),
        colH_mm: Math.max(...g.members.map((m) => m.colH_m * 1000), 400),
        piles: g.piles.map((p) => {
          const util =
            direction === 'Compression'
              ? Math.max(p.compUtilization, p.latUtilization)
              : Math.max(p.tensUtilization, p.latUtilization);
          return {
            id: pileMarks[p.locationId] || p.locationId,
            x_m: p.x_m,
            z_m: p.z_m,
            diaMm: g.proposal.sizeMm,
            lengthM: Math.max(1.0, g.proposal.tipDepthM - settings.cutOffLevelM),
            shape: g.proposal.shape,
            bulbDiaMm:
              g.proposal.pileType === 'UnderReamed'
                ? (g.option.bulbDiaMm ?? g.proposal.sizeMm * 2.5)
                : undefined,
            ratio: util,
          };
        }),
      })),
      boreholes: boreholes.map((bh) => ({
        id: bh.id,
        x_m: bh.x_m,
        z_m: bh.z_m,
        gwtDepthM: bh.gwtDepthM,
        layers: bh.layers.map((l) => ({
          topDepthM: l.topDepthM,
          bottomDepthM: l.bottomDepthM,
          soilType: l.soilType,
        })),
      })),
    }),
    [boreholes, direction, evaluatedGroups, pileMarks, settings.cutOffLevelM]
  );

  // Borehole editing helpers
  const handleAddBorehole = useCallback(() => {
    const num = boreholes.length + 1;
    const center = computePointsCenter(loadPoints);
    const preset = buildPresetBoreholeProfile('alluvial', `bh${Date.now()}`);
    const angle = (num * Math.PI) / 2.3;
    const radius = 10;
    const newBh: Borehole = {
      id: `BH-${num}`,
      name: `BH-${num} (Alluvial)`,
      x_m: Number((center.cx + Math.cos(angle) * radius).toFixed(2)),
      z_m: Number((center.cz + Math.sin(angle) * radius).toFixed(2)),
      groundLevelM: 0,
      gwtDepthM: preset.gwtDepthM,
      layers: preset.layers,
    };
    setBoreholes((prev) => [...prev, newBh]);
    setSelectedBoreholeId(newBh.id);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
    setRightTab('Boreholes');
    notify(`Added ${newBh.id} at (${newBh.x_m}, ${newBh.z_m}) m`);
  }, [boreholes.length, loadPoints, notify]);

  const handleDeleteBorehole = useCallback(
    (bhId: string) => {
      setBoreholes((prev) => {
        const next = prev.filter((b) => b.id !== bhId);
        if (selectedBoreholeId === bhId) {
          setSelectedBoreholeId(next[0]?.id ?? null);
        }
        return next;
      });
      setProposals((prev) =>
        prev.map((p) =>
          p.manualBoreholeIds
            ? { ...p, manualBoreholeIds: p.manualBoreholeIds.filter((id) => id !== bhId) }
            : p
        )
      );
      setIsManualEdit(true);
      setHasSyncedOnce(true);
      notify(`Deleted borehole ${bhId}`);
    },
    [selectedBoreholeId, notify]
  );

  const updateSelectedBorehole = useCallback(
    (updater: (bh: Borehole) => Borehole) => {
      if (!selectedBorehole) return;
      setBoreholes((prev) => prev.map((b) => (b.id === selectedBorehole.id ? updater(b) : b)));
      setIsManualEdit(true);
      setHasSyncedOnce(true);
    },
    [selectedBorehole]
  );

  const applyBoreholePreset = useCallback(
    (preset: BoreholePresetKey) => {
      if (!selectedBorehole) return;
      const p = buildPresetBoreholeProfile(preset, `${selectedBorehole.id}-${Date.now()}`);
      updateSelectedBorehole((bh) => ({
        ...bh,
        name: `${bh.id} (${p.label})`,
        gwtDepthM: p.gwtDepthM,
        layers: p.layers,
      }));
      notify(`Applied "${p.label}" stratigraphy to ${selectedBorehole.id}`);
    },
    [selectedBorehole, updateSelectedBorehole, notify]
  );

  // Numbering handler
  const handleApplyNumbering = useCallback(() => {
    const next = assignPileMarks(evaluatedGroups, {
      ...numberingOpts,
      existingMarks: pileMarks,
    });
    setPileMarks(next);
    notify(
      numberingOpts.mode === 'Clear'
        ? 'Cleared all pile marks'
        : `Applied ${numberingOpts.mode} numbering to ${Object.keys(next).length} pile(s)`
    );
  }, [evaluatedGroups, numberingOpts, pileMarks, notify]);

  // Driving QC handlers
  const handleLoadSampleDrivingLogs = useCallback(() => {
    if (allPilesFlat.length === 0) {
      notify('No piles available to populate sample driving logs.');
      return;
    }
    const sample: DrivingRecord[] = allPilesFlat.map(({ pile, group, mark }, idx) => {
      const tip = group.proposal.tipDepthM;
      const size = group.proposal.sizeMm;
      const isShort = idx === 2 && allPilesFlat.length >= 4;
      const isSoftSet = idx === 4 && allPilesFlat.length >= 6;
      const isMinorDrop = idx === 1 && allPilesFlat.length >= 3;
      return {
        pileMark: mark,
        locationId: pile.locationId,
        measuredSizeMm: isShort ? size - 40 : size,
        measuredTipLevelM: isShort
          ? Number((tip - 1.8).toFixed(2))
          : Number((tip + ((idx % 3) - 1) * 0.15).toFixed(2)),
        finalSetBlowsPer250mm: isSoftSet ? 10 : 18 + (idx % 6) * 2,
        endTrendDropPct: isMinorDrop ? 28 : 8 + (idx % 4) * 3,
        energyKJ: isSoftSet ? 44 : 58 + (idx % 3) * 2,
        remarks: isShort
          ? 'Refusal met early; check rock lens'
          : isSoftSet
          ? 'Low final set observed'
          : 'Routine installation',
      };
    });
    setDrivingRecords(sample);
    setShowQcHalos(true);
    setQcEvaluatedVersion((v) => v + 1);
    notify(`Loaded ${sample.length} sample driving/integrity log(s)`);
  }, [allPilesFlat, notify]);

  const handleAddDrivingRecord = useCallback(() => {
    const first = allPilesFlat[0];
    if (!first) {
      notify('No piles available to add a driving record.');
      return;
    }
    setDrivingRecords((prev) => [
      ...prev,
      {
        pileMark: first.mark,
        locationId: first.pile.locationId,
        measuredSizeMm: first.group.proposal.sizeMm,
        measuredTipLevelM: first.group.proposal.tipDepthM,
        finalSetBlowsPer250mm: 20,
        endTrendDropPct: 10,
        energyKJ: qcOptions.expectedEnergyKJ ?? 60,
      },
    ]);
  }, [allPilesFlat, qcOptions.expectedEnergyKJ, notify]);

  // -------------------------------------------------------------------------
  // Interactive SVG Pan / Zoom Canvas State
  // -------------------------------------------------------------------------
  const canvasWrapRef = useRef<HTMLDivElement | null>(null);
  const [canvasSize, setCanvasSize] = useState({ width: 800, height: 560 });
  const [view, setView] = useState({ centerX: 0, centerZ: 0, scale: 36 });
  const [hoverTip, setHoverTip] = useState<HoverTooltip | null>(null);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    startX: number;
    startY: number;
    origCX: number;
    origCZ: number;
  }>({ active: false, moved: false, startX: 0, startY: 0, origCX: 0, origCZ: 0 });

  useEffect(() => {
    const el = canvasWrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r && r.width > 40 && r.height > 40) {
        setCanvasSize({ width: r.width, height: r.height });
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const fitViewToContent = useCallback(() => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const expand = (x: number, z: number) => {
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    };

    for (const grp of evaluatedGroups) {
      expand(grp.centroidX - grp.capDesign.capLengthX_m * 0.5, grp.centroidZ - grp.capDesign.capWidthZ_m * 0.5);
      expand(grp.centroidX + grp.capDesign.capLengthX_m * 0.5, grp.centroidZ + grp.capDesign.capWidthZ_m * 0.5);
    }
    for (const p of loadPoints) expand(p.x_m, p.z_m);
    if (showBoreholes) {
      for (const bh of boreholes) {
        expand(bh.x_m - 1, bh.z_m - 1);
        expand(bh.x_m + 1, bh.z_m + 1);
      }
    }

    if (!Number.isFinite(minX)) {
      setView({ centerX: 0, centerZ: 0, scale: 36 });
      return;
    }

    const spanX = Math.max(4, maxX - minX + 3.0);
    const spanZ = Math.max(4, maxZ - minZ + 3.0);
    const padFactor = 0.82;
    const scale = Math.max(
      8,
      Math.min(180, Math.min((canvasSize.width * padFactor) / spanX, (canvasSize.height * padFactor) / spanZ))
    );
    setView({
      centerX: (minX + maxX) * 0.5,
      centerZ: (minZ + maxZ) * 0.5,
      scale,
    });
  }, [evaluatedGroups, loadPoints, boreholes, showBoreholes, canvasSize.width, canvasSize.height]);

  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (didInitialFitRef.current) return;
    if (canvasSize.width <= 100) return;
    if (evaluatedGroups.length > 0 || boreholes.length > 0) {
      fitViewToContent();
      didInitialFitRef.current = true;
    }
  }, [evaluatedGroups.length, boreholes.length, canvasSize.width, fitViewToContent]);

  const toScreenX = useCallback(
    (x_m: number) => (x_m - view.centerX) * view.scale + canvasSize.width * 0.5,
    [view.centerX, view.scale, canvasSize.width]
  );
  const toScreenY = useCallback(
    (z_m: number) => (z_m - view.centerZ) * view.scale + canvasSize.height * 0.5,
    [view.centerZ, view.scale, canvasSize.height]
  );

  const handleWheel = useCallback(
    (e: React.WheelEvent<SVGSVGElement>) => {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14;
      setView((prev) => {
        const nextScale = Math.max(6, Math.min(260, prev.scale * factor));
        const wx = (mx - canvasSize.width * 0.5) / prev.scale + prev.centerX;
        const wz = (my - canvasSize.height * 0.5) / prev.scale + prev.centerZ;
        return {
          scale: nextScale,
          centerX: wx - (mx - canvasSize.width * 0.5) / nextScale,
          centerZ: wz - (my - canvasSize.height * 0.5) / nextScale,
        };
      });
    },
    [canvasSize.width, canvasSize.height]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      dragRef.current = {
        active: true,
        moved: false,
        startX: e.clientX,
        startY: e.clientY,
        origCX: view.centerX,
        origCZ: view.centerZ,
      };
    },
    [view.centerX, view.centerZ]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent<SVGSVGElement>) => {
      if (!dragRef.current.active) return;
      const dx = e.clientX - dragRef.current.startX;
      const dy = e.clientY - dragRef.current.startY;
      if (Math.hypot(dx, dy) > 3) dragRef.current.moved = true;
      setView((prev) => ({
        ...prev,
        centerX: dragRef.current.origCX - dx / prev.scale,
        centerZ: dragRef.current.origCZ - dy / prev.scale,
      }));
    },
    []
  );

  const handlePointerUp = useCallback((e: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current.active) {
      dragRef.current.active = false;
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore if not captured
      }
    }
  }, []);

  const zoomBy = useCallback((factor: number) => {
    setView((prev) => ({
      ...prev,
      scale: Math.max(6, Math.min(260, prev.scale * factor)),
    }));
  }, []);

  // Grid line calculation
  const gridData = useMemo(() => {
    const step = chooseGridStep(view.scale);
    const minWorldX = view.centerX - canvasSize.width / (2 * view.scale);
    const maxWorldX = view.centerX + canvasSize.width / (2 * view.scale);
    const minWorldZ = view.centerZ - canvasSize.height / (2 * view.scale);
    const maxWorldZ = view.centerZ + canvasSize.height / (2 * view.scale);
    const xs: number[] = [];
    const zs: number[] = [];
    for (let x = Math.floor(minWorldX / step) * step; x <= maxWorldX; x += step) xs.push(x);
    for (let z = Math.floor(minWorldZ / step) * step; z <= maxWorldZ; z += step) zs.push(z);
    return { step, xs, zs };
  }, [view, canvasSize]);

  const pointById = useMemo(
    () => new Map<string, PileLoadPoint>(loadPoints.map((p) => [p.id, p])),
    [loadPoints]
  );

  const activeEdgeSet = useMemo(() => {
    const s = new Set<string>();
    for (const e of effectiveGroupsResult.activeEdges) {
      const k = e.fromId < e.toId ? `${e.fromId}\0${e.toId}` : `${e.toId}\0${e.fromId}`;
      s.add(k);
    }
    return s;
  }, [effectiveGroupsResult.activeEdges]);

  const pileSizeChoices = useMemo(() => {
    if (!selectedGroup) return [...INDIAN_PILE_DIAMETERS_MM];
    if (selectedGroup.proposal.pileType === 'PrecastSquare') {
      return [...INDIAN_PRECAST_SQUARE_MM];
    }
    if (selectedGroup.proposal.pileType === 'UnderReamed') {
      return [300, 400, 450, 500, 600];
    }
    return [...INDIAN_PILE_DIAMETERS_MM];
  }, [selectedGroup]);

  const optDeltaPct = useMemo(() => {
    if (!optResult || optResult.optimalCostRefINR <= 0) return null;
    return ((optResult.totalCostINR - optResult.optimalCostRefINR) / optResult.optimalCostRefINR) * 100;
  }, [optResult]);

  const scaleBarMeters = useMemo(() => {
    const candidates = [0.5, 1, 2, 5, 10, 20];
    for (const c of candidates) {
      if (c * view.scale >= 55) return c;
    }
    return 20;
  }, [view.scale]);

  return (
    <div className="w-full h-full flex flex-col bg-[#F3F3F3] text-slate-800 select-none overflow-hidden text-[11px]">
      {/* ================= TOP STUDIO RIBBON ================= */}
      <div className="bg-white border-b border-[#D1D1D1] px-2.5 py-1.5 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
        {/* Left: Primary Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1.5 pr-2 mr-1 border-r border-[#D1D1D1]">
            <Anchor className="w-4 h-4 text-[#004A99]" />
            <span className="font-bold text-[12px] text-[#004A99] tracking-tight">
              Pile Plan Studio
            </span>
          </div>

          <button
            onClick={handleOptimize}
            className="flex items-center gap-1 px-2.5 py-1 rounded bg-[#004A99] hover:bg-[#003b7a] text-white font-semibold text-[11px] transition-colors cursor-pointer"
            title="Run 2-phase minimum-cost + spatial coherence optimizer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Optimize Plan
          </button>

          {optResult && (
            <div
              className="flex items-center gap-1 px-2 py-0.5 rounded border border-[#D1D1D1] bg-[#F8FAFC] font-mono text-[10px]"
              title="Reference minimum cost vs coherent optimized total cost"
            >
              <span className="text-slate-500">Ref {formatINRCompact(optResult.optimalCostRefINR)}</span>
              <span className="text-slate-400">→</span>
              <span className="font-bold text-[#004A99]">{formatINRCompact(optResult.totalCostINR)}</span>
              {optDeltaPct !== null && (
                <span
                  className={`px-1 rounded font-semibold ${
                    optDeltaPct <= 5.01
                      ? 'bg-emerald-50 text-emerald-700'
                      : 'bg-amber-50 text-amber-700'
                  }`}
                >
                  {optDeltaPct >= 0 ? '+' : ''}
                  {optDeltaPct.toFixed(1)}%
                </span>
              )}
            </div>
          )}

          <button
            onClick={() => setRightTab('Numbering')}
            className="flex items-center gap-1 px-2 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#7BAAF7] hover:text-[#004A99] font-medium cursor-pointer"
          >
            <Hash className="w-3 h-3" />
            Auto-Number
          </button>

          <button
            onClick={handleExportCSV}
            className="flex items-center gap-1 px-2 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#7BAAF7] hover:text-[#004A99] font-medium cursor-pointer"
          >
            <FileSpreadsheet className="w-3 h-3" />
            Export CSV
          </button>

          <button
            onClick={handleExportDXF}
            className="flex items-center gap-1 px-2 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#7BAAF7] hover:text-[#004A99] font-medium cursor-pointer"
          >
            <Download className="w-3 h-3" />
            Export DXF
          </button>

          <button
            onClick={handleExportReportPdf}
            className="flex items-center gap-1 px-2 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#7BAAF7] hover:text-[#004A99] font-medium cursor-pointer"
            title="Open A4 printable pile design report with checks, BOQ & schedule"
          >
            <FileText className="w-3 h-3" />
            Report (PDF)
          </button>

          {onExportTakeoff && (
            <>
              <button
                onClick={handleExportTakeoff}
                className={`flex items-center gap-1 px-2.5 py-1 rounded border font-semibold cursor-pointer ${
                  isManualEdit
                    ? 'border-emerald-600 bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                }`}
                title="Sync active pile plan quantities, BOQ, BBS & schedule to main Structural Report"
              >
                <PackageCheck className="w-3 h-3" />
                Sync to Report
              </button>
              <label
                className="flex items-center gap-1 px-1.5 py-1 rounded border border-[#D1D1D1] bg-[#FAFAFA] text-[10px] font-semibold text-slate-700 cursor-pointer"
                title="Automatically re-sync manual edits to the main Structural Report"
              >
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => setAutoSync(e.target.checked)}
                  className="accent-[#004A99]"
                />
                Auto-Sync
              </label>
            </>
          )}

          {isManualEdit && (
            <span className="flex items-center gap-1 px-2 py-0.5 rounded border border-amber-300 bg-amber-50 text-amber-800 text-[10px] font-bold">
              Manual Override Active
            </span>
          )}

          <div className="h-4 w-px bg-[#D1D1D1] mx-0.5" />

          <button
            onClick={handleAddCustomPoint}
            className="flex items-center gap-1 px-2 py-1 rounded border border-dashed border-[#004A99] bg-[#E8F0FE]/60 hover:bg-[#E8F0FE] text-[#004A99] font-medium cursor-pointer"
            title="Add a custom column load point to test pile layouts"
          >
            <Plus className="w-3 h-3" />
            Add Custom Point
          </button>

          <button
            onClick={handleResetFromModel}
            className="flex items-center gap-1 px-2 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] text-slate-600 font-medium cursor-pointer"
            title="Clear manual overrides and reload auto-optimized piles from structural model"
          >
            <RefreshCw className="w-3 h-3" />
            Reset to Auto
          </button>
        </div>

        {/* Right: KPI Strip */}
        <div className="flex flex-wrap items-center gap-1.5">
          {[
            { label: 'Caps', value: String(kpis.capCount), tone: 'text-slate-800' },
            { label: 'Total Piles', value: String(kpis.totalPiles), tone: 'text-slate-800' },
            {
              label: 'Failing',
              value: String(kpis.failing),
              tone: kpis.failing > 0 ? 'text-rose-600 font-bold' : 'text-emerald-700',
            },
            { label: 'Distinct Ø', value: String(kpis.distinctSizes), tone: 'text-slate-800' },
            { label: 'Distinct Tips', value: String(kpis.distinctTips), tone: 'text-slate-800' },
            { label: 'Total Cost', value: formatINR(kpis.totalCostINR), tone: 'text-[#004A99] font-bold' },
          ].map((kpi) => (
            <div
              key={kpi.label}
              className="flex items-center gap-1 px-2 py-0.5 bg-[#F8FAFC] border border-[#D1D1D1] rounded"
            >
              <span className="text-[9.5px] uppercase tracking-wide text-slate-500 font-medium">
                {kpi.label}
              </span>
              <span className={`font-mono text-[11px] font-semibold ${kpi.tone}`}>{kpi.value}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Sub-Ribbon: Layer Toggles + Direction */}
      <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 flex-shrink-0">
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 mr-1 flex items-center gap-1">
            <Layers className="w-3 h-3" /> Layers:
          </span>
          {(
            [
              { label: 'Boreholes', active: showBoreholes, toggle: () => setShowBoreholes((v) => !v) },
              { label: 'Links', active: showLinks, toggle: () => setShowLinks((v) => !v) },
              { label: 'Gabriel', active: showGabriel, toggle: () => setShowGabriel((v) => !v) },
              { label: 'Groups', active: showGroups, toggle: () => setShowGroups((v) => !v) },
              { label: 'Marks', active: showMarks, toggle: () => setShowMarks((v) => !v) },
              { label: 'QC Halos', active: showQcHalos, toggle: () => setShowQcHalos((v) => !v) },
            ] as const
          ).map((layer) => (
            <button
              key={layer.label}
              onClick={layer.toggle}
              className={`px-2 py-0.5 rounded border text-[10.5px] font-medium transition-colors cursor-pointer ${
                layer.active
                  ? 'bg-[#E8F0FE] border-[#7BAAF7] text-[#004A99]'
                  : 'bg-white border-[#D1D1D1] text-slate-500 hover:bg-[#F3F3F3]'
              }`}
            >
              {layer.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          <div className="inline-flex rounded border border-[#D1D1D1] overflow-hidden bg-white">
            <button
              onClick={() => setViewMode('2d')}
              className={`px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer flex items-center gap-1 ${
                viewMode === '2d'
                  ? 'bg-[#004A99] text-white'
                  : 'text-slate-600 hover:bg-[#F3F3F3]'
              }`}
            >
              <Layers className="w-3 h-3" />
              2D Plan
            </button>
            <button
              onClick={() => setViewMode('3d')}
              className={`px-2 py-0.5 text-[10.5px] font-semibold border-l border-[#D1D1D1] cursor-pointer flex items-center gap-1 ${
                viewMode === '3d'
                  ? 'bg-[#004A99] text-white'
                  : 'text-slate-600 hover:bg-[#F3F3F3]'
              }`}
            >
              <Box className="w-3 h-3" />
              3D Piles &amp; Strata
            </button>
          </div>
          <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
            Direction:
          </span>
          <div className="inline-flex rounded border border-[#D1D1D1] overflow-hidden bg-white">
            {(['Compression', 'Tension'] as DirectionFilter[]).map((d) => (
              <button
                key={d}
                onClick={() => setDirection(d)}
                className={`px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer ${
                  direction === d
                    ? 'bg-[#004A99] text-white'
                    : 'text-slate-600 hover:bg-[#F3F3F3]'
                }`}
              >
                {d}
              </button>
            ))}
          </div>
          {!results.isAnalyzed && (
            <span className="px-2 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-800 text-[10px] font-medium">
              Unanalyzed — using fallback {fallbackLoadKN} kN
            </span>
          )}
          {toastMsg && (
            <span className="px-2 py-0.5 rounded bg-[#004A99] text-white text-[10px] font-medium shadow-sm">
              {toastMsg}
            </span>
          )}
        </div>
      </div>

      {/* ================= MAIN WORKSPACE ================= */}
      <div className="flex-1 flex flex-col md:flex-row min-h-0 overflow-hidden">
        {/* -------- CENTER INTERACTIVE 2D PLAN / 3D STRATA VIEWPORT -------- */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0 relative bg-[#F8FAFC]">
          <div ref={canvasWrapRef} className="flex-1 relative overflow-hidden">
            {viewMode === '3d' ? (
              <FoundationViewport3D
                scene={pileScene3D}
                height="100%"
                className="rounded-none border-0"
                title={`3D Piles & Borehole Strata (${kpis.capCount} caps · ${kpis.totalPiles} piles · ${boreholes.length} BH)`}
              />
            ) : (
              <>
            <svg
              ref={planSvgRef}
              width={canvasSize.width}
              height={canvasSize.height}
              viewBox={`0 0 ${canvasSize.width} ${canvasSize.height}`}
              preserveAspectRatio="xMidYMid meet"
              className="block w-full h-full cursor-grab active:cursor-grabbing"
              onWheel={handleWheel}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerLeave={() => {
                setHoverTip(null);
              }}
            >
              <defs>
                <pattern
                  id="pile-studio-hatch-fail"
                  width="6"
                  height="6"
                  patternTransform="rotate(45 0 0)"
                  patternUnits="userSpaceOnUse"
                >
                  <line x1="0" y1="0" x2="0" y2="6" stroke="#E11D48" strokeWidth="1" opacity="0.25" />
                </pattern>
              </defs>

              {/* Background */}
              <rect x={0} y={0} width={canvasSize.width} height={canvasSize.height} fill="#F8FAFC" />

              {/* Crisp CAD Grid */}
              <g pointerEvents="none">
                {gridData.xs.map((gx) => {
                  const sx = toScreenX(gx);
                  const isMajor = Math.abs(gx) < 1e-6;
                  return (
                    <g key={`gx-${gx}`}>
                      <line
                        x1={sx}
                        y1={0}
                        x2={sx}
                        y2={canvasSize.height}
                        stroke={isMajor ? '#CBD5E1' : '#E2E8F0'}
                        strokeWidth={isMajor ? 1.2 : 0.7}
                      />
                      <text
                        x={sx + 3}
                        y={12}
                        fontSize={9}
                        fill="#64748B"
                        className="font-mono"
                      >
                        {gx.toFixed(gridData.step < 1 ? 1 : 0)}m
                      </text>
                    </g>
                  );
                })}
                {gridData.zs.map((gz) => {
                  const sy = toScreenY(gz);
                  const isMajor = Math.abs(gz) < 1e-6;
                  return (
                    <g key={`gz-${gz}`}>
                      <line
                        x1={0}
                        y1={sy}
                        x2={canvasSize.width}
                        y2={sy}
                        stroke={isMajor ? '#CBD5E1' : '#E2E8F0'}
                        strokeWidth={isMajor ? 1.2 : 0.7}
                      />
                      <text
                        x={4}
                        y={sy - 3}
                        fontSize={9}
                        fill="#64748B"
                        className="font-mono"
                      >
                        {gz.toFixed(gridData.step < 1 ? 1 : 0)}m
                      </text>
                    </g>
                  );
                })}
              </g>

              {/* Gabriel Graph Edges */}
              {showGabriel && (
                <g pointerEvents="none">
                  {effectiveGroupsResult.gabrielEdges.map((edge) => {
                    const a = pointById.get(edge.fromId);
                    const b = pointById.get(edge.toId);
                    if (!a || !b) return null;
                    const pairKey =
                      edge.fromId < edge.toId
                        ? `${edge.fromId}\0${edge.toId}`
                        : `${edge.toId}\0${edge.fromId}`;
                    const isActive = activeEdgeSet.has(pairKey);
                    return (
                      <line
                        key={`gab-${pairKey}`}
                        x1={toScreenX(a.x_m)}
                        y1={toScreenY(a.z_m)}
                        x2={toScreenX(b.x_m)}
                        y2={toScreenY(b.z_m)}
                        stroke={isActive ? '#475569' : '#94A3B8'}
                        strokeWidth={isActive ? 1.4 : 1.0}
                        strokeDasharray={isActive ? '5 3' : '3 4'}
                        opacity={isActive ? 0.75 : 0.45}
                      />
                    );
                  })}
                </g>
              )}

              {/* Effective Group Outlines / Halos */}
              {showGroups && (
                <g pointerEvents="none">
                  {evaluatedGroups.map((grp) => {
                    const isSelected = grp.proposal.groupKey === selectedGroupKey;
                    const isFail = grp.status === 'FAIL';
                    const capW = grp.capDesign.capLengthX_m * view.scale;
                    const capH = grp.capDesign.capWidthZ_m * view.scale;
                    let minX = toScreenX(grp.centroidX) - capW * 0.5;
                    let maxX = toScreenX(grp.centroidX) + capW * 0.5;
                    let minY = toScreenY(grp.centroidZ) - capH * 0.5;
                    let maxY = toScreenY(grp.centroidZ) + capH * 0.5;
                    for (const m of grp.members) {
                      const mx = toScreenX(m.x_m);
                      const my = toScreenY(m.z_m);
                      if (mx < minX) minX = mx;
                      if (mx > maxX) maxX = mx;
                      if (my < minY) minY = my;
                      if (my > maxY) maxY = my;
                    }
                    const pad = Math.max(8, view.scale * 0.35);
                    return (
                      <rect
                        key={`halo-${grp.proposal.groupKey}`}
                        x={minX - pad}
                        y={minY - pad}
                        width={maxX - minX + pad * 2}
                        height={maxY - minY + pad * 2}
                        rx={12}
                        ry={12}
                        fill={
                          isFail
                            ? 'rgba(225, 29, 72, 0.06)'
                            : isSelected
                            ? 'rgba(245, 158, 11, 0.10)'
                            : 'rgba(0, 74, 153, 0.04)'
                        }
                        stroke={isFail ? '#E11D48' : isSelected ? '#F59E0B' : '#93C5FD'}
                        strokeWidth={isSelected ? 2 : 1.1}
                        strokeDasharray={isFail ? '5 3' : isSelected ? 'none' : '4 3'}
                      />
                    );
                  })}
                </g>
              )}

              {/* Borehole Sounding Links */}
              {showLinks && showBoreholes && (
                <g pointerEvents="none">
                  {evaluatedGroups.map((grp) => {
                    const isSelected = grp.proposal.groupKey === selectedGroupKey;
                    const cx = toScreenX(grp.centroidX);
                    const cy = toScreenY(grp.centroidZ);
                    return grp.selectedBoreholes.map((bh) => {
                      const bx = toScreenX(bh.x_m);
                      const by = toScreenY(bh.z_m);
                      const isGov = bh.id === grp.governingBoreholeId;
                      const distM = Math.hypot(bh.x_m - grp.centroidX, bh.z_m - grp.centroidZ);
                      if (!isSelected) {
                        return (
                          <line
                            key={`lnk-${grp.proposal.groupKey}-${bh.id}`}
                            x1={cx}
                            y1={cy}
                            x2={bx}
                            y2={by}
                            stroke="#0891B2"
                            strokeWidth={0.75}
                            strokeDasharray="3 4"
                            opacity={0.18}
                          />
                        );
                      }
                      return (
                        <g key={`lnk-${grp.proposal.groupKey}-${bh.id}`}>
                          <line
                            x1={cx}
                            y1={cy}
                            x2={bx}
                            y2={by}
                            stroke={isGov ? '#0E7490' : '#06B6D4'}
                            strokeWidth={isGov ? 1.8 : 1.25}
                            strokeDasharray="6 3"
                            opacity={0.9}
                          />
                          <rect
                            x={(cx + bx) * 0.5 - 24}
                            y={(cy + by) * 0.5 - 8}
                            width={48}
                            height={15}
                            rx={3}
                            fill="white"
                            stroke={isGov ? '#0E7490' : '#67E8F9'}
                            strokeWidth={0.8}
                          />
                          <text
                            x={(cx + bx) * 0.5}
                            y={(cy + by) * 0.5 + 3}
                            textAnchor="middle"
                            fontSize={9}
                            fontWeight={isGov ? 700 : 500}
                            fill="#0E7490"
                            className="font-mono"
                          >
                            {distM.toFixed(1)}m{isGov ? '*' : ''}
                          </text>
                        </g>
                      );
                    });
                  })}
                </g>
              )}

              {/* Pile Caps, Piles, Columns & Marks */}
              {evaluatedGroups.map((grp) => {
                const isSelected = grp.proposal.groupKey === selectedGroupKey;
                const capW = grp.capDesign.capLengthX_m * view.scale;
                const capH = grp.capDesign.capWidthZ_m * view.scale;
                const cx = toScreenX(grp.centroidX);
                const cy = toScreenY(grp.centroidZ);
                const capLeft = cx - capW * 0.5;
                const capTop = cy - capH * 0.5;
                const sizeM = grp.proposal.sizeMm / 1000;
                const pilePx = Math.max(6, sizeM * view.scale);
                const bulbPx =
                  grp.proposal.pileType === 'UnderReamed'
                    ? ((grp.option.bulbDiaMm ?? grp.proposal.sizeMm * 2.5) / 1000) * view.scale
                    : 0;

                const capStroke =
                  grp.status === 'FAIL'
                    ? '#E11D48'
                    : isSelected
                    ? '#004A99'
                    : grp.status === 'WARN'
                    ? '#D97706'
                    : '#475569';

                const capFill =
                  grp.status === 'FAIL'
                    ? 'url(#pile-studio-hatch-fail)'
                    : isSelected
                    ? '#E8F0FE'
                    : '#FFFFFF';

                return (
                  <g
                    key={`grp-${grp.proposal.groupKey}`}
                    className="cursor-pointer"
                    onClick={(e) => {
                      if (dragRef.current.moved) return;
                      e.stopPropagation();
                      setSelectedGroupKey(grp.proposal.groupKey);
                      setRightTab('Inspect');
                    }}
                    onMouseMove={(e) => {
                      const rect = canvasWrapRef.current?.getBoundingClientRect();
                      if (!rect) return;
                      setHoverTip({
                        x: e.clientX - rect.left + 12,
                        y: e.clientY - rect.top + 12,
                        title: `${grp.proposal.id} · ${grp.proposal.pileCount}×${grp.proposal.shape === 'Square' ? '□' : 'Ø'}${grp.proposal.sizeMm}`,
                        lines: [
                          `${PILE_TYPE_LABELS[grp.proposal.pileType]} · Tip ${grp.proposal.tipDepthM.toFixed(1)}m`,
                          `Cap: ${grp.capDesign.capLengthX_m.toFixed(2)}×${grp.capDesign.capWidthZ_m.toFixed(2)}×${(grp.capDesign.capDepthMm / 1000).toFixed(2)}m`,
                          `Comp U: ${(grp.maxCompUtilization * 100).toFixed(0)}% · Tens U: ${(grp.maxTensUtilization * 100).toFixed(0)}% · Lat U: ${(grp.maxLatUtilization * 100).toFixed(0)}%`,
                          `Gov BH: ${grp.governingCapacity.boreholeName} · Cost: ${formatINR(grp.costINR)}`,
                        ],
                        accent: capStroke,
                      });
                    }}
                    onMouseLeave={() => setHoverTip(null)}
                  >
                    {/* Cap Rectangle */}
                    <rect
                      x={capLeft}
                      y={capTop}
                      width={capW}
                      height={capH}
                      fill={capFill}
                      fillOpacity={grp.status === 'FAIL' ? 1 : isSelected ? 0.85 : 0.9}
                      stroke={capStroke}
                      strokeWidth={isSelected ? 2.4 : 1.4}
                    />

                    {/* Subtle white base behind hatch on FAIL */}
                    {grp.status === 'FAIL' && (
                      <rect
                        x={capLeft}
                        y={capTop}
                        width={capW}
                        height={capH}
                        fill="#FFF1F2"
                        fillOpacity={0.35}
                        stroke="none"
                        pointerEvents="none"
                      />
                    )}

                    {/* Cap Header Tag */}
                    <text
                      x={capLeft + 2}
                      y={capTop - 4}
                      fontSize={9.5}
                      fontWeight={700}
                      fill={isSelected ? '#004A99' : '#334155'}
                      className="font-mono"
                      pointerEvents="none"
                    >
                      {grp.proposal.id} ({grp.proposal.pileCount}×{grp.proposal.shape === 'Square' ? '□' : 'Ø'}
                      {grp.proposal.sizeMm} @ {grp.proposal.tipDepthM.toFixed(1)}m)
                    </text>

                    {/* Locked padlock icon */}
                    {grp.proposal.locked && (
                      <g
                        transform={`translate(${capLeft + capW - 14}, ${capTop + 2})`}
                        pointerEvents="none"
                      >
                        <rect x={0} y={0} width={12} height={12} rx={2} fill="#004A99" />
                        <path
                          d="M3.5 6 V4.5 A2.5 2.5 0 0 1 8.5 4.5 V6"
                          fill="none"
                          stroke="#FFFFFF"
                          strokeWidth={1.1}
                        />
                        <rect x={2.7} y={5.8} width={6.6} height={4.4} rx={0.8} fill="#FFFFFF" />
                      </g>
                    )}

                    {/* Individual Piles */}
                    {grp.piles.map((pile) => {
                      const px = toScreenX(pile.x_m);
                      const py = toScreenY(pile.z_m);
                      const util =
                        direction === 'Compression' ? pile.compUtilization : pile.tensUtilization;
                      const colors = getUtilColor(util);
                      const qcRec = qcByLocation.get(pile.locationId);
                      const qcStyle = qcRec ? QC_STATUS_COLORS[qcRec.status] : QC_STATUS_COLORS.Unassessed;
                      const mark = pileMarks[pile.locationId] || `P${pile.index + 1}`;
                      const hasLatFail = pile.latUtilization > 1.0;

                      return (
                        <g
                          key={pile.locationId}
                          onMouseMove={(e) => {
                            e.stopPropagation();
                            const rect = canvasWrapRef.current?.getBoundingClientRect();
                            if (!rect) return;
                            setHoverTip({
                              x: e.clientX - rect.left + 12,
                              y: e.clientY - rect.top + 12,
                              title: `Pile ${mark} (${grp.proposal.id})`,
                              lines: [
                                `Coord: (${pile.x_m.toFixed(2)}, ${pile.z_m.toFixed(2)}) m`,
                                `P_comp: ${pile.compressionDemandKN.toFixed(1)} kN (U=${(pile.compUtilization * 100).toFixed(0)}%)`,
                                `P_tens: ${pile.tensionDemandKN.toFixed(1)} kN (U=${(pile.tensUtilization * 100).toFixed(0)}%)`,
                                `H_lat: ${pile.lateralDemandKN.toFixed(1)} kN (U=${(pile.latUtilization * 100).toFixed(0)}%)`,
                                qcRec
                                  ? `QC: ${qcRec.status}${qcRec.peerCount > 0 ? ` (${qcRec.peerCount} peers)` : ''}`
                                  : 'QC: Unassessed',
                              ],
                              accent: showQcHalos && qcRec ? qcStyle.stroke : colors.stroke,
                            });
                          }}
                        >
                          {/* QC Halo */}
                          {showQcHalos && (
                            <circle
                              cx={px}
                              cy={py}
                              r={pilePx * 0.5 + 5}
                              fill={qcStyle.fill}
                              fillOpacity={0.7}
                              stroke={qcStyle.stroke}
                              strokeWidth={1.6}
                            />
                          )}

                          {/* Under-Reamed Bulb Outer Ring */}
                          {bulbPx > pilePx && (
                            <circle
                              cx={px}
                              cy={py}
                              r={bulbPx * 0.5}
                              fill="none"
                              stroke="#6366F1"
                              strokeWidth={1}
                              strokeDasharray="3 2"
                              opacity={0.75}
                            />
                          )}

                          {/* Pile Shaft */}
                          {grp.proposal.shape === 'Square' ? (
                            <rect
                              x={px - pilePx * 0.5}
                              y={py - pilePx * 0.5}
                              width={pilePx}
                              height={pilePx}
                              fill={colors.fill}
                              stroke={hasLatFail ? '#9F1239' : colors.stroke}
                              strokeWidth={hasLatFail ? 2.2 : 1.3}
                            />
                          ) : (
                            <circle
                              cx={px}
                              cy={py}
                              r={pilePx * 0.5}
                              fill={colors.fill}
                              stroke={hasLatFail ? '#9F1239' : colors.stroke}
                              strokeWidth={hasLatFail ? 2.2 : 1.3}
                            />
                          )}

                          {/* Center Dot */}
                          <circle cx={px} cy={py} r={1.3} fill="#FFFFFF" pointerEvents="none" />

                          {/* Pile Mark Label */}
                          {showMarks && (
                            <text
                              x={px}
                              y={py + pilePx * 0.5 + 9}
                              textAnchor="middle"
                              fontSize={8.5}
                              fontWeight={600}
                              fill="#0F172A"
                              className="font-mono"
                              pointerEvents="none"
                            >
                              {mark}
                            </text>
                          )}
                        </g>
                      );
                    })}

                    {/* Member Column Footprint Crosshairs */}
                    {grp.members.map((m) => {
                      const mx = toScreenX(m.x_m);
                      const my = toScreenY(m.z_m);
                      const cw = Math.max(6, m.colB_m * view.scale);
                      const ch = Math.max(6, m.colH_m * view.scale);
                      return (
                        <g key={`col-${m.id}`} pointerEvents="none">
                          <rect
                            x={mx - cw * 0.5}
                            y={my - ch * 0.5}
                            width={cw}
                            height={ch}
                            fill="rgba(15, 23, 42, 0.22)"
                            stroke="#0F172A"
                            strokeWidth={1.1}
                          />
                          <line x1={mx - cw * 0.5} y1={my - ch * 0.5} x2={mx + cw * 0.5} y2={my + ch * 0.5} stroke="#0F172A" strokeWidth={0.6} />
                          <line x1={mx + cw * 0.5} y1={my - ch * 0.5} x2={mx - cw * 0.5} y2={my + ch * 0.5} stroke="#0F172A" strokeWidth={0.6} />
                        </g>
                      );
                    })}
                  </g>
                );
              })}

              {/* Boreholes */}
              {showBoreholes &&
                boreholes.map((bh) => {
                  const bx = toScreenX(bh.x_m);
                  const by = toScreenY(bh.z_m);
                  const isSel = selectedBorehole?.id === bh.id && rightTab === 'Boreholes';
                  const isGov = selectedGroup?.governingBoreholeId === bh.id;
                  const maxDepth = bh.layers.reduce((m, l) => Math.max(m, l.bottomDepthM), 0);
                  return (
                    <g
                      key={bh.id}
                      className="cursor-pointer"
                      onClick={(e) => {
                        if (dragRef.current.moved) return;
                        e.stopPropagation();
                        setSelectedBoreholeId(bh.id);
                        setRightTab('Boreholes');
                      }}
                      onMouseMove={(e) => {
                        const rect = canvasWrapRef.current?.getBoundingClientRect();
                        if (!rect) return;
                        setHoverTip({
                          x: e.clientX - rect.left + 12,
                          y: e.clientY - rect.top + 12,
                          title: `${bh.name}`,
                          lines: [
                            `Coord: (${bh.x_m.toFixed(1)}, ${bh.z_m.toFixed(1)}) m · GWT: ${bh.gwtDepthM.toFixed(1)} m`,
                            `${bh.layers.length} strata down to ${maxDepth.toFixed(1)} m`,
                            isGov ? 'Governing borehole for selected cap' : 'Click to inspect / edit stratigraphy',
                          ],
                          accent: '#0E7490',
                        });
                      }}
                      onMouseLeave={() => setHoverTip(null)}
                    >
                      {isSel && (
                        <circle
                          cx={bx}
                          cy={by}
                          r={14}
                          fill="rgba(8, 145, 178, 0.14)"
                          stroke="#0891B2"
                          strokeWidth={1.5}
                        />
                      )}
                      <circle
                        cx={bx}
                        cy={by}
                        r={8}
                        fill="#FFFFFF"
                        stroke={isGov ? '#0E7490' : '#0891B2'}
                        strokeWidth={isGov ? 2.4 : 1.7}
                      />
                      {/* Split-quadrant geotechnical borehole symbol */}
                      <path
                        d={`M ${bx} ${by} L ${bx + 8} ${by} A 8 8 0 0 1 ${bx} ${by + 8} Z`}
                        fill={isGov ? '#0E7490' : '#0891B2'}
                      />
                      <path
                        d={`M ${bx} ${by} L ${bx - 8} ${by} A 8 8 0 0 1 ${bx} ${by - 8} Z`}
                        fill={isGov ? '#0E7490' : '#0891B2'}
                      />
                      <line x1={bx - 12} y1={by} x2={bx + 12} y2={by} stroke="#0E7490" strokeWidth={0.9} />
                      <line x1={bx} y1={by - 12} x2={bx} y2={by + 12} stroke="#0E7490" strokeWidth={0.9} />
                      <rect
                        x={bx + 10}
                        y={by - 9}
                        width={Math.max(36, bh.id.length * 6.5 + 8)}
                        height={15}
                        rx={3}
                        fill={isGov ? '#0E7490' : '#FFFFFF'}
                        stroke="#0891B2"
                        strokeWidth={0.9}
                      />
                      <text
                        x={bx + 14}
                        y={by + 2}
                        fontSize={9}
                        fontWeight={700}
                        fill={isGov ? '#FFFFFF' : '#0E7490'}
                        className="font-mono"
                        pointerEvents="none"
                      >
                        {bh.id}
                      </text>
                    </g>
                  );
                })}
            </svg>

            {/* Empty State Overlay */}
            {loadPoints.length === 0 && (
              <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                <div className="bg-white/95 border border-[#D1D1D1] rounded-md shadow-sm p-5 text-center max-w-sm pointer-events-auto">
                  <Anchor className="w-7 h-7 text-[#004A99] mx-auto mb-2" />
                  <div className="font-bold text-[12px] text-slate-800 mb-1">
                    No Supported Foundation Points Found
                  </div>
                  <p className="text-[11px] text-slate-500 mb-3">
                    Add supports in your structural model or click below to place custom test load points and run the IS 2911 pile-plan optimizer immediately.
                  </p>
                  <button
                    onClick={handleAddCustomPoint}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#004A99] hover:bg-[#003b7a] text-white font-semibold text-[11px] cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add Custom Point
                  </button>
                </div>
              </div>
            )}

            {/* Floating Zoom Controls */}
            <div className="absolute top-2.5 left-2.5 flex flex-col gap-1 bg-white border border-[#D1D1D1] rounded shadow-sm p-0.5">
              <button
                onClick={() => zoomBy(1.25)}
                className="p-1 hover:bg-[#E8F0FE] hover:text-[#004A99] rounded cursor-pointer"
                title="Zoom In"
              >
                <ZoomIn className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => zoomBy(1 / 1.25)}
                className="p-1 hover:bg-[#E8F0FE] hover:text-[#004A99] rounded cursor-pointer"
                title="Zoom Out"
              >
                <ZoomOut className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={fitViewToContent}
                className="p-1 hover:bg-[#E8F0FE] hover:text-[#004A99] rounded cursor-pointer"
                title="Fit Plan to View"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Compass & Scale Bar */}
            <div className="absolute bottom-2.5 right-2.5 flex items-center gap-3 bg-white/95 border border-[#D1D1D1] rounded px-2 py-1 pointer-events-none">
              <div className="flex items-center gap-1 text-[10px] font-mono text-slate-600">
                <Compass className="w-3.5 h-3.5 text-[#004A99]" />
                <span>+X → / +Z ↓</span>
              </div>
              <div className="flex items-center gap-1.5">
                <div
                  className="h-2 border-b-2 border-l-2 border-r-2 border-slate-700"
                  style={{ width: `${scaleBarMeters * view.scale}px` }}
                />
                <span className="font-mono text-[9.5px] font-semibold text-slate-700">
                  {scaleBarMeters}m
                </span>
              </div>
            </div>

            {/* Dynamic Hover Tooltip */}
            {hoverTip && (
              <div
                className="absolute z-20 pointer-events-none bg-white/98 border rounded shadow-md px-2.5 py-1.5 max-w-[260px]"
                style={{
                  left: Math.min(hoverTip.x, Math.max(8, canvasSize.width - 270)),
                  top: Math.min(hoverTip.y, Math.max(8, canvasSize.height - 110)),
                  borderColor: hoverTip.accent,
                }}
              >
                <div className="font-bold text-[10.5px] text-slate-900 font-mono mb-0.5">
                  {hoverTip.title}
                </div>
                {hoverTip.lines.map((line, i) => (
                  <div key={i} className="text-[10px] text-slate-600 font-mono leading-snug">
                    {line}
                  </div>
                ))}
              </div>
            )}
              </>
            )}
          </div>

          {/* Canvas Footer Color Legend */}
          <div className="bg-white border-t border-[#D1D1D1] px-2.5 py-1 flex flex-wrap items-center justify-between gap-2 text-[10px] flex-shrink-0">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-semibold text-slate-500 uppercase tracking-wider">
                {direction} Util:
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-emerald-700 inline-block" />
                &lt; 0.75
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-sky-600 border border-sky-800 inline-block" />
                0.75–0.90
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-500 border border-amber-700 inline-block" />
                0.90–1.00
              </span>
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-2.5 rounded-full bg-rose-600 border border-rose-800 inline-block" />
                &gt; 1.00 (Fail)
              </span>
              {showQcHalos && (
                <>
                  <span className="text-slate-300">|</span>
                  <span className="font-semibold text-slate-500 uppercase tracking-wider">QC:</span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-emerald-600 bg-emerald-100 inline-block" />
                    Good
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-amber-600 bg-amber-100 inline-block" />
                    Review
                  </span>
                  <span className="flex items-center gap-1">
                    <span className="w-2.5 h-2.5 rounded-full border-2 border-rose-600 bg-rose-100 inline-block" />
                    Deviation
                  </span>
                </>
              )}
            </div>
            <div className="flex items-center gap-2 text-slate-500 font-mono text-[9.5px]">
              <span>Drag to pan · Scroll to zoom</span>
              <span>•</span>
              <span>{Math.round(view.scale)} px/m</span>
            </div>
          </div>
        </div>

        {/* -------- RIGHT TASK & INSPECTOR DRAWER -------- */}
        <div className="w-full h-[46%] md:h-auto md:w-[310px] lg:w-[350px] xl:w-[400px] flex-shrink-0 bg-white border-t md:border-t-0 md:border-l border-[#D1D1D1] flex flex-col min-h-0">
          {/* Drawer Tabs */}
          <div className="grid grid-cols-5 border-b border-[#D1D1D1] bg-[#FAFAFA] flex-shrink-0">
            {(
              [
                { id: 'Inspect', icon: Anchor, label: 'Inspect' },
                { id: 'Boreholes', icon: Layers, label: 'Boreholes' },
                { id: 'Optimize', icon: Sliders, label: 'Optimize' },
                { id: 'Numbering', icon: Hash, label: 'Numbers' },
                { id: 'DrivingQC', icon: ClipboardCheck, label: 'QC Logs' },
              ] as const
            ).map((t) => {
              const Icon = t.icon;
              const active = rightTab === t.id;
              return (
                <button
                  key={t.id}
                  onClick={() => setRightTab(t.id)}
                  className={`flex flex-col items-center justify-center py-1.5 px-1 border-b-2 text-[10px] font-semibold transition-colors cursor-pointer ${
                    active
                      ? 'border-[#004A99] bg-[#E8F0FE] text-[#004A99]'
                      : 'border-transparent text-slate-600 hover:bg-[#F3F3F3]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 mb-0.5" />
                  <span className="truncate max-w-full">{t.label}</span>
                </button>
              );
            })}
          </div>

          {/* Drawer Content */}
          <div className="flex-1 overflow-y-auto p-2.5 space-y-2.5">
            {/* ================ TAB 1: INSPECT ================ */}
            {rightTab === 'Inspect' && (
              <>
                {!selectedGroup ? (
                  <div className="p-4 border border-dashed border-[#D1D1D1] rounded text-center text-slate-500">
                    Click a pile cap on the canvas or add a custom load point to inspect geotechnical &amp; IS 456 cap calculations.
                  </div>
                ) : (
                  <>
                    {/* Cap Selector + Status + Lock */}
                    <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                      <div className="flex items-center justify-between gap-1.5">
                        <select
                          value={selectedGroup.proposal.groupKey}
                          onChange={(e) => setSelectedGroupKey(e.target.value)}
                          className="flex-1 bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono font-bold text-[11px] text-[#004A99]"
                        >
                          {evaluatedGroups.map((g) => (
                            <option key={g.proposal.groupKey} value={g.proposal.groupKey}>
                              {g.proposal.id} — {g.members.map((m) => m.name).join('+')} ({g.status})
                            </option>
                          ))}
                        </select>
                        <span
                          className={`px-1.5 py-0.5 rounded border font-bold text-[10px] ${CHECK_BADGE_CLASSES[selectedGroup.status]}`}
                        >
                          {selectedGroup.status}
                        </span>
                        <button
                          onClick={() =>
                            updateSelectedProposal({ locked: !selectedGroup.proposal.locked }, false)
                          }
                          className={`flex items-center gap-1 px-1.5 py-1 rounded border text-[10px] font-semibold cursor-pointer ${
                            selectedGroup.proposal.locked
                              ? 'bg-[#004A99] border-[#004A99] text-white'
                              : 'bg-white border-[#D1D1D1] text-slate-600 hover:bg-[#F3F3F3]'
                          }`}
                          title="Lock this cap so the optimizer keeps it unchanged"
                        >
                          {selectedGroup.proposal.locked ? (
                            <Lock className="w-3 h-3" />
                          ) : (
                            <Unlock className="w-3 h-3" />
                          )}
                          {selectedGroup.proposal.locked ? 'Locked' : 'Lock'}
                        </button>
                      </div>

                      {/* Controls Grid */}
                      <div className="grid grid-cols-2 gap-1.5">
                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold uppercase mb-0.5">
                            Pile Count (1–20)
                          </label>
                          <div className="flex items-center gap-1">
                            <button
                              onClick={() =>
                                updateSelectedProposal({
                                  pileCount: Math.max(1, selectedGroup.proposal.pileCount - 1),
                                })
                              }
                              className="p-1 border border-[#D1D1D1] rounded bg-white hover:bg-[#E8F0FE] cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="flex-1 text-center font-mono font-bold text-[11px] bg-white border border-[#D1D1D1] rounded py-0.5">
                              {selectedGroup.proposal.pileCount}
                            </span>
                            <button
                              onClick={() =>
                                updateSelectedProposal({
                                  pileCount: Math.min(20, selectedGroup.proposal.pileCount + 1),
                                })
                              }
                              className="p-1 border border-[#D1D1D1] rounded bg-white hover:bg-[#E8F0FE] cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() =>
                                updateSelectedProposal({
                                  quarterTurns: (selectedGroup.proposal.quarterTurns + 1) % 4,
                                })
                              }
                              className="flex items-center gap-0.5 px-1.5 py-1 border border-[#D1D1D1] rounded bg-white hover:bg-[#E8F0FE] hover:text-[#004A99] font-mono text-[10px] font-semibold cursor-pointer"
                              title="Rotate pile group pattern 90°"
                            >
                              <RotateCw className="w-3 h-3" />
                              {(selectedGroup.proposal.quarterTurns % 4) * 90}°
                            </button>
                          </div>
                        </div>

                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold uppercase mb-0.5">
                            Pile Type
                          </label>
                          <select
                            value={selectedGroup.proposal.pileType}
                            onChange={(e) => {
                              const nextType = e.target.value as PileType;
                              const nextShape = nextType === 'PrecastSquare' ? 'Square' : 'Round';
                              const allowedSizes =
                                nextType === 'PrecastSquare'
                                  ? [...INDIAN_PRECAST_SQUARE_MM]
                                  : nextType === 'UnderReamed'
                                  ? [300, 400, 450, 500, 600]
                                  : [...INDIAN_PILE_DIAMETERS_MM];
                              const nextSize = allowedSizes.includes(
                                selectedGroup.proposal.sizeMm as never
                              )
                                ? selectedGroup.proposal.sizeMm
                                : allowedSizes[Math.min(2, allowedSizes.length - 1)];
                              updateSelectedProposal({
                                pileType: nextType,
                                shape: nextShape,
                                sizeMm: nextSize,
                              });
                            }}
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 text-[10.5px]"
                          >
                            {(Object.keys(PILE_TYPE_LABELS) as PileType[]).map((pt) => (
                              <option key={pt} value={pt}>
                                {PILE_TYPE_LABELS[pt]}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold uppercase mb-0.5">
                            Size ({selectedGroup.proposal.shape === 'Square' ? 'Side' : 'Ø'} mm)
                          </label>
                          <select
                            value={selectedGroup.proposal.sizeMm}
                            onChange={(e) =>
                              updateSelectedProposal({ sizeMm: Number(e.target.value) })
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono text-[10.5px]"
                          >
                            {pileSizeChoices.map((sz) => (
                              <option key={sz} value={sz}>
                                {selectedGroup.proposal.shape === 'Square' ? '□' : 'Ø'} {sz} mm
                              </option>
                            ))}
                          </select>
                        </div>

                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold uppercase mb-0.5">
                            Tip Depth (m below GL)
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            min={Math.max(2, settings.cutOffLevelM + 1.5)}
                            max={60}
                            value={selectedGroup.proposal.tipDepthM}
                            onChange={(e) =>
                              updateSelectedProposal({
                                tipDepthM: Math.max(
                                  settings.cutOffLevelM + 1.5,
                                  numOrFallback(e.target.value, selectedGroup.proposal.tipDepthM)
                                ),
                              })
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono text-[10.5px]"
                          />
                        </div>
                      </div>

                      {/* Spacing Factor Slider */}
                      <div>
                        <div className="flex items-center justify-between text-[9.5px] text-slate-500 font-semibold uppercase mb-0.5">
                          <span>Spacing Factor (s / D)</span>
                          <span className="font-mono text-slate-800">
                            {selectedGroup.proposal.spacingFactor.toFixed(1)}× (
                            {selectedGroup.actualMinSpacingM.toFixed(2)}m c/c)
                          </span>
                        </div>
                        <input
                          type="range"
                          min={2.5}
                          max={4.0}
                          step={0.1}
                          value={selectedGroup.proposal.spacingFactor}
                          onChange={(e) =>
                            updateSelectedProposal({ spacingFactor: Number(e.target.value) })
                          }
                          className="w-full accent-[#004A99] h-1.5"
                        />
                      </div>

                      {/* Manual Cap Dimensions & Material Overrides */}
                      <div className="border-t border-[#E5E7EB] pt-1.5 space-y-1">
                        <div className="flex items-center justify-between">
                          <span className="text-[9.5px] text-slate-500 font-semibold uppercase">
                            Cap Dims &amp; Grades {(selectedGroup.proposal.manualCapDepthMm !== undefined || selectedGroup.proposal.manualCapLengthX_m !== undefined || selectedGroup.proposal.manualCapWidthZ_m !== undefined) ? '(Manual)' : '(Auto)'}
                          </span>
                          {(selectedGroup.proposal.manualCapDepthMm !== undefined || selectedGroup.proposal.manualCapLengthX_m !== undefined || selectedGroup.proposal.manualCapWidthZ_m !== undefined) && (
                            <button
                              onClick={() => updateSelectedCapOverride(null)}
                              className="text-[9.5px] text-[#004A99] hover:underline font-semibold cursor-pointer"
                            >
                              Reset Cap
                            </button>
                          )}
                        </div>
                        <div className="grid grid-cols-3 gap-1">
                          <label className="flex flex-col">
                            <span className="text-[8.5px] text-slate-500">Cap L (m)</span>
                            <input
                              type="number"
                              step={0.1}
                              min={0.6}
                              max={25}
                              value={selectedGroup.capDesign.capLengthX_m}
                              onChange={(e) =>
                                updateSelectedCapOverride({
                                  capLengthX_m: Math.max(
                                    0.6,
                                    numOrFallback(e.target.value, selectedGroup.capDesign.capLengthX_m)
                                  ),
                                })
                              }
                              className="w-full bg-white border border-[#D1D1D1] rounded px-1 py-0.5 font-mono text-[10px]"
                            />
                          </label>
                          <label className="flex flex-col">
                            <span className="text-[8.5px] text-slate-500">Cap B (m)</span>
                            <input
                              type="number"
                              step={0.1}
                              min={0.6}
                              max={25}
                              value={selectedGroup.capDesign.capWidthZ_m}
                              onChange={(e) =>
                                updateSelectedCapOverride({
                                  capWidthZ_m: Math.max(
                                    0.6,
                                    numOrFallback(e.target.value, selectedGroup.capDesign.capWidthZ_m)
                                  ),
                                })
                              }
                              className="w-full bg-white border border-[#D1D1D1] rounded px-1 py-0.5 font-mono text-[10px]"
                            />
                          </label>
                          <label className="flex flex-col">
                            <span className="text-[8.5px] text-slate-500">Cap D (mm)</span>
                            <input
                              type="number"
                              step={50}
                              min={350}
                              max={3000}
                              value={selectedGroup.capDesign.capDepthMm}
                              onChange={(e) =>
                                updateSelectedCapOverride({
                                  capDepthMm: Math.max(
                                    350,
                                    numOrFallback(e.target.value, selectedGroup.capDesign.capDepthMm)
                                  ),
                                })
                              }
                              className="w-full bg-white border border-[#D1D1D1] rounded px-1 py-0.5 font-mono text-[10px]"
                            />
                          </label>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          <label className="flex flex-col">
                            <span className="text-[8.5px] text-slate-500">Cap Concrete fck</span>
                            <select
                              value={settings.capConcreteGrade}
                              onChange={(e) =>
                                updateSettingsManual((s) => ({
                                  ...s,
                                  capConcreteGrade: Number(e.target.value),
                                }))
                              }
                              className="w-full bg-white border border-[#D1D1D1] rounded px-1 py-0.5 font-mono text-[10px]"
                            >
                              {[25, 30, 35, 40, 45, 50].map((g) => (
                                <option key={g} value={g}>M{g}</option>
                              ))}
                            </select>
                          </label>
                          <label className="flex flex-col">
                            <span className="text-[8.5px] text-slate-500">Steel Grade fy</span>
                            <select
                              value={settings.steelGrade}
                              onChange={(e) =>
                                updateSettingsManual((s) => ({
                                  ...s,
                                  steelGrade: Number(e.target.value),
                                }))
                              }
                              className="w-full bg-white border border-[#D1D1D1] rounded px-1 py-0.5 font-mono text-[10px]"
                            >
                              {[415, 500, 550].map((g) => (
                                <option key={g} value={g}>Fe{g}</option>
                              ))}
                            </select>
                          </label>
                        </div>
                        {selectedGroup.members.some((m) => m.id.startsWith('PT-C')) && (
                          <div className="flex flex-wrap gap-1 pt-0.5">
                            {selectedGroup.members
                              .filter((m) => m.id.startsWith('PT-C'))
                              .map((m) => (
                                <button
                                  key={m.id}
                                  onClick={() => handleDeleteCustomPoint(m.id)}
                                  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[9.5px] font-semibold cursor-pointer"
                                >
                                  <Trash2 className="w-2.5 h-2.5" /> Delete {m.name}
                                </button>
                              ))}
                          </div>
                        )}
                      </div>

                      {optBanner && (
                        <div
                          className={`rounded border px-2 py-1 text-[9.5px] font-semibold ${
                            optBanner.tone === 'pass'
                              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                              : optBanner.tone === 'warn'
                                ? 'bg-amber-50 border-amber-200 text-amber-800'
                                : 'bg-rose-50 border-rose-200 text-rose-800'
                          }`}
                        >
                          {optBanner.text}
                        </div>
                      )}

                      {/* Manual Borehole Multi-Toggle */}
                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-[9.5px] text-slate-500 font-semibold uppercase">
                            Sounding Boreholes ({selectedGroup.proposal.manualBoreholeIds?.length ? 'Manual' : settings.soundingAlgo})
                          </span>
                          {selectedGroup.proposal.manualBoreholeIds?.length ? (
                            <button
                              onClick={() => updateSelectedProposal({ manualBoreholeIds: undefined })}
                              className="text-[9.5px] text-[#004A99] hover:underline font-semibold cursor-pointer"
                            >
                              Reset Auto
                            </button>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {boreholes.map((bh) => {
                            const manual = selectedGroup.proposal.manualBoreholeIds;
                            const isActive = manual
                              ? manual.includes(bh.id)
                              : selectedGroup.selectedBoreholes.some((sb) => sb.id === bh.id);
                            const isGov = selectedGroup.governingBoreholeId === bh.id;
                            return (
                              <button
                                key={bh.id}
                                onClick={() => {
                                  const base =
                                    manual ?? selectedGroup.selectedBoreholes.map((b) => b.id);
                                  const next = base.includes(bh.id)
                                    ? base.filter((id) => id !== bh.id)
                                    : [...base, bh.id];
                                  updateSelectedProposal({
                                    manualBoreholeIds: next.length > 0 ? next : undefined,
                                  });
                                }}
                                className={`px-1.5 py-0.5 rounded border font-mono text-[10px] font-semibold cursor-pointer ${
                                  isActive
                                    ? isGov
                                      ? 'bg-cyan-700 border-cyan-800 text-white'
                                      : 'bg-cyan-50 border-cyan-400 text-cyan-800'
                                    : 'bg-white border-[#D1D1D1] text-slate-500 hover:bg-[#F3F3F3]'
                                }`}
                                title={bh.name}
                              >
                                {bh.id}
                                {isGov ? '★' : ''}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>

                    {/* Group Efficiency & Block Shear */}
                    <div className="border border-[#D1D1D1] rounded p-2">
                      <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider mb-1.5">
                        Group Efficiency &amp; Block Shear (IS 2911)
                      </div>
                      <div className="grid grid-cols-3 gap-1.5 text-center">
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-1">
                          <div className="text-[9px] text-slate-500">Converse-Labarre</div>
                          <div className="font-mono font-bold text-[11px]">
                            {(selectedGroup.converseLabarreEta * 100).toFixed(1)}%
                          </div>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-1">
                          <div className="text-[9px] text-slate-500">Applied η_g</div>
                          <div className="font-mono font-bold text-[11px] text-[#004A99]">
                            {(selectedGroup.groupEfficiency * 100).toFixed(1)}%
                          </div>
                        </div>
                        <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded p-1">
                          <div className="text-[9px] text-slate-500">Block Safe Q</div>
                          <div className="font-mono font-bold text-[11px]">
                            {selectedGroup.blockSafeCapacityKN !== null
                              ? `${selectedGroup.blockSafeCapacityKN.toFixed(0)} kN`
                              : 'N/A'}
                          </div>
                        </div>
                      </div>
                      <div className="mt-1.5 flex justify-between text-[10px] font-mono text-slate-600">
                        <span>Total Comp: {selectedGroup.totalCompressionKN.toFixed(1)} kN</span>
                        <span>Tens: {selectedGroup.totalTensionKN.toFixed(1)} kN</span>
                        <span>
                          H: {Math.hypot(selectedGroup.totalShearXKN, selectedGroup.totalShearZKN).toFixed(1)} kN
                        </span>
                      </div>
                    </div>

                    {/* Individual Piles Table */}
                    <div className="border border-[#D1D1D1] rounded overflow-hidden">
                      <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                        Individual Piles ({selectedGroup.piles.length})
                      </div>
                      <div className="overflow-x-auto max-h-44 overflow-y-auto">
                        <table className="w-full text-[9.5px] font-mono border-collapse">
                          <thead className="bg-[#F3F3F3] sticky top-0 text-slate-600">
                            <tr>
                              <th className="text-left px-1.5 py-1 border-b border-[#D1D1D1]">Mark</th>
                              <th className="text-right px-1 py-1 border-b border-[#D1D1D1]">P_c</th>
                              <th className="text-right px-1 py-1 border-b border-[#D1D1D1]">P_t</th>
                              <th className="text-right px-1 py-1 border-b border-[#D1D1D1]">C-U</th>
                              <th className="text-right px-1 py-1 border-b border-[#D1D1D1]">T-U</th>
                              <th className="text-right px-1 py-1 border-b border-[#D1D1D1]">L-U</th>
                              <th className="text-left px-1.5 py-1 border-b border-[#D1D1D1]">BH</th>
                            </tr>
                          </thead>
                          <tbody>
                            {selectedGroup.piles.map((p) => {
                              const mark = pileMarks[p.locationId] || `P${p.index + 1}`;
                              return (
                                <tr key={p.locationId} className="border-b border-[#F1F5F9] hover:bg-[#F8FAFC]">
                                  <td className="px-1.5 py-0.5 font-semibold text-slate-800">{mark}</td>
                                  <td className="px-1 py-0.5 text-right">{p.compressionDemandKN.toFixed(0)}</td>
                                  <td className="px-1 py-0.5 text-right">{p.tensionDemandKN.toFixed(0)}</td>
                                  <td
                                    className={`px-1 py-0.5 text-right font-semibold ${
                                      p.compUtilization > 1
                                        ? 'text-rose-600'
                                        : p.compUtilization > 0.9
                                        ? 'text-amber-600'
                                        : 'text-emerald-700'
                                    }`}
                                  >
                                    {p.compUtilization.toFixed(2)}
                                  </td>
                                  <td
                                    className={`px-1 py-0.5 text-right font-semibold ${
                                      p.tensUtilization > 1 ? 'text-rose-600' : 'text-slate-700'
                                    }`}
                                  >
                                    {p.tensUtilization.toFixed(2)}
                                  </td>
                                  <td
                                    className={`px-1 py-0.5 text-right font-semibold ${
                                      p.latUtilization > 1 ? 'text-rose-600' : 'text-slate-700'
                                    }`}
                                  >
                                    {p.latUtilization.toFixed(2)}
                                  </td>
                                  <td className="px-1.5 py-0.5 text-cyan-800">
                                    {selectedGroup.governingBoreholeId}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    </div>

                    {/* IS 2911 Layer-by-Layer Capacity Breakdown */}
                    <div className="border border-[#D1D1D1] rounded overflow-hidden">
                      <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 flex items-center justify-between">
                        <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                          IS 2911 Capacity Breakdown
                        </span>
                        <span className="font-mono text-[9.5px] font-semibold text-cyan-800">
                          {selectedGroup.governingCapacity.boreholeId}
                          {selectedGroup.governingCapacity.isRockSocketed ? ' · Rock Socket' : ''}
                        </span>
                      </div>
                      <div className="p-2 space-y-1.5">
                        <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-slate-500">End Bearing</span>
                            <span className="font-bold">
                              {selectedGroup.governingCapacity.endBearingKN.toFixed(0)} kN
                            </span>
                          </div>
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-slate-500">Pos Skin</span>
                            <span className="font-bold">
                              {selectedGroup.governingCapacity.positiveSkinFrictionKN.toFixed(0)} kN
                            </span>
                          </div>
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-slate-500">NSF Drag</span>
                            <span className="font-bold text-rose-700">
                              -{selectedGroup.governingCapacity.negativeSkinFrictionKN.toFixed(0)} kN
                            </span>
                          </div>
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-slate-500">Bulb Bear</span>
                            <span className="font-bold">
                              {selectedGroup.governingCapacity.bulbBearingKN.toFixed(0)} kN
                            </span>
                          </div>
                          <div className="bg-[#E8F0FE] border border-[#BFDBFE] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-[#004A99]">Geo / Struct</span>
                            <span className="font-bold text-[#004A99]">
                              {selectedGroup.governingCapacity.geoSafeCompressionKN.toFixed(0)} /{' '}
                              {selectedGroup.governingCapacity.structSafeCompressionKN.toFixed(0)}
                            </span>
                          </div>
                          <div className="bg-[#E8F0FE] border border-[#BFDBFE] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-[#004A99]">Allow ({selectedGroup.governingCapacity.governingCompressionMode.slice(0, 3)})</span>
                            <span className="font-bold text-[#004A99]">
                              {selectedGroup.governingCapacity.allowableCompressionKN.toFixed(0)} kN
                            </span>
                          </div>
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-slate-500">Lateral L_f</span>
                            <span className="font-bold">
                              {selectedGroup.governingCapacity.depthToFixityM.toFixed(2)} m
                            </span>
                          </div>
                          <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1 flex justify-between">
                            <span className="text-slate-500">H_allow ({selectedGroup.governingCapacity.subgradeParamName})</span>
                            <span className="font-bold">
                              {selectedGroup.governingCapacity.allowableLateralKN.toFixed(1)} kN
                            </span>
                          </div>
                        </div>

                        {/* Layer Breakdown Table */}
                        <div className="overflow-x-auto max-h-36 overflow-y-auto border border-[#E2E8F0] rounded">
                          <table className="w-full text-[9px] font-mono border-collapse">
                            <thead className="bg-[#F3F3F3] sticky top-0 text-slate-600">
                              <tr>
                                <th className="text-left px-1 py-0.5 border-b border-[#D1D1D1]">Layer</th>
                                <th className="text-right px-1 py-0.5 border-b border-[#D1D1D1]">Depth</th>
                                <th className="text-right px-1 py-0.5 border-b border-[#D1D1D1]">f_s</th>
                                <th className="text-right px-1 py-0.5 border-b border-[#D1D1D1]">Shaft</th>
                              </tr>
                            </thead>
                            <tbody>
                              {selectedGroup.governingCapacity.layerBreakdown.map((lc) => (
                                <tr
                                  key={`${lc.layerId}-${lc.zTopM}`}
                                  className={`border-b border-[#F1F5F9] ${
                                    lc.isNegativeSkinFriction ? 'bg-rose-50/60' : ''
                                  }`}
                                >
                                  <td className="px-1 py-0.5 truncate max-w-[115px]" title={lc.name}>
                                    {lc.name}
                                    {lc.isNegativeSkinFriction && (
                                      <span className="ml-1 text-rose-600 font-bold">NSF</span>
                                    )}
                                  </td>
                                  <td className="px-1 py-0.5 text-right whitespace-nowrap">
                                    {lc.zTopM.toFixed(1)}–{lc.zBottomM.toFixed(1)}
                                  </td>
                                  <td className="px-1 py-0.5 text-right">{lc.fsKPa.toFixed(0)}</td>
                                  <td
                                    className={`px-1 py-0.5 text-right font-semibold ${
                                      lc.isNegativeSkinFriction ? 'text-rose-700' : 'text-emerald-700'
                                    }`}
                                  >
                                    {lc.isNegativeSkinFriction ? '-' : ''}
                                    {lc.skinResistanceKN.toFixed(0)} kN
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    </div>

                    {/* IS 456 Pile-Cap Design Card */}
                    <div className="border border-[#D1D1D1] rounded p-2 space-y-1">
                      <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                        IS 456 Pile-Cap Structural Design
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono">
                        <div className="flex justify-between">
                          <span className="text-slate-500">L × B × D:</span>
                          <span className="font-bold">
                            {selectedGroup.capDesign.capLengthX_m.toFixed(2)}×
                            {selectedGroup.capDesign.capWidthZ_m.toFixed(2)}×
                            {(selectedGroup.capDesign.capDepthMm / 1000).toFixed(2)}m
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">d_eff:</span>
                          <span className="font-semibold">{selectedGroup.capDesign.effectiveDepthMm} mm</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Rebar X:</span>
                          <span className="font-semibold">
                            T{selectedGroup.capDesign.barDiaX_mm}@{selectedGroup.capDesign.barSpacingX_mm}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Rebar Z:</span>
                          <span className="font-semibold">
                            T{selectedGroup.capDesign.barDiaZ_mm}@{selectedGroup.capDesign.barSpacingZ_mm}
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">1-Way X:</span>
                          <span
                            className={
                              selectedGroup.capDesign.oneWayShearX_MPa >
                              selectedGroup.capDesign.oneWayShearLimitX_MPa
                                ? 'text-rose-600 font-bold'
                                : 'text-emerald-700'
                            }
                          >
                            {selectedGroup.capDesign.oneWayShearX_MPa.toFixed(2)}/
                            {selectedGroup.capDesign.oneWayShearLimitX_MPa.toFixed(2)} MPa
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">1-Way Z:</span>
                          <span
                            className={
                              selectedGroup.capDesign.oneWayShearZ_MPa >
                              selectedGroup.capDesign.oneWayShearLimitZ_MPa
                                ? 'text-rose-600 font-bold'
                                : 'text-emerald-700'
                            }
                          >
                            {selectedGroup.capDesign.oneWayShearZ_MPa.toFixed(2)}/
                            {selectedGroup.capDesign.oneWayShearLimitZ_MPa.toFixed(2)} MPa
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Col Punch:</span>
                          <span
                            className={
                              selectedGroup.capDesign.colPunchingStress_MPa >
                              selectedGroup.capDesign.colPunchingLimit_MPa
                                ? 'text-rose-600 font-bold'
                                : 'text-emerald-700'
                            }
                          >
                            {selectedGroup.capDesign.colPunchingStress_MPa.toFixed(2)}/
                            {selectedGroup.capDesign.colPunchingLimit_MPa.toFixed(2)} MPa
                          </span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Pile Punch:</span>
                          <span
                            className={
                              selectedGroup.capDesign.pilePunchingStress_MPa >
                              selectedGroup.capDesign.pilePunchingLimit_MPa
                                ? 'text-rose-600 font-bold'
                                : 'text-emerald-700'
                            }
                          >
                            {selectedGroup.capDesign.pilePunchingStress_MPa.toFixed(2)}/
                            {selectedGroup.capDesign.pilePunchingLimit_MPa.toFixed(2)} MPa
                          </span>
                        </div>
                      </div>
                    </div>

                    {/* INR BOQ Card */}
                    <div className="border border-[#D1D1D1] rounded p-2 space-y-1">
                      <div className="flex items-center justify-between">
                        <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                          BOQ Cost Breakdown (INR)
                        </span>
                        <span className="font-mono font-bold text-[11px] text-[#004A99]">
                          {formatINR(selectedGroup.cost.totalINR)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] font-mono">
                        <div className="flex justify-between">
                          <span className="text-slate-500">Pile Concrete:</span>
                          <span>{formatINR(selectedGroup.cost.pileConcreteINR)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Drilling/Driving:</span>
                          <span>{formatINR(selectedGroup.cost.pileDrillingINR)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Pile Rebar:</span>
                          <span>{formatINR(selectedGroup.cost.pileRebarINR)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Cap Concrete:</span>
                          <span>{formatINR(selectedGroup.cost.capConcreteINR)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Cap Rebar:</span>
                          <span>{formatINR(selectedGroup.cost.capRebarINR)}</span>
                        </div>
                        <div className="flex justify-between">
                          <span className="text-slate-500">Excavation:</span>
                          <span>{formatINR(selectedGroup.cost.excavationINR)}</span>
                        </div>
                      </div>
                    </div>

                    {/* Checks & Warnings List */}
                    <div className="border border-[#D1D1D1] rounded overflow-hidden">
                      <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                        Verification Checks ({selectedGroup.checks.length})
                      </div>
                      <div className="divide-y divide-[#F1F5F9]">
                        {selectedGroup.checks.map((ck, idx) => (
                          <div key={idx} className="px-2 py-1 flex items-center justify-between gap-1.5 text-[10px]">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-700 truncate">{ck.label}</div>
                              <div className="font-mono text-[9px] text-slate-500">
                                {ck.demand.toFixed(2)} / {ck.capacity.toFixed(2)} {ck.unit} ({ck.code})
                              </div>
                            </div>
                            <span
                              className={`px-1.5 py-0.5 rounded border font-mono text-[9.5px] font-bold flex-shrink-0 ${CHECK_BADGE_CLASSES[ck.status]}`}
                            >
                              {ck.ratio.toFixed(2)} · {ck.status}
                            </span>
                          </div>
                        ))}
                      </div>
                      {selectedGroup.warnings.length > 0 && (
                        <div className="bg-amber-50 border-t border-amber-200 p-2 space-y-0.5">
                          {selectedGroup.warnings.map((w, i) => (
                            <div key={i} className="flex items-start gap-1 text-[9.5px] text-amber-900">
                              <AlertTriangle className="w-3 h-3 mt-0.5 flex-shrink-0 text-amber-600" />
                              <span>{w}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </>
                )}
              </>
            )}

            {/* ================ TAB 2: BOREHOLES ================ */}
            {rightTab === 'Boreholes' && (
              <>
                <div className="flex flex-wrap items-center gap-1">
                  {boreholes.map((bh) => (
                    <button
                      key={bh.id}
                      onClick={() => setSelectedBoreholeId(bh.id)}
                      className={`px-2 py-0.5 rounded border font-mono text-[10.5px] font-semibold cursor-pointer ${
                        selectedBorehole?.id === bh.id
                          ? 'bg-[#004A99] border-[#004A99] text-white'
                          : 'bg-white border-[#D1D1D1] text-slate-700 hover:bg-[#E8F0FE]'
                      }`}
                    >
                      {bh.id}
                    </button>
                  ))}
                  <button
                    onClick={handleAddBorehole}
                    className="flex items-center gap-0.5 px-2 py-0.5 rounded border border-dashed border-[#004A99] bg-[#E8F0FE]/60 hover:bg-[#E8F0FE] text-[#004A99] font-semibold text-[10.5px] cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add BH
                  </button>
                </div>

                {!selectedBorehole ? (
                  <div className="p-4 border border-dashed border-[#D1D1D1] rounded text-center text-slate-500">
                    No boreholes defined. Click &ldquo;+ Add BH&rdquo; to add geotechnical soil data.
                  </div>
                ) : (
                  <>
                    {/* Borehole Metadata & Presets */}
                    <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-bold text-[10px] text-[#004A99] uppercase tracking-wider">
                          {selectedBorehole.id} Profile
                        </span>
                        <button
                          onClick={() => handleDeleteBorehole(selectedBorehole.id)}
                          className="flex items-center gap-0.5 px-1.5 py-0.5 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-[9.5px] font-semibold cursor-pointer"
                        >
                          <Trash2 className="w-3 h-3" /> Delete BH
                        </button>
                      </div>

                      <div className="grid grid-cols-2 gap-1.5">
                        <div className="col-span-2">
                          <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                            Name
                          </label>
                          <input
                            type="text"
                            value={selectedBorehole.name}
                            onChange={(e) =>
                              updateSelectedBorehole((bh) => ({ ...bh, name: e.target.value }))
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 text-[10.5px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                            X (m)
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            value={selectedBorehole.x_m}
                            onChange={(e) =>
                              updateSelectedBorehole((bh) => ({
                                ...bh,
                                x_m: numOrFallback(e.target.value, bh.x_m),
                              }))
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono text-[10.5px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                            Z (m)
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            value={selectedBorehole.z_m}
                            onChange={(e) =>
                              updateSelectedBorehole((bh) => ({
                                ...bh,
                                z_m: numOrFallback(e.target.value, bh.z_m),
                              }))
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono text-[10.5px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                            GWT Depth (m)
                          </label>
                          <input
                            type="number"
                            step={0.25}
                            min={0}
                            value={selectedBorehole.gwtDepthM}
                            onChange={(e) =>
                              updateSelectedBorehole((bh) => ({
                                ...bh,
                                gwtDepthM: Math.max(0, numOrFallback(e.target.value, bh.gwtDepthM)),
                              }))
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono text-[10.5px]"
                          />
                        </div>
                        <div>
                          <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                            Ground Level (m)
                          </label>
                          <input
                            type="number"
                            step={0.5}
                            value={selectedBorehole.groundLevelM}
                            onChange={(e) =>
                              updateSelectedBorehole((bh) => ({
                                ...bh,
                                groundLevelM: numOrFallback(e.target.value, bh.groundLevelM),
                              }))
                            }
                            className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono text-[10.5px]"
                          />
                        </div>
                      </div>

                      <div>
                        <span className="block text-[9.5px] text-slate-500 font-semibold uppercase mb-1">
                          Indian Soil Presets
                        </span>
                        <div className="grid grid-cols-3 gap-1">
                          {(
                            [
                              { key: 'alluvial', label: 'Alluvial' },
                              { key: 'coastal', label: 'Coastal Soft+Rock' },
                              { key: 'murrum', label: 'Dense Murrum' },
                            ] as const
                          ).map((p) => (
                            <button
                              key={p.key}
                              onClick={() => applyBoreholePreset(p.key)}
                              className="px-1.5 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#7BAAF7] hover:text-[#004A99] text-[9.5px] font-semibold leading-tight cursor-pointer"
                            >
                              {p.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>

                    {/* Visual Stratigraphy Bar */}
                    {selectedBorehole.layers.length > 0 && (() => {
                      const maxD = Math.max(
                        1,
                        ...selectedBorehole.layers.map((l) => l.bottomDepthM)
                      );
                      const gwtPct = Math.min(100, (selectedBorehole.gwtDepthM / maxD) * 100);
                      const tipPct = selectedGroup
                        ? Math.min(100, (selectedGroup.proposal.tipDepthM / maxD) * 100)
                        : null;
                      return (
                        <div className="border border-[#D1D1D1] rounded p-2">
                          <div className="flex justify-between text-[9.5px] text-slate-500 font-semibold mb-1">
                            <span>Soil Log (0 → {maxD.toFixed(1)} m)</span>
                            <span className="text-sky-700 font-mono">
                              GWT {selectedBorehole.gwtDepthM.toFixed(1)}m
                            </span>
                          </div>
                          <div className="relative h-9 w-full rounded overflow-hidden border border-[#D1D1D1] flex">
                            {selectedBorehole.layers.map((l) => {
                              const pct = Math.max(2, ((l.bottomDepthM - l.topDepthM) / maxD) * 100);
                              return (
                                <div
                                  key={l.id}
                                  style={{
                                    width: `${pct}%`,
                                    backgroundColor: SOIL_COLOR_MAP[l.soilType],
                                  }}
                                  className="h-full border-r border-white/60 relative"
                                  title={`${l.name} (${l.topDepthM}–${l.bottomDepthM}m, ${l.soilType})`}
                                />
                              );
                            })}
                            <div
                              className="absolute top-0 bottom-0 w-0.5 bg-sky-500 shadow"
                              style={{ left: `${gwtPct}%` }}
                              title={`GWT: ${selectedBorehole.gwtDepthM}m`}
                            />
                            {tipPct !== null && (
                              <div
                                className="absolute top-0 bottom-0 w-0.5 bg-[#004A99]"
                                style={{ left: `${tipPct}%` }}
                                title={`Selected Cap Tip: ${selectedGroup?.proposal.tipDepthM}m`}
                              />
                            )}
                          </div>
                        </div>
                      );
                    })()}

                    {/* Editable Multi-Layer Stratigraphy Table */}
                    <div className="border border-[#D1D1D1] rounded overflow-hidden">
                      <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 flex items-center justify-between">
                        <span className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                          Stratigraphy Layers ({selectedBorehole.layers.length})
                        </span>
                        <button
                          onClick={() =>
                            updateSelectedBorehole((bh) => {
                              const lastBot =
                                bh.layers.length > 0
                                  ? Math.max(...bh.layers.map((l) => l.bottomDepthM))
                                  : 0;
                              return {
                                ...bh,
                                layers: [
                                  ...bh.layers,
                                  {
                                    id: `${bh.id}-l${Date.now()}`,
                                    name: 'New Sand Layer',
                                    soilType: 'Sand',
                                    topDepthM: lastBot,
                                    bottomDepthM: lastBot + 5,
                                    gamma_kNm3: 19.5,
                                    c_kPa: 0,
                                    phiDeg: 33,
                                    sptN: 22,
                                  },
                                ],
                              };
                            })
                          }
                          className="flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-[#E8F0FE] text-[#004A99] font-semibold text-[9.5px] cursor-pointer"
                        >
                          <Plus className="w-3 h-3" /> Add Layer
                        </button>
                      </div>

                      <div className="space-y-1.5 p-1.5 max-h-[360px] overflow-y-auto">
                        {selectedBorehole.layers.map((layer, idx) => {
                          const patchLayer = (patch: Partial<SoilLayer>) => {
                            updateSelectedBorehole((bh) => ({
                              ...bh,
                              layers: bh.layers.map((l) =>
                                l.id === layer.id ? { ...l, ...patch } : l
                              ),
                            }));
                          };
                          return (
                            <div
                              key={layer.id}
                              className="border border-[#E2E8F0] rounded p-1.5 bg-[#FAFAFA] space-y-1"
                            >
                              <div className="flex items-center gap-1">
                                <span
                                  className="w-2.5 h-2.5 rounded-sm flex-shrink-0"
                                  style={{ backgroundColor: SOIL_COLOR_MAP[layer.soilType] }}
                                />
                                <input
                                  type="text"
                                  value={layer.name}
                                  onChange={(e) => patchLayer({ name: e.target.value })}
                                  className="flex-1 min-w-0 bg-white border border-[#D1D1D1] rounded px-1 py-0.5 text-[10px] font-semibold"
                                  title={`Layer ${idx + 1} name`}
                                />
                                <select
                                  value={layer.soilType}
                                  onChange={(e) =>
                                    patchLayer({ soilType: e.target.value as SoilType })
                                  }
                                  className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5 text-[9.5px]"
                                >
                                  {SOIL_TYPES.map((st) => (
                                    <option key={st} value={st}>
                                      {st}
                                    </option>
                                  ))}
                                </select>
                                <button
                                  onClick={() =>
                                    updateSelectedBorehole((bh) => ({
                                      ...bh,
                                      layers: bh.layers.filter((l) => l.id !== layer.id),
                                    }))
                                  }
                                  className="p-0.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                                  title="Delete layer"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </div>

                              <div className="grid grid-cols-4 gap-1 font-mono text-[9.5px]">
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">Top(m)</span>
                                  <input
                                    type="number"
                                    step={0.5}
                                    value={layer.topDepthM}
                                    onChange={(e) =>
                                      patchLayer({
                                        topDepthM: numOrFallback(e.target.value, layer.topDepthM),
                                      })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">Bot(m)</span>
                                  <input
                                    type="number"
                                    step={0.5}
                                    value={layer.bottomDepthM}
                                    onChange={(e) =>
                                      patchLayer({
                                        bottomDepthM: numOrFallback(
                                          e.target.value,
                                          layer.bottomDepthM
                                        ),
                                      })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">γ(kN/m³)</span>
                                  <input
                                    type="number"
                                    step={0.5}
                                    value={layer.gamma_kNm3}
                                    onChange={(e) =>
                                      patchLayer({
                                        gamma_kNm3: numOrFallback(e.target.value, layer.gamma_kNm3),
                                      })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">SPT N</span>
                                  <input
                                    type="number"
                                    step={1}
                                    value={layer.sptN}
                                    onChange={(e) =>
                                      patchLayer({ sptN: numOrFallback(e.target.value, layer.sptN) })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">c(kPa)</span>
                                  <input
                                    type="number"
                                    step={2}
                                    value={layer.c_kPa}
                                    onChange={(e) =>
                                      patchLayer({ c_kPa: numOrFallback(e.target.value, layer.c_kPa) })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">φ(°)</span>
                                  <input
                                    type="number"
                                    step={1}
                                    value={layer.phiDeg}
                                    onChange={(e) =>
                                      patchLayer({
                                        phiDeg: numOrFallback(e.target.value, layer.phiDeg),
                                      })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">qu(MPa)</span>
                                  <input
                                    type="number"
                                    step={1}
                                    value={layer.qu_MPa ?? ''}
                                    placeholder="-"
                                    onChange={(e) =>
                                      patchLayer({ qu_MPa: optionalNum(e.target.value) })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                                <label className="flex flex-col">
                                  <span className="text-[8.5px] text-slate-500">RQD(%)</span>
                                  <input
                                    type="number"
                                    step={5}
                                    value={layer.rqdPct ?? ''}
                                    placeholder="-"
                                    onChange={(e) =>
                                      patchLayer({ rqdPct: optionalNum(e.target.value) })
                                    }
                                    className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                                  />
                                </label>
                              </div>

                              <label className="inline-flex items-center gap-1.5 text-[9.5px] text-rose-700 font-semibold cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={Boolean(layer.negativeSkinFriction)}
                                  onChange={(e) =>
                                    patchLayer({ negativeSkinFriction: e.target.checked })
                                  }
                                  className="accent-rose-600"
                                />
                                Negative Skin Friction (NSF drag zone)
                              </label>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}
              </>
            )}

            {/* ================ TAB 3: OPTIMIZE ================ */}
            {rightTab === 'Optimize' && (
              <>
                <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                  <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider flex items-center gap-1">
                    <GitBranch className="w-3.5 h-3.5" /> Sounding &amp; Grouping Settings
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <div className="col-span-2">
                      <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Sounding Algorithm
                      </label>
                      <select
                        value={settings.soundingAlgo}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({
                            ...s,
                            soundingAlgo: e.target.value as SoundingAlgorithm,
                          }))
                        }
                        className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1"
                      >
                        <option value="Quadrants">Quadrants (4-Sector Nearest)</option>
                        <option value="MaxAngle">MaxAngle (Angular Gap Closure)</option>
                        <option value="Monopoly">Monopoly (Radius Envelope)</option>
                      </select>
                    </div>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Max Distance (m)
                      </span>
                      <input
                        type="number"
                        step={1}
                        value={settings.maxDistanceM}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            maxDistanceM: Math.max(2, numOrFallback(e.target.value, s.maxDistanceM)),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Monopoly Dist (m)
                      </span>
                      <input
                        type="number"
                        step={1}
                        value={settings.monopolyDistanceM}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            monopolyDistanceM: Math.max(
                              2,
                              numOrFallback(e.target.value, s.monopolyDistanceM)
                            ),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Max Angle (°)
                      </span>
                      <input
                        type="number"
                        step={5}
                        min={60}
                        max={270}
                        value={settings.maxAngleDeg}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            maxAngleDeg: numOrFallback(e.target.value, s.maxAngleDeg),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Max Group Edge (m)
                      </span>
                      <input
                        type="number"
                        step={0.5}
                        min={0.5}
                        value={settings.maxGroupEdgeM}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            maxGroupEdgeM: Math.max(
                              0.5,
                              numOrFallback(e.target.value, s.maxGroupEdgeM)
                            ),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[10px] font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.groupingAuto}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, groupingAuto: e.target.checked }))
                      }
                      className="accent-[#004A99]"
                    />
                    Auto-group close columns via Gabriel edges
                  </label>
                </div>

                <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                  <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                    IS 2911 Design &amp; Safety Factors
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Cut-Off Level (m)
                      </span>
                      <input
                        type="number"
                        step={0.25}
                        min={0}
                        value={settings.cutOffLevelM}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({
                            ...s,
                            cutOffLevelM: Math.max(0, numOrFallback(e.target.value, s.cutOffLevelM)),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Max Lateral Defl (mm)
                      </span>
                      <input
                        type="number"
                        step={1}
                        min={2}
                        max={25}
                        value={settings.maxLateralDeflMm}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            maxLateralDeflMm: Math.max(
                              2,
                              numOrFallback(e.target.value, s.maxLateralDeflMm)
                            ),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        FOS Compression
                      </span>
                      <input
                        type="number"
                        step={0.1}
                        min={1.5}
                        max={4.0}
                        value={settings.fosCompression}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({
                            ...s,
                            fosCompression: Math.max(
                              1.5,
                              numOrFallback(e.target.value, s.fosCompression)
                            ),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        FOS Tension
                      </span>
                      <input
                        type="number"
                        step={0.1}
                        min={1.5}
                        max={5.0}
                        value={settings.fosTension}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({
                            ...s,
                            fosTension: Math.max(1.5, numOrFallback(e.target.value, s.fosTension)),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <div className="col-span-2">
                      <label className="block text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Lateral Head Condition
                      </label>
                      <select
                        value={settings.lateralHeadCondition}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({
                            ...s,
                            lateralHeadCondition: e.target.value as 'Fixed' | 'Free',
                          }))
                        }
                        className="w-full bg-white border border-[#D1D1D1] rounded px-1.5 py-1"
                      >
                        <option value="Fixed">Fixed-Head (in rigid pile cap)</option>
                        <option value="Free">Free-Head (single / pinned)</option>
                      </select>
                    </div>
                  </div>
                  <div className="flex flex-col gap-1 text-[10px]">
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.includeTension}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({ ...s, includeTension: e.target.checked }))
                        }
                        className="accent-[#004A99]"
                      />
                      Check uplift / tension demand
                    </label>
                    <label className="inline-flex items-center gap-1.5 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={settings.includeNegativeSkinFriction}
                        onChange={(e) =>
                          updateSettingsManual((s) => ({
                            ...s,
                            includeNegativeSkinFriction: e.target.checked,
                          }))
                        }
                        className="accent-[#004A99]"
                      />
                      Include Negative Skin Friction (NSF) drag
                    </label>
                  </div>
                </div>

                <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                  <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                    Phase 2 Spatial Coherence
                  </div>
                  <label className="inline-flex items-center gap-1.5 text-[10px] font-medium cursor-pointer">
                    <input
                      type="checkbox"
                      checked={settings.preferCoherence}
                      onChange={(e) =>
                        setSettings((s) => ({ ...s, preferCoherence: e.target.checked }))
                      }
                      className="accent-[#004A99]"
                    />
                    Unify neighbor diameters &amp; tip levels within cost budget
                  </label>
                  <div className="grid grid-cols-3 gap-1.5 text-[10px]">
                    <label className="flex flex-col">
                      <span className="text-[9px] text-slate-500 font-semibold mb-0.5">
                        Budget (%)
                      </span>
                      <input
                        type="number"
                        step={1}
                        min={0}
                        max={30}
                        value={settings.costBudgetPct}
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            costBudgetPct: Math.max(0, numOrFallback(e.target.value, s.costBudgetPct)),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9px] text-slate-500 font-semibold mb-0.5">
                        Max Ø Types
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={settings.maxDistinctSizes ?? ''}
                        placeholder="Auto"
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            maxDistinctSizes: optionalNum(e.target.value),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9px] text-slate-500 font-semibold mb-0.5">
                        Max Tips
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={10}
                        value={settings.maxDistinctTips ?? ''}
                        placeholder="Auto"
                        onChange={(e) =>
                          setSettings((s) => ({
                            ...s,
                            maxDistinctTips: optionalNum(e.target.value),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1 py-1 font-mono"
                      />
                    </label>
                  </div>

                  <button
                    onClick={handleOptimize}
                    className="w-full flex items-center justify-center gap-1.5 py-1.5 rounded bg-[#004A99] hover:bg-[#003b7a] text-white font-bold text-[11px] cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Run 2-Phase Optimizer
                  </button>
                </div>

                {/* Optimization Summary Card */}
                {optResult && (
                  <div className="border border-[#D1D1D1] rounded p-2 space-y-1.5">
                    <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                      Last Optimization Summary
                    </div>
                    <div className="bg-[#E8F0FE] border border-[#BFDBFE] rounded p-1.5 flex items-center justify-between font-mono text-[10.5px]">
                      <span>Ref: {formatINR(optResult.optimalCostRefINR)}</span>
                      <span className="font-bold text-[#004A99]">
                        → {formatINR(optResult.totalCostINR)}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Swaps: <strong>{optResult.summary.coherenceSwapsApplied}</strong>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Pass/Warn/Fail:{' '}
                        <strong className="text-emerald-700">{optResult.summary.passGroups}</strong>/
                        <strong className="text-amber-600">{optResult.summary.warnGroups}</strong>/
                        <strong className="text-rose-600">{optResult.summary.failGroups}</strong>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Sizes: <strong>{optResult.distinctSizes.join(', ') || '-'}</strong> mm
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Tips: <strong>{optResult.distinctTipLevels.join(', ') || '-'}</strong> m
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Concrete: <strong>{optResult.summary.totalConcreteM3.toFixed(1)}</strong> m³
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Rebar: <strong>{(optResult.summary.totalRebarKg / 1000).toFixed(2)}</strong> t
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Ø Mismatches: <strong>{optResult.summary.neighborSizeMismatches}</strong>
                      </div>
                      <div className="bg-[#F8FAFC] border border-[#E2E8F0] rounded px-1.5 py-1">
                        Tip Mismatches: <strong>{optResult.summary.neighborTipMismatches}</strong>
                      </div>
                    </div>

                    {optResult.unsolvedGroupKeys.length > 0 && (
                      <div className="p-1.5 rounded bg-rose-50 border border-rose-200 text-rose-800 text-[10px]">
                        <div className="font-bold flex items-center gap-1 mb-0.5">
                          <XCircle className="w-3 h-3" /> Unsolved Groups ({optResult.unsolvedGroupKeys.length})
                        </div>
                        <div className="font-mono text-[9.5px]">
                          {optResult.unsolvedGroupKeys.join(', ')}
                        </div>
                      </div>
                    )}

                    {optResult.summary.notes.length > 0 && (
                      <div className="space-y-0.5 pt-0.5">
                        {optResult.summary.notes.map((n, i) => (
                          <div key={i} className="text-[9.5px] text-slate-600 flex items-start gap-1">
                            <span className="text-[#004A99]">•</span>
                            <span>{n}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </>
            )}

            {/* ================ TAB 4: NUMBERING ================ */}
            {rightTab === 'Numbering' && (
              <>
                <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                  <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                    Spatial Auto-Numbering
                  </div>
                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Primary Axis
                      </span>
                      <select
                        value={numberingOpts.primaryAxis}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({
                            ...o,
                            primaryAxis: e.target.value as 'X' | 'Z',
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1"
                      >
                        <option value="X">X-Axis bands (Left/Right)</option>
                        <option value="Z">Z-Axis bands (Top/Bot)</option>
                      </select>
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Mode
                      </span>
                      <select
                        value={numberingOpts.mode}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({
                            ...o,
                            mode: e.target.value as 'Fill' | 'Renumber' | 'Clear',
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1"
                      >
                        <option value="Renumber">Renumber All</option>
                        <option value="Fill">Fill Unmarked Only</option>
                        <option value="Clear">Clear All Marks</option>
                      </select>
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Prefix
                      </span>
                      <input
                        type="text"
                        value={numberingOpts.prefix}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({ ...o, prefix: e.target.value }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Suffix
                      </span>
                      <input
                        type="text"
                        value={numberingOpts.suffix}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({ ...o, suffix: e.target.value }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Start Num
                      </span>
                      <input
                        type="number"
                        min={1}
                        value={numberingOpts.startNum}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({
                            ...o,
                            startNum: Math.max(1, numOrFallback(e.target.value, 1)),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[9.5px] text-slate-500 font-semibold mb-0.5">
                        Pad Width
                      </span>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={numberingOpts.padWidth}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({
                            ...o,
                            padWidth: Math.min(5, Math.max(1, numOrFallback(e.target.value, 2))),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1.5 py-1 font-mono"
                      />
                    </label>
                  </div>
                  <div className="flex items-center gap-3 text-[10px]">
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={numberingOpts.ascX}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({ ...o, ascX: e.target.checked }))
                        }
                        className="accent-[#004A99]"
                      />
                      Ascending X
                    </label>
                    <label className="inline-flex items-center gap-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={numberingOpts.ascZ}
                        onChange={(e) =>
                          setNumberingOpts((o) => ({ ...o, ascZ: e.target.checked }))
                        }
                        className="accent-[#004A99]"
                      />
                      Ascending Z
                    </label>
                  </div>
                  <button
                    onClick={handleApplyNumbering}
                    className="w-full py-1.5 rounded bg-[#004A99] hover:bg-[#003b7a] text-white font-bold text-[11px] cursor-pointer"
                  >
                    Apply Numbering
                  </button>
                </div>

                <div className="border border-[#D1D1D1] rounded overflow-hidden">
                  <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                    Pile Marks Table ({allPilesFlat.length})
                  </div>
                  <div className="max-h-[380px] overflow-y-auto">
                    <table className="w-full text-[9.5px] font-mono border-collapse">
                      <thead className="bg-[#F3F3F3] sticky top-0 text-slate-600">
                        <tr>
                          <th className="text-left px-1.5 py-1 border-b border-[#D1D1D1]">Mark</th>
                          <th className="text-left px-1 py-1 border-b border-[#D1D1D1]">Cap</th>
                          <th className="text-right px-1.5 py-1 border-b border-[#D1D1D1]">X, Z (m)</th>
                          <th className="text-right px-1.5 py-1 border-b border-[#D1D1D1]">Size</th>
                        </tr>
                      </thead>
                      <tbody>
                        {allPilesFlat.map(({ pile, group }) => (
                          <tr
                            key={pile.locationId}
                            className="border-b border-[#F1F5F9] hover:bg-[#F8FAFC]"
                          >
                            <td className="px-1.5 py-0.5">
                              <input
                                type="text"
                                value={pileMarks[pile.locationId] ?? ''}
                                placeholder="—"
                                onChange={(e) =>
                                  setPileMarks((prev) => ({
                                    ...prev,
                                    [pile.locationId]: e.target.value,
                                  }))
                                }
                                className="w-16 bg-white border border-[#E2E8F0] rounded px-1 py-0.5 font-mono text-[9.5px] font-semibold"
                              />
                            </td>
                            <td className="px-1 py-0.5 text-[#004A99] font-semibold">
                              {group.proposal.id}
                            </td>
                            <td className="px-1.5 py-0.5 text-right text-slate-600">
                              {pile.x_m.toFixed(1)}, {pile.z_m.toFixed(1)}
                            </td>
                            <td className="px-1.5 py-0.5 text-right">
                              {group.proposal.shape === 'Square' ? '□' : 'Ø'}
                              {group.proposal.sizeMm}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </>
            )}

            {/* ================ TAB 5: DRIVING QC ================ */}
            {rightTab === 'DrivingQC' && (
              <>
                <div className="border border-[#D1D1D1] rounded p-2 bg-[#FAFAFA] space-y-2">
                  <div className="text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                    IS 2911 (Part 4) Driving / Integrity QC
                  </div>
                  <div className="grid grid-cols-3 gap-1 text-[9.5px] font-mono">
                    <label className="flex flex-col">
                      <span className="text-[8.5px] text-slate-500">Ø Tol (mm)</span>
                      <input
                        type="number"
                        value={qcOptions.sizeTolMm ?? 25}
                        onChange={(e) =>
                          setQcOptions((o) => ({
                            ...o,
                            sizeTolMm: numOrFallback(e.target.value, 25),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[8.5px] text-slate-500">Tip Tol (m)</span>
                      <input
                        type="number"
                        step={0.1}
                        value={qcOptions.tipLevelTolM ?? 0.5}
                        onChange={(e) =>
                          setQcOptions((o) => ({
                            ...o,
                            tipLevelTolM: numOrFallback(e.target.value, 0.5),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                      />
                    </label>
                    <label className="flex flex-col">
                      <span className="text-[8.5px] text-slate-500">Min Set/250</span>
                      <input
                        type="number"
                        value={qcOptions.minFinalSetBlowsPer250mm ?? 15}
                        onChange={(e) =>
                          setQcOptions((o) => ({
                            ...o,
                            minFinalSetBlowsPer250mm: numOrFallback(e.target.value, 15),
                          }))
                        }
                        className="bg-white border border-[#D1D1D1] rounded px-1 py-0.5"
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      onClick={handleLoadSampleDrivingLogs}
                      className="px-2 py-1 rounded border border-[#7BAAF7] bg-[#E8F0FE] hover:bg-[#dce8fd] text-[#004A99] font-semibold text-[10px] cursor-pointer"
                    >
                      Load Sample Logs
                    </button>
                    <button
                      onClick={() => {
                        setShowQcHalos(true);
                        setQcEvaluatedVersion((v) => v + 1);
                        notify('Evaluated driving QC & updated canvas halos');
                      }}
                      className="px-2 py-1 rounded bg-[#004A99] hover:bg-[#003b7a] text-white font-semibold text-[10px] cursor-pointer"
                    >
                      Evaluate QC
                    </button>
                    <button
                      onClick={handleAddDrivingRecord}
                      className="flex items-center justify-center gap-0.5 px-2 py-1 rounded border border-[#D1D1D1] bg-white hover:bg-[#F3F3F3] font-medium text-[10px] cursor-pointer"
                    >
                      <Plus className="w-3 h-3" /> Add Row
                    </button>
                    <button
                      onClick={() => setDrivingRecords([])}
                      className="px-2 py-1 rounded border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 font-medium text-[10px] cursor-pointer"
                    >
                      Clear Logs
                    </button>
                  </div>

                  {/* QC Summary Pills */}
                  <div className="grid grid-cols-4 gap-1 text-center">
                    {(['Good', 'NeedsReview', 'Deviation', 'Unassessed'] as DrivingQCStatus[]).map(
                      (st) => (
                        <div
                          key={st}
                          className={`rounded border px-1 py-1 ${QC_STATUS_COLORS[st].badge}`}
                        >
                          <div className="font-mono font-bold text-[12px]">
                            {qcSummary.counts[st]}
                          </div>
                          <div className="text-[8.5px] font-semibold leading-tight truncate">
                            {st === 'NeedsReview' ? 'Review' : st}
                          </div>
                        </div>
                      )
                    )}
                  </div>
                </div>

                {/* Driving Record Editor Rows */}
                <div className="border border-[#D1D1D1] rounded overflow-hidden">
                  <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                    Field Records ({drivingRecords.length})
                  </div>
                  <div className="max-h-56 overflow-y-auto divide-y divide-[#E2E8F0]">
                    {drivingRecords.length === 0 ? (
                      <div className="p-3 text-center text-slate-500 text-[10px]">
                        Click &ldquo;Load Sample Logs&rdquo; or &ldquo;+ Add Row&rdquo; to evaluate installation records against peer boreholes.
                      </div>
                    ) : (
                      drivingRecords.map((rec, idx) => {
                        const evalRec = qcSummary.records[idx];
                        const patchRec = (patch: Partial<DrivingRecord>) => {
                          setDrivingRecords((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, ...patch } : r))
                          );
                        };
                        return (
                          <div key={`${rec.locationId}-${idx}`} className="p-1.5 space-y-1 bg-white">
                            <div className="flex items-center justify-between gap-1">
                              <select
                                value={rec.locationId}
                                onChange={(e) => {
                                  const found = allPilesFlat.find(
                                    (f) => f.pile.locationId === e.target.value
                                  );
                                  patchRec({
                                    locationId: e.target.value,
                                    pileMark: found?.mark ?? e.target.value,
                                  });
                                }}
                                className="flex-1 min-w-0 bg-[#FAFAFA] border border-[#D1D1D1] rounded px-1 py-0.5 font-mono text-[10px] font-bold"
                              >
                                {allPilesFlat.map((f) => (
                                  <option key={f.pile.locationId} value={f.pile.locationId}>
                                    {f.mark} ({f.group.proposal.id})
                                  </option>
                                ))}
                              </select>
                              {evalRec && (
                                <span
                                  className={`px-1.5 py-0.5 rounded border text-[9px] font-bold ${QC_STATUS_COLORS[evalRec.status].badge}`}
                                >
                                  {evalRec.status}
                                </span>
                              )}
                              <button
                                onClick={() =>
                                  setDrivingRecords((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-0.5 text-rose-600 hover:bg-rose-50 rounded cursor-pointer"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                            <div className="grid grid-cols-3 gap-1 font-mono text-[9.5px]">
                              <label className="flex flex-col">
                                <span className="text-[8px] text-slate-500">Ø (mm)</span>
                                <input
                                  type="number"
                                  value={rec.measuredSizeMm ?? ''}
                                  onChange={(e) =>
                                    patchRec({ measuredSizeMm: optionalNum(e.target.value) })
                                  }
                                  className="border border-[#D1D1D1] rounded px-1 py-0.5"
                                />
                              </label>
                              <label className="flex flex-col">
                                <span className="text-[8px] text-slate-500">Tip (m)</span>
                                <input
                                  type="number"
                                  step={0.1}
                                  value={rec.measuredTipLevelM ?? ''}
                                  onChange={(e) =>
                                    patchRec({ measuredTipLevelM: optionalNum(e.target.value) })
                                  }
                                  className="border border-[#D1D1D1] rounded px-1 py-0.5"
                                />
                              </label>
                              <label className="flex flex-col">
                                <span className="text-[8px] text-slate-500">Set/250mm</span>
                                <input
                                  type="number"
                                  value={rec.finalSetBlowsPer250mm ?? ''}
                                  onChange={(e) =>
                                    patchRec({
                                      finalSetBlowsPer250mm: optionalNum(e.target.value),
                                    })
                                  }
                                  className="border border-[#D1D1D1] rounded px-1 py-0.5"
                                />
                              </label>
                              <label className="flex flex-col">
                                <span className="text-[8px] text-slate-500">Drop (%)</span>
                                <input
                                  type="number"
                                  value={rec.endTrendDropPct ?? ''}
                                  onChange={(e) =>
                                    patchRec({ endTrendDropPct: optionalNum(e.target.value) })
                                  }
                                  className="border border-[#D1D1D1] rounded px-1 py-0.5"
                                />
                              </label>
                              <label className="flex flex-col">
                                <span className="text-[8px] text-slate-500">Energy (kJ)</span>
                                <input
                                  type="number"
                                  value={rec.energyKJ ?? ''}
                                  onChange={(e) =>
                                    patchRec({ energyKJ: optionalNum(e.target.value) })
                                  }
                                  className="border border-[#D1D1D1] rounded px-1 py-0.5"
                                />
                              </label>
                              <label className="flex flex-col">
                                <span className="text-[8px] text-slate-500">Override</span>
                                <select
                                  value={rec.overrideStatus ?? ''}
                                  onChange={(e) =>
                                    patchRec({
                                      overrideStatus: e.target.value
                                        ? (e.target.value as 'Good' | 'NeedsReview' | 'Deviation')
                                        : undefined,
                                    })
                                  }
                                  className="border border-[#D1D1D1] rounded px-0.5 py-0.5 bg-white"
                                >
                                  <option value="">Auto</option>
                                  <option value="Good">Good</option>
                                  <option value="NeedsReview">Review</option>
                                  <option value="Deviation">Dev</option>
                                </select>
                              </label>
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>

                {/* Evaluated QC & Peer Borehole Comparison Details */}
                {qcSummary.records.length > 0 && (
                  <div className="border border-[#D1D1D1] rounded overflow-hidden">
                    <div className="bg-[#FAFAFA] border-b border-[#D1D1D1] px-2 py-1 text-[10px] font-bold text-[#004A99] uppercase tracking-wider">
                      Peer Comparison &amp; Diagnostics
                    </div>
                    <div className="max-h-52 overflow-y-auto divide-y divide-[#F1F5F9]">
                      {qcSummary.records.map((er, i) => (
                        <div key={`${er.locationId}-eval-${i}`} className="p-1.5 text-[9.5px] space-y-0.5">
                          <div className="flex items-center justify-between">
                            <span className="font-mono font-bold text-slate-800 flex items-center gap-1">
                              {er.status === 'Good' && (
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                              )}
                              {er.status === 'NeedsReview' && (
                                <AlertTriangle className="w-3 h-3 text-amber-600" />
                              )}
                              {er.status === 'Deviation' && (
                                <XCircle className="w-3 h-3 text-rose-600" />
                              )}
                              {er.pileMark}
                              {er.overrideApplied && (
                                <span className="px-1 rounded bg-slate-200 text-slate-700 text-[8.5px]">
                                  Override
                                </span>
                              )}
                            </span>
                            <span className="font-mono text-[9px] text-slate-500">
                              Peers: {er.peerCount}
                              {er.peerMedianTipM !== undefined
                                ? ` · Med ${er.peerMedianTipM.toFixed(2)}m`
                                : ''}
                            </span>
                          </div>
                          {er.checks.map((ck, ci) => (
                            <div
                              key={ci}
                              className="flex items-center justify-between gap-1 text-[9px] pl-4"
                            >
                              <span className="text-slate-600 truncate" title={ck.message}>
                                {ck.name}: {ck.message}
                              </span>
                              <span
                                className={`px-1 rounded border font-semibold flex-shrink-0 ${QC_STATUS_COLORS[ck.status].badge}`}
                              >
                                {ck.status === 'NeedsReview' ? 'Rev' : ck.status}
                              </span>
                            </div>
                          ))}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

export default PilePlanStudioView;
