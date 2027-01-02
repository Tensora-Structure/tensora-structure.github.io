import React, { useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Box,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Grid,
  Layers,
  Mountain,
  Plus,
  Printer,
  RefreshCw,
  Scissors,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  XCircle,
} from 'lucide-react';
import {
  type BarSpacingSpec,
  type BbsRow,
  type FoundationCheckItem,
  type RaftColumnLoad,
  type SoilProfileParams,
} from '../lib/foundationStudioEngine';
import {
  computeConsolidationTimeCurve,
  designRetainingWallIS14458,
  optimizeRetainingWallIS14458,
  designSlopedFootingIS456,
  optimizeSlopedFootingIS456,
  solvePiledRaftWinklerFEM,
  optimizePiledRaftIS2950,
  solveRaftEnvelopeFEM,
  type ConsolidationTimeResult,
  type LShapeCutout,
  type PiledRaftInput,
  type PiledRaftResult,
  type RaftEnvelopeInput,
  type RaftEnvelopeResult,
  type RaftLoadCombo,
  type RaftOpening,
  type RaftPileSpec,
  type RetainingWallInput,
  type RetainingWallMemberDesign,
  type RetainingWallResult,
  type SlopedFootingInput,
  type SlopedFootingResult,
} from '../lib/foundationAdvancedEngine';
import {
  exportFoundationBbsCsv,
  openPrintableFoundationReport,
  type FoundationBbsRow,
  type FoundationBoqRow,
  type FoundationCalcSheetInput,
  type FoundationCheckRow,
} from '../lib/foundationReportExporter';
import {
  FoundationViewport3D,
  type FoundationScene3D,
  type RaftPile3D,
} from './FoundationViewport3D';
import type { AnalysisResults, SingleCaseResult } from '../types';

// ---------------------------------------------------------------------------
// SHARED TYPES, FORMATTERS & COLOR RAMPS
// ---------------------------------------------------------------------------

export interface FoundationTakeoffPayload {
  source: string;
  label: string;
  concreteVolM3: number;
  rebarWeightKg: number;
  pileConcreteVolM3?: number;
  excavationVolM3?: number;
  formworkAreaM2?: number;
  pccVolM3?: number;
  bbsRows?: BbsRow[];
  moduleKey?: string;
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

export interface PiledRaftViewProps {
  initialColumns: RaftColumnLoad[];
  results?: AnalysisResults;
  fck?: number;
  fy?: number;
  depthMm?: number;
  soil: SoilProfileParams;
  onSoilChange?: (next: SoilProfileParams) => void;
  onExportTakeoff?: (payload: FoundationTakeoffPayload) => void;
}

export interface SlopedRetainingViewProps {
  fck?: number;
  fy?: number;
  soil: SoilProfileParams;
  onSoilChange?: (next: SoilProfileParams) => void;
  initialP?: number;
  initialColBmm?: number;
  initialColHmm?: number;
  onExportTakeoff?: (payload: FoundationTakeoffPayload) => void;
}

export interface ConsolidationTimeCardProps {
  ultimateConsolidationMm: number;
  drainagePathH_m: number;
  defaultCv?: number;
}

const fmt = (n: number, d = 1): string => (Number.isFinite(n) ? n.toFixed(d) : '0.0');
const fmtInt = (n: number): string => (Number.isFinite(n) ? Math.round(n).toString() : '0');
const fmtBar = (b?: BarSpacingSpec): string =>
  b ? `T${Math.round(b.diaMm)} @ ${fmtInt(b.spacingMm)} c/c` : '—';
const todayIso = (): string => new Date().toISOString().slice(0, 10);

function clamp(v: number, lo: number, hi: number): number {
  if (!Number.isFinite(v)) return lo;
  return Math.max(lo, Math.min(hi, v));
}

function fmtDurationMonths(months: number): string {
  if (!Number.isFinite(months) || months <= 0) return '0 mo';
  if (months < 1) return `${Math.max(1, Math.round(months * 30.4))} d`;
  if (months >= 24) return `${(months / 12).toFixed(1)} yr`;
  return `${months.toFixed(1)} mo`;
}

function sampleHeatColor(tRaw: number): string {
  const t = clamp(tRaw, 0, 1);
  const stops: ReadonlyArray<[number, number, number, number]> = [
    [0.0, 29, 78, 216],
    [0.25, 6, 182, 212],
    [0.5, 34, 197, 94],
    [0.75, 250, 204, 21],
    [1.0, 220, 38, 38],
  ];
  for (let i = 0; i < stops.length - 1; i++) {
    const [t0, r0, g0, b0] = stops[i];
    const [t1, r1, g1, b1] = stops[i + 1];
    if (t <= t1) {
      const f = (t - t0) / Math.max(1e-6, t1 - t0);
      return `rgb(${Math.round(r0 + (r1 - r0) * f)},${Math.round(g0 + (g1 - g0) * f)},${Math.round(b0 + (b1 - b0) * f)})`;
    }
  }
  return 'rgb(220,38,38)';
}

function sampleDivergingColor(v: number, absMax: number): string {
  if (absMax <= 1e-6) return 'rgb(241,245,249)';
  const t = clamp(v / absMax, -1, 1);
  if (t >= 0) {
    return `rgb(${Math.round(248 - 28 * t)},${Math.round(250 - 208 * t)},${Math.round(252 - 214 * t)})`;
  }
  const u = -t;
  return `rgb(${Math.round(248 - 219 * u)},${Math.round(250 - 172 * u)},${Math.round(252 - 36 * u)})`;
}

function sampleGridBilinear(
  xs: number[],
  zs: number[],
  grid: number[][] | undefined,
  x: number,
  z: number
): number {
  const nx = xs.length;
  const nz = zs.length;
  if (!grid || nx === 0 || nz === 0) return 0;
  const findIdx = (arr: number[], val: number): [number, number, number] => {
    if (arr.length <= 1 || val <= arr[0]) return [0, 0, 0];
    if (val >= arr[arr.length - 1]) return [arr.length - 1, arr.length - 1, 0];
    for (let i = 0; i < arr.length - 1; i++) {
      if (val >= arr[i] && val <= arr[i + 1]) {
        const span = Math.max(1e-9, arr[i + 1] - arr[i]);
        return [i, i + 1, clamp((val - arr[i]) / span, 0, 1)];
      }
    }
    return [0, 0, 0];
  };
  const [ix0, ix1, tx] = findIdx(xs, x);
  const [iz0, iz1, tz] = findIdx(zs, z);
  const g00 = grid[iz0]?.[ix0] ?? 0;
  const g10 = grid[iz0]?.[ix1] ?? 0;
  const g01 = grid[iz1]?.[ix0] ?? 0;
  const g11 = grid[iz1]?.[ix1] ?? 0;
  return (g00 * (1 - tx) + g10 * tx) * (1 - tz) + (g01 * (1 - tx) + g11 * tx) * tz;
}

function isPointInsideCutout(
  x: number,
  z: number,
  L: number,
  B: number,
  openings: RaftOpening[],
  lShape?: LShapeCutout
): boolean {
  if (lShape && lShape.w_m > 0 && lShape.h_m > 0) {
    const w = Math.min(L * 0.9, lShape.w_m);
    const h = Math.min(B * 0.9, lShape.h_m);
    if (lShape.corner === 'NE' && x > L / 2 - w && z > B / 2 - h) return true;
    if (lShape.corner === 'NW' && x < -L / 2 + w && z > B / 2 - h) return true;
    if (lShape.corner === 'SE' && x > L / 2 - w && z < -B / 2 + h) return true;
    if (lShape.corner === 'SW' && x < -L / 2 + w && z < -B / 2 + h) return true;
  }
  for (const op of openings) {
    if (op.w_m <= 0 || op.h_m <= 0) continue;
    if (Math.abs(x - op.x_m) < op.w_m / 2 && Math.abs(z - op.z_m) < op.h_m / 2) return true;
  }
  return false;
}

function getRatioTone(ratio: number): { text: string; bg: string; border: string; hex: string } {
  if (!Number.isFinite(ratio) || ratio > 1.0 + 1e-6) {
    return { text: 'text-rose-700', bg: 'bg-rose-50', border: 'border-rose-200', hex: '#e11d48' };
  }
  if (ratio >= 0.8) {
    return { text: 'text-amber-700', bg: 'bg-amber-50', border: 'border-amber-200', hex: '#d97706' };
  }
  return { text: 'text-emerald-700', bg: 'bg-emerald-50', border: 'border-emerald-200', hex: '#059669' };
}

function toReportBbsRows(rows: BbsRow[]): FoundationBbsRow[] {
  return rows.map((r) => {
    const unitWt = ((Math.PI * r.diaMm * r.diaMm) / 4 / 1e6) * 7850;
    const shapeCode =
      r.shape === 'Straight'
        ? 'IS-00'
        : r.shape === 'L-Bar'
          ? 'IS-11'
          : r.shape === 'U-Bar'
            ? 'IS-21'
            : r.shape === 'Stirrup'
              ? 'IS-51'
              : 'IS-12';
    return {
      mark: r.mark,
      member: r.description,
      shapeCode,
      diaMm: r.diaMm,
      spacingOrCount: r.spacingMm ? `${Math.round(r.spacingMm)} c/c (${r.count} nos)` : `${r.count} nos`,
      cutLengthM: r.cuttingLengthMm / 1000,
      totalCount: r.count,
      totalLengthM: r.totalLengthM,
      unitWtKgM: unitWt,
      totalWeightKg: r.weightKg,
      formula: r.shape,
    };
  });
}

function toReportChecks(checks: FoundationCheckItem[]): FoundationCheckRow[] {
  return checks.map((c) => {
    const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
    return {
      id: c.id,
      category: c.category,
      name: c.name,
      clause: c.clause,
      demand: `${fmt(c.demand, dec)} ${c.unit}`,
      capacity: `${fmt(c.capacity, dec)} ${c.unit}`,
      ratio: c.ratio,
      status: c.status,
      note: c.note,
    };
  });
}

function buildBasicBoqRows(
  fck: number,
  fy: number,
  concreteVolM3: number,
  rebarWeightKg: number,
  pileConcreteVolM3 = 0,
  pccVolM3 = 0
): FoundationBoqRow[] {
  const concRate = 5800 + Math.max(0, fck - 20) * 140;
  const rows: FoundationBoqRow[] = [
    {
      item: `RCC Concrete (M${Math.round(fck)})`,
      spec: `IS 456:2000 ready-mix / cast-in-situ`,
      quantity: Number(concreteVolM3.toFixed(2)),
      unit: 'm³',
      rateINR: concRate,
      amountINR: concreteVolM3 * concRate,
    },
  ];
  if (pileConcreteVolM3 > 0.001) {
    const pileRate = concRate + 650;
    rows.push({
      item: `Pile Concrete (M${Math.round(fck)} Tremie)`,
      spec: `IS 2911 cast-in-situ bored piles`,
      quantity: Number(pileConcreteVolM3.toFixed(2)),
      unit: 'm³',
      rateINR: pileRate,
      amountINR: pileConcreteVolM3 * pileRate,
    });
  }
  if (pccVolM3 > 0.001) {
    const pccRate = 4100;
    rows.push({
      item: 'PCC Blinding (M10)',
      spec: '100 mm levelling course under footing',
      quantity: Number(pccVolM3.toFixed(2)),
      unit: 'm³',
      rateINR: pccRate,
      amountINR: pccVolM3 * pccRate,
    });
  }
  const steelRate = 78;
  rows.push({
    item: `HYSD Reinforcement (Fe${Math.round(fy)})`,
    spec: 'IS 1786 cut, bent & placed per IS 2502',
    quantity: Number(rebarWeightKg.toFixed(1)),
    unit: 'kg',
    rateINR: steelRate,
    amountINR: rebarWeightKg * steelRate,
  });
  return rows;
}

// ---------------------------------------------------------------------------
// SHARED COMPACT CAD UI PRIMITIVES
// ---------------------------------------------------------------------------

function StatusPill({ status, label }: { status: 'PASS' | 'FAIL' | 'WARN'; label?: string }) {
  const cls =
    status === 'PASS'
      ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
      : status === 'WARN'
        ? 'bg-amber-50 text-amber-700 border-amber-200'
        : 'bg-rose-50 text-rose-700 border-rose-200';
  const Icon = status === 'PASS' ? CheckCircle2 : status === 'WARN' ? AlertTriangle : XCircle;
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide ${cls}`}>
      <Icon className="h-3 w-3 shrink-0" />
      {label ?? status}
    </span>
  );
}

function SectionHeading({
  icon: Icon,
  title,
  right,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  right?: React.ReactNode;
}) {
  return (
    <div className="mb-1.5 flex items-center justify-between border-b border-[#E5E7EB] pb-1">
      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#004A99]">
        <Icon className="h-3 w-3" />
        <span>{title}</span>
      </div>
      {right}
    </div>
  );
}

function NumInput({
  label,
  value,
  onChange,
  step = 0.1,
  min,
  max,
  unit,
  className = '',
  disabled = false,
}: {
  label: string;
  value: number;
  onChange: (next: number) => void;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <label className={`flex flex-col gap-0.5 ${className}`}>
      <span className="truncate text-[10px] font-medium text-slate-600">
        {label}
        {unit ? <span className="ml-0.5 text-slate-400">({unit})</span> : null}
      </span>
      <input
        type="number"
        value={Number.isFinite(value) ? value : 0}
        step={step}
        min={min}
        max={max}
        disabled={disabled}
        onChange={(e) => {
          const v = Number(e.target.value);
          if (Number.isFinite(v)) onChange(v);
        }}
        className="w-full rounded border border-[#D1D1D1] bg-white px-1.5 py-1 font-mono text-[11px] text-slate-800 outline-none transition-colors focus:border-[#004A99] focus:ring-1 focus:ring-[#004A99]/20 disabled:bg-[#F3F3F3] disabled:text-slate-400"
      />
    </label>
  );
}

function CheckListCompact({ checks }: { checks: FoundationCheckItem[] }) {
  return (
    <div className="space-y-1">
      {checks.map((c) => {
        const tone =
          c.status === 'PASS'
            ? { bar: 'bg-emerald-500', text: 'text-emerald-700' }
            : c.status === 'WARN'
              ? { bar: 'bg-amber-500', text: 'text-amber-700' }
              : { bar: 'bg-rose-500', text: 'text-rose-700' };
        const pct = clamp(c.ratio * 100, 0, 100);
        const dec = c.unit === 'MPa' || c.unit === 'ratio' ? 3 : c.unit === 'FOS' ? 2 : 1;
        return (
          <div key={c.id} className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate text-[10px] font-semibold text-slate-800">{c.name}</div>
                <div className="text-[9px] text-slate-500">{c.clause}</div>
              </div>
              <span className={`shrink-0 font-mono text-[10px] font-bold ${tone.text}`}>
                {fmt(c.ratio, 2)}
              </span>
            </div>
            <div className="mt-1 flex items-center gap-2">
              <div className="h-1 flex-1 overflow-hidden rounded-full bg-slate-200">
                <div className={`h-full ${tone.bar}`} style={{ width: `${pct}%` }} />
              </div>
              <span className="shrink-0 font-mono text-[9px] text-slate-500">
                {fmt(c.demand, dec)} / {fmt(c.capacity, dec)} {c.unit}
              </span>
            </div>
            {c.note ? <div className="mt-0.5 text-[9px] text-amber-700">{c.note}</div> : null}
          </div>
        );
      })}
    </div>
  );
}

function BbsMiniTable({ rows }: { rows: BbsRow[] }) {
  const totalKg = rows.reduce((s, r) => s + r.weightKg, 0);
  const totalM = rows.reduce((s, r) => s + r.totalLengthM, 0);
  return (
    <div className="overflow-x-auto rounded border border-[#D1D1D1]">
      <table className="w-full border-collapse text-left text-[10px]">
        <thead className="bg-[#F3F3F3] text-slate-600">
          <tr>
            <th className="border-b border-[#D1D1D1] px-1.5 py-1 font-semibold">Mark</th>
            <th className="border-b border-[#D1D1D1] px-1.5 py-1 font-semibold">Bar</th>
            <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right font-semibold">No.</th>
            <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right font-semibold">Cut(m)</th>
            <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right font-semibold">Wt(kg)</th>
          </tr>
        </thead>
        <tbody className="bg-white">
          {rows.map((r) => (
            <tr key={r.mark} className="border-b border-[#EFEFEF] last:border-b-0">
              <td className="px-1.5 py-1 font-mono font-semibold text-[#004A99]" title={r.description}>
                {r.mark}
              </td>
              <td className="px-1.5 py-1 font-mono text-slate-700">
                T{r.diaMm}
                {r.spacingMm ? `@${Math.round(r.spacingMm)}` : ''}
              </td>
              <td className="px-1.5 py-1 text-right font-mono text-slate-700">{r.count}</td>
              <td className="px-1.5 py-1 text-right font-mono text-slate-700">
                {(r.cuttingLengthMm / 1000).toFixed(2)}
              </td>
              <td className="px-1.5 py-1 text-right font-mono font-semibold text-slate-800">
                {fmt(r.weightKg, 1)}
              </td>
            </tr>
          ))}
        </tbody>
        <tfoot className="bg-[#F3F3F3] font-semibold text-slate-800">
          <tr>
            <td colSpan={3} className="border-t border-[#D1D1D1] px-1.5 py-1 text-[9px] uppercase">
              Total ({fmt(totalM, 1)} m)
            </td>
            <td colSpan={2} className="border-t border-[#D1D1D1] px-1.5 py-1 text-right font-mono text-[#004A99]">
              {fmt(totalKg, 1)} kg
            </td>
          </tr>
        </tfoot>
      </table>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. PILED-RAFT HYBRID FEM & MULTI-COMBO ENVELOPE VIEW
// ---------------------------------------------------------------------------

type RaftLayer = 'q' | 'w' | 'mxx' | 'mzz' | 'mxy';
type EnvLayer = 'q' | 'w' | 'mxBot' | 'mxTop' | 'mzBot' | 'mzTop';

function buildFallbackRaftColumns(): RaftColumnLoad[] {
  return [
    { id: 'C1', x_m: -3.6, z_m: -2.8, colB_mm: 450, colH_mm: 450, P_kN: 1450, Mx_kNm: 22, Mz_kNm: 14 },
    { id: 'C2', x_m: 0.0, z_m: -2.8, colB_mm: 500, colH_mm: 500, P_kN: 2150, Mx_kNm: -10, Mz_kNm: 16 },
    { id: 'C3', x_m: 3.6, z_m: -2.8, colB_mm: 450, colH_mm: 450, P_kN: 1550, Mx_kNm: -20, Mz_kNm: 12 },
    { id: 'C4', x_m: -3.6, z_m: 2.8, colB_mm: 450, colH_mm: 450, P_kN: 1500, Mx_kNm: 18, Mz_kNm: -15 },
    { id: 'C5', x_m: 0.0, z_m: 2.8, colB_mm: 500, colH_mm: 500, P_kN: 2280, Mx_kNm: 8, Mz_kNm: -18 },
    { id: 'C6', x_m: 3.6, z_m: 2.8, colB_mm: 450, colH_mm: 450, P_kN: 1620, Mx_kNm: -24, Mz_kNm: -16 },
  ];
}

function generateAutoPileGrid(
  L: number,
  B: number,
  countX: number,
  countZ: number,
  diaMm: number,
  lengthM: number,
  qGeoAllowKN: number,
  qGeoUltKN: number,
  openings: RaftOpening[],
  lShape?: LShapeCutout
): RaftPileSpec[] {
  const marginX = Math.max(0.75, (diaMm / 1000) * 1.5);
  const marginZ = Math.max(0.75, (diaMm / 1000) * 1.5);
  const nx = Math.max(1, Math.min(8, Math.round(countX)));
  const nz = Math.max(1, Math.min(8, Math.round(countZ)));
  const xLo = -L / 2 + marginX;
  const xHi = L / 2 - marginX;
  const zLo = -B / 2 + marginZ;
  const zHi = B / 2 - marginZ;
  const list: RaftPileSpec[] = [];
  let idx = 1;
  for (let iz = 0; iz < nz; iz++) {
    const z = nz === 1 ? 0 : zLo + ((zHi - zLo) * iz) / (nz - 1);
    for (let ix = 0; ix < nx; ix++) {
      const x = nx === 1 ? 0 : xLo + ((xHi - xLo) * ix) / (nx - 1);
      if (isPointInsideCutout(x, z, L, B, openings, lShape)) continue;
      list.push({
        id: `P${idx++}`,
        x_m: Number(x.toFixed(2)),
        z_m: Number(z.toFixed(2)),
        diaMm,
        lengthM,
        qGeoAllowKN,
        qGeoUltKN,
      });
    }
  }
  return list;
}

export function PiledRaftView({
  initialColumns,
  results,
  fck = 30,
  fy = 500,
  depthMm = 700,
  soil,
  onSoilChange,
  onExportTakeoff,
}: PiledRaftViewProps) {
  const seedCols = useMemo(
    () => (initialColumns && initialColumns.length > 0 ? initialColumns : buildFallbackRaftColumns()),
    [initialColumns]
  );

  const initialDims = useMemo(() => {
    const maxX = Math.max(...seedCols.map((c) => Math.abs(c.x_m)), 2.5);
    const maxZ = Math.max(...seedCols.map((c) => Math.abs(c.z_m)), 2.0);
    return {
      L: Math.max(6, Math.ceil((maxX * 2 + 2.8) * 2) / 2),
      B: Math.max(5, Math.ceil((maxZ * 2 + 2.8) * 2) / 2),
    };
  }, [seedCols]);

  const [columns, setColumns] = useState<RaftColumnLoad[]>(seedCols);
  const [L_m, setL_m] = useState<number>(initialDims.L);
  const [B_m, setB_m] = useState<number>(initialDims.B);
  const [D_mm, setD_mm] = useState<number>(Math.max(400, depthMm));
  const [fckVal, setFckVal] = useState<number>(Math.max(20, fck));
  const [Df_m, setDf_m] = useState<number>(1.8);
  const [autoKs, setAutoKs] = useState<boolean>(true);
  const [ksInput, setKsInput] = useState<number>(18000);
  const [nx, setNx] = useState<number>(14);
  const [nz, setNz] = useState<number>(12);
  const [includeSelfWeight, setIncludeSelfWeight] = useState<boolean>(true);
  const [autoGroupEfficiency, setAutoGroupEfficiency] = useState<boolean>(true);

  // Cutouts
  const [lCorner, setLCorner] = useState<'None' | LShapeCutout['corner']>('None');
  const [lW, setLW] = useState<number>(2.5);
  const [lH, setLH] = useState<number>(2.0);
  const [openings, setOpenings] = useState<RaftOpening[]>([]);

  // Coupled piles
  const [gridNx, setGridNx] = useState<number>(3);
  const [gridNz, setGridNz] = useState<number>(2);
  const [defaultDia, setDefaultDia] = useState<number>(600);
  const [defaultLen, setDefaultLen] = useState<number>(14);
  const [defaultQAllow, setDefaultQAllow] = useState<number>(950);
  const [defaultQUlt, setDefaultQUlt] = useState<number>(2350);
  const [piles, setPiles] = useState<RaftPileSpec[]>(() =>
    generateAutoPileGrid(initialDims.L, initialDims.B, 3, 2, 600, 14, 950, 2350, [])
  );

  // View & layer state
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [layer, setLayer] = useState<RaftLayer>('q');
  const [envLayer, setEnvLayer] = useState<EnvLayer>('q');
  const [displayEnvelope, setDisplayEnvelope] = useState<boolean>(false);
  const [hoverInfo, setHoverInfo] = useState<{
    svgX: number;
    svgY: number;
    x: number;
    z: number;
    q: number;
    w: number;
    mxx: number;
    mzz: number;
    mxy: number;
    mxBot: number;
    mxTop: number;
    mzBot: number;
    mzTop: number;
    inactive: boolean;
  } | null>(null);
  const [envelopeState, setEnvelopeState] = useState<{
    result: RaftEnvelopeResult;
    key: string;
  } | null>(null);
  const [runningEnv, setRunningEnv] = useState<boolean>(false);
  const [isManualEdit, setIsManualEdit] = useState<boolean>(false);
  const [autoSync, setAutoSync] = useState<boolean>(true);
  const [hasSyncedOnce, setHasSyncedOnce] = useState<boolean>(false);
  const [optBanner, setOptBanner] = useState<{ text: string; tone: 'pass' | 'fail' } | null>(null);

  const markManual = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
  };

  const svgRef = useRef<SVGSVGElement | null>(null);

  const lShapeCutout: LShapeCutout | undefined = useMemo(
    () => (lCorner === 'None' ? undefined : { corner: lCorner, w_m: Math.max(0, lW), h_m: Math.max(0, lH) }),
    [lCorner, lW, lH]
  );

  const modelKey = useMemo(
    () =>
      JSON.stringify({
        L_m,
        B_m,
        D_mm,
        Df_m,
        autoKs,
        ksInput,
        nx,
        nz,
        includeSelfWeight,
        autoGroupEfficiency,
        lShapeCutout,
        openings,
        piles,
        columns,
        soil,
        fckVal,
        fy,
      }),
    [
      L_m,
      B_m,
      D_mm,
      Df_m,
      autoKs,
      ksInput,
      nx,
      nz,
      includeSelfWeight,
      autoGroupEfficiency,
      lShapeCutout,
      openings,
      piles,
      columns,
      soil,
      fckVal,
      fy,
    ]
  );

  const result: PiledRaftResult = useMemo(() => {
    const input: PiledRaftInput = {
      L_m: Math.max(2, L_m),
      B_m: Math.max(2, B_m),
      D_mm: Math.max(250, D_mm),
      Df_m: Math.max(0.4, Df_m),
      columns,
      piles,
      soil,
      ks_kNm3: autoKs ? undefined : Math.max(500, ksInput),
      openings,
      lShapeCutout,
      nx: Math.round(clamp(nx, 8, 24)),
      nz: Math.round(clamp(nz, 8, 24)),
      fck_MPa: fckVal,
      fy_MPa: fy,
      cover_mm: 50,
      includeSelfWeight,
      autoGroupEfficiency,
    };
    return solvePiledRaftWinklerFEM(input);
  }, [
    L_m,
    B_m,
    D_mm,
    Df_m,
    columns,
    piles,
    soil,
    autoKs,
    ksInput,
    openings,
    lShapeCutout,
    nx,
    nz,
    fckVal,
    fy,
    includeSelfWeight,
    autoGroupEfficiency,
  ]);

  const envelopeStale = Boolean(envelopeState && envelopeState.key !== modelKey);
  const envResult = displayEnvelope && envelopeState ? envelopeState.result : null;

  const handleRunEnvelope = () => {
    setRunningEnv(true);
    window.setTimeout(() => {
      try {
        // Read real concurrent combinations from solver3D results.caseResults (exclude CASE_* and ENVELOPE)
        const realCombos: RaftLoadCombo[] = [];
        if (results?.isAnalyzed && results.caseResults) {
          const entries = (Object.values(results.caseResults) as SingleCaseResult[]).filter((cr) => {
            const id = cr.caseOrComboId || '';
            const k = id.toLowerCase();
            return !id.startsWith('CASE_') && !k.startsWith('case_') && id !== 'ENVELOPE' && k !== 'envelope';
          });
          for (const cr of entries) {
            const id = cr.caseOrComboId;
            const name = cr.label || id;
            const isSLS = Boolean(cr.isServiceability);
            const factorMatch = id.match(/1\.\d+/) || name.match(/1\.\d+/);
            const inferredUlsFactor = factorMatch ? clamp(Number(factorMatch[0]), 1.0, 2.0) : 1.5;
            const matchedCols: RaftColumnLoad[] = [];
            for (const c of columns) {
              const r = cr.reactions[c.id];
              if (!r) continue;
              const fyVal = Number.isFinite(r.fy) ? r.fy : 0;
              const mX = Number.isFinite(r.mz || 0) ? (r.mz || 0) : 0;
              const mZ = Number.isFinite(r.mx || 0) ? -(r.mx || 0) : 0;
              if (isSLS) {
                matchedCols.push({
                  ...c,
                  P_kN: fyVal,
                  Mx_kNm: mX,
                  Mz_kNm: mZ,
                  Pu_kN: fyVal * 1.5,
                  Mux_kNm: mX * 1.5,
                  Muz_kNm: mZ * 1.5,
                });
              } else {
                matchedCols.push({
                  ...c,
                  P_kN: fyVal / inferredUlsFactor,
                  Mx_kNm: mX / inferredUlsFactor,
                  Mz_kNm: mZ / inferredUlsFactor,
                  Pu_kN: fyVal,
                  Mux_kNm: mX,
                  Muz_kNm: mZ,
                });
              }
            }
            if (matchedCols.length > 0) {
              realCombos.push({
                id,
                name,
                isSLS,
                isLateral: /eq|el|wl|wind|seismic/i.test(`${id} ${name}`),
                columns: matchedCols,
              });
            }
          }
        }

        // If no analyzed caseResults match the columns, envelope only the current user-entered column load set (no fabricated EQ combos)
        const combos: RaftLoadCombo[] =
          realCombos.length > 0
            ? realCombos
            : [
                {
                  id: 'ACTIVE-SLS',
                  name: 'Active Column Set (SLS)',
                  isSLS: true,
                  isLateral: false,
                  columns: columns.map((c) => ({ ...c })),
                },
                {
                  id: 'ACTIVE-ULS',
                  name: 'Active Column Set (1.5× ULS)',
                  isSLS: false,
                  isLateral: false,
                  columns: columns.map((c) => ({
                    ...c,
                    P_kN: c.Pu_kN ?? c.P_kN * 1.5,
                    Mx_kNm: c.Mux_kNm ?? (c.Mx_kNm ?? 0) * 1.5,
                    Mz_kNm: c.Muz_kNm ?? (c.Mz_kNm ?? 0) * 1.5,
                    Pu_kN: c.Pu_kN ?? c.P_kN * 1.5,
                    Mux_kNm: c.Mux_kNm ?? (c.Mx_kNm ?? 0) * 1.5,
                    Muz_kNm: c.Muz_kNm ?? (c.Mz_kNm ?? 0) * 1.5,
                  })),
                },
              ];

        const envInput: RaftEnvelopeInput = {
          L_m: Math.max(2, L_m),
          B_m: Math.max(2, B_m),
          D_mm: Math.max(250, D_mm),
          Df_m: Math.max(0.4, Df_m),
          soil,
          ks_kNm3: autoKs ? undefined : Math.max(500, ksInput),
          piles,
          openings,
          lShapeCutout,
          combos,
          nx: Math.round(clamp(nx, 8, 24)),
          nz: Math.round(clamp(nz, 8, 24)),
          fck_MPa: fckVal,
          fy_MPa: fy,
          cover_mm: 50,
          includeSelfWeight,
          autoGroupEfficiency,
        };
        const res = solveRaftEnvelopeFEM(envInput);
        setEnvelopeState({ result: res, key: modelKey });
        setDisplayEnvelope(true);
      } finally {
        setRunningEnv(false);
      }
    }, 10);
  };

  // Active grid for 2D contour plot
  const contourSpec = useMemo(() => {
    if (envResult) {
      const map: Record<EnvLayer, { grid: number[][]; unit: string; diverging: boolean; title: string }> = {
        q: { grid: envResult.qMaxGridEnvelope, unit: 'kPa', diverging: false, title: 'Envelope Soil Pressure q_max' },
        w: { grid: envResult.wGridEnvelopeMm, unit: 'mm', diverging: false, title: 'Envelope Settlement w_max' },
        mxBot: { grid: envResult.mxBotEnvelope, unit: 'kNm/m', diverging: false, title: 'Env Wood-Armer Mx Bot' },
        mxTop: { grid: envResult.mxTopEnvelope, unit: 'kNm/m', diverging: false, title: 'Env Wood-Armer Mx Top' },
        mzBot: { grid: envResult.mzBotEnvelope, unit: 'kNm/m', diverging: false, title: 'Env Wood-Armer Mz Bot' },
        mzTop: { grid: envResult.mzTopEnvelope, unit: 'kNm/m', diverging: false, title: 'Env Wood-Armer Mz Top' },
      };
      return { ...map[envLayer], nodesX: envResult.nodesX, nodesZ: envResult.nodesZ, activeMask: envResult.activeMask };
    }
    const map: Record<RaftLayer, { grid: number[][]; unit: string; diverging: boolean; title: string }> = {
      q: { grid: result.qGridKPa, unit: 'kPa', diverging: false, title: 'Soil Contact Pressure q (SLS)' },
      w: { grid: result.wGridMm, unit: 'mm', diverging: false, title: 'Vertical Settlement w (SLS)' },
      mxx: { grid: result.mxGrid, unit: 'kNm/m', diverging: true, title: 'Bending Moment Mxx (ULS)' },
      mzz: { grid: result.mzGrid, unit: 'kNm/m', diverging: true, title: 'Bending Moment Mzz (ULS)' },
      mxy: { grid: result.mxyGrid, unit: 'kNm/m', diverging: true, title: 'Twisting Moment Mxy (ULS)' },
    };
    return { ...map[layer], nodesX: result.nodesX, nodesZ: result.nodesZ, activeMask: result.activeMask };
  }, [envResult, envLayer, result, layer]);

  const contourRange = useMemo(() => {
    const { grid, activeMask } = contourSpec;
    let min = Infinity;
    let max = -Infinity;
    let absMax = 0;
    for (let iz = 0; iz < grid.length; iz++) {
      for (let ix = 0; ix < (grid[iz]?.length ?? 0); ix++) {
        if (activeMask[iz]?.[ix] === false) continue;
        const v = grid[iz][ix];
        if (!Number.isFinite(v)) continue;
        if (v < min) min = v;
        if (v > max) max = v;
        if (Math.abs(v) > absMax) absMax = Math.abs(v);
      }
    }
    if (!Number.isFinite(min)) return { min: 0, max: 1, absMax: 1 };
    return { min, max, absMax: Math.max(1e-6, absMax) };
  }, [contourSpec]);

  // 3D Scene for FoundationViewport3D
  const scene3D: FoundationScene3D = useMemo(() => {
    const pile3D: RaftPile3D[] = piles.map((p) => {
      const rx = envResult
        ? envResult.worstPileById.find((x) => x.id === p.id)
        : result.pileReactions.find((x) => x.id === p.id);
      return {
        id: p.id,
        x_m: p.x_m,
        z_m: p.z_m,
        diaMm: p.diaMm,
        lengthM: p.lengthM,
        ratio: rx?.ratio ?? 0,
      };
    });
    return {
      type: 'raft',
      nodesX: envResult ? envResult.nodesX : result.nodesX,
      nodesZ: envResult ? envResult.nodesZ : result.nodesZ,
      wGridMm: envResult ? envResult.wGridEnvelopeMm : result.wGridMm,
      qGridKPa: envResult ? envResult.qMaxGridEnvelope : result.qGridKPa,
      activeMask: envResult ? envResult.activeMask : result.activeMask,
      thicknessMm: D_mm,
      colorBy: (envResult ? envLayer === 'w' : layer === 'w') ? 'settlement' : 'pressure',
      columns: columns.map((c) => ({
        id: c.id,
        x_m: c.x_m,
        z_m: c.z_m,
        colB_mm: c.colB_mm,
        colH_mm: c.colH_mm,
      })),
      piles: pile3D,
    };
  }, [envResult, envLayer, result, layer, piles, D_mm, columns]);

  // 2D SVG layout geometry
  const svgW = 680;
  const svgH = 440;
  const padL = 56;
  const padR = 28;
  const padT = 36;
  const padB = 46;
  const drawW = svgW - padL - padR;
  const drawH = svgH - padT - padB;
  const scale = Math.min(drawW / Math.max(1, L_m), drawH / Math.max(1, B_m));
  const mapX = (x: number) => padL + drawW / 2 + x * scale;
  const mapZ = (z: number) => padT + drawH / 2 - z * scale; // +Z up in plan SVG

  const handleSvgMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const svg = svgRef.current;
    if (!svg) return;
    const rect = svg.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * svgW;
    const sy = ((e.clientY - rect.top) / rect.height) * svgH;
    const x = (sx - (padL + drawW / 2)) / scale;
    const z = (padT + drawH / 2 - sy) / scale;
    if (x < -L_m / 2 || x > L_m / 2 || z < -B_m / 2 || z > B_m / 2) {
      setHoverInfo(null);
      return;
    }
    const inactive = isPointInsideCutout(x, z, L_m, B_m, openings, lShapeCutout);
    const gxNodes = envResult?.nodesX ?? result.nodesX;
    const gzNodes = envResult?.nodesZ ?? result.nodesZ;
    setHoverInfo({
      svgX: sx,
      svgY: sy,
      x,
      z,
      q: sampleGridBilinear(gxNodes, gzNodes, envResult ? envResult.qMaxGridEnvelope : result.qGridKPa, x, z),
      w: sampleGridBilinear(gxNodes, gzNodes, envResult ? envResult.wGridEnvelopeMm : result.wGridMm, x, z),
      mxx: sampleGridBilinear(result.nodesX, result.nodesZ, result.mxGrid, x, z),
      mzz: sampleGridBilinear(result.nodesX, result.nodesZ, result.mzGrid, x, z),
      mxy: sampleGridBilinear(result.nodesX, result.nodesZ, result.mxyGrid, x, z),
      mxBot: sampleGridBilinear(gxNodes, gzNodes, envResult ? envResult.mxBotEnvelope : result.woodArmerGrids.mxBot, x, z),
      mxTop: sampleGridBilinear(gxNodes, gzNodes, envResult ? envResult.mxTopEnvelope : result.woodArmerGrids.mxTop, x, z),
      mzBot: sampleGridBilinear(gxNodes, gzNodes, envResult ? envResult.mzBotEnvelope : result.woodArmerGrids.mzBot, x, z),
      mzTop: sampleGridBilinear(gxNodes, gzNodes, envResult ? envResult.mzTopEnvelope : result.woodArmerGrids.mzTop, x, z),
      inactive,
    });
  };

  const buildReportInput = (): FoundationCalcSheetInput => {
    const activeChecks = envResult ? envResult.checks : result.checks;
    return {
      title: `Piled-Raft Hybrid FEM Design (${L_m.toFixed(1)} × ${B_m.toFixed(1)} m, D=${D_mm} mm)`,
      projectCode: 'PR-FEM-01',
      preparedBy: 'Tensora Structure',
      dateStr: todayIso(),
      moduleType: 'Piled-Raft FEM',
      codesApplied: ['IS 2950 (Part 1):1981', 'IS 2911 (Part 1):2010', 'IS 456:2000', 'IS 6403:1981', 'IS 8009 (Part 1):1976', 'IS 2502:1963'],
      geometrySummary: [
        { label: 'Mat Footprint', value: `${fmt(L_m, 2)} m × ${fmt(B_m, 2)} m` },
        { label: 'Mat Thickness', value: `${fmtInt(D_mm)} mm` },
        { label: 'Coupled Piles', value: `${piles.length} nos` },
        { label: 'Cutout / Openings', value: `${lCorner !== 'None' ? `L-${lCorner}` : 'None'} / ${openings.length} rect` },
        { label: 'Rigidity Class', value: `${result.rigidity.classification} (kr=${fmt(result.rigidity.kr_IS2950, 2)})` },
      ],
      inputsTable: [
        { param: 'Concrete Grade fck', value: String(fckVal), unit: 'MPa' },
        { param: 'Steel Grade fy', value: String(fy), unit: 'MPa' },
        { param: 'Subgrade Modulus ks', value: fmt(result.summary.ksUsed_kNm3, 0), unit: 'kN/m³' },
        { param: 'Soil Cohesion c / Phi φ', value: `${fmt(soil.c_kPa, 1)} / ${fmt(soil.phiDeg, 1)}`, unit: 'kPa / °' },
        { param: 'Total SLS Load (incl. SW)', value: fmt(result.totalLoadKN, 1), unit: 'kN' },
      ],
      kpis: [
        { label: 'Pile / Soil Share', value: `${fmt(result.pileLoadSharePct, 1)}% / ${fmt(result.raftLoadSharePct, 1)}%` },
        { label: 'Max Contact Pressure', value: `${fmt(envResult ? envResult.qMaxEnvelope_kPa : result.summary.qMax_kPa, 1)} kPa`, status: activeChecks.find((c) => c.id.includes('sbc'))?.status },
        { label: 'Max Settlement', value: `${fmt(envResult ? envResult.wMaxEnvelope_mm : result.summary.maxSettlement_mm, 1)} mm`, status: activeChecks.find((c) => c.id.includes('sett'))?.status },
        { label: 'Equilibrium Error', value: `${fmt(result.equilibriumErrorPct, 2)}%` },
      ],
      checks: toReportChecks(activeChecks),
      bbsRows: toReportBbsRows(result.bbsRows),
      boqRows: buildBasicBoqRows(fckVal, fy, result.concreteVol, result.rebarWeightKg, result.pileConcreteVol),
      notes: [
        'Coupled hybrid FEM using 4-node ACM Kirchhoff plate elements (3×3 Gauss) with tension-cut-off Winkler soil springs and capped secant pile springs.',
        envResult
          ? `Multi-combo envelope active across ${envResult.comboSummaries.length} ${results?.isAnalyzed && results.caseResults ? 'concurrent analyzed' : 'active'} combinations.`
          : 'Single SLS/ULS load case view.',
      ],
      svgHtml: svgRef.current?.outerHTML,
    };
  };

  const pileShareW = clamp(result.pileLoadSharePct, 0, 100);
  const soilShareW = clamp(result.raftLoadSharePct, 0, Math.max(0, 100 - pileShareW));
  const overallStatus = envResult ? envResult.overallStatus : result.overallStatus;
  const activeChecks = envResult ? envResult.checks : result.checks;

  const updateSoilField = <K extends keyof SoilProfileParams>(key: K, val: SoilProfileParams[K]) => {
    if (onSoilChange) onSoilChange({ ...soil, [key]: val });
  };

  const buildPiledRaftTakeoffPayload = (
    res: PiledRaftResult,
    curL: number,
    curB: number,
    curD: number,
    curFck: number,
    curPiles: RaftPileSpec[],
    manualFlag: boolean,
    silent: boolean
  ): FoundationTakeoffPayload => {
    const fw = 2 * (curL + curB) * (curD / 1000);
    const pcc = (curL + 0.3) * (curB + 0.3) * 0.1;
    const exc = (curL + 1.0) * (curB + 1.0) * Math.max(0.8, Df_m + curD / 1000);
    const maxPunch = res.punchingChecks.reduce<(typeof res.punchingChecks)[number] | null>(
      (best, cur) => (!best || cur.ratio > best.ratio ? cur : best),
      null
    );
    const avgDia = curPiles.length > 0 ? Math.round(curPiles.reduce((s, p) => s + p.diaMm, 0) / curPiles.length) : defaultDia;
    const avgLen = curPiles.length > 0 ? Number((curPiles.reduce((s, p) => s + p.lengthM, 0) / curPiles.length).toFixed(1)) : defaultLen;
    const maxPileComp = res.pileReactions.reduce((m, r) => Math.max(m, r.loadKN), 0);
    const maxPileTens = res.pileReactions.reduce((m, r) => Math.max(m, r.loadKN < 0 ? Math.abs(r.loadKN) : 0), 0);
    const pileFail = res.pileReactions.some((r) => r.ratio > 1.0);
    const pileSchedule: NonNullable<FoundationTakeoffPayload['pileSchedule']> =
      curPiles.length > 0
        ? [
            {
              groupId: 'PILED-RAFT',
              pileCount: curPiles.length,
              pileDiaMm: avgDia,
              pileLengthM: avgLen,
              capSizeM: `${fmt(curL, 1)}×${fmt(curB, 1)}`,
              capDepthMm: Math.round(curD),
              maxCompKN: Number(maxPileComp.toFixed(1)),
              maxTensKN: Number(maxPileTens.toFixed(1)),
              status: pileFail ? 'FAIL' : 'PASS',
            },
          ]
        : [];
    const maxBarDia = Math.max(
      res.peakWoodArmer.suggestedBotX.diaMm,
      res.peakWoodArmer.suggestedTopX.diaMm,
      res.peakWoodArmer.suggestedBotZ.diaMm,
      res.peakWoodArmer.suggestedTopZ.diaMm
    );
    return {
      source: 'PiledRaftFEM',
      moduleKey: 'PiledRaft',
      foundationTypeLabel: `IS 2950 Piled-Raft FEM (${curPiles.length} piles)`,
      designStatus: res.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      label: `Piled-Raft ${fmt(curL, 1)}×${fmt(curB, 1)}m M${curFck} (${curPiles.length} piles, ${res.overallStatus}${manualFlag ? ', Manual' : ''})`,
      concreteVolM3: res.concreteVol,
      pileConcreteVolM3: res.pileConcreteVol,
      excavationVolM3: exc,
      formworkAreaM2: fw,
      pccVolM3: pcc,
      rebarWeightKg: res.rebarWeightKg,
      bbsRows: res.bbsRows,
      keyDimensions: [
        { label: 'Mat Plan (L × B)', value: `${fmt(curL, 2)} × ${fmt(curB, 2)} m` },
        { label: 'Mat Thickness (D)', value: `${fmtInt(curD)} mm` },
        { label: 'Coupled Piles', value: `${curPiles.length} × Ø${avgDia}mm, L=${avgLen}m` },
        { label: 'Load Share (Piles/Soil)', value: `${fmt(res.pileLoadSharePct, 0)}% / ${fmt(res.raftLoadSharePct, 0)}%` },
        { label: 'Bot / Top X Steel', value: `${fmtBar(res.peakWoodArmer.suggestedBotX)} / ${fmtBar(res.peakWoodArmer.suggestedTopX)}` },
        { label: 'Grades', value: `M${curFck} / Fe${fy}` },
      ],
      checksSummary: res.checks.slice(0, 16).map((c) => {
        const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
        return { label: c.name, demand: `${fmt(c.demand, dec)} ${c.unit}`, limit: `${fmt(c.capacity, dec)} ${c.unit}`, status: c.status };
      }),
      pileSchedule,
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fy,
        sbcKPa: Number(res.bearingCapacity.qAllowableUsed.toFixed(1)),
        depthMm: Math.round(curD),
        maxPressureKPa: Number(res.summary.qMax_kPa.toFixed(1)),
        maxSettlementMm: Number(res.summary.maxSettlement_mm.toFixed(1)),
        punchingStressMPa: maxPunch ? Number(maxPunch.tauV_MPa.toFixed(2)) : undefined,
        punchingLimitMPa: maxPunch ? Number(maxPunch.limit_MPa.toFixed(2)) : undefined,
        rebarDiaMm: maxBarDia,
        mainSteelText: `Bot X: ${fmtBar(res.peakWoodArmer.suggestedBotX)}, Top X: ${fmtBar(res.peakWoodArmer.suggestedTopX)}`,
      },
      modelSync: {
        foundationType: 'Raft',
        raftLengthM: curL,
        raftWidthM: curB,
        depthMm: Math.round(curD),
        fck: curFck,
        rebarDia: maxBarDia,
      },
    };
  };

  const onExportPrRef = React.useRef(onExportTakeoff);
  onExportPrRef.current = onExportTakeoff;
  const lastPrSyncSigRef = React.useRef<string>('');
  React.useEffect(() => {
    if (!onExportPrRef.current || !autoSync || (!isManualEdit && !hasSyncedOnce)) return;
    const payload = buildPiledRaftTakeoffPayload(result, L_m, B_m, D_mm, fckVal, piles, isManualEdit, true);
    const sig = JSON.stringify(payload);
    if (sig === lastPrSyncSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastPrSyncSigRef.current = sig;
      onExportPrRef.current?.(payload);
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSync, isManualEdit, hasSyncedOnce, result, L_m, B_m, D_mm, fckVal, piles]);

  const handleResetPiledRaft = () => {
    const freshL = initialDims.L;
    const freshB = initialDims.B;
    const freshD = Math.max(400, depthMm);
    setColumns(seedCols);
    setL_m(freshL);
    setB_m(freshB);
    setD_mm(freshD);
    setFckVal(Math.max(20, fck));
    setPiles(generateAutoPileGrid(freshL, freshB, 3, 2, 600, 14, 950, 2350, []));
    setLCorner('None');
    setOpenings([]);
    setEnvelopeState(null);
    setDisplayEnvelope(false);
    setIsManualEdit(false);
    setOptBanner(null);
  };

  const handleOptimizePiledRaft = () => {
    const before = `${fmt(L_m, 1)}×${fmt(B_m, 1)}×${fmtInt(D_mm)} mm, ${piles.length} piles (${result.overallStatus})`;
    const opt = optimizePiledRaftIS2950({
      L_m: Math.max(2, L_m),
      B_m: Math.max(2, B_m),
      D_mm: Math.max(250, D_mm),
      Df_m: Math.max(0.4, Df_m),
      columns,
      piles,
      soil,
      ks_kNm3: autoKs ? undefined : Math.max(500, ksInput),
      openings,
      lShapeCutout,
      nx: Math.round(clamp(nx, 8, 24)),
      nz: Math.round(clamp(nz, 8, 24)),
      fck_MPa: fckVal,
      fy_MPa: fy,
      cover_mm: 50,
      includeSelfWeight,
      autoGroupEfficiency,
    });
    const bestL = opt.input.L_m;
    const bestB = opt.input.B_m;
    const bestD = opt.input.D_mm;
    const bestFck = opt.input.fck_MPa ?? fckVal;
    const bestPiles = opt.input.piles;
    const bestRes = opt.result;
    setL_m(bestL);
    setB_m(bestB);
    setD_mm(bestD);
    setFckVal(bestFck);
    setPiles(bestPiles);
    setEnvelopeState(null);
    setDisplayEnvelope(false);
    setIsManualEdit(false);
    setHasSyncedOnce(true);
    setOptBanner(
      bestRes.overallStatus === 'PASS'
        ? {
            tone: 'pass',
            text: `${before} → ${fmt(bestL, 1)}×${fmt(bestB, 1)}×${fmtInt(bestD)} mm M${bestFck}, ${bestPiles.length} piles (PASS)`,
          }
        : {
            tone: 'fail',
            text: opt.notes.slice(0, 2).join(' | ') || 'Piled-Raft still failing — deepen piles or increase diameter.',
          }
    );
    if (onExportTakeoff) {
      onExportTakeoff(buildPiledRaftTakeoffPayload(bestRes, bestL, bestB, bestD, bestFck, bestPiles, false, false));
    }
  };

  return (
    <div className="flex min-h-full flex-col gap-2 bg-[#F3F3F3] p-2 text-slate-800">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#D1D1D1] bg-white px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1.5 text-[12px] font-bold text-[#004A99]">
            <Layers className="h-4 w-4" />
            <span>Piled-Raft Hybrid FEM Studio</span>
          </div>
          <span className="rounded bg-[#E8F0FE] px-1.5 py-0.5 text-[10px] font-semibold text-[#004A99]">
            IS 2950 · IS 2911 · ACM Plate
          </span>
          <StatusPill status={overallStatus} />
          <span className="rounded border border-[#D1D1D1] bg-[#FAFAFA] px-1.5 py-0.5 font-mono text-[10px] text-slate-600">
            {result.rigidity.classification} (k<sub>r</sub>={fmt(result.rigidity.kr_IS2950, 2)})
          </span>
          {envelopeState ? (
            <button
              type="button"
              onClick={() => setDisplayEnvelope((v) => !v)}
              className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                displayEnvelope
                  ? 'border-[#004A99] bg-[#E8F0FE] text-[#004A99]'
                  : 'border-[#D1D1D1] bg-white text-slate-600 hover:bg-slate-50'
              }`}
            >
              {displayEnvelope ? 'Showing: Envelope' : 'Showing: Single'}
              {envelopeStale ? ' (Stale)' : ''}
            </button>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleRunEnvelope}
            disabled={runningEnv}
            className="inline-flex items-center gap-1 rounded border border-[#004A99] bg-[#004A99] px-2.5 py-1 text-[10px] font-semibold text-white transition-colors hover:bg-[#003a7a] disabled:opacity-60"
          >
            <RefreshCw className={`h-3 w-3 ${runningEnv ? 'animate-spin' : ''}`} />
            {runningEnv ? 'Solving 6 Combos...' : 'Run Multi-Combo Envelope'}
          </button>
          <button
            type="button"
            onClick={() => openPrintableFoundationReport(buildReportInput())}
            className="inline-flex items-center gap-1 rounded border border-[#D1D1D1] bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
          >
            <Printer className="h-3 w-3" />
            Print / PDF Report
          </button>
          <button
            type="button"
            onClick={() => exportFoundationBbsCsv(toReportBbsRows(result.bbsRows), 'piled-raft-bbs-is2502.csv')}
            className="inline-flex items-center gap-1 rounded border border-[#D1D1D1] bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
          >
            <FileSpreadsheet className="h-3 w-3" />
            BBS CSV
          </button>
          {onExportTakeoff ? (
            <>
              <button
                type="button"
                onClick={handleOptimizePiledRaft}
                className="inline-flex items-center gap-1 rounded border border-[#004A99] bg-[#004A99] px-2 py-1 text-[10px] font-semibold text-white hover:bg-[#003a7a]"
                title="Optimize raft thickness/plan and piles via IS 2950 / IS 2911 & sync immediately"
              >
                Optimize Piled-Raft
              </button>
              <button
                type="button"
                onClick={() => {
                  setHasSyncedOnce(true);
                  onExportTakeoff(buildPiledRaftTakeoffPayload(result, L_m, B_m, D_mm, fckVal, piles, isManualEdit, false));
                }}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-semibold ${
                  isManualEdit
                    ? 'border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'border-emerald-600 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                <Download className="h-3 w-3" />
                Sync to Report
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#D1D1D1] bg-[#FAFAFA] px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-600">
                <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="accent-[#004A99]" />
                Auto-Sync
              </label>
            </>
          ) : null}
          {isManualEdit ? (
            <div className="inline-flex items-center gap-1">
              <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                Manual Override Active
              </span>
              <button
                type="button"
                onClick={handleResetPiledRaft}
                className="text-[9.5px] font-bold text-[#004A99] hover:underline"
              >
                Reset Auto
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {optBanner ? (
        <div
          className={`rounded border px-2.5 py-1 text-[10px] font-semibold ${
            optBanner.tone === 'pass'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {optBanner.text}
        </div>
      ) : null}

      {/* Main 3-Column CAD Layout */}
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 xl:grid-cols-[280px_minmax(0,1fr)_310px]">
        {/* LEFT CONTROLS */}
        <div className="flex flex-col gap-2 overflow-y-auto rounded border border-[#D1D1D1] bg-white p-2.5 xl:max-h-[calc(100dvh-160px)]">
          {/* Mat Geometry */}
          <div>
            <SectionHeading icon={Grid} title="Mat Geometry & Mesh" />
            <div className="grid grid-cols-3 gap-1.5">
              <NumInput label="L" unit="m" value={L_m} min={2} max={60} step={0.5} onChange={markManual(setL_m)} />
              <NumInput label="B" unit="m" value={B_m} min={2} max={60} step={0.5} onChange={markManual(setB_m)} />
              <NumInput label="D" unit="mm" value={D_mm} min={250} max={3000} step={50} onChange={markManual(setD_mm)} />
              <NumInput label="Df" unit="m" value={Df_m} min={0.4} max={12} step={0.1} onChange={markManual(setDf_m)} />
              <NumInput label="nx" value={nx} min={8} max={24} step={2} onChange={markManual(setNx)} />
              <NumInput label="nz" value={nz} min={8} max={24} step={2} onChange={markManual(setNz)} />
            </div>
            <div className="mt-1.5 grid grid-cols-2 items-end gap-1.5">
              <NumInput
                label="ks"
                unit="kN/m³"
                value={autoKs ? Math.round(result.summary.ksUsed_kNm3) : ksInput}
                disabled={autoKs}
                min={500}
                step={1000}
                onChange={(v) => { setIsManualEdit(true); setHasSyncedOnce(true); setKsInput(v); }}
              />
              <label className="flex cursor-pointer items-center gap-1.5 pb-1.5 text-[10px] text-slate-700">
                <input
                  type="checkbox"
                  checked={autoKs}
                  onChange={(e) => {
                    if (e.target.checked) setKsInput(Math.round(result.summary.ksUsed_kNm3));
                    setAutoKs(e.target.checked);
                    setIsManualEdit(true);
                    setHasSyncedOnce(true);
                  }}
                  className="accent-[#004A99]"
                />
                Auto k<sub>s</sub> (120·q<sub>a</sub>)
              </label>
            </div>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[10px] text-slate-600">
              <label className="flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={includeSelfWeight}
                  onChange={(e) => { setIncludeSelfWeight(e.target.checked); setIsManualEdit(true); setHasSyncedOnce(true); }}
                  className="accent-[#004A99]"
                />
                Self-wt
              </label>
              <label className="flex cursor-pointer items-center gap-1">
                <input
                  type="checkbox"
                  checked={autoGroupEfficiency}
                  onChange={(e) => { setAutoGroupEfficiency(e.target.checked); setIsManualEdit(true); setHasSyncedOnce(true); }}
                  className="accent-[#004A99]"
                />
                Group η (IS 2911)
              </label>
            </div>
            {onSoilChange ? (
              <div className="mt-2 grid grid-cols-3 gap-1.5 border-t border-[#EFEFEF] pt-1.5">
                <NumInput label="c" unit="kPa" value={soil.c_kPa} min={0} step={2} onChange={(v) => updateSoilField('c_kPa', v)} />
                <NumInput label="φ" unit="°" value={soil.phiDeg} min={0} max={45} step={1} onChange={(v) => updateSoilField('phiDeg', v)} />
                <NumInput label="γ" unit="kN/m³" value={soil.gamma_kNm3} min={12} max={24} step={0.5} onChange={(v) => updateSoilField('gamma_kNm3', v)} />
              </div>
            ) : null}
          </div>

          {/* L-Shape Cutout */}
          <div>
            <SectionHeading icon={Scissors} title="L-Shape Cutout" />
            <div className="flex flex-wrap gap-1">
              {(['None', 'NE', 'NW', 'SE', 'SW'] as const).map((corner) => (
                <button
                  key={corner}
                  type="button"
                  onClick={() => { setLCorner(corner); setIsManualEdit(true); setHasSyncedOnce(true); }}
                  className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors ${
                    lCorner === corner
                      ? 'border-[#004A99] bg-[#E8F0FE] text-[#004A99]'
                      : 'border-[#D1D1D1] bg-white text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  {corner}
                </button>
              ))}
            </div>
            {lCorner !== 'None' ? (
              <div className="mt-1.5 grid grid-cols-2 gap-1.5">
                <NumInput label="Notch w" unit="m" value={lW} min={0.5} max={L_m * 0.8} step={0.25} onChange={markManual(setLW)} />
                <NumInput label="Notch h" unit="m" value={lH} min={0.5} max={B_m * 0.8} step={0.25} onChange={markManual(setLH)} />
              </div>
            ) : null}
          </div>

          {/* Rectangular Openings */}
          <div>
            <SectionHeading
              icon={Scissors}
              title="Core / Lift Openings"
              right={
                <button
                  type="button"
                  onClick={() => {
                    setIsManualEdit(true);
                    setHasSyncedOnce(true);
                    setOpenings((prev) => [...prev, { x_m: 0, z_m: 0, w_m: 2.0, h_m: 1.8 }]);
                  }}
                  className="inline-flex items-center gap-0.5 rounded bg-[#E8F0FE] px-1.5 py-0.5 text-[9px] font-semibold text-[#004A99] hover:bg-blue-100"
                >
                  <Plus className="h-2.5 w-2.5" /> Add
                </button>
              }
            />
            {openings.length === 0 ? (
              <div className="text-[10px] italic text-slate-400">No internal openings defined.</div>
            ) : (
              <div className="space-y-1.5">
                {openings.map((op, i) => (
                  <div key={i} className="rounded border border-[#E5E7EB] bg-[#FAFAFA] p-1.5">
                    <div className="mb-1 flex items-center justify-between text-[9px] font-semibold text-slate-500">
                      <span>Opening O{i + 1}</span>
                      <button
                        type="button"
                        onClick={() => { setIsManualEdit(true); setHasSyncedOnce(true); setOpenings((prev) => prev.filter((_, idx) => idx !== i)); }}
                        className="text-rose-500 hover:text-rose-700"
                        title="Remove opening"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="grid grid-cols-4 gap-1">
                      <NumInput
                        label="x"
                        value={op.x_m}
                        step={0.25}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setOpenings((prev) => prev.map((o, idx) => (idx === i ? { ...o, x_m: v } : o)));
                        }}
                      />
                      <NumInput
                        label="z"
                        value={op.z_m}
                        step={0.25}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setOpenings((prev) => prev.map((o, idx) => (idx === i ? { ...o, z_m: v } : o)));
                        }}
                      />
                      <NumInput
                        label="w"
                        value={op.w_m}
                        min={0.2}
                        step={0.25}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setOpenings((prev) => prev.map((o, idx) => (idx === i ? { ...o, w_m: v } : o)));
                        }}
                      />
                      <NumInput
                        label="h"
                        value={op.h_m}
                        min={0.2}
                        step={0.25}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setOpenings((prev) => prev.map((o, idx) => (idx === i ? { ...o, h_m: v } : o)));
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Coupled Piles */}
          <div>
            <SectionHeading
              icon={Activity}
              title={`Coupled Piles (${piles.length})`}
              right={
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsManualEdit(true);
                      setHasSyncedOnce(true);
                      setPiles((prev) => {
                        const used = new Set(prev.map((p) => p.id));
                        let n = 1;
                        while (used.has(`P${n}`)) n++;
                        return [
                          ...prev,
                          {
                            id: `P${n}`,
                            x_m: 0,
                            z_m: 0,
                            diaMm: defaultDia,
                            lengthM: defaultLen,
                            qGeoAllowKN: defaultQAllow,
                            qGeoUltKN: defaultQUlt,
                          },
                        ];
                      });
                    }}
                    className="inline-flex items-center gap-0.5 rounded bg-[#E8F0FE] px-1.5 py-0.5 text-[9px] font-semibold text-[#004A99] hover:bg-blue-100"
                  >
                    <Plus className="h-2.5 w-2.5" /> Add
                  </button>
                  {piles.length > 0 ? (
                    <button
                      type="button"
                      onClick={() => { setIsManualEdit(true); setHasSyncedOnce(true); setPiles([]); }}
                      className="rounded border border-[#D1D1D1] px-1.5 py-0.5 text-[9px] font-medium text-slate-600 hover:bg-rose-50 hover:text-rose-700"
                    >
                      Clear
                    </button>
                  ) : null}
                </div>
              }
            />
            <div className="mb-1.5 rounded border border-[#E5E7EB] bg-[#FAFAFA] p-1.5">
              <div className="mb-1 grid grid-cols-3 gap-1">
                <NumInput label="Grid nx" value={gridNx} min={1} max={8} step={1} onChange={setGridNx} />
                <NumInput label="Grid nz" value={gridNz} min={1} max={8} step={1} onChange={setGridNz} />
                <NumInput label="Ø" unit="mm" value={defaultDia} min={250} max={2000} step={50} onChange={setDefaultDia} />
                <NumInput label="Len" unit="m" value={defaultLen} min={3} max={45} step={1} onChange={setDefaultLen} />
                <NumInput label="Qall" unit="kN" value={defaultQAllow} min={50} step={50} onChange={setDefaultQAllow} />
                <NumInput label="Qult" unit="kN" value={defaultQUlt} min={100} step={100} onChange={setDefaultQUlt} />
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsManualEdit(true);
                  setHasSyncedOnce(true);
                  setPiles(
                    generateAutoPileGrid(
                      L_m,
                      B_m,
                      gridNx,
                      gridNz,
                      defaultDia,
                      defaultLen,
                      defaultQAllow,
                      defaultQUlt,
                      openings,
                      lShapeCutout
                    )
                  );
                }}
                className="w-full rounded border border-[#004A99] bg-[#E8F0FE] py-1 text-[10px] font-semibold text-[#004A99] hover:bg-blue-100"
              >
                Auto Grid ({gridNx}×{gridNz} avoiding cutouts)
              </button>
            </div>

            {piles.length > 0 ? (
              <div className="max-h-48 space-y-1 overflow-y-auto pr-0.5">
                {piles.map((p, i) => (
                  <div key={p.id + i} className="rounded border border-[#E5E7EB] bg-white p-1">
                    <div className="mb-0.5 flex items-center justify-between">
                      <span className="font-mono text-[10px] font-bold text-[#004A99]">{p.id}</span>
                      <button
                        type="button"
                        onClick={() => { setIsManualEdit(true); setHasSyncedOnce(true); setPiles((prev) => prev.filter((_, idx) => idx !== i)); }}
                        className="text-rose-500 hover:text-rose-700"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                    <div className="grid grid-cols-3 gap-1">
                      <NumInput
                        label="x(m)"
                        value={p.x_m}
                        step={0.25}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setPiles((prev) => prev.map((it, idx) => (idx === i ? { ...it, x_m: v } : it)));
                        }}
                      />
                      <NumInput
                        label="z(m)"
                        value={p.z_m}
                        step={0.25}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setPiles((prev) => prev.map((it, idx) => (idx === i ? { ...it, z_m: v } : it)));
                        }}
                      />
                      <NumInput
                        label="Ø(mm)"
                        value={p.diaMm}
                        min={200}
                        step={50}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setPiles((prev) => prev.map((it, idx) => (idx === i ? { ...it, diaMm: v } : it)));
                        }}
                      />
                      <NumInput
                        label="L(m)"
                        value={p.lengthM}
                        min={2}
                        step={1}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setPiles((prev) => prev.map((it, idx) => (idx === i ? { ...it, lengthM: v } : it)));
                        }}
                      />
                      <NumInput
                        label="Qall"
                        value={p.qGeoAllowKN}
                        min={20}
                        step={50}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setPiles((prev) =>
                            prev.map((it, idx) => (idx === i ? { ...it, qGeoAllowKN: v } : it))
                          );
                        }}
                      />
                      <NumInput
                        label="Qult"
                        value={p.qGeoUltKN ?? Math.round(p.qGeoAllowKN * 2.5)}
                        min={50}
                        step={100}
                        onChange={(v) => {
                          setIsManualEdit(true); setHasSyncedOnce(true);
                          setPiles((prev) =>
                            prev.map((it, idx) => (idx === i ? { ...it, qGeoUltKN: v } : it))
                          );
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <div className="text-[10px] italic text-slate-400">Pure raft mode (0 piles).</div>
            )}
          </div>

          {/* Columns Quick Edit */}
          <div>
            <SectionHeading
              icon={SlidersHorizontal}
              title={`Columns (${columns.length})`}
              right={
                <button
                  type="button"
                  onClick={() => {
                    setIsManualEdit(true);
                    setHasSyncedOnce(true);
                    setColumns((prev) => {
                      const used = new Set(prev.map((c) => c.id));
                      let n = 1;
                      while (used.has(`C${n}`)) n++;
                      return [
                        ...prev,
                        { id: `C${n}`, x_m: 0, z_m: 0, colB_mm: 450, colH_mm: 450, P_kN: 1200 },
                      ];
                    });
                  }}
                  className="inline-flex items-center gap-0.5 rounded bg-[#E8F0FE] px-1.5 py-0.5 text-[9px] font-semibold text-[#004A99] hover:bg-blue-100"
                >
                  <Plus className="h-2.5 w-2.5" /> Add
                </button>
              }
            />
            <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
              {columns.map((c, i) => (
                <div key={c.id + i} className="grid grid-cols-[40px_1fr_1fr_1fr_18px] items-end gap-1 rounded border border-[#EFEFEF] bg-[#FAFAFA] p-1">
                  <span className="pb-1 font-mono text-[10px] font-bold text-slate-700">{c.id}</span>
                  <NumInput
                    label="x"
                    value={c.x_m}
                    step={0.25}
                    onChange={(v) => {
                      setIsManualEdit(true); setHasSyncedOnce(true);
                      setColumns((prev) => prev.map((it, idx) => (idx === i ? { ...it, x_m: v } : it)));
                    }}
                  />
                  <NumInput
                    label="z"
                    value={c.z_m}
                    step={0.25}
                    onChange={(v) => {
                      setIsManualEdit(true); setHasSyncedOnce(true);
                      setColumns((prev) => prev.map((it, idx) => (idx === i ? { ...it, z_m: v } : it)));
                    }}
                  />
                  <NumInput
                    label="P(kN)"
                    value={c.P_kN}
                    step={50}
                    min={0}
                    onChange={(v) => {
                      setIsManualEdit(true); setHasSyncedOnce(true);
                      setColumns((prev) => prev.map((it, idx) => (idx === i ? { ...it, P_kN: v } : it)));
                    }}
                  />
                  <button
                    type="button"
                    onClick={() => {
                      if (columns.length > 1) {
                        setIsManualEdit(true); setHasSyncedOnce(true);
                        setColumns((prev) => prev.filter((_, idx) => idx !== i));
                      }
                    }}
                    disabled={columns.length <= 1}
                    className="pb-1.5 text-rose-500 hover:text-rose-700 disabled:text-slate-300"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* CENTER VIEWPORT (2D Contour SVG or 3D WebGL) */}
        <div className="flex min-h-[480px] flex-col rounded border border-[#D1D1D1] bg-white p-2.5">
          {/* View + Layer Toggle Bar */}
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-2">
            <div className="inline-flex rounded border border-[#D1D1D1] bg-[#F3F3F3] p-0.5">
              <button
                type="button"
                onClick={() => setViewMode('2d')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                  viewMode === '2d' ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Grid className="h-3 w-3" /> 2D Contour
              </button>
              <button
                type="button"
                onClick={() => setViewMode('3d')}
                className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-semibold transition-colors ${
                  viewMode === '3d' ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Box className="h-3 w-3" /> 3D WebGL
              </button>
            </div>

            {envResult ? (
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['q', 'q_env'],
                    ['w', 'w_env'],
                    ['mxBot', 'Mx Bot'],
                    ['mxTop', 'Mx Top'],
                    ['mzBot', 'Mz Bot'],
                    ['mzTop', 'Mz Top'],
                  ] as ReadonlyArray<[EnvLayer, string]>
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setEnvLayer(k)}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      envLayer === k
                        ? 'border-[#004A99] bg-[#E8F0FE] text-[#004A99]'
                        : 'border-[#D1D1D1] bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            ) : (
              <div className="flex flex-wrap gap-1">
                {(
                  [
                    ['q', 'q (kPa)'],
                    ['w', 'w (mm)'],
                    ['mxx', 'Mxx'],
                    ['mzz', 'Mzz'],
                    ['mxy', 'Mxy'],
                  ] as ReadonlyArray<[RaftLayer, string]>
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setLayer(k)}
                    className={`rounded border px-2 py-0.5 font-mono text-[10px] font-semibold ${
                      layer === k
                        ? 'border-[#004A99] bg-[#E8F0FE] text-[#004A99]'
                        : 'border-[#D1D1D1] bg-white text-slate-600 hover:bg-slate-50'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Canvas Content */}
          {viewMode === '3d' ? (
            <div className="flex-1 min-h-[430px]">
              <FoundationViewport3D
                scene={scene3D}
                height={470}
                defaultExaggeration={40}
                title={`3D Piled-Raft (${piles.length} Piles · ${envResult ? 'Envelope' : 'SLS/ULS'})`}
              />
            </div>
          ) : (
            <div className="relative flex flex-1 flex-col items-center justify-center">
              <div className="mb-1 flex w-full items-center justify-between px-1 text-[10px] text-slate-600">
                <span className="font-semibold text-slate-800">{contourSpec.title}</span>
                <span className="font-mono">
                  min: {fmt(contourRange.min, 1)} | max: {fmt(contourRange.max, 1)} {contourSpec.unit}
                </span>
              </div>

              <svg
                ref={svgRef}
                viewBox={`0 0 ${svgW} ${svgH}`}
                className="h-auto w-full max-w-[780px] rounded border border-[#D1D1D1] bg-[#FAFAFA]"
                onMouseMove={handleSvgMove}
                onMouseLeave={() => setHoverInfo(null)}
              >
                <defs>
                  <pattern
                    id="pr-cutout-hatch"
                    width="8"
                    height="8"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width="8" height="8" fill="#E5E7EB" />
                    <line x1="0" y1="0" x2="0" y2="8" stroke="#9CA3AF" strokeWidth="2" />
                  </pattern>
                </defs>

                {/* Contour cells */}
                {contourSpec.nodesZ.slice(0, -1).map((z0, iz) => {
                  const z1 = contourSpec.nodesZ[iz + 1];
                  const zMid = 0.5 * (z0 + z1);
                  const yTop = Math.min(mapZ(z0), mapZ(z1));
                  const ch = Math.abs(mapZ(z1) - mapZ(z0)) + 0.6;
                  return contourSpec.nodesX.slice(0, -1).map((x0, ix) => {
                    const x1 = contourSpec.nodesX[ix + 1];
                    const xMid = 0.5 * (x0 + x1);
                    const xLeft = Math.min(mapX(x0), mapX(x1));
                    const cw = Math.abs(mapX(x1) - mapX(x0)) + 0.6;
                    const insideCut = isPointInsideCutout(xMid, zMid, L_m, B_m, openings, lShapeCutout);
                    if (insideCut) {
                      return (
                        <rect
                          key={`${iz}-${ix}`}
                          x={xLeft}
                          y={yTop}
                          width={cw}
                          height={ch}
                          fill="url(#pr-cutout-hatch)"
                          stroke="#CBD5E1"
                          strokeWidth="0.5"
                        />
                      );
                    }
                    const v00 = contourSpec.grid[iz]?.[ix] ?? 0;
                    const v10 = contourSpec.grid[iz]?.[ix + 1] ?? 0;
                    const v01 = contourSpec.grid[iz + 1]?.[ix] ?? 0;
                    const v11 = contourSpec.grid[iz + 1]?.[ix + 1] ?? 0;
                    const vAvg = 0.25 * (v00 + v10 + v01 + v11);
                    const fill = contourSpec.diverging
                      ? sampleDivergingColor(vAvg, contourRange.absMax)
                      : sampleHeatColor(
                          (vAvg - contourRange.min) / Math.max(1e-6, contourRange.max - contourRange.min)
                        );
                    return (
                      <rect
                        key={`${iz}-${ix}`}
                        x={xLeft}
                        y={yTop}
                        width={cw}
                        height={ch}
                        fill={fill}
                        stroke="rgba(15,23,42,0.08)"
                        strokeWidth="0.4"
                      />
                    );
                  });
                })}

                {/* Outer mat border */}
                <rect
                  x={mapX(-L_m / 2)}
                  y={mapZ(B_m / 2)}
                  width={L_m * scale}
                  height={B_m * scale}
                  fill="none"
                  stroke="#0F172A"
                  strokeWidth="1.6"
                />

                {/* Rectangular openings sharp border */}
                {openings.map((op, i) => (
                  <g key={`op-${i}`}>
                    <rect
                      x={mapX(op.x_m - op.w_m / 2)}
                      y={mapZ(op.z_m + op.h_m / 2)}
                      width={op.w_m * scale}
                      height={op.h_m * scale}
                      fill="url(#pr-cutout-hatch)"
                      stroke="#475569"
                      strokeWidth="1.3"
                      strokeDasharray="4 2"
                    />
                    <text
                      x={mapX(op.x_m)}
                      y={mapZ(op.z_m) + 3}
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="700"
                      fill="#334155"
                    >
                      OPEN O{i + 1}
                    </text>
                  </g>
                ))}

                {/* Design strip dashed lines */}
                {result.designStrips.map((st) =>
                  st.direction === 'X' ? (
                    <line
                      key={st.id}
                      x1={mapX(-L_m / 2)}
                      x2={mapX(L_m / 2)}
                      y1={mapZ(st.coord_m)}
                      y2={mapZ(st.coord_m)}
                      stroke={st.kind === 'Column' ? 'rgba(0,74,153,0.45)' : 'rgba(100,116,139,0.28)'}
                      strokeWidth="0.9"
                      strokeDasharray="5 4"
                    />
                  ) : (
                    <line
                      key={st.id}
                      x1={mapX(st.coord_m)}
                      x2={mapX(st.coord_m)}
                      y1={mapZ(-B_m / 2)}
                      y2={mapZ(B_m / 2)}
                      stroke={st.kind === 'Column' ? 'rgba(0,74,153,0.45)' : 'rgba(100,116,139,0.28)'}
                      strokeWidth="0.9"
                      strokeDasharray="5 4"
                    />
                  )
                )}

                {/* Uplift node × markers */}
                {!envResult &&
                  result.nodesZ.map((z, iz) =>
                    result.nodesX.map((x, ix) => {
                      if (result.activeMask[iz]?.[ix] === false) return null;
                      if ((result.wGridMm[iz]?.[ix] ?? 0) >= -1e-4) return null;
                      const cx = mapX(x);
                      const cy = mapZ(z);
                      return (
                        <g key={`up-${iz}-${ix}`}>
                          <line x1={cx - 3.5} y1={cy - 3.5} x2={cx + 3.5} y2={cy + 3.5} stroke="#7C3AED" strokeWidth="1.5" />
                          <line x1={cx - 3.5} y1={cy + 3.5} x2={cx + 3.5} y2={cy - 3.5} stroke="#7C3AED" strokeWidth="1.5" />
                        </g>
                      );
                    })
                  )}

                {/* Piles colored by utilization with yield ring */}
                {piles.map((p) => {
                  const rx = envResult
                    ? envResult.worstPileById.find((x) => x.id === p.id)
                    : result.pileReactions.find((x) => x.id === p.id);
                  const ratio = rx?.ratio ?? 0;
                  const yielded = rx?.yielded ?? false;
                  const tone = getRatioTone(ratio);
                  const rPx = Math.max(5.5, (p.diaMm / 1000 / 2) * scale);
                  const cx = mapX(p.x_m);
                  const cy = mapZ(p.z_m);
                  return (
                    <g key={p.id}>
                      {yielded ? (
                        <circle
                          cx={cx}
                          cy={cy}
                          r={rPx + 3.5}
                          fill="none"
                          stroke="#BE123C"
                          strokeWidth="2"
                          strokeDasharray="3 2"
                        />
                      ) : null}
                      <circle
                        cx={cx}
                        cy={cy}
                        r={rPx}
                        fill={tone.hex}
                        fillOpacity="0.88"
                        stroke="#FFFFFF"
                        strokeWidth="1.4"
                      />
                      <text
                        x={cx}
                        y={cy + rPx + 9}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontWeight="700"
                        fill="#0F172A"
                      >
                        {p.id}
                      </text>
                    </g>
                  );
                })}

                {/* Column stubs */}
                {columns.map((c) => {
                  const wPx = Math.max(10, (c.colB_mm / 1000) * scale);
                  const hPx = Math.max(10, (c.colH_mm / 1000) * scale);
                  const cx = mapX(c.x_m);
                  const cy = mapZ(c.z_m);
                  return (
                    <g key={c.id}>
                      <rect
                        x={cx - wPx / 2}
                        y={cy - hPx / 2}
                        width={wPx}
                        height={hPx}
                        fill="rgba(255,255,255,0.85)"
                        stroke="#0F172A"
                        strokeWidth="1.5"
                      />
                      <text
                        x={cx}
                        y={cy + 3}
                        textAnchor="middle"
                        fontSize="8.5"
                        fontWeight="700"
                        fill="#0F172A"
                      >
                        {c.id}
                      </text>
                    </g>
                  );
                })}

                {/* Dimension lines */}
                <text
                  x={mapX(0)}
                  y={mapZ(-B_m / 2) + 22}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="600"
                  fill="#334155"
                >
                  L = {fmt(L_m, 2)} m
                </text>
                <text
                  x={mapX(-L_m / 2) - 24}
                  y={mapZ(0)}
                  textAnchor="middle"
                  fontSize="10"
                  fontWeight="600"
                  fill="#334155"
                  transform={`rotate(-90 ${mapX(-L_m / 2) - 24} ${mapZ(0)})`}
                >
                  B = {fmt(B_m, 2)} m
                </text>

                {/* Axis Origin labels */}
                <text x={mapX(-L_m / 2)} y={mapZ(B_m / 2) - 8} fontSize="9" fill="#64748B">
                  ({fmt(-L_m / 2, 1)}, {fmt(B_m / 2, 1)})
                </text>
                <text x={mapX(L_m / 2)} y={mapZ(B_m / 2) - 8} textAnchor="end" fontSize="9" fill="#64748B">
                  ({fmt(L_m / 2, 1)}, {fmt(B_m / 2, 1)})
                </text>

                {/* Hover Crosshair */}
                {hoverInfo ? (
                  <g pointerEvents="none">
                    <line x1={hoverInfo.svgX} x2={hoverInfo.svgX} y1={mapZ(B_m / 2)} y2={mapZ(-B_m / 2)} stroke="#0F172A" strokeWidth="0.8" strokeDasharray="3 3" />
                    <line x1={mapX(-L_m / 2)} x2={mapX(L_m / 2)} y1={hoverInfo.svgY} y2={hoverInfo.svgY} stroke="#0F172A" strokeWidth="0.8" strokeDasharray="3 3" />
                    <circle cx={hoverInfo.svgX} cy={hoverInfo.svgY} r="3.5" fill="#004A99" stroke="#FFFFFF" strokeWidth="1.2" />
                  </g>
                ) : null}
              </svg>

              {/* Legend Bar */}
              <div className="mt-2 flex w-full flex-wrap items-center justify-between gap-2 px-1 text-[10px]">
                <div className="flex items-center gap-2">
                  <span className="font-mono text-slate-500">
                    {contourSpec.diverging ? `-${fmt(contourRange.absMax, 0)}` : fmt(contourRange.min, 1)}
                  </span>
                  <div
                    className="h-2.5 w-36 rounded border border-[#D1D1D1]"
                    style={{
                      background: contourSpec.diverging
                        ? 'linear-gradient(90deg, rgb(29,78,216) 0%, rgb(248,250,252) 50%, rgb(220,38,38) 100%)'
                        : 'linear-gradient(90deg, rgb(29,78,216) 0%, rgb(6,182,212) 25%, rgb(34,197,94) 50%, rgb(250,204,21) 75%, rgb(220,38,38) 100%)',
                    }}
                  />
                  <span className="font-mono text-slate-500">
                    {contourSpec.diverging ? `+${fmt(contourRange.absMax, 0)}` : fmt(contourRange.max, 1)}{' '}
                    {contourSpec.unit}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[9px] text-slate-600">
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-emerald-600" /> Pile &lt;0.8
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-amber-600" /> 0.8–1.0
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 rounded-full bg-rose-600 ring-1 ring-rose-700 ring-offset-1" /> &gt;1.0 / Yield
                  </span>
                  <span className="inline-flex items-center gap-1 font-semibold text-violet-700">
                    × Uplift
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <span className="inline-block h-2.5 w-2.5 border border-slate-400 bg-slate-200" /> Cutout
                  </span>
                </div>
              </div>

              {/* Floating Hover Readout */}
              {hoverInfo ? (
                <div className="pointer-events-none absolute right-3 top-8 rounded border border-[#004A99]/30 bg-white/95 px-2.5 py-1.5 font-mono text-[10px] shadow">
                  <div className="font-bold text-[#004A99]">
                    x={fmt(hoverInfo.x, 2)}m, z={fmt(hoverInfo.z, 2)}m{' '}
                    {hoverInfo.inactive ? <span className="text-rose-600">(Cutout)</span> : null}
                  </div>
                  {!hoverInfo.inactive ? (
                    <div className="mt-0.5 grid grid-cols-2 gap-x-3 text-slate-700">
                      <span>q: {fmt(hoverInfo.q, 1)} kPa</span>
                      <span>w: {fmt(hoverInfo.w, 2)} mm</span>
                      <span>Mxx: {fmt(hoverInfo.mxx, 1)}</span>
                      <span>Mzz: {fmt(hoverInfo.mzz, 1)}</span>
                      <span>Mxy: {fmt(hoverInfo.mxy, 1)}</span>
                      <span>MxB: {fmt(hoverInfo.mxBot, 1)}</span>
                      <span>MxT: {fmt(hoverInfo.mxTop, 1)}</span>
                      <span>MzB: {fmt(hoverInfo.mzBot, 1)}</span>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>
          )}

          {/* Envelope Combo Summary Table when Envelope Active */}
          {envResult ? (
            <div className="mt-2 border-t border-[#E5E7EB] pt-2">
              <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-[#004A99]">
                <span>Multi-Combo Envelope Summary (IS 456 Table 18)</span>
                {envelopeStale ? (
                  <span className="text-[9px] text-amber-600">Inputs changed — re-run envelope</span>
                ) : null}
              </div>
              <div className="overflow-x-auto rounded border border-[#D1D1D1]">
                <table className="w-full border-collapse text-left text-[10px]">
                  <thead className="bg-[#F3F3F3] text-slate-600">
                    <tr>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1">Combo</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">qMax</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">wMax</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">MxBot</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Punch</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Pile</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-center">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {envResult.comboSummaries.map((cs) => (
                      <tr key={cs.id} className="border-b border-[#EFEFEF] last:border-b-0">
                        <td className="px-1.5 py-1 font-medium text-slate-700">
                          <span className="font-mono font-bold text-[#004A99]">{cs.id}</span>{' '}
                          <span className="text-[9px] text-slate-500">{cs.name}</span>
                        </td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(cs.qMax_kPa, 0)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(cs.wMax_mm, 1)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(cs.peakMxBot_kNmpm, 0)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(cs.maxPunchRatio, 2)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(cs.maxPileRatio, 2)}</td>
                        <td className="px-1.5 py-1 text-center">
                          <StatusPill status={cs.overallStatus} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}
        </div>

        {/* RIGHT RESULTS */}
        <div className="flex flex-col gap-2.5 overflow-y-auto rounded border border-[#D1D1D1] bg-white p-2.5 xl:max-h-[calc(100dvh-160px)]">
          {/* Load Share Bar + Equilibrium Closure */}
          <div>
            <SectionHeading
              icon={ShieldCheck}
              title="Pile vs Soil Load Share"
              right={
                <span
                  className={`rounded border px-1.5 py-0.5 font-mono text-[9px] font-bold ${
                    result.equilibriumErrorPct <= 1.0
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-700'
                      : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  Eq err {fmt(result.equilibriumErrorPct, 2)}%
                </span>
              }
            />
            <div className="flex h-5 w-full overflow-hidden rounded border border-[#D1D1D1] bg-slate-100 text-[9px] font-bold text-white">
              {pileShareW > 0.5 ? (
                <div
                  className="flex items-center justify-center bg-[#004A99] transition-all"
                  style={{ width: `${pileShareW}%` }}
                  title={`Piles carry ${fmt(result.pileLoadTotalKN, 0)} kN`}
                >
                  {pileShareW >= 15 ? `Piles ${fmt(result.pileLoadSharePct, 0)}%` : ''}
                </div>
              ) : null}
              {soilShareW > 0.5 ? (
                <div
                  className="flex items-center justify-center bg-emerald-600 transition-all"
                  style={{ width: `${soilShareW}%` }}
                  title={`Soil carries ${fmt(result.raftSoilLoadTotalKN, 0)} kN`}
                >
                  {soilShareW >= 15 ? `Soil ${fmt(result.raftLoadSharePct, 0)}%` : ''}
                </div>
              ) : null}
            </div>
            <div className="mt-1 grid grid-cols-3 gap-1 font-mono text-[10px]">
              <div className="rounded bg-[#E8F0FE] px-1.5 py-1">
                <div className="text-[9px] text-slate-500">Piles</div>
                <div className="font-bold text-[#004A99]">{fmt(result.pileLoadTotalKN, 0)} kN</div>
              </div>
              <div className="rounded bg-emerald-50 px-1.5 py-1">
                <div className="text-[9px] text-slate-500">Soil</div>
                <div className="font-bold text-emerald-700">{fmt(result.raftSoilLoadTotalKN, 0)} kN</div>
              </div>
              <div className="rounded bg-[#F3F3F3] px-1.5 py-1">
                <div className="text-[9px] text-slate-500">Total SLS</div>
                <div className="font-bold text-slate-800">{fmt(result.totalLoadKN, 0)} kN</div>
              </div>
            </div>
            <div className="mt-1 flex justify-between text-[9px] text-slate-500 font-mono">
              <span>Nodes: {result.summary.activeNodeCount}/{result.summary.totalNodeCount}</span>
              <span>Uplift: {result.upliftNodeCount}</span>
              <span>Iter: {result.summary.slsIterations}/{result.summary.ulsIterations}</span>
            </div>
          </div>

          {/* Governing Combos when Envelope Active */}
          {envResult ? (
            <div>
              <SectionHeading icon={Activity} title="Governing Envelope Combos" />
              <div className="flex flex-wrap gap-1 font-mono text-[9px]">
                {Object.entries(envResult.governingCombos).map(([key, comboId]) => (
                  <span
                    key={key}
                    className="rounded border border-[#004A99]/30 bg-[#E8F0FE] px-1.5 py-0.5 text-[#004A99]"
                  >
                    <span className="font-semibold">{key}:</span> {comboId || '—'}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          {/* Wood-Armer Peaks & Mesh */}
          <div>
            <SectionHeading icon={Layers} title="Wood-Armer Peaks & Mesh" />
            <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
              {[
                {
                  label: 'Bot X',
                  m: envResult ? envResult.peakMxBot_kNmpm : result.peakWoodArmer.peakMxBot_kNmpm,
                  b: envResult ? envResult.suggestedBotX : result.peakWoodArmer.suggestedBotX,
                },
                {
                  label: 'Top X',
                  m: envResult ? envResult.peakMxTop_kNmpm : result.peakWoodArmer.peakMxTop_kNmpm,
                  b: envResult ? envResult.suggestedTopX : result.peakWoodArmer.suggestedTopX,
                },
                {
                  label: 'Bot Z',
                  m: envResult ? envResult.peakMzBot_kNmpm : result.peakWoodArmer.peakMzBot_kNmpm,
                  b: envResult ? envResult.suggestedBotZ : result.peakWoodArmer.suggestedBotZ,
                },
                {
                  label: 'Top Z',
                  m: envResult ? envResult.peakMzTop_kNmpm : result.peakWoodArmer.peakMzTop_kNmpm,
                  b: envResult ? envResult.suggestedTopZ : result.peakWoodArmer.suggestedTopZ,
                },
              ].map((it) => (
                <div key={it.label} className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="flex items-center justify-between text-[9px] text-slate-500">
                    <span>{it.label}</span>
                    <span>{fmt(it.m, 1)} kNm/m</span>
                  </div>
                  <div className="font-bold text-[#004A99]">{fmtBar(it.b)}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Pile Reactions Yield Table */}
          {piles.length > 0 ? (
            <div>
              <SectionHeading icon={Activity} title="Pile Reactions & Yield" />
              <div className="max-h-40 overflow-y-auto rounded border border-[#D1D1D1]">
                <table className="w-full border-collapse text-left text-[10px]">
                  <thead className="sticky top-0 bg-[#F3F3F3] text-slate-600">
                    <tr>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1">Pile</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Load</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Cap</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Ratio</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-center">State</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(envResult ? envResult.worstPileById : result.pileReactions).map((p) => {
                      const tone = getRatioTone(p.ratio);
                      return (
                        <tr key={p.id} className="border-b border-[#EFEFEF] last:border-b-0">
                          <td className="px-1.5 py-1 font-mono font-bold text-slate-700">{p.id}</td>
                          <td className="px-1.5 py-1 text-right font-mono">{fmt(p.loadKN, 0)}</td>
                          <td className="px-1.5 py-1 text-right font-mono text-slate-500">{fmt(p.capacityKN, 0)}</td>
                          <td className={`px-1.5 py-1 text-right font-mono font-bold ${tone.text}`}>
                            {fmt(p.ratio, 2)}
                          </td>
                          <td className="px-1.5 py-1 text-center">
                            {p.yielded ? (
                              <span className="rounded bg-rose-100 px-1 py-0.5 text-[9px] font-bold text-rose-700">
                                YIELD
                              </span>
                            ) : (
                              <span className={`rounded border px-1 py-0.5 text-[9px] font-semibold ${tone.bg} ${tone.border} ${tone.text}`}>
                                {p.ratio > 1 ? 'OVER' : 'OK'}
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {/* Punching Checks */}
          <div>
            <SectionHeading icon={ShieldCheck} title="Punching Shear (IS 456 Cl. 31.6)" />
            <div className="max-h-36 overflow-y-auto rounded border border-[#D1D1D1]">
              <table className="w-full border-collapse text-left text-[10px]">
                <thead className="sticky top-0 bg-[#F3F3F3] text-slate-600">
                  <tr>
                    <th className="border-b border-[#D1D1D1] px-1.5 py-1">Col</th>
                    <th className="border-b border-[#D1D1D1] px-1.5 py-1">Type</th>
                    <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">τv/lim</th>
                    <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Ratio</th>
                  </tr>
                </thead>
                <tbody>
                  {(envResult
                    ? envResult.worstPunchingByColumn.map((w) => w.check)
                    : result.punchingChecks
                  ).map((pc) => {
                    const tone = getRatioTone(pc.ratio);
                    return (
                      <tr key={pc.columnId} className="border-b border-[#EFEFEF] last:border-b-0">
                        <td className="px-1.5 py-1 font-mono font-bold text-slate-700">{pc.columnId}</td>
                        <td className="px-1.5 py-1 text-[9px] text-slate-500">{pc.condition}</td>
                        <td className="px-1.5 py-1 text-right font-mono">
                          {fmt(pc.tauV_MPa, 2)}/{fmt(pc.limit_MPa, 2)}
                        </td>
                        <td className={`px-1.5 py-1 text-right font-mono font-bold ${tone.text}`}>
                          {fmt(pc.ratio, 2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          {/* Code Checks */}
          <div>
            <SectionHeading icon={CheckCircle2} title="IS Code Verification" />
            <CheckListCompact checks={activeChecks} />
          </div>

          {/* Quantities & BBS */}
          <div>
            <SectionHeading icon={FileSpreadsheet} title="Quantities & IS 2502 BBS" />
            <div className="mb-1.5 grid grid-cols-3 gap-1 font-mono text-[10px]">
              <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                <div className="text-[9px] text-slate-500">Mat Conc</div>
                <div className="font-bold text-slate-800">{fmt(result.concreteVol, 1)} m³</div>
              </div>
              <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                <div className="text-[9px] text-slate-500">Pile Conc</div>
                <div className="font-bold text-slate-800">{fmt(result.pileConcreteVol, 1)} m³</div>
              </div>
              <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                <div className="text-[9px] text-slate-500">Rebar</div>
                <div className="font-bold text-[#004A99]">{fmt(result.rebarWeightKg, 0)} kg</div>
              </div>
            </div>
            <BbsMiniTable rows={result.bbsRows} />
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. SLOPED FOOTING (IS 456) & CANTILEVER RETAINING WALL (IS 14458) VIEW
// ---------------------------------------------------------------------------

function FosGauge({
  label,
  value,
  required,
}: {
  label: string;
  value: number;
  required: number;
}) {
  const pass = value + 1e-6 >= required;
  const maxScale = Math.max(required * 2.2, 4.0);
  const clamped = clamp(value, 0, maxScale);
  const frac = clamped / maxScale;
  const reqFrac = clamp(required / maxScale, 0, 1);
  const r = 30;
  const cx = 42;
  const cy = 38;
  const startAngle = Math.PI;
  const endAngle = startAngle - frac * Math.PI;
  const reqAngle = startAngle - reqFrac * Math.PI;
  const arcX = cx + r * Math.cos(endAngle);
  const arcY = cy - r * Math.sin(endAngle);
  const reqX = cx + (r + 4) * Math.cos(reqAngle);
  const reqY = cy - (r + 4) * Math.sin(reqAngle);
  const reqX0 = cx + (r - 5) * Math.cos(reqAngle);
  const reqY0 = cy - (r - 5) * Math.sin(reqAngle);
  const stroke = pass ? '#059669' : '#E11D48';

  return (
    <div className="flex flex-col items-center rounded border border-[#E5E7EB] bg-[#FAFAFA] px-2 py-1.5">
      <svg viewBox="0 0 84 46" className="h-11 w-20">
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="#E2E8F0"
          strokeWidth="6"
          strokeLinecap="round"
        />
        {frac > 0.01 ? (
          <path
            d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${arcX} ${arcY}`}
            fill="none"
            stroke={stroke}
            strokeWidth="6"
            strokeLinecap="round"
          />
        ) : null}
        <line x1={reqX0} y1={reqY0} x2={reqX} y2={reqY} stroke="#0F172A" strokeWidth="1.6" />
        <text x={cx} y={cy - 2} textAnchor="middle" fontSize="11" fontWeight="700" fill={stroke} fontFamily="monospace">
          {value >= 50 ? '50+' : fmt(value, 2)}
        </text>
      </svg>
      <div className="text-center text-[9px] font-semibold text-slate-700">{label}</div>
      <div className="font-mono text-[8.5px] text-slate-500">Req ≥ {fmt(required, 2)}</div>
    </div>
  );
}

export function SlopedRetainingView({
  fck = 25,
  fy = 500,
  soil,
  onSoilChange,
  initialP = 1100,
  initialColBmm = 400,
  initialColHmm = 400,
  onExportTakeoff,
}: SlopedRetainingViewProps) {
  const [mode, setMode] = useState<'sloped' | 'retaining'>('sloped');
  const [fckVal, setFckVal] = useState<number>(Math.max(20, fck));

  // --- Sloped footing state ---
  const [sfL, setSfL] = useState<number>(2.6);
  const [sfB, setSfB] = useState<number>(2.4);
  const [sfEdgeMm, setSfEdgeMm] = useState<number>(200);
  const [sfTotalMm, setSfTotalMm] = useState<number>(600);
  const [sfMarginMm, setSfMarginMm] = useState<number>(75);
  const [sfColB, setSfColB] = useState<number>(Math.max(200, initialColBmm));
  const [sfColH, setSfColH] = useState<number>(Math.max(200, initialColHmm));
  const [sfDf, setSfDf] = useState<number>(1.5);
  const [sfCover, setSfCover] = useState<number>(50);
  const [sfDiaX, setSfDiaX] = useState<number>(16);
  const [sfDiaZ, setSfDiaZ] = useState<number>(16);
  const [sfP, setSfP] = useState<number>(Math.max(100, Math.round(initialP)));
  const [sfMx, setSfMx] = useState<number>(35);
  const [sfMz, setSfMz] = useState<number>(25);
  const [sfHx, setSfHx] = useState<number>(15);
  const [sfHz, setSfHz] = useState<number>(10);
  const [sfIsLateral, setSfIsLateral] = useState<boolean>(false);
  const [sfView, setSfView] = useState<'2d' | '3d'>('2d');
  const sfSvgRef = useRef<SVGSVGElement | null>(null);

  // --- Retaining wall state ---
  const [rwStemH, setRwStemH] = useState<number>(4.2);
  const [rwStemTop, setRwStemTop] = useState<number>(250);
  const [rwStemBot, setRwStemBot] = useState<number>(450);
  const [rwBaseW, setRwBaseW] = useState<number>(3.1);
  const [rwToe, setRwToe] = useState<number>(0.8);
  const [rwBaseThk, setRwBaseThk] = useState<number>(450);
  const [rwKeyDepth, setRwKeyDepth] = useState<number>(450);
  const [rwKeyThk, setRwKeyThk] = useState<number>(350);
  const [rwGamma, setRwGamma] = useState<number>(18);
  const [rwPhi, setRwPhi] = useState<number>(32);
  const [rwCoh, setRwCoh] = useState<number>(0);
  const [rwSlope, setRwSlope] = useState<number>(0);
  const [rwSurch, setRwSurch] = useState<number>(10);
  const [rwGwt, setRwGwt] = useState<number>(0);
  const [rwWallDelta, setRwWallDelta] = useState<number>(0);
  const [rwKh, setRwKh] = useState<number>(0.12);
  const [rwKv, setRwKv] = useState<number>(0.04);
  const [rwLen, setRwLen] = useState<number>(10);
  const [rwPassiveFront, setRwPassiveFront] = useState<boolean>(false);
  const [isManualEdit, setIsManualEdit] = useState<boolean>(false);
  const [autoSync, setAutoSync] = useState<boolean>(true);
  const [hasSyncedOnce, setHasSyncedOnce] = useState<boolean>(false);
  const [optBanner, setOptBanner] = useState<{ text: string; tone: 'pass' | 'fail' } | null>(null);
  const rwSvgRef = useRef<SVGSVGElement | null>(null);

  const markManual = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
  };

  const slopedResult: SlopedFootingResult = useMemo(() => {
    const input: SlopedFootingInput = {
      L_m: Math.max(0.8, sfL),
      B_m: Math.max(0.8, sfB),
      edgeDepth_mm: sfEdgeMm,
      totalDepth_mm: Math.max(sfEdgeMm, sfTotalMm),
      pedestalMargin_mm: sfMarginMm,
      colB_mm: Math.max(150, sfColB),
      colH_mm: Math.max(150, sfColH),
      fck_MPa: fckVal,
      fy_MPa: fy,
      cover_mm: Math.max(50, sfCover),
      barDiaX_mm: sfDiaX,
      barDiaZ_mm: sfDiaZ,
      soil,
      Df_m: Math.max(0.5, sfDf),
      sls: { P_kN: sfP, Mx_kNm: sfMx, Mz_kNm: sfMz, Hx_kN: sfHx, Hz_kN: sfHz },
      isLateral: sfIsLateral,
    };
    return designSlopedFootingIS456(input);
  }, [sfL, sfB, sfEdgeMm, sfTotalMm, sfMarginMm, sfColB, sfColH, fckVal, fy, sfCover, sfDiaX, sfDiaZ, soil, sfDf, sfP, sfMx, sfMz, sfHx, sfHz, sfIsLateral]);

  const rwResult: RetainingWallResult = useMemo(() => {
    const input: RetainingWallInput = {
      stemHeight_m: Math.max(1.0, rwStemH),
      stemTopThk_mm: Math.max(150, rwStemTop),
      stemBotThk_mm: Math.max(rwStemTop, rwStemBot),
      baseWidth_m: Math.max(1.0, rwBaseW),
      toeProj_m: clamp(rwToe, 0, Math.max(0, rwBaseW - rwStemBot / 1000)),
      baseThk_mm: Math.max(200, rwBaseThk),
      shearKeyDepth_mm: Math.max(0, rwKeyDepth),
      shearKeyThk_mm: Math.max(200, rwKeyThk),
      backfillGamma: Math.max(12, rwGamma),
      backfillPhiDeg: clamp(rwPhi, 5, 48),
      backfillCohesion: Math.max(0, rwCoh),
      backfillSlopeDeg: clamp(rwSlope, 0, Math.max(0, rwPhi - 1)),
      surcharge_kPa: Math.max(0, rwSurch),
      gwtAboveBase_m: Math.max(0, rwGwt),
      wallFrictionDeg: Math.max(0, rwWallDelta),
      seismicKh: Math.max(0, rwKh),
      seismicKv: Math.max(0, rwKv),
      foundationSoil: soil,
      fck_MPa: fckVal,
      fy_MPa: fy,
      wallLength_m: Math.max(1.0, rwLen),
      includePassiveFront: rwPassiveFront,
    };
    return designRetainingWallIS14458(input);
  }, [rwStemH, rwStemTop, rwStemBot, rwBaseW, rwToe, rwBaseThk, rwKeyDepth, rwKeyThk, rwGamma, rwPhi, rwCoh, rwSlope, rwSurch, rwGwt, rwWallDelta, rwKh, rwKv, soil, fckVal, fy, rwLen, rwPassiveFront]);

  const buildSlopedTakeoffPayload = (
    optRes: SlopedFootingResult,
    curFck: number,
    curTotalMm: number,
    curDiaX: number,
    curDiaZ: number,
    manualFlag: boolean,
    silent: boolean
  ): FoundationTakeoffPayload => {
    const fw = 2 * (optRes.L_m + optRes.B_m) * (optRes.edgeDepthUsed_mm / 1000);
    const pcc = (optRes.L_m + 0.3) * (optRes.B_m + 0.3) * 0.1;
    const exc = (optRes.L_m + 0.6) * (optRes.B_m + 0.6) * Math.max(0.6, sfDf);
    return {
      source: 'SlopedFooting',
      moduleKey: 'Sloped',
      foundationTypeLabel: `IS 456 Sloped Footing (${fmt(optRes.L_m, 2)}×${fmt(optRes.B_m, 2)}m)`,
      designStatus: optRes.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      label: `Sloped Pad ${fmt(optRes.L_m, 2)}×${fmt(optRes.B_m, 2)}m M${curFck} (${optRes.overallStatus}${manualFlag ? ', Manual' : ''})`,
      concreteVolM3: optRes.frustumVol_m3,
      excavationVolM3: exc,
      formworkAreaM2: fw,
      pccVolM3: pcc,
      rebarWeightKg: optRes.rebarWeightKg,
      bbsRows: optRes.bbsRows,
      keyDimensions: [
        { label: 'Plan Size (L × B)', value: `${fmt(optRes.L_m, 2)} × ${fmt(optRes.B_m, 2)} m` },
        { label: 'Depth (Edge / Total)', value: `${fmtInt(optRes.edgeDepthUsed_mm)} / ${fmtInt(optRes.totalDepthUsed_mm)} mm` },
        { label: 'Top Collar', value: `${fmt(optRes.topCollarL_m, 2)} × ${fmt(optRes.topCollarB_m, 2)} m` },
        { label: 'Concrete Saved', value: `${fmt(optRes.savingsPct, 1)}% vs flat` },
        { label: 'Steel X / Z', value: `${fmtBar(optRes.flexureX.bars)} / ${fmtBar(optRes.flexureZ.bars)}` },
        { label: 'Grades', value: `M${curFck} / Fe${fy}` },
      ],
      checksSummary: optRes.checks.slice(0, 16).map((c) => {
        const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
        return { label: c.name, demand: `${fmt(c.demand, dec)} ${c.unit}`, limit: `${fmt(c.capacity, dec)} ${c.unit}`, status: c.status };
      }),
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fy,
        sbcKPa: Number(optRes.bearingCapacity.qAllowableUsed.toFixed(1)),
        depthMm: Math.round(curTotalMm),
        maxPressureKPa: Number(optRes.soilPressureSls.qMax.toFixed(1)),
        maxSettlementMm: Number(optRes.settlement.totalSettlement_mm.toFixed(1)),
        punchingStressMPa: Number(optRes.punchingCheck.tauV_MPa.toFixed(2)),
        punchingLimitMPa: Number(optRes.punchingCheck.limit_MPa.toFixed(2)),
        rebarDiaMm: Math.max(curDiaX, curDiaZ),
        mainSteelText: `X: ${fmtBar(optRes.flexureX.bars)}, Z: ${fmtBar(optRes.flexureZ.bars)}`,
      },
      modelSync: {
        foundationType: 'Isolated',
        isolatedWidthM: Math.max(optRes.L_m, optRes.B_m),
        depthMm: Math.round(curTotalMm),
        fck: curFck,
        rebarDia: Math.max(curDiaX, curDiaZ),
      },
    };
  };

  const buildRetainingTakeoffPayload = (
    optRes: RetainingWallResult,
    curFck: number,
    manualFlag: boolean,
    silent: boolean
  ): FoundationTakeoffPayload => {
    const g = optRes.geometry;
    const fw = (2 * g.stemHeight_m + 2 * (g.baseThk_mm / 1000)) * g.wallLength_m;
    const pcc = (g.baseWidth_m + 0.3) * g.wallLength_m * 0.1;
    const exc = (g.baseWidth_m + 0.6) * g.wallLength_m * Math.max(1.0, g.baseThk_mm / 1000 + 0.8);
    const maxQ = optRes.stability.seismic
      ? Math.max(optRes.stability.static.qMax_kPa, optRes.stability.seismic.qMax_kPa)
      : optRes.stability.static.qMax_kPa;
    return {
      source: 'RetainingWall',
      moduleKey: 'RetainingWall',
      foundationTypeLabel: `IS 14458 Retaining Wall (H=${fmt(g.stemHeight_m, 1)}m)`,
      designStatus: optRes.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      label: `Retaining Wall H=${fmt(g.stemHeight_m, 1)}m × ${fmt(g.wallLength_m, 1)}m M${curFck} (${optRes.overallStatus}${manualFlag ? ', Manual' : ''})`,
      concreteVolM3: optRes.quantities.totalConcreteVol_m3,
      excavationVolM3: exc,
      formworkAreaM2: fw,
      pccVolM3: pcc,
      rebarWeightKg: optRes.quantities.totalRebarWeight_kg,
      bbsRows: optRes.bbsRows,
      keyDimensions: [
        { label: 'Stem H × Wall Run', value: `${fmt(g.stemHeight_m, 2)} m × ${fmt(g.wallLength_m, 1)} m` },
        { label: 'Stem Top / Base', value: `${fmtInt(g.stemTopThk_mm)} / ${fmtInt(g.stemBotThk_mm)} mm` },
        { label: 'Base W × Thk', value: `${fmt(g.baseWidth_m, 2)} m × ${fmtInt(g.baseThk_mm)} mm` },
        { label: 'Toe / Heel Proj', value: `${fmt(g.toeProj_m, 2)} / ${fmt(g.heelProj_m, 2)} m` },
        { label: 'Shear Key', value: g.shearKeyDepth_mm > 0 ? `${fmtInt(g.shearKeyThk_mm)}×${fmtInt(g.shearKeyDepth_mm)} mm` : 'None' },
        { label: 'FOS (OT / Slide)', value: `${fmt(optRes.stability.static.fosOverturning, 2)} / ${fmt(optRes.stability.static.fosSliding, 2)}` },
      ],
      checksSummary: optRes.checks.slice(0, 16).map((c) => {
        const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'FOS' ? 2 : 1;
        return { label: c.name, demand: `${fmt(c.demand, dec)} ${c.unit}`, limit: `${fmt(c.capacity, dec)} ${c.unit}`, status: c.status };
      }),
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fy,
        sbcKPa: Number(optRes.stability.bearingCapacity.qAllowableUsed.toFixed(1)),
        depthMm: Math.round(g.baseThk_mm),
        maxPressureKPa: Number(maxQ.toFixed(1)),
        rebarDiaMm: optRes.design.stemBase.bars.diaMm,
        mainSteelText: `Stem: ${fmtBar(optRes.design.stemBase.bars)}, Heel: ${fmtBar(optRes.design.heelSlab.bars)}, Toe: ${fmtBar(optRes.design.toeSlab.bars)}`,
      },
    };
  };

  const onExportSwRef = React.useRef(onExportTakeoff);
  onExportSwRef.current = onExportTakeoff;
  const prevSwModeRef = React.useRef(mode);
  const lastSwSyncSigRef = React.useRef<string>('');
  React.useEffect(() => {
    if (prevSwModeRef.current !== mode) {
      prevSwModeRef.current = mode;
      return;
    }
    if (!onExportSwRef.current || !autoSync || (!isManualEdit && !hasSyncedOnce)) return;
    const payload =
      mode === 'sloped'
        ? buildSlopedTakeoffPayload(slopedResult, fckVal, Math.max(sfEdgeMm, sfTotalMm), sfDiaX, sfDiaZ, isManualEdit, true)
        : buildRetainingTakeoffPayload(rwResult, fckVal, isManualEdit, true);
    const sig = JSON.stringify(payload);
    if (sig === lastSwSyncSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastSwSyncSigRef.current = sig;
      onExportSwRef.current?.(payload);
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSync, isManualEdit, hasSyncedOnce, mode, slopedResult, rwResult, fckVal]);

  const handleResetSlopedWall = () => {
    setIsManualEdit(false);
    setOptBanner(null);
    if (mode === 'sloped') {
      setSfL(2.6); setSfB(2.4); setSfEdgeMm(200); setSfTotalMm(600); setSfMarginMm(75);
      setSfDiaX(16); setSfDiaZ(16); setFckVal(Math.max(20, fck));
    } else {
      setRwStemH(4.2); setRwStemTop(250); setRwStemBot(450); setRwBaseW(3.1); setRwToe(0.8);
      setRwBaseThk(450); setRwKeyDepth(450); setRwKeyThk(350); setFckVal(Math.max(20, fck));
    }
  };

  const handleOptimizeSloped = () => {
    const before = `${fmt(sfL, 2)}×${fmt(sfB, 2)}×${fmtInt(sfTotalMm)} (${slopedResult.overallStatus})`;
    const opt = optimizeSlopedFootingIS456({
      L_m: Math.max(0.8, sfL),
      B_m: Math.max(0.8, sfB),
      edgeDepth_mm: sfEdgeMm,
      totalDepth_mm: Math.max(sfEdgeMm, sfTotalMm),
      pedestalMargin_mm: sfMarginMm,
      colB_mm: Math.max(150, sfColB),
      colH_mm: Math.max(150, sfColH),
      fck_MPa: fckVal,
      fy_MPa: fy,
      cover_mm: Math.max(50, sfCover),
      barDiaX_mm: sfDiaX,
      barDiaZ_mm: sfDiaZ,
      soil,
      Df_m: Math.max(0.5, sfDf),
      sls: { P_kN: sfP, Mx_kNm: sfMx, Mz_kNm: sfMz, Hx_kN: sfHx, Hz_kN: sfHz },
      isLateral: sfIsLateral,
    });
    const { input: optIn, result: optRes } = opt;
    setSfL(optIn.L_m);
    setSfB(optIn.B_m);
    setSfEdgeMm(optIn.edgeDepth_mm);
    setSfTotalMm(optIn.totalDepth_mm);
    setSfDiaX(optIn.barDiaX_mm);
    setSfDiaZ(optIn.barDiaZ_mm);
    setFckVal(optIn.fck_MPa);
    setIsManualEdit(false);
    setHasSyncedOnce(true);
    const notes = (opt as { notes?: string[] }).notes ?? [];
    setOptBanner(
      optRes.overallStatus === 'PASS'
        ? { tone: 'pass', text: `${before} → ${fmt(optIn.L_m, 2)}×${fmt(optIn.B_m, 2)}×${fmtInt(optIn.totalDepth_mm)} M${optIn.fck_MPa} (PASS)` }
        : { tone: 'fail', text: notes.slice(0, 2).join(' | ') || 'Still failing within search bounds.' }
    );
    onExportTakeoff?.(buildSlopedTakeoffPayload(optRes, optIn.fck_MPa, optIn.totalDepth_mm, optIn.barDiaX_mm, optIn.barDiaZ_mm, false, false));
  };

  const handleOptimizeWall = () => {
    const before = `B=${fmt(rwBaseW, 2)}m, Stem=${rwStemBot}mm, Key=${rwKeyDepth}mm (${rwResult.overallStatus})`;
    const opt = optimizeRetainingWallIS14458({
      stemHeight_m: Math.max(1.0, rwStemH),
      stemTopThk_mm: Math.max(150, rwStemTop),
      stemBotThk_mm: Math.max(rwStemTop, rwStemBot),
      baseWidth_m: Math.max(1.0, rwBaseW),
      toeProj_m: clamp(rwToe, 0, Math.max(0, rwBaseW - rwStemBot / 1000)),
      baseThk_mm: Math.max(200, rwBaseThk),
      shearKeyDepth_mm: Math.max(0, rwKeyDepth),
      shearKeyThk_mm: Math.max(200, rwKeyThk),
      backfillGamma: Math.max(12, rwGamma),
      backfillPhiDeg: clamp(rwPhi, 5, 48),
      backfillCohesion: Math.max(0, rwCoh),
      backfillSlopeDeg: clamp(rwSlope, 0, Math.max(0, rwPhi - 1)),
      surcharge_kPa: Math.max(0, rwSurch),
      gwtAboveBase_m: Math.max(0, rwGwt),
      wallFrictionDeg: Math.max(0, rwWallDelta),
      seismicKh: Math.max(0, rwKh),
      seismicKv: Math.max(0, rwKv),
      foundationSoil: soil,
      fck_MPa: fckVal,
      fy_MPa: fy,
      wallLength_m: Math.max(1.0, rwLen),
      includePassiveFront: rwPassiveFront,
    });
    const { input: optIn, result: optRes } = opt;
    setRwStemBot(optIn.stemBotThk_mm);
    setRwBaseW(optIn.baseWidth_m);
    setRwToe(optIn.toeProj_m);
    setRwBaseThk(optIn.baseThk_mm);
    setRwKeyDepth(optIn.shearKeyDepth_mm ?? 0);
    setRwKeyThk(optIn.shearKeyThk_mm ?? rwKeyThk);
    setFckVal(optIn.fck_MPa);
    setIsManualEdit(false);
    setHasSyncedOnce(true);
    const notes = (opt as { notes?: string[] }).notes ?? [];
    setOptBanner(
      optRes.overallStatus === 'PASS'
        ? { tone: 'pass', text: `${before} → B=${fmt(optIn.baseWidth_m, 2)}m, Stem=${optIn.stemBotThk_mm}mm, Key=${optIn.shearKeyDepth_mm ?? 0}mm M${optIn.fck_MPa} (PASS)` }
        : { tone: 'fail', text: notes.slice(0, 2).join(' | ') || 'Retaining wall still failing — check backfill/seismic/soil.' }
    );
    onExportTakeoff?.(buildRetainingTakeoffPayload(optRes, optIn.fck_MPa, false, false));
  };

  const padScene3D: FoundationScene3D = useMemo(() => {
    const dowelRow = slopedResult.bbsRows.find((r) => r.mark === 'SF-D');
    return {
      type: 'pad',
      L_m: slopedResult.L_m,
      B_m: slopedResult.B_m,
      D_mm: slopedResult.totalDepthUsed_mm,
      edgeDepth_mm: slopedResult.edgeDepthUsed_mm,
      colB_mm: sfColB,
      colH_mm: sfColH,
      pccOffset_m: 0.15,
      pccThickness_mm: 100,
      barDiaMm: slopedResult.flexureX.bars.diaMm,
      barSpacingMm: slopedResult.flexureX.bars.spacingMm,
      coverMm: sfCover,
      starterBars: dowelRow?.count ?? 8,
    };
  }, [slopedResult, sfColB, sfColH, sfCover]);

  const updateSoilField = <K extends keyof SoilProfileParams>(key: K, val: SoilProfileParams[K]) => {
    if (onSoilChange) onSoilChange({ ...soil, [key]: val });
  };

  const handlePrintPdf = () => {
    if (mode === 'sloped') {
      const pccVol = (slopedResult.L_m + 0.3) * (slopedResult.B_m + 0.3) * 0.1;
      openPrintableFoundationReport({
        title: `Sloped Isolated Footing (${fmt(slopedResult.L_m, 2)} × ${fmt(slopedResult.B_m, 2)} m)`,
        projectCode: 'SF-IS456-01',
        preparedBy: 'Tensora Structure',
        dateStr: todayIso(),
        moduleType: 'Sloped Footing',
        codesApplied: ['IS 456:2000 Cl. 34.1.2, 34.2, 31.6, 38', 'IS 6403:1981', 'IS 8009 (Part 1):1976', 'IS 2502:1963'],
        geometrySummary: [
          { label: 'Plan L × B', value: `${fmt(slopedResult.L_m, 2)} m × ${fmt(slopedResult.B_m, 2)} m` },
          { label: 'Edge / Total Depth', value: `${fmtInt(slopedResult.edgeDepthUsed_mm)} / ${fmtInt(slopedResult.totalDepthUsed_mm)} mm` },
          { label: 'Top Collar', value: `${fmt(slopedResult.topCollarL_m, 2)} × ${fmt(slopedResult.topCollarB_m, 2)} m` },
          { label: 'Concrete Savings', value: `${fmt(slopedResult.savingsPct, 1)}% vs flat pad` },
        ],
        inputsTable: [
          { param: 'SLS Axial / Mx / Mz', value: `${fmt(sfP, 0)} kN / ${fmt(sfMx, 0)} / ${fmt(sfMz, 0)} kNm` },
          { param: 'Concrete / Steel Grade', value: `M${fckVal} / Fe${fy}` },
          { param: 'Foundation Depth Df', value: fmt(sfDf, 2), unit: 'm' },
        ],
        kpis: [
          { label: 'Frustum Concrete', value: `${fmt(slopedResult.frustumVol_m3, 2)} m³` },
          { label: 'Savings vs Flat', value: `${fmt(slopedResult.savingsPct, 1)}%`, status: 'PASS' },
          { label: 'Punching Ratio', value: fmt(slopedResult.punchingCheck.ratio, 2), status: slopedResult.punchingCheck.status },
          { label: 'Rebar Weight', value: `${fmt(slopedResult.rebarWeightKg, 1)} kg` },
        ],
        checks: toReportChecks(slopedResult.checks),
        bbsRows: toReportBbsRows(slopedResult.bbsRows),
        boqRows: buildBasicBoqRows(fckVal, fy, slopedResult.frustumVol_m3, slopedResult.rebarWeightKg, 0, pccVol),
        svgHtml: sfSvgRef.current?.outerHTML,
      });
    } else {
      openPrintableFoundationReport({
        title: `Cantilever Retaining Wall (H=${fmt(rwResult.geometry.stemHeight_m, 2)} m, B=${fmt(rwResult.geometry.baseWidth_m, 2)} m)`,
        projectCode: 'RW-IS14458-01',
        preparedBy: 'Tensora Structure',
        dateStr: todayIso(),
        moduleType: 'Retaining Wall',
        codesApplied: ['IS 14458 (Part 1 & 2):1998', 'IS 1893 (Part 3):2014', 'IS 6403:1981', 'IS 456:2000', 'IS 2502:1963'],
        geometrySummary: [
          { label: 'Stem Height / Total H', value: `${fmt(rwResult.geometry.stemHeight_m, 2)} / ${fmt(rwResult.geometry.H_total_m, 2)} m` },
          { label: 'Base B (Toe / Heel)', value: `${fmt(rwResult.geometry.baseWidth_m, 2)} m (${fmt(rwResult.geometry.toeProj_m, 2)} / ${fmt(rwResult.geometry.heelProj_m, 2)} m)` },
          { label: 'Stem Top / Bot Thk', value: `${fmtInt(rwResult.geometry.stemTopThk_mm)} / ${fmtInt(rwResult.geometry.stemBotThk_mm)} mm` },
          { label: 'Wall Run Length', value: `${fmt(rwResult.geometry.wallLength_m, 1)} m` },
        ],
        inputsTable: [
          { param: 'Backfill γ / φ / Slope β', value: `${fmt(rwGamma, 1)} / ${fmt(rwPhi, 1)}° / ${fmt(rwSlope, 1)}°` },
          { param: 'Surcharge / GWT', value: `${fmt(rwSurch, 1)} kPa / ${fmt(rwGwt, 2)} m` },
          { param: 'Seismic αh / αv', value: `${fmt(rwKh, 2)} / ${fmt(rwKv, 2)}` },
          { param: 'Method / Ka / Kae', value: `${rwResult.earthPressure.method} / ${fmt(rwResult.earthPressure.Ka, 3)} / ${fmt(rwResult.earthPressure.Kae, 3)}` },
        ],
        kpis: [
          { label: 'Static FOS OT / SL', value: `${fmt(rwResult.stability.static.fosOverturning, 2)} / ${fmt(rwResult.stability.static.fosSliding, 2)}` },
          { label: 'Peak Bearing qMax', value: `${fmt(rwResult.stability.static.qMax_kPa, 1)} kPa` },
          { label: 'Total Concrete', value: `${fmt(rwResult.quantities.totalConcreteVol_m3, 1)} m³` },
          { label: 'Total Rebar', value: `${fmt(rwResult.quantities.totalRebarWeight_kg, 0)} kg` },
        ],
        checks: toReportChecks(rwResult.checks),
        bbsRows: toReportBbsRows(rwResult.bbsRows),
        boqRows: buildBasicBoqRows(fckVal, fy, rwResult.quantities.totalConcreteVol_m3, rwResult.quantities.totalRebarWeight_kg),
        svgHtml: rwSvgRef.current?.outerHTML,
      });
    }
  };

  // --- Retaining Wall Scaled SVG Diagram helper values ---
  const rwSvg = useMemo(() => {
    const g = rwResult.geometry;
    const ep = rwResult.earthPressure;
    const st = rwResult.stability.static;
    const seis = rwResult.stability.seismic;
    const W = 680;
    const H = 450;
    const baseThickM = g.baseThk_mm / 1000;
    const keyDepthM = g.shearKeyDepth_mm / 1000;
    const keyThkM = g.shearKeyThk_mm / 1000;
    const stemBotM = g.stemBotThk_mm / 1000;
    const stemTopM = g.stemTopThk_mm / 1000;
    const hRise = g.heelProj_m * Math.tan((clamp(rwSlope, 0, Math.max(0, rwPhi - 1)) * Math.PI) / 180);

    const worldXMin = -0.8;
    const worldXMax = g.baseWidth_m + Math.max(2.6, g.H_prime_m * 0.55);
    const worldYMin = -Math.max(1.5, keyDepthM + 1.35);
    const worldYMax = g.H_prime_m + 0.9;
    const pad = 28;
    const sc = Math.min((W - 2 * pad) / (worldXMax - worldXMin), (H - 2 * pad) / (worldYMax - worldYMin));
    const sx = (x: number) => pad + (x - worldXMin) * sc;
    const sy = (y: number) => H - pad - (y - worldYMin) * sc;

    // Pressure diagram horizontal scale anchored at virtual plane x = baseWidth + 0.45
    const xDiag = g.baseWidth_m + 0.55;
    const diagMaxM = Math.max(1.4, (worldXMax - xDiag) * 0.88);
    const pSoilBase = Math.max(0, ep.Ka * Math.max(0, g.H_prime_m * rwGamma));
    const pSurch = Math.max(0, ep.Ka * rwSurch);
    const pWaterBase = rwGwt > 0 ? 9.81 * Math.min(rwGwt, g.H_total_m) : 0;
    const pDynPeak = ep.PaDynamicSoil_kNpm > 0 ? (2 * ep.PaDynamicSoil_kNpm) / Math.max(0.5, g.H_prime_m) : 0;
    const maxP = Math.max(10, pSoilBase + pSurch + pWaterBase + pDynPeak);
    const pScale = diagMaxM / maxP;

    const qMaxAll = Math.max(10, st.qMax_kPa, seis?.qMax_kPa ?? 0, rwResult.stability.bearingCapacity.qAllowableUsed + rwResult.stability.bearingCapacity.overburdenQ_kPa);
    const qPlotMaxM = Math.max(0.55, Math.min(1.15, (keyDepthM + 0.9) * 0.72));
    const qSc = qPlotMaxM / qMaxAll;

    return {
      W,
      H,
      g,
      ep,
      st,
      seis,
      baseThickM,
      keyDepthM,
      keyThkM,
      stemBotM,
      stemTopM,
      hRise,
      sx,
      sy,
      sc,
      xDiag,
      pSoilBase,
      pSurch,
      pWaterBase,
      pDynPeak,
      pScale,
      qSc,
    };
  }, [rwResult, rwSlope, rwPhi, rwGamma, rwSurch, rwGwt]);

  const activeStatus = mode === 'sloped' ? slopedResult.overallStatus : rwResult.overallStatus;
  const memberList: Array<{ label: string; d: RetainingWallMemberDesign; face: string }> = [
    { label: 'Stem Base', d: rwResult.design.stemBase, face: 'Earth face' },
    { label: 'Stem Mid', d: rwResult.design.stemMid, face: 'Curtail' },
    { label: 'Toe Slab', d: rwResult.design.toeSlab, face: 'Bottom' },
    { label: 'Heel Slab', d: rwResult.design.heelSlab, face: 'Top' },
    ...(rwResult.design.shearKey ? [{ label: 'Shear Key', d: rwResult.design.shearKey, face: 'U-Bar' }] : []),
  ];

  // --- Sloped Footing 2D Plan + Section geometry ---
  const sfPlan = useMemo(() => {
    const W = 680;
    const H = 430;
    const colBm = sfColB / 1000;
    const colHm = sfColH / 1000;
    const planW = 310;
    const planH = 340;
    const scP = Math.min(planW / Math.max(1, slopedResult.L_m), planH / Math.max(1, slopedResult.B_m));
    const pcx = 185;
    const pcy = 215;

    const secW = 270;
    const secH = 220;
    const scS = Math.min(
      secW / Math.max(1, slopedResult.L_m + 0.6),
      secH / Math.max(0.8, slopedResult.totalDepthUsed_mm / 1000 + 0.75)
    );
    const scx = 515;
    const baseLineY = 310;

    return { W, H, colBm, colHm, scP, pcx, pcy, scS, scx, baseLineY };
  }, [slopedResult, sfColB, sfColH]);

  return (
    <div className="flex min-h-full flex-col gap-2 bg-[#F3F3F3] p-2 text-slate-800">
      {/* Top Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[#D1D1D1] bg-white px-3 py-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded border border-[#D1D1D1] bg-[#F3F3F3] p-0.5">
            <button
              type="button"
              onClick={() => setMode('sloped')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === 'sloped' ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Layers className="h-3.5 w-3.5" />
              Sloped Footing (IS 456)
            </button>
            <button
              type="button"
              onClick={() => setMode('retaining')}
              className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                mode === 'retaining' ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Mountain className="h-3.5 w-3.5" />
              Retaining Wall (IS 14458)
            </button>
          </div>
          <StatusPill status={activeStatus} />
          {mode === 'sloped' ? (
            <span className="rounded bg-emerald-50 px-1.5 py-0.5 font-mono text-[10px] font-bold text-emerald-700 border border-emerald-200">
              {fmt(slopedResult.savingsPct, 1)}% concrete saved
            </span>
          ) : (
            <span className="rounded bg-[#E8F0FE] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#004A99]">
              {rwResult.earthPressure.method} · Ka={fmt(rwResult.earthPressure.Ka, 3)}
              {rwKh > 0 ? ` · Kae=${fmt(rwResult.earthPressure.Kae, 3)}` : ''}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={mode === 'sloped' ? handleOptimizeSloped : handleOptimizeWall}
            className="inline-flex items-center gap-1 rounded border border-[#004A99] bg-[#004A99] px-2.5 py-1 text-[10px] font-semibold text-white hover:bg-[#003a7a]"
            title="Redesign dimensions, thickness, key & concrete grade until PASS & apply to model"
          >
            {mode === 'sloped' ? 'Optimize Sloped' : 'Optimize Wall'}
          </button>
          <button
            type="button"
            onClick={handlePrintPdf}
            className="inline-flex items-center gap-1 rounded border border-[#D1D1D1] bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
          >
            <Printer className="h-3 w-3" /> PDF Report
          </button>
          <button
            type="button"
            onClick={() =>
              exportFoundationBbsCsv(
                toReportBbsRows(mode === 'sloped' ? slopedResult.bbsRows : rwResult.bbsRows),
                mode === 'sloped' ? 'sloped-footing-bbs-is2502.csv' : 'retaining-wall-bbs-is2502.csv'
              )
            }
            className="inline-flex items-center gap-1 rounded border border-[#D1D1D1] bg-white px-2 py-1 text-[10px] font-semibold text-slate-700 hover:bg-[#E8F0FE] hover:text-[#004A99]"
          >
            <FileSpreadsheet className="h-3 w-3" /> BBS CSV
          </button>
          {onExportTakeoff ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setHasSyncedOnce(true);
                  if (mode === 'sloped') {
                    onExportTakeoff(buildSlopedTakeoffPayload(slopedResult, fckVal, Math.max(sfEdgeMm, sfTotalMm), sfDiaX, sfDiaZ, isManualEdit, false));
                  } else {
                    onExportTakeoff(buildRetainingTakeoffPayload(rwResult, fckVal, isManualEdit, false));
                  }
                }}
                className={`inline-flex items-center gap-1 rounded border px-2 py-1 text-[10px] font-semibold ${
                  isManualEdit
                    ? 'border-emerald-700 bg-emerald-600 text-white hover:bg-emerald-700'
                    : 'border-emerald-600 bg-emerald-50 text-emerald-700 hover:bg-emerald-100'
                }`}
              >
                <Download className="h-3 w-3" /> Sync to Report
              </button>
              <label className="inline-flex cursor-pointer items-center gap-1 rounded border border-[#D1D1D1] bg-[#FAFAFA] px-1.5 py-0.5 text-[9.5px] font-semibold text-slate-600">
                <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="accent-[#004A99]" />
                Auto-Sync
              </label>
            </>
          ) : null}
          {isManualEdit ? (
            <div className="inline-flex items-center gap-1">
              <span className="rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-800">
                Manual Override Active
              </span>
              <button
                type="button"
                onClick={handleResetSlopedWall}
                className="text-[9.5px] font-bold text-[#004A99] hover:underline"
              >
                Reset Auto
              </button>
            </div>
          ) : null}
        </div>
      </div>
      {optBanner ? (
        <div
          className={`rounded border px-2.5 py-1 text-[10px] font-semibold ${
            optBanner.tone === 'pass'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-rose-200 bg-rose-50 text-rose-800'
          }`}
        >
          {optBanner.text}
        </div>
      ) : null}

      {/* Mode Body */}
      {mode === 'sloped' ? (
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 xl:grid-cols-[275px_minmax(0,1fr)_310px]">
          {/* Left: Sloped Inputs */}
          <div className="flex flex-col gap-2.5 overflow-y-auto rounded border border-[#D1D1D1] bg-white p-2.5 xl:max-h-[calc(100dvh-160px)]">
            <div>
              <SectionHeading icon={Grid} title="Frustum Geometry" />
              <div className="grid grid-cols-2 gap-1.5">
                <NumInput label="Length L" unit="m" value={sfL} min={0.8} step={0.1} onChange={markManual(setSfL)} />
                <NumInput label="Width B" unit="m" value={sfB} min={0.8} step={0.1} onChange={markManual(setSfB)} />
                <NumInput label="Edge Depth" unit="mm" value={sfEdgeMm} min={100} max={1200} step={25} onChange={markManual(setSfEdgeMm)} />
                <NumInput label="Total Depth" unit="mm" value={sfTotalMm} min={150} max={2000} step={25} onChange={markManual(setSfTotalMm)} />
                <NumInput label="Pedestal Collar" unit="mm" value={sfMarginMm} min={0} max={400} step={25} onChange={markManual(setSfMarginMm)} />
                <NumInput label="Founding Df" unit="m" value={sfDf} min={0.5} max={8} step={0.1} onChange={markManual(setSfDf)} />
                <NumInput label="Col B (X)" unit="mm" value={sfColB} min={150} step={25} onChange={markManual(setSfColB)} />
                <NumInput label="Col H (Z)" unit="mm" value={sfColH} min={150} step={25} onChange={markManual(setSfColH)} />
              </div>
              {sfEdgeMm < 150 ? (
                <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-1 text-[9px] text-amber-800">
                  IS 456 Cl. 34.1.2 mandates edge depth ≥ 150 mm. Engine clamped to 150 mm.
                </div>
              ) : null}
            </div>

            <div>
              <SectionHeading icon={SlidersHorizontal} title="Reinforcement & Cover" />
              <div className="grid grid-cols-3 gap-1.5">
                <NumInput label="Cover" unit="mm" value={sfCover} min={50} step={5} onChange={markManual(setSfCover)} />
                <NumInput label="Ø X" unit="mm" value={sfDiaX} min={8} max={32} step={2} onChange={markManual(setSfDiaX)} />
                <NumInput label="Ø Z" unit="mm" value={sfDiaZ} min={8} max={32} step={2} onChange={markManual(setSfDiaZ)} />
              </div>
            </div>

            <div>
              <SectionHeading icon={Activity} title="SLS Loads" />
              <div className="grid grid-cols-2 gap-1.5">
                <NumInput label="Axial P" unit="kN" value={sfP} min={0} step={50} onChange={markManual(setSfP)} className="col-span-2" />
                <NumInput label="Mx" unit="kNm" value={sfMx} step={5} onChange={markManual(setSfMx)} />
                <NumInput label="Mz" unit="kNm" value={sfMz} step={5} onChange={markManual(setSfMz)} />
                <NumInput label="Hx" unit="kN" value={sfHx} step={5} onChange={markManual(setSfHx)} />
                <NumInput label="Hz" unit="kN" value={sfHz} step={5} onChange={markManual(setSfHz)} />
              </div>
              <label className="mt-1.5 flex cursor-pointer items-center gap-1.5 text-[10px] text-slate-700">
                <input
                  type="checkbox"
                  checked={sfIsLateral}
                  onChange={(e) => { setIsManualEdit(true); setHasSyncedOnce(true); setSfIsLateral(e.target.checked); }}
                  className="accent-[#004A99]"
                />
                Lateral / Seismic combo (+25% SBC, IS 1893)
              </label>
            </div>

            {onSoilChange ? (
              <div>
                <SectionHeading icon={Mountain} title="Soil Profile" />
                <div className="grid grid-cols-3 gap-1.5">
                  <NumInput label="c" unit="kPa" value={soil.c_kPa} min={0} step={2} onChange={(v) => updateSoilField('c_kPa', v)} />
                  <NumInput label="φ" unit="°" value={soil.phiDeg} min={0} max={45} step={1} onChange={(v) => updateSoilField('phiDeg', v)} />
                  <NumInput label="γ" unit="kN/m³" value={soil.gamma_kNm3} min={12} max={24} step={0.5} onChange={(v) => updateSoilField('gamma_kNm3', v)} />
                </div>
              </div>
            ) : null}
          </div>

          {/* Center: 2D Plan/Section OR 3D Cage */}
          <div className="flex min-h-[480px] flex-col rounded border border-[#D1D1D1] bg-white p-2.5">
            <div className="mb-2 flex items-center justify-between border-b border-[#E5E7EB] pb-2">
              <div className="inline-flex rounded border border-[#D1D1D1] bg-[#F3F3F3] p-0.5">
                <button
                  type="button"
                  onClick={() => setSfView('2d')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-semibold ${
                    sfView === '2d' ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <Grid className="h-3 w-3" /> 2D Plan &amp; Section
                </button>
                <button
                  type="button"
                  onClick={() => setSfView('3d')}
                  className={`inline-flex items-center gap-1 rounded px-2.5 py-1 text-[10px] font-semibold ${
                    sfView === '3d' ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600'
                  }`}
                >
                  <Box className="h-3 w-3" /> 3D Cage
                </button>
              </div>
              <div className="font-mono text-[10px] text-slate-600">
                Slope X: {fmt(slopedResult.slopeAngleXDeg, 1)}° · Slope Z: {fmt(slopedResult.slopeAngleZDeg, 1)}°
              </div>
            </div>

            {sfView === '3d' ? (
              <div className="flex-1">
                <FoundationViewport3D
                  scene={padScene3D}
                  height={460}
                  defaultShowRebar={true}
                  title={`3D Sloped Footing (${fmt(slopedResult.savingsPct, 1)}% Concrete Saved)`}
                />
              </div>
            ) : (
              <div className="flex flex-1 items-center justify-center">
                <svg
                  ref={sfSvgRef}
                  viewBox={`0 0 ${sfPlan.W} ${sfPlan.H}`}
                  className="h-auto w-full max-w-[780px] rounded border border-[#D1D1D1] bg-[#FAFAFA]"
                >
                  {/* Divider */}
                  <line x1="365" y1="20" x2="365" y2="410" stroke="#E2E8F0" strokeWidth="1" strokeDasharray="4 4" />
                  <text x="185" y="24" textAnchor="middle" fontSize="11" fontWeight="700" fill="#004A99">
                    PLAN VIEW
                  </text>
                  <text x="520" y="24" textAnchor="middle" fontSize="11" fontWeight="700" fill="#004A99">
                    SECTION A-A (TRAPEZOIDAL)
                  </text>

                  {/* PLAN: PCC outer outline */}
                  <rect
                    x={sfPlan.pcx - ((slopedResult.L_m + 0.3) * sfPlan.scP) / 2}
                    y={sfPlan.pcy - ((slopedResult.B_m + 0.3) * sfPlan.scP) / 2}
                    width={(slopedResult.L_m + 0.3) * sfPlan.scP}
                    height={(slopedResult.B_m + 0.3) * sfPlan.scP}
                    fill="#F1F5F9"
                    stroke="#94A3B8"
                    strokeDasharray="4 3"
                  />
                  {/* PLAN: Footing outer */}
                  <rect
                    x={sfPlan.pcx - (slopedResult.L_m * sfPlan.scP) / 2}
                    y={sfPlan.pcy - (slopedResult.B_m * sfPlan.scP) / 2}
                    width={slopedResult.L_m * sfPlan.scP}
                    height={slopedResult.B_m * sfPlan.scP}
                    fill="#E2E8F0"
                    stroke="#0F172A"
                    strokeWidth="1.6"
                  />
                  {/* PLAN: Slope ridge lines from collar corners to footing corners */}
                  {(() => {
                    const fx0 = sfPlan.pcx - (slopedResult.L_m * sfPlan.scP) / 2;
                    const fx1 = sfPlan.pcx + (slopedResult.L_m * sfPlan.scP) / 2;
                    const fy0 = sfPlan.pcy - (slopedResult.B_m * sfPlan.scP) / 2;
                    const fy1 = sfPlan.pcy + (slopedResult.B_m * sfPlan.scP) / 2;
                    const tx0 = sfPlan.pcx - (slopedResult.topCollarL_m * sfPlan.scP) / 2;
                    const tx1 = sfPlan.pcx + (slopedResult.topCollarL_m * sfPlan.scP) / 2;
                    const ty0 = sfPlan.pcy - (slopedResult.topCollarB_m * sfPlan.scP) / 2;
                    const ty1 = sfPlan.pcy + (slopedResult.topCollarB_m * sfPlan.scP) / 2;
                    return (
                      <g>
                        <line x1={fx0} y1={fy0} x2={tx0} y2={ty0} stroke="#475569" strokeWidth="1" />
                        <line x1={fx1} y1={fy0} x2={tx1} y2={ty0} stroke="#475569" strokeWidth="1" />
                        <line x1={fx1} y1={fy1} x2={tx1} y2={ty1} stroke="#475569" strokeWidth="1" />
                        <line x1={fx0} y1={fy1} x2={tx0} y2={ty1} stroke="#475569" strokeWidth="1" />
                        <rect
                          x={tx0}
                          y={ty0}
                          width={tx1 - tx0}
                          height={ty1 - ty0}
                          fill="#CBD5E1"
                          stroke="#334155"
                          strokeWidth="1.2"
                        />
                        {/* Column */}
                        <rect
                          x={sfPlan.pcx - (sfPlan.colBm * sfPlan.scP) / 2}
                          y={sfPlan.pcy - (sfPlan.colHm * sfPlan.scP) / 2}
                          width={sfPlan.colBm * sfPlan.scP}
                          height={sfPlan.colHm * sfPlan.scP}
                          fill="#94A3B8"
                          stroke="#0F172A"
                          strokeWidth="1.5"
                        />
                      </g>
                    );
                  })()}
                  {/* PLAN: Dimensions & rebar labels */}
                  <text
                    x={sfPlan.pcx}
                    y={sfPlan.pcy + (slopedResult.B_m * sfPlan.scP) / 2 + 24}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="600"
                    fill="#1E293B"
                  >
                    L = {fmt(slopedResult.L_m, 2)} m · X: {fmtBar(slopedResult.flexureX.bars)}
                  </text>
                  <text
                    x={sfPlan.pcx - (slopedResult.L_m * sfPlan.scP) / 2 - 18}
                    y={sfPlan.pcy}
                    textAnchor="middle"
                    fontSize="10"
                    fontWeight="600"
                    fill="#1E293B"
                    transform={`rotate(-90 ${sfPlan.pcx - (slopedResult.L_m * sfPlan.scP) / 2 - 18} ${sfPlan.pcy})`}
                  >
                    B = {fmt(slopedResult.B_m, 2)} m · Z: {fmtBar(slopedResult.flexureZ.bars)}
                  </text>

                  {/* SECTION A-A */}
                  {(() => {
                    const L = slopedResult.L_m;
                    const Dtot = slopedResult.totalDepthUsed_mm / 1000;
                    const Dedg = slopedResult.edgeDepthUsed_mm / 1000;
                    const cTop = slopedResult.topCollarL_m;
                    const sc = sfPlan.scS;
                    const cx = sfPlan.scx;
                    const by = sfPlan.baseLineY;
                    const x0 = cx - (L * sc) / 2;
                    const x1 = cx + (L * sc) / 2;
                    const tx0 = cx - (cTop * sc) / 2;
                    const tx1 = cx + (cTop * sc) / 2;
                    const yE = by - Dedg * sc;
                    const yT = by - Dtot * sc;
                    const cx0 = cx - (sfPlan.colBm * sc) / 2;
                    const cx1 = cx + (sfPlan.colBm * sc) / 2;
                    const dCritX = cx1 + (slopedResult.oneWayShearX.xCritFromFace_mm / 1000) * sc;
                    const dPunchX = cx1 + (slopedResult.dPunch_mm / 2000) * sc;
                    return (
                      <g>
                        {/* M10 PCC */}
                        <rect
                          x={x0 - 0.15 * sc}
                          y={by}
                          width={(L + 0.3) * sc}
                          height={0.1 * sc}
                          fill="#CBD5E1"
                          stroke="#64748B"
                        />
                        <text x={x0 - 0.15 * sc} y={by + 0.1 * sc + 12} fontSize="8.5" fill="#475569">
                          M10 PCC (100 mm)
                        </text>
                        {/* Sloped frustum polygon */}
                        <polygon
                          points={`${x0},${by} ${x1},${by} ${x1},${yE} ${tx1},${yT} ${tx0},${yT} ${x0},${yE}`}
                          fill="#E2E8F0"
                          stroke="#0F172A"
                          strokeWidth="1.6"
                        />
                        {/* Column stub */}
                        <rect x={cx0} y={yT - 72} width={cx1 - cx0} height={72} fill="#CBD5E1" stroke="#0F172A" strokeWidth="1.4" />
                        {/* Bottom rebar with 90-deg hooks */}
                        <polyline
                          points={`${x0 + 8},${yE + 4} ${x0 + 8},${by - 7} ${x1 - 8},${by - 7} ${x1 - 8},${yE + 4}`}
                          fill="none"
                          stroke="#DC2626"
                          strokeWidth="2.2"
                        />
                        {/* Dowel L-bars */}
                        <polyline
                          points={`${cx0 - 16},${by - 14} ${cx0 + 5},${by - 14} ${cx0 + 5},${yT - 55}`}
                          fill="none"
                          stroke="#004A99"
                          strokeWidth="1.8"
                        />
                        <polyline
                          points={`${cx1 + 16},${by - 14} ${cx1 - 5},${by - 14} ${cx1 - 5},${yT - 55}`}
                          fill="none"
                          stroke="#004A99"
                          strokeWidth="1.8"
                        />
                        {/* Critical shear planes */}
                        {dPunchX < x1 ? (
                          <line x1={dPunchX} y1={yT - 12} x2={dPunchX} y2={by + 4} stroke="#7C3AED" strokeWidth="1.1" strokeDasharray="3 2" />
                        ) : null}
                        {dCritX < x1 ? (
                          <line x1={dCritX} y1={yT - 12} x2={dCritX} y2={by + 4} stroke="#D97706" strokeWidth="1.1" strokeDasharray="4 2" />
                        ) : null}
                        {/* Depth callouts */}
                        <text x={x0 - 8} y={0.5 * (by + yE) + 3} textAnchor="end" fontSize="9" fontWeight="600" fill="#1E293B">
                          {fmtInt(slopedResult.edgeDepthUsed_mm)}
                        </text>
                        <text x={x1 + 8} y={0.5 * (by + yT) + 3} textAnchor="start" fontSize="9" fontWeight="700" fill="#004A99">
                          D={fmtInt(slopedResult.totalDepthUsed_mm)}
                        </text>
                        <text x={cx} y={by + 38} textAnchor="middle" fontSize="9.5" fill="#475569">
                          Dashed: violet = d/2 punching · amber = 1.0d one-way shear
                        </text>
                        <text x={cx} y={by + 54} textAnchor="middle" fontSize="9.5" fontWeight="600" fill="#059669">
                          Frustum {fmt(slopedResult.frustumVol_m3, 2)} m³ vs Flat {fmt(slopedResult.flatPadVol_m3, 2)} m³
                        </text>
                      </g>
                    );
                  })()}
                </svg>
              </div>
            )}
          </div>

          {/* Right: Sloped Results */}
          <div className="flex flex-col gap-2.5 overflow-y-auto rounded border border-[#D1D1D1] bg-white p-2.5 xl:max-h-[calc(100dvh-160px)]">
            {/* Concrete Savings Card */}
            <div className="rounded border border-emerald-200 bg-emerald-50/70 p-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800">
                  Concrete Savings vs Flat Pad
                </span>
                <span className="font-mono text-sm font-extrabold text-emerald-700">
                  {fmt(slopedResult.savingsPct, 1)}%
                </span>
              </div>
              <div className="mt-1.5 space-y-1 font-mono text-[9.5px] text-slate-700">
                <div className="flex items-center gap-2">
                  <span className="w-12">Sloped</span>
                  <div className="h-2 flex-1 rounded bg-emerald-200">
                    <div
                      className="h-full rounded bg-emerald-600"
                      style={{
                        width: `${clamp((slopedResult.frustumVol_m3 / Math.max(0.01, slopedResult.flatPadVol_m3)) * 100, 0, 100)}%`,
                      }}
                    />
                  </div>
                  <span className="w-14 text-right font-bold">{fmt(slopedResult.frustumVol_m3, 2)} m³</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-12">Flat</span>
                  <div className="h-2 flex-1 rounded bg-slate-300" />
                  <span className="w-14 text-right">{fmt(slopedResult.flatPadVol_m3, 2)} m³</span>
                </div>
              </div>
            </div>

            {/* Key KPIs */}
            <div>
              <SectionHeading icon={ShieldCheck} title="Design Summary (IS 456)" />
              <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">qMax / SBC</div>
                  <div className="font-bold text-slate-800">
                    {fmt(slopedResult.soilPressureSls.qMax, 1)} / {fmt(slopedResult.bearingCapacity.qAllowableUsed + slopedResult.bearingCapacity.overburdenQ_kPa, 0)} kPa
                  </div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Settlement</div>
                  <div className="font-bold text-slate-800">
                    {fmt(slopedResult.settlement.totalSettlement_mm, 1)} / {fmt(slopedResult.settlement.permissible_mm, 0)} mm
                  </div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Steel X-dir</div>
                  <div className="font-bold text-[#004A99]">{fmtBar(slopedResult.flexureX.bars)}</div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Steel Z-dir</div>
                  <div className="font-bold text-[#004A99]">{fmtBar(slopedResult.flexureZ.bars)}</div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Punching d={fmtInt(slopedResult.dPunch_mm)}</div>
                  <div className={`font-bold ${getRatioTone(slopedResult.punchingCheck.ratio).text}`}>
                    {fmt(slopedResult.punchingCheck.ratio, 2)} ({slopedResult.punchingCheck.status})
                  </div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Crack w_x / w_z</div>
                  <div className="font-bold text-slate-800">
                    {fmt(slopedResult.crackWidthX_mm, 2)} / {fmt(slopedResult.crackWidthZ_mm, 2)} mm
                  </div>
                </div>
              </div>
              <div className="mt-1 text-[9px] text-slate-500">
                Central band (Cl. 34.3.1): {slopedResult.flexureZ.centralBandBars} of {slopedResult.flexureZ.totalBars} Z-bars ({fmt(slopedResult.flexureZ.centralBandFraction * 100, 0)}%).
              </div>
            </div>

            <div>
              <SectionHeading icon={CheckCircle2} title="IS Code Checks" />
              <CheckListCompact checks={slopedResult.checks} />
            </div>

            <div>
              <SectionHeading icon={FileSpreadsheet} title="IS 2502 Bar Bending Schedule" />
              <BbsMiniTable rows={slopedResult.bbsRows} />
            </div>
          </div>
        </div>
      ) : (
        /* Mode B: Cantilever Retaining Wall */
        <div className="grid min-h-0 flex-1 grid-cols-1 gap-2 xl:grid-cols-[280px_minmax(0,1fr)_315px]">
          {/* Left: Retaining Wall Inputs */}
          <div className="flex flex-col gap-2.5 overflow-y-auto rounded border border-[#D1D1D1] bg-white p-2.5 xl:max-h-[calc(100dvh-160px)]">
            <div>
              <SectionHeading icon={Mountain} title="Wall & Base Geometry" />
              <div className="grid grid-cols-2 gap-1.5">
                <NumInput label="Stem H" unit="m" value={rwStemH} min={1.0} max={12} step={0.2} onChange={markManual(setRwStemH)} />
                <NumInput label="Wall Run" unit="m" value={rwLen} min={1} max={100} step={1} onChange={markManual(setRwLen)} />
                <NumInput label="Stem Top" unit="mm" value={rwStemTop} min={150} step={25} onChange={markManual(setRwStemTop)} />
                <NumInput label="Stem Bot" unit="mm" value={rwStemBot} min={200} step={25} onChange={markManual(setRwStemBot)} />
                <NumInput label="Base Width" unit="m" value={rwBaseW} min={1.0} step={0.1} onChange={markManual(setRwBaseW)} />
                <NumInput label="Toe Proj" unit="m" value={rwToe} min={0} max={rwBaseW} step={0.1} onChange={markManual(setRwToe)} />
                <NumInput label="Base Thk" unit="mm" value={rwBaseThk} min={200} step={25} onChange={markManual(setRwBaseThk)} />
                <NumInput label="Key Depth" unit="mm" value={rwKeyDepth} min={0} step={50} onChange={markManual(setRwKeyDepth)} />
                <NumInput label="Key Thk" unit="mm" value={rwKeyThk} min={200} step={25} onChange={markManual(setRwKeyThk)} />
                <div className="flex flex-col justify-end pb-1">
                  <div className="rounded bg-[#F3F3F3] px-1.5 py-1 font-mono text-[10px] text-slate-600">
                    Heel: <span className="font-bold">{fmt(rwResult.geometry.heelProj_m, 2)} m</span>
                  </div>
                </div>
              </div>
            </div>

            <div>
              <SectionHeading icon={Layers} title="Backfill & Hydraulic" />
              <div className="grid grid-cols-2 gap-1.5">
                <NumInput label="γ backfill" unit="kN/m³" value={rwGamma} min={12} max={24} step={0.5} onChange={markManual(setRwGamma)} />
                <NumInput label="φ backfill" unit="°" value={rwPhi} min={10} max={45} step={1} onChange={markManual(setRwPhi)} />
                <NumInput label="Cohesion c" unit="kPa" value={rwCoh} min={0} step={2} onChange={markManual(setRwCoh)} />
                <NumInput label="Slope β" unit="°" value={rwSlope} min={0} max={30} step={1} onChange={markManual(setRwSlope)} />
                <NumInput label="Surcharge q" unit="kPa" value={rwSurch} min={0} step={2} onChange={markManual(setRwSurch)} />
                <NumInput label="GWT / base" unit="m" value={rwGwt} min={0} max={rwStemH + rwBaseThk / 1000} step={0.2} onChange={markManual(setRwGwt)} />
                <NumInput label="Wall δ" unit="°" value={rwWallDelta} min={0} max={25} step={1} onChange={markManual(setRwWallDelta)} />
                <label className="flex cursor-pointer items-center gap-1 pt-4 text-[10px] text-slate-700">
                  <input
                    type="checkbox"
                    checked={rwPassiveFront}
                    onChange={(e) => { setRwPassiveFront(e.target.checked); setIsManualEdit(true); setHasSyncedOnce(true); }}
                    className="accent-[#004A99]"
                  />
                  Front passive
                </label>
              </div>
            </div>

            <div>
              <SectionHeading icon={Activity} title="Seismic (IS 1893 Pt 3 M-O)" />
              <div className="grid grid-cols-2 gap-1.5">
                <NumInput label="αh (kh)" value={rwKh} min={0} max={0.4} step={0.02} onChange={markManual(setRwKh)} />
                <NumInput label="αv (kv)" value={rwKv} min={0} max={0.25} step={0.01} onChange={markManual(setRwKv)} />
              </div>
            </div>

            {onSoilChange ? (
              <div>
                <SectionHeading icon={SlidersHorizontal} title="Foundation Soil" />
                <div className="grid grid-cols-3 gap-1.5">
                  <NumInput label="c" unit="kPa" value={soil.c_kPa} min={0} step={2} onChange={(v) => updateSoilField('c_kPa', v)} />
                  <NumInput label="φ" unit="°" value={soil.phiDeg} min={0} max={45} step={1} onChange={(v) => updateSoilField('phiDeg', v)} />
                  <NumInput label="γ" unit="kN/m³" value={soil.gamma_kNm3} min={12} max={24} step={0.5} onChange={(v) => updateSoilField('gamma_kNm3', v)} />
                </div>
              </div>
            ) : null}
          </div>

          {/* Center: Live Scaled Retaining Wall Cross-Section SVG */}
          <div className="flex min-h-[480px] flex-col rounded border border-[#D1D1D1] bg-white p-2.5">
            <div className="mb-2 flex items-center justify-between border-b border-[#E5E7EB] pb-1.5 text-[10px]">
              <span className="font-bold uppercase tracking-wider text-[#004A99]">
                Scaled Cross-Section · Earth Pressure &amp; Bearing Diagram
              </span>
              <span className="font-mono text-slate-600">
                H&apos;={fmt(rwResult.geometry.H_prime_m, 2)} m · Pa={fmt(rwResult.earthPressure.PaStatic_kNpm, 1)} kN/m
              </span>
            </div>

            <div className="flex flex-1 flex-col items-center justify-center">
              <svg
                ref={rwSvgRef}
                viewBox={`0 0 ${rwSvg.W} ${rwSvg.H}`}
                className="h-auto w-full max-w-[780px] rounded border border-[#D1D1D1] bg-[#FAFAFA]"
              >
                <defs>
                  <pattern id="rw-soil-hatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
                    <line x1="0" y1="0" x2="0" y2="10" stroke="#D6C4A8" strokeWidth="1.4" />
                  </pattern>
                </defs>

                {/* Foundation Soil Layer */}
                <rect
                  x={0}
                  y={rwSvg.sy(0)}
                  width={rwSvg.W}
                  height={rwSvg.H - rwSvg.sy(0)}
                  fill="#F4EFE6"
                />
                <line x1={0} x2={rwSvg.W} y1={rwSvg.sy(0)} y2={rwSvg.sy(0)} stroke="#78716C" strokeWidth="1" />

                {/* Backfill soil wedge behind stem */}
                <polygon
                  points={`${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM)},${rwSvg.sy(rwSvg.g.H_total_m)} ${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM)},${rwSvg.sy(rwSvg.baseThickM)} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${rwSvg.sy(rwSvg.baseThickM)} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${rwSvg.sy(rwSvg.g.H_prime_m)}`}
                  fill="url(#rw-soil-hatch)"
                  stroke="#B49B78"
                  strokeWidth="0.9"
                />
                <polygon
                  points={`${rwSvg.sx(rwSvg.g.baseWidth_m)},${rwSvg.sy(rwSvg.baseThickM)} ${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(rwSvg.baseThickM)} ${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(rwSvg.g.H_prime_m)} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${rwSvg.sy(rwSvg.g.H_prime_m)}`}
                  fill="#F7F1E5"
                  opacity="0.65"
                />

                {/* Surcharge arrows */}
                {rwSurch > 0 ? (
                  <g>
                    {[0.15, 0.45, 0.75, 1.0].map((frac, idx) => {
                      const x = rwSvg.g.toeProj_m + rwSvg.stemBotM + frac * rwSvg.g.heelProj_m;
                      const yTop = rwSvg.g.H_total_m + frac * rwSvg.hRise;
                      return (
                        <g key={idx}>
                          <line x1={rwSvg.sx(x)} y1={rwSvg.sy(yTop + 0.42)} x2={rwSvg.sx(x)} y2={rwSvg.sy(yTop + 0.04)} stroke="#4F46E5" strokeWidth="1.2" />
                          <polygon
                            points={`${rwSvg.sx(x)},${rwSvg.sy(yTop)} ${rwSvg.sx(x) - 3},${rwSvg.sy(yTop + 0.12)} ${rwSvg.sx(x) + 3},${rwSvg.sy(yTop + 0.12)}`}
                            fill="#4F46E5"
                          />
                        </g>
                      );
                    })}
                    <text
                      x={rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM + rwSvg.g.heelProj_m * 0.55)}
                      y={rwSvg.sy(rwSvg.g.H_prime_m + 0.48)}
                      textAnchor="middle"
                      fontSize="9"
                      fontWeight="700"
                      fill="#4F46E5"
                    >
                      q = {fmt(rwSurch, 0)} kPa
                    </text>
                  </g>
                ) : null}

                {/* GWT line */}
                {rwGwt > 0 ? (
                  <g>
                    <line
                      x1={rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM - (rwSvg.stemBotM - rwSvg.stemTopM) * clamp((rwGwt - rwSvg.baseThickM) / Math.max(0.1, rwSvg.g.stemHeight_m), 0, 1))}
                      x2={rwSvg.sx(rwSvg.xDiag)}
                      y1={rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m))}
                      y2={rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m))}
                      stroke="#0284C7"
                      strokeWidth="1.6"
                      strokeDasharray="6 3"
                    />
                    <polygon
                      points={`${rwSvg.sx(rwSvg.g.baseWidth_m - 0.15)},${rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m))} ${rwSvg.sx(rwSvg.g.baseWidth_m - 0.15) - 5},${rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m)) - 7} ${rwSvg.sx(rwSvg.g.baseWidth_m - 0.15) + 5},${rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m)) - 7}`}
                      fill="#0284C7"
                    />
                    <text
                      x={rwSvg.sx(rwSvg.g.baseWidth_m + 0.05)}
                      y={rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m)) - 5}
                      fontSize="8.5"
                      fontWeight="700"
                      fill="#0284C7"
                    >
                      GWT {fmt(rwGwt, 1)}m
                    </text>
                  </g>
                ) : null}

                {/* Concrete Retaining Wall Profile */}
                <polygon
                  points={[
                    `${rwSvg.sx(0)},${rwSvg.sy(0)}`,
                    `${rwSvg.sx(rwSvg.g.baseWidth_m)},${rwSvg.sy(0)}`,
                    `${rwSvg.sx(rwSvg.g.baseWidth_m)},${rwSvg.sy(rwSvg.baseThickM)}`,
                    `${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM)},${rwSvg.sy(rwSvg.baseThickM)}`,
                    `${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM)},${rwSvg.sy(rwSvg.g.H_total_m)}`,
                    `${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM - rwSvg.stemTopM)},${rwSvg.sy(rwSvg.g.H_total_m)}`,
                    `${rwSvg.sx(rwSvg.g.toeProj_m)},${rwSvg.sy(rwSvg.baseThickM)}`,
                    `${rwSvg.sx(0)},${rwSvg.sy(rwSvg.baseThickM)}`,
                  ].join(' ')}
                  fill="#CBD5E1"
                  stroke="#0F172A"
                  strokeWidth="1.8"
                />

                {/* Shear Key */}
                {rwSvg.keyDepthM > 0 ? (
                  <rect
                    x={rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM / 2 - rwSvg.keyThkM / 2)}
                    y={rwSvg.sy(0)}
                    width={rwSvg.keyThkM * rwSvg.sc}
                    height={rwSvg.keyDepthM * rwSvg.sc}
                    fill="#CBD5E1"
                    stroke="#0F172A"
                    strokeWidth="1.8"
                  />
                ) : null}

                {/* Subtle rebar lines inside concrete */}
                <polyline
                  points={`${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM - 0.06)},${rwSvg.sy(rwSvg.g.H_total_m - 0.08)} ${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM - 0.06)},${rwSvg.sy(0.08)} ${rwSvg.sx(rwSvg.g.baseWidth_m - 0.12)},${rwSvg.sy(0.08)}`}
                  fill="none"
                  stroke="#DC2626"
                  strokeWidth="1.6"
                />
                <line
                  x1={rwSvg.sx(0.08)}
                  x2={rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM - 0.1)}
                  y1={rwSvg.sy(0.08)}
                  y2={rwSvg.sy(0.08)}
                  stroke="#DC2626"
                  strokeWidth="1.6"
                />
                <line
                  x1={rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM - 0.2)}
                  x2={rwSvg.sx(rwSvg.g.baseWidth_m - 0.08)}
                  y1={rwSvg.sy(rwSvg.baseThickM - 0.07)}
                  y2={rwSvg.sy(rwSvg.baseThickM - 0.07)}
                  stroke="#004A99"
                  strokeWidth="1.6"
                />

                {/* Passive Resistance Arrow on Shear Key */}
                {rwSvg.keyDepthM > 0 && rwSvg.ep.PpKeyFactored_kNpm > 0.1 ? (
                  <g>
                    <line
                      x1={rwSvg.sx(-0.55)}
                      x2={rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM / 2 - rwSvg.keyThkM / 2 - 0.03)}
                      y1={rwSvg.sy(-rwSvg.keyDepthM * 0.5)}
                      y2={rwSvg.sy(-rwSvg.keyDepthM * 0.5)}
                      stroke="#059669"
                      strokeWidth="1.8"
                    />
                    <polygon
                      points={`${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM / 2 - rwSvg.keyThkM / 2 - 0.02)},${rwSvg.sy(-rwSvg.keyDepthM * 0.5)} ${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM / 2 - rwSvg.keyThkM / 2 - 0.16)},${rwSvg.sy(-rwSvg.keyDepthM * 0.5) - 4} ${rwSvg.sx(rwSvg.g.toeProj_m + rwSvg.stemBotM / 2 - rwSvg.keyThkM / 2 - 0.16)},${rwSvg.sy(-rwSvg.keyDepthM * 0.5) + 4}`}
                      fill="#059669"
                    />
                    <text
                      x={rwSvg.sx(-0.55)}
                      y={rwSvg.sy(-rwSvg.keyDepthM * 0.5) - 6}
                      fontSize="8.5"
                      fontWeight="700"
                      fill="#059669"
                    >
                      Pp={fmt(rwSvg.ep.PpKeyFactored_kNpm, 0)}
                    </text>
                  </g>
                ) : null}

                {/* Earth Pressure Diagrams at Virtual Plane xDiag */}
                <line
                  x1={rwSvg.sx(rwSvg.xDiag)}
                  x2={rwSvg.sx(rwSvg.xDiag)}
                  y1={rwSvg.sy(0)}
                  y2={rwSvg.sy(rwSvg.g.H_prime_m)}
                  stroke="#334155"
                  strokeWidth="1.2"
                />

                {/* Static Active Triangle */}
                <polygon
                  points={`${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(rwSvg.g.H_prime_m)} ${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(0)} ${rwSvg.sx(rwSvg.xDiag + rwSvg.pSoilBase * rwSvg.pScale)},${rwSvg.sy(0)}`}
                  fill="rgba(0,74,153,0.22)"
                  stroke="#004A99"
                  strokeWidth="1.3"
                />
                {/* Surcharge Rectangle */}
                {rwSvg.pSurch > 0.1 ? (
                  <rect
                    x={rwSvg.sx(rwSvg.xDiag)}
                    y={rwSvg.sy(rwSvg.g.H_prime_m)}
                    width={rwSvg.pSurch * rwSvg.pScale}
                    height={rwSvg.g.H_prime_m * rwSvg.sc}
                    fill="rgba(79,70,229,0.12)"
                    stroke="#4F46E5"
                    strokeWidth="1"
                    strokeDasharray="3 2"
                  />
                ) : null}
                {/* Hydrostatic Water Triangle */}
                {rwSvg.pWaterBase > 0.1 ? (
                  <polygon
                    points={`${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(Math.min(rwGwt, rwSvg.g.H_total_m))} ${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(0)} ${rwSvg.sx(rwSvg.xDiag + rwSvg.pWaterBase * rwSvg.pScale)},${rwSvg.sy(0)}`}
                    fill="rgba(2,132,199,0.25)"
                    stroke="#0284C7"
                    strokeWidth="1.3"
                  />
                ) : null}
                {/* Mononobe-Okabe Dynamic Seismic Inverted Triangle */}
                {rwSvg.pDynPeak > 0.1 ? (
                  <polygon
                    points={`${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(0)} ${rwSvg.sx(rwSvg.xDiag)},${rwSvg.sy(rwSvg.g.H_prime_m)} ${rwSvg.sx(rwSvg.xDiag + rwSvg.pDynPeak * rwSvg.pScale)},${rwSvg.sy(rwSvg.g.H_prime_m)}`}
                    fill="rgba(220,38,38,0.16)"
                    stroke="#DC2626"
                    strokeWidth="1.4"
                    strokeDasharray="5 2"
                  />
                ) : null}

                {/* Pressure labels */}
                <text x={rwSvg.sx(rwSvg.xDiag) + 4} y={rwSvg.sy(rwSvg.g.H_prime_m) - 8} fontSize="9" fontWeight="700" fill="#004A99">
                  Earth Pressure (kPa)
                </text>
                <text x={rwSvg.sx(rwSvg.xDiag + rwSvg.pSoilBase * rwSvg.pScale) + 3} y={rwSvg.sy(0) - 4} fontSize="8.5" fontWeight="600" fill="#004A99">
                  Pa={fmt(rwSvg.ep.PaStatic_kNpm, 0)}
                </text>
                {rwSvg.pDynPeak > 0.1 ? (
                  <text
                    x={rwSvg.sx(rwSvg.xDiag + rwSvg.pDynPeak * rwSvg.pScale) + 3}
                    y={rwSvg.sy(rwSvg.g.H_prime_m) + 11}
                    fontSize="8.5"
                    fontWeight="700"
                    fill="#DC2626"
                  >
                    ΔPae={fmt(rwSvg.ep.PaDynamicSoil_kNpm, 0)}
                  </text>
                ) : null}

                {/* Bearing Pressure Trapezoid below Base */}
                {(() => {
                  const yBase = rwSvg.sy(0) + 2;
                  const qT = Math.max(0, rwSvg.st.qToe_kPa);
                  const qH = Math.max(0, rwSvg.st.qHeel_kPa);
                  const staticOk = rwSvg.st.qMax_kPa <= rwResult.stability.bearingCapacity.qAllowableUsed + rwResult.stability.bearingCapacity.overburdenQ_kPa;
                  const col = staticOk ? '#059669' : '#E11D48';
                  const yToe = yBase + qT * rwSvg.qSc * rwSvg.sc;
                  const yHeel = yBase + qH * rwSvg.qSc * rwSvg.sc;
                  const xContactEnd =
                    rwSvg.st.isPartialContact && rwSvg.st.eccentricity_m > rwSvg.g.baseWidth_m / 6 && rwSvg.st.xBar_m > 0
                      ? Math.min(rwSvg.g.baseWidth_m, Math.max(0.05, 3 * rwSvg.st.xBar_m))
                      : rwSvg.g.baseWidth_m;
                  const xContactStart =
                    rwSvg.st.isPartialContact && rwSvg.st.eccentricity_m < -rwSvg.g.baseWidth_m / 6 && rwSvg.st.xBar_m < rwSvg.g.baseWidth_m
                      ? Math.max(0, Math.min(rwSvg.g.baseWidth_m - 0.05, rwSvg.g.baseWidth_m - 3 * (rwSvg.g.baseWidth_m - rwSvg.st.xBar_m)))
                      : 0;
                  const polyPts =
                    rwSvg.st.isPartialContact && rwSvg.st.eccentricity_m > rwSvg.g.baseWidth_m / 6
                      ? `${rwSvg.sx(0)},${yBase} ${rwSvg.sx(xContactEnd)},${yBase} ${rwSvg.sx(0)},${yToe}`
                      : rwSvg.st.isPartialContact && rwSvg.st.eccentricity_m < -rwSvg.g.baseWidth_m / 6
                        ? `${rwSvg.sx(xContactStart)},${yBase} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${yBase} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${yHeel}`
                        : `${rwSvg.sx(0)},${yBase} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${yBase} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${yHeel} ${rwSvg.sx(0)},${yToe}`;
                  const seisPolyPts = rwSvg.seis
                    ? rwSvg.seis.isPartialContact && rwSvg.seis.eccentricity_m > rwSvg.g.baseWidth_m / 6 && rwSvg.seis.xBar_m > 0
                      ? `${rwSvg.sx(0)},${yBase + Math.max(0, rwSvg.seis.qToe_kPa) * rwSvg.qSc * rwSvg.sc} ${rwSvg.sx(Math.min(rwSvg.g.baseWidth_m, Math.max(0.05, 3 * rwSvg.seis.xBar_m)))},${yBase}`
                      : rwSvg.seis.isPartialContact && rwSvg.seis.eccentricity_m < -rwSvg.g.baseWidth_m / 6 && rwSvg.seis.xBar_m < rwSvg.g.baseWidth_m
                        ? `${rwSvg.sx(Math.max(0, rwSvg.g.baseWidth_m - 3 * (rwSvg.g.baseWidth_m - rwSvg.seis.xBar_m)))},${yBase} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${yBase + Math.max(0, rwSvg.seis.qHeel_kPa) * rwSvg.qSc * rwSvg.sc}`
                        : `${rwSvg.sx(0)},${yBase + Math.max(0, rwSvg.seis.qToe_kPa) * rwSvg.qSc * rwSvg.sc} ${rwSvg.sx(rwSvg.g.baseWidth_m)},${yBase + Math.max(0, rwSvg.seis.qHeel_kPa) * rwSvg.qSc * rwSvg.sc}`
                    : '';
                  return (
                    <g>
                      <polygon
                        points={polyPts}
                        fill={staticOk ? 'rgba(5,150,105,0.22)' : 'rgba(225,29,72,0.22)'}
                        stroke={col}
                        strokeWidth="1.4"
                      />
                      {rwSvg.seis ? (
                        <polyline
                          points={seisPolyPts}
                          fill="none"
                          stroke="#DC2626"
                          strokeWidth="1.4"
                          strokeDasharray="4 2"
                        />
                      ) : null}
                      {/* Middle-third kern marks */}
                      <line x1={rwSvg.sx(rwSvg.g.baseWidth_m / 3)} x2={rwSvg.sx(rwSvg.g.baseWidth_m / 3)} y1={yBase - 3} y2={yBase + 6} stroke="#0F172A" strokeWidth="1.3" />
                      <line x1={rwSvg.sx((2 * rwSvg.g.baseWidth_m) / 3)} x2={rwSvg.sx((2 * rwSvg.g.baseWidth_m) / 3)} y1={yBase - 3} y2={yBase + 6} stroke="#0F172A" strokeWidth="1.3" />
                      <text x={rwSvg.sx(0)} y={yToe + 12} fontSize="9" fontWeight="700" fill={col}>
                        qT={fmt(qT, 0)} kPa
                      </text>
                      <text x={rwSvg.sx(rwSvg.g.baseWidth_m)} y={Math.max(yBase + 12, yHeel + 12)} textAnchor="end" fontSize="9" fontWeight="700" fill={col}>
                        qH={fmt(qH, 0)} kPa
                      </text>
                    </g>
                  );
                })()}

                {/* Dimension callouts */}
                <text
                  x={rwSvg.sx(-0.35)}
                  y={rwSvg.sy(rwSvg.g.H_total_m / 2)}
                  textAnchor="middle"
                  fontSize="9.5"
                  fontWeight="700"
                  fill="#1E293B"
                  transform={`rotate(-90 ${rwSvg.sx(-0.35)} ${rwSvg.sy(rwSvg.g.H_total_m / 2)})`}
                >
                  H = {fmt(rwSvg.g.H_total_m, 2)} m
                </text>
                <rect
                  x={rwSvg.sx(rwSvg.g.baseWidth_m / 2) - 34}
                  y={rwSvg.sy(rwSvg.baseThickM / 2) - 6.5}
                  width="68"
                  height="13"
                  rx="2"
                  fill="rgba(255,255,255,0.88)"
                />
                <text x={rwSvg.sx(rwSvg.g.baseWidth_m / 2)} y={rwSvg.sy(rwSvg.baseThickM / 2) + 3} textAnchor="middle" fontSize="9" fontWeight="700" fill="#0F172A">
                  B = {fmt(rwSvg.g.baseWidth_m, 2)} m
                </text>
              </svg>

              <div className="mt-2 flex flex-wrap items-center justify-center gap-4 text-[9.5px] text-slate-600">
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-3 bg-[#004A99]/40 border border-[#004A99]" /> Static Active (Pa)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-3 bg-[#4F46E5]/30 border border-dashed border-[#4F46E5]" /> Surcharge (Pq)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-3 bg-[#0284C7]/40 border border-[#0284C7]" /> Water (Pw)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-3 bg-[#DC2626]/30 border border-dashed border-[#DC2626]" /> Mononobe-Okabe (ΔPae)
                </span>
                <span className="inline-flex items-center gap-1">
                  <span className="inline-block h-2 w-3 bg-emerald-600/30 border border-emerald-600" /> Bearing Trapezoid
                </span>
              </div>
            </div>
          </div>

          {/* Right: Retaining Wall Stability Gauges, Members, Checks & BBS */}
          <div className="flex flex-col gap-2.5 overflow-y-auto rounded border border-[#D1D1D1] bg-white p-2.5 xl:max-h-[calc(100dvh-160px)]">
            <div>
              <SectionHeading icon={ShieldCheck} title="Stability FOS Gauges" />
              <div className="grid grid-cols-2 gap-1.5">
                <FosGauge label="Static OT" value={rwResult.stability.static.fosOverturning} required={1.5} />
                <FosGauge label="Static Sliding" value={rwResult.stability.static.fosSliding} required={1.5} />
                {rwResult.stability.seismic ? (
                  <>
                    <FosGauge label="Seismic OT" value={rwResult.stability.seismic.fosOverturning} required={1.2} />
                    <FosGauge label="Seismic Sliding" value={rwResult.stability.seismic.fosSliding} required={1.2} />
                  </>
                ) : null}
              </div>
            </div>

            <div>
              <SectionHeading icon={Activity} title="Bearing & Middle-Third Kern" />
              <div className="grid grid-cols-2 gap-1 font-mono text-[10px]">
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Static qT / qH</div>
                  <div className="font-bold text-slate-800">
                    {fmt(rwResult.stability.static.qToe_kPa, 1)} / {fmt(rwResult.stability.static.qHeel_kPa, 1)} kPa
                  </div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">e vs B/6</div>
                  <div className={`font-bold ${Math.abs(rwResult.stability.static.eccentricity_m) <= rwResult.geometry.baseWidth_m / 6 ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {fmt(Math.abs(rwResult.stability.static.eccentricity_m), 2)} / {fmt(rwResult.geometry.baseWidth_m / 6, 2)} m
                  </div>
                </div>
                {rwResult.stability.seismic ? (
                  <div className="col-span-2 rounded border border-amber-200 bg-amber-50/70 px-1.5 py-1">
                    <span className="text-[9px] text-amber-800">Seismic qMax: </span>
                    <span className="font-bold text-amber-900">
                      {fmt(rwResult.stability.seismic.qMax_kPa, 1)} kPa
                    </span>{' '}
                    <span className="text-[9px] text-slate-600">
                      (Allow 1.25×SBC = {fmt(1.25 * rwResult.stability.bearingCapacity.qAllowableUsed + rwResult.stability.bearingCapacity.overburdenQ_kPa, 0)})
                    </span>
                  </div>
                ) : null}
              </div>
              {rwResult.stability.static.isPartialContact ? (
                <div className="mt-1 rounded border border-amber-200 bg-amber-50 px-1.5 py-0.5 text-[9px] font-medium text-amber-800">
                  Partial base contact detected (resultant outside middle-third kern).
                </div>
              ) : null}
            </div>

            <div>
              <SectionHeading icon={Layers} title="Member Reinforcement (IS 456)" />
              <div className="overflow-x-auto rounded border border-[#D1D1D1]">
                <table className="w-full border-collapse text-left text-[9.5px]">
                  <thead className="bg-[#F3F3F3] text-slate-600">
                    <tr>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1">Member</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Mu</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1 text-right">Vu</th>
                      <th className="border-b border-[#D1D1D1] px-1.5 py-1">Main Bars</th>
                    </tr>
                  </thead>
                  <tbody>
                    {memberList.map((m) => (
                      <tr key={m.label} className="border-b border-[#EFEFEF] last:border-b-0">
                        <td className="px-1.5 py-1 font-semibold text-slate-700">
                          {m.label}
                          <div className="text-[8px] font-normal text-slate-400">{m.face}</div>
                        </td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(m.d.Mu_kNmpm, 0)}</td>
                        <td className="px-1.5 py-1 text-right font-mono">{fmt(m.d.Vu_kNpm, 0)}</td>
                        <td className="px-1.5 py-1 font-mono font-bold text-[#004A99]">{fmtBar(m.d.bars)}</td>
                      </tr>
                    ))}
                    <tr className="bg-[#FAFAFA]">
                      <td className="px-1.5 py-1 font-semibold text-slate-700" colSpan={3}>
                        Distribution / Temp. Steel
                      </td>
                      <td className="px-1.5 py-1 font-mono font-bold text-slate-700">
                        {fmtBar(rwResult.design.distBars)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            <div>
              <SectionHeading icon={CheckCircle2} title="IS Code Checks" />
              <CheckListCompact checks={rwResult.checks} />
            </div>

            <div>
              <SectionHeading icon={FileSpreadsheet} title={`Quantities & BBS (${fmt(rwLen, 1)} m run)`} />
              <div className="mb-1.5 grid grid-cols-2 gap-1 font-mono text-[10px]">
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Concrete</div>
                  <div className="font-bold text-slate-800">
                    {fmt(rwResult.quantities.concreteVolPerM_m3, 2)} m³/m ({fmt(rwResult.quantities.totalConcreteVol_m3, 1)} m³)
                  </div>
                </div>
                <div className="rounded border border-[#E5E7EB] bg-[#FAFAFA] px-1.5 py-1">
                  <div className="text-[9px] text-slate-500">Rebar</div>
                  <div className="font-bold text-[#004A99]">
                    {fmt(rwResult.quantities.rebarWeightPerM_kg, 0)} kg/m ({fmt(rwResult.quantities.totalRebarWeight_kg, 0)} kg)
                  </div>
                </div>
              </div>
              <BbsMiniTable rows={rwResult.bbsRows} />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. IS 8009 (PART 1) TERZAGHI TIME-RATE CONSOLIDATION CARD
// ---------------------------------------------------------------------------

export function ConsolidationTimeCard({
  ultimateConsolidationMm,
  drainagePathH_m,
  defaultCv = 3.2,
}: ConsolidationTimeCardProps) {
  const [drainage, setDrainage] = useState<'Single' | 'Double'>('Double');
  const [cv, setCv] = useState<number>(Math.max(0.2, defaultCv));
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);

  const ultMm = Math.max(0, Number.isFinite(ultimateConsolidationMm) ? ultimateConsolidationMm : 0);
  const layerH = Math.max(0.2, Number.isFinite(drainagePathH_m) ? drainagePathH_m : 3.0);

  // First evaluate milestones to size curve horizon neatly
  const milestones: ConsolidationTimeResult = useMemo(
    () =>
      computeConsolidationTimeCurve({
        ultimateConsolidationMm: ultMm,
        drainagePathH_m: layerH,
        drainage,
        cv_m2PerYear: cv,
      }),
    [ultMm, layerH, drainage, cv]
  );

  const maxMonths = useMemo(() => {
    const raw = milestones.t95Months > 0 ? milestones.t95Months * 1.25 : 60;
    return clamp(Math.ceil(raw / 6) * 6, 12, 600);
  }, [milestones.t95Months]);

  const curve: ConsolidationTimeResult = useMemo(() => {
    const steps = 48;
    const monthsList = Array.from({ length: steps + 1 }, (_, i) => (maxMonths * i) / steps);
    return computeConsolidationTimeCurve({
      ultimateConsolidationMm: ultMm,
      drainagePathH_m: layerH,
      drainage,
      cv_m2PerYear: cv,
      monthsList,
    });
  }, [ultMm, layerH, drainage, cv, maxMonths]);

  const W = 460;
  const H = 190;
  const pL = 42;
  const pR = 46;
  const pT = 16;
  const pB = 30;
  const plotW = W - pL - pR;
  const plotH = H - pT - pB;

  const mx = (m: number) => pL + (clamp(m, 0, maxMonths) / Math.max(1e-6, maxMonths)) * plotW;
  const my = (uvPct: number) => pT + (1 - clamp(uvPct, 0, 100) / 100) * plotH;

  const linePath = curve.points
    .map((pt, i) => `${i === 0 ? 'M' : 'L'} ${mx(pt.months).toFixed(1)} ${my(pt.UvPct).toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${mx(maxMonths).toFixed(1)} ${my(0).toFixed(1)} L ${mx(0).toFixed(1)} ${my(0).toFixed(1)} Z`;

  const hoverPt = hoverIdx !== null ? curve.points[hoverIdx] ?? null : null;

  const handleMove = (e: React.MouseEvent<SVGSVGElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const sx = ((e.clientX - rect.left) / rect.width) * W;
    const frac = clamp((sx - pL) / plotW, 0, 1);
    const idx = Math.round(frac * (curve.points.length - 1));
    setHoverIdx(idx);
  };

  return (
    <div className="rounded border border-[#D1D1D1] bg-white p-2.5 text-slate-800">
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 border-b border-[#E5E7EB] pb-1.5">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#004A99]">
            <Activity className="h-3.5 w-3.5" />
            <span>IS 8009 (Pt 1) · Terzaghi Settlement vs Time</span>
          </div>
          <div className="font-mono text-[9.5px] text-slate-500">
            H = {fmt(layerH, 2)} m · H<sub>dr</sub> = {fmt(curve.drainagePathM, 2)} m · S<sub>c,ult</sub> = {fmt(ultMm, 1)} mm
          </div>
        </div>

        <div className="inline-flex rounded border border-[#D1D1D1] bg-[#F3F3F3] p-0.5 text-[10px]">
          {(['Single', 'Double'] as const).map((d) => (
            <button
              key={d}
              type="button"
              onClick={() => setDrainage(d)}
              className={`rounded px-2 py-0.5 font-semibold transition-colors ${
                drainage === d ? 'bg-white text-[#004A99] shadow-sm' : 'text-slate-600'
              }`}
            >
              {d}
            </button>
          ))}
        </div>
      </div>

      {/* c_v slider */}
      <div className="mb-2 flex items-center gap-2">
        <span className="shrink-0 text-[10px] font-semibold text-slate-600">
          c<sub>v</sub> (m²/yr):
        </span>
        <input
          type="range"
          min={0.2}
          max={25}
          step={0.1}
          value={cv}
          onChange={(e) => setCv(Number(e.target.value))}
          className="h-1.5 flex-1 cursor-pointer accent-[#004A99]"
        />
        <input
          type="number"
          min={0.1}
          max={100}
          step={0.1}
          value={cv}
          onChange={(e) => {
            const v = Number(e.target.value);
            if (Number.isFinite(v) && v > 0) setCv(v);
          }}
          className="w-16 rounded border border-[#D1D1D1] px-1.5 py-0.5 text-right font-mono text-[10px] focus:border-[#004A99] focus:outline-none"
        />
      </div>

      {/* Milestone pills */}
      <div className="mb-2 grid grid-cols-3 gap-1.5 font-mono text-[10px]">
        <div className="rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-center">
          <div className="text-[8.5px] font-semibold uppercase text-emerald-700">t50 (50%)</div>
          <div className="font-bold text-emerald-800">{fmtDurationMonths(milestones.t50Months)}</div>
        </div>
        <div className="rounded border border-amber-200 bg-amber-50 px-2 py-1 text-center">
          <div className="text-[8.5px] font-semibold uppercase text-amber-700">t90 (90%)</div>
          <div className="font-bold text-amber-800">{fmtDurationMonths(milestones.t90Months)}</div>
        </div>
        <div className="rounded border border-[#004A99]/25 bg-[#E8F0FE] px-2 py-1 text-center">
          <div className="text-[8.5px] font-semibold uppercase text-[#004A99]">t95 (95%)</div>
          <div className="font-bold text-[#004A99]">{fmtDurationMonths(milestones.t95Months)}</div>
        </div>
      </div>

      {/* Interactive U_v(t) SVG */}
      <div className="relative">
        <svg
          viewBox={`0 0 ${W} ${H}`}
          className="h-auto w-full rounded border border-[#D1D1D1] bg-[#FAFAFA]"
          onMouseMove={handleMove}
          onMouseLeave={() => setHoverIdx(null)}
        >
          {/* Horizontal grid lines */}
          {[0, 25, 50, 75, 100].map((pct) => (
            <g key={pct}>
              <line x1={pL} x2={pL + plotW} y1={my(pct)} y2={my(pct)} stroke="#E5E7EB" strokeWidth="1" />
              <text x={pL - 5} y={my(pct) + 3} textAnchor="end" fontSize="8.5" fill="#64748B" fontFamily="monospace">
                {pct}%
              </text>
              <text x={pL + plotW + 5} y={my(pct) + 3} textAnchor="start" fontSize="8.5" fill="#64748B" fontFamily="monospace">
                {fmt((ultMm * pct) / 100, 1)}
              </text>
            </g>
          ))}

          {/* X-axis ticks */}
          {[0, 0.25, 0.5, 0.75, 1.0].map((f) => {
            const m = maxMonths * f;
            return (
              <g key={f}>
                <line x1={mx(m)} x2={mx(m)} y1={pT} y2={pT + plotH} stroke="#F1F5F9" strokeWidth="1" />
                <text x={mx(m)} y={pT + plotH + 12} textAnchor="middle" fontSize="8.5" fill="#64748B" fontFamily="monospace">
                  {m >= 24 ? `${(m / 12).toFixed(1)}y` : `${Math.round(m)}m`}
                </text>
              </g>
            );
          })}

          {/* Shaded area & curve */}
          <path d={areaPath} fill="rgba(0,74,153,0.12)" />
          <path d={linePath} fill="none" stroke="#004A99" strokeWidth="2.2" />

          {/* Milestone markers */}
          {[
            { label: 't50', m: milestones.t50Months, u: 50, color: '#059669' },
            { label: 't90', m: milestones.t90Months, u: 90, color: '#D97706' },
            { label: 't95', m: milestones.t95Months, u: 95, color: '#004A99' },
          ].map((ms) =>
            ms.m > 0 && ms.m <= maxMonths ? (
              <g key={ms.label}>
                <line x1={mx(ms.m)} x2={mx(ms.m)} y1={my(ms.u)} y2={my(0)} stroke={ms.color} strokeWidth="1" strokeDasharray="3 2" />
                <line x1={pL} x2={mx(ms.m)} y1={my(ms.u)} y2={my(ms.u)} stroke={ms.color} strokeWidth="0.9" strokeDasharray="3 2" />
                <circle cx={mx(ms.m)} cy={my(ms.u)} r="3.5" fill={ms.color} stroke="#FFFFFF" strokeWidth="1.2" />
              </g>
            ) : null
          )}

          {/* Axis labels */}
          <text x={pL + plotW / 2} y={H - 4} textAnchor="middle" fontSize="8.5" fontWeight="600" fill="#475569">
            Time Elapsed ({maxMonths >= 24 ? 'years / months' : 'months'})
          </text>
          <text x={pL - 2} y={10} textAnchor="end" fontSize="8" fontWeight="700" fill="#004A99">
            Uv
          </text>
          <text x={pL + plotW + 4} y={10} textAnchor="start" fontSize="8" fontWeight="700" fill="#475569">
            mm
          </text>

          {/* Hover cursor */}
          {hoverPt ? (
            <g pointerEvents="none">
              <line x1={mx(hoverPt.months)} x2={mx(hoverPt.months)} y1={pT} y2={pT + plotH} stroke="#0F172A" strokeWidth="0.9" strokeDasharray="2 2" />
              <circle cx={mx(hoverPt.months)} cy={my(hoverPt.UvPct)} r="4" fill="#DC2626" stroke="#FFFFFF" strokeWidth="1.2" />
            </g>
          ) : null}
        </svg>

        {hoverPt ? (
          <div className="pointer-events-none absolute right-14 top-2 rounded border border-[#004A99]/30 bg-white/95 px-2 py-1 font-mono text-[9.5px] shadow">
            <div className="font-bold text-[#004A99]">t = {fmtDurationMonths(hoverPt.months)} ({fmt(hoverPt.months, 1)} mo)</div>
            <div className="text-slate-700">
              U<sub>v</sub>: {fmt(hoverPt.UvPct, 1)}% · s(t): {fmt(hoverPt.settlementMm, 2)} mm · T<sub>v</sub>: {fmt(hoverPt.Tv, 3)}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
