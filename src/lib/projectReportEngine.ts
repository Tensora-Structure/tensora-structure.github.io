import {
  AnalysisResults,
  Frame,
  Joint,
  LoadCase,
  Material,
  RCDesignSpecs,
  Section,
  Slab,
} from '../types';
import {
  computeMultiLegStirrupCutLengthM,
  deriveSlabPanelGeometryAndEdgeCondition,
  designSlabIS456,
  getSectionProperties3D,
  resolveStirrupConfigurationIS,
  SlabDesignResult,
} from './designEngine';
import { calculateFoundationDesign, FoundationReport } from './foundationEngine';
import { designShearWallsIS13920, ShearWallDesignResult } from './shearWallDesignEngine';

export interface ModeledSlabDesignRecord {
  slab: Slab;
  derived: ReturnType<typeof deriveSlabPanelGeometryAndEdgeCondition>;
  des: SlabDesignResult;
}

export interface MemberTakeoffRecord {
  id: string;
  type: 'Beam' | 'Column' | 'Brace';
  sectionName: string;
  sizeLabel: string;
  widthM: number;
  depthM: number;
  perimeterM: number;
  length: number;
  concreteVol: number;
  rebarWeight: number;
  steelWeight: number;
  paintAreaM2: number;
  designRatio?: number;
  designStatus?: 'Pass' | 'Fail';
  sectionClass?: string;
  isConcrete: boolean;
  materialGrade: number;
}

export interface BBSRecord {
  member: string;
  shapeCode: string;
  shapeName: string;
  dia: number;
  spacingOrCount: string;
  cutLength: number;
  membersCount: number;
  barsPerMember: number;
  totalLength: number;
  unitWeight: number;
  totalWeight: number;
  is2502ShapeCode: number;
  bendingFormula: string;
  stirrupLegs?: number;
  stirrupConfig?: 'circular' | '2L' | '4L' | '6L' | '8L';
  stirrupLayoutDesc?: string;
  stirrupReason?: string;
  stirrupUnsupportedLegMm?: number;
}

export interface PileCapPlan {
  jointId: string;
  x: number;
  z: number;
  P: number;
  numPiles: number;
  pileDiaM: number;
  pileLenM: number;
  capLenM: number;
  capWidM: number;
  capDepthM: number;
  capAreaM2: number;
  capPerimM: number;
  capConcreteVolM3: number;
  pileConcreteVolM3: number;
  pileOffsets: Array<{ dx: number; dz: number }>;
  status: 'PASS' | 'FAIL';
}

/**
 * Computes consistent IS 2911 pile-cap & bored cast-in-situ RC pile layouts shared
 * between projectReportEngine (BOQ/BBS) and modelBuilder (IfcFooting PILE_CAP + IfcPile).
 */
export function computePileCapPlans(
  fdnReport: FoundationReport,
  footingDepthMm: number,
  fallbackSupports: Array<{ id: string; x: number; z?: number }> = []
): PileCapPlan[] {
  const pileMeta = fdnReport.pile as {
    message: string;
    pileDiaMm?: number;
    pileLengthM?: number;
    pileCapacityKN?: number;
  };
  const pileDiaM = Math.max(0.3, (pileMeta.pileDiaMm ?? 450) / 1000);
  const pileLenM = Math.max(3.0, pileMeta.pileLengthM ?? 12.0);
  const capDepthM = Math.max(0.45, footingDepthMm / 1000);
  const spacingM = 3 * pileDiaM; // IS 2911 Cl. 6.6.2 (min 3d c/c spacing)
  const edgeMarginM = pileDiaM * 0.5 + 0.15;
  const nominalPileCapKN = Math.max(50, pileMeta.pileCapacityKN ?? 400);

  const bases = fdnReport.isolated.designs.length > 0
    ? fdnReport.isolated.designs.map((d) => ({ id: d.jointId, x: d.x, z: d.z, P: d.P }))
    : fallbackSupports.map((j) => ({ id: j.id, x: j.x, z: j.z || 0, P: 450 }));

  return bases.map((b) => {
    const numPiles = Math.max(1, Math.min(9, Math.ceil(Math.max(1, b.P) / nominalPileCapKN)));
    const pileOffsets: Array<{ dx: number; dz: number }> = [];
    let capLenM = 1.0;
    let capWidM = 1.0;

    if (numPiles === 1) {
      pileOffsets.push({ dx: 0, dz: 0 });
      capLenM = Math.max(1.0, Math.ceil((2 * edgeMarginM + pileDiaM * 0.2) * 10) / 10);
      capWidM = capLenM;
    } else if (numPiles === 2) {
      pileOffsets.push({ dx: -spacingM * 0.5, dz: 0 }, { dx: spacingM * 0.5, dz: 0 });
      capLenM = Math.ceil((spacingM + 2 * edgeMarginM) * 10) / 10;
      capWidM = Math.max(1.0, Math.ceil((2 * edgeMarginM) * 10) / 10);
    } else if (numPiles === 3) {
      const rTri = spacingM / Math.sqrt(3);
      pileOffsets.push(
        { dx: 0, dz: rTri },
        { dx: -spacingM * 0.5, dz: -rTri * 0.5 },
        { dx: spacingM * 0.5, dz: -rTri * 0.5 }
      );
      capLenM = Math.ceil((spacingM + 2 * edgeMarginM) * 10) / 10;
      capWidM = Math.ceil((1.5 * rTri + 2 * edgeMarginM) * 10) / 10;
    } else {
      const cols = Math.ceil(Math.sqrt(numPiles));
      const rows = Math.ceil(numPiles / cols);
      let placed = 0;
      for (let r = 0; r < rows && placed < numPiles; r++) {
        for (let c = 0; c < cols && placed < numPiles; c++) {
          pileOffsets.push({
            dx: (c - (cols - 1) * 0.5) * spacingM,
            dz: (r - (rows - 1) * 0.5) * spacingM,
          });
          placed++;
        }
      }
      capLenM = Math.ceil(((cols - 1) * spacingM + 2 * edgeMarginM) * 10) / 10;
      capWidM = Math.ceil(((rows - 1) * spacingM + 2 * edgeMarginM) * 10) / 10;
    }

    const capAreaM2 = capLenM * capWidM;
    const capPerimM = 2 * (capLenM + capWidM);
    const capConcreteVolM3 = capAreaM2 * capDepthM;
    const pileConcreteVolM3 = numPiles * Math.PI * Math.pow(pileDiaM * 0.5, 2) * pileLenM;
    return {
      jointId: b.id,
      x: b.x,
      z: b.z,
      P: b.P,
      numPiles,
      pileDiaM,
      pileLenM,
      capLenM,
      capWidM,
      capDepthM,
      capAreaM2,
      capPerimM,
      capConcreteVolM3,
      pileConcreteVolM3,
      pileOffsets,
      status: b.P <= numPiles * nominalPileCapKN ? 'PASS' : 'FAIL',
    };
  });
}

export function getIS1786UnitWeightKgM(diaMm: number): number {
  return (Math.PI * diaMm * diaMm * 7850) / 4e6;
}

export function getIS456TauBd(fck: number, fy: number, isCompression = false): number {
  const table: [number, number][] = [
    [15, 1.0],
    [20, 1.2],
    [25, 1.4],
    [30, 1.5],
    [35, 1.7],
    [40, 1.9],
  ];
  const f = Math.max(15, fck);
  let base = 1.9;
  if (f <= 15) {
    base = 1.0;
  } else if (f < 40) {
    for (let i = 0; i < table.length - 1; i++) {
      const [f1, t1] = table[i];
      const [f2, t2] = table[i + 1];
      if (f >= f1 && f <= f2) {
        base = t1 + ((f - f1) / (f2 - f1)) * (t2 - t1);
        break;
      }
    }
  }
  const hysdFactor = fy >= 400 ? 1.6 : 1.0; // IS 456:2000 Cl. 26.2.1.1 (+60% deformed HYSD)
  const compFactor = isCompression ? 1.25 : 1.0; // IS 456:2000 Cl. 26.2.1.1 (+25% compression)
  return base * hysdFactor * compFactor;
}

export function getIS456LdM(diaMm: number, fck: number, fy: number, isCompression = false): number {
  const tauBd = Math.max(0.5, getIS456TauBd(fck, fy, isCompression));
  const phiM = diaMm / 1000;
  return (phiM * 0.87 * Math.max(200, fy)) / (4 * tauBd);
}

export interface ProjectTakeoffInput {
  joints: Joint[];
  frames: Frame[];
  slabs: Slab[];
  loadCases?: LoadCase[];
  materials: Material[];
  sections: Section[];
  results: AnalysisResults;
  rcDesignSpecs: RCDesignSpecs;
  slabLx: number;
  slabLy: number;
  slabLiveLoad: number;
  slabFF: number;
  slabThickness: number;
  slabRebarDia: number;
  footingP: number;
  footingSbc: number;
  footingConcreteGrade: number;
  footingRebarDia: number;
  footingDepth: number;
  foundationType: string;
  isolatedWidthManual?: number;
  stripWidthManual?: number;
  raftLengthManual?: number;
  raftWidthManual?: number;
  concreteRate: number;
  rebarRate: number;
  structuralSteelRate: number;
  wastage?: {
    concretePct?: number;
    rebarPct?: number;
    steelPct?: number;
  };
  customFoundationBbsOverride?: {
    bbsRows: BBSRecord[];
    concreteVolM3: number;
    excavationVolM3: number;
    formworkAreaM2: number;
    pccVolM3?: number;
    label: string;
    moduleKey?: string;
    foundationTypeLabel?: string;
    designStatus?: 'PASS' | 'FAIL';
    isManualEdit?: boolean;
    updatedAtIso?: string;
    depthMm?: number;
    designMetrics?: {
      concreteGrade?: number;
      steelGrade?: number;
      sbcKPa?: number;
      depthMm?: number;
      maxPressureKPa?: number;
      maxSettlementMm?: number;
      punchingStressMPa?: number;
      punchingLimitMPa?: number;
      rebarDiaMm?: number;
      mainSteelText?: string;
    };
    modelSync?: {
      sbc?: number;
      depthMm?: number;
      fck?: number;
      rebarDia?: number;
      foundationType?: string;
      isolatedWidthM?: number;
      stripWidthM?: number;
      raftLengthM?: number;
      raftWidthM?: number;
    };
  };
}

export interface ProjectTakeoffReport {
  beams: Frame[];
  columns: Frame[];
  concreteBeams: Frame[];
  concreteColumns: Frame[];
  slabDesign: SlabDesignResult;
  modeledSlabDesigns: ModeledSlabDesignRecord[];
  shearWallDesigns: ShearWallDesignResult[];
  hasModeledSlabs: boolean;
  numSlabPanels: number;
  totalSlabArea: number;
  slabConcreteVol: number;
  fdnReport: FoundationReport;
  numFootings: number;
  footingDepthEffectiveMm: number;
  memberDetails: MemberTakeoffRecord[];
  bbsRows: BBSRecord[];
  weightByDia: Record<number, number>;
  totalBbsRebarWeight: number;
  netRebarWeightKg: number;
  grossRebarWeightWithWastageKg: number;
  totalRebarWeightWithWastage: number;
  totalStructuralSteelWeight: number;
  totalSteelPaintAreaM2: number;
  concreteByGrade: Record<number, number>;
  rccFootingVol: number;
  rccColumnVol: number;
  rccBeamVol: number;
  rccShearWallVol: number;
  rccSlabVol: number;
  pccBlindingVol: number;
  totalConcreteVolOverall: number;
  totalExcavationVolume: number;
  footingFormworkArea: number;
  columnFormworkArea: number;
  beamFormworkArea: number;
  shearWallFormworkArea: number;
  slabFormworkArea: number;
  totalFormworkArea: number;
  isComplianceNotes: string[];
  rates: {
    excavation: number;
    pccBlinding: number;
    rccFooting: number;
    rccColumn: number;
    rccBeam: number;
    rccShearWall: number;
    rccSlab: number;
    formworkFooting: number;
    formworkColumn: number;
    formworkBeam: number;
    formworkShearWall: number;
    formworkSlab: number;
    rebar: number;
    structuralSteel: number;
  };
  costs: {
    excavation: number;
    pccBlinding: number;
    rccFooting: number;
    rccColumn: number;
    rccBeam: number;
    rccShearWall: number;
    rccSlab: number;
    concreteOverall: number;
    formworkFooting: number;
    formworkColumn: number;
    formworkBeam: number;
    formworkShearWall: number;
    formworkSlab: number;
    formworkOverall: number;
    rebar: number;
    structuralSteel: number;
    grandTotal: number;
  };
}

export function generateProjectTakeoff(input: ProjectTakeoffInput): ProjectTakeoffReport {
  const {
    joints,
    frames,
    slabs,
    loadCases = [],
    materials,
    sections,
    results,
    rcDesignSpecs,
    slabLx,
    slabLy,
    slabLiveLoad,
    slabFF,
    slabThickness,
    slabRebarDia,
    footingP,
    footingSbc,
    footingConcreteGrade,
    footingRebarDia,
    footingDepth,
    foundationType,
    isolatedWidthManual,
    stripWidthManual,
    raftLengthManual,
    raftWidthManual,
    concreteRate,
    rebarRate,
    structuralSteelRate,
    wastage,
    customFoundationBbsOverride,
  } = input;

  const fyRebar = rcDesignSpecs.steelGrade || 500;
  const concreteWastagePct = Math.max(0, wastage?.concretePct ?? 0);
  const rebarWastagePct = Math.max(0, wastage?.rebarPct ?? 0);
  const steelWastagePct = Math.max(0, wastage?.steelPct ?? 0);
  const rebarWastageAdvisoryPct = wastage?.rebarPct !== undefined ? Math.max(0, wastage.rebarPct) : 3;
  const isComplianceNotes: string[] = [
    'IS 456:2000 Cl. 26.2.1 & 26.2.1.1: Development/lap lengths computed via exact τ_bd table interpolation (HYSD ×1.6, compression ×1.25).',
    'IS 1786:2008: Rebar unit weights use exact (π·d²·7850)/4e6 kg/m.',
    'IS 2502:1963 / SP 34:1987: 90° bend deduction (2d) applied to beam anchorages; stirrup/tie cut lengths use centerline dimensions with 135° hooks (10d, min 75 mm ductile) and 4d bend adj.',
  ];

  const jointById = new Map(joints.map((j) => [j.id, j]));
  const sectionById = new Map(sections.map((s) => [s.id, s]));
  const materialById = new Map(materials.map((m) => [m.id, m]));

  const isConcreteFrame = (f: Frame) => {
    const sect = sectionById.get(f.sectionId);
    const mat = sect ? materialById.get(sect.materialId) : undefined;
    return mat?.type === 'Concrete';
  };

  const beams = frames.filter((f) => f.type === 'Beam');
  const columns = frames.filter((f) => f.type === 'Column');
  const concreteBeams = beams.filter(isConcreteFrame);
  const concreteColumns = frames.filter((f) => (f.type === 'Column' || (f.type === 'Brace' && !f.id.startsWith('SW_'))) && isConcreteFrame(f));

  // Slab Design (IS 456 Annex D): derive each modeled panel's real geometry, loads, & Table 26 edge condition!
  const modeledSlabDesigns = slabs.map((sl) => {
    const derived = deriveSlabPanelGeometryAndEdgeCondition(
      sl, slabs, joints, frames, sections, materials, loadCases,
      { concreteGrade: rcDesignSpecs.concreteGrade, thicknessMm: slabThickness, liveLoad: slabLiveLoad, floorFinish: slabFF }
    );
    const des = designSlabIS456({
      lx: derived.lx,
      ly: derived.ly,
      liveLoad: derived.liveLoad,
      floorFinish: derived.floorFinish,
      thicknessMm: derived.thicknessMm,
      rebarDia: sl.overrides?.rebarDia ?? slabRebarDia,
      concreteGrade: derived.concreteGrade,
      steelGrade: sl.overrides?.steelGrade ?? rcDesignSpecs.steelGrade,
      edgeCondition: derived.edgeCondition,
      exposureCondition: sl.overrides?.exposureCondition ?? 'Mild',
      clearCoverMm: sl.overrides?.clearCoverMm,
      discontinuousCorners: sl.overrides?.edgeCondition ? undefined : derived.discontinuousCorners,
    });
    return { slab: sl, derived, des };
  });

  const slabDesign =
    modeledSlabDesigns.length > 0
      ? modeledSlabDesigns.reduce((worst, cur) =>
          cur.des.astMainX > worst.des.astMainX ? cur : worst
        ).des
      : designSlabIS456({
          lx: slabLx,
          ly: slabLy,
          liveLoad: slabLiveLoad,
          floorFinish: slabFF,
          thicknessMm: slabThickness,
          rebarDia: slabRebarDia,
          concreteGrade: rcDesignSpecs.concreteGrade,
          steelGrade: rcDesignSpecs.steelGrade,
        });

  // Slab Panels Volume & Area
  const hasModeledSlabs = slabs.length > 0;
  let numSlabPanels = 0;
  let totalSlabArea = 0;
  let slabConcreteVol = 0;

  if (hasModeledSlabs) {
    numSlabPanels = slabs.length;
    for (const sl of slabs) {
      const pts = sl.nodeIds.map((id) => jointById.get(id)).filter(Boolean) as Joint[];
      if (pts.length < 3) continue;
      let area = 0;
      for (let i = 0; i < pts.length; i++) {
        const j1 = pts[i];
        const j2 = pts[(i + 1) % pts.length];
        area += j1.x * (j2.z || 0) - j2.x * (j1.z || 0);
      }
      area = Math.abs(area / 2);
      const sec = sectionById.get(sl.sectionId);
      const thickM = sl.overrides?.thicknessMm
        ? sl.overrides.thicknessMm / 1000
        : sec
          ? sec.depth
          : slabThickness / 1000;
      totalSlabArea += area;
      slabConcreteVol += area * thickM;
    }
  } else {
    isComplianceNotes.push(
      'No modeled slab panels in structural model; slab concrete, formwork, and BBS omitted from project takeoff (standalone slab design remains independent).'
    );
  }

  // Foundation Design
  const supportJoints = joints.filter((j) => j.support && j.support !== 'Free');
  const numFootings = Math.max(1, supportJoints.length);
  const fdnReport = calculateFoundationDesign(
    joints,
    frames,
    results,
    footingP,
    footingSbc,
    footingConcreteGrade,
    footingRebarDia,
    footingDepth,
    foundationType,
    isolatedWidthManual,
    stripWidthManual,
    raftLengthManual,
    raftWidthManual,
    sections,
    rcDesignSpecs.steelGrade
  );

  // Shear Wall Design (IS 13920:2016 Cl. 10 & IS 456:2000) — empty when no SW_* panels exist
  const shearWallDesigns = designShearWallsIS13920({
    frames,
    joints,
    sections,
    materials,
    results,
    rcDesignSpecs,
  });

  // Member Details Takeoff (3D lengths)
  let rccBeamVol = 0;
  let rccColumnVol = 0;
  let rccShearWallVol = 0;
  let shearWallFormworkArea = 0;
  let totalStructuralSteelWeight = 0;
  let totalSteelPaintAreaM2 = 0;
  let ductileMemberCount = 0;
  let sideFaceBeamCount = 0;
  const concreteByGrade: Record<number, number> = {};
  const memberDetails: MemberTakeoffRecord[] = [];
  const bbsRows: BBSRecord[] = [];

  // Accumulate SW_* equivalent struts per story for physical shear-wall volume & IS 13920 Cl. 10.2 mesh BBS
  interface ShearWallStoryAcc {
    storyKey: string;
    grade: number;
    panelVol: number;
    panelCountHalf: number;
    totalB: number;
    weightedHSum: number;
    weightedTSum: number;
    formworkArea: number;
    memberEntries: { id: string; vol: number }[];
  }
  const shearWallByStory = new Map<string, ShearWallStoryAcc>();

  // Track frame rebar weight separately from BBS (computed directly from BBS!)
  const memberRebarMap: Record<string, number> = {};

  for (const frame of frames) {
    const nodeI = jointById.get(frame.nodeI);
    const nodeJ = jointById.get(frame.nodeJ);
    if (!nodeI || !nodeJ) continue;

    const L = Math.hypot(nodeJ.x - nodeI.x, nodeJ.y - nodeI.y, (nodeJ.z || 0) - (nodeI.z || 0));
    if (L < 1e-6) continue;

    const sect = sectionById.get(frame.sectionId);
    if (!sect) continue;
    const mat = materialById.get(sect.materialId);
    if (!mat) continue;

    const props = getSectionProperties3D(sect);
    let sizeLabel = '';
    if (sect.shape === 'Rectangular') {
      sizeLabel = `${Math.round(props.b * 1000)}x${Math.round(props.h * 1000)} mm`;
    } else if (sect.shape === 'Circular') {
      sizeLabel = `Ø${Math.round(props.h * 1000)} mm`;
    } else if (sect.shape === 'HollowRect') {
      sizeLabel = `${props.h > props.b ? 'RHS' : 'SHS'} ${Math.round(props.h * 1000)}x${Math.round(props.b * 1000)}x${(props.tw * 1000).toFixed(1)} mm`;
    } else if (sect.shape === 'HollowCirc') {
      sizeLabel = `CHS Ø${Math.round(props.h * 1000)}x${(props.tw * 1000).toFixed(1)} mm`;
    } else if (sect.shape === 'Channel') {
      sizeLabel = `Channel ${Math.round(props.h * 1000)}x${Math.round(props.b * 1000)}x${(props.tw * 1000).toFixed(1)}/${(props.tf * 1000).toFixed(1)} mm`;
    } else if (sect.shape === 'Angle') {
      sizeLabel = `ISA ${Math.round(props.h * 1000)}x${Math.round(props.b * 1000)}x${(props.tw * 1000).toFixed(1)} mm`;
    } else {
      sizeLabel = `I-Beam ${Math.round(props.h * 1000)}x${Math.round(props.b * 1000)}x${(props.tw * 1000).toFixed(1)}/${(props.tf * 1000).toFixed(1)} mm`;
    }

    const vol = props.A * L;
    const isConcrete = mat.type === 'Concrete';
    const isShearWallStrut = isConcrete && frame.id.startsWith('SW_');
    const isDuctile = Boolean(rcDesignSpecs.ductileIS13920 || frame.rcOverrides?.ductileIS13920);
    const frameDesign = results.isAnalyzed ? results.frameForces[frame.id]?.design : undefined;
    let memberRebar = 0;
    let memberSteel = 0;
    let memberPaintArea = 0;
    let memberConcreteVol = isConcrete ? vol : 0;

    if (isConcrete) {
      const grade = mat.f_yield_or_c || rcDesignSpecs.concreteGrade || 25;

      if (isShearWallStrut) {
        // Recover exact physical shear wall concrete volume (t_w * B * H / 2 per diagonal)
        // from equivalent unit weight: eqUnitWeight = (t*B*H*25) / (2*Ld*aDiag)
        const swVol = mat.unitWeight > 0 ? (mat.unitWeight / 25.0) * vol : vol;
        memberConcreteVol = swVol;
        rccShearWallVol += swVol;
        concreteByGrade[grade] = (concreteByGrade[grade] || 0) + swVol;

        const bayH = Math.max(0.5, Math.abs(nodeJ.y - nodeI.y));
        const bayB = Math.max(0.5, Math.hypot(nodeJ.x - nodeI.x, (nodeJ.z || 0) - (nodeI.z || 0)));
        const tMatch = sect.name.match(/t\s*=\s*(\d+(?:\.\d+)?)\s*mm/i);
        const twM = tMatch ? parseFloat(tMatch[1]) / 1000 : Math.max(0.15, swVol / Math.max(0.25, 0.5 * bayB * bayH));
        const swFormwork = 2 * (0.5 * bayB * bayH); // both wall faces
        shearWallFormworkArea += swFormwork;

        const parts = frame.id.split('_');
        const storyKey = parts.length >= 2 && parts[1] ? parts[1] : 'All';
        let acc = shearWallByStory.get(storyKey);
        if (!acc) {
          acc = {
            storyKey,
            grade,
            panelVol: 0,
            panelCountHalf: 0,
            totalB: 0,
            weightedHSum: 0,
            weightedTSum: 0,
            formworkArea: 0,
            memberEntries: [],
          };
          shearWallByStory.set(storyKey, acc);
        }
        acc.grade = Math.max(acc.grade, grade);
        acc.panelVol += swVol;
        acc.panelCountHalf += 0.5;
        acc.totalB += 0.5 * bayB;
        acc.weightedHSum += bayH * (0.5 * bayB);
        acc.weightedTSum += twM * swVol;
        acc.formworkArea += swFormwork;
        acc.memberEntries.push({ id: frame.id, vol: swVol });
        sizeLabel = `RC Wall t=${Math.round(twM * 1000)} mm`;
      } else {
        const isColOrBrace = frame.type === 'Column' || (frame.type === 'Brace' && !frame.id.startsWith('SW_'));
        concreteByGrade[grade] = (concreteByGrade[grade] || 0) + vol;
        if (isColOrBrace) rccColumnVol += vol;
        else rccBeamVol += vol;

        const design = results.isAnalyzed ? results.frameForces[frame.id]?.design : undefined;

        if (isColOrBrace) {
          if (isDuctile) ductileMemberCount++;
          const covM = (design?.clearCoverMm ?? rcDesignSpecs.clearCoverColumn) / 1000;
          const barDia = design?.mainBarDia ?? rcDesignSpecs.mainBarDiaColumn;
          const barCount = design?.mainBarsCount ?? (vol > 0.35 ? 6 : 4);
          const dBarM = barDia / 1000;
          const ldTensM = getIS456LdM(barDia, grade, fyRebar, false);
          const ldCompM = getIS456LdM(barDia, grade, fyRebar, true);
          const lapLenM = isDuctile ? ldTensM : Math.max(24 * dBarM, ldCompM);
          const lapMult = lapLenM / dBarM;
          const mainCutLen = Math.max(0.5, L - 2 * covM + lapLenM);
          const mainUnitWt = getIS1786UnitWeightKgM(barDia);
          const mainTotalLen = mainCutLen * barCount;
          const mainWeight = mainTotalLen * mainUnitWt;

          bbsRows.push({
            member: `${frame.id} (${sizeLabel} Column Main)`,
            shapeCode: 'Shape Code 24',
            shapeName: 'Longitudinal Rebar',
            dia: barDia,
            spacingOrCount: `${barCount} Nos`,
            cutLength: mainCutLen,
            membersCount: 1,
            barsPerMember: barCount,
            totalLength: mainTotalLen,
            unitWeight: mainUnitWt,
            totalWeight: mainWeight,
            is2502ShapeCode: 24,
            bendingFormula: isDuctile
              ? `L = H - 2*Cover + ${lapMult.toFixed(1)}d (IS 13920 Cl.7.3.1 Ld tension lap)`
              : `L = H - 2*Cover + ${lapMult.toFixed(1)}d (IS 456 Cl.26.2.5.1 max(24d, Ld,c))`,
          });

          const tieDia = design?.stirrupDia ?? rcDesignSpecs.stirrupDia;
          const dTieM = tieDia / 1000;
          const tieSpacing = design?.stirrupSpacingMm ?? Math.min(Math.round(Math.min(props.b, props.h) * 1000), 16 * barDia, 300);
          const aCol = Math.max(0.05, props.b - 2 * covM - dTieM);
          const bCol = Math.max(0.05, props.h - 2 * covM - dTieM);
          const tieCfg = resolveStirrupConfigurationIS({
            memberType: 'Column',
            bMm: props.b * 1000,
            hMm: props.h * 1000,
            clearCoverMm: covM * 1000,
            mainBarDiaMm: barDia,
            tieDiaMm: tieDia,
            barsCount: barCount,
            userMinLegs: design?.stirrupLegs ?? rcDesignSpecs.stirrupLegs,
            isCircular: sect.shape === 'Circular',
            isDuctile: isDuctile,
          });
          const tieLegTag = tieCfg.config === 'circular' ? 'Circular Hoop' : `${tieCfg.legs}-Leg`;
          const { cutLengthM: tieCutLen, formula: tieFormula } = computeMultiLegStirrupCutLengthM({
            memberType: 'Column',
            isCircular: sect.shape === 'Circular',
            bCoreM: aCol,
            hCoreM: bCol,
            tieDiaM: dTieM,
            legs: tieCfg.legs,
            isDuctile,
          });
          const tieUnitWt = getIS1786UnitWeightKgM(tieDia);

          let tieWeight = 0;
          if (isDuctile) {
            const minDimMm = Math.min(props.b, props.h) * 1000;
            const maxDimMm = Math.max(props.b, props.h) * 1000;
            const computedLoM = Math.min(L / 2, Math.max(maxDimMm / 1000, L / 6, 0.45));
            const loM = design?.confiningZoneLengthMm && design.confiningZoneLengthMm > 0
              ? Math.min(L / 2, design.confiningZoneLengthMm / 1000)
              : computedLoM;
            const midLenM = Math.max(0, L - 2 * loM);
            const computedConfSpacingMm = Math.min(
              Math.max(75, Math.floor(Math.min(minDimMm / 4, 6 * barDia, 100))),
              tieSpacing
            );
            const confSpacingMm = design?.confiningSpacingMm && design.confiningSpacingMm > 0
              ? Math.max(50, design.confiningSpacingMm)
              : computedConfSpacingMm;
            const confCount = 2 * (Math.ceil((loM * 1000) / Math.max(50, confSpacingMm)) + 1);
            const confTotalLen = confCount * tieCutLen;
            const confWeight = confTotalLen * tieUnitWt;

            bbsRows.push({
              member: `${frame.id} Column Ties (Confining l0=${Math.round(loM * 1000)}mm)`,
              shapeCode: 'Shape Code 61',
              shapeName: `IS 13920 ${tieLegTag} Confining Ties (2×l0)`,
              dia: tieDia,
              spacingOrCount: `@ ${confSpacingMm} mm C/C`,
              cutLength: tieCutLen,
              membersCount: 1,
              barsPerMember: confCount,
              totalLength: confTotalLen,
              unitWeight: tieUnitWt,
              totalWeight: confWeight,
              is2502ShapeCode: 61,
              bendingFormula: `${tieFormula}; l0=max(D,L/6,450)`,
              stirrupLegs: tieCfg.legs,
              stirrupConfig: tieCfg.config,
              stirrupLayoutDesc: design?.stirrupLayoutDesc ?? tieCfg.layoutDesc,
              stirrupReason: design?.stirrupReason ?? tieCfg.reason,
              stirrupUnsupportedLegMm: design?.stirrupUnsupportedLegMm ?? tieCfg.unsupportedLegMm,
            });
            tieWeight += confWeight;

            const midCount = midLenM > tieSpacing / 1000
              ? Math.max(1, Math.ceil((midLenM * 1000) / Math.max(50, tieSpacing)) - 1)
              : 0;
            if (midCount > 0) {
              const midTotalLen = midCount * tieCutLen;
              const midWeight = midTotalLen * tieUnitWt;
              bbsRows.push({
                member: `${frame.id} Column Ties (Mid-Zone)`,
                shapeCode: 'Shape Code 61',
                shapeName: `${tieLegTag} Lateral Ties (Mid)`,
                dia: tieDia,
                spacingOrCount: `@ ${tieSpacing} mm C/C`,
                cutLength: tieCutLen,
                membersCount: 1,
                barsPerMember: midCount,
                totalLength: midTotalLen,
                unitWeight: tieUnitWt,
                totalWeight: midWeight,
                is2502ShapeCode: 61,
                bendingFormula: tieFormula,
                stirrupLegs: tieCfg.legs,
                stirrupConfig: tieCfg.config,
                stirrupLayoutDesc: design?.stirrupLayoutDesc ?? tieCfg.layoutDesc,
                stirrupReason: design?.stirrupReason ?? tieCfg.reason,
                stirrupUnsupportedLegMm: design?.stirrupUnsupportedLegMm ?? tieCfg.unsupportedLegMm,
              });
              tieWeight += midWeight;
            }
          } else {
            const tiesCount = Math.ceil((L * 1000) / Math.max(50, tieSpacing)) + 1;
            const totalTieLen = tiesCount * tieCutLen;
            tieWeight = totalTieLen * tieUnitWt;

            bbsRows.push({
              member: `${frame.id} Column Ties`,
              shapeCode: 'Shape Code 61',
              shapeName: `${tieLegTag} Lateral Ties / Rings`,
              dia: tieDia,
              spacingOrCount: `@ ${tieSpacing} mm C/C`,
              cutLength: tieCutLen,
              membersCount: 1,
              barsPerMember: tiesCount,
              totalLength: totalTieLen,
              unitWeight: tieUnitWt,
              totalWeight: tieWeight,
              is2502ShapeCode: 61,
              bendingFormula: tieFormula,
              stirrupLegs: tieCfg.legs,
              stirrupConfig: tieCfg.config,
              stirrupLayoutDesc: design?.stirrupLayoutDesc ?? tieCfg.layoutDesc,
              stirrupReason: design?.stirrupReason ?? tieCfg.reason,
              stirrupUnsupportedLegMm: design?.stirrupUnsupportedLegMm ?? tieCfg.unsupportedLegMm,
            });
          }

          memberRebar = mainWeight + tieWeight;
        } else {
          // Concrete Beam (or non-SW concrete brace)
          if (isDuctile) ductileMemberCount++;
          const covMm = design?.clearCoverMm ?? rcDesignSpecs.clearCoverBeam;
          const covM = covMm / 1000;
          const topDia = design?.topBarDia ?? rcDesignSpecs.mainBarDiaBeam;
          const topCount = design?.topBarsCount ?? 2;
          const dTopM = topDia / 1000;
          const ldTopM = getIS456LdM(topDia, grade, fyRebar, false);
          const ldTopMult = ldTopM / dTopM;
          const topAnchorage = 2 * Math.max(0, ldTopM - 2 * dTopM); // IS 456 Ld minus IS 2502 Table II 90° bend (2d)
          const topCutLen = Math.max(0.5, L - 2 * covM + topAnchorage);
          const topUnitWt = getIS1786UnitWeightKgM(topDia);
          const topTotalLen = topCutLen * topCount;
          const topWeight = topTotalLen * topUnitWt;

          bbsRows.push({
            member: `${frame.id} Top Anchor`,
            shapeCode: 'Shape Code 41',
            shapeName: 'Top Flexural / Hanger Bars',
            dia: topDia,
            spacingOrCount: `${topCount} Nos`,
            cutLength: topCutLen,
            membersCount: 1,
            barsPerMember: topCount,
            totalLength: topTotalLen,
            unitWeight: topUnitWt,
            totalWeight: topWeight,
            is2502ShapeCode: 41,
            bendingFormula: `L = Span - 2*Cover + 2*(${ldTopMult.toFixed(1)}d - 2d) [IS 456 Ld, IS 2502 90° bend]`,
          });

          const botDia = design?.botBarDia ?? rcDesignSpecs.mainBarDiaBeam;
          const botCount = design?.botBarsCount ?? 3;
          const dBotM = botDia / 1000;
          const ldBotM = getIS456LdM(botDia, grade, fyRebar, false);
          const ldBotMult = ldBotM / dBotM;
          const botAnchorage = 2 * Math.max(0, ldBotM - 2 * dBotM); // IS 456 Ld minus IS 2502 Table II 90° bend (2d)
          const botCutLen = Math.max(0.5, L - 2 * covM + botAnchorage);
          const botUnitWt = getIS1786UnitWeightKgM(botDia);
          const botTotalLen = botCutLen * botCount;
          const botWeight = botTotalLen * botUnitWt;

          bbsRows.push({
            member: `${frame.id} Bottom Main`,
            shapeCode: 'Shape Code 41',
            shapeName: 'Bottom Tension Reinforcement',
            dia: botDia,
            spacingOrCount: `${botCount} Nos`,
            cutLength: botCutLen,
            membersCount: 1,
            barsPerMember: botCount,
            totalLength: botTotalLen,
            unitWeight: botUnitWt,
            totalWeight: botWeight,
            is2502ShapeCode: 41,
            bendingFormula: `L = Span - 2*Cover + 2*(${ldBotMult.toFixed(1)}d - 2d) [IS 456 Ld, IS 2502 90° bend]`,
          });

          // Side-Face Reinforcement: IS 456:2000 Cl. 26.5.1.3 (D > 750 mm) or Cl. 26.5.1.7(b) (torsion & D > 450 mm)
          let sfWeight = 0;
          const depthMm = Math.round(props.h * 1000);
          const isDeepBeamSideFace = depthMm > 750;
          const isTorsionSideFace = Boolean(design?.torsionMomentKNm) && depthMm > 450;
          if (frame.type === 'Beam' && (isDeepBeamSideFace || isTorsionSideFace)) {
            sideFaceBeamCount++;
            const widthMm = props.b * 1000;
            const sfDia = 12;
            const sfBarArea = (Math.PI * sfDia * sfDia) / 4;
            const minAstSf = 0.001 * widthMm * depthMm; // 0.1% of web area split equally on both faces
            const astSfPerFace = Math.max(minAstSf, design?.sideFaceSteelReqMm2 ?? 0) / 2;
            const webClearMm = Math.max(300, depthMm - 2 * covMm - 2 * Math.max(topDia, botDia));
            const nByArea = Math.ceil(astSfPerFace / sfBarArea);
            const nBySpacing = Math.max(1, Math.ceil(webClearMm / 300) - 1);
            const barsPerFace = Math.max(1, nByArea, nBySpacing);
            const sfCount = barsPerFace * 2;
            const actualSfSpMm = Math.round(webClearMm / (barsPerFace + 1));
            const sfCutLen = Math.max(0.5, L - 2 * covM);
            const sfUnitWt = getIS1786UnitWeightKgM(sfDia);
            const sfTotalLen = sfCutLen * sfCount;
            sfWeight = sfTotalLen * sfUnitWt;

            bbsRows.push({
              member: `${frame.id} Side-Face Rebar`,
              shapeCode: 'Shape Code 20',
              shapeName: isTorsionSideFace && !isDeepBeamSideFace
                ? 'Side-Face Torsion Skin Steel (IS 456 Cl. 26.5.1.7(b))'
                : 'Side-Face Skin Steel (IS 456 Cl. 26.5.1.3)',
              dia: sfDia,
              spacingOrCount: `${sfCount} Nos (${barsPerFace}/face @ ${actualSfSpMm} mm)`,
              cutLength: sfCutLen,
              membersCount: 1,
              barsPerMember: sfCount,
              totalLength: sfTotalLen,
              unitWeight: sfUnitWt,
              totalWeight: sfWeight,
              is2502ShapeCode: 20,
              bendingFormula: 'L = Span - 2*Cover (0.1% b*D, both faces, ≤300 c/c)',
            });
          }

          const stDia = design?.stirrupDia ?? rcDesignSpecs.stirrupDia;
          const dStM = stDia / 1000;
          const stCfg = resolveStirrupConfigurationIS({
            memberType: 'Beam',
            bMm: props.b * 1000,
            hMm: props.h * 1000,
            clearCoverMm: covM * 1000,
            mainBarDiaMm: Math.max(topDia, botDia),
            tieDiaMm: stDia,
            barsCount: Math.min(topCount, botCount),
            userMinLegs: design?.stirrupLegs ?? rcDesignSpecs.stirrupLegs,
            isDuctile,
            hasSignificantTorsion: Boolean(design?.torsionMomentKNm),
          });
          const stLegs = design?.stirrupLegs ?? stCfg.legs;
          const stConfigFinal = (design?.stirrupConfig ?? `${stLegs}L`) as 'circular' | '2L' | '4L' | '6L' | '8L';
          const stSpacing = design?.stirrupSpacingMm ?? 150;
          const aBeam = Math.max(0.05, props.b - 2 * covM - dStM);
          const bBeam = Math.max(0.05, props.h - 2 * covM - dStM);
          const { cutLengthM: stCutLen, formula: stFormula } = computeMultiLegStirrupCutLengthM({
            memberType: 'Beam',
            bCoreM: aBeam,
            hCoreM: bBeam,
            tieDiaM: dStM,
            legs: stLegs,
            isDuctile,
          });
          const stUnitWt = getIS1786UnitWeightKgM(stDia);

          let stWeight = 0;
          if (isDuctile) {
            const dEffM = Math.max(0.05, props.h - covM - dStM - Math.max(topDia, botDia) / 2000);
            const dEffMm = dEffM * 1000;
            const computedLoBeamM = Math.min(L / 2, 2 * dEffM);
            const loBeamM = design?.confiningZoneLengthMm && design.confiningZoneLengthMm > 0
              ? Math.min(L / 2, design.confiningZoneLengthMm / 1000)
              : computedLoBeamM;
            const midBeamM = Math.max(0, L - 2 * loBeamM);
            const minMainDb = Math.min(topDia, botDia);
            const computedConfStSpacingMm = Math.min(
              Math.max(50, Math.floor(Math.min(dEffMm / 4, 8 * minMainDb, 100))),
              stSpacing
            );
            const confStSpacingMm = design?.confiningSpacingMm && design.confiningSpacingMm > 0
              ? Math.max(50, design.confiningSpacingMm)
              : computedConfStSpacingMm;
            const midStSpacingMm = Math.min(stSpacing, Math.max(50, Math.floor(dEffMm / 2)));
            const confStCount = 2 * (Math.ceil((loBeamM * 1000) / Math.max(50, confStSpacingMm)) + 1);
            const confStTotalLen = confStCount * stCutLen;
            const confStWeight = confStTotalLen * stUnitWt;

            bbsRows.push({
              member: `${frame.id} Shear Stirrups (Confining 2d=${Math.round(loBeamM * 1000)}mm)`,
              shapeCode: 'Shape Code 61',
              shapeName: `IS 13920 ${stLegs}-Leg Confining Stirrups`,
              dia: stDia,
              spacingOrCount: `@ ${confStSpacingMm} mm C/C`,
              cutLength: stCutLen,
              membersCount: 1,
              barsPerMember: confStCount,
              totalLength: confStTotalLen,
              unitWeight: stUnitWt,
              totalWeight: confStWeight,
              is2502ShapeCode: 61,
              bendingFormula: `${stFormula}; 2d end zones`,
              stirrupLegs: stLegs,
              stirrupConfig: stConfigFinal,
              stirrupLayoutDesc: design?.stirrupLayoutDesc ?? stCfg.layoutDesc,
              stirrupReason: design?.stirrupReason ?? stCfg.reason,
              stirrupUnsupportedLegMm: design?.stirrupUnsupportedLegMm ?? stCfg.unsupportedLegMm,
            });
            stWeight += confStWeight;

            const midStCount = midBeamM > midStSpacingMm / 1000
              ? Math.max(1, Math.ceil((midBeamM * 1000) / Math.max(50, midStSpacingMm)) - 1)
              : 0;
            if (midStCount > 0) {
              const midStTotalLen = midStCount * stCutLen;
              const midStWeight = midStTotalLen * stUnitWt;
              bbsRows.push({
                member: `${frame.id} Shear Stirrups (Mid-Zone)`,
                shapeCode: 'Shape Code 61',
                shapeName: `${stLegs}-Leg Stirrups (Mid)`,
                dia: stDia,
                spacingOrCount: `@ ${midStSpacingMm} mm C/C`,
                cutLength: stCutLen,
                membersCount: 1,
                barsPerMember: midStCount,
                totalLength: midStTotalLen,
                unitWeight: stUnitWt,
                totalWeight: midStWeight,
                is2502ShapeCode: 61,
                bendingFormula: stFormula,
                stirrupLegs: stLegs,
                stirrupConfig: stConfigFinal,
                stirrupLayoutDesc: design?.stirrupLayoutDesc ?? stCfg.layoutDesc,
                stirrupReason: design?.stirrupReason ?? stCfg.reason,
                stirrupUnsupportedLegMm: design?.stirrupUnsupportedLegMm ?? stCfg.unsupportedLegMm,
              });
              stWeight += midStWeight;
            }
          } else {
            const stCount = Math.ceil((L * 1000) / Math.max(50, stSpacing)) + 1;
            const totalStLen = stCount * stCutLen;
            stWeight = totalStLen * stUnitWt;

            bbsRows.push({
              member: `${frame.id} Shear Stirrups`,
              shapeCode: 'Shape Code 61',
              shapeName: `${stLegs}-Leg Stirrups / Rings`,
              dia: stDia,
              spacingOrCount: `@ ${stSpacing} mm C/C`,
              cutLength: stCutLen,
              membersCount: 1,
              barsPerMember: stCount,
              totalLength: totalStLen,
              unitWeight: stUnitWt,
              totalWeight: stWeight,
              is2502ShapeCode: 61,
              bendingFormula: stFormula,
              stirrupLegs: stLegs,
              stirrupConfig: stConfigFinal,
              stirrupLayoutDesc: design?.stirrupLayoutDesc ?? stCfg.layoutDesc,
              stirrupReason: design?.stirrupReason ?? stCfg.reason,
              stirrupUnsupportedLegMm: design?.stirrupUnsupportedLegMm ?? stCfg.unsupportedLegMm,
            });
          }

          memberRebar = topWeight + botWeight + sfWeight + stWeight;
        }
      }
    } else {
      // unitWeight is in kN/m³ (e.g. 78.5 -> 7850 kg/m³ -> weight density factor 1000 / 9.81 ≈ 101.94, use standard 7850 kg/m³ * unitWeight / 78.5)
      const densityKgM3 = mat.unitWeight > 10 ? (mat.unitWeight / 78.5) * 7850 : 7850;
      memberSteel = vol * densityKgM3;
      memberPaintArea = props.perimeter * L;
      totalStructuralSteelWeight += memberSteel;
      totalSteelPaintAreaM2 += memberPaintArea;
    }

    memberRebarMap[frame.id] = memberRebar;
    memberDetails.push({
      id: frame.id,
      type: frame.type,
      sectionName: sect.name,
      sizeLabel,
      widthM: props.b,
      depthM: props.h,
      perimeterM: props.perimeter,
      length: L,
      concreteVol: memberConcreteVol,
      rebarWeight: memberRebar,
      steelWeight: memberSteel,
      paintAreaM2: memberPaintArea,
      designRatio: frameDesign?.ratio,
      designStatus: frameDesign?.status,
      sectionClass: frameDesign?.sectionClass ?? frameDesign?.steelDetail?.sectionClass,
      isConcrete,
      materialGrade: mat.f_yield_or_c,
    });
  }

  // Emit IS 13920:2016 Cl. 10 shear wall BBS rows strictly synchronized with shearWallDesigns
  // (keeps "Shear Wall Story X ..." prefix compatible with modelBuilder.ts LOD 400 matching!)
  const memberDetailById = new Map(memberDetails.map((m) => [m.id, m]));
  if (shearWallDesigns.length > 0) {
    const swStoryVolTotal = new Map<string, number>();
    const swStoryRebarTotal = new Map<string, number>();
    const swGroups = new Map<string, ShearWallDesignResult[]>();
    for (const sw of shearWallDesigns) {
      const grpKey = [
        sw.storyTag,
        sw.vertBarDia,
        sw.vertBarSpacingMm,
        sw.horizBarDia,
        sw.horizBarSpacingMm,
        sw.curtains,
        sw.needsBoundaryElement ? `${sw.beWidthMm}x${sw.beLengthMm}:${sw.beMainBars}:${sw.beTieLegs}L-T${sw.beTieDiaMm}@${sw.beTieSpacingMm}` : 'NO_SBE',
      ].join('|');
      const list = swGroups.get(grpKey) || [];
      list.push(sw);
      swGroups.set(grpKey, list);
      swStoryVolTotal.set(sw.storyTag, (swStoryVolTotal.get(sw.storyTag) || 0) + sw.concreteVolM3);
    }

    for (const groupWalls of swGroups.values()) {
      const rep = groupWalls[0];
      const panelCount = groupWalls.length;
      const avgLw = groupWalls.reduce((s, w) => s + w.Lw_m, 0) / panelCount;
      const avgHw = groupWalls.reduce((s, w) => s + w.Hw_m, 0) / panelCount;
      const maxFck = Math.max(...groupWalls.map((w) => w.fck));
      const fyWall = rep.fy || fyRebar;
      const curtains = rep.curtains;
      const curtainLabel = curtains === 2 ? '2 Curtains' : '1 Curtain';

      // Vertical distributed mesh matching shearWallDesigns exact dia/spacing/curtains
      const vUnitWt = getIS1786UnitWeightKgM(rep.vertBarDia);
      const dVertM = rep.vertBarDia / 1000;
      const ldVertM = getIS456LdM(rep.vertBarDia, maxFck, fyWall, false);
      const vCutLen = Math.max(0.5, avgHw + ldVertM);
      const vBarsPerPanel = curtains * (Math.ceil((avgLw * 1000) / Math.max(75, rep.vertBarSpacingMm)) + 1);
      const vTotalLen = vCutLen * vBarsPerPanel * panelCount;
      const vWeight = vTotalLen * vUnitWt;

      bbsRows.push({
        member: `Shear Wall Story ${rep.storyTag} Vertical Mesh (${curtainLabel})`,
        shapeCode: 'Shape Code 11',
        shapeName: `IS 13920 Cl. 10.1 Vertical Wall Mesh (${rep.rhoVertPct.toFixed(2)}%)`,
        dia: rep.vertBarDia,
        spacingOrCount: `@ ${rep.vertBarSpacingMm} mm C/C (${curtains}×face)`,
        cutLength: vCutLen,
        membersCount: panelCount,
        barsPerMember: vBarsPerPanel,
        totalLength: vTotalLen,
        unitWeight: vUnitWt,
        totalWeight: vWeight,
        is2502ShapeCode: 11,
        bendingFormula: `L = Hw + ${(ldVertM / dVertM).toFixed(1)}d (IS 13920 Cl.10.1 ${curtains}-curtain)`,
      });

      // Horizontal web shear mesh matching shearWallDesigns exact dia/spacing/curtains (90° end hooks inside wall)
      const hUnitWt = getIS1786UnitWeightKgM(rep.horizBarDia);
      const dHorizM = rep.horizBarDia / 1000;
      const hHookLegM = Math.max(0.12, 10 * dHorizM);
      const hCutLen = Math.max(0.5, avgLw - 2 * (rep.clearCoverMm / 1000) + 2 * Math.max(0, hHookLegM - 2 * dHorizM));
      const hBarsPerPanel = curtains * (Math.ceil((avgHw * 1000) / Math.max(75, rep.horizBarSpacingMm)) + 1);
      const hTotalLen = hCutLen * hBarsPerPanel * panelCount;
      const hWeight = hTotalLen * hUnitWt;

      bbsRows.push({
        member: `Shear Wall Story ${rep.storyTag} Horizontal Mesh (${curtainLabel})`,
        shapeCode: 'Shape Code 41',
        shapeName: `IS 13920 Cl. 10.2 Horizontal Wall Mesh (${rep.rhoHorizPct.toFixed(2)}%)`,
        dia: rep.horizBarDia,
        spacingOrCount: `@ ${rep.horizBarSpacingMm} mm C/C (${curtains}×face)`,
        cutLength: hCutLen,
        membersCount: panelCount,
        barsPerMember: hBarsPerPanel,
        totalLength: hTotalLen,
        unitWeight: hUnitWt,
        totalWeight: hWeight,
        is2502ShapeCode: 41,
        bendingFormula: `L = Lw - 2*Cover + 2*(10d - 2d) (IS 13920 Cl.10.2 90° end returns)`,
      });

      let sbeWeight = 0;
      if (rep.needsBoundaryElement && rep.beMainBarCount > 0 && rep.beMainBarDiaMm > 0) {
        const beUnitWt = getIS1786UnitWeightKgM(rep.beMainBarDiaMm);
        const ldBeM = getIS456LdM(rep.beMainBarDiaMm, maxFck, fyWall, false);
        const beCutLen = Math.max(0.5, avgHw + ldBeM);
        const beBarsPerPanel = 2 * rep.beMainBarCount; // both wall ends
        const beTotalLen = beCutLen * beBarsPerPanel * panelCount;
        const beMainWeight = beTotalLen * beUnitWt;
        sbeWeight += beMainWeight;

        bbsRows.push({
          member: `Shear Wall Story ${rep.storyTag} Boundary Element Main Bars`,
          shapeCode: 'Shape Code 11',
          shapeName: `IS 13920 Cl. 10.4 SBE Longitudinal (${rep.beWidthMm}×${rep.beLengthMm} mm)`,
          dia: rep.beMainBarDiaMm,
          spacingOrCount: `2×${rep.beMainBars}`,
          cutLength: beCutLen,
          membersCount: panelCount,
          barsPerMember: beBarsPerPanel,
          totalLength: beTotalLen,
          unitWeight: beUnitWt,
          totalWeight: beMainWeight,
          is2502ShapeCode: 11,
          bendingFormula: `L = Hw + ${(ldBeM / (rep.beMainBarDiaMm / 1000)).toFixed(1)}d (SBE tension lap)`,
        });

        if (rep.beTieDiaMm > 0 && rep.beTieSpacingMm > 0) {
          const beCovM = Math.max(0.025, rep.clearCoverMm / 1000);
          const beTieM = rep.beTieDiaMm / 1000;
          // Long side (beLengthMm) is bCoreM so multi-leg inner loops divide the long SBE dimension
          const bCoreM = Math.max(0.08, rep.beLengthMm / 1000 - 2 * beCovM - beTieM);
          const hCoreM = Math.max(0.08, rep.beWidthMm / 1000 - 2 * beCovM - beTieM);
          const beTieLegsFinal = Math.max(2, rep.beTieLegs);
          const beStirrupCfg: '2L' | '4L' | '6L' | '8L' =
            beTieLegsFinal >= 8 ? '8L' : beTieLegsFinal >= 6 ? '6L' : beTieLegsFinal >= 4 ? '4L' : '2L';
          const { cutLengthM: beTieCutLen, formula: beTieFormula } = computeMultiLegStirrupCutLengthM({
            memberType: 'Column',
            bCoreM,
            hCoreM,
            tieDiaM: beTieM,
            legs: beTieLegsFinal,
            isDuctile: true,
          });
          const beTiesPerPanel = 2 * (Math.ceil((avgHw * 1000) / Math.max(60, rep.beTieSpacingMm)) + 1);
          const beTieTotalLen = beTieCutLen * beTiesPerPanel * panelCount;
          const beTieUnitWt = getIS1786UnitWeightKgM(rep.beTieDiaMm);
          const beTieWeight = beTieTotalLen * beTieUnitWt;
          sbeWeight += beTieWeight;

          bbsRows.push({
            member: `Shear Wall Story ${rep.storyTag} Boundary Element Confining Hoops`,
            shapeCode: 'Shape Code 61',
            shapeName: `IS 13920 Cl. 10.4.4 ${rep.beTieLegs}L Confining Hoops`,
            dia: rep.beTieDiaMm,
            spacingOrCount: `@ ${rep.beTieSpacingMm} mm C/C (both ends)`,
            cutLength: beTieCutLen,
            membersCount: panelCount,
            barsPerMember: beTiesPerPanel,
            totalLength: beTieTotalLen,
            unitWeight: beTieUnitWt,
            totalWeight: beTieWeight,
            is2502ShapeCode: 61,
            bendingFormula: beTieFormula,
            stirrupLegs: beTieLegsFinal,
            stirrupConfig: beStirrupCfg,
          });
        }
      }

      swStoryRebarTotal.set(
        rep.storyTag,
        (swStoryRebarTotal.get(rep.storyTag) || 0) + vWeight + hWeight + sbeWeight
      );
    }

    for (const sw of shearWallDesigns) {
      const storyVol = swStoryVolTotal.get(sw.storyTag) || 1;
      const storyRebar = swStoryRebarTotal.get(sw.storyTag) || 0;
      const share = (sw.concreteVolM3 / storyVol) * storyRebar * 0.5; // split equally across _A and _B struts
      for (const fid of sw.frameIds) {
        memberRebarMap[fid] = share;
        const md = memberDetailById.get(fid);
        if (md) md.rebarWeight = share;
      }
    }
  } else {
    // Fallback if non-paired SW_* struts ever exist
    for (const sw of shearWallByStory.values()) {
      const panelCount = Math.max(1, Math.round(sw.panelCountHalf));
      const avgB = Math.max(0.5, sw.totalB / panelCount);
      const avgH = Math.max(0.5, sw.weightedHSum / Math.max(0.01, sw.totalB));
      const avgT = Math.max(0.15, sw.weightedTSum / Math.max(0.01, sw.panelVol));
      const twMm = avgT * 1000;
      const lwMm = avgB * 1000;
      const meshDia = twMm >= 250 ? 12 : 10;
      const meshBarArea = (Math.PI * meshDia * meshDia) / 4;
      const astPerCurtain = 0.00125 * twMm * 1000;
      const maxSpMm = Math.max(
        100,
        Math.min(450, Math.floor((3 * twMm) / 25) * 25 || 300, Math.floor((lwMm / 5) / 25) * 25 || 300)
      );
      const meshSpMm = Math.max(100, Math.min(maxSpMm, Math.floor(((meshBarArea * 1000) / astPerCurtain) / 25) * 25));
      const meshUnitWt = getIS1786UnitWeightKgM(meshDia);
      const dMeshM = meshDia / 1000;
      const ldMeshM = getIS456LdM(meshDia, sw.grade, fyRebar, false);
      const ldMeshMult = ldMeshM / dMeshM;

      const vCutLen = Math.max(0.5, avgH + ldMeshM);
      const vBarsPerPanel = 2 * (Math.ceil((avgB * 1000) / meshSpMm) + 1);
      const vTotalLen = vCutLen * vBarsPerPanel * panelCount;
      const vWeight = vTotalLen * meshUnitWt;

      bbsRows.push({
        member: `Shear Wall Story ${sw.storyKey} Vertical Mesh (2 Curtains)`,
        shapeCode: 'Shape Code 11',
        shapeName: 'IS 13920 Cl. 10.2 Vertical Wall Mesh (0.25%)',
        dia: meshDia,
        spacingOrCount: `@ ${meshSpMm} mm C/C (2×face)`,
        cutLength: vCutLen,
        membersCount: panelCount,
        barsPerMember: vBarsPerPanel,
        totalLength: vTotalLen,
        unitWeight: meshUnitWt,
        totalWeight: vWeight,
        is2502ShapeCode: 11,
        bendingFormula: `L = H + ${ldMeshMult.toFixed(1)}d (IS 13920 Cl.10.2 double curtain)`,
      });

      const hHookLegFbM = Math.max(0.12, 10 * dMeshM);
      const hCutLen = Math.max(0.5, avgB - 2 * 0.04 + 2 * Math.max(0, hHookLegFbM - 2 * dMeshM));
      const hBarsPerPanel = 2 * (Math.ceil((avgH * 1000) / meshSpMm) + 1);
      const hTotalLen = hCutLen * hBarsPerPanel * panelCount;
      const hWeight = hTotalLen * meshUnitWt;

      bbsRows.push({
        member: `Shear Wall Story ${sw.storyKey} Horizontal Mesh (2 Curtains)`,
        shapeCode: 'Shape Code 41',
        shapeName: 'IS 13920 Cl. 10.2 Horizontal Wall Mesh (0.25%)',
        dia: meshDia,
        spacingOrCount: `@ ${meshSpMm} mm C/C (2×face)`,
        cutLength: hCutLen,
        membersCount: panelCount,
        barsPerMember: hBarsPerPanel,
        totalLength: hTotalLen,
        unitWeight: meshUnitWt,
        totalWeight: hWeight,
        is2502ShapeCode: 41,
        bendingFormula: `L = Lw + 2*(${ldMeshMult.toFixed(1)}d - 2d) (IS 13920 Cl.10.2 boundary anchorage)`,
      });

      const storySwRebar = vWeight + hWeight;
      for (const entry of sw.memberEntries) {
        const share = sw.panelVol > 0 ? (entry.vol / sw.panelVol) * storySwRebar : 0;
        memberRebarMap[entry.id] = share;
        const md = memberDetailById.get(entry.id);
        if (md) md.rebarWeight = share;
      }
    }
  }

  if (ductileMemberCount > 0) {
    isComplianceNotes.push(
      `IS 13920:2016 Cl. 6.3.5 / 7.3.1 / 7.4: Separate confining zones and tension Ld lap splices applied to ${ductileMemberCount} ductile RC member(s).`
    );
  }
  if (sideFaceBeamCount > 0) {
    isComplianceNotes.push(
      `IS 456:2000 Cl. 26.5.1.3 / 26.5.1.7(b): Side-face reinforcement (0.1% b·D split equally on both faces, min T12 @ ≤300 mm c/c) added for ${sideFaceBeamCount} beam(s) (D > 750 mm, or D > 450 mm with torsion).`
    );
  }
  if (rccShearWallVol > 0 || shearWallDesigns.length > 0) {
    const swPass = shearWallDesigns.filter((w) => w.status === 'Pass').length;
    const swFail = shearWallDesigns.filter((w) => w.status === 'Fail').length;
    const swUn = shearWallDesigns.filter((w) => w.status === 'Unanalyzed').length;
    const swSbe = shearWallDesigns.filter((w) => w.needsBoundaryElement).length;
    isComplianceNotes.push(
      `IS 13920:2016 Cl. 10: ${shearWallDesigns.length} shear wall panel(s) designed separately (${rccShearWallVol.toFixed(2)} m³; ${swPass} Pass, ${swFail} Fail, ${swUn} Unanalyzed; ${swSbe} requiring Special Boundary Elements); BBS matches wall mesh & SBE detailing.`
    );
  }

  // Slab BBS rows (per modeled panel when slabs exist so distinct thicknesses/reinforcement are preserved)
  if (numSlabPanels > 0) {
    const slabRowsToInsert: BBSRecord[] = [];
    const panelsToDetail =
      modeledSlabDesigns.length > 0
        ? modeledSlabDesigns.map((m) => ({ label: `Slab ${m.slab.id}`, des: m.des, count: 1 }))
        : [{ label: 'Slab Panels', des: slabDesign, count: numSlabPanels }];

    for (const pnl of panelsToDetail) {
      const sd = pnl.des;
      const effShort = sd.shortSpan;
      const effLong = sd.longSpan;
      const slabCov = sd.clearCoverMm / 1000;
      const effSlabDia = sd.rebarDia;
      const dSlabM = effSlabDia / 1000;
      const slabThickM = sd.thicknessMm / 1000;
      const dSlabEffM = Math.max(0.05, sd.dEffMm / 1000);
      const hCrank = Math.max(0.04, slabThickM - 2 * slabCov - dSlabM);
      const crankExtra2Ends = 2 * 0.42 * hCrank;
      const endAnchMain = 2 * Math.max(0, Math.max(12 * dSlabM, dSlabEffM) - 2 * dSlabM);
      const baseMainLen = Math.max(0.4, effShort - 2 * slabCov + endAnchMain);
      const lenMainCranked = baseMainLen + crankExtra2Ends;
      const numMainBars = Math.ceil((effLong * 1000) / sd.spacingMainX) + 1;
      const numMainCranked = Math.ceil(numMainBars / 2);
      const numMainStraight = Math.max(0, numMainBars - numMainCranked);
      const unitWtMain = getIS1786UnitWeightKgM(effSlabDia);
      const totLenMainCranked = lenMainCranked * numMainCranked * pnl.count;

      slabRowsToInsert.push({
        member: `${pnl.label} (${sd.isTwoWay ? 'Short Span Lx' : 'Main Span Lx'} - Cranked)`,
        shapeCode: 'Shape Code 24',
        shapeName: 'Main Tension Flexural (Alt. Cranked)',
        dia: effSlabDia,
        spacingOrCount: `${sd.spacingMainX} mm C/C (50% alt.)`,
        cutLength: lenMainCranked,
        membersCount: pnl.count,
        barsPerMember: numMainCranked,
        totalLength: totLenMainCranked,
        unitWeight: unitWtMain,
        totalWeight: totLenMainCranked * unitWtMain,
        is2502ShapeCode: 24,
        bendingFormula: 'L = Lx - 2*Cover + 2*(max(12d,d_eff)-2d) + 2*0.42*(D-2*Cover-d) [IS 456 Cl.26.2.3 / SP 34]',
      });

      if (numMainStraight > 0) {
        const totLenMainStraight = baseMainLen * numMainStraight * pnl.count;
        slabRowsToInsert.push({
          member: `${pnl.label} (${sd.isTwoWay ? 'Short Span Lx' : 'Main Span Lx'} - Straight)`,
          shapeCode: 'Shape Code 20',
          shapeName: 'Main Tension Flexural (Alt. Straight)',
          dia: effSlabDia,
          spacingOrCount: `${sd.spacingMainX} mm C/C (50% alt.)`,
          cutLength: baseMainLen,
          membersCount: pnl.count,
          barsPerMember: numMainStraight,
          totalLength: totLenMainStraight,
          unitWeight: unitWtMain,
          totalWeight: totLenMainStraight * unitWtMain,
          is2502ShapeCode: 20,
          bendingFormula: 'L = Lx - 2*Cover + 2*(max(12d,d_eff)-2d) [IS 456 Cl.26.2.3]',
        });
      }

      const crankedTopSpX = 2 * sd.spacingMainX;
      if (sd.spacingTopX > 0 && sd.spacingTopX < crankedTopSpX - 1) {
        const extraTopAstRatio = Math.max(0, 1 / sd.spacingTopX - 1 / crankedTopSpX);
        const numExtraTopX = 2 * Math.max(1, Math.ceil(effLong * 1000 * extraTopAstRatio));
        const lenExtraTopX = Math.max(0.5, 0.3 * effShort + Math.max(12 * dSlabM, dSlabEffM));
        const totLenExtraTopX = lenExtraTopX * numExtraTopX * pnl.count;
        slabRowsToInsert.push({
          member: `${pnl.label} (Support Top Extra X)`,
          shapeCode: 'Shape Code 11',
          shapeName: 'Support Negative Extra Steel (X)',
          dia: effSlabDia,
          spacingOrCount: `${sd.spacingTopX} mm C/C eff. (both ends)`,
          cutLength: lenExtraTopX,
          membersCount: pnl.count,
          barsPerMember: numExtraTopX,
          totalLength: totLenExtraTopX,
          unitWeight: unitWtMain,
          totalWeight: totLenExtraTopX * unitWtMain,
          is2502ShapeCode: 11,
          bendingFormula: 'L = 0.3*Lx + max(12d, d_eff) [IS 456 Cl. 26.2.3 / SP 34]',
        });
      }

      const distDia = sd.distBarDia;
      const dDistM = distDia / 1000;
      const numDistBars = Math.ceil((effShort * 1000) / sd.spacingMainY) + 1;
      const unitWtDist = getIS1786UnitWeightKgM(distDia);

      if (sd.isTwoWay) {
        const endAnchLy = 2 * Math.max(0, Math.max(12 * dDistM, dSlabEffM) - 2 * dDistM);
        const baseLyLen = Math.max(0.4, effLong - 2 * slabCov + endAnchLy);
        const hCrankLy = Math.max(0.03, slabThickM - 2 * slabCov - 2 * dSlabM - dDistM);
        const lenLyCranked = baseLyLen + 2 * 0.42 * hCrankLy;
        const numLyCranked = Math.ceil(numDistBars / 2);
        const numLyStraight = Math.max(0, numDistBars - numLyCranked);
        const totLenLyCranked = lenLyCranked * numLyCranked * pnl.count;

        slabRowsToInsert.push({
          member: `${pnl.label} (Long Span Ly - Cranked)`,
          shapeCode: 'Shape Code 24',
          shapeName: 'Two-Way Long Span Flexural (Alt. Cranked)',
          dia: distDia,
          spacingOrCount: `${sd.spacingMainY} mm C/C (50% alt.)`,
          cutLength: lenLyCranked,
          membersCount: pnl.count,
          barsPerMember: numLyCranked,
          totalLength: totLenLyCranked,
          unitWeight: unitWtDist,
          totalWeight: totLenLyCranked * unitWtDist,
          is2502ShapeCode: 24,
          bendingFormula: 'L = Ly - 2*Cover + 2*(max(12d,d_eff)-2d) + 2*0.42*(D-2*Cover-2dx-dy) [SP 34]',
        });
        if (numLyStraight > 0) {
          const totLenLyStraight = baseLyLen * numLyStraight * pnl.count;
          slabRowsToInsert.push({
            member: `${pnl.label} (Long Span Ly - Straight)`,
            shapeCode: 'Shape Code 20',
            shapeName: 'Two-Way Long Span Flexural (Alt. Straight)',
            dia: distDia,
            spacingOrCount: `${sd.spacingMainY} mm C/C (50% alt.)`,
            cutLength: baseLyLen,
            membersCount: pnl.count,
            barsPerMember: numLyStraight,
            totalLength: totLenLyStraight,
            unitWeight: unitWtDist,
            totalWeight: totLenLyStraight * unitWtDist,
            is2502ShapeCode: 20,
            bendingFormula: 'L = Ly - 2*Cover + 2*(max(12d,d_eff)-2d) [IS 456 Cl.26.2.3]',
          });
        }
        const crankedTopSpY = 2 * sd.spacingMainY;
        if (sd.spacingTopY && sd.spacingTopY > 0 && sd.spacingTopY < crankedTopSpY - 1) {
          const extraTopAstRatioY = Math.max(0, 1 / sd.spacingTopY - 1 / crankedTopSpY);
          const numExtraTopY = 2 * Math.max(1, Math.ceil(effShort * 1000 * extraTopAstRatioY));
          const lenExtraTopY = Math.max(0.5, 0.3 * effLong + Math.max(12 * dDistM, dSlabEffM));
          const totLenExtraTopY = lenExtraTopY * numExtraTopY * pnl.count;
          slabRowsToInsert.push({
            member: `${pnl.label} (Support Top Extra Y)`,
            shapeCode: 'Shape Code 11',
            shapeName: 'Support Negative Extra Steel (Y)',
            dia: distDia,
            spacingOrCount: `${sd.spacingTopY} mm C/C eff. (both ends)`,
            cutLength: lenExtraTopY,
            membersCount: pnl.count,
            barsPerMember: numExtraTopY,
            totalLength: totLenExtraTopY,
            unitWeight: unitWtDist,
            totalWeight: totLenExtraTopY * unitWtDist,
            is2502ShapeCode: 11,
            bendingFormula: 'L = 0.3*Ly + max(12d, d_eff) [IS 456 Cl. 26.2.3 / SP 34]',
          });
        }
      } else {
        const lenDistBar = Math.max(0.4, effLong - 2 * slabCov);
        const totLenDist = lenDistBar * numDistBars * pnl.count;
        slabRowsToInsert.push({
          member: `${pnl.label} (Distribution Steel)`,
          shapeCode: 'Shape Code 20',
          shapeName: 'Distribution / Temp',
          dia: distDia,
          spacingOrCount: `${sd.spacingMainY} mm C/C`,
          cutLength: lenDistBar,
          membersCount: pnl.count,
          barsPerMember: numDistBars,
          totalLength: totLenDist,
          unitWeight: unitWtDist,
          totalWeight: totLenDist * unitWtDist,
          is2502ShapeCode: 20,
          bendingFormula: 'L = Ly - 2*Cover',
        });
      }
    }

    // Restrained Corner Torsion Mesh (IS 456:2000 Annex D-1.8) — per two-way modeled panel!
    const twoWayModeled = modeledSlabDesigns.filter((p) => p.des.isTwoWay && (p.des.torsionCornersCount ?? 0) > 0);
    if (twoWayModeled.length > 0) {
      let totalDiscCorners = 0;
      const bySpec = new Map<string, { dia: number; lTors: number; torsSpacing: number; barsPerCorner: number; corners: number; totLen: number; totWt: number }>();
      for (const p of twoWayModeled) {
        const d = p.des;
        const corners = d.torsionCornersCount ?? 0;
        totalDiscCorners += corners;
        const lTors = Number(Math.max(0.3, 0.2 * d.shortSpan).toFixed(3));
        const torsDia = d.rebarDia;
        const torsBarArea = (Math.PI * torsDia * torsDia) / 4;
        const astTors = Math.max(1, 0.75 * d.astMainX);
        const maxTorsSpacing = Math.min(300, Math.floor((3 * d.dEffMm) / 25) * 25 || 300);
        const torsSpacing = Math.max(
          75,
          Math.min(maxTorsSpacing, Math.floor(((torsBarArea * 1000) / astTors) / 25) * 25)
        );
        const barsPerDirLayer = Math.ceil((lTors * 1000) / torsSpacing) + 1;
        const barsPerCorner = 2 * 2 * barsPerDirLayer; // top & bot × X & Y
        const totLenTors = lTors * barsPerCorner * corners;
        const torsUnitWt = getIS1786UnitWeightKgM(torsDia);
        const key = `${torsDia}_${torsSpacing}_${Math.round(lTors * 1000)}`;
        const prev = bySpec.get(key) || { dia: torsDia, lTors, torsSpacing, barsPerCorner, corners: 0, totLen: 0, totWt: 0 };
        prev.corners += corners;
        prev.totLen += totLenTors;
        prev.totWt += totLenTors * torsUnitWt;
        bySpec.set(key, prev);
      }
      for (const spec of bySpec.values()) {
        const torsUnitWt = getIS1786UnitWeightKgM(spec.dia);
        slabRowsToInsert.push({
          member: bySpec.size === 1 ? 'Slab Corner Torsion Mesh (IS 456 Annex D-1.8)' : `Slab Corner Torsion Mesh T${spec.dia}@${spec.torsSpacing} (IS 456 Annex D-1.8)`,
          shapeCode: 'Shape Code 20',
          shapeName: `Corner Torsion Mesh (0.75·Ast_x, ${spec.corners} Disc. Corner(s))`,
          dia: spec.dia,
          spacingOrCount: `@ ${spec.torsSpacing} mm C/C (${(spec.lTors * 1000).toFixed(0)}×${(spec.lTors * 1000).toFixed(0)} mm)`,
          cutLength: spec.lTors,
          membersCount: spec.corners,
          barsPerMember: spec.barsPerCorner,
          totalLength: spec.totLen,
          unitWeight: torsUnitWt,
          totalWeight: spec.totWt,
          is2502ShapeCode: 20,
          bendingFormula: 'L = 0.2*Lx (discontinuous corners × 2 layers × 2 dirs, 0.75*Ast_x)',
        });
      }
      isComplianceNotes.push(
        `IS 456:2000 Annex D-1.8 / SP 34: Cranked alternate slab bars (Shape Code 37) and restrained corner torsion mesh included per two-way panel for ${totalDiscCorners} actual discontinuous corner(s).`
      );
    } else if (modeledSlabDesigns.length === 0 && slabDesign.isTwoWay && (slabDesign.torsionCornersCount ?? 1) > 0) {
      const totalDiscCorners = (slabDesign.torsionCornersCount ?? 1) * numSlabPanels;
      const lTors = Math.max(0.3, 0.2 * slabDesign.shortSpan);
      const torsDia = slabDesign.rebarDia;
      const torsBarArea = (Math.PI * torsDia * torsDia) / 4;
      const astTors = Math.max(1, 0.75 * slabDesign.astMainX);
      const maxTorsSpacing = Math.min(300, Math.floor((3 * slabDesign.dEffMm) / 25) * 25 || 300);
      const torsSpacing = Math.max(
        75,
        Math.min(maxTorsSpacing, Math.floor(((torsBarArea * 1000) / astTors) / 25) * 25)
      );
      const barsPerDirLayer = Math.ceil((lTors * 1000) / torsSpacing) + 1;
      const barsPerCorner = 2 * 2 * barsPerDirLayer; // top & bot × X & Y
      const torsUnitWt = getIS1786UnitWeightKgM(torsDia);
      const totLenTors = lTors * barsPerCorner * totalDiscCorners;

      slabRowsToInsert.push({
        member: 'Slab Corner Torsion Mesh (IS 456 Annex D-1.8)',
        shapeCode: 'Shape Code 20',
        shapeName: `Corner Torsion Mesh (0.75·Ast_x, ${totalDiscCorners} Disc. Corner(s))`,
        dia: torsDia,
        spacingOrCount: `@ ${torsSpacing} mm C/C (${(lTors * 1000).toFixed(0)}×${(lTors * 1000).toFixed(0)} mm)`,
        cutLength: lTors,
        membersCount: totalDiscCorners,
        barsPerMember: barsPerCorner,
        totalLength: totLenTors,
        unitWeight: torsUnitWt,
        totalWeight: totLenTors * torsUnitWt,
        is2502ShapeCode: 20,
        bendingFormula: 'L = 0.2*Lx (discontinuous corners × 2 layers × 2 dirs, 0.75*Ast_x)',
      });
      isComplianceNotes.push(
        `IS 456:2000 Annex D-1.8 / SP 34: Cranked alternate slab bars (Shape Code 37) and restrained corner torsion mesh included for ${totalDiscCorners} actual discontinuous corner(s).`
      );
    }

    bbsRows.unshift(...slabRowsToInsert);
  }

  // Foundation BBS rows & concrete/excavation/formwork/PCC quantities
  let rccFootingVol = 0;
  let totalExcavationVolume = 0;
  let footingFormworkArea = 0;
  let pccBlindingVol = 0;
  let starterDowelCount = 0;
  const overrideDepthMm =
    customFoundationBbsOverride?.depthMm ??
    customFoundationBbsOverride?.designMetrics?.depthMm ??
    customFoundationBbsOverride?.modelSync?.depthMm;
  const footingDepthEffectiveMm =
    overrideDepthMm && overrideDepthMm > 0
      ? overrideDepthMm
      : fdnReport.selectedType === 'Raft'
        ? fdnReport.raft.D_mm
        : footingDepth;

  const overrideModuleKey = (customFoundationBbsOverride?.moduleKey || '').trim();
  const overrideCombinedLower = [
    customFoundationBbsOverride?.moduleKey || '',
    customFoundationBbsOverride?.foundationTypeLabel || '',
    customFoundationBbsOverride?.label || '',
  ]
    .join(' ')
    .toLowerCase();

  const isWholeBuildingOverride = Boolean(
    customFoundationBbsOverride &&
      (['Raft', 'PiledRaft', 'PiledRaftFEM', 'Pile', 'PilePlan'].includes(overrideModuleKey) ||
        /\b(raft|mat)\b|piled[\s_-]*raft|pile[\s_-]*plan|pile[\s_-]*studio|\b(whole|all\s*footings?|building)\b/i.test(
          overrideCombinedLower
        ))
  );
  const overrideHasStarterDowels = Boolean(
    customFoundationBbsOverride?.bbsRows.some((r) => /starter\s*dowel/i.test(r.member))
  );
  const isRetainingWallOverride = Boolean(
    customFoundationBbsOverride &&
      (overrideModuleKey === 'RetainingWall' || /retaining[\s_-]*wall/i.test(overrideCombinedLower))
  );
  const isPairFootingOverride = Boolean(
    customFoundationBbsOverride &&
      (['Combined', 'Strap'].includes(overrideModuleKey) ||
        /\b(combined|strap)\b/i.test(overrideCombinedLower))
  );
  const isSinglePadOverride = Boolean(
    customFoundationBbsOverride &&
      !isWholeBuildingOverride &&
      !isRetainingWallOverride &&
      !isPairFootingOverride
  );
  const overriddenJointIds = new Set<string>();
  const knownJointIds = new Set<string>([
    ...fdnReport.isolated.designs.map((d) => d.jointId),
    ...fdnReport.strip.designs.flatMap((sd) => sd.joints),
  ]);
  if (customFoundationBbsOverride && !isWholeBuildingOverride && !isRetainingWallOverride) {
    const labelAndType = [
      customFoundationBbsOverride.label,
      customFoundationBbsOverride.foundationTypeLabel || '',
    ].join(' ');
    const parenMatch =
      customFoundationBbsOverride.label.match(/\(([^)]+)\)/) ??
      (customFoundationBbsOverride.foundationTypeLabel || '').match(/\(([^)]+)\)/);
    if (isPairFootingOverride && parenMatch) {
      const inner = parenMatch[1].trim();
      const tokens = inner
        .split(/[\s,&–-]+/)
        .map((t) => t.trim())
        .filter(Boolean);
      // Prefer exact known jointId matches; also scan known IDs contained in inner text (handles IDs containing hyphens like "J-1")
      for (const jid of knownJointIds) {
        if (inner === jid || tokens.includes(jid) || new RegExp(`(^|[^A-Za-z0-9_])${jid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`).test(inner)) {
          overriddenJointIds.add(jid);
        }
      }
    } else if (isSinglePadOverride) {
      const named = Array.from(knownJointIds).find((jid) =>
        new RegExp(`(^|[^A-Za-z0-9_])${jid.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^A-Za-z0-9_]|$)`).test(
          labelAndType
        )
      );
      const targetId =
        named ??
        fdnReport.isolated.criticalDesign?.jointId ??
        fdnReport.isolated.designs[0]?.jointId;
      if (targetId) overriddenJointIds.add(targetId);
    }
  }

  if (isWholeBuildingOverride && customFoundationBbsOverride) {
    rccFootingVol = customFoundationBbsOverride.concreteVolM3;
    totalExcavationVolume = customFoundationBbsOverride.excavationVolM3;
    footingFormworkArea = customFoundationBbsOverride.formworkAreaM2;
    pccBlindingVol = customFoundationBbsOverride.pccVolM3 ?? 0;
    bbsRows.push(...customFoundationBbsOverride.bbsRows);
    isComplianceNotes.push(`Custom Foundation Studio whole-building override applied: ${customFoundationBbsOverride.label}.`);
  } else {
    if (fdnReport.selectedType === 'Isolated') {
      const keptDesigns = fdnReport.isolated.designs.filter((fd) => !overriddenJointIds.has(fd.jointId));
      rccFootingVol = keptDesigns.reduce((s, fd) => s + fd.concreteVol, 0);
      keptDesigns.forEach((fd) => {
        totalExcavationVolume += fd.area * 1.5;
        footingFormworkArea += 4 * fd.sideRounded * (footingDepth / 1000);
        pccBlindingVol += (fd.sideRounded + 0.30) * (fd.sideRounded + 0.30) * 0.10; // 100mm thick, 150mm offset all sides

        const dFdnM = footingRebarDia / 1000;
        const hookLegM = Math.max(0.10, Math.min(Math.max(0.12, footingDepth / 1000 - 0.1), 12 * dFdnM));
        const lenBar = Math.max(0.5, fd.sideRounded - 0.1 + 2 * Math.max(0, hookLegM - 2 * dFdnM));
        const numBarsDir = Math.ceil((fd.sideRounded * 1000) / fd.spacingRounded) + 1;
        const totLen = lenBar * (numBarsDir * 2);
        const unitWt = getIS1786UnitWeightKgM(footingRebarDia);

        bbsRows.push({
          member: `Isolated Footing ${fd.jointId} Mesh`,
          shapeCode: 'Shape Code 41',
          shapeName: 'Footing Mesh (Both Ways)',
          dia: footingRebarDia,
          spacingOrCount: `${fd.spacingRounded} mm C/C`,
          cutLength: lenBar,
          membersCount: 1,
          barsPerMember: numBarsDir * 2,
          totalLength: totLen,
          unitWeight: unitWt,
          totalWeight: totLen * unitWt,
          is2502ShapeCode: 41,
          bendingFormula: 'L = B - 2*Cover + 2*Hook',
        });
      });
    } else if (fdnReport.selectedType === 'Strip') {
      const replacedJointsFromStrips = new Set<string>();
      const shouldReplaceStrips = Boolean(
        customFoundationBbsOverride && isPairFootingOverride
      );
      const keptStrips = shouldReplaceStrips
        ? fdnReport.strip.designs.filter((sd) => {
            if (overriddenJointIds.size === 0) return true;
            const overlaps = sd.joints.some((jid) => overriddenJointIds.has(jid));
            if (overlaps) {
              sd.joints.forEach((jid) => {
                if (!overriddenJointIds.has(jid)) replacedJointsFromStrips.add(jid);
              });
              return false;
            }
            return true;
          })
        : fdnReport.strip.designs;

      rccFootingVol = keptStrips.reduce((s, sd) => s + sd.concreteVol, 0);
      keptStrips.forEach((sd) => {
        totalExcavationVolume += sd.area * 1.5;
        footingFormworkArea += 2 * (sd.length + sd.widthProvided) * (footingDepth / 1000);
        pccBlindingVol += (sd.length + 0.30) * (sd.widthProvided + 0.30) * 0.10;

        const numTrans = Math.ceil((sd.length * 1000) / sd.spacingTransverse) + 1;
        const lenTrans = Math.max(0.5, sd.widthProvided - 0.1 + 0.3);
        const unitWtTrans = getIS1786UnitWeightKgM(footingRebarDia);
        bbsRows.push({
          member: `Strip Footing ${sd.id} (Transverse)`,
          shapeCode: 'Shape Code 41',
          shapeName: 'Transverse Bending Steel',
          dia: footingRebarDia,
          spacingOrCount: `${sd.spacingTransverse} mm C/C`,
          cutLength: lenTrans,
          membersCount: 1,
          barsPerMember: numTrans,
          totalLength: lenTrans * numTrans,
          unitWeight: unitWtTrans,
          totalWeight: lenTrans * numTrans * unitWtTrans,
          is2502ShapeCode: 41,
          bendingFormula: 'L = W - 2*Cover + 2*Hook',
        });

        const numLong = Math.ceil((sd.widthProvided * 1000) / 200) + 1;
        const lenLong = Math.max(0.5, sd.length - 0.1);
        const unitWtLong = getIS1786UnitWeightKgM(10);
        bbsRows.push({
          member: `Strip Footing ${sd.id} (Longitudinal)`,
          shapeCode: 'Shape Code 20',
          shapeName: 'Distribution Steel',
          dia: 10,
          spacingOrCount: '200 mm C/C',
          cutLength: lenLong,
          membersCount: 1,
          barsPerMember: numLong,
          totalLength: lenLong * numLong,
          unitWeight: unitWtLong,
          totalWeight: lenLong * numLong * unitWtLong,
          is2502ShapeCode: 20,
          bendingFormula: 'L = Length - 2*Cover + Hooks',
        });
      });

      // Preserve untouched non-overridden joints if they shared a strip row with the overridden pair
      if (replacedJointsFromStrips.size > 0) {
        fdnReport.isolated.designs
          .filter((fd) => replacedJointsFromStrips.has(fd.jointId))
          .forEach((fd) => {
            rccFootingVol += fd.concreteVol;
            totalExcavationVolume += fd.area * 1.5;
            footingFormworkArea += 4 * fd.sideRounded * (footingDepth / 1000);
            pccBlindingVol += (fd.sideRounded + 0.30) * (fd.sideRounded + 0.30) * 0.10;
            const dIsoM = footingRebarDia / 1000;
            const isoHookM = Math.max(0.10, Math.min(Math.max(0.12, footingDepth / 1000 - 0.1), 12 * dIsoM));
            const lenBar = Math.max(0.5, fd.sideRounded - 0.1 + 2 * Math.max(0, isoHookM - 2 * dIsoM));
            const numBarsDir = Math.ceil((fd.sideRounded * 1000) / fd.spacingRounded) + 1;
            const totLen = lenBar * (numBarsDir * 2);
            const unitWt = getIS1786UnitWeightKgM(footingRebarDia);
            bbsRows.push({
              member: `Isolated Footing ${fd.jointId} Mesh`,
              shapeCode: 'Shape Code 41',
              shapeName: 'Footing Mesh (Both Ways)',
              dia: footingRebarDia,
              spacingOrCount: `${fd.spacingRounded} mm C/C`,
              cutLength: lenBar,
              membersCount: 1,
              barsPerMember: numBarsDir * 2,
              totalLength: totLen,
              unitWeight: unitWt,
              totalWeight: totLen * unitWt,
              is2502ShapeCode: 41,
              bendingFormula: 'L = B - 2*Cover + 2*Hook',
            });
          });
      }
    } else if (fdnReport.selectedType === 'Raft') {
      const rd = fdnReport.raft;
      rccFootingVol = rd.concreteVol;
      totalExcavationVolume = rd.area * 1.5;
      footingFormworkArea = 2 * (rd.length + rd.width) * (rd.D_mm / 1000);
      pccBlindingVol = (rd.length + 0.30) * (rd.width + 0.30) * 0.10;

      const barDia = Math.max(12, footingRebarDia);
      const unitWt = getIS1786UnitWeightKgM(barDia);
      const numBarsX = Math.ceil((rd.width * 1000) / rd.spacingDir1) + 1;
      const lenBarX = Math.max(0.5, rd.length - 0.1);
      bbsRows.push({
        member: 'Mat/Raft Slab (Dir X - Top & Bot)',
        shapeCode: 'Shape Code 20',
        shapeName: 'Flexural Mesh along X',
        dia: barDia,
        spacingOrCount: `${rd.spacingDir1} mm C/C`,
        cutLength: lenBarX,
        membersCount: 1,
        barsPerMember: numBarsX * 2,
        totalLength: lenBarX * numBarsX * 2,
        unitWeight: unitWt,
        totalWeight: lenBarX * numBarsX * 2 * unitWt,
        is2502ShapeCode: 20,
        bendingFormula: 'L = Length - 2*Cover',
      });

      const numBarsZ = Math.ceil((rd.length * 1000) / rd.spacingDir2) + 1;
      const lenBarZ = Math.max(0.5, rd.width - 0.1);
      bbsRows.push({
        member: 'Mat/Raft Slab (Dir Z - Top & Bot)',
        shapeCode: 'Shape Code 20',
        shapeName: 'Flexural Mesh along Z',
        dia: barDia,
        spacingOrCount: `${rd.spacingDir2} mm C/C`,
        cutLength: lenBarZ,
        membersCount: 1,
        barsPerMember: numBarsZ * 2,
        totalLength: lenBarZ * numBarsZ * 2,
        unitWeight: unitWt,
        totalWeight: lenBarZ * numBarsZ * 2 * unitWt,
        is2502ShapeCode: 20,
        bendingFormula: 'L = Width - 2*Cover',
      });
    } else {
      // Pile caps + bored RC friction piles synchronized with modelBuilder via computePileCapPlans (IS 2911)
      const pilePlans = computePileCapPlans(fdnReport, footingDepth, supportJoints);
      const capDia = Math.max(12, footingRebarDia, 16);
      const capUnitWt = getIS1786UnitWeightKgM(capDia);
      const pileMainDia = 16;
      const pileMainUnitWt = getIS1786UnitWeightKgM(pileMainDia);

      for (const pp of pilePlans) {
        rccFootingVol += pp.capConcreteVolM3 + pp.pileConcreteVolM3;
        totalExcavationVolume += pp.capAreaM2 * 1.5;
        footingFormworkArea += pp.capPerimM * pp.capDepthM;
        pccBlindingVol += (pp.capLenM + 0.30) * (pp.capWidM + 0.30) * 0.10;

        const dCapM = capDia / 1000;
        const capHookLegM = Math.max(0.12, Math.min(Math.max(0.15, pp.capDepthM - 0.15), 12 * dCapM));
        const lenCapX = Math.max(0.5, pp.capLenM - 0.15 + 2 * Math.max(0, capHookLegM - 2 * dCapM));
        const lenCapZ = Math.max(0.5, pp.capWidM - 0.15 + 2 * Math.max(0, capHookLegM - 2 * dCapM));
        const barsAlongX = Math.ceil((pp.capWidM * 1000) / 150) + 1;
        const barsAlongZ = Math.ceil((pp.capLenM * 1000) / 150) + 1;
        const totCapLen = barsAlongX * lenCapX + barsAlongZ * lenCapZ;
        const avgCapCutLen = totCapLen / Math.max(1, barsAlongX + barsAlongZ);

        bbsRows.push({
          member: `Pile Cap ${pp.jointId} Bottom Mesh`,
          shapeCode: 'Shape Code 41',
          shapeName: `Pile Cap Mesh (${pp.capLenM.toFixed(1)}×${pp.capWidM.toFixed(1)}m)`,
          dia: capDia,
          spacingOrCount: '150 mm C/C',
          cutLength: avgCapCutLen,
          membersCount: 1,
          barsPerMember: barsAlongX + barsAlongZ,
          totalLength: totCapLen,
          unitWeight: capUnitWt,
          totalWeight: totCapLen * capUnitWt,
          is2502ShapeCode: 41,
          bendingFormula: 'L = Cap - 2*Cover + 2*(Hook - 2d)',
        });

        const barsPerPile = 6;
        const pileBarLen = pp.pileLenM + Math.min(0.75, pp.capDepthM);
        const totPileBars = barsPerPile * pp.numPiles;
        const totPileLen = pileBarLen * totPileBars;
        bbsRows.push({
          member: `Bored RC Piles ${pp.jointId} (Longitudinal Cages)`,
          shapeCode: 'Shape Code 11',
          shapeName: `Ø${Math.round(pp.pileDiaM * 1000)}×${pp.pileLenM.toFixed(1)}m Pile Main Bars`,
          dia: pileMainDia,
          spacingOrCount: `${barsPerPile} Nos/pile × ${pp.numPiles}`,
          cutLength: pileBarLen,
          membersCount: pp.numPiles,
          barsPerMember: barsPerPile,
          totalLength: totPileLen,
          unitWeight: pileMainUnitWt,
          totalWeight: totPileLen * pileMainUnitWt,
          is2502ShapeCode: 11,
          bendingFormula: 'L = Pile Length + Cap Anchorage',
        });

        const helixDiaMm = 8;
        const helixUnitWt = getIS1786UnitWeightKgM(helixDiaMm);
        const helixCoreDiaM = Math.max(0.15, pp.pileDiaM - 2 * 0.05 - helixDiaMm / 1000);
        const helixPitchM = 0.15;
        const helixTurns = Math.ceil(pp.pileLenM / helixPitchM) + 1;
        const helixTurnLenM = Math.hypot(Math.PI * helixCoreDiaM, helixPitchM);
        const totHelixLenM = helixTurnLenM * helixTurns * pp.numPiles;
        bbsRows.push({
          member: `Bored RC Piles ${pp.jointId} (Helical Links)`,
          shapeCode: 'Shape Code 61',
          shapeName: `Ø${helixDiaMm} Helical Ties @ 150 mm pitch (IS 2911 Cl. 7.3.1)`,
          dia: helixDiaMm,
          spacingOrCount: `${helixTurns} turns/pile × ${pp.numPiles}`,
          cutLength: helixTurnLenM,
          membersCount: pp.numPiles,
          barsPerMember: helixTurns,
          totalLength: totHelixLenM,
          unitWeight: helixUnitWt,
          totalWeight: totHelixLenM * helixUnitWt,
          is2502ShapeCode: 61,
          bendingFormula: 'L_turn = sqrt((π·D_core)² + pitch²)',
          stirrupConfig: 'circular',
        });
      }
    }

    // Merge partial Foundation Studio override without wiping out remaining building footings
    if (customFoundationBbsOverride) {
      rccFootingVol += customFoundationBbsOverride.concreteVolM3;
      totalExcavationVolume += customFoundationBbsOverride.excavationVolM3;
      footingFormworkArea += customFoundationBbsOverride.formworkAreaM2;
      pccBlindingVol += customFoundationBbsOverride.pccVolM3 ?? 0;
      bbsRows.push(...customFoundationBbsOverride.bbsRows);
      isComplianceNotes.push(
        `Custom Foundation Studio partial override merged: ${customFoundationBbsOverride.label} (${overriddenJointIds.size > 0 ? `replaced ${Array.from(overriddenJointIds).join(', ')}` : 'additive'}; remaining footings & starter dowels preserved).`
      );
    }

    // Column Starter Dowels (IS 456:2000 Cl. 34.4 / SP 34): preserve non-overridden bases on partial overrides
    if (!(isWholeBuildingOverride && overrideHasStarterDowels)) {
      const fdnFck = footingConcreteGrade || rcDesignSpecs.concreteGrade || 25;
      for (const sup of supportJoints) {
        if (overrideHasStarterDowels && overriddenJointIds.has(sup.id)) continue;
        const colFrame = concreteColumns.find((c) => c.nodeI === sup.id || c.nodeJ === sup.id);
        if (!colFrame) continue;
        const colSec = sectionById.get(colFrame.sectionId);
        if (!colSec) continue;
        const colMat = materialById.get(colSec.materialId);
        const colGrade = colMat?.f_yield_or_c || rcDesignSpecs.concreteGrade || 25;
        const colProps = getSectionProperties3D(colSec);
        const colDesign = results.isAnalyzed ? results.frameForces[colFrame.id]?.design : undefined;
        const dowelDia = Math.max(12, colDesign?.mainBarDia ?? rcDesignSpecs.mainBarDiaColumn ?? 16);
        const dowelArea = (Math.PI * dowelDia * dowelDia) / 4;
        const minCountByArea = Math.ceil((0.005 * colProps.A * 1e6) / dowelArea);
        const dowelCount = Math.max(4, minCountByArea, colDesign?.mainBarsCount ?? 0);
        const dDowelM = dowelDia / 1000;
        const ldFdnM = getIS456LdM(dowelDia, fdnFck, fyRebar, false);
        const ldColM = getIS456LdM(dowelDia, colGrade, fyRebar, false);
        const starterLBendM = 0.30; // standard 300 mm 90° L-bend anchor leg inside footing (IS 456 / SP 34)
        const dowelCutLen = Math.max(0.9, ldFdnM + ldColM + starterLBendM);
        const dowelUnitWt = getIS1786UnitWeightKgM(dowelDia);
        const dowelTotalLen = dowelCutLen * dowelCount;

        bbsRows.push({
          member: `Footing Starter Dowels ${sup.id} (${colFrame.id})`,
          shapeCode: 'Shape Code 11',
          shapeName: 'Column Starter Dowels (IS 456 Cl. 34.4)',
          dia: dowelDia,
          spacingOrCount: `${dowelCount} Nos`,
          cutLength: dowelCutLen,
          membersCount: 1,
          barsPerMember: dowelCount,
          totalLength: dowelTotalLen,
          unitWeight: dowelUnitWt,
          totalWeight: dowelTotalLen * dowelUnitWt,
          is2502ShapeCode: 11,
          bendingFormula: `L = ${(ldFdnM / dDowelM).toFixed(1)}d(fdn Ld) + ${(ldColM / dDowelM).toFixed(1)}d(col Ld) + 300mm L-bend [IS 456 Cl.34.4 / SP 34]`,
        });
        starterDowelCount++;
      }
    }

    isComplianceNotes.push(
      `IS 1200 & IS 456 Cl. 34.4: PCC M10 blinding (100 mm thick, 150 mm offset; ${pccBlindingVol.toFixed(2)} m³) and column starter dowels (${starterDowelCount} support base(s), incl. 300 mm L-bend) included.`
    );
  }

  // Weight breakdown across ALL bar diameters present in BBS
  const weightByDia: Record<number, number> = {};
  let totalBbsRebarWeight = 0;
  for (const r of bbsRows) {
    weightByDia[r.dia] = (weightByDia[r.dia] || 0) + r.totalWeight;
    totalBbsRebarWeight += r.totalWeight;
  }

  const netRebarWeightKg = totalBbsRebarWeight;
  const grossRebarWeightWithWastageKg = netRebarWeightKg * (1 + rebarWastageAdvisoryPct / 100);
  const totalRebarWeightWithWastage = grossRebarWeightWithWastageKg;
  isComplianceNotes.push(
    `Rebar wastage advisory: net ${netRebarWeightKg.toFixed(1)} kg; gross (+${rebarWastageAdvisoryPct}% wastage) ${grossRebarWeightWithWastageKg.toFixed(1)} kg (BOQ priced at ${rebarWastagePct}% wastage).`
  );

  // Formwork areas using exact member cross-section dimensions
  const slabFormworkArea = totalSlabArea;
  const beamFormworkArea = memberDetails
    .filter((m) => m.type === 'Beam' && m.isConcrete)
    .reduce((acc, m) => acc + (m.widthM + 2 * m.depthM) * m.length, 0);
  const columnFormworkArea = memberDetails
    .filter((m) => (m.type === 'Column' || (m.type === 'Brace' && !m.id.startsWith('SW_'))) && m.isConcrete)
    .reduce((acc, m) => acc + m.perimeterM * m.length, 0);
  const totalFormworkArea =
    slabFormworkArea + footingFormworkArea + beamFormworkArea + columnFormworkArea + shearWallFormworkArea;

  const rccSlabVol = slabConcreteVol;
  const totalConcreteVolOverall = rccColumnVol + rccBeamVol + rccShearWallVol + rccSlabVol + rccFootingVol;

  const concFactor = 1 + concreteWastagePct / 100;
  const rebarCostFactor = 1 + rebarWastagePct / 100;
  const steelCostFactor = 1 + steelWastagePct / 100;

  const rates = {
    excavation: 350,
    pccBlinding: 4800,
    rccFooting: concreteRate * 0.95,
    rccColumn: concreteRate * 1.15,
    rccBeam: concreteRate * 1.10,
    rccShearWall: concreteRate * 1.15,
    rccSlab: concreteRate * 1.05,
    formworkFooting: 380,
    formworkColumn: 480,
    formworkBeam: 450,
    formworkShearWall: 480,
    formworkSlab: 420,
    rebar: rebarRate,
    structuralSteel: structuralSteelRate,
  };

  const costs = {
    excavation: totalExcavationVolume * rates.excavation,
    pccBlinding: pccBlindingVol * concFactor * rates.pccBlinding,
    rccFooting: rccFootingVol * concFactor * rates.rccFooting,
    rccColumn: rccColumnVol * concFactor * rates.rccColumn,
    rccBeam: rccBeamVol * concFactor * rates.rccBeam,
    rccShearWall: rccShearWallVol * concFactor * rates.rccShearWall,
    rccSlab: rccSlabVol * concFactor * rates.rccSlab,
    concreteOverall: 0,
    formworkFooting: footingFormworkArea * rates.formworkFooting,
    formworkColumn: columnFormworkArea * rates.formworkColumn,
    formworkBeam: beamFormworkArea * rates.formworkBeam,
    formworkShearWall: shearWallFormworkArea * rates.formworkShearWall,
    formworkSlab: slabFormworkArea * rates.formworkSlab,
    formworkOverall: 0,
    rebar: totalBbsRebarWeight * rebarCostFactor * rates.rebar,
    structuralSteel: totalStructuralSteelWeight * steelCostFactor * rates.structuralSteel,
    grandTotal: 0,
  };

  costs.concreteOverall =
    costs.rccFooting + costs.rccColumn + costs.rccBeam + costs.rccShearWall + costs.rccSlab;
  costs.formworkOverall =
    costs.formworkFooting +
    costs.formworkColumn +
    costs.formworkBeam +
    costs.formworkShearWall +
    costs.formworkSlab;
  costs.grandTotal =
    costs.concreteOverall +
    costs.pccBlinding +
    costs.rebar +
    costs.structuralSteel +
    costs.formworkOverall +
    costs.excavation;

  return {
    beams,
    columns,
    concreteBeams,
    concreteColumns,
    slabDesign,
    modeledSlabDesigns,
    shearWallDesigns,
    hasModeledSlabs,
    numSlabPanels,
    totalSlabArea,
    slabConcreteVol,
    fdnReport,
    numFootings,
    footingDepthEffectiveMm,
    memberDetails,
    bbsRows,
    weightByDia,
    totalBbsRebarWeight,
    netRebarWeightKg,
    grossRebarWeightWithWastageKg,
    totalRebarWeightWithWastage,
    totalStructuralSteelWeight,
    totalSteelPaintAreaM2,
    concreteByGrade,
    rccFootingVol,
    rccColumnVol,
    rccBeamVol,
    rccShearWallVol,
    rccSlabVol,
    pccBlindingVol,
    totalConcreteVolOverall,
    totalExcavationVolume,
    footingFormworkArea,
    columnFormworkArea,
    beamFormworkArea,
    shearWallFormworkArea,
    slabFormworkArea,
    totalFormworkArea,
    isComplianceNotes,
    rates,
    costs,
  };
}
