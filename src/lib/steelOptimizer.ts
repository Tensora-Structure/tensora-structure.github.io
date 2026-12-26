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
import { catalogEntryToSection, getOrderedCandidateCatalog, STEEL_CATALOG } from './steelSections';
import { solveStructure3D } from '../solver3D';

export interface SteelOptimizationResult {
  frames: Frame[];
  sections: Section[];
  results: AnalysisResults;
  changedMembers: { frameId: string; oldSectionName: string; newSectionName: string; newRatio: number }[];
  iterations: number;
}

/**
 * ETABS-style Iterative Steel Auto-Design / Section Optimizer:
 * Evaluates all steel frames across ULS combinations and selects the lightest passing
 * standard steel profile (IS 808 / Tata Steel / Jindal Steel), then re-runs 3D DSM analysis.
 */
export function optimizeSteelStructure(params: {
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
}): SteelOptimizationResult {
  const {
    joints,
    slabs,
    materials,
    loadCases,
    combinations,
    activeComboId,
    steelCode,
    concreteCode,
    designSpecs,
    solverOptions,
    safetyFactors,
    targetMaxRatio = 0.92,
    allowDownsize = true,
  } = params;

  let curFrames = params.frames.map((f) => ({ ...f }));
  const curSections = params.sections.map((s) => ({ ...s }));
  const initialSectionNameByFrame: Record<string, string> = {};
  curFrames.forEach((f) => {
    initialSectionNameByFrame[f.id] = curSections.find((s) => s.id === f.sectionId)?.name || f.sectionId;
  });

  const slabNodeIdsSet = slabs.map((s) => new Set(s.nodeIds));
  const isSlabBeam = (f: Frame) =>
    f.type === 'Beam' && slabNodeIdsSet.some((set) => set.has(f.nodeI) && set.has(f.nodeJ));

  const jointById = new Map(joints.map((j) => [j.id, j]));
  const materialById = new Map(materials.map((m) => [m.id, m]));

  let latestResults = solveStructure3D(
    joints,
    curFrames,
    slabs,
    materials,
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

  if (!latestResults.isAnalyzed) {
    return {
      frames: curFrames,
      sections: curSections,
      results: latestResults,
      changedMembers: [],
      iterations: 0,
    };
  }

  let iterations = 0;
  for (let iter = 1; iter <= 8; iter++) {
    iterations = iter;
    let changedThisIter = 0;
    const caseResults = latestResults.caseResults || {};
    const ulsCases = Object.values(caseResults).filter(
      (cr) => cr.caseOrComboId !== 'ENVELOPE' && !cr.isServiceability && !cr.caseOrComboId.startsWith('CASE_')
    );
    const checkCases = ulsCases.length > 0 ? ulsCases : Object.values(caseResults).filter((cr) => cr.caseOrComboId !== 'ENVELOPE');
    const slsCases = Object.values(caseResults).filter((cr) => cr.isServiceability && !cr.caseOrComboId.startsWith('CASE_'));

    curFrames = curFrames.map((f) => {
      const curSect = curSections.find((s) => s.id === f.sectionId);
      if (!curSect) return f;
      const mat = materialById.get(curSect.materialId);
      if (!mat || mat.type !== 'Steel') return f;

      const currentDesign = latestResults.frameForces[f.id]?.design;
      if (!currentDesign) return f;

      // Skip already well-utilized members if not downsizing or if in optimal [0.55, 0.95] band
      if (currentDesign.ratio <= 0.98 && (!allowDownsize || currentDesign.ratio >= 0.55)) {
        return f;
      }

      const nI = jointById.get(f.nodeI);
      const nJ = jointById.get(f.nodeJ);
      if (!nI || !nJ) return f;
      const L = Math.hypot(nJ.x - nI.x, nJ.y - nI.y, (nJ.z || 0) - (nI.z || 0));
      const hasSlab = isSlabBeam(f);

      let slsMaxDeflMm: number | undefined = undefined;
      if (slsCases.length > 0) {
        slsMaxDeflMm = Math.max(...slsCases.map((sc) => {
          const ff = sc.frameForces[f.id];
          return ff ? (ff.maxRelDeflection ?? ff.maxDeflection) : 0;
        }));
      }

      const primaryCandidates = getOrderedCandidateCatalog(steelCode, curSect.shape, f.type);
      const primarySet = new Set(primaryCandidates.map((c) => c.designation));
      // Stage 2 fallback: widen to full catalog (e.g. wide-flange JSPL WPB / SHS / CHS) if preferred brand can't satisfy KL/r or strength
      const fallbackPool = STEEL_CATALOG.filter((c) => !primarySet.has(c.designation)).sort(
        (a, b) => a.massKgPerM - b.massKgPerM
      );
      let chosenEntry = null as ReturnType<typeof getOrderedCandidateCatalog>[number] | null;
      let bestFallback = null as ReturnType<typeof getOrderedCandidateCatalog>[number] | null;
      let bestFallbackRatio = Infinity;

      const evalOptsBase = {
        hasSupportingSlab: hasSlab,
        slsMaxDeflectionMm: slsMaxDeflMm,
        computedKz: currentDesign.effectiveLengthFactorZ,
        computedKy: currentDesign.effectiveLengthFactorY,
        clearLengthM: currentDesign.clearLengthM,
        pDeltaActive: Boolean(solverOptions?.pDelta),
      };

      const testPool = (pool: typeof primaryCandidates) => {
        for (const cand of pool) {
          const testSect = catalogEntryToSection(cand, curSect.materialId, curSect.id);
          let maxRatio = 0;
          for (const cr of checkCases) {
            const ff = cr.frameForces[f.id];
            if (!ff) continue;
            const d = checkFrameCapacity(
              f,
              testSect,
              mat,
              L,
              ff.stations,
              steelCode,
              concreteCode,
              designSpecs,
              safetyFactors,
              Boolean(latestResults.is3D),
              {
                ...evalOptsBase,
                governingComboId: cr.caseOrComboId,
                governingComboName: cr.label,
              }
            );
            if (d.ratio > maxRatio) maxRatio = d.ratio;
          }
          if (maxRatio < bestFallbackRatio) {
            bestFallbackRatio = maxRatio;
            bestFallback = cand;
          }
          if (maxRatio <= targetMaxRatio) {
            chosenEntry = cand;
            return true;
          }
        }
        return false;
      };

      if (!testPool(primaryCandidates)) {
        testPool(fallbackPool);
      }

      const finalEntry =
        chosenEntry ||
        (currentDesign.ratio > 1.0 && bestFallback && bestFallbackRatio < currentDesign.ratio - 0.005
          ? bestFallback
          : null);
      if (!finalEntry) return f;

      const newSectObj = catalogEntryToSection(finalEntry, curSect.materialId);
      // Reuse existing matching section if same name (with or without catalog suffix) & material
      let existing = curSections.find(
        (s) => (s.name === newSectObj.name || s.name === finalEntry.designation) && s.materialId === newSectObj.materialId
      );
      if (!existing) {
        let uniqueId = newSectObj.id;
        let suffix = 1;
        while (curSections.some((s) => s.id === uniqueId)) {
          uniqueId = `${newSectObj.id}_${suffix++}`;
        }
        existing = { ...newSectObj, id: uniqueId };
        curSections.push(existing);
      }

      if (existing.id !== f.sectionId) {
        changedThisIter++;
        return { ...f, sectionId: existing.id };
      }
      return f;
    });

    if (changedThisIter === 0) break;

    latestResults = solveStructure3D(
      joints,
      curFrames,
      slabs,
      materials,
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
    if (!latestResults.isAnalyzed) break;
  }

  const changedMembers: SteelOptimizationResult['changedMembers'] = [];
  curFrames.forEach((f) => {
    const newSectName = curSections.find((s) => s.id === f.sectionId)?.name || f.sectionId;
    if (newSectName !== initialSectionNameByFrame[f.id]) {
      changedMembers.push({
        frameId: f.id,
        oldSectionName: initialSectionNameByFrame[f.id],
        newSectionName: newSectName,
        newRatio: latestResults.frameForces[f.id]?.design?.ratio ?? 0,
      });
    }
  });

  return {
    frames: curFrames,
    sections: curSections,
    results: latestResults,
    changedMembers,
    iterations,
  };
}
