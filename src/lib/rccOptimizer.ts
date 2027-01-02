import {
  AnalysisResults,
  ConcreteCode,
  DesignSafetyFactors,
  Frame,
  Joint,
  LoadCase,
  LoadCombination,
  Material,
  RCDesignSpecs,
  Section,
  Slab,
  SolverOptions,
  SteelCode,
} from '../types';
import { checkFrameCapacity } from './designEngine';
import { solveStructure3D } from '../solver3D';

export interface RccOptimizationChange {
  frameId: string;
  memberType: Frame['type'];
  action: 'Rebar % / Detailing' | 'Concrete Grade + Rebar %' | 'Size + Grade + Rebar %';
  oldSectionName: string;
  newSectionName: string;
  oldGrade: string;
  newGrade: string;
  oldPtPct: number;
  newPtPct: number;
  mainBarsText?: string;
  shearStirrupsText?: string;
  oldRatio: number;
  newRatio: number;
}

export interface RccUnsolvedMember {
  frameId: string;
  memberType: Frame['type'];
  sectionName: string;
  ratio: number;
  governingForce: string;
  remedyNote: string;
}

export interface RccOptimizationResult {
  frames: Frame[];
  sections: Section[];
  materials: Material[];
  results: AnalysisResults;
  changedMembers: RccOptimizationChange[];
  rebarOnlyCount: number;
  gradeOnlyCount: number;
  resizedCount: number;
  unsolvedMembers: RccUnsolvedMember[];
  iterations: number;
  remainingFailCount: number;
}

/**
 * Standard Indian civil engineering practice RCC Beam sizes (width b × depth D in mm),
 * aligned with 230 mm (9") brick walls, 300 mm (12") commercial framing, and deeper transfer beams.
 * Ordered ascending by cross-sectional area so the optimizer chooses the most economical passing size.
 */
export const INDIAN_RCC_BEAM_SIZES_MM: ReadonlyArray<readonly [number, number]> = [
  [200, 300],
  [230, 300],
  [200, 350],
  [230, 350],
  [230, 380],
  [230, 400],
  [230, 450],
  [230, 500],
  [230, 525],
  [230, 550],
  [300, 450],
  [230, 600],
  [300, 500],
  [300, 550],
  [300, 600],
  [300, 675],
  [350, 600],
  [300, 750],
  [350, 700],
  [400, 600],
  [350, 750],
  [400, 700],
  [400, 750],
  [400, 800],
  [450, 750],
  [400, 900],
  [450, 900],
  [500, 900],
  [500, 1000],
  [600, 1000],
  [600, 1200],
  [600, 1500],
  [750, 1500],
  // Transfer / outrigger / coupling beams (IS 16700:2017 tall concrete buildings)
  [750, 1800],
  [900, 1800],
  [900, 2000],
  [1000, 2000],
  [1000, 2200],
  [1200, 2400],
  [1200, 2500],
  [1400, 2800],
];

/**
 * Standard Indian civil engineering practice rectangular/square RCC Column sizes (b × D in mm),
 * ordered ascending by area (covering residential G+1..G+3 through mid/high-rise commercial frames).
 */
export const INDIAN_RCC_COLUMN_RECT_SIZES_MM: ReadonlyArray<readonly [number, number]> = [
  [230, 300],
  [230, 380],
  [300, 300],
  [230, 450],
  [300, 375],
  [230, 525],
  [300, 450],
  [230, 600],
  [300, 525],
  [350, 450],
  [400, 400],
  [300, 600],
  [400, 500],
  [450, 450],
  [350, 600],
  [300, 750],
  [400, 600],
  [500, 500],
  [450, 600],
  [400, 750],
  [500, 600],
  [450, 750],
  [600, 600],
  [500, 750],
  [450, 900],
  [600, 750],
  [500, 900],
  [600, 900],
  [750, 750],
  [600, 1050],
  [750, 900],
  [900, 900],
  [750, 1200],
  [1000, 1000],
  [900, 1200],
  [1200, 1200],
  [1500, 1500],
  // Supertall mega-columns (IS 16700:2017)
  [1500, 1800],
  [1800, 1800],
  [1800, 2000],
  [2000, 2000],
  [2000, 2200],
  [2200, 2200],
  [2200, 2500],
  [2500, 2500],
  [2500, 3000],
  [3000, 3000],
];

/**
 * Standard Indian circular RCC column / pier diameters (mm).
 */
export const INDIAN_RCC_COLUMN_CIRC_SIZES_MM: ReadonlyArray<number> = [
  300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 900, 1000, 1100, 1200, 1400, 1500, 1600, 1800, 2000, 2200, 2500,
];

/**
 * Standard Indian concrete grades (f_ck in MPa):
 * IS 456:2000 Table 2 (M20–M60) + High-Strength Concrete (IS 456 Amd. 4/5, IS 10262:2019, IS 16700:2017: M65–M100).
 */
export const INDIAN_CONCRETE_GRADES_MPA: ReadonlyArray<number> = [
  20, 25, 30, 35, 40, 45, 50, 55, 60, 65, 70, 75, 80, 90, 100,
];

/** SP 34:1987 practical bar diameters (mm) by member type */
const SP34_BEAM_BAR_DIAS: ReadonlyArray<number> = [12, 16, 20, 25, 28, 32];
const SP34_COL_BAR_DIAS: ReadonlyArray<number> = [16, 20, 25, 28, 32, 36, 40];

function pickPracticalBarDia(minDimMm: number, memberType: Frame['type'], fallbackDia: number): number {
  if (memberType === 'Beam') {
    if (minDimMm >= 600) return Math.max(fallbackDia, 25);
    if (minDimMm >= 350) return Math.max(fallbackDia, 20);
    return Math.max(12, fallbackDia);
  }
  if (minDimMm >= 1600) return Math.max(fallbackDia, 36);
  if (minDimMm >= 1000) return Math.max(fallbackDia, 32);
  if (minDimMm >= 600) return Math.max(fallbackDia, 25);
  return Math.max(16, fallbackDia);
}

function buildConcreteMaterial(fck: number, existing: Material[]): Material {
  const found = existing.find((m) => m.type === 'Concrete' && Math.abs(m.f_yield_or_c - fck) < 0.5);
  if (found) return found;
  let uniqueId = `M_RCC_M${fck}`;
  let idx = 1;
  while (existing.some((m) => m.id === uniqueId)) {
    uniqueId = `M_RCC_M${fck}_${idx++}`;
  }
  const mat: Material = {
    id: uniqueId,
    name: `M${fck} Concrete (IS 456)`,
    type: 'Concrete',
    // IS 456:2000 Cl. 6.2.3.1: Ec = 5000 * sqrt(fck) MPa = 5 * sqrt(fck) GPa
    E: Number((5 * Math.sqrt(fck)).toFixed(2)),
    unitWeight: 25.0,
    f_yield_or_c: fck,
    poissonRatio: 0.2,
  };
  existing.push(mat);
  return mat;
}

function getOrCreateRccSection(
  curSections: Section[],
  material: Material,
  shape: 'Rectangular' | 'Circular',
  widthM: number,
  depthM: number,
  memberType: Frame['type']
): Section {
  const isBeamMember = memberType === 'Beam';
  const existing = curSections.find((s) => {
    if (
      s.materialId !== material.id ||
      s.shape !== shape ||
      Math.abs(s.width - widthM) >= 0.002 ||
      Math.abs(s.depth - depthM) >= 0.002
    ) {
      return false;
    }
    const lowerName = (s.name || '').toLowerCase();
    // Never assign a section labeled "Beam" to a Column or "Col" to a Beam
    if (isBeamMember && (lowerName.includes('col') || lowerName.includes('brace'))) return false;
    if (!isBeamMember && lowerName.includes('beam')) return false;
    return true;
  });
  if (existing) return existing;

  const gradeTag = `M${Math.round(material.f_yield_or_c)}`;
  const prefix = memberType === 'Beam' ? 'RC Beam' : memberType === 'Brace' ? 'RC Brace' : 'RC Col';
  const dimLabel =
    shape === 'Circular'
      ? `Ø${Math.round(depthM * 1000)}`
      : `${Math.round(widthM * 1000)}x${Math.round(depthM * 1000)}`;
  const baseId = `S_RCC_${memberType === 'Beam' ? 'B' : 'C'}_${dimLabel.replace(/[^\d]/g, '')}_${gradeTag}`;
  let uniqueId = baseId;
  let suffix = 1;
  while (curSections.some((s) => s.id === uniqueId)) {
    uniqueId = `${baseId}_${suffix++}`;
  }
  const created: Section = {
    id: uniqueId,
    name: `${prefix} ${dimLabel} (${gradeTag})`,
    materialId: material.id,
    shape,
    width: Number(widthM.toFixed(3)),
    depth: Number(depthM.toFixed(3)),
  };
  curSections.push(created);
  return created;
}

/**
 * IS 456:2000 Iterative RCC Auto-Optimizer:
 * Replaces failing concrete beams, columns, and braces with the smallest economical
 * realistic Indian standard RCC section (and steps up concrete grade M20->M50 only if needed),
 * re-running 3D DSM analysis iteratively to account for self-weight & stiffness redistribution.
 */
export function optimizeRccStructure(params: {
  joints: Joint[];
  frames: Frame[];
  slabs: Slab[];
  materials: Material[];
  sections: Section[];
  loadCases: LoadCase[];
  combinations: LoadCombination[];
  activeComboId: string;
  steelCode: SteelCode;
  concreteCode: ConcreteCode;
  designSpecs?: RCDesignSpecs;
  solverOptions?: SolverOptions;
  safetyFactors?: DesignSafetyFactors;
  targetMaxRatio?: number;
  allowDownsize?: boolean;
  allowGradeUpgrade?: boolean;
}): RccOptimizationResult {
  const {
    joints,
    slabs,
    loadCases,
    combinations,
    activeComboId,
    steelCode,
    concreteCode,
    designSpecs,
    solverOptions,
    safetyFactors,
    targetMaxRatio = 0.88,
    allowDownsize = false,
    allowGradeUpgrade = true,
  } = params;

  let curFrames = params.frames.map((f) => ({ ...f }));
  const curSections = params.sections.map((s) => ({ ...s }));
  const curMaterials = params.materials.map((m) => ({ ...m }));

  const initialInfoByFrame: Record<string, { sectionName: string; grade: string; ptPct: number; ratio: number; ovKey: string }> = {};
  const jointById = new Map(joints.map((j) => [j.id, j]));
  const slabNodeIdsSet = slabs.map((s) => new Set(s.nodeIds));
  const isSlabBeam = (f: Frame) =>
    f.type === 'Beam' && slabNodeIdsSet.some((set) => set.has(f.nodeI) && set.has(f.nodeJ));

  const runAnalysis = () =>
    solveStructure3D(
      joints,
      curFrames,
      slabs,
      curMaterials,
      curSections,
      loadCases,
      combinations,
      activeComboId,
      steelCode,
      concreteCode,
      designSpecs,
      solverOptions,
      safetyFactors
    );

  let latestResults = runAnalysis();
  if (!latestResults.isAnalyzed) {
    return {
      frames: curFrames,
      sections: curSections,
      materials: curMaterials,
      results: latestResults,
      changedMembers: [],
      rebarOnlyCount: 0,
      gradeOnlyCount: 0,
      resizedCount: 0,
      unsolvedMembers: [],
      iterations: 0,
      remainingFailCount: 0,
    };
  }

  curFrames.forEach((f) => {
    const s = curSections.find((sec) => sec.id === f.sectionId);
    const m = s ? curMaterials.find((mat) => mat.id === s.materialId) : undefined;
    const des = latestResults.frameForces[f.id]?.design;
    initialInfoByFrame[f.id] = {
      sectionName: s?.name || f.sectionId,
      grade: m ? `M${Math.round(m.f_yield_or_c)}` : 'M25',
      ptPct: des?.ptProvided ?? des?.ptRequired ?? 0,
      ratio: des?.ratio ?? 0,
      ovKey: JSON.stringify(f.rcOverrides || {}),
    };
  });

  const isConcreteWSD = concreteCode === 'IS 456 (India) - Working Stress Design';
  const getCheckCases = (res: AnalysisResults) => {
    const caseResults = res.caseResults || {};
    const nonRaw = Object.values(caseResults).filter(
      (cr) => cr.caseOrComboId !== 'ENVELOPE' && !cr.caseOrComboId.startsWith('CASE_')
    );
    if (isConcreteWSD) {
      const sls = nonRaw.filter((cr) => cr.isServiceability);
      return sls.length > 0 ? sls : nonRaw;
    }
    const uls = nonRaw.filter((cr) => !cr.isServiceability);
    return uls.length > 0 ? uls : nonRaw;
  };

  let iterations = 0;
  for (let iter = 1; iter <= 10; iter++) {
    iterations = iter;
    let changedThisIter = 0;
    const checkCases = getCheckCases(latestResults);
    const slsCases = Object.values(latestResults.caseResults || {}).filter(
      (cr) => cr.isServiceability && !cr.caseOrComboId.startsWith('CASE_')
    );

    const updatedFrames: Frame[] = [];
    for (const f of curFrames) {
      const curSect = curSections.find((s) => s.id === f.sectionId);
      if (!curSect) {
        updatedFrames.push(f);
        continue;
      }
      const curMat = curMaterials.find((m) => m.id === curSect.materialId);
      if (!curMat || curMat.type !== 'Concrete') {
        updatedFrames.push(f);
        continue;
      }

      // Never resize auto-generated equivalent shear-wall panel diagonals (SW_*),
      // as their cross-section area and eq. unitWeight encode exact Smith & Coull wall stiffness & self-weight.
      if (f.id.startsWith('SW_')) {
        updatedFrames.push(f);
        continue;
      }

      const currentDesign = latestResults.frameForces[f.id]?.design;
      if (!currentDesign) {
        updatedFrames.push(f);
        continue;
      }

      // Evaluate true worst ULS ratio across all combinations
      const nI = jointById.get(f.nodeI);
      const nJ = jointById.get(f.nodeJ);
      if (!nI || !nJ) {
        updatedFrames.push(f);
        continue;
      }
      const L = Math.hypot(nJ.x - nI.x, nJ.y - nI.y, (nJ.z || 0) - (nI.z || 0));
      const hasSlab = isSlabBeam(f);

      let slsMaxDeflMm: number | undefined;
      if (slsCases.length > 0) {
        slsMaxDeflMm = Math.max(
          ...slsCases.map((sc) => {
            const ff = sc.frameForces[f.id];
            return ff ? ff.maxRelDeflection ?? ff.maxDeflection : 0;
          })
        );
      }

      const evalOptsBase = {
        hasSupportingSlab: hasSlab,
        slsMaxDeflectionMm: slsMaxDeflMm,
        computedKz: currentDesign.effectiveLengthFactorZ,
        computedKy: currentDesign.effectiveLengthFactorY,
        computedIsSway: currentDesign.computedIsSway,
        clearLengthM: currentDesign.clearLengthM,
        clearLengthZ: currentDesign.clearLengthZ,
        clearLengthY: currentDesign.clearLengthY,
        endSupportDepthI: currentDesign.endSupportDepthI,
        endSupportDepthJ: currentDesign.endSupportDepthJ,
        isCantilever: currentDesign.isCantilever,
        pDeltaActive: Boolean(solverOptions?.pDelta),
      };
      const is3DBiaxial = currentDesign.is3DBiaxial ?? Boolean(latestResults.is3D);

      const evalSection = (
        testSect: Section,
        testMat: Material,
        testOverrides?: Frame['rcOverrides'],
        cutoffRatio?: number
      ) => {
        let maxRatio = 0;
        let maxMomentZ = 0;
        let maxMomentY = 0;
        let allDeflPass = true;
        const testFrame = testOverrides !== undefined ? { ...f, rcOverrides: testOverrides } : f;
        for (const cr of checkCases) {
          const ff = cr.frameForces[f.id];
          if (!ff) continue;
          if (cutoffRatio === undefined) {
            for (const st of ff.stations) {
              if (Math.abs(st.moment) > maxMomentZ) maxMomentZ = Math.abs(st.moment);
              if (Math.abs(st.momentY || 0) > maxMomentY) maxMomentY = Math.abs(st.momentY || 0);
            }
          }
          const d = checkFrameCapacity(
            testFrame,
            testSect,
            testMat,
            L,
            ff.stations,
            steelCode,
            concreteCode,
            designSpecs,
            safetyFactors,
            is3DBiaxial,
            {
              ...evalOptsBase,
              governingComboId: cr.caseOrComboId,
              governingComboName: cr.label,
            }
          );
          if (d.ratio > maxRatio) maxRatio = d.ratio;
          if (d.deflectionPass === false) allDeflPass = false;
          if (cutoffRatio !== undefined && maxRatio > cutoffRatio) break;
        }
        return { maxRatio, maxMomentZ, maxMomentY, allDeflPass };
      };

      const curCheck = checkCases.length > 0 ? evalSection(curSect, curMat) : { maxRatio: currentDesign.ratio, maxMomentZ: 0, maxMomentY: 0 };
      const curRatio = Math.max(curCheck.maxRatio, currentDesign.ratio);

      // Keep already-passing concrete members untouched unless downsizing is explicitly requested
      if (!allowDownsize && curRatio <= 1.0 && currentDesign.status === 'Pass') {
        updatedFrames.push(f);
        continue;
      }
      if (allowDownsize && curRatio >= 0.50 && curRatio <= targetMaxRatio) {
        updatedFrames.push(f);
        continue;
      }

      const isDuctile = Boolean(f.rcOverrides?.ductileIS13920 ?? designSpecs?.ductileIS13920);
      const userAllowedCouplers = Boolean(f.rcOverrides?.useCouplersIS16172);
      // Respect IS 13920:2016 Cl. 7.1 (4.0% max for ductile frames) and IS 456 Cl. 26.5.3.1 (4.0% standard lapped zone).
      // Never silently force IS 16172 mechanical couplers unless explicitly enabled by the engineer on that member.
      const maxColAllowedPct = userAllowedCouplers ? 6.0 : 4.0;
      const isCircular = curSect.shape === 'Circular';
      const curArea = isCircular
        ? (Math.PI * curSect.depth * curSect.depth) / 4
        : curSect.width * curSect.depth;

      const isColLike = f.type === 'Column' || (f.type === 'Brace' && !f.id.startsWith('SW_'));
      const fySteel = designSpecs?.steelGrade || 500;
      const baseBarDia = f.rcOverrides?.mainBarDia || (f.type === 'Beam' ? designSpecs?.mainBarDiaBeam || 16 : designSpecs?.mainBarDiaColumn || 20);
      const baseStirrupDia = f.rcOverrides?.stirrupDia || designSpecs?.stirrupDia || 8;
      const baseStirrupLegs = f.rcOverrides?.stirrupLegs || designSpecs?.stirrupLegs || 2;
      const curMinDimMm = Math.min(curSect.width, curSect.depth) * 1000;

      // Build practical SP 34 bar/stirrup/coupler detailing profiles for Stage 1 (inside existing section size!)
      const buildDetailingCandidates = (minDimMm: number, allowBarDowngrade: boolean): NonNullable<Frame['rcOverrides']>[] => {
        const list: NonNullable<Frame['rcOverrides']>[] = [];
        const base = f.rcOverrides ? { ...f.rcOverrides } : {};
        if (f.type === 'Beam') {
          const maxBeamPct = isDuctile ? 2.5 : 4.0;
          const barPool = SP34_BEAM_BAR_DIAS.filter((d) => allowBarDowngrade || d >= baseBarDia);
          const stirrupPairs: [number, number][] = [[baseStirrupDia, baseStirrupLegs]];
          if (minDimMm >= 200) stirrupPairs.push([10, Math.max(4, baseStirrupLegs)]);
          if (minDimMm >= 300) stirrupPairs.push([12, Math.max(6, baseStirrupLegs)]);
          if (minDimMm >= 450) stirrupPairs.push([16, Math.max(6, baseStirrupLegs)]);
          if (minDimMm >= 600) stirrupPairs.push([16, Math.max(8, baseStirrupLegs)]);
          const maxPair = stirrupPairs[stirrupPairs.length - 1];
          for (const bDia of (barPool.length > 0 ? barPool : [baseBarDia])) {
            list.push({ ...base, mainBarDia: bDia, stirrupDia: baseStirrupDia, stirrupLegs: baseStirrupLegs, maxSteelPct: maxBeamPct });
          }
          if (maxPair[0] !== baseStirrupDia || maxPair[1] !== baseStirrupLegs) {
            list.push({
              ...base,
              mainBarDia: pickPracticalBarDia(minDimMm, 'Beam', baseBarDia),
              stirrupDia: maxPair[0],
              stirrupLegs: maxPair[1],
              maxSteelPct: maxBeamPct,
            });
          }
        } else {
          // Standard lapped zone (<= 4.0%); only allow 6.0% if the engineer explicitly enabled IS 16172 couplers on this member.
          const couplerSteps: Array<{ pct: number; couplers: boolean }> = userAllowedCouplers
            ? [{ pct: 4.0, couplers: false }, { pct: 6.0, couplers: true }]
            : [{ pct: 4.0, couplers: false }];
          const bestTieDia = minDimMm >= 900 ? 16 : minDimMm >= 600 ? 12 : minDimMm >= 400 ? 12 : 10;
          const bestTieLegs = minDimMm >= 900 ? 8 : minDimMm >= 400 ? 6 : 4;
          const practicalBar = pickPracticalBarDia(minDimMm, 'Column', baseBarDia);
          const barSet = Array.from(new Set([baseBarDia, practicalBar, ...SP34_COL_BAR_DIAS.filter((d) => d >= practicalBar)])).sort((a, b) => a - b);
          for (const step of couplerSteps) {
            for (const bDia of barSet.slice(0, 3)) {
              list.push({
                ...base,
                mainBarDia: bDia,
                stirrupDia: Math.max(baseStirrupDia, bestTieDia),
                stirrupLegs: Math.max(baseStirrupLegs, bestTieLegs),
                maxSteelPct: step.pct,
                useCouplersIS16172: step.couplers,
              });
            }
          }
        }
        return list;
      };

      type Pick = {
        shape: 'Rectangular' | 'Circular';
        w: number;
        d: number;
        fck: number;
        ratio: number;
        rcOverrides?: Frame['rcOverrides'];
      };

      let chosen: Pick | null = null;
      let bestFallback: Pick | null = null;
      const trackPick = (p: Pick) => {
        if (!bestFallback || p.ratio < bestFallback.ratio) bestFallback = p;
      };

      // STAGE 1: Change ONLY reinforcement % / bar dia / stirrups / IS 16172 couplers inside existing section & grade!
      if (!allowDownsize && curRatio > 1.0) {
        const stage1Details = buildDetailingCandidates(curMinDimMm, true);
        for (const ov of stage1Details) {
          const { maxRatio } = evalSection(curSect, curMat, ov, Math.max(1.0, bestFallback ? bestFallback.ratio : Infinity));
          const p: Pick = { shape: isCircular ? 'Circular' : 'Rectangular', w: curSect.width, d: curSect.depth, fck: curMat.f_yield_or_c, ratio: maxRatio, rcOverrides: ov };
          trackPick(p);
          if (maxRatio <= 1.0) {
            chosen = p;
            break;
          }
        }
      }

      // Compute max compression demand once for fast analytical Puz pre-filtering
      let maxPuCompKN = 0;
      if (isColLike) {
        for (const cr of checkCases) {
          const ff = cr.frameForces[f.id];
          if (!ff) continue;
          for (const st of ff.stations) {
            if (-st.axial > maxPuCompKN) maxPuCompKN = -st.axial;
          }
        }
      }
      const maxColSteelFrac = maxColAllowedPct / 100; // 4.0% standard/IS 13920; 6.0% only when user enables IS 16172 couplers
      const wsdSigmaSc = fySteel <= 250 ? 130 : 190;
      const getWsdSigmaCc = (fc: number) =>
        fc <= 15 ? 4.0
        : fc <= 20 ? 5.0
        : fc <= 25 ? 6.0
        : fc <= 30 ? 8.0
        : fc <= 35 ? 9.0
        : fc <= 40 ? 10.0
        : fc <= 45 ? 11.0
        : fc <= 50 ? 12.0
        : fc <= 55 ? 13.0
        : fc <= 60 ? 14.0
        : 14.0 + (fc - 60) * 0.2;

      const gradeCandidates: number[] = [curMat.f_yield_or_c];
      if (allowGradeUpgrade) {
        for (const g of INDIAN_CONCRETE_GRADES_MPA) {
          if (g > curMat.f_yield_or_c + 0.5) gradeCandidates.push(g);
        }
      }

      // STAGE 2: Upgrade concrete grade inside EXISTING section size — capped at standard M40 (IS 456)
      // so normal G+1..G+10 buildings resize columns realistically instead of jumping to M80/M100!
      // (High-strength grades M45–M100 remain available in Stage 3 once larger standard sizes are checked.)
      const stage2GradeCap = Math.max(40, curMat.f_yield_or_c);
      if (!chosen && !allowDownsize && allowGradeUpgrade && gradeCandidates.length > 1) {
        const curOv: Frame['rcOverrides'] = {
          ...(f.rcOverrides || {}),
          mainBarDia: pickPracticalBarDia(curMinDimMm, f.type, baseBarDia),
          stirrupDia: Math.max(baseStirrupDia, isColLike && curMinDimMm >= 600 ? 12 : baseStirrupDia),
          stirrupLegs: Math.max(baseStirrupLegs, curMinDimMm >= 600 ? 6 : curMinDimMm >= 300 ? 4 : baseStirrupLegs),
          maxSteelPct: f.type === 'Beam' ? (isDuctile ? 2.5 : 4.0) : maxColAllowedPct,
          useCouplersIS16172: isColLike && userAllowedCouplers ? true : undefined,
        };
        for (let gIdx = 1; gIdx < gradeCandidates.length; gIdx++) {
          const fck = gradeCandidates[gIdx];
          if (fck > stage2GradeCap) break;
          if (isColLike && maxPuCompKN > 0) {
            const agMm2 = curArea * 1e6;
            const pMaxCapKN = isConcreteWSD
              ? (getWsdSigmaCc(fck) * (1 - maxColSteelFrac) + wsdSigmaSc * maxColSteelFrac) * agMm2 * 1e-3
              : (0.45 * fck * (1 - maxColSteelFrac) + 0.75 * fySteel * maxColSteelFrac) * agMm2 * 1e-3;
            if (maxPuCompKN > pMaxCapKN * 1.001) continue;
          }
          const testMat: Material = {
            id: `__TMP_M${fck}`,
            name: `M${fck} Concrete`,
            type: 'Concrete',
            E: Number((5 * Math.sqrt(fck)).toFixed(2)),
            unitWeight: 25.0,
            f_yield_or_c: fck,
            poissonRatio: 0.2,
          };
          const cutoff = bestFallback ? Math.max(targetMaxRatio, bestFallback.ratio) : undefined;
          const { maxRatio } = evalSection(curSect, testMat, curOv, cutoff);
          const p: Pick = { shape: isCircular ? 'Circular' : 'Rectangular', w: curSect.width, d: curSect.depth, fck, ratio: maxRatio, rcOverrides: curOv };
          trackPick(p);
          if (maxRatio <= 1.0) {
            chosen = p;
            break;
          }
        }
      }

      // STAGE 3: Upgrade section dimensions (+ grade + practical SP 34 detailing & IS 16172 couplers)
      if (!chosen) {
        const candidates: Array<{ shape: 'Rectangular' | 'Circular'; w: number; d: number; area: number }> = [];
        if (isCircular) {
          for (const diaMm of INDIAN_RCC_COLUMN_CIRC_SIZES_MM) {
            if (isDuctile && diaMm < 300) continue;
            const d = diaMm / 1000;
            candidates.push({ shape: 'Circular', w: d, d, area: (Math.PI * d * d) / 4 });
          }
        } else if (f.type === 'Beam') {
          const minPracticalDepthM = Math.min(0.6, L / 16);
          for (const [bMm, dMm] of INDIAN_RCC_BEAM_SIZES_MM) {
            if (isDuctile && (bMm < 200 || bMm / dMm < 0.30)) continue;
            const w = bMm / 1000;
            const d = dMm / 1000;
            if (!allowDownsize && d + 0.005 < minPracticalDepthM && curRatio > 1.0) continue;
            candidates.push({ shape: 'Rectangular', w, d, area: w * d });
          }
          if (candidates.length === 0) {
            for (const [bMm, dMm] of INDIAN_RCC_BEAM_SIZES_MM) {
              const w = bMm / 1000;
              const d = dMm / 1000;
              candidates.push({ shape: 'Rectangular', w, d, area: w * d });
            }
          }
        } else {
          const swapForMinorAxis = curCheck.maxMomentY > curCheck.maxMomentZ * 1.15;
          for (const [bMm, dMm] of INDIAN_RCC_COLUMN_RECT_SIZES_MM) {
            if (isDuctile && (Math.min(bMm, dMm) < 300 || bMm / dMm < 0.40)) continue;
            const w0 = bMm / 1000;
            const d0 = dMm / 1000;
            const area = w0 * d0;
            candidates.push({
              shape: 'Rectangular',
              w: swapForMinorAxis ? d0 : w0,
              d: swapForMinorAxis ? w0 : d0,
              area,
            });
            if (bMm !== dMm && (is3DBiaxial || curCheck.maxMomentY > 1e-3 || swapForMinorAxis)) {
              candidates.push({
                shape: 'Rectangular',
                w: swapForMinorAxis ? w0 : d0,
                d: swapForMinorAxis ? d0 : w0,
                area,
              });
            }
          }
        }

        const areaCandidates = allowDownsize
          ? candidates
          : candidates.filter((cand) => cand.area >= curArea * 0.98);

        // Beams: designEngine sizes Ast tightly around Mu_design (so passing beams naturally sit at ~0.92-0.999);
        // requiring <= 0.88 forces absurdly deep beams (e.g. 600x1500) solely to trigger astMin rounding!
        // Require <= 1.00 (and prefer deflection-passing L/d!). Columns keep modest margin (<= 0.94) for redistribution.
        const acceptLimit = f.type === 'Beam' ? 1.0 : Math.min(1.0, Math.max(targetMaxRatio, 0.94));
        let firstStrengthPass: Pick | null = null;

        for (let gIdx = 0; gIdx < gradeCandidates.length; gIdx++) {
          const fck = gradeCandidates[gIdx];
          const testMat: Material =
            Math.abs(fck - curMat.f_yield_or_c) < 0.5
              ? curMat
              : {
                  id: `__TMP_M${fck}`,
                  name: `M${fck} Concrete`,
                  type: 'Concrete',
                  E: Number((5 * Math.sqrt(fck)).toFixed(2)),
                  unitWeight: 25.0,
                  f_yield_or_c: fck,
                  poissonRatio: 0.2,
                };

          for (let cIdx = 0; cIdx < areaCandidates.length; cIdx++) {
            const cand = areaCandidates[cIdx];
            if (isColLike && maxPuCompKN > 0) {
              const agMm2 = cand.area * 1e6;
              const pMaxCapKN = isConcreteWSD
                ? (getWsdSigmaCc(fck) * (1 - maxColSteelFrac) + wsdSigmaSc * maxColSteelFrac) * agMm2 * 1e-3
                : (0.45 * fck * (1 - maxColSteelFrac) + 0.75 * fySteel * maxColSteelFrac) * agMm2 * 1e-3;
              const isLastOverall = gIdx === gradeCandidates.length - 1 && cIdx === areaCandidates.length - 1;
              if (maxPuCompKN > pMaxCapKN * 1.001 && (!isLastOverall || bestFallback !== null)) {
                continue;
              }
            }
            const candMinDimMm = Math.min(cand.w, cand.d) * 1000;
            const candOv: Frame['rcOverrides'] = {
              ...(f.rcOverrides || {}),
              mainBarDia: pickPracticalBarDia(candMinDimMm, f.type, baseBarDia),
              stirrupDia: Math.max(baseStirrupDia, isColLike && candMinDimMm >= 900 ? 16 : isColLike && candMinDimMm >= 600 ? 12 : baseStirrupDia),
              stirrupLegs: Math.max(baseStirrupLegs, candMinDimMm >= 900 ? 8 : candMinDimMm >= 600 ? 6 : candMinDimMm >= 400 ? 4 : baseStirrupLegs),
              maxSteelPct: f.type === 'Beam' ? (isDuctile ? 2.5 : 4.0) : maxColAllowedPct,
              useCouplersIS16172: isColLike && userAllowedCouplers ? true : undefined,
            };
            const testSect: Section = {
              id: curSect.id,
              name: curSect.name,
              materialId: testMat.id,
              shape: cand.shape,
              width: cand.w,
              depth: cand.d,
            };
            const cutoff = bestFallback ? Math.max(acceptLimit, bestFallback.ratio) : undefined;
            const { maxRatio, allDeflPass } = evalSection(testSect, testMat, candOv, cutoff);
            const pick: Pick = { shape: cand.shape, w: cand.w, d: cand.d, fck, ratio: maxRatio, rcOverrides: candOv };
            trackPick(pick);
            if (maxRatio <= acceptLimit) {
              if (f.type !== 'Beam' || allDeflPass) {
                chosen = pick;
                break;
              }
              if (!firstStrengthPass) firstStrengthPass = pick;
            }
          }
          if (chosen) break;
        }
        if (!chosen && firstStrengthPass) chosen = firstStrengthPass;
      }

      const finalPick =
        chosen || (bestFallback && bestFallback.ratio < curRatio - 1e-4 ? bestFallback : null);
      if (!finalPick) {
        updatedFrames.push(f);
        continue;
      }

      const finalMat =
        Math.abs(finalPick.fck - curMat.f_yield_or_c) < 0.5
          ? curMat
          : buildConcreteMaterial(finalPick.fck, curMaterials);
      const finalSect = getOrCreateRccSection(
        curSections,
        finalMat,
        finalPick.shape,
        finalPick.w,
        finalPick.d,
        f.type
      );

      const ovChanged = JSON.stringify(finalPick.rcOverrides || {}) !== JSON.stringify(f.rcOverrides || {});
      if (finalSect.id !== f.sectionId || ovChanged) {
        changedThisIter++;
        updatedFrames.push({ ...f, sectionId: finalSect.id, rcOverrides: finalPick.rcOverrides });
      } else {
        updatedFrames.push(f);
      }
    }

    curFrames = updatedFrames;
    if (changedThisIter === 0) break;

    latestResults = runAnalysis();
    if (!latestResults.isAnalyzed) break;
  }

  const changedMembers: RccOptimizationChange[] = [];
  const unsolvedMembers: RccUnsolvedMember[] = [];
  let rebarOnlyCount = 0;
  let gradeOnlyCount = 0;
  let resizedCount = 0;
  let remainingFailCount = 0;

  curFrames.forEach((f) => {
    const newSect = curSections.find((s) => s.id === f.sectionId);
    const newMat = newSect ? curMaterials.find((m) => m.id === newSect.materialId) : undefined;
    const des = latestResults.frameForces[f.id]?.design;
    const newRatio = des?.ratio ?? 0;
    const newName = newSect?.name || f.sectionId;
    const newGrade = newMat ? `M${Math.round(newMat.f_yield_or_c)}` : 'M25';
    const isConc = newMat?.type === 'Concrete';
    if (isConc && (newRatio > 1.0 || des?.status === 'Fail')) {
      remainingFailCount++;
      unsolvedMembers.push({
        frameId: f.id,
        memberType: f.type,
        sectionName: newName,
        ratio: newRatio,
        governingForce: des?.governingForce || 'Combined',
        remedyNote: f.id.startsWith('SW_')
          ? 'Equivalent shear-wall panel strut overloaded: regenerate lateral core with thicker RCC shear wall via "+ Core" (IS 13920 Cl. 10 / IS 16700:2017).'
          : des?.remedyNote ||
            'Add RCC shear walls/outriggers (IS 16700:2017) or switch to composite steel-concrete section (IS 11384:1985).',
      });
    }
    const init = initialInfoByFrame[f.id];
    const ovChanged = init && JSON.stringify(f.rcOverrides || {}) !== init.ovKey;
    if (init && (newName !== init.sectionName || ovChanged)) {
      const dimFromName = (nm: string) => (nm.match(/Ø?\d+(?:x\d+)?/) || [nm])[0];
      const sameDims = dimFromName(newName) === dimFromName(init.sectionName);
      const action: RccOptimizationChange['action'] =
        newName === init.sectionName
          ? 'Rebar % / Detailing'
          : sameDims && newGrade !== init.grade
            ? 'Concrete Grade + Rebar %'
            : 'Size + Grade + Rebar %';
      if (action === 'Rebar % / Detailing') rebarOnlyCount++;
      else if (action === 'Concrete Grade + Rebar %') gradeOnlyCount++;
      else resizedCount++;
      changedMembers.push({
        frameId: f.id,
        memberType: f.type,
        action,
        oldSectionName: init.sectionName,
        newSectionName: newName,
        oldGrade: init.grade,
        newGrade,
        oldPtPct: init.ptPct,
        newPtPct: des?.ptProvided ?? des?.ptRequired ?? 0,
        mainBarsText: des?.mainBarsText,
        shearStirrupsText: des?.shearStirrupsText,
        oldRatio: init.ratio,
        newRatio,
      });
    }
  });

  return {
    frames: curFrames,
    sections: curSections,
    materials: curMaterials,
    results: latestResults,
    changedMembers,
    rebarOnlyCount,
    gradeOnlyCount,
    resizedCount,
    unsolvedMembers,
    iterations,
    remainingFailCount,
  };
}
