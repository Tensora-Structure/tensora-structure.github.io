import DxfWriter from 'dxf-writer';
import type { BimElement, BimModel } from './types';

export type DrawingSheetKind = 'plan' | 'section_x' | 'section_z' | 'elev_south' | 'elev_north' | 'elev_east' | 'elev_west';

export interface GeneratedSheet {
  title: string;
  sheetNumber: string;
  scaleLabel: string;
  svg: string;
  dxf: string;
}

function escXml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function sanitizeDxfText(s: string): string {
  return s.replace(/[\r\n\t\x00-\x1F\x7F]+/g, ' ').trim();
}

/**
 * Generates crisp architectural/structural 2D sheets (Floor Plan, Sections, N/S/E/W Elevations)
 * directly from the single unified 3D BimModel, outputting both interactive SVG and AutoCAD DXF.
 */
export function generateBimSheet(
  model: BimModel,
  kind: DrawingSheetKind,
  cutStoreyId?: string
): GeneratedSheet {
  const W = 960;
  const H = 640;
  const padL = 70;
  const padR = 60;
  const padT = 60;
  const padB = 95; // leaves room for engineering title block
  const drawW = W - padL - padR;
  const drawH = H - padT - padB;

  const bb = model.bbox;
  const minX = Math.floor(bb.min.x - 1);
  const maxX = Math.ceil(bb.max.x + 1);
  const minY = Math.min(0, Math.floor(bb.min.y - 0.5));
  const maxY = Math.ceil(bb.max.y + 1.5);
  const minZ = Math.floor(bb.min.z - 1);
  const maxZ = Math.ceil(bb.max.z + 1);

  const storey = model.storeys.find((s) => s.id === cutStoreyId) || model.storeys[0];
  const cutY = (storey?.elevation ?? 0) + 1.2;

  const isPlan = kind === 'plan';
  const isEastWest = kind === 'elev_east' || kind === 'elev_west' || kind === 'section_z';

  const uMin = isEastWest ? minZ : minX;
  const uMax = isEastWest ? maxZ : maxX;
  const vMin = isPlan ? minZ : minY;
  const vMax = isPlan ? maxZ : maxY;

  const worldW = Math.max(2, uMax - uMin);
  const worldH = Math.max(2, vMax - vMin);
  const pxPerM = Math.min(drawW / worldW, drawH / worldH);
  const offX = padL + (drawW - worldW * pxPerM) * 0.5;
  const offY = padT + (drawH - worldH * pxPerM) * 0.5;

  const sx = (u: number) => offX + (u - uMin) * pxPerM;
  const sy = (v: number) => offY + (vMax - v) * pxPerM;

  const svgParts: string[] = [];
  const dxf = new DxfWriter();
  dxf.setUnits('Meters');
  dxf.addLayer('GRID', 8, 'DASHED');
  dxf.addLayer('STRUCTURE', 5, 'CONTINUOUS');
  dxf.addLayer('WALLS', 7, 'CONTINUOUS');
  dxf.addLayer('OPENINGS', 3, 'CONTINUOUS');
  dxf.addLayer('TEXT', 2, 'CONTINUOUS');

  // Helper drawing primitives synced between SVG & DXF
  const drawRect = (u1: number, v1: number, u2: number, v2: number, fill: string, stroke: string, layer: string, sw = 1.2, dash = '') => {
    const x = Math.min(sx(u1), sx(u2));
    const y = Math.min(sy(v1), sy(v2));
    const w = Math.max(1.5, Math.abs(sx(u2) - sx(u1)));
    const h = Math.max(1.5, Math.abs(sy(v2) - sy(v1)));
    svgParts.push(
      `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${h.toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" ${dash ? `stroke-dasharray="${dash}"` : ''} />`
    );
    dxf.setActiveLayer(layer);
    dxf.drawRect(Math.min(u1, u2), Math.min(v1, v2), Math.max(u1, u2), Math.max(v1, v2));
  };

  const drawLine = (u1: number, v1: number, u2: number, v2: number, stroke: string, layer: string, sw = 1, dash = '') => {
    svgParts.push(
      `<line x1="${sx(u1).toFixed(1)}" y1="${sy(v1).toFixed(1)}" x2="${sx(u2).toFixed(1)}" y2="${sy(v2).toFixed(1)}" stroke="${stroke}" stroke-width="${sw}" ${dash ? `stroke-dasharray="${dash}"` : ''} />`
    );
    dxf.setActiveLayer(layer);
    dxf.drawLine(u1, v1, u2, v2);
  };

  const drawText = (u: number, v: number, text: string, size = 10, fill = '#1e293b', anchor = 'middle', bold = false) => {
    const cleanText = sanitizeDxfText(text);
    svgParts.push(
      `<text x="${sx(u).toFixed(1)}" y="${sy(v).toFixed(1)}" font-size="${size}" fill="${fill}" text-anchor="${anchor}" font-family="monospace" ${bold ? 'font-weight="bold"' : ''}>${escXml(cleanText)}</text>`
    );
    dxf.setActiveLayer('TEXT');
    dxf.drawText(u, v, 0.22, 0, cleanText, anchor === 'middle' ? 'center' : 'left');
  };

  // Border frame
  svgParts.push(`<rect x="12" y="12" width="${W - 24}" height="${H - 24}" fill="#ffffff" stroke="#0f172a" stroke-width="2" />`);
  svgParts.push(`<rect x="18" y="18" width="${W - 36}" height="${H - 36}" fill="none" stroke="#94a3b8" stroke-width="0.7" />`);

  // Datum / Grid lines
  if (isPlan) {
    const xGrid = Array.from(new Set(model.elements.filter((e) => e.category === 'IfcColumn').map((e) => Number(e.centroid.x.toFixed(2))))).sort((a, b) => a - b);
    const zGrid = Array.from(new Set(model.elements.filter((e) => e.category === 'IfcColumn').map((e) => Number(e.centroid.z.toFixed(2))))).sort((a, b) => a - b);
    xGrid.forEach((xg, i) => {
      drawLine(xg, vMin + 0.2, xg, vMax - 0.2, '#cbd5e1', 'GRID', 0.8, '5,4');
      svgParts.push(`<circle cx="${sx(xg).toFixed(1)}" cy="${(sy(vMax) - 14).toFixed(1)}" r="9" fill="#ffffff" stroke="#004A99" stroke-width="1.2" />`);
      svgParts.push(`<text x="${sx(xg).toFixed(1)}" y="${(sy(vMax) - 11).toFixed(1)}" font-size="9" fill="#004A99" text-anchor="middle" font-weight="bold">${String.fromCharCode(65 + i)}</text>`);
    });
    zGrid.forEach((zg, i) => {
      drawLine(uMin + 0.2, zg, uMax - 0.2, zg, '#cbd5e1', 'GRID', 0.8, '5,4');
      svgParts.push(`<circle cx="${(sx(uMin) - 14).toFixed(1)}" cy="${sy(zg).toFixed(1)}" r="9" fill="#ffffff" stroke="#004A99" stroke-width="1.2" />`);
      svgParts.push(`<text x="${(sx(uMin) - 14).toFixed(1)}" y="${(sy(zg) + 3).toFixed(1)}" font-size="9" fill="#004A99" text-anchor="middle" font-weight="bold">${i + 1}</text>`);
    });
  } else {
    // Elevation storey level markers
    for (const st of model.storeys) {
      drawLine(uMin + 0.3, st.elevation, uMax - 0.3, st.elevation, '#94a3b8', 'GRID', 0.8, '6,4');
      drawText(uMin + 0.25, st.elevation + 0.14, `${st.elevation >= 0 ? '+' : ''}${st.elevation.toFixed(2)}m`, 8.5, '#004A99', 'start', true);
    }
    // Ground line
    drawLine(uMin, 0, uMax, 0, '#0f172a', 'STRUCTURE', 2.0);
  }

  // Project elements onto sheet plane
  const shouldDrawInPlan = (el: BimElement) =>
    el.bbox.min.y <= cutY + 0.05 && el.bbox.max.y >= (storey?.elevation ?? 0) - 0.2;

  for (const el of model.elements) {
    if (isPlan && !shouldDrawInPlan(el)) continue;

    if (isPlan) {
      if (el.category === 'IfcSlab') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#f8fafc', '#cbd5e1', 'STRUCTURE', 0.6);
      } else if (el.category === 'IfcSpace') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, 'rgba(168,85,247,0.06)', '#c084fc', 'TEXT', 0.7, '4,3');
        const area = el.quantities.areaM2 ?? 0;
        const labelStepWorld = Math.max(0.35, 12 / Math.max(1, pxPerM));
        drawText(el.centroid.x, el.centroid.z + labelStepWorld * 0.35, `${el.name}`, 8.5, '#5b21b6', 'middle', true);
        if (area > 0) drawText(el.centroid.x, el.centroid.z - labelStepWorld * 0.65, `${area.toFixed(1)} m²`, 7.5, '#6b21a8', 'middle', false);
      } else if (el.category === 'IfcWall' || el.category === 'IfcCurtainWall') {
        if (el.wallStart && el.wallEnd) {
          const isCW = el.category === 'IfcCurtainWall';
          drawLine(el.wallStart.x, el.wallStart.z, el.wallEnd.x, el.wallEnd.z, isCW ? '#0284c7' : '#0f172a', 'WALLS', Math.max(2, (el.wallThickness ?? 0.2) * pxPerM));
        }
      } else if (el.category === 'IfcColumn') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#1e3a8a', '#0f172a', 'STRUCTURE', 1.2);
      } else if (el.category === 'IfcBeam') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, 'rgba(16,185,129,0.12)', '#059669', 'STRUCTURE', 0.8, '4,3');
      } else if (el.category === 'IfcDoor') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#fef3c7', '#92400e', 'OPENINGS', 1.2);
        // Door leaf line + 90° quarter-circle swing arc
        const rWorld = Math.max(0.4, el.openingWidth ?? 1.0);
        const rPx = Math.max(6, rWorld * pxPerM * 0.9);
        let ux = 1;
        let uz = 0;
        if (el.wallStart && el.wallEnd) {
          const wL = Math.hypot(el.wallEnd.x - el.wallStart.x, el.wallEnd.z - el.wallStart.z) || 1;
          ux = (el.wallEnd.x - el.wallStart.x) / wL;
          uz = (el.wallEnd.z - el.wallStart.z) / wL;
        }
        const nx = -uz;
        const nz = ux;
        const hx = sx(el.centroid.x - ux * rWorld * 0.5);
        const hy = sy(el.centroid.z - uz * rWorld * 0.5);
        const exClosed = hx + ux * rPx;
        const eyClosed = hy - uz * rPx;
        const exOpen = hx + nx * rPx;
        const eyOpen = hy - nz * rPx;
        svgParts.push(
          `<line x1="${hx.toFixed(1)}" y1="${hy.toFixed(1)}" x2="${exOpen.toFixed(1)}" y2="${eyOpen.toFixed(1)}" stroke="#92400e" stroke-width="1.0" />` +
            `<path d="M ${exClosed.toFixed(1)} ${eyClosed.toFixed(1)} A ${rPx.toFixed(1)} ${rPx.toFixed(1)} 0 0 0 ${exOpen.toFixed(1)} ${eyOpen.toFixed(1)}" fill="none" stroke="#92400e" stroke-width="0.7" stroke-dasharray="2,2" />`
        );
      } else if (el.category === 'IfcWindow') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#bae6fd', '#0369a1', 'OPENINGS', 1.3);
      } else if (el.category === 'IfcStair') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#fef9c3', '#475569', 'STRUCTURE', 1.0);
        const steps = 8;
        for (let i = 1; i < steps; i++) {
          const t = i / steps;
          const zStep = el.bbox.min.z + (el.bbox.max.z - el.bbox.min.z) * t;
          drawLine(el.bbox.min.x, zStep, el.bbox.max.x, zStep, '#64748b', 'STRUCTURE', 0.6);
        }
        drawText(el.centroid.x, el.centroid.z, 'UP ↑', 8, '#0f172a', 'middle', true);
      } else if (el.category === 'IfcDuctSegment' || el.category === 'IfcPipeSegment' || el.category === 'IfcCableCarrierSegment') {
        if (el.start && el.end) {
          const stroke = el.category === 'IfcPipeSegment' ? '#16a34a' : el.category === 'IfcCableCarrierSegment' ? '#d97706' : '#0284c7';
          drawLine(el.start.x, el.start.z, el.end.x, el.end.z, stroke, 'OPENINGS', el.category === 'IfcPipeSegment' ? 1.8 : 3.2, el.category === 'IfcCableCarrierSegment' ? '4,2' : '');
        }
      } else if (el.category === 'IfcAirTerminal') {
        drawRect(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#cffafe', '#0891b2', 'OPENINGS', 1.0);
        drawLine(el.bbox.min.x, el.bbox.min.z, el.bbox.max.x, el.bbox.max.z, '#0891b2', 'OPENINGS', 0.7);
        drawLine(el.bbox.max.x, el.bbox.min.z, el.bbox.min.x, el.bbox.max.z, '#0891b2', 'OPENINGS', 0.7);
      }
    } else {
      // Elevation / Section projection
      const u1 = isEastWest ? el.bbox.min.z : el.bbox.min.x;
      const u2 = isEastWest ? el.bbox.max.z : el.bbox.max.x;
      const v1 = el.bbox.min.y;
      const v2 = el.bbox.max.y;

      if (el.category === 'IfcSpace') continue;
      if (el.category === 'IfcFooting' || el.category === 'IfcPile') {
        drawRect(u1, v1, u2, v2, '#d6d3d1', '#78350f', 'STRUCTURE', 1.0);
      } else if (el.category === 'IfcColumn' || el.category === 'IfcBeam' || el.category === 'IfcMember') {
        drawRect(u1, v1, u2, v2, '#e2e8f0', '#1e3a8a', 'STRUCTURE', 1.1);
      } else if (el.category === 'IfcSlab') {
        drawRect(u1, v1, u2, v2, '#cbd5e1', '#0f172a', 'STRUCTURE', 1.3);
      } else if (el.category === 'IfcWall') {
        drawRect(u1, v1, u2, v2, 'rgba(241,245,249,0.72)', '#334155', 'WALLS', 1.1);
      } else if (el.category === 'IfcCurtainWall') {
        drawRect(u1, v1, u2, v2, 'rgba(125,211,252,0.35)', '#0284c7', 'OPENINGS', 1.1);
      } else if (el.category === 'IfcDoor') {
        drawRect(u1, v1, u2, v2, '#fde68a', '#92400e', 'OPENINGS', 1.2);
      } else if (el.category === 'IfcWindow') {
        drawRect(u1, v1, u2, v2, '#bae6fd', '#0369a1', 'OPENINGS', 1.2);
      } else if (el.category === 'IfcRoof') {
        if (el.roofStyle === 'gable' && isEastWest) {
          const midU = (u1 + u2) * 0.5;
          const ridgeV = v1 + (el.roofPitchHeight ?? 1.8);
          svgParts.push(
            `<polygon points="${sx(u1).toFixed(1)},${sy(v1).toFixed(1)} ${sx(midU).toFixed(1)},${sy(ridgeV).toFixed(1)} ${sx(u2).toFixed(1)},${sy(v1).toFixed(1)}" fill="#cbd5e1" stroke="#0f172a" stroke-width="1.5" />`
          );
          dxf.setActiveLayer('STRUCTURE');
          dxf.drawLine(u1, v1, midU, ridgeV);
          dxf.drawLine(midU, ridgeV, u2, v1);
          dxf.drawLine(u1, v1, u2, v1);
        } else {
          drawRect(u1, v1, u2, v2, '#cbd5e1', '#0f172a', 'STRUCTURE', 1.4);
        }
      } else if (el.category === 'IfcStair') {
        drawRect(u1, v1, u2, v2, 'rgba(254,240,138,0.4)', '#475569', 'STRUCTURE', 1.0, '3,2');
      } else if (el.category === 'IfcDuctSegment' || el.category === 'IfcPipeSegment' || el.category === 'IfcCableCarrierSegment') {
        const stroke = el.category === 'IfcPipeSegment' ? '#16a34a' : el.category === 'IfcCableCarrierSegment' ? '#d97706' : '#0284c7';
        drawRect(u1, v1, u2, v2, 'rgba(14,165,233,0.18)', stroke, 'OPENINGS', 1.0);
      }
    }
  }

  // North arrow on floor plans
  if (isPlan) {
    svgParts.push(`<g transform="translate(${W - 58},56)"><circle cx="0" cy="0" r="18" fill="#ffffff" stroke="#004A99" stroke-width="1.4" /><polygon points="0,-14 -5,4 0,0 5,4" fill="#004A99" /><text x="0" y="13" font-size="8" font-weight="bold" fill="#004A99" text-anchor="middle" font-family="sans-serif">N</text></g>`);
  }

  // Overall dimension strings (use Z span on east/west/section_z views, clamped strictly above title block)
  const tbY = H - 72;
  const dimU1 = isEastWest ? bb.min.z : bb.min.x;
  const dimU2 = isEastWest ? bb.max.z : bb.max.x;
  const dimLabel = `${(dimU2 - dimU1).toFixed(2)} m`;
  const dimLineY = Math.min(tbY - 18, sy(vMin + 0.1));
  const dimX1 = sx(dimU1);
  const dimX2 = sx(dimU2);
  svgParts.push(`<line x1="${dimX1.toFixed(1)}" y1="${dimLineY.toFixed(1)}" x2="${dimX2.toFixed(1)}" y2="${dimLineY.toFixed(1)}" stroke="#004A99" stroke-width="0.9" />`);
  svgParts.push(`<line x1="${dimX1.toFixed(1)}" y1="${(dimLineY - 4).toFixed(1)}" x2="${dimX1.toFixed(1)}" y2="${(dimLineY + 4).toFixed(1)}" stroke="#004A99" stroke-width="0.9" />`);
  svgParts.push(`<line x1="${dimX2.toFixed(1)}" y1="${(dimLineY - 4).toFixed(1)}" x2="${dimX2.toFixed(1)}" y2="${(dimLineY + 4).toFixed(1)}" stroke="#004A99" stroke-width="0.9" />`);
  svgParts.push(`<text x="${((dimX1 + dimX2) * 0.5).toFixed(1)}" y="${Math.min(tbY - 6, dimLineY + 11).toFixed(1)}" font-size="9" fill="#004A99" text-anchor="middle" font-family="monospace" font-weight="bold">${escXml(dimLabel)}</text>`);

  const labels: Record<DrawingSheetKind, { title: string; num: string }> = {
    plan: { title: `FLOOR PLAN — ${storey?.name || 'Level 0'}`, num: 'A-101' },
    section_x: { title: 'LONGITUDINAL SECTION (X-X)', num: 'A-201' },
    section_z: { title: 'CROSS SECTION (Z-Z)', num: 'A-202' },
    elev_south: { title: 'SOUTH ELEVATION', num: 'A-301' },
    elev_north: { title: 'NORTH ELEVATION', num: 'A-302' },
    elev_east: { title: 'EAST ELEVATION', num: 'A-303' },
    elev_west: { title: 'WEST ELEVATION', num: 'A-304' },
  };
  const info = labels[kind];
  const scaleDenom = Math.max(20, Math.round((3779.5 / pxPerM) / 10) * 10);
  const scaleLabel = `1:${scaleDenom}`;

  // Engineering Title Block at bottom
  svgParts.push(`<rect x="18" y="${tbY}" width="${W - 36}" height="54" fill="#f8fafc" stroke="#0f172a" stroke-width="1.2" />`);
  svgParts.push(`<line x1="${W - 320}" y1="${tbY}" x2="${W - 320}" y2="${tbY + 54}" stroke="#0f172a" stroke-width="1" />`);
  svgParts.push(`<line x1="${W - 120}" y1="${tbY}" x2="${W - 120}" y2="${tbY + 54}" stroke="#0f172a" stroke-width="1" />`);
  svgParts.push(`<text x="30" y="${tbY + 20}" font-size="11" font-weight="bold" fill="#004A99" font-family="sans-serif">${escXml(model.metadata.projectName)} — ${escXml(info.title)}</text>`);
  svgParts.push(`<text x="30" y="${tbY + 38}" font-size="9" fill="#475569" font-family="monospace">Elements: ${model.stats.totalElements} · GFA: ${model.stats.totalGrossFloorAreaM2} m² · Concrete: ${model.stats.totalConcreteM3} m³ · Steel: ${model.stats.totalSteelKg} kg</text>`);
  svgParts.push(`<text x="${W - 310}" y="${tbY + 20}" font-size="8.5" fill="#64748b" font-family="sans-serif">DRAWN BY: TENSORA BIM STUDIO</text>`);
  svgParts.push(`<text x="${W - 310}" y="${tbY + 38}" font-size="8.5" fill="#334155" font-family="monospace">DATE: ${new Date().toISOString().split('T')[0]} · SCALE: ${scaleLabel}</text>`);
  svgParts.push(`<text x="${W - 69}" y="${tbY + 33}" font-size="16" font-weight="bold" fill="#004A99" text-anchor="middle" font-family="monospace">${info.num}</text>`);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" height="100%">${svgParts.join('')}</svg>`;

  return {
    title: info.title,
    sheetNumber: info.num,
    scaleLabel,
    svg,
    dxf: dxf.toDxfString(),
  };
}

/**
 * Generates a print-ready A3 multi-sheet HTML pack containing Plan, Sections, and Elevations.
 */
export function generateSheetPackHtml(model: BimModel): string {
  const kinds: DrawingSheetKind[] = ['plan', 'section_x', 'section_z', 'elev_south', 'elev_north', 'elev_east', 'elev_west'];
  const pages = kinds.map((k) => {
    const s = generateBimSheet(model, k, model.storeys[0]?.id);
    return `<section class="sheet">${s.svg}</section>`;
  });
  return `<!doctype html><html><head><meta charset="utf-8" /><title>${escXml(model.metadata.projectName)} — BIM Sheet Set</title>
<style>
  @page { size: A3 landscape; margin: 6mm; }
  body { margin: 0; background: #cbd5e1; font-family: sans-serif; }
  .sheet { background: #fff; margin: 12px auto; max-width: 1120px; padding: 8px; page-break-after: always; box-shadow: 0 2px 12px rgba(0,0,0,0.2); display: flex; align-items: center; justify-content: center; }
  .sheet svg { width: 100%; height: auto; display: block; margin: 0 auto; }
  @media print { body { background: #fff; } .sheet { margin: 0 auto; box-shadow: none; padding: 0; } }
</style></head><body>${pages.join('')}</body></html>`;
}
