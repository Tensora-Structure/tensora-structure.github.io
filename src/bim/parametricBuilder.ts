import type { Frame, GridSettings, Joint, Material, Section, Slab } from '../types';
import { STEEL_CATALOG, catalogEntryToSection } from '../lib/steelSections';
import { computeStairFootprint, computeStairRotatedBbox } from './modelBuilder';
import type { BimArchElement, BimLodLevel } from './types';

export type ParametricPresetId =
  | 'rural_load_bearing'
  | 'row_house_g1'
  | 'rural_shop_g1'
  | 'villa_g1'
  | 'school_g2'
  | 'duplex_g2'
  | 'apt_walkup_g4'
  | 'portal_warehouse'
  | 'hostel_pg_g5'
  | 'peb_factory'
  | 'clinic_g3'
  | 'office_g3'
  | 'apt_midrise_g8'
  | 'showroom_g3'
  | 'tower_pile_g5'
  | 'hotel_business_g7'
  | 'mall_retail_g4'
  | 'cold_storage_ind'
  | 'hospital_g6'
  | 'it_park_glass_g10'
  | 'highrise_res_g15'
  | 'data_center_g4'
  | 'steel_highrise_diagrid'
  | 'airport_terminal_shell';

export type BuildingCommonality =
  | 'Very High'
  | 'High'
  | 'Medium-High'
  | 'Medium'
  | 'Medium-Low'
  | 'Low'
  | 'Very Low'
  | 'Rare';

export type BuildingCategoryTag =
  | 'Residential'
  | 'Commercial'
  | 'Institutional'
  | 'Industrial'
  | 'Hospitality'
  | 'Healthcare'
  | 'Special / Infrastructure';

export type FacadeSide = 'south' | 'east' | 'west' | 'north';

export interface VerticalBuildingPresetDefaults {
  baysX: number;
  baysZ: number;
  bayWidthX: number;
  bayDepthZ: number;
  stories: number;
  storyHeight: number;
  roofType: 'flat' | 'gable' | 'shed';
  includePiles: boolean;
  hasSlabs: boolean;
  colWidthM: number;
  colDepthM: number;
  beamWidthM: number;
  beamDepthM: number;
  slabThicknessM: number;
  liveLoadKNm2: number;
  floorFinishKNm2: number;
  beamDeadUdlKNm: number;
  wallThicknessM: number;
  wallAssemblyId: string;
  roofAssemblyId: string;
  curtainWallSides: FacadeSide[];
  braced: boolean;
  steelColDesignation?: string;
  steelBeamDesignation?: string;
  steelBraceDesignation?: string;
  pileDiameterM: number;
  pileLengthM: number;
  spaceNamePrefix: string;
  occupancy: string;
}

export interface VerticalBuildingPresetMeta {
  id: ParametricPresetId;
  code: string;
  rank: number; // 1 = most common / cheapest in India, 24 = rarest / most expensive
  name: string;
  description: string;
  category: BuildingCategoryTag;
  structureType: 'RCC' | 'Steel';
  costMinINRPerSqft: number;
  costMaxINRPerSqft: number;
  costRangeINRPerSqft: string;
  commonality: BuildingCommonality;
  isCodeNote: string;
  defaults: VerticalBuildingPresetDefaults;
}

/**
 * 24 Indian vertical building generators ordered strictly from most commonly constructed
 * (lowest cost per sq.ft) to least commonly constructed (highest cost & niche engineering).
 */
export const VERTICAL_BUILDING_PRESETS: VerticalBuildingPresetMeta[] = [
  {
    id: 'rural_load_bearing',
    code: 'RLB',
    rank: 1,
    name: 'Load-Bearing Brick House',
    description: 'Confined brick masonry shell with tie-columns, plinth/lintel bands, thin RCC roof slab & minimal MEP.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 1100,
    costMaxINRPerSqft: 1450,
    costRangeINRPerSqft: '₹1,100–1,450/sq.ft',
    commonality: 'Very High',
    isCodeNote: 'IS 4326 / IS 1905 / IS 456',
    defaults: {
      baysX: 2, baysZ: 2, bayWidthX: 3.6, bayDepthZ: 3.6, stories: 1, storyHeight: 3.0,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.23, colDepthM: 0.23, beamWidthM: 0.23, beamDepthM: 0.30, slabThicknessM: 0.12,
      liveLoadKNm2: 1.5, floorFinishKNm2: 1.0, beamDeadUdlKNm: 5.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_CAVITY', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.4, pileLengthM: 6.0,
      spaceNamePrefix: 'Dwelling Room', occupancy: 'Residential',
    },
  },
  {
    id: 'row_house_g1',
    code: 'ROW',
    rank: 2,
    name: 'Affordable Row House (EWS/LIG)',
    description: 'Compact repeated RCC frame with brick infill, 125mm slabs, single stair flight & economical finishes.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 1350,
    costMaxINRPerSqft: 1650,
    costRangeINRPerSqft: '₹1,350–1,650/sq.ft',
    commonality: 'Very High',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (2.0 kN/m²)',
    defaults: {
      baysX: 2, baysZ: 2, bayWidthX: 3.8, bayDepthZ: 4.0, stories: 2, storyHeight: 3.0,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.23, colDepthM: 0.30, beamWidthM: 0.23, beamDepthM: 0.35, slabThicknessM: 0.125,
      liveLoadKNm2: 2.0, floorFinishKNm2: 1.0, beamDeadUdlKNm: 6.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.4, pileLengthM: 6.0,
      spaceNamePrefix: 'Unit Floor', occupancy: 'Residential',
    },
  },
  {
    id: 'rural_shop_g1',
    code: 'RSH',
    rank: 3,
    name: 'Shop-cum-Residence (Bazaar Block)',
    description: 'Ground-floor retail bays with rolling shutter opening and residential floor(s) above.',
    category: 'Commercial',
    structureType: 'RCC',
    costMinINRPerSqft: 1450,
    costMaxINRPerSqft: 1800,
    costRangeINRPerSqft: '₹1,450–1,800/sq.ft',
    commonality: 'Very High',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (3.0 kN/m²)',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 4.0, bayDepthZ: 4.2, stories: 2, storyHeight: 3.2,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.30, colDepthM: 0.30, beamWidthM: 0.23, beamDepthM: 0.40, slabThicknessM: 0.13,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.25, beamDeadUdlKNm: 7.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.45, pileLengthM: 7.0,
      spaceNamePrefix: 'Retail / Living', occupancy: 'Mercantile',
    },
  },
  {
    id: 'villa_g1',
    code: 'VIL',
    rank: 4,
    name: 'Modern Residential Villa',
    description: 'RCC moment frame, cavity masonry walls, living zone spaces, core stair & monopitch roof.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 1600,
    costMaxINRPerSqft: 2100,
    costRangeINRPerSqft: '₹1,600–2,100/sq.ft',
    commonality: 'High',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (2.0 kN/m²)',
    defaults: {
      baysX: 2, baysZ: 2, bayWidthX: 5.0, bayDepthZ: 4.5, stories: 2, storyHeight: 3.2,
      roofType: 'shed', includePiles: false, hasSlabs: true,
      colWidthM: 0.30, colDepthM: 0.35, beamWidthM: 0.23, beamDepthM: 0.40, slabThicknessM: 0.15,
      liveLoadKNm2: 2.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_CAVITY', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.45, pileLengthM: 8.0,
      spaceNamePrefix: 'Living Zone', occupancy: 'Residential',
    },
  },
  {
    id: 'school_g2',
    code: 'SCH',
    rank: 5,
    name: 'School / Coaching Block',
    description: 'Linear classroom bays with wide corridor loading, cross-ventilation ribbon windows & core staircases.',
    category: 'Institutional',
    structureType: 'RCC',
    costMinINRPerSqft: 1650,
    costMaxINRPerSqft: 2150,
    costRangeINRPerSqft: '₹1,650–2,150/sq.ft',
    commonality: 'High',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (3.0 kN/m²)',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 5.0, bayDepthZ: 4.5, stories: 3, storyHeight: 3.3,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.30, colDepthM: 0.45, beamWidthM: 0.23, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.25, beamDeadUdlKNm: 8.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.5, pileLengthM: 8.0,
      spaceNamePrefix: 'Classroom Floor', occupancy: 'Educational',
    },
  },
  {
    id: 'duplex_g2',
    code: 'DUP',
    rank: 6,
    name: 'Independent Urban Duplex',
    description: 'Multi-level urban house with front glazed balcony facade, AAC blockwork & terrace parapet roof.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 1700,
    costMaxINRPerSqft: 2250,
    costRangeINRPerSqft: '₹1,700–2,250/sq.ft',
    commonality: 'High',
    isCodeNote: 'IS 456 / SP 34 / IS 875 Pt 2',
    defaults: {
      baysX: 2, baysZ: 2, bayWidthX: 4.8, bayDepthZ: 4.5, stories: 3, storyHeight: 3.15,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.30, colDepthM: 0.40, beamWidthM: 0.23, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 2.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 8.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south'], braced: false, pileDiameterM: 0.45, pileLengthM: 8.0,
      spaceNamePrefix: 'Duplex Level', occupancy: 'Residential',
    },
  },
  {
    id: 'apt_walkup_g4',
    code: 'AW4',
    rank: 7,
    name: 'Walk-Up Apartment (Stilt + Floors)',
    description: 'Workhorse Indian builder-floor typology: stilt parking plus typical residential slabs on shallow footings.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 1750,
    costMaxINRPerSqft: 2250,
    costRangeINRPerSqft: '₹1,750–2,250/sq.ft',
    commonality: 'High',
    isCodeNote: 'IS 456 / IS 13920 / Soft-Storey Check',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 4.5, bayDepthZ: 4.5, stories: 5, storyHeight: 3.0,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.30, colDepthM: 0.45, beamWidthM: 0.23, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 2.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.5, pileLengthM: 10.0,
      spaceNamePrefix: 'Apartment Floor', occupancy: 'Residential',
    },
  },
  {
    id: 'portal_warehouse',
    code: 'PWH',
    rank: 8,
    name: 'Industrial Steel Portal Warehouse',
    description: 'ISMB steel frame, pinned diagonal braces, gable insulated roof, loading shutter & enclosure.',
    category: 'Industrial',
    structureType: 'Steel',
    costMinINRPerSqft: 1600,
    costMaxINRPerSqft: 2400,
    costRangeINRPerSqft: '₹1,600–2,400/sq.ft',
    commonality: 'Medium-High',
    isCodeNote: 'IS 800:2007 / IS 875 Pt 3 Wind',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 6.0, bayDepthZ: 6.0, stories: 1, storyHeight: 6.0,
      roofType: 'gable', includePiles: false, hasSlabs: false,
      colWidthM: 0.35, colDepthM: 0.35, beamWidthM: 0.23, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 0.75, floorFinishKNm2: 0.5, beamDeadUdlKNm: 4.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_INSUL',
      curtainWallSides: ['east'], braced: true,
      steelColDesignation: 'ISMB 350', steelBeamDesignation: 'ISMB 350', steelBraceDesignation: 'TATA RHS 120x60x4.0',
      pileDiameterM: 0.5, pileLengthM: 8.0,
      spaceNamePrefix: 'Warehouse Bay', occupancy: 'Industrial Storage',
    },
  },
  {
    id: 'hostel_pg_g5',
    code: 'HST',
    rank: 9,
    name: 'Student Hostel / PG Block',
    description: 'High-density modular RCC grid with repetitive partition walls, central wet risers & stair core.',
    category: 'Institutional',
    structureType: 'RCC',
    costMinINRPerSqft: 1800,
    costMaxINRPerSqft: 2350,
    costRangeINRPerSqft: '₹1,800–2,350/sq.ft',
    commonality: 'Medium-High',
    isCodeNote: 'IS 456 / IS 13920 / NBC Fire',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 4.2, bayDepthZ: 4.0, stories: 6, storyHeight: 3.0,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.30, colDepthM: 0.50, beamWidthM: 0.23, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: [], braced: false, pileDiameterM: 0.5, pileLengthM: 10.0,
      spaceNamePrefix: 'Hostel Floor', occupancy: 'Residential',
    },
  },
  {
    id: 'peb_factory',
    code: 'PEB',
    rank: 10,
    name: 'PEB Manufacturing Shed (Crane-Ready)',
    description: 'Heavy-duty steel shed with wide 7×8m bays, ISMB/ISWB portal frames, diagonal bracing & insulated gable.',
    category: 'Industrial',
    structureType: 'Steel',
    costMinINRPerSqft: 1800,
    costMaxINRPerSqft: 2600,
    costRangeINRPerSqft: '₹1,800–2,600/sq.ft',
    commonality: 'Medium-High',
    isCodeNote: 'IS 800:2007 / IS 807 Crane / Wind',
    defaults: {
      baysX: 5, baysZ: 2, bayWidthX: 7.0, bayDepthZ: 8.0, stories: 1, storyHeight: 8.0,
      roofType: 'gable', includePiles: false, hasSlabs: false,
      colWidthM: 0.45, colDepthM: 0.45, beamWidthM: 0.25, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 0.75, floorFinishKNm2: 0.5, beamDeadUdlKNm: 6.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_INSUL',
      curtainWallSides: [], braced: true,
      steelColDesignation: 'ISMB 450', steelBeamDesignation: 'ISWB 400', steelBraceDesignation: 'TATA RHS 160x80x5.0',
      pileDiameterM: 0.5, pileLengthM: 10.0,
      spaceNamePrefix: 'Production Bay', occupancy: 'Industrial',
    },
  },
  {
    id: 'clinic_g3',
    code: 'CLN',
    rank: 11,
    name: 'Polyclinic / Diagnostic Centre',
    description: 'Healthcare shell with front glazing, equipment-ready partitions & vertical wet/HVAC risers.',
    category: 'Healthcare',
    structureType: 'RCC',
    costMinINRPerSqft: 2100,
    costMaxINRPerSqft: 2700,
    costRangeINRPerSqft: '₹2,100–2,700/sq.ft',
    commonality: 'Medium',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (3.0 kN/m²)',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 5.0, bayDepthZ: 5.0, stories: 4, storyHeight: 3.3,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.35, colDepthM: 0.45, beamWidthM: 0.23, beamDepthM: 0.50, slabThicknessM: 0.15,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south'], braced: false, pileDiameterM: 0.5, pileLengthM: 10.0,
      spaceNamePrefix: 'Clinic Floor', occupancy: 'Institutional',
    },
  },
  {
    id: 'office_g3',
    code: 'OFF',
    rank: 12,
    name: 'Multi-Bay RCC Office',
    description: 'Office envelope with glazed curtain walls, ribbon windows, core stairs, MEP mains & flat insulated roof.',
    category: 'Commercial',
    structureType: 'RCC',
    costMinINRPerSqft: 2200,
    costMaxINRPerSqft: 2900,
    costRangeINRPerSqft: '₹2,200–2,900/sq.ft',
    commonality: 'Medium',
    isCodeNote: 'IS 456 / IS 1893 / IS 875 Pt 2',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 5.0, bayDepthZ: 4.5, stories: 3, storyHeight: 3.2,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.35, colDepthM: 0.35, beamWidthM: 0.23, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east'], braced: false, pileDiameterM: 0.5, pileLengthM: 8.0,
      spaceNamePrefix: 'Office Floor', occupancy: 'Office',
    },
  },
  {
    id: 'apt_midrise_g8',
    code: 'AM8',
    rank: 13,
    name: 'Mid-Rise Residential Tower + Piles',
    description: 'Gated-community residential envelope with optional bored piles, front glazing, partitions & lift/stair core.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 2300,
    costMaxINRPerSqft: 3000,
    costRangeINRPerSqft: '₹2,300–3,000/sq.ft',
    commonality: 'Medium',
    isCodeNote: 'IS 456 / IS 13920 / IS 2911 Piles',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 4.8, bayDepthZ: 4.5, stories: 9, storyHeight: 3.05,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.40, colDepthM: 0.55, beamWidthM: 0.25, beamDepthM: 0.50, slabThicknessM: 0.16,
      liveLoadKNm2: 2.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south'], braced: false, pileDiameterM: 0.6, pileLengthM: 12.0,
      spaceNamePrefix: 'Tower Residence', occupancy: 'Residential',
    },
  },
  {
    id: 'showroom_g3',
    code: 'SHW',
    rank: 14,
    name: 'Auto / Retail Glass Showroom',
    description: 'High-visibility retail display envelope with 3-sided structural glazing & wide shutter entrance.',
    category: 'Commercial',
    structureType: 'RCC',
    costMinINRPerSqft: 2400,
    costMaxINRPerSqft: 3200,
    costRangeINRPerSqft: '₹2,400–3,200/sq.ft',
    commonality: 'Medium',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (4.0 kN/m²)',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 6.5, bayDepthZ: 5.5, stories: 4, storyHeight: 4.0,
      roofType: 'flat', includePiles: false, hasSlabs: true,
      colWidthM: 0.45, colDepthM: 0.45, beamWidthM: 0.30, beamDepthM: 0.55, slabThicknessM: 0.175,
      liveLoadKNm2: 4.0, floorFinishKNm2: 1.75, beamDeadUdlKNm: 7.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east', 'west'], braced: false, pileDiameterM: 0.6, pileLengthM: 12.0,
      spaceNamePrefix: 'Showroom Floor', occupancy: 'Mercantile',
    },
  },
  {
    id: 'tower_pile_g5',
    code: 'TWP',
    rank: 15,
    name: 'Mid-Rise Core Tower + Bored Piles',
    description: 'Mid-rise concrete tower with deep bored pile foundation, curtain walls & full vertical core.',
    category: 'Commercial',
    structureType: 'RCC',
    costMinINRPerSqft: 2500,
    costMaxINRPerSqft: 3200,
    costRangeINRPerSqft: '₹2,500–3,200/sq.ft',
    commonality: 'Medium',
    isCodeNote: 'IS 456 / IS 13920 / IS 2911',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 5.0, bayDepthZ: 4.5, stories: 5, storyHeight: 3.2,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.35, colDepthM: 0.45, beamWidthM: 0.23, beamDepthM: 0.50, slabThicknessM: 0.15,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.5, beamDeadUdlKNm: 9.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east'], braced: false, pileDiameterM: 0.5, pileLengthM: 8.0,
      spaceNamePrefix: 'Office Floor', occupancy: 'Office',
    },
  },
  {
    id: 'hotel_business_g7',
    code: 'HTL',
    rank: 16,
    name: 'Business Hotel',
    description: 'Hospitality layout with dual glazed faces, room-zone partitions, heavy MEP risers & optional bored piles.',
    category: 'Hospitality',
    structureType: 'RCC',
    costMinINRPerSqft: 2800,
    costMaxINRPerSqft: 3800,
    costRangeINRPerSqft: '₹2,800–3,800/sq.ft',
    commonality: 'Medium-Low',
    isCodeNote: 'IS 456 / IS 13920 / NBC Fire / IS 2911',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 5.2, bayDepthZ: 4.8, stories: 8, storyHeight: 3.3,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.45, colDepthM: 0.55, beamWidthM: 0.25, beamDepthM: 0.50, slabThicknessM: 0.16,
      liveLoadKNm2: 3.0, floorFinishKNm2: 1.75, beamDeadUdlKNm: 10.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east'], braced: false, pileDiameterM: 0.6, pileLengthM: 14.0,
      spaceNamePrefix: 'Guest Floor', occupancy: 'Hospitality',
    },
  },
  {
    id: 'mall_retail_g4',
    code: 'MAL',
    rank: 17,
    name: 'Shopping Mall / Multiplex Podium',
    description: 'Retail podium envelope with 3-sided glazing, wide entrances, heavy HVAC/sprinkler risers & optional piles.',
    category: 'Commercial',
    structureType: 'RCC',
    costMinINRPerSqft: 3000,
    costMaxINRPerSqft: 4200,
    costRangeINRPerSqft: '₹3,000–4,200/sq.ft',
    commonality: 'Medium-Low',
    isCodeNote: 'IS 456 / IS 875 Pt 2 (4.0 kN/m²) / IS 2911',
    defaults: {
      baysX: 4, baysZ: 3, bayWidthX: 7.5, bayDepthZ: 7.5, stories: 5, storyHeight: 4.5,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.60, colDepthM: 0.60, beamWidthM: 0.35, beamDepthM: 0.65, slabThicknessM: 0.20,
      liveLoadKNm2: 4.0, floorFinishKNm2: 2.0, beamDeadUdlKNm: 10.5,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east', 'west'], braced: false, pileDiameterM: 0.75, pileLengthM: 14.0,
      spaceNamePrefix: 'Mall Atrium / Retail', occupancy: 'Mercantile',
    },
  },
  {
    id: 'cold_storage_ind',
    code: 'CSG',
    rank: 18,
    name: 'Cold Storage Insulated Steel Facility',
    description: 'Tall 9.5m braced ISHB/ISMB thermal envelope on piled slab for agri/pharma cold-chain logistics.',
    category: 'Industrial',
    structureType: 'Steel',
    costMinINRPerSqft: 3200,
    costMaxINRPerSqft: 4600,
    costRangeINRPerSqft: '₹3,200–4,600/sq.ft',
    commonality: 'Low',
    isCodeNote: 'IS 800:2007 / PUF Envelope / IS 2911',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 6.5, bayDepthZ: 7.0, stories: 1, storyHeight: 9.5,
      roofType: 'gable', includePiles: true, hasSlabs: false,
      colWidthM: 0.35, colDepthM: 0.35, beamWidthM: 0.25, beamDepthM: 0.45, slabThicknessM: 0.15,
      liveLoadKNm2: 0.75, floorFinishKNm2: 0.75, beamDeadUdlKNm: 5.5,
      wallThicknessM: 0.20, wallAssemblyId: 'ASM_WALL_CAVITY', roofAssemblyId: 'ASM_ROOF_INSUL',
      curtainWallSides: [], braced: true,
      steelColDesignation: 'ISHB 350', steelBeamDesignation: 'ISMB 400', steelBraceDesignation: 'TATA RHS 160x80x5.0',
      pileDiameterM: 0.5, pileLengthM: 10.0,
      spaceNamePrefix: 'Chiller Chamber', occupancy: 'Industrial Storage',
    },
  },
  {
    id: 'hospital_g6',
    code: 'HSP',
    rank: 19,
    name: 'Multi-Speciality Hospital',
    description: 'Clinical-grade envelope with dual glazing, ward partitions, heavy HVAC/medical gas MEP risers & optional piles.',
    category: 'Healthcare',
    structureType: 'RCC',
    costMinINRPerSqft: 3400,
    costMaxINRPerSqft: 4800,
    costRangeINRPerSqft: '₹3,400–4,800/sq.ft',
    commonality: 'Low',
    isCodeNote: 'IS 1893 (I=1.5) / IS 13920 / IS 2911',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 6.5, bayDepthZ: 6.0, stories: 7, storyHeight: 3.9,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.50, colDepthM: 0.60, beamWidthM: 0.30, beamDepthM: 0.60, slabThicknessM: 0.175,
      liveLoadKNm2: 3.5, floorFinishKNm2: 2.0, beamDeadUdlKNm: 11.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east'], braced: false, pileDiameterM: 0.75, pileLengthM: 16.0,
      spaceNamePrefix: 'Clinical Ward', occupancy: 'Institutional',
    },
  },
  {
    id: 'it_park_glass_g10',
    code: 'ITP',
    rank: 20,
    name: 'Grade-A IT Park Tower',
    description: '360° structural glass curtain-wall office tower envelope, full MEP core risers & optional piles.',
    category: 'Commercial',
    structureType: 'RCC',
    costMinINRPerSqft: 3800,
    costMaxINRPerSqft: 5200,
    costRangeINRPerSqft: '₹3,800–5,200/sq.ft',
    commonality: 'Low',
    isCodeNote: 'IS 13920 / IS 875 (4.0 kN/m²) / IS 2911',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 7.5, bayDepthZ: 6.5, stories: 11, storyHeight: 3.8,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.60, colDepthM: 0.60, beamWidthM: 0.30, beamDepthM: 0.60, slabThicknessM: 0.18,
      liveLoadKNm2: 4.0, floorFinishKNm2: 2.0, beamDeadUdlKNm: 7.0,
      wallThicknessM: 0.12, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east', 'west', 'north'], braced: false, pileDiameterM: 0.8, pileLengthM: 18.0,
      spaceNamePrefix: 'Grade-A Office Plate', occupancy: 'Office',
    },
  },
  {
    id: 'highrise_res_g15',
    code: 'HRR',
    rank: 21,
    name: 'High-Rise Residential Tower',
    description: 'High-rise residential envelope with dual glazing, core stairs, vertical risers & deep optional bored piles.',
    category: 'Residential',
    structureType: 'RCC',
    costMinINRPerSqft: 3800,
    costMaxINRPerSqft: 5500,
    costRangeINRPerSqft: '₹3,800–5,500/sq.ft',
    commonality: 'Low',
    isCodeNote: 'IS 16700 / IS 13920 / IS 2911',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 5.5, bayDepthZ: 5.0, stories: 16, storyHeight: 3.15,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.50, colDepthM: 0.75, beamWidthM: 0.30, beamDepthM: 0.55, slabThicknessM: 0.175,
      liveLoadKNm2: 2.0, floorFinishKNm2: 1.75, beamDeadUdlKNm: 10.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south', 'east'], braced: false, pileDiameterM: 0.9, pileLengthM: 20.0,
      spaceNamePrefix: 'High-Rise Residence', occupancy: 'Residential',
    },
  },
  {
    id: 'data_center_g4',
    code: 'DTC',
    rank: 22,
    name: 'Tier-III Data Center',
    description: 'High-density server-hall shell with cavity enclosure, oversized HVAC/power/fire risers & optional piles.',
    category: 'Special / Infrastructure',
    structureType: 'RCC',
    costMinINRPerSqft: 5500,
    costMaxINRPerSqft: 8500,
    costRangeINRPerSqft: '₹5,500–8,500/sq.ft',
    commonality: 'Very Low',
    isCodeNote: 'IS 456 / 12 kN/m² Rack LL / Tier-III',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 7.5, bayDepthZ: 7.5, stories: 5, storyHeight: 4.8,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.65, colDepthM: 0.65, beamWidthM: 0.40, beamDepthM: 0.75, slabThicknessM: 0.225,
      liveLoadKNm2: 12.0, floorFinishKNm2: 2.5, beamDeadUdlKNm: 12.0,
      wallThicknessM: 0.23, wallAssemblyId: 'ASM_WALL_CAVITY', roofAssemblyId: 'ASM_ROOF_RCC',
      curtainWallSides: ['south'], braced: false, pileDiameterM: 0.9, pileLengthM: 18.0,
      spaceNamePrefix: 'Data Hall', occupancy: 'Industrial',
    },
  },
  {
    id: 'steel_highrise_diagrid',
    code: 'SDG',
    rank: 23,
    name: 'Braced Steel Corporate HQ',
    description: 'Corporate glass-tower envelope with 360° curtain walls, full vertical MEP risers & optional piles.',
    category: 'Special / Infrastructure',
    structureType: 'Steel',
    costMinINRPerSqft: 5800,
    costMaxINRPerSqft: 9000,
    costRangeINRPerSqft: '₹5,800–9,000/sq.ft',
    commonality: 'Rare',
    isCodeNote: 'IS 800:2007 / IS 11384 Composite / IS 2911',
    defaults: {
      baysX: 3, baysZ: 2, bayWidthX: 7.5, bayDepthZ: 7.0, stories: 12, storyHeight: 3.9,
      roofType: 'flat', includePiles: true, hasSlabs: true,
      colWidthM: 0.40, colDepthM: 0.40, beamWidthM: 0.25, beamDepthM: 0.50, slabThicknessM: 0.175,
      liveLoadKNm2: 4.0, floorFinishKNm2: 2.0, beamDeadUdlKNm: 7.0,
      wallThicknessM: 0.12, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_INSUL',
      curtainWallSides: ['south', 'east', 'west', 'north'], braced: true,
      steelColDesignation: 'JSPL WPB 400x400', steelBeamDesignation: 'ISMB 500', steelBraceDesignation: 'TATA SHS 180x180x6.0',
      pileDiameterM: 0.9, pileLengthM: 20.0,
      spaceNamePrefix: 'Steel Tower Plate', occupancy: 'Office',
    },
  },
  {
    id: 'airport_terminal_shell',
    code: 'APT',
    rank: 24,
    name: 'Long-Span Steel Terminal / Convention Hall',
    description: 'Monumental 12×10m clear-height steel terminal with WPB 400 columns, welded plate girders, CHS bracing & glass envelope.',
    category: 'Special / Infrastructure',
    structureType: 'Steel',
    costMinINRPerSqft: 6500,
    costMaxINRPerSqft: 11000,
    costRangeINRPerSqft: '₹6,500–11,000/sq.ft',
    commonality: 'Rare',
    isCodeNote: 'IS 800:2007 / Plate Girder / IS 875 Wind',
    defaults: {
      baysX: 4, baysZ: 2, bayWidthX: 12.0, bayDepthZ: 10.0, stories: 1, storyHeight: 12.0,
      roofType: 'shed', includePiles: true, hasSlabs: false,
      colWidthM: 0.40, colDepthM: 0.40, beamWidthM: 0.35, beamDepthM: 0.90, slabThicknessM: 0.15,
      liveLoadKNm2: 0.75, floorFinishKNm2: 0.75, beamDeadUdlKNm: 8.5,
      wallThicknessM: 0.12, wallAssemblyId: 'ASM_WALL_AAC230', roofAssemblyId: 'ASM_ROOF_INSUL',
      curtainWallSides: ['south', 'east', 'west', 'north'], braced: true,
      steelColDesignation: 'JSPL WPB 400x400', steelBeamDesignation: 'PG 900x350x16x28', steelBraceDesignation: 'TATA CHS 219.1x6.0',
      pileDiameterM: 1.0, pileLengthM: 20.0,
      spaceNamePrefix: 'Concourse Hall', occupancy: 'Assembly',
    },
  },
];

export const VERTICAL_BUILDING_PRESET_MAP: Record<ParametricPresetId, VerticalBuildingPresetMeta> =
  VERTICAL_BUILDING_PRESETS.reduce((acc, item) => {
    acc[item.id] = item;
    return acc;
  }, {} as Record<ParametricPresetId, VerticalBuildingPresetMeta>);

export interface DetectedStoreyBounds {
  index: number;
  elevation: number;
  height: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  widthX: number;
  depthZ: number;
  xLines: number[];
  zLines: number[];
}

export interface DetectedBuildingProfile {
  hasModel: boolean;
  stories: number;
  gPlusLabel: string; // e.g. 'G+0', 'G+3', 'G+14'
  levels: number[];
  baseElevation: number;
  roofElevation: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  widthX: number;
  depthZ: number;
  totalHeight: number;
  avgStoryHeight: number;
  avgBayX: number;
  avgBayZ: number;
  xGridCount: number;
  zGridCount: number;
  columnCount: number;
  beamCount: number;
  braceCount: number;
  slabCount: number;
  dominantStructure: 'RCC' | 'Steel' | 'Mixed' | 'Empty';
  approxGrossAreaM2: number;
  approxGrossAreaSqft: number;
  baseColumnsXZ: Array<{ x: number; z: number }>;
  storeys: DetectedStoreyBounds[];
}

function clusterCoords(values: number[], tol = 0.25): number[] {
  if (values.length === 0) return [];
  const sorted = [...values].sort((a, b) => a - b);
  const clusters: number[][] = [[sorted[0]]];
  for (let i = 1; i < sorted.length; i++) {
    const cur = clusters[clusters.length - 1];
    if (sorted[i] - cur[cur.length - 1] <= tol) cur.push(sorted[i]);
    else clusters.push([sorted[i]]);
  }
  return clusters.map((c) => Number((c.reduce((s, v) => s + v, 0) / c.length).toFixed(3)));
}

/**
 * Inspects the active structural model (whatever its shape, height, or G+n storey count)
 * without modifying any joint, frame, slab, section, material, or load.
 */
export function detectBuildingProfile(
  joints: Joint[],
  frames: Frame[],
  slabs: Slab[],
  materials: Material[],
  sections: Section[]
): DetectedBuildingProfile {
  if (joints.length === 0) {
    return {
      hasModel: false,
      stories: 0,
      gPlusLabel: 'Empty',
      levels: [],
      baseElevation: 0,
      roofElevation: 0,
      minX: 0, maxX: 0, minZ: 0, maxZ: 0, widthX: 0, depthZ: 0, totalHeight: 0,
      avgStoryHeight: 3.2, avgBayX: 5.0, avgBayZ: 4.5,
      xGridCount: 0, zGridCount: 0,
      columnCount: 0, beamCount: 0, braceCount: 0, slabCount: slabs.length,
      dominantStructure: 'Empty',
      approxGrossAreaM2: 0, approxGrossAreaSqft: 0,
      baseColumnsXZ: [], storeys: [],
    };
  }

  const levels = clusterCoords(joints.map((j) => j.y), 0.25);
  const baseElevation = levels[0] ?? 0;
  const roofElevation = levels.length > 1 ? levels[levels.length - 1] : baseElevation + 3.2;
  const effectiveLevels = levels.length > 1 ? levels : [baseElevation, roofElevation];
  const stories = Math.max(1, effectiveLevels.length - 1);
  const gPlusLabel = stories <= 1 ? 'G+0' : `G+${stories - 1}`;

  const xs = joints.map((j) => j.x);
  const zs = joints.map((j) => j.z ?? 0);
  const minX = Number(Math.min(...xs).toFixed(3));
  const maxX = Number(Math.max(...xs).toFixed(3));
  const minZ = Number(Math.min(...zs).toFixed(3));
  const maxZ = Number(Math.max(...zs).toFixed(3));
  const widthX = Number(Math.max(1.0, maxX - minX).toFixed(3));
  const depthZ = Number(Math.max(1.0, maxZ - minZ).toFixed(3));
  const totalHeight = Number(Math.max(2.4, roofElevation - baseElevation).toFixed(3));
  const avgStoryHeight = Number((totalHeight / stories).toFixed(3));

  const xLinesAll = clusterCoords(xs, 0.3);
  const zLinesAll = clusterCoords(zs, 0.3);
  const avgBayX = xLinesAll.length > 1 ? Number(((xLinesAll[xLinesAll.length - 1] - xLinesAll[0]) / (xLinesAll.length - 1)).toFixed(3)) : widthX;
  const avgBayZ = zLinesAll.length > 1 ? Number(((zLinesAll[zLinesAll.length - 1] - zLinesAll[0]) / (zLinesAll.length - 1)).toFixed(3)) : depthZ;

  const secMap = new Map(sections.map((s) => [s.id, s]));
  const matMap = new Map(materials.map((m) => [m.id, m]));
  let rccFrames = 0;
  let steelFrames = 0;
  let columnCount = 0;
  let beamCount = 0;
  let braceCount = 0;
  const jointMap = new Map(joints.map((j) => [j.id, j]));
  const baseColSet = new Map<string, { x: number; z: number }>();

  for (const f of frames) {
    if (f.type === 'Column') {
      columnCount++;
      const jI = jointMap.get(f.nodeI);
      const jJ = jointMap.get(f.nodeJ);
      const lowJ = jI && jJ ? (jI.y <= jJ.y ? jI : jJ) : jI || jJ;
      if (lowJ && Math.abs(lowJ.y - baseElevation) <= 0.35) {
        const key = `${lowJ.x.toFixed(2)}_${(lowJ.z ?? 0).toFixed(2)}`;
        baseColSet.set(key, { x: lowJ.x, z: lowJ.z ?? 0 });
      }
    } else if (f.type === 'Beam') beamCount++;
    else braceCount++;

    const sec = secMap.get(f.sectionId);
    const mat = sec ? matMap.get(sec.materialId) : undefined;
    if (mat?.type === 'Steel') steelFrames++;
    else if (mat?.type === 'Concrete') rccFrames++;
  }

  for (const j of joints) {
    if (j.support !== 'Free' && Math.abs(j.y - baseElevation) <= 0.35) {
      const key = `${j.x.toFixed(2)}_${(j.z ?? 0).toFixed(2)}`;
      if (!baseColSet.has(key)) baseColSet.set(key, { x: j.x, z: j.z ?? 0 });
    }
  }

  const dominantStructure: DetectedBuildingProfile['dominantStructure'] =
    rccFrames === 0 && steelFrames === 0 ? 'Empty'
    : steelFrames === 0 ? 'RCC'
    : rccFrames === 0 ? 'Steel'
    : rccFrames >= steelFrames * 3 ? 'RCC'
    : steelFrames >= rccFrames * 3 ? 'Steel'
    : 'Mixed';

  // Per-storey bounds so stepped/setback/podium buildings wrap cleanly at each floor!
  const storeys: DetectedStoreyBounds[] = [];
  let sumFloorArea = 0;
  for (let iy = 0; iy < stories; iy++) {
    const elev = effectiveLevels[iy];
    const nextElev = effectiveLevels[iy + 1];
    const height = Number(Math.max(2.4, nextElev - elev).toFixed(3));
    const floorJoints = joints.filter((j) => j.y >= elev - 0.3 && j.y <= nextElev + 0.3);
    const topJoints = joints.filter((j) => Math.abs(j.y - nextElev) <= 0.3);
    const src = topJoints.length >= 2 ? topJoints : floorJoints.length >= 2 ? floorJoints : joints;
    const fx = src.map((j) => j.x);
    const fz = src.map((j) => j.z ?? 0);
    const sMinX = Math.min(...fx);
    const sMaxX = Math.max(...fx);
    const sMinZ = Math.min(...fz);
    const sMaxZ = Math.max(...fz);
    const sW = Math.max(1.0, sMaxX - sMinX);
    const sD = Math.max(1.0, sMaxZ - sMinZ);
    sumFloorArea += sW * sD;
    storeys.push({
      index: iy,
      elevation: Number(elev.toFixed(3)),
      height,
      minX: Number(sMinX.toFixed(3)),
      maxX: Number(sMaxX.toFixed(3)),
      minZ: Number(sMinZ.toFixed(3)),
      maxZ: Number(sMaxZ.toFixed(3)),
      widthX: Number(sW.toFixed(3)),
      depthZ: Number(sD.toFixed(3)),
      xLines: clusterCoords(fx, 0.3),
      zLines: clusterCoords(fz, 0.3),
    });
  }

  const approxGrossAreaM2 = Number(sumFloorArea.toFixed(1));
  return {
    hasModel: true,
    stories,
    gPlusLabel,
    levels: effectiveLevels,
    baseElevation: Number(baseElevation.toFixed(3)),
    roofElevation: Number(roofElevation.toFixed(3)),
    minX, maxX, minZ, maxZ, widthX, depthZ, totalHeight,
    avgStoryHeight, avgBayX, avgBayZ,
    xGridCount: xLinesAll.length,
    zGridCount: zLinesAll.length,
    columnCount, beamCount, braceCount, slabCount: slabs.length,
    dominantStructure,
    approxGrossAreaM2,
    approxGrossAreaSqft: Math.round(approxGrossAreaM2 * 10.7639),
    baseColumnsXZ: Array.from(baseColSet.values()),
    storeys,
  };
}

export interface ApplyTypologyOptions {
  targetLod?: BimLodLevel;
  includeEnvelope?: boolean;
  includeOpenings?: boolean;
  includeInteriors?: boolean;
  includeMep?: boolean;
  includeRoof?: boolean;
  includePiles?: boolean;
  roofTypeOverride?: 'flat' | 'gable' | 'shed';
}

export interface ApplyTypologyResult {
  name: string;
  description: string;
  presetMeta: VerticalBuildingPresetMeta;
  profile: DetectedBuildingProfile;
  archElements: BimArchElement[];
}

interface PlacedStairSpec {
  origin: { x: number; z: number };
  width: number;
  run: number;
  shape: 'straight' | 'l-shape' | 'u-shape';
  angleDeg: number;
  bboxMinX: number;
  bboxMaxX: number;
  bboxMinZ: number;
  bboxMaxZ: number;
}

/**
 * Fits a staircase strictly INSIDE [minX..maxX] x [minZ..maxZ] with wall/column clearance.
 * Automatically picks X vs Z run direction and falls back from u-shape/l-shape to straight
 * on compact bays so a staircase can NEVER protrude through exterior walls or slabs.
 */
function placeStairInBounds(
  desiredShape: 'straight' | 'l-shape' | 'u-shape',
  minX: number,
  maxX: number,
  minZ: number,
  maxZ: number,
  clear = 0.35
): PlacedStairSpec | null {
  const c = Math.min(clear, Math.max(0.1, (maxX - minX) * 0.08), Math.max(0.1, (maxZ - minZ) * 0.08));
  const ix0 = minX + c;
  const ix1 = maxX - c;
  const iz0 = minZ + c;
  const iz1 = maxZ - c;
  const availX = ix1 - ix0;
  const availZ = iz1 - iz0;
  if (Math.max(availX, availZ) < 1.55 || Math.min(availX, availZ) < 0.8) return null;

  const alongZ = availZ > availX * 1.12;
  const spanAlong = alongZ ? availZ : availX;
  const spanAcross = alongZ ? availX : availZ;

  let shape: 'straight' | 'l-shape' | 'u-shape' = desiredShape;
  if (shape === 'u-shape' && (spanAcross < 1.75 || spanAlong < 1.9)) {
    shape = 'straight';
  } else if (shape === 'l-shape' && Math.min(spanAlong, spanAcross) < 2.1) {
    shape = 'straight';
  }

  let width: number;
  let run: number;
  if (shape === 'u-shape') {
    const maxW = (spanAcross - 0.05) / 2.15;
    width = Math.max(0.75, Math.min(1.2, maxW));
    run = Math.max(1.5, Math.min(4.0, spanAlong));
    if (computeStairFootprint('u-shape', width, run).totalZ > spanAcross + 1e-4) {
      shape = 'straight';
      width = Math.max(0.75, Math.min(1.2, spanAcross));
    }
  } else if (shape === 'l-shape') {
    width = Math.max(0.75, Math.min(1.2, spanAcross * 0.4));
    run = Math.max(1.5, Math.min(3.8, spanAlong, spanAcross));
  } else {
    width = Math.max(0.75, Math.min(1.2, spanAcross));
    run = Math.max(1.5, Math.min(4.2, spanAlong));
  }

  const fp = computeStairFootprint(shape, width, run);
  // Orient along +X (angleDeg=0) or along +Z (angleDeg=-90) strictly inside the interior box
  const angleDeg = alongZ ? -90 : 0;
  const origin = alongZ
    ? { x: Number(ix1.toFixed(3)), z: Number(iz0.toFixed(3)) }
    : { x: Number(Math.max(ix0, ix1 - fp.totalX).toFixed(3)), z: Number(iz0.toFixed(3)) };

  const { bbox } = computeStairRotatedBbox(origin, 0, 3.0, shape, width, run, angleDeg);
  return {
    origin,
    width: Number(width.toFixed(3)),
    run: Number(run.toFixed(3)),
    shape,
    angleDeg,
    bboxMinX: bbox.min.x,
    bboxMaxX: bbox.max.x,
    bboxMinZ: bbox.min.z,
    bboxMaxZ: bbox.max.z,
  };
}

function pickBestStairBay(
  st: DetectedStoreyBounds,
  slabs: Slab[],
  jointMap: Map<string, Joint>
): { minX: number; maxX: number; minZ: number; maxZ: number } {
  const nextElev = st.elevation + st.height;
  // Prefer an actual modeled slab bay on the floor above/at this storey so stairs never land inside an L-shape cutout
  const candidates: Array<{ minX: number; maxX: number; minZ: number; maxZ: number; score: number }> = [];
  for (const sl of slabs) {
    const pts = sl.nodeIds.map((id) => jointMap.get(id)).filter((j): j is Joint => Boolean(j));
    if (pts.length < 3) continue;
    const avgY = pts.reduce((s, p) => s + p.y, 0) / pts.length;
    if (Math.abs(avgY - nextElev) > 0.45 && Math.abs(avgY - st.elevation) > 0.45) continue;
    const xs = pts.map((p) => p.x);
    const zs = pts.map((p) => p.z ?? 0);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minZ = Math.min(...zs);
    const maxZ = Math.max(...zs);
    const w = maxX - minX;
    const d = maxZ - minZ;
    if (Math.max(w, d) >= 2.2 && Math.min(w, d) >= 1.5) {
      // Prefer rear-east (high X, low Z) bay like typical core placement
      candidates.push({ minX, maxX, minZ, maxZ, score: maxX - minZ + (w * d >= 9 ? 2 : 0) });
    }
  }
  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0];
    return { minX: best.minX, maxX: best.maxX, minZ: best.minZ, maxZ: best.maxZ };
  }

  // Otherwise pick the largest/rear-east grid cell inside detected xLines x zLines
  if (st.xLines.length >= 2 && st.zLines.length >= 2) {
    for (let ix = st.xLines.length - 2; ix >= 0; ix--) {
      for (let iz = 0; iz < st.zLines.length - 1; iz++) {
        const minX = st.xLines[ix];
        const maxX = st.xLines[ix + 1];
        const minZ = st.zLines[iz];
        const maxZ = st.zLines[iz + 1];
        if (Math.max(maxX - minX, maxZ - minZ) >= 2.2 && Math.min(maxX - minX, maxZ - minZ) >= 1.5) {
          return { minX, maxX, minZ, maxZ };
        }
      }
    }
  }

  return { minX: st.minX, maxX: st.maxX, minZ: st.minZ, maxZ: st.maxZ };
}

/**
 * Safely generates Architectural envelope, doors/windows, interior partitions & spaces,
 * core stairs, vertical & horizontal MEP systems, roof, and optional under-column piles
 * DIRECTLY ONTO the user's active structural model (exact G+n storeys, setbacks & footprint).
 * NEVER modifies joints, frames, slabs, sections, materials, or loads.
 */
export function applyTypologyToExistingModel(
  preset: ParametricPresetId,
  joints: Joint[],
  frames: Frame[],
  slabs: Slab[],
  materials: Material[],
  sections: Section[],
  opts: ApplyTypologyOptions = {}
): ApplyTypologyResult {
  const meta = VERTICAL_BUILDING_PRESET_MAP[preset] ?? VERTICAL_BUILDING_PRESET_MAP.office_g3;
  const d = meta.defaults;
  const profile = detectBuildingProfile(joints, frames, slabs, materials, sections);
  const jointMap = new Map(joints.map((j) => [j.id, j]));
  const targetLod: BimLodLevel = opts.targetLod ?? 400;
  const includeEnvelope = opts.includeEnvelope ?? true;
  const includeOpenings = opts.includeOpenings ?? true;
  const includeInteriors = opts.includeInteriors ?? true;
  const includeMep = opts.includeMep ?? (targetLod >= 350);
  const includeRoof = opts.includeRoof ?? true;
  const includePiles = opts.includePiles ?? (d.includePiles || profile.stories >= 6);
  const roofType = opts.roofTypeOverride ?? d.roofType;

  const isSteelPreset = meta.structureType === 'Steel';
  const isHeavyMep =
    preset === 'data_center_g4' ||
    preset === 'hospital_g6' ||
    preset === 'mall_retail_g4' ||
    preset === 'airport_terminal_shell';
  const isGlazed = (side: FacadeSide) => d.curtainWallSides.includes(side);
  const stamp = `OPT_${meta.code}`;
  const archElements: BimArchElement[] = [];
  const placedStairs: PlacedStairSpec[] = [];

  for (const st of profile.storeys) {
    const iy = st.index;
    const elev = st.elevation;
    const wallH = Math.max(2.0, st.height - Math.max(isSteelPreset ? 0.35 : d.beamDepthM + 0.02, 0.45));
    const sMinX = st.minX;
    const sMaxX = st.maxX;
    const sMinZ = st.minZ;
    const sMaxZ = st.maxZ;
    const sW = st.widthX;
    const sD = st.depthZ;

    const southId = `${stamp}_WS_${iy}`;
    const northId = `${stamp}_WN_${iy}`;
    const eastId = `${stamp}_WE_${iy}`;
    const westId = `${stamp}_WW_${iy}`;

    if (includeEnvelope) {
      archElements.push(
        {
          id: southId,
          kind: isGlazed('south') ? 'curtainWall' : 'wall',
          name: `South Facade L${iy}`,
          storeyElevation: elev,
          start: { x: sMinX, z: sMaxZ },
          end: { x: sMaxX, z: sMaxZ },
          height: wallH,
          thickness: isGlazed('south') ? 0.12 : d.wallThicknessM,
          assemblyId: d.wallAssemblyId,
          fireRating: isGlazed('south') ? 'EI 30' : 'REI 180',
          loadBearing: preset === 'rural_load_bearing',
        },
        {
          id: northId,
          kind: isGlazed('north') ? 'curtainWall' : 'wall',
          name: `North Facade L${iy}`,
          storeyElevation: elev,
          start: { x: sMinX, z: sMinZ },
          end: { x: sMaxX, z: sMinZ },
          height: wallH,
          thickness: isGlazed('north') ? 0.12 : d.wallThicknessM,
          assemblyId: d.wallAssemblyId,
          fireRating: isGlazed('north') ? 'EI 30' : 'REI 180',
          loadBearing: preset === 'rural_load_bearing',
        },
        {
          id: eastId,
          kind: isGlazed('east') ? 'curtainWall' : 'wall',
          name: `East Facade L${iy}`,
          storeyElevation: elev,
          start: { x: sMaxX, z: sMinZ },
          end: { x: sMaxX, z: sMaxZ },
          height: wallH,
          thickness: isGlazed('east') ? 0.12 : d.wallThicknessM,
          assemblyId: isGlazed('east') ? undefined : d.wallAssemblyId,
          fireRating: isGlazed('east') ? 'EI 30' : 'REI 180',
          loadBearing: preset === 'rural_load_bearing',
        },
        {
          id: westId,
          kind: isGlazed('west') ? 'curtainWall' : 'wall',
          name: `West Facade L${iy}`,
          storeyElevation: elev,
          start: { x: sMinX, z: sMinZ },
          end: { x: sMinX, z: sMaxZ },
          height: wallH,
          thickness: isGlazed('west') ? 0.12 : d.wallThicknessM,
          assemblyId: isGlazed('west') ? undefined : d.wallAssemblyId,
          fireRating: isGlazed('west') ? 'EI 30' : 'REI 180',
          loadBearing: preset === 'rural_load_bearing',
        }
      );

      if (includeOpenings && targetLod >= 300) {
        if (iy === 0) {
          const isWideDoor = isSteelPreset || preset === 'rural_shop_g1' || preset === 'showroom_g3' || preset === 'mall_retail_g4';
          const nDoorBaysX = Math.max(1, st.xLines.length > 1 ? st.xLines.length - 1 : 1);
          const doorCenterOff = nDoorBaysX % 2 === 0 ? sW / (2 * nDoorBaysX) : sW * 0.5;
          archElements.push({
            id: `${stamp}_DOOR_MAIN`,
            kind: 'door',
            name: isSteelPreset ? 'Loading Bay Shutter Door' : isWideDoor ? 'Main Wide Entry / Shutter' : 'Main Entrance Door',
            storeyElevation: elev,
            hostWallId: southId,
            offsetAlongWall: doorCenterOff,
            width: Math.min(sW * 0.6, isSteelPreset ? 3.4 : isWideDoor ? 2.8 : 1.8),
            openingHeight: Math.min(wallH - 0.2, isSteelPreset ? 3.8 : 2.2),
            fireRating: 'FD 60',
          });
        }
        if (!isGlazed('north')) {
          const winCount = Math.max(1, st.xLines.length > 1 ? st.xLines.length - 1 : Math.round(sW / 5));
          const baySpan = sW / winCount;
          for (let w = 0; w < winCount; w++) {
            archElements.push({
              id: `${stamp}_WIN_${iy}_${w}`,
              kind: 'window',
              name: `Window L${iy}-${w + 1}`,
              storeyElevation: elev,
              hostWallId: northId,
              offsetAlongWall: (w + 0.5) * baySpan,
              sillHeight: 0.9,
              width: Math.min(2.2, baySpan * 0.45),
              openingHeight: Math.min(1.4, Math.max(0.8, wallH - 1.2)),
              fireRating: 'EW 30',
            });
          }
        }
      }
    }

    if (includeInteriors) {
      archElements.push({
        id: `${stamp}_SP_${iy}`,
        kind: 'space',
        name: profile.stories === 1 ? d.spaceNamePrefix : `${d.spaceNamePrefix} L${iy}`,
        storeyElevation: elev,
        spaceMin: { x: sMinX + 0.2, z: sMinZ + 0.2 },
        spaceMax: { x: Math.max(sMinX + 0.6, sMaxX - 0.2), z: Math.max(sMinZ + 0.6, sMaxZ - 0.2) },
        spaceHeight: Math.max(2.2, wallH - 0.1),
        occupancy: d.occupancy,
      });

      // Compute staircase FIRST inside a valid slab/column bay so partition walls never slice through it
      let floorStair: PlacedStairSpec | null = null;
      if (targetLod >= 300 && profile.stories > 1) {
        const bay = pickBestStairBay(st, slabs, jointMap);
        floorStair = placeStairInBounds(iy % 2 === 0 ? 'straight' : 'u-shape', bay.minX, bay.maxX, bay.minZ, bay.maxZ, 0.35);
        if (!floorStair) {
          floorStair = placeStairInBounds('straight', sMinX, sMaxX, sMinZ, sMaxZ, 0.35);
        }
        if (floorStair) {
          placedStairs.push(floorStair);
          archElements.push({
            id: `${stamp}_STAIR_${iy}`,
            kind: 'stair',
            name: `Core Stair L${iy}→L${iy + 1}`,
            storeyElevation: elev,
            stairOrigin: floorStair.origin,
            stairWidth: floorStair.width,
            stairRise: st.height,
            stairRun: floorStair.run,
            stairShape: floorStair.shape,
            stairAngleDeg: floorStair.angleDeg,
          });
        }
      }

      // Add interior partition walls along detected intermediate grid lines for enclosed typologies (skip wide-open sheds/halls & stair footprints)
      if (!isSteelPreset && preset !== 'airport_terminal_shell' && preset !== 'mall_retail_g4' && st.xLines.length >= 3 && targetLod >= 300) {
        const innerX = st.xLines.slice(1, -1);
        innerX.slice(0, 3).forEach((px, pIdx) => {
          if (px <= sMinX + 0.5 || px >= sMaxX - 0.5) return;
          if (floorStair && px > floorStair.bboxMinX - 0.15 && px < floorStair.bboxMaxX + 0.15) return;
          archElements.push({
            id: `${stamp}_PART_${iy}_${pIdx}`,
            kind: 'wall',
            name: `Interior Partition L${iy}-${pIdx + 1}`,
            storeyElevation: elev,
            start: { x: px, z: sMinZ + 0.25 },
            end: { x: px, z: sMaxZ - 0.25 },
            height: wallH,
            thickness: 0.15,
            assemblyId: 'ASM_WALL_AAC230',
            fireRating: 'EI 60',
            loadBearing: false,
          });
        });
      }
    }

    if (includeMep && targetLod >= 350) {
      let midZ = (sMinZ + sMaxZ) * 0.5;
      // Avoid running HVAC main directly along a middle column grid line (e.g. even baysZ)
      if (st.zLines.length >= 3 && st.zLines.some((zl) => Math.abs(zl - midZ) < 0.45)) {
        const midIdx = Math.floor(st.zLines.length / 2);
        const bayMid = 0.5 * (st.zLines[midIdx - 1] + st.zLines[midIdx]);
        midZ = Number(Math.min(sMaxZ - 0.9, Math.max(sMinZ + 0.9, bayMid)).toFixed(3));
      }
      const runY = Number((elev + Math.min(st.height - 0.5, Math.max(1.85, st.height - 0.6))).toFixed(3));
      const xMinRun = sMinX + 0.5;
      const xMaxRun = Math.max(xMinRun + 0.8, sMaxX - 0.5);
      const diffCount = Math.max(1, st.xLines.length > 1 ? st.xLines.length - 1 : Math.round(sW / 5));
      const diffBay = sW / diffCount;

      archElements.push(
        {
          id: `${stamp}_DUCT_${iy}`,
          kind: 'duct',
          name: `HVAC Supply Main L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMinRun, y: runY, z: midZ },
          mepEnd: { x: xMaxRun, y: runY, z: midZ },
          mepSystem: 'HVAC Supply',
          mepWidth: isHeavyMep ? 0.75 : 0.5,
          mepHeight: isHeavyMep ? 0.4 : 0.28,
        },
        {
          id: `${stamp}_PIPE_${iy}`,
          kind: 'pipe',
          name: `Fire Sprinkler Main L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMinRun, y: Number((runY - 0.22).toFixed(3)), z: Math.min(sMaxZ - 0.4, midZ + Math.min(0.85, sD * 0.2)) },
          mepEnd: { x: xMaxRun, y: Number((runY - 0.22).toFixed(3)), z: Math.min(sMaxZ - 0.4, midZ + Math.min(0.85, sD * 0.2)) },
          mepSystem: 'Fire Sprinkler',
          mepDiameter: isHeavyMep ? 0.16 : 0.12,
        },
        {
          id: `${stamp}_TRAY_${iy}`,
          kind: 'cableTray',
          name: `Electrical Cable Tray L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMinRun, y: Number((runY + 0.05).toFixed(3)), z: Math.max(sMinZ + 0.4, midZ - Math.min(0.85, sD * 0.2)) },
          mepEnd: { x: xMaxRun, y: Number((runY + 0.05).toFixed(3)), z: Math.max(sMinZ + 0.4, midZ - Math.min(0.85, sD * 0.2)) },
          mepSystem: 'Electrical Tray',
          mepWidth: isHeavyMep ? 0.55 : 0.35,
          mepHeight: isHeavyMep ? 0.12 : 0.08,
        }
      );

      for (let b = 0; b < diffCount; b++) {
        archElements.push({
          id: `${stamp}_DIFF_${iy}_${b}`,
          kind: 'airTerminal',
          name: `Supply Diffuser L${iy}-${b + 1}`,
          storeyElevation: elev,
          mepStart: { x: Number((sMinX + (b + 0.5) * diffBay).toFixed(3)), y: Number((runY - 0.16).toFixed(3)), z: midZ },
          mepSystem: 'HVAC Supply',
          mepWidth: 0.6,
        });
      }
    }
  }

  // Vertical core MEP risers spanning the entire detected G+n height (kept clear of walls & stair core)
  if (includeMep && targetLod >= 350 && profile.storeys.length > 0) {
    const topSt = profile.storeys[profile.storeys.length - 1];
    const shaftZ = Number(Math.min(topSt.maxZ - 0.55, Math.max(topSt.minZ + 0.55, topSt.maxZ - 0.9)).toFixed(3));
    const defaultShaftX = Math.max(topSt.minX + 0.6, topSt.maxX - 0.9);
    const stairHitsDefault = placedStairs.some(
      (ps) => defaultShaftX > ps.bboxMinX - 0.4 && defaultShaftX < ps.bboxMaxX + 0.4 && shaftZ > ps.bboxMinZ - 0.4 && shaftZ < ps.bboxMaxZ + 0.4
    );
    const shaftX = Number((stairHitsDefault ? Math.min(topSt.maxX - 0.6, topSt.minX + 0.9) : defaultShaftX).toFixed(3));
    const topY = Number(Math.max(profile.baseElevation + 2.0, profile.roofElevation - 0.45).toFixed(3));
    archElements.push(
      {
        id: `${stamp}_RISER_HVAC`,
        kind: 'duct',
        name: 'Vertical HVAC Supply Riser',
        storeyElevation: profile.baseElevation,
        mepStart: { x: shaftX, y: profile.baseElevation + 0.2, z: shaftZ },
        mepEnd: { x: shaftX, y: topY, z: shaftZ },
        mepSystem: 'HVAC Supply',
        mepWidth: isHeavyMep ? 0.7 : 0.55,
        mepHeight: isHeavyMep ? 0.45 : 0.35,
      },
      {
        id: `${stamp}_RISER_FIRE`,
        kind: 'pipe',
        name: 'Vertical Fire Wet Riser',
        storeyElevation: profile.baseElevation,
        mepStart: { x: shaftX, y: profile.baseElevation, z: Math.min(topSt.maxZ - 0.35, shaftZ + 0.8) },
        mepEnd: { x: shaftX, y: topY, z: Math.min(topSt.maxZ - 0.35, shaftZ + 0.8) },
        mepSystem: 'Fire Sprinkler',
        mepDiameter: isHeavyMep ? 0.18 : 0.15,
      },
      {
        id: `${stamp}_RISER_ELEC`,
        kind: 'cableTray',
        name: 'Vertical Electrical Busbar Riser',
        storeyElevation: profile.baseElevation,
        mepStart: { x: shaftX, y: profile.baseElevation + 0.1, z: Math.max(topSt.minZ + 0.35, shaftZ - 0.8) },
        mepEnd: { x: shaftX, y: topY, z: Math.max(topSt.minZ + 0.35, shaftZ - 0.8) },
        mepSystem: 'Electrical Tray',
        mepWidth: isHeavyMep ? 0.55 : 0.4,
        mepHeight: 0.1,
      }
    );
  }

  // Roof over the actual top storey bounds
  if (includeRoof && profile.storeys.length > 0) {
    const topSt = profile.storeys[profile.storeys.length - 1];
    archElements.push({
      id: `${stamp}_ROOF`,
      kind: 'roof',
      name: roofType === 'gable' ? 'Insulated Gable Roof' : roofType === 'shed' ? 'Monopitch Roof' : 'Flat Terrace Parapet Roof',
      storeyElevation: profile.roofElevation,
      roofMin: { x: topSt.minX, z: topSt.minZ },
      roofMax: { x: topSt.maxX, z: topSt.maxZ },
      roofStyle: roofType,
      roofPitchHeight: roofType === 'flat' ? 0.35 : roofType === 'shed' ? 1.4 : 2.2,
      roofOverhang: roofType === 'flat' ? 0.45 : 0.65,
      thickness: isSteelPreset ? 0.12 : 0.18,
      assemblyId: d.roofAssemblyId,
      fireRating: 'REI 90',
    });
  }

  // Piles placed strictly underneath detected base columns / supports
  if (includePiles && profile.baseColumnsXZ.length > 0) {
    const autoPileDia = profile.stories >= 12 ? 0.9 : profile.stories >= 8 ? 0.75 : profile.stories >= 5 ? 0.6 : d.pileDiameterM;
    const autoPileLen = profile.stories >= 12 ? 20 : profile.stories >= 8 ? 15 : profile.stories >= 5 ? 12 : d.pileLengthM;
    const pDiaMm = Math.round(autoPileDia * 1000);
    profile.baseColumnsXZ.forEach((pt, idx) => {
      archElements.push({
        id: `${stamp}_PILE_${idx + 1}`,
        kind: 'pile',
        name: `Pile P${idx + 1} (Ø${pDiaMm}×${autoPileLen}m)`,
        storeyElevation: profile.baseElevation,
        pileCenter: { x: Number(pt.x.toFixed(3)), z: Number(pt.z.toFixed(3)) },
        pileDiameter: autoPileDia,
        pileLength: autoPileLen,
      });
    });
  }

  return {
    name: `${meta.name} → ${profile.gPlusLabel} (${profile.stories}S, LOD ${targetLod})`,
    description: meta.description,
    presetMeta: meta,
    profile,
    archElements,
  };
}

export interface ParametricGenerationResult {
  name: string;
  description: string;
  presetMeta: VerticalBuildingPresetMeta;
  targetLod: BimLodLevel;
  archElements: BimArchElement[];
  structural: {
    joints: Joint[];
    frames: Frame[];
    slabs: Slab[];
    gridSettings: GridSettings;
    extraSections: Section[];
  };
}

export interface ParametricOptions {
  baysX?: number;
  baysZ?: number;
  bayWidthX?: number;
  bayDepthZ?: number;
  stories?: number;
  storyHeight?: number;
  includePiles?: boolean;
  roofType?: 'flat' | 'gable' | 'shed';
  targetLod?: BimLodLevel;
}

/**
 * Parametric building generator (pure TypeScript equivalent of procedural BIM scripting):
 * Produces BOTH architectural BIM elements (walls, curtain walls, doors, windows, roofs,
 * stairs, spaces, piles, MEP risers/mains) AND a valid, connected 3D structural frame ready
 * to push directly into Tensora's DSM analysis solver and automated BOQ/BBS engines.
 */
export function generateParametricBuilding(
  preset: ParametricPresetId,
  existingMaterials: Material[],
  existingSections: Section[],
  opts: ParametricOptions = {}
): ParametricGenerationResult {
  const meta = VERTICAL_BUILDING_PRESET_MAP[preset] ?? VERTICAL_BUILDING_PRESET_MAP.office_g3;
  const d = meta.defaults;
  const isSteelPreset = meta.structureType === 'Steel';

  const concMatId = existingMaterials.find((m) => m.type === 'Concrete')?.id || existingMaterials[0]?.id || 'M2';
  const steelMatId = existingMaterials.find((m) => m.type === 'Steel')?.id || existingMaterials[0]?.id || 'M1';
  const extraSections: Section[] = [];

  const ensureSection = (name: string, factory: () => Section): string => {
    const found = [...existingSections, ...extraSections].find((s) => s.name === name);
    if (found) return found.id;
    const created = factory();
    extraSections.push(created);
    return created.id;
  };

  const colWmm = Math.round(d.colWidthM * 1000);
  const colDmm = Math.round(d.colDepthM * 1000);
  const bmWmm = Math.round(d.beamWidthM * 1000);
  const bmDmm = Math.round(d.beamDepthM * 1000);
  const slMmm = Math.round(d.slabThicknessM * 1000);

  const colRcId = ensureSection(`RC Col ${colWmm}x${colDmm} (BIM)`, () => ({
    id: `S_BIM_C${colWmm}x${colDmm}`,
    name: `RC Col ${colWmm}x${colDmm} (BIM)`,
    materialId: concMatId,
    shape: 'Rectangular',
    width: d.colWidthM,
    depth: d.colDepthM,
  }));

  const beamRcId = ensureSection(`RC Beam ${bmWmm}x${bmDmm} (BIM)`, () => ({
    id: `S_BIM_B${bmWmm}x${bmDmm}`,
    name: `RC Beam ${bmWmm}x${bmDmm} (BIM)`,
    materialId: concMatId,
    shape: 'Rectangular',
    width: d.beamWidthM,
    depth: d.beamDepthM,
  }));

  const slabId = ensureSection(`RC Slab ${slMmm}mm (BIM)`, () => ({
    id: `S_BIM_SL${slMmm}`,
    name: `RC Slab ${slMmm}mm (BIM)`,
    materialId: concMatId,
    shape: 'Slab',
    width: 1.0,
    depth: d.slabThicknessM,
  }));

  const ensureSteel = (designation: string | undefined, fallbackShape: 'I-Shape' | 'HollowRect', idPrefix: string, fallbackId: string): string => {
    const entry =
      (designation ? STEEL_CATALOG.find((e) => e.designation === designation) : undefined) ||
      STEEL_CATALOG.find((e) => e.shape === fallbackShape);
    if (!entry) return fallbackId;
    const safeTag = entry.designation.replace(/[^A-Za-z0-9]/g, '').slice(0, 14);
    return ensureSection(`${entry.designation} (${entry.catalogSource})`, () =>
      catalogEntryToSection(entry, steelMatId, `${idPrefix}_${safeTag}`)
    );
  };

  const steelColId = ensureSteel(d.steelColDesignation, 'I-Shape', 'S_BIM_SC', colRcId);
  const steelBmId = ensureSteel(d.steelBeamDesignation, 'I-Shape', 'S_BIM_SB', steelColId);
  const braceId = ensureSteel(d.steelBraceDesignation, 'HollowRect', 'S_BIM_BR', steelColId);

  const baysX = Math.max(1, opts.baysX ?? d.baysX);
  const baysZ = Math.max(1, opts.baysZ ?? d.baysZ);
  const bayW = Math.max(2.0, opts.bayWidthX ?? d.bayWidthX);
  const bayD = Math.max(2.0, opts.bayDepthZ ?? d.bayDepthZ);
  const stories = Math.max(1, opts.stories ?? d.stories);
  const storyH = Math.max(2.4, opts.storyHeight ?? d.storyHeight);
  const roofType = opts.roofType ?? d.roofType;
  const includePiles = opts.includePiles ?? d.includePiles;
  const targetLod: BimLodLevel = opts.targetLod ?? 350;

  const joints: Joint[] = [];
  const frames: Frame[] = [];
  const slabs: Slab[] = [];
  const archElements: BimArchElement[] = [];

  const totalX = Number((baysX * bayW).toFixed(3));
  const totalZ = Number((baysZ * bayD).toFixed(3));
  const jid = (ix: number, iy: number, iz: number) => `J_S${iy}_X${ix}_Z${iz}`;

  for (let iy = 0; iy <= stories; iy++) {
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iz = 0; iz <= baysZ; iz++) {
        joints.push({
          id: jid(ix, iy, iz),
          x: Number((ix * bayW).toFixed(3)),
          y: Number((iy * storyH).toFixed(3)),
          z: Number((iz * bayD).toFixed(3)),
          support: iy === 0 ? 'Fixed' : 'Free',
          loads: [],
        });
      }
    }
  }

  let colIdx = 1;
  let bmIdx = 1;
  let slIdx = 1;
  let brIdx = 1;
  const activeColSec = isSteelPreset ? steelColId : colRcId;
  const activeBmSec = isSteelPreset ? steelBmId : beamRcId;

  for (let iy = 0; iy < stories; iy++) {
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iz = 0; iz <= baysZ; iz++) {
        frames.push({
          id: `Column_C${colIdx++}`,
          nodeI: jid(ix, iy, iz),
          nodeJ: jid(ix, iy + 1, iz),
          type: 'Column',
          sectionId: activeColSec,
          loads: [],
        });
      }
    }

    // Perimeter cross-bracing on braced steel typologies
    if (d.braced && baysX >= 2) {
      frames.push({
        id: `Brace_BR${brIdx++}`,
        nodeI: jid(0, iy, 0),
        nodeJ: jid(1, iy + 1, 0),
        type: 'Brace',
        sectionId: braceId,
        loads: [],
        releases: { m3I: true, m3J: true, m2I: true, m2J: true },
      });
      frames.push({
        id: `Brace_BR${brIdx++}`,
        nodeI: jid(0, iy, baysZ),
        nodeJ: jid(1, iy + 1, baysZ),
        type: 'Brace',
        sectionId: braceId,
        loads: [],
        releases: { m3I: true, m3J: true, m2I: true, m2J: true },
      });
      if (stories >= 4) {
        frames.push({
          id: `Brace_BR${brIdx++}`,
          nodeI: jid(baysX, iy, 0),
          nodeJ: jid(baysX - 1, iy + 1, 0),
          type: 'Brace',
          sectionId: braceId,
          loads: [],
          releases: { m3I: true, m3J: true, m2I: true, m2J: true },
        });
        frames.push({
          id: `Brace_BR${brIdx++}`,
          nodeI: jid(baysX, iy, baysZ),
          nodeJ: jid(baysX - 1, iy + 1, baysZ),
          type: 'Brace',
          sectionId: braceId,
          loads: [],
          releases: { m3I: true, m3J: true, m2I: true, m2J: true },
        });
      }
    }
  }

  for (let iy = 1; iy <= stories; iy++) {
    for (let ix = 0; ix < baysX; ix++) {
      for (let iz = 0; iz <= baysZ; iz++) {
        frames.push({
          id: `Beam_B${bmIdx++}`,
          nodeI: jid(ix, iy, iz),
          nodeJ: jid(ix + 1, iy, iz),
          type: 'Beam',
          sectionId: activeBmSec,
          loads: [{ id: `LP_B${bmIdx}_D`, type: 'UDL', direction: 'GlobalY', value: d.beamDeadUdlKNm, loadCaseId: 'LC1' }],
        });
      }
    }
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iz = 0; iz < baysZ; iz++) {
        frames.push({
          id: `Beam_B${bmIdx++}`,
          nodeI: jid(ix, iy, iz),
          nodeJ: jid(ix, iy, iz + 1),
          type: 'Beam',
          sectionId: activeBmSec,
          loads: [{ id: `LP_B${bmIdx}_D`, type: 'UDL', direction: 'GlobalY', value: d.beamDeadUdlKNm, loadCaseId: 'LC1' }],
        });
      }
    }

    const hasCoreStairBay =
      targetLod >= 300 &&
      stories > 1 &&
      (baysX > 1 || baysZ > 1) &&
      Boolean(placeStairInBounds('straight', Math.max(0, totalX - bayW), totalX, 0, bayD, 0.35));

    if (d.hasSlabs) {
      for (let ix = 0; ix < baysX; ix++) {
        for (let iz = 0; iz < baysZ; iz++) {
          // Leave structural stairwell opening in the rear-east core bay on elevated floors
          if (hasCoreStairBay && ix === baysX - 1 && iz === 0) continue;
          slabs.push({
            id: `Slab_S${slIdx++}`,
            nodeIds: [jid(ix, iy, iz), jid(ix + 1, iy, iz), jid(ix + 1, iy, iz + 1), jid(ix, iy, iz + 1)],
            sectionId: slabId,
            loads: [
              { id: `LP_SL${slIdx}_D`, type: 'UDL', value: d.floorFinishKNm2, loadCaseId: 'LC1' },
              { id: `LP_SL${slIdx}_L`, type: 'UDL', value: d.liveLoadKNm2, loadCaseId: 'LC2' },
            ],
          });
        }
      }
    }
  }

  // Architectural shell per story
  const stamp = meta.code;
  const isGlazed = (side: FacadeSide) => d.curtainWallSides.includes(side);

  for (let iy = 0; iy < stories; iy++) {
    const elev = Number((iy * storyH).toFixed(3));
    const wallH = Math.max(2.0, storyH - Math.max(isSteelPreset ? 0.35 : d.beamDepthM + 0.02, 0.45));
    const southId = `P_${stamp}_WS_${iy}`;
    const northId = `P_${stamp}_WN_${iy}`;
    const eastId = `P_${stamp}_WE_${iy}`;
    const westId = `P_${stamp}_WW_${iy}`;

    archElements.push(
      {
        id: southId,
        kind: isGlazed('south') ? 'curtainWall' : 'wall',
        name: `South Facade L${iy}`,
        storeyElevation: elev,
        start: { x: 0, z: totalZ },
        end: { x: totalX, z: totalZ },
        height: wallH,
        thickness: isGlazed('south') ? 0.12 : d.wallThicknessM,
        assemblyId: d.wallAssemblyId,
        fireRating: isGlazed('south') ? 'EI 30' : 'REI 180',
        loadBearing: preset === 'rural_load_bearing',
      },
      {
        id: northId,
        kind: isGlazed('north') ? 'curtainWall' : 'wall',
        name: `North Wall L${iy}`,
        storeyElevation: elev,
        start: { x: 0, z: 0 },
        end: { x: totalX, z: 0 },
        height: wallH,
        thickness: isGlazed('north') ? 0.12 : d.wallThicknessM,
        assemblyId: d.wallAssemblyId,
        fireRating: isGlazed('north') ? 'EI 30' : 'REI 180',
        loadBearing: preset === 'rural_load_bearing',
      },
      {
        id: eastId,
        kind: isGlazed('east') ? 'curtainWall' : 'wall',
        name: `East Facade L${iy}`,
        storeyElevation: elev,
        start: { x: totalX, z: 0 },
        end: { x: totalX, z: totalZ },
        height: wallH,
        thickness: isGlazed('east') ? 0.12 : d.wallThicknessM,
        assemblyId: isGlazed('east') ? undefined : d.wallAssemblyId,
        fireRating: isGlazed('east') ? 'EI 30' : 'REI 180',
        loadBearing: preset === 'rural_load_bearing',
      },
      {
        id: westId,
        kind: isGlazed('west') ? 'curtainWall' : 'wall',
        name: `West Wall L${iy}`,
        storeyElevation: elev,
        start: { x: 0, z: 0 },
        end: { x: 0, z: totalZ },
        height: wallH,
        thickness: isGlazed('west') ? 0.12 : d.wallThicknessM,
        assemblyId: isGlazed('west') ? undefined : d.wallAssemblyId,
        fireRating: isGlazed('west') ? 'EI 30' : 'REI 180',
        loadBearing: preset === 'rural_load_bearing',
      }
    );

    if (iy === 0 && targetLod >= 300) {
      const isWideDoor = isSteelPreset || preset === 'rural_shop_g1' || preset === 'showroom_g3' || preset === 'mall_retail_g4';
      const doorOffX =
        d.braced && baysX >= 2
          ? (baysX >= 3 ? 1.5 : 0.5) * bayW
          : baysX % 2 === 0
            ? totalX / (2 * Math.max(1, baysX))
            : totalX * 0.5;
      archElements.push({
        id: `P_${stamp}_DOOR_MAIN`,
        kind: 'door',
        name: isSteelPreset ? 'Loading Bay Shutter Door' : isWideDoor ? 'Main Wide Entry / Shutter' : 'Main Entrance Door',
        storeyElevation: 0,
        hostWallId: southId,
        offsetAlongWall: doorOffX,
        width: isSteelPreset ? Math.min(3.4, bayW * 0.75) : isWideDoor ? Math.min(2.8, bayW * 0.7) : Math.min(1.8, bayW * 0.6),
        openingHeight: Math.min(isSteelPreset ? 3.8 : 2.2, Math.max(2.0, wallH - 0.1)),
        fireRating: 'FD 60',
      });
    }

    // Ribbon windows along north wall if opaque masonry (LOD 300+); skip braced bays so diagonals don't cross glazing
    if (targetLod >= 300 && !isGlazed('north')) {
      const winCount = Math.max(1, baysX);
      for (let w = 0; w < winCount; w++) {
        if (d.braced && (w === 0 || (stories >= 4 && w === baysX - 1)) && baysX >= 2) continue;
        archElements.push({
          id: `P_${stamp}_WIN_${iy}_${w}`,
          kind: 'window',
          name: `Window L${iy}-${w + 1}`,
          storeyElevation: elev,
          hostWallId: northId,
          offsetAlongWall: (w + 0.5) * bayW,
          sillHeight: 0.9,
          width: Math.min(2.2, bayW * 0.45),
          openingHeight: Math.min(1.4, wallH - 1.2),
          fireRating: 'EW 30',
        });
      }
    }

    // Floor spaces
    archElements.push({
      id: `P_${stamp}_SP_${iy}`,
      kind: 'space',
      name: stories === 1 ? d.spaceNamePrefix : `${d.spaceNamePrefix} L${iy}`,
      storeyElevation: elev,
      spaceMin: { x: 0.25, z: 0.25 },
      spaceMax: { x: Math.max(0.75, totalX - 0.25), z: Math.max(0.75, totalZ - 0.25) },
      spaceHeight: Math.max(2.4, wallH - 0.1),
      occupancy: d.occupancy,
    });

    // Stair core flight strictly fitted inside the rear-east bay (LOD 300+)
    if (targetLod >= 300 && stories > 1 && iy < stories) {
      const bayStair =
        placeStairInBounds(iy % 2 === 0 ? 'straight' : 'u-shape', Math.max(0, totalX - bayW), totalX, 0, bayD, 0.35) ||
        placeStairInBounds('straight', 0, totalX, 0, totalZ, 0.35);
      if (bayStair) {
        archElements.push({
          id: `P_${stamp}_STAIR_${iy}`,
          kind: 'stair',
          name: `Core Stair L${iy}→L${iy + 1}`,
          storeyElevation: elev,
          stairOrigin: bayStair.origin,
          stairWidth: bayStair.width,
          stairRise: storyH,
          stairRun: bayStair.run,
          stairShape: bayStair.shape,
          stairAngleDeg: bayStair.angleDeg,
        });
      }
    }

    // Horizontal per-floor MEP mains & diffusers (LOD 350+; routed outside the rear-east stair bay & center column row)
    if (targetLod >= 350) {
      const hasCoreStairBayFloor =
        stories > 1 &&
        (baysX > 1 || baysZ > 1) &&
        Boolean(placeStairInBounds('straight', Math.max(0, totalX - bayW), totalX, 0, bayD, 0.35));
      const midZ =
        baysZ >= 2
          ? baysZ % 2 === 0
            ? Math.max(bayD + 1.0, Math.min(totalZ - 1.0, bayD * 1.5))
            : Math.max(bayD + 1.0, Math.min(totalZ - 1.0, totalZ * 0.5))
          : Math.max(1.0, totalZ * 0.5);
      const runY = Number((elev + Math.min(storyH - 0.65, Math.max(1.85, storyH - 0.72))).toFixed(3));
      const xMin = 0.6;
      const xMax = Math.max(1.6, hasCoreStairBayFloor && baysZ === 1 ? totalX - bayW - 0.6 : totalX - 0.6);
      const isHeavyMep = preset === 'data_center_g4' || preset === 'hospital_g6' || preset === 'mall_retail_g4' || preset === 'airport_terminal_shell';
      archElements.push(
        {
          id: `P_${stamp}_DUCT_${iy}`,
          kind: 'duct',
          name: `HVAC Supply Main L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMin, y: runY, z: midZ },
          mepEnd: { x: xMax, y: runY, z: midZ },
          mepSystem: 'HVAC Supply',
          mepWidth: isHeavyMep ? 0.75 : 0.5,
          mepHeight: isHeavyMep ? 0.4 : 0.28,
        },
        {
          id: `P_${stamp}_PIPE_${iy}`,
          kind: 'pipe',
          name: `Fire Sprinkler Main L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMin, y: Number((runY - 0.22).toFixed(3)), z: Math.min(totalZ - 0.5, midZ + 0.85) },
          mepEnd: { x: xMax, y: Number((runY - 0.22).toFixed(3)), z: Math.min(totalZ - 0.5, midZ + 0.85) },
          mepSystem: 'Fire Sprinkler',
          mepDiameter: isHeavyMep ? 0.16 : 0.12,
        },
        {
          id: `P_${stamp}_TRAY_${iy}`,
          kind: 'cableTray',
          name: `Electrical Cable Tray L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMin, y: Number((runY + 0.05).toFixed(3)), z: Math.max(baysZ >= 2 ? bayD + 0.5 : 0.5, midZ - 0.85) },
          mepEnd: { x: xMax, y: Number((runY + 0.05).toFixed(3)), z: Math.max(baysZ >= 2 ? bayD + 0.5 : 0.5, midZ - 0.85) },
          mepSystem: 'Electrical Tray',
          mepWidth: isHeavyMep ? 0.55 : 0.35,
          mepHeight: isHeavyMep ? 0.12 : 0.08,
        }
      );
      for (let b = 0; b < baysX; b++) {
        if (hasCoreStairBayFloor && baysZ === 1 && b === baysX - 1) continue;
        archElements.push({
          id: `P_${stamp}_DIFF_${iy}_${b}`,
          kind: 'airTerminal',
          name: `Supply Diffuser L${iy}-${b + 1}`,
          storeyElevation: elev,
          mepStart: { x: Number(((b + 0.5) * bayW).toFixed(3)), y: Number((runY - 0.16).toFixed(3)), z: midZ },
          mepSystem: 'HVAC Supply',
          mepWidth: 0.6,
        });
      }
    }
  }

  // Vertical core MEP risers linking every storey (LOD 350+; in dedicated service bay clear of stair core)
  if (targetLod >= 350) {
    const hasCoreStairBayGlobal =
      stories > 1 &&
      (baysX > 1 || baysZ > 1) &&
      Boolean(placeStairInBounds('straight', Math.max(0, totalX - bayW), totalX, 0, bayD, 0.35));
    const shaftX = Number((hasCoreStairBayGlobal && baysZ === 1 ? 0.9 : Math.max(0.8, totalX - 0.9)).toFixed(3));
    const shaftZ = Number(
      (baysZ >= 2
        ? baysZ % 2 === 0
          ? Math.max(bayD + 1.0, Math.min(totalZ - 1.0, bayD * 1.5))
          : Math.max(bayD + 1.0, Math.min(totalZ - 1.0, totalZ * 0.5))
        : Math.max(0.8, totalZ * 0.5)
      ).toFixed(3)
    );
    const topY = Number(Math.max(2.6, stories * storyH - 0.5).toFixed(3));
    archElements.push(
      {
        id: `P_${stamp}_RISER_HVAC`,
        kind: 'duct',
        name: 'Vertical HVAC Supply Riser',
        storeyElevation: 0,
        mepStart: { x: shaftX, y: 0.2, z: shaftZ },
        mepEnd: { x: shaftX, y: topY, z: shaftZ },
        mepSystem: 'HVAC Supply',
        mepWidth: 0.55,
        mepHeight: 0.35,
      },
      {
        id: `P_${stamp}_RISER_FIRE`,
        kind: 'pipe',
        name: 'Vertical Fire Wet Riser',
        storeyElevation: 0,
        mepStart: { x: shaftX, y: 0, z: Math.min(totalZ - 0.4, shaftZ + 0.85) },
        mepEnd: { x: shaftX, y: topY, z: Math.min(totalZ - 0.4, shaftZ + 0.85) },
        mepSystem: 'Fire Sprinkler',
        mepDiameter: 0.15,
      },
      {
        id: `P_${stamp}_RISER_ELEC`,
        kind: 'cableTray',
        name: 'Vertical Electrical Busbar Riser',
        storeyElevation: 0,
        mepStart: { x: shaftX, y: 0.1, z: Math.max(baysZ >= 2 ? bayD + 0.4 : 0.4, shaftZ - 0.85) },
        mepEnd: { x: shaftX, y: topY, z: Math.max(baysZ >= 2 ? bayD + 0.4 : 0.4, shaftZ - 0.85) },
        mepSystem: 'Electrical Tray',
        mepWidth: 0.4,
        mepHeight: 0.1,
      }
    );
  }

  // Parametric Roof
  const roofElev = Number((stories * storyH).toFixed(3));
  archElements.push({
    id: `P_${stamp}_ROOF`,
    kind: 'roof',
    name: roofType === 'gable' ? 'Insulated Gable Roof' : roofType === 'shed' ? 'Monopitch Roof' : 'Flat Terrace Parapet Roof',
    storeyElevation: roofElev,
    roofMin: { x: 0, z: 0 },
    roofMax: { x: totalX, z: totalZ },
    roofStyle: roofType,
    roofPitchHeight: roofType === 'flat' ? 0.35 : roofType === 'shed' ? 1.4 : 2.2,
    roofOverhang: roofType === 'flat' ? 0.45 : 0.65,
    thickness: isSteelPreset ? 0.12 : 0.18,
    assemblyId: d.roofAssemblyId,
    fireRating: 'REI 90',
  });

  // Structural Piles beneath columns if enabled
  if (includePiles) {
    let pileIdx = 1;
    const pDiaMm = Math.round(d.pileDiameterM * 1000);
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iz = 0; iz <= baysZ; iz++) {
        archElements.push({
          id: `P_${stamp}_PILE_${pileIdx++}`,
          kind: 'pile',
          name: `Pile P${pileIdx - 1} (Ø${pDiaMm}×${d.pileLengthM}m)`,
          storeyElevation: 0,
          pileCenter: { x: Number((ix * bayW).toFixed(3)), z: Number((iz * bayD).toFixed(3)) },
          pileDiameter: d.pileDiameterM,
          pileLength: d.pileLengthM,
        });
      }
    }
  }

  const displayName =
    stories !== d.stories
      ? `${meta.name} [${stories}S Custom]`
      : meta.name;

  return {
    name: `${displayName} (LOD ${targetLod})`,
    description: meta.description,
    presetMeta: meta,
    targetLod,
    archElements,
    structural: {
      joints,
      frames,
      slabs,
      gridSettings: {
        xLines: baysX + 1,
        xSpacing: bayW,
        yLines: stories + 1,
        ySpacing: storyH,
        zLines: baysZ + 1,
        zSpacing: bayD,
        rigidDiaphragm: d.hasSlabs,
      },
      extraSections,
    },
  };
}

export interface ScriptExecutionLog {
  ok: boolean;
  messages: string[];
  addedArchElements: BimArchElement[];
  clearedArch?: boolean;
}

/**
 * Safe declarative JSON automation command runner (no eval / new Function).
 * Accepts either a single command object or an array of commands.
 */
export function runBimScriptCommands(rawJson: string): ScriptExecutionLog {
  const messages: string[] = [];
  const addedArchElements: BimArchElement[] = [];
  let clearedArch = false;

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch (err) {
    return { ok: false, messages: [`JSON parse error: ${err instanceof Error ? err.message : String(err)}`], addedArchElements: [] };
  }

  const cmds = Array.isArray(parsed) ? parsed : [parsed];
  cmds.forEach((item, idx) => {
    if (!item || typeof item !== 'object') {
      messages.push(`[#${idx + 1}] Ignored invalid command (expected object).`);
      return;
    }
    const c = item as Record<string, unknown>;
    const op = String(c.cmd || c.type || '').toLowerCase();
    const id = typeof c.id === 'string' && c.id ? c.id : `SCR_${Date.now().toString(36).slice(-4).toUpperCase()}_${idx}`;
    const elev = Number(c.elevation ?? c.storeyElevation ?? 0) || 0;

    if (op === 'clear_arch') {
      clearedArch = true;
      messages.push(`[#${idx + 1}] Cleared architectural elements.`);
    } else if (op === 'add_wall' || op === 'add_curtain_wall') {
      const start = (c.start as { x?: number; z?: number }) || { x: 0, z: 0 };
      const end = (c.end as { x?: number; z?: number }) || { x: 6, z: 0 };
      addedArchElements.push({
        id,
        kind: op === 'add_curtain_wall' ? 'curtainWall' : 'wall',
        name: String(c.name || `Script Wall ${idx + 1}`),
        storeyElevation: elev,
        start: { x: Number(start.x ?? 0), z: Number(start.z ?? 0) },
        end: { x: Number(end.x ?? 6), z: Number(end.z ?? 0) },
        height: Math.max(0.5, Number(c.height ?? 3.2)),
        thickness: Math.max(0.05, Number(c.thickness ?? (op === 'add_curtain_wall' ? 0.12 : 0.23))),
        fireRating: String(c.fireRating || 'REI 120'),
        loadBearing: Boolean(c.loadBearing),
      });
      messages.push(`[#${idx + 1}] Added ${op} '${id}'.`);
    } else if (op === 'add_roof') {
      const min = (c.min as { x?: number; z?: number }) || { x: 0, z: 0 };
      const max = (c.max as { x?: number; z?: number }) || { x: 10, z: 8 };
      addedArchElements.push({
        id,
        kind: 'roof',
        name: String(c.name || `Script Roof ${idx + 1}`),
        storeyElevation: elev,
        roofMin: { x: Number(min.x ?? 0), z: Number(min.z ?? 0) },
        roofMax: { x: Number(max.x ?? 10), z: Number(max.z ?? 8) },
        roofStyle: (c.style === 'gable' || c.style === 'shed' ? c.style : 'flat'),
        roofPitchHeight: Math.max(0.15, Number(c.pitchHeight ?? 1.8)),
        roofOverhang: Math.max(0, Number(c.overhang ?? 0.5)),
        thickness: Math.max(0.08, Number(c.thickness ?? 0.18)),
        fireRating: String(c.fireRating || 'REI 90'),
      });
      messages.push(`[#${idx + 1}] Added roof '${id}'.`);
    } else if (op === 'add_stair') {
      const org = (c.origin as { x?: number; z?: number }) || { x: 1, z: 1 };
      addedArchElements.push({
        id,
        kind: 'stair',
        name: String(c.name || `Script Stair ${idx + 1}`),
        storeyElevation: elev,
        stairOrigin: { x: Number(org.x ?? 1) || 0, z: Number(org.z ?? 1) || 0 },
        stairWidth: Math.max(0.75, Number(c.width ?? 1.2) || 1.2),
        stairRise: Math.max(1.0, Number(c.rise ?? 3.2) || 3.2),
        stairRun: Math.max(1.5, Number(c.run ?? 3.6) || 3.6),
        stairShape: c.shape === 'l-shape' || c.shape === 'u-shape' ? c.shape : 'straight',
        stairAngleDeg: Number(c.angleDeg ?? 0) || 0,
      });
      messages.push(`[#${idx + 1}] Added stair '${id}'.`);
    } else if (op === 'add_pile') {
      const ctr = (c.center as { x?: number; z?: number }) || { x: 0, z: 0 };
      addedArchElements.push({
        id,
        kind: 'pile',
        name: String(c.name || `Script Pile ${idx + 1}`),
        storeyElevation: 0,
        pileCenter: { x: Number(ctr.x ?? 0), z: Number(ctr.z ?? 0) },
        pileDiameter: Math.max(0.25, Number(c.diameter ?? 0.5)),
        pileLength: Math.max(2.0, Number(c.length ?? 8.0)),
      });
      messages.push(`[#${idx + 1}] Added pile '${id}'.`);
    } else if (op === 'add_space') {
      const min = (c.min as { x?: number; z?: number }) || { x: 0, z: 0 };
      const max = (c.max as { x?: number; z?: number }) || { x: 5, z: 4 };
      addedArchElements.push({
        id,
        kind: 'space',
        name: String(c.name || `Space ${idx + 1}`),
        storeyElevation: elev,
        spaceMin: { x: Number(min.x ?? 0), z: Number(min.z ?? 0) },
        spaceMax: { x: Number(max.x ?? 5), z: Number(max.z ?? 4) },
        spaceHeight: Math.max(2.0, Number(c.height ?? 3.0)),
        occupancy: String(c.occupancy || 'Office'),
      });
      messages.push(`[#${idx + 1}] Added space '${id}'.`);
    } else if (op === 'add_duct' || op === 'add_pipe' || op === 'add_cable_tray') {
      const s = (c.start as { x?: number; y?: number; z?: number }) || { x: 0, y: elev + 2.8, z: 2 };
      const e = (c.end as { x?: number; y?: number; z?: number }) || { x: 10, y: elev + 2.8, z: 2 };
      const kind = op === 'add_duct' ? 'duct' : op === 'add_pipe' ? 'pipe' : 'cableTray';
      addedArchElements.push({
        id,
        kind,
        name: String(c.name || `${kind.toUpperCase()} ${idx + 1}`),
        storeyElevation: elev,
        mepStart: { x: Number(s.x ?? 0), y: Number(s.y ?? elev + 2.8), z: Number(s.z ?? 2) },
        mepEnd: { x: Number(e.x ?? 10), y: Number(e.y ?? elev + 2.8), z: Number(e.z ?? 2) },
        mepSystem: op === 'add_duct' ? 'HVAC Supply' : op === 'add_pipe' ? 'Fire Sprinkler' : 'Electrical Tray',
        mepDiameter: Math.max(0.05, Number(c.diameter ?? 0.12)),
        mepWidth: Math.max(0.1, Number(c.width ?? (op === 'add_duct' ? 0.5 : 0.3))),
        mepHeight: Math.max(0.05, Number(c.height ?? (op === 'add_duct' ? 0.3 : 0.08))),
      });
      messages.push(`[#${idx + 1}] Added ${kind} '${id}'.`);
    } else {
      messages.push(`[#${idx + 1}] Unknown command '${op}'. Supported: add_wall, add_curtain_wall, add_roof, add_stair, add_pile, add_space, add_duct, add_pipe, add_cable_tray, clear_arch.`);
    }
  });

  return { ok: true, messages, addedArchElements, clearedArch };
}

export function buildSampleBimScript(profile?: DetectedBuildingProfile | null): string {
  if (!profile || !profile.hasModel) return SAMPLE_BIM_SCRIPT;
  const st0 = profile.storeys[0];
  const minX = st0 ? st0.minX : profile.minX;
  const maxX = st0 ? st0.maxX : profile.maxX;
  const minZ = st0 ? st0.minZ : profile.minZ;
  const maxZ = st0 ? st0.maxZ : profile.maxZ;
  const elev = profile.baseElevation;
  const h = st0 ? st0.height : profile.avgStoryHeight;
  const wallH = Number(Math.max(2.0, h - 0.2).toFixed(2));
  const midX = Number(((minX + maxX) * 0.5).toFixed(2));
  const midZ = Number(((minZ + maxZ) * 0.5).toFixed(2));
  const runY = Number((elev + Math.min(h - 0.5, Math.max(1.85, h - 0.6))).toFixed(2));
  const st =
    placeStairInBounds('u-shape', midX, maxX, minZ, maxZ, 0.35) ||
    placeStairInBounds('straight', minX, maxX, minZ, maxZ, 0.35);
  const topSt = profile.storeys[profile.storeys.length - 1] || st0;
  const cmds: Record<string, unknown>[] = [
    {
      cmd: 'add_wall',
      name: 'Partition Wall P1',
      elevation: elev,
      start: { x: midX, z: Number((minZ + 0.2).toFixed(2)) },
      end: { x: midX, z: Number((maxZ - 0.2).toFixed(2)) },
      height: wallH,
      thickness: 0.15,
    },
    {
      cmd: 'add_space',
      name: 'Conference Room',
      elevation: elev,
      min: { x: Number((minX + 0.2).toFixed(2)), z: Number((minZ + 0.2).toFixed(2)) },
      max: { x: Number(Math.max(minX + 0.6, midX - 0.1).toFixed(2)), z: Number((maxZ - 0.2).toFixed(2)) },
      height: wallH,
      occupancy: 'Assembly',
    },
  ];
  if (st) {
    cmds.push({
      cmd: 'add_stair',
      name: 'Core Stair',
      elevation: elev,
      origin: st.origin,
      width: st.width,
      rise: Number(h.toFixed(2)),
      run: st.run,
      shape: st.shape,
      angleDeg: st.angleDeg,
    });
  }
  cmds.push(
    {
      cmd: 'add_roof',
      name: 'Overhang Gable Roof',
      elevation: profile.roofElevation,
      min: { x: topSt.minX, z: topSt.minZ },
      max: { x: topSt.maxX, z: topSt.maxZ },
      style: 'gable',
      pitchHeight: 1.8,
      overhang: 0.5,
    },
    {
      cmd: 'add_duct',
      name: 'Main Supply Duct',
      elevation: elev,
      start: { x: Number((minX + 0.4).toFixed(2)), y: runY, z: midZ },
      end: { x: Number(Math.max(minX + 1.0, maxX - 0.4).toFixed(2)), y: runY, z: midZ },
      width: 0.5,
      height: 0.28,
    },
    {
      cmd: 'add_pipe',
      name: 'Fire Sprinkler Main',
      elevation: elev,
      start: { x: Number((minX + 0.4).toFixed(2)), y: Number((runY - 0.22).toFixed(2)), z: Number(Math.min(maxZ - 0.4, midZ + 0.6).toFixed(2)) },
      end: { x: Number(Math.max(minX + 1.0, maxX - 0.4).toFixed(2)), y: Number((runY - 0.22).toFixed(2)), z: Number(Math.min(maxZ - 0.4, midZ + 0.6).toFixed(2)) },
      diameter: 0.12,
    }
  );
  return JSON.stringify(cmds, null, 2);
}

export const SAMPLE_BIM_SCRIPT = JSON.stringify(
  [
    { cmd: 'add_wall', name: 'Partition Wall P1', elevation: 0, start: { x: 5, z: 0.2 }, end: { x: 5, z: 4.3 }, height: 3.0, thickness: 0.15 },
    { cmd: 'add_space', name: 'Conference Room', elevation: 0, min: { x: 0.2, z: 0.2 }, max: { x: 4.9, z: 4.3 }, height: 3.0, occupancy: 'Assembly' },
    { cmd: 'add_stair', name: 'Entry Stair', elevation: 0, origin: { x: 6, z: 1 }, width: 1.2, rise: 3.2, run: 3.6, shape: 'u-shape' },
    { cmd: 'add_roof', name: 'Overhang Gable Roof', elevation: 3.2, min: { x: 0, z: 0 }, max: { x: 10, z: 4.5 }, style: 'gable', pitchHeight: 1.8, overhang: 0.5 },
    { cmd: 'add_duct', name: 'Main Supply Duct', elevation: 0, start: { x: 0.5, y: 2.85, z: 2.2 }, end: { x: 9.5, y: 2.85, z: 2.2 }, width: 0.5, height: 0.3 },
    { cmd: 'add_pipe', name: 'Fire Sprinkler Main', elevation: 0, start: { x: 0.5, y: 2.65, z: 3.0 }, end: { x: 9.5, y: 2.65, z: 3.0 }, diameter: 0.12 },
  ],
  null,
  2
);
