import type { Material, Section } from '../types';

export type BimMaterialCategory =
  | 'Concrete'
  | 'Steel'
  | 'Masonry'
  | 'Timber'
  | 'Glass'
  | 'Insulation'
  | 'Finish'
  | 'Aluminium'
  | 'Waterproofing';

export interface BimLibraryMaterial {
  id: string;
  name: string;
  category: BimMaterialCategory;
  densityKgM3: number;
  unitWeightKNm3: number;
  elasticModulusGPa?: number;
  strengthMPa?: number;
  fuMPa?: number;
  thermalLambdaWmK: number; // thermal conductivity W/(m·K)
  embodiedCarbonKgCO2ePerKg: number; // A1-A3 cradle-to-gate approx
  costPerUnitINR: number;
  costUnit: 'm3' | 'kg' | 'm2';
  fireRating: string;
  colorHex: string;
  source: 'library' | 'structural' | 'custom';
  linkedStructuralMaterialId?: string;
}

export interface CompositeLayer {
  materialId: string;
  thicknessMm: number;
  function: 'Structure' | 'Insulation' | 'Finish' | 'Cladding' | 'Membrane';
}

export interface BimCompositeAssembly {
  id: string;
  name: string;
  appliesTo: 'Wall' | 'Slab' | 'Roof';
  layers: CompositeLayer[];
  fireRating: string;
}

export interface AssemblyComputedProps {
  totalThicknessMm: number;
  totalThicknessM: number;
  arealWeightKNm2: number;
  rValueM2KW: number;
  uValueWm2K: number;
  carbonKgCO2ePerM2: number;
  costPerM2INR: number;
}

export const DEFAULT_BIM_MATERIALS: BimLibraryMaterial[] = [
  {
    id: 'BM_CONC_M25',
    name: 'M25 Structural Concrete',
    category: 'Concrete',
    densityKgM3: 2500,
    unitWeightKNm3: 25.0,
    elasticModulusGPa: 25.0,
    strengthMPa: 25,
    thermalLambdaWmK: 1.65,
    embodiedCarbonKgCO2ePerKg: 0.13,
    costPerUnitINR: 6500,
    costUnit: 'm3',
    fireRating: 'REI 120',
    colorHex: '#cbd5e1',
    source: 'library',
  },
  {
    id: 'BM_CONC_M35',
    name: 'M35 High-Strength Concrete',
    category: 'Concrete',
    densityKgM3: 2500,
    unitWeightKNm3: 25.0,
    elasticModulusGPa: 29.58,
    strengthMPa: 35,
    thermalLambdaWmK: 1.7,
    embodiedCarbonKgCO2ePerKg: 0.16,
    costPerUnitINR: 7600,
    costUnit: 'm3',
    fireRating: 'REI 180',
    colorHex: '#94a3b8',
    source: 'library',
  },
  {
    id: 'BM_STEEL_E250',
    name: 'Fe 250 Structural Steel (E250)',
    category: 'Steel',
    densityKgM3: 7850,
    unitWeightKNm3: 78.5,
    elasticModulusGPa: 200,
    strengthMPa: 250,
    fuMPa: 410,
    thermalLambdaWmK: 50.0,
    embodiedCarbonKgCO2ePerKg: 1.85,
    costPerUnitINR: 95,
    costUnit: 'kg',
    fireRating: 'R 60',
    colorHex: '#3b82f6',
    source: 'library',
  },
  {
    id: 'BM_STEEL_E350',
    name: 'Fe 350 Structural Steel (E350)',
    category: 'Steel',
    densityKgM3: 7850,
    unitWeightKNm3: 78.5,
    elasticModulusGPa: 200,
    strengthMPa: 350,
    fuMPa: 490,
    thermalLambdaWmK: 50.0,
    embodiedCarbonKgCO2ePerKg: 1.92,
    costPerUnitINR: 105,
    costUnit: 'kg',
    fireRating: 'R 60',
    colorHex: '#2563eb',
    source: 'library',
  },
  {
    id: 'BM_AAC_BLOCK',
    name: 'AAC Autoclaved Block Masonry',
    category: 'Masonry',
    densityKgM3: 650,
    unitWeightKNm3: 6.5,
    thermalLambdaWmK: 0.16,
    embodiedCarbonKgCO2ePerKg: 0.28,
    costPerUnitINR: 4200,
    costUnit: 'm3',
    fireRating: 'REI 180',
    colorHex: '#e2e8f0',
    source: 'library',
  },
  {
    id: 'BM_CLAY_BRICK',
    name: 'Burnt Clay Brick Masonry',
    category: 'Masonry',
    densityKgM3: 1900,
    unitWeightKNm3: 19.0,
    thermalLambdaWmK: 0.81,
    embodiedCarbonKgCO2ePerKg: 0.24,
    costPerUnitINR: 5400,
    costUnit: 'm3',
    fireRating: 'REI 120',
    colorHex: '#d97757',
    source: 'library',
  },
  {
    id: 'BM_TIMBER_GLULAM',
    name: 'GL24h Glulam Timber',
    category: 'Timber',
    densityKgM3: 450,
    unitWeightKNm3: 4.5,
    elasticModulusGPa: 11.5,
    strengthMPa: 24,
    thermalLambdaWmK: 0.13,
    embodiedCarbonKgCO2ePerKg: -0.75,
    costPerUnitINR: 48000,
    costUnit: 'm3',
    fireRating: 'R 45',
    colorHex: '#b45309',
    source: 'library',
  },
  {
    id: 'BM_GLASS_LOWE',
    name: 'Double-Glazed Low-E Glass',
    category: 'Glass',
    densityKgM3: 2500,
    unitWeightKNm3: 25.0,
    thermalLambdaWmK: 0.9,
    embodiedCarbonKgCO2ePerKg: 1.44,
    costPerUnitINR: 3800,
    costUnit: 'm2',
    fireRating: 'EW 30',
    colorHex: '#7dd3fc',
    source: 'library',
  },
  {
    id: 'BM_INSUL_MINWOOL',
    name: 'Mineral Wool Thermal Insulation',
    category: 'Insulation',
    densityKgM3: 80,
    unitWeightKNm3: 0.8,
    thermalLambdaWmK: 0.036,
    embodiedCarbonKgCO2ePerKg: 1.28,
    costPerUnitINR: 4800,
    costUnit: 'm3',
    fireRating: 'A1',
    colorHex: '#fde047',
    source: 'library',
  },
  {
    id: 'BM_PLASTER',
    name: 'Cement-Sand Plaster (1:4)',
    category: 'Finish',
    densityKgM3: 2000,
    unitWeightKNm3: 20.0,
    thermalLambdaWmK: 0.72,
    embodiedCarbonKgCO2ePerKg: 0.18,
    costPerUnitINR: 320,
    costUnit: 'm2',
    fireRating: 'A1',
    colorHex: '#f1f5f9',
    source: 'library',
  },
  {
    id: 'BM_ALUM_CLAD',
    name: 'Powder-Coated Aluminium Sheet',
    category: 'Aluminium',
    densityKgM3: 2700,
    unitWeightKNm3: 27.0,
    elasticModulusGPa: 69,
    thermalLambdaWmK: 160,
    embodiedCarbonKgCO2ePerKg: 6.7,
    costPerUnitINR: 320,
    costUnit: 'kg',
    fireRating: 'A1',
    colorHex: '#64748b',
    source: 'library',
  },
  {
    id: 'BM_WATERPROOF',
    name: 'SBS Bituminous Membrane',
    category: 'Waterproofing',
    densityKgM3: 1100,
    unitWeightKNm3: 11.0,
    thermalLambdaWmK: 0.17,
    embodiedCarbonKgCO2ePerKg: 0.95,
    costPerUnitINR: 520,
    costUnit: 'm2',
    fireRating: 'E',
    colorHex: '#334155',
    source: 'library',
  },
];

export const DEFAULT_COMPOSITE_ASSEMBLIES: BimCompositeAssembly[] = [
  {
    id: 'ASM_WALL_AAC230',
    name: '230mm AAC Block Wall + Plaster',
    appliesTo: 'Wall',
    fireRating: 'REI 180',
    layers: [
      { materialId: 'BM_PLASTER', thicknessMm: 15, function: 'Finish' },
      { materialId: 'BM_AAC_BLOCK', thicknessMm: 200, function: 'Structure' },
      { materialId: 'BM_PLASTER', thicknessMm: 15, function: 'Finish' },
    ],
  },
  {
    id: 'ASM_WALL_CAVITY',
    name: '290mm Insulated Cavity Brick Wall',
    appliesTo: 'Wall',
    fireRating: 'REI 180',
    layers: [
      { materialId: 'BM_PLASTER', thicknessMm: 15, function: 'Finish' },
      { materialId: 'BM_CLAY_BRICK', thicknessMm: 115, function: 'Cladding' },
      { materialId: 'BM_INSUL_MINWOOL', thicknessMm: 60, function: 'Insulation' },
      { materialId: 'BM_CLAY_BRICK', thicknessMm: 85, function: 'Structure' },
      { materialId: 'BM_PLASTER', thicknessMm: 15, function: 'Finish' },
    ],
  },
  {
    id: 'ASM_SLAB_RCC150',
    name: '150mm RCC Slab + Screed Finish',
    appliesTo: 'Slab',
    fireRating: 'REI 120',
    layers: [
      { materialId: 'BM_PLASTER', thicknessMm: 25, function: 'Finish' },
      { materialId: 'BM_CONC_M25', thicknessMm: 150, function: 'Structure' },
      { materialId: 'BM_PLASTER', thicknessMm: 12, function: 'Finish' },
    ],
  },
  {
    id: 'ASM_ROOF_INSUL',
    name: 'Insulated Standing-Seam Metal Roof',
    appliesTo: 'Roof',
    fireRating: 'REI 60',
    layers: [
      { materialId: 'BM_ALUM_CLAD', thicknessMm: 2, function: 'Cladding' },
      { materialId: 'BM_WATERPROOF', thicknessMm: 4, function: 'Membrane' },
      { materialId: 'BM_INSUL_MINWOOL', thicknessMm: 100, function: 'Insulation' },
      { materialId: 'BM_STEEL_E250', thicknessMm: 1.5, function: 'Structure' },
    ],
  },
  {
    id: 'ASM_ROOF_RCC',
    name: '150mm RCC Flat Terrace + Waterproofing',
    appliesTo: 'Roof',
    fireRating: 'REI 120',
    layers: [
      { materialId: 'BM_WATERPROOF', thicknessMm: 6, function: 'Membrane' },
      { materialId: 'BM_INSUL_MINWOOL', thicknessMm: 50, function: 'Insulation' },
      { materialId: 'BM_CONC_M25', thicknessMm: 150, function: 'Structure' },
      { materialId: 'BM_PLASTER', thicknessMm: 12, function: 'Finish' },
    ],
  },
];

export function computeAssemblyProps(
  asm: BimCompositeAssembly,
  materials: BimLibraryMaterial[]
): AssemblyComputedProps {
  const matMap = new Map(materials.map((m) => [m.id, m]));
  let totalThicknessMm = 0;
  let arealWeightKNm2 = 0;
  // Standard ISO 6946 indoor + outdoor surface resistances (Rsi + Rse = 0.17 m2·K/W)
  let rValueM2KW = 0.17;
  let carbonKgCO2ePerM2 = 0;
  let costPerM2INR = 0;

  for (const layer of asm.layers) {
    const tM = Math.max(0, layer.thicknessMm) / 1000;
    totalThicknessMm += layer.thicknessMm;
    const mat = matMap.get(layer.materialId);
    if (!mat) continue;
    arealWeightKNm2 += tM * mat.unitWeightKNm3;
    rValueM2KW += tM / Math.max(0.01, mat.thermalLambdaWmK);
    const massKgPerM2 = tM * mat.densityKgM3;
    carbonKgCO2ePerM2 += massKgPerM2 * mat.embodiedCarbonKgCO2ePerKg;
    if (mat.costUnit === 'm3') costPerM2INR += tM * mat.costPerUnitINR;
    else if (mat.costUnit === 'kg') costPerM2INR += massKgPerM2 * mat.costPerUnitINR;
    else costPerM2INR += mat.costPerUnitINR;
  }

  return {
    totalThicknessMm: Number(totalThicknessMm.toFixed(1)),
    totalThicknessM: Number((totalThicknessMm / 1000).toFixed(4)),
    arealWeightKNm2: Number(arealWeightKNm2.toFixed(2)),
    rValueM2KW: Number(rValueM2KW.toFixed(2)),
    uValueWm2K: Number((1 / Math.max(0.05, rValueM2KW)).toFixed(2)),
    carbonKgCO2ePerM2: Number(carbonKgCO2ePerM2.toFixed(2)),
    costPerM2INR: Number(costPerM2INR.toFixed(0)),
  };
}

/**
 * Pulls live Tensora structural materials into the BIM Material Library without losing custom entries.
 */
export function syncMaterialsFromStructural(
  structuralMaterials: Material[],
  currentBimMaterials: BimLibraryMaterial[]
): BimLibraryMaterial[] {
  const next = [...currentBimMaterials];
  for (const sm of structuralMaterials) {
    const existingIdx = next.findIndex(
      (b) => b.linkedStructuralMaterialId === sm.id || b.name.toLowerCase() === sm.name.toLowerCase()
    );
    const entry: BimLibraryMaterial = {
      id: existingIdx >= 0 ? next[existingIdx].id : `BM_STRUCT_${sm.id}`,
      name: sm.name,
      category: sm.type === 'Steel' ? 'Steel' : 'Concrete',
      densityKgM3: Math.round(sm.unitWeight * 100),
      unitWeightKNm3: sm.unitWeight,
      elasticModulusGPa: sm.E,
      strengthMPa: sm.f_yield_or_c,
      fuMPa: sm.fu,
      thermalLambdaWmK: sm.type === 'Steel' ? 50.0 : 1.65,
      embodiedCarbonKgCO2ePerKg: sm.type === 'Steel' ? 1.85 : 0.14,
      costPerUnitINR: sm.type === 'Steel' ? 95 : 6500,
      costUnit: sm.type === 'Steel' ? 'kg' : 'm3',
      fireRating: sm.type === 'Steel' ? 'R 60' : 'REI 120',
      colorHex: sm.type === 'Steel' ? '#3b82f6' : '#cbd5e1',
      source: 'structural',
      linkedStructuralMaterialId: sm.id,
    };
    if (existingIdx >= 0) next[existingIdx] = { ...next[existingIdx], ...entry };
    else next.push(entry);
  }
  return next;
}

/**
 * Converts a Concrete or Steel BIM material into a Tensora structural Material for DSM analysis.
 */
export function bimMaterialToStructuralMaterial(
  bm: BimLibraryMaterial,
  existingIds: string[]
): Material | null {
  if (bm.category !== 'Concrete' && bm.category !== 'Steel') return null;
  let id = bm.linkedStructuralMaterialId || `M_BIM_${bm.id.replace(/[^A-Z0-9]/gi, '').slice(0, 8)}`;
  let suffix = 1;
  while (existingIds.includes(id)) {
    id = `M_BIM_${suffix++}`;
  }
  const isSteel = bm.category === 'Steel';
  return {
    id,
    name: bm.name,
    type: isSteel ? 'Steel' : 'Concrete',
    E: bm.elasticModulusGPa ?? (isSteel ? 200 : Number((5 * Math.sqrt(bm.strengthMPa || 25)).toFixed(2))),
    unitWeight: bm.unitWeightKNm3 || (isSteel ? 78.5 : 25.0),
    f_yield_or_c: bm.strengthMPa ?? (isSteel ? 250 : 25),
    fu: bm.fuMPa ?? (isSteel ? 410 : undefined),
    poissonRatio: isSteel ? 0.3 : 0.2,
  };
}

/**
 * Converts a composite Slab/Roof assembly into a transferable Tensora structural Slab Section.
 */
export function bimAssemblyToSlabSection(
  asm: BimCompositeAssembly,
  bimMaterials: BimLibraryMaterial[],
  fallbackConcreteMatId: string,
  existingIds: string[]
): Section {
  const props = computeAssemblyProps(asm, bimMaterials);
  let id = `S_BIM_${asm.id.replace(/[^A-Z0-9]/gi, '').slice(0, 10)}`;
  let suffix = 1;
  while (existingIds.includes(id)) {
    id = `S_BIM_${suffix++}`;
  }
  // Use core structural thickness when present, else total thickness
  const structLayer = asm.layers.find((l) => l.function === 'Structure');
  const depthM = Math.max(0.075, (structLayer ? structLayer.thicknessMm : props.totalThicknessMm) / 1000);
  return {
    id,
    name: `${asm.name} (${props.totalThicknessMm}mm)`,
    materialId: fallbackConcreteMatId,
    shape: 'Slab',
    width: 1.0,
    depth: Number(depthM.toFixed(3)),
    catalogSource: 'Custom',
  };
}
