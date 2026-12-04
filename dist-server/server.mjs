// server.ts
import "dotenv/config";
import express from "express";
import fs2 from "node:fs";
import path2 from "node:path";
import crypto from "node:crypto";
import zlib2 from "node:zlib";
import multer from "multer";
import { ZipArchive } from "archiver";
import yauzl from "yauzl";

// src/utils/dxfOverlayParser.ts
var ACI_HEX_PALETTE = {
  1: "#ef4444",
  // Red
  2: "#eab308",
  // Yellow
  3: "#22c55e",
  // Green
  4: "#06b6d4",
  // Cyan
  5: "#3b82f6",
  // Blue
  6: "#d946ef",
  // Magenta
  7: "#f8fafc",
  // White/Black
  8: "#64748b",
  // Gray
  9: "#94a3b8",
  // Light gray
  10: "#f43f5e",
  12: "#dc2626",
  20: "#fb7185",
  30: "#f97316",
  32: "#ea580c",
  40: "#f59e0b",
  42: "#d97706",
  50: "#facc15",
  60: "#a3e635",
  70: "#84cc16",
  80: "#4ade80",
  90: "#10b981",
  100: "#14b8a6",
  110: "#2dd4bf",
  120: "#06b6d4",
  130: "#0ea5e9",
  140: "#38bdf8",
  150: "#60a5fa",
  160: "#3b82f6",
  170: "#6366f1",
  180: "#818cf8",
  190: "#8b5cf6",
  200: "#a855f7",
  210: "#c084fc",
  220: "#e879f9",
  230: "#ec4899",
  240: "#f472b6"
};
var DXF_DEFAULT_COLOR_PALETTE = [
  "#f59e0b",
  // Amber
  "#10b981",
  // Emerald
  "#38bdf8",
  // Sky
  "#f43f5e",
  // Rose
  "#a855f7",
  // Purple
  "#eab308",
  // Yellow
  "#06b6d4",
  // Cyan
  "#84cc16",
  // Lime
  "#f97316",
  // Orange
  "#ec4899"
  // Pink
];
function aciToHex(aci, fallbackIdx) {
  if (aci !== void 0 && Number.isFinite(aci)) {
    const abs = Math.abs(Math.round(aci));
    if (abs === 7) return "#f59e0b";
    if (ACI_HEX_PALETTE[abs]) return ACI_HEX_PALETTE[abs];
    if (abs > 0 && abs < 256) {
      const keys = Object.keys(ACI_HEX_PALETTE).map(Number);
      let closest = keys[0];
      let bestDiff = Infinity;
      for (const k of keys) {
        const diff = Math.abs(k - abs);
        if (diff < bestDiff) {
          bestDiff = diff;
          closest = k;
        }
      }
      return ACI_HEX_PALETTE[closest];
    }
  }
  return DXF_DEFAULT_COLOR_PALETTE[fallbackIdx % DXF_DEFAULT_COLOR_PALETTE.length];
}
function cleanDxfText(raw) {
  return String(raw || "").replace(/\\[PLp~]/g, " ").replace(/\{[^}]*;([^}]*)\}/g, "$1").replace(/\\[A-Za-z][^;]*;/g, "").replace(/[{}]/g, "").trim();
}
function computePolygonArea2D(pts) {
  if (pts.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % pts.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}
function computePerimeter3D(pts, closed) {
  if (pts.length < 2) return 0;
  let total = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    total += Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
  }
  if (closed && pts.length >= 3) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    total += Math.hypot(first.x - last.x, first.y - last.y, first.z - last.z);
  }
  return total;
}
function isPointInPolygon2D(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect = yi > py !== yj > py && px < (xj - xi) * (py - yi) / (yj - yi || 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}
function computeConvexHull2D(points) {
  if (points.length <= 3) return points;
  const sorted = [...points].sort((a, b) => a.x !== b.x ? a.x - b.x : a.y - b.y);
  const cross = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower = [];
  for (const p of sorted) {
    while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) {
      lower.pop();
    }
    lower.push(p);
  }
  const upper = [];
  for (let i = sorted.length - 1; i >= 0; i--) {
    const p = sorted[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) {
      upper.pop();
    }
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}
function deduplicateClosedVertices(pts) {
  const out = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (prev && Math.abs(prev.x - p.x) < 1e-5 && Math.abs(prev.y - p.y) < 1e-5 && Math.abs(prev.z - p.z) < 1e-5) {
      continue;
    }
    out.push(p);
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.abs(first.x - last.x) < 1e-5 && Math.abs(first.y - last.y) < 1e-5 && Math.abs(first.z - last.z) < 1e-5) {
      out.pop();
    }
  }
  return out;
}
function ocsToWcs(ox, oy, oz, nx, ny, nz) {
  if (Math.abs(nx) < 1e-9 && Math.abs(ny) < 1e-9 && Math.abs(nz - 1) < 1e-9) {
    return { x: ox, y: oy, z: oz };
  }
  const nLen = Math.hypot(nx, ny, nz) || 1;
  const N = [nx / nLen, ny / nLen, nz / nLen];
  const useWorldY = Math.abs(N[0]) < 1 / 64 && Math.abs(N[1]) < 1 / 64;
  const ref = useWorldY ? [0, 1, 0] : [0, 0, 1];
  const axRaw = [
    ref[1] * N[2] - ref[2] * N[1],
    ref[2] * N[0] - ref[0] * N[2],
    ref[0] * N[1] - ref[1] * N[0]
  ];
  const axLen = Math.hypot(axRaw[0], axRaw[1], axRaw[2]) || 1;
  const Ax = [axRaw[0] / axLen, axRaw[1] / axLen, axRaw[2] / axLen];
  const Ay = [
    N[1] * Ax[2] - N[2] * Ax[1],
    N[2] * Ax[0] - N[0] * Ax[2],
    N[0] * Ax[1] - N[1] * Ax[0]
  ];
  return {
    x: Ax[0] * ox + Ay[0] * oy + N[0] * oz,
    y: Ax[1] * ox + Ay[1] * oy + N[1] * oz,
    z: Ax[2] * ox + Ay[2] * oy + N[2] * oz
  };
}
function parseDxfOverlayText(dxfText) {
  const normalized = String(dxfText || "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const lines = normalized.split("\n");
  if (lines.length < 4) {
    throw new Error("El archivo DXF est\xE1 vac\xEDo o no tiene formato ASCII v\xE1lido.");
  }
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = parseInt(lines[i].trim(), 10);
    if (!Number.isFinite(code)) continue;
    pairs.push([code, lines[i + 1].trim()]);
  }
  const layerColors = /* @__PURE__ */ new Map();
  const rawPolys = [];
  const rawTriangles = [];
  const rawLabels = [];
  const blocks = /* @__PURE__ */ new Map();
  let curBlock = null;
  const pendingInserts = [];
  let section = "";
  let inLayerTable = false;
  let curLayerName = "";
  let curLayerColor;
  let entityType = "";
  let curLayer = "0";
  let curColor;
  let curFlags = 0;
  let curElev = 0;
  let curExtrude = [0, 0, 1];
  let lwVerts = [];
  let lwPendingX = null;
  let lwPendingY = null;
  let inPolyline = false;
  let polyLayer = "0";
  let polyColor;
  let polyFlags = 0;
  let polyDefaultZ = 0;
  let polyMeshN = 0;
  let polyExtrude = [0, 0, 1];
  let polyVertices = [];
  let polyMeshVerts = [];
  let polyMeshFaces = [];
  let curVertexX = 0;
  let curVertexY = 0;
  let curVertexZ = 0;
  let curVertexFlags = 0;
  let curFaceIdx = [0, 0, 0, 0];
  let f3Pts = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 }
  ];
  let curTextStr = "";
  let curTextX = 0;
  let curTextY = 0;
  let curTextZ = 0;
  let curInsertName = "";
  let curInsertX = 0;
  let curInsertY = 0;
  let curInsertZ = 0;
  let curInsertSx = 1;
  let curInsertSy = 1;
  let curInsertSz = 1;
  let curInsertRot = 0;
  const targetPolys = () => section === "BLOCKS" && curBlock ? curBlock.polys : rawPolys;
  const targetTris = () => section === "BLOCKS" && curBlock ? curBlock.tris : rawTriangles;
  const targetLabels = () => section === "BLOCKS" && curBlock ? curBlock.labels : rawLabels;
  const pushTri = (layer, color, a, b, c) => {
    targetTris().push({
      layer,
      color,
      verts: [a, b, c],
      centroid: {
        x: (a.x + b.x + c.x) / 3,
        y: (a.y + b.y + c.y) / 3,
        z: (a.z + b.z + c.z) / 3
      }
    });
  };
  const flushEntity = () => {
    if (!entityType) return;
    if (entityType === "LWPOLYLINE") {
      if (lwPendingX !== null && lwPendingY !== null) {
        lwVerts.push(ocsToWcs(lwPendingX, lwPendingY, curElev, curExtrude[0], curExtrude[1], curExtrude[2]));
      }
      const cleaned = deduplicateClosedVertices(lwVerts);
      if (cleaned.length >= 3) {
        targetPolys().push({
          layer: curLayer,
          color: curColor,
          closed: (curFlags & 1) === 1 || lwVerts.length > cleaned.length,
          vertices: cleaned
        });
      }
    } else if (entityType === "VERTEX" && inPolyline) {
      const isFaceIndex = (curVertexFlags & 128) === 128 && (curVertexFlags & 64) !== 64;
      if ((polyFlags & 64) === 64 && isFaceIndex) {
        polyMeshFaces.push([curFaceIdx[0], curFaceIdx[1], curFaceIdx[2], curFaceIdx[3]]);
      } else {
        const rawZ = Number.isFinite(curVertexZ) ? curVertexZ : polyDefaultZ;
        const is3dPoly = (polyFlags & 8) === 8 || (polyFlags & 16) === 16 || (polyFlags & 64) === 64;
        const pt = is3dPoly ? { x: curVertexX, y: curVertexY, z: rawZ } : ocsToWcs(curVertexX, curVertexY, rawZ, polyExtrude[0], polyExtrude[1], polyExtrude[2]);
        if ((polyFlags & 64) === 64 || (polyFlags & 16) === 16) {
          polyMeshVerts.push(pt);
        } else {
          polyVertices.push(pt);
        }
      }
    } else if (entityType === "3DFACE") {
      const [p0, p1, p2, p3] = f3Pts;
      pushTri(curLayer, curColor, p0, p1, p2);
      const sameAsP2 = Math.abs(p3.x - p2.x) < 1e-6 && Math.abs(p3.y - p2.y) < 1e-6 && Math.abs(p3.z - p2.z) < 1e-6;
      const sameAsP0 = Math.abs(p3.x - p0.x) < 1e-6 && Math.abs(p3.y - p0.y) < 1e-6 && Math.abs(p3.z - p0.z) < 1e-6;
      if (!sameAsP2 && !sameAsP0) {
        pushTri(curLayer, curColor, p0, p2, p3);
      }
    } else if (entityType === "TEXT" || entityType === "MTEXT") {
      const clean = cleanDxfText(curTextStr);
      if (clean) {
        const pt = ocsToWcs(curTextX, curTextY, curTextZ, curExtrude[0], curExtrude[1], curExtrude[2]);
        targetLabels().push({
          layer: curLayer,
          text: clean,
          x: pt.x,
          y: pt.y,
          z: pt.z
        });
      }
    } else if (entityType === "INSERT" && section === "ENTITIES" && curInsertName) {
      const wcsOrigin = ocsToWcs(
        curInsertX,
        curInsertY,
        curInsertZ,
        curExtrude[0],
        curExtrude[1],
        curExtrude[2]
      );
      pendingInserts.push({
        blockName: curInsertName,
        x: wcsOrigin.x,
        y: wcsOrigin.y,
        z: wcsOrigin.z,
        sx: Number.isFinite(curInsertSx) && curInsertSx !== 0 ? curInsertSx : 1,
        sy: Number.isFinite(curInsertSy) && curInsertSy !== 0 ? curInsertSy : 1,
        sz: Number.isFinite(curInsertSz) && curInsertSz !== 0 ? curInsertSz : 1,
        rotDeg: Number.isFinite(curInsertRot) ? curInsertRot : 0,
        layer: curLayer,
        color: curColor
      });
    }
    entityType = "";
  };
  const flushPolyline = () => {
    if (!inPolyline) return;
    if ((polyFlags & 64) === 64) {
      for (const face of polyMeshFaces) {
        const idxList = face.map((v) => Math.abs(v) - 1).filter((idx) => idx >= 0 && idx < polyMeshVerts.length);
        if (idxList.length >= 3) {
          pushTri(
            polyLayer,
            polyColor,
            polyMeshVerts[idxList[0]],
            polyMeshVerts[idxList[1]],
            polyMeshVerts[idxList[2]]
          );
          if (idxList.length >= 4 && idxList[3] !== idxList[2] && idxList[3] !== idxList[0]) {
            pushTri(
              polyLayer,
              polyColor,
              polyMeshVerts[idxList[0]],
              polyMeshVerts[idxList[2]],
              polyMeshVerts[idxList[3]]
            );
          }
        }
      }
    } else if ((polyFlags & 16) === 16 && polyMeshN >= 2 && polyMeshVerts.length >= 4) {
      const n = polyMeshN;
      const m = Math.floor(polyMeshVerts.length / n);
      for (let r = 0; r < m - 1; r++) {
        for (let c = 0; c < n - 1; c++) {
          const a = polyMeshVerts[r * n + c];
          const b = polyMeshVerts[r * n + c + 1];
          const d = polyMeshVerts[(r + 1) * n + c];
          const e = polyMeshVerts[(r + 1) * n + c + 1];
          pushTri(polyLayer, polyColor, a, b, e);
          pushTri(polyLayer, polyColor, a, e, d);
        }
      }
    } else {
      const cleaned = deduplicateClosedVertices(polyVertices);
      if (cleaned.length >= 3) {
        targetPolys().push({
          layer: polyLayer,
          color: polyColor,
          closed: (polyFlags & 1) === 1 || polyVertices.length > cleaned.length,
          vertices: cleaned
        });
      }
    }
    inPolyline = false;
    polyVertices = [];
    polyMeshVerts = [];
    polyMeshFaces = [];
  };
  for (let i = 0; i < pairs.length; i++) {
    const [code, val] = pairs[i];
    if (code === 0) {
      if (val === "SECTION") {
        flushEntity();
        flushPolyline();
        curBlock = null;
        if (i + 1 < pairs.length && pairs[i + 1][0] === 2) {
          section = pairs[i + 1][1].toUpperCase();
        }
        continue;
      }
      if (val === "ENDSEC" || val === "EOF") {
        flushEntity();
        flushPolyline();
        if (curBlock && curBlock.name) {
          blocks.set(curBlock.name, curBlock);
        }
        curBlock = null;
        inLayerTable = false;
        section = "";
        continue;
      }
      if (section === "TABLES") {
        if (val === "TABLE" && i + 1 < pairs.length && pairs[i + 1][0] === 2) {
          inLayerTable = pairs[i + 1][1].toUpperCase() === "LAYER";
          continue;
        }
        if (val === "ENDTAB") {
          if (inLayerTable && curLayerName) {
            if (curLayerColor !== void 0) layerColors.set(curLayerName, curLayerColor);
            curLayerName = "";
            curLayerColor = void 0;
          }
          inLayerTable = false;
          continue;
        }
        if (inLayerTable && val === "LAYER") {
          if (curLayerName && curLayerColor !== void 0) {
            layerColors.set(curLayerName, curLayerColor);
          }
          curLayerName = "";
          curLayerColor = void 0;
          continue;
        }
      }
      if (section === "BLOCKS") {
        if (val === "BLOCK") {
          flushEntity();
          flushPolyline();
          curBlock = { name: "", base: { x: 0, y: 0, z: 0 }, polys: [], tris: [], labels: [] };
          entityType = "BLOCK_HEADER";
          continue;
        }
        if (val === "ENDBLK") {
          flushEntity();
          flushPolyline();
          if (curBlock && curBlock.name) {
            blocks.set(curBlock.name, curBlock);
          }
          curBlock = null;
          entityType = "";
          continue;
        }
      }
      if (section === "ENTITIES" || section === "BLOCKS" && curBlock !== null) {
        flushEntity();
        if (val === "SEQEND") {
          flushPolyline();
          continue;
        }
        if (val === "POLYLINE") {
          flushPolyline();
          inPolyline = true;
          polyLayer = "0";
          polyColor = void 0;
          polyFlags = 0;
          polyDefaultZ = 0;
          polyMeshN = 0;
          polyExtrude = [0, 0, 1];
          polyVertices = [];
          polyMeshVerts = [];
          polyMeshFaces = [];
          entityType = "POLYLINE";
          continue;
        }
        entityType = val.toUpperCase();
        curLayer = "0";
        curColor = void 0;
        curFlags = 0;
        curElev = 0;
        curExtrude = [0, 0, 1];
        lwVerts = [];
        lwPendingX = null;
        lwPendingY = null;
        curVertexX = 0;
        curVertexY = 0;
        curVertexZ = polyDefaultZ;
        curVertexFlags = 0;
        curFaceIdx = [0, 0, 0, 0];
        f3Pts = [
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 0 },
          { x: 0, y: 0, z: 0 }
        ];
        curTextStr = "";
        curTextX = 0;
        curTextY = 0;
        curTextZ = 0;
        curInsertName = "";
        curInsertX = 0;
        curInsertY = 0;
        curInsertZ = 0;
        curInsertSx = 1;
        curInsertSy = 1;
        curInsertSz = 1;
        curInsertRot = 0;
        continue;
      }
    }
    if (section === "TABLES" && inLayerTable) {
      if (code === 2) curLayerName = val;
      else if (code === 62) {
        const c = parseInt(val, 10);
        if (Number.isFinite(c)) curLayerColor = Math.abs(c);
      }
      continue;
    }
    if (section === "BLOCKS" && entityType === "BLOCK_HEADER" && curBlock) {
      if (code === 2) curBlock.name = val;
      else if (code === 10) curBlock.base.x = parseFloat(val) || 0;
      else if (code === 20) curBlock.base.y = parseFloat(val) || 0;
      else if (code === 30) curBlock.base.z = parseFloat(val) || 0;
      continue;
    }
    if (section !== "ENTITIES" && !(section === "BLOCKS" && curBlock !== null)) continue;
    if (entityType === "POLYLINE") {
      if (code === 8) polyLayer = val || "0";
      else if (code === 62) {
        const c = parseInt(val, 10);
        if (Number.isFinite(c)) polyColor = Math.abs(c);
      } else if (code === 70) polyFlags = parseInt(val, 10) || 0;
      else if (code === 72) polyMeshN = parseInt(val, 10) || 0;
      else if (code === 30) polyDefaultZ = parseFloat(val) || 0;
      else if (code === 210) polyExtrude[0] = parseFloat(val) || 0;
      else if (code === 220) polyExtrude[1] = parseFloat(val) || 0;
      else if (code === 230) polyExtrude[2] = parseFloat(val) || 1;
      continue;
    }
    if (entityType === "VERTEX") {
      if (code === 10) curVertexX = parseFloat(val) || 0;
      else if (code === 20) curVertexY = parseFloat(val) || 0;
      else if (code === 30) curVertexZ = parseFloat(val) || 0;
      else if (code === 70) curVertexFlags = parseInt(val, 10) || 0;
      else if (code === 71) curFaceIdx[0] = parseInt(val, 10) || 0;
      else if (code === 72) curFaceIdx[1] = parseInt(val, 10) || 0;
      else if (code === 73) curFaceIdx[2] = parseInt(val, 10) || 0;
      else if (code === 74) curFaceIdx[3] = parseInt(val, 10) || 0;
      continue;
    }
    if (entityType === "LWPOLYLINE") {
      if (code === 8) curLayer = val || "0";
      else if (code === 62) {
        const c = parseInt(val, 10);
        if (Number.isFinite(c)) curColor = Math.abs(c);
      } else if (code === 70) curFlags = parseInt(val, 10) || 0;
      else if (code === 38) curElev = parseFloat(val) || 0;
      else if (code === 210) curExtrude[0] = parseFloat(val) || 0;
      else if (code === 220) curExtrude[1] = parseFloat(val) || 0;
      else if (code === 230) curExtrude[2] = parseFloat(val) || 1;
      else if (code === 10) {
        if (lwPendingX !== null && lwPendingY !== null) {
          lwVerts.push(ocsToWcs(lwPendingX, lwPendingY, curElev, curExtrude[0], curExtrude[1], curExtrude[2]));
        }
        lwPendingX = parseFloat(val) || 0;
        lwPendingY = null;
      } else if (code === 20) {
        lwPendingY = parseFloat(val) || 0;
        if (lwPendingX !== null) {
          lwVerts.push(ocsToWcs(lwPendingX, lwPendingY, curElev, curExtrude[0], curExtrude[1], curExtrude[2]));
          lwPendingX = null;
          lwPendingY = null;
        }
      }
      continue;
    }
    if (entityType === "3DFACE") {
      if (code === 8) curLayer = val || "0";
      else if (code === 62) {
        const c = parseInt(val, 10);
        if (Number.isFinite(c)) curColor = Math.abs(c);
      } else if (code === 10) f3Pts[0].x = parseFloat(val) || 0;
      else if (code === 20) f3Pts[0].y = parseFloat(val) || 0;
      else if (code === 30) f3Pts[0].z = parseFloat(val) || 0;
      else if (code === 11) f3Pts[1].x = parseFloat(val) || 0;
      else if (code === 21) f3Pts[1].y = parseFloat(val) || 0;
      else if (code === 31) f3Pts[1].z = parseFloat(val) || 0;
      else if (code === 12) f3Pts[2].x = parseFloat(val) || 0;
      else if (code === 22) f3Pts[2].y = parseFloat(val) || 0;
      else if (code === 32) f3Pts[2].z = parseFloat(val) || 0;
      else if (code === 13) f3Pts[3].x = parseFloat(val) || 0;
      else if (code === 23) f3Pts[3].y = parseFloat(val) || 0;
      else if (code === 33) f3Pts[3].z = parseFloat(val) || 0;
      continue;
    }
    if (entityType === "TEXT" || entityType === "MTEXT") {
      if (code === 8) curLayer = val || "0";
      else if (code === 1 || code === 3) curTextStr += val;
      else if (code === 10) curTextX = parseFloat(val) || 0;
      else if (code === 20) curTextY = parseFloat(val) || 0;
      else if (code === 30) curTextZ = parseFloat(val) || 0;
      else if (code === 210) curExtrude[0] = parseFloat(val) || 0;
      else if (code === 220) curExtrude[1] = parseFloat(val) || 0;
      else if (code === 230) curExtrude[2] = parseFloat(val) || 1;
      continue;
    }
    if (entityType === "INSERT") {
      if (code === 8) curLayer = val || "0";
      else if (code === 62) {
        const c = parseInt(val, 10);
        if (Number.isFinite(c)) curColor = Math.abs(c);
      } else if (code === 2) curInsertName = val;
      else if (code === 10) curInsertX = parseFloat(val) || 0;
      else if (code === 20) curInsertY = parseFloat(val) || 0;
      else if (code === 30) curInsertZ = parseFloat(val) || 0;
      else if (code === 41) curInsertSx = parseFloat(val) || 1;
      else if (code === 42) curInsertSy = parseFloat(val) || 1;
      else if (code === 43) curInsertSz = parseFloat(val) || 1;
      else if (code === 50) curInsertRot = parseFloat(val) || 0;
      else if (code === 210) curExtrude[0] = parseFloat(val) || 0;
      else if (code === 220) curExtrude[1] = parseFloat(val) || 0;
      else if (code === 230) curExtrude[2] = parseFloat(val) || 1;
    }
  }
  flushEntity();
  flushPolyline();
  for (const ins of pendingInserts) {
    const blk = blocks.get(ins.blockName);
    if (!blk) continue;
    const rad = ins.rotDeg * Math.PI / 180;
    const cosR = Math.cos(rad);
    const sinR = Math.sin(rad);
    const xformPt = (pt) => {
      const lx = (pt.x - blk.base.x) * ins.sx;
      const ly = (pt.y - blk.base.y) * ins.sy;
      const lz = (pt.z - blk.base.z) * ins.sz;
      return {
        x: ins.x + lx * cosR - ly * sinR,
        y: ins.y + lx * sinR + ly * cosR,
        z: ins.z + lz
      };
    };
    for (const p of blk.polys) {
      rawPolys.push({
        layer: p.layer === "0" ? ins.layer : p.layer,
        color: p.color ?? ins.color,
        closed: p.closed,
        vertices: p.vertices.map(xformPt)
      });
    }
    for (const t of blk.tris) {
      const a = xformPt(t.verts[0]);
      const b = xformPt(t.verts[1]);
      const c = xformPt(t.verts[2]);
      rawTriangles.push({
        layer: t.layer === "0" ? ins.layer : t.layer,
        color: t.color ?? ins.color,
        verts: [a, b, c],
        centroid: {
          x: (a.x + b.x + c.x) / 3,
          y: (a.y + b.y + c.y) / 3,
          z: (a.z + b.z + c.z) / 3
        }
      });
    }
    for (const lbl of blk.labels) {
      const p = xformPt({ x: lbl.x, y: lbl.y, z: lbl.z });
      rawLabels.push({
        layer: lbl.layer === "0" ? ins.layer : lbl.layer,
        text: lbl.text,
        x: p.x,
        y: p.y,
        z: p.z
      });
    }
  }
  if (rawPolys.length === 0 && rawTriangles.length === 0) {
    for (const blk of blocks.values()) {
      if (blk.name.startsWith("*")) continue;
      rawPolys.push(...blk.polys);
      rawTriangles.push(...blk.tris);
      rawLabels.push(...blk.labels);
    }
  }
  if (rawPolys.length === 0 && rawTriangles.length > 0) {
    const trisByLayer = /* @__PURE__ */ new Map();
    for (const tri of rawTriangles) {
      const list = trisByLayer.get(tri.layer) || [];
      list.push(tri);
      trisByLayer.set(tri.layer, list);
    }
    for (const [layer, tris] of trisByLayer.entries()) {
      const allPts = tris.flatMap((t) => t.verts);
      const hull = computeConvexHull2D(allPts);
      if (hull.length >= 3) {
        rawPolys.push({
          layer,
          color: tris.find((t) => t.color !== void 0)?.color,
          closed: true,
          vertices: hull
        });
      }
    }
  }
  if (rawPolys.length === 0) {
    throw new Error(
      "No se detectaron pol\xEDgonos 3D ni superficies cerradas (POLYLINE / LWPOLYLINE / 3DFACE) en el archivo DXF."
    );
  }
  const polygons = rawPolys.map((poly, idx) => {
    const verts = poly.vertices;
    let sumX = 0;
    let sumY = 0;
    let sumZ = 0;
    let minZ2 = Infinity;
    let maxZ2 = -Infinity;
    for (const v of verts) {
      sumX += v.x;
      sumY += v.y;
      sumZ += v.z;
      if (v.z < minZ2) minZ2 = v.z;
      if (v.z > maxZ2) maxZ2 = v.z;
    }
    const n = verts.length;
    const centroid = { x: sumX / n, y: sumY / n, z: sumZ / n };
    const aci = poly.color ?? layerColors.get(poly.layer);
    const color = aciToHex(aci, idx);
    const insideTris = rawTriangles.filter(
      (tri) => isPointInPolygon2D(tri.centroid.x, tri.centroid.y, verts)
    );
    const layerFallbackTris = insideTris.length > 0 ? insideTris : rawTriangles.filter((tri) => tri.layer === poly.layer);
    for (const tri of layerFallbackTris) {
      for (const tv of tri.verts) {
        if (tv.z < minZ2) minZ2 = tv.z;
        if (tv.z > maxZ2) maxZ2 = tv.z;
      }
    }
    const matchedText = rawLabels.find((lbl) => isPointInPolygon2D(lbl.x, lbl.y, verts));
    const layerSuffix = poly.layer && poly.layer !== "0" ? ` \xB7 ${poly.layer}` : "";
    const defaultLabel = matchedText?.text ? matchedText.text.slice(0, 48) : `Pol\xEDgono ${String(idx + 1).padStart(2, "0")}${layerSuffix}`;
    const safeMinZ = Number.isFinite(minZ2) ? minZ2 : 0;
    const safeMaxZ = Number.isFinite(maxZ2) ? maxZ2 : safeMinZ;
    const meanZ = layerFallbackTris.length > 0 ? layerFallbackTris.reduce((acc, t) => acc + t.centroid.z, 0) / layerFallbackTris.length : centroid.z;
    return {
      id: `dxf-poly-${idx + 1}`,
      index: idx + 1,
      layer: poly.layer || "0",
      label: defaultLabel,
      color,
      closed: poly.closed,
      vertices: verts,
      surfaceTriangles: layerFallbackTris.length > 0 ? layerFallbackTris.map((t) => t.verts) : void 0,
      areaM2: Math.round(computePolygonArea2D(verts) * 100) / 100,
      perimeterM: Math.round(computePerimeter3D(verts, poly.closed) * 100) / 100,
      centroid: {
        x: Math.round(centroid.x * 1e3) / 1e3,
        y: Math.round(centroid.y * 1e3) / 1e3,
        z: Math.round(meanZ * 1e3) / 1e3
      },
      minZ: Math.round(safeMinZ * 1e3) / 1e3,
      maxZ: Math.round(safeMaxZ * 1e3) / 1e3,
      meanZ: Math.round(meanZ * 1e3) / 1e3,
      stockpileId: null,
      visible: true
    };
  });
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  const expand = (p) => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  };
  for (const p of polygons) {
    p.vertices.forEach(expand);
    p.surfaceTriangles?.forEach((tri) => tri.forEach(expand));
  }
  return {
    polygons,
    surfaceCount: rawTriangles.length,
    bounds: {
      minX: Number.isFinite(minX) ? minX : 0,
      maxX: Number.isFinite(maxX) ? maxX : 0,
      minY: Number.isFinite(minY) ? minY : 0,
      maxY: Number.isFinite(maxY) ? maxY : 0,
      minZ: Number.isFinite(minZ) ? minZ : 0,
      maxZ: Number.isFinite(maxZ) ? maxZ : 0
    }
  };
}
function autoMatchDxfPolygonsToStockpiles(polygons, stockpiles) {
  if (!stockpiles || stockpiles.length === 0) return polygons;
  const usedStockpileIds = /* @__PURE__ */ new Set();
  return polygons.map((poly) => {
    if (poly.stockpileId && stockpiles.some((s) => s.id === poly.stockpileId)) {
      usedStockpileIds.add(poly.stockpileId);
      return poly;
    }
    const searchHay = `${poly.label} ${poly.layer}`.toLowerCase();
    const matched = stockpiles.find((st) => {
      const code = st.code.trim().toLowerCase();
      const name = st.name.trim().toLowerCase();
      return code && searchHay.includes(code) || name && name.length >= 4 && searchHay.includes(name);
    });
    if (matched) {
      usedStockpileIds.add(matched.id);
      return { ...poly, stockpileId: matched.id };
    }
    return poly;
  });
}

// src/utils/pdfMeasurementsParser.ts
function groupPdfTextItemsIntoLines(rawItems) {
  const positioned = [];
  for (const rawItem of rawItems) {
    if (typeof rawItem !== "object" || rawItem === null || !("str" in rawItem) || !("transform" in rawItem)) {
      continue;
    }
    const str = String(rawItem.str ?? "");
    if (!str.trim()) continue;
    const transform = rawItem.transform;
    if (!Array.isArray(transform) || transform.length < 6) continue;
    const x = Number(transform[4]) || 0;
    const y = Number(transform[5]) || 0;
    positioned.push({ x, y, text: str });
  }
  positioned.sort((a, b) => {
    if (Math.abs(b.y - a.y) > 2.8) return b.y - a.y;
    return a.x - b.x;
  });
  const rows = [];
  for (const item of positioned) {
    const lastRow = rows[rows.length - 1];
    if (!lastRow || Math.abs(item.y - lastRow.y) > 2.8) {
      rows.push({ y: item.y, tokens: [{ x: item.x, text: item.text }] });
    } else {
      lastRow.tokens.push({ x: item.x, text: item.text });
    }
  }
  return rows.map(
    (row) => row.tokens.sort((a, b) => a.x - b.x).map((t) => t.text).join(" ").replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()
  ).filter(Boolean);
}
function parseFlexiblePdfNumber(raw) {
  const txt = String(raw ?? "").trim();
  if (!txt) return void 0;
  let cleaned = txt.replace(/\s+/g, "").replace(/[^\d,.-]/g, "");
  if (!cleaned) return void 0;
  const lastComma = cleaned.lastIndexOf(",");
  const lastDot = cleaned.lastIndexOf(".");
  if (lastComma > -1 && lastDot > -1) {
    if (lastComma > lastDot) {
      cleaned = cleaned.replace(/\./g, "").replace(",", ".");
    } else {
      cleaned = cleaned.replace(/,/g, "");
    }
  } else if (lastComma > -1) {
    const afterComma = cleaned.slice(lastComma + 1);
    if (afterComma.length === 3 && /^-?\d{1,3},\d{3}$/.test(cleaned)) {
      cleaned = cleaned.replace(/,/g, "");
    } else {
      cleaned = cleaned.replace(",", ".");
    }
  }
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : void 0;
}
function buildSuggestedStockpileCode(name, index) {
  const cleanName = String(name || "").trim();
  const numberedMatch = cleanName.match(/^(?:acopio|stockpile|mont[oó]n|pila)\s*#?\s*0*(\d+)$/i);
  if (numberedMatch) {
    const num = parseInt(numberedMatch[1], 10);
    return `ACO-${String(num).padStart(2, "0")}`;
  }
  const slug = cleanName.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 14);
  if (slug) {
    return slug.startsWith("ACO-") ? slug : `ACO-${slug}`;
  }
  return `ACO-${String(index).padStart(2, "0")}`;
}
function extractDateHintFromPdfFileName(fileName) {
  const raw = String(fileName || "");
  const dmyFull = raw.match(/(?:^|[^0-9])(\d{2})[_-](\d{2})[_-](\d{4})(?:[^0-9]|$)/);
  if (dmyFull) {
    const [, dd, mm, yyyy] = dmyFull;
    return `${yyyy}-${mm}-${dd}`;
  }
  const dmyShort = raw.match(/(?:^|[^0-9])(\d{2})[_-](\d{2})[_-](\d{2})(?:[^0-9]|$)/);
  if (dmyShort) {
    const [, dd, mm, yy] = dmyShort;
    const day = Number(dd);
    const mon = Number(mm);
    if (day >= 1 && day <= 31 && mon >= 1 && mon <= 12) {
      return `20${yy}-${mm}-${dd}`;
    }
  }
  const ymd = raw.match(/(?:^|[^0-9])(\d{4})[_-](\d{2})[_-](\d{2})(?:[^0-9]|$)/);
  if (ymd) {
    return `${ymd[1]}-${ymd[2]}-${ymd[3]}`;
  }
  return void 0;
}
function parse3DsurveyMeasurementsLines(lines, fileName) {
  const cleanedLines = lines.map((l) => l.replace(/\u00a0/g, " ").replace(/\s+/g, " ").trim()).filter(Boolean);
  let software;
  const fullHeaderSample = cleanedLines.slice(0, 14).join(" ");
  const versionMatch = fullHeaderSample.match(/Versi[oó]n\s+([0-9]+(?:\.[0-9]+)*)/i);
  if (/3Dsurvey/i.test(fullHeaderSample) || /procesamiento de im[áa]genes a[ée]reas/i.test(fullHeaderSample)) {
    software = versionMatch ? `3Dsurvey v${versionMatch[1]}` : "3Dsurvey";
  } else if (versionMatch) {
    software = `v${versionMatch[1]}`;
  }
  const blocks = [];
  let current = null;
  let pendingNameFromNextLine = false;
  const flushCurrent = () => {
    if (!current) return;
    if (current.name && (current.fillVolumeM3 !== void 0 || current.cutVolumeM3 !== void 0 || current.netVolumeM3 !== void 0 || current.area2dM2 !== void 0)) {
      blocks.push(current);
    }
    current = null;
  };
  for (const line of cleanedLines) {
    if (/^volume_orthophoto_not_available$/i.test(line)) {
      continue;
    }
    if (pendingNameFromNextLine) {
      pendingNameFromNextLine = false;
      if (!/^(?:Relleno|Desmonte|Neto|[ÁA]rea)/i.test(line)) {
        current = { name: line };
        continue;
      }
    }
    const emptyNameMatch = line.match(/^(?:Volumen\s+|Volume\s+)?(?:Nombre|Name)\s*:\s*$/i);
    if (emptyNameMatch) {
      flushCurrent();
      pendingNameFromNextLine = true;
      continue;
    }
    const nameMatch = line.match(/^(?:Volumen\s+|Volume\s+)?(?:Nombre|Name)\s*:\s*(.+)$/i);
    if (nameMatch) {
      flushCurrent();
      current = {
        name: nameMatch[1].trim()
      };
      continue;
    }
    if (!current) {
      const inlineName = line.match(/(?:Nombre|Name)\s*:\s*(.+)$/i);
      if (inlineName) {
        current = { name: inlineName[1].trim() };
      }
      continue;
    }
    const fillMatch = line.match(/(?:Relleno|Terrapl[eé]n|Fill(?:\s+volume)?)\s*:\s*([+-]?\d[\d.,]*)/i);
    if (fillMatch) {
      const val = parseFlexiblePdfNumber(fillMatch[1]);
      if (val !== void 0) current.fillVolumeM3 = val;
    }
    const cutMatch = line.match(/(?:Desmonte|Corte|Cut(?:\s+volume)?)\s*:\s*([+-]?\d[\d.,]*)/i);
    if (cutMatch) {
      const val = parseFlexiblePdfNumber(cutMatch[1]);
      if (val !== void 0) current.cutVolumeM3 = val;
    }
    const netMatch = line.match(/(?:Neto|Volumen\s+neto|Net(?:\s+volume)?)\s*:\s*([+-]?\d[\d.,]*)/i);
    if (netMatch) {
      const val = parseFlexiblePdfNumber(netMatch[1]);
      if (val !== void 0) current.netVolumeM3 = val;
    }
    const area2dMatch = line.match(/(?:[ÁA]rea\s*2D|Superficie\s*2D|2D\s*Area)\s*:\s*([+-]?\d[\d.,]*)/i);
    if (area2dMatch) {
      const val = parseFlexiblePdfNumber(area2dMatch[1]);
      if (val !== void 0) current.area2dM2 = val;
    }
    const lowMatch = line.match(
      /(?:Punto\s+m[áa]s\s+bajo|Cota\s+m[íi]n(?:ima)?|Lowest\s+point|Min\.?\s*elevation)\s*:\s*([+-]?\d[\d.,]*)/i
    );
    if (lowMatch) {
      const val = parseFlexiblePdfNumber(lowMatch[1]);
      if (val !== void 0) current.baseElevationM = val;
    }
  }
  flushCurrent();
  const usedCodes = /* @__PURE__ */ new Set();
  const items = blocks.map((b, idx) => {
    const fill = Math.round((b.fillVolumeM3 ?? 0) * 100) / 100;
    const cut = Math.round((b.cutVolumeM3 ?? 0) * 100) / 100;
    const net = b.netVolumeM3 !== void 0 ? Math.round(b.netVolumeM3 * 100) / 100 : Math.round((fill - cut) * 100) / 100;
    const area2d = Math.round((b.area2dM2 ?? 0) * 100) / 100;
    let code = buildSuggestedStockpileCode(b.name, idx + 1);
    if (usedCodes.has(code)) {
      code = `${code}-${idx + 1}`;
    }
    usedCodes.add(code);
    return {
      index: idx + 1,
      name: b.name,
      suggestedCode: code,
      fillVolumeM3: fill,
      cutVolumeM3: cut,
      netVolumeM3: net,
      area2dM2: area2d,
      baseElevationM: b.baseElevationM
    };
  });
  const totals = items.reduce(
    (acc, item) => {
      acc.fillVolumeM3 += item.fillVolumeM3;
      acc.cutVolumeM3 += item.cutVolumeM3;
      acc.netVolumeM3 += item.netVolumeM3;
      acc.area2dM2 += item.area2dM2;
      return acc;
    },
    {
      count: items.length,
      fillVolumeM3: 0,
      cutVolumeM3: 0,
      netVolumeM3: 0,
      area2dM2: 0
    }
  );
  return {
    software,
    fileNameDateHint: extractDateHintFromPdfFileName(fileName),
    items,
    totals: {
      count: totals.count,
      fillVolumeM3: Math.round(totals.fillVolumeM3 * 100) / 100,
      cutVolumeM3: Math.round(totals.cutVolumeM3 * 100) / 100,
      netVolumeM3: Math.round(totals.netVolumeM3 * 100) / 100,
      area2dM2: Math.round(totals.area2dM2 * 100) / 100
    }
  };
}

// src/utils/exampleAssetsSeed.ts
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

// src/utils/quarryTerrainModel.ts
var TERRAIN_SPAN_M = 400;
var TERRAIN_HALF_M = TERRAIN_SPAN_M / 2;
var ELEV_MIN_M = 705;
var ELEV_MAX_M = 755;
function hash2D(x, z, seed) {
  const s = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}
function valueNoise(x, z, seed) {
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
function fbm(x, z, seed) {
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
function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-5)));
  return t * t * (3 - 2 * t);
}
function parseUtmOrigin(quarry) {
  const baseId = quarry?.id || 1;
  const e0 = Math.round(254200 + baseId * 340);
  const n0 = Math.round(4118600 + baseId * 210);
  return { e0, n0 };
}
function distToSegment(px, pz, ax, az, bx, bz) {
  const vx = bx - ax;
  const vz = bz - az;
  const wx = px - ax;
  const wz = pz - az;
  const lenSq = vx * vx + vz * vz;
  const t = lenSq > 1e-6 ? Math.max(0, Math.min(1, (wx * vx + wz * vz) / lenSq)) : 0;
  const dx = px - (ax + t * vx);
  const dz = pz - (az + t * vz);
  return { dist: Math.hypot(dx, dz), t };
}
var HAUL_RAMP_WAYPOINTS = [
  { x: 162, z: -135, elev: 749.5 },
  { x: 132, z: -48, elev: 741 },
  { x: 120, z: 58, elev: 732 },
  { x: 48, z: 112, elev: 722.5 },
  { x: -38, z: 102, elev: 715.5 },
  { x: -64, z: 54, elev: 711.2 }
];
function evaluateHaulRampInfo(x, z) {
  let minDist = Infinity;
  let roadElev = 711.2;
  for (let i = 0; i < HAUL_RAMP_WAYPOINTS.length - 1; i++) {
    const a = HAUL_RAMP_WAYPOINTS[i];
    const b = HAUL_RAMP_WAYPOINTS[i + 1];
    const { dist, t } = distToSegment(x, z, a.x, a.z, b.x, b.z);
    if (dist < minDist) {
      minDist = dist;
      roadElev = a.elev + (b.elev - a.elev) * t;
    }
  }
  return {
    dist: minDist,
    elev: roadElev,
    isRoad: minDist < 9.5
  };
}
function buildQuarryTerrainData(quarry, zones, stockpilesInput) {
  const seed = (quarry?.id || 1) * 17 + 7;
  const { e0, n0 } = parseUtmOrigin(quarry);
  const gridSize = 256;
  const heights = new Float32Array(gridSize * gridSize);
  const worldToUtm = (worldX, worldZ) => ({
    easting: Math.round((e0 + worldX + TERRAIN_HALF_M) * 10) / 10,
    northing: Math.round((n0 - worldZ + TERRAIN_HALF_M) * 10) / 10
  });
  const effectiveSource = stockpilesInput.length > 0 ? stockpilesInput : zones.length > 0 ? zones.map((z, idx) => ({
    id: z.id || idx + 1,
    name: z.name,
    code: z.code,
    material: "Grava caliza 12/20",
    densityTonM3: 1.68,
    fillVolumeM3: 18500 + idx * 4200,
    cutVolumeM3: 120,
    netVolumeM3: 18380 + idx * 4200,
    tonnageEst: Math.round((18380 + idx * 4200) * 1.68)
  })) : [
    {
      id: 1,
      name: "Acopio Principal Grava 12/20",
      code: "ACO-01",
      material: "Grava caliza 12/20",
      densityTonM3: 1.68,
      fillVolumeM3: 24500,
      cutVolumeM3: 0,
      netVolumeM3: 24500,
      tonnageEst: 41160
    },
    {
      id: 2,
      name: "Acopio Arena Sil\xEDcea",
      code: "ACO-02",
      material: "Arena lavada 0/4",
      densityTonM3: 1.55,
      fillVolumeM3: 14200,
      cutVolumeM3: 0,
      netVolumeM3: 14200,
      tonnageEst: 22010
    },
    {
      id: 3,
      name: "Acopio Zahorra Artificial ZA-25",
      code: "ACO-03",
      material: "Zahorra ZA-25",
      densityTonM3: 1.72,
      fillVolumeM3: 19800,
      cutVolumeM3: 0,
      netVolumeM3: 19800,
      tonnageEst: 34056
    }
  ];
  const padSlots = [
    { x: -34, z: -18 },
    { x: 24, z: -24 },
    { x: -12, z: 26 },
    { x: 42, z: 22 },
    { x: -64, z: 16 },
    { x: 8, z: -54 },
    { x: -58, z: -48 },
    { x: 56, z: -42 }
  ];
  const limitedSource = effectiveSource.slice(0, 8);
  const footprints = limitedSource.map((st, idx) => {
    const slot = padSlots[idx % padSlots.length];
    const jitterX = (hash2D(idx, 1, seed) - 0.5) * 6;
    const jitterZ = (hash2D(idx, 2, seed) - 0.5) * 6;
    const worldX = slot.x + jitterX;
    const worldZ = slot.z + jitterZ;
    const fillVol = Math.max(1500, Number(st.fillVolumeM3) || 12e3);
    const cutVol = Number(st.cutVolumeM3) || 0;
    const netVol = Number(st.netVolumeM3 ?? fillVol - cutVol);
    const density = Number(st.densityTonM3) || 1.68;
    const tons = Number(st.tonnageEst ?? Math.round(Math.abs(netVol) * density * 10) / 10);
    const radiusM = Math.max(15, Math.min(28, 12 + Math.pow(fillVol / 1e3, 0.36) * 3.4));
    const heightM = Math.max(5.5, Math.min(16.5, 4.5 + Math.pow(fillVol / 1e3, 0.34) * 2.5));
    const baseElev = 711.2;
    const poly = [];
    const verts = 16;
    for (let v = 0; v < verts; v++) {
      const ang = v / verts * Math.PI * 2;
      const radialMod = 0.88 + 0.22 * hash2D(v + idx * 13, idx, seed);
      poly.push({
        x: worldX + Math.cos(ang) * radiusM * radialMod,
        z: worldZ + Math.sin(ang) * radiusM * radialMod
      });
    }
    return {
      id: st.id,
      name: st.name,
      code: st.code || `ACO-0${idx + 1}`,
      material: st.material || "Grava caliza",
      densityTonM3: density,
      fillVolumeM3: fillVol,
      cutVolumeM3: cutVol,
      netVolumeM3: netVol,
      tonnageEst: tons,
      worldX,
      worldZ,
      baseElevationM: baseElev,
      peakElevationM: Math.round((baseElev + heightM) * 10) / 10,
      radiusM,
      easting: worldToUtm(worldX, worldZ).easting,
      northing: worldToUtm(worldX, worldZ).northing,
      polygon: poly
    };
  });
  const computeElevation = (wx, wz) => {
    const cx = wx + 10;
    const cz = wz + 8;
    const warp = (fbm(wx * 0.012, wz * 0.012, seed) - 0.5) * 28;
    const radial = Math.hypot(cx * 0.92, cz * 1.05) + warp;
    let elev = 710.8;
    const benchLevels = [
      { rStart: 62, rEnd: 74, hFrom: 710.8, hTo: 718.8 },
      { rStart: 88, rEnd: 100, hFrom: 718.8, hTo: 727.6 },
      { rStart: 114, rEnd: 126, hFrom: 727.6, hTo: 736.8 },
      { rStart: 140, rEnd: 154, hFrom: 736.8, hTo: 745.8 },
      { rStart: 164, rEnd: 180, hFrom: 745.8, hTo: 752.4 }
    ];
    for (const b of benchLevels) {
      if (radial > b.rStart) {
        const step = smoothstep(b.rStart, b.rEnd, radial);
        elev += (b.hTo - b.hFrom) * step;
      }
    }
    const sumpDist = Math.hypot(wx - 78, wz + 62);
    if (sumpDist < 34) {
      elev -= (1 - smoothstep(8, 34, sumpDist)) * 5.2;
    }
    const micro = (fbm(wx * 0.055, wz * 0.055, seed + 51) - 0.5) * 1.4;
    elev += micro;
    const ramp = evaluateHaulRampInfo(wx, wz);
    if (ramp.dist < 19) {
      const roadBlend = 1 - smoothstep(8.5, 19, ramp.dist);
      elev = elev * (1 - roadBlend) + ramp.elev * roadBlend;
    }
    const padDistX = Math.max(0, Math.abs(wx + 6) - 68);
    const padDistZ = Math.max(0, Math.abs(wz + 6) - 56);
    const padDist = Math.hypot(padDistX, padDistZ);
    if (padDist < 16) {
      const padBlend = 1 - smoothstep(0, 16, padDist);
      elev = elev * (1 - padBlend) + 711.2 * padBlend;
    }
    for (let i = 0; i < footprints.length; i++) {
      const fp = footprints[i];
      const dx = wx - fp.worldX;
      const dz = wz - fp.worldZ;
      const d = Math.hypot(dx, dz);
      if (d < fp.radiusM) {
        const moundH = fp.peakElevationM - fp.baseElevationM;
        const norm = d / fp.radiusM;
        const cone = Math.max(0, 1 - Math.pow(norm, 1.45));
        const ridge = (fbm(wx * 0.14 + i * 7, wz * 0.14, seed + 99) - 0.5) * 0.85 * (1 - norm);
        elev = Math.max(elev, fp.baseElevationM + cone * moundH + ridge);
      }
    }
    return Math.max(ELEV_MIN_M, Math.min(ELEV_MAX_M, elev));
  };
  for (let row = 0; row < gridSize; row++) {
    const wz = -TERRAIN_HALF_M + row / (gridSize - 1) * TERRAIN_SPAN_M;
    for (let col = 0; col < gridSize; col++) {
      const wx = -TERRAIN_HALF_M + col / (gridSize - 1) * TERRAIN_SPAN_M;
      heights[row * gridSize + col] = computeElevation(wx, wz);
    }
  }
  const sampleElevationAt = (worldX, worldZ) => {
    const fx = (worldX + TERRAIN_HALF_M) / TERRAIN_SPAN_M * (gridSize - 1);
    const fz = (worldZ + TERRAIN_HALF_M) / TERRAIN_SPAN_M * (gridSize - 1);
    const c0 = Math.max(0, Math.min(gridSize - 2, Math.floor(fx)));
    const r0 = Math.max(0, Math.min(gridSize - 2, Math.floor(fz)));
    const tx = Math.max(0, Math.min(1, fx - c0));
    const tz = Math.max(0, Math.min(1, fz - r0));
    const h00 = heights[r0 * gridSize + c0];
    const h10 = heights[r0 * gridSize + (c0 + 1)];
    const h01 = heights[(r0 + 1) * gridSize + c0];
    const h11 = heights[(r0 + 1) * gridSize + (c0 + 1)];
    const h0 = h00 + (h10 - h00) * tx;
    const h1 = h01 + (h11 - h01) * tx;
    return h0 + (h1 - h0) * tz;
  };
  return {
    gridSize,
    heights,
    utmOriginE: e0,
    utmOriginN: n0,
    stockpiles: footprints,
    defaultProfileA: { x0: -170, z0: 0, x1: 170, z1: 0 },
    defaultProfileB: { x0: 0, z0: -170, x1: 0, z1: 170 },
    sampleElevationAt,
    worldToUtm
  };
}
function extractContours(terrain, intervalM = 2) {
  const { gridSize, heights } = terrain;
  const segments = [];
  const step = TERRAIN_SPAN_M / (gridSize - 1);
  for (let level = ELEV_MIN_M + intervalM; level < ELEV_MAX_M; level += intervalM) {
    const isMaster = level % 5 === 0;
    for (let r = 0; r < gridSize - 1; r++) {
      const z0 = -TERRAIN_HALF_M + r * step;
      const z1 = z0 + step;
      for (let c = 0; c < gridSize - 1; c++) {
        const x0 = -TERRAIN_HALF_M + c * step;
        const x1 = x0 + step;
        const v00 = heights[r * gridSize + c];
        const v10 = heights[r * gridSize + c + 1];
        const v11 = heights[(r + 1) * gridSize + c + 1];
        const v01 = heights[(r + 1) * gridSize + c];
        const idx = (v00 >= level ? 8 : 0) | (v10 >= level ? 4 : 0) | (v11 >= level ? 2 : 0) | (v01 >= level ? 1 : 0);
        if (idx === 0 || idx === 15) continue;
        const interp = (va, vb) => Math.abs(vb - va) < 1e-5 ? 0.5 : (level - va) / (vb - va);
        const top = () => ({ x: x0 + interp(v00, v10) * step, z: z0 });
        const right = () => ({ x: x1, z: z0 + interp(v10, v11) * step });
        const bottom = () => ({ x: x0 + interp(v01, v11) * step, z: z1 });
        const left = () => ({ x: x0, z: z0 + interp(v00, v01) * step });
        const pushSeg = (p, q) => {
          segments.push({
            x1: p.x,
            z1: p.z,
            x2: q.x,
            z2: q.z,
            elevationM: level,
            isMaster
          });
        };
        switch (idx) {
          case 1:
          case 14:
            pushSeg(left(), bottom());
            break;
          case 2:
          case 13:
            pushSeg(bottom(), right());
            break;
          case 3:
          case 12:
            pushSeg(left(), right());
            break;
          case 4:
          case 11:
            pushSeg(top(), right());
            break;
          case 5:
            pushSeg(left(), top());
            pushSeg(bottom(), right());
            break;
          case 6:
          case 9:
            pushSeg(top(), bottom());
            break;
          case 7:
          case 8:
            pushSeg(left(), top());
            break;
          case 10:
            pushSeg(top(), right());
            pushSeg(left(), bottom());
            break;
        }
      }
    }
  }
  return segments;
}

// src/utils/exampleAssetsSeed.ts
function hash2D2(x, z, seed) {
  const s = Math.sin(x * 127.1 + z * 311.7 + seed * 74.7) * 43758.5453123;
  return s - Math.floor(s);
}
function valueNoise2(x, z, seed) {
  const xi = Math.floor(x);
  const zi = Math.floor(z);
  const xf = x - xi;
  const zf = z - zi;
  const u = xf * xf * (3 - 2 * xf);
  const v = zf * zf * (3 - 2 * zf);
  const a = hash2D2(xi, zi, seed);
  const b = hash2D2(xi + 1, zi, seed);
  const c = hash2D2(xi, zi + 1, seed);
  const d = hash2D2(xi + 1, zi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm2(x, z, seed) {
  let val = 0;
  let amp = 0.5;
  let freq = 1;
  for (let i = 0; i < 4; i++) {
    val += amp * valueNoise2(x * freq, z * freq, seed + i * 19);
    freq *= 2.02;
    amp *= 0.5;
  }
  return val;
}
function smoothstep2(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0 || 1e-5)));
  return t * t * (3 - 2 * t);
}
function renderQuarryRgbPixels(terrain, size) {
  const rgba = new Uint8Array(size * size * 4);
  for (let py = 0; py < size; py++) {
    const wz = -TERRAIN_HALF_M + py / (size - 1) * TERRAIN_SPAN_M;
    for (let px = 0; px < size; px++) {
      const wx = -TERRAIN_HALF_M + px / (size - 1) * TERRAIN_SPAN_M;
      const elev = terrain.sampleElevationAt(wx, wz);
      const ex = terrain.sampleElevationAt(Math.min(TERRAIN_HALF_M, wx + 2.5), wz);
      const ez = terrain.sampleElevationAt(wx, Math.min(TERRAIN_HALF_M, wz + 2.5));
      const slopeX = (ex - elev) / 2.5;
      const slopeZ = (ez - elev) / 2.5;
      const slopeMag = Math.hypot(slopeX, slopeZ);
      const hillshade = Math.max(0.58, Math.min(1.18, 0.92 - slopeX * 0.25 - slopeZ * 0.2));
      const grain = hash2D2(px * 0.9, py * 0.9, 13) * 18 - 9;
      const patch = fbm2(wx * 0.04, wz * 0.04, 41);
      let r = 165;
      let g = 158;
      let b = 144;
      if (elev > 748.5) {
        const veg = smoothstep2(0.45, 0.72, patch);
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
          if (matLower.includes("arena")) {
            r = 204;
            g = 184;
            b = 142;
          } else if (matLower.includes("zahorra")) {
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
var CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();
function crc32(buf) {
  let c = 4294967295;
  for (let i = 0; i < buf.length; i++) {
    c = CRC32_TABLE[(c ^ buf[i]) & 255] ^ c >>> 8;
  }
  return (c ^ 4294967295) >>> 0;
}
function makePngChunk(type, data) {
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  chunk.write(type, 4, 4, "ascii");
  Buffer.from(data.buffer, data.byteOffset, data.byteLength).copy(chunk, 8);
  const crc = crc32(chunk.subarray(4, 8 + data.length));
  chunk.writeUInt32BE(crc, 8 + data.length);
  return chunk;
}
function encodeRgbaPng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (stride + 1);
    raw[rowStart] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, rowStart + 1);
  }
  const compressed = zlib.deflateSync(raw, { level: 6 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    makePngChunk("IHDR", ihdr),
    makePngChunk("IDAT", compressed),
    makePngChunk("IEND", Buffer.alloc(0))
  ]);
}
function encodeGeoTiffRgba(width, height, rgba, minEasting, maxNorthing, spanM) {
  const scaleX = spanM / width;
  const scaleY = spanM / height;
  const entryCount = 13;
  const headerSize = 8;
  const ifdSize = 2 + entryCount * 12 + 4;
  const bitsPerSampleOff = headerSize + ifdSize;
  const pixelScaleOff = bitsPerSampleOff + 8;
  const tiepointOff = pixelScaleOff + 24;
  const geoKeysOff = tiepointOff + 48;
  const imageDataOff = geoKeysOff + 16;
  const pixelBytes = width * height * 4;
  const buf = Buffer.alloc(imageDataOff + pixelBytes);
  buf.write("II", 0, 2, "ascii");
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(headerSize, 4);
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
  const geoKeys = [1, 1, 0, 1, 1025, 0, 1, 1];
  geoKeys.forEach((v, idx) => buf.writeUInt16LE(v, geoKeysOff + idx * 2));
  Buffer.from(rgba.buffer, rgba.byteOffset, rgba.byteLength).copy(buf, imageDataOff);
  let cursor = headerSize;
  buf.writeUInt16LE(entryCount, cursor);
  cursor += 2;
  const writeEntry = (tag, type, count, valueOrOffset) => {
    buf.writeUInt16LE(tag, cursor);
    buf.writeUInt16LE(type, cursor + 2);
    buf.writeUInt32LE(count, cursor + 4);
    buf.writeUInt32LE(valueOrOffset >>> 0, cursor + 8);
    cursor += 12;
  };
  writeEntry(256, 4, 1, width);
  writeEntry(257, 4, 1, height);
  writeEntry(258, 3, 4, bitsPerSampleOff);
  writeEntry(259, 3, 1, 1);
  writeEntry(262, 3, 1, 2);
  writeEntry(273, 4, 1, imageDataOff);
  writeEntry(277, 3, 1, 4);
  writeEntry(278, 4, 1, height);
  writeEntry(279, 4, 1, pixelBytes);
  writeEntry(284, 3, 1, 1);
  writeEntry(33550, 12, 3, pixelScaleOff);
  writeEntry(33922, 12, 6, tiepointOff);
  writeEntry(34735, 3, geoKeys.length, geoKeysOff);
  buf.writeUInt32LE(0, cursor);
  return buf;
}
function buildQuarryObjText(terrain, mtlFileName, gridRes = 88) {
  const lines = [
    "# INGEODRON Photogrammetric 3D Mesh (ETRS89 UTM 30N / EPSG:25830)",
    `mtllib ${mtlFileName}`,
    "o Cantera_Malla_3D",
    "usemtl quarry_surface"
  ];
  for (let row = 0; row < gridRes; row++) {
    const vTex = 1 - row / (gridRes - 1);
    const wz = -TERRAIN_HALF_M + row / (gridRes - 1) * TERRAIN_SPAN_M;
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
      lines.push(`f ${a}/${a} ${c}/${c} ${b}/${b}`);
      lines.push(`f ${b}/${b} ${c}/${c} ${d}/${d}`);
    }
  }
  return `${lines.join("\n")}
`;
}
function buildQuarryLasBuffer(terrain, rgba, imgSize, gridRes = 150) {
  const headerSize = 227;
  const recordLen = 26;
  const totalPoints = gridRes * gridRes;
  const buf = Buffer.alloc(headerSize + totalPoints * recordLen);
  const offX = terrain.utmOriginE;
  const offY = terrain.utmOriginN;
  const offZ = 700;
  const scale = 1e-3;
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
      buf.writeUInt16LE(180, cursor + 12);
      buf[cursor + 14] = 9;
      buf[cursor + 15] = 2;
      buf[cursor + 16] = 0;
      buf[cursor + 17] = 0;
      buf.writeUInt16LE(1, cursor + 18);
      buf.writeUInt16LE(r16, cursor + 20);
      buf.writeUInt16LE(g16, cursor + 22);
      buf.writeUInt16LE(b16, cursor + 24);
      cursor += recordLen;
    }
  }
  buf.write("LASF", 0, 4, "ascii");
  buf.writeUInt16LE(1, 4);
  buf.writeUInt16LE(0, 6);
  buf.write("INGEODRON_LAS12", 24, 15, "ascii");
  buf.write("INGEODRON Engine", 56, 16, "ascii");
  buf[24 + 0];
  buf[94] = 1;
  buf[95] = 2;
  buf.writeUInt16LE(headerSize, 96);
  buf.writeUInt32LE(headerSize, 100);
  buf.writeUInt32LE(0, 104);
  buf[108] = 2;
  buf.writeUInt16LE(recordLen, 109);
  buf.writeUInt32LE(totalPoints, 111);
  buf.writeUInt32LE(totalPoints, 115);
  buf.writeDoubleLE(scale, 131);
  buf.writeDoubleLE(scale, 139);
  buf.writeDoubleLE(scale, 147);
  buf.writeDoubleLE(offX, 155);
  buf.writeDoubleLE(offY, 163);
  buf.writeDoubleLE(offZ, 171);
  buf.writeDoubleLE(maxX, 179);
  buf.writeDoubleLE(minX, 187);
  buf.writeDoubleLE(maxY, 195);
  buf.writeDoubleLE(minY, 203);
  buf.writeDoubleLE(Number.isFinite(maxZ) ? maxZ : ELEV_MAX_M, 211);
  buf.writeDoubleLE(Number.isFinite(minZ) ? minZ : ELEV_MIN_M, 219);
  return buf;
}
function buildContourDxfText(terrain) {
  const segments = extractContours(terrain, 2);
  const byLevel = /* @__PURE__ */ new Map();
  for (const seg of segments) {
    const list = byLevel.get(seg.elevationM) || [];
    list.push(seg);
    byLevel.set(seg.elevationM, list);
  }
  const lines = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1015",
    "9",
    "$INSUNITS",
    "70",
    "6",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "TABLES",
    "0",
    "TABLE",
    "2",
    "LAYER",
    "0",
    "LAYER",
    "2",
    "CURVAS_MAESTRAS",
    "70",
    "0",
    "62",
    "2",
    "6",
    "CONTINUOUS",
    "0",
    "LAYER",
    "2",
    "CURVAS_SECUNDARIAS",
    "70",
    "0",
    "62",
    "30",
    "6",
    "CONTINUOUS",
    "0",
    "ENDTAB",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES"
  ];
  const keyPt = (x, z) => `${Math.round(x * 1e3)}_${Math.round(z * 1e3)}`;
  for (const [elevM, levelSegs] of byLevel.entries()) {
    const isMaster = elevM % 10 === 0 || elevM % 5 === 0;
    const layer = isMaster ? "CURVAS_MAESTRAS" : "CURVAS_SECUNDARIAS";
    const aci = isMaster ? 2 : 30;
    const adj = /* @__PURE__ */ new Map();
    const addAdj = (k, idx) => {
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
      const chain = [
        { x: first.x1, z: first.z1 },
        { x: first.x2, z: first.z2 }
      ];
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
      const closed = chain.length >= 4 && keyPt(chain[0].x, chain[0].z) === keyPt(chain[chain.length - 1].x, chain[chain.length - 1].z);
      const emitPts = closed ? chain.slice(0, -1) : chain;
      if (emitPts.length < 2) continue;
      lines.push(
        "0",
        "LWPOLYLINE",
        "8",
        layer,
        "62",
        String(aci),
        "90",
        String(emitPts.length),
        "70",
        closed ? "1" : "0",
        "38",
        elevM.toFixed(2)
      );
      for (const pt of emitPts) {
        const easting = terrain.utmOriginE + pt.x + TERRAIN_HALF_M;
        const northing = terrain.utmOriginN - pt.z + TERRAIN_HALF_M;
        lines.push("10", easting.toFixed(3), "20", northing.toFixed(3));
      }
    }
  }
  lines.push("0", "ENDSEC", "0", "EOF");
  return `${lines.join("\n")}
`;
}
function buildStockpileOverlayDxfText(terrain) {
  const lines = [
    "0",
    "SECTION",
    "2",
    "HEADER",
    "9",
    "$ACADVER",
    "1",
    "AC1015",
    "9",
    "$INSUNITS",
    "70",
    "6",
    "0",
    "ENDSEC",
    "0",
    "SECTION",
    "2",
    "ENTITIES"
  ];
  const aciColors = [3, 40, 4, 6];
  terrain.stockpiles.forEach((sp, idx) => {
    const layer = `ACOPIO_${sp.code}`;
    const aci = aciColors[idx % aciColors.length];
    const verts = sp.polygon.map((p) => ({
      easting: terrain.utmOriginE + p.x + TERRAIN_HALF_M,
      northing: terrain.utmOriginN - p.z + TERRAIN_HALF_M,
      z: terrain.sampleElevationAt(p.x, p.z) + 0.15
    }));
    lines.push(
      "0",
      "POLYLINE",
      "8",
      layer,
      "62",
      String(aci),
      "66",
      "1",
      "70",
      "9"
    );
    for (const v of verts) {
      lines.push(
        "0",
        "VERTEX",
        "8",
        layer,
        "70",
        "32",
        "10",
        v.easting.toFixed(3),
        "20",
        v.northing.toFixed(3),
        "30",
        v.z.toFixed(3)
      );
    }
    lines.push("0", "SEQEND");
    const peakE = terrain.utmOriginE + sp.worldX + TERRAIN_HALF_M;
    const peakN = terrain.utmOriginN - sp.worldZ + TERRAIN_HALF_M;
    const peakZ = sp.peakElevationM;
    for (let i = 0; i < verts.length; i++) {
      const a = verts[i];
      const b = verts[(i + 1) % verts.length];
      lines.push(
        "0",
        "3DFACE",
        "8",
        layer,
        "62",
        String(aci),
        "10",
        a.easting.toFixed(3),
        "20",
        a.northing.toFixed(3),
        "30",
        a.z.toFixed(3),
        "11",
        b.easting.toFixed(3),
        "21",
        b.northing.toFixed(3),
        "31",
        b.z.toFixed(3),
        "12",
        peakE.toFixed(3),
        "22",
        peakN.toFixed(3),
        "32",
        peakZ.toFixed(3),
        "13",
        peakE.toFixed(3),
        "23",
        peakN.toFixed(3),
        "33",
        peakZ.toFixed(3)
      );
    }
    lines.push(
      "0",
      "TEXT",
      "8",
      layer,
      "10",
      peakE.toFixed(3),
      "20",
      peakN.toFixed(3),
      "30",
      (peakZ + 1).toFixed(3),
      "40",
      "2.5",
      "1",
      `${sp.code} - ${sp.name}`
    );
  });
  lines.push("0", "ENDSEC", "0", "EOF");
  return `${lines.join("\n")}
`;
}
function escapePdfText(s) {
  return s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)").replace(/[^\x20-\x7E]/g, " ");
}
function buildSimpleValidPdf(title, subtitle, bodyLines) {
  const streamLines = [
    "BT",
    "/F1 16 Tf",
    "54 760 Td",
    `(${escapePdfText(title)}) Tj`,
    "/F1 11 Tf",
    "0 -24 Td",
    `(${escapePdfText(subtitle)}) Tj`,
    "0 -22 Td",
    "/F1 10 Tf"
  ];
  for (const line of bodyLines) {
    streamLines.push(`(${escapePdfText(line)}) Tj`);
    streamLines.push("0 -16 Td");
  }
  streamLines.push("ET");
  const streamContent = streamLines.join("\n");
  const objects = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n",
    `4 0 obj
<< /Length ${Buffer.byteLength(streamContent, "latin1")} >>
stream
${streamContent}
endstream
endobj
`,
    "5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n"
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, "latin1"));
    pdf += obj;
  }
  const xrefPos = Buffer.byteLength(pdf, "latin1");
  pdf += `xref
0 ${objects.length + 1}
`;
  pdf += "0000000000 65535 f \n";
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n 
`;
  }
  pdf += `trailer
<< /Size ${objects.length + 1} /Root 1 0 R >>
startxref
${xrefPos}
%%EOF
`;
  return Buffer.from(pdf, "latin1");
}
var SEED_QUARRIES = {
  1: {
    id: 1,
    clientId: 1,
    name: "Cantera El Pe\xF1\xF3n - Macizo Calizo",
    code: "CAN-CAL-01",
    location: "Utrera - Sevilla, Espa\xF1a",
    status: "active"
  },
  2: {
    id: 2,
    clientId: 1,
    name: "Explotaci\xF3n Las Cumbres",
    code: "CAN-CUMB-02",
    location: "Alcal\xE1 de Guada\xEDra - Sevilla",
    status: "active"
  },
  3: {
    id: 3,
    clientId: 2,
    name: "Gravera y \xC1ridos Jarama Norte",
    code: "CAN-GRAV-02",
    location: "Arganda del Rey - Madrid",
    status: "active"
  },
  4: {
    id: 4,
    clientId: 3,
    name: "Cantera Sierra del Levante",
    code: "CAN-LEV-03",
    location: "Novelda - Alicante",
    status: "active"
  }
};
var SEED_ZONES = {
  1: [
    { id: 1, quarryId: 1, name: "Pila Acopio \xC1rido Grueso 12/20mm", code: "ZON-AC-01", status: "active" }
  ],
  2: [
    { id: 6, quarryId: 2, name: "Acopio Subbase Caliza Las Cumbres", code: "CUMB-AC-01", status: "active" }
  ],
  3: [
    { id: 4, quarryId: 3, name: "Pila de Acopio Gravilla Lavada 4/8", code: "GRAV-PILA-01", status: "active" }
  ],
  4: [
    { id: 7, quarryId: 4, name: "Pila Acopio Dolom\xEDa Clasificada 0/20", code: "LEV-AC-01", status: "active" }
  ]
};
var SEED_STOCKPILES_EL_PENON = [
  {
    id: 11,
    surveyId: 6,
    name: "Pila Grava 12/20mm Sector Norte",
    code: "ACO-105-A",
    stockpileType: "stockpile",
    material: "Grava caliza 12/20",
    densityTonM3: 1.68,
    baseElevationM: 115,
    cutVolumeM3: 200,
    fillVolumeM3: 31200,
    netVolumeM3: 31e3,
    tonnageEst: 52080
  },
  {
    id: 12,
    surveyId: 6,
    name: "Pila Grava 12/20mm Sector Sur",
    code: "ACO-105-B",
    stockpileType: "stockpile",
    material: "Zahorra Caliza 0/20",
    densityTonM3: 1.68,
    baseElevationM: 115,
    cutVolumeM3: 120,
    fillVolumeM3: 17700,
    netVolumeM3: 17580,
    tonnageEst: 29534.4
  }
];
var SEED_STOCKPILES_PENDING = [
  {
    id: 33,
    surveyId: 18,
    name: "Acopio Sector Norte (Validaci\xF3n)",
    code: "ACO-106-A",
    stockpileType: "stockpile",
    material: "Grava caliza 12/20",
    densityTonM3: 1.68,
    baseElevationM: 115,
    cutVolumeM3: 280,
    fillVolumeM3: 50400,
    netVolumeM3: 50120,
    tonnageEst: 84672
  }
];
function ensureExampleAssetsSeeded(params) {
  const markerPath = path.join(params.storageDir, ".examples-seeded-v1.json");
  if (fs.existsSync(markerPath)) {
    return;
  }
  const existingDeliverables = params.readDeliverablesIndex();
  const existingOverlays = params.readFlightDxfIndex();
  if (existingDeliverables.length > 0) {
    fs.writeFileSync(
      markerPath,
      JSON.stringify({ seededAt: (/* @__PURE__ */ new Date()).toISOString(), skippedExisting: true }, null, 2),
      "utf-8"
    );
    return;
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const seededDeliverables = [];
  const seededOverlays = [...existingOverlays];
  let nextId = 1;
  const registerFile = (opts) => {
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
      crs: "ETRS89 UTM 30N (EPSG:25830)",
      uploadDate: opts.uploadDate,
      hasPhysicalFile: true,
      isServerStored: true,
      createdAt: nowIso
    });
  };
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
    "Malla_3D_El_Penon_Nov2026.mtl",
    88
  );
  const penonMtlText = [
    "# INGEODRON Photogrammetric Material Library",
    "newmtl quarry_surface",
    "Ka 0.25 0.25 0.25",
    "Kd 1.00 1.00 1.00",
    "Ks 0.05 0.05 0.05",
    "Ns 16.0",
    "d 1.0",
    "illum 2",
    "map_Kd Textura_Malla_El_Penon_Nov2026.png",
    ""
  ].join("\n");
  const penonLasBuf = buildQuarryLasBuffer(terrainPenon, penonRgba, orthoSize, 150);
  const penonContoursDxf = buildContourDxfText(terrainPenon);
  const penonOverlayDxf = buildStockpileOverlayDxfText(terrainPenon);
  const penonPendingFlight = {
    quarryId: 1,
    surveyId: 18,
    clientCode: "C101",
    clientName: "\xC1ridos y Canteras del Sur S.A.",
    flightCode: "VUE-106-NOV-PEND",
    flightNotes: "Misi\xF3n Reciente - Pendiente de validaci\xF3n t\xE9cnica",
    uploadDate: "2026-11-20"
  };
  registerFile({
    ...penonPendingFlight,
    title: "Malla 3D Texturizada Cantera El Pe\xF1\xF3n (OBJ)",
    category: "mesh_obj",
    fileName: "Malla_3D_El_Penon_Nov2026.obj",
    content: penonObjText
  });
  registerFile({
    ...penonPendingFlight,
    title: "Materiales Malla 3D El Pe\xF1\xF3n (MTL)",
    category: "mesh_obj",
    fileName: "Malla_3D_El_Penon_Nov2026.mtl",
    content: penonMtlText
  });
  registerFile({
    ...penonPendingFlight,
    title: "Textura Fotogram\xE9trica Malla 3D (PNG)",
    category: "mesh_obj",
    fileName: "Textura_Malla_El_Penon_Nov2026.png",
    content: penonTexPng
  });
  registerFile({
    ...penonPendingFlight,
    title: "Nube de Puntos RGB Clasificada (LAS)",
    category: "pointcloud_las",
    fileName: "Nube_Puntos_RGB_El_Penon_Nov2026.las",
    content: penonLasBuf
  });
  registerFile({
    ...penonPendingFlight,
    title: "Ortomosaico RGB Georreferenciado (GeoTIFF)",
    category: "orthophoto",
    fileName: "Ortofoto_RGB_El_Penon_Nov2026.tif",
    content: penonGeoTiff
  });
  registerFile({
    ...penonPendingFlight,
    title: "Curvas de Nivel Topogr\xE1ficas 2m (DXF)",
    category: "contour_dxf",
    fileName: "Curvas_Nivel_2m_El_Penon_Nov2026.dxf",
    content: penonContoursDxf
  });
  registerFile({
    ...penonPendingFlight,
    title: "Informe T\xE9cnico de Cubicaci\xF3n VUE-106 (PDF)",
    category: "pdf_report",
    fileName: "Informe_Cubicacion_VUE106_Nov2026.pdf",
    content: buildSimpleValidPdf(
      "INGEODRON - INFORME TECNICO DE CUBICACION",
      "Cliente: Aridos y Canteras del Sur S.A. | Cantera El Penon",
      [
        "Vuelo de referencia: VUE-106-NOV-PEND (20/11/2026)",
        "Sistema de Coordenadas: ETRS89 UTM Huso 30N (EPSG:25830)",
        "Sensor: DJI Matrice 350 RTK / Zenmuse P1",
        "Volumen Acopio Sector Norte (ACO-106-A): 50.400,0 m3",
        "Desmonte registrado: 280,0 m3 | Volumen Neto: 50.120,0 m3",
        "Tonelaje estimado (1,68 t/m3): 84.672,0 t",
        "Entregables adjuntos: Malla OBJ+MTL, Nube LAS RGB, GeoTIFF y Curvado DXF."
      ]
    )
  });
  const penonActiveFlight = {
    quarryId: 1,
    surveyId: 6,
    clientCode: "C101",
    clientName: "\xC1ridos y Canteras del Sur S.A.",
    flightCode: "VUE-105-NOV",
    flightNotes: "Misi\xF3n Ordinaria Noviembre - Vuelo actual de referencia",
    uploadDate: "2026-11-15"
  };
  registerFile({
    ...penonActiveFlight,
    title: "Ortomosaico RGB Alta Resoluci\xF3n (GeoTIFF)",
    category: "orthophoto",
    fileName: "Ortofoto_RGB_VUE105_Nov2026.tif",
    content: penonGeoTiff
  });
  registerFile({
    ...penonActiveFlight,
    title: "Curvas de Nivel 2m VUE-105 (DXF)",
    category: "contour_dxf",
    fileName: "Curvas_Nivel_2m_VUE105_Nov2026.dxf",
    content: penonContoursDxf
  });
  registerFile({
    ...penonActiveFlight,
    title: "Nube de Puntos RGB VUE-105 (LAS)",
    category: "pointcloud_las",
    fileName: "Nube_Puntos_RGB_VUE105_Nov2026.las",
    content: penonLasBuf
  });
  registerFile({
    ...penonActiveFlight,
    title: "Informe Oficial de Cubicaci\xF3n VUE-105 (PDF)",
    category: "pdf_report",
    fileName: "Informe_Cubicacion_VUE105_Nov2026.pdf",
    content: buildSimpleValidPdf(
      "INGEODRON - INFORME OFICIAL DE CUBICACION",
      "Cliente: Aridos y Canteras del Sur S.A. | Cantera El Penon",
      [
        "Vuelo: VUE-105-NOV (15/11/2026) | Mision Ordinaria Noviembre",
        "Sistema Geodesico: ETRS89 UTM Huso 30N (EPSG:25830)",
        "ACO-105-A (Pila Grava 12/20mm Norte): 31.000,0 m3 netos (52.080,0 t)",
        "ACO-105-B (Pila Grava 12/20mm Sur): 17.580,0 m3 netos (29.534,4 t)",
        "Total Volumen Neto Vuelo VUE-105-NOV: 48.580,0 m3 (81.614,4 t)"
      ]
    )
  });
  const addDxfOverlayForFlight = (surveyId, quarryId, flightCode, flightNotes, dxfFileName, stockpilesToMatch) => {
    if (seededOverlays.some((o) => o.surveyId === surveyId)) return;
    const { clientFolder, clientDir } = params.ensureClientDirectoryOnDisk(
      "C101",
      "\xC1ridos y Canteras del Sur S.A."
    );
    const { flightSubFolder, flightDir } = params.ensureFlightSubDirectory(
      clientDir,
      flightCode,
      flightNotes
    );
    const dxfDir = path.join(flightDir, "dxf_acopios");
    fs.mkdirSync(dxfDir, { recursive: true });
    const dxfPath = path.join(dxfDir, dxfFileName);
    fs.writeFileSync(dxfPath, penonOverlayDxf, "utf-8");
    const dxfStat = fs.statSync(dxfPath);
    const parsed = parseDxfOverlayText(penonOverlayDxf);
    const matchedPolygons = autoMatchDxfPolygonsToStockpiles(parsed.polygons, stockpilesToMatch);
    seededOverlays.push({
      surveyId,
      quarryId,
      clientId: 1,
      clientCode: "c101",
      clientName: "\xC1ridos y Canteras del Sur S.A.",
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
      updatedAt: nowIso
    });
  };
  addDxfOverlayForFlight(
    6,
    1,
    "VUE-105-NOV",
    "Misi\xF3n Ordinaria Noviembre - Vuelo actual de referencia",
    "Perimetros_Acopios_VUE105_Nov2026.dxf",
    SEED_STOCKPILES_EL_PENON
  );
  addDxfOverlayForFlight(
    18,
    1,
    "VUE-106-NOV-PEND",
    "Misi\xF3n Reciente - Pendiente de validaci\xF3n t\xE9cnica",
    "Perimetros_Acopios_VUE106_Nov2026.dxf",
    SEED_STOCKPILES_PENDING
  );
  const terrainCumbres = buildQuarryTerrainData(SEED_QUARRIES[2], SEED_ZONES[2], []);
  const cumbresRgba = renderQuarryRgbPixels(terrainCumbres, 256);
  registerFile({
    quarryId: 2,
    surveyId: 22,
    clientCode: "C101",
    clientName: "\xC1ridos y Canteras del Sur S.A.",
    flightCode: "CUMB-101-NOV",
    flightNotes: "Acopio subbase caliza 0/40mm",
    title: "Ortomosaico Las Cumbres (GeoTIFF)",
    category: "orthophoto",
    fileName: "Ortofoto_Las_Cumbres_Nov2026.tif",
    uploadDate: "2026-11-15",
    content: encodeGeoTiffRgba(
      256,
      256,
      cumbresRgba,
      terrainCumbres.utmOriginE,
      terrainCumbres.utmOriginN + TERRAIN_SPAN_M,
      TERRAIN_SPAN_M
    )
  });
  registerFile({
    quarryId: 2,
    surveyId: 22,
    clientCode: "C101",
    clientName: "\xC1ridos y Canteras del Sur S.A.",
    flightCode: "CUMB-101-NOV",
    flightNotes: "Acopio subbase caliza 0/40mm",
    title: "Informe T\xE9cnico Las Cumbres (PDF)",
    category: "pdf_report",
    fileName: "Informe_Las_Cumbres_Nov2026.pdf",
    uploadDate: "2026-11-15",
    content: buildSimpleValidPdf(
      "INGEODRON - INFORME TECNICO LAS CUMBRES",
      "Cliente: Aridos y Canteras del Sur S.A. | Explotacion Las Cumbres",
      [
        "Vuelo: CUMB-101-NOV (15/11/2026)",
        "Material: Subbase Caliza 0/40mm (Densidad 1,75 t/m3)",
        "Volumen Neto: 19.690,0 m3 | Tonelaje estimado: 34.457,5 t"
      ]
    )
  });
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
    clientCode: "C110",
    clientName: "Hormigones y Gravas Madrid S.L.",
    flightCode: "JAR-202-NOV",
    flightNotes: "Vuelo Noviembre - Acopio consolidado para planta de hormig\xF3n",
    title: "Ortomosaico Gravera Jarama Norte (GeoTIFF)",
    category: "orthophoto",
    fileName: "Ortofoto_Jarama_Norte_Nov2026.tif",
    uploadDate: "2026-11-14",
    content: jaramaTiff
  });
  registerFile({
    quarryId: 3,
    surveyId: 20,
    clientCode: "C110",
    clientName: "Hormigones y Gravas Madrid S.L.",
    flightCode: "JAR-202-NOV",
    flightNotes: "Vuelo Noviembre - Acopio consolidado para planta de hormig\xF3n",
    title: "Curvas de Nivel Jarama Norte (DXF)",
    category: "contour_dxf",
    fileName: "Curvas_Nivel_Jarama_Norte_Nov2026.dxf",
    uploadDate: "2026-11-14",
    content: jaramaDxf
  });
  registerFile({
    quarryId: 3,
    surveyId: 20,
    clientCode: "C110",
    clientName: "Hormigones y Gravas Madrid S.L.",
    flightCode: "JAR-202-NOV",
    flightNotes: "Vuelo Noviembre - Acopio consolidado para planta de hormig\xF3n",
    title: "Informe Volum\xE9trico Jarama Norte (PDF)",
    category: "pdf_report",
    fileName: "Informe_Jarama_Norte_Nov2026.pdf",
    uploadDate: "2026-11-14",
    content: buildSimpleValidPdf(
      "INGEODRON - INFORME VOLUMETRICO JARAMA NORTE",
      "Cliente: Hormigones y Gravas Madrid S.L.",
      [
        "Vuelo: JAR-202-NOV (14/11/2026)",
        "Volumen Acopio Gravilla 4/8mm: 26.025,0 m3 netos (40.338,8 t)"
      ]
    )
  });
  registerFile({
    quarryId: 3,
    surveyId: 21,
    clientCode: "C110",
    clientName: "Hormigones y Gravas Madrid S.L.",
    flightCode: "JAR-EXT-02",
    flightNotes: "Control de excavaci\xF3n en vaso Fase II",
    title: "Informe Excavaci\xF3n Vaso Fase II (PDF)",
    category: "pdf_report",
    fileName: "Informe_Excavacion_Fase2_Nov2026.pdf",
    uploadDate: "2026-11-14",
    content: buildSimpleValidPdf(
      "INGEODRON - CONTROL DE EXCAVACION FASE II",
      "Cliente: Hormigones y Gravas Madrid S.L.",
      [
        "Vuelo: JAR-EXT-02 (14/11/2026)",
        "Desmonte acumulado: 19.400,0 m3 | Balance neto: -19.220,0 m3"
      ]
    )
  });
  const terrainLevante = buildQuarryTerrainData(SEED_QUARRIES[4], SEED_ZONES[4], []);
  const levanteRgba = renderQuarryRgbPixels(terrainLevante, 256);
  registerFile({
    quarryId: 4,
    surveyId: 23,
    clientCode: "C120",
    clientName: "Miner\xEDa y \xC1ridos del Levante S.A.",
    flightCode: "LEV-301-NOV",
    flightNotes: "Control volum\xE9trico Noviembre - Dolom\xEDa clasificada Sierra del Levante",
    title: "Ortomosaico Sierra del Levante (GeoTIFF)",
    category: "orthophoto",
    fileName: "Ortofoto_Sierra_Levante_Nov2026.tif",
    uploadDate: "2026-11-16",
    content: encodeGeoTiffRgba(
      256,
      256,
      levanteRgba,
      terrainLevante.utmOriginE,
      terrainLevante.utmOriginN + TERRAIN_SPAN_M,
      TERRAIN_SPAN_M
    )
  });
  registerFile({
    quarryId: 4,
    surveyId: 23,
    clientCode: "C120",
    clientName: "Miner\xEDa y \xC1ridos del Levante S.A.",
    flightCode: "LEV-301-NOV",
    flightNotes: "Control volum\xE9trico Noviembre - Dolom\xEDa clasificada Sierra del Levante",
    title: "Informe Volum\xE9trico Sierra del Levante (PDF)",
    category: "pdf_report",
    fileName: "Informe_Sierra_Levante_Nov2026.pdf",
    uploadDate: "2026-11-16",
    content: buildSimpleValidPdf(
      "INGEODRON - INFORME VOLUMETRICO SIERRA DEL LEVANTE",
      "Cliente: Mineria y Aridos del Levante S.A.",
      [
        "Vuelo: LEV-301-NOV (16/11/2026)",
        "Material: Dolomia clasificada 0/20 (1,74 t/m3)",
        "Volumen Neto: 33.260,0 m3 | Tonelaje estimado: 57.872,4 t"
      ]
    )
  });
  params.writeDeliverablesIndex(seededDeliverables);
  params.writeFlightDxfIndex(seededOverlays);
  fs.writeFileSync(
    markerPath,
    JSON.stringify(
      {
        seededAt: nowIso,
        deliverablesCount: seededDeliverables.length,
        dxfOverlaysCount: seededOverlays.length
      },
      null,
      2
    ),
    "utf-8"
  );
}

// src/utils/initialPortalData.ts
var INITIAL_CLIENTS = [
  {
    id: 1,
    code: "C101",
    name: "\xC1ridos y Canteras del Sur S.A.",
    cif: "B-91823746",
    contactName: "Carlos M. Morales (Jefe de Explotaci\xF3n)",
    contactEmail: "cmorales@aridosdelsur.es",
    phone: "+34 954 123 456",
    notes: "Contrato de control fotogram\xE9trico mensual y cubicaci\xF3n con dron.",
    viewer3dEnabled: true,
    webViewerEnabled: true,
    createdAt: "2026-01-15T08:00:00.000Z"
  },
  {
    id: 2,
    code: "C110",
    name: "Hormigones y Gravas Madrid S.L.",
    cif: "B-28941029",
    contactName: "Elena Ramos (Directora T\xE9cnica)",
    contactEmail: "eramos@gravasmadrid.es",
    phone: "+34 918 765 432",
    notes: "Control volum\xE9trico bimensual de pilas de machaqueo.",
    viewer3dEnabled: false,
    webViewerEnabled: false,
    createdAt: "2026-03-10T09:30:00.000Z"
  },
  {
    id: 3,
    code: "C120",
    name: "Miner\xEDa y \xC1ridos del Levante S.A.",
    cif: "A-03194821",
    contactName: "Francisco Vidal",
    contactEmail: "f.vidal@mineriaridos.es",
    phone: "+34 965 998 877",
    notes: "Explotaci\xF3n a cielo abierto con frentes escalonados.",
    viewer3dEnabled: false,
    webViewerEnabled: false,
    createdAt: "2026-04-22T10:15:00.000Z"
  }
];
var INITIAL_QUARRIES = [
  {
    id: 1,
    clientId: 1,
    name: "Cantera El Pe\xF1\xF3n - Macizo Calizo",
    code: "CAN-CAL-01",
    location: "Utrera - Sevilla, Espa\xF1a",
    crs: "ETRS89 UTM Huso 30N (EPSG:25830)",
    status: "active",
    createdAt: "2026-01-15T08:30:00.000Z"
  },
  {
    id: 2,
    clientId: 1,
    name: "Explotaci\xF3n Las Cumbres",
    code: "CAN-CUMB-02",
    location: "Alcal\xE1 de Guada\xEDra - Sevilla",
    crs: "ETRS89 UTM Huso 30N (EPSG:25830)",
    status: "active",
    createdAt: "2026-02-01T09:00:00.000Z"
  },
  {
    id: 3,
    clientId: 2,
    name: "Gravera y \xC1ridos Jarama Norte",
    code: "CAN-GRAV-02",
    location: "Arganda del Rey - Madrid",
    crs: "ETRS89 UTM Huso 30N (EPSG:25830)",
    status: "active",
    createdAt: "2026-03-12T11:00:00.000Z"
  },
  {
    id: 4,
    clientId: 3,
    name: "Cantera Sierra del Levante",
    code: "CAN-LEV-03",
    location: "Novelda - Alicante",
    crs: "ETRS89 UTM Huso 30N (EPSG:25830)",
    status: "active",
    createdAt: "2026-04-22T10:45:00.000Z"
  }
];
var INITIAL_ZONES = [
  {
    id: 1,
    quarryId: 1,
    name: "Pila Acopio \xC1rido Grueso 12/20mm",
    code: "ZON-AC-01",
    status: "active",
    createdAt: "2026-01-15T09:00:00.000Z"
  },
  {
    id: 2,
    quarryId: 1,
    name: "Frente de Extracci\xF3n Banco Norte 3",
    code: "ZON-EXT-02",
    status: "active",
    createdAt: "2026-01-15T09:30:00.000Z"
  },
  {
    id: 3,
    quarryId: 1,
    name: "Acopio Zahorra Artificial y Finos 0-6",
    code: "ZON-AC-03",
    status: "active",
    createdAt: "2026-01-15T10:00:00.000Z"
  },
  {
    id: 4,
    quarryId: 3,
    name: "Pila de Acopio Gravilla Lavada 4/8",
    code: "GRAV-PILA-01",
    status: "active",
    createdAt: "2026-03-12T11:30:00.000Z"
  },
  {
    id: 5,
    quarryId: 3,
    name: "Vaso de Extracci\xF3n Gravera Fase II",
    code: "GRAV-EXT-02",
    status: "active",
    createdAt: "2026-03-12T12:00:00.000Z"
  },
  {
    id: 6,
    quarryId: 2,
    name: "Acopio Subbase Caliza Las Cumbres",
    code: "CUMB-AC-01",
    status: "active",
    createdAt: "2026-02-01T09:30:00.000Z"
  },
  {
    id: 7,
    quarryId: 4,
    name: "Pila Acopio Dolom\xEDa Clasificada 0/20",
    code: "LEV-AC-01",
    status: "active",
    createdAt: "2026-04-22T11:00:00.000Z"
  }
];
var INITIAL_SURVEYS = [
  // Zone 1 flights
  {
    id: 1,
    zoneId: 1,
    status: "archived",
    surveyDate: "2026-06-15",
    flightCode: "VUE-100-JUN",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 120,
    fillVolumeM3: 31200,
    netVolumeM3: 31080,
    tonnageEst: 52214.4,
    pointCount: 31e4,
    notes: "Levantamiento fotogram\xE9trico mensual ordinario Junio"
  },
  {
    id: 2,
    zoneId: 1,
    status: "archived",
    surveyDate: "2026-07-16",
    flightCode: "VUE-101-JUL",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 160,
    fillVolumeM3: 35800,
    netVolumeM3: 35640,
    tonnageEst: 59875.2,
    pointCount: 335e3,
    notes: "Control estival tras campa\xF1a de trituraci\xF3n Julio"
  },
  {
    id: 3,
    zoneId: 1,
    status: "archived",
    surveyDate: "2026-08-18",
    flightCode: "VUE-102-AGO",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 95,
    fillVolumeM3: 39400,
    netVolumeM3: 39305,
    tonnageEst: 66032.4,
    pointCount: 35e4,
    notes: "Incremento acopio por mantenimiento planta Agosto"
  },
  {
    id: 4,
    zoneId: 1,
    status: "archived",
    surveyDate: "2026-09-17",
    flightCode: "VUE-103-SEP",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 210,
    fillVolumeM3: 42100,
    netVolumeM3: 41890,
    tonnageEst: 70375.2,
    pointCount: 36e4,
    notes: "Campa\xF1a Septiembre - Pico de acopio"
  },
  {
    id: 5,
    zoneId: 1,
    status: "archived",
    surveyDate: "2026-10-15",
    flightCode: "VUE-104-OCT",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 450,
    fillVolumeM3: 45600,
    netVolumeM3: 45150,
    tonnageEst: 75852,
    pointCount: 375e3,
    notes: "Control Octubre - Despacho continuo de \xE1rido"
  },
  {
    id: 6,
    zoneId: 1,
    status: "active",
    surveyDate: "2026-11-15",
    flightCode: "VUE-105-NOV",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 320,
    fillVolumeM3: 48900,
    netVolumeM3: 48580,
    tonnageEst: 81614.4,
    pointCount: 388e3,
    notes: "Misi\xF3n Ordinaria Noviembre - Vuelo actual de referencia"
  },
  // Zone 2 flights
  {
    id: 7,
    zoneId: 2,
    status: "archived",
    surveyDate: "2026-06-15",
    flightCode: "EXT-01-JUN",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 15400,
    fillVolumeM3: 200,
    netVolumeM3: -15200,
    tonnageEst: 40280,
    pointCount: 29e4,
    notes: "Inicio banqueo banco 3 frente norte"
  },
  {
    id: 8,
    zoneId: 2,
    status: "archived",
    surveyDate: "2026-07-16",
    flightCode: "EXT-02-JUL",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 18900,
    fillVolumeM3: 150,
    netVolumeM3: -18750,
    tonnageEst: 49687.5,
    pointCount: 31e4,
    notes: "Extracci\xF3n regular mes de Julio"
  },
  {
    id: 9,
    zoneId: 2,
    status: "archived",
    surveyDate: "2026-08-18",
    flightCode: "EXT-03-AGO",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 22400,
    fillVolumeM3: 110,
    netVolumeM3: -22290,
    tonnageEst: 59068.5,
    pointCount: 325e3,
    notes: "Avance frente con voladura controlada"
  },
  {
    id: 10,
    zoneId: 2,
    status: "archived",
    surveyDate: "2026-09-17",
    flightCode: "EXT-04-SEP",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 26100,
    fillVolumeM3: 180,
    netVolumeM3: -25920,
    tonnageEst: 68688,
    pointCount: 34e4,
    notes: "Profundizaci\xF3n de banco escalonado"
  },
  {
    id: 11,
    zoneId: 2,
    status: "active",
    surveyDate: "2026-10-15",
    flightCode: "EXT-05-OCT",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 29800,
    fillVolumeM3: 220,
    netVolumeM3: -29580,
    tonnageEst: 78387,
    pointCount: 355e3,
    notes: "Control Octubre - Desmonte consolidado"
  },
  // Zone 3 flights
  {
    id: 12,
    zoneId: 3,
    status: "archived",
    surveyDate: "2026-06-15",
    flightCode: "ZAH-01-JUN",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 80,
    fillVolumeM3: 16500,
    netVolumeM3: 16420,
    tonnageEst: 28242.4,
    pointCount: 22e4,
    notes: "Acopio inicial zahorra clasificada"
  },
  {
    id: 13,
    zoneId: 3,
    status: "archived",
    surveyDate: "2026-07-16",
    flightCode: "ZAH-02-JUL",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 110,
    fillVolumeM3: 18900,
    netVolumeM3: 18790,
    tonnageEst: 32318.8,
    pointCount: 235e3,
    notes: "Incremento acopio zahorra"
  },
  {
    id: 14,
    zoneId: 3,
    status: "archived",
    surveyDate: "2026-08-18",
    flightCode: "ZAH-03-AGO",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 90,
    fillVolumeM3: 21300,
    netVolumeM3: 21210,
    tonnageEst: 36481.2,
    pointCount: 245e3,
    notes: "Medici\xF3n bimensual zahorra"
  },
  {
    id: 15,
    zoneId: 3,
    status: "archived",
    surveyDate: "2026-09-17",
    flightCode: "ZAH-04-SEP",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 130,
    fillVolumeM3: 23400,
    netVolumeM3: 23270,
    tonnageEst: 40024.4,
    pointCount: 255e3,
    notes: "Control estacional de acopio"
  },
  {
    id: 16,
    zoneId: 3,
    status: "archived",
    surveyDate: "2026-10-15",
    flightCode: "ZAH-05-OCT",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 170,
    fillVolumeM3: 25800,
    netVolumeM3: 25630,
    tonnageEst: 44083.6,
    pointCount: 27e4,
    notes: "Campa\xF1a Octubre acopio zahorra"
  },
  {
    id: 17,
    zoneId: 3,
    status: "active",
    surveyDate: "2026-11-15",
    flightCode: "ZAH-06-NOV",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 150,
    fillVolumeM3: 27900,
    netVolumeM3: 27750,
    tonnageEst: 47730,
    pointCount: 285e3,
    notes: "Vuelo Noviembre zahorra consolidada"
  },
  // Pending flight (processing / awaiting validation)
  {
    id: 18,
    zoneId: 1,
    status: "pending",
    surveyDate: "2026-11-20",
    flightCode: "VUE-106-NOV-PEND",
    droneModel: "DJI Matrice 350 RTK / Zenmuse P1",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 280,
    fillVolumeM3: 50400,
    netVolumeM3: 50120,
    tonnageEst: 84672,
    pointCount: 395e3,
    notes: "Misi\xF3n Reciente - Pendiente de validaci\xF3n t\xE9cnica"
  },
  // Zone 4 flights (Quarry 3 - Hormigones y Gravas Madrid S.L.)
  {
    id: 19,
    zoneId: 4,
    status: "archived",
    surveyDate: "2026-10-12",
    flightCode: "JAR-201-OCT",
    droneModel: "DJI Matrice 4E RTK",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 90,
    fillVolumeM3: 22400,
    netVolumeM3: 22310,
    tonnageEst: 34580.5,
    pointCount: 275e3,
    notes: "Control mensual Octubre - Gravilla lavada 4/8mm"
  },
  {
    id: 20,
    zoneId: 4,
    status: "active",
    surveyDate: "2026-11-14",
    flightCode: "JAR-202-NOV",
    droneModel: "DJI Matrice 4E RTK",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 75,
    fillVolumeM3: 26100,
    netVolumeM3: 26025,
    tonnageEst: 40338.8,
    pointCount: 298e3,
    notes: "Vuelo Noviembre - Acopio consolidado para planta de hormig\xF3n"
  },
  // Zone 5 flights (Quarry 3 - Vaso de Extracción Gravera)
  {
    id: 21,
    zoneId: 5,
    status: "active",
    surveyDate: "2026-11-14",
    flightCode: "JAR-EXT-02",
    droneModel: "DJI Matrice 4E RTK",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 19400,
    fillVolumeM3: 180,
    netVolumeM3: -19220,
    tonnageEst: 34596,
    pointCount: 312e3,
    notes: "Control de excavaci\xF3n en vaso Fase II"
  },
  // Zone 6 flights (Quarry 2 - Explotación Las Cumbres)
  {
    id: 22,
    zoneId: 6,
    status: "active",
    surveyDate: "2026-11-15",
    flightCode: "CUMB-101-NOV",
    droneModel: "DJI Matrice 4E RTK",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 110,
    fillVolumeM3: 19800,
    netVolumeM3: 19690,
    tonnageEst: 34457.5,
    pointCount: 245e3,
    notes: "Acopio subbase caliza 0/40mm"
  },
  // Zone 7 flights (Quarry 4 - Minería y Áridos del Levante S.A.)
  {
    id: 23,
    zoneId: 7,
    status: "active",
    surveyDate: "2026-11-16",
    flightCode: "LEV-301-NOV",
    droneModel: "DJI Matrice 4E RTK",
    operator: "Top\xF3grafo Colegiado INGEODRON",
    cutVolumeM3: 140,
    fillVolumeM3: 33400,
    netVolumeM3: 33260,
    tonnageEst: 57872.4,
    pointCount: 29e4,
    notes: "Control volum\xE9trico Noviembre - Dolom\xEDa clasificada Sierra del Levante"
  }
];
function estimateStockpileAreaM2(fillVolumeM3, cutVolumeM3) {
  const primaryVol = Math.max(Math.abs(fillVolumeM3 || 0), Math.abs(cutVolumeM3 || 0));
  if (primaryVol <= 0) return 0;
  return Math.max(25, Math.round(primaryVol / 6.2));
}
var INITIAL_ZONE_SEED_STOCKPILE_DEFAULTS = {
  1: { stockpileType: "stockpile", material: "Grava caliza 12/20", densityTonM3: 1.68, baseElevationM: 115 },
  2: { stockpileType: "bench_extraction", material: "Caliza viva en banco", densityTonM3: 2.65, baseElevationM: 95 },
  3: { stockpileType: "stockpile", material: "Zahorra ZA 0/32", densityTonM3: 1.72, baseElevationM: 112 },
  4: { stockpileType: "stockpile", material: "Gravilla sil\xEDcea 4/8", densityTonM3: 1.55, baseElevationM: 580 },
  5: { stockpileType: "bench_extraction", material: "Grava natural de r\xEDo", densityTonM3: 1.8, baseElevationM: 565 },
  6: { stockpileType: "stockpile", material: "Subbase 0/40", densityTonM3: 1.75, baseElevationM: 140 },
  7: { stockpileType: "stockpile", material: "Dolom\xEDa triturada 0/20", densityTonM3: 1.74, baseElevationM: 245 }
};
function buildInitialStockpiles() {
  const list = [];
  let nextId = 1;
  for (const s of INITIAL_SURVEYS) {
    const z = INITIAL_ZONES.find((item) => item.id === s.zoneId);
    const seedDefaults = INITIAL_ZONE_SEED_STOCKPILE_DEFAULTS[s.zoneId];
    const dens = seedDefaults?.densityTonM3 || 1.68;
    const mat = seedDefaults?.material || "\xC1rido clasificado";
    const baseZ = seedDefaults?.baseElevationM ?? 115;
    const type = seedDefaults?.stockpileType || "stockpile";
    if (s.id === 6) {
      list.push(
        {
          id: nextId++,
          surveyId: s.id,
          name: "Pila Grava 12/20mm Sector Norte",
          code: "ACO-105-A",
          stockpileType: type,
          material: mat,
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 31200,
          cutVolumeM3: 200,
          netVolumeM3: 31e3,
          tonnageEst: 52080,
          notes: "Acopio principal listo para despacho"
        },
        {
          id: nextId++,
          surveyId: s.id,
          name: "Pila Grava 12/20mm Sector Sur",
          code: "ACO-105-B",
          stockpileType: type,
          material: "Zahorra Caliza 0/20",
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 17700,
          cutVolumeM3: 120,
          netVolumeM3: 17580,
          tonnageEst: 29534.4,
          notes: "Reserva secundaria de planta"
        }
      );
    } else if (s.id === 5) {
      list.push(
        {
          id: nextId++,
          surveyId: s.id,
          name: "Pila Grava 12/20mm Sector Norte",
          code: "ACO-104-A",
          stockpileType: type,
          material: mat,
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 3e4,
          cutVolumeM3: 250,
          netVolumeM3: 29750,
          tonnageEst: 49980
        },
        {
          id: nextId++,
          surveyId: s.id,
          name: "Pila Grava 12/20mm Sector Sur",
          code: "ACO-104-B",
          stockpileType: type,
          material: "Zahorra Caliza 0/20",
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 15600,
          cutVolumeM3: 200,
          netVolumeM3: 15400,
          tonnageEst: 25872
        }
      );
    } else if (s.id === 20) {
      list.push(
        {
          id: nextId++,
          surveyId: s.id,
          name: "Pila Gravilla Lavada 4/8mm - Este",
          code: "JAR-AC-202A",
          stockpileType: type,
          material: mat,
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 16100,
          cutVolumeM3: 45,
          netVolumeM3: 16055,
          tonnageEst: 24885.3
        },
        {
          id: nextId++,
          surveyId: s.id,
          name: "Pila Arena Sil\xEDcea 0/4mm - Oeste",
          code: "JAR-AC-202B",
          stockpileType: type,
          material: "Arena sil\xEDcea 0/4",
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 1e4,
          cutVolumeM3: 30,
          netVolumeM3: 9970,
          tonnageEst: 15453.5
        }
      );
    } else if (s.id === 23) {
      list.push(
        {
          id: nextId++,
          surveyId: s.id,
          name: "Acopio Dolom\xEDa 0/20mm Principal",
          code: "LEV-AC-301A",
          stockpileType: type,
          material: mat,
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 21400,
          cutVolumeM3: 90,
          netVolumeM3: 21310,
          tonnageEst: 37079.4
        },
        {
          id: nextId++,
          surveyId: s.id,
          name: "Acopio Dolom\xEDa Gruesa 20/40mm",
          code: "LEV-AC-301B",
          stockpileType: type,
          material: "Dolom\xEDa 20/40",
          densityTonM3: dens,
          baseElevationM: baseZ,
          fillVolumeM3: 12e3,
          cutVolumeM3: 50,
          netVolumeM3: 11950,
          tonnageEst: 20793
        }
      );
    } else {
      list.push({
        id: nextId++,
        surveyId: s.id,
        name: z ? `Acopio ${z.name}` : `Acopio Vuelo ${s.flightCode}`,
        code: `ACO-${s.id}-01`,
        stockpileType: type,
        material: mat,
        densityTonM3: dens,
        baseElevationM: baseZ,
        fillVolumeM3: s.fillVolumeM3,
        cutVolumeM3: s.cutVolumeM3,
        netVolumeM3: s.netVolumeM3,
        tonnageEst: s.tonnageEst,
        notes: s.notes
      });
    }
  }
  return list.map((st) => ({
    ...st,
    areaM2: st.areaM2 ?? estimateStockpileAreaM2(st.fillVolumeM3, st.cutVolumeM3)
  }));
}
var INITIAL_STOCKPILES = buildInitialStockpiles();

// src/utils/surveyZones.ts
function normalizeSurveyZoneIds(zoneIds, fallbackZoneId) {
  const result = [];
  const seen = /* @__PURE__ */ new Set();
  if (Array.isArray(zoneIds)) {
    for (const raw of zoneIds) {
      const num = Number(raw);
      if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
        seen.add(num);
        result.push(num);
      }
    }
  }
  const fb = Number(fallbackZoneId);
  if (Number.isInteger(fb) && fb > 0 && !seen.has(fb)) {
    if (result.length === 0) {
      result.push(fb);
    }
  }
  return result;
}
function getSurveyZoneIds(survey) {
  if (!survey) return [];
  return normalizeSurveyZoneIds(survey.zoneIds, survey.zoneId);
}
function surveyIntersectsZones(survey, zoneIdSet) {
  if (!survey || zoneIdSet.size === 0) return false;
  return getSurveyZoneIds(survey).some((id) => zoneIdSet.has(id));
}

// server.ts
var PORT = Number(process.env.PORT) || 3e3;
var FILES_ROOT_DIR = path2.resolve(
  process.env.FILES_ROOT_DIR || path2.join(process.cwd(), "storage")
);
var STORAGE_DIR = FILES_ROOT_DIR;
var TMP_UPLOAD_DIR = path2.join(STORAGE_DIR, ".tmp");
var TMP_CHUNKS_DIR = path2.join(TMP_UPLOAD_DIR, "chunks");
var RESTORE_STAGING_DIR = path2.join(TMP_UPLOAD_DIR, "restore-staging");
var SESSION_SECRET_FILE_PATH = path2.join(STORAGE_DIR, ".session-secret");
var DELIVERABLES_INDEX_PATH = path2.join(STORAGE_DIR, "deliverables-index.json");
var LEGACY_DELIVERABLES_INDEX_PATH = path2.join(STORAGE_DIR, "vuelos", "deliverables-index.json");
var STOCKPILE_PHOTOS_INDEX_PATH = path2.join(STORAGE_DIR, "stockpile-photos.json");
var FLIGHT_PHOTOS_INDEX_PATH = path2.join(STORAGE_DIR, "flight-photos.json");
var ZONE_PHOTOS_INDEX_PATH = path2.join(STORAGE_DIR, "zone-photos.json");
var FLIGHT_DXF_INDEX_PATH = path2.join(STORAGE_DIR, "flight-dxf-overlays.json");
var USERS_FILE_PATH = path2.join(FILES_ROOT_DIR, "users.json");
var CLIENTS_FILE_PATH = path2.join(FILES_ROOT_DIR, "clients.json");
var MATERIALS_FILE_PATH = path2.join(FILES_ROOT_DIR, "materials.json");
var PORTAL_DATA_PATH = path2.join(FILES_ROOT_DIR, "portal-data.json");
function resolveSessionSecret() {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  try {
    fs2.mkdirSync(FILES_ROOT_DIR, { recursive: true });
    if (fs2.existsSync(SESSION_SECRET_FILE_PATH)) {
      const stored = fs2.readFileSync(SESSION_SECRET_FILE_PATH, "utf-8").trim();
      if (stored.length >= 32) {
        return stored;
      }
    }
    const generated = crypto.randomBytes(48).toString("hex");
    fs2.writeFileSync(SESSION_SECRET_FILE_PATH, generated, { encoding: "utf-8", mode: 384 });
    return generated;
  } catch {
    return crypto.randomBytes(48).toString("hex");
  }
}
var SESSION_SECRET = resolveSessionSecret();
var jsonFileCache = /* @__PURE__ */ new Map();
function cloneTopLevelJson(val) {
  return Array.isArray(val) ? [...val] : val;
}
function readJsonFileCached(filePath, fallback) {
  const resolved = path2.resolve(filePath);
  try {
    const stat = fs2.statSync(resolved);
    const cached = jsonFileCache.get(resolved);
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cloneTopLevelJson(cached.data);
    }
    const raw = fs2.readFileSync(resolved, "utf-8");
    const parsed = JSON.parse(raw);
    jsonFileCache.set(resolved, { mtimeMs: stat.mtimeMs, data: cloneTopLevelJson(parsed) });
    return cloneTopLevelJson(parsed);
  } catch {
    jsonFileCache.delete(resolved);
    return fallback();
  }
}
function writeJsonFileAtomicSync(filePath, data) {
  ensureStorageDirectories();
  const resolved = path2.resolve(filePath);
  const tmpPath = `${resolved}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const serialized = JSON.stringify(data, null, 2);
  try {
    fs2.writeFileSync(tmpPath, serialized, "utf-8");
    fs2.renameSync(tmpPath, resolved);
    try {
      const stat = fs2.statSync(resolved);
      jsonFileCache.set(resolved, { mtimeMs: stat.mtimeMs, data: cloneTopLevelJson(data) });
    } catch {
      jsonFileCache.delete(resolved);
    }
  } catch (err) {
    try {
      if (fs2.existsSync(tmpPath)) fs2.unlinkSync(tmpPath);
    } catch {
    }
    throw err;
  }
}
function ensureStorageDirectories() {
  fs2.mkdirSync(FILES_ROOT_DIR, { recursive: true });
  fs2.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
  fs2.mkdirSync(TMP_CHUNKS_DIR, { recursive: true });
}
var MAX_FOLDER_CODE_LEN = 8;
var MAX_FOLDER_LABEL_LEN = 18;
var FOLDER_LEGAL_SUFFIXES = /* @__PURE__ */ new Set([
  "sa",
  "sl",
  "slu",
  "sau",
  "slne",
  "scoop",
  "sll",
  "cb",
  "sc",
  "srl",
  "ltd",
  "llc",
  "inc",
  "gmbh"
]);
var FOLDER_STOP_WORDS = /* @__PURE__ */ new Set(["y", "e", "de", "del", "la", "las", "el", "los", "en"]);
function sanitizeClientCode(rawCode) {
  const cleaned = String(rawCode || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9]+/g, "").toLowerCase().slice(0, MAX_FOLDER_CODE_LEN);
  return cleaned || "c000";
}
function sanitizeClientFolderLabel(rawName) {
  const tokens = String(rawName || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return "cliente";
  const coreTokens = tokens.filter(
    (t) => !FOLDER_LEGAL_SUFFIXES.has(t) && !FOLDER_STOP_WORDS.has(t)
  );
  const activeTokens = coreTokens.length > 0 ? coreTokens : tokens;
  let result = "";
  for (const token of activeTokens) {
    if (!result) {
      result = token.slice(0, MAX_FOLDER_LABEL_LEN);
      continue;
    }
    const next = `${result}_${token}`;
    if (next.length <= MAX_FOLDER_LABEL_LEN) {
      result = next;
    } else {
      break;
    }
  }
  return result.replace(/^_+|_+$/g, "") || "cliente";
}
function buildClientFolderName(clientCode, clientName) {
  return `${sanitizeClientCode(clientCode)}-${sanitizeClientFolderLabel(clientName)}`;
}
var MAX_FLIGHT_CODE_LEN = 20;
var MAX_FLIGHT_LABEL_LEN = 30;
function sanitizeFlightCode(rawCode) {
  return String(rawCode || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_-]+/g, "").slice(0, MAX_FLIGHT_CODE_LEN).replace(/^[-_]+|[-_]+$/g, "") || "vuelo";
}
function sanitizeFlightLabel(rawLabel) {
  const cleaned = String(rawLabel || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9\s_-]+/g, "").trim().replace(/\s+/g, "_").slice(0, MAX_FLIGHT_LABEL_LEN).replace(/^[_-]+|[_-]+$/g, "");
  return cleaned || "vuelo";
}
function buildFlightSubFolderName(flightCode, flightNotes) {
  const code = sanitizeFlightCode(flightCode);
  const label = sanitizeFlightLabel(flightNotes);
  return `${code}-${label}`;
}
function sanitizeFolderSegment(rawName) {
  const cleaned = String(rawName || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^[_-]+|[_-]+$/g, "").slice(0, MAX_FOLDER_CODE_LEN + 1 + MAX_FOLDER_LABEL_LEN);
  return cleaned || "c000-cliente";
}
function sanitizeFlightSubFolderSegment(rawName) {
  const cleaned = String(rawName || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/_+/g, "_").replace(/^[_-]+|[_-]+$/g, "").slice(0, MAX_FLIGHT_CODE_LEN + 1 + MAX_FLIGHT_LABEL_LEN);
  return cleaned || "vuelo";
}
function ensureClientDirectoryOnDisk(clientCode, clientName, explicitFolder) {
  const clientFolder = explicitFolder && explicitFolder.trim() ? sanitizeFolderSegment(explicitFolder) : buildClientFolderName(clientCode, clientName);
  const clientDir = path2.join(STORAGE_DIR, clientFolder);
  if (!isPathInsideDir(clientDir, STORAGE_DIR)) {
    throw new Error("Nombre de cliente no v\xE1lido para carpeta.");
  }
  const existed = fs2.existsSync(clientDir);
  if (!existed) {
    fs2.mkdirSync(clientDir, { recursive: true });
  }
  return { clientFolder, clientDir, created: !existed };
}
function ensureFlightSubDirectory(clientDir, flightCode, flightNotes) {
  const flightSubFolder = buildFlightSubFolderName(flightCode, flightNotes);
  const flightDir = path2.join(clientDir, flightSubFolder);
  if (!isPathInsideDir(flightDir, clientDir)) {
    throw new Error("Nombre de vuelo no v\xE1lido para subcarpeta.");
  }
  if (!fs2.existsSync(flightDir)) {
    fs2.mkdirSync(flightDir, { recursive: true });
  }
  return { flightSubFolder, flightDir };
}
function sanitizeFileName(rawName) {
  const base = path2.basename(String(rawName || ""));
  const cleaned = base.replace(/[\\/:*?"<>|\x00-\x1f]/g, "_").replace(/\.\.+/g, ".").trim();
  return cleaned || `entregable_${Date.now()}`;
}
function formatFileSize(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}
function isPathInsideDir(targetPath, baseDir) {
  const resolvedBase = path2.resolve(baseDir);
  const resolvedTarget = path2.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path2.sep);
}
function hashPassword(password, salt) {
  const actualSalt = salt || crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, actualSalt, 64).toString("hex");
  return `${actualSalt}:${derived}`;
}
function verifyPassword(user, attempt) {
  if (user.passwordHash) {
    const [salt, hash] = user.passwordHash.split(":");
    if (!salt || !hash) return false;
    const attemptHash = crypto.scryptSync(attempt, salt, 64).toString("hex");
    const bHash = Buffer.from(hash, "hex");
    const bAttempt = Buffer.from(attemptHash, "hex");
    return bHash.length === bAttempt.length && crypto.timingSafeEqual(bHash, bAttempt);
  }
  if (user.password) {
    return user.password === attempt;
  }
  return false;
}
var DEFAULT_USERS = [
  {
    id: 1,
    uid: "user_admin_01",
    username: "admin",
    email: "admin@ingeodron.es",
    passwordHash: hashPassword("polo", "ingeodron_salt_01"),
    displayName: "Administrador T\xE9cnico INGEODRON",
    role: "admin",
    active: true,
    createdAt: "2026-01-10T08:00:00.000Z"
  },
  {
    id: 2,
    uid: "user_client_01",
    username: "cmorales",
    email: "cmorales@aridosdelsur.es",
    passwordHash: hashPassword("polo", "ingeodron_salt_02"),
    displayName: "Carlos M. Morales \u2014 \xC1ridos del Sur",
    role: "client",
    clientId: 1,
    active: true,
    createdAt: "2026-01-15T08:30:00.000Z"
  },
  {
    id: 3,
    uid: "user_client_02",
    username: "eramos",
    email: "eramos@gravasmadrid.es",
    passwordHash: hashPassword("polo", "ingeodron_salt_03"),
    displayName: "Elena Ramos \u2014 Gravas Madrid",
    role: "client",
    clientId: 2,
    active: true,
    createdAt: "2026-03-10T09:45:00.000Z"
  },
  {
    id: 4,
    uid: "user_client_03",
    username: "fvidal",
    email: "f.vidal@mineriaridos.es",
    passwordHash: hashPassword("polo", "ingeodron_salt_04"),
    displayName: "Francisco Vidal \u2014 Miner\xEDa Levante",
    role: "client",
    clientId: 3,
    active: true,
    createdAt: "2026-04-22T10:30:00.000Z"
  }
];
var DEFAULT_CLIENTS = INITIAL_CLIENTS.map((c) => ({ ...c }));
function readUsers() {
  ensureStorageDirectories();
  if (!fs2.existsSync(USERS_FILE_PATH)) {
    writeUsers(DEFAULT_USERS, { skipExistingLookup: true });
    return cloneTopLevelJson(DEFAULT_USERS);
  }
  const parsed = readJsonFileCached(USERS_FILE_PATH, () => DEFAULT_USERS);
  return Array.isArray(parsed) ? parsed : cloneTopLevelJson(DEFAULT_USERS);
}
function writeUsers(users, options) {
  ensureStorageDirectories();
  const existingUsers = !options?.skipExistingLookup && fs2.existsSync(USERS_FILE_PATH) ? readUsers() : [];
  const sanitized = users.map((u) => {
    const cleanEmail = typeof u.email === "string" ? u.email.trim() : "";
    const cleanUsername = typeof u.username === "string" ? u.username.trim() : "";
    const lowerEmail = cleanEmail.toLowerCase();
    const lowerUsername = cleanUsername.toLowerCase();
    const existing = existingUsers.find((ex) => {
      if (ex.id === u.id) return true;
      if (u.uid && ex.uid === u.uid) return true;
      const exUsername = typeof ex.username === "string" ? ex.username.trim().toLowerCase() : "";
      if (lowerUsername && exUsername && exUsername === lowerUsername) return true;
      const exEmail = typeof ex.email === "string" ? ex.email.trim().toLowerCase() : "";
      if (lowerEmail && exEmail && exEmail === lowerEmail) return true;
      return false;
    });
    const newPlainPassword = typeof u.password === "string" ? u.password.trim() : "";
    let nextHash = u.passwordHash || existing?.passwordHash;
    if (newPlainPassword) {
      nextHash = hashPassword(newPlainPassword);
    }
    const {
      password: _omitted,
      passwordHash: _oldHash,
      directLinkTokenId: incomingTokenId,
      directLinkActivatedAt: incomingActivatedAt,
      directLinkValidityDays: incomingValidityDays,
      directLinkExpiresAt: incomingExpiresAt,
      ...rest
    } = u;
    const isClientRole = u.role === "client";
    const resolvedTokenId = isClientRole ? options?.allowDirectLinkMutation ? incomingTokenId : existing?.directLinkTokenId : void 0;
    const resolvedActivatedAt = isClientRole && resolvedTokenId ? options?.allowDirectLinkMutation ? incomingActivatedAt : existing?.directLinkActivatedAt : void 0;
    const resolvedValidityDays = isClientRole && resolvedTokenId ? options?.allowDirectLinkMutation ? incomingValidityDays : existing?.directLinkValidityDays : void 0;
    const resolvedExpiresAt = isClientRole && resolvedTokenId ? options?.allowDirectLinkMutation ? incomingExpiresAt : existing?.directLinkExpiresAt : void 0;
    return {
      ...rest,
      username: cleanUsername || existing?.username || (cleanEmail ? cleanEmail.split("@")[0] : `user${u.id}`),
      email: cleanEmail,
      ...nextHash ? { passwordHash: nextHash } : {},
      ...resolvedTokenId ? { directLinkTokenId: resolvedTokenId } : {},
      ...resolvedTokenId && resolvedActivatedAt ? { directLinkActivatedAt: resolvedActivatedAt } : {},
      ...resolvedTokenId && resolvedValidityDays !== void 0 ? { directLinkValidityDays: resolvedValidityDays } : {},
      ...resolvedTokenId && resolvedExpiresAt !== void 0 ? { directLinkExpiresAt: resolvedExpiresAt } : {}
    };
  });
  writeJsonFileAtomicSync(USERS_FILE_PATH, sanitized);
}
function readClients() {
  ensureStorageDirectories();
  if (!fs2.existsSync(CLIENTS_FILE_PATH)) {
    writeClients(DEFAULT_CLIENTS);
    return cloneTopLevelJson(DEFAULT_CLIENTS);
  }
  const parsed = readJsonFileCached(CLIENTS_FILE_PATH, () => DEFAULT_CLIENTS);
  return Array.isArray(parsed) ? parsed : cloneTopLevelJson(DEFAULT_CLIENTS);
}
function writeClients(clients) {
  writeJsonFileAtomicSync(CLIENTS_FILE_PATH, clients);
}
function createDefaultPortalData() {
  return {
    seededFromDefaults: true,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    quarries: INITIAL_QUARRIES.map((q) => ({ ...q })),
    zones: INITIAL_ZONES.map((z) => ({ ...z })),
    surveys: INITIAL_SURVEYS.map((s) => ({ ...s })),
    stockpiles: INITIAL_STOCKPILES.map((st) => ({ ...st }))
  };
}
function readPortalData() {
  ensureStorageDirectories();
  if (!fs2.existsSync(PORTAL_DATA_PATH)) {
    const initial = createDefaultPortalData();
    writeJsonFileAtomicSync(PORTAL_DATA_PATH, initial);
    return initial;
  }
  const parsed = readJsonFileCached(PORTAL_DATA_PATH, () => null);
  if (!parsed || typeof parsed !== "object") {
    return createDefaultPortalData();
  }
  return {
    seededFromDefaults: Boolean(parsed.seededFromDefaults),
    updatedAt: parsed.updatedAt || (/* @__PURE__ */ new Date()).toISOString(),
    quarries: Array.isArray(parsed.quarries) ? parsed.quarries : INITIAL_QUARRIES,
    zones: Array.isArray(parsed.zones) ? parsed.zones : INITIAL_ZONES,
    surveys: Array.isArray(parsed.surveys) ? parsed.surveys : INITIAL_SURVEYS,
    stockpiles: Array.isArray(parsed.stockpiles) ? parsed.stockpiles : INITIAL_STOCKPILES
  };
}
function writePortalData(data) {
  const payload = {
    seededFromDefaults: false,
    updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
    quarries: Array.isArray(data.quarries) ? data.quarries : [],
    zones: Array.isArray(data.zones) ? data.zones : [],
    surveys: Array.isArray(data.surveys) ? data.surveys : [],
    stockpiles: Array.isArray(data.stockpiles) ? data.stockpiles : []
  };
  writeJsonFileAtomicSync(PORTAL_DATA_PATH, payload);
  return payload;
}
function generateSessionToken(user, client) {
  const clientFolder = user.role === "client" && client ? buildClientFolderName(client.code, client.name) : void 0;
  const payload = {
    userId: user.id,
    username: user.username?.trim() || void 0,
    email: user.email?.trim() || "",
    role: user.role,
    clientId: user.clientId,
    clientCode: client ? sanitizeClientCode(client.code) : void 0,
    clientFolder,
    exp: Math.floor(Date.now() / 1e3) + 7 * 24 * 3600
    // 7 days validity
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}
function verifySessionToken(token) {
  if (!token || typeof token !== "string") return null;
  const dotIndex = token.indexOf(".");
  if (dotIndex === -1) return null;
  const encoded = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (!encoded || !signature) return null;
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  const bSig = Buffer.from(signature);
  const bExpected = Buffer.from(expectedSig);
  if (bSig.length !== bExpected.length || !crypto.timingSafeEqual(bSig, bExpected)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || !payload.exp || payload.exp < Math.floor(Date.now() / 1e3)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}
function generateDirectLinkToken(userId, tokenId, expiresAtMs) {
  const payload = {
    type: "direct_link",
    userId,
    tokenId,
    iat: Math.floor(Date.now() / 1e3),
    ...expiresAtMs !== null ? { exp: Math.floor(expiresAtMs / 1e3) } : {}
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}
function verifyDirectLinkToken(token) {
  if (!token || typeof token !== "string" || token.length > 2048) return null;
  const dotIndex = token.indexOf(".");
  if (dotIndex === -1) return null;
  const encoded = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (!encoded || !signature) return null;
  const expectedSig = crypto.createHmac("sha256", SESSION_SECRET).update(encoded).digest("base64url");
  const bSig = Buffer.from(signature);
  const bExpected = Buffer.from(expectedSig);
  if (bSig.length !== bExpected.length || !crypto.timingSafeEqual(bSig, bExpected)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    if (!payload || payload.type !== "direct_link" || typeof payload.userId !== "number" || !Number.isFinite(payload.userId) || typeof payload.tokenId !== "string" || payload.tokenId.length < 8) {
      return null;
    }
    if (payload.exp !== void 0) {
      if (typeof payload.exp !== "number" || payload.exp < Math.floor(Date.now() / 1e3)) {
        return null;
      }
    }
    return payload;
  } catch {
    return null;
  }
}
function safeDecodeUriComponent(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}
function parseCookies(cookieHeader) {
  const cookies = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(";").forEach((chunk) => {
    const parts = chunk.split("=");
    const name = parts[0]?.trim();
    if (name) {
      cookies[name] = safeDecodeUriComponent(parts.slice(1).join("=").trim());
    }
  });
  return cookies;
}
function extractTokenFromRequest(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  const cookies = parseCookies(req.headers.cookie);
  if (cookies["ingeodron_session_token"]) {
    return cookies["ingeodron_session_token"];
  }
  if (req.query.token && typeof req.query.token === "string") {
    return req.query.token.trim();
  }
  return null;
}
function getAuthenticatedUser(req) {
  const token = extractTokenFromRequest(req);
  if (!token) return null;
  return verifySessionToken(token);
}
function requireAuth(req, res, next) {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      error: "Acceso no autorizado. Inicia sesi\xF3n en el portal para acceder a los archivos.",
      code: "UNAUTHORIZED"
    });
    return;
  }
  req.authUser = user;
  next();
}
function requireAdmin(req, res, next) {
  const user = req.authUser;
  if (!user || user.role !== "admin") {
    res.status(403).json({
      error: "Acceso denegado: esta operaci\xF3n requiere privilegios de Administrador T\xE9cnico.",
      code: "FORBIDDEN"
    });
    return;
  }
  next();
}
function getAllDeliverableCandidatePaths(item) {
  const storedName = item.storedFileName || item.fileName || "";
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path2.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, storedName),
      path2.join(STORAGE_DIR, "vuelos", item.clientFolder, item.flightSubFolder, storedName)
    ];
  }
  return [
    path2.join(STORAGE_DIR, item.clientFolder, storedName),
    path2.join(STORAGE_DIR, "vuelos", item.clientFolder, storedName)
  ];
}
function getDeliverableFilePath(item) {
  const candidates = getAllDeliverableCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs2.existsSync(candidate)) return candidate;
  }
  return candidates[0] || "";
}
function readRawDeliverablesIndex() {
  ensureStorageDirectories();
  let indexPath = DELIVERABLES_INDEX_PATH;
  if (!fs2.existsSync(indexPath) && fs2.existsSync(LEGACY_DELIVERABLES_INDEX_PATH)) {
    indexPath = LEGACY_DELIVERABLES_INDEX_PATH;
  }
  if (!fs2.existsSync(indexPath)) {
    return [];
  }
  const parsed = readJsonFileCached(indexPath, () => []);
  return Array.isArray(parsed) ? parsed : [];
}
function readDeliverablesIndex() {
  const parsed = readRawDeliverablesIndex();
  return parsed.map((item) => {
    const candidatePath = getDeliverableFilePath(item);
    const exists = Boolean(
      candidatePath && item.clientFolder && (item.storedFileName || item.fileName) && isPathInsideDir(candidatePath, STORAGE_DIR) && fs2.existsSync(candidatePath)
    );
    return {
      ...item,
      hasPhysicalFile: exists,
      isServerStored: true
    };
  });
}
function writeDeliverablesIndex(items) {
  writeJsonFileAtomicSync(DELIVERABLES_INDEX_PATH, items);
}
var ALLOWED_PHOTO_EXTENSIONS = /* @__PURE__ */ new Set([".png", ".jpg", ".jpeg", ".webp"]);
var ALLOWED_CLIENT_LOGO_EXTENSIONS = /* @__PURE__ */ new Set([".png", ".jpg", ".jpeg", ".webp", ".svg"]);
var CLIENT_LOGO_CANDIDATE_EXTENSIONS = [".png", ".jpg", ".jpeg", ".webp", ".svg"];
var MAX_CLIENT_LOGO_RASTER_BYTES = 5 * 1024 * 1024;
var MAX_CLIENT_LOGO_SVG_BYTES = 300 * 1024;
function isSvgBufferSafe(buf) {
  const text = buf.toString("utf-8");
  if (/<script\b/i.test(text)) return false;
  if (/<foreignObject\b/i.test(text)) return false;
  if (/\bon[a-z]+\s*=/i.test(text)) return false;
  if (/javascript\s*:/i.test(text)) return false;
  return true;
}
function findClientLogoFileOnDisk(client) {
  const clientFolder = buildClientFolderName(client.code, client.name);
  const clientDir = path2.join(STORAGE_DIR, clientFolder);
  if (!isPathInsideDir(clientDir, STORAGE_DIR) || !fs2.existsSync(clientDir)) {
    return null;
  }
  for (const ext of CLIENT_LOGO_CANDIDATE_EXTENSIONS) {
    const fileName = `logo${ext}`;
    const candidatePath = path2.join(clientDir, fileName);
    if (!isPathInsideDir(candidatePath, clientDir)) continue;
    try {
      if (fs2.existsSync(candidatePath)) {
        const stat = fs2.statSync(candidatePath);
        if (stat.isFile()) {
          return {
            filePath: candidatePath,
            fileName,
            clientFolder,
            mtimeMs: stat.mtimeMs
          };
        }
      }
    } catch {
    }
  }
  return null;
}
function removeClientLogoFilesInDir(clientDir, keepFileName) {
  if (!isPathInsideDir(clientDir, STORAGE_DIR) || !fs2.existsSync(clientDir)) {
    return 0;
  }
  let removed = 0;
  for (const ext of CLIENT_LOGO_CANDIDATE_EXTENSIONS) {
    const fileName = `logo${ext}`;
    if (keepFileName && fileName.toLowerCase() === keepFileName.toLowerCase()) {
      continue;
    }
    const candidatePath = path2.join(clientDir, fileName);
    if (isPathInsideDir(candidatePath, clientDir) && unlinkFileSafe(candidatePath)) {
      removed++;
    }
  }
  return removed;
}
function resolveClientsWithDiskLogos(clients) {
  return clients.map((c) => {
    const found = findClientLogoFileOnDisk(c);
    if (found) {
      const hasVersionedApiUrl = typeof c.logoUrl === "string" && c.logoUrl.startsWith(`/api/clients/${c.id}/logo`);
      return {
        ...c,
        logoUrl: hasVersionedApiUrl ? c.logoUrl : `/api/clients/${c.id}/logo?v=${Math.round(found.mtimeMs)}`
      };
    }
    if (typeof c.logoUrl === "string" && c.logoUrl.startsWith("/api/clients/")) {
      const { logoUrl: _removed, ...rest } = c;
      return rest;
    }
    return c;
  });
}
function syncClientLogosToDisk(incomingClients, previousClients) {
  const prevById = new Map(previousClients.map((c) => [c.id, c]));
  return incomingClients.map((client) => {
    const prev = prevById.get(client.id);
    const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(client.code, client.name);
    if (prev) {
      const prevFolder = buildClientFolderName(prev.code, prev.name);
      if (prevFolder !== clientFolder) {
        const prevLogo = findClientLogoFileOnDisk(prev);
        const currentLogo = findClientLogoFileOnDisk(client);
        if (prevLogo && !currentLogo) {
          const destPath = path2.join(clientDir, prevLogo.fileName);
          if (isPathInsideDir(destPath, clientDir)) {
            try {
              fs2.copyFileSync(prevLogo.filePath, destPath);
              unlinkFileSafe(prevLogo.filePath);
            } catch {
            }
          }
        }
      }
    }
    const rawLogo = typeof client.logoUrl === "string" ? client.logoUrl.trim() : "";
    if (!rawLogo) {
      if (prev?.logoUrl) {
        removeClientLogoFilesInDir(clientDir);
      }
      const existingOnDisk = findClientLogoFileOnDisk(client);
      if (existingOnDisk) {
        return {
          ...client,
          logoUrl: `/api/clients/${client.id}/logo?v=${Math.round(existingOnDisk.mtimeMs)}`
        };
      }
      const { logoUrl: _empty, ...rest } = client;
      return rest;
    }
    const dataUrlMatch = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawLogo);
    if (dataUrlMatch) {
      const mimeSub = dataUrlMatch[1].toLowerCase();
      const ext = mimeSub === "jpeg" || mimeSub === "jpg" ? ".jpg" : mimeSub === "webp" ? ".webp" : mimeSub === "svg+xml" ? ".svg" : ".png";
      const buf = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ""), "base64");
      const maxSize = ext === ".svg" ? MAX_CLIENT_LOGO_SVG_BYTES : MAX_CLIENT_LOGO_RASTER_BYTES;
      if (buf.length > 0 && buf.length <= maxSize && (ext !== ".svg" || isSvgBufferSafe(buf))) {
        const targetFileName = `logo${ext}`;
        const destPath = path2.join(clientDir, targetFileName);
        if (isPathInsideDir(destPath, clientDir)) {
          fs2.writeFileSync(destPath, buf);
          removeClientLogoFilesInDir(clientDir, targetFileName);
          return {
            ...client,
            logoUrl: `/api/clients/${client.id}/logo?v=${Date.now()}`
          };
        }
      }
    }
    return client;
  });
}
function getAllStockpilePhotoCandidatePaths(item) {
  const storedName = item.storedFileName || item.fileName || "";
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path2.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, "imagenes_acopios", storedName),
      path2.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, "fotos_acopios", storedName)
    ];
  }
  return [
    path2.join(STORAGE_DIR, item.clientFolder, "imagenes_acopios", storedName),
    path2.join(STORAGE_DIR, item.clientFolder, "fotos_acopios", storedName)
  ];
}
function getStockpilePhotoFilePath(item) {
  const candidates = getAllStockpilePhotoCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs2.existsSync(candidate)) return candidate;
  }
  return candidates[0] || "";
}
function readRawStockpilePhotosIndex() {
  ensureStorageDirectories();
  if (!fs2.existsSync(STOCKPILE_PHOTOS_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached(STOCKPILE_PHOTOS_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? parsed : [];
}
function readStockpilePhotosIndex() {
  return readRawStockpilePhotosIndex().filter((item) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getStockpilePhotoFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs2.existsSync(p);
  });
}
function writeStockpilePhotosIndex(items) {
  writeJsonFileAtomicSync(STOCKPILE_PHOTOS_INDEX_PATH, items);
}
function getAllFlightPhotoCandidatePaths(item) {
  const storedName = item.storedFileName || item.fileName || "";
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path2.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, "imagenes_vuelo", storedName)
    ];
  }
  return [
    path2.join(STORAGE_DIR, item.clientFolder, "imagenes_vuelo", storedName)
  ];
}
function getFlightPhotoFilePath(item) {
  const candidates = getAllFlightPhotoCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs2.existsSync(candidate)) return candidate;
  }
  return candidates[0] || "";
}
function readRawFlightPhotosIndex() {
  ensureStorageDirectories();
  if (!fs2.existsSync(FLIGHT_PHOTOS_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached(FLIGHT_PHOTOS_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? parsed : [];
}
function readFlightPhotosIndex() {
  return readRawFlightPhotosIndex().filter((item) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getFlightPhotoFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs2.existsSync(p);
  });
}
function writeFlightPhotosIndex(items) {
  writeJsonFileAtomicSync(FLIGHT_PHOTOS_INDEX_PATH, items);
}
function getAllZonePhotoCandidatePaths(item) {
  const storedName = item.storedFileName || item.fileName || "";
  if (!item.clientFolder || !storedName) return [];
  return [
    path2.join(STORAGE_DIR, item.clientFolder, "imagenes_zonas", storedName)
  ];
}
function getZonePhotoFilePath(item) {
  const candidates = getAllZonePhotoCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs2.existsSync(candidate)) return candidate;
  }
  return candidates[0] || "";
}
function readRawZonePhotosIndex() {
  ensureStorageDirectories();
  if (!fs2.existsSync(ZONE_PHOTOS_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached(ZONE_PHOTOS_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? parsed : [];
}
function readZonePhotosIndex() {
  return readRawZonePhotosIndex().filter((item) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getZonePhotoFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs2.existsSync(p);
  });
}
function writeZonePhotosIndex(items) {
  writeJsonFileAtomicSync(ZONE_PHOTOS_INDEX_PATH, items);
}
function getAllFlightDxfCandidatePaths(item) {
  const storedName = item.storedFileName || item.fileName || "";
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path2.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, "dxf_acopios", storedName)
    ];
  }
  return [path2.join(STORAGE_DIR, item.clientFolder, "dxf_acopios", storedName)];
}
function getFlightDxfFilePath(item) {
  const candidates = getAllFlightDxfCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs2.existsSync(candidate)) return candidate;
  }
  return candidates[0] || "";
}
function readRawFlightDxfIndex() {
  ensureStorageDirectories();
  if (!fs2.existsSync(FLIGHT_DXF_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached(FLIGHT_DXF_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? parsed : [];
}
function readFlightDxfIndex() {
  return readRawFlightDxfIndex().filter((item) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getFlightDxfFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs2.existsSync(p);
  });
}
function writeFlightDxfIndex(items) {
  writeJsonFileAtomicSync(FLIGHT_DXF_INDEX_PATH, items);
}
function isProtectedStoragePath(targetPath) {
  const resolved = path2.resolve(targetPath);
  const protectedPaths = /* @__PURE__ */ new Set([
    path2.resolve(STORAGE_DIR),
    path2.resolve(TMP_UPLOAD_DIR),
    path2.resolve(SESSION_SECRET_FILE_PATH),
    path2.resolve(DELIVERABLES_INDEX_PATH),
    path2.resolve(LEGACY_DELIVERABLES_INDEX_PATH),
    path2.resolve(STOCKPILE_PHOTOS_INDEX_PATH),
    path2.resolve(FLIGHT_PHOTOS_INDEX_PATH),
    path2.resolve(ZONE_PHOTOS_INDEX_PATH),
    path2.resolve(FLIGHT_DXF_INDEX_PATH),
    path2.resolve(USERS_FILE_PATH),
    path2.resolve(CLIENTS_FILE_PATH),
    path2.resolve(MATERIALS_FILE_PATH),
    path2.resolve(PORTAL_DATA_PATH)
  ]);
  return protectedPaths.has(resolved);
}
function unlinkFileSafe(filePath) {
  if (!filePath || !isPathInsideDir(filePath, STORAGE_DIR) || isProtectedStoragePath(filePath)) {
    return false;
  }
  try {
    if (fs2.existsSync(filePath) && fs2.statSync(filePath).isFile()) {
      fs2.unlinkSync(filePath);
      return true;
    }
  } catch {
  }
  return false;
}
function removeDirIfEmptySafe(dirPath) {
  if (!dirPath || !isPathInsideDir(dirPath, STORAGE_DIR) || isProtectedStoragePath(dirPath)) {
    return false;
  }
  try {
    if (!fs2.existsSync(dirPath) || !fs2.statSync(dirPath).isDirectory()) {
      return false;
    }
    const entries = fs2.readdirSync(dirPath);
    if (entries.length === 0) {
      fs2.rmdirSync(dirPath);
      return true;
    }
  } catch {
  }
  return false;
}
function pruneEmptySubdirsUpTo(startDir, stopAtDir) {
  let removed = 0;
  let current = path2.resolve(startDir);
  const resolvedStop = path2.resolve(stopAtDir);
  while (current !== resolvedStop && isPathInsideDir(current, resolvedStop) && isPathInsideDir(current, STORAGE_DIR)) {
    if (!removeDirIfEmptySafe(current)) {
      break;
    }
    removed++;
    current = path2.dirname(current);
  }
  return removed;
}
function pruneEmptyFlightSubdirIfUnused(clientFolder, flightSubFolder) {
  if (!clientFolder) return;
  const clientDir = path2.join(STORAGE_DIR, clientFolder);
  if (flightSubFolder) {
    const flightDir = path2.join(clientDir, flightSubFolder);
    removeDirIfEmptySafe(path2.join(flightDir, "imagenes_acopios"));
    removeDirIfEmptySafe(path2.join(flightDir, "fotos_acopios"));
    removeDirIfEmptySafe(path2.join(flightDir, "imagenes_vuelo"));
    removeDirIfEmptySafe(path2.join(flightDir, "dxf_acopios"));
    pruneEmptySubdirsUpTo(flightDir, clientDir);
    const legacyFlightDir = path2.join(STORAGE_DIR, "vuelos", clientFolder, flightSubFolder);
    pruneEmptySubdirsUpTo(legacyFlightDir, STORAGE_DIR);
  } else {
    removeDirIfEmptySafe(path2.join(clientDir, "imagenes_acopios"));
    removeDirIfEmptySafe(path2.join(clientDir, "fotos_acopios"));
    removeDirIfEmptySafe(path2.join(clientDir, "imagenes_vuelo"));
    removeDirIfEmptySafe(path2.join(clientDir, "dxf_acopios"));
    const legacyClientDir = path2.join(STORAGE_DIR, "vuelos", clientFolder);
    pruneEmptySubdirsUpTo(legacyClientDir, STORAGE_DIR);
  }
}
function removeDirRecursiveSafe(dirPath) {
  if (!dirPath || !isPathInsideDir(dirPath, STORAGE_DIR) || isProtectedStoragePath(dirPath) || path2.resolve(dirPath) === path2.resolve(path2.join(STORAGE_DIR, "vuelos"))) {
    return false;
  }
  try {
    if (fs2.existsSync(dirPath) && fs2.statSync(dirPath).isDirectory()) {
      fs2.rmSync(dirPath, { recursive: true, force: true });
      return true;
    }
  } catch {
  }
  return false;
}
function moveFileSafe(srcPath, destPath) {
  try {
    fs2.renameSync(srcPath, destPath);
  } catch (err) {
    const nodeErr = err;
    if (nodeErr && nodeErr.code === "EXDEV") {
      fs2.copyFileSync(srcPath, destPath);
      fs2.unlinkSync(srcPath);
    } else {
      throw err;
    }
  }
}
var ALLOWED_DELIVERABLE_EXTENSIONS = /* @__PURE__ */ new Set([
  ".las",
  ".laz",
  ".obj",
  ".mtl",
  ".glb",
  ".gltf",
  ".bin",
  ".ply",
  ".stl",
  ".xyz",
  ".pcd",
  ".pts",
  ".txt",
  ".csv",
  ".tif",
  ".tiff",
  ".geotiff",
  ".tfw",
  ".tfwx",
  ".jgw",
  ".jgwx",
  ".pgw",
  ".pgwx",
  ".wld",
  ".png",
  ".jpg",
  ".jpeg",
  ".webp",
  ".pdf",
  ".dxf",
  ".dwg",
  ".json",
  ".zip"
]);
var DANGEROUS_EXTENSIONS = /* @__PURE__ */ new Set([
  ".html",
  ".htm",
  ".xhtml",
  ".svg",
  ".xml",
  ".php",
  ".exe",
  ".sh",
  ".bat",
  ".cmd",
  ".js",
  ".mjs",
  ".cgi",
  ".pl"
]);
ensureStorageDirectories();
try {
  const staleCutoffMs = Date.now() - 6 * 60 * 60 * 1e3;
  for (const entry of fs2.readdirSync(TMP_CHUNKS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirPath = path2.join(TMP_CHUNKS_DIR, entry.name);
    if (!isPathInsideDir(dirPath, TMP_CHUNKS_DIR)) continue;
    const st = fs2.statSync(dirPath);
    if (st.mtimeMs < staleCutoffMs) {
      fs2.rmSync(dirPath, { recursive: true, force: true });
    }
  }
} catch {
}
try {
  fs2.mkdirSync(RESTORE_STAGING_DIR, { recursive: true });
  const staleRestoreMs = Date.now() - 2 * 60 * 60 * 1e3;
  for (const entry of fs2.readdirSync(RESTORE_STAGING_DIR, { withFileTypes: true })) {
    const entryPath = path2.join(RESTORE_STAGING_DIR, entry.name);
    if (!isPathInsideDir(entryPath, RESTORE_STAGING_DIR)) continue;
    const st = fs2.statSync(entryPath);
    if (st.mtimeMs < staleRestoreMs) {
      fs2.rmSync(entryPath, { recursive: true, force: true });
    }
  }
} catch {
}
try {
  ensureExampleAssetsSeeded({
    storageDir: STORAGE_DIR,
    deliverablesIndexPath: DELIVERABLES_INDEX_PATH,
    flightDxfIndexPath: FLIGHT_DXF_INDEX_PATH,
    readDeliverablesIndex,
    writeDeliverablesIndex,
    readFlightDxfIndex,
    writeFlightDxfIndex,
    ensureClientDirectoryOnDisk,
    ensureFlightSubDirectory,
    formatFileSize
  });
} catch (err) {
  console.error("[Startup] Warning seeding example assets:", err);
}
var MAX_DELIVERABLE_BYTES = 2 * 1024 * 1024 * 1024;
var CHUNK_UPLOAD_PART_BYTES = 8 * 1024 * 1024;
var upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureStorageDirectories();
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}-${sanitizeFileName(file.originalname)}`;
      cb(null, unique);
    }
  }),
  limits: {
    fileSize: MAX_DELIVERABLE_BYTES
  }
});
var uploadChunk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureStorageDirectories();
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, _file, cb) => {
      const unique = `chunk-${Date.now()}-${Math.round(Math.random() * 1e6)}.part`;
      cb(null, unique);
    }
  }),
  limits: {
    fileSize: 24 * 1024 * 1024
    // Safety ceiling above 8 MB chunk
  }
});
var COMPRESSIBLE_CONTENT_TYPE_RE = /^(?:text\/|application\/(?:json|javascript|ecmascript|xml|x-javascript|dxf|x-dxf)|image\/svg\+xml|model\/obj)/i;
var COMPRESSIBLE_FILE_EXT_RE = /\.(?:obj|dxf|mtl|ply|pcd|xyz|pts|txt|csv|json|gltf|m?js|css|html|svg)(?:$|\?)/i;
var SKIP_COMPRESSION_EXT_RE = /\.(?:png|jpe?g|webp|gif|woff2?|zip|gz|laz|las|tif|tiff|pdf|glb)(?:$|\?)/i;
function isCompressibleResponse(req, res) {
  if (res.headersSent) return false;
  if (req.method === "HEAD" || req.headers.range) return false;
  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  if (!/\bgzip\b/i.test(acceptEncoding)) return false;
  if (res.statusCode === 204 || res.statusCode === 304 || res.statusCode < 200) return false;
  if (res.getHeader("content-encoding") || res.getHeader("content-range")) return false;
  const contentLengthHeader = res.getHeader("content-length");
  if (contentLengthHeader !== void 0) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len < 1024) return false;
  }
  const contentType = String(res.getHeader("content-type") || "");
  if (COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) return true;
  const reqPath = req.path || req.url || "";
  if (SKIP_COMPRESSION_EXT_RE.test(reqPath)) return false;
  const disp = String(res.getHeader("content-disposition") || "");
  return COMPRESSIBLE_FILE_EXT_RE.test(reqPath) || COMPRESSIBLE_FILE_EXT_RE.test(disp);
}
function gzipCompressionMiddleware(req, res, next) {
  const acceptEncoding = String(req.headers["accept-encoding"] || "");
  if (req.method === "HEAD" || req.headers.range || !/\bgzip\b/i.test(acceptEncoding)) {
    next();
    return;
  }
  const origWrite = res.write.bind(res);
  const origEnd = res.end.bind(res);
  let decided = false;
  let gzipStream = null;
  let waitingForSocketDrain = false;
  let waitingForGzipDrain = false;
  const onSocketDrain = () => {
    if (waitingForSocketDrain && gzipStream && !gzipStream.destroyed) {
      waitingForSocketDrain = false;
      gzipStream.resume();
    }
  };
  const cleanup = () => {
    res.off("drain", onSocketDrain);
    if (gzipStream && !gzipStream.destroyed) {
      gzipStream.destroy();
    }
  };
  const decideCompression = (chunk, encoding, isSingleEnd) => {
    if (decided) return gzipStream !== null;
    decided = true;
    if (!isCompressibleResponse(req, res)) {
      return false;
    }
    if (isSingleEnd) {
      const byteLen = chunk === void 0 || chunk === null ? 0 : Buffer.isBuffer(chunk) ? chunk.length : Buffer.byteLength(String(chunk), encoding);
      if (byteLen < 1024) {
        return false;
      }
    }
    res.removeHeader("Content-Length");
    res.setHeader("Content-Encoding", "gzip");
    const existingVary = res.getHeader("Vary");
    if (!existingVary) {
      res.setHeader("Vary", "Accept-Encoding");
    } else if (!String(existingVary).toLowerCase().includes("accept-encoding")) {
      res.setHeader("Vary", `${existingVary}, Accept-Encoding`);
    }
    gzipStream = zlib2.createGzip({ level: 6 });
    res.on("drain", onSocketDrain);
    gzipStream.on("data", (compressedChunk) => {
      if (res.writableEnded || res.destroyed) return;
      if (origWrite(compressedChunk) === false) {
        waitingForSocketDrain = true;
        gzipStream?.pause();
      }
    });
    gzipStream.on("drain", () => {
      if (waitingForGzipDrain) {
        waitingForGzipDrain = false;
        res.emit("drain");
      }
    });
    gzipStream.on("end", () => {
      res.off("drain", onSocketDrain);
      if (!res.writableEnded) {
        origEnd();
      }
    });
    gzipStream.on("error", () => {
      gzipStream = null;
      res.off("drain", onSocketDrain);
      if (!res.writableEnded) {
        origEnd();
      }
    });
    res.on("close", cleanup);
    return true;
  };
  res.write = ((chunk, encodingOrCb, cb) => {
    const enc = typeof encodingOrCb === "string" ? encodingOrCb : void 0;
    const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
    if (!decided) {
      decideCompression(chunk, enc, false);
    }
    if (!gzipStream) {
      return origWrite(chunk, encodingOrCb, cb);
    }
    const ok = enc ? gzipStream.write(chunk, enc, callback) : gzipStream.write(chunk, callback);
    if (!ok) {
      waitingForGzipDrain = true;
    }
    return ok;
  });
  res.end = ((chunk, encodingOrCb, cb) => {
    const enc = typeof encodingOrCb === "string" ? encodingOrCb : void 0;
    const callback = typeof encodingOrCb === "function" ? encodingOrCb : cb;
    if (!decided) {
      decideCompression(chunk, enc, true);
    }
    if (!gzipStream) {
      return origEnd(chunk, encodingOrCb, cb);
    }
    if (callback) {
      gzipStream.once("end", callback);
    }
    if (chunk !== void 0 && chunk !== null) {
      if (enc) {
        gzipStream.end(chunk, enc);
      } else {
        gzipStream.end(chunk);
      }
    } else {
      gzipStream.end();
    }
    return res;
  });
  next();
}
var LOGIN_MAX_FAILURES = 10;
var LOGIN_WINDOW_MS = 5 * 60 * 1e3;
var LOGIN_BLOCK_MS = 5 * 60 * 1e3;
var loginAttemptsByKey = /* @__PURE__ */ new Map();
var loginCleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [k, bucket] of loginAttemptsByKey.entries()) {
    if (bucket.blockedUntil < now && now - bucket.windowStart > LOGIN_WINDOW_MS) {
      loginAttemptsByKey.delete(k);
    }
  }
}, 5 * 60 * 1e3);
if (typeof loginCleanupInterval.unref === "function") {
  loginCleanupInterval.unref();
}
function getClientIpKey(req) {
  const xff = req.headers["x-forwarded-for"];
  if (typeof xff === "string" && xff.trim()) {
    return xff.split(",")[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || "unknown";
}
function isHttpsRequest(req) {
  const proto = String(req.headers["x-forwarded-proto"] || "").toLowerCase();
  return req.secure || proto.includes("https");
}
async function startServer() {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("X-Permitted-Cross-Domain-Policies", "none");
    next();
  });
  app.use(gzipCompressionMiddleware);
  app.use(express.json({ limit: "10mb" }));
  app.get("/api/health", (_req, res) => {
    res.json({
      ok: true,
      version: "6.50",
      filesRootDir: FILES_ROOT_DIR,
      storageDir: STORAGE_DIR,
      security: {
        clientIsolation: true,
        sessionAuth: true
      }
    });
  });
  app.post("/api/auth/login", (req, res) => {
    try {
      const { usernameOrEmail, password } = req.body || {};
      if (!usernameOrEmail || !password) {
        res.status(400).json({ error: "Debes introducir usuario/email y contrase\xF1a." });
        return;
      }
      const clean = String(usernameOrEmail).trim().toLowerCase();
      const cleanPass = String(password).trim();
      const attemptKey = `${getClientIpKey(req)}::${clean}`;
      const now = Date.now();
      const existingBucket = loginAttemptsByKey.get(attemptKey);
      if (existingBucket && existingBucket.blockedUntil > now) {
        const retryAfterSec = Math.max(1, Math.ceil((existingBucket.blockedUntil - now) / 1e3));
        res.setHeader("Retry-After", String(retryAfterSec));
        res.status(429).json({
          error: "Demasiados intentos de inicio de sesi\xF3n fallidos. Espera unos minutos antes de volver a intentarlo.",
          code: "RATE_LIMITED"
        });
        return;
      }
      const users = readUsers();
      const matched = users.find((u) => {
        if (u.active === false) return false;
        const uName = typeof u.username === "string" ? u.username.trim().toLowerCase() : "";
        const uEmail = typeof u.email === "string" ? u.email.trim().toLowerCase() : "";
        return Boolean(uName) && uName === clean || Boolean(uEmail) && uEmail === clean;
      });
      if (!matched || !verifyPassword(matched, cleanPass)) {
        const currentBucket = existingBucket && now - existingBucket.windowStart <= LOGIN_WINDOW_MS ? existingBucket : { failures: 0, windowStart: now, blockedUntil: 0 };
        currentBucket.failures += 1;
        if (currentBucket.failures >= LOGIN_MAX_FAILURES) {
          currentBucket.blockedUntil = now + LOGIN_BLOCK_MS;
        }
        loginAttemptsByKey.set(attemptKey, currentBucket);
        res.status(401).json({
          error: "Credenciales incorrectas o cuenta desactivada.",
          code: "INVALID_CREDENTIALS"
        });
        return;
      }
      loginAttemptsByKey.delete(attemptKey);
      const clients = readClients();
      const client = matched.clientId ? clients.find((c) => c.id === matched.clientId) : void 0;
      const clientFolder = matched.role === "client" && client ? buildClientFolderName(client.code, client.name) : void 0;
      const token = generateSessionToken(matched, client);
      const cookieAttrs = isHttpsRequest(req) ? "HttpOnly; SameSite=None; Secure; Partitioned" : "HttpOnly; SameSite=Lax";
      res.setHeader(
        "Set-Cookie",
        `ingeodron_session_token=${token}; Path=/; ${cookieAttrs}; Max-Age=${7 * 24 * 3600}`
      );
      const {
        password: _,
        passwordHash: __,
        directLinkTokenId: _tokenId,
        ...safeUserBase
      } = matched;
      const safeUser = matched.role === "admin" && matched.directLinkTokenId ? { ...safeUserBase, directLinkTokenId: matched.directLinkTokenId } : safeUserBase;
      res.json({
        ok: true,
        token,
        user: safeUser,
        clientFolder
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al autenticar usuario.";
      res.status(500).json({ error: msg });
    }
  });
  app.post("/api/auth/direct-link", (req, res) => {
    try {
      const attemptKey = `direct-link::${getClientIpKey(req)}`;
      const now = Date.now();
      const existingBucket = loginAttemptsByKey.get(attemptKey);
      if (existingBucket && existingBucket.blockedUntil > now) {
        const retryAfterSec = Math.max(1, Math.ceil((existingBucket.blockedUntil - now) / 1e3));
        res.setHeader("Retry-After", String(retryAfterSec));
        res.status(429).json({
          error: "Demasiados intentos con enlaces inv\xE1lidos. Espera unos minutos antes de volver a intentarlo.",
          code: "RATE_LIMITED"
        });
        return;
      }
      const rawToken = typeof req.body?.token === "string" ? req.body.token.trim() : "";
      const payload = verifyDirectLinkToken(rawToken);
      const users = readUsers();
      const matched = payload ? users.find((u) => u.id === payload.userId) : void 0;
      const clients = readClients();
      const matchedClient = matched?.clientId ? clients.find((c) => c.id === matched.clientId) : void 0;
      let tokenIdMatches = false;
      if (payload && matched?.directLinkTokenId) {
        const a = Buffer.from(matched.directLinkTokenId);
        const b = Buffer.from(payload.tokenId);
        tokenIdMatches = a.length === b.length && crypto.timingSafeEqual(a, b);
      }
      let notExpiredOnRecord = true;
      if (matched?.directLinkExpiresAt) {
        const expMs = Date.parse(matched.directLinkExpiresAt);
        notExpiredOnRecord = Number.isFinite(expMs) && expMs > now;
      }
      if (!payload || !matched || matched.active === false || matched.role !== "client" || !matchedClient || !tokenIdMatches || !notExpiredOnRecord) {
        const currentBucket = existingBucket && now - existingBucket.windowStart <= LOGIN_WINDOW_MS ? existingBucket : { failures: 0, windowStart: now, blockedUntil: 0 };
        currentBucket.failures += 1;
        if (currentBucket.failures >= LOGIN_MAX_FAILURES) {
          currentBucket.blockedUntil = now + LOGIN_BLOCK_MS;
        }
        loginAttemptsByKey.set(attemptKey, currentBucket);
        res.status(401).json({
          error: "El enlace de acceso directo no es v\xE1lido, ha sido revocado o ha caducado. Solicita un nuevo enlace al administrador.",
          code: "INVALID_DIRECT_LINK"
        });
        return;
      }
      loginAttemptsByKey.delete(attemptKey);
      const clientFolder = buildClientFolderName(matchedClient.code, matchedClient.name);
      const sessionToken = generateSessionToken(matched, matchedClient);
      const cookieAttrs = isHttpsRequest(req) ? "HttpOnly; SameSite=None; Secure; Partitioned" : "HttpOnly; SameSite=Lax";
      res.setHeader(
        "Set-Cookie",
        `ingeodron_session_token=${sessionToken}; Path=/; ${cookieAttrs}; Max-Age=${7 * 24 * 3600}`
      );
      const {
        password: _,
        passwordHash: __,
        directLinkTokenId: _tokenId,
        ...safeUser
      } = matched;
      res.json({
        ok: true,
        token: sessionToken,
        user: safeUser,
        clientFolder
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error al validar el enlace de acceso directo.";
      res.status(500).json({ error: msg });
    }
  });
  app.post("/api/auth/logout", (req, res) => {
    const cookieAttrs = isHttpsRequest(req) ? "HttpOnly; SameSite=None; Secure; Partitioned" : "HttpOnly; SameSite=Lax";
    res.setHeader(
      "Set-Cookie",
      `ingeodron_session_token=; Path=/; ${cookieAttrs}; Max-Age=0`
    );
    res.json({ ok: true });
  });
  app.get("/api/auth/me", requireAuth, (req, res) => {
    const user = req.authUser;
    res.json({ ok: true, user });
  });
  app.get("/api/auth/login-directory", (_req, res) => {
    try {
      const users = readUsers().filter((u) => u.active !== false);
      const clients = resolveClientsWithDiskLogos(readClients());
      const sorted = [...users].sort((a, b) => {
        if (a.role === "admin" && b.role !== "admin") return -1;
        if (a.role !== "admin" && b.role === "admin") return 1;
        return a.id - b.id;
      });
      const accounts = sorted.map((u) => {
        const isAdmin = u.role === "admin";
        const client = u.clientId ? clients.find((c) => c.id === u.clientId) : void 0;
        const cleanUsername = typeof u.username === "string" ? u.username.trim() : "";
        const cleanEmail = typeof u.email === "string" ? u.email.trim() : "";
        return {
          id: `user-${u.id}`,
          isAdmin,
          clientId: isAdmin ? void 0 : u.clientId,
          title: isAdmin ? u.displayName || "Administraci\xF3n T\xE9cnica INGEODRON" : client?.name || u.displayName || cleanUsername || cleanEmail || "Cliente",
          subtitle: isAdmin ? "Acceso global a clientes, usuarios y explotaciones" : "",
          loginIdentifier: cleanUsername || cleanEmail || "",
          logoUrl: !isAdmin ? client?.logoUrl : void 0
        };
      });
      res.json({ ok: true, accounts });
    } catch {
      res.status(500).json({ error: "No se pudo cargar el directorio de cuentas." });
    }
  });
  app.post("/api/auth/sync-users", requireAuth, requireAdmin, (req, res) => {
    const bodyUsers = req.body?.users;
    if (!Array.isArray(bodyUsers)) {
      res.status(400).json({ error: "Formato de lista de usuarios inv\xE1lido." });
      return;
    }
    const seenUsernames = /* @__PURE__ */ new Set();
    const seenEmails = /* @__PURE__ */ new Set();
    for (const rawUser of bodyUsers) {
      const cleanUsername = typeof rawUser?.username === "string" ? rawUser.username.trim() : "";
      const cleanEmail = typeof rawUser?.email === "string" ? rawUser.email.trim() : "";
      const effectiveUsername = cleanUsername || (cleanEmail ? cleanEmail.split("@")[0] : "");
      if (!effectiveUsername) {
        res.status(400).json({ error: "Todos los usuarios deben tener un nombre de usuario v\xE1lido." });
        return;
      }
      const lowerUsername = effectiveUsername.toLowerCase();
      if (seenUsernames.has(lowerUsername)) {
        res.status(400).json({ error: `El nombre de usuario "${effectiveUsername}" est\xE1 duplicado.` });
        return;
      }
      seenUsernames.add(lowerUsername);
      if (cleanEmail) {
        const lowerEmail = cleanEmail.toLowerCase();
        if (seenEmails.has(lowerEmail)) {
          res.status(400).json({ error: `El correo electr\xF3nico "${cleanEmail}" est\xE1 duplicado.` });
          return;
        }
        seenEmails.add(lowerEmail);
      }
    }
    writeUsers(bodyUsers);
    res.json({ ok: true, count: bodyUsers.length });
  });
  app.post("/api/auth/users/:id/direct-link", requireAuth, requireAdmin, (req, res) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: "Identificador de usuario inv\xE1lido." });
        return;
      }
      const users = readUsers();
      const targetIndex = users.findIndex((u) => u.id === targetUserId);
      if (targetIndex === -1) {
        res.status(404).json({ error: "Usuario no encontrado." });
        return;
      }
      const targetUser = users[targetIndex];
      if (targetUser.role !== "client") {
        res.status(400).json({
          error: "Los enlaces de acceso directo solo se permiten para cuentas de tipo Cliente."
        });
        return;
      }
      if (!targetUser.clientId) {
        res.status(400).json({
          error: "Asigna primero una empresa cliente al usuario antes de generar su enlace directo."
        });
        return;
      }
      const rawValidity = req.body?.validityDays;
      let expiresAtMs = null;
      let directLinkExpiresAt = null;
      let directLinkValidityDays = null;
      if (rawValidity === null || rawValidity === 0 || rawValidity === "unlimited") {
        expiresAtMs = null;
        directLinkExpiresAt = null;
        directLinkValidityDays = null;
      } else {
        const parsedDays = rawValidity === void 0 ? 30 : Number(rawValidity);
        if (!Number.isFinite(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
          res.status(400).json({
            error: "Periodo de validez inv\xE1lido. Indica entre 1 y 3650 d\xEDas o selecciona acceso sin caducidad."
          });
          return;
        }
        const wholeDays = Math.round(parsedDays);
        directLinkValidityDays = wholeDays;
        expiresAtMs = Date.now() + wholeDays * 24 * 60 * 60 * 1e3;
        directLinkExpiresAt = new Date(expiresAtMs).toISOString();
      }
      const tokenId = crypto.randomBytes(12).toString("hex");
      const directLinkActivatedAt = (/* @__PURE__ */ new Date()).toISOString();
      const updatedUsers = users.map(
        (u, idx) => idx === targetIndex ? {
          ...u,
          directLinkTokenId: tokenId,
          directLinkActivatedAt,
          directLinkValidityDays,
          directLinkExpiresAt
        } : u
      );
      writeUsers(updatedUsers, { allowDirectLinkMutation: true });
      const token = generateDirectLinkToken(targetUser.id, tokenId, expiresAtMs);
      res.json({
        ok: true,
        userId: targetUser.id,
        token,
        tokenId,
        activatedAt: directLinkActivatedAt,
        validityDays: directLinkValidityDays,
        expiresAt: directLinkExpiresAt
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo generar el enlace directo.";
      res.status(500).json({ error: msg });
    }
  });
  app.delete("/api/auth/users/:id/direct-link", requireAuth, requireAdmin, (req, res) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: "Identificador de usuario inv\xE1lido." });
        return;
      }
      const users = readUsers();
      const targetIndex = users.findIndex((u) => u.id === targetUserId);
      if (targetIndex === -1) {
        res.status(404).json({ error: "Usuario no encontrado." });
        return;
      }
      const updatedUsers = users.map((u, idx) => {
        if (idx !== targetIndex) return u;
        const {
          directLinkTokenId: _t,
          directLinkActivatedAt: _a,
          directLinkValidityDays: _v,
          directLinkExpiresAt: _e,
          ...rest
        } = u;
        return rest;
      });
      writeUsers(updatedUsers, { allowDirectLinkMutation: true });
      res.json({ ok: true, userId: targetUserId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo revocar el enlace directo.";
      res.status(500).json({ error: msg });
    }
  });
  app.post("/api/auth/sync-clients", requireAuth, requireAdmin, (req, res) => {
    const bodyClients = req.body?.clients;
    if (Array.isArray(bodyClients)) {
      const prevClients = readClients();
      const persistedClients = syncClientLogosToDisk(bodyClients, prevClients);
      writeClients(persistedClients);
      res.json({ ok: true, count: persistedClients.length });
      return;
    }
    res.status(400).json({ error: "Formato de lista de clientes inv\xE1lido." });
  });
  app.get("/api/portal-data", requireAuth, (req, res) => {
    try {
      const authUser = req.authUser;
      const allClients = resolveClientsWithDiskLogos(readClients());
      const allUsers = readUsers().map((u) => {
        const { password: _p, passwordHash: _h, ...safeUser } = u;
        return safeUser;
      });
      const portalData = readPortalData();
      if (authUser.role === "admin") {
        res.json({
          ok: true,
          isInitialDefaultSeed: Boolean(portalData.seededFromDefaults),
          updatedAt: portalData.updatedAt,
          clients: allClients,
          users: allUsers,
          quarries: portalData.quarries,
          zones: portalData.zones,
          surveys: portalData.surveys,
          stockpiles: portalData.stockpiles
        });
        return;
      }
      const scopedClientId = authUser.clientId;
      const scopedClients = scopedClientId ? allClients.filter((c) => c.id === scopedClientId) : [];
      const scopedUsers = allUsers.filter((u) => u.id === authUser.userId || scopedClientId && u.clientId === scopedClientId).map((u) => {
        const { directLinkTokenId: _t, ...publicClientUser } = u;
        return publicClientUser;
      });
      const scopedQuarries = scopedClientId ? portalData.quarries.filter((q) => q.clientId === scopedClientId) : [];
      const quarryIds = new Set(scopedQuarries.map((q) => q.id));
      const scopedZones = portalData.zones.filter((z) => quarryIds.has(z.quarryId));
      const zoneIds = new Set(scopedZones.map((z) => z.id));
      const scopedSurveys = portalData.surveys.filter((s) => surveyIntersectsZones(s, zoneIds));
      const surveyIds = new Set(scopedSurveys.map((s) => s.id));
      const scopedStockpiles = portalData.stockpiles.filter((st) => surveyIds.has(st.surveyId));
      res.json({
        ok: true,
        isInitialDefaultSeed: false,
        updatedAt: portalData.updatedAt,
        clients: scopedClients,
        users: scopedUsers,
        quarries: scopedQuarries,
        zones: scopedZones,
        surveys: scopedSurveys,
        stockpiles: scopedStockpiles
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudieron leer los datos del servidor.";
      res.status(500).json({ error: msg });
    }
  });
  app.post("/api/portal-data/sync", requireAuth, requireAdmin, (req, res) => {
    try {
      const body = req.body || {};
      if (body.clients !== void 0) {
        if (!Array.isArray(body.clients)) {
          res.status(400).json({ error: "Formato de clientes inv\xE1lido." });
          return;
        }
        const prevClients = readClients();
        const persistedClients = syncClientLogosToDisk(body.clients, prevClients);
        writeClients(persistedClients);
      }
      if (body.users !== void 0) {
        if (!Array.isArray(body.users)) {
          res.status(400).json({ error: "Formato de usuarios inv\xE1lido." });
          return;
        }
        writeUsers(body.users);
      }
      const currentPortal = readPortalData();
      const hasEntityUpdates = body.quarries !== void 0 || body.zones !== void 0 || body.surveys !== void 0 || body.stockpiles !== void 0;
      if (body.quarries !== void 0 && !Array.isArray(body.quarries) || body.zones !== void 0 && !Array.isArray(body.zones) || body.surveys !== void 0 && !Array.isArray(body.surveys) || body.stockpiles !== void 0 && !Array.isArray(body.stockpiles)) {
        res.status(400).json({ error: "Formato de datos de explotaciones o vuelos inv\xE1lido." });
        return;
      }
      const normalizedSurveys = body.surveys?.map((s) => {
        const ids = normalizeSurveyZoneIds(s.zoneIds, s.zoneId);
        return {
          ...s,
          zoneId: ids[0] ?? s.zoneId,
          zoneIds: ids
        };
      });
      const saved = hasEntityUpdates ? writePortalData({
        quarries: body.quarries ?? currentPortal.quarries,
        zones: body.zones ?? currentPortal.zones,
        surveys: normalizedSurveys ?? currentPortal.surveys,
        stockpiles: body.stockpiles ?? currentPortal.stockpiles
      }) : writePortalData({
        quarries: currentPortal.quarries,
        zones: currentPortal.zones,
        surveys: currentPortal.surveys,
        stockpiles: currentPortal.stockpiles
      });
      res.json({
        ok: true,
        updatedAt: saved.updatedAt
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudieron guardar los datos en el servidor.";
      res.status(500).json({ error: msg });
    }
  });
  app.patch("/api/stockpiles/:id/material", requireAuth, (req, res) => {
    try {
      const stockpileId = Number(req.params.id);
      if (!Number.isInteger(stockpileId) || stockpileId <= 0) {
        res.status(400).json({ error: "ID de acopio inv\xE1lido." });
        return;
      }
      const authUser = req.authUser;
      const portalData = readPortalData();
      const idx = portalData.stockpiles.findIndex((st) => st.id === stockpileId);
      if (idx === -1) {
        res.status(404).json({ error: "Acopio no encontrado." });
        return;
      }
      const current = portalData.stockpiles[idx];
      if (authUser.role !== "admin") {
        const scopedClientId = authUser.clientId;
        if (!scopedClientId || !Number.isInteger(scopedClientId) || scopedClientId <= 0) {
          res.status(403).json({ error: "No tienes permiso para modificar este acopio." });
          return;
        }
        const scopedQuarryIds = new Set(
          portalData.quarries.filter((q) => q.clientId === scopedClientId).map((q) => q.id)
        );
        const scopedZoneIds = new Set(
          portalData.zones.filter((z) => scopedQuarryIds.has(z.quarryId)).map((z) => z.id)
        );
        const ownerSurvey = portalData.surveys.find((s) => s.id === current.surveyId);
        const hasSurveyAccess = Boolean(ownerSurvey && surveyIntersectsZones(ownerSurvey, scopedZoneIds));
        const hasZoneAccess = current.zoneId === void 0 || current.zoneId === null || scopedZoneIds.has(current.zoneId);
        if (!hasSurveyAccess || !hasZoneAccess) {
          res.status(403).json({ error: "No tienes permiso para modificar este acopio." });
          return;
        }
      }
      const body = req.body || {};
      const hasMaterial = body.material !== void 0;
      const hasDensity = body.densityTonM3 !== void 0;
      const hasCost = Object.prototype.hasOwnProperty.call(body, "costPerTonEur");
      if (!hasMaterial && !hasDensity && !hasCost) {
        res.status(400).json({ error: "Debes indicar al menos un campo v\xE1lido para actualizar." });
        return;
      }
      let nextMaterial = current.material;
      if (hasMaterial) {
        if (typeof body.material !== "string") {
          res.status(400).json({ error: "El nombre del material debe ser texto." });
          return;
        }
        const cleaned = body.material.trim().slice(0, 160);
        if (!cleaned) {
          res.status(400).json({ error: "El nombre del material no puede estar vac\xEDo." });
          return;
        }
        nextMaterial = cleaned;
      }
      let nextDensity = Math.max(0.1, Number(current.densityTonM3 ?? 1.68));
      if (hasDensity) {
        const parsedDensity = Number(body.densityTonM3);
        if (!Number.isFinite(parsedDensity) || parsedDensity < 0.1 || parsedDensity > 10) {
          res.status(400).json({ error: "La densidad debe estar entre 0,10 y 10,00 t/m\xB3." });
          return;
        }
        nextDensity = Math.round(parsedDensity * 100) / 100;
      }
      let nextCostPerTonEur = current.costPerTonEur;
      if (hasCost) {
        if (body.costPerTonEur === null || body.costPerTonEur === "") {
          nextCostPerTonEur = void 0;
        } else {
          const parsedCost = Number(body.costPerTonEur);
          if (!Number.isFinite(parsedCost) || parsedCost < 0 || parsedCost > 1e6) {
            res.status(400).json({ error: "El coste por tonelada debe ser un n\xFAmero v\xE1lido >= 0." });
            return;
          }
          nextCostPerTonEur = Math.round(parsedCost * 100) / 100;
        }
      }
      const nextNet = (Number(current.fillVolumeM3) || 0) - (Number(current.cutVolumeM3) || 0);
      const nextTonnage = Math.round(Math.abs(nextNet) * nextDensity * 10) / 10;
      const updatedStockpile = {
        ...current,
        material: nextMaterial,
        densityTonM3: nextDensity,
        netVolumeM3: nextNet,
        tonnageEst: nextTonnage
      };
      if (nextCostPerTonEur !== void 0) {
        updatedStockpile.costPerTonEur = nextCostPerTonEur;
      } else {
        delete updatedStockpile.costPerTonEur;
      }
      const nextStockpiles = [...portalData.stockpiles];
      nextStockpiles[idx] = updatedStockpile;
      const childStockpiles = nextStockpiles.filter((st) => st.surveyId === current.surveyId);
      const totalFill = Math.round(childStockpiles.reduce((acc, st) => acc + st.fillVolumeM3, 0) * 10) / 10;
      const totalCut = Math.round(childStockpiles.reduce((acc, st) => acc + st.cutVolumeM3, 0) * 10) / 10;
      const totalNet = Math.round((totalFill - totalCut) * 10) / 10;
      const totalTons = Math.round(childStockpiles.reduce((acc, st) => acc + st.tonnageEst, 0) * 10) / 10;
      const nextSurveys = portalData.surveys.map(
        (s) => s.id === current.surveyId ? {
          ...s,
          fillVolumeM3: totalFill,
          cutVolumeM3: totalCut,
          netVolumeM3: totalNet,
          tonnageEst: totalTons
        } : s
      );
      const saved = writePortalData({
        quarries: portalData.quarries,
        zones: portalData.zones,
        surveys: nextSurveys,
        stockpiles: nextStockpiles
      });
      res.json({
        ok: true,
        stockpile: updatedStockpile,
        updatedAt: saved.updatedAt
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo actualizar el material del acopio.";
      res.status(500).json({ error: msg });
    }
  });
  const readMaterialsStore = () => {
    ensureStorageDirectories();
    if (!fs2.existsSync(MATERIALS_FILE_PATH)) {
      return { byClient: {}, defaultList: null };
    }
    const parsed = readJsonFileCached(MATERIALS_FILE_PATH, () => null);
    if (Array.isArray(parsed)) {
      return { byClient: {}, defaultList: [...parsed] };
    }
    if (parsed && typeof parsed === "object") {
      const obj = parsed;
      const byClient = {};
      if (obj.byClient && typeof obj.byClient === "object" && !Array.isArray(obj.byClient)) {
        for (const [k, val] of Object.entries(obj.byClient)) {
          const cid = Number(k);
          if (Number.isInteger(cid) && cid > 0 && Array.isArray(val)) {
            byClient[String(cid)] = val;
          }
        }
      }
      return {
        byClient,
        defaultList: Array.isArray(obj.defaultList) ? [...obj.defaultList] : null
      };
    }
    return { byClient: {}, defaultList: null };
  };
  const writeMaterialsStore = (store) => {
    writeJsonFileAtomicSync(MATERIALS_FILE_PATH, store);
  };
  app.get("/api/materials", requireAuth, (req, res) => {
    const authUser = req.authUser;
    const store = readMaterialsStore();
    if (authUser.role === "admin") {
      const requestedCid = req.query?.clientId ? Number(req.query.clientId) : NaN;
      if (Number.isInteger(requestedCid) && requestedCid > 0) {
        const list = store.byClient[String(requestedCid)] ?? null;
        res.json({
          clientId: requestedCid,
          materials: list,
          clientMaterials: store.byClient
        });
        return;
      }
      res.json({
        clientMaterials: store.byClient,
        materials: store.defaultList
      });
      return;
    }
    const clientCid = authUser.clientId;
    if (clientCid && Number.isInteger(clientCid) && clientCid > 0) {
      const list = store.byClient[String(clientCid)] ?? null;
      res.json({
        clientId: clientCid,
        clientMaterials: list ? { [String(clientCid)]: list } : {},
        materials: list ?? store.defaultList
      });
      return;
    }
    res.json({ clientMaterials: {}, materials: store.defaultList });
  });
  app.post("/api/materials/sync", requireAuth, requireAdmin, (req, res) => {
    const body = req.body || {};
    try {
      const store = readMaterialsStore();
      if (body.deleteClientId !== void 0) {
        const delCid = Number(body.deleteClientId);
        if (Number.isInteger(delCid) && delCid > 0) {
          delete store.byClient[String(delCid)];
          writeMaterialsStore(store);
          res.json({ ok: true, deletedClientId: delCid });
          return;
        }
      }
      if (body.clientId !== void 0 && Array.isArray(body.materials)) {
        const cid = Number(body.clientId);
        if (!Number.isInteger(cid) || cid <= 0) {
          res.status(400).json({ error: "Identificador de cliente inv\xE1lido." });
          return;
        }
        store.byClient[String(cid)] = body.materials;
        writeMaterialsStore(store);
        res.json({ ok: true, clientId: cid, count: body.materials.length });
        return;
      }
      if (body.clientMaterials && typeof body.clientMaterials === "object" && !Array.isArray(body.clientMaterials)) {
        for (const [k, val] of Object.entries(body.clientMaterials)) {
          const cid = Number(k);
          if (Number.isInteger(cid) && cid > 0 && Array.isArray(val)) {
            store.byClient[String(cid)] = val;
          }
        }
        writeMaterialsStore(store);
        res.json({ ok: true, clientCount: Object.keys(store.byClient).length });
        return;
      }
      if (Array.isArray(body.materials)) {
        store.defaultList = body.materials;
        writeMaterialsStore(store);
        res.json({ ok: true, count: body.materials.length });
        return;
      }
      res.status(400).json({ error: "Formato de lista de materiales inv\xE1lido." });
    } catch {
      res.status(500).json({ error: "No se pudo guardar el cat\xE1logo de materiales en el servidor." });
    }
  });
  app.post("/api/clients/ensure-folder", requireAuth, requireAdmin, (req, res) => {
    try {
      const body = req.body || {};
      const { clientFolder, created } = ensureClientDirectoryOnDisk(
        body.clientCode,
        body.clientName,
        body.clientFolder
      );
      res.json({
        ok: true,
        created,
        clientFolder,
        relativePath: `storage/${clientFolder}`
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo crear la carpeta del cliente.";
      res.status(400).json({ error: msg });
    }
  });
  app.post("/api/clients/sync-folders", requireAuth, requireAdmin, (req, res) => {
    try {
      const body = req.body || {};
      const inputClients = Array.isArray(body.clients) ? body.clients : [];
      const results = inputClients.map((c) => {
        const ensured = ensureClientDirectoryOnDisk(c.code, c.name);
        return {
          clientFolder: ensured.clientFolder,
          relativePath: `storage/${ensured.clientFolder}`,
          created: ensured.created
        };
      });
      res.json({ ok: true, folders: results });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudieron sincronizar las carpetas.";
      res.status(400).json({ error: msg });
    }
  });
  app.post(
    "/api/clients/:id/logo",
    requireAuth,
    requireAdmin,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            res.status(413).json({
              error: "El logo supera el l\xEDmite m\xE1ximo permitido.",
              code: "FILE_TOO_LARGE"
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir el logo (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando la imagen del logo.";
        res.status(500).json({ error: msg, code: "UPLOAD_MIDDLEWARE_ERROR" });
      });
    },
    (req, res) => {
      const clientId = Number(req.params.id);
      const uploadedFile = req.file;
      if (!Number.isInteger(clientId) || clientId <= 0) {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: "ID de cliente inv\xE1lido." });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({ error: "Debes seleccionar una imagen de logo para subir." });
        return;
      }
      try {
        const body = req.body || {};
        const originalName = sanitizeFileName(uploadedFile.originalname || `logo_${clientId}.png`);
        const ext = path2.extname(originalName).toLowerCase();
        if (!ALLOWED_CLIENT_LOGO_EXTENSIONS.has(ext)) {
          res.status(400).json({
            error: `Formato "${ext || "desconocido"}" no admitido. Solo se permiten im\xE1genes PNG, JPG, JPEG, WebP o SVG.`,
            code: "FORBIDDEN_FILE_TYPE"
          });
          return;
        }
        const stat = fs2.statSync(uploadedFile.path);
        if (ext === ".svg" && stat.size > MAX_CLIENT_LOGO_SVG_BYTES) {
          res.status(413).json({
            error: "El logo SVG supera los 300 KB permitidos.",
            code: "FILE_TOO_LARGE"
          });
          return;
        }
        if (ext !== ".svg" && stat.size > MAX_CLIENT_LOGO_RASTER_BYTES) {
          res.status(413).json({
            error: "La imagen del logo supera el l\xEDmite m\xE1ximo de 5 MB.",
            code: "FILE_TOO_LARGE"
          });
          return;
        }
        if (ext === ".svg") {
          const svgBuf = fs2.readFileSync(uploadedFile.path);
          if (!isSvgBufferSafe(svgBuf)) {
            res.status(400).json({
              error: "El archivo SVG contiene scripts o atributos no permitidos.",
              code: "UNSAFE_SVG"
            });
            return;
          }
        }
        const allClients = readClients();
        const existingClient = allClients.find((c) => c.id === clientId);
        const clientCode = (body.clientCode || existingClient?.code || `C${100 + clientId}`).trim();
        const clientName = (body.clientName || existingClient?.name || "Cliente General").trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName
        );
        const targetFileName = `logo${ext}`;
        const finalDestPath = path2.join(clientDir, targetFileName);
        if (!isPathInsideDir(finalDestPath, clientDir) || !isPathInsideDir(finalDestPath, STORAGE_DIR)) {
          throw new Error("Ruta de archivo de logo no v\xE1lida.");
        }
        moveFileSafe(uploadedFile.path, finalDestPath);
        removeClientLogoFilesInDir(clientDir, targetFileName);
        const version = Date.now();
        const logoUrl = `/api/clients/${clientId}/logo?v=${version}`;
        const relativePath = `storage/${clientFolder}/${targetFileName}`;
        if (existingClient) {
          const updatedClients = allClients.map(
            (c) => c.id === clientId ? { ...c, logoUrl } : c
          );
          writeClients(updatedClients);
        }
        res.status(200).json({
          ok: true,
          clientId,
          clientFolder,
          fileName: targetFileName,
          relativePath,
          logoUrl
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error guardando el logo del cliente.";
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) {
          try {
            fs2.unlinkSync(uploadedFile.path);
          } catch {
          }
        }
      }
    }
  );
  app.get("/api/clients/:id/logo", (req, res) => {
    const clientId = Number(req.params.id);
    if (!Number.isInteger(clientId) || clientId <= 0) {
      res.status(400).json({ error: "ID de cliente inv\xE1lido." });
      return;
    }
    const client = readClients().find((c) => c.id === clientId);
    if (!client) {
      res.status(404).json({ error: "Cliente no encontrado." });
      return;
    }
    const found = findClientLogoFileOnDisk(client);
    if (!found || !isPathInsideDir(found.filePath, STORAGE_DIR) || !fs2.existsSync(found.filePath)) {
      res.status(404).json({ error: "El cliente no tiene logo almacenado." });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    res.setHeader(
      "Cache-Control",
      req.query.v ? "public, max-age=3600" : "no-cache"
    );
    res.sendFile(found.filePath);
  });
  app.delete("/api/clients/:id/logo", requireAuth, requireAdmin, (req, res) => {
    const clientId = Number(req.params.id);
    if (!Number.isInteger(clientId) || clientId <= 0) {
      res.status(400).json({ error: "ID de cliente inv\xE1lido." });
      return;
    }
    const allClients = readClients();
    const existingClient = allClients.find((c) => c.id === clientId);
    const queryCode = typeof req.query.clientCode === "string" ? req.query.clientCode : void 0;
    const queryName = typeof req.query.clientName === "string" ? req.query.clientName : void 0;
    const clientCode = existingClient?.code || queryCode;
    const clientName = existingClient?.name || queryName;
    let removedCount = 0;
    if (clientCode || clientName) {
      const clientFolder = buildClientFolderName(clientCode, clientName);
      const clientDir = path2.join(STORAGE_DIR, clientFolder);
      removedCount = removeClientLogoFilesInDir(clientDir);
    }
    if (existingClient && existingClient.logoUrl) {
      const updatedClients = allClients.map((c) => {
        if (c.id !== clientId) return c;
        const { logoUrl: _removed, ...rest } = c;
        return rest;
      });
      writeClients(updatedClients);
    }
    res.json({ ok: true, deleted: removedCount > 0, clientId });
  });
  app.get("/api/deliverables", requireAuth, (req, res) => {
    const user = req.authUser;
    const all = readDeliverablesIndex();
    let deliverables = all;
    if (user.role === "client") {
      deliverables = all.filter(
        (d) => d.clientFolder === user.clientFolder || user.clientCode && d.clientCode?.toLowerCase() === user.clientCode.toLowerCase()
      );
    }
    res.json({
      deliverables,
      clientScope: user.role === "client" ? user.clientFolder : "all",
      rootStructure: "storage/<Codigo>-<Nombre_del_Cliente>/<flightCode>-<Mision>"
    });
  });
  app.get("/api/deliverables/check", requireAuth, (req, res) => {
    const user = req.authUser;
    const clientCode = String(req.query.clientCode || "").trim();
    const clientName = String(req.query.clientName || "Cliente General").trim();
    const explicitFolder = String(req.query.clientFolder || "").trim();
    const rawFlightCode = String(req.query.flightCode || "").trim();
    const rawFlightNotes = String(req.query.flightNotes || "").trim();
    const rawFileName = String(req.query.fileName || "").trim();
    if (!rawFileName) {
      res.json({ exists: false });
      return;
    }
    let clientFolder = explicitFolder ? sanitizeFolderSegment(explicitFolder) : buildClientFolderName(clientCode, clientName);
    if (user.role === "client") {
      if (user.clientFolder && clientFolder !== user.clientFolder) {
        res.status(403).json({ error: "No tienes permiso para consultar carpetas de otros clientes." });
        return;
      }
      clientFolder = user.clientFolder || clientFolder;
    }
    const cleanFileName = sanitizeFileName(rawFileName);
    const clientDir = path2.join(STORAGE_DIR, clientFolder);
    let targetDir = clientDir;
    let flightSubFolder;
    if (rawFlightCode) {
      flightSubFolder = buildFlightSubFolderName(rawFlightCode, rawFlightNotes);
      targetDir = path2.join(clientDir, flightSubFolder);
    }
    const targetPath = path2.join(targetDir, cleanFileName);
    if (!isPathInsideDir(targetPath, STORAGE_DIR)) {
      res.status(400).json({ error: "Ruta de archivo no v\xE1lida." });
      return;
    }
    const exists = fs2.existsSync(targetPath);
    const current = exists ? readDeliverablesIndex() : [];
    const existingRecord = exists ? current.find(
      (d) => d.clientFolder === clientFolder && d.flightSubFolder === flightSubFolder && (d.storedFileName || d.fileName) === cleanFileName
    ) || null : null;
    const relPath = flightSubFolder ? `storage/${clientFolder}/${flightSubFolder}/${cleanFileName}` : `storage/${clientFolder}/${cleanFileName}`;
    res.json({
      exists,
      clientCode: sanitizeClientCode(clientCode),
      clientName,
      clientFolder,
      flightSubFolder,
      fileName: cleanFileName,
      relativePath: relPath,
      existingRecord
    });
  });
  function resolveDeliverableUploadParams(user, body, fallbackFileName) {
    const quarryId = Number(body.quarryId);
    if (!Number.isFinite(quarryId) || quarryId <= 0) {
      return {
        ok: false,
        status: 400,
        payload: { error: "Falta seleccionar una explotaci\xF3n v\xE1lida." }
      };
    }
    const surveyIdRaw = body.surveyId !== void 0 && body.surveyId !== "" ? Number(body.surveyId) : void 0;
    const surveyId = surveyIdRaw && Number.isFinite(surveyIdRaw) ? surveyIdRaw : void 0;
    let clientCode = sanitizeClientCode(typeof body.clientCode === "string" ? body.clientCode : void 0);
    const clientName = (typeof body.clientName === "string" ? body.clientName : "Cliente General").trim() || "Cliente General";
    let targetExplicitFolder = typeof body.clientFolder === "string" ? body.clientFolder : void 0;
    if (user.role === "client") {
      if (!user.clientFolder) {
        return {
          ok: false,
          status: 403,
          payload: { error: "Tu usuario no tiene asociada una carpeta de cliente v\xE1lida." }
        };
      }
      targetExplicitFolder = user.clientFolder;
      clientCode = user.clientCode || clientCode;
    }
    const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
      clientCode,
      clientName,
      targetExplicitFolder
    );
    const rawFlightCode = (typeof body.flightCode === "string" ? body.flightCode.trim() : "") || (surveyId ? `VUE-${surveyId}` : "GENERAL");
    const rawFlightNotes = (typeof body.flightNotes === "string" ? body.flightNotes.trim() : "") || "Vuelo";
    const { flightSubFolder, flightDir } = ensureFlightSubDirectory(clientDir, rawFlightCode, rawFlightNotes);
    const requestedFileName = (typeof body.fileName === "string" ? body.fileName.trim() : "") || fallbackFileName;
    const finalFileName = sanitizeFileName(requestedFileName);
    const ext = path2.extname(finalFileName).toLowerCase();
    if (!ALLOWED_DELIVERABLE_EXTENSIONS.has(ext)) {
      return {
        ok: false,
        status: 400,
        payload: {
          error: `Extensi\xF3n de archivo "${ext}" no permitida por seguridad. Solo se admiten formatos fotogram\xE9tricos, nubes de puntos, mallas 3D, ortofotos, CAD y reportes.`,
          code: "FORBIDDEN_FILE_TYPE"
        }
      };
    }
    const finalDestPath = path2.join(flightDir, finalFileName);
    if (!isPathInsideDir(finalDestPath, flightDir)) {
      return {
        ok: false,
        status: 400,
        payload: { error: "Nombre de archivo no v\xE1lido." }
      };
    }
    const overwrite = body.overwrite === true || body.overwrite === "true";
    const title = ((typeof body.title === "string" ? body.title : "") || finalFileName).trim();
    const category = ((typeof body.category === "string" ? body.category : "") || "pdf_report").trim();
    const crs = ((typeof body.crs === "string" ? body.crs : "") || "ETRS89 / UTM zone 30N (EPSG:25830)").trim();
    return {
      ok: true,
      data: {
        quarryId,
        surveyId,
        clientCode,
        clientName,
        clientFolder,
        flightSubFolder,
        flightDir,
        finalFileName,
        finalDestPath,
        title,
        category,
        crs,
        overwrite
      }
    };
  }
  function registerDeliverableOnDisk(meta, expectedSize) {
    if (!fs2.existsSync(meta.finalDestPath)) {
      throw new Error("El archivo no se encontr\xF3 en el servidor tras finalizar la escritura.");
    }
    const finalStat = fs2.statSync(meta.finalDestPath);
    if (!finalStat.isFile() || expectedSize > 0 && finalStat.size !== expectedSize) {
      throw new Error("Error de integridad: el tama\xF1o almacenado no coincide con el archivo subido.");
    }
    const current = readDeliverablesIndex();
    const existingIdx = current.findIndex(
      (d) => d.clientFolder === meta.clientFolder && d.flightSubFolder === meta.flightSubFolder && (d.storedFileName || d.fileName) === meta.finalFileName
    );
    const relativePath = `storage/${meta.clientFolder}/${meta.flightSubFolder}/${meta.finalFileName}`;
    const shareUrl = `/files/${encodeURIComponent(meta.clientFolder)}/${encodeURIComponent(meta.flightSubFolder)}/${encodeURIComponent(meta.finalFileName)}`;
    const nextId = existingIdx >= 0 ? current[existingIdx].id : current.length > 0 ? Math.max(1e3, ...current.map((d) => Number(d.id) || 0)) + 1 : 1001;
    const downloadUrl = `/api/deliverables/${nextId}/download`;
    const record = {
      id: nextId,
      quarryId: meta.quarryId,
      surveyId: meta.surveyId,
      clientCode: meta.clientCode,
      clientName: meta.clientName,
      clientFolder: meta.clientFolder,
      flightSubFolder: meta.flightSubFolder,
      title: meta.title,
      category: meta.category,
      fileUrl: downloadUrl,
      shareUrl,
      relativePath,
      fileName: meta.finalFileName,
      storedFileName: meta.finalFileName,
      fileSize: formatFileSize(finalStat.size),
      crs: meta.crs,
      uploadDate: (/* @__PURE__ */ new Date()).toISOString().slice(0, 10),
      hasPhysicalFile: true,
      isServerStored: true,
      createdAt: (/* @__PURE__ */ new Date()).toISOString()
    };
    if (existingIdx >= 0) {
      current.splice(existingIdx, 1);
    }
    current.unshift(record);
    writeDeliverablesIndex(current);
    return { bytesStored: finalStat.size, record };
  }
  app.post(
    "/api/deliverables/upload",
    requireAuth,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            res.status(413).json({
              error: "El archivo supera el l\xEDmite m\xE1ximo permitido (2 GB).",
              code: "FILE_TOO_LARGE"
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir el archivo (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando la subida del archivo.";
        res.status(500).json({ error: msg, code: "UPLOAD_MIDDLEWARE_ERROR" });
      });
    },
    (req, res) => {
      const user = req.authUser;
      const uploadedFile = req.file;
      if (!uploadedFile) {
        res.status(400).json({ error: "Debes seleccionar un archivo real para subir." });
        return;
      }
      try {
        const body = req.body;
        const resolved = resolveDeliverableUploadParams(user, body, uploadedFile.originalname);
        if (!resolved.ok) {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(resolved.status).json(resolved.payload);
          return;
        }
        const meta = resolved.data;
        const alreadyExists = fs2.existsSync(meta.finalDestPath);
        if (alreadyExists && !meta.overwrite) {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(409).json({
            error: `El archivo "${meta.finalFileName}" ya existe en storage/${meta.clientFolder}/${meta.flightSubFolder}/. Confirma si deseas sobrescribirlo.`,
            code: "FILE_EXISTS",
            exists: true,
            fileName: meta.finalFileName,
            relativePath: `storage/${meta.clientFolder}/${meta.flightSubFolder}/${meta.finalFileName}`
          });
          return;
        }
        moveFileSafe(uploadedFile.path, meta.finalDestPath);
        const { bytesStored, record } = registerDeliverableOnDisk(meta, uploadedFile.size);
        res.status(alreadyExists ? 200 : 201).json({
          verified: true,
          bytesStored,
          deliverable: record,
          overwritten: alreadyExists
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error guardando el archivo en el servidor.";
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) {
          try {
            fs2.unlinkSync(uploadedFile.path);
          } catch {
          }
        }
      }
    }
  );
  const CHUNK_SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  app.post("/api/deliverables/upload-chunk/init", requireAuth, (req, res) => {
    const user = req.authUser;
    try {
      ensureStorageDirectories();
      const body = req.body || {};
      const totalSize = Number(body.totalSize);
      const totalChunks = Number(body.totalChunks);
      if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_DELIVERABLE_BYTES) {
        res.status(400).json({
          error: "Tama\xF1o de archivo no v\xE1lido (debe ser entre 1 byte y 2 GB)."
        });
        return;
      }
      if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 1024) {
        res.status(400).json({ error: "N\xFAmero de bloques de subida no v\xE1lido." });
        return;
      }
      const fallbackName = typeof body.fileName === "string" ? body.fileName : `entregable_${Date.now()}`;
      const resolved = resolveDeliverableUploadParams(user, body, fallbackName);
      if (!resolved.ok) {
        res.status(resolved.status).json(resolved.payload);
        return;
      }
      const meta = resolved.data;
      const alreadyExists = fs2.existsSync(meta.finalDestPath);
      if (alreadyExists && !meta.overwrite) {
        res.status(409).json({
          error: `El archivo "${meta.finalFileName}" ya existe en storage/${meta.clientFolder}/${meta.flightSubFolder}/. Confirma si deseas sobrescribirlo.`,
          code: "FILE_EXISTS",
          exists: true,
          fileName: meta.finalFileName,
          relativePath: `storage/${meta.clientFolder}/${meta.flightSubFolder}/${meta.finalFileName}`
        });
        return;
      }
      const uploadId = crypto.randomUUID();
      const sessionDir = path2.join(TMP_CHUNKS_DIR, uploadId);
      if (!isPathInsideDir(sessionDir, TMP_CHUNKS_DIR)) {
        res.status(400).json({ error: "Identificador de sesi\xF3n de subida no v\xE1lido." });
        return;
      }
      fs2.mkdirSync(sessionDir, { recursive: true });
      const sessionMeta = {
        ...meta,
        uploadId,
        ownerId: user.userId,
        ownerEmail: user.email || user.username || `user_${user.userId}`,
        ownerRole: user.role,
        totalSize,
        totalChunks,
        createdAt: (/* @__PURE__ */ new Date()).toISOString()
      };
      fs2.writeFileSync(path2.join(sessionDir, "meta.json"), JSON.stringify(sessionMeta), "utf-8");
      res.json({
        uploadId,
        chunkSize: CHUNK_UPLOAD_PART_BYTES
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "No se pudo iniciar la subida por bloques.";
      res.status(500).json({ error: msg });
    }
  });
  app.post(
    "/api/deliverables/upload-chunk/:uploadId",
    requireAuth,
    (req, res, next) => {
      uploadChunk.single("chunk")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          res.status(err.code === "LIMIT_FILE_SIZE" ? 413 : 400).json({
            error: `Error al recibir bloque (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando el bloque.";
        res.status(500).json({ error: msg });
      });
    },
    (req, res) => {
      const user = req.authUser;
      const chunkFile = req.file;
      const uploadId = String(req.params.uploadId || "").trim();
      const cleanupTemp = () => {
        if (chunkFile && fs2.existsSync(chunkFile.path)) {
          try {
            fs2.unlinkSync(chunkFile.path);
          } catch {
          }
        }
      };
      if (!CHUNK_SESSION_UUID_RE.test(uploadId)) {
        cleanupTemp();
        res.status(400).json({ error: "ID de subida por bloques inv\xE1lido." });
        return;
      }
      if (!chunkFile) {
        res.status(400).json({ error: "Falta el bloque binario del archivo." });
        return;
      }
      try {
        const sessionDir = path2.join(TMP_CHUNKS_DIR, uploadId);
        const metaPath = path2.join(sessionDir, "meta.json");
        if (!isPathInsideDir(sessionDir, TMP_CHUNKS_DIR) || !fs2.existsSync(metaPath)) {
          cleanupTemp();
          res.status(404).json({ error: "Sesi\xF3n de subida no encontrada o caducada." });
          return;
        }
        const sessionMeta = JSON.parse(fs2.readFileSync(metaPath, "utf-8"));
        const userOwnerKey = user.email || user.username || `user_${user.userId}`;
        const isChunkOwner = sessionMeta.ownerId !== void 0 ? sessionMeta.ownerId === user.userId : sessionMeta.ownerEmail === userOwnerKey;
        if (user.role !== "admin" && !isChunkOwner) {
          cleanupTemp();
          res.status(403).json({ error: "No tienes permiso para escribir en esta subida." });
          return;
        }
        const chunkIndex = Number(req.body?.chunkIndex);
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= sessionMeta.totalChunks) {
          cleanupTemp();
          res.status(400).json({ error: "\xCDndice de bloque fuera de rango." });
          return;
        }
        const partPath = path2.join(sessionDir, `part_${String(chunkIndex).padStart(5, "0")}.bin`);
        if (!isPathInsideDir(partPath, sessionDir)) {
          cleanupTemp();
          res.status(400).json({ error: "Ruta de bloque inv\xE1lida." });
          return;
        }
        moveFileSafe(chunkFile.path, partPath);
        res.json({ ok: true, chunkIndex, bytesReceived: chunkFile.size });
      } catch (err) {
        cleanupTemp();
        const msg = err instanceof Error ? err.message : "Error guardando bloque en el servidor.";
        res.status(500).json({ error: msg });
      }
    }
  );
  app.post("/api/deliverables/upload-chunk/:uploadId/complete", requireAuth, (req, res) => {
    const user = req.authUser;
    const uploadId = String(req.params.uploadId || "").trim();
    if (!CHUNK_SESSION_UUID_RE.test(uploadId)) {
      res.status(400).json({ error: "ID de subida por bloques inv\xE1lido." });
      return;
    }
    const sessionDir = path2.join(TMP_CHUNKS_DIR, uploadId);
    const metaPath = path2.join(sessionDir, "meta.json");
    if (!isPathInsideDir(sessionDir, TMP_CHUNKS_DIR) || !fs2.existsSync(metaPath)) {
      res.status(404).json({ error: "Sesi\xF3n de subida no encontrada o caducada." });
      return;
    }
    let shouldCleanup = false;
    try {
      const sessionMeta = JSON.parse(fs2.readFileSync(metaPath, "utf-8"));
      const userOwnerKey = user.email || user.username || `user_${user.userId}`;
      const isChunkOwner = sessionMeta.ownerId !== void 0 ? sessionMeta.ownerId === user.userId : sessionMeta.ownerEmail === userOwnerKey;
      if (user.role !== "admin" && !isChunkOwner) {
        res.status(403).json({ error: "No tienes permiso para finalizar esta subida." });
        return;
      }
      shouldCleanup = true;
      if (!isPathInsideDir(sessionMeta.finalDestPath, sessionMeta.flightDir)) {
        res.status(400).json({ error: "Ruta de destino inv\xE1lida." });
        return;
      }
      fs2.mkdirSync(sessionMeta.flightDir, { recursive: true });
      const alreadyExists = fs2.existsSync(sessionMeta.finalDestPath);
      if (alreadyExists && !sessionMeta.overwrite) {
        res.status(409).json({
          error: `El archivo "${sessionMeta.finalFileName}" ya existe en storage/${sessionMeta.clientFolder}/${sessionMeta.flightSubFolder}/. Confirma si deseas sobrescribirlo.`,
          code: "FILE_EXISTS",
          exists: true,
          fileName: sessionMeta.finalFileName,
          relativePath: `storage/${sessionMeta.clientFolder}/${sessionMeta.flightSubFolder}/${sessionMeta.finalFileName}`
        });
        return;
      }
      const partPaths = [];
      for (let i = 0; i < sessionMeta.totalChunks; i++) {
        const p = path2.join(sessionDir, `part_${String(i).padStart(5, "0")}.bin`);
        if (!isPathInsideDir(p, sessionDir) || !fs2.existsSync(p)) {
          res.status(400).json({
            error: `Falta el bloque ${i + 1} de ${sessionMeta.totalChunks}. Vuelve a intentar la subida.`
          });
          return;
        }
        partPaths.push(p);
      }
      const assembledPath = path2.join(sessionDir, "assembled.tmp");
      const copyBuf = Buffer.allocUnsafe(1024 * 1024);
      const outFd = fs2.openSync(assembledPath, "w");
      try {
        for (const p of partPaths) {
          const inFd = fs2.openSync(p, "r");
          try {
            let bytesRead = 0;
            while ((bytesRead = fs2.readSync(inFd, copyBuf, 0, copyBuf.length, null)) > 0) {
              fs2.writeSync(outFd, copyBuf, 0, bytesRead);
            }
          } finally {
            fs2.closeSync(inFd);
          }
        }
      } finally {
        fs2.closeSync(outFd);
      }
      const assembledStat = fs2.statSync(assembledPath);
      if (assembledStat.size !== sessionMeta.totalSize) {
        throw new Error(
          `Error de integridad al ensamblar el archivo (${assembledStat.size} vs ${sessionMeta.totalSize} bytes).`
        );
      }
      moveFileSafe(assembledPath, sessionMeta.finalDestPath);
      const { bytesStored, record } = registerDeliverableOnDisk(
        sessionMeta,
        sessionMeta.totalSize
      );
      res.status(alreadyExists ? 200 : 201).json({
        verified: true,
        bytesStored,
        deliverable: record,
        overwritten: alreadyExists
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error ensamblando el archivo en el servidor.";
      res.status(500).json({ error: msg });
    } finally {
      if (shouldCleanup && isPathInsideDir(sessionDir, TMP_CHUNKS_DIR)) {
        try {
          fs2.rmSync(sessionDir, { recursive: true, force: true });
        } catch {
        }
      }
    }
  });
  app.get("/api/deliverables/:id/verify", requireAuth, (req, res) => {
    const user = req.authUser;
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ verified: false, error: "ID de entregable inv\xE1lido." });
      return;
    }
    const items = readDeliverablesIndex();
    const item = items.find((d) => d.id === id);
    if (!item) {
      res.status(404).json({ verified: false, error: "El entregable no figura en el \xEDndice del servidor." });
      return;
    }
    if (user.role !== "admin" && item.clientFolder !== user.clientFolder) {
      res.status(403).json({ verified: false, error: "Acceso denegado." });
      return;
    }
    const filePath = getDeliverableFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs2.existsSync(filePath)) {
      res.status(404).json({
        verified: false,
        hasPhysicalFile: false,
        error: "El registro existe, pero el archivo f\xEDsico no se encontr\xF3 en el directorio del servidor."
      });
      return;
    }
    const stat = fs2.statSync(filePath);
    res.json({
      verified: stat.isFile(),
      hasPhysicalFile: stat.isFile(),
      bytesStored: stat.size,
      fileName: item.fileName,
      relativePath: item.relativePath,
      deliverable: {
        ...item,
        hasPhysicalFile: stat.isFile(),
        fileSize: formatFileSize(stat.size)
      }
    });
  });
  app.get("/api/deliverables/:id/download", requireAuth, (req, res) => {
    const user = req.authUser;
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "ID de entregable inv\xE1lido." });
      return;
    }
    const items = readDeliverablesIndex();
    const item = items.find((d) => d.id === id);
    if (!item) {
      res.status(404).json({ error: "Entregable no encontrado en el servidor." });
      return;
    }
    if (user.role !== "admin" && item.clientFolder !== user.clientFolder) {
      res.status(403).json({
        error: "Acceso denegado: este archivo pertenece a otra explotaci\xF3n o empresa cliente.",
        code: "FORBIDDEN"
      });
      return;
    }
    const filePath = getDeliverableFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs2.existsSync(filePath)) {
      res.status(404).json({ error: "El archivo f\xEDsico no existe en la carpeta del cliente." });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    const ext = path2.extname(item.fileName).toLowerCase();
    if (req.query.inline === "1" && !DANGEROUS_EXTENSIONS.has(ext)) {
      res.sendFile(filePath);
      return;
    }
    res.download(filePath, item.fileName);
  });
  function serveProtectedFile(req, res, requestedFolder, candidatePaths, fileName, notFoundMsg) {
    const user = getAuthenticatedUser(req);
    if (!user) {
      res.status(401).send("Acceso no autorizado: debes iniciar sesi\xF3n en el portal para acceder a este archivo.");
      return;
    }
    if (user.role !== "admin" && requestedFolder !== user.clientFolder) {
      res.status(403).send("Acceso denegado: no tienes permisos para acceder a los archivos de esta empresa cliente.");
      return;
    }
    const filePath = candidatePaths.find(
      (p) => isPathInsideDir(p, STORAGE_DIR) && fs2.existsSync(p)
    );
    if (!filePath) {
      res.status(404).send(notFoundMsg);
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    const ext = path2.extname(fileName).toLowerCase();
    if (req.query.download === "1" || DANGEROUS_EXTENSIONS.has(ext)) {
      res.download(filePath, fileName);
      return;
    }
    res.sendFile(filePath);
  }
  app.get("/files/vuelos/:clientFolder/:segment/:fileName", (req, res) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || "")));
    const segment = sanitizeFlightSubFolderSegment(safeDecodeUriComponent(String(req.params.segment || "")));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || "")));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path2.join(STORAGE_DIR, requestedFolder, segment, fileName),
        path2.join(STORAGE_DIR, "vuelos", requestedFolder, segment, fileName)
      ],
      fileName,
      "Archivo no encontrado en la subcarpeta de vuelo del cliente."
    );
  });
  app.get("/files/vuelos/:clientFolder/:fileName", (req, res) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || "")));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || "")));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path2.join(STORAGE_DIR, requestedFolder, fileName),
        path2.join(STORAGE_DIR, "vuelos", requestedFolder, fileName)
      ],
      fileName,
      "Archivo no encontrado en la carpeta del cliente."
    );
  });
  app.get("/files/:clientFolder/:flightSubFolder/:fileName", (req, res) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || "")));
    const flightSubFolder = sanitizeFlightSubFolderSegment(safeDecodeUriComponent(String(req.params.flightSubFolder || "")));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || "")));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path2.join(STORAGE_DIR, requestedFolder, flightSubFolder, fileName),
        path2.join(STORAGE_DIR, "vuelos", requestedFolder, flightSubFolder, fileName)
      ],
      fileName,
      "Archivo no encontrado en la subcarpeta de vuelo del cliente."
    );
  });
  app.get("/files/:clientFolder/:fileName", (req, res) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || "")));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || "")));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path2.join(STORAGE_DIR, requestedFolder, fileName),
        path2.join(STORAGE_DIR, "vuelos", requestedFolder, fileName)
      ],
      fileName,
      "Archivo no encontrado en la carpeta del cliente."
    );
  });
  app.delete("/api/deliverables/:id", requireAuth, requireAdmin, (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: "ID inv\xE1lido." });
      return;
    }
    const items = readRawDeliverablesIndex();
    const target = items.find((d) => d.id === id);
    if (!target) {
      res.status(404).json({ error: "Entregable no encontrado." });
      return;
    }
    const remaining = items.filter((d) => d.id !== id);
    writeDeliverablesIndex(remaining);
    const stillReferenced = remaining.some(
      (d) => d.clientFolder === target.clientFolder && d.flightSubFolder === target.flightSubFolder && (d.storedFileName || d.fileName) === (target.storedFileName || target.fileName)
    );
    if (!stillReferenced) {
      for (const candidatePath of getAllDeliverableCandidatePaths(target)) {
        unlinkFileSafe(candidatePath);
      }
      pruneEmptyFlightSubdirIfUnused(target.clientFolder, target.flightSubFolder);
    }
    res.json({ deleted: true, id });
  });
  app.get("/api/stockpiles/photos", requireAuth, (req, res) => {
    const user = req.authUser;
    const all = readStockpilePhotosIndex();
    const photos = user.role === "admin" ? all : all.filter(
      (p) => p.clientFolder === user.clientFolder || user.clientId !== void 0 && p.clientId === user.clientId || user.clientCode && p.clientCode?.toLowerCase() === user.clientCode.toLowerCase()
    );
    res.json({ photos });
  });
  app.post(
    "/api/stockpiles/:id/photo",
    requireAuth,
    requireAdmin,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            res.status(413).json({
              error: "La fotograf\xEDa supera el l\xEDmite m\xE1ximo permitido.",
              code: "FILE_TOO_LARGE"
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir la fotograf\xEDa (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando la fotograf\xEDa.";
        res.status(500).json({ error: msg, code: "UPLOAD_MIDDLEWARE_ERROR" });
      });
    },
    (req, res) => {
      const stockpileId = Number(req.params.id);
      const uploadedFile = req.file;
      if (!Number.isFinite(stockpileId) || stockpileId <= 0) {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: "ID de acopio inv\xE1lido." });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({ error: "Debes seleccionar una fotograf\xEDa para subir." });
        return;
      }
      try {
        const body = req.body || {};
        const originalName = sanitizeFileName(uploadedFile.originalname || `acopio_${stockpileId}.jpg`);
        const rawExt = path2.extname(originalName);
        const ext = rawExt.toLowerCase();
        if (!ALLOWED_PHOTO_EXTENSIONS.has(ext)) {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || "desconocido"}" no admitido. Solo se permiten im\xE1genes JPG, JPEG, PNG o WebP.`,
            code: "FORBIDDEN_FILE_TYPE"
          });
          return;
        }
        const clientIdRaw = body.clientId ? Number(body.clientId) : void 0;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : void 0;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || "Cliente General").trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );
        const surveyIdRaw = body.surveyId ? Number(body.surveyId) : void 0;
        const surveyId = surveyIdRaw && Number.isFinite(surveyIdRaw) ? surveyIdRaw : void 0;
        const rawFlightCode = body.flightCode?.trim() || (surveyId ? `VUE-${surveyId}` : "GENERAL");
        const rawFlightNotes = body.flightNotes?.trim() || "Vuelo";
        const { flightSubFolder, flightDir } = ensureFlightSubDirectory(
          clientDir,
          rawFlightCode,
          rawFlightNotes
        );
        const photosDir = path2.join(flightDir, "imagenes_acopios");
        if (!isPathInsideDir(photosDir, clientDir)) {
          throw new Error("Ruta de carpeta de fotograf\xEDas no v\xE1lida.");
        }
        if (!fs2.existsSync(photosDir)) {
          fs2.mkdirSync(photosDir, { recursive: true });
        }
        const cleanCode = sanitizeFileName(body.stockpileCode || "").replace(/\.(png|jpe?g|webp)$/i, "").trim();
        const cleanName = sanitizeFileName(body.stockpileName || "").replace(/\.(png|jpe?g|webp)$/i, "").trim();
        const safeBaseName = cleanCode && cleanName ? `${cleanCode}_${cleanName}` : cleanCode || cleanName || `acopio_${stockpileId}`;
        const finalExt = rawExt || ext;
        const current = readStockpilePhotosIndex();
        let renamedFileName = sanitizeFileName(`${safeBaseName}${finalExt}`);
        const hasCollisionWithOther = current.some(
          (p) => p.stockpileId !== stockpileId && p.clientFolder === clientFolder && p.flightSubFolder === flightSubFolder && (p.storedFileName || p.fileName).toLowerCase() === renamedFileName.toLowerCase()
        );
        if (hasCollisionWithOther) {
          renamedFileName = sanitizeFileName(`${safeBaseName}_${stockpileId}${finalExt}`);
        }
        const finalDestPath = path2.join(photosDir, renamedFileName);
        if (!isPathInsideDir(finalDestPath, photosDir)) {
          throw new Error("Nombre de archivo de fotograf\xEDa no v\xE1lido.");
        }
        moveFileSafe(uploadedFile.path, finalDestPath);
        const prevIdx = current.findIndex((p) => p.stockpileId === stockpileId);
        if (prevIdx >= 0) {
          const prevRecord = current[prevIdx];
          const prevPath = getStockpilePhotoFilePath(prevRecord);
          if (prevPath !== finalDestPath && isPathInsideDir(prevPath, STORAGE_DIR) && fs2.existsSync(prevPath)) {
            try {
              fs2.unlinkSync(prevPath);
            } catch {
            }
          }
          current.splice(prevIdx, 1);
        }
        const version = Date.now();
        const photoUrl = `/api/stockpiles/${stockpileId}/photo?v=${version}`;
        const relativePath = `storage/${clientFolder}/${flightSubFolder}/imagenes_acopios/${renamedFileName}`;
        const record = {
          stockpileId,
          surveyId,
          clientId,
          clientCode,
          clientName,
          clientFolder,
          flightSubFolder,
          fileName: renamedFileName,
          storedFileName: renamedFileName,
          photoUrl,
          relativePath,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        current.unshift(record);
        writeStockpilePhotosIndex(current);
        res.status(200).json({
          ok: true,
          photoUrl,
          fileName: renamedFileName,
          record
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error guardando la fotograf\xEDa del acopio.";
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) {
          try {
            fs2.unlinkSync(uploadedFile.path);
          } catch {
          }
        }
      }
    }
  );
  app.get("/api/stockpiles/:id/photo", requireAuth, (req, res) => {
    const user = req.authUser;
    const stockpileId = Number(req.params.id);
    if (!Number.isFinite(stockpileId) || stockpileId <= 0) {
      res.status(400).json({ error: "ID de acopio inv\xE1lido." });
      return;
    }
    const items = readStockpilePhotosIndex();
    const item = items.find((p) => p.stockpileId === stockpileId);
    if (!item) {
      res.status(404).json({ error: "Este acopio no tiene fotograf\xEDa registrada en el servidor." });
      return;
    }
    if (user.role !== "admin") {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== void 0 && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: "Acceso denegado: esta fotograf\xEDa pertenece a otro cliente.",
          code: "FORBIDDEN"
        });
        return;
      }
    }
    const filePath = getStockpilePhotoFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs2.existsSync(filePath)) {
      res.status(404).json({ error: "La fotograf\xEDa f\xEDsica no se encontr\xF3 en el servidor." });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    if (req.query.download === "1") {
      res.download(filePath, item.fileName);
      return;
    }
    res.setHeader(
      "Cache-Control",
      req.query.v ? "private, max-age=3600" : "private, max-age=60, must-revalidate"
    );
    res.sendFile(filePath);
  });
  app.delete("/api/stockpiles/:id/photo", requireAuth, requireAdmin, (req, res) => {
    const stockpileId = Number(req.params.id);
    if (!Number.isFinite(stockpileId) || stockpileId <= 0) {
      res.status(400).json({ error: "ID de acopio inv\xE1lido." });
      return;
    }
    const items = readRawStockpilePhotosIndex();
    const targets = items.filter((p) => p.stockpileId === stockpileId);
    if (targets.length === 0) {
      res.json({ deleted: false, stockpileId });
      return;
    }
    const remaining = items.filter((p) => p.stockpileId !== stockpileId);
    writeStockpilePhotosIndex(remaining);
    for (const target of targets) {
      for (const candidatePath of getAllStockpilePhotoCandidatePaths(target)) {
        unlinkFileSafe(candidatePath);
      }
      pruneEmptyFlightSubdirIfUnused(target.clientFolder, target.flightSubFolder);
    }
    res.json({ deleted: true, stockpileId });
  });
  app.get("/api/flights/photos", requireAuth, (req, res) => {
    const user = req.authUser;
    const all = readFlightPhotosIndex();
    const photos = user.role === "admin" ? all : all.filter(
      (p) => p.clientFolder === user.clientFolder || user.clientId !== void 0 && p.clientId === user.clientId || user.clientCode && p.clientCode?.toLowerCase() === user.clientCode.toLowerCase()
    );
    res.json({ photos });
  });
  app.post(
    "/api/flights/:id/photo",
    requireAuth,
    requireAdmin,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            res.status(413).json({
              error: "La fotograf\xEDa supera el l\xEDmite m\xE1ximo permitido.",
              code: "FILE_TOO_LARGE"
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir la fotograf\xEDa (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando la fotograf\xEDa.";
        res.status(500).json({ error: msg, code: "UPLOAD_MIDDLEWARE_ERROR" });
      });
    },
    (req, res) => {
      const surveyId = Number(req.params.id);
      const uploadedFile = req.file;
      if (!Number.isFinite(surveyId) || surveyId <= 0) {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({ error: "Debes seleccionar una fotograf\xEDa para subir." });
        return;
      }
      try {
        const body = req.body || {};
        const rawZoneId = body.zoneId !== void 0 && body.zoneId !== "" ? Number(body.zoneId) : void 0;
        if (rawZoneId !== void 0 && (!Number.isInteger(rawZoneId) || rawZoneId <= 0)) {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(400).json({ error: "ID de zona inv\xE1lido." });
          return;
        }
        const zoneId = rawZoneId ?? null;
        const originalName = sanitizeFileName(uploadedFile.originalname || `vuelo_${surveyId}.jpg`);
        const rawExt = path2.extname(originalName);
        const ext = rawExt.toLowerCase();
        if (!ALLOWED_PHOTO_EXTENSIONS.has(ext)) {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || "desconocido"}" no admitido. Solo se permiten im\xE1genes JPG, JPEG, PNG o WebP.`,
            code: "FORBIDDEN_FILE_TYPE"
          });
          return;
        }
        const clientIdRaw = body.clientId ? Number(body.clientId) : void 0;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : void 0;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || "Cliente General").trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );
        const rawFlightCode = body.flightCode?.trim() || `VUE-${surveyId}`;
        const rawFlightNotes = body.flightNotes?.trim() || "Vuelo";
        const { flightSubFolder, flightDir } = ensureFlightSubDirectory(
          clientDir,
          rawFlightCode,
          rawFlightNotes
        );
        const photosDir = path2.join(flightDir, "imagenes_vuelo");
        if (!isPathInsideDir(photosDir, clientDir)) {
          throw new Error("Ruta de carpeta de fotograf\xEDas del vuelo no v\xE1lida.");
        }
        if (!fs2.existsSync(photosDir)) {
          fs2.mkdirSync(photosDir, { recursive: true });
        }
        const cleanFlightCode = sanitizeFileName(rawFlightCode).replace(/\.(png|jpe?g|webp)$/i, "").trim() || `vuelo_${surveyId}`;
        const zoneName = body.zoneName?.trim() || void 0;
        const zoneCode = body.zoneCode?.trim() || void 0;
        const cleanZonePart = sanitizeFileName(zoneCode || zoneName || (zoneId ? `zona_${zoneId}` : "")).replace(/\.(png|jpe?g|webp)$/i, "").trim();
        const safeBaseName = zoneId ? `${cleanFlightCode}_zona_${cleanZonePart || zoneId}` : `${cleanFlightCode}_vuelo`;
        const finalExt = rawExt || ext;
        const current = readFlightPhotosIndex();
        let renamedFileName = sanitizeFileName(`${safeBaseName}${finalExt}`);
        const hasCollisionWithOther = current.some(
          (p) => !(p.surveyId === surveyId && (p.zoneId ?? null) === zoneId) && p.clientFolder === clientFolder && p.flightSubFolder === flightSubFolder && (p.storedFileName || p.fileName).toLowerCase() === renamedFileName.toLowerCase()
        );
        if (hasCollisionWithOther) {
          renamedFileName = sanitizeFileName(
            zoneId ? `${safeBaseName}_${surveyId}_${zoneId}${finalExt}` : `${safeBaseName}_${surveyId}${finalExt}`
          );
        }
        const finalDestPath = path2.join(photosDir, renamedFileName);
        if (!isPathInsideDir(finalDestPath, photosDir)) {
          throw new Error("Nombre de archivo de fotograf\xEDa no v\xE1lido.");
        }
        moveFileSafe(uploadedFile.path, finalDestPath);
        const prevIdx = current.findIndex(
          (p) => p.surveyId === surveyId && (p.zoneId ?? null) === zoneId
        );
        if (prevIdx >= 0) {
          const prevRecord = current[prevIdx];
          const prevPath = getFlightPhotoFilePath(prevRecord);
          if (prevPath !== finalDestPath && isPathInsideDir(prevPath, STORAGE_DIR) && fs2.existsSync(prevPath)) {
            try {
              fs2.unlinkSync(prevPath);
            } catch {
            }
          }
          current.splice(prevIdx, 1);
        }
        const version = Date.now();
        const photoUrl = zoneId ? `/api/flights/${surveyId}/photo?zoneId=${zoneId}&v=${version}` : `/api/flights/${surveyId}/photo?v=${version}`;
        const relativePath = `storage/${clientFolder}/${flightSubFolder}/imagenes_vuelo/${renamedFileName}`;
        const record = {
          surveyId,
          zoneId,
          ...zoneName ? { zoneName } : {},
          ...zoneCode ? { zoneCode } : {},
          clientId,
          clientCode,
          clientName,
          clientFolder,
          flightSubFolder,
          fileName: renamedFileName,
          storedFileName: renamedFileName,
          photoUrl,
          relativePath,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        current.unshift(record);
        writeFlightPhotosIndex(current);
        res.status(200).json({
          ok: true,
          photoUrl,
          fileName: renamedFileName,
          zoneId,
          record
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error guardando la fotograf\xEDa del vuelo.";
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) {
          try {
            fs2.unlinkSync(uploadedFile.path);
          } catch {
          }
        }
      }
    }
  );
  app.get("/api/flights/:id/photo", requireAuth, (req, res) => {
    const user = req.authUser;
    const surveyId = Number(req.params.id);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
      return;
    }
    const rawZoneId = req.query.zoneId ? Number(req.query.zoneId) : void 0;
    if (req.query.zoneId !== void 0 && (!Number.isInteger(rawZoneId) || (rawZoneId ?? 0) <= 0)) {
      res.status(400).json({ error: "ID de zona inv\xE1lido." });
      return;
    }
    const zoneId = rawZoneId ?? null;
    const items = readFlightPhotosIndex();
    const item = items.find((p) => p.surveyId === surveyId && (p.zoneId ?? null) === zoneId);
    if (!item) {
      res.status(404).json({ error: "No hay fotograf\xEDa registrada para este vuelo o zona en el servidor." });
      return;
    }
    if (user.role !== "admin") {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== void 0 && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: "Acceso denegado: esta fotograf\xEDa pertenece a otro cliente.",
          code: "FORBIDDEN"
        });
        return;
      }
    }
    const filePath = getFlightPhotoFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs2.existsSync(filePath)) {
      res.status(404).json({ error: "La fotograf\xEDa f\xEDsica no se encontr\xF3 en el servidor." });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    if (req.query.download === "1") {
      res.download(filePath, item.fileName);
      return;
    }
    res.setHeader(
      "Cache-Control",
      req.query.v ? "private, max-age=3600" : "private, max-age=60, must-revalidate"
    );
    res.sendFile(filePath);
  });
  app.delete("/api/flights/:id/photo", requireAuth, requireAdmin, (req, res) => {
    const surveyId = Number(req.params.id);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
      return;
    }
    const rawZoneQuery = typeof req.query.zoneId === "string" ? req.query.zoneId : void 0;
    const deleteAllForFlight = rawZoneQuery === "all";
    const zoneId = rawZoneQuery && !deleteAllForFlight ? Number(rawZoneQuery) : null;
    if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId <= 0)) {
      res.status(400).json({ error: "ID de zona inv\xE1lido." });
      return;
    }
    const items = readRawFlightPhotosIndex();
    const targets = items.filter(
      (p) => deleteAllForFlight ? p.surveyId === surveyId : p.surveyId === surveyId && (p.zoneId ?? null) === zoneId
    );
    if (targets.length === 0) {
      res.json({ deleted: false, surveyId, zoneId });
      return;
    }
    const remaining = items.filter(
      (p) => deleteAllForFlight ? p.surveyId !== surveyId : !(p.surveyId === surveyId && (p.zoneId ?? null) === zoneId)
    );
    writeFlightPhotosIndex(remaining);
    for (const target of targets) {
      for (const candidatePath of getAllFlightPhotoCandidatePaths(target)) {
        unlinkFileSafe(candidatePath);
      }
      pruneEmptyFlightSubdirIfUnused(target.clientFolder, target.flightSubFolder);
    }
    res.json({ deleted: true, surveyId, zoneId });
  });
  app.get("/api/zones/photos", requireAuth, (req, res) => {
    const user = req.authUser;
    const all = readZonePhotosIndex();
    const photos = user.role === "admin" ? all : all.filter(
      (p) => p.clientFolder === user.clientFolder || user.clientId !== void 0 && p.clientId === user.clientId || user.clientCode && p.clientCode?.toLowerCase() === user.clientCode.toLowerCase()
    );
    res.json({ photos });
  });
  app.post(
    "/api/zones/:id/photo",
    requireAuth,
    requireAdmin,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === "LIMIT_FILE_SIZE") {
            res.status(413).json({
              error: "La fotograf\xEDa supera el l\xEDmite m\xE1ximo permitido.",
              code: "FILE_TOO_LARGE"
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir la fotograf\xEDa (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando la fotograf\xEDa.";
        res.status(500).json({ error: msg, code: "UPLOAD_MIDDLEWARE_ERROR" });
      });
    },
    (req, res) => {
      const zoneId = Number(req.params.id);
      const uploadedFile = req.file;
      if (!Number.isFinite(zoneId) || zoneId <= 0) {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: "ID de zona inv\xE1lido." });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({ error: "Debes seleccionar una fotograf\xEDa para subir." });
        return;
      }
      try {
        const body = req.body || {};
        const originalName = sanitizeFileName(uploadedFile.originalname || `zona_${zoneId}.jpg`);
        const rawExt = path2.extname(originalName);
        const ext = rawExt.toLowerCase();
        if (!ALLOWED_PHOTO_EXTENSIONS.has(ext)) {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || "desconocido"}" no admitido. Solo se permiten im\xE1genes JPG, JPEG, PNG o WebP.`,
            code: "FORBIDDEN_FILE_TYPE"
          });
          return;
        }
        const quarryIdRaw = body.quarryId ? Number(body.quarryId) : void 0;
        const quarryId = quarryIdRaw && Number.isFinite(quarryIdRaw) ? quarryIdRaw : void 0;
        const clientIdRaw = body.clientId ? Number(body.clientId) : void 0;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : void 0;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || "Cliente General").trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );
        const photosDir = path2.join(clientDir, "imagenes_zonas");
        if (!isPathInsideDir(photosDir, clientDir)) {
          throw new Error("Ruta de carpeta de fotograf\xEDas de zona no v\xE1lida.");
        }
        if (!fs2.existsSync(photosDir)) {
          fs2.mkdirSync(photosDir, { recursive: true });
        }
        const zoneName = body.zoneName?.trim() || void 0;
        const zoneCode = body.zoneCode?.trim() || void 0;
        const cleanZoneCode = sanitizeFileName(zoneCode || `ZON-${zoneId}`).replace(/\.(png|jpe?g|webp)$/i, "").trim();
        const cleanZoneName = sanitizeFileName(zoneName || "").replace(/\.(png|jpe?g|webp)$/i, "").trim();
        const safeBaseName = cleanZoneName ? `${cleanZoneCode}_${cleanZoneName}` : cleanZoneCode;
        const finalExt = rawExt || ext;
        const current = readZonePhotosIndex();
        let renamedFileName = sanitizeFileName(`${safeBaseName}${finalExt}`);
        const hasCollisionWithOther = current.some(
          (p) => p.zoneId !== zoneId && p.clientFolder === clientFolder && (p.storedFileName || p.fileName).toLowerCase() === renamedFileName.toLowerCase()
        );
        if (hasCollisionWithOther) {
          renamedFileName = sanitizeFileName(`${safeBaseName}_${zoneId}${finalExt}`);
        }
        const finalDestPath = path2.join(photosDir, renamedFileName);
        if (!isPathInsideDir(finalDestPath, photosDir)) {
          throw new Error("Nombre de archivo de fotograf\xEDa de zona no v\xE1lido.");
        }
        moveFileSafe(uploadedFile.path, finalDestPath);
        const prevIdx = current.findIndex((p) => p.zoneId === zoneId);
        if (prevIdx >= 0) {
          const prevRecord = current[prevIdx];
          const prevPath = getZonePhotoFilePath(prevRecord);
          if (prevPath !== finalDestPath && isPathInsideDir(prevPath, STORAGE_DIR) && fs2.existsSync(prevPath)) {
            try {
              fs2.unlinkSync(prevPath);
            } catch {
            }
          }
          current.splice(prevIdx, 1);
        }
        const version = Date.now();
        const photoUrl = `/api/zones/${zoneId}/photo?v=${version}`;
        const relativePath = `storage/${clientFolder}/imagenes_zonas/${renamedFileName}`;
        const record = {
          zoneId,
          ...quarryId !== void 0 ? { quarryId } : {},
          ...clientId !== void 0 ? { clientId } : {},
          clientCode,
          clientName,
          clientFolder,
          ...zoneName ? { zoneName } : {},
          ...zoneCode ? { zoneCode } : {},
          fileName: renamedFileName,
          storedFileName: renamedFileName,
          photoUrl,
          relativePath,
          updatedAt: (/* @__PURE__ */ new Date()).toISOString()
        };
        current.unshift(record);
        writeZonePhotosIndex(current);
        res.status(200).json({
          ok: true,
          photoUrl,
          fileName: renamedFileName,
          zoneId,
          record
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error guardando la fotograf\xEDa de la zona.";
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) {
          try {
            fs2.unlinkSync(uploadedFile.path);
          } catch {
          }
        }
      }
    }
  );
  app.get("/api/zones/:id/photo", requireAuth, (req, res) => {
    const user = req.authUser;
    const zoneId = Number(req.params.id);
    if (!Number.isFinite(zoneId) || zoneId <= 0) {
      res.status(400).json({ error: "ID de zona inv\xE1lido." });
      return;
    }
    const items = readZonePhotosIndex();
    const item = items.find((p) => p.zoneId === zoneId);
    if (!item) {
      res.status(404).json({ error: "No hay fotograf\xEDa registrada para esta zona en el servidor." });
      return;
    }
    if (user.role !== "admin") {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== void 0 && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: "Acceso denegado: esta fotograf\xEDa pertenece a otro cliente.",
          code: "FORBIDDEN"
        });
        return;
      }
    }
    const filePath = getZonePhotoFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs2.existsSync(filePath)) {
      res.status(404).json({ error: "La fotograf\xEDa f\xEDsica de la zona no se encontr\xF3 en el servidor." });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; sandbox");
    if (req.query.download === "1") {
      res.download(filePath, item.fileName);
      return;
    }
    res.setHeader(
      "Cache-Control",
      req.query.v ? "private, max-age=3600" : "private, max-age=60, must-revalidate"
    );
    res.sendFile(filePath);
  });
  app.delete("/api/zones/:id/photo", requireAuth, requireAdmin, (req, res) => {
    const zoneId = Number(req.params.id);
    if (!Number.isFinite(zoneId) || zoneId <= 0) {
      res.status(400).json({ error: "ID de zona inv\xE1lido." });
      return;
    }
    const items = readRawZonePhotosIndex();
    const targets = items.filter((p) => p.zoneId === zoneId);
    if (targets.length === 0) {
      res.json({ deleted: false, zoneId });
      return;
    }
    const remaining = items.filter((p) => p.zoneId !== zoneId);
    writeZonePhotosIndex(remaining);
    for (const target of targets) {
      for (const candidatePath of getAllZonePhotoCandidatePaths(target)) {
        unlinkFileSafe(candidatePath);
      }
      if (target.clientFolder) {
        removeDirIfEmptySafe(path2.join(STORAGE_DIR, target.clientFolder, "imagenes_zonas"));
      }
    }
    res.json({ deleted: true, zoneId });
  });
  app.post(
    "/api/stockpiles/parse-pdf",
    requireAuth,
    requireAdmin,
    upload.single("file"),
    async (req, res) => {
      const uploadedPath = req.file?.path;
      try {
        if (!req.file || !uploadedPath) {
          res.status(400).json({ error: "Debes adjuntar un archivo PDF v\xE1lido." });
          return;
        }
        const originalName = req.file.originalname || "mediciones.pdf";
        if (!originalName.toLowerCase().endsWith(".pdf")) {
          res.status(400).json({ error: "El archivo seleccionado debe tener extensi\xF3n .pdf." });
          return;
        }
        const pdfBuffer = fs2.readFileSync(uploadedPath);
        const pdfjsLib = await import("pdfjs-dist/legacy/build/pdf.mjs");
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(pdfBuffer),
          disableFontFace: true,
          verbosity: 0
        });
        const doc = await loadingTask.promise;
        const allLines = [];
        for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
          const page = await doc.getPage(pageNum);
          const textContent = await page.getTextContent();
          allLines.push(...groupPdfTextItemsIntoLines(textContent.items));
        }
        const parsed = parse3DsurveyMeasurementsLines(allLines, originalName);
        if (parsed.items.length === 0) {
          res.status(422).json({
            error: "No se detectaron bloques de volumen de acopios en el PDF (formato esperado: informe de mediciones 3Dsurvey con Nombre, Relleno, Desmonte, Neto, \xC1rea 2D)."
          });
          return;
        }
        res.json({
          ok: true,
          fileName: originalName,
          pageCount: doc.numPages,
          ...parsed
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error al procesar el archivo PDF.";
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedPath) {
          unlinkFileSafe(uploadedPath);
        }
      }
    }
  );
  app.get("/api/flights/dxf-overlays", requireAuth, (req, res) => {
    const user = req.authUser;
    const all = readFlightDxfIndex();
    const overlays = user.role === "admin" ? all : all.filter(
      (o) => o.clientFolder === user.clientFolder || user.clientId !== void 0 && o.clientId === user.clientId || user.clientCode && o.clientCode?.toLowerCase() === user.clientCode.toLowerCase()
    );
    res.json({ overlays });
  });
  app.post(
    "/api/flights/:surveyId/dxf",
    requireAuth,
    requireAdmin,
    (req, res, next) => {
      upload.single("file")(req, res, (err) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          res.status(400).json({
            error: `Error al recibir el archivo DXF (${err.code}): ${err.message}`,
            code: err.code
          });
          return;
        }
        const msg = err instanceof Error ? err.message : "Error procesando el archivo DXF.";
        res.status(500).json({ error: msg, code: "UPLOAD_MIDDLEWARE_ERROR" });
      });
    },
    (req, res) => {
      const surveyId = Number(req.params.surveyId);
      const uploadedFile = req.file;
      if (!Number.isFinite(surveyId) || surveyId <= 0) {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
        return;
      }
      if (!uploadedFile) {
        res.status(400).json({ error: "Debes seleccionar un archivo .DXF para subir." });
        return;
      }
      try {
        const body = req.body || {};
        const originalName = sanitizeFileName(uploadedFile.originalname || `vuelo_${surveyId}.dxf`);
        const ext = path2.extname(originalName).toLowerCase();
        if (ext !== ".dxf") {
          if (fs2.existsSync(uploadedFile.path)) fs2.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || "desconocido"}" no admitido. Sube un archivo CAD ASCII en formato .DXF.`,
            code: "FORBIDDEN_FILE_TYPE"
          });
          return;
        }
        const dxfText = fs2.readFileSync(uploadedFile.path, "utf-8");
        const parsed = parseDxfOverlayText(dxfText);
        let flightStockpiles = [];
        if (body.stockpilesJson) {
          try {
            const arr = JSON.parse(body.stockpilesJson);
            if (Array.isArray(arr)) flightStockpiles = arr;
          } catch {
          }
        }
        const current = readRawFlightDxfIndex();
        const prevIdx = current.findIndex((o) => o.surveyId === surveyId);
        const prevOverlay = prevIdx >= 0 ? current[prevIdx] : null;
        let polygons = parsed.polygons.map((poly, idx) => {
          if (!prevOverlay) return poly;
          const prevMatch = prevOverlay.polygons.find(
            (pp) => pp.label.trim().toLowerCase() === poly.label.trim().toLowerCase() || pp.index === idx + 1
          ) || null;
          if (!prevMatch) return poly;
          return {
            ...poly,
            color: prevMatch.color || poly.color,
            stockpileId: prevMatch.stockpileId ?? null,
            visible: prevMatch.visible !== false
          };
        });
        polygons = autoMatchDxfPolygonsToStockpiles(polygons, flightStockpiles);
        const clientIdRaw = body.clientId ? Number(body.clientId) : void 0;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : void 0;
        const quarryIdRaw = body.quarryId ? Number(body.quarryId) : void 0;
        const quarryId = quarryIdRaw && Number.isFinite(quarryIdRaw) ? quarryIdRaw : void 0;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || "Cliente General").trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );
        const rawFlightCode = body.flightCode?.trim() || `VUE-${surveyId}`;
        const rawFlightNotes = body.flightNotes?.trim() || "Vuelo";
        const { flightSubFolder, flightDir } = ensureFlightSubDirectory(
          clientDir,
          rawFlightCode,
          rawFlightNotes
        );
        const dxfDir = path2.join(flightDir, "dxf_acopios");
        if (!isPathInsideDir(dxfDir, clientDir)) {
          throw new Error("Ruta de carpeta DXF no v\xE1lida.");
        }
        if (!fs2.existsSync(dxfDir)) {
          fs2.mkdirSync(dxfDir, { recursive: true });
        }
        const storedFileName = sanitizeFileName(originalName);
        const finalDestPath = path2.join(dxfDir, storedFileName);
        if (!isPathInsideDir(finalDestPath, dxfDir)) {
          throw new Error("Nombre de archivo DXF no v\xE1lido.");
        }
        const fileSizeStr = formatFileSize(uploadedFile.size);
        moveFileSafe(uploadedFile.path, finalDestPath);
        if (prevOverlay) {
          for (const oldPath of getAllFlightDxfCandidatePaths(prevOverlay)) {
            if (path2.resolve(oldPath) !== path2.resolve(finalDestPath)) {
              unlinkFileSafe(oldPath);
            }
          }
          current.splice(prevIdx, 1);
        }
        const nowIso = (/* @__PURE__ */ new Date()).toISOString();
        const record = {
          surveyId,
          quarryId,
          clientId,
          clientCode,
          clientName,
          clientFolder,
          flightSubFolder,
          flightCode: rawFlightCode,
          fileName: originalName,
          storedFileName,
          fileSize: fileSizeStr,
          relativePath: `storage/${clientFolder}/${flightSubFolder}/dxf_acopios/${storedFileName}`,
          bounds: parsed.bounds,
          polygons,
          surfaceCount: parsed.surfaceCount,
          uploadedAt: nowIso,
          updatedAt: nowIso
        };
        current.unshift(record);
        writeFlightDxfIndex(current);
        res.status(200).json({ ok: true, overlay: record });
      } catch (err) {
        const msg = err instanceof Error ? err.message : "Error procesando el archivo DXF 3D.";
        res.status(400).json({ error: msg });
      } finally {
        if (uploadedFile && fs2.existsSync(uploadedFile.path)) {
          try {
            fs2.unlinkSync(uploadedFile.path);
          } catch {
          }
        }
      }
    }
  );
  app.put("/api/flights/:surveyId/dxf/assignments", requireAuth, requireAdmin, (req, res) => {
    const surveyId = Number(req.params.surveyId);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
      return;
    }
    const bodyPolygons = req.body?.polygons;
    if (!Array.isArray(bodyPolygons)) {
      res.status(400).json({ error: "Formato de asignaciones DXF inv\xE1lido." });
      return;
    }
    const items = readRawFlightDxfIndex();
    const idx = items.findIndex((o) => o.surveyId === surveyId);
    if (idx < 0) {
      res.status(404).json({ error: "No existe un archivo DXF cargado para este vuelo." });
      return;
    }
    const patchById = /* @__PURE__ */ new Map();
    for (const item of bodyPolygons) {
      if (item && typeof item.id === "string") {
        patchById.set(item.id, item);
      }
    }
    const current = items[idx];
    const updatedOverlay = {
      ...current,
      updatedAt: (/* @__PURE__ */ new Date()).toISOString(),
      polygons: current.polygons.map((poly) => {
        const patch = patchById.get(poly.id);
        if (!patch) return poly;
        const cleanColor = typeof patch.color === "string" && /^#[0-9a-f]{3,8}$/i.test(patch.color.trim()) ? patch.color.trim() : poly.color;
        const cleanStockpileId = patch.stockpileId === null || patch.stockpileId === void 0 || patch.stockpileId === 0 ? null : Number.isFinite(Number(patch.stockpileId)) ? Number(patch.stockpileId) : poly.stockpileId ?? null;
        return {
          ...poly,
          color: cleanColor,
          stockpileId: cleanStockpileId,
          label: typeof patch.label === "string" && patch.label.trim() ? patch.label.trim().slice(0, 64) : poly.label,
          visible: patch.visible !== void 0 ? Boolean(patch.visible) : poly.visible !== false
        };
      })
    };
    items[idx] = updatedOverlay;
    writeFlightDxfIndex(items);
    res.json({ ok: true, overlay: updatedOverlay });
  });
  app.get("/api/flights/:surveyId/dxf/download", requireAuth, (req, res) => {
    const user = req.authUser;
    const surveyId = Number(req.params.surveyId);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
      return;
    }
    const items = readFlightDxfIndex();
    const item = items.find((o) => o.surveyId === surveyId);
    if (!item) {
      res.status(404).json({ error: "Este vuelo no tiene archivo DXF cargado en el servidor." });
      return;
    }
    if (user.role !== "admin") {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== void 0 && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: "Acceso denegado: este archivo DXF pertenece a otro cliente.",
          code: "FORBIDDEN"
        });
        return;
      }
    }
    const filePath = getFlightDxfFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs2.existsSync(filePath)) {
      res.status(404).json({ error: "El archivo DXF f\xEDsico no se encontr\xF3 en el servidor." });
      return;
    }
    res.download(filePath, item.fileName);
  });
  app.delete("/api/flights/:surveyId/dxf", requireAuth, requireAdmin, (req, res) => {
    const surveyId = Number(req.params.surveyId);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: "ID de vuelo inv\xE1lido." });
      return;
    }
    const items = readRawFlightDxfIndex();
    const targets = items.filter((o) => o.surveyId === surveyId);
    if (targets.length === 0) {
      res.json({ deleted: false, surveyId });
      return;
    }
    const remaining = items.filter((o) => o.surveyId !== surveyId);
    writeFlightDxfIndex(remaining);
    for (const target of targets) {
      for (const candidatePath of getAllFlightDxfCandidatePaths(target)) {
        unlinkFileSafe(candidatePath);
      }
      pruneEmptyFlightSubdirIfUnused(target.clientFolder, target.flightSubFolder);
    }
    res.json({ deleted: true, surveyId });
  });
  app.post("/api/storage/cleanup-scope", requireAuth, requireAdmin, (req, res) => {
    try {
      const body = req.body || {};
      const scope = body.scope;
      if (!scope || !["client", "quarry", "zone", "flight"].includes(scope)) {
        res.status(400).json({ error: "\xC1mbito de limpieza no v\xE1lido." });
        return;
      }
      const clientId = body.clientId !== void 0 && Number.isFinite(Number(body.clientId)) ? Number(body.clientId) : void 0;
      const quarryIdSet = new Set(
        (Array.isArray(body.quarryIds) ? body.quarryIds : []).map(Number).filter(Number.isFinite)
      );
      const zoneIdSet = new Set(
        (Array.isArray(body.zoneIds) ? body.zoneIds : []).map(Number).filter(Number.isFinite)
      );
      const surveyIdSet = new Set(
        (Array.isArray(body.surveyIds) ? body.surveyIds : []).map(Number).filter(Number.isFinite)
      );
      const stockpileIdSet = new Set(
        (Array.isArray(body.stockpileIds) ? body.stockpileIds : []).map(Number).filter(Number.isFinite)
      );
      const clientFolderSet = /* @__PURE__ */ new Set();
      const addClientFolderCandidate = (raw) => {
        if (raw && raw.trim()) {
          clientFolderSet.add(sanitizeFolderSegment(raw.trim()));
        }
      };
      addClientFolderCandidate(body.clientFolder);
      addClientFolderCandidate(body.altClientFolder);
      if (body.clientCode || body.clientName) {
        clientFolderSet.add(buildClientFolderName(body.clientCode, body.clientName));
      }
      const flightDirTargets = /* @__PURE__ */ new Map();
      const addFlightTarget = (cf, ff) => {
        if (!cf || !ff) return;
        const cleanCf = sanitizeFolderSegment(cf);
        const cleanFf = sanitizeFlightSubFolderSegment(ff);
        flightDirTargets.set(`${cleanCf}::${cleanFf}`, {
          clientFolder: cleanCf,
          flightSubFolder: cleanFf
        });
      };
      const inputFlights = Array.isArray(body.flights) ? body.flights : [];
      for (const f of inputFlights) {
        if (f.surveyId !== void 0 && Number.isFinite(Number(f.surveyId))) {
          surveyIdSet.add(Number(f.surveyId));
        }
        const localCfCandidates = /* @__PURE__ */ new Set();
        if (f.clientFolder?.trim()) localCfCandidates.add(sanitizeFolderSegment(f.clientFolder.trim()));
        if (f.altClientFolder?.trim()) localCfCandidates.add(sanitizeFolderSegment(f.altClientFolder.trim()));
        if (f.clientCode || f.clientName) {
          localCfCandidates.add(buildClientFolderName(f.clientCode, f.clientName));
        }
        for (const cf of clientFolderSet) {
          localCfCandidates.add(cf);
        }
        if (f.flightCode || f.flightNotes) {
          const ff = buildFlightSubFolderName(f.flightCode, f.flightNotes);
          for (const cf of localCfCandidates) {
            addFlightTarget(cf, ff);
          }
        }
      }
      const normalizedClientCode = body.clientCode ? sanitizeClientCode(body.clientCode) : "";
      const normalizedClientName = (body.clientName || "").trim().toLowerCase();
      const allDeliverables = readRawDeliverablesIndex();
      const removedDeliverables = [];
      const remainingDeliverables = [];
      for (const d of allDeliverables) {
        let shouldDelete = false;
        if (scope === "client") {
          shouldDelete = d.quarryId !== void 0 && quarryIdSet.has(Number(d.quarryId)) || d.surveyId !== void 0 && surveyIdSet.has(Number(d.surveyId)) || Boolean(d.clientFolder && clientFolderSet.has(d.clientFolder)) || Boolean(
            normalizedClientCode && d.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || (d.clientName || "").trim().toLowerCase() === normalizedClientName)
          );
        } else if (scope === "quarry") {
          shouldDelete = d.quarryId !== void 0 && quarryIdSet.has(Number(d.quarryId)) || d.surveyId !== void 0 && surveyIdSet.has(Number(d.surveyId));
        } else {
          shouldDelete = d.surveyId !== void 0 && surveyIdSet.has(Number(d.surveyId)) || d.surveyId === void 0 && Boolean(d.clientFolder && d.flightSubFolder) && flightDirTargets.has(`${d.clientFolder}::${d.flightSubFolder}`);
        }
        if (shouldDelete) {
          removedDeliverables.push(d);
          if (d.clientFolder && d.flightSubFolder) {
            addFlightTarget(d.clientFolder, d.flightSubFolder);
          }
          if (scope === "client" && d.clientFolder) {
            addClientFolderCandidate(d.clientFolder);
          }
        } else {
          remainingDeliverables.push(d);
        }
      }
      if (removedDeliverables.length > 0) {
        writeDeliverablesIndex(remainingDeliverables);
      }
      let deletedFilesCount = 0;
      for (const d of removedDeliverables) {
        const stillReferenced = remainingDeliverables.some(
          (rem) => rem.clientFolder === d.clientFolder && rem.flightSubFolder === d.flightSubFolder && (rem.storedFileName || rem.fileName) === (d.storedFileName || d.fileName)
        );
        if (!stillReferenced) {
          for (const candidatePath of getAllDeliverableCandidatePaths(d)) {
            if (unlinkFileSafe(candidatePath)) deletedFilesCount++;
          }
        }
      }
      const allPhotos = readRawStockpilePhotosIndex();
      const removedPhotos = [];
      const remainingPhotos = [];
      for (const p of allPhotos) {
        let shouldDelete = false;
        if (scope === "client") {
          shouldDelete = clientId !== void 0 && p.clientId === clientId || p.surveyId !== void 0 && surveyIdSet.has(Number(p.surveyId)) || stockpileIdSet.has(Number(p.stockpileId)) || Boolean(p.clientFolder && clientFolderSet.has(p.clientFolder)) || Boolean(
            normalizedClientCode && p.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !p.clientName || p.clientName.trim().toLowerCase() === normalizedClientName)
          );
        } else {
          shouldDelete = p.surveyId !== void 0 && surveyIdSet.has(Number(p.surveyId)) || stockpileIdSet.has(Number(p.stockpileId));
        }
        if (shouldDelete) {
          removedPhotos.push(p);
          if (p.clientFolder && p.flightSubFolder) {
            addFlightTarget(p.clientFolder, p.flightSubFolder);
          }
          if (scope === "client" && p.clientFolder) {
            addClientFolderCandidate(p.clientFolder);
          }
        } else {
          remainingPhotos.push(p);
        }
      }
      if (removedPhotos.length > 0) {
        writeStockpilePhotosIndex(remainingPhotos);
      }
      for (const p of removedPhotos) {
        for (const candidatePath of getAllStockpilePhotoCandidatePaths(p)) {
          if (unlinkFileSafe(candidatePath)) deletedFilesCount++;
        }
      }
      const allDxfOverlays = readRawFlightDxfIndex();
      const removedDxfs = [];
      const remainingDxfs = [];
      for (const o of allDxfOverlays) {
        let shouldDelete = false;
        if (scope === "client") {
          shouldDelete = clientId !== void 0 && o.clientId === clientId || o.quarryId !== void 0 && quarryIdSet.has(Number(o.quarryId)) || surveyIdSet.has(Number(o.surveyId)) || Boolean(o.clientFolder && clientFolderSet.has(o.clientFolder)) || Boolean(
            normalizedClientCode && o.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !o.clientName || o.clientName.trim().toLowerCase() === normalizedClientName)
          );
        } else if (scope === "quarry") {
          shouldDelete = o.quarryId !== void 0 && quarryIdSet.has(Number(o.quarryId)) || surveyIdSet.has(Number(o.surveyId));
        } else {
          shouldDelete = surveyIdSet.has(Number(o.surveyId)) || Boolean(
            o.clientFolder && o.flightSubFolder && flightDirTargets.has(`${o.clientFolder}::${o.flightSubFolder}`)
          );
        }
        if (shouldDelete) {
          removedDxfs.push(o);
          if (o.clientFolder && o.flightSubFolder) {
            addFlightTarget(o.clientFolder, o.flightSubFolder);
          }
          if (scope === "client" && o.clientFolder) {
            addClientFolderCandidate(o.clientFolder);
          }
        } else {
          remainingDxfs.push(o);
        }
      }
      if (removedDxfs.length > 0) {
        writeFlightDxfIndex(remainingDxfs);
      }
      for (const o of removedDxfs) {
        for (const candidatePath of getAllFlightDxfCandidatePaths(o)) {
          if (unlinkFileSafe(candidatePath)) deletedFilesCount++;
        }
      }
      const allFlightPhotos = readRawFlightPhotosIndex();
      const removedFlightPhotos = [];
      const remainingFlightPhotos = [];
      for (const fp of allFlightPhotos) {
        let shouldDelete = false;
        if (scope === "client") {
          shouldDelete = clientId !== void 0 && fp.clientId === clientId || surveyIdSet.has(Number(fp.surveyId)) || Boolean(fp.clientFolder && clientFolderSet.has(fp.clientFolder)) || Boolean(
            normalizedClientCode && fp.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !fp.clientName || fp.clientName.trim().toLowerCase() === normalizedClientName)
          );
        } else {
          shouldDelete = surveyIdSet.has(Number(fp.surveyId)) || fp.zoneId !== void 0 && fp.zoneId !== null && zoneIdSet.has(Number(fp.zoneId));
        }
        if (shouldDelete) {
          removedFlightPhotos.push(fp);
          if (fp.clientFolder && fp.flightSubFolder) {
            addFlightTarget(fp.clientFolder, fp.flightSubFolder);
          }
          if (scope === "client" && fp.clientFolder) {
            addClientFolderCandidate(fp.clientFolder);
          }
        } else {
          remainingFlightPhotos.push(fp);
        }
      }
      if (removedFlightPhotos.length > 0) {
        writeFlightPhotosIndex(remainingFlightPhotos);
      }
      for (const fp of removedFlightPhotos) {
        for (const candidatePath of getAllFlightPhotoCandidatePaths(fp)) {
          if (unlinkFileSafe(candidatePath)) deletedFilesCount++;
        }
      }
      const allZonePhotos = readRawZonePhotosIndex();
      const removedZonePhotos = [];
      const remainingZonePhotos = [];
      for (const zp of allZonePhotos) {
        let shouldDelete = false;
        if (scope === "client") {
          shouldDelete = clientId !== void 0 && zp.clientId === clientId || zp.quarryId !== void 0 && quarryIdSet.has(Number(zp.quarryId)) || zoneIdSet.has(Number(zp.zoneId)) || Boolean(zp.clientFolder && clientFolderSet.has(zp.clientFolder)) || Boolean(
            normalizedClientCode && zp.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !zp.clientName || zp.clientName.trim().toLowerCase() === normalizedClientName)
          );
        } else if (scope === "quarry") {
          shouldDelete = zp.quarryId !== void 0 && quarryIdSet.has(Number(zp.quarryId)) || zoneIdSet.has(Number(zp.zoneId));
        } else if (scope === "zone") {
          shouldDelete = zoneIdSet.has(Number(zp.zoneId));
        }
        if (shouldDelete) {
          removedZonePhotos.push(zp);
          if (scope === "client" && zp.clientFolder) {
            addClientFolderCandidate(zp.clientFolder);
          }
        } else {
          remainingZonePhotos.push(zp);
        }
      }
      if (removedZonePhotos.length > 0) {
        writeZonePhotosIndex(remainingZonePhotos);
      }
      for (const zp of removedZonePhotos) {
        for (const candidatePath of getAllZonePhotoCandidatePaths(zp)) {
          if (unlinkFileSafe(candidatePath)) deletedFilesCount++;
        }
        if (zp.clientFolder) {
          removeDirIfEmptySafe(path2.join(STORAGE_DIR, zp.clientFolder, "imagenes_zonas"));
        }
      }
      let deletedDirsCount = 0;
      if (scope === "client") {
        for (const cf of clientFolderSet) {
          if (removeDirRecursiveSafe(path2.join(STORAGE_DIR, cf))) deletedDirsCount++;
          if (removeDirRecursiveSafe(path2.join(STORAGE_DIR, "vuelos", cf))) deletedDirsCount++;
        }
        removeDirIfEmptySafe(path2.join(STORAGE_DIR, "vuelos"));
      } else {
        for (const target of flightDirTargets.values()) {
          const sharedByRemainingDeliverable = remainingDeliverables.some(
            (rem) => rem.clientFolder === target.clientFolder && rem.flightSubFolder === target.flightSubFolder
          );
          const sharedByRemainingPhoto = remainingPhotos.some(
            (rem) => rem.clientFolder === target.clientFolder && rem.flightSubFolder === target.flightSubFolder
          );
          const sharedByRemainingFlightPhoto = remainingFlightPhotos.some(
            (rem) => rem.clientFolder === target.clientFolder && rem.flightSubFolder === target.flightSubFolder
          );
          const sharedByRemainingDxf = remainingDxfs.some(
            (rem) => rem.clientFolder === target.clientFolder && rem.flightSubFolder === target.flightSubFolder
          );
          if (!sharedByRemainingDeliverable && !sharedByRemainingPhoto && !sharedByRemainingFlightPhoto && !sharedByRemainingDxf) {
            if (removeDirRecursiveSafe(path2.join(STORAGE_DIR, target.clientFolder, target.flightSubFolder))) {
              deletedDirsCount++;
            }
            if (removeDirRecursiveSafe(path2.join(STORAGE_DIR, "vuelos", target.clientFolder, target.flightSubFolder))) {
              deletedDirsCount++;
            }
            pruneEmptySubdirsUpTo(path2.join(STORAGE_DIR, "vuelos", target.clientFolder), STORAGE_DIR);
          } else {
            pruneEmptyFlightSubdirIfUnused(target.clientFolder, target.flightSubFolder);
          }
        }
      }
      res.json({
        ok: true,
        scope,
        removedDeliverablesCount: removedDeliverables.length,
        removedPhotosCount: removedPhotos.length,
        removedDxfsCount: removedDxfs.length,
        deletedFilesCount,
        deletedDirsCount
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error limpiando archivos y directorios.";
      res.status(500).json({ error: msg });
    }
  });
  const loadBackupSharedStores = () => ({
    users: readUsers(),
    portalData: readPortalData(),
    materialsStore: readMaterialsStore(),
    deliverablesIndex: readRawDeliverablesIndex(),
    stockpilePhotosIndex: readRawStockpilePhotosIndex(),
    flightPhotosIndex: readRawFlightPhotosIndex(),
    zonePhotosIndex: readRawZonePhotosIndex(),
    flightDxfIndex: readRawFlightDxfIndex()
  });
  const collectClientBackupBundle = (rawClient, stores, zipPrefix = "") => {
    const client = resolveClientsWithDiskLogos([rawClient])[0] || rawClient;
    const clientId = client.id;
    const clientSlug = buildClientFolderName(client.code, client.name);
    const normalizedPrefix = zipPrefix ? `${zipPrefix.replace(/^\/+|\/+$/g, "")}/` : "";
    const clientUsers = stores.users.filter((u) => u.clientId === clientId).map((u) => {
      const { password: _p, passwordHash: _h, ...safeUser } = u;
      return safeUser;
    });
    const clientQuarries = stores.portalData.quarries.filter((q) => q.clientId === clientId);
    const quarryIdSet = new Set(clientQuarries.map((q) => Number(q.id)).filter(Number.isFinite));
    const clientZones = stores.portalData.zones.filter((z) => quarryIdSet.has(Number(z.quarryId)));
    const zoneIdSet = new Set(clientZones.map((z) => Number(z.id)).filter(Number.isFinite));
    const clientSurveys = stores.portalData.surveys.filter(
      (s) => surveyIntersectsZones(s, zoneIdSet)
    );
    const surveyIdSet = new Set(clientSurveys.map((s) => Number(s.id)).filter(Number.isFinite));
    const clientStockpiles = stores.portalData.stockpiles.filter(
      (st) => surveyIdSet.has(Number(st.surveyId))
    );
    const stockpileIdSet = new Set(
      clientStockpiles.map((st) => Number(st.id)).filter(Number.isFinite)
    );
    const clientCustomMaterials = stores.materialsStore.byClient[String(clientId)] ?? null;
    const clientMaterialsPayload = {
      clientId,
      usesCustomCatalog: clientCustomMaterials !== null,
      customMaterials: clientCustomMaterials,
      defaultMaterialsFallback: clientCustomMaterials === null ? stores.materialsStore.defaultList : null
    };
    const clientFolderSet = /* @__PURE__ */ new Set();
    clientFolderSet.add(clientSlug);
    const hasExplicitCode = Boolean(client.code && client.code.trim());
    const normalizedClientCode = hasExplicitCode ? sanitizeClientCode(client.code) : "";
    const normalizedClientName = (client.name || "").trim().toLowerCase();
    const clientDeliverables = stores.deliverablesIndex.filter((d) => {
      const matched = d.quarryId !== void 0 && quarryIdSet.has(Number(d.quarryId)) || d.surveyId !== void 0 && surveyIdSet.has(Number(d.surveyId)) || Boolean(d.clientFolder && clientFolderSet.has(sanitizeFolderSegment(d.clientFolder))) || Boolean(
        normalizedClientCode && d.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || (d.clientName || "").trim().toLowerCase() === normalizedClientName)
      );
      if (matched && d.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(d.clientFolder));
      }
      return matched;
    });
    const clientStockpilePhotos = stores.stockpilePhotosIndex.filter((p) => {
      const matched = p.clientId === clientId || p.surveyId !== void 0 && surveyIdSet.has(Number(p.surveyId)) || stockpileIdSet.has(Number(p.stockpileId)) || Boolean(p.clientFolder && clientFolderSet.has(sanitizeFolderSegment(p.clientFolder))) || Boolean(
        normalizedClientCode && p.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !p.clientName || p.clientName.trim().toLowerCase() === normalizedClientName)
      );
      if (matched && p.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(p.clientFolder));
      }
      return matched;
    });
    const clientFlightPhotos = stores.flightPhotosIndex.filter((fp) => {
      const matched = fp.clientId === clientId || surveyIdSet.has(Number(fp.surveyId)) || Boolean(fp.clientFolder && clientFolderSet.has(sanitizeFolderSegment(fp.clientFolder))) || Boolean(
        normalizedClientCode && fp.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !fp.clientName || fp.clientName.trim().toLowerCase() === normalizedClientName)
      );
      if (matched && fp.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(fp.clientFolder));
      }
      return matched;
    });
    const clientZonePhotos = stores.zonePhotosIndex.filter((zp) => {
      const matched = zp.clientId === clientId || zp.quarryId !== void 0 && quarryIdSet.has(Number(zp.quarryId)) || zoneIdSet.has(Number(zp.zoneId)) || Boolean(zp.clientFolder && clientFolderSet.has(sanitizeFolderSegment(zp.clientFolder))) || Boolean(
        normalizedClientCode && zp.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !zp.clientName || zp.clientName.trim().toLowerCase() === normalizedClientName)
      );
      if (matched && zp.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(zp.clientFolder));
      }
      return matched;
    });
    const clientFlightDxfs = stores.flightDxfIndex.filter((o) => {
      const matched = o.clientId === clientId || o.quarryId !== void 0 && quarryIdSet.has(Number(o.quarryId)) || surveyIdSet.has(Number(o.surveyId)) || Boolean(o.clientFolder && clientFolderSet.has(sanitizeFolderSegment(o.clientFolder))) || Boolean(
        normalizedClientCode && o.clientCode?.toLowerCase() === normalizedClientCode && (!normalizedClientName || !o.clientName || o.clientName.trim().toLowerCase() === normalizedClientName)
      );
      if (matched && o.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(o.clientFolder));
      }
      return matched;
    });
    const addedDiskPaths = /* @__PURE__ */ new Set();
    const addedZipEntries = /* @__PURE__ */ new Set();
    const filesToInclude = [];
    const missingFiles = [];
    const reserveUniqueZipPath = (rawZipPath) => {
      const normalized = rawZipPath.replace(/^\/+/, "").replace(/\\/g, "/");
      if (!addedZipEntries.has(normalized)) {
        addedZipEntries.add(normalized);
        return normalized;
      }
      const parsed = path2.posix.parse(normalized);
      let suffix = 2;
      while (true) {
        const candidate = path2.posix.join(
          parsed.dir,
          `${parsed.name}_dup${suffix}${parsed.ext}`
        );
        if (!addedZipEntries.has(candidate)) {
          addedZipEntries.add(candidate);
          return candidate;
        }
        suffix++;
      }
    };
    const tryRegisterFile = (candidatePath, zipEntryPath, category, originalName) => {
      if (!candidatePath) return "missing";
      const resolved = path2.resolve(candidatePath);
      if (!isPathInsideDir(resolved, STORAGE_DIR)) return "missing";
      try {
        if (!fs2.existsSync(resolved)) return "missing";
        const lstat = fs2.lstatSync(resolved);
        if (lstat.isSymbolicLink() || !lstat.isFile()) return "missing";
        if (addedDiskPaths.has(resolved)) return "already_added";
        addedDiskPaths.add(resolved);
        filesToInclude.push({
          resolvedPath: resolved,
          zipPath: reserveUniqueZipPath(`${normalizedPrefix}${zipEntryPath}`),
          category,
          sizeBytes: lstat.size,
          originalName
        });
        return "added";
      } catch {
        return "missing";
      }
    };
    const logoOnDisk = findClientLogoFileOnDisk(client);
    if (logoOnDisk) {
      tryRegisterFile(
        logoOnDisk.filePath,
        `archivos/logo/${logoOnDisk.fileName}`,
        "logo",
        logoOnDisk.fileName
      );
    }
    for (const d of clientDeliverables) {
      const candidates = getAllDeliverableCandidatePaths(d);
      let found = false;
      for (const p of candidates) {
        const sub = d.flightSubFolder ? `${sanitizeFlightSubFolderSegment(d.flightSubFolder)}/` : "";
        const status = tryRegisterFile(
          p,
          `archivos/entregables/${sub}${path2.basename(p)}`,
          "deliverable",
          d.fileName || d.storedFileName
        );
        if (status === "added" || status === "already_added") {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: "deliverable",
          reference: String(d.fileName || d.id),
          expectedPaths: candidates.map((c) => path2.relative(STORAGE_DIR, c))
        });
      }
    }
    for (const p of clientStockpilePhotos) {
      const candidates = getAllStockpilePhotoCandidatePaths(p);
      let found = false;
      for (const cp of candidates) {
        const sub = p.flightSubFolder ? `${sanitizeFlightSubFolderSegment(p.flightSubFolder)}/` : "";
        const status = tryRegisterFile(
          cp,
          `archivos/imagenes_acopios/${sub}${path2.basename(cp)}`,
          "stockpile_photo",
          p.fileName || p.storedFileName
        );
        if (status === "added" || status === "already_added") {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: "stockpile_photo",
          reference: p.fileName || String(p.stockpileId),
          expectedPaths: candidates.map((c) => path2.relative(STORAGE_DIR, c))
        });
      }
    }
    for (const fp of clientFlightPhotos) {
      const candidates = getAllFlightPhotoCandidatePaths(fp);
      let found = false;
      for (const cp of candidates) {
        const sub = fp.flightSubFolder ? `${sanitizeFlightSubFolderSegment(fp.flightSubFolder)}/` : "";
        const status = tryRegisterFile(
          cp,
          `archivos/imagenes_vuelo/${sub}${path2.basename(cp)}`,
          "flight_photo",
          fp.fileName || fp.storedFileName
        );
        if (status === "added" || status === "already_added") {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: "flight_photo",
          reference: fp.fileName || String(fp.surveyId),
          expectedPaths: candidates.map((c) => path2.relative(STORAGE_DIR, c))
        });
      }
    }
    for (const zp of clientZonePhotos) {
      const candidates = getAllZonePhotoCandidatePaths(zp);
      let found = false;
      for (const cp of candidates) {
        const status = tryRegisterFile(
          cp,
          `archivos/imagenes_zonas/${path2.basename(cp)}`,
          "zone_photo",
          zp.fileName || zp.storedFileName
        );
        if (status === "added" || status === "already_added") {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: "zone_photo",
          reference: zp.fileName || String(zp.zoneId),
          expectedPaths: candidates.map((c) => path2.relative(STORAGE_DIR, c))
        });
      }
    }
    for (const o of clientFlightDxfs) {
      const candidates = getAllFlightDxfCandidatePaths(o);
      let found = false;
      for (const cp of candidates) {
        const sub = o.flightSubFolder ? `${sanitizeFlightSubFolderSegment(o.flightSubFolder)}/` : "";
        const status = tryRegisterFile(
          cp,
          `archivos/dxf_3d/${sub}${path2.basename(cp)}`,
          "dxf_3d",
          o.fileName || o.storedFileName
        );
        if (status === "added" || status === "already_added") {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: "dxf_3d",
          reference: o.fileName || String(o.surveyId),
          expectedPaths: candidates.map((c) => path2.relative(STORAGE_DIR, c))
        });
      }
    }
    const collectRemainingFilesFromDir = (dirPath) => {
      const resolvedDir = path2.resolve(dirPath);
      if (!isPathInsideDir(resolvedDir, STORAGE_DIR) || !fs2.existsSync(resolvedDir)) return;
      let stat;
      try {
        stat = fs2.lstatSync(resolvedDir);
      } catch {
        return;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) return;
      let entries;
      try {
        entries = fs2.readdirSync(resolvedDir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (entry.name === ".tmp" || entry.name.startsWith(".")) continue;
        const fullChild = path2.join(resolvedDir, entry.name);
        if (!isPathInsideDir(fullChild, STORAGE_DIR)) continue;
        try {
          const childLstat = fs2.lstatSync(fullChild);
          if (childLstat.isSymbolicLink()) continue;
          if (childLstat.isDirectory()) {
            collectRemainingFilesFromDir(fullChild);
          } else if (childLstat.isFile()) {
            const relFromStorage = path2.relative(STORAGE_DIR, fullChild).replace(/\\/g, "/");
            tryRegisterFile(
              fullChild,
              `archivos/storage/${relFromStorage}`,
              "storage_extra",
              entry.name
            );
          }
        } catch {
        }
      }
    };
    for (const cf of clientFolderSet) {
      collectRemainingFilesFromDir(path2.join(STORAGE_DIR, cf));
      collectRemainingFilesFromDir(path2.join(STORAGE_DIR, "vuelos", cf));
    }
    const totalFilesBytes = filesToInclude.reduce((acc, f) => acc + f.sizeBytes, 0);
    return {
      client,
      clientSlug,
      clientFolderSet,
      clientUsers,
      clientQuarries,
      clientZones,
      clientSurveys,
      clientStockpiles,
      clientMaterialsPayload,
      clientDeliverables,
      clientStockpilePhotos,
      clientFlightPhotos,
      clientZonePhotos,
      clientFlightDxfs,
      filesToInclude,
      missingFiles,
      totalFilesBytes
    };
  };
  const buildClientManifest = (bundle, generatedAt) => ({
    format: "ingeodron-client-backup",
    version: "1.0",
    generatedAt,
    client: {
      id: bundle.client.id,
      code: bundle.client.code,
      name: bundle.client.name,
      cif: bundle.client.cif,
      folderNames: Array.from(bundle.clientFolderSet)
    },
    counts: {
      users: bundle.clientUsers.length,
      quarries: bundle.clientQuarries.length,
      zones: bundle.clientZones.length,
      surveys: bundle.clientSurveys.length,
      stockpiles: bundle.clientStockpiles.length,
      deliverables: bundle.clientDeliverables.length,
      stockpilePhotos: bundle.clientStockpilePhotos.length,
      flightPhotos: bundle.clientFlightPhotos.length,
      zonePhotos: bundle.clientZonePhotos.length,
      flightDxfOverlays: bundle.clientFlightDxfs.length,
      physicalFilesIncluded: bundle.filesToInclude.length,
      missingFilesCount: bundle.missingFiles.length,
      totalPhysicalFilesBytes: bundle.totalFilesBytes
    },
    includedFiles: bundle.filesToInclude.map((f) => ({
      zipPath: f.zipPath,
      category: f.category,
      sizeBytes: f.sizeBytes,
      originalName: f.originalName
    })),
    missingFiles: bundle.missingFiles
  });
  const buildClientReadme = (bundle, generatedAt) => [
    "COPIA DE SEGURIDAD COMPLETA DE CLIENTE \u2014 PORTAL INGEODRON",
    "==========================================================",
    `Fecha de generaci\xF3n: ${generatedAt}`,
    `Cliente: ${bundle.client.code || `C${100 + bundle.client.id}`} - ${bundle.client.name}`,
    `NIF/CIF: ${bundle.client.cif || "-"}`,
    "",
    "CONTENIDO DE LA COPIA (datos/):",
    "- datos/cliente.json: ficha completa del cliente y configuraci\xF3n de visores.",
    `- datos/usuarios.json: ${bundle.clientUsers.length} cuenta(s) de acceso vinculadas (sin hashes ni contrase\xF1as por seguridad).`,
    `- datos/explotaciones-zonas-vuelos-acopios.json: ${bundle.clientQuarries.length} explotaci\xF3n(es), ${bundle.clientZones.length} zona(s), ${bundle.clientSurveys.length} vuelo(s) y ${bundle.clientStockpiles.length} acopio(s).`,
    "- datos/materiales.json: cat\xE1logo de materiales, densidades y costes del cliente.",
    `- datos/indices-archivos.json: metadatos de ${bundle.clientDeliverables.length} entregable(s), ${bundle.clientStockpilePhotos.length} foto(s) de acopio, ${bundle.clientFlightPhotos.length} foto(s) de vuelo, ${bundle.clientZonePhotos.length} foto(s) de zona y ${bundle.clientFlightDxfs.length} capa(s) DXF 3D.`,
    "",
    "ARCHIVOS F\xCDSICOS INCLUIDOS (archivos/):",
    `- Total archivos empaquetados: ${bundle.filesToInclude.length} (${formatFileSize(bundle.totalFilesBytes)})`,
    `- Archivos referenciados no encontrados en disco: ${bundle.missingFiles.length}`,
    "- Ver backup-manifest.json para el inventario exacto archivo por archivo.",
    ""
  ].join("\n");
  const appendClientBundleToArchive = (archive, bundle, zipPrefix, generatedAt, isAborted) => {
    const prefix = zipPrefix ? `${zipPrefix.replace(/^\/+|\/+$/g, "")}/` : "";
    const manifest = buildClientManifest(bundle, generatedAt);
    const readmeText = buildClientReadme(bundle, generatedAt);
    archive.append(JSON.stringify(manifest, null, 2), { name: `${prefix}backup-manifest.json` });
    archive.append(readmeText, { name: `${prefix}LEEME.txt` });
    archive.append(JSON.stringify(bundle.client, null, 2), { name: `${prefix}datos/cliente.json` });
    archive.append(JSON.stringify(bundle.clientUsers, null, 2), {
      name: `${prefix}datos/usuarios.json`
    });
    archive.append(
      JSON.stringify(
        {
          quarries: bundle.clientQuarries,
          zones: bundle.clientZones,
          surveys: bundle.clientSurveys,
          stockpiles: bundle.clientStockpiles
        },
        null,
        2
      ),
      { name: `${prefix}datos/explotaciones-zonas-vuelos-acopios.json` }
    );
    archive.append(JSON.stringify(bundle.clientMaterialsPayload, null, 2), {
      name: `${prefix}datos/materiales.json`
    });
    archive.append(
      JSON.stringify(
        {
          deliverables: bundle.clientDeliverables,
          stockpilePhotos: bundle.clientStockpilePhotos,
          flightPhotos: bundle.clientFlightPhotos,
          zonePhotos: bundle.clientZonePhotos,
          flightDxfOverlays: bundle.clientFlightDxfs
        },
        null,
        2
      ),
      { name: `${prefix}datos/indices-archivos.json` }
    );
    for (const fileEntry of bundle.filesToInclude) {
      if (isAborted()) break;
      archive.file(fileEntry.resolvedPath, { name: fileEntry.zipPath });
    }
  };
  const streamClientBundlesZip = async (params) => {
    const { req, res, entries, totalClientsInPortal, generatedAt } = params;
    const dateSlug = generatedAt.slice(0, 10);
    const isSingle = entries.length === 1;
    const zipFileName = isSingle ? `Backup_Cliente_${entries[0].bundle.clientSlug}_${dateSlug}.zip` : entries.length === totalClientsInPortal ? `Backup_Completo_Todos_Clientes_${entries.length}Empresas_${dateSlug}.zip` : `Backup_Clientes_${entries.length}Empresas_${dateSlug}.zip`;
    res.setHeader("Content-Type", "application/zip");
    res.setHeader(
      "Content-Disposition",
      `attachment; filename="${zipFileName}"; filename*=UTF-8''${encodeURIComponent(zipFileName)}`
    );
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    const archive = new ZipArchive({ zlib: { level: 6 } });
    let clientAborted = false;
    req.on("close", () => {
      if (!res.writableEnded) {
        clientAborted = true;
        archive.abort();
      }
    });
    archive.on("warning", (warn) => {
      if (warn.code !== "ENOENT") {
        console.warn("[Backup Warning]", warn);
      }
    });
    archive.on("error", (err) => {
      console.error("[Backup Archive Error]", err);
      if (!res.headersSent) {
        res.status(500).json({ error: "Error generando el archivo ZIP de copia de seguridad." });
      } else {
        res.destroy(err);
      }
    });
    archive.pipe(res);
    if (!isSingle) {
      const totalFilesCount = entries.reduce(
        (acc, item) => acc + item.bundle.filesToInclude.length,
        0
      );
      const totalFilesBytes = entries.reduce((acc, item) => acc + item.bundle.totalFilesBytes, 0);
      const totalMissingCount = entries.reduce(
        (acc, item) => acc + item.bundle.missingFiles.length,
        0
      );
      const multiManifest = {
        format: "ingeodron-multi-client-backup",
        version: "1.0",
        generatedAt,
        clientCount: entries.length,
        totals: {
          users: entries.reduce((acc, item) => acc + item.bundle.clientUsers.length, 0),
          quarries: entries.reduce((acc, item) => acc + item.bundle.clientQuarries.length, 0),
          zones: entries.reduce((acc, item) => acc + item.bundle.clientZones.length, 0),
          surveys: entries.reduce((acc, item) => acc + item.bundle.clientSurveys.length, 0),
          stockpiles: entries.reduce((acc, item) => acc + item.bundle.clientStockpiles.length, 0),
          deliverables: entries.reduce((acc, item) => acc + item.bundle.clientDeliverables.length, 0),
          physicalFilesIncluded: totalFilesCount,
          missingFilesCount: totalMissingCount,
          totalPhysicalFilesBytes: totalFilesBytes
        },
        clients: entries.map(({ bundle, zipPrefix }) => ({
          id: bundle.client.id,
          code: bundle.client.code,
          name: bundle.client.name,
          cif: bundle.client.cif,
          backupFolder: zipPrefix,
          counts: {
            users: bundle.clientUsers.length,
            quarries: bundle.clientQuarries.length,
            zones: bundle.clientZones.length,
            surveys: bundle.clientSurveys.length,
            stockpiles: bundle.clientStockpiles.length,
            deliverables: bundle.clientDeliverables.length,
            stockpilePhotos: bundle.clientStockpilePhotos.length,
            flightPhotos: bundle.clientFlightPhotos.length,
            zonePhotos: bundle.clientZonePhotos.length,
            flightDxfOverlays: bundle.clientFlightDxfs.length,
            physicalFilesIncluded: bundle.filesToInclude.length,
            missingFilesCount: bundle.missingFiles.length,
            totalPhysicalFilesBytes: bundle.totalFilesBytes
          }
        }))
      };
      const multiReadmeLines = [
        "COPIA DE SEGURIDAD MULTICLIENTE \u2014 PORTAL INGEODRON",
        "====================================================",
        `Fecha de generaci\xF3n: ${generatedAt}`,
        `Empresas incluidas: ${entries.length}`,
        `Total archivos f\xEDsicos empaquetados: ${totalFilesCount} (${formatFileSize(totalFilesBytes)})`,
        `Total archivos referenciados no encontrados en disco: ${totalMissingCount}`,
        "",
        "CLIENTES INCLUIDOS:",
        ...entries.map(
          ({ bundle, zipPrefix }) => `- ${bundle.client.code || `C${100 + bundle.client.id}`} \xB7 ${bundle.client.name} -> ${zipPrefix}/ (${bundle.clientQuarries.length} expl., ${bundle.clientSurveys.length} vuelos, ${bundle.clientStockpiles.length} acopios, ${bundle.filesToInclude.length} archivos)`
        ),
        "",
        "ESTRUCTURA:",
        "- backup-manifest.json: resumen global de todos los clientes incluidos.",
        "- clientes/<codigo_cliente>/: copia completa independiente de cada cliente (datos/ + archivos/ + manifiesto propio).",
        "- Nota de seguridad: usuarios.json excluye contrase\xF1as y hashes.",
        ""
      ];
      archive.append(JSON.stringify(multiManifest, null, 2), { name: "backup-manifest.json" });
      archive.append(multiReadmeLines.join("\n"), { name: "LEEME.txt" });
    }
    for (const { bundle, zipPrefix } of entries) {
      if (clientAborted) break;
      appendClientBundleToArchive(archive, bundle, zipPrefix, generatedAt, () => clientAborted);
    }
    if (!clientAborted) {
      await archive.finalize();
    }
  };
  app.get("/api/clients/:id/backup", requireAuth, requireAdmin, async (req, res) => {
    try {
      const clientId = Number(req.params.id);
      if (!Number.isInteger(clientId) || clientId <= 0) {
        res.status(400).json({ error: "ID de cliente inv\xE1lido." });
        return;
      }
      const allClients = readClients();
      const rawClient = allClients.find((c) => c.id === clientId);
      if (!rawClient) {
        res.status(404).json({ error: "Cliente no encontrado." });
        return;
      }
      const stores = loadBackupSharedStores();
      const bundle = collectClientBackupBundle(rawClient, stores, "");
      const generatedAt = (/* @__PURE__ */ new Date()).toISOString();
      await streamClientBundlesZip({
        req,
        res,
        entries: [{ bundle, zipPrefix: "" }],
        totalClientsInPortal: allClients.length,
        generatedAt
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error generando la copia de seguridad del cliente.";
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      } else {
        res.end();
      }
    }
  });
  app.post("/api/clients/backup", requireAuth, requireAdmin, async (req, res) => {
    try {
      const rawIds = req.body?.clientIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        res.status(400).json({ error: "Debes indicar al menos un cliente para generar el backup." });
        return;
      }
      if (rawIds.length > 500) {
        res.status(400).json({ error: "Demasiados clientes seleccionados en una sola solicitud." });
        return;
      }
      const uniqueClientIds = [];
      const seenIds = /* @__PURE__ */ new Set();
      for (const value of rawIds) {
        const numericId = Number(value);
        if (!Number.isInteger(numericId) || numericId <= 0) {
          res.status(400).json({ error: "Uno o m\xE1s IDs de cliente son inv\xE1lidos." });
          return;
        }
        if (!seenIds.has(numericId)) {
          seenIds.add(numericId);
          uniqueClientIds.push(numericId);
        }
      }
      const allClients = readClients();
      const clientById = new Map(allClients.map((c) => [c.id, c]));
      const missingClientIds = uniqueClientIds.filter((id) => !clientById.has(id));
      if (missingClientIds.length > 0) {
        res.status(404).json({
          error: `No se encontraron uno o m\xE1s clientes solicitados (IDs: ${missingClientIds.join(", ")}).`
        });
        return;
      }
      const selectedClients = uniqueClientIds.map((id) => clientById.get(id)).filter((c) => Boolean(c));
      const stores = loadBackupSharedStores();
      const isSingle = selectedClients.length === 1;
      const usedFolderPrefixes = /* @__PURE__ */ new Set();
      const entries = selectedClients.map((rawClient) => {
        if (isSingle) {
          return {
            bundle: collectClientBackupBundle(rawClient, stores, ""),
            zipPrefix: ""
          };
        }
        const baseSlug = buildClientFolderName(rawClient.code, rawClient.name);
        let folderName = baseSlug;
        if (usedFolderPrefixes.has(folderName)) {
          folderName = `${baseSlug}_id${rawClient.id}`;
        }
        usedFolderPrefixes.add(folderName);
        const zipPrefix = `clientes/${folderName}`;
        return {
          bundle: collectClientBackupBundle(rawClient, stores, zipPrefix),
          zipPrefix
        };
      });
      const generatedAt = (/* @__PURE__ */ new Date()).toISOString();
      await streamClientBundlesZip({
        req,
        res,
        entries,
        totalClientsInPortal: allClients.length,
        generatedAt
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Error generando la copia de seguridad de los clientes.";
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      } else {
        res.end();
      }
    }
  });
  const RESTORE_STAGING_TTL_MS = 20 * 60 * 1e3;
  const RESTORE_MAX_ENTRIES = 12e3;
  const RESTORE_MAX_JSON_BYTES = 25 * 1024 * 1024;
  const RESTORE_MAX_TOTAL_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024;
  const stagedRestores = /* @__PURE__ */ new Map();
  const cleanupExpiredStagedRestores = () => {
    const now = Date.now();
    for (const [key, item] of stagedRestores.entries()) {
      if (item.expiresAt <= now) {
        stagedRestores.delete(key);
        try {
          if (isPathInsideDir(item.filePath, RESTORE_STAGING_DIR) && fs2.existsSync(item.filePath)) {
            fs2.unlinkSync(item.filePath);
          }
        } catch {
        }
      }
    }
  };
  const uploadRestoreZip = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        ensureStorageDirectories();
        fs2.mkdirSync(RESTORE_STAGING_DIR, { recursive: true });
        cb(null, RESTORE_STAGING_DIR);
      },
      filename: (_req, file, cb) => {
        const unique = `restore-${Date.now()}-${crypto.randomBytes(6).toString("hex")}-${sanitizeFileName(file.originalname || "backup.zip")}`;
        cb(null, unique);
      }
    }),
    limits: {
      fileSize: MAX_DELIVERABLE_BYTES
    },
    fileFilter: (_req, file, cb) => {
      const ext = path2.extname(file.originalname || "").toLowerCase();
      if (ext && ext !== ".zip") {
        cb(new Error("El archivo de copia de seguridad debe tener extensi\xF3n .zip."));
        return;
      }
      cb(null, true);
    }
  });
  const hasZipMagicHeader = (filePath) => {
    try {
      const fd = fs2.openSync(filePath, "r");
      const header = Buffer.alloc(4);
      const bytesRead = fs2.readSync(fd, header, 0, 4, 0);
      fs2.closeSync(fd);
      return bytesRead >= 4 && header[0] === 80 && header[1] === 75;
    } catch {
      return false;
    }
  };
  const normalizeSafeZipEntryPath = (rawName) => {
    if (!rawName || typeof rawName !== "string" || rawName.includes("\0")) return null;
    const replaced = rawName.replace(/\\/g, "/");
    if (replaced.startsWith("/") || /^[a-zA-Z]:/.test(replaced)) return null;
    const isDir = replaced.endsWith("/");
    const trimmed = replaced.replace(/\/+$/, "");
    if (!trimmed) return isDir ? { path: "", isDir: true } : null;
    const segments = trimmed.split("/");
    for (const seg of segments) {
      if (!seg || seg === "." || seg === "..") return null;
    }
    return { path: segments.join("/"), isDir };
  };
  const isZipEntrySymlink = (entry) => {
    const madeByUnix = entry.versionMadeBy >> 8 === 3;
    if (!madeByUnix) return false;
    const unixMode = entry.externalFileAttributes >>> 16 & 61440;
    return unixMode === 40960;
  };
  const readZipEntryBuffer = (zipfile, entry, maxBytes) => new Promise((resolve, reject) => {
    if (entry.uncompressedSize > maxBytes) {
      reject(new Error(`Entrada JSON demasiado grande en el backup: ${entry.fileName}`));
      return;
    }
    zipfile.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(err || new Error(`No se pudo leer ${entry.fileName}`));
        return;
      }
      const chunks = [];
      let total = 0;
      let settled = false;
      stream.on("data", (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          settled = true;
          stream.destroy();
          reject(new Error(`Entrada excede l\xEDmite seguro: ${entry.fileName}`));
          return;
        }
        chunks.push(chunk);
      });
      stream.on("end", () => {
        if (!settled) {
          settled = true;
          resolve(Buffer.concat(chunks));
        }
      });
      stream.on("error", (streamErr) => {
        if (!settled) {
          settled = true;
          reject(streamErr);
        }
      });
    });
  });
  const extractZipEntryToFile = (zipfile, entry, destPath, maxBytes) => new Promise((resolve, reject) => {
    const resolvedDest = path2.resolve(destPath);
    const storageRootWithSep = `${path2.resolve(STORAGE_DIR)}${path2.sep}`;
    if (!isPathInsideDir(resolvedDest, STORAGE_DIR) || !resolvedDest.startsWith(storageRootWithSep) || isProtectedStoragePath(resolvedDest)) {
      reject(new Error(`Ruta de destino fuera de directorio permitido: ${entry.fileName}`));
      return;
    }
    fs2.mkdirSync(path2.dirname(resolvedDest), { recursive: true });
    const tmpDest = `${resolvedDest}.restore-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString("hex")}`;
    zipfile.openReadStream(entry, (err, readStream) => {
      if (err || !readStream) {
        reject(err || new Error(`Error leyendo ${entry.fileName}`));
        return;
      }
      const writeStream = fs2.createWriteStream(tmpDest);
      let written = 0;
      let settled = false;
      const fail = (error) => {
        if (settled) return;
        settled = true;
        readStream.destroy();
        writeStream.destroy();
        try {
          if (fs2.existsSync(tmpDest)) fs2.unlinkSync(tmpDest);
        } catch {
        }
        reject(error);
      };
      readStream.on("data", (chunk) => {
        written += chunk.length;
        if (written > maxBytes) {
          fail(new Error(`Archivo extra\xEDdo supera el tama\xF1o permitido: ${entry.fileName}`));
        }
      });
      readStream.on("error", fail);
      writeStream.on("error", fail);
      writeStream.on("finish", () => {
        if (settled) return;
        try {
          if (fs2.existsSync(resolvedDest)) {
            const st = fs2.lstatSync(resolvedDest);
            if (st.isSymbolicLink()) {
              fail(new Error("No se permite sobrescribir enlaces simb\xF3licos."));
              return;
            }
          }
          fs2.renameSync(tmpDest, resolvedDest);
          settled = true;
          resolve(written);
        } catch (renameErr) {
          fail(renameErr instanceof Error ? renameErr : new Error("Error guardando archivo"));
        }
      });
      readStream.pipe(writeStream);
    });
  });
  const parseRestoreBundlePrefix = (normalizedPath) => {
    if (normalizedPath.startsWith("clientes/")) {
      const rest = normalizedPath.slice("clientes/".length);
      const slashIdx = rest.indexOf("/");
      if (slashIdx <= 0) return null;
      const clientDirSeg = rest.slice(0, slashIdx);
      const subPath = rest.slice(slashIdx + 1);
      return { prefix: `clientes/${clientDirSeg}/`, subPath };
    }
    return { prefix: "", subPath: normalizedPath };
  };
  const inspectBackupZipOnDisk = (zipFilePath) => new Promise((resolve, reject) => {
    if (!hasZipMagicHeader(zipFilePath)) {
      reject(new Error("El archivo subido no es un archivo ZIP v\xE1lido."));
      return;
    }
    yauzl.open(zipFilePath, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
      if (openErr || !zipfile) {
        reject(openErr || new Error("No se pudo abrir el archivo ZIP de backup."));
        return;
      }
      const buckets = /* @__PURE__ */ new Map();
      const warnings = [];
      let rootManifest = null;
      let entryCount = 0;
      let totalUncompressed = 0;
      let settled = false;
      const fail = (err) => {
        if (settled) return;
        settled = true;
        try {
          zipfile.close();
        } catch {
        }
        reject(err);
      };
      const getOrCreateBucket = (prefix) => {
        let b = buckets.get(prefix);
        if (!b) {
          b = { prefix, physicalFilesCount: 0, physicalFilesBytes: 0 };
          buckets.set(prefix, b);
        }
        return b;
      };
      zipfile.readEntry();
      zipfile.on("entry", (entry) => {
        if (settled) return;
        entryCount++;
        if (entryCount > RESTORE_MAX_ENTRIES) {
          fail(new Error("El archivo ZIP supera el l\xEDmite m\xE1ximo de entradas permitidas."));
          return;
        }
        if (isZipEntrySymlink(entry)) {
          warnings.push(`Entrada ignorada por seguridad (enlace simb\xF3lico): ${entry.fileName}`);
          zipfile.readEntry();
          return;
        }
        const safeInfo = normalizeSafeZipEntryPath(entry.fileName);
        if (!safeInfo) {
          fail(new Error(`Ruta insegura detectada en el archivo ZIP: ${entry.fileName}`));
          return;
        }
        if (safeInfo.isDir) {
          zipfile.readEntry();
          return;
        }
        totalUncompressed += entry.uncompressedSize;
        if (totalUncompressed > RESTORE_MAX_TOTAL_UNCOMPRESSED_BYTES) {
          fail(new Error("El tama\xF1o descomprimido del backup supera el l\xEDmite permitido (4 GB)."));
          return;
        }
        const parsedLoc = parseRestoreBundlePrefix(safeInfo.path);
        if (!parsedLoc) {
          zipfile.readEntry();
          return;
        }
        const { prefix, subPath } = parsedLoc;
        const jsonTargets = /* @__PURE__ */ new Set([
          "backup-manifest.json",
          "datos/cliente.json",
          "datos/usuarios.json",
          "datos/explotaciones-zonas-vuelos-acopios.json",
          "datos/materiales.json",
          "datos/indices-archivos.json"
        ]);
        if (jsonTargets.has(subPath)) {
          readZipEntryBuffer(zipfile, entry, RESTORE_MAX_JSON_BYTES).then((buf) => {
            if (settled) return;
            let parsedJson;
            try {
              parsedJson = JSON.parse(buf.toString("utf-8"));
            } catch {
              throw new Error(`JSON inv\xE1lido dentro del backup (${safeInfo.path}).`);
            }
            if (prefix === "" && subPath === "backup-manifest.json") {
              if (parsedJson && typeof parsedJson === "object") {
                rootManifest = parsedJson;
              }
            }
            const bucket = getOrCreateBucket(prefix);
            if (subPath === "backup-manifest.json" && parsedJson && typeof parsedJson === "object") {
              bucket.manifest = parsedJson;
            } else if (subPath === "datos/cliente.json" && parsedJson && typeof parsedJson === "object") {
              bucket.cliente = parsedJson;
            } else if (subPath === "datos/usuarios.json" && Array.isArray(parsedJson)) {
              bucket.usuarios = parsedJson;
            } else if (subPath === "datos/explotaciones-zonas-vuelos-acopios.json" && parsedJson && typeof parsedJson === "object") {
              bucket.portal = parsedJson;
            } else if (subPath === "datos/materiales.json" && parsedJson && typeof parsedJson === "object") {
              bucket.materiales = parsedJson;
            } else if (subPath === "datos/indices-archivos.json" && parsedJson && typeof parsedJson === "object") {
              bucket.indices = parsedJson;
            }
            zipfile.readEntry();
          }).catch((readErr) => {
            fail(readErr instanceof Error ? readErr : new Error("Error leyendo metadata del ZIP."));
          });
          return;
        }
        if (subPath.startsWith("archivos/")) {
          const bucket = getOrCreateBucket(prefix);
          bucket.physicalFilesCount++;
          bucket.physicalFilesBytes += entry.uncompressedSize;
        }
        zipfile.readEntry();
      });
      zipfile.on("end", () => {
        if (settled) return;
        settled = true;
        const bundles = [];
        for (const [prefix, bucket] of buckets.entries()) {
          if (!bucket.cliente || typeof bucket.cliente.name !== "string") continue;
          const bundleKey = prefix ? prefix.replace(/^clientes\//, "").replace(/\/$/, "") : `single_${bucket.cliente.id || "root"}`;
          bundles.push({
            bundleKey,
            archivePrefix: prefix,
            manifest: bucket.manifest || null,
            client: bucket.cliente,
            users: Array.isArray(bucket.usuarios) ? bucket.usuarios : [],
            quarries: Array.isArray(bucket.portal?.quarries) ? bucket.portal.quarries : [],
            zones: Array.isArray(bucket.portal?.zones) ? bucket.portal.zones : [],
            surveys: Array.isArray(bucket.portal?.surveys) ? bucket.portal.surveys : [],
            stockpiles: Array.isArray(bucket.portal?.stockpiles) ? bucket.portal.stockpiles : [],
            materialsPayload: bucket.materiales || null,
            deliverables: Array.isArray(bucket.indices?.deliverables) ? bucket.indices.deliverables : [],
            stockpilePhotos: Array.isArray(bucket.indices?.stockpilePhotos) ? bucket.indices.stockpilePhotos : [],
            flightPhotos: Array.isArray(bucket.indices?.flightPhotos) ? bucket.indices.flightPhotos : [],
            zonePhotos: Array.isArray(bucket.indices?.zonePhotos) ? bucket.indices.zonePhotos : [],
            flightDxfs: Array.isArray(bucket.indices?.flightDxfOverlays) ? bucket.indices.flightDxfOverlays : [],
            physicalFilesCount: bucket.physicalFilesCount,
            physicalFilesBytes: bucket.physicalFilesBytes
          });
        }
        if (bundles.length === 0) {
          reject(
            new Error(
              "El archivo ZIP no contiene ning\xFAn respaldo v\xE1lido del portal INGEODRON (falta datos/cliente.json)."
            )
          );
          return;
        }
        const hasMultiPrefix = bundles.some((b) => b.archivePrefix.startsWith("clientes/"));
        const generatedAt = (rootManifest && typeof rootManifest.generatedAt === "string" ? rootManifest.generatedAt : null) || (bundles[0]?.manifest && typeof bundles[0].manifest.generatedAt === "string" ? bundles[0].manifest.generatedAt : null);
        resolve({
          format: hasMultiPrefix ? "multi" : "single",
          generatedAt,
          bundles,
          warnings
        });
      });
      zipfile.on("error", (zipErr) => {
        fail(zipErr instanceof Error ? zipErr : new Error("Archivo ZIP da\xF1ado o inv\xE1lido."));
      });
    });
  });
  const matchBackupClientToExisting = (incoming, existingClients) => {
    const incomingCode = String(incoming.code || "").trim().toLowerCase();
    const incomingCif = String(incoming.cif || "").trim().toUpperCase();
    const byId = existingClients.find((c) => c.id === incoming.id);
    if (byId) {
      const byIdCode = String(byId.code || "").trim().toLowerCase();
      const byIdCif = String(byId.cif || "").trim().toUpperCase();
      const byIdName = String(byId.name || "").trim().toLowerCase();
      const incomingName = String(incoming.name || "").trim().toLowerCase();
      if (incomingCode && byIdCode === incomingCode || incomingCif && byIdCif === incomingCif || incomingName && byIdName === incomingName) {
        return { matchStatus: "exact_id", matchedClient: byId };
      }
    }
    if (incomingCode) {
      const byCode = existingClients.find(
        (c) => String(c.code || "").trim().toLowerCase() === incomingCode
      );
      if (byCode) {
        return { matchStatus: "matched_code_or_cif", matchedClient: byCode };
      }
    }
    if (incomingCif) {
      const byCif = existingClients.find(
        (c) => String(c.cif || "").trim().toUpperCase() === incomingCif
      );
      if (byCif) {
        return { matchStatus: "matched_code_or_cif", matchedClient: byCif };
      }
    }
    return { matchStatus: "new_client", matchedClient: null };
  };
  app.post(
    "/api/clients/backup/inspect",
    requireAuth,
    requireAdmin,
    uploadRestoreZip.single("file"),
    async (req, res) => {
      cleanupExpiredStagedRestores();
      const uploadedPath = req.file?.path;
      const authUser = req.authUser;
      if (!uploadedPath) {
        res.status(400).json({ error: "Debes seleccionar un archivo ZIP de copia de seguridad." });
        return;
      }
      try {
        const inspected = await inspectBackupZipOnDisk(uploadedPath);
        const existingClients = readClients();
        const stagingId = crypto.randomBytes(24).toString("hex");
        stagedRestores.set(stagingId, {
          filePath: uploadedPath,
          originalName: req.file?.originalname || "backup.zip",
          userId: authUser.userId,
          expiresAt: Date.now() + RESTORE_STAGING_TTL_MS
        });
        res.json({
          stagingId,
          fileName: req.file?.originalname || "backup.zip",
          fileSizeBytes: req.file?.size || 0,
          format: inspected.format,
          generatedAt: inspected.generatedAt,
          warnings: inspected.warnings,
          clients: inspected.bundles.map((b) => {
            const match = matchBackupClientToExisting(b.client, existingClients);
            return {
              bundleKey: b.bundleKey,
              originalClientId: b.client.id,
              code: b.client.code || "",
              name: b.client.name,
              cif: b.client.cif || "",
              matchStatus: match.matchStatus,
              existingClient: match.matchedClient ? {
                id: match.matchedClient.id,
                code: match.matchedClient.code,
                name: match.matchedClient.name,
                cif: match.matchedClient.cif
              } : null,
              counts: {
                users: b.users.length,
                quarries: b.quarries.length,
                zones: b.zones.length,
                surveys: b.surveys.length,
                stockpiles: b.stockpiles.length,
                deliverables: b.deliverables.length,
                stockpilePhotos: b.stockpilePhotos.length,
                flightPhotos: b.flightPhotos.length,
                zonePhotos: b.zonePhotos.length,
                flightDxfOverlays: b.flightDxfs.length,
                physicalFilesInZip: b.physicalFilesCount,
                physicalFilesBytes: b.physicalFilesBytes
              }
            };
          })
        });
      } catch (err) {
        try {
          if (isPathInsideDir(uploadedPath, RESTORE_STAGING_DIR) && fs2.existsSync(uploadedPath)) {
            fs2.unlinkSync(uploadedPath);
          }
        } catch {
        }
        res.status(400).json({
          error: err instanceof Error ? err.message : "No se pudo analizar el archivo ZIP de copia de seguridad."
        });
      }
    }
  );
  app.post(
    "/api/clients/backup/restore",
    requireAuth,
    requireAdmin,
    uploadRestoreZip.single("file"),
    async (req, res) => {
      cleanupExpiredStagedRestores();
      const authUser = req.authUser;
      const directUploadPath = req.file?.path;
      const requestedStagingId = typeof req.body?.stagingId === "string" ? req.body.stagingId.trim() : "";
      let zipFilePath = "";
      let stagedEntryKey = "";
      if (directUploadPath) {
        zipFilePath = directUploadPath;
      } else if (requestedStagingId) {
        const staged = stagedRestores.get(requestedStagingId);
        if (!staged || staged.userId !== authUser.userId || staged.expiresAt <= Date.now()) {
          res.status(400).json({
            error: "La sesi\xF3n temporal de an\xE1lisis ha expirado. Vuelve a seleccionar el archivo ZIP."
          });
          return;
        }
        if (!isPathInsideDir(staged.filePath, RESTORE_STAGING_DIR) || !fs2.existsSync(staged.filePath)) {
          stagedRestores.delete(requestedStagingId);
          res.status(400).json({
            error: "El archivo temporal ya no est\xE1 disponible. Sube el ZIP nuevamente."
          });
          return;
        }
        zipFilePath = staged.filePath;
        stagedEntryKey = requestedStagingId;
      } else {
        res.status(400).json({ error: "Debes proporcionar un archivo ZIP o un an\xE1lisis previo." });
        return;
      }
      try {
        const rawMode = String(req.body?.conflictMode || "update_existing").trim();
        const conflictMode = rawMode === "skip_existing" || rawMode === "import_as_new" ? rawMode : "update_existing";
        let selectedBundleKeySet = null;
        let rawSelectedKeys = req.body?.selectedBundleKeys;
        if (typeof rawSelectedKeys === "string") {
          const rawStr = rawSelectedKeys;
          try {
            rawSelectedKeys = JSON.parse(rawStr);
          } catch {
            rawSelectedKeys = rawStr.split(",").map((s) => s.trim()).filter(Boolean);
          }
        }
        if (Array.isArray(rawSelectedKeys) && rawSelectedKeys.length > 0) {
          selectedBundleKeySet = new Set(
            rawSelectedKeys.map((k) => String(k || "").trim()).filter(Boolean)
          );
        }
        const inspected = await inspectBackupZipOnDisk(zipFilePath);
        const bundlesToProcess = selectedBundleKeySet ? inspected.bundles.filter((b) => selectedBundleKeySet.has(b.bundleKey)) : inspected.bundles;
        if (bundlesToProcess.length === 0) {
          res.status(400).json({
            error: "No hay clientes seleccionados que coincidan con el contenido del backup."
          });
          return;
        }
        let nextClients = readClients();
        let nextUsers = readUsers();
        const portalData = readPortalData();
        let nextQuarries = [...portalData.quarries];
        let nextZones = [...portalData.zones];
        let nextSurveys = [...portalData.surveys];
        let nextStockpiles = [...portalData.stockpiles];
        const materialsStore = readMaterialsStore();
        let nextDeliverables = readRawDeliverablesIndex();
        let nextStockpilePhotos = readRawStockpilePhotosIndex();
        let nextFlightPhotos = readRawFlightPhotosIndex();
        let nextZonePhotos = readRawZonePhotosIndex();
        let nextFlightDxfs = readRawFlightDxfIndex();
        const restoredClientsSummary = [];
        const skippedClientsSummary = [];
        const warnings = [...inspected.warnings];
        const extractionTargetsByPrefix = /* @__PURE__ */ new Map();
        const makeAllocatedId = (preferredId, usedSet, maxRef) => {
          if (Number.isInteger(preferredId) && preferredId > 0 && !usedSet.has(preferredId)) {
            usedSet.add(preferredId);
            if (preferredId > maxRef.val) maxRef.val = preferredId;
            return preferredId;
          }
          maxRef.val += 1;
          while (usedSet.has(maxRef.val)) {
            maxRef.val += 1;
          }
          usedSet.add(maxRef.val);
          return maxRef.val;
        };
        for (const bundle of bundlesToProcess) {
          const match = matchBackupClientToExisting(bundle.client, nextClients);
          if (conflictMode === "skip_existing" && match.matchedClient) {
            skippedClientsSummary.push({
              code: bundle.client.code || "",
              name: bundle.client.name,
              reason: `Ya existe en el portal (${match.matchedClient.code || `ID ${match.matchedClient.id}`})`
            });
            continue;
          }
          const isUpdatingExisting = conflictMode === "update_existing" && match.matchedClient !== null;
          const preservedUsersByKey = /* @__PURE__ */ new Map();
          if (isUpdatingExisting && match.matchedClient) {
            const targetId = match.matchedClient.id;
            for (const u of nextUsers) {
              if (u.clientId !== targetId) continue;
              preservedUsersByKey.set(`id:${u.id}`, u);
              if (u.username) preservedUsersByKey.set(`un:${u.username.trim().toLowerCase()}`, u);
              if (u.email) preservedUsersByKey.set(`em:${u.email.trim().toLowerCase()}`, u);
            }
            const oldQuarryIds = new Set(
              nextQuarries.filter((q) => q.clientId === targetId).map((q) => q.id)
            );
            const oldZoneIds = new Set(
              nextZones.filter((z) => oldQuarryIds.has(z.quarryId)).map((z) => z.id)
            );
            const oldSurveyIds = new Set(
              nextSurveys.filter((s) => surveyIntersectsZones(s, oldZoneIds)).map((s) => s.id)
            );
            const oldStockpileIds = new Set(
              nextStockpiles.filter((st) => oldSurveyIds.has(st.surveyId)).map((st) => st.id)
            );
            const targetFolder = buildClientFolderName(
              match.matchedClient.code,
              match.matchedClient.name
            );
            nextUsers = nextUsers.filter((u) => u.clientId !== targetId);
            nextQuarries = nextQuarries.filter((q) => q.clientId !== targetId);
            nextZones = nextZones.filter((z) => !oldQuarryIds.has(z.quarryId));
            nextSurveys = nextSurveys.filter((s) => !oldSurveyIds.has(s.id));
            nextStockpiles = nextStockpiles.filter((st) => !oldSurveyIds.has(st.surveyId));
            nextDeliverables = nextDeliverables.filter(
              (d) => !(d.quarryId !== void 0 && oldQuarryIds.has(Number(d.quarryId)) || d.surveyId !== void 0 && oldSurveyIds.has(Number(d.surveyId)) || d.clientFolder === targetFolder)
            );
            nextStockpilePhotos = nextStockpilePhotos.filter(
              (p) => !(p.clientId === targetId || p.surveyId !== void 0 && oldSurveyIds.has(Number(p.surveyId)) || oldStockpileIds.has(Number(p.stockpileId)))
            );
            nextFlightPhotos = nextFlightPhotos.filter(
              (fp) => !(fp.clientId === targetId || oldSurveyIds.has(Number(fp.surveyId)))
            );
            nextZonePhotos = nextZonePhotos.filter(
              (zp) => !(zp.clientId === targetId || zp.quarryId !== void 0 && oldQuarryIds.has(Number(zp.quarryId)) || oldZoneIds.has(Number(zp.zoneId)))
            );
            nextFlightDxfs = nextFlightDxfs.filter(
              (o) => !(o.clientId === targetId || o.quarryId !== void 0 && oldQuarryIds.has(Number(o.quarryId)) || oldSurveyIds.has(Number(o.surveyId)))
            );
            delete materialsStore.byClient[String(targetId)];
          }
          const usedClientIds = new Set(nextClients.map((c) => c.id));
          const maxClientId = { val: nextClients.reduce((m, c) => Math.max(m, c.id), 0) };
          const usedUserIds = new Set(nextUsers.map((u) => u.id));
          const maxUserId = { val: nextUsers.reduce((m, u) => Math.max(m, u.id), 0) };
          const usedQuarryIds = new Set(nextQuarries.map((q) => q.id));
          const maxQuarryId = { val: nextQuarries.reduce((m, q) => Math.max(m, q.id), 0) };
          const usedZoneIds = new Set(nextZones.map((z) => z.id));
          const maxZoneId = { val: nextZones.reduce((m, z) => Math.max(m, z.id), 0) };
          const usedSurveyIds = new Set(nextSurveys.map((s) => s.id));
          const maxSurveyId = { val: nextSurveys.reduce((m, s) => Math.max(m, s.id), 0) };
          const usedStockpileIds = new Set(nextStockpiles.map((st) => st.id));
          const maxStockpileId = { val: nextStockpiles.reduce((m, st) => Math.max(m, st.id), 0) };
          const usedDeliverableIds = new Set(nextDeliverables.map((d) => Number(d.id)));
          const maxDeliverableId = {
            val: nextDeliverables.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0)
          };
          const targetClientId = isUpdatingExisting && match.matchedClient ? match.matchedClient.id : makeAllocatedId(
            conflictMode === "import_as_new" ? -1 : Number(bundle.client.id),
            usedClientIds,
            maxClientId
          );
          let finalCode = String(bundle.client.code || "").trim();
          let finalName = String(bundle.client.name || "").trim() || `Cliente ${targetClientId}`;
          if (conflictMode === "import_as_new") {
            const existingCodesLower = new Set(
              nextClients.map((c) => String(c.code || "").trim().toLowerCase()).filter(Boolean)
            );
            const baseCode = finalCode || `C${100 + targetClientId}`;
            let candidateCode = existingCodesLower.has(baseCode.toLowerCase()) ? `${baseCode}-R` : baseCode;
            let n = 2;
            while (existingCodesLower.has(candidateCode.toLowerCase())) {
              candidateCode = `${baseCode}-R${n++}`;
            }
            finalCode = candidateCode;
            if (nextClients.some(
              (c) => String(c.name || "").trim().toLowerCase() === finalName.toLowerCase()
            )) {
              finalName = `${finalName} (Restaurado)`;
            }
          } else if (!finalCode) {
            finalCode = `C${100 + targetClientId}`;
          }
          const { clientFolder: targetClientFolder } = ensureClientDirectoryOnDisk(
            finalCode,
            finalName
          );
          const knownOldFolders = /* @__PURE__ */ new Set();
          knownOldFolders.add(buildClientFolderName(bundle.client.code, bundle.client.name));
          if (Array.isArray(bundle.manifest?.client && bundle.manifest.client.folderNames)) {
            for (const fn of bundle.manifest.client.folderNames) {
              if (typeof fn === "string" && fn.trim()) {
                knownOldFolders.add(sanitizeFolderSegment(fn));
              }
            }
          }
          const restoredClientRecord = {
            ...bundle.client,
            id: targetClientId,
            code: finalCode,
            name: finalName
          };
          if (typeof restoredClientRecord.logoUrl === "string" && restoredClientRecord.logoUrl.startsWith("/api/clients/")) {
            restoredClientRecord.logoUrl = `/api/clients/${targetClientId}/logo?v=${Date.now()}`;
          }
          if (isUpdatingExisting) {
            nextClients = nextClients.map(
              (c) => c.id === targetClientId ? restoredClientRecord : c
            );
          } else {
            nextClients.push(restoredClientRecord);
          }
          const quarryIdMap = /* @__PURE__ */ new Map();
          for (const q of bundle.quarries) {
            const oldId = Number(q.id);
            const newId = makeAllocatedId(oldId, usedQuarryIds, maxQuarryId);
            quarryIdMap.set(oldId, newId);
            nextQuarries.push({ ...q, id: newId, clientId: targetClientId });
          }
          const zoneIdMap = /* @__PURE__ */ new Map();
          for (const z of bundle.zones) {
            const oldId = Number(z.id);
            const newId = makeAllocatedId(oldId, usedZoneIds, maxZoneId);
            zoneIdMap.set(oldId, newId);
            const mappedQuarryId = quarryIdMap.get(Number(z.quarryId)) ?? Number(z.quarryId);
            const nextZone = { ...z, id: newId, quarryId: mappedQuarryId };
            if (typeof nextZone.photoUrl === "string" && nextZone.photoUrl.startsWith("/api/zone-photos/")) {
              nextZone.photoUrl = `/api/zone-photos/${newId}`;
            }
            nextZones.push(nextZone);
          }
          const surveyIdMap = /* @__PURE__ */ new Map();
          for (const s of bundle.surveys) {
            const oldId = Number(s.id);
            const newId = makeAllocatedId(oldId, usedSurveyIds, maxSurveyId);
            surveyIdMap.set(oldId, newId);
            const mappedPrimaryZone = s.zoneId !== void 0 ? zoneIdMap.get(Number(s.zoneId)) ?? Number(s.zoneId) : void 0;
            const rawZoneIds = normalizeSurveyZoneIds(s);
            const mappedZoneIds = rawZoneIds.map((zid) => zoneIdMap.get(zid) ?? zid);
            let mappedZonePhotos = s.zonePhotos;
            if (s.zonePhotos && typeof s.zonePhotos === "object") {
              const nextZpMap = {};
              for (const [kStr, val] of Object.entries(s.zonePhotos)) {
                const oldZid = Number(kStr);
                const newZid = zoneIdMap.get(oldZid) ?? oldZid;
                if (val) {
                  nextZpMap[newZid] = {
                    ...val,
                    zoneId: newZid,
                    ...typeof val.photoUrl === "string" && val.photoUrl.startsWith("/api/flight-photos/") ? { photoUrl: `/api/flight-photos/${newId}?zoneId=${newZid}` } : {}
                  };
                }
              }
              mappedZonePhotos = nextZpMap;
            }
            const nextSurvey = {
              ...s,
              id: newId,
              ...mappedPrimaryZone !== void 0 ? { zoneId: mappedPrimaryZone } : {},
              ...mappedZoneIds.length > 0 ? { zoneIds: mappedZoneIds } : {},
              ...mappedZonePhotos ? { zonePhotos: mappedZonePhotos } : {},
              ...typeof s.photoUrl === "string" && s.photoUrl.startsWith("/api/flight-photos/") ? { photoUrl: `/api/flight-photos/${newId}` } : {}
            };
            nextSurveys.push(nextSurvey);
          }
          const stockpileIdMap = /* @__PURE__ */ new Map();
          for (const st of bundle.stockpiles) {
            const oldId = Number(st.id);
            const newId = makeAllocatedId(oldId, usedStockpileIds, maxStockpileId);
            stockpileIdMap.set(oldId, newId);
            const mappedSurveyId = surveyIdMap.get(Number(st.surveyId)) ?? Number(st.surveyId);
            const mappedZoneId = st.zoneId !== void 0 ? zoneIdMap.get(Number(st.zoneId)) ?? Number(st.zoneId) : void 0;
            nextStockpiles.push({
              ...st,
              id: newId,
              surveyId: mappedSurveyId,
              ...mappedZoneId !== void 0 ? { zoneId: mappedZoneId } : {},
              ...typeof st.photoUrl === "string" && st.photoUrl.startsWith("/api/stockpile-photos/") ? { photoUrl: `/api/stockpile-photos/${newId}` } : {}
            });
          }
          if (bundle.materialsPayload?.usesCustomCatalog && Array.isArray(bundle.materialsPayload.customMaterials)) {
            materialsStore.byClient[String(targetClientId)] = bundle.materialsPayload.customMaterials;
          }
          const existingUsernamesLower = new Set(
            nextUsers.map((u) => String(u.username || "").trim().toLowerCase()).filter(Boolean)
          );
          const existingEmailsLower = new Set(
            nextUsers.map((u) => String(u.email || "").trim().toLowerCase()).filter(Boolean)
          );
          for (const u of bundle.users) {
            const newUserId = makeAllocatedId(
              conflictMode === "import_as_new" ? -1 : Number(u.id),
              usedUserIds,
              maxUserId
            );
            const preserved = preservedUsersByKey.get(`id:${u.id}`) || (u.username ? preservedUsersByKey.get(`un:${u.username.trim().toLowerCase()}`) : void 0) || (u.email ? preservedUsersByKey.get(`em:${u.email.trim().toLowerCase()}`) : void 0);
            let safeUsername = String(u.username || "").trim();
            if (safeUsername && existingUsernamesLower.has(safeUsername.toLowerCase())) {
              let suffix = 2;
              while (existingUsernamesLower.has(`${safeUsername}_r${suffix}`.toLowerCase())) {
                suffix++;
              }
              safeUsername = `${safeUsername}_r${suffix}`;
              warnings.push(
                `Usuario "${u.username}" renombrado a "${safeUsername}" para evitar colisi\xF3n.`
              );
            }
            if (safeUsername) existingUsernamesLower.add(safeUsername.toLowerCase());
            let safeEmail = String(u.email || "").trim();
            if (safeEmail && existingEmailsLower.has(safeEmail.toLowerCase())) {
              const atIdx = safeEmail.indexOf("@");
              const prefixPart = atIdx > 0 ? safeEmail.slice(0, atIdx) : safeEmail;
              const domainPart = atIdx > 0 ? safeEmail.slice(atIdx) : "";
              let suffix = 2;
              while (existingEmailsLower.has(`${prefixPart}+r${suffix}${domainPart}`.toLowerCase())) {
                suffix++;
              }
              safeEmail = `${prefixPart}+r${suffix}${domainPart}`;
              warnings.push(
                `Email "${u.email}" ajustado a "${safeEmail}" para evitar colisi\xF3n.`
              );
            }
            if (safeEmail) existingEmailsLower.add(safeEmail.toLowerCase());
            nextUsers.push({
              ...u,
              id: newUserId,
              clientId: targetClientId,
              role: "client",
              username: safeUsername || `user${newUserId}`,
              email: safeEmail,
              ...preserved?.passwordHash ? { passwordHash: preserved.passwordHash } : {},
              ...preserved?.directLinkTokenId ? {
                directLinkTokenId: preserved.directLinkTokenId,
                directLinkActivatedAt: preserved.directLinkActivatedAt,
                directLinkValidityDays: preserved.directLinkValidityDays,
                directLinkExpiresAt: preserved.directLinkExpiresAt
              } : {}
            });
          }
          for (const d of bundle.deliverables) {
            if (d.clientFolder) knownOldFolders.add(sanitizeFolderSegment(d.clientFolder));
            const newId = makeAllocatedId(
              conflictMode === "import_as_new" ? -1 : Number(d.id),
              usedDeliverableIds,
              maxDeliverableId
            );
            const mappedQuarryId = d.quarryId !== void 0 ? quarryIdMap.get(Number(d.quarryId)) ?? Number(d.quarryId) : void 0;
            const mappedSurveyId = d.surveyId !== void 0 ? surveyIdMap.get(Number(d.surveyId)) ?? Number(d.surveyId) : void 0;
            const storedFileName = sanitizeFileName(
              d.storedFileName || path2.basename(d.relativePath || d.fileName || `entregable_${newId}`)
            );
            const subFolder = d.flightSubFolder ? sanitizeFlightSubFolderSegment(d.flightSubFolder) : "";
            const nextRelativePath = subFolder ? `storage/${targetClientFolder}/${subFolder}/${storedFileName}` : `storage/${targetClientFolder}/${storedFileName}`;
            const nextShareUrl = subFolder ? `/files/${encodeURIComponent(targetClientFolder)}/${encodeURIComponent(subFolder)}/${encodeURIComponent(storedFileName)}` : `/files/${encodeURIComponent(targetClientFolder)}/${encodeURIComponent(storedFileName)}`;
            const nextFileUrl = d.isServerStored || typeof d.fileUrl === "string" && d.fileUrl.startsWith("/api/deliverables/") ? `/api/deliverables/${newId}/download` : d.fileUrl;
            nextDeliverables.push({
              ...d,
              id: newId,
              clientCode: finalCode,
              clientName: finalName,
              clientFolder: targetClientFolder,
              storedFileName,
              relativePath: nextRelativePath,
              shareUrl: nextShareUrl,
              fileUrl: nextFileUrl,
              ...mappedQuarryId !== void 0 ? { quarryId: mappedQuarryId } : {},
              ...mappedSurveyId !== void 0 ? { surveyId: mappedSurveyId } : {}
            });
          }
          for (const p of bundle.stockpilePhotos) {
            if (p.clientFolder) knownOldFolders.add(sanitizeFolderSegment(p.clientFolder));
            const mappedStockpileId = stockpileIdMap.get(Number(p.stockpileId)) ?? Number(p.stockpileId);
            const mappedSurveyId = p.surveyId !== void 0 ? surveyIdMap.get(Number(p.surveyId)) ?? Number(p.surveyId) : void 0;
            const storedFileName = sanitizeFileName(
              p.storedFileName || path2.basename(p.relativePath || p.fileName || "foto_acopio.jpg")
            );
            const subFolder = p.flightSubFolder ? sanitizeFlightSubFolderSegment(p.flightSubFolder) : "";
            const nextRelativePath = subFolder ? `storage/${targetClientFolder}/${subFolder}/imagenes_acopios/${storedFileName}` : `storage/${targetClientFolder}/imagenes_acopios/${storedFileName}`;
            nextStockpilePhotos.push({
              ...p,
              clientId: targetClientId,
              clientCode: finalCode,
              clientName: finalName,
              clientFolder: targetClientFolder,
              stockpileId: mappedStockpileId,
              storedFileName,
              relativePath: nextRelativePath,
              ...mappedSurveyId !== void 0 ? { surveyId: mappedSurveyId } : {},
              photoUrl: `/api/stockpile-photos/${mappedStockpileId}`
            });
          }
          for (const fp of bundle.flightPhotos) {
            if (fp.clientFolder) knownOldFolders.add(sanitizeFolderSegment(fp.clientFolder));
            const mappedSurveyId = surveyIdMap.get(Number(fp.surveyId)) ?? Number(fp.surveyId);
            const mappedZoneId = fp.zoneId !== void 0 && fp.zoneId !== null ? zoneIdMap.get(Number(fp.zoneId)) ?? Number(fp.zoneId) : fp.zoneId;
            const storedFileName = sanitizeFileName(
              fp.storedFileName || path2.basename(fp.relativePath || fp.fileName || "foto_vuelo.jpg")
            );
            const subFolder = fp.flightSubFolder ? sanitizeFlightSubFolderSegment(fp.flightSubFolder) : "";
            const nextRelativePath = subFolder ? `storage/${targetClientFolder}/${subFolder}/imagenes_vuelo/${storedFileName}` : `storage/${targetClientFolder}/imagenes_vuelo/${storedFileName}`;
            nextFlightPhotos.push({
              ...fp,
              clientId: targetClientId,
              clientCode: finalCode,
              clientName: finalName,
              clientFolder: targetClientFolder,
              surveyId: mappedSurveyId,
              zoneId: mappedZoneId,
              storedFileName,
              relativePath: nextRelativePath,
              photoUrl: mappedZoneId !== void 0 && mappedZoneId !== null ? `/api/flight-photos/${mappedSurveyId}?zoneId=${mappedZoneId}` : `/api/flight-photos/${mappedSurveyId}`
            });
          }
          for (const zp of bundle.zonePhotos) {
            if (zp.clientFolder) knownOldFolders.add(sanitizeFolderSegment(zp.clientFolder));
            const mappedZoneId = zoneIdMap.get(Number(zp.zoneId)) ?? Number(zp.zoneId);
            const mappedQuarryId = zp.quarryId !== void 0 ? quarryIdMap.get(Number(zp.quarryId)) ?? Number(zp.quarryId) : void 0;
            const storedFileName = sanitizeFileName(
              zp.storedFileName || path2.basename(zp.relativePath || zp.fileName || "foto_zona.jpg")
            );
            nextZonePhotos.push({
              ...zp,
              clientId: targetClientId,
              clientCode: finalCode,
              clientName: finalName,
              clientFolder: targetClientFolder,
              zoneId: mappedZoneId,
              storedFileName,
              relativePath: `storage/${targetClientFolder}/imagenes_zonas/${storedFileName}`,
              ...mappedQuarryId !== void 0 ? { quarryId: mappedQuarryId } : {},
              photoUrl: `/api/zone-photos/${mappedZoneId}`
            });
          }
          for (const o of bundle.flightDxfs) {
            if (o.clientFolder) knownOldFolders.add(sanitizeFolderSegment(o.clientFolder));
            const mappedSurveyId = surveyIdMap.get(Number(o.surveyId)) ?? Number(o.surveyId);
            const mappedQuarryId = o.quarryId !== void 0 ? quarryIdMap.get(Number(o.quarryId)) ?? Number(o.quarryId) : void 0;
            const storedFileName = sanitizeFileName(
              o.storedFileName || path2.basename(o.relativePath || o.fileName || "acopios.dxf")
            );
            const subFolder = o.flightSubFolder ? sanitizeFlightSubFolderSegment(o.flightSubFolder) : "";
            const nextRelativePath = subFolder ? `storage/${targetClientFolder}/${subFolder}/dxf_acopios/${storedFileName}` : `storage/${targetClientFolder}/dxf_acopios/${storedFileName}`;
            const mappedPolygons = Array.isArray(o.polygons) ? o.polygons.map((poly) => ({
              ...poly,
              ...poly.stockpileId !== void 0 && poly.stockpileId !== null ? { stockpileId: stockpileIdMap.get(Number(poly.stockpileId)) ?? poly.stockpileId } : {}
            })) : o.polygons;
            nextFlightDxfs.push({
              ...o,
              clientId: targetClientId,
              clientCode: finalCode,
              clientName: finalName,
              clientFolder: targetClientFolder,
              surveyId: mappedSurveyId,
              storedFileName,
              relativePath: nextRelativePath,
              polygons: mappedPolygons,
              ...mappedQuarryId !== void 0 ? { quarryId: mappedQuarryId } : {}
            });
          }
          extractionTargetsByPrefix.set(bundle.archivePrefix, {
            archivePrefix: bundle.archivePrefix,
            targetClientId,
            targetClientFolder,
            knownOldFolders
          });
          restoredClientsSummary.push({
            originalClientId: bundle.client.id,
            restoredClientId: targetClientId,
            code: finalCode,
            name: finalName,
            action: isUpdatingExisting ? "updated" : "created",
            clientFolder: targetClientFolder,
            counts: {
              users: bundle.users.length,
              quarries: bundle.quarries.length,
              zones: bundle.zones.length,
              surveys: bundle.surveys.length,
              stockpiles: bundle.stockpiles.length,
              deliverables: bundle.deliverables.length,
              photos: bundle.stockpilePhotos.length + bundle.flightPhotos.length + bundle.zonePhotos.length,
              dxfs: bundle.flightDxfs.length
            }
          });
        }
        let restoredFilesCount = 0;
        let restoredBytes = 0;
        if (extractionTargetsByPrefix.size > 0) {
          await new Promise((resolve, reject) => {
            yauzl.open(zipFilePath, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
              if (openErr || !zipfile) {
                reject(openErr || new Error("No se pudo abrir el ZIP para extraer archivos."));
                return;
              }
              let settled = false;
              const fail = (err) => {
                if (settled) return;
                settled = true;
                try {
                  zipfile.close();
                } catch {
                }
                reject(err);
              };
              zipfile.readEntry();
              zipfile.on("entry", (entry) => {
                if (settled) return;
                if (isZipEntrySymlink(entry)) {
                  zipfile.readEntry();
                  return;
                }
                const safeInfo = normalizeSafeZipEntryPath(entry.fileName);
                if (!safeInfo || safeInfo.isDir) {
                  zipfile.readEntry();
                  return;
                }
                const parsedLoc = parseRestoreBundlePrefix(safeInfo.path);
                if (!parsedLoc) {
                  zipfile.readEntry();
                  return;
                }
                const target = extractionTargetsByPrefix.get(parsedLoc.prefix);
                if (!target || !parsedLoc.subPath.startsWith("archivos/")) {
                  zipfile.readEntry();
                  return;
                }
                const relArchivos = parsedLoc.subPath.slice("archivos/".length);
                const segments = relArchivos.split("/").filter(Boolean);
                if (segments.length < 2) {
                  zipfile.readEntry();
                  return;
                }
                const categorySeg = segments[0];
                const restSegs = segments.slice(1);
                const rawFileName = restSegs[restSegs.length - 1];
                const safeFile = sanitizeFileName(rawFileName);
                const subDirSegs = restSegs.slice(0, -1).map((seg) => sanitizeFlightSubFolderSegment(seg));
                let destPath = null;
                let isLogoEntry = false;
                if (categorySeg === "logo") {
                  const ext = path2.extname(safeFile).toLowerCase();
                  if (ALLOWED_CLIENT_LOGO_EXTENSIONS.has(ext)) {
                    const logoFileName = `logo${ext}`;
                    destPath = path2.join(STORAGE_DIR, target.targetClientFolder, logoFileName);
                    isLogoEntry = true;
                  }
                } else if (categorySeg === "entregables") {
                  destPath = path2.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    safeFile
                  );
                } else if (categorySeg === "imagenes_acopios") {
                  destPath = path2.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    "imagenes_acopios",
                    safeFile
                  );
                } else if (categorySeg === "imagenes_vuelo") {
                  destPath = path2.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    "imagenes_vuelo",
                    safeFile
                  );
                } else if (categorySeg === "imagenes_zonas") {
                  destPath = path2.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    "imagenes_zonas",
                    safeFile
                  );
                } else if (categorySeg === "dxf_3d") {
                  destPath = path2.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    "dxf_acopios",
                    safeFile
                  );
                } else if (categorySeg === "storage") {
                  const storageSegs = [...restSegs];
                  const isVuelosRoot = storageSegs[0] === "vuelos" && storageSegs.length >= 3;
                  const oldFolderSeg = isVuelosRoot ? storageSegs[1] : storageSegs[0];
                  const innerSegs = isVuelosRoot ? storageSegs.slice(2) : storageSegs.slice(1);
                  if (innerSegs.length > 0 && oldFolderSeg) {
                    const sanitizedInner = innerSegs.map(
                      (s, idx) => idx === innerSegs.length - 1 ? sanitizeFileName(s) : sanitizeFlightSubFolderSegment(s)
                    );
                    destPath = isVuelosRoot ? path2.join(STORAGE_DIR, "vuelos", target.targetClientFolder, ...sanitizedInner) : path2.join(STORAGE_DIR, target.targetClientFolder, ...sanitizedInner);
                  }
                }
                if (!destPath || !isPathInsideDir(destPath, STORAGE_DIR) || isProtectedStoragePath(destPath)) {
                  zipfile.readEntry();
                  return;
                }
                if (isLogoEntry && path2.extname(destPath).toLowerCase() === ".svg") {
                  readZipEntryBuffer(zipfile, entry, MAX_CLIENT_LOGO_SVG_BYTES).then((svgBuf) => {
                    if (!isSvgBufferSafe(svgBuf)) {
                      warnings.push(`Logo SVG omitido por seguridad en ${target.targetClientFolder}.`);
                      zipfile.readEntry();
                      return;
                    }
                    fs2.mkdirSync(path2.dirname(destPath), { recursive: true });
                    fs2.writeFileSync(destPath, svgBuf);
                    removeClientLogoFilesInDir(path2.dirname(destPath), path2.basename(destPath));
                    restoredFilesCount++;
                    restoredBytes += svgBuf.length;
                    target.restoredLogoUrl = `/api/clients/${target.targetClientId}/logo?v=${Date.now()}`;
                    zipfile.readEntry();
                  }).catch(() => {
                    warnings.push(`No se pudo restaurar logo SVG para ${target.targetClientFolder}.`);
                    zipfile.readEntry();
                  });
                  return;
                }
                extractZipEntryToFile(zipfile, entry, destPath, MAX_DELIVERABLE_BYTES).then((bytesWritten) => {
                  if (isLogoEntry) {
                    removeClientLogoFilesInDir(path2.dirname(destPath), path2.basename(destPath));
                    target.restoredLogoUrl = `/api/clients/${target.targetClientId}/logo?v=${Date.now()}`;
                  }
                  restoredFilesCount++;
                  restoredBytes += bytesWritten;
                  zipfile.readEntry();
                }).catch((extractErr) => {
                  warnings.push(
                    `Omitido ${entry.fileName}: ${extractErr instanceof Error ? extractErr.message : "error de escritura"}`
                  );
                  zipfile.readEntry();
                });
              });
              zipfile.on("end", () => {
                if (!settled) {
                  settled = true;
                  resolve();
                }
              });
              zipfile.on("error", (zipErr) => {
                fail(zipErr instanceof Error ? zipErr : new Error("Error leyendo ZIP al restaurar."));
              });
            });
          });
          for (const t of extractionTargetsByPrefix.values()) {
            if (t.restoredLogoUrl) {
              nextClients = nextClients.map(
                (c) => c.id === t.targetClientId ? { ...c, logoUrl: t.restoredLogoUrl } : c
              );
            }
          }
          const clientsWithLogos = resolveClientsWithDiskLogos(nextClients);
          writeClients(clientsWithLogos);
          writeUsers(nextUsers, { allowDirectLinkMutation: true });
          writePortalData({
            quarries: nextQuarries,
            zones: nextZones,
            surveys: nextSurveys,
            stockpiles: nextStockpiles
          });
          writeMaterialsStore(materialsStore);
          writeDeliverablesIndex(nextDeliverables);
          writeStockpilePhotosIndex(nextStockpilePhotos);
          writeFlightPhotosIndex(nextFlightPhotos);
          writeZonePhotosIndex(nextZonePhotos);
          writeFlightDxfIndex(nextFlightDxfs);
        }
        res.json({
          ok: true,
          format: inspected.format,
          generatedAt: inspected.generatedAt,
          restoredClients: restoredClientsSummary,
          skippedClients: skippedClientsSummary,
          restoredFilesCount,
          restoredBytes,
          warnings
        });
      } catch (err) {
        res.status(500).json({
          error: err instanceof Error ? err.message : "Error restaurando la copia de seguridad en el servidor."
        });
      } finally {
        if (stagedEntryKey) {
          stagedRestores.delete(stagedEntryKey);
        }
        try {
          if (zipFilePath && isPathInsideDir(zipFilePath, RESTORE_STAGING_DIR) && fs2.existsSync(zipFilePath)) {
            fs2.unlinkSync(zipFilePath);
          }
        } catch {
        }
      }
    }
  );
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path2.resolve(process.cwd(), "dist");
    const indexHtmlPath = path2.join(distDir, "index.html");
    if (!fs2.existsSync(indexHtmlPath)) {
      console.error(`[Startup] Missing frontend build at ${indexHtmlPath}. Run "npm run build" before starting in production.`);
    }
    app.use(
      express.static(distDir, {
        maxAge: "7d",
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".html")) {
            res.setHeader("Cache-Control", "no-cache");
          } else if (filePath.includes(`${path2.sep}assets${path2.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=604800, immutable");
          }
        }
      })
    );
    app.get("*", (req, res, next) => {
      if (req.path.startsWith("/api/") || req.path.startsWith("/files/")) {
        next();
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(indexHtmlPath);
    });
  }
  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`INGEODRON server listening on http://0.0.0.0:${PORT}`);
    console.log(`Shared deliverables directory: ${STORAGE_DIR}`);
    console.log(`Client file isolation and authentication active.`);
  });
  const shutdown = (signal) => {
    console.log(`Received ${signal}, closing INGEODRON server...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5e3).unref();
  };
  process.on("SIGTERM", () => shutdown("SIGTERM"));
  process.on("SIGINT", () => shutdown("SIGINT"));
}
startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
