import React, { useMemo, useState } from 'react';
import {
  Anchor,
  Columns2,
  Grid2x2,
  Layers,
  Square,
  ArrowLeft,
} from 'lucide-react';
import type {
  AnalysisResults,
  Frame,
  Joint,
  Section,
  SingleCaseResult,
} from '../types';
import type {
  RaftColumnLoad,
  SoilProfileParams,
} from '../lib/foundationStudioEngine';
import {
  CombinedStrapView,
  IsolatedPadView,
  RaftMatView,
  SoilCodeView,
  type SupportJointOption,
} from './FoundationShallowViews';
import { PilePlanStudioView } from './PilePlanStudioView';

type StudioTab = 'Isolated' | 'CombinedStrap' | 'Raft' | 'Pile' | 'Soil';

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
  onSyncToApp?: (vals: {
    sbc?: number;
    depthMm?: number;
    fck?: number;
    rebarDia?: number;
    foundationType?: string;
  }) => void;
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
  onSyncToApp,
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

  const serviceCaseEntries = useMemo<SingleCaseResult[]>(() => {
    if (!results.caseResults) return [];
    return (Object.values(results.caseResults) as SingleCaseResult[]).filter((cr) => {
      const k = (cr.caseOrComboId || '').toLowerCase();
      const l = (cr.label || '').toLowerCase();
      return Boolean(cr.isServiceability) || (!k.startsWith('case_') && (k.includes('sls') || k.includes('service') || l.includes('service') || l.includes('1.0 dl')));
    });
  }, [results.caseResults]);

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
      if (results.isAnalyzed) {
        if (serviceCaseEntries.length > 0) {
          let best = serviceCaseEntries[0].reactions[j.id];
          let bestScore = -1;
          for (const sc of serviceCaseEntries) {
            const r = sc.reactions[j.id];
            if (!r) continue;
            const score = Math.abs(r.fy) + (Math.abs(r.mx || 0) + Math.abs(r.mz || 0)) * 0.5;
            if (score > bestScore) {
              bestScore = score;
              best = r;
            }
          }
          if (best) {
            P = Math.max(25, Math.abs(best.fy));
            Mx = Math.abs(best.mz || 0);
            Mz = Math.abs(best.mx || 0);
            Hx = Math.abs(best.fx || 0);
            Hz = Math.abs(best.fz || 0);
          }
        } else if (results.reactions[j.id]) {
          const r = results.reactions[j.id];
          P = Math.max(25, Math.abs(r.fy) * serviceReactionScale);
          Mx = Math.abs(r.mz || 0) * serviceReactionScale;
          Mz = Math.abs(r.mx || 0) * serviceReactionScale;
          Hx = Math.abs(r.fx || 0) * serviceReactionScale;
          Hz = Math.abs(r.fz || 0) * serviceReactionScale;
        }
      }
      return {
        id: j.id,
        label: `${j.id} (${j.x.toFixed(1)}m, ${(j.z || 0).toFixed(1)}m) — ${Math.round(P)} kN`,
        P_kN: P,
        Mx_kNm: Mx,
        Mz_kNm: Mz,
        Hx_kN: Hx,
        Hz_kN: Hz,
      };
    });
  }, [supportJoints, results, serviceCaseEntries, serviceReactionScale, footingP]);

  const [selectedJointId, setSelectedJointId] = useState<string>('');
  const activeSupport = useMemo(() => {
    if (supportOptions.length === 0) return null;
    return (
      supportOptions.find((o) => o.id === selectedJointId) ||
      supportOptions.reduce((best, cur) => (cur.P_kN > best.P_kN ? cur : best), supportOptions[0])
    );
  }, [supportOptions, selectedJointId]);

  // Convert structural support joints into centered RaftColumnLoad[] for SAFE Winkler FEM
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
    return supportJoints.map((j) => {
      const opt = supportOptions.find((o) => o.id === j.id);
      const dims = colDimsById[j.id] || { b: 400, h: 400 };
      return {
        id: j.id,
        x_m: Number((j.x - cx).toFixed(3)),
        z_m: Number(((j.z || 0) - cz).toFixed(3)),
        colB_mm: dims.b,
        colH_mm: dims.h,
        P_kN: opt?.P_kN ?? footingP,
        Mx_kNm: opt?.Mx_kNm ?? 0,
        Mz_kNm: opt?.Mz_kNm ?? 0,
      };
    });
  }, [supportJoints, supportOptions, colDimsById, footingP]);

  const tabs: Array<{ id: StudioTab; label: string; code: string; icon: React.ReactNode }> = [
    { id: 'Isolated', label: 'Isolated Pad', code: 'IS 456 Cl. 34', icon: <Square className="w-3.5 h-3.5" /> },
    { id: 'CombinedStrap', label: 'Combined & Strap', code: 'IS 456 / SP 34', icon: <Columns2 className="w-3.5 h-3.5" /> },
    { id: 'Raft', label: 'Raft / Mat (FEM)', code: 'IS 2950 Pt 1', icon: <Grid2x2 className="w-3.5 h-3.5" /> },
    { id: 'Pile', label: 'Pile Plan Studio', code: 'IS 2911 Pt 1–4', icon: <Anchor className="w-3.5 h-3.5" /> },
    { id: 'Soil', label: 'Soil & IS Codes', code: 'IS 6403 / 8009', icon: <Layers className="w-3.5 h-3.5" /> },
  ];

  return (
    <div id="foundation-studio-workspace" className="flex-1 flex flex-col min-h-0 min-w-0 bg-[#F3F3F3] text-slate-900 select-none">
      {/* Studio Top Navigation Bar */}
      <div className="flex items-center justify-between gap-3 px-3 py-1.5 bg-white border-b border-[#D1D1D1] shrink-0 overflow-x-auto">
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
            <span className="text-[9px] text-slate-500 font-semibold">
              IS 456 · IS 1904 · IS 2950 · IS 6403 · IS 8009 · IS 2911
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1 bg-[#F3F3F3] p-0.5 rounded border border-[#D1D1D1]">
          {tabs.map((t) => (
            <button
              key={t.id}
              id={`fdn-studio-tab-${t.id}`}
              onClick={() => setTab(t.id)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm text-[10px] font-bold cursor-pointer transition whitespace-nowrap ${
                tab === t.id
                  ? 'bg-[#004A99] text-white shadow-xs'
                  : 'text-slate-700 hover:bg-white'
              }`}
            >
              {t.icon}
              <span>{t.label}</span>
              <span
                className={`text-[8.5px] font-mono px-1 rounded hidden xl:inline ${
                  tab === t.id ? 'bg-white/20 text-white' : 'bg-slate-200 text-slate-600'
                }`}
              >
                {t.code}
              </span>
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-[10px] font-mono shrink-0 text-slate-600">
          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200">
            Supports: <b>{supportJoints.length}</b>
          </span>
          <span className="px-1.5 py-0.5 rounded bg-[#E8F0FE] text-[#004A99] border border-[#B8D1F3]">
            SBC: <b>{soil.presumedSbc_kPa ?? footingSbc}</b> kPa
          </span>
          <span className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-200">
            M{footingConcreteGrade} / Fe{rcSteelGrade}
          </span>
        </div>
      </div>

      {/* Active Studio Sub-View */}
      <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden">
        {tab === 'Isolated' && (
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
            onSyncToApp={(v) =>
              onSyncToApp?.({
                sbc: v.sbc_kPa,
                depthMm: v.D_mm,
                fck: v.fck_MPa,
                rebarDia: v.barDiaX_mm,
                foundationType: 'Isolated',
              })
            }
          />
        )}

        {tab === 'CombinedStrap' && (
          <CombinedStrapView
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            soil={soil}
            onSoilChange={setSoil}
          />
        )}

        {tab === 'Raft' && (
          <RaftMatView
            initialColumns={raftColumns}
            fck={footingConcreteGrade}
            fy={rcSteelGrade}
            depthMm={Math.max(450, footingDepth + 100)}
            soil={soil}
            onSoilChange={setSoil}
          />
        )}

        {tab === 'Pile' && (
          <PilePlanStudioView
            joints={joints}
            frames={frames}
            sections={sections}
            results={results}
            fallbackLoadKN={footingP}
            defaultConcreteGrade={Math.max(25, footingConcreteGrade)}
            defaultSteelGrade={rcSteelGrade}
          />
        )}

        {tab === 'Soil' && (
          <SoilCodeView
            soil={soil}
            onSoilChange={setSoil}
            onApplySbcToModel={(sbc) =>
              onSyncToApp?.({ sbc: Math.max(25, Math.round(sbc)) })
            }
          />
        )}
      </div>
    </div>
  );
};

export default FoundationWorkspace;
