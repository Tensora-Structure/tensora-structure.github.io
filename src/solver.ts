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
} from './types';
import { solveStructure3D } from './solver3D';

/**
 * Unified structural analysis and code-checking entrypoint (handles 2D planar & 3D space frames).
 */
export function solveStructure(
  joints: Joint[],
  frames: Frame[],
  slabs: Slab[],
  materials: Material[],
  sections: Section[],
  loadCases: LoadCase[],
  combinations: LoadCombination[],
  combinationId: string,
  steelCode: SteelCode = 'IS 800 (India) - Recommended',
  concreteCode: ConcreteCode = 'IS 456 (India) - Recommended',
  designSpecs?: RCDesignSpecs,
  solverOptions?: SolverOptions,
  safetyFactors?: DesignSafetyFactors
): AnalysisResults {
  return solveStructure3D(
    joints,
    frames,
    slabs,
    materials,
    sections,
    loadCases,
    combinations,
    combinationId,
    steelCode,
    concreteCode,
    designSpecs,
    solverOptions,
    safetyFactors
  );
}
