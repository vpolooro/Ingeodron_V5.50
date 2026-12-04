import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  Boxes,
  Camera,
  Check,
  ChevronDown,
  ChevronUp,
  Crosshair,
  Download,
  Eye,
  EyeOff,
  FileSpreadsheet,
  Layers,
  Loader2,
  MapPin,
  Maximize2,
  MessageSquarePlus,
  Minimize2,
  Minus,
  Mountain,
  MousePointer,
  Pencil,
  Pentagon,
  RotateCcw,
  Ruler,
  RotateCw,
  Tag,
  Trash2,
  Undo2,
  Waves,
  X,
} from 'lucide-react';
import {
  ELEV_MAX_M,
  ELEV_MIN_M,
  TERRAIN_HALF_M,
  TERRAIN_SPAN_M,
  extractContours,
  hypsometricColorRgb,
  renderHypsometryCanvas,
  renderOrthophotoCanvas,
  type ProfileSample,
  type QuarryTerrainData,
} from '../utils/quarryTerrainModel.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import {
  cadToSceneXZ,
  createPointCircleSpriteTexture,
  load3DAssetFromUrl,
  planBoundsOverlapCad,
  scenePointToCadCoords,
  type CadTransform,
  type CompanionAssetRef,
  type Load3DProgressInfo,
  type Loaded3DAssetResult,
  type PlanCoordinateBounds,
} from '../utils/threeFileLoader.ts';
import {
  POLYGON_COLOR_PRESETS,
  buildDrawnShapesGroup,
  computePolygonVolumeMetrics,
  computeShapeMetrics,
  disposeObject3DTree,
  exportDrawingsCsv,
  pickSurfacePoint3D,
  useStockpileMaterialPresets,
  type DrawToolMode,
  type DrawnPin3D,
  type DrawnPoint3D,
  type DrawnShape3D,
} from '../utils/drawing3DOverlay.ts';
import { exportProfile2DDxf, exportProfile3DDxf } from '../utils/dxfProfileExporter.ts';
import { buildDxfOverlay3DGroup } from '../utils/dxfThreeBuilder.ts';
import {
  buildDxfContours3DGroup,
  type DxfContourProgressInfo,
  type ParsedDxfContours,
} from '../utils/dxfContourParser.ts';
import type { FlightDxfOverlay, Quarry, Stockpile, Survey } from '../types.ts';
import { formatEsInt, formatEsNumber } from '../utils/numberFormat.ts';
import {
  buildSceneSurfaceSampler,
  computeDefaultProfileEndpoints,
  sampleSceneProfile3D,
  type PlanFootprintBounds,
  type SceneSurfaceSampler,
} from '../utils/profile3DSampler.ts';

type RenderMode3D = 'ortofoto' | 'hipsometria' | 'curvas' | 'nube' | 'tin' | 'dxf';
type CameraPresetId = 'oblique' | 'nadir' | 'north' | 'east';
type ProfilePresetId = 'A' | 'B' | 'custom';

export interface External3DSource {
  url: string;
  fileName: string;
  label: string;
  companionAssets?: CompanionAssetRef[];
}

interface Quarry3DViewerProps {
  quarry: Quarry | null;
  clientId?: number | null;
  activeFlight?: Survey;
  terrain: QuarryTerrainData;
  external3DSource?: External3DSource | null;
  customOrthoCanvas?: HTMLCanvasElement | null;
  orthoPlanBounds?: PlanCoordinateBounds | null;
  orthoNaturalSize?: { width: number; height: number } | null;
  orthoLoading?: boolean;
  orthoError?: string | null;
  orthoFileName?: string | null;
  onRetryOrtho?: () => void;
  onClearExternal3D?: () => void;
  onModelBoundsChange?: (cadTransform: CadTransform | null) => void;
  dxfOverlay?: FlightDxfOverlay | null;
  dxfStockpiles?: Stockpile[];
  showDxfOverlay?: boolean;
  onToggleDxfOverlay?: () => void;
  dxfOpacity?: number;
  onChangeDxfOpacity?: (v: number) => void;
  contourDxf?: ParsedDxfContours | null;
  contourDxfLoading?: boolean;
  contourDxfProgress?: DxfContourProgressInfo | null;
  contourDxfFileName?: string | null;
  showDxfContours?: boolean;
  onToggleDxfContours?: () => void;
  contourDxfError?: string | null;
}

interface CameraGoal {
  active: boolean;
  pos: THREE.Vector3;
  target: THREE.Vector3;
}

function formatElevM(v: number): string {
  if (!Number.isFinite(v)) return '0';
  return Math.abs(v - Math.round(v)) < 0.05 ? formatEsInt(v) : formatEsNumber(v, 1);
}

function formatBytesLabel(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024 * 1024) {
    return `${formatEsNumber(Math.max(1, bytes / 1024), 0)} KB`;
  }
  return `${formatEsNumber(bytes / (1024 * 1024), 1)} MB`;
}

function computeDemVisualSpan(zMinM: number, zMaxM: number): number {
  const span = Math.max(0.01, zMaxM - zMinM);
  return span <= 90 ? Math.max(10, span) : 90 + (span - 90) * (50 / 910);
}

function demElevToBaseY(rawDemElevM: number, demMinM: number, demMaxM: number): number {
  const t = (rawDemElevM - demMinM) / Math.max(0.01, demMaxM - demMinM);
  return t * computeDemVisualSpan(demMinM, demMaxM);
}

function demElevToViewerZ(
  rawDemElevM: number,
  demMinM: number,
  demMaxM: number,
  zMinM: number,
  zMaxM: number
): number {
  const t = (rawDemElevM - demMinM) / Math.max(0.01, demMaxM - demMinM);
  return zMinM + t * (zMaxM - zMinM);
}

function baseYToViewerZ(
  baseY: number,
  hasExternal: boolean,
  extHeightSpan: number,
  zMinM: number,
  zMaxM: number
): number {
  const visSpan = hasExternal
    ? Math.max(1e-4, extHeightSpan)
    : computeDemVisualSpan(zMinM, zMaxM);
  return zMinM + (baseY / visSpan) * (zMaxM - zMinM);
}

function viewerZToBaseY(
  elevM: number,
  hasExternal: boolean,
  extHeightSpan: number,
  zMinM: number,
  zMaxM: number
): number {
  const visSpan = hasExternal
    ? Math.max(1e-4, extHeightSpan)
    : computeDemVisualSpan(zMinM, zMaxM);
  return ((elevM - zMinM) / Math.max(0.01, zMaxM - zMinM)) * visSpan;
}

const ELEVATION_STOPS = [
  { elev: 1000, color: '#f8fafc' },
  { elev: 820, color: '#f97316' },
  { elev: 640, color: '#eab308' },
  { elev: 440, color: '#10b981' },
  { elev: 220, color: '#06b6d4' },
  { elev: 0, color: '#1d4ed8' },
];

export const Quarry3DViewer: React.FC<Quarry3DViewerProps> = ({
  quarry,
  clientId = null,
  activeFlight,
  terrain,
  external3DSource = null,
  customOrthoCanvas = null,
  orthoPlanBounds = null,
  orthoNaturalSize = null,
  orthoLoading = false,
  orthoError = null,
  orthoFileName = null,
  onRetryOrtho,
  onClearExternal3D,
  onModelBoundsChange,
  dxfOverlay = null,
  dxfStockpiles = [],
  showDxfOverlay: controlledShowDxfOverlay,
  onToggleDxfOverlay,
  dxfOpacity: controlledDxfOpacity,
  onChangeDxfOpacity,
  contourDxf = null,
  contourDxfLoading = false,
  contourDxfProgress = null,
  contourDxfFileName = null,
  showDxfContours: controlledShowDxfContours,
  onToggleDxfContours,
  contourDxfError = null,
}) => {
  const viewerWrapperRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const profileChartHostRef = useRef<HTMLDivElement | null>(null);
  const [profileChartSize, setProfileChartSize] = useState<{ w: number; h: number }>({
    w: 960,
    h: 168,
  });

  const [renderMode, setRenderMode] = useState<RenderMode3D>('ortofoto');
  const [exaggeration, setExaggeration] = useState<number>(1.35);
  const [activePreset, setActivePreset] = useState<CameraPresetId>('oblique');

  const [profileMode, setProfileMode] = useState<ProfilePresetId>('A');
  const [customPts, setCustomPts] = useState<Array<{ x: number; z: number }>>([]);
  const [hoverSampleIdx, setHoverSampleIdx] = useState<number | null>(null);
  const [showProfilePanel, setShowProfilePanel] = useState<boolean>(false);
  const [showProfileIn3D, setShowProfileIn3D] = useState<boolean>(false);
  const [scenePlanBounds, setScenePlanBounds] = useState<PlanFootprintBounds | null>(null);
  const [surfaceRevision, setSurfaceRevision] = useState<number>(0);

  const [internalShowDxfOverlay, setInternalShowDxfOverlay] = useState<boolean>(true);
  const [internalShowDxfContours, setInternalShowDxfContours] = useState<boolean>(true);
  const [internalDxfOpacity, setInternalDxfOpacity] = useState<number>(0.48);
  const [selectedDxfPolyId, setSelectedDxfPolyId] = useState<string | null>(null);
  const showDxfOverlay =
    controlledShowDxfOverlay !== undefined ? controlledShowDxfOverlay : internalShowDxfOverlay;
  const showDxfContours =
    controlledShowDxfContours !== undefined ? controlledShowDxfContours : internalShowDxfContours;
  const dxfOpacity =
    controlledDxfOpacity !== undefined ? controlledDxfOpacity : internalDxfOpacity;
  const toggleDxfOverlay = () => {
    if (onToggleDxfOverlay) onToggleDxfOverlay();
    else setInternalShowDxfOverlay((v) => !v);
  };
  const toggleDxfContours = () => {
    if (onToggleDxfContours) onToggleDxfContours();
    else setInternalShowDxfContours((v) => !v);
  };
  const changeDxfOpacity = (v: number) => {
    if (onChangeDxfOpacity) onChangeDxfOpacity(v);
    else setInternalDxfOpacity(v);
  };
  const [dockOpen, setDockOpen] = useState<boolean>(true);
  const [contextLost, setContextLost] = useState<boolean>(false);

  const [isNativeFullscreen, setIsNativeFullscreen] = useState<boolean>(false);
  const [isCssFullscreen, setIsCssFullscreen] = useState<boolean>(false);
  const isFullscreen = isNativeFullscreen || isCssFullscreen;

  const materialPresets = useStockpileMaterialPresets(quarry?.clientId ?? clientId);
  const defaultMaterialPreset = materialPresets[2] ??
    materialPresets[0] ?? { name: 'Caliza', densityTonM3: 1.65, color: '#eab308' };
  const [drawTool, setDrawTool] = useState<DrawToolMode>('orbit');
  const [activeDrawPoints, setActiveDrawPoints] = useState<DrawnPoint3D[]>([]);
  const [drawnShapes, setDrawnShapes] = useState<DrawnShape3D[]>([]);
  const [drawnPins, setDrawnPins] = useState<DrawnPin3D[]>([]);
  const drawColor = defaultMaterialPreset.color;
  const drawOpacity = 0.42;
  const drawMaterial = defaultMaterialPreset.name;
  const densityTonM3 = defaultMaterialPreset.densityTonM3;
  const [showShapesPanel, setShowShapesPanel] = useState<boolean>(true);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const [editingPinId, setEditingPinId] = useState<string | null>(null);
  const [editingAnnotationId, setEditingAnnotationId] = useState<string | null>(null);
  const [editingZonePolygonId, setEditingZonePolygonId] = useState<string | null>(null);
  const [cursorCoords, setCursorCoords] = useState<{ x: number; z: number; elevM: number } | null>(null);

  const demElevationBounds = useMemo(() => {
    let minH = Infinity;
    let maxH = -Infinity;
    for (let i = 0; i < terrain.heights.length; i++) {
      const h = terrain.heights[i];
      if (Number.isFinite(h)) {
        if (h < minH) minH = h;
        if (h > maxH) maxH = h;
      }
    }
    if (!Number.isFinite(minH) || !Number.isFinite(maxH) || maxH <= minH) {
      return { minM: ELEV_MIN_M, maxM: ELEV_MAX_M };
    }
    return {
      minM: Math.round(minH * 100) / 100,
      maxM: Math.round(maxH * 100) / 100,
    };
  }, [terrain]);

  const [zMinM, setZMinM] = useState<number>(() => demElevationBounds.minM);
  const [zMaxM, setZMaxM] = useState<number>(() => demElevationBounds.maxM);
  const [refPlaneEnabled, setRefPlaneEnabled] = useState<boolean>(false);
  const [refPlaneElevM, setRefPlaneElevM] = useState<number>(
    () => Math.round(((demElevationBounds.minM + demElevationBounds.maxM) * 0.5) * 10) / 10
  );
  const [externalHeightSpan, setExternalHeightSpan] = useState<number>(55);

  const [externalLoading, setExternalLoading] = useState<boolean>(false);
  const [externalProgress, setExternalProgress] = useState<Load3DProgressInfo | null>(null);
  const [externalError, setExternalError] = useState<string | null>(null);
  const [externalInfo, setExternalInfo] = useState<{
    count: number;
    totalCount?: number;
    kind: 'mesh' | 'pointcloud';
  } | null>(null);
  const [externalZUp, setExternalZUp] = useState<boolean>(true);
  const [pointSize, setPointSize] = useState<number>(1.0);
  const [pointMaxCount, setPointMaxCount] = useState<number>(50_000_000);

  // Refs for Three.js imperative objects
  const renderModeRef = useRef<RenderMode3D>(renderMode);
  const exaggerationRef = useRef<number>(exaggeration);
  const demElevationBoundsRef = useRef(demElevationBounds);
  const zMinMRef = useRef<number>(zMinM);
  const zMaxMRef = useRef<number>(zMaxM);
  const externalHeightSpanRef = useRef<number>(externalHeightSpan);
  const profileModeRef = useRef<ProfilePresetId>(profileMode);
  const hasExternalRef = useRef<boolean>(false);
  const pointSizeRef = useRef<number>(pointSize);
  const lastExternalSourceRef = useRef<External3DSource | null>(null);
  const externalZUpRef = useRef<boolean>(externalZUp);
  const drawToolRef = useRef<DrawToolMode>(drawTool);
  const activeDrawPointsRef = useRef<DrawnPoint3D[]>(activeDrawPoints);
  const previewDrawPointRef = useRef<DrawnPoint3D | null>(null);
  const drawnShapesRef = useRef<DrawnShape3D[]>(drawnShapes);
  const drawnPinsRef = useRef<DrawnPin3D[]>(drawnPins);
  const drawColorRef = useRef<string>(drawColor);
  const drawOpacityRef = useRef<number>(drawOpacity);
  const drawMaterialRef = useRef<string>(drawMaterial);
  const densityTonM3Ref = useRef<number>(densityTonM3);
  const selectedShapeIdRef = useRef<string | null>(selectedShapeId);
  const hydratedStorageKeyRef = useRef<string | null>(null);
  const metersPerUnitRef = useRef<number>(1);
  const isCssFullscreenRef = useRef<boolean>(isCssFullscreen);
  const showProfileIn3DRef = useRef<boolean>(showProfileIn3D);
  const customPtsRef = useRef<Array<{ x: number; z: number }>>(customPts);
  const hoverSampleIdxRef = useRef<number | null>(hoverSampleIdx);
  const surfaceSamplerRef = useRef<SceneSurfaceSampler>({ kind: 'dem' });
  const dxfOverlayRef = useRef<FlightDxfOverlay | null>(dxfOverlay);
  const dxfStockpilesRef = useRef<Stockpile[]>(dxfStockpiles);
  const showDxfOverlayRef = useRef<boolean>(showDxfOverlay);
  const contourDxfRef = useRef<ParsedDxfContours | null>(contourDxf);
  const showDxfContoursRef = useRef<boolean>(showDxfContours);
  const contourCadTransformRef = useRef<CadTransform | null>(null);
  const orthoCadTransformRef = useRef<CadTransform | null>(null);
  const customOrthoCanvasRef = useRef<HTMLCanvasElement | null>(customOrthoCanvas);
  const orthoPlanBoundsRef = useRef<PlanCoordinateBounds | null>(orthoPlanBounds);
  const orthoNaturalSizeRef = useRef<{ width: number; height: number } | null>(orthoNaturalSize);
  const orthoLoadingRef = useRef<boolean>(orthoLoading);
  const dxfOpacityRef = useRef<number>(dxfOpacity);
  const selectedDxfPolyIdRef = useRef<string | null>(selectedDxfPolyId);
  const dxfFocusTargetsRef = useRef<Map<string, { center: THREE.Vector3; span: number }>>(new Map());

  renderModeRef.current = renderMode;
  exaggerationRef.current = exaggeration;
  demElevationBoundsRef.current = demElevationBounds;
  zMinMRef.current = zMinM;
  zMaxMRef.current = zMaxM;
  externalHeightSpanRef.current = externalHeightSpan;
  profileModeRef.current = profileMode;
  showProfileIn3DRef.current = showProfileIn3D;
  customPtsRef.current = customPts;
  hoverSampleIdxRef.current = hoverSampleIdx;
  dxfOverlayRef.current = dxfOverlay;
  dxfStockpilesRef.current = dxfStockpiles;
  showDxfOverlayRef.current = showDxfOverlay;
  contourDxfRef.current = contourDxf;
  showDxfContoursRef.current = showDxfContours;
  customOrthoCanvasRef.current = customOrthoCanvas;
  orthoPlanBoundsRef.current = orthoPlanBounds;
  orthoNaturalSizeRef.current = orthoNaturalSize;
  orthoLoadingRef.current = orthoLoading;
  dxfOpacityRef.current = dxfOpacity;
  selectedDxfPolyIdRef.current = selectedDxfPolyId;
  hasExternalRef.current = Boolean(external3DSource);
  pointSizeRef.current = pointSize;
  externalZUpRef.current = externalZUp;
  drawToolRef.current = drawTool;
  activeDrawPointsRef.current = activeDrawPoints;
  drawnShapesRef.current = drawnShapes;
  drawnPinsRef.current = drawnPins;
  drawColorRef.current = drawColor;
  drawOpacityRef.current = drawOpacity;
  drawMaterialRef.current = drawMaterial;
  densityTonM3Ref.current = densityTonM3;
  const onModelBoundsChangeRef = useRef(onModelBoundsChange);
  onModelBoundsChangeRef.current = onModelBoundsChange;
  selectedShapeIdRef.current = selectedShapeId;
  isCssFullscreenRef.current = isCssFullscreen;

  const volumeStorageKey = useMemo(
    () =>
      `ingeodron_3d_volumes_v1_${quarry?.id ?? 'none'}_${activeFlight?.id ?? 'default'}_${
        external3DSource?.fileName || 'dem'
      }`,
    [quarry?.id, activeFlight?.id, external3DSource?.fileName]
  );

  useEffect(() => {
    setCustomPts([]);
    setHoverSampleIdx(null);
  }, [quarry?.id, activeFlight?.id, external3DSource?.fileName]);

  // Hydrate saved volumes, materials, labels & pins for this quarry/flight/model
  useEffect(() => {
    hydratedStorageKeyRef.current = null;
    try {
      const raw = window.localStorage.getItem(volumeStorageKey);
      if (raw) {
        const parsed = JSON.parse(raw) as {
          shapes?: DrawnShape3D[];
          pins?: DrawnPin3D[];
        };
        if (Array.isArray(parsed.shapes)) {
          setDrawnShapes(
            parsed.shapes.map((s) =>
              s.type === 'polygon'
                ? s.polygonKind === 'zone'
                  ? {
                      ...s,
                      polygonKind: 'zone',
                      note: s.note ?? '',
                      showLabel3D: s.showLabel3D ?? true,
                    }
                  : {
                      ...s,
                      polygonKind: 'stockpile',
                      material: s.material ?? defaultMaterialPreset.name,
                      densityTonM3: s.densityTonM3 ?? defaultMaterialPreset.densityTonM3,
                      showLabel3D: s.showLabel3D ?? true,
                    }
                : s
            )
          );
        } else {
          setDrawnShapes([]);
        }
        setDrawnPins(Array.isArray(parsed.pins) ? parsed.pins : []);
      } else {
        setDrawnShapes([]);
        setDrawnPins([]);
      }
    } catch {
      setDrawnShapes([]);
      setDrawnPins([]);
    }
    setSelectedShapeId(null);
    setEditingAnnotationId(null);
    setEditingZonePolygonId(null);
    hydratedStorageKeyRef.current = volumeStorageKey;
  }, [volumeStorageKey, defaultMaterialPreset.densityTonM3, defaultMaterialPreset.name]);

  // Persist volumes & annotations per quarry/flight/model
  useEffect(() => {
    if (hydratedStorageKeyRef.current !== volumeStorageKey) return;
    try {
      if (drawnShapes.length === 0 && drawnPins.length === 0) {
        window.localStorage.removeItem(volumeStorageKey);
      } else {
        window.localStorage.setItem(
          volumeStorageKey,
          JSON.stringify({ shapes: drawnShapes, pins: drawnPins })
        );
      }
    } catch {
      // Ignore storage quota / restricted iframe errors
    }
  }, [drawnShapes, drawnPins, volumeStorageKey]);

  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    sunLight: THREE.DirectionalLight;
    terrainMesh: THREE.Mesh;
    terrainGeom: THREE.PlaneGeometry;
    tinWireMesh: THREE.Mesh;
    tinGeom: THREE.PlaneGeometry;
    skirtMesh: THREE.Mesh;
    skirtGeom: THREE.BufferGeometry;
    pointCloud: THREE.Points;
    pointGeom: THREE.BufferGeometry;
    pointMat: THREE.PointsMaterial;
    contourGroup: THREE.Group;
    minorContourLines: THREE.LineSegments;
    masterContourLines: THREE.LineSegments;
    orthoMat: THREE.MeshStandardMaterial;
    hypsoMat: THREE.MeshStandardMaterial;
    contourBaseMat: THREE.MeshStandardMaterial;
    tinBaseMat: THREE.MeshStandardMaterial;
    profileGroup: THREE.Group;
    profileLine: THREE.Line;
    drawOverlayGroup: THREE.Group;
    dxfOverlayGroup: THREE.Group;
    dxfContourGroup: THREE.Group;
    refPlaneGroup: THREE.Group;
    externalHost: THREE.Group;
    externalAsset: Loaded3DAssetResult | null;
    baseGrid: THREE.GridHelper;
    defaultOrthoTexture: THREE.CanvasTexture;
    customOrthoTexture: THREE.CanvasTexture | null;
    customOrthoMesh: THREE.Mesh;
    customOrthoMat: THREE.MeshStandardMaterial;
    maxAniso: number;
    cameraGoal: CameraGoal;
    requestRender: () => void;
    updateExaggeration: (ex: number) => void;
    updateRenderVisibility: (mode: RenderMode3D) => void;
    updateProfileGeometry: (
      p0: { x: number; z: number },
      p1: { x: number; z: number },
      ex: number
    ) => void;
    updateProfileHoverMarker: (sampleIdx: number | null) => void;
    refreshSurfaceSampler: () => void;
    rebuildDrawOverlay: () => void;
    rebuildDxfOverlay: () => void;
    rebuildDxfContourOverlay: () => void;
    rebuildCustomOrthoPlane: () => void;
    isSoftwareGl: boolean;
  } | null>(null);

  // Compute active profile endpoints using true active model bounds when available
  const activeProfileSegment = useMemo(() => {
    const defaultA = scenePlanBounds
      ? computeDefaultProfileEndpoints(scenePlanBounds, 'A')
      : {
          p0: { x: terrain.defaultProfileA.x0, z: terrain.defaultProfileA.z0 },
          p1: { x: terrain.defaultProfileA.x1, z: terrain.defaultProfileA.z1 },
        };
    const defaultB = scenePlanBounds
      ? computeDefaultProfileEndpoints(scenePlanBounds, 'B')
      : {
          p0: { x: terrain.defaultProfileB.x0, z: terrain.defaultProfileB.z0 },
          p1: { x: terrain.defaultProfileB.x1, z: terrain.defaultProfileB.z1 },
        };

    if (profileMode === 'A') {
      return {
        label: "Perfil A–A' (Oeste–Este)",
        ...defaultA,
      };
    }
    if (profileMode === 'B') {
      return {
        label: "Perfil B–B' (Norte–Sur)",
        ...defaultB,
      };
    }
    if (customPts.length === 2) {
      return {
        label: 'Corte Transversal Libre',
        p0: customPts[0],
        p1: customPts[1],
      };
    }
    return {
      label:
        customPts.length === 1
          ? 'Selecciona el 2.º punto sobre el modelo 3D'
          : 'Haz 2 clics en el modelo 3D para trazar el corte',
      ...defaultA,
    };
  }, [profileMode, customPts, terrain, scenePlanBounds]);

  const profileSamples = useMemo<ProfileSample[]>(() => {
    const res = sampleSceneProfile3D({
      p0: activeProfileSegment.p0,
      p1: activeProfileSegment.p1,
      sampleCount: 120,
      sampler: surfaceSamplerRef.current,
      exaggeration: exaggerationRef.current,
      terrain,
      demBounds: demElevationBounds,
      zMinM,
      zMaxM,
      metersPerUnit: metersPerUnitRef.current,
      externalHeightSpan,
      demElevToBaseY,
      demElevToViewerZ,
      baseYToViewerZ,
    });
    return res.samples;
  }, [
    terrain,
    activeProfileSegment,
    demElevationBounds,
    zMinM,
    zMaxM,
    surfaceRevision,
    externalHeightSpan,
  ]);

  // Fullscreen state synchronization & CSS fallback body scroll lock
  useEffect(() => {
    const onFsChange = () => {
      const el = viewerWrapperRef.current;
      setIsNativeFullscreen(Boolean(el && document.fullscreenElement === el));
      sceneRef.current?.requestRender();
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  useEffect(() => {
    if (!isCssFullscreen) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [isCssFullscreen]);

  const toggleFullscreen = async () => {
    const wrapper = viewerWrapperRef.current;
    if (!wrapper) return;

    if (document.fullscreenElement === wrapper) {
      try {
        await document.exitFullscreen();
      } catch {
        setIsNativeFullscreen(false);
      }
      return;
    }

    if (isCssFullscreenRef.current) {
      setIsCssFullscreen(false);
      return;
    }

    if (typeof wrapper.requestFullscreen === 'function') {
      try {
        await wrapper.requestFullscreen();
        return;
      } catch {
        // Fallback for restricted iframes / browsers
      }
    }
    setIsCssFullscreen(true);
  };

  const updateShape = (id: string, patch: Partial<DrawnShape3D>) => {
    setDrawnShapes((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)));
  };

  const commitDrawnShape = (
    type: 'line' | 'polygon',
    pts: DrawnPoint3D[],
    polygonKind: 'stockpile' | 'zone' = 'stockpile'
  ) => {
    if ((type === 'line' && pts.length < 2) || (type === 'polygon' && pts.length < 3)) return;
    const isZone = type === 'polygon' && polygonKind === 'zone';
    const visSpan = hasExternalRef.current
      ? Math.max(1e-4, externalHeightSpanRef.current)
      : computeDemVisualSpan(zMinMRef.current, zMaxMRef.current);
    const vertMetersPerUnit = Math.max(0.01, zMaxMRef.current - zMinMRef.current) / visSpan;

    const metrics = computeShapeMetrics(
      type,
      pts,
      metersPerUnitRef.current,
      vertMetersPerUnit
    );

    let volumeResult: {
      volumeSupported: boolean;
      cutVolumeM3: number;
      fillVolumeM3: number;
      netVolumeM3: number;
      baseMinY?: number;
      baseMaxY?: number;
      baseMinPt?: { x: number; z: number };
      baseMaxPt?: { x: number; z: number };
    } = {
      volumeSupported: false,
      cutVolumeM3: 0,
      fillVolumeM3: 0,
      netVolumeM3: 0,
    };

    if (type === 'polygon' && !isZone) {
      const ctx = sceneRef.current;
      const extMeshes: THREE.Mesh[] = [];
      const extPoints: THREE.Points[] = [];
      if (ctx && hasExternalRef.current) {
        ctx.externalHost.traverse((obj) => {
          if (!obj.visible) return;
          if (obj instanceof THREE.Mesh) extMeshes.push(obj);
          else if (obj instanceof THREE.Points) extPoints.push(obj);
        });
      }
      volumeResult = computePolygonVolumeMetrics(pts, {
        hasExternal: hasExternalRef.current,
        exaggeration: exaggerationRef.current,
        metersPerSceneUnit: metersPerUnitRef.current,
        verticalMetersPerUnit: vertMetersPerUnit,
        sampleDemBaseY: (x, z) =>
          demElevToBaseY(
            terrain.sampleElevationAt(x, z),
            demElevationBoundsRef.current.minM,
            demElevationBoundsRef.current.maxM
          ),
        externalMeshes: extMeshes,
        externalPoints: extPoints,
      });
    }

    const newId = `${isZone ? 'zone' : type}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDrawnShapes((prev) => {
      const sameTypeCount =
        type === 'line'
          ? prev.filter((s) => s.type === 'line').length + 1
          : isZone
          ? prev.filter((s) => s.type === 'polygon' && s.polygonKind === 'zone').length + 1
          : prev.filter((s) => s.type === 'polygon' && s.polygonKind !== 'zone').length + 1;
      const newShape: DrawnShape3D = {
        id: newId,
        type,
        polygonKind: type === 'polygon' ? polygonKind : undefined,
        label: isZone
          ? `Polígono ${sameTypeCount}`
          : type === 'polygon'
          ? `Acopio ${sameTypeCount}`
          : `Recta ${sameTypeCount}`,
        note: isZone ? '' : undefined,
        material: type === 'polygon' && !isZone ? drawMaterialRef.current : undefined,
        densityTonM3: type === 'polygon' && !isZone ? densityTonM3Ref.current : undefined,
        showLabel3D: type === 'polygon' ? true : undefined,
        points: pts,
        color: drawColorRef.current,
        opacity: type === 'polygon' ? drawOpacityRef.current : 1,
        visible: true,
        ...metrics,
        ...volumeResult,
      };
      return [...prev, newShape];
    });
    if (isZone) {
      setShowShapesPanel(true);
      setSelectedShapeId(null);
      setEditingAnnotationId(null);
      setEditingZonePolygonId(newId);
    } else if (type === 'polygon') {
      setShowShapesPanel(true);
      setEditingZonePolygonId(null);
      setSelectedShapeId(newId);
    }
    setActiveDrawPoints([]);
    previewDrawPointRef.current = null;
  };

  const commitPin = (pt: DrawnPoint3D) => {
    const newId = `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDrawnPins((prev) => {
      const pinCount = prev.filter((p) => p.kind !== 'annotation').length + 1;
      const newPin: DrawnPin3D = {
        id: newId,
        kind: 'pin',
        label: `Cota P-${pinCount}`,
        point: pt,
        color: drawColorRef.current,
        visible: true,
      };
      return [...prev, newPin];
    });
    setShowShapesPanel(true);
    setEditingZonePolygonId(null);
    setEditingAnnotationId(newId);
  };

  const commitAnnotation = (pt: DrawnPoint3D) => {
    const newId = `ann-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    setDrawnPins((prev) => {
      const annCount = prev.filter((p) => p.kind === 'annotation').length + 1;
      const newAnn: DrawnPin3D = {
        id: newId,
        kind: 'annotation',
        label: `Anotación ${annCount}`,
        note: '',
        point: pt,
        color: '#e879f9',
        visible: true,
      };
      return [...prev, newAnn];
    });
    setShowShapesPanel(true);
    setEditingZonePolygonId(null);
    setEditingAnnotationId(newId);
  };

  const captureScreenshotPng = () => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const { renderer, scene, camera, controls } = ctx;
    const prevSize = new THREE.Vector2();
    renderer.getSize(prevSize);
    const prevPixelRatio = renderer.getPixelRatio();
    const prevAspect = camera.aspect;

    const safePrevW = Math.max(1, prevSize.x);
    const safePrevH = Math.max(1, prevSize.y);
    const aspect = safePrevW / safePrevH;

    // Clamp target Ultra-HD 4K export dimensions safely to GPU hardware limits
    const gl = renderer.getContext();
    const maxRb = Number(gl.getParameter(gl.MAX_RENDERBUFFER_SIZE)) || 4096;
    const maxVpDims = gl.getParameter(gl.MAX_VIEWPORT_DIMS) as Int32Array | number[] | null;
    const maxVpW = maxVpDims && maxVpDims[0] ? Number(maxVpDims[0]) : 4096;
    const maxVpH = maxVpDims && maxVpDims[1] ? Number(maxVpDims[1]) : 4096;
    const maxTex = renderer.capabilities.maxTextureSize || 4096;
    const maxAllowedW = Math.min(4096, maxRb, maxVpW, maxTex);
    const maxAllowedH = Math.min(4096, maxRb, maxVpH, maxTex);

    const targetLongEdge = 4096;
    let exportW: number;
    let exportH: number;
    if (aspect >= 1) {
      exportW = Math.min(maxAllowedW, targetLongEdge);
      exportH = Math.round(exportW / aspect);
      if (exportH > maxAllowedH) {
        exportH = maxAllowedH;
        exportW = Math.round(exportH * aspect);
      }
    } else {
      exportH = Math.min(maxAllowedH, targetLongEdge);
      exportW = Math.round(exportH * aspect);
      if (exportW > maxAllowedW) {
        exportW = maxAllowedW;
        exportH = Math.round(exportW / aspect);
      }
    }
    exportW = Math.max(safePrevW, exportW);
    exportH = Math.max(safePrevH, exportH);

    const exportCanvas = document.createElement('canvas');
    exportCanvas.width = exportW;
    exportCanvas.height = exportH;
    const exportCtx2d = exportCanvas.getContext('2d');

    let fallbackDataUrl: string | null = null;
    try {
      controls.update();
      renderer.setPixelRatio(1);
      renderer.setSize(exportW, exportH, false);
      camera.aspect = exportW / exportH;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);

      if (exportCtx2d) {
        exportCtx2d.imageSmoothingEnabled = true;
        exportCtx2d.imageSmoothingQuality = 'high';
        exportCtx2d.drawImage(renderer.domElement, 0, 0, exportW, exportH);
      } else {
        fallbackDataUrl = renderer.domElement.toDataURL('image/png');
      }
    } finally {
      renderer.setPixelRatio(prevPixelRatio);
      renderer.setSize(safePrevW, safePrevH, false);
      camera.aspect = prevAspect;
      camera.updateProjectionMatrix();
      renderer.render(scene, camera);
    }

    const safeName = (external3DSource?.label || quarry?.name || 'modelo-3d')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-');
    const fileName = `captura-3d-${safeName}-${exportW}x${exportH}-${new Date()
      .toISOString()
      .slice(0, 10)}.png`;

    const triggerDownload = (href: string, revokeAfter = false) => {
      const a = document.createElement('a');
      a.href = href;
      a.download = fileName;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      if (revokeAfter) {
        window.setTimeout(() => URL.revokeObjectURL(href), 1500);
      }
    };

    if (exportCtx2d && typeof exportCanvas.toBlob === 'function') {
      exportCanvas.toBlob((blob) => {
        if (blob) {
          const url = URL.createObjectURL(blob);
          triggerDownload(url, true);
        } else {
          triggerDownload(exportCanvas.toDataURL('image/png'));
        }
      }, 'image/png');
    } else {
      triggerDownload(fallbackDataUrl ?? exportCanvas.toDataURL('image/png'));
    }
  };

  const computeModelFramingGoal = (
    preset: CameraPresetId,
    exVal: number,
    snapImmediate = false
  ) => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    const dirVec =
      preset === 'nadir'
        ? new THREE.Vector3(0, 1, 0.012).normalize()
        : preset === 'north'
        ? new THREE.Vector3(0, 0.28, -1).normalize()
        : preset === 'east'
        ? new THREE.Vector3(1, 0.28, 0).normalize()
        : new THREE.Vector3(0.66, 0.56, 0.68).normalize();

    const target = new THREE.Vector3(0, 0, 0);
    let fitDist = 420;

    if (hasExternalRef.current && ctx.externalAsset) {
      ctx.externalAsset.group.scale.y = exVal;
      ctx.externalAsset.group.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(ctx.externalAsset.group);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        box.getCenter(target);
        box.getSize(size);
        const radius = Math.max(24, size.length() * 0.5);
        const vFov = THREE.MathUtils.degToRad(ctx.camera.fov);
        const aspect = Math.max(0.5, ctx.camera.aspect || 1.4);
        const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
        const distV = radius / Math.sin(vFov / 2);
        const distH = radius / Math.sin(hFov / 2);
        fitDist = Math.max(distV, distH) * 0.92;
      }
    } else if (contourDxfRef.current && ctx.dxfContourGroup.children.length > 0) {
      ctx.dxfContourGroup.scale.y = exVal;
      ctx.dxfContourGroup.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(ctx.dxfContourGroup);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        box.getCenter(target);
        box.getSize(size);
        const radius = Math.max(24, size.length() * 0.5);
        const vFov = THREE.MathUtils.degToRad(ctx.camera.fov);
        const aspect = Math.max(0.5, ctx.camera.aspect || 1.4);
        const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
        const distV = radius / Math.sin(vFov / 2);
        const distH = radius / Math.sin(hFov / 2);
        fitDist = Math.max(distV, distH) * 0.92;
      }
    } else if (customOrthoCanvasRef.current && ctx.customOrthoMesh.visible) {
      ctx.customOrthoMesh.updateMatrixWorld(true);
      const box = new THREE.Box3().setFromObject(ctx.customOrthoMesh);
      if (!box.isEmpty()) {
        const size = new THREE.Vector3();
        box.getCenter(target);
        box.getSize(size);
        const radius = Math.max(40, size.length() * 0.5);
        const vFov = THREE.MathUtils.degToRad(ctx.camera.fov);
        const aspect = Math.max(0.5, ctx.camera.aspect || 1.4);
        const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
        const distV = radius / Math.sin(vFov / 2);
        const distH = radius / Math.sin(hFov / 2);
        fitDist = Math.max(distV, distH) * 0.94;
      }
    } else {
      const visSpan = computeDemVisualSpan(zMinMRef.current, zMaxMRef.current);
      target.set(0, Math.min(80, visSpan * 0.32 * exVal), 0);
      const radius = Math.max(120, Math.max(TERRAIN_SPAN_M, visSpan * exVal) * 0.55);
      const vFov = THREE.MathUtils.degToRad(ctx.camera.fov);
      const aspect = Math.max(0.5, ctx.camera.aspect || 1.4);
      const hFov = 2 * Math.atan(Math.tan(vFov / 2) * aspect);
      fitDist = Math.max(radius / Math.sin(vFov / 2), radius / Math.sin(hFov / 2)) * 0.92;
    }

    const goalPos = target.clone().addScaledVector(dirVec, fitDist);
    ctx.cameraGoal.target.copy(target);
    ctx.cameraGoal.pos.copy(goalPos);
    if (snapImmediate) {
      ctx.camera.position.copy(goalPos);
      ctx.controls.target.copy(target);
      ctx.controls.update();
      ctx.cameraGoal.active = false;
    } else {
      ctx.cameraGoal.active = true;
    }
    ctx.requestRender();
  };

  const resetCameraView = () => {
    setActivePreset('oblique');
    computeModelFramingGoal('oblique', exaggeration);
  };

  const focusPin = (pin: DrawnPin3D) => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    const yWorld = pin.point.baseY * exaggeration;
    ctx.cameraGoal.target.set(pin.point.x, yWorld + 4, pin.point.z);
    ctx.cameraGoal.pos.set(pin.point.x + 48, yWorld + 44, pin.point.z + 52);
    ctx.cameraGoal.active = true;
    ctx.requestRender();
  };

  const focusShape = (shape: DrawnShape3D) => {
    const ctx = sceneRef.current;
    if (!ctx || shape.points.length === 0) return;
    let cx = 0;
    let cy = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of shape.points) {
      cx += p.x;
      cy += p.baseY * exaggeration;
      cz += p.z;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.z < minZ) minZ = p.z;
      if (p.z > maxZ) maxZ = p.z;
    }
    cx /= shape.points.length;
    cy /= shape.points.length;
    cz /= shape.points.length;
    const span = Math.max(28, Math.hypot(maxX - minX, maxZ - minZ));
    ctx.cameraGoal.target.set(cx, cy + 5, cz);
    ctx.cameraGoal.pos.set(cx + span * 1.15, cy + span * 0.95 + 16, cz + span * 1.2);
    ctx.cameraGoal.active = true;
    ctx.requestRender();
  };

  // Keyboard shortcuts ('H' dock, 'F' fullscreen, 'Esc' cancel drawing / exit fullscreen, 'Enter' close polygon, 'Backspace' undo vertex)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement ||
        e.target instanceof HTMLSelectElement
      ) {
        return;
      }
      if (e.key === 'h' || e.key === 'H') {
        setDockOpen((prev) => !prev);
      } else if (e.key === 'f' || e.key === 'F') {
        e.preventDefault();
        void toggleFullscreen();
      } else if (e.key === 'Escape') {
        if (activeDrawPointsRef.current.length > 0) {
          setActiveDrawPoints([]);
          previewDrawPointRef.current = null;
          sceneRef.current?.rebuildDrawOverlay();
          sceneRef.current?.requestRender();
        } else if (drawToolRef.current !== 'orbit') {
          setDrawTool('orbit');
          previewDrawPointRef.current = null;
        } else if (isCssFullscreenRef.current) {
          setIsCssFullscreen(false);
        }
      } else if (
        e.key === 'Enter' &&
        (drawToolRef.current === 'polygon' || drawToolRef.current === 'zone')
      ) {
        if (activeDrawPointsRef.current.length >= 3) {
          e.preventDefault();
          commitDrawnShape(
            'polygon',
            activeDrawPointsRef.current,
            drawToolRef.current === 'zone' ? 'zone' : 'stockpile'
          );
        }
      } else if (
        (e.key === 'Backspace' || ((e.ctrlKey || e.metaKey) && (e.key === 'z' || e.key === 'Z'))) &&
        drawToolRef.current !== 'orbit' &&
        activeDrawPointsRef.current.length > 0
      ) {
        e.preventDefault();
        setActiveDrawPoints((prev) => prev.slice(0, -1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  // Build & manage Three.js scene lifecycle
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const width = Math.max(320, container.clientWidth);
    const height = Math.max(320, container.clientHeight);

    // Detect software WebGL rasterizer solely to adjust rendering cost
    const probeCanvas = document.createElement('canvas');
    const probeGl = probeCanvas.getContext('webgl2') || probeCanvas.getContext('webgl');
    let rendererStr = '';
    if (probeGl) {
      const dbg = probeGl.getExtension('WEBGL_debug_renderer_info');
      rendererStr = dbg ? String(probeGl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '') : '';
    }
    const isSoftwareGl = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(rendererStr);

    const renderer = new THREE.WebGLRenderer({
      antialias: !isSoftwareGl,
      powerPreference: 'high-performance',
      alpha: false,
    });
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(width, height);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.04;
    renderer.shadowMap.enabled = !isSoftwareGl;
    if (!isSoftwareGl) {
      renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    }

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setContextLost(true);
    };
    const handleContextRestored = () => {
      setContextLost(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#090d16');
    scene.fog = new THREE.FogExp2('#090d16', 0.00095);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.55;

    const camera = new THREE.PerspectiveCamera(44, width / height, 1.5, 2400);
    camera.position.set(270, 250, 285);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(0, 42, 0);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.07;
    controls.maxPolarAngle = Math.PI * 0.485;
    controls.minDistance = 45;
    controls.maxDistance = 850;
    controls.update();

    // Lighting
    const hemiLight = new THREE.HemisphereLight('#bcd6ff', '#2d241c', 0.58);
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight('#fff2dc', 2.15);
    sunLight.position.set(220, 260, 180);
    if (!isSoftwareGl) {
      sunLight.castShadow = true;
      sunLight.shadow.mapSize.set(2048, 2048);
      sunLight.shadow.camera.near = 20;
      sunLight.shadow.camera.far = 950;
      sunLight.shadow.camera.left = -260;
      sunLight.shadow.camera.right = 260;
      sunLight.shadow.camera.top = 260;
      sunLight.shadow.camera.bottom = -260;
      sunLight.shadow.bias = -0.0006;
    }
    scene.add(sunLight);

    // Textures (1024x1024 high-res DEM orthophoto & hypsometry)
    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const orthoCanvas = renderOrthophotoCanvas(terrain, 1024);
    const orthoTexture = new THREE.CanvasTexture(orthoCanvas);
    orthoTexture.colorSpace = THREE.SRGBColorSpace;
    orthoTexture.anisotropy = maxAniso;
    orthoTexture.minFilter = THREE.LinearMipmapLinearFilter;
    orthoTexture.magFilter = THREE.LinearFilter;

    const hypsoCanvas = renderHypsometryCanvas(terrain, 1024);
    const hypsoTexture = new THREE.CanvasTexture(hypsoCanvas);
    hypsoTexture.colorSpace = THREE.SRGBColorSpace;
    hypsoTexture.anisotropy = maxAniso;
    hypsoTexture.minFilter = THREE.LinearMipmapLinearFilter;
    hypsoTexture.magFilter = THREE.LinearFilter;

    // 1. Main DEM Terrain Mesh
    const gSize = terrain.gridSize;
    const terrainGeom = new THREE.PlaneGeometry(TERRAIN_SPAN_M, TERRAIN_SPAN_M, gSize - 1, gSize - 1);
    terrainGeom.rotateX(-Math.PI / 2);

    const orthoMat = new THREE.MeshStandardMaterial({
      map: orthoTexture,
      roughness: 0.88,
      metalness: 0.04,
    });
    const hypsoMat = new THREE.MeshStandardMaterial({
      map: hypsoTexture,
      roughness: 0.72,
      metalness: 0.06,
    });
    const contourBaseMat = new THREE.MeshStandardMaterial({
      map: orthoTexture,
      color: new THREE.Color('#9ca3af'),
      roughness: 0.9,
      metalness: 0.03,
    });
    const tinBaseMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color('#0f172a'),
      roughness: 0.92,
      metalness: 0.1,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });

    const terrainMesh = new THREE.Mesh(terrainGeom, orthoMat);
    terrainMesh.receiveShadow = !isSoftwareGl;
    terrainMesh.castShadow = !isSoftwareGl;
    scene.add(terrainMesh);

    // 2. TIN Delaunay Wireframe Mesh (96x96 high-resolution triangulated grid)
    const tinSeg = 96;
    const tinGeom = new THREE.PlaneGeometry(TERRAIN_SPAN_M, TERRAIN_SPAN_M, tinSeg, tinSeg);
    tinGeom.rotateX(-Math.PI / 2);
    const tinWireMat = new THREE.MeshBasicMaterial({
      color: '#38bdf8',
      wireframe: true,
      transparent: true,
      opacity: 0.82,
    });
    const tinWireMesh = new THREE.Mesh(tinGeom, tinWireMat);
    tinWireMesh.visible = false;
    scene.add(tinWireMesh);

    // 3. Dark Bedrock Skirt / Plinth around DEM perimeter
    const skirtGeom = new THREE.BufferGeometry();
    const skirtMat = new THREE.MeshStandardMaterial({
      color: '#1e2430',
      roughness: 0.92,
      metalness: 0.08,
      side: THREE.DoubleSide,
    });
    const skirtMesh = new THREE.Mesh(skirtGeom, skirtMat);
    scene.add(skirtMesh);

    // 4. Photogrammetric Point Cloud (360 x 360 = 129,600 points classified by Z)
    const pcGrid = 360;
    const pcCount = pcGrid * pcGrid;
    const pcPositions = new Float32Array(pcCount * 3);
    const pcColors = new Float32Array(pcCount * 3);
    const pcRawElev = new Float32Array(pcCount);
    for (let r = 0; r < pcGrid; r++) {
      const baseZ = -TERRAIN_HALF_M + (r / (pcGrid - 1)) * TERRAIN_SPAN_M;
      for (let c = 0; c < pcGrid; c++) {
        const baseX = -TERRAIN_HALF_M + (c / (pcGrid - 1)) * TERRAIN_SPAN_M;
        const jx = (Math.sin(r * 19.3 + c * 7.1) * 0.5) * 0.85;
        const jz = (Math.cos(r * 11.7 + c * 23.9) * 0.5) * 0.85;
        const wx = Math.max(-TERRAIN_HALF_M, Math.min(TERRAIN_HALF_M, baseX + jx));
        const wz = Math.max(-TERRAIN_HALF_M, Math.min(TERRAIN_HALF_M, baseZ + jz));
        const elev = terrain.sampleElevationAt(wx, wz);
        const [cr, cg, cb] = hypsometricColorRgb(elev);

        const i = r * pcGrid + c;
        pcPositions[i * 3] = wx;
        pcPositions[i * 3 + 1] = demElevToBaseY(
          elev,
          demElevationBoundsRef.current.minM,
          demElevationBoundsRef.current.maxM
        );
        pcPositions[i * 3 + 2] = wz;
        pcColors[i * 3] = cr / 255;
        pcColors[i * 3 + 1] = cg / 255;
        pcColors[i * 3 + 2] = cb / 255;
        pcRawElev[i] = elev;
      }
    }
    const pointGeom = new THREE.BufferGeometry();
    pointGeom.setAttribute('position', new THREE.BufferAttribute(pcPositions, 3));
    pointGeom.setAttribute('color', new THREE.BufferAttribute(pcColors, 3));
    const pointSpriteTex = createPointCircleSpriteTexture();
    const pointMat = new THREE.PointsMaterial({
      size: pointSizeRef.current,
      sizeAttenuation: true,
      vertexColors: true,
      map: pointSpriteTex,
      alphaTest: 0.5,
    });
    const pointCloud = new THREE.Points(pointGeom, pointMat);
    pointCloud.visible = false;
    scene.add(pointCloud);

    // 5. 3D Contour Lines (Master 5m + Intermediate 1m)
    const contourSegs = extractContours(terrain, 1);
    const minorSegs = contourSegs.filter((s) => !s.isMaster);
    const masterSegs = contourSegs.filter((s) => s.isMaster);

    const buildContourGeom = (segs: typeof contourSegs) => {
      const arr = new Float32Array(segs.length * 6);
      const elevs = new Float32Array(segs.length);
      for (let i = 0; i < segs.length; i++) {
        const s = segs[i];
        const y0 =
          demElevToBaseY(
            s.elevationM,
            demElevationBoundsRef.current.minM,
            demElevationBoundsRef.current.maxM
          ) + 0.2;
        arr[i * 6] = s.x1;
        arr[i * 6 + 1] = y0;
        arr[i * 6 + 2] = s.z1;
        arr[i * 6 + 3] = s.x2;
        arr[i * 6 + 4] = y0;
        arr[i * 6 + 5] = s.z2;
        elevs[i] = s.elevationM;
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
      g.userData.elevs = elevs;
      return g;
    };

    const minorGeom = buildContourGeom(minorSegs);
    const masterGeom = buildContourGeom(masterSegs);
    const minorContourLines = new THREE.LineSegments(
      minorGeom,
      new THREE.LineBasicMaterial({ color: '#f59e0b', transparent: true, opacity: 0.72 })
    );
    const masterContourLines = new THREE.LineSegments(
      masterGeom,
      new THREE.LineBasicMaterial({ color: '#f8fafc', transparent: true, opacity: 0.96 })
    );
    const contourGroup = new THREE.Group();
    contourGroup.add(minorContourLines);
    contourGroup.add(masterContourLines);
    contourGroup.visible = false;
    scene.add(contourGroup);

    // Reference metric grid beneath plinth
    const baseGrid = new THREE.GridHelper(TERRAIN_SPAN_M + 40, 20, '#1e293b', '#131c2e');
    baseGrid.position.y = -14.2;
    scene.add(baseGrid);

    // 7. Transverse Profile Line + Start/End Surface Points on terrain/model
    const profileGroup = new THREE.Group();
    const profileLineGeom = new THREE.BufferGeometry();
    const profileLine = new THREE.Line(
      profileLineGeom,
      new THREE.LineBasicMaterial({
        color: '#f43f5e',
        transparent: true,
        opacity: 0.98,
        depthWrite: false,
      })
    );
    profileLine.renderOrder = 20;

    const profileMarkersGroup = new THREE.Group();
    const profileHoverGroup = new THREE.Group();
    profileHoverGroup.visible = false;
    const hoverDotGeom = new THREE.SphereGeometry(1, 14, 14);
    const hoverDotMat = new THREE.MeshBasicMaterial({
      color: '#facc15',
      toneMapped: false,
    });
    const hoverDotMesh = new THREE.Mesh(hoverDotGeom, hoverDotMat);
    hoverDotMesh.renderOrder = 23;
    profileHoverGroup.add(hoverDotMesh);

    profileGroup.add(profileLine);
    profileGroup.add(profileMarkersGroup);
    profileGroup.add(profileHoverGroup);
    scene.add(profileGroup);

    // 8. Host Group for Uploaded External 3D Meshes & Point Clouds
    const externalHost = new THREE.Group();
    scene.add(externalHost);

    // 8b. Georeferenced 3D Orthophoto RGB Base Plane (for standalone ortho, contours+ortho, or pointcloud+ortho)
    const customOrthoMat = new THREE.MeshStandardMaterial({
      color: '#ffffff',
      roughness: 0.88,
      metalness: 0.03,
      transparent: true,
      alphaTest: 0.02,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 2,
      polygonOffsetUnits: 2,
    });
    const customOrthoGeom: THREE.BufferGeometry = new THREE.PlaneGeometry(TERRAIN_SPAN_M, TERRAIN_SPAN_M, 1, 1);
    customOrthoGeom.rotateX(-Math.PI / 2);
    const customOrthoMesh: THREE.Mesh = new THREE.Mesh(customOrthoGeom, customOrthoMat);
    customOrthoMesh.receiveShadow = !isSoftwareGl;
    customOrthoMesh.visible = false;
    customOrthoMesh.renderOrder = 1;
    scene.add(customOrthoMesh);

    // 9. Interactive 3D Drawings Overlay (Lines, Polygons, Pins, Translucent Shading)
    const drawOverlayGroup = new THREE.Group();
    scene.add(drawOverlayGroup);

    // 9b. Admin-Uploaded Flight 3D DXF Overlay (3D Perimeters, Surfaces & Stockpiles)
    const dxfOverlayGroup = new THREE.Group();
    scene.add(dxfOverlayGroup);

    // 9c. Uploaded Contour DXF Lines Overlay (Curvas de Nivel DXF)
    const dxfContourGroup = new THREE.Group();
    scene.add(dxfContourGroup);

    // 10. Horizontal Reference Elevation / Flood / Bench-Floor Plane
    const refPlaneGroup = new THREE.Group();
    const refPlaneGeom = new THREE.PlaneGeometry(TERRAIN_SPAN_M * 1.06, TERRAIN_SPAN_M * 1.06);
    refPlaneGeom.rotateX(-Math.PI / 2);
    const refPlaneMat = new THREE.MeshBasicMaterial({
      color: '#0ea5e9',
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const refPlaneMesh = new THREE.Mesh(refPlaneGeom, refPlaneMat);
    refPlaneMesh.renderOrder = 2;
    const refPlaneEdgesGeom = new THREE.EdgesGeometry(refPlaneGeom);
    const refPlaneEdges = new THREE.LineSegments(
      refPlaneEdgesGeom,
      new THREE.LineBasicMaterial({ color: '#38bdf8', transparent: true, opacity: 0.85 })
    );
    refPlaneGroup.add(refPlaneMesh);
    refPlaneGroup.add(refPlaneEdges);
    refPlaneGroup.visible = false;
    scene.add(refPlaneGroup);

    // Helpers for dynamic exaggeration updates
    const updateSkirtGeometry = (ex: number) => {
      const bottomY = -14;
      const positions: number[] = [];
      const addWallStrip = (pts: Array<{ x: number; y: number; z: number }>) => {
        for (let i = 0; i < pts.length - 1; i++) {
          const a = pts[i];
          const b = pts[i + 1];
          positions.push(a.x, a.y, a.z, b.x, b.y, b.z, a.x, bottomY, a.z);
          positions.push(b.x, b.y, b.z, b.x, bottomY, b.z, a.x, bottomY, a.z);
        }
      };

      const north: Array<{ x: number; y: number; z: number }> = [];
      const south: Array<{ x: number; y: number; z: number }> = [];
      const west: Array<{ x: number; y: number; z: number }> = [];
      const east: Array<{ x: number; y: number; z: number }> = [];

      const demMin = demElevationBoundsRef.current.minM;
      const demMax = demElevationBoundsRef.current.maxM;

      for (let i = 0; i < gSize; i++) {
        const coord = -TERRAIN_HALF_M + (i / (gSize - 1)) * TERRAIN_SPAN_M;
        north.push({
          x: coord,
          y: demElevToBaseY(terrain.heights[i], demMin, demMax) * ex,
          z: -TERRAIN_HALF_M,
        });
        south.push({
          x: coord,
          y:
            demElevToBaseY(
              terrain.heights[(gSize - 1) * gSize + i],
              demMin,
              demMax
            ) * ex,
          z: TERRAIN_HALF_M,
        });
        west.push({
          x: -TERRAIN_HALF_M,
          y: demElevToBaseY(terrain.heights[i * gSize], demMin, demMax) * ex,
          z: coord,
        });
        east.push({
          x: TERRAIN_HALF_M,
          y:
            demElevToBaseY(
              terrain.heights[i * gSize + (gSize - 1)],
              demMin,
              demMax
            ) * ex,
          z: coord,
        });
      }

      addWallStrip(north);
      addWallStrip(south.reverse());
      addWallStrip(west.reverse());
      addWallStrip(east);

      skirtGeom.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
      skirtGeom.computeVertexNormals();
    };

    let activeProfileSurfPts: Array<{ x: number; ySurf: number; z: number }> = [];
    let activeProfileHorizSpan = 400;

    const updateProfileHoverMarker = (sampleIdx: number | null) => {
      if (
        sampleIdx === null ||
        !showProfileIn3DRef.current ||
        activeProfileSurfPts.length === 0 ||
        sampleIdx < 0 ||
        sampleIdx >= activeProfileSurfPts.length
      ) {
        profileHoverGroup.visible = false;
        return;
      }
      const pt = activeProfileSurfPts[sampleIdx];
      const dotRadius = Math.max(0.35, activeProfileHorizSpan * 0.0022);
      hoverDotMesh.position.set(pt.x, pt.ySurf, pt.z);
      hoverDotMesh.scale.setScalar(dotRadius);
      profileHoverGroup.visible = true;
    };

    const updateProfileGeometry = (
      p0: { x: number; z: number },
      p1: { x: number; z: number },
      ex: number
    ) => {
      while (profileMarkersGroup.children.length > 0) {
        const child = profileMarkersGroup.children[0];
        profileMarkersGroup.remove(child);
        disposeObject3DTree(child);
      }

      const mode = profileModeRef.current;
      const customPoints = customPtsRef.current;

      // Custom mode before 1st point: clear cut until user clicks P1
      if (mode === 'custom' && customPoints.length === 0) {
        activeProfileSurfPts = [];
        profileLine.visible = false;
        profileHoverGroup.visible = false;
        return;
      }

      // Custom mode with only 1st point placed: show P1 surface point while awaiting P2
      if (mode === 'custom' && customPoints.length === 1) {
        activeProfileSurfPts = [];
        profileLine.visible = false;
        profileHoverGroup.visible = false;

        const pt1 = customPoints[0];
        const singleRes = sampleSceneProfile3D({
          p0: pt1,
          p1: pt1,
          sampleCount: 2,
          sampler: surfaceSamplerRef.current,
          exaggeration: ex,
          terrain,
          demBounds: demElevationBoundsRef.current,
          zMinM: zMinMRef.current,
          zMaxM: zMaxMRef.current,
          metersPerUnit: metersPerUnitRef.current,
          externalHeightSpan: externalHeightSpanRef.current,
          demElevToBaseY,
          demElevToViewerZ,
          baseYToViewerZ,
        });
        const hSpan = singleRes.horizSpan;
        const surfOffset = Math.max(0.18, hSpan * 0.0007);
        const ySurf = singleRes.points3D[0].baseY * ex + surfOffset;
        const capRadius = Math.max(0.32, hSpan * 0.002);

        const pointMat = new THREE.MeshBasicMaterial({ color: '#f43f5e', toneMapped: false });
        const startSphere = new THREE.Mesh(new THREE.SphereGeometry(capRadius, 14, 14), pointMat);
        startSphere.position.set(pt1.x, ySurf, pt1.z);
        startSphere.renderOrder = 22;

        profileMarkersGroup.add(startSphere);
        return;
      }

      const sampled = sampleSceneProfile3D({
        p0,
        p1,
        sampleCount: 120,
        sampler: surfaceSamplerRef.current,
        exaggeration: ex,
        terrain,
        demBounds: demElevationBoundsRef.current,
        zMinM: zMinMRef.current,
        zMaxM: zMaxMRef.current,
        metersPerUnit: metersPerUnitRef.current,
        externalHeightSpan: externalHeightSpanRef.current,
        demElevToBaseY,
        demElevToViewerZ,
        baseYToViewerZ,
      });

      const pts = sampled.points3D;
      const steps = pts.length;
      const hSpan = sampled.horizSpan;
      activeProfileHorizSpan = hSpan;
      const surfOffset = Math.max(0.18, hSpan * 0.0007);
      const tubeRadius = Math.max(0.11, hSpan * 0.00055);
      const capRadius = Math.max(0.3, hSpan * 0.0018);

      const linePos = new Float32Array(steps * 3);
      const curvePts: THREE.Vector3[] = new Array(steps);
      activeProfileSurfPts = new Array(steps);

      for (let i = 0; i < steps; i++) {
        const pt = pts[i];
        const ySurf = pt.baseY * ex + surfOffset;
        activeProfileSurfPts[i] = { x: pt.x, ySurf, z: pt.z };
        curvePts[i] = new THREE.Vector3(pt.x, ySurf, pt.z);

        linePos[i * 3] = pt.x;
        linePos[i * 3 + 1] = ySurf;
        linePos[i * 3 + 2] = pt.z;
      }

      profileLine.visible = true;
      profileLineGeom.setAttribute('position', new THREE.BufferAttribute(linePos, 3));
      profileLineGeom.computeBoundingSphere();

      // Surface-hugging fine 3D line + start/end surface spheres only
      if (curvePts.length >= 2) {
        const cutCurve = new THREE.CatmullRomCurve3(curvePts, false, 'centripetal', 0.2);
        const tubeGeom = new THREE.TubeGeometry(cutCurve, Math.min(120, curvePts.length), tubeRadius, 6, false);
        const tubeMat = new THREE.MeshBasicMaterial({
          color: '#f43f5e',
          toneMapped: false,
        });
        const tubeMesh = new THREE.Mesh(tubeGeom, tubeMat);
        tubeMesh.renderOrder = 20;
        profileMarkersGroup.add(tubeMesh);

        const startSurf = activeProfileSurfPts[0];
        const endSurf = activeProfileSurfPts[steps - 1];
        for (const endPt of [startSurf, endSurf]) {
          const endSphere = new THREE.Mesh(new THREE.SphereGeometry(capRadius, 12, 12), tubeMat);
          endSphere.position.set(endPt.x, endPt.ySurf, endPt.z);
          endSphere.renderOrder = 22;
          profileMarkersGroup.add(endSphere);
        }
      }

      updateProfileHoverMarker(hoverSampleIdxRef.current);
    };

    const refreshSurfaceSampler = () => {
      const extAsset = sceneRef.current?.externalAsset ?? null;
      const extLoaded = Boolean(extAsset && hasExternalRef.current);
      const contourLoaded = Boolean(contourDxfRef.current && dxfContourGroup.children.length > 0);
      const hasCustomOrtho = Boolean(customOrthoCanvasRef.current && sceneRef.current?.customOrthoTexture);

      const { sampler, bounds } = buildSceneSurfaceSampler({
        hasExternal: extLoaded,
        externalHost,
        externalCadTransform: extAsset?.cadTransform ?? null,
        exaggeration: exaggerationRef.current,
        contourLoaded,
        dxfContourGroup,
        contourCadTransform: contourCadTransformRef.current,
        hasCustomOrtho,
        customOrthoMesh,
        orthoCadTransform: orthoCadTransformRef.current,
      });

      surfaceSamplerRef.current = sampler;
      setScenePlanBounds((prev) => {
        if (!prev && !bounds) return prev;
        if (
          prev &&
          bounds &&
          Math.abs(prev.minX - bounds.minX) < 0.01 &&
          Math.abs(prev.maxX - bounds.maxX) < 0.01 &&
          Math.abs(prev.minZ - bounds.minZ) < 0.01 &&
          Math.abs(prev.maxZ - bounds.maxZ) < 0.01
        ) {
          return prev;
        }
        return bounds;
      });
      setSurfaceRevision((r) => r + 1);
    };

    const updateExaggeration = (ex: number) => {
      const zMin = demElevationBoundsRef.current.minM;
      const zMax = demElevationBoundsRef.current.maxM;

      // Main DEM
      const posAttr = terrainGeom.attributes.position as THREE.BufferAttribute;
      for (let r = 0; r < gSize; r++) {
        for (let c = 0; c < gSize; c++) {
          const idx = r * gSize + c;
          const y = demElevToBaseY(terrain.heights[idx], zMin, zMax) * ex;
          posAttr.setY(idx, y);
        }
      }
      posAttr.needsUpdate = true;
      terrainGeom.computeVertexNormals();

      // TIN mesh
      const tinPos = tinGeom.attributes.position as THREE.BufferAttribute;
      const tinCountPerSide = tinSeg + 1;
      for (let r = 0; r < tinCountPerSide; r++) {
        const wz = -TERRAIN_HALF_M + (r / tinSeg) * TERRAIN_SPAN_M;
        for (let c = 0; c < tinCountPerSide; c++) {
          const wx = -TERRAIN_HALF_M + (c / tinSeg) * TERRAIN_SPAN_M;
          const elev = terrain.sampleElevationAt(wx, wz);
          tinPos.setY(r * tinCountPerSide + c, demElevToBaseY(elev, zMin, zMax) * ex + 0.12);
        }
      }
      tinPos.needsUpdate = true;

      // Point Cloud
      const pcAttr = pointGeom.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < pcCount; i++) {
        pcAttr.setY(i, demElevToBaseY(pcRawElev[i], zMin, zMax) * ex + 0.25);
      }
      pcAttr.needsUpdate = true;

      // Contours
      const liftContours = (geom: THREE.BufferGeometry, offset: number) => {
        const p = geom.attributes.position as THREE.BufferAttribute;
        const elevs = geom.userData.elevs as Float32Array;
        for (let i = 0; i < elevs.length; i++) {
          const y = demElevToBaseY(elevs[i], zMin, zMax) * ex + offset;
          p.setY(i * 2, y);
          p.setY(i * 2 + 1, y);
        }
        p.needsUpdate = true;
      };
      liftContours(minorGeom, 0.22);
      liftContours(masterGeom, 0.34);

      // Skirt
      updateSkirtGeometry(ex);
    };

    const updateRenderVisibility = (mode: RenderMode3D) => {
      const extAsset = sceneRef.current?.externalAsset ?? null;
      const extLoaded = Boolean(extAsset && hasExternalRef.current);
      const contourLoaded = Boolean(contourDxfRef.current && dxfContourGroup.children.length > 0);
      const hasCustomOrtho = Boolean(customOrthoCanvasRef.current && sceneRef.current?.customOrthoTexture);
      const hideSyntheticDem =
        extLoaded || contourLoaded || hasCustomOrtho || Boolean(orthoLoadingRef.current);

      terrainMesh.visible = !hideSyntheticDem && mode !== 'nube';
      skirtMesh.visible = !hideSyntheticDem && mode !== 'nube';
      contourGroup.visible = !hideSyntheticDem && mode === 'curvas';
      pointCloud.visible = !hideSyntheticDem && mode === 'nube';
      tinWireMesh.visible = !hideSyntheticDem && mode === 'tin';
      profileGroup.visible = showProfileIn3DRef.current;
      externalHost.visible = extLoaded;

      const showOrthoPlane =
        hasCustomOrtho &&
        (!extLoaded || extAsset?.kind === 'pointcloud') &&
        (mode === 'ortofoto' || mode === 'dxf' || (mode === 'curvas' && !extLoaded));
      customOrthoMesh.visible = showOrthoPlane;
      customOrthoMat.color.set(mode === 'curvas' && contourLoaded ? '#cbd5e1' : '#ffffff');

      dxfOverlayGroup.visible =
        Boolean(dxfOverlayRef.current) && (mode === 'dxf' || showDxfOverlayRef.current);
      dxfContourGroup.visible =
        contourLoaded && (showDxfContoursRef.current || mode === 'curvas');

      if (extLoaded && extAsset) {
        extAsset.setHypsometricMode(mode === 'hipsometria');
        extAsset.setWireframeMode(mode === 'tin');
        extAsset.setOrthophotoOverlay(
          mode === 'ortofoto' && sceneRef.current?.customOrthoTexture
            ? sceneRef.current.customOrthoTexture
            : null,
          orthoPlanBoundsRef.current,
          customOrthoCanvasRef.current
        );
      }

      if (mode === 'ortofoto' || mode === 'dxf') terrainMesh.material = orthoMat;
      else if (mode === 'hipsometria') terrainMesh.material = hypsoMat;
      else if (mode === 'curvas') terrainMesh.material = contourBaseMat;
      else if (mode === 'tin') terrainMesh.material = tinBaseMat;
    };

    // Initial geometric pass
    updateExaggeration(exaggerationRef.current);
    updateRenderVisibility(renderModeRef.current);
    updateProfileGeometry(
      { x: terrain.defaultProfileA.x0, z: terrain.defaultProfileA.z0 },
      { x: terrain.defaultProfileA.x1, z: terrain.defaultProfileA.z1 },
      exaggerationRef.current
    );

    const cameraGoal: CameraGoal = {
      active: false,
      pos: new THREE.Vector3().copy(camera.position),
      target: new THREE.Vector3().copy(controls.target),
    };

    // Coalesced render loop with WebGL fence sync for software GL & smooth camera damping
    let rafId = 0;
    let renderPending = false;
    let lastTime = performance.now();

    const afterDraw = (done: () => void) => {
      const gl = renderer.getContext();
      if (isSoftwareGl && typeof WebGL2RenderingContext !== 'undefined' && gl instanceof WebGL2RenderingContext) {
        const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
        if (!sync) {
          requestAnimationFrame(done);
          return;
        }
        gl.flush();
        const poll = () => {
          const s = gl.clientWaitSync(sync, 0, 0);
          if (s === gl.TIMEOUT_EXPIRED) {
            setTimeout(poll, 4);
          } else {
            gl.deleteSync(sync);
            done();
          }
        };
        poll();
      } else {
        requestAnimationFrame(done);
      }
    };

    const renderNow = () => {
      renderPending = false;
      const now = performance.now();
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;

      let needsMoreFrames = false;
      if (cameraGoal.active) {
        const lambda = 7.5;
        camera.position.x = THREE.MathUtils.damp(camera.position.x, cameraGoal.pos.x, lambda, dt);
        camera.position.y = THREE.MathUtils.damp(camera.position.y, cameraGoal.pos.y, lambda, dt);
        camera.position.z = THREE.MathUtils.damp(camera.position.z, cameraGoal.pos.z, lambda, dt);
        controls.target.x = THREE.MathUtils.damp(controls.target.x, cameraGoal.target.x, lambda, dt);
        controls.target.y = THREE.MathUtils.damp(controls.target.y, cameraGoal.target.y, lambda, dt);
        controls.target.z = THREE.MathUtils.damp(controls.target.z, cameraGoal.target.z, lambda, dt);

        if (
          camera.position.distanceTo(cameraGoal.pos) < 0.6 &&
          controls.target.distanceTo(cameraGoal.target) < 0.4
        ) {
          camera.position.copy(cameraGoal.pos);
          controls.target.copy(cameraGoal.target);
          cameraGoal.active = false;
        } else {
          needsMoreFrames = true;
        }
      }

      controls.update();
      renderer.render(scene, camera);

      if (needsMoreFrames) {
        afterDraw(() => requestRender());
      }
    };

    const requestRender = () => {
      if (renderPending) return;
      renderPending = true;
      rafId = requestAnimationFrame(renderNow);
    };

    controls.addEventListener('change', requestRender);
    controls.addEventListener('start', () => {
      cameraGoal.active = false;
    });

    // Pointer click raycasting (Drawing tools, Stockpile pins & Custom profile clicks)
    const raycaster = new THREE.Raycaster();
    const pointer = new THREE.Vector2();
    let downX = 0;
    let downY = 0;
    let lastHoverRayMs = 0;

    const rebuildDrawOverlay = () => {
      while (drawOverlayGroup.children.length > 0) {
        const child = drawOverlayGroup.children[0];
        drawOverlayGroup.remove(child);
        disposeObject3DTree(child);
      }

      const extMeshes: THREE.Mesh[] = [];
      const extPoints: THREE.Points[] = [];
      if (hasExternalRef.current) {
        externalHost.traverse((obj) => {
          if (!obj.visible) return;
          if (obj instanceof THREE.Mesh) extMeshes.push(obj);
          else if (obj instanceof THREE.Points) extPoints.push(obj);
        });
      }

      const built = buildDrawnShapesGroup(
        drawnShapesRef.current,
        drawnPinsRef.current,
        activeDrawPointsRef.current,
        drawToolRef.current,
        drawColorRef.current,
        drawOpacityRef.current,
        previewDrawPointRef.current,
        {
          exaggeration: exaggerationRef.current,
          hasExternal: hasExternalRef.current,
          sampleDemBaseY: (x, z) =>
            demElevToBaseY(
              terrain.sampleElevationAt(x, z),
              demElevationBoundsRef.current.minM,
              demElevationBoundsRef.current.maxM
            ),
          externalMeshes: extMeshes,
          externalPoints: extPoints,
          defaultDensityTonM3: densityTonM3Ref.current,
          selectedShapeId: selectedShapeIdRef.current,
          baseYToViewerZ: (baseY) =>
            baseYToViewerZ(
              baseY,
              hasExternalRef.current,
              externalHeightSpanRef.current,
              zMinMRef.current,
              zMaxMRef.current
            ),
        }
      );
      drawOverlayGroup.add(built);
    };

    const rebuildDxfOverlay = () => {
      while (dxfOverlayGroup.children.length > 0) {
        const child = dxfOverlayGroup.children[0];
        dxfOverlayGroup.remove(child);
        disposeObject3DTree(child);
      }
      dxfFocusTargetsRef.current.clear();

      const ov = dxfOverlayRef.current;
      if (!ov) return;

      const built = buildDxfOverlay3DGroup(ov, dxfStockpilesRef.current, {
        exaggeration: exaggerationRef.current,
        opacity: dxfOpacityRef.current,
        selectedPolygonId: selectedDxfPolyIdRef.current,
        terrainOriginUtm: { e0: terrain.utmOriginE, n0: terrain.utmOriginN },
        demElevMinM: demElevationBoundsRef.current.minM,
        demElevMaxM: demElevationBoundsRef.current.maxM,
        cadTransform:
          sceneRef.current?.externalAsset?.cadTransform ??
          contourCadTransformRef.current ??
          orthoCadTransformRef.current ??
          null,
        hasExternal3D: hasExternalRef.current,
        externalHeightSpan: externalHeightSpanRef.current,
      });

      dxfOverlayGroup.add(built.group);
      dxfFocusTargetsRef.current = built.focusTargets;
      dxfOverlayGroup.visible =
        renderModeRef.current === 'dxf' || showDxfOverlayRef.current;
    };

    const rebuildCustomOrthoPlane = () => {
      const canvas = customOrthoCanvasRef.current;
      orthoCadTransformRef.current = null;
      if (!canvas) {
        customOrthoMesh.visible = false;
        return;
      }

      const natW = Math.max(1, orthoNaturalSizeRef.current?.width ?? canvas.width);
      const natH = Math.max(1, orthoNaturalSizeRef.current?.height ?? canvas.height);
      const extAsset = hasExternalRef.current ? sceneRef.current?.externalAsset ?? null : null;
      const refCad = extAsset?.cadTransform ?? contourCadTransformRef.current ?? null;
      const bounds = orthoPlanBoundsRef.current;

      const setQuadFromCorners = (
        nw: { worldX: number; worldZ: number },
        ne: { worldX: number; worldZ: number },
        sw: { worldX: number; worldZ: number },
        se: { worldX: number; worldZ: number },
        yPos: number
      ) => {
        const nextGeom = new THREE.BufferGeometry();
        // PlaneGeometry rotated -PI/2 vertex order: NW (uv 0,1), NE (uv 1,1), SW (uv 0,0), SE (uv 1,0)
        const positions = new Float32Array([
          nw.worldX, yPos, nw.worldZ,
          ne.worldX, yPos, ne.worldZ,
          sw.worldX, yPos, sw.worldZ,
          se.worldX, yPos, se.worldZ,
        ]);
        const normals = new Float32Array([
          0, 1, 0,
          0, 1, 0,
          0, 1, 0,
          0, 1, 0,
        ]);
        const uvs = new Float32Array([
          0, 1,
          1, 1,
          0, 0,
          1, 0,
        ]);
        nextGeom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
        nextGeom.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
        nextGeom.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
        nextGeom.setIndex([0, 2, 1, 2, 3, 1]);
        nextGeom.computeBoundingBox();
        nextGeom.computeBoundingSphere();
        customOrthoMesh.geometry.dispose();
        customOrthoMesh.geometry = nextGeom;
      };

      const yPlane = extAsset ? -0.18 : 0;

      if (refCad) {
        if (bounds && planBoundsOverlapCad(refCad, bounds)) {
          const aff = bounds.geoAffine;
          if (aff && aff.widthPx > 0 && aff.heightPx > 0) {
            const cornerToScene = (px: number, py: number) => {
              const e = aff.a * px + aff.b * py + aff.d;
              const n = aff.e * px + aff.f * py + aff.h;
              return cadToSceneXZ(e, n, refCad);
            };
            setQuadFromCorners(
              cornerToScene(0, 0),
              cornerToScene(aff.widthPx, 0),
              cornerToScene(0, aff.heightPx),
              cornerToScene(aff.widthPx, aff.heightPx),
              yPlane
            );
          } else {
            setQuadFromCorners(
              cadToSceneXZ(bounds.minE, bounds.maxN, refCad),
              cadToSceneXZ(bounds.maxE, bounds.maxN, refCad),
              cadToSceneXZ(bounds.minE, bounds.minN, refCad),
              cadToSceneXZ(bounds.maxE, bounds.minN, refCad),
              yPlane
            );
          }
        } else {
          // Non-georeferenced image: fit centered onto the reference CAD footprint preserving image aspect
          const refMinE = refCad.cadMin.x;
          const refMaxE = refCad.cadMax.x;
          const refMinN = refCad.zUp ? refCad.cadMin.y : refCad.cadMin.z;
          const refMaxN = refCad.zUp ? refCad.cadMax.y : refCad.cadMax.z;
          const nw = cadToSceneXZ(refMinE, refMaxN, refCad);
          const se = cadToSceneXZ(refMaxE, refMinN, refCad);
          const boxW = Math.max(1, Math.abs(se.worldX - nw.worldX));
          const boxH = Math.max(1, Math.abs(se.worldZ - nw.worldZ));
          const cx = (nw.worldX + se.worldX) * 0.5;
          const cz = (nw.worldZ + se.worldZ) * 0.5;
          const imgAspect = natW / natH;
          const boxAspect = boxW / boxH;
          const fitW = imgAspect >= boxAspect ? boxW : boxH * imgAspect;
          const fitH = imgAspect >= boxAspect ? boxW / imgAspect : boxH;
          setQuadFromCorners(
            { worldX: cx - fitW * 0.5, worldZ: cz - fitH * 0.5 },
            { worldX: cx + fitW * 0.5, worldZ: cz - fitH * 0.5 },
            { worldX: cx - fitW * 0.5, worldZ: cz + fitH * 0.5 },
            { worldX: cx + fitW * 0.5, worldZ: cz + fitH * 0.5 },
            yPlane
          );
        }
        return;
      }

      // Standalone orthophoto (no external 3D asset & no contour DXF)
      const targetSpan = TERRAIN_SPAN_M * 0.92;
      if (bounds && bounds.maxE > bounds.minE && bounds.maxN > bounds.minN) {
        const spanE = Math.max(1e-3, bounds.maxE - bounds.minE);
        const spanN = Math.max(1e-3, bounds.maxN - bounds.minN);
        const scale = targetSpan / Math.max(spanE, spanN);
        const orthoCad: CadTransform = {
          sourceOrigin: { x: bounds.minE, y: bounds.minN, z: 0 },
          center: { x: spanE * 0.5, y: 0, z: -spanN * 0.5 },
          boxMinY: 0,
          scaleFactor: scale,
          zUp: true,
          cadMin: { x: bounds.minE, y: bounds.minN, z: 0 },
          cadMax: { x: bounds.maxE, y: bounds.maxN, z: 0 },
        };
        orthoCadTransformRef.current = orthoCad;
        const aff = bounds.geoAffine;
        if (aff && aff.widthPx > 0 && aff.heightPx > 0) {
          const cornerToScene = (px: number, py: number) => {
            const e = aff.a * px + aff.b * py + aff.d;
            const n = aff.e * px + aff.f * py + aff.h;
            return cadToSceneXZ(e, n, orthoCad);
          };
          setQuadFromCorners(
            cornerToScene(0, 0),
            cornerToScene(aff.widthPx, 0),
            cornerToScene(0, aff.heightPx),
            cornerToScene(aff.widthPx, aff.heightPx),
            0
          );
        } else {
          setQuadFromCorners(
            cadToSceneXZ(bounds.minE, bounds.maxN, orthoCad),
            cadToSceneXZ(bounds.maxE, bounds.maxN, orthoCad),
            cadToSceneXZ(bounds.minE, bounds.minN, orthoCad),
            cadToSceneXZ(bounds.maxE, bounds.minN, orthoCad),
            0
          );
        }
      } else {
        const imgAspect = natW / natH;
        const w = imgAspect >= 1 ? targetSpan : targetSpan * imgAspect;
        const h = imgAspect >= 1 ? targetSpan / imgAspect : targetSpan;
        orthoCadTransformRef.current = {
          sourceOrigin: { x: 0, y: 0, z: 0 },
          center: { x: w * 0.5, y: 0, z: -h * 0.5 },
          boxMinY: 0,
          scaleFactor: 1,
          zUp: true,
          cadMin: { x: 0, y: 0, z: 0 },
          cadMax: { x: w, y: h, z: 0 },
        };
        setQuadFromCorners(
          { worldX: -w * 0.5, worldZ: -h * 0.5 },
          { worldX: w * 0.5, worldZ: -h * 0.5 },
          { worldX: -w * 0.5, worldZ: h * 0.5 },
          { worldX: w * 0.5, worldZ: h * 0.5 },
          0
        );
      }
    };

    const rebuildDxfContourOverlay = () => {
      while (dxfContourGroup.children.length > 0) {
        const child = dxfContourGroup.children[0];
        dxfContourGroup.remove(child);
        disposeObject3DTree(child);
      }
      contourCadTransformRef.current = null;

      const parsed = contourDxfRef.current;
      if (!parsed) return;

      const extAsset = hasExternalRef.current ? sceneRef.current?.externalAsset ?? null : null;
      let extBox: THREE.Box3 | null = null;
      if (extAsset) {
        const prevScaleY = extAsset.group.scale.y;
        extAsset.group.scale.y = 1;
        extAsset.group.updateMatrixWorld(true);
        extBox = new THREE.Box3().setFromObject(extAsset.group);
        extAsset.group.scale.y = prevScaleY;
        extAsset.group.updateMatrixWorld(true);
      }

      const built = buildDxfContours3DGroup(parsed, {
        externalCadTransform: extAsset?.cadTransform ?? null,
        externalAssetBox: extBox,
      });

      dxfContourGroup.add(built.group);
      dxfContourGroup.scale.y = exaggerationRef.current;
      dxfContourGroup.updateMatrixWorld(true);
      contourCadTransformRef.current = built.cadTransform;
      dxfContourGroup.visible =
        showDxfContoursRef.current || renderModeRef.current === 'curvas';
    };

    const onPointerDown = (e: PointerEvent) => {
      downX = e.clientX;
      downY = e.clientY;
    };

    const onPointerMove = (e: PointerEvent) => {
      const now = performance.now();
      const tool = drawToolRef.current;

      // Throttle hover raycasting cleanly; skip heavy point-cloud scans while purely orbiting
      const extIsPointCloud =
        hasExternalRef.current &&
        (() => {
          let hasPc = false;
          let hasMesh = false;
          externalHost.traverse((o) => {
            if (!o.visible) return;
            if (o instanceof THREE.Mesh) hasMesh = true;
            else if (o instanceof THREE.Points) hasPc = true;
          });
          return hasPc && !hasMesh;
        })();

      if (tool === 'orbit') {
        if (previewDrawPointRef.current !== null) {
          previewDrawPointRef.current = null;
          rebuildDrawOverlay();
          requestRender();
        }
        if (extIsPointCloud || now - lastHoverRayMs < 80) return;
        lastHoverRayMs = now;
        const rect = renderer.domElement.getBoundingClientRect();
        pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
        pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;
        const hoverHit = pickSurfacePoint3D(raycaster, pointer, camera, {
          hasExternal: hasExternalRef.current,
          terrainMesh,
          externalHost,
          customOrthoMesh,
        });
        if (hoverHit) {
          const baseY = hoverHit.y / Math.max(0.01, exaggerationRef.current);
          const cadT = hasExternalRef.current
            ? sceneRef.current?.externalAsset?.cadTransform
            : contourCadTransformRef.current ?? orthoCadTransformRef.current;
          if (cadT) {
            const cad = scenePointToCadCoords(hoverHit.x, baseY, hoverHit.z, cadT);
            setCursorCoords({
              x: cad.easting,
              z: cad.northing,
              elevM: cad.elevation,
            });
          } else {
            const utm = terrain.worldToUtm(
              hoverHit.x * metersPerUnitRef.current,
              hoverHit.z * metersPerUnitRef.current
            );
            setCursorCoords({
              x: utm.easting,
              z: utm.northing,
              elevM: baseYToViewerZ(
                baseY,
                hasExternalRef.current,
                externalHeightSpanRef.current,
                zMinMRef.current,
                zMaxMRef.current
              ),
            });
          }
        } else {
          setCursorCoords(null);
        }
        return;
      }

      if (now - lastHoverRayMs < 45) return;
      lastHoverRayMs = now;

      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      const hit = pickSurfacePoint3D(raycaster, pointer, camera, {
        hasExternal: hasExternalRef.current,
        terrainMesh,
        externalHost,
        customOrthoMesh,
        maxPointSamples: 8000,
      });

      if (hit) {
        const baseY = hit.y / Math.max(0.01, exaggerationRef.current);
        previewDrawPointRef.current = { x: hit.x, baseY, z: hit.z };
        const cadT = hasExternalRef.current
          ? sceneRef.current?.externalAsset?.cadTransform
          : contourCadTransformRef.current ?? orthoCadTransformRef.current;
        if (cadT) {
          const cad = scenePointToCadCoords(hit.x, baseY, hit.z, cadT);
          setCursorCoords({
            x: cad.easting,
            z: cad.northing,
            elevM: cad.elevation,
          });
        } else {
          const utm = terrain.worldToUtm(
            hit.x * metersPerUnitRef.current,
            hit.z * metersPerUnitRef.current
          );
          setCursorCoords({
            x: utm.easting,
            z: utm.northing,
            elevM: baseYToViewerZ(
              baseY,
              hasExternalRef.current,
              externalHeightSpanRef.current,
              zMinMRef.current,
              zMaxMRef.current
            ),
          });
        }
      } else {
        previewDrawPointRef.current = null;
        setCursorCoords(null);
      }
      rebuildDrawOverlay();
      requestRender();
    };

    const onPointerUp = (e: PointerEvent) => {
      if (e.button !== 0) return;
      if (Math.hypot(e.clientX - downX, e.clientY - downY) > 6) return;
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((e.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((e.clientY - rect.top) / rect.height) * 2 + 1;

      // 0. If 3D drawing/pin tool is active, capture surface point
      if (drawToolRef.current !== 'orbit') {
        const hit = pickSurfacePoint3D(raycaster, pointer, camera, {
          hasExternal: hasExternalRef.current,
          terrainMesh,
          externalHost,
          customOrthoMesh,
          maxPointSamples: 60_000,
        });
        if (!hit) return;

        const clickedPt: DrawnPoint3D = {
          x: hit.x,
          baseY: hit.y / Math.max(0.01, exaggerationRef.current),
          z: hit.z,
        };

        if (drawToolRef.current === 'pin') {
          commitPin(clickedPt);
          return;
        }

        if (drawToolRef.current === 'annotation') {
          commitAnnotation(clickedPt);
          return;
        }

        if (drawToolRef.current === 'line') {
          const curr = activeDrawPointsRef.current;
          if (curr.length === 0) {
            setActiveDrawPoints([clickedPt]);
          } else {
            const p0 = curr[curr.length - 1];
            const dist3D = Math.hypot(
              clickedPt.x - p0.x,
              clickedPt.baseY - p0.baseY,
              clickedPt.z - p0.z
            );
            if (dist3D > 0.25) {
              commitDrawnShape('line', [p0, clickedPt]);
            }
          }
        } else if (drawToolRef.current === 'polygon' || drawToolRef.current === 'zone') {
          const polyKind = drawToolRef.current === 'zone' ? 'zone' : 'stockpile';
          const curr = activeDrawPointsRef.current;
          if (curr.length >= 3) {
            // Snap-to-close if clicking near the first vertex
            const firstWorld = new THREE.Vector3(
              curr[0].x,
              curr[0].baseY * exaggerationRef.current,
              curr[0].z
            );
            if (firstWorld.distanceTo(hit) < 5.5) {
              commitDrawnShape('polygon', curr, polyKind);
              return;
            }
          }
          // Avoid duplicate zero-distance click (e.g., from double click)
          if (curr.length > 0) {
            const prev = curr[curr.length - 1];
            const dPrev = Math.hypot(
              clickedPt.x - prev.x,
              clickedPt.baseY - prev.baseY,
              clickedPt.z - prev.z
            );
            if (dPrev < 0.25) return;
          }
          setActiveDrawPoints([...curr, clickedPt]);
        }
        return;
      }

      raycaster.setFromCamera(pointer, camera);

      // 1. If in custom profile mode ('Libre'), pick 2 surface points across active 3D model/DEM/ortho/contours
      if (profileModeRef.current === 'custom' && showProfileIn3DRef.current) {
        let hitPt = pickSurfacePoint3D(raycaster, pointer, camera, {
          hasExternal: hasExternalRef.current,
          terrainMesh,
          externalHost,
          customOrthoMesh,
          maxPointSamples: 60_000,
        });
        if (!hitPt && dxfContourGroup.visible && dxfContourGroup.children.length > 0) {
          const cBox = new THREE.Box3().setFromObject(dxfContourGroup);
          if (!cBox.isEmpty()) {
            const midY = (cBox.min.y + cBox.max.y) * 0.5;
            const hitPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), -midY);
            const planePt = new THREE.Vector3();
            if (raycaster.ray.intersectPlane(hitPlane, planePt)) {
              if (
                planePt.x >= cBox.min.x - 10 &&
                planePt.x <= cBox.max.x + 10 &&
                planePt.z >= cBox.min.z - 10 &&
                planePt.z <= cBox.max.z + 10
              ) {
                hitPt = planePt;
              }
            }
          }
        }
        if (hitPt) {
          const picked = hitPt;
          setCustomPts((prev) => {
            if (prev.length >= 2) return [{ x: picked.x, z: picked.z }];
            return [...prev, { x: picked.x, z: picked.z }];
          });
          return;
        }
      }

      // 2. Check 3D DXF Stockpile polygons when DXF overlay is visible
      const dxfHits = dxfOverlayGroup.visible
        ? raycaster.intersectObjects(dxfOverlayGroup.children, true)
        : [];
      if (dxfHits.length > 0) {
        const polyId = dxfHits[0].object.userData.dxfPolygonId as string | undefined;
        if (polyId) {
          setSelectedDxfPolyId(polyId);
          const focus = dxfFocusTargetsRef.current.get(polyId);
          if (focus) {
            cameraGoal.target.copy(focus.center);
            cameraGoal.pos.set(
              focus.center.x + focus.span * 1.15,
              focus.center.y + focus.span * 0.9 + 16,
              focus.center.z + focus.span * 1.2
            );
            cameraGoal.active = true;
            requestRender();
          }
          return;
        }
      }
    };

    const onDoubleClick = () => {
      if (
        (drawToolRef.current === 'polygon' || drawToolRef.current === 'zone') &&
        activeDrawPointsRef.current.length >= 3
      ) {
        commitDrawnShape(
          'polygon',
          activeDrawPointsRef.current,
          drawToolRef.current === 'zone' ? 'zone' : 'stockpile'
        );
      }
    };

    const onPointerLeave = () => {
      setCursorCoords(null);
      if (previewDrawPointRef.current !== null) {
        previewDrawPointRef.current = null;
        rebuildDrawOverlay();
        requestRender();
      }
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('dblclick', onDoubleClick);

    // ResizeObserver
    const resizeObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const cw = Math.max(320, Math.floor(entry.contentRect.width));
        const ch = Math.max(320, Math.floor(entry.contentRect.height));
        camera.aspect = cw / ch;
        camera.updateProjectionMatrix();
        renderer.setSize(cw, ch);
        requestRender();
      }
    });
    resizeObs.observe(container);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    sceneRef.current = {
      renderer,
      scene,
      camera,
      controls,
      sunLight,
      terrainMesh,
      terrainGeom,
      tinWireMesh,
      tinGeom,
      skirtMesh,
      skirtGeom,
      pointCloud,
      pointGeom,
      pointMat,
      contourGroup,
      minorContourLines,
      masterContourLines,
      orthoMat,
      hypsoMat,
      contourBaseMat,
      tinBaseMat,
      profileGroup,
      profileLine,
      drawOverlayGroup,
      dxfOverlayGroup,
      dxfContourGroup,
      refPlaneGroup,
      externalHost,
      externalAsset: null,
      baseGrid,
      defaultOrthoTexture: orthoTexture,
      customOrthoTexture: null,
      customOrthoMesh,
      customOrthoMat,
      maxAniso,
      cameraGoal,
      requestRender,
      updateExaggeration,
      updateRenderVisibility,
      updateProfileGeometry,
      updateProfileHoverMarker,
      refreshSurfaceSampler,
      rebuildDrawOverlay,
      rebuildDxfOverlay,
      rebuildDxfContourOverlay,
      rebuildCustomOrthoPlane,
      isSoftwareGl,
    };

    rebuildDrawOverlay();
    rebuildDxfContourOverlay();
    rebuildCustomOrthoPlane();
    rebuildDxfOverlay();
    updateRenderVisibility(renderModeRef.current);
    refreshSurfaceSampler();
    requestRender();

    return () => {
      cancelAnimationFrame(rafId);
      resizeObs.disconnect();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('dblclick', onDoubleClick);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);
      disposeObject3DTree(drawOverlayGroup);
      disposeObject3DTree(dxfOverlayGroup);
      disposeObject3DTree(dxfContourGroup);
      disposeObject3DTree(refPlaneGroup);
      disposeObject3DTree(profileMarkersGroup);
      disposeObject3DTree(profileHoverGroup);
      if (sceneRef.current?.externalAsset) {
        sceneRef.current.externalAsset.dispose();
        sceneRef.current.externalAsset = null;
      }
      if (sceneRef.current?.customOrthoTexture) {
        sceneRef.current.customOrthoTexture.dispose();
        sceneRef.current.customOrthoTexture = null;
      }
      customOrthoMesh.geometry.dispose();
      customOrthoMat.dispose();
      controls.dispose();
      envTarget.dispose();
      pmrem.dispose();
      orthoTexture.dispose();
      hypsoTexture.dispose();
      terrainGeom.dispose();
      tinGeom.dispose();
      skirtGeom.dispose();
      pointGeom.dispose();
      minorGeom.dispose();
      masterGeom.dispose();
      profileLineGeom.dispose();
      (profileLine.material as THREE.Material).dispose();
      orthoMat.dispose();
      hypsoMat.dispose();
      contourBaseMat.dispose();
      tinBaseMat.dispose();
      tinWireMat.dispose();
      skirtMat.dispose();
      pointSpriteTex.dispose();
      pointMat.dispose();
      renderer.dispose();
      sceneRef.current = null;
    };
  }, [terrain]);

  // Load / swap external 3D asset (.obj, .glb, .ply, .stl, .las, .xyz, .pcd, .csv)
  // Sync automatic Z min/max when viewing the parametric DEM model
  useEffect(() => {
    if (external3DSource) return;
    zMinMRef.current = demElevationBounds.minM;
    zMaxMRef.current = demElevationBounds.maxM;
    setZMinM(demElevationBounds.minM);
    setZMaxM(demElevationBounds.maxM);
    setRefPlaneElevM(
      Math.round(((demElevationBounds.minM + demElevationBounds.maxM) * 0.5) * 10) / 10
    );
  }, [demElevationBounds, external3DSource]);

  const syncAutoZFromExternalAsset = (asset: Loaded3DAssetResult) => {
    const rawHoriz = Math.max(
      asset.rawBoundsMax.x - asset.rawBoundsMin.x,
      asset.rawBoundsMax.z - asset.rawBoundsMin.z
    );
    metersPerUnitRef.current =
      rawHoriz >= 5 ? rawHoriz / (TERRAIN_SPAN_M * 0.92) : 1;

    const extSpan = Math.max(1e-4, asset.normalizedHeightSpan);
    externalHeightSpanRef.current = extSpan;
    setExternalHeightSpan(extSpan);

    const rawMinY = asset.rawBoundsMin.y;
    const rawMaxY = asset.rawBoundsMax.y;
    const hasValidBounds = Number.isFinite(rawMinY) && Number.isFinite(rawMaxY);
    const nextMin = hasValidBounds ? Math.round(rawMinY * 100) / 100 : 0;
    const rawRoundedMax = hasValidBounds
      ? Math.round(rawMaxY * 100) / 100
      : Math.round(extSpan * metersPerUnitRef.current * 100) / 100;
    const nextMax =
      rawRoundedMax > nextMin ? rawRoundedMax : Math.round((nextMin + 0.1) * 100) / 100;

    zMinMRef.current = nextMin;
    zMaxMRef.current = nextMax;
    setZMinM(nextMin);
    setZMaxM(nextMax);
    setRefPlaneElevM(Math.round(((nextMin + nextMax) * 0.5) * 10) / 10);
  };

  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    let cancelled = false;
    let raf1 = 0;
    let raf2 = 0;
    let settleTimer: number | null = null;
    const isNewSource = lastExternalSourceRef.current !== external3DSource;
    lastExternalSourceRef.current = external3DSource;

    const clearExistingExternal = () => {
      if (ctx.externalAsset) {
        ctx.externalHost.remove(ctx.externalAsset.group);
        ctx.externalAsset.dispose();
        ctx.externalAsset = null;
      }
    };

    if (!external3DSource) {
      clearExistingExternal();
      ctx.rebuildDxfContourOverlay();
      ctx.rebuildCustomOrthoPlane();
      if (contourDxfRef.current && contourCadTransformRef.current) {
        ctx.baseGrid.position.y = -0.5;
        onModelBoundsChangeRef.current?.({ ...contourCadTransformRef.current });
        metersPerUnitRef.current = 1 / Math.max(1e-9, contourCadTransformRef.current.scaleFactor);
        const cMinZ = Math.round(contourDxfRef.current.bounds.minZ * 100) / 100;
        const rawMaxZ = Math.round(contourDxfRef.current.bounds.maxZ * 100) / 100;
        const cMaxZ = rawMaxZ > cMinZ ? rawMaxZ : cMinZ + 1;
        zMinMRef.current = cMinZ;
        zMaxMRef.current = cMaxZ;
        setZMinM(cMinZ);
        setZMaxM(cMaxZ);
        setRefPlaneElevM(Math.round(((cMinZ + cMaxZ) * 0.5) * 10) / 10);
      } else if (customOrthoCanvasRef.current && orthoCadTransformRef.current) {
        ctx.baseGrid.position.y = -0.5;
        onModelBoundsChangeRef.current?.({ ...orthoCadTransformRef.current });
        metersPerUnitRef.current = 1 / Math.max(1e-9, orthoCadTransformRef.current.scaleFactor);
        zMinMRef.current = 0;
        zMaxMRef.current = 1;
        setZMinM(0);
        setZMaxM(1);
        setRefPlaneElevM(0);
      } else {
        ctx.baseGrid.position.y = -14.2;
        onModelBoundsChangeRef.current?.(null);
        metersPerUnitRef.current = 1;
        zMinMRef.current = demElevationBoundsRef.current.minM;
        zMaxMRef.current = demElevationBoundsRef.current.maxM;
        setZMinM(demElevationBoundsRef.current.minM);
        setZMaxM(demElevationBoundsRef.current.maxM);
        setRefPlaneElevM(
          Math.round(
            ((demElevationBoundsRef.current.minM + demElevationBoundsRef.current.maxM) * 0.5) * 10
          ) / 10
        );
      }
      setExternalLoading(false);
      setExternalProgress(null);
      setExternalError(null);
      setExternalInfo(null);
      ctx.updateRenderVisibility(renderModeRef.current);
      ctx.refreshSurfaceSampler();
      ctx.rebuildDrawOverlay();
      ctx.rebuildDxfOverlay();
      if (contourDxfRef.current || customOrthoCanvasRef.current) {
        computeModelFramingGoal('oblique', exaggerationRef.current, true);
      }
      ctx.requestRender();
      return;
    }

    setExternalLoading(true);
    setExternalProgress({
      percent: 2,
      loadedBytes: 0,
      totalBytes: null,
      stage: 'downloading',
      stageLabel: 'Conectando con el servidor...',
    });
    setExternalError(null);
    clearExistingExternal();

    const defaultZ = !/\.(glb|gltf)$/i.test(external3DSource.fileName);
    const targetZUp = isNewSource ? defaultZ : externalZUpRef.current;
    if (isNewSource) {
      setExternalZUp(defaultZ);
    }

    let latestBytes = 0;
    let latestTotalBytes: number | null = null;

    load3DAssetFromUrl(external3DSource.url, external3DSource.fileName, ctx.isSoftwareGl, {
      maxPoints: pointMaxCount,
      pointSize: pointSizeRef.current,
      maxAnisotropy: ctx.maxAniso,
      companionAssets: external3DSource.companionAssets,
      onProgress: (info) => {
        if (cancelled) return;
        latestBytes = info.loadedBytes;
        latestTotalBytes = info.totalBytes;
        setExternalProgress(info);
      },
    })
      .then((asset) => {
        if (cancelled || !sceneRef.current) {
          asset.dispose();
          return;
        }
        if (!isNewSource) {
          asset.setZUpOrientation(targetZUp);
        }
        asset.setPointSize(pointSizeRef.current);
        ctx.externalAsset = asset;
        asset.group.scale.y = exaggerationRef.current;
        ctx.externalHost.add(asset.group);
        ctx.baseGrid.position.y = -0.5;

        syncAutoZFromExternalAsset(asset);
        onModelBoundsChangeRef.current?.({ ...asset.cadTransform });

        setExternalInfo({
          count: asset.pointOrVertexCount,
          totalCount: asset.totalSourcePoints,
          kind: asset.kind,
        });
        ctx.rebuildDxfContourOverlay();
        ctx.rebuildCustomOrthoPlane();
        ctx.updateRenderVisibility(renderModeRef.current);
        ctx.refreshSurfaceSampler();
        ctx.rebuildDrawOverlay();
        ctx.rebuildDxfOverlay();

        // Center viewer on true model center & fit to viewport when loading a new 3D asset
        if (isNewSource) {
          setActivePreset('oblique');
          computeModelFramingGoal('oblique', exaggerationRef.current, true);
        }

        setExternalProgress({
          percent: 98,
          loadedBytes: latestBytes,
          totalBytes: latestTotalBytes,
          stage: 'finalizing',
          stageLabel: 'Renderizando primer fotograma WebGL...',
        });
        if (!ctx.isSoftwareGl) {
          ctx.renderer.compile(ctx.scene, ctx.camera);
        }
        ctx.requestRender();

        raf1 = requestAnimationFrame(() => {
          if (cancelled) return;
          ctx.requestRender();
          raf2 = requestAnimationFrame(() => {
            if (cancelled) return;
            setExternalProgress({
              percent: 100,
              loadedBytes: latestBytes,
              totalBytes: latestTotalBytes,
              stage: 'finalizing',
              stageLabel: 'Modelo 3D cargado',
            });
            settleTimer = window.setTimeout(() => {
              if (!cancelled) {
                setExternalLoading(false);
                setExternalProgress(null);
              }
            }, 140);
          });
        });
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setExternalLoading(false);
        setExternalProgress(null);
        setExternalInfo(null);
        setExternalError(err instanceof Error ? err.message : 'No se pudo cargar el archivo 3D.');
        ctx.updateRenderVisibility(renderModeRef.current);
        ctx.requestRender();
      });

    return () => {
      cancelled = true;
      if (raf1) cancelAnimationFrame(raf1);
      if (raf2) cancelAnimationFrame(raf2);
      if (settleTimer !== null) window.clearTimeout(settleTimer);
    };
  }, [external3DSource, pointMaxCount]);

  // React instantly to point thickness changes without reloading geometry
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.pointMat.size = pointSize;
    if (ctx.externalAsset) {
      ctx.externalAsset.setPointSize(pointSize);
    }
    ctx.requestRender();
  }, [pointSize]);

  // Swap custom uploaded orthophoto CanvasTexture on DEM, 3D base plane & external models
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;

    if (ctx.customOrthoTexture) {
      ctx.customOrthoTexture.dispose();
      ctx.customOrthoTexture = null;
    }

    if (customOrthoCanvas) {
      const nextTex = new THREE.CanvasTexture(customOrthoCanvas);
      nextTex.colorSpace = THREE.SRGBColorSpace;
      nextTex.anisotropy = ctx.maxAniso;
      nextTex.wrapS = THREE.ClampToEdgeWrapping;
      nextTex.wrapT = THREE.ClampToEdgeWrapping;
      nextTex.minFilter = THREE.LinearMipmapLinearFilter;
      nextTex.magFilter = THREE.LinearFilter;
      nextTex.needsUpdate = true;
      ctx.customOrthoTexture = nextTex;
      ctx.orthoMat.map = nextTex;
      ctx.contourBaseMat.map = nextTex;
      ctx.customOrthoMat.map = nextTex;
    } else {
      ctx.orthoMat.map = ctx.defaultOrthoTexture;
      ctx.contourBaseMat.map = ctx.defaultOrthoTexture;
      ctx.customOrthoMat.map = null;
    }
    ctx.orthoMat.needsUpdate = true;
    ctx.contourBaseMat.needsUpdate = true;
    ctx.customOrthoMat.needsUpdate = true;

    ctx.rebuildCustomOrthoPlane();
    if (!external3DSource && !contourDxfRef.current) {
      if (customOrthoCanvas && orthoCadTransformRef.current) {
        ctx.baseGrid.position.y = -0.5;
        onModelBoundsChangeRef.current?.(
          orthoPlanBoundsRef.current ? { ...orthoCadTransformRef.current } : null
        );
        metersPerUnitRef.current = 1 / Math.max(1e-9, orthoCadTransformRef.current.scaleFactor);
      } else if (!orthoLoading) {
        ctx.baseGrid.position.y = -14.2;
        onModelBoundsChangeRef.current?.(null);
      }
    }

    ctx.updateRenderVisibility(renderModeRef.current);
    ctx.refreshSurfaceSampler();
    ctx.rebuildDxfOverlay();

    if (!external3DSource && !contourDxfRef.current && customOrthoCanvas) {
      setActivePreset('oblique');
      computeModelFramingGoal('oblique', exaggerationRef.current, true);
    }

    ctx.requestRender();
  }, [customOrthoCanvas, orthoPlanBounds, orthoNaturalSize, orthoLoading, external3DSource]);

  // React to renderMode, 3D profile & DXF overlay/contour visibility change
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.updateRenderVisibility(renderMode);
    ctx.requestRender();
  }, [renderMode, showProfileIn3D, showDxfOverlay, dxfOverlay, showDxfContours, contourDxf]);

  // React to exaggeration, profile selection, Z range, and surface updates
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.updateExaggeration(exaggeration);
    if (ctx.externalAsset) {
      ctx.externalAsset.group.scale.y = exaggeration;
    }
    ctx.dxfContourGroup.scale.y = exaggeration;
    ctx.updateProfileGeometry(activeProfileSegment.p0, activeProfileSegment.p1, exaggeration);
    ctx.rebuildDrawOverlay();
    ctx.rebuildDxfOverlay();
    ctx.requestRender();
  }, [
    exaggeration,
    activeProfileSegment,
    zMinM,
    zMaxM,
    showProfileIn3D,
    profileMode,
    customPts,
    surfaceRevision,
  ]);

  // Sync 3D hover indicator on the profile cut with chart hover
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.updateProfileHoverMarker(hoverSampleIdx);
    ctx.requestRender();
  }, [hoverSampleIdx, showProfileIn3D, surfaceRevision, exaggeration, activeProfileSegment]);

  // Rebuild uploaded Contour DXF 3D geometry whenever contourDxf changes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.rebuildDxfContourOverlay();
    ctx.rebuildCustomOrthoPlane();
    if (!external3DSource) {
      if (contourDxf && contourCadTransformRef.current) {
        ctx.baseGrid.position.y = -0.5;
        onModelBoundsChangeRef.current?.({ ...contourCadTransformRef.current });
        metersPerUnitRef.current = 1 / Math.max(1e-9, contourCadTransformRef.current.scaleFactor);
        const cMinZ = Math.round(contourDxf.bounds.minZ * 100) / 100;
        const rawMaxZ = Math.round(contourDxf.bounds.maxZ * 100) / 100;
        const cMaxZ = rawMaxZ > cMinZ ? rawMaxZ : cMinZ + 1;
        zMinMRef.current = cMinZ;
        zMaxMRef.current = cMaxZ;
        setZMinM(cMinZ);
        setZMaxM(cMaxZ);
        setRefPlaneElevM(Math.round(((cMinZ + cMaxZ) * 0.5) * 10) / 10);
        setActivePreset('oblique');
        computeModelFramingGoal('oblique', exaggerationRef.current, true);
      } else if (customOrthoCanvasRef.current && orthoCadTransformRef.current) {
        ctx.baseGrid.position.y = -0.5;
        onModelBoundsChangeRef.current?.(
          orthoPlanBoundsRef.current ? { ...orthoCadTransformRef.current } : null
        );
        metersPerUnitRef.current = 1 / Math.max(1e-9, orthoCadTransformRef.current.scaleFactor);
      } else {
        ctx.baseGrid.position.y = -14.2;
        onModelBoundsChangeRef.current?.(null);
      }
    }
    ctx.updateRenderVisibility(renderModeRef.current);
    ctx.refreshSurfaceSampler();
    ctx.rebuildDxfOverlay();
    ctx.requestRender();
  }, [contourDxf, external3DSource]);

  // Rebuild DXF 3D overlay whenever flight DXF, stockpiles, opacity, or selection changes
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.rebuildDxfOverlay();
    ctx.updateRenderVisibility(renderModeRef.current);
    ctx.requestRender();
  }, [dxfOverlay, dxfStockpiles, dxfOpacity, selectedDxfPolyId]);

  useEffect(() => {
    setSelectedDxfPolyId(null);
  }, [dxfOverlay?.surveyId]);

  // Rebuild 3D drawing overlay whenever shapes, pins, active style, density, or selection change
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.rebuildDrawOverlay();
    ctx.requestRender();
  }, [drawnShapes, drawnPins, activeDrawPoints, drawTool, drawColor, drawOpacity, densityTonM3, selectedShapeId]);

  // Update horizontal reference elevation / flood plane
  useEffect(() => {
    const ctx = sceneRef.current;
    if (!ctx) return;
    ctx.refPlaneGroup.visible = refPlaneEnabled;
    const clampedElev = Math.max(zMinM, Math.min(zMaxM, refPlaneElevM));
    const baseY = viewerZToBaseY(
      clampedElev,
      Boolean(external3DSource),
      externalHeightSpan,
      zMinM,
      zMaxM
    );
    ctx.refPlaneGroup.position.y = baseY * exaggeration;
    ctx.requestRender();
  }, [refPlaneEnabled, refPlaneElevM, exaggeration, zMinM, zMaxM, external3DSource, externalHeightSpan]);

  // Apply Camera Preset smoothly
  const applyCameraPreset = (preset: CameraPresetId) => {
    setActivePreset(preset);
    computeModelFramingGoal(preset, exaggeration);
  };

  // Focus camera on a DXF 3D polygon & open its stockpile inspection card
  const focusDxfPolygon = (polyId: string) => {
    setSelectedDxfPolyId(polyId);
    const ctx = sceneRef.current;
    if (!ctx) return;
    const focus = dxfFocusTargetsRef.current.get(polyId);
    if (focus) {
      ctx.cameraGoal.target.copy(focus.center);
      ctx.cameraGoal.pos.set(
        focus.center.x + focus.span * 1.15,
        focus.center.y + focus.span * 0.9 + 16,
        focus.center.z + focus.span * 1.2
      );
      ctx.cameraGoal.active = true;
      ctx.requestRender();
    }
  };

  // Observe profile chart container so the SVG spans 100% of its section width with crisp 1:1 text
  useEffect(() => {
    if (!showProfilePanel) return;
    const host = profileChartHostRef.current;
    if (!host) return;

    const updateSize = () => {
      const rect = host.getBoundingClientRect();
      const nextW = Math.max(280, Math.round(rect.width));
      const nextH = Math.max(110, Math.round(rect.height));
      setProfileChartSize((prev) =>
        prev.w === nextW && prev.h === nextH ? prev : { w: nextW, h: nextH }
      );
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(host);
    return () => ro.disconnect();
  }, [showProfilePanel, isFullscreen]);

  // Profile SVG chart paths
  const profileChartData = useMemo(() => {
    const w = profileChartSize.w;
    const h = profileChartSize.h;
    const padL = 48;
    const padR = 14;
    const padT = 10;
    const padB = 22;
    const plotW = Math.max(10, w - padL - padR);
    const plotH = Math.max(10, h - padT - padB);
    const maxD = profileSamples[profileSamples.length - 1]?.distanceM || 1;
    const spanZ = Math.max(0.01, zMaxM - zMinM);

    const pts = profileSamples.map((s, idx) => {
      const x = padL + (s.distanceM / maxD) * plotW;
      const yNorm = Math.max(0, Math.min(1, (s.elevationM - zMinM) / spanZ));
      const y = padT + (1 - yNorm) * plotH;
      return { x, y, sample: s, idx };
    });

    const lineD = pts.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    const areaD =
      pts.length > 0
        ? `${lineD} L${pts[pts.length - 1].x.toFixed(1)},${(padT + plotH).toFixed(1)} L${pts[0].x.toFixed(1)},${(padT + plotH).toFixed(1)} Z`
        : '';

    const gridLevels = [0.1, 0.4, 0.7, 1.0].map((f) => {
      const value = zMinM + f * spanZ;
      return {
        key: f,
        value,
        label: spanZ < 15 ? formatEsNumber(value, 1) : formatEsInt(value),
      };
    });
    const tickFractions = w >= 860 ? [0, 0.125, 0.25, 0.375, 0.5, 0.625, 0.75, 0.875, 1] : [0, 0.25, 0.5, 0.75, 1];
    const xTicks = tickFractions.map((f) => ({
      frac: f,
      x: padL + f * plotW,
      distM: maxD * f,
    }));

    let minElev = zMinM;
    let maxElev = zMaxM;
    if (profileSamples.length > 0) {
      minElev = Infinity;
      maxElev = -Infinity;
      for (const s of profileSamples) {
        if (s.elevationM < minElev) minElev = s.elevationM;
        if (s.elevationM > maxElev) maxElev = s.elevationM;
      }
    }
    const deltaZ = Math.max(0, maxElev - minElev);

    return {
      w,
      h,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      maxD,
      pts,
      lineD,
      areaD,
      gridLevels,
      xTicks,
      minElev,
      maxElev,
      deltaZ,
    };
  }, [profileSamples, zMinM, zMaxM, profileChartSize]);

  const hoveredSample =
    hoverSampleIdx !== null && profileSamples[hoverSampleIdx]
      ? profileSamples[hoverSampleIdx]
      : null;

  const loadingOverlayState = useMemo(() => {
    const active3D = externalLoading;
    const activeDxf = Boolean(contourDxfLoading);
    const activeOrtho = Boolean(orthoLoading) && (renderMode === 'ortofoto' || (!external3DSource && !contourDxf));
    if (!active3D && !activeDxf && !activeOrtho) return null;

    if (active3D && activeDxf) {
      const p3d = externalProgress?.percent ?? null;
      const pdxf = contourDxfProgress?.percent ?? null;
      const combinedPercent =
        p3d === null && pdxf === null
          ? null
          : Math.min(99, Math.round(((p3d ?? 15) * 0.8) + ((pdxf ?? 15) * 0.2)));

      const loadedBytes =
        (externalProgress?.loadedBytes ?? 0) + (contourDxfProgress?.loadedBytes ?? 0);
      const totalBytes =
        externalProgress?.totalBytes && contourDxfProgress?.totalBytes
          ? externalProgress.totalBytes + contourDxfProgress.totalBytes
          : externalProgress?.totalBytes ?? contourDxfProgress?.totalBytes ?? null;

      return {
        title: 'Cargando modelo 3D y curvado DXF...',
        fileName: `${external3DSource?.fileName ?? 'Modelo 3D'} + ${contourDxfFileName ?? 'Curvado.dxf'}`,
        stageLabel: `${externalProgress?.stageLabel ?? 'Cargando modelo 3D...'} · ${contourDxfProgress?.stageLabel ?? 'Cargando curvado DXF...'}`,
        percent: combinedPercent,
        loadedBytes,
        totalBytes,
      };
    }

    if (active3D) {
      return {
        title: 'Cargando modelo 3D...',
        fileName: external3DSource?.fileName ?? '',
        stageLabel: externalProgress?.stageLabel ?? 'Preparando geometría / nube de puntos...',
        percent: externalProgress?.percent ?? null,
        loadedBytes: externalProgress?.loadedBytes ?? 0,
        totalBytes: externalProgress?.totalBytes ?? null,
      };
    }

    if (activeDxf) {
      return {
        title: 'Cargando curvado DXF...',
        fileName: contourDxfFileName ?? 'Curvado.dxf',
        stageLabel: contourDxfProgress?.stageLabel ?? 'Descargando curvas de nivel DXF...',
        percent: contourDxfProgress?.percent ?? null,
        loadedBytes: contourDxfProgress?.loadedBytes ?? 0,
        totalBytes: contourDxfProgress?.totalBytes ?? null,
      };
    }

    return {
      title: 'Cargando ortofoto RGB...',
      fileName: orthoFileName ?? 'Ortofoto',
      stageLabel: 'Descargando y georreferenciando ortofoto RGB...',
      percent: null,
      loadedBytes: 0,
      totalBytes: null,
    };
  }, [
    externalLoading,
    externalProgress,
    external3DSource,
    contourDxfLoading,
    contourDxfProgress,
    contourDxfFileName,
    contourDxf,
    orthoLoading,
    orthoFileName,
    renderMode,
  ]);

  return (
    <div
      ref={viewerWrapperRef}
      className={
        isCssFullscreen
          ? 'fixed inset-0 z-50 w-screen h-screen bg-[#090d16] p-2.5 flex flex-col gap-2.5 overflow-hidden'
          : isNativeFullscreen
          ? 'w-full h-full bg-[#090d16] p-2.5 flex flex-col gap-2.5 overflow-hidden'
          : 'flex-1 min-h-0 flex flex-col gap-3'
      }
    >
      <div
        className={
          isFullscreen
            ? 'gis-canvas-surface relative w-full flex-1 min-h-0 rounded-xl overflow-hidden border border-gray-800 bg-[#090d16] select-none'
            : 'gis-canvas-surface relative w-full flex-1 min-h-[480px] sm:min-h-[520px] rounded-2xl overflow-hidden border border-gray-800 bg-[#090d16] select-none'
        }
      >
      {/* WebGL Canvas Host */}
      <div
        ref={containerRef}
        className={`absolute inset-0 w-full h-full ${
          drawTool !== 'orbit' ? 'cursor-crosshair' : 'cursor-grab active:cursor-grabbing'
        }`}
      />

      {contextLost && (
        <div className="absolute inset-0 bg-[#090d16]/95 flex items-center justify-center z-40">
          <div className="text-center space-y-2 p-6 rounded-xl border border-amber-500/40 bg-[#111827]">
            <p className="text-sm font-bold text-amber-300">Contexto WebGL pausado</p>
            <p className="text-xs text-gray-400">Restaurando el motor fotogramétrico 3D...</p>
          </div>
        </div>
      )}

      {loadingOverlayState && (
        <div className="absolute inset-0 bg-[#090d16]/88 backdrop-blur-sm flex items-center justify-center z-40 p-4">
          <div className="w-full max-w-md space-y-3.5 p-6 rounded-2xl border border-cyan-500/40 bg-[#0f172a] shadow-2xl">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <Loader2 className="w-5 h-5 text-cyan-400 animate-spin shrink-0" />
                <div className="min-w-0">
                  <p className="text-sm font-bold text-cyan-200 truncate">{loadingOverlayState.title}</p>
                  {loadingOverlayState.fileName && (
                    <p className="text-[11px] font-mono text-gray-400 truncate" title={loadingOverlayState.fileName}>
                      {loadingOverlayState.fileName}
                    </p>
                  )}
                </div>
              </div>
              <span className="shrink-0 px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/35 text-xs font-mono font-bold text-cyan-300">
                {loadingOverlayState.percent !== null ? `${loadingOverlayState.percent}%` : '...'}
              </span>
            </div>

            <div className="w-full h-2.5 rounded-full bg-gray-800/95 border border-gray-700/70 overflow-hidden">
              {loadingOverlayState.percent !== null ? (
                <div
                  className="h-full rounded-full bg-gradient-to-r from-cyan-500 via-sky-400 to-emerald-400 transition-[width] duration-200 ease-out"
                  style={{ width: `${Math.max(3, Math.min(100, loadingOverlayState.percent))}%` }}
                />
              ) : (
                <div className="h-full w-full rounded-full bg-gradient-to-r from-cyan-500/30 via-cyan-400 to-emerald-400/40 animate-pulse" />
              )}
            </div>

            <div className="flex items-center justify-between gap-3 text-[11px]">
              <span className="text-gray-300 truncate">{loadingOverlayState.stageLabel}</span>
              {loadingOverlayState.loadedBytes > 0 && (
                <span className="font-mono text-gray-400 shrink-0">
                  {formatBytesLabel(loadingOverlayState.loadedBytes)}
                  {loadingOverlayState.totalBytes ? ` / ${formatBytesLabel(loadingOverlayState.totalBytes)}` : ''}
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {externalError && (
        <div className="absolute inset-0 bg-[#090d16]/90 flex items-center justify-center z-40 p-4">
          <div className="text-center space-y-3 p-6 rounded-xl border border-red-500/40 bg-[#111827] max-w-md">
            <p className="text-sm font-bold text-red-300">No se pudo cargar el archivo 3D</p>
            <p className="text-xs text-gray-300 leading-relaxed">{externalError}</p>
            {onClearExternal3D && (
              <button
                type="button"
                onClick={onClearExternal3D}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                Volver al MDE Paramétrico
              </button>
            )}
          </div>
        </div>
      )}

      {!externalError && orthoError && renderMode === 'ortofoto' && !external3DSource && !contourDxf && (
        <div className="absolute inset-0 bg-[#090d16]/90 flex items-center justify-center z-40 p-4">
          <div className="text-center space-y-3 p-6 rounded-xl border border-red-500/40 bg-[#111827] max-w-md">
            <p className="text-sm font-bold text-red-300">No se pudo cargar la Ortofoto RGB</p>
            <p className="text-xs text-gray-300 leading-relaxed">{orthoError}</p>
            {onRetryOrtho && (
              <button
                type="button"
                onClick={onRetryOrtho}
                className="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold cursor-pointer"
              >
                Reintentar carga
              </button>
            )}
          </div>
        </div>
      )}

      {/* TOP-LEFT OVERLAY: Site Badge & Quick Stockpile Pins */}
      <div className="absolute top-3 left-3 z-20 flex flex-col gap-2 max-w-[280px] pointer-events-none">
        <div className="pointer-events-auto bg-[#0b0f17]/92 border border-gray-800 rounded-xl px-3 py-2 shadow-lg">
          <div className="flex items-center gap-2">
            <Mountain className="w-4 h-4 text-cyan-400 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs font-bold text-white truncate">
                {external3DSource
                  ? external3DSource.label
                  : contourDxf
                  ? contourDxf.fileName
                  : customOrthoCanvas && orthoFileName
                  ? orthoFileName
                  : quarry?.name || 'Modelo Digital de Elevaciones'}
              </div>
              <div className="text-[10px] font-mono text-gray-400 truncate">
                {external3DSource && externalInfo
                  ? `${externalInfo.kind === 'pointcloud' ? 'Nube' : 'Malla'} · ${formatEsInt(externalInfo.count)}${
                      externalInfo.totalCount && externalInfo.totalCount > externalInfo.count
                        ? ` / ${formatEsInt(externalInfo.totalCount)}`
                        : ''
                    } pts`
                  : contourDxf
                  ? `Curvado DXF · ${formatEsInt(contourDxf.polylines.length)} curvas`
                  : customOrthoCanvas && orthoNaturalSize
                  ? `Ortofoto RGB · ${formatEsInt(orthoNaturalSize.width)}×${formatEsInt(orthoNaturalSize.height)} px`
                  : activeFlight
                  ? `${activeFlight.flightCode} · ${formatDateEu(activeFlight.surveyDate)}`
                  : `MDE 400×400 m · ${formatElevM(zMinM)}–${formatElevM(zMaxM)} m`}
              </div>
            </div>
          </div>

          {customOrthoCanvas && orthoFileName && (external3DSource || contourDxf) && (
            <div className="mt-1.5 text-[10px] font-mono text-emerald-300/90 truncate" title={orthoFileName}>
              Ortofoto RGB: {orthoFileName}
            </div>
          )}

          {orthoError && (external3DSource || contourDxf) && renderMode === 'ortofoto' && (
            <div className="mt-1.5 text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/35 rounded px-2 py-1 flex items-center justify-between gap-2">
              <span className="truncate" title={orthoError}>{orthoError}</span>
              {onRetryOrtho && (
                <button
                  type="button"
                  onClick={onRetryOrtho}
                  className="text-cyan-300 hover:text-white font-semibold shrink-0 cursor-pointer"
                >
                  Reintentar
                </button>
              )}
            </div>
          )}

          {contourDxf && external3DSource && (
            <div className="mt-1.5 text-[10px] font-mono text-amber-300/90 truncate" title={contourDxf.fileName}>
              Curvado DXF: {contourDxf.fileName} ({formatEsInt(contourDxf.polylines.length)} curvas)
            </div>
          )}

          {contourDxfError && (
            <div className="mt-1.5 text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/35 rounded px-2 py-1">
              {contourDxfError}
            </div>
          )}

          <div className="mt-2 pt-2 border-t border-gray-800/80 flex items-center justify-between gap-2 text-[10px]">
            <span className="text-gray-400 font-semibold whitespace-nowrap">Cota Z (auto):</span>
            <span
              className="font-mono text-cyan-300 font-semibold whitespace-nowrap"
              title="Rango automático calculado con la cota Z mínima y máxima del modelo abierto"
            >
              {formatElevM(zMinM)} – {formatElevM(zMaxM)} m
            </span>
          </div>

          {external3DSource && externalInfo && (
            <div className="mt-2 pt-2 border-t border-gray-800/80 space-y-1.5">
              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => {
                    const nextZUp = !externalZUp;
                    setExternalZUp(nextZUp);
                    const ctx = sceneRef.current;
                    if (ctx?.externalAsset) {
                      ctx.externalAsset.setZUpOrientation(nextZUp);
                      ctx.externalAsset.setHypsometricMode(renderMode === 'hipsometria');
                      ctx.externalAsset.setWireframeMode(renderMode === 'tin');
                      ctx.externalAsset.setOrthophotoOverlay(
                        renderMode === 'ortofoto' && ctx.customOrthoTexture
                          ? ctx.customOrthoTexture
                          : null,
                        orthoPlanBoundsRef.current,
                        customOrthoCanvasRef.current
                      );
                      syncAutoZFromExternalAsset(ctx.externalAsset);
                      onModelBoundsChangeRef.current?.({ ...ctx.externalAsset.cadTransform });
                      ctx.rebuildCustomOrthoPlane();
                      ctx.refreshSurfaceSampler();
                      ctx.rebuildDrawOverlay();
                      ctx.rebuildDxfOverlay();
                      ctx.rebuildDxfContourOverlay();
                      computeModelFramingGoal(activePreset, exaggeration);
                    }
                  }}
                  className="px-2 py-1 rounded text-[10px] font-mono bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 inline-flex items-center gap-1 cursor-pointer"
                  title="Alternar eje vertical entre Z-up (SIG/CAD) y Y-up"
                >
                  <RotateCw className="w-3 h-3" />
                  <span>Eje: {externalZUp ? 'Z-up' : 'Y-up'}</span>
                </button>
                {onClearExternal3D && (
                  <button
                    type="button"
                    onClick={onClearExternal3D}
                    className="px-2 py-1 rounded text-[10px] font-mono bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 cursor-pointer"
                  >
                    Ver MDE
                  </button>
                )}
              </div>

              {externalInfo.kind === 'pointcloud' &&
                /\.(las|xyz|csv|txt|pts)$/i.test(external3DSource.fileName) && (
                  <div className="flex items-center gap-1 flex-wrap">
                    <span className="text-[10px] font-mono text-gray-400 mr-0.5">Resolución:</span>
                    {[
                      { value: 1_000_000, label: '1M' },
                      { value: 5_000_000, label: '5M' },
                      { value: 10_000_000, label: '10M' },
                      { value: 25_000_000, label: '25M' },
                      { value: 50_000_000, label: '50M' },
                    ].map((preset) => (
                      <button
                        key={preset.value}
                        type="button"
                        onClick={() => setPointMaxCount(preset.value)}
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono transition cursor-pointer ${
                          pointMaxCount === preset.value
                            ? 'bg-emerald-500/25 text-emerald-300 border border-emerald-500/50 font-bold'
                            : 'bg-gray-800/90 text-gray-400 hover:text-white border border-gray-700'
                        }`}
                        title={`Cargar hasta ${formatEsInt(preset.value)} puntos`}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                )}
            </div>
          )}

        </div>

        {/* Flight DXF 3D Presentation & Selected DXF Stockpile Card */}
        {dxfOverlay && (renderMode === 'dxf' || showDxfOverlay) && (() => {
          const visiblePolys = dxfOverlay.polygons.filter((p) => p.visible !== false);
          if (visiblePolys.length === 0) return null;
          const activeIdx = selectedDxfPolyId
            ? visiblePolys.findIndex((p) => p.id === selectedDxfPolyId)
            : -1;
          const selectedPoly = activeIdx >= 0 ? visiblePolys[activeIdx] : null;
          const assignedStockpile = selectedPoly?.stockpileId
            ? dxfStockpiles.find((s) => s.id === selectedPoly.stockpileId)
            : undefined;
          const token = typeof window !== 'undefined' ? localStorage.getItem('ingeodron_token') : null;
          const photoSrc = assignedStockpile?.photoUrl
            ? assignedStockpile.photoUrl.startsWith('data:') || assignedStockpile.photoUrl.startsWith('blob:')
              ? assignedStockpile.photoUrl
              : `${assignedStockpile.photoUrl}${
                  assignedStockpile.photoUrl.includes('?') ? '&' : '?'
                }${token ? `token=${encodeURIComponent(token)}` : ''}`
            : null;

          const stepTour = (dir: -1 | 1) => {
            const nextIdx =
              activeIdx < 0
                ? dir > 0
                  ? 0
                  : visiblePolys.length - 1
                : (activeIdx + dir + visiblePolys.length) % visiblePolys.length;
            focusDxfPolygon(visiblePolys[nextIdx].id);
          };

          return (
            <div className="pointer-events-auto bg-[#0b0f17]/95 border border-cyan-500/45 rounded-xl p-2.5 shadow-xl space-y-2 w-[275px] max-w-[85vw]">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-cyan-300 truncate">
                    Presentación DXF 3D ({visiblePolys.length})
                  </div>
                  <div className="text-[10px] font-mono text-gray-400 truncate" title={dxfOverlay.fileName}>
                    {dxfOverlay.fileName}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => stepTour(-1)}
                    className="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 text-[10px] font-bold cursor-pointer"
                    title="Acopio anterior en presentación 3D"
                  >
                    ‹
                  </button>
                  <button
                    type="button"
                    onClick={() => stepTour(1)}
                    className="px-1.5 py-0.5 rounded bg-cyan-600/30 hover:bg-cyan-600/50 text-cyan-200 border border-cyan-500/45 text-[10px] font-bold cursor-pointer"
                    title="Siguiente acopio en presentación 3D"
                  >
                    Tour ›
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-1 max-h-20 overflow-y-auto">
                {visiblePolys.map((poly) => {
                  const st = poly.stockpileId
                    ? dxfStockpiles.find((s) => s.id === poly.stockpileId)
                    : undefined;
                  const isSel = selectedDxfPolyId === poly.id;
                  return (
                    <button
                      key={poly.id}
                      type="button"
                      onClick={() => focusDxfPolygon(poly.id)}
                      className={`px-1.5 py-0.5 rounded text-[10px] font-mono inline-flex items-center gap-1 border transition cursor-pointer ${
                        isSel
                          ? 'bg-white/15 text-white border-white/70 font-bold'
                          : 'bg-[#111827] text-gray-300 hover:text-white border-gray-800'
                      }`}
                      title={st ? `${st.code} · ${st.name}` : poly.label}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: poly.color }}
                      />
                      <span className="truncate max-w-[90px]">{st ? st.code : poly.label}</span>
                    </button>
                  );
                })}
              </div>

              {selectedPoly && (
                <div className="pt-2 border-t border-gray-800 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/40"
                          style={{ backgroundColor: selectedPoly.color }}
                        />
                        <span className="text-[10px] font-mono text-cyan-300 truncate">
                          {assignedStockpile ? assignedStockpile.code : `Polígono #${selectedPoly.index}`}
                        </span>
                      </div>
                      <h5 className="text-xs font-bold text-white truncate mt-0.5">
                        {assignedStockpile ? assignedStockpile.name : selectedPoly.label}
                      </h5>
                      <p className="text-[10.5px] text-gray-400 truncate">
                        {assignedStockpile
                          ? assignedStockpile.material
                          : `Capa CAD: ${selectedPoly.layer}`}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setSelectedDxfPolyId(null)}
                      className="p-0.5 text-gray-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>

                  {photoSrc && (
                    <img
                      src={photoSrc}
                      alt={assignedStockpile?.name || selectedPoly.label}
                      className="w-full h-24 object-cover rounded-lg border border-gray-800"
                    />
                  )}

                  {assignedStockpile ? (
                    <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                      <div className="bg-[#111827] border border-gray-800 rounded-lg p-1.5">
                        <div className="text-[9px] text-gray-400 uppercase">Volumen</div>
                        <div className="font-mono font-bold text-emerald-400">
                          {formatEsNumber(assignedStockpile.netVolumeM3)} m³
                        </div>
                      </div>
                      <div className="bg-[#111827] border border-gray-800 rounded-lg p-1.5">
                        <div className="text-[9px] text-gray-400 uppercase">Tonelaje Est.</div>
                        <div className="font-mono font-bold text-amber-300">
                          {formatEsNumber(assignedStockpile.tonnageEst)} t
                        </div>
                      </div>
                      <div className="bg-[#111827] border border-gray-800 rounded-lg p-1.5">
                        <div className="text-[9px] text-gray-400 uppercase">Área DXF</div>
                        <div className="font-mono text-cyan-300">
                          {formatEsInt(selectedPoly.areaM2)} m²
                        </div>
                      </div>
                      <div className="bg-[#111827] border border-gray-800 rounded-lg p-1.5">
                        <div className="text-[9px] text-gray-400 uppercase">Z DXF</div>
                        <div className="font-mono text-gray-200">
                          {formatEsNumber(selectedPoly.minZ, 1)}–{formatEsNumber(selectedPoly.maxZ, 1)}m
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="grid grid-cols-2 gap-1.5 text-[10.5px]">
                      <div className="bg-[#111827] border border-gray-800 rounded-lg p-1.5">
                        <div className="text-[9px] text-gray-400 uppercase">Área DXF</div>
                        <div className="font-mono text-cyan-300">
                          {formatEsInt(selectedPoly.areaM2)} m²
                        </div>
                      </div>
                      <div className="bg-[#111827] border border-gray-800 rounded-lg p-1.5">
                        <div className="text-[9px] text-gray-400 uppercase">Perímetro 3D</div>
                        <div className="font-mono text-gray-200">
                          {formatEsNumber(selectedPoly.perimeterM, 1)} m
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
        {renderMode === 'dxf' && !dxfOverlay && (
          <div className="pointer-events-auto bg-[#0b0f17]/95 border border-cyan-500/40 rounded-xl p-3 text-[11px] text-cyan-200 max-w-[265px] shadow-xl">
            Este vuelo no tiene un archivo <span className="font-mono font-bold">.DXF</span> asignado todavía. El administrador puede subirlo en <span className="font-semibold">Configuración → Perímetros DXF 3D</span>.
          </div>
        )}
        {/* Drawn 3D Stockpile Volumes, Polygons, Measurements & Georeferenced Pins List */}
        {(drawnShapes.length > 0 || drawnPins.length > 0) && (() => {
          const volumePolys = drawnShapes.filter(
            (s) => s.type === 'polygon' && s.polygonKind !== 'zone' && s.visible && s.volumeSupported
          );
          const totalVolM3 = volumePolys.reduce((acc, s) => acc + s.cutVolumeM3, 0);
          const totalTons = volumePolys.reduce(
            (acc, s) => acc + s.cutVolumeM3 * (s.densityTonM3 ?? densityTonM3),
            0
          );
          return (
            <div className="pointer-events-auto bg-[#0b0f17]/95 border border-gray-800 rounded-xl p-2.5 shadow-lg space-y-2 w-[315px] max-w-[85vw]">
              <div className="flex items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={() => setShowShapesPanel((v) => !v)}
                  className="flex items-center gap-1.5 text-[11px] font-bold text-white cursor-pointer"
                >
                  <Boxes className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Volúmenes y Mediciones ({drawnShapes.length + drawnPins.length})</span>
                  {showShapesPanel ? (
                    <ChevronUp className="w-3 h-3 text-gray-400" />
                  ) : (
                    <ChevronDown className="w-3 h-3 text-gray-400" />
                  )}
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      exportDrawingsCsv(drawnShapes, drawnPins, {
                        quarryName: external3DSource?.label || quarry?.name || 'modelo',
                        densityTonM3,
                        elevMinM: zMinM,
                        elevMaxM: zMaxM,
                        visualHeightSpan: external3DSource
                          ? externalHeightSpan
                          : computeDemVisualSpan(zMinM, zMaxM),
                        metersPerSceneUnit: metersPerUnitRef.current,
                      })
                    }
                    className="text-[10px] font-mono text-cyan-300 hover:text-cyan-200 inline-flex items-center gap-0.5 cursor-pointer"
                    title="Exportar volúmenes, polígonos, etiquetas, anotaciones y cotas a CSV (Excel)"
                  >
                    <FileSpreadsheet className="w-3 h-3" />
                    <span>CSV</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDrawnShapes([]);
                      setDrawnPins([]);
                      setSelectedShapeId(null);
                      setEditingAnnotationId(null);
                      setEditingZonePolygonId(null);
                    }}
                    className="text-[10px] font-mono text-rose-300 hover:text-rose-200 cursor-pointer"
                    title="Eliminar todos los volúmenes, polígonos, rectas, pines y anotaciones"
                  >
                    Limpiar
                  </button>
                </div>
              </div>

              {showShapesPanel && (
                <div className="space-y-2">
                  {volumePolys.length > 0 && (
                    <div className="grid grid-cols-2 gap-1.5 bg-emerald-950/35 border border-emerald-500/30 rounded-lg px-2 py-1.5">
                      <div>
                        <div className="text-[9px] uppercase tracking-wider text-emerald-300/80">
                          Total Acopios ({volumePolys.length})
                        </div>
                        <div className="font-mono text-[11px] font-bold text-emerald-300">
                          +{formatEsInt(totalVolM3)} m³
                        </div>
                      </div>
                      <div className="text-right">
                        <div className="text-[9px] uppercase tracking-wider text-amber-300/80">
                          Tonelaje Est.
                        </div>
                        <div className="font-mono text-[11px] font-bold text-amber-300">
                          {formatEsInt(totalTons)} t
                        </div>
                      </div>
                    </div>
                  )}

                  <div className="space-y-1.5 max-h-[300px] overflow-y-auto pr-0.5">
                    {drawnShapes.map((shape) => {
                      const isZonePolygon = shape.type === 'polygon' && shape.polygonKind === 'zone';
                      const isStockpilePolygon = shape.type === 'polygon' && !isZonePolygon;
                      const shapeDensity = shape.densityTonM3 ?? densityTonM3;
                      const estTons = shape.cutVolumeM3 * shapeDensity;
                      const isEditing = selectedShapeId === shape.id && isStockpilePolygon;
                      const isEditingZone = editingZonePolygonId === shape.id && isZonePolygon;
                      const matchedPreset = materialPresets.find(
                        (m) => m.name === shape.material
                      );
                      const minPolyBaseY =
                        shape.baseMinY ??
                        (shape.points.length > 0
                          ? shape.points.reduce((acc, p) => Math.min(acc, p.baseY), Infinity)
                          : 0);
                      const maxPolyBaseY =
                        shape.baseMaxY ??
                        (shape.points.length > 0
                          ? shape.points.reduce((acc, p) => Math.max(acc, p.baseY), -Infinity)
                          : 0);
                      const baseMinElevM = baseYToViewerZ(
                        minPolyBaseY,
                        Boolean(external3DSource),
                        externalHeightSpan,
                        zMinM,
                        zMaxM
                      );
                      const baseMaxElevM = baseYToViewerZ(
                        maxPolyBaseY,
                        Boolean(external3DSource),
                        externalHeightSpan,
                        zMinM,
                        zMaxM
                      );
                      return (
                        <div
                          key={shape.id}
                          className={`rounded-lg px-2 py-1.5 text-[10px] border transition ${
                            isEditing
                              ? 'bg-[#121c2e] border-emerald-500/60'
                              : isEditingZone
                              ? 'bg-[#121c2e] border-lime-400/60'
                              : 'bg-[#111827] border-gray-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-1.5">
                            <div className="flex items-start gap-1.5 min-w-0 flex-1">
                              {isZonePolygon ? (
                                <Pentagon
                                  className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                  style={{ color: shape.color }}
                                />
                              ) : (
                                <span
                                  className="w-2.5 h-2.5 rounded-sm shrink-0 border border-white/30 mt-0.5"
                                  style={{
                                    backgroundColor: shape.color,
                                    opacity: shape.type === 'polygon' ? Math.max(0.55, shape.opacity) : 1,
                                  }}
                                />
                              )}
                              <div className="min-w-0 flex-1">
                                <button
                                  type="button"
                                  onClick={() => focusShape(shape)}
                                  className={`font-semibold text-gray-100 truncate text-left w-full cursor-pointer ${
                                    isZonePolygon ? 'hover:text-lime-300' : 'hover:text-emerald-300'
                                  }`}
                                  title={
                                    isZonePolygon
                                      ? 'Clic para enfocar la cámara sobre este polígono 3D'
                                      : 'Clic para enfocar la cámara sobre este acopio'
                                  }
                                >
                                  {shape.label || (isZonePolygon ? 'Polígono sin nombre' : 'Acopio sin etiqueta')}
                                </button>
                                {isZonePolygon ? (
                                  <div className="space-y-0.5 mt-0.5">
                                    {shape.note && (
                                      <div className="text-[9.5px] text-gray-300 truncate">
                                        {shape.note}
                                      </div>
                                    )}
                                    <div className="font-mono text-[9.5px] text-cyan-300 truncate">
                                      Área{' '}
                                      {shape.area2DM2 >= 10000
                                        ? `${formatEsNumber(shape.area2DM2 / 10000, 2)} ha`
                                        : `${formatEsInt(shape.area2DM2)} m²`}{' '}
                                      · Perím. {formatEsNumber(shape.length3DM, 1)} m
                                    </div>
                                  </div>
                                ) : isStockpilePolygon ? (
                                  <div className="space-y-0.5 mt-0.5">
                                    <div className="flex items-center gap-1.5 flex-wrap">
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-gray-800/90 border border-gray-700 text-[9px] text-cyan-200 max-w-full truncate">
                                        <span className="truncate">
                                          {shape.material || 'Material sin asignar'}
                                        </span>
                                        <span className="text-gray-400 font-mono">
                                          {formatEsNumber(shapeDensity, 2)} t/m³
                                        </span>
                                      </span>
                                    </div>
                                    {shape.volumeSupported && (
                                      <div className="font-mono text-[10px] font-semibold text-emerald-300 truncate">
                                        Vol: +{formatEsInt(shape.cutVolumeM3)} m³ ·{' '}
                                        {formatEsInt(estTons)} t
                                      </div>
                                    )}
                                    <div className="font-mono text-[9px] text-gray-400 truncate w-[183.333px]">
                                      {shape.area2DM2 >= 10000
                                        ? `${formatEsNumber(shape.area2DM2 / 10000, 2)} ha`
                                        : `${formatEsInt(shape.area2DM2)} m²`}{' '}
                                      · Z base: {formatEsNumber(baseMinElevM, 1)}–{formatEsNumber(baseMaxElevM, 1)} m
                                    </div>
                                  </div>
                                ) : (
                                  <div className="font-mono text-[9.5px] text-gray-400 truncate">
                                    3D {formatEsNumber(shape.length3DM, 1)} m · ΔZ {shape.deltaZM >= 0 ? '+' : ''}
                                    {formatEsNumber(shape.deltaZM, 1)} m ({formatEsInt(shape.slopePct)}% ·{' '}
                                    {formatEsNumber(shape.slopeDeg, 1)}°)
                                  </div>
                                )}
                              </div>
                            </div>

                            <div className="flex items-center gap-0.5 shrink-0">
                              {shape.type === 'polygon' && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (isZonePolygon) {
                                        setEditingAnnotationId(null);
                                        setSelectedShapeId(null);
                                        setEditingZonePolygonId((prev) =>
                                          prev === shape.id ? null : shape.id
                                        );
                                      } else {
                                        setEditingZonePolygonId(null);
                                        setSelectedShapeId((prev) =>
                                          prev === shape.id ? null : shape.id
                                        );
                                      }
                                    }}
                                    className={`p-1 rounded cursor-pointer ${
                                      isEditing
                                        ? 'text-emerald-300 bg-emerald-500/20'
                                        : isEditingZone
                                        ? 'text-lime-300 bg-lime-500/20'
                                        : isZonePolygon
                                        ? 'text-gray-400 hover:text-lime-300'
                                        : 'text-gray-400 hover:text-emerald-300'
                                    }`}
                                    title={
                                      isZonePolygon
                                        ? 'Editar nombre, anotación, color y opacidad del polígono 3D'
                                        : 'Editar etiqueta, material y color del volumen'
                                    }
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateShape(shape.id, {
                                        showLabel3D: shape.showLabel3D === false,
                                      })
                                    }
                                    className={`p-1 rounded cursor-pointer ${
                                      shape.showLabel3D !== false
                                        ? 'text-cyan-300 hover:text-cyan-200'
                                        : 'text-gray-600 hover:text-gray-400'
                                    }`}
                                    title={
                                      shape.showLabel3D !== false
                                        ? 'Ocultar etiqueta 3D en el modelo'
                                        : 'Mostrar etiqueta 3D en el modelo'
                                    }
                                  >
                                    <Tag className="w-3 h-3" />
                                  </button>
                                </>
                              )}
                              <button
                                type="button"
                                onClick={() => updateShape(shape.id, { visible: !shape.visible })}
                                className="p-1 text-gray-400 hover:text-white rounded cursor-pointer"
                                title={
                                  shape.visible
                                    ? isZonePolygon
                                      ? 'Ocultar polígono'
                                      : 'Ocultar volumen'
                                    : isZonePolygon
                                    ? 'Mostrar polígono'
                                    : 'Mostrar volumen'
                                }
                              >
                                {shape.visible ? (
                                  <Eye className="w-3 h-3" />
                                ) : (
                                  <EyeOff className="w-3 h-3 text-gray-600" />
                                )}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setDrawnShapes((prev) => prev.filter((s) => s.id !== shape.id));
                                  if (selectedShapeId === shape.id) setSelectedShapeId(null);
                                  if (editingZonePolygonId === shape.id) setEditingZonePolygonId(null);
                                }}
                                className="p-1 text-gray-400 hover:text-rose-400 rounded cursor-pointer"
                                title={isZonePolygon ? 'Eliminar polígono' : 'Eliminar volumen'}
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </div>

                          {/* Inline Stockpile Volume Editor (Label, Material, Density, Color, Opacity) */}
                          {isEditing && (
                            <div className="mt-2 pt-2 border-t border-gray-800 space-y-2">
                              <div>
                                <label className="block text-[9px] uppercase tracking-wider text-gray-400 mb-0.5">
                                  Etiqueta del volumen
                                </label>
                                <input
                                  type="text"
                                  value={shape.label}
                                  onChange={(e) => updateShape(shape.id, { label: e.target.value })}
                                  placeholder="Ej: Acopio Norte Grava"
                                  className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-md px-2 py-1 text-[10.5px] text-white outline-none"
                                />
                              </div>

                              <div className="grid grid-cols-[1fr_74px] gap-1.5">
                                <div>
                                  <label className="block text-[9px] uppercase tracking-wider text-gray-400 mb-0.5">
                                    Material
                                  </label>
                                  <select
                                    value={matchedPreset ? matchedPreset.name : '__custom__'}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      if (val === '__custom__') {
                                        if (matchedPreset || !shape.material?.trim()) {
                                          updateShape(shape.id, { material: 'Material personalizado' });
                                        }
                                        return;
                                      }
                                      const preset = materialPresets.find(
                                        (m) => m.name === val
                                      );
                                      if (preset) {
                                        updateShape(shape.id, {
                                          material: preset.name,
                                          densityTonM3: preset.densityTonM3,
                                        });
                                      }
                                    }}
                                    className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-md px-1.5 py-1 text-[10px] text-gray-100 outline-none cursor-pointer"
                                  >
                                    {materialPresets.map((m, idx) => (
                                      <option key={m.id || `${m.name}-${idx}`} value={m.name}>
                                        {m.label}
                                      </option>
                                    ))}
                                    <option value="__custom__">Personalizado…</option>
                                  </select>
                                </div>

                                <div>
                                  <label className="block text-[9px] uppercase tracking-wider text-gray-400 mb-0.5">
                                    Dens. t/m³
                                  </label>
                                  <input
                                    type="number"
                                    min={0.5}
                                    max={4.5}
                                    step={0.05}
                                    value={shapeDensity}
                                    onChange={(e) => {
                                      const v = parseFloat(e.target.value);
                                      if (Number.isFinite(v) && v > 0) {
                                        updateShape(shape.id, { densityTonM3: v });
                                      }
                                    }}
                                    className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-md px-1.5 py-1 text-right font-mono text-[10px] text-amber-300 outline-none"
                                  />
                                </div>
                              </div>

                              <input
                                type="text"
                                value={shape.material || ''}
                                onChange={(e) => updateShape(shape.id, { material: e.target.value })}
                                placeholder="Nombre personalizado del material..."
                                className="w-full bg-[#0b0f17] border border-gray-800 focus:border-cyan-500 rounded-md px-2 py-1 text-[10px] text-cyan-200 outline-none"
                              />

                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[9px] uppercase tracking-wider text-gray-400">
                                    Color del volumen
                                  </span>
                                  <span className="font-mono text-[9px] text-gray-400 uppercase">
                                    {shape.color}
                                  </span>
                                </div>
                                <div className="flex items-center justify-between gap-1">
                                  <div className="flex items-center gap-1 flex-wrap">
                                    {POLYGON_COLOR_PRESETS.map((preset) => (
                                      <button
                                        key={preset.hex}
                                        type="button"
                                        onClick={() => updateShape(shape.id, { color: preset.hex })}
                                        title={`Color ${preset.name}`}
                                        className={`w-4 h-4 rounded-full border transition cursor-pointer ${
                                          shape.color.toLowerCase() === preset.hex.toLowerCase()
                                            ? 'border-white scale-110 ring-1 ring-white/60'
                                            : 'border-gray-700 opacity-85 hover:opacity-100'
                                        }`}
                                        style={{ backgroundColor: preset.hex }}
                                      />
                                    ))}
                                  </div>
                                  <input
                                    type="color"
                                    value={shape.color}
                                    onChange={(e) => updateShape(shape.id, { color: e.target.value })}
                                    title="Elegir cualquier color"
                                    className="w-5 h-5 rounded bg-transparent border border-gray-700 cursor-pointer p-0 shrink-0"
                                  />
                                </div>

                                <label className="flex items-center justify-between gap-2 text-[9.5px] text-gray-300">
                                  <span className="text-gray-400">Opacidad relleno</span>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      type="range"
                                      min="0.15"
                                      max="0.85"
                                      step="0.05"
                                      value={shape.opacity}
                                      onChange={(e) =>
                                        updateShape(shape.id, {
                                          opacity: parseFloat(e.target.value),
                                        })
                                      }
                                      className="w-24 accent-emerald-500 cursor-pointer"
                                    />
                                    <span className="font-mono text-[9.5px] text-emerald-300 w-7 text-right">
                                      {Math.round(shape.opacity * 100)}%
                                    </span>
                                  </div>
                                </label>
                              </div>

                              <div className="flex items-center justify-between pt-1">
                                <label className="inline-flex items-center gap-1.5 text-[9.5px] text-gray-300 cursor-pointer">
                                  <input
                                    type="checkbox"
                                    checked={shape.showLabel3D !== false}
                                    onChange={(e) =>
                                      updateShape(shape.id, { showLabel3D: e.target.checked })
                                    }
                                    className="accent-emerald-500 cursor-pointer"
                                  />
                                  <span>Mostrar etiqueta 3D</span>
                                </label>
                                <button
                                  type="button"
                                  onClick={() => setSelectedShapeId(null)}
                                  className="px-2 py-0.5 rounded bg-emerald-600/25 hover:bg-emerald-600/40 text-emerald-300 border border-emerald-500/40 text-[9.5px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                                >
                                  <Check className="w-3 h-3" />
                                  <span>Listo</span>
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {drawnPins.map((pin) => {
                      const isAnnotation = pin.kind === 'annotation';
                      const cotaZ = baseYToViewerZ(
                        pin.point.baseY,
                        Boolean(external3DSource),
                        externalHeightSpan,
                        zMinM,
                        zMaxM
                      );
                      return (
                        <div
                          key={pin.id}
                          className="flex items-start justify-between gap-2 bg-[#111827] border border-gray-800 rounded-lg px-2 py-1.5 text-[10px]"
                        >
                          <div className="flex items-start gap-1.5 min-w-0 flex-1">
                            {isAnnotation ? (
                              <MessageSquarePlus
                                className="w-3.5 h-3.5 shrink-0 mt-0.5"
                                style={{ color: pin.color }}
                              />
                            ) : (
                              <MapPin
                                className="w-3 h-3 shrink-0 mt-0.5"
                                style={{ color: pin.color }}
                              />
                            )}
                            <div className="min-w-0 flex-1">
                              {editingPinId === pin.id ? (
                                <input
                                  type="text"
                                  autoFocus
                                  value={pin.label}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setDrawnPins((prev) =>
                                      prev.map((p) => (p.id === pin.id ? { ...p, label: val } : p))
                                    );
                                  }}
                                  onBlur={() => setEditingPinId(null)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Enter' || e.key === 'Escape') setEditingPinId(null);
                                  }}
                                  className="w-full bg-[#0b0f17] border border-cyan-500/60 rounded px-1 py-0.5 text-[10px] text-white"
                                />
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => focusPin(pin)}
                                  onDoubleClick={() =>
                                    isAnnotation
                                      ? setEditingAnnotationId(pin.id)
                                      : setEditingPinId(pin.id)
                                  }
                                  className="font-semibold text-gray-200 hover:text-cyan-300 truncate text-left w-full cursor-pointer"
                                  title={
                                    isAnnotation
                                      ? 'Clic: centrar cámara · Doble clic: editar anotación'
                                      : 'Clic: centrar cámara · Doble clic: renombrar pin'
                                  }
                                >
                                  {pin.label}
                                </button>
                              )}
                              {isAnnotation && pin.note && (
                                <div className="text-[9.5px] text-gray-300 truncate">
                                  {pin.note}
                                </div>
                              )}
                              {(() => {
                                const cadT = sceneRef.current?.externalAsset?.cadTransform;
                                const pinCoords = cadT
                                  ? scenePointToCadCoords(pin.point.x, pin.point.baseY, pin.point.z, cadT)
                                  : (() => {
                                      const u = terrain.worldToUtm(
                                        pin.point.x * metersPerUnitRef.current,
                                        pin.point.z * metersPerUnitRef.current
                                      );
                                      return { easting: u.easting, northing: u.northing, elevation: cotaZ };
                                    })();
                                return (
                                  <div className="font-mono text-[9.5px] text-cyan-300 truncate">
                                    Z: {formatEsNumber(pinCoords.elevation, 2)} m · E {formatEsNumber(pinCoords.easting, 1)} · N{' '}
                                    {formatEsNumber(pinCoords.northing, 1)}
                                  </div>
                                );
                              })()}
                            </div>
                          </div>
                          <div className="flex items-center gap-0.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingZonePolygonId(null);
                                setEditingAnnotationId((prev) => (prev === pin.id ? null : pin.id));
                              }}
                              className={`p-1 rounded cursor-pointer ${
                                editingAnnotationId === pin.id
                                  ? isAnnotation
                                    ? 'text-fuchsia-300 bg-fuchsia-500/20'
                                    : 'text-amber-300 bg-amber-500/20'
                                  : isAnnotation
                                  ? 'text-gray-400 hover:text-fuchsia-300'
                                  : 'text-gray-400 hover:text-amber-300'
                              }`}
                              title={
                                isAnnotation
                                  ? 'Editar texto y color de la anotación'
                                  : 'Editar nombre y color del pin de cota'
                              }
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDrawnPins((prev) =>
                                  prev.map((p) =>
                                    p.id === pin.id ? { ...p, visible: !p.visible } : p
                                  )
                                )
                              }
                              className="p-1 text-gray-400 hover:text-white rounded cursor-pointer"
                              title={
                                pin.visible
                                  ? isAnnotation
                                    ? 'Ocultar anotación'
                                    : 'Ocultar pin'
                                  : isAnnotation
                                  ? 'Mostrar anotación'
                                  : 'Mostrar pin'
                              }
                            >
                              {pin.visible ? (
                                <Eye className="w-3 h-3" />
                              ) : (
                                <EyeOff className="w-3 h-3 text-gray-600" />
                              )}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setDrawnPins((prev) => prev.filter((p) => p.id !== pin.id));
                                if (editingAnnotationId === pin.id) setEditingAnnotationId(null);
                              }}
                              className="p-1 text-gray-400 hover:text-rose-400 rounded cursor-pointer"
                              title={isAnnotation ? 'Eliminar anotación' : 'Eliminar pin'}
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* TOP-RIGHT OVERLAY: Quick Engineering Actions, Hypsometry & Transverse Profile */}
      <div className="absolute top-3 right-3 z-20 flex flex-col items-end gap-2 max-w-[calc(100%-1.5rem)] sm:max-w-[780px] pointer-events-none">
        <div className="pointer-events-auto w-auto max-w-full sm:min-w-[488px] sm:w-max flex flex-wrap items-center justify-end gap-1.5 bg-transparent border-0 shadow-none rounded-xl px-2 py-1.5">
          <button
            type="button"
            onClick={() => {
              setDrawTool('orbit');
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
            }}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              drawTool === 'orbit'
                ? 'bg-blue-500/35 text-blue-100 border border-blue-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-blue-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Navegar y rotar cámara"
          >
            <MousePointer className="w-4 h-4 shrink-0 text-blue-400" strokeWidth={2.2} />
            <span>Navegar</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawTool('line');
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
            }}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              drawTool === 'line'
                ? 'bg-cyan-500/35 text-cyan-100 border border-cyan-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-cyan-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Medir distancia, desnivel y pendiente (%) / ángulo (°)"
          >
            <Minus className="w-4 h-4 shrink-0 text-cyan-400" strokeWidth={2.5} />
            <span>Recta</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawTool('polygon');
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
            }}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              drawTool === 'polygon'
                ? 'bg-emerald-500/35 text-emerald-100 border border-emerald-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-emerald-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Delimitar un acopio para calcular su volumen, colorearlo, asignar material y añadir etiqueta 3D"
          >
            <Boxes className="w-4 h-4 shrink-0 text-emerald-400" strokeWidth={2.2} />
            <span>Volumen Acopio</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawTool('zone');
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
            }}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              drawTool === 'zone'
                ? 'bg-lime-500/35 text-lime-100 border border-lime-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-lime-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Dibujar un polígono 3D sobre el modelo, colorearlo y añadirle nombre y anotaciones visibles"
          >
            <Pentagon className="w-4 h-4 shrink-0 text-lime-400" strokeWidth={2.2} />
            <span>Polígono 3D</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawTool('pin');
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
            }}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              drawTool === 'pin'
                ? 'bg-amber-500/35 text-amber-100 border border-amber-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-amber-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Colocar pin de cota Z y anotación georreferenciada"
          >
            <MapPin className="w-4 h-4 shrink-0 text-amber-400" strokeWidth={2.2} />
            <span>Pin Cota</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setDrawTool('annotation');
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
            }}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              drawTool === 'annotation'
                ? 'bg-fuchsia-500/35 text-fuchsia-100 border border-fuchsia-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-fuchsia-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Dibujar una anotación 3D con texto y color en cualquier punto del modelo"
          >
            <MessageSquarePlus className="w-4 h-4 shrink-0 text-fuchsia-400" strokeWidth={2.2} />
            <span>Anotación</span>
          </button>

          <div className="w-px h-5 bg-white/35 mx-0.5 shadow-[0_1px_2px_rgba(0,0,0,0.9)]" />

          <button
            type="button"
            onClick={() => setRefPlaneEnabled((v) => !v)}
            className={`px-2 py-1 rounded-lg text-[10px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)] [text-shadow:0_1px_3px_rgba(0,0,0,0.95),0_0_8px_rgba(0,0,0,0.85)] ${
              refPlaneEnabled
                ? 'bg-sky-500/35 text-sky-100 border border-sky-300/80 backdrop-blur-[2px]'
                : 'text-white/95 hover:text-sky-200 hover:bg-white/15 border border-transparent'
            }`}
            title="Mostrar plano horizontal de rasante / nivel de agua"
          >
            <Waves className="w-4 h-4 shrink-0 text-sky-400" strokeWidth={2.2} />
            <span className="hidden md:inline">Plano Z</span>
          </button>

          <button
            type="button"
            onClick={resetCameraView}
            className="p-1.5 rounded-lg text-violet-400 hover:text-violet-200 hover:bg-white/15 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]"
            title="Restablecer encuadre 3D"
          >
            <RotateCcw className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>

          <button
            type="button"
            onClick={captureScreenshotPng}
            className="p-1.5 rounded-lg text-rose-400 hover:text-rose-200 hover:bg-white/15 transition cursor-pointer drop-shadow-[0_1px_3px_rgba(0,0,0,0.95)]"
            title="Descargar captura PNG Ultra-HD (4K) del visor 3D"
          >
            <Download className="w-[18px] h-[18px]" strokeWidth={2.2} />
          </button>
        </div>

        {refPlaneEnabled && (
          <div className="pointer-events-auto bg-[#0b0f17]/94 border border-sky-500/40 rounded-xl px-3 py-2 flex items-center gap-2.5 shadow-lg">
            <Waves className="w-3.5 h-3.5 text-sky-400 shrink-0" />
            <span className="text-[10px] font-semibold text-sky-200 whitespace-nowrap">
              Cota Plano:
            </span>
            <input
              type="range"
              min={zMinM}
              max={zMaxM}
              step={zMaxM - zMinM > 150 ? 1 : zMaxM - zMinM > 15 ? 0.5 : 0.1}
              value={Math.max(zMinM, Math.min(zMaxM, refPlaneElevM))}
              onChange={(e) => setRefPlaneElevM(parseFloat(e.target.value))}
              className="w-28 accent-sky-400 cursor-pointer"
            />
            <span className="font-mono text-[10px] text-sky-300 w-16 text-right">
              {formatEsNumber(Math.max(zMinM, Math.min(zMaxM, refPlaneElevM)), 1)} m
            </span>
          </div>
        )}

        {renderMode === 'hipsometria' && (
          <div className="pointer-events-auto bg-[#0b0f17]/92 border border-gray-800 rounded-xl px-3 py-2 flex items-center gap-3 shadow-lg">
            <span className="text-[10px] font-semibold uppercase text-gray-400">Cota Z</span>
            <div className="flex items-center gap-1.5">
              <span className="text-[10px] font-mono text-blue-300">{formatElevM(zMinM)}m</span>
              <div
                className="w-28 h-2.5 rounded"
                style={{
                  background: `linear-gradient(to right, ${[...ELEVATION_STOPS]
                    .reverse()
                    .map((s) => s.color)
                    .join(', ')})`,
                }}
              />
              <span className="text-[10px] font-mono text-slate-100">{formatElevM(zMaxM)}m</span>
            </div>
          </div>
        )}
      </div>

      {/* ERGONOMIC COLLAPSIBLE BOTTOM DOCK */}
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-1.5 w-[95%] max-w-[880px] pointer-events-none">
        <button
          type="button"
          onClick={() => setDockOpen((v) => !v)}
          className="pointer-events-auto px-3 py-1 rounded-lg bg-[#0b0f17]/95 hover:bg-gray-900 border border-gray-700 text-[11px] font-semibold text-gray-300 hover:text-white inline-flex items-center gap-1.5 shadow-lg cursor-pointer"
          title="Atajo de teclado: H"
        >
          {dockOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          <span>{dockOpen ? 'Ocultar Controles' : 'Mostrar Controles 3D'}</span>
        </button>

        {dockOpen && (
          <div className="pointer-events-auto w-full bg-[#0b0f17]/95 border border-gray-800 rounded-2xl p-2.5 shadow-2xl space-y-2.5">
            {/* Row 1: 5 Render Modes */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-semibold uppercase text-gray-500 mr-1 inline-flex items-center gap-1">
                  <Layers className="w-3 h-3" /> Modo:
                </span>
                {(
                  [
                    { id: 'ortofoto', label: 'Ortofoto RGB' },
                    { id: 'hipsometria', label: 'Hipsometría Z' },
                    { id: 'curvas', label: 'Curvas 3D' },
                    { id: 'nube', label: 'Nube de Puntos' },
                    { id: 'tin', label: 'Malla TIN' },
                    { id: 'dxf', label: 'DXF Acopios 3D' },
                  ] as Array<{ id: RenderMode3D; label: string }>
                ).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setRenderMode(m.id)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition cursor-pointer ${
                      renderMode === m.id
                        ? m.id === 'dxf'
                          ? 'bg-cyan-600 text-white shadow'
                          : 'bg-blue-600 text-white shadow'
                        : 'bg-[#111827] text-gray-300 hover:text-white border border-gray-800'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              {/* Camera Presets */}
              <div className="flex flex-wrap items-center gap-1">
                <span className="text-[10px] font-semibold uppercase text-gray-500 mr-1 inline-flex items-center gap-1">
                  <Camera className="w-3 h-3" /> Cámara:
                </span>
                {(
                  [
                    { id: 'nadir', label: 'Cenital' },
                    { id: 'oblique', label: 'Oblicua 45°' },
                    { id: 'north', label: 'Perfil Norte' },
                    { id: 'east', label: 'Perfil Este' },
                  ] as Array<{ id: CameraPresetId; label: string }>
                ).map((cam) => (
                  <button
                    key={cam.id}
                    type="button"
                    onClick={() => applyCameraPreset(cam.id)}
                    className={`px-2 py-1 rounded-lg text-[11px] font-medium transition cursor-pointer ${
                      activePreset === cam.id
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'bg-[#111827] text-gray-400 hover:text-white border border-gray-800'
                    }`}
                  >
                    {cam.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Row 2: Vertical Exaggeration + Point Size + Flight Stockpiles Visibility */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1.5 border-t border-gray-800/80 text-[11px]">
              <div
                className={`grid grid-cols-1 gap-3 flex-1 min-w-[220px] ${
                  externalInfo?.kind === 'pointcloud' || renderMode === 'nube'
                    ? 'sm:grid-cols-2'
                    : 'sm:max-w-md'
                }`}
              >
                <label className="flex items-center gap-2 text-gray-300">
                  <Eye className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span className="whitespace-nowrap">Exageración Z:</span>
                  <input
                    type="range"
                    min="1"
                    max="2.5"
                    step="0.05"
                    value={exaggeration}
                    onChange={(e) => setExaggeration(parseFloat(e.target.value))}
                    className="flex-1 accent-emerald-500 cursor-pointer"
                  />
                  <span className="font-mono text-emerald-300 w-9 text-right">
                    {formatEsNumber(exaggeration, 2)}x
                  </span>
                </label>

                {(externalInfo?.kind === 'pointcloud' || renderMode === 'nube') && (
                  <label className="flex items-center gap-2 text-gray-300">
                    <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shrink-0" />
                    <span className="whitespace-nowrap">Grosor Punto:</span>
                    <input
                      type="range"
                      min="0.1"
                      max="6"
                      step="0.05"
                      value={pointSize}
                      onChange={(e) => setPointSize(parseFloat(e.target.value))}
                      className="flex-1 accent-cyan-500 cursor-pointer"
                    />
                    <span className="font-mono text-cyan-300 w-10 text-right">
                      {formatEsNumber(pointSize, 2)}
                    </span>
                  </label>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                {contourDxf && (
                  <button
                    type="button"
                    onClick={toggleDxfContours}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                      showDxfContours || renderMode === 'curvas'
                        ? 'bg-amber-500/20 hover:bg-amber-500/30 text-amber-200 border-amber-500/45'
                        : 'bg-[#111827] hover:bg-gray-800 text-gray-400 hover:text-white border-gray-700'
                    }`}
                    title={`Mostrar u ocultar curvas de nivel DXF (${contourDxf.fileName}) sobre el modelo 3D`}
                  >
                    {showDxfContours || renderMode === 'curvas' ? (
                      <Eye className="w-3.5 h-3.5" />
                    ) : (
                      <EyeOff className="w-3.5 h-3.5" />
                    )}
                    <span>Curvado DXF ({formatEsInt(contourDxf.polylines.length)})</span>
                  </button>
                )}

                {dxfOverlay && (
                  <>
                    {renderMode !== 'dxf' && (
                      <button
                        type="button"
                        onClick={toggleDxfOverlay}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                          showDxfOverlay
                            ? 'bg-cyan-500/20 hover:bg-cyan-500/30 text-cyan-200 border-cyan-500/45'
                            : 'bg-[#111827] hover:bg-gray-800 text-gray-400 hover:text-white border-gray-700'
                        }`}
                        title={`Mostrar u ocultar Acopio 3D superpuesto (${dxfOverlay.polygons.filter((p) => p.visible !== false).length})`}
                      >
                        {showDxfOverlay ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
                        <span>Acopio 3D</span>
                      </button>
                    )}
                    {(renderMode === 'dxf' || showDxfOverlay) && (
                      <label className="inline-flex items-center gap-1.5 text-[11px] text-cyan-200 bg-[#111827] border border-gray-800 rounded-lg px-2 py-1">
                        <span className="text-[10px] text-gray-400">Opacidad DXF</span>
                        <input
                          type="range"
                          min="0.15"
                          max="0.9"
                          step="0.05"
                          value={dxfOpacity}
                          onChange={(e) => changeDxfOpacity(parseFloat(e.target.value))}
                          className="w-16 accent-cyan-500 cursor-pointer"
                        />
                      </label>
                    )}
                  </>
                )}

              </div>
            </div>
          </div>
        )}
      </div>

      {/* BOTTOM-LEFT LIVE XYZ COORDINATE READOUT */}
      {cursorCoords && (
        <div className="hidden md:flex absolute bottom-3 left-3 z-20 pointer-events-none bg-[#0b0f17]/90 border border-gray-800 rounded-lg px-2.5 py-1 text-[10px] font-mono text-gray-300 items-center gap-2 shadow">
          <span>E: {formatEsNumber(cursorCoords.x, 1)} m</span>
          <span>N: {formatEsNumber(cursorCoords.z, 1)} m</span>
          <span className="text-cyan-300 font-semibold">Z: {formatEsNumber(cursorCoords.elevM, 2)} m</span>
        </div>
      )}

      {/* BOTTOM-RIGHT OVERLAY: Fullscreen Toggle */}
      <button
        type="button"
        onClick={() => void toggleFullscreen()}
        className={`absolute bottom-3 right-3 z-30 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold inline-flex items-center gap-1.5 shadow-lg transition cursor-pointer ${
          isFullscreen
            ? 'bg-blue-600 text-white border border-blue-400/50'
            : 'bg-[#0b0f17]/95 text-gray-200 hover:text-white hover:bg-gray-900 border border-gray-700'
        }`}
        title={isFullscreen ? 'Salir de pantalla completa (F)' : 'Pantalla completa (F)'}
      >
        {isFullscreen ? (
          <>
            <Minimize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Salir</span>
          </>
        ) : (
          <>
            <Maximize2 className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Pantalla completa</span>
          </>
        )}
      </button>

      {/* TOP-CENTER ACTIVE HINT: Drawing 3D Tools or Custom Profile */}
      {drawTool !== 'orbit' ? (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-[#0b0f17]/95 border border-emerald-500/50 rounded-xl px-3 py-1.5 text-[11px] text-gray-200 font-medium flex flex-wrap items-center gap-2 shadow-lg max-w-[92%]">
          {drawTool === 'line' ? (
            <>
              <Minus className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span>
                {activeDrawPoints.length === 0
                  ? 'Recta 3D: haz clic en el punto inicial sobre el modelo (arrastrar = rotar)'
                  : 'Recta 3D: haz clic en el punto final para medir distancia y pendiente'}
              </span>
            </>
          ) : drawTool === 'pin' ? (
            <>
              <MapPin className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>Pin de Cota: haz clic sobre cualquier punto del modelo para marcar su cota Z y ponerle nombre</span>
            </>
          ) : drawTool === 'annotation' ? (
            <>
              <MessageSquarePlus className="w-3.5 h-3.5 text-fuchsia-400 shrink-0" />
              <span>Anotación 3D: haz clic sobre cualquier punto del modelo para dibujar una anotación</span>
            </>
          ) : drawTool === 'zone' ? (
            <>
              <Pentagon className="w-3.5 h-3.5 text-lime-400 shrink-0" />
              <span
                className="w-2.5 h-2.5 rounded-full border border-white/40 shrink-0"
                style={{ backgroundColor: drawColor }}
                title={`Color activo: ${drawColor}`}
              />
              <span>
                {activeDrawPoints.length < 3
                  ? `Polígono 3D (${activeDrawPoints.length} pts): haz clic sobre el modelo para trazar vértices`
                  : `Polígono 3D (${activeDrawPoints.length} pts): doble clic, Enter o clic en el 1.º punto para cerrar y nombrar`}
              </span>
            </>
          ) : (
            <>
              <Boxes className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span
                className="w-2.5 h-2.5 rounded-full border border-white/40 shrink-0"
                style={{ backgroundColor: drawColor }}
                title={`Color activo: ${drawColor}`}
              />
              <span className="text-cyan-300 font-semibold text-[10px]">{drawMaterial}</span>
              <span>
                {activeDrawPoints.length < 3
                  ? `· Volumen Acopio (${activeDrawPoints.length} pts): haz clic rodeando la base del acopio`
                  : `· Volumen Acopio (${activeDrawPoints.length} pts): doble clic o clic en el 1.º punto para calcular`}
              </span>
            </>
          )}

          {activeDrawPoints.length > 0 && (
            <button
              type="button"
              onClick={() => setActiveDrawPoints((prev) => prev.slice(0, -1))}
              className="px-1.5 py-0.5 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 text-[10px] inline-flex items-center gap-1 cursor-pointer"
              title="Deshacer último vértice (Backspace)"
            >
              <Undo2 className="w-3 h-3" />
              <span>Deshacer</span>
            </button>
          )}

          {drawTool === 'polygon' && activeDrawPoints.length >= 3 && (
            <button
              type="button"
              onClick={() => commitDrawnShape('polygon', activeDrawPoints, 'stockpile')}
              className="px-2 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              title="Cerrar perímetro y calcular volumen del acopio (Enter)"
            >
              <Check className="w-3 h-3" />
              <span>Calcular Volumen</span>
            </button>
          )}

          {drawTool === 'zone' && activeDrawPoints.length >= 3 && (
            <button
              type="button"
              onClick={() => commitDrawnShape('polygon', activeDrawPoints, 'zone')}
              className="px-2 py-0.5 rounded bg-lime-500 hover:bg-lime-400 text-slate-950 text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer"
              title="Cerrar polígono 3D para colorearlo y añadir nombre/anotaciones (Enter)"
            >
              <Check className="w-3 h-3" />
              <span>Cerrar Polígono</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setActiveDrawPoints([]);
              previewDrawPointRef.current = null;
              setDrawTool('orbit');
            }}
            className="px-1.5 py-0.5 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 border border-rose-500/40 text-[10px] cursor-pointer"
          >
            Salir
          </button>
        </div>
      ) : (
        profileMode === 'custom' &&
        showProfileIn3D && (
          <div className="absolute top-3 left-1/2 -translate-x-1/2 z-20 bg-[#0b0f17]/95 border border-rose-500/50 rounded-lg px-3 py-1.5 text-[11px] text-rose-300 font-medium flex items-center gap-2 shadow-lg">
            <Crosshair className="w-3.5 h-3.5" />
            <span>
              {customPts.length === 0
                ? 'Haz clic en el punto inicial sobre el relieve 3D'
                : customPts.length === 1
                ? 'Haz clic en el punto final para generar el corte'
                : 'Corte personalizado activo (clic en el relieve para trazar otro)'}
            </span>
          </div>
        )
      )}

      {/* FLOATING 3D PIN COTA & POINT ANNOTATION COMPOSER */}
      {(() => {
        if (!editingAnnotationId) return null;
        const activePin = drawnPins.find((p) => p.id === editingAnnotationId);
        if (!activePin) return null;
        const isAnnotation = activePin.kind === 'annotation';
        const pinCotaZ = baseYToViewerZ(
          activePin.point.baseY,
          Boolean(external3DSource),
          externalHeightSpan,
          zMinM,
          zMaxM
        );
        const updateActivePin = (patch: Partial<DrawnPin3D>) => {
          setDrawnPins((prev) =>
            prev.map((p) => (p.id === activePin.id ? { ...p, ...patch } : p))
          );
        };
        const swatchColors = ['#e879f9', '#f43f5e', '#f59e0b', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#facc15'];

        return (
          <div
            className={`absolute top-14 left-1/2 -translate-x-1/2 z-30 w-[300px] sm:w-[340px] bg-[#0b0f17]/96 border rounded-2xl p-3 shadow-2xl space-y-2.5 ${
              isAnnotation ? 'border-fuchsia-500/50' : 'border-amber-500/55'
            }`}
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                {isAnnotation ? (
                  <MessageSquarePlus className="w-4 h-4 text-fuchsia-400 shrink-0" />
                ) : (
                  <MapPin className="w-4 h-4 text-amber-400 shrink-0" />
                )}
                <span className="text-xs font-bold text-white truncate">
                  {isAnnotation ? 'Anotación en punto 3D' : 'Pin de Cota 3D'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingAnnotationId(null)}
                className="text-gray-400 hover:text-white p-0.5 rounded cursor-pointer"
                title="Cerrar editor"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="text-[10px] font-mono text-cyan-300 bg-[#111827] border border-gray-800 rounded-lg px-2 py-1 flex items-center justify-between">
              <span>Z: {formatEsNumber(pinCotaZ, 2)} m</span>
              <span className="text-gray-400">
                E {formatEsNumber(activePin.point.x * metersPerUnitRef.current, 1)} · N{' '}
                {formatEsNumber(activePin.point.z * metersPerUnitRef.current, 1)}
              </span>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] font-semibold text-gray-400">
                {isAnnotation ? 'Título de la anotación' : 'Nombre del pin (visible en el modelo 3D)'}
              </span>
              <input
                type="text"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                value={activePin.label}
                onChange={(e) => updateActivePin({ label: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') setEditingAnnotationId(null);
                }}
                placeholder={
                  isAnnotation
                    ? 'Ej: Talud sur / Acceso maquinaria'
                    : 'Ej: Banco Norte / Vértice V-1'
                }
                className={`w-full bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none ${
                  isAnnotation ? 'focus:border-fuchsia-400' : 'focus:border-amber-400'
                }`}
              />
            </label>

            {isAnnotation && (
              <label className="block space-y-1">
                <span className="text-[10px] font-semibold text-gray-400">
                  Nota / observación (opcional)
                </span>
                <textarea
                  rows={2}
                  value={activePin.note || ''}
                  onChange={(e) => updateActivePin({ note: e.target.value })}
                  placeholder="Escribe un comentario visible sobre el modelo 3D..."
                  className="w-full bg-[#111827] border border-gray-700 focus:border-fuchsia-400 rounded-lg px-2.5 py-1.5 text-[11px] text-gray-100 outline-none resize-none"
                />
              </label>
            )}

            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-semibold text-gray-400">Color:</span>
              <div className="flex items-center gap-1.5">
                {swatchColors.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => updateActivePin({ color: hex })}
                    className={`w-4 h-4 rounded-full border transition cursor-pointer ${
                      activePin.color.toLowerCase() === hex.toLowerCase()
                        ? 'border-white scale-115 ring-2 ring-white/40'
                        : 'border-gray-700 hover:scale-110'
                    }`}
                    style={{ backgroundColor: hex }}
                    title={`Color ${hex}`}
                  />
                ))}
                <input
                  type="color"
                  value={activePin.color}
                  onChange={(e) => updateActivePin({ color: e.target.value })}
                  title="Elegir cualquier color"
                  className="w-5 h-5 rounded bg-transparent border border-gray-700 cursor-pointer p-0 shrink-0"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-800/80">
              <button
                type="button"
                onClick={() => {
                  setDrawnPins((prev) => prev.filter((p) => p.id !== activePin.id));
                  setEditingAnnotationId(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Eliminar</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingAnnotationId(null)}
                className={`px-3 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shadow cursor-pointer ${
                  isAnnotation
                    ? 'bg-fuchsia-600 hover:bg-fuchsia-500 text-white'
                    : 'bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                <span>Guardar</span>
              </button>
            </div>
          </div>
        );
      })()}

      {/* FLOATING 3D POLYGON (ZONE) COMPOSER */}
      {(() => {
        if (!editingZonePolygonId) return null;
        const activeZone = drawnShapes.find(
          (s) => s.id === editingZonePolygonId && s.type === 'polygon' && s.polygonKind === 'zone'
        );
        if (!activeZone) return null;
        const areaText =
          activeZone.area2DM2 >= 10000
            ? `${formatEsNumber(activeZone.area2DM2 / 10000, 2)} ha`
            : `${formatEsInt(activeZone.area2DM2)} m²`;

        return (
          <div className="absolute top-14 left-1/2 -translate-x-1/2 z-30 w-[310px] sm:w-[360px] bg-[#0b0f17]/96 border border-lime-400/55 rounded-2xl p-3 shadow-2xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 min-w-0">
                <Pentagon className="w-4 h-4 text-lime-400 shrink-0" />
                <span className="text-xs font-bold text-white truncate">
                  Polígono 3D sobre el modelo
                </span>
              </div>
              <button
                type="button"
                onClick={() => setEditingZonePolygonId(null)}
                className="text-gray-400 hover:text-white p-0.5 rounded cursor-pointer"
                title="Cerrar editor"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="text-[10px] font-mono text-cyan-300 bg-[#111827] border border-gray-800 rounded-lg px-2 py-1 flex items-center justify-between">
              <span>Área: {areaText}</span>
              <span className="text-gray-400">
                Perím.: {formatEsNumber(activeZone.length3DM, 1)} m · {activeZone.points.length} vért.
              </span>
            </div>

            <label className="block space-y-1">
              <span className="text-[10px] font-semibold text-gray-400">
                Nombre del polígono (visible en el modelo 3D)
              </span>
              <input
                type="text"
                autoFocus
                onFocus={(e) => e.currentTarget.select()}
                value={activeZone.label}
                onChange={(e) => updateShape(activeZone.id, { label: e.target.value })}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === 'Escape') setEditingZonePolygonId(null);
                }}
                placeholder="Ej: Zona de voladura / Frente Este"
                className="w-full bg-[#111827] border border-gray-700 focus:border-lime-400 rounded-lg px-2.5 py-1.5 text-xs text-white outline-none"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[10px] font-semibold text-gray-400">
                Anotación / observaciones (visible en el modelo 3D)
              </span>
              <textarea
                rows={2}
                value={activeZone.note || ''}
                onChange={(e) => updateShape(activeZone.id, { note: e.target.value })}
                placeholder="Añade una anotación o descripción del polígono..."
                className="w-full bg-[#111827] border border-gray-700 focus:border-lime-400 rounded-lg px-2.5 py-1.5 text-[11px] text-gray-100 outline-none resize-none"
              />
            </label>

            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-semibold text-gray-400">Color del polígono:</span>
                <div className="flex items-center gap-1.5">
                  {POLYGON_COLOR_PRESETS.map((preset) => (
                    <button
                      key={preset.hex}
                      type="button"
                      onClick={() => updateShape(activeZone.id, { color: preset.hex })}
                      title={`Color ${preset.name}`}
                      className={`w-4 h-4 rounded-full border transition cursor-pointer ${
                        activeZone.color.toLowerCase() === preset.hex.toLowerCase()
                          ? 'border-white scale-115 ring-2 ring-white/40'
                          : 'border-gray-700 hover:scale-110'
                      }`}
                      style={{ backgroundColor: preset.hex }}
                    />
                  ))}
                  <input
                    type="color"
                    value={activeZone.color}
                    onChange={(e) => updateShape(activeZone.id, { color: e.target.value })}
                    title="Elegir cualquier color"
                    className="w-5 h-5 rounded bg-transparent border border-gray-700 cursor-pointer p-0 shrink-0"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between gap-2 text-[10px] text-gray-300">
                <span className="text-gray-400 font-semibold">Opacidad del relleno:</span>
                <div className="flex items-center gap-2">
                  <input
                    type="range"
                    min="0.15"
                    max="0.85"
                    step="0.05"
                    value={activeZone.opacity}
                    onChange={(e) =>
                      updateShape(activeZone.id, { opacity: parseFloat(e.target.value) })
                    }
                    className="w-28 accent-lime-400 cursor-pointer"
                  />
                  <span className="font-mono text-lime-300 w-8 text-right">
                    {Math.round(activeZone.opacity * 100)}%
                  </span>
                </div>
              </label>

              <label className="inline-flex items-center gap-1.5 text-[10px] text-gray-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={activeZone.showLabel3D !== false}
                  onChange={(e) =>
                    updateShape(activeZone.id, { showLabel3D: e.target.checked })
                  }
                  className="accent-lime-400 cursor-pointer"
                />
                <span>Mostrar nombre y anotación sobre el modelo 3D</span>
              </label>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-800/80">
              <button
                type="button"
                onClick={() => {
                  setDrawnShapes((prev) => prev.filter((s) => s.id !== activeZone.id));
                  setEditingZonePolygonId(null);
                }}
                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300 border border-rose-500/40 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" />
                <span>Eliminar</span>
              </button>
              <button
                type="button"
                onClick={() => setEditingZonePolygonId(null)}
                className="px-3 py-1 rounded-lg bg-lime-500 hover:bg-lime-400 text-slate-950 text-[11px] font-bold inline-flex items-center gap-1 shadow cursor-pointer"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Guardar</span>
              </button>
            </div>
          </div>
        );
      })()}
      </div>

      {/* Transverse Topographic Profile Card (minimized at bottom by default, expandable in normal & fullscreen) */}
      <div
        className={`${
          isFullscreen
            ? `gis-canvas-surface bg-[#0f172a]/95 border border-gray-800 rounded-xl shrink-0 ${
                showProfilePanel ? 'p-3 h-[225px] sm:h-[250px]' : 'px-3 py-2'
              }`
            : `glass-panel border border-gray-800 rounded-2xl shrink-0 ${
                showProfilePanel ? 'p-3.5 sm:p-4 h-[305.333px]' : 'px-3.5 py-2.5'
              }`
        } shadow-lg flex flex-col transition-all`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() =>
              setShowProfilePanel((v) => {
                const next = !v;
                if (next) setShowProfileIn3D(true);
                return next;
              })
            }
            className="flex items-center gap-2 min-w-0 text-left group cursor-pointer"
            title={showProfilePanel ? 'Minimizar sección de perfiles' : 'Desplegar sección de perfiles'}
            aria-expanded={showProfilePanel}
          >
            <div className="w-7 h-7 rounded-lg bg-rose-500/15 border border-rose-500/35 flex items-center justify-center shrink-0 group-hover:bg-rose-500/25 transition">
              <Ruler className="w-3.5 h-3.5 text-rose-400" />
            </div>
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold text-white truncate flex items-center gap-2">
                <span className="truncate">{activeProfileSegment.label}</span>
                {!showProfilePanel && (
                  <span className="text-[10px] font-medium text-rose-300/90 hidden sm:inline">
                    · Minimizado
                  </span>
                )}
              </div>
              <div className="text-[11px] font-mono text-gray-400">
                Longitud: {formatEsInt(profileChartData.maxD)} m · Z mín {formatEsNumber(profileChartData.minElev, 1)} m · Z máx{' '}
                {formatEsNumber(profileChartData.maxElev, 1)} m · ΔZ {formatEsNumber(profileChartData.deltaZ, 1)} m
              </div>
            </div>
          </button>

          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => setShowProfileIn3D((v) => !v)}
              className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer ${
                showProfileIn3D
                  ? 'bg-rose-500/20 text-rose-200 border border-rose-500/50 hover:bg-rose-500/30'
                  : 'bg-gray-800 text-gray-400 hover:text-white border border-gray-700'
              }`}
              title={
                showProfileIn3D
                  ? 'Ocultar la línea del perfil sobre el modelo 3D'
                  : 'Mostrar la línea del perfil sobre el modelo 3D'
              }
            >
              {showProfileIn3D ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
              <span>{showProfileIn3D ? 'Perfil en 3D' : 'Perfil oculto'}</span>
            </button>

            <div className="h-5 w-px bg-gray-800 mx-0.5 hidden sm:block" />

            <div className="flex items-center gap-1">
              {(['A', 'B', 'custom'] as ProfilePresetId[]).map((pid) => (
                <button
                  key={pid}
                  type="button"
                  onClick={() => {
                    setProfileMode(pid);
                    setShowProfilePanel(true);
                    setShowProfileIn3D(true);
                    if (pid === 'custom') {
                      setCustomPts([]);
                      setDrawTool('orbit');
                      setActiveDrawPoints([]);
                      previewDrawPointRef.current = null;
                    }
                  }}
                  className={`px-2 py-1 rounded-lg text-[11px] font-mono font-bold transition cursor-pointer ${
                    profileMode === pid
                      ? 'bg-rose-500/25 text-rose-300 border border-rose-500/50'
                      : 'bg-gray-800 text-gray-400 hover:text-white border border-gray-700'
                  }`}
                >
                  {pid === 'A' ? "A-A'" : pid === 'B' ? "B-B'" : 'Libre'}
                </button>
              ))}
            </div>

            <div className="h-5 w-px bg-gray-800 mx-0.5 hidden sm:block" />

              <button
                type="button"
                onClick={() =>
                  exportProfile2DDxf(profileSamples, {
                    profileLabel:
                      profileMode === 'custom' && customPts.length < 2
                        ? "Perfil A-A' (Oeste-Este)"
                        : activeProfileSegment.label,
                    quarryName: external3DSource?.label || quarry?.name || 'Explotacion',
                    flightCode: activeFlight?.flightCode,
                    flightDate: activeFlight ? formatDateEu(activeFlight.surveyDate) : undefined,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-200 border border-rose-500/40 text-[11px] font-mono font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                title="Descargar perfil topográfico 2D en AutoCAD DXF (escala 1:1 en metros, rejilla y guitarra de cotas)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>DXF 2D</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  exportProfile3DDxf(profileSamples, {
                    profileLabel:
                      profileMode === 'custom' && customPts.length < 2
                        ? "Perfil A-A' (Oeste-Este)"
                        : activeProfileSegment.label,
                    quarryName: external3DSource?.label || quarry?.name || 'Explotacion',
                    flightCode: activeFlight?.flightCode,
                    flightDate: activeFlight ? formatDateEu(activeFlight.surveyDate) : undefined,
                  })
                }
                className="px-2.5 py-1 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-200 border border-cyan-500/40 text-[11px] font-mono font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                title="Descargar polilínea 3D georreferenciada en coordenadas UTM (AutoCAD / Civil 3D / QGIS)"
              >
                <Download className="w-3.5 h-3.5" />
                <span>DXF 3D (UTM)</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  setShowProfilePanel((v) => {
                    const next = !v;
                    if (next) setShowProfileIn3D(true);
                    return next;
                  })
                }
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 border transition cursor-pointer ${
                  showProfilePanel
                    ? 'text-gray-300 hover:text-white bg-gray-800/80 border-gray-700 hover:border-gray-600'
                    : 'bg-rose-500/20 hover:bg-rose-500/30 text-rose-200 border-rose-500/45'
                }`}
                title={showProfilePanel ? 'Minimizar perfil' : 'Mostrar gráfico de perfil'}
                aria-expanded={showProfilePanel}
              >
                <span>{showProfilePanel ? 'Minimizar' : 'Ver perfil'}</span>
                {showProfilePanel ? (
                  isFullscreen ? (
                    <ChevronDown className="w-3.5 h-3.5" />
                  ) : (
                    <ChevronUp className="w-3.5 h-3.5" />
                  )
                ) : isFullscreen ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>
          </div>

          {showProfilePanel && (
            <div className="gis-canvas-surface bg-[#0b0f17] border border-gray-800 rounded-xl p-3 mt-3 flex-1 min-h-0 flex flex-col gap-2">
              <div ref={profileChartHostRef} className="w-full flex-1 min-h-0">
                <svg
                  width="100%"
                  height="100%"
                  viewBox={`0 0 ${profileChartData.w} ${profileChartData.h}`}
                  className="block w-full h-full cursor-crosshair"
                  onMouseLeave={() => setHoverSampleIdx(null)}
                  onMouseMove={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    const relX = ((e.clientX - rect.left) / rect.width) * profileChartData.w;
                    const t = Math.max(
                      0,
                      Math.min(1, (relX - profileChartData.padL) / profileChartData.plotW)
                    );
                    const idx = Math.round(t * (profileSamples.length - 1));
                    setHoverSampleIdx(idx);
                  }}
                >
                <defs>
                  <linearGradient id="profileGrad3d" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#fb7185" stopOpacity="0.42" />
                    <stop offset="100%" stopColor="#fb7185" stopOpacity="0.03" />
                  </linearGradient>
                </defs>

                {/* Reference vertical distance grid */}
                {profileChartData.xTicks.map((tick) => (
                  <g key={tick.frac}>
                    {tick.frac > 0 && tick.frac < 1 && (
                      <line
                        x1={tick.x}
                        y1={profileChartData.padT}
                        x2={tick.x}
                        y2={profileChartData.padT + profileChartData.plotH}
                        stroke="#1f2937"
                        strokeDasharray="2 4"
                        strokeWidth={1}
                      />
                    )}
                    <text
                      x={tick.x}
                      y={profileChartData.h - 5}
                      textAnchor={tick.frac === 0 ? 'start' : tick.frac === 1 ? 'end' : 'middle'}
                      fill="#9ca3af"
                      fontSize="10"
                      fontFamily="monospace"
                    >
                      {formatEsInt(tick.distM)} m
                    </text>
                  </g>
                ))}

                {/* Reference horizontal elevation grid */}
                {profileChartData.gridLevels.map((lvl) => {
                  const yNorm = Math.max(
                    0,
                    Math.min(1, (lvl.value - zMinM) / Math.max(0.01, zMaxM - zMinM))
                  );
                  const y = profileChartData.padT + (1 - yNorm) * profileChartData.plotH;
                  return (
                    <g key={lvl.key}>
                      <line
                        x1={profileChartData.padL}
                        y1={y}
                        x2={profileChartData.w - profileChartData.padR}
                        y2={y}
                        stroke="#1f2937"
                        strokeDasharray="3 3"
                        strokeWidth={1}
                      />
                      <text
                        x={profileChartData.padL - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fill="#9ca3af"
                        fontSize="10"
                        fontFamily="monospace"
                      >
                        {lvl.label}m
                      </text>
                    </g>
                  );
                })}

                <path d={profileChartData.areaD} fill="url(#profileGrad3d)" />
                <path d={profileChartData.lineD} fill="none" stroke="#fb7185" strokeWidth={2} />

                {/* Hover Crosshair */}
                {hoverSampleIdx !== null && profileChartData.pts[hoverSampleIdx] && (
                  <g>
                    <line
                      x1={profileChartData.pts[hoverSampleIdx].x}
                      y1={profileChartData.padT}
                      x2={profileChartData.pts[hoverSampleIdx].x}
                      y2={profileChartData.padT + profileChartData.plotH}
                      stroke="#f8fafc"
                      strokeWidth={1.1}
                      strokeDasharray="3 3"
                    />
                    <circle
                      cx={profileChartData.pts[hoverSampleIdx].x}
                      cy={profileChartData.pts[hoverSampleIdx].y}
                      r={4}
                      fill="#fb7185"
                      stroke="#ffffff"
                      strokeWidth={1.5}
                    />
                  </g>
                )}
                </svg>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono text-gray-300 px-1 pt-1.5 border-t border-gray-800/80 shrink-0">
                {hoveredSample ? (
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      Dist: <strong className="text-white">{formatEsNumber(hoveredSample.distanceM, 1)} m</strong>
                    </span>
                    <span className="text-rose-300 font-bold">
                      Cota Z: {formatEsNumber(hoveredSample.elevationM, 2)} m
                    </span>
                    <span className="text-gray-400">
                      UTM E {formatEsNumber(hoveredSample.easting, 1)} · N {formatEsNumber(hoveredSample.northing, 1)}
                    </span>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <span>
                      Longitud: <strong className="text-white">{formatEsInt(profileChartData.maxD)} m</strong>
                    </span>
                    <span>
                      Z mín: <strong className="text-white">{formatEsNumber(profileChartData.minElev, 1)} m</strong>
                    </span>
                    <span>
                      Z máx: <strong className="text-white">{formatEsNumber(profileChartData.maxElev, 1)} m</strong>
                    </span>
                    <span>
                      Desnivel ΔZ: <strong className="text-rose-300">{formatEsNumber(profileChartData.deltaZ, 1)} m</strong>
                    </span>
                  </div>
                )}
                <span className="text-[10px] font-sans text-gray-400">
                  Mueve el cursor sobre el perfil para inspeccionar cotas en el modelo 3D
                </span>
              </div>
          </div>
        )}
      </div>
    </div>
  );
};
