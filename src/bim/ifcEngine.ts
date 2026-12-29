import type { Frame, Joint, LoadCase, LoadCombination, Material, Section, Slab, AnalysisResults } from '../types';
import { CATEGORY_COLORS, generateIfcGlobalId, polygonAreaXZ } from './modelBuilder';
import type {
  BimArchElement,
  BimCategory,
  BimElement,
  BimImportedResult,
  BimIssue,
  BimModel,
  BimSectionProfile,
  BimValidationRule,
  Vec3,
} from './types';

function escStep(value: string): string {
  return value.replace(/'/g, "''").replace(/[\r\n]+/g, ' ');
}

function fmt(n: number, dec = 4): string {
  if (!Number.isFinite(n)) return '0.';
  const s = n.toFixed(dec).replace(/0+$/, '');
  return s.endsWith('.') ? s : s;
}

/**
 * Converts Tensora Y-up (x, y, z) meters to standard IFC Z-up right-handed (X, Z, Y):
 * X_ifc = x, Y_ifc = -z, Z_ifc = y (preserves right-handedness: X × Y = Z).
 */
function toIfcZUp(v: Vec3): [number, number, number] {
  return [v.x, -v.z, v.y];
}

function fromIfcZUp(x: number, y: number, z: number): Vec3 {
  return { x, y: z, z: -y };
}

function cross3(a: [number, number, number], b: [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function norm3(a: [number, number, number]): [number, number, number] {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

/**
 * Clean-room IFC4 (ADD2_TC1) STEP file generator from Tensora's unified BimModel.
 * Exports full spatial hierarchy, extruded profiles, hosted wall openings,
 * materials, Pset_* property sets, and Qto_* base quantities.
 */
export function exportToIFC4(model: BimModel): string {
  const lines: string[] = [];
  let id = 1;
  const add = (stmt: string) => {
    const cur = id++;
    lines.push(`#${cur}=${stmt};`);
    return cur;
  };
  const pt3 = (v: [number, number, number]) =>
    add(`IFCCARTESIANPOINT((${fmt(v[0])},${fmt(v[1])},${fmt(v[2])}))`);
  const dir3 = (v: [number, number, number]) =>
    add(`IFCDIRECTION((${fmt(v[0], 6)},${fmt(v[1], 6)},${fmt(v[2], 6)}))`);
  const pt2 = (x: number, y: number) => add(`IFCCARTESIANPOINT((${fmt(x)},${fmt(y)}))`);

  const nowIso = new Date().toISOString().split('.')[0];
  const origin = pt3([0, 0, 0]);
  const dirX = dir3([1, 0, 0]);
  const dirZ = dir3([0, 0, 1]);
  const worldPlacement = add(`IFCAXIS2PLACEMENT3D(#${origin},#${dirZ},#${dirX})`);
  const wcs = add(`IFCGEOMETRICREPRESENTATIONCONTEXT($,'Model',3,1.E-05,#${worldPlacement},$)`);
  const bodyCtx = add(`IFCGEOMETRICREPRESENTATIONSUBCONTEXT('Body','Model',*,*,*,*,#${wcs},$,.MODEL_VIEW.,$)`);

  const person = add(`IFCPERSON($,'${escStep(model.metadata.author)}',$,$,$,$,$,$)`);
  const org = add(`IFCORGANIZATION($,'Tensora Structure',$,$,$)`);
  const pAndO = add(`IFCPERSONANDORGANIZATION(#${person},#${org},$)`);
  const app = add(`IFCAPPLICATION(#${org},'1.0','Tensora Structure BIM','TENSORA')`);
  const ownerHist = add(`IFCOWNERHISTORY(#${pAndO},#${app},$,.ADDED.,$,$,$,${Math.floor(Date.now() / 1000)})`);

  const lenUnit = add(`IFCSIUNIT(*,.LENGTHUNIT.,$,.METRE.)`);
  const areaUnit = add(`IFCSIUNIT(*,.AREAUNIT.,$,.SQUARE_METRE.)`);
  const volUnit = add(`IFCSIUNIT(*,.VOLUMEUNIT.,$,.CUBIC_METRE.)`);
  const massUnit = add(`IFCSIUNIT(*,.MASSUNIT.,.KILO.,.GRAM.)`);
  const unitAssign = add(`IFCUNITASSIGNMENT((#${lenUnit},#${areaUnit},#${volUnit},#${massUnit}))`);

  const project = add(
    `IFCPROJECT('${model.metadata.projectGlobalId}',#${ownerHist},'${escStep(model.metadata.projectName)}',$,$,$,$,(#${wcs}),#${unitAssign})`
  );
  const sitePl = add(`IFCLOCALPLACEMENT($,#${worldPlacement})`);
  const site = add(
    `IFCSITE('${model.metadata.siteGlobalId}',#${ownerHist},'${escStep(model.metadata.siteName)}',$,$,#${sitePl},$,$,.ELEMENT.,$,$,$,$,$)`
  );
  const bldgPl = add(`IFCLOCALPLACEMENT(#${sitePl},#${worldPlacement})`);
  const building = add(
    `IFCBUILDING('${model.metadata.buildingGlobalId}',#${ownerHist},'${escStep(model.metadata.buildingName)}',$,$,#${bldgPl},$,$,.ELEMENT.,$,$,$)`
  );
  add(`IFCRELAGGREGATES('${generateIfcGlobalId('REL_PROJ_SITE')}',#${ownerHist},$,$,#${project},(#${site}))`);
  add(`IFCRELAGGREGATES('${generateIfcGlobalId('REL_SITE_BLDG')}',#${ownerHist},$,$,#${site},(#${building}))`);

  const storeyIfcIds = new Map<string, number>();
  const storeyPlacementIds = new Map<string, number>();
  const storeyElementIfcIds = new Map<string, number[]>();

  const storeyEntityIds: number[] = [];
  for (const st of model.storeys) {
    const stOrigin = pt3([0, 0, st.elevation]);
    const stAxis = add(`IFCAXIS2PLACEMENT3D(#${stOrigin},#${dirZ},#${dirX})`);
    const stPl = add(`IFCLOCALPLACEMENT(#${bldgPl},#${stAxis})`);
    const stIfc = add(
      `IFCBUILDINGSTOREY('${st.globalId}',#${ownerHist},'${escStep(st.name)}',$,$,#${stPl},$,$,.ELEMENT.,${fmt(st.elevation)})`
    );
    storeyIfcIds.set(st.id, stIfc);
    storeyPlacementIds.set(st.id, stPl);
    storeyElementIfcIds.set(st.id, []);
    storeyEntityIds.push(stIfc);
  }
  if (storeyEntityIds.length > 0) {
    add(
      `IFCRELAGGREGATES('${generateIfcGlobalId('REL_BLDG_STOREYS')}',#${ownerHist},$,$,#${building},(${storeyEntityIds.map((i) => `#${i}`).join(',')}))`
    );
  }

  const matIfcIds = new Map<string, number>();
  const matRelElems = new Map<string, number[]>();
  const getMatId = (name: string) => {
    let mid = matIfcIds.get(name);
    if (!mid) {
      mid = add(`IFCMATERIAL('${escStep(name)}',$,$)`);
      matIfcIds.set(name, mid);
      matRelElems.set(name, []);
    }
    return mid;
  };

  const makeProfile2D = (prof?: BimSectionProfile): number => {
    const w = Math.max(0.02, prof?.width ?? 0.3);
    const d = Math.max(0.02, prof?.depth ?? 0.3);
    const p2Origin = pt2(0, 0);
    const p2Dir = add(`IFCDIRECTION((1.,0.))`);
    const axis2 = add(`IFCAXIS2PLACEMENT2D(#${p2Origin},#${p2Dir})`);
    const shape = prof?.shape ?? 'Rectangular';
    if (shape === 'Circular') {
      return add(`IFCCIRCLEPROFILEDEF(.AREA.,$,#${axis2},${fmt(d * 0.5)})`);
    }
    if (shape === 'HollowCirc') {
      const t = Math.max(0.002, Math.min(d * 0.45, prof?.wallThickness ?? d * 0.08));
      return add(`IFCCIRCLEHOLLOWPROFILEDEF(.AREA.,$,#${axis2},${fmt(d * 0.5)},${fmt(t)})`);
    }
    if (shape === 'HollowRect') {
      const t = Math.max(0.002, Math.min(Math.min(w, d) * 0.45, prof?.wallThickness ?? 0.008));
      return add(`IFCRECTANGLEHOLLOWPROFILEDEF(.AREA.,$,#${axis2},${fmt(w)},${fmt(d)},${fmt(t)},$,$)`);
    }
    if (shape === 'I-Shape') {
      const tw = Math.max(0.003, prof?.webThickness ?? w * 0.08);
      const tf = Math.max(0.004, prof?.flangeThickness ?? d * 0.08);
      const r1 = prof?.rootRadius ?? 0;
      return add(
        `IFCISHAPEPROFILEDEF(.AREA.,$,#${axis2},${fmt(w)},${fmt(d)},${fmt(tw)},${fmt(tf)},${r1 > 0 ? fmt(r1) : '$'},$,$)`
      );
    }
    if (shape === 'Channel') {
      const tw = Math.max(0.003, prof?.webThickness ?? w * 0.08);
      const tf = Math.max(0.004, prof?.flangeThickness ?? d * 0.08);
      // IFC4 IfcUShapeProfileDef (10 attrs): Depth, FlangeWidth, WebThickness, FlangeThickness, FilletRadius, EdgeRadius, FlangeSlope
      return add(`IFCUSHAPEPROFILEDEF(.AREA.,$,#${axis2},${fmt(d)},${fmt(w)},${fmt(tw)},${fmt(tf)},$,$,$)`);
    }
    if (shape === 'Angle') {
      const t = Math.max(0.003, prof?.wallThickness ?? Math.min(w, d) * 0.1);
      // IFC4 IfcLShapeProfileDef (9 attrs): Depth, Width, Thickness, FilletRadius, EdgeRadius, LegSlope
      return add(`IFCLSHAPEPROFILEDEF(.AREA.,$,#${axis2},${fmt(d)},${fmt(w)},${fmt(t)},$,$,$)`);
    }
    return add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${axis2},${fmt(w)},${fmt(d)})`);
  };

  const attachPsets = (elemIfc: number, el: BimElement) => {
    for (const pset of el.propertySets) {
      const propIds: number[] = [];
      for (const [k, v] of Object.entries(pset.properties)) {
        const valExpr =
          typeof v === 'boolean'
            ? `IFCBOOLEAN(.${v ? 'T' : 'F'}.)`
            : typeof v === 'number' && Number.isFinite(v)
              ? `IFCREAL(${fmt(v, 4)})`
              : `IFCLABEL('${escStep(String(v))}')`;
        propIds.push(add(`IFCPROPERTYSINGLEVALUE('${escStep(k)}',$,${valExpr},$)`));
      }
      if (propIds.length === 0) continue;
      const psetIfc = add(
        `IFCPROPERTYSET('${generateIfcGlobalId(`PS:${el.globalId}:${pset.name}`)}',#${ownerHist},'${escStep(pset.name)}',$,(${propIds.map((i) => `#${i}`).join(',')}))`
      );
      add(
        `IFCRELDEFINESBYPROPERTIES('${generateIfcGlobalId(`RELPS:${el.globalId}:${pset.name}`)}',#${ownerHist},$,$,(#${elemIfc}),#${psetIfc})`
      );
    }
  };

  const elementIfcByBimId = new Map<string, number>();
  const storeySpaceIfcIds = new Map<string, number[]>();
  const pendingOpenings: Array<{ el: BimElement; elemIfc: number; placementAxisId: number; solidId: number }> = [];

  for (const el of model.elements) {
    const storeyElev = model.storeys.find((s) => s.id === el.storeyId)?.elevation ?? 0;
    const parentPl = storeyPlacementIds.get(el.storeyId) ?? bldgPl;
    let placementId = 0;
    let shapeRepId = 0;
    let openingAxisId = 0;
    let openingSolidId = 0;

    if (el.geomType === 'extrudedMember' && el.start && el.end) {
      const sIfc = toIfcZUp(el.start);
      const eIfc = toIfcZUp(el.end);
      const dx = eIfc[0] - sIfc[0];
      const dy = eIfc[1] - sIfc[1];
      const dz = eIfc[2] - sIfc[2];
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-4) continue;
      const ez = norm3([dx, dy, dz]);
      const refUp: [number, number, number] = Math.abs(ez[2]) < 0.92 ? [0, 0, 1] : [1, 0, 0];
      const ex0 = norm3(cross3(refUp, ez));
      const ey0 = norm3(cross3(ez, ex0));
      const rollRad = ((el.rollAngleDeg || 0) * Math.PI) / 180;
      const cR = Math.cos(rollRad);
      const sR = Math.sin(rollRad);
      const ex = norm3([
        ex0[0] * cR + ey0[0] * sR,
        ex0[1] * cR + ey0[1] * sR,
        ex0[2] * cR + ey0[2] * sR,
      ]);
      const pLoc = pt3([sIfc[0], sIfc[1], sIfc[2] - storeyElev]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dir3(ez)},#${dir3(ex)})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const prof2 = makeProfile2D(el.profile);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof2},#${worldPlacement},#${dirZ},${fmt(len)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else if (el.geomType === 'pile' && el.pileCenter) {
      const len = Math.max(0.5, el.pileLength ?? 8.0);
      const rad = Math.max(0.1, (el.pileDiameter ?? 0.5) * 0.5);
      const pLoc = pt3([el.pileCenter.x, -el.pileCenter.z, el.bbox.min.y - storeyElev]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dirZ},#${dirX})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const prof = add(`IFCCIRCLEPROFILEDEF(.AREA.,$,#${add(`IFCAXIS2PLACEMENT2D(#${pt2(0, 0)},#${add(`IFCDIRECTION((1.,0.))`)})`)},${fmt(rad)})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(len)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else if (el.geomType === 'mepSegment' && el.start && el.end) {
      const sIfc = toIfcZUp(el.start);
      const eIfc = toIfcZUp(el.end);
      const dx = eIfc[0] - sIfc[0];
      const dy = eIfc[1] - sIfc[1];
      const dz = eIfc[2] - sIfc[2];
      const len = Math.hypot(dx, dy, dz);
      if (len < 1e-4) continue;
      const ez = norm3([dx, dy, dz]);
      const refUp: [number, number, number] = Math.abs(ez[2]) < 0.92 ? [0, 0, 1] : [1, 0, 0];
      const ex = norm3(cross3(refUp, ez));
      const pLoc = pt3([sIfc[0], sIfc[1], sIfc[2] - storeyElev]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dir3(ez)},#${dir3(ex)})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const profAx = add(`IFCAXIS2PLACEMENT2D(#${pt2(0, 0)},#${add(`IFCDIRECTION((1.,0.))`)})`);
      const prof =
        el.category === 'IfcPipeSegment'
          ? add(`IFCCIRCLEPROFILEDEF(.AREA.,$,#${profAx},${fmt(Math.max(0.02, (el.mepDiameter ?? 0.1) * 0.5))})`)
          : add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${profAx},${fmt(Math.max(0.05, el.mepWidth ?? 0.3))},${fmt(Math.max(0.05, el.mepHeight ?? 0.2))})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(len)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else if (el.geomType === 'roof' && el.boxCenter && el.boxSize && (el.roofStyle === 'gable' || el.roofStyle === 'shed')) {
      const sx = Math.max(0.2, el.boxSize.x);
      const sz = Math.max(0.2, el.boxSize.z);
      const pitchH = Math.max(0.15, el.roofPitchHeight ?? el.boxSize.y);
      const baseZ = el.bbox.min.y - storeyElev;
      const pLoc = pt3([el.boxCenter.x - sx * 0.5, -el.boxCenter.z, baseZ]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dirX},#${add(`IFCDIRECTION((0.,1.,0.))`)})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const pts2d =
        el.roofStyle === 'gable'
          ? [pt2(-sz * 0.5, 0), pt2(sz * 0.5, 0), pt2(0, pitchH), pt2(-sz * 0.5, 0)]
          : [pt2(-sz * 0.5, 0), pt2(sz * 0.5, 0), pt2(sz * 0.5, pitchH), pt2(-sz * 0.5, 0)];
      const poly = add(`IFCPOLYLINE((${pts2d.map((i) => `#${i}`).join(',')}))`);
      const prof = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#${poly})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(sx)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else if (el.geomType === 'slabPolygon' && el.polygonXZ && el.polygonXZ.length >= 3) {
      const thickness = Math.max(0.05, el.thickness ?? 0.15);
      const baseZ = el.bbox.min.y - storeyElev;
      const pLoc = pt3([0, 0, baseZ]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dirZ},#${dirX})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const loopPts = [...el.polygonXZ, el.polygonXZ[0]].map((p) => pt2(p.x, -p.z));
      const poly = add(`IFCPOLYLINE((${loopPts.map((i) => `#${i}`).join(',')}))`);
      const prof = add(`IFCARBITRARYCLOSEDPROFILEDEF(.AREA.,$,#${poly})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(thickness)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else if (el.geomType === 'wall' && el.wallStart && el.wallEnd) {
      const ws = toIfcZUp(el.wallStart);
      const we = toIfcZUp(el.wallEnd);
      const len = Math.hypot(we[0] - ws[0], we[1] - ws[1]);
      if (len < 0.05) continue;
      const ux = (we[0] - ws[0]) / len;
      const uy = (we[1] - ws[1]) / len;
      const h = el.wallHeight ?? 3.2;
      const t = el.wallThickness ?? 0.23;
      const pLoc = pt3([ws[0], ws[1], ws[2] - storeyElev]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dirZ},#${dir3([ux, uy, 0])})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const rectOrg = pt2(len * 0.5, 0);
      const rectAx = add(`IFCAXIS2PLACEMENT2D(#${rectOrg},#${add(`IFCDIRECTION((1.,0.))`)})`);
      const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${rectAx},${fmt(len)},${fmt(t)})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(h)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else if (el.geomType === 'openingHosted' && el.wallStart && el.wallEnd) {
      const ws = toIfcZUp(el.wallStart);
      const we = toIfcZUp(el.wallEnd);
      const wLen = Math.hypot(we[0] - ws[0], we[1] - ws[1]) || 1;
      const ux = (we[0] - ws[0]) / wLen;
      const uy = (we[1] - ws[1]) / wLen;
      const u = el.openingUCenter ?? wLen * 0.5;
      const v0 = el.openingVBottom ?? 0;
      const wOp = el.openingWidth ?? 1.0;
      const hOp = el.openingHeight ?? 2.0;
      const t = (el.wallThickness ?? 0.23) + 0.02;
      const pLoc = pt3([ws[0] + ux * u, ws[1] + uy * u, ws[2] + v0 - storeyElev]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dirZ},#${dir3([ux, uy, 0])})`);
      openingAxisId = axis;
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const rectOrg = pt2(0, 0);
      const rectAx = add(`IFCAXIS2PLACEMENT2D(#${rectOrg},#${add(`IFCDIRECTION((1.,0.))`)})`);
      const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${rectAx},${fmt(wOp)},${fmt(t)})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(hOp)})`);
      openingSolidId = solid;
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    } else {
      const c = el.boxCenter ?? el.centroid;
      const sz = el.boxSize ?? {
        x: Math.max(0.1, el.bbox.max.x - el.bbox.min.x),
        y: Math.max(0.1, el.bbox.max.y - el.bbox.min.y),
        z: Math.max(0.1, el.bbox.max.z - el.bbox.min.z),
      };
      const pLoc = pt3([c.x, -c.z, el.bbox.min.y - storeyElev]);
      const axis = add(`IFCAXIS2PLACEMENT3D(#${pLoc},#${dirZ},#${dirX})`);
      placementId = add(`IFCLOCALPLACEMENT(#${parentPl},#${axis})`);
      const rectOrg = pt2(0, 0);
      const rectAx = add(`IFCAXIS2PLACEMENT2D(#${rectOrg},#${add(`IFCDIRECTION((1.,0.))`)})`);
      const prof = add(`IFCRECTANGLEPROFILEDEF(.AREA.,$,#${rectAx},${fmt(sz.x)},${fmt(sz.z)})`);
      const solid = add(`IFCEXTRUDEDAREASOLID(#${prof},#${worldPlacement},#${dirZ},${fmt(sz.y)})`);
      shapeRepId = add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solid}))`);
    }

    const pds = add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${shapeRepId}))`);
    const tagExpr = el.tag ? `'${escStep(el.tag)}'` : '$';
    let elemIfc = 0;
    switch (el.category) {
      case 'IfcColumn':
        elemIfc = add(`IFCCOLUMN('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.COLUMN.)`);
        break;
      case 'IfcBeam':
        elemIfc = add(`IFCBEAM('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.BEAM.)`);
        break;
      case 'IfcMember':
        elemIfc = add(`IFCMEMBER('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.BRACE.)`);
        break;
      case 'IfcSlab':
        elemIfc = add(`IFCSLAB('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.FLOOR.)`);
        break;
      case 'IfcFooting':
        elemIfc = add(`IFCFOOTING('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.PAD_FOOTING.)`);
        break;
      case 'IfcWall':
        elemIfc = add(`IFCWALLSTANDARDCASE('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.STANDARD.)`);
        break;
      case 'IfcCurtainWall':
        elemIfc = add(`IFCCURTAINWALL('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.NOTDEFINED.)`);
        break;
      case 'IfcDoor':
        elemIfc = add(`IFCDOOR('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},${fmt(el.openingHeight ?? 2.1)},${fmt(el.openingWidth ?? 1.0)},.DOOR.,$,$)`);
        break;
      case 'IfcWindow':
        elemIfc = add(`IFCWINDOW('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},${fmt(el.openingHeight ?? 1.2)},${fmt(el.openingWidth ?? 1.5)},.WINDOW.,$,$)`);
        break;
      case 'IfcSpace':
        elemIfc = add(`IFCSPACE('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},$,.ELEMENT.,.INTERNAL.,$)`);
        break;
      case 'IfcRoof':
        elemIfc = add(`IFCROOF('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.${el.roofStyle === 'gable' ? 'GABLE_ROOF' : el.roofStyle === 'shed' ? 'SHED_ROOF' : 'FLAT_ROOF'}.)`);
        break;
      case 'IfcStair':
        elemIfc = add(`IFCSTAIR('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.${el.stairShape === 'u-shape' ? 'HALF_TURN_STAIR' : el.stairShape === 'l-shape' ? 'QUARTER_TURN_STAIR' : 'STRAIGHT_RUN_STAIR'}.)`);
        break;
      case 'IfcPile':
        elemIfc = add(`IFCPILE('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.BORED.,.CAST_IN_PLACE.)`);
        break;
      case 'IfcDuctSegment':
        elemIfc = add(`IFCDUCTSEGMENT('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.RIGIDSEGMENT.)`);
        break;
      case 'IfcPipeSegment':
        elemIfc = add(`IFCPIPESEGMENT('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.RIGIDSEGMENT.)`);
        break;
      case 'IfcCableCarrierSegment':
        elemIfc = add(`IFCCABLECARRIERSEGMENT('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.CABLETRAYSEGMENT.)`);
        break;
      case 'IfcAirTerminal':
        elemIfc = add(`IFCAIRTERMINAL('${el.globalId}',#${ownerHist},'${escStep(el.name)}',$,$,#${placementId},#${pds},${tagExpr},.DIFFUSER.)`);
        break;
    }

    elementIfcByBimId.set(el.id, elemIfc);
    if (el.category === 'IfcSpace') {
      const spList = storeySpaceIfcIds.get(el.storeyId) || [];
      spList.push(elemIfc);
      storeySpaceIfcIds.set(el.storeyId, spList);
    } else {
      const list = storeyElementIfcIds.get(el.storeyId);
      if (list) list.push(elemIfc);
    }

    if (el.materialType !== 'Space') {
      getMatId(el.materialName);
      matRelElems.get(el.materialName)!.push(elemIfc);
    }

    attachPsets(elemIfc, el);

    // Defer IFC void + fill relationships so host wall is guaranteed emitted regardless of order
    if ((el.category === 'IfcDoor' || el.category === 'IfcWindow') && el.hostedInWallId) {
      pendingOpenings.push({ el, elemIfc, placementAxisId: openingAxisId, solidId: openingSolidId });
    }
  }

  for (const { el, elemIfc, placementAxisId, solidId } of pendingOpenings) {
    const wallIfc = el.hostedInWallId ? elementIfcByBimId.get(el.hostedInWallId) : undefined;
    if (!wallIfc) continue;
    const parentPl = storeyPlacementIds.get(el.storeyId) ?? bldgPl;
    // Dedicated placement & shape entities per IfcOpeningElement (never shared with filler Door/Window)
    const openPlacement = add(`IFCLOCALPLACEMENT(#${parentPl},#${placementAxisId || worldPlacement})`);
    const openRep = solidId
      ? add(`IFCSHAPEREPRESENTATION(#${bodyCtx},'Body','SweptSolid',(#${solidId}))`)
      : 0;
    const openPds = openRep ? add(`IFCPRODUCTDEFINITIONSHAPE($,$,(#${openRep}))`) : 0;
    const openingIfc = add(
      `IFCOPENINGELEMENT('${generateIfcGlobalId(`OPEN:${el.globalId}`)}',#${ownerHist},'Opening_${escStep(el.tag || el.id)}',$,$,#${openPlacement},${openPds ? `#${openPds}` : '$'},$,.OPENING.)`
    );
    add(`IFCRELVOIDSELEMENT('${generateIfcGlobalId(`VOID:${el.globalId}`)}',#${ownerHist},$,$,#${wallIfc},#${openingIfc})`);
    add(`IFCRELFILLSELEMENT('${generateIfcGlobalId(`FILL:${el.globalId}`)}',#${ownerHist},$,$,#${openingIfc},#${elemIfc})`);
  }

  // Containment relationships per storey (physical elements only; IfcSpace uses IfcRelAggregates per IFC4 WR31)
  for (const [stId, elIds] of storeyElementIfcIds.entries()) {
    if (elIds.length === 0) continue;
    const stIfc = storeyIfcIds.get(stId);
    if (!stIfc) continue;
    add(
      `IFCRELCONTAINEDINSPATIALSTRUCTURE('${generateIfcGlobalId(`REL_CONT:${stId}`)}',#${ownerHist},$,$,(${elIds.map((i) => `#${i}`).join(',')}),#${stIfc})`
    );
  }
  for (const [stId, spIds] of storeySpaceIfcIds.entries()) {
    if (spIds.length === 0) continue;
    const stIfc = storeyIfcIds.get(stId);
    if (!stIfc) continue;
    add(
      `IFCRELAGGREGATES('${generateIfcGlobalId(`REL_SPACE:${stId}`)}',#${ownerHist},$,$,#${stIfc},(${spIds.map((i) => `#${i}`).join(',')}))`
    );
  }

  // Material associations
  for (const [mName, elIds] of matRelElems.entries()) {
    if (elIds.length === 0) continue;
    const matIfc = matIfcIds.get(mName)!;
    add(
      `IFCRELASSOCIATESMATERIAL('${generateIfcGlobalId(`RELMAT:${mName}`)}',#${ownerHist},$,$,(${elIds.map((i) => `#${i}`).join(',')}),#${matIfc})`
    );
  }

  const header = [
    'ISO-10303-21;',
    'HEADER;',
    `FILE_DESCRIPTION(('ViewDefinition [CoordinationView_V2.0; LOD ${model.metadata.targetLod}]'),'2;1');`,
    `FILE_NAME('${escStep(model.metadata.projectName)}.ifc','${nowIso}',('${escStep(model.metadata.author)}'),('Tensora Structure'),'Tensora Clean-Room IFC4 Exporter','Tensora Structure 1.0','');`,
    `FILE_SCHEMA(('IFC4'));`,
    'ENDSEC;',
    'DATA;',
  ];

  return [...header, ...lines, 'ENDSEC;', 'END-ISO-10303-21;', ''].join('\n');
}

/**
 * Splits a STEP argument string respecting nested parentheses and single-quoted strings.
 */
function splitStepArgs(argStr: string): string[] {
  const args: string[] = [];
  let cur = '';
  let depth = 0;
  let inQuote = false;
  for (let i = 0; i < argStr.length; i++) {
    const ch = argStr[i];
    if (ch === "'" && argStr[i - 1] !== '\\') {
      if (inQuote && argStr[i + 1] === "'") {
        cur += "''";
        i++;
        continue;
      }
      inQuote = !inQuote;
      cur += ch;
      continue;
    }
    if (!inQuote) {
      if (ch === '(') depth++;
      else if (ch === ')') depth = Math.max(0, depth - 1);
      else if (ch === ',' && depth === 0) {
        args.push(cur.trim());
        cur = '';
        continue;
      }
    }
    cur += ch;
  }
  if (cur.trim().length > 0) args.push(cur.trim());
  return args;
}

function unquote(s: string | undefined): string {
  if (!s || s === '$') return '';
  return s.replace(/^'|'$/g, '').replace(/''/g, "'");
}

function parseRef(s: string | undefined): number | null {
  if (!s) return null;
  const m = s.match(/^#(\d+)$/);
  return m ? parseInt(m[1], 10) : null;
}

function parseNum(s: string | undefined, fallback = 0): number {
  if (!s || s === '$') return fallback;
  const v = parseFloat(s);
  return Number.isFinite(v) ? v : fallback;
}

function parseNumTuple(s: string | undefined): number[] {
  if (!s) return [];
  const inner = s.replace(/^\(|\)$/g, '');
  if (!inner.trim()) return [];
  return inner.split(',').map((t) => parseFloat(t.trim()) || 0);
}

/**
 * Clean-room IFC2x3 / IFC4 STEP parser importing spatial storeys, extruded solids,
 * walls, openings, columns, beams, braces, slabs, footings, spaces, and properties.
 */
export function importFromIFC4(stepText: string): BimImportedResult {
  const warnings: string[] = [];
  const schemaMatch = stepText.match(/FILE_SCHEMA\s*\(\s*\(\s*'([^']+)'/i);
  const schemaDetected = schemaMatch ? schemaMatch[1] : 'UNKNOWN';

  interface StepEntity {
    type: string;
    args: string[];
  }
  const entities = new Map<number, StepEntity>();

  // Collapse multi-line statements cleanly inside DATA section
  const dataMatch = stepText.match(/DATA\s*;([\s\S]*?)ENDSEC\s*;/i);
  const body = dataMatch ? dataMatch[1] : stepText;
  const rawStmts = body.split(';');
  for (const raw of rawStmts) {
    const clean = raw.replace(/\r?\n/g, ' ').trim();
    const m = clean.match(/^#(\d+)\s*=\s*([A-Z0-9_]+)\s*\((.*)\)$/i);
    if (!m) continue;
    entities.set(parseInt(m[1], 10), {
      type: m[2].toUpperCase(),
      args: splitStepArgs(m[3]),
    });
  }

  // Detect IFC length unit scale to convert all coordinates/dimensions into metres
  let lengthScale = 1.0;
  for (const [, ent] of entities) {
    if (ent.type === 'IFCUNITASSIGNMENT') {
      const unitRefs = ent.args[0]?.replace(/^\(|\)$/g, '').split(',') ?? [];
      for (const ur of unitRefs) {
        const uEnt = entities.get(parseRef(ur.trim()) || 0);
        if (!uEnt) continue;
        if (uEnt.type === 'IFCSIUNIT' && (uEnt.args[1] || '').toUpperCase().includes('.LENGTHUNIT.')) {
          const prefix = (uEnt.args[2] || '').toUpperCase();
          if (prefix.includes('MILLI')) lengthScale = 0.001;
          else if (prefix.includes('CENTI')) lengthScale = 0.01;
          else if (prefix.includes('DECI')) lengthScale = 0.1;
          else if (prefix.includes('KILO')) lengthScale = 1000;
          else lengthScale = 1.0;
        } else if (uEnt.type === 'IFCCONVERSIONBASEDUNIT' && (uEnt.args[1] || '').toUpperCase().includes('.LENGTHUNIT.')) {
          const uName = unquote(uEnt.args[2]).toLowerCase();
          if (uName.includes('inch')) lengthScale = 0.0254;
          else if (uName.includes('foot') || uName.includes('feet')) lengthScale = 0.3048;
        }
      }
      break;
    }
  }
  const sLen = (v: number) => v * lengthScale;
  // Re-scale resolvePoint2 if defined outside (define wrapper below)
  const resolvePoint3 = (ref: number | null): [number, number, number] => {
    if (!ref) return [0, 0, 0];
    const ent = entities.get(ref);
    if (!ent || ent.type !== 'IFCCARTESIANPOINT') return [0, 0, 0];
    const t = parseNumTuple(ent.args[0]);
    return [sLen(t[0] || 0), sLen(t[1] || 0), sLen(t[2] || 0)];
  };

  const resolveDir3 = (ref: number | null, fallback: [number, number, number]): [number, number, number] => {
    if (!ref) return fallback;
    const ent = entities.get(ref);
    if (!ent || ent.type !== 'IFCDIRECTION') return fallback;
    const t = parseNumTuple(ent.args[0]);
    return norm3([t[0] || 0, t[1] || 0, t[2] || 0]);
  };

  interface Frame3 {
    origin: [number, number, number];
    xAxis: [number, number, number];
    yAxis: [number, number, number];
    zAxis: [number, number, number];
  }

  const resolveAxis3 = (ref: number | null): Frame3 => {
    if (!ref) return { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], zAxis: [0, 0, 1] };
    const ent = entities.get(ref);
    if (!ent || ent.type !== 'IFCAXIS2PLACEMENT3D') {
      return { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], zAxis: [0, 0, 1] };
    }
    const origin = resolvePoint3(parseRef(ent.args[0]));
    const zAxis = resolveDir3(parseRef(ent.args[1]), [0, 0, 1]);
    const refX = resolveDir3(parseRef(ent.args[2]), Math.abs(zAxis[0]) < 0.9 ? [1, 0, 0] : [0, 1, 0]);
    const yAxis = norm3(cross3(zAxis, refX));
    const xAxis = norm3(cross3(yAxis, zAxis));
    return { origin, xAxis, yAxis, zAxis };
  };

  const transformPoint = (f: Frame3, p: [number, number, number]): [number, number, number] => [
    f.origin[0] + f.xAxis[0] * p[0] + f.yAxis[0] * p[1] + f.zAxis[0] * p[2],
    f.origin[1] + f.xAxis[1] * p[0] + f.yAxis[1] * p[1] + f.zAxis[1] * p[2],
    f.origin[2] + f.xAxis[2] * p[0] + f.yAxis[2] * p[1] + f.zAxis[2] * p[2],
  ];

  const resolvePlacement = (ref: number | null, depth = 0): Frame3 => {
    if (!ref || depth > 12) return { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], zAxis: [0, 0, 1] };
    const ent = entities.get(ref);
    if (!ent || ent.type !== 'IFCLOCALPLACEMENT') {
      return { origin: [0, 0, 0], xAxis: [1, 0, 0], yAxis: [0, 1, 0], zAxis: [0, 0, 1] };
    }
    const parent = resolvePlacement(parseRef(ent.args[0]), depth + 1);
    const local = resolveAxis3(parseRef(ent.args[1]));
    const origin = transformPoint(parent, local.origin);
    const toWorldDir = (d: [number, number, number]): [number, number, number] =>
      norm3([
        parent.xAxis[0] * d[0] + parent.yAxis[0] * d[1] + parent.zAxis[0] * d[2],
        parent.xAxis[1] * d[0] + parent.yAxis[1] * d[1] + parent.zAxis[1] * d[2],
        parent.xAxis[2] * d[0] + parent.yAxis[2] * d[1] + parent.zAxis[2] * d[2],
      ]);
    return {
      origin,
      xAxis: toWorldDir(local.xAxis),
      yAxis: toWorldDir(local.yAxis),
      zAxis: toWorldDir(local.zAxis),
    };
  };

  // Extract material names, property sets, and wall void/fill opening links
  const matByElem = new Map<number, string>();
  const psetsByElem = new Map<number, Array<{ name: string; properties: Record<string, string | number | boolean> }>>();
  const wallByOpening = new Map<number, number>();
  const openingByFiller = new Map<number, number>();
  for (const [, ent] of entities) {
    if (ent.type === 'IFCRELVOIDSELEMENT') {
      const hostWallRef = parseRef(ent.args[4]);
      const openingRef = parseRef(ent.args[5]);
      if (hostWallRef && openingRef) wallByOpening.set(openingRef, hostWallRef);
    } else if (ent.type === 'IFCRELFILLSELEMENT') {
      const openingRef = parseRef(ent.args[4]);
      const fillerRef = parseRef(ent.args[5]);
      if (openingRef && fillerRef) openingByFiller.set(fillerRef, openingRef);
    } else if (ent.type === 'IFCRELASSOCIATESMATERIAL') {
      const matRef = parseRef(ent.args[5]);
      const matEnt = matRef ? entities.get(matRef) : undefined;
      const matName = matEnt ? unquote(matEnt.args[0]) : '';
      const relList = ent.args[4]?.replace(/^\(|\)$/g, '').split(',') ?? [];
      for (const r of relList) {
        const eid = parseRef(r.trim());
        if (eid && matName) matByElem.set(eid, matName);
      }
    } else if (ent.type === 'IFCRELDEFINESBYPROPERTIES') {
      const psRef = parseRef(ent.args[5]);
      const psEnt = psRef ? entities.get(psRef) : undefined;
      if (!psEnt || psEnt.type !== 'IFCPROPERTYSET') continue;
      const psName = unquote(psEnt.args[2]) || 'Properties';
      const props: Record<string, string | number | boolean> = {};
      const propRefs = psEnt.args[4]?.replace(/^\(|\)$/g, '').split(',') ?? [];
      for (const pr of propRefs) {
        const pEnt = entities.get(parseRef(pr.trim()) || 0);
        if (!pEnt || pEnt.type !== 'IFCPROPERTYSINGLEVALUE') continue;
        const k = unquote(pEnt.args[0]);
        const vRaw = pEnt.args[2] || '';
        const bm = vRaw.match(/IFCBOOLEAN\(\.(T|F)\.\)/i);
        const nm = vRaw.match(/(?:IFCREAL|IFCINTEGER|IFCLENGTHMEASURE|IFCAREAMEASURE|IFCVOLUMEMEASURE)\(([^)]+)\)/i);
        const sm = vRaw.match(/\('((?:[^']|'')*)'\)/);
        if (bm) props[k] = bm[1].toUpperCase() === 'T';
        else if (nm) props[k] = parseFloat(nm[1]);
        else if (sm) props[k] = sm[1].replace(/''/g, "'");
        else props[k] = vRaw;
      }
      const relList = ent.args[4]?.replace(/^\(|\)$/g, '').split(',') ?? [];
      for (const r of relList) {
        const eid = parseRef(r.trim());
        if (!eid) continue;
        const list = psetsByElem.get(eid) || [];
        list.push({ name: psName, properties: props });
        psetsByElem.set(eid, list);
      }
    }
  }

  // Extract storeys
  const storeys: Array<{ name: string; elevation: number }> = [];
  for (const [, ent] of entities) {
    if (ent.type === 'IFCBUILDINGSTOREY') {
      const pl = resolvePlacement(parseRef(ent.args[5]));
      storeys.push({
        name: unquote(ent.args[2]) || 'Storey',
        elevation: sLen(parseNum(ent.args[9], pl.origin[2] / Math.max(1e-6, lengthScale))),
      });
    }
  }

  const categoryMap: Record<string, BimCategory> = {
    IFCCOLUMN: 'IfcColumn',
    IFCBEAM: 'IfcBeam',
    IFCMEMBER: 'IfcMember',
    IFCSLAB: 'IfcSlab',
    IFCFOOTING: 'IfcFooting',
    IFCWALL: 'IfcWall',
    IFCWALLSTANDARDCASE: 'IfcWall',
    IFCCURTAINWALL: 'IfcCurtainWall',
    IFCDOOR: 'IfcDoor',
    IFCWINDOW: 'IfcWindow',
    IFCSPACE: 'IfcSpace',
    IFCROOF: 'IfcRoof',
    IFCSTAIR: 'IfcStair',
    IFCPILE: 'IfcPile',
    IFCDUCTSEGMENT: 'IfcDuctSegment',
    IFCPIPESEGMENT: 'IfcPipeSegment',
    IFCCABLECARRIERSEGMENT: 'IfcCableCarrierSegment',
    IFCAIRTERMINAL: 'IfcAirTerminal',
  };

  const resolvePoint2 = (ref: number | null): [number, number] => {
    if (!ref) return [0, 0];
    const ent = entities.get(ref);
    if (!ent || ent.type !== 'IFCCARTESIANPOINT') return [0, 0];
    const t = parseNumTuple(ent.args[0]);
    return [sLen(t[0] || 0), sLen(t[1] || 0)];
  };

  const resolveAxis2Origin = (ref: number | null): [number, number] => {
    if (!ref) return [0, 0];
    const ent = entities.get(ref);
    if (!ent || ent.type !== 'IFCAXIS2PLACEMENT2D') return [0, 0];
    return resolvePoint2(parseRef(ent.args[0]));
  };

  const elements: BimElement[] = [];
  const archElements: BimArchElement[] = [];
  const openingsByWallId = new Map<string, NonNullable<BimElement['openings']>>();
  const openingsWorldInfo = new Map<string, { hostId: string; worldPos: Vec3 }>();

  for (const [eid, ent] of entities) {
    const category = categoryMap[ent.type];
    if (!category) continue;
    const globalId = unquote(ent.args[0]) || generateIfcGlobalId(`IMP:${eid}`);
    const name = unquote(ent.args[2]) || `${category}_${eid}`;
    const tag = unquote(ent.args[7]) || `IFC_${eid}`;
    const frame = resolvePlacement(parseRef(ent.args[5]));
    const pdsRef = parseRef(ent.args[6]);
    const pds = pdsRef ? entities.get(pdsRef) : undefined;
    const elemPsets = psetsByElem.get(eid) || [];

    // Extract all extruded area solids (primary solid defines axis/profile; secondary solids union bbox & sum volume)
    let depth = 3.0;
    let profW = 0.3;
    let profD = 0.3;
    let profArea = 0;
    let profShape: BimSectionProfile['shape'] = 'Rectangular';
    let localPolyPts: Array<[number, number]> | null = null;
    let localBounds: { minX: number; maxX: number; minY: number; maxY: number } | null = null;
    let solidFrame: Frame3 = frame;
    let solidCount = 0;
    let totalSolidVolume = 0;
    let bboxMin = { x: Infinity, y: Infinity, z: Infinity };
    let bboxMax = { x: -Infinity, y: -Infinity, z: -Infinity };
    const includeWorldPt = (w: Vec3) => {
      if (w.x < bboxMin.x) bboxMin.x = w.x;
      if (w.y < bboxMin.y) bboxMin.y = w.y;
      if (w.z < bboxMin.z) bboxMin.z = w.z;
      if (w.x > bboxMax.x) bboxMax.x = w.x;
      if (w.y > bboxMax.y) bboxMax.y = w.y;
      if (w.z > bboxMax.z) bboxMax.z = w.z;
    };

    const repsRaw = pds?.args[2]?.replace(/^\(|\)$/g, '').split(',') ?? [];
    for (const rStr of repsRaw) {
      const rep = entities.get(parseRef(rStr.trim()) || 0);
      if (!rep) continue;
      const itemsRaw = rep.args[3]?.replace(/^\(|\)$/g, '').split(',') ?? [];
      for (const itStr of itemsRaw) {
        const solid = entities.get(parseRef(itStr.trim()) || 0);
        if (!solid || solid.type !== 'IFCEXTRUDEDAREASOLID') continue;
        const sDepth = Math.max(0.05, sLen(parseNum(solid.args[3], 3.0 / Math.max(1e-6, lengthScale))));
        let sProfW = 0.3;
        let sProfD = 0.3;
        let sProfArea = 0;
        let sProfShape: BimSectionProfile['shape'] = 'Rectangular';
        let sLocalPolyPts: Array<[number, number]> | null = null;
        let sLocalBounds: { minX: number; maxX: number; minY: number; maxY: number } | null = null;
        let sFrame: Frame3 = frame;
        const posRef = parseRef(solid.args[1]);
        if (posRef) {
          const localPos = resolveAxis3(posRef);
          const toWorldDir = (d: [number, number, number]): [number, number, number] =>
            norm3([
              frame.xAxis[0] * d[0] + frame.yAxis[0] * d[1] + frame.zAxis[0] * d[2],
              frame.xAxis[1] * d[0] + frame.yAxis[1] * d[1] + frame.zAxis[1] * d[2],
              frame.xAxis[2] * d[0] + frame.yAxis[2] * d[1] + frame.zAxis[2] * d[2],
            ]);
          sFrame = {
            origin: transformPoint(frame, localPos.origin),
            xAxis: toWorldDir(localPos.xAxis),
            yAxis: toWorldDir(localPos.yAxis),
            zAxis: toWorldDir(localPos.zAxis),
          };
        }
        const prof = entities.get(parseRef(solid.args[0]) || 0);
        if (prof) {
          if (prof.type === 'IFCRECTANGLEPROFILEDEF' || prof.type === 'IFCRECTANGLEHOLLOWPROFILEDEF') {
            const [ox, oy] = resolveAxis2Origin(parseRef(prof.args[2]));
            sProfW = Math.max(0.05, sLen(parseNum(prof.args[3], 0.3 / Math.max(1e-6, lengthScale))));
            sProfD = Math.max(0.05, sLen(parseNum(prof.args[4], 0.3 / Math.max(1e-6, lengthScale))));
            sProfShape = prof.type === 'IFCRECTANGLEHOLLOWPROFILEDEF' ? 'HollowRect' : 'Rectangular';
            sLocalBounds = {
              minX: ox - sProfW * 0.5,
              maxX: ox + sProfW * 0.5,
              minY: oy - sProfD * 0.5,
              maxY: oy + sProfD * 0.5,
            };
            if (prof.type === 'IFCRECTANGLEHOLLOWPROFILEDEF') {
              const t = Math.max(0.002, Math.min(Math.min(sProfD, sProfW) * 0.45, sLen(parseNum(prof.args[5], 0.008 / Math.max(1e-6, lengthScale)))));
              sProfArea = sProfD * sProfW - Math.max(0, sProfD - 2 * t) * Math.max(0, sProfW - 2 * t);
            } else {
              sProfArea = sProfD * sProfW;
            }
          } else if (prof.type === 'IFCCIRCLEPROFILEDEF' || prof.type === 'IFCCIRCLEHOLLOWPROFILEDEF') {
            const [ox, oy] = resolveAxis2Origin(parseRef(prof.args[2]));
            const rad = Math.max(0.03, sLen(parseNum(prof.args[3], 0.15 / Math.max(1e-6, lengthScale))));
            sProfW = rad * 2;
            sProfD = rad * 2;
            sProfShape = prof.type === 'IFCCIRCLEHOLLOWPROFILEDEF' ? 'HollowCirc' : 'Circular';
            sLocalBounds = { minX: ox - rad, maxX: ox + rad, minY: oy - rad, maxY: oy + rad };
            if (prof.type === 'IFCCIRCLEHOLLOWPROFILEDEF') {
              const t = Math.max(0.002, Math.min(rad * 0.9, sLen(parseNum(prof.args[4], (rad * 0.1) / Math.max(1e-6, lengthScale)))));
              sProfArea = Math.PI * (rad * rad - Math.max(0, rad - t) ** 2);
            } else {
              sProfArea = Math.PI * rad * rad;
            }
          } else if (prof.type === 'IFCISHAPEPROFILEDEF') {
            const [ox, oy] = resolveAxis2Origin(parseRef(prof.args[2]));
            sProfW = Math.max(0.05, sLen(parseNum(prof.args[3], 0.2 / Math.max(1e-6, lengthScale))));
            sProfD = Math.max(0.05, sLen(parseNum(prof.args[4], 0.3 / Math.max(1e-6, lengthScale))));
            const tw = sLen(parseNum(prof.args[5], 0));
            const tf = sLen(parseNum(prof.args[6], 0));
            sProfShape = 'I-Shape';
            sLocalBounds = { minX: ox - sProfW * 0.5, maxX: ox + sProfW * 0.5, minY: oy - sProfD * 0.5, maxY: oy + sProfD * 0.5 };
            sProfArea = tw > 0 && tf > 0 ? 2 * sProfW * tf + Math.max(0, sProfD - 2 * tf) * tw : sProfW * sProfD;
          } else if (prof.type === 'IFCCSHAPEPROFILEDEF' || prof.type === 'IFCUSHAPEPROFILEDEF') {
            const [ox, oy] = resolveAxis2Origin(parseRef(prof.args[2]));
            sProfD = Math.max(0.05, sLen(parseNum(prof.args[3], 0.1 / Math.max(1e-6, lengthScale))));
            sProfW = Math.max(0.03, sLen(parseNum(prof.args[4], 0.05 / Math.max(1e-6, lengthScale))));
            const tw = sLen(parseNum(prof.args[5], 0.005 / Math.max(1e-6, lengthScale)));
            const tf = sLen(parseNum(prof.args[6], tw / Math.max(1e-6, lengthScale)));
            sProfShape = 'Channel';
            sLocalBounds = { minX: ox - sProfW * 0.5, maxX: ox + sProfW * 0.5, minY: oy - sProfD * 0.5, maxY: oy + sProfD * 0.5 };
            sProfArea = Math.max(0.0001, 2 * sProfW * tf + Math.max(0, sProfD - 2 * tf) * tw);
          } else if (prof.type === 'IFCLSHAPEPROFILEDEF') {
            const [ox, oy] = resolveAxis2Origin(parseRef(prof.args[2]));
            sProfD = Math.max(0.03, sLen(parseNum(prof.args[3], 0.05 / Math.max(1e-6, lengthScale))));
            sProfW = Math.max(0.03, sLen(parseNum(prof.args[4], sProfD / Math.max(1e-6, lengthScale))));
            const t = sLen(parseNum(prof.args[5], 0.005 / Math.max(1e-6, lengthScale)));
            sProfShape = 'Angle';
            sLocalBounds = { minX: ox - sProfW * 0.5, maxX: ox + sProfW * 0.5, minY: oy - sProfD * 0.5, maxY: oy + sProfD * 0.5 };
            sProfArea = Math.max(0.0001, (sProfD + sProfW - t) * t);
          } else if (prof.type === 'IFCTSHAPEPROFILEDEF') {
            const [ox, oy] = resolveAxis2Origin(parseRef(prof.args[2]));
            sProfD = Math.max(0.05, sLen(parseNum(prof.args[3], 0.2 / Math.max(1e-6, lengthScale))));
            sProfW = Math.max(0.05, sLen(parseNum(prof.args[4], 0.15 / Math.max(1e-6, lengthScale))));
            const tw = sLen(parseNum(prof.args[5], 0.008 / Math.max(1e-6, lengthScale)));
            const tf = sLen(parseNum(prof.args[6], 0.012 / Math.max(1e-6, lengthScale)));
            sProfShape = 'I-Shape';
            sLocalBounds = { minX: ox - sProfW * 0.5, maxX: ox + sProfW * 0.5, minY: oy - sProfD * 0.5, maxY: oy + sProfD * 0.5 };
            sProfArea = Math.max(0.0001, sProfW * tf + Math.max(0, sProfD - tf) * tw);
          } else if (prof.type === 'IFCARBITRARYCLOSEDPROFILEDEF') {
            const curveEnt = entities.get(parseRef(prof.args[2]) || 0);
            if (curveEnt && curveEnt.type === 'IFCPOLYLINE') {
              const ptRefs = curveEnt.args[0]?.replace(/^\(|\)$/g, '').split(',') ?? [];
              const pts: Array<[number, number]> = [];
              for (const pr of ptRefs) {
                const refId = parseRef(pr.trim());
                if (refId) {
                  pts.push(resolvePoint2(refId));
                }
              }
              if (pts.length >= 3) {
                sLocalPolyPts = pts;
                let shoelace = 0;
                let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
                for (let i = 0; i < pts.length; i++) {
                  const [x1, y1] = pts[i];
                  const [x2, y2] = pts[(i + 1) % pts.length];
                  shoelace += x1 * y2 - x2 * y1;
                  if (x1 < minX) minX = x1;
                  if (x1 > maxX) maxX = x1;
                  if (y1 < minY) minY = y1;
                  if (y1 > maxY) maxY = y1;
                }
                sProfArea = Math.abs(shoelace) * 0.5;
                sProfD = Math.max(0.05, maxX - minX);
                sProfW = Math.max(0.05, maxY - minY);
                sLocalBounds = { minX, maxX, minY, maxY };
              }
            }
          }
        }
        if (sLocalPolyPts && sLocalPolyPts.length >= 3) {
          for (const [lx, ly] of sLocalPolyPts) {
            includeWorldPt(fromIfcZUp(...transformPoint(sFrame, [lx, ly, 0])));
            includeWorldPt(fromIfcZUp(...transformPoint(sFrame, [lx, ly, sDepth])));
          }
        } else if (sLocalBounds) {
          for (const lx of [sLocalBounds.minX, sLocalBounds.maxX]) {
            for (const ly of [sLocalBounds.minY, sLocalBounds.maxY]) {
              for (const lz of [0, sDepth]) {
                includeWorldPt(fromIfcZUp(...transformPoint(sFrame, [lx, ly, lz])));
              }
            }
          }
        }
        totalSolidVolume += (sProfArea > 0 ? sProfArea : sProfW * sProfD) * sDepth;
        if (solidCount === 0) {
          depth = sDepth;
          profW = sProfW;
          profD = sProfD;
          profArea = sProfArea;
          profShape = sProfShape;
          localPolyPts = sLocalPolyPts;
          localBounds = sLocalBounds;
          solidFrame = sFrame;
        }
        solidCount++;
      }
    }
    if (solidCount > 1) {
      elemPsets.push({ name: 'Pset_MultiSolidInfo', properties: { SolidCount: solidCount, CombinedVolumeM3: Number(totalSolidVolume.toFixed(4)) } });
    }

    const startWorld = fromIfcZUp(...solidFrame.origin);
    const endIfc = transformPoint(solidFrame, [0, 0, depth]);
    const endWorld = fromIfcZUp(...endIfc);
    const matName = matByElem.get(eid) || 'Imported IFC Material';
    const isMember = category === 'IfcColumn' || category === 'IfcBeam' || category === 'IfcMember';
    const isWall = category === 'IfcWall' || category === 'IfcCurtainWall';

    // Robust material classification (avoid matching 'Fe500' rebar inside concrete/timber/door names)
    let materialType: BimElement['materialType'] = 'Concrete';
    if (category === 'IfcSpace') {
      materialType = 'Space';
    } else if (
      category === 'IfcDuctSegment' ||
      category === 'IfcPipeSegment' ||
      category === 'IfcCableCarrierSegment' ||
      category === 'IfcAirTerminal'
    ) {
      materialType = 'MEP';
    } else if (/\b(timber|wood|plywood|teak)\b/i.test(matName)) {
      materialType = 'Timber';
    } else if (/\b(glass|glazing|double-glazed|curtain\s*wall)\b/i.test(matName) || category === 'IfcWindow' || category === 'IfcCurtainWall') {
      materialType = 'Glass';
    } else if (/\b(masonry|brick|aac\s*block|blockwork|cmu|stone)\b/i.test(matName)) {
      materialType = 'Masonry';
    } else if (/\b(concrete|rcc|cement|m\s?\d{2})\b/i.test(matName)) {
      materialType = 'Concrete';
    } else if (
      /\b(structural\s+steel|fe\s?250|fe\s?345|e\s?[234]\d{2}|s\s?[23]\d{2}|ismb|ishb|ismc|isa|shs|rhs|chs|steel)\b/i.test(matName) &&
      !/\b(fe\s?415|fe\s?500|fe\s?550|fe\s?600|rebar|concrete|rcc)\b/i.test(matName)
    ) {
      materialType = 'Steel';
    } else if (category === 'IfcDoor') {
      materialType = 'Timber';
    }

    // Fallback world AABB when no solid with local profile bounds was extracted
    if (!Number.isFinite(bboxMin.x)) {
      bboxMin = {
        x: Math.min(startWorld.x, endWorld.x) - (isMember ? profW * 0.5 : 0.2),
        y: Math.min(startWorld.y, endWorld.y) - (isMember ? profD * 0.5 : 0),
        z: Math.min(startWorld.z, endWorld.z) - (isMember ? profD * 0.5 : 0.2),
      };
      bboxMax = {
        x: Math.max(startWorld.x, endWorld.x) + (isMember ? profW * 0.5 : 0.2),
        y: Math.max(startWorld.y, endWorld.y) + (isMember ? profD * 0.5 : 0),
        z: Math.max(startWorld.z, endWorld.z) + (isMember ? profD * 0.5 : 0.2),
      };
    }

    // Preserve LoadBearing, FireRating, RollAngleDeg from Psets
    let psetLoadBearing: boolean | undefined;
    let psetFireRating: string | undefined;
    let psetRollAngleDeg: number | undefined;
    for (const ps of elemPsets) {
      if (psetLoadBearing === undefined && typeof ps.properties.LoadBearing === 'boolean') {
        psetLoadBearing = ps.properties.LoadBearing;
      }
      if (psetFireRating === undefined && typeof ps.properties.FireRating === 'string' && ps.properties.FireRating) {
        psetFireRating = ps.properties.FireRating;
      }
      if (psetRollAngleDeg === undefined && typeof ps.properties.RollAngleDeg === 'number') {
        psetRollAngleDeg = ps.properties.RollAngleDeg;
      }
    }

    // Preserve opening host link (IFCRELFILLSELEMENT <- IFCRELVOIDSELEMENT)
    const openingRef = openingByFiller.get(eid);
    const hostWallEid = openingRef ? wallByOpening.get(openingRef) : undefined;
    const hostedInWallId = hostWallEid ? `IMP_${hostWallEid}` : undefined;
    const wallStart = isWall && localBounds
      ? fromIfcZUp(...transformPoint(solidFrame, [localBounds.minX, (localBounds.minY + localBounds.maxY) * 0.5, 0]))
      : undefined;
    const wallEnd = isWall && localBounds
      ? fromIfcZUp(...transformPoint(solidFrame, [localBounds.maxX, (localBounds.minY + localBounds.maxY) * 0.5, 0]))
      : undefined;
    const polygonXZ = category === 'IfcSlab' && localPolyPts && localPolyPts.length >= 3
      ? (() => {
          const first = localPolyPts[0];
          const last = localPolyPts[localPolyPts.length - 1];
          const closed = Math.hypot(first[0] - last[0], first[1] - last[1]) < 1e-4;
          const openPts = closed ? localPolyPts.slice(0, -1) : localPolyPts;
          return openPts.map(([lx, ly]) => {
            const wp = fromIfcZUp(...transformPoint(solidFrame, [lx, ly, 0]));
            return { x: wp.x, z: wp.z };
          });
        })()
      : undefined;
    const effectiveArea = profArea > 0 ? profArea : profW * profD;
    const effectiveVol = solidCount > 0 ? totalSolidVolume : effectiveArea * depth;

    if (hostedInWallId && (category === 'IfcDoor' || category === 'IfcWindow')) {
      const list = openingsByWallId.get(hostedInWallId) || [];
      list.push({
        id: `IMP_${eid}`,
        uCenter: profW * 0.5,
        vBottom: 0,
        width: profW,
        height: depth,
        kind: category === 'IfcDoor' ? 'door' : 'window',
      });
      // Save world origin to project accurately against host wall once all walls are parsed
      openingsWorldInfo.set(`IMP_${eid}`, { hostId: hostedInWallId, worldPos: startWorld });
      openingsByWallId.set(hostedInWallId, list);
    }

    const el: BimElement = {
      id: `IMP_${eid}`,
      globalId,
      name,
      tag,
      category,
      discipline:
        category === 'IfcFooting' || category === 'IfcPile'
          ? 'Foundation'
          : category === 'IfcSpace'
            ? 'Spatial'
            : category === 'IfcDuctSegment' || category === 'IfcPipeSegment' || category === 'IfcCableCarrierSegment' || category === 'IfcAirTerminal'
              ? 'MEP'
              : category === 'IfcWall' || category === 'IfcCurtainWall' || category === 'IfcDoor' || category === 'IfcWindow' || category === 'IfcRoof' || category === 'IfcStair'
                ? 'Architectural'
                : 'Structural',
      storeyId: 'STOREY_0',
      storeyElevation: Math.min(startWorld.y, endWorld.y),
      materialName: matName,
      materialType,
      colorHex: CATEGORY_COLORS[category],
      source: 'imported',
      hostedInWallId,
      geomType: isMember ? 'extrudedMember' : isWall ? 'wall' : polygonXZ ? 'slabPolygon' : 'box',
      start: isMember ? startWorld : undefined,
      end: isMember ? endWorld : undefined,
      rollAngleDeg: psetRollAngleDeg,
      wallStart,
      wallEnd,
      wallHeight: isWall ? depth : undefined,
      wallThickness: isWall ? profW : undefined,
      polygonXZ,
      thickness: category === 'IfcSlab' ? depth : undefined,
      openingWidth: category === 'IfcDoor' || category === 'IfcWindow' ? profD : undefined,
      openingHeight: category === 'IfcDoor' || category === 'IfcWindow' ? depth : undefined,
      profile: isMember ? { shape: profShape, width: profW, depth: profD } : undefined,
      boxCenter: {
        x: (bboxMin.x + bboxMax.x) * 0.5,
        y: (bboxMin.y + bboxMax.y) * 0.5,
        z: (bboxMin.z + bboxMax.z) * 0.5,
      },
      boxSize: {
        x: Math.max(0.05, bboxMax.x - bboxMin.x),
        y: Math.max(0.05, bboxMax.y - bboxMin.y),
        z: Math.max(0.05, bboxMax.z - bboxMin.z),
      },
      bbox: { min: bboxMin, max: bboxMax },
      centroid: {
        x: (bboxMin.x + bboxMax.x) * 0.5,
        y: (bboxMin.y + bboxMax.y) * 0.5,
        z: (bboxMin.z + bboxMax.z) * 0.5,
      },
      loadBearing: psetLoadBearing ?? (isMember || category === 'IfcSlab' || category === 'IfcFooting'),
      fireRating: psetFireRating,
      propertySets: elemPsets,
      quantities: {
        lengthM: isMember ? depth : isWall ? profD : undefined,
        areaM2: effectiveArea,
        volumeM3: effectiveVol,
      },
    };
    elements.push(el);
  }

  // Attach parsed openings onto host wall elements (projected into wall-local u/v coordinates!)
  const elemById = new Map(elements.map((e) => [e.id, e]));
  for (const el of elements) {
    const ops = openingsByWallId.get(el.id);
    if (ops && ops.length > 0) {
      if (el.wallStart && el.wallEnd) {
        const wdx = el.wallEnd.x - el.wallStart.x;
        const wdz = el.wallEnd.z - el.wallStart.z;
        const wLen = Math.hypot(wdx, wdz) || 1;
        const ux = wdx / wLen;
        const uz = wdz / wLen;
        for (const op of ops) {
          const info = openingsWorldInfo.get(op.id);
          if (info) {
            op.uCenter = Math.max(0, Math.min(wLen, (info.worldPos.x - el.wallStart.x) * ux + (info.worldPos.z - el.wallStart.z) * uz));
            op.vBottom = Math.max(0, info.worldPos.y - el.wallStart.y);
            const opEl = elemById.get(op.id);
            if (opEl) {
              opEl.openingUCenter = op.uCenter;
              opEl.openingVBottom = op.vBottom;
            }
          }
        }
      }
      el.openings = ops;
    }
  }

  if (elements.length === 0) {
    warnings.push('No supported IFC building elements (Column/Beam/Member/Slab/Footing/Wall/Door/Window/Space) were found.');
  }

  return {
    elements,
    storeys,
    archElements,
    warnings,
    schemaDetected,
    entityCount: entities.size,
  };
}

/**
 * Clean-room IFCX (IFC5-style declarative JSON node graph) export.
 */
export function exportToIFCX(model: BimModel): string {
  const nodes: Array<Record<string, unknown>> = [
    {
      path: `project/${model.metadata.projectGlobalId}`,
      attributes: {
        'bsi::ifc::class': { code: 'IfcProject' },
        name: model.metadata.projectName,
        schema: 'IFCX-0.1 (from IFC4)',
        author: model.metadata.author,
      },
      children: model.storeys.map((s) => s.globalId),
    },
  ];

  for (const st of model.storeys) {
    nodes.push({
      path: `storey/${st.globalId}`,
      attributes: {
        'bsi::ifc::class': { code: 'IfcBuildingStorey' },
        name: st.name,
        elevationM: st.elevation,
        heightM: st.height,
      },
      children: st.elementIds.map((eid) => model.elementMap.get(eid)?.globalId).filter(Boolean),
    });
  }

  for (const el of model.elements) {
    nodes.push({
      path: `element/${el.globalId}`,
      attributes: {
        'bsi::ifc::class': { code: el.category },
        'tensora::id': el.id,
        name: el.name,
        discipline: el.discipline,
        material: el.materialName,
        loadBearing: el.loadBearing,
        fireRating: el.fireRating || null,
        designStatus: el.designStatus || null,
        designRatio: el.designRatio ?? null,
        bbox: el.bbox,
        quantities: el.quantities,
        propertySets: el.propertySets,
      },
    });
  }

  return JSON.stringify(
    {
      type: 'IFCX',
      version: '1.0-cleanroom',
      origin: 'Tensora Structure BIM',
      generatedAt: new Date().toISOString(),
      data: nodes,
    },
    null,
    2
  );
}

/**
 * SAM-JSON (.samjson) structural analysis model exchange export.
 */
export function exportToSamJson(params: {
  projectName: string;
  joints: Joint[];
  frames: Frame[];
  slabs: Slab[];
  materials: Material[];
  sections: Section[];
  loadCases: LoadCase[];
  combinations: LoadCombination[];
  results: AnalysisResults;
}): string {
  const { projectName, joints, frames, slabs, materials, sections, loadCases, combinations, results } = params;
  const jointById = new Map(joints.map((j) => [j.id, j]));

  return JSON.stringify(
    {
      format: 'SAM-JSON',
      version: '1.0',
      application: 'Tensora Structure',
      exportedAt: new Date().toISOString(),
      project: projectName,
      nodes: joints.map((j) => ({
        id: j.id,
        guid: generateIfcGlobalId(`NODE:${j.id}`),
        coordinates: { x: j.x, y: j.y, z: j.z || 0 },
        support: j.support,
        loads: j.loads,
        displacement: results.isAnalyzed ? results.displacements[j.id] || null : null,
        reaction: results.isAnalyzed ? results.reactions[j.id] || null : null,
      })),
      materials: materials.map((m) => ({
        id: m.id,
        name: m.name,
        type: m.type,
        youngsModulusGPa: m.E,
        unitWeightKNm3: m.unitWeight,
        strengthMPa: m.f_yield_or_c,
        fuMPa: m.fu ?? null,
      })),
      crossSections: sections.map((s) => ({
        id: s.id,
        name: s.name,
        materialId: s.materialId,
        shape: s.shape,
        widthM: s.width,
        depthM: s.depth,
        webThicknessM: s.webThickness ?? null,
        flangeThicknessM: s.flangeThickness ?? null,
        wallThicknessM: s.wallThickness ?? null,
      })),
      bars: frames.map((f) => ({
        id: f.id,
        guid: generateIfcGlobalId(`FRAME:${f.id}`),
        type: f.type,
        nodeI: f.nodeI,
        nodeJ: f.nodeJ,
        sectionId: f.sectionId,
        releases: f.releases ?? null,
        rollAngleDeg: f.rollAngleDeg ?? 0,
        loads: f.loads,
        designCheck: results.isAnalyzed ? results.frameForces[f.id]?.design || null : null,
      })),
      panels: slabs.map((sl) => {
        const pts = sl.nodeIds.map((nid) => jointById.get(nid)).filter((j): j is Joint => Boolean(j));
        return {
          id: sl.id,
          guid: generateIfcGlobalId(`SLAB:${sl.id}`),
          nodeIds: sl.nodeIds,
          sectionId: sl.sectionId,
          areaM2: Number(polygonAreaXZ(pts.map((p) => ({ x: p.x, z: p.z || 0 }))).toFixed(3)),
          loads: sl.loads,
        };
      }),
      loadCases,
      combinations,
      analysisSummary: {
        isAnalyzed: results.isAnalyzed,
        is3D: Boolean(results.is3D),
        rigidDiaphragmActive: Boolean(results.rigidDiaphragmActive),
        pDeltaActive: Boolean(results.pDeltaActive),
        modalResults: results.modalResults || [],
        storyDrifts: results.storyDrifts || [],
      },
    },
    null,
    2
  );
}

/**
 * Imports an IFCX JSON node graph back into overlay BimElement records.
 */
export function importFromIFCX(jsonText: string): BimImportedResult {
  const parsed = JSON.parse(jsonText) as { data?: Array<{ path?: string; attributes?: Record<string, any> }> };
  const nodes = Array.isArray(parsed.data) ? parsed.data : [];
  const storeys: Array<{ name: string; elevation: number }> = [];
  const elements: BimElement[] = [];

  for (const n of nodes) {
    const a = n.attributes || {};
    const cls = a['bsi::ifc::class']?.code as string | undefined;
    if (cls === 'IfcBuildingStorey') {
      storeys.push({ name: String(a.name || 'Storey'), elevation: Number(a.elevationM || 0) });
    } else if (cls && cls !== 'IfcProject' && cls !== 'IfcSite' && cls !== 'IfcBuilding' && a.bbox) {
      const bb = a.bbox as { min: Vec3; max: Vec3 };
      const cat = cls as BimCategory;
      const matRaw = String(a.material || 'IFCX Material');
      let inferredMatType: BimElement['materialType'] = 'Concrete';
      if (cat === 'IfcSpace') inferredMatType = 'Space';
      else if (cat === 'IfcDuctSegment' || cat === 'IfcPipeSegment' || cat === 'IfcCableCarrierSegment' || cat === 'IfcAirTerminal') inferredMatType = 'MEP';
      else if (cat === 'IfcWindow' || cat === 'IfcCurtainWall' || /glass|glaz/i.test(matRaw)) inferredMatType = 'Glass';
      else if (cat === 'IfcDoor' || /timber|wood|teak/i.test(matRaw)) inferredMatType = 'Timber';
      else if (/masonry|brick|aac|block|stone/i.test(matRaw)) inferredMatType = 'Masonry';
      else if (/\b(steel|ismb|ishb|ismc|isa|e250|e350|fe250)\b/i.test(matRaw) && !/rebar|concrete|rcc/i.test(matRaw)) inferredMatType = 'Steel';
      elements.push({
        id: `IFCX_${String(a['tensora::id'] || elements.length + 1)}`,
        globalId: String((n.path || '').split('/').pop() || generateIfcGlobalId(`IFCX:${elements.length}`)),
        name: String(a.name || cls),
        category: cat,
        discipline: (a.discipline as BimElement['discipline']) || 'Architectural',
        storeyId: 'STOREY_0',
        storeyElevation: bb.min.y,
        materialName: matRaw,
        materialType: inferredMatType,
        colorHex: CATEGORY_COLORS[cat] || '#94a3b8',
        source: 'imported',
        geomType: 'box',
        boxCenter: {
          x: (bb.min.x + bb.max.x) * 0.5,
          y: (bb.min.y + bb.max.y) * 0.5,
          z: (bb.min.z + bb.max.z) * 0.5,
        },
        boxSize: {
          x: Math.max(0.1, bb.max.x - bb.min.x),
          y: Math.max(0.1, bb.max.y - bb.min.y),
          z: Math.max(0.1, bb.max.z - bb.min.z),
        },
        bbox: bb,
        centroid: {
          x: (bb.min.x + bb.max.x) * 0.5,
          y: (bb.min.y + bb.max.y) * 0.5,
          z: (bb.min.z + bb.max.z) * 0.5,
        },
        loadBearing: Boolean(a.loadBearing),
        fireRating: a.fireRating ? String(a.fireRating) : undefined,
        propertySets: Array.isArray(a.propertySets) ? a.propertySets : [],
        quantities: a.quantities || {},
      });
    }
  }

  return {
    elements,
    storeys,
    archElements: [],
    warnings: elements.length === 0 ? ['No element nodes found in IFCX file.'] : [],
    schemaDetected: 'IFCX',
    entityCount: nodes.length,
  };
}

/**
 * Exports active BIM validation rules as buildingSMART IDS 1.0 XML (.ids).
 */
export function exportIdsXml(rules: BimValidationRule[], projectName: string): string {
  const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const specs = rules
    .filter((r) => r.enabled)
    .map((r) => {
      const entity =
        r.appliesTo === 'ALL'
          ? '<entity><name><simpleValue>IFCPRODUCT</simpleValue></name></entity>'
          : r.appliesTo
              .map((cat) => `<entity><name><simpleValue>${cat.toUpperCase()}</simpleValue></name></entity>`)
              .join('\n          ');
      return `    <specification name="${esc(r.name)}" ifcVersion="IFC4" description="${esc(r.specification)}">
      <applicability minOccurs="0">
        ${entity}
      </applicability>
      <requirements>
        <attribute cardinality="required">
          <name><simpleValue>${esc(r.checkType)}</simpleValue></name>
        </attribute>
      </requirements>
    </specification>`;
    })
    .join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>
<ids xmlns="http://standards.buildingsmart.org/IDS" xmlns:xs="http://www.w3.org/2001/XMLSchema">
  <info>
    <title>${esc(projectName)} — BIM Validation Specification</title>
    <date>${new Date().toISOString().split('T')[0]}</date>
    <author>Tensora Structure BIM Studio</author>
  </info>
  <specifications>
${specs}
  </specifications>
</ids>
`;
}

/**
 * Imports BCF-JSON topics back into the BIM Issue Tracker.
 */
export function importIssuesFromBcfJson(jsonText: string): BimIssue[] {
  const parsed = JSON.parse(jsonText) as { topics?: Array<Record<string, any>> };
  const topics = Array.isArray(parsed.topics) ? parsed.topics : [];
  return topics.map((t, idx) => ({
    id: String(t.topic_id || `BCF_${idx + 1}`),
    guid: String(t.guid || generateIfcGlobalId(`BCF:${idx}:${Date.now()}`)),
    title: String(t.title || `Imported Issue ${idx + 1}`),
    description: String(t.description || ''),
    status: (['Open', 'In Progress', 'Resolved', 'Closed'].includes(t.topic_status) ? t.topic_status : 'Open') as BimIssue['status'],
    priority: (['Critical', 'High', 'Normal', 'Low'].includes(t.priority) ? t.priority : 'Normal') as BimIssue['priority'],
    type: (['Clash', 'Design', 'IDS', 'Coordination', 'RFI'].includes(t.topic_type) ? t.topic_type : 'Coordination') as BimIssue['type'],
    assignedTo: String(t.assigned_to || 'BIM Coordinator'),
    createdAt: String(t.creation_date || new Date().toISOString().split('T')[0]),
    elementIds: Array.isArray(t.reference_links) ? t.reference_links.map(String) : [],
    viewpoint: t.viewpoints?.[0]?.perspective_camera
      ? {
          position: t.viewpoints[0].perspective_camera.camera_view_point,
          target: t.viewpoints[0].perspective_camera.camera_target,
        }
      : undefined,
  }));
}

/**
 * Exports vertical-building asset & O&M handover schedule in COBie-compatible CSV format (LOD 500).
 */
export function exportToCobieCsv(model: BimModel): string {
  const esc = (v: unknown) => {
    const raw = String(v ?? '');
    const isPureSignedNum = /^[+-]?\d+(?:\.\d+)?$/.test(raw.trim());
    const safe = (!isPureSignedNum && /^[=+\-@\t\r\n]/.test(raw) ? `'${raw}` : raw).replace(/[\r\n]+/g, ' ');
    return `"${safe.replace(/"/g, '""')}"`;
  };
  const storeyNameById = new Map(model.storeys.map((s) => [s.id, s.name]));
  const header = [
    'Facility',
    'Floor',
    'ComponentName',
    'Category',
    'Discipline',
    'LOD',
    'Phase',
    'FabricationMark',
    'RebarKg',
    'AssetTag',
    'RFID',
    'Manufacturer',
    'ModelNumber',
    'SerialNumber',
    'InstallDate',
    'WarrantyEndDate',
    'ExpectedLifeYears',
    'MaintenanceFreqMonths',
    'InspectionStatus',
    'DeviationMm',
    'CommissioningStatus',
    'FireRating',
    'VolumeM3',
    'CostINR',
  ].join(',');

  const rows = model.elements
    .filter((el) => el.category !== 'IfcSpace')
    .map((el) =>
      [
        esc(model.metadata.buildingName),
        esc(storeyNameById.get(el.storeyId) || el.storeyId),
        esc(el.name),
        esc(el.category),
        esc(el.discipline),
        esc(`LOD ${el.lodLevel ?? model.metadata.targetLod}`),
        esc(el.phase || ''),
        esc(el.fabrication?.mark || ''),
        el.fabrication?.rebarKg ?? '',
        esc(el.asBuilt?.assetTag || ''),
        esc(el.asBuilt?.rfidCode || ''),
        esc(el.asBuilt?.manufacturer || ''),
        esc(el.asBuilt?.modelNumber || ''),
        esc(el.asBuilt?.serialNumber || ''),
        esc(el.asBuilt?.installDate || ''),
        esc(el.asBuilt?.warrantyEndDate || ''),
        el.asBuilt?.expectedLifeYears ?? '',
        el.asBuilt?.maintenanceFreqMonths ?? '',
        esc(el.asBuilt?.inspectionStatus || ''),
        el.asBuilt?.deviationMm ?? '',
        esc(el.asBuilt?.commissioningStatus || ''),
        esc(el.fireRating || ''),
        (el.quantities.volumeM3 ?? 0).toFixed(3),
        Math.round(el.estimatedCostINR ?? 0),
      ].join(',')
    );

  return [header, ...rows].join('\n');
}
