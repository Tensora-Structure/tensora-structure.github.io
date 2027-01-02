import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Anchor,
  ArrowLeft,
  CheckCircle2,
  Columns2,
  Grid2x2,
  Layers,
  Mountain,
  Network,
  Square,
  X,
} from 'lucide-react';
import type {
  AnalysisResults,
  Frame,
  Joint,
  Section,
  SingleCaseResult,
} from '../types';
import type {
  BbsRow,
  RaftColumnLoad,
  SoilProfileParams,
} from '../lib/foundationStudioEngine';
import type { BBSRecord } from '../lib/projectReportEngine';
import type { FoundationBbsRow } from '../lib/foundationReportExporter';
import {
  CombinedStrapView,
  IsolatedPadView,
  RaftMatView,
  SoilCodeView,
  type FoundationTakeoffPayload as ShallowTakeoffPayload,
  type SupportJointOption,
} from './FoundationShallowViews';
import {
  PiledRaftView,
  SlopedRetainingView,
  type FoundationTakeoffPayload as AdvancedTakeoffPayload,
} from './FoundationAdvancedViews';
import {
  PilePlanStudioView,
  type PilePlanTakeoffPayload,
} from './PilePlanStudioView';

type StudioTab = 'Isolated' | 'CombinedStrap' | 'SlopedRetaining' | 'Raft' | 'PiledRaft' | 'Pile' | 'Soil';

export interface SyncedFoundationOverride {
  bbsRows: BBSRecord[];
  concreteVolM3: number;
  excavationVolM3: number;
  formworkAreaM2: number;
  pccVolM3?: number;
  label: string;
  detailingSummary: {
    label: string;
    dimensionsText: string;
    steelText: string;
    notes?: string;
  };
  // Additive optional fields (backward-compatible)
  moduleKey?: string;
  foundationTypeLabel?: string;
  designStatus?: 'PASS' | 'FAIL';
  isManualEdit?: boolean;
  updatedAtIso?: string;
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

export interface FoundationWorkspaceProps {
  joints: Joint[];
  frames: Frame[];
  sections: Section[];
  results: AnalysisResults;
  footingP: number;
  footingSbc: number;
  footingConcreteGrade: number;
  footingRebarDia: number;
  footingDepth: number;
  rcSteelGrade: number;
  foundationType: string;
  activeOverrideLabel?: string | null;
  onSyncToApp?: (vals: {
    sbc?: number;
    depthMm?: number;
    fck?: number;
    rebarDia?: number;
    foundationType?: string;
    isolatedWidthM?: number;
    stripWidthM?: number;
    raftLengthM?: number;
    raftWidthM?: number;
  }) => void;
  onSyncFoundationTakeoff?: (override: SyncedFoundationOverride | null) => void;
  onBackToModel?: () => void;
}

function getColumnDimsMm(jointId: string, frames: Frame[], sections: Section[]): { b: number; h: number } {
  const col =
    frames.find((f) => f.type === 'Column' && (f.nodeI === jointId || f.nodeJ === jointId)) ||
    frames.find((f) => f.nodeI === jointId || f.nodeJ === jointId);
  if (!col) return { b: 400, h: 400 };
  const sec = sections.find((s) => s.id === col.sectionId);
  if (!sec) return { b: 400, h: 400 };
  return {
    b: Math.max(200, Math.round((sec.width || 0.4) * 1000)),
    h: Math.max(200, Math.round((sec.depth || 0.4) * 1000)),
  };
}

function shapeCodeFromBbs(shape?: string): { shapeCode: string; is2502: number } {
  const s = (shape || '').toLowerCase();
  if (s.includes('stirrup') || s.includes('61') || /\b51\b/.test(s)) return { shapeCode: 'Shape Code 61', is2502: 61 };
  if (s.includes('dowel') || /\b24\b/.test(s)) return { shapeCode: 'Shape Code 24', is2502: 24 };
  if (s.includes('l-bar') || s.includes('41') || /\b11\b/.test(s)) return { shapeCode: 'Shape Code 41', is2502: 41 };
  if (s.includes('u-bar') || s.includes('37') || /\b21\b/.test(s)) return { shapeCode: 'Shape Code 37', is2502: 37 };
  return { shapeCode: 'Shape Code 20', is2502: 20 };
}

function unitWtIS1786(diaMm: number): number {
  return (Math.PI * diaMm * diaMm * 7850) / 4e6;
}

function convertStudioBbsRows(rows: BbsRow[], prefix: string): BBSRecord[] {
  return rows.map((r) => {
    const sc = shapeCodeFromBbs(r.shape);
    const uw = unitWtIS1786(r.diaMm);
    const cutM = r.cuttingLengthMm / 1000;
    return {
      member: `${prefix} ${r.mark}: ${r.description}`,
      shapeCode: sc.shapeCode,
      shapeName: r.shape,
      dia: r.diaMm,
      spacingOrCount: r.spacingMm ? `@ ${Math.round(r.spacingMm)} mm C/C` : `${r.count} Nos`,
      cutLength: cutM,
      membersCount: 1,
      barsPerMember: r.count,
      totalLength: r.totalLengthM,
      unitWeight: uw,
      totalWeight: r.weightKg,
      is2502ShapeCode: sc.is2502,
      bendingFormula: `IS 2502 ${sc.shapeCode}`,
    };
  });
}

function convertExporterBbsRows(rows: FoundationBbsRow[], prefix: string): BBSRecord[] {
  return rows.map((r) => {
    const sc = shapeCodeFromBbs(r.shapeCode);
    return {
      member: `${prefix} ${r.mark}: ${r.member}`,
      shapeCode: r.shapeCode || sc.shapeCode,
      shapeName: r.member,
      dia: r.diaMm,
      spacingOrCount: r.spacingOrCount,
      cutLength: r.cutLengthM,
      membersCount: 1,
      barsPerMember: r.totalCount,
      totalLength: r.totalLengthM,
      unitWeight: r.unitWtKgM || unitWtIS1786(r.diaMm),
      totalWeight: r.totalWeightKg,
      is2502ShapeCode: sc.is2502,
      bendingFormula: r.formula || `IS 2502 ${sc.shapeCode}`,
    };
  });
}

export const FoundationWorkspace: React.FC<FoundationWorkspaceProps> = ({
  joints,
  frames,
  sections,
  results,
  footingP,
  footingSbc,
  footingConcreteGrade,
  footingRebarDia,
  footingDepth,
  rcSteelGrade,
  foundationType,
  activeOverrideLabel,
  onSyncToApp,
  onSyncFoundationTakeoff,
  onBackToModel,
}) => {
  const initialTab: StudioTab =
    foundationType === 'Pile'
      ? 'Pile'
      : foundationType === 'Raft'
        ? 'Raft'
        : foundationType === 'Strip'
          ? 'CombinedStrap'
          : 'Isolated';

  const [tab, setTab] = useState<StudioTab>(initialTab);
  const [visitedTabs, setVisitedTabs] = useState<Set<StudioTab>>(() => new Set([initialTab]));
  const [syncFlash, setSyncFlash] = useState<string | null>(null);
  const flashTimerRef = React.useRef<number | null>(null);

  React.useEffect(() => {
    return () => {
      if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    };
  }, []);

  const selectTab = (next: StudioTab) => {
    setTab(next);
    setVisitedTabs((prev) => {
      if (prev.has(next)) return prev;
      const copy = new Set(prev);
      copy.add(next);
      return copy;
    });
  };

  const triggerSyncFlash = (msg: string) => {
    setSyncFlash(msg);
    if (flashTimerRef.current) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => setSyncFlash(null), 2800);
  };

  // Shared geotechnical soil profile initialized from App SBC
  const [soil, setSoil] = useState<SoilProfileParams>(() => ({
    c_kPa: footingSbc < 100 ? 18 : 10,
    phiDeg: footingSbc >= 250 ? 36 : footingSbc >= 180 ? 32 : footingSbc >= 120 ? 30 : 24,
    gamma_kNm3: 18,
    gammaSat_kNm3: 20,
    gwtDepth_m: 3.0,
    shearMode: 'Auto',
    fos: 2.5,
    presumedSbc_kPa: footingSbc > 0 ? footingSbc : 150,
    shape: 'Rectangle',
    frictionCoeff: 0.5,
    adhesionFactor: 0.5,
    Es_kPa: footingSbc >= 250 ? 50000 : footingSbc >= 150 ? 28000 : 12000,
    nu: 0.3,
    soilType: footingSbc < 100 ? 'Clay' : 'Sand',
  }));

  // Extract serviceability reactions / fallback loads for all supported joints
  const supportJoints = useMemo(
    () => joints.filter((j) => j.support && j.support !== 'Free'),
    [joints]
  );

  const serviceReactionScale = useMemo(() => {
    const sel = (results.selectedCombinationId || '').toLowerCase();
    return sel.includes('sls') || sel.includes('service') || sel.includes('unfactored') ? 1.0 : 1 / 1.5;
  }, [results.selectedCombinationId]);

  const realCombos = useMemo<SingleCaseResult[]>(() => {
    if (!results.caseResults) return [];
    return (Object.values(results.caseResults) as SingleCaseResult[]).filter((cr) => {
      const id = cr.caseOrComboId || '';
      const k = id.toLowerCase();
      return !id.startsWith('CASE_') && !k.startsWith('case_') && id !== 'ENVELOPE' && k !== 'envelope';
    });
  }, [results.caseResults]);

  const serviceCaseEntries = useMemo<SingleCaseResult[]>(() => {
    return realCombos.filter((cr) => {
      const k = (cr.caseOrComboId || '').toLowerCase();
      const l = (cr.label || '').toLowerCase();
      return Boolean(cr.isServiceability) || k.includes('sls') || k.includes('service') || l.includes('service') || l.includes('1.0 dl');
    });
  }, [realCombos]);

  const colDimsById = useMemo(() => {
    const map: Record<string, { b: number; h: number }> = {};
    for (const j of supportJoints) {
      map[j.id] = getColumnDimsMm(j.id, frames, sections);
    }
    return map;
  }, [supportJoints, frames, sections]);

  const supportOptions: SupportJointOption[] = useMemo(() => {
    return supportJoints.map((j) => {
      let P = footingP;
      let Mx = 0;
      let Mz = 0;
      let Hx = 0;
      let Hz = 0;
      let hasUplift = false;
      if (results.isAnalyzed) {
        if (serviceCaseEntries.length > 0) {
          let best = serviceCaseEntries[0].reactions[j.id];
          let bestScore = -Infinity;
          let hasComp = false;
          let minFy = Infinity;
          for (const sc of serviceCaseEntries) {
            const r = sc.reactions[j.id];
            if (!r) continue;
            const fy = Number.isFinite(r.fy) ? r.fy : 0;
            if (fy < minFy) minFy = fy;
            if (fy > 0) {
              hasComp = true;
              const score = fy + (Math.abs(r.mx || 0) + Math.abs(r.mz || 0)) * 0.5;
              if (score > bestScore) {
                bestScore = score;
                best = r;
              }
            } else if (!hasComp && fy <= minFy) {
              best = r; // preserve signed uplift when no compression combo exists
            }
          }
          // Check all real combos (incl. ULS 0.9DL ± 1.5EQ) for net uplift flag
          for (const cr of realCombos) {
            const r = cr.reactions[j.id];
            if (r && Number.isFinite(r.fy) && r.fy < -1e-6) {
              hasUplift = true;
              break;
            }
          }
          if (best) {
            P = Number.isFinite(best.fy) ? best.fy : 0;
            Mx = best.mz || 0;
            Mz = -(best.mx || 0);
            Hx = best.fx || 0;
            Hz = best.fz || 0;
          }
        } else if (results.reactions[j.id]) {
          const r = results.reactions[j.id];
          P = (Number.isFinite(r.fy) ? r.fy : 0) * serviceReactionScale;
          Mx = (r.mz || 0) * serviceReactionScale;
          Mz = -(r.mx || 0) * serviceReactionScale;
          Hx = (r.fx || 0) * serviceReactionScale;
          Hz = (r.fz || 0) * serviceReactionScale;
          if (P < -1e-6) hasUplift = true;
        }
      }
      const upliftTag = hasUplift || P < 0 ? ' [UPLIFT]' : '';
      return {
        id: j.id,
        label: `${j.id} (${j.x.toFixed(1)},${(j.z || 0).toFixed(1)}m) — ${Math.round(P)} kN${upliftTag}`,
        P_kN: Number(P.toFixed(1)),
        Mx_kNm: Number(Mx.toFixed(1)),
        Mz_kNm: Number(Mz.toFixed(1)),
        Hx_kN: Number(Hx.toFixed(1)),
        Hz_kN: Number(Hz.toFixed(1)),
      };
    });
  }, [supportJoints, results, realCombos, serviceCaseEntries, serviceReactionScale, footingP]);

  const [selectedJointId, setSelectedJointId] = useState<string>('');
  const activeSupport = useMemo(() => {
    if (supportOptions.length === 0) return null;
    return (
      supportOptions.find((o) => o.id === selectedJointId) ||
      supportOptions.reduce((best, cur) => (cur.P_kN > best.P_kN ? cur : best), supportOptions[0])
    );
  }, [supportOptions, selectedJointId]);

  // Convert structural support joints into centered RaftColumnLoad[] from a SINGLE concurrent governing service combo
  const raftColumns: RaftColumnLoad[] = useMemo(() => {
    if (supportJoints.length === 0) {
      return [
        { id: 'C1', x_m: -3.0, z_m: -2.5, colB_mm: 400, colH_mm: 400, P_kN: footingP },
        { id: 'C2', x_m: 3.0, z_m: -2.5, colB_mm: 400, colH_mm: 400, P_kN: footingP * 1.1 },
        { id: 'C3', x_m: -3.0, z_m: 2.5, colB_mm: 400, colH_mm: 400, P_kN: footingP * 1.05 },
        { id: 'C4', x_m: 3.0, z_m: 2.5, colB_mm: 400, colH_mm: 400, P_kN: footingP },
      ];
    }
    const xs = supportJoints.map((j) => j.x);
    const zs = supportJoints.map((j) => j.z || 0);
    const cx = 0.5 * (Math.min(...xs) + Math.max(...xs));
    const cz = 0.5 * (Math.min(...zs) + Math.max(...zs));

    let govCombo: SingleCaseResult | null = null;
    if (results.isAnalyzed && serviceCaseEntries.length > 0) {
      let bestScore = -Infinity;
      for (const sc of serviceCaseEntries) {
        let sumFy = 0;
        let sumM = 0;
        let sumV = 0;
        for (const j of supportJoints) {
          const r = sc.reactions[j.id];
          if (!r) continue;
          sumFy += Number.isFinite(r.fy) ? r.fy : 0;
          sumM += Math.abs(r.mx || 0) + Math.abs(r.mz || 0);
          sumV += Math.abs(r.fx || 0) + Math.abs(r.fz || 0);
        }
        const score = Math.max(0, sumFy) + 0.5 * sumM + 0.25 * sumV;
        if (score > bestScore) {
          bestScore = score;
          govCombo = sc;
        }
      }
    }

    return supportJoints.map((j) => {
      const dims = colDimsById[j.id] || { b: 400, h: 400 };
      let P = footingP;
      let Mx = 0;
      let Mz = 0;
      if (results.isAnalyzed) {
        if (govCombo?.reactions[j.id]) {
          const r = govCombo.reactions[j.id];
          P = Number.isFinite(r.fy) ? r.fy : 0;
          Mx = r.mz || 0;
          Mz = -(r.mx || 0);
        } else if (results.reactions[j.id]) {
          const r = results.reactions[j.id];
          P = (Number.isFinite(r.fy) ? r.fy : 0) * serviceReactionScale;
          Mx = (r.mz || 0) * serviceReactionScale;
          Mz = -(r.mx || 0) * serviceReactionScale;
        }
      }
      return {
        id: j.id,
        x_m: Number((j.x - cx).toFixed(3)),
        z_m: Number(((j.z || 0) - cz).toFixed(3)),
        colB_mm: dims.b,
        colH_mm: dims.h,
        P_kN: Number(P.toFixed(1)),
        Mx_kNm: Number(Mx.toFixed(1)),
        Mz_kNm: Number(Mz.toFixed(1)),
      };
    });
  }, [supportJoints, results, serviceCaseEntries, serviceReactionScale, colDimsById, footingP]);

  const onSyncFdnTakeoffRef = useRef(onSyncFoundationTakeoff);
  onSyncFdnTakeoffRef.current = onSyncFoundationTakeoff;
  const onSyncToAppRef = useRef(onSyncToApp);
  onSyncToAppRef.current = onSyncToApp;
  const lastEmittedSigRef = useRef<string>('');
  const emitTakeoffDedup = useCallback((payload: Omit<Parameters<NonNullable<FoundationWorkspaceProps['onSyncFoundationTakeoff']>>[0], 'updatedAtIso'>) => {
    const fn = onSyncFdnTakeoffRef.current;
    if (!fn) return false;
    const sig = JSON.stringify(payload);
    if (sig === lastEmittedSigRef.current) return false;
    lastEmittedSigRef.current = sig;
    fn({ ...payload, updatedAtIso: new Date().toISOString() });
    return true;
  }, []);

  const handleShallowTakeoff = useCallback((p: ShallowTakeoffPayload) => {
    if (!onSyncFdnTakeoffRef.current) return;
    const bbsRows = p.bbsRows && p.bbsRows.length > 0
      ? convertExporterBbsRows(p.bbsRows, p.module)
      : [
          {
            member: `${p.module} Reinforcement`,
            shapeCode: 'Shape Code 41',
            shapeName: 'Foundation Steel',
            dia: footingRebarDia,
            spacingOrCount: 'Per Studio Schedule',
            cutLength: 2.0,
            membersCount: 1,
            barsPerMember: 1,
            totalLength: p.rebarWeightKg / Math.max(0.1, unitWtIS1786(footingRebarDia)),
            unitWeight: unitWtIS1786(footingRebarDia),
            totalWeight: p.rebarWeightKg,
            is2502ShapeCode: 41,
            bendingFormula: 'Synced from Foundation Studio',
          },
        ];
    const modLower = p.module.toLowerCase();
    const mappedType = modLower.includes('raft')
      ? 'Raft'
      : modLower.includes('combined') || modLower.includes('strap')
        ? 'Strip'
        : 'Isolated';
    const modelSyncPayload = { foundationType: mappedType, ...(p.modelSync || {}) };
    const emitted = emitTakeoffDedup({
      bbsRows,
      concreteVolM3: p.concreteVol_m3,
      excavationVolM3: p.excavationVol_m3,
      formworkAreaM2: p.formworkArea_m2 ?? 0,
      pccVolM3: p.pccVol_m3 ?? 0,
      label: p.module === 'Isolated Pad' && p.foundationTypeLabel ? p.foundationTypeLabel : p.module,
      detailingSummary: {
        label: p.foundationTypeLabel || p.module,
        dimensionsText: `Conc=${p.concreteVol_m3.toFixed(2)} m³, Exc=${p.excavationVol_m3.toFixed(2)} m³${p.pccVol_m3 ? `, PCC=${p.pccVol_m3.toFixed(2)} m³` : ''}`,
        steelText: `Total Rebar = ${p.rebarWeightKg.toFixed(1)} kg (${bbsRows.length} BBS line items)`,
        notes: p.summary,
      },
      moduleKey: p.moduleKey || mappedType,
      foundationTypeLabel: p.foundationTypeLabel || p.module,
      designStatus: p.designStatus,
      isManualEdit: p.isManualEdit,
      keyDimensions: p.keyDimensions,
      checksSummary: p.checksSummary,
      designMetrics: p.designMetrics,
      modelSync: modelSyncPayload,
    });
    if (emitted || !p.silent) {
      onSyncToAppRef.current?.(modelSyncPayload);
    }
    if (!p.silent) {
      triggerSyncFlash(
        `Synced ${p.module}${p.isManualEdit ? ' (Manual)' : ''} to Report & BIM`
      );
    }
  }, [emitTakeoffDedup, footingRebarDia]);

  const handleAdvancedTakeoff = useCallback((p: AdvancedTakeoffPayload) => {
    if (!onSyncFdnTakeoffRef.current) return;
    const totalConc = p.concreteVolM3 + (p.pileConcreteVolM3 ?? 0);
    const bbsRows = p.bbsRows && p.bbsRows.length > 0
      ? convertStudioBbsRows(p.bbsRows, p.source)
      : [
          {
            member: `${p.source} Reinforcement`,
            shapeCode: 'Shape Code 20',
            shapeName: 'Foundation Steel',
            dia: 16,
            spacingOrCount: 'Per Studio Schedule',
            cutLength: 3.0,
            membersCount: 1,
            barsPerMember: 1,
            totalLength: p.rebarWeightKg / Math.max(0.1, unitWtIS1786(16)),
            unitWeight: unitWtIS1786(16),
            totalWeight: p.rebarWeightKg,
            is2502ShapeCode: 20,
            bendingFormula: 'Synced from Foundation Studio',
          },
        ];
    const mappedType =
      p.source === 'PiledRaftFEM'
        ? 'Raft'
        : p.source === 'SlopedFooting'
          ? 'Isolated'
          : p.modelSync?.foundationType;
    const modelSyncPayload =
      mappedType || p.modelSync
        ? { ...(mappedType ? { foundationType: mappedType } : {}), ...(p.modelSync || {}) }
        : undefined;
    const excVol = p.excavationVolM3 ?? totalConc * 1.35;
    const fwArea = p.formworkAreaM2 ?? p.concreteVolM3 * 1.8;
    const pccVol = p.pccVolM3 ?? p.concreteVolM3 * 0.14;
    const emitted = emitTakeoffDedup({
      bbsRows,
      concreteVolM3: totalConc,
      excavationVolM3: excVol,
      formworkAreaM2: fwArea,
      pccVolM3: pccVol,
      label: `${p.source}: ${p.label}`,
      detailingSummary: {
        label: p.foundationTypeLabel || p.source,
        dimensionsText: `${p.label} — Total Conc=${totalConc.toFixed(2)} m³${p.pileConcreteVolM3 ? ` (incl. ${p.pileConcreteVolM3.toFixed(2)} m³ piles)` : ''}`,
        steelText: `Total Rebar = ${p.rebarWeightKg.toFixed(1)} kg (${bbsRows.length} BBS line items)`,
        notes: p.isManualEdit
          ? 'Synced from Foundation Studio (Manual Override Active).'
          : 'Synced directly from Foundation Studio IS-code solver.',
      },
      moduleKey: p.moduleKey || p.source,
      foundationTypeLabel: p.foundationTypeLabel || p.source,
      designStatus: p.designStatus,
      isManualEdit: p.isManualEdit,
      keyDimensions: p.keyDimensions,
      checksSummary: p.checksSummary,
      pileSchedule: p.pileSchedule,
      designMetrics: p.designMetrics,
      modelSync: modelSyncPayload,
    });
    if (modelSyncPayload && (emitted || !p.silent)) {
      onSyncToAppRef.current?.(modelSyncPayload);
    }
    if (!p.silent) {
      triggerSyncFlash(
        `Synced ${p.source}${p.isManualEdit ? ' (Manual)' : ''} to Master Report`
      );
    }
  }, [emitTakeoffDedup]);

  const handlePileTakeoff = useCallback((p: PilePlanTakeoffPayload) => {
    if (!onSyncFdnTakeoffRef.current) return;
    const bbsRows = p.bbsRows && p.bbsRows.length > 0
      ? convertExporterBbsRows(p.bbsRows, 'Pile Plan')
      : [];
    const modelSyncPayload = { foundationType: 'Pile', ...(p.modelSync || {}) };
    const emitted = emitTakeoffDedup({
      bbsRows,
      concreteVolM3: p.concreteVol_m3,
      excavationVolM3: p.excavationVol_m3,
      formworkAreaM2: p.formworkArea_m2 ?? p.capConcreteVol_m3 * 2.2,
      pccVolM3: p.pccVol_m3 ?? p.capConcreteVol_m3 * 0.14,
      label: `Pile Plan (${p.capCount} Caps, ${p.totalPiles} Piles)${p.isManualEdit ? ' [Manual]' : ''}`,
      detailingSummary: {
        label: p.foundationTypeLabel || 'IS 2911 Pile Plan Studio',
        dimensionsText: `${p.capCount} Caps, ${p.totalPiles} Piles · Piles=${p.pileConcreteVol_m3.toFixed(2)} m³, Caps=${p.capConcreteVol_m3.toFixed(2)} m³`,
        steelText: `Total Rebar = ${p.rebarWeightKg.toFixed(1)} kg (${bbsRows.length} BBS rows) · Est. ₹${Math.round(p.totalCostINR).toLocaleString('en-IN')}`,
        notes: p.summary,
      },
      moduleKey: 'Pile',
      foundationTypeLabel: p.foundationTypeLabel || 'IS 2911 Pile Foundation',
      designStatus: p.designStatus,
      isManualEdit: p.isManualEdit,
      keyDimensions: p.keyDimensions,
      checksSummary: p.checksSummary,
      pileSchedule: p.pileSchedule,
      designMetrics: p.designMetrics,
      modelSync: modelSyncPayload,
    });
    if (emitted || !p.silent) {
      onSyncToAppRef.current?.(modelSyncPayload);
    }
    if (!p.silent) {
      triggerSyncFlash(
        `Synced Pile Plan (${p.totalPiles} piles${p.isManualEdit ? ', Manual' : ''})`
      );
    }
  }, [emitTakeoffDedup]);

  const tabs: Array<{ id: StudioTab; label: string; code: string; icon: React.ReactNode }> = [
    { id: 'Isolated', label: 'Isolated Pad', code: 'IS 456', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'CombinedStrap', label: 'Combined & Strap', code: 'SP 34', icon: <Columns2 className="w-3.5 h-3.5" /> },
    { id: 'SlopedRetaining', label: 'Sloped & Wall', code: 'IS 14458', icon: <Mountain className="w-3.5 h-3.5" /> },
    { id: 'Raft', label: 'Raft / Mat', code: 'IS 2950', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
    { id: 'PiledRaft', label: 'Piled-Raft', code: 'FEM+Cut', icon: <Network className="w-3.5 h-3.5" /> },
    { id: 'Pile', label: 'Pile Studio', code: 'IS 2911', icon: <Anchor className="w-3.5 h-3.5" /> },
    { id: 'Soil', label: 'Soil & Codes', code: 'IS 6403', icon: <Layers className="w-3.5 h-3.5" /> },
  ];

  return (
    <div id="foundation-studio-workspace" className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#F3F3F3] text-slate-900 select-none">
      {/* Studio Top Navigation Bar */}
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-white border-b border-[#D1D1D1] shrink-0 overflow-x-auto">
        <div className="flex items-center gap-2 shrink-0">
          {onBackToModel && (
            <button
              onClick={onBackToModel}
              className="flex items-center gap-1 px-2 py-1 text-[10px] font-bold rounded border border-[#D1D1D1] bg-[#F9F9F9] hover:bg-slate-100 text-slate-700 cursor-pointer"
              title="Return to Structural Model Workspace"
            >
              <ArrowLeft className="w-3 h-3" /> Model
            </button>
          )}
          <div className="flex flex-col leading-tight">
            <span className="text-[11px] font-extrabold text-[#004A99] tracking-tight">
              Foundation Studio
            </span>
            <span className="text-[8.5px] text-slate-500 font-semibold">
              IS 456 · 1904 · 2950 · 6403 · 8009 · 2911 · 14458
            </span>
          </div>
        </div>

        <div className="flex items-center gap-0.5 bg-[#F3F3F3] p-0.5 rounded border border-[#D1D1D1]">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`fdn-studio-tab-${t.id}`}
              onClick={() => selectTab(t.id)}
              className={`flex items-center gap-1 px-1.5 py-1 rounded-sm text-[9px] font-bold cursor-pointer transition whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#004A99] text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              <span
                className={`text-[8px] font-mono px-1 rounded hidden min-[1650px]:inline ${
                  tab === t.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {t.code}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-1 text-[9px] font-mono shrink-0 text-slate-600">
          {syncFlash && (
            <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-sans font-bold max-w-[190px] truncate">
              <CheckCircle2 className="w-3 h-3 shrink-0" /> {syncFlash}
            </span>
          )}
          {activeOverrideLabel && !syncFlash && (
            <span className="flex items-center gap-1 px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200 max-w-[140px]">
              <span className="truncate">BOQ: <b>{activeOverrideLabel}</b></span>
              {onSyncFoundationTakeoff && (
                <button
                  onClick={() => onSyncFoundationTakeoff(null)}
                  className="hover:text-rose-700 cursor-pointer shrink-0"
                  title="Clear synced Foundation Studio override from Master BOQ"
                >
                  <X className="w-3 h-3" />
                </button>
              )}
            </span>
          )}
          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 whitespace-nowrap">
            Sup:<b>{supportJoints.length}</b>
          </span>
          <span className="px-1.5 py-0.5 rounded bg-[#E8F0FE] text-[#004A99] border border-[#B8D1F3] whitespace-nowrap">
            SBC:<b>{soil.presumedSbc_kPa ?? footingSbc}</b>
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200 whitespace-nowrap">
            M{footingConcreteGrade}/Fe{rcSteelGrade}
          </span>
        </div>
      </div>

      {/* Active Studio Sub-View (preserve mounted tab state so manual edits are never lost!) */}
      <div className={`flex-1 flex flex-col min-h-0 min-w-0 ${tab === 'Pile' ? 'overflow-hidden' : 'overflow-y-auto overflow-x-hidden'}`}>
        {visitedTabs.has('Isolated') && (
          <div className={tab === 'Isolated' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <IsolatedPadView
            selectedJointLabel={activeSupport?.label || 'Custom Column'}
            initialP={activeSupport?.P_kN ?? footingP}
            initialMx={activeSupport?.Mx_kNm ?? 45}
            initialMz={activeSupport?.Mz_kNm ?? 25}
            initialHx={activeSupport?.Hx_kN ?? 15}
            initialHz={activeSupport?.Hz_kN ?? 8}
            initialColBmm={(activeSupport && colDimsById[activeSupport.id]?.b) || 400}
            initialColHmm={(activeSupport && colDimsById[activeSupport.id]?.h) || 400}
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            depthMm={Math.max(300, footingDepth)}
            rebarDia={Math.max(12, footingRebarDia)}
            soil={soil}
            onSoilChange={setSoil}
            supportOptions={supportOptions}
            selectedJointId={activeSupport?.id}
            onSelectJoint={setSelectedJointId}
            onExportTakeoff={handleShallowTakeoff}
            onSyncToApp={(v) =>
              onSyncToApp?.({
                sbc: v.sbc_kPa,
                depthMm: v.D_mm,
                fck: v.fck_MPa,
                rebarDia: Math.max(v.barDiaX_mm, v.barDiaZ_mm),
                foundationType: 'Isolated',
                isolatedWidthM: Math.max(v.L_m, v.B_m),
              })
            }
          />
          </div>
        )}

        {visitedTabs.has('CombinedStrap') && (
          <div className={tab === 'CombinedStrap' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <CombinedStrapView
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            soil={soil}
            onSoilChange={setSoil}
            supportOptions={supportOptions}
            onExportTakeoff={handleShallowTakeoff}
          />
          </div>
        )}

        {visitedTabs.has('SlopedRetaining') && (
          <div className={tab === 'SlopedRetaining' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <SlopedRetainingView
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            soil={soil}
            onSoilChange={setSoil}
            initialP={activeSupport?.P_kN ?? footingP}
            initialColBmm={(activeSupport && colDimsById[activeSupport.id]?.b) || 400}
            initialColHmm={(activeSupport && colDimsById[activeSupport.id]?.h) || 400}
            onExportTakeoff={handleAdvancedTakeoff}
          />
          </div>
        )}

        {visitedTabs.has('Raft') && (
          <div className={tab === 'Raft' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <RaftMatView
            initialColumns={raftColumns}
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            depthMm={Math.max(450, footingDepth + 100)}
            soil={soil}
            onSoilChange={setSoil}
            onExportTakeoff={handleShallowTakeoff}
          />
          </div>
        )}

        {visitedTabs.has('PiledRaft') && (
          <div className={tab === 'PiledRaft' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <PiledRaftView
            initialColumns={raftColumns}
            results={results}
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            depthMm={Math.max(600, footingDepth + 250)}
            soil={soil}
            onSoilChange={setSoil}
            onExportTakeoff={handleAdvancedTakeoff}
          />
          </div>
        )}

        {visitedTabs.has('Pile') && (
          <div className={tab === 'Pile' ? 'flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden' : 'hidden'}>
          <PilePlanStudioView
            joints={joints}
            frames={frames}
            sections={sections}
            results={results}
            fallbackLoadKN={footingP}
            defaultConcreteGrade={Math.max(25, footingConcreteGrade)}
            defaultSteelGrade={rcSteelGrade}
            onExportTakeoff={handlePileTakeoff}
          />
          </div>
        )}

        {visitedTabs.has('Soil') && (
          <div className={tab === 'Soil' ? 'flex-1 flex flex-col min-h-0' : 'hidden'}>
          <SoilCodeView
            soil={soil}
            onSoilChange={setSoil}
            onApplySbcToModel={(sbc) =>
              onSyncToApp?.({ sbc: Math.max(25, Math.round(sbc)) })
            }
          />
          </div>
        )}
      </div>
    </div>
  );
};

export default FoundationWorkspace;
