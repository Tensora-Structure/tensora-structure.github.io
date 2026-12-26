import React, { useEffect, useState } from 'react';
import DxfWriter from 'dxf-writer';
import { BBSRecord } from '../lib/projectReportEngine';
import { FoundationReport } from '../lib/foundationEngine';
import { getSectionProperties3D } from '../lib/designEngine';
import { AnalysisResults, Frame, Joint, Material, Section } from '../types';

interface DetailingProps {
  joints: Joint[];
  beams: Frame[];
  columns: Frame[];
  steelMembers?: Frame[];
  sections: Section[];
  materials?: Material[];
  results?: AnalysisResults;
  bbsRows: BBSRecord[];
  fdnReport: FoundationReport;
  slabLx: number;
  slabLy: number;
  slabThickness: number;
  footingDepth?: number;
  footingRebarDia?: number;
  clearCoverBeam?: number;
  clearCoverColumn?: number;
}

export const StructuralDetailing: React.FC<DetailingProps> = ({
  joints,
  beams,
  columns,
  steelMembers = [],
  sections,
  materials = [],
  results,
  bbsRows,
  fdnReport,
  slabLx,
  slabLy,
  slabThickness,
  footingDepth = 350,
  footingRebarDia = 12,
  clearCoverBeam = 25,
  clearCoverColumn = 40,
}) => {
  const [selectedMemberType, setSelectedMemberType] = useState<'Column' | 'Beam' | 'Steel' | 'Slab' | 'Foundation'>(
    columns.length === 0 && beams.length === 0 && steelMembers.length > 0 ? 'Steel' : 'Column'
  );
  const [selectedMemberId, setSelectedMemberId] = useState<string>('');

  useEffect(() => {
    if (selectedMemberType === 'Column') {
      if (columns.length > 0 && (!selectedMemberId || !columns.find((c) => c.id === selectedMemberId))) {
        setSelectedMemberId(columns[0].id);
      } else if (columns.length === 0) {
        if (steelMembers.length > 0 && beams.length === 0) {
          setSelectedMemberType('Steel');
        } else {
          setSelectedMemberId('');
        }
      }
    } else if (selectedMemberType === 'Beam') {
      if (beams.length > 0 && (!selectedMemberId || !beams.find((b) => b.id === selectedMemberId))) {
        setSelectedMemberId(beams[0].id);
      } else if (beams.length === 0) {
        setSelectedMemberId('');
      }
    } else if (selectedMemberType === 'Steel') {
      if (steelMembers.length > 0 && (!selectedMemberId || !steelMembers.find((s) => s.id === selectedMemberId))) {
        setSelectedMemberId(steelMembers[0].id);
      } else if (steelMembers.length === 0) {
        setSelectedMemberId('');
      }
    }
  }, [selectedMemberType, columns, beams, steelMembers, selectedMemberId]);

  const getLength = (member: Frame | undefined) => {
    if (!member) return 3;
    const nodeI = joints.find((j) => j.id === member.nodeI);
    const nodeJ = joints.find((j) => j.id === member.nodeJ);
    if (!nodeI || !nodeJ) return 3;
    return Math.hypot(nodeJ.x - nodeI.x, nodeJ.y - nodeI.y, (nodeJ.z || 0) - (nodeI.z || 0));
  };

  const getSection = (sectionId: string) => sections.find((s) => s.id === sectionId) || { width: 0.3, depth: 0.45 };

  const getColumnData = (colId: string) => {
    const col = columns.find((c) => c.id === colId);
    if (!col) return null;
    const sec = getSection(col.sectionId);
    const mainBar = bbsRows.find((r) => r.member.startsWith(`${col.id} (`) && r.member.includes('Column Main'));
    const ties = bbsRows.find((r) => r.member.startsWith(`${col.id} Column Ties`));
    return {
      id: col.id,
      L: parseFloat((getLength(col) * 1000).toFixed(0)),
      B: parseFloat(((sec.width || 0.3) * 1000).toFixed(0)),
      D: parseFloat(((sec.depth || 0.3) * 1000).toFixed(0)),
      cover: clearCoverColumn,
      mainDia: mainBar ? mainBar.dia : 16,
      mainCount: mainBar ? mainBar.barsPerMember : 4,
      tieDia: ties ? ties.dia : 8,
      tieSpacing: ties ? Math.max(50, parseInt(ties.spacingOrCount.replace(/[^0-9]/g, ''), 10) || 150) : 150,
    };
  };

  const getBeamData = (beamId: string) => {
    const beam = beams.find((b) => b.id === beamId);
    if (!beam) return null;
    const sec = getSection(beam.sectionId);
    const topBar = bbsRows.find((r) => r.member.startsWith(`${beam.id} Top Anchor`));
    const botBar = bbsRows.find((r) => r.member.startsWith(`${beam.id} Bottom Main`));
    const stirrup = bbsRows.find((r) => r.member.startsWith(`${beam.id} Shear Stirrups`));
    return {
      id: beam.id,
      L: parseFloat((getLength(beam) * 1000).toFixed(0)),
      B: parseFloat(((sec.width || 0.23) * 1000).toFixed(0)),
      D: parseFloat(((sec.depth || 0.30) * 1000).toFixed(0)),
      cover: clearCoverBeam,
      topDia: topBar ? topBar.dia : 12,
      topCount: topBar ? topBar.barsPerMember : 2,
      botDia: botBar ? botBar.dia : 16,
      botCount: botBar ? botBar.barsPerMember : 3,
      stirrupDia: stirrup ? stirrup.dia : 8,
      stirrupSpacing: stirrup ? Math.max(50, parseInt(stirrup.spacingOrCount.replace(/[^0-9]/g, ''), 10) || 150) : 150,
    };
  };

  const getSteelData = (frameId: string) => {
    const member = steelMembers.find((m) => m.id === frameId);
    if (!member) return null;
    const sec = sections.find((s) => s.id === member.sectionId);
    if (!sec) return null;
    const mat = materials.find((m) => m.id === sec.materialId);
    const props = getSectionProperties3D(sec);
    const L = getLength(member);
    const ff = results?.isAnalyzed ? results.frameForces[member.id] : undefined;
    const design = ff?.design;
    const fy = mat?.f_yield_or_c || 250;
    const fu = mat?.fu || 410;

    // IS 800 Cl. 7.4.3 Base Plate / End Plate fabrication dimensions
    const hMm = Math.round(props.h * 1000);
    const bMm = Math.round(props.b * 1000);
    const twMm = Number((props.tw * 1000).toFixed(1));
    const tfMm = Number((props.tf * 1000).toFixed(1));
    const maxAxialComp = Math.abs(Math.min(0, ff?.minAxial ?? -(ff?.maxAxial || 100)));
    const bpLengthMm = Math.ceil((hMm + 160) / 10) * 10;
    const bpWidthMm = Math.ceil((bMm + 140) / 10) * 10;
    const pedBearingMPa = 0.45 * 25; // M25 pedestal 0.45*fck
    const wBear = Math.min(pedBearingMPa, (maxAxialComp * 1000) / Math.max(1, bpLengthMm * bpWidthMm));
    const aCant = Math.max(50, (bpLengthMm - 0.95 * hMm) / 2);
    const bCant = Math.max(50, (bpWidthMm - 0.80 * bMm) / 2);
    const tBpRaw = Math.sqrt(Math.max(100, (2.5 * wBear * (aCant * aCant - 0.3 * bCant * bCant) * 1.1) / fy));
    const bpThickMm = Math.max(16, Math.ceil((tfMm + 4) / 2) * 2, Math.ceil(tBpRaw / 2) * 2);

    // End plate bolt sizing (M20 / M24 Grade 8.8)
    const maxV = ff?.maxShear ?? 50;
    const maxM = ff?.maxMoment ?? 25;
    const boltDia = maxV > 180 || maxM > 120 ? 24 : 20;
    const endPlateThickMm = Math.max(12, Math.ceil((tfMm + 4) / 2) * 2);
    const boltRows = hMm >= 350 ? 4 : hMm >= 220 ? 3 : 2;
    const weldSizeMm = Math.max(5, Math.min(10, Math.ceil(twMm * 0.8)));

    const steelDensityKgM3 = mat && mat.unitWeight > 10 ? (mat.unitWeight / 78.5) * 7850 : 7850;
    return {
      id: member.id,
      type: member.type,
      L_m: L,
      section: sec,
      props,
      fy,
      fu,
      hMm,
      bMm,
      twMm,
      tfMm,
      unitWeightKgM: Number((props.A * steelDensityKgM3).toFixed(1)),
      paintAreaM2: Number((props.perimeter * L).toFixed(2)),
      steelWeightKg: Number((props.A * L * steelDensityKgM3).toFixed(1)),
      bpLengthMm,
      bpWidthMm,
      bpThickMm,
      boltDia,
      boltRows,
      endPlateThickMm,
      weldSizeMm,
      design,
      ff,
    };
  };

  const fdnCritical = fdnReport.isolated.criticalDesign;
  const footingLenM = fdnReport.selectedType === 'Strip'
    ? (fdnReport.strip.designs[0]?.length || 3.0)
    : fdnReport.selectedType === 'Raft'
      ? fdnReport.raft.length
      : fdnCritical.sideRounded;
  const footingWidM = fdnReport.selectedType === 'Strip'
    ? (fdnReport.strip.designs[0]?.widthProvided || 1.5)
    : fdnReport.selectedType === 'Raft'
      ? fdnReport.raft.width
      : fdnCritical.sideRounded;
  const footingSideM = footingWidM;
  const footingDepthM = (fdnReport.selectedType === 'Raft' ? fdnReport.raft.D_mm : footingDepth) / 1000;
  const footingSpacingMm = fdnReport.selectedType === 'Strip'
    ? (fdnReport.strip.designs[0]?.spacingTransverse || 150)
    : fdnReport.selectedType === 'Raft'
      ? fdnReport.raft.spacingDir1
      : fdnCritical.spacingRounded;

  const exportDxf = () => {
    const dxf = new DxfWriter();
    dxf.setUnits('Meters');

    dxf.addLayer('CONCRETE', 7, 'CONTINUOUS');
    dxf.addLayer('REBAR_MAIN', 1, 'CONTINUOUS');
    dxf.addLayer('REBAR_SHEAR', 3, 'CONTINUOUS');
    dxf.addLayer('TEXT', 2, 'CONTINUOUS');
    dxf.addLayer('DIMS', 8, 'CONTINUOUS');

    let yOffset = 0;

    const drawLabel = (
      x: number,
      y: number,
      text: string,
      height = 0.15,
      align: 'left' | 'center' | 'right' = 'left'
    ) => {
      dxf.setActiveLayer('TEXT');
      dxf.drawText(x, y, height, 0, text, align, 'baseline');
    };

    const drawDim = (x1: number, y1: number, x2: number, y2: number, text: string, offset: number) => {
      dxf.setActiveLayer('DIMS');
      if (Math.abs(x1 - x2) < 0.01) {
        dxf.drawLine(x1, y1, x1 + offset, y1);
        dxf.drawLine(x2, y2, x2 + offset, y2);
        dxf.drawLine(x1 + offset * 0.8, y1, x2 + offset * 0.8, y2);
        drawLabel(x1 + offset * 0.8 + 0.05, (y1 + y2) / 2, text, 0.1, 'left');
      } else {
        dxf.drawLine(x1, y1, x1, y1 + offset);
        dxf.drawLine(x2, y2, x2, y2 + offset);
        dxf.drawLine(x1, y1 + offset * 0.8, x2, y2 + offset * 0.8);
        drawLabel((x1 + x2) / 2, y1 + offset * 0.8 + 0.05, text, 0.1, 'center');
      }
    };

    // COLUMNS
    columns.forEach((col) => {
      const data = getColumnData(col.id);
      if (!data) return;
      const H = Math.max(0.5, data.L / 1000);
      const B = Math.max(0.15, data.B / 1000);
      const D = Math.max(0.15, data.D / 1000);
      const cov = data.cover / 1000;

      drawLabel(0, yOffset, `COLUMN ${data.id} DETAILING (IS 13920 & SP34)`, 0.3);
      yOffset -= 1.0;

      const tieDia = data.tieDia / 1000;
      const mainDia = data.mainDia / 1000;
      const tieOff = cov + tieDia / 2;
      const mainOff = cov + tieDia + mainDia / 2;

      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(0, yOffset - H, D, yOffset);
      dxf.drawLine(-0.5, yOffset, D + 0.5, yOffset);
      dxf.drawLine(-0.5, yOffset - H, D + 0.5, yOffset - H);
      drawLabel(-0.4, yOffset + 0.1, 'FLOOR LEVEL', 0.1);
      drawLabel(-0.4, yOffset - H + 0.1, 'FLOOR LEVEL', 0.1);

      dxf.setActiveLayer('REBAR_MAIN');
      dxf.drawLine(cov, yOffset - H + cov, cov, yOffset + 0.6);
      dxf.drawLine(cov, yOffset - H + cov, cov + 0.2, yOffset - H + cov);
      dxf.drawLine(D - cov, yOffset - H + cov, D - cov, yOffset + 0.6);
      dxf.drawLine(D - cov, yOffset - H + cov, D - cov - 0.2, yOffset - H + cov);

      dxf.drawLine(cov + 0.02, yOffset, cov + 0.02, yOffset + 0.6);
      dxf.drawLine(D - cov - 0.02, yOffset, D - cov - 0.02, yOffset + 0.6);

      dxf.setActiveLayer('REBAR_SHEAR');
      let currY = yOffset - H + 0.1;
      const sp = Math.max(0.05, data.tieSpacing / 1000);
      const L0 = Math.max(D, H / 6, 0.45);
      while (currY <= yOffset - 0.05) {
        const currentSp = (currY < yOffset - H + L0 || currY > yOffset - L0) ? Math.max(0.05, sp * 0.5) : sp;
        dxf.drawLine(cov, currY, D - cov, currY);
        currY += currentSp;
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(D + 0.5, yOffset - H / 2, `${data.mainCount} - Ø${data.mainDia} MAIN BARS (LAP = 50d)`, 0.15);
      drawLabel(D + 0.5, yOffset - H / 2 - 0.2, `Ø${data.tieDia} TIES @ ${data.tieSpacing} c/c (Mid)`, 0.15);
      drawLabel(D + 0.5, yOffset - H / 2 - 0.4, `Ø${data.tieDia} TIES @ ${Math.round(data.tieSpacing / 2)} c/c (Ends L0=${(L0 * 1000).toFixed(0)}mm)`, 0.15);
      drawDim(0, yOffset - H, 0, yOffset, `L = ${data.L} mm`, -0.5);
      drawDim(0, yOffset, D, yOffset, `D = ${data.D} mm`, 0.5);

      const xX = D + 4;
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(xX, yOffset - B, xX + D, yOffset);

      dxf.setActiveLayer('REBAR_SHEAR');
      dxf.drawLine(xX + tieOff, yOffset - tieOff, xX + D - tieOff, yOffset - tieOff);
      dxf.drawLine(xX + D - tieOff, yOffset - tieOff, xX + D - tieOff, yOffset - B + tieOff);
      dxf.drawLine(xX + D - tieOff, yOffset - B + tieOff, xX + tieOff, yOffset - B + tieOff);
      dxf.drawLine(xX + tieOff, yOffset - B + tieOff, xX + tieOff, yOffset - tieOff);
      dxf.drawLine(xX + tieOff, yOffset - tieOff, xX + tieOff + 0.05, yOffset - tieOff - 0.05);
      dxf.drawLine(xX + tieOff, yOffset - tieOff, xX + tieOff + 0.05, yOffset - tieOff - 0.02);

      dxf.setActiveLayer('REBAR_MAIN');
      dxf.drawCircle(xX + mainOff, yOffset - mainOff, mainDia / 2);
      dxf.drawCircle(xX + D - mainOff, yOffset - mainOff, mainDia / 2);
      dxf.drawCircle(xX + mainOff, yOffset - B + mainOff, mainDia / 2);
      dxf.drawCircle(xX + D - mainOff, yOffset - B + mainOff, mainDia / 2);

      if (data.mainCount > 4) {
        const halfExtra = Math.ceil((data.mainCount - 4) / 2);
        const spacingX = (D - 2 * mainOff) / (halfExtra + 1);
        for (let i = 1; i <= halfExtra; i++) {
          dxf.drawCircle(xX + mainOff + i * spacingX, yOffset - mainOff, mainDia / 2);
          dxf.drawCircle(xX + mainOff + i * spacingX, yOffset - B + mainOff, mainDia / 2);
        }
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(xX + D / 2, yOffset - B - 0.4, `CROSS SECTION (${data.D} x ${data.B})`, 0.15, 'center');
      drawLabel(xX + D / 2, yOffset - B - 0.6, `Cover = ${data.cover} mm`, 0.12, 'center');
      drawDim(xX, yOffset - B, xX + D, yOffset - B, `${data.D}`, -0.4);
      drawDim(xX + D, yOffset - B, xX + D, yOffset, `${data.B}`, 0.4);

      yOffset -= H + 2;
    });

    // BEAMS
    beams.forEach((beam) => {
      const data = getBeamData(beam.id);
      if (!data) return;
      const L = Math.max(0.5, data.L / 1000);
      const B = Math.max(0.15, data.B / 1000);
      const D = Math.max(0.15, data.D / 1000);
      const cov = data.cover / 1000;

      drawLabel(0, yOffset, `BEAM ${data.id} DETAILING (IS 13920 & SP34)`, 0.3);
      yOffset -= 1.0;

      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(0, yOffset - D, L, yOffset);
      dxf.drawLine(0, yOffset, 0, yOffset + 0.5);
      dxf.drawLine(L, yOffset, L, yOffset + 0.5);
      dxf.drawLine(0, yOffset - D, 0, yOffset - D - 0.5);
      dxf.drawLine(L, yOffset - D, L, yOffset - D - 0.5);

      dxf.setActiveLayer('REBAR_MAIN');
      const stirrupDia = data.stirrupDia / 1000;
      const topDia = data.topDia / 1000;
      const botDia = data.botDia / 1000;
      const tieOff = cov + stirrupDia / 2;
      const topOff = cov + stirrupDia + topDia / 2;
      const botOff = cov + stirrupDia + botDia / 2;

      dxf.drawLine(topOff, yOffset - topOff, L - topOff, yOffset - topOff);
      dxf.drawLine(topOff, yOffset - topOff - 0.03, 0.3 * L, yOffset - topOff - 0.03);
      dxf.drawLine(L - 0.3 * L, yOffset - topOff - 0.03, L - topOff, yOffset - topOff - 0.03);
      dxf.drawLine(0.3 * L, yOffset - topOff - 0.03, 0.3 * L, yOffset - topOff + 0.05);
      dxf.drawLine(L - 0.3 * L, yOffset - topOff - 0.03, L - 0.3 * L, yOffset - topOff + 0.05);

      dxf.drawLine(botOff, yOffset - D + botOff, L - botOff, yOffset - D + botOff);
      dxf.drawLine(0.15 * L, yOffset - D + botOff + 0.03, 0.85 * L, yOffset - D + botOff + 0.03);
      dxf.drawLine(0.15 * L, yOffset - D + botOff + 0.03, 0.15 * L, yOffset - D + botOff - 0.05);
      dxf.drawLine(0.85 * L, yOffset - D + botOff + 0.03, 0.85 * L, yOffset - D + botOff - 0.05);

      dxf.setActiveLayer('REBAR_SHEAR');
      let currX = tieOff + 0.05;
      const sp = Math.max(0.05, data.stirrupSpacing / 1000);
      const confineZone = 2 * D;
      while (currX < L - tieOff) {
        const currentSp = (currX < confineZone || currX > L - confineZone) ? Math.max(0.05, sp * 0.5) : sp;
        dxf.drawLine(currX, yOffset - D + cov, currX, yOffset - cov);
        currX += currentSp;
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(L / 2, yOffset + 0.3, `${data.topCount} - Ø${data.topDia} TOP CONTINUOUS + EXTRA @ SUPPORTS`, 0.12, 'center');
      drawLabel(L / 2, yOffset - D - 0.4, `${data.botCount} - Ø${data.botDia} BOTTOM CONTINUOUS + EXTRA @ MID`, 0.12, 'center');
      drawLabel(L / 2, yOffset - D / 2, `Ø${data.stirrupDia} STIRRUPS @ ${data.stirrupSpacing} c/c (Mid) & ${Math.round(data.stirrupSpacing / 2)} c/c (Ends)`, 0.12, 'center');

      drawDim(0, yOffset, L, yOffset, `Span L = ${data.L} mm`, 0.8);
      drawDim(0, yOffset - D, 0, yOffset, `${data.D}`, -0.5);
      drawDim(0, yOffset + 0.4, 0.3 * L, yOffset + 0.4, '0.3L', 0.2);
      drawDim(L - 0.3 * L, yOffset + 0.4, L, yOffset + 0.4, '0.3L', 0.2);

      const xX1 = L + 2;
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(xX1, yOffset - D, xX1 + B, yOffset);
      dxf.setActiveLayer('REBAR_SHEAR');
      dxf.drawLine(xX1 + tieOff, yOffset - tieOff, xX1 + B - tieOff, yOffset - tieOff);
      dxf.drawLine(xX1 + B - tieOff, yOffset - tieOff, xX1 + B - tieOff, yOffset - D + tieOff);
      dxf.drawLine(xX1 + B - tieOff, yOffset - D + tieOff, xX1 + tieOff, yOffset - D + tieOff);
      dxf.drawLine(xX1 + tieOff, yOffset - D + tieOff, xX1 + tieOff, yOffset - tieOff);
      dxf.drawLine(xX1 + tieOff, yOffset - tieOff, xX1 + tieOff + 0.05, yOffset - tieOff - 0.05);
      dxf.drawLine(xX1 + tieOff, yOffset - tieOff, xX1 + tieOff + 0.05, yOffset - tieOff - 0.02);

      dxf.setActiveLayer('REBAR_MAIN');
      for (let i = 0; i < data.topCount; i++) {
        const bx = data.topCount === 1 ? B / 2 : topOff + (i * (B - 2 * topOff)) / (data.topCount - 1);
        dxf.drawCircle(xX1 + bx, yOffset - topOff, topDia / 2);
      }
      dxf.drawCircle(xX1 + botOff, yOffset - D + botOff, botDia / 2);
      dxf.drawCircle(xX1 + B - botOff, yOffset - D + botOff, botDia / 2);

      dxf.setActiveLayer('TEXT');
      drawLabel(xX1 + B / 2, yOffset - D - 0.4, 'SEC @ SUPPORT', 0.12, 'center');

      const xX2 = L + 2 + B + 1.5;
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(xX2, yOffset - D, xX2 + B, yOffset);
      dxf.setActiveLayer('REBAR_SHEAR');
      dxf.drawLine(xX2 + tieOff, yOffset - tieOff, xX2 + B - tieOff, yOffset - tieOff);
      dxf.drawLine(xX2 + B - tieOff, yOffset - tieOff, xX2 + B - tieOff, yOffset - D + tieOff);
      dxf.drawLine(xX2 + B - tieOff, yOffset - D + tieOff, xX2 + tieOff, yOffset - D + tieOff);
      dxf.drawLine(xX2 + tieOff, yOffset - D + tieOff, xX2 + tieOff, yOffset - tieOff);
      dxf.drawLine(xX2 + tieOff, yOffset - tieOff, xX2 + tieOff + 0.05, yOffset - tieOff - 0.05);

      dxf.setActiveLayer('REBAR_MAIN');
      dxf.drawCircle(xX2 + topOff, yOffset - topOff, topDia / 2);
      dxf.drawCircle(xX2 + B - topOff, yOffset - topOff, topDia / 2);
      for (let i = 0; i < data.botCount; i++) {
        const bx = data.botCount === 1 ? B / 2 : botOff + (i * (B - 2 * botOff)) / (data.botCount - 1);
        dxf.drawCircle(xX2 + bx, yOffset - D + botOff, botDia / 2);
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(xX2 + B / 2, yOffset - D - 0.4, 'SEC @ MID-SPAN', 0.12, 'center');
      drawLabel((xX1 + xX2 + B) / 2, yOffset - D - 0.7, `(${data.B} x ${data.D})`, 0.12, 'center');
      drawDim(xX1, yOffset - D, xX1 + B, yOffset - D, `${data.B}`, -0.2);

      yOffset -= D + 2.5;
    });

    // SLABS
    drawLabel(0, yOffset, 'TYPICAL SLAB PANEL DETAILING (IS 456 & SP34)', 0.3);
    yOffset -= 1.0;

    const slabD = Math.max(0.08, slabThickness / 1000);
    const drawSlabSection = (span: number, label: string) => {
      const sSpan = Math.max(0.5, span);
      dxf.setActiveLayer('CONCRETE');
      dxf.drawRect(0, yOffset - slabD, sSpan, yOffset);
      dxf.drawLine(0, yOffset - slabD, -0.2, yOffset - slabD - 0.2);
      dxf.drawLine(sSpan, yOffset - slabD, sSpan + 0.2, yOffset - slabD - 0.2);
      dxf.drawLine(0, yOffset, -0.2, yOffset + 0.2);
      dxf.drawLine(sSpan, yOffset, sSpan + 0.2, yOffset + 0.2);

      dxf.setActiveLayer('REBAR_MAIN');
      const sCov = 0.02;
      dxf.drawLine(0.05, yOffset - slabD + sCov, sSpan - 0.05, yOffset - slabD + sCov);
      dxf.drawLine(0.05, yOffset - sCov, 0.2 * sSpan, yOffset - sCov);
      dxf.drawLine(0.2 * sSpan, yOffset - sCov, 0.25 * sSpan, yOffset - slabD + sCov + 0.01);
      dxf.drawLine(0.25 * sSpan, yOffset - slabD + sCov + 0.01, 0.75 * sSpan, yOffset - slabD + sCov + 0.01);
      dxf.drawLine(0.75 * sSpan, yOffset - slabD + sCov + 0.01, 0.8 * sSpan, yOffset - sCov);
      dxf.drawLine(0.8 * sSpan, yOffset - sCov, sSpan - 0.05, yOffset - sCov);
      dxf.drawLine(0.05, yOffset - sCov - 0.01, 0.25 * sSpan, yOffset - sCov - 0.01);
      dxf.drawLine(sSpan - 0.25 * sSpan, yOffset - sCov - 0.01, sSpan - 0.05, yOffset - sCov - 0.01);

      dxf.setActiveLayer('REBAR_SHEAR');
      let currSlabX = 0.1;
      while (currSlabX < sSpan - 0.1) {
        dxf.drawCircle(currSlabX, yOffset - slabD + sCov + 0.02, 0.005);
        if (currSlabX < 0.25 * sSpan || currSlabX > 0.75 * sSpan) {
          dxf.drawCircle(currSlabX, yOffset - sCov - 0.02, 0.005);
        }
        currSlabX += 0.2;
      }

      dxf.setActiveLayer('TEXT');
      drawLabel(sSpan / 2, yOffset + 0.3, label, 0.15, 'center');
      drawDim(0, yOffset - slabD, sSpan, yOffset - slabD, `Span = ${(sSpan * 1000).toFixed(0)} mm`, -0.5);
      drawDim(sSpan, yOffset - slabD, sSpan, yOffset, `${slabThickness}`, 0.4);
      drawDim(0, yOffset + 0.4, 0.25 * sSpan, yOffset + 0.4, 'L/4', 0.2);
      drawDim(sSpan - 0.25 * sSpan, yOffset + 0.4, sSpan, yOffset + 0.4, 'L/4', 0.2);

      yOffset -= slabD + 2.5;
    };

    const shortS = Math.min(slabLx, slabLy);
    const longS = Math.max(slabLx, slabLy);
    drawSlabSection(shortS, 'SECTION ALONG SHORT SPAN (Lx) - MAIN BARS (STRAIGHT & CRANKED)');
    drawSlabSection(longS, `SECTION ALONG LONG SPAN (Ly) - ${longS / Math.max(0.5, shortS) <= 2 ? 'TWO-WAY (MAIN BARS)' : 'ONE-WAY (DISTRIBUTION BARS)'}`);

    // FOUNDATIONS (synchronized with fdnReport)
    drawLabel(0, yOffset, `TYPICAL ${fdnReport.selectedType.toUpperCase()} FOUNDATION DETAILING (SP34)`, 0.3);
    yOffset -= 1.0;

    const fW = Math.max(1.0, footingWidM);
    const fL = Math.max(1.0, footingLenM);
    const fD = Math.max(0.25, footingDepthM);
    const fCov = 0.05;
    const fSp = Math.max(0.075, footingSpacingMm / 1000);
    const colHalf = Math.min(fW * 0.25, Math.max(0.12, fdnCritical.colSizeM / 2));

    dxf.setActiveLayer('DIMS');
    dxf.drawLine(-1.0, yOffset, fW + 1.0, yOffset);
    drawLabel(-0.9, yOffset + 0.1, 'GL');
    yOffset -= 1.5;

    dxf.setActiveLayer('CONCRETE');
    dxf.drawLine(0, yOffset - fD, fW, yOffset - fD);
    dxf.drawLine(0, yOffset - fD, 0, yOffset - fD + 0.15);
    dxf.drawLine(fW, yOffset - fD, fW, yOffset - fD + 0.15);
    dxf.drawLine(0, yOffset - fD + 0.15, fW / 2 - colHalf, yOffset);
    dxf.drawLine(fW, yOffset - fD + 0.15, fW / 2 + colHalf, yOffset);

    dxf.drawLine(fW / 2 - colHalf, yOffset, fW / 2 - colHalf, yOffset + 1.5);
    dxf.drawLine(fW / 2 + colHalf, yOffset, fW / 2 + colHalf, yOffset + 1.5);
    dxf.drawLine(-0.1, yOffset - fD, fW + 0.1, yOffset - fD);
    dxf.drawLine(-0.1, yOffset - fD - 0.1, fW + 0.1, yOffset - fD - 0.1);
    dxf.drawLine(-0.1, yOffset - fD, -0.1, yOffset - fD - 0.1);
    dxf.drawLine(fW + 0.1, yOffset - fD, fW + 0.1, yOffset - fD - 0.1);

    dxf.setActiveLayer('REBAR_MAIN');
    dxf.drawLine(fCov, yOffset - fD + fCov, fW - fCov, yOffset - fD + fCov);
    dxf.drawLine(fCov, yOffset - fD + fCov, fCov, yOffset - fD + fCov + 0.1);
    dxf.drawLine(fW - fCov, yOffset - fD + fCov, fW - fCov, yOffset - fD + fCov + 0.1);

    dxf.setActiveLayer('REBAR_SHEAR');
    let currFx = fCov + 0.05;
    while (currFx < fW - fCov - 0.05) {
      dxf.drawCircle(currFx, yOffset - fD + fCov + 0.015, 0.008);
      currFx += fSp;
    }

    dxf.setActiveLayer('REBAR_MAIN');
    const stOff = Math.max(0.05, colHalf - 0.04);
    dxf.drawLine(fW / 2 - stOff, yOffset + 1.5, fW / 2 - stOff, yOffset - fD + fCov + 0.03);
    dxf.drawLine(fW / 2 - stOff, yOffset - fD + fCov + 0.03, fW / 2 - stOff - 0.3, yOffset - fD + fCov + 0.03);
    dxf.drawLine(fW / 2 + stOff, yOffset + 1.5, fW / 2 + stOff, yOffset - fD + fCov + 0.03);
    dxf.drawLine(fW / 2 + stOff, yOffset - fD + fCov + 0.03, fW / 2 + stOff + 0.3, yOffset - fD + fCov + 0.03);

    let tieY = yOffset;
    while (tieY > yOffset - fD + 0.1) {
      dxf.setActiveLayer('REBAR_SHEAR');
      dxf.drawLine(fW / 2 - stOff, tieY, fW / 2 + stOff, tieY);
      tieY -= 0.15;
    }

    dxf.setActiveLayer('TEXT');
    drawLabel(fW / 2, yOffset - fD - 0.4, 'ELEVATION (CROSS SECTION)', 0.15, 'center');
    drawLabel(fW + 0.3, yOffset - fD / 2 + 0.3, 'STARTER BARS (L-BEND = 300mm)', 0.1);
    drawLabel(fW + 0.3, yOffset - fD / 2, `BOTTOM MESH T${footingRebarDia}@${footingSpacingMm} c/c (BOTH WAYS)`, 0.1);
    drawLabel(fW + 0.3, yOffset - fD - 0.05, '100mm THK PCC (1:3:6)', 0.1);

    drawDim(0, yOffset - fD - 0.1, fW, yOffset - fD - 0.1, `${(fW * 1000).toFixed(0)} mm`, -0.5);
    drawDim(0, yOffset, 0, yOffset - fD, `${(fD * 1000).toFixed(0)} mm`, -0.5);

    const pX = fW + 4.0;
    const planW = fL;
    const planH = fW;
    dxf.setActiveLayer('CONCRETE');
    dxf.drawRect(pX, yOffset - planH, pX + planW, yOffset);
    dxf.drawRect(pX + planW / 2 - colHalf, yOffset - planH / 2 - colHalf, pX + planW / 2 + colHalf, yOffset - planH / 2 + colHalf);

    dxf.setActiveLayer('REBAR_MAIN');
    let planMeshY = fCov + 0.05;
    while (planMeshY < planH - fCov - 0.05) {
      dxf.drawLine(pX + fCov, yOffset - planMeshY, pX + planW - fCov, yOffset - planMeshY);
      planMeshY += fSp;
    }
    let planMeshX = fCov + 0.05;
    while (planMeshX < planW - fCov - 0.05) {
      dxf.drawLine(pX + planMeshX, yOffset - fCov, pX + planMeshX, yOffset - planH + fCov);
      planMeshX += fSp;
    }

    dxf.setActiveLayer('REBAR_SHEAR');
    dxf.drawCircle(pX + planW / 2 - stOff, yOffset - planH / 2 - stOff, 0.015);
    dxf.drawCircle(pX + planW / 2 + stOff, yOffset - planH / 2 - stOff, 0.015);
    dxf.drawCircle(pX + planW / 2 - stOff, yOffset - planH / 2 + stOff, 0.015);
    dxf.drawCircle(pX + planW / 2 + stOff, yOffset - planH / 2 + stOff, 0.015);

    dxf.setActiveLayer('TEXT');
    drawLabel(pX + planW / 2, yOffset - planH - 0.4, 'PLAN VIEW OF FOOTING', 0.15, 'center');
    drawDim(pX, yOffset, pX + planW, yOffset, `L = ${(planW * 1000).toFixed(0)} mm`, 0.5);
    drawDim(pX, yOffset - planH, pX, yOffset, `B = ${(planH * 1000).toFixed(0)} mm`, -0.5);

    // STRUCTURAL STEEL SECTIONS & BASE PLATES (IS 800:2007)
    if (steelMembers.length > 0) {
      dxf.addLayer('STEEL', 5, 'CONTINUOUS');
      dxf.addLayer('BOLTS', 1, 'CONTINUOUS');
      yOffset -= fW + 3.0;
      const seenSecs = new Set<string>();
      steelMembers.forEach((sm) => {
        const sdata = getSteelData(sm.id);
        if (!sdata || seenSecs.has(`${sdata.section.id}-${sdata.type}`)) return;
        seenSecs.add(`${sdata.section.id}-${sdata.type}`);

        drawLabel(0, yOffset, `STEEL FABRICATION DETAIL: ${sdata.section.name} (${sdata.id}, Fe${sdata.fy})`, 0.28);
        yOffset -= 0.7;

        const scaleSec = 2.0; // draw at 2x scale in meters so small web/flanges are clearly visible
        const hh = (sdata.hMm / 1000) * scaleSec;
        const bb = (sdata.bMm / 1000) * scaleSec;
        const ttw = Math.max(0.01, (sdata.twMm / 1000) * scaleSec);
        const ttf = Math.max(0.01, (sdata.tfMm / 1000) * scaleSec);

        dxf.setActiveLayer('STEEL');
        if (sdata.section.shape === 'HollowCirc') {
          dxf.drawCircle(hh / 2, yOffset - hh / 2, hh / 2);
          dxf.drawCircle(hh / 2, yOffset - hh / 2, Math.max(0.01, hh / 2 - ttw));
        } else if (sdata.section.shape === 'HollowRect') {
          dxf.drawRect(0, yOffset - hh, bb, yOffset);
          dxf.drawRect(ttw, yOffset - hh + ttw, bb - ttw, yOffset - ttw);
        } else if (sdata.section.shape === 'Channel') {
          // Web on left + top and bottom flanges
          dxf.drawRect(0, yOffset - hh, ttw, yOffset);
          dxf.drawRect(0, yOffset - ttf, bb, yOffset);
          dxf.drawRect(0, yOffset - hh, bb, yOffset - hh + ttf);
        } else if (sdata.section.shape === 'Angle') {
          // Vertical leg + horizontal leg
          dxf.drawRect(0, yOffset - hh, ttw, yOffset);
          dxf.drawRect(0, yOffset - hh, bb, yOffset - hh + ttf);
        } else if (sdata.section.shape === 'Rectangular') {
          dxf.drawRect(0, yOffset - hh, bb, yOffset);
        } else {
          // I-Shape outline
          dxf.drawRect(0, yOffset - ttf, bb, yOffset);
          dxf.drawRect(0, yOffset - hh, bb, yOffset - hh + ttf);
          dxf.drawRect(bb / 2 - ttw / 2, yOffset - hh + ttf, bb / 2 + ttw / 2, yOffset - ttf);
        }

        // Base plate / End plate alongside section
        const plateX = Math.max(0.6, bb + 0.8);
        const bpW = (sdata.bpWidthMm / 1000) * scaleSec;
        const bpL = (sdata.bpLengthMm / 1000) * scaleSec;
        dxf.setActiveLayer('STEEL');
        dxf.drawRect(plateX, yOffset - bpL, plateX + bpW, yOffset);
        dxf.drawRect(plateX + (bpW - bb) / 2, yOffset - (bpL + hh) / 2, plateX + (bpW + bb) / 2, yOffset - (bpL - hh) / 2);
        dxf.setActiveLayer('BOLTS');
        const boltOffX = bpW * 0.14;
        const boltOffY = bpL * 0.12;
        dxf.drawCircle(plateX + boltOffX, yOffset - boltOffY, 0.025);
        dxf.drawCircle(plateX + bpW - boltOffX, yOffset - boltOffY, 0.025);
        dxf.drawCircle(plateX + boltOffX, yOffset - bpL + boltOffY, 0.025);
        dxf.drawCircle(plateX + bpW - boltOffX, yOffset - bpL + boltOffY, 0.025);

        drawLabel(plateX + bpW + 0.3, yOffset - 0.15, `${sdata.hMm}x${sdata.bMm} mm (${sdata.unitWeightKgM} kg/m)`, 0.12);
        drawLabel(plateX + bpW + 0.3, yOffset - 0.38, `Plate: ${sdata.bpLengthMm}x${sdata.bpWidthMm}x${sdata.bpThickMm} mm thk, 4-M${sdata.boltDia} Gr 8.8`, 0.12);
        drawLabel(plateX + bpW + 0.3, yOffset - 0.61, `Weld: ${sdata.weldSizeMm}mm continuous fillet (E70XX)`, 0.12);

        yOffset -= Math.max(hh, bpL) + 1.2;
      });
    }

    const dxfString = dxf.toDxfString();
    const blob = new Blob([dxfString], { type: 'application/dxf' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'Structural_Detailing_SP34_IS800.dxf';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const currentColumn = selectedMemberType === 'Column' ? getColumnData(selectedMemberId) : null;
  const currentBeam = selectedMemberType === 'Beam' ? getBeamData(selectedMemberId) : null;
  const currentSteel = selectedMemberType === 'Steel' ? getSteelData(selectedMemberId) : null;

  const renderSectionBarsX = (count: number, xStart: number, xEnd: number, yPos: number, r: number) => {
    const n = Math.max(2, count);
    return Array.from({ length: n }).map((_, i) => {
      const cx = n === 1 ? (xStart + xEnd) / 2 : xStart + (i * (xEnd - xStart)) / (n - 1);
      return <circle key={i} cx={cx} cy={yPos} r={r} fill="#1e3a8a" />;
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between bg-white p-3 border border-[#D1D1D1] rounded-sm shadow-sm">
        <div>
          <h3 className="font-bold text-[#004A99] uppercase text-xs">Generative Structural Detailing (IS SP 34 &amp; IS 800)</h3>
          <p className="text-[10px] text-slate-500">True-to-scale RC rebar detailing (IS 456 / SP 34) &amp; structural steel profiles / base-plate connections (IS 800:2007)</p>
        </div>
        <button
          onClick={exportDxf}
          className="px-3 py-1.5 bg-[#004A99] hover:bg-[#003366] text-white text-[10px] font-bold rounded flex items-center gap-1 transition-all cursor-pointer"
        >
          ⬇️ Export All to DXF
        </button>
      </div>

      <div className="flex gap-3 h-[500px]">
        {/* Sidebar */}
        <div className="w-1/4 bg-white border border-[#D1D1D1] rounded-sm flex flex-col">
          <div className="flex border-b border-[#D1D1D1] text-[10px] font-bold">
            <button className={`flex-1 py-2 cursor-pointer ${selectedMemberType === 'Column' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Column')}>RC Col</button>
            <button className={`flex-1 py-2 cursor-pointer ${selectedMemberType === 'Beam' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Beam')}>RC Beam</button>
            <button className={`flex-1 py-2 cursor-pointer ${selectedMemberType === 'Steel' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Steel')}>Steel ({steelMembers.length})</button>
            <button className={`flex-1 py-2 cursor-pointer ${selectedMemberType === 'Slab' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Slab')}>Slabs</button>
            <button className={`flex-1 py-2 cursor-pointer ${selectedMemberType === 'Foundation' ? 'bg-[#F4F8FC] text-[#004A99] border-b-2 border-[#004A99]' : 'text-slate-600 hover:bg-slate-50'}`} onClick={() => setSelectedMemberType('Foundation')}>Footings</button>
          </div>
          <div className="flex-1 overflow-auto p-2 space-y-1">
            {selectedMemberType === 'Column' && columns.map((c) => (
              <button key={c.id} onClick={() => setSelectedMemberId(c.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer ${selectedMemberId === c.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                {c.id} (L={getLength(c).toFixed(1)}m)
              </button>
            ))}
            {selectedMemberType === 'Column' && columns.length === 0 && (
              <p className="text-[10px] text-slate-400 italic p-2">No RC concrete columns in model (switch to Steel tab for structural steel fabrication details).</p>
            )}
            {selectedMemberType === 'Beam' && beams.map((b) => (
              <button key={b.id} onClick={() => setSelectedMemberId(b.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer ${selectedMemberId === b.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                {b.id} (Span={getLength(b).toFixed(1)}m)
              </button>
            ))}
            {selectedMemberType === 'Beam' && beams.length === 0 && (
              <p className="text-[10px] text-slate-400 italic p-2">No RC concrete beams in model.</p>
            )}
            {selectedMemberType === 'Steel' && steelMembers.map((sm) => {
              const sec = sections.find((s) => s.id === sm.sectionId);
              return (
                <button key={sm.id} onClick={() => setSelectedMemberId(sm.id)} className={`w-full text-left px-2 py-1.5 text-[10px] rounded cursor-pointer ${selectedMemberId === sm.id ? 'bg-[#004A99] text-white' : 'hover:bg-slate-100 text-slate-700'}`}>
                  <span className="font-bold">{sm.id}</span> · {sm.type} ({sec?.name || sm.sectionId})
                </button>
              );
            })}
            {selectedMemberType === 'Steel' && steelMembers.length === 0 && (
              <p className="text-[10px] text-slate-400 italic p-2">No structural steel members assigned yet.</p>
            )}
            {selectedMemberType === 'Slab' && (
              <button className="w-full text-left px-2 py-1.5 text-[10px] rounded bg-[#004A99] text-white">
                Typical Slab Panel
              </button>
            )}
            {selectedMemberType === 'Foundation' && (
              <button className="w-full text-left px-2 py-1.5 text-[10px] rounded bg-[#004A99] text-white">
                {fdnReport.selectedType} Foundation
              </button>
            )}
          </div>
        </div>

        {/* Viewer */}
        <div className="flex-1 bg-[#F9F9F9] border border-[#D1D1D1] rounded-sm p-4 flex flex-col relative overflow-auto">
          {selectedMemberType === 'Column' && currentColumn && (
            <div className="h-full flex flex-col items-center justify-center">
              <h4 className="font-bold text-[11px] mb-4 text-[#004A99]">COLUMN {currentColumn.id} - DETAILED ELEVATION & SECTION (SP 34)</h4>
              <div className="flex gap-16 items-center">
                <div className="relative">
                  <svg width="120" height="350" viewBox="0 0 120 350" className="bg-white border border-slate-300 shadow-sm">
                    <rect x="30" y="20" width="60" height="310" fill="none" stroke="#333" strokeWidth="2" />
                    <line x1="38" y1="20" x2="38" y2="330" stroke="#1e3a8a" strokeWidth="3" />
                    <line x1="82" y1="20" x2="82" y2="330" stroke="#1e3a8a" strokeWidth="3" />
                    {(() => {
                      const nTies = Math.max(2, Math.min(25, Math.floor(currentColumn.L / Math.max(50, currentColumn.tieSpacing))));
                      return Array.from({ length: nTies }).map((_, i) => (
                        <line key={i} x1="34" y1={30 + i * (290 / nTies)} x2="86" y2={30 + i * (290 / nTies)} stroke="#1e3a8a" strokeWidth="1.5" />
                      ));
                    })()}
                  </svg>
                  <div className="absolute top-1/2 -right-36 text-[9px] text-slate-700 whitespace-nowrap">
                    <div>{currentColumn.mainCount} - Ø{currentColumn.mainDia} MAIN</div>
                    <div>Ø{currentColumn.tieDia} TIES @ {currentColumn.tieSpacing} c/c</div>
                    <div className="mt-2 font-bold text-slate-500">L = {currentColumn.L} mm</div>
                  </div>
                </div>

                <div className="relative">
                  <svg width="200" height="200" viewBox="0 0 200 200" className="bg-white border border-slate-300 shadow-sm">
                    <rect x="40" y="50" width="120" height="100" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                    <rect x="52" y="62" width="96" height="76" fill="none" stroke="#1e3a8a" strokeWidth="2" />
                    {renderSectionBarsX(Math.ceil(currentColumn.mainCount / 2), 56, 144, 66, 5)}
                    {renderSectionBarsX(Math.floor(currentColumn.mainCount / 2), 56, 144, 134, 5)}
                  </svg>
                  <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 text-[9px] text-slate-700 font-bold whitespace-nowrap">
                    CROSS SECTION ({currentColumn.B} x {currentColumn.D} mm, Cover {currentColumn.cover}mm)
                  </div>
                </div>
              </div>
            </div>
          )}

          {selectedMemberType === 'Beam' && currentBeam && (
            <div className="h-full flex flex-col items-center justify-center w-full">
              <h4 className="font-bold text-[11px] mb-4 text-[#004A99]">BEAM {currentBeam.id} - LONGITUDINAL & CROSS SECTION (SP 34)</h4>
              <div className="w-full flex flex-col items-center gap-8">
                <div className="relative w-full max-w-2xl">
                  <svg width="100%" height="150" viewBox="0 0 600 150" className="bg-white border border-slate-300 shadow-sm" preserveAspectRatio="xMidYMid meet">
                    <rect x="20" y="30" width="560" height="90" fill="none" stroke="#333" strokeWidth="2" />
                    <line x1="25" y1="45" x2="575" y2="45" stroke="#1e3a8a" strokeWidth="2.5" />
                    <line x1="25" y1="48" x2="180" y2="48" stroke="#e11d48" strokeWidth="2" />
                    <line x1="420" y1="48" x2="575" y2="48" stroke="#e11d48" strokeWidth="2" />
                    <line x1="25" y1="105" x2="575" y2="105" stroke="#1e3a8a" strokeWidth="3" />
                    <line x1="90" y1="102" x2="510" y2="102" stroke="#e11d48" strokeWidth="2" />
                    {Array.from({ length: 30 }).map((_, i) => (
                      <line key={i} x1={40 + i * (520 / 29)} y1="40" x2={40 + i * (520 / 29)} y2="110" stroke="#1e3a8a" strokeWidth="1" />
                    ))}
                  </svg>
                  <div className="absolute top-2 left-1/2 -translate-x-1/2 text-[9px] text-slate-700 font-bold bg-white/80 px-2">
                    {currentBeam.topCount} - Ø{currentBeam.topDia} TOP BARS
                  </div>
                  <div className="absolute bottom-2 left-1/2 -translate-x-1/2 text-[9px] text-slate-700 font-bold bg-white/80 px-2">
                    {currentBeam.botCount} - Ø{currentBeam.botDia} BOTTOM BARS
                  </div>
                  <div className="absolute top-1/2 right-2 -translate-y-1/2 text-[9px] text-slate-700 bg-white/80 px-1">
                    Ø{currentBeam.stirrupDia} @ {currentBeam.stirrupSpacing}c/c
                  </div>
                </div>

                <div className="relative">
                  <svg width="150" height="200" viewBox="0 0 150 200" className="bg-white border border-slate-300 shadow-sm">
                    <rect x="35" y="30" width="80" height="140" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                    <rect x="45" y="40" width="60" height="120" fill="none" stroke="#1e3a8a" strokeWidth="2" />
                    {renderSectionBarsX(currentBeam.topCount, 50, 100, 45, 4)}
                    {renderSectionBarsX(currentBeam.botCount, 50, 100, 155, 5)}
                  </svg>
                  <div className="absolute -bottom-6 left-1/2 -translate-x-1/2 text-[9px] text-slate-700 font-bold whitespace-nowrap">
                    SECTION ({currentBeam.B} x {currentBeam.D} mm, Span {(currentBeam.L / 1000).toFixed(2)}m)
                  </div>
                </div>
              </div>
            </div>
          )}

          {selectedMemberType === 'Steel' && currentSteel && (
            <div className="h-full flex flex-col items-center justify-start w-full gap-4 overflow-auto py-2">
              <div className="w-full flex items-center justify-between border-b border-slate-200 pb-2 px-1">
                <div>
                  <h4 className="font-bold text-[11px] text-[#004A99]">
                    {currentSteel.id} ({currentSteel.type.toUpperCase()}) — {currentSteel.section.name} (Fe{currentSteel.fy} / Fu={currentSteel.fu} MPa)
                  </h4>
                  <p className="text-[9px] text-slate-600">
                    L = {currentSteel.L_m.toFixed(2)} m · Unit Wt = {currentSteel.unitWeightKgM} kg/m · Total = {currentSteel.steelWeightKg} kg · Paint Area = {currentSteel.paintAreaM2} m²
                  </p>
                </div>
                {currentSteel.design && (
                  <span className={`px-2 py-0.5 rounded text-[9px] font-bold ${currentSteel.design.status === 'Pass' ? 'bg-emerald-100 text-emerald-800' : 'bg-red-100 text-red-700'}`}>
                    U.C. = {(currentSteel.design.ratio * 100).toFixed(1)}% ({currentSteel.design.status})
                  </span>
                )}
              </div>

              <div className="grid grid-cols-3 gap-4 w-full">
                {/* 1. True-to-Shape Steel Cross Section */}
                <div className="bg-white border border-slate-300 rounded p-2.5 flex flex-col items-center shadow-sm">
                  <h5 className="font-bold text-[10px] mb-1 text-slate-700 uppercase">Cross-Section Profile</h5>
                  <svg width="170" height="190" viewBox="0 0 170 190" className="bg-slate-50 border border-slate-200">
                    {(() => {
                      const scale = Math.min(95 / Math.max(40, currentSteel.bMm), 120 / Math.max(40, currentSteel.hMm));
                      const w = Math.max(24, currentSteel.bMm * scale);
                      const h = Math.max(24, currentSteel.hMm * scale);
                      const tw = Math.max(4, currentSteel.twMm * scale);
                      const tf = Math.max(4, currentSteel.tfMm * scale);
                      const x0 = (170 - w) / 2;
                      const y0 = (170 - h) / 2;
                      const sh = currentSteel.section.shape;
                      if (sh === 'HollowCirc') {
                        const r = h / 2;
                        const ri = Math.max(4, r - tw);
                        return (
                          <>
                            <circle cx="85" cy="85" r={r} fill="#0284c7" fillOpacity="0.25" stroke="#0f172a" strokeWidth="2" />
                            <circle cx="85" cy="85" r={ri} fill="#f8fafc" stroke="#0f172a" strokeWidth="1.5" />
                          </>
                        );
                      }
                      if (sh === 'HollowRect') {
                        return (
                          <>
                            <rect x={x0} y={y0} width={w} height={h} fill="#0284c7" fillOpacity="0.25" stroke="#0f172a" strokeWidth="2" />
                            <rect x={x0 + tw} y={y0 + tw} width={Math.max(6, w - 2 * tw)} height={Math.max(6, h - 2 * tw)} fill="#f8fafc" stroke="#0f172a" strokeWidth="1.5" />
                          </>
                        );
                      }
                      if (sh === 'Channel') {
                        const dPath = `M ${x0} ${y0} H ${x0 + w} V ${y0 + tf} H ${x0 + tw} V ${y0 + h - tf} H ${x0 + w} V ${y0 + h} H ${x0} Z`;
                        return <path d={dPath} fill="#0284c7" fillOpacity="0.3" stroke="#0f172a" strokeWidth="1.8" />;
                      }
                      if (sh === 'Angle') {
                        const dPath = `M ${x0} ${y0} H ${x0 + tw} V ${y0 + h - tf} H ${x0 + w} V ${y0 + h} H ${x0} Z`;
                        return <path d={dPath} fill="#0284c7" fillOpacity="0.3" stroke="#0f172a" strokeWidth="1.8" />;
                      }
                      // Default I-Shape
                      const cx = 85;
                      const dPath = `M ${x0} ${y0} H ${x0 + w} V ${y0 + tf} H ${cx + tw / 2} V ${y0 + h - tf} H ${x0 + w} V ${y0 + h} H ${x0} V ${y0 + h - tf} H ${cx - tw / 2} V ${y0 + tf} H ${x0} Z`;
                      return <path d={dPath} fill="#0284c7" fillOpacity="0.3" stroke="#0f172a" strokeWidth="1.8" />;
                    })()}
                    <text x="85" y="176" fontSize="8.5" fill="#1e293b" textAnchor="middle" fontWeight="bold">
                      {currentSteel.hMm} × {currentSteel.bMm} mm (tw={currentSteel.twMm}, tf={currentSteel.tfMm})
                    </text>
                  </svg>
                  <div className="mt-1.5 text-[8.5px] text-slate-600 text-center space-y-0.5">
                    <div>A = {(currentSteel.props.A * 1e4).toFixed(1)} cm² · Iz = {(currentSteel.props.Iz * 1e8).toFixed(0)} cm⁴</div>
                    {currentSteel.design?.steelDetail && (
                      <div className="font-bold text-[#004A99]">
                        {currentSteel.design.steelDetail.sectionClass} · Curve {currentSteel.design.steelDetail.bucklingClassZ}/{currentSteel.design.steelDetail.bucklingClassY}
                      </div>
                    )}
                  </div>
                </div>

                {/* 2. End-Plate / Shear Connection Detail */}
                <div className="bg-white border border-slate-300 rounded p-2.5 flex flex-col items-center shadow-sm">
                  <h5 className="font-bold text-[10px] mb-1 text-slate-700 uppercase">
                    {currentSteel.type === 'Brace' ? 'Gusset Bolted Splice' : 'Bolted End-Plate Connection'}
                  </h5>
                  <svg width="170" height="190" viewBox="0 0 170 190" className="bg-slate-50 border border-slate-200">
                    {/* Supporting Column */}
                    <rect x="20" y="20" width="28" height="145" fill="#cbd5e1" stroke="#334155" strokeWidth="1.5" />
                    {/* End plate / gusset */}
                    <rect x="48" y="34" width="10" height="115" fill="#3b82f6" fillOpacity="0.45" stroke="#1e3a8a" strokeWidth="1.5" />
                    {/* Incoming steel beam/brace */}
                    <rect x="58" y="45" width="95" height="90" fill="#94a3b8" fillOpacity="0.35" stroke="#0f172a" strokeWidth="1.5" />
                    <line x1="58" y1="56" x2="153" y2="56" stroke="#334155" strokeWidth="1.5" />
                    <line x1="58" y1="124" x2="153" y2="124" stroke="#334155" strokeWidth="1.5" />
                    {/* HSFG Bolts */}
                    {Array.from({ length: currentSteel.boltRows }).map((_, idx) => {
                      const by = 52 + idx * (74 / Math.max(1, currentSteel.boltRows - 1));
                      return (
                        <g key={idx}>
                          <line x1="36" y1={by} x2="66" y2={by} stroke="#dc2626" strokeWidth="2.5" />
                          <rect x="33" y={by - 3} width="4" height="6" fill="#991b1b" />
                          <rect x="64" y={by - 3} width="4" height="6" fill="#991b1b" />
                        </g>
                      );
                    })}
                    {/* Fillet weld callout */}
                    <path d="M 58 45 L 64 45 L 58 39 Z" fill="#f59e0b" />
                    <text x="85" y="176" fontSize="8.5" fill="#1e293b" textAnchor="middle" fontWeight="bold">
                      {currentSteel.boltRows * 2}-M{currentSteel.boltDia} Gr 8.8 HSFG · {currentSteel.endPlateThickMm}mm Plate
                    </text>
                  </svg>
                  <div className="mt-1.5 text-[8.5px] text-slate-600 text-center space-y-0.5">
                    <div>End Plate: {currentSteel.hMm + 40}×{Math.max(currentSteel.bMm + 30, 150)}×{currentSteel.endPlateThickMm} mm</div>
                    <div>Shop/Field Weld: {currentSteel.weldSizeMm} mm E70XX Fillet</div>
                  </div>
                </div>

                {/* 3. Column Base Plate & Anchor Bolts */}
                <div className="bg-white border border-slate-300 rounded p-2.5 flex flex-col items-center shadow-sm">
                  <h5 className="font-bold text-[10px] mb-1 text-slate-700 uppercase">Base Plate &amp; Anchor Plan</h5>
                  <svg width="170" height="190" viewBox="0 0 170 190" className="bg-slate-50 border border-slate-200">
                    {/* Pedestal outline */}
                    <rect x="20" y="20" width="130" height="140" fill="#f1f5f9" stroke="#64748b" strokeWidth="1" strokeDasharray="4,3" />
                    {/* Steel Base Plate */}
                    <rect x="32" y="32" width="106" height="116" fill="#e2e8f0" stroke="#0f172a" strokeWidth="2" />
                    {/* Column footprint */}
                    <rect x="55" y="48" width="60" height="8" fill="#0284c7" stroke="#0f172a" strokeWidth="1" />
                    <rect x="55" y="124" width="60" height="8" fill="#0284c7" stroke="#0f172a" strokeWidth="1" />
                    <rect x="81" y="56" width="8" height="68" fill="#0284c7" stroke="#0f172a" strokeWidth="1" />
                    {/* Anchor bolts */}
                    {[
                      [42, 42],
                      [128, 42],
                      [42, 138],
                      [128, 138],
                    ].map(([cx, cy], idx) => (
                      <g key={idx}>
                        <circle cx={cx} cy={cy} r="5" fill="#dc2626" fillOpacity="0.2" stroke="#dc2626" strokeWidth="1.5" />
                        <circle cx={cx} cy={cy} r="2" fill="#991b1b" />
                      </g>
                    ))}
                    <text x="85" y="176" fontSize="8.5" fill="#1e293b" textAnchor="middle" fontWeight="bold">
                      BP {currentSteel.bpLengthMm}×{currentSteel.bpWidthMm}×{currentSteel.bpThickMm}mm · 4-M{currentSteel.boltDia} Gr 8.8
                    </text>
                  </svg>
                  <div className="mt-1.5 text-[8.5px] text-slate-600 text-center space-y-0.5">
                    <div>Non-Shrink Grout: 25mm under BP (IS 800 Cl. 7.4)</div>
                    <div>Anchor Embedment: L-Hook 450 mm into Pedestal</div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {selectedMemberType === 'Slab' && (
            <div className="h-full flex flex-col items-center justify-center w-full gap-8 overflow-auto py-4">
              <h4 className="font-bold text-[11px] text-[#004A99]">TYPICAL SLAB PANEL DETAILING (IS 456 & SP 34)</h4>
              <div className="w-full flex flex-col items-center">
                <h5 className="font-bold text-[10px] mb-2 text-slate-700">SECTION ALONG SHORT SPAN (Lx = {Math.min(slabLx, slabLy)}m, D = {slabThickness}mm)</h5>
                <svg width="100%" height="150" viewBox="0 0 600 150" className="bg-white border border-slate-300 shadow-sm max-w-2xl" preserveAspectRatio="xMidYMid meet">
                  <rect x="20" y="50" width="560" height="40" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                  <line x1="20" y1="50" x2="20" y2="110" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                  <line x1="580" y1="50" x2="580" y2="110" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                  <line x1="25" y1="80" x2="575" y2="80" stroke="#1e3a8a" strokeWidth="2" />
                  <path d="M 25 60 L 100 60 L 120 80 L 480 80 L 500 60 L 575 60" fill="none" stroke="#e11d48" strokeWidth="2" />
                  {Array.from({ length: 25 }).map((_, i) => (
                    <circle key={i} cx={50 + i * (500 / 24)} cy="76" r="3" fill="#166534" />
                  ))}
                  <text x="250" y="40" fontSize="10" fill="#333" fontWeight="bold">Main Bars (Straight & Cranked Alternately)</text>
                  <text x="250" y="115" fontSize="10" fill="#166534" fontWeight="bold">Distribution Bars (Transverse)</text>
                </svg>
              </div>

              <div className="w-full flex flex-col items-center">
                <h5 className="font-bold text-[10px] mb-2 text-slate-700">
                  SECTION ALONG LONG SPAN (Ly = {Math.max(slabLx, slabLy)}m) {Math.max(slabLx, slabLy) / Math.max(0.5, Math.min(slabLx, slabLy)) <= 2 ? '(Two-Way)' : '(One-Way)'}
                </h5>
                <svg width="100%" height="150" viewBox="0 0 600 150" className="bg-white border border-slate-300 shadow-sm max-w-2xl" preserveAspectRatio="xMidYMid meet">
                  <rect x="20" y="50" width="560" height="40" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                  <line x1="20" y1="50" x2="20" y2="110" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                  <line x1="580" y1="50" x2="580" y2="110" stroke="#333" strokeWidth="3" strokeDasharray="5" />
                  {Math.max(slabLx, slabLy) / Math.max(0.5, Math.min(slabLx, slabLy)) <= 2 ? (
                    <>
                      <line x1="25" y1="76" x2="575" y2="76" stroke="#166534" strokeWidth="2" />
                      <path d="M 25 60 L 100 60 L 120 76 L 480 76 L 500 60 L 575 60" fill="none" stroke="#059669" strokeWidth="2" />
                      {Array.from({ length: 25 }).map((_, i) => (
                        <circle key={i} cx={50 + i * (500 / 24)} cy="80" r="3" fill="#1e3a8a" />
                      ))}
                      <text x="250" y="40" fontSize="10" fill="#166534" fontWeight="bold">Main Bars Ly (Straight & Cranked)</text>
                      <text x="250" y="115" fontSize="10" fill="#1e3a8a" fontWeight="bold">Main Bars Lx (Transverse)</text>
                    </>
                  ) : (
                    <>
                      <line x1="25" y1="80" x2="575" y2="80" stroke="#166534" strokeWidth="2" />
                      {Array.from({ length: 25 }).map((_, i) => (
                        <circle key={i} cx={50 + i * (500 / 24)} cy="76" r="3" fill="#1e3a8a" />
                      ))}
                      <text x="250" y="40" fontSize="10" fill="#166534" fontWeight="bold">Distribution Bars (Straight)</text>
                      <text x="250" y="115" fontSize="10" fill="#1e3a8a" fontWeight="bold">Main Bars Lx (Transverse)</text>
                    </>
                  )}
                </svg>
              </div>
            </div>
          )}

          {selectedMemberType === 'Foundation' && (
            <div className="h-full flex flex-col items-center justify-center w-full gap-8 overflow-auto py-4">
              <h4 className="font-bold text-[11px] text-[#004A99]">
                {fdnReport.selectedType.toUpperCase()} FOUNDATION DETAILING (SP 34) — {(footingLenM * 1000).toFixed(0)}mm × {(footingWidM * 1000).toFixed(0)}mm × {(footingDepthM * 1000).toFixed(0)}mm
              </h4>

              <div className="flex gap-8 items-center justify-center flex-wrap">
                <div className="flex flex-col items-center">
                  <h5 className="font-bold text-[10px] mb-2 text-slate-700">ELEVATION (CROSS SECTION)</h5>
                  <svg width="350" height="250" viewBox="0 0 400 250" className="bg-white border border-slate-300 shadow-sm" preserveAspectRatio="xMidYMid meet">
                    <line x1="20" y1="30" x2="380" y2="30" stroke="#8b5cf6" strokeWidth="1" strokeDasharray="8,8" />
                    <text x="25" y="25" fontSize="10" fill="#8b5cf6">GL (Ground Level)</text>
                    <path d="M 50 200 L 350 200 L 350 170 L 250 120 L 250 30 L 150 30 L 150 120 L 50 170 Z" fill="#f8fafc" stroke="#333" strokeWidth="2" />
                    <line x1="65" y1="185" x2="335" y2="185" stroke="#1e3a8a" strokeWidth="3" />
                    <line x1="65" y1="185" x2="65" y2="165" stroke="#1e3a8a" strokeWidth="3" />
                    <line x1="335" y1="185" x2="335" y2="165" stroke="#1e3a8a" strokeWidth="3" />
                    {Array.from({ length: 15 }).map((_, i) => (
                      <circle key={i} cx={85 + i * 16.4} cy="180" r="3" fill="#1e3a8a" />
                    ))}
                    <path d="M 170 180 L 190 180 L 190 20" fill="none" stroke="#e11d48" strokeWidth="3" />
                    <path d="M 230 180 L 210 180 L 210 20" fill="none" stroke="#e11d48" strokeWidth="3" />
                    <text x="260" y="80" fontSize="10" fill="#e11d48" fontWeight="bold">Column Starter</text>
                    <text x="210" y="225" fontSize="10" fill="#1e3a8a" fontWeight="bold">T{footingRebarDia} @ {footingSpacingMm} c/c (Both ways)</text>
                  </svg>
                </div>

                <div className="flex flex-col items-center">
                  <h5 className="font-bold text-[10px] mb-2 text-slate-700">PLAN VIEW</h5>
                  {(() => {
                    const maxDim = Math.max(footingLenM, footingWidM, 0.1);
                    const rectW = Math.max(60, Math.round((footingLenM / maxDim) * 200));
                    const rectH = Math.max(60, Math.round((footingWidM / maxDim) * 200));
                    const x0 = Math.round((250 - rectW) / 2);
                    const y0 = Math.round((250 - rectH) / 2);
                    const meshCount = 10;
                    return (
                      <svg width="250" height="250" viewBox="0 0 250 250" className="bg-white border border-slate-300 shadow-sm" preserveAspectRatio="xMidYMid meet">
                        <rect x={x0} y={y0} width={rectW} height={rectH} fill="#f8fafc" stroke="#333" strokeWidth="2" />
                        {Array.from({ length: meshCount + 1 }).map((_, i) => (
                          <line key={`x-${i}`} x1={x0 + 8} y1={y0 + 8 + (i * (rectH - 16)) / meshCount} x2={x0 + rectW - 8} y2={y0 + 8 + (i * (rectH - 16)) / meshCount} stroke="#1e3a8a" strokeWidth="1.5" opacity="0.6" />
                        ))}
                        {Array.from({ length: meshCount + 1 }).map((_, i) => (
                          <line key={`y-${i}`} x1={x0 + 8 + (i * (rectW - 16)) / meshCount} y1={y0 + 8} x2={x0 + 8 + (i * (rectW - 16)) / meshCount} y2={y0 + rectH - 8} stroke="#1e3a8a" strokeWidth="1.5" opacity="0.6" />
                        ))}
                        <rect x="105" y="105" width="40" height="40" fill="#e2e8f0" stroke="#333" strokeWidth="2" />
                        <circle cx="111" cy="111" r="2.8" fill="#e11d48" />
                        <circle cx="139" cy="111" r="2.8" fill="#e11d48" />
                        <circle cx="111" cy="139" r="2.8" fill="#e11d48" />
                        <circle cx="139" cy="139" r="2.8" fill="#e11d48" />
                        <text x="125" y="128" fontSize="9" fill="#333" fontWeight="bold" textAnchor="middle">COL</text>
                        <line x1={x0} y1={y0 - 10} x2={x0 + rectW} y2={y0 - 10} stroke="#555" strokeWidth="1" />
                        <line x1={x0} y1={y0 - 15} x2={x0} y2={y0 - 5} stroke="#555" strokeWidth="1" />
                        <line x1={x0 + rectW} y1={y0 - 15} x2={x0 + rectW} y2={y0 - 5} stroke="#555" strokeWidth="1" />
                        <text x="125" y={y0 - 15} fontSize="8" fill="#555" textAnchor="middle">{footingLenM.toFixed(2)} m</text>
                        <line x1={x0 - 10} y1={y0} x2={x0 - 10} y2={y0 + rectH} stroke="#555" strokeWidth="1" />
                        <line x1={x0 - 15} y1={y0} x2={x0 - 5} y2={y0} stroke="#555" strokeWidth="1" />
                        <line x1={x0 - 15} y1={y0 + rectH} x2={x0 - 5} y2={y0 + rectH} stroke="#555" strokeWidth="1" />
                        <text x={Math.max(8, x0 - 18)} y="125" fontSize="8" fill="#555" transform={`rotate(-90 ${Math.max(8, x0 - 18)} 125)`} textAnchor="middle">{footingWidM.toFixed(2)} m</text>
                      </svg>
                    );
                  })()}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
