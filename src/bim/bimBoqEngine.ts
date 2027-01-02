import type { BBSRecord } from '../lib/projectReportEngine';
import { getIS1786UnitWeightKgM } from '../lib/projectReportEngine';
import type { BimCategory, BimModel } from './types';

export interface BimBoqRates {
  concreteRate: number;        // INR / m³
  rebarRate: number;           // INR / kg
  structuralSteelRate: number; // INR / kg
  masonryRate?: number;        // INR / m³
  glassRate?: number;          // INR / m²
  formworkRate?: number;       // INR / m²
}

export interface BimBoqWastage {
  concretePct?: number;
  rebarPct?: number;
  steelPct?: number;
}

export interface BimBoqLineItem {
  code: string;
  discipline: 'Structural' | 'Foundation' | 'Architectural' | 'MEP';
  description: string;
  unit: string;
  netQty: number;
  wastagePct: number;
  grossQty: number;
  rateINR: number;
  amountINR: number;
  source: 'BIM-Model' | 'IS2502-BBS' | 'LOD400-Est';
}

export interface BimRebarSummaryRow {
  diaMm: number;
  unitWeightKgM: number;
  totalLengthM: number;
  netWeightKg: number;
  grossWeightKg: number;
  costINR: number;
  source: 'IS2502-BBS' | 'LOD400-Est';
}

export interface BimBoqReport {
  items: BimBoqLineItem[];
  concreteByCategory: Array<{
    category: BimCategory;
    count: number;
    netVolM3: number;
    grossVolM3: number;
    formworkAreaM2: number;
    costINR: number;
  }>;
  rebarByDia: BimRebarSummaryRow[];
  rebarSource: 'IS2502-BBS' | 'LOD400-Est';
  structuralSteelKg: number;
  structuralSteelGrossKg: number;
  structuralSteelPaintM2: number;
  totalConcreteNetM3: number;
  totalConcreteGrossM3: number;
  totalRebarNetKg: number;
  totalRebarGrossKg: number;
  totalFormworkM2: number;
  totalGrossFloorAreaM2: number;
  mepPipeLengthM: number;
  mepDuctLengthM: number;
  mepTrayLengthM: number;
  mepHangersCount: number;
  mepFlangesCount: number;
  totalEmbodiedCarbonKgCO2e: number;
  grandTotalCostINR: number;
}

/**
 * Generates a unified multi-discipline BOQ & IS 2502 BBS summary directly from the live BIM model.
 * Uses exact IS 2502/SP 34 BBS rows whenever structural design & detailing have run;
 * otherwise labels preliminary LOD 400 estimates explicitly so estimates are never confused with exact BBS.
 */
export function buildBimBoqReport(
  model: BimModel,
  bbsRows: BBSRecord[] = [],
  rates: BimBoqRates = { concreteRate: 6500, rebarRate: 70, structuralSteelRate: 95 },
  wastage: BimBoqWastage = {}
): BimBoqReport {
  const concWaste = Math.max(0, wastage.concretePct ?? 0);
  const rebarWaste = Math.max(0, wastage.rebarPct ?? 0);
  const steelWaste = Math.max(0, wastage.steelPct ?? 0);
  const masonryRate = rates.masonryRate ?? 4200;
  const glassRate = rates.glassRate ?? 3800;
  const formworkRate = rates.formworkRate ?? 450;

  const concreteBuckets = new Map<
    BimCategory,
    { count: number; netVolM3: number; formworkAreaM2: number }
  >();

  let structuralSteelKg = 0;
  let structuralSteelPaintM2 = 0;
  let masonryVolM3 = 0;
  let glassAreaM2 = 0;
  let doorCount = 0;
  let windowCount = 0;
  let totalGrossFloorAreaM2 = 0;
  let mepPipeLengthM = 0;
  let mepDuctLengthM = 0;
  let mepTrayLengthM = 0;
  let mepAirTerminalCount = 0;
  let mepHangersCount = 0;
  let mepFlangesCount = 0;
  let nonBbsConcreteRebarKg = 0;
  let archExtraCostINR = 0;
  let metalRoofAreaM2 = 0;
  let metalRoofCostINR = 0;
  let bimEstRebarKg = 0;

  for (const el of model.elements) {
    if (el.category === 'IfcSpace') continue;
    const vol = el.quantities.volumeM3 || 0;
    const area = el.quantities.areaM2 || 0;
    const len = el.quantities.lengthM || 0;
    const wt = el.quantities.weightKg || 0;

    if (el.materialType === 'Concrete') {
      const overlapsModeledSlab =
        el.category === 'IfcRoof' && Boolean(el.propertySets?.some((ps) => ps.properties.OverlapsModeledSlab === true));
      if (!overlapsModeledSlab) {
        const bucket = concreteBuckets.get(el.category) || {
          count: 0,
          netVolM3: 0,
          formworkAreaM2: 0,
        };
        bucket.count++;
        bucket.netVolM3 += vol;
        // Approximate shuttering/formwork area from BIM quantities
        if (el.category === 'IfcSlab' || el.category === 'IfcRoof') {
          bucket.formworkAreaM2 += area;
        } else if (el.category === 'IfcColumn') {
          bucket.formworkAreaM2 += area;
        } else if (el.category === 'IfcBeam') {
          // 3-sided beam shuttering (soffit + 2 sides, excluding top face under slab)
          const w = el.profile?.width ?? 0;
          const d = el.profile?.depth ?? 0;
          if (w > 0 && d > 0 && len > 0) {
            bucket.formworkAreaM2 += (w + 2 * d) * len;
          } else if (w > 0 && d > 0) {
            bucket.formworkAreaM2 += area * ((w + 2 * d) / (2 * (w + d)));
          } else {
            bucket.formworkAreaM2 += area * 0.75;
          }
        } else if (el.category === 'IfcFooting') {
          if (el.boxSize && el.boxSize.x > 0 && el.boxSize.y > 0 && el.boxSize.z > 0) {
            const p = el.quantities.perimeterM ?? 2 * (el.boxSize.x + el.boxSize.z);
            bucket.formworkAreaM2 += p * el.boxSize.y;
          } else {
            const p = el.quantities.perimeterM ?? (4 * Math.sqrt(Math.max(0.1, area)));
            const d = vol / Math.max(0.1, area);
            bucket.formworkAreaM2 += p * d;
          }
        } else if (el.category === 'IfcWall' || el.category === 'IfcStair') {
          bucket.formworkAreaM2 += area * 2;
        }
        concreteBuckets.set(el.category, bucket);
        bimEstRebarKg += el.fabrication?.rebarKg ?? 0;
        const isExactRebar = Boolean(
          el.propertySets?.some(
            (ps) => ps.name === 'Pset_FabricationDetail' && ps.properties.RebarSource === 'IS2502-BBS-Exact'
          )
        );
        if (!isExactRebar && (el.fabrication?.rebarKg ?? 0) > 0) {
          nonBbsConcreteRebarKg += el.fabrication?.rebarKg ?? 0;
        }
      }
    } else if (el.materialType === 'Steel' && el.category === 'IfcRoof') {
      metalRoofAreaM2 += area;
      metalRoofCostINR += el.estimatedCostINR ?? area * 1800;
    } else if (el.materialType === 'Steel') {
      structuralSteelKg += wt;
      structuralSteelPaintM2 += area;
    } else if (el.materialType === 'Masonry') {
      masonryVolM3 += vol;
    } else if (el.category === 'IfcDoor') {
      doorCount++;
      archExtraCostINR += el.estimatedCostINR ?? area * 6500;
    } else if (el.category === 'IfcWindow') {
      windowCount++;
      archExtraCostINR += el.estimatedCostINR ?? area * 4800;
    } else if (el.materialType === 'Glass' || el.category === 'IfcCurtainWall') {
      glassAreaM2 += area;
    }

    if (el.category === 'IfcSlab') totalGrossFloorAreaM2 += area;
    if (el.category === 'IfcPipeSegment') mepPipeLengthM += len;
    if (el.category === 'IfcDuctSegment') mepDuctLengthM += len;
    if (el.category === 'IfcCableCarrierSegment') mepTrayLengthM += len;
    if (el.category === 'IfcAirTerminal') mepAirTerminalCount++;
    if (el.fabrication?.hangerCount) mepHangersCount += el.fabrication.hangerCount;
    if (el.fabrication?.flangeCount) mepFlangesCount += el.fabrication.flangeCount;
  }

  const concreteByCategory = Array.from(concreteBuckets.entries()).map(([category, b]) => {
    const grossVolM3 = b.netVolM3 * (1 + concWaste / 100);
    return {
      category,
      count: b.count,
      netVolM3: Number(b.netVolM3.toFixed(3)),
      grossVolM3: Number(grossVolM3.toFixed(3)),
      formworkAreaM2: Number(b.formworkAreaM2.toFixed(2)),
      costINR: Math.round(grossVolM3 * rates.concreteRate),
    };
  });

  const totalConcreteNetM3 = concreteByCategory.reduce((s, r) => s + r.netVolM3, 0);
  const totalConcreteGrossM3 = concreteByCategory.reduce((s, r) => s + r.grossVolM3, 0);
  const totalFormworkM2 = concreteByCategory.reduce((s, r) => s + r.formworkAreaM2, 0);

  // Rebar summary: exact IS 2502 BBS rows whenever supplied; otherwise clearly labeled LOD 400 estimate
  const useExactBbs = bbsRows.length > 0;
  const rebarSource: BimBoqReport['rebarSource'] = useExactBbs ? 'IS2502-BBS' : 'LOD400-Est';
  const rebarByDiaMap = new Map<number, { len: number; wt: number }>();

  if (useExactBbs) {
    for (const r of bbsRows) {
      const cur = rebarByDiaMap.get(r.dia) || { len: 0, wt: 0 };
      cur.len += r.totalLength;
      cur.wt += r.totalWeight;
      rebarByDiaMap.set(r.dia, cur);
    }
    if (nonBbsConcreteRebarKg > 0) {
      const u12 = getIS1786UnitWeightKgM(12);
      const cur12 = rebarByDiaMap.get(12) || { len: 0, wt: 0 };
      cur12.len += nonBbsConcreteRebarKg / u12;
      cur12.wt += nonBbsConcreteRebarKg;
      rebarByDiaMap.set(12, cur12);
    }
  } else if (bimEstRebarKg > 0) {
    const u12 = getIS1786UnitWeightKgM(12);
    rebarByDiaMap.set(12, { len: bimEstRebarKg / u12, wt: bimEstRebarKg });
  }

  const rebarByDia: BimRebarSummaryRow[] = Array.from(rebarByDiaMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([diaMm, v]) => {
      const grossWeightKg = v.wt * (1 + rebarWaste / 100);
      return {
        diaMm,
        unitWeightKgM: Number(getIS1786UnitWeightKgM(diaMm).toFixed(4)),
        totalLengthM: Number(v.len.toFixed(2)),
        netWeightKg: Number(v.wt.toFixed(1)),
        grossWeightKg: Number(grossWeightKg.toFixed(1)),
        costINR: Math.round(grossWeightKg * rates.rebarRate),
        source: rebarSource,
      };
    });

  const totalRebarNetKg = rebarByDia.reduce((s, r) => s + r.netWeightKg, 0);
  const totalRebarGrossKg = rebarByDia.reduce((s, r) => s + r.grossWeightKg, 0);
  const structuralSteelGrossKg = structuralSteelKg * (1 + steelWaste / 100);

  const items: BimBoqLineItem[] = [];
  for (const row of concreteByCategory) {
    const isFdn = row.category === 'IfcFooting' || row.category === 'IfcPile';
    items.push({
      code: `CON-${row.category.replace('Ifc', '').slice(0, 3).toUpperCase()}`,
      discipline: isFdn ? 'Foundation' : 'Structural',
      description: `RCC Concrete — ${row.category.replace('Ifc', '')} (${row.count} Nos)`,
      unit: 'm³',
      netQty: row.netVolM3,
      wastagePct: concWaste,
      grossQty: row.grossVolM3,
      rateINR: rates.concreteRate,
      amountINR: row.costINR,
      source: 'BIM-Model',
    });
  }
  if (totalFormworkM2 > 0) {
    items.push({
      code: 'FWK-ALL',
      discipline: 'Structural',
      description: 'Centering, Shuttering & Formwork (from BIM surface quantities)',
      unit: 'm²',
      netQty: Number(totalFormworkM2.toFixed(2)),
      wastagePct: 0,
      grossQty: Number(totalFormworkM2.toFixed(2)),
      rateINR: formworkRate,
      amountINR: Math.round(totalFormworkM2 * formworkRate),
      source: 'BIM-Model',
    });
  }
  for (const r of rebarByDia) {
    items.push({
      code: `RBR-T${r.diaMm}`,
      discipline: 'Structural',
      description:
        rebarSource === 'IS2502-BBS'
          ? `TMT Rebar T${r.diaMm} (IS 1786 / IS 2502 BBS — ${r.totalLengthM.toFixed(1)} m)`
          : `TMT Rebar T${r.diaMm} (Preliminary LOD 400 Est. — run Design/BBS for exact)`,
      unit: 'kg',
      netQty: r.netWeightKg,
      wastagePct: rebarWaste,
      grossQty: r.grossWeightKg,
      rateINR: rates.rebarRate,
      amountINR: r.costINR,
      source: rebarSource,
    });
  }
  if (structuralSteelKg > 0) {
    items.push({
      code: 'STL-STR',
      discipline: 'Structural',
      description: `Structural Steel Profiles (IS 808 / IS 2062, Paint ${structuralSteelPaintM2.toFixed(1)} m²)`,
      unit: 'kg',
      netQty: Number(structuralSteelKg.toFixed(1)),
      wastagePct: steelWaste,
      grossQty: Number(structuralSteelGrossKg.toFixed(1)),
      rateINR: rates.structuralSteelRate,
      amountINR: Math.round(structuralSteelGrossKg * rates.structuralSteelRate),
      source: 'BIM-Model',
    });
  }
  if (masonryVolM3 > 0) {
    items.push({
      code: 'ARC-MAS',
      discipline: 'Architectural',
      description: 'Masonry Walls (net of openings)',
      unit: 'm³',
      netQty: Number(masonryVolM3.toFixed(3)),
      wastagePct: 0,
      grossQty: Number(masonryVolM3.toFixed(3)),
      rateINR: masonryRate,
      amountINR: Math.round(masonryVolM3 * masonryRate),
      source: 'BIM-Model',
    });
  }
  if (glassAreaM2 > 0) {
    items.push({
      code: 'ARC-GLS',
      discipline: 'Architectural',
      description: 'Curtain Wall / Glazing Envelope',
      unit: 'm²',
      netQty: Number(glassAreaM2.toFixed(2)),
      wastagePct: 0,
      grossQty: Number(glassAreaM2.toFixed(2)),
      rateINR: glassRate,
      amountINR: Math.round(glassAreaM2 * glassRate),
      source: 'BIM-Model',
    });
  }
  if (metalRoofAreaM2 > 0) {
    items.push({
      code: 'ARC-ROOF',
      discipline: 'Architectural',
      description: 'Insulated Standing-Seam Metal Roofing / Cladding',
      unit: 'm²',
      netQty: Number(metalRoofAreaM2.toFixed(1)),
      wastagePct: 0,
      grossQty: Number(metalRoofAreaM2.toFixed(1)),
      rateINR: Math.round(metalRoofCostINR / Math.max(0.1, metalRoofAreaM2)),
      amountINR: Math.round(metalRoofCostINR),
      source: 'BIM-Model',
    });
  }
  if (doorCount > 0 || windowCount > 0) {
    items.push({
      code: 'ARC-OPN',
      discipline: 'Architectural',
      description: `Doors (${doorCount} Nos) & Windows (${windowCount} Nos)`,
      unit: 'LS',
      netQty: doorCount + windowCount,
      wastagePct: 0,
      grossQty: doorCount + windowCount,
      rateINR: Math.round(archExtraCostINR / Math.max(1, doorCount + windowCount)),
      amountINR: Math.round(archExtraCostINR),
      source: 'BIM-Model',
    });
  }
  if (mepPipeLengthM > 0) {
    items.push({
      code: 'MEP-PIP',
      discipline: 'MEP',
      description: `Piping Network (incl. hangers/flanges)`,
      unit: 'm',
      netQty: Number(mepPipeLengthM.toFixed(2)),
      wastagePct: 0,
      grossQty: Number(mepPipeLengthM.toFixed(2)),
      rateINR: 1450,
      amountINR: Math.round(mepPipeLengthM * 1450),
      source: 'BIM-Model',
    });
  }
  if (mepDuctLengthM > 0) {
    items.push({
      code: 'MEP-DCT',
      discipline: 'MEP',
      description: 'HVAC Ductwork',
      unit: 'm',
      netQty: Number(mepDuctLengthM.toFixed(2)),
      wastagePct: 0,
      grossQty: Number(mepDuctLengthM.toFixed(2)),
      rateINR: 2200,
      amountINR: Math.round(mepDuctLengthM * 2200),
      source: 'BIM-Model',
    });
  }
  if (mepTrayLengthM > 0) {
    items.push({
      code: 'MEP-TRY',
      discipline: 'MEP',
      description: 'Electrical Cable Trays',
      unit: 'm',
      netQty: Number(mepTrayLengthM.toFixed(2)),
      wastagePct: 0,
      grossQty: Number(mepTrayLengthM.toFixed(2)),
      rateINR: 950,
      amountINR: Math.round(mepTrayLengthM * 950),
      source: 'BIM-Model',
    });
  }
  if (mepAirTerminalCount > 0) {
    items.push({
      code: 'MEP-AT',
      discipline: 'MEP',
      description: `HVAC Air Terminals / Diffusers (${mepAirTerminalCount} Nos)`,
      unit: 'Nos',
      netQty: mepAirTerminalCount,
      wastagePct: 0,
      grossQty: mepAirTerminalCount,
      rateINR: 2800,
      amountINR: mepAirTerminalCount * 2800,
      source: 'BIM-Model',
    });
  }

  const grandTotalCostINR = items.reduce((s, it) => s + it.amountINR, 0);

  return {
    items,
    concreteByCategory,
    rebarByDia,
    rebarSource,
    structuralSteelKg: Number(structuralSteelKg.toFixed(1)),
    structuralSteelGrossKg: Number(structuralSteelGrossKg.toFixed(1)),
    structuralSteelPaintM2: Number(structuralSteelPaintM2.toFixed(2)),
    totalConcreteNetM3: Number(totalConcreteNetM3.toFixed(3)),
    totalConcreteGrossM3: Number(totalConcreteGrossM3.toFixed(3)),
    totalRebarNetKg: Number(totalRebarNetKg.toFixed(1)),
    totalRebarGrossKg: Number(totalRebarGrossKg.toFixed(1)),
    totalFormworkM2: Number(totalFormworkM2.toFixed(2)),
    totalGrossFloorAreaM2: Number(totalGrossFloorAreaM2.toFixed(2)),
    mepPipeLengthM: Number(mepPipeLengthM.toFixed(2)),
    mepDuctLengthM: Number(mepDuctLengthM.toFixed(2)),
    mepTrayLengthM: Number(mepTrayLengthM.toFixed(2)),
    mepHangersCount,
    mepFlangesCount,
    totalEmbodiedCarbonKgCO2e: model.stats.totalEmbodiedCarbonKgCO2e,
    grandTotalCostINR,
  };
}

export function exportBimBoqCsv(report: BimBoqReport): string {
  const escCsv = (s: string) => {
    const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
    return safe.replace(/"/g, '""');
  };
  const lines = [
    'Code,Discipline,Description,Unit,NetQty,WastagePct,GrossQty,RateINR,AmountINR,Source',
    ...report.items.map(
      (it) =>
        `${escCsv(it.code)},${escCsv(it.discipline)},"${escCsv(it.description)}",${escCsv(it.unit)},${it.netQty.toFixed(3)},${it.wastagePct.toFixed(1)},${it.grossQty.toFixed(3)},${it.rateINR},${it.amountINR},${escCsv(it.source)}`
    ),
    `TOTAL,,Grand Total (All BIM Disciplines),INR,,,,,${report.grandTotalCostINR},BIM-BOQ`,
  ];
  return lines.join('\n');
}
