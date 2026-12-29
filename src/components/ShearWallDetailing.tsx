import React, { useState } from 'react';
import DxfWriter from 'dxf-writer';
import type { ShearWallDesignResult } from '../lib/shearWallDesignEngine';

export interface ShearWallDetailingProps {
  shearWallDesigns: ShearWallDesignResult[];
  title?: string;
  compact?: boolean;
  onDownloadDxf?: () => void;
}

function sanitizeDxfText(s: string): string {
  return s
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/Ø/g, '%%c')
    .replace(/°/g, '%%d')
    .replace(/τ/g, 'tau')
    .replace(/ρ/g, 'rho')
    .replace(/≤/g, '<=')
    .replace(/≥/g, '>=')
    .replace(/×/g, 'x')
    .replace(/²/g, '^2')
    .replace(/³/g, '^3')
    .replace(/·/g, '-')
    .replace(/—/g, '-')
    .replace(/–/g, '-')
    .replace(/[^\x20-\x7E%]/g, '');
}

/**
 * Generates a clean-room AutoCAD DXF (meters, ASCII %%c, single EOF) containing
 * elevations and horizontal plan cross-sections for all provided shear wall panels.
 */
export function exportShearWallDxf(walls: ShearWallDesignResult[]): string {
  const dxf = new DxfWriter();
  dxf.setUnits('Meters');

  dxf.addLayer('CONCRETE', 7, 'CONTINUOUS');
  dxf.addLayer('REBAR_MAIN', 1, 'CONTINUOUS');
  dxf.addLayer('REBAR_SHEAR', 3, 'CONTINUOUS');
  dxf.addLayer('BOUNDARY', 5, 'CONTINUOUS');
  dxf.addLayer('DIMS', 8, 'CONTINUOUS');
  dxf.addLayer('TEXT', 2, 'CONTINUOUS');

  const drawLabel = (
    x: number,
    y: number,
    text: string,
    height = 0.14,
    align: 'left' | 'center' | 'right' = 'left'
  ) => {
    dxf.setActiveLayer('TEXT');
    dxf.drawText(x, y, height, 0, sanitizeDxfText(text), align, 'baseline');
  };

  const drawDimH = (x1: number, x2: number, y: number, text: string, offset = -0.4) => {
    dxf.setActiveLayer('DIMS');
    dxf.drawLine(x1, y, x1, y + offset);
    dxf.drawLine(x2, y, x2, y + offset);
    dxf.drawLine(x1, y + offset * 0.85, x2, y + offset * 0.85);
    drawLabel((x1 + x2) * 0.5, y + offset * 0.85 + (offset < 0 ? -0.18 : 0.08), text, 0.11, 'center');
  };

  const drawDimV = (y1: number, y2: number, x: number, text: string, offset = -0.45) => {
    dxf.setActiveLayer('DIMS');
    dxf.drawLine(x, y1, x + offset, y1);
    dxf.drawLine(x, y2, x + offset, y2);
    dxf.drawLine(x + offset * 0.85, y1, x + offset * 0.85, y2);
    drawLabel(x + offset * 0.85 + (offset < 0 ? -0.1 : 0.1), (y1 + y2) * 0.5, text, 0.11, offset < 0 ? 'right' : 'left');
  };

  if (walls.length === 0) {
    drawLabel(0, 0, 'NO SHEAR WALL PANELS PRESENT IN MODEL', 0.25, 'left');
    return dxf.toDxfString();
  }

  let yCursor = 0;
  for (const w of walls) {
    const Lw = Math.max(0.5, w.Lw_m);
    const Hw = Math.max(0.5, w.Hw_m);
    const tw = Math.max(0.15, w.tw_mm / 1000);
    const cov = Math.max(0.025, w.clearCoverMm / 1000);
    const beLen = w.needsBoundaryElement ? Math.min(Lw * 0.45, Math.max(0.3, w.beLengthMm / 1000)) : 0;

    // Header
    drawLabel(
      0,
      yCursor,
      `SHEAR WALL ${w.id} (STORY ${w.storyTag}, ${w.wallGroup}) - M${w.fck} / Fe${w.fy} - ${w.status.toUpperCase()}`,
      0.24
    );
    drawLabel(
      0,
      yCursor - 0.3,
      `Lw=${Lw.toFixed(2)}m Hw=${Hw.toFixed(2)}m tw=${w.tw_mm}mm | ${w.curtains} curtain(s) | Vert: T${w.vertBarDia}@${w.vertBarSpacingMm} | Horiz: T${w.horizBarDia}@${w.horizBarSpacingMm}`,
      0.13
    );

    const elevTop = yCursor - 0.8;
    const elevBot = elevTop - Hw;

    // Concrete Elevation outline + floor lines
    dxf.setActiveLayer('CONCRETE');
    dxf.drawRect(0, elevBot, Lw, elevTop);
    dxf.drawLine(-0.5, elevTop, Lw + 0.5, elevTop);
    dxf.drawLine(-0.5, elevBot, Lw + 0.5, elevBot);

    // Boundary element zones in elevation
    if (w.needsBoundaryElement && beLen > 0) {
      dxf.setActiveLayer('BOUNDARY');
      dxf.drawRect(cov, elevBot + cov, beLen, elevTop - cov);
      dxf.drawRect(Lw - beLen, elevBot + cov, Lw - cov, elevTop - cov);
      const tieStep = Math.max(0.1, Math.min(0.25, w.beTieSpacingMm / 1000));
      for (let yt = elevBot + cov + tieStep; yt < elevTop - cov; yt += tieStep) {
        dxf.drawLine(cov, yt, beLen, yt);
        dxf.drawLine(Lw - beLen, yt, Lw - cov, yt);
      }
      drawLabel(
        beLen * 0.5,
        elevTop + 0.14,
        `SBE ${w.beWidthMm}x${w.beLengthMm} (${w.beMainBars})`,
        0.09,
        'center'
      );
      drawLabel(
        Lw - beLen * 0.5,
        elevTop + 0.14,
        `SBE ${w.beTieLegs}L-T${w.beTieDiaMm}@${w.beTieSpacingMm}`,
        0.09,
        'center'
      );
    }

    // Representative distributed vertical web bars
    dxf.setActiveLayer('REBAR_MAIN');
    const vStep = Math.max(0.2, Math.min(0.6, w.vertBarSpacingMm / 1000));
    const webStartX = Math.max(cov + 0.05, beLen > 0 ? beLen + 0.1 : cov + 0.05);
    const webEndX = Math.min(Lw - cov - 0.05, beLen > 0 ? Lw - beLen - 0.1 : Lw - cov - 0.05);
    for (let xv = webStartX; xv <= webEndX; xv += vStep) {
      dxf.drawLine(xv, elevBot + cov, xv, elevTop - cov);
    }

    // Representative distributed horizontal web bars
    dxf.setActiveLayer('REBAR_SHEAR');
    const hStep = Math.max(0.2, Math.min(0.6, w.horizBarSpacingMm / 1000));
    for (let yh = elevBot + cov + hStep; yh < elevTop - cov; yh += hStep) {
      dxf.drawLine(cov, yh, Lw - cov, yh);
    }

    drawDimH(0, Lw, elevBot, `Lw = ${Lw.toFixed(2)} m`, -0.45);
    drawDimV(elevBot, elevTop, 0, `Hw = ${Hw.toFixed(2)} m`, -0.5);

    // Horizontal Plan Cross-Section (placed to the right of elevation, thickness magnified slightly if tiny for readability while keeping true labels)
    const planX0 = Lw + 1.4;
    const planDrawLen = Math.max(2.0, Math.min(6.0, Lw));
    const planScaleX = planDrawLen / Lw;
    const planDrawTw = Math.max(0.45, tw * 1.8);
    const planY0 = elevBot + Hw * 0.5 - planDrawTw * 0.5;
    const planY1 = planY0 + planDrawTw;
    const pCov = Math.min(planDrawTw * 0.18, Math.max(0.05, cov * 2));

    drawLabel(planX0 + planDrawLen * 0.5, planY1 + 0.35, `PLAN SECTION (tw=${w.tw_mm} mm, ${w.curtains} curtain${w.curtains > 1 ? 's' : ''})`, 0.12, 'center');
    dxf.setActiveLayer('CONCRETE');
    dxf.drawRect(planX0, planY0, planX0 + planDrawLen, planY1);

    // Horizontal web steel lines
    dxf.setActiveLayer('REBAR_SHEAR');
    if (w.curtains === 2) {
      dxf.drawLine(planX0 + pCov, planY0 + pCov, planX0 + planDrawLen - pCov, planY0 + pCov);
      dxf.drawLine(planX0 + pCov, planY1 - pCov, planX0 + planDrawLen - pCov, planY1 - pCov);
    } else {
      dxf.drawLine(planX0 + pCov, (planY0 + planY1) * 0.5, planX0 + planDrawLen - pCov, (planY0 + planY1) * 0.5);
    }

    // Boundary element hoop rectangles
    const pBeLen = beLen * planScaleX;
    if (w.needsBoundaryElement && pBeLen > 0) {
      dxf.setActiveLayer('BOUNDARY');
      dxf.drawRect(planX0 + pCov * 0.8, planY0 + pCov * 0.8, planX0 + pBeLen, planY1 - pCov * 0.8);
      dxf.drawRect(planX0 + planDrawLen - pBeLen, planY0 + pCov * 0.8, planX0 + planDrawLen - pCov * 0.8, planY1 - pCov * 0.8);
    }

    // Vertical web bar circles & cross-ties
    dxf.setActiveLayer('REBAR_MAIN');
    const nDots = Math.max(4, Math.min(20, Math.round(Lw / Math.max(0.15, w.vertBarSpacingMm / 1000))));
    const dotR = Math.max(0.025, Math.min(0.055, planDrawTw * 0.06));
    for (let i = 0; i <= nDots; i++) {
      const xd = planX0 + pCov + ((planDrawLen - 2 * pCov) * i) / nDots;
      if (w.curtains === 2) {
        dxf.drawCircle(xd, planY0 + pCov + dotR * 0.6, dotR);
        dxf.drawCircle(xd, planY1 - pCov - dotR * 0.6, dotR);
        if (i % 2 === 1 && i < nDots) {
          dxf.setActiveLayer('BOUNDARY');
          dxf.drawLine(xd, planY0 + pCov + dotR * 0.6, xd, planY1 - pCov - dotR * 0.6);
          dxf.setActiveLayer('REBAR_MAIN');
        }
      } else {
        dxf.drawCircle(xd, (planY0 + planY1) * 0.5, dotR);
      }
    }

    drawDimH(planX0, planX0 + planDrawLen, planY0, `Lw = ${Lw.toFixed(2)} m (Plan)`, -0.35);
    drawDimV(planY0, planY1, planX0 + planDrawLen, `tw = ${w.tw_mm} mm`, 0.35);

    yCursor = elevBot - 1.5;
  }

  return dxf.toDxfString();
}

export function downloadShearWallDxf(
  walls: ShearWallDesignResult[],
  filename = 'Shear_Wall_Detailing_IS13920.dxf'
): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  const content = exportShearWallDxf(walls);
  const blob = new Blob([content], { type: 'application/dxf;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const fmtOpt = (val: number | null | undefined, digits = 1): string =>
  val !== null && val !== undefined && Number.isFinite(val) ? val.toFixed(digits) : '—';

export const ShearWallDetailing: React.FC<ShearWallDetailingProps> = ({
  shearWallDesigns,
  title = 'RCC Shear Wall Design & Ductile Detailing (IS 13920:2016 Cl. 10 & IS 456:2000)',
  compact = false,
  onDownloadDxf,
}) => {
  const [selectedWallId, setSelectedWallId] = useState<string>(shearWallDesigns[0]?.id ?? '');

  if (shearWallDesigns.length === 0) {
    return (
      <div className="rounded border border-slate-200 bg-slate-50 p-4 text-xs text-slate-600">
        No RCC shear wall panels (`SW_*`) present in the structural model.
      </div>
    );
  }

  const activeWall =
    shearWallDesigns.find((w) => w.id === selectedWallId) ?? shearWallDesigns[0];

  const totalConcM3 = shearWallDesigns.reduce((s, w) => s + w.concreteVolM3, 0);
  const passCount = shearWallDesigns.filter((w) => w.status === 'Pass').length;
  const failCount = shearWallDesigns.filter((w) => w.status === 'Fail').length;
  const unanalyzedCount = shearWallDesigns.filter((w) => w.status === 'Unanalyzed').length;
  const sbeCount = shearWallDesigns.filter((w) => w.needsBoundaryElement).length;
  const uniqueStories = new Set(shearWallDesigns.map((w) => w.storyTag)).size;
  const ratios = shearWallDesigns
    .map((w) => w.unityRatio)
    .filter((r): r is number => r !== null && Number.isFinite(r));
  const maxUnity = ratios.length > 0 ? Math.max(...ratios) : null;

  const handleDxfClick = () => {
    if (onDownloadDxf) onDownloadDxf();
    else downloadShearWallDxf(shearWallDesigns);
  };

  // --- SVG Elevation geometry ---
  const elevW = 540;
  const elevH = 260;
  const padL = 62;
  const padR = 48;
  const padT = 36;
  const padB = 46;
  const drawW = elevW - padL - padR;
  const drawH = elevH - padT - padB;
  const scaleElev = Math.min(drawW / Math.max(0.5, activeWall.Lw_m), drawH / Math.max(0.5, activeWall.Hw_m));
  const wPx = Math.max(120, activeWall.Lw_m * scaleElev);
  const hPx = Math.max(100, activeWall.Hw_m * scaleElev);
  const x0 = padL + (drawW - wPx) * 0.5;
  const y0 = padT + (drawH - hPx) * 0.5;
  const beFrac = activeWall.needsBoundaryElement
    ? Math.min(0.32, Math.max(0.12, activeWall.beLengthMm / Math.max(1, activeWall.Lw_m * 1000)))
    : 0;
  const bePx = wPx * beFrac;

  const numVertLines = Math.max(5, Math.min(18, Math.round((activeWall.Lw_m * 1000) / Math.max(100, activeWall.vertBarSpacingMm))));
  const numHorizLines = Math.max(4, Math.min(14, Math.round((activeWall.Hw_m * 1000) / Math.max(100, activeWall.horizBarSpacingMm))));

  // --- SVG Horizontal Plan Cross-Section geometry ---
  const planW = 540;
  const planH = 165;
  const pPadX = 62;
  const pDrawW = planW - 2 * pPadX;
  const pDrawH = Math.max(46, Math.min(72, Math.round(activeWall.tw_mm / 6)));
  const px0 = pPadX;
  const py0 = Math.round((planH - pDrawH) * 0.5) - 6;
  const pBePx = activeWall.needsBoundaryElement ? pDrawW * beFrac : 0;
  const pCov = 8;
  const pDots = Math.max(6, Math.min(22, Math.round((activeWall.Lw_m * 1000) / Math.max(125, activeWall.vertBarSpacingMm))));

  const statusBadgeCls = (s: ShearWallDesignResult['status']) =>
    s === 'Pass'
      ? 'bg-emerald-100 text-emerald-800 border-emerald-300'
      : s === 'Fail'
        ? 'bg-rose-100 text-rose-800 border-rose-300'
        : 'bg-amber-100 text-amber-800 border-amber-300';

  return (
    <div className="space-y-3 text-slate-800">
      {/* Header & DXF Export */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-2">
        <div>
          <h3 className={`${compact ? 'text-xs' : 'text-sm'} font-bold text-slate-900`}>
            {title}
          </h3>
          <p className="text-[11px] text-slate-500">
            Paired Smith &amp; Coull wall panels grouped across stories · Double-curtain mesh, shear stress (IS 456 Table 19/20), fiber P-M &amp; SBE confinement (IS 13920 Cl. 10.4)
          </p>
        </div>
        <button
          type="button"
          onClick={handleDxfClick}
          className="inline-flex items-center gap-1.5 rounded border border-[#004A99] bg-[#004A99] px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-[#003a7a] cursor-pointer"
        >
          Export Shear Wall DXF
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2">
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Panels / Stories</div>
          <div className="text-sm font-bold text-slate-900">{shearWallDesigns.length} / {uniqueStories}</div>
        </div>
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Concrete Vol</div>
          <div className="text-sm font-bold text-slate-900">{totalConcM3.toFixed(2)} m³</div>
        </div>
        <div className="rounded border border-emerald-200 bg-emerald-50 px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-emerald-700">Pass</div>
          <div className="text-sm font-bold text-emerald-800">{passCount}</div>
        </div>
        <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-rose-700">Fail / Unanalyzed</div>
          <div className="text-sm font-bold text-rose-800">{failCount} / {unanalyzedCount}</div>
        </div>
        <div className="rounded border border-indigo-200 bg-indigo-50 px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-indigo-700">SBE Required</div>
          <div className="text-sm font-bold text-indigo-900">{sbeCount} panel{sbeCount === 1 ? '' : 's'}</div>
        </div>
        <div className="rounded border border-slate-200 bg-slate-50 px-2.5 py-1.5">
          <div className="text-[10px] uppercase tracking-wide text-slate-500">Max Unity D/C</div>
          <div className={`text-sm font-bold ${maxUnity !== null && maxUnity > 1 ? 'text-rose-700' : 'text-slate-900'}`}>
            {maxUnity !== null ? maxUnity.toFixed(2) : '—'}
          </div>
        </div>
      </div>

      {/* Summary Table */}
      <div className="overflow-x-auto rounded border border-slate-200 bg-white">
        <table className="w-full border-collapse text-[11px]">
          <thead>
            <tr className="bg-slate-100 text-left text-[10px] font-semibold uppercase tracking-wide text-slate-600 border-b border-slate-200">
              <th className="px-2 py-1.5">Wall ID</th>
              <th className="px-2 py-1.5">Story</th>
              <th className="px-2 py-1.5">Group</th>
              <th className="px-2 py-1.5 text-right">Lw×Hw×tw</th>
              <th className="px-2 py-1.5 text-right">fck/fy</th>
              <th className="px-2 py-1.5 text-right">Pu (kN)</th>
              <th className="px-2 py-1.5 text-right">Vu (kN)</th>
              <th className="px-2 py-1.5 text-right">Mu (kNm)</th>
              <th className="px-2 py-1.5 text-right">τv / τc / τmax</th>
              <th className="px-2 py-1.5">Vert Mesh</th>
              <th className="px-2 py-1.5">Horiz Mesh</th>
              <th className="px-2 py-1.5">SBE (Cl. 10.4)</th>
              <th className="px-2 py-1.5 text-right">D/C</th>
              <th className="px-2 py-1.5">Status</th>
            </tr>
          </thead>
          <tbody>
            {shearWallDesigns.map((w) => {
              const isSel = w.id === activeWall.id;
              return (
                <tr
                  key={w.id}
                  onClick={() => setSelectedWallId(w.id)}
                  className={`border-b border-slate-100 cursor-pointer transition-colors ${
                    isSel ? 'bg-blue-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <td className="px-2 py-1.5 font-mono font-semibold text-slate-900 whitespace-nowrap">{w.id}</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">S{w.storyTag} ({w.elevationM.toFixed(1)}m)</td>
                  <td className="px-2 py-1.5 whitespace-nowrap">{w.wallGroup}</td>
                  <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">
                    {w.Lw_m.toFixed(2)}×{w.Hw_m.toFixed(2)}×{w.tw_mm}
                  </td>
                  <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">M{w.fck}/Fe{w.fy}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{fmtOpt(w.Pu_kN, 0)}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{fmtOpt(w.Vu_kN, 0)}</td>
                  <td className="px-2 py-1.5 text-right font-mono">{fmtOpt(w.Mu_kNm, 0)}</td>
                  <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">
                    {fmtOpt(w.tauV_MPa, 2)} / {w.tauC_MPa.toFixed(2)} / {w.tauCMax_MPa.toFixed(2)}
                  </td>
                  <td className="px-2 py-1.5 font-mono whitespace-nowrap">
                    {w.curtains}×T{w.vertBarDia}@{w.vertBarSpacingMm}
                  </td>
                  <td className="px-2 py-1.5 font-mono whitespace-nowrap">
                    {w.curtains}×T{w.horizBarDia}@{w.horizBarSpacingMm}
                  </td>
                  <td className="px-2 py-1.5 whitespace-nowrap">
                    {w.needsBoundaryElement
                      ? `${w.beWidthMm}×${w.beLengthMm}: ${w.beMainBars}, ${w.beTieLegs}L-T${w.beTieDiaMm}@${w.beTieSpacingMm}`
                      : 'Not reqd.'}
                  </td>
                  <td className={`px-2 py-1.5 text-right font-mono font-bold ${w.unityRatio !== null && w.unityRatio > 1 ? 'text-rose-700' : 'text-slate-900'}`}>
                    {fmtOpt(w.unityRatio, 2)}
                  </td>
                  <td className="px-2 py-1.5">
                    <span className={`inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${statusBadgeCls(w.status)}`}>
                      {w.status}
                    </span>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Selected Panel Diagrams & Code Notes */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
        {/* SVG Elevation */}
        <div className="rounded border border-slate-200 bg-white p-2.5">
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-700">
            <span>Elevation — {activeWall.id} ({activeWall.wallGroup})</span>
            <span className="font-mono text-[10px] text-slate-500">
              {activeWall.curtains} curtain{activeWall.curtains > 1 ? 's' : ''} · {activeWall.governingCheck}
            </span>
          </div>
          <svg
            viewBox={`0 0 ${elevW} ${elevH}`}
            className="w-full h-auto border border-slate-100 rounded bg-slate-50/60"
            role="img"
            aria-label={`Shear wall ${activeWall.id} elevation detailing`}
          >
            {/* Floor slab reference lines */}
            <line x1={x0 - 24} y1={y0} x2={x0 + wPx + 24} y2={y0} stroke="#64748b" strokeWidth={2} strokeDasharray="5 3" />
            <line x1={x0 - 24} y1={y0 + hPx} x2={x0 + wPx + 24} y2={y0 + hPx} stroke="#64748b" strokeWidth={2} />

            {/* Wall concrete panel */}
            <rect x={x0} y={y0} width={wPx} height={hPx} fill="#e2e8f0" stroke="#334155" strokeWidth={1.8} />

            {/* Special Boundary Elements */}
            {activeWall.needsBoundaryElement && bePx > 0 && (
              <>
                <rect x={x0 + 3} y={y0 + 3} width={bePx - 3} height={hPx - 6} fill="#dbeafe" stroke="#1d4ed8" strokeWidth={1.3} />
                <rect x={x0 + wPx - bePx} y={y0 + 3} width={bePx - 3} height={hPx - 6} fill="#dbeafe" stroke="#1d4ed8" strokeWidth={1.3} />
                {Array.from({ length: 10 }, (_, idx) => {
                  const yt = y0 + 8 + ((hPx - 16) * idx) / 9;
                  return (
                    <g key={`be-tie-${idx}`}>
                      <line x1={x0 + 4} y1={yt} x2={x0 + bePx - 2} y2={yt} stroke="#1d4ed8" strokeWidth={0.9} />
                      <line x1={x0 + wPx - bePx + 2} y1={yt} x2={x0 + wPx - 4} y2={yt} stroke="#1d4ed8" strokeWidth={0.9} />
                    </g>
                  );
                })}
                <text x={x0 + bePx * 0.5} y={y0 - 8} textAnchor="middle" fontSize="9.5" fill="#1e40af" fontWeight="bold">
                  SBE {activeWall.beLengthMm}mm
                </text>
                <text x={x0 + wPx - bePx * 0.5} y={y0 - 8} textAnchor="middle" fontSize="9.5" fill="#1e40af" fontWeight="bold">
                  {activeWall.beMainBars}
                </text>
              </>
            )}

            {/* Distributed Vertical Mesh */}
            {Array.from({ length: numVertLines }, (_, i) => {
              const startX = x0 + (bePx > 0 ? bePx + 6 : 8);
              const endX = x0 + wPx - (bePx > 0 ? bePx + 6 : 8);
              if (endX <= startX) return null;
              const xv = startX + ((endX - startX) * i) / Math.max(1, numVertLines - 1);
              return <line key={`vbar-${i}`} x1={xv} y1={y0 + 4} x2={xv} y2={y0 + hPx - 4} stroke="#dc2626" strokeWidth={1.1} />;
            })}

            {/* Distributed Horizontal Mesh */}
            {Array.from({ length: numHorizLines }, (_, i) => {
              const yh = y0 + 8 + ((hPx - 16) * i) / Math.max(1, numHorizLines - 1);
              return <line key={`hbar-${i}`} x1={x0 + 4} y1={yh} x2={x0 + wPx - 4} y2={yh} stroke="#059669" strokeWidth={1.0} strokeOpacity={0.85} />;
            })}

            {/* Dimensions */}
            <line x1={x0} y1={y0 + hPx + 18} x2={x0 + wPx} y2={y0 + hPx + 18} stroke="#475569" strokeWidth={1} />
            <line x1={x0} y1={y0 + hPx + 12} x2={x0} y2={y0 + hPx + 24} stroke="#475569" strokeWidth={1} />
            <line x1={x0 + wPx} y1={y0 + hPx + 12} x2={x0 + wPx} y2={y0 + hPx + 24} stroke="#475569" strokeWidth={1} />
            <text x={x0 + wPx * 0.5} y={y0 + hPx + 32} textAnchor="middle" fontSize="10.5" fill="#0f172a" fontWeight="bold">
              Lw = {activeWall.Lw_m.toFixed(2)} m (tw = {activeWall.tw_mm} mm)
            </text>

            <line x1={x0 - 18} y1={y0} x2={x0 - 18} y2={y0 + hPx} stroke="#475569" strokeWidth={1} />
            <line x1={x0 - 24} y1={y0} x2={x0 - 12} y2={y0} stroke="#475569" strokeWidth={1} />
            <line x1={x0 - 24} y1={y0 + hPx} x2={x0 - 12} y2={y0 + hPx} stroke="#475569" strokeWidth={1} />
            <text
              x={x0 - 26}
              y={y0 + hPx * 0.5}
              textAnchor="middle"
              fontSize="10"
              fill="#0f172a"
              fontWeight="bold"
              transform={`rotate(-90 ${x0 - 26} ${y0 + hPx * 0.5})`}
            >
              Hw = {activeWall.Hw_m.toFixed(2)} m
            </text>

            {/* Legend */}
            <text x={x0 + wPx * 0.5} y={16} textAnchor="middle" fontSize="9.5" fill="#334155">
              Vert: {activeWall.curtains}×T{activeWall.vertBarDia}@{activeWall.vertBarSpacingMm} ({activeWall.rhoVertPct.toFixed(2)}%) · Horiz: {activeWall.curtains}×T{activeWall.horizBarDia}@{activeWall.horizBarSpacingMm} ({activeWall.rhoHorizPct.toFixed(2)}%)
            </text>
          </svg>
        </div>

        {/* SVG Horizontal Plan Cross-Section */}
        <div className="rounded border border-slate-200 bg-white p-2.5 flex flex-col justify-between">
          <div>
            <div className="mb-1.5 flex items-center justify-between text-[11px] font-semibold text-slate-700">
              <span>Horizontal Plan Cross-Section — {activeWall.id}</span>
              <span className="font-mono text-[10px] text-slate-500">
                Cover {activeWall.clearCoverMm} mm · {activeWall.curtains} curtain{activeWall.curtains > 1 ? 's' : ''}
              </span>
            </div>
            <svg
              viewBox={`0 0 ${planW} ${planH}`}
              className="w-full h-auto border border-slate-100 rounded bg-slate-50/60"
              role="img"
              aria-label={`Shear wall ${activeWall.id} horizontal plan cross section`}
            >
              {/* Concrete wall thickness strip */}
              <rect x={px0} y={py0} width={pDrawW} height={pDrawH} fill="#e2e8f0" stroke="#334155" strokeWidth={1.8} />

              {/* Boundary Element Stirrups */}
              {activeWall.needsBoundaryElement && pBePx > 0 && (
                <>
                  <rect
                    x={px0 + pCov - 2}
                    y={py0 + pCov - 2}
                    width={Math.max(24, pBePx - pCov)}
                    height={pDrawH - 2 * pCov + 4}
                    fill="#dbeafe"
                    stroke="#1d4ed8"
                    strokeWidth={1.8}
                    rx={2}
                  />
                  <rect
                    x={px0 + pDrawW - pBePx + 2}
                    y={py0 + pCov - 2}
                    width={Math.max(24, pBePx - pCov)}
                    height={pDrawH - 2 * pCov + 4}
                    fill="#dbeafe"
                    stroke="#1d4ed8"
                    strokeWidth={1.8}
                    rx={2}
                  />
                  <text x={px0 + pBePx * 0.5} y={py0 - 10} textAnchor="middle" fontSize="9.5" fill="#1e40af" fontWeight="bold">
                    {activeWall.beTieLegs}L-T{activeWall.beTieDiaMm}@{activeWall.beTieSpacingMm}
                  </text>
                  <text x={px0 + pDrawW - pBePx * 0.5} y={py0 - 10} textAnchor="middle" fontSize="9.5" fill="#1e40af" fontWeight="bold">
                    Ash={activeWall.beAshReqMm2.toFixed(0)} mm²
                  </text>
                </>
              )}

              {/* Horizontal web bars (curtain lines) */}
              {activeWall.curtains === 2 ? (
                <>
                  <line x1={px0 + pCov} y1={py0 + pCov} x2={px0 + pDrawW - pCov} y2={py0 + pCov} stroke="#059669" strokeWidth={1.8} />
                  <line x1={px0 + pCov} y1={py0 + pDrawH - pCov} x2={px0 + pDrawW - pCov} y2={py0 + pDrawH - pCov} stroke="#059669" strokeWidth={1.8} />
                </>
              ) : (
                <line x1={px0 + pCov} y1={py0 + pDrawH * 0.5} x2={px0 + pDrawW - pCov} y2={py0 + pDrawH * 0.5} stroke="#059669" strokeWidth={1.8} />
              )}

              {/* Vertical bars + staggered cross-ties */}
              {Array.from({ length: pDots }, (_, i) => {
                const xd = px0 + pCov + ((pDrawW - 2 * pCov) * i) / Math.max(1, pDots - 1);
                if (activeWall.curtains === 2) {
                  const yTopBar = py0 + pCov + 4;
                  const yBotBar = py0 + pDrawH - pCov - 4;
                  return (
                    <g key={`pdot-${i}`}>
                      {i % 2 === 1 && i < pDots - 1 && (
                        <line x1={xd} y1={yTopBar} x2={xd} y2={yBotBar} stroke="#2563eb" strokeWidth={1.1} strokeDasharray="3 2" />
                      )}
                      <circle cx={xd} cy={yTopBar} r={3.2} fill="#dc2626" />
                      <circle cx={xd} cy={yBotBar} r={3.2} fill="#dc2626" />
                    </g>
                  );
                }
                return <circle key={`pdot-${i}`} cx={xd} cy={py0 + pDrawH * 0.5} r={3.4} fill="#dc2626" />;
              })}

              {/* Dimensions */}
              <text x={px0 + pDrawW * 0.5} y={py0 + pDrawH + 22} textAnchor="middle" fontSize="10.5" fill="#0f172a" fontWeight="bold">
                Lw = {activeWall.Lw_m.toFixed(2)} m · tw = {activeWall.tw_mm} mm
              </text>
              <text x={px0 + pDrawW * 0.5} y={py0 + pDrawH + 38} textAnchor="middle" fontSize="9.5" fill="#475569">
                {activeWall.crossTieNote}
              </text>
            </svg>
          </div>

          {/* Code Notes & Remedy */}
          <div className="mt-2 rounded border border-slate-200 bg-slate-50 p-2 text-[11px] space-y-1">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                Design Notes — {activeWall.id}
                {activeWall.governingComboName ? ` (${activeWall.governingComboName})` : ''}
              </span>
              <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${statusBadgeCls(activeWall.status)}`}>
                {activeWall.status}
              </span>
            </div>
            <ul className="list-disc pl-4 space-y-0.5 text-[10.5px] text-slate-700">
              {activeWall.codeNotes.map((n, idx) => (
                <li key={idx}>{n}</li>
              ))}
            </ul>
            <p className={`pt-1 text-[10.5px] font-medium ${activeWall.status === 'Fail' ? 'text-rose-700' : 'text-slate-600'}`}>
              {activeWall.remedyNote}
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};

export default ShearWallDetailing;
