import React, { useState } from 'react';
import { Joint, Frame, Section, AnalysisResults } from '../types';
import { AlertCircle, Sparkles, CheckCircle2, XCircle } from 'lucide-react';

interface ResultsPanelProps {
  joints: Joint[];
  frames: Frame[];
  sections: Section[];
  results: AnalysisResults;
  isDesigned: boolean;
  onRunDesign: () => void;
  displayedCaseId?: string;
  onSelectCaseOrCombo?: (caseId: string) => void;
}

type TabType = 'reactions' | 'displacements' | 'forces' | 'design' | 'modal';

export default function ResultsPanel({
  joints,
  frames,
  sections,
  results,
  isDesigned,
  onRunDesign,
  displayedCaseId,
  onSelectCaseOrCombo,
}: ResultsPanelProps) {
  const [activeTab, setActiveTab] = useState<TabType>('reactions');

  if (!results.isAnalyzed) {
    return (
      <div id="results-empty-state" className="bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded p-4 flex flex-col items-center justify-center text-center">
        <AlertCircle className="w-8 h-8 text-blue-500 stroke-1.5 mb-1.5" />
        <h4 className="font-bold text-xs text-slate-800 dark:text-slate-200">
          Numerical Results & Code Design Tables
        </h4>
        <p className="text-[11px] text-slate-500 mt-1 max-w-sm">
          Please run structural analysis first using the <strong className="text-[#004A99]">"run analysis"</strong> button in the top toolbar.
        </p>
      </div>
    );
  }

  const is3D = Boolean(results.is3D);
  const caseKeys = results.caseResults ? Object.keys(results.caseResults) : [];
  const activeKey = displayedCaseId && results.caseResults?.[displayedCaseId]
    ? displayedCaseId
    : results.selectedCombinationId;
  const activeCaseData = results.caseResults?.[activeKey] ?? {
    displacements: results.displacements,
    reactions: results.reactions,
    frameForces: results.frameForces,
    label: activeKey,
  };

  return (
    <div id="results-panel-container" className="flex flex-col min-h-0 text-slate-800 bg-white border border-[#D1D1D1] rounded">
      {/* Top Tabs */}
      <div id="results-panel-header" className="flex flex-col border-b border-[#D1D1D1] bg-[#F9F9F9] flex-shrink-0">
        <div className="flex overflow-x-auto whitespace-nowrap scrollbar-none border-b border-[#E5E5E5]">
          {[
            { id: 'reactions' as TabType, label: 'Reactions' },
            { id: 'displacements' as TabType, label: 'Displacements' },
            { id: 'forces' as TabType, label: 'Forces' },
            { id: 'design' as TabType, label: 'Design Checks' },
            { id: 'modal' as TabType, label: 'Modal & Drift' },
          ].map((tab) => (
            <button
              key={tab.id}
              id={`results-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={`px-3 py-1.5 text-[10px] font-bold border-b-2 transition-all cursor-pointer ${
                activeTab === tab.id
                  ? 'border-[#004A99] text-[#004A99] bg-white'
                  : 'border-transparent text-slate-500 hover:text-slate-800 hover:bg-slate-100'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
        <div className="text-[9px] text-emerald-700 font-bold flex flex-wrap items-center justify-between gap-1.5 px-3 py-1 bg-emerald-50/50">
          <span className="flex items-center gap-1.5">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse"></span>
            {is3D ? '3D DSM Solved' : '2D DSM Solved'}
            {results.rigidDiaphragmActive && (
              <span className="text-[8px] bg-indigo-100 text-indigo-800 px-1 py-0.2 rounded">Diaphragm</span>
            )}
            {results.pDeltaActive && (
              <span className="text-[8px] bg-blue-100 text-blue-800 px-1 py-0.2 rounded">
                P-Δ ({results.pDeltaIterations || 1})
              </span>
            )}
          </span>
          {caseKeys.length > 0 && (
            <div className="flex items-center gap-1">
              <span className="text-[8px] text-slate-500 uppercase">View Case:</span>
              <select
                value={activeKey}
                onChange={(e) => onSelectCaseOrCombo?.(e.target.value)}
                className="text-[9px] font-bold text-[#004A99] bg-white border border-slate-300 rounded px-1.5 py-0.5 cursor-pointer"
              >
                {caseKeys.map((k) => (
                  <option key={k} value={k}>
                    {results.caseResults?.[k]?.label || k}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* Tab Contents: Tables */}
      <div id="results-table-container" className="flex-1 overflow-x-auto overflow-y-auto p-2 min-h-0">
        {/* TAB 1: SUPPORT REACTIONS */}
        {activeTab === 'reactions' && (
          <table className="w-full text-left border-collapse text-xs font-mono">
            <thead>
              <tr className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                <th className="p-1.5">Joint ID</th>
                <th className="p-1.5">Support</th>
                <th className="p-1.5 text-right">Rx (kN)</th>
                <th className="p-1.5 text-right">Ry (kN)</th>
                {is3D && <th className="p-1.5 text-right">Rz (kN)</th>}
                {is3D && <th className="p-1.5 text-right">Mx (kNm)</th>}
                {is3D && <th className="p-1.5 text-right">My (kNm)</th>}
                <th className="p-1.5 text-right">Mz (kNm)</th>
              </tr>
            </thead>
            <tbody>
              {joints
                .filter((j) => j.support !== 'Free')
                .map((j) => {
                  const react = activeCaseData.reactions[j.id] || { fx: 0, fy: 0, fz: 0, mx: 0, my: 0, mz: 0 };
                  return (
                    <tr key={j.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] text-slate-800">
                      <td className="p-1.5 font-bold text-[#004A99]">{j.id}</td>
                      <td className="p-1.5 font-semibold text-amber-700">{j.support}</td>
                      <td className="p-1.5 text-right text-slate-800">{react.fx.toFixed(2)}</td>
                      <td className="p-1.5 text-right text-slate-800 font-bold">{react.fy.toFixed(2)}</td>
                      {is3D && <td className="p-1.5 text-right text-slate-800">{(react.fz || 0).toFixed(2)}</td>}
                      {is3D && <td className="p-1.5 text-right text-slate-600">{(react.mx || 0).toFixed(2)}</td>}
                      {is3D && <td className="p-1.5 text-right text-slate-600">{(react.my || 0).toFixed(2)}</td>}
                      <td className="p-1.5 text-right text-slate-800">{react.mz.toFixed(2)}</td>
                    </tr>
                  );
                })}
              {joints.filter((j) => j.support !== 'Free').length === 0 && (
                <tr>
                  <td colSpan={is3D ? 8 : 5} className="p-4 text-center text-slate-400 italic">
                    No supports defined. The structure is currently unsupported.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        )}

        {/* TAB 2: DISPLACEMENTS */}
        {activeTab === 'displacements' && (
          <table className="w-full text-left border-collapse text-xs font-mono">
            <thead>
              <tr className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                <th className="p-1.5">Joint ID</th>
                <th className="p-1.5 text-right">dx (mm)</th>
                <th className="p-1.5 text-right">dy (mm)</th>
                {is3D && <th className="p-1.5 text-right">dz (mm)</th>}
                {is3D && <th className="p-1.5 text-right">rx (rad)</th>}
                {is3D && <th className="p-1.5 text-right">ry (rad)</th>}
                <th className="p-1.5 text-right">rz (rad)</th>
              </tr>
            </thead>
            <tbody>
              {joints.map((j) => {
                const disp = activeCaseData.displacements[j.id] || { dx: 0, dy: 0, dz: 0, rx: 0, ry: 0, rz: 0 };
                return (
                  <tr key={j.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] text-slate-800">
                    <td className="p-1.5 font-bold text-[#004A99]">{j.id}</td>
                    <td className={`p-1.5 text-right ${Math.abs(disp.dx) > 1e-3 ? 'text-blue-600 font-bold' : ''}`}>
                      {disp.dx.toFixed(3)}
                    </td>
                    <td className={`p-1.5 text-right ${Math.abs(disp.dy) > 1e-3 ? 'text-pink-600 font-bold' : ''}`}>
                      {disp.dy.toFixed(3)}
                    </td>
                    {is3D && (
                      <td className={`p-1.5 text-right ${Math.abs(disp.dz || 0) > 1e-3 ? 'text-teal-600 font-bold' : ''}`}>
                        {(disp.dz || 0).toFixed(3)}
                      </td>
                    )}
                    {is3D && <td className="p-1.5 text-right">{(disp.rx || 0).toFixed(5)}</td>}
                    {is3D && <td className="p-1.5 text-right">{(disp.ry || 0).toFixed(5)}</td>}
                    <td className="p-1.5 text-right">{disp.rz.toFixed(5)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* TAB 3: FRAME MEMBER FORCES */}
        {activeTab === 'forces' && (
          <table className="w-full text-left border-collapse text-xs font-mono">
            <thead>
              <tr className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                <th className="p-1.5">Member ID</th>
                <th className="p-1.5">Type</th>
                <th className="p-1.5">Section</th>
                <th className="p-1.5 text-right">Axial (kN)</th>
                <th className="p-1.5 text-right">Shear V2 (kN)</th>
                {is3D && <th className="p-1.5 text-right">Shear V3 (kN)</th>}
                <th className="p-1.5 text-right">Moment M3 (kNm)</th>
                {is3D && <th className="p-1.5 text-right">Moment M2 (kNm)</th>}
                <th className="p-1.5 text-right">Defl (mm)</th>
              </tr>
            </thead>
            <tbody>
              {frames.map((f) => {
                const forces = activeCaseData.frameForces[f.id] || results.frameForces[f.id];
                const sect = sections.find((s) => s.id === f.sectionId);
                if (!forces) return null;
                const govAxial = Math.abs(forces.minAxial || 0) >= (forces.maxTension || 0)
                  ? (forces.minAxial ?? -forces.maxAxial)
                  : (forces.maxTension ?? forces.maxAxial);
                return (
                  <tr key={f.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] text-slate-800">
                    <td className="p-1.5 font-bold text-[#004A99]">{f.id}</td>
                    <td className="p-1.5 font-semibold text-slate-500">{f.type}</td>
                    <td className="p-1.5 text-slate-600">{sect?.name}</td>
                    <td className="p-1.5 text-right text-red-600 font-bold" title="Negative = Compression, Positive = Tension">
                      {govAxial.toFixed(2)}
                    </td>
                    <td className="p-1.5 text-right text-teal-600 font-bold">{forces.maxShear.toFixed(2)}</td>
                    {is3D && <td className="p-1.5 text-right text-teal-600">{(forces.maxShearZ || 0).toFixed(2)}</td>}
                    <td className="p-1.5 text-right text-amber-600 font-bold">{forces.maxMoment.toFixed(2)}</td>
                    {is3D && <td className="p-1.5 text-right text-amber-600">{(forces.maxMomentY || 0).toFixed(2)}</td>}
                    <td className="p-1.5 text-right text-blue-600 font-bold">{forces.maxDeflection.toFixed(2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}

        {/* TAB 4: STRUCTURAL CODE CHECK RESULTS */}
        {activeTab === 'design' && (
          !isDesigned ? (
            <div id="design-empty-state" className="h-44 bg-slate-50 dark:bg-slate-900 flex flex-col items-center justify-center p-4">
              <Sparkles className="w-8 h-8 text-emerald-600 stroke-1.5 mb-1.5 animate-pulse" />
              <h4 className="font-bold text-xs text-slate-800 dark:text-slate-200">
                Concrete & Steel Member Design Suite
              </h4>
              <p className="text-[11px] text-slate-500 mt-0.5 text-center max-w-sm">
                Structural analysis completed successfully. Run the member design checking engine to verify demand/capacity (unity) safety ratios.
              </p>
              <button
                id="btn-run-design-panel"
                onClick={onRunDesign}
                className="mt-2.5 px-4 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded transition-colors shadow-md shadow-emerald-500/15 cursor-pointer flex items-center gap-1.5"
              >
                <Sparkles className="w-3.5 h-3.5" />
                Run Member Design Checks
              </button>
            </div>
          ) : (
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1] font-bold">
                  <th className="p-1.5">Member ID</th>
                  <th className="p-1.5">Design Code Standard</th>
                  <th className="p-1.5 text-center">Unity Ratio</th>
                  <th className="p-1.5 text-center">Status</th>
                  <th className="p-1.5">Governing Force</th>
                  <th className="p-1.5">Capacity Calculation Details</th>
                </tr>
              </thead>
              <tbody>
                {frames.map((f) => {
                  const forces = results.frameForces[f.id];
                  if (!forces || !forces.design) return null;
                  const d = forces.design;
                  const isFail = d.status === 'Fail';
                  return (
                    <tr key={f.id} className="border-b border-[#E5E5E5] hover:bg-[#F9F9F9] text-slate-800 font-mono">
                      <td className="p-1.5 font-bold text-[#004A99]">{f.id}</td>
                      <td className="p-1.5 font-semibold text-slate-600">
                        {(() => {
                          if (d.detail.includes('Steel Code:')) {
                            const m = d.detail.match(/Steel Code:\s*([^,)]+)/);
                            return m ? `${m[1]} (Steel)` : 'Steel Design';
                          }
                          if (d.detail.includes('Concrete Code:')) {
                            const m = d.detail.match(/Concrete Code:\s*([^,)]+)/);
                            return m ? `${m[1]} (Concrete)` : 'Concrete Design';
                          }
                          return d.isConcrete ? 'Concrete Design' : 'Steel Design';
                        })()}
                      </td>
                      <td className="p-1.5 text-center">
                        <div className="flex items-center justify-center gap-1.5">
                          <div className="w-16 bg-slate-200 h-2 rounded-sm overflow-hidden">
                            <div
                              className={`h-full ${isFail ? 'bg-rose-500' : d.ratio > 0.7 ? 'bg-amber-500' : 'bg-emerald-500'}`}
                              style={{ width: `${Math.min(100, d.ratio * 100)}%` }}
                            ></div>
                          </div>
                          <span className={`font-bold ${isFail ? 'text-rose-700' : 'text-slate-800'}`}>
                            {d.ratio > 0.99 && d.ratio < 1.05 ? d.ratio.toFixed(3) : d.ratio.toFixed(2)}
                          </span>
                        </div>
                      </td>
                      <td className="p-1.5 text-center">
                        {isFail ? (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[10px] font-bold bg-rose-50 text-rose-700 border border-rose-300">
                            <XCircle className="w-3 h-3" /> FAIL
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm text-[10px] font-bold bg-emerald-50 text-emerald-700 border border-emerald-300">
                            <CheckCircle2 className="w-3 h-3" /> PASS
                          </span>
                        )}
                      </td>
                      <td className="p-1.5 font-semibold text-slate-700">{d.governingForce}</td>
                      <td className="p-1.5 text-slate-500 text-[11px] leading-normal font-sans">
                        <div className="font-semibold text-slate-800">{d.detail}</div>
                        {!d.isConcrete && d.steelDetail && (
                          <div className="mt-1.5 p-2 bg-sky-50/70 rounded border border-sky-200 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-1 text-[9.5px] text-slate-700 font-sans">
                            <div>
                              <span className="font-bold text-sky-950">Section Class:</span>{' '}
                              <span className="font-semibold text-sky-800">{d.steelDetail.sectionClass}</span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Buckling Curve:</span>{' '}
                              <span className="font-mono font-semibold text-sky-800">
                                z:{d.steelDetail.bucklingClassZ} / y:{d.steelDetail.bucklingClassY}
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Max KL/r:</span>{' '}
                              <span className={`font-mono font-semibold ${d.steelDetail.slendernessRatio > 1 ? 'text-rose-700' : 'text-sky-800'}`}>
                                {d.steelDetail.klrMax.toFixed(1)} / {d.steelDetail.klrLimit.toFixed(0)}
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Axial Cap (Pd / Td):</span>{' '}
                              <span className="font-mono font-semibold text-sky-800">
                                {d.steelDetail.pdCompKN.toFixed(1)} / {d.steelDetail.pdTensKN.toFixed(1)} kN
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Moment Cap (Mdz / LTB):</span>{' '}
                              <span className="font-mono font-semibold text-sky-800">
                                {d.steelDetail.mdzSectionKNm.toFixed(1)} / {d.steelDetail.mdzLTB_KNm.toFixed(1)} kNm
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Shear Cap (VdY):</span>{' '}
                              <span className="font-mono font-semibold text-sky-800">
                                {d.steelDetail.vdY_KN.toFixed(1)} kN
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">LTB χ_LT / Mcr / Cb:</span>{' '}
                              <span className="font-mono font-semibold text-sky-800">
                                {d.steelDetail.chiLT.toFixed(2)} / {d.steelDetail.mcrKNm.toFixed(0)}kNm / {d.steelDetail.cbFactor.toFixed(2)}
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Interaction (Eq1 / Eq2):</span>{' '}
                              <span className="font-mono font-semibold text-sky-800">
                                {d.steelDetail.combinedEq1Ratio.toFixed(3)} / {d.steelDetail.combinedEq2Ratio.toFixed(3)}
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-sky-950">Defl (SLS):</span>{' '}
                              <span className={`font-mono font-semibold ${d.steelDetail.deflectionPass ? 'text-emerald-700' : 'text-rose-700'}`}>
                                {d.steelDetail.maxDeflMm.toFixed(1)} / {d.steelDetail.deflLimitMm.toFixed(1)} mm
                              </span>
                            </div>
                            {d.steelDetail.governingComboName && (
                              <div className="col-span-2 sm:col-span-3 border-t border-sky-200 pt-1 flex flex-wrap justify-between items-center gap-2 text-[9px]">
                                <span>
                                  <strong className="text-sky-950">Gov. Combo:</strong>{' '}
                                  <span className="font-mono text-sky-800">{d.steelDetail.governingComboName}</span>
                                </span>
                                {d.steelDetail.highShearReductionApplied && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 font-bold">
                                    Cl. 9.2 High-Shear Moment Reduction Active
                                  </span>
                                )}
                                {d.steelDetail.recommendedSectionName && (
                                  <span className="px-1.5 py-0.5 rounded bg-rose-100 text-rose-800 font-bold">
                                    Suggested: {d.steelDetail.recommendedSectionName}
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                        {d.isConcrete && (
                          <div className="mt-1.5 p-1.5 bg-indigo-50/50 rounded border border-indigo-100 grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] text-slate-700 font-sans">
                            <div>
                              <span className="font-bold text-indigo-900">Steel Area (Ast):</span>{' '}
                              <span className="font-mono font-semibold text-indigo-700 bg-white px-1 rounded border border-indigo-50">
                                {d.astProvided?.toFixed(0)} mm²
                              </span>{' '}
                              <span className="text-slate-400 text-[9px]">(Req: {d.astRequired?.toFixed(0)} mm²)</span>
                            </div>
                            <div>
                              <span className="font-bold text-indigo-900">Steel Percentage (pt):</span>{' '}
                              <span className="font-mono font-semibold text-indigo-700 bg-white px-1 rounded border border-indigo-50">
                                {d.ptProvided?.toFixed(2)}%
                              </span>{' '}
                              <span className="text-slate-400 text-[9px]">(Req: {d.ptRequired?.toFixed(2)}%)</span>
                            </div>
                            <div>
                              <span className="font-bold text-indigo-900">Main Reinforcement:</span>{' '}
                              <span className="font-mono font-semibold text-indigo-700 bg-white px-1 rounded border border-indigo-50">
                                {d.mainBarsText}
                              </span>
                            </div>
                            <div>
                              <span className="font-bold text-indigo-900">Shear / Ties:</span>{' '}
                              <span className="font-mono font-semibold text-indigo-700 bg-white px-1 rounded border border-indigo-50">
                                {d.shearStirrupsText}
                              </span>
                            </div>
                            {d.sectionClass && (
                              <div className="col-span-2">
                                <span className="font-bold text-indigo-900">Section Type:</span>{' '}
                                <span className="font-semibold text-indigo-800 bg-indigo-100 px-1 rounded text-[9px]">
                                  {d.sectionClass}
                                </span>
                              </div>
                            )}
                            {(d.effectiveLengthFactorZ !== undefined || d.ldActual !== undefined) && (
                              <div className="col-span-2 flex flex-wrap gap-1.5 text-[9px]">
                                {d.effectiveLengthFactorZ !== undefined && (
                                  <span className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 font-mono text-indigo-800">
                                    Kz={d.effectiveLengthFactorZ.toFixed(2)}, Ky={(d.effectiveLengthFactorY ?? 1).toFixed(2)}
                                  </span>
                                )}
                                {d.clearLengthM !== undefined && (
                                  <span className="px-1.5 py-0.5 rounded bg-white border border-indigo-200 font-mono text-slate-700">
                                    lu={d.clearLengthM.toFixed(2)}m
                                  </span>
                                )}
                                {d.ldActual !== undefined && d.ldLimit !== undefined && (
                                  <span className={`px-1.5 py-0.5 rounded border font-mono ${d.deflectionPass === false ? 'bg-amber-50 border-amber-300 text-amber-800 font-bold' : 'bg-white border-emerald-200 text-emerald-700'}`}>
                                    L/d={d.ldActual.toFixed(1)}/{d.ldLimit.toFixed(1)} ({d.deflectionPass === false ? 'Note' : 'OK'})
                                  </span>
                                )}
                                {d.steelRatioNote && (
                                  <span className="px-1.5 py-0.5 rounded bg-amber-50 border border-amber-300 text-amber-800">
                                    {d.steelRatioNote}
                                  </span>
                                )}
                              </div>
                            )}
                            {(d.astTopLeft !== undefined || d.astTotal !== undefined) && (
                              <div className="col-span-2 mt-1 pt-1 border-t border-indigo-200">
                                <div className="font-bold text-indigo-900 mb-1">Detailed Ast (mm²):</div>
                                {d.astTotal !== undefined ? (
                                  <div className="text-slate-600">
                                    Column Total Ast: <span className="font-mono font-semibold text-indigo-700">{(d.astProvided ?? d.astTotal).toFixed(0)}</span>{' '}
                                    <span className="text-[9px] text-slate-400">(Req: {d.astTotal.toFixed(0)})</span>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-3 gap-2 text-[9px] text-center">
                                    <div className="bg-white p-1 rounded border border-indigo-50">
                                      <div className="text-slate-400 font-semibold mb-0.5 border-b border-slate-100">LEFT</div>
                                      <div>Top: <span className="font-mono font-bold text-indigo-600">{d.astTopLeft?.toFixed(0)}</span></div>
                                      <div>Bot: <span className="font-mono font-bold text-indigo-600">{d.astBotLeft?.toFixed(0)}</span></div>
                                    </div>
                                    <div className="bg-white p-1 rounded border border-indigo-50">
                                      <div className="text-slate-400 font-semibold mb-0.5 border-b border-slate-100">MID</div>
                                      <div>Top: <span className="font-mono font-bold text-indigo-600">{d.astTopMid?.toFixed(0)}</span></div>
                                      <div>Bot: <span className="font-mono font-bold text-indigo-600">{d.astBotMid?.toFixed(0)}</span></div>
                                    </div>
                                    <div className="bg-white p-1 rounded border border-indigo-50">
                                      <div className="text-slate-400 font-semibold mb-0.5 border-b border-slate-100">RIGHT</div>
                                      <div>Top: <span className="font-mono font-bold text-indigo-600">{d.astTopRight?.toFixed(0)}</span></div>
                                      <div>Bot: <span className="font-mono font-bold text-indigo-600">{d.astBotRight?.toFixed(0)}</span></div>
                                    </div>
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )
        )}

        {/* TAB 5: MODAL ANALYSIS & IS 1893 STORY DRIFT */}
        {activeTab === 'modal' && (
          <div className="p-2.5 space-y-3 text-xs">
            {results.massSummary && (
              <div className="grid grid-cols-3 gap-2 bg-slate-50 border border-slate-200 rounded p-2 text-[10px]">
                <div>
                  <div className="text-slate-500 font-semibold">Total Dead Weight (DL)</div>
                  <div className="font-mono font-bold text-[#004A99]">{results.massSummary.totalDeadWeightKN.toFixed(1)} kN</div>
                </div>
                <div>
                  <div className="text-slate-500 font-semibold">Seismic Weight (IS 1893)</div>
                  <div className="font-mono font-bold text-emerald-700">{results.massSummary.totalSeismicWeightKN.toFixed(1)} kN</div>
                </div>
                <div>
                  <div className="text-slate-500 font-semibold">Center of Mass (CoM)</div>
                  <div className="font-mono font-bold text-slate-800">
                    ({results.massSummary.centerOfMass.x.toFixed(2)}m, {results.massSummary.centerOfMass.z.toFixed(2)}m)
                  </div>
                </div>
              </div>
            )}

            <div>
              <h5 className="font-bold text-[10px] text-[#004A99] uppercase mb-1">
                Modal Participating Mass Ratios (Eigenvalue Solution)
              </h5>
              <table className="w-full text-left border-collapse text-[10px] font-mono">
                <thead>
                  <tr className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                    <th className="p-1.5">Mode</th>
                    <th className="p-1.5 text-right">Period T (s)</th>
                    <th className="p-1.5 text-right">Freq f (Hz)</th>
                    <th className="p-1.5 text-right">Ux Mass %</th>
                    <th className="p-1.5 text-right">Uz Mass %</th>
                    <th className="p-1.5 text-right">Rz Tors %</th>
                  </tr>
                </thead>
                <tbody>
                  {(results.modalResults || []).map((m) => (
                    <tr key={m.mode} className="border-b border-[#E5E5E5] hover:bg-slate-50">
                      <td className="p-1.5 font-bold text-[#004A99]">Mode {m.mode}</td>
                      <td className="p-1.5 text-right font-bold">{m.periodSec.toFixed(4)}</td>
                      <td className="p-1.5 text-right">{m.frequencyHz.toFixed(3)}</td>
                      <td className="p-1.5 text-right text-blue-700 font-bold">{m.uxMassPct.toFixed(1)}%</td>
                      <td className="p-1.5 text-right text-teal-700 font-bold">{m.uzMassPct.toFixed(1)}%</td>
                      <td className="p-1.5 text-right text-amber-700">{m.rzMassPct.toFixed(1)}%</td>
                    </tr>
                  ))}
                  {(!results.modalResults || results.modalResults.length === 0) && (
                    <tr>
                      <td colSpan={6} className="p-3 text-center text-slate-400 italic font-sans">
                        No lateral mass modes extracted (add mass/elevated stories or enable modal analysis).
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            {results.tallBuildingSummary && (
              <div className="bg-slate-50 border border-slate-300 rounded p-2.5 space-y-2 text-[10px]">
                <div className="flex items-center justify-between border-b border-slate-200 pb-1">
                  <span className="font-bold text-[#004A99] uppercase">
                    IS 16700 / IS 1893 / IS 13920 Structural Compliance
                  </span>
                  <span className="font-mono text-[9px] text-slate-600">
                    H={results.tallBuildingSummary.totalHeightM.toFixed(1)}m · H/B={results.tallBuildingSummary.aspectRatio.toFixed(1)}
                    {results.tallBuildingSummary.crackedStiffnessActive ? ' · Cracked Ieff' : ' · Uncracked Ig'}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1.5 font-mono text-[9px]">
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">Wind Roof (H/500)</div>
                    <div className="font-bold">
                      {results.tallBuildingSummary.windRoofDriftStatus === 'N/A'
                        ? 'N/A'
                        : `H/${Math.round(1 / Math.max(1e-9, results.tallBuildingSummary.windRoofDriftRatio))}`}{' '}
                      <span className={results.tallBuildingSummary.windRoofDriftStatus === 'PASS' ? 'text-emerald-700' : results.tallBuildingSummary.windRoofDriftStatus === 'FAIL' ? 'text-rose-700' : 'text-slate-400'}>
                        {results.tallBuildingSummary.windRoofDriftStatus}
                      </span>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">Seismic (0.004h)</div>
                    <div className="font-bold">
                      {results.tallBuildingSummary.seismicDriftStatus === 'N/A'
                        ? 'N/A'
                        : results.tallBuildingSummary.seismicDriftRatio.toFixed(5)}{' '}
                      <span className={results.tallBuildingSummary.seismicDriftStatus === 'PASS' ? 'text-emerald-700' : results.tallBuildingSummary.seismicDriftStatus === 'FAIL' ? 'text-rose-700' : 'text-slate-400'}>
                        {results.tallBuildingSummary.seismicDriftStatus}
                      </span>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">Stability θ (Cl. 5.5)</div>
                    <div className="font-bold">
                      {results.tallBuildingSummary.stabilityStatus === 'N/A'
                        ? 'N/A'
                        : results.tallBuildingSummary.maxStabilityTheta.toFixed(3)}{' '}
                      <span className={results.tallBuildingSummary.stabilityStatus === 'PASS' ? 'text-emerald-700' : results.tallBuildingSummary.stabilityStatus === 'WARN' ? 'text-amber-700' : results.tallBuildingSummary.stabilityStatus === 'FAIL' ? 'text-rose-700' : 'text-slate-400'}>
                        {results.tallBuildingSummary.stabilityStatus}
                      </span>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">SCWB (ΣMc ≥ 1.4ΣMb)</div>
                    <div className="font-bold">
                      {results.tallBuildingSummary.scwbStatus === 'N/A'
                        ? 'N/A'
                        : `${results.tallBuildingSummary.scwbPassJoints}/${results.tallBuildingSummary.scwbCheckedJoints}`}{' '}
                      <span className={results.tallBuildingSummary.scwbStatus === 'PASS' ? 'text-emerald-700' : results.tallBuildingSummary.scwbStatus === 'FAIL' ? 'text-rose-700' : 'text-slate-400'}>
                        {results.tallBuildingSummary.scwbStatus}
                      </span>
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">Soft Storey (Tab. 5)</div>
                    <div className={`font-bold ${results.tallBuildingSummary.softStoreyDetected ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {results.tallBuildingSummary.softStoreyDetected ? results.tallBuildingSummary.softStoreyLabel : 'NONE'}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">Torsion (Tab. 5)</div>
                    <div className={`font-bold ${results.tallBuildingSummary.torsionalIrregularity ? 'text-rose-700' : 'text-emerald-700'}`}>
                      {results.tallBuildingSummary.torsionalIrregularity
                        ? results.tallBuildingSummary.torsionalMode1RzPct && results.tallBuildingSummary.torsionalMode1RzPct > 20
                          ? `FAIL Rz=${results.tallBuildingSummary.torsionalMode1RzPct.toFixed(0)}%`
                          : `FAIL ${results.tallBuildingSummary.torsionalMaxRatio?.toFixed(2) ?? ''}×`
                        : 'PASS'}
                    </div>
                  </div>
                  <div className="bg-white border border-slate-200 rounded p-1.5">
                    <div className="text-slate-500">Period T1 / Ta</div>
                    <div className="font-bold">
                      {results.tallBuildingSummary.modalPeriodT1Sec && results.tallBuildingSummary.empiricalPeriodTaSec
                        ? `${results.tallBuildingSummary.modalPeriodT1Sec.toFixed(2)}s / ${results.tallBuildingSummary.empiricalPeriodTaSec.toFixed(2)}s`
                        : 'N/A'}{' '}
                      <span className={results.tallBuildingSummary.periodStatus === 'PASS' ? 'text-emerald-700' : results.tallBuildingSummary.periodStatus === 'WARN' ? 'text-amber-700' : 'text-slate-400'}>
                        {results.tallBuildingSummary.periodStatus === 'N/A' ? '' : results.tallBuildingSummary.periodStatus}
                      </span>
                    </div>
                  </div>
                </div>
                {results.tallBuildingSummary.recommendations.length > 0 && (
                  <div className="bg-amber-50 border border-amber-300 rounded p-2 space-y-1 text-[9px] text-amber-950">
                    <div className="font-bold uppercase tracking-wide text-amber-900">Codal Recommendations</div>
                    <ul className="list-disc pl-3.5 space-y-0.5">
                      {results.tallBuildingSummary.recommendations.map((rec, i) => (
                        <li key={i}>{rec}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}

            <div>
              <h5 className="font-bold text-[10px] text-[#004A99] uppercase mb-1">
                Story Drift Verification (IS 1893:2016 Cl. 7.11.1 — Limit 0.004h)
              </h5>
              <table className="w-full text-left border-collapse text-[10px] font-mono">
                <thead>
                  <tr className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1]">
                    <th className="p-1.5">Story</th>
                    <th className="p-1.5 text-right">Elev (m)</th>
                    <th className="p-1.5 text-right">Drift X (mm)</th>
                    <th className="p-1.5 text-right">Ratio Δx/h</th>
                    <th className="p-1.5 text-right">Drift Z (mm)</th>
                    <th className="p-1.5 text-right">Ratio Δz/h</th>
                    <th className="p-1.5 text-center">Status</th>
                  </tr>
                </thead>
                <tbody>
                  {(results.storyDrifts || []).map((sd) => (
                    <tr key={`${sd.storyLabel}_${sd.elevationM.toFixed(3)}`} className="border-b border-[#E5E5E5] hover:bg-slate-50">
                      <td className="p-1.5 font-bold text-[#004A99]">{sd.storyLabel}</td>
                      <td className="p-1.5 text-right">{sd.elevationM.toFixed(2)}</td>
                      <td className="p-1.5 text-right">{sd.maxDriftXMm.toFixed(2)}</td>
                      <td className="p-1.5 text-right font-bold">{sd.driftRatioX.toFixed(5)}</td>
                      <td className="p-1.5 text-right">{sd.maxDriftZMm.toFixed(2)}</td>
                      <td className="p-1.5 text-right font-bold">{sd.driftRatioZ.toFixed(5)}</td>
                      <td className="p-1.5 text-center">
                        <span className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${sd.status === 'PASS' ? 'bg-emerald-100 text-emerald-800' : 'bg-rose-100 text-rose-800'}`}>
                          {sd.status}
                        </span>
                      </td>
                    </tr>
                  ))}
                  {(!results.storyDrifts || results.storyDrifts.length === 0) && (
                    <tr>
                      <td colSpan={7} className="p-3 text-center text-slate-400 italic font-sans">
                        No elevated stories available for story drift computation.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
