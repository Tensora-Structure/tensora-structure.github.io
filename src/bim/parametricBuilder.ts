import type { Frame, GridSettings, Joint, Material, Section, Slab } from '../types';
import { STEEL_CATALOG, catalogEntryToSection } from '../lib/steelSections';
import type { BimArchElement, BimLodLevel } from './types';

export type ParametricPresetId = 'office_g3' | 'portal_warehouse' | 'villa_g1' | 'tower_pile_g5';

export interface ParametricGenerationResult {
  name: string;
  description: string;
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

function findSectionId(sections: Section[], matcher: (s: Section) => boolean, fallback: string): string {
  return sections.find(matcher)?.id || fallback;
}

/**
 * Parametric building generator (pure TypeScript equivalent of procedural BIM scripting):
 * Produces BOTH architectural BIM elements (walls, curtain walls, doors, windows, roofs,
 * stairs, spaces, piles) AND a valid, connected 3D structural frame ready to push directly
 * into Tensora's DSM analysis solver.
 */
export function generateParametricBuilding(
  preset: ParametricPresetId,
  existingMaterials: Material[],
  existingSections: Section[],
  opts: ParametricOptions = {}
): ParametricGenerationResult {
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

  const colRcId = findSectionId(
    existingSections,
    (s) => s.materialId === concMatId && s.shape === 'Rectangular' && s.depth >= 0.3 && s.width >= 0.3,
    ensureSection('RC Col 350x350 (BIM)', () => ({
      id: 'S_BIM_COL350',
      name: 'RC Col 350x350 (BIM)',
      materialId: concMatId,
      shape: 'Rectangular',
      width: 0.35,
      depth: 0.35,
    }))
  );

  const beamRcId = findSectionId(
    existingSections,
    (s) => s.materialId === concMatId && s.shape === 'Rectangular' && s.depth >= 0.4 && s.width <= 0.3,
    ensureSection('RC Beam 230x450 (BIM)', () => ({
      id: 'S_BIM_BM230',
      name: 'RC Beam 230x450 (BIM)',
      materialId: concMatId,
      shape: 'Rectangular',
      width: 0.23,
      depth: 0.45,
    }))
  );

  const slabId = findSectionId(
    existingSections,
    (s) => s.shape === 'Slab',
    ensureSection('RC Slab 150mm (BIM)', () => ({
      id: 'S_BIM_SLAB150',
      name: 'RC Slab 150mm (BIM)',
      materialId: concMatId,
      shape: 'Slab',
      width: 1.0,
      depth: 0.15,
    }))
  );

  const steelIsmb = STEEL_CATALOG.find((e) => e.designation === 'ISMB 350') || STEEL_CATALOG.find((e) => e.shape === 'I-Shape');
  const steelColId = steelIsmb
    ? ensureSection(`${steelIsmb.designation} (${steelIsmb.catalogSource})`, () =>
        catalogEntryToSection(steelIsmb, steelMatId, 'S_BIM_SCOL')
      )
    : colRcId;
  const steelBrace = STEEL_CATALOG.find((e) => e.shape === 'HollowRect') || STEEL_CATALOG.find((e) => e.shape === 'Angle');
  const braceId = steelBrace
    ? ensureSection(`${steelBrace.designation} (${steelBrace.catalogSource})`, () =>
        catalogEntryToSection(steelBrace, steelMatId, 'S_BIM_BRC')
      )
    : steelColId;

  const isSteelPreset = preset === 'portal_warehouse';
  const baysX = opts.baysX ?? (preset === 'villa_g1' ? 2 : preset === 'portal_warehouse' ? 4 : 3);
  const baysZ = opts.baysZ ?? (preset === 'villa_g1' ? 2 : 2);
  const bayW = opts.bayWidthX ?? (preset === 'portal_warehouse' ? 6.0 : 5.0);
  const bayD = opts.bayDepthZ ?? (preset === 'portal_warehouse' ? 6.0 : 4.5);
  const stories = opts.stories ?? (preset === 'portal_warehouse' ? 1 : preset === 'villa_g1' ? 2 : preset === 'tower_pile_g5' ? 5 : 3);
  const storyH = opts.storyHeight ?? (preset === 'portal_warehouse' ? 6.0 : 3.2);
  const roofType = opts.roofType ?? (preset === 'portal_warehouse' ? 'gable' : preset === 'villa_g1' ? 'shed' : 'flat');
  const includePiles = opts.includePiles ?? preset === 'tower_pile_g5';
  const targetLod: BimLodLevel = opts.targetLod ?? 350;

  const joints: Joint[] = [];
  const frames: Frame[] = [];
  const slabs: Slab[] = [];
  const archElements: BimArchElement[] = [];

  const totalX = baysX * bayW;
  const totalZ = baysZ * bayD;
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
  const activeColSec = isSteelPreset ? steelColId : colRcId;
  const activeBmSec = isSteelPreset ? steelColId : beamRcId;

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

    // Perimeter cross-bracing on industrial steel warehouse
    if (isSteelPreset && baysX >= 2) {
      frames.push({
        id: `Brace_BR1`,
        nodeI: jid(0, 0, 0),
        nodeJ: jid(1, 1, 0),
        type: 'Brace',
        sectionId: braceId,
        loads: [],
        releases: { m3I: true, m3J: true, m2I: true, m2J: true },
      });
      frames.push({
        id: `Brace_BR2`,
        nodeI: jid(0, 0, baysZ),
        nodeJ: jid(1, 1, baysZ),
        type: 'Brace',
        sectionId: braceId,
        loads: [],
        releases: { m3I: true, m3J: true, m2I: true, m2J: true },
      });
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
          loads: isSteelPreset
            ? [{ id: `LP_B${bmIdx}_D`, type: 'UDL', direction: 'GlobalY', value: 4.5, loadCaseId: 'LC1' }]
            : [{ id: `LP_B${bmIdx}_D`, type: 'UDL', direction: 'GlobalY', value: 9.0, loadCaseId: 'LC1' }],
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
          loads: [],
        });
      }
    }

    if (!isSteelPreset) {
      for (let ix = 0; ix < baysX; ix++) {
        for (let iz = 0; iz < baysZ; iz++) {
          slabs.push({
            id: `Slab_S${slIdx++}`,
            nodeIds: [jid(ix, iy, iz), jid(ix + 1, iy, iz), jid(ix + 1, iy, iz + 1), jid(ix, iy, iz + 1)],
            sectionId: slabId,
            loads: [
              { id: `LP_SL${slIdx}_D`, type: 'UDL', value: 1.5, loadCaseId: 'LC1' },
              { id: `LP_SL${slIdx}_L`, type: 'UDL', value: preset === 'villa_g1' ? 2.0 : 3.0, loadCaseId: 'LC2' },
            ],
          });
        }
      }
    }
  }

  // Architectural shell per story
  const stamp = preset.toUpperCase().slice(0, 4);
  for (let iy = 0; iy < stories; iy++) {
    const elev = Number((iy * storyH).toFixed(3));
    const wallH = Math.max(2.4, storyH - (isSteelPreset ? 0.25 : 0.18));
    const southId = `P_${stamp}_WS_${iy}`;
    const northId = `P_${stamp}_WN_${iy}`;
    const eastId = `P_${stamp}_WE_${iy}`;
    const westId = `P_${stamp}_WW_${iy}`;

    archElements.push(
      {
        id: southId,
        kind: preset === 'office_g3' || preset === 'tower_pile_g5' ? 'curtainWall' : 'wall',
        name: `South Facade L${iy}`,
        storeyElevation: elev,
        start: { x: 0, z: totalZ },
        end: { x: totalX, z: totalZ },
        height: wallH,
        thickness: preset === 'office_g3' || preset === 'tower_pile_g5' ? 0.12 : 0.23,
        assemblyId: 'ASM_WALL_AAC230',
        fireRating: preset === 'office_g3' || preset === 'tower_pile_g5' ? 'EI 30' : 'REI 180',
        loadBearing: false,
      },
      {
        id: northId,
        kind: 'wall',
        name: `North Wall L${iy}`,
        storeyElevation: elev,
        start: { x: 0, z: 0 },
        end: { x: totalX, z: 0 },
        height: wallH,
        thickness: 0.23,
        assemblyId: 'ASM_WALL_AAC230',
        fireRating: 'REI 180',
        loadBearing: false,
      },
      {
        id: eastId,
        kind: preset === 'villa_g1' ? 'wall' : 'curtainWall',
        name: `East Facade L${iy}`,
        storeyElevation: elev,
        start: { x: totalX, z: 0 },
        end: { x: totalX, z: totalZ },
        height: wallH,
        thickness: preset === 'villa_g1' ? 0.23 : 0.12,
        assemblyId: preset === 'villa_g1' ? 'ASM_WALL_CAVITY' : undefined,
        fireRating: preset === 'villa_g1' ? 'REI 180' : 'EI 30',
        loadBearing: false,
      },
      {
        id: westId,
        kind: 'wall',
        name: `West Wall L${iy}`,
        storeyElevation: elev,
        start: { x: 0, z: 0 },
        end: { x: 0, z: totalZ },
        height: wallH,
        thickness: 0.23,
        assemblyId: 'ASM_WALL_AAC230',
        fireRating: 'REI 180',
        loadBearing: false,
      }
    );

    if (iy === 0 && targetLod >= 300) {
      archElements.push({
        id: `P_${stamp}_DOOR_MAIN`,
        kind: 'door',
        name: isSteelPreset ? 'Loading Bay Shutter Door' : 'Main Entrance Door',
        storeyElevation: 0,
        hostWallId: southId,
        offsetAlongWall: totalX * 0.5,
        width: isSteelPreset ? 3.4 : 1.8,
        openingHeight: isSteelPreset ? 3.8 : 2.2,
        fireRating: 'FD 60',
      });
    }

    // Ribbon windows along north wall (LOD 300+)
    if (targetLod >= 300) {
      const winCount = Math.max(1, baysX);
      for (let w = 0; w < winCount; w++) {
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
      name: isSteelPreset ? 'Warehouse Bay' : preset === 'villa_g1' ? `Living Zone L${iy}` : `Office Floor L${iy}`,
      storeyElevation: elev,
      spaceMin: { x: 0.25, z: 0.25 },
      spaceMax: { x: totalX - 0.25, z: totalZ - 0.25 },
      spaceHeight: Math.max(2.4, wallH - 0.1),
      occupancy: isSteelPreset ? 'Industrial Storage' : preset === 'villa_g1' ? 'Residential' : 'Office',
    });

    // Stair core flight between levels (LOD 300+)
    if (targetLod >= 300 && stories > 1 && iy < stories) {
      archElements.push({
        id: `P_${stamp}_STAIR_${iy}`,
        kind: 'stair',
        name: `Core Stair L${iy}→L${iy + 1}`,
        storeyElevation: elev,
        stairOrigin: { x: Math.max(0.6, totalX - bayW * 0.8), z: 0.6 },
        stairWidth: 1.2,
        stairRise: storyH,
        stairRun: Math.max(2.8, bayD * 0.65),
        stairShape: iy % 2 === 0 ? 'straight' : 'u-shape',
        stairAngleDeg: 0,
      });
    }

    // Horizontal per-floor MEP mains & diffusers (LOD 350+)
    if (targetLod >= 350) {
      const midZ = totalZ * 0.5;
      const runY = Number((elev + Math.max(2.35, storyH - 0.6)).toFixed(3));
      const xMin = 0.6;
      const xMax = Math.max(1.6, totalX - 0.6);
      archElements.push(
        {
          id: `P_${stamp}_DUCT_${iy}`,
          kind: 'duct',
          name: `HVAC Supply Main L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMin, y: runY, z: midZ },
          mepEnd: { x: xMax, y: runY, z: midZ },
          mepSystem: 'HVAC Supply',
          mepWidth: 0.5,
          mepHeight: 0.28,
        },
        {
          id: `P_${stamp}_PIPE_${iy}`,
          kind: 'pipe',
          name: `Fire Sprinkler Main L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMin, y: Number((runY - 0.22).toFixed(3)), z: Math.min(totalZ - 0.5, midZ + 0.85) },
          mepEnd: { x: xMax, y: Number((runY - 0.22).toFixed(3)), z: Math.min(totalZ - 0.5, midZ + 0.85) },
          mepSystem: 'Fire Sprinkler',
          mepDiameter: 0.12,
        },
        {
          id: `P_${stamp}_TRAY_${iy}`,
          kind: 'cableTray',
          name: `Electrical Cable Tray L${iy}`,
          storeyElevation: elev,
          mepStart: { x: xMin, y: Number((runY + 0.05).toFixed(3)), z: Math.max(0.5, midZ - 0.85) },
          mepEnd: { x: xMax, y: Number((runY + 0.05).toFixed(3)), z: Math.max(0.5, midZ - 0.85) },
          mepSystem: 'Electrical Tray',
          mepWidth: 0.35,
          mepHeight: 0.08,
        }
      );
      for (let b = 0; b < baysX; b++) {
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

  // Vertical core MEP risers linking every storey (LOD 350+)
  if (targetLod >= 350) {
    const shaftX = Number(Math.max(0.8, totalX - 0.9).toFixed(3));
    const shaftZ = Number(Math.max(0.8, totalZ * 0.5).toFixed(3));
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
        mepStart: { x: shaftX, y: 0.1, z: Math.max(0.4, shaftZ - 0.85) },
        mepEnd: { x: shaftX, y: topY, z: Math.max(0.4, shaftZ - 0.85) },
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
    thickness: 0.18,
    assemblyId: isSteelPreset ? 'ASM_ROOF_INSUL' : 'ASM_ROOF_RCC',
    fireRating: 'REI 90',
  });

  // Structural Piles beneath columns if enabled
  if (includePiles) {
    let pileIdx = 1;
    for (let ix = 0; ix <= baysX; ix++) {
      for (let iz = 0; iz <= baysZ; iz++) {
        archElements.push({
          id: `P_${stamp}_PILE_${pileIdx++}`,
          kind: 'pile',
          name: `Pile P${pileIdx - 1} (Ø500×12m)`,
          storeyElevation: 0,
          pileCenter: { x: Number((ix * bayW).toFixed(3)), z: Number((iz * bayD).toFixed(3)) },
          pileDiameter: 0.5,
          pileLength: 8.0,
        });
      }
    }
  }

  const labelMap: Record<ParametricPresetId, { name: string; description: string }> = {
    office_g3: { name: `G+${stories - 1} Multi-Bay Office`, description: 'RCC moment frame, slabs, glazed curtain walls, ribbon windows, core stairs & flat insulated roof.' },
    portal_warehouse: { name: 'Industrial Steel Portal Warehouse', description: 'ISMB steel frame, pinned diagonal braces, gable insulated roof, loading shutter & enclosure.' },
    villa_g1: { name: 'Modern G+1 Residential Villa', description: 'RCC frame, cavity masonry walls, living zone spaces, core stair & monopitch roof.' },
    tower_pile_g5: { name: `G+${stories - 1} Core Tower + Piles`, description: 'Mid-rise concrete tower with deep bored pile foundation, curtain walls & full vertical core.' },
  };

  return {
    name: `${labelMap[preset].name} (LOD ${targetLod})`,
    description: labelMap[preset].description,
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
        rigidDiaphragm: true,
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
        stairOrigin: { x: Number(org.x ?? 1), z: Number(org.z ?? 1) },
        stairWidth: Math.max(0.8, Number(c.width ?? 1.2)),
        stairRise: Math.max(1.0, Number(c.rise ?? 3.2)),
        stairRun: Math.max(2.0, Number(c.run ?? 4.0)),
        stairShape: c.shape === 'l-shape' || c.shape === 'u-shape' ? c.shape : 'straight',
        stairAngleDeg: Number(c.angleDeg ?? 0),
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
