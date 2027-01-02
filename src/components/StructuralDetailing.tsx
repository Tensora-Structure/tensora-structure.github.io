import React, { useEffect, useState } from 'react';
import DxfWriter from 'dxf-writer';
import { BBSRecord, getIS456LdM } from '../lib/projectReportEngine';
import { FoundationReport } from '../lib/foundationEngine';
import {
  computeColumnPerimeterGrid,
  computeColumnTieLayout,
  getSectionProperties3D,
  resolveStirrupConfigurationIS,
  SLAB_EDGE_CONDITION_LABELS,
  type SlabDesignResult,
} from '../lib/designEngine';
import { AnalysisResults, Frame, Joint, Material, Section } from '../types';
import type { ShearWallDesignResult } from '../lib/shearWallDesignEngine';
import { ShearWallDetailing } from './ShearWallDetailing';
import type { SyncedFoundationOverride } from './FoundationWorkspace';

export interface DetailingBarPos {
  xMm: number;
  yMm: number;
  diaMm: number;
  layer?: number;
  face?: 'top' | 'bot' | 'left' | 'right' | 'circ';
}

export type DetailingInnerTie =
  | { kind: 'rect'; x1Mm: number; y1Mm: number; x2Mm: number; y2Mm: number }
  | { kind: 'diamond'; pointsMm: [number, number][] }
  | { kind: 'line'; x1Mm: number; y1Mm: number; x2Mm: number; y2Mm: number };

export interface DetailingBarLayout {
  kind: 'Beam' | 'Column';
  bMm: number;
  hMm: number;
  tieOffMm: number;
  bars: DetailingBarPos[];
  topBars: DetailingBarPos[];
  botBars: DetailingBarPos[];
  innerTies: DetailingInnerTie[];
  nB: number;
  nH: number;
  maxPerLayer: number;
  topLayers: number;
  botLayers: number;
}

/**
 * Pure single-source-of-truth cross-section bar & inner-tie layout helper shared by
 * both SVG rendering and DXF export. Origin (0,0) is top-left corner; B is horizontal
 * width (0..bMm) and H/D is vertical depth (0..hMm).
 */
export function getDetailingBarLayout(params: {
  kind: 'Beam' | 'Column';
  bMm: number;
  hMm: number;
  coverMm: number;
  tieDiaMm: number;
  mainBarDiaMm: number;
  topBarDiaMm?: number;
  botBarDiaMm?: number;
  topCount?: number;
  botCount?: number;
  totalCount?: number;
  isCircular?: boolean;
  stirrupLegs?: number;
}): DetailingBarLayout {
  const {
    kind,
    bMm,
    hMm,
    coverMm,
    tieDiaMm,
    mainBarDiaMm,
    topBarDiaMm,
    botBarDiaMm,
    topCount = 2,
    botCount = 2,
    totalCount = 4,
    isCircular = false,
    stirrupLegs = 2,
  } = params;

  const tieOffMm = coverMm + tieDiaMm / 2;
  const snapLegs = (n: number): 2 | 4 | 6 | 8 => (n >= 7 ? 8 : n >= 5 ? 6 : n >= 3 ? 4 : 2);

  if (kind === 'Column' && isCircular) {
    const dMm = hMm;
    const cx = dMm / 2;
    const cy = dMm / 2;
    const r = Math.max(15, dMm / 2 - coverMm - tieDiaMm - mainBarDiaMm / 2);
    const nCirc = Math.max(4, totalCount);
    const bars: DetailingBarPos[] = [];
    for (let i = 0; i < nCirc; i++) {
      const ang = (2 * Math.PI * i) / nCirc;
      bars.push({
        xMm: cx + r * Math.cos(ang),
        yMm: cy + r * Math.sin(ang),
        diaMm: mainBarDiaMm,
        face: 'circ',
      });
    }
    return {
      kind,
      bMm,
      hMm,
      tieOffMm,
      bars,
      topBars: [],
      botBars: [],
      innerTies: [],
      nB: 0,
      nH: 0,
      maxPerLayer: nCirc,
      topLayers: 1,
      botLayers: 1,
    };
  }

  if (kind === 'Column') {
    const { nB, nH } = computeColumnPerimeterGrid(totalCount, bMm, hMm);
    const mainOff = coverMm + tieDiaMm + mainBarDiaMm / 2;
    const xMin = Math.min(bMm / 2, mainOff);
    const xMax = Math.max(xMin, bMm - mainOff);
    const yMin = Math.min(hMm / 2, mainOff);
    const yMax = Math.max(yMin, hMm - mainOff);
    const xs = Array.from({ length: nB }, (_, i) => (nB === 1 ? bMm / 2 : xMin + (i * (xMax - xMin)) / (nB - 1)));
    const ys = Array.from({ length: nH }, (_, j) => (nH === 1 ? hMm / 2 : yMin + (j * (yMax - yMin)) / (nH - 1)));

    const bars: DetailingBarPos[] = [];
    for (let i = 0; i < nB; i++) {
      bars.push({ xMm: xs[i], yMm: yMin, diaMm: mainBarDiaMm, face: 'top' });
      bars.push({ xMm: xs[i], yMm: yMax, diaMm: mainBarDiaMm, face: 'bot' });
    }
    for (let j = 1; j < nH - 1; j++) {
      bars.push({ xMm: xMin, yMm: ys[j], diaMm: mainBarDiaMm, face: 'left' });
      bars.push({ xMm: xMax, yMm: ys[j], diaMm: mainBarDiaMm, face: 'right' });
    }

    const bCore = Math.max(30, xMax - xMin);
    const hCore = Math.max(30, yMax - yMin);
    const ortho = computeColumnTieLayout(snapLegs(stirrupLegs), nB, nH, bCore, hCore);
    const barPad = mainBarDiaMm / 2 + tieDiaMm / 2;
    const innerTies: DetailingInnerTie[] = ortho.innerTies.map((t) => {
      if (t.kind === 'diamond') {
        const xm = xs[t.bIndices[0]];
        const ym = ys[t.hIndices[0]];
        return {
          kind: 'diamond',
          pointsMm: [
            [xm, tieOffMm],
            [bMm - tieOffMm, ym],
            [xm, hMm - tieOffMm],
            [tieOffMm, ym],
          ],
        };
      }
      if (t.kind === 'crosstieB') {
        const xm = xs[t.bIndices[0]];
        return { kind: 'line', x1Mm: xm, y1Mm: tieOffMm, x2Mm: xm, y2Mm: hMm - tieOffMm };
      }
      if (t.kind === 'crosstieH') {
        const ym = ys[t.hIndices[0]];
        return { kind: 'line', x1Mm: tieOffMm, y1Mm: ym, x2Mm: bMm - tieOffMm, y2Mm: ym };
      }
      const [b1, b2] = t.bIndices;
      const [h1, h2] = t.hIndices;
      return {
        kind: 'rect',
        x1Mm: b1 === 0 ? tieOffMm : Math.max(tieOffMm, xs[b1] - barPad),
        x2Mm: b2 === nB - 1 ? bMm - tieOffMm : Math.min(bMm - tieOffMm, xs[b2] + barPad),
        y1Mm: h1 === 0 ? tieOffMm : Math.max(tieOffMm, ys[h1] - barPad),
        y2Mm: h2 === nH - 1 ? hMm - tieOffMm : Math.min(hMm - tieOffMm, ys[h2] + barPad),
      };
    });

    return {
      kind,
      bMm,
      hMm,
      tieOffMm,
      bars,
      topBars: [],
      botBars: [],
      innerTies,
      nB,
      nH,
      maxPerLayer: nB,
      topLayers: 1,
      botLayers: 1,
    };
  }

  // Beam multi-layer bar distribution (IS 456 Cl. 26.3.2 clear horizontal & vertical spacing = max(barDia, 25 mm))
  const tDia = topBarDiaMm ?? mainBarDiaMm;
  const bDia = botBarDiaMm ?? mainBarDiaMm;
  const maxDia = Math.max(tDia, bDia);
  const minClear = Math.max(maxDia, 25);
  const availW = Math.max(maxDia, bMm - 2 * coverMm - 2 * tieDiaMm);
  const maxPerLayer = Math.max(1, Math.floor((availW + minClear) / (maxDia + minClear)));

  const placeFace = (count: number, dia: number, isTop: boolean): { list: DetailingBarPos[]; layers: number } => {
    const nTotal = Math.max(1, Math.round(count));
    const layers = Math.max(1, Math.ceil(nTotal / maxPerLayer));
    const baseOff = coverMm + tieDiaMm + dia / 2;
    const xMin = Math.min(bMm / 2, baseOff);
    const xMax = Math.max(xMin, bMm - baseOff);
    const stdPitch = dia + Math.max(dia, 25);
    const maxAvailHalf = Math.max(dia, (hMm - 2 * baseOff) * 0.45);
    const pitch = layers > 1 ? Math.min(stdPitch, maxAvailHalf / (layers - 1)) : 0;

    const list: DetailingBarPos[] = [];
    let rem = nTotal;
    let layer0Xs: number[] = [];
    for (let li = 0; li < layers; li++) {
      const take = Math.min(maxPerLayer, rem);
      rem -= take;
      const yMm = isTop ? baseOff + li * pitch : hMm - baseOff - li * pitch;
      if (li === 0) {
        layer0Xs = take === 1
          ? [bMm / 2]
          : Array.from({ length: take }, (_, i) => xMin + (i * (xMax - xMin)) / (take - 1));
        layer0Xs.forEach((xMm) => list.push({ xMm, yMm, diaMm: dia, layer: li, face: isTop ? 'top' : 'bot' }));
      } else {
        // Align upper/inner layer bars over outer-layer column slots (outside-in for balanced cage)
        const picks: number[] = [];
        for (let i = 0; i < take; i++) {
          const slot = i % 2 === 0 ? Math.floor(i / 2) : layer0Xs.length - 1 - Math.floor(i / 2);
          picks.push(layer0Xs[Math.max(0, Math.min(layer0Xs.length - 1, slot))]);
        }
        picks.sort((a, b) => a - b).forEach((xMm) => list.push({ xMm, yMm, diaMm: dia, layer: li, face: isTop ? 'top' : 'bot' }));
      }
    }
    return { list, layers };
  };

  const topRes = placeFace(topCount, tDia, true);
  const botRes = placeFace(botCount, bDia, false);

  // Snap beam inner closed stirrups strictly to real outer-layer bar coordinates
  const topL0 = topRes.list.filter((b) => b.layer === 0).map((b) => b.xMm);
  const botL0 = botRes.list.filter((b) => b.layer === 0).map((b) => b.xMm);
  const refXs = botL0.length <= topL0.length ? botL0 : topL0;
  const nRef = refXs.length;
  const barPad = maxDia / 2 + tieDiaMm / 2;
  const innerTies: DetailingInnerTie[] = [];
  const snappedBeamLegs = snapLegs(stirrupLegs);

  const addBeamRect = (iL: number, iR: number) => {
    const lo = Math.max(0, Math.min(nRef - 1, iL));
    const hi = Math.max(0, Math.min(nRef - 1, iR));
    if (lo === hi) {
      innerTies.push({ kind: 'line', x1Mm: refXs[lo], y1Mm: tieOffMm, x2Mm: refXs[lo], y2Mm: hMm - tieOffMm });
      return;
    }
    innerTies.push({
      kind: 'rect',
      x1Mm: Math.max(tieOffMm, refXs[Math.min(lo, hi)] - barPad),
      x2Mm: Math.min(bMm - tieOffMm, refXs[Math.max(lo, hi)] + barPad),
      y1Mm: tieOffMm,
      y2Mm: hMm - tieOffMm,
    });
  };

  if (snappedBeamLegs === 4) {
    if (nRef >= 4) {
      addBeamRect(1, nRef - 2);
    } else if (nRef === 3) {
      // Closed inner loop enclosing center bar gives 2 inner legs -> 4L total
      innerTies.push({
        kind: 'rect',
        x1Mm: Math.max(tieOffMm + 4, refXs[1] - barPad),
        x2Mm: Math.min(bMm - tieOffMm - 4, refXs[1] + barPad),
        y1Mm: tieOffMm,
        y2Mm: hMm - tieOffMm,
      });
    } else {
      innerTies.push({
        kind: 'rect',
        x1Mm: bMm * 0.32,
        x2Mm: bMm * 0.68,
        y1Mm: tieOffMm,
        y2Mm: hMm - tieOffMm,
      });
    }
  } else if (snappedBeamLegs === 6 && nRef >= 5) {
    const i1 = Math.max(1, Math.round((nRef - 1) * 0.2));
    const i2 = Math.max(i1 + 1, Math.round((nRef - 1) * 0.5));
    const i3 = Math.max(i1 + 1, Math.min(nRef - 2, Math.round((nRef - 1) * 0.5)));
    const i4 = Math.min(nRef - 2, Math.max(i3 + 1, Math.round((nRef - 1) * 0.8)));
    if (nRef === 5) {
      addBeamRect(1, 2);
      addBeamRect(2, 3);
    } else {
      addBeamRect(i1, i2);
      addBeamRect(Math.min(i3, i4 - 1), i4);
    }
  } else if (snappedBeamLegs >= 8 && nRef >= 6) {
    const p = (f: number) => Math.max(1, Math.min(nRef - 2, Math.round((nRef - 1) * f)));
    addBeamRect(p(0.14), Math.max(p(0.14), p(0.40)));
    addBeamRect(p(0.37), Math.max(p(0.37), p(0.63)));
    addBeamRect(p(0.60), Math.max(p(0.60), p(0.86)));
  }

  return {
    kind,
    bMm,
    hMm,
    tieOffMm,
    bars: [...topRes.list, ...botRes.list],
    topBars: topRes.list,
    botBars: botRes.list,
    innerTies,
    nB: nRef,
    nH: 0,
    maxPerLayer,
    topLayers: topRes.layers,
    botLayers: botRes.layers,
  };
}

interface DetailingProps {
  joints: Joint[];
  beams: Frame[];
  columns: Frame[];
  steelMembers?: Frame[];
  sections: Section[];
  materials?: Material[];
  results?: AnalysisResults;
  bbsRows: BBSRecord[];
  fdnReport: FoundationReport;
  slabLx: number;
  slabLy: number;
  slabThickness: number;
  slabDesign?: SlabDesignResult;
  concreteGrade?: number;
  steelGrade?: number;
  ductileIS13920?: boolean;
  footingDepth?: number;
  footingRebarDia?: number;
  clearCoverBeam?: number;
  clearCoverColumn?: number;
  shearWallDesigns?: ShearWallDesignResult[];
  syncedFoundationOverride?: SyncedFoundationOverride | null;
  foundationOverrideSummary?: {
    label: string;
    dimensionsText: string;
    steelText: string;
    notes?: string;
  };
}

export const StructuralDetailing: React.FC<DetailingProps> = ({
  joints,
  beams,
  columns,
  steelMembers = [],
  sections,
  materials = [],
  results,
  bbsRows,
  fdnReport,
  slabLx,
  slabLy,
  slabThickness,
  slabDesign,
  concreteGrade,
  steelGrade = 500,
  ductileIS13920 = false,
  footingDepth = 350,
  footingRebarDia = 12,
  clearCoverBeam = 25,
  clearCoverColumn = 40,
  shearWallDesigns = [],
  syncedFoundationOverride = null,
  foundationOverrideSummary,
}) => {
  const activeFdnSummary = syncedFoundationOverride?.detailingSummary ?? foundationOverrideSummary;
  const effectiveFootingDepthMm =
    syncedFoundationOverride?.designMetrics?.depthMm ??
    syncedFoundationOverride?.modelSync?.depthMm ??
    (fdnReport.selectedType === 'Raft' ? fdnReport.raft.D_mm : footingDepth);
  const [selectedMemberType, setSelectedMemberType] = useState<'Column' | 'Beam' | 'ShearWall' | 'Steel' | 'Slab' | 'Foundation'>(
    columns.length === 0 && beams.length === 0 && steelMembers.length > 0 ? 'Steel' : 'Column'
  );
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');

  useEffect(() => {
    if (selectedMemberType === 'Column') {
      if (columns.length > 0 && (!selectedMemberId || !columns.find((c) => c.id === selectedMemberId))) {
        setSelectedMemberId(columns[0].id);
      } else if (columns.length === 0) {
        if (steelMembers.length > 0 && beams.length === 0) {
          setSelectedMemberType('Steel');
        } else {
          setSelectedMemberId('');
        }
      }
    } else if (selectedMemberType === 'Beam') {
      if (beams.length > 0 && (!selectedMemberId || !beams.find((b) => b.id === selectedMemberId))) {
        setSelectedMemberId(beams[0].id);
      } else if (beams.length === 0) {
        setSelectedMemberId('');
      }
    } else if (selectedMemberType === 'ShearWall') {
      if (shearWallDesigns.length > 0 && (!selectedMemberId || !shearWallDesigns.find((w) => w.id === selectedMemberId))) {
        setSelectedMemberId(shearWallDesigns[0].id);
      } else if (shearWallDesigns.length === 0) {
        setSelectedMemberType(columns.length > 0 ? 'Column' : beams.length > 0 ? 'Beam' : steelMembers.length > 0 ? 'Steel' : 'Foundation');
      }
    } else if (selectedMemberType === 'Steel') {
      if (steelMembers.length > 0 && (!selectedMemberId || !steelMembers.find((s) => s.id === selectedMemberId))) {
        setSelectedMemberId(steelMembers[0].id);
      } else if (steelMembers.length === 0) {
        setSelectedMemberId('');
      }
    }
  }, [selectedMemberType, columns, beams, steelMembers, shearWallDesigns, selectedMemberId]);

  const getLength = (member: Frame | undefined) => {
    if (!member) return 3;
    const nodeI = joints.find((j) => j.id === member.nodeI);
    const nodeJ = joints.find((j) => j.id === member.nodeJ);
    if (!nodeI || !nodeJ) return 3;
    return Math.hypot(nodeJ.x - nodeI.x, nodeJ.y - nodeI.y, (nodeJ.z || 0) - (nodeI.z || 0));
  };

  const getSection = (sectionId: string) => sections.find((s) => s.id === sectionId) || { width: 0.3, depth: 0.45 };

  const getConcreteGrade = () => concreteGrade || materials.find((m) => m.type === 'Concrete')?.f_yield_or_c || 25;

  const parseSpacingMm = (text: string | undefined, fallback: number) => {
    if (!text) return fallback;
    const m = text.match(/@\s*(\d+)/) || text.match(/(\d+)\s*mm/i) || text.match(/(\d+)/);
    return m ? Math.max(50, parseInt(m[1], 10)) : fallback;
  };

  const getColumnData = (colId: string) => {
    const col = columns.find((c) => c.id === colId);
    if (!col) return null;
    const sec = getSection(col.sectionId);
    const L = parseFloat((getLength(col) * 1000).toFixed(0));
    const D = parseFloat(((sec.depth || 0.3) * 1000).toFixed(0));
    const isCircular = (sec as Section).shape === 'Circular';
    const B = isCircular ? D : parseFloat(((sec.width || 0.3) * 1000).toFixed(0));
    const mainBar = bbsRows.find((r) => r.member.startsWith(`${col.id} (`) && r.member.includes('Column Main'));
    const confTie = bbsRows.find(
      (r) => r.member.startsWith(col.id + ' Column Ties') && r.member.toLowerCase().includes('confin')
    );
    const midTie = bbsRows.find(
      (r) => r.member.startsWith(col.id + ' Column Ties') && r.member.toLowerCase().includes('mid')
    );
    const regTie = bbsRows.find(
      (r) => r.member.startsWith(col.id + ' Column Ties') && !r.member.toLowerCase().includes('confin')
    );
    const midOrRegTie = midTie || regTie || confTie;
    const mainDia = mainBar ? mainBar.dia : 16;
    const mainCount = mainBar ? mainBar.barsPerMember : 4;
    const designRes = results?.frameForces[col.id]?.design;
    const tieDia = midOrRegTie ? midOrRegTie.dia : (designRes?.stirrupDia ?? 8);
    const tieSpacing = designRes?.stirrupSpacingMm ?? parseSpacingMm(midOrRegTie?.spacingOrCount, 150);
    const hasConfiningZone = Boolean(confTie || designRes?.confiningSpacingMm != null);
    const confTieSpacing = designRes?.confiningSpacingMm ?? (confTie
      ? parseSpacingMm(confTie.spacingOrCount, Math.min(100, Math.max(75, Math.round(tieSpacing / 2))))
      : null);
    const l0RefMm = Math.round(Math.min(L / 2, Math.max(D, B, L / 6, 450)));
    const l0Match = confTie?.member.match(/l0\s*=\s*(\d+)\s*mm/i);
    const l0Mm = designRes?.confiningZoneLengthMm ?? (l0Match ? Math.min(L / 2, parseInt(l0Match[1], 10)) : l0RefMm);

    const lapFormula = mainBar?.bendingFormula || '';
    const lapMultMatch = lapFormula.match(/\+\s*([\d.]+)\s*d/i);
    const fallbackLapMult = (getIS456LdM(mainDia, getConcreteGrade(), steelGrade, true) * 1000) / Math.max(1, mainDia);
    const lapMult = lapMultMatch ? parseFloat(lapMultMatch[1]) : Math.max(24, fallbackLapMult);
    const lapLenMm = Math.round(lapMult * mainDia);
    const lapSourceText = lapFormula || `IS 456 Cl. 26.2.1 / 26.2.5.1 (M${getConcreteGrade()} / Fe${steelGrade}: ${lapMult.toFixed(1)}d)`;

    const resolvedTie = resolveStirrupConfigurationIS({
      memberType: 'Column',
      bMm: B,
      hMm: D,
      clearCoverMm: clearCoverColumn,
      mainBarDiaMm: mainDia,
      tieDiaMm: tieDia,
      barsCount: mainCount,
      userMinLegs: designRes?.stirrupLegs ?? midOrRegTie?.stirrupLegs ?? 2,
      isCircular,
      isDuctile: hasConfiningZone || ductileIS13920,
    });
    const grid = isCircular ? { nB: 0, nH: 0 } : computeColumnPerimeterGrid(mainCount, B, D);

    return {
      id: col.id,
      L,
      B,
      D,
      cover: clearCoverColumn,
      mainDia,
      mainCount,
      tieDia,
      tieSpacing,
      hasConfiningZone,
      confTieSpacing,
      confiningAshReqMm2: designRes?.confiningAshReqMm2 ?? null,
      l0Mm,
      l0RefMm,
      lapMult,
      lapLenMm,
      lapFormula,
      lapSourceText,
      isDuctileLap: lapFormula.toLowerCase().includes('13920'),
      isCircular,
      stirrupLegs: designRes?.stirrupLegs ?? midOrRegTie?.stirrupLegs ?? resolvedTie.legs,
      stirrupConfig: designRes?.stirrupConfig ?? midOrRegTie?.stirrupConfig ?? resolvedTie.config,
      stirrupLayoutDesc: designRes?.stirrupLayoutDesc ?? midOrRegTie?.stirrupLayoutDesc ?? resolvedTie.layoutDesc,
      stirrupReason: designRes?.stirrupReason ?? midOrRegTie?.stirrupReason ?? resolvedTie.reason,
      stirrupUnsupportedLegMm: designRes?.stirrupUnsupportedLegMm ?? midOrRegTie?.stirrupUnsupportedLegMm ?? resolvedTie.unsupportedLegMm,
      stirrupUnsupportedLegBMm: designRes?.stirrupUnsupportedLegBMm ?? resolvedTie.unsupportedLegBMm ?? resolvedTie.unsupportedLegMm,
      stirrupUnsupportedLegHMm: designRes?.stirrupUnsupportedLegHMm ?? resolvedTie.unsupportedLegHMm ?? resolvedTie.unsupportedLegMm,
      stirrupTieLegsB: designRes?.stirrupTieLegsB ?? resolvedTie.tieLegsB ?? 2,
      stirrupTieLegsH: designRes?.stirrupTieLegsH ?? resolvedTie.tieLegsH ?? 2,
      perimeterBarsB: grid.nB,
      perimeterBarsH: grid.nH,
      tieCutLengthM: midOrRegTie?.cutLength ?? null,
    };
  };

  const getBeamData = (beamId: string) => {
    const beam = beams.find((b) => b.id === beamId);
    if (!beam) return null;
    const sec = getSection(beam.sectionId);
    const L = parseFloat((getLength(beam) * 1000).toFixed(0));
    const B = parseFloat(((sec.width || 0.23) * 1000).toFixed(0));
    const D = parseFloat(((sec.depth || 0.30) * 1000).toFixed(0));
    const topBar = bbsRows.find((r) => r.member.startsWith(`${beam.id} Top Anchor`));
    const botBar = bbsRows.find((r) => r.member.startsWith(`${beam.id} Bottom Main`));
    const confStirrup = bbsRows.find(
      (r) => r.member.startsWith(`${beam.id} Shear Stirrups`) && r.member.toLowerCase().includes('confin')
    );
    const midStirrup = bbsRows.find(
      (r) => r.member.startsWith(`${beam.id} Shear Stirrups`) && r.member.toLowerCase().includes('mid')
    );
    const regStirrup = bbsRows.find(
      (r) => r.member.startsWith(`${beam.id} Shear Stirrups`) && !r.member.toLowerCase().includes('confin')
    );
    const stirrup = midStirrup || regStirrup || confStirrup;
    const sideFace = bbsRows.find((r) => r.member.startsWith(beam.id + ' Side-Face'));

    const topDia = topBar ? topBar.dia : 12;
    const topCount = topBar ? topBar.barsPerMember : 2;
    const botDia = botBar ? botBar.dia : 16;
    const botCount = botBar ? botBar.barsPerMember : 3;
    const designRes = results?.frameForces[beam.id]?.design;
    const stirrupDia = stirrup ? stirrup.dia : (designRes?.stirrupDia ?? 8);
    const hasConfiningZone = Boolean(confStirrup || designRes?.confiningSpacingMm != null);
    const dEffMm = Math.max(50, D - clearCoverBeam - stirrupDia - Math.max(topDia, botDia) / 2);
    const rawStirrupSpacing = designRes?.stirrupSpacingMm ?? parseSpacingMm(stirrup?.spacingOrCount, 150);
    // IS 13920 Cl. 6.3.5.3: ductile beam mid-zone stirrup spacing shall not exceed d/2
    const stirrupSpacing = hasConfiningZone
      ? Math.min(rawStirrupSpacing, Math.max(50, Math.floor(dEffMm / 2)))
      : rawStirrupSpacing;
    const confStirrupSpacing = designRes?.confiningSpacingMm ?? (confStirrup
      ? parseSpacingMm(confStirrup.spacingOrCount, Math.min(100, Math.max(50, Math.round(stirrupSpacing / 2))))
      : null);
    const confZoneRefMm = Math.round(Math.min(L / 2, 2 * dEffMm));
    const confZoneMatch = confStirrup?.member.match(/2d\s*=\s*(\d+)\s*mm/i);
    const confZoneMm = designRes?.confiningZoneLengthMm ?? (confZoneMatch ? Math.min(L / 2, parseInt(confZoneMatch[1], 10)) : confZoneRefMm);

    const hasTorsionSideFace = D <= 750 && Boolean(designRes?.sideFaceSteelReqMm2 || (designRes?.torsionMomentKNm && D > 450));
    const hasSideFace = D > 750 || hasTorsionSideFace || Boolean(sideFace);
    const sideFaceClause = hasTorsionSideFace ? 'IS 456 Cl. 26.5.1.7(b)' : 'IS 456 Cl. 26.5.1.3';
    const sfDia = sideFace ? sideFace.dia : 12;
    const webClearMm = Math.max(300, D - 2 * clearCoverBeam - 2 * Math.max(topDia, botDia));
    const sfPerFaceMatch = sideFace?.spacingOrCount.match(/(\d+)\s*\/\s*face/i);
    const sfSpacingMatch = sideFace?.spacingOrCount.match(/@\s*(\d+)\s*mm/i);
    const astSfPerFace = (designRes?.sideFaceSteelReqMm2 ?? 0.001 * B * D) / 2;
    const sfBarArea = (Math.PI * sfDia * sfDia) / 4;
    const maxSfPitchMm = Math.min(300, Math.max(100, B));
    const fallbackBarsPerFace = Math.max(
      1,
      Math.ceil(astSfPerFace / sfBarArea),
      Math.max(1, Math.ceil(webClearMm / maxSfPitchMm) - 1)
    );
    const sfBarsPerFace = sfPerFaceMatch
      ? Math.max(1, parseInt(sfPerFaceMatch[1], 10))
      : sideFace
        ? Math.max(1, Math.round(sideFace.barsPerMember / 2))
        : fallbackBarsPerFace;
    const sfTotalCount = sideFace ? sideFace.barsPerMember : sfBarsPerFace * 2;
    const sfSpacingMm = sfSpacingMatch
      ? parseInt(sfSpacingMatch[1], 10)
      : Math.round(webClearMm / (sfBarsPerFace + 1));

    const topLdFormula = topBar?.bendingFormula || '';
    const botLdFormula = botBar?.bendingFormula || '';
    const ldMultMatch = (topLdFormula || botLdFormula).match(/\(([\d.]+)\s*d\s*-\s*2d\)/i);
    const ldMult = ldMultMatch
      ? parseFloat(ldMultMatch[1])
      : (getIS456LdM(Math.max(topDia, botDia), getConcreteGrade(), steelGrade, false) * 1000) / Math.max(1, Math.max(topDia, botDia));
    const ldAnchorMm = Math.round(Math.max(0, (ldMult - 2) * Math.max(topDia, botDia)));

    const resolvedStirrup = resolveStirrupConfigurationIS({
      memberType: 'Beam',
      bMm: B,
      hMm: D,
      clearCoverMm: clearCoverBeam,
      mainBarDiaMm: Math.max(topDia, botDia),
      tieDiaMm: stirrupDia,
      barsCount: Math.min(topCount, botCount),
      userMinLegs: designRes?.stirrupLegs ?? stirrup?.stirrupLegs ?? 2,
      isDuctile: hasConfiningZone || ductileIS13920,
      hasSignificantTorsion: Boolean(designRes?.torsionMomentKNm),
    });

    return {
      id: beam.id,
      L,
      B,
      D,
      cover: clearCoverBeam,
      topDia,
      topCount,
      botDia,
      botCount,
      stirrupDia,
      stirrupSpacing,
      hasConfiningZone,
      confStirrupSpacing,
      confZoneMm,
      dEffMm: Math.round(dEffMm),
      hasSideFace,
      hasTorsionSideFace,
      sideFaceClause,
      sfDia,
      sfBarsPerFace,
      sfTotalCount,
      sfSpacingMm,
      ldMult,
      ldAnchorMm,
      topLdFormula,
      botLdFormula,
      stirrupLegs: designRes?.stirrupLegs ?? stirrup?.stirrupLegs ?? resolvedStirrup.legs,
      stirrupConfig: designRes?.stirrupConfig ?? stirrup?.stirrupConfig ?? resolvedStirrup.config,
      stirrupLayoutDesc: designRes?.stirrupLayoutDesc ?? stirrup?.stirrupLayoutDesc ?? resolvedStirrup.layoutDesc,
      stirrupReason: designRes?.stirrupReason ?? stirrup?.stirrupReason ?? resolvedStirrup.reason,
      stirrupUnsupportedLegMm: designRes?.stirrupUnsupportedLegMm ?? stirrup?.stirrupUnsupportedLegMm ?? resolvedStirrup.unsupportedLegMm,
      stirrupCutLengthM: stirrup?.cutLength ?? null,
    };
  };

  const getSteelData = (frameId: string) => {
    const member = steelMembers.find((m) => m.id === frameId);
    if (!member) return null;
    const sec = sections.find((s) => s.id === member.sectionId);
    if (!sec) return null;
    const mat = materials.find((m) => m.id === sec.materialId);
    const props = getSectionProperties3D(sec);
    const L = getLength(member);
    const ff = results?.isAnalyzed ? results.frameForces[member.id] : undefined;
    const design = ff?.design;
    const fy = mat?.f_yield_or_c || 250;
    const fu = mat?.fu || 410;

    // IS 800 Cl. 7.4.3 Base Plate / End Plate fabrication dimensions
    const hMm = Math.round(props.h * 1000);
    const bMm = Math.round(props.b * 1000);
    const twMm = Number((props.tw * 1000).toFixed(1));
    const tfMm = Number((props.tf * 1000).toFixed(1));
    const maxAxialComp = Math.abs(Math.min(0, ff?.minAxial ?? -(ff?.maxAxial || 100)));
    const bpLengthMm = Math.ceil((hMm + 160) / 10) * 10;
    const bpWidthMm = Math.ceil((bMm + 140) / 10) * 10;
    const pedBearingMPa = 0.45 * 25; // M25 pedestal 0.45*fck
    const wBear = Math.min(pedBearingMPa, (maxAxialComp * 1000) / Math.max(1, bpLengthMm * bpWidthMm));
    const aCant = Math.max(50, (bpLengthMm - 0.95 * hMm) / 2);
    const bCant = Math.max(50, (bpWidthMm - 0.80 * bMm) / 2);
    const tBpRaw = Math.sqrt(Math.max(100, (2.5 * wBear * (aCant * aCant - 0.3 * bCant * bCant) * 1.1) / fy));
    const bpThickMm = Math.max(16, Math.ceil((tfMm + 4) / 2) * 2, Math.ceil(tBpRaw / 2) * 2);

    // End plate bolt sizing (M20 / M24 Grade 8.8)
    const maxV = ff?.maxShear ?? 50;
    const maxM = ff?.maxMoment ?? 25;
    const boltDia = maxV > 180 || maxM > 120 ? 24 : 20;
    const endPlateThickMm = Math.max(12, Math.ceil((tfMm + 4) / 2) * 2);
    const boltRows = hMm >= 350 ? 4 : hMm >= 220 ? 3 : 2;
    const weldSizeMm = Math.max(5, Math.min(10, Math.ceil(twMm * 0.8)));

    const steelDensityKgM3 = mat && mat.unitWeight > 10 ? (mat.unitWeight / 78.5) * 7850 : 7850;
    return {
      id: member.id,
      type: member.type,
      L_m: L,
      section: sec,
      props,
      fy,
      fu,
      hMm,
      bMm,
      twMm,
      tfMm,
      unitWeightKgM: Number((props.A * steelDensityKgM3).toFixed(1)),
      paintAreaM2: Number((props.perimeter * L).toFixed(2)),
      steelWeightKg: Number((props.A * L * steelDensityKgM3).toFixed(1)),
      bpLengthMm,
      bpWidthMm,
      bpThickMm,
      boltDia,
      boltRows,
      endPlateThickMm,
      weldSizeMm,
      design,
      ff,
    };
  };

  const fdnCritical = fdnReport.isolated.criticalDesign;
  const footingLenM = fdnReport.selectedType === 'Strip'
    ? (fdnReport.strip.designs[0]?.length || 3.0)
    : fdnReport.selectedType === 'Raft'
      ? fdnReport.raft.length
      : fdnCritical.sideRounded;
  const footingWidM = fdnReport.selectedType === 'Strip'
    ? (fdnReport.strip.designs[0]?.widthProvided || 1.5)
    : fdnReport.selectedType === 'Raft'
      ? fdnReport.raft.width
      : fdnCritical.sideRounded;
  const footingDepthM = effectiveFootingDepthMm / 1000;
  const footingSpacingMm = fdnReport.selectedType === 'Strip'
    ? (fdnReport.strip.designs[0]?.spacingTransverse || 150)
    : fdnReport.selectedType === 'Raft'
      ? fdnReport.raft.spacingDir1
      : fdnCritical.spacingRounded;

  // Supported column geometry & starter dowel details synchronized with model & BBS
  const refFdnJointId = fdnReport.selectedType === 'Strip'
    ? fdnReport.strip.designs[0]?.joints[0]
    : fdnCritical.jointId;
  const supportedCol = columns.find((c) => c.nodeI === refFdnJointId || c.nodeJ === refFdnJointId) || columns[0];
  const supportedColSec = supportedCol ? sections.find((s) => s.id === supportedCol.sectionId) : undefined;
  const supportedColData = supportedCol ? getColumnData(supportedCol.id) : null;
  const fdnColWidM = supportedColSec
    ? Math.max(0.15, supportedColSec.width || fdnCritical.colSizeM || 0.3)
    : Math.max(0.15, fdnCritical.colSizeM || 0.3);
  const fdnColDepM = supportedColSec
    ? Math.max(0.15, supportedColSec.depth || fdnCritical.colSizeM || 0.3)
    : Math.max(0.15, fdnCritical.colSizeM || 0.3);
  const fdnStarterDia = supportedColData?.mainDia || 16;
  const fdnStarterCount = supportedColData?.mainCount || 4;
  const fdnStarterLdMult = supportedColData
    ? supportedColData.lapMult
    : (getIS456LdM(fdnStarterDia, getConcreteGrade(), steelGrade, true) * 1000) / Math.max(1, fdnStarterDia);
  const fdnStarterLdMm = Math.round(fdnStarterLdMult * fdnStarterDia);
  const fdnCoverMm = 50; // IS 456:2000 Cl. 26.4.2.2
  const fdnDepthMm = Math.round(footingDepthM * 1000);
  const fdnIsSlopedPad = fdnReport.selectedType === 'Isolated';
  const fdnEdgeMm = fdnIsSlopedPad && fdnDepthMm >= 300 ? Math.max(150, Math.round(fdnDepthMm * 0.45)) : fdnDepthMm;
  const fdnMinEdgeReqMm = fdnReport.selectedType === 'Pile' ? 300 : 150;
  const fdnEdgeCheckPass = fdnEdgeMm >= fdnMinEdgeReqMm; // IS 456 Cl. 34.1.2 (150 mm soil / 300 mm on piles)
  const fdnBarsAlongL = Math.max(2, Math.ceil(Math.max(0, footingWidM * 1000 - 2 * fdnCoverMm) / Math.max(50, footingSpacingMm)) + 1);
  const fdnBarsAlongB = Math.max(2, Math.ceil(Math.max(0, footingLenM * 1000 - 2 * fdnCoverMm) / Math.max(50, footingSpacingMm)) + 1);
  const fdnIsRect = Math.abs(footingLenM - footingWidM) > 0.01;
  const fdnLongM = Math.max(footingLenM, footingWidM);
  const fdnShortM = Math.min(footingLenM, footingWidM);
  const fdnBeta = fdnLongM / Math.max(0.01, fdnShortM);
  const fdnCentralBandFrac = 2 / (fdnBeta + 1); // IS 456:2000 Cl. 34.3.1

  const exportDxf = () => {
    const dxf = new DxfWriter();
    dxf.setUnits('Meters');

    dxf.addLayer('CONCRETE', 7, 'CONTINUOUS');
    dxf.addLayer('REBAR_MAIN', 1, 'CONTINUOUS');
    dxf.addLayer('REBAR_SHEAR', 3, 'CONTINUOUS');
    dxf.addLayer('TEXT', 2, 'CONTINUOUS');
    dxf.addLayer('DIMS', 8, 'CONTINUOUS');

    let yOffset = 0;

    const sanitizeDxfText = (s: string) =>
      s
        .replace(/[\r\n\t]+/g, ' ')
        .replace(/Ø/g, '%%c')
        .replace(/°/g, '%%d')
        .replace(/≤/g, '<=')
        .replace(/≥/g, '>=')
        .replace(/×/g, 'x')
        .replace(/₀/g, '0')
        .replace(/·/g, '-')
        .replace(/—/g, '-')
        .replace(/–/g, '-')
        .replace(/[^\x20-\x7E%]/g, '');

    const drawLabel = (
      x: number,
      y: number,
      text: string,
      height = 0.15,
      align: 'left' | 'center' | 'right' = 'left'
    ) => {
      dxf.setActiveLayer('TEXT');
      dxf.drawText(x, y, height, 0, sanitizeDxfText(text), align, 'baseline');
    };

    const drawDim = (x1: number, y1: number, x2: number, y2: number, text: string, offset: number) => {
      dxf.setActiveLayer('DIMS');
      if (Math.abs(x1 - x2) < 0.01) {
        dxf.drawLine(x1, y1, x1 + offset, y1);
        dxf.drawLine(x2, y2, x2 + offset, y2);
        dxf.drawLine(x1 + offset * 0.8, y1, x2 + offset * 0.8, y2);
        drawLabel(x1 + offset * 0.8 + 0.05, (y1 + y2) / 2, text, 0.1, 'left');
      } else {
        dxf.drawLine(x1, y1, x1, y1 + offset);
        dxf.drawLine(x2, y2, x2, y2 + offset);
        dxf.drawLine(x1, y1 + offset * 0.8, x2, y2 + offset * 0.8);
        drawLabel((x1 + x2) / 2, y1 + offset * 0.8 + 0.05, text, 0.1, 'center');
      }
    };

    // COLUMNS
    columns.forEach((col) => {
      const data = getColumnData(col.id);
      if (!data) return;
      const H = Math.max(0.5, data.L / 1000);
      const B = Math.max(0.15, data.B / 1000);
      const D = Math.max(0.15, data.D / 1000);
      const cov = data.cover / 1000;

      drawLabel(0, yOffset, `COLUMN ${data.id} DETAILING (IS 13920 & SP34)`, 0.3);
      yOffset -= 1.0;

      const tieDia = data.tieDia / 1000;
      const mainDia = data.mainDia / 1000;
      const tieOff = cov + tieDia / 2;
      const mainOff = cov + tieDia + mainDia / 2;

      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(0, yOffset - H, D, yOffset);
      dxf.drawLine(-0.5, yOffset, D + 0.5, yOffset);
      dxf.drawLine(-0.5, yOffset - H, D + 0.5, yOffset - H);
      drawLabel(-0.4, yOffset + 0.1, 'FLOOR LEVEL', 0.1);
      drawLabel(-0.4, yOffset - H + 0.1, 'FLOOR LEVEL', 0.1);

      dxf.setActiveLayer('REBAR_MAIN');
      dxf.drawLine(cov, yOffset - H + cov, cov, yOffset + 0.6);
      dxf.drawLine(cov, yOffset - H + cov, cov + 0.2, yOffset - H + cov);
      dxf.drawLine(D - cov, yOffset - H + cov, D - cov, yOffset + 0.6);
      dxf.drawLine(D - cov, yOffset - H + cov, D - cov - 0.2, yOffset - H + cov);

      dxf.drawLine(cov + 0.02, yOffset, cov + 0.02, yOffset + 0.6);
      dxf.drawLine(D - cov - 0.02, yOffset, D - cov - 0.02, yOffset + 0.6);

      dxf.setActiveLayer('REBAR_SHEAR');
      let currY = yOffset - H + 0.1;
      const sp = Math.max(0.05, data.tieSpacing / 1000);
      const confSp = data.hasConfiningZone && data.confTieSpacing ? Math.max(0.05, data.confTieSpacing / 1000) : sp;
      const L0 = data.l0Mm / 1000;
      while (currY <= yOffset - 0.05) {
        const currentSp = (data.hasConfiningZone && (currY < yOffset - H + L0 || currY > yOffset - L0)) ? confSp : sp;
        dxf.drawLine(cov, currY, D - cov, currY);
        currY += currentSp;
      }

      dxf.setActiveLayer('TEXT');
      const colLegLabel = data.stirrupConfig === 'circular' ? 'CIRCULAR HOOP' : `${data.stirrupLegs}L`;
      drawLabel(D + 0.5, yOffset - H / 2, `${data.mainCount} - Ø${data.mainDia} MAIN BARS (LAP = ${data.lapLenMm}mm, ${data.lapMult.toFixed(1)}d, IS 456 Cl. 26.2.1)`, 0.15);
      drawLabel(D + 0.5, yOffset - H / 2 - 0.2, `${colLegLabel}-T${data.tieDia} TIES @ ${data.tieSpacing} c/c (${data.stirrupLayoutDesc})`, 0.15);
      if (data.hasConfiningZone && data.confTieSpacing) {
        drawLabel(D + 0.5, yOffset - H / 2 - 0.4, `${colLegLabel}-T${data.tieDia} TIES @ ${data.confTieSpacing} c/c (Ends L0=${data.l0Mm}mm, IS 13920)`, 0.15);
      }
      drawDim(0, yOffset - H, 0, yOffset, `L = ${data.L} mm`, -0.5);
      drawDim(0, yOffset, D, yOffset, `D = ${data.D} mm`, 0.5);

      const colLayout = getDetailingBarLayout({
        kind: 'Column',
        bMm: data.B,
        hMm: data.D,
        coverMm: data.cover,
        tieDiaMm: data.tieDia,
        mainBarDiaMm: data.mainDia,
        totalCount: data.mainCount,
        isCircular: data.isCircular,
        stirrupLegs: data.stirrupLegs,
      });

      const xX = D + 4;
      dxf.setActiveLayer('CONCRETE');
      if (data.isCircular) {
        dxf.drawCircle(xX + D / 2, yOffset - D / 2, D / 2);
      } else {
        // Consistent orientation with SVG: B horizontally, D vertically
        dxf.drawRect(xX, yOffset - D, xX + B, yOffset);
      }

      dxf.setActiveLayer('REBAR_SHEAR');
      if (data.isCircular) {
        dxf.drawCircle(xX + D / 2, yOffset - D / 2, Math.max(0.05, D / 2 - tieOff));
      } else {
        dxf.drawLine(xX + tieOff, yOffset - tieOff, xX + B - tieOff, yOffset - tieOff);
        dxf.drawLine(xX + B - tieOff, yOffset - tieOff, xX + B - tieOff, yOffset - D + tieOff);
        dxf.drawLine(xX + B - tieOff, yOffset - D + tieOff, xX + tieOff, yOffset - D + tieOff);
        dxf.drawLine(xX + tieOff, yOffset - D + tieOff, xX + tieOff, yOffset - tieOff);
        dxf.drawLine(xX + tieOff, yOffset - tieOff, xX + tieOff + 0.05, yOffset - tieOff - 0.05);
        dxf.drawLine(xX + tieOff, yOffset - tieOff, xX + tieOff + 0.05, yOffset - tieOff - 0.02);
        colLayout.innerTies.forEach((t) => {
          if (t.kind === 'rect') {
            dxf.drawRect(xX + t.x1Mm / 1000, yOffset - t.y2Mm / 1000, xX + t.x2Mm / 1000, yOffset - t.y1Mm / 1000);
          } else if (t.kind === 'line') {
            dxf.drawLine(xX + t.x1Mm / 1000, yOffset - t.y1Mm / 1000, xX + t.x2Mm / 1000, yOffset - t.y2Mm / 1000);
          } else if (t.kind === 'diamond') {
            const pts = t.pointsMm;
            for (let i = 0; i < pts.length; i++) {
              const p1 = pts[i];
              const p2 = pts[(i + 1) % pts.length];
              dxf.drawLine(xX + p1[0] / 1000, yOffset - p1[1] / 1000, xX + p2[0] / 1000, yOffset - p2[1] / 1000);
            }
          }
        });
      }

      dxf.setActiveLayer('REBAR_MAIN');
      colLayout.bars.forEach((bar) => {
        dxf.drawCircle(xX + bar.xMm / 1000, yOffset - bar.yMm / 1000, bar.diaMm / 2000);
      });
      void mainOff;

      dxf.setActiveLayer('TEXT');
      const secW_m = data.isCircular ? D : B;
      const secH_m = D;
      drawLabel(xX + secW_m / 2, yOffset - secH_m - 0.4, `CROSS SECTION (${data.isCircular ? `DIA ${data.D}` : `${data.B} x ${data.D}`})`, 0.15, 'center');
      drawLabel(xX + secW_m / 2, yOffset - secH_m - 0.6, `Cover = ${data.cover} mm | Legs B:${data.stirrupTieLegsB} H:${data.stirrupTieLegsH}`, 0.12, 'center');
      drawDim(xX, yOffset - secH_m, xX + secW_m, yOffset - secH_m, `${data.isCircular ? data.D : data.B}`, -0.4);
      drawDim(xX + secW_m, yOffset - secH_m, xX + secW_m, yOffset, `${data.D}`, 0.4);

      yOffset -= H + 2;
    });

    // BEAMS
    beams.forEach((beam) => {
      const data = getBeamData(beam.id);
      if (!data) return;
      const L = Math.max(0.5, data.L / 1000);
      const B = Math.max(0.15, data.B / 1000);
      const D = Math.max(0.15, data.D / 1000);
      const cov = data.cover / 1000;

      drawLabel(0, yOffset, `BEAM ${data.id} DETAILING (IS 13920 & SP34)`, 0.3);
      yOffset -= 1.0;

      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(0, yOffset - D, L, yOffset);
      dxf.drawLine(0, yOffset, 0, yOffset + 0.5);
      dxf.drawLine(L, yOffset, L, yOffset + 0.5);
      dxf.drawLine(0, yOffset - D, 0, yOffset - D - 0.5);
      dxf.drawLine(L, yOffset - D, L, yOffset - D - 0.5);

      dxf.setActiveLayer('REBAR_MAIN');
      const stirrupDia = data.stirrupDia / 1000;
      const topDia = data.topDia / 1000;
      const botDia = data.botDia / 1000;
      const tieOff = cov + stirrupDia / 2;
      const topOff = cov + stirrupDia + topDia / 2;
      const botOff = cov + stirrupDia + botDia / 2;

      dxf.drawLine(topOff, yOffset - topOff, L - topOff, yOffset - topOff);
      dxf.drawLine(topOff, yOffset - topOff - 0.03, 0.3 * L, yOffset - topOff - 0.03);
      dxf.drawLine(L - 0.3 * L, yOffset - topOff - 0.03, L - topOff, yOffset - topOff - 0.03);
      dxf.drawLine(0.3 * L, yOffset - topOff - 0.03, 0.3 * L, yOffset - topOff + 0.05);
      dxf.drawLine(L - 0.3 * L, yOffset - topOff - 0.03, L - 0.3 * L, yOffset - topOff + 0.05);

      dxf.drawLine(botOff, yOffset - D + botOff, L - botOff, yOffset - D + botOff);
      dxf.drawLine(0.15 * L, yOffset - D + botOff + 0.03, 0.85 * L, yOffset - D + botOff + 0.03);
      dxf.drawLine(0.15 * L, yOffset - D + botOff + 0.03, 0.15 * L, yOffset - D + botOff - 0.05);
      dxf.drawLine(0.85 * L, yOffset - D + botOff + 0.03, 0.85 * L, yOffset - D + botOff - 0.05);

      dxf.setActiveLayer('REBAR_SHEAR');
      let currX = tieOff + 0.05;
      const sp = Math.max(0.05, data.stirrupSpacing / 1000);
      const confSp = data.hasConfiningZone && data.confStirrupSpacing ? Math.max(0.05, data.confStirrupSpacing / 1000) : sp;
      const confineZone = data.confZoneMm / 1000;
      while (currX < L - tieOff) {
        const currentSp = (data.hasConfiningZone && (currX < confineZone || currX > L - confineZone)) ? confSp : sp;
        dxf.drawLine(currX, yOffset - D + cov, currX, yOffset - cov);
        currX += currentSp;
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(L / 2, yOffset + 0.3, `${data.topCount} - Ø${data.topDia} TOP CONTINUOUS + EXTRA @ SUPPORTS (Ld - 2d 90 deg bend)`, 0.12, 'center');
      drawLabel(L / 2, yOffset - D - 0.4, `${data.botCount} - Ø${data.botDia} BOTTOM CONTINUOUS + EXTRA @ MID (Ld - 2d 90 deg bend)`, 0.12, 'center');
      drawLabel(
        L / 2,
        yOffset - D / 2,
        data.hasConfiningZone && data.confStirrupSpacing
          ? `${data.stirrupLegs}L-T${data.stirrupDia} STIRRUPS @ ${data.stirrupSpacing} c/c (Mid) & ${data.confStirrupSpacing} c/c (2d=${data.confZoneMm}mm, 135 deg hooks)`
          : `${data.stirrupLegs}L-T${data.stirrupDia} STIRRUPS @ ${data.stirrupSpacing} c/c (135 deg hooks)`,
        0.12,
        'center'
      );
      if (data.hasSideFace) {
        drawLabel(L / 2, yOffset - D / 2 - 0.18, `SIDE-FACE: ${data.sfTotalCount}-T${data.sfDia} (${data.sfBarsPerFace}/face @ ${data.sfSpacingMm} c/c, ${data.sideFaceClause})`, 0.11, 'center');
      }

      drawDim(0, yOffset, L, yOffset, `Span L = ${data.L} mm`, 0.8);
      drawDim(0, yOffset - D, 0, yOffset, `${data.D}`, -0.5);
      drawDim(0, yOffset + 0.4, 0.3 * L, yOffset + 0.4, '0.3L', 0.2);
      drawDim(L - 0.3 * L, yOffset + 0.4, L, yOffset + 0.4, '0.3L', 0.2);

      const beamLayout = getDetailingBarLayout({
        kind: 'Beam',
        bMm: data.B,
        hMm: data.D,
        coverMm: data.cover,
        tieDiaMm: data.stirrupDia,
        mainBarDiaMm: Math.max(data.topDia, data.botDia),
        topBarDiaMm: data.topDia,
        botBarDiaMm: data.botDia,
        topCount: data.topCount,
        botCount: data.botCount,
        stirrupLegs: data.stirrupLegs,
      });

      const drawBeamDxfStirrup = (secX: number) => {
        dxf.drawLine(secX + tieOff, yOffset - tieOff, secX + B - tieOff, yOffset - tieOff);
        dxf.drawLine(secX + B - tieOff, yOffset - tieOff, secX + B - tieOff, yOffset - D + tieOff);
        dxf.drawLine(secX + B - tieOff, yOffset - D + tieOff, secX + tieOff, yOffset - D + tieOff);
        dxf.drawLine(secX + tieOff, yOffset - D + tieOff, secX + tieOff, yOffset - tieOff);
        dxf.drawLine(secX + tieOff, yOffset - tieOff, secX + tieOff + 0.05, yOffset - tieOff - 0.05);
        dxf.drawLine(secX + tieOff, yOffset - tieOff, secX + tieOff + 0.05, yOffset - tieOff - 0.02);
        beamLayout.innerTies.forEach((t) => {
          if (t.kind === 'rect') {
            dxf.drawRect(secX + t.x1Mm / 1000, yOffset - t.y2Mm / 1000, secX + t.x2Mm / 1000, yOffset - t.y1Mm / 1000);
          } else if (t.kind === 'line') {
            dxf.drawLine(secX + t.x1Mm / 1000, yOffset - t.y1Mm / 1000, secX + t.x2Mm / 1000, yOffset - t.y2Mm / 1000);
          }
        });
      };

      const drawBeamDxfBars = (secX: number) => {
        dxf.setActiveLayer('REBAR_MAIN');
        beamLayout.bars.forEach((bar) => {
          dxf.drawCircle(secX + bar.xMm / 1000, yOffset - bar.yMm / 1000, bar.diaMm / 2000);
        });
        if (data.hasSideFace) {
          dxf.setActiveLayer('REBAR_SHEAR');
          for (let i = 0; i < data.sfBarsPerFace; i++) {
            const sy = yOffset - topOff - ((i + 1) * (D - topOff - botOff)) / (data.sfBarsPerFace + 1);
            dxf.drawCircle(secX + topOff, sy, data.sfDia / 2000);
            dxf.drawCircle(secX + B - topOff, sy, data.sfDia / 2000);
          }
        }
      };

      const xX1 = L + 2;
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(xX1, yOffset - D, xX1 + B, yOffset);
      dxf.setActiveLayer('REBAR_SHEAR');
      drawBeamDxfStirrup(xX1);
      drawBeamDxfBars(xX1);

      dxf.setActiveLayer('TEXT');
      drawLabel(xX1 + B / 2, yOffset - D - 0.4, `SEC @ SUPPORT (${data.topCount}T/${data.botCount}B, ${data.stirrupLegs}L-T${data.stirrupDia})`, 0.12, 'center');

      const xX2 = L + 2 + B + 1.5;
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(xX2, yOffset - D, xX2 + B, yOffset);
      dxf.setActiveLayer('REBAR_SHEAR');
      drawBeamDxfStirrup(xX2);
      drawBeamDxfBars(xX2);

      dxf.setActiveLayer('TEXT');
      drawLabel(xX2 + B / 2, yOffset - D - 0.4, `SEC @ MID-SPAN (${data.topCount}T/${data.botCount}B)`, 0.12, 'center');
      drawLabel((xX1 + xX2 + B) / 2, yOffset - D - 0.7, `(${data.B} x ${data.D})`, 0.12, 'center');
      drawDim(xX1, yOffset - D, xX1 + B, yOffset - D, `${data.B}`, -0.2);

      yOffset -= D + 2.5;
    });

    // SLABS
    drawLabel(0, yOffset, 'TYPICAL SLAB PANEL DETAILING (IS 456 & SP34)', 0.3);
    yOffset -= 1.0;

    const slabD = Math.max(0.08, slabThickness / 1000);
    const drawSlabSection = (span: number, label: string) => {
      const sSpan = Math.max(0.5, span);
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(0, yOffset - slabD, sSpan, yOffset);
      dxf.drawLine(0, yOffset - slabD, -0.2, yOffset - slabD - 0.2);
      dxf.drawLine(sSpan, yOffset - slabD, sSpan + 0.2, yOffset - slabD - 0.2);
      dxf.drawLine(0, yOffset, -0.2, yOffset + 0.2);
      dxf.drawLine(sSpan, yOffset, sSpan + 0.2, yOffset + 0.2);

      dxf.setActiveLayer('REBAR_MAIN');
      const sCov = Math.max(0.015, (slabDesign ? slabDesign.clearCoverMm : 20) / 1000);
      dxf.drawLine(0.05, yOffset - slabD + sCov, sSpan - 0.05, yOffset - slabD + sCov);
      dxf.drawLine(0.05, yOffset - sCov, 0.2 * sSpan, yOffset - sCov);
      dxf.drawLine(0.2 * sSpan, yOffset - sCov, 0.25 * sSpan, yOffset - slabD + sCov + 0.01);
      dxf.drawLine(0.25 * sSpan, yOffset - slabD + sCov + 0.01, 0.75 * sSpan, yOffset - slabD + sCov + 0.01);
      dxf.drawLine(0.75 * sSpan, yOffset - slabD + sCov + 0.01, 0.8 * sSpan, yOffset - sCov);
      dxf.drawLine(0.8 * sSpan, yOffset - sCov, sSpan - 0.05, yOffset - sCov);
      dxf.drawLine(0.05, yOffset - sCov - 0.01, 0.25 * sSpan, yOffset - sCov - 0.01);
      dxf.drawLine(sSpan - 0.25 * sSpan, yOffset - sCov - 0.01, sSpan - 0.05, yOffset - sCov - 0.01);

      dxf.setActiveLayer('REBAR_SHEAR');
      let currSlabX = 0.1;
      while (currSlabX < sSpan - 0.1) {
        dxf.drawCircle(currSlabX, yOffset - slabD + sCov + 0.02, 0.005);
        if (currSlabX < 0.25 * sSpan || currSlabX > 0.75 * sSpan) {
          dxf.drawCircle(currSlabX, yOffset - sCov - 0.02, 0.005);
        }
        currSlabX += 0.2;
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(sSpan / 2, yOffset + 0.3, label, 0.15, 'center');
      drawDim(0, yOffset - slabD, sSpan, yOffset - slabD, `Span = ${(sSpan * 1000).toFixed(0)} mm`, -0.5);
      drawDim(sSpan, yOffset - slabD, sSpan, yOffset, `${slabThickness}`, 0.4);
      drawDim(0, yOffset + 0.4, 0.25 * sSpan, yOffset + 0.4, 'L/4', 0.2);
      drawDim(sSpan - 0.25 * sSpan, yOffset + 0.4, sSpan, yOffset + 0.4, 'L/4', 0.2);

      yOffset -= slabD + 2.5;
    };

    const shortS = Math.min(slabLx, slabLy);
    const longS = Math.max(slabLx, slabLy);
    drawSlabSection(shortS, 'SECTION ALONG SHORT SPAN (Lx) - MAIN BARS (STRAIGHT & CRANKED)');
    drawSlabSection(longS, `SECTION ALONG LONG SPAN (Ly) - ${longS / Math.max(0.5, shortS) <= 2 ? 'TWO-WAY (MAIN BARS)' : 'ONE-WAY (DISTRIBUTION BARS)'}`);

    // FOUNDATIONS (synchronized with fdnReport & foundationOverrideSummary)
    const activeFdnType = fdnReport.selectedType;
    drawLabel(0, yOffset, `TYPICAL ${activeFdnType.toUpperCase()} FOUNDATION DETAILING (SP34)`, 0.3);
    yOffset -= 1.0;

    const fW = Math.max(1.0, footingWidM);
    const fL = Math.max(1.0, footingLenM);
    const fD = Math.max(0.25, footingDepthM);
    const fCov = 0.05;
    const fSp = Math.max(0.075, footingSpacingMm / 1000);
    const colHalf = Math.min(fW * 0.25, Math.max(0.075, fdnColWidM / 2));
    const colHalfL = Math.min(fL * 0.25, Math.max(0.075, fdnColDepM / 2));
    const pccOffset = 0.15; // 150 mm projection beyond footing edges
    const dowelLayout = getDetailingBarLayout({
      kind: 'Column',
      bMm: Math.round(fdnColDepM * 1000),
      hMm: Math.round(fdnColWidM * 1000),
      coverMm: clearCoverColumn,
      tieDiaMm: supportedColData?.tieDia ?? 8,
      mainBarDiaMm: fdnStarterDia,
      totalCount: fdnStarterCount,
      isCircular: supportedColData?.isCircular,
      stirrupLegs: supportedColData?.stirrupLegs ?? 2,
    });

    dxf.setActiveLayer('DIMS');
    dxf.drawLine(-1.0, yOffset, fW + 1.0, yOffset);
    drawLabel(-0.9, yOffset + 0.1, 'GL');
    yOffset -= 1.5;

    dxf.setActiveLayer('CONCRETE');
    if (activeFdnType === 'Raft' || activeFdnType === 'Pile' || activeFdnType === 'Strip') {
      dxf.drawRect(0, yOffset - fD, fW, yOffset);
    } else {
      dxf.drawLine(0, yOffset - fD, fW, yOffset - fD);
      dxf.drawLine(0, yOffset - fD, 0, yOffset - fD + 0.15);
      dxf.drawLine(fW, yOffset - fD, fW, yOffset - fD + 0.15);
      dxf.drawLine(0, yOffset - fD + 0.15, fW / 2 - colHalf, yOffset);
      dxf.drawLine(fW, yOffset - fD + 0.15, fW / 2 + colHalf, yOffset);
    }
    if (activeFdnType === 'Pile') {
      // Two schematic piles beneath pile cap
      const pDia = Math.min(0.45, Math.max(0.25, fW * 0.18));
      dxf.drawRect(fW * 0.25 - pDia / 2, yOffset - fD - 1.2, fW * 0.25 + pDia / 2, yOffset - fD);
      dxf.drawRect(fW * 0.75 - pDia / 2, yOffset - fD - 1.2, fW * 0.75 + pDia / 2, yOffset - fD);
    }

    dxf.drawLine(fW / 2 - colHalf, yOffset, fW / 2 - colHalf, yOffset + 1.5);
    dxf.drawLine(fW / 2 + colHalf, yOffset, fW / 2 + colHalf, yOffset + 1.5);
    dxf.drawLine(-pccOffset, yOffset - fD, fW + pccOffset, yOffset - fD);
    dxf.drawLine(-pccOffset, yOffset - fD - 0.1, fW + pccOffset, yOffset - fD - 0.1);
    dxf.drawLine(-pccOffset, yOffset - fD, -pccOffset, yOffset - fD - 0.1);
    dxf.drawLine(fW + pccOffset, yOffset - fD, fW + pccOffset, yOffset - fD - 0.1);

    dxf.setActiveLayer('REBAR_MAIN');
    dxf.drawLine(fCov, yOffset - fD + fCov, fW - fCov, yOffset - fD + fCov);
    dxf.drawLine(fCov, yOffset - fD + fCov, fCov, yOffset - fD + fCov + 0.1);
    dxf.drawLine(fW - fCov, yOffset - fD + fCov, fW - fCov, yOffset - fD + fCov + 0.1);
    if (activeFdnType === 'Raft' || activeFdnType === 'Pile') {
      dxf.drawLine(fCov, yOffset - fCov, fW - fCov, yOffset - fCov);
    }

    dxf.setActiveLayer('REBAR_SHEAR');
    let currFx = fCov + 0.05;
    while (currFx < fW - fCov - 0.05) {
      dxf.drawCircle(currFx, yOffset - fD + fCov + 0.015, 0.008);
      currFx += fSp;
    }

    dxf.setActiveLayer('REBAR_MAIN');
    const stOff = Math.max(0.05, colHalf - 0.04);
    dxf.drawLine(fW / 2 - stOff, yOffset + 1.5, fW / 2 - stOff, yOffset - fD + fCov + 0.03);
    dxf.drawLine(fW / 2 - stOff, yOffset - fD + fCov + 0.03, fW / 2 - stOff - 0.3, yOffset - fD + fCov + 0.03);
    dxf.drawLine(fW / 2 + stOff, yOffset + 1.5, fW / 2 + stOff, yOffset - fD + fCov + 0.03);
    dxf.drawLine(fW / 2 + stOff, yOffset - fD + fCov + 0.03, fW / 2 + stOff + 0.3, yOffset - fD + fCov + 0.03);

    let tieY = yOffset;
    while (tieY > yOffset - fD + 0.1) {
      dxf.setActiveLayer('REBAR_SHEAR');
      dxf.drawLine(fW / 2 - stOff, tieY, fW / 2 + stOff, tieY);
      tieY -= 0.15;
    }

    dxf.setActiveLayer('TEXT');
    drawLabel(fW / 2, yOffset - fD - 0.4, 'ELEVATION (CROSS SECTION)', 0.15, 'center');
    drawLabel(fW + 0.3, yOffset - fD / 2 + 0.35, `STARTER DOWELS: ${fdnStarterCount}-T${fdnStarterDia} (Ld=${fdnStarterLdMm}mm LAP, L-BEND=300mm, IS 456 Cl. 34.4)`, 0.1);
    drawLabel(fW + 0.3, yOffset - fD / 2 + 0.12, `BOTTOM MESH: ${fdnBarsAlongL}-T${footingRebarDia}@${footingSpacingMm} c/c (X) / ${fdnBarsAlongB}-T${footingRebarDia}@${footingSpacingMm} c/c (Y), COVER=50mm`, 0.1);
    drawLabel(fW + 0.3, yOffset - fD - 0.08, 'PCC BLINDING: 100mm THK M10 (1:4:8), +150mm EACH SIDE', 0.1);
    if (activeFdnSummary) {
      const modeTag = syncedFoundationOverride
        ? syncedFoundationOverride.isManualEdit
          ? ' [MANUAL PRIORITY]'
          : ' [OPTIMIZED]'
        : '';
      const statusTag = syncedFoundationOverride?.designStatus ? ` [${syncedFoundationOverride.designStatus}]` : '';
      drawLabel(fW + 0.3, yOffset - fD - 0.28, `ACTIVE DESIGN: ${activeFdnSummary.label}${modeTag}${statusTag} | ${activeFdnSummary.dimensionsText}`, 0.1);
      drawLabel(fW + 0.3, yOffset - fD - 0.46, `STEEL: ${activeFdnSummary.steelText}`, 0.09);
      if (syncedFoundationOverride?.pileSchedule && syncedFoundationOverride.pileSchedule.length > 0) {
        const totalPiles = syncedFoundationOverride.pileSchedule.reduce((s, g) => s + g.pileCount, 0);
        drawLabel(fW + 0.3, yOffset - fD - 0.64, `PILE GROUPS: ${syncedFoundationOverride.pileSchedule.length} (${totalPiles} piles) | CONC: ${syncedFoundationOverride.concreteVolM3.toFixed(2)} m3`, 0.09);
      }
    }

    drawDim(0, yOffset - fD - 0.1, fW, yOffset - fD - 0.1, `${(fW * 1000).toFixed(0)} mm`, -0.5);
    drawDim(0, yOffset, 0, yOffset - fD, `${(fD * 1000).toFixed(0)} mm`, -0.5);

    const pX = fW + 4.0;
    const planW = fL;
    const planH = fW;
    dxf.setActiveLayer('CONCRETE');
    dxf.drawRect(pX, yOffset - planH, pX + planW, yOffset);
    dxf.drawRect(pX + planW / 2 - colHalfL, yOffset - planH / 2 - colHalf, pX + planW / 2 + colHalfL, yOffset - planH / 2 + colHalf);

    dxf.setActiveLayer('REBAR_MAIN');
    let planMeshY = fCov + 0.05;
    while (planMeshY < planH - fCov - 0.05) {
      dxf.drawLine(pX + fCov, yOffset - planMeshY, pX + planW - fCov, yOffset - planMeshY);
      planMeshY += fSp;
    }
    let planMeshX = fCov + 0.05;
    while (planMeshX < planW - fCov - 0.05) {
      dxf.drawLine(pX + planMeshX, yOffset - fCov, pX + planMeshX, yOffset - planH + fCov);
      planMeshX += fSp;
    }

    dxf.setActiveLayer('REBAR_SHEAR');
    // Draw FULL column perimeter starter dowels matching model & BBS
    const colBoxX0 = pX + planW / 2 - colHalfL;
    const colBoxY0 = yOffset - planH / 2 + colHalf;
    const dowelScaleX = (2 * colHalfL) / Math.max(150, fdnColDepM * 1000);
    const dowelScaleY = (2 * colHalf) / Math.max(150, fdnColWidM * 1000);
    dowelLayout.bars.forEach((bar) => {
      dxf.drawCircle(
        colBoxX0 + bar.xMm * dowelScaleX,
        colBoxY0 - bar.yMm * dowelScaleY,
        Math.max(0.01, bar.diaMm / 2000)
      );
    });

    dxf.setActiveLayer('TEXT');
    drawLabel(pX + planW / 2, yOffset - planH - 0.4, 'PLAN VIEW OF FOOTING', 0.15, 'center');
    drawDim(pX, yOffset, pX + planW, yOffset, `L = ${(planW * 1000).toFixed(0)} mm`, 0.5);
    drawDim(pX, yOffset - planH, pX, yOffset, `B = ${(planH * 1000).toFixed(0)} mm`, -0.5);

    // STRUCTURAL STEEL SECTIONS & BASE PLATES (IS 800:2007)
    if (steelMembers.length > 0) {
      dxf.addLayer('STEEL', 5, 'CONTINUOUS');
      dxf.addLayer('BOLTS', 1, 'CONTINUOUS');
      yOffset -= fW + 3.0;
      const seenSecs = new Set<string>();
      steelMembers.forEach((sm) => {
        const sdata = getSteelData(sm.id);
        if (!sdata || seenSecs.has(`${sdata.section.id}-${sdata.type}`)) return;
        seenSecs.add(`${sdata.section.id}-${sdata.type}`);

        drawLabel(0, yOffset, `STEEL FABRICATION DETAIL: ${sdata.section.name} (${sdata.id}, Fe${sdata.fy}) - SCALE 2:1 (DRAWN AT 2x METERS)`, 0.28);
        yOffset -= 0.7;

        const scaleSec = 2.0; // draw at 2x scale in meters so small web/flanges are clearly visible
        const hh = (sdata.hMm / 1000) * scaleSec;
        const bb = (sdata.bMm / 1000) * scaleSec;
        const ttw = Math.max(0.01, (sdata.twMm / 1000) * scaleSec);
        const ttf = Math.max(0.01, (sdata.tfMm / 1000) * scaleSec);

        dxf.setActiveLayer('STEEL');
        if (sdata.section.shape === 'HollowCirc') {
          dxf.drawCircle(hh / 2, yOffset - hh / 2, hh / 2);
          dxf.drawCircle(hh / 2, yOffset - hh / 2, Math.max(0.01, hh / 2 - ttw));
        } else if (sdata.section.shape === 'HollowRect') {
          dxf.drawRect(0, yOffset - hh, bb, yOffset);
          dxf.drawRect(ttw, yOffset - hh + ttw, bb - ttw, yOffset - ttw);
        } else if (sdata.section.shape === 'Channel') {
          // Web on left + top and bottom flanges
          dxf.drawRect(0, yOffset - hh, ttw, yOffset);
          dxf.drawRect(0, yOffset - ttf, bb, yOffset);
          dxf.drawRect(0, yOffset - hh, bb, yOffset - hh + ttf);
        } else if (sdata.section.shape === 'Angle') {
          // Vertical leg + horizontal leg
          dxf.drawRect(0, yOffset - hh, ttw, yOffset);
          dxf.drawRect(0, yOffset - hh, bb, yOffset - hh + ttf);
        } else if (sdata.section.shape === 'Rectangular') {
          dxf.drawRect(0, yOffset - hh, bb, yOffset);
        } else {
          // I-Shape outline
          dxf.drawRect(0, yOffset - ttf, bb, yOffset);
          dxf.drawRect(0, yOffset - hh, bb, yOffset - hh + ttf);
          dxf.drawRect(bb / 2 - ttw / 2, yOffset - hh + ttf, bb / 2 + ttw / 2, yOffset - ttf);
        }

        // Base plate / End plate alongside section
        const plateX = Math.max(0.6, bb + 0.8);
        const bpW = (sdata.bpWidthMm / 1000) * scaleSec;
        const bpL = (sdata.bpLengthMm / 1000) * scaleSec;
        dxf.setActiveLayer('STEEL');
        dxf.drawRect(plateX, yOffset - bpL, plateX + bpW, yOffset);
        dxf.drawRect(plateX + (bpW - bb) / 2, yOffset - (bpL + hh) / 2, plateX + (bpW + bb) / 2, yOffset - (bpL - hh) / 2);
        dxf.setActiveLayer('BOLTS');
        const boltOffX = bpW * 0.14;
        const boltOffY = bpL * 0.12;
        dxf.drawCircle(plateX + boltOffX, yOffset - boltOffY, 0.025);
        dxf.drawCircle(plateX + bpW - boltOffX, yOffset - boltOffY, 0.025);
        dxf.drawCircle(plateX + boltOffX, yOffset - bpL + boltOffY, 0.025);
        dxf.drawCircle(plateX + bpW - boltOffX, yOffset - bpL + boltOffY, 0.025);

        drawLabel(plateX + bpW + 0.3, yOffset - 0.15, `${sdata.hMm}x${sdata.bMm} mm (${sdata.unitWeightKgM} kg/m)`, 0.12);
        drawLabel(plateX + bpW + 0.3, yOffset - 0.38, `Plate: ${sdata.bpLengthMm}x${sdata.bpWidthMm}x${sdata.bpThickMm} mm thk, 4-M${sdata.boltDia} Gr 8.8`, 0.12);
        drawLabel(plateX + bpW + 0.3, yOffset - 0.61, `Weld: ${sdata.weldSizeMm}mm continuous fillet (E70XX)`, 0.12);

        yOffset -= Math.max(hh, bpL) + 1.2;
      });
    }

    // SHEAR WALLS (IS 13920:2016 Cl. 10)
    if (shearWallDesigns.length > 0) {
      dxf.addLayer('SW_BOUNDARY', 5, 'CONTINUOUS');
      yOffset -= 2.2;
      drawLabel(0, yOffset, 'SHEAR WALL DETAILING SCHEDULE (IS 13920:2016 Cl. 10)', 0.3);
      yOffset -= 0.9;

      shearWallDesigns.forEach((w) => {
        const Lw = Math.max(0.5, w.Lw_m);
        const Hw = Math.max(0.5, w.Hw_m);
        const tw = Math.max(0.15, w.tw_mm / 1000);
        const cov = Math.max(0.025, w.clearCoverMm / 1000);
        const beLen = w.needsBoundaryElement ? Math.min(Lw * 0.35, Math.max(0.3, w.beLengthMm / 1000)) : 0;

        drawLabel(
          0,
          yOffset,
          `${w.id} (${w.storyTag}, Dir ${w.orientation}) | ${Lw.toFixed(2)}m x ${Hw.toFixed(2)}m x ${w.tw_mm}mm | M${w.fck}/Fe${w.fy} | ${w.status.toUpperCase()}`,
          0.18
        );
        yOffset -= 0.45;

        // Elevation outline
        dxf.setActiveLayer('CONCRETE');
        dxf.drawRect(0, yOffset - Hw, Lw, yOffset);
        if (beLen > 0) {
          dxf.setActiveLayer('SW_BOUNDARY');
          dxf.drawRect(0, yOffset - Hw, beLen, yOffset);
          dxf.drawRect(Lw - beLen, yOffset - Hw, Lw, yOffset);
        }

        // Distributed curtains in elevation
        dxf.setActiveLayer('REBAR_MAIN');
        const vStep = Math.max(0.15, w.vertBarSpacingMm / 1000);
        for (let vx = cov; vx <= Lw - cov + 1e-4; vx += vStep) {
          dxf.drawLine(vx, yOffset - Hw + cov, vx, yOffset - cov);
        }
        dxf.setActiveLayer('REBAR_SHEAR');
        const hStep = Math.max(0.15, w.horizBarSpacingMm / 1000);
        for (let hy = cov; hy <= Hw - cov + 1e-4; hy += hStep) {
          dxf.drawLine(cov, yOffset - hy, Lw - cov, yOffset - hy);
        }

        // Plan cross-section alongside elevation (scaled thicker in thickness for legibility if thin)
        const planX = Lw + 1.0;
        const planY = yOffset - Hw * 0.35;
        const planThickVis = Math.max(tw, 0.35);
        dxf.setActiveLayer('CONCRETE');
        dxf.drawRect(planX, planY - planThickVis, planX + Lw, planY);
        if (beLen > 0) {
          dxf.setActiveLayer('SW_BOUNDARY');
          dxf.drawRect(planX + cov, planY - planThickVis + cov, planX + beLen - cov, planY - cov);
          dxf.drawRect(planX + Lw - beLen + cov, planY - planThickVis + cov, planX + Lw - cov, planY - cov);
        }
        dxf.setActiveLayer('REBAR_MAIN');
        const curtains = w.curtains === 2 ? [planY - cov, planY - planThickVis + cov] : [planY - planThickVis * 0.5];
        curtains.forEach((cy) => {
          for (let vx = cov; vx <= Lw - cov + 1e-4; vx += Math.max(0.2, vStep)) {
            dxf.drawCircle(planX + vx, cy, Math.max(0.008, w.vertBarDia / 2000));
          }
        });

        drawLabel(
          planX,
          planY + 0.18,
          `PLAN: ${w.curtains}C Vert T${w.vertBarDia}@${w.vertBarSpacingMm} / Horiz T${w.horizBarDia}@${w.horizBarSpacingMm}${w.needsBoundaryElement ? ` | BE ${w.beLengthMm}x${w.beWidthMm}mm (${w.beMainBars}) Ties T${w.beTieDiaMm}@${w.beTieSpacingMm}` : ' | No SBE Req.'}`,
          0.11
        );
        drawDim(0, yOffset - Hw, Lw, yOffset - Hw, `Lw=${(Lw * 1000).toFixed(0)}mm`, -0.4);
        drawDim(0, yOffset, 0, yOffset - Hw, `Hw=${(Hw * 1000).toFixed(0)}mm`, -0.5);
        yOffset -= Hw + 1.4;
      });
    }

    const dxfString = dxf.toDxfString();
    const blob = new Blob([dxfString], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Structural_Detailing_SP34_IS800.dxf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const currentColumn = selectedMemberType === 'Column' ? getColumnData(selectedMemberId || columns[0]?.id || '') : null;
  const currentBeam = selectedMemberType === 'Beam' ? getBeamData(selectedMemberId || beams[0]?.id || '') : null;
  const currentSteel = selectedMemberType === 'Steel' ? getSteelData(selectedMemberId || steelMembers[0]?.id || '') : null;

  const renderLayoutInnerTiesSvg = (
    innerTies: DetailingInnerTie[],
    mapX: (xMm: number) => number,
    mapY: (yMm: number) => number
  ) => (
    <>
      {innerTies.map((t, idx) => {
        const stroke = idx % 2 === 0 ? '#0f766e' : '#7c3aed';
        if (t.kind === 'diamond') {
          const pts = t.pointsMm.map(([px, py]) => `${mapX(px)},${mapY(py)}`).join(' ');
          return <polygon key={idx} points={pts} fill="none" stroke={stroke} strokeWidth="1.6" strokeDasharray="3,1.5" />;
        }
        if (t.kind === 'line') {
          return (
            <line
              key={idx}
              x1={mapX(t.x1Mm)}
              y1={mapY(t.y1Mm)}
              x2={mapX(t.x2Mm)}
              y2={mapY(t.y2Mm)}
              stroke={stroke}
              strokeWidth="1.6"
              strokeDasharray="3,1.5"
            />
          );
        }
        return (
          <rect
            key={idx}
            x={mapX(t.x1Mm)}
            y={mapY(t.y1Mm)}
            width={Math.max(3, mapX(t.x2Mm) - mapX(t.x1Mm))}
            height={Math.max(4, mapY(t.y2Mm) - mapY(t.y1Mm))}
            rx="2"
            fill="none"
            stroke={stroke}
            strokeWidth="1.5"
            strokeDasharray="3,1.5"
          />
        );
      })}
    </>
  );

  const stirrupScheduleRows = [
    ...columns.map((col) => {
      const cd = getColumnData(col.id);
      return cd
        ? {
            id: cd.id,
            type: 'Column' as const,
            sizeText: cd.isCircular ? `Ø${cd.D}` : `${cd.B}×${cd.D}`,
            mainText: `${cd.mainCount}-T${cd.mainDia}`,
            config: cd.stirrupConfig,
            legs: cd.stirrupLegs,
            dia: cd.tieDia,
            spacingMid: cd.tieSpacing,
            spacingConf: cd.hasConfiningZone ? cd.confTieSpacing : null,
            zoneText: cd.hasConfiningZone ? `l₀=${cd.l0Mm}mm` : 'Uniform',
            unsupportedLegMm: cd.stirrupUnsupportedLegMm,
            layoutDesc: cd.stirrupLayoutDesc,
            reason: cd.stirrupReason,
            cutLengthM: cd.tieCutLengthM,
          }
        : null;
    }),
    ...beams.map((bm) => {
      const bd = getBeamData(bm.id);
      return bd
        ? {
            id: bd.id,
            type: 'Beam' as const,
            sizeText: `${bd.B}×${bd.D}`,
            mainText: `${bd.topCount}-T${bd.topDia}T / ${bd.botCount}-T${bd.botDia}B`,
            config: bd.stirrupConfig,
            legs: bd.stirrupLegs,
            dia: bd.stirrupDia,
            spacingMid: bd.stirrupSpacing,
            spacingConf: bd.hasConfiningZone ? bd.confStirrupSpacing : null,
            zoneText: bd.hasConfiningZone ? `2d=${bd.confZoneMm}mm` : 'Uniform',
            unsupportedLegMm: bd.stirrupUnsupportedLegMm,
            layoutDesc: bd.stirrupLayoutDesc,
            reason: bd.stirrupReason,
            cutLengthM: bd.stirrupCutLengthM,
          }
        : null;
    }),
  ].filter((r): r is NonNullable<typeof r> => Boolean(r));

  const legCounts = stirrupScheduleRows.reduce<Record<string, number>>((acc, r) => {
    acc[r.config] = (acc[r.config] || 0) + 1;
    return acc;
  }, {});

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between bg-white p-3 border border-[#D1D1D1] rounded-sm shadow-sm">
        <div>
          <h3 className="font-bold text-[#004A99] uppercase text-xs">Generative Structural Detailing (IS SP 34 &amp; IS 800)</h3>
          <p className="text-[10px] text-slate-500">True-to-scale RC rebar detailing (IS 456 / SP 34) &amp; structural steel profiles / base-plate connections (IS 800:2007)</p>
        </div>
        <button
          onClick={exportDxf}
          className="px-3 py-1.5 bg-[#004A99] hover:bg-[#003366] text-white text-[10px] font-bold rounded flex items-center gap-1 transition-all cursor-pointer"
        >
          ⬇️ Export All to DXF
        </button>
      </div>

      <div className="flex flex-col lg:flex-row gap-3 min-h-[500px]">
        {/* Sidebar */}
        <div className="w-full lg:w-1/4 lg:max-h-[680px] bg-white border border-[#D1D1D1] rounded-sm flex flex-col">
          <div className="flex flex-wrap border-b border-[#D1D1D1] text-[10px] font-bold">
            <button className={`flex-1 min-w-[44px] py-2 cursor-pointer ${selectedMemberType === 'Column' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Column')}>RC Col</button>
            <button className={`flex-1 min-w-[48px] py-2 cursor-pointer ${selectedMemberType === 'Beam' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Beam')}>RC Beam</button>
            {shearWallDesigns.length > 0 && (
              <button className={`flex-1 min-w-[48px] py-2 cursor-pointer ${selectedMemberType === 'ShearWall' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-indigo-700 hover:bg-indigo-50/50'}`} onClick={() => setSelectedMemberType('ShearWall')}>SW ({shearWallDesigns.length})</button>
            )}
            <button className={`flex-1 min-w-[52px] py-2 cursor-pointer ${selectedMemberType === 'Steel' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Steel')}>Steel ({steelMembers.length})</button>
            <button className={`flex-1 min-w-[38px] py-2 cursor-pointer ${selectedMemberType === 'Slab' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Slab')}>Slabs</button>
            <button className={`flex-1 min-w-[50px] py-2 cursor-pointer ${selectedMemberType === 'Foundation' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Foundation')}>Footings</button>
          </div>
          <div className="flex-1 overflow-auto p-2 space-y-1">
            {selectedMemberType === 'Column' && columns.map((c) => (
              <button key={c.id} onClick={() => setSelectedMemberId(c.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer ${selectedMemberId === c.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                {c.id} (L={getLength(c).toFixed(1)}m)
              </button>
            ))}
            {selectedMemberType === 'Column' && columns.length === 0 && (
              <p className="text-[10px] text-slate-400 italic p-2">No RC concrete columns in model (switch to Steel tab for structural steel fabrication details).</p>
            )}
            {selectedMemberType === 'Beam' && beams.map((b) => (
              <button key={b.id} onClick={() => setSelectedMemberId(b.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer ${selectedMemberId === b.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                {b.id} (Span={getLength(b).toFixed(1)}m)
              </button>
            ))}
            {selectedMemberType === 'Beam' && beams.length === 0 && (
              <p className="text-[10px] text-slate-400 italic p-2">No RC concrete beams in model.</p>
            )}
            {selectedMemberType === 'ShearWall' && shearWallDesigns.map((w) => (
              <button key={w.id} onClick={() => setSelectedMemberId(w.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer flex items-center justify-between gap-1 ${selectedMemberId === w.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                <span className="truncate font-semibold">{w.id} ({w.storyTag}, {w.orientation})</span>
                <span className={`px-1 rounded text-[8.5px] font-bold ${selectedMemberId === w.id ? 'bg-white/20 text-white' : w.status === 'Pass' ? 'bg-emerald-100 text-emerald-800' : w.status === 'Fail' ? 'bg-rose-100 text-rose-800' : 'bg-slate-200 text-slate-600'}`}>
                  {w.status}
                </span>
              </button>
            ))}
            {selectedMemberType === 'Steel' && steelMembers.map((sm) => {
              const sec = sections.find((s) => s.id === sm.sectionId);
              return (
                <button key={sm.id} onClick={() => setSelectedMemberId(sm.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer ${selectedMemberId === sm.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                  <span className="font-bold">{sm.id}</span> · {sm.type} ({sec?.name || sm.sectionId})
                </button>
              );
            })}
            {selectedMemberType === 'Steel' && steelMembers.length === 0 && (
              <p className="text-[10px] text-slate-400 italic p-2">No structural steel members assigned yet.</p>
            )}
            {selectedMemberType === 'Slab' && (
              <button className="w-full text-left px-2 py-1.5 text-[10px] rounded bg-[#004A99] text-white">
                Typical Slab Panel
              </button>
            )}
            {selectedMemberType === 'Foundation' && (
              <button className="w-full text-left px-2 py-1.5 text-[10px] rounded bg-[#004A99] text-white">
                {activeFdnSummary ? activeFdnSummary.label : `${fdnReport.selectedType} Foundation`}
              </button>
            )}
          </div>
        </div>

        {/* Viewer */}
        <div className="flex-1 bg-[#F9F9F9] border border-[#D1D1D1] rounded-sm p-4 flex flex-col relative overflow-auto">
          {selectedMemberType === 'Column' && currentColumn && (() => {
            const c = currentColumn;
            const colTopY = 30;
            const colBotY = 330;
            const colHpx = colBotY - colTopY;
            const l0Px = Math.min(colHpx * 0.42, Math.max(48, (c.l0Mm / Math.max(1, c.L)) * colHpx));
            const confSpMm = c.confTieSpacing ?? c.tieSpacing;
            const tieYs: { y: number; inConf: boolean }[] = [];
            if (c.hasConfiningZone) {
              const confStepPx = Math.max(5.5, Math.min(11, (l0Px / Math.max(2, Math.ceil(c.l0Mm / Math.max(50, confSpMm))))));
              const midSpanMm = Math.max(0, c.L - 2 * c.l0Mm);
              const midStartY = colTopY + l0Px;
              const midEndY = colBotY - l0Px;
              const midLenPx = Math.max(0, midEndY - midStartY);
              const midCount = Math.max(1, Math.min(16, Math.floor(midSpanMm / Math.max(50, c.tieSpacing))));
              const midStepPx = Math.max(13, midLenPx / Math.max(1, midCount + 1));
              for (let y = colTopY + 5; y <= colTopY + l0Px; y += confStepPx) tieYs.push({ y, inConf: true });
              for (let y = midStartY + midStepPx; y < midEndY - 3; y += midStepPx) tieYs.push({ y, inConf: false });
              for (let y = colBotY - l0Px; y <= colBotY - 5; y += confStepPx) tieYs.push({ y, inConf: true });
            } else {
              const nTies = Math.max(3, Math.min(22, Math.floor(c.L / Math.max(50, c.tieSpacing))));
              const step = (colHpx - 12) / Math.max(1, nTies - 1);
              for (let i = 0; i < nTies; i++) tieYs.push({ y: colTopY + 6 + i * step, inConf: false });
            }
            const lapTopY = colBotY - Math.min(colHpx * 0.45, Math.max(56, (c.lapLenMm / Math.max(1, c.L)) * colHpx));

            const colDispB = c.isCircular ? c.D : c.B;
            const maxSecDim = Math.max(colDispB, c.D, 1);
            const secW = Math.max(66, Math.round((colDispB / maxSecDim) * 116));
            const secH = Math.max(66, Math.round((c.D / maxSecDim) * 116));
            const sx0 = Math.round((260 - secW) / 2);
            const sy0 = Math.round((204 - secH) / 2) + 4;
            const covPx = Math.max(8, Math.min(14, (c.cover / Math.max(150, Math.min(colDispB, c.D))) * Math.min(secW, secH)));
            const tieX = sx0 + covPx;
            const tieY = sy0 + covPx;
            const tieW = secW - 2 * covPx;
            const tieH = secH - 2 * covPx;
            const barPad = 5;
            const bxMin = tieX + barPad;
            const bxMax = tieX + tieW - barPad;
            const byMin = tieY + barPad;
            const byMax = tieY + tieH - barPad;
            const colLayout = getDetailingBarLayout({
              kind: 'Column',
              bMm: colDispB,
              hMm: c.D,
              coverMm: c.cover,
              tieDiaMm: c.tieDia,
              mainBarDiaMm: c.mainDia,
              totalCount: c.mainCount,
              isCircular: c.isCircular,
              stirrupLegs: c.stirrupLegs,
            });
            const colMapX = (xMm: number) => sx0 + (xMm / Math.max(1, colDispB)) * secW;
            const colMapY = (yMm: number) => sy0 + (yMm / Math.max(1, c.D)) * secH;
            const colBars = colLayout.bars.map((bar) => ({ cx: colMapX(bar.xMm), cy: colMapY(bar.yMm) }));
            void bxMin; void bxMax; void byMin; void byMax; void barPad;
            const colLegBadge = c.stirrupConfig === 'circular' ? 'Circular Hoop' : `${c.stirrupLegs}-Legged (${c.stirrupConfig})`;

            return (
              <div className="w-full flex flex-col items-center justify-start gap-3 py-1">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <h4 className="font-bold text-[11px] text-[#004A99]">
                    COLUMN {c.id} — ELEVATION &amp; SECTION (IS 456 / IS 13920 / SP 34)
                  </h4>
                  <span className={`px-2 py-0.5 rounded text-[9px] font-bold border ${c.hasConfiningZone ? 'bg-amber-50 text-amber-800 border-amber-300' : 'bg-slate-100 text-slate-600 border-slate-300'}`}>
                    {c.hasConfiningZone ? `IS 13920 Confining Zones (l₀ = ${c.l0Mm} mm)` : 'IS 456 Standard Ties'}
                  </span>
                  <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-teal-50 text-teal-800 border border-teal-300">
                    {colLegBadge}
                  </span>
                </div>

                <div className="flex gap-6 items-start justify-center flex-wrap w-full">
                  <svg width="360" height="370" viewBox="0 0 360 370" className="bg-white border border-slate-300 shadow-sm shrink-0 max-w-full h-auto">
                    {/* Floor level slabs */}
                    <line x1="25" y1={colTopY} x2="162" y2={colTopY} stroke="#64748b" strokeWidth="1.5" strokeDasharray="5,4" />
                    <line x1="25" y1={colBotY} x2="162" y2={colBotY} stroke="#64748b" strokeWidth="1.5" strokeDasharray="5,4" />
                    <text x="26" y={colTopY - 6} fontSize="8" fill="#64748b" fontWeight="bold">FLOOR LEVEL</text>
                    <text x="26" y={colBotY + 12} fontSize="8" fill="#64748b" fontWeight="bold">FLOOR LEVEL</text>

                    {/* Confining zone shading */}
                    {c.hasConfiningZone && (
                      <>
                        <rect x="86" y={colTopY} width="64" height={l0Px} fill="#fef3c7" opacity="0.9" />
                        <rect x="86" y={colBotY - l0Px} width="64" height={l0Px} fill="#fef3c7" opacity="0.9" />
                      </>
                    )}

                    {/* Column outline */}
                    <rect x="86" y={colTopY} width="64" height={colHpx} fill={c.hasConfiningZone ? 'none' : '#f8fafc'} stroke="#1e293b" strokeWidth="2" />

                    {/* Main vertical bars + starter lap bars */}
                    <line x1="94" y1={colTopY - 14} x2="94" y2={colBotY} stroke="#1e3a8a" strokeWidth="2.8" />
                    <line x1="142" y1={colTopY - 14} x2="142" y2={colBotY} stroke="#1e3a8a" strokeWidth="2.8" />
                    <line x1="98" y1={lapTopY} x2="98" y2={colBotY} stroke="#dc2626" strokeWidth="2.2" />
                    <line x1="138" y1={lapTopY} x2="138" y2={colBotY} stroke="#dc2626" strokeWidth="2.2" />

                    {/* Ties */}
                    {tieYs.map((t, idx) => (
                      <line
                        key={idx}
                        x1="91"
                        y1={t.y}
                        x2="145"
                        y2={t.y}
                        stroke={t.inConf ? '#b45309' : '#1e3a8a'}
                        strokeWidth={t.inConf ? '1.3' : '1.1'}
                      />
                    ))}

                    {/* Overall L dimension */}
                    <line x1="40" y1={colTopY} x2="40" y2={colBotY} stroke="#475569" strokeWidth="1" />
                    <line x1="35" y1={colTopY} x2="45" y2={colTopY} stroke="#475569" strokeWidth="1" />
                    <line x1="35" y1={colBotY} x2="45" y2={colBotY} stroke="#475569" strokeWidth="1" />
                    <text x="32" y={(colTopY + colBotY) / 2} fontSize="8.5" fill="#334155" fontWeight="bold" textAnchor="middle" transform={`rotate(-90 32 ${(colTopY + colBotY) / 2})`}>
                      L = {c.L} mm
                    </text>

                    {/* l0 zone brackets */}
                    {c.hasConfiningZone && (
                      <>
                        <line x1="68" y1={colTopY} x2="68" y2={colTopY + l0Px} stroke="#b45309" strokeWidth="1.2" />
                        <line x1="63" y1={colTopY} x2="73" y2={colTopY} stroke="#b45309" strokeWidth="1" />
                        <line x1="63" y1={colTopY + l0Px} x2="73" y2={colTopY + l0Px} stroke="#b45309" strokeWidth="1" />
                        <text x="61" y={colTopY + l0Px / 2 + 3} fontSize="7.5" fill="#92400e" fontWeight="bold" textAnchor="end">l₀={c.l0Mm}</text>

                        <line x1="68" y1={colBotY - l0Px} x2="68" y2={colBotY} stroke="#b45309" strokeWidth="1.2" />
                        <line x1="63" y1={colBotY - l0Px} x2="73" y2={colBotY - l0Px} stroke="#b45309" strokeWidth="1" />
                        <line x1="63" y1={colBotY} x2="73" y2={colBotY} stroke="#b45309" strokeWidth="1" />
                        <text x="61" y={colBotY - l0Px / 2 + 3} fontSize="7.5" fill="#92400e" fontWeight="bold" textAnchor="end">l₀={c.l0Mm}</text>
                      </>
                    )}

                    {/* Lap length bracket */}
                    <line x1="160" y1={lapTopY} x2="160" y2={colBotY} stroke="#dc2626" strokeWidth="1.2" />
                    <line x1="155" y1={lapTopY} x2="165" y2={lapTopY} stroke="#dc2626" strokeWidth="1" />
                    <line x1="155" y1={colBotY} x2="165" y2={colBotY} stroke="#dc2626" strokeWidth="1" />

                    {/* Right-hand callouts */}
                    <text x="170" y={colTopY + 18} fontSize="8.5" fill="#92400e" fontWeight="bold">
                      {c.hasConfiningZone ? `Confining Zone (l₀=${c.l0Mm}mm)` : `Ref l₀ = ${c.l0RefMm}mm`}
                    </text>
                    <text x="170" y={colTopY + 30} fontSize="8" fill={c.hasConfiningZone ? '#b45309' : '#475569'}>
                      {c.hasConfiningZone ? `${c.stirrupConfig === 'circular' ? 'Hoop' : c.stirrupConfig}-T${c.tieDia} @ ${confSpMm} c/c (135°)` : `${c.stirrupConfig === 'circular' ? 'Hoop' : c.stirrupConfig}-T${c.tieDia} @ ${c.tieSpacing} c/c`}
                    </text>

                    <text x="170" y={(colTopY + colBotY) / 2 - 22} fontSize="8.5" fill="#1e3a8a" fontWeight="bold">
                      {c.mainCount}-T{c.mainDia} Main Bars
                    </text>
                    <text x="170" y={(colTopY + colBotY) / 2 - 10} fontSize="8" fill="#334155">
                      Mid: {c.stirrupConfig === 'circular' ? 'Hoop' : c.stirrupConfig}-T{c.tieDia} @ {c.tieSpacing} c/c
                    </text>
                    <text x="170" y={(colTopY + colBotY) / 2 + 2} fontSize="7.5" fill="#475569">
                      Cover: {c.cover} mm
                    </text>

                    <text x="170" y={Math.max(colTopY + 195, (lapTopY + colBotY) / 2 - 6)} fontSize="8" fill="#dc2626" fontWeight="bold">
                      Lap = {c.lapLenMm} mm ({c.lapMult.toFixed(1)}d)
                    </text>
                    <text x="170" y={Math.max(colTopY + 207, (lapTopY + colBotY) / 2 + 6)} fontSize="7.2" fill="#991b1b">
                      {c.isDuctileLap ? 'IS 13920 Ld tension lap' : 'IS 456 Cl. 26.2.1 lap'}
                    </text>
                    <text x="170" y={colBotY - 18} fontSize="7.5" fill="#92400e" fontWeight="bold">
                      135° seismic hooks
                    </text>
                    <text x="170" y={colBotY - 8} fontSize="7" fill="#64748b">
                      (8d, min 75 mm · Amd. 1)
                    </text>
                  </svg>

                  <div className="flex flex-col items-center gap-2">
                    <svg width="260" height="240" viewBox="0 0 260 240" className="bg-white border border-slate-300 shadow-sm max-w-full h-auto">
                      <text x="130" y="16" fontSize="7.6" fill="#92400e" fontWeight="bold" textAnchor="middle">
                        135° seismic hooks · {c.stirrupConfig === 'circular' ? 'Circular Hoop' : `${c.stirrupLegs}-Legged (${c.stirrupConfig})`}
                      </text>
                      {c.isCircular ? (
                        <>
                          <circle cx={sx0 + secW / 2} cy={sy0 + secH / 2} r={Math.min(secW, secH) / 2} fill="#f8fafc" stroke="#1e293b" strokeWidth="2" />
                          <circle cx={tieX + tieW / 2} cy={tieY + tieH / 2} r={Math.min(tieW, tieH) / 2} fill="none" stroke="#b45309" strokeWidth="1.8" />
                        </>
                      ) : (
                        <>
                          <rect x={sx0} y={sy0} width={secW} height={secH} fill="#f8fafc" stroke="#1e293b" strokeWidth="2" />
                          <rect x={tieX} y={tieY} width={tieW} height={tieH} rx="3" fill="none" stroke="#b45309" strokeWidth="1.8" />
                          {renderLayoutInnerTiesSvg(colLayout.innerTies, colMapX, colMapY)}
                        </>
                      )}
                      {/* 135° seismic hooks at top-left corner */}
                      <line x1={tieX + 1} y1={tieY + 3} x2={tieX + 12} y2={tieY + 14} stroke="#b45309" strokeWidth="1.8" />
                      <line x1={tieX + 3} y1={tieY + 1} x2={tieX + 14} y2={tieY + 12} stroke="#b45309" strokeWidth="1.8" />

                      {/* Main longitudinal bars */}
                      {colBars.map((bar, idx) => (
                        <circle key={idx} cx={bar.cx} cy={bar.cy} r="4.2" fill="#1e3a8a" stroke="#fff" strokeWidth="0.6" />
                      ))}

                      {/* Cover callout */}
                      <line x1={sx0} y1={sy0 + secH / 2} x2={tieX} y2={sy0 + secH / 2} stroke="#0f766e" strokeWidth="1.2" />
                      <text x={Math.max(4, sx0 - 4)} y={sy0 + secH / 2 + 2} fontSize="7" fill="#0f766e" fontWeight="bold" textAnchor="end">c={c.cover}</text>

                      {/* B and D dimensions */}
                      <line x1={sx0} y1={sy0 + secH + 14} x2={sx0 + secW} y2={sy0 + secH + 14} stroke="#475569" strokeWidth="1" />
                      <line x1={sx0} y1={sy0 + secH + 10} x2={sx0} y2={sy0 + secH + 18} stroke="#475569" strokeWidth="1" />
                      <line x1={sx0 + secW} y1={sy0 + secH + 10} x2={sx0 + secW} y2={sy0 + secH + 18} stroke="#475569" strokeWidth="1" />
                      <text x={sx0 + secW / 2} y={sy0 + secH + 25} fontSize="8.5" fill="#334155" fontWeight="bold" textAnchor="middle">
                        B = {c.B} mm
                      </text>

                      <line x1={sx0 + secW + 14} y1={sy0} x2={sx0 + secW + 14} y2={sy0 + secH} stroke="#475569" strokeWidth="1" />
                      <line x1={sx0 + secW + 10} y1={sy0} x2={sx0 + secW + 18} y2={sy0} stroke="#475569" strokeWidth="1" />
                      <line x1={sx0 + secW + 10} y1={sy0 + secH} x2={sx0 + secW + 18} y2={sy0 + secH} stroke="#475569" strokeWidth="1" />
                      <text x={sx0 + secW + 24} y={sy0 + secH / 2} fontSize="8.5" fill="#334155" fontWeight="bold" textAnchor="middle" transform={`rotate(-90 ${sx0 + secW + 24} ${sy0 + secH / 2})`}>
                        D = {c.D} mm
                      </text>

                      <text x="130" y="226" fontSize="8" fill="#1e293b" fontWeight="bold" textAnchor="middle">
                        {c.isCircular ? `SECTION (Ø${c.D} mm)` : `SECTION (${c.B}×${c.D} mm)`} · Clear Cover {c.cover} mm
                      </text>
                    </svg>

                    <div className="w-[240px] bg-white border border-slate-200 rounded p-2 text-[9px] text-slate-700 space-y-1 shadow-sm">
                      <div className="font-bold text-[#004A99]">IS 456 / SP 16 / SP 34 Lap &amp; Tie Notes</div>
                      <div><span className="font-semibold">Lap (Comp., 50% stag.):</span> {c.lapLenMm} mm ({c.lapMult.toFixed(1)}d ≥ 24d)</div>
                      <div className="text-[8px] text-slate-500 break-words">{c.lapSourceText}</div>
                      <div>
                        <span className="font-semibold">Min Ecc. (Cl. 25.4):</span> {Math.max(20, c.L / 500 + c.D / 30).toFixed(1)} mm (D) / {Math.max(20, c.L / 500 + c.B / 30).toFixed(1)} mm (B)
                      </div>
                      <div>
                        <span className="font-semibold">Steel % (SP 16):</span> {((c.mainCount * Math.PI * c.mainDia * c.mainDia * 0.25) / Math.max(1, c.isCircular ? (Math.PI / 4) * c.D * c.D : c.B * c.D) * 100).toFixed(2)}% (limit 0.8%–{ductileIS13920 ? '4.0% IS 13920' : '4.0% lap / 6.0% coupler'})
                      </div>
                      <div>
                        <span className="font-semibold">Max Tie Pitch (Cl. 26.5.3.2):</span> ≤ {Math.min(Math.min(c.B, c.D), 16 * c.mainDia, 300)} mm · Dia ≥ {Math.max(6, Math.ceil(c.mainDia / 4))} mm
                      </div>
                      <div>
                        <span className="font-semibold">Confining l₀:</span>{' '}
                        {c.hasConfiningZone ? `${c.l0Mm} mm @ ${confSpMm} c/c (top & bot)` : `N/A (ref l₀=${c.l0RefMm} mm)`}
                      </div>
                      <div><span className="font-semibold">Tie Config:</span> <span className="font-bold text-teal-800">{c.stirrupLayoutDesc}</span></div>
                      <div><span className="font-semibold">Selection Basis:</span> {c.stirrupReason}</div>
                      <div>
                        <span className="font-semibold">Unsupported Leg h:</span> {c.stirrupUnsupportedLegMm} mm (B:{c.stirrupUnsupportedLegBMm}, H:{c.stirrupUnsupportedLegHMm} · Legs {c.stirrupTieLegsB}/{c.stirrupTieLegsH}){' '}
                        <span className={ductileIS13920 && !c.isCircular && c.stirrupUnsupportedLegMm > 300 ? 'text-rose-700 font-bold' : 'text-emerald-700 font-semibold'}>
                          (IS 13920 ≤ 300 mm{c.tieCutLengthM ? ` · Cut ${c.tieCutLengthM.toFixed(2)} m/set` : ''})
                        </span>
                      </div>
                      {c.confiningAshReqMm2 != null && (
                        <div><span className="font-semibold">IS 13920 Cl. 7.6.1 A_sh Req:</span> {c.confiningAshReqMm2.toFixed(1)} mm² @ {confSpMm} mm c/c</div>
                      )}
                      <div><span className="font-semibold">Mid-Height:</span> {c.stirrupConfig === 'circular' ? 'Hoop' : c.stirrupConfig}-T{c.tieDia} @ {c.tieSpacing} c/c · 135° seismic hooks (8d ≥ 75 mm)</div>
                    </div>
                  </div>
                </div>
              </div>
            );
          })()}

          {selectedMemberType === 'Beam' && currentBeam && (() => {
            const b = currentBeam;
            const beamX0 = 46;
            const beamX1 = 594;
            const beamLenPx = beamX1 - beamX0;
            const beamY0 = 42;
            const beamHpx = 86;
            const beamY1 = beamY0 + beamHpx;
            const zonePx = Math.min(beamLenPx * 0.36, Math.max(58, (b.confZoneMm / Math.max(1, b.L)) * beamLenPx));
            const confSpMm = b.confStirrupSpacing ?? b.stirrupSpacing;

            const stirrupTicks: { x: number; inConf: boolean }[] = [];
            if (b.hasConfiningZone) {
              const confStep = Math.max(6, Math.min(11, zonePx / Math.max(3, Math.ceil(b.confZoneMm / Math.max(50, confSpMm)))));
              const midLenMm = Math.max(0, b.L - 2 * b.confZoneMm);
              const midStart = beamX0 + zonePx;
              const midEnd = beamX1 - zonePx;
              const midPx = Math.max(0, midEnd - midStart);
              const midCount = Math.max(2, Math.min(18, Math.floor(midLenMm / Math.max(50, b.stirrupSpacing))));
              const midStep = Math.max(15, midPx / Math.max(1, midCount + 1));
              for (let x = beamX0 + 8; x <= beamX0 + zonePx; x += confStep) stirrupTicks.push({ x, inConf: true });
              for (let x = midStart + midStep; x < midEnd - 4; x += midStep) stirrupTicks.push({ x, inConf: false });
              for (let x = beamX1 - zonePx; x <= beamX1 - 8; x += confStep) stirrupTicks.push({ x, inConf: true });
            } else {
              const nSt = Math.max(5, Math.min(28, Math.floor(b.L / Math.max(50, b.stirrupSpacing))));
              const step = (beamLenPx - 16) / Math.max(1, nSt - 1);
              for (let i = 0; i < nSt; i++) stirrupTicks.push({ x: beamX0 + 8 + i * step, inConf: false });
            }

            const sfYs = b.hasSideFace
              ? Array.from({ length: b.sfBarsPerFace }).map(
                (_, i) => beamY0 + 18 + ((i + 1) * (beamHpx - 36)) / (b.sfBarsPerFace + 1)
              )
              : [];

            const maxSec = Math.max(b.B, b.D, 1);
            const secW = Math.max(60, Math.round((b.B / maxSec) * 116));
            const secH = Math.max(76, Math.round((b.D / maxSec) * 142));
            const sx0 = Math.round((240 - secW) / 2);
            const sy0 = Math.round((196 - secH) / 2);
            const covPx = Math.max(8, Math.min(13, (b.cover / Math.max(150, b.B)) * secW));
            const stX = sx0 + covPx;
            const stY = sy0 + covPx;
            const stW = secW - 2 * covPx;
            const stH = secH - 2 * covPx;
            const beamLayout = getDetailingBarLayout({
              kind: 'Beam',
              bMm: b.B,
              hMm: b.D,
              coverMm: b.cover,
              tieDiaMm: b.stirrupDia,
              mainBarDiaMm: Math.max(b.topDia, b.botDia),
              topBarDiaMm: b.topDia,
              botBarDiaMm: b.botDia,
              topCount: b.topCount,
              botCount: b.botCount,
              stirrupLegs: b.stirrupLegs,
            });
            const bmMapX = (xMm: number) => sx0 + (xMm / Math.max(1, b.B)) * secW;
            const bmMapY = (yMm: number) => sy0 + (yMm / Math.max(1, b.D)) * secH;

            const sfSecYs = b.hasSideFace
              ? Array.from({ length: b.sfBarsPerFace }).map(
                (_, i) => stY + 8 + ((i + 1) * (stH - 16)) / (b.sfBarsPerFace + 1)
              )
              : [];

            return (
              <div className="w-full flex flex-col items-center justify-start gap-3 py-1">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <h4 className="font-bold text-[11px] text-[#004A99]">
                    BEAM {b.id} — LONGITUDINAL &amp; CROSS SECTION (IS 456 / IS 13920 / SP 34)
                  </h4>
                  <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-300">
                    {b.stirrupLegs}-Legged ({b.stirrupConfig})
                  </span>
                  {b.hasConfiningZone && (
                    <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-amber-50 text-amber-800 border border-amber-300">
                      2d Confining Zones ({b.confZoneMm} mm)
                    </span>
                  )}
                  {b.hasSideFace && (
                    <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-teal-50 text-teal-800 border border-teal-300">
                      Side-Face Rebar ({b.hasTorsionSideFace ? `Torsion D=${b.D}>450 mm` : `D=${b.D}>750 mm`} · {b.sideFaceClause})
                    </span>
                  )}
                </div>

                <div className="w-full max-w-3xl">
                  <svg width="100%" height="195" viewBox="0 0 640 195" className="bg-white border border-slate-300 shadow-sm" preserveAspectRatio="xMidYMid meet">
                    {/* Support columns */}
                    <rect x="20" y="18" width="26" height="134" fill="#e2e8f0" stroke="#64748b" strokeWidth="1.5" />
                    <rect x="594" y="18" width="26" height="134" fill="#e2e8f0" stroke="#64748b" strokeWidth="1.5" />

                    {/* Confining 2d shading */}
                    {b.hasConfiningZone && (
                      <>
                        <rect x={beamX0} y={beamY0} width={zonePx} height={beamHpx} fill="#fef3c7" opacity="0.9" />
                        <rect x={beamX1 - zonePx} y={beamY0} width={zonePx} height={beamHpx} fill="#fef3c7" opacity="0.9" />
                      </>
                    )}

                    {/* Beam outline */}
                    <rect x={beamX0} y={beamY0} width={beamLenPx} height={beamHpx} fill={b.hasConfiningZone ? 'none' : '#f8fafc'} stroke="#1e293b" strokeWidth="2" />

                    {/* Stirrups */}
                    {stirrupTicks.map((st, idx) => (
                      <line
                        key={idx}
                        x1={st.x}
                        y1={beamY0 + 8}
                        x2={st.x}
                        y2={beamY1 - 8}
                        stroke={st.inConf ? '#b45309' : '#64748b'}
                        strokeWidth={st.inConf ? '1.3' : '1'}
                      />
                    ))}

                    {/* Top continuous + 90° downward anchorage hooks */}
                    <path d={`M 30 ${beamY0 + 44} L 30 ${beamY0 + 13} L 610 ${beamY0 + 13} L 610 ${beamY0 + 44}`} fill="none" stroke="#1e3a8a" strokeWidth="2.6" />
                    {/* Top extra @ supports (0.3L) */}
                    <line x1="34" y1={beamY0 + 18} x2={beamX0 + 0.3 * beamLenPx} y2={beamY0 + 18} stroke="#e11d48" strokeWidth="2" />
                    <line x1={beamX1 - 0.3 * beamLenPx} y1={beamY0 + 18} x2="606" y2={beamY0 + 18} stroke="#e11d48" strokeWidth="2" />

                    {/* Bottom continuous + 90° upward anchorage hooks */}
                    <path d={`M 34 ${beamY1 - 44} L 34 ${beamY1 - 13} L 606 ${beamY1 - 13} L 606 ${beamY1 - 44}`} fill="none" stroke="#1e3a8a" strokeWidth="2.8" />
                    {/* Bottom extra @ mid-span */}
                    <line x1={beamX0 + 0.15 * beamLenPx} y1={beamY1 - 18} x2={beamX1 - 0.15 * beamLenPx} y2={beamY1 - 18} stroke="#e11d48" strokeWidth="2" />

                    {/* Side-face longitudinal bars (D > 750 mm) */}
                    {sfYs.map((sy, idx) => (
                      <line key={`sf-${idx}`} x1={beamX0 + 6} y1={sy} x2={beamX1 - 6} y2={sy} stroke="#0f766e" strokeWidth="1.8" strokeDasharray="7,3" />
                    ))}

                    {/* Top & bottom bar callouts */}
                    <text x="320" y="18" fontSize="9" fill="#1e3a8a" fontWeight="bold" textAnchor="middle">
                      {b.topCount}-T{b.topDia} Top Continuous + Extra @ 0.3L Supports
                    </text>
                    <text x="320" y="31" fontSize="7.8" fill="#b45309" fontWeight="bold" textAnchor="middle">
                      {b.hasConfiningZone
                        ? `Stirrups: ${b.stirrupLegs}L-T${b.stirrupDia} @ ${confSpMm} c/c (2d=${b.confZoneMm}mm ends) · @ ${b.stirrupSpacing} c/c (mid) · 135° hooks`
                        : `Stirrups: ${b.stirrupLegs}L-T${b.stirrupDia} @ ${b.stirrupSpacing} c/c (135° hooks)`}
                    </text>

                    {/* Anchorage labels */}
                    <text x="52" y={beamY0 + 36} fontSize="7.2" fill="#1e3a8a" fontWeight="bold" style={{ paintOrder: 'stroke' }} stroke="#ffffff" strokeWidth="3.5" strokeLinejoin="round">Ld - 2d (90° bend)</text>
                    <text x="588" y={beamY1 - 28} fontSize="7.2" fill="#1e3a8a" fontWeight="bold" textAnchor="end" style={{ paintOrder: 'stroke' }} stroke="#ffffff" strokeWidth="3.5" strokeLinejoin="round">Ld - 2d (90° bend)</text>

                    {b.hasSideFace && (
                      <text x="320" y={beamY0 + beamHpx / 2 + 3} fontSize="8" fill="#0f766e" fontWeight="bold" textAnchor="middle" style={{ paintOrder: 'stroke' }} stroke="#ffffff" strokeWidth="3.5" strokeLinejoin="round">
                        SF: {b.sfTotalCount}-T{b.sfDia} ({b.sfBarsPerFace}/face @ {b.sfSpacingMm} c/c)
                      </text>
                    )}

                    {/* 2d bracket dimensions */}
                    {b.hasConfiningZone && (
                      <>
                        <line x1={beamX0} y1={beamY1 + 16} x2={beamX0 + zonePx} y2={beamY1 + 16} stroke="#b45309" strokeWidth="1.2" />
                        <line x1={beamX0} y1={beamY1 + 11} x2={beamX0} y2={beamY1 + 21} stroke="#b45309" strokeWidth="1" />
                        <line x1={beamX0 + zonePx} y1={beamY1 + 11} x2={beamX0 + zonePx} y2={beamY1 + 21} stroke="#b45309" strokeWidth="1" />
                        <text x={beamX0 + zonePx / 2} y={beamY1 + 27} fontSize="7.8" fill="#92400e" fontWeight="bold" textAnchor="middle">
                          2d = {b.confZoneMm} mm
                        </text>

                        <line x1={beamX1 - zonePx} y1={beamY1 + 16} x2={beamX1} y2={beamY1 + 16} stroke="#b45309" strokeWidth="1.2" />
                        <line x1={beamX1 - zonePx} y1={beamY1 + 11} x2={beamX1 - zonePx} y2={beamY1 + 21} stroke="#b45309" strokeWidth="1" />
                        <line x1={beamX1} y1={beamY1 + 11} x2={beamX1} y2={beamY1 + 21} stroke="#b45309" strokeWidth="1" />
                        <text x={beamX1 - zonePx / 2} y={beamY1 + 27} fontSize="7.8" fill="#92400e" fontWeight="bold" textAnchor="middle">
                          2d = {b.confZoneMm} mm
                        </text>
                      </>
                    )}

                    <text x="320" y={beamY1 + 40} fontSize="8.8" fill="#1e3a8a" fontWeight="bold" textAnchor="middle">
                      {b.botCount}-T{b.botDia} Bottom Continuous + Extra @ Mid (Span L = {(b.L / 1000).toFixed(2)} m)
                    </text>
                    <text x="320" y="187" fontSize="7.4" fill="#475569" textAnchor="middle">
                      Clear Cover = {b.cover} mm · End Hook: 90° bend deduction 2d (IS 2502 Table II) · Anchorage ≈ {b.ldAnchorMm} mm ({b.ldMult.toFixed(1)}d - 2d)
                    </text>
                  </svg>
                </div>

                <div className="flex gap-6 items-start justify-center flex-wrap">
                  <svg width="240" height="235" viewBox="0 0 240 235" className="bg-white border border-slate-300 shadow-sm shrink-0 max-w-full h-auto">
                    <rect x={sx0} y={sy0} width={secW} height={secH} fill="#f8fafc" stroke="#1e293b" strokeWidth="2" />
                    <rect x={stX} y={stY} width={stW} height={stH} rx="3" fill="none" stroke="#b45309" strokeWidth="1.8" />
                    {renderLayoutInnerTiesSvg(beamLayout.innerTies, bmMapX, bmMapY)}
                    {/* 135° stirrup hooks */}
                    <line x1={stX + 1} y1={stY + 3} x2={stX + 11} y2={stY + 13} stroke="#b45309" strokeWidth="1.8" />
                    <line x1={stX + 3} y1={stY + 1} x2={stX + 13} y2={stY + 11} stroke="#b45309" strokeWidth="1.8" />

                    {beamLayout.topBars.map((bar, idx) => (
                      <circle key={`bt-${idx}`} cx={bmMapX(bar.xMm)} cy={bmMapY(bar.yMm)} r="3.6" fill="#1e3a8a" stroke="#fff" strokeWidth="0.5" />
                    ))}
                    {beamLayout.botBars.map((bar, idx) => (
                      <circle key={`bb-${idx}`} cx={bmMapX(bar.xMm)} cy={bmMapY(bar.yMm)} r="4.0" fill="#1e3a8a" stroke="#fff" strokeWidth="0.5" />
                    ))}

                    {/* Side-face bars on both web faces */}
                    {sfSecYs.map((sy, idx) => (
                      <g key={`sec-sf-${idx}`}>
                        <circle cx={stX + 5} cy={sy} r="3.4" fill="#0f766e" stroke="#fff" strokeWidth="0.6" />
                        <circle cx={stX + stW - 5} cy={sy} r="3.4" fill="#0f766e" stroke="#fff" strokeWidth="0.6" />
                      </g>
                    ))}

                    <text x={sx0 + secW / 2} y={sy0 - 6} fontSize="7.5" fill="#475569" fontWeight="bold" textAnchor="middle">
                      B = {b.B} mm (c={b.cover}mm)
                    </text>
                    <text x={sx0 + secW + 12} y={sy0 + secH / 2} fontSize="8" fill="#334155" fontWeight="bold" textAnchor="middle" transform={`rotate(-90 ${sx0 + secW + 12} ${sy0 + secH / 2})`}>
                      D = {b.D} mm
                    </text>
                    <text x="120" y="212" fontSize="7.6" fill="#92400e" fontWeight="bold" textAnchor="middle">
                      135° seismic hooks · {b.stirrupLegs}-Legged ({b.stirrupConfig})
                    </text>
                    <text x="120" y="224" fontSize="7.8" fill="#1e293b" fontWeight="bold" textAnchor="middle">
                      SECTION ({b.B}×{b.D} mm){b.hasSideFace ? ' · Side-Face' : ''}
                    </text>
                  </svg>

                  <div className="w-[290px] bg-white border border-slate-200 rounded p-2.5 text-[9px] text-slate-700 space-y-1.5 shadow-sm">
                    <div className="font-bold text-[#004A99]">IS 456 / SP 16 / SP 34 / IS 13920 Detailing Notes</div>
                    <div>
                      <span className="font-semibold">b/D &amp; Steel % (SP 16):</span> {(b.B / Math.max(1, b.D)).toFixed(2)} · pt_min={(85 / Math.max(200, steelGrade)).toFixed(2)}% · pt_max={ductileIS13920 ? '2.50% (IS 13920)' : '4.00%'}
                    </div>
                    <div>
                      <span className="font-semibold">Bar Spacing (Cl. 26.3.2):</span>{' '}
                      {(() => {
                        const maxD = Math.max(b.topDia, b.botDia);
                        const minClear = Math.max(maxD, 25);
                        const avail = Math.max(0, b.B - 2 * b.cover - 2 * b.stirrupDia);
                        const perLayer = Math.max(1, Math.floor((avail + minClear) / (maxD + minClear)));
                        const layers = Math.ceil(Math.max(b.topCount, b.botCount) / perLayer);
                        return `${perLayer}/layer (max ${layers} layer${layers > 1 ? 's' : ''}, min clr ${minClear} mm)`;
                      })()}
                    </div>
                    <div>
                      <span className="font-semibold">Anchorage (Cl. 26.2.1):</span> Ld - 2d (90° bend) ≈ {b.ldAnchorMm} mm each end
                      {(b.topLdFormula || b.botLdFormula) && (
                        <div className="text-[8px] text-slate-500 mt-0.5 break-words">{b.topLdFormula || b.botLdFormula}</div>
                      )}
                    </div>
                    <div>
                      <span className="font-semibold">SP 34 Curtailment:</span> Top extra 0.30L ({Math.round(0.30 * b.L)} mm) · Bot cutoff 0.15L ({Math.round(0.15 * b.L)} mm) from support
                    </div>
                    <div>
                      <span className="font-semibold">Stirrup Config:</span> <span className="font-bold text-indigo-800">{b.stirrupLayoutDesc}</span>
                    </div>
                    <div>
                      <span className="font-semibold">Selection Basis:</span> {b.stirrupReason}
                    </div>
                    <div>
                      <span className="font-semibold">Stirrups (135° hooks, 8d ≥ 75 mm):</span>{' '}
                      {b.hasConfiningZone
                        ? `${b.stirrupLegs}L-T${b.stirrupDia} @ ${confSpMm} c/c (2d=${b.confZoneMm} mm ends), @ ${b.stirrupSpacing} c/c (mid)`
                        : `${b.stirrupLegs}L-T${b.stirrupDia} @ ${b.stirrupSpacing} c/c (uniform)`}
                      {` · leg pitch ~${b.stirrupUnsupportedLegMm} mm${b.stirrupCutLengthM ? ` · Cut ${b.stirrupCutLengthM.toFixed(2)} m/set` : ''}`}
                    </div>
                    {b.hasSideFace && (
                      <div className="text-teal-800 bg-teal-50 border border-teal-200 rounded px-2 py-1">
                        <span className="font-bold">Side-Face ({b.sideFaceClause}):</span> {b.sfTotalCount}-T{b.sfDia} ({b.sfBarsPerFace}/face @ {b.sfSpacingMm} mm c/c ≤ 300 mm; 0.1% b·D).
                      </div>
                    )}
                    <div><span className="font-semibold">Effective Depth d:</span> {b.dEffMm} mm · Cover: {b.cover} mm</div>
                  </div>
                </div>
              </div>
            );
          })()}

          {selectedMemberType === 'ShearWall' && shearWallDesigns.length > 0 && (
            <ShearWallDetailing
              shearWallDesigns={shearWallDesigns}
              title="Shear Wall Design & Detailing (IS 13920:2016 Cl. 10)"
            />
          )}

          {selectedMemberType === 'Steel' && currentSteel && (
            <div className="h-full flex flex-col items-center justify-start w-full gap-4 overflow-auto py-2">
              <div className="w-full flex items-center justify-between border-b border-slate-200 pb-2 px-1">
                <div>
                  <h4 className="font-bold text-[11px] text-[#004A99]">
                    {currentSteel.id} ({currentSteel.type.toUpperCase()}) — {currentSteel.section.name} (Fe{currentSteel.fy} / Fu={currentSteel.fu} MPa)
                  </h4>
                  <p className="text-[9px] text-slate-600">
                    L = {currentSteel.L_m.toFixed(2)} m · Unit Wt = {currentSteel.unitWeightKgM} kg/m · Total = {currentSteel.steelWeightKg} kg · Paint Area = {currentSteel.paintAreaM2} m²
                  </p>
                </div>
                {currentSteel.design && (
                  <span className={`px-2 py-0.5 rounded text-[9px] font-bold ${currentSteel.design.status === 'Pass' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
                    U.C. = {(currentSteel.design.ratio * 100).toFixed(1)}% ({currentSteel.design.status})
                  </span>
                )}
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 w-full">
                {/* 1. True-to-Shape Steel Cross Section */}
                <div className="bg-white border border-slate-300 rounded p-2.5 flex flex-col items-center shadow-sm">
                  <h5 className="font-bold text-[10px] mb-1 text-slate-700 uppercase">Cross-Section Profile</h5>
                  <svg viewBox="0 0 220 195" className="w-full max-w-[220px] h-auto bg-slate-50 border border-slate-200">
                    {(() => {
                      const scale = Math.min(95 / Math.max(40, currentSteel.bMm), 120 / Math.max(40, currentSteel.hMm));
                      const w = Math.max(24, currentSteel.bMm * scale);
                      const h = Math.max(24, currentSteel.hMm * scale);
                      const tw = Math.max(4, currentSteel.twMm * scale);
                      const tf = Math.max(4, currentSteel.tfMm * scale);
                      const x0 = (220 - w) / 2;
                      const y0 = (165 - h) / 2;
                      const sh = currentSteel.section.shape;
                      if (sh === 'HollowCirc') {
                        const r = h / 2;
                        const ri = Math.max(4, r - tw);
                        return (
                          <>
                            <circle cx="110" cy="82.5" r={r} fill="#0284c7" fillOpacity="0.25" stroke="#0f172a" strokeWidth="2" />
                            <circle cx="110" cy="82.5" r={ri} fill="#f8fafc" stroke="#0f172a" strokeWidth="1.5" />
                          </>
                        );
                      }
                      if (sh === 'HollowRect') {
                        return (
                          <>
                            <rect x={x0} y={y0} width={w} height={h} fill="#0284c7" fillOpacity="0.25" stroke="#0f172a" strokeWidth="2" />
                            <rect x={x0 + tw} y={y0 + tw} width={Math.max(6, w - 2 * tw)} height={Math.max(6, h - 2 * tw)} fill="#f8fafc" stroke="#0f172a" strokeWidth="1.5" />
                          </>
                        );
                      }
                      if (sh === 'Channel') {
                        const dPath = `M ${x0} ${y0} H ${x0 + w} V ${y0 + tf} H ${x0 + tw} V ${y0 + h - tf} H ${x0 + w} V ${y0 + h} H ${x0} Z`;
                        return <path d={dPath} fill="#0284c7" fillOpacity="0.3" stroke="#0f172a" strokeWidth="1.8" />;
                      }
                      if (sh === 'Angle') {
                        const dPath = `M ${x0} ${y0} H ${x0 + tw} V ${y0 + h - tf} H ${x0 + w} V ${y0 + h} H ${x0} Z`;
                        return <path d={dPath} fill="#0284c7" fillOpacity="0.3" stroke="#0f172a" strokeWidth="1.8" />;
                      }
                      // Default I-Shape
                      const cx = 110;
                      const dPath = `M ${x0} ${y0} H ${x0 + w} V ${y0 + tf} H ${cx + tw / 2} V ${y0 + h - tf} H ${x0 + w} V ${y0 + h} H ${x0} V ${y0 + h - tf} H ${cx - tw / 2} V ${y0 + tf} H ${x0} Z`;
                      return <path d={dPath} fill="#0284c7" fillOpacity="0.3" stroke="#0f172a" strokeWidth="1.8" />;
                    })()}
                    <text x="110" y="180" fontSize="8" fill="#1e293b" textAnchor="middle" fontWeight="bold">
                      {currentSteel.hMm} × {currentSteel.bMm} mm (tw={currentSteel.twMm}, tf={currentSteel.tfMm})
                    </text>
                  </svg>
                  <div className="mt-1.5 text-[8.5px] text-slate-600 text-center space-y-0.5">
                    <div>A = {(currentSteel.props.A * 1e4).toFixed(1)} cm² · Iz = {(currentSteel.props.Iz * 1e8).toFixed(0)} cm⁴</div>
                    {currentSteel.design?.steelDetail && (
                      <div className="font-bold text-[#004A99]">
                        {currentSteel.design.steelDetail.sectionClass} · Curve {currentSteel.design.steelDetail.bucklingClassZ}/{currentSteel.design.steelDetail.bucklingClassY}
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. End-Plate / Shear Connection Detail */}
                <div className="bg-white border border-slate-300 rounded p-2.5 flex flex-col items-center shadow-sm">
                  <h5 className="font-bold text-[10px] mb-1 text-slate-700 uppercase">
                    {currentSteel.type === 'Brace' ? 'Gusset Bolted Splice' : 'Bolted End-Plate Connection'}
                  </h5>
                  <svg viewBox="0 0 220 195" className="w-full max-w-[220px] h-auto bg-slate-50 border border-slate-200">
                    {/* Supporting Column */}
                    <rect x="44" y="20" width="28" height="145" fill="#cbd5e1" stroke="#334155" strokeWidth="1.5" />
                    {/* End plate / gusset */}
                    <rect x="72" y="34" width="10" height="115" fill="#3b82f6" fillOpacity="0.45" stroke="#1e3a8a" strokeWidth="1.5" />
                    {/* Incoming steel beam/brace */}
                    <rect x="82" y="45" width="95" height="90" fill="#94a3b8" fillOpacity="0.35" stroke="#0f172a" strokeWidth="1.5" />
                    <line x1="82" y1="56" x2="177" y2="56" stroke="#334155" strokeWidth="1.5" />
                    <line x1="82" y1="124" x2="177" y2="124" stroke="#334155" strokeWidth="1.5" />
                    {/* HSFG Bolts */}
                    {Array.from({ length: currentSteel.boltRows }).map((_, idx) => {
                      const by = 52 + idx * (74 / Math.max(1, currentSteel.boltRows - 1));
                      return (
                        <g key={idx}>
                          <line x1="60" y1={by} x2="90" y2={by} stroke="#dc2626" strokeWidth="2.5" />
                          <rect x="57" y={by - 3} width="4" height="6" fill="#991b1b" />
                          <rect x="88" y={by - 3} width="4" height="6" fill="#991b1b" />
                        </g>
                      );
                    })}
                    {/* Fillet weld callout */}
                    <path d="M 82 45 L 88 45 L 82 39 Z" fill="#f59e0b" />
                    <text x="110" y="180" fontSize="8" fill="#1e293b" textAnchor="middle" fontWeight="bold">
                      {currentSteel.boltRows * 2}-M{currentSteel.boltDia} Gr 8.8 HSFG · {currentSteel.endPlateThickMm}mm Plate
                    </text>
                  </svg>
                  <div className="mt-1.5 text-[8.5px] text-slate-600 text-center space-y-0.5">
                    <div>End Plate: {currentSteel.hMm + 40}×{Math.max(currentSteel.bMm + 30, 150)}×{currentSteel.endPlateThickMm} mm</div>
                    <div>Shop/Field Weld: {currentSteel.weldSizeMm} mm E70XX Fillet</div>
                  </div>
                </div>

                {/* 3. Column Base Plate & Anchor Bolts */}
                <div className="bg-white border border-slate-300 rounded p-2.5 flex flex-col items-center shadow-sm">
                  <h5 className="font-bold text-[10px] mb-1 text-slate-700 uppercase">Base Plate &amp; Anchor Plan</h5>
                  <svg viewBox="0 0 220 195" className="w-full max-w-[220px] h-auto bg-slate-50 border border-slate-200">
                    {/* Pedestal outline */}
                    <rect x="45" y="18" width="130" height="140" fill="#f1f5f9" stroke="#64748b" strokeWidth="1" strokeDasharray="4,3" />
                    {/* Steel Base Plate */}
                    <rect x="57" y="30" width="106" height="116" fill="#e2e8f0" stroke="#0f172a" strokeWidth="2" />
                    {/* Column footprint */}
                    <rect x="80" y="46" width="60" height="8" fill="#0284c7" stroke="#0f172a" strokeWidth="1" />
                    <rect x="80" y="122" width="60" height="8" fill="#0284c7" stroke="#0f172a" strokeWidth="1" />
                    <rect x="106" y="54" width="8" height="68" fill="#0284c7" stroke="#0f172a" strokeWidth="1" />
                    {/* Anchor bolts */}
                    {[
                      [67, 40],
                      [153, 40],
                      [67, 136],
                      [153, 136],
                    ].map(([cx, cy], idx) => (
                      <g key={idx}>
                        <circle cx={cx} cy={cy} r="5" fill="#dc2626" fillOpacity="0.2" stroke="#dc2626" strokeWidth="1.5" />
                        <circle cx={cx} cy={cy} r="2" fill="#991b1b" />
                      </g>
                    ))}
                    <text x="110" y="180" fontSize="8" fill="#1e293b" textAnchor="middle" fontWeight="bold">
                      BP {currentSteel.bpLengthMm}×{currentSteel.bpWidthMm}×{currentSteel.bpThickMm}mm · 4-M{currentSteel.boltDia} Gr 8.8
                    </text>
                  </svg>
                  <div className="mt-1.5 text-[8.5px] text-slate-600 text-center space-y-0.5">
                    <div>Non-Shrink Grout: 25mm under BP (IS 800 Cl. 7.4)</div>
                    <div>Anchor Embedment: L-Hook 450 mm into Pedestal</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {selectedMemberType === 'Slab' && (() => {
            const shortS = slabDesign ? slabDesign.shortSpan : Math.min(slabLx, slabLy);
            const longS = slabDesign ? slabDesign.longSpan : Math.max(slabLx, slabLy);
            const effSlabD = slabDesign ? slabDesign.thicknessMm : slabThickness;
            const isTwoWay = slabDesign ? slabDesign.isTwoWay : longS / Math.max(0.5, shortS) <= 2;
            const slabCoverMm = slabDesign ? slabDesign.clearCoverMm : 20;
            const slabBarRow = bbsRows.find((r) => r.member.startsWith('Slab Panels') || r.member.startsWith('Slab '));
            const torsRow = bbsRows.find((r) => r.member.toLowerCase().includes('torsion'));
            const slabBarDia = slabDesign ? slabDesign.rebarDia : (slabBarRow?.dia || 10);
            const crankHeightMm = Math.max(40, effSlabD - 2 * slabCoverMm - slabBarDia);
            const crankExtraMm = 0.42 * crankHeightMm;
            const lTorsM = Math.max(0.3, 0.2 * shortS);
            const discCornersCount = slabDesign ? (slabDesign.torsionCornersCount ?? 0) : (isTwoWay ? 4 : 0);
            const torsLabel = torsRow ? `T${torsRow.dia} ${torsRow.spacingOrCount}` : `0.75·Ast_x over ${(lTorsM * 1000).toFixed(0)}×${(lTorsM * 1000).toFixed(0)} mm`;
            const slabLdMm = Math.round(getIS456LdM(slabBarDia, getConcreteGrade(), steelGrade, false) * 1000);

            const planMax = Math.max(shortS, longS, 0.5);
            const pW = Math.max(120, Math.round((longS / planMax) * 240));
            const pH = Math.max(100, Math.round((shortS / planMax) * 180));
            const px0 = Math.round((380 - pW) / 2);
            const py0 = Math.round((230 - pH) / 2);
            const matW = Math.min(pW * 0.34, Math.max(28, (lTorsM / Math.max(0.5, longS)) * pW));
            const matH = Math.min(pH * 0.34, Math.max(28, (lTorsM / Math.max(0.5, shortS)) * pH));
            const allCorners = [
              { x: px0, y: py0 },
              { x: px0 + pW - matW, y: py0 },
              { x: px0, y: py0 + pH - matH },
              { x: px0 + pW - matW, y: py0 + pH - matH },
            ];
            const corners = allCorners.slice(0, Math.min(4, Math.max(0, discCornersCount)));

            return (
              <div className="w-full flex flex-col items-center justify-start gap-4 py-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <h4 className="font-bold text-[11px] text-[#004A99]">
                    TYPICAL SLAB PANEL DETAILING (IS 456:2000 / SP 16 / SP 34)
                  </h4>
                  <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-rose-50 text-rose-800 border border-rose-200">
                    Crank Allowance: 0.42·(D - 2c - Ø) = {crankExtraMm.toFixed(1)} mm/crank
                  </span>
                  {slabDesign && (
                    <span className="px-2 py-0.5 rounded text-[9px] font-bold bg-sky-50 text-sky-900 border border-sky-200">
                      {SLAB_EDGE_CONDITION_LABELS[slabDesign.edgeCondition]}
                    </span>
                  )}
                </div>

                {slabDesign && (
                  <div className="w-full max-w-2xl bg-sky-50/70 border border-sky-200 rounded px-3 py-2 grid grid-cols-2 md:grid-cols-4 gap-2 text-[9px] font-mono">
                    <div><span className="text-slate-500 block font-sans">Short Bot / Top</span><strong>T{slabDesign.rebarDia}@{slabDesign.spacingMainX} / @{slabDesign.spacingTopX}</strong></div>
                    <div><span className="text-slate-500 block font-sans">{isTwoWay ? 'Long Bot / Top' : 'Dist. Steel'}</span><strong>T{slabDesign.distBarDia}@{slabDesign.spacingMainY}{isTwoWay ? ` / @${slabDesign.spacingTopY}` : ''}</strong></div>
                    <div><span className="text-slate-500 block font-sans">Cover / Max Bar</span><strong className={slabDesign.barDiaPass ? 'text-emerald-700' : 'text-red-600'}>{slabDesign.clearCoverMm}mm / ≤{slabDesign.maxAllowedBarDiaMm.toFixed(1)}mm</strong></div>
                    <div><span className="text-slate-500 block font-sans">Shear / L/d / Ld</span><strong className={!slabDesign.designFail && slabDesign.deflectionPass ? 'text-emerald-700' : 'text-amber-700'}>{slabDesign.shearStressMPa.toFixed(2)}/{slabDesign.shearAllowMPa.toFixed(2)} · {slabDesign.actualL_d.toFixed(1)}/{slabDesign.limitL_d} · {slabLdMm}mm</strong></div>
                  </div>
                )}

                <div className="w-full flex flex-col items-center">
                  <h5 className="font-bold text-[10px] mb-1.5 text-slate-700">
                    SECTION ALONG SHORT SPAN (Lx = {shortS.toFixed(2)} m, D = {effSlabD} mm, c = {slabCoverMm} mm)
                  </h5>
                  <svg width="100%" height="155" viewBox="0 0 600 155" className="bg-white border border-slate-300 shadow-sm max-w-2xl h-auto" preserveAspectRatio="xMidYMid meet">
                    <rect x="20" y="50" width="560" height="40" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                    <line x1="20" y1="50" x2="20" y2="112" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                    <line x1="580" y1="50" x2="580" y2="112" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                    <line x1="25" y1="80" x2="575" y2="80" stroke="#1e3a8a" strokeWidth="2" />
                    <path d="M 25 60 L 110 60 L 130 80 L 470 80 L 490 60 L 575 60" fill="none" stroke="#e11d48" strokeWidth="2.2" />
                    {Array.from({ length: 25 }).map((_, i) => (
                      <circle key={i} cx={50 + i * (500 / 24)} cy="75" r="2.8" fill="#166534" />
                    ))}
                    <text x="300" y="25" fontSize="9.5" fill="#1e293b" fontWeight="bold" textAnchor="middle">
                      Main Bars (Straight &amp; 45° Cranked Alternately — SP 34)
                    </text>
                    <text x="300" y="40" fontSize="8.5" fill="#be123c" fontWeight="bold" textAnchor="middle">
                      0.42·(D - 2c - Ø) = 0.42×({effSlabD} - {2 * slabCoverMm} - {slabBarDia}) = {crankExtraMm.toFixed(1)} mm/bend (2× = {(2 * crankExtraMm).toFixed(1)} mm)
                    </text>
                    <text x="120" y="106" fontSize="8" fill="#be123c" fontWeight="bold" textAnchor="middle">45° crank</text>
                    <text x="300" y="122" fontSize="9" fill="#166534" fontWeight="bold" textAnchor="middle">
                      Distribution / Transverse Bars (Ld = {slabLdMm} mm)
                    </text>
                  </svg>
                </div>

                <div className="w-full flex flex-col items-center">
                  <h5 className="font-bold text-[10px] mb-1.5 text-slate-700">
                    SECTION ALONG LONG SPAN (Ly = {longS.toFixed(2)} m) {isTwoWay ? '(Two-Way Slab)' : '(One-Way Slab)'}
                  </h5>
                  <svg width="100%" height="150" viewBox="0 0 600 150" className="bg-white border border-slate-300 shadow-sm max-w-2xl h-auto" preserveAspectRatio="xMidYMid meet">
                    <rect x="20" y="50" width="560" height="40" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                    <line x1="20" y1="50" x2="20" y2="110" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                    <line x1="580" y1="50" x2="580" y2="110" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                    {isTwoWay ? (
                      <>
                        <line x1="25" y1="76" x2="575" y2="76" stroke="#166534" strokeWidth="2" />
                        <path d="M 25 60 L 110 60 L 130 76 L 470 76 L 490 60 L 575 60" fill="none" stroke="#059669" strokeWidth="2" />
                        {Array.from({ length: 25 }).map((_, i) => (
                          <circle key={i} cx={50 + i * (500 / 24)} cy="80" r="2.8" fill="#1e3a8a" />
                        ))}
                        <text x="300" y="32" fontSize="9.2" fill="#166534" fontWeight="bold" textAnchor="middle">
                          Main Bars Ly (Straight &amp; Cranked, +0.42·(D-2c-Ø) per bend)
                        </text>
                        <text x="300" y="118" fontSize="9" fill="#1e3a8a" fontWeight="bold" textAnchor="middle">
                          Main Bars Lx (Transverse Bottom Layer)
                        </text>
                      </>
                    ) : (
                      <>
                        <line x1="25" y1="80" x2="575" y2="80" stroke="#166534" strokeWidth="2" />
                        {Array.from({ length: 25 }).map((_, i) => (
                          <circle key={i} cx={50 + i * (500 / 24)} cy="76" r="2.8" fill="#1e3a8a" />
                        ))}
                        <text x="300" y="36" fontSize="9.5" fill="#166534" fontWeight="bold" textAnchor="middle">
                          Distribution Bars (Straight)
                        </text>
                        <text x="300" y="118" fontSize="9" fill="#1e3a8a" fontWeight="bold" textAnchor="middle">
                          Main Bars Lx (Transverse)
                        </text>
                      </>
                    )}
                  </svg>
                </div>

                {isTwoWay && (
                  <div className="w-full flex flex-col items-center">
                    <h5 className="font-bold text-[10px] mb-1.5 text-slate-700">
                      PLAN — CORNER TORSION MESH (IS 456:2000 ANNEX D-1.8)
                    </h5>
                    <svg width="380" height="255" viewBox="0 0 380 255" className="bg-white border border-slate-300 shadow-sm max-w-full h-auto" preserveAspectRatio="xMidYMid meet">
                      <rect x={px0} y={py0} width={pW} height={pH} fill="#f8fafc" stroke="#1e293b" strokeWidth="2" />
                      {/* Centerlines */}
                      <line x1={px0} y1={py0 + pH / 2} x2={px0 + pW} y2={py0 + pH / 2} stroke="#94a3b8" strokeWidth="1" strokeDasharray="4,4" />
                      <line x1={px0 + pW / 2} y1={py0} x2={px0 + pW / 2} y2={py0 + pH} stroke="#94a3b8" strokeWidth="1" strokeDasharray="4,4" />

                      {/* 4 corner torsion mats */}
                      {corners.map((c, idx) => (
                        <g key={idx}>
                          <rect x={c.x} y={c.y} width={matW} height={matH} fill="#ffe4e6" fillOpacity="0.85" stroke="#be123c" strokeWidth="1.4" />
                          {Array.from({ length: 4 }).map((_, k) => {
                            const frac = (k + 1) / 5;
                            return (
                              <g key={k}>
                                <line x1={c.x + 2} y1={c.y + frac * matH} x2={c.x + matW - 2} y2={c.y + frac * matH} stroke="#be123c" strokeWidth="0.9" />
                                <line x1={c.x + frac * matW} y1={c.y + 2} x2={c.x + frac * matW} y2={c.y + matH - 2} stroke="#be123c" strokeWidth="0.9" />
                              </g>
                            );
                          })}
                        </g>
                      ))}

                      {/* Corner mat dimensions (top-left mat) */}
                      <line x1={px0} y1={py0 - 10} x2={px0 + matW} y2={py0 - 10} stroke="#be123c" strokeWidth="1.1" />
                      <line x1={px0} y1={py0 - 14} x2={px0} y2={py0 - 6} stroke="#be123c" strokeWidth="1" />
                      <line x1={px0 + matW} y1={py0 - 14} x2={px0 + matW} y2={py0 - 6} stroke="#be123c" strokeWidth="1" />
                      <text x={px0 + matW / 2} y={py0 - 14} fontSize="7.4" fill="#be123c" fontWeight="bold" textAnchor="middle">
                        0.2·Lx ({(lTorsM * 1000).toFixed(0)})
                      </text>

                      {/* Panel dimensions */}
                      <text x={px0 + pW / 2} y={py0 + pH + 14} fontSize="8.5" fill="#334155" fontWeight="bold" textAnchor="middle">
                        Ly = {longS.toFixed(2)} m
                      </text>
                      <text x={px0 - 12} y={py0 + pH / 2} fontSize="8.5" fill="#334155" fontWeight="bold" textAnchor="middle" transform={`rotate(-90 ${px0 - 12} ${py0 + pH / 2})`}>
                        Lx = {shortS.toFixed(2)} m
                      </text>
                      <text x={px0 + pW / 2} y={py0 + pH / 2 + 3} fontSize="8" fill="#475569" fontWeight="bold" textAnchor="middle">
                        {discCornersCount > 0 ? `${discCornersCount} Disc. Corner(s) · Top & Bot Mat` : '0 Disc. Corners (No Torsion Mesh)'}
                      </text>
                      <text x="190" y="242" fontSize="8" fill="#be123c" fontWeight="bold" textAnchor="middle">
                        IS 456 Annex D-1.8: 0.75·Ast_x ({torsLabel})
                      </text>
                    </svg>
                  </div>
                )}
              </div>
            );
          })()}

          {selectedMemberType === 'Foundation' && (() => {
            const pccMarginM = 0.15;
            const totalPlanLenM = footingLenM + 2 * pccMarginM;
            const totalPlanWidM = footingWidM + 2 * pccMarginM;
            const planScale = Math.min(186 / Math.max(0.5, totalPlanLenM), 186 / Math.max(0.5, totalPlanWidM));
            const rectW = Math.max(70, Math.round(footingLenM * planScale));
            const rectH = Math.max(70, Math.round(footingWidM * planScale));
            const pccPx = Math.max(7, Math.round(pccMarginM * planScale));
            const x0 = Math.round((280 - rectW) / 2);
            const y0 = Math.round((265 - rectH) / 2);

            const colPxW = Math.max(12, Math.min(rectW * 0.45, Math.round(fdnColDepM * planScale)));
            const colPxH = Math.max(12, Math.min(rectH * 0.45, Math.round(fdnColWidM * planScale)));
            const cx0 = Math.round(x0 + (rectW - colPxW) / 2);
            const cy0 = Math.round(y0 + (rectH - colPxH) / 2);

            const drawMeshLinesY = Math.min(20, fdnBarsAlongL); // lines parallel to L (spaced across B)
            const drawMeshLinesX = Math.min(20, fdnBarsAlongB); // lines parallel to B (spaced across L)
            const elevDots = Math.min(22, fdnBarsAlongB);

            const elevScaleW = 280 / Math.max(0.5, totalPlanLenM);
            const eFootingW = Math.max(150, Math.min(270, footingLenM * elevScaleW));
            const ePccPad = Math.max(14, Math.min(24, pccMarginM * elevScaleW));
            const eX0 = Math.round((470 - eFootingW) / 2);
            const eX1 = eX0 + eFootingW;
            const eColW = Math.max(24, Math.min(eFootingW * 0.36, fdnColDepM * elevScaleW));
            const eColX0 = 235 - eColW / 2;
            const eColX1 = 235 + eColW / 2;
            const eBaseY = 200;
            const eEdgeH = fdnDepthMm >= 300 ? 28 : 48;
            const eTopY = fdnDepthMm >= 300 ? 124 : eBaseY - eEdgeH;

            // Central band geometry (Cl. 34.3.1)
            const bandHorizontal = footingWidM > footingLenM;
            const bandSizePx = bandHorizontal
              ? Math.min(rectH, Math.round(footingLenM * planScale))
              : Math.min(rectW, Math.round(footingWidM * planScale));
            const bandStartPx = bandHorizontal
              ? y0 + (rectH - bandSizePx) / 2
              : x0 + (rectW - bandSizePx) / 2;

            const svgDowelLayout = getDetailingBarLayout({
              kind: 'Column',
              bMm: Math.round(fdnColDepM * 1000),
              hMm: Math.round(fdnColWidM * 1000),
              coverMm: clearCoverColumn,
              tieDiaMm: supportedColData?.tieDia ?? 8,
              mainBarDiaMm: fdnStarterDia,
              totalCount: fdnStarterCount,
              isCircular: supportedColData?.isCircular,
              stirrupLegs: supportedColData?.stirrupLegs ?? 2,
            });
            const dowelDots = svgDowelLayout.bars.map((bar) => ({
              x: cx0 + (bar.xMm / Math.max(1, svgDowelLayout.bMm)) * colPxW,
              y: cy0 + (bar.yMm / Math.max(1, svgDowelLayout.hMm)) * colPxH,
            }));

            return (
              <div className="w-full flex flex-col items-center justify-start gap-4 py-2">
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <h4 className="font-bold text-[11px] text-[#004A99]">
                    {fdnReport.selectedType.toUpperCase()} FOUNDATION DETAILING (IS 456 / SP 34) — {(footingLenM * 1000).toFixed(0)} × {(footingWidM * 1000).toFixed(0)} × {fdnDepthMm} mm
                  </h4>
                  <span className={`px-2 py-0.5 rounded text-[9px] font-bold border ${fdnEdgeCheckPass ? 'bg-emerald-50 text-emerald-800 border-emerald-300' : 'bg-red-50 text-red-700 border-red-300'}`}>
                    {fdnIsSlopedPad ? 'Edge D' : 'Depth'}={fdnEdgeMm} mm {fdnEdgeCheckPass ? `≥ ${fdnMinEdgeReqMm} mm ✓` : `< ${fdnMinEdgeReqMm} mm ✕`} (Cl. 34.1.2)
                  </span>
                </div>

                {activeFdnSummary && (
                  <div className={`w-full max-w-3xl border rounded px-3 py-2 text-[9.5px] text-slate-800 shadow-sm space-y-1.5 ${syncedFoundationOverride?.designStatus === 'FAIL' ? 'bg-rose-50 border-rose-300' : 'bg-blue-50 border-blue-200'}`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <div className="font-bold text-[#004A99] uppercase tracking-wide">
                          {syncedFoundationOverride?.foundationTypeLabel || activeFdnSummary.label}
                        </div>
                        <div className="text-[8.5px] font-semibold text-slate-600">
                          {syncedFoundationOverride
                            ? syncedFoundationOverride.isManualEdit
                              ? 'Synced from Foundation Studio — Manual Priority'
                              : 'Synced from Foundation Studio — Optimized'
                            : 'Foundation Studio Active Design'}
                        </div>
                      </div>
                      {syncedFoundationOverride?.designStatus && (
                        <span className={`px-2 py-0.5 rounded text-[9px] font-bold border ${syncedFoundationOverride.designStatus === 'PASS' ? 'bg-emerald-100 text-emerald-800 border-emerald-300' : 'bg-rose-100 text-rose-800 border-rose-300'}`}>
                          {syncedFoundationOverride.designStatus}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-x-4 gap-y-0.5">
                      <span><span className="font-semibold">Dims:</span> {activeFdnSummary.dimensionsText}</span>
                      <span><span className="font-semibold">Steel:</span> {activeFdnSummary.steelText}</span>
                    </div>
                    {syncedFoundationOverride?.keyDimensions && syncedFoundationOverride.keyDimensions.length > 0 && (
                      <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 pt-1">
                        {syncedFoundationOverride.keyDimensions.map((kd, idx) => (
                          <div key={idx} className="bg-white/90 border border-blue-100 rounded px-2 py-1">
                            <span className="text-[8px] text-slate-500 block">{kd.label}</span>
                            <span className="font-mono font-bold text-[9.5px]">{kd.value}</span>
                          </div>
                        ))}
                      </div>
                    )}
                    {syncedFoundationOverride?.designMetrics && (
                      <div className="flex flex-wrap gap-x-3 gap-y-0.5 text-[8.5px] font-mono text-slate-700">
                        {syncedFoundationOverride.designMetrics.concreteGrade && <span>M{syncedFoundationOverride.designMetrics.concreteGrade}</span>}
                        {syncedFoundationOverride.designMetrics.steelGrade && <span>Fe{syncedFoundationOverride.designMetrics.steelGrade}</span>}
                        {syncedFoundationOverride.designMetrics.sbcKPa !== undefined && <span>SBC {syncedFoundationOverride.designMetrics.sbcKPa} kPa</span>}
                        {syncedFoundationOverride.designMetrics.maxPressureKPa !== undefined && <span>Max q={syncedFoundationOverride.designMetrics.maxPressureKPa.toFixed(1)} kPa</span>}
                        {syncedFoundationOverride.designMetrics.maxSettlementMm !== undefined && <span>s={syncedFoundationOverride.designMetrics.maxSettlementMm.toFixed(1)} mm</span>}
                        {syncedFoundationOverride.designMetrics.punchingStressMPa !== undefined && (
                          <span>Punch={syncedFoundationOverride.designMetrics.punchingStressMPa.toFixed(2)}{syncedFoundationOverride.designMetrics.punchingLimitMPa !== undefined ? `/${syncedFoundationOverride.designMetrics.punchingLimitMPa.toFixed(2)}` : ''} MPa</span>
                        )}
                      </div>
                    )}
                    {syncedFoundationOverride?.pileSchedule && syncedFoundationOverride.pileSchedule.length > 0 && (
                      <div className="overflow-x-auto bg-white/90 border border-blue-100 rounded">
                        <table className="w-full text-[8.5px] font-mono text-left">
                          <thead className="bg-slate-100 text-slate-700">
                            <tr>
                              <th className="px-1.5 py-1">Group</th>
                              <th className="px-1.5 py-1 text-right">Piles</th>
                              <th className="px-1.5 py-1 text-right">Ø (mm)</th>
                              <th className="px-1.5 py-1 text-right">L (m)</th>
                              <th className="px-1.5 py-1">Cap (m)</th>
                              <th className="px-1.5 py-1 text-right">D (mm)</th>
                              <th className="px-1.5 py-1 text-right">Max C / T (kN)</th>
                              <th className="px-1.5 py-1 text-center">Status</th>
                            </tr>
                          </thead>
                          <tbody>
                            {syncedFoundationOverride.pileSchedule.map((ps) => (
                              <tr key={ps.groupId} className="border-t border-slate-100">
                                <td className="px-1.5 py-0.5 font-bold">{ps.groupId}</td>
                                <td className="px-1.5 py-0.5 text-right">{ps.pileCount}</td>
                                <td className="px-1.5 py-0.5 text-right">{ps.pileDiaMm}</td>
                                <td className="px-1.5 py-0.5 text-right">{ps.pileLengthM.toFixed(1)}</td>
                                <td className="px-1.5 py-0.5">{ps.capSizeM}</td>
                                <td className="px-1.5 py-0.5 text-right">{ps.capDepthMm}</td>
                                <td className="px-1.5 py-0.5 text-right">{ps.maxCompKN.toFixed(0)} / {ps.maxTensKN.toFixed(0)}</td>
                                <td className={`px-1.5 py-0.5 text-center font-bold ${ps.status === 'PASS' ? 'text-emerald-700' : 'text-rose-700'}`}>{ps.status}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                    {syncedFoundationOverride?.checksSummary && syncedFoundationOverride.checksSummary.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1 text-[8.5px]">
                        {syncedFoundationOverride.checksSummary.map((ch, idx) => (
                          <div key={idx} className="flex justify-between bg-white/80 border border-blue-100 rounded px-1.5 py-0.5 gap-2">
                            <span className="truncate">{ch.label}</span>
                            <span className={`font-mono font-bold shrink-0 ${ch.status === 'PASS' ? 'text-emerald-700' : ch.status === 'WARN' ? 'text-amber-700' : 'text-rose-700'}`}>
                              {ch.demand} / {ch.limit} ({ch.status})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                    {activeFdnSummary.notes && (
                      <div className="text-[8.5px] text-slate-600 mt-0.5">{activeFdnSummary.notes}</div>
                    )}
                  </div>
                )}

                <div className="flex gap-6 items-start justify-center flex-wrap w-full">
                  <div className="flex flex-col items-center">
                    <h5 className="font-bold text-[10px] mb-1.5 text-slate-700">ELEVATION (CROSS SECTION)</h5>
                    <svg width="470" height="270" viewBox="0 0 470 270" className="bg-white border border-slate-300 shadow-sm max-w-full h-auto" preserveAspectRatio="xMidYMid meet">
                      <defs>
                        <pattern id="pcc-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
                          <rect width="8" height="8" fill="#e2e8f0" />
                          <line x1="0" y1="0" x2="0" y2="8" stroke="#64748b" strokeWidth="1.2" />
                        </pattern>
                      </defs>

                      {/* Ground level */}
                      <line x1="20" y1="30" x2="450" y2="30" stroke="#7c3aed" strokeWidth="1.2" strokeDasharray="7,6" />
                      <text x="24" y="24" fontSize="8.5" fill="#7c3aed" fontWeight="bold">GL (Ground Level)</text>

                      {/* PCC Blinding: 100 mm M10 (1:4:8), +150 mm each side */}
                      <rect x={eX0 - ePccPad} y={eBaseY} width={eFootingW + 2 * ePccPad} height="16" fill="url(#pcc-hatch)" stroke="#475569" strokeWidth="1.4" />
                      <text x="235" y={eBaseY + 28} fontSize="7.8" fill="#334155" fontWeight="bold" textAnchor="middle">
                        100 mm M10 (1:4:8) PCC Blinding (+150 mm projection each side)
                      </text>

                      {/* Footing & column pedestal (branched by Isolated / Strip / Raft / Pile) */}
                      {fdnReport.selectedType === 'Pile' ? (
                        <>
                          <rect x={eX0 + eFootingW * 0.16} y={eBaseY} width={eFootingW * 0.14} height={46} fill="#cbd5e1" stroke="#334155" strokeWidth="1.6" />
                          <rect x={eX1 - eFootingW * 0.30} y={eBaseY} width={eFootingW * 0.14} height={46} fill="#cbd5e1" stroke="#334155" strokeWidth="1.6" />
                          <path
                            d={`M ${eX0} ${eBaseY} L ${eX1} ${eBaseY} L ${eX1} ${eTopY} L ${eColX1} ${eTopY} L ${eColX1} 30 L ${eColX0} 30 L ${eColX0} ${eTopY} L ${eX0} ${eTopY} Z`}
                            fill="#f8fafc"
                            stroke="#1e293b"
                            strokeWidth="2"
                          />
                        </>
                      ) : fdnReport.selectedType === 'Isolated' && fdnDepthMm >= 300 ? (
                        <path
                          d={`M ${eX0} ${eBaseY} L ${eX1} ${eBaseY} L ${eX1} ${eBaseY - eEdgeH} L ${eColX1} ${eTopY} L ${eColX1} 30 L ${eColX0} 30 L ${eColX0} ${eTopY} L ${eX0} ${eBaseY - eEdgeH} Z`}
                          fill="#f8fafc"
                          stroke="#1e293b"
                          strokeWidth="2"
                        />
                      ) : (
                        <path
                          d={`M ${eX0} ${eBaseY} L ${eX1} ${eBaseY} L ${eX1} ${eTopY} L ${eColX1} ${eTopY} L ${eColX1} 30 L ${eColX0} 30 L ${eColX0} ${eTopY} L ${eX0} ${eTopY} Z`}
                          fill="#f8fafc"
                          stroke="#1e293b"
                          strokeWidth="2"
                        />
                      )}
                      {(fdnReport.selectedType === 'Raft' || fdnReport.selectedType === 'Pile') && (
                        <line x1={eX0 + 11} y1={eTopY + 12} x2={eX1 - 11} y2={eTopY + 12} stroke="#0f766e" strokeWidth="2.2" />
                      )}

                      {/* Bottom footing main bar with end hooks (50 mm cover) */}
                      <line x1={eX0 + 11} y1={eBaseY - 12} x2={eX1 - 11} y2={eBaseY - 12} stroke="#1e3a8a" strokeWidth="2.8" />
                      <line x1={eX0 + 11} y1={eBaseY - 12} x2={eX0 + 11} y2={eBaseY - 26} stroke="#1e3a8a" strokeWidth="2.5" />
                      <line x1={eX1 - 11} y1={eBaseY - 12} x2={eX1 - 11} y2={eBaseY - 26} stroke="#1e3a8a" strokeWidth="2.5" />

                      {/* Dynamically computed transverse bar dots */}
                      {Array.from({ length: elevDots }).map((_, i) => (
                        <circle
                          key={i}
                          cx={eX0 + 18 + (i * (eFootingW - 36)) / Math.max(1, elevDots - 1)}
                          cy={eBaseY - 17}
                          r="2.4"
                          fill="#1e3a8a"
                        />
                      ))}

                      {/* Column starter dowels anchored onto mesh + Ld lap */}
                      <path d={`M ${eColX0 - 22} ${eBaseY - 18} L ${eColX0 + 7} ${eBaseY - 18} L ${eColX0 + 7} 16`} fill="none" stroke="#dc2626" strokeWidth="2.4" />
                      <path d={`M ${eColX1 + 22} ${eBaseY - 18} L ${eColX1 - 7} ${eBaseY - 18} L ${eColX1 - 7} 16`} fill="none" stroke="#dc2626" strokeWidth="2.4" />
                      {/* Dowel lap bracket */}
                      <line x1={eColX1 + 14} y1={30} x2={eColX1 + 14} y2={92} stroke="#dc2626" strokeWidth="1.2" />
                      <line x1={eColX1 + 10} y1={30} x2={eColX1 + 18} y2={30} stroke="#dc2626" strokeWidth="1" />
                      <line x1={eColX1 + 10} y1={92} x2={eColX1 + 18} y2={92} stroke="#dc2626" strokeWidth="1" />
                      <text x={eColX1 + 22} y="54" fontSize="8" fill="#dc2626" fontWeight="bold">
                        Starter Dowels ({fdnStarterCount}-T{fdnStarterDia})
                      </text>
                      <text x={eColX1 + 22} y="65" fontSize="7.5" fill="#991b1b">
                        Ld = {fdnStarterLdMm} mm lap ({fdnStarterLdMult.toFixed(1)}d)
                      </text>
                      <text x={eColX1 + 22} y="75" fontSize="7" fill="#64748b">
                        IS 456 Cl. 34.4 · L-bend 300 mm
                      </text>

                      {/* 50 mm clear cover callout */}
                      <line x1={eX0 - ePccPad - 6} y1={eBaseY - 12} x2={eX0 - ePccPad - 6} y2={eBaseY} stroke="#0f766e" strokeWidth="1.2" />
                      <line x1={eX0 - ePccPad - 10} y1={eBaseY - 12} x2={eX0 - ePccPad - 2} y2={eBaseY - 12} stroke="#0f766e" strokeWidth="1" />
                      <line x1={eX0 - ePccPad - 10} y1={eBaseY} x2={eX0 - ePccPad - 2} y2={eBaseY} stroke="#0f766e" strokeWidth="1" />
                      <text x={eX0 - ePccPad - 13} y={eBaseY - 4} fontSize="7" fill="#0f766e" fontWeight="bold" textAnchor="end">c=50</text>
                      <text x={eX0 - ePccPad - 13} y={eBaseY + 6} fontSize="6.5" fill="#0f766e" textAnchor="end">Cl.26.4.2.2</text>

                      {/* Depth dimension */}
                      <line x1={eX1 + 28} y1={eTopY} x2={eX1 + 28} y2={eBaseY} stroke="#475569" strokeWidth="1" />
                      <line x1={eX1 + 24} y1={eTopY} x2={eX1 + 32} y2={eTopY} stroke="#475569" strokeWidth="1" />
                      <line x1={eX1 + 24} y1={eBaseY} x2={eX1 + 32} y2={eBaseY} stroke="#475569" strokeWidth="1" />
                      <text x={eX1 + 36} y={(eTopY + eBaseY) / 2 + 3} fontSize="7.8" fill="#334155" fontWeight="bold">D={fdnDepthMm}</text>

                      {/* Bottom mesh exact bar count callouts */}
                      <text x="235" y="244" fontSize="8.5" fill="#1e3a8a" fontWeight="bold" textAnchor="middle">
                        X: {fdnBarsAlongL}-T{footingRebarDia} @ {footingSpacingMm} c/c · Y: {fdnBarsAlongB}-T{footingRebarDia} @ {footingSpacingMm} c/c
                      </text>
                      <text x="235" y="256" fontSize="7.2" fill="#475569" textAnchor="middle">
                        Clear Cover = 50 mm (IS 456 Cl. 26.4.2.2) · Col {Math.round(fdnColDepM * 1000)}×{Math.round(fdnColWidM * 1000)} mm
                      </text>
                    </svg>
                  </div>

                  <div className="flex flex-col items-center">
                    <h5 className="font-bold text-[10px] mb-1.5 text-slate-700">PLAN VIEW (TRUE-SCALE COLUMN &amp; MESH)</h5>
                    <svg width="280" height="270" viewBox="0 0 280 270" className="bg-white border border-slate-300 shadow-sm max-w-full h-auto" preserveAspectRatio="xMidYMid meet">
                      {/* PCC blinding outline (+150 mm projection) */}
                      <rect
                        x={x0 - pccPx}
                        y={y0 - pccPx}
                        width={rectW + 2 * pccPx}
                        height={rectH + 2 * pccPx}
                        fill="#e2e8f0"
                        fillOpacity="0.45"
                        stroke="#64748b"
                        strokeWidth="1"
                        strokeDasharray="4,3"
                      />

                      {/* Footing outline */}
                      <rect x={x0} y={y0} width={rectW} height={rectH} fill="#f8fafc" stroke="#1e293b" strokeWidth="2" />

                      {/* Central band reinforcement zone (IS 456 Cl. 34.3.1) when L != B */}
                      {fdnIsRect && (
                        bandHorizontal ? (
                          <rect x={x0 + 1} y={bandStartPx} width={rectW - 2} height={bandSizePx} fill="#ddd6fe" fillOpacity="0.4" stroke="#7c3aed" strokeWidth="1.2" strokeDasharray="5,3" />
                        ) : (
                          <rect x={bandStartPx} y={y0 + 1} width={bandSizePx} height={rectH - 2} fill="#ddd6fe" fillOpacity="0.4" stroke="#7c3aed" strokeWidth="1.2" strokeDasharray="5,3" />
                        )
                      )}

                      {/* Dynamic bottom mesh lines */}
                      {Array.from({ length: drawMeshLinesY }).map((_, i) => (
                        <line
                          key={`x-${i}`}
                          x1={x0 + 7}
                          y1={y0 + 7 + (i * (rectH - 14)) / Math.max(1, drawMeshLinesY - 1)}
                          x2={x0 + rectW - 7}
                          y2={y0 + 7 + (i * (rectH - 14)) / Math.max(1, drawMeshLinesY - 1)}
                          stroke="#1e3a8a"
                          strokeWidth="1.1"
                          opacity="0.6"
                        />
                      ))}
                      {Array.from({ length: drawMeshLinesX }).map((_, i) => (
                        <line
                          key={`y-${i}`}
                          x1={x0 + 7 + (i * (rectW - 14)) / Math.max(1, drawMeshLinesX - 1)}
                          y1={y0 + 7}
                          x2={x0 + 7 + (i * (rectW - 14)) / Math.max(1, drawMeshLinesX - 1)}
                          y2={y0 + rectH - 7}
                          stroke="#1e3a8a"
                          strokeWidth="1.1"
                          opacity="0.6"
                        />
                      ))}

                      {/* True-scale column box */}
                      <rect x={cx0} y={cy0} width={colPxW} height={colPxH} fill="#e2e8f0" stroke="#1e293b" strokeWidth="2" />
                      {dowelDots.map((dot, idx) => (
                        <circle key={idx} cx={dot.x} cy={dot.y} r="2.1" fill="#dc2626" />
                      ))}

                      {/* Dimensions */}
                      <line x1={x0} y1={y0 - pccPx - 8} x2={x0 + rectW} y2={y0 - pccPx - 8} stroke="#475569" strokeWidth="1" />
                      <line x1={x0} y1={y0 - pccPx - 12} x2={x0} y2={y0 - pccPx - 4} stroke="#475569" strokeWidth="1" />
                      <line x1={x0 + rectW} y1={y0 - pccPx - 12} x2={x0 + rectW} y2={y0 - pccPx - 4} stroke="#475569" strokeWidth="1" />
                      <text x="140" y={Math.max(10, y0 - pccPx - 13)} fontSize="8" fill="#334155" fontWeight="bold" textAnchor="middle">
                        L = {footingLenM.toFixed(2)} m (PCC +0.15m ea.)
                      </text>

                      <line x1={x0 - pccPx - 8} y1={y0} x2={x0 - pccPx - 8} y2={y0 + rectH} stroke="#475569" strokeWidth="1" />
                      <line x1={x0 - pccPx - 12} y1={y0} x2={x0 - pccPx - 4} y2={y0} stroke="#475569" strokeWidth="1" />
                      <line x1={x0 - pccPx - 12} y1={y0 + rectH} x2={x0 - pccPx - 4} y2={y0 + rectH} stroke="#475569" strokeWidth="1" />
                      <text x={Math.max(10, x0 - pccPx - 14)} y="132" fontSize="8" fill="#334155" fontWeight="bold" transform={`rotate(-90 ${Math.max(10, x0 - pccPx - 14)} 132)`} textAnchor="middle">
                        B = {footingWidM.toFixed(2)} m
                      </text>

                      <text x="140" y="246" fontSize="7.6" fill="#1e293b" fontWeight="bold" textAnchor="middle">
                        Col {Math.round(fdnColDepM * 1000)}×{Math.round(fdnColWidM * 1000)} mm · c=50 mm (Cl. 26.4.2.2)
                      </text>
                      {fdnIsRect ? (
                        <text x="140" y="259" fontSize="7.2" fill="#6d28d9" fontWeight="bold" textAnchor="middle">
                          Central Band (Cl. 34.3.1): 2/(β+1) = {(fdnCentralBandFrac * 100).toFixed(1)}% (β={fdnBeta.toFixed(2)})
                        </text>
                      ) : (
                        <text x="140" y="259" fontSize="7.2" fill="#475569" textAnchor="middle">
                          Square Footing (β=1.00) · Uniform {fdnBarsAlongB}-T{footingRebarDia} @ {footingSpacingMm} c/c
                        </text>
                      )}
                    </svg>
                  </div>
                </div>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Stirrup & Lateral Tie Leg Schedule (IS 456 / IS 13920 / SP 34) */}
      {stirrupScheduleRows.length > 0 && (
        <div className="bg-white border border-[#D1D1D1] rounded-sm shadow-sm overflow-hidden">
          <div className="px-3 py-2 bg-[#F4F8FC] border-b border-[#D1D1D1] flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="font-bold text-[#004A99] uppercase text-[10.5px]">
                Stirrup &amp; Lateral Tie Leg Schedule (2L / 4L / 6L / 8L · IS 456 / IS 13920 / SP 34)
              </div>
              <div className="text-[9px] text-slate-600">
                Auto-selected from bar-grid restraint (IS 456 Cl. 26.5.3.2), hoop-leg limit h ≤ 300 mm (IS 13920 Cl. 7.6.1), beam width &amp; shear/torsion spacing.
              </div>
            </div>
            <div className="flex flex-wrap gap-1.5 text-[9px] font-mono font-bold">
              {(['2L', '4L', '6L', '8L', 'circular'] as const).map((k) => {
                const cnt = legCounts[k] || 0;
                if (cnt === 0) return null;
                const cls =
                  k === '8L' ? 'bg-rose-50 text-rose-800 border-rose-300'
                  : k === '6L' ? 'bg-amber-50 text-amber-800 border-amber-300'
                  : k === '4L' ? 'bg-teal-50 text-teal-800 border-teal-300'
                  : k === 'circular' ? 'bg-indigo-50 text-indigo-800 border-indigo-300'
                  : 'bg-slate-100 text-slate-700 border-slate-300';
                return (
                  <span key={k} className={`px-2 py-0.5 rounded-xs border ${cls}`}>
                    {k === 'circular' ? 'Circular' : k}: {cnt}
                  </span>
                );
              })}
            </div>
          </div>
          <div className="overflow-x-auto max-h-64 overflow-y-auto">
            <table className="w-full text-left text-[10px] font-mono">
              <thead className="bg-[#F0F0F0] text-slate-700 border-b border-[#D1D1D1] sticky top-0">
                <tr>
                  <th className="p-2">Member</th>
                  <th className="p-2">Type</th>
                  <th className="p-2">Size (mm)</th>
                  <th className="p-2">Main Bars</th>
                  <th className="p-2 text-center">Legs</th>
                  <th className="p-2">Stirrup / Tie Spec</th>
                  <th className="p-2">Confining Zone</th>
                  <th className="p-2 text-right">Leg h (mm)</th>
                  <th className="p-2 text-right">Cut L (m)</th>
                  <th className="p-2">Layout &amp; IS-Code Selection Basis</th>
                </tr>
              </thead>
              <tbody>
                {stirrupScheduleRows.map((row) => {
                  const badgeCls =
                    row.config === '8L' ? 'bg-rose-100 text-rose-900 border-rose-300'
                    : row.config === '6L' ? 'bg-amber-100 text-amber-900 border-amber-300'
                    : row.config === '4L' ? 'bg-teal-100 text-teal-900 border-teal-300'
                    : row.config === 'circular' ? 'bg-indigo-100 text-indigo-900 border-indigo-300'
                    : 'bg-slate-100 text-slate-800 border-slate-300';
                  return (
                    <tr
                      key={`${row.type}-${row.id}`}
                      onClick={() => {
                        setSelectedMemberType(row.type);
                        setSelectedMemberId(row.id);
                      }}
                      className="border-b border-slate-200 hover:bg-blue-50/40 cursor-pointer"
                    >
                      <td className="p-2 font-bold text-[#004A99]">{row.id}</td>
                      <td className="p-2 font-sans">{row.type}</td>
                      <td className="p-2">{row.sizeText}</td>
                      <td className="p-2">{row.mainText}</td>
                      <td className="p-2 text-center">
                        <span className={`px-1.5 py-0.5 rounded-xs font-bold border ${badgeCls}`}>
                          {row.config === 'circular' ? 'Hoop' : row.config}
                        </span>
                      </td>
                      <td className="p-2 font-bold text-slate-800">
                        {row.config === 'circular' ? 'Hoop' : row.config}-T{row.dia} @ {row.spacingConf ? `${row.spacingConf}/${row.spacingMid}` : row.spacingMid} c/c
                      </td>
                      <td className="p-2 font-sans text-slate-600">{row.zoneText}</td>
                      <td className={`p-2 text-right font-bold ${ductileIS13920 && row.config !== 'circular' && row.unsupportedLegMm > 300 ? 'text-rose-700' : 'text-slate-700'}`}>
                        {row.unsupportedLegMm}
                      </td>
                      <td className="p-2 text-right">{row.cutLengthM ? row.cutLengthM.toFixed(2) : '-'}</td>
                      <td className="p-2 font-sans text-[9px] text-slate-600 leading-snug">
                        <span className="font-semibold text-slate-800">{row.layoutDesc}.</span> {row.reason}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Separate Shear Wall Design & Detailing Section (IS 13920:2016 Cl. 10) */}
      {shearWallDesigns.length > 0 && selectedMemberType !== 'ShearWall' && (
        <div className="bg-white border border-indigo-200 rounded-sm shadow-sm p-3 space-y-2">
          <div className="flex items-center justify-between border-b border-indigo-100 pb-1.5">
            <div className="font-bold text-indigo-900 uppercase text-[10.5px]">
              Shear Wall Design &amp; Detailing ({shearWallDesigns.length} Panel(s) · IS 13920:2016 Cl. 10)
            </div>
            <button
              onClick={() => setSelectedMemberType('ShearWall')}
              className="text-[9.5px] font-bold text-[#004A99] hover:underline cursor-pointer"
            >
              Open Full Shear Wall View →
            </button>
          </div>
          <ShearWallDetailing shearWallDesigns={shearWallDesigns} compact />
        </div>
      )}
    </div>
  );
};
