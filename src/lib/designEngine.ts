import {
  ConcreteCode,
  DesignSafetyFactors,
  Frame,
  FrameDesignResult,
  FrameStationResult,
  Material,
  RCDesignSpecs,
  Section,
  SteelCode,
} from '../types';

export interface SectionProps3D {
  A: number;   // Area (m²)
  Iz: number;  // Major moment of inertia about local z' axis (bending in x'-y' plane) (m⁴)
  Iy: number;  // Minor moment of inertia about local y' axis (bending in x'-z' plane) (m⁴)
  J: number;   // Torsional constant (m⁴)
  Sz: number;  // Elastic section modulus about z' (m³)
  Sy: number;  // Elastic section modulus about y' (m³)
  Zpz: number; // Plastic section modulus about z' (m³)
  Zpy: number; // Plastic section modulus about y' (m³)
  rz: number;  // Radius of gyration about z' (m)
  ry: number;  // Radius of gyration about y' (m)
  b: number;   // Width (m)
  h: number;   // Depth / height / diameter (m)
  tw: number;  // Web thickness (m)
  tf: number;  // Flange thickness (m)
}

/**
 * Computes exact 3D geometric properties for Rectangular, Circular, I-Shape, and Slab sections.
 */
export function getSectionProperties3D(section: Section): SectionProps3D {
  const b = Math.max(0.01, section.width || 0.23);
  const h = Math.max(0.01, section.depth || 0.30);

  if (section.shape === 'Circular') {
    const d = h;
    const A = (Math.PI * d * d) / 4;
    const I = (Math.PI * Math.pow(d, 4)) / 64;
    const J = (Math.PI * Math.pow(d, 4)) / 32;
    const S = (Math.PI * Math.pow(d, 3)) / 32;
    const Zp = Math.pow(d, 3) / 6;
    const r = d / 4;
    return { A, Iz: I, Iy: I, J, Sz: S, Sy: S, Zpz: Zp, Zpy: Zp, rz: r, ry: r, b: d, h: d, tw: d, tf: d };
  }

  if (section.shape === 'I-Shape') {
    const tf = Math.min(h * 0.45, Math.max(0.003, section.flangeThickness || 0.012));
    const tw = Math.min(b * 0.9, Math.max(0.003, section.webThickness || 0.0075));
    const hw = Math.max(0.002, h - 2 * tf);

    const A = 2 * b * tf + hw * tw;
    const Iz = (b * Math.pow(h, 3) - (b - tw) * Math.pow(hw, 3)) / 12;
    const Iy = (2 * tf * Math.pow(b, 3) + hw * Math.pow(tw, 3)) / 12;
    const J = (2 * b * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;

    const Sz = Iz / (h / 2);
    const Sy = Iy / (b / 2);
    const Zpz = 2 * (b * tf * (h / 2 - tf / 2)) + (tw * hw * hw) / 4;
    const Zpy = 2 * (tf * b * b / 4) + (hw * tw * tw) / 4;
    const rz = Math.sqrt(Iz / A);
    const ry = Math.sqrt(Iy / A);

    return { A, Iz, Iy, J, Sz, Sy, Zpz, Zpy, rz, ry, b, h, tw, tf };
  }

  // Rectangular or Slab
  const A = b * h;
  const Iz = (b * Math.pow(h, 3)) / 12;
  const Iy = (h * Math.pow(b, 3)) / 12;
  const aDim = Math.max(b, h);
  const cDim = Math.min(b, h);
  const J = aDim * Math.pow(cDim, 3) * (1 / 3 - 0.21 * (cDim / aDim) * (1 - Math.pow(cDim, 4) / (12 * Math.pow(aDim, 4))));
  const Sz = (b * h * h) / 6;
  const Sy = (h * b * b) / 6;
  const Zpz = (b * h * h) / 4;
  const Zpy = (h * b * b) / 4;
  const rz = h / Math.sqrt(12);
  const ry = b / Math.sqrt(12);

  return { A, Iz, Iy, J, Sz, Sy, Zpz, Zpy, rz, ry, b, h, tw: b, tf: h };
}

/**
 * IS 456:2000 Table 19 Design Shear Strength of Concrete (tau_c in MPa)
 * using the exact analytical formula cited in SP 16 / IS 456 Table 19 Note.
 */
export function getIS456TauC(fck: number, ptPercent: number): number {
  const p = Math.min(3.0, Math.max(0.15, ptPercent));
  const beta = Math.max(1.0, (0.8 * fck) / (6.89 * p));
  const tauC = (0.85 * Math.sqrt(0.8 * fck) * (Math.sqrt(1 + 5 * beta) - 1)) / (6 * beta);
  return Math.max(0.15, tauC);
}

/**
 * IS 456:2000 Table 20 Maximum Shear Stress (tau_c,max in MPa)
 */
export function getIS456TauCMax(fck: number): number {
  return 0.62 * Math.sqrt(Math.max(15, fck));
}

/**
 * Computes uniaxial moment capacity M_u (kNm) of a symmetrical RC column section
 * at a given factored axial compression P_u (kN) using IS 456 Cl. 38.1 strain compatibility.
 */
function computeColumnMomentCapacityIS456(
  Pu_kN: number,
  b_mm: number,
  h_mm: number,
  d_prime_mm: number,
  Asc_mm2: number,
  fck: number,
  fy: number,
  gammaC: number,
  gammaS: number,
  isCircular: boolean
): { Mcap_kNm: number; Puz_kN: number; Pu0_kN: number } {
  const Ag_mm2 = isCircular ? (Math.PI * h_mm * h_mm) / 4 : b_mm * h_mm;
  const Ac_mm2 = Math.max(0, Ag_mm2 - Asc_mm2);

  // Pure axial short-column capacity (IS 456 Cl. 39.3)
  const Pu0_kN = (0.4 * fck * Ac_mm2 + 0.67 * fy * Asc_mm2) * 1e-3;
  // Squash load for biaxial interaction alpha_n (IS 456 Cl. 39.6)
  const Puz_kN = (0.45 * fck * Ac_mm2 + 0.75 * fy * Asc_mm2) * 1e-3;

  if (Pu_kN > Puz_kN) {
    return { Mcap_kNm: 0, Puz_kN, Pu0_kN };
  }

  const fcd_block = (0.67 * fck) / gammaC; // 0.4467 * fck at gamma_c = 1.5
  const fyd = fy / gammaS;
  const Es = 200000; // MPa

  // Stress-strain curve for steel (bilinear / Fe415-500 design stress capped at fyd)
  const steelStress = (eps: number): number => {
    const absEps = Math.abs(eps);
    const sig = Math.min(fyd, Es * absEps);
    return eps >= 0 ? sig : -sig;
  };

  // Discretize section into 40 concrete strips along bending depth h_mm
  const numStrips = 40;
  const dh = h_mm / numStrips;

  // Bar layers (symmetrical 2-face model for rect; 6-point ring for circular)
  const barLayers: { yFromTop: number; area: number }[] = [];
  const effD = Math.max(h_mm * 0.55, h_mm - d_prime_mm);
  const effDPrime = Math.min(h_mm * 0.45, d_prime_mm);
  if (isCircular) {
    const rBar = Math.max(10, h_mm / 2 - effDPrime);
    const nRing = 6;
    for (let i = 0; i < nRing; i++) {
      const ang = (2 * Math.PI * i) / nRing;
      barLayers.push({
        yFromTop: h_mm / 2 - rBar * Math.cos(ang),
        area: Asc_mm2 / nRing,
      });
    }
  } else {
    barLayers.push({ yFromTop: effDPrime, area: Asc_mm2 / 2 });
    barLayers.push({ yFromTop: effD, area: Asc_mm2 / 2 });
  }

  // Evaluate P_n(xu) and M_n(xu) for neutral axis depth xu (measured from extreme compression fiber)
  const evalAtXu = (xu: number): { Pn_kN: number; Mn_kNm: number } => {
    const epsMax = xu >= h_mm ? 0.002 / (1 - (3 * h_mm) / (7 * xu)) : 0.0035;
    const epsAtY = (y: number): number => {
      if (xu <= h_mm) {
        return epsMax * (1 - y / xu);
      }
      // IS 456 Cl. 39.1(b) strain distribution when neutral axis lies outside section:
      // strain = 0.002 at (3/7)D from highly compressed edge, linear through xu
      const pivotY = (3 / 7) * h_mm;
      return 0.002 * ((xu - y) / (xu - pivotY));
    };

    let Cc_N = 0;
    let Mc_Nmm = 0;

    for (let i = 0; i < numStrips; i++) {
      const y = (i + 0.5) * dh;
      let stripWidth = b_mm;
      if (isCircular) {
        const dyCenter = Math.abs(y - h_mm / 2);
        const radius = h_mm / 2;
        stripWidth = dyCenter < radius ? 2 * Math.sqrt(radius * radius - dyCenter * dyCenter) : 0;
      }

      const eps = epsAtY(y);
      let sigC = 0;
      if (eps > 0) {
        if (eps >= 0.002) {
          sigC = fcd_block;
        } else {
          const t = eps / 0.002;
          sigC = fcd_block * (2 * t - t * t);
        }
      }
      const force = sigC * stripWidth * dh;
      Cc_N += force;
      Mc_Nmm += force * (h_mm / 2 - y);
    }

    let Cs_N = 0;
    let Ms_Nmm = 0;
    for (const layer of barLayers) {
      const eps = epsAtY(layer.yFromTop);
      const sigS = steelStress(eps);
      // Subtract displaced concrete stress if steel is in compression
      let sigConcDisplaced = 0;
      if (eps > 0) {
        if (eps >= 0.002) sigConcDisplaced = fcd_block;
        else {
          const t = eps / 0.002;
          sigConcDisplaced = fcd_block * (2 * t - t * t);
        }
      }
      const force = (sigS - sigConcDisplaced) * layer.area;
      Cs_N += force;
      Ms_Nmm += force * (h_mm / 2 - layer.yFromTop);
    }

    return {
      Pn_kN: (Cc_N + Cs_N) * 1e-3,
      Mn_kNm: Math.max(0, (Mc_Nmm + Ms_Nmm) * 1e-6),
    };
  };

  // Bisect xu in [0.02*h_mm, 20*h_mm] to match Pu_kN
  // Notice Pn(xu) is monotonically increasing with xu!
  let lo = 0.02 * h_mm;
  let hi = 25 * h_mm;
  const pLo = evalAtXu(lo).Pn_kN;
  const pHi = evalAtXu(hi).Pn_kN;

  if (Pu_kN <= pLo) {
    return { Mcap_kNm: evalAtXu(lo).Mn_kNm, Puz_kN, Pu0_kN };
  }
  if (Pu_kN >= pHi) {
    return { Mcap_kNm: Math.max(0.01, evalAtXu(hi).Mn_kNm), Puz_kN, Pu0_kN };
  }

  for (let iter = 0; iter < 32; iter++) {
    const mid = 0.5 * (lo + hi);
    const res = evalAtXu(mid);
    if (res.Pn_kN < Pu_kN) lo = mid;
    else hi = mid;
  }

  const finalRes = evalAtXu(0.5 * (lo + hi));
  return { Mcap_kNm: Math.max(0.01, finalRes.Mn_kNm), Puz_kN, Pu0_kN };
}

/**
 * Full IS 800 / IS 456 design capacity check using signed station forces & 3D biaxial demands.
 */
export function checkFrameCapacity(
  frame: Frame,
  section: Section,
  material: Material,
  length: number,
  stations: FrameStationResult[],
  steelCode: SteelCode,
  concreteCode: ConcreteCode,
  designSpecs?: RCDesignSpecs,
  safetyFactors?: DesignSafetyFactors,
  is3DModel: boolean = false
): FrameDesignResult {
  const props = getSectionProperties3D(section);
  const L = Math.max(0.05, length);

  // Compute signed & peak forces across stations
  let maxAbsAxial = 0;
  let minAxial = 0;    // most compressive (negative)
  let maxTension = 0;  // most tensile (positive)
  let maxShearY = 0;
  let maxShearZ = 0;
  let maxMomentZ = 0;
  let maxMomentY = 0;

  for (const st of stations) {
    maxAbsAxial = Math.max(maxAbsAxial, Math.abs(st.axial));
    if (st.axial < minAxial) minAxial = st.axial;
    if (st.axial > maxTension) maxTension = st.axial;
    maxShearY = Math.max(maxShearY, Math.abs(st.shear));
    maxShearZ = Math.max(maxShearZ, Math.abs(st.shearZ || 0));
    maxMomentZ = Math.max(maxMomentZ, Math.abs(st.moment));
    maxMomentY = Math.max(maxMomentY, Math.abs(st.momentY || 0));
  }

  const governingSignedAxial = Math.abs(minAxial) >= maxTension ? minAxial : maxTension;

  if (material.type === 'Steel') {
    const Fy = material.f_yield_or_c || 250; // MPa
    const E_kN_m2 = material.E * 1e6;
    const Fy_kN_m2 = Fy * 1000;

    const isWSD = steelCode === 'IS 800 (India) - Working Stress Design';
    const gamma_m0 = isWSD ? 1.50 : Math.max(1.0, safetyFactors?.steelGammaM0 || 1.10);
    const gamma_m1 = isWSD ? 1.67 : Math.max(1.0, safetyFactors?.steelGammaM1 || 1.25);

    // IS 800 Table 2 section class check for I-Shape
    let betaB_z = 1.0;
    let betaB_y = 1.0;
    if (section.shape === 'I-Shape') {
      const eps = Math.sqrt(250 / Fy);
      const outstandRatio = ((props.b - props.tw) / 2) / props.tf;
      const webRatio = (props.h - 2 * props.tf) / props.tw;
      if (outstandRatio > 10.5 * eps || webRatio > 105 * eps) {
        betaB_z = props.Sz / props.Zpz;
        betaB_y = props.Sy / props.Zpy;
      }
    }

    const Mdz = Math.min(
      (betaB_z * props.Zpz * Fy_kN_m2) / gamma_m0,
      (1.2 * props.Sz * Fy_kN_m2) / gamma_m0
    );
    const Mdy = Math.min(
      (betaB_y * props.Zpy * Fy_kN_m2) / gamma_m0,
      (1.2 * props.Sy * Fy_kN_m2) / gamma_m0
    );

    const Av_y = section.shape === 'I-Shape' ? props.h * props.tw : (5 / 6) * props.A;
    const Av_z = section.shape === 'I-Shape' ? 2 * props.b * props.tf : (5 / 6) * props.A;
    const Vdy = isWSD ? Av_y * 0.40 * Fy_kN_m2 : (Av_y * (Fy_kN_m2 / Math.sqrt(3))) / gamma_m0;
    const Vdz = isWSD ? Av_z * 0.40 * Fy_kN_m2 : (Av_z * (Fy_kN_m2 / Math.sqrt(3))) / gamma_m0;

    // Effective length and governing radius of gyration for buckling
    const rBuckle = (is3DModel || frame.type === 'Column' || frame.type === 'Brace')
      ? Math.min(props.rz, props.ry)
      : props.rz;
    const L_unbraced = frame.type === 'Beam' ? Math.min(L, 1.5) : L;
    const KL_r = Math.max(1e-3, L_unbraced / rBuckle);

    const f_cc = (Math.PI * Math.PI * E_kN_m2) / (KL_r * KL_r);
    const lambda_is = Math.sqrt(Fy_kN_m2 / f_cc);
    const alpha_is = section.shape === 'I-Shape' ? 0.34 : 0.49; // IS 800 Table 7/10
    const phi_is = 0.5 * (1 + alpha_is * (lambda_is - 0.2) + lambda_is * lambda_is);
    const chi_is = lambda_is <= 0.2
      ? 1.0
      : Math.min(1.0, 1.0 / (phi_is + Math.sqrt(Math.max(0, phi_is * phi_is - lambda_is * lambda_is))));
    const f_cd = (chi_is * Fy_kN_m2) / gamma_m1;

    const Pd_comp = f_cd * props.A;
    const Pd_tens = isWSD ? props.A * 0.60 * Fy_kN_m2 : (props.A * Fy_kN_m2) / gamma_m0;

    // Evaluate station-by-station interaction
    let maxInteractionRatio = 0;
    let maxShearRatio = 0;
    let govPr = 0;
    let govMr = 0;
    let govStationAxial = governingSignedAxial;
    let govStationMz = maxMomentZ;

    for (const st of stations) {
      const Pd_st = st.axial < 0 ? Pd_comp : Pd_tens;
      const pr_st = Math.abs(st.axial) / Math.max(1e-6, Pd_st);
      const mrz_st = Math.abs(st.moment) / Math.max(1e-6, Mdz);
      const mry_st = Math.abs(st.momentY || 0) / Math.max(1e-6, Mdy);
      const mr_st = mrz_st + mry_st;
      const vr_st = Math.max(
        Math.abs(st.shear) / Math.max(1e-6, Vdy),
        Math.abs(st.shearZ || 0) / Math.max(1e-6, Vdz)
      );

      const comb = pr_st + mr_st;
      if (comb > maxInteractionRatio) {
        maxInteractionRatio = comb;
        govPr = pr_st;
        govMr = mr_st;
        govStationAxial = st.axial;
        govStationMz = st.moment;
      }
      if (vr_st > maxShearRatio) {
        maxShearRatio = vr_st;
      }
    }

    let ratio = Math.max(maxInteractionRatio, maxShearRatio);
    let governingForce: 'Bending' | 'Shear' | 'Axial' | 'Combined' = 'Bending';

    let codeName = 'IS 800:2007 (LSD)';
    if (isWSD) codeName = 'IS 800:1984 (WSD)';
    else if (steelCode === 'IS 800 (India) - Tata Steel Section Standard') codeName = 'IS 800:2007 (Tata Steel)';
    else if (steelCode === 'IS 800 (India) - Jindal Steel Section Standard') codeName = 'IS 800:2007 (Jindal Steel)';

    let detail = '';
    if (maxShearRatio >= maxInteractionRatio) {
      governingForce = 'Shear';
      detail = `${codeName} Cl 8.4 Shear capacity. V/Vd = ${maxShearRatio.toFixed(2)}`;
    } else if (govPr > 0.05 && govMr > 0.05) {
      governingForce = 'Combined';
      detail = `${codeName} Cl 9.3 Combined: P/Pd + M/Md = ${govPr.toFixed(2)} + ${govMr.toFixed(2)} = ${maxInteractionRatio.toFixed(2)}`;
    } else if (govPr >= govMr) {
      governingForce = 'Axial';
      detail = `${codeName} Cl 7.1/6.2 Axial (${govStationAxial < 0 ? 'Comp' : 'Tens'}): P/Pd = ${govPr.toFixed(2)}`;
    } else {
      governingForce = 'Bending';
      detail = `${codeName} Cl 8.2 Bending: M/Md = ${govMr.toFixed(2)}`;
    }

    // Slenderness limit check under compression (IS 800 Table 3: KL/r <= 180 for compression)
    const hasCompression = minAxial < -1e-3;
    const slendernessLimit = frame.type === 'Beam' ? 300 : 180;
    if (hasCompression && KL_r > slendernessLimit) {
      ratio = Math.max(ratio, KL_r / slendernessLimit);
      detail += ` | Slenderness KL/r = ${KL_r.toFixed(0)} > ${slendernessLimit} (Fail)`;
    }

    const capVal = governingForce === 'Shear'
      ? Vdy
      : governingForce === 'Axial'
        ? (govStationAxial < 0 ? Pd_comp : Pd_tens)
        : governingForce === 'Combined'
          ? 1.0
          : Mdz;
    const demandVal = governingForce === 'Shear'
      ? Math.max(maxShearY, maxShearZ)
      : governingForce === 'Axial'
        ? Math.abs(govStationAxial)
        : governingForce === 'Combined'
          ? maxInteractionRatio
          : Math.abs(govStationMz);

    return {
      ratio,
      status: ratio <= 1.0 ? 'Pass' : 'Fail',
      governingForce,
      capacityValue: capVal,
      demandValue: demandVal,
      detail: `${detail}. (Steel Code: ${steelCode}, Fy = ${Fy} MPa)`,
    };
  }

  // --- CONCRETE MEMBER DESIGN (IS 456:2000) ---
  const fck = designSpecs?.concreteGrade || material.f_yield_or_c || 25;
  const fy = designSpecs?.steelGrade || 500;
  const gammaC = Math.max(1.0, safetyFactors?.concreteGammaC || 1.50);
  const gammaS = Math.max(1.0, safetyFactors?.concreteGammaS || 1.15);
  const isConcreteWSD = concreteCode === 'IS 456 (India) - Working Stress Design';

  const h_mm = props.h * 1000;
  const b_mm = props.b * 1000;
  const isColumn = frame.type === 'Column';

  if (!isColumn) {
    // --- RC BEAM DESIGN ---
    const clearCover = designSpecs?.clearCoverBeam || 25;
    const barDia = designSpecs?.mainBarDiaBeam || 16;
    const stirrupDia = designSpecs?.stirrupDia || 8;
    const stirrupLegs = designSpecs?.stirrupLegs || 2;

    const d_prime = clearCover + stirrupDia + barDia / 2;
    const d_mm = Math.max(40, h_mm - d_prime);

    let xu_max_over_d = 0.46;
    if (fy <= 250) xu_max_over_d = 0.53;
    else if (fy <= 415) xu_max_over_d = 0.48;
    else if (fy <= 500) xu_max_over_d = 0.46;
    else xu_max_over_d = 0.44;

    const alphaBlock = (0.67 / gammaC) * 0.8095; // 0.3616 at gammaC=1.5
    const fyd = fy / gammaS; // 0.8696 * fy at gammaS=1.15
    const Ru_lim = alphaBlock * xu_max_over_d * (1 - 0.416 * xu_max_over_d);
    const Mu_lim = Ru_lim * fck * b_mm * d_mm * d_mm * 1e-6; // kNm

    // WSD constants (IS 456 Annex B)
    const sigmaCbc = fck / 3.0;
    const mModular = 280 / (3 * sigmaCbc);
    const sigmaSt = fy <= 250 ? 140 : 230;
    const kBal = (mModular * sigmaCbc) / (mModular * sigmaCbc + sigmaSt);
    const jBal = 1 - kBal / 3;
    const M_bal_wsd = 0.5 * sigmaCbc * kBal * jBal * b_mm * d_mm * d_mm * 1e-6;

    const astMin = (0.85 * b_mm * d_mm) / fy;
    const astMax = 0.04 * b_mm * h_mm;

    const getAstRequired = (Mu_val: number): { ast: number; asc: number; cls: string } => {
      const mAbs = Math.abs(Mu_val);
      if (d_mm <= d_prime + 5) {
        return { ast: astMax * 2, asc: astMax, cls: 'Over Reinforced (Fails Limit State)' };
      }

      if (isConcreteWSD) {
        if (mAbs <= M_bal_wsd) {
          const astReq = Math.max(astMin, (mAbs * 1e6) / (sigmaSt * jBal * d_mm));
          return {
            ast: astReq,
            asc: 0,
            cls: astReq > astMax ? 'Over Reinforced (Fails Limit State)' : 'Singly Reinforced (WSD)',
          };
        }
        const M2 = mAbs - M_bal_wsd;
        const ast1 = (M_bal_wsd * 1e6) / (sigmaSt * jBal * d_mm);
        const ast2 = (M2 * 1e6) / (sigmaSt * (d_mm - d_prime));
        const sigmaSc = (1.5 * mModular - 1) * sigmaCbc * ((kBal * d_mm - d_prime) / Math.max(1, kBal * d_mm));
        const ascReq = (M2 * 1e6) / (Math.max(50, sigmaSc) * (d_mm - d_prime));
        const astReq = Math.max(astMin, ast1 + ast2);
        const cls = (astReq > astMax || ascReq > astMax)
          ? 'Over Reinforced (Fails Limit State)'
          : 'Doubly Reinforced (WSD)';
        return { ast: astReq, asc: ascReq, cls };
      }

      // Limit State Design (IS 456 Cl. 38.1 / Annex G)
      if (mAbs <= Mu_lim) {
        // Invert Mu = fyd * Ast * d * (1 - (fyd * Ast) / (2.77 * alphaBlock * fck * b * d))
        // Using standard SP-16 quadratic factor k_quad = 4 / (fyd/fy) * ... -> at gammaS=1.15, 4/0.87=4.60
        const c1 = (0.416 * fyd) / (alphaBlock * fck); // ~ 1.005 * fy/fck
        const term = 1 - (4 * c1 * mAbs * 1e6) / (fyd * b_mm * d_mm * d_mm);
        let astReq = term >= 0
          ? ((b_mm * d_mm) / (2 * c1)) * (1 - Math.sqrt(term))
          : (0.5 * fck * b_mm * d_mm) / fy;
        astReq = Math.max(astMin, astReq);
        return {
          ast: astReq,
          asc: 0,
          cls: astReq > astMax ? 'Over Reinforced (Fails Limit State)' : 'Singly Reinforced',
        };
      }

      const Mu2 = mAbs - Mu_lim;
      // Stress in compression steel at d'/d (SP-16 Table F approximation)
      const fsc = Math.min(fyd, Math.max(250, 0.87 * fy * (1 - 0.4 * (d_prime / d_mm))));
      const ascReq = (Mu2 * 1e6) / (Math.max(50, fsc - 0.447 * fck) * (d_mm - d_prime));
      const ast1 = (alphaBlock * fck * b_mm * (xu_max_over_d * d_mm)) / fyd;
      const ast2 = (ascReq * fsc) / fyd;
      const astReq = Math.max(astMin, ast1 + ast2);
      const cls = (astReq > astMax || ascReq > astMax)
        ? 'Over Reinforced (Fails Limit State)'
        : 'Doubly Reinforced';
      return { ast: astReq, asc: ascReq, cls };
    };

    // Detailed ETABS-style zone steel
    let astTopLeft = astMin, astBotLeft = astMin;
    let astTopMid = astMin, astBotMid = astMin;
    let astTopRight = astMin, astBotRight = astMin;

    if (stations.length > 0) {
      let M_L_pos = 0, M_L_neg = 0;
      let M_M_pos = 0, M_M_neg = 0;
      let M_R_pos = 0, M_R_neg = 0;

      for (const st of stations) {
        const m = st.moment;
        if (st.x <= L / 3) {
          if (m > M_L_pos) M_L_pos = m;
          if (m < M_L_neg) M_L_neg = m;
        } else if (st.x <= (2 * L) / 3) {
          if (m > M_M_pos) M_M_pos = m;
          if (m < M_M_neg) M_M_neg = m;
        } else {
          if (m > M_R_pos) M_R_pos = m;
          if (m < M_R_neg) M_R_neg = m;
        }
      }

      astBotLeft = getAstRequired(M_L_pos).ast;
      astTopLeft = getAstRequired(M_L_neg).ast;
      astBotMid = getAstRequired(M_M_pos).ast;
      astTopMid = getAstRequired(M_M_neg).ast;
      astBotRight = getAstRequired(M_R_pos).ast;
      astTopRight = getAstRequired(M_R_neg).ast;
    }

    // Include biaxial moment component conservatively if out-of-plane moment exists
    const Mu_design = maxMomentZ + maxMomentY * (h_mm / Math.max(1, b_mm));
    const resMax = getAstRequired(Mu_design);
    const astRequired = resMax.ast;
    const ascRequired = resMax.asc;
    const sectionClass = resMax.cls;

    const singleBarArea = (Math.PI * barDia * barDia) / 4;
    const astBotMax = Math.max(astBotLeft, astBotMid, astBotRight, astMin);
    const astTopMax = Math.max(astTopLeft, astTopMid, astTopRight, astMin);

    const botBarsCount = Math.max(2, Math.ceil(astBotMax / singleBarArea));
    const topBarsCount = Math.max(2, Math.ceil(astTopMax / singleBarArea));
    const numBarsMax = Math.max(botBarsCount, topBarsCount, Math.ceil(astRequired / singleBarArea));

    const astProvided = numBarsMax * singleBarArea;
    const ptRequired = (astRequired / (b_mm * d_mm)) * 100;
    const ptProvided = (astProvided / (b_mm * d_mm)) * 100;
    const mainBarsText = `${numBarsMax}-T${barDia} (${astProvided.toFixed(0)} mm² provided)`;

    // Provided moment capacity
    const xProv = (fyd * astProvided) / (alphaBlock * fck * b_mm);
    const Mu_cap_prov = Math.max(
      Mu_lim,
      Math.min(Mu_lim, (fyd * astProvided * Math.max(20, d_mm - 0.416 * xProv)) * 1e-6)
    );
    const Mu_ref = isConcreteWSD ? M_bal_wsd : Mu_lim;
    const Mu_prov = ascRequired > 0
      ? Mu_ref + (Math.ceil(ascRequired / singleBarArea) * singleBarArea * fyd * Math.max(20, d_mm - d_prime)) * 1e-6
      : (fyd * astProvided * Math.max(20, d_mm - 0.416 * Math.min(xu_max_over_d * d_mm, xProv))) * 1e-6;

    // Shear design (IS 456 Cl. 40)
    const Vu_abs = Math.hypot(maxShearY, maxShearZ);
    const tau_v = (Vu_abs * 1000) / (b_mm * d_mm);
    let tau_c = getIS456TauC(fck, ptProvided);
    let tau_c_max = getIS456TauCMax(fck);
    if (isConcreteWSD) {
      tau_c *= 0.62;
      tau_c_max *= 0.62;
    }

    const Asv = stirrupLegs * ((Math.PI * stirrupDia * stirrupDia) / 4);
    const svMax = Math.min(0.75 * d_mm, 300, (fyd * Asv) / (0.4 * b_mm));
    let svRounded = Math.max(75, Math.floor(svMax / 10) * 10);
    let shearStirrupsText = '';
    let shear_ratio = tau_v / tau_c_max;

    if (tau_v > tau_c_max) {
      shearStirrupsText = `Shear fails tau_v > tau_c_max (${tau_v.toFixed(2)} > ${tau_c_max.toFixed(2)} MPa). Increase depth.`;
      svRounded = 75;
    } else if (tau_v <= tau_c) {
      shearStirrupsText = `${stirrupLegs}L-T${stirrupDia} @ ${svRounded} c/c (Nominal)`;
    } else {
      const Vus = Vu_abs - tau_c * b_mm * d_mm * 1e-3;
      const svReq = (fyd * Asv * d_mm) / (Math.max(0.5, Vus) * 1000);
      if (svReq < 75) {
        svRounded = 75;
        shear_ratio = Math.max(shear_ratio, 75 / Math.max(1, svReq));
        shearStirrupsText = `${stirrupLegs}L-T${stirrupDia} @ 75 c/c (Congested, req ${svReq.toFixed(0)}mm)`;
      } else {
        svRounded = Math.max(75, Math.floor(Math.min(svReq, svMax) / 10) * 10);
        shearStirrupsText = `${stirrupLegs}L-T${stirrupDia} @ ${svRounded} c/c (Designed for ${Vus.toFixed(1)} kN)`;
      }
    }

    const maxSteelRatio = Math.max(astRequired, ascRequired) / astMax;
    const bending_ratio = maxSteelRatio > 1.0
      ? maxSteelRatio
      : Math.min(0.99, Mu_design / Math.max(0.1, Mu_prov, Mu_cap_prov));

    const ratio = Math.max(bending_ratio, shear_ratio);
    const governingForce: 'Bending' | 'Shear' = shear_ratio > bending_ratio ? 'Shear' : 'Bending';
    const design_Vn = (tau_c_max * b_mm * d_mm) / 1000;

    return {
      ratio,
      status: ratio <= 1.0 ? 'Pass' : 'Fail',
      governingForce,
      capacityValue: governingForce === 'Shear' ? design_Vn : Mu_prov,
      demandValue: governingForce === 'Shear' ? Vu_abs : Mu_design,
      detail: `${sectionClass}. Mu = ${Mu_design.toFixed(1)} kNm, Mu_lim = ${Mu_ref.toFixed(1)} kNm. Ast Req = ${astRequired.toFixed(0)} mm² (${ptRequired.toFixed(2)}%). Stirrups: ${shearStirrupsText}. (Concrete Code: ${concreteCode}, fck = ${fck} MPa, fy = ${fy} MPa)`,
      ptRequired,
      astRequired,
      ptProvided,
      astProvided,
      mainBarsText,
      shearStirrupsText,
      isConcrete: true,
      sectionClass,
      astTopLeft,
      astBotLeft,
      astTopMid,
      astBotMid,
      astTopRight,
      astBotRight,
      mainBarDia: barDia,
      mainBarsCount: numBarsMax,
      topBarDia: barDia,
      topBarsCount,
      botBarDia: barDia,
      botBarsCount,
      stirrupDia,
      stirrupLegs,
      stirrupSpacingMm: svRounded,
      clearCoverMm: clearCover,
    };
  }

  // --- RC COLUMN DESIGN (IS 456 Cl. 25.4, 39.3, 39.5, 39.6, 39.7) ---
  const clearCover = designSpecs?.clearCoverColumn || 40;
  const barDia = designSpecs?.mainBarDiaColumn || 20;
  const stirrupDia = designSpecs?.stirrupDia || 8;
  const isCircular = section.shape === 'Circular';
  const Ag_mm2 = props.A * 1e6;
  const d_prime = clearCover + stirrupDia + barDia / 2;

  const Pu_comp = minAxial < 0 ? -minAxial : 0; // Positive compression (kN)
  const Pu_tens = maxTension > 0 ? maxTension : 0;

  // IS 456 Cl. 25.4 minimum eccentricity
  const L_mm = L * 1000;
  const eMinZ_mm = Math.max(L_mm / 500 + h_mm / 30, 20);
  const eMinY_mm = Math.max(L_mm / 500 + b_mm / 30, 20);

  // Slenderness additional moments (IS 456 Cl. 39.7.1)
  const slendernessZ = L_mm / h_mm;
  const slendernessY = L_mm / b_mm;
  const eAddZ_mm = slendernessZ >= 12 ? (h_mm * slendernessZ * slendernessZ) / 2000 : 0;
  const eAddY_mm = slendernessY >= 12 ? (b_mm * slendernessY * slendernessY) / 2000 : 0;

  const Mux_design = Math.max(maxMomentZ, Pu_comp * (eMinZ_mm / 1000)) + Pu_comp * (eAddZ_mm / 1000);
  const Muy_design = Math.max(maxMomentY, Pu_comp * (eMinY_mm / 1000)) + Pu_comp * (eAddY_mm / 1000);

  const checkColumnInteraction = (ptPct: number) => {
    const Asc = (ptPct / 100) * Ag_mm2;
    const capZ = computeColumnMomentCapacityIS456(Pu_comp, b_mm, h_mm, d_prime, Asc, fck, fy, gammaC, gammaS, isCircular);
    const capY = computeColumnMomentCapacityIS456(Pu_comp, h_mm, b_mm, d_prime, Asc, fck, fy, gammaC, gammaS, isCircular);

    const ratioP = Pu_comp / Math.max(1, capZ.Pu0_kN);
    if (Pu_comp > capZ.Puz_kN || capZ.Mcap_kNm <= 0.01 || capY.Mcap_kNm <= 0.01) {
      return {
        ok: false,
        interaction: Math.max(1.05, Pu_comp / Math.max(1, capZ.Pu0_kN)),
        Pu0: capZ.Pu0_kN,
        Mux1: capZ.Mcap_kNm,
      };
    }

    const pRatioPuz = Pu_comp / capZ.Puz_kN;
    const alphaN = Math.min(2.0, Math.max(1.0, 1.0 + ((pRatioPuz - 0.2) / 0.6) * 1.0));
    const biaxial = Math.pow(Mux_design / capZ.Mcap_kNm, alphaN) + Math.pow(Muy_design / capY.Mcap_kNm, alphaN);
    const tensRatio = Pu_tens > 0 ? Pu_tens / Math.max(1, (fy / gammaS) * Asc * 1e-3) : 0;

    const maxUtil = Math.max(ratioP, biaxial, tensRatio);
    return {
      ok: maxUtil <= 1.0,
      interaction: maxUtil,
      Pu0: capZ.Pu0_kN,
      Mux1: capZ.Mcap_kNm,
    };
  };

  let pc = 0.8;
  let found = false;
  let finalCheck = checkColumnInteraction(0.8);

  for (let pTry = 0.8; pTry <= 6.001; pTry += 0.1) {
    const chk = checkColumnInteraction(pTry);
    finalCheck = chk;
    if (chk.ok) {
      pc = Number(pTry.toFixed(1));
      found = true;
      break;
    }
  }

  if (!found) {
    pc = 6.0;
    finalCheck = checkColumnInteraction(6.0);
  }

  const astRequired = (pc / 100) * Ag_mm2;
  const ptRequired = pc;

  const singleBarArea = (Math.PI * barDia * barDia) / 4;
  const minBarCount = isCircular ? 6 : 4;
  let numBars = Math.max(minBarCount, Math.ceil(astRequired / singleBarArea));
  if (!isCircular && numBars % 2 !== 0) numBars += 1;

  const astProvided = numBars * singleBarArea;
  const ptProvided = (astProvided / Ag_mm2) * 100;
  const mainBarsText = `${numBars}-T${barDia} (${astProvided.toFixed(0)} mm² provided)`;

  const leastLateralDim = Math.min(b_mm, h_mm);
  const tieSpacingMax = Math.min(leastLateralDim, 16 * barDia, 300);
  const tieSpacingMm = Math.max(75, Math.floor(tieSpacingMax / 10) * 10);
  const shearStirrupsText = `T${stirrupDia} lateral ties @ ${tieSpacingMm} c/c`;

  // Evaluate unity ratio at PROVIDED steel (and enforce IS 456 4% lap / 6% max limit)
  const provCheck = checkColumnInteraction(ptProvided);
  const codeLimitUtil = ptRequired > 4.0 ? Math.max(1.01, ptRequired / 4.0) : 0;
  const ratio = Math.max(provCheck.interaction, codeLimitUtil);

  const axialShare = Pu_comp / Math.max(1, provCheck.Pu0);
  const momentShare = Mux_design / Math.max(0.1, provCheck.Mux1);
  const governingForce: 'Axial' | 'Bending' | 'Combined' =
    axialShare > 0.15 && momentShare > 0.15
      ? 'Combined'
      : axialShare >= momentShare
        ? 'Axial'
        : 'Bending';

  const sectionClass = isCircular ? 'Circular Column Section' : 'Column Section';

  return {
    ratio,
    status: ratio <= 1.0 ? 'Pass' : 'Fail',
    governingForce,
    capacityValue: governingForce === 'Axial' ? provCheck.Pu0 : provCheck.Mux1,
    demandValue: governingForce === 'Axial' ? Pu_comp : Mux_design,
    detail: `${sectionClass}. Pu = ${Pu_comp.toFixed(1)} kN, Mux = ${Mux_design.toFixed(1)} kNm${Muy_design > 0.5 ? `, Muy = ${Muy_design.toFixed(1)} kNm` : ''}. Ast Req = ${astRequired.toFixed(0)} mm² (${ptRequired.toFixed(2)}%). Ties: ${shearStirrupsText}. (Concrete Code: ${concreteCode}, fck = ${fck} MPa, fy = ${fy} MPa)`,
    ptRequired,
    astRequired,
    ptProvided,
    astProvided,
    mainBarsText,
    shearStirrupsText,
    isConcrete: true,
    sectionClass,
    astTotal: astRequired,
    mainBarDia: barDia,
    mainBarsCount: numBars,
    stirrupDia,
    stirrupLegs: 2,
    stirrupSpacingMm: tieSpacingMm,
    clearCoverMm: clearCover,
  };
}

export interface SlabDesignResult {
  shortSpan: number;
  longSpan: number;
  r: number;
  isTwoWay: boolean;
  thicknessMm: number;
  dEffMm: number;
  selfWeight: number;
  totalWorkingLoad: number;
  totalFactoredLoad: number;
  alphaX: number;
  alphaY: number;
  Mux: number;
  Muy: number;
  astMin: number;
  astMainX: number;
  astMainY: number;
  spacingMainX: number;
  spacingMainY: number;
  distBarDia: number;
  actualL_d: number;
  limitL_d: number;
  deflectionPass: boolean;
  designFail: boolean;
  failMessage: string;
}

/**
 * Unified IS 456:2000 Annex D Slab Designer (shared between Calculator Sidebar, Reports, BOQ & BBS).
 */
export function designSlabIS456(params: {
  lx: number;
  ly: number;
  liveLoad: number;
  floorFinish: number;
  thicknessMm: number;
  rebarDia: number;
  concreteGrade?: number;
  steelGrade?: number;
}): SlabDesignResult {
  const shortSpan = Math.max(0.5, Math.min(params.lx, params.ly));
  const longSpan = Math.max(0.5, Math.max(params.lx, params.ly));
  const r = longSpan / shortSpan;
  const isTwoWay = r < 2.0;

  const fck = params.concreteGrade || 25;
  const fy = params.steelGrade || 500;
  const thicknessMm = Math.max(75, params.thicknessMm);
  const dEffMm = Math.max(40, thicknessMm - 15 - params.rebarDia / 2);

  const selfWeight = (thicknessMm / 1000) * 25.0;
  const totalWorkingLoad = selfWeight + params.liveLoad + params.floorFinish;
  const totalFactoredLoad = 1.5 * totalWorkingLoad;

  let alphaX = 0.125;
  let alphaY = 0;
  if (isTwoWay) {
    // IS 456 Annex D-2.1 Rankine-Grashoff simply supported two-way coefficients
    const r4 = Math.pow(r, 4);
    alphaX = r4 / (8 * (1 + r4));
    alphaY = (r * r) / (8 * (1 + r4));
  }

  const Mux = alphaX * totalFactoredLoad * shortSpan * shortSpan;
  const Muy = isTwoWay ? alphaY * totalFactoredLoad * shortSpan * shortSpan : 0;

  const b = 1000;
  const minRatio = fy <= 250 ? 0.0015 : 0.0012; // IS 456 Cl. 26.5.2.1
  const astMin = minRatio * b * thicknessMm;

  const calcAst = (muVal: number, dEff: number) => {
    const term = 1 - (4.6 * muVal * 1e6) / (fck * b * dEff * dEff);
    if (term < 0) return { ast: astMin, fail: true };
    const ast = ((0.5 * fck * b * dEff) / fy) * (1 - Math.sqrt(term));
    return { ast: Math.max(ast, astMin), fail: false };
  };

  const resX = calcAst(Mux, dEffMm);
  const dEffY = Math.max(30, dEffMm - params.rebarDia);
  const resY = isTwoWay ? calcAst(Muy, dEffY) : { ast: astMin, fail: false };

  const designFail = resX.fail || resY.fail;
  const failMessage = designFail ? 'Slab depth is insufficient for bending moment! Increase thickness.' : '';

  const barAreaMain = (Math.PI * params.rebarDia * params.rebarDia) / 4;
  const maxMainSpacing = Math.min(300, Math.floor((3 * dEffMm) / 25) * 25 || 300);
  const rawSpX = (barAreaMain * 1000) / resX.ast;
  const spacingMainX = Math.max(75, Math.min(maxMainSpacing, Math.floor(rawSpX / 25) * 25));

  const distBarDia = isTwoWay ? params.rebarDia : 8;
  const barAreaDist = (Math.PI * distBarDia * distBarDia) / 4;
  const maxDistSpacing = isTwoWay ? maxMainSpacing : Math.min(450, Math.floor((5 * dEffMm) / 25) * 25 || 300);
  const rawSpY = (barAreaDist * 1000) / resY.ast;
  const spacingMainY = Math.max(75, Math.min(Math.min(300, maxDistSpacing), Math.floor(rawSpY / 25) * 25));

  const actualL_d = (shortSpan * 1000) / dEffMm;
  const limitL_d = isTwoWay ? 24 : 20;
  const deflectionPass = actualL_d <= limitL_d;

  return {
    shortSpan,
    longSpan,
    r,
    isTwoWay,
    thicknessMm,
    dEffMm,
    selfWeight,
    totalWorkingLoad,
    totalFactoredLoad,
    alphaX,
    alphaY,
    Mux,
    Muy,
    astMin,
    astMainX: resX.ast,
    astMainY: resY.ast,
    spacingMainX,
    spacingMainY,
    distBarDia,
    actualL_d,
    limitL_d,
    deflectionPass,
    designFail,
    failMessage,
  };
}
