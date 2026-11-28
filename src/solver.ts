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
import { getSectionProperties3D } from './lib/designEngine';
import { solveStructure3D } from './solver3D';

/**
 * Helper: Calculate cross-section area (m^2) and major moment of inertia (m^4).
 */
export function getSectionProperties(section: Section, _material?: Material) {
  const props = getSectionProperties3D(section);
  return { A: props.A, I: props.Iz };
}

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
