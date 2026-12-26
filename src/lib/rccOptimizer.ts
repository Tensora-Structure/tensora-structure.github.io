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
  oldSectionName: string;
  newSectionName: string;
  oldGrade: string;
  newGrade: string;
  oldRatio: number;
  newRatio: number;
}

export interface RccOptimizationResult {
  frames: Frame[];
  sections: Section[];
  materials: Material[];
  results: AnalysisResults;
  changedMembers: RccOptimizationChange[];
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
];

/**
 * Standard Indian circular RCC column diameters (mm).
 */
export const INDIAN_RCC_COLUMN_CIRC_SIZES_MM: ReadonlyArray<number> = [
  300, 350, 400, 450, 500, 550, 600, 650, 700, 750, 800, 900, 1000, 1100, 1200,
];

/**
 * Standard IS 456:2000 concrete grades (f_ck in MPa) used in Indian RCC construction.
 */
export const INDIAN_CONCRETE_GRADES_MPA: ReadonlyArray<number> = [20, 25, 30, 35, 40, 45, 50, 60];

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
  const existing = curSections.find(
    (s) =>
      s.materialId === material.id &&
      s.shape === shape &&
      Math.abs(s.width - widthM) < 0.002 &&
      Math.abs(s.depth - depthM) < 0.002
  );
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

  const initialInfoByFrame: Record<string, { sectionName: string; grade: string; ratio: number }> = {};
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
      iterations: 0,
      remainingFailCount: 0,
    };
  }

  curFrames.forEach((f) => {
    const s = curSections.find((sec) => sec.id === f.sectionId);
    const m = s ? curMaterials.find((mat) => mat.id === s.materialId) : undefined;
    initialInfoByFrame[f.id] = {
      sectionName: s?.name || f.sectionId,
      grade: m ? `M${Math.round(m.f_yield_or_c)}` : 'M25',
      ratio: latestResults.frameForces[f.id]?.design?.ratio ?? 0,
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

      const evalSection = (testSect: Section, testMat: Material, cutoffRatio?: number) => {
        let maxRatio = 0;
        let maxMomentZ = 0;
        let maxMomentY = 0;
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
            f,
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
          if (cutoffRatio !== undefined && maxRatio > cutoffRatio) break;
        }
        return { maxRatio, maxMomentZ, maxMomentY };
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

      const isCircular = curSect.shape === 'Circular';
      const curArea = isCircular
        ? (Math.PI * curSect.depth * curSect.depth) / 4
        : curSect.width * curSect.depth;

      // Build ordered standard Indian candidates (widthM, depthM)
      const candidates: Array<{ shape: 'Rectangular' | 'Circular'; w: number; d: number; area: number }> = [];
      if (isCircular) {
        for (const diaMm of INDIAN_RCC_COLUMN_CIRC_SIZES_MM) {
          const d = diaMm / 1000;
          candidates.push({ shape: 'Circular', w: d, d, area: (Math.PI * d * d) / 4 });
        }
      } else if (f.type === 'Beam') {
        const minPracticalDepthM = Math.min(0.6, L / 16);
        for (const [bMm, dMm] of INDIAN_RCC_BEAM_SIZES_MM) {
          const w = bMm / 1000;
          const d = dMm / 1000;
          // Prefer realistic Indian beam depth (L/16 rule of thumb) when upgrading
          if (!allowDownsize && d + 0.005 < minPracticalDepthM && curRatio > 1.0) continue;
          candidates.push({ shape: 'Rectangular', w, d, area: w * d });
        }
        // Fallback if L/16 filtered out everything (e.g. ultra-long span)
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
          const w0 = bMm / 1000;
          const d0 = dMm / 1000;
          const area = w0 * d0;
          candidates.push({
            shape: 'Rectangular',
            w: swapForMinorAxis ? d0 : w0,
            d: swapForMinorAxis ? w0 : d0,
            area,
          });
          if (bMm !== dMm) {
            // In pure 2D XY bending (negligible minor-axis moment), strong-axis orientation (w <= d) dominates
            if (is3DBiaxial || curCheck.maxMomentY > 1e-3 || swapForMinorAxis) {
              candidates.push({
                shape: 'Rectangular',
                w: swapForMinorAxis ? w0 : d0,
                d: swapForMinorAxis ? d0 : w0,
                area,
              });
            }
          }
        }
      }

      const areaCandidates = allowDownsize
        ? candidates
        : candidates.filter((cand) => cand.area >= curArea * 0.98);

      let maxPuCompKN = 0;
      if (f.type === 'Column') {
        for (const cr of checkCases) {
          const ff = cr.frameForces[f.id];
          if (!ff) continue;
          for (const st of ff.stations) {
            if (-st.axial > maxPuCompKN) maxPuCompKN = -st.axial;
          }
        }
      }
      const fySteel = designSpecs?.steelGrade || 500;
      const maxColSteelFrac =
        (designSpecs?.ductileIS13920
          ? 4.0
          : Math.min(6.0, Math.max(0.8, designSpecs?.maxColumnSteelPct ?? 6.0))) / 100;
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
        : 14.0;

      const gradeCandidates: number[] = [curMat.f_yield_or_c];
      if (allowGradeUpgrade) {
        for (const g of INDIAN_CONCRETE_GRADES_MPA) {
          if (g > curMat.f_yield_or_c + 0.5) gradeCandidates.push(g);
        }
      }

      let chosen: { shape: 'Rectangular' | 'Circular'; w: number; d: number; fck: number; ratio: number } | null = null;
      let bestFallback: { shape: 'Rectangular' | 'Circular'; w: number; d: number; fck: number; ratio: number } | null = null;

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
          // Analytical column squash-load lower bound skips impossible sections without running fiber integration
          if (f.type === 'Column' && maxPuCompKN > 0) {
            const agMm2 = cand.area * 1e6;
            const pMaxCapKN = isConcreteWSD
              ? (getWsdSigmaCc(fck) * (1 - maxColSteelFrac) + wsdSigmaSc * maxColSteelFrac) * agMm2 * 1e-3
              : (0.45 * fck * (1 - maxColSteelFrac) + 0.75 * fySteel * maxColSteelFrac) * agMm2 * 1e-3;
            const isLastOverall = gIdx === gradeCandidates.length - 1 && cIdx === areaCandidates.length - 1;
            if (maxPuCompKN > pMaxCapKN * 1.001 && (!isLastOverall || bestFallback !== null)) {
              continue;
            }
          }
          const testSect: Section = {
            id: curSect.id,
            name: curSect.name,
            materialId: testMat.id,
            shape: cand.shape,
            width: cand.w,
            depth: cand.d,
          };
          const cutoff = bestFallback ? Math.max(targetMaxRatio, bestFallback.ratio) : undefined;
          const { maxRatio } = evalSection(testSect, testMat, cutoff);
          if (!bestFallback || maxRatio < bestFallback.ratio) {
            bestFallback = { shape: cand.shape, w: cand.w, d: cand.d, fck, ratio: maxRatio };
          }
          if (maxRatio <= targetMaxRatio) {
            chosen = { shape: cand.shape, w: cand.w, d: cand.d, fck, ratio: maxRatio };
            break;
          }
        }
        if (chosen) break;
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

      if (finalSect.id !== f.sectionId) {
        changedThisIter++;
        updatedFrames.push({ ...f, sectionId: finalSect.id });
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
  let remainingFailCount = 0;

  curFrames.forEach((f) => {
    const newSect = curSections.find((s) => s.id === f.sectionId);
    const newMat = newSect ? curMaterials.find((m) => m.id === newSect.materialId) : undefined;
    const newRatio = latestResults.frameForces[f.id]?.design?.ratio ?? 0;
    const isConc = newMat?.type === 'Concrete';
    if (isConc && (newRatio > 1.0 || latestResults.frameForces[f.id]?.design?.status === 'Fail')) {
      remainingFailCount++;
    }
    const init = initialInfoByFrame[f.id];
    const newName = newSect?.name || f.sectionId;
    if (init && newName !== init.sectionName) {
      changedMembers.push({
        frameId: f.id,
        memberType: f.type,
        oldSectionName: init.sectionName,
        newSectionName: newName,
        oldGrade: init.grade,
        newGrade: newMat ? `M${Math.round(newMat.f_yield_or_c)}` : init.grade,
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
    iterations,
    remainingFailCount,
  };
}
