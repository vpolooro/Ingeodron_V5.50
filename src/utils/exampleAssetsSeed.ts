import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import {
  ELEV_MAX_M,
  ELEV_MIN_M,
  TERRAIN_HALF_M,
  TERRAIN_SPAN_M,
  buildQuarryTerrainData,
  evaluateHaulRampInfo,
  extractContours,
  type ContourSegment,
  type QuarryTerrainData,
} from './quarryTerrainModel.ts';
import {
  autoMatchDxfPolygonsToStockpiles,
  parseDxfOverlayText,
} from './dxfOverlayParser.ts';
import type { FlightDxfOverlay, Quarry, Stockpile, Zone } from '../types.ts';

export interface SeededServerDeliverable {
  id: number;
  quarryId: number;
  surveyId?: number;
  clientCode?: string;
  clientName: string;
  clientFolder: string;
  flightSubFolder?: string;
  title: string;
  category: string;
  fileUrl: string;
  shareUrl: string;
  relativePath: string;
  fileName: string;
  storedFileName: string;
  fileSize: string;
  crs: string;
  uploadDate: string;
  hasPhysicalFile: boolean;
  isServerStored: boolean;
  createdAt: string;
}

export interface EnsureSeedParams {
  storageDir: string;
  deliverablesIndexPath: string;
  flightDxfIndexPath: string;
  readDeliverablesIndex: () => SeededServerDeliverable[];
  writeDeliverablesIndex: (items: SeededServerDeliverable[]) => void;
  readFlightDxfIndex: () => FlightDxfOverlay[];
  writeFlightDxfIndex: (items: FlightDxfOverlay[]) => void;
  ensureClientDirectoryOnDisk: (
    clientCode?: string,
    clientName?: string,
    explicitFolder?: string
  ) => { clientFolder: string; clientDir: string; created: boolean };
  ensureFlightSubDirectory: (
    clientDir: string,
    flightCode?: string,
    flightNotes?: string
  ) => { flightSubFolder: string; flightDir: string };
  formatFileSize: (bytes: number) => string;
}

function hash2D(x: number, z: number, seed: number): number {
  const s = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}

function valueNoise(x: number, z: number, seed: number): number {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);

  const a = hash2D(xi, zi, seed);
  const b = hash2D(xi + 1, zi, seed);
  const c = hash2D(xi, zi + 1, seed);
  const d = hash2D(xi + 1, zi + 1, seed);

  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function fbm(x: number, z: number, seed: number): number {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    val += amp * valueNoise(x * freq, z * freq, seed + i * 19);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-5)));
  return t * t * (3 - 2 * t);
}

function renderQuarryRgbPixels(terrain: QuarryTerrainData, size: number): Uint8Array {
  const rgba = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const wz = -TERRAIN_HALF_M + (py / (size - 1)) * TERRAIN_SPAN_M;
    for (let px = 0; px < size; px++) {
      const wx = -TERRAIN_HALF_M + (px / (size - 1)) * TERRAIN_SPAN_M;
      const elev = terrain.sampleElevationAt(wx, wz);
      const ex = terrain.sampleElevationAt(Math.min(TERRAIN_HALF_M, wx + 2.5), wz);
      const ez = terrain.sampleElevationAt(wx, Math.min(TERRAIN_HALF_M, wz + 2.5));

      const slopeX = (ex - elev) / 2.5;
      const slopeZ = (ez - elev) / 2.5;
      const slopeMag = Math.hypot(slopeX, slopeZ);
      const hillshade = Math.max(0.58, Math.min(1.18, 0.92 - slopeX * 0.25 - slopeZ * 0.2));

      const grain = hash2D(px * 0.9, py * 0.9, 13) * 18 - 9;
      const patch = fbm(wx * 0.04, wz * 0.04, 41);

      let r = 165;
      let g = 158;
      let b = 144;

      if (elev > 748.5) {
        const veg = smoothstep(0.45, 0.72, patch);
        r = 122 * (1 - veg) + 74 * veg;
        g = 116 * (1 - veg) + 98 * veg;
        b = 88 * (1 - veg) + 58 * veg;
      } else if (slopeMag > 0.42) {
        r = 178 + patch * 22;
        g = 164 + patch * 18;
        b = 142 + patch * 14;
      } else {
        r = 156 + patch * 18;
        g = 152 + patch * 16;
        b = 145 + patch * 14;
      }

      const ramp = evaluateHaulRampInfo(wx, wz);
      if (ramp.dist < 8.5) {
        const tire = Math.sin(ramp.dist * 1.4) * 6;
        r = 132 + tire;
        g = 130 + tire;
        b = 126 + tire;
        if (ramp.dist > 7.1) {
          r += 24;
          g += 20;
          b += 14;
        }
      }

      for (let i = 0; i < terrain.stockpiles.length; i++) {
        const sp = terrain.stockpiles[i];
        const d = Math.hypot(wx - sp.worldX, wz - sp.worldZ);
        if (d < sp.radiusM * 0.98) {
          const matLower = sp.material.toLowerCase();
          if (matLower.includes('arena')) {
            r = 204;
            g = 184;
            b = 142;
          } else if (matLower.includes('zahorra')) {
            r = 146;
            g = 144;
            b = 138;
          } else {
            r = 196;
            g = 191;
            b = 182;
          }
          break;
        }
      }

      const idx = (py * size + px) * 4;
      rgba[idx] = Math.max(0, Math.min(255, Math.round(r * hillshade + grain)));
      rgba[idx + 1] = Math.max(0, Math.min(255, Math.round(g * hillshade + grain)));
      rgba[idx + 2] = Math.max(0, Math.min(255, Math.round(b * hillshade + grain)));
      rgba[idx + 3] = 255;
    }
  }
  return rgba;
}

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makePngChunk(type: string, data: Uint8Array): Buffer {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, 'ascii');
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);
  return chunk;
}

function encodeRgbaPng(width: number, height: number, rgba: Uint8Array): Buffer {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0; // filter None
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function encodeGeoTiffRgba(
  width: number,
  height: number,
  rgba: Uint8Array,
  minEasting: number,
  maxNorthing: number,
  spanM: number
): Buffer {
  // Uncompressed RGBA TIFF + GeoTIFF tags (PixelScale 33550, Tiepoint 33922, GeoKeyDirectory 34735)
  const scaleX = spanM / width;
  const scaleY = spanM / height;
  const entryCount = 13;
  const headerSize = 8;
  const ifdSize = 2 + entryCount * 12 + 4;
  const bitsPerSampleOff = headerSize + ifdSize; // 8 bytes (4x uint16)
  const pixelScaleOff = bitsPerSampleOff + 8; // 24 bytes (3x float64)
  const tiepointOff = pixelScaleOff + 24; // 48 bytes (6x float64)
  const geoKeysOff = tiepointOff + 48; // 16 bytes (8x uint16)
  const imageDataOff = geoKeysOff + 16;
  const pixelBytes = width * height * 4;

  const buf = Buffer.alloc(imageDataOff + pixelBytes);
  // Little-endian TIFF header "II" + 42 + IFD offset 8
  buf.write('II', 0, 2, 'ascii');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(headerSize, 4);

  // Write external tag arrays
  for (let i = 0; i < 4; i++) buf.writeUInt16LE(8, bitsPerSampleOff + i * 2);

  buf.writeDoubleLE(scaleX, pixelScaleOff);
  buf.writeDoubleLE(scaleY, pixelScaleOff + 8);
  buf.writeDoubleLE(0, pixelScaleOff + 16);

  buf.writeDoubleLE(0, tiepointOff);
  buf.writeDoubleLE(0, tiepointOff + 8);
  buf.writeDoubleLE(0, tiepointOff + 16);
  buf.writeDoubleLE(minEasting, tiepointOff + 24);
  buf.writeDoubleLE(maxNorthing, tiepointOff + 32);
  buf.writeDoubleLE(0, tiepointOff + 40);

  // GeoKeyDirectory: Version 1.1.0, 1 key -> GTRasterTypeGeoKey (1025) = RasterPixelIsArea (1)
  const geoKeys = [1, 1, 0, 1, 1025, 0, 1, 1];
  geoKeys.forEach((v, idx) => buf.writeUInt16LE(v, geoKeysOff + idx * 2));

  Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength).copy(buf, imageDataOff);

  let cursor = headerSize;
  buf.writeUInt16LE(entryCount, cursor);
  cursor += 2;

  const writeEntry = (tag: number, type: number, count: number, valueOrOffset: number) => {
    buf.writeUInt16LE(tag, cursor);
    buf.writeUInt16LE(type, cursor + 2);
    buf.writeUInt32LE(count, cursor + 4);
    buf.writeUInt32LE(valueOrOffset >>> 0, cursor + 8);
    cursor += 12;
  };

  // Tags MUST be sorted in ascending numerical order per TIFF spec
  writeEntry(256, 4, 1, width); // ImageWidth (LONG)
  writeEntry(257, 4, 1, height); // ImageLength (LONG)
  writeEntry(258, 3, 4, bitsPerSampleOff); // BitsPerSample (SHORT x4)
  writeEntry(259, 3, 1, 1); // Compression = None
  writeEntry(262, 3, 1, 2); // PhotometricInterpretation = RGB
  writeEntry(273, 4, 1, imageDataOff); // StripOffsets
  writeEntry(277, 3, 1, 4); // SamplesPerPixel = 4
  writeEntry(278, 4, 1, height); // RowsPerStrip
  writeEntry(279, 4, 1, pixelBytes); // StripByteCounts
  writeEntry(284, 3, 1, 1); // PlanarConfiguration = Chunky
  writeEntry(33550, 12, 3, pixelScaleOff); // ModelPixelScaleTag (DOUBLE x3)
  writeEntry(33922, 12, 6, tiepointOff); // ModelTiepointTag (DOUBLE x6)
  writeEntry(34735, 3, geoKeys.length, geoKeysOff); // GeoKeyDirectoryTag (SHORT x8)

  buf.writeUInt32LE(0, cursor); // Next IFD = 0
  return buf;
}

function buildQuarryObjText(
  terrain: QuarryTerrainData,
  mtlFileName: string,
  gridRes = 88
): string {
  const lines: string[] = [
    '# INGEODRON Photogrammetric 3D Mesh (ETRS89 UTM 30N / EPSG:25830)',
    `mtllib ${mtlFileName}`,
    'o Cantera_Malla_3D',
    'usemtl quarry_surface',
  ];

  // Vertices (row 0 = North / wz = -HALF_M, col 0 = West / wx = -HALF_M)
  for (let row = 0; row < gridRes; row++) {
    const vTex = 1 - row / (gridRes - 1);
    const wz = -TERRAIN_HALF_M + (row / (gridRes - 1)) * TERRAIN_SPAN_M;
    for (let col = 0; col < gridRes; col++) {
      const uTex = col / (gridRes - 1);
      const wx = -TERRAIN_HALF_M + uTex * TERRAIN_SPAN_M;
      const elev = terrain.sampleElevationAt(wx, wz);
      const easting = terrain.utmOriginE + wx + TERRAIN_HALF_M;
      const northing = terrain.utmOriginN - wz + TERRAIN_HALF_M;
      lines.push(`v ${easting.toFixed(3)} ${northing.toFixed(3)} ${elev.toFixed(3)}`);
      lines.push(`vt ${uTex.toFixed(5)} ${vTex.toFixed(5)}`);
    }
  }

  for (let row = 0; row < gridRes - 1; row++) {
    for (let col = 0; col < gridRes - 1; col++) {
      const a = row * gridRes + col + 1;
      const b = a + 1;
      const c = (row + 1) * gridRes + col + 1;
      const d = c + 1;
      // CCW winding when viewed from +Z above
      lines.push(`f ${a}/${a} ${c}/${c} ${b}/${b}`);
      lines.push(`f ${b}/${b} ${c}/${c} ${d}/${d}`);
    }
  }

  return `${lines.join('\n')}\n`;
}

function buildQuarryLasBuffer(
  terrain: QuarryTerrainData,
  rgba: Uint8Array,
  imgSize: number,
  gridRes = 150
): Buffer {
  // LAS 1.2, Point Data Record Format 2 (26 bytes/record: X, Y, Z int32 + RGB uint16)
  const headerSize = 227;
  const recordLen = 26;
  const totalPoints = gridRes * gridRes;
  const buf = Buffer.alloc(headerSize + totalPoints * recordLen);

  const offX = terrain.utmOriginE;
  const offY = terrain.utmOriginN;
  const offZ = 700;
  const scale = 0.001;

  const minX = terrain.utmOriginE;
  const maxX = terrain.utmOriginE + TERRAIN_SPAN_M;
  const minY = terrain.utmOriginN;
  const maxY = terrain.utmOriginN + TERRAIN_SPAN_M;
  let minZ = Infinity;
  let maxZ = -Infinity;

  let cursor = headerSize;
  for (let row = 0; row < gridRes; row++) {
    const ty = row / (gridRes - 1);
    const wz = -TERRAIN_HALF_M + ty * TERRAIN_SPAN_M;
    const py = Math.max(0, Math.min(imgSize - 1, Math.round(ty * (imgSize - 1))));
    for (let col = 0; col < gridRes; col++) {
      const tx = col / (gridRes - 1);
      const wx = -TERRAIN_HALF_M + tx * TERRAIN_SPAN_M;
      const px = Math.max(0, Math.min(imgSize - 1, Math.round(tx * (imgSize - 1))));

      const elev = terrain.sampleElevationAt(wx, wz);
      const easting = terrain.utmOriginE + wx + TERRAIN_HALF_M;
      const northing = terrain.utmOriginN - wz + TERRAIN_HALF_M;

      if (elev < minZ) minZ = elev;
      if (elev > maxZ) maxZ = elev;

      const ix = Math.round((easting - offX) / scale);
      const iy = Math.round((northing - offY) / scale);
      const iz = Math.round((elev - offZ) / scale);

      const pIdx = (py * imgSize + px) * 4;
      const r16 = rgba[pIdx] * 257;
      const g16 = rgba[pIdx + 1] * 257;
      const b16 = rgba[pIdx + 2] * 257;

      buf.writeInt32LE(ix, cursor);
      buf.writeInt32LE(iy, cursor + 4);
      buf.writeInt32LE(iz, cursor + 8);
      buf.writeUInt16LE(180, cursor + 12); // intensity
      buf[cursor + 14] = 0b00001001; // return 1 of 1
      buf[cursor + 15] = 2; // classification: Ground / Quarry surface
      buf[cursor + 16] = 0; // scan angle
      buf[cursor + 17] = 0; // user data
      buf.writeUInt16LE(1, cursor + 18); // point source ID
      buf.writeUInt16LE(r16, cursor + 20);
      buf.writeUInt16LE(g16, cursor + 22);
      buf.writeUInt16LE(b16, cursor + 24);
      cursor += recordLen;
    }
  }

  // Write LAS 1.2 Header
  buf.write('LASF', 0, 4, 'ascii');
  buf.writeUInt16LE(1, 4); // File Source ID
  buf.writeUInt16LE(0, 6); // Global Encoding
  buf.write('INGEODRON_LAS12', 24, 15, 'ascii'); // System Identifier
  buf.write('INGEODRON Engine', 56, 16, 'ascii'); // Generating Software
  buf[24 + 0]; // no-op
  buf[94] = 1; // Version Major
  buf[95] = 2; // Version Minor
  buf.writeUInt16LE(headerSize, 96); // Header Size
  buf.writeUInt32LE(headerSize, 100); // Offset to Point Data
  buf.writeUInt32LE(0, 104); // Number of VLRs
  buf[108] = 2; // Point Data Format ID 2 (XYZ + RGB)
  buf.writeUInt16LE(recordLen, 109);
  buf.writeUInt32LE(totalPoints, 111); // Number of point records
  buf.writeUInt32LE(totalPoints, 115); // Points by return 1
  buf.writeDoubleLE(scale, 131); // X scale
  buf.writeDoubleLE(scale, 139); // Y scale
  buf.writeDoubleLE(scale, 147); // Z scale
  buf.writeDoubleLE(offX, 155); // X offset
  buf.writeDoubleLE(offY, 163); // Y offset
  buf.writeDoubleLE(offZ, 171); // Z offset
  buf.writeDoubleLE(maxX, 179);
  buf.writeDoubleLE(minX, 187);
  buf.writeDoubleLE(maxY, 195);
  buf.writeDoubleLE(minY, 203);
  buf.writeDoubleLE(Number.isFinite(maxZ) ? maxZ : ELEV_MAX_M, 211);
  buf.writeDoubleLE(Number.isFinite(minZ) ? minZ : ELEV_MIN_M, 219);

  return buf;
}

function buildContourDxfText(terrain: QuarryTerrainData): string {
  const segments = extractContours(terrain, 2);

  // Chain segments per elevation level into continuous polylines for clean compact DXF
  const byLevel = new Map<number, ContourSegment[]>();
  for (const seg of segments) {
    const list = byLevel.get(seg.elevationM) || [];
    list.push(seg);
    byLevel.set(seg.elevationM, list);
  }

  const lines: string[] = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'TABLES',
    '0', 'TABLE', '2', 'LAYER',
    '0', 'LAYER', '2', 'CURVAS_MAESTRAS', '70', '0', '62', '2', '6', 'CONTINUOUS',
    '0', 'LAYER', '2', 'CURVAS_SECUNDARIAS', '70', '0', '62', '30', '6', 'CONTINUOUS',
    '0', 'ENDTAB',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  const keyPt = (x: number, z: number) => `${Math.round(x * 1000)}_${Math.round(z * 1000)}`;

  for (const [elevM, levelSegs] of byLevel.entries()) {
    const isMaster = elevM % 10 === 0 || elevM % 5 === 0;
    const layer = isMaster ? 'CURVAS_MAESTRAS' : 'CURVAS_SECUNDARIAS';
    const aci = isMaster ? 2 : 30;

    // Build adjacency map to trace connected chains
    const adj = new Map<string, number[]>();
    const addAdj = (k: string, idx: number) => {
      const arr = adj.get(k);
      if (arr) arr.push(idx);
      else adj.set(k, [idx]);
    };
    levelSegs.forEach((s, idx) => {
      addAdj(keyPt(s.x1, s.z1), idx);
      addAdj(keyPt(s.x2, s.z2), idx);
    });

    const used = new Uint8Array(levelSegs.length);
    for (let i = 0; i < levelSegs.length; i++) {
      if (used[i]) continue;
      used[i] = 1;
      const first = levelSegs[i];
      const chain: Array<{ x: number; z: number }> = [
        { x: first.x1, z: first.z1 },
        { x: first.x2, z: first.z2 },
      ];

      // Extend forward
      let growing = true;
      while (growing) {
        growing = false;
        const tail = chain[chain.length - 1];
        const cands = adj.get(keyPt(tail.x, tail.z)) || [];
        for (const cIdx of cands) {
          if (used[cIdx]) continue;
          used[cIdx] = 1;
          const s = levelSegs[cIdx];
          if (keyPt(s.x1, s.z1) === keyPt(tail.x, tail.z)) {
            chain.push({ x: s.x2, z: s.z2 });
          } else {
            chain.push({ x: s.x1, z: s.z1 });
          }
          growing = true;
          break;
        }
      }

      // Extend backward
      growing = true;
      while (growing) {
        growing = false;
        const head = chain[0];
        const cands = adj.get(keyPt(head.x, head.z)) || [];
        for (const cIdx of cands) {
          if (used[cIdx]) continue;
          used[cIdx] = 1;
          const s = levelSegs[cIdx];
          if (keyPt(s.x1, s.z1) === keyPt(head.x, head.z)) {
            chain.unshift({ x: s.x2, z: s.z2 });
          } else {
            chain.unshift({ x: s.x1, z: s.z1 });
          }
          growing = true;
          break;
        }
      }

      const closed =
        chain.length >= 4 &&
        keyPt(chain[0].x, chain[0].z) === keyPt(chain[chain.length - 1].x, chain[chain.length - 1].z);
      const emitPts = closed ? chain.slice(0, -1) : chain;
      if (emitPts.length < 2) continue;

      lines.push(
        '0', 'LWPOLYLINE',
        '8', layer,
        '62', String(aci),
        '90', String(emitPts.length),
        '70', closed ? '1' : '0',
        '38', elevM.toFixed(2)
      );
      for (const pt of emitPts) {
        const easting = terrain.utmOriginE + pt.x + TERRAIN_HALF_M;
        const northing = terrain.utmOriginN - pt.z + TERRAIN_HALF_M;
        lines.push('10', easting.toFixed(3), '20', northing.toFixed(3));
      }
    }
  }

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return `${lines.join('\n')}\n`;
}

function buildStockpileOverlayDxfText(terrain: QuarryTerrainData): string {
  const lines: string[] = [
    '0', 'SECTION', '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', '6',
    '0', 'ENDSEC',
    '0', 'SECTION', '2', 'ENTITIES',
  ];

  const aciColors = [3, 40, 4, 6];
  terrain.stockpiles.forEach((sp, idx) => {
    const layer = `ACOPIO_${sp.code}`;
    const aci = aciColors[idx % aciColors.length];
    const verts = sp.polygon.map((p) => ({
      easting: terrain.utmOriginE + p.x + TERRAIN_HALF_M,
      northing: terrain.utmOriginN - p.z + TERRAIN_HALF_M,
      z: terrain.sampleElevationAt(p.x, p.z) + 0.15,
    }));

    lines.push(
      '0', 'POLYLINE',
      '8', layer,
      '62', String(aci),
      '66', '1',
      '70', '9'
    );
    for (const v of verts) {
      lines.push(
        '0', 'VERTEX',
        '8', layer,
        '70', '32',
        '10', v.easting.toFixed(3),
        '20', v.northing.toFixed(3),
        '30', v.z.toFixed(3)
      );
    }
    lines.push('0', 'SEQEND');

    // Add 3D faces from peak to perimeter so Acopio 3D also renders a crisp volume tent
    const peakE = terrain.utmOriginE + sp.worldX + TERRAIN_HALF_M;
    const peakN = terrain.utmOriginN - sp.worldZ + TERRAIN_HALF_M;
    const peakZ = sp.peakElevationM;
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      lines.push(
        '0', '3DFACE',
        '8', layer,
        '62', String(aci),
        '10', a.easting.toFixed(3), '20', a.northing.toFixed(3), '30', a.z.toFixed(3),
        '11', b.easting.toFixed(3), '21', b.northing.toFixed(3), '31', b.z.toFixed(3),
        '12', peakE.toFixed(3), '22', peakN.toFixed(3), '32', peakZ.toFixed(3),
        '13', peakE.toFixed(3), '23', peakN.toFixed(3), '33', peakZ.toFixed(3)
      );
    }

    lines.push(
      '0', 'TEXT',
      '8', layer,
      '10', peakE.toFixed(3),
      '20', peakN.toFixed(3),
      '30', (peakZ + 1.0).toFixed(3),
      '40', '2.5',
      '1', `${sp.code} - ${sp.name}`
    );
  });

  lines.push('0', 'ENDSEC', '0', 'EOF');
  return `${lines.join('\n')}\n`;
}

function escapePdfText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[^\x20-\x7E]/g, ' ');
}

function buildSimpleValidPdf(title: string, subtitle: string, bodyLines: string[]): Buffer {
  const streamLines: string[] = [
    'BT',
    '/F1 16 Tf',
    '54 760 Td',
    `(${escapePdfText(title)}) Tj`,
    '/F1 11 Tf',
    '0 -24 Td',
    `(${escapePdfText(subtitle)}) Tj`,
    '0 -22 Td',
    '/F1 10 Tf',
  ];
  for (const line of bodyLines) {
    streamLines.push(`(${escapePdfText(line)}) Tj`);
    streamLines.push('0 -16 Td');
  }
  streamLines.push('ET');
  const streamContent = streamLines.join('\n');

  const objects: string[] = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${Buffer.byteLength(streamContent, 'latin1')} >>\nstream\n${streamContent}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'latin1'));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${objects.length + 1}\n`;
  pdf += '0000000000 65535 f \n';
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

const SEED_QUARRIES: Record<number, Quarry> = {
  1: {
    id: 1,
    clientId: 1,
    name: 'Cantera El Peñón - Macizo Calizo',
    code: 'CAN-CAL-01',
    location: 'Utrera - Sevilla, España',
    status: 'active',
  },
  2: {
    id: 2,
    clientId: 1,
    name: 'Explotación Las Cumbres',
    code: 'CAN-CUMB-02',
    location: 'Alcalá de Guadaíra - Sevilla',
    status: 'active',
  },
  3: {
    id: 3,
    clientId: 2,
    name: 'Gravera y Áridos Jarama Norte',
    code: 'CAN-GRAV-02',
    location: 'Arganda del Rey - Madrid',
    status: 'active',
  },
  4: {
    id: 4,
    clientId: 3,
    name: 'Cantera Sierra del Levante',
    code: 'CAN-LEV-03',
    location: 'Novelda - Alicante',
    status: 'active',
  },
};

const SEED_ZONES: Record<number, Zone[]> = {
  1: [
    { id: 1, quarryId: 1, name: 'Pila Acopio Árido Grueso 12/20mm', code: 'ZON-AC-01', status: 'active' },
  ],
  2: [
    { id: 6, quarryId: 2, name: 'Acopio Subbase Caliza Las Cumbres', code: 'CUMB-AC-01', status: 'active' },
  ],
  3: [
    { id: 4, quarryId: 3, name: 'Pila de Acopio Gravilla Lavada 4/8', code: 'GRAV-PILA-01', status: 'active' },
  ],
  4: [
    { id: 7, quarryId: 4, name: 'Pila Acopio Dolomía Clasificada 0/20', code: 'LEV-AC-01', status: 'active' },
  ],
};

const SEED_STOCKPILES_EL_PENON: Stockpile[] = [
  {
    id: 11,
    surveyId: 6,
    name: 'Pila Grava 12/20mm Sector Norte',
    code: 'ACO-105-A',
    stockpileType: 'stockpile',
    material: 'Grava caliza 12/20',
    densityTonM3: 1.68,
    baseElevationM: 115.0,
    cutVolumeM3: 200,
    fillVolumeM3: 31200,
    netVolumeM3: 31000,
    tonnageEst: 52080.0,
  },
  {
    id: 12,
    surveyId: 6,
    name: 'Pila Grava 12/20mm Sector Sur',
    code: 'ACO-105-B',
    stockpileType: 'stockpile',
    material: 'Zahorra Caliza 0/20',
    densityTonM3: 1.68,
    baseElevationM: 115.0,
    cutVolumeM3: 120,
    fillVolumeM3: 17700,
    netVolumeM3: 17580,
    tonnageEst: 29534.4,
  },
];

const SEED_STOCKPILES_PENDING: Stockpile[] = [
  {
    id: 33,
    surveyId: 18,
    name: 'Acopio Sector Norte (Validación)',
    code: 'ACO-106-A',
    stockpileType: 'stockpile',
    material: 'Grava caliza 12/20',
    densityTonM3: 1.68,
    baseElevationM: 115.0,
    cutVolumeM3: 280,
    fillVolumeM3: 50400,
    netVolumeM3: 50120,
    tonnageEst: 84672.0,
  },
];

export function ensureExampleAssetsSeeded(params: EnsureSeedParams): void {
  const markerPath = path.join(params.storageDir, '.examples-seeded-v1.json');
  if (fs.existsSync(markerPath)) {
    return;
  }

  const existingDeliverables = params.readDeliverablesIndex();
  const existingOverlays = params.readFlightDxfIndex();
  if (existingDeliverables.length > 0) {
    fs.writeFileSync(
      markerPath,
      JSON.stringify({ seededAt: new Date().toISOString(), skippedExisting: true }, null, 2),
      'utf-8'
    );
    return;
  }

  const nowIso = new Date().toISOString();
  const seededDeliverables: SeededServerDeliverable[] = [];
  const seededOverlays: FlightDxfOverlay[] = [...existingOverlays];
  let nextId = 1;

  const registerFile = (opts: {
    quarryId: number;
    surveyId: number;
    clientCode: string;
    clientName: string;
    flightCode: string;
    flightNotes: string;
    title: string;
    category: string;
    fileName: string;
    uploadDate: string;
    content: Buffer | string;
  }) => {
    const { clientFolder, clientDir } = params.ensureClientDirectoryOnDisk(
      opts.clientCode,
      opts.clientName
    );
    const { flightSubFolder, flightDir } = params.ensureFlightSubDirectory(
      clientDir,
      opts.flightCode,
      opts.flightNotes
    );
    const destPath = path.join(flightDir, opts.fileName);
    fs.writeFileSync(destPath, opts.content);
    const stat = fs.statSync(destPath);
    const id = nextId++;
    const relativePath = `storage/${clientFolder}/${flightSubFolder}/${opts.fileName}`;
    seededDeliverables.push({
      id,
      quarryId: opts.quarryId,
      surveyId: opts.surveyId,
      clientCode: opts.clientCode.toLowerCase(),
      clientName: opts.clientName,
      clientFolder,
      flightSubFolder,
      title: opts.title,
      category: opts.category,
      fileUrl: `/api/deliverables/${id}/download`,
      shareUrl: `/files/${encodeURIComponent(clientFolder)}/${encodeURIComponent(flightSubFolder)}/${encodeURIComponent(opts.fileName)}`,
      relativePath,
      fileName: opts.fileName,
      storedFileName: opts.fileName,
      fileSize: params.formatFileSize(stat.size),
      crs: 'ETRS89 UTM 30N (EPSG:25830)',
      uploadDate: opts.uploadDate,
      hasPhysicalFile: true,
      isServerStored: true,
      createdAt: nowIso,
    });
  };

  // -------------------------------------------------------------------------
  // CLIENT 1 (C101): Cantera El Peñón — Complete 3D/2D & Deliverables Suite
  // -------------------------------------------------------------------------
  const terrainPenon = buildQuarryTerrainData(
    SEED_QUARRIES[1],
    SEED_ZONES[1],
    SEED_STOCKPILES_EL_PENON
  );
  const orthoSize = 512;
  const penonRgba = renderQuarryRgbPixels(terrainPenon, orthoSize);
  const penonGeoTiff = encodeGeoTiffRgba(
    orthoSize,
    orthoSize,
    penonRgba,
    terrainPenon.utmOriginE,
    terrainPenon.utmOriginN + TERRAIN_SPAN_M,
    TERRAIN_SPAN_M
  );
  const penonTexPng = encodeRgbaPng(orthoSize, orthoSize, penonRgba);
  const penonObjText = buildQuarryObjText(
    terrainPenon,
    'Malla_3D_El_Penon_Nov2026.mtl',
    88
  );
  const penonMtlText = [
    '# INGEODRON Photogrammetric Material Library',
    'newmtl quarry_surface',
    'Ka 0.25 0.25 0.25',
    'Kd 1.00 1.00 1.00',
    'Ks 0.05 0.05 0.05',
    'Ns 16.0',
    'd 1.0',
    'illum 2',
    'map_Kd Textura_Malla_El_Penon_Nov2026.png',
    '',
  ].join('\n');
  const penonLasBuf = buildQuarryLasBuffer(terrainPenon, penonRgba, orthoSize, 150);
  const penonContoursDxf = buildContourDxfText(terrainPenon);
  const penonOverlayDxf = buildStockpileOverlayDxfText(terrainPenon);

  // Flight VUE-106-NOV-PEND (default newest flight selected on login for Cantera El Peñón)
  const penonPendingFlight = {
    quarryId: 1,
    surveyId: 18,
    clientCode: 'C101',
    clientName: 'Áridos y Canteras del Sur S.A.',
    flightCode: 'VUE-106-NOV-PEND',
    flightNotes: 'Misión Reciente - Pendiente de validación de puntos de apoyo GNSS',
    uploadDate: '2026-11-20',
  };

  registerFile({
    ...penonPendingFlight,
    title: 'Malla 3D Texturizada Cantera El Peñón (OBJ)',
    category: 'mesh_obj',
    fileName: 'Malla_3D_El_Penon_Nov2026.obj',
    content: penonObjText,
  });
  registerFile({
    ...penonPendingFlight,
    title: 'Materiales Malla 3D El Peñón (MTL)',
    category: 'mesh_obj',
    fileName: 'Malla_3D_El_Penon_Nov2026.mtl',
    content: penonMtlText,
  });
  registerFile({
    ...penonPendingFlight,
    title: 'Textura Fotogramétrica Malla 3D (PNG)',
    category: 'mesh_obj',
    fileName: 'Textura_Malla_El_Penon_Nov2026.png',
    content: penonTexPng,
  });
  registerFile({
    ...penonPendingFlight,
    title: 'Nube de Puntos RGB Clasificada (LAS)',
    category: 'pointcloud_las',
    fileName: 'Nube_Puntos_RGB_El_Penon_Nov2026.las',
    content: penonLasBuf,
  });
  registerFile({
    ...penonPendingFlight,
    title: 'Ortomosaico RGB Georreferenciado (GeoTIFF)',
    category: 'orthophoto',
    fileName: 'Ortofoto_RGB_El_Penon_Nov2026.tif',
    content: penonGeoTiff,
  });
  registerFile({
    ...penonPendingFlight,
    title: 'Curvas de Nivel Topográficas 2m (DXF)',
    category: 'contour_dxf',
    fileName: 'Curvas_Nivel_2m_El_Penon_Nov2026.dxf',
    content: penonContoursDxf,
  });
  registerFile({
    ...penonPendingFlight,
    title: 'Informe Técnico de Cubicación VUE-106 (PDF)',
    category: 'pdf_report',
    fileName: 'Informe_Cubicacion_VUE106_Nov2026.pdf',
    content: buildSimpleValidPdf(
      'INGEODRON - INFORME TECNICO DE CUBICACION',
      'Cliente: Aridos y Canteras del Sur S.A. | Cantera El Penon',
      [
        'Vuelo de referencia: VUE-106-NOV-PEND (20/11/2026)',
        'Sistema de Coordenadas: ETRS89 UTM Huso 30N (EPSG:25830)',
        'Sensor: DJI Matrice 350 RTK / Zenmuse P1 | GSD: 1.5 cm/px',
        'Volumen Acopio Sector Norte (ACO-106-A): 50.400,0 m3',
        'Desmonte registrado: 280,0 m3 | Volumen Neto: 50.120,0 m3',
        'Tonelaje estimado (1,68 t/m3): 84.672,0 t',
        'Entregables adjuntos: Malla OBJ+MTL, Nube LAS RGB, GeoTIFF y Curvado DXF.',
      ]
    ),
  });

  // Also register deliverables on VUE-105-NOV (surveyId 6) so switching to VUE-105-NOV works seamlessly too
  const penonActiveFlight = {
    quarryId: 1,
    surveyId: 6,
    clientCode: 'C101',
    clientName: 'Áridos y Canteras del Sur S.A.',
    flightCode: 'VUE-105-NOV',
    flightNotes: 'Misión Ordinaria Noviembre - Vuelo actual de referencia',
    uploadDate: '2026-11-15',
  };
  registerFile({
    ...penonActiveFlight,
    title: 'Ortomosaico RGB Alta Resolución (GeoTIFF)',
    category: 'orthophoto',
    fileName: 'Ortofoto_RGB_VUE105_Nov2026.tif',
    content: penonGeoTiff,
  });
  registerFile({
    ...penonActiveFlight,
    title: 'Curvas de Nivel 2m VUE-105 (DXF)',
    category: 'contour_dxf',
    fileName: 'Curvas_Nivel_2m_VUE105_Nov2026.dxf',
    content: penonContoursDxf,
  });
  registerFile({
    ...penonActiveFlight,
    title: 'Nube de Puntos RGB VUE-105 (LAS)',
    category: 'pointcloud_las',
    fileName: 'Nube_Puntos_RGB_VUE105_Nov2026.las',
    content: penonLasBuf,
  });
  registerFile({
    ...penonActiveFlight,
    title: 'Informe Oficial de Cubicación VUE-105 (PDF)',
    category: 'pdf_report',
    fileName: 'Informe_Cubicacion_VUE105_Nov2026.pdf',
    content: buildSimpleValidPdf(
      'INGEODRON - INFORME OFICIAL DE CUBICACION',
      'Cliente: Aridos y Canteras del Sur S.A. | Cantera El Penon',
      [
        'Vuelo: VUE-105-NOV (15/11/2026) | Mision Ordinaria Noviembre',
        'Sistema Geodesico: ETRS89 UTM Huso 30N (EPSG:25830)',
        'ACO-105-A (Pila Grava 12/20mm Norte): 31.000,0 m3 netos (52.080,0 t)',
        'ACO-105-B (Pila Grava 12/20mm Sur): 17.580,0 m3 netos (29.534,4 t)',
        'Total Volumen Neto Vuelo VUE-105-NOV: 48.580,0 m3 (81.614,4 t)',
      ]
    ),
  });

  // Register Acopio 3D DXF Overlays for both VUE-105-NOV (surveyId 6) and VUE-106-NOV-PEND (surveyId 18)
  const addDxfOverlayForFlight = (
    surveyId: number,
    quarryId: number,
    flightCode: string,
    flightNotes: string,
    dxfFileName: string,
    stockpilesToMatch: Stockpile[]
  ) => {
    if (seededOverlays.some((o) => o.surveyId === surveyId)) return;
    const { clientFolder, clientDir } = params.ensureClientDirectoryOnDisk(
      'C101',
      'Áridos y Canteras del Sur S.A.'
    );
    const { flightSubFolder, flightDir } = params.ensureFlightSubDirectory(
      clientDir,
      flightCode,
      flightNotes
    );
    const dxfDir = path.join(flightDir, 'dxf_acopios');
    fs.mkdirSync(dxfDir, { recursive: true });
    const dxfPath = path.join(dxfDir, dxfFileName);
    fs.writeFileSync(dxfPath, penonOverlayDxf, 'utf-8');
    const dxfStat = fs.statSync(dxfPath);

    const parsed = parseDxfOverlayText(penonOverlayDxf);
    const matchedPolygons = autoMatchDxfPolygonsToStockpiles(parsed.polygons, stockpilesToMatch);
    seededOverlays.push({
      surveyId,
      quarryId,
      clientId: 1,
      clientCode: 'c101',
      clientName: 'Áridos y Canteras del Sur S.A.',
      clientFolder,
      flightSubFolder,
      flightCode,
      fileName: dxfFileName,
      storedFileName: dxfFileName,
      fileSize: params.formatFileSize(dxfStat.size),
      relativePath: `storage/${clientFolder}/${flightSubFolder}/dxf_acopios/${dxfFileName}`,
      polygons: matchedPolygons,
      surfaceCount: parsed.surfaceCount,
      bounds: parsed.bounds,
      uploadedAt: nowIso,
      updatedAt: nowIso,
    });
  };

  addDxfOverlayForFlight(
    6,
    1,
    'VUE-105-NOV',
    'Misión Ordinaria Noviembre - Vuelo actual de referencia',
    'Perimetros_Acopios_VUE105_Nov2026.dxf',
    SEED_STOCKPILES_EL_PENON
  );
  addDxfOverlayForFlight(
    18,
    1,
    'VUE-106-NOV-PEND',
    'Misión Reciente - Pendiente de validación de puntos de apoyo GNSS',
    'Perimetros_Acopios_VUE106_Nov2026.dxf',
    SEED_STOCKPILES_PENDING
  );

  // -------------------------------------------------------------------------
  // CLIENT 1 Quarry 2: Explotación Las Cumbres (surveyId 22)
  // -------------------------------------------------------------------------
  const terrainCumbres = buildQuarryTerrainData(SEED_QUARRIES[2], SEED_ZONES[2], []);
  const cumbresRgba = renderQuarryRgbPixels(terrainCumbres, 256);
  registerFile({
    quarryId: 2,
    surveyId: 22,
    clientCode: 'C101',
    clientName: 'Áridos y Canteras del Sur S.A.',
    flightCode: 'CUMB-101-NOV',
    flightNotes: 'Acopio subbase caliza 0/40mm',
    title: 'Ortomosaico Las Cumbres (GeoTIFF)',
    category: 'orthophoto',
    fileName: 'Ortofoto_Las_Cumbres_Nov2026.tif',
    uploadDate: '2026-11-15',
    content: encodeGeoTiffRgba(
      256,
      256,
      cumbresRgba,
      terrainCumbres.utmOriginE,
      terrainCumbres.utmOriginN + TERRAIN_SPAN_M,
      TERRAIN_SPAN_M
    ),
  });
  registerFile({
    quarryId: 2,
    surveyId: 22,
    clientCode: 'C101',
    clientName: 'Áridos y Canteras del Sur S.A.',
    flightCode: 'CUMB-101-NOV',
    flightNotes: 'Acopio subbase caliza 0/40mm',
    title: 'Informe Técnico Las Cumbres (PDF)',
    category: 'pdf_report',
    fileName: 'Informe_Las_Cumbres_Nov2026.pdf',
    uploadDate: '2026-11-15',
    content: buildSimpleValidPdf(
      'INGEODRON - INFORME TECNICO LAS CUMBRES',
      'Cliente: Aridos y Canteras del Sur S.A. | Explotacion Las Cumbres',
      [
        'Vuelo: CUMB-101-NOV (15/11/2026)',
        'Material: Subbase Caliza 0/40mm (Densidad 1,75 t/m3)',
        'Volumen Neto: 19.690,0 m3 | Tonelaje estimado: 34.457,5 t',
      ]
    ),
  });

  // -------------------------------------------------------------------------
  // CLIENT 2 (C110): Gravera Jarama Norte (surveyId 20 & 21)
  // -------------------------------------------------------------------------
  const terrainJarama = buildQuarryTerrainData(SEED_QUARRIES[3], SEED_ZONES[3], []);
  const jaramaRgba = renderQuarryRgbPixels(terrainJarama, 256);
  const jaramaTiff = encodeGeoTiffRgba(
    256,
    256,
    jaramaRgba,
    terrainJarama.utmOriginE,
    terrainJarama.utmOriginN + TERRAIN_SPAN_M,
    TERRAIN_SPAN_M
  );
  const jaramaDxf = buildContourDxfText(terrainJarama);

  registerFile({
    quarryId: 3,
    surveyId: 20,
    clientCode: 'C110',
    clientName: 'Hormigones y Gravas Madrid S.L.',
    flightCode: 'JAR-202-NOV',
    flightNotes: 'Vuelo Noviembre - Acopio consolidado para planta de hormigón',
    title: 'Ortomosaico Gravera Jarama Norte (GeoTIFF)',
    category: 'orthophoto',
    fileName: 'Ortofoto_Jarama_Norte_Nov2026.tif',
    uploadDate: '2026-11-14',
    content: jaramaTiff,
  });
  registerFile({
    quarryId: 3,
    surveyId: 20,
    clientCode: 'C110',
    clientName: 'Hormigones y Gravas Madrid S.L.',
    flightCode: 'JAR-202-NOV',
    flightNotes: 'Vuelo Noviembre - Acopio consolidado para planta de hormigón',
    title: 'Curvas de Nivel Jarama Norte (DXF)',
    category: 'contour_dxf',
    fileName: 'Curvas_Nivel_Jarama_Norte_Nov2026.dxf',
    uploadDate: '2026-11-14',
    content: jaramaDxf,
  });
  registerFile({
    quarryId: 3,
    surveyId: 20,
    clientCode: 'C110',
    clientName: 'Hormigones y Gravas Madrid S.L.',
    flightCode: 'JAR-202-NOV',
    flightNotes: 'Vuelo Noviembre - Acopio consolidado para planta de hormigón',
    title: 'Informe Volumétrico Jarama Norte (PDF)',
    category: 'pdf_report',
    fileName: 'Informe_Jarama_Norte_Nov2026.pdf',
    uploadDate: '2026-11-14',
    content: buildSimpleValidPdf(
      'INGEODRON - INFORME VOLUMETRICO JARAMA NORTE',
      'Cliente: Hormigones y Gravas Madrid S.L.',
      [
        'Vuelo: JAR-202-NOV (14/11/2026)',
        'Volumen Acopio Gravilla 4/8mm: 26.025,0 m3 netos (40.338,8 t)',
      ]
    ),
  });
  registerFile({
    quarryId: 3,
    surveyId: 21,
    clientCode: 'C110',
    clientName: 'Hormigones y Gravas Madrid S.L.',
    flightCode: 'JAR-EXT-02',
    flightNotes: 'Control de excavación en vaso Fase II',
    title: 'Informe Excavación Vaso Fase II (PDF)',
    category: 'pdf_report',
    fileName: 'Informe_Excavacion_Fase2_Nov2026.pdf',
    uploadDate: '2026-11-14',
    content: buildSimpleValidPdf(
      'INGEODRON - CONTROL DE EXCAVACION FASE II',
      'Cliente: Hormigones y Gravas Madrid S.L.',
      [
        'Vuelo: JAR-EXT-02 (14/11/2026)',
        'Desmonte acumulado: 19.400,0 m3 | Balance neto: -19.220,0 m3',
      ]
    ),
  });

  // -------------------------------------------------------------------------
  // CLIENT 3 (C120): Cantera Sierra del Levante (surveyId 23)
  // -------------------------------------------------------------------------
  const terrainLevante = buildQuarryTerrainData(SEED_QUARRIES[4], SEED_ZONES[4], []);
  const levanteRgba = renderQuarryRgbPixels(terrainLevante, 256);
  registerFile({
    quarryId: 4,
    surveyId: 23,
    clientCode: 'C120',
    clientName: 'Minería y Áridos del Levante S.A.',
    flightCode: 'LEV-301-NOV',
    flightNotes: 'Control volumétrico Noviembre - Dolomía clasificada Sierra del Levante',
    title: 'Ortomosaico Sierra del Levante (GeoTIFF)',
    category: 'orthophoto',
    fileName: 'Ortofoto_Sierra_Levante_Nov2026.tif',
    uploadDate: '2026-11-16',
    content: encodeGeoTiffRgba(
      256,
      256,
      levanteRgba,
      terrainLevante.utmOriginE,
      terrainLevante.utmOriginN + TERRAIN_SPAN_M,
      TERRAIN_SPAN_M
    ),
  });
  registerFile({
    quarryId: 4,
    surveyId: 23,
    clientCode: 'C120',
    clientName: 'Minería y Áridos del Levante S.A.',
    flightCode: 'LEV-301-NOV',
    flightNotes: 'Control volumétrico Noviembre - Dolomía clasificada Sierra del Levante',
    title: 'Informe Volumétrico Sierra del Levante (PDF)',
    category: 'pdf_report',
    fileName: 'Informe_Sierra_Levante_Nov2026.pdf',
    uploadDate: '2026-11-16',
    content: buildSimpleValidPdf(
      'INGEODRON - INFORME VOLUMETRICO SIERRA DEL LEVANTE',
      'Cliente: Mineria y Aridos del Levante S.A.',
      [
        'Vuelo: LEV-301-NOV (16/11/2026)',
        'Material: Dolomia clasificada 0/20 (1,74 t/m3)',
        'Volumen Neto: 33.260,0 m3 | Tonelaje estimado: 57.872,4 t',
      ]
    ),
  });

  params.writeDeliverablesIndex(seededDeliverables);
  params.writeFlightDxfIndex(seededOverlays);
  fs.writeFileSync(
    markerPath,
    JSON.stringify(
      {
        seededAt: nowIso,
        deliverablesCount: seededDeliverables.length,
        dxfOverlaysCount: seededOverlays.length,
      },
      null,
      2
    ),
    'utf-8'
  );
}
