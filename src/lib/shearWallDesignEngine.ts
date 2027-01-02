import {
  AnalysisResults,
  Frame,
  Joint,
  Material,
  RCDesignSpecs,
  Section,
  SingleCaseResult,
} from '../types';
import { getIS456TauC, getIS456TauCMax } from './designEngine';
import { groupShearWallPanels, ShearWallPanelInfo } from './lateralSystemGenerator';

export interface ShearWallDesignInput {
  frames: Frame[];
  joints: Joint[];
  sections: Section[];
  materials: Material[];
  results: AnalysisResults;
  rcDesignSpecs: RCDesignSpecs;
}

export interface ShearWallDesignResult {
  id: string;
  storyIndex: number;
  storyTag: string;
  elevationM: number;
  wallGroup: string;
  orientation: 'X' | 'Z';
  Lw_m: number;
  Hw_m: number;
  tw_mm: number;
  fck: number;
  fy: number;
  Pu_kN: number | null;
  Vu_kN: number | null;
  Mu_kNm: number | null;
  tauV_MPa: number | null;
  tauC_MPa: number;
  tauCMax_MPa: number;
  vertBarDia: number;
  vertBarSpacingMm: number;
  horizBarDia: number;
  horizBarSpacingMm: number;
  rhoVertPct: number;
  rhoHorizPct: number;
  curtains: 1 | 2;
  needsBoundaryElement: boolean;
  edgeCompStress_MPa: number | null;
  beLengthMm: number;
  beWidthMm: number;
  beMainBars: string;
  beMainBarDiaMm: number;
  beMainBarCount: number;
  beTieDiaMm: number;
  beTieSpacingMm: number;
  beTieLegs: number;
  beAshReqMm2: number;
  beConfiningHeightMm: number;
  aspectRatioHwLw: number;
  thicknessOk: boolean;
  shearStressOk: boolean | null;
  flexureRatio: number | null;
  shearRatio: number | null;
  axialStressRatio: number | null;
  unityRatio: number | null;
  status: 'Pass' | 'Fail' | 'Unanalyzed';
  governingCheck: string;
  governingComboName?: string;
  codeNotes: string[];
  remedyNote: string;
  frameIds: [string, string];
  boundaryColumnIds: string[];
  crossTieNote: string;
  clearCoverMm: number;
  concreteVolM3: number;
  formworkAreaM2: number;
  wallTotalHeightM: number;
}

const STANDARD_REBAR_DIAS = [8, 10, 12, 16, 20, 25, 28, 32] as const;

function barAreaMm2(diaMm: number): number {
  return (Math.PI * diaMm * diaMm) / 4;
}

function roundDownTo25(valMm: number): number {
  return Math.floor(valMm / 25) * 25;
}

function roundUpTo50(valMm: number): number {
  return Math.ceil(valMm / 50) * 50;
}

/**
 * Exact IS 456 parabolic-rectangular fiber section analysis for a rectangular RCC shear wall
 * (width = tw_mm, length = Lw_mm) with uniformly distributed vertical web steel and optional
 * symmetric boundary elements. Returns factored design moment capacity Mu_cap (kNm) for
 * the given factored axial load Pu_kN (+ compression, - tension).
 */
function computeWallFlexuralCapacityKNm(params: {
  Lw_mm: number;
  tw_mm: number;
  fck: number;
  fy: number;
  Pu_kN: number;
  coverMm: number;
  rhoVertRatio: number; // total distributed vertical steel ratio (both faces combined)
  beLengthMm: number;
  beSteelAreaEachMm2: number;
}): number {
  const { Lw_mm, tw_mm, fck, fy, Pu_kN, coverMm, rhoVertRatio, beLengthMm, beSteelAreaEachMm2 } = params;
  const fcd = 0.446 * fck; // IS 456 Cl. 38.1 stress block peak
  const fyD = 0.87 * fy;
  const Es = 200000;
  const epsCu = 0.0035;
  const nConc = 40;
  const dy = Lw_mm / nConc;

  // Build discrete longitudinal steel layers from extreme compression face (y = 0) to tension face (y = Lw_mm)
  const steelLayers: Array<{ yMm: number; areaMm2: number }> = [];
  if (beSteelAreaEachMm2 > 0 && beLengthMm > 0) {
    const yOff = Math.min(Lw_mm * 0.25, Math.max(coverMm + 20, beLengthMm * 0.5));
    steelLayers.push({ yMm: yOff, areaMm2: beSteelAreaEachMm2 });
    steelLayers.push({ yMm: Lw_mm - yOff, areaMm2: beSteelAreaEachMm2 });
  }
  const webStart = beSteelAreaEachMm2 > 0 ? Math.min(Lw_mm * 0.45, beLengthMm) : coverMm;
  const webEnd = Lw_mm - webStart;
  const webLen = Math.max(0, webEnd - webStart);
  const webSlices = 12;
  const totalWebAs = rhoVertRatio * tw_mm * (webLen > 0 ? webLen : Lw_mm);
  const sliceAs = totalWebAs / webSlices;
  for (let i = 0; i < webSlices; i++) {
    const y = webLen > 0
      ? webStart + ((i + 0.5) / webSlices) * webLen
      : ((i + 0.5) / webSlices) * Lw_mm;
    steelLayers.push({ yMm: y, areaMm2: sliceAs });
  }

  const evalSection = (xu: number): { P_kN: number; M_kNm: number } => {
    const halfL = Lw_mm * 0.5;
    let P_N = 0;
    let M_Nmm = 0;

    // Concrete compression block (IS 456 parabolic up to 0.002, constant 0.446 fck to 0.0035)
    for (let i = 0; i < nConc; i++) {
      const y = (i + 0.5) * dy;
      if (y >= xu) continue;
      const eps = epsCu * (1 - y / xu);
      const fc = eps >= 0.002 ? fcd : fcd * (2 * (eps / 0.002) - Math.pow(eps / 0.002, 2));
      const dF = fc * tw_mm * dy;
      P_N += dF;
      M_Nmm += dF * (halfL - y);
    }

    // Steel layers (+ compression, - tension)
    for (const layer of steelLayers) {
      const eps = epsCu * (1 - layer.yMm / xu);
      const fs = Math.max(-fyD, Math.min(fyD, eps * Es));
      const dF = fs * layer.areaMm2;
      P_N += dF;
      M_Nmm += dF * (halfL - layer.yMm);
    }

    return { P_kN: P_N / 1000, M_kNm: Math.abs(M_Nmm) / 1e6 };
  };

  // Pure tension / pure compression bounds
  const totalSteelArea = steelLayers.reduce((s, l) => s + l.areaMm2, 0);
  const maxTensKN = -(fyD * totalSteelArea) / 1000;
  const maxCompKN = (fcd * tw_mm * Lw_mm + fyD * totalSteelArea) / 1000;
  if (Pu_kN <= maxTensKN * 0.99 || Pu_kN >= maxCompKN * 0.99) {
    return 0;
  }

  // Bisection on neutral axis depth xu to match applied factored Pu_kN
  let lo = Math.max(1, Lw_mm * 0.005);
  let hi = Lw_mm * 3.0;
  if (evalSection(lo).P_kN > Pu_kN) lo = 0.05;
  while (evalSection(hi).P_kN < Pu_kN && hi < Lw_mm * 20) hi *= 2;

  for (let iter = 0; iter < 48; iter++) {
    const mid = 0.5 * (lo + hi);
    const { P_kN } = evalSection(mid);
    if (P_kN < Pu_kN) lo = mid;
    else hi = mid;
  }
  return evalSection(0.5 * (lo + hi)).M_kNm;
}

function getWallGroupName(panel: ShearWallPanelInfo): string {
  if (panel.dir === 'Z') {
    const avgX = 0.5 * (panel.bI.x + panel.bJ.x);
    return `Z-Wall @ X=${avgX.toFixed(1)}m`;
  }
  const avgZ = 0.5 * ((panel.bI.z || 0) + (panel.bJ.z || 0));
  return `X-Wall @ Z=${avgZ.toFixed(1)}m`;
}

function findBoundaryColumns(
  panel: ShearWallPanelInfo,
  frames: Frame[]
): { colI?: Frame; colJ?: Frame; ids: string[] } {
  let colI: Frame | undefined;
  let colJ: Frame | undefined;
  for (const f of frames) {
    if (f.type !== 'Column') continue;
    const hitI =
      (f.nodeI === panel.bI.id && f.nodeJ === panel.tI.id) ||
      (f.nodeI === panel.tI.id && f.nodeJ === panel.bI.id);
    const hitJ =
      (f.nodeI === panel.bJ.id && f.nodeJ === panel.tJ.id) ||
      (f.nodeI === panel.tJ.id && f.nodeJ === panel.bJ.id);
    if (hitI && !colI) colI = f;
    if (hitJ && !colJ) colJ = f;
  }
  const ids: string[] = [];
  if (colI) ids.push(colI.id);
  if (colJ && colJ.id !== colI?.id) ids.push(colJ.id);
  return { colI, colJ, ids };
}

function extractSignedMidAxial(forceRes: SingleCaseResult['frameForces'][string] | undefined): number | null {
  if (!forceRes) return null;
  if (forceRes.stations && forceRes.stations.length > 0) {
    const mid = forceRes.stations[Math.floor(forceRes.stations.length / 2)];
    if (Number.isFinite(mid.axial)) return mid.axial;
  }
  if (Number.isFinite(forceRes.minAxial) && Number.isFinite(forceRes.maxTension)) {
    return Math.abs(forceRes.minAxial!) >= Math.abs(forceRes.maxTension!)
      ? forceRes.minAxial!
      : forceRes.maxTension!;
  }
  if (Number.isFinite(forceRes.maxAxial)) return -Math.abs(forceRes.maxAxial);
  return null;
}

function extractMaxAbsMoment(forceRes: SingleCaseResult['frameForces'][string] | undefined): number {
  if (!forceRes) return 0;
  return Math.max(Math.abs(forceRes.maxMoment || 0), Math.abs(forceRes.maxMomentY || 0));
}

interface RecoveredDemand {
  Pu_kN: number;
  Vu_kN: number;
  Mu_kNm: number;
  edgeCompStress_MPa: number;
  governingComboName: string;
  usedEnvelopeFallback: boolean;
  usedBoundaryCouple: boolean;
}

function recoverAllPanelDemands(params: {
  panel: ShearWallPanelInfo;
  Lw_m: number;
  Hw_m: number;
  tw_mm: number;
  colI?: Frame;
  colJ?: Frame;
  results: AnalysisResults;
}): RecoveredDemand[] {
  const { panel, Lw_m, Hw_m, tw_mm, colI, colJ, results } = params;
  if (!results.isAnalyzed) return [];

  const Ld = Math.hypot(Lw_m, Hw_m);
  if (Ld < 1e-3) return [];
  const cosT = Lw_m / Ld;
  const sinT = Hw_m / Ld;
  const [idA, idB] = panel.frameIds;
  const areaGrossMm2 = tw_mm * Lw_m * 1000;
  const zElasticMm3 = (tw_mm * Math.pow(Lw_m * 1000, 2)) / 6;

  const evalFromForces = (
    ffMap: SingleCaseResult['frameForces'],
    comboLabel: string,
    isEnvelopeFallback: boolean
  ): RecoveredDemand | null => {
    const fA = ffMap[idA];
    const fB = ffMap[idB];
    if (!fA || !fB) return null;

    let Vu = 0;
    let PuStruts = 0;
    let usedFallback = false;

    if (isEnvelopeFallback) {
      // Envelope does not guarantee simultaneous sign pairing between strut A & B;
      // use peak signed compression/tension safely when opposite-signed forces exist.
      const nA_comp = fA.minAxial ?? -Math.abs(fA.maxAxial);
      const nA_tens = fA.maxTension ?? 0;
      const nB_comp = fB.minAxial ?? -Math.abs(fB.maxAxial);
      const nB_tens = fB.maxTension ?? 0;
      const nA_peak = Math.abs(nA_comp) >= Math.abs(nA_tens) ? nA_comp : nA_tens;
      const nB_peak = Math.abs(nB_comp) >= Math.abs(nB_tens) ? nB_comp : nB_tens;
      const diff1 = Math.abs(nA_tens - nB_comp);
      const diff2 = Math.abs(nB_tens - nA_comp);
      const hasOpposing = (nA_tens > 1e-3 && nB_comp < -1e-3) || (nB_tens > 1e-3 && nA_comp < -1e-3);
      Vu = hasOpposing
        ? Math.max(diff1, diff2) * cosT
        : Math.max(Math.abs(nA_peak), Math.abs(nB_peak)) * cosT;
      PuStruts = -(nA_comp + nB_comp) * sinT * 0.5;
      usedFallback = true;
    } else {
      const nA = extractSignedMidAxial(fA);
      const nB = extractSignedMidAxial(fB);
      if (nA === null || nB === null) return null;
      // True horizontal shear equilibrium from Smith & Coull X-braces:
      // Strut A (bI->tJ) & Strut B (bJ->tI) carry opposing axial forces under lateral shear
      Vu = Math.abs(nA - nB) * cosT;
      PuStruts = -(nA + nB) * sinT;
    }

    const fCI = colI ? ffMap[colI.id] : undefined;
    const fCJ = colJ ? ffMap[colJ.id] : undefined;
    const usedBoundaryCouple = Boolean(fCI && fCJ);

    let Pu = PuStruts;
    let Mu = Vu * Hw_m;

    if (fCI && fCJ) {
      const nCI = isEnvelopeFallback
        ? (fCI.minAxial ?? -Math.abs(fCI.maxAxial))
        : (extractSignedMidAxial(fCI) ?? 0);
      const nCJ = isEnvelopeFallback
        ? (fCJ.minAxial ?? -Math.abs(fCJ.maxAxial))
        : (extractSignedMidAxial(fCJ) ?? 0);
      const PuCols = -(nCI + nCJ);
      Pu = PuStruts + PuCols;

      const mCouple = isEnvelopeFallback
        ? 0.5 * Math.max(
            Math.abs((fCI.maxTension ?? 0) - (fCJ.minAxial ?? 0)),
            Math.abs((fCJ.maxTension ?? 0) - (fCI.minAxial ?? 0))
          ) * Lw_m
        : 0.5 * Math.abs(nCI - nCJ) * Lw_m;
      const mLocalCols = extractMaxAbsMoment(fCI) + extractMaxAbsMoment(fCJ);
      Mu = Math.max(Vu * Hw_m * 0.5, mCouple + mLocalCols);
    }

    const edgeCompStress_MPa =
      (Pu * 1000) / Math.max(1, areaGrossMm2) + (Math.abs(Mu) * 1e6) / Math.max(1, zElasticMm3);

    return {
      Pu_kN: Pu,
      Vu_kN: Vu,
      Mu_kNm: Mu,
      edgeCompStress_MPa,
      governingComboName: comboLabel,
      usedEnvelopeFallback: usedFallback,
      usedBoundaryCouple,
    };
  };

  // Prefer true simultaneous ULS combinations from results.caseResults
  const ulsCases: SingleCaseResult[] = [];
  if (results.caseResults) {
    for (const [key, cr] of Object.entries(results.caseResults)) {
      if (key === 'ENVELOPE' || cr.isServiceability) continue;
      if (cr.frameForces[idA] && cr.frameForces[idB]) {
        ulsCases.push(cr);
      }
    }
  }

  const candidates: RecoveredDemand[] = [];
  if (ulsCases.length > 0) {
    for (const cr of ulsCases) {
      const d = evalFromForces(cr.frameForces, cr.label || cr.caseOrComboId, false);
      if (d) candidates.push(d);
    }
  }

  if (candidates.length === 0) {
    const fallback = evalFromForces(results.frameForces, 'Active Envelope', true);
    if (!fallback) return [];
    return [fallback];
  }

  return candidates;
}

function chooseDistributedBarAndSpacing(params: {
  tw_mm: number;
  Lw_mm: number;
  reqAsPerMeterMm2: number;
  curtains: 1 | 2;
  preferredMinDiaMm?: number;
}): { diaMm: number; spacingMm: number; providedAsPerMeterMm2: number; rhoPct: number } {
  const { tw_mm, Lw_mm, reqAsPerMeterMm2, curtains, preferredMinDiaMm = 10 } = params;
  // IS 13920:2016 Cl. 10.1.8: bar diameter <= tw / 10
  const maxAllowedDia = Math.max(10, Math.floor(tw_mm / 10));
  // IS 13920:2016 Cl. 10.1.9: spacing <= min(Lw/5, 3*tw, 450 mm)
  const maxAllowedSpacing = Math.max(
    100,
    Math.min(
      450,
      roundDownTo25(3 * tw_mm) || 100,
      roundDownTo25(Lw_mm / 5) || 100
    )
  );

  const reqPerCurtain = reqAsPerMeterMm2 / curtains;
  const candidateDias = STANDARD_REBAR_DIAS.filter((d) => d >= preferredMinDiaMm && d <= maxAllowedDia);
  const diasToTry = candidateDias.length > 0 ? candidateDias : [10];

  // Try to achieve spacing between 100 mm and maxAllowedSpacing with clean constructibility
  let best: {
    diaMm: number;
    spacingMm: number;
    providedAsPerMeterMm2: number;
    rhoPct: number;
  } | null = null;

  for (const dia of diasToTry) {
    const rawSp = (barAreaMm2(dia) * 1000) / Math.max(1, reqPerCurtain);
    const sp = Math.min(maxAllowedSpacing, roundDownTo25(rawSp));
    if (sp >= 125) {
      const provided = (barAreaMm2(dia) * 1000 * curtains) / sp;
      return {
        diaMm: dia,
        spacingMm: sp,
        providedAsPerMeterMm2: provided,
        rhoPct: (provided / (tw_mm * 1000)) * 100,
      };
    }
    if (sp >= 100 && best === null) {
      const provided = (barAreaMm2(dia) * 1000 * curtains) / sp;
      best = {
        diaMm: dia,
        spacingMm: sp,
        providedAsPerMeterMm2: provided,
        rhoPct: (provided / (tw_mm * 1000)) * 100,
      };
    }
  }
  if (best !== null) return best;

  // Fallback tighter spacing down to 75 mm if required by heavy shear
  const largestDia = diasToTry[diasToTry.length - 1];
  const rawSp = (barAreaMm2(largestDia) * 1000) / Math.max(1, reqPerCurtain);
  const sp = Math.max(75, Math.min(maxAllowedSpacing, roundDownTo25(rawSp)));
  const provided = (barAreaMm2(largestDia) * 1000 * curtains) / sp;
  return {
    diaMm: largestDia,
    spacingMm: sp,
    providedAsPerMeterMm2: provided,
    rhoPct: (provided / (tw_mm * 1000)) * 100,
  };
}

/**
 * Clean-room IS 13920:2016 Cl. 10 & IS 456:2000 shear wall design engine.
 * Groups paired Smith & Coull `SW_*` struts via `groupShearWallPanels`,
 * recovers real demand envelopes (`Pu`, `Vu`, `Mu`), checks thickness,
 * distributed reinforcement curtains, shear stress (Table 19/20),
 * axial-bending fiber capacity, and Special Boundary Elements (SBE).
 */
export function designShearWallsIS13920(input: ShearWallDesignInput): ShearWallDesignResult[] {
  const { frames, joints, sections, materials, results, rcDesignSpecs } = input;
  const { panels } = groupShearWallPanels(frames, joints, sections);
  if (panels.length === 0) return [];

  const secById = new Map(sections.map((s) => [s.id, s]));
  const matById = new Map(materials.map((m) => [m.id, m]));
  const fy = Math.max(250, rcDesignSpecs.steelGrade || 500);
  const coverMm = Math.max(25, Math.min(75, rcDesignSpecs.clearCoverColumn || 40));

  // Total height per wallGroup for IS 13920 Cl. 10.4.1 plastic hinge zone max(Lw, Hw_total/6)
  const groupTopY = new Map<string, number>();
  const groupBotY = new Map<string, number>();
  for (const p of panels) {
    const grp = getWallGroupName(p);
    const botY = Math.min(p.bI.y, p.bJ.y);
    const topY = Math.max(p.tI.y, p.tJ.y);
    groupBotY.set(grp, Math.min(groupBotY.get(grp) ?? botY, botY));
    groupTopY.set(grp, Math.max(groupTopY.get(grp) ?? topY, topY));
  }

  const out: ShearWallDesignResult[] = panels.map((panel) => {
    const Lw_m = Math.max(0.5, Math.hypot(panel.bJ.x - panel.bI.x, (panel.bJ.z || 0) - (panel.bI.z || 0)));
    const avgBotY = 0.5 * (panel.bI.y + panel.bJ.y);
    const avgTopY = 0.5 * (panel.tI.y + panel.tJ.y);
    const Hw_m = Math.max(0.5, Math.abs(avgTopY - avgBotY));
    const tw_mm = panel.thicknessMm;
    const Lw_mm = Lw_m * 1000;
    const dw_mm = 0.8 * Lw_mm; // IS 13920:2016 Cl. 10.2.1
    const wallGroup = getWallGroupName(panel);
    const wallTotalHeightM = Math.max(Hw_m, (groupTopY.get(wallGroup) ?? avgTopY) - (groupBotY.get(wallGroup) ?? avgBotY));
    const parsedStory = parseInt(panel.storyTag, 10);
    const storyIndex = Number.isFinite(parsedStory) && parsedStory > 0 ? parsedStory : 1;

    const sec = secById.get(panel.sectionId);
    const mat = sec ? matById.get(sec.materialId) : undefined;
    const fck = Math.max(20, mat?.f_yield_or_c || rcDesignSpecs.concreteGrade || 30);

    const { colI, colJ, ids: boundaryColumnIds } = findBoundaryColumns(panel, frames);
    const allDemands = recoverAllPanelDemands({
      panel,
      Lw_m,
      Hw_m,
      tw_mm,
      colI,
      colJ,
      results,
    });
    const fyShear = Math.min(415, fy); // IS 456:2000 Cl. 40.4 cap on shear reinforcement yield strength
    const shearDemand = allDemands.length > 0
      ? allDemands.reduce((w, c) => (c.Vu_kN > w.Vu_kN ? c : w))
      : null;
    const edgeDemand = allDemands.length > 0
      ? allDemands.reduce((w, c) => (c.edgeCompStress_MPa > w.edgeCompStress_MPa ? c : w))
      : null;
    const demand = allDemands.length > 0 ? shearDemand : null;

    const codeNotes: string[] = [];
    const thicknessOk = tw_mm >= 150;
    if (!thicknessOk) {
      codeNotes.push(`IS 13920 Cl. 10.1.2 FAIL: Wall thickness t=${tw_mm} mm < 150 mm minimum.`);
    } else {
      codeNotes.push(`IS 13920 Cl. 10.1.2 OK: Wall thickness t=${tw_mm} mm >= 150 mm.`);
    }

    const aspectRatioHwLw = Hw_m / Lw_m;
    const isSquat = wallTotalHeightM / Lw_m < 2.0;
    if (isSquat) {
      codeNotes.push(`Squat wall regime (H_total/Lw=${(wallTotalHeightM / Lw_m).toFixed(2)} < 2.0): vertical web steel ratio >= horizontal steel ratio (IS 13920 Cl. 10.2.4).`);
    }
    if (Hw_m * 1000 > 25 * tw_mm) {
      codeNotes.push(`Slenderness advisory: Hw/tw=${((Hw_m * 1000) / tw_mm).toFixed(1)} > 25 (verify out-of-plane stability per IS 16700).`);
    }

    // Shear stress (if analyzed)
    const tauCMax_MPa = getIS456TauCMax(fck);
    const tauV_MPa = demand ? (demand.Vu_kN * 1000) / Math.max(1, tw_mm * dw_mm) : null;

    // IS 13920:2016 Cl. 10.1.7: two curtains whenever tw >= 200 mm OR tau_v > 0.25*sqrt(fck)
    const highShearCurtainTrigger = tauV_MPa !== null && tauV_MPa > 0.25 * Math.sqrt(fck);
    const curtains: 1 | 2 = tw_mm >= 200 || highShearCurtainTrigger ? 2 : 1;
    codeNotes.push(
      curtains === 2
        ? `IS 13920 Cl. 10.1.7: 2 curtains provided (${tw_mm >= 200 ? 't >= 200 mm' : 'tau_v > 0.25*sqrt(fck)'}).`
        : `IS 13920 Cl. 10.1.7: 1 curtain permitted (t=${tw_mm} mm < 200 mm & low shear).`
    );

    // Minimum distributed steel: 0.0025 * tw * 1000 mm²/m (IS 13920 Cl. 10.1.4)
    const minAsPerMeterMm2 = 0.0025 * tw_mm * 1000;
    const preferredMeshDia = tw_mm >= 250 ? 12 : 10;

    // Initial vertical mesh (at least min 0.25% per Cl. 10.1.4)
    let vert = chooseDistributedBarAndSpacing({
      tw_mm,
      Lw_mm,
      reqAsPerMeterMm2: minAsPerMeterMm2,
      curtains,
      preferredMinDiaMm: preferredMeshDia,
    });

    // Concrete shear strength tau_c (IS 456 Table 19) using actual distributed vertical steel %
    let tauC_MPa = getIS456TauC(fck, vert.rhoPct);

    // Horizontal web shear reinforcement (IS 13920 Cl. 10.2.3, IS 456 Cl. 40.4 fy <= 415 MPa)
    let reqHorizAsPerMeter = minAsPerMeterMm2;
    if (shearDemand && tauV_MPa !== null && tauV_MPa > tauC_MPa) {
      const Vus_N = Math.max(0, shearDemand.Vu_kN * 1000 - tauC_MPa * tw_mm * dw_mm);
      const AswPerM = (Vus_N * 1000) / Math.max(1, 0.87 * fyShear * dw_mm);
      reqHorizAsPerMeter = Math.max(minAsPerMeterMm2, AswPerM);
    }

    const horiz = chooseDistributedBarAndSpacing({
      tw_mm,
      Lw_mm,
      reqAsPerMeterMm2: reqHorizAsPerMeter,
      curtains,
      preferredMinDiaMm: preferredMeshDia,
    });

    // For squat walls (H_total/Lw < 2.0), ensure rho_v >= rho_h (IS 13920 Cl. 10.2.4)
    if (isSquat && horiz.providedAsPerMeterMm2 > vert.providedAsPerMeterMm2) {
      vert = chooseDistributedBarAndSpacing({
        tw_mm,
        Lw_mm,
        reqAsPerMeterMm2: horiz.providedAsPerMeterMm2,
        curtains,
        preferredMinDiaMm: Math.max(preferredMeshDia, horiz.diaMm),
      });
      tauC_MPa = getIS456TauC(fck, vert.rhoPct);
    }

    // Special Boundary Elements (IS 13920:2016 Cl. 10.4) — evaluated on peak edge compression across ALL ULS combos
    const edgeCompStress_MPa = edgeDemand ? edgeDemand.edgeCompStress_MPa : null;
    const sbeTriggerMPa = 0.2 * fck;
    const needsBoundaryElement = edgeCompStress_MPa !== null && edgeCompStress_MPa > sbeTriggerMPa;

    let beLengthMm = 0;
    let beWidthMm = tw_mm;
    let beMainBarDiaMm = 0;
    let beMainBarCount = 0;
    let beMainBars = 'None required';
    let beTieDiaMm = 0;
    let beTieSpacingMm = 0;
    let beTieLegs = 0;
    let beAshReqMm2 = 0;
    let beConfiningHeightMm = 0;

    if (needsBoundaryElement && demand) {
      beWidthMm = Math.max(tw_mm, 200);
      beLengthMm = Math.min(
        roundUpTo50(0.25 * Lw_mm),
        Math.max(450, roundUpTo50(Math.max(0.15 * Lw_mm, 1.5 * tw_mm)))
      );
      if (beLengthMm < 450) beLengthMm = Math.min(Lw_mm * 0.3, 450);

      // Size boundary element longitudinal bars >= 0.8% gross area (IS 13920 Cl. 10.4.3 / IS 456 Cl. 26.5.3.1),
      // expanding beLengthMm toward 0.25*Lw before approaching 6% gross area limit
      const maxBeLenMm = Math.max(beLengthMm, roundUpTo50(0.25 * Lw_mm));
      const tryFlexureCap = (lenMm: number, beAs: number) =>
        computeWallFlexuralCapacityKNm({
          Lw_mm,
          tw_mm,
          fck,
          fy,
          Pu_kN: demand.Pu_kN,
          coverMm,
          rhoVertRatio: vert.rhoPct / 100,
          beLengthMm: lenMm,
          beSteelAreaEachMm2: beAs,
        });

      let agBe = beWidthMm * beLengthMm;
      let targetBeSteel = 0.008 * agBe;
      let muCap = tryFlexureCap(beLengthMm, targetBeSteel);
      const worstFlexDemandOk = (lenMm: number, beAs: number) =>
        allDemands.every((dCand) => {
          const cap = computeWallFlexuralCapacityKNm({
            Lw_mm,
            tw_mm,
            fck,
            fy,
            Pu_kN: dCand.Pu_kN,
            coverMm,
            rhoVertRatio: vert.rhoPct / 100,
            beLengthMm: lenMm,
            beSteelAreaEachMm2: beAs,
          });
          return Math.abs(dCand.Mu_kNm) <= cap;
        });
      if (!worstFlexDemandOk(beLengthMm, targetBeSteel)) {
        // First grow boundary element length up to 0.25*Lw if flexural demand is high across ANY ULS combo (incl. 0.9DL±1.5EQ)
        const lenSteps = [beLengthMm, maxBeLenMm];
        let solved = false;
        for (const candLen of lenSteps) {
          const candAg = beWidthMm * candLen;
          for (const rho of [0.008, 0.012, 0.018, 0.025, 0.032, 0.04, 0.05, 0.06]) {
            const candAs = rho * candAg;
            muCap = tryFlexureCap(candLen, candAs);
            beLengthMm = candLen;
            agBe = candAg;
            targetBeSteel = candAs;
            if (worstFlexDemandOk(candLen, candAs)) {
              solved = true;
              break;
            }
          }
          if (solved) break;
        }
      }
      void muCap;

      // Select clean even bar count (min 4) and diameter (16..32 mm) staying <= 6% gross area
      const maxSteelMm2 = 0.06 * agBe;
      const pickBeBars = (reqArea: number) => {
        for (const d of [16, 20, 25, 28, 32]) {
          const a1 = barAreaMm2(d);
          const minEven = Math.max(4, Math.ceil(reqArea / a1 / 2) * 2);
          const maxEven = Math.max(4, Math.floor(maxSteelMm2 / a1 / 2) * 2);
          if (minEven <= maxEven && minEven <= 20) {
            return { dia: d, count: minEven };
          }
        }
        const a32 = barAreaMm2(32);
        const capCount = Math.max(4, Math.floor(maxSteelMm2 / a32 / 2) * 2);
        return { dia: 32, count: capCount };
      };
      const bePick = pickBeBars(Math.min(targetBeSteel, maxSteelMm2));
      beMainBarDiaMm = bePick.dia;
      beMainBarCount = bePick.count;
      beMainBars = `${beMainBarCount}-T${beMainBarDiaMm}`;
      if (beMainBarCount * barAreaMm2(beMainBarDiaMm) > 0.04 * agBe) {
        codeNotes.push(`SBE steel ratio ${(((beMainBarCount * barAreaMm2(beMainBarDiaMm)) / agBe) * 100).toFixed(2)}% > 4%: mechanical couplers recommended (IS 16172 / IS 456 Amd. 5).`);
      }

      // Confining hoop spacing per IS 13920:2016 Cl. 10.4.4 & Cl. 7.6.1 (min(b/4, 6*db, 100))
      beTieSpacingMm = Math.max(60, Math.min(100, Math.floor(Math.min(beWidthMm / 4, 6 * beMainBarDiaMm) / 5) * 5));
      const dTieEst = 10;
      const bCore = Math.max(100, beWidthMm - 2 * coverMm);
      const lCore = Math.max(150, beLengthMm - 2 * coverMm);
      const ag = beWidthMm * beLengthMm;
      const ak = bCore * lCore;
      const hLong = Math.max(bCore, lCore) - dTieEst;

      // IS 13920 Cl. 10.4.4 / Cl. 7.6.1(c) confining reinforcement area A_sh (parallel leg area)
      const ashEq1 = 0.18 * beTieSpacingMm * Math.max(50, hLong) * (fck / fy) * Math.max(0, ag / Math.max(1, ak) - 1);
      const ashEq2 = 0.05 * beTieSpacingMm * Math.max(50, hLong) * (fck / fy);
      beAshReqMm2 = Math.max(ashEq1, ashEq2);

      // Select tie diameter & leg count meeting beAshReqMm2 using parallel effective legs in governing direction
      beTieLegs = beLengthMm > 600 ? 4 : 2;
      beTieDiaMm = 8;
      for (const legs of beLengthMm > 600 ? [4, 6, 8] : [2, 4, 6]) {
        const effParallelLegs = legs === 2 ? 2 : legs === 4 ? 3 : Math.floor(legs / 2) + 1;
        let matched = false;
        for (const td of [8, 10, 12, 16]) {
          if (effParallelLegs * barAreaMm2(td) >= beAshReqMm2) {
            beTieLegs = legs;
            beTieDiaMm = td;
            matched = true;
            break;
          }
        }
        if (matched) break;
      }
      beConfiningHeightMm = Math.round(Math.max(Lw_mm, (wallTotalHeightM * 1000) / 6));

      codeNotes.push(
        `IS 13920 Cl. 10.4.1 SBE TRIGGERED: fc_max=${edgeCompStress_MPa!.toFixed(2)} MPa > 0.2*fck=${sbeTriggerMPa.toFixed(2)} MPa (continue until fc < ${(0.15 * fck).toFixed(2)} MPa).`
      );
      codeNotes.push(
        `SBE ${beWidthMm}x${beLengthMm} mm: ${beMainBars} each end, ${beTieLegs}L-T${beTieDiaMm} @ ${beTieSpacingMm} mm c/c (A_sh,req=${beAshReqMm2.toFixed(0)} mm²).`
      );
    } else if (edgeCompStress_MPa !== null && allDemands.length > 0) {
      // HIGH-04: When SBE is NOT triggered, step up distributed vertical steel (up to 4% max, IS 13920 Cl. 10.1.4/10.3) if flexure governs!
      const checkVertRatioOk = (rhoRatio: number) =>
        allDemands.every((dCand) => {
          const cap = computeWallFlexuralCapacityKNm({
            Lw_mm,
            tw_mm,
            fck,
            fy,
            Pu_kN: dCand.Pu_kN,
            coverMm,
            rhoVertRatio: rhoRatio,
            beLengthMm: 0,
            beSteelAreaEachMm2: 0,
          });
          return Math.abs(dCand.Mu_kNm) <= cap;
        });
      if (!checkVertRatioOk(vert.rhoPct / 100)) {
        for (const targetRho of [0.004, 0.006, 0.008, 0.012, 0.016, 0.02, 0.025, 0.03, 0.04]) {
          const candVert = chooseDistributedBarAndSpacing({
            tw_mm,
            Lw_mm,
            reqAsPerMeterMm2: targetRho * tw_mm * 1000,
            curtains,
            preferredMinDiaMm: preferredMeshDia,
          });
          vert = candVert;
          tauC_MPa = getIS456TauC(fck, vert.rhoPct);
          if (checkVertRatioOk(vert.rhoPct / 100)) break;
        }
        codeNotes.push(`Vertical distributed steel stepped to ${vert.rhoPct.toFixed(2)}% (T${vert.diaMm}@${vert.spacingMm}) to satisfy axial-flexure across all ULS combos without SBE.`);
      }
      codeNotes.push(
        `IS 13920 Cl. 10.4.1: No Special Boundary Element required (fc_max=${edgeCompStress_MPa.toFixed(2)} MPa <= 0.2*fck=${sbeTriggerMPa.toFixed(2)} MPa).`
      );
    }

    // Flexural / axial-bending capacity check (IS 13920 Cl. 10.3)
    let flexureRatio: number | null = null;
    let shearRatio: number | null = null;
    let axialStressRatio: number | null = null;
    let shearStressOk: boolean | null = null;
    let unityRatio: number | null = null;
    let status: 'Pass' | 'Fail' | 'Unanalyzed' = 'Unanalyzed';
    let governingCheck = 'Awaiting Analysis';
    const failReasons: string[] = [];
    const remedies: string[] = [];

    if (!thicknessOk) {
      failReasons.push(`t=${tw_mm} mm < 150 mm`);
      remedies.push('Increase shear wall thickness to at least 150 mm (200 mm recommended for double-curtain seismic detailing).');
    }

    if (demand && tauV_MPa !== null) {
      if (demand.usedEnvelopeFallback) {
        codeNotes.push('Demand recovered from active envelope forces (re-run full combo analysis for simultaneous signed pairing).');
      } else if (demand.usedBoundaryCouple) {
        codeNotes.push('Demand recovered from simultaneous X-strut horizontal shear equilibrium + boundary-column overturning couple.');
      } else {
        codeNotes.push('Demand recovered from simultaneous X-strut axial equilibrium (no dedicated boundary columns attached).');
      }

      shearStressOk = tauV_MPa <= tauCMax_MPa;
      const maxShearResRatio = tauV_MPa / Math.max(0.01, tauCMax_MPa);
      const horizProvAs = horiz.providedAsPerMeterMm2;
      const vCapKN =
        (Math.min(tauCMax_MPa, tauC_MPa + (0.87 * fyShear * horizProvAs) / (1000 * tw_mm)) * tw_mm * dw_mm) / 1000;
      shearRatio = Math.max(maxShearResRatio, demand.Vu_kN / Math.max(1, vCapKN));

      // HIGH-03: Evaluate axial-flexure & axial compression across ALL ULS combinations (catches 0.9DL±1.5EQ uplift!)
      const beAsEach = needsBoundaryElement ? beMainBarCount * barAreaMm2(beMainBarDiaMm) : 0;
      const puCapMaxKN = (0.45 * fck * tw_mm * Lw_mm) / 1000;
      let worstFlexRatio = 0;
      let worstFlexDemand = demand;
      let muCapKNm = 0;
      let worstAxialRatio = 0;
      for (const dCand of allDemands) {
        const capCand = computeWallFlexuralCapacityKNm({
          Lw_mm,
          tw_mm,
          fck,
          fy,
          Pu_kN: dCand.Pu_kN,
          coverMm,
          rhoVertRatio: vert.rhoPct / 100,
          beLengthMm,
          beSteelAreaEachMm2: beAsEach,
        });
        const rFlex = capCand > 1 ? Math.abs(dCand.Mu_kNm) / capCand : dCand.Mu_kNm > 1 ? 9.99 : 0;
        if (rFlex >= worstFlexRatio) {
          worstFlexRatio = rFlex;
          worstFlexDemand = dCand;
          muCapKNm = capCand;
        }
        const rAx = dCand.Pu_kN > 0 ? dCand.Pu_kN / Math.max(1, puCapMaxKN) : 0;
        if (rAx > worstAxialRatio) worstAxialRatio = rAx;
      }
      flexureRatio = worstFlexRatio;
      axialStressRatio = worstAxialRatio;

      unityRatio = Math.max(shearRatio, flexureRatio, axialStressRatio, thicknessOk ? 0 : 150 / Math.max(1, tw_mm));

      if (shearRatio === unityRatio) governingCheck = shearStressOk ? 'Shear (IS 13920 Cl. 10.2)' : 'Max Shear Stress (IS 456 T20)';
      else if (flexureRatio === unityRatio) governingCheck = `Axial-Flexure (IS 13920 Cl. 10.3 · ${worstFlexDemand.governingComboName})`;
      else if (axialStressRatio === unityRatio) governingCheck = 'Axial Compression Limit';
      else governingCheck = 'Min Thickness (IS 13920 Cl. 10.1.2)';

      if (!shearStressOk) {
        failReasons.push(`tau_v=${tauV_MPa.toFixed(2)} > tau_c,max=${tauCMax_MPa.toFixed(2)} MPa`);
        remedies.push(`Increase wall thickness above ${Math.ceil((tw_mm * tauV_MPa) / tauCMax_MPa / 25) * 25} mm, extend wall length Lw, or upgrade concrete grade above M${fck}.`);
      } else if (shearRatio > 1.0) {
        failReasons.push(`Shear D/C=${shearRatio.toFixed(2)} > 1.00`);
        remedies.push('Reduce horizontal bar spacing or increase horizontal bar diameter / wall thickness.');
      }
      if (flexureRatio > 1.0) {
        failReasons.push(`Flexure D/C=${flexureRatio.toFixed(2)} > 1.00 (Mu=${worstFlexDemand.Mu_kNm.toFixed(0)} vs ${muCapKNm.toFixed(0)} kNm)`);
        remedies.push('Add/enlarge Special Boundary Elements, increase longitudinal boundary steel, lengthen Lw, or add coupled shear walls.');
      }
      if (axialStressRatio > 1.0) {
        failReasons.push(`Axial D/C=${axialStressRatio.toFixed(2)} > 1.00`);
        remedies.push(`Increase wall thickness tw or concrete grade M${Math.min(80, fck + 10)}.`);
      }

      status = thicknessOk && shearStressOk && shearRatio <= 1.0 && flexureRatio <= 1.0 && axialStressRatio <= 1.0
        ? 'Pass'
        : 'Fail';
    } else {
      codeNotes.push('Model not analyzed (or wall strut forces unavailable): minimum IS 13920 Cl. 10.1 detailing shown; demand checks pending analysis.');
      if (!thicknessOk) {
        status = 'Fail';
        governingCheck = 'Min Thickness (IS 13920 Cl. 10.1.2)';
        unityRatio = 150 / Math.max(1, tw_mm);
      } else {
        status = 'Unanalyzed';
        governingCheck = 'Awaiting Analysis';
      }
    }

    const crossTieNote =
      curtains === 2
        ? `Cross-ties (T8 @ ${Math.min(450, Math.max(200, Math.round(vert.spacingMm * 2)))} mm staggered) linking both curtains per SP 34 / IS 13920.`
        : 'Single central curtain (verify min cover each face).';

    return {
      id: panel.key,
      storyIndex,
      storyTag: panel.storyTag,
      elevationM: Math.min(panel.bI.y, panel.bJ.y),
      wallGroup,
      orientation: panel.dir,
      Lw_m,
      Hw_m,
      tw_mm,
      fck,
      fy,
      Pu_kN: demand ? demand.Pu_kN : null,
      Vu_kN: demand ? demand.Vu_kN : null,
      Mu_kNm: demand ? demand.Mu_kNm : null,
      tauV_MPa,
      tauC_MPa,
      tauCMax_MPa,
      vertBarDia: vert.diaMm,
      vertBarSpacingMm: vert.spacingMm,
      horizBarDia: horiz.diaMm,
      horizBarSpacingMm: horiz.spacingMm,
      rhoVertPct: vert.rhoPct,
      rhoHorizPct: horiz.rhoPct,
      curtains,
      needsBoundaryElement,
      edgeCompStress_MPa,
      beLengthMm,
      beWidthMm,
      beMainBars,
      beMainBarDiaMm,
      beMainBarCount,
      beTieDiaMm,
      beTieSpacingMm,
      beTieLegs,
      beAshReqMm2,
      beConfiningHeightMm,
      aspectRatioHwLw,
      thicknessOk,
      shearStressOk,
      flexureRatio,
      shearRatio,
      axialStressRatio,
      unityRatio,
      status,
      governingCheck,
      governingComboName: demand?.governingComboName,
      codeNotes,
      remedyNote:
        failReasons.length > 0
          ? `${failReasons.join('; ')}. Remedy: ${remedies.join(' ')}`
          : status === 'Pass'
            ? 'All IS 13920:2016 Cl. 10 & IS 456:2000 checks satisfied.'
            : 'Run structural analysis to verify factored axial, shear, and flexural demands.',
      frameIds: panel.frameIds,
      boundaryColumnIds,
      crossTieNote,
      clearCoverMm: coverMm,
      concreteVolM3: (tw_mm / 1000) * Lw_m * Hw_m,
      formworkAreaM2: 2 * Lw_m * Hw_m,
      wallTotalHeightM,
    };
  });

  // Sort cleanly by story ascending, orientation X then Z, then ID
  return out.sort((a, b) => {
    if (a.storyIndex !== b.storyIndex) return a.storyIndex - b.storyIndex;
    if (a.orientation !== b.orientation) return a.orientation.localeCompare(b.orientation);
    return a.id.localeCompare(b.id);
  });
}
