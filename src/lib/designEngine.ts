import {
  ConcreteCode,
  DesignSafetyFactors,
  Frame,
  FrameDesignResult,
  FrameStationResult,
  Joint,
  LoadCase,
  Material,
  RCDesignSpecs,
  Section,
  Slab,
  SlabEdgeCondition,
  SlabExposureCondition,
  SteelCode,
  SteelDesignBreakdown,
} from '../types';

export interface ColumnInnerTie {
  kind: 'diamond' | 'rect' | 'crosstieB' | 'crosstieH';
  // Normalized integer bar indices along B (0..nB-1) and H (0..nH-1)
  bIndices: [number, number];
  hIndices: [number, number];
}

export interface StirrupConfigInfo {
  legs: 2 | 4 | 6 | 8;
  config: 'circular' | '2L' | '4L' | '6L' | '8L';
  layoutDesc: string;
  reason: string;
  unsupportedLegMm: number;
  perimeterBarsB?: number;
  perimeterBarsH?: number;
  tieLegsB?: number;
  tieLegsH?: number;
  unsupportedLegBMm?: number;
  unsupportedLegHMm?: number;
  isCongested?: boolean;
}

/**
 * Computes real orthogonal restraint along BOTH B and H axes for a rectangular column
 * bar grid (nB × nH), snapping every inner closed tie, diamond tie, or cross-tie to
 * actual longitudinal bar indices.
 */
export function computeColumnTieLayout(
  legs: 2 | 4 | 6 | 8,
  nB: number,
  nH: number,
  bCore: number,
  hCore: number
): {
  restrainedB: number[];
  restrainedH: number[];
  tieLegsB: number;
  tieLegsH: number;
  unsupportedLegBMm: number;
  unsupportedLegHMm: number;
  unsupportedLegMm: number;
  innerTies: ColumnInnerTie[];
} {
  const sB = bCore / Math.max(1, nB - 1);
  const sH = hCore / Math.max(1, nH - 1);
  const rB = new Set<number>([0, Math.max(0, nB - 1)]);
  const rH = new Set<number>([0, Math.max(0, nH - 1)]);
  const innerTies: ColumnInnerTie[] = [];

  const getMaxGap = (set: Set<number>, n: number): { start: number; end: number; gapIdx: number } => {
    const sorted = Array.from(set).sort((a, b) => a - b);
    let best = { start: 0, end: Math.max(0, n - 1), gapIdx: Math.max(0, n - 1) };
    let maxGap = -1;
    for (let i = 1; i < sorted.length; i++) {
      const g = sorted[i] - sorted[i - 1];
      if (g > maxGap) {
        maxGap = g;
        best = { start: sorted[i - 1], end: sorted[i], gapIdx: g };
      }
    }
    return best;
  };

  const getUnrestrainedInGap = (set: Set<number>, start: number, end: number): number[] => {
    const out: number[] = [];
    for (let i = start + 1; i < end; i++) {
      if (!set.has(i)) out.push(i);
    }
    return out;
  };

  const getAllUnrestrained = (set: Set<number>, n: number): number[] => {
    const out: number[] = [];
    for (let i = 1; i < n - 1; i++) {
      if (!set.has(i)) out.push(i);
    }
    return out;
  };

  if (legs === 4) {
    if (nB >= 3 && nH >= 3) {
      const midB = Math.round((nB - 1) / 2);
      const midH = Math.round((nH - 1) / 2);
      rB.add(midB);
      rH.add(midH);
      innerTies.push({ kind: 'diamond', bIndices: [midB, midB], hIndices: [midH, midH] });
    } else if (nB >= 3 && nH === 2) {
      const midB = Math.round((nB - 1) / 2);
      rB.add(midB);
      innerTies.push({ kind: 'crosstieB', bIndices: [midB, midB], hIndices: [0, nH - 1] });
    } else if (nH >= 3 && nB === 2) {
      const midH = Math.round((nH - 1) / 2);
      rH.add(midH);
      innerTies.push({ kind: 'crosstieH', bIndices: [0, nB - 1], hIndices: [midH, midH] });
    }
  } else if (legs === 6 || legs === 8) {
    const innerLoops = legs === 8 ? 3 : 2;
    let remaining = innerLoops;

    // Classic SP 34 / IS 13920 orthogonal + diamond cage for odd×odd >= 5×5 with 8L (e.g. 5×5 16-bar column)
    if (legs === 8 && nB >= 5 && nH >= 5 && nB % 2 === 1 && nH % 2 === 1) {
      const b1 = Math.max(1, Math.round((nB - 1) / 4));
      const b2 = Math.min(nB - 2, nB - 1 - b1);
      const h1 = Math.max(1, Math.round((nH - 1) / 4));
      const h2 = Math.min(nH - 2, nH - 1 - h1);
      const midB = (nB - 1) / 2;
      const midH = (nH - 1) / 2;
      if (b1 < midB && midB < b2 && h1 < midH && midH < h2) {
        rB.add(b1); rB.add(b2); rB.add(midB);
        rH.add(h1); rH.add(h2); rH.add(midH);
        innerTies.push(
          { kind: 'rect', bIndices: [b1, b2], hIndices: [0, nH - 1] },
          { kind: 'rect', bIndices: [0, nB - 1], hIndices: [h1, h2] },
          { kind: 'diamond', bIndices: [midB, midB], hIndices: [midH, midH] }
        );
        remaining = 0;
      }
    }

    while (remaining > 0) {
      const gapB = getMaxGap(rB, nB);
      const gapH = getMaxGap(rH, nH);
      const freeB = getUnrestrainedInGap(rB, gapB.start, gapB.end);
      const freeH = getUnrestrainedInGap(rH, gapH.start, gapH.end);
      const anyFreeB = getAllUnrestrained(rB, nB).length > 0;
      const anyFreeH = getAllUnrestrained(rH, nH).length > 0;
      if (!anyFreeB && !anyFreeH) break;

      const spanB = gapB.gapIdx * sB;
      const spanH = gapH.gapIdx * sH;

      // If both largest gaps each have exactly 1 free interior bar, a single diamond tie restrains both axes simultaneously
      if (freeB.length === 1 && freeH.length === 1) {
        const mb = freeB[0];
        const mh = freeH[0];
        rB.add(mb);
        rH.add(mh);
        innerTies.push({ kind: 'diamond', bIndices: [mb, mb], hIndices: [mh, mh] });
        remaining -= 1;
        continue;
      }

      const pickB = anyFreeB && (!anyFreeH || spanB >= spanH);
      if (pickB) {
        const targetGap = freeB.length > 0 ? gapB : (() => {
          const allB = Array.from(rB).sort((a, b) => a - b);
          for (let i = 1; i < allB.length; i++) {
            if (getUnrestrainedInGap(rB, allB[i - 1], allB[i]).length > 0) {
              return { start: allB[i - 1], end: allB[i], gapIdx: allB[i] - allB[i - 1] };
            }
          }
          return gapB;
        })();
        const avail = getUnrestrainedInGap(rB, targetGap.start, targetGap.end);
        if (avail.length >= 2) {
          const i1 = targetGap.start + Math.round((targetGap.end - targetGap.start) / 3);
          const i2 = targetGap.start + Math.round((2 * (targetGap.end - targetGap.start)) / 3);
          const pick1 = avail.reduce((best, v) => (Math.abs(v - i1) < Math.abs(best - i1) ? v : best), avail[0]);
          const remAvail = avail.filter((v) => v !== pick1);
          const pick2 = remAvail.reduce((best, v) => (Math.abs(v - i2) < Math.abs(best - i2) ? v : best), remAvail[0]);
          const bLo = Math.min(pick1, pick2);
          const bHi = Math.max(pick1, pick2);
          rB.add(bLo);
          rB.add(bHi);
          innerTies.push({ kind: 'rect', bIndices: [bLo, bHi], hIndices: [0, nH - 1] });
        } else if (avail.length === 1) {
          const idx = avail[0];
          rB.add(idx);
          innerTies.push({ kind: 'crosstieB', bIndices: [idx, idx], hIndices: [0, nH - 1] });
        }
      } else {
        const targetGap = freeH.length > 0 ? gapH : (() => {
          const allH = Array.from(rH).sort((a, b) => a - b);
          for (let i = 1; i < allH.length; i++) {
            if (getUnrestrainedInGap(rH, allH[i - 1], allH[i]).length > 0) {
              return { start: allH[i - 1], end: allH[i], gapIdx: allH[i] - allH[i - 1] };
            }
          }
          return gapH;
        })();
        const avail = getUnrestrainedInGap(rH, targetGap.start, targetGap.end);
        if (avail.length >= 2) {
          const i1 = targetGap.start + Math.round((targetGap.end - targetGap.start) / 3);
          const i2 = targetGap.start + Math.round((2 * (targetGap.end - targetGap.start)) / 3);
          const pick1 = avail.reduce((best, v) => (Math.abs(v - i1) < Math.abs(best - i1) ? v : best), avail[0]);
          const remAvail = avail.filter((v) => v !== pick1);
          const pick2 = remAvail.reduce((best, v) => (Math.abs(v - i2) < Math.abs(best - i2) ? v : best), remAvail[0]);
          const hLo = Math.min(pick1, pick2);
          const hHi = Math.max(pick1, pick2);
          rH.add(hLo);
          rH.add(hHi);
          innerTies.push({ kind: 'rect', bIndices: [0, nB - 1], hIndices: [hLo, hHi] });
        } else if (avail.length === 1) {
          const idx = avail[0];
          rH.add(idx);
          innerTies.push({ kind: 'crosstieH', bIndices: [0, nB - 1], hIndices: [idx, idx] });
        }
      }
      remaining -= 1;
    }
  }

  const restrainedB = Array.from(rB).sort((a, b) => a - b);
  const restrainedH = Array.from(rH).sort((a, b) => a - b);
  const unsupportedLegBMm = Math.round(getMaxGap(rB, nB).gapIdx * sB);
  const unsupportedLegHMm = Math.round(getMaxGap(rH, nH).gapIdx * sH);

  return {
    restrainedB,
    restrainedH,
    tieLegsB: restrainedB.length,
    tieLegsH: restrainedH.length,
    unsupportedLegBMm,
    unsupportedLegHMm,
    unsupportedLegMm: Math.max(unsupportedLegBMm, unsupportedLegHMm),
    innerTies,
  };
}

/**
 * Distributes longitudinal bars uniformly around the perimeter of a rectangular column
 * (returns bar counts along B and D faces including corner bars; always >= 2 each).
 */
export function computeColumnPerimeterGrid(
  barsCount: number,
  bMm: number,
  hMm: number
): { nB: number; nH: number } {
  const total = Math.max(4, Math.round(barsCount));
  let nB = 2;
  let nH = 2;
  while (2 * (nB + nH) - 4 < total) {
    const pitchB = bMm / (nB - 1);
    const pitchH = hMm / (nH - 1);
    if (pitchB >= pitchH) nB += 1;
    else nH += 1;
  }
  return { nB, nH };
}

function snapLegCount(n: number): 2 | 4 | 6 | 8 {
  if (n >= 7) return 8;
  if (n >= 5) return 6;
  if (n >= 3) return 4;
  return 2;
}

/**
 * Single-source-of-truth IS 456:2000 / IS 13920:2016 / SP 34:1987 stirrup & lateral-tie
 * leg-count resolver (2L / 4L / 6L / 8L or Circular Hoop).
 */
export function resolveStirrupConfigurationIS(params: {
  memberType: 'Beam' | 'Column';
  bMm: number;
  hMm: number;
  clearCoverMm: number;
  mainBarDiaMm: number;
  tieDiaMm: number;
  barsCount: number; // Columns: total perimeter bars; Beams: max(topBarsCount, botBarsCount)
  userMinLegs?: number;
  isCircular?: boolean;
  isDuctile?: boolean;
  hasSignificantTorsion?: boolean;
  steppedByShear?: boolean;
  previousGeoLegs?: number;
}): StirrupConfigInfo {
  const {
    memberType,
    bMm,
    hMm,
    clearCoverMm,
    mainBarDiaMm,
    tieDiaMm,
    barsCount,
    userMinLegs = 2,
    isCircular = false,
    isDuctile = false,
    hasSignificantTorsion = false,
    steppedByShear = false,
    previousGeoLegs,
  } = params;

  const bCore = Math.max(30, bMm - 2 * clearCoverMm - 2 * tieDiaMm - mainBarDiaMm);
  const hCore = Math.max(30, hMm - 2 * clearCoverMm - 2 * tieDiaMm - mainBarDiaMm);
  const snappedUser = snapLegCount(userMinLegs);

  if (memberType === 'Column' && isCircular) {
    return {
      legs: 2,
      config: 'circular',
      layoutDesc: 'Circular Hoop / Spiral (2 effective shear legs)',
      reason: 'IS 456 Cl. 26.5.3.2(c)(3): circular column longitudinal bars restrained by continuous circular hoop.',
      unsupportedLegMm: Math.round(bCore),
      unsupportedLegBMm: Math.round(bCore),
      unsupportedLegHMm: Math.round(bCore),
      tieLegsB: 2,
      tieLegsH: 2,
    };
  }

  if (memberType === 'Column') {
    const { nB, nH } = computeColumnPerimeterGrid(barsCount, bMm, hMm);
    const sB = bCore / Math.max(1, nB - 1);
    const sH = hCore / Math.max(1, nH - 1);
    const maxFaceBars = Math.max(nB, nH);
    const maxCore = Math.max(bCore, hCore);
    const maxDim = Math.max(bMm, hMm);
    const altBarNeedsTie = (nB >= 3 && sB > 75) || (nH >= 3 && sH > 75);

    let geoLegs: 2 | 4 | 6 | 8 = 2;
    let geoReason = `IS 456 Cl. 26.5.3.2(c): ${nB}×${nH} grid (${barsCount} bars), all corner bars restrained by outer closed tie.`;

    if (maxFaceBars <= 2) {
      geoLegs = 2;
    } else if ((nB === 3 && nH === 2) || (nH === 3 && nB === 2)) {
      if (!altBarNeedsTie && !(isDuctile && maxCore > 300)) {
        geoLegs = 2;
        geoReason = `IS 456 Cl. 26.5.3.2(c): ${nB}×${nH} grid, bar pitch ${Math.round(Math.max(sB, sH))}mm ≤ 75mm (outer tie satisfies restraint).`;
      } else {
        geoLegs = 4;
        geoReason = isDuctile && maxCore > 300
          ? `IS 13920 Cl. 7.6.1 / SP 34: ${nB}×${nH} grid (${barsCount} bars), core ${Math.round(maxCore)}mm > 300mm — intermediate cross-tie required.`
          : `IS 456 Cl. 26.5.3.2(b) / SP 34: ${nB}×${nH} grid (${barsCount} bars), bar pitch ${Math.round(Math.max(sB, sH))}mm > 75mm — intermediate bar must be tied.`;
      }
    } else if (maxFaceBars === 3) {
      geoLegs = altBarNeedsTie || (isDuctile && maxCore > 300) ? 4 : 2;
      geoReason = geoLegs === 4
        ? `IS 456 Cl. 26.5.3.2(b)/(c) / SP 34: ${nB}×${nH} grid (${barsCount} bars) — outer closed tie + inner diamond tie restrains alternate bars.`
        : `IS 456 Cl. 26.5.3.2(b): ${nB}×${nH} grid (${barsCount} bars), bar pitch ≤ 75mm (outer tie satisfies restraint).`;
    } else if (maxFaceBars === 4) {
      if (barsCount >= 12 || maxDim >= 550 || (isDuctile && maxCore > 300)) {
        geoLegs = 6;
        geoReason = `IS 13920 Cl. 7.6.1 / SP 34: ${nB}×${nH} grid (${barsCount} bars, max dim ${Math.round(maxDim)}mm) — orthogonal inner ties keep legs restrained on both B and H.`;
      } else {
        geoLegs = 4;
        geoReason = `IS 456 Cl. 26.5.3.2(c) / SP 34: ${nB}×${nH} grid (${barsCount} bars) — outer closed tie + inner diamond tie.`;
      }
    } else {
      if (barsCount >= 16 || maxDim >= 750 || (isDuctile && maxCore > 600)) {
        geoLegs = 8;
        geoReason = `IS 13920 Cl. 7.6.1 / SP 34: ${nB}×${nH} grid (${barsCount} bars, max dim ${Math.round(maxDim)}mm) — outer + 3 orthogonal/diamond inner closed ties.`;
      } else {
        geoLegs = 6;
        geoReason = `IS 456 Cl. 26.5.3.2(c) / SP 34: ${nB}×${nH} grid (${barsCount} bars, max dim ${Math.round(maxDim)}mm) — outer + 2 orthogonal inner closed ties.`;
      }
    }

    const legs = snapLegCount(Math.max(geoLegs, snappedUser));
    const ortho = computeColumnTieLayout(legs, nB, nH, bCore, hCore);
    const { unsupportedLegMm, unsupportedLegBMm, unsupportedLegHMm, tieLegsB, tieLegsH } = ortho;

    const layoutDesc =
      legs === 2 ? '2-Legged Closed Outer Tie'
      : legs === 4
        ? (nB >= 3 && nH >= 3 ? '4-Legged (Outer Closed Tie + Inner Diamond Tie)' : '4-Legged (Outer Closed Tie + Intermediate Cross-Tie)')
      : legs === 6 ? '6-Legged (Outer + 2 Overlapping Inner Closed Ties)'
      : '8-Legged (Outer + 3 Overlapping Inner Closed Ties)';

    let reason = geoReason;
    if (steppedByShear && previousGeoLegs !== undefined && legs > previousGeoLegs) {
      reason = `IS 456 Cl. 40.2.2 column shear stepped ${previousGeoLegs}L→${legs}L (spacing/capacity control).`;
    } else if (snappedUser > geoLegs) {
      reason = `User override (${snappedUser}L ≥ geometric ${geoLegs}L) — ${geoReason}`;
    }
    if (isDuctile && unsupportedLegMm > 300) {
      const prefix = maxFaceBars <= 2 ? '4 corner bars (no intermediate bars); note ' : '';
      reason = `${prefix}IS 13920 Cl. 7.6.1 hoop leg h=${unsupportedLegMm}mm (B:${unsupportedLegBMm}mm, H:${unsupportedLegHMm}mm) > 300mm — add intermediate bars & cross-ties. ${prefix ? '' : reason}`.trim();
    }

    return {
      legs,
      config: `${legs}L` as '2L' | '4L' | '6L' | '8L',
      layoutDesc,
      reason,
      unsupportedLegMm,
      unsupportedLegBMm,
      unsupportedLegHMm,
      tieLegsB,
      tieLegsH,
      perimeterBarsB: nB,
      perimeterBarsH: nH,
    };
  }

  // Beam stirrup leg selection (IS 456 Cl. 40, Cl. 41.4.3, IS 13920 Cl. 6.3, SP 34 Sec. 6.5)
  const minClear = Math.max(mainBarDiaMm, 25);
  const availW = Math.max(0, bMm - 2 * clearCoverMm - 2 * tieDiaMm);
  const maxPerLayer = Math.max(2, Math.floor((availW + minClear) / (mainBarDiaMm + minClear)));
  const barsAcross = Math.min(Math.max(2, Math.round(barsCount)), maxPerLayer);

  let geoLegs: 2 | 4 | 6 | 8 = 2;
  let geoReason = `SP 34 / IS 456 Cl. 40: standard width b=${Math.round(bMm)}mm (${barsAcross} bars/layer) — 2-legged closed stirrup.`;

  if ((bMm >= 750 && barsAcross >= 8) || (bMm >= 800 && barsAcross >= 6)) {
    geoLegs = 8;
    geoReason = `SP 34 / IS 456 Cl. 40: very wide beam/transfer girder b=${Math.round(bMm)}mm (${barsAcross} bars/layer) — 8L reduces transverse leg pitch.`;
  } else if ((bMm >= 550 && barsAcross >= 6) || (bMm >= 600 && barsAcross >= 5)) {
    geoLegs = 6;
    geoReason = `SP 34 / IS 456 Cl. 40: wide beam b=${Math.round(bMm)}mm (${barsAcross} bars/layer) — 6L restrains intermediate bars.`;
  } else if ((bMm >= 350 && barsAcross >= 4) || bMm >= 400) {
    geoLegs = 4;
    geoReason = `SP 34 / IS 456 Cl. 40: wide beam b=${Math.round(bMm)}mm (${barsAcross} bars/layer) — 4L keeps intermediate bars & leg spacing controlled.`;
  }

  const legs = snapLegCount(Math.max(geoLegs, snappedUser));
  const unsupportedLegMm = Math.round(bCore / Math.max(1, legs - 1));
  const layoutDesc =
    legs === 2 ? '2-Legged Closed Stirrup'
    : legs === 4 ? '4-Legged (Outer + 1 Inner Closed Stirrup)'
    : legs === 6 ? '6-Legged (Outer + 2 Overlapping Inner Closed Stirrups)'
    : '8-Legged (Outer + 3 Overlapping Inner Closed Stirrups)';

  let reason = geoReason;
  if (steppedByShear && previousGeoLegs !== undefined && legs > previousGeoLegs) {
    reason = hasSignificantTorsion
      ? `IS 456 Cl. 40 / Cl. 41.3 torsion+shear stepped ${previousGeoLegs}L→${legs}L to maintain sv ≥ 75mm.`
      : `IS 456 Cl. 40 shear stepped ${previousGeoLegs}L→${legs}L to maintain sv ≥ 75mm.`;
  } else if (snappedUser > geoLegs) {
    reason = `User override (${snappedUser}L ≥ geometric ${geoLegs}L) — ${geoReason}`;
  }

  return {
    legs,
    config: `${legs}L` as '2L' | '4L' | '6L' | '8L',
    layoutDesc,
    reason,
    unsupportedLegMm,
  };
}

/**
 * Exact IS 2502:1963 / SP 34:1987 total centerline cut length (m) for 1 transverse stirrup/tie set
 * comprising 2L (outer ring), 4L (outer + diamond for column OR outer + inner closed stirrup for beam),
 * 6L (outer + 2 overlapping inner closed ties), 8L (outer + 3 overlapping inner closed ties), or circular hoop.
 */
export function computeMultiLegStirrupCutLengthM(params: {
  memberType: 'Beam' | 'Column';
  isCircular?: boolean;
  bCoreM: number;
  hCoreM: number;
  tieDiaM: number;
  legs: number;
  isDuctile?: boolean;
  lapLengthM?: number;
}): { cutLengthM: number; formula: string } {
  const { memberType, isCircular = false, bCoreM, hCoreM, tieDiaM, legs, isDuctile = false, lapLengthM } = params;
  const a = Math.max(0.05, bCoreM);
  const b = Math.max(0.05, hCoreM);
  // IS 13920:2016 Cl. 6.3.5 / 7.6.1 (Amd. 1): 135° hook extension = max(8d, 75mm) for ductile (max(6d, 65mm) non-ductile);
  // IS 2502:1963 / SP 34:1987 centerline bend deductions: 3×90°(2d) + 2×135°(3d) = 12d.
  const hookM = isDuctile ? Math.max(8 * tieDiaM, 0.075) : Math.max(6 * tieDiaM, 0.065);
  const bendDedM = 12 * tieDiaM;
  const ringLen = (perim: number) => perim + Math.max(0, 2 * hookM - bendDedM);

  if (memberType === 'Column' && isCircular) {
    // IS 13920 Cl. 7.6.1(e) / SP 34: lapped circular hoop requires Ld lap (≈48d for M25/Fe500, min 300mm) rather than 10d
    const circLapM = lapLengthM ?? Math.max(0.300, 48 * tieDiaM);
    return {
      cutLengthM: Math.PI * a + circLapM,
      formula: 'L = π*d_cl + Ld_lap (≈48d, ≥300mm, IS 13920 Cl. 7.6.1 / SP 34 circular hoop)',
    };
  }

  const outerLen = ringLen(2 * (a + b));
  const snapped = snapLegCount(legs);
  const hookDesc = isDuctile ? '8d(135°,≥75mm)' : '6d(135°,≥65mm)';

  if (snapped === 2) {
    return {
      cutLengthM: outerLen,
      formula: `L = 2*(a_cl+b_cl) + 2*${hookDesc} - 12d (2L outer, IS 2502 / IS 13920 Amd.1)`,
    };
  }
  if (snapped === 4) {
    if (memberType === 'Column') {
      const diamondPerim = 4 * Math.hypot(a / 2, b / 2);
      return {
        cutLengthM: outerLen + ringLen(diamondPerim),
        formula: `L = Outer[2*(a+b)] + Diamond[4*√((a/2)²+(b/2)²)] + 4*${hookDesc} - 24d (4L col, IS 13920 Amd.1)`,
      };
    }
    const innerLen = ringLen(2 * (0.33 * a + b));
    return {
      cutLengthM: outerLen + innerLen,
      formula: `L = Outer[2*(a+b)] + Inner[2*(0.33a+b)] + 4*${hookDesc} - 24d (4L beam, IS 13920 Amd.1)`,
    };
  }
  if (snapped === 6) {
    const innerLen = ringLen(2 * (0.40 * a + b));
    return {
      cutLengthM: outerLen + 2 * innerLen,
      formula: `L = Outer[2*(a+b)] + 2×Inner[2*(0.40a+b)] + 6*${hookDesc} - 36d (6L, IS 13920 Amd.1)`,
    };
  }
  const innerLen = ringLen(2 * (0.30 * a + b));
  return {
    cutLengthM: outerLen + 3 * innerLen,
    formula: `L = Outer[2*(a+b)] + 3×Inner[2*(0.30a+b)] + 8*${hookDesc} - 48d (8L, IS 13920 Amd.1)`,
  };
}

export interface SectionProps3D {
  A: number;   // Area (m²)
  Iz: number;  // Major moment of inertia about local z' axis (bending in x'-y' plane) (m⁴)
  Iy: number;  // Minor moment of inertia about local y' axis (bending in x'-z' plane) (m⁴)
  J: number;   // Torsional constant (m⁴)
  Iw: number;  // Warping constant (m⁶)
  Sz: number;  // Elastic section modulus about z' (m³)
  Sy: number;  // Elastic section modulus about y' (m³)
  Zpz: number; // Plastic section modulus about z' (m³)
  Zpy: number; // Plastic section modulus about y' (m³)
  rz: number;  // Radius of gyration about z' (m)
  ry: number;  // Radius of gyration about y' (m)
  rMin: number; // Minimum principal radius of gyration (equals min(rz, ry) except Angles) (m)
  Avy: number; // Shear area for local Y shear (parallel to web / depth) (m²)
  Avz: number; // Shear area for local Z shear (parallel to flange / width) (m²)
  perimeter: number; // Outer surface perimeter (m) for painting/fireproofing/formwork
  b: number;   // Width (m)
  h: number;   // Depth / height / diameter (m)
  tw: number;  // Web thickness or wall thickness (m)
  tf: number;  // Flange thickness or wall thickness (m)
  r1: number;  // Root fillet radius (m)
}

/**
 * Exact 3D geometric, warping, shear, and plastic properties for ALL structural shapes:
 * Rectangular, Circular, I-Shape, Channel, Angle, HollowRect (SHS/RHS), HollowCirc (CHS), and Slab.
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
    const Av = 0.9 * A;
    return {
      A, Iz: I, Iy: I, J, Iw: 0, Sz: S, Sy: S, Zpz: Zp, Zpy: Zp, rz: r, ry: r, rMin: r,
      Avy: Av, Avz: Av, perimeter: Math.PI * d, b: d, h: d, tw: d, tf: d, r1: 0,
    };
  }

  if (section.shape === 'HollowCirc') {
    const d = Math.max(0.015, h);
    const t = Math.min(d * 0.45, Math.max(0.0015, section.wallThickness || section.webThickness || 0.004));
    const di = Math.max(0.001, d - 2 * t);
    const A = (Math.PI * (d * d - di * di)) / 4;
    const I = (Math.PI * (Math.pow(d, 4) - Math.pow(di, 4))) / 64;
    const J = 2 * I;
    const S = (2 * I) / d;
    const Zp = (Math.pow(d, 3) - Math.pow(di, 3)) / 6;
    const r = Math.sqrt(I / A);
    // IS 800:2007 Cl. 8.4.1(f): Av = 2A / pi
    const Av = (2 * A) / Math.PI;
    return {
      A, Iz: I, Iy: I, J, Iw: 0, Sz: S, Sy: S, Zpz: Zp, Zpy: Zp, rz: r, ry: r, rMin: r,
      Avy: Av, Avz: Av, perimeter: Math.PI * d, b: d, h: d, tw: t, tf: t, r1: 0,
    };
  }

  if (section.shape === 'HollowRect') {
    const t = Math.min(Math.min(b, h) * 0.45, Math.max(0.0015, section.wallThickness || section.webThickness || 0.004));
    const bi = Math.max(0.001, b - 2 * t);
    const hi = Math.max(0.001, h - 2 * t);
    const A = b * h - bi * hi;
    const Iz = (b * Math.pow(h, 3) - bi * Math.pow(hi, 3)) / 12;
    const Iy = (h * Math.pow(b, 3) - hi * Math.pow(bi, 3)) / 12;
    // Closed thin-walled Bredt-Batho torsional constant
    const J = (2 * t * Math.pow(b - t, 2) * Math.pow(h - t, 2)) / Math.max(1e-6, b + h - 2 * t);
    const Sz = (2 * Iz) / h;
    const Sy = (2 * Iy) / b;
    const Zpz = (b * h * h - bi * hi * hi) / 4;
    const Zpy = (h * b * b - hi * bi * bi) / 4;
    const rz = Math.sqrt(Iz / A);
    const ry = Math.sqrt(Iy / A);
    // IS 800:2007 Cl. 8.4.1(e)
    const Avy = (A * h) / (b + h);
    const Avz = (A * b) / (b + h);
    return {
      A, Iz, Iy, J, Iw: 0, Sz, Sy, Zpz, Zpy, rz, ry, rMin: Math.min(rz, ry),
      Avy, Avz, perimeter: 2 * (b + h), b, h, tw: t, tf: t, r1: t,
    };
  }

  if (section.shape === 'I-Shape') {
    const tf = Math.min(h * 0.45, Math.max(0.003, section.flangeThickness || 0.012));
    const tw = Math.min(b * 0.9, Math.max(0.003, section.webThickness || 0.0075));
    const hw = Math.max(0.002, h - 2 * tf);
    const r1 = section.rootRadius !== undefined ? Math.min(hw * 0.3, Math.max(0, section.rootRadius)) : 0;

    const A = 2 * b * tf + hw * tw;
    const Iz = (b * Math.pow(h, 3) - (b - tw) * Math.pow(hw, 3)) / 12;
    const Iy = (2 * tf * Math.pow(b, 3) + hw * Math.pow(tw, 3)) / 12;
    const J = (2 * b * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;
    const Iw = (Iy * Math.pow(h - tf, 2)) / 4;

    const Sz = Iz / (h / 2);
    const Sy = Iy / (b / 2);
    const Zpz = b * tf * (h - tf) + (tw * hw * hw) / 4;
    const Zpy = 0.5 * tf * b * b + 0.25 * hw * tw * tw;
    const rz = Math.sqrt(Iz / A);
    const ry = Math.sqrt(Iy / A);
    // IS 800 Cl. 8.4.1(a): Rolled I-sections parallel to web: Av = h * tw; Welded: hw * tw
    const Avy = section.isWelded ? hw * tw : h * tw;
    const Avz = 2 * b * tf;
    const perimeter = 4 * b + 2 * h - 2 * tw;

    return {
      A, Iz, Iy, J, Iw, Sz, Sy, Zpz, Zpy, rz, ry, rMin: ry,
      Avy, Avz, perimeter, b, h, tw, tf, r1,
    };
  }

  if (section.shape === 'Channel') {
    const tf = Math.min(h * 0.45, Math.max(0.003, section.flangeThickness || 0.010));
    const tw = Math.min(b * 0.85, Math.max(0.003, section.webThickness || 0.006));
    const hw = Math.max(0.002, h - 2 * tf);
    const r1 = section.rootRadius !== undefined ? Math.min(hw * 0.3, Math.max(0, section.rootRadius)) : 0;

    const A = 2 * b * tf + hw * tw;
    const Iz = (b * Math.pow(h, 3) - (b - tw) * Math.pow(hw, 3)) / 12;

    // Minor-axis centroid measured from outer face of web
    const zc = (2 * b * tf * (b / 2) + hw * tw * (tw / 2)) / A;
    const Iy =
      2 * ((tf * Math.pow(b, 3)) / 12 + b * tf * Math.pow(b / 2 - zc, 2)) +
      (hw * Math.pow(tw, 3)) / 12 +
      hw * tw * Math.pow(zc - tw / 2, 2);

    const J = (2 * b * Math.pow(tf, 3) + hw * Math.pow(tw, 3)) / 3;
    const Iw = ((Math.pow(h - tf, 2) * Math.pow(b, 3) * tf) / 12) * ((3 * b * tf + 2 * hw * tw) / (6 * b * tf + hw * tw));

    const Sz = Iz / (h / 2);
    const Sy = Iy / Math.max(zc, b - zc);
    const Zpz = b * tf * (h - tf) + (tw * hw * hw) / 4;

    // Exact equal-area plastic modulus about minor axis y-y
    const aw = h * tw;
    let Zpy = Sy * 1.3;
    if (aw >= A / 2) {
      const xp = A / (2 * h);
      const mLeft = (h * xp * xp) / 2;
      const webRight = h * (tw - xp);
      const flangeOut = 2 * tf * (b - tw);
      const mRight = webRight * ((tw - xp) / 2) + flangeOut * ((tw + b) / 2 - xp);
      Zpy = mLeft + mRight;
    } else {
      const xp = tw + (A / 2 - aw) / (2 * tf);
      const mLeft = aw * (xp - tw / 2) + 2 * tf * Math.pow(xp - tw, 2) / 2;
      const mRight = 2 * tf * Math.pow(b - xp, 2) / 2;
      Zpy = mLeft + mRight;
    }

    const rz = Math.sqrt(Iz / A);
    const ry = Math.sqrt(Iy / A);
    const Avy = section.isWelded ? hw * tw : h * tw;
    const Avz = 2 * b * tf;
    const perimeter = 4 * b + 2 * h - 2 * tw;

    return {
      A, Iz, Iy, J, Iw, Sz, Sy, Zpz, Zpy, rz, ry, rMin: Math.min(rz, ry),
      Avy, Avz, perimeter, b, h, tw, tf, r1,
    };
  }

  if (section.shape === 'Angle') {
    const t = Math.min(Math.min(b, h) * 0.45, Math.max(0.002, section.wallThickness || section.flangeThickness || 0.008));
    const bOut = Math.max(t * 1.1, b - t);
    const A = h * t + bOut * t;

    const cx = (h * t * (t / 2) + bOut * t * (t + bOut / 2)) / A;
    const cy = (h * t * (h / 2) + bOut * t * (t / 2)) / A;

    const Iz =
      (t * Math.pow(h, 3)) / 12 +
      h * t * Math.pow(h / 2 - cy, 2) +
      (bOut * Math.pow(t, 3)) / 12 +
      bOut * t * Math.pow(cy - t / 2, 2);
    const Iy =
      (h * Math.pow(t, 3)) / 12 +
      h * t * Math.pow(cx - t / 2, 2) +
      (t * Math.pow(bOut, 3)) / 12 +
      bOut * t * Math.pow(t + bOut / 2 - cx, 2);
    const Ixy =
      h * t * (t / 2 - cx) * (h / 2 - cy) +
      bOut * t * (t + bOut / 2 - cx) * (t / 2 - cy);

    const Iv = Math.max(1e-12, 0.5 * (Iz + Iy) - Math.sqrt(Math.pow(0.5 * (Iz - Iy), 2) + Ixy * Ixy));
    const J = (A * t * t) / 3;

    const Sz = Iz / Math.max(cy, h - cy);
    const Sy = Iy / Math.max(cx, b - cx);
    const Zpz = Sz * 1.45;
    const Zpy = Sy * 1.45;
    const rz = Math.sqrt(Iz / A);
    const ry = Math.sqrt(Iy / A);
    const rMin = Math.sqrt(Iv / A);

    return {
      A, Iz, Iy, J, Iw: 0, Sz, Sy, Zpz, Zpy, rz, ry, rMin,
      Avy: h * t, Avz: b * t, perimeter: 2 * (b + h), b, h, tw: t, tf: t, r1: 0,
    };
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

  return {
    A, Iz, Iy, J, Iw: 0, Sz, Sy, Zpz, Zpy, rz, ry, rMin: Math.min(rz, ry),
    Avy: (5 / 6) * A, Avz: (5 / 6) * A, perimeter: 2 * (b + h), b, h, tw: b, tf: h, r1: 0,
  };
}

// ---------------------------------------------------------------------------
// IS 800:2007 & IS 800:1984 STEEL DESIGN ENGINE
// ---------------------------------------------------------------------------

function getSteelBucklingCurveAlpha(curve: 'a' | 'b' | 'c' | 'd'): number {
  switch (curve) {
    case 'a': return 0.21;
    case 'b': return 0.34;
    case 'c': return 0.49;
    case 'd': return 0.76;
  }
}

function computeIS800Chi(lambdaBar: number, alpha: number): number {
  if (lambdaBar <= 0.2) return 1.0;
  const phi = 0.5 * (1 + alpha * (lambdaBar - 0.2) + lambdaBar * lambdaBar);
  const disc = Math.max(0, phi * phi - lambdaBar * lambdaBar);
  return Math.min(1.0, 1.0 / (phi + Math.sqrt(disc)));
}

function getDefaultSteelFu(Fy: number): number {
  if (Fy <= 245) return 410;
  if (Fy <= 255) return 410;
  if (Fy <= 315) return 450;
  if (Fy <= 360) return 490;
  if (Fy <= 420) return 540;
  return Math.round(Fy * 1.25);
}

/**
 * IS 800:2007 Table 10 Buckling Class assignment for major (z-z) and minor (y-y) axes.
 */
function getBucklingClassesIS800(section: Section, props: SectionProps3D): { classZ: 'a' | 'b' | 'c' | 'd'; classY: 'a' | 'b' | 'c' | 'd' } {
  if (section.shape === 'HollowRect' || section.shape === 'HollowCirc') {
    const cls = section.isColdFormed ? 'b' : 'a';
    return { classZ: cls, classY: cls };
  }
  if (section.shape === 'Channel' || section.shape === 'Angle' || section.shape === 'Rectangular' || section.shape === 'Circular') {
    return { classZ: 'c', classY: 'c' };
  }
  // I-Shape (IS 800 Table 10)
  const hOverB = props.h / Math.max(1e-4, props.b);
  const tfMm = props.tf * 1000;
  if (section.isWelded) {
    return tfMm <= 40 ? { classZ: 'b', classY: 'c' } : { classZ: 'c', classY: 'd' };
  }
  if (hOverB > 1.2) {
    return tfMm <= 40 ? { classZ: 'a', classY: 'b' } : { classZ: 'b', classY: 'c' };
  }
  return tfMm <= 100 ? { classZ: 'b', classY: 'c' } : { classZ: 'd', classY: 'd' };
}

/**
 * IS 800:2007 Table 2 Cross-Section Classification (Class 1 Plastic, Class 2 Compact, Class 3 Semi-Compact, Class 4 Slender).
 */
function classifySteelSectionIS800(
  section: Section,
  props: SectionProps3D,
  Fy: number,
  Pcomp_kN: number,
  Mz_kNm: number,
  gammaM0: number,
  My_kNm: number = 0
): {
  overallClassNum: 1 | 2 | 3 | 4;
  overallLabel: 'Class 1 (Plastic)' | 'Class 2 (Compact)' | 'Class 3 (Semi-Compact)' | 'Class 4 (Slender)';
  flangeClass: string;
  webClass: string;
  betaBz: number;
  betaBy: number;
  slenderEffFactor: number;
} {
  const eps = Math.sqrt(250 / Math.max(150, Fy));
  const fyd = (Fy * 1000) / gammaM0; // kN/m²

  const classLabel = (n: 1 | 2 | 3 | 4): 'Class 1 (Plastic)' | 'Class 2 (Compact)' | 'Class 3 (Semi-Compact)' | 'Class 4 (Slender)' => {
    if (n === 1) return 'Class 1 (Plastic)';
    if (n === 2) return 'Class 2 (Compact)';
    if (n === 3) return 'Class 3 (Semi-Compact)';
    return 'Class 4 (Slender)';
  };

  let flangeNum: 1 | 2 | 3 | 4 = 1;
  let webNum: 1 | 2 | 3 | 4 = 1;
  let slenderEffFactor = 1.0;

  if (section.shape === 'Circular' || section.shape === 'Rectangular') {
    flangeNum = 1;
    webNum = 1;
  } else if (section.shape === 'HollowCirc') {
    const dt = props.h / Math.max(1e-4, props.tw);
    const eps2 = eps * eps;
    const isAxialCompDom = Pcomp_kN > 1e-3 && Math.max(Mz_kNm, My_kNm) < 0.05 * Pcomp_kN * props.h;
    if (isAxialCompDom) {
      flangeNum = dt <= 88 * eps2 ? 3 : 4;
      webNum = flangeNum;
    } else {
      if (dt <= 42 * eps2) flangeNum = 1;
      else if (dt <= 52 * eps2) flangeNum = 2;
      else if (dt <= 146 * eps2) flangeNum = 3;
      else flangeNum = 4;
      webNum = flangeNum;
    }
    if (flangeNum === 4) {
      slenderEffFactor = Math.max(0.5, Math.min(1.0, (88 * eps2) / dt));
    }
  } else if (section.shape === 'HollowRect') {
    const bFlat = Math.max(props.tw, props.b - 3 * props.tw) / Math.max(1e-4, props.tw);
    const dFlat = Math.max(props.tw, props.h - 3 * props.tw) / Math.max(1e-4, props.tw);
    const maxRatio = Math.max(bFlat, dFlat);
    const isPureComp = Pcomp_kN > 1e-3 && Math.max(Mz_kNm, My_kNm) < 0.05 * Pcomp_kN * props.h;
    if (isPureComp) {
      flangeNum = bFlat <= 42 * eps ? 3 : 4;
      webNum = dFlat <= 42 * eps ? 3 : 4;
    } else if (Pcomp_kN > 1e-3) {
      // IS 800 Table 2 axial+bending web limit conservatively bounded by uniform-compression limit when P > 0
      flangeNum = bFlat <= 29.3 * eps ? 1 : bFlat <= 33.5 * eps ? 2 : bFlat <= 42 * eps ? 3 : 4;
      webNum = dFlat <= 42 * eps ? 3 : 4;
    } else {
      flangeNum = bFlat <= 29.3 * eps ? 1 : bFlat <= 33.5 * eps ? 2 : bFlat <= 42 * eps ? 3 : 4;
      webNum = dFlat <= 84 * eps ? 1 : dFlat <= 105 * eps ? 2 : dFlat <= 126 * eps ? 3 : 4;
    }
    if (Math.max(flangeNum, webNum) === 4) {
      slenderEffFactor = Math.max(0.5, Math.min(1.0, (42 * eps) / maxRatio));
    }
  } else if (section.shape === 'Angle') {
    const bt = props.b / Math.max(1e-4, props.tw);
    const dt = props.h / Math.max(1e-4, props.tw);
    const bdt = (props.b + props.h) / (2 * Math.max(1e-4, props.tw));
    if (Pcomp_kN > 1e-3) {
      flangeNum = bt <= 15.7 * eps && dt <= 15.7 * eps && bdt <= 12.5 * eps ? 3 : 4;
      webNum = flangeNum;
      if (flangeNum === 4) {
        slenderEffFactor = Math.max(0.5, Math.min(1.0, (15.7 * eps) / Math.max(bt, dt), (12.5 * eps) / bdt));
      }
    } else {
      const m = Math.max(bt, dt);
      flangeNum = m <= 9.4 * eps ? 1 : m <= 10.5 * eps ? 2 : m <= 15.7 * eps ? 3 : 4;
      webNum = flangeNum;
      if (flangeNum === 4) {
        slenderEffFactor = Math.max(0.5, Math.min(1.0, (15.7 * eps) / m));
      }
    }
  } else {
    // I-Shape or Channel
    const outstand =
      section.shape === 'Channel'
        ? Math.max(props.tf * 0.5, props.b - props.tw - props.r1)
        : Math.max(props.tf * 0.5, (props.b - props.tw - 2 * props.r1) / 2);
    const btFlange = outstand / Math.max(1e-4, props.tf);
    const lim1 = section.isWelded ? 8.4 * eps : 9.4 * eps;
    const lim2 = section.isWelded ? 9.4 * eps : 10.5 * eps;
    const lim3 = section.isWelded ? 13.6 * eps : 15.7 * eps;

    if (btFlange <= lim1) flangeNum = 1;
    else if (btFlange <= lim2) flangeNum = 2;
    else if (btFlange <= lim3) flangeNum = 3;
    else flangeNum = 4;

    const dClear = Math.max(props.tw, props.h - 2 * (props.tf + props.r1));
    const dtWeb = dClear / Math.max(1e-4, props.tw);
    const r1StressRatio = Math.min(1.0, Math.max(0, Pcomp_kN / Math.max(1e-6, dClear * props.tw * fyd)));

    if (Pcomp_kN > 1e-3 && Math.max(Mz_kNm, My_kNm) < 0.05 * Pcomp_kN * props.h) {
      // Predominantly axial compression
      webNum = dtWeb <= 42 * eps ? 3 : 4;
    } else if (r1StressRatio > 1e-3) {
      // Combined axial compression + bending (IS 800 Table 2)
      const wLim1 = Math.max(42 * eps, (84 * eps) / (1 + r1StressRatio));
      const wLim2 = Math.max(42 * eps, (105 * eps) / (1 + 1.5 * r1StressRatio));
      const wLim3 = Math.max(42 * eps, (126 * eps) / (1 + 2.0 * r1StressRatio));
      if (dtWeb <= wLim1) webNum = 1;
      else if (dtWeb <= wLim2) webNum = 2;
      else if (dtWeb <= wLim3) webNum = 3;
      else webNum = 4;
    } else {
      // Neutral axis at mid-depth (bending only)
      if (dtWeb <= 84 * eps) webNum = 1;
      else if (dtWeb <= 105 * eps) webNum = 2;
      else if (dtWeb <= 126 * eps) webNum = 3;
      else webNum = 4;
    }

    if (flangeNum === 4 || webNum === 4) {
      const fRed = flangeNum === 4 ? (lim3 / btFlange) : 1.0;
      const wRed = webNum === 4 ? ((Pcomp_kN > 1e-3 ? 42 * eps : 126 * eps) / dtWeb) : 1.0;
      slenderEffFactor = Math.max(0.5, Math.min(1.0, fRed, wRed));
    }
  }

  const overallClassNum = Math.max(flangeNum, webNum) as 1 | 2 | 3 | 4;
  const betaBz = overallClassNum <= 2 ? 1.0 : overallClassNum === 3 ? props.Sz / props.Zpz : (props.Sz / props.Zpz) * slenderEffFactor;
  const betaBy = overallClassNum <= 2 ? 1.0 : overallClassNum === 3 ? props.Sy / props.Zpy : (props.Sy / props.Zpy) * slenderEffFactor;

  return {
    overallClassNum,
    overallLabel: classLabel(overallClassNum),
    flangeClass: `Class ${flangeNum}`,
    webClass: `Class ${webNum}`,
    betaBz,
    betaBy,
    slenderEffFactor,
  };
}

/**
 * Compute Cb (moment gradient factor C1) and Table 18 Cm factors from member station moments.
 */
function computeMomentGradientFactors(stations: FrameStationResult[], hasSpanLoad: boolean, isSway: boolean): {
  cb: number;
  cmz: number;
  cmy: number;
  cmLT: number;
} {
  if (stations.length < 2) {
    return { cb: 1.0, cmz: isSway ? 0.90 : 0.85, cmy: isSway ? 0.90 : 0.85, cmLT: 0.90 };
  }
  const n = stations.length;
  const mMax = stations.reduce((m, s) => Math.max(m, Math.abs(s.moment)), 0);
  const mA = Math.abs(stations[Math.floor((n - 1) * 0.25)].moment);
  const mB = Math.abs(stations[Math.floor((n - 1) * 0.50)].moment);
  const mC = Math.abs(stations[Math.floor((n - 1) * 0.75)].moment);

  let cb = 1.0;
  if (mMax > 1e-6) {
    const denom = 2.5 * mMax + 3 * mA + 4 * mB + 3 * mC;
    cb = denom > 1e-9 ? Math.max(1.0, Math.min(2.5, (12.5 * mMax) / denom)) : 1.0;
  }

  const computeCmAxis = (vals: number[]): number => {
    if (isSway) return 0.90;
    if (hasSpanLoad) return 0.95;
    const mStart = vals[0];
    const mEnd = vals[vals.length - 1];
    const peak = Math.max(Math.abs(mStart), Math.abs(mEnd));
    if (peak < 1e-6) return 0.60;
    const psi = Math.abs(mStart) >= Math.abs(mEnd) ? mEnd / mStart : mStart / mEnd;
    return Math.max(0.40, Math.min(1.0, 0.6 + 0.4 * Math.max(-1, Math.min(1, psi))));
  };

  const cmz = computeCmAxis(stations.map((s) => s.moment));
  const cmy = computeCmAxis(stations.map((s) => s.momentY || 0));
  const cmLT = isSway || hasSpanLoad ? 0.90 : cmz;

  return { cb, cmz, cmy, cmLT };
}

/**
 * Elastic Critical LTB Moment M_cr (kNm) for open sections (IS 800:2007 Cl. 8.2.2.1).
 */
function computeElasticCriticalLTBMomentKNm(
  props: SectionProps3D,
  E_kNm2: number,
  G_kNm2: number,
  L_LT: number,
  cb: number
): number {
  if (L_LT <= 1e-6) return 1e9;
  const pi2 = Math.PI * Math.PI;
  const term1 = (pi2 * E_kNm2 * props.Iy) / (L_LT * L_LT);
  const term2 = props.Iw / Math.max(1e-12, props.Iy) + (L_LT * L_LT * G_kNm2 * props.J) / (pi2 * E_kNm2 * Math.max(1e-12, props.Iy));
  const mcr = cb * term1 * Math.sqrt(Math.max(0, term2));
  return Math.max(1e-3, mcr);
}

/**
 * Full IS 800:2007 (LSD) / IS 800:1984 (WSD) Steel Design Verification.
 */
function designSteelMember(
  frame: Frame,
  section: Section,
  material: Material,
  props: SectionProps3D,
  L: number,
  stations: FrameStationResult[],
  steelCode: SteelCode,
  safetyFactors?: DesignSafetyFactors,
  options?: {
    hasSupportingSlab?: boolean;
    slsMaxDeflectionMm?: number;
    governingComboId?: string;
    governingComboName?: string;
    computedKz?: number;
    computedKy?: number;
    computedIsSway?: boolean;
    clearLengthM?: number;
    clearLengthZ?: number;
    clearLengthY?: number;
    endSupportDepthI?: number;
    endSupportDepthJ?: number;
    isCantilever?: boolean;
  }
): FrameDesignResult {
  const Fy = material.f_yield_or_c || 250; // MPa
  const Fu = material.fu || getDefaultSteelFu(Fy); // MPa
  const E_kNm2 = (material.E || 200) * 1e6;
  const nu = material.poissonRatio ?? 0.30;
  const G_kNm2 = E_kNm2 / (2 * (1 + nu));
  const Fy_kNm2 = Fy * 1000;
  const Fu_kNm2 = Fu * 1000;

  const isWSD = steelCode === 'IS 800 (India) - Working Stress Design';
  const gamma_m0 = Math.max(1.0, safetyFactors?.steelGammaM0 || 1.10);
  const gamma_m1 = Math.max(1.0, safetyFactors?.steelGammaM1 || 1.25);

  let codeName = 'IS 800:2007 (LSD)';
  if (isWSD) codeName = 'IS 800:1984 (WSD)';
  else if (steelCode === 'IS 800 (India) - Tata Steel Section Standard') codeName = 'IS 800:2007 (Tata Steel)';
  else if (steelCode === 'IS 800 (India) - Jindal Steel Section Standard') codeName = 'IS 800:2007 (Jindal Steel)';

  // Extract peak & signed demands
  let minAxial = 0; // most negative = compression
  let maxTension = 0; // most positive = tension
  let maxShearY = 0;
  let maxShearZ = 0;
  let maxMomentZ = 0;
  let maxMomentY = 0;
  let maxTorsion = 0;
  let maxStationDeflMm = 0;
  let govStationM = 0;
  let shearAtGovMoment = 0;

  for (const st of stations) {
    if (st.axial < minAxial) minAxial = st.axial;
    if (st.axial > maxTension) maxTension = st.axial;
    maxShearY = Math.max(maxShearY, Math.abs(st.shear));
    maxShearZ = Math.max(maxShearZ, Math.abs(st.shearZ || 0));
    if (Math.abs(st.moment) >= maxMomentZ) {
      maxMomentZ = Math.abs(st.moment);
      govStationM = st.x;
      shearAtGovMoment = Math.abs(st.shear);
    }
    maxMomentY = Math.max(maxMomentY, Math.abs(st.momentY || 0));
    maxTorsion = Math.max(maxTorsion, Math.abs(st.torsion || 0));
    maxStationDeflMm = Math.max(
      maxStationDeflMm,
      Math.hypot(st.relDeflection ?? st.deflection, st.relDeflectionZ ?? st.deflectionZ ?? 0)
    );
  }

  const P_comp = minAxial < 0 ? -minAxial : 0; // positive magnitude in compression
  const P_tens = maxTension > 0 ? maxTension : 0;
  const govSignedAxial = P_comp >= P_tens ? -P_comp : P_tens;

  const ov = frame.steelOverrides || {};
  const isPinnedEnds = Boolean(frame.releases?.m3I && frame.releases?.m3J);
  const isSway = ov.isSwayFrame ?? options?.computedIsSway ?? (frame.type === 'Column' && !isPinnedEnds);
  const kz =
    ov.kz && ov.kz > 0
      ? ov.kz
      : options?.computedKz && options.computedKz > 0
        ? options.computedKz
        : (frame.type === 'Column' && isSway ? 1.2 : 1.0);
  const ky =
    ov.ky && ov.ky > 0
      ? ov.ky
      : options?.computedKy && options.computedKy > 0
        ? options.computedKy
        : 1.0;

  const Leff_z = kz * L;
  const Leff_y = ky * L;

  // Lateral restraint / unbraced LTB length
  const hasSlabSupport = Boolean(options?.hasSupportingSlab && frame.type === 'Beam');
  const ratioLTB = ov.unbracedLengthRatioLTB !== undefined
    ? Math.max(0, ov.unbracedLengthRatioLTB)
    : (hasSlabSupport || isPinnedEnds && frame.type === 'Brace' ? (hasSlabSupport ? 0 : 1.0) : 1.0);
  const L_LT = L * ratioLTB;
  const isLaterallyRestrained = L_LT <= 1e-4;

  const hasSpanLoad = frame.loads.length > 0 || hasSlabSupport;
  const { cb, cmz, cmy, cmLT } = computeMomentGradientFactors(stations, hasSpanLoad, isSway);

  // Slenderness KL/r (Angles use rMin per IS 800 Cl. 7.5)
  const rzBuckle = section.shape === 'Angle' ? props.rMin : props.rz;
  const ryBuckle = section.shape === 'Angle' ? props.rMin : props.ry;
  const klrZ = Leff_z / Math.max(1e-5, rzBuckle);
  const klrY = Leff_y / Math.max(1e-5, ryBuckle);

  let klrCompZ = klrZ;
  let klrCompY = klrY;
  let klrGov = Math.max(klrZ, klrY);
  // IS 800 Cl. 7.5.1.2 Single Angle Strut equivalent slenderness when compression governs
  // Note: eps * sqrt(pi^2 * E / 250) = pi * sqrt(E / Fy)
  if (section.shape === 'Angle' && P_comp > 1e-3) {
    const eulerSlend = Math.PI * Math.sqrt(E_kNm2 / Fy_kNm2);
    const lambda_vv = (Leff_y / Math.max(1e-5, props.rMin)) / eulerSlend;
    const b1_b2 = (props.b + props.h) / (2 * Math.max(1e-4, props.tw));
    const lambda_phi = b1_b2 / eulerSlend;
    const k1 = 0.20, k2 = 0.35, k3 = 20.0;
    const lambda_e = Math.sqrt(k1 + k2 * lambda_vv * lambda_vv + k3 * lambda_phi * lambda_phi);
    const klrEqAngle = lambda_e * eulerSlend;
    klrCompZ = Math.max(klrCompZ, klrEqAngle);
    klrCompY = Math.max(klrCompY, klrEqAngle);
    klrGov = Math.max(klrGov, klrEqAngle);
  }

  // IS 800 Table 3 Slenderness Limits
  const slendernessLimit =
    frame.type === 'Beam'
      ? 300
      : P_comp > 1e-3
        ? 180
        : 350; // Pure tension member under reversal / wind/seismic

  const slendernessRatio = klrGov / slendernessLimit;

  // Deflection Serviceability Check (IS 800 Table 6)
  const deflDenom = ov.deflectionLimitDenominator || (frame.type === 'Column' ? 300 : 300);
  const deflLimitMm = (L * 1000) / deflDenom;
  const evalDeflMm = options?.slsMaxDeflectionMm !== undefined ? options.slsMaxDeflectionMm : maxStationDeflMm;
  const deflectionRatio = evalDeflMm / Math.max(0.1, deflLimitMm);
  const deflectionPass = deflectionRatio <= 1.0;

  // Section Classification (Table 2) & Buckling Curves (Table 10)
  const cls = classifySteelSectionIS800(section, props, Fy, P_comp, maxMomentZ, isWSD ? 1.5 : gamma_m0, maxMomentY);
  const { classZ, classY } = getBucklingClassesIS800(section, props);

  // Determine whether LTB applies (open unsymmetric-in-bending sections: I-Shape, Channel where Iz > Iy and L_LT > 0)
  const canLTB = (section.shape === 'I-Shape' || section.shape === 'Channel') && props.Iz > props.Iy * 1.05 && !isLaterallyRestrained;
  const mcrKNm = canLTB ? computeElasticCriticalLTBMomentKNm(props, E_kNm2, G_kNm2, L_LT, cb) : 1e9;

  // -------------------------------------------------------------------------
  // BRANCH 1: IS 800:1984 WORKING STRESS DESIGN (WSD)
  // -------------------------------------------------------------------------
  if (isWSD) {
    const netFactor = Math.min(1.0, Math.max(0.5, ov.netAreaFactor ?? 0.90));
    const A_eff = props.A * cls.slenderEffFactor;

    // Compression: Merchant-Rankine formula IS 800:1984 Cl. 5.1.2.1 (uses Cl. 7.5.1.2 eq. slenderness for angle struts)
    const fccZ = (Math.PI * Math.PI * E_kNm2) / Math.max(1, klrCompZ * klrCompZ);
    const fccY = (Math.PI * Math.PI * E_kNm2) / Math.max(1, klrCompY * klrCompY);
    const nMR = 1.4;
    const sigmaAcZ = (0.6 * fccZ * Fy_kNm2) / Math.pow(Math.pow(fccZ, nMR) + Math.pow(Fy_kNm2, nMR), 1 / nMR);
    const sigmaAcY = (0.6 * fccY * Fy_kNm2) / Math.pow(Math.pow(fccY, nMR) + Math.pow(Fy_kNm2, nMR), 1 / nMR);
    const sigmaAc = Math.min(sigmaAcZ, sigmaAcY);
    const Pd_compZ = sigmaAcZ * A_eff;
    const Pd_compY = sigmaAcY * A_eff;
    const Pd_comp = sigmaAc * A_eff;

    // Tension: IS 800:1984 Cl. 4.1 -> sigma_at = 0.60 * fy on net area
    const Pd_tensGross = 0.60 * Fy_kNm2 * props.A;
    const Pd_tensNet = 0.60 * Fy_kNm2 * props.A * netFactor;
    const Pd_tens = Math.min(Pd_tensGross, Pd_tensNet);

    // Bending: IS 800:1984 Cl. 6.2 -> 0.66 * fy on elastic section modulus Sz/Sy
    const Sz_eff = props.Sz * cls.slenderEffFactor;
    const Sy_eff = props.Sy * cls.slenderEffFactor;
    const Mdz_sect = 0.66 * Fy_kNm2 * Sz_eff;
    const Mdy = 0.66 * Fy_kNm2 * Sy_eff;

    let Mdz_LTB = Mdz_sect;
    let chiLT = 1.0;
    let lambdaLT = 0;
    if (canLTB && mcrKNm < 1e8) {
      const fcb = mcrKNm / Math.max(1e-8, Sz_eff);
      const sigmaBcLT = (0.66 * fcb * Fy_kNm2) / Math.pow(Math.pow(fcb, nMR) + Math.pow(Fy_kNm2, nMR), 1 / nMR);
      Mdz_LTB = Math.min(Mdz_sect, sigmaBcLT * Sz_eff);
      chiLT = Math.min(1.0, Mdz_LTB / Math.max(1e-6, Mdz_sect));
      lambdaLT = Math.sqrt(Fy_kNm2 / Math.max(1e-6, fcb));
    }

    // Shear: Cl. 6.4 -> 0.40 * fy * Av
    const VdY = 0.40 * Fy_kNm2 * props.Avy;
    const VdZ = 0.40 * Fy_kNm2 * props.Avz;

    const shearRatio = Math.max(maxShearY / Math.max(1e-6, VdY), maxShearZ / Math.max(1e-6, VdZ));
    const axialRatio = P_comp >= P_tens ? P_comp / Math.max(1e-6, Pd_comp) : P_tens / Math.max(1e-6, Pd_tens);
    const bendZRatio = maxMomentZ / Math.max(1e-6, Mdz_LTB);
    const bendYRatio = maxMomentY / Math.max(1e-6, Mdy);

    // WSD Cl. 7.1.1 Interaction
    let combRatio = 0;
    if (P_comp > 1e-3) {
      const pr = P_comp / Math.max(1e-6, Pd_comp);
      if (pr <= 0.15) {
        combRatio = pr + bendZRatio + bendYRatio;
      } else {
        const ampZ = Math.max(0.05, 1 - (P_comp / Math.max(1e-6, 0.6 * fccZ * A_eff)));
        const ampY = Math.max(0.05, 1 - (P_comp / Math.max(1e-6, 0.6 * fccY * A_eff)));
        combRatio = pr + (cmz * bendZRatio) / ampZ + (cmy * bendYRatio) / ampY;
      }
    } else {
      combRatio = P_tens / Math.max(1e-6, Pd_tens) + bendZRatio + bendYRatio;
    }

    const strengthRatio = Math.max(shearRatio, axialRatio, bendZRatio, bendYRatio, combRatio);
    const baseRatio = P_comp > 1e-3 && klrGov > slendernessLimit ? Math.max(strengthRatio, slendernessRatio) : strengthRatio;
    const ratio = frame.type === 'Beam' && !deflectionPass ? Math.max(baseRatio, deflectionRatio) : baseRatio;

    let governingForce: FrameDesignResult['governingForce'] = 'Bending';
    if (frame.type === 'Beam' && !deflectionPass && deflectionRatio >= baseRatio) {
      governingForce = 'Deflection';
    } else if (P_comp > 1e-3 && klrGov > slendernessLimit && slendernessRatio >= strengthRatio) {
      governingForce = 'Slenderness';
    } else if (shearRatio >= Math.max(combRatio, axialRatio)) {
      governingForce = 'Shear';
    } else if (axialRatio > 0.05 && bendZRatio + bendYRatio > 0.05) {
      governingForce = 'Combined';
    } else if (axialRatio >= bendZRatio + bendYRatio) {
      governingForce = 'Axial';
    } else if (canLTB && chiLT < 0.99 && bendZRatio >= bendYRatio) {
      governingForce = 'LTB';
    }

    const steelDetail: SteelDesignBreakdown = {
      codeApplied: codeName,
      designPhilosophy: 'WSD',
      sectionClass: cls.overallLabel,
      flangeClass: cls.flangeClass,
      webClass: cls.webClass,
      bucklingClassZ: classZ,
      bucklingClassY: classY,
      governingComboId: options?.governingComboId,
      governingComboName: options?.governingComboName,
      governingStationM: govStationM,
      axialDemandKN: govSignedAxial,
      shearYDemandKN: maxShearY,
      shearZDemandKN: maxShearZ,
      momentZDemandKNm: maxMomentZ,
      momentYDemandKNm: maxMomentY,
      torsionDemandKNm: maxTorsion,
      pdCompZ_KN: Pd_compZ,
      pdCompY_KN: Pd_compY,
      pdCompKN: Pd_comp,
      pdTensGrossKN: Pd_tensGross,
      pdTensNetKN: Pd_tensNet,
      pdTensKN: Pd_tens,
      vdY_KN: VdY,
      vdZ_KN: VdZ,
      mdzPlasticKNm: Mdz_sect,
      mdzSectionKNm: Mdz_sect,
      mdzLTB_KNm: Mdz_LTB,
      mdyKNm: Mdy,
      mcrKNm: canLTB ? mcrKNm : 0,
      chiLT,
      lambdaLT,
      cbFactor: cb,
      cmz,
      cmy,
      kyFactor: 1.0,
      kzFactor: 1.0,
      kltFactor: 1.0,
      effectiveLengthZ_M: Leff_z,
      effectiveLengthY_M: Leff_y,
      ltbUnbracedLengthM: L_LT,
      isLaterallyRestrained,
      klrZ,
      klrY,
      klrMax: klrGov,
      klrLimit: slendernessLimit,
      highShearReductionApplied: false,
      axialRatio,
      bendZRatio,
      bendYRatio,
      shearRatio,
      sectionStrengthRatio: combRatio,
      combinedEq1Ratio: combRatio,
      combinedEq2Ratio: combRatio,
      slendernessRatio,
      maxDeflMm: evalDeflMm,
      deflLimitMm,
      deflectionRatio,
      deflectionPass,
    };

    const shearYGovern = maxShearY / Math.max(1e-6, VdY) >= maxShearZ / Math.max(1e-6, VdZ);
    const bendZGovern = bendZRatio >= bendYRatio;
    const capVal =
      governingForce === 'Shear' ? (shearYGovern ? VdY : VdZ) :
      governingForce === 'Axial' ? (P_comp >= P_tens ? Pd_comp : Pd_tens) :
      governingForce === 'Combined' ? 1.0 :
      governingForce === 'Slenderness' ? slendernessLimit :
      (bendZGovern ? Mdz_LTB : Mdy);
    const demVal =
      governingForce === 'Shear' ? (shearYGovern ? maxShearY : maxShearZ) :
      governingForce === 'Axial' ? Math.max(P_comp, P_tens) :
      governingForce === 'Combined' ? combRatio :
      governingForce === 'Slenderness' ? klrGov :
      (bendZGovern ? maxMomentZ : maxMomentY);

    let wsdRemedy: string | undefined;
    if (ratio > 1.0) {
      if (governingForce === 'Slenderness') {
        wsdRemedy = `IS 800 Table 3 (KL/r=${klrGov.toFixed(0)} > ${slendernessLimit}): increase section radius of gyration (SHS/CHS/BOX), add intermediate bracing/restraint, or shorten unbraced length.`;
      } else if (governingForce === 'LTB') {
        wsdRemedy = `IS 800:1984 Cl. 6.2 LTB: add lateral purlin/decking restraint, select wider-flange WPB/PG/BOX section, or upgrade to IS 2062 E350–E450.`;
      } else if (governingForce === 'Shear') {
        wsdRemedy = `IS 800:1984 Cl. 6.4 Shear: thicken web/add intermediate stiffeners, step to heavier welded PG/BOX girder, or upgrade steel grade (IS 2062 E350–E450).`;
      } else {
        wsdRemedy = `IS 800:1984 / IS 2062 E450 limit reached: step to heavier WPB/PG/BOX section, add bracing/outrigger core (IS 1893:2016), or switch to composite CFST/encased column (IS 11384:1985).`;
      }
    }

    return {
      ratio,
      status: ratio <= 1.0 ? 'Pass' : 'Fail',
      governingForce,
      capacityValue: capVal,
      demandValue: demVal,
      sectionClass: cls.overallLabel,
      governingComboId: options?.governingComboId,
      governingComboName: options?.governingComboName,
      steelDetail,
      effectiveLengthFactorZ: kz,
      effectiveLengthFactorY: ky,
      computedIsSway: options?.computedIsSway,
      clearLengthM: options?.clearLengthM,
      clearLengthZ: options?.clearLengthZ,
      clearLengthY: options?.clearLengthY,
      endSupportDepthI: options?.endSupportDepthI,
      endSupportDepthJ: options?.endSupportDepthJ,
      isCantilever: options?.isCantilever,
      detail: `${codeName} | ${cls.overallLabel} | Interaction=${combRatio.toFixed(2)}, P/Pa=${axialRatio.toFixed(2)}, M/Ma=${bendZRatio.toFixed(2)}, V/Va=${shearRatio.toFixed(2)}, KL/r=${klrGov.toFixed(0)}. (Steel Code: ${steelCode}, Fy=${Fy} MPa)`,
      remedyNote: wsdRemedy,
      codeReferences: 'IS 800:1984 (WSD), IS 808:1989, IS 2062:2011, IS 4923' + (ratio > 1.0 ? ', IS 11384:1985, IS 1893:2016' : ''),
    };
  }

  // -------------------------------------------------------------------------
  // BRANCH 2: IS 800:2007 LIMIT STATE DESIGN (LSD)
  // -------------------------------------------------------------------------
  const A_eff = props.A * cls.slenderEffFactor;

  // 1. Axial Compression Resistance (IS 800:2007 Cl. 7.1.2, Cl. 7.5.1.2, Table 7/9/10)
  const fccZ = (Math.PI * Math.PI * E_kNm2) / Math.max(1, klrCompZ * klrCompZ);
  const fccY = (Math.PI * Math.PI * E_kNm2) / Math.max(1, klrCompY * klrCompY);
  const lambdaZ = Math.sqrt(Fy_kNm2 / Math.max(1e-3, fccZ));
  const lambdaY = Math.sqrt(Fy_kNm2 / Math.max(1e-3, fccY));

  const chiZ = computeIS800Chi(lambdaZ, getSteelBucklingCurveAlpha(classZ));
  const chiY = computeIS800Chi(lambdaY, getSteelBucklingCurveAlpha(classY));
  const Pd_compZ = ((chiZ * Fy_kNm2) / gamma_m0) * A_eff;
  const Pd_compY = ((chiY * Fy_kNm2) / gamma_m0) * A_eff;
  // Note: IS 800 Cl. 7.1.2.1 uses gamma_m0 = 1.10 for f_cd = f_y / gamma_m0 * chi
  // Wait: if user supplied custom gamma_m1 > 1.10 in Preferences, apply user's gamma_m0 for section & gamma_m1 only for rupture unless custom compression requested; actually IS 800:2007 Cl. 7.1.2.1 explicitly specifies gamma_m0 = 1.10! Let's respect Table 5: gamma_m0 = 1.10 for yielding & buckling, gamma_m1 = 1.25 for ultimate net rupture!
  const Pd_comp = Math.min(Pd_compZ, Pd_compY);

  // 2. Axial Tension Resistance (IS 800:2007 Cl. 6.2 & Cl. 6.3)
  const netFactor = Math.min(1.0, Math.max(0.5, ov.netAreaFactor ?? 0.90));
  const Pd_tensGross = (props.A * Fy_kNm2) / gamma_m0;
  const Pd_tensNet = (0.9 * (props.A * netFactor) * Fu_kNm2) / gamma_m1;
  const Pd_tens = Math.min(Pd_tensGross, Pd_tensNet);

  // 3. Shear Design Strength & Shear Web Buckling (IS 800:2007 Cl. 8.4 & 8.4.2)
  let VdY = (props.Avy * (Fy_kNm2 / Math.sqrt(3))) / gamma_m0;
  const VdZ = (props.Avz * (Fy_kNm2 / Math.sqrt(3))) / gamma_m0;
  if (section.shape === 'I-Shape' || section.shape === 'Channel') {
    const eps = Math.sqrt(250 / Fy);
    const dWeb = Math.max(props.tw, props.h - 2 * (props.tf + props.r1));
    const dtWeb = dWeb / Math.max(1e-4, props.tw);
    if (dtWeb > 67 * eps) {
      // Unstiffened web simple post-critical shear buckling (Cl. 8.4.2.2)
      const kv = 5.35;
      const tauCrE = (kv * Math.PI * Math.PI * (material.E * 1e3)) / (12 * (1 - nu * nu) * dtWeb * dtWeb); // MPa
      const lambdaW = Math.sqrt((Fy / Math.sqrt(3)) / Math.max(1e-3, tauCrE));
      let tauB = Fy / Math.sqrt(3);
      if (lambdaW > 1.2) {
        tauB = (Fy / Math.sqrt(3)) / (lambdaW * lambdaW);
      } else if (lambdaW > 0.8) {
        tauB = (1 - 0.8 * (lambdaW - 0.8)) * (Fy / Math.sqrt(3));
      }
      VdY = Math.min(VdY, (props.Avy * tauB * 1000) / gamma_m0);
    }
  }

  // 4. Section Plastic / Elastic Bending Capacity (IS 800:2007 Cl. 8.2.1.2)
  const Mdz_plastic = (cls.betaBz * props.Zpz * Fy_kNm2) / gamma_m0;
  const Mdz_section = Math.min(
    Mdz_plastic,
    (1.2 * props.Sz * cls.slenderEffFactor * Fy_kNm2) / gamma_m0
  );
  const Mdy_base = Math.min(
    (cls.betaBy * props.Zpy * Fy_kNm2) / gamma_m0,
    (1.2 * props.Sy * cls.slenderEffFactor * Fy_kNm2) / gamma_m0
  );

  // 5. Lateral-Torsional Buckling Bending Resistance (IS 800:2007 Cl. 8.2.2)
  let Mdz_LTB = Mdz_section;
  let chiLT = 1.0;
  let lambdaLT = 0;
  if (canLTB && mcrKNm < 1e8) {
    const MpLT = cls.betaBz * props.Zpz * Fy_kNm2; // unfactored plastic/elastic moment per Cl. 8.2.2
    lambdaLT = Math.sqrt(MpLT / Math.max(1e-3, mcrKNm));
    const alphaLT = section.isWelded ? 0.49 : 0.21; // Table 13
    chiLT = lambdaLT <= 0.4 ? 1.0 : computeIS800Chi(lambdaLT, alphaLT);
    const fbd = (chiLT * Fy_kNm2) / gamma_m0;
    Mdz_LTB = Math.min(Mdz_section, cls.betaBz * props.Zpz * fbd);
  }

  // 6. Station-by-Station Checks (High Shear Cl. 9.2 + Section Strength Cl. 9.3.1 + Overall Member Cl. 9.3.2)
  let maxSectionStrengthRatio = 0;
  let maxShearRatio = 0;
  let highShearApplied = false;

  for (const st of stations) {
    const Vy_abs = Math.abs(st.shear);
    const Vz_abs = Math.abs(st.shearZ || 0);
    const vr_st = Math.max(Vy_abs / Math.max(1e-6, VdY), Vz_abs / Math.max(1e-6, VdZ));
    if (vr_st > maxShearRatio) maxShearRatio = vr_st;

    // Cl. 9.2 High shear reduction on moment capacity at this station
    let Mdv_z = Mdz_section;
    if (Vy_abs > 0.6 * VdY && cls.overallClassNum <= 2) {
      highShearApplied = true;
      const betaShear = Math.pow(Math.min(1.0, Math.max(0, (2 * Vy_abs) / Math.max(1e-6, VdY) - 1)), 2);
      const Mfd =
        section.shape === 'I-Shape' || section.shape === 'Channel'
          ? (Math.max(0, props.b - props.tw) * props.tf * (props.h - props.tf) * Fy_kNm2) / gamma_m0
          : 0;
      Mdv_z = Math.max(0.05 * Mdz_section, Mdz_section - betaShear * Math.max(0, Mdz_section - Mfd));
      Mdv_z = Math.min(Mdv_z, (1.2 * props.Sz * cls.slenderEffFactor * Fy_kNm2) / gamma_m0);
    }

    let Mdv_y = Mdy_base;
    if (Vz_abs > 0.6 * VdZ && cls.overallClassNum <= 2) {
      highShearApplied = true;
      const betaShearZ = Math.pow(Math.min(1.0, Math.max(0, (2 * Vz_abs) / Math.max(1e-6, VdZ) - 1)), 2);
      Mdv_y = Math.max(0.1 * Mdy_base, Mdy_base * (1 - betaShearZ));
    }

    const Nd_yield = st.axial < 0 ? (A_eff * Fy_kNm2) / gamma_m0 : Pd_tens;
    const n_st = Math.min(0.999, Math.abs(st.axial) / Math.max(1e-6, Nd_yield));
    const Mz_st = Math.abs(st.moment);
    const My_st = Math.abs(st.momentY || 0);

    let secRatio_st = 0;
    if (cls.overallClassNum <= 2) {
      // Cl. 9.3.1.2 Plastic/Compact Section Strength
      let Mndz = Mdv_z;
      let Mndy = Mdv_y;
      let alpha1 = 2.0;
      let alpha2 = Math.max(1.0, 5 * n_st);

      if (section.shape === 'I-Shape' || section.shape === 'Channel') {
        const aAreaRatio = Math.min(0.5, ((props.h - 2 * props.tf) * props.tw) / Math.max(1e-8, props.A));
        Mndz = n_st <= aAreaRatio ? Mdv_z : Math.min(Mdv_z, 1.11 * Mdv_z * (1 - n_st));
        Mndy = n_st <= aAreaRatio ? Mdv_y : Math.min(Mdv_y, 1.56 * Mdv_y * (1 - n_st) * (n_st + 0.6));
      } else if (section.shape === 'HollowRect' || section.shape === 'Rectangular') {
        Mndz = Mdv_z * (1 - n_st);
        Mndy = Mdv_y * (1 - n_st);
        const expRect = Math.min(6.0, Math.max(1.0, 1.66 / Math.max(0.05, 1 - 1.13 * n_st * n_st)));
        alpha1 = expRect;
        alpha2 = expRect;
      } else if (section.shape === 'HollowCirc' || section.shape === 'Circular') {
        Mndz = Math.min(Mdv_z, 1.04 * Mdv_z * (1 - Math.pow(n_st, 1.7)));
        Mndy = Mndz;
        alpha1 = 2.0;
        alpha2 = 2.0;
      }

      if (Math.abs(st.axial) / Math.max(1e-6, Nd_yield) >= 1.0) {
        secRatio_st = Math.abs(st.axial) / Math.max(1e-6, Nd_yield) + Mz_st / Math.max(1e-6, Mdv_z) + My_st / Math.max(1e-6, Mdv_y);
      } else {
        const tz = Mz_st / Math.max(1e-6, Mndz);
        const ty = My_st / Math.max(1e-6, Mndy);
        const termZ = Math.pow(tz, alpha1);
        const termY = Math.pow(ty, alpha2);
        const sum = termZ + termY;
        const expNorm = termZ >= termY ? alpha1 : alpha2;
        secRatio_st = sum > 0 ? Math.pow(sum, 1 / expNorm) : 0;
        if (secRatio_st < n_st) secRatio_st = Math.max(secRatio_st, n_st);
      }
    } else {
      // Cl. 9.3.1.3 Semi-compact / Slender elastic linear interaction
      secRatio_st =
        Math.abs(st.axial) / Math.max(1e-6, Nd_yield) +
        Mz_st / Math.max(1e-6, Mdv_z) +
        My_st / Math.max(1e-6, Mdv_y);
    }

    if (secRatio_st > maxSectionStrengthRatio) maxSectionStrengthRatio = secRatio_st;
  }

  // 7. Overall Member Stability Interaction (IS 800:2007 Cl. 9.3.2)
  // Apply Cl. 9.2 high-shear reduction using shear COINCIDENT with peak bending station (avoid penalizing midspan M with support V)
  let Mdz_peakReduced = Mdz_section;
  if (shearAtGovMoment > 0.6 * VdY && cls.overallClassNum <= 2) {
    const betaShear = Math.pow(Math.min(1.0, Math.max(0, (2 * shearAtGovMoment) / Math.max(1e-6, VdY) - 1)), 2);
    const Mfd =
      section.shape === 'I-Shape' || section.shape === 'Channel'
        ? (Math.max(0, props.b - props.tw) * props.tf * (props.h - props.tf) * Fy_kNm2) / gamma_m0
        : 0;
    Mdz_peakReduced = Math.min(
      Mdz_section,
      Math.max(0.05 * Mdz_section, Mdz_section - betaShear * Math.max(0, Mdz_section - Mfd))
    );
  }
  const Mdz_govLTB = Math.min(Mdz_LTB, Mdz_peakReduced);

  const bendZRatio = maxMomentZ / Math.max(1e-6, Mdz_govLTB);
  const bendYRatio = maxMomentY / Math.max(1e-6, Mdy_base);
  const axialRatio = P_comp >= P_tens ? P_comp / Math.max(1e-6, Pd_comp) : P_tens / Math.max(1e-6, Pd_tens);

  let kyFactor = 1.0;
  let kzFactor = 1.0;
  let kltFactor = 1.0;
  let combinedEq1Ratio = 0;
  let combinedEq2Ratio = 0;

  if (P_comp > 1e-3) {
    const ny = P_comp / Math.max(1e-6, Pd_compY);
    const nz = P_comp / Math.max(1e-6, Pd_compZ);
    kyFactor = Math.max(1.0, Math.min(1 + 0.8 * ny, 1 + (lambdaY - 0.2) * ny));
    kzFactor = Math.max(1.0, Math.min(1 + 0.8 * nz, 1 + (lambdaZ - 0.2) * nz));
    const denomLT = Math.max(0.15, cmLT - 0.25);
    const rawKLT = 1 - (0.1 * lambdaLT * ny) / denomLT;
    const minKLT = 1 - (0.1 * ny) / denomLT;
    kltFactor = Math.min(1.0, Math.max(0.6, minKLT, rawKLT));

    // IS 800:2007 Amendment 1 Cl. 9.3.2.2 Equations (a) and (b)
    combinedEq1Ratio = ny + kyFactor * cmy * bendYRatio + kltFactor * (maxMomentZ / Math.max(1e-6, Mdz_govLTB));
    combinedEq2Ratio = nz + 0.6 * kyFactor * cmy * bendYRatio + kzFactor * cmz * (maxMomentZ / Math.max(1e-6, Mdz_peakReduced));
  } else {
    // Tension + Bending (Cl. 9.3.2.1)
    combinedEq1Ratio = (P_tens / Math.max(1e-6, Pd_tens)) + bendZRatio + bendYRatio;
    combinedEq2Ratio = Math.max(0, (maxMomentZ / Math.max(1e-6, Mdz_govLTB)) + bendYRatio);
  }

  const maxMemberBuckling = Math.max(combinedEq1Ratio, combinedEq2Ratio);
  const strengthRatio = Math.max(maxShearRatio, maxSectionStrengthRatio, maxMemberBuckling, axialRatio);
  const baseRatio = P_comp > 1e-3 && klrGov > slendernessLimit ? Math.max(strengthRatio, slendernessRatio) : strengthRatio;
  const ratio = frame.type === 'Beam' && !deflectionPass ? Math.max(baseRatio, deflectionRatio) : baseRatio;

  let governingForce: FrameDesignResult['governingForce'] = 'Bending';
  if (frame.type === 'Beam' && !deflectionPass && deflectionRatio >= baseRatio) {
    governingForce = 'Deflection';
  } else if (P_comp > 1e-3 && klrGov > slendernessLimit && slendernessRatio >= strengthRatio) {
    governingForce = 'Slenderness';
  } else if (maxShearRatio >= Math.max(maxMemberBuckling, maxSectionStrengthRatio, axialRatio)) {
    governingForce = 'Shear';
  } else if (axialRatio > 0.05 && bendZRatio + bendYRatio > 0.05) {
    governingForce = 'Combined';
  } else if (axialRatio >= Math.max(bendZRatio + bendYRatio, maxSectionStrengthRatio)) {
    governingForce = 'Axial';
  } else if (canLTB && chiLT < 0.99 && bendZRatio >= bendYRatio) {
    governingForce = 'LTB';
  }

  const steelDetail: SteelDesignBreakdown = {
    codeApplied: codeName,
    designPhilosophy: 'LSD',
    sectionClass: cls.overallLabel,
    flangeClass: cls.flangeClass,
    webClass: cls.webClass,
    bucklingClassZ: classZ,
    bucklingClassY: classY,
    governingComboId: options?.governingComboId,
    governingComboName: options?.governingComboName,
    governingStationM: govStationM,
    axialDemandKN: govSignedAxial,
    shearYDemandKN: maxShearY,
    shearZDemandKN: maxShearZ,
    momentZDemandKNm: maxMomentZ,
    momentYDemandKNm: maxMomentY,
    torsionDemandKNm: maxTorsion,
    pdCompZ_KN: Pd_compZ,
    pdCompY_KN: Pd_compY,
    pdCompKN: Pd_comp,
    pdTensGrossKN: Pd_tensGross,
    pdTensNetKN: Pd_tensNet,
    pdTensKN: Pd_tens,
    vdY_KN: VdY,
    vdZ_KN: VdZ,
    mdzPlasticKNm: Mdz_plastic,
    mdzSectionKNm: Mdz_section,
    mdzLTB_KNm: Mdz_govLTB,
    mdyKNm: Mdy_base,
    mcrKNm: canLTB ? mcrKNm : 0,
    chiLT,
    lambdaLT,
    cbFactor: cb,
    cmz,
    cmy,
    kyFactor,
    kzFactor,
    kltFactor,
    effectiveLengthZ_M: Leff_z,
    effectiveLengthY_M: Leff_y,
    ltbUnbracedLengthM: L_LT,
    isLaterallyRestrained,
    klrZ,
    klrY,
    klrMax: klrGov,
    klrLimit: slendernessLimit,
    highShearReductionApplied: highShearApplied,
    axialRatio,
    bendZRatio,
    bendYRatio,
    shearRatio: maxShearRatio,
    sectionStrengthRatio: maxSectionStrengthRatio,
    combinedEq1Ratio,
    combinedEq2Ratio,
    slendernessRatio,
    maxDeflMm: evalDeflMm,
    deflLimitMm,
    deflectionRatio,
    deflectionPass,
  };

  let detailStr = '';
  if (governingForce === 'Deflection') {
    detailStr = `${codeName} Table 6 Deflection FAIL: δ=${evalDeflMm.toFixed(1)}mm > L/${deflDenom} (${deflLimitMm.toFixed(1)}mm) (${cls.overallLabel})`;
  } else if (governingForce === 'Shear') {
    detailStr = `${codeName} Cl 8.4 Shear: V/Vd=${maxShearRatio.toFixed(2)} (${cls.overallLabel})`;
  } else if (governingForce === 'Slenderness') {
    detailStr = `${codeName} Table 3 Slenderness FAIL: KL/r=${klrGov.toFixed(0)} > ${slendernessLimit} (${cls.overallLabel})`;
  } else if (governingForce === 'Combined') {
    detailStr = `${codeName} Cl 9.3.2 Beam-Col Interaction: Eq1=${combinedEq1Ratio.toFixed(2)}, Eq2=${combinedEq2Ratio.toFixed(2)}, Sec=${maxSectionStrengthRatio.toFixed(2)}${canLTB ? `, LTB χ=${chiLT.toFixed(2)}` : ''} (${cls.overallLabel})`;
  } else if (governingForce === 'Axial') {
    detailStr = `${codeName} ${P_comp >= P_tens ? 'Cl 7.1 Comp' : 'Cl 6.2 Tens'}: P/Pd=${axialRatio.toFixed(2)}, KL/r=${klrGov.toFixed(0)} (${cls.overallLabel})`;
  } else if (governingForce === 'LTB') {
    detailStr = `${codeName} Cl 8.2.2 LTB Bending: M/Mdz=${bendZRatio.toFixed(2)}, Mcr=${mcrKNm.toFixed(0)}kNm, χLT=${chiLT.toFixed(2)}, Cb=${cb.toFixed(2)} (${cls.overallLabel})`;
  } else {
    detailStr = `${codeName} Cl 8.2.1 Bending: M/Md=${bendZRatio.toFixed(2)}${highShearApplied ? ' (High Shear Reduced)' : ''} (${cls.overallLabel})`;
  }

  if (options?.governingComboName) {
    detailStr += ` @ ${options.governingComboName}`;
  }
  if (P_comp > 1e-3 && klrGov > slendernessLimit && governingForce !== 'Slenderness') {
    detailStr += ` | KL/r=${klrGov.toFixed(0)} > ${slendernessLimit}`;
  }
  if (!deflectionPass && frame.type === 'Beam') {
    detailStr += ` | Defl ${evalDeflMm.toFixed(1)}mm > L/${deflDenom} (${deflLimitMm.toFixed(1)}mm)`;
  }

  const shearYGovern = maxShearY / Math.max(1e-6, VdY) >= maxShearZ / Math.max(1e-6, VdZ);
  const bendZGovern = bendZRatio >= bendYRatio;
  const capVal =
    governingForce === 'Shear' ? (shearYGovern ? VdY : VdZ) :
    governingForce === 'Axial' ? (P_comp >= P_tens ? Pd_comp : Pd_tens) :
    governingForce === 'Combined' ? 1.0 :
    governingForce === 'Slenderness' ? slendernessLimit :
    (bendZGovern ? Mdz_govLTB : Mdy_base);
  const demVal =
    governingForce === 'Shear' ? (shearYGovern ? maxShearY : maxShearZ) :
    governingForce === 'Axial' ? Math.max(P_comp, P_tens) :
    governingForce === 'Combined' ? Math.max(combinedEq1Ratio, combinedEq2Ratio, maxSectionStrengthRatio) :
    governingForce === 'Slenderness' ? klrGov :
    (bendZGovern ? maxMomentZ : maxMomentY);

  let steelRemedy: string | undefined;
  if (ratio > 1.0) {
    if (governingForce === 'Slenderness') {
      steelRemedy = `IS 800:2007 Table 3 (KL/r=${klrGov.toFixed(0)} > ${slendernessLimit}): increase section radius of gyration (SHS/CHS/BOX), add intermediate bracing/restraint, or shorten unbraced length.`;
    } else if (governingForce === 'LTB') {
      steelRemedy = `IS 800:2007 Cl. 8.2.2 LTB: add lateral purlin/decking restraint, select wider-flange WPB/PG/BOX section, or upgrade to IS 2062 E350–E450.`;
    } else if (governingForce === 'Shear') {
      steelRemedy = `IS 800:2007 Cl. 8.4 Shear: thicken web/add intermediate web stiffeners, step to heavier welded PG/BOX girder, or upgrade steel grade (IS 2062 E350–E450).`;
    } else {
      steelRemedy = `IS 800:2007 / IS 2062 E450 limit reached: step to welded BOX mega-column, add bracing/outrigger core (IS 1893:2016), or switch to composite CFST/encased column (IS 11384:1985).`;
    }
  }

  return {
    ratio,
    status: ratio <= 1.0 ? 'Pass' : 'Fail',
    governingForce,
    capacityValue: capVal,
    demandValue: demVal,
    sectionClass: cls.overallLabel,
    governingComboId: options?.governingComboId,
    governingComboName: options?.governingComboName,
    steelDetail,
    effectiveLengthFactorZ: kz,
    effectiveLengthFactorY: ky,
    computedIsSway: options?.computedIsSway,
    clearLengthM: options?.clearLengthM,
    clearLengthZ: options?.clearLengthZ,
    clearLengthY: options?.clearLengthY,
    endSupportDepthI: options?.endSupportDepthI,
    endSupportDepthJ: options?.endSupportDepthJ,
    isCantilever: options?.isCantilever,
    detail: `${detailStr}. (Steel Code: ${steelCode}, Fy = ${Fy} MPa)`,
    remedyNote: steelRemedy,
    codeReferences: 'IS 800:2007, IS 808:1989, IS 2062:2011, IS 4923' + (ratio > 1.0 ? ', IS 11384:1985, IS 1893:2016' : ''),
  };
}

// ---------------------------------------------------------------------------
// IS 456:2000 CONCRETE DESIGN ENGINE
// ---------------------------------------------------------------------------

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
 * Exact table values per Amendments 1–6 (M15..M40+).
 */
export function getIS456TauCMax(fck: number): number {
  const table: [number, number][] = [
    [15, 2.5],
    [20, 2.8],
    [25, 3.1],
    [30, 3.5],
    [35, 3.7],
    [40, 4.0],
  ];
  const f = Math.max(15, fck);
  if (f >= 40) return 4.0;
  for (let i = 0; i < table.length - 1; i++) {
    const [f1, t1] = table[i];
    const [f2, t2] = table[i + 1];
    if (f >= f1 && f <= f2) {
      return t1 + ((f - f1) / (f2 - f1)) * (t2 - t1);
    }
  }
  return 2.5;
}

/**
 * IS 456:2000 Cl. 23.2.1 Modification Factors for Deflection:
 * Fig. 4 (kt from tension steel pt% & service stress fs) and Fig. 5 (kc from compression steel pc%).
 */
export function computeIS456DeflectionFactors(
  fy: number,
  ptPercent: number,
  pcPercent: number,
  astReq: number,
  astProv: number
): { kt: number; kc: number; fs: number } {
  const ratioReqProv = astProv > 1e-6 ? Math.min(1.0, Math.max(0.25, astReq / astProv)) : 1.0;
  const fs = Math.min(0.58 * fy, Math.max(80, 0.58 * fy * ratioReqProv));
  const pt = Math.max(0.10, Math.min(3.0, ptPercent));
  const denom = 0.225 + 0.00322 * fs - 0.625 * Math.log10(1 / pt);
  const rawKt = denom > 0.1 ? 1 / denom : 2.0;
  const kt = Math.max(0.6, Math.min(2.0, rawKt));

  const pc = Math.max(0, Math.min(3.0, pcPercent));
  const kc = Math.min(1.5, 1 + pc / (3 + pc));
  return { kt, kc, fs };
}

/**
 * IS 456:2000 Fig. 23A Design Stress-Strain Curve for Mild Steel (Fe250) and Cold-Worked HYSD Bars (Fe415/500/550).
 */
function evalIS456SteelStress(eps: number, fy: number, gammaS: number): number {
  const fyd = fy / gammaS;
  const Es = 200000;
  const absEps = Math.abs(eps);
  let sig = 0;
  if (fy <= 250) {
    sig = Math.min(fyd, Es * absEps);
  } else {
    const epsProp = (0.8 * fyd) / Es;
    if (absEps <= epsProp) {
      sig = Es * absEps;
    } else {
      const pts: [number, number][] = [
        [epsProp, 0.80 * fyd],
        [epsProp + (0.05 * fyd) / Es + 0.0001, 0.85 * fyd],
        [epsProp + (0.10 * fyd) / Es + 0.0003, 0.90 * fyd],
        [epsProp + (0.15 * fyd) / Es + 0.0007, 0.95 * fyd],
        [epsProp + (0.175 * fyd) / Es + 0.0010, 0.975 * fyd],
        [0.002 + fyd / Es, fyd],
      ];
      if (absEps >= pts[pts.length - 1][0]) {
        sig = fyd;
      } else {
        sig = fyd;
        for (let i = 0; i < pts.length - 1; i++) {
          const [e1, s1] = pts[i];
          const [e2, s2] = pts[i + 1];
          if (absEps >= e1 && absEps <= e2) {
            sig = s1 + ((absEps - e1) / Math.max(1e-9, e2 - e1)) * (s2 - s1);
            break;
          }
        }
      }
    }
  }
  return eps >= 0 ? sig : -sig;
}

/**
 * Computes uniaxial moment capacity M_u (kNm), balanced axial load P_ub (kN),
 * squash load P_uz (kN), and short-column capacity P_u0 (kN) of a symmetrical RC column section
 * using IS 456 Cl. 38.1 & Cl. 39 strain compatibility and SP 16 4-face bar placement.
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
  isCircular: boolean,
  numBarsHint: number = 8
): { Mcap_kNm: number; Puz_kN: number; Pu0_kN: number; Pub_kN: number } {
  const Ag_mm2 = isCircular ? (Math.PI * h_mm * h_mm) / 4 : b_mm * h_mm;
  const Ac_mm2 = Math.max(0, Ag_mm2 - Asc_mm2);

  // Pure axial short-column capacity (IS 456 Cl. 39.3)
  const Pu0_kN = (0.4 * fck * Ac_mm2 + 0.67 * fy * Asc_mm2) * 1e-3;
  // Squash load for biaxial interaction alpha_n (IS 456 Cl. 39.6)
  const Puz_kN = (0.45 * fck * Ac_mm2 + 0.75 * fy * Asc_mm2) * 1e-3;

  const fcd_block = (0.67 * fck) / gammaC; // 0.4467 * fck at gamma_c = 1.5
  const fyd = fy / gammaS;
  const Es = 200000; // MPa

  const steelStress = (eps: number): number => evalIS456SteelStress(eps, fy, gammaS);

  const numStrips = 40;
  const dh = h_mm / numStrips;

  const barLayers: { yFromTop: number; area: number }[] = [];
  const effD = Math.max(h_mm * 0.55, h_mm - d_prime_mm);
  const effDPrime = Math.min(h_mm * 0.45, d_prime_mm);
  if (isCircular) {
    const rBar = Math.max(10, h_mm / 2 - effDPrime);
    const nRing = Math.max(6, numBarsHint);
    for (let i = 0; i < nRing; i++) {
      const ang = (2 * Math.PI * i) / nRing;
      barLayers.push({
        yFromTop: h_mm / 2 - rBar * Math.cos(ang),
        area: Asc_mm2 / nRing,
      });
    }
  } else if (numBarsHint <= 4) {
    // 4-corner bars: 2 layers
    barLayers.push({ yFromTop: effDPrime, area: Asc_mm2 / 2 });
    barLayers.push({ yFromTop: effD, area: Asc_mm2 / 2 });
  } else {
    // Symmetrical 4-face bar placement (SP 16 Chart 43–46)
    const spanD = effD - effDPrime;
    const weights = [0.35, 0.15, 0.15, 0.35];
    for (let k = 0; k < 4; k++) {
      barLayers.push({
        yFromTop: effDPrime + (k / 3) * spanD,
        area: Asc_mm2 * weights[k],
      });
    }
  }

  const evalAtXu = (xu: number): { Pn_kN: number; Mn_kNm: number } => {
    const epsMax = xu >= h_mm ? 0.002 / (1 - (3 * h_mm) / (7 * xu)) : 0.0035;
    const epsAtY = (y: number): number => {
      if (xu <= h_mm) {
        return epsMax * (1 - y / xu);
      }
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

  // Balanced axial load P_ub (IS 456 Cl. 39.7.1.1): tension steel yields as concrete reaches 0.0035
  const xuBal = (0.0035 / (0.0035 + 0.002 + fyd / Es)) * effD;
  const Pub_kN = evalAtXu(xuBal).Pn_kN;

  if (Pu_kN > Puz_kN) {
    return { Mcap_kNm: 0, Puz_kN, Pu0_kN, Pub_kN };
  }

  let lo = 0.02 * h_mm;
  let hi = 25 * h_mm;
  const pLo = evalAtXu(lo).Pn_kN;
  const pHi = evalAtXu(hi).Pn_kN;

  if (Pu_kN <= pLo) {
    return { Mcap_kNm: evalAtXu(lo).Mn_kNm, Puz_kN, Pu0_kN, Pub_kN };
  }
  if (Pu_kN >= pHi) {
    return { Mcap_kNm: Math.max(0.01, evalAtXu(hi).Mn_kNm), Puz_kN, Pu0_kN, Pub_kN };
  }

  for (let iter = 0; iter < 32; iter++) {
    const mid = 0.5 * (lo + hi);
    const res = evalAtXu(mid);
    if (res.Pn_kN < Pu_kN) lo = mid;
    else hi = mid;
  }

  const finalRes = evalAtXu(0.5 * (lo + hi));
  return { Mcap_kNm: Math.max(0.01, finalRes.Mn_kNm), Puz_kN, Pu0_kN, Pub_kN };
}

/**
 * Full IS 800 (Steel) / IS 456 (Concrete) design capacity check using signed station forces & 3D biaxial demands.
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
  is3DModel: boolean = false,
  steelOptions?: {
    hasSupportingSlab?: boolean;
    slsMaxDeflectionMm?: number;
    governingComboId?: string;
    governingComboName?: string;
    computedKz?: number;
    computedKy?: number;
    computedIsSway?: boolean;
    isCantilever?: boolean;
    clearLengthM?: number;
    clearLengthZ?: number;
    clearLengthY?: number;
    endSupportDepthI?: number;
    endSupportDepthJ?: number;
    pDeltaActive?: boolean;
  }
): FrameDesignResult {
  const props = getSectionProperties3D(section);
  const L = Math.max(0.05, length);

  if (material.type === 'Steel') {
    return designSteelMember(
      frame,
      section,
      material,
      props,
      L,
      stations,
      steelCode,
      safetyFactors,
      steelOptions
    );
  }

  // --- CONCRETE MEMBER DESIGN (IS 456:2000 Amendments 1–6) ---
  let minAxial = 0;
  let maxTension = 0;
  let maxShearY = 0;
  let maxShearZ = 0;
  let maxMomentZ = 0;
  let maxMomentY = 0;
  let maxTorsion = 0;

  for (const st of stations) {
    if (st.axial < minAxial) minAxial = st.axial;
    if (st.axial > maxTension) maxTension = st.axial;
    maxShearY = Math.max(maxShearY, Math.abs(st.shear));
    maxShearZ = Math.max(maxShearZ, Math.abs(st.shearZ || 0));
    maxMomentZ = Math.max(maxMomentZ, Math.abs(st.moment));
    maxMomentY = Math.max(maxMomentY, Math.abs(st.momentY || 0));
    maxTorsion = Math.max(maxTorsion, Math.abs(st.torsion || 0));
  }

  const fck = material.f_yield_or_c > 0 ? material.f_yield_or_c : (designSpecs?.concreteGrade || 25);
  const fy = designSpecs?.steelGrade || 500;
  const gammaC = Math.max(1.0, safetyFactors?.concreteGammaC || 1.50);
  const gammaS = Math.max(1.0, safetyFactors?.concreteGammaS || 1.15);
  const isConcreteWSD = concreteCode === 'IS 456 (India) - Working Stress Design';

  const h_mm = props.h * 1000;
  const b_mm = props.b * 1000;
  const isColumn = frame.type === 'Column' || (frame.type === 'Brace' && !frame.id.startsWith('SW_'));

  // IS 456 Table 21 (extrapolated smoothly for HSC M45–M100 per IS 10262:2019 / IS 16700:2017)
  const getWsdSigmaCbc = (fc: number) =>
    fc <= 15 ? 5.0
    : fc <= 20 ? 7.0
    : fc <= 25 ? 8.5
    : fc <= 30 ? 10.0
    : fc <= 35 ? 11.5
    : fc <= 40 ? 13.0
    : 13.0 + (fc - 40) * 0.3;

  const rcOv = frame.rcOverrides;
  const isDuctileMember = Boolean(rcOv?.ductileIS13920 ?? designSpecs?.ductileIS13920);

  if (!isColumn) {
    // --- RC BEAM DESIGN (ETABS / STAAD / IS 456 Cl. 22.6, 23.2, 26.5, 38, 40, 41; IS 13920 Cl. 6.2; SP 16; SP 34) ---
    const clearCover = designSpecs?.clearCoverBeam || 25;
    const barDia = rcOv?.mainBarDia || designSpecs?.mainBarDiaBeam || 16;
    const stirrupDiaDefault = rcOv?.stirrupDia || designSpecs?.stirrupDia || 8;
    const stirrupLegsDefault = rcOv?.stirrupLegs || designSpecs?.stirrupLegs || 2;

    const d_prime = clearCover + stirrupDiaDefault + barDia / 2;
    let d_mm = Math.max(40, h_mm - d_prime);
    const minClearBarSpacingInit = Math.max(barDia, 25);
    const availBarWidthInit = Math.max(0, b_mm - 2 * clearCover - 2 * stirrupDiaDefault);
    const maxBarsPerLayerInit = Math.max(1, Math.floor((availBarWidthInit + minClearBarSpacingInit) / (barDia + minClearBarSpacingInit)));
    const computeMultiLayerCentroidFromFace = (barCount: number, perLayer: number, sDia: number): number => {
      const layerPitch = barDia + Math.max(barDia, 25); // IS 456 Cl. 26.3.2 min vertical clear spacing = max(barDia, 25mm)
      const baseOff = clearCover + sDia + barDia / 2;
      let rem = Math.max(1, barCount);
      let weightedSum = 0;
      let layerIdx = 0;
      while (rem > 0) {
        const take = Math.min(perLayer, rem);
        weightedSum += take * (baseOff + layerIdx * layerPitch);
        rem -= take;
        layerIdx += 1;
      }
      return weightedSum / Math.max(1, barCount);
    };

    let xu_max_over_d = 0.46;
    if (fy <= 250) xu_max_over_d = 0.53;
    else if (fy <= 415) xu_max_over_d = 0.48;
    else if (fy <= 500) xu_max_over_d = 0.46;
    else xu_max_over_d = 0.44;

    const alphaBlock = (0.67 / gammaC) * 0.8095; // 0.3616 at gammaC=1.5
    const fyd = fy / gammaS; // 0.8696 * fy at gammaS=1.15
    const Ru_lim = alphaBlock * xu_max_over_d * (1 - 0.416 * xu_max_over_d);
    const Mu_lim = Ru_lim * fck * b_mm * d_mm * d_mm * 1e-6; // kNm

    const sigmaCbc = getWsdSigmaCbc(fck);
    const mModular = 280 / (3 * sigmaCbc);
    const sigmaSt = fy <= 250 ? 140 : fy <= 415 ? 230 : 275; // IS 456 Table 22 (Fe500 tension = 275 MPa)
    const sigmaCompWsd = fy <= 250 ? 130 : 190;
    const kBal = (mModular * sigmaCbc) / (mModular * sigmaCbc + sigmaSt);
    const jBal = 1 - kBal / 3;
    const M_bal_wsd = 0.5 * sigmaCbc * kBal * jBal * b_mm * d_mm * d_mm * 1e-6;

    const astMin = (0.85 * b_mm * d_mm) / fy;
    // IS 456 Cl. 26.5.1.1(b): max 4% tension/compression steel; IS 13920:2016 Cl. 6.2.2: max 2.5% ductile beams
    const maxBeamSteelFrac = Math.min(
      isDuctileMember ? 0.025 : 0.04,
      Math.max(0.01, (rcOv?.maxSteelPct ?? (isDuctileMember ? 2.5 : 4.0)) / 100)
    );
    const astMax = maxBeamSteelFrac * b_mm * h_mm;

    // Exact IS 456 Cl. 38.1 / Fig. 23A compression steel stress at xu = xu_max
    const xuMax_mm = xu_max_over_d * d_mm;
    const epsScBeam = 0.0035 * Math.max(0, 1 - d_prime / Math.max(1, xuMax_mm));
    const fscBeam = Math.max(0, Math.abs(evalIS456SteelStress(epsScBeam, fy, gammaS)));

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
        const sigmaScElastic = Math.min(
          sigmaCompWsd,
          (1.5 * mModular - 1) * sigmaCbc * ((kBal * d_mm - d_prime) / Math.max(1, kBal * d_mm))
        );
        const ascReq = (M2 * 1e6) / (Math.max(50, sigmaScElastic) * (d_mm - d_prime));
        const astReq = Math.max(astMin, ast1 + ast2);
        const cls = (astReq > astMax || ascReq > astMax)
          ? 'Over Reinforced (Fails Limit State)'
          : 'Doubly Reinforced (WSD)';
        return { ast: astReq, asc: ascReq, cls };
      }

      const c1 = (0.416 * fyd) / (alphaBlock * fck);
      const term = 1 - (4 * c1 * mAbs * 1e6) / (fyd * b_mm * d_mm * d_mm);
      if (mAbs <= Mu_lim && term >= 0) {
        const astReq = Math.max(astMin, ((b_mm * d_mm) / (2 * c1)) * (1 - Math.sqrt(term)));
        return {
          ast: astReq,
          asc: 0,
          cls: astReq > astMax ? 'Over Reinforced (Fails Limit State)' : 'Singly Reinforced',
        };
      }

      const Mu2 = Math.max(0, mAbs - Mu_lim);
      const fccBlock = (0.67 / gammaC) * fck; // 0.4467 * fck at gammaC=1.5
      const netFsc = Math.max(50, fscBeam - fccBlock);
      const ascReq = (Mu2 * 1e6) / (netFsc * Math.max(20, d_mm - d_prime));
      const ast1 = (alphaBlock * fck * b_mm * xuMax_mm) / fyd;
      const ast2 = (ascReq * netFsc) / fyd;
      const astReq = Math.max(astMin, ast1 + ast2);
      const cls = (astReq > astMax || ascReq > astMax)
        ? 'Over Reinforced (Fails Limit State)'
        : 'Doubly Reinforced';
      return { ast: astReq, asc: ascReq, cls };
    };

    // Interpolate design moments at face of support (Cl. 22.6.1) and shear at d from face (Cl. 22.6.2 / 40.3)
    const interpStationAt = (xTarget: number): FrameStationResult => {
      if (stations.length === 0) return { x: xTarget, axial: 0, shear: 0, shearZ: 0, torsion: 0, moment: 0, momentY: 0, deflection: 0 };
      if (xTarget <= stations[0].x) return stations[0];
      if (xTarget >= stations[stations.length - 1].x) return stations[stations.length - 1];
      for (let i = 0; i < stations.length - 1; i++) {
        const s1 = stations[i], s2 = stations[i + 1];
        if (xTarget >= s1.x && xTarget <= s2.x) {
          const t = (xTarget - s1.x) / Math.max(1e-9, s2.x - s1.x);
          return {
            x: xTarget,
            axial: s1.axial + t * (s2.axial - s1.axial),
            shear: s1.shear + t * (s2.shear - s1.shear),
            shearZ: (s1.shearZ || 0) + t * ((s2.shearZ || 0) - (s1.shearZ || 0)),
            torsion: (s1.torsion || 0) + t * ((s2.torsion || 0) - (s1.torsion || 0)),
            moment: s1.moment + t * (s2.moment - s1.moment),
            momentY: (s1.momentY || 0) + t * ((s2.momentY || 0) - (s1.momentY || 0)),
            deflection: s1.deflection + t * (s2.deflection - s1.deflection),
          };
        }
      }
      return stations[0];
    };

    const cI = Math.max(0, steelOptions?.endSupportDepthI || 0);
    const cJ = Math.max(0, steelOptions?.endSupportDepthJ || 0);
    const xFaceI = Math.min(0.12 * L, cI * 0.5);
    const xFaceJ = L - Math.min(0.12 * L, cJ * 0.5);

    const hasPointLoadNearFace = (fromLeft: boolean): boolean =>
      frame.loads.some((ld) => {
        if (ld.type !== 'Point') return false;
        const pos = (ld.offset ?? 0.5) * L;
        return fromLeft ? pos < xFaceI + 1.5 * (d_mm / 1000) : pos > xFaceJ - 1.5 * (d_mm / 1000);
      });

    const xCritShearI = cI > 0 && !hasPointLoadNearFace(true) ? Math.min(0.25 * L, xFaceI + d_mm / 1000) : xFaceI;
    const xCritShearJ = cJ > 0 && !hasPointLoadNearFace(false) ? Math.max(0.75 * L, xFaceJ - d_mm / 1000) : xFaceJ;

    const momEvalStations: FrameStationResult[] = [];
    const shearEvalStations: FrameStationResult[] = [];
    if (stations.length > 0) {
      momEvalStations.push(interpStationAt(xFaceI));
      for (const st of stations) {
        if (st.x > xFaceI + 1e-6 && st.x < xFaceJ - 1e-6) momEvalStations.push(st);
      }
      momEvalStations.push(interpStationAt(xFaceJ));

      shearEvalStations.push(interpStationAt(xCritShearI));
      for (const st of stations) {
        if (st.x > xCritShearI + 1e-6 && st.x < xCritShearJ - 1e-6) shearEvalStations.push(st);
      }
      shearEvalStations.push(interpStationAt(xCritShearJ));
    }

    const minorBendFactor = steelOptions?.hasSupportingSlab ? 0 : h_mm / Math.max(1, b_mm);
    let maxConcurrentDirectM = 0;
    for (const st of momEvalStations) {
      const mConc = Math.abs(st.moment) + Math.abs(st.momentY || 0) * minorBendFactor;
      if (mConc > maxConcurrentDirectM) maxConcurrentDirectM = mConc;
    }

    let designShearY = 0;
    let designShearZ = 0;
    for (const st of shearEvalStations) {
      designShearY = Math.max(designShearY, Math.abs(st.shear));
      designShearZ = Math.max(designShearZ, Math.abs(st.shearZ || 0));
    }
    if (shearEvalStations.length === 0) {
      designShearY = maxShearY;
      designShearZ = maxShearZ;
    }

    // IS 456 Cl. 41 Torsion & Equivalent Bending / Shear
    // Threshold: ignore minor monolithic frame compatibility twist (Tu <= 0.15 * T_cr or <= 1.0 kNm; with cracked 0.1J compatibility is ~0.2–1.5 kNm)
    const tCrApproxKNm = 0.08 * Math.sqrt(fck) * b_mm * b_mm * h_mm * 1e-6;
    const Tu_kNm = maxTorsion;
    const hasSignificantTorsion = Tu_kNm > Math.max(1.0, 0.20 * tCrApproxKNm);
    const Mt_kNm = hasSignificantTorsion ? Tu_kNm * ((1 + h_mm / Math.max(1, b_mm)) / 1.7) : 0;

    let astTopLeft = astMin, astBotLeft = astMin;
    let astTopMid = astMin, astBotMid = astMin;
    let astTopRight = astMin, astBotRight = astMin;
    let ascTopNeeded = 0;
    let ascBotNeeded = 0;
    let midSpanAstReq = astMin;

    if (momEvalStations.length > 0) {
      let M_L_pos = 0, M_L_neg = 0;
      let M_M_pos = 0, M_M_neg = 0;
      let M_R_pos = 0, M_R_neg = 0;

      for (const st of momEvalStations) {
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

      const effM = (mv: number) => Math.abs(mv) > 1e-4 ? Math.abs(mv) + Mt_kNm : Mt_kNm;
      const rLP = getAstRequired(effM(M_L_pos));
      const rLN = getAstRequired(effM(M_L_neg));
      const rMP = getAstRequired(effM(M_M_pos));
      const rMN = getAstRequired(effM(M_M_neg));
      const rRP = getAstRequired(effM(M_R_pos));
      const rRN = getAstRequired(effM(M_R_neg));

      astBotLeft = rLP.ast; astTopLeft = rLN.ast;
      astBotMid = rMP.ast;  astTopMid = rMN.ast;
      astBotRight = rRP.ast; astTopRight = rRN.ast;
      midSpanAstReq = Math.max(rMP.ast, astMin);

      // Place compression steel strictly in the compressed face! (+M compresses Top; -M compresses Bottom)
      ascTopNeeded = Math.max(rLP.asc, rMP.asc, rRP.asc);
      ascBotNeeded = Math.max(rLN.asc, rMN.asc, rRN.asc);
    }

    const Mu_direct = maxConcurrentDirectM;
    const Mu_design = Mu_direct + Mt_kNm;
    const resMax = getAstRequired(Mu_design);
    const torsionRevAst = hasSignificantTorsion && Mt_kNm > Mu_direct ? getAstRequired(Mt_kNm - Mu_direct).ast : 0;
    const astRequired = resMax.ast;
    const ascRequired = Math.max(resMax.asc, torsionRevAst);
    const sectionClass = hasSignificantTorsion ? `${resMax.cls} (+Cl.41 Torsion)` : resMax.cls;

    const singleBarArea = (Math.PI * barDia * barDia) / 4;
    const minHangerArea = 2 * ((Math.PI * 12 * 12) / 4); // Standard 2-T12 hanger steel in beams
    const astBotMaxInit = Math.max(astBotLeft, astBotMid, astBotRight, ascBotNeeded, astMin);
    const astTopMaxInit = Math.max(astTopLeft, astTopMid, astTopRight, ascTopNeeded, astMin);

    let botBarsCount = Math.max(2, Math.ceil(Math.max(astBotMaxInit, Mu_direct > 0 && astRequired > Math.max(astBotMaxInit, astTopMaxInit) ? astRequired : 0) / singleBarArea));
    let topBarsCount = Math.max(2, Math.ceil(astTopMaxInit / singleBarArea));
    let numBarsMax = Math.max(botBarsCount, topBarsCount, Math.ceil(astRequired / singleBarArea));

    // Exact multi-layer effective depth deduction per IS 456 Cl. 26.3.2 / SP 34 (re-checks bending & Ast with reduced d_eff)
    const govLayerBars = Math.max(botBarsCount, topBarsCount, numBarsMax);
    const d_prime_actual = computeMultiLayerCentroidFromFace(govLayerBars, maxBarsPerLayerInit, stirrupDiaDefault);
    const d_mm_actual = Math.max(40, h_mm - d_prime_actual);
    const hasMultiLayerDrop = d_mm_actual < d_mm - 0.5;
    const d_eff_flex = hasMultiLayerDrop ? d_mm_actual : d_mm;
    const d_mm_orig = d_mm;
    d_mm = d_eff_flex;
    const xuMax_actual_mm = xu_max_over_d * d_eff_flex;
    const Mu_lim_actual = Ru_lim * fck * b_mm * d_eff_flex * d_eff_flex * 1e-6;
    const M_bal_wsd_actual = 0.5 * sigmaCbc * kBal * jBal * b_mm * d_eff_flex * d_eff_flex * 1e-6;
    const epsScBeam_actual = 0.0035 * Math.max(0, 1 - d_prime / Math.max(1, xuMax_actual_mm));
    const fscBeam_actual = Math.max(0, Math.abs(evalIS456SteelStress(epsScBeam_actual, fy, gammaS)));

    let astRequiredFinal = astRequired;
    let ascRequiredFinal = ascRequired;
    if (hasMultiLayerDrop && d_eff_flex > d_prime + 5) {
      const getAstAtActualD = (Mu_val: number): { ast: number; asc: number } => {
        const mAbs = Math.abs(Mu_val);
        if (isConcreteWSD) {
          if (mAbs <= M_bal_wsd_actual) {
            return { ast: Math.max(astMin, (mAbs * 1e6) / (sigmaSt * jBal * d_eff_flex)), asc: 0 };
          }
          const M2 = mAbs - M_bal_wsd_actual;
          const ast1 = (M_bal_wsd_actual * 1e6) / (sigmaSt * jBal * d_eff_flex);
          const ast2 = (M2 * 1e6) / (sigmaSt * (d_eff_flex - d_prime));
          const sSc = Math.min(sigmaCompWsd, (1.5 * mModular - 1) * sigmaCbc * ((kBal * d_eff_flex - d_prime) / Math.max(1, kBal * d_eff_flex)));
          return { ast: Math.max(astMin, ast1 + ast2), asc: (M2 * 1e6) / (Math.max(50, sSc) * (d_eff_flex - d_prime)) };
        }
        const c1 = (0.416 * fyd) / (alphaBlock * fck);
        const term = 1 - (4 * c1 * mAbs * 1e6) / (fyd * b_mm * d_eff_flex * d_eff_flex);
        if (mAbs <= Mu_lim_actual && term >= 0) {
          return { ast: Math.max(astMin, ((b_mm * d_eff_flex) / (2 * c1)) * (1 - Math.sqrt(term))), asc: 0 };
        }
        const Mu2 = Math.max(0, mAbs - Mu_lim_actual);
        const fccBlock = (0.67 / gammaC) * fck;
        const netFsc = Math.max(50, fscBeam_actual - fccBlock);
        const ascR = (Mu2 * 1e6) / (netFsc * Math.max(20, d_eff_flex - d_prime));
        const ast1 = (alphaBlock * fck * b_mm * xuMax_actual_mm) / fyd;
        const ast2 = (ascR * netFsc) / fyd;
        return { ast: Math.max(astMin, ast1 + ast2), asc: ascR };
      };
      const effM = (mv: number) => Math.abs(mv) > 1e-4 ? Math.abs(mv) + Mt_kNm : Mt_kNm;
      if (momEvalStations.length > 0) {
        let M_L_pos = 0, M_L_neg = 0, M_M_pos = 0, M_M_neg = 0, M_R_pos = 0, M_R_neg = 0;
        for (const st of momEvalStations) {
          const m = st.moment;
          if (st.x <= L / 3) { if (m > M_L_pos) M_L_pos = m; if (m < M_L_neg) M_L_neg = m; }
          else if (st.x <= (2 * L) / 3) { if (m > M_M_pos) M_M_pos = m; if (m < M_M_neg) M_M_neg = m; }
          else { if (m > M_R_pos) M_R_pos = m; if (m < M_R_neg) M_R_neg = m; }
        }
        const rLP2 = getAstAtActualD(effM(M_L_pos));
        const rLN2 = getAstAtActualD(effM(M_L_neg));
        const rMP2 = getAstAtActualD(effM(M_M_pos));
        const rMN2 = getAstAtActualD(effM(M_M_neg));
        const rRP2 = getAstAtActualD(effM(M_R_pos));
        const rRN2 = getAstAtActualD(effM(M_R_neg));
        astBotLeft = Math.max(astBotLeft, rLP2.ast); astTopLeft = Math.max(astTopLeft, rLN2.ast);
        astBotMid = Math.max(astBotMid, rMP2.ast); astTopMid = Math.max(astTopMid, rMN2.ast);
        astBotRight = Math.max(astBotRight, rRP2.ast); astTopRight = Math.max(astTopRight, rRN2.ast);
        midSpanAstReq = Math.max(midSpanAstReq, rMP2.ast, astMin);
        ascTopNeeded = Math.max(ascTopNeeded, rLP2.asc, rMP2.asc, rRP2.asc);
        ascBotNeeded = Math.max(ascBotNeeded, rLN2.asc, rMN2.asc, rRN2.asc);
      }
      const resMax2 = getAstAtActualD(Mu_design);
      const rev2 = hasSignificantTorsion && Mt_kNm > Mu_direct ? getAstAtActualD(Mt_kNm - Mu_direct).ast : 0;
      astRequiredFinal = Math.max(astRequired, resMax2.ast);
      ascRequiredFinal = Math.max(ascRequired, resMax2.asc, rev2);
      const astBotMax2 = Math.max(astBotLeft, astBotMid, astBotRight, ascBotNeeded, astMin);
      const astTopMax2 = Math.max(astTopLeft, astTopMid, astTopRight, ascTopNeeded, astMin);
      botBarsCount = Math.max(2, Math.ceil(Math.max(astBotMax2, Mu_direct > 0 && astRequiredFinal > Math.max(astBotMax2, astTopMax2) ? astRequiredFinal : 0) / singleBarArea));
      topBarsCount = Math.max(2, Math.ceil(astTopMax2 / singleBarArea));
      numBarsMax = Math.max(botBarsCount, topBarsCount, Math.ceil(astRequiredFinal / singleBarArea));
    }

    const astProvided = numBarsMax * singleBarArea;
    const ascProvided = ascRequiredFinal > 0 ? Math.max(2, Math.ceil(ascRequiredFinal / singleBarArea)) * singleBarArea : minHangerArea;
    // Compression steel strictly present at mid-span for IS 456 Cl. 23.2.1 Fig. 5 kc (NOT support negative-moment asc)
    const midSpanAscReq = momEvalStations.length > 0
      ? getAstRequired(Math.max(0, ...momEvalStations.filter((st) => st.x > L / 3 && st.x <= (2 * L) / 3).map((st) => Math.max(0, st.moment) + Mt_kNm))).asc
      : 0;
    const midSpanAscProv = midSpanAscReq > 0 ? Math.max(2, Math.ceil(midSpanAscReq / singleBarArea)) * singleBarArea : 0;
    const ptRequired = (astRequiredFinal / (b_mm * d_eff_flex)) * 100;
    const ptProvided = (astProvided / (b_mm * d_eff_flex)) * 100;
    const ptMidProvided = Math.max(2, Math.ceil(midSpanAstReq / singleBarArea)) * singleBarArea / (b_mm * d_eff_flex) * 100;
    const pcMidProvided = (midSpanAscProv / (b_mm * d_eff_flex)) * 100;
    const mainBarsText = `${numBarsMax}-T${barDia} (${astProvided.toFixed(0)} mm² provided)`;

    const Mu_ref = isConcreteWSD ? M_bal_wsd_actual : Mu_lim_actual;
    const fccBlockProv = (0.67 / gammaC) * fck;
    const astEffSingle = Math.min(astProvided, (alphaBlock * fck * b_mm * xuMax_actual_mm) / fyd);
    const xuProv = Math.min(xuMax_actual_mm, (fyd * astEffSingle) / (alphaBlock * fck * b_mm));
    const ascProvForCap = Math.min(
      Math.max(0, astProvided * fyd - alphaBlock * fck * b_mm * xuMax_actual_mm) / Math.max(50, fscBeam_actual - fccBlockProv),
      ascRequiredFinal > 0 ? Math.max(2, Math.ceil(ascRequiredFinal / singleBarArea)) * singleBarArea : 0
    );
    const wsdAscProv = ascRequiredFinal > 0 ? Math.max(2, Math.ceil(ascRequiredFinal / singleBarArea)) * singleBarArea : 0;
    const wsdAst1 = (M_bal_wsd_actual * 1e6) / (sigmaSt * jBal * d_eff_flex);
    const wsdSigmaScElastic = Math.min(
      sigmaCompWsd,
      (1.5 * mModular - 1) * sigmaCbc * ((kBal * d_eff_flex - d_prime) / Math.max(1, kBal * d_eff_flex))
    );
    const wsdM2Comp = (wsdAscProv * Math.max(50, wsdSigmaScElastic) * Math.max(20, d_eff_flex - d_prime)) * 1e-6;
    const wsdM2Tens = (Math.max(0, astProvided - wsdAst1) * sigmaSt * Math.max(20, d_eff_flex - d_prime)) * 1e-6;
    const Mu_prov = isConcreteWSD
      ? (ascRequiredFinal > 0
          ? M_bal_wsd_actual + Math.min(wsdM2Comp, wsdM2Tens)
          : Math.min(M_bal_wsd_actual, (sigmaSt * astProvided * jBal * d_eff_flex) * 1e-6))
      : (ascRequiredFinal > 0
          ? Mu_lim_actual + (ascProvForCap * Math.max(50, fscBeam_actual - fccBlockProv) * Math.max(20, d_eff_flex - d_prime)) * 1e-6
          : (fyd * astEffSingle * Math.max(20, d_eff_flex - 0.416 * xuProv)) * 1e-6);
    void ascProvided;
    void d_mm_orig;

    // IS 456 Cl. 40 + Cl. 41.3 Shear & Torsion with auto-stepping stirrup diameter & legs (never false-fail below tau_c_max)
    const fyShear = Math.min(415, fy);
    const fydShear = isConcreteWSD ? (fy <= 250 ? 140 : 230) : fyShear / gammaS;

    const Vu_abs = Math.hypot(designShearY, designShearZ);
    const Ve_kN = hasSignificantTorsion ? Vu_abs + 1.6 * (Tu_kNm / Math.max(0.05, b_mm / 1000)) : Vu_abs;
    const tau_v = (Ve_kN * 1000) / (b_mm * d_mm);
    let tau_c = getIS456TauC(fck, ptProvided);
    let tau_c_max = getIS456TauCMax(fck);
    if (isConcreteWSD) {
      tau_c *= 0.62;
      tau_c_max *= 0.62;
    }

    const barsHoldingLegs = Math.min(topBarsCount, botBarsCount);
    const geoBeamStirrup = resolveStirrupConfigurationIS({
      memberType: 'Beam',
      bMm: b_mm,
      hMm: h_mm,
      clearCoverMm: clearCover,
      mainBarDiaMm: barDia,
      tieDiaMm: stirrupDiaDefault,
      barsCount: barsHoldingLegs,
      userMinLegs: stirrupLegsDefault,
      isDuctile: isDuctileMember,
      hasSignificantTorsion,
    });
    const isBeamStirrupConstructable = (tryDia: number, tryLegs: number): boolean => {
      if (tryLegs <= 2) return true;
      const minClearBar = Math.max(barDia, 25);
      const availW = Math.max(0, b_mm - 2 * clearCover - 2 * tryDia);
      const maxPerLayer = Math.max(1, Math.floor((availW + minClearBar) / (barDia + minClearBar)));
      const maxLegsByBars = Math.max(2, Math.min(topBarsCount, botBarsCount, maxPerLayer));
      if (tryLegs > maxLegsByBars) return false;
      const clearBetweenLegs = (b_mm - 2 * clearCover - 2 * tryDia - tryLegs * tryDia) / Math.max(1, tryLegs - 1);
      return clearBetweenLegs >= Math.max(25, barDia);
    };
    let chosenStirrupDia = stirrupDiaDefault;
    let chosenStirrupLegs: number = isBeamStirrupConstructable(stirrupDiaDefault, geoBeamStirrup.legs)
      ? geoBeamStirrup.legs
      : 2;
    let beamSteppedByShear = false;
    const evalStirrupSpacing = (sDia: number, sLegs: number) => {
      const Asv = sLegs * ((Math.PI * sDia * sDia) / 4);
      const AsvClosed = 2 * ((Math.PI * sDia * sDia) / 4);
      // IS 456 Cl. 41.4.3 exact b1/d1 corner-bar C/C and x1/y1 stirrup dimensions
      const b1_mm = Math.max(30, b_mm - 2 * clearCover - 2 * sDia - barDia);
      const d1_mm = Math.max(30, h_mm - 2 * clearCover - 2 * sDia - barDia);
      const x1_mm = b1_mm + sDia + barDia;
      const y1_mm = d1_mm + sDia + barDia;
      const svMax = hasSignificantTorsion
        ? Math.min(x1_mm, (x1_mm + y1_mm) / 4, 0.75 * d_mm, 300, (fydShear * Asv) / (0.4 * b_mm))
        : Math.min(0.75 * d_mm, 300, (fydShear * Asv) / (0.4 * b_mm));
      let svReq = svMax;
      if (tau_v > tau_c) {
        if (hasSignificantTorsion) {
          const asvOverSv_T = (Tu_kNm * 1e6) / (b1_mm * d1_mm * fydShear) + (Vu_abs * 1e3) / (2.5 * d1_mm * fydShear);
          const asvOverSv_Vmin = ((Math.max(0, tau_v - tau_c)) * b_mm) / fydShear;
          svReq = Math.min(AsvClosed / Math.max(1e-6, asvOverSv_T), Asv / Math.max(1e-6, asvOverSv_Vmin, (0.4 * b_mm) / fydShear));
        } else {
          const Vus = Vu_abs - tau_c * b_mm * d_mm * 1e-3;
          svReq = (fydShear * Asv * d_mm) / (Math.max(0.5, Vus) * 1000);
        }
      }
      return { svReq, svMax };
    };

    let { svReq, svMax } = evalStirrupSpacing(chosenStirrupDia, chosenStirrupLegs);
    if (tau_v <= tau_c_max && svReq < 75) {
      // Prefer stepping stirrup diameter first (T8 -> T10 -> T12 -> T16) at current legs BEFORE stepping legs
      const candidates: [number, number][] = [
        [10, chosenStirrupLegs],
        [12, chosenStirrupLegs],
        [16, chosenStirrupLegs],
        [chosenStirrupDia, Math.max(4, chosenStirrupLegs)],
        [10, Math.max(4, chosenStirrupLegs)],
        [12, Math.max(4, chosenStirrupLegs)],
        [16, Math.max(4, chosenStirrupLegs)],
      ];
      if (b_mm >= 300) {
        candidates.push([10, Math.max(6, chosenStirrupLegs)], [12, Math.max(6, chosenStirrupLegs)], [16, Math.max(6, chosenStirrupLegs)]);
      }
      if (b_mm >= 600) {
        candidates.push([12, Math.max(8, chosenStirrupLegs)], [16, Math.max(8, chosenStirrupLegs)]);
      }
      for (const [tryDia, tryLegs] of candidates) {
        if (tryDia < chosenStirrupDia && tryLegs <= chosenStirrupLegs) continue;
        if (!isBeamStirrupConstructable(tryDia, tryLegs)) continue;
        const resTry = evalStirrupSpacing(tryDia, tryLegs);
        if (resTry.svReq > svReq) {
          if (tryLegs > geoBeamStirrup.legs) beamSteppedByShear = true;
          chosenStirrupDia = tryDia;
          chosenStirrupLegs = tryLegs;
          svReq = resTry.svReq;
          svMax = resTry.svMax;
        }
        if (svReq >= 75) break;
      }
    }
    const finalBeamStirrup = resolveStirrupConfigurationIS({
      memberType: 'Beam',
      bMm: b_mm,
      hMm: h_mm,
      clearCoverMm: clearCover,
      mainBarDiaMm: barDia,
      tieDiaMm: chosenStirrupDia,
      barsCount: barsHoldingLegs,
      userMinLegs: chosenStirrupLegs,
      isDuctile: isDuctileMember,
      hasSignificantTorsion,
      steppedByShear: beamSteppedByShear,
      previousGeoLegs: geoBeamStirrup.legs,
    });
    chosenStirrupLegs = finalBeamStirrup.legs;
    let beamStirrupCongested = false;

    let svRounded = Math.max(0, Math.floor(svMax / 10) * 10);
    let shearStirrupsText = '';
    let shear_ratio = tau_v / tau_c_max;

    if (tau_v > tau_c_max) {
      shearStirrupsText = `Shear/Torsion fails tau_ve > tau_c,max (${tau_v.toFixed(2)} > ${tau_c_max.toFixed(2)} MPa). Increase section.`;
      svRounded = Math.max(50, Math.min(75, Math.floor(svMax)));
    } else if (svMax < 75) {
      beamStirrupCongested = true;
      svRounded = Math.max(10, Math.floor(svMax));
      shear_ratio = Math.max(shear_ratio, 75 / Math.max(1, svMax));
      shearStirrupsText = `${chosenStirrupLegs}L-T${chosenStirrupDia} @ ${svRounded} c/c (Max spacing <75mm — congested)`;
    } else if (tau_v <= tau_c) {
      shearStirrupsText = `${chosenStirrupLegs}L-T${chosenStirrupDia} @ ${svRounded} c/c (Nominal)`;
    } else if (svReq < 75) {
      beamStirrupCongested = true;
      svRounded = 75;
      shear_ratio = Math.max(shear_ratio, 75 / Math.max(1, svReq));
      shearStirrupsText = `${chosenStirrupLegs}L-T${chosenStirrupDia} @ 75 c/c (Congested, req ${svReq.toFixed(0)}mm)`;
    } else {
      svRounded = Math.max(75, Math.floor(Math.min(svReq, svMax) / 10) * 10);
      const desc = hasSignificantTorsion ? `Torsion Ve=${Ve_kN.toFixed(1)} kN` : `Shear Vus=${(Ve_kN - tau_c * b_mm * d_mm * 1e-3).toFixed(1)} kN`;
      shearStirrupsText = `${chosenStirrupLegs}L-T${chosenStirrupDia} @ ${svRounded} c/c (${desc})`;
    }

    // IS 13920:2016 Cl. 6.3.5 beam end-zone confining spacing & length (2d)
    const beamConfiningZoneLengthMm = isDuctileMember
      ? Math.round(Math.min((L * 1000) / 2, 2 * d_mm))
      : undefined;
    const beamConfiningSpacingMm = isDuctileMember
      ? Math.min(svRounded, Math.max(50, Math.floor(Math.min(d_mm / 4, 8 * barDia, 100))))
      : undefined;

    // IS 456 Cl. 23.2.1 Span / Effective Depth Serviceability Check (reported cleanly; does NOT artificially FAIL beam ULS strength like ETABS/STAAD)
    const clearL_mm = (steelOptions?.clearLengthM || L) * 1000;
    const mStart = stations.length > 0 ? Math.abs(stations[0].moment) : 0;
    const mEnd = stations.length > 0 ? Math.abs(stations[stations.length - 1].moment) : 0;
    const vStart = stations.length > 0 ? Math.abs(stations[0].shear) : 0;
    const vEnd = stations.length > 0 ? Math.abs(stations[stations.length - 1].shear) : 0;
    const autoCantilever =
      stations.length >= 2 &&
      ((mEnd < 0.01 * Math.max(0.1, maxMomentZ) && vEnd < 0.01 * Math.max(0.1, Vu_abs) && mStart >= 0.90 * Math.max(0.1, maxMomentZ)) ||
       (mStart < 0.01 * Math.max(0.1, maxMomentZ) && vStart < 0.01 * Math.max(0.1, Vu_abs) && mEnd >= 0.90 * Math.max(0.1, maxMomentZ)));
    const isCantilever = steelOptions?.isCantilever ?? autoCantilever;
    const isSimplySupported =
      !isCantilever &&
      (Boolean(frame.releases?.m3I && frame.releases?.m3J) ||
       (stations.length >= 2 && mStart < 0.05 * Math.max(0.1, maxMomentZ) && mEnd < 0.05 * Math.max(0.1, maxMomentZ)));
    const basicLd = isCantilever ? 7 : isSimplySupported ? 20 : 26;
    // IS 456:2000 Cl. 23.2.1(a): for non-cantilever spans > 10 m, multiply basic L/d by (10 / span_m)
    const spanOver10Factor = !isCantilever && clearL_mm > 10000 ? 10000 / clearL_mm : 1.0;
    const midProvArea = Math.max(2, Math.ceil(midSpanAstReq / singleBarArea)) * singleBarArea;
    const { kt, kc } = computeIS456DeflectionFactors(fy, ptMidProvided, pcMidProvided, midSpanAstReq, midProvArea);
    const ldLimit = Number((basicLd * spanOver10Factor * kt * kc).toFixed(2));
    const ldActual = Number((clearL_mm / d_mm).toFixed(2));
    const ldRatio = ldActual / Math.max(1, ldLimit);
    const deflectionPass = ldActual <= ldLimit;

    const maxSteelRatio = Math.max(astRequiredFinal, ascRequiredFinal) / astMax;
    const bending_ratio = maxSteelRatio > 1.0
      ? maxSteelRatio
      : Mu_design / Math.max(0.1, Mu_prov);

    // IS 456:2000 Cl. 23.2 Limit State of Serviceability + Strength: a beam violating L/d (or 10/L) MUST NOT report PASS
    const ratio = Math.max(bending_ratio, shear_ratio, ldRatio > 1.0 ? ldRatio : 0);
    const governingForce: FrameDesignResult['governingForce'] =
      shear_ratio >= bending_ratio && shear_ratio >= (ldRatio > 1.0 ? ldRatio : 0) && shear_ratio > 0
        ? 'Shear'
        : ldRatio > 1.0 && ldRatio > bending_ratio
          ? 'Deflection'
          : 'Bending';
    const design_Vn = (tau_c_max * b_mm * d_mm) / 1000;
    const ldWarn = !deflectionPass
      ? `L/d FAIL (IS 456 Cl. 23.2.1${spanOver10Factor < 1 ? 'a, 10/L applied' : ''}): ${ldActual.toFixed(1)} > ${ldLimit.toFixed(1)}.`
      : undefined;
    const multiLayerNote = hasMultiLayerDrop
      ? `Multi-layer d reduced to ${Math.round(d_mm)} mm (from ${Math.round(d_mm_orig)} mm).`
      : undefined;
    // IS 456 Cl. 26.5.1.3 (flexural D > 750 mm) & Cl. 26.5.1.7(b) (torsion D > 450 mm) side-face reinforcement
    const sideFaceSteelReqMm2 =
      h_mm > 750 || (hasSignificantTorsion && h_mm > 450)
        ? 0.001 * b_mm * h_mm
        : 0;
    const sfrNote =
      sideFaceSteelReqMm2 > 0
        ? `${h_mm > 750 ? 'IS 456 Cl. 26.5.1.3' : 'IS 456 Cl. 26.5.1.7(b) (torsion, D>450mm)'} side-face rebar required: ${sideFaceSteelReqMm2.toFixed(0)} mm² total (0.05% each face, spacing <= ${Math.min(300, Math.round(b_mm))} mm).`
        : undefined;
    // IS 456 Cl. 26.3.2 clear horizontal bar spacing check (25 mm min assuming 20 mm agg, or bar dia)
    const minClearBarSpacing = Math.max(barDia, 25);
    const availBarWidth = Math.max(0, b_mm - 2 * clearCover - 2 * chosenStirrupDia);
    const maxBarsPerLayer = Math.max(1, Math.floor((availBarWidth + minClearBarSpacing) / (barDia + minClearBarSpacing)));
    const layersNeeded = Math.ceil(Math.max(topBarsCount, botBarsCount) / maxBarsPerLayer);
    const congestionNote =
      layersNeeded > 2
        ? `SP 34 / IS 456 Cl. 26.3.2 congestion: ${Math.max(topBarsCount, botBarsCount)}-T${barDia} in b=${Math.round(b_mm)}mm needs ${layersNeeded} layers (${maxBarsPerLayer}/layer); widen beam or increase bar dia.`
        : undefined;
    const wsdExtrapNote =
      isConcreteWSD && fck > 40
        ? `WSD Table 21 note: M${Math.round(fck)} exceeds tabulated IS 456 WSD limit (M40); permissible stresses extrapolated.`
        : undefined;
    const ductileBeamNote =
      isDuctileMember && (b_mm < 200 || b_mm / Math.max(1, h_mm) < 0.3)
        ? `IS 13920 Cl. 6.1.1/6.1.2 advisory: b=${Math.round(b_mm)}mm or b/D=${(b_mm / Math.max(1, h_mm)).toFixed(2)} below 200mm / 0.30.`
        : undefined;
    const combinedBeamNote = [ldWarn, multiLayerNote, sfrNote, congestionNote, wsdExtrapNote, ductileBeamNote].filter(Boolean).join(' ') || undefined;
    let beamRemedy: string | undefined;
    if (ratio > 1.0) {
      if (tau_v > tau_c_max) {
        beamRemedy = `IS 456 Table 20 (τ_ve=${tau_v.toFixed(2)} > τ_c,max=${tau_c_max.toFixed(2)} MPa): widen beam b or deepen D, add shear haunch, or switch to post-tensioned beam (IS 1343:2012) / composite girder (IS 11384:1985).`;
      } else if (governingForce === 'Deflection') {
        beamRemedy = `IS 456 Cl. 23.2.1 deflection (L/d=${ldActual.toFixed(1)} > ${ldLimit.toFixed(1)}): deepen beam D, add intermediate support, or switch to post-tensioned beam (IS 1343:2012).`;
      } else if (shear_ratio > bending_ratio) {
        beamRemedy = `SP 34 / IS 456 Cl. 40 stirrup congestion (<75 mm c/c): widen beam b for 6L/8L-T12/T16 stirrups, deepen D, or add shear haunch.`;
      } else {
        beamRemedy = `${isDuctileMember ? 'IS 13920 Cl. 6.2.2 (2.5%)' : 'IS 456 Cl. 26.5.1.1 (4.0%)'} steel limit reached: deepen beam D, upgrade concrete grade (IS 10262 / IS 16700), add intermediate support/transfer truss, or use PT (IS 1343:2012) / composite beam (IS 11384:1985).`;
      }
    }
    const beamCodeRefs = [
      'IS 456:2000',
      'SP 16:1980',
      'SP 34:1987',
      isDuctileMember ? 'IS 13920:2016' : null,
      fck > 60 ? 'IS 10262:2019 (HSC), IS 16700:2017' : null,
      ratio > 1.0 ? 'IS 1343:2012, IS 11384:1985' : null,
    ].filter(Boolean).join(', ');

    return {
      ratio,
      status: ratio <= 1.0 ? 'Pass' : 'Fail',
      governingForce,
      capacityValue: governingForce === 'Shear' ? design_Vn : Mu_prov,
      demandValue: governingForce === 'Shear' ? Ve_kN : Mu_design,
      governingComboId: steelOptions?.governingComboId,
      governingComboName: steelOptions?.governingComboName,
      detail: `${sectionClass}. Mu = ${Mu_design.toFixed(1)} kNm, Mu_lim = ${Mu_ref.toFixed(1)} kNm${hasSignificantTorsion ? `, Tu = ${Tu_kNm.toFixed(1)} kNm, Ve = ${Ve_kN.toFixed(1)} kN` : ''}. Ast Req = ${astRequiredFinal.toFixed(0)} mm² (${ptRequired.toFixed(2)}%). Stirrups: ${shearStirrupsText}. L/d=${ldActual.toFixed(1)}/${ldLimit.toFixed(1)}.${steelOptions?.governingComboName ? ` @ ${steelOptions.governingComboName}` : ''} (Concrete Code: ${concreteCode}, fck = ${fck} MPa, fy = ${fy} MPa)`,
      ptRequired,
      astRequired: astRequiredFinal,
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
      stirrupDia: chosenStirrupDia,
      stirrupLegs: chosenStirrupLegs,
      stirrupConfig: finalBeamStirrup.config,
      stirrupLayoutDesc: finalBeamStirrup.layoutDesc,
      stirrupReason: finalBeamStirrup.reason,
      stirrupUnsupportedLegMm: finalBeamStirrup.unsupportedLegMm,
      stirrupCongested: beamStirrupCongested || undefined,
      confiningSpacingMm: beamConfiningSpacingMm,
      confiningZoneLengthMm: beamConfiningZoneLengthMm,
      sideFaceSteelReqMm2: sideFaceSteelReqMm2 > 0 ? sideFaceSteelReqMm2 : undefined,
      stirrupSpacingMm: svRounded,
      clearCoverMm: clearCover,
      torsionMomentKNm: hasSignificantTorsion ? Tu_kNm : undefined,
      eqShearKN: hasSignificantTorsion ? Ve_kN : undefined,
      ldActual,
      ldLimit,
      bendingRatio: bending_ratio,
      shearRatio: shear_ratio,
      ldRatio,
      deflectionPass,
      clearLengthM: clearL_mm / 1000,
      clearLengthZ: steelOptions?.clearLengthZ,
      clearLengthY: steelOptions?.clearLengthY,
      endSupportDepthI: steelOptions?.endSupportDepthI,
      endSupportDepthJ: steelOptions?.endSupportDepthJ,
      isCantilever,
      is3DBiaxial: is3DModel,
      steelRatioNote: combinedBeamNote,
      remedyNote: beamRemedy,
      codeReferences: beamCodeRefs,
      flexureCapacityKNm: Mu_prov,
    };
  }

  // --- RC COLUMN DESIGN (IS 456 Cl. 25.1.3, 25.4, 26.5.3, 39.3, 39.5, 39.6, 39.7, 40.2.2; IS 13920 Cl. 7; IS 16172; SP 16; SP 34) ---
  const clearCover = designSpecs?.clearCoverColumn || 40;
  const barDia = rcOv?.mainBarDia || designSpecs?.mainBarDiaColumn || 20;
  const stdTieSizes = [6, 8, 10, 12, 16];
  const minTieDia = stdTieSizes.find((s) => s >= Math.max(6, barDia / 4)) || Math.ceil(barDia / 4);
  const stirrupDia = Math.max(rcOv?.stirrupDia || designSpecs?.stirrupDia || 8, minTieDia);
  const stirrupLegs = rcOv?.stirrupLegs || designSpecs?.stirrupLegs || 2;
  const isCircular = section.shape === 'Circular';
  const Ag_mm2 = props.A * 1e6;
  const d_prime = clearCover + stirrupDia + barDia / 2;

  const Pu_comp = minAxial < 0 ? -minAxial : 0;
  const Pu_tens = maxTension > 0 ? maxTension : 0;

  const colOv = frame.steelOverrides || {};
  const kz = colOv.kz && colOv.kz > 0 ? colOv.kz : (steelOptions?.computedKz && steelOptions.computedKz > 0 ? steelOptions.computedKz : 1.0);
  const ky = colOv.ky && colOv.ky > 0 ? colOv.ky : (steelOptions?.computedKy && steelOptions.computedKy > 0 ? steelOptions.computedKy : 1.0);
  const isSwayCol = colOv.isSwayFrame ?? (steelOptions?.pDeltaActive ? false : (steelOptions?.computedIsSway ?? false));

  // IS 456 Cl. 25.1.3 & ETABS clear unsupported column heights
  const L_clearZ_mm = (steelOptions?.clearLengthZ ?? steelOptions?.clearLengthM ?? L) * 1000;
  const L_clearY_mm = (steelOptions?.clearLengthY ?? steelOptions?.clearLengthM ?? L) * 1000;
  const LeffZ_mm = kz * L_clearZ_mm;
  const LeffY_mm = ky * L_clearY_mm;

  // Cl. 25.4 Minimum eccentricity uses clear unsupported length
  const eMinZ_mm = Math.max(L_clearZ_mm / 500 + h_mm / 30, 20);
  const eMinY_mm = Math.max(L_clearY_mm / 500 + b_mm / 30, 20);

  // Cl. 39.7.1 Additional slender moments use effective lengths Leff / D
  const slendernessZ = LeffZ_mm / h_mm;
  const slendernessY = LeffY_mm / b_mm;
  const eAddBaseZ_mm = slendernessZ >= 12 ? (h_mm * slendernessZ * slendernessZ) / 2000 : 0;
  const eAddBaseY_mm = (is3DModel || maxMomentY > 1e-4) && slendernessY >= 12 ? (b_mm * slendernessY * slendernessY) / 2000 : 0;
  const maxSlendernessRatio = Math.max(LeffZ_mm, LeffY_mm) / Math.min(b_mm, h_mm);
  const slendernessLimitUtil = maxSlendernessRatio > 60 ? maxSlendernessRatio / 60 : 0;

  // Signed end moments for braced Cl. 39.7.1 Note 2 initial moment M_i = 0.6 M2 + 0.4 M1 >= 0.4 M2
  const mStartZ = stations.length > 0 ? stations[0].moment : 0;
  const mEndZ = stations.length > 0 ? stations[stations.length - 1].moment : 0;
  const mStartY = stations.length > 0 ? (stations[0].momentY || 0) : 0;
  const mEndY = stations.length > 0 ? (stations[stations.length - 1].momentY || 0) : 0;

  const getAxisInitialMoment = (mMaxAbs: number, mS: number, mE: number, braced: boolean): number => {
    if (!braced) return mMaxAbs;
    const m1 = Math.min(Math.abs(mS), Math.abs(mE));
    const m2 = Math.max(Math.abs(mS), Math.abs(mE));
    const sameSign = mS * mE >= 0; // single curvature -> same end signs; double curvature -> opposite end signs in DSM stations
    const mInit = Math.max(0.4 * m2, 0.6 * m2 + 0.4 * m1 * (sameSign ? 1 : -1));
    return mInit;
  };
  const mInitZ = getAxisInitialMoment(maxMomentZ, mStartZ, mEndZ, !isSwayCol);
  const mInitY = getAxisInitialMoment(maxMomentY, mStartY, mEndY, !isSwayCol);

  const oneAxisMinEcc = designSpecs?.oneAxisMinEccentricity !== false;
  const singleBarAreaCol = (Math.PI * barDia * barDia) / 4;
  const minBarCount = isCircular ? 6 : 4;
  const allowCouplers = Boolean(rcOv?.useCouplersIS16172);
  // Enforce IS 13920:2016 Cl. 7.1 (4.0% max ductile columns) & IS 456 Cl. 26.5.3.1(a) (4.0% max lapped; 6.0% ONLY with IS 16172 couplers)
  const hardCodeColCap = allowCouplers ? 6.0 : 4.0;
  const maxColSteelPct = Math.min(hardCodeColCap, Math.max(0.8, rcOv?.maxSteelPct ?? hardCodeColCap));

  const checkColumnInteraction = (ptPct: number, numBarsHint?: number) => {
    const Asc = (ptPct / 100) * Ag_mm2;
    const barEst = numBarsHint ?? (() => {
      let c = Math.max(minBarCount, Math.ceil(Asc / singleBarAreaCol));
      if (!isCircular && c % 2 !== 0) c += 1;
      return c;
    })();

    const mSlenderZ_factor = (kRedZ: number) =>
      eAddBaseZ_mm > 0
        ? (!isSwayCol
            ? Math.max(maxMomentZ, mInitZ + Pu_comp * ((kRedZ * eAddBaseZ_mm) / 1000))
            : maxMomentZ + Pu_comp * ((kRedZ * eAddBaseZ_mm) / 1000))
        : maxMomentZ;
    const mSlenderY_factor = (kRedY: number) =>
      eAddBaseY_mm > 0
        ? (!isSwayCol
            ? Math.max(maxMomentY, mInitY + Pu_comp * ((kRedY * eAddBaseY_mm) / 1000))
            : maxMomentY + Pu_comp * ((kRedY * eAddBaseY_mm) / 1000))
        : maxMomentY;

    if (isConcreteWSD) {
      // IS 456 Annex B Cl. B-3 & Table 21 WSD Column Working Stress Interaction
      const sigmaCc =
        fck <= 15 ? 4.0
        : fck <= 20 ? 5.0
        : fck <= 25 ? 6.0
        : fck <= 30 ? 8.0
        : fck <= 35 ? 9.0
        : fck <= 40 ? 10.0
        : fck <= 45 ? 11.0
        : fck <= 50 ? 12.0
        : fck <= 55 ? 13.0
        : fck <= 60 ? 14.0
        : 14.0 + (fck - 60) * 0.2;
      const sigmaSc = fy <= 250 ? 130 : 190;
      const sigmaCbc = getWsdSigmaCbc(fck);
      const mMod = 280 / (3 * sigmaCbc);
      const Ac_mm2 = Math.max(0, Ag_mm2 - Asc);
      const Pu0_wsd = (sigmaCc * Ac_mm2 + sigmaSc * Asc) * 1e-3;
      const Iz_trans = isCircular
        ? (Math.PI * Math.pow(h_mm, 4)) / 64 + (1.5 * mMod - 1) * 0.5 * Asc * Math.pow(h_mm / 2 - d_prime, 2)
        : (b_mm * Math.pow(h_mm, 3)) / 12 + (1.5 * mMod - 1) * Asc * Math.pow(h_mm / 2 - d_prime, 2);
      const Iy_trans = isCircular
        ? Iz_trans
        : (h_mm * Math.pow(b_mm, 3)) / 12 + (1.5 * mMod - 1) * Asc * Math.pow(b_mm / 2 - d_prime, 2);
      const MallowZ = (sigmaCbc * (Iz_trans / (h_mm / 2))) * 1e-6;
      const MallowY = (sigmaCbc * (Iy_trans / (b_mm / 2))) * 1e-6;
      const Mz_w = Math.max(mSlenderZ_factor(1.0), Pu_comp * (eMinZ_mm / 1000));
      const My_w = is3DModel || maxMomentY > 1e-4 ? mSlenderY_factor(1.0) : 0;
      const ratioA = (Pu_comp / Math.max(1, Pu0_wsd)) + (Mz_w / Math.max(0.1, MallowZ)) + (My_w / Math.max(0.1, MallowY));
      const My_wB = is3DModel ? Math.max(mSlenderY_factor(1.0), Pu_comp * (eMinY_mm / 1000)) : 0;
      const ratioB = is3DModel ? (Pu_comp / Math.max(1, Pu0_wsd)) + (mSlenderZ_factor(1.0) / Math.max(0.1, MallowZ)) + (My_wB / Math.max(0.1, MallowY)) : 0;
      const maxWsd = Math.max(ratioA, ratioB);
      return {
        ok: maxWsd <= 1.0,
        interaction: maxWsd,
        Pu0: Pu0_wsd,
        Puz: Pu0_wsd,
        Mux1: MallowZ,
        Mux_eff: Mz_w,
        Muy_eff: Math.max(My_w, My_wB),
      };
    }

    const capZ = computeColumnMomentCapacityIS456(Pu_comp, b_mm, h_mm, d_prime, Asc, fck, fy, gammaC, gammaS, isCircular, barEst);
    const capY = computeColumnMomentCapacityIS456(Pu_comp, h_mm, b_mm, d_prime, Asc, fck, fy, gammaC, gammaS, isCircular, barEst);

    // IS 456 Cl. 39.7.1.1 Reduction factor k = min(1, (Puz - Pu) / (Puz - Pub))
    const kRedZ = Pu_comp > capZ.Pub_kN ? Math.max(0, Math.min(1.0, (capZ.Puz_kN - Pu_comp) / Math.max(1e-3, capZ.Puz_kN - capZ.Pub_kN))) : 1.0;
    const kRedY = Pu_comp > capY.Pub_kN ? Math.max(0, Math.min(1.0, (capY.Puz_kN - Pu_comp) / Math.max(1e-3, capY.Puz_kN - capY.Pub_kN))) : 1.0;

    const MzBase = mSlenderZ_factor(kRedZ);
    const MyBase = mSlenderY_factor(kRedY);

    // IS 456 Cl. 25.4 & ETABS: Apply minimum eccentricity one axis at a time
    const caseA_Mux = Math.max(MzBase, Pu_comp * (eMinZ_mm / 1000));
    const caseA_Muy = oneAxisMinEcc ? (is3DModel || maxMomentY > 1e-4 ? MyBase : 0) : Math.max(MyBase, Pu_comp * (eMinY_mm / 1000));
    const caseB_Mux = MzBase;
    const caseB_Muy = is3DModel || maxMomentY > 1e-4 ? Math.max(MyBase, Pu_comp * (eMinY_mm / 1000)) : 0;

    // IS 456 Cl. 39.3 / SP 16 Charts 27–62: cap axial compression strictly at Pu0 = 0.4 fck Ac + 0.67 fy Asc (Puz is ONLY for Cl. 39.6 αn!)
    const ratioP = Pu_comp / Math.max(1, capZ.Pu0_kN);

    if (Pu_comp > capZ.Pu0_kN || capZ.Mcap_kNm <= 0.01 || capY.Mcap_kNm <= 0.01) {
      const mRefZ = Math.max(0.1, capZ.Mcap_kNm > 0.01 ? capZ.Mcap_kNm : capZ.Puz_kN * (h_mm / 1000) * 0.15);
      const mRefY = Math.max(0.1, capY.Mcap_kNm > 0.01 ? capY.Mcap_kNm : capY.Puz_kN * (b_mm / 1000) * 0.15);
      const overstressInteraction = Math.max(
        1.01,
        ratioP + caseA_Mux / mRefZ + Math.max(caseA_Muy, caseB_Muy) / mRefY
      );
      return {
        ok: false,
        interaction: overstressInteraction,
        Pu0: capZ.Pu0_kN,
        Puz: capZ.Puz_kN,
        Mux1: capZ.Mcap_kNm,
        Mux_eff: caseA_Mux,
        Muy_eff: Math.max(caseA_Muy, caseB_Muy),
      };
    }

    const pRatioPuz = Pu_comp / capZ.Puz_kN;
    const alphaN = Math.min(2.0, Math.max(1.0, 1.0 + ((pRatioPuz - 0.2) / 0.6) * 1.0));
    const evalBiax = (mx: number, my: number) => {
      const sum =
        Math.pow(mx / capZ.Mcap_kNm, alphaN) +
        (my > 1e-6 ? Math.pow(my / capY.Mcap_kNm, alphaN) : 0);
      return sum > 0 ? Math.pow(sum, 1 / alphaN) : 0;
    };

    const biaxA = evalBiax(caseA_Mux, caseA_Muy);
    const biaxB = oneAxisMinEcc && (is3DModel || maxMomentY > 1e-4) ? evalBiax(caseB_Mux, caseB_Muy) : 0;
    const biaxialGov = Math.max(biaxA, biaxB);
    const govMux = biaxA >= biaxB ? caseA_Mux : caseB_Mux;
    const govMuy = biaxA >= biaxB ? caseA_Muy : caseB_Muy;

    // Tension + bending linear interaction (conservative for net tension uplift)
    let tensRatio = 0;
    if (Pu_tens > 0) {
      const capTensKN = Math.max(1, (fy / gammaS) * Asc * 1e-3);
      const capZ0 = computeColumnMomentCapacityIS456(0, b_mm, h_mm, d_prime, Asc, fck, fy, gammaC, gammaS, isCircular, barEst);
      const capY0 = computeColumnMomentCapacityIS456(0, h_mm, b_mm, d_prime, Asc, fck, fy, gammaC, gammaS, isCircular, barEst);
      tensRatio = Pu_tens / capTensKN + maxMomentZ / Math.max(0.1, capZ0.Mcap_kNm) + (is3DModel || maxMomentY > 1e-4 ? maxMomentY / Math.max(0.1, capY0.Mcap_kNm) : 0);
    }

    const maxUtil = Math.max(ratioP, biaxialGov, tensRatio);
    return {
      ok: maxUtil <= 1.0,
      interaction: maxUtil,
      Pu0: capZ.Pu0_kN,
      Puz: capZ.Puz_kN,
      Mux1: capZ.Mcap_kNm,
      Mux_eff: govMux,
      Muy_eff: govMuy,
    };
  };

  let pc = 0.8;
  let found = false;

  // Monotone steel sweep via max-steel rejection + binary search (0.8%..6.0% in 0.1% steps)
  const minChk = checkColumnInteraction(0.8);
  if (minChk.ok) {
    pc = 0.8;
    found = true;
  } else {
    const maxChk = checkColumnInteraction(6.0);
    if (maxChk.ok) {
      let lo = 1;
      let hi = 52;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        const pTry = Number((0.8 + mid * 0.1).toFixed(1));
        if (checkColumnInteraction(pTry).ok) hi = mid;
        else lo = mid + 1;
      }
      pc = Number((0.8 + lo * 0.1).toFixed(1));
      found = true;
    } else {
      pc = 6.0;
    }
  }

  const astRequired = (pc / 100) * Ag_mm2;
  const ptRequired = pc;

  let numBars = Math.max(minBarCount, Math.ceil(astRequired / singleBarAreaCol));
  if (!isCircular && numBars % 2 !== 0) numBars += 1;

  // Guard against 4-bar (2-layer) -> 6-bar (4-layer) lever-arm step slightly reducing Mcap
  let astProvided = numBars * singleBarAreaCol;
  let ptProvided = (astProvided / Ag_mm2) * 100;
  let provCheck = checkColumnInteraction(ptProvided, numBars);
  while (found && !provCheck.ok && ptProvided < maxColSteelPct + 0.4) {
    numBars += isCircular ? 1 : 2;
    astProvided = numBars * singleBarAreaCol;
    ptProvided = (astProvided / Ag_mm2) * 100;
    provCheck = checkColumnInteraction(ptProvided, numBars);
  }
  const mainBarsText = `${numBars}-T${barDia} (${astProvided.toFixed(0)} mm² provided)`;

  // IS 456 Cl. 26.5.3.2 & Cl. 40.2.2 Column Shear Design (auto-steps tie dia & legs below tau_c,max, matching beams)
  const leastLateralDim = Math.min(b_mm, h_mm);
  const tieSpacingMax = Math.min(leastLateralDim, 16 * barDia, 300);
  const maxTieFloor = Math.max(75, Math.floor(tieSpacingMax / 10) * 10);

  const fyShearCol = Math.min(415, fy);
  const fydShearCol = isConcreteWSD ? (fy <= 250 ? 140 : 230) : fyShearCol / gammaS;
  const d_colZ = isCircular ? Math.max(40, 0.85 * h_mm - d_prime) : Math.max(40, h_mm - d_prime);
  const d_colY = isCircular ? d_colZ : Math.max(40, b_mm - d_prime);
  const bShearZ = isCircular ? 0.785 * h_mm : b_mm;
  const bShearY = isCircular ? 0.785 * h_mm : h_mm;

  const tau_vZ = (maxShearY * 1000) / (bShearZ * d_colZ);
  const tau_vY = (maxShearZ * 1000) / (bShearY * d_colY);
  const tau_v_col = Math.max(tau_vZ, tau_vY);
  let tau_c_max_col = getIS456TauCMax(fck);
  const deltaAxial = Pu_comp > 0 ? Math.min(1.5, 1.0 + (3.0 * Pu_comp * 1000) / Math.max(1, Ag_mm2 * fck)) : 1.0;
  let tau_c_col = Math.min(tau_c_max_col, deltaAxial * getIS456TauC(fck, Math.max(0.15, ptProvided * 0.35)));
  if (isConcreteWSD) {
    tau_c_col *= 0.62;
    tau_c_max_col *= 0.62;
  }

  const geoColTie = resolveStirrupConfigurationIS({
    memberType: 'Column',
    bMm: b_mm,
    hMm: h_mm,
    clearCoverMm: clearCover,
    mainBarDiaMm: barDia,
    tieDiaMm: stirrupDia,
    barsCount: numBars,
    userMinLegs: stirrupLegs,
    isCircular,
    isDuctile: isDuctileMember,
  });
  let chosenColTieDia = stirrupDia;
  let chosenColTieLegs: number = geoColTie.legs;
  let colTieSteppedByShear = false;
  const colGrid = computeColumnPerimeterGrid(numBars, b_mm, h_mm);
  const bCoreColMm = Math.max(30, b_mm - 2 * clearCover - 2 * stirrupDia - barDia);
  const hCoreColMm = Math.max(30, h_mm - 2 * clearCover - 2 * stirrupDia - barDia);
  const evalColTie = (tDia: number, tLegs: number) => {
    const aTieBar = (Math.PI * tDia * tDia) / 4;
    const ortho = isCircular
      ? { tieLegsB: 2, tieLegsH: 2 }
      : computeColumnTieLayout(
          tLegs >= 7 ? 8 : tLegs >= 5 ? 6 : tLegs >= 3 ? 4 : 2,
          colGrid.nB,
          colGrid.nH,
          bCoreColMm,
          hCoreColMm
        );
    // Shear along local Y (depth H) resisted by legs parallel to H (tieLegsH); along local Z (width B) by tieLegsB
    const asvZ = ortho.tieLegsH * aTieBar;
    const asvY = ortho.tieLegsB * aTieBar;
    let sp = maxTieFloor;
    if (tau_vZ > tau_c_col && tau_vZ <= tau_c_max_col) {
      const VusZ = maxShearY - tau_c_col * bShearZ * d_colZ * 1e-3;
      const svReqZ = (fydShearCol * asvZ * d_colZ) / (Math.max(0.5, VusZ) * 1000);
      sp = Math.min(sp, Math.floor(svReqZ / 10) * 10);
    }
    if (tau_vY > tau_c_col && tau_vY <= tau_c_max_col) {
      const VusY = maxShearZ - tau_c_col * bShearY * d_colY * 1e-3;
      const svReqY = (fydShearCol * asvY * d_colY) / (Math.max(0.5, VusY) * 1000);
      sp = Math.min(sp, Math.floor(svReqY / 10) * 10);
    }
    const clampedSp = Math.max(75, sp);
    const vnZ = tau_c_col * bShearZ * d_colZ * 1e-3 + ((fydShearCol * asvZ * d_colZ) / clampedSp) * 1e-3;
    const vnY = tau_c_col * bShearY * d_colY * 1e-3 + ((fydShearCol * asvY * d_colY) / clampedSp) * 1e-3;
    const srZ = maxShearY > tau_c_col * bShearZ * d_colZ * 1e-3 ? maxShearY / Math.max(0.1, vnZ) : 0;
    const srY = maxShearZ > tau_c_col * bShearY * d_colY * 1e-3 ? maxShearZ / Math.max(0.1, vnY) : 0;
    return { sp: clampedSp, vnZ, vnY, ratio: Math.max(tau_v_col / tau_c_max_col, srZ, srY) };
  };

  let bestColTie = evalColTie(chosenColTieDia, chosenColTieLegs);
  if (tau_v_col <= tau_c_max_col && bestColTie.ratio > 1.0 && !isCircular) {
    const tieCands: [number, number][] = [
      [chosenColTieDia, Math.max(4, chosenColTieLegs)],
      [10, chosenColTieLegs],
      [10, Math.max(4, chosenColTieLegs)],
      [12, Math.max(4, chosenColTieLegs)],
    ];
    if (leastLateralDim >= 400) {
      tieCands.push([10, Math.max(6, chosenColTieLegs)], [12, Math.max(6, chosenColTieLegs)]);
    }
    if (leastLateralDim >= 600) {
      tieCands.push([12, Math.max(8, chosenColTieLegs)], [16, Math.max(6, chosenColTieLegs)]);
    }
    if (leastLateralDim >= 900) {
      tieCands.push([16, Math.max(8, chosenColTieLegs)]);
    }
    for (const [tDia, tLegs] of tieCands) {
      if (tDia < chosenColTieDia && tLegs <= chosenColTieLegs) continue;
      const candRes = evalColTie(tDia, tLegs);
      if (candRes.ratio < bestColTie.ratio) {
        if (tLegs > geoColTie.legs) colTieSteppedByShear = true;
        bestColTie = candRes;
        chosenColTieDia = tDia;
        chosenColTieLegs = tLegs;
      }
      if (candRes.ratio <= 1.0) break;
    }
  }
  const finalColTie = resolveStirrupConfigurationIS({
    memberType: 'Column',
    bMm: b_mm,
    hMm: h_mm,
    clearCoverMm: clearCover,
    mainBarDiaMm: barDia,
    tieDiaMm: chosenColTieDia,
    barsCount: numBars,
    userMinLegs: chosenColTieLegs,
    isCircular,
    isDuctile: isDuctileMember,
    steppedByShear: colTieSteppedByShear,
    previousGeoLegs: geoColTie.legs,
  });
  chosenColTieLegs = finalColTie.legs;

  const tieSpacingMm = bestColTie.sp;
  const colConfiningZoneLengthMm = isDuctileMember
    ? Math.round(Math.min((L * 1000) / 2, Math.max(Math.max(b_mm, h_mm), (L * 1000) / 6, 450)))
    : undefined;
  const colConfiningSpacingMm = isDuctileMember
    ? Math.min(tieSpacingMm, Math.max(75, Math.floor(Math.min(leastLateralDim / 4, 6 * barDia, 100))))
    : undefined;
  // IS 13920:2016 Cl. 7.6.1(c)/(d) required area of special confining reinforcement Ash (mm²)
  let colConfiningAshReqMm2: number | undefined;
  if (isDuctileMember && colConfiningSpacingMm) {
    const sv = colConfiningSpacingMm;
    if (isCircular) {
      const Dk = Math.max(50, b_mm - 2 * clearCover);
      const Ak = (Math.PI * Dk * Dk) / 4;
      colConfiningAshReqMm2 = Number(
        Math.max(
          0.09 * sv * Dk * (fck / fy) * Math.max(0, Ag_mm2 / Math.max(1, Ak) - 1),
          0.025 * sv * Dk * (fck / fy)
        ).toFixed(1)
      );
    } else {
      const bk = Math.max(50, b_mm - 2 * clearCover);
      const hk = Math.max(50, h_mm - 2 * clearCover);
      const Ak = bk * hk;
      const hLoop = Math.max(50, finalColTie.unsupportedLegMm);
      colConfiningAshReqMm2 = Number(
        Math.max(
          0.18 * sv * hLoop * (fck / fy) * Math.max(0, Ag_mm2 / Math.max(1, Ak) - 1),
          0.05 * sv * hLoop * (fck / fy)
        ).toFixed(1)
      );
    }
  }
  const Vn_colZ = bestColTie.vnZ;
  const Vn_colY = bestColTie.vnY;
  const columnShearRatio = bestColTie.ratio;
  const colStirrupCongested = !isCircular && tau_v_col <= tau_c_max_col && columnShearRatio > 1.0;
  const Vu_col = Math.hypot(maxShearY, maxShearZ);
  const Vn_col = tau_vZ >= tau_vY ? Vn_colZ : Vn_colY;
  const shearStirrupsText = isCircular
    ? `Circular Hoop T${chosenColTieDia} @ ${tieSpacingMm} c/c`
    : `${chosenColTieLegs}L-T${chosenColTieDia} lateral ties @ ${tieSpacingMm} c/c`;

  // IS 456 Cl. 26.5.3.1(a): 4.0% max for lapped columns (6.0% ONLY with IS 16172 mechanical couplers)
  const effectiveMaxPct = Math.max(ptRequired, ptProvided > maxColSteelPct + 0.05 ? ptProvided : 0);
  const codeLimitUtil = effectiveMaxPct > maxColSteelPct ? Math.max(1.01, effectiveMaxPct / maxColSteelPct) : 0;
  const ratio = Math.max(provCheck.interaction, codeLimitUtil, columnShearRatio, slendernessLimitUtil);
  const couplerNote = [
    ptRequired > 4.0 && ptRequired <= maxColSteelPct
      ? '>4.0% steel: stagger laps or use mechanical couplers (IS 16172 / IS 456 Amd. 5).'
      : null,
    isDuctileMember && !isCircular && finalColTie.unsupportedLegMm > 300
      ? `IS 13920 Cl. 7.6.1: unsupported hoop leg h=${finalColTie.unsupportedLegMm}mm (B:${finalColTie.unsupportedLegBMm}mm, H:${finalColTie.unsupportedLegHMm}mm) > 300mm — add intermediate bars & cross-ties.`
      : null,
    isConcreteWSD && fck > 40
      ? `WSD Table 21 note: M${Math.round(fck)} exceeds tabulated IS 456 WSD limit (M40); permissible stresses extrapolated.`
      : null,
  ].filter(Boolean).join(' ') || undefined;
  let colRemedy: string | undefined;
  if (ratio > 1.0) {
    if (slendernessLimitUtil > Math.max(provCheck.interaction, columnShearRatio)) {
      colRemedy = `IS 456 Cl. 25.3.1 (slenderness > 60): increase least lateral dimension, reduce unsupported height lu with tie beam/bracing, or brace frame with RCC shear wall (IS 16700:2017).`;
    } else if (columnShearRatio > provCheck.interaction && tau_v_col > tau_c_max_col) {
      colRemedy = `IS 456 Table 20 (τ_v=${tau_v_col.toFixed(2)} > τ_c,max=${tau_c_max_col.toFixed(2)} MPa): enlarge column cross-section or shift lateral shear to RCC shear walls / core (IS 13920:2016 Cl. 10 / IS 1893:2016).`;
    } else if (Pu_comp > provCheck.Puz) {
      colRemedy = `IS 456 Cl. 39.6 / IS 16700: axial load (${Pu_comp.toFixed(0)} kN) exceeds squash load (${provCheck.Puz.toFixed(0)} kN) at max steel — add RCC shear walls/core, outrigger/belt trusses, composite CFST/encased column (IS 11384:1985), or enlarge mega-column.`;
    } else {
      colRemedy = `${isDuctileMember && !allowCouplers ? 'IS 13920 Cl. 7 (4.0%)' : 'IS 456 Cl. 26.5.3.1 (6.0% w/ IS 16172 couplers)'} steel limit reached: deepen column in bending plane, upgrade concrete grade (IS 10262 / IS 16700), add shear walls/outriggers (IS 16700:2017), or use composite column (IS 11384:1985).`;
    }
  }
  const colCodeRefs = [
    'IS 456:2000',
    'SP 16:1980',
    'SP 34:1987',
    ptRequired > 4.0 || allowCouplers ? 'IS 16172' : null,
    isDuctileMember ? 'IS 13920:2016' : null,
    fck > 60 ? 'IS 10262:2019 (HSC), IS 16700:2017' : null,
    ratio > 1.0 ? 'IS 16700:2017, IS 11384:1985, IS 1893:2016' : null,
  ].filter(Boolean).join(', ');

  const axialShare = Pu_comp / Math.max(1, provCheck.Pu0);
  const momentShare = provCheck.Mux_eff / Math.max(0.1, provCheck.Mux1);
  const axialExceedsSquash = Pu_comp > provCheck.Pu0;
  const governingForce: FrameDesignResult['governingForce'] =
    slendernessLimitUtil > Math.max(provCheck.interaction, columnShearRatio)
      ? 'Slenderness'
      : columnShearRatio > provCheck.interaction
        ? 'Shear'
        : axialExceedsSquash
          ? 'Axial'
          : axialShare > 0.15 && momentShare > 0.15
            ? 'Combined'
            : axialShare >= momentShare
              ? 'Axial'
              : 'Bending';

  const sectionClass = isCircular ? 'Circular Column Section' : 'Column Section';

  return {
    ratio,
    status: ratio <= 1.0 ? 'Pass' : 'Fail',
    governingForce,
    capacityValue: governingForce === 'Shear' ? Vn_col : governingForce === 'Axial' ? provCheck.Pu0 : provCheck.Mux1,
    demandValue: governingForce === 'Shear' ? Vu_col : governingForce === 'Axial' ? Pu_comp : provCheck.Mux_eff,
    governingComboId: steelOptions?.governingComboId,
    governingComboName: steelOptions?.governingComboName,
    detail: `${sectionClass}. Pu = ${Pu_comp.toFixed(1)} kN, Mux = ${provCheck.Mux_eff.toFixed(1)} kNm${provCheck.Muy_eff > 0.5 ? `, Muy = ${provCheck.Muy_eff.toFixed(1)} kNm` : ''}, Vu = ${Vu_col.toFixed(1)} kN. Ast Req = ${astRequired.toFixed(0)} mm² (${ptRequired.toFixed(2)}%). Ties: ${shearStirrupsText}. Kz=${kz.toFixed(2)}, Ky=${ky.toFixed(2)}, lu=${(Math.min(L_clearZ_mm, L_clearY_mm)/1000).toFixed(2)}m.${steelOptions?.governingComboName ? ` @ ${steelOptions.governingComboName}` : ''} (Concrete Code: ${concreteCode}, fck = ${fck} MPa, fy = ${fy} MPa)`,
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
    stirrupDia: chosenColTieDia,
    stirrupLegs: chosenColTieLegs,
    stirrupConfig: finalColTie.config,
    stirrupLayoutDesc: finalColTie.layoutDesc,
    stirrupReason: finalColTie.reason,
    stirrupUnsupportedLegMm: finalColTie.unsupportedLegMm,
    stirrupUnsupportedLegBMm: finalColTie.unsupportedLegBMm,
    stirrupUnsupportedLegHMm: finalColTie.unsupportedLegHMm,
    stirrupTieLegsB: finalColTie.tieLegsB,
    stirrupTieLegsH: finalColTie.tieLegsH,
    stirrupCongested: colStirrupCongested || undefined,
    confiningSpacingMm: colConfiningSpacingMm,
    confiningZoneLengthMm: colConfiningZoneLengthMm,
    confiningAshReqMm2: colConfiningAshReqMm2,
    stirrupSpacingMm: tieSpacingMm,
    clearCoverMm: clearCover,
    columnShearRatio,
    effectiveLengthFactorZ: kz,
    effectiveLengthFactorY: ky,
    computedIsSway: steelOptions?.computedIsSway,
    clearLengthM: Math.min(L_clearZ_mm, L_clearY_mm) / 1000,
    clearLengthZ: L_clearZ_mm / 1000,
    clearLengthY: L_clearY_mm / 1000,
    is3DBiaxial: is3DModel,
    muxEffKNm: provCheck.Mux_eff,
    muyEffKNm: provCheck.Muy_eff,
    pu0KN: provCheck.Pu0,
    puzKN: provCheck.Puz,
    eMinZMm: eMinZ_mm,
    eMinYMm: eMinY_mm,
    eAddZMm: eAddBaseZ_mm,
    eAddYMm: eAddBaseY_mm,
    steelRatioNote: couplerNote,
    remedyNote: colRemedy,
    codeReferences: colCodeRefs,
    flexureCapacityKNm: provCheck.Mux1,
  };
}

export type { SlabEdgeCondition, SlabExposureCondition };

export const SLAB_EDGE_CONDITION_LABELS: Record<SlabEdgeCondition, string> = {
  interior_continuous: 'Case 1: Interior Panels (4 edges cont.)',
  one_short_disc: 'Case 2: One Short Edge Discontinuous',
  one_long_disc: 'Case 3: One Long Edge Discontinuous',
  two_adj_disc: 'Case 4: Two Adjacent Edges Discontinuous',
  two_short_disc: 'Case 5: Two Short Edges Discontinuous',
  two_long_disc: 'Case 6: Two Long Edges Discontinuous',
  three_disc_one_long_cont: 'Case 7: Three Edges Disc. (1 Long Cont.)',
  three_disc_one_short_cont: 'Case 8: Three Edges Disc. (1 Short Cont.)',
  four_disc: 'Case 9: Four Edges Disc. (Corners Held)',
  simply_supported: 'Table 27: Simply Supported (Free Corners)',
  cantilever: 'Cantilever Slab (1 Edge Fixed)',
};

export interface SlabDesignResult {
  shortSpan: number;
  longSpan: number;
  r: number;
  isTwoWay: boolean;
  edgeCondition: SlabEdgeCondition;
  exposureCondition: SlabExposureCondition;
  clearCoverMm: number;
  thicknessMm: number;
  dEffMm: number;
  dEffYMm: number;
  selfWeight: number;
  totalWorkingLoad: number;
  totalFactoredLoad: number;
  alphaX: number;
  alphaY: number;
  alphaXNeg?: number;
  alphaYNeg?: number;
  Mux: number;
  Muy: number;
  MuxNeg?: number;
  MuyNeg?: number;
  astMin: number;
  astMainX: number;
  astMainXBot: number;
  astMainXTop: number;
  astMainY: number;
  astMainYBot: number;
  astMainYTop: number;
  rebarDia: number;
  spacingMainX: number;
  spacingTopX: number;
  spacingMainY: number;
  spacingTopY: number;
  distBarDia: number;
  torsionSteelReq?: number;
  torsionMeshNote?: string;
  torsionCornersCount?: number;
  shearStressMPa: number;
  shearAllowMPa: number;
  shearPass: boolean;
  barDiaPass: boolean;
  maxAllowedBarDiaMm: number;
  ktFactor?: number;
  actualL_d: number;
  limitL_d: number;
  deflectionPass: boolean;
  designFail: boolean;
  failMessage: string;
  warnings: string[];
  codeNotes: string[];
}

export interface DerivedSlabPanel {
  slabId: string;
  lx: number;
  ly: number;
  areaM2: number;
  liveLoad: number;
  floorFinish: number;
  thicknessMm: number;
  concreteGrade: number;
  edgeCondition: SlabEdgeCondition;
  autoEdgeCondition: SlabEdgeCondition;
  shortEdgesDisc: number;
  longEdgesDisc: number;
  supportedEdges: number;
  discontinuousCorners: number;
}

function getIS456SlabNominalCover(exposure: SlabExposureCondition): number {
  switch (exposure) {
    case 'Mild': return 20;
    case 'Moderate': return 30;
    case 'Severe': return 45;
    case 'VerySevere': return 50;
    case 'Extreme': return 75;
  }
}

function interpolateTable(rVal: number, rKeys: number[], values: number[]): number {
  if (rVal <= rKeys[0]) return values[0];
  if (rVal >= rKeys[rKeys.length - 1]) return values[values.length - 1];
  for (let i = 0; i < rKeys.length - 1; i++) {
    if (rVal >= rKeys[i] && rVal <= rKeys[i + 1]) {
      const t = (rVal - rKeys[i]) / (rKeys[i + 1] - rKeys[i]);
      return values[i] + t * (values[i + 1] - values[i]);
    }
  }
  return values[values.length - 1];
}

/**
 * Automatically derives clear span dimensions (Lx, Ly), area loads (LL, FF),
 * section thickness/grade, and exact IS 456 Table 26 edge-continuity case
 * for a modeled slab panel from adjacent coplanar slabs and supporting frames.
 */
export function deriveSlabPanelGeometryAndEdgeCondition(
  slab: Slab,
  allSlabs: Slab[],
  joints: Joint[],
  frames: Frame[],
  sections: Section[],
  materials: Material[],
  loadCases: LoadCase[],
  defaults?: { concreteGrade?: number; thicknessMm?: number; liveLoad?: number; floorFinish?: number }
): DerivedSlabPanel {
  const jointById = new Map(joints.map((j) => [j.id, j]));
  const pts = slab.nodeIds.map((id) => jointById.get(id)).filter((j): j is Joint => Boolean(j));

  let areaM2 = 0;
  let edgeLengths: { len: number; iId: string; jId: string; isShort?: boolean }[] = [];
  if (pts.length >= 3) {
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i];
      const b = pts[(i + 1) % pts.length];
      areaM2 += a.x * (b.z || 0) - b.x * (a.z || 0);
      edgeLengths.push({
        len: Math.hypot(b.x - a.x, (b.z || 0) - (a.z || 0)),
        iId: a.id,
        jId: b.id,
      });
    }
    areaM2 = Math.abs(areaM2) * 0.5;
  }

  let lx = 3.5;
  let ly = 4.5;
  if (pts.length >= 4 && edgeLengths.length === 4) {
    const pairA = 0.5 * (edgeLengths[0].len + edgeLengths[2].len);
    const pairB = 0.5 * (edgeLengths[1].len + edgeLengths[3].len);
    lx = Math.max(0.5, Math.min(pairA, pairB));
    ly = Math.max(0.5, Math.max(pairA, pairB));
    const pairAIsShort = pairA <= pairB;
    edgeLengths = edgeLengths.map((el, idx) => ({
      ...el,
      isShort: idx % 2 === 0 ? pairAIsShort : !pairAIsShort,
    }));
  } else if (pts.length >= 3) {
    const xs = pts.map((p) => p.x);
    const zs = pts.map((p) => p.z || 0);
    const dx = Math.max(0.5, Math.max(...xs) - Math.min(...xs));
    const dz = Math.max(0.5, Math.max(...zs) - Math.min(...zs));
    lx = Math.min(dx, dz);
    ly = Math.max(dx, dz);
    const avgLen = edgeLengths.reduce((s, e) => s + e.len, 0) / Math.max(1, edgeLengths.length);
    edgeLengths = edgeLengths.map((el) => ({ ...el, isShort: el.len <= avgLen }));
  }

  const edgeKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
  const slabY = pts.length > 0 ? pts[0].y : 0;

  // Build map of edges shared with other coplanar slabs on the same floor
  const otherSlabEdges = new Set<string>();
  for (const other of allSlabs) {
    if (other.id === slab.id) continue;
    const oPts = other.nodeIds.map((id) => jointById.get(id)).filter((j): j is Joint => Boolean(j));
    if (oPts.length < 3) continue;
    if (Math.abs(oPts[0].y - slabY) > 0.15) continue;
    for (let i = 0; i < oPts.length; i++) {
      otherSlabEdges.add(edgeKey(oPts[i].id, oPts[(i + 1) % oPts.length].id));
    }
  }

  // Also check which edges are physically supported by beams / walls
  const frameEdgeKeys = new Set<string>();
  for (const fr of frames) {
    if (fr.type === 'Beam' || fr.id.startsWith('SW_')) {
      frameEdgeKeys.add(edgeKey(fr.nodeI, fr.nodeJ));
    }
  }

  let shortEdgesDisc = 0;
  let longEdgesDisc = 0;
  let supportedEdges = 0;
  const discFlags: boolean[] = [];

  for (const el of edgeLengths) {
    const key = edgeKey(el.iId, el.jId);
    const isCont = otherSlabEdges.has(key);
    const isSup = frameEdgeKeys.has(key) || isCont;
    if (isSup) supportedEdges++;
    discFlags.push(!isCont);
    if (!isCont) {
      if (el.isShort) shortEdgesDisc++;
      else longEdgesDisc++;
    }
  }

  // Count discontinuous corners (where BOTH adjacent edges are discontinuous)
  let discontinuousCorners = 0;
  for (let i = 0; i < discFlags.length; i++) {
    if (discFlags[i] && discFlags[(i + 1) % discFlags.length]) {
      discontinuousCorners++;
    }
  }

  // Map exact edge continuity counts -> IS 456 Table 26 (Cases 1..9) / Table 27 / Cantilever
  let autoEdgeCondition: SlabEdgeCondition = 'two_adj_disc';
  if (edgeLengths.length >= 3 && supportedEdges === 1 && frames.length > 0) {
    autoEdgeCondition = 'cantilever';
  } else if (edgeLengths.length === 4) {
    const totalDisc = shortEdgesDisc + longEdgesDisc;
    if (totalDisc === 0) autoEdgeCondition = 'interior_continuous';
    else if (totalDisc === 1) autoEdgeCondition = shortEdgesDisc === 1 ? 'one_short_disc' : 'one_long_disc';
    else if (totalDisc === 2) {
      if (shortEdgesDisc === 1 && longEdgesDisc === 1) autoEdgeCondition = 'two_adj_disc';
      else if (shortEdgesDisc === 2) autoEdgeCondition = 'two_short_disc';
      else autoEdgeCondition = 'two_long_disc';
    } else if (totalDisc === 3) {
      autoEdgeCondition = shortEdgesDisc === 2 ? 'three_disc_one_long_cont' : 'three_disc_one_short_cont';
    } else {
      autoEdgeCondition = 'four_disc';
    }
  } else if (shortEdgesDisc + longEdgesDisc === 0 && edgeLengths.length >= 3) {
    autoEdgeCondition = 'interior_continuous';
  } else if (shortEdgesDisc + longEdgesDisc >= edgeLengths.length) {
    autoEdgeCondition = 'four_disc';
  }

  const lcById = new Map(loadCases.map((c) => [c.id, c]));
  let liveLoad = 0;
  let floorFinish = 0;
  let hasLive = false;
  let hasDead = false;
  for (const ld of slab.loads) {
    const lc = lcById.get(ld.loadCaseId);
    if (lc?.type === 'Live') {
      liveLoad += ld.value;
      hasLive = true;
    } else if (lc?.type === 'Dead') {
      floorFinish += ld.value;
      hasDead = true;
    }
  }
  if (!hasLive) liveLoad = defaults?.liveLoad ?? 2.0;
  if (!hasDead) floorFinish = defaults?.floorFinish ?? 1.0;

  const sec = sections.find((s) => s.id === slab.sectionId);
  const mat = sec ? materials.find((m) => m.id === sec.materialId) : undefined;
  const thicknessMm = slab.overrides?.thicknessMm ?? (sec && sec.depth > 0 ? Math.round(sec.depth * 1000) : defaults?.thicknessMm ?? 125);
  const concreteGrade = slab.overrides?.concreteGrade ?? (mat?.type === 'Concrete' && mat.f_yield_or_c > 0 ? mat.f_yield_or_c : defaults?.concreteGrade ?? 25);

  return {
    slabId: slab.id,
    lx: Number(lx.toFixed(3)),
    ly: Number(ly.toFixed(3)),
    areaM2: Number(areaM2.toFixed(2)),
    liveLoad: slab.overrides?.liveLoad ?? liveLoad,
    floorFinish: slab.overrides?.floorFinish ?? floorFinish,
    thicknessMm,
    concreteGrade,
    edgeCondition: slab.overrides?.edgeCondition ?? autoEdgeCondition,
    autoEdgeCondition,
    shortEdgesDisc,
    longEdgesDisc,
    supportedEdges,
    discontinuousCorners,
  };
}

/**
 * Full IS 456:2000 Annex D (all 9 Table 26 cases + Table 27), Table 12 (one-way),
 * Table 13 (shear), Table 16 (nominal cover), Cl. 24.1 Note 2, Cl. 23.2.1 (Fig. 4 kt),
 * Cl. 26.5.2 (bar limits), and Annex D-1.8/D-1.9 (corner torsion mesh) Slab Designer.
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
  edgeCondition?: SlabEdgeCondition;
  exposureCondition?: SlabExposureCondition;
  clearCoverMm?: number;
  discontinuousCorners?: number;
}): SlabDesignResult {
  const shortSpan = Math.max(0.5, Math.min(params.lx, params.ly));
  const longSpan = Math.max(0.5, Math.max(params.lx, params.ly));
  const r = longSpan / shortSpan;
  const edgeCondition: SlabEdgeCondition = params.edgeCondition || 'two_adj_disc';
  const isCantilever = edgeCondition === 'cantilever';
  const isTwoWay = !isCantilever && r <= 2.0;

  const fck = params.concreteGrade || 25;
  const fy = params.steelGrade || 500;
  const exposureCondition: SlabExposureCondition = params.exposureCondition || 'Mild';
  const minNominalCover = getIS456SlabNominalCover(exposureCondition);
  const clearCoverMm = Math.max(params.clearCoverMm ?? minNominalCover, exposureCondition === 'Mild' && params.rebarDia <= 12 ? 15 : minNominalCover);

  const thicknessMm = Math.max(75, params.thicknessMm);
  const maxAllowedBarDiaMm = thicknessMm / 8; // IS 456 Cl. 26.5.2.2
  const barDiaPass = params.rebarDia <= maxAllowedBarDiaMm + 1e-6;
  const dEffMm = Math.max(30, thicknessMm - clearCoverMm - params.rebarDia / 2);
  const dEffYMm = Math.max(25, dEffMm - params.rebarDia);

  const selfWeight = (thicknessMm / 1000) * 25.0;
  const totalWorkingLoad = selfWeight + params.liveLoad + params.floorFinish;
  const totalFactoredLoad = 1.5 * totalWorkingLoad;

  let alphaX = 0.125;
  let alphaY = 0;
  let alphaXNeg = 0;
  let alphaYNeg = 0;

  if (isCantilever) {
    alphaX = 0;
    alphaXNeg = 0.5;
  } else if (isTwoWay) {
    const rKeys = [1.0, 1.1, 1.2, 1.3, 1.4, 1.5, 1.75, 2.0];
    switch (edgeCondition) {
      case 'simply_supported':
        // IS 456:2000 Table 27 (corners not held down)
        alphaX = interpolateTable(r, rKeys, [0.062, 0.074, 0.084, 0.093, 0.099, 0.104, 0.113, 0.118]);
        alphaY = interpolateTable(r, rKeys, [0.062, 0.061, 0.059, 0.055, 0.051, 0.046, 0.037, 0.029]);
        break;
      case 'interior_continuous':
        // IS 456:2000 Table 26 Case 1
        alphaXNeg = interpolateTable(r, rKeys, [0.032, 0.037, 0.043, 0.047, 0.051, 0.053, 0.060, 0.065]);
        alphaX = interpolateTable(r, rKeys, [0.024, 0.028, 0.032, 0.036, 0.039, 0.041, 0.045, 0.049]);
        alphaYNeg = 0.032;
        alphaY = 0.024;
        break;
      case 'one_short_disc':
        // IS 456:2000 Table 26 Case 2
        alphaXNeg = interpolateTable(r, rKeys, [0.037, 0.043, 0.048, 0.051, 0.055, 0.057, 0.064, 0.068]);
        alphaX = interpolateTable(r, rKeys, [0.028, 0.032, 0.036, 0.039, 0.041, 0.044, 0.048, 0.052]);
        alphaYNeg = 0.037;
        alphaY = 0.028;
        break;
      case 'one_long_disc':
        // IS 456:2000 Table 26 Case 3
        alphaXNeg = interpolateTable(r, rKeys, [0.037, 0.044, 0.052, 0.057, 0.063, 0.067, 0.077, 0.085]);
        alphaX = interpolateTable(r, rKeys, [0.028, 0.033, 0.039, 0.044, 0.047, 0.051, 0.059, 0.065]);
        alphaYNeg = 0.037;
        alphaY = 0.028;
        break;
      case 'two_short_disc':
        // IS 456:2000 Table 26 Case 5 (Two short edges discontinuous)
        alphaXNeg = interpolateTable(r, rKeys, [0.045, 0.049, 0.052, 0.056, 0.059, 0.060, 0.065, 0.069]);
        alphaX = interpolateTable(r, rKeys, [0.035, 0.037, 0.040, 0.043, 0.044, 0.045, 0.049, 0.052]);
        alphaYNeg = 0;
        alphaY = 0.035;
        break;
      case 'two_long_disc':
        // IS 456:2000 Table 26 Case 6 (Two long edges discontinuous)
        alphaXNeg = 0;
        alphaX = interpolateTable(r, rKeys, [0.035, 0.043, 0.051, 0.057, 0.063, 0.068, 0.080, 0.088]);
        alphaYNeg = 0.045;
        alphaY = 0.035;
        break;
      case 'three_disc_one_long_cont':
        // IS 456:2000 Table 26 Case 7 (Three edges disc., one long continuous)
        alphaXNeg = interpolateTable(r, rKeys, [0.057, 0.064, 0.071, 0.076, 0.080, 0.084, 0.091, 0.097]);
        alphaX = interpolateTable(r, rKeys, [0.043, 0.048, 0.053, 0.057, 0.060, 0.064, 0.069, 0.073]);
        alphaYNeg = 0;
        alphaY = 0.043;
        break;
      case 'three_disc_one_short_cont':
        // IS 456:2000 Table 26 Case 8 (Three edges disc., one short continuous)
        alphaXNeg = 0;
        alphaX = interpolateTable(r, rKeys, [0.043, 0.051, 0.059, 0.065, 0.071, 0.076, 0.087, 0.096]);
        alphaYNeg = 0.057;
        alphaY = 0.043;
        break;
      case 'four_disc':
        // IS 456:2000 Table 26 Case 9 (Four edges disc., corners held down)
        alphaXNeg = 0;
        alphaX = interpolateTable(r, rKeys, [0.056, 0.064, 0.072, 0.079, 0.085, 0.089, 0.100, 0.107]);
        alphaYNeg = 0;
        alphaY = 0.056;
        break;
      default:
        // IS 456:2000 Table 26 Case 4 (Two adjacent edges discontinuous)
        alphaXNeg = interpolateTable(r, rKeys, [0.047, 0.053, 0.060, 0.065, 0.071, 0.075, 0.084, 0.091]);
        alphaX = interpolateTable(r, rKeys, [0.035, 0.040, 0.045, 0.049, 0.053, 0.056, 0.063, 0.069]);
        alphaYNeg = 0.047;
        alphaY = 0.035;
        break;
    }
  } else if (edgeCondition === 'interior_continuous' || edgeCondition === 'one_short_disc' || edgeCondition === 'two_short_disc') {
    // IS 456 Table 12 interior one-way span: -w l^2 / 12 at support, +w l^2 / 16 midspan
    alphaXNeg = 1 / 12;
    alphaX = 1 / 16;
  } else if (edgeCondition === 'simply_supported' || edgeCondition === 'four_disc' || edgeCondition === 'two_long_disc' || edgeCondition === 'three_disc_one_short_cont') {
    // Simply supported one-way span (both long edges discontinuous -> zero hogging on main span)
    alphaXNeg = 0;
    alphaX = 1 / 8;
  } else {
    // IS 456 Table 12 end one-way span (next to end support): -w l^2 / 10, +w l^2 / 12
    alphaXNeg = 1 / 10;
    alphaX = 1 / 12;
  }

  const Mux = alphaX * totalFactoredLoad * shortSpan * shortSpan;
  const Muy = isTwoWay ? alphaY * totalFactoredLoad * shortSpan * shortSpan : 0;
  const MuxNeg = alphaXNeg * totalFactoredLoad * shortSpan * shortSpan;
  const MuyNeg = isTwoWay ? alphaYNeg * totalFactoredLoad * shortSpan * shortSpan : 0;

  const b = 1000;
  const minRatio = fy <= 250 ? 0.0015 : 0.0012; // IS 456 Cl. 26.5.2.1
  const astMin = minRatio * b * thicknessMm;

  const xuMaxOverD = fy <= 250 ? 0.53 : fy <= 415 ? 0.48 : fy <= 500 ? 0.46 : 0.44;
  const RuLim = 0.3616 * xuMaxOverD * (1 - 0.416 * xuMaxOverD);

  const calcAst = (muVal: number, dEff: number) => {
    if (muVal <= 1e-6) return { ast: astMin, fail: false };
    const muLim = RuLim * fck * b * dEff * dEff * 1e-6;
    if (muVal > muLim) return { ast: astMin, fail: true };
    const term = Math.max(0, 1 - (4.6 * muVal * 1e6) / (fck * b * dEff * dEff));
    const ast = ((0.5 * fck * b * dEff) / fy) * (1 - Math.sqrt(term));
    return { ast: Math.max(ast, astMin), fail: false };
  };

  const resXBot = calcAst(Mux, dEffMm);
  const resXTop = MuxNeg > 0 ? calcAst(MuxNeg, dEffMm) : { ast: astMin, fail: false };
  const resYBot = isTwoWay ? calcAst(Muy, dEffYMm) : { ast: astMin, fail: false };
  const resYTop = isTwoWay && MuyNeg > 0 ? calcAst(MuyNeg, dEffYMm) : { ast: astMin, fail: false };

  const astMainXBot = isCantilever ? astMin : resXBot.ast;
  const astMainXTop = MuxNeg > 0 ? resXTop.ast : astMin;
  const astMainYBot = isTwoWay ? resYBot.ast : astMin;
  const astMainYTop = isTwoWay && MuyNeg > 0 ? resYTop.ast : astMin;

  const govAstX = Math.max(astMainXBot, astMainXTop);
  const govAstY = Math.max(astMainYBot, astMainYTop);

  const barAreaMain = (Math.PI * params.rebarDia * params.rebarDia) / 4;
  const maxMainSpacing = Math.min(300, Math.floor((3 * dEffMm) / 25) * 25 || 300); // IS 456 Cl. 26.3.3(b)(1)
  const calcSp = (area: number, astReq: number, maxSp: number) => {
    const raw = (area * 1000) / Math.max(1, astReq);
    const sp = Math.min(maxSp, Math.floor(raw / 25) * 25);
    return { sp: Math.max(75, sp), raw, underMin: raw < 75 };
  };

  const spXBot = calcSp(barAreaMain, astMainXBot, maxMainSpacing);
  const spXTop = MuxNeg > 0 ? calcSp(barAreaMain, astMainXTop, maxMainSpacing) : { sp: maxMainSpacing, raw: maxMainSpacing, underMin: false };
  const spacingMainX = spXBot.sp;
  const spacingTopX = spXTop.sp;

  const distBarDia = isTwoWay ? params.rebarDia : (fy <= 250 ? 10 : 8);
  const barAreaDist = (Math.PI * distBarDia * distBarDia) / 4;
  const maxDistSpacing = isTwoWay ? maxMainSpacing : Math.min(450, Math.floor((5 * dEffMm) / 25) * 25 || 300); // IS 456 Cl. 26.3.3(b)(2)
  const spYBot = calcSp(barAreaDist, astMainYBot, Math.min(300, maxDistSpacing));
  const spYTop = isTwoWay && MuyNeg > 0 ? calcSp(barAreaDist, astMainYTop, maxMainSpacing) : { sp: Math.min(300, maxDistSpacing), raw: maxDistSpacing, underMin: false };
  const spacingMainY = spYBot.sp;
  const spacingTopY = spYTop.sp;
  const spacingCongested = spXBot.underMin || spXTop.underMin || spYBot.underMin || spYTop.underMin;

  // Use governing midspan spacing for bottom X tension steel (IS 456 Cl. 23.2.1 Fig. 4 kt!)
  const govBotXSpacing = isCantilever ? spacingTopX : spacingMainX;
  const astProvXBot = (1000 / govBotXSpacing) * barAreaMain;
  const ptProvXBot = (astProvXBot / (b * dEffMm)) * 100;

  // IS 456 Cl. 40.2.1.1 + Table 13 One-way slab shear check
  const shearCoeff = isCantilever
    ? 1.0
    : (!isTwoWay && (edgeCondition === 'one_long_disc' || edgeCondition === 'two_adj_disc' || edgeCondition === 'three_disc_one_long_cont'))
      ? 0.6
      : 0.5;
  const VuSlab_kN = shearCoeff * totalFactoredLoad * shortSpan;
  const tauVSlab = (VuSlab_kN * 1000) / (b * dEffMm);
  const kSlab = thicknessMm <= 150 ? 1.30 : thicknessMm >= 300 ? 1.00 : 1.30 - (0.30 * (thicknessMm - 150)) / 150;
  const astProvXShear = (1000 / Math.min(spacingMainX, spacingTopX)) * barAreaMain;
  const ptProvXShear = (astProvXShear / (b * dEffMm)) * 100;
  const tauCSlab = kSlab * getIS456TauC(fck, ptProvXShear);
  const tauAllowSlab = Math.min(tauCSlab, 0.5 * getIS456TauCMax(fck));
  const shearPass = tauVSlab <= tauAllowSlab;

  // IS 456 Annex D-1.8 / D-1.9 Corner Torsion Mesh (for restrained two-way slabs with discontinuous corners)
  const cornersFromEdge =
    edgeCondition === 'four_disc' ? 4
    : edgeCondition === 'three_disc_one_long_cont' || edgeCondition === 'three_disc_one_short_cont' ? 2
    : edgeCondition === 'two_adj_disc' ? 1
    : 0;
  const discCorners = isTwoWay && edgeCondition !== 'simply_supported'
    ? (params.discontinuousCorners ?? cornersFromEdge)
    : 0;
  // IS 456 Annex D-1.8: corner torsion mesh = 0.75 * mid-span positive short-span steel (astMainXBot, NOT hogging support steel)
  const torsionSteelReq = discCorners > 0 ? 0.75 * astMainXBot : 0;
  const torsionMeshNote = discCorners > 0
    ? `IS 456 Annex D-1.8: ${discCorners} corner(s) need top & bottom torsion mesh (${torsionSteelReq.toFixed(0)} mm²/m each way) over ${(shortSpan / 5).toFixed(2)} m × ${(shortSpan / 5).toFixed(2)} m.`
    : undefined;

  const momentFail = resXBot.fail || resXTop.fail || resYBot.fail || resYTop.fail;
  const { kt } = computeIS456DeflectionFactors(fy, ptProvXBot, 0, isCantilever ? astMainXTop : astMainXBot, astProvXBot);
  const basicLd =
    isCantilever ? 7
    : edgeCondition === 'simply_supported' || edgeCondition === 'four_disc' ? 20
    : edgeCondition === 'interior_continuous' ? 26
    : 23;
  // IS 456:2000 Cl. 23.2.1(a): for non-cantilever slab spans > 10 m, multiply basic L/d by (10 / span_m)
  const slabSpanOver10Factor = !isCantilever && shortSpan > 10 ? 10 / shortSpan : 1.0;
  // IS 456 Cl. 24.1 Note 2 (35 for Fe250 / 28 for Fe415) applies ONLY to fy <= 415, NOT Fe500/Fe550
  const note2Limit =
    isTwoWay && shortSpan <= 3.5 && params.liveLoad <= 3.0 && fy <= 415
      ? (fy <= 250 ? 35 : 28) * (edgeCondition === 'simply_supported' || edgeCondition === 'four_disc' ? 1.0 : 40 / 35)
      : 0;
  const limitL_d = Number(Math.max(note2Limit, basicLd * slabSpanOver10Factor * kt).toFixed(2));
  const actualL_d = (shortSpan * 1000) / dEffMm;
  const deflectionPass = actualL_d <= limitL_d;

  const designFail = momentFail || !shearPass || !barDiaPass || spacingCongested || !deflectionPass;
  const failReasons: string[] = [];
  if (momentFail) failReasons.push('Moment exceeds singly-reinforced Mu_lim (IS 456 Cl. 38.1). Increase thickness or concrete grade.');
  if (!shearPass) failReasons.push(`Slab one-way shear stress τv (${tauVSlab.toFixed(2)} MPa) exceeds min(k·τc, 0.5·τc,max) (${tauAllowSlab.toFixed(2)} MPa). Increase thickness.`);
  if (!barDiaPass) failReasons.push(`Bar diameter (${params.rebarDia} mm) exceeds D/8 = ${maxAllowedBarDiaMm.toFixed(1)} mm (IS 456 Cl. 26.5.2.2).`);
  if (spacingCongested) failReasons.push('Required bar spacing < 75 mm (congested); increase bar diameter or slab thickness.');
  if (!deflectionPass) failReasons.push(`Deflection L/d=${actualL_d.toFixed(1)} > ${limitL_d.toFixed(1)} (IS 456 Cl. 23.2.1${slabSpanOver10Factor < 1 ? 'a, 10/L applied' : ''}). Increase thickness.`);
  const failMessage = failReasons.join(' ');

  const warnings: string[] = [];
  if (!deflectionPass) warnings.push(`Deflection L/d=${actualL_d.toFixed(1)} > ${limitL_d.toFixed(1)} (IS 456 Cl. 23.2.1). Increase slab depth.`);
  if (fy <= 250 && params.rebarDia < 10) warnings.push('Mild steel bars should be >= 10 mm dia in slabs (IS 456 / SP 34).');
  if (thicknessMm < 100) warnings.push('Practical minimum RCC floor slab thickness is typically 100–125 mm.');

  const codeNotes: string[] = [
    `Cover: ${clearCoverMm} mm (${exposureCondition}, IS 456 Table 16)`,
    `Max bar dia: D/8 = ${maxAllowedBarDiaMm.toFixed(1)} mm (Cl. 26.5.2.2)`,
  ];
  if (torsionMeshNote) codeNotes.push(torsionMeshNote);
  if (isCantilever) codeNotes.push('Main tension steel at TOP face (cantilever).');
  if (note2Limit > basicLd * slabSpanOver10Factor * kt) codeNotes.push(`Cl. 24.1 Note 2 governs L/d limit (${note2Limit.toFixed(0)}).`);

  return {
    shortSpan,
    longSpan,
    r,
    isTwoWay,
    edgeCondition,
    exposureCondition,
    clearCoverMm,
    thicknessMm,
    dEffMm,
    dEffYMm,
    selfWeight,
    totalWorkingLoad,
    totalFactoredLoad,
    alphaX,
    alphaY,
    alphaXNeg,
    alphaYNeg,
    Mux,
    Muy,
    MuxNeg,
    MuyNeg,
    astMin,
    astMainX: govAstX,
    astMainXBot,
    astMainXTop,
    astMainY: govAstY,
    astMainYBot,
    astMainYTop,
    rebarDia: params.rebarDia,
    spacingMainX,
    spacingTopX,
    spacingMainY,
    spacingTopY,
    distBarDia,
    torsionSteelReq,
    torsionMeshNote,
    torsionCornersCount: discCorners,
    shearStressMPa: tauVSlab,
    shearAllowMPa: tauAllowSlab,
    shearPass,
    barDiaPass,
    maxAllowedBarDiaMm,
    ktFactor: Number(kt.toFixed(2)),
    actualL_d,
    limitL_d,
    deflectionPass,
    designFail,
    failMessage,
    warnings,
    codeNotes,
  };
}

/**
 * Semi-automated IS 456 slab designer: selects the smallest economical standard slab thickness
 * and compliant bar diameter (<= D/8) that satisfies moment, one-way shear, bar limit, AND L/d deflection.
 */
export function autoDesignSlabIS456(params: {
  lx: number;
  ly: number;
  liveLoad: number;
  floorFinish: number;
  concreteGrade?: number;
  steelGrade?: number;
  edgeCondition?: SlabEdgeCondition;
  exposureCondition?: SlabExposureCondition;
  clearCoverMm?: number;
  discontinuousCorners?: number;
  preferredBarDia?: number;
}): { thicknessMm: number; rebarDia: number; result: SlabDesignResult } {
  const stdThicknesses = [100, 110, 115, 120, 125, 130, 140, 150, 160, 175, 200, 225, 250, 275, 300, 350, 400];
  // Prefer practical Indian slab bar sizes (T8/T10/T12) before escalating to T16
  const primaryBarDias = params.preferredBarDia
    ? Array.from(new Set([params.preferredBarDia, 8, 10, 12].filter((d) => d <= 12))).sort((a, b) => a - b)
    : [8, 10, 12];
  const heavyBarDias = params.preferredBarDia && params.preferredBarDia > 12 ? [params.preferredBarDia] : [16];

  let fallback: { thicknessMm: number; rebarDia: number; result: SlabDesignResult } | null = null;
  const search = (tList: number[], dList: number[]) => {
    for (const t of tList) {
      for (const d of dList) {
        if (d > t / 8 + 1e-6) continue;
        if ((params.steelGrade || 500) <= 250 && d < 10) continue;
        const res = designSlabIS456({ ...params, thicknessMm: t, rebarDia: d });
        if (!res.designFail && res.deflectionPass) {
          return { thicknessMm: t, rebarDia: d, result: res };
        }
        if (!res.designFail && !fallback) {
          fallback = { thicknessMm: t, rebarDia: d, result: res };
        }
      }
    }
    return null;
  };

  return (
    search(stdThicknesses.filter((t) => t <= 250), primaryBarDias) ??
    search(stdThicknesses, [...primaryBarDias, ...heavyBarDias]) ??
    fallback ?? {
      thicknessMm: 400,
      rebarDia: heavyBarDias[0] ?? 16,
      result: designSlabIS456({ ...params, thicknessMm: 400, rebarDia: heavyBarDias[0] ?? 16 }),
    }
  );
}
