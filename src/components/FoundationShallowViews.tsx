import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Sparkles,
  RefreshCw,
  Plus,
  Trash2,
  Layers,
  Grid,
  Compass,
  Move,
  Ruler,
  Info,
  SlidersHorizontal,
  ArrowRightLeft,
  Box,
  FileText,
  Download,
  PackageCheck,
  Activity,
} from 'lucide-react';
import { FoundationViewport3D } from './FoundationViewport3D';
import {
  openPrintableFoundationReport,
  exportFoundationBbsCsv,
  type FoundationBbsRow,
  type FoundationBoqRow,
  type FoundationCheckRow,
} from '../lib/foundationReportExporter';
import { computeConsolidationTimeCurve } from '../lib/foundationAdvancedEngine';
import {
  type SoilProfileParams,
  type SoilClassification,
  type ShearFailureMode,
  type FootingShape,
  type ExposureCondition,
  type FoundationCheckItem,
  type BbsRow,
  type SectionProfilePoint,
  type PunchingShearResult,
  type BarSpacingSpec,
  type PadFootingInput,
  type CombinedColumnSpec,
  type CombinedFootingInput,
  type StrapFootingInput,
  type RaftColumnLoad,
  type ConsolidationLayer,
  computeIS6403BearingCapacity,
  computeIS8009Settlement,
  designIsolatedPadIS456,
  autoSizePadFootingIS456,
  designCombinedFootingIS456,
  optimizeCombinedFootingLayout,
  designStrapFootingIS456,
  optimizeStrapFootingIS456,
  solveRaftWinklerFEM,
  optimizeRaftFoundationIS456,
  buildRaftBbsRows,
} from '../lib/foundationStudioEngine';

// ---------------------------------------------------------------------------
// SHARED FORMATTING, COLORMAPS & CAD UI PRIMITIVES
// ---------------------------------------------------------------------------

const fmt = (n: number, d = 1): string => (Number.isFinite(n) ? n.toFixed(d) : '0');
const fmtInt = (n: number): string => (Number.isFinite(n) ? Math.round(n).toString() : '0');
const fmtBar = (b?: BarSpacingSpec): string =>
  b ? `T${b.diaMm} @ ${fmtInt(b.spacingMm)} c/c` : '—';

export interface FoundationTakeoffPayload {
  module: string;
  concreteVol_m3: number;
  excavationVol_m3: number;
  formworkArea_m2?: number;
  rebarWeightKg: number;
  pccVol_m3?: number;
  estimatedCostINR?: number;
  summary: string;
  boqRows?: FoundationBoqRow[];
  bbsRows?: FoundationBbsRow[];
  moduleKey?: string;
  foundationTypeLabel?: string;
  designStatus?: 'PASS' | 'FAIL';
  isManualEdit?: boolean;
  silent?: boolean;
  keyDimensions?: { label: string; value: string }[];
  checksSummary?: { label: string; demand: string; limit: string; status: 'PASS' | 'FAIL' | 'WARN' }[];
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

function getTodayDateStr(): string {
  return new Date().toISOString().slice(0, 10);
}

function unitRebarWtKgM(diaMm: number): number {
  return ((Math.PI * diaMm * diaMm) / 4 / 1e6) * 7850;
}

function mapBbsShapeCode(shape: BbsRow['shape']): string {
  switch (shape) {
    case 'L-Bar':
      return 'IS-2502: 11';
    case 'U-Bar':
      return 'IS-2502: 21';
    case 'Stirrup':
      return 'IS-2502: 51';
    case 'Dowel':
      return 'IS-2502: 24';
    default:
      return 'IS-2502: 00';
  }
}

function mapChecksToReport(checks: FoundationCheckItem[]): FoundationCheckRow[] {
  return checks.map((c) => {
    const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
    return {
      id: c.id,
      category: c.category,
      name: c.name,
      clause: c.clause,
      demand: `${fmt(c.demand, dec)} ${c.unit}`,
      capacity: `${fmt(c.capacity, dec)} ${c.unit}`,
      ratio: Number.isFinite(c.ratio) ? c.ratio : 0,
      status: c.status,
      note: c.note,
    };
  });
}

function mapBbsToReport(rows: BbsRow[], memberLabel: string): FoundationBbsRow[] {
  return rows.map((r) => {
    const cutLengthM = r.cuttingLengthMm / 1000;
    const unitWtKgM = unitRebarWtKgM(r.diaMm);
    return {
      mark: r.mark,
      member: `${memberLabel} — ${r.description}`,
      shapeCode: mapBbsShapeCode(r.shape),
      diaMm: r.diaMm,
      spacingOrCount: r.spacingMm ? `@${Math.round(r.spacingMm)} c/c (${r.count} nos)` : `${r.count} nos`,
      cutLengthM,
      totalCount: r.count,
      totalLengthM: r.totalLengthM,
      unitWtKgM,
      totalWeightKg: r.weightKg,
      formula: r.shape === 'Straight' ? 'L_cut' : r.shape === 'Stirrup' ? '2(b+d)+24Ø' : 'L_eff + hooks',
    };
  });
}

function concreteUnitRateINR(fck_MPa: number): number {
  if (fck_MPa >= 40) return 8400;
  if (fck_MPa >= 35) return 7900;
  if (fck_MPa >= 30) return 7400;
  if (fck_MPa >= 25) return 7000;
  return 6600;
}

function buildShallowBoqRows(params: {
  memberLabel: string;
  fck_MPa: number;
  fy_MPa: number;
  concreteVol_m3: number;
  excavationVol_m3: number;
  rebarWeightKg: number;
  formworkArea_m2?: number;
  pccVol_m3?: number;
}): FoundationBoqRow[] {
  const rows: FoundationBoqRow[] = [
    {
      item: 'Earthwork Excavation',
      spec: `${params.memberLabel} pit excavation incl. dressing`,
      quantity: Number(params.excavationVol_m3.toFixed(2)),
      unit: 'm³',
      rateINR: 320,
      amountINR: Math.round(params.excavationVol_m3 * 320),
    },
  ];
  if (params.pccVol_m3 && params.pccVol_m3 > 0) {
    rows.push({
      item: 'PCC Blinding (M10/M15)',
      spec: '100 mm levelling course beneath foundation',
      quantity: Number(params.pccVol_m3.toFixed(2)),
      unit: 'm³',
      rateINR: 5200,
      amountINR: Math.round(params.pccVol_m3 * 5200),
    });
  }
  const cRate = concreteUnitRateINR(params.fck_MPa);
  rows.push({
    item: `RCC Concrete (M${Math.round(params.fck_MPa)})`,
    spec: `${params.memberLabel} — IS 456:2000 design mix`,
    quantity: Number(params.concreteVol_m3.toFixed(2)),
    unit: 'm³',
    rateINR: cRate,
    amountINR: Math.round(params.concreteVol_m3 * cRate),
  });
  rows.push({
    item: `HYSD Reinforcement (Fe${Math.round(params.fy_MPa)})`,
    spec: 'Cut, bend & tie per IS 2502:1963 / SP 34',
    quantity: Number(params.rebarWeightKg.toFixed(1)),
    unit: 'kg',
    rateINR: 78,
    amountINR: Math.round(params.rebarWeightKg * 78),
  });
  if (params.formworkArea_m2 && params.formworkArea_m2 > 0) {
    rows.push({
      item: 'Shuttering / Formwork',
      spec: `${params.memberLabel} vertical side formwork`,
      quantity: Number(params.formworkArea_m2.toFixed(2)),
      unit: 'm²',
      rateINR: 480,
      amountINR: Math.round(params.formworkArea_m2 * 480),
    });
  }
  return rows;
}

function parseCoordFromOptionLabel(label: string): { x: number; z: number } | null {
  const m = label.match(/\(\s*([+-]?\d+(?:\.\d+)?)\s*m?\s*,\s*([+-]?\d+(?:\.\d+)?)\s*m\s*\)/);
  if (!m) return null;
  const x = parseFloat(m[1]);
  const z = parseFloat(m[2]);
  return Number.isFinite(x) && Number.isFinite(z) ? { x, z } : null;
}

/** Smooth blue -> cyan -> green -> yellow -> red contour ramp (t in [0, 1]) */
function sampleHeatColor(tRaw: number): string {
  const t = Math.max(0, Math.min(1, Number.isFinite(tRaw) ? tRaw : 0));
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

/** Diverging blue -> light-neutral -> red ramp for signed bending/twisting moments (t in [-1, 1]) */
function sampleDivergingColor(v: number, absMax: number): string {
  if (absMax <= 1e-6) return 'rgb(241,245,249)';
  const t = Math.max(-1, Math.min(1, v / absMax));
  if (t >= 0) {
    return `rgb(${Math.round(248 - 28 * t)},${Math.round(250 - 208 * t)},${Math.round(252 - 214 * t)})`;
  }
  const u = -t;
  return `rgb(${Math.round(248 - 219 * u)},${Math.round(250 - 172 * u)},${Math.round(252 - 36 * u)})`;
}

/** Bilinear sample over rectangular grid [iz][ix] */
function sampleGridBilinear(
  xs: number[],
  zs: number[],
  grid: number[][],
  x: number,
  z: number
): number {
  const nx = xs.length;
  const nz = zs.length;
  if (nx < 2 || nz < 2 || grid.length < nz) return 0;
  const fx = Math.max(0, Math.min(nx - 1 - 1e-9, ((x - xs[0]) / Math.max(1e-9, xs[nx - 1] - xs[0])) * (nx - 1)));
  const fz = Math.max(0, Math.min(nz - 1 - 1e-9, ((z - zs[0]) / Math.max(1e-9, zs[nz - 1] - zs[0])) * (nz - 1)));
  const ix = Math.floor(fx);
  const iz = Math.floor(fz);
  const tx = fx - ix;
  const tz = fz - iz;
  const v00 = grid[iz]?.[ix] ?? 0;
  const v10 = grid[iz]?.[ix + 1] ?? v00;
  const v01 = grid[iz + 1]?.[ix] ?? v00;
  const v11 = grid[iz + 1]?.[ix + 1] ?? v00;
  return (1 - tx) * (1 - tz) * v00 + tx * (1 - tz) * v10 + (1 - tx) * tz * v01 + tx * tz * v11;
}

/** Compute active critical punching rectangle clipped to slab [-L/2..L/2] x [-B/2..B/2] */
function getPunchingClip(
  colX: number,
  colZ: number,
  colB_mm: number,
  colH_mm: number,
  dAvg_mm: number,
  slabL_m: number,
  slabB_m: number
) {
  const halfL = slabL_m / 2;
  const halfB = slabB_m / 2;
  const cB = colB_mm / 1000;
  const cH = colH_mm / 1000;
  const d = dAvg_mm / 1000;
  const iXMin = colX - cB / 2 - d / 2;
  const iXMax = colX + cB / 2 + d / 2;
  const iZMin = colZ - cH / 2 - d / 2;
  const iZMax = colZ + cH / 2 + d / 2;
  const openLeft = iXMin <= -halfL + 1e-4;
  const openRight = iXMax >= halfL - 1e-4;
  const openBottom = iZMin <= -halfB + 1e-4;
  const openTop = iZMax >= halfB - 1e-4;
  return {
    xMin: openLeft ? -halfL : iXMin,
    xMax: openRight ? halfL : iXMax,
    zMin: openBottom ? -halfB : iZMin,
    zMax: openTop ? halfB : iZMax,
    openLeft,
    openRight,
    openBottom,
    openTop,
  };
}

function StatusBadge({ status, label }: { status: 'PASS' | 'FAIL' | 'WARN'; label?: string }) {
  const text = label ?? status;
  if (status === 'PASS') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 text-[10px] font-bold leading-none whitespace-nowrap">
        <CheckCircle2 className="w-2.5 h-2.5" />
        {text}
      </span>
    );
  }
  if (status === 'WARN') {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 border border-amber-200 text-amber-700 text-[10px] font-bold leading-none whitespace-nowrap">
        <AlertTriangle className="w-2.5 h-2.5" />
        {text}
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-50 border border-rose-200 text-rose-700 text-[10px] font-bold leading-none whitespace-nowrap">
      <XCircle className="w-2.5 h-2.5" />
      {text}
    </span>
  );
}

function SectionCard({
  title,
  icon,
  right,
  children,
  className = '',
  bodyClassName = 'p-2.5',
}: {
  title: string;
  icon?: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  bodyClassName?: string;
}) {
  return (
    <div className={`bg-white border border-[#D1D1D1] rounded shadow-[0_1px_1px_rgba(0,0,0,0.03)] overflow-hidden ${className}`}>
      <div className="flex items-center justify-between gap-2 px-2.5 py-1.5 bg-[#F9F9F9] border-b border-[#E5E5E5]">
        <div className="flex items-center gap-1.5 min-w-0">
          {icon && <span className="text-[#004A99] shrink-0">{icon}</span>}
          <h4 className="text-[10.5px] font-bold uppercase tracking-wider text-slate-700 truncate">{title}</h4>
        </div>
        {right && <div className="shrink-0">{right}</div>}
      </div>
      <div className={bodyClassName}>{children}</div>
    </div>
  );
}

function KpiTile({
  label,
  value,
  sub,
  status,
  accent,
}: {
  label: string;
  value: string;
  sub?: string;
  status?: 'PASS' | 'FAIL' | 'WARN';
  accent?: boolean;
}) {
  const ring =
    status === 'FAIL'
      ? 'border-rose-300 bg-rose-50/40'
      : status === 'WARN'
      ? 'border-amber-300 bg-amber-50/40'
      : accent
      ? 'border-[#B8D0F5] bg-[#E8F0FE]/60'
      : 'border-[#E0E0E0] bg-[#FAFAFA]';
  const valColor =
    status === 'FAIL' ? 'text-rose-700' : status === 'WARN' ? 'text-amber-700' : accent ? 'text-[#004A99]' : 'text-slate-900';
  return (
    <div className={`rounded border px-2 py-1.5 min-w-0 ${ring}`}>
      <div className="text-[9.5px] font-semibold uppercase tracking-wide text-slate-500 truncate">{label}</div>
      <div className={`font-mono text-[12px] font-bold leading-tight mt-0.5 truncate ${valColor}`}>{value}</div>
      {sub && <div className="text-[9.5px] text-slate-500 truncate mt-0.5 font-mono">{sub}</div>}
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
}: {
  label: string;
  value: number;
  onChange: (v: number) => void;
  step?: number;
  min?: number;
  max?: number;
  unit?: string;
}) {
  return (
    <label className="flex flex-col gap-0.5 min-w-0">
      <span className="text-[9.5px] font-semibold text-slate-600 truncate">
        {label}
        {unit ? <span className="text-slate-400 font-normal ml-0.5">({unit})</span> : null}
      </span>
      <input
        type="number"
        step={step}
        min={min}
        max={max}
        value={Number.isFinite(value) ? value : 0}
        onChange={(e) => {
          const parsed = parseFloat(e.target.value);
          if (Number.isFinite(parsed)) onChange(parsed);
        }}
        className="w-full h-6 px-1.5 text-[11px] font-mono bg-white border border-[#D1D1D1] rounded focus:outline-none focus:border-[#004A99] focus:ring-1 focus:ring-[#004A99]/20"
      />
    </label>
  );
}

function SelectField<T extends string | number>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: ReadonlyArray<{ value: T; label: string }>;
  onChange: (v: T) => void;
}) {
  return (
    <label className="flex flex-col gap-0.5 min-w-0">
      <span className="text-[9.5px] font-semibold text-slate-600 truncate">{label}</span>
      <select
        value={String(value)}
        onChange={(e) => {
          const match = options.find((o) => String(o.value) === e.target.value);
          if (match) onChange(match.value);
        }}
        className="w-full min-h-[26px] px-1 py-0.5 text-[10.5px] leading-tight font-mono bg-white border border-[#D1D1D1] rounded focus:outline-none focus:border-[#004A99] truncate"
      >
        {options.map((o) => (
          <option key={String(o.value)} value={String(o.value)}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function ColorBarLegend({
  min,
  max,
  unit,
  diverging = false,
  limitValue,
  limitLabel,
}: {
  min: number;
  max: number;
  unit: string;
  diverging?: boolean;
  limitValue?: number;
  limitLabel?: string;
}) {
  const grad = diverging
    ? 'linear-gradient(to right, rgb(29,78,216), rgb(248,250,252), rgb(220,38,38))'
    : 'linear-gradient(to right, rgb(29,78,216), rgb(6,182,212), rgb(34,197,94), rgb(250,204,21), rgb(220,38,38))';
  const span = Math.max(1e-6, max - min);
  const limitPct =
    limitValue !== undefined ? Math.max(0, Math.min(100, ((limitValue - min) / span) * 100)) : undefined;
  return (
    <div className="flex flex-col gap-0.5 w-full mt-1">
      <div className="relative h-2.5 rounded-sm border border-slate-300" style={{ background: grad }}>
        {limitPct !== undefined && limitPct > 1 && limitPct < 99 && (
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-slate-900"
            style={{ left: `${limitPct}%` }}
            title={limitLabel ? `${limitLabel}: ${fmt(limitValue!, 1)} ${unit}` : undefined}
          />
        )}
      </div>
      <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-600">
        <span>{fmt(min, 1)}</span>
        <span className="text-slate-500">
          {diverging ? `0 ${unit}` : `${fmt((min + max) / 2, 1)} ${unit}`}
          {limitValue !== undefined && limitLabel ? ` · ${limitLabel}: ${fmt(limitValue, 0)}` : ''}
        </span>
        <span>{fmt(max, 1)} {unit}</span>
      </div>
    </div>
  );
}

function ChecksTable({ checks }: { checks: FoundationCheckItem[] }) {
  const passCount = checks.filter((c) => c.status === 'PASS').length;
  const failCount = checks.filter((c) => c.status === 'FAIL').length;
  return (
    <SectionCard
      title="IS-Code Design Checks"
      right={
        <div className="flex items-center gap-1 text-[9.5px] font-mono">
          <span className="text-emerald-700 font-bold">{passCount} PASS</span>
          {failCount > 0 && <span className="text-rose-700 font-bold">· {failCount} FAIL</span>}
        </div>
      }
      bodyClassName="p-0"
    >
      <div className="max-h-72 overflow-y-auto overflow-x-auto">
        <table className="w-full text-[10px] border-collapse">
          <thead className="bg-[#F3F3F3] sticky top-0 z-10 border-b border-[#D1D1D1]">
            <tr className="text-left text-slate-600">
              <th className="py-1 px-2 font-semibold">Check / Clause</th>
              <th className="py-1 px-1.5 font-semibold text-right">Dem / Cap</th>
              <th className="py-1 px-1.5 font-semibold w-16">Ratio</th>
              <th className="py-1 px-2 font-semibold text-center">Status</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#EFEFEF]">
            {checks.map((c) => {
              const pct = Math.min(100, Math.max(2, c.ratio * 100));
              const barColor =
                c.status === 'FAIL' ? 'bg-rose-500' : c.ratio > 0.85 ? 'bg-amber-500' : 'bg-emerald-500';
              return (
                <tr key={c.id} className={c.status === 'FAIL' ? 'bg-rose-50/40' : 'hover:bg-slate-50'}>
                  <td className="py-1 px-2 align-top">
                    <div className="font-semibold text-slate-800 leading-tight">{c.name}</div>
                    <div className="text-[9px] text-slate-500 font-mono leading-tight mt-0.5">
                      {c.category} · {c.clause}
                    </div>
                    {c.note && <div className="text-[9px] text-amber-700 leading-tight">{c.note}</div>}
                  </td>
                  <td className="py-1 px-1.5 text-right font-mono whitespace-nowrap align-top text-slate-700">
                    <div>
                      {fmt(c.demand, c.unit === 'MPa' || c.unit === 'ratio' ? 2 : 1)} /{' '}
                      {fmt(c.capacity, c.unit === 'MPa' || c.unit === 'ratio' ? 2 : 1)}
                    </div>
                    <div className="text-[8.5px] text-slate-400">{c.unit}</div>
                  </td>
                  <td className="py-1 px-1.5 align-middle">
                    <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                      <div className={`h-full rounded-full ${barColor}`} style={{ width: `${pct}%` }} />
                    </div>
                    <div className="font-mono text-[9px] text-slate-600 text-right mt-0.5">
                      {c.ratio > 9.9 ? '>9.9' : fmt(c.ratio, 2)}
                    </div>
                  </td>
                  <td className="py-1 px-2 text-center align-middle">
                    <StatusBadge status={c.status} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </SectionCard>
  );
}

function BbsSummaryCard({
  rows,
  concreteVol_m3,
  excavationVol_m3,
  formworkArea_m2,
  rebarWeightKg,
}: {
  rows: BbsRow[];
  concreteVol_m3: number;
  excavationVol_m3: number;
  formworkArea_m2?: number;
  rebarWeightKg: number;
}) {
  return (
    <SectionCard
      title="Quantities & Bar Bending Schedule"
      right={<span className="font-mono text-[10px] font-bold text-[#004A99]">{fmt(rebarWeightKg, 1)} kg</span>}
      bodyClassName="p-0"
    >
      <div className="grid grid-cols-3 gap-1 p-2 bg-[#FAFAFA] border-b border-[#E5E5E5]">
        <div className="text-center">
          <div className="text-[9px] text-slate-500 uppercase">Concrete</div>
          <div className="font-mono text-[11px] font-bold text-slate-800">{fmt(concreteVol_m3, 2)} m³</div>
        </div>
        <div className="text-center border-x border-[#E5E5E5]">
          <div className="text-[9px] text-slate-500 uppercase">Excavation</div>
          <div className="font-mono text-[11px] font-bold text-slate-800">{fmt(excavationVol_m3, 2)} m³</div>
        </div>
        <div className="text-center">
          <div className="text-[9px] text-slate-500 uppercase">
            {formworkArea_m2 !== undefined ? 'Formwork' : 'Steel Rate'}
          </div>
          <div className="font-mono text-[11px] font-bold text-slate-800">
            {formworkArea_m2 !== undefined
              ? `${fmt(formworkArea_m2, 1)} m²`
              : `${fmt(concreteVol_m3 > 0.01 ? rebarWeightKg / concreteVol_m3 : 0, 0)} kg/m³`}
          </div>
        </div>
      </div>
      {rows.length > 0 && (
        <div className="max-h-48 overflow-y-auto overflow-x-auto">
          <table className="w-full text-[9.5px] font-mono border-collapse">
            <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] sticky top-0">
              <tr className="text-left text-slate-600">
                <th className="py-1 px-1.5">Mark</th>
                <th className="py-1 px-1">Bar</th>
                <th className="py-1 px-1 text-right">Qty</th>
                <th className="py-1 px-1 text-right">Cut (mm)</th>
                <th className="py-1 px-1.5 text-right">Wt (kg)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#EFEFEF]">
              {rows.map((r, i) => (
                <tr key={`${r.mark}-${i}`} className="hover:bg-slate-50">
                  <td className="py-1 px-1.5 font-bold text-[#004A99]" title={r.description}>
                    {r.mark}
                    <div className="text-[8.5px] font-sans font-normal text-slate-500 truncate max-w-[110px]">
                      {r.description}
                    </div>
                  </td>
                  <td className="py-1 px-1 text-slate-700 whitespace-nowrap">
                    T{r.diaMm}
                    {r.spacingMm ? <div className="text-[8.5px] text-slate-400">@{r.spacingMm}</div> : <div className="text-[8.5px] text-slate-400">{r.shape}</div>}
                  </td>
                  <td className="py-1 px-1 text-right text-slate-700">{r.count}</td>
                  <td className="py-1 px-1 text-right text-slate-700">{fmtInt(r.cuttingLengthMm)}</td>
                  <td className="py-1 px-1.5 text-right font-semibold text-slate-800">{fmt(r.weightKg, 1)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </SectionCard>
  );
}

/** Interactive 1D SVG Bending Moment / Shear Force profile diagram */
function ProfileDiagramSvg({
  data,
  title,
  mode,
  hoggingTop = false,
  markers = [],
  height = 148,
}: {
  data: SectionProfilePoint[];
  title: string;
  mode: 'moment' | 'shear' | 'pressure';
  hoggingTop?: boolean;
  markers?: Array<{ pos_m: number; label: string; color?: string }>;
  height?: number;
}) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const svgW = 460;
  const svgH = height;
  const padL = 44;
  const padR = 16;
  const padT = 20;
  const padB = 22;
  const plotW = svgW - padL - padR;
  const plotH = svgH - padT - padB;

  if (!data || data.length < 2) {
    return (
      <div className="h-[120px] flex items-center justify-center text-[10px] text-slate-400 bg-slate-50 border border-[#E5E5E5] rounded">
        No profile data
      </div>
    );
  }

  const xMin = data[0].pos_m;
  const xMax = data[data.length - 1].pos_m;
  const xSpan = Math.max(1e-6, xMax - xMin);
  const vals = data.map((p) => (mode === 'moment' ? p.Mu_kNm : mode === 'shear' ? p.Vu_kN : p.q_kPa));
  let vMin = Math.min(0, ...vals);
  let vMax = Math.max(0, ...vals);
  if (Math.abs(vMax - vMin) < 1e-6) {
    vMax = 1;
    vMin = -0.1;
  }
  const margin = (vMax - vMin) * 0.14;
  if (mode === 'pressure') {
    vMin = 0;
    vMax += margin;
  } else {
    if (vMin < 0) vMin -= margin;
    if (vMax > 0) vMax += margin;
  }

  const sx = (x: number) => padL + ((x - xMin) / xSpan) * plotW;
  // When hoggingTop=true, negative M is plotted at TOP (higher y-pixel inverted -> smaller SVG y)
  const sy = (v: number) => {
    const t = hoggingTop && mode === 'moment' ? (v - vMin) / (vMax - vMin) : (vMax - v) / (vMax - vMin);
    return padT + t * plotH;
  };
  const y0 = sy(0);

  const linePts = data.map((p, i) => `${sx(p.pos_m).toFixed(1)},${sy(vals[i]).toFixed(1)}`).join(' ');
  const fillPts = `${sx(xMin).toFixed(1)},${y0.toFixed(1)} ${linePts} ${sx(xMax).toFixed(1)},${y0.toFixed(1)}`;
  const color = mode === 'moment' ? '#004A99' : mode === 'shear' ? '#0F766E' : '#B45309';
  const fill = mode === 'moment' ? 'rgba(0,74,153,0.14)' : mode === 'shear' ? 'rgba(15,118,110,0.14)' : 'rgba(180,83,9,0.14)';
  const unit = mode === 'moment' ? 'kNm' : mode === 'shear' ? 'kN' : 'kPa';

  const peakPos = Math.max(...vals);
  const peakNeg = Math.min(...vals);
  const hovered = hoverIdx !== null ? data[hoverIdx] : null;
  const hoveredVal = hoverIdx !== null ? vals[hoverIdx] : 0;

  return (
    <div className="bg-white border border-[#E0E0E0] rounded p-1.5">
      <div className="flex items-center justify-between text-[9.5px] px-1 mb-0.5">
        <span className="font-bold text-slate-700">{title}</span>
        <span className="font-mono text-slate-500">
          {hovered ? (
            <span className="text-[#004A99] font-semibold">
              x={fmt(hovered.pos_m, 2)}m · {fmt(hoveredVal, 1)} {unit}
            </span>
          ) : (
            <>
              {peakNeg < -0.1 ? `Min ${fmt(peakNeg, 1)} · ` : ''}Max {fmt(peakPos, 1)} {unit}
              {hoggingTop && mode === 'moment' ? ' (hog ↑)' : ''}
            </>
          )}
        </span>
      </div>
      <svg
        viewBox={`0 0 ${svgW} ${svgH}`}
        className="w-full h-auto block select-none"
        onMouseMove={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const mx = ((e.clientX - rect.left) / rect.width) * svgW;
          const xWorld = xMin + ((mx - padL) / plotW) * xSpan;
          let best = 0;
          let bestD = Infinity;
          data.forEach((p, idx) => {
            const d = Math.abs(p.pos_m - xWorld);
            if (d < bestD) {
              bestD = d;
              best = idx;
            }
          });
          setHoverIdx(best);
        }}
        onMouseLeave={() => setHoverIdx(null)}
      >
        <rect x={padL} y={padT} width={plotW} height={plotH} fill="#FAFAFA" stroke="#E5E5E5" strokeWidth={0.8} />
        {[0.25, 0.5, 0.75].map((f) => (
          <line
            key={f}
            x1={padL}
            x2={padL + plotW}
            y1={padT + f * plotH}
            y2={padT + f * plotH}
            stroke="#EBEBEB"
            strokeDasharray="2 2"
            strokeWidth={0.7}
          />
        ))}
        {/* Column markers */}
        {markers.map((m, idx) => {
          const mx = sx(m.pos_m);
          if (mx < padL || mx > padL + plotW) return null;
          return (
            <g key={idx}>
              <line x1={mx} x2={mx} y1={padT} y2={padT + plotH} stroke={m.color ?? '#94A3B8'} strokeDasharray="3 2" strokeWidth={1} />
              <text x={mx} y={padT - 5} textAnchor="middle" fontSize={8.5} fill="#475569" fontFamily="monospace" fontWeight={700}>
                {m.label}
              </text>
            </g>
          );
        })}
        {/* Zero line */}
        <line x1={padL} x2={padL + plotW} y1={y0} y2={y0} stroke="#64748B" strokeWidth={0.9} />
        <polygon points={fillPts} fill={fill} />
        <polyline points={linePts} fill="none" stroke={color} strokeWidth={1.8} strokeLinejoin="round" />
        {/* Axis labels */}
        <text x={padL - 4} y={padT + 6} textAnchor="end" fontSize={8.5} fill="#64748B" fontFamily="monospace">
          {fmt(hoggingTop && mode === 'moment' ? vMin : vMax, 0)}
        </text>
        <text x={padL - 4} y={y0 + 3} textAnchor="end" fontSize={8.5} fill="#475569" fontFamily="monospace">
          0
        </text>
        <text x={padL - 4} y={padT + plotH} textAnchor="end" fontSize={8.5} fill="#64748B" fontFamily="monospace">
          {fmt(hoggingTop && mode === 'moment' ? vMax : vMin, 0)}
        </text>
        <text x={padL} y={svgH - 6} textAnchor="start" fontSize={8.5} fill="#64748B" fontFamily="monospace">
          {fmt(xMin, 2)} m
        </text>
        <text x={padL + plotW} y={svgH - 6} textAnchor="end" fontSize={8.5} fill="#64748B" fontFamily="monospace">
          {fmt(xMax, 2)} m
        </text>
        {hovered && hoverIdx !== null && (
          <g>
            <line x1={sx(hovered.pos_m)} x2={sx(hovered.pos_m)} y1={padT} y2={padT + plotH} stroke="#334155" strokeWidth={0.8} strokeDasharray="2 2" />
            <circle cx={sx(hovered.pos_m)} cy={sy(hoveredVal)} r={3.5} fill={color} stroke="white" strokeWidth={1.2} />
          </g>
        )}
      </svg>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 1. ISOLATED PAD FOOTING VIEW (CSI SAFE-style Plan + BMD/SFD + IS Checks)
// ---------------------------------------------------------------------------

export interface SupportJointOption {
  id: string;
  label: string;
  P_kN: number;
  Mx_kNm?: number;
  Mz_kNm?: number;
  Hx_kN?: number;
  Hz_kN?: number;
}

export interface IsolatedPadViewProps {
  selectedJointLabel?: string;
  initialP: number;
  initialMx?: number;
  initialMz?: number;
  initialHx?: number;
  initialHz?: number;
  initialColBmm?: number;
  initialColHmm?: number;
  fck?: number;
  fy?: number;
  depthMm?: number;
  rebarDia?: number;
  soil: SoilProfileParams;
  onSoilChange: (next: SoilProfileParams) => void;
  onSyncToApp?: (payload: {
    L_m: number;
    B_m: number;
    D_mm: number;
    sbc_kPa: number;
    fck_MPa: number;
    fy_MPa: number;
    barDiaX_mm: number;
    barDiaZ_mm: number;
  }) => void;
  supportOptions?: SupportJointOption[];
  selectedJointId?: string;
  onSelectJoint?: (jointId: string) => void;
  onExportTakeoff?: (payload: FoundationTakeoffPayload) => void;
}

export function IsolatedPadView({
  selectedJointLabel = 'Support J1',
  initialP,
  initialMx = 0,
  initialMz = 0,
  initialHx = 0,
  initialHz = 0,
  initialColBmm = 400,
  initialColHmm = 400,
  fck = 25,
  fy = 500,
  depthMm = 500,
  rebarDia = 12,
  soil,
  onSoilChange,
  onSyncToApp,
  supportOptions,
  selectedJointId,
  onSelectJoint,
  onExportTakeoff,
}: IsolatedPadViewProps) {
  const safeP = Number.isFinite(initialP) && Math.abs(initialP) > 1e-6 ? initialP : 800;
  const [L_m, setL] = useState(2.4);
  const [B_m, setB] = useState(2.4);
  const [D_mm, setD] = useState(Math.max(250, depthMm || 500));
  const [soilAbove_m, setSoilAbove] = useState(1.0);
  const [colB_mm, setColB] = useState(Math.max(200, initialColBmm || 400));
  const [colH_mm, setColH] = useState(Math.max(200, initialColHmm || 400));
  const [colOffsetX_m, setColOffX] = useState(0);
  const [colOffsetZ_m, setColOffZ] = useState(0);
  const [fckVal, setFck] = useState(Math.max(15, fck || 25));
  const [fyVal, setFy] = useState(Math.max(250, fy || 500));
  const [cover_mm, setCover] = useState(50);
  const [barDiaX, setBarDiaX] = useState(rebarDia || 12);
  const [barDiaZ, setBarDiaZ] = useState(rebarDia || 12);
  const [exposure, setExposure] = useState<ExposureCondition>('Moderate');

  // Unfactored IS 456 load components
  const [dl, setDl] = useState({ P: Math.round(safeP * 0.65), Mx: Number((initialMx * 0.65).toFixed(1)), Mz: Number((initialMz * 0.65).toFixed(1)), Hx: Number((initialHx * 0.65).toFixed(1)), Hz: Number((initialHz * 0.65).toFixed(1)) });
  const [ll, setLl] = useState({ P: Math.round(safeP * 0.35), Mx: Number((initialMx * 0.35).toFixed(1)), Mz: Number((initialMz * 0.35).toFixed(1)), Hx: Number((initialHx * 0.35).toFixed(1)), Hz: Number((initialHz * 0.35).toFixed(1)) });
  const [wlx, setWlx] = useState({ P: 0, Mx: 0, Hx: 0 });
  const [elx, setElx] = useState({ P: 0, Mx: 0, Hx: 0 });

  const [pressureView, setPressureView] = useState<'SLS' | 'ULS'>('SLS');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [chartAxis, setChartAxis] = useState<'X' | 'Z'>('X');
  const [hoverPt, setHoverPt] = useState<{ x: number; z: number; q: number } | null>(null);
  const [syncFlash, setSyncFlash] = useState(false);
  const [takeoffFlash, setTakeoffFlash] = useState(false);
  const [isManualEdit, setIsManualEdit] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [hasSyncedOnce, setHasSyncedOnce] = useState(false);
  const [optBanner, setOptBanner] = useState<{ text: string; tone: 'pass' | 'fail' } | null>(null);
  const planSvgRef = useRef<SVGSVGElement | null>(null);

  const markManual = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
  };

  // Sync loads whenever caller switches support joint
  const prevJointRef = useRef<string | undefined>(selectedJointId);
  useEffect(() => {
    if (selectedJointId !== prevJointRef.current) {
      prevJointRef.current = selectedJointId;
      const p = Number.isFinite(initialP) && Math.abs(initialP) > 1e-6 ? initialP : 800;
      setDl({ P: Math.round(p * 0.65), Mx: Number((initialMx * 0.65).toFixed(1)), Mz: Number((initialMz * 0.65).toFixed(1)), Hx: Number((initialHx * 0.65).toFixed(1)), Hz: Number((initialHz * 0.65).toFixed(1)) });
      setLl({ P: Math.round(p * 0.35), Mx: Number((initialMx * 0.35).toFixed(1)), Mz: Number((initialMz * 0.35).toFixed(1)), Hx: Number((initialHx * 0.35).toFixed(1)), Hz: Number((initialHz * 0.35).toFixed(1)) });
      setWlx({ P: 0, Mx: 0, Hx: 0 });
      setElx({ P: 0, Mx: 0, Hx: 0 });
      setColB(Math.max(200, initialColBmm || 400));
      setColH(Math.max(200, initialColHmm || 400));
    }
  }, [selectedJointId, initialP, initialMx, initialMz, initialHx, initialHz, initialColBmm, initialColHmm]);

  const padInput: PadFootingInput = useMemo(
    () => ({
      L_m,
      B_m,
      D_mm,
      soilAbove_m,
      colB_mm,
      colH_mm,
      colOffsetX_m,
      colOffsetZ_m,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      cover_mm,
      barDiaX_mm: barDiaX,
      barDiaZ_mm: barDiaZ,
      exposureCondition: exposure,
      soil,
      loadSet: {
        DL: { P_kN: dl.P, Mx_kNm: dl.Mx, Mz_kNm: dl.Mz, Hx_kN: dl.Hx, Hz_kN: dl.Hz },
        LL: { P_kN: ll.P, Mx_kNm: ll.Mx, Mz_kNm: ll.Mz, Hx_kN: ll.Hx, Hz_kN: ll.Hz },
        WLx: wlx.P || wlx.Mx || wlx.Hx ? { P_kN: wlx.P, Mx_kNm: wlx.Mx, Hx_kN: wlx.Hx } : undefined,
        ELx: elx.P || elx.Mx || elx.Hx ? { P_kN: elx.P, Mx_kNm: elx.Mx, Hx_kN: elx.Hx } : undefined,
      },
    }),
    [L_m, B_m, D_mm, soilAbove_m, colB_mm, colH_mm, colOffsetX_m, colOffsetZ_m, fckVal, fyVal, cover_mm, barDiaX, barDiaZ, exposure, soil, dl, ll, wlx, elx]
  );

  const result = useMemo(() => designIsolatedPadIS456(padInput), [padInput]);

  const buildPadTakeoffPayload = (
    res: ReturnType<typeof designIsolatedPadIS456>,
    curL: number,
    curB: number,
    curD: number,
    curFck: number,
    manualFlag: boolean,
    silent: boolean
  ): FoundationTakeoffPayload => {
    const bbsRows = mapBbsToReport(res.bbsRows, `Pad ${selectedJointLabel}`);
    const pccVol = Number(((curL + 0.3) * (curB + 0.3) * 0.1).toFixed(2));
    const boqRows = buildShallowBoqRows({
      memberLabel: `Isolated Pad (${selectedJointLabel})`,
      fck_MPa: curFck,
      fy_MPa: fyVal,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      rebarWeightKg: res.quantities.rebarWeightKg,
      formworkArea_m2: res.quantities.formworkArea_m2,
      pccVol_m3: pccVol,
    });
    const maxBarDia = Math.max(res.flexure.barsX.diaMm, res.flexure.barsZ.diaMm);
    const sbcRounded = Number(res.bearingCapacity.qAllowableUsed.toFixed(1));
    const sbcGrossLocal = res.sbcAllowableGoverning_kPa + res.bearingCapacity.overburdenQ_kPa;
    const checksSummary = res.checks.slice(0, 16).map((c) => {
      const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
      return {
        label: c.name,
        demand: `${fmt(c.demand, dec)} ${c.unit}`,
        limit: `${fmt(c.capacity, dec)} ${c.unit}`,
        status: c.status,
      };
    });
    return {
      module: 'Isolated Pad',
      moduleKey: 'Isolated',
      foundationTypeLabel: `IS 456 Isolated Pad (${selectedJointLabel})`,
      designStatus: res.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      formworkArea_m2: res.quantities.formworkArea_m2,
      rebarWeightKg: res.quantities.rebarWeightKg,
      pccVol_m3: pccVol,
      estimatedCostINR: boqRows.reduce((s, r) => s + r.amountINR, 0),
      summary: `Isolated Pad ${fmt(curL, 2)}×${fmt(curB, 2)}×${fmtInt(curD)} mm M${curFck} (${selectedJointLabel}, ${res.overallStatus}${manualFlag ? ', Manual' : ''})`,
      boqRows,
      bbsRows,
      keyDimensions: [
        { label: 'Plan Size (L × B)', value: `${fmt(curL, 2)} × ${fmt(curB, 2)} m` },
        { label: 'Overall Depth (D)', value: `${fmtInt(curD)} mm` },
        { label: 'Effective Depth (dx/dz)', value: `${fmtInt(res.geometry.dx_mm)} / ${fmtInt(res.geometry.dz_mm)} mm` },
        { label: 'Bottom X Steel', value: fmtBar(res.flexure.barsX) },
        { label: 'Bottom Z Steel', value: fmtBar(res.flexure.barsZ) },
        { label: 'Grades / Cover', value: `M${curFck} / Fe${fyVal} · ${fmtInt(res.geometry.cover_mm)} mm` },
      ],
      checksSummary,
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fyVal,
        sbcKPa: sbcRounded,
        depthMm: Math.round(curD),
        maxPressureKPa: Number(res.slsPressure.qMax.toFixed(1)),
        maxSettlementMm: Number(res.settlement.totalSettlement_mm.toFixed(1)),
        punchingStressMPa: Number(res.punchingShear.tauV_MPa.toFixed(2)),
        punchingLimitMPa: Number(res.punchingShear.limit_MPa.toFixed(2)),
        rebarDiaMm: maxBarDia,
        mainSteelText: `X: ${fmtBar(res.flexure.barsX)}, Z: ${fmtBar(res.flexure.barsZ)} (Gross SBC ${fmt(sbcGrossLocal, 0)} kPa)`,
      },
      modelSync: {
        foundationType: 'Isolated',
        isolatedWidthM: Math.max(curL, curB),
        depthMm: Math.round(curD),
        fck: curFck,
        rebarDia: maxBarDia,
        sbc: sbcRounded,
      },
    };
  };

  const onExportRef = useRef(onExportTakeoff);
  onExportRef.current = onExportTakeoff;
  const lastPadSyncSigRef = useRef<string>('');
  useEffect(() => {
    if (!onExportRef.current || !autoSync || (!isManualEdit && !hasSyncedOnce)) return;
    const payload = buildPadTakeoffPayload(result, L_m, B_m, D_mm, fckVal, isManualEdit, true);
    const sig = JSON.stringify({ ...payload, modelSync: payload.modelSync });
    if (sig === lastPadSyncSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastPadSyncSigRef.current = sig;
      onExportRef.current?.(payload);
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSync, isManualEdit, hasSyncedOnce, result, L_m, B_m, D_mm, fckVal]);

  const handleAutoSize = () => {
    const beforeLabel = `${fmt(L_m, 2)}×${fmt(B_m, 2)}×${fmtInt(D_mm)} mm (${result.overallStatus})`;
    const opt = autoSizePadFootingIS456(padInput);
    const nextL = Number(opt.geometry.L_m.toFixed(2));
    const nextB = Number(opt.geometry.B_m.toFixed(2));
    const nextD = Math.round(opt.geometry.D_mm);
    const nextFck = opt.optimizedParams?.fck_MPa ?? fckVal;
    const nextDiaX = opt.optimizedParams?.barDiaX_mm ?? opt.flexure.barsX.diaMm;
    const nextDiaZ = opt.optimizedParams?.barDiaZ_mm ?? opt.flexure.barsZ.diaMm;
    const nextSoilAbove = opt.optimizedParams?.soilAbove_m ?? soilAbove_m;
    setL(nextL);
    setB(nextB);
    setD(nextD);
    setCover(Math.round(opt.geometry.cover_mm));
    setFck(nextFck);
    setBarDiaX(nextDiaX);
    setBarDiaZ(nextDiaZ);
    setSoilAbove(Number(nextSoilAbove.toFixed(2)));
    setIsManualEdit(false);
    setHasSyncedOnce(true);

    const failing = opt.checks.filter((c) => c.status === 'FAIL').map((c) => c.name);
    setOptBanner(
      opt.overallStatus === 'PASS'
        ? {
            tone: 'pass',
            text: `${beforeLabel} → ${fmt(nextL, 2)}×${fmt(nextB, 2)}×${fmtInt(nextD)} mm M${nextFck} (PASS)`,
          }
        : {
            tone: 'fail',
            text: `Infeasible within search bounds: ${failing.slice(0, 3).join(', ') || 'check soil/load'}. Consider Combined/Raft/Pile.`,
          }
    );

    const sbcRounded = Number(opt.bearingCapacity.qAllowableUsed.toFixed(1));
    if (onSyncToApp) {
      onSyncToApp({
        L_m: nextL,
        B_m: nextB,
        D_mm: nextD,
        sbc_kPa: sbcRounded,
        fck_MPa: nextFck,
        fy_MPa: fyVal,
        barDiaX_mm: nextDiaX,
        barDiaZ_mm: nextDiaZ,
      });
    } else {
      onSoilChange({ ...soil, presumedSbc_kPa: sbcRounded });
    }
    if (onExportTakeoff) {
      onExportTakeoff(buildPadTakeoffPayload(opt, nextL, nextB, nextD, nextFck, false, false));
    }
    setSyncFlash(true);
    window.setTimeout(() => setSyncFlash(false), 1600);
  };

  const handleSync = () => {
    const sbcRounded = Number(result.bearingCapacity.qAllowableUsed.toFixed(1));
    setHasSyncedOnce(true);
    if (onSyncToApp) {
      onSyncToApp({
        L_m,
        B_m,
        D_mm,
        sbc_kPa: sbcRounded,
        fck_MPa: fckVal,
        fy_MPa: fyVal,
        barDiaX_mm: result.flexure.barsX.diaMm,
        barDiaZ_mm: result.flexure.barsZ.diaMm,
      });
    } else {
      onSoilChange({ ...soil, presumedSbc_kPa: sbcRounded });
    }
    if (onExportTakeoff) {
      onExportTakeoff(buildPadTakeoffPayload(result, L_m, B_m, D_mm, fckVal, isManualEdit, false));
    }
    setSyncFlash(true);
    window.setTimeout(() => setSyncFlash(false), 1400);
  };

  const buildPadReportData = () => {
    const bbsRows = mapBbsToReport(result.bbsRows, `Pad ${selectedJointLabel}`);
    const pccVol = Number(((L_m + 0.3) * (B_m + 0.3) * 0.1).toFixed(2));
    const boqRows = buildShallowBoqRows({
      memberLabel: `Isolated Pad (${selectedJointLabel})`,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      concreteVol_m3: result.quantities.concreteVol_m3,
      excavationVol_m3: result.quantities.excavationVol_m3,
      rebarWeightKg: result.quantities.rebarWeightKg,
      formworkArea_m2: result.quantities.formworkArea_m2,
      pccVol_m3: pccVol,
    });
    const sbcGrossLocal = result.sbcAllowableGoverning_kPa + result.bearingCapacity.overburdenQ_kPa;
    return {
      bbsRows,
      boqRows,
      pccVol,
      sheet: {
        title: `Isolated Pad Footing Calculation — ${selectedJointLabel}`,
        projectCode: `IS456-PAD-${selectedJointId ?? 'J1'}`,
        preparedBy: 'Tensora Foundation Studio',
        dateStr: getTodayDateStr(),
        moduleType: 'Isolated Pad' as const,
        codesApplied: ['IS 456:2000', 'IS 6403:1981', 'IS 8009 (Pt 1):1976', 'IS 1904:1986', 'IS 2502:1963'],
        geometrySummary: [
          { label: 'Plan Size (L × B)', value: `${fmt(L_m, 2)} × ${fmt(B_m, 2)} m` },
          { label: 'Overall Depth (D)', value: `${fmtInt(D_mm)} mm` },
          { label: 'Effective Depth (dx / dz)', value: `${fmtInt(result.geometry.dx_mm)} / ${fmtInt(result.geometry.dz_mm)} mm` },
          { label: 'Column Size', value: `${fmtInt(colB_mm)} × ${fmtInt(colH_mm)} mm` },
          { label: 'Column Offset (X / Z)', value: `${fmt(colOffsetX_m, 2)} / ${fmt(colOffsetZ_m, 2)} m` },
          { label: 'Cover / Exposure', value: `${fmtInt(cover_mm)} mm (${exposure})` },
        ],
        inputsTable: [
          { param: 'Concrete Grade (fck)', value: `M${fckVal}`, unit: 'MPa' },
          { param: 'Steel Grade (fy)', value: `Fe${fyVal}`, unit: 'MPa' },
          { param: 'DL (P / Mx / Mz / Hx / Hz)', value: `${dl.P} / ${dl.Mx} / ${dl.Mz} / ${dl.Hx} / ${dl.Hz}`, unit: 'kN, kNm' },
          { param: 'LL (P / Mx / Mz / Hx / Hz)', value: `${ll.P} / ${ll.Mx} / ${ll.Mz} / ${ll.Hx} / ${ll.Hz}`, unit: 'kN, kNm' },
          { param: 'Soil c / φ / γ / GWT', value: `${soil.c_kPa} / ${soil.phiDeg}° / ${soil.gamma_kNm3} / ${soil.gwtDepth_m}m` },
          { param: 'Governing Net Allowable SBC', value: fmt(result.bearingCapacity.qAllowableUsed, 1), unit: 'kPa' },
          { param: 'Governing SLS / ULS Combos', value: `${result.governingSlsCombo} | ${result.governingUlsCombo}` },
        ],
        kpis: [
          { label: 'Overall Status', value: result.overallStatus, status: result.overallStatus },
          { label: 'qMax vs Gross SBC', value: `${fmt(result.slsPressure.qMax, 1)} / ${fmt(sbcGrossLocal, 1)} kPa`, status: result.slsPressure.qMax <= sbcGrossLocal ? 'PASS' : 'FAIL' },
          { label: 'Settlement (IS 8009)', value: `${fmt(result.settlement.totalSettlement_mm, 1)} mm`, status: result.settlement.status },
          { label: 'Punching Ratio', value: fmt(result.punchingShear.ratio, 2), status: result.punchingShear.status },
          { label: 'Bottom Steel X', value: fmtBar(result.flexure.barsX) },
          { label: 'Bottom Steel Z', value: fmtBar(result.flexure.barsZ) },
        ],
        checks: mapChecksToReport(result.checks),
        bbsRows,
        boqRows,
        notes: [
          `One-way shear: VuX=${fmt(result.oneWayShear.VuX_kN, 1)} kN (${result.oneWayShear.statusX}), VuZ=${fmt(result.oneWayShear.VuZ_kN, 1)} kN (${result.oneWayShear.statusZ}).`,
          `Dowels provided: ${result.bearingAndDowels.dowelCount} - T${result.bearingAndDowels.dowelDiaMm}; Development length LdX=${fmtInt(result.developmentLength.LdX_mm)} mm, LdZ=${fmtInt(result.developmentLength.LdZ_mm)} mm.`,
          `Crack width (IS 456 Annex F): max ${fmt(Math.max(result.crackWidth.wCrX_mm, result.crackWidth.wCrZ_mm), 3)} mm vs limit ${fmt(result.crackWidth.limit_mm, 2)} mm.`,
        ],
        svgHtml: planSvgRef.current?.outerHTML,
      },
    };
  };

  const handlePadReportPdf = () => {
    openPrintableFoundationReport(buildPadReportData().sheet);
  };

  const handlePadBbsCsv = () => {
    const { bbsRows } = buildPadReportData();
    exportFoundationBbsCsv(bbsRows, `isolated-pad-${selectedJointId ?? 'J1'}-bbs.csv`);
  };

  const handlePadTakeoff = () => {
    if (!onExportTakeoff) return;
    setHasSyncedOnce(true);
    onExportTakeoff(buildPadTakeoffPayload(result, L_m, B_m, D_mm, fckVal, isManualEdit, false));
    setTakeoffFlash(true);
    window.setTimeout(() => setTakeoffFlash(false), 1400);
  };

  // SVG plan geometry
  const press = pressureView === 'SLS' ? result.slsPressure : result.ulsPressure;
  const svgW = 540;
  const svgH = 380;
  const padPx = 56;
  const maxDim = Math.max(L_m, B_m, 0.5);
  const scale = Math.min((svgW - padPx * 2) / L_m, (svgH - padPx * 2) / B_m);
  const footW = L_m * scale;
  const footH = B_m * scale;
  const ox = svgW / 2;
  const oz = svgH / 2;
  const worldToSvg = (x: number, z: number) => ({ sx: ox + x * scale, sy: oz - z * scale });
  const svgToWorld = (sx: number, sy: number) => ({ x: (sx - ox) / scale, z: (oz - sy) / scale });

  const qMaxPlot = Math.max(1, press.qMax);
  const qLimitMarker =
    pressureView === 'SLS'
      ? result.sbcAllowableGoverning_kPa + result.bearingCapacity.overburdenQ_kPa
      : undefined;

  // Grid cells for heat contour
  const gx = press.gridX;
  const gz = press.gridZ;
  const nxC = gx.length - 1;
  const nzC = gz.length - 1;
  const cellW = (L_m / Math.max(1, nxC)) * scale;
  const cellH = (B_m / Math.max(1, nzC)) * scale;

  const colB_m = colB_mm / 1000;
  const colH_m = colH_mm / 1000;
  const dx_m = result.geometry.dx_mm / 1000;
  const dz_m = result.geometry.dz_mm / 1000;
  const punchClip = getPunchingClip(colOffsetX_m, colOffsetZ_m, colB_mm, colH_mm, result.geometry.dAvg_mm, L_m, B_m);

  const eccDot = worldToSvg(press.ex_m, press.ez_m);
  const insideKern = press.kernRatio <= 1 / 6 + 1e-6;
  const colCenter = worldToSvg(colOffsetX_m, colOffsetZ_m);

  const sbcGross = result.sbcAllowableGoverning_kPa + result.bearingCapacity.overburdenQ_kPa;
  const qStatus: 'PASS' | 'FAIL' | 'WARN' =
    result.slsPressure.qMax > sbcGross ? 'FAIL' : result.slsPressure.qMax > 0.9 * sbcGross ? 'WARN' : 'PASS';
  const contactPct = result.stability.minContactAreaRatio * 100;
  const otMin = Math.min(result.stability.fosOverturnXMin, result.stability.fosOverturnZMin);
  const maxCrack = Math.max(result.crackWidth.wCrX_mm, result.crackWidth.wCrZ_mm);

  const profileData = chartAxis === 'X' ? result.profileX : result.profileZ;
  const profileMarkers =
    chartAxis === 'X'
      ? [
          { pos_m: colOffsetX_m - colB_m / 2, label: 'Face', color: '#475569' },
          { pos_m: colOffsetX_m + colB_m / 2, label: 'Face', color: '#475569' },
        ]
      : [
          { pos_m: colOffsetZ_m - colH_m / 2, label: 'Face', color: '#475569' },
          { pos_m: colOffsetZ_m + colH_m / 2, label: 'Face', color: '#475569' },
        ];

  return (
    <div className="bg-[#F3F3F3] p-2 min-h-full grid grid-cols-1 xl:grid-cols-[270px_minmax(0,1fr)_315px] gap-2 text-slate-800">
      {/* LEFT PANEL: Inputs & Actions */}
      <div className="flex flex-col gap-2 min-w-0">
        <SectionCard
          title="Isolated Pad Inputs"
          icon={<SlidersHorizontal className="w-3.5 h-3.5" />}
          right={<StatusBadge status={result.overallStatus} />}
        >
          <div className="flex flex-col gap-2">
            {supportOptions && supportOptions.length > 0 && onSelectJoint ? (
              <SelectField
                label="Support Joint (Model)"
                value={selectedJointId ?? supportOptions[0].id}
                options={supportOptions.map((o) => ({ value: o.id, label: o.label }))}
                onChange={onSelectJoint}
              />
            ) : (
              <div className="px-2 py-1 rounded bg-[#E8F0FE] border border-[#C6DAF7] text-[10px] font-semibold text-[#004A99] flex items-center justify-between">
                <span>Active Support</span>
                <span className="font-mono">{selectedJointLabel}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              <button
                type="button"
                onClick={handleAutoSize}
                className="h-7 px-2 rounded bg-[#004A99] hover:bg-[#003875] text-white text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                title="Optimize pad dimensions to pass IS 456 & immediately apply to the main model"
              >
                <Sparkles className="w-3 h-3" />
                Auto-Size &amp; Apply
              </button>
              <button
                type="button"
                onClick={handleSync}
                className={`h-7 px-2 rounded border text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  syncFlash
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                    : isManualEdit
                      ? 'bg-emerald-600 hover:bg-emerald-700 border-emerald-700 text-white'
                      : 'bg-white hover:bg-[#E8F0FE] border-[#004A99] text-[#004A99]'
                }`}
              >
                <RefreshCw className="w-3 h-3" />
                {syncFlash ? 'Synced!' : 'Sync to Report'}
              </button>
            </div>

            <div className="flex items-center justify-between gap-1 text-[9.5px]">
              <label className="inline-flex items-center gap-1 font-semibold text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={autoSync}
                  onChange={(e) => setAutoSync(e.target.checked)}
                  className="accent-[#004A99]"
                />
                Auto-Sync
              </label>
              {isManualEdit && (
                <div className="flex items-center gap-1">
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 font-bold">
                    Manual Override
                  </span>
                  <button
                    type="button"
                    onClick={handleAutoSize}
                    className="text-[#004A99] hover:underline font-bold cursor-pointer"
                  >
                    Reset Auto
                  </button>
                </div>
              )}
            </div>

            {optBanner && (
              <div
                className={`px-2 py-1 rounded border text-[9.5px] font-semibold ${
                  optBanner.tone === 'pass'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {optBanner.text}
              </div>
            )}

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handlePadReportPdf}
                className="flex-1 h-6 px-2 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#004A99] hover:text-[#004A99] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                title="Open A4 printable PDF calculation sheet"
              >
                <FileText className="w-3 h-3" />
                Report (PDF)
              </button>
              <button
                type="button"
                onClick={handlePadBbsCsv}
                className="flex-1 h-6 px-2 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#004A99] hover:text-[#004A99] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                title="Export IS 2502 Bar Bending Schedule CSV"
              >
                <Download className="w-3 h-3" />
                BBS CSV
              </button>
              {onExportTakeoff && (
                <button
                  type="button"
                  onClick={handlePadTakeoff}
                  className={`h-6 px-2 rounded border text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    takeoffFlash
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                      : 'bg-white hover:bg-[#E8F0FE] border-[#D1D1D1] hover:border-[#004A99] text-slate-700 hover:text-[#004A99]'
                  }`}
                  title="Send quantities & BOQ to takeoff"
                >
                  <PackageCheck className="w-3 h-3" />
                  {takeoffFlash ? 'Sent!' : 'Takeoff'}
                </button>
              )}
            </div>

            <div className="border-t border-[#ECECEC] pt-1.5">
              <div className="text-[9.5px] font-bold text-slate-500 uppercase tracking-wider mb-1">Footing & Column</div>
              <div className="grid grid-cols-3 gap-1.5">
                <NumInput label="L_m" value={L_m} step={0.1} min={0.6} max={12} onChange={markManual(setL)} />
                <NumInput label="B_m" value={B_m} step={0.1} min={0.6} max={12} onChange={markManual(setB)} />
                <NumInput label="D_mm" value={D_mm} step={25} min={150} max={2000} onChange={markManual(setD)} />
                <NumInput label="SoilAbv" unit="m" value={soilAbove_m} step={0.1} min={0} max={6} onChange={markManual(setSoilAbove)} />
                <NumInput label="colB" unit="mm" value={colB_mm} step={25} min={150} max={2000} onChange={markManual(setColB)} />
                <NumInput label="colH" unit="mm" value={colH_mm} step={25} min={150} max={2000} onChange={markManual(setColH)} />
                <NumInput label="offX" unit="m" value={colOffsetX_m} step={0.05} onChange={markManual(setColOffX)} />
                <NumInput label="offZ" unit="m" value={colOffsetZ_m} step={0.05} onChange={markManual(setColOffZ)} />
                <NumInput label="Cover" unit="mm" value={cover_mm} step={5} min={40} max={100} onChange={markManual(setCover)} />
              </div>
            </div>

            <div className="border-t border-[#ECECEC] pt-1.5">
              <div className="text-[9.5px] font-bold text-slate-500 uppercase tracking-wider mb-1">Materials & Bars</div>
              <div className="grid grid-cols-3 gap-1.5">
                <SelectField label="fck (MPa)" value={fckVal} options={[20, 25, 30, 35, 40, 45].map((v) => ({ value: v, label: `M${v}` }))} onChange={markManual(setFck)} />
                <SelectField label="fy (MPa)" value={fyVal} options={[415, 500, 550].map((v) => ({ value: v, label: `Fe${v}` }))} onChange={markManual(setFy)} />
                <SelectField
                  label="Exposure"
                  value={exposure}
                  options={['Mild', 'Moderate', 'Severe'].map((v) => ({ value: v as ExposureCondition, label: v }))}
                  onChange={markManual(setExposure)}
                />
                <SelectField label="Bar ØX" value={barDiaX} options={[10, 12, 16, 20, 25].map((v) => ({ value: v, label: `T${v}` }))} onChange={markManual(setBarDiaX)} />
                <SelectField label="Bar ØZ" value={barDiaZ} options={[10, 12, 16, 20, 25].map((v) => ({ value: v, label: `T${v}` }))} onChange={markManual(setBarDiaZ)} />
                <div className="flex flex-col justify-end">
                  <div className="h-6 px-1.5 rounded bg-[#FAFAFA] border border-[#E5E5E5] flex items-center justify-between text-[9.5px] font-mono">
                    <span className="text-slate-500">SBC</span>
                    <span className="font-bold text-[#004A99]">{fmt(result.bearingCapacity.qAllowableUsed, 0)}</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </SectionCard>

        <SectionCard title="Unfactored Loads (IS 456 Table 18)" icon={<Compass className="w-3.5 h-3.5" />}>
          <div className="flex flex-col gap-1.5">
            <div className="grid grid-cols-[36px_1fr_1fr_1fr_1fr] gap-1 text-[9px] font-bold text-slate-500 uppercase text-center">
              <div className="text-left">Case</div>
              <div>P (kN)</div>
              <div>Mx</div>
              <div>Mz</div>
              <div>Hx</div>
            </div>
            {(
              [
                { tag: 'DL', state: dl, set: setDl },
                { tag: 'LL', state: ll, set: setLl },
              ] as const
            ).map(({ tag, state, set }) => (
              <div key={tag} className="grid grid-cols-[36px_1fr_1fr_1fr_1fr] gap-1 items-center">
                <span className="text-[10px] font-bold text-[#004A99] font-mono">{tag}</span>
                {(['P', 'Mx', 'Mz', 'Hx'] as const).map((k) => (
                  <input
                    key={k}
                    type="number"
                    step={k === 'P' ? 10 : 5}
                    value={state[k]}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      if (Number.isFinite(v)) {
                        set({ ...state, [k]: v });
                        setIsManualEdit(true);
                        setHasSyncedOnce(true);
                      }
                    }}
                    className="h-6 w-full px-1 text-[10px] font-mono bg-white border border-[#D1D1D1] rounded text-right focus:outline-none focus:border-[#004A99]"
                  />
                ))}
              </div>
            ))}
            {(
              [
                { tag: 'WLx', state: wlx, set: setWlx },
                { tag: 'ELx', state: elx, set: setElx },
              ] as const
            ).map(({ tag, state, set }) => (
              <div key={tag} className="grid grid-cols-[36px_1fr_1fr_1fr_1fr] gap-1 items-center">
                <span className="text-[10px] font-bold text-amber-700 font-mono">{tag}</span>
                <input
                  type="number"
                  step={10}
                  value={state.P}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) { set({ ...state, P: v }); setIsManualEdit(true); setHasSyncedOnce(true); }
                  }}
                  className="h-6 w-full px-1 text-[10px] font-mono bg-white border border-[#D1D1D1] rounded text-right focus:outline-none focus:border-[#004A99]"
                />
                <input
                  type="number"
                  step={5}
                  value={state.Mx}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) { set({ ...state, Mx: v }); setIsManualEdit(true); setHasSyncedOnce(true); }
                  }}
                  className="h-6 w-full px-1 text-[10px] font-mono bg-white border border-[#D1D1D1] rounded text-right focus:outline-none focus:border-[#004A99]"
                />
                <div className="h-6 flex items-center justify-center text-[9.5px] text-slate-300 font-mono">—</div>
                <input
                  type="number"
                  step={5}
                  value={state.Hx}
                  onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isFinite(v)) { set({ ...state, Hx: v }); setIsManualEdit(true); setHasSyncedOnce(true); }
                  }}
                  className="h-6 w-full px-1 text-[10px] font-mono bg-white border border-[#D1D1D1] rounded text-right focus:outline-none focus:border-[#004A99]"
                />
              </div>
            ))}
            <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-[#EFEFEF]">
              <NumInput label="DL Hz" unit="kN" value={dl.Hz} step={5} onChange={(v) => { setDl({ ...dl, Hz: v }); setIsManualEdit(true); setHasSyncedOnce(true); }} />
              <NumInput label="LL Hz" unit="kN" value={ll.Hz} step={5} onChange={(v) => { setLl({ ...ll, Hz: v }); setIsManualEdit(true); setHasSyncedOnce(true); }} />
            </div>
            <div className="text-[9px] text-slate-500 font-mono leading-snug pt-0.5">
              Gov SLS: <span className="text-slate-800 font-semibold">{result.governingSlsCombo}</span>
              <br />
              Gov ULS: <span className="text-slate-800 font-semibold">{result.governingUlsCombo}</span>
            </div>
          </div>
        </SectionCard>
      </div>

      {/* CENTER PANEL: Interactive SAFE Plan Canvas + BMD/SFD */}
      <div className="flex flex-col gap-2 min-w-0">
        <SectionCard
          title={viewMode === '3d' ? '3D Reinforcement Cage & Concrete Model' : `Plan View — ${pressureView} Bearing Pressure Contour`}
          icon={viewMode === '3d' ? <Box className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
          right={
            <div className="flex items-center gap-1.5 flex-wrap justify-end">
              <div className="inline-flex rounded border border-[#D1D1D1] overflow-hidden bg-white">
                <button
                  type="button"
                  onClick={() => setViewMode('2d')}
                  className={`px-2 py-0.5 text-[9.5px] font-bold cursor-pointer flex items-center gap-1 ${
                    viewMode === '2d' ? 'bg-[#004A99] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Layers className="w-2.5 h-2.5" />
                  2D Contour
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('3d')}
                  className={`px-2 py-0.5 text-[9.5px] font-bold border-l border-[#D1D1D1] cursor-pointer flex items-center gap-1 ${
                    viewMode === '3d' ? 'bg-[#004A99] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Box className="w-2.5 h-2.5" />
                  3D Cage
                </button>
              </div>
              {viewMode === '2d' && (
                <>
                  {(['SLS', 'ULS'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPressureView(m)}
                      className={`px-2 py-0.5 rounded text-[9.5px] font-bold border cursor-pointer ${
                        pressureView === m
                          ? 'bg-[#004A99] text-white border-[#004A99]'
                          : 'bg-white text-slate-600 border-[#D1D1D1] hover:bg-slate-50'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                  <span className="ml-0.5 text-[9.5px] font-mono text-slate-500">
                    {result.punchingShear.condition} ({result.punchingShear.activeSides}-sided)
                  </span>
                </>
              )}
            </div>
          }
        >
          {viewMode === '3d' ? (
            <div className="flex flex-col gap-1.5">
              <FoundationViewport3D
                height={380}
                title={`Pad ${selectedJointLabel} — ${fmt(L_m, 2)}×${fmt(B_m, 2)}×${fmtInt(D_mm)} mm`}
                scene={{
                  type: 'pad',
                  L_m,
                  B_m,
                  D_mm,
                  colB_mm,
                  colH_mm,
                  colOffsetX_m,
                  colOffsetZ_m,
                  pccOffset_m: 0.15,
                  pccThickness_mm: 100,
                  barDiaMm: Math.max(result.flexure.barsX.diaMm, result.flexure.barsZ.diaMm),
                  barSpacingMm: Math.min(result.flexure.barsX.spacingMm, result.flexure.barsZ.spacingMm),
                  coverMm: cover_mm,
                  starterBars: Math.max(4, result.bearingAndDowels.dowelCount),
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[9.5px] font-mono text-slate-600 px-1">
                <span>
                  X: <b>{fmtBar(result.flexure.barsX)}</b> · Z: <b>{fmtBar(result.flexure.barsZ)}</b> · Cover {fmtInt(cover_mm)} mm
                </span>
                <span>
                  Dowels: <b>{result.bearingAndDowels.dowelCount}-T{result.bearingAndDowels.dowelDiaMm}</b> · Concrete: <b>{fmt(result.quantities.concreteVol_m3, 2)} m³</b>
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="relative bg-[#FAFAFA] border border-[#E5E5E5] rounded overflow-hidden">
                <svg
                  ref={planSvgRef}
                  viewBox={`0 0 ${svgW} ${svgH}`}
              className="w-full h-auto block select-none cursor-crosshair"
              onMouseMove={(e) => {
                const rect = e.currentTarget.getBoundingClientRect();
                const sx = ((e.clientX - rect.left) / rect.width) * svgW;
                const sy = ((e.clientY - rect.top) / rect.height) * svgH;
                const { x, z } = svgToWorld(sx, sy);
                if (Math.abs(x) <= L_m / 2 && Math.abs(z) <= B_m / 2) {
                  setHoverPt({ x, z, q: sampleGridBilinear(gx, gz, press.qGrid, x, z) });
                } else {
                  setHoverPt(null);
                }
              }}
              onMouseLeave={() => setHoverPt(null)}
            >
              <defs>
                <pattern id="pad-uplift-hatch" width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                  <rect width="7" height="7" fill="#E2E8F0" />
                  <line x1="0" y1="0" x2="0" y2="7" stroke="#94A3B8" strokeWidth="1.5" />
                </pattern>
                <pattern id="pad-col-hatch" width="6" height="6" patternTransform="rotate(-45)" patternUnits="userSpaceOnUse">
                  <rect width="6" height="6" fill="#334155" />
                  <line x1="0" y1="0" x2="0" y2="6" stroke="#64748B" strokeWidth="1.2" />
                </pattern>
              </defs>

              {/* Soft grid backdrop */}
              <rect x={0} y={0} width={svgW} height={svgH} fill="#F8FAFC" />

              {/* Contour cells */}
              {Array.from({ length: Math.max(0, nzC) }, (_, iz) =>
                Array.from({ length: Math.max(0, nxC) }, (_, ix) => {
                  const qAvgCell =
                    0.25 * (press.qGrid[iz][ix] + press.qGrid[iz][ix + 1] + press.qGrid[iz + 1][ix] + press.qGrid[iz + 1][ix + 1]);
                  const x0 = gx[ix];
                  const z1 = gz[iz + 1];
                  const pt = worldToSvg(x0, z1);
                  return (
                    <rect
                      key={`${iz}-${ix}`}
                      x={pt.sx - 0.3}
                      y={pt.sy - 0.3}
                      width={cellW + 0.6}
                      height={cellH + 0.6}
                      fill={qAvgCell <= 0.01 ? 'url(#pad-uplift-hatch)' : sampleHeatColor(qAvgCell / qMaxPlot)}
                      fillOpacity={qAvgCell <= 0.01 ? 1 : 0.88}
                    />
                  );
                })
              )}

              {/* Footing outer border */}
              <rect
                x={ox - footW / 2}
                y={oz - footH / 2}
                width={footW}
                height={footH}
                fill="none"
                stroke="#0F172A"
                strokeWidth={2}
              />

              {/* Axes centerlines */}
              <line x1={ox - footW / 2 - 14} x2={ox + footW / 2 + 14} y1={oz} y2={oz} stroke="#64748B" strokeWidth={0.7} strokeDasharray="5 3" opacity={0.65} />
              <line x1={ox} x2={ox} y1={oz - footH / 2 - 14} y2={oz + footH / 2 + 14} stroke="#64748B" strokeWidth={0.7} strokeDasharray="5 3" opacity={0.65} />

              {/* Kern diamond |ex|/L + |ez|/B = 1/6 */}
              <polygon
                points={`${ox + (L_m / 6) * scale},${oz} ${ox},${oz - (B_m / 6) * scale} ${ox - (L_m / 6) * scale},${oz} ${ox},${oz + (B_m / 6) * scale}`}
                fill="rgba(255,255,255,0.16)"
                stroke="#FFFFFF"
                strokeWidth={1.6}
                strokeDasharray="4 2"
              />
              <polygon
                points={`${ox + (L_m / 6) * scale},${oz} ${ox},${oz - (B_m / 6) * scale} ${ox - (L_m / 6) * scale},${oz} ${ox},${oz + (B_m / 6) * scale}`}
                fill="none"
                stroke="#0F172A"
                strokeWidth={0.9}
                strokeDasharray="4 2"
              />

              {/* 1.0d dashed one-way shear lines */}
              {[
                { x: colOffsetX_m + colB_m / 2 + dx_m, axis: 'x' as const },
                { x: colOffsetX_m - colB_m / 2 - dx_m, axis: 'x' as const },
                { z: colOffsetZ_m + colH_m / 2 + dz_m, axis: 'z' as const },
                { z: colOffsetZ_m - colH_m / 2 - dz_m, axis: 'z' as const },
              ].map((ln, idx) => {
                if (ln.axis === 'x' && Math.abs(ln.x) < L_m / 2 - 0.01) {
                  const p = worldToSvg(ln.x, 0);
                  return <line key={idx} x1={p.sx} x2={p.sx} y1={oz - footH / 2} y2={oz + footH / 2} stroke="#0F766E" strokeWidth={1.5} strokeDasharray="6 3" />;
                }
                if (ln.axis === 'z' && Math.abs(ln.z) < B_m / 2 - 0.01) {
                  const p = worldToSvg(0, ln.z);
                  return <line key={idx} x1={ox - footW / 2} x2={ox + footW / 2} y1={p.sy} y2={p.sy} stroke="#0F766E" strokeWidth={1.5} strokeDasharray="6 3" />;
                }
                return null;
              })}

              {/* Truncated d/2 punching shear perimeter (active sides highlighted) */}
              {(() => {
                const pTL = worldToSvg(punchClip.xMin, punchClip.zMax);
                const pBR = worldToSvg(punchClip.xMax, punchClip.zMin);
                const strokeP = result.punchingShear.status === 'PASS' ? '#C026D3' : '#DC2626';
                return (
                  <g>
                    {!punchClip.openLeft && <line x1={pTL.sx} y1={pTL.sy} x2={pTL.sx} y2={pBR.sy} stroke={strokeP} strokeWidth={2.5} strokeDasharray="5 2" />}
                    {!punchClip.openRight && <line x1={pBR.sx} y1={pTL.sy} x2={pBR.sx} y2={pBR.sy} stroke={strokeP} strokeWidth={2.5} strokeDasharray="5 2" />}
                    {!punchClip.openTop && <line x1={pTL.sx} y1={pTL.sy} x2={pBR.sx} y2={pTL.sy} stroke={strokeP} strokeWidth={2.5} strokeDasharray="5 2" />}
                    {!punchClip.openBottom && <line x1={pTL.sx} y1={pBR.sy} x2={pBR.sx} y2={pBR.sy} stroke={strokeP} strokeWidth={2.5} strokeDasharray="5 2" />}
                    <text x={pBR.sx + 4} y={pTL.sy + 9} fontSize={8.5} fontFamily="monospace" fontWeight={700} fill={strokeP} paintOrder="stroke" stroke="white" strokeWidth={2.5}>
                      d/2 ({result.punchingShear.activeSides}S)
                    </text>
                  </g>
                );
              })()}

              {/* Column footprint */}
              <rect
                x={colCenter.sx - (colB_m * scale) / 2}
                y={colCenter.sy - (colH_m * scale) / 2}
                width={colB_m * scale}
                height={colH_m * scale}
                fill="url(#pad-col-hatch)"
                stroke="#FFFFFF"
                strokeWidth={1.6}
              />
              <rect
                x={colCenter.sx - (colB_m * scale) / 2}
                y={colCenter.sy - (colH_m * scale) / 2}
                width={colB_m * scale}
                height={colH_m * scale}
                fill="none"
                stroke="#0F172A"
                strokeWidth={0.9}
              />
              <text x={colCenter.sx} y={colCenter.sy + 3} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="white" paintOrder="stroke" stroke="#0F172A" strokeWidth={2}>
                {fmtInt(colB_mm)}×{fmtInt(colH_mm)}
              </text>

              {/* Eccentricity vector & load point */}
              <line x1={ox} y1={oz} x2={eccDot.sx} y2={eccDot.sy} stroke={insideKern ? '#10B981' : '#EF4444'} strokeWidth={1.6} />
              <circle
                cx={Math.max(ox - footW / 2 - 12, Math.min(ox + footW / 2 + 12, eccDot.sx))}
                cy={Math.max(oz - footH / 2 - 12, Math.min(oz + footH / 2 + 12, eccDot.sy))}
                r={5}
                fill={insideKern ? '#10B981' : '#EF4444'}
                stroke="#FFFFFF"
                strokeWidth={1.6}
              />

              {/* Dimension lines */}
              <g stroke="#334155" strokeWidth={1} fill="#0F172A" fontSize={10} fontFamily="monospace">
                {/* Bottom L dimension */}
                <line x1={ox - footW / 2} x2={ox + footW / 2} y1={oz + footH / 2 + 24} y2={oz + footH / 2 + 24} />
                <line x1={ox - footW / 2} x2={ox - footW / 2} y1={oz + footH / 2 + 4} y2={oz + footH / 2 + 30} strokeDasharray="2 2" opacity={0.6} />
                <line x1={ox + footW / 2} x2={ox + footW / 2} y1={oz + footH / 2 + 4} y2={oz + footH / 2 + 30} strokeDasharray="2 2" opacity={0.6} />
                <rect x={ox - 34} y={oz + footH / 2 + 16} width={68} height={15} fill="#F8FAFC" stroke="none" />
                <text x={ox} y={oz + footH / 2 + 27} textAnchor="middle" stroke="none" fontWeight={700}>
                  L = {fmt(L_m, 2)} m
                </text>
                {/* Right B dimension */}
                <line x1={ox + footW / 2 + 24} x2={ox + footW / 2 + 24} y1={oz - footH / 2} y2={oz + footH / 2} />
                <line x1={ox + footW / 2 + 4} x2={ox + footW / 2 + 30} y1={oz - footH / 2} y2={oz - footH / 2} strokeDasharray="2 2" opacity={0.6} />
                <line x1={ox + footW / 2 + 4} x2={ox + footW / 2 + 30} y1={oz + footH / 2} y2={oz + footH / 2} strokeDasharray="2 2" opacity={0.6} />
                <g transform={`translate(${ox + footW / 2 + 34},${oz}) rotate(-90)`}>
                  <rect x={-34} y={-11} width={68} height={14} fill="#F8FAFC" stroke="none" />
                  <text x={0} y={0} textAnchor="middle" stroke="none" fontWeight={700}>
                    B = {fmt(B_m, 2)} m
                  </text>
                </g>
              </g>

              {/* Corner labels */}
              {[
                { x: -L_m / 2, z: B_m / 2, q: press.qGrid[nzC]?.[0] ?? 0, dx: 5, dy: 12, anchor: 'start' as const },
                { x: L_m / 2, z: B_m / 2, q: press.qGrid[nzC]?.[nxC] ?? 0, dx: -5, dy: 12, anchor: 'end' as const },
                { x: -L_m / 2, z: -B_m / 2, q: press.qGrid[0]?.[0] ?? 0, dx: 5, dy: -5, anchor: 'start' as const },
                { x: L_m / 2, z: -B_m / 2, q: press.qGrid[0]?.[nxC] ?? 0, dx: -5, dy: -5, anchor: 'end' as const },
              ].map((c, idx) => {
                const pt = worldToSvg(c.x, c.z);
                return (
                  <text
                    key={idx}
                    x={pt.sx + c.dx}
                    y={pt.sy + c.dy}
                    textAnchor={c.anchor}
                    fontSize={9}
                    fontFamily="monospace"
                    fontWeight={700}
                    fill="#0F172A"
                    paintOrder="stroke"
                    stroke="white"
                    strokeWidth={2.8}
                  >
                    {fmt(c.q, 0)} kPa
                  </text>
                );
              })}

              {/* Hover crosshair */}
              {hoverPt && (
                <g pointerEvents="none">
                  <circle cx={worldToSvg(hoverPt.x, hoverPt.z).sx} cy={worldToSvg(hoverPt.x, hoverPt.z).sy} r={4} fill="white" stroke="#0F172A" strokeWidth={1.5} />
                </g>
              )}

              {/* Axis Triad */}
              <g transform="translate(26, 352)" fontFamily="monospace" fontSize={8.5} fontWeight={700}>
                <line x1={0} y1={0} x2={22} y2={0} stroke="#004A99" strokeWidth={1.6} />
                <text x={25} y={3} fill="#004A99">X</text>
                <line x1={0} y1={0} x2={0} y2={-22} stroke="#0F766E" strokeWidth={1.6} />
                <text x={-3} y={-25} fill="#0F766E">Z</text>
              </g>
            </svg>

            {hoverPt && (
              <div className="absolute top-2 left-2 px-2 py-1 rounded bg-slate-900/90 text-white text-[10px] font-mono pointer-events-none shadow">
                x={fmt(hoverPt.x, 2)}m · z={fmt(hoverPt.z, 2)}m · q={fmt(hoverPt.q, 1)} kPa
              </div>
            )}

            <div className="absolute top-2 right-2 px-2 py-1 rounded bg-white/90 border border-[#D1D1D1] text-[9px] font-mono text-slate-700">
              ex={fmt(press.ex_m * 1000, 0)}mm · ez={fmt(press.ez_m * 1000, 0)}mm · kern={fmt(press.kernRatio, 3)}{' '}
              <span className={insideKern ? 'text-emerald-700 font-bold' : 'text-rose-700 font-bold'}>
                ({insideKern ? '≤1/6' : '>1/6'})
              </span>
            </div>
          </div>

          <ColorBarLegend
            min={0}
            max={qMaxPlot}
            unit="kPa"
            limitValue={qLimitMarker}
            limitLabel={pressureView === 'SLS' ? 'Gross SBC' : undefined}
          />

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5 text-[9.5px] text-slate-600">
            <span className="flex items-center gap-1"><span className="w-3 border-t-2 border-dashed border-slate-700" />Kern (1/6)</span>
            <span className="flex items-center gap-1"><span className="w-3 border-t-2 border-dashed border-teal-700" />1.0d 1-Way Shear</span>
            <span className="flex items-center gap-1"><span className="w-3 border-t-2 border-dashed border-fuchsia-600" />d/2 Punching ({result.punchingShear.activeSides}-S)</span>
            <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-emerald-500 border border-white" />Load Point</span>
            <span className="flex items-center gap-1"><span className="w-3 h-2.5 bg-slate-200 border border-slate-400" />Uplift (q=0)</span>
            <span className="ml-auto font-mono text-slate-500">dx={fmtInt(result.geometry.dx_mm)} · dz={fmtInt(result.geometry.dz_mm)} mm</span>
          </div>
            </>
          )}
        </SectionCard>

        {/* 1D BMD & SFD Profiles */}
        <SectionCard
          title="Section Bending Moment & Shear Profiles (ULS)"
          icon={<Ruler className="w-3.5 h-3.5" />}
          right={
            <div className="flex items-center gap-1">
              {(['X', 'Z'] as const).map((ax) => (
                <button
                  key={ax}
                  type="button"
                  onClick={() => setChartAxis(ax)}
                  className={`px-2 py-0.5 rounded text-[9.5px] font-bold border cursor-pointer ${
                    chartAxis === ax
                      ? 'bg-[#004A99] text-white border-[#004A99]'
                      : 'bg-white text-slate-600 border-[#D1D1D1]'
                  }`}
                >
                  Axis {ax}
                </button>
              ))}
            </div>
          }
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
            <ProfileDiagramSvg data={profileData} title={`BMD along ${chartAxis} (Mu, kNm)`} mode="moment" markers={profileMarkers} />
            <ProfileDiagramSvg data={profileData} title={`SFD along ${chartAxis} (Vu, kN)`} mode="shear" markers={profileMarkers} />
          </div>
          <div className="mt-1.5 text-[9.5px] font-mono text-slate-500 flex items-center justify-between">
            <span>Scale: {fmt(maxDim, 2)} m max span · Peak MuX={fmt(result.flexure.Mux_kNm, 1)} kNm · MuZ={fmt(result.flexure.Muz_kNm, 1)} kNm</span>
            <span>VuX={fmt(result.oneWayShear.VuX_kN, 1)} kN · VuZ={fmt(result.oneWayShear.VuZ_kN, 1)} kN</span>
          </div>
        </SectionCard>
      </div>

      {/* RIGHT PANEL: KPI Cards, Checks & BBS */}
      <div className="flex flex-col gap-2 min-w-0">
        <div className="grid grid-cols-2 gap-1.5">
          <KpiTile
            label="qMax vs Gross SBC"
            value={`${fmt(result.slsPressure.qMax, 1)} kPa`}
            sub={`Allow ${fmt(sbcGross, 1)} (${fmt((result.slsPressure.qMax / Math.max(1, sbcGross)) * 100, 0)}%)`}
            status={qStatus}
          />
          <KpiTile
            label="Contact Area %"
            value={`${fmt(contactPct, 1)}%`}
            sub={result.slsPressure.isPartialContact ? 'Partial contact' : 'Full base contact'}
            status={contactPct < 50 ? 'FAIL' : contactPct < 80 ? 'WARN' : 'PASS'}
          />
          <KpiTile
            label="Settlement (IS 8009)"
            value={`${fmt(result.settlement.totalSettlement_mm, 1)} mm`}
            sub={`Limit ${fmt(result.settlement.permissible_mm, 0)} mm`}
            status={result.settlement.status}
          />
          <KpiTile
            label="Sliding FOS"
            value={result.stability.fosSlideMin > 50 ? '>50' : fmt(result.stability.fosSlideMin, 2)}
            sub={`Req ≥ ${fmt(result.stability.fosSlideReq, 2)}`}
            status={result.stability.slideStatus}
          />
          <KpiTile
            label="Overturning FOS"
            value={otMin > 50 ? '>50' : fmt(otMin, 2)}
            sub={`X:${result.stability.fosOverturnXMin > 50 ? '>50' : fmt(result.stability.fosOverturnXMin, 1)} Z:${result.stability.fosOverturnZMin > 50 ? '>50' : fmt(result.stability.fosOverturnZMin, 1)}`}
            status={result.stability.overturnStatus}
          />
          <KpiTile
            label="Crack Width (Annex F)"
            value={`${fmt(maxCrack, 3)} mm`}
            sub={`Limit ${fmt(result.crackWidth.limit_mm, 2)} mm`}
            status={result.crackWidth.status}
          />
          <KpiTile
            label="Ast X / Z & Band"
            value={`${fmtBar(result.flexure.barsX)}`}
            sub={
              result.flexure.centralBandAxis !== 'None' && result.flexure.centralBandBars
                ? `Z: ${fmtBar(result.flexure.centralBandBars)} (${fmt(result.flexure.centralBandFraction * 100, 0)}% CB)`
                : `Z: ${fmtBar(result.flexure.barsZ)}`
            }
            accent
          />
          <KpiTile
            label="Dowels & Ld"
            value={`${result.bearingAndDowels.dowelCount} - T${result.bearingAndDowels.dowelDiaMm}`}
            sub={`Ld ${fmtInt(Math.max(result.developmentLength.LdX_mm, result.developmentLength.LdZ_mm))}mm · ${result.developmentLength.statusX === 'PASS' && result.developmentLength.statusZ === 'PASS' ? 'OK' : 'SHORT'}`}
            status={result.bearingAndDowels.status === 'PASS' && result.developmentLength.statusX === 'PASS' && result.developmentLength.statusZ === 'PASS' ? 'PASS' : 'FAIL'}
          />
        </div>

        {/* Punching quick strip */}
        <SectionCard
          title="Punching & Flexure Details"
          right={<StatusBadge status={result.punchingShear.status} label={`Punch ${fmt(result.punchingShear.ratio, 2)}`} />}
        >
          <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10px] font-mono">
            <div className="text-slate-500">Perimeter b0:</div>
            <div className="text-right font-semibold">{fmtInt(result.punchingShear.b0_mm)} mm ({result.punchingShear.activeSides}S)</div>
            <div className="text-slate-500">τv / ks·τc':</div>
            <div className="text-right font-semibold">{fmt(result.punchingShear.tauV_MPa, 2)} / {fmt(result.punchingShear.limit_MPa, 2)} MPa</div>
            <div className="text-slate-500">Ast req X / Z:</div>
            <div className="text-right font-semibold">{fmtInt(result.flexure.astReqX_mm2)} / {fmtInt(result.flexure.astReqZ_mm2)} mm²</div>
            {result.flexure.centralBandAxis !== 'None' && result.flexure.outerBandBars && (
              <>
                <div className="text-slate-500">Outer band ({result.flexure.centralBandAxis}):</div>
                <div className="text-right font-semibold">{fmtBar(result.flexure.outerBandBars)}</div>
              </>
            )}
            <div className="text-slate-500">Hooked Avail X/Z:</div>
            <div className="text-right font-semibold">{fmtInt(result.developmentLength.hookedAvailX_mm)} / {fmtInt(result.developmentLength.hookedAvailZ_mm)} mm</div>
          </div>
        </SectionCard>

        <ChecksTable checks={result.checks} />

        <BbsSummaryCard
          rows={result.bbsRows}
          concreteVol_m3={result.quantities.concreteVol_m3}
          excavationVol_m3={result.quantities.excavationVol_m3}
          formworkArea_m2={result.quantities.formworkArea_m2}
          rebarWeightKg={result.quantities.rebarWeightKg}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. COMBINED & STRAP FOOTING VIEW (2-Col Combined + Property-Line Strap)
// ---------------------------------------------------------------------------

export interface CombinedStrapViewProps {
  initialCol1?: Partial<CombinedColumnSpec>;
  initialCol2?: Partial<CombinedColumnSpec>;
  fck?: number;
  fy?: number;
  depthMm?: number;
  soil: SoilProfileParams;
  onSoilChange?: (next: SoilProfileParams) => void;
  supportOptions?: SupportJointOption[];
  onExportTakeoff?: (payload: FoundationTakeoffPayload) => void;
}

export function CombinedStrapView({
  initialCol1,
  initialCol2,
  fck = 25,
  fy = 500,
  depthMm = 600,
  soil,
  supportOptions,
  onExportTakeoff,
}: CombinedStrapViewProps) {
  const [mode, setMode] = useState<'combined' | 'strap'>('combined');
  const [col1, setCol1] = useState<CombinedColumnSpec>({
    id: initialCol1?.id ?? 'C1',
    colB_mm: initialCol1?.colB_mm ?? 400,
    colH_mm: initialCol1?.colH_mm ?? 400,
    P_kN: initialCol1?.P_kN ?? 700,
    Mx_kNm: initialCol1?.Mx_kNm ?? 25,
    Mz_kNm: initialCol1?.Mz_kNm ?? 0,
    Hx_kN: initialCol1?.Hx_kN ?? 0,
    Hz_kN: initialCol1?.Hz_kN ?? 0,
  });
  const [col2, setCol2] = useState<CombinedColumnSpec>({
    id: initialCol2?.id ?? 'C2',
    colB_mm: initialCol2?.colB_mm ?? 450,
    colH_mm: initialCol2?.colH_mm ?? 450,
    P_kN: initialCol2?.P_kN ?? 1100,
    Mx_kNm: initialCol2?.Mx_kNm ?? -15,
    Mz_kNm: initialCol2?.Mz_kNm ?? 0,
    Hx_kN: initialCol2?.Hx_kN ?? 0,
    Hz_kN: initialCol2?.Hz_kN ?? 0,
  });
  const [colSpacing_m, setSpacing] = useState(4.0);
  const [soilAbove_m, setSoilAbove] = useState(1.0);
  const [fckVal, setFck] = useState(Math.max(15, fck || 25));
  const [fyVal, setFy] = useState(Math.max(250, fy || 500));
  const [cover_mm, setCover] = useState(50);

  // Combined-specific state
  const [leftOH, setLeftOH] = useState(0.5);
  const [rightOH, setRightOH] = useState(1.2);
  const [combB, setCombB] = useState(2.2);
  const [combD, setCombD] = useState(Math.max(400, depthMm || 600));
  const [barDiaX, setBarDiaX] = useState(16);
  const [barDiaZ, setBarDiaZ] = useState(12);
  const [exposure, setExposure] = useState<ExposureCondition>('Moderate');
  const [combHover, setCombHover] = useState<{ x: number; z: number; q: number } | null>(null);

  // Strap-specific state
  const [pad1L, setPad1L] = useState(1.8);
  const [pad1B, setPad1B] = useState(2.8);
  const [pad1D, setPad1D] = useState(500);
  const [pad2L, setPad2L] = useState(2.4);
  const [pad2B, setPad2B] = useState(2.4);
  const [pad2D, setPad2D] = useState(500);
  const [strapW, setStrapW] = useState(500);
  const [strapD, setStrapD] = useState(900);

  // Live structural model column picker state
  const [pickCol1Id, setPickCol1Id] = useState<string>(() => supportOptions?.[0]?.id ?? '');
  const [pickCol2Id, setPickCol2Id] = useState<string>(
    () => supportOptions?.[1]?.id ?? supportOptions?.[0]?.id ?? ''
  );
  const [loadedModelFlash, setLoadedModelFlash] = useState(false);
  const [isManualEdit, setIsManualEdit] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [hasSyncedOnce, setHasSyncedOnce] = useState(false);
  const [optBanner, setOptBanner] = useState<{ text: string; tone: 'pass' | 'fail' } | null>(null);
  const planSvgRef = useRef<SVGSVGElement | null>(null);

  const markManual = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
  };

  useEffect(() => {
    if (!supportOptions || supportOptions.length === 0) return;
    setPickCol1Id((prev) =>
      prev && supportOptions.some((o) => o.id === prev) ? prev : supportOptions[0].id
    );
    setPickCol2Id((prev) =>
      prev && supportOptions.some((o) => o.id === prev)
        ? prev
        : (supportOptions[1]?.id ?? supportOptions[0].id)
    );
  }, [supportOptions]);

  const combInput: CombinedFootingInput = useMemo(
    () => ({
      col1,
      col2,
      colSpacing_m,
      leftOverhang_m: leftOH,
      rightOverhang_m: rightOH,
      B_m: combB,
      D_mm: combD,
      soilAbove_m,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      cover_mm,
      barDiaX_mm: barDiaX,
      barDiaZ_mm: barDiaZ,
      exposureCondition: exposure,
      soil,
    }),
    [col1, col2, colSpacing_m, leftOH, rightOH, combB, combD, soilAbove_m, fckVal, fyVal, cover_mm, barDiaX, barDiaZ, exposure, soil]
  );

  const strapInput: StrapFootingInput = useMemo(
    () => ({
      col1,
      col2,
      colSpacing_m,
      pad1L_m: pad1L,
      pad1B_m: pad1B,
      pad1D_mm: pad1D,
      pad2L_m: pad2L,
      pad2B_m: pad2B,
      pad2D_mm: pad2D,
      strapWidth_mm: strapW,
      strapDepth_mm: strapD,
      soilAbove_m,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      cover_mm,
      soil,
    }),
    [col1, col2, colSpacing_m, pad1L, pad1B, pad1D, pad2L, pad2B, pad2D, strapW, strapD, soilAbove_m, fckVal, fyVal, cover_mm, soil]
  );

  const combRes = useMemo(() => designCombinedFootingIS456(combInput), [combInput]);
  const strapRes = useMemo(() => designStrapFootingIS456(strapInput), [strapInput]);

  const buildCombinedTakeoffPayload = (
    res: ReturnType<typeof designCombinedFootingIS456>,
    curFck: number,
    manualFlag: boolean,
    silent: boolean
  ): FoundationTakeoffPayload => {
    const L = res.geometry.L_m;
    const B = res.geometry.B_m;
    const Dm = res.geometry.D_mm / 1000;
    const fw = 2 * (L + B) * Dm;
    const pcc = (L + 0.3) * (B + 0.3) * 0.1;
    const bbsRows = mapBbsToReport(res.bbsRows, `Combined ${col1.id}-${col2.id}`);
    const boqRows = buildShallowBoqRows({
      memberLabel: `Combined Footing (${col1.id}-${col2.id})`,
      fck_MPa: curFck,
      fy_MPa: fyVal,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      rebarWeightKg: res.quantities.rebarWeightKg,
      formworkArea_m2: fw,
      pccVol_m3: pcc,
    });
    const maxDia = Math.max(res.flexure.barsXTop.diaMm, res.flexure.barsXBot.diaMm);
    const sbcUsed = Number(res.bearingCapacity.qAllowableUsed.toFixed(1));
    const maxPunch = res.punchingCol1.ratio >= res.punchingCol2.ratio ? res.punchingCol1 : res.punchingCol2;
    return {
      module: `Combined Footing (${col1.id}-${col2.id})`,
      moduleKey: 'Combined',
      foundationTypeLabel: `IS 456 Combined Footing (${col1.id}-${col2.id})`,
      designStatus: res.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      formworkArea_m2: fw,
      rebarWeightKg: res.quantities.rebarWeightKg,
      pccVol_m3: pcc,
      summary: `${fmt(L, 2)}×${fmt(B, 2)}×${fmtInt(res.geometry.D_mm)} mm M${curFck} (${res.overallStatus}${manualFlag ? ', Manual' : ''})`,
      boqRows,
      bbsRows,
      keyDimensions: [
        { label: 'Plan Size (L × B)', value: `${fmt(L, 2)} × ${fmt(B, 2)} m` },
        { label: 'Depth (D)', value: `${fmtInt(res.geometry.D_mm)} mm` },
        { label: 'Col Spacing / OH', value: `S=${fmt(colSpacing_m, 2)}m · L=${fmt(res.geometry.leftOverhang_m, 2)} R=${fmt(res.geometry.rightOverhang_m, 2)}m` },
        { label: 'Top X (Hogging)', value: fmtBar(res.flexure.barsXTop) },
        { label: 'Bot X (Sagging)', value: fmtBar(res.flexure.barsXBot) },
        { label: 'Grades', value: `M${curFck} / Fe${fyVal}` },
      ],
      checksSummary: res.checks.slice(0, 16).map((c) => {
        const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
        return { label: c.name, demand: `${fmt(c.demand, dec)} ${c.unit}`, limit: `${fmt(c.capacity, dec)} ${c.unit}`, status: c.status };
      }),
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fyVal,
        sbcKPa: sbcUsed,
        depthMm: Math.round(res.geometry.D_mm),
        maxPressureKPa: Number(res.slsPressure.qMax.toFixed(1)),
        maxSettlementMm: Number(res.settlement.totalSettlement_mm.toFixed(1)),
        punchingStressMPa: Number(maxPunch.tauV_MPa.toFixed(2)),
        punchingLimitMPa: Number(maxPunch.limit_MPa.toFixed(2)),
        rebarDiaMm: maxDia,
        mainSteelText: `Top X: ${fmtBar(res.flexure.barsXTop)}, Bot X: ${fmtBar(res.flexure.barsXBot)}`,
      },
      modelSync: {
        foundationType: 'Strip',
        stripWidthM: B,
        depthMm: Math.round(res.geometry.D_mm),
        fck: curFck,
        rebarDia: maxDia,
        sbc: sbcUsed,
      },
    };
  };

  const buildStrapTakeoffPayload = (
    res: ReturnType<typeof designStrapFootingIS456>,
    p1L: number, p1B: number, p1D: number,
    p2L: number, p2B: number, p2D: number,
    sw: number, sd: number, curFck: number,
    manualFlag: boolean,
    silent: boolean
  ): FoundationTakeoffPayload => {
    const bbsRows = mapBbsToReport(res.bbsRows, `Strap ${col1.id}-${col2.id}`);
    const fw =
      2 * (p1L + p1B) * (p1D / 1000) +
      2 * (p2L + p2B) * (p2D / 1000) +
      2 * Math.max(0.5, colSpacing_m - p1L / 2 - p2L / 2) * (sd / 1000);
    const pcc = ((p1L + 0.3) * (p1B + 0.3) + (p2L + 0.3) * (p2B + 0.3)) * 0.1;
    const boqRows = buildShallowBoqRows({
      memberLabel: `Strap Footing (${col1.id}-${col2.id})`,
      fck_MPa: curFck,
      fy_MPa: fyVal,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      rebarWeightKg: res.quantities.rebarWeightKg,
      formworkArea_m2: fw,
      pccVol_m3: pcc,
    });
    const maxDia = Math.max(res.strapBeam.topBarDiaMm, res.strapBeam.botBarDiaMm);
    return {
      module: `Strap Footing (${col1.id}-${col2.id})`,
      moduleKey: 'Strap',
      foundationTypeLabel: `IS 456 Strap Footing (${col1.id}-${col2.id})`,
      designStatus: res.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      formworkArea_m2: fw,
      rebarWeightKg: res.quantities.rebarWeightKg,
      pccVol_m3: pcc,
      summary: `P1 ${fmt(p1L, 2)}×${fmt(p1B, 2)} + P2 ${fmt(p2L, 2)}×${fmt(p2B, 2)} + Strap ${sw}×${sd} M${curFck} (${res.overallStatus}${manualFlag ? ', Manual' : ''})`,
      boqRows,
      bbsRows,
      keyDimensions: [
        { label: 'Pad 1 (Exterior)', value: `${fmt(p1L, 2)} × ${fmt(p1B, 2)} × ${fmtInt(p1D)} mm` },
        { label: 'Pad 2 (Interior)', value: `${fmt(p2L, 2)} × ${fmt(p2B, 2)} × ${fmtInt(p2D)} mm` },
        { label: 'Strap Beam', value: `${fmtInt(sw)} × ${fmtInt(sd)} mm` },
        { label: 'Strap Top / Bot', value: `${res.strapBeam.topBarCount}-T${res.strapBeam.topBarDiaMm} / ${res.strapBeam.botBarCount}-T${res.strapBeam.botBarDiaMm}` },
        { label: 'Strap Stirrups', value: `${res.strapBeam.stirrups.legs}L-T${res.strapBeam.stirrups.diaMm}@${res.strapBeam.stirrups.spacingMm}` },
        { label: 'Grades', value: `M${curFck} / Fe${fyVal}` },
      ],
      checksSummary: res.checks.slice(0, 16).map((c) => {
        const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
        return { label: c.name, demand: `${fmt(c.demand, dec)} ${c.unit}`, limit: `${fmt(c.capacity, dec)} ${c.unit}`, status: c.status };
      }),
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fyVal,
        sbcKPa: Number(Math.min(res.bearingCapacityPad1.qAllowableUsed, res.bearingCapacityPad2.qAllowableUsed).toFixed(1)),
        depthMm: Math.max(p1D, p2D, sd),
        maxPressureKPa: Number(Math.max(res.equilibrium.q1_sls_kPa, res.equilibrium.q2_sls_kPa).toFixed(1)),
        rebarDiaMm: maxDia,
        mainSteelText: `Strap: ${res.strapBeam.topBarCount}-T${res.strapBeam.topBarDiaMm} top, ${res.strapBeam.botBarCount}-T${res.strapBeam.botBarDiaMm} bot`,
      },
      modelSync: {
        foundationType: 'Strip',
        stripWidthM: Math.max(p1B, p2B),
        depthMm: Math.max(p1D, p2D, sd),
        fck: curFck,
        rebarDia: maxDia,
      },
    };
  };

  const onExportCombStrapRef = useRef(onExportTakeoff);
  onExportCombStrapRef.current = onExportTakeoff;
  const prevCombStrapModeRef = useRef(mode);
  const lastCombStrapSyncSigRef = useRef<string>('');
  useEffect(() => {
    if (prevCombStrapModeRef.current !== mode) {
      prevCombStrapModeRef.current = mode;
      return;
    }
    if (!onExportCombStrapRef.current || !autoSync || (!isManualEdit && !hasSyncedOnce)) return;
    const payload =
      mode === 'combined'
        ? buildCombinedTakeoffPayload(combRes, fckVal, isManualEdit, true)
        : buildStrapTakeoffPayload(strapRes, pad1L, pad1B, pad1D, pad2L, pad2B, pad2D, strapW, strapD, fckVal, isManualEdit, true);
    const sig = JSON.stringify(payload);
    if (sig === lastCombStrapSyncSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastCombStrapSyncSigRef.current = sig;
      onExportCombStrapRef.current?.(payload);
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSync, isManualEdit, hasSyncedOnce, mode, combRes, strapRes, fckVal]);

  const handleOptimizeCoG = () => {
    const before = `${fmt(combRes.geometry.L_m, 2)}×${fmt(combRes.geometry.B_m, 2)}×${fmtInt(combD)} (${combRes.overallStatus})`;
    const opt = optimizeCombinedFootingLayout(combInput);
    const nextB = Number(opt.geometry.B_m.toFixed(2));
    const nextD = Math.round(opt.geometry.D_mm);
    const nextL = Number(opt.geometry.L_m.toFixed(2));
    const nextFck = opt.optimizedParams?.fck_MPa ?? fckVal;
    const nextDiaX = opt.optimizedParams?.barDiaX_mm ?? barDiaX;
    const nextDiaZ = opt.optimizedParams?.barDiaZ_mm ?? barDiaZ;
    setLeftOH(Number(opt.geometry.leftOverhang_m.toFixed(2)));
    setRightOH(Number(opt.geometry.rightOverhang_m.toFixed(2)));
    setCombB(nextB);
    setCombD(nextD);
    setFck(nextFck);
    setBarDiaX(nextDiaX);
    setBarDiaZ(nextDiaZ);
    setIsManualEdit(false);
    setHasSyncedOnce(true);

    const failing = opt.checks.filter((c) => c.status === 'FAIL').map((c) => c.name);
    setOptBanner(
      opt.overallStatus === 'PASS'
        ? { tone: 'pass', text: `${before} → ${fmt(nextL, 2)}×${fmt(nextB, 2)}×${fmtInt(nextD)} M${nextFck} (PASS)` }
        : { tone: 'fail', text: `Still failing: ${failing.slice(0, 3).join(', ') || 'check loads/SBC'}. Consider Raft or Piles.` }
    );

    if (onExportTakeoff) {
      onExportTakeoff(buildCombinedTakeoffPayload(opt, nextFck, false, false));
    }
  };

  const handleOptimizeStrap = () => {
    const before = `P1 ${fmt(pad1L, 1)}×${fmt(pad1B, 1)} / P2 ${fmt(pad2L, 1)}×${fmt(pad2B, 1)} (${strapRes.overallStatus})`;
    const opt = optimizeStrapFootingIS456(strapInput);
    const op = opt.optimizedParams;
    const nextFck = op?.fck_MPa ?? fckVal;
    const p1L = op?.pad1L_m ?? pad1L;
    const p1B = op?.pad1B_m ?? pad1B;
    const p1D = op?.pad1D_mm ?? pad1D;
    const p2L = op?.pad2L_m ?? pad2L;
    const p2B = op?.pad2B_m ?? pad2B;
    const p2D = op?.pad2D_mm ?? pad2D;
    const sw = op?.strapWidth_mm ?? strapW;
    const sd = op?.strapDepth_mm ?? strapD;
    setPad1L(p1L);
    setPad1B(p1B);
    setPad1D(p1D);
    setPad2L(p2L);
    setPad2B(p2B);
    setPad2D(p2D);
    setStrapW(sw);
    setStrapD(sd);
    setFck(nextFck);
    setIsManualEdit(false);
    setHasSyncedOnce(true);

    const failing = opt.checks.filter((c) => c.status === 'FAIL').map((c) => c.name);
    setOptBanner(
      opt.overallStatus === 'PASS'
        ? { tone: 'pass', text: `${before} → P1 ${fmt(p1L, 2)}×${fmt(p1B, 2)}, P2 ${fmt(p2L, 2)}×${fmt(p2B, 2)}, Strap ${sw}×${sd} (PASS)` }
        : { tone: 'fail', text: `Still failing: ${failing.slice(0, 3).join(', ') || 'check loads/SBC'}. Consider Combined/Raft.` }
    );

    if (onExportTakeoff) {
      onExportTakeoff(buildStrapTakeoffPayload(opt, p1L, p1B, p1D, p2L, p2B, p2D, sw, sd, nextFck, false, false));
    }
  };

  const handleLoadPairFromModel = () => {
    if (!supportOptions || supportOptions.length === 0) return;
    const o1 = supportOptions.find((o) => o.id === pickCol1Id) ?? supportOptions[0];
    const o2 =
      supportOptions.find((o) => o.id === pickCol2Id) ??
      supportOptions[1] ??
      supportOptions[0];
    if (o1) {
      setCol1((prev) => ({
        ...prev,
        id: o1.id,
        P_kN: Math.round(o1.P_kN),
        Mx_kNm: Number((o1.Mx_kNm ?? 0).toFixed(1)),
        Mz_kNm: Number((o1.Mz_kNm ?? 0).toFixed(1)),
        Hx_kN: Number((o1.Hx_kN ?? 0).toFixed(1)),
        Hz_kN: Number((o1.Hz_kN ?? 0).toFixed(1)),
      }));
    }
    if (o2) {
      setCol2((prev) => ({
        ...prev,
        id: o2.id,
        P_kN: Math.round(o2.P_kN),
        Mx_kNm: Number((o2.Mx_kNm ?? 0).toFixed(1)),
        Mz_kNm: Number((o2.Mz_kNm ?? 0).toFixed(1)),
        Hx_kN: Number((o2.Hx_kN ?? 0).toFixed(1)),
        Hz_kN: Number((o2.Hz_kN ?? 0).toFixed(1)),
      }));
    }
    if (o1 && o2 && o1.id !== o2.id) {
      const c1 = parseCoordFromOptionLabel(o1.label);
      const c2 = parseCoordFromOptionLabel(o2.label);
      if (c1 && c2) {
        const dist = Math.hypot(c2.x - c1.x, c2.z - c1.z);
        if (dist >= 0.8 && dist <= 12.0) {
          setSpacing(Number((Math.round(dist * 20) / 20).toFixed(2)));
        }
      }
    }
    setLoadedModelFlash(true);
    window.setTimeout(() => setLoadedModelFlash(false), 1400);
  };

  const buildActiveCombinedStrapReport = () => {
    if (mode === 'combined') {
      const bbsRows = mapBbsToReport(combRes.bbsRows, `Combined ${col1.id}-${col2.id}`);
      const boqRows = buildShallowBoqRows({
        memberLabel: `Combined Footing (${col1.id}-${col2.id})`,
        fck_MPa: fckVal,
        fy_MPa: fyVal,
        concreteVol_m3: combRes.quantities.concreteVol_m3,
        excavationVol_m3: combRes.quantities.excavationVol_m3,
        rebarWeightKg: combRes.quantities.rebarWeightKg,
        formworkArea_m2: combRes.quantities.formworkArea_m2,
        pccVol_m3: (combRes.geometry.L_m + 0.3) * (combRes.geometry.B_m + 0.3) * 0.1,
      });
      const sbcGrossLocal = combRes.bearingCapacity.qAllowableUsed + combRes.bearingCapacity.overburdenQ_kPa;
      return {
        bbsRows,
        filename: `combined-footing-${col1.id}-${col2.id}-bbs.csv`,
        sheet: {
          title: `Combined Footing Design — ${col1.id} & ${col2.id}`,
          projectCode: `IS456-COMB-${col1.id}-${col2.id}`,
          preparedBy: 'Tensora Foundation Studio',
          dateStr: getTodayDateStr(),
          moduleType: 'Combined Footing' as const,
          codesApplied: ['IS 456:2000', 'IS 6403:1981', 'IS 8009 (Pt 1):1976', 'IS 2502:1963', 'SP 34:1987'],
          geometrySummary: [
            { label: 'Plan Size (L × B)', value: `${fmt(combRes.geometry.L_m, 2)} × ${fmt(combRes.geometry.B_m, 2)} m` },
            { label: 'Depth (D)', value: `${fmtInt(combRes.geometry.D_mm)} mm` },
            { label: 'Column Spacing (S)', value: `${fmt(colSpacing_m, 2)} m` },
            { label: 'Overhangs (L / R)', value: `${fmt(leftOH, 2)} / ${fmt(rightOH, 2)} m` },
            { label: 'CoG Eccentricity', value: `${fmt((combRes.geometry.loadCogFromCol1_m - combRes.geometry.footingCentroidFromCol1_m) * 1000, 0)} mm` },
            { label: 'Cover / Exposure', value: `${fmtInt(cover_mm)} mm (${exposure})` },
          ],
          inputsTable: [
            { param: `${col1.id} (P / Mx / Mz / Size)`, value: `${col1.P_kN} kN / ${col1.Mx_kNm ?? 0} / ${col1.Mz_kNm ?? 0} kNm / ${col1.colB_mm}×${col1.colH_mm}mm` },
            { param: `${col2.id} (P / Mx / Mz / Size)`, value: `${col2.P_kN} kN / ${col2.Mx_kNm ?? 0} / ${col2.Mz_kNm ?? 0} kNm / ${col2.colB_mm}×${col2.colH_mm}mm` },
            { param: 'Concrete / Steel Grade', value: `M${fckVal} / Fe${fyVal}` },
            { param: 'Soil c / φ / γ / GWT', value: `${soil.c_kPa} / ${soil.phiDeg}° / ${soil.gamma_kNm3} / ${soil.gwtDepth_m}m` },
            { param: 'Gross Allowable SBC', value: fmt(sbcGrossLocal, 1), unit: 'kPa' },
          ],
          kpis: [
            { label: 'Overall Status', value: combRes.overallStatus, status: combRes.overallStatus },
            { label: 'qMax vs Gross SBC', value: `${fmt(combRes.slsPressure.qMax, 1)} / ${fmt(sbcGrossLocal, 1)} kPa`, status: combRes.slsPressure.qMax <= sbcGrossLocal ? 'PASS' : 'FAIL' },
            { label: 'Settlement', value: `${fmt(combRes.settlement.totalSettlement_mm, 1)} mm`, status: combRes.settlement.status },
            { label: 'Top Steel (Hog)', value: fmtBar(combRes.flexure.barsXTop) },
            { label: 'Bot Steel (Sag)', value: fmtBar(combRes.flexure.barsXBot) },
            { label: 'Concrete / Steel', value: `${fmt(combRes.quantities.concreteVol_m3, 2)} m³ / ${fmt(combRes.quantities.rebarWeightKg, 0)} kg` },
          ],
          checks: mapChecksToReport(combRes.checks),
          bbsRows,
          boqRows,
          notes: [
            `Transverse bars Z: ${col1.id} = ${fmtBar(combRes.flexure.barsZCol1)}, ${col2.id} = ${fmtBar(combRes.flexure.barsZCol2)}, Mid-span = ${fmtBar(combRes.flexure.barsZMid)}.`,
            `Punching shear ratios: ${col1.id} = ${fmt(combRes.punchingCol1.ratio, 2)} (${combRes.punchingCol1.status}), ${col2.id} = ${fmt(combRes.punchingCol2.ratio, 2)} (${combRes.punchingCol2.status}).`,
          ],
          svgHtml: planSvgRef.current?.outerHTML,
        },
      };
    }

    const bbsRows = mapBbsToReport(strapRes.bbsRows, `Strap ${col1.id}-${col2.id}`);
    const strapPcc =
      ((pad1L + 0.3) * (pad1B + 0.3) + (pad2L + 0.3) * (pad2B + 0.3)) * 0.1;
    const strapFw =
      2 * (pad1L + pad1B) * (pad1D / 1000) +
      2 * (pad2L + pad2B) * (pad2D / 1000) +
      2 * Math.max(0.5, colSpacing_m - pad1L / 2 - pad2L / 2) * (strapD / 1000);
    const boqRows = buildShallowBoqRows({
      memberLabel: `Strap Footing (${col1.id}-${col2.id})`,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      concreteVol_m3: strapRes.quantities.concreteVol_m3,
      excavationVol_m3: strapRes.quantities.excavationVol_m3,
      rebarWeightKg: strapRes.quantities.rebarWeightKg,
      formworkArea_m2: strapFw,
      pccVol_m3: strapPcc,
    });
    const sbc1 = strapRes.bearingCapacityPad1.qAllowableUsed + strapRes.bearingCapacityPad1.overburdenQ_kPa;
    const sbc2 = strapRes.bearingCapacityPad2.qAllowableUsed + strapRes.bearingCapacityPad2.overburdenQ_kPa;
    return {
      bbsRows,
      filename: `strap-footing-${col1.id}-${col2.id}-bbs.csv`,
      sheet: {
        title: `Strap (Property-Line) Footing Design — ${col1.id} & ${col2.id}`,
        projectCode: `IS456-STRAP-${col1.id}-${col2.id}`,
        preparedBy: 'Tensora Foundation Studio',
        dateStr: getTodayDateStr(),
        moduleType: 'Strap Footing' as const,
        codesApplied: ['IS 456:2000', 'IS 6403:1981', 'IS 2502:1963', 'SP 34:1987'],
        geometrySummary: [
          { label: 'Pad 1 (Exterior)', value: `${fmt(pad1L, 2)} × ${fmt(pad1B, 2)} × ${fmtInt(pad1D)} mm` },
          { label: 'Pad 2 (Interior)', value: `${fmt(pad2L, 2)} × ${fmt(pad2B, 2)} × ${fmtInt(pad2D)} mm` },
          { label: 'Strap Beam', value: `${fmtInt(strapW)} × ${fmtInt(strapD)} mm` },
          { label: 'Column Spacing (S)', value: `${fmt(colSpacing_m, 2)} m` },
          { label: 'Strap Eccentricity', value: `${fmt(strapRes.equilibrium.strapEccentricity_m * 1000, 0)} mm` },
          { label: 'Concrete / Steel', value: `M${fckVal} / Fe${fyVal}` },
        ],
        inputsTable: [
          { param: `Exterior ${col1.id} (P / Mx / Size)`, value: `${col1.P_kN} kN / ${col1.Mx_kNm ?? 0} kNm / ${col1.colB_mm}×${col1.colH_mm}mm` },
          { param: `Interior ${col2.id} (P / Mx / Size)`, value: `${col2.P_kN} kN / ${col2.Mx_kNm ?? 0} kNm / ${col2.colB_mm}×${col2.colH_mm}mm` },
          { param: 'Soil c / φ / γ / GWT', value: `${soil.c_kPa} / ${soil.phiDeg}° / ${soil.gamma_kNm3} / ${soil.gwtDepth_m}m` },
          { param: 'Reactions R₁ / R₂ (SLS)', value: `${fmt(strapRes.equilibrium.R1_sls_kN, 1)} / ${fmt(strapRes.equilibrium.R2_sls_kN, 1)} kN` },
          { param: 'Allowable Gross SBC (P1 / P2)', value: `${fmt(sbc1, 1)} / ${fmt(sbc2, 1)} kPa` },
        ],
        kpis: [
          { label: 'Overall Status', value: strapRes.overallStatus, status: strapRes.overallStatus },
          { label: 'Pad 1 q₁ (SLS)', value: `${fmt(strapRes.equilibrium.q1_sls_kPa, 1)} kPa`, status: strapRes.equilibrium.q1_sls_kPa <= sbc1 ? 'PASS' : 'FAIL' },
          { label: 'Pad 2 q₂ (SLS)', value: `${fmt(strapRes.equilibrium.q2_sls_kPa, 1)} kPa`, status: strapRes.equilibrium.q2_sls_kPa <= sbc2 ? 'PASS' : 'FAIL' },
          { label: 'Strap Top Steel', value: `${strapRes.strapBeam.topBarCount}-T${strapRes.strapBeam.topBarDiaMm}` },
          { label: 'Strap Bot Steel', value: `${strapRes.strapBeam.botBarCount}-T${strapRes.strapBeam.botBarDiaMm}` },
          { label: 'Strap Stirrups', value: `${strapRes.strapBeam.stirrups.legs}L-T${strapRes.strapBeam.stirrups.diaMm}@${strapRes.strapBeam.stirrups.spacingMm}`, status: strapRes.strapBeam.stirrups.status },
        ],
        checks: mapChecksToReport(strapRes.checks),
        bbsRows,
        boqRows,
        notes: [
          `Peak strap moments: Hogging = ${fmt(strapRes.strapBeam.MuHogMax_kNm, 1)} kNm, Sagging = ${fmt(strapRes.strapBeam.MuSagMax_kNm, 1)} kNm, VuMax = ${fmt(strapRes.strapBeam.VuMax_kN, 1)} kN.`,
          `Pad 1 bars: Z=${fmtBar(strapRes.pad1Design.barsZ)}, X=${fmtBar(strapRes.pad1Design.barsX)}. Pad 2 bars: X=${fmtBar(strapRes.pad2Design.barsX)}, Z=${fmtBar(strapRes.pad2Design.barsZ)}.`,
        ],
        svgHtml: planSvgRef.current?.outerHTML,
      },
    };
  };

  const handleCombReportPdf = () => {
    openPrintableFoundationReport(buildActiveCombinedStrapReport().sheet);
  };

  const handleCombBbsCsv = () => {
    const { bbsRows, filename } = buildActiveCombinedStrapReport();
    exportFoundationBbsCsv(bbsRows, filename);
  };

  const handleCombSyncBoq = () => {
    if (!onExportTakeoff) return;
    setHasSyncedOnce(true);
    if (mode === 'combined') {
      onExportTakeoff(buildCombinedTakeoffPayload(combRes, fckVal, isManualEdit, false));
    } else {
      onExportTakeoff(
        buildStrapTakeoffPayload(strapRes, pad1L, pad1B, pad1D, pad2L, pad2B, pad2D, strapW, strapD, fckVal, isManualEdit, false)
      );
    }
  };

  const renderColEditor = (col: CombinedColumnSpec, setCol: (c: CombinedColumnSpec) => void, title: string) => (
    <div className="border-t border-[#ECECEC] pt-1.5">
      <div className="text-[9.5px] font-bold text-[#004A99] uppercase tracking-wider mb-1">{title} ({col.id})</div>
      <div className="grid grid-cols-3 gap-1">
        <NumInput label="P" unit="kN" value={col.P_kN} step={25} min={0} onChange={(v) => setCol({ ...col, P_kN: v })} />
        <NumInput label="Mx" unit="kNm" value={col.Mx_kNm ?? 0} step={5} onChange={(v) => setCol({ ...col, Mx_kNm: v })} />
        <NumInput label="Mz" unit="kNm" value={col.Mz_kNm ?? 0} step={5} onChange={(v) => setCol({ ...col, Mz_kNm: v })} />
        <NumInput label="colB" unit="mm" value={col.colB_mm} step={25} min={200} onChange={(v) => setCol({ ...col, colB_mm: v })} />
        <NumInput label="colH" unit="mm" value={col.colH_mm} step={25} min={200} onChange={(v) => setCol({ ...col, colH_mm: v })} />
        <NumInput label="Hx" unit="kN" value={col.Hx_kN ?? 0} step={5} onChange={(v) => setCol({ ...col, Hx_kN: v })} />
      </div>
    </div>
  );

  const activeStatus = mode === 'combined' ? combRes.overallStatus : strapRes.overallStatus;

  return (
    <div className="bg-[#F3F3F3] p-2 min-h-full flex flex-col gap-2 text-slate-800">
      {/* Mode Switcher Bar */}
      <div className="bg-white border border-[#D1D1D1] rounded px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5">
          <ArrowRightLeft className="w-3.5 h-3.5 text-[#004A99]" />
          <span className="text-[11px] font-bold text-slate-800 mr-1">Combined / Strap Footing Studio</span>
          <div className="inline-flex rounded border border-[#D1D1D1] overflow-hidden">
            <button
              type="button"
              onClick={() => setMode('combined')}
              className={`px-2.5 py-1 text-[10px] font-bold cursor-pointer ${
                mode === 'combined' ? 'bg-[#004A99] text-white' : 'bg-[#F9F9F9] text-slate-600 hover:bg-slate-100'
              }`}
            >
              Combined (2-Col)
            </button>
            <button
              type="button"
              onClick={() => setMode('strap')}
              className={`px-2.5 py-1 text-[10px] font-bold cursor-pointer border-l border-[#D1D1D1] ${
                mode === 'strap' ? 'bg-[#004A99] text-white' : 'bg-[#F9F9F9] text-slate-600 hover:bg-slate-100'
              }`}
            >
              Strap (Property-Line)
            </button>
          </div>
        </div>
        <div className="flex items-center gap-1.5 flex-wrap">
          {mode === 'combined' ? (
            <button
              type="button"
              onClick={handleOptimizeCoG}
              className="h-6 px-2.5 rounded bg-[#004A99] hover:bg-[#003875] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
              title="Optimize overhangs, width, depth, concrete grade & bars until PASS, then apply to model"
            >
              <Sparkles className="w-3 h-3" />
              Optimize &amp; Apply
            </button>
          ) : (
            <button
              type="button"
              onClick={handleOptimizeStrap}
              className="h-6 px-2.5 rounded bg-[#004A99] hover:bg-[#003875] text-white text-[10px] font-bold flex items-center gap-1 cursor-pointer"
              title="Optimize Pad 1, Pad 2, strap beam & concrete grade until PASS, then apply to model"
            >
              <Sparkles className="w-3 h-3" />
              Optimize Strap
            </button>
          )}
          <button
            type="button"
            onClick={handleCombReportPdf}
            className="h-6 px-2 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#004A99] hover:text-[#004A99] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            title="Open A4 printable PDF calculation sheet"
          >
            <FileText className="w-3 h-3" />
            Report (PDF)
          </button>
          <button
            type="button"
            onClick={handleCombBbsCsv}
            className="h-6 px-2 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#004A99] hover:text-[#004A99] text-[10px] font-bold flex items-center gap-1 cursor-pointer"
            title="Export IS 2502 Bar Bending Schedule CSV"
          >
            <Download className="w-3 h-3" />
            BBS CSV
          </button>
          {onExportTakeoff && (
            <>
              <button
                type="button"
                onClick={handleCombSyncBoq}
                className={`h-6 px-2 rounded border text-[10px] font-bold flex items-center gap-1 cursor-pointer ${
                  isManualEdit
                    ? 'border-emerald-700 bg-emerald-600 hover:bg-emerald-700 text-white'
                    : 'border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                }`}
                title="Sync BOQ, BBS & IS 456 checks into Master Structural Report"
              >
                <CheckCircle2 className="w-3 h-3" />
                Sync to Report
              </button>
              <label className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded border border-[#D1D1D1] bg-[#FAFAFA] text-[9.5px] font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="accent-[#004A99]" />
                Auto-Sync
              </label>
            </>
          )}
          {isManualEdit && (
            <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 text-[9.5px] font-bold">
              Manual Override Active
            </span>
          )}
          <StatusBadge status={activeStatus} label={`Overall ${activeStatus}`} />
        </div>
      </div>
      {optBanner && (
        <div
          className={`px-2.5 py-1 rounded border text-[10px] font-semibold ${
            optBanner.tone === 'pass'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
              : 'bg-rose-50 border-rose-200 text-rose-800'
          }`}
        >
          {optBanner.text}
        </div>
      )}

      {/* Main 3-column workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-[270px_minmax(0,1fr)_315px] gap-2 flex-1">
        {/* LEFT: Inputs */}
        <div className="flex flex-col gap-2 min-w-0">
          {supportOptions && supportOptions.length > 0 && (
            <SectionCard title="Model Support Column Picker" icon={<Compass className="w-3.5 h-3.5" />}>
              <div className="flex flex-col gap-1.5">
                <div className="grid grid-cols-2 gap-1.5">
                  <SelectField
                    label="Col 1 (Model)"
                    value={pickCol1Id}
                    options={supportOptions.map((o) => ({
                      value: o.id,
                      label: `${o.id} (${fmt(o.P_kN, 0)} kN)`,
                    }))}
                    onChange={setPickCol1Id}
                  />
                  <SelectField
                    label="Col 2 (Model)"
                    value={pickCol2Id}
                    options={supportOptions.map((o) => ({
                      value: o.id,
                      label: `${o.id} (${fmt(o.P_kN, 0)} kN)`,
                    }))}
                    onChange={setPickCol2Id}
                  />
                </div>
                <button
                  type="button"
                  onClick={handleLoadPairFromModel}
                  className={`h-6 px-2 rounded border text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                    loadedModelFlash
                      ? 'bg-emerald-50 border-emerald-300 text-emerald-700'
                      : 'bg-[#E8F0FE] hover:bg-[#D2E3FC] border-[#93C5FD] text-[#004A99]'
                  }`}
                >
                  <RefreshCw className="w-3 h-3" />
                  {loadedModelFlash ? 'Loaded Col 1 & Col 2!' : 'Load from Model'}
                </button>
              </div>
            </SectionCard>
          )}
          <SectionCard title={mode === 'combined' ? 'Combined Geometry' : 'Strap Geometry'} icon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
            <div className="flex flex-col gap-2">
              <div className="grid grid-cols-2 gap-1.5">
                <NumInput label="Col Spacing" unit="m" value={colSpacing_m} step={0.1} min={1.0} max={10} onChange={markManual(setSpacing)} />
                <NumInput label="Soil Above" unit="m" value={soilAbove_m} step={0.1} min={0} max={5} onChange={markManual(setSoilAbove)} />
                <SelectField label="fck (MPa)" value={fckVal} options={[20, 25, 30, 35, 40].map((v) => ({ value: v, label: `M${v}` }))} onChange={markManual(setFck)} />
                <SelectField label="fy (MPa)" value={fyVal} options={[415, 500, 550].map((v) => ({ value: v, label: `Fe${v}` }))} onChange={markManual(setFy)} />
              </div>

              {mode === 'combined' ? (
                <div className="grid grid-cols-2 gap-1.5 border-t border-[#ECECEC] pt-1.5">
                  <NumInput label="Left OH" unit="m" value={leftOH} step={0.1} min={0.2} max={4} onChange={markManual(setLeftOH)} />
                  <NumInput label="Right OH" unit="m" value={rightOH} step={0.1} min={0.2} max={4} onChange={markManual(setRightOH)} />
                  <NumInput label="Width B" unit="m" value={combB} step={0.1} min={0.8} max={8} onChange={markManual(setCombB)} />
                  <NumInput label="Depth D" unit="mm" value={combD} step={25} min={300} max={1800} onChange={markManual(setCombD)} />
                  <SelectField label="Long Bar ØX" value={barDiaX} options={[12, 16, 20, 25].map((v) => ({ value: v, label: `T${v}` }))} onChange={markManual(setBarDiaX)} />
                  <SelectField label="Trans Bar ØZ" value={barDiaZ} options={[10, 12, 16, 20].map((v) => ({ value: v, label: `T${v}` }))} onChange={markManual(setBarDiaZ)} />
                  <NumInput label="Cover" unit="mm" value={cover_mm} step={5} min={50} max={100} onChange={markManual(setCover)} />
                  <SelectField label="Exposure" value={exposure} options={['Mild', 'Moderate', 'Severe'].map((v) => ({ value: v as ExposureCondition, label: v }))} onChange={markManual(setExposure)} />
                </div>
              ) : (
                <div className="flex flex-col gap-1.5 border-t border-[#ECECEC] pt-1.5">
                  <div className="text-[9.5px] font-bold text-slate-500 uppercase">Pad 1 (Exterior flush x=0)</div>
                  <div className="grid grid-cols-3 gap-1">
                    <NumInput label="L1" unit="m" value={pad1L} step={0.1} min={0.8} onChange={markManual(setPad1L)} />
                    <NumInput label="B1" unit="m" value={pad1B} step={0.1} min={0.8} onChange={markManual(setPad1B)} />
                    <NumInput label="D1" unit="mm" value={pad1D} step={25} min={250} onChange={markManual(setPad1D)} />
                  </div>
                  <div className="text-[9.5px] font-bold text-slate-500 uppercase mt-0.5">Pad 2 (Interior)</div>
                  <div className="grid grid-cols-3 gap-1">
                    <NumInput label="L2" unit="m" value={pad2L} step={0.1} min={0.8} onChange={markManual(setPad2L)} />
                    <NumInput label="B2" unit="m" value={pad2B} step={0.1} min={0.8} onChange={markManual(setPad2B)} />
                    <NumInput label="D2" unit="mm" value={pad2D} step={25} min={250} onChange={markManual(setPad2D)} />
                  </div>
                  <div className="text-[9.5px] font-bold text-slate-500 uppercase mt-0.5">Rigid Strap Beam</div>
                  <div className="grid grid-cols-3 gap-1">
                    <NumInput label="bw" unit="mm" value={strapW} step={25} min={250} onChange={markManual(setStrapW)} />
                    <NumInput label="Ds" unit="mm" value={strapD} step={50} min={400} onChange={markManual(setStrapD)} />
                    <NumInput label="Cov" unit="mm" value={cover_mm} step={5} min={50} onChange={markManual(setCover)} />
                  </div>
                </div>
              )}

              {renderColEditor(col1, markManual(setCol1), mode === 'strap' ? 'Exterior Col' : 'Column 1')}
              {renderColEditor(col2, markManual(setCol2), mode === 'strap' ? 'Interior Col' : 'Column 2')}
            </div>
          </SectionCard>
        </div>

        {/* CENTER: Plan Canvas + 1D BMD/SFD */}
        {mode === 'combined' ? (
          <div className="flex flex-col gap-2 min-w-0">
            <SectionCard
              title="Combined Footing Plan — SLS Bearing Pressure & Punching"
              icon={<Layers className="w-3.5 h-3.5" />}
              right={
                <span className="font-mono text-[9.5px] text-slate-600">
                  L={fmt(combRes.geometry.L_m, 2)}m × B={fmt(combRes.geometry.B_m, 2)}m · eCoG=
                  {fmt((combRes.geometry.loadCogFromCol1_m - combRes.geometry.footingCentroidFromCol1_m) * 1000, 0)}mm
                </span>
              }
            >
              {(() => {
                const { L_m, B_m, col1X_m, col2X_m, loadCogFromCol1_m, footingCentroidFromCol1_m } = combRes.geometry;
                const p = combRes.slsPressure;
                const svgW = 580;
                const svgH = 260;
                const padX = 48;
                const padY = 44;
                const sc = Math.min((svgW - padX * 2) / L_m, (svgH - padY * 2) / B_m);
                const ox = svgW / 2;
                const oz = svgH / 2;
                const toSvg = (x: number, z: number) => ({ sx: ox + x * sc, sy: oz - z * sc });
                const nxC = p.gridX.length - 1;
                const nzC = p.gridZ.length - 1;
                const cW = (L_m / Math.max(1, nxC)) * sc;
                const cH = (B_m / Math.max(1, nzC)) * sc;
                const qMax = Math.max(1, p.qMax);
                const dAvg = Math.max(80, combD - cover_mm - barDiaX);
                const p1 = getPunchingClip(col1X_m, 0, col1.colB_mm, col1.colH_mm, dAvg, L_m, B_m);
                const p2 = getPunchingClip(col2X_m, 0, col2.colB_mm, col2.colH_mm, dAvg, L_m, B_m);
                const xLoadCog = col1X_m + loadCogFromCol1_m;
                const xFootCog = col1X_m + footingCentroidFromCol1_m;
                const sbcGross = combRes.bearingCapacity.qAllowableUsed + combRes.bearingCapacity.overburdenQ_kPa;

                return (
                  <>
                    <div className="relative bg-[#FAFAFA] border border-[#E5E5E5] rounded overflow-hidden">
                      <svg
                        ref={planSvgRef}
                        viewBox={`0 0 ${svgW} ${svgH}`}
                        className="w-full h-auto block cursor-crosshair select-none"
                        onMouseMove={(e) => {
                          const rect = e.currentTarget.getBoundingClientRect();
                          const sx = ((e.clientX - rect.left) / rect.width) * svgW;
                          const sy = ((e.clientY - rect.top) / rect.height) * svgH;
                          const x = (sx - ox) / sc;
                          const z = (oz - sy) / sc;
                          if (Math.abs(x) <= L_m / 2 && Math.abs(z) <= B_m / 2) {
                            setCombHover({ x, z, q: sampleGridBilinear(p.gridX, p.gridZ, p.qGrid, x, z) });
                          } else {
                            setCombHover(null);
                          }
                        }}
                        onMouseLeave={() => setCombHover(null)}
                      >
                        <defs>
                          <pattern id="comb-uplift" width="6" height="6" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                            <rect width="6" height="6" fill="#E2E8F0" />
                            <line x1="0" y1="0" x2="0" y2="6" stroke="#94A3B8" strokeWidth="1.2" />
                          </pattern>
                        </defs>
                        <rect width={svgW} height={svgH} fill="#F8FAFC" />
                        {Array.from({ length: nzC }, (_, iz) =>
                          Array.from({ length: nxC }, (_, ix) => {
                            const q = 0.25 * (p.qGrid[iz][ix] + p.qGrid[iz][ix + 1] + p.qGrid[iz + 1][ix] + p.qGrid[iz + 1][ix + 1]);
                            const pt = toSvg(p.gridX[ix], p.gridZ[iz + 1]);
                            return (
                              <rect
                                key={`${iz}-${ix}`}
                                x={pt.sx - 0.3}
                                y={pt.sy - 0.3}
                                width={cW + 0.6}
                                height={cH + 0.6}
                                fill={q <= 0.01 ? 'url(#comb-uplift)' : sampleHeatColor(q / qMax)}
                                fillOpacity={q <= 0.01 ? 1 : 0.88}
                              />
                            );
                          })
                        )}
                        <rect x={ox - (L_m * sc) / 2} y={oz - (B_m * sc) / 2} width={L_m * sc} height={B_m * sc} fill="none" stroke="#0F172A" strokeWidth={2} />

                        {/* Punching perimeters */}
                        {[
                          { cl: p1, res: combRes.punchingCol1 },
                          { cl: p2, res: combRes.punchingCol2 },
                        ].map(({ cl, res }, i) => {
                          const tl = toSvg(cl.xMin, cl.zMax);
                          const br = toSvg(cl.xMax, cl.zMin);
                          const col = res.status === 'PASS' ? '#C026D3' : '#DC2626';
                          return (
                            <g key={i}>
                              {!cl.openLeft && <line x1={tl.sx} y1={tl.sy} x2={tl.sx} y2={br.sy} stroke={col} strokeWidth={2} strokeDasharray="4 2" />}
                              {!cl.openRight && <line x1={br.sx} y1={tl.sy} x2={br.sx} y2={br.sy} stroke={col} strokeWidth={2} strokeDasharray="4 2" />}
                              {!cl.openTop && <line x1={tl.sx} y1={tl.sy} x2={br.sx} y2={tl.sy} stroke={col} strokeWidth={2} strokeDasharray="4 2" />}
                              {!cl.openBottom && <line x1={tl.sx} y1={br.sy} x2={br.sx} y2={br.sy} stroke={col} strokeWidth={2} strokeDasharray="4 2" />}
                            </g>
                          );
                        })}

                        {/* Columns */}
                        {[
                          { cx: col1X_m, c: col1 },
                          { cx: col2X_m, c: col2 },
                        ].map(({ cx, c }) => {
                          const pt = toSvg(cx, 0);
                          return (
                            <g key={c.id}>
                              <rect
                                x={pt.sx - (c.colB_mm / 1000) * sc * 0.5}
                                y={pt.sy - (c.colH_mm / 1000) * sc * 0.5}
                                width={(c.colB_mm / 1000) * sc}
                                height={(c.colH_mm / 1000) * sc}
                                fill="#1E293B"
                                stroke="white"
                                strokeWidth={1.5}
                              />
                              <text x={pt.sx} y={pt.sy + 3} textAnchor="middle" fontSize={8.5} fontWeight={700} fontFamily="monospace" fill="white">
                                {c.id}
                              </text>
                              <text x={pt.sx} y={oz - (B_m * sc) / 2 - 8} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                                {fmt(c.P_kN, 0)} kN
                              </text>
                            </g>
                          );
                        })}

                        {/* CoG markers */}
                        <circle cx={toSvg(xFootCog, 0).sx} cy={oz} r={4} fill="white" stroke="#0F172A" strokeWidth={1.5} />
                        <circle cx={toSvg(xLoadCog, 0).sx} cy={oz} r={4} fill="#FACC15" stroke="#0F172A" strokeWidth={1.5} />

                        {/* Bottom dimension labels */}
                        <text x={ox} y={oz + (B_m * sc) / 2 + 22} textAnchor="middle" fontSize={10} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                          L = {fmt(L_m, 2)} m (OH₁={fmt(combRes.geometry.leftOverhang_m, 2)} · S={fmt(colSpacing_m, 2)} · OH₂={fmt(combRes.geometry.rightOverhang_m, 2)})
                        </text>
                        <text x={ox - (L_m * sc) / 2 - 8} y={oz + 3} textAnchor="end" fontSize={9.5} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                          B={fmt(B_m, 2)}m
                        </text>
                      </svg>
                      {combHover && (
                        <div className="absolute top-1.5 left-1.5 px-2 py-0.5 rounded bg-slate-900/90 text-white text-[9.5px] font-mono pointer-events-none">
                          x={fmt(combHover.x, 2)}m · z={fmt(combHover.z, 2)}m · q={fmt(combHover.q, 1)} kPa
                        </div>
                      )}
                    </div>
                    <ColorBarLegend min={0} max={qMax} unit="kPa" limitValue={sbcGross} limitLabel="Gross SBC" />
                    <div className="flex flex-wrap gap-x-3 mt-1 text-[9.5px] text-slate-500">
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-white border border-slate-800" />Footing Centroid</span>
                      <span className="flex items-center gap-1"><span className="w-2.5 h-2.5 rounded-full bg-yellow-400 border border-slate-800" />Load CoG</span>
                      <span className="flex items-center gap-1"><span className="w-3 border-t-2 border-dashed border-fuchsia-600" />d/2 Punching</span>
                    </div>
                  </>
                );
              })()}
            </SectionCard>

            <SectionCard title="Longitudinal X-Direction BMD & SFD (ULS — Hogging Top / Sagging Bottom)" icon={<Ruler className="w-3.5 h-3.5" />}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <ProfileDiagramSvg
                  data={combRes.longitudinalProfile}
                  title="BMD (Mu, kNm)"
                  mode="moment"
                  hoggingTop
                  height={165}
                  markers={[
                    { pos_m: combRes.geometry.col1X_m, label: col1.id, color: '#004A99' },
                    { pos_m: combRes.geometry.col2X_m, label: col2.id, color: '#004A99' },
                  ]}
                />
                <ProfileDiagramSvg
                  data={combRes.longitudinalProfile}
                  title="SFD (Vu, kN)"
                  mode="shear"
                  height={165}
                  markers={[
                    { pos_m: combRes.geometry.col1X_m, label: col1.id, color: '#0F766E' },
                    { pos_m: combRes.geometry.col2X_m, label: col2.id, color: '#0F766E' },
                  ]}
                />
              </div>
            </SectionCard>
          </div>
        ) : (
          <div className="flex flex-col gap-2 min-w-0">
            <SectionCard
              title="Strap Footing Plan — Property Line Equilibrium"
              icon={<Layers className="w-3.5 h-3.5" />}
              right={
                <span className="font-mono text-[9.5px] text-slate-600">
                  e_strap={fmt(strapRes.equilibrium.strapEccentricity_m * 1000, 0)}mm · R₁={fmt(strapRes.equilibrium.R1_sls_kN, 0)} · R₂={fmt(strapRes.equilibrium.R2_sls_kN, 0)} kN
                </span>
              }
            >
              {(() => {
                const eq = strapRes.equilibrium;
                const totalL = eq.xCol2_m + pad2L / 2;
                const maxB = Math.max(pad1B, pad2B);
                const svgW = 580;
                const svgH = 260;
                const sc = Math.min((svgW - 100) / Math.max(1, totalL), (svgH - 86) / Math.max(1, maxB));
                const x0 = 56;
                const oz = svgH / 2;
                const swM = strapW / 1000;
                const qMax = Math.max(
                  1,
                  eq.q1_sls_kPa,
                  eq.q2_sls_kPa,
                  strapRes.bearingCapacityPad1.qAllowableUsed + strapRes.bearingCapacityPad1.overburdenQ_kPa
                );
                const c1Color = sampleHeatColor(eq.q1_sls_kPa / qMax);
                const c2Color = sampleHeatColor(eq.q2_sls_kPa / qMax);
                const p2Left = eq.xCol2_m - pad2L / 2;

                return (
                  <div className="bg-[#FAFAFA] border border-[#E5E5E5] rounded overflow-hidden">
                    <svg ref={planSvgRef} viewBox={`0 0 ${svgW} ${svgH}`} className="w-full h-auto block select-none">
                      <defs>
                        <pattern id="prop-line-hatch" width="8" height="8" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                          <line x1="0" y1="0" x2="0" y2="8" stroke="#DC2626" strokeWidth="1.5" />
                        </pattern>
                      </defs>
                      <rect width={svgW} height={svgH} fill="#F8FAFC" />

                      {/* Property line strip at x=0 */}
                      <rect x={x0 - 12} y={14} width={12} height={svgH - 28} fill="url(#prop-line-hatch)" opacity={0.45} />
                      <line x1={x0} x2={x0} y1={12} y2={svgH - 12} stroke="#DC2626" strokeWidth={2.2} />
                      <text x={x0 - 16} y={oz} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="#DC2626" transform={`rotate(-90 ${x0 - 16} ${oz})`}>
                        PROPERTY LINE (x=0)
                      </text>

                      {/* Pad 1 */}
                      <rect
                        x={x0}
                        y={oz - (pad1B * sc) / 2}
                        width={pad1L * sc}
                        height={pad1B * sc}
                        fill={c1Color}
                        fillOpacity={0.78}
                        stroke="#0F172A"
                        strokeWidth={1.8}
                      />
                      <text x={x0 + (pad1L * sc) / 2} y={oz - (pad1B * sc) / 2 - 7} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                        Pad 1: q₁={fmt(eq.q1_sls_kPa, 0)} kPa (R₁={fmt(eq.R1_sls_kN, 0)} kN)
                      </text>

                      {/* Pad 2 */}
                      <rect
                        x={x0 + p2Left * sc}
                        y={oz - (pad2B * sc) / 2}
                        width={pad2L * sc}
                        height={pad2B * sc}
                        fill={c2Color}
                        fillOpacity={0.78}
                        stroke="#0F172A"
                        strokeWidth={1.8}
                      />
                      <text x={x0 + eq.xCol2_m * sc} y={oz - (pad2B * sc) / 2 - 7} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                        Pad 2: q₂={fmt(eq.q2_sls_kPa, 0)} kPa (R₂={fmt(eq.R2_sls_kN, 0)} kN)
                      </text>

                      {/* Strap Beam */}
                      <rect
                        x={x0}
                        y={oz - (swM * sc) / 2}
                        width={(eq.xCol2_m + pad2L / 2) * sc}
                        height={swM * sc}
                        fill="#CBD5E1"
                        fillOpacity={0.85}
                        stroke="#004A99"
                        strokeWidth={1.8}
                        strokeDasharray="6 2"
                      />
                      <text
                        x={x0 + ((pad1L + Math.max(pad1L, p2Left)) / 2) * sc}
                        y={oz + 3}
                        textAnchor="middle"
                        fontSize={9}
                        fontFamily="monospace"
                        fontWeight={700}
                        fill="#004A99"
                      >
                        Strap {fmtInt(strapW)}×{fmtInt(strapD)}
                      </text>

                      {/* Exterior Col 1 */}
                      <rect
                        x={x0 + (eq.xCol1_m - col1.colB_mm / 2000) * sc}
                        y={oz - (col1.colH_mm / 2000) * sc}
                        width={(col1.colB_mm / 1000) * sc}
                        height={(col1.colH_mm / 1000) * sc}
                        fill="#1E293B"
                        stroke="white"
                        strokeWidth={1.4}
                      />
                      <text x={x0 + eq.xCol1_m * sc} y={oz + (col1.colH_mm / 2000) * sc + 12} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                        {col1.id} ({fmt(col1.P_kN, 0)})
                      </text>

                      {/* Interior Col 2 */}
                      <rect
                        x={x0 + (eq.xCol2_m - col2.colB_mm / 2000) * sc}
                        y={oz - (col2.colH_mm / 2000) * sc}
                        width={(col2.colB_mm / 1000) * sc}
                        height={(col2.colH_mm / 1000) * sc}
                        fill="#1E293B"
                        stroke="white"
                        strokeWidth={1.4}
                      />
                      <text x={x0 + eq.xCol2_m * sc} y={oz + (col2.colH_mm / 2000) * sc + 12} textAnchor="middle" fontSize={9} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                        {col2.id} ({fmt(col2.P_kN, 0)})
                      </text>

                      {/* Dimension line */}
                      <line x1={x0 + eq.xCol1_m * sc} x2={x0 + eq.xCol2_m * sc} y1={svgH - 22} y2={svgH - 22} stroke="#334155" strokeWidth={1} />
                      <text x={x0 + ((eq.xCol1_m + eq.xCol2_m) / 2) * sc} y={svgH - 8} textAnchor="middle" fontSize={9.5} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                        S = {fmt(colSpacing_m, 2)} m · L₁={fmt(pad1L, 2)}×{fmt(pad1B, 2)} · L₂={fmt(pad2L, 2)}×{fmt(pad2B, 2)}
                      </text>
                    </svg>
                  </div>
                );
              })()}
            </SectionCard>

            <SectionCard title="Strap Beam BMD & SFD (ULS — Hogging Top / Sagging Bottom)" icon={<Ruler className="w-3.5 h-3.5" />}>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                <ProfileDiagramSvg
                  data={strapRes.strapProfile}
                  title="Strap BMD (Mu, kNm)"
                  mode="moment"
                  hoggingTop
                  height={165}
                  markers={[
                    { pos_m: strapRes.equilibrium.xCol1_m, label: col1.id, color: '#004A99' },
                    { pos_m: strapRes.equilibrium.xCol2_m, label: col2.id, color: '#004A99' },
                  ]}
                />
                <ProfileDiagramSvg
                  data={strapRes.strapProfile}
                  title="Strap SFD (Vu, kN)"
                  mode="shear"
                  height={165}
                  markers={[
                    { pos_m: strapRes.equilibrium.xCol1_m, label: col1.id, color: '#0F766E' },
                    { pos_m: strapRes.equilibrium.xCol2_m, label: col2.id, color: '#0F766E' },
                  ]}
                />
              </div>
            </SectionCard>
          </div>
        )}

        {/* RIGHT: Design Outputs, Checks & BBS */}
        {mode === 'combined' ? (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="grid grid-cols-2 gap-1.5">
              <KpiTile
                label="qMax vs Gross SBC"
                value={`${fmt(combRes.slsPressure.qMax, 1)} kPa`}
                sub={`Allow ${fmt(combRes.bearingCapacity.qAllowableUsed + combRes.bearingCapacity.overburdenQ_kPa, 0)}`}
                status={
                  combRes.slsPressure.qMax <= combRes.bearingCapacity.qAllowableUsed + combRes.bearingCapacity.overburdenQ_kPa
                    ? 'PASS'
                    : 'FAIL'
                }
              />
              <KpiTile
                label="Settlement"
                value={`${fmt(combRes.settlement.totalSettlement_mm, 1)} mm`}
                sub={`Limit ${fmt(combRes.settlement.permissible_mm, 0)} mm`}
                status={combRes.settlement.status}
              />
              <KpiTile label="Top Steel (Hogging)" value={fmtBar(combRes.flexure.barsXTop)} sub={`Mu=${fmt(combRes.flexure.MuHogMax_kNm, 1)} kNm`} accent />
              <KpiTile label="Bot Steel (Sagging)" value={fmtBar(combRes.flexure.barsXBot)} sub={`Mu=${fmt(combRes.flexure.MuSagMax_kNm, 1)} kNm`} accent />
              <KpiTile
                label="1-Way Shear Stirrups"
                value={combRes.oneWayShear.required ? `${combRes.oneWayShear.legs}L-T${combRes.oneWayShear.diaMm}@${combRes.oneWayShear.spacingMm}` : 'Not Req.'}
                sub={`τv=${fmt(combRes.oneWayShear.tauV_MPa, 2)} / τc=${fmt(combRes.oneWayShear.tauC_MPa, 2)}`}
                status={combRes.oneWayShear.status}
              />
              <KpiTile
                label="Crack Width"
                value={`${fmt(Math.max(combRes.crackWidth.topMid_mm, combRes.crackWidth.botCant_mm), 3)} mm`}
                sub={`Limit ${fmt(combRes.crackWidth.limit_mm, 2)} mm`}
                status={combRes.crackWidth.status}
              />
            </div>

            <SectionCard title="Transverse Strips & Punching Shear">
              <div className="space-y-1 text-[10px] font-mono">
                <div className="flex justify-between"><span className="text-slate-500">{col1.id} Trans. Z:</span><span className="font-semibold">{fmtBar(combRes.flexure.barsZCol1)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">{col2.id} Trans. Z:</span><span className="font-semibold">{fmtBar(combRes.flexure.barsZCol2)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">Mid-Span Z:</span><span className="font-semibold">{fmtBar(combRes.flexure.barsZMid)}</span></div>
                <div className="border-t border-[#EFEFEF] pt-1 flex items-center justify-between">
                  <span className="text-slate-500">Punch {col1.id} ({combRes.punchingCol1.condition}):</span>
                  <StatusBadge status={combRes.punchingCol1.status} label={`${fmt(combRes.punchingCol1.ratio, 2)}`} />
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Punch {col2.id} ({combRes.punchingCol2.condition}):</span>
                  <StatusBadge status={combRes.punchingCol2.status} label={`${fmt(combRes.punchingCol2.ratio, 2)}`} />
                </div>
              </div>
            </SectionCard>

            <ChecksTable checks={combRes.checks} />
            <BbsSummaryCard
              rows={combRes.bbsRows}
              concreteVol_m3={combRes.quantities.concreteVol_m3}
              excavationVol_m3={combRes.quantities.excavationVol_m3}
              formworkArea_m2={combRes.quantities.formworkArea_m2}
              rebarWeightKg={combRes.quantities.rebarWeightKg}
            />
          </div>
        ) : (
          <div className="flex flex-col gap-2 min-w-0">
            <div className="grid grid-cols-2 gap-1.5">
              <KpiTile
                label="R₁ / R₂ (SLS)"
                value={`${fmt(strapRes.equilibrium.R1_sls_kN, 0)} / ${fmt(strapRes.equilibrium.R2_sls_kN, 0)} kN`}
                sub={`ULS ${fmt(strapRes.equilibrium.R1_uls_kN, 0)} / ${fmt(strapRes.equilibrium.R2_uls_kN, 0)}`}
                status={strapRes.equilibrium.R1_sls_kN > 0 && strapRes.equilibrium.R2_sls_kN > 0 ? 'PASS' : 'FAIL'}
              />
              <KpiTile
                label="q₁ / q₂ (SLS)"
                value={`${fmt(strapRes.equilibrium.q1_sls_kPa, 0)} / ${fmt(strapRes.equilibrium.q2_sls_kPa, 0)} kPa`}
                sub={`SBC₁ ${fmt(strapRes.bearingCapacityPad1.qAllowableUsed + strapRes.bearingCapacityPad1.overburdenQ_kPa, 0)}`}
                status={
                  strapRes.equilibrium.q1_sls_kPa <= strapRes.bearingCapacityPad1.qAllowableUsed + strapRes.bearingCapacityPad1.overburdenQ_kPa &&
                  strapRes.equilibrium.q2_sls_kPa <= strapRes.bearingCapacityPad2.qAllowableUsed + strapRes.bearingCapacityPad2.overburdenQ_kPa
                    ? 'PASS'
                    : 'FAIL'
                }
              />
              <KpiTile
                label="Strap Top Steel"
                value={`${strapRes.strapBeam.topBarCount} - T${strapRes.strapBeam.topBarDiaMm}`}
                sub={`Hog ${fmt(strapRes.strapBeam.MuHogMax_kNm, 0)} kNm`}
                accent
              />
              <KpiTile
                label="Strap Bot Steel"
                value={`${strapRes.strapBeam.botBarCount} - T${strapRes.strapBeam.botBarDiaMm}`}
                sub={strapRes.strapBeam.isDoublyReinforced ? 'Doubly reinforced' : `Sag ${fmt(strapRes.strapBeam.MuSagMax_kNm, 0)} kNm`}
                status={strapRes.strapBeam.isDoublyReinforced ? 'WARN' : undefined}
                accent={!strapRes.strapBeam.isDoublyReinforced}
              />
              <KpiTile
                label="Closed Stirrups"
                value={`${strapRes.strapBeam.stirrups.legs}L-T${strapRes.strapBeam.stirrups.diaMm}@${strapRes.strapBeam.stirrups.spacingMm}`}
                sub={`Vu=${fmt(strapRes.strapBeam.VuMax_kN, 0)} kN`}
                status={strapRes.strapBeam.stirrups.status}
              />
              <KpiTile
                label="Side-Face Bars"
                value={strapRes.strapBeam.sideFaceBarsPerFace > 0 ? `${strapRes.strapBeam.sideFaceBarsPerFace}/face T12` : 'Not Req.'}
                sub={`d_eff=${fmtInt(strapRes.strapBeam.dEff_mm)} mm`}
              />
            </div>

            <SectionCard title="Pad 1 & Pad 2 Design Summary">
              <div className="space-y-1 text-[10px] font-mono">
                <div className="flex justify-between"><span className="text-slate-500">Pad 1 Z / X:</span><span className="font-semibold">{fmtBar(strapRes.pad1Design.barsZ)} · {fmtBar(strapRes.pad1Design.barsX)}</span></div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Pad 1 Punch ({strapRes.pad1Design.punching.condition}):</span>
                  <StatusBadge status={strapRes.pad1Design.punching.status} label={fmt(strapRes.pad1Design.punching.ratio, 2)} />
                </div>
                <div className="border-t border-[#EFEFEF] pt-1 flex justify-between"><span className="text-slate-500">Pad 2 X / Z:</span><span className="font-semibold">{fmtBar(strapRes.pad2Design.barsX)} · {fmtBar(strapRes.pad2Design.barsZ)}</span></div>
                <div className="flex items-center justify-between">
                  <span className="text-slate-500">Pad 2 Punch ({strapRes.pad2Design.punching.condition}):</span>
                  <StatusBadge status={strapRes.pad2Design.punching.status} label={fmt(strapRes.pad2Design.punching.ratio, 2)} />
                </div>
              </div>
            </SectionCard>

            <ChecksTable checks={strapRes.checks} />
            <BbsSummaryCard
              rows={strapRes.bbsRows}
              concreteVol_m3={strapRes.quantities.concreteVol_m3}
              excavationVol_m3={strapRes.quantities.excavationVol_m3}
              rebarWeightKg={strapRes.quantities.rebarWeightKg}
            />
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. RAFT / MAT FOUNDATION WINKLER FEM VIEW (CSI SAFE-style Contour Studio)
// ---------------------------------------------------------------------------

export interface RaftMatViewProps {
  initialColumns: RaftColumnLoad[];
  fck?: number;
  fy?: number;
  depthMm?: number;
  soil: SoilProfileParams;
  onSoilChange?: (next: SoilProfileParams) => void;
  onExportTakeoff?: (payload: FoundationTakeoffPayload) => void;
}

type RaftContourLayer = 'pressure' | 'settlement' | 'mxx' | 'mzz' | 'mxy';

function buildFallbackRaftColumns(): RaftColumnLoad[] {
  return [
    { id: 'C1', x_m: -3.0, z_m: -2.5, colB_mm: 400, colH_mm: 400, P_kN: 950, Mx_kNm: 15, Mz_kNm: 10 },
    { id: 'C2', x_m: 3.0, z_m: -2.5, colB_mm: 400, colH_mm: 400, P_kN: 1050, Mx_kNm: -12, Mz_kNm: 10 },
    { id: 'C3', x_m: -3.0, z_m: 2.5, colB_mm: 400, colH_mm: 400, P_kN: 900, Mx_kNm: 10, Mz_kNm: -12 },
    { id: 'C4', x_m: 3.0, z_m: 2.5, colB_mm: 450, colH_mm: 450, P_kN: 1200, Mx_kNm: -18, Mz_kNm: -14 },
  ];
}

export function RaftMatView({
  initialColumns,
  fck = 25,
  fy = 500,
  depthMm = 650,
  soil,
  onExportTakeoff,
}: RaftMatViewProps) {
  const seedCols = useMemo(
    () => (initialColumns && initialColumns.length > 0 ? initialColumns : buildFallbackRaftColumns()),
    [initialColumns]
  );

  // Auto-size initial L/B nicely around columns
  const initSpan = useMemo(() => {
    if (seedCols.length === 0) return { L: 10, B: 8 };
    const maxX = Math.max(...seedCols.map((c) => Math.abs(c.x_m)));
    const maxZ = Math.max(...seedCols.map((c) => Math.abs(c.z_m)));
    return { L: Math.max(6, Math.ceil((maxX * 2 + 2.4) * 2) / 2), B: Math.max(6, Math.ceil((maxZ * 2 + 2.4) * 2) / 2) };
  }, [seedCols]);

  const [L_m, setL] = useState(initSpan.L);
  const [B_m, setB] = useState(initSpan.B);
  const [D_mm, setD] = useState(Math.max(350, depthMm || 650));
  const [Df_m, setDf] = useState(1.5);
  const [ksInput, setKsInput] = useState<string>('');
  const [meshN, setMeshN] = useState(14);
  const [fckVal, setFck] = useState(Math.max(15, fck || 25));
  const [fyVal, setFy] = useState(Math.max(250, fy || 500));
  const [cover_mm, setCover] = useState(50);
  const [includeSelfWeight, setIncludeSW] = useState(true);
  const [columns, setColumns] = useState<RaftColumnLoad[]>(seedCols);

  const [layer, setLayer] = useState<RaftContourLayer>('pressure');
  const [viewMode, setViewMode] = useState<'2d' | '3d'>('2d');
  const [showStrips, setShowStrips] = useState(true);
  const [showPunch, setShowPunch] = useState(true);
  const [showUplift, setShowUplift] = useState(true);
  const [showMesh, setShowMesh] = useState(false);

  const [hoverInfo, setHoverInfo] = useState<{
    x: number;
    z: number;
    w: number;
    q: number;
    mx: number;
    mz: number;
    mxy: number;
  } | null>(null);
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragPos, setDragPos] = useState<{ x: number; z: number } | null>(null);
  const [isManualEdit, setIsManualEdit] = useState(false);
  const [autoSync, setAutoSync] = useState(true);
  const [hasSyncedOnce, setHasSyncedOnce] = useState(false);
  const [optBanner, setOptBanner] = useState<{ text: string; tone: 'pass' | 'fail' } | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);

  const markManual = <T,>(setter: (v: T) => void) => (v: T) => {
    setter(v);
    setIsManualEdit(true);
    setHasSyncedOnce(true);
  };

  const ksNum = parseFloat(ksInput);
  const result = useMemo(
    () =>
      solveRaftWinklerFEM({
        L_m,
        B_m,
        D_mm,
        Df_m,
        columns,
        soil,
        ks_kNm3: Number.isFinite(ksNum) && ksNum >= 500 ? ksNum : undefined,
        nx: meshN,
        nz: meshN,
        fck_MPa: fckVal,
        fy_MPa: fyVal,
        cover_mm,
        includeSelfWeight,
      }),
    [L_m, B_m, D_mm, Df_m, columns, soil, ksNum, meshN, fckVal, fyVal, cover_mm, includeSelfWeight]
  );

  // Select active contour grid & stats
  const activeField = useMemo(() => {
    const grid =
      layer === 'pressure'
        ? result.qGridKPa
        : layer === 'settlement'
        ? result.wGridMm
        : layer === 'mxx'
        ? result.mxGrid
        : layer === 'mzz'
        ? result.mzGrid
        : result.mxyGrid;
    const isSigned = layer === 'mxx' || layer === 'mzz' || layer === 'mxy';
    let min = Infinity;
    let max = -Infinity;
    for (const row of grid) {
      for (const v of row) {
        if (v < min) min = v;
        if (v > max) max = v;
      }
    }
    if (!Number.isFinite(min)) {
      min = 0;
      max = 1;
    }
    const absMax = Math.max(Math.abs(min), Math.abs(max), 1);
    const unit = layer === 'pressure' ? 'kPa' : layer === 'settlement' ? 'mm' : 'kNm/m';
    const label =
      layer === 'pressure'
        ? 'Soil Contact Pressure'
        : layer === 'settlement'
        ? 'SLS Settlement w'
        : layer === 'mxx'
        ? 'ULS Moment Mxx'
        : layer === 'mzz'
        ? 'ULS Moment Mzz'
        : 'ULS Twisting Mxy';
    return { grid, isSigned, min, max, absMax, unit, label };
  }, [layer, result]);

  const punchMap = useMemo(() => {
    const m = new Map<string, PunchingShearResult>();
    result.punchingChecks.forEach((p) => m.set(p.columnId, p));
    return m;
  }, [result.punchingChecks]);

  // SVG coordinate transforms
  const svgW = 600;
  const svgH = 440;
  const padPx = 48;
  const sc = Math.min((svgW - padPx * 2) / Math.max(1, L_m), (svgH - padPx * 2) / Math.max(1, B_m));
  const ox = svgW / 2;
  const oz = svgH / 2;
  const toSvg = (x: number, z: number) => ({ sx: ox + x * sc, sy: oz - z * sc });
  const fromClient = (clientX: number, clientY: number) => {
    const el = svgRef.current;
    if (!el) return { x: 0, z: 0 };
    const rect = el.getBoundingClientRect();
    const sx = ((clientX - rect.left) / rect.width) * svgW;
    const sy = ((clientY - rect.top) / rect.height) * svgH;
    return { x: (sx - ox) / sc, z: (oz - sy) / sc };
  };

  const xs = result.nodesX;
  const zs = result.nodesZ;
  const nxC = xs.length - 1;
  const nzC = zs.length - 1;
  const cellW = (L_m / Math.max(1, nxC)) * sc;
  const cellH = (B_m / Math.max(1, nzC)) * sc;
  const sbcGross = result.bearingCapacity.qAllowableUsed + result.bearingCapacity.overburdenQ_kPa;

  const handleAddColumn = () => {
    const usedIds = new Set(columns.map((c) => c.id));
    let nextNum = 1;
    while (usedIds.has(`C${nextNum}`)) nextNum++;
    setIsManualEdit(true);
    setHasSyncedOnce(true);
    setColumns([
      ...columns,
      {
        id: `C${nextNum}`,
        x_m: 0,
        z_m: 0,
        colB_mm: 400,
        colH_mm: 400,
        P_kN: 800,
        Mx_kNm: 0,
        Mz_kNm: 0,
      },
    ]);
  };

  const handleSyncModel = () => {
    const fresh = initialColumns && initialColumns.length > 0 ? initialColumns : buildFallbackRaftColumns();
    setColumns(fresh);
    const maxX = Math.max(...fresh.map((c) => Math.abs(c.x_m)), 1);
    const maxZ = Math.max(...fresh.map((c) => Math.abs(c.z_m)), 1);
    setL(Math.max(6, Math.ceil((maxX * 2 + 2.4) * 2) / 2));
    setB(Math.max(6, Math.ceil((maxZ * 2 + 2.4) * 2) / 2));
    setIsManualEdit(false);
    setOptBanner(null);
  };

  const updateCol = (idx: number, patch: Partial<RaftColumnLoad>) => {
    setColumns((prev) => prev.map((c, i) => (i === idx ? { ...c, ...patch } : c)));
    setIsManualEdit(true);
    setHasSyncedOnce(true);
  };

  const buildRaftBbsRowsAndWeight = (
    res: ReturnType<typeof solveRaftWinklerFEM>,
    curL: number,
    curB: number,
    curD: number,
    coverEffMm: number
  ): { bbsRows: FoundationBbsRow[]; bbsCardRows: BbsRow[]; rebarWeightKg: number } => {
    const { bbsRows: bbsCardRows, rebarWeightKg } = buildRaftBbsRows(curL, curB, curD, coverEffMm, res.woodArmer);
    const bbsRows: FoundationBbsRow[] = bbsCardRows.map((r) => ({
      mark: r.mark,
      member: r.description,
      shapeCode: 'IS-2502: 21',
      diaMm: r.diaMm,
      spacingOrCount: `@${Math.round(r.spacingMm ?? 150)} c/c`,
      cutLengthM: r.cuttingLengthMm / 1000,
      totalCount: r.count,
      totalLengthM: r.totalLengthM,
      unitWtKgM: unitRebarWtKgM(r.diaMm),
      totalWeightKg: r.weightKg,
      formula: 'L - 2c + 2·(D - 2c - 2d)',
    }));
    return { bbsRows, bbsCardRows, rebarWeightKg };
  };

  const activeRaftBbs = useMemo(
    () => buildRaftBbsRowsAndWeight(result, L_m, B_m, D_mm, Math.max(40, cover_mm)),
    [result, L_m, B_m, D_mm, cover_mm]
  );

  const buildRaftReportData = () => {
    const { bbsRows, rebarWeightKg } = activeRaftBbs;
    const perimeterFormwork_m2 = 2 * (L_m + B_m) * (D_mm / 1000);
    const boqRows = buildShallowBoqRows({
      memberLabel: `Raft / Mat Foundation (${fmt(L_m, 1)}×${fmt(B_m, 1)}m)`,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      concreteVol_m3: result.quantities.concreteVol_m3,
      excavationVol_m3: result.quantities.excavationVol_m3,
      rebarWeightKg,
      formworkArea_m2: perimeterFormwork_m2,
      pccVol_m3: (L_m + 0.3) * (B_m + 0.3) * 0.1,
    });
    const sbcGrossLocal = result.bearingCapacity.qAllowableUsed + result.bearingCapacity.overburdenQ_kPa;

    return {
      bbsRows,
      sheet: {
        title: `Raft / Mat Winkler FEM Design — ${fmt(L_m, 1)} × ${fmt(B_m, 1)} m`,
        projectCode: 'IS2950-RAFT-FEM',
        preparedBy: 'Tensora Foundation Studio',
        dateStr: getTodayDateStr(),
        moduleType: 'Raft / Mat FEM' as const,
        codesApplied: ['IS 2950 (Pt 1):1981', 'IS 456:2000', 'IS 6403:1981', 'IS 8009 (Pt 1):1976', 'IS 2502:1963'],
        geometrySummary: [
          { label: 'Raft Plan (L × B)', value: `${fmt(L_m, 2)} × ${fmt(B_m, 2)} m` },
          { label: 'Thickness (D)', value: `${fmtInt(D_mm)} mm` },
          { label: 'Embedment (Df)', value: `${fmt(Df_m, 2)} m` },
          { label: 'FEM Mesh', value: `${meshN} × ${meshN} (${result.summary.totalNodeCount} nodes)` },
          { label: 'Column Count', value: String(columns.length) },
          { label: 'IS 2950 Rigidity', value: `${result.rigidity.classification} (Kr=${fmt(result.rigidity.kr_IS2950, 2)})` },
        ],
        inputsTable: [
          { param: 'Concrete / Steel Grade', value: `M${fckVal} / Fe${fyVal}` },
          { param: 'Subgrade Modulus (ks)', value: fmtInt(result.summary.ksUsed_kNm3), unit: 'kN/m³' },
          { param: 'Gross Allowable SBC', value: fmt(sbcGrossLocal, 1), unit: 'kPa' },
          { param: 'Soil c / φ / γ / GWT', value: `${soil.c_kPa} / ${soil.phiDeg}° / ${soil.gamma_kNm3} / ${soil.gwtDepth_m}m` },
          { param: 'Include Self-Weight', value: includeSelfWeight ? 'Yes' : 'No' },
          { param: 'Cover', value: String(cover_mm), unit: 'mm' },
        ],
        kpis: [
          { label: 'Overall Status', value: result.overallStatus, status: result.overallStatus },
          { label: 'Max Settlement', value: `${fmt(result.summary.maxSettlement_mm, 1)} mm`, status: result.summary.maxSettlement_mm <= result.settlement.permissible_mm ? 'PASS' : 'FAIL' },
          { label: 'qMax vs Gross SBC', value: `${fmt(result.summary.qMax_kPa, 1)} / ${fmt(sbcGrossLocal, 0)} kPa`, status: result.summary.qMax_kPa <= sbcGrossLocal ? 'PASS' : 'FAIL' },
          { label: 'Uplift Nodes', value: `${result.summary.upliftNodeCount} / ${result.summary.totalNodeCount}`, status: result.summary.upliftNodeCount > 0 ? 'WARN' : 'PASS' },
          { label: 'Eq. Error', value: `${fmt(result.summary.equilibriumErrorPct, 2)}%`, status: result.summary.equilibriumErrorPct <= 1 ? 'PASS' : 'FAIL' },
          { label: 'Concrete / Steel', value: `${fmt(result.quantities.concreteVol_m3, 1)} m³ / ${fmt(rebarWeightKg, 0)} kg` },
        ],
        checks: mapChecksToReport(result.checks),
        bbsRows,
        boqRows,
        notes: [
          `Wood-Armer Peak Moments: MxBot=${fmt(result.woodArmer.peakMxBot_kNmpm, 1)}, MxTop=${fmt(result.woodArmer.peakMxTop_kNmpm, 1)}, MzBot=${fmt(result.woodArmer.peakMzBot_kNmpm, 1)}, MzTop=${fmt(result.woodArmer.peakMzTop_kNmpm, 1)} kNm/m.`,
          `Rebar mass (${fmt(rebarWeightKg, 1)} kg) equals exact Σ(BBS row weights) for full-mat uniform Wood-Armer meshes — verify lap lengths and curtailment per SP 34:1987.`,
          `Columns: ${columns.map((c) => `${c.id}(${fmt(c.x_m, 1)},${fmt(c.z_m, 1)}m, P=${fmt(c.P_kN, 0)}kN)`).join('; ')}.`,
        ],
        svgHtml: svgRef.current?.outerHTML,
      },
    };
  };

  const handleRaftReportPdf = () => {
    openPrintableFoundationReport(buildRaftReportData().sheet);
  };

  const handleRaftBbsCsv = () => {
    exportFoundationBbsCsv(buildRaftReportData().bbsRows, `raft-mat-${fmt(L_m, 0)}x${fmt(B_m, 0)}-bbs.csv`);
  };

  const pushRaftToModel = (
    res: ReturnType<typeof solveRaftWinklerFEM>,
    curL: number,
    curB: number,
    curD: number,
    curFck: number = fckVal,
    manualFlag: boolean = isManualEdit,
    silent: boolean = false
  ) => {
    if (!onExportTakeoff) return;
    if (!silent) setHasSyncedOnce(true);
    const { bbsRows, rebarWeightKg } = buildRaftBbsRowsAndWeight(res, curL, curB, curD, Math.max(40, cover_mm));
    const fw = 2 * (curL + curB) * (curD / 1000);
    const pcc = (curL + 0.3) * (curB + 0.3) * 0.1;
    const boqRows = buildShallowBoqRows({
      memberLabel: `Raft / Mat Foundation (${fmt(curL, 1)}×${fmt(curB, 1)}m)`,
      fck_MPa: curFck,
      fy_MPa: fyVal,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      rebarWeightKg,
      formworkArea_m2: fw,
      pccVol_m3: pcc,
    });
    const maxDia = Math.max(
      res.woodArmer.suggestedBotX.diaMm,
      res.woodArmer.suggestedTopX.diaMm,
      res.woodArmer.suggestedBotZ.diaMm,
      res.woodArmer.suggestedTopZ.diaMm
    );
    const maxPunch = res.punchingChecks.reduce<(typeof res.punchingChecks)[number] | null>(
      (best, cur) => (!best || cur.ratio > best.ratio ? cur : best),
      null
    );
    onExportTakeoff({
      module: `Raft / Mat (${fmt(curL, 1)}×${fmt(curB, 1)}m)`,
      moduleKey: 'Raft',
      foundationTypeLabel: `IS 2950 Raft / Mat FEM (${fmt(curL, 1)}×${fmt(curB, 1)}m)`,
      designStatus: res.overallStatus === 'FAIL' ? 'FAIL' : 'PASS',
      isManualEdit: manualFlag,
      silent,
      concreteVol_m3: res.quantities.concreteVol_m3,
      excavationVol_m3: res.quantities.excavationVol_m3,
      formworkArea_m2: fw,
      rebarWeightKg,
      pccVol_m3: pcc,
      summary: `${fmt(curL, 1)}×${fmt(curB, 1)}×${fmtInt(curD)} mm M${curFck} (${res.rigidity.classification}, ${res.overallStatus}${manualFlag ? ', Manual' : ''})`,
      boqRows,
      bbsRows,
      keyDimensions: [
        { label: 'Plan Size (L × B)', value: `${fmt(curL, 2)} × ${fmt(curB, 2)} m` },
        { label: 'Thickness (D)', value: `${fmtInt(curD)} mm` },
        { label: 'Embedment (Df)', value: `${fmt(Df_m, 2)} m` },
        { label: 'Rigidity / Columns', value: `${res.rigidity.classification} · ${columns.length} cols` },
        { label: 'Bot / Top X Steel', value: `${fmtBar(res.woodArmer.suggestedBotX)} / ${fmtBar(res.woodArmer.suggestedTopX)}` },
        { label: 'Grades', value: `M${curFck} / Fe${fyVal}` },
      ],
      checksSummary: res.checks.slice(0, 16).map((c) => {
        const dec = c.unit === 'MPa' || c.unit === 'ratio' || c.unit === 'mm' ? 2 : 1;
        return { label: c.name, demand: `${fmt(c.demand, dec)} ${c.unit}`, limit: `${fmt(c.capacity, dec)} ${c.unit}`, status: c.status };
      }),
      designMetrics: {
        concreteGrade: curFck,
        steelGrade: fyVal,
        sbcKPa: Number(res.bearingCapacity.qAllowableUsed.toFixed(1)),
        depthMm: Math.round(curD),
        maxPressureKPa: Number(res.summary.qMax_kPa.toFixed(1)),
        maxSettlementMm: Number(res.summary.maxSettlement_mm.toFixed(1)),
        punchingStressMPa: maxPunch ? Number(maxPunch.tauV_MPa.toFixed(2)) : undefined,
        punchingLimitMPa: maxPunch ? Number(maxPunch.limit_MPa.toFixed(2)) : undefined,
        rebarDiaMm: maxDia,
        mainSteelText: `Bot X: ${fmtBar(res.woodArmer.suggestedBotX)}, Top X: ${fmtBar(res.woodArmer.suggestedTopX)}`,
      },
      modelSync: {
        foundationType: 'Raft',
        raftLengthM: curL,
        raftWidthM: curB,
        depthMm: Math.round(curD),
        fck: curFck,
        rebarDia: maxDia,
        sbc: Number(res.bearingCapacity.qAllowableUsed.toFixed(1)),
      },
    });
  };

  const onExportRaftRef = useRef(onExportTakeoff);
  onExportRaftRef.current = onExportTakeoff;
  const lastRaftSyncSigRef = useRef<string>('');
  useEffect(() => {
    if (!onExportRaftRef.current || !autoSync || (!isManualEdit && !hasSyncedOnce)) return;
    const sig = JSON.stringify({ L_m, B_m, D_mm, fckVal, isManualEdit, qMax: result.summary.qMax_kPa, wMax: result.summary.maxSettlement_mm, rebar: result.quantities.rebarWeightKg, conc: result.quantities.concreteVol_m3, status: result.overallStatus });
    if (sig === lastRaftSyncSigRef.current) return;
    const timer = window.setTimeout(() => {
      lastRaftSyncSigRef.current = sig;
      pushRaftToModel(result, L_m, B_m, D_mm, fckVal, isManualEdit, true);
    }, 350);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoSync, isManualEdit, hasSyncedOnce, result, L_m, B_m, D_mm, fckVal]);

  const handleOptimizeRaft = () => {
    const before = `${fmt(L_m, 1)}×${fmt(B_m, 1)}×${fmtInt(D_mm)} mm M${fckVal} (${result.overallStatus})`;
    const ksOpt = Number.isFinite(ksNum) && ksNum >= 500 ? ksNum : undefined;
    const opt = optimizeRaftFoundationIS456({
      L_m,
      B_m,
      D_mm,
      Df_m,
      columns,
      soil,
      ks_kNm3: ksOpt,
      nx: meshN,
      nz: meshN,
      fck_MPa: fckVal,
      fy_MPa: fyVal,
      cover_mm,
      includeSelfWeight,
    });
    const bestL = opt.input.L_m;
    const bestB = opt.input.B_m;
    const bestD = opt.input.D_mm;
    const bestFck = opt.input.fck_MPa ?? fckVal;
    const bestRes = opt.result;
    setL(bestL);
    setB(bestB);
    setD(bestD);
    setFck(bestFck);
    setIsManualEdit(false);
    setHasSyncedOnce(true);
    setOptBanner(
      bestRes.overallStatus === 'PASS'
        ? {
            tone: 'pass',
            text: `${before} → ${fmt(bestL, 1)}×${fmt(bestB, 1)}×${fmtInt(bestD)} mm M${bestFck} (PASS)`,
          }
        : {
            tone: 'fail',
            text: opt.notes.slice(0, 2).join(' | ') || 'Raft infeasible within bounds — consider Piled-Raft or Piles.',
          }
    );
    pushRaftToModel(bestRes, bestL, bestB, bestD, bestFck, false, false);
  };

  const rigidColor =
    result.rigidity.classification === 'Rigid'
      ? 'bg-emerald-50 border-emerald-200 text-emerald-700'
      : result.rigidity.classification === 'Semi-Rigid'
      ? 'bg-amber-50 border-amber-200 text-amber-700'
      : 'bg-sky-50 border-sky-200 text-sky-700';

  return (
    <div className="bg-[#F3F3F3] p-2 min-h-full grid grid-cols-1 xl:grid-cols-[295px_minmax(0,1fr)_330px] gap-2 text-slate-800">
      {/* LEFT PANEL: Mesh, Contours & Column Table */}
      <div className="flex flex-col gap-2 min-w-0">
        <SectionCard
          title="Raft / Mat (IS 2950)"
          icon={<Grid className="w-3.5 h-3.5" />}
          right={<StatusBadge status={result.overallStatus} />}
        >
          <div className="flex flex-col gap-2">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleRaftReportPdf}
                className="flex-1 h-6 px-2 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#004A99] hover:text-[#004A99] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                title="Open A4 printable PDF calculation sheet"
              >
                <FileText className="w-3 h-3" />
                Report (PDF)
              </button>
              <button
                type="button"
                onClick={handleRaftBbsCsv}
                className="flex-1 h-6 px-2 rounded border border-[#D1D1D1] bg-white hover:bg-[#E8F0FE] hover:border-[#004A99] hover:text-[#004A99] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                title="Export nominal IS 2502 mesh BBS CSV"
              >
                <Download className="w-3 h-3" />
                BBS CSV
              </button>
              {onExportTakeoff && (
                <>
                  <button
                    type="button"
                    onClick={handleOptimizeRaft}
                    className="flex-1 h-6 px-2 rounded bg-[#004A99] hover:bg-[#003875] text-white text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors"
                    title="Auto-size raft thickness/plan to pass IS 2950 checks & apply immediately to the main model"
                  >
                    <Sparkles className="w-3 h-3" />
                    Optimize
                  </button>
                  <button
                    type="button"
                    onClick={() => pushRaftToModel(result, L_m, B_m, D_mm, fckVal, isManualEdit, false)}
                    className={`flex-1 h-6 px-2 rounded border text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      isManualEdit
                        ? 'border-emerald-700 bg-emerald-600 hover:bg-emerald-700 text-white'
                        : 'border-emerald-600 bg-emerald-50 hover:bg-emerald-100 text-emerald-700'
                    }`}
                    title="Sync Raft dimensions, BOQ & BBS into the main model, Report & Detailing"
                  >
                    <CheckCircle2 className="w-3 h-3" />
                    Sync Report
                  </button>
                </>
              )}
            </div>
            <div className="flex items-center justify-between gap-1 text-[9.5px]">
              <label className="inline-flex items-center gap-1 font-semibold text-slate-600 cursor-pointer">
                <input type="checkbox" checked={autoSync} onChange={(e) => setAutoSync(e.target.checked)} className="accent-[#004A99]" />
                Auto-Sync
              </label>
              {isManualEdit && (
                <div className="flex items-center gap-1">
                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800 font-bold">
                    Manual Override
                  </span>
                  <button
                    type="button"
                    onClick={handleSyncModel}
                    className="text-[#004A99] hover:underline font-bold cursor-pointer"
                  >
                    Reset Auto
                  </button>
                </div>
              )}
            </div>
            {optBanner && (
              <div
                className={`px-2 py-1 rounded border text-[9.5px] font-semibold ${
                  optBanner.tone === 'pass'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-800'
                }`}
              >
                {optBanner.text}
              </div>
            )}
            <div className="grid grid-cols-3 gap-1.5">
              <NumInput label="L_m" value={L_m} step={0.5} min={2} max={50} onChange={markManual(setL)} />
              <NumInput label="B_m" value={B_m} step={0.5} min={2} max={50} onChange={markManual(setB)} />
              <NumInput label="D_mm" value={D_mm} step={25} min={250} max={2500} onChange={markManual(setD)} />
              <NumInput label="Df_m" value={Df_m} step={0.2} min={0.5} max={10} onChange={markManual(setDf)} />
              <SelectField label="fck" value={fckVal} options={[20, 25, 30, 35, 40].map((v) => ({ value: v, label: `M${v}` }))} onChange={markManual(setFck)} />
              <SelectField label="fy" value={fyVal} options={[415, 500, 550].map((v) => ({ value: v, label: `Fe${v}` }))} onChange={markManual(setFy)} />
            </div>

            <div className="grid grid-cols-[1fr_70px] gap-1.5 items-end">
              <label className="flex flex-col gap-0.5">
                <span className="text-[9.5px] font-semibold text-slate-600">
                  ks (kN/m³) <span className="text-slate-400 font-normal">auto={fmtInt(result.summary.ksUsed_kNm3)}</span>
                </span>
                <div className="flex gap-1">
                  <input
                    type="number"
                    placeholder={`${fmtInt(result.summary.ksUsed_kNm3)} (auto)`}
                    value={ksInput}
                    onChange={(e) => { setKsInput(e.target.value); setIsManualEdit(true); setHasSyncedOnce(true); }}
                    className="w-full h-6 px-1.5 text-[10.5px] font-mono bg-white border border-[#D1D1D1] rounded focus:outline-none focus:border-[#004A99]"
                  />
                  {ksInput && (
                    <button
                      type="button"
                      onClick={() => setKsInput('')}
                      className="px-1.5 h-6 text-[9.5px] font-bold bg-slate-100 border border-[#D1D1D1] rounded hover:bg-slate-200 cursor-pointer"
                      title="Reset to 120 × SBC"
                    >
                      Auto
                    </button>
                  )}
                </div>
              </label>
              <NumInput label="Cover" unit="mm" value={cover_mm} step={5} min={50} max={100} onChange={markManual(setCover)} />
            </div>

            <div className="flex items-center justify-between gap-2 pt-0.5">
              <label className="flex-1 flex flex-col gap-0.5">
                <span className="text-[9.5px] font-semibold text-slate-600 flex justify-between">
                  <span>FEM Mesh (nx×nz)</span>
                  <span className="font-mono text-[#004A99] font-bold">{meshN}×{meshN}</span>
                </span>
                <input
                  type="range"
                  min={10}
                  max={22}
                  step={2}
                  value={meshN}
                  onChange={(e) => { setMeshN(parseInt(e.target.value, 10)); setIsManualEdit(true); setHasSyncedOnce(true); }}
                  className="w-full accent-[#004A99] h-1.5 cursor-pointer"
                />
              </label>
              <label className="flex items-center gap-1 text-[10px] text-slate-700 font-semibold whitespace-nowrap pt-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeSelfWeight}
                  onChange={(e) => { setIncludeSW(e.target.checked); setIsManualEdit(true); setHasSyncedOnce(true); }}
                  className="accent-[#004A99]"
                />
                Self-Wt
              </label>
            </div>

            <div className="border-t border-[#ECECEC] pt-1.5">
              <SelectField<RaftContourLayer>
                label="Contour Layer"
                value={layer}
                options={[
                  { value: 'pressure', label: 'Soil Pressure (kPa)' },
                  { value: 'settlement', label: 'Settlement w (mm)' },
                  { value: 'mxx', label: 'Moment Mxx (kNm/m)' },
                  { value: 'mzz', label: 'Moment Mzz (kNm/m)' },
                  { value: 'mxy', label: 'Twisting Mxy (kNm/m)' },
                ]}
                onChange={setLayer}
              />
              <div className="grid grid-cols-2 gap-x-2 gap-y-1 mt-1.5 text-[10px]">
                {[
                  { label: 'Design Strips', checked: showStrips, set: setShowStrips },
                  { label: 'Punching Badges', checked: showPunch, set: setShowPunch },
                  { label: 'Uplift Nodes', checked: showUplift, set: setShowUplift },
                  { label: 'Mesh Grid', checked: showMesh, set: setShowMesh },
                ].map((o) => (
                  <label key={o.label} className="flex items-center gap-1 text-slate-700 cursor-pointer">
                    <input type="checkbox" checked={o.checked} onChange={(e) => o.set(e.target.checked)} className="accent-[#004A99]" />
                    {o.label}
                  </label>
                ))}
              </div>
            </div>
          </div>
        </SectionCard>

        {/* Editable Column Load Table */}
        <SectionCard
          title={`Column Loads (${columns.length})`}
          icon={<Move className="w-3.5 h-3.5" />}
          right={
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={handleSyncModel}
                className="px-1.5 py-0.5 rounded bg-white border border-[#D1D1D1] hover:bg-[#E8F0FE] text-[#004A99] text-[9.5px] font-bold flex items-center gap-0.5 cursor-pointer"
              >
                <RefreshCw className="w-2.5 h-2.5" />
                Sync
              </button>
              <button
                type="button"
                onClick={handleAddColumn}
                className="px-1.5 py-0.5 rounded bg-[#004A99] hover:bg-[#003875] text-white text-[9.5px] font-bold flex items-center gap-0.5 cursor-pointer"
              >
                <Plus className="w-2.5 h-2.5" />
                Add
              </button>
            </div>
          }
          bodyClassName="p-0"
        >
          <div className="max-h-72 overflow-y-auto overflow-x-auto">
            <table className="w-full min-w-[300px] text-[9px] font-mono border-collapse">
              <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] sticky top-0 z-10 text-slate-600">
                <tr>
                  <th className="py-1 px-1 text-left">ID</th>
                  <th className="py-1 px-0.5">X</th>
                  <th className="py-1 px-0.5">Z</th>
                  <th className="py-1 px-0.5">P</th>
                  <th className="py-1 px-0.5">Mx</th>
                  <th className="py-1 px-0.5">Mz</th>
                  <th className="py-1 px-0.5">b/h</th>
                  <th className="py-1 px-1" />
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF]">
                {columns.map((c, idx) => (
                  <tr key={`${c.id}-${idx}`} className="hover:bg-slate-50">
                    <td className="py-0.5 px-1">
                      <input
                        type="text"
                        value={c.id}
                        onChange={(e) => updateCol(idx, { id: e.target.value })}
                        className="w-9 h-5 px-0.5 text-[9.5px] font-bold text-[#004A99] border border-transparent hover:border-[#D1D1D1] focus:border-[#004A99] rounded bg-transparent"
                      />
                    </td>
                    {(['x_m', 'z_m', 'P_kN', 'Mx_kNm', 'Mz_kNm'] as const).map((field) => (
                      <td key={field} className="py-0.5 px-0.5">
                        <input
                          type="number"
                          step={field === 'x_m' || field === 'z_m' ? 0.25 : field === 'P_kN' ? 50 : 10}
                          value={c[field] ?? 0}
                          onChange={(e) => {
                            const v = parseFloat(e.target.value);
                            if (Number.isFinite(v)) updateCol(idx, { [field]: v });
                          }}
                          className="w-10 h-5 px-0.5 text-[9.5px] text-right border border-[#E0E0E0] rounded bg-white focus:outline-none focus:border-[#004A99]"
                        />
                      </td>
                    ))}
                    <td className="py-0.5 px-0.5 whitespace-nowrap">
                      <input
                        type="number"
                        step={50}
                        min={200}
                        value={c.colB_mm}
                        title="Col B (mm) — H matches on edit if square"
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v)) updateCol(idx, { colB_mm: Math.max(200, v), colH_mm: c.colB_mm === c.colH_mm ? Math.max(200, v) : c.colH_mm });
                        }}
                        className="w-9 h-5 px-0.5 text-[9px] text-right border border-[#E0E0E0] rounded bg-white focus:outline-none focus:border-[#004A99]"
                      />
                    </td>
                    <td className="py-0.5 px-1 text-center">
                      <button
                        type="button"
                        disabled={columns.length <= 1}
                        onClick={() => { setColumns((prev) => prev.filter((_, i) => i !== idx)); setIsManualEdit(true); setHasSyncedOnce(true); }}
                        className="text-slate-400 hover:text-rose-600 disabled:opacity-30 cursor-pointer"
                        title="Remove column"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="px-2 py-1 text-[9px] text-slate-500 bg-[#FAFAFA] border-t border-[#E5E5E5] flex items-center gap-1">
            <Info className="w-2.5 h-2.5 shrink-0" />
            Drag column footprints on the contour canvas to reposition live.
          </div>
        </SectionCard>
      </div>

      {/* CENTER PANEL: Interactive 2D Winkler FEM Contour Canvas */}
      <div className="flex flex-col gap-2 min-w-0">
        <SectionCard
          title={viewMode === '3d' ? '3D Deformed Raft / Mat Surface' : `Winkler FEM Contour — ${activeField.label}`}
          icon={viewMode === '3d' ? <Box className="w-3.5 h-3.5" /> : <Layers className="w-3.5 h-3.5" />}
          right={
            <div className="flex items-center gap-1.5 text-[9.5px] font-mono flex-wrap justify-end">
              <div className="inline-flex rounded border border-[#D1D1D1] overflow-hidden bg-white font-sans">
                <button
                  type="button"
                  onClick={() => setViewMode('2d')}
                  className={`px-2 py-0.5 text-[9.5px] font-bold cursor-pointer flex items-center gap-1 ${
                    viewMode === '2d' ? 'bg-[#004A99] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Layers className="w-2.5 h-2.5" />
                  2D Contour
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('3d')}
                  className={`px-2 py-0.5 text-[9.5px] font-bold border-l border-[#D1D1D1] cursor-pointer flex items-center gap-1 ${
                    viewMode === '3d' ? 'bg-[#004A99] text-white' : 'text-slate-600 hover:bg-slate-50'
                  }`}
                >
                  <Box className="w-2.5 h-2.5" />
                  3D Deformed
                </button>
              </div>
              <span className={`px-1.5 py-0.5 rounded border font-bold ${rigidColor}`}>{result.rigidity.classification}</span>
              <span className={`px-1.5 py-0.5 rounded border font-bold ${
                result.summary.equilibriumErrorPct <= 1 ? 'bg-emerald-50 border-emerald-200 text-emerald-700' : 'bg-rose-50 border-rose-200 text-rose-700'
              }`}>
                Eq err {fmt(result.summary.equilibriumErrorPct, 2)}%
              </span>
            </div>
          }
        >
          {viewMode === '3d' ? (
            <div className="flex flex-col gap-1.5">
              <FoundationViewport3D
                height={440}
                title={`Raft ${fmt(L_m, 1)}×${fmt(B_m, 1)}×${fmtInt(D_mm)} mm (${layer === 'settlement' ? 'Settlement' : 'Contact Pressure'})`}
                scene={{
                  type: 'raft',
                  nodesX: result.nodesX,
                  nodesZ: result.nodesZ,
                  wGridMm: result.wGridMm,
                  qGridKPa: result.qGridKPa,
                  thicknessMm: D_mm,
                  colorBy: layer === 'settlement' ? 'settlement' : 'pressure',
                  columns: columns.map((c) => ({
                    id: c.id,
                    x_m: c.x_m,
                    z_m: c.z_m,
                    colB_mm: c.colB_mm,
                    colH_mm: c.colH_mm,
                  })),
                }}
              />
              <div className="flex flex-wrap items-center justify-between gap-2 text-[9.5px] font-mono text-slate-600 px-1">
                <span>
                  w: <b>{fmt(result.summary.minSettlement_mm, 1)}..{fmt(result.summary.maxSettlement_mm, 1)} mm</b> (Δw={fmt(result.summary.differentialSettlement_mm, 1)} mm)
                </span>
                <span>
                  qMax: <b>{fmt(result.summary.qMax_kPa, 1)} kPa</b> · Uplift nodes: <b>{result.summary.upliftNodeCount}/{result.summary.totalNodeCount}</b>
                </span>
              </div>
            </div>
          ) : (
            <>
              <div className="relative bg-[#F8FAFC] border border-[#E5E5E5] rounded overflow-hidden">
            <svg
              ref={svgRef}
              viewBox={`0 0 ${svgW} ${svgH}`}
              className={`w-full h-auto block select-none ${draggingId ? 'cursor-grabbing' : 'cursor-crosshair'}`}
              onPointerMove={(e) => {
                const { x, z } = fromClient(e.clientX, e.clientY);
                const xc = Math.max(-L_m / 2, Math.min(L_m / 2, x));
                const zc = Math.max(-B_m / 2, Math.min(B_m / 2, z));
                if (draggingId) {
                  setDragPos({ x: Number(xc.toFixed(2)), z: Number(zc.toFixed(2)) });
                }
                if (Math.abs(x) <= L_m / 2 && Math.abs(z) <= B_m / 2) {
                  setHoverInfo({
                    x,
                    z,
                    w: sampleGridBilinear(xs, zs, result.wGridMm, x, z),
                    q: sampleGridBilinear(xs, zs, result.qGridKPa, x, z),
                    mx: sampleGridBilinear(xs, zs, result.mxGrid, x, z),
                    mz: sampleGridBilinear(xs, zs, result.mzGrid, x, z),
                    mxy: sampleGridBilinear(xs, zs, result.mxyGrid, x, z),
                  });
                } else {
                  setHoverInfo(null);
                }
              }}
              onPointerUp={() => {
                if (draggingId && dragPos) {
                  setIsManualEdit(true);
                  setHasSyncedOnce(true);
                  setColumns((prev) =>
                    prev.map((c) => (c.id === draggingId ? { ...c, x_m: dragPos.x, z_m: dragPos.z } : c))
                  );
                }
                setDraggingId(null);
                setDragPos(null);
              }}
              onPointerLeave={() => {
                setHoverInfo(null);
                if (draggingId && dragPos) {
                  setIsManualEdit(true);
                  setHasSyncedOnce(true);
                  setColumns((prev) =>
                    prev.map((c) => (c.id === draggingId ? { ...c, x_m: dragPos.x, z_m: dragPos.z } : c))
                  );
                  setDraggingId(null);
                  setDragPos(null);
                }
              }}
            >
              <rect width={svgW} height={svgH} fill="#F8FAFC" />

              {/* Contour quads */}
              {Array.from({ length: Math.max(0, nzC) }, (_, iz) =>
                Array.from({ length: Math.max(0, nxC) }, (_, ix) => {
                  const g = activeField.grid;
                  const val = 0.25 * (g[iz][ix] + g[iz][ix + 1] + g[iz + 1][ix] + g[iz + 1][ix + 1]);
                  const qCell =
                    0.25 *
                    (result.qGridKPa[iz][ix] +
                      result.qGridKPa[iz][ix + 1] +
                      result.qGridKPa[iz + 1][ix] +
                      result.qGridKPa[iz + 1][ix + 1]);
                  const pt = toSvg(xs[ix], zs[iz + 1]);
                  let fillCol: string;
                  if (layer === 'pressure' && qCell <= 0.01) {
                    fillCol = '#E2E8F0';
                  } else if (activeField.isSigned) {
                    fillCol = sampleDivergingColor(val, activeField.absMax);
                  } else {
                    fillCol = sampleHeatColor((val - activeField.min) / Math.max(1e-6, activeField.max - activeField.min));
                  }
                  return (
                    <rect
                      key={`${iz}-${ix}`}
                      x={pt.sx - 0.35}
                      y={pt.sy - 0.35}
                      width={cellW + 0.7}
                      height={cellH + 0.7}
                      fill={fillCol}
                      stroke={showMesh ? 'rgba(15,23,42,0.18)' : 'none'}
                      strokeWidth={showMesh ? 0.6 : 0}
                    />
                  );
                })
              )}

              {/* Design strips overlay */}
              {showStrips &&
                result.designStrips.map((st) => {
                  const isCol = st.kind === 'Column';
                  if (st.direction === 'X') {
                    const yTop = oz - (st.coord_m + st.width_m / 2) * sc;
                    const yClipTop = Math.max(oz - (B_m * sc) / 2, yTop);
                    const yClipBot = Math.min(oz + (B_m * sc) / 2, oz - (st.coord_m - st.width_m / 2) * sc);
                    return (
                      <rect
                        key={st.id}
                        x={ox - (L_m * sc) / 2}
                        y={yClipTop}
                        width={L_m * sc}
                        height={Math.max(0, yClipBot - yClipTop)}
                        fill={isCol ? 'rgba(0,74,153,0.10)' : 'rgba(16,185,129,0.08)'}
                        stroke={isCol ? '#004A99' : '#059669'}
                        strokeWidth={isCol ? 0.9 : 0.8}
                        strokeDasharray={isCol ? '5 3' : '2 3'}
                        pointerEvents="none"
                      />
                    );
                  }
                  const xLeft = Math.max(ox - (L_m * sc) / 2, ox + (st.coord_m - st.width_m / 2) * sc);
                  const xRight = Math.min(ox + (L_m * sc) / 2, ox + (st.coord_m + st.width_m / 2) * sc);
                  return (
                    <rect
                      key={st.id}
                      x={xLeft}
                      y={oz - (B_m * sc) / 2}
                      width={Math.max(0, xRight - xLeft)}
                      height={B_m * sc}
                      fill={isCol ? 'rgba(0,74,153,0.08)' : 'rgba(16,185,129,0.06)'}
                      stroke={isCol ? '#004A99' : '#059669'}
                      strokeWidth={0.8}
                      strokeDasharray={isCol ? '5 3' : '2 3'}
                      pointerEvents="none"
                    />
                  );
                })}

              {/* Uplift markers (where q == 0) */}
              {showUplift &&
                zs.map((z, iz) =>
                  xs.map((x, ix) => {
                    if (result.qGridKPa[iz][ix] > 0.01) return null;
                    const pt = toSvg(x, z);
                    return (
                      <g key={`up-${iz}-${ix}`} stroke="#0F172A" strokeWidth={1.1} opacity={0.85} pointerEvents="none">
                        <line x1={pt.sx - 2.6} y1={pt.sy - 2.6} x2={pt.sx + 2.6} y2={pt.sy + 2.6} />
                        <line x1={pt.sx + 2.6} y1={pt.sy - 2.6} x2={pt.sx - 2.6} y2={pt.sy + 2.6} />
                      </g>
                    );
                  })
                )}

              {/* Raft outer border */}
              <rect
                x={ox - (L_m * sc) / 2}
                y={oz - (B_m * sc) / 2}
                width={L_m * sc}
                height={B_m * sc}
                fill="none"
                stroke="#0F172A"
                strokeWidth={2}
                pointerEvents="none"
              />

              {/* Columns + punching badges (draggable!) */}
              {columns.map((c) => {
                const isDrag = draggingId === c.id && dragPos !== null;
                const xDraw = isDrag ? dragPos.x : c.x_m;
                const zDraw = isDrag ? dragPos.z : c.z_m;
                const pt = toSvg(xDraw, zDraw);
                const bwPx = Math.max(10, (c.colB_mm / 1000) * sc);
                const bhPx = Math.max(10, (c.colH_mm / 1000) * sc);
                const punch = punchMap.get(c.id);
                const pillBg =
                  !punch ? '#64748B' : punch.ratio > 1.0 ? '#DC2626' : punch.ratio > 0.85 ? '#D97706' : '#059669';
                const dAvg = Math.max(100, D_mm - cover_mm - 18);
                const cl = getPunchingClip(xDraw, zDraw, c.colB_mm, c.colH_mm, dAvg, L_m, B_m);
                const pTL = toSvg(cl.xMin, cl.zMax);
                const pBR = toSvg(cl.xMax, cl.zMin);

                return (
                  <g
                    key={c.id}
                    className="cursor-grab active:cursor-grabbing"
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      setDraggingId(c.id);
                      setDragPos({ x: c.x_m, z: c.z_m });
                    }}
                  >
                    {showPunch && (
                      <rect
                        x={pTL.sx}
                        y={pTL.sy}
                        width={Math.max(0, pBR.sx - pTL.sx)}
                        height={Math.max(0, pBR.sy - pTL.sy)}
                        fill="none"
                        stroke={pillBg}
                        strokeWidth={1.3}
                        strokeDasharray="3 2"
                        opacity={0.9}
                      />
                    )}
                    <rect
                      x={pt.sx - bwPx / 2}
                      y={pt.sy - bhPx / 2}
                      width={bwPx}
                      height={bhPx}
                      fill={isDrag ? '#004A99' : '#0F172A'}
                      stroke="#FFFFFF"
                      strokeWidth={1.5}
                      rx={1}
                    />
                    <text x={pt.sx} y={pt.sy + 3} textAnchor="middle" fontSize={8} fontWeight={700} fontFamily="monospace" fill="white" pointerEvents="none">
                      {c.id}
                    </text>
                    {showPunch && punch && (
                      <g transform={`translate(${pt.sx}, ${pt.sy - bhPx / 2 - 11})`} pointerEvents="none">
                        <rect x={-18} y={-8} width={36} height={13} rx={3} fill={pillBg} stroke="white" strokeWidth={0.9} />
                        <text x={0} y={1.5} textAnchor="middle" fontSize={8} fontWeight={700} fontFamily="monospace" fill="white">
                          {fmt(punch.ratio, 2)}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Dimensions */}
              <text x={ox} y={oz + (B_m * sc) / 2 + 24} textAnchor="middle" fontSize={10} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                L = {fmt(L_m, 2)} m ({meshN} div)
              </text>
              <g transform={`translate(${ox + (L_m * sc) / 2 + 22},${oz}) rotate(-90)`}>
                <text x={0} y={0} textAnchor="middle" fontSize={10} fontFamily="monospace" fontWeight={700} fill="#0F172A">
                  B = {fmt(B_m, 2)} m
                </text>
              </g>
            </svg>

            {/* Live Hover Readout Pill */}
            <div className="px-2.5 py-1 bg-slate-900 text-white text-[9.5px] font-mono flex items-center justify-between gap-2 flex-wrap">
              {hoverInfo ? (
                <>
                  <span>x={fmt(hoverInfo.x, 2)}m, z={fmt(hoverInfo.z, 2)}m</span>
                  <span>
                    w=<b className="text-cyan-300">{fmt(hoverInfo.w, 2)}</b>mm · q=<b className="text-yellow-300">{fmt(hoverInfo.q, 1)}</b>kPa
                  </span>
                  <span>
                    Mxx={fmt(hoverInfo.mx, 1)} · Mzz={fmt(hoverInfo.mz, 1)} · Mxy={fmt(hoverInfo.mxy, 1)} kNm/m
                  </span>
                </>
              ) : (
                <>
                  <span className="text-slate-300">Hover anywhere over mat for nodal readout · Drag columns to edit layout</span>
                  <span className="text-slate-300">
                    w: {fmt(result.summary.minSettlement_mm, 1)}..{fmt(result.summary.maxSettlement_mm, 1)} mm · qMax: {fmt(result.summary.qMax_kPa, 1)} kPa
                  </span>
                </>
              )}
            </div>
          </div>

          <ColorBarLegend
            min={activeField.isSigned ? -activeField.absMax : activeField.min}
            max={activeField.isSigned ? activeField.absMax : activeField.max}
            unit={activeField.unit}
            diverging={activeField.isSigned}
            limitValue={layer === 'pressure' ? sbcGross : layer === 'settlement' ? result.settlement.permissible_mm : undefined}
            limitLabel={layer === 'pressure' ? 'Gross SBC' : layer === 'settlement' ? 'IS 1904 Limit' : undefined}
          />
            </>
          )}
        </SectionCard>

        {/* Wood-Armer Summary Bar */}
        <SectionCard title="Wood-Armer Design Moments & Suggested Mesh Steel" icon={<Ruler className="w-3.5 h-3.5" />}>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            <KpiTile label="Peak Mx Bot" value={`${fmt(result.woodArmer.peakMxBot_kNmpm, 1)} kNm/m`} sub={fmtBar(result.woodArmer.suggestedBotX)} accent />
            <KpiTile label="Peak Mx Top" value={`${fmt(result.woodArmer.peakMxTop_kNmpm, 1)} kNm/m`} sub={fmtBar(result.woodArmer.suggestedTopX)} accent />
            <KpiTile label="Peak Mz Bot" value={`${fmt(result.woodArmer.peakMzBot_kNmpm, 1)} kNm/m`} sub={fmtBar(result.woodArmer.suggestedBotZ)} accent />
            <KpiTile label="Peak Mz Top" value={`${fmt(result.woodArmer.peakMzTop_kNmpm, 1)} kNm/m`} sub={fmtBar(result.woodArmer.suggestedTopZ)} accent />
          </div>
        </SectionCard>
      </div>

      {/* RIGHT PANEL: Rigidity, Strips, Punching & Checks */}
      <div className="flex flex-col gap-2 min-w-0">
        <div className="grid grid-cols-2 gap-1.5">
          <KpiTile
            label="IS 2950 Kr Rigidity"
            value={`Kr = ${fmt(result.rigidity.kr_IS2950, 2)}`}
            sub={`${result.rigidity.classification} · Lc=${fmt(result.rigidity.characteristicLength_m, 2)}m`}
            accent
          />
          <KpiTile
            label="Uplift Nodes"
            value={`${result.summary.upliftNodeCount} / ${result.summary.totalNodeCount}`}
            sub={`${result.summary.upliftIterations} iter · eq ${fmt(result.summary.equilibriumErrorPct, 2)}%`}
            status={result.summary.upliftNodeCount > result.summary.totalNodeCount * 0.5 ? 'FAIL' : result.summary.upliftNodeCount > 0 ? 'WARN' : 'PASS'}
          />
          <KpiTile
            label="Max FEM Settlement"
            value={`${fmt(result.summary.maxSettlement_mm, 1)} mm`}
            sub={`Limit ${fmt(result.settlement.permissible_mm, 0)} mm (Δw=${fmt(result.summary.differentialSettlement_mm, 1)})`}
            status={result.summary.maxSettlement_mm <= result.settlement.permissible_mm ? 'PASS' : 'FAIL'}
          />
          <KpiTile
            label="qMax vs Gross SBC"
            value={`${fmt(result.summary.qMax_kPa, 1)} kPa`}
            sub={`Allow ${fmt(sbcGross, 0)} · Avg ${fmt(result.summary.qAvg_kPa, 0)}`}
            status={result.summary.qMax_kPa <= sbcGross ? 'PASS' : 'FAIL'}
          />
        </div>

        {/* Design Strips Table */}
        <SectionCard title={`Design Strips (${result.designStrips.length})`} bodyClassName="p-0">
          <div className="max-h-40 overflow-y-auto overflow-x-auto">
            <table className="w-full text-[9.5px] font-mono border-collapse">
              <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] sticky top-0 text-slate-600">
                <tr>
                  <th className="py-1 px-1.5 text-left">Strip</th>
                  <th className="py-1 px-1 text-right">w(m)</th>
                  <th className="py-1 px-1 text-right">Mbot</th>
                  <th className="py-1 px-1 text-right">Mtop</th>
                  <th className="py-1 px-1.5 text-right">Bot / Top Steel</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF]">
                {result.designStrips.map((st) => (
                  <tr key={st.id} className="hover:bg-slate-50">
                    <td className="py-1 px-1.5 font-bold text-[#004A99]">
                      {st.id}
                      <span className="text-[8.5px] font-sans font-normal text-slate-400 ml-1">{st.kind === 'Column' ? 'Col' : 'Mid'}</span>
                    </td>
                    <td className="py-1 px-1 text-right text-slate-600">{fmt(st.width_m, 1)}</td>
                    <td className="py-1 px-1 text-right text-slate-700">{fmt(st.mBotPeak_kNmpm, 0)}</td>
                    <td className="py-1 px-1 text-right text-slate-700">{fmt(st.mTopPeak_kNmpm, 0)}</td>
                    <td className="py-1 px-1.5 text-right whitespace-nowrap text-slate-800">
                      <div>B: T{st.barsBot.diaMm}@{st.barsBot.spacingMm}</div>
                      <div className="text-slate-500">T: T{st.barsTop.diaMm}@{st.barsTop.spacingMm}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>

        {/* Per-Column Punching Shear Table */}
        <SectionCard title="Per-Column Punching Shear (d/2)" bodyClassName="p-0">
          <div className="max-h-40 overflow-y-auto overflow-x-auto">
            <table className="w-full text-[9.5px] font-mono border-collapse">
              <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] sticky top-0 text-slate-600">
                <tr>
                  <th className="py-1 px-1.5 text-left">Col</th>
                  <th className="py-1 px-1">Cond.</th>
                  <th className="py-1 px-1 text-right">τv / Lim</th>
                  <th className="py-1 px-1 text-right">Ratio</th>
                  <th className="py-1 px-1.5 text-center">St</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF]">
                {result.punchingChecks.map((p) => (
                  <tr key={p.columnId} className={p.status === 'FAIL' ? 'bg-rose-50/50' : 'hover:bg-slate-50'}>
                    <td className="py-1 px-1.5 font-bold text-slate-800">{p.columnId}</td>
                    <td className="py-1 px-1 text-slate-600">{p.condition} ({p.activeSides}S)</td>
                    <td className="py-1 px-1 text-right text-slate-700">
                      {fmt(p.tauV_MPa, 2)}/{fmt(p.limit_MPa, 2)}
                    </td>
                    <td className="py-1 px-1 text-right font-semibold">{fmt(p.ratio, 2)}</td>
                    <td className="py-1 px-1.5 text-center">
                      <StatusBadge status={p.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </SectionCard>

        <ChecksTable checks={result.checks} />

        <BbsSummaryCard
          rows={activeRaftBbs.bbsCardRows}
          concreteVol_m3={result.quantities.concreteVol_m3}
          excavationVol_m3={result.quantities.excavationVol_m3}
          rebarWeightKg={activeRaftBbs.rebarWeightKg}
        />
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 4. SOIL BEARING CAPACITY (IS 6403) & SETTLEMENT (IS 8009) VIEW
// ---------------------------------------------------------------------------

export interface SoilCodeViewProps {
  soil: SoilProfileParams;
  onSoilChange: (next: SoilProfileParams) => void;
  defaultB_m?: number;
  defaultL_m?: number;
  defaultDf_m?: number;
  onApplySbcToModel?: (sbc_kPa: number, updatedSoil: SoilProfileParams) => void;
}

const SOIL_PRESETS: ReadonlyArray<{ name: string; params: SoilProfileParams }> = [
  {
    name: 'Soft Clay',
    params: { c_kPa: 25, phiDeg: 0, gamma_kNm3: 16.5, gammaSat_kNm3: 17.5, gwtDepth_m: 1.0, shearMode: 'Local', fos: 3.0, Es_kPa: 4500, nu: 0.45, soilType: 'Clay', frictionCoeff: 0.25 },
  },
  {
    name: 'Loose Sand',
    params: { c_kPa: 0, phiDeg: 28, gamma_kNm3: 17.0, gammaSat_kNm3: 19.0, gwtDepth_m: 2.0, shearMode: 'Local', fos: 2.5, Es_kPa: 12000, nu: 0.32, soilType: 'Sand', frictionCoeff: 0.38 },
  },
  {
    name: 'Medium Silt/Clay',
    params: { c_kPa: 35, phiDeg: 18, gamma_kNm3: 18.0, gammaSat_kNm3: 19.5, gwtDepth_m: 2.5, shearMode: 'Auto', fos: 2.5, Es_kPa: 14000, nu: 0.40, soilType: 'Layered', frictionCoeff: 0.35 },
  },
  {
    name: 'Stiff Clay',
    params: { c_kPa: 75, phiDeg: 5, gamma_kNm3: 19.0, gammaSat_kNm3: 20.5, gwtDepth_m: 3.5, shearMode: 'General', fos: 2.5, Es_kPa: 20000, nu: 0.42, soilType: 'Clay', frictionCoeff: 0.35 },
  },
  {
    name: 'Dense Sand',
    params: { c_kPa: 0, phiDeg: 38, gamma_kNm3: 19.5, gammaSat_kNm3: 21.0, gwtDepth_m: 4.0, shearMode: 'General', fos: 2.5, Es_kPa: 45000, nu: 0.28, soilType: 'Sand', frictionCoeff: 0.52 },
  },
  {
    name: 'Hard Murrum/Rock',
    params: { c_kPa: 120, phiDeg: 40, gamma_kNm3: 21.0, gammaSat_kNm3: 22.0, gwtDepth_m: 6.0, shearMode: 'General', fos: 2.5, Es_kPa: 120000, nu: 0.25, soilType: 'Sand', frictionCoeff: 0.58 },
  },
];

export function SoilCodeView({
  soil,
  onSoilChange,
  defaultB_m = 2.0,
  defaultL_m = 2.0,
  defaultDf_m = 1.5,
  onApplySbcToModel,
}: SoilCodeViewProps) {
  const [B_m, setB] = useState(defaultB_m);
  const [L_m, setL] = useState(defaultL_m);
  const [Df_m, setDf] = useState(defaultDf_m);
  const [foundationType, setFoundationType] = useState<'Isolated' | 'Combined' | 'Strap' | 'Raft'>('Isolated');
  const [inclinationDeg, setInclination] = useState(0);

  const [hasClayLayer, setHasClayLayer] = useState(soil.soilType === 'Clay');
  const [clayLayer, setClayLayer] = useState<ConsolidationLayer>({
    thickness_m: 3.0,
    depthToMid_m: 2.0,
    cc: 0.28,
    cr: 0.05,
    e0: 0.85,
    pc_kPa: 85,
  });
  const [drainage, setDrainage] = useState<'Single' | 'Double'>('Double');
  const [cv_m2PerYear, setCv] = useState(2.5);
  const [consHoverIdx, setConsHoverIdx] = useState<number | null>(null);
  const [appliedFlash, setAppliedFlash] = useState(false);

  const bc = useMemo(
    () => computeIS6403BearingCapacity(soil, B_m, L_m, Df_m, inclinationDeg),
    [soil, B_m, L_m, Df_m, inclinationDeg]
  );

  const settlement = useMemo(
    () =>
      computeIS8009Settlement({
        qNet_kPa: bc.qAllowableUsed,
        B_m,
        L_m,
        Df_m,
        soilType: soil.soilType ?? (soil.phiDeg >= 20 ? 'Sand' : 'Clay'),
        foundationType,
        Es_kPa: soil.Es_kPa,
        nu: soil.nu,
        isRigid: true,
        clayLayers: hasClayLayer ? [clayLayer] : undefined,
        gamma_kNm3: soil.gamma_kNm3,
        gammaSat_kNm3: soil.gammaSat_kNm3,
        gwtDepth_m: soil.gwtDepth_m,
      }),
    [bc.qAllowableUsed, B_m, L_m, Df_m, soil, foundationType, hasClayLayer, clayLayer]
  );

  const updateSoil = (patch: Partial<SoilProfileParams>) => onSoilChange({ ...soil, ...patch });

  // Terzaghi IS 8009 time-rate consolidation curve when clay layer is enabled
  const consolidationCurve = useMemo(() => {
    if (!hasClayLayer) return null;
    const baseProbe = computeConsolidationTimeCurve({
      ultimateConsolidationMm: settlement.consolidationSettlement_mm,
      drainagePathH_m: Math.max(0.2, clayLayer.thickness_m),
      drainage,
      cv_m2PerYear: Math.max(0.05, cv_m2PerYear),
    });
    const maxMonths = Math.max(
      24,
      Math.min(360, Math.ceil((Math.max(baseProbe.t95Months, 24) * 1.1) / 12) * 12)
    );
    const monthsList = Array.from({ length: 29 }, (_, i) => Number(((i / 28) * maxMonths).toFixed(2)));
    const curve = computeConsolidationTimeCurve({
      ultimateConsolidationMm: settlement.consolidationSettlement_mm,
      drainagePathH_m: Math.max(0.2, clayLayer.thickness_m),
      drainage,
      cv_m2PerYear: Math.max(0.05, cv_m2PerYear),
      monthsList,
    });
    return { ...curve, maxMonths };
  }, [hasClayLayer, settlement.consolidationSettlement_mm, clayLayer.thickness_m, drainage, cv_m2PerYear]);

  // Bearing term breakdown for visual bar
  const termC = bc.effectiveCKPa * bc.Nc * bc.sc * bc.dc * bc.ic;
  const termQ = bc.overburdenQ_kPa * (bc.Nq - 1) * bc.sq * bc.dq * bc.iq;
  const termG = 0.5 * Math.min(B_m, L_m) * soil.gamma_kNm3 * bc.Ngamma * bc.sg * bc.dg * bc.ig * bc.wPrime;
  const termSum = Math.max(1e-6, termC + termQ + termG);

  const handleApply = () => {
    const sbcVal = Number(bc.qAllowableUsed.toFixed(1));
    if (onApplySbcToModel) {
      onApplySbcToModel(sbcVal, soil);
    } else {
      onSoilChange({ ...soil, presumedSbc_kPa: sbcVal });
    }
    setAppliedFlash(true);
    window.setTimeout(() => setAppliedFlash(false), 1400);
  };

  return (
    <div className="bg-[#F3F3F3] p-2 min-h-full flex flex-col gap-2 text-slate-800">
      {/* Quick Presets Bar */}
      <div className="bg-white border border-[#D1D1D1] rounded px-2.5 py-1.5 flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 mr-1">Soil Presets:</span>
          {SOIL_PRESETS.map((p) => (
            <button
              key={p.name}
              type="button"
              onClick={() => {
                onSoilChange({ ...p.params, presumedSbc_kPa: undefined });
                setHasClayLayer(p.params.soilType === 'Clay');
              }}
              className="px-2 py-0.5 rounded text-[10px] font-semibold bg-[#F9F9F9] hover:bg-[#E8F0FE] hover:text-[#004A99] border border-[#D1D1D1] text-slate-700 cursor-pointer transition-colors"
            >
              {p.name}
            </button>
          ))}
        </div>
        <button
          type="button"
          onClick={handleApply}
          className={`h-7 px-3 rounded text-[10.5px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
            appliedFlash
              ? 'bg-emerald-600 text-white'
              : 'bg-[#004A99] hover:bg-[#003875] text-white'
          }`}
        >
          <CheckCircle2 className="w-3.5 h-3.5" />
          {appliedFlash ? 'SBC Applied!' : `Apply SBC (${fmt(bc.qAllowableUsed, 0)} kPa) to Model`}
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-[310px_minmax(0,1fr)_minmax(0,1fr)] gap-2 flex-1">
        {/* LEFT: Soil & Consolidation Inputs */}
        <div className="flex flex-col gap-2 min-w-0">
          <SectionCard title="Soil Profile Parameters" icon={<SlidersHorizontal className="w-3.5 h-3.5" />}>
            <div className="grid grid-cols-2 gap-1.5">
              <SelectField<SoilClassification>
                label="Soil Type"
                value={soil.soilType ?? 'Sand'}
                options={[
                  { value: 'Sand', label: 'Sand / Cohesionless' },
                  { value: 'Clay', label: 'Clay / Cohesive' },
                  { value: 'Layered', label: 'Layered / c-φ' },
                ]}
                onChange={(v) => updateSoil({ soilType: v })}
              />
              <SelectField<ShearFailureMode>
                label="Shear Mode"
                value={soil.shearMode ?? 'Auto'}
                options={[
                  { value: 'Auto', label: 'Auto (IS 6403)' },
                  { value: 'General', label: 'General Shear' },
                  { value: 'Local', label: 'Local Shear (2/3)' },
                ]}
                onChange={(v) => updateSoil({ shearMode: v })}
              />
              <NumInput label="Cohesion c" unit="kPa" value={soil.c_kPa} step={5} min={0} max={500} onChange={(v) => updateSoil({ c_kPa: v })} />
              <NumInput label="Friction φ" unit="deg" value={soil.phiDeg} step={1} min={0} max={50} onChange={(v) => updateSoil({ phiDeg: v })} />
              <NumInput label="Unit Wt γ" unit="kN/m³" value={soil.gamma_kNm3} step={0.5} min={12} max={26} onChange={(v) => updateSoil({ gamma_kNm3: v })} />
              <NumInput label="Sat Wt γsat" unit="kN/m³" value={soil.gammaSat_kNm3} step={0.5} min={14} max={27} onChange={(v) => updateSoil({ gammaSat_kNm3: v })} />
              <NumInput label="GWT Depth" unit="m" value={soil.gwtDepth_m} step={0.25} min={0} max={20} onChange={(v) => updateSoil({ gwtDepth_m: v })} />
              <NumInput label="FOS" value={soil.fos ?? 2.5} step={0.1} min={1.5} max={5} onChange={(v) => updateSoil({ fos: v })} />
              <NumInput label="Modulus Es" unit="kPa" value={soil.Es_kPa ?? 20000} step={1000} min={1000} onChange={(v) => updateSoil({ Es_kPa: v })} />
              <NumInput label="Poisson ν" value={soil.nu ?? 0.35} step={0.02} min={0.1} max={0.49} onChange={(v) => updateSoil({ nu: v })} />
              <NumInput label="Friction μ" value={soil.frictionCoeff ?? 0.4} step={0.02} min={0.1} max={0.9} onChange={(v) => updateSoil({ frictionCoeff: v })} />
              <label className="flex flex-col gap-0.5 min-w-0">
                <span className="text-[9.5px] font-semibold text-slate-600 truncate">Presumed SBC (kPa)</span>
                <input
                  type="number"
                  placeholder="Auto IS 6403"
                  value={soil.presumedSbc_kPa ?? ''}
                  onChange={(e) => {
                    const raw = e.target.value.trim();
                    updateSoil({ presumedSbc_kPa: raw === '' ? undefined : Math.max(10, parseFloat(raw) || 0) });
                  }}
                  className="w-full h-6 px-1.5 text-[11px] font-mono bg-white border border-[#D1D1D1] rounded focus:outline-none focus:border-[#004A99]"
                />
              </label>
            </div>
          </SectionCard>

          <SectionCard title="Preview Footing Geometry" icon={<Ruler className="w-3.5 h-3.5" />}>
            <div className="grid grid-cols-2 gap-1.5">
              <NumInput label="Width B" unit="m" value={B_m} step={0.2} min={0.5} max={25} onChange={setB} />
              <NumInput label="Length L" unit="m" value={L_m} step={0.2} min={0.5} max={35} onChange={setL} />
              <NumInput label="Depth Df" unit="m" value={Df_m} step={0.1} min={0.3} max={10} onChange={setDf} />
              <NumInput label="Load Incl." unit="deg" value={inclinationDeg} step={1} min={0} max={35} onChange={setInclination} />
              <SelectField<'Isolated' | 'Combined' | 'Strap' | 'Raft'>
                label="Footing Type"
                value={foundationType}
                options={[
                  { value: 'Isolated', label: 'Isolated' },
                  { value: 'Combined', label: 'Combined' },
                  { value: 'Strap', label: 'Strap' },
                  { value: 'Raft', label: 'Raft / Mat' },
                ]}
                onChange={setFoundationType}
              />
              <SelectField<FootingShape>
                label="Shape Override"
                value={soil.shape ?? 'Rectangle'}
                options={[
                  { value: 'Square', label: 'Square' },
                  { value: 'Rectangle', label: 'Rectangle' },
                  { value: 'Strip', label: 'Strip' },
                  { value: 'Circle', label: 'Circle' },
                ]}
                onChange={(v) => updateSoil({ shape: v })}
              />
            </div>
          </SectionCard>

          <SectionCard
            title="Clay Consolidation Layer"
            right={
              <label className="flex items-center gap-1 text-[10px] font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hasClayLayer}
                  onChange={(e) => setHasClayLayer(e.target.checked)}
                  className="accent-[#004A99]"
                />
                Enable
              </label>
            }
          >
            <div className={`grid grid-cols-3 gap-1.5 ${hasClayLayer ? '' : 'opacity-45 pointer-events-none'}`}>
              <NumInput label="H" unit="m" value={clayLayer.thickness_m} step={0.5} min={0.2} onChange={(v) => setClayLayer({ ...clayLayer, thickness_m: v })} />
              <NumInput label="z_mid" unit="m" value={clayLayer.depthToMid_m} step={0.5} min={0.2} onChange={(v) => setClayLayer({ ...clayLayer, depthToMid_m: v })} />
              <NumInput label="e0" value={clayLayer.e0} step={0.05} min={0.2} max={3} onChange={(v) => setClayLayer({ ...clayLayer, e0: v })} />
              <NumInput label="Cc" value={clayLayer.cc} step={0.02} min={0} max={2} onChange={(v) => setClayLayer({ ...clayLayer, cc: v })} />
              <NumInput label="Cr" value={clayLayer.cr ?? 0} step={0.01} min={0} max={1} onChange={(v) => setClayLayer({ ...clayLayer, cr: v })} />
              <NumInput label="pc'" unit="kPa" value={clayLayer.pc_kPa ?? 0} step={10} min={0} onChange={(v) => setClayLayer({ ...clayLayer, pc_kPa: v })} />
            </div>
          </SectionCard>
        </div>

        {/* CENTER: IS 6403:1981 Bearing Capacity Factors Card */}
        <SectionCard
          title="IS 6403:1981 Bearing Capacity"
          right={
            <div className="flex items-center gap-1">
              <span className="px-1.5 py-0.5 rounded bg-[#E8F0FE] border border-[#C6DAF7] text-[#004A99] text-[9.5px] font-bold font-mono">
                {bc.shearModeUsed}
              </span>
              {bc.usedOverride && <StatusBadge status="WARN" label="Override" />}
            </div>
          }
        >
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <KpiTile label="qNet Ultimate" value={`${fmt(bc.qNetUltimate, 1)} kPa`} sub={`q0=${fmt(bc.overburdenQ_kPa, 1)} kPa`} />
              <KpiTile label="qNet Safe" value={`${fmt(bc.qNetSafe, 1)} kPa`} sub={`FOS = ${fmt(soil.fos ?? 2.5, 2)}`} accent />
              <KpiTile label="qGross Safe" value={`${fmt(bc.qGrossSafe, 1)} kPa`} sub={`qNet + q0`} />
              <KpiTile
                label="Allowable Used"
                value={`${fmt(bc.qAllowableUsed, 1)} kPa`}
                sub={bc.usedOverride ? 'Presumed override' : 'Computed IS 6403'}
                status={bc.usedOverride ? 'WARN' : 'PASS'}
              />
            </div>

            {/* Contribution Stacked Bar */}
            <div className="p-2 rounded bg-[#FAFAFA] border border-[#E5E5E5]">
              <div className="text-[9.5px] font-bold text-slate-600 uppercase mb-1 flex justify-between">
                <span>qNet,u Term Contribution</span>
                <span className="font-mono text-slate-500">w' = {fmt(bc.wPrime, 2)}</span>
              </div>
              <div className="h-4 w-full rounded overflow-hidden flex border border-slate-300">
                <div className="bg-[#004A99]" style={{ width: `${(termC / termSum) * 100}%` }} title={`Cohesion: ${fmt(termC, 1)} kPa`} />
                <div className="bg-teal-600" style={{ width: `${(termQ / termSum) * 100}%` }} title={`Overburden: ${fmt(termQ, 1)} kPa`} />
                <div className="bg-amber-500" style={{ width: `${(termG / termSum) * 100}%` }} title={`Width γ: ${fmt(termG, 1)} kPa`} />
              </div>
              <div className="grid grid-cols-3 gap-1 mt-1 text-[9.5px] font-mono">
                <div className="flex items-center gap-1"><span className="w-2 h-2 bg-[#004A99] rounded-xs" />c: {fmt(termC, 0)}</div>
                <div className="flex items-center gap-1"><span className="w-2 h-2 bg-teal-600 rounded-xs" />q: {fmt(termQ, 0)}</div>
                <div className="flex items-center gap-1"><span className="w-2 h-2 bg-amber-500 rounded-xs" />γ: {fmt(termG, 0)}</div>
              </div>
            </div>

            {/* Factors Matrix Table */}
            <table className="w-full text-[10.5px] font-mono border-collapse border border-[#E0E0E0]">
              <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] text-slate-600">
                <tr>
                  <th className="py-1 px-2 text-left font-semibold">Factor</th>
                  <th className="py-1 px-2 text-right font-semibold">c-term</th>
                  <th className="py-1 px-2 text-right font-semibold">q-term</th>
                  <th className="py-1 px-2 text-right font-semibold">γ-term</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#EFEFEF]">
                <tr>
                  <td className="py-1 px-2 text-slate-600">Bearing (Nc, Nq, Nγ)</td>
                  <td className="py-1 px-2 text-right font-bold">{fmt(bc.Nc, 2)}</td>
                  <td className="py-1 px-2 text-right font-bold">{fmt(bc.Nq, 2)}</td>
                  <td className="py-1 px-2 text-right font-bold">{fmt(bc.Ngamma, 2)}</td>
                </tr>
                <tr>
                  <td className="py-1 px-2 text-slate-600">Shape (sc, sq, sγ)</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.sc, 3)}</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.sq, 3)}</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.sg, 3)}</td>
                </tr>
                <tr>
                  <td className="py-1 px-2 text-slate-600">Depth (dc, dq, dγ)</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.dc, 3)}</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.dq, 3)}</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.dg, 3)}</td>
                </tr>
                <tr>
                  <td className="py-1 px-2 text-slate-600">Inclination (ic, iq, iγ)</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.ic, 3)}</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.iq, 3)}</td>
                  <td className="py-1 px-2 text-right">{fmt(bc.ig, 3)}</td>
                </tr>
              </tbody>
            </table>

            <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono bg-[#FAFAFA] border border-[#E5E5E5] rounded p-2">
              <div><span className="text-slate-500">c_eff:</span> <b>{fmt(bc.effectiveCKPa, 1)} kPa</b></div>
              <div><span className="text-slate-500">φ_eff:</span> <b>{fmt(bc.effectivePhiDeg, 1)}°</b></div>
              <div><span className="text-slate-500">γ_sub:</span> <b>{fmt(bc.gammaSub_kNm3, 2)} kN/m³</b></div>
              <div><span className="text-slate-500">w' (GWT):</span> <b>{fmt(bc.wPrime, 3)}</b></div>
            </div>
            <div className="text-[9.5px] font-mono text-slate-500">{bc.codeRef}</div>
          </div>
        </SectionCard>

        {/* RIGHT: IS 8009 Part 1:1976 Settlement Card + Soil Profile Sketch */}
        <SectionCard
          title="IS 8009 (Pt 1):1976 Settlement"
          right={<StatusBadge status={settlement.status} />}
        >
          <div className="flex flex-col gap-2.5">
            <div className="grid grid-cols-2 gap-1.5">
              <KpiTile label="Immediate Si" value={`${fmt(settlement.immediateSettlement_mm, 2)} mm`} sub={`If=${fmt(settlement.influenceFactorIf, 2)} · Fd=${fmt(settlement.depthFactor, 2)}`} />
              <KpiTile label="Consolidation Sc" value={`${fmt(settlement.consolidationSettlement_mm, 2)} mm`} sub={hasClayLayer ? `1 clay layer` : 'Disabled'} />
              <KpiTile
                label="Total Settlement"
                value={`${fmt(settlement.totalSettlement_mm, 2)} mm`}
                sub={`Limit ${fmt(settlement.permissible_mm, 0)} mm`}
                status={settlement.status}
              />
              <KpiTile
                label="Angular Distortion"
                value={`1 / ${settlement.angularDistortion > 1e-6 ? fmtInt(1 / settlement.angularDistortion) : '∞'}`}
                sub={`Limit 1 / 500`}
                status={settlement.angularDistortion <= settlement.angularDistortionLimit ? 'PASS' : 'FAIL'}
              />
            </div>

            {/* Soil Horizon & GWT Cross-Section SVG */}
            <div className="bg-[#FAFAFA] border border-[#E5E5E5] rounded p-1.5">
              <svg viewBox="0 0 360 155" className="w-full h-auto block select-none">
                {(() => {
                  const maxDepth = Math.max(Df_m + B_m * 1.6, soil.gwtDepth_m + 1.5, hasClayLayer ? Df_m + clayLayer.depthToMid_m + clayLayer.thickness_m * 0.8 : 5);
                  const sy = (z: number) => 22 + (z / maxDepth) * 120;
                  const glY = sy(0);
                  const dfY = sy(Df_m);
                  const gwtY = sy(Math.min(maxDepth, soil.gwtDepth_m));
                  const fW = Math.min(130, Math.max(54, B_m * 26));
                  const fx = 180 - fW / 2;
                  return (
                    <>
                      {/* Soil background */}
                      <rect x={16} y={glY} width={328} height={120} fill={soil.soilType === 'Clay' ? '#EDE9D5' : '#F3ECE0'} stroke="#CBD5E1" strokeWidth={0.8} />
                      {/* GWT zone */}
                      {soil.gwtDepth_m < maxDepth && (
                        <g>
                          <rect x={16} y={gwtY} width={328} height={Math.max(0, 142 - gwtY)} fill="rgba(14,165,233,0.16)" />
                          <line x1={16} x2={344} y1={gwtY} y2={gwtY} stroke="#0284C7" strokeWidth={1.3} strokeDasharray="5 3" />
                          <text x={338} y={gwtY - 3} textAnchor="end" fontSize={8.5} fontFamily="monospace" fontWeight={700} fill="#0369A1">
                            ▼ GWT {fmt(soil.gwtDepth_m, 1)}m
                          </text>
                        </g>
                      )}
                      {/* Clay layer */}
                      {hasClayLayer && (() => {
                        const cTop = sy(Df_m + clayLayer.depthToMid_m - clayLayer.thickness_m / 2);
                        const cBot = sy(Math.min(maxDepth, Df_m + clayLayer.depthToMid_m + clayLayer.thickness_m / 2));
                        return (
                          <g>
                            <rect x={16} y={cTop} width={328} height={Math.max(4, cBot - cTop)} fill="rgba(180,83,9,0.16)" stroke="#B45309" strokeWidth={0.8} strokeDasharray="3 2" />
                            <text x={22} y={(cTop + cBot) / 2 + 3} fontSize={8} fontFamily="monospace" fill="#92400E" fontWeight={700}>
                              Clay H={fmt(clayLayer.thickness_m, 1)}m
                            </text>
                          </g>
                        );
                      })()}
                      {/* 2:1 stress distribution bulb */}
                      <polygon points={`${fx},${dfY} ${fx + fW},${dfY} ${Math.min(344, fx + fW + 40)},142 ${Math.max(16, fx - 40)},142`} fill="rgba(0,74,153,0.08)" stroke="#004A99" strokeWidth={0.8} strokeDasharray="3 3" />
                      {/* Footing & pedestal */}
                      <rect x={170} y={glY - 10} width={20} height={Math.max(10, dfY - glY + 4)} fill="#64748B" stroke="#0F172A" strokeWidth={1} />
                      <rect x={fx} y={dfY - 8} width={fW} height={9} fill="#334155" stroke="#0F172A" strokeWidth={1} />
                      {/* Ground Line */}
                      <line x1={12} x2={348} y1={glY} y2={glY} stroke="#334155" strokeWidth={1.6} />
                      <text x={20} y={glY - 4} fontSize={8.5} fontFamily="monospace" fontWeight={700} fill="#334155">GL ±0.00</text>
                      <text x={180} y={dfY + 11} textAnchor="middle" fontSize={8.5} fontFamily="monospace" fontWeight={700} fill="#004A99">
                        Df={fmt(Df_m, 2)}m · B={fmt(B_m, 2)}m
                      </text>
                    </>
                  );
                })()}
              </svg>
            </div>

            {settlement.layerBreakdown.length > 0 && (
              <table className="w-full text-[10px] font-mono border-collapse border border-[#E0E0E0]">
                <thead className="bg-[#F3F3F3] border-b border-[#D1D1D1] text-slate-600">
                  <tr>
                    <th className="py-1 px-2 text-left">Layer</th>
                    <th className="py-1 px-2 text-right">σ0' (kPa)</th>
                    <th className="py-1 px-2 text-right">Δσ (kPa)</th>
                    <th className="py-1 px-2 text-right">Sc (mm)</th>
                  </tr>
                </thead>
                <tbody>
                  {settlement.layerBreakdown.map((lb) => (
                    <tr key={lb.layerIndex} className="border-t border-[#EFEFEF]">
                      <td className="py-1 px-2 font-bold">Clay #{lb.layerIndex + 1}</td>
                      <td className="py-1 px-2 text-right">{fmt(lb.sigma0_kPa, 1)}</td>
                      <td className="py-1 px-2 text-right">{fmt(lb.deltaSigma_kPa, 1)}</td>
                      <td className="py-1 px-2 text-right font-bold text-[#004A99]">{fmt(lb.sc_mm, 2)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}

            <div className="grid grid-cols-2 gap-1.5 text-[10px] font-mono bg-[#FAFAFA] border border-[#E5E5E5] rounded p-2">
              <div><span className="text-slate-500">Diff. Sett:</span> <b>{fmt(settlement.differentialSettlement_mm, 2)} mm</b></div>
              <div><span className="text-slate-500">Rigidity Rf:</span> <b>{fmt(settlement.rigidityFactor, 2)}</b></div>
              <div><span className="text-slate-500">Depth Fd:</span> <b>{fmt(settlement.depthFactor, 2)}</b></div>
              <div><span className="text-slate-500">If (Steinb.):</span> <b>{fmt(settlement.influenceFactorIf, 3)}</b></div>
            </div>

            {hasClayLayer && consolidationCurve && (
              <div className="bg-[#FAFAFA] border border-[#E0E0E0] rounded p-2 flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-[9.5px] font-bold uppercase tracking-wide text-[#004A99] flex items-center gap-1">
                    <Activity className="w-3 h-3" />
                    Terzaghi Time-Rate Consolidation (IS 8009)
                  </span>
                  <div className="flex items-center gap-1.5">
                    <select
                      value={drainage}
                      onChange={(e) => setDrainage(e.target.value as 'Single' | 'Double')}
                      className="h-5 px-1 text-[9.5px] font-mono bg-white border border-[#D1D1D1] rounded focus:outline-none focus:border-[#004A99]"
                      title="Drainage boundary condition"
                    >
                      <option value="Double">Double (H/2)</option>
                      <option value="Single">Single (H)</option>
                    </select>
                    <label className="flex items-center gap-1 text-[9px] font-mono text-slate-600">
                      Cv
                      <input
                        type="number"
                        step={0.5}
                        min={0.1}
                        max={50}
                        value={cv_m2PerYear}
                        onChange={(e) => {
                          const v = parseFloat(e.target.value);
                          if (Number.isFinite(v) && v >= 0.05) setCv(v);
                        }}
                        className="w-11 h-5 px-1 text-[9.5px] font-mono bg-white border border-[#D1D1D1] rounded text-right focus:outline-none focus:border-[#004A99]"
                        title="Coefficient of consolidation (m²/yr)"
                      />
                      <span className="text-slate-400">m²/yr</span>
                    </label>
                  </div>
                </div>

                {settlement.consolidationSettlement_mm <= 0.05 ? (
                  <div className="text-[9.5px] text-slate-500 font-mono py-2 text-center border border-dashed border-[#D1D1D1] rounded bg-white">
                    0.0 mm primary consolidation — increase load / Cc or lower pc&apos; to view curve.
                  </div>
                ) : (
                  (() => {
                    const W = 380;
                    const H = 132;
                    const pL = 36;
                    const pR = 14;
                    const pT = 16;
                    const pB = 22;
                    const plotW = W - pL - pR;
                    const plotH = H - pT - pB;
                    const maxT = consolidationCurve.maxMonths;
                    const sx = (m: number) => pL + (Math.min(maxT, Math.max(0, m)) / Math.max(1e-6, maxT)) * plotW;
                    const sy = (uv: number) => pT + (1 - Math.min(100, Math.max(0, uv)) / 100) * plotH;
                    const pts = consolidationCurve.points;
                    const line = pts.map((pt) => `${sx(pt.months).toFixed(1)},${sy(pt.UvPct).toFixed(1)}`).join(' ');
                    const area = `${sx(0).toFixed(1)},${sy(0).toFixed(1)} ${line} ${sx(pts[pts.length - 1].months).toFixed(1)},${sy(0).toFixed(1)}`;
                    const hov = consHoverIdx !== null ? pts[consHoverIdx] : null;
                    return (
                      <div className="relative bg-white border border-[#E5E5E5] rounded p-1">
                        <svg
                          viewBox={`0 0 ${W} ${H}`}
                          className="w-full h-auto block select-none cursor-crosshair"
                          onMouseMove={(e) => {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const mx = ((e.clientX - rect.left) / rect.width) * W;
                            const targetM = ((mx - pL) / plotW) * maxT;
                            let best = 0;
                            let bestD = Infinity;
                            pts.forEach((pt, idx) => {
                              const d = Math.abs(pt.months - targetM);
                              if (d < bestD) {
                                bestD = d;
                                best = idx;
                              }
                            });
                            setConsHoverIdx(best);
                          }}
                          onMouseLeave={() => setConsHoverIdx(null)}
                        >
                          <rect x={pL} y={pT} width={plotW} height={plotH} fill="#FAFAFA" stroke="#E5E5E5" strokeWidth={0.8} />
                          {[25, 50, 75, 90].map((u) => (
                            <g key={u}>
                              <line x1={pL} x2={pL + plotW} y1={sy(u)} y2={sy(u)} stroke={u === 90 ? '#CBD5E1' : '#EFEFEF'} strokeDasharray={u === 90 ? '3 2' : '2 2'} strokeWidth={0.8} />
                              <text x={pL - 4} y={sy(u) + 3} textAnchor="end" fontSize={7.5} fontFamily="monospace" fill="#64748B">{u}%</text>
                            </g>
                          ))}
                          <text x={pL - 4} y={sy(100) + 3} textAnchor="end" fontSize={7.5} fontFamily="monospace" fill="#64748B">100%</text>
                          <text x={pL - 4} y={sy(0) + 3} textAnchor="end" fontSize={7.5} fontFamily="monospace" fill="#64748B">0</text>
                          {consolidationCurve.t50Months <= maxT && (
                            <g>
                              <line x1={sx(consolidationCurve.t50Months)} x2={sx(consolidationCurve.t50Months)} y1={sy(50)} y2={sy(0)} stroke="#D97706" strokeDasharray="3 2" strokeWidth={1} />
                              <text x={sx(consolidationCurve.t50Months)} y={pT - 4} textAnchor="middle" fontSize={7.5} fontFamily="monospace" fontWeight={700} fill="#B45309">
                                t₅₀={fmt(consolidationCurve.t50Months, 0)}m
                              </text>
                            </g>
                          )}
                          {consolidationCurve.t90Months <= maxT && (
                            <g>
                              <line x1={sx(consolidationCurve.t90Months)} x2={sx(consolidationCurve.t90Months)} y1={sy(90)} y2={sy(0)} stroke="#059669" strokeDasharray="3 2" strokeWidth={1} />
                              <text x={sx(consolidationCurve.t90Months)} y={pT - 4} textAnchor="middle" fontSize={7.5} fontFamily="monospace" fontWeight={700} fill="#047857">
                                t₉₀={fmt(consolidationCurve.t90Months, 0)}m
                              </text>
                            </g>
                          )}
                          <polygon points={area} fill="rgba(0,74,153,0.12)" />
                          <polyline points={line} fill="none" stroke="#004A99" strokeWidth={1.8} strokeLinejoin="round" />
                          {hov && (
                            <g pointerEvents="none">
                              <line x1={sx(hov.months)} x2={sx(hov.months)} y1={pT} y2={pT + plotH} stroke="#334155" strokeWidth={0.8} strokeDasharray="2 2" />
                              <circle cx={sx(hov.months)} cy={sy(hov.UvPct)} r={3.2} fill="#004A99" stroke="white" strokeWidth={1.2} />
                            </g>
                          )}
                          <text x={pL} y={H - 5} fontSize={7.5} fontFamily="monospace" fill="#64748B">0 mo</text>
                          <text x={pL + plotW / 2} y={H - 5} textAnchor="middle" fontSize={7.5} fontFamily="monospace" fill="#64748B">
                            {fmt(maxT / 2, 0)} mo ({fmt(maxT / 24, 1)} yr)
                          </text>
                          <text x={pL + plotW} y={H - 5} textAnchor="end" fontSize={7.5} fontFamily="monospace" fill="#64748B">
                            {fmt(maxT, 0)} mo ({fmt(maxT / 12, 1)} yr)
                          </text>
                        </svg>
                        <div className="flex items-center justify-between text-[9px] font-mono text-slate-600 px-1 pt-0.5">
                          {hov ? (
                            <span className="text-[#004A99] font-semibold">
                              t={fmt(hov.months, 1)} mo ({fmt(hov.years, 2)} yr) · Uv={fmt(hov.UvPct, 1)}% · Sc={fmt(hov.settlementMm, 1)} mm · Tv={fmt(hov.Tv, 3)}
                            </span>
                          ) : (
                            <span>
                              d={fmt(consolidationCurve.drainagePathM, 2)}m · t₅₀={fmt(consolidationCurve.t50Months, 1)} mo · t₉₀={fmt(consolidationCurve.t90Months, 1)} mo · t₉₅={fmt(consolidationCurve.t95Months, 1)} mo
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })()
                )}
              </div>
            )}

            {settlement.notes.length > 0 && (
              <div className="p-2 rounded bg-amber-50 border border-amber-200 text-[9.5px] text-amber-800 space-y-0.5">
                {settlement.notes.map((n, i) => (
                  <div key={i}>• {n}</div>
                ))}
              </div>
            )}
            <div className="text-[9.5px] font-mono text-slate-500">{settlement.codeRef}</div>
          </div>
        </SectionCard>
      </div>
    </div>
  );
}
