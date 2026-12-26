import { AnalysisResults, Frame, Joint, Section } from '../types';
import { getIS456TauC } from './designEngine';

export interface FootingDesign {
  jointId: string;
  x: number;
  z: number;
  P: number; // kN
  Pu: number; // kN
  A_req: number; // m²
  sideRounded: number; // m
  area: number; // m²
  actualPressure: number; // kN/m² (including 10% self-weight surcharge)
  sbcStatus: 'PASS' | 'FAIL';
  astRequired: number; // mm²/m
  spacingRounded: number; // mm
  punchingStress: number; // MPa
  punchingLimit: number; // MPa
  oneWayShearStress: number; // MPa
  oneWayShearLimit?: number; // MPa
  oneWayShearFail?: boolean;
  momentFail?: boolean;
  overallStatus?: 'PASS' | 'FAIL';
  concreteVol: number; // m³
  steelWeight: number; // kg
  colSizeM: number; // m
}

export interface StripFootingDesign {
  id: string;
  joints: string[]; // member support joints included
  length: number; // m
  P_total: number; // kN
  Pu_total: number; // kN
  widthRequired: number; // m
  widthProvided: number; // m
  area: number; // m²
  actualPressure: number; // kN/m²
  sbcStatus: 'PASS' | 'FAIL';
  D_mm: number; // mm
  d_eff_mm: number; // mm
  astTransverse: number; // mm²/m
  spacingTransverse: number; // mm
  punchingStress: number; // MPa (one-way critical shear)
  oneWayShearLimit: number; // MPa (IS 456 Table 19 tau_c)
  momentFail: boolean;
  overallStatus: 'PASS' | 'FAIL';
  concreteVol: number; // m³
  steelWeight: number; // kg
}

export interface RaftFootingDesign {
  length: number; // m (along X)
  width: number; // m (along Z)
  area: number; // m²
  P_total: number; // kN
  Pu_total: number; // kN
  actualPressure: number; // kN/m²
  sbcStatus: 'PASS' | 'FAIL';
  D_mm: number; // mm
  d_eff_mm: number; // mm
  astRequiredDir1: number; // mm²/m
  astRequiredDir2: number; // mm²/m
  spacingDir1: number; // mm
  spacingDir2: number; // mm
  concreteVol: number; // m³
  steelWeight: number; // kg
  momentFail?: boolean;
  overallStatus?: 'PASS' | 'FAIL';
}

export interface FoundationReport {
  selectedType: 'Isolated' | 'Strip' | 'Raft' | 'Pile';
  autoType: 'Isolated' | 'Strip' | 'Raft' | 'Pile';
  reasoning: string;
  isolated: {
    designs: FootingDesign[];
    criticalDesign: FootingDesign;
    totalConcreteVol: number;
    totalSteelWeight: number;
  };
  strip: {
    designs: StripFootingDesign[];
    totalConcreteVol: number;
    totalSteelWeight: number;
  };
  raft: RaftFootingDesign;
  pile: {
    message: string;
  };
}

function getSupportColumnDims(jointId: string, frames: Frame[], sections?: Section[]): { b: number; h: number } {
  if (!sections || sections.length === 0) return { b: 0.30, h: 0.30 };
  const connectedCol = frames.find(
    (f) => f.type === 'Column' && (f.nodeI === jointId || f.nodeJ === jointId)
  ) || frames.find((f) => f.nodeI === jointId || f.nodeJ === jointId);

  if (!connectedCol) return { b: 0.30, h: 0.30 };
  const sec = sections.find((s) => s.id === connectedCol.sectionId);
  if (!sec) return { b: 0.30, h: 0.30 };
  return {
    b: Math.max(0.15, sec.width || 0.30),
    h: Math.max(0.15, sec.depth || 0.30),
  };
}

export function calculateFoundationDesign(
  joints: Joint[],
  frames: Frame[],
  results: AnalysisResults,
  footingP: number, // column axial load default fallback (kN)
  footingSbc: number, // Soil Bearing Capacity in kN/m²
  footingConcreteGrade: number, // fck (e.g. 25 for M25)
  footingRebarDia: number, // mm
  footingDepth: number, // thickness D in mm
  forcedType: string, // 'Auto' | 'Isolated' | 'Strip' | 'Raft' | 'Pile'
  isolatedWidthManual?: number,
  stripWidthManual?: number,
  raftLengthManual?: number,
  raftWidthManual?: number,
  sections?: Section[],
  steelGrade: number = 500
): FoundationReport {
  const supportJoints = joints.filter((j) => j.support && j.support !== 'Free');
  const fck = Math.max(15, footingConcreteGrade || 25);
  const fy = Math.max(250, steelGrade || 500);
  const sbc = Math.max(10, footingSbc || 150);
  const depthMm = Math.max(150, footingDepth || 350);
  const rebarDia = Math.max(8, footingRebarDia || 12);

  // 1. Determine unfactored SERVICE vertical load & base moments at each support
  const serviceCaseEntries = results.caseResults
    ? Object.values(results.caseResults).filter(
        (cr) => cr.isServiceability && !(cr.caseOrComboId || '').startsWith('CASE_') && cr.caseOrComboId !== 'ENVELOPE'
      )
    : [];
  const activeIsService = Boolean(
    results.caseResults?.[results.selectedCombinationId]?.isServiceability ||
    (results.selectedCombinationId || '').toLowerCase().includes('service')
  );
  const reactionServiceScale = activeIsService ? 1.0 : 1.0 / 1.5;

  const individualLoads: Record<string, number> = {};
  const individualMoments: Record<string, number> = {};
  supportJoints.forEach((j) => {
    let P = footingP;
    let mBase = 0;
    if (results.isAnalyzed) {
      if (serviceCaseEntries.length > 0) {
        let maxDemandScore = -1;
        let govServiceP = 0;
        let govServiceM = 0;
        for (const sc of serviceCaseEntries) {
          const r = sc.reactions[j.id];
          if (!r) continue;
          const pAbs = Math.abs(r.fy);
          const mAbs = Math.abs(r.mx || 0) + Math.abs(r.mz || 0);
          // Rank service combos by approximate max bearing pressure using an estimated footing width
          const wEst = Math.max(1.0, Math.sqrt((1.10 * Math.max(25, pAbs)) / sbc));
          const score = (1.10 * pAbs) / (wEst * wEst) + (6 * mAbs) / Math.pow(wEst, 3);
          if (score >= maxDemandScore) {
            maxDemandScore = score;
            govServiceP = pAbs;
            govServiceM = mAbs;
          }
        }
        P = Math.max(25.0, govServiceP);
        mBase = govServiceM;
      } else if (results.reactions[j.id]) {
        const r = results.reactions[j.id];
        P = Math.max(25.0, Math.abs(r.fy) * reactionServiceScale);
        mBase = (Math.abs(r.mx || 0) + Math.abs(r.mz || 0)) * reactionServiceScale;
      }
    } else {
      const xs = supportJoints.map((s) => s.x);
      const zs = supportJoints.map((s) => s.z || 0);
      if (xs.length > 1) {
        const minX = Math.min(...xs), maxX = Math.max(...xs);
        const minZ = Math.min(...zs), maxZ = Math.max(...zs);
        const spanZ = maxZ - minZ;
        const isMinX = Math.abs(j.x - minX) < 0.05;
        const isMaxX = Math.abs(j.x - maxX) < 0.05;
        const isMinZ = Math.abs((j.z || 0) - minZ) < 0.05;
        const isMaxZ = Math.abs((j.z || 0) - maxZ) < 0.05;

        if (spanZ < 0.05) {
          // 2D line of columns
          P = (isMinX || isMaxX) ? footingP * 0.75 : footingP * 1.25;
        } else {
          const isCorner = (isMinX || isMaxX) && (isMinZ || isMaxZ);
          const isEdge = (isMinX || isMaxX || isMinZ || isMaxZ) && !isCorner;
          if (isCorner) P = footingP * 0.5;
          else if (isEdge) P = footingP * 1.0;
          else P = footingP * 1.5;
        }
      }
    }
    individualLoads[j.id] = P;
    individualMoments[j.id] = mBase;
  });

  // 2. Isolated Footing Design (IS 456 Cl. 34)
  const minRatio = fy <= 250 ? 0.0015 : 0.0012;
  const minAst = minRatio * 1000 * depthMm;
  const barArea = (Math.PI * rebarDia * rebarDia) / 4;
  const barWeightPerM = (rebarDia * rebarDia) / 162.2;
  const xuMaxOverD = fy <= 250 ? 0.53 : fy <= 415 ? 0.48 : fy <= 500 ? 0.46 : 0.44;
  const ruLim = 0.3616 * xuMaxOverD * (1 - 0.416 * xuMaxOverD);

  const isolatedDesigns: FootingDesign[] = supportJoints.map((j) => {
    const P = individualLoads[j.id] || footingP;
    const mServiceBase = individualMoments[j.id] || 0;
    const Pu = 1.5 * P;
    const A_req = (1.10 * P) / sbc; // including 10% self-weight surcharge
    const side = Math.sqrt(A_req);
    let sideRounded = (isolatedWidthManual && isolatedWidthManual > 0)
      ? isolatedWidthManual
      : Math.max(1.0, Math.ceil(side * 10) / 10);

    // Exact zero-tension bearing pressure: linear trapezoidal for e <= w/6, triangular for w/6 < e < w/2 (IS 1904 / IS 456)
    const calcBearingMax = (pVert: number, momentAbs: number, w: number) => {
      if (pVert <= 1e-6) return momentAbs > 1e-6 ? Number.POSITIVE_INFINITY : 0;
      const e = momentAbs / pVert;
      if (e <= w / 6) {
        return pVert / (w * w) + (6 * momentAbs) / Math.pow(w, 3);
      }
      if (e < w / 2) {
        return (2 * pVert) / (3 * w * (w / 2 - e));
      }
      return Number.POSITIVE_INFINITY; // Eccentricity >= B/2 (overturning / uplift failure)
    };
    const calcMaxPressure = (w: number) => calcBearingMax(1.10 * P, mServiceBase, w);
    if (!isolatedWidthManual || isolatedWidthManual <= 0) {
      while (calcMaxPressure(sideRounded) > sbc && sideRounded < 6.0) {
        sideRounded = Number((sideRounded + 0.1).toFixed(1));
      }
    }
    const area = sideRounded * sideRounded;

    // Gross soil pressure including 10% self-weight surcharge + uniaxial base moments (zero-tension checked)
    const actualPressure = calcMaxPressure(sideRounded);
    const sbcStatus = actualPressure <= sbc ? 'PASS' : 'FAIL';

    const colDims = getSupportColumnDims(j.id, frames, sections);
    const colSize = Math.max(colDims.b, colDims.h);
    const betaC = Math.min(colDims.b, colDims.h) / Math.max(colDims.b, colDims.h);
    const ks = Math.min(1.0, 0.5 + betaC);
    const punchingLimit = ks * 0.25 * Math.sqrt(fck);

    const qu = Number.isFinite(calcBearingMax(Pu, 1.5 * mServiceBase, sideRounded))
      ? calcBearingMax(Pu, 1.5 * mServiceBase, sideRounded)
      : Pu / area + (6 * 1.5 * mServiceBase) / Math.pow(sideRounded, 3); // Net peak factored upward pressure
    const projection = Math.max(0, (sideRounded - Math.min(colDims.b, colDims.h)) / 2);
    const Mu = (qu * projection * projection) / 2; // kNm/m

    const b = 1000;
    const d_eff = Math.max(80, depthMm - 50 - rebarDia / 2);
    const muLim = ruLim * fck * b * d_eff * d_eff * 1e-6;
    let astRequired = minAst;
    let momentFail = false;
    const term = 1 - (4.6 * Mu * 1e6) / (fck * b * d_eff * d_eff);
    if (Mu <= muLim && term > 0) {
      astRequired = Math.max(minAst, ((0.5 * fck * b * d_eff) / fy) * (1 - Math.sqrt(term)));
    } else {
      momentFail = true;
      astRequired = Math.max(minAst, (Mu * 1e6) / (0.87 * fy * 0.8 * d_eff));
    }

    // Two-way punching shear at d/2 from column face (IS 456 Cl. 31.6.3)
    const critSideB = colDims.b + d_eff / 1000;
    const critSideH = colDims.h + d_eff / 1000;
    const criticalArea = critSideB * critSideH;
    const punchingForce = Pu * Math.max(0, 1 - criticalArea / area);
    const punchingPerimeter = 2 * (critSideB + critSideH) * 1000; // mm
    const punchingStress = (punchingForce * 1000) / (punchingPerimeter * d_eff);

    // One-way beam shear at d from column face (IS 456 Cl. 34.2.4.1a)
    const oneWayArm = Math.max(0, projection - d_eff / 1000);
    const oneWayShearForce = qu * oneWayArm; // kN/m
    const oneWayShearStress = (oneWayShearForce * 1000) / (b * d_eff);

    const spacingRounded = Math.min(
      300,
      Math.max(75, Math.floor(((barArea * 1000) / astRequired) / 25) * 25)
    );
    const astProvided = (1000 / spacingRounded) * barArea;
    const oneWayShearLimit = getIS456TauC(fck, (astProvided / (b * d_eff)) * 100);
    const oneWayShearFail = oneWayShearStress > oneWayShearLimit;
    const overallStatus: 'PASS' | 'FAIL' =
      sbcStatus === 'PASS' && punchingStress <= punchingLimit && !oneWayShearFail && !momentFail ? 'PASS' : 'FAIL';

    const numBars = Math.ceil((sideRounded * 1000) / spacingRounded) + 1;
    const lenBar = Math.max(0.5, sideRounded - 0.1 + 0.3); // width - 2*50mm cover + end hooks
    const steelWeight = 2 * numBars * lenBar * barWeightPerM;

    return {
      jointId: j.id,
      x: j.x,
      z: j.z || 0,
      P,
      Pu,
      A_req,
      sideRounded,
      area,
      actualPressure,
      sbcStatus,
      astRequired,
      spacingRounded,
      punchingStress,
      punchingLimit,
      oneWayShearStress,
      oneWayShearLimit,
      oneWayShearFail,
      momentFail,
      overallStatus,
      concreteVol: area * (depthMm / 1000),
      steelWeight,
      colSizeM: colSize,
    };
  });

  const fallbackSide = Math.max(1.0, Math.ceil(Math.sqrt((1.10 * footingP) / sbc) * 10) / 10);
  const isolatedUtil = (d: FootingDesign) =>
    Math.max(
      d.actualPressure / sbc,
      d.punchingStress / Math.max(1e-6, d.punchingLimit),
      d.oneWayShearLimit ? d.oneWayShearStress / Math.max(1e-6, d.oneWayShearLimit) : 0,
      d.momentFail ? 1.01 : 0
    );
  const criticalDesign: FootingDesign = isolatedDesigns.length > 0
    ? [...isolatedDesigns].sort((a, b) => {
        const failDiff = Number(b.overallStatus === 'FAIL') - Number(a.overallStatus === 'FAIL');
        if (failDiff !== 0) return failDiff;
        const utilDiff = isolatedUtil(b) - isolatedUtil(a);
        if (Math.abs(utilDiff) > 1e-4) return utilDiff;
        return b.P - a.P;
      })[0]
    : {
        jointId: 'J1',
        x: 0,
        z: 0,
        P: footingP,
        Pu: 1.5 * footingP,
        A_req: (1.10 * footingP) / sbc,
        sideRounded: fallbackSide,
        area: fallbackSide * fallbackSide,
        actualPressure: (1.10 * footingP) / (fallbackSide * fallbackSide),
        sbcStatus: 'PASS',
        astRequired: minAst,
        spacingRounded: 150,
        punchingStress: 0.1,
        punchingLimit: 0.25 * Math.sqrt(fck),
        oneWayShearStress: 0.05,
        oneWayShearLimit: getIS456TauC(fck, 0.2),
        oneWayShearFail: false,
        momentFail: false,
        overallStatus: 'PASS',
        concreteVol: fallbackSide * fallbackSide * (depthMm / 1000),
        steelWeight: 2 * (Math.ceil((fallbackSide * 1000) / 150) + 1) * Math.max(0.5, fallbackSide - 0.1 + 0.3) * barWeightPerM,
        colSizeM: 0.30,
      };

  const totalIsolatedConcreteVol = isolatedDesigns.reduce((sum, fd) => sum + fd.concreteVol, 0);
  const totalIsolatedSteelWeight = isolatedDesigns.reduce((sum, fd) => sum + fd.steelWeight, 0);

  // 3. Strip Footing Design — pick orientation (X-lines or Z-lines) that links columns best
  const xGroups: Record<string, Joint[]> = {};
  const zGroups: Record<string, Joint[]> = {};
  supportJoints.forEach((j) => {
    const rx = (Math.round(j.x * 5) / 5).toFixed(1);
    const rz = (Math.round((j.z || 0) * 5) / 5).toFixed(1);
    if (!xGroups[`X_${rx}`]) xGroups[`X_${rx}`] = [];
    xGroups[`X_${rx}`].push(j);
    if (!zGroups[`Z_${rz}`]) zGroups[`Z_${rz}`] = [];
    zGroups[`Z_${rz}`].push(j);
  });

  const useZAligned = Object.keys(xGroups).length <= Object.keys(zGroups).length;
  const chosenGroups = useZAligned ? Object.values(xGroups) : Object.values(zGroups);

  const stripDesigns: StripFootingDesign[] = chosenGroups.map((group, idx) => {
    const coords = group.map((j) => (useZAligned ? (j.z || 0) : j.x));
    const minC = Math.min(...coords);
    const maxC = Math.max(...coords);
    const length = Math.max(1.5, (maxC - minC) + 1.0);

    const P_total = group.reduce((sum, j) => sum + (individualLoads[j.id] || footingP), 0);
    const Pu_total = 1.5 * P_total;

    const widthRequired = (1.10 * P_total) / (length * sbc);
    const widthProvided = (stripWidthManual && stripWidthManual > 0)
      ? stripWidthManual
      : Math.max(1.0, Math.ceil(widthRequired * 10) / 10);
    const area = length * widthProvided;
    const actualPressure = (1.10 * P_total) / area;
    const sbcStatus = actualPressure <= sbc ? 'PASS' : 'FAIL';

    const avgColSize = group.reduce((s, j) => {
      const dims = getSupportColumnDims(j.id, frames, sections);
      return s + (useZAligned ? dims.b : dims.h);
    }, 0) / Math.max(1, group.length);
    const qu = Pu_total / area;
    const projection = Math.max(0, (widthProvided - avgColSize) / 2);
    const Mu_trans = (qu * projection * projection) / 2;

    const b = 1000;
    const d_eff = Math.max(80, depthMm - 50 - rebarDia / 2);
    const muLimStrip = ruLim * fck * b * d_eff * d_eff * 1e-6;
    let astTransverse = minAst;
    let momentFail = false;
    const term = 1 - (4.6 * Mu_trans * 1e6) / (fck * b * d_eff * d_eff);
    if (Mu_trans <= muLimStrip && term > 0) {
      astTransverse = Math.max(minAst, ((0.5 * fck * b * d_eff) / fy) * (1 - Math.sqrt(term)));
    } else {
      momentFail = true;
      astTransverse = Math.max(minAst, (Mu_trans * 1e6) / (0.87 * fy * 0.8 * d_eff));
    }

    const spacingTransverse = Math.min(
      300,
      Math.max(75, Math.floor(((barArea * 1000) / astTransverse) / 25) * 25)
    );
    const astTransProv = (1000 / spacingTransverse) * barArea;
    const oneWayShearLimit = getIS456TauC(fck, (astTransProv / (b * d_eff)) * 100);

    // One-way critical shear at distance d from column face (IS 456 Cl. 34.2.4.1a)
    const oneWayShearForce = qu * Math.max(0, projection - d_eff / 1000);
    const punchingStress = (oneWayShearForce * 1000) / (b * d_eff);
    const overallStatus: 'PASS' | 'FAIL' =
      sbcStatus === 'PASS' && punchingStress <= oneWayShearLimit && !momentFail ? 'PASS' : 'FAIL';

    const concreteVol = area * (depthMm / 1000);
    const numTransverseBars = Math.ceil((length * 1000) / spacingTransverse) + 1;
    const transSteel = numTransverseBars * Math.max(0.5, widthProvided - 0.1 + 0.3) * barWeightPerM;

    // Longitudinal distribution steel (Ø10 @ 200mm c/c across strip width)
    const numLongBars = Math.ceil((widthProvided * 1000) / 200) + 1;
    const longBarWtPerM = (10 * 10) / 162.2;
    const longSteel = numLongBars * Math.max(0.5, length - 0.1 + 0.3) * longBarWtPerM;
    const steelWeight = transSteel + longSteel;

    return {
      id: `SF${idx + 1}`,
      joints: group.map((j) => j.id),
      length,
      P_total,
      Pu_total,
      widthRequired,
      widthProvided,
      area,
      actualPressure,
      sbcStatus,
      D_mm: depthMm,
      d_eff_mm: d_eff,
      astTransverse,
      spacingTransverse,
      punchingStress,
      oneWayShearLimit,
      momentFail,
      overallStatus,
      concreteVol,
      steelWeight,
    };
  });

  const totalStripConcreteVol = stripDesigns.reduce((sum, sd) => sum + sd.concreteVol, 0);
  const totalStripSteelWeight = stripDesigns.reduce((sum, sd) => sum + sd.steelWeight, 0);

  // 4. Raft Foundation Design (IS 1904 / IS 2950)
  const xs = supportJoints.map((j) => j.x);
  const zs = supportJoints.map((j) => j.z || 0);
  const minX = xs.length > 0 ? Math.min(...xs) : 0;
  const maxX = xs.length > 0 ? Math.max(...xs) : 3.0;
  const minZ = zs.length > 0 ? Math.min(...zs) : 0;
  const maxZ = zs.length > 0 ? Math.max(...zs) : 3.0;

  const raftLength = (raftLengthManual && raftLengthManual > 0)
    ? raftLengthManual
    : Math.max(2.0, (maxX - minX) + 1.2);
  const raftWidth = (raftWidthManual && raftWidthManual > 0)
    ? raftWidthManual
    : Math.max(2.0, (maxZ - minZ) + 1.2);
  const raftArea = raftLength * raftWidth;

  const P_total_raft = supportJoints.reduce((sum, j) => sum + (individualLoads[j.id] || footingP), 0);
  const Pu_total_raft = 1.5 * P_total_raft;
  const raftD_mm = Math.max(450, depthMm + 100);
  const raftSelfWeightPressure = (raftD_mm / 1000) * 25.0;
  const raftPressure = (P_total_raft / raftArea) + raftSelfWeightPressure;
  const raftSbcStatus = raftPressure <= sbc ? 'PASS' : 'FAIL';

  const raftBarDia = Math.max(12, rebarDia);
  const raft_d_eff = Math.max(100, raftD_mm - 50 - raftBarDia / 2);

  const qu_raft = Pu_total_raft / raftArea;
  const span_est = Math.max(2.5, Math.min(raftLength, raftWidth) / 2);
  const Mu_raft = (qu_raft * span_est * span_est) / 10;

  const b_raft = 1000;
  const minAstRaft = minRatio * b_raft * raftD_mm;
  const muLimRaft = ruLim * fck * b_raft * raft_d_eff * raft_d_eff * 1e-6;
  let astRequiredRaft = minAstRaft;
  let raftMomentFail = false;
  const raftTerm = 1 - (4.6 * Mu_raft * 1e6) / (fck * b_raft * raft_d_eff * raft_d_eff);
  if (Mu_raft <= muLimRaft && raftTerm > 0) {
    astRequiredRaft = Math.max(minAstRaft, ((0.5 * fck * b_raft * raft_d_eff) / fy) * (1 - Math.sqrt(raftTerm)));
  } else {
    raftMomentFail = true;
    astRequiredRaft = Math.max(minAstRaft, (Mu_raft * 1e6) / (0.87 * fy * 0.8 * raft_d_eff));
  }

  const raftBarArea = (Math.PI * raftBarDia * raftBarDia) / 4;
  const spacingRaft = Math.min(
    300,
    Math.max(75, Math.floor(((raftBarArea * 1000) / astRequiredRaft) / 25) * 25)
  );

  const raftConcreteVol = raftArea * (raftD_mm / 1000);
  const numBarsDir1 = Math.ceil((raftWidth * 1000) / spacingRaft) + 1;
  const numBarsDir2 = Math.ceil((raftLength * 1000) / spacingRaft) + 1;
  const raftBarWt = (raftBarDia * raftBarDia) / 162.2;
  const lenBarX = Math.max(0.5, raftLength - 0.1 + 0.3);
  const lenBarZ = Math.max(0.5, raftWidth - 0.1 + 0.3);
  const singleMeshWt = numBarsDir1 * lenBarX * raftBarWt + numBarsDir2 * lenBarZ * raftBarWt;
  const raftSteelWeight = 2 * singleMeshWt; // top + bottom dual mesh

  const raftDesign: RaftFootingDesign = {
    length: raftLength,
    width: raftWidth,
    area: raftArea,
    P_total: P_total_raft,
    Pu_total: Pu_total_raft,
    actualPressure: raftPressure,
    sbcStatus: raftSbcStatus,
    D_mm: raftD_mm,
    d_eff_mm: raft_d_eff,
    astRequiredDir1: astRequiredRaft,
    astRequiredDir2: astRequiredRaft,
    spacingDir1: spacingRaft,
    spacingDir2: spacingRaft,
    concreteVol: raftConcreteVol,
    steelWeight: raftSteelWeight,
    momentFail: raftMomentFail,
    overallStatus: raftSbcStatus === 'PASS' && !raftMomentFail ? 'PASS' : 'FAIL',
  };

  // 5. Auto-Selection Decision Algorithm
  let autoSelectedType: 'Isolated' | 'Strip' | 'Raft' | 'Pile' = 'Isolated';
  let reasoning = '';

  const totalIsolatedAreaRequired = isolatedDesigns.reduce((sum, d) => sum + d.A_req, 0);
  const footprintArea = raftLength * raftWidth;
  const areaRatio = footprintArea > 0 ? totalIsolatedAreaRequired / footprintArea : 0;

  let columnsVeryClose = false;
  for (let i = 0; i < supportJoints.length; i++) {
    for (let j = i + 1; j < supportJoints.length; j++) {
      const j1 = supportJoints[i];
      const j2 = supportJoints[j];
      const dist = Math.hypot(j1.x - j2.x, (j1.z || 0) - (j2.z || 0));
      if (dist > 0.05 && dist < 2.5) {
        columnsVeryClose = true;
        break;
      }
    }
    if (columnsVeryClose) break;
  }

  const anyPunchingFail = isolatedDesigns.some((d) => d.punchingStress > d.punchingLimit);
  const anyOneWayShearFail = isolatedDesigns.some((d) => Boolean(d.oneWayShearFail));

  if (sbc < 75) {
    autoSelectedType = 'Pile';
    reasoning = `Selected Pile Foundation under IS 2911 as Soil SBC is very poor (${sbc} kN/m² < 75 kN/m²), which cannot safely support shallow footings without excessive settlement.`;
  } else if (sbc < 100 || areaRatio > 0.65) {
    autoSelectedType = 'Raft';
    reasoning = `Selected Raft (Mat) Foundation under IS 1904 / IS 2950. Soil SBC is low (${sbc} kN/m²) and/or isolated footing area covers ${Math.round(areaRatio * 100)}% (> 65%) of the plan footprint.`;
  } else if (columnsVeryClose || areaRatio > 0.40 || sbc < 125) {
    autoSelectedType = 'Strip';
    reasoning = `Selected Continuous Strip Footing under IS 456 Cl. 34. Footings would crowd/overlap because column spacing is tight (< 2.5m) or required footing area is ${Math.round(areaRatio * 100)}% of plan area.`;
  } else {
    autoSelectedType = 'Isolated';
    reasoning = `Selected Isolated Column Footings under IS 456. Soil SBC is adequate (${sbc} kN/m² >= 125 kN/m²) and footing footprint is ${Math.round(areaRatio * 100)}% (< 40%) of plan area.${anyPunchingFail || anyOneWayShearFail ? ' Note: increase footing thickness D to satisfy shear check.' : ''}`;
  }

  const validTypes = ['Isolated', 'Strip', 'Raft', 'Pile'] as const;
  const finalSelectedType = forcedType !== 'Auto' && (validTypes as readonly string[]).includes(forcedType)
    ? (forcedType as 'Isolated' | 'Strip' | 'Raft' | 'Pile')
    : autoSelectedType;

  return {
    selectedType: finalSelectedType,
    autoType: autoSelectedType,
    reasoning,
    isolated: {
      designs: isolatedDesigns,
      criticalDesign,
      totalConcreteVol: totalIsolatedConcreteVol,
      totalSteelWeight: totalIsolatedSteelWeight,
    },
    strip: {
      designs: stripDesigns,
      totalConcreteVol: totalStripConcreteVol,
      totalSteelWeight: totalStripSteelWeight,
    },
    raft: raftDesign,
    pile: {
      message: `Deep Pile Foundation recommended per IS 2911 (Part 1/Sec 2). Bored cast-in-situ RC piles should extend to competent bearing strata to carry service load ~${criticalDesign.P.toFixed(0)} kN per column with pile caps.`,
    },
  };
}
