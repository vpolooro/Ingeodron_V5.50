import * as THREE from 'three';
import { scenePointToCadCoords, type CadTransform } from './threeFileLoader.ts';
import type { ProfileSample, QuarryTerrainData } from './quarryTerrainModel.ts';

export interface PlanFootprintBounds {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
}

export type SceneSurfaceSampler =
  | {
      kind: 'external-mesh';
      meshes: THREE.Mesh[];
      bounds: PlanFootprintBounds & { minBaseY: number; maxBaseY: number };
      cadTransform: CadTransform | null;
    }
  | {
      kind: 'grid';
      bounds: PlanFootprintBounds & { minBaseY: number; maxBaseY: number };
      gridSize: number;
      grid: Float32Array;
      valid: Uint8Array;
      cadTransform: CadTransform | null;
    }
  | {
      kind: 'flat';
      bounds: PlanFootprintBounds;
      baseY: number;
      cadTransform: CadTransform | null;
    }
  | {
      kind: 'dem';
    };

const _ray = new THREE.Raycaster();
const _rayOrigin = new THREE.Vector3();
const _rayDown = new THREE.Vector3(0, -1, 0);
const _tmpVec = new THREE.Vector3();
const _tmpMat = new THREE.Matrix4();

export function computeDefaultProfileEndpoints(
  bounds: PlanFootprintBounds,
  mode: 'A' | 'B'
): { p0: { x: number; z: number }; p1: { x: number; z: number } } {
  const spanX = Math.max(1e-3, bounds.maxX - bounds.minX);
  const spanZ = Math.max(1e-3, bounds.maxZ - bounds.minZ);
  const cx = (bounds.minX + bounds.maxX) * 0.5;
  const cz = (bounds.minZ + bounds.maxZ) * 0.5;
  const padX = spanX * 0.06;
  const padZ = spanZ * 0.06;

  if (mode === 'B') {
    return {
      p0: { x: cx, z: bounds.minZ + padZ },
      p1: { x: cx, z: bounds.maxZ - padZ },
    };
  }
  return {
    p0: { x: bounds.minX + padX, z: cz },
    p1: { x: bounds.maxX - padX, z: cz },
  };
}

function fillGridHoles(
  grid: Float32Array,
  valid: Uint8Array,
  gridSize: number,
  maxPasses: number
): void {
  const nextGrid = new Float32Array(grid.length);
  const nextValid = new Uint8Array(valid.length);

  for (let pass = 0; pass < maxPasses; pass++) {
    let filledAny = false;
    nextGrid.set(grid);
    nextValid.set(valid);

    for (let iz = 0; iz < gridSize; iz++) {
      for (let ix = 0; ix < gridSize; ix++) {
        const idx = iz * gridSize + ix;
        if (valid[idx]) continue;

        let wSum = 0;
        let vSum = 0;
        for (let oz = -1; oz <= 1; oz++) {
          const nz = iz + oz;
          if (nz < 0 || nz >= gridSize) continue;
          for (let ox = -1; ox <= 1; ox++) {
            const nx = ix + ox;
            if (nx < 0 || nx >= gridSize || (ox === 0 && oz === 0)) continue;
            const nIdx = nz * gridSize + nx;
            if (!valid[nIdx]) continue;
            const w = ox === 0 || oz === 0 ? 1 : 0.7071;
            vSum += grid[nIdx] * w;
            wSum += w;
          }
        }
        if (wSum > 0) {
          nextGrid[idx] = vSum / wSum;
          nextValid[idx] = 1;
          filledAny = true;
        }
      }
    }

    grid.set(nextGrid);
    valid.set(nextValid);
    if (!filledAny) break;
  }
}

function sampleElevationGrid(
  sampler: Extract<SceneSurfaceSampler, { kind: 'grid' }>,
  wx: number,
  wz: number
): number | null {
  const { minX, maxX, minZ, maxZ } = sampler.bounds;
  const spanX = Math.max(1e-4, maxX - minX);
  const spanZ = Math.max(1e-4, maxZ - minZ);
  const padX = spanX * 0.02;
  const padZ = spanZ * 0.02;
  if (wx < minX - padX || wx > maxX + padX || wz < minZ - padZ || wz > maxZ + padZ) {
    return null;
  }

  const N = sampler.gridSize;
  const fx = Math.max(0, Math.min(N - 1, ((wx - minX) / spanX) * (N - 1)));
  const fz = Math.max(0, Math.min(N - 1, ((wz - minZ) / spanZ) * (N - 1)));
  const x0 = Math.floor(fx);
  const z0 = Math.floor(fz);
  const x1 = Math.min(N - 1, x0 + 1);
  const z1 = Math.min(N - 1, z0 + 1);
  const tx = fx - x0;
  const tz = fz - z0;

  const corners = [
    { idx: z0 * N + x0, w: (1 - tx) * (1 - tz) },
    { idx: z0 * N + x1, w: tx * (1 - tz) },
    { idx: z1 * N + x0, w: (1 - tx) * tz },
    { idx: z1 * N + x1, w: tx * tz },
  ];

  let vSum = 0;
  let wSum = 0;
  for (const c of corners) {
    if (sampler.valid[c.idx]) {
      vSum += sampler.grid[c.idx] * c.w;
      wSum += c.w;
    }
  }
  return wSum > 0 ? vSum / wSum : null;
}

export function buildSceneSurfaceSampler(options: {
  hasExternal: boolean;
  externalHost: THREE.Group;
  externalCadTransform: CadTransform | null;
  exaggeration: number;
  contourLoaded: boolean;
  dxfContourGroup: THREE.Group;
  contourCadTransform: CadTransform | null;
  hasCustomOrtho: boolean;
  customOrthoMesh: THREE.Mesh;
  orthoCadTransform: CadTransform | null;
}): { sampler: SceneSurfaceSampler; bounds: PlanFootprintBounds | null } {
  const safeEx = Math.max(0.01, options.exaggeration);

  if (options.hasExternal) {
    const meshes: THREE.Mesh[] = [];
    const pointClouds: THREE.Points[] = [];
    options.externalHost.updateMatrixWorld(true);
    options.externalHost.traverse((obj) => {
      if (!obj.visible) return;
      if (obj instanceof THREE.Mesh) meshes.push(obj);
      else if (obj instanceof THREE.Points) pointClouds.push(obj);
    });

    const box = new THREE.Box3().setFromObject(options.externalHost);
    if (!box.isEmpty()) {
      const bounds = {
        minX: box.min.x,
        maxX: box.max.x,
        minZ: box.min.z,
        maxZ: box.max.z,
        minBaseY: box.min.y / safeEx,
        maxBaseY: box.max.y / safeEx,
      };

      if (meshes.length > 0) {
        return {
          sampler: {
            kind: 'external-mesh',
            meshes,
            bounds,
            cadTransform: options.externalCadTransform,
          },
          bounds: { minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ },
        };
      }

      if (pointClouds.length > 0) {
        const N = 128;
        const totalCells = N * N;
        const sumY = new Float64Array(totalCells);
        const cnt = new Uint32Array(totalCells);
        const grid = new Float32Array(totalCells);
        const valid = new Uint8Array(totalCells);
        const spanX = Math.max(1e-4, bounds.maxX - bounds.minX);
        const spanZ = Math.max(1e-4, bounds.maxZ - bounds.minZ);

        let totalPoints = 0;
        for (const pc of pointClouds) {
          const pos = pc.geometry.attributes.position;
          if (pos) totalPoints += pos.count;
        }
        const stride = Math.max(1, Math.floor(totalPoints / 240_000));

        for (const pc of pointClouds) {
          const pos = pc.geometry.attributes.position as THREE.BufferAttribute | undefined;
          if (!pos) continue;
          pc.updateWorldMatrix(true, false);
          _tmpMat.copy(pc.matrixWorld);
          for (let i = 0; i < pos.count; i += stride) {
            _tmpVec.fromBufferAttribute(pos, i).applyMatrix4(_tmpMat);
            const ix = Math.min(N - 1, Math.max(0, Math.floor(((_tmpVec.x - bounds.minX) / spanX) * (N - 1))));
            const iz = Math.min(N - 1, Math.max(0, Math.floor(((_tmpVec.z - bounds.minZ) / spanZ) * (N - 1))));
            const cIdx = iz * N + ix;
            sumY[cIdx] += _tmpVec.y / safeEx;
            cnt[cIdx] += 1;
          }
        }

        for (let i = 0; i < totalCells; i++) {
          if (cnt[i] > 0) {
            grid[i] = sumY[i] / cnt[i];
            valid[i] = 1;
          }
        }
        fillGridHoles(grid, valid, N, 6);

        return {
          sampler: {
            kind: 'grid',
            bounds,
            gridSize: N,
            grid,
            valid,
            cadTransform: options.externalCadTransform,
          },
          bounds: { minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ },
        };
      }
    }
  }

  if (options.contourLoaded && options.dxfContourGroup.children.length > 0) {
    options.dxfContourGroup.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(options.dxfContourGroup);
    if (!box.isEmpty()) {
      const bounds = {
        minX: box.min.x,
        maxX: box.max.x,
        minZ: box.min.z,
        maxZ: box.max.z,
        minBaseY: box.min.y / safeEx,
        maxBaseY: box.max.y / safeEx,
      };
      const lineObjs: Array<THREE.Line | THREE.LineSegments> = [];
      let totalVerts = 0;
      options.dxfContourGroup.traverse((obj) => {
        if (obj instanceof THREE.Line || obj instanceof THREE.LineSegments) {
          const pos = obj.geometry.attributes.position;
          if (pos && pos.count > 0) {
            lineObjs.push(obj);
            totalVerts += pos.count;
          }
        }
      });

      if (lineObjs.length > 0 && totalVerts > 0) {
        const N = 72;
        const totalCells = N * N;
        const sumY = new Float64Array(totalCells);
        const cnt = new Uint32Array(totalCells);
        const grid = new Float32Array(totalCells);
        const valid = new Uint8Array(totalCells);
        const spanX = Math.max(1e-4, bounds.maxX - bounds.minX);
        const spanZ = Math.max(1e-4, bounds.maxZ - bounds.minZ);
        const stride = Math.max(1, Math.floor(totalVerts / 30_000));

        for (const obj of lineObjs) {
          const pos = obj.geometry.attributes.position as THREE.BufferAttribute;
          obj.updateWorldMatrix(true, false);
          _tmpMat.copy(obj.matrixWorld);
          for (let i = 0; i < pos.count; i += stride) {
            _tmpVec.fromBufferAttribute(pos, i).applyMatrix4(_tmpMat);
            const ix = Math.min(N - 1, Math.max(0, Math.floor(((_tmpVec.x - bounds.minX) / spanX) * (N - 1))));
            const iz = Math.min(N - 1, Math.max(0, Math.floor(((_tmpVec.z - bounds.minZ) / spanZ) * (N - 1))));
            const cIdx = iz * N + ix;
            sumY[cIdx] += _tmpVec.y / safeEx;
            cnt[cIdx] += 1;
          }
        }

        for (let i = 0; i < totalCells; i++) {
          if (cnt[i] > 0) {
            grid[i] = sumY[i] / cnt[i];
            valid[i] = 1;
          }
        }
        fillGridHoles(grid, valid, N, 24);

        return {
          sampler: {
            kind: 'grid',
            bounds,
            gridSize: N,
            grid,
            valid,
            cadTransform: options.contourCadTransform,
          },
          bounds: { minX: bounds.minX, maxX: bounds.maxX, minZ: bounds.minZ, maxZ: bounds.maxZ },
        };
      }
    }
  }

  if (options.hasCustomOrtho) {
    options.customOrthoMesh.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(options.customOrthoMesh);
    if (!box.isEmpty()) {
      const bounds: PlanFootprintBounds = {
        minX: box.min.x,
        maxX: box.max.x,
        minZ: box.min.z,
        maxZ: box.max.z,
      };
      return {
        sampler: {
          kind: 'flat',
          bounds,
          baseY: box.min.y,
          cadTransform: options.orthoCadTransform,
        },
        bounds,
      };
    }
  }

  return {
    sampler: { kind: 'dem' },
    bounds: null,
  };
}

export interface SampledProfile3DResult {
  points3D: Array<{ x: number; baseY: number; z: number }>;
  samples: ProfileSample[];
  horizSpan: number;
}

export function sampleSceneProfile3D(options: {
  p0: { x: number; z: number };
  p1: { x: number; z: number };
  sampleCount?: number;
  sampler: SceneSurfaceSampler;
  exaggeration: number;
  terrain: QuarryTerrainData;
  demBounds: { minM: number; maxM: number };
  zMinM: number;
  zMaxM: number;
  metersPerUnit: number;
  externalHeightSpan: number;
  demElevToBaseY: (rawElevM: number, demMinM: number, demMaxM: number) => number;
  demElevToViewerZ: (
    rawElevM: number,
    demMinM: number,
    demMaxM: number,
    zMinM: number,
    zMaxM: number
  ) => number;
  baseYToViewerZ: (
    baseY: number,
    hasExternal: boolean,
    extHeightSpan: number,
    zMinM: number,
    zMaxM: number
  ) => number;
}): SampledProfile3DResult {
  const steps = options.sampleCount ?? 120;
  const safeEx = Math.max(0.01, options.exaggeration);
  const { p0, p1, sampler } = options;

  const rawBaseY: Array<number | null> = new Array(steps).fill(null);
  const rawViewerZ: Array<number | null> = new Array(steps).fill(null);
  const coords: Array<{ wx: number; wz: number }> = new Array(steps);

  if (sampler.kind === 'external-mesh') {
    const rayTopY = sampler.bounds.maxBaseY * safeEx + 400;
    const castDown = (wx: number, wz: number): number | null => {
      _rayOrigin.set(wx, rayTopY, wz);
      _ray.set(_rayOrigin, _rayDown);
      const hits = _ray.intersectObjects(sampler.meshes, false);
      if (hits.length > 0) return hits[0].point.y / safeEx;
      return null;
    };

    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const wx = p0.x + (p1.x - p0.x) * t;
      const wz = p0.z + (p1.z - p0.z) * t;
      coords[i] = { wx, wz };
      let by = castDown(wx, wz);
      if (by === null) {
        by = castDown(wx + 0.6, wz) ?? castDown(wx - 0.6, wz) ?? castDown(wx, wz + 0.6) ?? castDown(wx, wz - 0.6);
      }
      rawBaseY[i] = by;
    }
  } else if (sampler.kind === 'grid') {
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const wx = p0.x + (p1.x - p0.x) * t;
      const wz = p0.z + (p1.z - p0.z) * t;
      coords[i] = { wx, wz };
      rawBaseY[i] = sampleElevationGrid(sampler, wx, wz);
    }
  } else if (sampler.kind === 'flat') {
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const wx = p0.x + (p1.x - p0.x) * t;
      const wz = p0.z + (p1.z - p0.z) * t;
      coords[i] = { wx, wz };
      rawBaseY[i] = sampler.baseY;
    }
  } else {
    for (let i = 0; i < steps; i++) {
      const t = i / (steps - 1);
      const wx = p0.x + (p1.x - p0.x) * t;
      const wz = p0.z + (p1.z - p0.z) * t;
      coords[i] = { wx, wz };
      const rawElev = options.terrain.sampleElevationAt(wx, wz);
      rawBaseY[i] = options.demElevToBaseY(rawElev, options.demBounds.minM, options.demBounds.maxM);
      rawViewerZ[i] = options.demElevToViewerZ(
        rawElev,
        options.demBounds.minM,
        options.demBounds.maxM,
        options.zMinM,
        options.zMaxM
      );
    }
  }

  // Fill any null gaps along the cut smoothly from neighboring valid samples
  const fallbackBaseY =
    sampler.kind === 'external-mesh' || sampler.kind === 'grid'
      ? sampler.bounds.minBaseY
      : sampler.kind === 'flat'
      ? sampler.baseY
      : 0;

  let firstValid = -1;
  for (let i = 0; i < steps; i++) {
    if (rawBaseY[i] !== null) {
      firstValid = i;
      break;
    }
  }
  if (firstValid === -1) {
    rawBaseY.fill(fallbackBaseY);
  } else {
    for (let i = 0; i < firstValid; i++) {
      rawBaseY[i] = rawBaseY[firstValid];
    }
    let lastValid = firstValid;
    for (let i = firstValid + 1; i < steps; i++) {
      if (rawBaseY[i] !== null) {
        if (i - lastValid > 1) {
          const yA = rawBaseY[lastValid] as number;
          const yB = rawBaseY[i] as number;
          const span = i - lastValid;
          for (let k = 1; k < span; k++) {
            rawBaseY[lastValid + k] = yA + (yB - yA) * (k / span);
          }
        }
        lastValid = i;
      }
    }
    for (let i = lastValid + 1; i < steps; i++) {
      rawBaseY[i] = rawBaseY[lastValid];
    }
  }

  const cadTransform =
    sampler.kind === 'external-mesh' || sampler.kind === 'grid' || sampler.kind === 'flat'
      ? sampler.cadTransform
      : null;
  const isExternalKind = sampler.kind === 'external-mesh' || sampler.kind === 'grid';

  const points3D: Array<{ x: number; baseY: number; z: number }> = new Array(steps);
  const samples: ProfileSample[] = new Array(steps);

  let startE = 0;
  let startN = 0;
  if (cadTransform) {
    const c0 = scenePointToCadCoords(coords[0].wx, rawBaseY[0] as number, coords[0].wz, cadTransform);
    startE = c0.easting;
    startN = c0.northing;
  }

  for (let i = 0; i < steps; i++) {
    const { wx, wz } = coords[i];
    const baseY = rawBaseY[i] as number;
    points3D[i] = { x: wx, baseY, z: wz };

    let easting: number;
    let northing: number;
    let elevationM: number;
    let distanceM: number;

    if (cadTransform) {
      const cad = scenePointToCadCoords(wx, baseY, wz, cadTransform);
      easting = cad.easting;
      northing = cad.northing;
      elevationM =
        sampler.kind === 'flat'
          ? options.zMinM
          : cad.elevation;
      distanceM = Math.hypot(easting - startE, northing - startN);
    } else {
      const utm = options.terrain.worldToUtm(
        wx * options.metersPerUnit,
        wz * options.metersPerUnit
      );
      easting = utm.easting;
      northing = utm.northing;
      elevationM =
        rawViewerZ[i] !== null
          ? (rawViewerZ[i] as number)
          : options.baseYToViewerZ(
              baseY,
              isExternalKind,
              options.externalHeightSpan,
              options.zMinM,
              options.zMaxM
            );
      distanceM = Math.hypot(
        (wx - p0.x) * options.metersPerUnit,
        (wz - p0.z) * options.metersPerUnit
      );
    }

    samples[i] = {
      distanceM: Math.round(distanceM * 10) / 10,
      elevationM: Math.round(elevationM * 100) / 100,
      worldX: wx,
      worldZ: wz,
      easting,
      northing,
    };
  }

  const horizSpan =
    sampler.kind === 'external-mesh' || sampler.kind === 'grid' || sampler.kind === 'flat'
      ? Math.max(
          40,
          sampler.bounds.maxX - sampler.bounds.minX,
          sampler.bounds.maxZ - sampler.bounds.minZ
        )
      : 400;

  return { points3D, samples, horizSpan };
}
