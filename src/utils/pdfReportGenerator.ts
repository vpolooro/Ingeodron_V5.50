import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Client, Quarry, Zone, Survey, Stockpile } from '../types.ts';
import { formatDateEu, parseDateTimestamp } from './dateUtils.ts';
import { formatEsInt, formatEsNumber } from './numberFormat.ts';
import { getAuthToken } from './stockpilePhotoUtils.ts';
import {
  getSurveyZoneIds,
  getSurveyZones,
  isQuarrySingleZone,
  stockpileMatchesZoneIds,
  surveyHasZone,
  surveyIntersectsZones,
} from './surveyZones.ts';
import { buildZoneComparativeStockpiles } from './stockpileComparison.ts';

export type PdfReportType = 'simple' | 'standard' | 'photographic';

interface GeneratePdfReportOptions {
  client?: Client | null;
  quarry?: Quarry | null;
  zone?: Zone | null;
  zones?: Zone[];
  surveys: Survey[];
  stockpiles?: Stockpile[];
  selectedDates?: string[];
  dateFrom?: string;
  dateTo?: string;
  activeSurvey?: Survey | null;
  filterSummary?: string;
  screenshotDataUrl?: string;
  surveyA?: Survey | null;
  surveyB?: Survey | null;
  reportType?: PdfReportType;
  singleZoneMode?: boolean;
  includeDensity?: boolean;
  includeCosts?: boolean;
}

interface PdfThumbnailAsset {
  dataUrl: string;
  width: number;
  height: number;
}

function hasStockpileMaterialCost(st: Stockpile): boolean {
  return (
    typeof st.costPerTonEur === 'number' &&
    Number.isFinite(st.costPerTonEur) &&
    st.costPerTonEur > 0
  );
}

function getStockpileTotalCostEur(st: Stockpile): number | null {
  if (!hasStockpileMaterialCost(st)) return null;
  return Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur! * 100) / 100;
}

async function loadStockpileThumbnailForPdf(photoUrl: string): Promise<PdfThumbnailAsset | null> {
  if (!photoUrl || typeof window === 'undefined' || typeof document === 'undefined') return null;

  let objectUrlToRevoke: string | null = null;
  try {
    let imgSrc = photoUrl;

    if (!photoUrl.startsWith('data:') && !photoUrl.startsWith('blob:')) {
      const token = getAuthToken();
      const headers: Record<string, string> = {};
      if (token) {
        headers['Authorization'] = `Bearer ${token}`;
      }
      const resp = await fetch(photoUrl, {
        headers,
        credentials: 'include',
      });
      if (!resp.ok) return null;
      const blob = await resp.blob();
      if (!blob || blob.size === 0) return null;
      objectUrlToRevoke = URL.createObjectURL(blob);
      imgSrc = objectUrlToRevoke;
    }

    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      if (!imgSrc.startsWith('data:') && !imgSrc.startsWith('blob:')) {
        el.crossOrigin = 'anonymous';
      }
      const timer = window.setTimeout(() => reject(new Error('Image load timeout')), 5000);
      el.onload = () => {
        window.clearTimeout(timer);
        resolve(el);
      };
      el.onerror = () => {
        window.clearTimeout(timer);
        reject(new Error('Image load error'));
      };
      el.src = imgSrc;
    });

    const natW = img.naturalWidth || img.width || 1;
    const natH = img.naturalHeight || img.height || 1;
    const maxDim = 720;
    const scale = Math.min(1, maxDim / Math.max(natW, natH));
    const targetW = Math.max(1, Math.round(natW * scale));
    const targetH = Math.max(1, Math.round(natH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    return {
      dataUrl: canvas.toDataURL('image/jpeg', 0.85),
      width: targetW,
      height: targetH,
    };
  } catch {
    return null;
  } finally {
    if (objectUrlToRevoke) {
      URL.revokeObjectURL(objectUrlToRevoke);
    }
  }
}

function drawPdfThumbInBox(
  doc: jsPDF,
  thumb: PdfThumbnailAsset,
  boxX: number,
  boxY: number,
  boxW: number,
  boxH: number,
  borderRgb: [number, number, number] = [203, 213, 225],
  bgRgb: [number, number, number] = [255, 255, 255],
  pad = 0.85
): void {
  doc.setFillColor(bgRgb[0], bgRgb[1], bgRgb[2]);
  doc.setDrawColor(borderRgb[0], borderRgb[1], borderRgb[2]);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxX, boxY, boxW, boxH, 1.2, 1.2, 'FD');

  const availW = Math.max(1, boxW - pad * 2);
  const availH = Math.max(1, boxH - pad * 2);
  const scale = Math.min(availW / thumb.width, availH / thumb.height);
  const drawW = thumb.width * scale;
  const drawH = thumb.height * scale;
  const drawX = boxX + (boxW - drawW) / 2;
  const drawY = boxY + (boxH - drawH) / 2;
  try {
    doc.addImage(thumb.dataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
  } catch {
    // Ignore image rendering errors
  }
}

interface ZonePdfAccent {
  primary: [number, number, number];
  tint: [number, number, number];
  border: [number, number, number];
}

const ZONE_PDF_ACCENT_PALETTE: ZonePdfAccent[] = [
  { primary: [3, 105, 161], tint: [224, 242, 254], border: [125, 211, 252] },   // Sky
  { primary: [15, 118, 110], tint: [204, 251, 241], border: [94, 234, 212] },   // Teal
  { primary: [67, 56, 202], tint: [224, 231, 255], border: [165, 180, 252] },   // Indigo
  { primary: [109, 40, 217], tint: [237, 233, 254], border: [196, 181, 253] },  // Violet
  { primary: [190, 18, 60], tint: [255, 228, 230], border: [253, 164, 175] },   // Rose
  { primary: [14, 116, 144], tint: [207, 250, 254], border: [103, 232, 249] },  // Cyan
];

function getZonePdfAccent(index: number): ZonePdfAccent {
  const safeIdx = ((index % ZONE_PDF_ACCENT_PALETTE.length) + ZONE_PDF_ACCENT_PALETTE.length) % ZONE_PDF_ACCENT_PALETTE.length;
  return ZONE_PDF_ACCENT_PALETTE[safeIdx];
}

interface PdfHeaderFlightItem {
  date: string;
  name: string;
}

interface PdfHeaderZoneItem {
  name: string;
  quarryName?: string;
}

/**
 * Draws a boxed subtitle immediately below the main report title:
 *  - Left side: Flight name(s) larger on top, flight date(s) aligned below — without flight code or VUELO prefix
 *  - Right side: Compact Sky tag + smaller per-zone tinted inline pills — without zone codes
 */
function drawFlightAndZonesSubtitle(
  doc: jsPDF,
  opts: {
    startY: number;
    margin: number;
    contentWidth: number;
    pageHeight: number;
    flights: PdfHeaderFlightItem[];
    zones: PdfHeaderZoneItem[];
    scopeBadgeLabel?: string;
    hideZones?: boolean;
  }
): number {
  const { margin, contentWidth, pageHeight, flights, zones, scopeBadgeLabel, hideZones = false } = opts;
  let curY = opts.startY;

  // Deduplicate flights preserving order (date + flight name only, no codes)
  const uniqueFlightsMap = new Map<string, PdfHeaderFlightItem>();
  flights.forEach((f) => {
    const formattedDate = f.date ? formatDateEu(f.date) : 'Sin fecha';
    const cleanName = (f.name || '').trim() || 'Sin vuelo';
    const key = `${formattedDate}|${cleanName.toLowerCase()}`;
    if (!uniqueFlightsMap.has(key)) {
      uniqueFlightsMap.set(key, { date: formattedDate, name: cleanName });
    }
  });
  const uniqueFlights = Array.from(uniqueFlightsMap.values());
  const isSingleFlight = uniqueFlights.length <= 1;

  const onlyFlight = uniqueFlights[0] || {
    date: 'Sin fecha asignada',
    name: 'Sin vuelo seleccionado',
  };
  const uniqueDates = Array.from(new Set(uniqueFlights.map((f) => f.date).filter(Boolean)));
  const flightDatePart = isSingleFlight
    ? onlyFlight.date || 'Sin fecha'
    : uniqueDates.length <= 2
    ? uniqueDates.join(', ')
    : `${uniqueDates[0]} – ${uniqueDates[uniqueDates.length - 1]}`;

  const uniqueFlightNames = Array.from(new Set(uniqueFlights.map((f) => f.name).filter(Boolean)));
  const maxShownFlights = 4;
  const fullFlightNameText = isSingleFlight
    ? onlyFlight.name
    : uniqueFlightNames.length > maxShownFlights
    ? `${uniqueFlightNames.slice(0, maxShownFlights).join(' · ')} (+${
        uniqueFlightNames.length - maxShownFlights
      } más)`
    : uniqueFlightNames.join(' · ');

  const effectiveZones: PdfHeaderZoneItem[] = hideZones
    ? []
    : zones.length > 0
      ? zones
      : [{ name: 'Sin zona asignada' }];

  const boxPadX = 3.5;
  const boxPadTop = 2.4;
  const boxPadBottom = 2.4;
  const innerWidth = contentWidth - boxPadX * 2;

  const badgeH = 3.9;
  const zoneBadgeText = scopeBadgeLabel || (effectiveZones.length === 1 ? 'ZONA' : 'ZONAS');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(5.9);
  const zoneBadgeW = hideZones
    ? 0
    : Math.max(effectiveZones.length === 1 ? 10.5 : 12.2, doc.getTextWidth(zoneBadgeText) + 3.4);
  const badgeGap = 1.6;
  const minCenterGap = 4.5;

  // Measure natural width of the left flight block (larger name on top, date aligned below)
  const flightFontSize = 11.5;
  const dateFontSize = 8.4;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(dateFontSize);
  const dateW = doc.getTextWidth(flightDatePart);
  doc.setFontSize(flightFontSize);
  const flightNameNaturalW = doc.getTextWidth(fullFlightNameText);
  const leftNaturalW = Math.max(dateW, flightNameNaturalW);

  // Measure natural width of each zone chip (smaller compact typography)
  const chipFontSize = 6.9;
  const chipH = 3.9;
  const chipGapX = 1.4;
  const chipGapY = 1.2;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(chipFontSize);

  const measuredChips = effectiveZones.map((z, idx) => {
    const accent = getZonePdfAccent(idx);
    const cleanName = (z.name || 'Sin nombre').trim();
    const rawLabel = z.quarryName?.trim()
      ? `${z.quarryName.trim()} — ${cleanName}`
      : cleanName;
    const labelW = doc.getTextWidth(rawLabel);
    const chipW = Math.max(13, labelW + 5.2); // 1.9 dot center + 1.5 space + 1.8 right pad
    return {
      rawLabel,
      accent,
      chipW,
    };
  });

  const rightSingleLineChipsW =
    measuredChips.reduce((sum, c) => sum + c.chipW, 0) +
    Math.max(0, measuredChips.length - 1) * chipGapX;
  const rightNaturalW = hideZones ? 0 : zoneBadgeW + badgeGap + rightSingleLineChipsW;

  // Decide horizontal space split inside innerWidth so Left (Flight) and Right (Zones) fit side-by-side cleanly
  let leftMaxW: number;
  let rightMaxW: number;

  if (hideZones) {
    leftMaxW = innerWidth;
    rightMaxW = 0;
  } else if (leftNaturalW + minCenterGap + rightNaturalW <= innerWidth) {
    leftMaxW = leftNaturalW;
    rightMaxW = rightNaturalW;
  } else if (effectiveZones.length === 1) {
    const minLeftFloor = Math.min(leftNaturalW, Math.max(dateW + 2, innerWidth * 0.42));
    const availableRight = innerWidth - minLeftFloor - minCenterGap;
    rightMaxW = Math.min(rightNaturalW, Math.max(innerWidth * 0.48, availableRight));
    leftMaxW = innerWidth - rightMaxW - minCenterGap;
  } else {
    const minLeftShare = Math.min(leftNaturalW, innerWidth * 0.46);
    const minRightShare = Math.min(rightNaturalW, innerWidth * 0.50);
    if (minLeftShare + minCenterGap + minRightShare <= innerWidth) {
      rightMaxW = Math.min(rightNaturalW, innerWidth - minLeftShare - minCenterGap);
      leftMaxW = innerWidth - rightMaxW - minCenterGap;
    } else {
      rightMaxW = innerWidth * 0.50;
      leftMaxW = innerWidth - rightMaxW - minCenterGap;
    }
  }

  // Layout Right (Zones) into 1 or more right-aligned rows inside rightMaxW, wrapping long zone names cleanly across lines inside their chip
  interface PositionedChip {
    lines: string[];
    accent: ZonePdfAccent;
    w: number;
    h: number;
    row: number;
  }
  const positionedChips: PositionedChip[] = [];
  let rIdx = 0;
  let curRowUsedW = zoneBadgeW + badgeGap; // First row includes [ZONA]/[ZONAS] badge

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(chipFontSize);
  const chipLineStepMm = (chipFontSize / doc.internal.scaleFactor) * doc.getLineHeightFactor();

  measuredChips.forEach((mc) => {
    const rowLimitW = rightMaxW;
    const chipMaxAllowW = Math.max(18, rowLimitW - (rIdx === 0 ? zoneBadgeW + badgeGap : 0));
    const neededW =
      (curRowUsedW > (rIdx === 0 ? zoneBadgeW + badgeGap : 0) ? chipGapX : 0) +
      Math.min(mc.chipW, chipMaxAllowW);

    if (
      (curRowUsedW + neededW > rowLimitW + 0.1 || (mc.chipW > chipMaxAllowW && curRowUsedW > (rIdx === 0 ? zoneBadgeW + badgeGap : 0))) &&
      positionedChips.some((c) => c.row === rIdx)
    ) {
      rIdx += 1;
      curRowUsedW = 0;
    }

    const rowChipsMaxW = Math.max(18, rIdx === 0 ? rowLimitW - zoneBadgeW - badgeGap : rowLimitW);
    let finalLines: string[];
    let finalW: number;
    if (mc.chipW <= rowChipsMaxW) {
      finalLines = [mc.rawLabel];
      finalW = mc.chipW;
    } else {
      const textMaxW = Math.max(12, rowChipsMaxW - 5.2);
      finalLines = doc.splitTextToSize(mc.rawLabel, textMaxW) as string[];
      if (finalLines.length === 0) finalLines = [mc.rawLabel];
      const maxLineW = Math.max(...finalLines.map((l) => doc.getTextWidth(l)));
      finalW = Math.min(rowChipsMaxW, Math.max(13, maxLineW + 5.2));
    }

    const finalH = chipH + Math.max(0, finalLines.length - 1) * chipLineStepMm;

    curRowUsedW +=
      (curRowUsedW > (rIdx === 0 ? zoneBadgeW + badgeGap : 0) ? chipGapX : 0) + finalW;

    positionedChips.push({
      lines: finalLines,
      accent: mc.accent,
      w: finalW,
      h: finalH,
      row: rIdx,
    });
  });

  const rightRowCount = rIdx + 1;
  const rightRowHeights: number[] = Array.from({ length: rightRowCount }, (_, row) => {
    const rowChips = positionedChips.filter((c) => c.row === row);
    const maxChipH = rowChips.reduce((m, c) => Math.max(m, c.h), chipH);
    return row === 0 ? Math.max(badgeH, maxChipH) : maxChipH;
  });
  const rightTotalH =
    rightRowHeights.reduce((sum, h) => sum + h, 0) + Math.max(0, rightRowCount - 1) * chipGapY;

  // Layout Left (Flight: larger Name on top, Date aligned right below) inside leftMaxW
  const leftTextStartX = margin + boxPadX;
  const leftTextMaxW = Math.max(30, leftMaxW);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(flightFontSize);
  const flightNameLines = (doc.splitTextToSize(fullFlightNameText, leftTextMaxW) as string[]).slice(
    0,
    2
  );

  doc.setFontSize(dateFontSize);
  const flightDateLines = (doc.splitTextToSize(flightDatePart, leftTextMaxW) as string[]).slice(
    0,
    2
  );

  const flightLineH = 4.6;
  const dateLineH = 3.7;
  const dateStartOffsetY = flightNameLines.length * flightLineH + 0.4;
  const leftTotalH = Math.max(
    badgeH,
    dateStartOffsetY + Math.max(1, flightDateLines.length) * dateLineH - 0.3
  );
  const blockBodyH = Math.max(leftTotalH, rightTotalH);
  const boxH = boxPadTop + blockBodyH + boxPadBottom;

  if (curY + boxH > pageHeight - 18) {
    doc.addPage();
    curY = 18;
  }

  // ---- DRAW OUTER SUBTITLE BOX ----
  doc.setFillColor(248, 250, 252); // Slate-50
  doc.setDrawColor(203, 213, 225); // Slate-300
  doc.setLineWidth(0.3);
  doc.roundedRect(margin, curY, contentWidth, boxH, 1.8, 1.8, 'FD');

  const contentStartY = curY + boxPadTop;

  // ---- DRAW LEFT: Larger Flight Name on top, Flight Date aligned beneath ----
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(flightFontSize);
  doc.setTextColor(15, 23, 42); // Slate-900
  if (flightNameLines.length > 0) {
    doc.text(flightNameLines, leftTextStartX, contentStartY + 3.5);
  }

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(dateFontSize);
  doc.setTextColor(180, 83, 9); // Amber-700 for Flight Date
  if (flightDateLines.length > 0) {
    doc.text(flightDateLines, leftTextStartX, contentStartY + 3.5 + dateStartOffsetY);
  }

  // ---- DRAW RIGHT: ZONA / ZONAS or EXPLOTACIÓN (Right-aligned, smaller compact chips) ----
  if (!hideZones && positionedChips.length > 0) {
    const rightEdgeX = margin + contentWidth - boxPadX;
    let rowDrawY = contentStartY + Math.max(0, (blockBodyH - rightTotalH) / 2);

    for (let row = 0; row < rightRowCount; row++) {
      const rowChips = positionedChips.filter((c) => c.row === row);
      const rowH = rightRowHeights[row] || chipH;
      const chipsW =
        rowChips.reduce((sum, c) => sum + c.w, 0) + Math.max(0, rowChips.length - 1) * chipGapX;
      const totalRowW = (row === 0 ? zoneBadgeW + badgeGap : 0) + chipsW;
      let drawX = rightEdgeX - totalRowW;

      if (row === 0) {
        const badgeDrawY = rowDrawY + (rowH - badgeH) / 2;
        doc.setFillColor(224, 242, 254); // Sky-100
        doc.setDrawColor(125, 211, 252); // Sky-300
        doc.setLineWidth(0.22);
        doc.roundedRect(drawX, badgeDrawY, zoneBadgeW, badgeH, 0.9, 0.9, 'FD');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(5.9);
        doc.setTextColor(3, 105, 161); // Sky-700
        doc.text(zoneBadgeText, drawX + zoneBadgeW / 2, badgeDrawY + 2.75, { align: 'center' });
        drawX += zoneBadgeW + badgeGap;
      }

      rowChips.forEach((chip) => {
        const chipDrawY = rowDrawY + (rowH - chip.h) / 2;
        doc.setFillColor(chip.accent.tint[0], chip.accent.tint[1], chip.accent.tint[2]);
        doc.setDrawColor(chip.accent.border[0], chip.accent.border[1], chip.accent.border[2]);
        doc.setLineWidth(0.2);
        doc.roundedRect(drawX, chipDrawY, chip.w, chip.h, 0.9, 0.9, 'FD');

        doc.setFillColor(chip.accent.primary[0], chip.accent.primary[1], chip.accent.primary[2]);
        doc.circle(drawX + 2.0, chipDrawY + chipH / 2, 0.68, 'F');

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(chipFontSize);
        doc.setTextColor(15, 23, 42); // Slate-900
        doc.text(chip.lines, drawX + 3.5, chipDrawY + 2.75);

        drawX += chip.w + chipGapX;
      });

      rowDrawY += rowH + chipGapY;
    }
  }

  return curY + boxH + 4.5;
}

const COLIBRI_LOGO_SVG = `<svg width="384" height="248" viewBox="69 32 96 62" fill="none" xmlns="http://www.w3.org/2000/svg">
  <defs>
    <linearGradient id="wing" x1="71" y1="40" x2="129" y2="56" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1a5fb4" />
      <stop offset="100%" stop-color="#60a5fa" stop-opacity="0.92" />
    </linearGradient>
    <linearGradient id="body" x1="90" y1="56" x2="136" y2="80" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1a5fb4" />
      <stop offset="55%" stop-color="#3b82f6" />
      <stop offset="100%" stop-color="#bfdbfe" />
    </linearGradient>
    <linearGradient id="chest" x1="112" y1="80" x2="144" y2="55" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#dbeafe" />
      <stop offset="50%" stop-color="#60a5fa" />
      <stop offset="100%" stop-color="#1a5fb4" />
    </linearGradient>
    <linearGradient id="head" x1="129" y1="49" x2="150" y2="56" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#93c5fd" />
      <stop offset="50%" stop-color="#2563eb" />
      <stop offset="100%" stop-color="#1e40af" />
    </linearGradient>
    <linearGradient id="tail" x1="96" y1="91" x2="115" y2="69" gradientUnits="userSpaceOnUse">
      <stop offset="0%" stop-color="#1e3a8a" />
      <stop offset="65%" stop-color="#3b82f6" />
      <stop offset="100%" stop-color="#93c5fd" />
    </linearGradient>
  </defs>
  <path d="m 91.909756,34.776259 23.229274,9.697659 -12.14838,3.533256 z" fill="#5898e7" fill-opacity="0.82" stroke="#1e40af" stroke-width="0.25" stroke-linejoin="round" />
  <path d="m 115.13903,44.473918 13.78722,11.171102 -25.9356,-7.637846 z" fill="#5898e7" fill-opacity="0.9" stroke="#1e40af" stroke-width="0.25" stroke-linejoin="round" />
  <path d="M 128.92625,55.64502 71.20638,38.580147 89.519171,55.930688 Z" fill="url(#wing)" stroke="#1e3a8a" stroke-width="0.25" stroke-linejoin="round" />
  <path d="M 89.519169,55.930688 114.44742,69.071391 127.52163,64.86338 Z" fill="url(#body)" stroke="#1e40af" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 89.519169,55.930688 46.699121,-0.210492 -8.69666,9.143184 z" fill="#2563eb" fill-opacity="0.92" stroke="#1e40af" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 135.43646,49.946705 -6.51021,5.698315 15.26066,-0.195455 z" fill="url(#head)" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 135.43646,49.946705 7.15672,-1.262952 7.00638,4.721032 z" fill="#3b82f6" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 135.43646,49.946705 14.1631,3.45808 -3.51822,2.285341 -1.89443,-0.240561 z" fill="#1d4ed8" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 149.59956,53.404786 13.56168,3.478411 -17.0799,-1.053095 z" fill="#9a9996" stroke="#475569" stroke-width="0.25" stroke-linejoin="round" />
  <path d="m 136.21829,55.720196 -2.88675,12.268666 5.17209,-5.081873 7.57771,-7.216863 -1.89443,-0.240561 z" fill="url(#chest)" stroke="#1e40af" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 146.08134,55.690126 2.88674,0.270632 -10.10361,6.735739 z" fill="#60a5fa" stroke="#1e40af" stroke-width="0.2" stroke-linejoin="round" />
  <path d="M 136.21829,55.720196 112.6432,80.618374 133.33154,67.988862 Z" fill="url(#chest)" stroke="#1e40af" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 115.3796,79.024648 7.90847,0.180422 10.04347,-11.216208 z" fill="#93c5fd" stroke="#1d4ed8" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 127.52163,64.86338 -15.08892,4.929699 -1.35316,12.238596 1.56365,-1.413301 z" fill="#1e40af" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 112.43271,69.793079 -12.20853,13.712039 0.0902,5.923841 z" fill="url(#tail)" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 100.31438,89.428959 10.76517,-7.397284 1.35316,-12.238596 z" fill="#2563eb" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <path d="m 100.22418,83.505116 -4.480466,7.667918 4.570666,-1.744075 z" fill="#60a5fa" stroke="#1e3a8a" stroke-width="0.2" stroke-linejoin="round" />
  <ellipse cx="144.80334" cy="53.825768" rx="0.92" ry="0.92" fill="#ffffff" stroke="#0f172a" stroke-width="0.35" />
</svg>`;

async function renderColibriLogoPngDataUrl(): Promise<string | null> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return null;
  try {
    const svgBlob = new Blob([COLIBRI_LOGO_SVG], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        const timer = window.setTimeout(() => reject(new Error('SVG logo timeout')), 1500);
        el.onload = () => {
          window.clearTimeout(timer);
          resolve(el);
        };
        el.onerror = () => {
          window.clearTimeout(timer);
          reject(new Error('SVG logo error'));
        };
        el.src = url;
      });
      const canvas = document.createElement('canvas');
      canvas.width = 384;
      canvas.height = 248;
      const ctx = canvas.getContext('2d');
      if (!ctx) return null;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/png');
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return null;
  }
}

function drawColibriVectorFallback(
  doc: jsPDF,
  x: number,
  y: number,
  width: number,
  height: number
): void {
  const mapPt = (vx: number, vy: number): [number, number] => [
    x + ((vx - 69) / 96) * width,
    y + ((vy - 32) / 62) * height,
  ];
  const tri = (
    p1: [number, number],
    p2: [number, number],
    p3: [number, number],
    rgb: [number, number, number]
  ) => {
    const [x1, y1] = mapPt(p1[0], p1[1]);
    const [x2, y2] = mapPt(p2[0], p2[1]);
    const [x3, y3] = mapPt(p3[0], p3[1]);
    doc.setFillColor(rgb[0], rgb[1], rgb[2]);
    doc.triangle(x1, y1, x2, y2, x3, y3, 'F');
  };

  tri([91.91, 34.78], [115.14, 44.47], [102.99, 48.01], [88, 152, 231]);
  tri([115.14, 44.47], [128.93, 55.65], [102.99, 48.01], [88, 152, 231]);
  tri([128.93, 55.65], [71.21, 38.58], [89.52, 55.93], [59, 130, 246]);
  tri([89.52, 55.93], [114.45, 69.07], [127.52, 64.86], [59, 130, 246]);
  tri([89.52, 55.93], [136.22, 55.72], [127.52, 64.86], [37, 99, 235]);
  tri([135.44, 49.95], [128.93, 55.65], [144.19, 55.45], [37, 99, 235]);
  tri([135.44, 49.95], [142.59, 48.68], [149.6, 53.4], [59, 130, 246]);
  tri([135.44, 49.95], [149.6, 53.4], [146.08, 55.69], [29, 78, 216]);
  tri([149.6, 53.4], [163.16, 56.88], [146.08, 55.69], [154, 153, 150]);
  tri([136.22, 55.72], [133.33, 67.99], [146.08, 55.69], [96, 165, 250]);
  tri([146.08, 55.69], [148.97, 55.96], [138.86, 62.7], [96, 165, 250]);
  tri([136.22, 55.72], [112.64, 80.62], [133.33, 67.99], [147, 197, 253]);
  tri([115.38, 79.02], [123.29, 79.21], [133.33, 67.99], [147, 197, 253]);
  tri([127.52, 64.86], [112.43, 69.79], [111.08, 82.03], [30, 64, 175]);
  tri([112.43, 69.79], [100.22, 83.51], [100.31, 89.43], [59, 130, 246]);
  tri([100.31, 89.43], [111.08, 82.03], [112.43, 69.79], [37, 99, 235]);
  tri([100.22, 83.51], [95.74, 91.17], [100.31, 89.43], [96, 165, 250]);

  const [ex, ey] = mapPt(144.8, 53.83);
  doc.setFillColor(255, 255, 255);
  doc.circle(ex, ey, Math.max(0.22, (0.92 / 96) * width), 'F');
}

function drawHeaderLogoAndContact(
  doc: jsPDF,
  colibriPng: string | null,
  logoX: number,
  logoY: number,
  logoWidth: number
): void {
  const logoHeight = Number(((logoWidth * 62) / 96).toFixed(2));
  if (colibriPng) {
    try {
      doc.addImage(colibriPng, 'PNG', logoX, logoY, logoWidth, logoHeight, undefined, 'FAST');
    } catch {
      drawColibriVectorFallback(doc, logoX, logoY, logoWidth, logoHeight);
    }
  } else {
    drawColibriVectorFallback(doc, logoX, logoY, logoWidth, logoHeight);
  }

  const phoneText = '636 49 95 71';
  const emailText = 'info@ingeodron.es';

  const iconW = 2.1;
  const iconGap = 1.0;
  const textStartX = logoX + iconW + iconGap;
  const textTargetW = Math.max(8, logoWidth - iconW - iconGap);

  // Fit email font size so [icon + gap + emailText] spans logoWidth exactly
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  const emailRefW = Math.max(1, doc.getTextWidth(emailText));
  const contactFontSize = Math.min(8.2, (textTargetW / emailRefW) * 10);

  const phoneY = logoY + logoHeight + 3.4;
  const emailY = phoneY + 3.5;

  // Phone handset icon (white)
  const pX = logoX;
  const pY = phoneY - 1.72;
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(pX + 0.08, pY + 0.05, 0.72, 0.72, 0.18, 0.18, 'F');
  doc.roundedRect(pX + 1.22, pY + 1.15, 0.72, 0.72, 0.18, 0.18, 'F');
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.46);
  doc.line(pX + 0.42, pY + 0.52, pX + 1.52, pY + 1.56);

  // Draw phone number matching remaining width so [icon + phone] == logoWidth
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(contactFontSize);
  doc.setTextColor(255, 255, 255);
  const phoneChars = Array.from(phoneText);
  const phoneCharWidths = phoneChars.map((ch) => doc.getTextWidth(ch));
  const phoneNaturalW = phoneCharWidths.reduce((acc, w) => acc + w, 0);
  const phoneExtraGap =
    phoneChars.length > 1 ? (textTargetW - phoneNaturalW) / (phoneChars.length - 1) : 0;
  let phoneCursorX = textStartX;
  phoneChars.forEach((ch, idx) => {
    doc.text(ch, phoneCursorX, phoneY);
    phoneCursorX += phoneCharWidths[idx] + phoneExtraGap;
  });

  // Mail envelope icon (white)
  const mX = logoX;
  const mY = emailY - 1.48;
  const mH = 1.5;
  doc.setDrawColor(255, 255, 255);
  doc.setLineWidth(0.24);
  doc.roundedRect(mX, mY, iconW, mH, 0.2, 0.2, 'D');
  doc.line(mX + 0.1, mY + 0.14, mX + iconW / 2, mY + mH * 0.58);
  doc.line(mX + iconW / 2, mY + mH * 0.58, mX + iconW - 0.1, mY + 0.14);
  doc.setLineWidth(0.2);

  // Draw email directly after mail icon at exact textTargetW
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(contactFontSize);
  doc.setTextColor(255, 255, 255);
  doc.text(emailText, textStartX, emailY);
}

function computeChartNiceMax(rawMax: number): number {
  if (rawMax <= 0) return 100;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const fraction = rawMax / magnitude;
  let niceFraction = 10;
  if (fraction <= 1) niceFraction = 1;
  else if (fraction <= 1.2) niceFraction = 1.2;
  else if (fraction <= 1.5) niceFraction = 1.5;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 2.5) niceFraction = 2.5;
  else if (fraction <= 3) niceFraction = 3;
  else if (fraction <= 4) niceFraction = 4;
  else if (fraction <= 5) niceFraction = 5;
  else if (fraction <= 6) niceFraction = 6;
  else if (fraction <= 8) niceFraction = 8;
  return niceFraction * magnitude;
}

function formatAxisCompact(value: number): string {
  if (value >= 1000) {
    const k = value / 1000;
    return Number.isInteger(k) ? `${formatEsInt(k)}k` : `${formatEsNumber(k, 1)}k`;
  }
  return formatEsInt(value);
}

function formatBarValueCompact(value: number, compact: boolean): string {
  const rounded = Math.round(value);
  if (compact && rounded >= 10000) {
    return `${formatEsNumber(rounded / 1000, 1)}k`;
  }
  return formatEsInt(rounded);
}

function truncateChartText(text: string, maxLen: number): string {
  const clean = String(text || '').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(1, maxLen - 1))}…`;
}

interface PdfBarChartItem {
  code: string;
  name: string;
  subLabel?: string;
  fillM3: number;
  cutM3: number;
}

function drawStockpilesBarChartSection(
  doc: jsPDF,
  items: PdfBarChartItem[],
  startY: number,
  sectionTitle: string,
  margin: number,
  contentWidth: number,
  pageHeight: number,
  chartSubTitle?: string
): number {
  if (items.length === 0) return startY;

  const maxPerChart = 9;
  const chunks: PdfBarChartItem[][] = [];
  for (let i = 0; i < items.length; i += maxPerChart) {
    chunks.push(items.slice(i, i + maxPerChart));
  }

  let curY = startY;
  const boxH = 77;

  chunks.forEach((chunk, chunkIndex) => {
    const needsTitle = chunkIndex === 0;
    const neededHeight = (needsTitle ? 8 : 0) + boxH + 4;
    if (curY + neededHeight > pageHeight - 14) {
      doc.addPage();
      curY = 18;
    }

    if (needsTitle) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(30, 41, 59);
      doc.text(sectionTitle, margin, curY);
      curY += 3.5;
    }

    // Outer card
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, curY, contentWidth, boxH, 2, 2, 'FD');

    // Card top bar: subtitle + color legend
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    const blockSuffix = chunks.length > 1 ? ` (Bloque ${chunkIndex + 1}/${chunks.length})` : '';
    const baseSubTitle = chartSubTitle || 'Volúmenes comparativos por acopio en m³';
    doc.text(`${baseSubTitle}${blockSuffix}`, margin + 4, curY + 6.0);

    // Legend: Desmonte (rightmost) and Relleno
    const legendRightX = margin + contentWidth - 4;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.0);

    const cutLegendText = 'Desmonte (- m³)';
    const cutTextW = doc.getTextWidth(cutLegendText);
    const cutLabelX = legendRightX - cutTextW;
    doc.setTextColor(185, 28, 28);
    doc.text(cutLegendText, cutLabelX, curY + 6.0);
    doc.setFillColor(239, 68, 68);
    doc.setDrawColor(185, 28, 28);
    doc.roundedRect(cutLabelX - 4.4, curY + 3.2, 3.1, 3.1, 0.5, 0.5, 'FD');

    const fillLegendText = 'Relleno (+ m³)';
    const fillTextW = doc.getTextWidth(fillLegendText);
    const fillLabelX = cutLabelX - 9.5 - fillTextW;
    doc.setTextColor(5, 150, 105);
    doc.text(fillLegendText, fillLabelX, curY + 6.0);
    doc.setFillColor(16, 185, 129);
    doc.setDrawColor(5, 150, 105);
    doc.roundedRect(fillLabelX - 4.4, curY + 3.2, 3.1, 3.1, 0.5, 0.5, 'FD');

    // Plot area
    const plotLeft = margin + 17;
    const plotRight = margin + contentWidth - 4;
    const plotW = plotRight - plotLeft;
    const plotTop = curY + 15.5;
    const plotH = 42;
    const plotBottom = plotTop + plotH;

    const rawMax = chunk.reduce(
      (max, item) => Math.max(max, Math.abs(item.fillM3), Math.abs(item.cutM3)),
      0
    );
    const niceMax = computeChartNiceMax(rawMax);

    // Horizontal gridlines & Y ticks
    const yTicks = [0, 0.25, 0.5, 0.75, 1];
    yTicks.forEach((ratio) => {
      const y = plotBottom - plotH * ratio;
      if (ratio === 0) {
        doc.setDrawColor(100, 116, 139);
        doc.setLineWidth(0.35);
        doc.line(plotLeft, y, plotRight, y);
      } else {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.2);
        const dashStep = 1.6;
        for (let dx = plotLeft; dx < plotRight; dx += dashStep * 2) {
          doc.line(dx, y, Math.min(dx + dashStep, plotRight), y);
        }
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.0);
      doc.setTextColor(100, 116, 139);
      doc.text(formatAxisCompact(niceMax * ratio), plotLeft - 2, y + 1.2, { align: 'right' });
    });

    // Draw paired bars for each item
    const slotW = plotW / chunk.length;
    const pairGap = Math.min(2.2, Math.max(0.9, slotW * 0.06));
    const barW = Math.min(9.5, Math.max(3.2, (slotW * 0.64 - pairGap) / 2));
    const useCompactLabels = chunk.length >= 6;

    chunk.forEach((item, idx) => {
      const centerX = plotLeft + slotW * idx + slotW / 2;
      const fillVal = Math.abs(item.fillM3 || 0);
      const cutVal = Math.abs(item.cutM3 || 0);

      const fillBarX = centerX - pairGap / 2 - barW;
      const cutBarX = centerX + pairGap / 2;

      const fillBarH = fillVal > 0 ? Math.max(1.2, (fillVal / niceMax) * plotH) : 0.4;
      const cutBarH = cutVal > 0 ? Math.max(1.2, (cutVal / niceMax) * plotH) : 0.4;

      const fillBarY = plotBottom - fillBarH;
      const cutBarY = plotBottom - cutBarH;

      // Relleno bar (emerald green)
      doc.setFillColor(16, 185, 129);
      doc.setDrawColor(5, 150, 105);
      doc.setLineWidth(0.25);
      doc.rect(fillBarX, fillBarY, barW, fillBarH, 'FD');

      // Desmonte bar (crimson red)
      doc.setFillColor(239, 68, 68);
      doc.setDrawColor(185, 28, 28);
      doc.setLineWidth(0.25);
      doc.rect(cutBarX, cutBarY, barW, cutBarH, 'FD');

      // Value labels above bars (staggered slightly if heights are close on narrow slots)
      const labelsClose = Math.abs(fillBarY - cutBarY) < 3.8 && slotW < 30;
      const fillLabelY = Math.max(curY + 11.2, fillBarY - 1.3);
      const cutLabelY = Math.max(curY + 11.2, labelsClose ? cutBarY - 4.6 : cutBarY - 1.3);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(chunk.length > 7 ? 6.2 : 6.8);

      doc.setTextColor(5, 150, 105);
      doc.text(
        formatBarValueCompact(fillVal, useCompactLabels),
        fillBarX + barW / 2,
        fillLabelY,
        { align: 'center' }
      );

      doc.setTextColor(185, 28, 28);
      doc.text(
        formatBarValueCompact(cutVal, useCompactLabels),
        cutBarX + barW / 2,
        cutLabelY,
        { align: 'center' }
      );

      // X-axis Material / Code (primary label)
      const maxCodeChars = chunk.length > 7 ? 10 : 14;
      const maxNameChars = chunk.length > 7 ? 10 : 15;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.4);
      doc.setTextColor(15, 23, 42);
      doc.text(truncateChartText(item.code || '-', maxCodeChars), centerX, plotBottom + 4.8, {
        align: 'center',
      });

      // X-axis Name
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.7);
      doc.setTextColor(71, 85, 105);
      doc.text(truncateChartText(item.name, maxNameChars), centerX, plotBottom + 8.6, {
        align: 'center',
      });

      if (item.subLabel) {
        doc.setFontSize(6.2);
        doc.setTextColor(100, 116, 139);
        doc.text(truncateChartText(item.subLabel, maxNameChars), centerX, plotBottom + 12.2, {
          align: 'center',
        });
      }
    });

    curY += boxH + 4;
  });

  return curY + 1;
}

const FLIGHT_COMPARISON_PALETTE: Array<{
  fill: [number, number, number];
  border: [number, number, number];
}> = [
  { fill: [2, 132, 199], border: [3, 105, 161] }, // Sky-600
  { fill: [217, 119, 6], border: [180, 83, 9] }, // Amber-600
  { fill: [5, 150, 105], border: [4, 120, 87] }, // Emerald-600
  { fill: [124, 58, 237], border: [109, 40, 217] }, // Violet-600
  { fill: [225, 29, 72], border: [190, 18, 60] }, // Rose-600
  { fill: [13, 148, 136], border: [15, 118, 110] }, // Teal-600
  { fill: [79, 70, 229], border: [67, 56, 202] }, // Indigo-600
];

function formatSignedNumber(val: number, decimals = 0): string {
  const prefix = val > 0 ? '+' : '';
  return `${prefix}${formatEsNumber(val, decimals)}`;
}

interface PdfMultiFlightSeriesMeta {
  label: string;
  subLabel?: string;
}

interface PdfMultiFlightBarItem {
  name: string;
  subLabel?: string;
  values: Array<number | null>;
}

function drawMultiFlightComparisonBarChartSection(
  doc: jsPDF,
  items: PdfMultiFlightBarItem[],
  seriesMeta: PdfMultiFlightSeriesMeta[],
  startY: number,
  sectionTitle: string,
  margin: number,
  contentWidth: number,
  pageHeight: number,
  chartSubTitle?: string
): number {
  if (items.length === 0 || seriesMeta.length === 0) return startY;

  const seriesCount = seriesMeta.length;
  const maxPerChart =
    seriesCount <= 2 ? 7 : seriesCount === 3 ? 5 : seriesCount === 4 ? 4 : seriesCount <= 6 ? 3 : 2;

  const chunks: PdfMultiFlightBarItem[][] = [];
  for (let i = 0; i < items.length; i += maxPerChart) {
    chunks.push(items.slice(i, i + maxPerChart));
  }

  let curY = startY;
  const legendRowsNeeded = seriesCount > 3 ? 2 : 1;
  const headerAreaH = legendRowsNeeded === 2 ? 19.5 : 14.5;
  const plotH = 40;
  const footerAreaH = 16.5;
  const boxH = headerAreaH + plotH + footerAreaH;

  chunks.forEach((chunk, chunkIndex) => {
    const needsTitle = chunkIndex === 0;
    const neededHeight = (needsTitle ? 8 : 0) + boxH + 4;
    if (curY + neededHeight > pageHeight - 14) {
      doc.addPage();
      curY = 18;
    }

    if (needsTitle) {
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(30, 41, 59);
      doc.text(sectionTitle, margin, curY);
      curY += 3.5;
    }

    // Card background
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(margin, curY, contentWidth, boxH, 2, 2, 'FD');

    // Subtitle
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(51, 65, 85);
    const blockSuffix = chunks.length > 1 ? ` (Bloque ${chunkIndex + 1}/${chunks.length})` : '';
    doc.text(
      `${chartSubTitle || 'Comparativa de Volumen Neto (m³) por vuelo'}${blockSuffix}`,
      margin + 4,
      curY + 5.8
    );

    // Multi-flight color legend (wrapped cleanly into 1 or 2 rows)
    const legendStartX = margin + 4;
    const legendMaxX = margin + contentWidth - 4;
    let lx = legendStartX;
    let ly = curY + 10.6;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.4);

    seriesMeta.forEach((meta, sIdx) => {
      const palette = FLIGHT_COMPARISON_PALETTE[sIdx % FLIGHT_COMPARISON_PALETTE.length];
      const labelText = meta.subLabel ? `${meta.label} (${meta.subLabel})` : meta.label;
      const itemW = 4.6 + doc.getTextWidth(labelText) + 5.5;
      if (lx + itemW > legendMaxX && lx > legendStartX) {
        lx = legendStartX;
        ly += 4.9;
      }
      doc.setFillColor(palette.fill[0], palette.fill[1], palette.fill[2]);
      doc.setDrawColor(palette.border[0], palette.border[1], palette.border[2]);
      doc.roundedRect(lx, ly - 2.6, 3.0, 3.0, 0.5, 0.5, 'FD');

      doc.setTextColor(30, 41, 59);
      doc.text(labelText, lx + 4.2, ly);
      lx += itemW;
    });

    // Plot bounds
    const plotLeft = margin + 17.5;
    const plotRight = margin + contentWidth - 4;
    const plotW = plotRight - plotLeft;
    const plotTop = curY + headerAreaH;
    const plotBottom = plotTop + plotH;

    let rawMax = 0;
    let rawMin = 0;
    chunk.forEach((item) => {
      item.values.forEach((v) => {
        if (v !== null && Number.isFinite(v)) {
          if (v > rawMax) rawMax = v;
          if (v < rawMin) rawMin = v;
        }
      });
    });

    const hasNegative = rawMin < -0.01;
    const niceMax = computeChartNiceMax(Math.max(rawMax, hasNegative ? 0 : 10));
    const niceMin = hasNegative ? -computeChartNiceMax(Math.abs(rawMin)) : 0;
    const valueRange = Math.max(1, niceMax - niceMin);
    const valueToY = (val: number) => plotBottom - ((val - niceMin) / valueRange) * plotH;
    const zeroY = valueToY(0);

    // Y gridlines
    const tickValues = hasNegative
      ? [niceMin, niceMin / 2, 0, niceMax / 2, niceMax]
      : [0, niceMax * 0.25, niceMax * 0.5, niceMax * 0.75, niceMax];

    tickValues.forEach((tickVal) => {
      const y = valueToY(tickVal);
      const isZero = Math.abs(tickVal) < 0.001;
      if (isZero) {
        doc.setDrawColor(100, 116, 139);
        doc.setLineWidth(0.35);
        doc.line(plotLeft, y, plotRight, y);
      } else {
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.2);
        const dashStep = 1.6;
        for (let dx = plotLeft; dx < plotRight; dx += dashStep * 2) {
          doc.line(dx, y, Math.min(dx + dashStep, plotRight), y);
        }
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      const tickLabel =
        tickVal < 0 ? `-${formatAxisCompact(Math.abs(tickVal))}` : formatAxisCompact(tickVal);
      doc.text(tickLabel, plotLeft - 2, y + 1.2, { align: 'right' });
    });

    // Grouped bars per item
    const slotW = plotW / chunk.length;
    const innerPad = Math.max(3, slotW * 0.14);
    const groupW = Math.max(6, slotW - innerPad * 2);
    const barGap = Math.min(1.6, Math.max(0.5, groupW * 0.05));
    const barW = Math.min(10, Math.max(2.2, (groupW - barGap * (seriesCount - 1)) / seriesCount));
    const totalBarsW = barW * seriesCount + barGap * (seriesCount - 1);
    const useCompactLabels = chunk.length >= 4 || seriesCount >= 3;

    chunk.forEach((item, idx) => {
      const centerX = plotLeft + slotW * idx + slotW / 2;
      const groupStartX = centerX - totalBarsW / 2;

      let prevLabelY: number | null = null;

      item.values.forEach((rawVal, sIdx) => {
        if (rawVal === null || !Number.isFinite(rawVal)) {
          prevLabelY = null;
          return;
        }
        const palette = FLIGHT_COMPARISON_PALETTE[sIdx % FLIGHT_COMPARISON_PALETTE.length];
        const barX = groupStartX + sIdx * (barW + barGap);
        const valY = valueToY(rawVal);

        const rectY = rawVal >= 0 ? valY : zeroY;
        const rectH = Math.max(0.8, Math.abs(valY - zeroY));

        doc.setFillColor(palette.fill[0], palette.fill[1], palette.fill[2]);
        doc.setDrawColor(palette.border[0], palette.border[1], palette.border[2]);
        doc.setLineWidth(0.22);
        doc.rect(barX, rectY, barW, rectH, 'FD');

        // Value label above positive bar (or below negative bar)
        const baseLabelY =
          rawVal >= 0
            ? Math.max(plotTop - 1.2, rectY - 1.1)
            : Math.min(plotBottom + 2.4, rectY + rectH + 2.6);

        let labelY = baseLabelY;
        if (prevLabelY !== null && Math.abs(labelY - prevLabelY) < 3.4) {
          labelY = rawVal >= 0 ? Math.max(plotTop - 1.5, labelY - 3.2) : labelY + 3.2;
        }
        prevLabelY = labelY;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(seriesCount >= 4 || chunk.length >= 6 ? 5.8 : 6.4);
        doc.setTextColor(palette.border[0], palette.border[1], palette.border[2]);
        const formattedVal =
          rawVal < 0
            ? `-${formatBarValueCompact(Math.abs(rawVal), useCompactLabels)}`
            : formatBarValueCompact(rawVal, useCompactLabels);
        doc.text(formattedVal, barX + barW / 2, labelY, { align: 'center' });
      });

      // X-axis group label
      const maxChars = chunk.length >= 6 ? 11 : chunk.length >= 4 ? 15 : 20;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(15, 23, 42);
      doc.text(truncateChartText(item.name, maxChars), centerX, plotBottom + 5.0, {
        align: 'center',
      });

      if (item.subLabel) {
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.4);
        doc.setTextColor(71, 85, 105);
        doc.text(truncateChartText(item.subLabel, maxChars + 2), centerX, plotBottom + 8.8, {
          align: 'center',
        });
      }
    });

    curY += boxH + 4;
  });

  return curY + 1;
}

/**
 * Generates an official technical volumetric calculation report (PDF)
 * conforming to collegiate surveying standards and INGEODRON brand design.
 * Supports single-zone or multi-zone ("todos los acopios") and multiple flight dates.
 */
export interface PdfReportResult {
  fileName: string;
  blob: Blob;
}

export async function generateZonePdfReport({
  client,
  quarry,
  zone,
  zones,
  surveys,
  stockpiles,
  selectedDates,
  dateFrom,
  dateTo,
  activeSurvey,
  screenshotDataUrl,
  surveyA,
  surveyB,
  reportType = 'simple',
  singleZoneMode,
  includeDensity = true,
  includeCosts = true,
}: GeneratePdfReportOptions): Promise<PdfReportResult> {
  const targetZones = zones && zones.length > 0 ? zones : zone ? [zone] : [];
  if (targetZones.length === 0) {
    throw new Error('No hay zonas ni datos visibles según los filtros seleccionados para generar el informe.');
  }

  const isMultiZone = targetZones.length > 1;
  const isSingleZoneQuarry =
    !isMultiZone && (Boolean(singleZoneMode) || isQuarrySingleZone(quarry, targetZones));
  const primaryZone = targetZones[0];
  const zoneIdSet = new Set<number>(targetZones.map((z) => z.id));

  const selectedDateSet =
    selectedDates && selectedDates.length > 0 ? new Set(selectedDates) : null;

  // Filter surveys strictly to target zones (and optional dates/range), sorted chronologically
  const filteredSurveys = surveys
    .filter((s) => {
      if (!surveyIntersectsZones(s, zoneIdSet)) return false;
      if (selectedDateSet && !selectedDateSet.has(s.surveyDate)) return false;
      if (!selectedDateSet) {
        if (dateFrom && s.surveyDate < dateFrom) return false;
        if (dateTo && s.surveyDate > dateTo) return false;
      }
      return true;
    })
    .sort((a, b) => a.surveyDate.localeCompare(b.surveyDate) || a.id - b.id);

  const includedDates = Array.from(
    new Set(
      filteredSurveys.length > 0
        ? filteredSurveys.map((s) => s.surveyDate)
        : activeSurvey?.surveyDate
        ? [activeSurvey.surveyDate]
        : []
    )
  ).sort();

  const filteredSurveyById = new Map<number, Survey>(filteredSurveys.map((s) => [s.id, s]));
  const filteredStockpiles = (stockpiles || []).filter((st) => {
    const survey = filteredSurveyById.get(st.surveyId);
    if (!survey) return false;
    return stockpileMatchesZoneIds(st, survey, zoneIdSet);
  });
  const isSimple = reportType === 'simple';
  const isPhotographic = reportType === 'photographic';

  const thumbMap = new Map<string, PdfThumbnailAsset>();
  if (isPhotographic) {
    const candidatePhotoUrls: string[] = [
      ...filteredStockpiles.map((st) => (st.photoUrl || '').trim()),
      ...targetZones.map((z) => (z.photoUrl || '').trim()),
      ...filteredSurveys.flatMap((s) => [
        (s.photoUrl || '').trim(),
        ...Object.values(s.zonePhotos || {}).map((zp) => (zp?.photoUrl || '').trim()),
      ]),
    ];
    if (activeSurvey) {
      candidatePhotoUrls.push((activeSurvey.photoUrl || '').trim());
      Object.values(activeSurvey.zonePhotos || {}).forEach((zp) => {
        candidatePhotoUrls.push((zp?.photoUrl || '').trim());
      });
    }
    const uniquePhotoUrls = Array.from(new Set(candidatePhotoUrls.filter(Boolean)));
    if (uniquePhotoUrls.length > 0) {
      const loadedThumbs = await Promise.all(
        uniquePhotoUrls.map(async (url) => ({
          url,
          asset: await loadStockpileThumbnailForPdf(url),
        }))
      );
      loadedThumbs.forEach(({ url, asset }) => {
        if (asset) {
          thumbMap.set(url, asset);
        }
      });
    }
  }

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;

  const currentSurvey = activeSurvey || filteredSurveys[filteredSurveys.length - 1];
  const uniqueFlightByCode = new Map<string, Survey>();
  filteredSurveys.forEach((s) => {
    const codeKey = s.flightCode?.trim();
    if (!codeKey) return;
    const prev = uniqueFlightByCode.get(codeKey);
    if (!prev || (!prev.notes?.trim() && s.notes?.trim())) {
      uniqueFlightByCode.set(codeKey, s);
    }
  });
  if (uniqueFlightByCode.size === 0 && currentSurvey?.flightCode?.trim()) {
    uniqueFlightByCode.set(currentSurvey.flightCode.trim(), currentSurvey);
  }
  const uniqueFlightCodes = Array.from(uniqueFlightByCode.keys());
  const uniqueFlightEntries = Array.from(uniqueFlightByCode.values());

  const getFlightDisplayName = (s?: Survey | null): string => {
    const title = s?.notes?.trim();
    if (title) return title;
    return s?.flightCode?.trim() || 'Sin vuelo';
  };

  const formatFlightEntryWithDatePrefix = (s?: Survey | null): string => {
    if (!s) return 'Sin vuelo seleccionado';
    const name = getFlightDisplayName(s);
    const dateStr = s.surveyDate ? formatDateEu(s.surveyDate) : '';
    if (!dateStr) return name;
    if (name.startsWith(`${dateStr} `)) return name;
    return `${dateStr} ${name}`;
  };

  const activeFlightLabel =
    uniqueFlightEntries.length === 0
      ? 'Sin vuelo seleccionado'
      : uniqueFlightEntries.map(formatFlightEntryWithDatePrefix).join('\n');

  const uniqueDroneModels = Array.from(
    new Set(
      (filteredSurveys.length > 0 ? filteredSurveys : currentSurvey ? [currentSurvey] : [])
        .map((s) => s.droneModel?.trim())
        .filter((v): v is string => Boolean(v))
    )
  );
  const droneModelLabel =
    uniqueDroneModels.length > 0 ? uniqueDroneModels.join(', ') : 'N/D';

  const uniqueOperators = Array.from(
    new Set(
      (filteredSurveys.length > 0 ? filteredSurveys : currentSurvey ? [currentSurvey] : [])
        .map((s) => s.operator?.trim())
        .filter((v): v is string => Boolean(v))
    )
  );
  const droneOperatorLabel =
    uniqueOperators.length > 0 ? uniqueOperators.join(', ') : 'INGEDRON';

  const scopeCode =
    isMultiZone || isSingleZoneQuarry ? quarry?.code || 'EXP' : primaryZone.code || 'ZN';
  const reportCode = `ING-CUB-${scopeCode}-${new Date().getFullYear()}${String(
    new Date().getMonth() + 1
  ).padStart(2, '0')}`;
  const generationDate = formatDateEu(new Date());

  const formattedIncludedDates = includedDates.map((d) => formatDateEu(d));
  const datesSummaryLabel =
    formattedIncludedDates.length === 0
      ? 'Sin fecha asignada'
      : formattedIncludedDates.length <= 2
      ? formattedIncludedDates.join(', ')
      : `${formattedIncludedDates[0]} - ${formattedIncludedDates[formattedIncludedDates.length - 1]}`;

  // Per-zone breakdown computed from the active flight surveys & their stockpiles
  const zoneSectionsData = targetZones.map((z) => {
    const zSurveys = filteredSurveys.filter((s) => surveyHasZone(s, z.id));
    const zSurveyIdSet = new Set(zSurveys.map((s) => s.id));
    const zStockpiles = filteredStockpiles.filter(
      (st) => zSurveyIdSet.has(st.surveyId) && (!st.zoneId || st.zoneId === z.id)
    );
    const latest = zSurveys[zSurveys.length - 1];

    const fill =
      zStockpiles.length > 0
        ? zStockpiles.reduce((acc, st) => acc + (st.fillVolumeM3 || 0), 0)
        : zSurveys.reduce((acc, s) => acc + (s.fillVolumeM3 || 0), 0);
    const cut =
      zStockpiles.length > 0
        ? zStockpiles.reduce((acc, st) => acc + (st.cutVolumeM3 || 0), 0)
        : zSurveys.reduce((acc, s) => acc + (s.cutVolumeM3 || 0), 0);
    const net =
      zStockpiles.length > 0
        ? zStockpiles.reduce((acc, st) => acc + (st.netVolumeM3 || 0), 0)
        : zSurveys.reduce((acc, s) => acc + (s.netVolumeM3 || 0), 0);
    const defaultDens = zStockpiles[0]?.densityTonM3 || 1.68;
    const tons =
      zStockpiles.length > 0
        ? Math.round(zStockpiles.reduce((acc, st) => acc + (st.tonnageEst || 0), 0) * 10) / 10
        : zSurveys.length > 0
        ? Math.round(zSurveys.reduce((acc, s) => acc + (s.tonnageEst || 0), 0) * 10) / 10
        : Math.round(Math.abs(net) * defaultDens * 10) / 10;
    const dens =
      Math.abs(net) > 0 && tons > 0
        ? Math.round((tons / Math.abs(net)) * 100) / 100
        : defaultDens;
    const hasMaterialCost = includeCosts && zStockpiles.some(hasStockpileMaterialCost);
    const totalCostEur = hasMaterialCost
      ? Math.round(
          zStockpiles.reduce((acc, st) => acc + (getStockpileTotalCostEur(st) ?? 0), 0) * 100
        ) / 100
      : null;

    return {
      zone: z,
      surveys: zSurveys,
      stockpiles: zStockpiles,
      latest,
      dens,
      fill,
      cut,
      net,
      tons,
      hasMaterialCost,
      totalCostEur,
    };
  });

  const hasAnyMaterialCost = includeCosts && filteredStockpiles.some(hasStockpileMaterialCost);

  // ==========================================
  // 1. HEADER (INGEODRON App Colibrí Logo & Brand Colors)
  // ==========================================
  doc.setFillColor(11, 15, 23); // #0b0f17
  doc.rect(0, 0, pageWidth, 28, 'F');

  // Decorative top split accent bar matching INGEODRON brand palette (blue-500 + amber-500)
  doc.setFillColor(59, 130, 246); // #3b82f6 (text-blue-500)
  doc.rect(0, 0, pageWidth * 0.62, 2.5, 'F');
  doc.setFillColor(245, 158, 11); // #f59e0b (text-amber-500)
  doc.rect(pageWidth * 0.62, 0, pageWidth * 0.38, 2.5, 'F');

  // INGEODRON App Colibrí Logo + Contact (shifted left; width-matched phone & email below icon)
  const logoWidth = 22.0;
  const logoX = 5.5;
  const logoY = 4.0;
  const colibriPng = await renderColibriLogoPngDataUrl();
  drawHeaderLogoAndContact(doc, colibriPng, logoX, logoY, logoWidth);

  // Brand Name in exact App colors ("INGEO" blue-500 + "DRON" amber-500) & Subtitle
  const brandX = logoX + logoWidth + 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(17);
  doc.setTextColor(59, 130, 246); // #3b82f6 (blue-500)
  doc.text('INGEO', brandX, 13.5);
  const ingeoWidth = doc.getTextWidth('INGEO');
  doc.setTextColor(245, 158, 11); // #f59e0b (amber-500)
  doc.text('DRON', brandX + ingeoWidth, 13.5);

  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255); // Pure white for maximum contrast against #0b0f17
  doc.text('FOTOGRAMETRÍA CON DRON & GEOMÁTICA MINERA APLICADA', brandX, 17.8);
  doc.setFontSize(6.4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(248, 250, 252); // Slate-50 high-contrast white
  doc.text('SISTEMA OFICIAL DE CUBICACIÓN Y CONTROL TOPOGRÁFICO', brandX, 21.3);

  // Right Header Info (Report Reference)
  doc.setFontSize(9);
  doc.setTextColor(96, 165, 250); // Blue-400
  doc.setFont('helvetica', 'bold');
  doc.text(
    `DOC: ${reportCode}${isPhotographic ? '-FOTO' : isSimple ? '-SIMPLE' : ''}`,
    pageWidth - margin,
    11.8,
    { align: 'right' }
  );
  doc.setFontSize(8.5);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184);
  doc.text(`Fecha Emisión: ${generationDate}`, pageWidth - margin, 17, { align: 'right' });
  const effectiveCrs = quarry?.crs?.trim() || 'ETRS89 UTM Huso 30N (EPSG:25830)';
  doc.text(effectiveCrs, pageWidth - margin, 21.8, { align: 'right' });

  let curY = 36.5;

  // ==========================================
  // 2. DOCUMENT TITLE & FLIGHT / ZONES SUBTITLE
  // ==========================================
  const mainReportTitle = 'INFORME TÉCNICO DE CUBICACIÓN';
  const reportTypeSuffix = `(${
    isPhotographic ? 'FOTOGRÁFICO' : isSimple ? 'SIMPLE' : 'ESTÁNDAR'
  })`;

  let titleFontSize = 18.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleFontSize);
  const rawTitleW = doc.getTextWidth(mainReportTitle);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(titleFontSize);
  const rawSuffixW = doc.getTextWidth(` ${reportTypeSuffix}`);
  if (rawTitleW + rawSuffixW > contentWidth) {
    titleFontSize =
      Math.floor(((titleFontSize * contentWidth) / (rawTitleW + rawSuffixW)) * 10) / 10;
  }

  doc.setTextColor(15, 23, 42); // Slate-900
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(titleFontSize);
  doc.text(mainReportTitle, margin, curY);
  const drawnTitleW = doc.getTextWidth(mainReportTitle);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(titleFontSize);
  doc.text(` ${reportTypeSuffix}`, margin + drawnTitleW, curY);

  curY += 3.2;

  const headerFlightSources =
    filteredSurveys.length > 0
      ? filteredSurveys
      : currentSurvey
      ? [currentSurvey]
      : [];
  curY = drawFlightAndZonesSubtitle(doc, {
    startY: curY,
    margin,
    contentWidth,
    pageHeight,
    flights: headerFlightSources.map((s) => ({
      date: s.surveyDate,
      name: getFlightDisplayName(s),
    })),
    zones: isSingleZoneQuarry
      ? [{ name: quarry?.name || primaryZone.name }]
      : targetZones.map((z) => ({
          name: z.name,
        })),
    scopeBadgeLabel: isSingleZoneQuarry ? 'EXPLOTACIÓN' : undefined,
  });

  // ==========================================
  // 3. METADATA SECTIONS (1. Información de la Explotación & 2. Datos de Vuelo y Zona, stacked)
  // ==========================================
  const drawMetadataPointsBlock = (
    title: string,
    items: Array<{
      label: string;
      value: string;
      valueColor?: [number, number, number];
      boldValue?: boolean;
    }>,
    rightThumb?: PdfThumbnailAsset | null,
    thumbOpts?: {
      alignTop?: boolean;
      width?: number;
      height?: number;
    }
  ) => {
    const labelX = margin + 4.5;
    const valueX = margin + 52;
    const thumbBoxW = rightThumb ? (thumbOpts?.width ?? 34) : 0;
    const thumbBoxH = rightThumb ? (thumbOpts?.height ?? 21) : 0;
    const thumbGap = rightThumb ? 4 : 0;
    const valueMaxWidth = contentWidth - 56 - thumbBoxW - thumbGap;
    const lineHeight = 5.0;

    doc.setFontSize(9.0);
    const preparedRows = items.map((item) => {
      doc.setFont('helvetica', item.boldValue === false ? 'normal' : 'bold');
      const rawParagraphs = (item.value || 'N/D').split('\n');
      const lines: string[] = [];
      rawParagraphs.forEach((paragraph) => {
        const cleaned = paragraph.trimEnd();
        const wrapped = doc.splitTextToSize(cleaned || 'N/D', valueMaxWidth) as string[];
        if (wrapped.length > 0) {
          lines.push(...wrapped);
        } else {
          lines.push('N/D');
        }
      });
      return {
        ...item,
        lines,
        rowHeight: Math.max(lineHeight, lines.length * lineHeight),
      };
    });

    const totalBodyHeight = preparedRows.reduce((acc, row) => acc + row.rowHeight + 1.1, 0);
    const boxHeight = Math.max(10.8 + totalBodyHeight + 2.0, rightThumb ? thumbBoxH + 5 : 0);

    if (curY + boxHeight > pageHeight - 15) {
      doc.addPage();
      curY = 18;
    }

    doc.setFillColor(248, 250, 252); // Slate-50
    doc.setDrawColor(226, 232, 240); // Slate-200
    doc.roundedRect(margin, curY, contentWidth, boxHeight, 2, 2, 'FD');

    doc.setFillColor(14, 116, 144); // Cyan-700 left accent stripe
    doc.rect(margin, curY, 2, boxHeight, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.0);
    doc.setTextColor(15, 23, 42);
    doc.text(title, labelX, curY + 6.5);

    let rowY = curY + 12.5;
    doc.setFontSize(9.0);
    preparedRows.forEach((row) => {
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(`• ${row.label}:`, labelX, rowY);

      doc.setFont('helvetica', row.boldValue === false ? 'normal' : 'bold');
      const color = row.valueColor || [30, 41, 59];
      doc.setTextColor(color[0], color[1], color[2]);
      row.lines.forEach((lineText, lineIdx) => {
        doc.text(lineText, valueX, rowY + lineIdx * lineHeight);
      });

      rowY += row.rowHeight + 1.1;
    });

    if (rightThumb) {
      const thumbX = margin + contentWidth - thumbBoxW - 3;
      const thumbY = thumbOpts?.alignTop
        ? curY + 2.8
        : curY + (boxHeight - thumbBoxH) / 2;
      drawPdfThumbInBox(doc, rightThumb, thumbX, thumbY, thumbBoxW, thumbBoxH);
    }

    curY += boxHeight + 4.5;
  };

  const clientLogoUrl = client?.logoUrl?.trim() || '';
  const clientLogoThumb = clientLogoUrl
    ? await loadStockpileThumbnailForPdf(clientLogoUrl)
    : null;

  drawMetadataPointsBlock(
    '1. INFORMACIÓN DE LA EXPLOTACIÓN',
    [
      {
        label: 'Cliente / Titular',
        value: `${client?.name || 'Sin cliente asignado'} (CIF: ${client?.cif || 'N/D'})`,
        boldValue: true,
      },
      {
        label: 'Explotación / Cantera',
        value: `${quarry?.name || 'Sin explotación asignada'}`,
        boldValue: true,
      },
      {
        label: 'Ubicación Geográfica',
        value: `${quarry?.location || 'N/D'}`,
        boldValue: false,
      },
      {
        label: 'Contacto Técnico',
        value: `${client?.contactName || 'Dpto. Técnico'} (${client?.contactEmail || 'N/D'})`,
        boldValue: false,
      },
    ],
    clientLogoThumb,
    clientLogoThumb ? { alignTop: true, width: 34, height: 17 } : undefined
  );

  const section2PhotoUrl = isPhotographic && uniqueFlightCodes.length <= 1
    ? currentSurvey?.photoUrl?.trim() ||
      (!isMultiZone
        ? currentSurvey?.zonePhotos?.[primaryZone.id]?.photoUrl?.trim() ||
          primaryZone.photoUrl?.trim() ||
          ''
        : '')
    : '';
  const section2Thumb = section2PhotoUrl ? thumbMap.get(section2PhotoUrl) || null : null;

  drawMetadataPointsBlock(
    isMultiZone
      ? '2. VUELOS Y ZONAS SEGÚN FILTRO'
      : isSingleZoneQuarry
        ? '2. DATOS DE VUELO'
        : '2. DATOS DE VUELO Y ZONA',
    [
      {
        label: uniqueFlightCodes.length > 1 ? 'Vuelos' : 'Vuelo',
        value: activeFlightLabel,
        valueColor: [180, 83, 9], // Amber-700 to distinguish Flight from Zones
        boldValue: true,
      },
      {
        label: 'Fecha de Vuelo',
        value: datesSummaryLabel,
        valueColor: [15, 23, 42],
        boldValue: true,
      },
      isSingleZoneQuarry
        ? {
            label: 'Acopios Medidos',
            value: `${filteredStockpiles.length} ${
              filteredStockpiles.length === 1 ? 'acopio' : 'acopios'
            }`,
            valueColor: [3, 105, 161],
            boldValue: true,
          }
        : {
            label: isMultiZone ? 'Zonas de Vuelo' : 'Zona de Vuelo',
            value: isMultiZone
              ? zoneSectionsData
                  .map(
                    (zd) =>
                      `${zd.zone.name} (${zd.stockpiles.length} ${
                        zd.stockpiles.length === 1 ? 'acopio' : 'acopios'
                      })`
                  )
                  .join('\n')
              : `${primaryZone.name} (${filteredStockpiles.length} ${
                  filteredStockpiles.length === 1 ? 'acopio' : 'acopios'
                })`,
            valueColor: [3, 105, 161], // Sky-700 to distinguish Zones from Flight
            boldValue: true,
          },
      {
        label: 'Modelo de Dron / Sensor',
        value: droneModelLabel,
        boldValue: false,
      },
      {
        label: 'Operador de Dron',
        value: droneOperatorLabel,
        boldValue: false,
      },
      {
        label: 'Sistema de Referencia (CRS)',
        value: effectiveCrs,
        boldValue: false,
      },
    ],
    section2Thumb
  );

  // ==========================================
  // 4. OPTIONAL SCREENSHOT & SECTION INDEXING
  // ==========================================
  let sectionIdx = 3;

  if (screenshotDataUrl && screenshotDataUrl.startsWith('data:image')) {
    const imageBoxHeight = isMultiZone ? 48 : 58;
    if (curY + imageBoxHeight + 10 > pageHeight - 15) {
      doc.addPage();
      curY = 18;
    }

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    doc.text(`${sectionIdx}. MODELO DIGITAL TRIDIMENSIONAL GEORREFERENCIADO`, margin, curY);
    curY += 4;
    try {
      doc.setFillColor(15, 23, 42);
      doc.roundedRect(margin, curY, contentWidth, imageBoxHeight, 2, 2, 'F');

      doc.addImage(
        screenshotDataUrl,
        'PNG',
        margin + 1,
        curY + 1,
        contentWidth - 2,
        imageBoxHeight - 2,
        undefined,
        'FAST'
      );

      doc.setDrawColor(51, 65, 85);
      doc.roundedRect(margin, curY, contentWidth, imageBoxHeight, 2, 2, 'D');
    } catch {
      doc.setFillColor(15, 23, 42);
      doc.rect(margin, curY, contentWidth, imageBoxHeight, 'F');
    }

    curY += imageBoxHeight + 5.5;
    sectionIdx += 1;
  }

  // ==========================================
  // 5. PER-ZONE TABLES & INDIVIDUAL ZONE BAR CHARTS
  // ==========================================
  zoneSectionsData.forEach((zData, zoneOrderIdx) => {
    const {
      zone: z,
      surveys: zSurveys,
      stockpiles: zStockpiles,
      dens,
      fill,
      cut,
      net,
      tons,
      hasMaterialCost: zHasMaterialCost,
      totalCostEur: zTotalCostEur,
    } = zData;
    const zoneAccent = getZonePdfAccent(zoneOrderIdx);
    const zoneCodeBadge = isSingleZoneQuarry
      ? quarry?.code || z.code || 'EXP'
      : z.code
        ? `Z${zoneOrderIdx + 1} · ${z.code}`
        : `Z${zoneOrderIdx + 1}`;
    const zoneHeadingTitle = isSingleZoneQuarry
      ? `${sectionIdx}. DESGLOSE DE ACOPIOS — ${quarry?.name || z.name}`
      : `${sectionIdx}. ZONA: ${z.name}`;

    const zoneHeaderPhotoUrl =
      isPhotographic && isMultiZone
        ? (zSurveys.length === 1
            ? zSurveys[0]?.zonePhotos?.[z.id]?.photoUrl?.trim() ||
              z.photoUrl?.trim() ||
              (zSurveys[0] && getSurveyZoneIds(zSurveys[0]).length <= 1
                ? zSurveys[0].photoUrl?.trim()
                : '')
            : z.photoUrl?.trim() ||
              zSurveys
                .slice()
                .reverse()
                .find((s) => s.zonePhotos?.[z.id]?.photoUrl?.trim())
                ?.zonePhotos?.[z.id]?.photoUrl?.trim() ||
              zSurveys
                .slice()
                .reverse()
                .find((s) => getSurveyZoneIds(s).length <= 1 && s.photoUrl?.trim())
                ?.photoUrl?.trim()) || ''
        : '';
    const zoneHeaderThumb = zoneHeaderPhotoUrl ? thumbMap.get(zoneHeaderPhotoUrl) || null : null;

    if (isMultiZone || curY + (zoneHeaderThumb ? 48 : 38) > pageHeight - 15) {
      doc.addPage();
      curY = 18;
    }

    // Zone section header banner
    const zoneUniqueFlights = Array.from(
      new Map(
        zSurveys.map((s) => [
          `${s.flightCode}|${s.surveyDate}`,
          `${getFlightDisplayName(s)} (${formatDateEu(s.surveyDate)})`,
        ])
      ).values()
    );
    const zoneFlightNames = Array.from(
      new Set(zSurveys.map((s) => getFlightDisplayName(s)).filter(Boolean))
    );
    const zoneFlightText =
      zoneUniqueFlights.length === 0
        ? currentSurvey
          ? `${getFlightDisplayName(currentSurvey)} (${formatDateEu(currentSurvey.surveyDate)})`
          : 'Sin vuelo'
        : zoneUniqueFlights.length === 1
        ? zoneUniqueFlights[0]
        : `${zoneUniqueFlights.length} vuelos (${zoneFlightNames.slice(0, 3).join(', ')}${zoneFlightNames.length > 3 ? '…' : ''})`;

    const zoneBannerH = zoneHeaderThumb ? 23.5 : 15.0;

    doc.setFillColor(240, 249, 255); // Sky-50
    doc.setDrawColor(zoneAccent.border[0], zoneAccent.border[1], zoneAccent.border[2]);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, curY, contentWidth, zoneBannerH, 1.5, 1.5, 'FD');
    doc.setFillColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
    doc.rect(margin, curY, 2.4, zoneBannerH, 'F');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.2);
    const zBadgeW = Math.max(10, doc.getTextWidth(zoneCodeBadge) + 4.4);
    const titleStartX = margin + 4.5;
    const badgeGap = 2.4;

    if (zoneHeaderThumb) {
      const thumbW = 30;
      const thumbH = 18;
      const thumbX = margin + contentWidth - thumbW - 2.5;
      const thumbY = curY + (zoneBannerH - thumbH) / 2;
      const textMaxW = Math.max(35, contentWidth - 4.5 - thumbW - 6 - zBadgeW - badgeGap);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      const titleLine = doc.splitTextToSize(zoneHeadingTitle, textMaxW) as string[];
      const drawnTitle = titleLine[0] || zoneHeadingTitle;
      doc.text(drawnTitle, titleStartX, curY + 6.1);

      const drawnTitleW = doc.getTextWidth(drawnTitle);
      const zBadgeX = titleStartX + drawnTitleW + badgeGap;
      doc.setFillColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
      doc.roundedRect(zBadgeX, curY + 2.5, zBadgeW, 4.8, 0.9, 0.9, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(255, 255, 255);
      doc.text(zoneCodeBadge, zBadgeX + zBadgeW / 2, curY + 5.85, { align: 'center' });

      const metaAvailW = contentWidth - 4.5 - thumbW - 6;
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.9);
      doc.setTextColor(180, 83, 9); // Amber-700 for Flight reference
      const flightRefLines = doc.splitTextToSize(`VUELO: ${zoneFlightText}`, metaAvailW) as string[];
      doc.text(flightRefLines[0] || `VUELO: ${zoneFlightText}`, margin + 4.5, curY + 12.2);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.0);
      doc.setTextColor(71, 85, 105);
      doc.text(
        `Acopios: ${zStockpiles.length}`,
        margin + 4.5,
        curY + 17.5
      );

      drawPdfThumbInBox(doc, zoneHeaderThumb, thumbX, thumbY, thumbW, thumbH, [148, 163, 184]);
    } else {
      const titleMaxW = Math.max(40, contentWidth - 4.5 - 4 - zBadgeW - badgeGap);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(10);
      doc.setTextColor(15, 23, 42);
      const titleLine = doc.splitTextToSize(zoneHeadingTitle, titleMaxW) as string[];
      const drawnTitle = titleLine[0] || zoneHeadingTitle;
      doc.text(drawnTitle, titleStartX, curY + 6.1);

      const drawnTitleW = doc.getTextWidth(drawnTitle);
      const zBadgeX = titleStartX + drawnTitleW + badgeGap;
      doc.setFillColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
      doc.roundedRect(zBadgeX, curY + 2.5, zBadgeW, 4.8, 0.9, 0.9, 'F');
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.2);
      doc.setTextColor(255, 255, 255);
      doc.text(zoneCodeBadge, zBadgeX + zBadgeW / 2, curY + 5.85, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.9);
      doc.setTextColor(180, 83, 9); // Amber-700
      const flightMeta = `VUELO: ${zoneFlightText}`;
      const zoneStatsMeta = `Acopios: ${zStockpiles.length}`;
      const statsW = doc.getTextWidth(zoneStatsMeta);
      const maxFlightMetaW = Math.max(40, contentWidth - 10 - statsW);
      const flightMetaLines = doc.splitTextToSize(flightMeta, maxFlightMetaW) as string[];
      doc.text(flightMetaLines[0] || flightMeta, margin + 4.5, curY + 11.8);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.0);
      doc.setTextColor(71, 85, 105);
      doc.text(zoneStatsMeta, margin + contentWidth - 3.5, curY + 11.8, { align: 'right' });
    }

    curY += zoneBannerH + 2.5;

    if (zStockpiles.length > 0) {
      const zAreaTotal = zStockpiles.reduce(
        (acc, st) =>
          acc +
          (st.areaM2 ??
            Math.round(Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2)),
        0
      );

      const zoneThumbList = isPhotographic
        ? zStockpiles.map((st) => {
            const url = (st.photoUrl || '').trim();
            return url ? thumbMap.get(url) || null : null;
          })
        : [];
      const zonePhotosCount = zoneThumbList.filter(Boolean).length;

      const zoneBody = zStockpiles.map((st, idx) => {
        const areaVal =
          st.areaM2 ??
          Math.round(Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2);
        const baseRow = [
          st.code,
          st.name,
          st.material || 'Áridos',
          ...(includeDensity ? [`${formatEsNumber(st.densityTonM3 || dens, 2)}`] : []),
          `+${formatEsNumber(st.fillVolumeM3)}`,
          `-${formatEsNumber(st.cutVolumeM3)}`,
          `${formatEsNumber(st.netVolumeM3)}`,
          `${formatEsNumber(st.tonnageEst, 1)}`,
          `${formatEsNumber(areaVal)}`,
        ];
        if (zHasMaterialCost) {
          const stTotalCost = getStockpileTotalCostEur(st);
          baseRow.push(
            hasStockpileMaterialCost(st) ? `${formatEsNumber(st.costPerTonEur!, 2)}` : '—',
            stTotalCost !== null ? `${formatEsNumber(stTotalCost, 2)}` : '—'
          );
        }
        if (isPhotographic) {
          baseRow.push(zoneThumbList[idx] ? '' : 'Sin foto');
        }
        return baseRow;
      });

      const zoneHeadCols = [
        'Código',
        'Acopio',
        'Material',
        ...(includeDensity ? ['Densidad\n(t/m³)'] : []),
        'Relleno\n(+ m³)',
        'Desmonte\n(- m³)',
        'Vol. Neto\n(m³)',
        'Tonelaje\n(t)',
        'Superficie\n(m²)',
      ];
      if (zHasMaterialCost) {
        zoneHeadCols.push('Coste\n(€/t)', 'Coste\nTotal (€)');
      }
      if (isPhotographic) {
        zoneHeadCols.push('Fotografía');
      }

      const zoneFootRow = [
        '',
        '',
        '',
        ...(includeDensity ? [''] : []),
        `+${formatEsNumber(fill)}`,
        `-${formatEsNumber(cut)}`,
        `${formatEsNumber(net)}`,
        `${formatEsNumber(tons, 1)}`,
        `${formatEsNumber(zAreaTotal)}`,
      ];
      if (zHasMaterialCost) {
        zoneFootRow.push('', `${formatEsNumber(zTotalCostEur ?? 0, 2)}`);
      }
      if (isPhotographic) {
        zoneFootRow.push(`${zonePhotosCount}/${zStockpiles.length} fotos`);
      }

      const photoColIdx = isPhotographic ? zoneHeadCols.length - 1 : -1;

      const buildZoneColumnStyles = (): Record<number, Record<string, unknown>> => {
        const defs: Array<Record<string, unknown>> = isPhotographic
          ? zHasMaterialCost
            ? [
                { cellWidth: 11, halign: 'center', fontStyle: 'bold' },
                { cellWidth: includeDensity ? 21.5 : 26.5, fontStyle: 'bold' },
                { cellWidth: includeDensity ? 17 : 20.5 },
                ...(includeDensity ? [{ cellWidth: 13.5, halign: 'right' }] : []),
                { cellWidth: includeDensity ? 14.5 : 16, halign: 'right', textColor: [16, 149, 93] },
                { cellWidth: 15, halign: 'right', textColor: [220, 38, 38] },
                { cellWidth: includeDensity ? 14.5 : 16, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
                { cellWidth: includeDensity ? 14.5 : 15.5, halign: 'right', fontStyle: 'bold' },
                { cellWidth: 15, halign: 'right', textColor: [109, 40, 217] },
                { cellWidth: 12.5, halign: 'right', textColor: [180, 83, 9] },
                { cellWidth: includeDensity ? 15.5 : 16.5, halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105] },
                { cellWidth: 17.5, halign: 'center', valign: 'middle', textColor: [148, 163, 184] },
              ]
            : [
                { cellWidth: 13, halign: 'center', fontStyle: 'bold' },
                { cellWidth: includeDensity ? 26 : 32, fontStyle: 'bold' },
                { cellWidth: includeDensity ? 21 : 25 },
                ...(includeDensity ? [{ cellWidth: 15, halign: 'right' }] : []),
                { cellWidth: includeDensity ? 17 : 19, halign: 'right', textColor: [16, 149, 93] },
                { cellWidth: 17.5, halign: 'right', textColor: [220, 38, 38] },
                { cellWidth: includeDensity ? 17 : 18.5, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
                { cellWidth: includeDensity ? 17 : 18.5, halign: 'right', fontStyle: 'bold' },
                { cellWidth: 16, halign: 'right', textColor: [109, 40, 217] },
                { cellWidth: 22.5, halign: 'center', valign: 'middle', textColor: [148, 163, 184] },
              ]
          : zHasMaterialCost
            ? [
                { cellWidth: 12, halign: 'center', fontStyle: 'bold' },
                { cellWidth: includeDensity ? 25 : 30.5, fontStyle: 'bold' },
                { cellWidth: includeDensity ? 19.5 : 23.5 },
                ...(includeDensity ? [{ cellWidth: 14.5, halign: 'right' }] : []),
                { cellWidth: includeDensity ? 16 : 17.5, halign: 'right', textColor: [16, 149, 93] },
                { cellWidth: 16.5, halign: 'right', textColor: [220, 38, 38] },
                { cellWidth: includeDensity ? 16 : 17.5, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
                { cellWidth: includeDensity ? 16 : 17, halign: 'right', fontStyle: 'bold' },
                { cellWidth: 15.5, halign: 'right', textColor: [109, 40, 217] },
                { cellWidth: 14, halign: 'right', textColor: [180, 83, 9] },
                { cellWidth: includeDensity ? 17 : 18, halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105] },
              ]
            : [
                { cellWidth: 14, halign: 'center', fontStyle: 'bold' },
                { cellWidth: includeDensity ? 32 : 38.5, fontStyle: 'bold' },
                { cellWidth: includeDensity ? 25.5 : 30 },
                ...(includeDensity ? [{ cellWidth: 16, halign: 'right' }] : []),
                { cellWidth: includeDensity ? 19 : 21, halign: 'right', textColor: [16, 149, 93] },
                { cellWidth: 19, halign: 'right', textColor: [220, 38, 38] },
                { cellWidth: includeDensity ? 19 : 20.5, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
                { cellWidth: includeDensity ? 19 : 20.5, halign: 'right', fontStyle: 'bold' },
                { cellWidth: 18.5, halign: 'right', textColor: [109, 40, 217] },
              ];
        const map: Record<number, Record<string, unknown>> = {};
        defs.forEach((col, i) => {
          map[i] = col;
        });
        return map;
      };
      const zoneColumnStyles = buildZoneColumnStyles();

      autoTable(doc, {
        startY: curY,
        head: [zoneHeadCols],
        body: zoneBody,
        foot: [zoneFootRow],
        theme: 'grid',
        headStyles: {
          fillColor: [14, 116, 144],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: isPhotographic ? (zHasMaterialCost ? 7.4 : 8.1) : zHasMaterialCost ? 7.8 : 8.6,
          halign: 'center',
          valign: 'middle',
          cellPadding: zHasMaterialCost
            ? { top: 1.8, bottom: 1.8, left: 0.7, right: 0.7 }
            : { top: 2.0, bottom: 2.0, left: 1.0, right: 1.0 },
        },
        footStyles: {
          fillColor: [224, 242, 254],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: isPhotographic ? (zHasMaterialCost ? 7.4 : 8.1) : zHasMaterialCost ? 7.8 : 8.6,
          halign: 'center',
          cellPadding: zHasMaterialCost
            ? { top: 1.8, bottom: 1.8, left: 0.7, right: 0.7 }
            : { top: 2.0, bottom: 2.0, left: 1.0, right: 1.0 },
        },
        bodyStyles: isPhotographic
          ? {
              fontSize: zHasMaterialCost ? 7.5 : 8.1,
              textColor: [51, 65, 85],
              valign: 'middle',
              cellPadding: zHasMaterialCost
                ? { top: 1.7, bottom: 1.7, left: 0.7, right: 0.7 }
                : { top: 1.9, bottom: 1.9, left: 1.0, right: 1.0 },
            }
          : {
              fontSize: zHasMaterialCost ? 7.9 : 8.5,
              textColor: [51, 65, 85],
              cellPadding: zHasMaterialCost
                ? { top: 1.8, bottom: 1.8, left: 0.7, right: 0.7 }
                : { top: 2.0, bottom: 2.0, left: 1.0, right: 1.0 },
            },
        columnStyles: zoneColumnStyles,
        didParseCell: isPhotographic
          ? (data) => {
              if (
                data.section === 'body' &&
                data.column.index === photoColIdx &&
                zoneThumbList[data.row.index]
              ) {
                data.cell.styles.minCellHeight = 16.5;
              }
            }
          : undefined,
        didDrawCell: isPhotographic
          ? (data) => {
              if (data.section !== 'body' || data.column.index !== photoColIdx) return;
              const thumb = zoneThumbList[data.row.index];
              if (!thumb) return;
              const pad = 1.4;
              const availW = Math.max(2, data.cell.width - pad * 2);
              const availH = Math.max(2, data.cell.height - pad * 2);
              const scale = Math.min(availW / thumb.width, availH / thumb.height);
              const drawW = thumb.width * scale;
              const drawH = thumb.height * scale;
              const drawX = data.cell.x + (data.cell.width - drawW) / 2;
              const drawY = data.cell.y + (data.cell.height - drawH) / 2;
              try {
                doc.addImage(thumb.dataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.2);
                doc.rect(drawX, drawY, drawW, drawH, 'D');
              } catch {
                // Ignore thumbnail draw errors
              }
            }
          : undefined,
        margin: { left: margin, right: margin },
      });
    } else {
      const zoneSurveyRows =
        zSurveys.length > 0
          ? zSurveys.map((s) => [
              z.code,
              getFlightDisplayName(s),
              formatDateEu(s.surveyDate),
              'Áridos',
              ...(includeDensity ? [`${formatEsNumber(dens, 2)}`] : []),
              '-',
              `+${formatEsNumber(s.fillVolumeM3)}`,
              `-${formatEsNumber(s.cutVolumeM3)}`,
              `${formatEsNumber(s.netVolumeM3)}`,
              `${formatEsNumber(s.tonnageEst, 1)}`,
            ])
          : [
              [
                z.code,
                'Sin vuelo activo',
                '—',
                'Áridos',
                ...(includeDensity ? [`${formatEsNumber(dens, 2)}`] : []),
                '-',
                '0',
                '0',
                '0',
                '0,0',
              ],
            ];

      const surveyFallbackColDefs: Array<Record<string, unknown>> = [
        { cellWidth: includeDensity ? 15 : 18, halign: 'center', fontStyle: 'bold' },
        { cellWidth: includeDensity ? 20 : 26.5, halign: 'center', fontStyle: 'bold' },
        { cellWidth: 17, halign: 'center' },
        { cellWidth: includeDensity ? 20 : 25 },
        ...(includeDensity ? [{ cellWidth: 15.5, halign: 'right' }] : []),
        { cellWidth: includeDensity ? 14.5 : 15.5, halign: 'center' },
        { cellWidth: 20, halign: 'right', textColor: [16, 149, 93] },
        { cellWidth: 20, halign: 'right', textColor: [220, 38, 38] },
        { cellWidth: 20, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
        { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
      ];
      const surveyFallbackColStyles: Record<number, Record<string, unknown>> = {};
      surveyFallbackColDefs.forEach((col, i) => {
        surveyFallbackColStyles[i] = col;
      });

      autoTable(doc, {
        startY: curY,
        head: [
          [
            'Código',
            'Vuelo',
            'Fecha',
            'Material',
            ...(includeDensity ? ['Densidad\n(t/m³)'] : []),
            'Cota Ref.',
            'Relleno\n(+ m³)',
            'Desmonte\n(- m³)',
            'Vol. Neto\n(m³)',
            'Tonelaje\n(t)',
          ],
        ],
        body: zoneSurveyRows,
        foot: [
          [
            '',
            '',
            '',
            '',
            ...(includeDensity ? [''] : []),
            '',
            `+${formatEsNumber(fill)}`,
            `-${formatEsNumber(cut)}`,
            `${formatEsNumber(net)}`,
            `${formatEsNumber(tons, 1)}`,
          ],
        ],
        theme: 'grid',
        headStyles: {
          fillColor: [14, 116, 144],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 8.2,
          halign: 'center',
          valign: 'middle',
          cellPadding: { top: 2.0, bottom: 2.0, left: 1.0, right: 1.0 },
        },
        footStyles: {
          fillColor: [224, 242, 254],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: 8.2,
          halign: 'center',
          cellPadding: { top: 2.0, bottom: 2.0, left: 1.0, right: 1.0 },
        },
        bodyStyles: {
          fontSize: 8.1,
          textColor: [51, 65, 85],
          cellPadding: { top: 1.9, bottom: 1.9, left: 1.0, right: 1.0 },
        },
        columnStyles: surveyFallbackColStyles,
        margin: { left: margin, right: margin },
      });
    }

    // @ts-expect-error autoTable extends doc with lastAutoTable
    curY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 5 : curY + 38;

    // Dedicated Bar Chart for THIS zone (Relleno vs Desmonte)
    const zoneChartItems: PdfBarChartItem[] =
      zStockpiles.length > 0
        ? zStockpiles.map((st) => {
            const s = filteredSurveyById.get(st.surveyId);
            return {
              code: st.material || st.code,
              name: st.name,
              subLabel: zSurveys.length > 1 && s ? formatDateEu(s.surveyDate) || s.flightCode : undefined,
              fillM3: Math.abs(st.fillVolumeM3 || 0),
              cutM3: Math.abs(st.cutVolumeM3 || 0),
            };
          })
        : zSurveys.map((s) => ({
            code: z.name,
            name: formatDateEu(s.surveyDate) || s.flightCode,
            fillM3: Math.abs(s.fillVolumeM3 || 0),
            cutM3: Math.abs(s.cutVolumeM3 || 0),
          }));

    if (zoneChartItems.length > 0) {
      curY = drawStockpilesBarChartSection(
        doc,
        zoneChartItems,
        curY,
        truncateChartText(
          isSingleZoneQuarry
            ? `${sectionIdx}B. GRÁFICA DE BARRAS — ${quarry?.name || z.name} (RELLENO vs DESMONTE)`
            : `${sectionIdx}B. GRÁFICA DE BARRAS — ZONA ${z.name} (RELLENO vs DESMONTE)`,
          96
        ),
        margin,
        contentWidth,
        pageHeight,
        `Volúmenes comparativos en m³ · ${isSingleZoneQuarry ? quarry?.name || z.name : z.name}`
      );
    }

    // Multi-Flight Stockpile Comparison Table & Grouped Bar Chart for THIS zone (when >= 2 flights cover this zone)
    if (zSurveys.length >= 2) {
      const compRows = buildZoneComparativeStockpiles(z, zStockpiles, zSurveys);
      if (compRows.length > 0) {
        if (curY + 34 > pageHeight - 15) {
          doc.addPage();
          curY = 18;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        doc.text(
          truncateChartText(
            isSingleZoneQuarry
              ? `${sectionIdx}C. COMPARATIVA DE ACOPIOS ENTRE VUELOS (${zSurveys.length} VUELOS)`
              : `${sectionIdx}C. COMPARATIVA DE ACOPIOS ENTRE VUELOS — ZONA ${z.name} (${zSurveys.length} VUELOS)`,
            86
          ),
          margin,
          curY
        );
        curY += 3.5;

        const maxFlightsPerTable = 4;
        const flightSlices: Survey[][] = [];
        for (let i = 0; i < zSurveys.length; i += maxFlightsPerTable) {
          flightSlices.push(zSurveys.slice(i, i + maxFlightsPerTable));
        }

        const unitHeaderTag = zHasMaterialCost ? '(m³ / t / €)' : '(m³ / t)';

        flightSlices.forEach((sliceFlights, sliceIdx) => {
          const isLastSlice = sliceIdx === flightSlices.length - 1;
          const showDeltaCol = isLastSlice;
          const nameColW = showDeltaCol ? 38 : 42;
          const deltaColW = showDeltaCol ? 30 : 0;
          const flightColW = (contentWidth - nameColW - deltaColW) / sliceFlights.length;

          const headRow = [
            'Acopio / Material',
            ...sliceFlights.map(
              (s) => `${getFlightDisplayName(s)}\n(${formatDateEu(s.surveyDate)})\n${unitHeaderTag}`
            ),
          ];
          if (showDeltaCol) {
            headRow.push(
              `Variación ${unitHeaderTag}\n(${getFlightDisplayName(zSurveys[0])} -> ${getFlightDisplayName(zSurveys[zSurveys.length - 1])})`
            );
          }

          const bodyRows = compRows.map((row) => {
            const cells = [
              `${row.name}\n${row.code} · ${row.material}`,
              ...sliceFlights.map((s) => {
                const cell = row.bySurveyId.get(s.id);
                if (!cell || !cell.hasData) return '—';
                const costLine =
                  zHasMaterialCost && cell.totalCostEur !== null
                    ? `\n${formatEsNumber(cell.totalCostEur, 2)}`
                    : '';
                return `${formatEsNumber(cell.netM3)}\n${formatEsNumber(cell.tons, 1)}${costLine}`;
              }),
            ];
            if (showDeltaCol) {
              if (row.diffNetM3 === null || row.diffTons === null) {
                cells.push('Solo 1 vuelo');
              } else {
                const pctStr =
                  row.pctChange !== null ? ` (${formatSignedNumber(row.pctChange, 1)}%)` : '';
                const costDeltaLine =
                  zHasMaterialCost && row.diffCostEur !== null
                    ? `\n${formatSignedNumber(row.diffCostEur, 2)}`
                    : '';
                cells.push(
                  `${formatSignedNumber(row.diffNetM3)}${pctStr}\n${formatSignedNumber(
                    row.diffTons,
                    1
                  )}${costDeltaLine}`
                );
              }
            }
            return cells;
          });

          const sliceTotals = sliceFlights.map((s) => {
            let sumNet = 0;
            let sumTons = 0;
            let sumCost = 0;
            let hasAny = false;
            let hasCost = false;
            compRows.forEach((row) => {
              const cell = row.bySurveyId.get(s.id);
              if (cell && cell.hasData) {
                sumNet += cell.netM3;
                sumTons += cell.tons;
                hasAny = true;
                if (cell.totalCostEur !== null) {
                  sumCost += cell.totalCostEur;
                  hasCost = true;
                }
              }
            });
            return {
              sumNet,
              sumTons: Math.round(sumTons * 10) / 10,
              sumCost: Math.round(sumCost * 100) / 100,
              hasAny,
              hasCost,
            };
          });

          const footRow = [
            `TOTAL ${isSingleZoneQuarry ? quarry?.name || 'EXPLOTACIÓN' : z.name}`,
            ...sliceTotals.map((t) =>
              t.hasAny
                ? `${formatEsNumber(t.sumNet)}\n${formatEsNumber(t.sumTons, 1)}${
                    zHasMaterialCost && t.hasCost ? `\n${formatEsNumber(t.sumCost, 2)}` : ''
                  }`
                : '—'
            ),
          ];

          const firstFlightTotalNet = compRows.reduce(
            (acc, r) => acc + (r.bySurveyId.get(zSurveys[0].id)?.netM3 || 0),
            0
          );
          const firstFlightTotalTons = compRows.reduce(
            (acc, r) => acc + (r.bySurveyId.get(zSurveys[0].id)?.tons || 0),
            0
          );
          const firstFlightHasCost = compRows.some(
            (r) => r.bySurveyId.get(zSurveys[0].id)?.totalCostEur !== null
          );
          const firstFlightTotalCost = compRows.reduce(
            (acc, r) => acc + (r.bySurveyId.get(zSurveys[0].id)?.totalCostEur || 0),
            0
          );
          const lastFlightTotalNet = compRows.reduce(
            (acc, r) => acc + (r.bySurveyId.get(zSurveys[zSurveys.length - 1].id)?.netM3 || 0),
            0
          );
          const lastFlightTotalTons = compRows.reduce(
            (acc, r) => acc + (r.bySurveyId.get(zSurveys[zSurveys.length - 1].id)?.tons || 0),
            0
          );
          const lastFlightHasCost = compRows.some(
            (r) => r.bySurveyId.get(zSurveys[zSurveys.length - 1].id)?.totalCostEur !== null
          );
          const lastFlightTotalCost = compRows.reduce(
            (acc, r) => acc + (r.bySurveyId.get(zSurveys[zSurveys.length - 1].id)?.totalCostEur || 0),
            0
          );
          const totalDiffNet = lastFlightTotalNet - firstFlightTotalNet;
          const totalDiffTons = Math.round((lastFlightTotalTons - firstFlightTotalTons) * 10) / 10;
          const totalDiffCost =
            zHasMaterialCost && firstFlightHasCost && lastFlightHasCost
              ? Math.round((lastFlightTotalCost - firstFlightTotalCost) * 100) / 100
              : null;
          const totalPct =
            Math.abs(firstFlightTotalNet) > 0.01
              ? (totalDiffNet / Math.abs(firstFlightTotalNet)) * 100
              : null;

          if (showDeltaCol) {
            const pctStr = totalPct !== null ? ` (${formatSignedNumber(totalPct, 1)}%)` : '';
            const totalCostLine =
              totalDiffCost !== null ? `\n${formatSignedNumber(totalDiffCost, 2)}` : '';
            footRow.push(
              `${formatSignedNumber(totalDiffNet)}${pctStr}\n${formatSignedNumber(
                totalDiffTons,
                1
              )}${totalCostLine}`
            );
          }

          const columnStyles: Record<number, Record<string, unknown>> = {
            0: { cellWidth: nameColW, fontStyle: 'bold', halign: 'left' },
          };
          sliceFlights.forEach((_, fIdx) => {
            columnStyles[1 + fIdx] = { cellWidth: flightColW, halign: 'right' };
          });
          const deltaColIndex = 1 + sliceFlights.length;
          if (showDeltaCol) {
            columnStyles[deltaColIndex] = {
              cellWidth: deltaColW,
              halign: 'right',
              fontStyle: 'bold',
            };
          }

          autoTable(doc, {
            startY: curY,
            head: [headRow],
            body: bodyRows,
            foot: [footRow],
            theme: 'grid',
            headStyles: {
              fillColor: [15, 23, 42],
              textColor: [255, 255, 255],
              fontStyle: 'bold',
              fontSize: sliceFlights.length >= 4 ? 7.8 : 8.4,
              halign: 'center',
              valign: 'middle',
              cellPadding: { top: 1.9, bottom: 1.9, left: 1.0, right: 1.0 },
            },
            footStyles: {
              fillColor: [224, 242, 254],
              textColor: [15, 23, 42],
              fontStyle: 'bold',
              fontSize: sliceFlights.length >= 4 ? 7.9 : 8.4,
              halign: 'right',
              cellPadding: { top: 1.9, bottom: 1.9, left: 1.0, right: 1.0 },
            },
            bodyStyles: {
              fontSize: sliceFlights.length >= 4 ? 7.9 : 8.4,
              textColor: [51, 65, 85],
              valign: 'middle',
              cellPadding: { top: 1.8, bottom: 1.8, left: 1.0, right: 1.0 },
            },
            columnStyles,
            didParseCell: (data) => {
              if (data.section === 'foot' && data.column.index === 0) {
                data.cell.styles.halign = 'left';
              }
              if (showDeltaCol && data.column.index === deltaColIndex) {
                if (data.section === 'body') {
                  const r = compRows[data.row.index];
                  if (!r || r.diffNetM3 === null) {
                    data.cell.styles.textColor = [100, 116, 139];
                  } else if (r.diffNetM3 > 0) {
                    data.cell.styles.textColor = [5, 150, 105];
                  } else if (r.diffNetM3 < 0) {
                    data.cell.styles.textColor = [220, 38, 38];
                  }
                } else if (data.section === 'foot') {
                  if (totalDiffNet > 0) data.cell.styles.textColor = [5, 150, 105];
                  else if (totalDiffNet < 0) data.cell.styles.textColor = [220, 38, 38];
                }
              }
            },
            margin: { left: margin, right: margin },
          });

          // @ts-expect-error autoTable extends doc with lastAutoTable
          curY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 4 : curY + 34;
        });

        const compChartSeriesMeta: PdfMultiFlightSeriesMeta[] = zSurveys.map((s) => ({
          label: formatDateEu(s.surveyDate) || s.flightCode,
        }));
        const compChartItems: PdfMultiFlightBarItem[] = compRows.map((row) => ({
          name: row.name,
          subLabel: `${row.code} · ${row.material}`,
          values: zSurveys.map((s) => {
            const cell = row.bySurveyId.get(s.id);
            return cell && cell.hasData ? cell.netM3 : null;
          }),
        }));

        curY = drawMultiFlightComparisonBarChartSection(
          doc,
          compChartItems,
          compChartSeriesMeta,
          curY,
          truncateChartText(
            isSingleZoneQuarry
              ? `${sectionIdx}D. GRÁFICA COMPARATIVA ENTRE VUELOS — ${quarry?.name || z.name}`
              : `${sectionIdx}D. GRÁFICA COMPARATIVA ENTRE VUELOS — ZONA ${z.name}`,
            96
          ),
          margin,
          contentWidth,
          pageHeight,
          `Comparativa de Volumen Neto (m³) por acopio entre vuelos · ${isSingleZoneQuarry ? quarry?.name || z.name : z.name}`
        );
      }
    }

    curY += 2;
    sectionIdx += 1;
  });

  // ==========================================
  // 6. CONSOLIDATED SUMMARY ACROSS ACTIVE FLIGHT ZONES (if > 1 zone)
  // ==========================================
  if (isMultiZone) {
    doc.addPage();
    curY = 18;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10);
    doc.setTextColor(30, 41, 59);
    doc.text(
      `${sectionIdx}. RESUMEN CONSOLIDADO POR ZONA (${targetZones.length} ZONAS)`,
      margin,
      curY
    );
    curY += 4;

    const allUniqueDates = Array.from(
      new Set(filteredSurveys.map((s) => formatDateEu(s.surveyDate)).filter(Boolean))
    );
    const summaryDateFoot =
      allUniqueDates.length === 0
        ? '—'
        : allUniqueDates.length === 1
        ? allUniqueDates[0]
        : `${allUniqueDates.length} fechas`;

    const summaryHead = [
      'Código',
      'Zona / Acopio',
      'Material',
      ...(includeDensity ? ['Densidad\n(t/m³)'] : []),
      'Vuelo',
      'Fecha',
      'Relleno\n(+ m³)',
      'Desmonte\n(- m³)',
      'Vol. Neto\n(m³)',
      'Tonelaje\n(t)',
    ];
    if (hasAnyMaterialCost) {
      summaryHead.push('Coste\nTotal (€)');
    }

    const summaryColDefs: Array<Record<string, unknown>> = hasAnyMaterialCost
      ? [
          { cellWidth: includeDensity ? 12 : 13, halign: 'center', fontStyle: 'bold' },
          { cellWidth: includeDensity ? 23 : 27.5, fontStyle: 'bold' },
          { cellWidth: includeDensity ? 17 : 20.5 },
          ...(includeDensity ? [{ cellWidth: 14.5, halign: 'right' }] : []),
          { cellWidth: includeDensity ? 19 : 22, halign: 'center' },
          { cellWidth: 17, halign: 'center' },
          { cellWidth: includeDensity ? 15.5 : 16.5, halign: 'right', textColor: [16, 149, 93] },
          { cellWidth: includeDensity ? 16 : 16.5, halign: 'right', textColor: [220, 38, 38] },
          { cellWidth: includeDensity ? 15.5 : 16, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
          { cellWidth: includeDensity ? 15.5 : 16, halign: 'right', fontStyle: 'bold' },
          { cellWidth: 17, halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105] },
        ]
      : [
          { cellWidth: includeDensity ? 13 : 14, halign: 'center', fontStyle: 'bold' },
          { cellWidth: includeDensity ? 25 : 30, fontStyle: 'bold' },
          { cellWidth: includeDensity ? 19 : 23 },
          ...(includeDensity ? [{ cellWidth: 15, halign: 'right' }] : []),
          { cellWidth: includeDensity ? 22 : 25, halign: 'center' },
          { cellWidth: 18, halign: 'center' },
          { cellWidth: includeDensity ? 17.5 : 18, halign: 'right', textColor: [16, 149, 93] },
          { cellWidth: includeDensity ? 17.5 : 18, halign: 'right', textColor: [220, 38, 38] },
          { cellWidth: includeDensity ? 17.5 : 18, halign: 'right', fontStyle: 'bold', textColor: [2, 132, 199] },
          { cellWidth: includeDensity ? 17.5 : 18, halign: 'right', fontStyle: 'bold' },
        ];
    const summaryColumnStyles: Record<number, Record<string, unknown>> = {};
    summaryColDefs.forEach((col, i) => {
      summaryColumnStyles[i] = col;
    });

    zoneSectionsData.forEach((row, zIdx) => {
      if (curY + 26 > pageHeight - 15) {
        doc.addPage();
        curY = 18;
      }

      const zAccent = getZonePdfAccent(zIdx);
      const subHeaderH = 6.8;
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(zAccent.border[0], zAccent.border[1], zAccent.border[2]);
      doc.setLineWidth(0.25);
      doc.roundedRect(margin, curY, contentWidth, subHeaderH, 1.2, 1.2, 'FD');
      doc.setFillColor(zAccent.primary[0], zAccent.primary[1], zAccent.primary[2]);
      doc.rect(margin, curY, 2.2, subHeaderH, 'F');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.5);
      doc.setTextColor(15, 23, 42);
      const zTitleText = `ZONA ${zIdx + 1}: ${row.zone.name}${row.zone.code ? ` (${row.zone.code})` : ''}`;
      doc.text(truncateChartText(zTitleText, 78), margin + 4.2, curY + 4.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(71, 85, 105);
      const zMetaRight = `${row.surveys.length} ${row.surveys.length === 1 ? 'vuelo' : 'vuelos'} · ${row.stockpiles.length} ${row.stockpiles.length === 1 ? 'acopio' : 'acopios'}`;
      doc.text(zMetaRight, margin + contentWidth - 3, curY + 4.5, { align: 'right' });

      curY += subHeaderH + 1.8;

      const useZoneStockpiles = row.stockpiles.length > 0;
      const zoneTableBody: string[][] =
        row.surveys.length > 0
          ? row.surveys.map((s) => {
              const sStockpiles = row.stockpiles.filter((st) => st.surveyId === s.id);
              const sFill = useZoneStockpiles
                ? sStockpiles.reduce((acc, st) => acc + (st.fillVolumeM3 || 0), 0)
                : s.fillVolumeM3 || 0;
              const sCut = useZoneStockpiles
                ? sStockpiles.reduce((acc, st) => acc + (st.cutVolumeM3 || 0), 0)
                : s.cutVolumeM3 || 0;
              const sNet = useZoneStockpiles
                ? sStockpiles.reduce((acc, st) => acc + (st.netVolumeM3 || 0), 0)
                : s.netVolumeM3 || 0;
              const sDefaultDens = sStockpiles[0]?.densityTonM3 || row.dens || 1.68;
              const sTons = useZoneStockpiles
                ? Math.round(sStockpiles.reduce((acc, st) => acc + (st.tonnageEst || 0), 0) * 10) / 10
                : Math.round((s.tonnageEst || Math.abs(sNet) * sDefaultDens) * 10) / 10;
              const sDens =
                Math.abs(sNet) > 0 && sTons > 0
                  ? Math.round((sTons / Math.abs(sNet)) * 100) / 100
                  : sDefaultDens;
              const sMatSummary =
                Array.from(new Set(sStockpiles.map((st) => st.material).filter(Boolean)))
                  .slice(0, 2)
                  .join(', ') || 'Áridos';
              const sHasCost = includeCosts && sStockpiles.some(hasStockpileMaterialCost);
              const sTotalCost = sHasCost
                ? Math.round(
                    sStockpiles.reduce((acc, st) => acc + (getStockpileTotalCostEur(st) ?? 0), 0) * 100
                  ) / 100
                : null;

              const cells = [
                row.zone.code,
                row.zone.name,
                sMatSummary,
                ...(includeDensity ? [`${formatEsNumber(sDens, 2)}`] : []),
                getFlightDisplayName(s),
                formatDateEu(s.surveyDate) || '—',
                `+${formatEsNumber(sFill)}`,
                `-${formatEsNumber(sCut)}`,
                `${formatEsNumber(sNet)}`,
                `${formatEsNumber(sTons, 1)}`,
              ];
              if (hasAnyMaterialCost) {
                cells.push(sTotalCost !== null ? `${formatEsNumber(sTotalCost, 2)}` : '—');
              }
              return cells;
            })
          : [
              (() => {
                const zoneMaterialSummary =
                  Array.from(new Set(row.stockpiles.map((st) => st.material).filter(Boolean)))
                    .slice(0, 2)
                    .join(', ') || 'Áridos';
                const cells = [
                  row.zone.code,
                  row.zone.name,
                  zoneMaterialSummary,
                  ...(includeDensity ? [`${formatEsNumber(row.dens, 2)}`] : []),
                  currentSurvey ? getFlightDisplayName(currentSurvey) : 'Sin vuelo',
                  summaryDateFoot,
                  `+${formatEsNumber(row.fill)}`,
                  `-${formatEsNumber(row.cut)}`,
                  `${formatEsNumber(row.net)}`,
                  `${formatEsNumber(row.tons, 1)}`,
                ];
                if (hasAnyMaterialCost) {
                  cells.push(row.totalCostEur !== null ? `${formatEsNumber(row.totalCostEur, 2)}` : '—');
                }
                return cells;
              })(),
            ];

      const zoneTableFoot = [
        '',
        `Total ${row.zone.name}`,
        '',
        ...(includeDensity ? [`${formatEsNumber(row.dens, 2)}`] : []),
        `${row.surveys.length} vuelos`,
        '',
        `+${formatEsNumber(row.fill)}`,
        `-${formatEsNumber(row.cut)}`,
        `${formatEsNumber(row.net)}`,
        `${formatEsNumber(row.tons, 1)}`,
      ];
      if (hasAnyMaterialCost) {
        zoneTableFoot.push(row.totalCostEur !== null ? `${formatEsNumber(row.totalCostEur, 2)}` : '—');
      }

      autoTable(doc, {
        startY: curY,
        head: [summaryHead],
        body: zoneTableBody,
        ...(zoneTableBody.length > 1 ? { foot: [zoneTableFoot] } : {}),
        theme: 'grid',
        headStyles: {
          fillColor: [11, 15, 23],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: hasAnyMaterialCost ? 7.8 : 8.3,
          halign: 'center',
          valign: 'middle',
          cellPadding: hasAnyMaterialCost
            ? { top: 1.9, bottom: 1.9, left: 0.7, right: 0.7 }
            : { top: 2.0, bottom: 2.0, left: 0.9, right: 0.9 },
        },
        footStyles: {
          fillColor: [224, 242, 254],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          fontSize: hasAnyMaterialCost ? 7.8 : 8.3,
          halign: 'center',
          cellPadding: hasAnyMaterialCost
            ? { top: 1.9, bottom: 1.9, left: 0.7, right: 0.7 }
            : { top: 2.0, bottom: 2.0, left: 0.9, right: 0.9 },
        },
        bodyStyles: {
          fontSize: hasAnyMaterialCost ? 7.8 : 8.3,
          textColor: [51, 65, 85],
          cellPadding: hasAnyMaterialCost
            ? { top: 1.8, bottom: 1.8, left: 0.7, right: 0.7 }
            : { top: 1.9, bottom: 1.9, left: 0.9, right: 0.9 },
        },
        columnStyles: summaryColumnStyles,
        margin: { left: margin, right: margin },
      });

      // @ts-expect-error autoTable extends doc with lastAutoTable
      curY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 5 : curY + 28;
    });

    // Multi-zone, multi-flight consolidated comparison table & grouped chart
    if (filteredSurveys.length >= 2) {
      interface ConsolidatedFlightGroup {
        key: string;
        flightCode: string;
        flightName: string;
        surveyDate: string;
        surveyIds: Set<number>;
        surveys: Survey[];
      }
      const flightGroupsMap = new Map<string, ConsolidatedFlightGroup>();
      filteredSurveys.forEach((s) => {
        const key = `${s.flightCode.trim()}|${s.surveyDate}`;
        let grp = flightGroupsMap.get(key);
        if (!grp) {
          grp = {
            key,
            flightCode: s.flightCode,
            flightName: getFlightDisplayName(s),
            surveyDate: s.surveyDate,
            surveyIds: new Set<number>(),
            surveys: [],
          };
          flightGroupsMap.set(key, grp);
        } else if (!grp.surveys.some((prev) => prev.notes?.trim()) && s.notes?.trim()) {
          grp.flightName = getFlightDisplayName(s);
        }
        grp.surveyIds.add(s.id);
        grp.surveys.push(s);
      });

      const consolidatedFlights = Array.from(flightGroupsMap.values());
      if (consolidatedFlights.length >= 2) {
        if (curY + 34 > pageHeight - 15) {
          doc.addPage();
          curY = 18;
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        doc.text(
          `${sectionIdx}B. COMPARATIVA CONSOLIDADA POR ZONA ENTRE VUELOS (${consolidatedFlights.length} VUELOS)`,
          margin,
          curY
        );
        curY += 3.5;

        interface ZoneFlightValue {
          netM3: number;
          tons: number;
          hasData: boolean;
        }
        const zoneMatrix = zoneSectionsData.map((zRow) => {
          const perFlight = new Map<string, ZoneFlightValue>();
          consolidatedFlights.forEach((fg) => {
            const matchingSurveys = zRow.surveys.filter((s) => fg.surveyIds.has(s.id));
            if (matchingSurveys.length === 0) {
              perFlight.set(fg.key, { netM3: 0, tons: 0, hasData: false });
              return;
            }
            const matchingSurveyIds = new Set(matchingSurveys.map((s) => s.id));
            const matchingStockpiles = zRow.stockpiles.filter((st) =>
              matchingSurveyIds.has(st.surveyId)
            );
            const netM3 =
              matchingStockpiles.length > 0
                ? matchingStockpiles.reduce((acc, st) => acc + (st.netVolumeM3 || 0), 0)
                : matchingSurveys.reduce((acc, s) => acc + (s.netVolumeM3 || 0), 0);
            const tons =
              matchingStockpiles.length > 0
                ? Math.round(
                    matchingStockpiles.reduce((acc, st) => acc + (st.tonnageEst || 0), 0) * 10
                  ) / 10
                : Math.round(
                    matchingSurveys.reduce((acc, s) => acc + (s.tonnageEst || 0), 0) * 10
                  ) / 10;
            perFlight.set(fg.key, { netM3, tons, hasData: true });
          });

          const present = consolidatedFlights
            .map((fg) => perFlight.get(fg.key))
            .filter((v): v is ZoneFlightValue => Boolean(v && v.hasData));
          let diffNetM3: number | null = null;
          let diffTons: number | null = null;
          let pctChange: number | null = null;
          if (present.length >= 2) {
            const first = present[0];
            const last = present[present.length - 1];
            diffNetM3 = last.netM3 - first.netM3;
            diffTons = Math.round((last.tons - first.tons) * 10) / 10;
            pctChange =
              Math.abs(first.netM3) > 0.01 ? (diffNetM3 / Math.abs(first.netM3)) * 100 : null;
          }
          return {
            zone: zRow.zone,
            perFlight,
            diffNetM3,
            diffTons,
            pctChange,
          };
        });

        const maxCols = 4;
        const flightChunks: ConsolidatedFlightGroup[][] = [];
        for (let i = 0; i < consolidatedFlights.length; i += maxCols) {
          flightChunks.push(consolidatedFlights.slice(i, i + maxCols));
        }

        flightChunks.forEach((slice, sIdx) => {
          const isLast = sIdx === flightChunks.length - 1;
          const zoneColW = isLast ? 38 : 42;
          const varColW = isLast ? 30 : 0;
          const fColW = (contentWidth - zoneColW - varColW) / slice.length;

          const head = [
            'Zona',
            ...slice.map((fg) => `${fg.flightName}\n(${formatDateEu(fg.surveyDate)})\n(m³ / t)`),
          ];
          if (isLast) {
            head.push(
              `Variación (m³ / t)\n(${consolidatedFlights[0].flightName} -> ${
                consolidatedFlights[consolidatedFlights.length - 1].flightName
              })`
            );
          }

          const body = zoneMatrix.map((row) => {
            const cells = [
              row.zone.name,
              ...slice.map((fg) => {
                const v = row.perFlight.get(fg.key);
                if (!v || !v.hasData) return '—';
                return `${formatEsNumber(v.netM3)}\n${formatEsNumber(v.tons, 1)}`;
              }),
            ];
            if (isLast) {
              if (row.diffNetM3 === null || row.diffTons === null) {
                cells.push('Solo 1 vuelo');
              } else {
                const pctStr =
                  row.pctChange !== null ? ` (${formatSignedNumber(row.pctChange, 1)}%)` : '';
                cells.push(
                  `${formatSignedNumber(row.diffNetM3)}${pctStr}\n${formatSignedNumber(
                    row.diffTons,
                    1
                  )}`
                );
              }
            }
            return cells;
          });

          const colStyles: Record<number, Record<string, unknown>> = {
            0: { cellWidth: zoneColW, fontStyle: 'bold', halign: 'left' },
          };
          slice.forEach((_, idx) => {
            colStyles[1 + idx] = { cellWidth: fColW, halign: 'right' };
          });
          const varIdx = 1 + slice.length;
          if (isLast) {
            colStyles[varIdx] = { cellWidth: varColW, halign: 'right', fontStyle: 'bold' };
          }

          autoTable(doc, {
            startY: curY,
            head: [head],
            body,
            theme: 'grid',
            headStyles: {
              fillColor: [11, 15, 23],
              textColor: [255, 255, 255],
              fontStyle: 'bold',
              fontSize: slice.length >= 4 ? 7.9 : 8.4,
              halign: 'center',
              valign: 'middle',
              cellPadding: { top: 1.9, bottom: 1.9, left: 1.0, right: 1.0 },
            },
            bodyStyles: {
              fontSize: slice.length >= 4 ? 7.9 : 8.4,
              textColor: [51, 65, 85],
              valign: 'middle',
              cellPadding: { top: 1.8, bottom: 1.8, left: 1.0, right: 1.0 },
            },
            columnStyles: colStyles,
            didParseCell: (data) => {
              if (isLast && data.section === 'body' && data.column.index === varIdx) {
                const r = zoneMatrix[data.row.index];
                if (!r || r.diffNetM3 === null) data.cell.styles.textColor = [100, 116, 139];
                else if (r.diffNetM3 > 0) data.cell.styles.textColor = [5, 150, 105];
                else if (r.diffNetM3 < 0) data.cell.styles.textColor = [220, 38, 38];
              }
            },
            margin: { left: margin, right: margin },
          });

          // @ts-expect-error autoTable extends doc with lastAutoTable
          curY = doc.lastAutoTable ? doc.lastAutoTable.finalY + 4 : curY + 32;
        });

        curY = drawMultiFlightComparisonBarChartSection(
          doc,
          zoneMatrix.map((row) => ({
            name: row.zone.name,
            subLabel: row.zone.code,
            values: consolidatedFlights.map((fg) => {
              const v = row.perFlight.get(fg.key);
              return v && v.hasData ? v.netM3 : null;
            }),
          })),
          consolidatedFlights.map((fg) => ({
            label: formatDateEu(fg.surveyDate) || fg.flightCode,
          })),
          curY,
          `${sectionIdx}C. GRÁFICA COMPARATIVA POR ZONA ENTRE VUELOS`,
          margin,
          contentWidth,
          pageHeight,
          `Comparativa de Volumen Neto (m³) por zona entre los ${consolidatedFlights.length} vuelos seleccionados`
        );
      }
    }
  }

  // ==========================================
  // 7. COMPARATIVE FLIGHT HIGHLIGHT (If specified)
  // ==========================================
  let nextSectionY = curY;

  if (surveyA && surveyB) {
    const diffFill = surveyB.fillVolumeM3 - surveyA.fillVolumeM3;
    const diffCut = surveyB.cutVolumeM3 - surveyA.cutVolumeM3;
    const diffNet = surveyB.netVolumeM3 - surveyA.netVolumeM3;
    const diffTons = surveyB.tonnageEst - surveyA.tonnageEst;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.0);
    const compTitleLines = doc.splitTextToSize(
      `RESUMEN COMPARATIVO BI-TEMPORAL: ${getFlightDisplayName(surveyA)} (${formatDateEu(surveyA.surveyDate)})  ->  ${getFlightDisplayName(surveyB)} (${formatDateEu(surveyB.surveyDate)})`,
      contentWidth - 8
    ) as string[];
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.4);
    const compBodyLines = doc.splitTextToSize(
      `Variación Relleno: ${diffFill >= 0 ? '+' : ''}${formatEsNumber(diffFill)} m³   |   Variación Desmonte: ${diffCut >= 0 ? '+' : ''}${formatEsNumber(diffCut)} m³   |   Balance Neto: ${diffNet >= 0 ? '+' : ''}${formatEsNumber(diffNet)} m³ (${diffTons >= 0 ? '+' : ''}${formatEsNumber(diffTons)} t)`,
      contentWidth - 8
    ) as string[];
    const compBoxH = Math.max(17, 5.5 + compTitleLines.length * 4.5 + compBodyLines.length * 4.3 + 2.5);

    if (nextSectionY + compBoxH + 4 > pageHeight - 12) {
      doc.addPage();
      nextSectionY = 18;
    }

    doc.setFillColor(240, 249, 255); // Sky-50
    doc.setDrawColor(186, 230, 253);
    doc.roundedRect(margin, nextSectionY, contentWidth, compBoxH, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.0);
    doc.setTextColor(3, 105, 161);
    doc.text(compTitleLines, margin + 4, nextSectionY + 5.5);

    doc.setFontSize(8.4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(compBodyLines, margin + 4, nextSectionY + 6.5 + compTitleLines.length * 4.5);

    nextSectionY += compBoxH + 3.5;
  }

  let finalContentY = nextSectionY;

  // ==========================================
  // 8. FINAL SUMMARY ANNEX: INDIVIDUAL STOCKPILE SUMMARY CARDS GROUPED BY FLIGHT (DATE DESC) & ZONE
  //    (Omitted in 'simple' report mode)
  // ==========================================
  if (!isSimple) {
    const getSafeDateTs = (dateStr?: string | null): number => {
      const ts = parseDateTimestamp(dateStr);
      return Number.isFinite(ts) ? ts : -1;
    };

    const rawEntries = zoneSectionsData.flatMap((zData) =>
      zData.stockpiles.map((st) => {
        const survey = filteredSurveyById.get(st.surveyId) || zData.latest || currentSurvey;
        return {
          stockpile: st,
          zone: zData.zone,
          defaultDens: zData.dens,
          survey,
          thumb: isPhotographic && st.photoUrl ? thumbMap.get(st.photoUrl.trim()) || null : null,
        };
      })
    );

    if (rawEntries.length > 0) {
      // Group by Flight (newest date first) -> Zone -> Stockpiles
      interface ZoneGroup {
        zone: Zone;
        entries: typeof rawEntries;
      }
      interface FlightGroup {
        key: string;
        flightCode: string;
        flightName: string;
        surveyDate: string;
        dateTs: number;
        survey?: Survey;
        zonesMap: Map<number, ZoneGroup>;
      }

      const flightGroupsMap = new Map<string, FlightGroup>();
      rawEntries.forEach((entry) => {
        const fCode = entry.survey?.flightCode?.trim() || 'Sin vuelo';
        const fName = getFlightDisplayName(entry.survey);
        const fDate = entry.survey?.surveyDate || '';
        const fKey = `${fCode}|${fDate}`;
        let fGroup = flightGroupsMap.get(fKey);
        if (!fGroup) {
          fGroup = {
            key: fKey,
            flightCode: fCode,
            flightName: fName,
            surveyDate: fDate,
            dateTs: getSafeDateTs(fDate),
            survey: entry.survey,
            zonesMap: new Map<number, ZoneGroup>(),
          };
          flightGroupsMap.set(fKey, fGroup);
        } else if (entry.survey) {
          if (!fGroup.survey?.notes?.trim() && entry.survey.notes?.trim()) {
            fGroup.flightName = getFlightDisplayName(entry.survey);
          }
          const prevHasPhoto = Boolean(fGroup.survey?.photoUrl?.trim());
          const currHasPhoto = Boolean(entry.survey.photoUrl?.trim());
          if (!fGroup.survey || (!prevHasPhoto && currHasPhoto)) {
            fGroup.survey = entry.survey;
          }
        }
        let zGroup = fGroup.zonesMap.get(entry.zone.id);
        if (!zGroup) {
          zGroup = { zone: entry.zone, entries: [] };
          fGroup.zonesMap.set(entry.zone.id, zGroup);
        }
        zGroup.entries.push(entry);
      });

      const sortedFlightGroups = Array.from(flightGroupsMap.values())
        .sort((a, b) => {
          if (b.dateTs !== a.dateTs) return b.dateTs - a.dateTs;
          return a.flightCode.localeCompare(b.flightCode, 'es', { numeric: true });
        })
        .map((fg) => ({
          ...fg,
          zones: Array.from(fg.zonesMap.values())
            .sort((a, b) =>
              (a.zone.code || a.zone.name).localeCompare(b.zone.code || b.zone.name, 'es', {
                numeric: true,
              })
            )
            .map((zg) => ({
              ...zg,
              entries: [...zg.entries].sort((a, b) =>
                (a.stockpile.code || a.stockpile.name).localeCompare(
                  b.stockpile.code || b.stockpile.name,
                  'es',
                  { numeric: true }
                )
              ),
            })),
        }));

      doc.addPage();
      let annexY = 18;

      const drawAnnexHeader = (yPos: number, isContinuation: boolean): number => {
        doc.setFillColor(14, 116, 144); // Cyan-700
        doc.roundedRect(margin, yPos, contentWidth, 11, 1.5, 1.5, 'F');

        const leftPad = 4;
        const rightPad = 4.5;
        const dateText = `Fecha: ${datesSummaryLabel}`;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.4);
        doc.setTextColor(224, 242, 254);
        const dateW = doc.getTextWidth(dateText);
        doc.text(dateText, margin + contentWidth - rightPad, yPos + 7.2, { align: 'right' });

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.6);
        doc.setTextColor(255, 255, 255);
        const rawTitle = isPhotographic
          ? isSingleZoneQuarry
            ? isContinuation
              ? 'ANEJO FOTOGRÁFICO — RESUMEN POR VUELO Y ACOPIO (CONT.)'
              : 'ANEJO FOTOGRÁFICO — RESUMEN POR VUELO Y ACOPIO'
            : isContinuation
              ? 'ANEJO FOTOGRÁFICO — RESUMEN POR VUELO, ZONA Y ACOPIO (CONT.)'
              : 'ANEJO FOTOGRÁFICO — RESUMEN POR VUELO, ZONA Y ACOPIO'
          : isSingleZoneQuarry
            ? isContinuation
              ? 'RESUMEN INDIVIDUAL POR VUELO Y ACOPIO (CONT.)'
              : 'RESUMEN INDIVIDUAL POR VUELO Y ACOPIO'
            : isContinuation
              ? 'RESUMEN INDIVIDUAL POR VUELO, ZONA Y ACOPIO (CONT.)'
              : 'RESUMEN INDIVIDUAL POR VUELO, ZONA Y ACOPIO';
        const maxTitleW = Math.max(40, contentWidth - leftPad - rightPad - dateW - 5);
        const titleLines = doc.splitTextToSize(rawTitle, maxTitleW) as string[];
        doc.text(titleLines[0] || rawTitle, margin + leftPad, yPos + 7.2);

        return yPos + 14.5;
      };

      const drawFlightBanner = (
        yPos: number,
        flightName: string,
        surveyDate: string,
        zoneCount: number,
        stockpileCount: number,
        flightThumb: PdfThumbnailAsset | null
      ): number => {
        const hasPhoto = isPhotographic && Boolean(flightThumb);
        const bannerH = hasPhoto ? 21 : 9.5;
        doc.setFillColor(15, 23, 42); // Slate-900
        doc.roundedRect(margin, yPos, contentWidth, bannerH, 1.5, 1.5, 'F');
        doc.setFillColor(245, 158, 11); // Amber-500 left accent
        doc.rect(margin, yPos, 2.2, bannerH, 'F');

        const dateLabel = surveyDate ? formatDateEu(surveyDate) : 'Sin fecha';
        const countsText = isSingleZoneQuarry
          ? `${stockpileCount} ${stockpileCount === 1 ? 'acopio' : 'acopios'}`
          : `${zoneCount} ${zoneCount === 1 ? 'zona' : 'zonas'} · ${stockpileCount} ${
              stockpileCount === 1 ? 'acopio' : 'acopios'
            }`;

        if (hasPhoto && flightThumb) {
          const thumbW = 28;
          const thumbH = 16;
          const thumbX = margin + contentWidth - thumbW - 2.5;
          const thumbY = yPos + (bannerH - thumbH) / 2;
          const textMaxW = contentWidth - 4.5 - thumbW - 6;

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.6);
          doc.setTextColor(255, 255, 255);
          const bannerTitle = doc.splitTextToSize(
            `VUELO: ${flightName}   ·   FECHA: ${dateLabel}`,
            textMaxW
          ) as string[];
          doc.text(
            bannerTitle[0] || `VUELO: ${flightName}`,
            margin + 4.5,
            yPos + 8.4
          );

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.2);
          doc.setTextColor(148, 163, 184);
          doc.text(countsText, margin + 4.5, yPos + 14.6);

          drawPdfThumbInBox(doc, flightThumb, thumbX, thumbY, thumbW, thumbH, [100, 116, 139]);
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.2);
          doc.setTextColor(148, 163, 184);
          const countsW = doc.getTextWidth(countsText);
          doc.text(countsText, margin + contentWidth - 3.5, yPos + 6.3, { align: 'right' });

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.4);
          doc.setTextColor(255, 255, 255);
          const maxLeftW = Math.max(40, contentWidth - 4.5 - 3.5 - countsW - 4);
          const bannerTitle = doc.splitTextToSize(
            `VUELO: ${flightName}   ·   FECHA: ${dateLabel}`,
            maxLeftW
          ) as string[];
          doc.text(bannerTitle[0] || `VUELO: ${flightName}`, margin + 4.5, yPos + 6.3);
        }
        return yPos + bannerH + 2;
      };

      const drawZoneBanner = (
        yPos: number,
        z: Zone,
        zoneOrderIdx: number,
        flightName: string,
        surveyDate: string,
        stockpileCount: number,
        zoneThumb: PdfThumbnailAsset | null
      ): number => {
        const hasPhoto = isPhotographic && Boolean(zoneThumb);
        const bannerH = hasPhoto ? 18.5 : 8.6;
        const zoneAccent = getZonePdfAccent(zoneOrderIdx);
        const zoneBadgeText = z.code ? `Z${zoneOrderIdx + 1} · ${z.code}` : `Z${zoneOrderIdx + 1}`;
        doc.setFillColor(240, 249, 255); // Sky-50
        doc.setDrawColor(zoneAccent.border[0], zoneAccent.border[1], zoneAccent.border[2]);
        doc.setLineWidth(0.28);
        doc.roundedRect(margin, yPos, contentWidth, bannerH, 1.2, 1.2, 'FD');
        doc.setFillColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
        doc.rect(margin, yPos, 2.0, bannerH, 'F');

        const dateLabel = surveyDate ? formatDateEu(surveyDate) : 'Sin fecha';
        const subtitleText = `Vuelo: ${truncateChartText(flightName, 28)} (${dateLabel}) · ${stockpileCount} ${
          stockpileCount === 1 ? 'acopio' : 'acopios'
        }`;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(7.0);
        const zPillW = Math.max(9, doc.getTextWidth(zoneBadgeText) + 3.8);
        const zPillY = hasPhoto ? yPos + 2.8 : yPos + 1.9;
        const zTitleX = margin + 3.6;
        const zPillGap = 2.2;

        if (hasPhoto && zoneThumb) {
          const thumbW = 25;
          const thumbH = 14.5;
          const thumbX = margin + contentWidth - thumbW - 2.5;
          const thumbY = yPos + (bannerH - thumbH) / 2;

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(9.0);
          doc.setTextColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
          const maxZoneW = Math.max(35, contentWidth - 3.6 - thumbW - 6 - zPillW - zPillGap);
          const zoneLines = doc.splitTextToSize(`ZONA ${z.name}`, maxZoneW) as string[];
          const drawnZoneText = zoneLines[0] || `ZONA ${z.name}`;
          doc.text(drawnZoneText, zTitleX, yPos + 6.4);

          const zPillX = zTitleX + doc.getTextWidth(drawnZoneText) + zPillGap;
          doc.setFillColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
          doc.roundedRect(zPillX, zPillY, zPillW, 4.6, 0.8, 0.8, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.0);
          doc.setTextColor(255, 255, 255);
          doc.text(zoneBadgeText, zPillX + zPillW / 2, zPillY + 3.3, { align: 'center' });

          doc.setFont('helvetica', 'normal');
          doc.setFontSize(8.0);
          doc.setTextColor(51, 65, 85);
          doc.text(subtitleText, margin + 3.8, yPos + 13.2);

          drawPdfThumbInBox(doc, zoneThumb, thumbX, thumbY, thumbW, thumbH, [125, 211, 252]);
        } else {
          doc.setFont('helvetica', 'normal');
          doc.setFontSize(7.8);
          doc.setTextColor(51, 65, 85);
          const subW = doc.getTextWidth(subtitleText);
          doc.text(subtitleText, margin + contentWidth - 3.5, yPos + 5.6, { align: 'right' });

          doc.setFont('helvetica', 'bold');
          doc.setFontSize(8.8);
          doc.setTextColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
          const maxZoneW = Math.max(30, contentWidth - 3.6 - 3.5 - subW - 4 - zPillW - zPillGap);
          const zoneLines = doc.splitTextToSize(`ZONA ${z.name}`, maxZoneW) as string[];
          const drawnZoneText = zoneLines[0] || `ZONA ${z.name}`;
          doc.text(drawnZoneText, zTitleX, yPos + 5.6);

          const zPillX = zTitleX + doc.getTextWidth(drawnZoneText) + zPillGap;
          doc.setFillColor(zoneAccent.primary[0], zoneAccent.primary[1], zoneAccent.primary[2]);
          doc.roundedRect(zPillX, zPillY, zPillW, 4.6, 0.8, 0.8, 'F');
          doc.setFont('helvetica', 'bold');
          doc.setFontSize(7.0);
          doc.setTextColor(255, 255, 255);
          doc.text(zoneBadgeText, zPillX + zPillW / 2, zPillY + 3.3, { align: 'center' });
        }
        return yPos + bannerH + 1.8;
      };

      annexY = drawAnnexHeader(annexY, false);

      const getAnnexCardHeight = (st: Stockpile): number =>
        includeCosts && hasStockpileMaterialCost(st)
          ? isPhotographic
            ? 73.5
            : 62
          : isPhotographic
            ? 62.5
            : 51;
      const cardGap = 4.5;

      sortedFlightGroups.forEach((fGroup) => {
        const totalInFlight = fGroup.zones.reduce((sum, zg) => sum + zg.entries.length, 0);
        const surveyZoneCount = fGroup.survey
          ? Math.max(getSurveyZoneIds(fGroup.survey).length, fGroup.zones.length)
          : fGroup.zones.length;
        const isSingleZoneInFlight = !isMultiZone || surveyZoneCount <= 1;
        const singleZoneInFlight = isSingleZoneInFlight ? fGroup.zones[0]?.zone : undefined;

        const flightPhotoUrl = isPhotographic
          ? fGroup.survey?.photoUrl?.trim() ||
            (isSingleZoneInFlight && singleZoneInFlight
              ? fGroup.survey?.zonePhotos?.[singleZoneInFlight.id]?.photoUrl?.trim() ||
                singleZoneInFlight.photoUrl?.trim() ||
                ''
              : '')
          : '';
        const flightThumb = flightPhotoUrl ? thumbMap.get(flightPhotoUrl) || null : null;
        const flightBannerStep = isPhotographic && flightThumb ? 23 : 11.5;

        const firstZGroup = fGroup.zones[0];
        const firstCardInGroup = firstZGroup?.entries[0]?.stockpile;
        const firstCardH = firstCardInGroup ? getAnnexCardHeight(firstCardInGroup) : isPhotographic ? 62.5 : 51;
        const showZoneBannerPhotos = isPhotographic && isMultiZone && surveyZoneCount > 1;
        const firstZonePhotoUrl =
          showZoneBannerPhotos && firstZGroup
            ? fGroup.survey?.zonePhotos?.[firstZGroup.zone.id]?.photoUrl?.trim() ||
              firstZGroup.zone.photoUrl?.trim() ||
              ''
            : '';
        const firstZoneThumb = firstZonePhotoUrl ? thumbMap.get(firstZonePhotoUrl) || null : null;
        const firstZoneBannerStep = isSingleZoneQuarry
          ? 0
          : showZoneBannerPhotos && firstZoneThumb
            ? 20.3
            : 10.0;

        // Ensure flight banner + first zone banner + first card fit together without orphan headers
        if (annexY + flightBannerStep + firstZoneBannerStep + firstCardH > pageHeight - 13) {
          doc.addPage();
          annexY = drawAnnexHeader(18, true);
        }

        annexY = drawFlightBanner(
          annexY,
          fGroup.flightName,
          fGroup.surveyDate,
          fGroup.zones.length,
          totalInFlight,
          flightThumb
        );

        fGroup.zones.forEach((zGroup) => {
          const zonePhotoUrl = showZoneBannerPhotos
            ? fGroup.survey?.zonePhotos?.[zGroup.zone.id]?.photoUrl?.trim() ||
              zGroup.zone.photoUrl?.trim() ||
              ''
            : '';
          const zoneThumb = zonePhotoUrl ? thumbMap.get(zonePhotoUrl) || null : null;
          const zoneBannerStep = isSingleZoneQuarry
            ? 0
            : showZoneBannerPhotos && zoneThumb
              ? 20.3
              : 10.0;
          const zFirstCard = zGroup.entries[0]?.stockpile;
          const zFirstCardH = zFirstCard ? getAnnexCardHeight(zFirstCard) : isPhotographic ? 62.5 : 51;

          // Ensure zone banner + first card fit together
          if (annexY + zoneBannerStep + zFirstCardH > pageHeight - 13) {
            doc.addPage();
            annexY = drawAnnexHeader(18, true);
          }

          const matchedZoneIdx = targetZones.findIndex((tz) => tz.id === zGroup.zone.id);
          if (!isSingleZoneQuarry) {
            annexY = drawZoneBanner(
              annexY,
              zGroup.zone,
              matchedZoneIdx >= 0 ? matchedZoneIdx : 0,
              fGroup.flightName,
              fGroup.surveyDate,
              zGroup.entries.length,
              zoneThumb
            );
          }

          zGroup.entries.forEach((entry) => {
            const { stockpile: st, zone: z, defaultDens, survey, thumb } = entry;
            const hasCardCost = includeCosts && hasStockpileMaterialCost(st);
            const stTotalCostEur = hasCardCost ? getStockpileTotalCostEur(st) : null;
            const cardH = getAnnexCardHeight(st);

            if (annexY + cardH > pageHeight - 13) {
              doc.addPage();
              annexY = drawAnnexHeader(18, true);
              if (!isSingleZoneQuarry) {
                annexY = drawZoneBanner(
                  annexY,
                  z,
                  matchedZoneIdx >= 0 ? matchedZoneIdx : 0,
                  fGroup.flightName,
                  fGroup.surveyDate,
                  zGroup.entries.length,
                  zoneThumb
                );
              }
            }

            const areaVal =
              st.areaM2 ??
              Math.round(Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2);
            const stDens = st.densityTonM3 || defaultDens || 1.68;
            const flightLabel = survey
              ? `${getFlightDisplayName(survey)} (${formatDateEu(survey.surveyDate)})`
              : 'Sin vuelo';

            // Card outer frame
            doc.setFillColor(255, 255, 255);
            doc.setDrawColor(203, 213, 225);
            doc.setLineWidth(0.3);
            doc.roundedRect(margin, annexY, contentWidth, cardH, 2, 2, 'FD');

            // Card header bar
            doc.setFillColor(241, 245, 249);
            doc.roundedRect(margin, annexY, contentWidth, 10.5, 2, 2, 'F');
            doc.rect(margin, annexY + 6, contentWidth, 4.5, 'F'); // Square bottom edge of header bar
            doc.setFillColor(14, 116, 144);
            doc.rect(margin, annexY + 1, 2.2, 9.5, 'F');
            doc.setDrawColor(226, 232, 240);
            doc.line(margin, annexY + 10.5, margin + contentWidth, annexY + 10.5);

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.6);
            doc.setTextColor(15, 23, 42);
            doc.text(
              truncateChartText(`${st.code} — ${st.name}`, 44),
              margin + 4.5,
              annexY + 6.8
            );

            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8.0);
            doc.setTextColor(71, 85, 105);
            doc.text(
              truncateChartText(
                isSingleZoneQuarry
                  ? `Vuelo: ${flightLabel}`
                  : `Zona: ${z.name}  |  Vuelo: ${flightLabel}`,
                54
              ),
              margin + contentWidth - 3.5,
              annexY + 6.8,
              { align: 'right' }
            );

            const bodyY = annexY + 12.8;

            if (isPhotographic) {
              // Left: Photo frame
              const photoBoxX = margin + 3;
              const photoBoxW = 66;
              const photoBoxH = hasCardCost ? 57.5 : 46.5;

              doc.setFillColor(248, 250, 252);
              doc.setDrawColor(203, 213, 225);
              doc.roundedRect(photoBoxX, bodyY, photoBoxW, photoBoxH, 1.2, 1.2, 'FD');

              if (thumb) {
                const pad = 1.2;
                const availW = photoBoxW - pad * 2;
                const availH = photoBoxH - pad * 2;
                const scale = Math.min(availW / thumb.width, availH / thumb.height);
                const drawW = thumb.width * scale;
                const drawH = thumb.height * scale;
                const drawX = photoBoxX + (photoBoxW - drawW) / 2;
                const drawY = bodyY + (photoBoxH - drawH) / 2;
                try {
                  doc.addImage(thumb.dataUrl, 'JPEG', drawX, drawY, drawW, drawH, undefined, 'FAST');
                } catch {
                  doc.setFont('helvetica', 'italic');
                  doc.setFontSize(8.0);
                  doc.setTextColor(148, 163, 184);
                  doc.text('Error al cargar fotografía', photoBoxX + photoBoxW / 2, bodyY + photoBoxH / 2 + 1, {
                    align: 'center',
                  });
                }
              } else {
                doc.setFont('helvetica', 'italic');
                doc.setFontSize(8.2);
                doc.setTextColor(148, 163, 184);
                doc.text('Sin fotografía adjunta', photoBoxX + photoBoxW / 2, bodyY + photoBoxH / 2 + 1, {
                  align: 'center',
                });
              }

              // Right: 2-column Technical Summary Grid
              const infoX = margin + 72.5;
              const infoW = contentWidth - 75.5;
              const cellGap = 2.5;
              const colW = (infoW - cellGap) / 2;
              const cellH = 9.4;
              const rowStep = 10.8;

              const drawMetricCell = (
                cx: number,
                cy: number,
                label: string,
                value: string,
                valColor: [number, number, number] = [15, 23, 42]
              ) => {
                doc.setFillColor(248, 250, 252);
                doc.setDrawColor(226, 232, 240);
                doc.roundedRect(cx, cy, colW, cellH, 1, 1, 'FD');

                doc.setFont('helvetica', 'normal');
                doc.setFontSize(6.9);
                doc.setTextColor(100, 116, 139);
                doc.text(label, cx + 2.2, cy + 3.4);

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8.8);
                doc.setTextColor(valColor[0], valColor[1], valColor[2]);
                doc.text(truncateChartText(value, 28), cx + 2.2, cy + 7.8);
              };

              drawMetricCell(
                infoX,
                bodyY,
                includeDensity ? 'MATERIAL Y DENSIDAD' : 'MATERIAL',
                includeDensity
                  ? `${st.material || 'Áridos'} · ${formatEsNumber(stDens, 2)} t/m³`
                  : `${st.material || 'Áridos'}`
              );
              drawMetricCell(
                infoX + colW + cellGap,
                bodyY,
                'SUPERFICIE OCUPADA',
                `${formatEsNumber(areaVal)} m²`
              );
              drawMetricCell(
                infoX,
                bodyY + rowStep,
                'VOLUMEN RELLENO (+)',
                `+${formatEsNumber(st.fillVolumeM3)} m³`,
                [16, 149, 93]
              );
              drawMetricCell(
                infoX + colW + cellGap,
                bodyY + rowStep,
                'VOLUMEN DESMONTE (-)',
                `-${formatEsNumber(st.cutVolumeM3)} m³`,
                [220, 38, 38]
              );
              drawMetricCell(
                infoX,
                bodyY + rowStep * 2,
                'VOLUMEN NETO',
                `${formatEsNumber(st.netVolumeM3)} m³`,
                [2, 132, 199]
              );
              drawMetricCell(
                infoX + colW + cellGap,
                bodyY + rowStep * 2,
                'TONELAJE ESTIMADO',
                `${formatEsNumber(st.tonnageEst, 1)} t`,
                [15, 23, 42]
              );

              if (hasCardCost && stTotalCostEur !== null) {
                drawMetricCell(
                  infoX,
                  bodyY + rowStep * 3,
                  'COSTE MATERIAL (€/t)',
                  `${formatEsNumber(st.costPerTonEur!, 2)} €/t`,
                  [180, 83, 9]
                );
                drawMetricCell(
                  infoX + colW + cellGap,
                  bodyY + rowStep * 3,
                  'COSTE TOTAL ESTIMADO',
                  `${formatEsNumber(stTotalCostEur, 2)} €`,
                  [5, 150, 105]
                );
              }

              const notesY = bodyY + rowStep * (hasCardCost ? 4 : 3);
              const notesH = bodyY + photoBoxH - notesY;
              doc.setFillColor(248, 250, 252);
              doc.setDrawColor(226, 232, 240);
              doc.roundedRect(infoX, notesY, infoW, notesH, 1, 1, 'FD');

              doc.setFont('helvetica', 'bold');
              doc.setFontSize(6.9);
              doc.setTextColor(71, 85, 105);
              doc.text('OBSERVACIONES Y ARCHIVO FOTOGRÁFICO', infoX + 2.2, notesY + 3.6);

              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.8);
              doc.setTextColor(51, 65, 85);
              const notesText = st.notes?.trim()
                ? st.notes.trim()
                : 'Sin observaciones técnicas adicionales.';
              const photoRef = st.photoFileName ? `  ·  Archivo: ${st.photoFileName}` : '';
              const wrappedLines = doc.splitTextToSize(`${notesText}${photoRef}`, infoW - 4.4);
              doc.text(wrappedLines.slice(0, 2), infoX + 2.2, notesY + 7.8);
            } else {
              // Standard mode (no photo): full-width 3-column Technical Summary Grid
              const infoX = margin + 3;
              const infoW = contentWidth - 6;
              const cellGap = 2.5;
              const colW = (infoW - cellGap * 2) / 3;
              const cellH = 9.4;
              const rowStep = 10.8;

              const drawStdMetricCell = (
                cx: number,
                cy: number,
                label: string,
                value: string,
                valColor: [number, number, number] = [15, 23, 42],
                customW = colW
              ) => {
                doc.setFillColor(248, 250, 252);
                doc.setDrawColor(226, 232, 240);
                doc.roundedRect(cx, cy, customW, cellH, 1, 1, 'FD');

                doc.setFont('helvetica', 'normal');
                doc.setFontSize(6.9);
                doc.setTextColor(100, 116, 139);
                doc.text(label, cx + 2.2, cy + 3.4);

                doc.setFont('helvetica', 'bold');
                doc.setFontSize(8.8);
                doc.setTextColor(valColor[0], valColor[1], valColor[2]);
                doc.text(truncateChartText(value, 42), cx + 2.2, cy + 7.8);
              };

              // Row 1: Material (& Density) | Area | Net Volume
              drawStdMetricCell(
                infoX,
                bodyY,
                includeDensity ? 'MATERIAL Y DENSIDAD' : 'MATERIAL',
                includeDensity
                  ? `${st.material || 'Áridos'} · ${formatEsNumber(stDens, 2)} t/m³`
                  : `${st.material || 'Áridos'}`
              );
              drawStdMetricCell(
                infoX + colW + cellGap,
                bodyY,
                'SUPERFICIE OCUPADA',
                `${formatEsNumber(areaVal)} m²`
              );
              drawStdMetricCell(
                infoX + (colW + cellGap) * 2,
                bodyY,
                'VOLUMEN NETO',
                `${formatEsNumber(st.netVolumeM3)} m³`,
                [2, 132, 199]
              );

              // Row 2: Fill | Cut | Tonnage
              drawStdMetricCell(
                infoX,
                bodyY + rowStep,
                'VOLUMEN RELLENO (+)',
                `+${formatEsNumber(st.fillVolumeM3)} m³`,
                [16, 149, 93]
              );
              drawStdMetricCell(
                infoX + colW + cellGap,
                bodyY + rowStep,
                'VOLUMEN DESMONTE (-)',
                `-${formatEsNumber(st.cutVolumeM3)} m³`,
                [220, 38, 38]
              );
              drawStdMetricCell(
                infoX + (colW + cellGap) * 2,
                bodyY + rowStep,
                'TONELAJE ESTIMADO',
                `${formatEsNumber(st.tonnageEst, 1)} t`,
                [15, 23, 42]
              );

              if (hasCardCost && stTotalCostEur !== null) {
                drawStdMetricCell(
                  infoX,
                  bodyY + rowStep * 2,
                  'COSTE MATERIAL (€/t)',
                  `${formatEsNumber(st.costPerTonEur!, 2)} €/t`,
                  [180, 83, 9]
                );
                drawStdMetricCell(
                  infoX + colW + cellGap,
                  bodyY + rowStep * 2,
                  'COSTE TOTAL ESTIMADO (según toneladas)',
                  `${formatEsNumber(stTotalCostEur, 2)} €`,
                  [5, 150, 105],
                  colW * 2 + cellGap
                );
              }

              // Bottom Notes Strip (without photo reference)
              const notesY = bodyY + rowStep * (hasCardCost ? 3 : 2);
              const notesH = annexY + cardH - 2 - notesY;
              doc.setFillColor(248, 250, 252);
              doc.setDrawColor(226, 232, 240);
              doc.roundedRect(infoX, notesY, infoW, notesH, 1, 1, 'FD');

              doc.setFont('helvetica', 'bold');
              doc.setFontSize(6.9);
              doc.setTextColor(71, 85, 105);
              doc.text('OBSERVACIONES', infoX + 2.2, notesY + 3.6);

              doc.setFont('helvetica', 'normal');
              doc.setFontSize(7.8);
              doc.setTextColor(51, 65, 85);
              const notesText = st.notes?.trim()
                ? st.notes.trim()
                : 'Sin observaciones técnicas adicionales.';
              const wrappedLines = doc.splitTextToSize(notesText, infoW - 4.4);
              doc.text(wrappedLines.slice(0, 2), infoX + 2.2, notesY + 7.8);
            }

            annexY += cardH + cardGap;
          });
        });

        annexY += 2;
      });

      finalContentY = Math.max(18, annexY - cardGap - 2);
    }
  }

  // ==========================================
  // 8B. OFFICIAL ENGINEERING CERTIFICATION & VISADO (Always at end & bottom of final page)
  // ==========================================
  {
    const collabLogoThumb = await loadStockpileThumbnailForPdf('/assets/aistudio/logo2_e6b26d75.jpg');
    const certBoxH = 29;
    const certTargetY = pageHeight - 13.5 - certBoxH;
    if (finalContentY + 4 > certTargetY) {
      doc.addPage();
    }
    const certY = certTargetY;

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(margin, certY, contentWidth, certBoxH, 2, 2, 'FD');

    const dividerX = margin + contentWidth - 65;
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.25);
    doc.line(dividerX, certY + 3.0, dividerX, certY + certBoxH - 3.0);

    // Left column: Technical Certification & CSV
    const leftX = margin + 4;
    const leftMaxW = dividerX - leftX - 3.0;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.6);
    doc.setTextColor(30, 41, 59);
    const certTitleLines = doc.splitTextToSize(
      'CERTIFICACIÓN TÉCNICA Y GARANTÍA DE EXACTITUD GEOMÉTRICA',
      leftMaxW
    ) as string[];
    doc.text(certTitleLines, leftX, certY + 6.4);

    let leftCurY = certY + 6.4 + certTitleLines.length * 3.8 + 1.8;
    const certStatements = [
      'Cálculo volumétrico efectuado conforme a la norma UNE-EN de Topografía y Minería.',
      'Vuelos ejecutados mediante levantamiento fotogramétrico con dron.',
      `Código Seguro de Verificación (CSV): ING-CLOUDSQL-${
        isMultiZone || isSingleZoneQuarry ? `EXP-${quarry?.id || 0}` : primaryZone.id
      }-${Date.now().toString(36).toUpperCase()}`,
    ];

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.7);
    doc.setTextColor(71, 85, 105);
    certStatements.forEach((stmt) => {
      const lines = doc.splitTextToSize(stmt, leftMaxW) as string[];
      doc.text(lines, leftX, leftCurY);
      leftCurY += lines.length * 3.5 + 1.4;
    });

    // Right column: Collaborating Company & Logo
    const collabAreaX = dividerX + 3.0;
    const collabAreaRight = margin + contentWidth - 3.0;
    const collabAreaW = collabAreaRight - collabAreaX;

    const collabLogoW = collabLogoThumb ? 24.5 : 0;
    const collabLogoH = collabLogoThumb ? 22.5 : 0;
    const collabLogoGap = collabLogoThumb ? 2.5 : 0;
    const collabTextW = collabAreaW - collabLogoW - collabLogoGap;
    const collabTextCenterX = collabAreaX + collabTextW / 2;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.0);
    const companyLines = doc.splitTextToSize(
      'INGEOMIN DESARROLLOS Y PROYECTOS, S.L.',
      collabTextW
    ) as string[];

    const kickerHeight = 3.2;
    const kickerGap = 1.4;
    const companyLineStep = 3.5;
    const totalCollabTextH =
      kickerHeight + kickerGap + Math.max(1, companyLines.length - 1) * companyLineStep + 2.4;
    const textStartY = certY + (certBoxH - totalCollabTextH) / 2 + 2.2;

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.7);
    doc.setTextColor(14, 116, 144); // Cyan-700 matching report section accent
    doc.text('EMPRESA DEL GRUPO', collabTextCenterX, textStartY, { align: 'center' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.0);
    doc.setTextColor(15, 23, 42); // Slate-900
    companyLines.forEach((line, idx) => {
      doc.text(line, collabTextCenterX, textStartY + kickerHeight + kickerGap + idx * companyLineStep, {
        align: 'center',
      });
    });

    if (collabLogoThumb) {
      const collabLogoX = collabAreaRight - collabLogoW;
      const collabLogoY = certY + (certBoxH - collabLogoH) / 2;
      drawPdfThumbInBox(
        doc,
        collabLogoThumb,
        collabLogoX,
        collabLogoY,
        collabLogoW,
        collabLogoH,
        [226, 232, 240],
        [255, 255, 255],
        0.8
      );
    }
  }

  // ==========================================
  // 9. PAGE FOOTER
  // ==========================================
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 9.5, pageWidth - margin, pageHeight - 9.5);

    doc.setFontSize(8.0);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(59, 130, 246); // #3b82f6
    doc.text('INGEO', margin, pageHeight - 5);
    const fIngeoW = doc.getTextWidth('INGEO');
    doc.setTextColor(245, 158, 11); // #f59e0b
    doc.text('DRON', margin + fIngeoW, pageHeight - 5);
    const fDronW = doc.getTextWidth('DRON');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      ' Topografia y Drones - Informe Técnico Confidencial',
      margin + fIngeoW + fDronW,
      pageHeight - 5
    );
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
  }

  // Generate file name & trigger download
  const safeFlightTag = (uniqueFlightCodes.length === 1
    ? uniqueFlightCodes[0]
    : uniqueFlightCodes.length > 1
    ? `${uniqueFlightCodes.length}_Vuelos`
    : currentSurvey?.flightCode || 'Vuelos_Filtrados'
  ).replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeScopeName = (isMultiZone
    ? `${quarry?.name || 'Explotacion'}_${targetZones.length}Zonas`
    : isSingleZoneQuarry
      ? quarry?.name || 'Explotacion'
      : primaryZone.name
  ).replace(/[^a-zA-Z0-9_-]/g, '_');
  const dateTag =
    includedDates.length > 1
      ? `${formatDateEu(includedDates[0]).replace(/\//g, '-')}_a_${formatDateEu(includedDates[includedDates.length - 1]).replace(/\//g, '-')}`
      : includedDates[0]
      ? formatDateEu(includedDates[0]).replace(/\//g, '-')
      : 'SinFecha';
  const fileName = `${
    isPhotographic
      ? 'Informe_Fotografico_Cubicacion'
      : isSimple
        ? 'Informe_Simple_Cubicacion'
        : 'Informe_Cubicacion'
  }_${safeFlightTag}_${safeScopeName}_${dateTag}.pdf`;
  doc.save(fileName);
  const blob = doc.output('blob');

  return { fileName, blob };
}

export interface GenerateFlightsListPdfOptions {
  client?: Client | null;
  quarry?: Quarry | null;
  quarries?: Quarry[];
  zones: Zone[];
  surveys: Survey[];
  stockpiles: Stockpile[];
  isAllQuarries?: boolean;
  singleZoneMode?: boolean;
}

export async function generateFlightsListPdfReport(
  options: GenerateFlightsListPdfOptions
): Promise<{ fileName: string; blob: Blob }> {
  const {
    client,
    quarry,
    quarries = [],
    zones,
    surveys,
    stockpiles,
    isAllQuarries = false,
    singleZoneMode,
  } = options;

  const isSingleZoneList =
    Boolean(singleZoneMode) || (!isAllQuarries && isQuarrySingleZone(quarry, zones));

  const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const generationDate = new Date().toLocaleDateString('es-ES');
  const reportCode = `INF-VUELOS-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`;

  const quarryById = new Map<number, Quarry>(quarries.map((q) => [q.id, q]));
  const stockpilesBySurvey = new Map<number, Stockpile[]>();
  stockpiles.forEach((st) => {
    const arr = stockpilesBySurvey.get(st.surveyId) || [];
    arr.push(st);
    stockpilesBySurvey.set(st.surveyId, arr);
  });

  // Sort flights strictly by flight date (chronological)
  const sortedSurveys = [...surveys].sort((a, b) => {
    const ta = parseDateTimestamp(a.surveyDate);
    const tb = parseDateTimestamp(b.surveyDate);
    const aValid = Number.isFinite(ta);
    const bValid = Number.isFinite(tb);
    if (aValid && bValid && ta !== tb) return ta - tb;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return a.flightCode.localeCompare(b.flightCode, 'es', { numeric: true }) || a.id - b.id;
  });

  // ==========================================
  // 1. HEADER (INGEODRON Brand Bar)
  // ==========================================
  doc.setFillColor(11, 15, 23); // #0b0f17
  doc.rect(0, 0, pageWidth, 28, 'F');

  doc.setFillColor(59, 130, 246); // #3b82f6
  doc.rect(0, 0, pageWidth * 0.62, 2.5, 'F');
  doc.setFillColor(245, 158, 11); // #f59e0b
  doc.rect(pageWidth * 0.62, 0, pageWidth * 0.38, 2.5, 'F');

  const logoWidth = 22.0;
  const logoX = 5.5;
  const logoY = 4.0;
  const colibriPng = await renderColibriLogoPngDataUrl();
  drawHeaderLogoAndContact(doc, colibriPng, logoX, logoY, logoWidth);

  const brandX = logoX + logoWidth + 4.5;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16.5);
  doc.setTextColor(59, 130, 246);
  doc.text('INGEO', brandX, 13.2);
  const ingeoWidth = doc.getTextWidth('INGEO');
  doc.setTextColor(245, 158, 11);
  doc.text('DRON', brandX + ingeoWidth, 13.2);

  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(255, 255, 255); // Pure white for maximum contrast against #0b0f17
  doc.text('LISTADO OFICIAL DE VUELOS TOPOGRÁFICOS', brandX, 17.5);
  doc.setFontSize(6.4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(248, 250, 252); // Slate-50 high-contrast white
  doc.text('FOTOGRAMETRÍA CON DRON & GEOMÁTICA MINERA', brandX, 21.0);

  doc.setFontSize(8.5);
  doc.setTextColor(96, 165, 250);
  doc.setFont('helvetica', 'bold');
  doc.text(`DOC: ${reportCode}`, pageWidth - margin, 11.8, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(148, 163, 184);
  doc.text(`Fecha Emisión: ${generationDate}`, pageWidth - margin, 17, { align: 'right' });
  doc.text(`${sortedSurveys.length} ${sortedSurveys.length === 1 ? 'vuelo' : 'vuelos'}`, pageWidth - margin, 21.8, { align: 'right' });

  let curY = 36.5;

  // ==========================================
  // 2. TITLE & FLIGHT / ZONES SUBTITLE
  // ==========================================
  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(18.5);
  doc.text('LISTADO DE VUELOS', margin, curY);

  curY += 3.2;

  const listContentWidth = pageWidth - margin * 2;
  const distinctHeaderZonesMap = new Map<number, Zone>();
  sortedSurveys.forEach((flight) => {
    getSurveyZones(flight, zones).forEach((z) => {
      if (!distinctHeaderZonesMap.has(z.id)) {
        distinctHeaderZonesMap.set(z.id, z);
      }
    });
  });
  const sortedHeaderZones = Array.from(distinctHeaderZonesMap.values()).sort((a, b) =>
    (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true })
  );

  curY = drawFlightAndZonesSubtitle(doc, {
    startY: curY,
    margin,
    contentWidth: listContentWidth,
    pageHeight,
    flights: sortedSurveys.map((f) => ({
      date: f.surveyDate,
      name: f.notes?.trim() || f.flightCode,
    })),
    zones: isSingleZoneList
      ? quarry
        ? [{ name: quarry.name }]
        : []
      : sortedHeaderZones.map((z) => ({
          name: z.name,
          quarryName:
            isAllQuarries && quarries.length > 1 ? quarryById.get(z.quarryId)?.name : undefined,
        })),
    scopeBadgeLabel: isSingleZoneList ? 'EXPLOTACIÓN' : undefined,
    hideZones: isSingleZoneList && !quarry,
  });

  // ==========================================
  // 3. FLIGHTS TABLE ONLY (Ordered by Date)
  // ==========================================
  const distinctZoneIds = new Set<number>();
  let totalStockpilesCount = 0;
  let totalFill = 0;
  let totalCut = 0;
  let totalTonnage = 0;

  const formatZonesCell = (flight: Survey): string => {
    const linkedZones = [...getSurveyZones(flight, zones)].sort((a, b) =>
      (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true })
    );
    const linkedZoneIds = getSurveyZoneIds(flight);
    if (linkedZones.length === 0) {
      return linkedZoneIds.length > 0
        ? linkedZoneIds.map((id) => `Zona #${id}`).join('\n')
        : 'Sin zona';
    }
    return linkedZones
      .map((z) => {
        const zoneLabel = z.code ? `[${z.code}] ${z.name}` : z.name;
        if (isAllQuarries && quarries.length > 1) {
          const q = quarryById.get(z.quarryId);
          return q ? `${q.name}: ${zoneLabel}` : zoneLabel;
        }
        return zoneLabel;
      })
      .join('\n');
  };

  const bodyRows = sortedSurveys.map((flight) => {
    getSurveyZoneIds(flight).forEach((zId) => distinctZoneIds.add(zId));
    const flightStockpiles = stockpilesBySurvey.get(flight.id) || [];
    const hasSts = flightStockpiles.length > 0;
    const flightFill = hasSts
      ? flightStockpiles.reduce((acc, st) => acc + (st.fillVolumeM3 || 0), 0)
      : flight.fillVolumeM3 || 0;
    const flightCut = hasSts
      ? flightStockpiles.reduce((acc, st) => acc + (st.cutVolumeM3 || 0), 0)
      : flight.cutVolumeM3 || 0;
    const flightTons = hasSts
      ? Math.round(flightStockpiles.reduce((acc, st) => acc + (st.tonnageEst || 0), 0) * 10) / 10
      : Math.round((flight.tonnageEst || 0) * 10) / 10;

    totalStockpilesCount += flightStockpiles.length;
    totalFill += flightFill;
    totalCut += flightCut;
    totalTonnage = Math.round((totalTonnage + flightTons) * 10) / 10;

    const flightName =
      flight.flightCode && flight.notes?.trim() && flight.flightCode.trim() !== flight.notes.trim()
        ? `${flight.flightCode.trim()} — ${flight.notes.trim()}`
        : flight.notes?.trim() || flight.flightCode;

    return isSingleZoneList
      ? [
          formatDateEu(flight.surveyDate),
          flightName,
          `${flightStockpiles.length}`,
          `+${formatEsNumber(flightFill)}\n-${formatEsNumber(flightCut)}`,
          `${formatEsNumber(flightTons, 1)}`,
        ]
      : [
          formatDateEu(flight.surveyDate),
          flightName,
          formatZonesCell(flight),
          `${flightStockpiles.length}`,
          `+${formatEsNumber(flightFill)}\n-${formatEsNumber(flightCut)}`,
          `${formatEsNumber(flightTons, 1)}`,
        ];
  });

  const headRow = isSingleZoneList
    ? [
        'Fecha Vuelo',
        'Nombre del Vuelo',
        'Nº Acopios',
        'Relleno (+) /\nDesmonte (-) (m³)',
        'Toneladas\nTotales (t)',
      ]
    : [
        'Fecha Vuelo',
        'Nombre del Vuelo',
        'Zonas de Vuelo',
        'Nº Acopios',
        'Relleno (+) /\nDesmonte (-) (m³)',
        'Toneladas\nTotales (t)',
      ];

  const footRow = isSingleZoneList
    ? [
        'TOTAL',
        `${sortedSurveys.length} ${sortedSurveys.length === 1 ? 'vuelo' : 'vuelos'}`,
        `${totalStockpilesCount}`,
        `+${formatEsNumber(totalFill)}\n-${formatEsNumber(totalCut)}`,
        `${formatEsNumber(totalTonnage, 1)}`,
      ]
    : [
        'TOTAL',
        `${sortedSurveys.length} ${sortedSurveys.length === 1 ? 'vuelo' : 'vuelos'}`,
        `${distinctZoneIds.size} ${distinctZoneIds.size === 1 ? 'zona' : 'zonas'}`,
        `${totalStockpilesCount}`,
        `+${formatEsNumber(totalFill)}\n-${formatEsNumber(totalCut)}`,
        `${formatEsNumber(totalTonnage, 1)}`,
      ];

  const zonesColIdx = isSingleZoneList ? -1 : 2;
  const fillCutColIdx = isSingleZoneList ? 3 : 4;
  const tonsColIdx = isSingleZoneList ? 4 : 5;

  const columnStyles: Record<number, Record<string, unknown>> = isSingleZoneList
    ? {
        0: { cellWidth: 26, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 80, halign: 'left', fontStyle: 'bold' },
        2: { cellWidth: 20, halign: 'center', fontStyle: 'bold' },
        3: { cellWidth: 31, halign: 'right', fontStyle: 'bold' },
        4: { cellWidth: 25, halign: 'right', fontStyle: 'bold' },
      }
    : {
        0: { cellWidth: 24, halign: 'center', fontStyle: 'bold' },
        1: { cellWidth: 48, halign: 'left', fontStyle: 'bold' },
        2: { cellWidth: 40, halign: 'left', fontStyle: 'bold' },
        3: { cellWidth: 18, halign: 'center', fontStyle: 'bold' },
        4: { cellWidth: 29, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 23, halign: 'right', fontStyle: 'bold' },
      };

  const fillCutCellLines = new WeakMap<object, string[]>();

  autoTable(doc, {
    startY: curY,
    margin: { left: margin, right: margin, bottom: 14 },
    head: [headRow],
    body: bodyRows,
    foot: [footRow],
    theme: 'grid',
    headStyles: {
      fillColor: [37, 54, 87], // #253657
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 9.2,
      halign: 'center',
      valign: 'middle',
      cellPadding: { top: 2.4, bottom: 2.4, left: 1.6, right: 1.6 },
    },
    bodyStyles: {
      fontSize: 9.2,
      textColor: [30, 41, 59],
      valign: 'middle',
      cellPadding: { top: 2.3, bottom: 2.3, left: 1.6, right: 1.6 },
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    footStyles: {
      fillColor: [224, 242, 254],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 9.2,
      valign: 'middle',
      cellPadding: { top: 2.4, bottom: 2.4, left: 1.6, right: 1.6 },
    },
    columnStyles,
    didParseCell: (hookData) => {
      if (hookData.section === 'body') {
        if (
          hookData.column.index === 0 ||
          hookData.column.index === fillCutColIdx ||
          hookData.column.index === tonsColIdx
        ) {
          hookData.cell.styles.textColor = [15, 23, 42];
        } else if (hookData.column.index === 1) {
          hookData.cell.styles.textColor = [146, 64, 14]; // Amber-800 for Flight
        } else if (zonesColIdx >= 0 && hookData.column.index === zonesColIdx) {
          hookData.cell.styles.textColor = [3, 105, 161]; // Sky-700 for Zones
        }
      }
    },
    willDrawCell: (hookData) => {
      if (
        (hookData.section === 'body' || hookData.section === 'foot') &&
        hookData.column.index === fillCutColIdx
      ) {
        const lines =
          Array.isArray(hookData.cell.text) && hookData.cell.text.length > 0
            ? [...hookData.cell.text]
            : String(hookData.cell.raw ?? '').split('\n');
        fillCutCellLines.set(hookData.cell, lines);
        hookData.cell.text = [];
      }
    },
    didDrawCell: (hookData) => {
      if (
        (hookData.section === 'body' || hookData.section === 'foot') &&
        hookData.column.index === fillCutColIdx
      ) {
        const lines = fillCutCellLines.get(hookData.cell);
        if (!lines || lines.length === 0) return;

        hookData.doc.setFont('helvetica', 'bold');
        hookData.doc.setFontSize(9.2);

        const k = hookData.doc.internal.scaleFactor;
        const fontSizeMm = hookData.doc.getFontSize() / k;
        const lineHeightFactor = hookData.doc.getLineHeightFactor();
        const lineHeight = fontSizeMm * lineHeightFactor;
        const textPos = hookData.cell.getTextPos();
        const startY = textPos.y + fontSizeMm * (2 - 1.15) - (lines.length / 2) * lineHeight;

        lines.forEach((line, idx) => {
          if (idx === 0 || line.trim().startsWith('+')) {
            hookData.doc.setTextColor(5, 150, 105); // Emerald green for Relleno (+)
          } else {
            // High-contrast amber for Desmonte (-), deeper shade on light-blue footer
            if (hookData.section === 'foot') {
              hookData.doc.setTextColor(180, 83, 9);
            } else {
              hookData.doc.setTextColor(217, 119, 6);
            }
          }
          hookData.doc.text(line, textPos.x, startY + idx * lineHeight, { align: 'right' });
        });

        hookData.doc.setTextColor(15, 23, 42);
      }
    },
  });

  // ==========================================
  // 5. PAGE FOOTER
  // ==========================================
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.line(margin, pageHeight - 9.5, pageWidth - margin, pageHeight - 9.5);

    doc.setFontSize(8.0);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(59, 130, 246);
    doc.text('INGEO', margin, pageHeight - 5);
    const fIngeoW = doc.getTextWidth('INGEO');
    doc.setTextColor(245, 158, 11);
    doc.text('DRON', margin + fIngeoW, pageHeight - 5);
    const fDronW = doc.getTextWidth('DRON');

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(148, 163, 184);
    doc.text(
      ' Topografia y Drones - Listado Oficial de Vuelos',
      margin + fIngeoW + fDronW,
      pageHeight - 5
    );
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - margin, pageHeight - 5, { align: 'right' });
  }

  const safeClientTag = (client?.name || 'Cliente').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeScopeTag = (isAllQuarries ? 'Todas_Explotaciones' : quarry?.name || 'Explotacion').replace(
    /[^a-zA-Z0-9_-]/g,
    '_'
  );
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `Listado_Vuelos_${safeClientTag}_${safeScopeTag}_${dateStamp}.pdf`;
  doc.save(fileName);
  const blob = doc.output('blob');

  return { fileName, blob };
}

