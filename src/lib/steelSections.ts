import { Material, Section, SectionShape, SteelCode } from '../types';

export interface SteelCatalogEntry {
  designation: string;
  series:
    | 'ISMB'
    | 'ISHB'
    | 'ISLB'
    | 'ISWB'
    | 'ISMC'
    | 'ISA'
    | 'Tata SHS'
    | 'Tata RHS'
    | 'Tata CHS'
    | 'Jindal NPB'
    | 'Jindal WPB'
    | 'Built-Up PG';
  catalogSource: 'IS 808' | 'Tata Steel' | 'Jindal Steel' | 'IS 800 Welded';
  shape: SectionShape;
  h_mm: number; // depth / outer diameter (mm)
  b_mm: number; // flange width / width (mm)
  tw_mm?: number; // web thickness (mm)
  tf_mm?: number; // flange thickness (mm)
  t_mm?: number; // wall/leg thickness (mm) for SHS/RHS/CHS/Angle
  r1_mm?: number; // root fillet radius (mm)
  massKgPerM: number;
  isColdFormed?: boolean;
  isWelded?: boolean;
}

export const STEEL_MATERIAL_PRESETS: Omit<Material, 'id'>[] = [
  {
    name: 'Fe 250 / E250 Steel (IS 2062 Gr A/B)',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 250,
    fu: 410,
    poissonRatio: 0.30,
  },
  {
    name: 'Fe 345 / E350 Steel (IS 2062 High Tensile)',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 350,
    fu: 490,
    poissonRatio: 0.30,
  },
  {
    name: 'IS 2062 E300 Steel',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 300,
    fu: 440,
    poissonRatio: 0.30,
  },
  {
    name: 'IS 2062 E410 Steel',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 410,
    fu: 540,
    poissonRatio: 0.30,
  },
  {
    name: 'IS 2062 E450 Steel',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 450,
    fu: 590,
    poissonRatio: 0.30,
  },
  {
    name: 'Tata Structura YSt 240 (IS 4923)',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 240,
    fu: 410,
    poissonRatio: 0.30,
  },
  {
    name: 'Tata Structura YSt 310 (IS 4923)',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 310,
    fu: 450,
    poissonRatio: 0.30,
  },
  {
    name: 'Tata Structura YSt 355 (IS 4923)',
    type: 'Steel',
    E: 200,
    unitWeight: 78.5,
    f_yield_or_c: 355,
    fu: 490,
    poissonRatio: 0.30,
  },
];

export const CONCRETE_MATERIAL_PRESETS: Omit<Material, 'id'>[] = [
  { name: 'M20 Concrete (IS 456)', type: 'Concrete', E: 22.36, unitWeight: 25.0, f_yield_or_c: 20, poissonRatio: 0.20 },
  { name: 'M25 Concrete (IS 456)', type: 'Concrete', E: 25.0, unitWeight: 25.0, f_yield_or_c: 25, poissonRatio: 0.20 },
  { name: 'M30 Concrete (IS 456)', type: 'Concrete', E: 27.38, unitWeight: 25.0, f_yield_or_c: 30, poissonRatio: 0.20 },
  { name: 'M35 Concrete (IS 456)', type: 'Concrete', E: 29.58, unitWeight: 25.0, f_yield_or_c: 35, poissonRatio: 0.20 },
  { name: 'M40 Concrete (IS 456)', type: 'Concrete', E: 31.62, unitWeight: 25.0, f_yield_or_c: 40, poissonRatio: 0.20 },
];

export const STEEL_CATALOG: SteelCatalogEntry[] = [
  // --- IS 808 ISMB (Indian Standard Medium Weight Beams) ---
  { designation: 'ISMB 100', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 100, b_mm: 50, tw_mm: 4.7, tf_mm: 7.0, r1_mm: 9, massKgPerM: 8.9 },
  { designation: 'ISMB 125', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 125, b_mm: 70, tw_mm: 5.0, tf_mm: 8.0, r1_mm: 9, massKgPerM: 13.3 },
  { designation: 'ISMB 150', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 150, b_mm: 75, tw_mm: 5.0, tf_mm: 8.0, r1_mm: 9, massKgPerM: 15.0 },
  { designation: 'ISMB 175', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 175, b_mm: 85, tw_mm: 5.8, tf_mm: 9.0, r1_mm: 10, massKgPerM: 19.6 },
  { designation: 'ISMB 200', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 200, b_mm: 100, tw_mm: 5.7, tf_mm: 10.8, r1_mm: 11, massKgPerM: 25.4 },
  { designation: 'ISMB 225', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 225, b_mm: 110, tw_mm: 6.5, tf_mm: 11.8, r1_mm: 12, massKgPerM: 31.2 },
  { designation: 'ISMB 250', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 250, b_mm: 125, tw_mm: 6.9, tf_mm: 12.5, r1_mm: 13, massKgPerM: 37.3 },
  { designation: 'ISMB 300', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 300, b_mm: 140, tw_mm: 7.5, tf_mm: 12.4, r1_mm: 14, massKgPerM: 44.2 },
  { designation: 'ISMB 350', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 350, b_mm: 140, tw_mm: 8.1, tf_mm: 14.2, r1_mm: 14, massKgPerM: 52.4 },
  { designation: 'ISMB 400', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 400, b_mm: 140, tw_mm: 8.9, tf_mm: 16.0, r1_mm: 14, massKgPerM: 61.6 },
  { designation: 'ISMB 450', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 450, b_mm: 150, tw_mm: 9.4, tf_mm: 17.4, r1_mm: 15, massKgPerM: 72.4 },
  { designation: 'ISMB 500', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 500, b_mm: 180, tw_mm: 10.2, tf_mm: 17.2, r1_mm: 17, massKgPerM: 86.9 },
  { designation: 'ISMB 550', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 550, b_mm: 190, tw_mm: 11.2, tf_mm: 19.3, r1_mm: 18, massKgPerM: 103.7 },
  { designation: 'ISMB 600', series: 'ISMB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 600, b_mm: 210, tw_mm: 12.0, tf_mm: 20.8, r1_mm: 20, massKgPerM: 122.6 },

  // --- IS 808 ISHB (Indian Standard Heavy Weight Columns / Beams) ---
  { designation: 'ISHB 150', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 150, b_mm: 150, tw_mm: 5.4, tf_mm: 9.0, r1_mm: 8, massKgPerM: 27.1 },
  { designation: 'ISHB 200', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 200, b_mm: 200, tw_mm: 6.1, tf_mm: 9.0, r1_mm: 9, massKgPerM: 37.3 },
  { designation: 'ISHB 250', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 250, b_mm: 250, tw_mm: 6.9, tf_mm: 9.7, r1_mm: 10, massKgPerM: 51.0 },
  { designation: 'ISHB 300', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 300, b_mm: 250, tw_mm: 7.6, tf_mm: 10.6, r1_mm: 11, massKgPerM: 58.8 },
  { designation: 'ISHB 350', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 350, b_mm: 250, tw_mm: 8.3, tf_mm: 11.6, r1_mm: 12, massKgPerM: 67.4 },
  { designation: 'ISHB 400', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 400, b_mm: 250, tw_mm: 9.1, tf_mm: 12.7, r1_mm: 14, massKgPerM: 77.4 },
  { designation: 'ISHB 450', series: 'ISHB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 450, b_mm: 250, tw_mm: 9.8, tf_mm: 13.7, r1_mm: 15, massKgPerM: 87.2 },

  // --- IS 808 ISLB / ISWB ---
  { designation: 'ISLB 150', series: 'ISLB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 150, b_mm: 80, tw_mm: 4.8, tf_mm: 6.8, r1_mm: 9.5, massKgPerM: 14.2 },
  { designation: 'ISLB 200', series: 'ISLB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 200, b_mm: 100, tw_mm: 5.4, tf_mm: 7.3, r1_mm: 11, massKgPerM: 19.8 },
  { designation: 'ISLB 250', series: 'ISLB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 250, b_mm: 125, tw_mm: 6.1, tf_mm: 8.2, r1_mm: 13, massKgPerM: 27.9 },
  { designation: 'ISLB 300', series: 'ISLB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 300, b_mm: 150, tw_mm: 6.7, tf_mm: 9.4, r1_mm: 15, massKgPerM: 37.7 },
  { designation: 'ISLB 350', series: 'ISLB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 350, b_mm: 165, tw_mm: 7.4, tf_mm: 11.4, r1_mm: 16, massKgPerM: 49.5 },
  { designation: 'ISLB 400', series: 'ISLB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 400, b_mm: 165, tw_mm: 8.0, tf_mm: 12.5, r1_mm: 16, massKgPerM: 56.9 },
  { designation: 'ISWB 250', series: 'ISWB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 250, b_mm: 200, tw_mm: 6.7, tf_mm: 9.0, r1_mm: 10, massKgPerM: 40.9 },
  { designation: 'ISWB 300', series: 'ISWB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 300, b_mm: 200, tw_mm: 7.4, tf_mm: 10.0, r1_mm: 11, massKgPerM: 48.1 },
  { designation: 'ISWB 350', series: 'ISWB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 350, b_mm: 200, tw_mm: 8.0, tf_mm: 11.4, r1_mm: 12, massKgPerM: 56.9 },
  { designation: 'ISWB 400', series: 'ISWB', catalogSource: 'IS 808', shape: 'I-Shape', h_mm: 400, b_mm: 200, tw_mm: 8.6, tf_mm: 13.0, r1_mm: 13, massKgPerM: 66.7 },

  // --- IS 808 ISMC Channels ---
  { designation: 'ISMC 100', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 100, b_mm: 50, tw_mm: 5.0, tf_mm: 7.7, r1_mm: 9, massKgPerM: 9.56 },
  { designation: 'ISMC 125', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 125, b_mm: 65, tw_mm: 5.3, tf_mm: 8.2, r1_mm: 9.5, massKgPerM: 13.1 },
  { designation: 'ISMC 150', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 150, b_mm: 75, tw_mm: 5.7, tf_mm: 9.0, r1_mm: 10, massKgPerM: 16.8 },
  { designation: 'ISMC 200', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 200, b_mm: 75, tw_mm: 6.2, tf_mm: 11.4, r1_mm: 11, massKgPerM: 22.3 },
  { designation: 'ISMC 250', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 250, b_mm: 80, tw_mm: 7.2, tf_mm: 14.1, r1_mm: 12, massKgPerM: 30.6 },
  { designation: 'ISMC 300', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 300, b_mm: 90, tw_mm: 7.8, tf_mm: 13.6, r1_mm: 13, massKgPerM: 36.3 },
  { designation: 'ISMC 350', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 350, b_mm: 100, tw_mm: 8.3, tf_mm: 13.5, r1_mm: 14, massKgPerM: 42.7 },
  { designation: 'ISMC 400', series: 'ISMC', catalogSource: 'IS 808', shape: 'Channel', h_mm: 400, b_mm: 100, tw_mm: 8.8, tf_mm: 15.3, r1_mm: 15, massKgPerM: 50.1 },

  // --- IS 808 ISA Equal Angles (Bracing / Trusses) ---
  { designation: 'ISA 50x50x6', series: 'ISA', catalogSource: 'IS 808', shape: 'Angle', h_mm: 50, b_mm: 50, t_mm: 6, massKgPerM: 4.5 },
  { designation: 'ISA 65x65x6', series: 'ISA', catalogSource: 'IS 808', shape: 'Angle', h_mm: 65, b_mm: 65, t_mm: 6, massKgPerM: 5.8 },
  { designation: 'ISA 75x75x8', series: 'ISA', catalogSource: 'IS 808', shape: 'Angle', h_mm: 75, b_mm: 75, t_mm: 8, massKgPerM: 8.9 },
  { designation: 'ISA 90x90x8', series: 'ISA', catalogSource: 'IS 808', shape: 'Angle', h_mm: 90, b_mm: 90, t_mm: 8, massKgPerM: 10.8 },
  { designation: 'ISA 100x100x10', series: 'ISA', catalogSource: 'IS 808', shape: 'Angle', h_mm: 100, b_mm: 100, t_mm: 10, massKgPerM: 14.9 },
  { designation: 'ISA 130x130x12', series: 'ISA', catalogSource: 'IS 808', shape: 'Angle', h_mm: 130, b_mm: 130, t_mm: 12, massKgPerM: 23.4 },

  // --- TATA STEEL SECTION STANDARD (Tata Structura IS 4923 SHS/RHS & IS 1161 CHS) ---
  { designation: 'TATA SHS 60x60x3.2', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 60, b_mm: 60, t_mm: 3.2, isColdFormed: true, massKgPerM: 5.56 },
  { designation: 'TATA SHS 80x80x4.0', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 80, b_mm: 80, t_mm: 4.0, isColdFormed: true, massKgPerM: 9.22 },
  { designation: 'TATA SHS 100x100x5.0', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 100, b_mm: 100, t_mm: 5.0, isColdFormed: true, massKgPerM: 14.41 },
  { designation: 'TATA SHS 132x132x5.4', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 132, b_mm: 132, t_mm: 5.4, isColdFormed: true, massKgPerM: 21.3 },
  { designation: 'TATA SHS 150x150x6.0', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 150, b_mm: 150, t_mm: 6.0, isColdFormed: true, massKgPerM: 26.8 },
  { designation: 'TATA SHS 180x180x6.0', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 180, b_mm: 180, t_mm: 6.0, isColdFormed: true, massKgPerM: 32.5 },
  { designation: 'TATA SHS 220x220x8.0', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 220, b_mm: 220, t_mm: 8.0, isColdFormed: true, massKgPerM: 52.6 },
  { designation: 'TATA SHS 250x250x8.0', series: 'Tata SHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 250, b_mm: 250, t_mm: 8.0, isColdFormed: true, massKgPerM: 60.1 },

  { designation: 'TATA RHS 120x60x4.0', series: 'Tata RHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 120, b_mm: 60, t_mm: 4.0, isColdFormed: true, massKgPerM: 10.5 },
  { designation: 'TATA RHS 160x80x5.0', series: 'Tata RHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 160, b_mm: 80, t_mm: 5.0, isColdFormed: true, massKgPerM: 17.5 },
  { designation: 'TATA RHS 200x100x6.0', series: 'Tata RHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 200, b_mm: 100, t_mm: 6.0, isColdFormed: true, massKgPerM: 26.8 },
  { designation: 'TATA RHS 240x120x6.0', series: 'Tata RHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 240, b_mm: 120, t_mm: 6.0, isColdFormed: true, massKgPerM: 32.5 },
  { designation: 'TATA RHS 300x150x8.0', series: 'Tata RHS', catalogSource: 'Tata Steel', shape: 'HollowRect', h_mm: 300, b_mm: 150, t_mm: 8.0, isColdFormed: true, massKgPerM: 52.6 },

  { designation: 'TATA CHS 76.1x3.6', series: 'Tata CHS', catalogSource: 'Tata Steel', shape: 'HollowCirc', h_mm: 76.1, b_mm: 76.1, t_mm: 3.6, isColdFormed: true, massKgPerM: 6.44 },
  { designation: 'TATA CHS 114.3x4.5', series: 'Tata CHS', catalogSource: 'Tata Steel', shape: 'HollowCirc', h_mm: 114.3, b_mm: 114.3, t_mm: 4.5, isColdFormed: true, massKgPerM: 12.2 },
  { designation: 'TATA CHS 165.1x5.4', series: 'Tata CHS', catalogSource: 'Tata Steel', shape: 'HollowCirc', h_mm: 165.1, b_mm: 165.1, t_mm: 5.4, isColdFormed: true, massKgPerM: 21.3 },
  { designation: 'TATA CHS 219.1x6.0', series: 'Tata CHS', catalogSource: 'Tata Steel', shape: 'HollowCirc', h_mm: 219.1, b_mm: 219.1, t_mm: 6.0, isColdFormed: true, massKgPerM: 31.5 },
  { designation: 'TATA CHS 273.0x8.0', series: 'Tata CHS', catalogSource: 'Tata Steel', shape: 'HollowCirc', h_mm: 273.0, b_mm: 273.0, t_mm: 8.0, isColdFormed: true, massKgPerM: 52.3 },

  // --- JINDAL STEEL SECTION STANDARD (JSPL NPB / WPB Parallel Flange per IS 12778) ---
  { designation: 'JSPL NPB 200x100', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 200, b_mm: 100, tw_mm: 5.6, tf_mm: 8.5, r1_mm: 12, massKgPerM: 22.4 },
  { designation: 'JSPL NPB 250x125', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 250, b_mm: 125, tw_mm: 6.0, tf_mm: 9.0, r1_mm: 13, massKgPerM: 30.1 },
  { designation: 'JSPL NPB 300x150', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 300, b_mm: 150, tw_mm: 7.1, tf_mm: 10.7, r1_mm: 15, massKgPerM: 42.2 },
  { designation: 'JSPL NPB 360x170', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 360, b_mm: 170, tw_mm: 8.0, tf_mm: 12.7, r1_mm: 18, massKgPerM: 57.1 },
  { designation: 'JSPL NPB 400x180', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 400, b_mm: 180, tw_mm: 8.6, tf_mm: 13.5, r1_mm: 21, massKgPerM: 66.3 },
  { designation: 'JSPL NPB 450x190', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 450, b_mm: 190, tw_mm: 9.4, tf_mm: 14.6, r1_mm: 21, massKgPerM: 77.6 },
  { designation: 'JSPL NPB 500x200', series: 'Jindal NPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 500, b_mm: 200, tw_mm: 10.2, tf_mm: 16.0, r1_mm: 21, massKgPerM: 90.7 },

  { designation: 'JSPL WPB 160x160', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 152, b_mm: 160, tw_mm: 6.0, tf_mm: 9.0, r1_mm: 15, massKgPerM: 30.4 },
  { designation: 'JSPL WPB 200x200', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 200, b_mm: 200, tw_mm: 6.0, tf_mm: 9.0, r1_mm: 18, massKgPerM: 37.3 },
  { designation: 'JSPL WPB 250x250', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 247, b_mm: 252, tw_mm: 11.0, tf_mm: 11.1, r1_mm: 24, massKgPerM: 67.2 },
  { designation: 'JSPL WPB 300x300 (HEA)', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 290, b_mm: 300, tw_mm: 8.5, tf_mm: 14.0, r1_mm: 27, massKgPerM: 88.3 },
  { designation: 'JSPL WPB 300x300 (HEB)', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 300, b_mm: 300, tw_mm: 11.0, tf_mm: 19.0, r1_mm: 27, massKgPerM: 117.0 },
  { designation: 'JSPL WPB 360x370', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 359, b_mm: 370, tw_mm: 12.5, tf_mm: 20.0, r1_mm: 27, massKgPerM: 146.0 },
  { designation: 'JSPL WPB 400x400', series: 'Jindal WPB', catalogSource: 'Jindal Steel', shape: 'I-Shape', h_mm: 400, b_mm: 400, tw_mm: 13.5, tf_mm: 24.0, r1_mm: 27, massKgPerM: 188.0 },

  // --- IS 800 Welded Built-Up Plate Girders / PEB Heavy Frames ---
  { designation: 'PG 700x250x12x20', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 700, b_mm: 250, tw_mm: 12.0, tf_mm: 20.0, isWelded: true, massKgPerM: 140.7 },
  { designation: 'PG 800x300x14x25', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 800, b_mm: 300, tw_mm: 14.0, tf_mm: 25.0, isWelded: true, massKgPerM: 200.2 },
  { designation: 'PG 900x350x16x28', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 900, b_mm: 350, tw_mm: 16.0, tf_mm: 28.0, isWelded: true, massKgPerM: 263.1 },
  { designation: 'PG 1000x400x16x32', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 1000, b_mm: 400, tw_mm: 16.0, tf_mm: 32.0, isWelded: true, massKgPerM: 317.4 },
  { designation: 'PG 1200x450x18x36', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 1200, b_mm: 450, tw_mm: 18.0, tf_mm: 36.0, isWelded: true, massKgPerM: 412.1 },
  { designation: 'PG 1400x500x22x40', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 1400, b_mm: 500, tw_mm: 22.0, tf_mm: 40.0, isWelded: true, massKgPerM: 542.0 },
  { designation: 'PG 1600x600x25x50', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'I-Shape', h_mm: 1600, b_mm: 600, tw_mm: 25.0, tf_mm: 50.0, isWelded: true, massKgPerM: 765.4 },
  // --- IS 800 Welded Built-Up Supertall Mega Box Columns ---
  { designation: 'BOX 800x800x32', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'HollowRect', h_mm: 800, b_mm: 800, t_mm: 32.0, isWelded: true, massKgPerM: 771.7 },
  { designation: 'BOX 1000x1000x40', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'HollowRect', h_mm: 1000, b_mm: 1000, t_mm: 40.0, isWelded: true, massKgPerM: 1205.8 },
  { designation: 'BOX 1200x1200x50', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'HollowRect', h_mm: 1200, b_mm: 1200, t_mm: 50.0, isWelded: true, massKgPerM: 1805.5 },
  { designation: 'BOX 1500x1500x60', series: 'Built-Up PG', catalogSource: 'IS 800 Welded', shape: 'HollowRect', h_mm: 1500, b_mm: 1500, t_mm: 60.0, isWelded: true, massKgPerM: 2713.0 },
];

export function catalogEntryToSection(entry: SteelCatalogEntry, materialId: string, id?: string): Section {
  const secId = id || `S_${entry.designation.replace(/[^a-zA-Z0-9]/g, '_')}`;
  return {
    id: secId,
    name: `${entry.designation} (${entry.catalogSource})`,
    materialId,
    shape: entry.shape,
    width: entry.b_mm / 1000,
    depth: entry.h_mm / 1000,
    webThickness: entry.tw_mm !== undefined ? entry.tw_mm / 1000 : undefined,
    flangeThickness: entry.tf_mm !== undefined ? entry.tf_mm / 1000 : undefined,
    wallThickness: entry.t_mm !== undefined ? entry.t_mm / 1000 : undefined,
    rootRadius: entry.r1_mm !== undefined ? entry.r1_mm / 1000 : undefined,
    isColdFormed: entry.isColdFormed,
    isWelded: entry.isWelded,
    catalogSource: entry.catalogSource,
  };
}

export function getPreferredCatalogForSteelCode(steelCode: SteelCode): SteelCatalogEntry[] {
  if (steelCode === 'IS 800 (India) - Tata Steel Section Standard') {
    const tata = STEEL_CATALOG.filter((c) => c.catalogSource === 'Tata Steel');
    const rest = STEEL_CATALOG.filter((c) => c.catalogSource !== 'Tata Steel');
    return [...tata, ...rest];
  }
  if (steelCode === 'IS 800 (India) - Jindal Steel Section Standard') {
    const jindal = STEEL_CATALOG.filter((c) => c.catalogSource === 'Jindal Steel');
    const rest = STEEL_CATALOG.filter((c) => c.catalogSource !== 'Jindal Steel');
    return [...jindal, ...rest];
  }
  return STEEL_CATALOG;
}

/**
 * Returns candidate catalog sections sorted lightest-to-heaviest for ETABS-style steel auto-selection.
 */
export function getOrderedCandidateCatalog(
  steelCode: SteelCode,
  currentShape: SectionShape,
  memberType: 'Beam' | 'Column' | 'Brace'
): SteelCatalogEntry[] {
  const ordered = getPreferredCatalogForSteelCode(steelCode);
  let pool = ordered.filter((c) => {
    if (currentShape === 'HollowRect' || currentShape === 'HollowCirc') {
      return c.shape === currentShape;
    }
    if (currentShape === 'Channel' || currentShape === 'Angle') {
      return c.shape === currentShape || c.shape === 'HollowRect';
    }
    if (memberType === 'Column' && steelCode.includes('Tata')) {
      return c.shape === 'HollowRect' || c.shape === 'HollowCirc' || c.shape === 'I-Shape';
    }
    if (memberType === 'Column' && steelCode.includes('Jindal')) {
      return (
        c.series === 'Jindal WPB' ||
        c.series === 'ISHB' ||
        c.series === 'Jindal NPB' ||
        c.series === 'ISMB' ||
        c.catalogSource === 'IS 800 Welded' ||
        c.shape === 'HollowRect' ||
        c.shape === 'HollowCirc'
      );
    }
    if (memberType === 'Brace') {
      return (
        c.shape === 'Angle' ||
        c.shape === 'HollowRect' ||
        c.shape === 'HollowCirc' ||
        c.shape === 'I-Shape' ||
        c.catalogSource === 'IS 800 Welded'
      );
    }
    return c.shape === 'I-Shape';
  });

  if (pool.length === 0) pool = ordered;
  // Prefer active brand first, then sort by massKgPerM ascending, keeping welded/other brands available as fallback
  const preferredBrand = steelCode.includes('Tata')
    ? 'Tata Steel'
    : steelCode.includes('Jindal')
      ? 'Jindal Steel'
      : 'IS 808';

  const brandPool = pool.filter((c) => c.catalogSource === preferredBrand).sort((a, b) => a.massKgPerM - b.massKgPerM);
  const fallbackPool = pool.filter((c) => c.catalogSource !== preferredBrand).sort((a, b) => a.massKgPerM - b.massKgPerM);
  return brandPool.length >= 4 ? [...brandPool, ...fallbackPool] : [...pool].sort((a, b) => a.massKgPerM - b.massKgPerM);
}
