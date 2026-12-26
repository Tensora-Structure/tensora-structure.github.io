import {
  AnalysisResults,
  Frame,
  Joint,
  Material,
  RCDesignSpecs,
  Section,
  Slab,
} from '../types';
import { designSlabIS456, getSectionProperties3D, SlabDesignResult } from './designEngine';
import { calculateFoundationDesign, FoundationReport } from './foundationEngine';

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
}

export interface ProjectTakeoffInput {
  joints: Joint[];
  frames: Frame[];
  slabs: Slab[];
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
}

export interface ProjectTakeoffReport {
  beams: Frame[];
  columns: Frame[];
  concreteBeams: Frame[];
  concreteColumns: Frame[];
  slabDesign: SlabDesignResult;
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
  totalStructuralSteelWeight: number;
  totalSteelPaintAreaM2: number;
  concreteByGrade: Record<number, number>;
  rccFootingVol: number;
  rccColumnVol: number;
  rccBeamVol: number;
  rccSlabVol: number;
  totalConcreteVolOverall: number;
  totalExcavationVolume: number;
  footingFormworkArea: number;
  columnFormworkArea: number;
  beamFormworkArea: number;
  slabFormworkArea: number;
  totalFormworkArea: number;
  rates: {
    excavation: number;
    rccFooting: number;
    rccColumn: number;
    rccBeam: number;
    rccSlab: number;
    formworkFooting: number;
    formworkColumn: number;
    formworkBeam: number;
    formworkSlab: number;
    rebar: number;
    structuralSteel: number;
  };
  costs: {
    excavation: number;
    rccFooting: number;
    rccColumn: number;
    rccBeam: number;
    rccSlab: number;
    concreteOverall: number;
    formworkFooting: number;
    formworkColumn: number;
    formworkBeam: number;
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
  } = input;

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
  const concreteColumns = columns.filter(isConcreteFrame);

  // Slab Design (IS 456 Annex D) using active concrete/steel grades
  const slabDesign = designSlabIS456({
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
      const thickM = sec ? sec.depth : slabThickness / 1000;
      totalSlabArea += area;
      slabConcreteVol += area * thickM;
    }
  } else if (concreteBeams.length > 0) {
    numSlabPanels = concreteBeams.length;
    totalSlabArea = numSlabPanels * slabDesign.shortSpan * slabDesign.longSpan;
    slabConcreteVol = totalSlabArea * (slabThickness / 1000);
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

  // Member Details Takeoff (3D lengths)
  let rccBeamVol = 0;
  let rccColumnVol = 0;
  let totalStructuralSteelWeight = 0;
  let totalSteelPaintAreaM2 = 0;
  const concreteByGrade: Record<number, number> = {};
  const memberDetails: MemberTakeoffRecord[] = [];
  const bbsRows: BBSRecord[] = [];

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
    const frameDesign = results.isAnalyzed ? results.frameForces[frame.id]?.design : undefined;
    let memberRebar = 0;
    let memberSteel = 0;
    let memberPaintArea = 0;

    if (isConcrete) {
      const grade = mat.f_yield_or_c || rcDesignSpecs.concreteGrade || 25;
      concreteByGrade[grade] = (concreteByGrade[grade] || 0) + vol;
      if (frame.type === 'Column') rccColumnVol += vol;
      else rccBeamVol += vol;

      const design = results.isAnalyzed ? results.frameForces[frame.id]?.design : undefined;

      if (frame.type === 'Column') {
        const covM = (design?.clearCoverMm ?? rcDesignSpecs.clearCoverColumn) / 1000;
        const barDia = design?.mainBarDia ?? rcDesignSpecs.mainBarDiaColumn;
        const barCount = design?.mainBarsCount ?? (vol > 0.35 ? 6 : 4);
        const lapLenM = 50 * (barDia / 1000);
        const mainCutLen = Math.max(0.5, L - 2 * covM + lapLenM + 0.3);
        const mainUnitWt = (barDia * barDia) / 162.2;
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
          bendingFormula: 'L = H - 2*Cover + 50d(Lap) + 0.3m',
        });

        const tieDia = design?.stirrupDia ?? rcDesignSpecs.stirrupDia;
        const tieSpacing = design?.stirrupSpacingMm ?? Math.min(Math.round(Math.min(props.b, props.h) * 1000), 16 * barDia, 300);
        const tiesCount = Math.ceil((L * 1000) / Math.max(50, tieSpacing)) + 1;
        const aCol = Math.max(0.05, props.b - 2 * covM);
        const bCol = Math.max(0.05, props.h - 2 * covM);
        const tieCutLen = sect.shape === 'Circular'
          ? Math.PI * aCol + 24 * (tieDia / 1000)
          : 2 * (aCol + bCol) + 24 * (tieDia / 1000);
        const tieUnitWt = (tieDia * tieDia) / 162.2;
        const totalTieLen = tiesCount * tieCutLen;
        const tieWeight = totalTieLen * tieUnitWt;

        bbsRows.push({
          member: `${frame.id} Column Ties`,
          shapeCode: 'Shape Code 61',
          shapeName: 'Lateral Ties / Rings',
          dia: tieDia,
          spacingOrCount: `@ ${tieSpacing} mm C/C`,
          cutLength: tieCutLen,
          membersCount: 1,
          barsPerMember: tiesCount,
          totalLength: totalTieLen,
          unitWeight: tieUnitWt,
          totalWeight: tieWeight,
          is2502ShapeCode: 61,
          bendingFormula: 'L = 2*(a+b) + 24*d',
        });

        memberRebar = mainWeight + tieWeight;
      } else {
        // Concrete Beam (or concrete brace)
        const covM = (design?.clearCoverMm ?? rcDesignSpecs.clearCoverBeam) / 1000;
        const topDia = design?.topBarDia ?? rcDesignSpecs.mainBarDiaBeam;
        const topCount = design?.topBarsCount ?? 2;
        const topAnchorage = 2 * 24 * (topDia / 1000); // 12d bends + support anchorage
        const topCutLen = Math.max(0.5, L - 2 * covM + topAnchorage);
        const topUnitWt = (topDia * topDia) / 162.2;
        const topTotalLen = topCutLen * topCount;
        const topWeight = topTotalLen * topUnitWt;

        bbsRows.push({
          member: `${frame.id} Top Anchor`,
          shapeCode: 'Shape Code 24',
          shapeName: 'Top Flexural / Hanger Bars',
          dia: topDia,
          spacingOrCount: `${topCount} Nos`,
          cutLength: topCutLen,
          membersCount: 1,
          barsPerMember: topCount,
          totalLength: topTotalLen,
          unitWeight: topUnitWt,
          totalWeight: topWeight,
          is2502ShapeCode: 24,
          bendingFormula: 'L = Span - 2*Cover + 48*d',
        });

        const botDia = design?.botBarDia ?? rcDesignSpecs.mainBarDiaBeam;
        const botCount = design?.botBarsCount ?? 3;
        const botAnchorage = 2 * 18 * (botDia / 1000);
        const botCutLen = Math.max(0.5, L - 2 * covM + botAnchorage);
        const botUnitWt = (botDia * botDia) / 162.2;
        const botTotalLen = botCutLen * botCount;
        const botWeight = botTotalLen * botUnitWt;

        bbsRows.push({
          member: `${frame.id} Bottom Main`,
          shapeCode: 'Shape Code 37',
          shapeName: 'Bottom Tension Reinforcement',
          dia: botDia,
          spacingOrCount: `${botCount} Nos`,
          cutLength: botCutLen,
          membersCount: 1,
          barsPerMember: botCount,
          totalLength: botTotalLen,
          unitWeight: botUnitWt,
          totalWeight: botWeight,
          is2502ShapeCode: 37,
          bendingFormula: 'L = Span - 2*Cover + 36*d',
        });

        const stDia = design?.stirrupDia ?? rcDesignSpecs.stirrupDia;
        const stLegs = design?.stirrupLegs ?? rcDesignSpecs.stirrupLegs;
        const stSpacing = design?.stirrupSpacingMm ?? 150;
        const stCount = Math.ceil((L * 1000) / Math.max(50, stSpacing)) + 1;
        const aBeam = Math.max(0.05, props.b - 2 * covM);
        const bBeam = Math.max(0.05, props.h - 2 * covM);
        const legMultiplier = stLegs >= 8 ? 3.1 : stLegs >= 6 ? 2.4 : stLegs >= 4 ? 1.7 : 1.0;
        const stCutLen = (2 * (aBeam + bBeam) + 24 * (stDia / 1000)) * legMultiplier;
        const stUnitWt = (stDia * stDia) / 162.2;
        const totalStLen = stCount * stCutLen;
        const stWeight = totalStLen * stUnitWt;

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
          bendingFormula: 'L = 2*(a+b) + 24*d',
        });

        memberRebar = topWeight + botWeight + stWeight;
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
      concreteVol: isConcrete ? vol : 0,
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

  // Slab BBS rows (only when slabs exist or concrete beams imply slab panels)
  if (numSlabPanels > 0) {
    const avgPanelArea = totalSlabArea / numSlabPanels;
    const panelAspect = slabDesign.longSpan / slabDesign.shortSpan;
    const effShort = hasModeledSlabs ? Math.sqrt(avgPanelArea / panelAspect) : slabDesign.shortSpan;
    const effLong = hasModeledSlabs ? effShort * panelAspect : slabDesign.longSpan;

    const slabCov = 0.02;
    const lenMainBar = Math.max(0.4, effShort - 2 * slabCov + 18 * (slabRebarDia / 1000));
    const numMainBars = Math.ceil((effLong * 1000) / slabDesign.spacingMainX) + 1;
    const unitWtMain = (slabRebarDia * slabRebarDia) / 162.2;
    const totLenMain = lenMainBar * numMainBars * numSlabPanels;

    bbsRows.unshift({
      member: `Slab Panels (${slabDesign.isTwoWay ? 'Short Span Lx' : 'Main Span Lx'})`,
      shapeCode: 'Shape Code 37',
      shapeName: 'Main Tension Flexural',
      dia: slabRebarDia,
      spacingOrCount: `${slabDesign.spacingMainX} mm C/C`,
      cutLength: lenMainBar,
      membersCount: numSlabPanels,
      barsPerMember: numMainBars,
      totalLength: totLenMain,
      unitWeight: unitWtMain,
      totalWeight: totLenMain * unitWtMain,
      is2502ShapeCode: 37,
      bendingFormula: 'L = Lx - 2*Cover + 18*d',
    });

    const distDia = slabDesign.distBarDia;
    const lenDistBar = Math.max(0.4, effLong - 2 * slabCov);
    const numDistBars = Math.ceil((effShort * 1000) / slabDesign.spacingMainY) + 1;
    const unitWtDist = (distDia * distDia) / 162.2;
    const totLenDist = lenDistBar * numDistBars * numSlabPanels;

    bbsRows.splice(1, 0, {
      member: `Slab Panels (${slabDesign.isTwoWay ? 'Long Span Ly' : 'Distribution Steel'})`,
      shapeCode: 'Shape Code 20',
      shapeName: slabDesign.isTwoWay ? 'Two-Way Long Span Flexural' : 'Distribution / Temp',
      dia: distDia,
      spacingOrCount: `${slabDesign.spacingMainY} mm C/C`,
      cutLength: lenDistBar,
      membersCount: numSlabPanels,
      barsPerMember: numDistBars,
      totalLength: totLenDist,
      unitWeight: unitWtDist,
      totalWeight: totLenDist * unitWtDist,
      is2502ShapeCode: 20,
      bendingFormula: 'L = Ly - 2*Cover',
    });
  }

  // Foundation BBS rows & concrete/excavation/formwork quantities
  let rccFootingVol = 0;
  let totalExcavationVolume = 0;
  let footingFormworkArea = 0;
  const footingDepthEffectiveMm = fdnReport.selectedType === 'Raft' ? fdnReport.raft.D_mm : footingDepth;

  if (fdnReport.selectedType === 'Isolated') {
    rccFootingVol = fdnReport.isolated.totalConcreteVol;
    fdnReport.isolated.designs.forEach((fd) => {
      totalExcavationVolume += fd.area * 1.5;
      footingFormworkArea += 4 * fd.sideRounded * (footingDepth / 1000);

      const lenBar = Math.max(0.5, fd.sideRounded - 0.1 + 0.3);
      const numBarsDir = Math.ceil((fd.sideRounded * 1000) / fd.spacingRounded) + 1;
      const totLen = lenBar * (numBarsDir * 2);
      const unitWt = (footingRebarDia * footingRebarDia) / 162.2;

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
    rccFootingVol = fdnReport.strip.totalConcreteVol;
    fdnReport.strip.designs.forEach((sd) => {
      totalExcavationVolume += sd.area * 1.5;
      footingFormworkArea += 2 * (sd.length + sd.widthProvided) * (footingDepth / 1000);

      const numTrans = Math.ceil((sd.length * 1000) / sd.spacingTransverse) + 1;
      const lenTrans = Math.max(0.5, sd.widthProvided - 0.1 + 0.3);
      const unitWtTrans = (footingRebarDia * footingRebarDia) / 162.2;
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
      const lenLong = Math.max(0.5, sd.length - 0.1 + 0.3);
      const unitWtLong = (10 * 10) / 162.2;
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
  } else if (fdnReport.selectedType === 'Raft') {
    const rd = fdnReport.raft;
    rccFootingVol = rd.concreteVol;
    totalExcavationVolume = rd.area * 1.5;
    footingFormworkArea = 2 * (rd.length + rd.width) * (rd.D_mm / 1000);

    const barDia = Math.max(12, footingRebarDia);
    const unitWt = (barDia * barDia) / 162.2;
    const numBarsX = Math.ceil((rd.width * 1000) / rd.spacingDir1) + 1;
    const lenBarX = Math.max(0.5, rd.length - 0.1 + 0.3);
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
      bendingFormula: 'L = Length - 2*Cover + Hooks',
    });

    const numBarsZ = Math.ceil((rd.length * 1000) / rd.spacingDir2) + 1;
    const lenBarZ = Math.max(0.5, rd.width - 0.1 + 0.3);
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
      bendingFormula: 'L = Width - 2*Cover + Hooks',
    });
  } else {
    // Pile caps + friction piles (450mm dia x 12m, 1.5 piles avg per cap)
    const capArea = 1.5 * 1.5;
    const pileVol = Math.PI * Math.pow(0.225, 2) * 12.0 * 1.5;
    rccFootingVol = numFootings * (capArea * (footingDepth / 1000) + pileVol);
    totalExcavationVolume = numFootings * capArea * 1.5;
    footingFormworkArea = numFootings * 4 * 1.5 * (footingDepth / 1000);

    const capUnitWt = (16 * 16) / 162.2;
    bbsRows.push({
      member: 'Pile Cap Bottom Mesh',
      shapeCode: 'Shape Code 41',
      shapeName: 'Pile Cap Mesh (Both Ways)',
      dia: 16,
      spacingOrCount: '150 mm C/C',
      cutLength: 1.4,
      membersCount: numFootings,
      barsPerMember: 20,
      totalLength: 1.4 * 20 * numFootings,
      unitWeight: capUnitWt,
      totalWeight: 1.4 * 20 * numFootings * capUnitWt,
      is2502ShapeCode: 41,
      bendingFormula: 'L = Cap - 2*Cover + 2*Hook',
    });

    bbsRows.push({
      member: 'Bored RC Piles (Longitudinal Cages)',
      shapeCode: 'Shape Code 24',
      shapeName: 'Pile Longitudinal Main Bars',
      dia: 16,
      spacingOrCount: '6 Nos/pile',
      cutLength: 12.5,
      membersCount: numFootings,
      barsPerMember: 9,
      totalLength: 12.5 * 9 * numFootings,
      unitWeight: capUnitWt,
      totalWeight: 12.5 * 9 * numFootings * capUnitWt,
      is2502ShapeCode: 24,
      bendingFormula: 'L = Pile Depth + Cap Anchorage',
    });
  }

  // Weight breakdown across ALL bar diameters present in BBS
  const weightByDia: Record<number, number> = {};
  let totalBbsRebarWeight = 0;
  for (const r of bbsRows) {
    weightByDia[r.dia] = (weightByDia[r.dia] || 0) + r.totalWeight;
    totalBbsRebarWeight += r.totalWeight;
  }

  // Formwork areas using exact member cross-section dimensions
  const slabFormworkArea = totalSlabArea;
  const beamFormworkArea = memberDetails
    .filter((m) => m.type === 'Beam' && m.isConcrete)
    .reduce((acc, m) => acc + (m.widthM + 2 * m.depthM) * m.length, 0);
  const columnFormworkArea = memberDetails
    .filter((m) => m.type === 'Column' && m.isConcrete)
    .reduce((acc, m) => acc + m.perimeterM * m.length, 0);
  const totalFormworkArea = slabFormworkArea + footingFormworkArea + beamFormworkArea + columnFormworkArea;

  const rccSlabVol = slabConcreteVol;
  const totalConcreteVolOverall = rccColumnVol + rccBeamVol + rccSlabVol + rccFootingVol;

  const rates = {
    excavation: 350,
    rccFooting: concreteRate * 0.95,
    rccColumn: concreteRate * 1.15,
    rccBeam: concreteRate * 1.10,
    rccSlab: concreteRate * 1.05,
    formworkFooting: 380,
    formworkColumn: 480,
    formworkBeam: 450,
    formworkSlab: 420,
    rebar: rebarRate,
    structuralSteel: structuralSteelRate,
  };

  const costs = {
    excavation: totalExcavationVolume * rates.excavation,
    rccFooting: rccFootingVol * rates.rccFooting,
    rccColumn: rccColumnVol * rates.rccColumn,
    rccBeam: rccBeamVol * rates.rccBeam,
    rccSlab: rccSlabVol * rates.rccSlab,
    concreteOverall: 0,
    formworkFooting: footingFormworkArea * rates.formworkFooting,
    formworkColumn: columnFormworkArea * rates.formworkColumn,
    formworkBeam: beamFormworkArea * rates.formworkBeam,
    formworkSlab: slabFormworkArea * rates.formworkSlab,
    formworkOverall: 0,
    rebar: totalBbsRebarWeight * rates.rebar,
    structuralSteel: totalStructuralSteelWeight * rates.structuralSteel,
    grandTotal: 0,
  };

  costs.concreteOverall = costs.rccFooting + costs.rccColumn + costs.rccBeam + costs.rccSlab;
  costs.formworkOverall = costs.formworkFooting + costs.formworkColumn + costs.formworkBeam + costs.formworkSlab;
  costs.grandTotal =
    costs.concreteOverall +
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
    totalStructuralSteelWeight,
    totalSteelPaintAreaM2,
    concreteByGrade,
    rccFootingVol,
    rccColumnVol,
    rccBeamVol,
    rccSlabVol,
    totalConcreteVolOverall,
    totalExcavationVolume,
    footingFormworkArea,
    columnFormworkArea,
    beamFormworkArea,
    slabFormworkArea,
    totalFormworkArea,
    rates,
    costs,
  };
}
