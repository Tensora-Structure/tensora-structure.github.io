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
import { checkFrameCapacity, getSectionProperties3D } from './designEngine';
import { catalogEntryToSection, getOrderedCandidateCatalog, STEEL_CATALOG } from './steelSections';
import { solveStructure3D } from '../solver3D';

export interface SteelOptimizationResult {
  frames: Frame[];
  sections: Section[];
  materials: Material[];
  results: AnalysisResults;
  changedMembers: { frameId: string; oldSectionName: string; newSectionName: string; newRatio: number }[];
  iterations: number;
}

const INDIAN_STEEL_GRADES: ReadonlyArray<{ fy: number; fu: number; name: string }> = [
  { fy: 250, fu: 410, name: 'Fe 250 / E250 Steel (IS 2062)' },
  { fy: 300, fu: 440, name: 'IS 2062 E300 Steel' },
  { fy: 350, fu: 490, name: 'Fe 345 / E350 Steel (IS 2062)' },
  { fy: 410, fu: 540, name: 'IS 2062 E410 Steel' },
  { fy: 450, fu: 590, name: 'IS 2062 E450 Steel' },
];

function getOrCreateSteelMaterial(fy: number, fu: number, name: string, existing: Material[]): Material {
  const found = existing.find((m) => m.type === 'Steel' && Math.abs(m.f_yield_or_c - fy) < 2);
  if (found) return found;
  let uniqueId = `M_STEEL_E${fy}`;
  let idx = 1;
  while (existing.some((m) => m.id === uniqueId)) uniqueId = `M_STEEL_E${fy}_${idx++}`;
  const created: Material = {
    id: uniqueId,
    name,
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: fy,
    fu,
    poissonRatio: 0.3,
  };
  existing.push(created);
  return created;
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
  const curMaterials = params.materials.map((m) => ({ ...m }));
  const initialSectionNameByFrame: Record<string, string> = {};
  curFrames.forEach((f) => {
    initialSectionNameByFrame[f.id] = curSections.find((s) => s.id === f.sectionId)?.name || f.sectionId;
  });

  const slabNodeIdsSet = slabs.map((s) => new Set(s.nodeIds));
  const isSlabBeam = (f: Frame) =>
    f.type === 'Beam' && slabNodeIdsSet.some((set) => set.has(f.nodeI) && set.has(f.nodeJ));

  const jointById = new Map(joints.map((j) => [j.id, j]));

  let latestResults = solveStructure3D(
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

  if (!latestResults.isAnalyzed) {
    return {
      frames: curFrames,
      sections: curSections,
      materials: curMaterials,
      results: latestResults,
      changedMembers: [],
      iterations: 0,
    };
  }

  let iterations = 0;
  const isSteelWSD = steelCode === 'IS 800 (India) - Working Stress Design';
  for (let iter = 1; iter <= 8; iter++) {
    iterations = iter;
    let changedThisIter = 0;
    const caseResults = latestResults.caseResults || {};
    const nonRawCases = Object.values(caseResults).filter(
      (cr) => cr.caseOrComboId !== 'ENVELOPE' && !cr.caseOrComboId.startsWith('CASE_')
    );
    const slsCases = nonRawCases.filter((cr) => cr.isServiceability);
    const ulsCases = nonRawCases.filter((cr) => !cr.isServiceability);
    const checkCases = isSteelWSD
      ? (slsCases.length > 0 ? slsCases : nonRawCases)
      : (ulsCases.length > 0 ? ulsCases : nonRawCases);

    curFrames = curFrames.map((f) => {
      const curSect = curSections.find((s) => s.id === f.sectionId);
      if (!curSect) return f;
      const mat = curMaterials.find((m) => m.id === curSect.materialId);
      if (!mat || mat.type !== 'Steel') return f;

      const currentDesign = latestResults.frameForces[f.id]?.design;
      if (!currentDesign) return f;

      // Protect outrigger / belt-truss lateral stiffness members from downsizing (allow upsize only)
      const isOutrigger = f.id.startsWith('OUT_');
      const memberAllowDownsize = allowDownsize && !isOutrigger;
      const curProps = isOutrigger ? getSectionProperties3D(curSect) : null;

      // Skip already well-utilized members if not downsizing or if in optimal [0.55, 0.95] band (never skip deflection fails!)
      const deflFail = f.type === 'Beam' && currentDesign.steelDetail?.deflectionPass === false;
      if (!deflFail && currentDesign.ratio <= 0.98 && (!memberAllowDownsize || currentDesign.ratio >= 0.55)) {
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
      let chosenMat: Material = mat;
      let bestFallback = null as ReturnType<typeof getOrderedCandidateCatalog>[number] | null;
      let bestFallbackMat: Material = mat;
      let bestFallbackRatio = Infinity;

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

      const testPool = (pool: typeof primaryCandidates, testMat: Material) => {
        for (const cand of pool) {
          const testSect = catalogEntryToSection(cand, testMat.id, curSect.id);
          if (isOutrigger && curProps) {
            const testProps = getSectionProperties3D(testSect);
            if (testProps.A < curProps.A - 1e-9 || testProps.Iz < curProps.Iz - 1e-9) continue;
          }
          let maxRatio = 0;
          for (const cr of checkCases) {
            const ff = cr.frameForces[f.id];
            if (!ff) continue;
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
          }
          if (maxRatio < bestFallbackRatio) {
            bestFallbackRatio = maxRatio;
            bestFallback = cand;
            bestFallbackMat = testMat;
          }
          if (maxRatio <= targetMaxRatio) {
            chosenEntry = cand;
            chosenMat = testMat;
            return true;
          }
        }
        return false;
      };

      // Stage 1: Preferred brand pool on current grade
      // Stage 2: Full catalog (including wide-flange WPB / SHS / CHS / Built-Up Plate Girders) on current grade
      // Stage 3: Step steel grade up (E250 -> E300 -> E350 -> E410 -> E450) if still failing
      if (!testPool(primaryCandidates, mat) && !testPool(fallbackPool, mat)) {
        const higherGrades = INDIAN_STEEL_GRADES.filter((g) => g.fy > mat.f_yield_or_c + 5);
        for (const g of higherGrades) {
          const tmpMat: Material = {
            id: `__TMP_E${g.fy}`,
            name: g.name,
            type: 'Steel',
            E: 200,
            unitWeight: 78.5,
            f_yield_or_c: g.fy,
            fu: g.fu,
            poissonRatio: 0.3,
          };
          if (testPool(primaryCandidates, tmpMat) || testPool(fallbackPool, tmpMat)) break;
        }
      }

      const finalEntry =
        chosenEntry ||
        (currentDesign.ratio > 1.0 && bestFallback && bestFallbackRatio < currentDesign.ratio - 1e-4
          ? bestFallback
          : null);
      if (!finalEntry) return f;

      const rawMat = chosenEntry ? chosenMat : bestFallbackMat;
      const finalMat =
        rawMat.id.startsWith('__TMP_')
          ? getOrCreateSteelMaterial(rawMat.f_yield_or_c, rawMat.fu || 490, rawMat.name, curMaterials)
          : rawMat;

      const newSectObj = catalogEntryToSection(finalEntry, finalMat.id);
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
    materials: curMaterials,
    results: latestResults,
    changedMembers,
    iterations,
  };
}
