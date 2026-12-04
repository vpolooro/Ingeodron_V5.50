import React, { Suspense, lazy, useState, useEffect, useMemo, useRef } from 'react';
import {
  Plane,
  Boxes as CubesIcon,
  Layers,
  Download,
  Building,
  Users,
  Plus,
  Trash2,
  Edit,
  FileText,
  FileSpreadsheet,
  FileCode,
  Image as ImageIcon,
  CheckCircle,
  AlertCircle,
  LogOut,
  Sliders,
  X,
  Calendar,
  Clock,
  Package,
  Upload,
  Share2,
  Check,
  FolderOpen,
  Box,
  Sun,
  Moon,
  Camera,
  Loader2,
  Mail,
  MapPin,
  Copy,
  GitCompareArrows,
  Printer,
  Globe,
  PanelLeftClose,
  PanelLeftOpen,
  ChevronDown,
  MoreHorizontal,
} from 'lucide-react';
import { IngeodronLogo } from './components/IngeodronLogo.tsx';
import { LoginPage } from './components/LoginPage.tsx';
import { AppErrorBoundary } from './components/AppErrorBoundary.tsx';
import { ConfirmDialog } from './components/ConfirmDialog.tsx';
import { SortableTh } from './components/SortableTh.tsx';
import { MultiFlightSelect } from './components/MultiFlightSelect.tsx';
import { MultiZonePicker } from './components/MultiZonePicker.tsx';
import { MaterialDensitySelector } from './components/MaterialDensitySelector.tsx';
import { InlineCostCell } from './components/InlineCostCell.tsx';
import { buildZoneComparativeStockpiles } from './utils/stockpileComparison.ts';
import {
  saveAllClientMaterialCatalogs,
  saveClientMaterialDensityCatalog,
  saveMaterialDensityCatalog,
} from './utils/materialDensities.ts';
import { AppUser, Client, Quarry, Zone, Survey, Stockpile, Deliverable, FlightDxfOverlay, FlightZonePhoto } from './types.ts';
import type { PdfReportType } from './utils/pdfReportGenerator.ts';
import { localDataStore } from './utils/localDataStore.ts';
import { buildClientFolderName, buildFlightSubFolderName } from './utils/folderUtils.ts';
import { formatDateEu, parseDateTimestamp } from './utils/dateUtils.ts';
import { SortState, sortRowsBy, toggleSortState } from './utils/tableSortUtils.ts';
import { downloadDeliverableFile } from './utils/deliverableDownload.ts';
import {
  formatStockpileZonesLabel,
  formatSurveyZonesLabel,
  getStockpileZones,
  getSurveyZoneIds,
  getSurveyZones,
  isQuarrySingleZone,
  stockpileMatchesZoneIds,
  surveyHasZone,
  surveyIntersectsZones,
} from './utils/surveyZones.ts';
import { FlightPhotosFormSection } from './components/FlightPhotosFormSection.tsx';
import { ZonePhotoFormSection } from './components/ZonePhotoFormSection.tsx';
import { fetchServerFlightPhotos, syncFlightPhotosOnSave } from './utils/flightPhotoUtils.ts';
import {
  deleteZonePhotoServer,
  fetchServerZonePhotos,
  uploadZonePhoto,
} from './utils/zonePhotoUtils.ts';
import { normalizeFlightWebUrl } from './utils/urlUtils.ts';
import { QuarrySelect } from './components/QuarrySelect.tsx';
import { ClientSelect } from './components/ClientSelect.tsx';

const CopyStockpilesModal = lazy(() =>
  import('./components/CopyStockpilesModal.tsx').then((m) => ({ default: m.CopyStockpilesModal }))
);
const FlightWebViewer = lazy(() =>
  import('./components/FlightWebViewer.tsx').then((m) => ({ default: m.FlightWebViewer }))
);
const FlightPhotosModal = lazy(() =>
  import('./components/FlightPhotosModal.tsx').then((m) => ({ default: m.FlightPhotosModal }))
);
const ZonePhotoModal = lazy(() =>
  import('./components/ZonePhotoModal.tsx').then((m) => ({ default: m.ZonePhotoModal }))
);
const StockpilePhotoModal = lazy(() =>
  import('./components/StockpilePhotoModal.tsx').then((m) => ({ default: m.StockpilePhotoModal }))
);
const ClientsUsersAdminPanel = lazy(() =>
  import('./components/ClientsUsersAdminPanel.tsx').then((m) => ({ default: m.ClientsUsersAdminPanel }))
);
const ActiveFlightStockpilesChart = lazy(() =>
  import('./components/ActiveFlightStockpilesChart.tsx').then((m) => ({ default: m.ActiveFlightStockpilesChart }))
);
const CsvImportModal = lazy(() =>
  import('./components/CsvImportModal.tsx').then((m) => ({ default: m.CsvImportModal }))
);
const PdfMeasurementsImportModal = lazy(() =>
  import('./components/PdfMeasurementsImportModal.tsx').then((m) => ({ default: m.PdfMeasurementsImportModal }))
);
const PhotogrammetryWorkspace = lazy(() =>
  import('./components/PhotogrammetryWorkspace.tsx').then((m) => ({ default: m.PhotogrammetryWorkspace }))
);
const AdminParametersPanel = lazy(() =>
  import('./components/AdminParametersPanel.tsx').then((m) => ({ default: m.AdminParametersPanel }))
);
import {
  CsvImportMode,
  downloadFlightsCsvTemplate,
  downloadStockpilesCsvTemplate,
} from './utils/csvImportUtils.ts';
import { formatEsInt, formatEsNumber } from './utils/numberFormat.ts';
import {
  uploadStockpilePhoto,
  deleteStockpilePhotoServer,
  downloadStockpilePhoto,
  fetchServerStockpilePhotos,
  getAuthenticatedPhotoSrc,
  validateStockpilePhotoFile,
  buildRenamedStockpilePhotoFileName,
} from './utils/stockpilePhotoUtils.ts';
import { cleanupZoneStorage, cleanupFlightStorage } from './utils/storageCleanup.ts';
import { uploadDeliverableSmart } from './utils/deliverableUpload.ts';

function sortSurveysNewestFirst(list: Survey[]): Survey[] {
  return [...list].sort((a, b) => {
    const timeA = parseDateTimestamp(a.surveyDate);
    const timeB = parseDateTimestamp(b.surveyDate);
    const aValid = Number.isFinite(timeA);
    const bValid = Number.isFinite(timeB);
    if (aValid && bValid && timeA !== timeB) return timeB - timeA;
    if (aValid !== bValid) return aValid ? -1 : 1;
    return b.flightCode.localeCompare(a.flightCode, 'es', { numeric: true }) || b.id - a.id;
  });
}

interface InlineDensityCellProps {
  value: number;
  stockpileName: string;
  onCommit: (nextDensity: number) => void;
  compact?: boolean;
  textSizeClass?: string;
  align?: 'left' | 'center' | 'right';
  inputWidthClass?: string;
  hideUnit?: boolean;
}

function InlineDensityCell({
  value,
  stockpileName,
  onCommit,
  compact = false,
  textSizeClass,
  align = 'right',
  inputWidthClass,
  hideUnit = false,
}: InlineDensityCellProps) {
  const safeVal = Number.isFinite(value) && value >= 0.1 ? value : 1.68;
  const [draft, setDraft] = useState<string>(formatEsNumber(safeVal, 2));
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const skipBlurCommitRef = useRef<boolean>(false);

  const wrapperJustifyClass =
    align === 'center' ? 'justify-center' : align === 'left' ? 'justify-start' : 'justify-end';
  const inputAlignClass =
    align === 'center' ? 'text-center' : align === 'left' ? 'text-left' : 'text-right';
  const resolvedInputSizeClass = textSizeClass ?? (compact ? 'text-[11px]' : 'text-sm');
  const resolvedUnitSizeClass = textSizeClass ?? (compact ? 'text-[10px]' : 'text-xs');
  const resolvedWidthClass = inputWidthClass ?? (compact ? 'w-[56px]' : 'w-[72px]');

  useEffect(() => {
    if (!isFocused) {
      setDraft(formatEsNumber(safeVal, 2));
    }
  }, [safeVal, isFocused]);

  const commitValue = () => {
    const normalized = draft.replace(/\s+/g, '').replace(',', '.').trim();
    const parsed = parseFloat(normalized);
    if (!Number.isFinite(parsed) || parsed < 0.1 || parsed > 10) {
      setDraft(formatEsNumber(safeVal, 2));
      return;
    }
    const rounded = Math.round(parsed * 100) / 100;
    setDraft(formatEsNumber(rounded, 2));
    if (Math.abs(rounded - safeVal) >= 0.005) {
      onCommit(rounded);
    }
  };

  return (
    <div
      className={`inline-flex items-center ${wrapperJustifyClass} gap-1`}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="text"
        inputMode="decimal"
        aria-label={`Densidad de ${stockpileName} en t/m³`}
        title="Haz clic para modificar la densidad del material (Enter o salir para aplicar)"
        value={draft}
        onFocus={(e) => {
          skipBlurCommitRef.current = false;
          setIsFocused(true);
          e.currentTarget.select();
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setIsFocused(false);
          if (skipBlurCommitRef.current) {
            skipBlurCommitRef.current = false;
            return;
          }
          commitValue();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            skipBlurCommitRef.current = true;
            setIsFocused(false);
            setDraft(formatEsNumber(safeVal, 2));
            e.currentTarget.blur();
          }
        }}
        className={
          compact
            ? `inline-metric-input ${resolvedWidthClass} bg-[#0b0f17] border border-amber-500/35 hover:border-amber-400/80 focus:border-amber-400 focus:ring-1 focus:ring-amber-400/30 rounded px-1 py-0.5 ${inputAlignClass} font-mono text-amber-300 font-semibold ${resolvedInputSizeClass} outline-none transition`
            : `inline-metric-input ${resolvedWidthClass} bg-[#0b0f17] border border-amber-500/35 hover:border-amber-400/80 focus:border-amber-400 focus:ring-1 focus:ring-amber-400/30 rounded-md px-1.5 py-1 ${inputAlignClass} font-mono text-amber-300 font-semibold ${resolvedInputSizeClass} outline-none transition`
        }
      />
      {!hideUnit && (
        <span className={`${resolvedUnitSizeClass} font-mono text-amber-400/80`}>t/m³</span>
      )}
    </div>
  );
}

function getInitialSession(): AppUser | null {
  try {
    const raw = localStorage.getItem('ingeodron_session');
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppUser;
    if (!parsed || (!parsed.id && !parsed.username && !parsed.email)) return null;

    // Sync with live editable users store so admin changes (clientId, active status, role) take immediate effect
    const liveUsers = localDataStore.getUsers();
    const parsedEmail = (parsed.email || '').trim().toLowerCase();
    const parsedUsername = (parsed.username || '').trim().toLowerCase();
    const live = liveUsers.find(
      (u) =>
        (parsed.id != null && u.id === parsed.id) ||
        (Boolean(parsedUsername) && (u.username || '').trim().toLowerCase() === parsedUsername) ||
        (Boolean(parsedEmail) && (u.email || '').trim().toLowerCase() === parsedEmail)
    );
    if (live) {
      if (live.active === false) {
        localStorage.removeItem('ingeodron_session');
        return null;
      }
      const { password: _omitted, ...safeUser } = live;
      localStorage.setItem('ingeodron_session', JSON.stringify(safeUser));
      return safeUser;
    }
    return parsed;
  } catch {
    return null;
  }
}

function getAuthHeaders(customHeaders: Record<string, string> = {}): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('ingeodron_token') : null;
  const headers: Record<string, string> = { ...customHeaders };
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  return headers;
}

export default function App() {
  const initialDirectAccessToken = useMemo(() => {
    if (typeof window === 'undefined') return '';
    try {
      const params = new URLSearchParams(window.location.search);
      return (params.get('acceso') || '').trim();
    } catch {
      return '';
    }
  }, []);

  const initialSession = useMemo(
    () => (initialDirectAccessToken ? null : getInitialSession()),
    [initialDirectAccessToken]
  );

  // Session & Role state (defaults to LoginPage when no session exists)
  const [isLoggedIn, setIsLoggedIn] = useState<boolean>(Boolean(initialSession));
  const [isVerifyingDirectLink, setIsVerifyingDirectLink] = useState<boolean>(
    Boolean(initialDirectAccessToken)
  );
  const [directLinkError, setDirectLinkError] = useState<string>('');
  const [authenticatedRole, setAuthenticatedRole] = useState<'admin' | 'client'>(
    initialSession?.role === 'admin' ? 'admin' : 'client'
  );
  const [currentUserRole, setCurrentUserRole] = useState<'admin' | 'manager'>(
    initialSession?.role === 'admin' ? 'admin' : 'manager'
  );
  const [loggedUserId, setLoggedUserId] = useState<number | null>(initialSession?.id ?? null);
  const [loggedUsername, setLoggedUsername] = useState<string>(initialSession?.username || '');
  const [userEmail, setUserEmail] = useState<string>(initialSession?.email || '');
  const [loggedUserName, setLoggedUserName] = useState<string>(
    initialSession?.displayName || initialSession?.username || initialSession?.email || 'Usuario INGEODRON'
  );
  const [loggedClientId, setLoggedClientId] = useState<number | null>(
    initialSession?.role === 'admin' ? null : (initialSession?.clientId ?? null)
  );
  const [loggedUserDirectAccess, setLoggedUserDirectAccess] = useState<{
    directLinkActivatedAt?: string;
    directLinkValidityDays?: number | null;
    directLinkExpiresAt?: string | null;
  } | null>(() =>
    initialSession &&
    (initialSession.directLinkActivatedAt !== undefined ||
      initialSession.directLinkValidityDays !== undefined ||
      initialSession.directLinkExpiresAt !== undefined)
      ? {
          directLinkActivatedAt: initialSession.directLinkActivatedAt,
          directLinkValidityDays: initialSession.directLinkValidityDays,
          directLinkExpiresAt: initialSession.directLinkExpiresAt,
        }
      : null
  );
  const [adminSelectedClientId, setAdminSelectedClientId] = useState<number | 'all'>('all');

  // Navigation Tabs matching INGEODRON
  const [activeTab, setActiveTab] = useState<
    | 'tab-flights'
    | 'tab-dashboard'
    | 'tab-viewer3d'
    | 'tab-downloads'
    | 'tab-web-viewer'
    | 'tab-clients-admin'
    | 'tab-settings'
  >('tab-flights');
  const [selectedWebFlightId, setSelectedWebFlightId] = useState<number | null>(null);
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState<boolean>(() => {
    try {
      return localStorage.getItem('ingeodron_sidebar_collapsed') === 'true';
    } catch {
      return false;
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem('ingeodron_sidebar_collapsed', isSidebarCollapsed ? 'true' : 'false');
    } catch {
      // ignore storage failure
    }
  }, [isSidebarCollapsed]);

  // Light / Dark Theme preference (persisted)
  const [theme, setTheme] = useState<'dark' | 'light'>(() => {
    try {
      return localStorage.getItem('ingeodron_theme') === 'light' ? 'light' : 'dark';
    } catch {
      return 'dark';
    }
  });

  useEffect(() => {
    document.documentElement.classList.toggle('theme-light', theme === 'light');
    try {
      localStorage.setItem('ingeodron_theme', theme);
    } catch {
      // ignore storage failure
    }
  }, [theme]);

  // Database Entities
  const [clients, setClients] = useState<Client[]>([]);
  const [users, setUsers] = useState<AppUser[]>([]);
  const [quarries, setQuarries] = useState<Quarry[]>([]);
  const [selectedQuarryId, setSelectedQuarryId] = useState<number | 'all'>('all');
  const explicitAllQuarriesRef = useRef<boolean>(false);
  const [zones, setZones] = useState<Zone[]>([]);
  const [activeZone, setActiveZone] = useState<Zone | null>(null);
  const [surveys, setSurveys] = useState<Survey[]>([]);
  const [stockpiles, setStockpiles] = useState<Stockpile[]>([]);
  const [deliverables, setDeliverables] = useState<Deliverable[]>([]);
  const [flightDxfOverlays, setFlightDxfOverlays] = useState<FlightDxfOverlay[]>([]);
  const [adminSettingsSection, setAdminSettingsSection] = useState<'materials' | 'dxf' | 'backup'>('materials');

  // Active flight selection & Filters
  const [activeFlightId, setActiveFlightId] = useState<number | 'all' | 'multi'>(0);
  const [selectedHeaderFlightIds, setSelectedHeaderFlightIds] = useState<number[]>([]);
  const [selectedZoneFilterIds, setSelectedZoneFilterIds] = useState<number[]>([]);
  const [pdfReportType, setPdfReportType] = useState<PdfReportType>('simple');
  const [pdfIncludeDensity, setPdfIncludeDensity] = useState<boolean>(true);
  const [pdfIncludeCosts, setPdfIncludeCosts] = useState<boolean>(true);
  const [pdfZoneScopeMode, setPdfZoneScopeMode] = useState<'all' | 'single'>('all');
  const [pdfSingleZoneId, setPdfSingleZoneId] = useState<number>(0);
  const [showPdfZoneScopeModal, setShowPdfZoneScopeModal] = useState<boolean>(false);
  const [isGeneratingPdf, setIsGeneratingPdf] = useState<boolean>(false);

  // Modals state
  const [showZoneModal, setShowZoneModal] = useState<boolean>(false);
  const [showStockpileModal, setShowStockpileModal] = useState<boolean>(false);
  const [showAddFlightModal, setShowAddFlightModal] = useState<boolean>(false);
  const [showUploadDeliverableModal, setShowUploadDeliverableModal] = useState<boolean>(false);
  const [showWorkspaceCsvModal, setShowWorkspaceCsvModal] = useState<boolean>(false);
  const [workspaceCsvMode, setWorkspaceCsvMode] = useState<CsvImportMode>('flights');
  const [showPdfMeasurementsModal, setShowPdfMeasurementsModal] = useState<boolean>(false);
  const [showTrialNoticeModal, setShowTrialNoticeModal] = useState<boolean>(false);
  const trialNoticeShownRef = useRef<boolean>(false);
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
    details?: string[];
    confirmLabel?: string;
    variant?: 'danger' | 'warning';
    onConfirm: () => void | Promise<void>;
  }>({
    open: false,
    title: '',
    message: '',
    details: [],
    confirmLabel: 'Eliminar',
    variant: 'danger',
    onConfirm: () => { },
  });

  // Zone Create/Edit form state
  const [modalZoneData, setModalZoneData] = useState({
    id: 'new',
    quarryId: 0,
    name: '',
    code: '',
    status: 'active' as Zone['status'],
  });
  const [modalZoneExistingPhotoUrl, setModalZoneExistingPhotoUrl] = useState<string | undefined>(undefined);
  const [modalZoneExistingPhotoFileName, setModalZoneExistingPhotoFileName] = useState<string | undefined>(undefined);
  const [pendingZonePhotoFile, setPendingZonePhotoFile] = useState<File | null>(null);
  const [removeZonePhoto, setRemoveZonePhoto] = useState<boolean>(false);
  const [previewZonePhoto, setPreviewZonePhoto] = useState<Zone | null>(null);

  // Stockpile (Acopio) Create/Edit form state
  const [modalStockpileData, setModalStockpileData] = useState({
    id: 'new',
    surveyId: 1,
    zoneId: 0,
    zoneName: '',
    name: '',
    stockpileType: 'stockpile' as Stockpile['stockpileType'],
    baseElevationM: 115.0,
    areaM2: 2900,
    material: 'Grava 20/40',
    densidad: 1.68,
    costPerTonEur: '',
    relleno: 18000,
    desmonte: 0,
    notes: '',
    photoUrl: '',
    photoFileName: '',
  });
  const [pendingStockpilePhotoFile, setPendingStockpilePhotoFile] = useState<File | null>(null);
  const [pendingStockpilePhotoPreview, setPendingStockpilePhotoPreview] = useState<string>('');
  const [uploadingStockpilePhotoId, setUploadingStockpilePhotoId] = useState<number | null>(null);
  const [previewStockpilePhoto, setPreviewStockpilePhoto] = useState<Stockpile | null>(null);
  const [stockpilesTableViewMode, setStockpilesTableViewMode] = useState<'breakdown' | 'comparison'>('breakdown');
  const [copyStockpilesModal, setCopyStockpilesModal] = useState<{
    open: boolean;
    clientId?: number;
    zoneId?: number;
    sourceSurveyId?: number;
    stockpileId?: number;
  }>({ open: false });

  const [modalFlightData, setModalFlightData] = useState({
    id: 'new',
    zoneId: 1,
    zoneIds: [1] as number[],
    code: `VUE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
    date: new Date().toISOString().slice(0, 10),
    title: 'Misión Fotogramétrica Ordinaria',
    droneModel: 'DJI Matrice 4E RTK',
    operator: 'INGEDRON',
    fillVolumeM3: 42000,
    cutVolumeM3: 150,
    webUrl: '',
  });
  const [modalFlightExistingPhotoUrl, setModalFlightExistingPhotoUrl] = useState<string | undefined>(undefined);
  const [modalFlightExistingPhotoFileName, setModalFlightExistingPhotoFileName] = useState<string | undefined>(undefined);
  const [modalFlightExistingZonePhotos, setModalFlightExistingZonePhotos] = useState<Record<number, FlightZonePhoto>>({});
  const [pendingFlightGeneralFile, setPendingFlightGeneralFile] = useState<File | null>(null);
  const [removeFlightGeneralPhoto, setRemoveFlightGeneralPhoto] = useState<boolean>(false);
  const [pendingFlightZoneFiles, setPendingFlightZoneFiles] = useState<Record<number, File | null>>({});
  const [removedFlightZonePhotoIds, setRemovedFlightZonePhotoIds] = useState<Set<number>>(new Set());
  const [previewFlightPhotos, setPreviewFlightPhotos] = useState<{
    flight: Survey;
    focusZoneId?: number | null;
  } | null>(null);

  const [modalFlightStockpiles, setModalFlightStockpiles] = useState<
    Array<{
      name: string;
      code: string;
      material: string;
      densityTonM3: number;
      fillVolumeM3: number;
      cutVolumeM3: number;
    }>
  >([
    {
      name: 'Acopio Principal',
      code: 'ACO-01',
      material: 'Grava caliza 12/20',
      densityTonM3: 1.68,
      fillVolumeM3: 42000,
      cutVolumeM3: 150,
    },
  ]);

  const [selectedUploadFile, setSelectedUploadFile] = useState<File | null>(null);
  const [isUploadingDeliverable, setIsUploadingDeliverable] = useState<boolean>(false);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadStage, setUploadStage] = useState<'idle' | 'uploading' | 'verifying' | 'verified' | 'error'>('idle');
  const [uploadErrorMessage, setUploadErrorMessage] = useState<string>('');
  const [verifiedUploadNotice, setVerifiedUploadNotice] = useState<{
    id: number;
    fileName: string;
    title: string;
    fileSize: string;
    bytesStored: number;
    relativePath: string;
    overwritten: boolean;
  } | null>(null);
  const [copiedDeliverableId, setCopiedDeliverableId] = useState<number | null>(null);
  const [lastUploadedDeliverableId, setLastUploadedDeliverableId] = useState<number | null>(null);
  const [uploadConflictInfo, setUploadConflictInfo] = useState<{
    exists: boolean;
    fileName: string;
    relativePath: string;
  } | null>(null);
  const [modalUploadData, setModalUploadData] = useState({
    quarryId: 0,
    surveyId: 0,
    category: 'pdf_report',
    fileName: '',
    title: '',
    fileSize: '',
  });

  const [toast, setToast] = useState<{
    title: string;
    message: string;
    variant?: 'info' | 'success' | 'error';
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const [mobileMoreOpen, setMobileMoreOpen] = useState<boolean>(false);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (
    title: string,
    message: string,
    variant: 'info' | 'success' | 'error' = 'info',
    durationMs = 4200
  ) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToast({ title, message, variant });
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, durationMs);
  };

  // Table column sorting state
  const [flightsTableSort, setFlightsTableSort] = useState<SortState<string> | null>({
    key: 'surveyDate',
    direction: 'desc',
  });
  const [stockpilesTableSort, setStockpilesTableSort] = useState<SortState<string> | null>(null);
  const [collapsedDashboardZones, setCollapsedDashboardZones] = useState<Record<string, boolean>>({});

  // Multi-zone tables default to collapsed (true); single-zone view renders expanded inline
  const isDashboardZoneCollapsed = (zoneKey: string): boolean =>
    collapsedDashboardZones[zoneKey] ?? true;

  const toggleDashboardZoneCollapsed = (zoneKey: string) => {
    setCollapsedDashboardZones((prev) => ({
      ...prev,
      [zoneKey]: !(prev[zoneKey] ?? true),
    }));
  };

  const setAllDashboardZonesCollapsed = (zoneKeys: string[], collapsed: boolean) => {
    setCollapsedDashboardZones((prev) => {
      const next = { ...prev };
      zoneKeys.forEach((k) => {
        next[k] = collapsed;
      });
      return next;
    });
  };

  // Generate official PDF technical report strictly from the filtered & sorted data shown in the table
  const handleGenerateZonePdf = async (
    surveyA?: Survey,
    surveyB?: Survey,
    forceSingleActiveZone = false,
    reportTypeOverride?: PdfReportType,
    zoneIdsOverride?: number[],
    optionsOverride?: { includeDensity?: boolean; includeCosts?: boolean }
  ) => {
    if (!hasQuarryScope || tableFilteredSurveys.length === 0 || tableFilteredZones.length === 0) {
      showToast(
        'Informe PDF',
        'No hay datos visibles en la tabla según los filtros actuales para generar el informe PDF.'
      );
      return;
    }

    const singleZone =
      (activeZone && tableFilteredZones.find((z) => z.id === activeZone.id)) ||
      tableFilteredZones[0];
    const resolvedZones =
      zoneIdsOverride && zoneIdsOverride.length > 0
        ? tableFilteredZones.filter((z) => zoneIdsOverride.includes(z.id))
        : forceSingleActiveZone
          ? singleZone
            ? [singleZone]
            : []
          : tableFilteredZones;

    if (resolvedZones.length === 0) {
      showToast('Informe PDF', 'No hay zonas visibles en la tabla según los filtros seleccionados.');
      return;
    }

    const selectedReportType: PdfReportType = reportTypeOverride ?? pdfReportType;
    const resolvedZoneIds = new Set(resolvedZones.map((z) => z.id));
    const surveysForReport = surveyA
      ? [surveyA]
      : tableFilteredSurveys.filter((s) => surveyIntersectsZones(s, resolvedZoneIds));
    if (surveysForReport.length === 0) {
      showToast('Informe PDF', 'No hay vuelos con datos para la zona seleccionada.');
      return;
    }
    const surveyIdsForReport = new Set(surveysForReport.map((s) => s.id));
    const stockpilesForReport = (surveyA ? currentStockpiles : tableFilteredStockpiles).filter(
      (st) => {
        if (!surveyIdsForReport.has(st.surveyId)) return false;
        const parentSurvey = currentSurveyByIdMap.get(st.surveyId);
        return stockpileMatchesZoneIds(st, parentSurvey, resolvedZoneIds);
      }
    );
    const selectedReportDates = Array.from(
      new Set(surveysForReport.map((s) => s.surveyDate).filter(Boolean))
    );
    const reportZonePart = isSingleZoneQuarry
      ? activeQuarry?.name || 'Explotación'
      : resolvedZones.length === 1
        ? `Zona ${resolvedZones[0].name}`
        : `Todas las zonas (${resolvedZones.length})`;
    const reportFlightPart = isAllFlights
      ? 'Todos los vuelos'
      : isMultiFlights
        ? `${surveysForReport.length} vuelos`
        : `Vuelo (${surveysForReport[0]?.flightCode || activeFlight?.flightCode || 'N/D'})`;
    const reportFilterSummary =
      zoneIdsOverride && zoneIdsOverride.length > 0
        ? `Alcance informe: ${reportZonePart} · ${reportFlightPart}`
        : tableFilterSummary;

    const includeDensity = optionsOverride?.includeDensity ?? pdfIncludeDensity;
    const includeCosts = optionsOverride?.includeCosts ?? pdfIncludeCosts;

    setIsGeneratingPdf(true);
    try {
      const { generateZonePdfReport } = await import('./utils/pdfReportGenerator.ts');
      const { fileName, blob } = await generateZonePdfReport({
        client: activeClient,
        quarry: consolidatedQuarryForExport,
        zone: resolvedZones[0],
        zones: resolvedZones,
        surveys: surveysForReport,
        stockpiles: stockpilesForReport,
        selectedDates: selectedReportDates,
        activeSurvey:
          (activeFlight && surveyIdsForReport.has(activeFlight.id) ? activeFlight : null) ||
          surveysForReport[0],
        filterSummary: reportFilterSummary,
        surveyA,
        surveyB,
        reportType: selectedReportType,
        singleZoneMode: isSingleZoneQuarry,
        includeDensity,
        includeCosts,
      });

      // Guardar automáticamente el informe en el servidor dentro de la subcarpeta del vuelo
      let savedOnServer = false;
      const targetFlight =
        surveysForReport.length === 1
          ? surveysForReport[0]
          : (activeFlight && surveyIdsForReport.has(activeFlight.id) ? activeFlight : null) ||
            surveysForReport[0] ||
            surveyA;
      if (targetFlight && activeClient && consolidatedQuarryForExport) {
        try {
          const clientCode = activeClient.code || 'C000';
          const clientName = activeClient.name || 'Cliente';
          const clientFolder = buildClientFolderName(clientCode, clientName, activeClient.id);
          const flightCode = targetFlight.flightCode;
          const flightNotes = targetFlight.notes || 'Vuelo';

          const { ok: uploadOk, payload: uploadPayload } = await uploadDeliverableSmart(
            blob,
            {
              quarryId: consolidatedQuarryForExport.id,
              surveyId: targetFlight.id,
              clientCode,
              clientName,
              clientFolder,
              flightCode,
              flightNotes,
              title: `${
                selectedReportType === 'photographic'
                  ? 'Informe Fotográfico de Cubicación'
                  : selectedReportType === 'simple'
                    ? 'Informe Simple de Cubicación'
                    : 'Informe de Cubicación'
              } ${flightCode} - ${
                isSingleZoneQuarry
                  ? consolidatedQuarryForExport?.name || 'Explotación'
                  : resolvedZones.length > 1
                    ? `Todas las zonas (${resolvedZones.length})`
                    : resolvedZones[0]?.name || 'Explotación'
              }`,
              category: 'pdf_report',
              fileName,
              overwrite: true,
            },
            getAuthHeaders()
          );

          if (uploadOk && uploadPayload?.verified && uploadPayload?.deliverable?.id) {
            const verifyResp = await fetch(`/api/deliverables/${uploadPayload.deliverable.id}/verify`, {
              headers: getAuthHeaders(),
            });
            const verifyPayload = await verifyResp.json().catch(() => ({}));
            if (verifyResp.ok && verifyPayload?.verified && verifyPayload?.hasPhysicalFile) {
              savedOnServer = true;
              const savedDeliv: Deliverable = verifyPayload.deliverable || uploadPayload.deliverable;
              setLastUploadedDeliverableId(savedDeliv.id);
              setVerifiedUploadNotice({
                id: savedDeliv.id,
                fileName: savedDeliv.fileName,
                title: savedDeliv.title,
                fileSize: savedDeliv.fileSize,
                bytesStored: verifyPayload.bytesStored || uploadPayload.bytesStored || 0,
                relativePath: savedDeliv.relativePath || '',
                overwritten: Boolean(uploadPayload.overwritten),
              });
              await fetchData();
            }
          }
        } catch (uploadErr) {
          console.warn('No se pudo guardar automáticamente el informe en el servidor:', uploadErr);
        }
      }

      const modePrefix =
        selectedReportType === 'photographic'
          ? 'Informe Fotográfico PDF'
          : selectedReportType === 'simple'
            ? 'Informe Simple PDF'
            : 'Informe PDF';
      showToast(
        savedOnServer ? `${modePrefix} Generado y Subido` : `${modePrefix} Generado`,
        savedOnServer
          ? `Descargado y verificado en servidor: ${fileName}`
          : `Descargado en el navegador: ${fileName}`,
        savedOnServer ? 'success' : 'info',
        savedOnServer ? 5500 : 4000
      );
    } catch (err: any) {
      console.error('Error generating PDF report:', err);
      showToast('Error PDF', 'No se pudo generar el reporte: ' + err.message, 'error');
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Opens report configuration modal (report type, optional density/cost columns, and zone scope when multiple zones exist)
  const handleRequestZonePdf = (reportTypeOverride?: PdfReportType) => {
    const chosenType = reportTypeOverride ?? pdfReportType;
    if (reportTypeOverride) {
      setPdfReportType(reportTypeOverride);
    }
    if (!hasQuarryScope || tableFilteredSurveys.length === 0 || tableFilteredZones.length === 0) {
      void handleGenerateZonePdf(undefined, undefined, false, chosenType);
      return;
    }
    const validSingleId = tableFilteredZones.some((z) => z.id === pdfSingleZoneId)
      ? pdfSingleZoneId
      : (activeZone && tableFilteredZones.find((z) => z.id === activeZone.id)?.id) ||
        tableFilteredZones[0].id;
    setPdfSingleZoneId(validSingleId);
    setShowPdfZoneScopeModal(true);
  };

  // Generate PDF of the visible flights list (available to both clients and admins)
  const handlePrintFlightsListPdf = async () => {
    if (!hasQuarryScope || sortedDisplayedSurveys.length === 0) {
      showToast(
        'Listado de Vuelos PDF',
        'No hay vuelos visibles en la tabla actual para generar el PDF.'
      );
      return;
    }

    setIsGeneratingPdf(true);
    try {
      const { generateFlightsListPdfReport } = await import('./utils/pdfReportGenerator.ts');
      const { fileName } = await generateFlightsListPdfReport({
        client: activeClient,
        quarry: consolidatedQuarryForExport,
        quarries: scopedQuarries,
        zones: currentQuarryZones,
        surveys: sortedDisplayedSurveys,
        stockpiles: currentStockpiles,
        isAllQuarries,
        singleZoneMode: isSingleZoneQuarry,
      });

      showToast(
        'PDF Listado de Vuelos',
        `Descargado correctamente: ${fileName}`,
        'success',
        4000
      );
    } catch (err: any) {
      console.error('Error generating flights list PDF:', err);
      showToast(
        'Error PDF',
        'No se pudo generar el PDF del listado de vuelos: ' + (err?.message || 'Error desconocido'),
        'error'
      );
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  // Load authoritative portal data from the server (with local cache fallback)
  const fetchData = async (preferredClientId?: number | null, preferredRole?: 'admin' | 'client') => {
    const isAdminSession = (preferredRole ?? authenticatedRole) === 'admin';
    const effectiveClientId = preferredClientId !== undefined ? preferredClientId : loggedClientId;

    try {
      if (isAdminSession) {
        await localDataStore.flushPendingSync();
      }

      // Prevent hydration writes from echoing back to /api/portal-data/sync
      localDataStore.setAdminServerSyncEnabled(false);

      const authHeaders = getAuthHeaders();

      const [
        portalResult,
        deliverablesResult,
        materialsResult,
        dxfResult,
        photosResult,
        flightPhotosResult,
        zonePhotosResult,
      ] = await Promise.allSettled([
        fetch('/api/portal-data', { headers: authHeaders }),
        fetch('/api/deliverables', { headers: authHeaders }),
        fetch('/api/materials', { headers: authHeaders }),
        fetch('/api/flights/dxf-overlays', { headers: authHeaders }),
        fetchServerStockpilePhotos(),
        fetchServerFlightPhotos(),
        fetchServerZonePhotos(),
      ]);

      try {
        if (portalResult.status === 'fulfilled') {
          const portalResp = portalResult.value;
          if (portalResp.status === 401) {
            handleLogout();
            return;
          }
          if (portalResp.ok) {
            const portalPayload = await portalResp.json();
            if (
              isAdminSession &&
              portalPayload?.isInitialDefaultSeed &&
              localDataStore.hasLocalSeedableData()
            ) {
              // One-time migration of existing admin browser data to server JSON storage
              await localDataStore.syncToServer();
            } else {
              localDataStore.hydrateFromServer(portalPayload);
            }
          }
        }
      } catch {
        // Fallback to cached localDataStore when backend is temporarily unreachable
      } finally {
        localDataStore.setAdminServerSyncEnabled(isAdminSession);
      }

      const cData = localDataStore.getClients();
      const uData = localDataStore.getUsers();
      const qData = localDataStore.getQuarries();
      const zData = localDataStore.getZones();
      const sData = localDataStore.getSurveys();
      const stData = localDataStore.getStockpiles();
      const localDeliverables = localDataStore.getDeliverables();

      // Ensure all Linux-safe client directories exist on disk (<CODE>-<Name>) - Admin only (non-blocking)
      if (isAdminSession && cData.length > 0) {
        void fetch('/api/clients/sync-folders', {
          method: 'POST',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            clients: cData.map((c) => ({ code: c.code, name: c.name })),
          }),
        }).catch(() => {});
      }

      let serverDeliverables: Deliverable[] = [];
      let serverDeliverablesOk = false;
      if (deliverablesResult.status === 'fulfilled' && deliverablesResult.value.ok) {
        try {
          const payload = await deliverablesResult.value.json();
          if (Array.isArray(payload?.deliverables)) {
            serverDeliverables = payload.deliverables;
            serverDeliverablesOk = true;
          }
        } catch {
          // Fallback silently to local deliverables
        }
      }

      if (materialsResult.status === 'fulfilled' && materialsResult.value.ok) {
        try {
          const matPayload = await materialsResult.value.json();
          if (matPayload?.clientMaterials && typeof matPayload.clientMaterials === 'object') {
            saveAllClientMaterialCatalogs(matPayload.clientMaterials);
          }
          if (Array.isArray(matPayload?.materials) && matPayload.materials.length > 0) {
            const targetCid =
              typeof matPayload?.clientId === 'number' && matPayload.clientId > 0
                ? matPayload.clientId
                : null;
            if (targetCid) {
              saveClientMaterialDensityCatalog(targetCid, matPayload.materials);
            } else if (!matPayload?.clientMaterials) {
              saveMaterialDensityCatalog(matPayload.materials);
            }
          }
        } catch {
          // Fallback silently to local material catalog
        }
      }

      if (dxfResult.status === 'fulfilled' && dxfResult.value.ok) {
        try {
          const dxfPayload = await dxfResult.value.json();
          setFlightDxfOverlays(Array.isArray(dxfPayload?.overlays) ? dxfPayload.overlays : []);
        } catch {
          // Fallback silently if DXF overlay payload cannot be parsed
        }
      }

      const dData = serverDeliverablesOk ? serverDeliverables : localDeliverables;

      const serverPhotos = photosResult.status === 'fulfilled' ? photosResult.value : [];
      const photoMap = new Map(serverPhotos.map((p) => [p.stockpileId, p]));
      const mergedStockpiles = stData.map((st) => {
        const srvPhoto = photoMap.get(st.id);
        if (srvPhoto) {
          return {
            ...st,
            photoUrl: srvPhoto.photoUrl,
            photoFileName: srvPhoto.fileName,
          };
        }
        if (st.photoUrl && st.photoUrl.startsWith('/api/')) {
          return { ...st, photoUrl: undefined, photoFileName: undefined };
        }
        return st;
      });

      const serverFlightPhotos = flightPhotosResult.status === 'fulfilled' ? flightPhotosResult.value : [];
      const flightGeneralPhotoMap = new Map<number, (typeof serverFlightPhotos)[number]>();
      const flightZonePhotoMap = new Map<number, Record<number, FlightZonePhoto>>();
      for (const fp of serverFlightPhotos) {
        if (fp.zoneId != null && Number.isInteger(fp.zoneId) && fp.zoneId > 0) {
          const existingMap = flightZonePhotoMap.get(fp.surveyId) || {};
          existingMap[fp.zoneId] = {
            zoneId: fp.zoneId,
            photoUrl: fp.photoUrl,
            photoFileName: fp.fileName,
          };
          flightZonePhotoMap.set(fp.surveyId, existingMap);
        } else {
          flightGeneralPhotoMap.set(fp.surveyId, fp);
        }
      }

      const mergedSurveys = sData.map((sv) => {
        const srvGeneral = flightGeneralPhotoMap.get(sv.id);
        const srvZones = flightZonePhotoMap.get(sv.id);

        let nextPhotoUrl = sv.photoUrl;
        let nextPhotoFileName = sv.photoFileName;
        if (srvGeneral) {
          nextPhotoUrl = srvGeneral.photoUrl;
          nextPhotoFileName = srvGeneral.fileName;
        } else if (sv.photoUrl && sv.photoUrl.startsWith('/api/')) {
          nextPhotoUrl = undefined;
          nextPhotoFileName = undefined;
        }

        const mergedZones: Record<number, FlightZonePhoto> = {};
        if (sv.zonePhotos) {
          for (const [zIdStr, zp] of Object.entries(sv.zonePhotos)) {
            const zId = Number(zIdStr);
            if (zp?.photoUrl && !zp.photoUrl.startsWith('/api/')) {
              mergedZones[zId] = zp;
            }
          }
        }
        if (srvZones) {
          for (const [zIdStr, zp] of Object.entries(srvZones)) {
            mergedZones[Number(zIdStr)] = zp;
          }
        }

        const nextSurvey: Survey = {
          ...sv,
          photoUrl: nextPhotoUrl,
          photoFileName: nextPhotoFileName,
          zonePhotos: Object.keys(mergedZones).length > 0 ? mergedZones : undefined,
        };
        if (!nextSurvey.photoUrl) {
          delete nextSurvey.photoUrl;
          delete nextSurvey.photoFileName;
        }
        if (!nextSurvey.zonePhotos) {
          delete nextSurvey.zonePhotos;
        }
        return nextSurvey;
      });

      const serverZonePhotos = zonePhotosResult.status === 'fulfilled' ? zonePhotosResult.value : [];
      const zonePhotoMap = new Map(serverZonePhotos.map((zp) => [zp.zoneId, zp]));
      const mergedZones = zData.map((zn) => {
        const srvZonePhoto = zonePhotoMap.get(zn.id);
        if (srvZonePhoto) {
          return {
            ...zn,
            photoUrl: srvZonePhoto.photoUrl,
            photoFileName: srvZonePhoto.fileName,
          };
        }
        if (zn.photoUrl && zn.photoUrl.startsWith('/api/')) {
          const cloned = { ...zn };
          delete cloned.photoUrl;
          delete cloned.photoFileName;
          return cloned;
        }
        return zn;
      });

      setClients(cData);
      setUsers(uData);
      setQuarries(qData);
      setZones(mergedZones);
      setSurveys(mergedSurveys);
      setStockpiles(mergedStockpiles);
      setDeliverables(dData);

      let effectiveAdminClientFilter = adminSelectedClientId;
      if (isAdminSession) {
        if (cData.length > 0) {
          if (
            effectiveAdminClientFilter === 'all' ||
            !cData.some((c) => c.id === effectiveAdminClientFilter)
          ) {
            effectiveAdminClientFilter = cData[0].id;
            setAdminSelectedClientId(cData[0].id);
          }
        } else {
          effectiveAdminClientFilter = 'all';
          setAdminSelectedClientId('all');
        }
      }

      // Strict scoping: clients ONLY ever see quarries assigned to their clientId (never fall back to all quarries)
      const availableQuarries = isAdminSession
        ? effectiveAdminClientFilter === 'all'
          ? qData
          : qData.filter((q) => q.clientId === effectiveAdminClientFilter)
        : effectiveClientId
          ? qData.filter((q) => q.clientId === effectiveClientId)
          : [];

      if (availableQuarries.length > 0) {
        const keepAllQuarries =
          explicitAllQuarriesRef.current &&
          selectedQuarryId === 'all' &&
          availableQuarries.length > 1;
        const matchedQuarry =
          !keepAllQuarries && typeof selectedQuarryId === 'number'
            ? availableQuarries.find((q) => q.id === selectedQuarryId) || availableQuarries[0]
            : null;
        const resolvedQuarrySelection: number | 'all' = keepAllQuarries
          ? 'all'
          : matchedQuarry
            ? matchedQuarry.id
            : availableQuarries[0].id;
        if (resolvedQuarrySelection !== 'all') {
          explicitAllQuarriesRef.current = false;
        }
        setSelectedQuarryId(resolvedQuarrySelection);

        const targetQuarryIds = new Set(
          resolvedQuarrySelection === 'all'
            ? availableQuarries.map((q) => q.id)
            : [resolvedQuarrySelection]
        );
        const qZones = zData.filter((z) => targetQuarryIds.has(z.quarryId));
        const qZoneIdsValid = new Set(qZones.map((z) => z.id));
        setSelectedZoneFilterIds((prev) => prev.filter((id) => qZoneIdsValid.has(id)));
        const currentZ =
          (activeZone && qZones.find((z) => z.id === activeZone.id)) ||
          qZones[0] ||
          null;

        if (currentZ) {
          const qZoneIdSet = new Set(qZones.map((z) => z.id));
          const scopedSurveys = sortSurveysNewestFirst(
            sData.filter((s) => surveyIntersectsZones(s, qZoneIdSet))
          );
          const firstFlight = scopedSurveys[0];

          if (scopedSurveys.length === 1 && firstFlight) {
            const matchedZone = getSurveyZones(firstFlight, qZones)[0] || currentZ;
            setActiveZone(matchedZone);
            setActiveFlightId(firstFlight.id);
            setSelectedHeaderFlightIds([]);
          } else if (activeFlightId === 'all') {
            setActiveZone(currentZ);
            setActiveFlightId(scopedSurveys.length > 0 ? 'all' : 0);
            setSelectedHeaderFlightIds([]);
          } else if (activeFlightId === 'multi') {
            setActiveZone(currentZ);
            const validIds = selectedHeaderFlightIds.filter((id) =>
              scopedSurveys.some((s) => s.id === id)
            );
            if (validIds.length >= 2) {
              setSelectedHeaderFlightIds(validIds);
            } else if (validIds.length === 1) {
              setActiveFlightId(validIds[0]);
              setSelectedHeaderFlightIds([]);
            } else {
              setActiveFlightId(firstFlight ? firstFlight.id : 0);
              setSelectedHeaderFlightIds([]);
            }
          } else {
            const matchedFlight =
              (activeFlightId > 0 && scopedSurveys.find((s) => s.id === activeFlightId)) ||
              firstFlight;
            const matchedZone =
              (matchedFlight && getSurveyZones(matchedFlight, qZones)[0]) || currentZ;
            setActiveZone(matchedZone);
            setActiveFlightId(matchedFlight ? matchedFlight.id : 0);
            setSelectedHeaderFlightIds([]);
          }
        } else {
          setActiveZone(null);
          setActiveFlightId(0);
        }
      } else {
        explicitAllQuarriesRef.current = false;
        setSelectedQuarryId('all');
        setActiveZone(null);
        setActiveFlightId(0);
      }
    } catch (err) {
      console.error('Error loading local data:', err);
    }
  };

  useEffect(() => {
    if (!initialDirectAccessToken) return;

    let cancelled = false;

    try {
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete('acceso');
      const nextUrl = `${cleanUrl.pathname}${cleanUrl.search}${cleanUrl.hash}` || '/';
      window.history.replaceState({}, document.title, nextUrl);
    } catch {
      // Ignore history replace errors
    }

    (async () => {
      try {
        localDataStore.setAdminServerSyncEnabled(false);
        localDataStore.clearCachedData();
        localStorage.removeItem('ingeodron_session');
        localStorage.removeItem('ingeodron_token');

        const resp = await fetch('/api/auth/direct-link', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ token: initialDirectAccessToken }),
        });
        const payload = await resp.json().catch(() => null);

        if (cancelled) return;

        if (resp.ok && payload?.ok && payload?.user && payload?.token) {
          localStorage.setItem('ingeodron_token', payload.token);
          localStorage.setItem('ingeodron_session', JSON.stringify(payload.user));
          setDirectLinkError('');
          handleLoginSuccess(payload.user);
        } else {
          setDirectLinkError(
            payload?.error ||
              'El enlace de acceso directo no es válido, ha sido revocado o ha caducado.'
          );
        }
      } catch {
        if (!cancelled) {
          setDirectLinkError(
            'No se pudo verificar el enlace de acceso directo con el servidor.'
          );
        }
      } finally {
        if (!cancelled) {
          setIsVerifyingDirectLink(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [initialDirectAccessToken]);

  useEffect(() => {
    if (isLoggedIn) {
      fetchData();
    }
  }, [isLoggedIn, loggedClientId, authenticatedRole]);

  const handleLoginSuccess = (user: AppUser) => {
    setDirectLinkError('');
    const isAdmin = user.role === 'admin';
    const nextClientId = isAdmin ? null : (user.clientId ?? null);
    const cleanEmail = (user.email || '').trim();
    const cleanUsername = (user.username || '').trim();
    const identityLabel = cleanEmail || (cleanUsername ? `@${cleanUsername}` : 'Usuario');
    trialNoticeShownRef.current = false;
    setShowTrialNoticeModal(false);
    setAuthenticatedRole(isAdmin ? 'admin' : 'client');
    setCurrentUserRole(isAdmin ? 'admin' : 'manager');
    setLoggedUserId(user.id ?? null);
    setLoggedUsername(cleanUsername);
    setUserEmail(cleanEmail);
    setLoggedUserName(user.displayName || cleanUsername || cleanEmail || 'Usuario INGEODRON');
    setLoggedClientId(nextClientId);
    setLoggedUserDirectAccess(
      user.directLinkActivatedAt !== undefined ||
        user.directLinkValidityDays !== undefined ||
        user.directLinkExpiresAt !== undefined
        ? {
            directLinkActivatedAt: user.directLinkActivatedAt,
            directLinkValidityDays: user.directLinkValidityDays,
            directLinkExpiresAt: user.directLinkExpiresAt,
          }
        : null
    );
    const allClients = localDataStore.getClients();
    const initialAdminClientId: number | 'all' =
      isAdmin && allClients.length > 0 ? allClients[0].id : 'all';
    setAdminSelectedClientId(initialAdminClientId);
    setActiveTab('tab-flights');
    setSelectedZoneFilterIds([]);
    setSelectedHeaderFlightIds([]);
    setIsLoggedIn(true);

    // Scope active quarry & zone strictly to the newly authenticated account
    const allQuarries = localDataStore.getQuarries();
    const allZones = localDataStore.getZones();
    const allSurveys = localDataStore.getSurveys();
    const scoped = isAdmin
      ? typeof initialAdminClientId === 'number'
        ? allQuarries.filter((q) => q.clientId === initialAdminClientId)
        : allQuarries
      : nextClientId
        ? allQuarries.filter((q) => q.clientId === nextClientId)
        : [];
    const targetQuarry = scoped[0] || null;
    explicitAllQuarriesRef.current = false;
    setSelectedQuarryId(targetQuarry ? targetQuarry.id : 'all');
    if (targetQuarry) {
      const qZones = allZones.filter((z) => z.quarryId === targetQuarry.id);
      const qZoneIds = new Set(qZones.map((z) => z.id));
      const sortedQSurveys = sortSurveysNewestFirst(
        allSurveys.filter((s) => surveyIntersectsZones(s, qZoneIds))
      );
      const firstSurvey = sortedQSurveys[0];
      const firstZone =
        (firstSurvey && getSurveyZones(firstSurvey, qZones)[0]) ||
        qZones[0] ||
        null;
      setActiveZone(firstZone);
      setActiveFlightId(firstSurvey ? firstSurvey.id : 0);
    } else {
      setActiveZone(null);
      setActiveFlightId(0);
    }
    showToast(
      'Sesión Iniciada',
      isAdmin ? `Acceso Técnico Admin (${identityLabel})` : `Bienvenido, ${user.displayName || identityLabel}`
    );
  };

  const handleLogout = () => {
    localDataStore.setAdminServerSyncEnabled(false);
    localDataStore.clearCachedData();
    try {
      fetch('/api/auth/logout', {
        method: 'POST',
        headers: getAuthHeaders(),
      }).catch(() => { });
    } catch {
      // Non-blocking
    }
    localStorage.removeItem('ingeodron_session');
    localStorage.removeItem('ingeodron_token');
    setIsLoggedIn(false);
    trialNoticeShownRef.current = false;
    setShowTrialNoticeModal(false);
    setLoggedClientId(null);
    setAdminSelectedClientId('all');
    setAuthenticatedRole('client');
    setCurrentUserRole('manager');
    setLoggedUserId(null);
    setLoggedUsername('');
    setUserEmail('');
    setLoggedUserName('');
    setLoggedUserDirectAccess(null);
    explicitAllQuarriesRef.current = false;
    setSelectedQuarryId('all');
    setActiveZone(null);
    setActiveFlightId(0);
    setSelectedZoneFilterIds([]);
    setSelectedHeaderFlightIds([]);
    setFlightDxfOverlays([]);
    setActiveTab('tab-flights');
  };

  // Explicitly activate a single flight or 'all' flights across the active quarry scope
  const handleActivateFlight = (
    flightSelection: number | 'all',
    navigateToTab?: 'tab-flights' | 'tab-dashboard'
  ) => {
    setSelectedHeaderFlightIds([]);
    if (flightSelection === 'all') {
      if (currentSurveys.length === 1) {
        const soleFlight = currentSurveys[0];
        setActiveFlightId(soleFlight.id);
        setSelectedWebFlightId(soleFlight.id);
        const targetZone = getSurveyZones(soleFlight, currentQuarryZones)[0];
        if (targetZone) {
          setActiveZone(targetZone);
        }
        if (navigateToTab) {
          setActiveTab(navigateToTab);
        }
        return;
      }
      if (activeTab === 'tab-viewer3d') {
        const fallbackFlight = headerSortedViewer3DSurveys[0] || headerSortedSurveys[0];
        if (fallbackFlight) {
          setActiveFlightId(fallbackFlight.id);
          setSelectedWebFlightId(fallbackFlight.id);
        }
        showToast(
          'Modelo Único en Visor 3D',
          'En el Visor 3D solo se visualiza un vuelo y una explotación a la vez.'
        );
        return;
      }
      setActiveFlightId(currentSurveys.length > 0 ? 'all' : 0);
      setSelectedWebFlightId(null);
      showToast(
        'Todos los Vuelos Seleccionados',
        `Mostrando datos consolidados de ${currentSurveys.length} vuelo(s).`
      );
      if (navigateToTab) {
        setActiveTab(navigateToTab);
      }
      return;
    }

    const flight = currentSurveys.find((s) => s.id === flightSelection);
    if (!flight) return;

    setActiveFlightId(flightSelection);
    setSelectedWebFlightId(flightSelection);
    const targetZone = getSurveyZones(flight, currentQuarryZones)[0];
    if (targetZone) {
      setActiveZone(targetZone);
    }
    showToast('Vuelo Seleccionado', `Cargado ${flight.flightCode} (${formatDateEu(flight.surveyDate)}) para cálculos volumétricos.`);
    if (navigateToTab) {
      setActiveTab(navigateToTab);
    }
  };

  const handleOpenFlightWeb = (flight: Survey) => {
    if (!canAccessWebViewer) {
      showToast('Visor Web Desactivado', 'El acceso al Visor Web no está habilitado para este cliente.', 'error');
      return;
    }
    const flightZones = getSurveyZones(flight, zones);
    const flightQuarry = flightZones[0]
      ? quarries.find((q) => q.id === flightZones[0].quarryId)
      : undefined;
    if (flightQuarry) {
      if (
        authenticatedRole === 'admin' &&
        adminSelectedClientId !== 'all' &&
        adminSelectedClientId !== flightQuarry.clientId
      ) {
        setAdminSelectedClientId(flightQuarry.clientId);
      }
      if (selectedQuarryId !== 'all' && selectedQuarryId !== flightQuarry.id) {
        explicitAllQuarriesRef.current = false;
        setSelectedQuarryId(flightQuarry.id);
      }
    }
    setSelectedWebFlightId(flight.id);
    setActiveFlightId(flight.id);
    setSelectedHeaderFlightIds([]);
    if (flightZones[0]) {
      setActiveZone(flightZones[0]);
    }
    setActiveTab('tab-web-viewer');
  };

  // Toggle one or multiple flights in the header selector (disabled in Visor 3D where only 1 flight is allowed)
  const handleToggleHeaderFlight = (flightId: number) => {
    if (activeTab === 'tab-viewer3d') {
      handleActivateFlight(flightId);
      return;
    }
    const validSurveyIds = new Set(currentSurveys.map((s) => s.id));
    if (!validSurveyIds.has(flightId)) return;

    const baseIds: number[] =
      activeFlightId === 'all'
        ? []
        : activeFlightId === 'multi'
          ? selectedHeaderFlightIds.filter((id) => validSurveyIds.has(id))
          : typeof activeFlightId === 'number' && validSurveyIds.has(activeFlightId)
            ? [activeFlightId]
            : [];

    const nextIds = baseIds.includes(flightId)
      ? baseIds.filter((id) => id !== flightId)
      : [...baseIds, flightId];

    if (nextIds.length === 0) {
      const firstFlight = headerSortedSurveys[0];
      setSelectedHeaderFlightIds([]);
      if (firstFlight) {
        setActiveFlightId(firstFlight.id);
        setSelectedWebFlightId(firstFlight.id);
        const targetZone = getSurveyZones(firstFlight, currentQuarryZones)[0];
        if (targetZone) {
          setActiveZone(targetZone);
        }
      } else {
        setActiveFlightId(0);
        setSelectedWebFlightId(null);
      }
      return;
    }

    if (nextIds.length === 1) {
      const onlyId = nextIds[0];
      setActiveFlightId(onlyId);
      setSelectedWebFlightId(onlyId);
      setSelectedHeaderFlightIds([]);
      const onlyFlight = currentSurveys.find((s) => s.id === onlyId);
      const targetZone = onlyFlight
        ? getSurveyZones(onlyFlight, currentQuarryZones)[0]
        : undefined;
      if (targetZone) {
        setActiveZone(targetZone);
      }
      return;
    }

    setActiveFlightId('multi');
    setSelectedWebFlightId(null);
    setSelectedHeaderFlightIds(nextIds);
  };

  // Clear header flight selection and automatically select the first flight in the sorted list
  const handleResetHeaderFlightToFirst = () => {
    const firstFlight = headerSortedSurveys[0];
    setSelectedHeaderFlightIds([]);
    if (!firstFlight) {
      setActiveFlightId(0);
      setSelectedWebFlightId(null);
      return;
    }
    setActiveFlightId(firstFlight.id);
    setSelectedWebFlightId(firstFlight.id);
    const targetZone = getSurveyZones(firstFlight, currentQuarryZones)[0];
    if (targetZone) {
      setActiveZone(targetZone);
    }
    showToast(
      'Selección Limpiada',
      `Seleccionado el primer vuelo del listado: ${firstFlight.flightCode} (${formatDateEu(firstFlight.surveyDate)}).`
    );
  };

  // Quarries visible to the active user (clients ONLY see their own quarries; admins can filter by selected client)
  const visibleQuarries = useMemo(() => {
    if (authenticatedRole === 'admin') {
      return adminSelectedClientId === 'all'
        ? quarries
        : quarries.filter((q) => q.clientId === adminSelectedClientId);
    }
    if (!loggedClientId) return [];
    return quarries.filter((q) => q.clientId === loggedClientId);
  }, [quarries, authenticatedRole, loggedClientId, adminSelectedClientId]);

  const isAllQuarries = selectedQuarryId === 'all' && visibleQuarries.length > 0;

  const activeQuarry = useMemo(() => {
    if (selectedQuarryId === 'all') return null;
    return visibleQuarries.find((q) => q.id === selectedQuarryId) || null;
  }, [selectedQuarryId, visibleQuarries]);

  const scopedQuarries = useMemo(() => {
    if (selectedQuarryId === 'all') return visibleQuarries;
    return activeQuarry ? [activeQuarry] : [];
  }, [selectedQuarryId, visibleQuarries, activeQuarry]);

  const hasQuarryScope = scopedQuarries.length > 0;

  const scopedQuarryIds = useMemo(
    () => new Set(scopedQuarries.map((q) => q.id)),
    [scopedQuarries]
  );

  // Apply quarry selection state (shared by header selector, admin client switch, and admin directory)
  const selectQuarryRecord = (q: Quarry | 'all' | null, notifyChange = true) => {
    setSelectedZoneFilterIds([]);
    setSelectedHeaderFlightIds([]);

    if (q === 'all') {
      if (visibleQuarries.length === 1) {
        q = visibleQuarries[0];
      } else {
        explicitAllQuarriesRef.current = visibleQuarries.length > 1;
        setSelectedQuarryId('all');
        const vIds = new Set(visibleQuarries.map((item) => item.id));
        const allZones = zones.filter((z) => vIds.has(z.quarryId));
        const allZoneIds = new Set(allZones.map((z) => z.id));
        const sortedAllSurvs = sortSurveysNewestFirst(
          surveys.filter((s) => surveyIntersectsZones(s, allZoneIds))
        );
        const firstSurvey = sortedAllSurvs[0];
        const firstZone =
          (firstSurvey && getSurveyZones(firstSurvey, allZones)[0]) ||
          allZones[0] ||
          null;
        setActiveZone(firstZone);
        setActiveFlightId(firstSurvey ? firstSurvey.id : 0);
        setSelectedWebFlightId(firstSurvey ? firstSurvey.id : null);
        if (notifyChange) {
          showToast('Todas las Explotaciones', `Mostrando ${visibleQuarries.length} explotación(es) asignadas.`);
        }
        return;
      }
    }

    if (!q) {
      explicitAllQuarriesRef.current = false;
      setSelectedQuarryId('all');
      setActiveZone(null);
      setActiveFlightId(0);
      setSelectedWebFlightId(null);
      return;
    }

    explicitAllQuarriesRef.current = false;
    setSelectedQuarryId(q.id);
    const qZones = zones.filter((z) => z.quarryId === q.id);
    if (qZones.length > 0) {
      const qZoneIds = new Set(qZones.map((z) => z.id));
      const sortedQSurveys = sortSurveysNewestFirst(
        surveys.filter((s) => surveyIntersectsZones(s, qZoneIds))
      );
      const firstSurvey = sortedQSurveys[0];
      const matchedZone =
        (firstSurvey && getSurveyZones(firstSurvey, qZones)[0]) || qZones[0];
      setActiveZone(matchedZone);
      setActiveFlightId(firstSurvey ? firstSurvey.id : 0);
      setSelectedWebFlightId(firstSurvey ? firstSurvey.id : null);
    } else {
      setActiveZone(null);
      setActiveFlightId(0);
      setSelectedWebFlightId(null);
    }
    if (notifyChange) {
      showToast('Explotación Cambiada', `Cargada ${q.name}`);
    }
  };

  // Change active quarry (single or all within visibleQuarries)
  const handleQuarryChange = (selection: number | 'all') => {
    if (selection === 'all') {
      if (activeTab === 'tab-viewer3d') {
        const fallbackQuarry = activeQuarry || visibleQuarries[0] || null;
        if (fallbackQuarry) {
          selectQuarryRecord(fallbackQuarry, false);
        }
        showToast(
          'Vista Individual en Visor 3D',
          'El Visor 3D solo permite visualizar una única cantera a la vez.'
        );
        return;
      }
      if (selectedQuarryId === 'all') return;
      selectQuarryRecord('all', true);
      return;
    }
    if (selection === selectedQuarryId) return;
    const q = visibleQuarries.find((item) => item.id === selection);
    if (!q) return;
    selectQuarryRecord(q, true);
  };

  // Admin-only: switch inspected client from header (strictly single client)
  const handleAdminClientChange = (clientSelection: number | 'all') => {
    if (authenticatedRole !== 'admin') return;
    const resolvedSelection: number | 'all' =
      clientSelection === 'all' && clients.length > 0 ? clients[0].id : clientSelection;
    setAdminSelectedClientId(resolvedSelection);
    explicitAllQuarriesRef.current = false;

    const scoped =
      resolvedSelection === 'all'
        ? quarries
        : quarries.filter((q) => q.clientId === resolvedSelection);
    const firstQuarry = scoped[0] || null;
    selectQuarryRecord(firstQuarry, false);

    if (resolvedSelection !== 'all') {
      const targetClient = clients.find((c) => c.id === resolvedSelection);
      showToast(
        'Cliente Seleccionado',
        `Visualizando datos de ${targetClient?.name || 'cliente'}${firstQuarry ? ` (${firstQuarry.name})` : ''}.`
      );
    }
  };

  // Zones mapped strictly to active quarry selection (single or all visible)
  const currentQuarryZones = useMemo(() => {
    if (!hasQuarryScope) return [];
    return zones.filter((z) => scopedQuarryIds.has(z.quarryId));
  }, [zones, hasQuarryScope, scopedQuarryIds]);

  const isSingleZoneQuarry = useMemo(() => {
    if (!activeQuarry || isAllQuarries) return false;
    return isQuarrySingleZone(activeQuarry, currentQuarryZones);
  }, [activeQuarry, isAllQuarries, currentQuarryZones]);

  // Filtered surveys & stockpiles for active quarry scope
  const currentSurveys = useMemo(() => {
    if (!hasQuarryScope) return [];
    const qZoneIds = new Set(currentQuarryZones.map((z) => z.id));
    return surveys.filter((s) => surveyIntersectsZones(s, qZoneIds));
  }, [surveys, currentQuarryZones, hasQuarryScope]);

  const headerSortedSurveys = useMemo(
    () => sortSurveysNewestFirst(currentSurveys),
    [currentSurveys]
  );

  const currentStockpiles = useMemo(() => {
    const surveyIds = new Set(currentSurveys.map((s) => s.id));
    return stockpiles.filter((st) => surveyIds.has(st.surveyId));
  }, [stockpiles, currentSurveys]);

  // O(1) lookup maps for render loops and computed views
  const quarryByIdMap = useMemo(
    () => new Map(quarries.map((q) => [q.id, q])),
    [quarries]
  );
  const clientByIdMap = useMemo(
    () => new Map(clients.map((c) => [c.id, c])),
    [clients]
  );
  const surveyByIdMap = useMemo(
    () => new Map(surveys.map((s) => [s.id, s])),
    [surveys]
  );
  const currentSurveyByIdMap = useMemo(
    () => new Map(currentSurveys.map((s) => [s.id, s])),
    [currentSurveys]
  );
  const stockpilesBySurveyIdMap = useMemo(() => {
    const map = new Map<number, Stockpile[]>();
    for (const st of currentStockpiles) {
      const bucket = map.get(st.surveyId);
      if (bucket) {
        bucket.push(st);
      } else {
        map.set(st.surveyId, [st]);
      }
    }
    return map;
  }, [currentStockpiles]);

  const isAdminView = authenticatedRole === 'admin' && currentUserRole === 'admin';

  const displayedSurveys = currentSurveys;

  const sortedDisplayedSurveys = useMemo(() => {
    return sortRowsBy(displayedSurveys, flightsTableSort, (flight, key) => {
      switch (key) {
        case 'flightCode':
          return flight.flightCode;
        case 'mission':
          return flight.notes || flight.flightCode;
        case 'surveyDate': {
          const ts = parseDateTimestamp(flight.surveyDate);
          return Number.isFinite(ts) ? ts : null;
        }
        case 'zone':
          return formatSurveyZonesLabel(flight, currentQuarryZones);
        case 'volume':
          return flight.fillVolumeM3;
        default:
          return '';
      }
    });
  }, [displayedSurveys, flightsTableSort, currentQuarryZones]);

  const isAllFlights = activeFlightId === 'all' && currentSurveys.length > 0;
  const isMultiFlights =
    activeFlightId === 'multi' &&
    selectedHeaderFlightIds.some((id) => currentSurveys.some((s) => s.id === id)) &&
    currentSurveys.length > 0;

  const activeFlight = useMemo(() => {
    if (activeFlightId === 'all' || activeFlightId === 'multi') return undefined;
    return (
      headerSortedSurveys.find((s) => s.id === activeFlightId) ||
      headerSortedSurveys[0]
    );
  }, [headerSortedSurveys, activeFlightId]);

  // Resolved list of flights currently selected in the header (1 flight, N selected flights, or all flights)
  const headerSelectedSurveys = useMemo(() => {
    if (currentSurveys.length === 0) return [];
    if (activeFlightId === 'all') return currentSurveys;
    if (activeFlightId === 'multi') {
      const idSet = new Set(selectedHeaderFlightIds);
      const matched = currentSurveys.filter((s) => idSet.has(s.id));
      return matched.length > 0 ? matched : currentSurveys;
    }
    return activeFlight ? [activeFlight] : [];
  }, [currentSurveys, activeFlightId, selectedHeaderFlightIds, activeFlight]);

  const headerSelectedSurveyIds = useMemo(
    () => new Set(headerSelectedSurveys.map((s) => s.id)),
    [headerSelectedSurveys]
  );

  const headerFlightSelectionIds = useMemo(() => {
    if (isAllFlights) return [];
    if (isMultiFlights) {
      const validIds = new Set(currentSurveys.map((s) => s.id));
      return selectedHeaderFlightIds.filter((id) => validIds.has(id));
    }
    return activeFlight ? [activeFlight.id] : [];
  }, [isAllFlights, isMultiFlights, selectedHeaderFlightIds, currentSurveys, activeFlight]);

  const headerMultiFlightPreview = useMemo(() => {
    if (!isMultiFlights) return '';
    const codes = headerSelectedSurveys.map((s) => s.flightCode);
    return `${codes.slice(0, 2).join(', ')}${codes.length > 2 ? '…' : ''}`;
  }, [isMultiFlights, headerSelectedSurveys]);

  useEffect(() => {
    setCollapsedDashboardZones({});
  }, [activeQuarry?.id, adminSelectedClientId]);

  useEffect(() => {
    if (selectedZoneFilterIds.length === 0) return;
    const validIds = new Set(currentQuarryZones.map((z) => z.id));
    const next = selectedZoneFilterIds.filter((id) => validIds.has(id));
    if (next.length !== selectedZoneFilterIds.length) {
      setSelectedZoneFilterIds(next);
    }
  }, [currentQuarryZones, selectedZoneFilterIds]);



  const filteredQuarryZones = useMemo(() => {
    if (selectedZoneFilterIds.length === 0) return currentQuarryZones;
    const selectedSet = new Set(selectedZoneFilterIds);
    const matched = currentQuarryZones.filter((z) => selectedSet.has(z.id));
    return matched.length > 0 ? matched : currentQuarryZones;
  }, [currentQuarryZones, selectedZoneFilterIds]);

  const activeClient = useMemo(() => {
    if (activeQuarry) {
      return clients.find((c) => c.id === activeQuarry.clientId) || null;
    }
    if (authenticatedRole === 'admin' && adminSelectedClientId !== 'all') {
      return clients.find((c) => c.id === adminSelectedClientId) || null;
    }
    if (authenticatedRole !== 'admin' && loggedClientId) {
      return clients.find((c) => c.id === loggedClientId) || null;
    }
    if (scopedQuarries.length === 1) {
      return clients.find((c) => c.id === scopedQuarries[0].clientId) || null;
    }
    return null;
  }, [clients, activeQuarry, scopedQuarries, authenticatedRole, loggedClientId, adminSelectedClientId]);

  const canAccessViewer3d = useMemo(() => {
    if (authenticatedRole === 'admin' && currentUserRole === 'admin') {
      return true;
    }
    return Boolean(activeClient?.viewer3dEnabled);
  }, [authenticatedRole, currentUserRole, activeClient]);

  const canAccessWebViewer = useMemo(() => {
    if (authenticatedRole === 'admin' && currentUserRole === 'admin') {
      return true;
    }
    return Boolean(activeClient?.webViewerEnabled);
  }, [authenticatedRole, currentUserRole, activeClient]);

  const deliverablesTabNum = canAccessViewer3d ? 4 : 3;
  const webViewerTabNum = deliverablesTabNum + 1;
  const clientsTabNum = deliverablesTabNum + (canAccessWebViewer ? 2 : 1);
  const settingsTabNum = clientsTabNum + 1;

  const trialNoticeClient = useMemo(() => {
    if (authenticatedRole !== 'client') return null;
    if (loggedClientId) {
      return clients.find((c) => c.id === loggedClientId) || activeClient;
    }
    return activeClient;
  }, [authenticatedRole, loggedClientId, clients, activeClient]);

  const trialNoticeTokenInfo = useMemo(() => {
    if (authenticatedRole !== 'client') return null;
    const cleanUser = loggedUsername.trim().toLowerCase();
    const cleanMail = userEmail.trim().toLowerCase();

    const matchedCurrentUser =
      users.find(
        (u) =>
          (loggedUserId != null && u.id === loggedUserId) ||
          (Boolean(cleanUser) && (u.username || '').trim().toLowerCase() === cleanUser) ||
          (Boolean(cleanMail) && (u.email || '').trim().toLowerCase() === cleanMail)
      ) || null;

    const hasTokenMeta = (
      candidate:
        | {
            directLinkActivatedAt?: string;
            directLinkValidityDays?: number | null;
            directLinkExpiresAt?: string | null;
          }
        | null
        | undefined
    ) =>
      Boolean(
        candidate &&
          (candidate.directLinkActivatedAt !== undefined ||
            candidate.directLinkValidityDays !== undefined ||
            candidate.directLinkExpiresAt !== undefined)
      );

    const clientFallbackUser = trialNoticeClient
      ? users.find(
          (u) =>
            u.role === 'client' &&
            u.active !== false &&
            u.clientId === trialNoticeClient.id &&
            hasTokenMeta(u)
        ) || null
      : null;

    const source = hasTokenMeta(matchedCurrentUser)
      ? matchedCurrentUser
      : hasTokenMeta(loggedUserDirectAccess)
        ? loggedUserDirectAccess
        : clientFallbackUser;

    if (!source) {
      return {
        hasToken: false as const,
        isUnlimited: false,
        isExpired: false,
        periodSummary: '1 mes (periodo estándar de prueba)',
        dateRangeLabel: 'Acceso mediante credenciales de usuario',
        remainingLabel: 'Sin token de enlace directo asignado',
        remainingDaysCount: null as number | null,
        progressPct: null as number | null,
      };
    }

    const formatShortDate = (ms: number) =>
      new Date(ms).toLocaleDateString('es-ES', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
      });

    const activatedMsRaw = source.directLinkActivatedAt
      ? Date.parse(source.directLinkActivatedAt)
      : NaN;
    const hasActivatedMs = Number.isFinite(activatedMsRaw);

    if (source.directLinkValidityDays === null || source.directLinkExpiresAt === null) {
      return {
        hasToken: true as const,
        isUnlimited: true,
        isExpired: false,
        periodSummary: 'Acceso ilimitado (sin caducidad)',
        dateRangeLabel: hasActivatedMs
          ? `Activado el ${formatShortDate(activatedMsRaw)}`
          : 'Enlace directo permanente',
        remainingLabel: 'Sin caducidad',
        remainingDaysCount: null as number | null,
        progressPct: 100,
      };
    }

    const expMsRaw = source.directLinkExpiresAt ? Date.parse(source.directLinkExpiresAt) : NaN;
    if (!Number.isFinite(expMsRaw)) {
      return {
        hasToken: true as const,
        isUnlimited: false,
        isExpired: false,
        periodSummary:
          typeof source.directLinkValidityDays === 'number' && source.directLinkValidityDays > 0
            ? `${source.directLinkValidityDays} ${source.directLinkValidityDays === 1 ? 'día' : 'días'}`
            : 'Periodo temporal configurado',
        dateRangeLabel: hasActivatedMs ? `Activado el ${formatShortDate(activatedMsRaw)}` : 'Token activo',
        remainingLabel: 'Vigente',
        remainingDaysCount: null as number | null,
        progressPct: null as number | null,
      };
    }

    const nowMs = Date.now();
    const derivedStartMs = hasActivatedMs
      ? activatedMsRaw
      : typeof source.directLinkValidityDays === 'number' && source.directLinkValidityDays > 0
        ? expMsRaw - source.directLinkValidityDays * 24 * 60 * 60 * 1000
        : NaN;
    const totalDays =
      typeof source.directLinkValidityDays === 'number' && source.directLinkValidityDays > 0
        ? source.directLinkValidityDays
        : Number.isFinite(derivedStartMs)
          ? Math.max(1, Math.round((expMsRaw - derivedStartMs) / (24 * 60 * 60 * 1000)))
          : null;

    const periodSummary = totalDays
      ? `${totalDays} ${totalDays === 1 ? 'día' : 'días'}`
      : `Hasta el ${formatShortDate(expMsRaw)}`;
    const dateRangeLabel = Number.isFinite(derivedStartMs)
      ? `Del ${formatShortDate(derivedStartMs)} al ${formatShortDate(expMsRaw)}`
      : `Caduca el ${formatShortDate(expMsRaw)}`;

    const diffMs = expMsRaw - nowMs;
    if (diffMs <= 0) {
      return {
        hasToken: true as const,
        isUnlimited: false,
        isExpired: true,
        periodSummary,
        dateRangeLabel,
        remainingLabel: 'Caducado (0 días)',
        remainingDaysCount: 0,
        progressPct: 0,
      };
    }

    const daysRemaining = Math.ceil(diffMs / (24 * 60 * 60 * 1000));
    const hoursRemaining = Math.max(1, Math.ceil(diffMs / (60 * 60 * 1000)));
    const remainingLabel =
      diffMs < 24 * 60 * 60 * 1000
        ? `Menos de 1 día (${hoursRemaining} h)`
        : daysRemaining === 1
          ? 'Queda 1 día'
          : `Quedan ${daysRemaining} días`;

    const spanMs = Number.isFinite(derivedStartMs) ? Math.max(1, expMsRaw - derivedStartMs) : null;
    const progressPct = spanMs
      ? Math.max(2, Math.min(100, Math.round((diffMs / spanMs) * 100)))
      : null;

    return {
      hasToken: true as const,
      isUnlimited: false,
      isExpired: false,
      periodSummary,
      dateRangeLabel,
      remainingLabel,
      remainingDaysCount: daysRemaining,
      progressPct,
    };
  }, [
    authenticatedRole,
    users,
    loggedUserId,
    loggedUsername,
    userEmail,
    loggedUserDirectAccess,
    trialNoticeClient,
  ]);

  useEffect(() => {
    if (!isLoggedIn || authenticatedRole !== 'client') return;
    if (trialNoticeClient?.trialNoticeEnabled && !trialNoticeShownRef.current) {
      trialNoticeShownRef.current = true;
      setShowTrialNoticeModal(true);
    }
  }, [isLoggedIn, authenticatedRole, trialNoticeClient]);

  // Prevent unauthorized access to Admin tabs or disabled Visor 3D / Visor Web tabs
  useEffect(() => {
    if (
      authenticatedRole !== 'admin' &&
      (activeTab === 'tab-clients-admin' || activeTab === 'tab-settings')
    ) {
      setActiveTab('tab-flights');
    } else if (!canAccessViewer3d && activeTab === 'tab-viewer3d') {
      setActiveTab('tab-flights');
    } else if (!canAccessWebViewer && activeTab === 'tab-web-viewer') {
      setActiveTab('tab-flights');
    }
  }, [authenticatedRole, canAccessViewer3d, canAccessWebViewer, activeTab]);

  const consolidatedQuarryForExport = useMemo<Quarry | null>(() => {
    if (activeQuarry) return activeQuarry;
    if (scopedQuarries.length === 0) return null;
    const uniqueLocations = Array.from(new Set(scopedQuarries.map((q) => q.location).filter(Boolean)));
    return {
      id: 0,
      clientId: activeClient?.id || scopedQuarries[0].clientId,
      name: `Todas las Explotaciones (${scopedQuarries.length})`,
      code: activeClient ? `ALL-${activeClient.cif.replace(/[^A-Z0-9]/gi, '').slice(0, 6)}` : 'INGEODRON-ALL',
      location: uniqueLocations.slice(0, 2).join(' / ') || 'Multi-ubicación',
      status: 'active',
    };
  }, [activeQuarry, scopedQuarries, activeClient]);

  // Strictly single-quarry & single-flight scope for the 3D Viewer (never multiple/all quarries)
  const viewer3DQuarry = useMemo<Quarry | null>(() => {
    if (activeQuarry) return activeQuarry;
    return visibleQuarries[0] || null;
  }, [activeQuarry, visibleQuarries]);

  const viewer3DZones = useMemo(() => {
    if (!viewer3DQuarry) return [];
    return zones.filter((z) => z.quarryId === viewer3DQuarry.id);
  }, [zones, viewer3DQuarry]);

  const viewer3DSurveys = useMemo(() => {
    const zIds = new Set(viewer3DZones.map((z) => z.id));
    return surveys.filter((s) => surveyIntersectsZones(s, zIds));
  }, [surveys, viewer3DZones]);

  const headerSortedViewer3DSurveys = useMemo(
    () => sortSurveysNewestFirst(viewer3DSurveys),
    [viewer3DSurveys]
  );

  const viewer3DFlight = useMemo(() => {
    if (activeFlight && headerSortedViewer3DSurveys.some((s) => s.id === activeFlight.id)) {
      return activeFlight;
    }
    if (activeFlightId === 'multi' && selectedHeaderFlightIds.length > 0) {
      const firstSelected = headerSortedViewer3DSurveys.find((s) =>
        selectedHeaderFlightIds.includes(s.id)
      );
      if (firstSelected) return firstSelected;
    }
    return headerSortedViewer3DSurveys[0];
  }, [activeFlight, activeFlightId, selectedHeaderFlightIds, headerSortedViewer3DSurveys]);

  const viewer3DStockpiles = useMemo(() => {
    const sIds = new Set(viewer3DSurveys.map((s) => s.id));
    return stockpiles.filter((st) => sIds.has(st.surveyId));
  }, [stockpiles, viewer3DSurveys]);

  const viewer3DDeliverables = useMemo(() => {
    if (!viewer3DQuarry) return [];
    return deliverables.filter((d) => d.quarryId === viewer3DQuarry.id);
  }, [deliverables, viewer3DQuarry]);

  const viewer3DDxfOverlay = useMemo(() => {
    if (!viewer3DFlight) return null;
    return flightDxfOverlays.find((o) => o.surveyId === viewer3DFlight.id) || null;
  }, [flightDxfOverlays, viewer3DFlight]);

  // Auto-switch from "Todas las explotaciones" / "Todos los vuelos" / multi-flight to a single quarry/flight on entering Visor 3D
  useEffect(() => {
    if (activeTab !== 'tab-viewer3d') return;
    if (visibleQuarries.length === 0) return;

    if (selectedQuarryId === 'all' || !activeQuarry) {
      selectQuarryRecord(visibleQuarries[0], false);
      return;
    }

    if ((activeFlightId === 'all' || activeFlightId === 'multi') && viewer3DFlight) {
      setActiveFlightId(viewer3DFlight.id);
      setSelectedWebFlightId(viewer3DFlight.id);
      setSelectedHeaderFlightIds([]);
      const targetZone = getSurveyZones(viewer3DFlight, viewer3DZones)[0];
      if (targetZone) {
        setActiveZone(targetZone);
      }
    }
  }, [activeTab, selectedQuarryId, activeQuarry, visibleQuarries, activeFlightId, viewer3DFlight, viewer3DZones]);

  // Default to the first visible quarry unless the user explicitly selected "Todas las explotaciones"
  useEffect(() => {
    if (!isLoggedIn || visibleQuarries.length === 0) return;
    if (visibleQuarries.length === 1 && selectedQuarryId !== visibleQuarries[0].id) {
      selectQuarryRecord(visibleQuarries[0], false);
      return;
    }
    if (
      visibleQuarries.length > 1 &&
      !explicitAllQuarriesRef.current &&
      (selectedQuarryId === 'all' || !visibleQuarries.some((q) => q.id === selectedQuarryId))
    ) {
      selectQuarryRecord(visibleQuarries[0], false);
    }
  }, [isLoggedIn, visibleQuarries, selectedQuarryId]);

  useEffect(() => {
    if (!isLoggedIn) return;
    if (currentSurveys.length === 1) {
      const soleFlight = currentSurveys[0];
      if (activeFlightId !== soleFlight.id) {
        setActiveFlightId(soleFlight.id);
        setSelectedHeaderFlightIds([]);
        const targetZone = getSurveyZones(soleFlight, currentQuarryZones)[0];
        if (targetZone) {
          setActiveZone(targetZone);
        }
      }
    }
  }, [isLoggedIn, currentSurveys, activeFlightId, currentQuarryZones]);

  // Official Deliverables strictly filtered by header selection: Cliente + Explotación + Vuelo
  const officialDeliverables = useMemo(() => {
    if (!hasQuarryScope) return [];

    const expectedClientId =
      authenticatedRole !== 'admin'
        ? loggedClientId
        : adminSelectedClientId !== 'all'
          ? adminSelectedClientId
          : activeQuarry?.clientId ?? null;

    const expectedClient = expectedClientId
      ? clients.find((c) => c.id === expectedClientId) || null
      : null;
    const expectedClientFolder = expectedClient
      ? buildClientFolderName(expectedClient.code, expectedClient.name, expectedClient.id)
      : null;
    const expectedClientCode = expectedClient?.code?.trim().toLowerCase() || '';

    const quarryById = new Map(scopedQuarries.map((q) => [q.id, q]));
    const currentSurveyIds = new Set(currentSurveys.map((s) => s.id));

    return deliverables.filter((d) => {
      // 1. Cliente y Explotación seleccionados en la cabecera
      const matchedQuarry = quarryById.get(Number(d.quarryId));
      if (!matchedQuarry) return false;
      if (expectedClientId !== null && matchedQuarry.clientId !== expectedClientId) {
        return false;
      }
      if (expectedClient && d.isServerStored) {
        const itemCode = d.clientCode?.trim().toLowerCase() || '';
        const folderMatches = Boolean(expectedClientFolder && d.clientFolder === expectedClientFolder);
        const codeMatches = Boolean(expectedClientCode && itemCode && itemCode === expectedClientCode);
        if ((d.clientFolder || itemCode) && !folderMatches && !codeMatches) {
          return false;
        }
      }

      // 2. Vuelo(s) seleccionado(s) en la cabecera
      if (isAllFlights) {
        return d.surveyId ? currentSurveyIds.has(Number(d.surveyId)) : true;
      }

      if (isMultiFlights) {
        return d.surveyId ? headerSelectedSurveyIds.has(Number(d.surveyId)) : false;
      }

      if (!activeFlight) {
        return false;
      }

      return Number(d.surveyId) === activeFlight.id;
    });
  }, [
    deliverables,
    hasQuarryScope,
    authenticatedRole,
    loggedClientId,
    adminSelectedClientId,
    activeQuarry,
    clients,
    scopedQuarries,
    currentSurveys,
    isAllFlights,
    isMultiFlights,
    headerSelectedSurveyIds,
    activeFlight,
  ]);

  // Shared single source of truth for the "Desglose de Acopios por Zona y Vuelo" table AND its PDF export
  // Strictly reflects the flights selected in the header flight selector (filtered by zone if selected)
  const tableFilteredSurveys = useMemo(() => {
    const filteredZoneIds = new Set(filteredQuarryZones.map((z) => z.id));
    return headerSelectedSurveys.filter((s) => surveyIntersectsZones(s, filteredZoneIds));
  }, [filteredQuarryZones, headerSelectedSurveys]);

  const tableSortedStockpileRows = useMemo(() => {
    const targetSurveyIds = new Set(tableFilteredSurveys.map((s) => s.id));
    const filteredZoneIds = new Set(filteredQuarryZones.map((z) => z.id));
    const rawRows = currentStockpiles
      .filter((st) => {
        if (!targetSurveyIds.has(st.surveyId)) return false;
        const survey = currentSurveyByIdMap.get(st.surveyId);
        return stockpileMatchesZoneIds(st, survey, filteredZoneIds);
      })
      .map((st) => {
        const survey = currentSurveyByIdMap.get(st.surveyId);
        const stockpileZones = getStockpileZones(st, survey, currentQuarryZones);
        const zone = stockpileZones[0];
        return { st, survey, zone, zones: stockpileZones };
      });

    return sortRowsBy(rawRows, stockpilesTableSort, (r, key) => {
      switch (key) {
        case 'code':
          return r.st.code;
        case 'name':
          return r.st.name;
        case 'flight':
          return r.survey?.flightCode || '';
        case 'zone':
          return formatStockpileZonesLabel(r.st, r.survey, currentQuarryZones);
        case 'material':
          return r.st.material;
        case 'density':
          return r.st.densityTonM3 || 1.68;
        case 'fill':
          return r.st.fillVolumeM3;
        case 'cut':
          return r.st.cutVolumeM3;
        case 'net':
          return r.st.netVolumeM3;
        case 'costPerTon':
          return typeof r.st.costPerTonEur === 'number' &&
            Number.isFinite(r.st.costPerTonEur) &&
            r.st.costPerTonEur > 0
            ? r.st.costPerTonEur
            : null;
        case 'totalCost':
          return typeof r.st.costPerTonEur === 'number' &&
            Number.isFinite(r.st.costPerTonEur) &&
            r.st.costPerTonEur > 0
            ? Math.round(Math.abs(r.st.tonnageEst || 0) * r.st.costPerTonEur * 100) / 100
            : null;
        default:
          return '';
      }
    });
  }, [
    tableFilteredSurveys,
    filteredQuarryZones,
    currentStockpiles,
    currentSurveyByIdMap,
    currentQuarryZones,
    stockpilesTableSort,
  ]);

  const tableFilteredStockpiles = useMemo(
    () => tableSortedStockpileRows.map((r) => r.st),
    [tableSortedStockpileRows]
  );

  const tableFilteredZones = useMemo(() => {
    if (tableSortedStockpileRows.length > 0) {
      const rowZoneIds = new Set(
        tableSortedStockpileRows.flatMap((r) =>
          r.zones && r.zones.length > 0
            ? r.zones.map((z) => z.id)
            : r.zone
              ? [r.zone.id]
              : r.survey
                ? getSurveyZoneIds(r.survey)
                : []
        )
      );
      return filteredQuarryZones.filter((z) => rowZoneIds.has(z.id));
    }
    if (tableFilteredSurveys.length > 0) {
      const surveyZoneIds = new Set(
        tableFilteredSurveys.flatMap((s) => getSurveyZoneIds(s))
      );
      return filteredQuarryZones.filter((z) => surveyZoneIds.has(z.id));
    }
    return [];
  }, [filteredQuarryZones, tableSortedStockpileRows, tableFilteredSurveys]);

  const dashboardBreakdownZoneGroups = useMemo(() => {
    interface ZoneTableGroup {
      key: string;
      hasZone: boolean;
      label: string;
      codeLabel: string;
      quarryLabel: string;
      sortKey: string;
      zones: Zone[];
      rows: typeof tableSortedStockpileRows;
      surveys: Survey[];
      stockpiles: Stockpile[];
      sumFill: number;
      sumCut: number;
      sumNet: number;
      sumTon: number;
      sumArea: number;
      hasCost: boolean;
      sumTotalCost: number;
    }

    const groupsMap = new Map<string, Omit<ZoneTableGroup, 'surveys' | 'stockpiles' | 'sumFill' | 'sumCut' | 'sumNet' | 'sumTon' | 'sumArea' | 'hasCost' | 'sumTotalCost'>>();
    tableSortedStockpileRows.forEach((row) => {
      const linkedZones =
        row.zones && row.zones.length > 0
          ? row.zones
          : row.zone
            ? [row.zone]
            : [];
      const sortedLinked = [...linkedZones].sort((a, b) =>
        (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true })
      );
      const hasZone = sortedLinked.length > 0;
      const key = hasZone
        ? `zone-${sortedLinked.map((z) => z.id).sort((a, b) => a - b).join('-')}`
        : 'unassigned';
      let grp = groupsMap.get(key);
      if (!grp) {
        const label = hasZone
          ? sortedLinked.map((z) => z.name).join(' · ')
          : 'Sin zona asignada';
        const codeLabel = sortedLinked
          .map((z) => z.code)
          .filter(Boolean)
          .join(' · ');
        const quarryLabel = Array.from(
          new Set(
            sortedLinked
              .map((z) => quarryByIdMap.get(z.quarryId)?.name)
              .filter((qName): qName is string => Boolean(qName))
          )
        ).join(', ');
        grp = {
          key,
          hasZone,
          label,
          codeLabel,
          quarryLabel,
          sortKey: hasZone
            ? sortedLinked.map((z) => `${z.code} ${z.name}`).join(' ')
            : 'zzzz-unassigned',
          zones: sortedLinked,
          rows: [],
        };
        groupsMap.set(key, grp);
      }
      grp.rows.push(row);
    });

    return Array.from(groupsMap.values())
      .sort((a, b) => {
        if (a.hasZone !== b.hasZone) return a.hasZone ? -1 : 1;
        const cmp = a.sortKey.localeCompare(b.sortKey, 'es', { numeric: true });
        return stockpilesTableSort?.key === 'zone' &&
          stockpilesTableSort.direction === 'desc'
          ? -cmp
          : cmp;
      })
      .map((grp): ZoneTableGroup => {
        const seenSurveyIds = new Set<number>();
        const groupSurveys: Survey[] = [];
        grp.rows.forEach((r) => {
          if (r.survey && !seenSurveyIds.has(r.survey.id)) {
            seenSurveyIds.add(r.survey.id);
            groupSurveys.push(r.survey);
          }
        });
        const sumFill = grp.rows.reduce((acc, r) => acc + r.st.fillVolumeM3, 0);
        const sumCut = grp.rows.reduce((acc, r) => acc + r.st.cutVolumeM3, 0);
        const sumNet = sumFill - sumCut;
        const sumTon =
          Math.round(grp.rows.reduce((acc, r) => acc + r.st.tonnageEst, 0) * 10) / 10;
        const sumArea = grp.rows.reduce((acc, r) => {
          const area =
            r.st.areaM2 ??
            Math.round(
              Math.max(Math.abs(r.st.fillVolumeM3 || 0), Math.abs(r.st.cutVolumeM3 || 0)) / 6.2
            );
          return acc + area;
        }, 0);
        const hasCost = grp.rows.some(
          (r) =>
            typeof r.st.costPerTonEur === 'number' &&
            Number.isFinite(r.st.costPerTonEur) &&
            r.st.costPerTonEur > 0
        );
        const sumTotalCost =
          Math.round(
            grp.rows.reduce((acc, r) => {
              if (
                typeof r.st.costPerTonEur === 'number' &&
                Number.isFinite(r.st.costPerTonEur) &&
                r.st.costPerTonEur > 0
              ) {
                return acc + Math.abs(r.st.tonnageEst || 0) * r.st.costPerTonEur;
              }
              return acc;
            }, 0) * 100
          ) / 100;

        return {
          ...grp,
          surveys: groupSurveys,
          stockpiles: grp.rows.map((r) => r.st),
          sumFill,
          sumCut,
          sumNet,
          sumTon,
          sumArea,
          hasCost,
          sumTotalCost,
        };
      });
  }, [tableSortedStockpileRows, quarryByIdMap, stockpilesTableSort]);

  const dashboardComparisonData = useMemo(() => {
    const chronSurveys = [...tableFilteredSurveys].sort(
      (a, b) => a.surveyDate.localeCompare(b.surveyDate) || a.id - b.id
    );
    const zoneBlocks = tableFilteredZones
      .map((z) => {
        const zSurveys = chronSurveys.filter((s) => surveyHasZone(s, z.id));
        if (zSurveys.length === 0) return null;
        const zSurveyIds = new Set(zSurveys.map((s) => s.id));
        const zStockpiles = tableFilteredStockpiles.filter(
          (st) => zSurveyIds.has(st.surveyId) && (!st.zoneId || st.zoneId === z.id)
        );
        const compRows = buildZoneComparativeStockpiles(
          z,
          zStockpiles,
          zSurveys.length >= 2 ? zSurveys : chronSurveys
        );
        const quarryName = quarryByIdMap.get(z.quarryId)?.name || '';
        return {
          key: `zone-${z.id}`,
          zone: z,
          zSurveys,
          zStockpiles,
          quarryName,
          compRows,
        };
      })
      .filter(
        (
          block
        ): block is {
          key: string;
          zone: Zone;
          zSurveys: Survey[];
          zStockpiles: Stockpile[];
          quarryName: string;
          compRows: ReturnType<typeof buildZoneComparativeStockpiles>;
        } => Boolean(block && block.compRows.length > 0)
      );
    return { chronSurveys, zoneBlocks };
  }, [tableFilteredSurveys, tableFilteredZones, tableFilteredStockpiles, quarryByIdMap]);

  const isComparisonViewActive =
    stockpilesTableViewMode === 'comparison' && tableFilteredSurveys.length >= 2;
  const activeDashboardZoneKeys = useMemo(
    () =>
      isComparisonViewActive
        ? dashboardComparisonData.zoneBlocks.map((b) => b.key)
        : dashboardBreakdownZoneGroups.map((g) => g.key),
    [isComparisonViewActive, dashboardComparisonData.zoneBlocks, dashboardBreakdownZoneGroups]
  );
  const isMultiZoneSeparated = activeDashboardZoneKeys.length > 1;

  const tableFilterSummary = useMemo(() => {
    const flightPart = isAllFlights
      ? 'Todos los vuelos'
      : isMultiFlights
        ? `${headerSelectedSurveys.length} vuelos (${headerMultiFlightPreview})`
        : `Vuelo (${activeFlight?.flightCode || 'N/D'})`;
    if (isSingleZoneQuarry) {
      return `Filtro tabla: ${activeQuarry?.name || 'Explotación'} · ${flightPart}`;
    }
    const zonePart =
      selectedZoneFilterIds.length === 0
        ? 'Todas las zonas'
        : filteredQuarryZones.length === 1
          ? `Zona ${filteredQuarryZones[0].name}`
          : `${filteredQuarryZones.length} zonas (${filteredQuarryZones
              .slice(0, 2)
              .map((z) => z.code)
              .join(', ')}${filteredQuarryZones.length > 2 ? '…' : ''})`;
    return `Filtro tabla: ${zonePart} · ${flightPart}`;
  }, [
    isSingleZoneQuarry,
    activeQuarry?.name,
    selectedZoneFilterIds.length,
    filteredQuarryZones,
    isAllFlights,
    isMultiFlights,
    headerSelectedSurveys.length,
    headerMultiFlightPreview,
    activeFlight,
  ]);

  // Zone Create & Edit (1 Quarry -> 1..N Zones unique to that Quarry)
  const handleOpenAddZone = () => {
    const defaultQuarry = activeQuarry || scopedQuarries[0];
    if (!defaultQuarry) return;
    setModalZoneData({
      id: 'new',
      quarryId: defaultQuarry.id,
      name: '',
      code: `ZON-${Math.floor(100 + Math.random() * 900)}`,
      status: 'active',
    });
    setModalZoneExistingPhotoUrl(undefined);
    setModalZoneExistingPhotoFileName(undefined);
    setPendingZonePhotoFile(null);
    setRemoveZonePhoto(false);
    setShowZoneModal(true);
  };

  const handleOpenEditZone = (zone: Zone) => {
    setModalZoneData({
      id: zone.id.toString(),
      quarryId: zone.quarryId,
      name: zone.name,
      code: zone.code,
      status: zone.status || 'active',
    });
    setModalZoneExistingPhotoUrl(zone.photoUrl);
    setModalZoneExistingPhotoFileName(zone.photoFileName);
    setPendingZonePhotoFile(null);
    setRemoveZonePhoto(false);
    setShowZoneModal(true);
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetQuarry =
      quarries.find((q) => q.id === Number(modalZoneData.quarryId)) ||
      activeQuarry ||
      scopedQuarries[0];
    if (!targetQuarry) return;
    const ownerClient = clients.find((c) => c.id === targetQuarry.clientId);

    try {
      if (currentUserRole !== 'admin') {
        showToast('Acceso Limitado', 'Solo el administrador puede crear o editar zonas.');
        return;
      } else if (modalZoneData.id === 'new') {
        const createdZone = localDataStore.createZone({
          quarryId: targetQuarry.id,
          name: modalZoneData.name.trim(),
          code: modalZoneData.code.trim() || `ZON-${Math.floor(100 + Math.random() * 900)}`,
          status: modalZoneData.status,
        });
        if (pendingZonePhotoFile) {
          try {
            const uploaded = await uploadZonePhoto({
              zoneId: createdZone.id,
              file: pendingZonePhotoFile,
              zoneCode: createdZone.code,
              zoneName: createdZone.name,
              quarryId: targetQuarry.id,
              clientId: ownerClient?.id,
              clientCode: ownerClient?.code,
              clientName: ownerClient?.name,
            });
            localDataStore.updateZone(createdZone.id, {
              photoUrl: uploaded.photoUrl,
              photoFileName: uploaded.photoFileName,
            });
          } catch (photoErr: any) {
            showToast(
              'Zona Creada (Aviso de Foto)',
              photoErr?.message || 'La zona se creó, pero no se pudo subir su fotografía.'
            );
          }
        } else {
          showToast('Zona Creada', `Zona "${modalZoneData.name.trim()}" registrada en ${targetQuarry.name}.`);
        }
      } else {
        const zId = parseInt(modalZoneData.id, 10);
        const zoneCode = modalZoneData.code.trim();
        const zoneName = modalZoneData.name.trim();
        localDataStore.updateZone(zId, {
          name: zoneName,
          code: zoneCode,
          status: modalZoneData.status,
        });
        if (pendingZonePhotoFile) {
          try {
            const uploaded = await uploadZonePhoto({
              zoneId: zId,
              file: pendingZonePhotoFile,
              zoneCode,
              zoneName,
              quarryId: targetQuarry.id,
              clientId: ownerClient?.id,
              clientCode: ownerClient?.code,
              clientName: ownerClient?.name,
            });
            localDataStore.updateZone(zId, {
              photoUrl: uploaded.photoUrl,
              photoFileName: uploaded.photoFileName,
            });
          } catch (photoErr: any) {
            showToast(
              'Aviso de Fotografía',
              photoErr?.message || 'Se guardaron los datos de la zona, pero falló la subida de la foto.'
            );
          }
        } else if (removeZonePhoto) {
          await deleteZonePhotoServer(zId);
          localDataStore.updateZone(zId, {
            photoUrl: undefined,
            photoFileName: undefined,
          });
        }
        showToast('Zona Actualizada', `Zona "${zoneName}" guardada correctamente.`);
      }
      setPendingZonePhotoFile(null);
      setRemoveZonePhoto(false);
      setShowZoneModal(false);
      await fetchData();
    } catch (err: any) {
      showToast('Error de Zona', err.message || 'No se pudo guardar la zona.');
    }
  };

  const handleDeleteZone = (zone: Zone) => {
    if (authenticatedRole !== 'admin' || currentUserRole !== 'admin') return;
    const zSurveys = surveys.filter((s) => surveyHasZone(s, zone.id));
    const exclusiveSurveys = zSurveys.filter(
      (s) => getSurveyZoneIds(s).filter((zId) => zId !== zone.id).length === 0
    );
    const sharedSurveysCount = zSurveys.length - exclusiveSurveys.length;
    const exclusiveSurveyIds = new Set(exclusiveSurveys.map((s) => s.id));
    const zStockpiles = stockpiles.filter((st) => exclusiveSurveyIds.has(st.surveyId));
    const zDeliverablesCount = deliverables.filter(
      (d) => d.surveyId !== undefined && exclusiveSurveyIds.has(d.surveyId)
    ).length;

    const details: string[] = [
      `Se eliminará la zona "${zone.name}" (${zone.code}) del listado de zonas.`,
      exclusiveSurveys.length > 0
        ? `Se borrarán ${exclusiveSurveys.length} vuelo(s) exclusivos y sus carpetas asociadas.`
        : sharedSurveysCount > 0
          ? `Se desvinculará esta zona de ${sharedSurveysCount} vuelo(s) compartidos con otras zonas (sin borrar los vuelos).`
          : 'No hay vuelos vinculados a esta zona.',
    ];
    if (exclusiveSurveys.length > 0 && sharedSurveysCount > 0) {
      details.push(
        `${sharedSurveysCount} vuelo(s) compartidos con otras zonas conservarán sus datos y archivos.`
      );
    }
    if (zStockpiles.length > 0) {
      details.push(`Se eliminarán ${zStockpiles.length} acopio(s) asociados a esos vuelos.`);
    }
    if (zDeliverablesCount > 0) {
      details.push(`Se eliminarán ${zDeliverablesCount} entregable(s) y archivos del servidor.`);
    }

    setConfirmDialog({
      open: true,
      title: 'Eliminar Zona y Vuelos Vinculados',
      message: `¿Seguro que deseas eliminar la zona "${zone.name}"? Esta acción no se puede deshacer.`,
      details,
      confirmLabel: 'Eliminar Zona',
      onConfirm: async () => {
        const zQuarry = quarries.find((q) => q.id === zone.quarryId);
        const zClient = zQuarry ? clients.find((c) => c.id === zQuarry.clientId) : undefined;
        await cleanupZoneStorage({
          zone,
          quarry: zQuarry,
          client: zClient,
          surveys: exclusiveSurveys,
          stockpiles: zStockpiles,
        });
        const result = localDataStore.deleteZone(zone.id);
        setSelectedZoneFilterIds((prev) => prev.filter((id) => id !== zone.id));
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        await fetchData();
        showToast(
          'Zona Eliminada',
          result.deletedSurveysCount > 0
            ? `Se ha borrado "${zone.name}" junto con ${result.deletedSurveysCount} vuelo(s) exclusivos y ${result.deletedStockpilesCount} acopio(s).`
            : `La zona "${zone.name}" ha sido eliminada.`
        );
      },
    });
  };

  // Stockpile (Acopio) Create & Edit (1 Survey -> 1..N Stockpiles)
  const clearPendingStockpilePhoto = () => {
    if (pendingStockpilePhotoPreview && pendingStockpilePhotoPreview.startsWith('blob:')) {
      URL.revokeObjectURL(pendingStockpilePhotoPreview);
    }
    setPendingStockpilePhotoFile(null);
    setPendingStockpilePhotoPreview('');
  };

  const resolveStockpileUploadContext = (surveyId: number) => {
    const survey = surveys.find((s) => s.id === surveyId);
    const zone = survey ? getSurveyZones(survey, zones)[0] : undefined;
    const quarry = zone ? quarries.find((q) => q.id === zone.quarryId) : undefined;
    const client = quarry ? clients.find((c) => c.id === quarry.clientId) : undefined;
    return {
      surveyId,
      clientId: client?.id ?? quarry?.clientId,
      clientCode: client?.code,
      clientName: client?.name,
      flightCode: survey?.flightCode,
      flightNotes: survey?.notes,
    };
  };

  const handleSelectModalStockpilePhoto = (file: File | null | undefined) => {
    if (!file) return;
    try {
      validateStockpilePhotoFile(file);
      if (pendingStockpilePhotoPreview && pendingStockpilePhotoPreview.startsWith('blob:')) {
        URL.revokeObjectURL(pendingStockpilePhotoPreview);
      }
      const objectUrl = URL.createObjectURL(file);
      setPendingStockpilePhotoFile(file);
      setPendingStockpilePhotoPreview(objectUrl);
      setModalStockpileData((prev) => ({
        ...prev,
        photoFileName: buildRenamedStockpilePhotoFileName(prev.zoneName, prev.name, file.name),
      }));
    } catch (err: any) {
      showToast('Imagen no válida', err.message || 'Selecciona una imagen JPG, PNG o WebP válida.');
    }
  };

  const handleQuickUploadStockpilePhoto = async (stockpile: Stockpile, file: File | null | undefined) => {
    if (!file || currentUserRole !== 'admin') return;
    try {
      setUploadingStockpilePhotoId(stockpile.id);
      const ctx = resolveStockpileUploadContext(stockpile.surveyId);
      const uploaded = await uploadStockpilePhoto({
        stockpileId: stockpile.id,
        file,
        stockpileName: stockpile.name,
        stockpileCode: stockpile.code,
        ...ctx,
      });
      localDataStore.updateStockpile(stockpile.id, {
        photoUrl: uploaded.photoUrl,
        photoFileName: uploaded.photoFileName,
      });
      await fetchData();
      showToast(
        'Fotografía Guardada',
        `Foto "${uploaded.photoFileName}" asociada al acopio ${stockpile.name}.`
      );
    } catch (err: any) {
      showToast('Error al Subir Foto', err.message || 'No se pudo subir la fotografía del acopio.');
    } finally {
      setUploadingStockpilePhotoId(null);
    }
  };

  const handleDownloadStockpilePhoto = async (
    stockpile: Pick<Stockpile, 'id' | 'code' | 'name' | 'photoUrl' | 'photoFileName'>
  ) => {
    try {
      const fileName = await downloadStockpilePhoto(stockpile);
      showToast('Foto Descargada', `Fotografía "${fileName}" descargada correctamente.`);
    } catch (err: any) {
      showToast('Error al Descargar Foto', err.message || 'No se pudo descargar la fotografía del acopio.');
    }
  };

  const handleOpenAddStockpile = (presetSurveyId?: number) => {
    const targetSurveyId = presetSurveyId || activeFlight?.id || currentSurveys[0]?.id;
    if (!targetSurveyId) {
      showToast('Vuelo Requerido', 'Primero debes registrar un vuelo en una zona para añadir acopios.');
      return;
    }
    const targetSurvey = currentSurveys.find((s) => s.id === targetSurveyId);
    const targetZones = targetSurvey ? getSurveyZones(targetSurvey, currentQuarryZones) : [];
    const presetZoneId =
      selectedZoneFilterIds.length === 1 && targetZones.some((z) => z.id === selectedZoneFilterIds[0])
        ? selectedZoneFilterIds[0]
        : activeZone && targetZones.some((z) => z.id === activeZone.id)
          ? activeZone.id
          : targetZones[0]?.id || 0;
    clearPendingStockpilePhoto();
    setModalStockpileData({
      id: 'new',
      surveyId: targetSurveyId,
      zoneId: presetZoneId,
      zoneName: '',
      name: `ACO-${targetSurveyId}-${Math.floor(10 + Math.random() * 90)}`,
      stockpileType: 'stockpile',
      baseElevationM: 115.0,
      areaM2: 2980,
      material: 'Grava 20/40',
      densidad: 1.68,
      costPerTonEur: '',
      relleno: 18500,
      desmonte: 0,
      notes: '',
      photoUrl: '',
      photoFileName: '',
    });
    setShowStockpileModal(true);
  };

  const handleOpenEditStockpile = (stockpile: Stockpile) => {
    clearPendingStockpilePhoto();
    const fallbackArea = Math.max(
      25,
      Math.round(Math.max(Math.abs(stockpile.fillVolumeM3 || 0), Math.abs(stockpile.cutVolumeM3 || 0)) / 6.2)
    );
    const parentSurvey = currentSurveys.find((s) => s.id === stockpile.surveyId);
    const parentZones = parentSurvey ? getSurveyZones(parentSurvey, currentQuarryZones) : [];
    const resolvedZoneId =
      stockpile.zoneId && stockpile.zoneId > 0
        ? stockpile.zoneId
        : parentZones.length === 1
          ? parentZones[0].id
          : 0;
    setModalStockpileData({
      id: stockpile.id.toString(),
      surveyId: stockpile.surveyId,
      zoneId: resolvedZoneId,
      zoneName: stockpile.name,
      name: stockpile.code,
      stockpileType: stockpile.stockpileType || 'stockpile',
      baseElevationM: stockpile.baseElevationM ?? 115.0,
      areaM2: stockpile.areaM2 ?? fallbackArea,
      material: stockpile.material,
      densidad: stockpile.densityTonM3 || 1.68,
      costPerTonEur:
        typeof stockpile.costPerTonEur === 'number' &&
        Number.isFinite(stockpile.costPerTonEur) &&
        stockpile.costPerTonEur >= 0
          ? String(stockpile.costPerTonEur)
          : '',
      relleno: stockpile.fillVolumeM3,
      desmonte: stockpile.cutVolumeM3,
      notes: stockpile.notes || '',
      photoUrl: stockpile.photoUrl || '',
      photoFileName: stockpile.photoFileName || '',
    });
    setShowStockpileModal(true);
  };

  const handleQuickUpdateStockpileDensity = async (stockpile: Stockpile, nextDensity: number) => {
    try {
      const clamped = Math.max(0.1, Math.min(10, Math.round(nextDensity * 100) / 100));
      if (currentUserRole !== 'admin') {
        const resp = await fetch(`/api/stockpiles/${stockpile.id}/material`, {
          method: 'PATCH',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ densityTonM3: clamped }),
        });
        const payload = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(payload?.error || 'No se pudo guardar la densidad en el servidor.');
        }
      }
      const updated = localDataStore.updateStockpile(stockpile.id, { densityTonM3: clamped });
      await fetchData();
      if (updated) {
        showToast(
          'Densidad Actualizada',
          `${stockpile.name}: ${formatEsNumber(clamped, 2)} t/m³ → ${formatEsNumber(updated.tonnageEst, 1)} t`
        );
      }
    } catch (err: any) {
      showToast('Error de Densidad', err.message || 'No se pudo actualizar la densidad.');
    }
  };

  const handleQuickUpdateStockpileCost = async (
    stockpile: Stockpile,
    nextCostPerTonEur: number | undefined
  ) => {
    try {
      if (currentUserRole !== 'admin') {
        const resp = await fetch(`/api/stockpiles/${stockpile.id}/material`, {
          method: 'PATCH',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ costPerTonEur: nextCostPerTonEur ?? null }),
        });
        const payload = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(payload?.error || 'No se pudo guardar el coste por tonelada en el servidor.');
        }
      }
      const updated = localDataStore.updateStockpile(stockpile.id, {
        costPerTonEur: nextCostPerTonEur,
      });
      await fetchData();
      if (updated) {
        if (nextCostPerTonEur !== undefined) {
          const totalCostEur =
            Math.round(Math.abs(updated.tonnageEst || 0) * nextCostPerTonEur * 100) / 100;
          showToast(
            'Coste Actualizado',
            `${stockpile.name}: ${formatEsNumber(nextCostPerTonEur, 2)} €/t → ${formatEsNumber(totalCostEur, 2)} €`
          );
        } else {
          showToast('Coste Eliminado', `${stockpile.name}: sin coste asignado`);
        }
      }
    } catch (err: any) {
      showToast('Error de Coste', err.message || 'No se pudo actualizar el coste por tonelada.');
    }
  };

  const handleQuickMoveStockpileZone = async (stockpile: Stockpile, targetZoneId: number) => {
    if (currentUserRole !== 'admin' || !targetZoneId) return;
    const linkedSurvey =
      currentSurveys.find((s) => s.id === stockpile.surveyId) ||
      surveys.find((s) => s.id === stockpile.surveyId);
    const currentZoneId =
      stockpile.zoneId && stockpile.zoneId > 0
        ? stockpile.zoneId
        : linkedSurvey
          ? getSurveyZones(linkedSurvey, currentQuarryZones.length > 0 ? currentQuarryZones : zones)[0]?.id
          : undefined;
    if (currentZoneId === targetZoneId) return;
    try {
      const result = localDataStore.moveStockpileToZone(stockpile.id, targetZoneId);
      await fetchData();
      showToast(
        'Zona del Acopio Actualizada',
        `"${stockpile.name}" movido a "${result.targetZone.name}" (${result.targetZone.code}).${
          result.linkedFlightToZone
            ? ` El vuelo ${result.targetSurvey.flightCode} quedó vinculado también a esta zona.`
            : ''
        }`
      );
    } catch (err: any) {
      showToast(
        'No se pudo cambiar la zona',
        err.message || 'Solo se puede cambiar un acopio a otra zona dentro de la misma cantera y cliente.'
      );
    }
  };

  const handleSaveStockpile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!hasQuarryScope) return;

    const density = Math.max(0.1, Math.min(10, Number(modalStockpileData.densidad) || 1.68));
    const baseElev = Number(modalStockpileData.baseElevationM) || 0;
    const fillVol = Number(modalStockpileData.relleno) || 0;
    const cutVol = Number(modalStockpileData.desmonte) || 0;
    const netVol = fillVol - cutVol;
    const calculatedTonnage = Math.round(Math.abs(netVol) * density * 10) / 10;

    const rawCostStr = String(modalStockpileData.costPerTonEur ?? '').trim().replace(',', '.');
    const parsedCostVal = rawCostStr === '' ? NaN : Number(rawCostStr);
    const nextCostPerTonEur =
      rawCostStr !== '' && Number.isFinite(parsedCostVal) && parsedCostVal >= 0
        ? Math.round(parsedCostVal * 100) / 100
        : undefined;

    try {
      if (currentUserRole !== 'admin') {
        if (modalStockpileData.id === 'new') {
          showToast('Acceso Limitado', 'Solo el administrador puede crear nuevos acopios.');
          return;
        }
        const stId = parseInt(modalStockpileData.id, 10);
        const nextMaterial = modalStockpileData.material.trim() || 'Material personalizado';
        const resp = await fetch(`/api/stockpiles/${stId}/material`, {
          method: 'PATCH',
          headers: getAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({
            material: nextMaterial,
            densityTonM3: density,
            costPerTonEur: nextCostPerTonEur ?? null,
          }),
        });
        const payload = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          throw new Error(payload?.error || 'No se pudo guardar el material en el servidor.');
        }
        const savedStockpile: Stockpile | undefined = payload?.stockpile;
        const resolvedMaterial = savedStockpile?.material || nextMaterial;
        const resolvedDensity = savedStockpile?.densityTonM3 ?? density;
        const resolvedCost = savedStockpile?.costPerTonEur;

        const updated = localDataStore.updateStockpile(stId, {
          material: resolvedMaterial,
          densityTonM3: resolvedDensity,
          costPerTonEur: resolvedCost,
        });
        const finalTons = savedStockpile?.tonnageEst ?? updated?.tonnageEst ?? calculatedTonnage;
        const costInfo =
          resolvedCost !== undefined
            ? ` · Coste: ${formatEsNumber(resolvedCost, 2)} €/t (Total ${formatEsNumber(
                Math.round(Math.abs(finalTons) * resolvedCost * 100) / 100,
                2
              )} €)`
            : '';
        showToast(
          'Material y Densidad Actualizados',
          `${modalStockpileData.zoneName}: ${resolvedMaterial} (${formatEsNumber(resolvedDensity, 2)} t/m³) → ${formatEsNumber(finalTons, 1)} t${costInfo}.`
        );
      } else if (modalStockpileData.id === 'new') {
        const targetSurveyId = Number(modalStockpileData.surveyId);
        const targetSurvey =
          currentSurveys.find((s) => s.id === targetSurveyId) ||
          surveys.find((s) => s.id === targetSurveyId);
        const validFlightZones = targetSurvey
          ? getSurveyZones(targetSurvey, currentQuarryZones.length > 0 ? currentQuarryZones : zones)
          : [];
        const targetQuarryId = validFlightZones[0]?.quarryId ?? activeQuarry?.id;
        const targetQuarry =
          targetQuarryId !== undefined
            ? quarries.find((q) => q.id === targetQuarryId)
            : activeQuarry;
        const sameQuarryZones =
          targetQuarryId !== undefined
            ? zones.filter(
                (z) =>
                  z.quarryId === targetQuarryId &&
                  (!targetQuarry ||
                    quarries.find((q) => q.id === z.quarryId)?.clientId === targetQuarry.clientId)
              )
            : validFlightZones;
        const candidateZoneId = Number(modalStockpileData.zoneId) || 0;
        const targetZoneId =
          candidateZoneId > 0 && sameQuarryZones.some((z) => z.id === candidateZoneId)
            ? candidateZoneId
            : validFlightZones.length === 1
              ? validFlightZones[0].id
              : undefined;
        const targetCode =
          modalStockpileData.name.trim() || `ACO-${targetSurveyId}-${Math.floor(10 + Math.random() * 90)}`;
        const created = localDataStore.createStockpile({
          surveyId: targetSurveyId,
          ...(targetZoneId !== undefined ? { zoneId: targetZoneId } : {}),
          name: modalStockpileData.zoneName.trim(),
          code: targetCode,
          stockpileType: modalStockpileData.stockpileType,
          material: modalStockpileData.material.trim(),
          densityTonM3: density,
          costPerTonEur: nextCostPerTonEur,
          baseElevationM: baseElev,
          areaM2: Math.max(0, Math.round(Number(modalStockpileData.areaM2) || 0)),
          fillVolumeM3: fillVol,
          cutVolumeM3: cutVol,
          notes: modalStockpileData.notes.trim(),
        });
        if (pendingStockpilePhotoFile) {
          const ctx = resolveStockpileUploadContext(targetSurveyId);
          const uploaded = await uploadStockpilePhoto({
            stockpileId: created.id,
            file: pendingStockpilePhotoFile,
            stockpileName: created.name,
            stockpileCode: created.code,
            ...ctx,
          });
          localDataStore.updateStockpile(created.id, {
            photoUrl: uploaded.photoUrl,
            photoFileName: uploaded.photoFileName,
          });
        }
        showToast(
          'Acopio Registrado',
          `Acopio '${modalStockpileData.zoneName.trim()}' añadido al vuelo (${formatEsNumber(density, 2)} t/m³ → ${formatEsNumber(calculatedTonnage)} t).`
        );
      } else {
        const stId = parseInt(modalStockpileData.id, 10);
        const targetSurveyId = Number(modalStockpileData.surveyId);
        const targetSurvey =
          currentSurveys.find((s) => s.id === targetSurveyId) ||
          surveys.find((s) => s.id === targetSurveyId);
        const validFlightZones = targetSurvey
          ? getSurveyZones(targetSurvey, currentQuarryZones.length > 0 ? currentQuarryZones : zones)
          : [];
        const targetQuarryId = validFlightZones[0]?.quarryId ?? activeQuarry?.id;
        const targetQuarry =
          targetQuarryId !== undefined
            ? quarries.find((q) => q.id === targetQuarryId)
            : activeQuarry;
        const sameQuarryZones =
          targetQuarryId !== undefined
            ? zones.filter(
                (z) =>
                  z.quarryId === targetQuarryId &&
                  (!targetQuarry ||
                    quarries.find((q) => q.id === z.quarryId)?.clientId === targetQuarry.clientId)
              )
            : validFlightZones;
        const candidateZoneId = Number(modalStockpileData.zoneId) || 0;
        const targetZoneId =
          candidateZoneId > 0 && sameQuarryZones.some((z) => z.id === candidateZoneId)
            ? candidateZoneId
            : validFlightZones.length === 1
              ? validFlightZones[0].id
              : undefined;
        const prevStockpile = stockpiles.find((s) => s.id === stId);
        let nextPhotoUrl: string | undefined = modalStockpileData.photoUrl || undefined;
        let nextPhotoFileName: string | undefined = modalStockpileData.photoFileName || undefined;

        if (pendingStockpilePhotoFile) {
          const ctx = resolveStockpileUploadContext(targetSurveyId);
          const uploaded = await uploadStockpilePhoto({
            stockpileId: stId,
            file: pendingStockpilePhotoFile,
            stockpileName: modalStockpileData.zoneName.trim(),
            stockpileCode: modalStockpileData.name.trim(),
            ...ctx,
          });
          nextPhotoUrl = uploaded.photoUrl;
          nextPhotoFileName = uploaded.photoFileName;
        } else if (!nextPhotoUrl && prevStockpile?.photoUrl) {
          await deleteStockpilePhotoServer(stId);
          nextPhotoUrl = undefined;
          nextPhotoFileName = undefined;
        }

        localDataStore.updateStockpile(stId, {
          surveyId: targetSurveyId,
          zoneId: targetZoneId,
          name: modalStockpileData.zoneName.trim(),
          code: modalStockpileData.name.trim(),
          stockpileType: modalStockpileData.stockpileType,
          baseElevationM: baseElev,
          areaM2: Math.max(0, Math.round(Number(modalStockpileData.areaM2) || 0)),
          material: modalStockpileData.material.trim(),
          densityTonM3: density,
          costPerTonEur: nextCostPerTonEur,
          fillVolumeM3: fillVol,
          cutVolumeM3: cutVol,
          notes: modalStockpileData.notes.trim(),
          photoUrl: nextPhotoUrl,
          photoFileName: nextPhotoFileName,
        });
        showToast(
          'Acopio Actualizado',
          `${modalStockpileData.zoneName} actualizado (${formatEsNumber(density, 2)} t/m³ → ${formatEsNumber(calculatedTonnage)} t).`
        );
      }

      clearPendingStockpilePhoto();
      setShowStockpileModal(false);
      await fetchData();
    } catch (err: any) {
      showToast('Error en Acopio', err.message || 'No se pudo guardar el acopio.');
    }
  };

  const handleDeleteStockpile = (stockpile: Stockpile) => {
    setConfirmDialog({
      open: true,
      title: 'Eliminar Acopio',
      message: `¿Seguro que deseas eliminar el acopio "${stockpile.name}" (${stockpile.code})?`,
      details: ['Los totales del vuelo vinculado se recalcularán automáticamente.'],
      confirmLabel: 'Eliminar Acopio',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        try {
          localDataStore.deleteStockpile(stockpile.id);
          await deleteStockpilePhotoServer(stockpile.id);
          showToast('Acopio Eliminado', `El acopio "${stockpile.name}" ha sido borrado y el vuelo recalculado.`);
          await fetchData();
        } catch (err: any) {
          showToast('Acción No Permitida', err.message || 'Cada vuelo debe mantener al menos un acopio.');
        }
      },
    });
  };

  // Open Flight modal (Create or Edit)
  const handleOpenAddFlight = () => {
    let defaultZone = activeZone || currentQuarryZones[0];
    if (!defaultZone && activeQuarry && isSingleZoneQuarry) {
      localDataStore.updateQuarry(activeQuarry.id, { zoneMode: 'single' });
      const refreshedZones = localDataStore.getZones().filter((z) => z.quarryId === activeQuarry.id);
      defaultZone = refreshedZones[0];
      void fetchData();
    }
    if (!defaultZone) {
      showToast('Zona Requerida', 'Crea primero una zona en esta explotación para registrar vuelos.');
      return;
    }
    setModalFlightData({
      id: 'new',
      zoneId: defaultZone.id,
      zoneIds: [defaultZone.id],
      code: `VUE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
      date: new Date().toISOString().slice(0, 10),
      title: 'Misión Fotogramétrica Ordinaria',
      droneModel: 'DJI Matrice 4E RTK',
      operator: 'INGEDRON',
      fillVolumeM3: 0,
      cutVolumeM3: 0,
      webUrl: '',
    });
    setModalFlightStockpiles([
      {
        name: isSingleZoneQuarry ? `Acopio ${activeQuarry?.name || 'Principal'}` : `Acopio ${defaultZone.name}`,
        code: `ACO-${Math.floor(100 + Math.random() * 900)}`,
        material: 'Grava caliza',
        densityTonM3: 1.68,
        fillVolumeM3: 0,
        cutVolumeM3: 0,
      },
    ]);
    setModalFlightExistingPhotoUrl(undefined);
    setModalFlightExistingPhotoFileName(undefined);
    setModalFlightExistingZonePhotos({});
    setPendingFlightGeneralFile(null);
    setRemoveFlightGeneralPhoto(false);
    setPendingFlightZoneFiles({});
    setRemovedFlightZonePhotoIds(new Set());
    setShowAddFlightModal(true);
  };

  const handleOpenEditFlight = (flight: Survey) => {
    const flightZoneIds = getSurveyZoneIds(flight);
    const resolvedZoneIds =
      flightZoneIds.length > 0
        ? flightZoneIds
        : currentQuarryZones[0]
          ? [currentQuarryZones[0].id]
          : [];
    setModalFlightData({
      id: flight.id.toString(),
      zoneId: resolvedZoneIds[0] || flight.zoneId,
      zoneIds: resolvedZoneIds,
      code: flight.flightCode,
      date: flight.surveyDate,
      title: flight.notes || '',
      droneModel: flight.droneModel || 'DJI Matrice 4E RTK',
      operator: flight.operator || 'INGEDRON',
      fillVolumeM3: flight.fillVolumeM3,
      cutVolumeM3: flight.cutVolumeM3,
      webUrl: flight.webUrl || '',
    });
    setModalFlightExistingPhotoUrl(flight.photoUrl);
    setModalFlightExistingPhotoFileName(flight.photoFileName);
    setModalFlightExistingZonePhotos(flight.zonePhotos ? { ...flight.zonePhotos } : {});
    setPendingFlightGeneralFile(null);
    setRemoveFlightGeneralPhoto(false);
    setPendingFlightZoneFiles({});
    setRemovedFlightZonePhotoIds(new Set());
    setShowAddFlightModal(true);
  };

  // Save new or edited flight
  const handleSaveFlight = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedZoneIds = Array.from(
      new Set(
        (modalFlightData.zoneIds || [])
          .map((id) => Number(id))
          .filter((id) => Number.isInteger(id) && id > 0)
      )
    );
    if (selectedZoneIds.length === 0) {
      showToast('Zona Requerida', 'Selecciona al menos una zona para guardar el vuelo.', 'error');
      return;
    }
    const rawWebUrl = (modalFlightData.webUrl || '').trim();
    const normalizedWebUrl = rawWebUrl ? normalizeFlightWebUrl(rawWebUrl) : undefined;
    if (rawWebUrl && !normalizedWebUrl) {
      showToast('Enlace Web Inválido', 'Introduce una URL válida (por ejemplo, https://ejemplo.com/vuelo).', 'error');
      return;
    }

    const targetZoneId = selectedZoneIds[0];

    try {
      let savedSurvey: Survey | null = null;
      const isCreating = modalFlightData.id === 'new';

      if (isCreating) {
        const sanitizedStockpiles =
          modalFlightStockpiles.length > 0
            ? modalFlightStockpiles.map((st, idx) => ({
              name: st.name.trim() || `Acopio #${idx + 1}`,
              code: st.code.trim() || `ACO-${idx + 1}`,
              stockpileType: 'stockpile' as Stockpile['stockpileType'],
              material: st.material.trim() || 'Árido clasificado',
              densityTonM3: Math.max(0.1, Number(st.densityTonM3) || 1.68),
              baseElevationM: 115.0,
              fillVolumeM3: Number(st.fillVolumeM3) || 0,
              cutVolumeM3: Number(st.cutVolumeM3) || 0,
            }))
            : undefined;

        const fillTotal = sanitizedStockpiles
          ? sanitizedStockpiles.reduce((acc, st) => acc + st.fillVolumeM3, 0)
          : Number(modalFlightData.fillVolumeM3) || 0;
        const cutTotal = sanitizedStockpiles
          ? sanitizedStockpiles.reduce((acc, st) => acc + st.cutVolumeM3, 0)
          : Number(modalFlightData.cutVolumeM3) || 0;

        savedSurvey = localDataStore.createSurvey(
          {
            zoneId: targetZoneId,
            zoneIds: selectedZoneIds,
            status: 'active',
            surveyDate: modalFlightData.date,
            flightCode: modalFlightData.code.trim(),
            droneModel: modalFlightData.droneModel.trim(),
            operator: modalFlightData.operator.trim(),
            cutVolumeM3: cutTotal,
            fillVolumeM3: fillTotal,
            pointCount: 320000,
            notes: modalFlightData.title.trim(),
            webUrl: normalizedWebUrl,
          },
          sanitizedStockpiles
        );
      } else {
        const flightId = parseInt(modalFlightData.id, 10);
        savedSurvey = localDataStore.updateSurvey(flightId, {
          zoneId: targetZoneId,
          zoneIds: selectedZoneIds,
          surveyDate: modalFlightData.date,
          flightCode: modalFlightData.code.trim(),
          droneModel: modalFlightData.droneModel.trim(),
          operator: modalFlightData.operator.trim(),
          notes: modalFlightData.title.trim(),
          webUrl: normalizedWebUrl ?? '',
        });

        if (savedSurvey && savedSurvey.id === activeFlightId) {
          const z = getSurveyZones(savedSurvey, currentQuarryZones)[0];
          if (z) {
            setActiveZone(z);
          }
        }
      }

      const hasPendingPhotoChanges =
        Boolean(pendingFlightGeneralFile) ||
        removeFlightGeneralPhoto ||
        Object.values(pendingFlightZoneFiles).some(Boolean) ||
        removedFlightZonePhotoIds.size > 0;

      if (savedSurvey && hasPendingPhotoChanges) {
        const ownerZone = zones.find((z) => z.id === targetZoneId);
        const ownerQuarry = ownerZone ? quarries.find((q) => q.id === ownerZone.quarryId) : activeQuarry;
        const ownerClient =
          (ownerQuarry ? clients.find((c) => c.id === ownerQuarry.clientId) : null) ||
          activeClient ||
          undefined;

        const syncedPhotos = await syncFlightPhotosOnSave({
          survey: {
            ...savedSurvey,
            photoUrl: modalFlightExistingPhotoUrl ?? savedSurvey.photoUrl,
            photoFileName: modalFlightExistingPhotoFileName ?? savedSurvey.photoFileName,
            zonePhotos: modalFlightExistingZonePhotos,
          },
          selectedZoneIds,
          client: ownerClient,
          zones,
          pendingGeneralFile: pendingFlightGeneralFile,
          removeGeneralPhoto: removeFlightGeneralPhoto,
          pendingZoneFiles: pendingFlightZoneFiles,
          removedZoneIds: removedFlightZonePhotoIds,
        });

        localDataStore.updateSurvey(savedSurvey.id, {
          photoUrl: syncedPhotos.photoUrl ?? '',
          photoFileName: syncedPhotos.photoFileName ?? '',
          zonePhotos: syncedPhotos.zonePhotos,
        });

        // If the flight only covers 1 zone, use the same photo for the flight and the zone
        if (selectedZoneIds.length === 1 && ownerZone) {
          if (pendingFlightGeneralFile) {
            try {
              const uploadedZone = await uploadZonePhoto({
                zoneId: ownerZone.id,
                file: pendingFlightGeneralFile,
                zoneCode: ownerZone.code,
                zoneName: ownerZone.name,
                quarryId: ownerZone.quarryId,
                clientId: ownerClient?.id,
                clientCode: ownerClient?.code,
                clientName: ownerClient?.name,
              });
              localDataStore.updateZone(ownerZone.id, {
                photoUrl: uploadedZone.photoUrl,
                photoFileName: uploadedZone.photoFileName,
              });
            } catch {
              // Keep flight photo even if zone sync fails
            }
          } else if (
            removeFlightGeneralPhoto &&
            surveys.filter((s) => s.id !== savedSurvey!.id && surveyHasZone(s, ownerZone.id)).length === 0
          ) {
            await deleteZonePhotoServer(ownerZone.id);
            localDataStore.updateZone(ownerZone.id, {
              photoUrl: undefined,
              photoFileName: undefined,
            });
          }
        }
      }

      if (isCreating) {
        showToast(
          'Vuelo Creado',
          `Nuevo vuelo ${modalFlightData.code} registrado con ${modalFlightStockpiles.length || 1} acopio(s).`
        );
      } else {
        showToast('Vuelo Actualizado', `Cambios guardados en ${modalFlightData.code}.`);
      }

      setPendingFlightGeneralFile(null);
      setRemoveFlightGeneralPhoto(false);
      setPendingFlightZoneFiles({});
      setRemovedFlightZonePhotoIds(new Set());
      setShowAddFlightModal(false);
      await fetchData();
    } catch (err: any) {
      showToast('Error al Guardar Vuelo', err.message || 'No se pudo guardar el vuelo.');
    }
  };

  // Delete an entire flight (survey + linked deliverables + directory) — Admin only
  const handleDeleteFlight = (flight: Survey) => {
    if (authenticatedRole !== 'admin' || currentUserRole !== 'admin') return;

    const linkedDeliverablesCount = deliverables.filter((d) => d.surveyId === flight.id).length;
    const childStockpiles = stockpiles.filter((st) => st.surveyId === flight.id);
    const details = [
      `Vuelo ${flight.flightCode} (${formatDateEu(flight.surveyDate)}) y su carpeta en servidor`,
      ...(childStockpiles.length > 0 ? [`Se eliminarán ${childStockpiles.length} acopio(s) vinculados.`] : []),
      ...(linkedDeliverablesCount > 0 ? [`Se eliminarán ${linkedDeliverablesCount} entregable(s) vinculados.`] : []),
    ];

    setConfirmDialog({
      open: true,
      title: 'Eliminar Vuelo',
      message: `¿Borrar por completo el vuelo "${flight.flightCode}" y su cubicación registrada?`,
      details,
      confirmLabel: 'Eliminar Vuelo',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        try {
          const fZone = getSurveyZones(flight, zones)[0];
          const fQuarry = fZone ? quarries.find((q) => q.id === fZone.quarryId) : undefined;
          const fClient = fQuarry ? clients.find((c) => c.id === fQuarry.clientId) : undefined;
          await cleanupFlightStorage({
            flight,
            client: fClient,
            stockpiles: childStockpiles,
          });
          localDataStore.deleteSurvey(flight.id);
          await fetchData();
          showToast(
            'Vuelo Eliminado',
            `El vuelo ${flight.flightCode} ha sido borrado por completo.`
          );
        } catch (err: any) {
          showToast('Error al Eliminar', err.message || 'No se pudo eliminar el vuelo.');
        }
      },
    });
  };

  useEffect(() => {
    if (!showUploadDeliverableModal) {
      setUploadConflictInfo(null);
      return;
    }
    const candidateFileName = modalUploadData.fileName.trim();
    if (!candidateFileName) {
      setUploadConflictInfo(null);
      return;
    }

    const targetQuarry =
      quarries.find((q) => q.id === Number(modalUploadData.quarryId)) ||
      activeQuarry ||
      scopedQuarries[0];
    const targetClient =
      clients.find((c) => c.id === targetQuarry?.clientId) || activeClient;
    const clientCode = targetClient?.code || 'C000';
    const clientName = targetClient?.name || 'Cliente General';
    const clientFolder = buildClientFolderName(clientCode, clientName, targetClient?.id);
    const targetFlight = surveys.find((s) => s.id === Number(modalUploadData.surveyId));
    const flightCode = targetFlight?.flightCode || 'GENERAL';
    const flightNotes = targetFlight?.notes || 'Vuelo';
    const flightSubFolder = buildFlightSubFolderName(flightCode, flightNotes);

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const params = new URLSearchParams({
          clientCode,
          clientName,
          clientFolder,
          flightCode,
          flightNotes,
          fileName: candidateFileName,
        });
        const resp = await fetch(`/api/deliverables/check?${params.toString()}`, {
          headers: getAuthHeaders(),
        });
        if (!resp.ok || cancelled) return;
        const data = await resp.json();
        if (cancelled) return;
        if (data?.exists) {
          const fallbackRelPath = `storage/${clientFolder}/${flightSubFolder}/${candidateFileName}`;
          setUploadConflictInfo({
            exists: true,
            fileName: data.fileName || candidateFileName,
            relativePath: data.relativePath || fallbackRelPath,
          });
        } else {
          setUploadConflictInfo(null);
        }
      } catch {
        if (!cancelled) setUploadConflictInfo(null);
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [
    showUploadDeliverableModal,
    modalUploadData.fileName,
    modalUploadData.quarryId,
    modalUploadData.surveyId,
    surveys,
    quarries,
    clients,
    activeQuarry,
    scopedQuarries,
    activeClient,
  ]);

  const handleOpenUploadDeliverableModal = (defaultCategory: string | React.MouseEvent = 'pdf_report') => {
    const resolvedCategory = typeof defaultCategory === 'string' ? defaultCategory : 'pdf_report';
    const defaultQuarry = activeQuarry || scopedQuarries[0];
    const defaultQuarryZoneIds = defaultQuarry
      ? new Set(zones.filter((z) => z.quarryId === defaultQuarry.id).map((z) => z.id))
      : new Set<number>();
    const defaultQuarrySurveys = defaultQuarry
      ? sortSurveysNewestFirst(surveys.filter((s) => surveyIntersectsZones(s, defaultQuarryZoneIds)))
      : [];
    const defaultSurveyId =
      activeFlight && defaultQuarrySurveys.some((s) => s.id === activeFlight.id)
        ? activeFlight.id
        : defaultQuarrySurveys.length === 1
          ? defaultQuarrySurveys[0].id
          : 0;
    setSelectedUploadFile(null);
    setUploadConflictInfo(null);
    setUploadProgress(0);
    setUploadStage('idle');
    setUploadErrorMessage('');
    setModalUploadData({
      quarryId: defaultQuarry?.id || 0,
      surveyId: defaultSurveyId,
      category: resolvedCategory,
      fileName: '',
      title: '',
      fileSize: '',
    });
    setShowUploadDeliverableModal(true);
  };

  const handleSelectUploadFile = (file: File | null) => {
    setSelectedUploadFile(file);
    setUploadProgress(0);
    setUploadStage('idle');
    setUploadErrorMessage('');
    if (!file) return;

    const lower = file.name.toLowerCase();
    let detectedCategory = modalUploadData.category;
    if (lower.endsWith('.pdf')) detectedCategory = 'pdf_report';
    else if (lower.endsWith('.dxf') || lower.endsWith('.dwg')) detectedCategory = 'contour_dxf';
    else if (
      lower.endsWith('.las') ||
      lower.endsWith('.laz') ||
      lower.endsWith('.ply') ||
      lower.endsWith('.xyz') ||
      lower.endsWith('.pcd') ||
      lower.endsWith('.pts') ||
      lower.endsWith('.csv') ||
      lower.endsWith('.txt')
    ) {
      detectedCategory = 'pointcloud_las';
    } else if (
      lower.endsWith('.tif') ||
      lower.endsWith('.tiff') ||
      lower.endsWith('.tfw') ||
      lower.endsWith('.tfwx') ||
      lower.endsWith('.jgw') ||
      lower.endsWith('.jgwx') ||
      lower.endsWith('.pgw') ||
      lower.endsWith('.pgwx') ||
      lower.endsWith('.wld') ||
      lower.endsWith('.png') ||
      lower.endsWith('.jpg') ||
      lower.endsWith('.jpeg') ||
      lower.endsWith('.webp')
    ) {
      detectedCategory = 'orthophoto';
    } else if (
      lower.endsWith('.obj') ||
      lower.endsWith('.mtl') ||
      lower.endsWith('.bin') ||
      lower.endsWith('.glb') ||
      lower.endsWith('.gltf') ||
      lower.endsWith('.stl')
    ) {
      detectedCategory = 'mesh_obj';
    }

    const sizeFormatted =
      file.size < 1024 * 1024
        ? `${formatEsInt(Math.max(1, Math.round(file.size / 1024)))} KB`
        : `${formatEsNumber(file.size / (1024 * 1024), 1)} MB`;

    const baseTitle = file.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();

    setModalUploadData((prev) => ({
      ...prev,
      category: detectedCategory,
      fileName: file.name,
      title: prev.title.trim() ? prev.title : baseTitle || file.name,
      fileSize: sizeFormatted,
    }));
  };

  const promptOverwriteConfirm = (
    targetQuarry: Quarry,
    clientCode: string,
    clientName: string,
    clientFolder: string,
    flightCode: string,
    flightNotes: string,
    fileName: string,
    relativePath: string
  ) => {
    setConfirmDialog({
      open: true,
      variant: 'warning',
      title: 'Archivo existente — ¿Sobrescribir?',
      message: `Ya existe un archivo llamado "${fileName}" en la subcarpeta del vuelo. Si continúas, se sobrescribirá el archivo anterior.`,
      details: [
        `Ruta afectada: ${relativePath}`,
        'Si prefieres conservar el archivo original, pulsa Cancelar y cambia el "Nombre del Archivo en Servidor".',
      ],
      confirmLabel: 'Sobrescribir Archivo',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        await performDeliverableUpload(
          targetQuarry,
          clientCode,
          clientName,
          clientFolder,
          flightCode,
          flightNotes,
          true
        );
      },
    });
  };

  const performDeliverableUpload = async (
    targetQuarry: Quarry,
    clientCode: string,
    clientName: string,
    clientFolder: string,
    flightCode: string,
    flightNotes: string,
    overwrite: boolean
  ) => {
    if (!selectedUploadFile) return;

    setIsUploadingDeliverable(true);
    setUploadProgress(0);
    setUploadStage('uploading');
    setUploadErrorMessage('');
    try {
      const targetFileName = modalUploadData.fileName.trim() || selectedUploadFile.name;
      const { status, ok, payload } = await uploadDeliverableSmart(
        selectedUploadFile,
        {
          quarryId: targetQuarry.id,
          surveyId: modalUploadData.surveyId || undefined,
          clientCode,
          clientName,
          clientFolder,
          flightCode: flightCode || undefined,
          flightNotes: flightNotes || undefined,
          title: modalUploadData.title.trim() || selectedUploadFile.name,
          category: modalUploadData.category,
          fileName: targetFileName,
          crs: targetQuarry.crs?.trim() || 'ETRS89 UTM Huso 30N (EPSG:25830)',
          overwrite,
        },
        getAuthHeaders(),
        (pct) => setUploadProgress(pct)
      );

      if (status === 409 && payload?.code === 'FILE_EXISTS' && !overwrite) {
        setUploadStage('idle');
        setUploadProgress(0);
        promptOverwriteConfirm(
          targetQuarry,
          clientCode,
          clientName,
          clientFolder,
          flightCode,
          flightNotes,
          payload.fileName || targetFileName,
          payload.relativePath ||
          `storage/${clientFolder}/${flightCode ? `${buildFlightSubFolderName(flightCode, flightNotes)}/` : ''}${targetFileName}`
        );
        return;
      }

      if (status === 401) {
        throw new Error(
          'Tu sesión en el servidor ha caducado o no tiene token de acceso. Cierra sesión e inicia sesión de nuevo para subir archivos.'
        );
      }

      if (!ok) {
        throw new Error(payload?.error || 'No se pudo almacenar el archivo en el servidor.');
      }

      const saved: Deliverable | undefined = payload?.deliverable;
      if (!saved?.id) {
        throw new Error('El servidor no devolvió el registro del archivo subido.');
      }

      // Verify physically on server that the uploaded file exists and is readable
      setUploadStage('verifying');
      setUploadProgress(100);
      const verifyResp = await fetch(`/api/deliverables/${saved.id}/verify`, {
        headers: getAuthHeaders(),
      });
      const verifyData = await verifyResp.json().catch(() => ({}));
      if (!verifyResp.ok || !verifyData?.verified || !verifyData?.hasPhysicalFile) {
        throw new Error(
          verifyData?.error ||
          'El archivo se envió, pero no se pudo verificar su presencia física en el servidor.'
        );
      }

      const verifiedDeliverable: Deliverable = verifyData.deliverable || saved;
      const bytesStored = Number(verifyData.bytesStored ?? payload?.bytesStored ?? selectedUploadFile.size ?? 0);
      const resolvedRelPath =
        verifiedDeliverable.relativePath ||
        `storage/${clientFolder}/${targetFileName}`;

      await fetchData();

      setLastUploadedDeliverableId(verifiedDeliverable.id);
      setUploadConflictInfo(null);
      setVerifiedUploadNotice({
        id: verifiedDeliverable.id,
        fileName: verifiedDeliverable.fileName,
        title: verifiedDeliverable.title,
        fileSize: verifiedDeliverable.fileSize,
        bytesStored,
        relativePath: resolvedRelPath,
        overwritten: Boolean(payload?.overwritten),
      });
      setUploadStage('verified');

      showToast(
        payload?.overwritten ? 'Archivo Sobrescrito y Verificado' : 'Archivo Subido y Verificado',
        `Se ha subido "${verifiedDeliverable.fileName}" (${verifiedDeliverable.fileSize}) correctamente en ${resolvedRelPath}`,
        'success',
        6500
      );
    } catch (err: any) {
      const msg = err?.message || 'No se pudo subir el archivo.';
      setUploadStage('error');
      setUploadErrorMessage(msg);
      showToast('Error al Subir Entregable', msg, 'error', 6000);
    } finally {
      setIsUploadingDeliverable(false);
    }
  };

  // Upload real deliverable file to server storage: ./storage/<Codigo>-<Nombre_del_Cliente>/<CodigoVuelo>-<Mision>/
  const handleSaveUploadDeliverable = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUploadFile) {
      showToast('Archivo Requerido', 'Selecciona un archivo desde tu equipo para subirlo al servidor.');
      return;
    }

    const targetQuarry =
      quarries.find((q) => q.id === Number(modalUploadData.quarryId)) ||
      activeQuarry ||
      scopedQuarries[0];
    if (!targetQuarry) {
      showToast('Explotación Requerida', 'Selecciona una explotación válida.');
      return;
    }

    const targetClient =
      clients.find((c) => c.id === targetQuarry.clientId) || activeClient;
    const clientCode = targetClient?.code || 'C000';
    const clientName = targetClient?.name || 'Cliente General';
    const clientFolder = buildClientFolderName(clientCode, clientName, targetClient?.id);
    const targetFlight = surveys.find((s) => s.id === Number(modalUploadData.surveyId));
    const flightCode = targetFlight?.flightCode || 'GENERAL';
    const flightNotes = targetFlight?.notes || 'Vuelo';
    const flightSubFolder = buildFlightSubFolderName(flightCode, flightNotes);
    const targetFileName = modalUploadData.fileName.trim() || selectedUploadFile.name;

    try {
      const params = new URLSearchParams({
        clientCode,
        clientName,
        clientFolder,
        flightCode,
        flightNotes,
        fileName: targetFileName,
      });
      const checkResp = await fetch(`/api/deliverables/check?${params.toString()}`, {
        headers: getAuthHeaders(),
      });
      if (checkResp.ok) {
        const checkData = await checkResp.json();
        if (checkData?.exists) {
          const fallbackRelPath = `storage/${clientFolder}/${flightSubFolder}/${targetFileName}`;
          setUploadConflictInfo({
            exists: true,
            fileName: checkData.fileName || targetFileName,
            relativePath: checkData.relativePath || fallbackRelPath,
          });
          promptOverwriteConfirm(
            targetQuarry,
            clientCode,
            clientName,
            clientFolder,
            flightCode,
            flightNotes,
            checkData.fileName || targetFileName,
            checkData.relativePath || fallbackRelPath
          );
          return;
        }
      }
    } catch {
      // If check endpoint fails transiently, server POST will still enforce 409 check
    }

    await performDeliverableUpload(
      targetQuarry,
      clientCode,
      clientName,
      clientFolder,
      flightCode,
      flightNotes,
      false
    );
  };

  const handleCopyShareLink = async (item: Deliverable) => {
    const pathUrl = item.shareUrl || (item.isServerStored ? `/api/deliverables/${item.id}/download` : item.fileUrl);
    const fullUrl = `${window.location.origin}${pathUrl}`;
    try {
      await navigator.clipboard.writeText(fullUrl);
      setCopiedDeliverableId(item.id);
      setTimeout(() => {
        setCopiedDeliverableId((prev) => (prev === item.id ? null : prev));
      }, 2200);
      showToast('Enlace Copiado', `URL lista para compartir: ${pathUrl}`);
    } catch {
      showToast('Enlace Disponible', fullUrl);
    }
  };

  const handleDeleteDeliverable = (item: Deliverable) => {
    if (authenticatedRole !== 'admin' || currentUserRole !== 'admin') return;
    setConfirmDialog({
      open: true,
      title: 'Eliminar Entregable',
      message: `¿Eliminar "${item.fileName}"${item.isServerStored ? ' del directorio compartido del servidor' : ''}?`,
      details: item.relativePath ? [`Ruta: ${item.relativePath}`] : undefined,
      confirmLabel: 'Eliminar',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        try {
          if (item.isServerStored) {
            const resp = await fetch(`/api/deliverables/${item.id}`, {
              method: 'DELETE',
              headers: getAuthHeaders(),
            });
            if (!resp.ok) {
              const errData = await resp.json().catch(() => ({}));
              throw new Error(errData?.error || 'No se pudo eliminar el archivo del servidor.');
            }
          } else {
            localDataStore.deleteDeliverable(item.id);
          }
          showToast('Entregable Eliminado', `"${item.fileName}" eliminado correctamente.`);
          await fetchData();
        } catch (err: any) {
          showToast('Error al Eliminar', err.message || 'No se pudo eliminar el entregable.');
        }
      },
    });
  };

  const getDeliverableMeta = (cat: string) => {
    switch (cat) {
      case 'pdf_report':
        return { icon: FileText, color: 'text-red-400', label: 'Informe Volumétrico PDF' };
      case 'contour_dxf':
        return { icon: FileCode, color: 'text-blue-400', label: 'Curvas de Nivel DXF' };
      case 'pointcloud_las':
        return { icon: Layers, color: 'text-emerald-400', label: 'Nube de Puntos LAZ' };
      case 'orthophoto':
        return { icon: ImageIcon, color: 'text-amber-400', label: 'Ortomosaico GeoTIFF' };
      case 'mesh_obj':
        return { icon: Box, color: 'text-purple-400', label: 'Modelo 3D OBJ / GLB' };
      case 'gis_geotiff':
        return { icon: Layers, color: 'text-cyan-400', label: 'Capa Raster GIS GeoTIFF' };
      default:
        return { icon: FileText, color: 'text-gray-400', label: 'Archivo Técnico' };
    }
  };

  if (isVerifyingDirectLink) {
    return (
      <div className="min-h-screen bg-[#070a10] text-gray-200 flex items-center justify-center p-4">
        <div className="glass-panel max-w-sm w-full p-6 rounded-2xl border border-gray-800 shadow-2xl flex flex-col items-center text-center gap-4">
          <IngeodronLogo size="md" />
          <div className="w-10 h-10 rounded-full bg-blue-500/15 border border-blue-500/30 flex items-center justify-center">
            <Loader2 className="w-5 h-5 text-blue-400 animate-spin" />
          </div>
          <div className="space-y-1">
            <p className="text-sm font-semibold text-white">Verificando acceso directo…</p>
            <p className="text-xs text-gray-400">
              Validando credenciales del enlace de cliente con el servidor INGEODRON.
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (!isLoggedIn) {
    return <LoginPage onLoginSuccess={handleLoginSuccess} initialErrorMessage={directLinkError} />;
  }

  return (
    <div className="bg-[#070a10] text-gray-200 antialiased min-h-screen flex flex-col selection:bg-blue-600 selection:text-white">
      {/* Toast Notification */}
      {toast && (
        <div className="fixed top-3 left-3 right-3 sm:top-4 sm:left-auto sm:right-4 z-[70] pointer-events-none sm:max-w-sm">
          <div
            className={`glass-panel p-3 px-4 rounded-xl border text-xs shadow-2xl flex items-start gap-3 pointer-events-auto ${
              toast.variant === 'success'
                ? 'border-emerald-500/60 bg-emerald-950/90'
                : toast.variant === 'error'
                  ? 'border-red-500/60 bg-red-950/90'
                  : 'border-blue-500/40'
            }`}
          >
            <div
              className={`p-1 rounded shrink-0 mt-0.5 ${
                toast.variant === 'success'
                  ? 'bg-emerald-500/20 text-emerald-400'
                  : toast.variant === 'error'
                    ? 'bg-red-500/20 text-red-400'
                    : 'bg-blue-500/20 text-blue-400'
              }`}
            >
              {toast.variant === 'error' ? (
                <AlertCircle className="w-4 h-4" />
              ) : (
                <CheckCircle className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <h4 className="font-bold text-white text-xs">{toast.title}</h4>
              <p className="text-[11px] text-gray-200 break-words">{toast.message}</p>
            </div>
            <button
              type="button"
              onClick={() => setToast(null)}
              className="text-gray-400 hover:text-white shrink-0 cursor-pointer"
              aria-label="Cerrar notificación"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* CABECERA PRINCIPAL (Compact sticky on mobile, full inline on desktop) */}
      <header
        className={`border-b border-gray-800 bg-[#111827]/95 backdrop-blur sticky top-0 z-40 px-3 sm:px-4 py-2 md:py-2.5 flex flex-wrap items-center justify-between gap-2 lg:gap-3 ${
          authenticatedRole === 'admin' ? '2xl:flex-nowrap' : 'xl:flex-nowrap'
        }`}
      >
        {/* Left branding & Active Client / Quarry Badge */}
        <div className="flex items-center gap-2 sm:gap-3 min-w-0 order-1">
          <IngeodronLogo
            subtitleText="Fotogravimetria con dron"
            iconClassName="w-[38px] h-[32px] sm:w-[46px] sm:h-[39px] md:w-[58px] md:h-[49px]"
            brandSpanClassName="text-[17px] sm:text-[19px] md:text-[23px]"
            subtitleClassName={`text-[7.5px] sm:text-[8.5px] md:text-[9px] leading-[13px] sm:leading-[15px] md:leading-[17px] font-bold tracking-wider uppercase ${theme === 'light' ? 'text-slate-700' : 'text-[#e5e3ef]'
              }`}
            containerClassName="gap-1.5 sm:gap-2.5 shrink-0"
          />

          <div className="h-7 w-[1px] bg-gray-700 mx-0.5 hidden md:block shrink-0" />

          {/* Active Client & Quarry display card (Desktop/Tablet) */}
          <div className="hidden md:flex items-center gap-2.5 bg-[#0b0f17]/90 border border-gray-700/80 rounded-xl px-3 py-1.5 shadow-inner min-w-0 flex-initial md:max-w-[195px] lg:max-w-[290px] xl:max-w-[320px] 2xl:max-w-[290px] min-h-[58px]">
            <div className="w-[44px] h-[44px] rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center overflow-hidden shrink-0">
              {activeClient?.logoUrl ? (
                <img
                  src={activeClient.logoUrl}
                  alt={`Logo de ${activeClient.name}`}
                  className="w-full h-full object-contain bg-white/95 p-0.5"
                />
              ) : activeClient ? (
                <Building className="w-[35px] h-[35px] text-blue-400" />
              ) : (
                <Layers className="w-[35px] h-[35px] text-blue-400" />
              )}
            </div>
            <div className="flex flex-col min-w-0">
              <span
                className="text-[14px] text-amber-300 uppercase tracking-wide font-bold leading-tight truncate block"
                title={activeClient?.name}
              >
                {activeClient ? activeClient.name : isAllQuarries ? 'Vista Multi-Explotación' : 'Explotación Activa'}
              </span>
              <span
                className="text-xs font-semibold text-white truncate block leading-tight mt-0.5"
                title={
                  isAllQuarries
                    ? `Todas (${visibleQuarries.length})`
                    : activeQuarry?.name || 'Sin explotación asignada'
                }
              >
                {isAllQuarries
                  ? `Todas (${visibleQuarries.length})`
                  : activeQuarry?.name || 'Sin explotación asignada'}
              </span>
            </div>
          </div>
        </div>

        {/* Center Selectors (Inline on tablet/desktop >= md; moved to collapsible bar on mobile < md to protect viewport space) */}
        <div
          className={`hidden md:grid order-3 w-full min-w-0 gap-2 sm:gap-2.5 items-stretch ${
            authenticatedRole === 'admin'
              ? '2xl:order-2 2xl:w-auto 2xl:flex-1 md:grid-cols-2 lg:grid-cols-3'
              : 'xl:order-2 xl:w-auto xl:flex-1 md:grid-cols-2'
          }`}
        >
          {/* Admin-only Client Switcher to inspect any client's data */}
          {authenticatedRole === 'admin' && (() => {
            const switcherClient =
              adminSelectedClientId === 'all'
                ? null
                : clients.find((c) => c.id === adminSelectedClientId) || null;
            return (
              <div className="w-full min-w-0 flex items-center gap-2.5 bg-[#0b0f17] border-2 border-amber-500/55 hover:border-amber-400 focus-within:border-amber-400 focus-within:ring-2 focus-within:ring-amber-500/25 rounded-xl px-3 py-1.5 shadow-md transition min-h-[54px]">
                <div className="w-8 h-8 rounded-lg bg-amber-500/15 border border-amber-500/40 flex items-center justify-center overflow-hidden shrink-0">
                  {switcherClient?.logoUrl ? (
                    <img
                      src={switcherClient.logoUrl}
                      alt={switcherClient.name}
                      className="w-full h-full object-contain bg-white/95 p-0.5"
                    />
                  ) : (
                    <Building className="w-[18px] h-[18px] text-amber-400" />
                  )}
                </div>
                <div className="flex flex-col min-w-0 flex-1">
                  <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-amber-400 leading-none mb-1 whitespace-nowrap">
                    Cliente
                  </span>
                  <ClientSelect
                    clients={clients}
                    value={adminSelectedClientId}
                    allowAll={false}
                    onChange={handleAdminClientChange}
                    align="left"
                    title="Seleccionar un cliente para visualizar exclusivamente sus explotaciones y datos"
                  />
                </div>
              </div>
            );
          })()}

          {/* Quarry Selector (One or All; locked display when only 1 quarry; strictly single-quarry in 3D Viewer) */}
          <div
            className={`w-full min-w-0 flex items-center gap-2.5 bg-[#0b0f17] border-2 border-blue-500/55 rounded-xl px-3 py-1.5 shadow-md transition min-h-[54px] ${
              visibleQuarries.length > 1
                ? 'hover:border-blue-400 focus-within:border-blue-400 focus-within:ring-2 focus-within:ring-blue-500/25'
                : ''
            }`}
          >
            <div className="w-8 h-8 rounded-lg bg-blue-500/15 border border-blue-500/40 flex items-center justify-center shrink-0">
              <Layers className="w-[18px] h-[18px] text-blue-400" />
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-blue-400 leading-none mb-1 whitespace-nowrap">
                Explotación
              </span>
              <QuarrySelect
                quarries={visibleQuarries}
                value={
                  activeTab === 'tab-viewer3d'
                    ? viewer3DQuarry?.id || ''
                    : isAllQuarries
                    ? 'all'
                    : activeQuarry?.id || ''
                }
                allowAll={activeTab !== 'tab-viewer3d'}
                disabled={visibleQuarries.length === 0}
                onChange={handleQuarryChange}
                align="left"
                title={
                  visibleQuarries.length === 1
                    ? visibleQuarries[0].name
                    : activeTab === 'tab-viewer3d'
                    ? 'En el Visor 3D solo se visualiza una explotación a la vez'
                    : 'Seleccionar una explotación o todas las asignadas'
                }
              />
            </div>
          </div>

          {/* Active Flight Display & Global Selector (One, Several or All; strictly single-flight in 3D Viewer) */}
          <div
            className={`w-full min-w-0 flex items-center gap-2.5 bg-[#0b0f17] border-2 border-emerald-500/55 hover:border-emerald-400 focus-within:border-emerald-400 focus-within:ring-2 focus-within:ring-emerald-500/25 rounded-xl px-3 py-1.5 shadow-md transition min-h-[54px] ${
              authenticatedRole === 'admin' ? 'md:col-span-2 lg:col-span-1' : ''
            }`}
          >
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/40 flex items-center justify-center shrink-0">
              <Plane className="w-[18px] h-[18px] text-emerald-400" />
            </div>
            <div className="flex flex-col min-w-0 flex-1">
              <span className="text-[10px] sm:text-[11px] font-extrabold uppercase tracking-wider text-emerald-400 leading-none mb-1 whitespace-nowrap">
                Vuelo
              </span>
              {activeTab === 'tab-viewer3d' ? (
                <select
                  value={viewer3DFlight?.id || ''}
                  disabled={viewer3DSurveys.length === 0}
                  onChange={(e) => handleActivateFlight(parseInt(e.target.value, 10))}
                  className="bg-transparent text-emerald-300 font-bold text-sm sm:text-[15px] leading-tight focus:outline-none cursor-pointer w-full min-w-0 max-w-full truncate disabled:opacity-50"
                  title="En el Visor 3D solo se puede seleccionar un vuelo de la explotación activa"
                >
                  {headerSortedViewer3DSurveys.length === 0 ? (
                    <option value="" className="bg-[#111827] text-gray-400">
                      Sin vuelos registrados
                    </option>
                  ) : (
                    headerSortedViewer3DSurveys.map((f) => (
                      <option key={f.id} value={f.id} className="bg-[#111827] text-white">
                        {formatDateEu(f.surveyDate)} · {f.notes?.trim() || f.flightCode}
                      </option>
                    ))
                  )}
                </select>
              ) : (
                <MultiFlightSelect
                  flights={headerSortedSurveys}
                  zones={isSingleZoneQuarry ? [] : currentQuarryZones}
                  mode={isAllFlights ? 'all' : 'custom_flights'}
                  customModeValue="custom_flights"
                  selectedFlightIds={headerFlightSelectionIds}
                  variant="header"
                  align="right"
                  disabled={currentSurveys.length === 0}
                  emptyLabel="Sin vuelos registrados"
                  title="Seleccionar un vuelo, varios vuelos o todos los vuelos"
                  presets={
                    currentSurveys.length > 1
                      ? [
                          {
                            value: 'all',
                            label: `Todos los vuelos (${currentSurveys.length})`,
                          },
                        ]
                      : []
                  }
                  onSelectPreset={(preset) => {
                    if (preset === 'all') {
                      handleActivateFlight('all');
                    }
                  }}
                  onToggleFlight={handleToggleHeaderFlight}
                  onSelectSingle={(flightId) => handleActivateFlight(flightId)}
                  onClear={handleResetHeaderFlightToFirst}
                  clearLabel="Limpiar"
                  clearTitle="Limpiar selección y seleccionar el primer vuelo del listado"
                />
              )}
            </div>
          </div>
        </div>

        {/* Right Actions */}
        <div
          className={`flex items-center gap-1.5 sm:gap-2 order-2 shrink-0 ${
            authenticatedRole === 'admin' ? '2xl:order-3' : 'xl:order-3'
          }`}
        >
          {/* Light / Dark Mode Selector */}
          <div
            className="flex items-center bg-[#0b0f17] p-0.5 sm:p-1 rounded-lg border border-gray-700 text-xs shrink-0"
            role="group"
            aria-label="Selector de tema claro u oscuro"
          >
            <button
              type="button"
              onClick={() => setTheme('light')}
              title="Activar diseño en modo claro"
              aria-label="Modo claro"
              className={`p-1.5 sm:px-2 sm:py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition cursor-pointer ${theme === 'light'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-gray-400 hover:text-white'
                }`}
            >
              <Sun className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Claro</span>
            </button>
            <button
              type="button"
              onClick={() => setTheme('dark')}
              title="Activar diseño en modo oscuro"
              aria-label="Modo oscuro"
              className={`p-1.5 sm:px-2 sm:py-1 rounded text-[11px] font-semibold inline-flex items-center gap-1 whitespace-nowrap transition cursor-pointer ${theme === 'dark'
                ? 'bg-blue-600 text-white shadow-sm'
                : 'text-gray-400 hover:text-white'
                }`}
            >
              <Moon className="w-3.5 h-3.5 shrink-0" />
              <span className="hidden sm:inline">Oscuro</span>
            </button>
          </div>

          {authenticatedRole === 'admin' && (
            <div className="hidden sm:flex items-center bg-[#0b0f17] p-0.5 sm:p-1 rounded-lg border border-gray-700 text-xs shrink-0">
              <button
                type="button"
                onClick={() => {
                  setCurrentUserRole('admin');
                  showToast('Perfil Cambiado', 'Modo Administrador / Técnico');
                }}
                className={`px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap transition cursor-pointer ${currentUserRole === 'admin' ? 'bg-blue-600 text-white shadow-sm' : 'text-gray-400 hover:text-white'
                  }`}
              >
                Admin
              </button>
              <button
                type="button"
                onClick={() => {
                  setCurrentUserRole('manager');
                  if (activeTab === 'tab-clients-admin' || activeTab === 'tab-settings') {
                    setActiveTab('tab-flights');
                  }
                  showToast('Perfil Cambiado', 'Vista previa Modo Cliente');
                }}
                className={`px-2 py-1 rounded text-[11px] font-semibold whitespace-nowrap transition cursor-pointer ${currentUserRole === 'manager' ? 'bg-amber-600 text-white shadow-sm' : 'text-gray-400 hover:text-white'
                  }`}
              >
                Cliente
              </button>
            </div>
          )}

          {/* Logout button */}
          <button
            type="button"
            onClick={handleLogout}
            className="p-2 sm:px-2.5 sm:py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg border border-red-500/30 text-xs font-semibold whitespace-nowrap transition inline-flex items-center gap-1 shrink-0 cursor-pointer"
            title="Cerrar sesión"
            aria-label="Cerrar sesión"
          >
            <LogOut className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" /> <span className="hidden sm:inline">Salir</span>
          </button>
        </div>
      </header>

      {/* MOBILE ACTIVE CLIENT BAR (< md, directly below the header in a single line) */}
      {activeClient && (
        <div className="md:hidden relative border-b border-gray-800 bg-[#0b0f17]/95 px-3 py-2 shrink-0">
          <div className="flex items-center justify-between gap-2 min-w-0">
            <div className="flex items-center gap-2 min-w-0 flex-1">
              <div className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg bg-blue-600/20 border border-blue-500/40 flex items-center justify-center overflow-hidden shrink-0">
                {activeClient.logoUrl ? (
                  <img
                    src={activeClient.logoUrl}
                    alt={`Logo de ${activeClient.name}`}
                    className="w-full h-full object-contain bg-white/95 p-0.5"
                  />
                ) : (
                  <Building className="w-4 h-4 text-blue-400" />
                )}
              </div>
              <span
                className="text-xs sm:text-sm text-amber-300 uppercase tracking-wide font-bold leading-tight truncate min-w-0"
                title={activeClient.name}
              >
                {activeClient.name}
              </span>
            </div>

            {(() => {
              const is3DTab = activeTab === 'tab-viewer3d';
              const isWebTab = activeTab === 'tab-web-viewer';
              const showMobileQuarrySelector =
                visibleQuarries.length > 0 &&
                (activeTab === 'tab-dashboard' ||
                  activeTab === 'tab-downloads' ||
                  activeTab === 'tab-flights' ||
                  is3DTab ||
                  isWebTab);
              const showMobileFlightSelector =
                activeTab === 'tab-dashboard' ||
                activeTab === 'tab-downloads' ||
                is3DTab ||
                isWebTab;

              if (!showMobileQuarrySelector && !showMobileFlightSelector) return null;

              const mobileWebFlightId = (() => {
                if (!isWebTab) return null;
                if (
                  selectedWebFlightId !== null &&
                  headerSortedSurveys.some((s) => s.id === selectedWebFlightId)
                ) {
                  return selectedWebFlightId;
                }
                if (activeFlight && normalizeFlightWebUrl(activeFlight.webUrl)) {
                  return activeFlight.id;
                }
                const firstWithWeb = headerSortedSurveys.find((s) =>
                  Boolean(normalizeFlightWebUrl(s.webUrl))
                );
                return firstWithWeb?.id ?? activeFlight?.id ?? headerSortedSurveys[0]?.id ?? null;
              })();

              return (
                <div className="flex items-center gap-1.5 shrink-0">
                  {showMobileQuarrySelector && (
                    <QuarrySelect
                      variant="mobileCompact"
                      maxWidthClass={showMobileFlightSelector ? 'max-w-[105px]' : 'max-w-[175px]'}
                      quarries={visibleQuarries}
                      value={
                        is3DTab
                          ? viewer3DQuarry?.id || ''
                          : isAllQuarries
                            ? 'all'
                            : activeQuarry?.id || ''
                      }
                      allowAll={!is3DTab}
                      disabled={visibleQuarries.length === 0}
                      onChange={(selection) => {
                        if (isWebTab) {
                          setSelectedWebFlightId(null);
                        }
                        handleQuarryChange(selection);
                      }}
                      title={
                        visibleQuarries.length === 1
                          ? visibleQuarries[0].name
                          : is3DTab
                            ? 'En el Visor 3D solo se visualiza una explotación a la vez'
                            : 'Seleccionar una explotación o todas las asignadas'
                      }
                    />
                  )}
                  {showMobileFlightSelector &&
                    (is3DTab ? (
                      <MultiFlightSelect
                        variant="mobileCompact"
                        maxWidthClass={showMobileQuarrySelector ? 'max-w-[115px]' : 'max-w-[175px]'}
                        flights={headerSortedViewer3DSurveys}
                        zones={viewer3DZones}
                        mode="custom_flights"
                        customModeValue="custom_flights"
                        selectedFlightIds={viewer3DFlight ? [viewer3DFlight.id] : []}
                        disabled={viewer3DSurveys.length === 0}
                        emptyLabel="Sin vuelos"
                        title="Seleccionar vuelo para el Visor 3D"
                        presets={[]}
                        onSelectPreset={() => {}}
                        onToggleFlight={(flightId) => handleActivateFlight(flightId)}
                        onSelectSingle={(flightId) => handleActivateFlight(flightId)}
                      />
                    ) : isWebTab ? (
                      <MultiFlightSelect
                        variant="mobileCompact"
                        maxWidthClass={showMobileQuarrySelector ? 'max-w-[115px]' : 'max-w-[175px]'}
                        flights={headerSortedSurveys}
                        zones={isSingleZoneQuarry ? [] : currentQuarryZones}
                        mode="custom_flights"
                        customModeValue="custom_flights"
                        selectedFlightIds={mobileWebFlightId ? [mobileWebFlightId] : []}
                        disabled={currentSurveys.length === 0}
                        emptyLabel="Sin vuelos"
                        title="Seleccionar vuelo para el Visor Web"
                        presets={[]}
                        onSelectPreset={() => {}}
                        onToggleFlight={(flightId) => {
                          const target = currentSurveyByIdMap.get(flightId);
                          if (target) {
                            handleOpenFlightWeb(target);
                          } else {
                            setSelectedWebFlightId(flightId);
                            handleActivateFlight(flightId);
                          }
                        }}
                        onSelectSingle={(flightId) => {
                          const target = currentSurveyByIdMap.get(flightId);
                          if (target) {
                            handleOpenFlightWeb(target);
                          } else {
                            setSelectedWebFlightId(flightId);
                            handleActivateFlight(flightId);
                          }
                        }}
                      />
                    ) : (
                      <MultiFlightSelect
                        variant="mobileCompact"
                        maxWidthClass={showMobileQuarrySelector ? 'max-w-[115px]' : 'max-w-[175px]'}
                        flights={headerSortedSurveys}
                        zones={isSingleZoneQuarry ? [] : currentQuarryZones}
                        mode={isAllFlights ? 'all' : 'custom_flights'}
                        customModeValue="custom_flights"
                        selectedFlightIds={headerFlightSelectionIds}
                        disabled={currentSurveys.length === 0}
                        emptyLabel="Sin vuelos"
                        title="Seleccionar un vuelo, varios vuelos o todos los vuelos"
                        presets={
                          currentSurveys.length > 1
                            ? [
                                {
                                  value: 'all',
                                  label: `Todos los vuelos (${currentSurveys.length})`,
                                },
                              ]
                            : []
                        }
                        onSelectPreset={(preset) => {
                          if (preset === 'all') {
                            handleActivateFlight('all');
                          }
                        }}
                        onToggleFlight={handleToggleHeaderFlight}
                        onSelectSingle={(flightId) => handleActivateFlight(flightId)}
                        onClear={handleResetHeaderFlightToFirst}
                        clearLabel="Limpiar"
                        clearTitle="Limpiar selección y seleccionar el primer vuelo del listado"
                      />
                    ))}
                </div>
              );
            })()}
          </div>
        </div>
      )}



      {/* PANEL PRINCIPAL: Desktop Sidebar + Main Views */}
      <div className="flex flex-col md:flex-row flex-1 min-w-0 overflow-x-clip">

        {/* DESKTOP/TABLET ASIDE BAR (>= md, laterally minimizable) */}
        <aside
          className={`hidden md:flex border-r border-gray-800 bg-[#101724] flex-col justify-between shrink-0 ${
            isSidebarCollapsed ? 'w-[68px]' : 'md:w-56 lg:w-64'
          }`}
        >
          <div className="flex flex-col min-w-0">
            <div
              className={`flex items-center border-b border-gray-800/80 ${
                isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'justify-start px-3 lg:px-4 py-2.5'
              }`}
            >
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed((prev) => !prev)}
                className="p-1.5 rounded-lg bg-[#0b0f17]/80 hover:bg-gray-800 text-gray-300 hover:text-white border border-gray-800 transition cursor-pointer shrink-0"
                title={isSidebarCollapsed ? 'Expandir menú lateral' : 'Minimizar menú lateral'}
                aria-label={isSidebarCollapsed ? 'Expandir menú lateral' : 'Minimizar menú lateral'}
              >
                {isSidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
            </div>

            <nav className={`${isSidebarCollapsed ? 'p-2' : 'p-3 lg:p-4'} space-y-1`}>
              <button
                type="button"
                onClick={() => setActiveTab('tab-flights')}
                title="1. Listado de Vuelos"
                aria-label="1. Listado de Vuelos"
                className={`w-full flex items-center ${
                  isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-flights'
                  ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                  : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                  }`}
              >
                <Plane className="w-5 h-5 shrink-0 text-center text-blue-400" />
                {!isSidebarCollapsed && <span className="truncate">1. Listado de Vuelos</span>}
              </button>

              <button
                type="button"
                onClick={() => setActiveTab('tab-dashboard')}
                title="2. Volúmenes de Acopios"
                aria-label="2. Volúmenes de Acopios"
                className={`w-full flex items-center ${
                  isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-dashboard'
                  ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                  : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                  }`}
              >
                <CubesIcon className="w-5 h-5 shrink-0 text-center text-violet-400" />
                {!isSidebarCollapsed && <span className="truncate">2. Volúmenes de Acopios</span>}
              </button>

              {canAccessViewer3d && (
                <button
                  type="button"
                  onClick={() => setActiveTab('tab-viewer3d')}
                  title="3. Visor 3D & Planos"
                  aria-label="3. Visor 3D & Planos"
                  className={`w-full flex items-center ${
                    isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                  } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-viewer3d'
                    ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                    : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                    }`}
                >
                  <Box className="w-5 h-5 shrink-0 text-center text-cyan-400" />
                  {!isSidebarCollapsed && <span className="truncate">3. Visor 3D &amp; Planos</span>}
                </button>
              )}

              <button
                type="button"
                onClick={() => setActiveTab('tab-downloads')}
                title={`${deliverablesTabNum}. Entregables Oficiales`}
                aria-label={`${deliverablesTabNum}. Entregables Oficiales`}
                className={`w-full flex items-center ${
                  isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-downloads'
                  ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                  : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                  }`}
              >
                <Download className="w-5 h-5 shrink-0 text-center text-rose-400" />
                {!isSidebarCollapsed && (
                  <span className="truncate">{deliverablesTabNum}. Entregables Oficiales</span>
                )}
              </button>

              {canAccessWebViewer && (
                <button
                  type="button"
                  onClick={() => setActiveTab('tab-web-viewer')}
                  title={`${webViewerTabNum}. Visor Web`}
                  aria-label={`${webViewerTabNum}. Visor Web`}
                  className={`w-full flex items-center ${
                    isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                  } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-web-viewer'
                    ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                    : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                    }`}
                >
                  <Globe className="w-5 h-5 shrink-0 text-center text-[#5dd65b]" />
                  {!isSidebarCollapsed && (
                    <span className="truncate">{webViewerTabNum}. Visor Web</span>
                  )}
                </button>
              )}

              {authenticatedRole === 'admin' && currentUserRole === 'admin' && (
                <>
                  <button
                    type="button"
                    onClick={() => setActiveTab('tab-clients-admin')}
                    title={`${clientsTabNum}. Clientes y Usuarios`}
                    aria-label={`${clientsTabNum}. Clientes y Usuarios`}
                    className={`w-full flex items-center ${
                      isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                    } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-clients-admin'
                      ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                      : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                      }`}
                  >
                    <Users className="w-5 h-5 shrink-0 text-amber-400 text-center" />
                    {!isSidebarCollapsed && (
                      <span className="truncate">{clientsTabNum}. Clientes y Usuarios</span>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={() => setActiveTab('tab-settings')}
                    title={`${settingsTabNum}. Configuración Parámetros`}
                    aria-label={`${settingsTabNum}. Configuración Parámetros`}
                    className={`w-full flex items-center ${
                      isSidebarCollapsed ? 'justify-center px-2 py-2.5' : 'gap-3 px-3 py-2.5 text-left'
                    } rounded-lg text-sm font-medium transition cursor-pointer ${activeTab === 'tab-settings'
                      ? 'bg-blue-500/15 text-blue-400 border border-blue-500/30'
                      : 'text-gray-400 hover:bg-gray-800 hover:text-white'
                      }`}
                  >
                    <Sliders className="w-5 h-5 shrink-0 text-emerald-400 text-center" />
                    {!isSidebarCollapsed && (
                      <span className="truncate">{settingsTabNum}. Configuración Parámetros</span>
                    )}
                  </button>
                </>
              )}
            </nav>
          </div>

          {/* Sidebar Footer User Box */}
          <div className="p-3 border-t border-gray-800 bg-[#0b0f17]/40 space-y-2">
            {isSidebarCollapsed ? (
              <div className="flex flex-col items-center gap-1.5">
                <div
                  className="w-9 h-9 rounded-full bg-blue-600 flex items-center justify-center font-bold text-white text-xs shrink-0 uppercase"
                  title={`${loggedUserName} (${userEmail || (loggedUsername ? `@${loggedUsername}` : currentUserRole === 'admin' ? '@admin' : 'cliente')})`}
                >
                  {(loggedUserName || 'ID').slice(0, 2)}
                </div>
                <span className="text-[10px] font-mono text-cyan-400 font-semibold">v7.00</span>
              </div>
            ) : (
              <>
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-full bg-blue-600 flex items-center justify-center font-bold text-white text-xs shrink-0 uppercase">
                    {(loggedUserName || 'ID').slice(0, 2)}
                  </div>
                  <div className="overflow-hidden">
                    <p className="text-xs font-semibold text-white truncate" title={loggedUserName}>
                      {loggedUserName}
                    </p>
                    <p
                      className="text-[10px] text-blue-400 font-mono truncate"
                      title={userEmail || (loggedUsername ? `@${loggedUsername}` : '')}
                    >
                      {userEmail || (loggedUsername ? `@${loggedUsername}` : currentUserRole === 'admin' ? '@admin' : 'cliente')}
                    </p>
                  </div>
                </div>
                <div className="flex items-center justify-between text-[10px] font-mono text-gray-500 pt-1 border-t border-gray-800/60">
                  <span className="font-extrabold tracking-wide">
                    <span className="text-blue-500">INGEO</span>
                    <span className="text-amber-500">DRON</span>
                  </span>
                  <span className="text-cyan-400 font-semibold">v7.00</span>
                </div>
              </>
            )}
          </div>
        </aside>

        {/* CONTENIDO PRINCIPAL */}
        <main
          className={`flex-1 min-w-0 w-full overflow-y-auto p-3 sm:p-4 md:p-6 pb-24 md:pb-6 bg-[#070a10] ${
            activeTab === 'tab-viewer3d' || activeTab === 'tab-web-viewer'
              ? 'flex flex-col'
              : 'space-y-4 sm:space-y-6'
          }`}
        >

          {/* EMPTY STATE: Client has no assigned quarries */}
          {!hasQuarryScope && activeTab !== 'tab-clients-admin' && activeTab !== 'tab-settings' && (
            <section className="glass-panel p-8 rounded-2xl border border-gray-800 text-center space-y-4 max-w-xl mx-auto my-12">
              <div className="w-12 h-12 rounded-xl bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center mx-auto">
                <AlertCircle className="w-6 h-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-lg font-bold text-white">
                  Sin explotaciones asignadas
                </h2>
                <p className="text-xs text-gray-400 leading-relaxed">
                  {activeClient
                    ? `La empresa "${activeClient.name}" no tiene actualmente ninguna cantera o explotación asignada en tu sesión.`
                    : 'Tu cuenta de acceso no tiene ninguna cantera o explotación vinculada actualmente.'}{' '}
                  Por seguridad, solo se muestran los datos de tus propias explotaciones. Contacta con el administrador técnico de INGEODRON para asignar una cantera a tu empresa.
                </p>
              </div>
              {authenticatedRole === 'admin' && (
                <button
                  type="button"
                  onClick={() => setActiveTab('tab-clients-admin')}
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-lg shadow transition cursor-pointer"
                >
                  Gestionar Clientes y Explotaciones
                </button>
              )}
            </section>
          )}

          {/* TAB 1: LISTADO DE VUELOS */}
          {hasQuarryScope && activeTab === 'tab-flights' && (
            <section className="space-y-6">
              <div className="glass-panel p-3.5 sm:p-5 rounded-xl border border-gray-800">
                <div
                  className={`flex gap-2 sm:gap-3 mb-3 px-3 py-2 sm:px-3.5 sm:py-2.5 rounded-xl border border-gray-800 bg-gray-900/60 ${
                    authenticatedRole === 'admin' && currentUserRole === 'admin'
                      ? 'flex-col lg:flex-row lg:items-center lg:justify-between'
                      : 'items-center justify-between'
                  }`}
                >
                  <div className="min-w-0 flex-1">
                    <h2 className="text-sm sm:text-base font-bold text-white flex items-start gap-1.5 min-w-0 leading-snug">
                      <Plane className="w-4 h-4 text-blue-500 shrink-0 mt-0.5" />
                      <span className="min-w-0 flex-1 leading-tight">
                        Histórico de Vuelos
                        <span className="block text-[16px] font-semibold text-blue-400 truncate mt-0.5">
                          {isAllQuarries
                            ? `Todas (${scopedQuarries.length})`
                            : activeQuarry?.name || 'Explotación Activa'}
                        </span>
                      </span>
                    </h2>
                    <p className="hidden md:block text-[11px] text-gray-400 mt-0.5 truncate">
                      Listado completo de vuelos y levantamientos topográficos de la explotación seleccionada ({currentSurveys.length}).
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      disabled={isGeneratingPdf || sortedDisplayedSurveys.length === 0}
                      onClick={handlePrintFlightsListPdf}
                      className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] sm:text-xs font-semibold rounded-lg shadow inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
                      title="Imprimir o descargar PDF con el listado de vuelos"
                    >
                      <Printer className="w-3.5 h-3.5 shrink-0" />
                      <span>{isGeneratingPdf ? 'Generando...' : 'Imprimir PDF'}</span>
                    </button>

                    {authenticatedRole === 'admin' && currentUserRole === 'admin' && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            downloadFlightsCsvTemplate({
                              client: activeClient || clients[0] || null,
                              zones: currentQuarryZones,
                            });
                            showToast('Modelo CSV Vuelos', 'Plantilla CSV de vuelos descargada para rellenar e importar.');
                          }}
                          className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 text-[11px] sm:text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
                          title="Descargar archivo CSV modelo para carga masiva de vuelos"
                        >
                          <Download className="w-3.5 h-3.5 shrink-0" /> Modelo CSV
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setWorkspaceCsvMode('flights');
                            setShowWorkspaceCsvModal(true);
                          }}
                          className="px-2.5 py-1.5 bg-sky-700 hover:bg-sky-600 text-white text-[11px] sm:text-xs font-semibold rounded-lg shadow inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
                          title="Importar vuelos masivamente desde un archivo CSV"
                        >
                          <Upload className="w-3.5 h-3.5 shrink-0" /> Importar CSV
                        </button>
                        <button
                          type="button"
                          onClick={handleOpenAddFlight}
                          className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-[11px] sm:text-xs font-semibold rounded-lg shadow inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
                        >
                          <Plus className="w-3.5 h-3.5 shrink-0" /> Nuevo Vuelo
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Admin Zone Management Strip inside Flights Tab */}
                {authenticatedRole === 'admin' && currentUserRole === 'admin' && !isSingleZoneQuarry && currentQuarryZones.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 mb-4 bg-[#0b0f17]/60 p-2.5 rounded-xl border border-gray-800 text-xs">
                    <span className="text-xs text-gray-400 font-medium mr-1 flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5 text-cyan-400" /> Zonas ({currentQuarryZones.length}):
                    </span>
                    {currentQuarryZones.map((z) => {
                      const zFlightsCount = currentSurveys.filter((s) => surveyHasZone(s, z.id)).length;
                      return (
                        <div
                          key={`flight-zone-chip-${z.id}`}
                          className="inline-flex items-center gap-1.5 bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-1"
                        >
                          <span className="text-cyan-300 font-medium">{z.name}</span>
                          <span className="text-[10px] font-mono text-gray-400">
                            ({zFlightsCount} {zFlightsCount === 1 ? 'vuelo' : 'vuelos'})
                          </span>
                          <button
                            type="button"
                            onClick={() => handleOpenEditZone(z)}
                            className="p-0.5 text-cyan-400 hover:text-cyan-300 hover:bg-gray-800 rounded cursor-pointer"
                            title={`Editar zona ${z.name}`}
                            aria-label={`Editar zona ${z.name}`}
                          >
                            <Edit className="w-3 h-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteZone(z)}
                            className="p-0.5 text-red-400 hover:text-red-300 hover:bg-red-500/15 rounded cursor-pointer"
                            title={`Eliminar zona ${z.name} (${zFlightsCount} vuelo(s) vinculados)`}
                            aria-label={`Eliminar zona ${z.name}`}
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* RESPONSIVE FLIGHTS: Dedicated Mobile Cards (< md) + Full Desktop Table (>= md) */}
                {(() => {
                  const flightsDistinctZoneIds = new Set(
                    sortedDisplayedSurveys.flatMap((s) => getSurveyZoneIds(s))
                  );
                  const showFlightsZoneColumn =
                    !isSingleZoneQuarry &&
                    (currentQuarryZones.length > 1 || flightsDistinctZoneIds.size > 1);
                  return (
                    <>
                      {/* Mobile Flight Cards (< md) */}
                      <div className="md:hidden space-y-2">
                        {sortedDisplayedSurveys.length === 0 ? (
                          <div className="p-5 text-center text-xs text-gray-400 bg-[#0b0f17]/60 rounded-xl border border-dashed border-gray-800">
                            No hay vuelos registrados para esta explotación.
                          </div>
                        ) : (
                          sortedDisplayedSurveys.map((flight) => {
                            const linkedZones = getSurveyZones(flight, currentQuarryZones);
                            const linkedZoneIds = getSurveyZoneIds(flight);
                            const flightStockpiles = stockpilesBySurveyIdMap.get(flight.id) ?? [];
                            const isSingleZoneFlight = linkedZoneIds.length <= 1;
                            const zonePhotoEntries = Object.values(flight.zonePhotos || {}).filter((zp) =>
                              Boolean(zp?.photoUrl)
                            );
                            const linkedZoneBasePhotos = linkedZones.filter((z) => Boolean(z.photoUrl));
                            const rowThumbUrl =
                              flight.photoUrl ||
                              zonePhotoEntries[0]?.photoUrl ||
                              linkedZoneBasePhotos[0]?.photoUrl;
                            const totalFlightPhotosCount = isSingleZoneFlight
                              ? rowThumbUrl
                                ? 1
                                : 0
                              : (flight.photoUrl ? 1 : 0) +
                                zonePhotoEntries.length +
                                linkedZoneBasePhotos.length;
                            const isAdminActions = authenticatedRole === 'admin' && currentUserRole === 'admin';
                            const isFlightSelected =
                              !isAllFlights &&
                              (isMultiFlights
                                ? headerSelectedSurveyIds.has(flight.id)
                                : activeFlight?.id === flight.id);

                            return (
                              <article
                                key={`m-flight-${flight.id}`}
                                className={`flight-row-hover transition-colors rounded-xl px-2.5 py-2 space-y-2 border ${
                                  isFlightSelected
                                    ? 'bg-emerald-950/20 border-emerald-500/60 ring-1 ring-emerald-500/30'
                                    : 'bg-[#0b0f17]/90 border-gray-800'
                                }`}
                              >
                                <div className="flex items-start justify-between gap-2">
                                  <div className="flex items-center gap-2 min-w-0 flex-1">
                                    {rowThumbUrl && (
                                      <button
                                        type="button"
                                        onClick={() => setPreviewFlightPhotos({ flight })}
                                        className="relative w-10 h-10 rounded-lg overflow-hidden border border-gray-700 hover:border-sky-400 transition shrink-0 cursor-pointer bg-[#111827]"
                                        title={`Ver fotografías de ${flight.flightCode} (${totalFlightPhotosCount})`}
                                      >
                                        <img
                                          src={getAuthenticatedPhotoSrc(rowThumbUrl)}
                                          alt={`Foto ${flight.flightCode}`}
                                          className="w-full h-full object-cover"
                                        />
                                        {totalFlightPhotosCount > 1 && (
                                          <span className="absolute bottom-0 right-0 px-1 bg-black/80 text-[8px] font-mono font-bold text-sky-300 rounded-tl leading-tight">
                                            +{totalFlightPhotosCount - 1}
                                          </span>
                                        )}
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => handleActivateFlight(flight.id)}
                                      className="min-w-0 flex-1 text-left bg-transparent cursor-pointer"
                                      title={`Activar vuelo ${flight.flightCode} en toda la aplicación`}
                                    >
                                      <h3 className="text-[13px] font-bold text-white leading-tight truncate flex items-center gap-1.5">
                                        <span className="truncate">{flight.notes || `Misión ${flight.flightCode}`}</span>
                                        {isFlightSelected && (
                                          <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold uppercase shrink-0">
                                            Activo
                                          </span>
                                        )}
                                      </h3>
                                      <div className="flex items-center gap-1.5 mt-0.5 text-[11px] font-mono min-w-0">
                                        <span className="text-sky-300 inline-flex items-center gap-1 shrink-0 font-semibold">
                                          <Calendar className="w-3 h-3 text-blue-400 shrink-0" />
                                          {formatDateEu(flight.surveyDate)}
                                        </span>
                                        <span className="text-gray-600 shrink-0" aria-hidden="true">·</span>
                                        <span className="text-gray-400 text-[10px] inline-flex items-center gap-1 truncate">
                                          <Plane className="w-2.5 h-2.5 text-blue-400 shrink-0" />
                                          <span className="truncate">{flight.flightCode}</span>
                                        </span>
                                      </div>
                                    </button>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => handleActivateFlight(flight.id, 'tab-dashboard')}
                                    className="flight-cubication-btn px-2 py-1 bg-blue-600/20 hover:bg-blue-600/35 text-amber-300 border border-blue-500/40 rounded-lg text-[10px] font-bold transition cursor-pointer inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                                    title="Ver cubicación del vuelo"
                                  >
                                    <CubesIcon className="w-3 h-3 shrink-0" />
                                    <span>Cubicación</span>
                                  </button>
                                </div>

                                {((canAccessWebViewer && flight.webUrl) || isAdminActions) && (
                                  <div className="flex items-center justify-end gap-1.5 pt-1.5 border-t border-gray-800/70">
                                    {canAccessWebViewer && flight.webUrl && (
                                      <button
                                        type="button"
                                        onClick={() => handleOpenFlightWeb(flight)}
                                        className="px-2 py-1 bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300 border border-cyan-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 shrink-0 transition cursor-pointer mr-auto"
                                        title="Abrir Visor Web"
                                      >
                                        <Globe className="w-3 h-3 shrink-0" />
                                        <span>Web</span>
                                      </button>
                                    )}
                                    {isAdminActions && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenAddStockpile(flight.id)}
                                          className="w-7 h-7 bg-indigo-600/20 hover:bg-indigo-600/35 text-indigo-300 border border-indigo-500/40 rounded-lg inline-flex items-center justify-center shrink-0 cursor-pointer"
                                          aria-label={`Añadir acopio al vuelo ${flight.flightCode}`}
                                          title="Añadir acopio"
                                        >
                                          <Plus className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          disabled={flightStockpiles.length === 0}
                                          onClick={() => {
                                            const firstZone = linkedZones[0];
                                            const linkedQ = firstZone
                                              ? quarries.find((q) => q.id === firstZone.quarryId)
                                              : activeQuarry;
                                            setCopyStockpilesModal({
                                              open: true,
                                              clientId: linkedQ?.clientId ?? activeClient?.id,
                                              zoneId: firstZone?.id ?? linkedZoneIds[0],
                                              sourceSurveyId: flight.id,
                                            });
                                          }}
                                          className="w-7 h-7 bg-cyan-600/15 disabled:opacity-40 text-cyan-300 border border-cyan-500/30 rounded-lg inline-flex items-center justify-center shrink-0 cursor-pointer"
                                          aria-label={`Copiar acopios del vuelo ${flight.flightCode}`}
                                          title="Copiar acopios"
                                        >
                                          <Copy className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleOpenEditFlight(flight)}
                                          className="w-7 h-7 bg-gray-800 text-sky-300 border border-gray-700 rounded-lg inline-flex items-center justify-center shrink-0 cursor-pointer"
                                          aria-label={`Editar vuelo ${flight.flightCode}`}
                                          title="Editar vuelo"
                                        >
                                          <Edit className="w-3.5 h-3.5" />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDeleteFlight(flight)}
                                          className="w-7 h-7 bg-red-500/10 text-red-400 border border-red-500/30 rounded-lg inline-flex items-center justify-center shrink-0 cursor-pointer"
                                          aria-label={`Borrar vuelo ${flight.flightCode}`}
                                          title="Borrar vuelo"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
                                  </div>
                                )}
                              </article>
                            );
                          })
                        )}
                      </div>

                      {/* Desktop / Tablet Flights Table (>= md) */}
                      <div className="hidden md:block overflow-x-auto -mx-1 px-1 sm:mx-0 sm:px-0">
                  <table className="w-full md:min-w-[820px] lg:min-w-[920px] text-left text-xs md:text-sm border-collapse">
                    <thead>
                      <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                        <SortableTh
                          label="Código"
                          sortKey="flightCode"
                          sortState={flightsTableSort}
                          onSort={(key) => setFlightsTableSort((prev) => toggleSortState(prev, key))}
                          className="hidden md:table-cell p-2.5 lg:p-3"
                        />
                        <SortableTh
                          label={
                            <>
                              <span className="md:hidden">Vuelo</span>
                              <span className="hidden md:inline">Misión</span>
                            </>
                          }
                          sortKey="mission"
                          sortState={flightsTableSort}
                          onSort={(key) => setFlightsTableSort((prev) => toggleSortState(prev, key))}
                          className="px-2 py-2.5 md:p-2.5 lg:p-3"
                        />
                        <SortableTh
                          label="Fecha Levantamiento"
                          sortKey="surveyDate"
                          sortState={flightsTableSort}
                          onSort={(key) => setFlightsTableSort((prev) => toggleSortState(prev, key))}
                          className="hidden md:table-cell p-2.5 lg:p-3"
                        />
                        {showFlightsZoneColumn && (
                          <SortableTh
                            label="Zona Vinculada"
                            sortKey="zone"
                            sortState={flightsTableSort}
                            onSort={(key) => setFlightsTableSort((prev) => toggleSortState(prev, key))}
                            className="hidden md:table-cell p-2.5 lg:p-3"
                          />
                        )}
                        <SortableTh
                          label={
                            <>
                              <span className="md:hidden">Volumen</span>
                              <span className="hidden md:inline">Cubicación Registrada</span>
                            </>
                          }
                          sortKey="volume"
                          sortState={flightsTableSort}
                          onSort={(key) => setFlightsTableSort((prev) => toggleSortState(prev, key))}
                          className="px-2 py-2.5 md:p-2.5 lg:p-3"
                        />
                        <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                          <span className="md:hidden">Acción</span>
                          <span className="hidden md:inline">{isAdminView ? 'Acciones' : 'Cubicación'}</span>
                        </th>
                        <th className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">Foto</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-800/60">
                      {sortedDisplayedSurveys.length === 0 ? (
                        <tr>
                          <td colSpan={7 - (showFlightsZoneColumn ? 0 : 1)} className="p-6 md:p-8 text-center text-gray-400">
                            No hay vuelos registrados para esta explotación.
                          </td>
                        </tr>
                      ) : (
                        sortedDisplayedSurveys.map((flight, rowIdx) => {
                          const linkedZones = getSurveyZones(flight, currentQuarryZones);
                          const linkedZoneIds = getSurveyZoneIds(flight);
                          const linkedQuarries = Array.from(
                            new Map(
                              linkedZones
                                .map((z) => quarryByIdMap.get(z.quarryId))
                                .filter((q): q is Quarry => Boolean(q))
                                .map((q) => [q.id, q])
                            ).values()
                          );
                          const flightStockpiles = stockpilesBySurveyIdMap.get(flight.id) ?? [];
                          const isSingleZoneFlight = linkedZoneIds.length <= 1;
                          const zonePhotoEntries = Object.values(flight.zonePhotos || {}).filter((zp) =>
                            Boolean(zp?.photoUrl)
                          );
                          const linkedZoneBasePhotos = linkedZones.filter((z) => Boolean(z.photoUrl));
                          const rowThumbUrl =
                            flight.photoUrl ||
                            zonePhotoEntries[0]?.photoUrl ||
                            linkedZoneBasePhotos[0]?.photoUrl;
                          const totalFlightPhotosCount = isSingleZoneFlight
                            ? rowThumbUrl
                              ? 1
                              : 0
                            : (flight.photoUrl ? 1 : 0) +
                              zonePhotoEntries.length +
                              linkedZoneBasePhotos.length;

                          const isFlightSelected =
                            !isAllFlights &&
                            (isMultiFlights
                              ? headerSelectedSurveyIds.has(flight.id)
                              : activeFlight?.id === flight.id);

                          return (
                            <tr
                              key={flight.id}
                              className={`flight-row-hover transition-colors ${
                                isFlightSelected
                                  ? 'bg-emerald-950/25 ring-1 ring-inset ring-emerald-500/45'
                                  : 'odd:bg-[#0a0f1a]/80 even:bg-[#1a2436]'
                              }`}
                            >
                              <td className="hidden md:table-cell p-2.5 lg:p-3 whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => handleActivateFlight(flight.id)}
                                  className="flex items-center gap-2 bg-transparent cursor-pointer text-left"
                                  title={`Activar vuelo ${flight.flightCode} en toda la aplicación`}
                                >
                                  <div className={`p-1.5 rounded-lg shrink-0 ${isFlightSelected ? 'bg-emerald-500/20 text-emerald-300' : 'bg-gray-800 text-blue-400'}`}>
                                    <Plane className="w-3.5 h-3.5" />
                                  </div>
                                  <span
                                    className={`code-font text-[13px] font-semibold ${rowIdx === 1 ? 'text-[#74d4ff]' : 'text-sky-300'
                                      }`}
                                  >
                                    {flight.flightCode}
                                  </span>
                                </button>
                              </td>
                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 font-semibold text-white max-w-[165px] sm:max-w-[230px] md:max-w-none">
                                <div className="md:hidden flex items-center gap-1.5 text-[11px] font-mono text-sky-300 mb-0.5">
                                  <span className="truncate">{flight.flightCode}</span>
                                  <span className="text-gray-400">· {formatDateEu(flight.surveyDate)}</span>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => handleActivateFlight(flight.id)}
                                    className="text-white hover:text-emerald-300 text-xs md:text-sm font-bold truncate md:whitespace-normal block text-left bg-transparent cursor-pointer transition"
                                    title={`Activar vuelo ${flight.flightCode} en toda la aplicación`}
                                  >
                                    {flight.notes || `Misión ${flight.flightCode}`}
                                  </button>
                                  {isFlightSelected && (
                                    <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[10px] font-bold uppercase shrink-0">
                                      Activo
                                    </span>
                                  )}
                                </div>
                                <div className="md:hidden flex flex-wrap items-center gap-1 mt-1 text-[10px] font-normal">
                                  {showFlightsZoneColumn && (linkedZones.length > 0 || linkedZoneIds.length > 0) && (
                                    <span className="px-1.5 py-0.5 rounded bg-[#0b0f17] border border-gray-700 text-cyan-300 truncate max-w-[140px]">
                                      {linkedZones.length > 0
                                        ? linkedZones.map((z) => z.name).join(', ')
                                        : linkedZoneIds.map((id) => `Zona #${id}`).join(', ')}
                                    </span>
                                  )}
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono">
                                    {flightStockpiles.length} ac.
                                  </span>
                                </div>
                                <div className="hidden md:flex flex-wrap items-center gap-2 mt-0.5">
                                  <span className="text-xs font-mono text-gray-400">
                                    {flight.droneModel}
                                  </span>
                                  {!showFlightsZoneColumn && (
                                    <>
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono text-[11px] font-bold">
                                        {flightStockpiles.length} acopio{flightStockpiles.length === 1 ? '' : 's'}
                                      </span>
                                      {currentUserRole === 'admin' && (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenAddStockpile(flight.id)}
                                          className="px-1.5 py-0.5 rounded bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 text-[11px] font-semibold transition cursor-pointer"
                                          title={`Añadir acopio al vuelo ${flight.flightCode}`}
                                        >
                                          + Acopio
                                        </button>
                                      )}
                                    </>
                                  )}
                                </div>
                              </td>
                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-gray-300 whitespace-nowrap">
                                <div className="flex items-center gap-1.5">
                                  <Calendar className="w-3.5 h-3.5 text-blue-400" />
                                  <span>{formatDateEu(flight.surveyDate)}</span>
                                </div>
                              </td>
                              {showFlightsZoneColumn && (
                                <td className="hidden md:table-cell p-2.5 lg:p-3">
                                  <div className="space-y-1.5">
                                    <div className="flex flex-wrap items-center gap-1">
                                      {isAllQuarries &&
                                        linkedQuarries.map((q) => (
                                          <span
                                            key={`flight-q-${flight.id}-${q.id}`}
                                            className="inline-block px-2 py-0.5 rounded bg-blue-500/15 border border-blue-500/30 text-blue-300 text-xs font-semibold"
                                          >
                                            {q.name}
                                          </span>
                                        ))}
                                      {linkedZones.length > 0 ? (
                                        linkedZones.map((z) => {
                                          const hasZonePhoto =
                                            !isSingleZoneFlight && Boolean(flight.zonePhotos?.[z.id]?.photoUrl);
                                          return hasZonePhoto ? (
                                            <button
                                              type="button"
                                              key={`flight-z-${flight.id}-${z.id}`}
                                              onClick={() =>
                                                setPreviewFlightPhotos({ flight, focusZoneId: z.id })
                                              }
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0b0f17] hover:bg-cyan-950/60 border border-cyan-500/40 text-cyan-300 text-xs font-medium transition cursor-pointer"
                                              title={`Ver fotografía de la zona ${z.name}`}
                                            >
                                              <span>{z.name}</span>
                                              <Camera className="w-3 h-3 text-sky-400 shrink-0" />
                                            </button>
                                          ) : (
                                            <span
                                              key={`flight-z-${flight.id}-${z.id}`}
                                              className="inline-block px-2 py-0.5 rounded bg-[#0b0f17] border border-gray-700 text-cyan-300 text-xs font-medium"
                                            >
                                              {z.name}
                                            </span>
                                          );
                                        })
                                      ) : (
                                        linkedZoneIds.map((zId) => {
                                          const hasZonePhoto =
                                            !isSingleZoneFlight && Boolean(flight.zonePhotos?.[zId]?.photoUrl);
                                          return hasZonePhoto ? (
                                            <button
                                              type="button"
                                              key={`flight-z-${flight.id}-${zId}`}
                                              onClick={() =>
                                                setPreviewFlightPhotos({ flight, focusZoneId: zId })
                                              }
                                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0b0f17] hover:bg-cyan-950/60 border border-cyan-500/40 text-cyan-300 text-xs font-medium transition cursor-pointer"
                                              title={`Ver fotografía de Zona #${zId}`}
                                            >
                                              <span>Zona #{zId}</span>
                                              <Camera className="w-3 h-3 text-sky-400 shrink-0" />
                                            </button>
                                          ) : (
                                            <span
                                              key={`flight-z-${flight.id}-${zId}`}
                                              className="inline-block px-2 py-0.5 rounded bg-[#0b0f17] border border-gray-700 text-cyan-300 text-xs font-medium"
                                            >
                                              Zona #{zId}
                                            </span>
                                          );
                                        })
                                      )}
                                    </div>
                                    <div className="flex flex-wrap items-center gap-1">
                                      <span className="px-1.5 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono text-xs font-bold">
                                        {flightStockpiles.length} acopio{flightStockpiles.length === 1 ? '' : 's'}
                                      </span>
                                      {currentUserRole === 'admin' && (
                                        <button
                                          type="button"
                                          onClick={() => handleOpenAddStockpile(flight.id)}
                                          className="px-1.5 py-0.5 rounded bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 text-xs font-semibold transition cursor-pointer"
                                          title={`Añadir acopio al vuelo ${flight.flightCode}`}
                                        >
                                          + Acopio
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                </td>
                              )}

                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 font-mono text-[11px] md:text-[13px] whitespace-nowrap">
                                <div>
                                  <span className="hidden md:inline text-gray-400">Rell: </span>
                                  <span className="text-emerald-400 font-bold">+{formatEsNumber(flight.fillVolumeM3)} m³</span>
                                </div>
                                <div className={flight.cutVolumeM3 > 0 ? '' : 'hidden md:block'}>
                                  <span className="hidden md:inline text-gray-400">Desm: </span>
                                  <span className="text-red-400 font-bold">-{formatEsNumber(flight.cutVolumeM3)} m³</span>
                                </div>
                              </td>
                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                                <div className="flex items-center justify-end gap-1 md:gap-1.5">
                                  {canAccessWebViewer && flight.webUrl && (
                                    <button
                                      type="button"
                                      onClick={() => handleOpenFlightWeb(flight)}
                                      className="px-2 py-1 md:px-2.5 md:py-1.5 bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300 rounded-lg text-[11px] md:text-[13px] font-semibold border border-cyan-500/40 inline-flex items-center gap-1 transition cursor-pointer whitespace-nowrap"
                                      title={`Abrir enlace web del vuelo en la aplicación (${flight.webUrl})`}
                                    >
                                      <Globe className="w-3.5 h-3.5 shrink-0" />
                                      <span>Web</span>
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => handleActivateFlight(flight.id, 'tab-dashboard')}
                                    className="px-2 py-1 md:px-2.5 md:py-1.5 bg-gray-800 hover:bg-gray-700 text-amber-400 rounded-lg text-[11px] md:text-[13px] font-medium border border-gray-700 transition cursor-pointer whitespace-nowrap"
                                    title="Ver cubicación y tablas en Volúmenes de Acopios"
                                  >
                                    Cubicación
                                  </button>
                                  {authenticatedRole === 'admin' && currentUserRole === 'admin' && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          const firstZone = linkedZones[0];
                                          const linkedQ = firstZone
                                            ? quarries.find((q) => q.id === firstZone.quarryId)
                                            : activeQuarry;
                                          setCopyStockpilesModal({
                                            open: true,
                                            clientId: linkedQ?.clientId ?? activeClient?.id,
                                            zoneId: firstZone?.id ?? linkedZoneIds[0],
                                            sourceSurveyId: flight.id,
                                          });
                                        }}
                                        disabled={flightStockpiles.length === 0}
                                        className="hidden sm:inline-flex px-2 py-1.5 bg-cyan-600/15 hover:bg-cyan-600/30 disabled:opacity-40 text-cyan-300 rounded-lg border border-cyan-500/30 text-[13px] transition cursor-pointer items-center gap-1"
                                        title="Copiar acopios de este vuelo a otro vuelo (sin desmonte ni terraplén)"
                                        aria-label={`Copiar acopios del vuelo ${flight.flightCode}`}
                                      >
                                        <Copy className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleOpenEditFlight(flight)}
                                        className="hidden sm:inline-flex px-2 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 rounded-lg border border-gray-700 text-[13px] transition cursor-pointer items-center gap-1"
                                        title="Editar vuelo completo (Admin)"
                                        aria-label={`Editar vuelo ${flight.flightCode}`}
                                      >
                                        <Edit className="w-3.5 h-3.5" />
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => handleDeleteFlight(flight)}
                                        className="hidden sm:inline-flex px-2 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg border border-red-500/30 text-[13px] transition cursor-pointer"
                                        title="Borrar vuelo completo (Admin)"
                                        aria-label={`Borrar vuelo ${flight.flightCode}`}
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    </>
                                  )}
                                </div>
                              </td>
                              <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                                {rowThumbUrl ? (
                                  <button
                                    type="button"
                                    onClick={() => setPreviewFlightPhotos({ flight })}
                                    className="relative inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg overflow-hidden border border-gray-700 hover:border-sky-400 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                    title={`Ver fotografías de ${flight.flightCode} (${totalFlightPhotosCount})`}
                                  >
                                    <img
                                      src={getAuthenticatedPhotoSrc(rowThumbUrl)}
                                      alt={`Foto ${flight.flightCode}`}
                                      className="w-full h-full object-cover"
                                    />
                                    {totalFlightPhotosCount > 1 && (
                                      <span className="absolute bottom-0 right-0 px-1 bg-black/80 text-[9px] font-mono font-bold text-sky-300 rounded-tl">
                                        +{totalFlightPhotosCount - 1}
                                      </span>
                                    )}
                                  </button>
                                ) : (
                                  <span className="text-xs text-gray-500">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                </div>
                    </>
                  );
                })()}
              </div>
            </section>
          )}

          {/* TAB 2: VOLÚMENES DE ACOPIOS */}
          {hasQuarryScope && activeTab === 'tab-dashboard' && (
            <section className="space-y-6">
              {/* Working Flight Selection Banner */}
              <div className="glass-panel px-3 py-2 sm:px-3.5 sm:py-2 rounded-xl border border-gray-800 flex items-center justify-between gap-2 sm:gap-3 text-xs shadow-md">
                <div className="flex items-center gap-2 sm:gap-2.5 min-w-0 flex-1">
                  <div className="p-1.5 bg-emerald-500/15 text-emerald-400 rounded-lg border border-emerald-500/30 shrink-0">
                    <Plane className="w-4 h-4" />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0 flex-1">
                    <span className="font-bold text-white text-xs sm:text-sm whitespace-nowrap">
                      <span className="sm:hidden">Vuelo:</span>
                      <span className="hidden sm:inline">Vuelo Seleccionado:</span>
                    </span>
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-400 text-[11px] font-sans border border-emerald-500/40 font-bold truncate max-w-full">
                      {isAllFlights
                        ? `Todos los vuelos (${currentSurveys.length})`
                        : isMultiFlights
                          ? `${headerSelectedSurveys.length} vuelos (${headerSelectedSurveys
                              .slice(0, 2)
                              .map((s) => s.notes?.trim() || s.flightCode)
                              .join(', ')}${headerSelectedSurveys.length > 2 ? '…' : ''})`
                          : activeFlight
                            ? activeFlight.notes?.trim() || activeFlight.flightCode
                            : 'Sin vuelos'}
                    </span>
                    {!isAllFlights && !isMultiFlights && activeFlight?.surveyDate && (
                      <span className="text-gray-400 text-[11px] whitespace-nowrap">
                        ({formatDateEu(activeFlight.surveyDate)})
                      </span>
                    )}
                    <div className="hidden md:flex items-center flex-wrap gap-x-2 gap-y-0.5 text-[11px] text-gray-400 lg:border-l lg:border-gray-700/80 lg:pl-2.5">
                      {isAllFlights || isMultiFlights ? (
                        <>
                          <span>
                            Explotaciones:{' '}
                            <strong className="text-gray-200">{scopedQuarries.length}</strong>
                          </span>
                          <span>•</span>
                          <span>
                            Vuelos sel.: <strong className="text-emerald-400">{headerSelectedSurveys.length}</strong>
                          </span>
                          {!isSingleZoneQuarry && (
                            <>
                              <span>•</span>
                              <span>
                                Zonas: <strong className="text-emerald-400">{currentQuarryZones.length}</strong>
                              </span>
                            </>
                          )}
                          <span>•</span>
                          <span>
                            Acopios: <strong className="text-cyan-400">{tableFilteredStockpiles.length}</strong>
                          </span>
                        </>
                      ) : (
                        <>
                          <span>
                            Dron: <strong className="text-gray-200">{activeFlight?.droneModel || 'DJI Matrice 4E RTK'}</strong>
                          </span>
                          <span>•</span>
                          <span>
                            Operador: <strong className="text-cyan-400">{activeFlight?.operator || 'INGEDRON'}</strong>
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('tab-flights')}
                  className="px-2.5 py-1 sm:px-3 sm:py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-[11px] sm:text-xs font-semibold border border-gray-700 transition shrink-0 whitespace-nowrap cursor-pointer"
                >
                  Lista de vuelos
                </button>
              </div>

              {/* Full-width Stockpiles breakdown + Official PDF Report below */}
              <div className="space-y-6">
                {/* Table of Stockpiles per Zone/Flight */}
                <div className="glass-panel p-3.5 sm:p-5 rounded-xl border border-gray-800 flex flex-col justify-between min-w-0">
                  <div>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                      <div>
                        <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-1.5 leading-tight">
                          <CubesIcon className="w-4 h-4 text-blue-500 shrink-0" />{' '}
                          {isSingleZoneQuarry
                            ? 'Desglose de Acopios por Vuelo'
                            : 'Desglose de Acopios por Zona y Vuelo'}
                        </h2>
                        <p className="hidden md:block text-[11px] text-gray-400 mt-0.5">
                          {isSingleZoneQuarry
                            ? 'Explotación (zona única) → Vuelos → 1 o varios Acopios medidos'
                            : 'Explotación única → Zonas únicas → Vuelos → 1 o varios Acopios medidos'}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {authenticatedRole === 'admin' && currentUserRole === 'admin' && (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                downloadStockpilesCsvTemplate({
                                  client: activeClient || clients[0] || null,
                                  surveys: currentSurveys,
                                });
                                showToast('Modelo CSV Acopios', 'Plantilla CSV de acopios descargada para rellenar e importar.');
                              }}
                              className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-indigo-300 border border-gray-700 text-xs font-semibold rounded-lg flex items-center gap-1 transition cursor-pointer"
                              title="Descargar archivo CSV modelo para carga masiva de acopios"
                            >
                              <Download className="w-3.5 h-3.5" /> Modelo CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setWorkspaceCsvMode('stockpiles');
                                setShowWorkspaceCsvModal(true);
                              }}
                              className="px-3 py-1.5 bg-sky-700 hover:bg-sky-600 text-white text-xs font-semibold rounded-lg shadow flex items-center gap-1 transition cursor-pointer"
                              title="Importar acopios masivamente desde un archivo CSV"
                            >
                              <Upload className="w-3.5 h-3.5" /> Importar CSV
                            </button>
                            <button
                              type="button"
                              onClick={() => setShowPdfMeasurementsModal(true)}
                              className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white text-xs font-semibold rounded-lg shadow flex items-center gap-1 transition cursor-pointer"
                              title="Extraer e importar automáticamente todos los acopios desde un PDF de mediciones (3Dsurvey)"
                            >
                              <FileText className="w-3.5 h-3.5" /> Importar PDF
                            </button>
                            {!isSingleZoneQuarry && (
                              <button
                                type="button"
                                onClick={handleOpenAddZone}
                                className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-cyan-300 border border-gray-700 text-xs font-semibold rounded-lg flex items-center gap-1 transition cursor-pointer"
                              >
                                <Plus className="w-3.5 h-3.5" /> Nueva Zona
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                setCopyStockpilesModal({
                                  open: true,
                                  clientId: activeClient?.id,
                                  zoneId:
                                    selectedZoneFilterIds.length === 1
                                      ? selectedZoneFilterIds[0]
                                      : activeZone?.id,
                                  sourceSurveyId: activeFlight?.id,
                                })
                              }
                              className="px-3 py-1.5 bg-cyan-700 hover:bg-cyan-600 text-white text-xs font-semibold rounded-lg shadow flex items-center gap-1 transition cursor-pointer"
                              title="Copiar acopios sin desmonte ni terraplén de un vuelo a otro dentro de la misma zona y cliente"
                            >
                              <Copy className="w-3.5 h-3.5" /> Copiar a Vuelo
                            </button>
                            <button
                              type="button"
                              onClick={() => handleOpenAddStockpile(activeFlight?.id)}
                              className="px-3 py-1.5 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold rounded-lg shadow flex items-center gap-1 transition cursor-pointer"
                            >
                              <Plus className="w-3.5 h-3.5" /> Nuevo Acopio
                            </button>
                          </>
                        )}
                        <div
                          className="inline-flex items-center bg-[#0b0f17] border border-gray-700 rounded-lg p-0.5 text-[11px]"
                          role="group"
                          aria-label="Tipo de informe PDF"
                        >
                          <button
                            type="button"
                            onClick={() => setPdfReportType('simple')}
                            className={`px-2 py-1 rounded-md font-semibold transition cursor-pointer flex items-center gap-1 ${
                              pdfReportType === 'simple'
                                ? 'bg-emerald-600 text-white shadow-sm'
                                : 'text-gray-400 hover:text-white'
                            }`}
                            title="Informe PDF simple (misma plantilla sin el capítulo de Resumen Individual por Vuelo, Zona y Acopio)"
                          >
                            <FileText className="w-3 h-3" /> Simple
                          </button>
                          <button
                            type="button"
                            onClick={() => setPdfReportType('standard')}
                            className={`px-2 py-1 rounded-md font-semibold transition cursor-pointer flex items-center gap-1 ${
                              pdfReportType === 'standard'
                                ? 'bg-blue-600 text-white shadow-sm'
                                : 'text-gray-400 hover:text-white'
                            }`}
                            title="Informe PDF estándar (formato completo con resumen individual sin fotografías)"
                          >
                            <FileText className="w-3 h-3" /> Estándar
                          </button>
                          <button
                            type="button"
                            onClick={() => setPdfReportType('photographic')}
                            className={`px-2 py-1 rounded-md font-semibold transition cursor-pointer flex items-center gap-1 ${
                              pdfReportType === 'photographic'
                                ? 'bg-amber-600 text-white shadow-sm'
                                : 'text-gray-400 hover:text-white'
                            }`}
                            title="Informe PDF fotográfico (añade columna final con miniaturas de las fotos de los acopios)"
                          >
                            <Camera className="w-3 h-3" /> Fotográfico
                          </button>
                        </div>
                        <button
                          type="button"
                          disabled={isGeneratingPdf || tableFilteredSurveys.length === 0 || tableFilteredZones.length === 0}
                          onClick={() => handleRequestZonePdf(pdfReportType)}
                          className="px-2.5 py-1 bg-blue-600 hover:bg-blue-500 disabled:opacity-50 text-white text-[11px] leading-tight font-semibold rounded-lg shadow flex items-center gap-1 transition cursor-pointer"
                          title={
                            pdfReportType === 'photographic'
                              ? 'Descargar Informe Fotográfico PDF con miniaturas de los acopios'
                              : pdfReportType === 'simple'
                                ? 'Descargar Informe Simple PDF (misma plantilla sin Resumen Individual por Vuelo, Zona y Acopio)'
                                : 'Descargar Informe Técnico PDF estándar con los datos visibles en la tabla según los filtros'
                          }
                        >
                          <FileText className="w-3 h-3 shrink-0" />{' '}
                          {isGeneratingPdf
                            ? 'Generando...'
                            : pdfReportType === 'photographic'
                              ? 'PDF Fotográfico'
                              : pdfReportType === 'simple'
                                ? 'PDF Simple'
                                : 'Reporte PDF'}
                        </button>
                        <button
                          type="button"
                          disabled={tableFilteredSurveys.length === 0 || tableFilteredZones.length === 0}
                          onClick={async () => {
                            if (tableFilteredSurveys.length === 0 || tableFilteredZones.length === 0) {
                              showToast(
                                'Exportación Excel',
                                'No hay datos visibles en la tabla según los filtros actuales para exportar a Excel.',
                                'error'
                              );
                              return;
                            }
                            try {
                              const { exportQuarryToExcel } = await import('./utils/exportUtils.ts');
                              exportQuarryToExcel(
                                consolidatedQuarryForExport,
                                tableFilteredZones,
                                tableFilteredSurveys,
                                activeClient,
                                tableFilteredStockpiles,
                                {
                                  filterSummary: tableFilterSummary,
                                  fileTag: 'Tabla_Filtrada',
                                  singleZoneMode: isSingleZoneQuarry,
                                }
                              );
                              showToast(
                                'Exportación Excel',
                                isSingleZoneQuarry
                                  ? `Libro Excel descargado según los filtros de la tabla (${tableFilteredStockpiles.length} ${tableFilteredStockpiles.length === 1 ? 'acopio' : 'acopios'}, ${tableFilteredSurveys.length} ${tableFilteredSurveys.length === 1 ? 'vuelo' : 'vuelos'}).`
                                  : `Libro Excel descargado según los filtros de la tabla (${tableFilteredStockpiles.length} ${tableFilteredStockpiles.length === 1 ? 'acopio' : 'acopios'}, ${tableFilteredSurveys.length} ${tableFilteredSurveys.length === 1 ? 'vuelo' : 'vuelos'}, ${tableFilteredZones.length} ${tableFilteredZones.length === 1 ? 'zona' : 'zonas'}).`,
                                'success'
                              );
                            } catch (err: any) {
                              showToast('Error Excel', err?.message || 'No se pudo generar el archivo Excel.', 'error');
                            }
                          }}
                          className="px-2.5 py-1 bg-emerald-700 hover:bg-emerald-600 disabled:opacity-50 text-white text-[11px] leading-tight rounded-lg shadow flex items-center gap-1 transition font-semibold cursor-pointer"
                          title="Descargar libro Excel con los datos visibles en la tabla según los filtros aplicados"
                        >
                          <FileSpreadsheet className="w-3 h-3 shrink-0" /> Excel
                        </button>
                      </div>
                    </div>



                    {/* Segmented Switcher when >= 2 flights are selected: Desglose vs Comparativa entre Vuelos */}
                    {tableFilteredSurveys.length >= 2 && (
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                        <div
                          className="grid grid-cols-2 sm:inline-flex items-center bg-[#0b0f17] border border-gray-800 rounded-lg p-1 text-xs w-full sm:w-auto"
                          role="tablist"
                          aria-label="Modo de visualización de acopios"
                        >
                          <button
                            type="button"
                            role="tab"
                            aria-selected={stockpilesTableViewMode === 'breakdown'}
                            onClick={() => setStockpilesTableViewMode('breakdown')}
                            className={`px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-md font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                              stockpilesTableViewMode === 'breakdown'
                                ? 'bg-blue-600 text-white shadow-sm'
                                : 'text-gray-400 hover:text-white'
                            }`}
                          >
                            <CubesIcon className="w-3.5 h-3.5 shrink-0" />
                            <span>Desglose</span>
                            <span className="hidden sm:inline">por Acopio</span>
                          </button>
                          <button
                            type="button"
                            role="tab"
                            aria-selected={stockpilesTableViewMode === 'comparison'}
                            onClick={() => setStockpilesTableViewMode('comparison')}
                            className={`px-2.5 sm:px-3 py-2 sm:py-1.5 rounded-md font-semibold transition cursor-pointer inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 ${
                              stockpilesTableViewMode === 'comparison'
                                ? 'bg-cyan-600 text-white shadow-sm'
                                : 'text-gray-400 hover:text-white'
                            }`}
                          >
                            <GitCompareArrows className="w-3.5 h-3.5 shrink-0" />
                            <span>Comparativa ({tableFilteredSurveys.length})</span>
                          </button>
                        </div>
                        {stockpilesTableViewMode === 'comparison' && (
                          <span className="text-[11px] text-gray-400">
                            {isSingleZoneQuarry
                              ? 'Comparación cronológica por acopio entre los vuelos filtrados'
                              : 'Comparación cronológica por acopio y zona entre los vuelos filtrados'}
                          </span>
                        )}
                      </div>
                    )}

                    {/* Multi-zone separation & expand/collapse controls bar when 2+ zones are active */}
                    {isMultiZoneSeparated && (() => {
                      const expandedCount = activeDashboardZoneKeys.filter(
                        (k) => !isDashboardZoneCollapsed(k)
                      ).length;
                      const allExpanded = expandedCount === activeDashboardZoneKeys.length;
                      const allCollapsed = expandedCount === 0;
                      return (
                        <div className="mt-2 pt-3 border-t border-gray-800/90 flex flex-wrap items-center justify-between gap-2 text-xs">
                          <div className="hidden md:flex flex-wrap items-center gap-2 text-gray-300">
                            <Layers className="w-4 h-4 text-cyan-400 shrink-0" />
                            <span className="font-semibold text-white">
                              {activeDashboardZoneKeys.length} zonas en tablas separadas
                            </span>
                            <span className="text-gray-400">
                              ({expandedCount}/{activeDashboardZoneKeys.length}{' '}
                              {expandedCount === 1 ? 'desplegada' : 'desplegadas'})
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              disabled={allExpanded}
                              onClick={() =>
                                setAllDashboardZonesCollapsed(activeDashboardZoneKeys, false)
                              }
                              className="px-2.5 py-1 rounded-lg bg-cyan-600/20 hover:bg-cyan-600/35 disabled:opacity-45 text-cyan-300 border border-cyan-500/40 text-[11px] font-semibold transition cursor-pointer disabled:cursor-default"
                            >
                              Desplegar todas
                            </button>
                            <button
                              type="button"
                              disabled={allCollapsed}
                              onClick={() =>
                                setAllDashboardZonesCollapsed(activeDashboardZoneKeys, true)
                              }
                              className="px-2.5 py-1 rounded-lg bg-[#0b0f17] hover:bg-gray-800 disabled:opacity-45 text-gray-300 border border-gray-700 text-[11px] font-semibold transition cursor-pointer disabled:cursor-default"
                            >
                              Ocultar todas
                            </button>
                          </div>
                        </div>
                      );
                    })()}

                    {/* Single-zone Table (when <= 1 zone is shown, render inline inside this card) */}
                    {!isMultiZoneSeparated && (
                    <div>
                      {isComparisonViewActive ? (
                        (() => {
                          const { chronSurveys, zoneBlocks } = dashboardComparisonData;
                          const compColCount = 3 + chronSurveys.length;

                          return (
                            <>
                              <p className="md:hidden text-[11px] text-cyan-300/90 mb-1.5">
                                Desliza horizontalmente para comparar los vuelos →
                              </p>
                              <div className="overflow-x-auto touch-scroll-x -mx-1 px-1 sm:mx-0 sm:px-0">
                              <table className="w-full min-w-[540px] md:min-w-[820px] text-left text-xs md:text-sm border-collapse">
                                <thead>
                                  <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-cyan-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                                    <th className="hidden md:table-cell p-2.5 lg:p-3">Código</th>
                                    <th className="sticky left-0 z-10 bg-[#253657] md:static px-2 py-2.5 md:p-2.5 lg:p-3 shadow-[2px_0_6px_rgba(0,0,0,0.25)] md:shadow-none">Acopio / Material</th>
                                    {chronSurveys.map((s) => (
                                      <th
                                        key={`comp-th-${s.id}`}
                                        className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right whitespace-nowrap"
                                      >
                                        <div className="font-mono text-sky-300">{s.flightCode}</div>
                                        <div className="text-[10px] font-normal text-gray-300">
                                          {formatDateEu(s.surveyDate)}
                                        </div>
                                      </th>
                                    ))}
                                    <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right whitespace-nowrap text-cyan-300">
                                      Variación (1º → Últ.)
                                    </th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-gray-800/60">
                                  {zoneBlocks.length === 0 ? (
                                    <tr>
                                      <td colSpan={compColCount} className="p-6 text-center text-gray-400">
                                        Selecciona al menos 2 vuelos que compartan una zona para comparar sus acopios.
                                      </td>
                                    </tr>
                                  ) : (
                                    zoneBlocks.map((block) => {
                                      const flightZoneThumb = block.zSurveys.find((s) =>
                                        Boolean(s.zonePhotos?.[block.zone.id]?.photoUrl || s.photoUrl)
                                      );
                                      const flightZoneThumbUrl = flightZoneThumb
                                        ? flightZoneThumb.zonePhotos?.[block.zone.id]?.photoUrl || flightZoneThumb.photoUrl
                                        : undefined;
                                      const areSingleZoneSurveys = block.zSurveys.every(
                                        (s) => getSurveyZoneIds(s).length <= 1
                                      );
                                      return (
                                      <React.Fragment key={`comp-zone-${block.zone.id}`}>
                                        {!isSingleZoneQuarry && (
                                        <tr className="bg-cyan-950/30 border-y border-cyan-800/60">
                                          <td colSpan={compColCount} className="px-2.5 py-2 lg:px-3">
                                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                                <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                                <span className="font-bold text-white">
                                                  {block.zone.name}
                                                </span>
                                                <span className="text-gray-500" aria-hidden="true">·</span>
                                                <span className="font-mono text-[11px] font-semibold text-cyan-300">
                                                  {block.zone.code}
                                                </span>
                                                {block.quarryName && (
                                                  <>
                                                    <span className="text-gray-500 hidden sm:inline" aria-hidden="true">·</span>
                                                    <span className="text-[11px] text-gray-400 hidden sm:inline">
                                                      {block.quarryName}
                                                    </span>
                                                  </>
                                                )}
                                              </div>
                                              <div className="flex items-center gap-2 text-[11px] font-mono text-gray-300 tabular-nums">
                                                <span>
                                                  {block.compRows.length}{' '}
                                                  {block.compRows.length === 1 ? 'acopio comparado' : 'acopios comparados'}
                                                </span>
                                                <span className="text-gray-500" aria-hidden="true">·</span>
                                                <span className="text-cyan-300">
                                                  {block.zSurveys.length} {block.zSurveys.length === 1 ? 'vuelo' : 'vuelos'}
                                                </span>
                                                {block.zone.photoUrl && !(areSingleZoneSurveys && flightZoneThumbUrl) && (
                                                  <button
                                                    type="button"
                                                    onClick={() => setPreviewZonePhoto(block.zone)}
                                                    className="w-7 h-7 rounded-md overflow-hidden border border-cyan-500/40 hover:border-cyan-300 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                                    title={`Ver fotografía de la zona ${block.zone.name}`}
                                                  >
                                                    <img
                                                      src={getAuthenticatedPhotoSrc(block.zone.photoUrl)}
                                                      alt={`Foto zona ${block.zone.name}`}
                                                      className="w-full h-full object-cover"
                                                    />
                                                  </button>
                                                )}
                                                {flightZoneThumb && flightZoneThumbUrl && (
                                                  <button
                                                    type="button"
                                                    onClick={() =>
                                                      setPreviewFlightPhotos({
                                                        flight: flightZoneThumb,
                                                        focusZoneId: block.zone.id,
                                                      })
                                                    }
                                                    className="w-7 h-7 rounded-md overflow-hidden border border-sky-500/40 hover:border-sky-300 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                                    title={`Ver fotografía del vuelo ${flightZoneThumb.flightCode} en ${block.zone.name}`}
                                                  >
                                                    <img
                                                      src={getAuthenticatedPhotoSrc(flightZoneThumbUrl)}
                                                      alt={`Foto vuelo ${flightZoneThumb.flightCode}`}
                                                      className="w-full h-full object-cover"
                                                    />
                                                  </button>
                                                )}
                                              </div>
                                            </div>
                                          </td>
                                        </tr>
                                        )}

                                        {block.compRows.map((cRow, cIdx) => (
                                          <tr
                                            key={`comp-row-${block.zone.id}-${cRow.code}-${cIdx}`}
                                            className="flight-row-hover transition-colors odd:bg-[#0a0f1a]/80 even:bg-[#1a2436]"
                                          >
                                            <td className="hidden md:table-cell p-2.5 lg:p-3">
                                              <span className="code-font text-[13px] font-semibold text-indigo-300 whitespace-nowrap">
                                                {cRow.code}
                                              </span>
                                            </td>
                                            <td className="sticky left-0 z-10 bg-[#0d1422] md:bg-transparent md:static px-2 py-2.5 md:p-2.5 lg:p-3 max-w-[145px] sm:max-w-[200px] md:max-w-none shadow-[2px_0_6px_rgba(0,0,0,0.22)] md:shadow-none">
                                              <div className="font-semibold text-white truncate md:whitespace-normal">{cRow.name}</div>
                                              <div className="text-[11px] text-blue-300 mt-0.5 truncate md:whitespace-normal">
                                                {cRow.material}
                                              </div>
                                            </td>
                                            {chronSurveys.map((s) => {
                                              const cell = cRow.bySurveyId.get(s.id);
                                              if (!cell || !cell.hasData) {
                                                return (
                                                  <td
                                                    key={`comp-cell-${block.zone.id}-${cIdx}-${s.id}`}
                                                    className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right text-gray-500 font-mono"
                                                  >
                                                    —
                                                  </td>
                                                );
                                              }
                                              const isUncubed =
                                                Math.abs(cell.fillM3) < 0.01 &&
                                                Math.abs(cell.cutM3) < 0.01;
                                              return (
                                                <td
                                                  key={`comp-cell-${block.zone.id}-${cIdx}-${s.id}`}
                                                  className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums"
                                                >
                                                  {isUncubed ? (
                                                    <div>
                                                      <div className="text-gray-400 font-semibold">0 m³</div>
                                                      <div className="text-[10px] text-amber-300">
                                                        Sin cubicar
                                                      </div>
                                                    </div>
                                                  ) : (
                                                    <div>
                                                      <div className="text-blue-400 font-bold">
                                                        {formatEsNumber(cell.netM3)} m³
                                                      </div>
                                                      <div className="text-[11px] text-cyan-300">
                                                        {formatEsNumber(cell.tons, 1)} t
                                                      </div>
                                                      {cell.totalCostEur !== null && (
                                                        <div className="text-[11px] text-emerald-300 font-semibold">
                                                          {formatEsNumber(cell.totalCostEur, 2)} €
                                                        </div>
                                                      )}
                                                      <div className="hidden lg:block text-[10px] text-gray-400">
                                                        +{formatEsNumber(cell.fillM3)} / -{formatEsNumber(cell.cutM3)}
                                                      </div>
                                                    </div>
                                                  )}
                                                </td>
                                              );
                                            })}
                                            <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                              {cRow.diffNetM3 === null || cRow.diffTons === null ? (
                                                <span className="text-[11px] text-gray-500">1 vuelo</span>
                                              ) : (
                                                <div>
                                                  <div
                                                    className={`font-bold ${
                                                      cRow.diffNetM3 > 0
                                                        ? 'text-emerald-400'
                                                        : cRow.diffNetM3 < 0
                                                          ? 'text-rose-400'
                                                          : 'text-gray-300'
                                                    }`}
                                                  >
                                                    {cRow.diffNetM3 > 0 ? '+' : ''}
                                                    {formatEsNumber(cRow.diffNetM3)} m³
                                                  </div>
                                                  <div className="text-[11px] text-gray-300">
                                                    {cRow.diffTons > 0 ? '+' : ''}
                                                    {formatEsNumber(cRow.diffTons, 1)} t
                                                    {cRow.pctChange !== null
                                                      ? ` (${cRow.pctChange > 0 ? '+' : ''}${formatEsNumber(cRow.pctChange, 1)}%)`
                                                      : ''}
                                                  </div>
                                                  {cRow.diffCostEur !== null && (
                                                    <div
                                                      className={`text-[11px] font-semibold ${
                                                        cRow.diffCostEur > 0
                                                          ? 'text-emerald-300'
                                                          : cRow.diffCostEur < 0
                                                            ? 'text-rose-300'
                                                            : 'text-gray-300'
                                                      }`}
                                                    >
                                                      {cRow.diffCostEur > 0 ? '+' : ''}
                                                      {formatEsNumber(cRow.diffCostEur, 2)} €
                                                    </div>
                                                  )}
                                                </div>
                                              )}
                                            </td>
                                          </tr>
                                        ))}
                                      </React.Fragment>
                                      );
                                    })
                                  )}
                                </tbody>
                              </table>
                            </div>
                            </>
                          );
                        })()
                      ) : (() => {
                        const rows = tableSortedStockpileRows;
                        const showZoneColumnInTable = !isSingleZoneQuarry;
                        const zoneGroups = dashboardBreakdownZoneGroups;
                        const hasAnyZones = !isSingleZoneQuarry && zoneGroups.some((g) => g.hasZone);

                        const sumFill = rows.reduce((acc, r) => acc + r.st.fillVolumeM3, 0);
                        const sumCut = rows.reduce((acc, r) => acc + r.st.cutVolumeM3, 0);
                        const sumTon = Math.round(rows.reduce((acc, r) => acc + r.st.tonnageEst, 0) * 10) / 10;
                        const sumArea = rows.reduce((acc, r) => {
                          const area =
                            r.st.areaM2 ??
                            Math.round(
                              Math.max(Math.abs(r.st.fillVolumeM3 || 0), Math.abs(r.st.cutVolumeM3 || 0)) / 6.2
                            );
                          return acc + area;
                        }, 0);
                        const hasAnyCost = rows.some(
                          (r) =>
                            typeof r.st.costPerTonEur === 'number' &&
                            Number.isFinite(r.st.costPerTonEur) &&
                            r.st.costPerTonEur > 0
                        );
                        const showCostColumns = currentUserRole === 'admin' || hasAnyCost;
                        const tableColCount =
                          (currentUserRole === 'admin' ? 13 : 12) -
                          (showZoneColumnInTable ? 0 : 1) -
                          (showCostColumns ? 0 : 2);
                        const sumTotalCost =
                          Math.round(
                            rows.reduce((acc, r) => {
                              if (
                                typeof r.st.costPerTonEur === 'number' &&
                                Number.isFinite(r.st.costPerTonEur) &&
                                r.st.costPerTonEur > 0
                              ) {
                                return acc + Math.abs(r.st.tonnageEst || 0) * r.st.costPerTonEur;
                              }
                              return acc;
                            }, 0) * 100
                          ) / 100;

                        return (
                          <>
                            {/* Mobile Stockpiles Card List (< md) */}
                            <div className="md:hidden space-y-3">
                              {rows.length === 0 ? (
                                <div className="p-6 text-center text-xs text-gray-400 bg-[#0b0f17]/60 rounded-xl border border-dashed border-gray-800">
                                  No hay acopios registrados para el filtro seleccionado.
                                </div>
                              ) : (
                                <>
                                  {zoneGroups.map((group) => (
                                    <div key={`m-zone-grp-${group.key}`} className="space-y-2.5">
                                        {hasAnyZones && (
                                          <div className="bg-cyan-950/30 border border-cyan-800/60 rounded-xl px-3 py-2 flex items-center gap-2 text-xs">
                                            <div className="min-w-0 flex items-center gap-1.5">
                                              <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                              <span className="font-bold text-white truncate">{group.label}</span>
                                            </div>
                                          </div>
                                        )}

                                        {group.rows.map(({ st, survey, zone, zones: surveyZones }) => {
                                          const linkedZones =
                                            surveyZones && surveyZones.length > 0
                                              ? surveyZones
                                              : zone
                                                ? [zone]
                                                : [];
                                          const hasRowCost =
                                            typeof st.costPerTonEur === 'number' &&
                                            Number.isFinite(st.costPerTonEur) &&
                                            st.costPerTonEur > 0;
                                          const showMobileUnitCost = currentUserRole === 'admin' || hasRowCost;
                                          const rowTotalCost = hasRowCost
                                            ? Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur! * 100) / 100
                                            : null;

                                          return (
                                            <article
                                              key={`m-st-${st.id}`}
                                              className="flight-row-hover transition-colors bg-[#0b0f17]/90 border border-gray-800 rounded-xl p-3.5 space-y-2.5"
                                            >
                                              <div className="flex items-start justify-between gap-2.5">
                                                <div className="min-w-0 flex-1 space-y-1">
                                                  {survey && (
                                                    <div className="flex flex-wrap items-center gap-1.5">
                                                      <span className="text-[11px] font-mono text-sky-300">
                                                        {survey.flightCode} ({formatDateEu(survey.surveyDate)})
                                                      </span>
                                                    </div>
                                                  )}
                                                  <h4 className="text-sm font-bold text-white leading-snug">
                                                    {st.name}
                                                  </h4>
                                                </div>

                                                <div className="flex flex-col items-end gap-1.5 shrink-0">
                                                  <button
                                                    type="button"
                                                    onClick={() => handleOpenEditStockpile(st)}
                                                    className="px-2 py-0.5 rounded-md bg-blue-500/10 border border-blue-500/30 text-blue-300 text-[11px] font-medium inline-flex items-center gap-1 max-w-[165px] cursor-pointer"
                                                    title="Cambiar material y densidad"
                                                  >
                                                    <span className="truncate">{st.material}</span>
                                                    <Sliders className="w-3 h-3 shrink-0" />
                                                  </button>

                                                  {st.photoUrl && (
                                                    <button
                                                      type="button"
                                                      onClick={() => setPreviewStockpilePhoto(st)}
                                                      className="w-12 h-12 rounded-xl overflow-hidden border border-gray-700 hover:border-cyan-400 transition shrink-0 cursor-pointer bg-[#111827]"
                                                      title={`Ver fotografía de ${st.name}`}
                                                    >
                                                      <img
                                                        src={getAuthenticatedPhotoSrc(st.photoUrl)}
                                                        alt={`Foto ${st.name}`}
                                                        className="w-full h-full object-cover"
                                                      />
                                                    </button>
                                                  )}
                                                </div>
                                              </div>

                                              {/* Metrics Box as Table (Relleno / Desmonte / Densidad / Coste ud. / Neto) */}
                                              <div className="bg-[#111827]/90 border border-gray-800 rounded-lg px-2.5 py-2 font-mono leading-tight tabular-nums">
                                                <div className="overflow-x-auto touch-scroll-x">
                                                  <table className="w-full border-collapse">
                                                    <thead>
                                                      <tr className="border-b border-gray-800/80 font-sans text-[9.5px] uppercase text-gray-400">
                                                        <th className="pb-1.5 pr-1 font-semibold text-left whitespace-nowrap">
                                                          Relleno <span className="normal-case text-gray-500">(m³)</span>
                                                        </th>
                                                        <th className="pb-1.5 px-1 font-semibold text-center whitespace-nowrap">
                                                          Desmonte <span className="normal-case text-gray-500">(m³)</span>
                                                        </th>
                                                        <th className="pb-1.5 px-1 font-semibold text-center whitespace-nowrap">
                                                          Densidad <span className="normal-case text-gray-500">(t/m³)</span>
                                                        </th>
                                                        {showMobileUnitCost && (
                                                          <th className="pb-1.5 px-1 font-semibold text-center whitespace-nowrap">
                                                            Coste ud. <span className="normal-case text-gray-500">(€/t)</span>
                                                          </th>
                                                        )}
                                                        <th className="pb-1.5 pl-1 font-semibold text-right whitespace-nowrap">
                                                          Neto / Ton. <span className="normal-case text-gray-500">(m³/t)</span>
                                                        </th>
                                                      </tr>
                                                    </thead>
                                                    <tbody className="text-[13px]">
                                                      <tr>
                                                        <td className="pt-1.5 pr-1 align-middle text-left text-emerald-400 font-bold whitespace-nowrap">
                                                          +{formatEsNumber(st.fillVolumeM3)}
                                                        </td>
                                                        <td className="pt-1.5 px-1 align-middle text-center text-red-400 font-bold whitespace-nowrap">
                                                          -{formatEsNumber(st.cutVolumeM3)}
                                                        </td>
                                                        <td className="pt-1.5 px-1 align-middle text-center whitespace-nowrap">
                                                          <InlineDensityCell
                                                            compact
                                                            hideUnit
                                                            align="center"
                                                            textSizeClass="text-[13px]"
                                                            inputWidthClass="w-[52px]"
                                                            value={st.densityTonM3 || 1.68}
                                                            stockpileName={st.name}
                                                            onCommit={(nextDensity) => handleQuickUpdateStockpileDensity(st, nextDensity)}
                                                          />
                                                        </td>
                                                        {showMobileUnitCost && (
                                                          <td className="pt-1.5 px-1 align-middle text-center whitespace-nowrap">
                                                            <InlineCostCell
                                                              compact
                                                              hideUnit
                                                              align="center"
                                                              textSizeClass="text-[13px]"
                                                              inputWidthClass="w-[56px]"
                                                              value={st.costPerTonEur}
                                                              stockpileName={st.name}
                                                              onCommit={(nextCost) => handleQuickUpdateStockpileCost(st, nextCost)}
                                                            />
                                                          </td>
                                                        )}
                                                        <td className="pt-1.5 pl-1 align-middle text-right whitespace-nowrap">
                                                          <span className="block text-blue-400 font-bold">
                                                            {formatEsNumber(st.netVolumeM3)}
                                                          </span>
                                                          <span className="block text-cyan-300 font-bold">
                                                            {formatEsNumber(st.tonnageEst, 1)}
                                                          </span>
                                                        </td>
                                                      </tr>
                                                    </tbody>
                                                  </table>
                                                </div>
                                                {rowTotalCost !== null && (
                                                  <div className="mt-1.5 pt-1.5 border-t border-gray-800/80 flex items-center justify-between gap-2">
                                                    <span className="font-sans text-[10px] uppercase text-gray-400">
                                                      Coste <span className="normal-case text-gray-500">(€)</span>:
                                                    </span>
                                                    <span className="text-[13px] text-emerald-300 font-bold">
                                                      {formatEsNumber(rowTotalCost, 2)}
                                                    </span>
                                                  </div>
                                                )}
                                              </div>

                                              {/* Admin Actions */}
                                              {currentUserRole === 'admin' && (
                                                <div className="flex items-center gap-1.5 pt-2 border-t border-gray-800/80">
                                                  <button
                                                    type="button"
                                                    onClick={() => handleOpenEditStockpile(st)}
                                                    className="flex-1 min-h-[38px] px-2.5 py-1.5 bg-gray-800 text-blue-400 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                                  >
                                                    <Edit className="w-3.5 h-3.5" /> Editar
                                                  </button>
                                                  <button
                                                    type="button"
                                                    onClick={() => {
                                                      const firstZone = linkedZones[0];
                                                      const linkedQ = firstZone
                                                        ? quarries.find((q) => q.id === firstZone.quarryId)
                                                        : activeQuarry;
                                                      setCopyStockpilesModal({
                                                        open: true,
                                                        clientId: linkedQ?.clientId ?? activeClient?.id,
                                                        zoneId: firstZone?.id,
                                                        sourceSurveyId: st.surveyId,
                                                        stockpileId: st.id,
                                                      });
                                                    }}
                                                    className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 bg-cyan-600/15 text-cyan-300 border border-cyan-500/30 rounded-lg inline-flex items-center justify-center cursor-pointer"
                                                    title="Copiar acopio"
                                                    aria-label={`Copiar ${st.name}`}
                                                  >
                                                    <Copy className="w-3.5 h-3.5" />
                                                  </button>
                                                  <label
                                                    className={`min-h-[38px] min-w-[38px] px-2.5 py-1.5 bg-indigo-600/20 text-indigo-300 border border-indigo-500/40 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                                                      uploadingStockpilePhotoId === st.id ? 'opacity-60 pointer-events-none' : ''
                                                    }`}
                                                    title={st.photoUrl ? 'Cambiar foto' : 'Subir foto'}
                                                  >
                                                    <Camera className="w-3.5 h-3.5" />
                                                    <input
                                                      type="file"
                                                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                                      className="hidden"
                                                      onChange={(e) => {
                                                        const file = e.target.files?.[0];
                                                        e.target.value = '';
                                                        handleQuickUploadStockpilePhoto(st, file);
                                                      }}
                                                    />
                                                  </label>
                                                  <button
                                                    type="button"
                                                    onClick={() => handleDeleteStockpile(st)}
                                                    className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 bg-red-500/10 text-red-400 border border-red-500/30 rounded-lg inline-flex items-center justify-center cursor-pointer"
                                                    title="Borrar acopio"
                                                    aria-label={`Borrar ${st.name}`}
                                                  >
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                  </button>
                                                </div>
                                              )}
                                            </article>
                                          );
                                        })}
                                      </div>
                                  ))}
                                </>
                              )}
                            </div>

                            {/* Desktop / Tablet Stockpiles Table (>= md) */}
                            <div className="hidden md:block overflow-x-auto -mx-1 px-1 sm:mx-0 sm:px-0">
                            <table className="w-full md:min-w-[980px] lg:min-w-[1060px] text-left text-xs md:text-sm border-collapse">
                              <thead>
                                <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                                  <SortableTh
                                    label="Código"
                                    sortKey="code"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    className="hidden md:table-cell p-2.5 lg:p-3"
                                  />
                                  <SortableTh
                                    label="Acopio"
                                    sortKey="name"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    className="px-2 py-2.5 md:p-2.5 lg:p-3"
                                  />
                                  <SortableTh
                                    label="Vuelo Vinculado"
                                    sortKey="flight"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    className="hidden md:table-cell p-2.5 lg:p-3"
                                  />
                                  {showZoneColumnInTable && (
                                    <SortableTh
                                      label="Zona / Explotación"
                                      sortKey="zone"
                                      sortState={stockpilesTableSort}
                                      onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                      className="hidden md:table-cell p-2.5 lg:p-3"
                                    />
                                  )}
                                  <SortableTh
                                    label="Material"
                                    sortKey="material"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    className="hidden md:table-cell p-2.5 lg:p-3"
                                  />
                                  <SortableTh
                                    label="Densidad"
                                    sortKey="density"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    align="right"
                                    className="hidden md:table-cell p-2.5 lg:p-3 text-amber-300"
                                  />
                                  <SortableTh
                                    label="Relleno"
                                    sortKey="fill"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    align="right"
                                    className="px-2 py-2.5 md:p-2.5 lg:p-3 text-emerald-400"
                                  />
                                  <SortableTh
                                    label="Desmonte"
                                    sortKey="cut"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    align="right"
                                    className="hidden md:table-cell p-2.5 lg:p-3 text-red-400"
                                  />
                                  <SortableTh
                                    label={
                                      <>
                                        <span className="md:hidden">Neto / Ton.</span>
                                        <span className="hidden md:inline">Neto / Tonelaje</span>
                                      </>
                                    }
                                    sortKey="net"
                                    sortState={stockpilesTableSort}
                                    onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                    align="right"
                                    className="px-2 py-2.5 md:p-2.5 lg:p-3 text-cyan-300"
                                  />
                                  {showCostColumns && (
                                    <>
                                      <SortableTh
                                        label="Coste / t"
                                        sortKey="costPerTon"
                                        sortState={stockpilesTableSort}
                                        onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                        align="right"
                                        className="hidden md:table-cell p-2.5 lg:p-3 text-amber-200"
                                      />
                                      <SortableTh
                                        label="Coste Total"
                                        sortKey="totalCost"
                                        sortState={stockpilesTableSort}
                                        onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                        align="right"
                                        className="hidden md:table-cell p-2.5 lg:p-3 text-emerald-300"
                                      />
                                    </>
                                  )}
                                  {currentUserRole === 'admin' && (
                                    <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                                      <span className="md:hidden">Acc.</span>
                                      <span className="hidden md:inline">Acciones</span>
                                    </th>
                                  )}
                                  <th className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">Foto</th>
                                </tr>
                              </thead>
                              <tbody className="divide-y divide-gray-800/60">
                                {rows.length === 0 ? (
                                  <tr>
                                    <td colSpan={tableColCount} className="p-6 text-center text-gray-400">
                                      No hay acopios registrados para el filtro seleccionado.
                                    </td>
                                  </tr>
                                ) : (
                                  zoneGroups.map((group) => {
                                    const gNet = group.sumNet;
                                    const gTon = group.sumTon;
                                    const gHasCost = group.hasCost;
                                    const gTotalCost = group.sumTotalCost;

                                    const groupZonesWithPhoto = group.zones.filter((z) => Boolean(z.photoUrl));
                                    const isSingleZoneGroup =
                                      group.zones.length <= 1 &&
                                      group.rows.every((r) => !r.survey || getSurveyZoneIds(r.survey).length <= 1);
                                    const firstGroupFlightThumb = (() => {
                                      for (const r of group.rows) {
                                        if (!r.survey) continue;
                                        const matchedZonePhoto = group.zones
                                          .map((z) => ({
                                            zoneId: z.id,
                                            url: r.survey?.zonePhotos?.[z.id]?.photoUrl,
                                          }))
                                          .find((item) => Boolean(item.url));
                                        if (matchedZonePhoto?.url) {
                                          return {
                                            survey: r.survey,
                                            url: matchedZonePhoto.url,
                                            focusZoneId: matchedZonePhoto.zoneId,
                                          };
                                        }
                                        if (r.survey.photoUrl) {
                                          return {
                                            survey: r.survey,
                                            url: r.survey.photoUrl,
                                            focusZoneId: undefined,
                                          };
                                        }
                                      }
                                      return null;
                                    })();

                                    return (
                                      <React.Fragment key={`zone-group-${group.key}`}>
                                        {hasAnyZones && (
                                          <tr className="bg-[#1f3b54] border-y border-cyan-500/50">
                                            <td colSpan={tableColCount} className="px-3 py-2.5 lg:px-4 lg:py-3">
                                              <div className="flex flex-wrap items-center justify-between gap-2.5 text-sm md:text-[15px]">
                                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                                  <MapPin className="w-4 h-4 md:w-5 md:h-5 text-cyan-300 shrink-0" />
                                                  <span className="text-sm md:text-base font-bold text-white">
                                                    {group.label}
                                                  </span>
                                                  {group.codeLabel && (
                                                    <>
                                                      <span className="text-slate-400" aria-hidden="true">·</span>
                                                      <span className="font-mono text-xs md:text-sm font-semibold text-cyan-200">
                                                        {group.codeLabel}
                                                      </span>
                                                    </>
                                                  )}
                                                  {group.quarryLabel && (
                                                    <>
                                                      <span className="text-slate-400 hidden sm:inline" aria-hidden="true">·</span>
                                                      <span className="text-xs md:text-sm text-slate-200 hidden sm:inline">
                                                        {group.quarryLabel}
                                                      </span>
                                                    </>
                                                  )}
                                                </div>
                                                <div className="flex items-center gap-2.5 text-xs md:text-sm font-mono text-slate-100 tabular-nums shrink-0">
                                                  <span>
                                                    {group.rows.length} {group.rows.length === 1 ? 'acopio' : 'acopios'}
                                                  </span>
                                                  <span className="text-slate-400" aria-hidden="true">·</span>
                                                  <span className="text-cyan-200 font-bold">
                                                    {formatEsNumber(gNet)} m³ ({formatEsNumber(gTon, 1)} t)
                                                    {gHasCost ? ` · ${formatEsNumber(gTotalCost, 2)} €` : ''}
                                                  </span>
                                                  {!(isSingleZoneGroup && firstGroupFlightThumb) &&
                                                    groupZonesWithPhoto.map((gz) => (
                                                      <button
                                                        key={`grp-zone-thumb-${gz.id}`}
                                                        type="button"
                                                        onClick={() => setPreviewZonePhoto(gz)}
                                                        className="w-8 h-8 rounded-md overflow-hidden border border-cyan-400/50 hover:border-cyan-200 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                                        title={`Ver fotografía de la zona ${gz.name}`}
                                                      >
                                                        <img
                                                          src={getAuthenticatedPhotoSrc(gz.photoUrl!)}
                                                          alt={`Foto zona ${gz.name}`}
                                                          className="w-full h-full object-cover"
                                                        />
                                                      </button>
                                                    ))}
                                                  {firstGroupFlightThumb && (
                                                    <button
                                                      type="button"
                                                      onClick={() =>
                                                        setPreviewFlightPhotos({
                                                          flight: firstGroupFlightThumb.survey,
                                                          focusZoneId: firstGroupFlightThumb.focusZoneId ?? null,
                                                        })
                                                      }
                                                      className="w-8 h-8 rounded-md overflow-hidden border border-sky-400/50 hover:border-sky-200 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                                      title={`Ver fotografía del vuelo ${firstGroupFlightThumb.survey.flightCode}`}
                                                    >
                                                      <img
                                                        src={getAuthenticatedPhotoSrc(firstGroupFlightThumb.url)}
                                                        alt={`Foto vuelo ${firstGroupFlightThumb.survey.flightCode}`}
                                                        className="w-full h-full object-cover"
                                                      />
                                                    </button>
                                                  )}
                                                </div>
                                              </div>
                                            </td>
                                          </tr>
                                        )}

                                        {group.rows.map(({ st, survey, zone, zones: surveyZones }) => {
                                          const areaVal =
                                            st.areaM2 ??
                                            Math.round(
                                              Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2
                                            );
                                          const linkedZones =
                                            surveyZones && surveyZones.length > 0
                                              ? surveyZones
                                              : zone
                                                ? [zone]
                                                : [];
                                          const linkedQuarries = Array.from(
                                            new Map(
                                              linkedZones
                                                .map((z) => quarryByIdMap.get(z.quarryId))
                                                .filter((q): q is Quarry => Boolean(q))
                                                .map((q) => [q.id, q])
                                            ).values()
                                          );
                                          return (
                                            <tr key={st.id} className="flight-row-hover transition-colors odd:bg-[#0a0f1a]/80 even:bg-[#1a2436]">
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                <span className="code-font text-[13px] font-semibold text-indigo-300 whitespace-nowrap">
                                                  {st.code}
                                                </span>
                                              </td>
                                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 max-w-[155px] sm:max-w-[210px] md:max-w-none">
                                                <div className="flex items-center gap-1.5">
                                                  <span className="font-semibold text-white truncate md:whitespace-normal">
                                                    {st.name}
                                                  </span>
                                                </div>
                                                <div className="md:hidden flex flex-wrap items-center gap-1 mt-0.5 text-[10px]">
                                                  {linkedZones.length > 0 && (
                                                    <span className="text-cyan-300 truncate max-w-[125px]">
                                                      {linkedZones.map((z) => z.name).join(', ')}
                                                    </span>
                                                  )}
                                                  <button
                                                    type="button"
                                                    onClick={() => handleOpenEditStockpile(st)}
                                                    className="px-1.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-300 inline-flex items-center gap-0.5 truncate max-w-[115px] cursor-pointer"
                                                    title="Cambiar material y densidad"
                                                  >
                                                    <span className="truncate">{st.material}</span>
                                                  </button>
                                                </div>
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                {survey ? (
                                                  <div>
                                                    <div className="font-mono text-sky-300 font-semibold">
                                                      {survey.flightCode}
                                                    </div>
                                                    <div className="text-xs text-gray-400 font-mono">
                                                      {formatDateEu(survey.surveyDate)}
                                                    </div>
                                                  </div>
                                                ) : (
                                                  <span className="text-gray-500">—</span>
                                                )}
                                              </td>
                                              {showZoneColumnInTable && (
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                {(() => {
                                                  const currentZoneId =
                                                    st.zoneId && st.zoneId > 0
                                                      ? st.zoneId
                                                      : linkedZones[0]?.id || 0;
                                                  const rowQuarryId =
                                                    linkedZones[0]?.quarryId ?? activeQuarry?.id;
                                                  const rowQuarry =
                                                    rowQuarryId !== undefined
                                                      ? quarryByIdMap.get(rowQuarryId)
                                                      : activeQuarry;
                                                  const sameQuarryZones =
                                                    rowQuarryId !== undefined
                                                      ? zones.filter(
                                                          (z) =>
                                                            z.quarryId === rowQuarryId &&
                                                            (!rowQuarry ||
                                                              quarryByIdMap.get(z.quarryId)
                                                                ?.clientId === rowQuarry.clientId)
                                                        )
                                                      : [];
                                                  if (
                                                    currentUserRole === 'admin' &&
                                                    sameQuarryZones.length > 1
                                                  ) {
                                                    return (
                                                      <div className="space-y-1">
                                                        <select
                                                          value={currentZoneId}
                                                          onChange={(e) => {
                                                            const nextZId = parseInt(
                                                              e.target.value,
                                                              10
                                                            );
                                                            if (nextZId > 0) {
                                                              void handleQuickMoveStockpileZone(
                                                                st,
                                                                nextZId
                                                              );
                                                            }
                                                          }}
                                                          aria-label={`Cambiar zona de ${st.name}`}
                                                          title="Cambiar acopio a otra zona dentro de la misma cantera y cliente"
                                                          className="w-full max-w-[230px] bg-[#0b0f17] border border-cyan-500/35 hover:border-cyan-400/70 rounded-md px-2 py-1 text-xs font-medium text-cyan-300 cursor-pointer focus:outline-none focus:ring-1 focus:ring-cyan-400"
                                                        >
                                                          {currentZoneId === 0 && (
                                                            <option value={0}>
                                                              Seleccionar zona...
                                                            </option>
                                                          )}
                                                          {sameQuarryZones.map((z) => (
                                                            <option key={z.id} value={z.id}>
                                                              {z.name} ({z.code})
                                                            </option>
                                                          ))}
                                                        </select>
                                                        {linkedQuarries.length > 0 && (
                                                          <div className="text-[11px] text-gray-400 truncate max-w-[230px]">
                                                            {linkedQuarries
                                                              .map((q) => q.name)
                                                              .join(', ')}
                                                          </div>
                                                        )}
                                                      </div>
                                                    );
                                                  }
                                                  return linkedZones.length > 0 ? (
                                                    <div className="space-y-0.5">
                                                      <div className="font-medium text-cyan-300">
                                                        {linkedZones.map((z) => z.name).join(' · ')}
                                                      </div>
                                                      <div className="text-xs text-gray-400">
                                                        {linkedZones
                                                          .map((z) => z.code)
                                                          .filter(Boolean)
                                                          .join(' · ')}
                                                        {linkedQuarries.length > 0
                                                          ? ` · ${linkedQuarries
                                                              .map((q) => q.name)
                                                              .join(', ')}`
                                                          : ''}
                                                      </div>
                                                    </div>
                                                  ) : (
                                                    <span className="text-gray-500">—</span>
                                                  );
                                                })()}
                                              </td>
                                              )}
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                <button
                                                  type="button"
                                                  onClick={() => handleOpenEditStockpile(st)}
                                                  className="text-left text-blue-400 hover:text-blue-300 inline-flex items-center gap-1.5 group cursor-pointer"
                                                  title="Cambiar material (catálogo o personalizado) y densidad"
                                                >
                                                  <span>{st.material}</span>
                                                  <span className="p-1 bg-gray-800/80 group-hover:bg-gray-700 text-blue-400 rounded border border-gray-700 transition shrink-0">
                                                    <Sliders className="w-3 h-3" />
                                                  </span>
                                                </button>
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-right whitespace-nowrap">
                                                <InlineDensityCell
                                                  value={st.densityTonM3 || 1.68}
                                                  stockpileName={st.name}
                                                  onCommit={(nextDensity) => handleQuickUpdateStockpileDensity(st, nextDensity)}
                                                />
                                              </td>
                                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                                                <div className="text-emerald-400 font-semibold md:font-normal">
                                                  +{formatEsNumber(st.fillVolumeM3)} m³
                                                </div>
                                                {st.cutVolumeM3 > 0 && (
                                                  <div className="md:hidden text-[10px] text-red-400">
                                                    -{formatEsNumber(st.cutVolumeM3)} m³
                                                  </div>
                                                )}
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-red-400 whitespace-nowrap">
                                                -{formatEsNumber(st.cutVolumeM3)} m³
                                              </td>
                                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                                                <div className="text-blue-400 font-bold">
                                                  {formatEsNumber(st.netVolumeM3)} m³
                                                </div>
                                                <div className="text-[11px] md:text-[13px] text-cyan-300 font-bold">
                                                  {formatEsNumber(st.tonnageEst, 1)} t
                                                </div>
                                                {(currentUserRole === 'admin' ||
                                                  (typeof st.costPerTonEur === 'number' &&
                                                    Number.isFinite(st.costPerTonEur) &&
                                                    st.costPerTonEur > 0)) && (
                                                  <div className="md:hidden mt-1 flex flex-col items-end gap-0.5">
                                                    <InlineCostCell
                                                      compact
                                                      value={st.costPerTonEur}
                                                      stockpileName={st.name}
                                                      onCommit={(nextCost) => handleQuickUpdateStockpileCost(st, nextCost)}
                                                    />
                                                    {typeof st.costPerTonEur === 'number' &&
                                                      Number.isFinite(st.costPerTonEur) &&
                                                      st.costPerTonEur > 0 && (
                                                        <div className="text-[10px] text-emerald-300 font-semibold">
                                                          {formatEsNumber(
                                                            Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur * 100) /
                                                              100,
                                                            2
                                                          )}{' '}
                                                          €
                                                        </div>
                                                      )}
                                                  </div>
                                                )}
                                                <div className="hidden md:block text-xs text-purple-300">
                                                  {formatEsNumber(areaVal)} m²
                                                </div>
                                              </td>
                                              {showCostColumns && (
                                                <>
                                                  <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                                    {currentUserRole === 'admin' ||
                                                    (typeof st.costPerTonEur === 'number' &&
                                                      Number.isFinite(st.costPerTonEur) &&
                                                      st.costPerTonEur > 0) ? (
                                                      <InlineCostCell
                                                        value={st.costPerTonEur}
                                                        stockpileName={st.name}
                                                        onCommit={(nextCost) => handleQuickUpdateStockpileCost(st, nextCost)}
                                                      />
                                                    ) : (
                                                      <span className="text-gray-500">—</span>
                                                    )}
                                                  </td>
                                                  <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                                    {typeof st.costPerTonEur === 'number' &&
                                                    Number.isFinite(st.costPerTonEur) &&
                                                    st.costPerTonEur > 0 ? (
                                                      <span className="text-emerald-300 font-bold">
                                                        {formatEsNumber(
                                                          Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur * 100) /
                                                            100,
                                                          2
                                                        )}{' '}
                                                        €
                                                      </span>
                                                    ) : (
                                                      <span className="text-gray-500">—</span>
                                                    )}
                                                  </td>
                                                </>
                                              )}
                                              {currentUserRole === 'admin' && (
                                                <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                                                  <div className="inline-flex items-center gap-1">
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        const firstZone = linkedZones[0];
                                                        const linkedQ = firstZone
                                                          ? quarries.find((q) => q.id === firstZone.quarryId)
                                                          : activeQuarry;
                                                        setCopyStockpilesModal({
                                                          open: true,
                                                          clientId: linkedQ?.clientId ?? activeClient?.id,
                                                          zoneId: firstZone?.id,
                                                          sourceSurveyId: st.surveyId,
                                                          stockpileId: st.id,
                                                        });
                                                      }}
                                                      className="p-1.5 md:px-2 md:py-1 bg-cyan-600/15 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 rounded text-[13px] transition cursor-pointer"
                                                      title="Copiar este acopio a otro vuelo de la misma zona y cliente (sin desmonte ni terraplén)"
                                                    >
                                                      <Copy className="w-3.5 h-3.5" />
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleOpenEditStockpile(st)}
                                                      className="p-1.5 md:px-2 md:py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 rounded text-[13px] font-medium transition inline-flex items-center gap-1 cursor-pointer"
                                                      title="Editar acopio, vuelo, densidad, superficie y cubicación"
                                                    >
                                                      <Edit className="w-3.5 h-3.5" />
                                                      <span className="hidden xl:inline">Editar</span>
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleDeleteStockpile(st)}
                                                      className="hidden sm:inline-flex p-1.5 md:px-2 md:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded text-[13px] transition cursor-pointer"
                                                      title="Borrar Acopio"
                                                    >
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                  </div>
                                                </td>
                                              )}
                                              <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                                                <div className="inline-flex items-center justify-center gap-1 md:gap-1.5">
                                                  {st.photoUrl ? (
                                                    <button
                                                      type="button"
                                                      onClick={() => setPreviewStockpilePhoto(st)}
                                                      className="w-8 h-8 md:w-9 md:h-9 rounded-lg overflow-hidden border border-gray-700 hover:border-cyan-400 transition shrink-0 cursor-pointer"
                                                      title={`Ver fotografía de ${st.name}`}
                                                    >
                                                      <img
                                                        src={getAuthenticatedPhotoSrc(st.photoUrl)}
                                                        alt={`Foto ${st.name}`}
                                                        className="w-full h-full object-cover"
                                                      />
                                                    </button>
                                                  ) : (
                                                    currentUserRole !== 'admin' && (
                                                      <span className="text-[11px] md:text-xs text-gray-500">
                                                        <span className="md:hidden">—</span>
                                                        <span className="hidden md:inline">Sin foto</span>
                                                      </span>
                                                    )
                                                  )}
                                                  {currentUserRole === 'admin' && (
                                                    <label
                                                      className={`p-1.5 md:px-2 md:py-1 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                                                        uploadingStockpilePhotoId === st.id ? 'opacity-60 pointer-events-none' : ''
                                                      }`}
                                                      title={st.photoUrl ? 'Sustituir fotografía del acopio' : 'Subir fotografía del acopio'}
                                                    >
                                                      <Upload className="w-3.5 h-3.5" />
                                                      <span className={st.photoUrl ? '' : 'hidden md:inline'}>
                                                        {uploadingStockpilePhotoId === st.id
                                                          ? '...'
                                                          : st.photoUrl
                                                            ? ''
                                                            : 'Subir'}
                                                      </span>
                                                      <input
                                                        type="file"
                                                        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                                        className="hidden"
                                                        onChange={(e) => {
                                                          const file = e.target.files?.[0];
                                                          e.target.value = '';
                                                          handleQuickUploadStockpilePhoto(st, file);
                                                        }}
                                                      />
                                                    </label>
                                                  )}
                                                </div>
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </React.Fragment>
                                    );
                                  })
                                )}
                              </tbody>
                              <tfoot className="bg-[#1c2f4d] font-bold border-t-2 border-blue-400/70">
                                <tr>
                                  <td
                                    colSpan={2}
                                    className="px-2 py-2.5 md:p-2.5 lg:p-3 text-left text-gray-300 uppercase text-[11px] leading-tight tracking-tight"
                                  >
                                    <span className="md:hidden">Totales ({rows.length})</span>
                                    <span className="hidden md:inline text-[14px]">
                                      Totales Filtrados ({rows.length}{' '}
                                      {rows.length === 1 ? 'acopio' : 'acopios'}):
                                    </span>
                                  </td>
                                  <td colSpan={showZoneColumnInTable ? 4 : 3} className="hidden md:table-cell" />
                                  <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm text-emerald-400 whitespace-nowrap">
                                    +{formatEsNumber(sumFill)} m³
                                  </td>
                                  <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-red-400 whitespace-nowrap">
                                    -{formatEsNumber(sumCut)} m³
                                  </td>
                                  <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                                    <div className="text-blue-400">
                                      {formatEsNumber(sumFill - sumCut)} m³
                                    </div>
                                    <div className="text-[11px] md:text-[13px] text-cyan-300">
                                      {formatEsNumber(sumTon, 1)} t
                                    </div>
                                    {hasAnyCost && (
                                      <div className="md:hidden text-[11px] text-emerald-300 font-semibold">
                                        {formatEsNumber(sumTotalCost, 2)} €
                                      </div>
                                    )}
                                    <div className="hidden md:block text-xs text-purple-300">
                                      {formatEsNumber(sumArea)} m²
                                    </div>
                                  </td>
                                  {showCostColumns && (
                                    <>
                                      <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm text-gray-500">
                                        —
                                      </td>
                                      <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm text-emerald-300 whitespace-nowrap tabular-nums">
                                        {hasAnyCost ? `${formatEsNumber(sumTotalCost, 2)} €` : '—'}
                                      </td>
                                    </>
                                  )}
                                  <td />
                                  {currentUserRole === 'admin' && <td />}
                                </tr>
                              </tfoot>
                            </table>
                            </div>
                          </>
                        );
                      })()}
                    </div>
                    )}
                  </div>
                </div>

                {/* Multi-Zone Separated Cards: each zone in its own collapsible panel with its own table + chart directly underneath */}
                {isMultiZoneSeparated && (
                  <div className="space-y-5">
                    {isComparisonViewActive ? (
                      dashboardComparisonData.zoneBlocks.map((block) => {
                        const isCollapsed = isDashboardZoneCollapsed(block.key);
                        const blockSurveys =
                          block.zSurveys.length >= 2
                            ? block.zSurveys
                            : dashboardComparisonData.chronSurveys;
                        const flightZoneThumb = block.zSurveys.find((s) =>
                          Boolean(s.zonePhotos?.[block.zone.id]?.photoUrl || s.photoUrl)
                        );
                        const flightZoneThumbUrl = flightZoneThumb
                          ? flightZoneThumb.zonePhotos?.[block.zone.id]?.photoUrl || flightZoneThumb.photoUrl
                          : undefined;
                        const areSingleZoneSurveys = block.zSurveys.every(
                          (s) => getSurveyZoneIds(s).length <= 1
                        );

                        return (
                          <div
                            key={`sep-comp-${block.key}`}
                            className="glass-panel rounded-xl border border-gray-800 overflow-hidden shadow-md"
                          >
                            <div
                              role="button"
                              tabIndex={0}
                              aria-expanded={!isCollapsed}
                              onClick={() => toggleDashboardZoneCollapsed(block.key)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter' || e.key === ' ') {
                                  e.preventDefault();
                                  toggleDashboardZoneCollapsed(block.key);
                                }
                              }}
                              className={`bg-[#1f3b54] hover:bg-[#244664] transition px-3.5 py-3 sm:px-5 cursor-pointer select-none ${
                                isCollapsed ? '' : 'border-b border-cyan-500/45'
                              }`}
                            >
                              <div className="flex flex-wrap items-center justify-between gap-2.5">
                                <div className="flex flex-wrap items-center gap-2 min-w-0">
                                  <span
                                    className="w-6 h-6 rounded-md bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center text-cyan-200 shrink-0"
                                    aria-hidden="true"
                                  >
                                    <ChevronDown
                                      className={`w-4 h-4 transition-transform duration-200 ${
                                        isCollapsed ? '-rotate-90' : ''
                                      }`}
                                    />
                                  </span>
                                  <MapPin className="w-4 h-4 md:w-5 md:h-5 text-cyan-300 shrink-0" />
                                  <span className="text-sm md:text-base font-bold text-white">
                                    {block.zone.name}
                                  </span>
                                  {block.zone.code && (
                                    <>
                                      <span className="text-slate-400" aria-hidden="true">·</span>
                                      <span className="font-mono text-xs md:text-sm font-semibold text-cyan-200">
                                        {block.zone.code}
                                      </span>
                                    </>
                                  )}
                                  {block.quarryName && (
                                    <>
                                      <span className="text-slate-400 hidden sm:inline" aria-hidden="true">·</span>
                                      <span className="text-xs md:text-sm text-slate-200 hidden sm:inline">
                                        {block.quarryName}
                                      </span>
                                    </>
                                  )}
                                </div>

                                <div className="flex flex-wrap items-center gap-2 text-xs md:text-sm font-mono text-slate-100 tabular-nums shrink-0">
                                  <span>
                                    {block.compRows.length}{' '}
                                    {block.compRows.length === 1 ? 'acopio comparado' : 'acopios comparados'}
                                  </span>
                                  <span className="text-slate-400" aria-hidden="true">·</span>
                                  <span className="text-cyan-200 font-bold">
                                    {block.zSurveys.length} {block.zSurveys.length === 1 ? 'vuelo' : 'vuelos'}
                                  </span>
                                  {block.zone.photoUrl && !(areSingleZoneSurveys && flightZoneThumbUrl) && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPreviewZonePhoto(block.zone);
                                      }}
                                      className="w-8 h-8 rounded-md overflow-hidden border border-cyan-400/50 hover:border-cyan-200 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                      title={`Ver fotografía de la zona ${block.zone.name}`}
                                    >
                                      <img
                                        src={getAuthenticatedPhotoSrc(block.zone.photoUrl)}
                                        alt={`Foto zona ${block.zone.name}`}
                                        className="w-full h-full object-cover"
                                      />
                                    </button>
                                  )}
                                  {flightZoneThumb && flightZoneThumbUrl && (
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        setPreviewFlightPhotos({
                                          flight: flightZoneThumb,
                                          focusZoneId: block.zone.id,
                                        });
                                      }}
                                      className="w-8 h-8 rounded-md overflow-hidden border border-sky-400/50 hover:border-sky-200 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                      title={`Ver fotografía del vuelo ${flightZoneThumb.flightCode} en ${block.zone.name}`}
                                    >
                                      <img
                                        src={getAuthenticatedPhotoSrc(flightZoneThumbUrl)}
                                        alt={`Foto vuelo ${flightZoneThumb.flightCode}`}
                                        className="w-full h-full object-cover"
                                      />
                                    </button>
                                  )}
                                  <span
                                    className={`font-sans text-[11px] font-semibold px-2.5 py-1 rounded-md border transition ${
                                      isCollapsed
                                        ? 'bg-blue-600/80 text-white border-blue-400/60'
                                        : 'bg-[#0b0f17]/50 text-cyan-200 border-cyan-400/40'
                                    }`}
                                  >
                                    {isCollapsed ? 'Desplegar' : 'Ocultar'}
                                  </span>
                                </div>
                              </div>
                            </div>

                            {!isCollapsed && (
                              <div className="p-3.5 sm:p-5 space-y-5">
                                <div>
                                  <p className="md:hidden text-[11px] text-cyan-300/90 mb-1.5">
                                    Desliza horizontalmente para comparar los vuelos →
                                  </p>
                                  <div className="overflow-x-auto touch-scroll-x -mx-1 px-1 sm:mx-0 sm:px-0">
                                    <table className="w-full min-w-[540px] md:min-w-[820px] text-left text-xs md:text-sm border-collapse">
                                      <thead>
                                        <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-cyan-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                                          <th className="hidden md:table-cell p-2.5 lg:p-3">Código</th>
                                          <th className="sticky left-0 z-10 bg-[#253657] md:static px-2 py-2.5 md:p-2.5 lg:p-3 shadow-[2px_0_6px_rgba(0,0,0,0.25)] md:shadow-none">
                                            Acopio / Material
                                          </th>
                                          {blockSurveys.map((s) => (
                                            <th
                                              key={`sep-comp-th-${block.zone.id}-${s.id}`}
                                              className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right whitespace-nowrap"
                                            >
                                              <div className="font-mono text-sky-300">{s.flightCode}</div>
                                              <div className="text-[10px] font-normal text-gray-300">
                                                {formatDateEu(s.surveyDate)}
                                              </div>
                                            </th>
                                          ))}
                                          <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right whitespace-nowrap text-cyan-300">
                                            Variación (1º → Últ.)
                                          </th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-gray-800/60">
                                        {block.compRows.map((cRow, cIdx) => (
                                          <tr
                                            key={`sep-comp-row-${block.zone.id}-${cRow.code}-${cIdx}`}
                                            className="flight-row-hover transition-colors odd:bg-[#0a0f1a]/80 even:bg-[#1a2436]"
                                          >
                                            <td className="hidden md:table-cell p-2.5 lg:p-3">
                                              <span className="code-font text-[13px] font-semibold text-indigo-300 whitespace-nowrap">
                                                {cRow.code}
                                              </span>
                                            </td>
                                            <td className="sticky left-0 z-10 bg-[#0d1422] md:bg-transparent md:static px-2 py-2.5 md:p-2.5 lg:p-3 max-w-[145px] sm:max-w-[200px] md:max-w-none shadow-[2px_0_6px_rgba(0,0,0,0.22)] md:shadow-none">
                                              <div className="font-semibold text-white truncate md:whitespace-normal">
                                                {cRow.name}
                                              </div>
                                              <div className="text-[11px] text-blue-300 mt-0.5 truncate md:whitespace-normal">
                                                {cRow.material}
                                              </div>
                                            </td>
                                            {blockSurveys.map((s) => {
                                              const cell = cRow.bySurveyId.get(s.id);
                                              if (!cell || !cell.hasData) {
                                                return (
                                                  <td
                                                    key={`sep-comp-cell-${block.zone.id}-${cIdx}-${s.id}`}
                                                    className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right text-gray-500 font-mono"
                                                  >
                                                    —
                                                  </td>
                                                );
                                              }
                                              const isUncubed =
                                                Math.abs(cell.fillM3) < 0.01 &&
                                                Math.abs(cell.cutM3) < 0.01;
                                              return (
                                                <td
                                                  key={`sep-comp-cell-${block.zone.id}-${cIdx}-${s.id}`}
                                                  className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums"
                                                >
                                                  {isUncubed ? (
                                                    <div>
                                                      <div className="text-gray-400 font-semibold">0 m³</div>
                                                      <div className="text-[10px] text-amber-300">
                                                        Sin cubicar
                                                      </div>
                                                    </div>
                                                  ) : (
                                                    <div>
                                                      <div className="text-blue-400 font-bold">
                                                        {formatEsNumber(cell.netM3)} m³
                                                      </div>
                                                      <div className="text-[11px] text-cyan-300">
                                                        {formatEsNumber(cell.tons, 1)} t
                                                      </div>
                                                      {cell.totalCostEur !== null && (
                                                        <div className="text-[11px] text-emerald-300 font-semibold">
                                                          {formatEsNumber(cell.totalCostEur, 2)} €
                                                        </div>
                                                      )}
                                                      <div className="hidden lg:block text-[10px] text-gray-400">
                                                        +{formatEsNumber(cell.fillM3)} / -{formatEsNumber(cell.cutM3)}
                                                      </div>
                                                    </div>
                                                  )}
                                                </td>
                                              );
                                            })}
                                            <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                              {cRow.diffNetM3 === null || cRow.diffTons === null ? (
                                                <span className="text-[11px] text-gray-500">1 vuelo</span>
                                              ) : (
                                                <div>
                                                  <div
                                                    className={`font-bold ${
                                                      cRow.diffNetM3 > 0
                                                        ? 'text-emerald-400'
                                                        : cRow.diffNetM3 < 0
                                                          ? 'text-rose-400'
                                                          : 'text-gray-300'
                                                    }`}
                                                  >
                                                    {cRow.diffNetM3 > 0 ? '+' : ''}
                                                    {formatEsNumber(cRow.diffNetM3)} m³
                                                  </div>
                                                  <div className="text-[11px] text-gray-300">
                                                    {cRow.diffTons > 0 ? '+' : ''}
                                                    {formatEsNumber(cRow.diffTons, 1)} t
                                                    {cRow.pctChange !== null
                                                      ? ` (${cRow.pctChange > 0 ? '+' : ''}${formatEsNumber(cRow.pctChange, 1)}%)`
                                                      : ''}
                                                  </div>
                                                  {cRow.diffCostEur !== null && (
                                                    <div
                                                      className={`text-[11px] font-semibold ${
                                                        cRow.diffCostEur > 0
                                                          ? 'text-emerald-300'
                                                          : cRow.diffCostEur < 0
                                                            ? 'text-rose-300'
                                                            : 'text-gray-300'
                                                      }`}
                                                    >
                                                      {cRow.diffCostEur > 0 ? '+' : ''}
                                                      {formatEsNumber(cRow.diffCostEur, 2)} €
                                                    </div>
                                                  )}
                                                </div>
                                              )}
                                            </td>
                                          </tr>
                                        ))}
                                      </tbody>
                                    </table>
                                  </div>
                                </div>

                                <Suspense
                                  fallback={
                                    <div className="bg-[#0b0f17]/45 p-5 rounded-xl border border-gray-800 flex items-center justify-center gap-2 text-xs text-gray-400">
                                      <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                                      <span>Cargando gráfica de {block.zone.name}...</span>
                                    </div>
                                  }
                                >
                                  <ActiveFlightStockpilesChart
                                    embedded
                                    title={`Gráfica de Acopios — ${block.zone.name}`}
                                    activeFlight={block.zSurveys.length === 1 ? block.zSurveys[0] : activeFlight}
                                    isAllFlights={block.zSurveys.length > 1}
                                    surveysCount={block.zSurveys.length}
                                    quarryLabel={block.quarryName || activeQuarry?.name}
                                    filterSummary={`Zona ${block.zone.name}`}
                                    surveys={block.zSurveys}
                                    stockpiles={block.zStockpiles}
                                    zones={[block.zone]}
                                    theme={theme}
                                  />
                                </Suspense>
                              </div>
                            )}
                          </div>
                        );
                      })
                    ) : (
                      <>
                        {dashboardBreakdownZoneGroups.map((group) => {
                          const isCollapsed = isDashboardZoneCollapsed(group.key);
                          const showGroupCostColumns = currentUserRole === 'admin' || group.hasCost;
                          const groupZonesWithPhoto = group.zones.filter((z) => Boolean(z.photoUrl));
                          const isSingleZoneGroup =
                            group.zones.length <= 1 &&
                            group.rows.every((r) => !r.survey || getSurveyZoneIds(r.survey).length <= 1);
                          const firstGroupFlightThumb = (() => {
                            for (const r of group.rows) {
                              if (!r.survey) continue;
                              const matchedZonePhoto = group.zones
                                .map((z) => ({
                                  zoneId: z.id,
                                  url: r.survey?.zonePhotos?.[z.id]?.photoUrl,
                                }))
                                .find((item) => Boolean(item.url));
                              if (matchedZonePhoto?.url) {
                                return {
                                  survey: r.survey,
                                  url: matchedZonePhoto.url,
                                  focusZoneId: matchedZonePhoto.zoneId,
                                };
                              }
                              if (r.survey.photoUrl) {
                                return {
                                  survey: r.survey,
                                  url: r.survey.photoUrl,
                                  focusZoneId: undefined,
                                };
                              }
                            }
                            return null;
                          })();

                          return (
                            <div
                              key={`sep-zone-${group.key}`}
                              className="glass-panel rounded-xl border border-gray-800 overflow-hidden shadow-md"
                            >
                              {/* Collapsible Zone Header */}
                              <div
                                role="button"
                                tabIndex={0}
                                aria-expanded={!isCollapsed}
                                onClick={() => toggleDashboardZoneCollapsed(group.key)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter' || e.key === ' ') {
                                    e.preventDefault();
                                    toggleDashboardZoneCollapsed(group.key);
                                  }
                                }}
                                className={`bg-[#1f3b54] hover:bg-[#244664] transition px-3.5 py-3 sm:px-5 cursor-pointer select-none ${
                                  isCollapsed ? '' : 'border-b border-cyan-500/45'
                                }`}
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2.5">
                                  <div className="flex flex-wrap items-center gap-2 min-w-0">
                                    <span
                                      className="w-6 h-6 rounded-md bg-cyan-500/15 border border-cyan-400/35 flex items-center justify-center text-cyan-200 shrink-0"
                                      aria-hidden="true"
                                    >
                                      <ChevronDown
                                        className={`w-4 h-4 transition-transform duration-200 ${
                                          isCollapsed ? '-rotate-90' : ''
                                        }`}
                                      />
                                    </span>
                                    <MapPin className="w-4 h-4 md:w-5 md:h-5 text-cyan-300 shrink-0" />
                                    <span className="text-sm md:text-base font-bold text-white">
                                      {group.label}
                                    </span>
                                    {group.codeLabel && (
                                      <>
                                        <span className="text-slate-400" aria-hidden="true">·</span>
                                        <span className="font-mono text-xs md:text-sm font-semibold text-cyan-200">
                                          {group.codeLabel}
                                        </span>
                                      </>
                                    )}
                                    {group.quarryLabel && (
                                      <>
                                        <span className="text-slate-400 hidden sm:inline" aria-hidden="true">·</span>
                                        <span className="text-xs md:text-sm text-slate-200 hidden sm:inline">
                                          {group.quarryLabel}
                                        </span>
                                      </>
                                    )}
                                  </div>

                                  <div className="flex flex-wrap items-center gap-2 text-xs md:text-sm font-mono text-slate-100 tabular-nums shrink-0">
                                    <span>
                                      {group.rows.length} {group.rows.length === 1 ? 'acopio' : 'acopios'}
                                    </span>
                                    <span className="text-slate-400" aria-hidden="true">·</span>
                                    <span className="text-cyan-200 font-bold">
                                      {formatEsNumber(group.sumNet)} m³ ({formatEsNumber(group.sumTon, 1)} t)
                                      {group.hasCost ? ` · ${formatEsNumber(group.sumTotalCost, 2)} €` : ''}
                                    </span>
                                    {!(isSingleZoneGroup && firstGroupFlightThumb) &&
                                      groupZonesWithPhoto.map((gz) => (
                                        <button
                                          key={`sep-grp-zone-thumb-${gz.id}`}
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setPreviewZonePhoto(gz);
                                          }}
                                          className="w-8 h-8 rounded-md overflow-hidden border border-cyan-400/50 hover:border-cyan-200 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                          title={`Ver fotografía de la zona ${gz.name}`}
                                        >
                                          <img
                                            src={getAuthenticatedPhotoSrc(gz.photoUrl!)}
                                            alt={`Foto zona ${gz.name}`}
                                            className="w-full h-full object-cover"
                                          />
                                        </button>
                                      ))}
                                    {firstGroupFlightThumb && (
                                      <button
                                        type="button"
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          setPreviewFlightPhotos({
                                            flight: firstGroupFlightThumb.survey,
                                            focusZoneId: firstGroupFlightThumb.focusZoneId ?? null,
                                          });
                                        }}
                                        className="w-8 h-8 rounded-md overflow-hidden border border-sky-400/50 hover:border-sky-200 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                        title={`Ver fotografía del vuelo ${firstGroupFlightThumb.survey.flightCode}`}
                                      >
                                        <img
                                          src={getAuthenticatedPhotoSrc(firstGroupFlightThumb.url)}
                                          alt={`Foto vuelo ${firstGroupFlightThumb.survey.flightCode}`}
                                          className="w-full h-full object-cover"
                                        />
                                      </button>
                                    )}
                                    <span
                                      className={`font-sans text-[11px] font-semibold px-2.5 py-1 rounded-md border transition ${
                                        isCollapsed
                                          ? 'bg-blue-600/80 text-white border-blue-400/60'
                                          : 'bg-[#0b0f17]/50 text-cyan-200 border-cyan-400/40'
                                      }`}
                                    >
                                      {isCollapsed ? 'Desplegar' : 'Ocultar'}
                                    </span>
                                  </div>
                                </div>
                              </div>

                              {/* Collapsible Body: Separate Table + Zone Chart Underneath */}
                              {!isCollapsed && (
                                <div className="p-3.5 sm:p-5 space-y-5">
                                  {/* Mobile Cards for this Zone (< md) */}
                                  <div className="md:hidden space-y-2.5">
                                    {group.rows.map(({ st, survey, zone, zones: surveyZones }) => {
                                      const areaVal =
                                        st.areaM2 ??
                                        Math.round(
                                          Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2
                                        );
                                      const linkedZones =
                                        surveyZones && surveyZones.length > 0
                                          ? surveyZones
                                          : zone
                                            ? [zone]
                                            : [];
                                      const hasRowCost =
                                        typeof st.costPerTonEur === 'number' &&
                                        Number.isFinite(st.costPerTonEur) &&
                                        st.costPerTonEur > 0;
                                      const rowTotalCost = hasRowCost
                                        ? Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur! * 100) / 100
                                        : null;

                                      return (
                                        <article
                                          key={`sep-m-st-${group.key}-${st.id}`}
                                          className="flight-row-hover transition-colors bg-[#0b0f17]/90 border border-gray-800 rounded-xl p-3.5 space-y-2.5"
                                        >
                                          <div className="flex items-start justify-between gap-2.5">
                                            <div className="min-w-0 flex-1 space-y-1">
                                              {survey && (
                                                <div className="flex flex-wrap items-center gap-1.5">
                                                  <span className="text-[11px] font-mono text-sky-300">
                                                    {survey.flightCode} ({formatDateEu(survey.surveyDate)})
                                                  </span>
                                                </div>
                                              )}
                                              <h4 className="text-sm font-bold text-white leading-snug">
                                                {st.name}
                                              </h4>
                                              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                                                <button
                                                  type="button"
                                                  onClick={() => handleOpenEditStockpile(st)}
                                                  className="px-2 py-0.5 rounded-md bg-blue-500/10 border border-blue-500/30 text-blue-300 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer"
                                                  title="Cambiar material y densidad"
                                                >
                                                  <span>{st.material}</span>
                                                  <Sliders className="w-3 h-3 shrink-0" />
                                                </button>
                                              </div>
                                            </div>

                                            {st.photoUrl && (
                                              <button
                                                type="button"
                                                onClick={() => setPreviewStockpilePhoto(st)}
                                                className="w-12 h-12 rounded-xl overflow-hidden border border-gray-700 hover:border-cyan-400 transition shrink-0 cursor-pointer bg-[#111827]"
                                                title={`Ver fotografía de ${st.name}`}
                                              >
                                                <img
                                                  src={getAuthenticatedPhotoSrc(st.photoUrl)}
                                                  alt={`Foto ${st.name}`}
                                                  className="w-full h-full object-cover"
                                                />
                                              </button>
                                            )}
                                          </div>

                                          <div className="bg-[#111827]/90 border border-gray-800 rounded-lg px-2 py-2 font-mono text-[11px] tabular-nums">
                                            <div className="grid grid-cols-4 gap-1.5">
                                              <div className="min-w-0">
                                                <span className="block text-[9px] font-sans uppercase text-gray-400 truncate">
                                                  Relleno
                                                </span>
                                                <span className="text-emerald-400 font-bold leading-tight block truncate">
                                                  +{formatEsNumber(st.fillVolumeM3)} m³
                                                </span>
                                              </div>
                                              <div className="min-w-0">
                                                <span className="block text-[9px] font-sans uppercase text-gray-400 truncate">
                                                  Desmonte
                                                </span>
                                                <span className="text-red-400 font-bold leading-tight block truncate">
                                                  -{formatEsNumber(st.cutVolumeM3)} m³
                                                </span>
                                              </div>
                                              <div className="min-w-0">
                                                <span className="block text-[9px] font-sans uppercase text-gray-400 truncate">
                                                  Sup.
                                                </span>
                                                <span className="text-purple-300 font-bold leading-tight block truncate">
                                                  {formatEsNumber(areaVal)} m²
                                                </span>
                                              </div>
                                              <div className="min-w-0 text-right">
                                                <span className="block text-[9px] font-sans uppercase text-gray-400 truncate">
                                                  Neto / Ton.
                                                </span>
                                                <span className="block text-blue-400 font-bold leading-tight truncate">
                                                  {formatEsNumber(st.netVolumeM3)} m³
                                                </span>
                                                <span className="block text-[10px] text-cyan-300 font-bold leading-tight truncate">
                                                  {formatEsNumber(st.tonnageEst, 1)} t
                                                </span>
                                              </div>
                                            </div>
                                            {rowTotalCost !== null && (
                                              <div className="mt-1.5 pt-1.5 border-t border-gray-800/80 flex items-center justify-end gap-1.5 text-[11px]">
                                                <span className="font-sans text-[10px] uppercase text-gray-400">
                                                  Coste:
                                                </span>
                                                <span className="text-emerald-300 font-bold">
                                                  {formatEsNumber(rowTotalCost, 2)} €
                                                </span>
                                              </div>
                                            )}
                                          </div>

                                          {currentUserRole === 'admin' && (
                                            <div className="flex items-center gap-1.5 pt-2 border-t border-gray-800/80">
                                              <button
                                                type="button"
                                                onClick={() => handleOpenEditStockpile(st)}
                                                className="flex-1 min-h-[38px] px-2.5 py-1.5 bg-gray-800 text-blue-400 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                                              >
                                                <Edit className="w-3.5 h-3.5" /> Editar
                                              </button>
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  const firstZone = linkedZones[0];
                                                  const linkedQ = firstZone
                                                    ? quarries.find((q) => q.id === firstZone.quarryId)
                                                    : activeQuarry;
                                                  setCopyStockpilesModal({
                                                    open: true,
                                                    clientId: linkedQ?.clientId ?? activeClient?.id,
                                                    zoneId: firstZone?.id,
                                                    sourceSurveyId: st.surveyId,
                                                    stockpileId: st.id,
                                                  });
                                                }}
                                                className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 bg-cyan-600/15 text-cyan-300 border border-cyan-500/30 rounded-lg inline-flex items-center justify-center cursor-pointer"
                                                title="Copiar acopio"
                                                aria-label={`Copiar ${st.name}`}
                                              >
                                                <Copy className="w-3.5 h-3.5" />
                                              </button>
                                              <label
                                                className={`min-h-[38px] min-w-[38px] px-2.5 py-1.5 bg-indigo-600/20 text-indigo-300 border border-indigo-500/40 rounded-lg inline-flex items-center justify-center cursor-pointer ${
                                                  uploadingStockpilePhotoId === st.id ? 'opacity-60 pointer-events-none' : ''
                                                }`}
                                                title={st.photoUrl ? 'Cambiar foto' : 'Subir foto'}
                                              >
                                                <Camera className="w-3.5 h-3.5" />
                                                <input
                                                  type="file"
                                                  accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                                  className="hidden"
                                                  onChange={(e) => {
                                                    const file = e.target.files?.[0];
                                                    e.target.value = '';
                                                    handleQuickUploadStockpilePhoto(st, file);
                                                  }}
                                                />
                                              </label>
                                              <button
                                                type="button"
                                                onClick={() => handleDeleteStockpile(st)}
                                                className="min-h-[38px] min-w-[38px] px-2.5 py-1.5 bg-red-500/10 text-red-400 border border-red-500/30 rounded-lg inline-flex items-center justify-center cursor-pointer"
                                                title="Borrar acopio"
                                                aria-label={`Borrar ${st.name}`}
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            </div>
                                          )}
                                        </article>
                                      );
                                    })}

                                    <div className="bg-[#1c2f4d] border border-blue-400/45 rounded-xl px-3 py-2.5 font-mono text-[11px] flex flex-wrap items-center justify-between gap-2">
                                      <span className="font-sans font-bold text-cyan-300 uppercase">
                                        Total {group.label} ({group.rows.length})
                                      </span>
                                      <div className="flex flex-wrap items-center gap-2">
                                        <span className="text-emerald-400">+{formatEsNumber(group.sumFill)} m³</span>
                                        <span className="text-blue-400 font-bold">{formatEsNumber(group.sumNet)} m³</span>
                                        <span className="text-cyan-300 font-bold">{formatEsNumber(group.sumTon, 1)} t</span>
                                        {group.hasCost && (
                                          <span className="text-emerald-300 font-bold">
                                            {formatEsNumber(group.sumTotalCost, 2)} €
                                          </span>
                                        )}
                                      </div>
                                    </div>
                                  </div>

                                  {/* Desktop / Tablet Independent Table for this Zone (>= md) */}
                                  <div className="hidden md:block overflow-x-auto -mx-1 px-1 sm:mx-0 sm:px-0">
                                    <table className="w-full md:min-w-[980px] lg:min-w-[1060px] text-left text-xs md:text-sm border-collapse">
                                      <thead>
                                        <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                                          <SortableTh
                                            label="Código"
                                            sortKey="code"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            className="hidden md:table-cell p-2.5 lg:p-3"
                                          />
                                          <SortableTh
                                            label="Acopio"
                                            sortKey="name"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            className="px-2 py-2.5 md:p-2.5 lg:p-3"
                                          />
                                          <SortableTh
                                            label="Vuelo Vinculado"
                                            sortKey="flight"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            className="hidden md:table-cell p-2.5 lg:p-3"
                                          />
                                          <SortableTh
                                            label="Zona / Explotación"
                                            sortKey="zone"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            className="hidden md:table-cell p-2.5 lg:p-3"
                                          />
                                          <SortableTh
                                            label="Material"
                                            sortKey="material"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            className="hidden md:table-cell p-2.5 lg:p-3"
                                          />
                                          <SortableTh
                                            label="Densidad"
                                            sortKey="density"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            align="right"
                                            className="hidden md:table-cell p-2.5 lg:p-3 text-amber-300"
                                          />
                                          <SortableTh
                                            label="Relleno"
                                            sortKey="fill"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            align="right"
                                            className="px-2 py-2.5 md:p-2.5 lg:p-3 text-emerald-400"
                                          />
                                          <SortableTh
                                            label="Desmonte"
                                            sortKey="cut"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            align="right"
                                            className="hidden md:table-cell p-2.5 lg:p-3 text-red-400"
                                          />
                                          <SortableTh
                                            label={
                                              <>
                                                <span className="md:hidden">Neto / Ton.</span>
                                                <span className="hidden md:inline">Neto / Tonelaje</span>
                                              </>
                                            }
                                            sortKey="net"
                                            sortState={stockpilesTableSort}
                                            onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                            align="right"
                                            className="px-2 py-2.5 md:p-2.5 lg:p-3 text-cyan-300"
                                          />
                                          {showGroupCostColumns && (
                                            <>
                                              <SortableTh
                                                label="Coste / t"
                                                sortKey="costPerTon"
                                                sortState={stockpilesTableSort}
                                                onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                                align="right"
                                                className="hidden md:table-cell p-2.5 lg:p-3 text-amber-200"
                                              />
                                              <SortableTh
                                                label="Coste Total"
                                                sortKey="totalCost"
                                                sortState={stockpilesTableSort}
                                                onSort={(key) => setStockpilesTableSort((prev) => toggleSortState(prev, key))}
                                                align="right"
                                                className="hidden md:table-cell p-2.5 lg:p-3 text-emerald-300"
                                              />
                                            </>
                                          )}
                                          {currentUserRole === 'admin' && (
                                            <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                                              <span className="md:hidden">Acc.</span>
                                              <span className="hidden md:inline">Acciones</span>
                                            </th>
                                          )}
                                          <th className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">Foto</th>
                                        </tr>
                                      </thead>
                                      <tbody className="divide-y divide-gray-800/60">
                                        {group.rows.map(({ st, survey, zone, zones: surveyZones }) => {
                                          const areaVal =
                                            st.areaM2 ??
                                            Math.round(
                                              Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2
                                            );
                                          const linkedZones =
                                            surveyZones && surveyZones.length > 0
                                              ? surveyZones
                                              : zone
                                                ? [zone]
                                                : [];
                                          const linkedQuarries = Array.from(
                                            new Map(
                                              linkedZones
                                                .map((z) => quarryByIdMap.get(z.quarryId))
                                                .filter((q): q is Quarry => Boolean(q))
                                                .map((q) => [q.id, q])
                                            ).values()
                                          );
                                          return (
                                            <tr
                                              key={`sep-row-${group.key}-${st.id}`}
                                              className="flight-row-hover transition-colors odd:bg-[#0a0f1a]/80 even:bg-[#1a2436]"
                                            >
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                <span className="code-font text-[13px] font-semibold text-indigo-300 whitespace-nowrap">
                                                  {st.code}
                                                </span>
                                              </td>
                                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 max-w-[155px] sm:max-w-[210px] md:max-w-none">
                                                <div className="flex items-center gap-1.5">
                                                  <span className="font-semibold text-white truncate md:whitespace-normal">
                                                    {st.name}
                                                  </span>
                                                </div>
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                {survey ? (
                                                  <div>
                                                    <div className="font-mono text-sky-300 font-semibold">
                                                      {survey.flightCode}
                                                    </div>
                                                    <div className="text-xs text-gray-400 font-mono">
                                                      {formatDateEu(survey.surveyDate)}
                                                    </div>
                                                  </div>
                                                ) : (
                                                  <span className="text-gray-500">—</span>
                                                )}
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                {(() => {
                                                  const currentZoneId =
                                                    st.zoneId && st.zoneId > 0
                                                      ? st.zoneId
                                                      : linkedZones[0]?.id || 0;
                                                  const rowQuarryId =
                                                    linkedZones[0]?.quarryId ?? activeQuarry?.id;
                                                  const rowQuarry =
                                                    rowQuarryId !== undefined
                                                      ? quarryByIdMap.get(rowQuarryId)
                                                      : activeQuarry;
                                                  const sameQuarryZones =
                                                    rowQuarryId !== undefined
                                                      ? zones.filter(
                                                          (z) =>
                                                            z.quarryId === rowQuarryId &&
                                                            (!rowQuarry ||
                                                              quarryByIdMap.get(z.quarryId)
                                                                ?.clientId === rowQuarry.clientId)
                                                        )
                                                      : [];
                                                  if (
                                                    currentUserRole === 'admin' &&
                                                    sameQuarryZones.length > 1
                                                  ) {
                                                    return (
                                                      <div className="space-y-1">
                                                        <select
                                                          value={currentZoneId}
                                                          onChange={(e) => {
                                                            const nextZId = parseInt(
                                                              e.target.value,
                                                              10
                                                            );
                                                            if (nextZId > 0) {
                                                              void handleQuickMoveStockpileZone(
                                                                st,
                                                                nextZId
                                                              );
                                                            }
                                                          }}
                                                          aria-label={`Cambiar zona de ${st.name}`}
                                                          title="Cambiar acopio a otra zona dentro de la misma cantera y cliente"
                                                          className="w-full max-w-[230px] bg-[#0b0f17] border border-cyan-500/35 hover:border-cyan-400/70 rounded-md px-2 py-1 text-xs font-medium text-cyan-300 cursor-pointer focus:outline-none focus:ring-1 focus:ring-cyan-400"
                                                        >
                                                          {currentZoneId === 0 && (
                                                            <option value={0}>
                                                              Seleccionar zona...
                                                            </option>
                                                          )}
                                                          {sameQuarryZones.map((z) => (
                                                            <option key={z.id} value={z.id}>
                                                              {z.name} ({z.code})
                                                            </option>
                                                          ))}
                                                        </select>
                                                        {linkedQuarries.length > 0 && (
                                                          <div className="text-[11px] text-gray-400 truncate max-w-[230px]">
                                                            {linkedQuarries
                                                              .map((q) => q.name)
                                                              .join(', ')}
                                                          </div>
                                                        )}
                                                      </div>
                                                    );
                                                  }
                                                  return linkedZones.length > 0 ? (
                                                    <div className="space-y-0.5">
                                                      <div className="font-medium text-cyan-300">
                                                        {linkedZones.map((z) => z.name).join(' · ')}
                                                      </div>
                                                      <div className="text-xs text-gray-400">
                                                        {linkedZones
                                                          .map((z) => z.code)
                                                          .filter(Boolean)
                                                          .join(' · ')}
                                                        {linkedQuarries.length > 0
                                                          ? ` · ${linkedQuarries
                                                              .map((q) => q.name)
                                                              .join(', ')}`
                                                          : ''}
                                                      </div>
                                                    </div>
                                                  ) : (
                                                    <span className="text-gray-500">—</span>
                                                  );
                                                })()}
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3">
                                                <button
                                                  type="button"
                                                  onClick={() => handleOpenEditStockpile(st)}
                                                  className="text-left text-blue-400 hover:text-blue-300 inline-flex items-center gap-1.5 group cursor-pointer"
                                                  title="Cambiar material (catálogo o personalizado) y densidad"
                                                >
                                                  <span>{st.material}</span>
                                                  <span className="p-1 bg-gray-800/80 group-hover:bg-gray-700 text-blue-400 rounded border border-gray-700 transition shrink-0">
                                                    <Sliders className="w-3 h-3" />
                                                  </span>
                                                </button>
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-right whitespace-nowrap">
                                                <InlineDensityCell
                                                  value={st.densityTonM3 || 1.68}
                                                  stockpileName={st.name}
                                                  onCommit={(nextDensity) => handleQuickUpdateStockpileDensity(st, nextDensity)}
                                                />
                                              </td>
                                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                                                <div className="text-emerald-400 font-semibold md:font-normal">
                                                  +{formatEsNumber(st.fillVolumeM3)} m³
                                                </div>
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-red-400 whitespace-nowrap">
                                                -{formatEsNumber(st.cutVolumeM3)} m³
                                              </td>
                                              <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                                                <div className="text-blue-400 font-bold">
                                                  {formatEsNumber(st.netVolumeM3)} m³
                                                </div>
                                                <div className="text-[11px] md:text-[13px] text-cyan-300 font-bold">
                                                  {formatEsNumber(st.tonnageEst, 1)} t
                                                </div>
                                                <div className="hidden md:block text-xs text-purple-300">
                                                  {formatEsNumber(areaVal)} m²
                                                </div>
                                              </td>
                                              {showGroupCostColumns && (
                                                <>
                                                  <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                                    {currentUserRole === 'admin' ||
                                                    (typeof st.costPerTonEur === 'number' &&
                                                      Number.isFinite(st.costPerTonEur) &&
                                                      st.costPerTonEur > 0) ? (
                                                      <InlineCostCell
                                                        value={st.costPerTonEur}
                                                        stockpileName={st.name}
                                                        onCommit={(nextCost) => handleQuickUpdateStockpileCost(st, nextCost)}
                                                      />
                                                    ) : (
                                                      <span className="text-gray-500">—</span>
                                                    )}
                                                  </td>
                                                  <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                                    {typeof st.costPerTonEur === 'number' &&
                                                    Number.isFinite(st.costPerTonEur) &&
                                                    st.costPerTonEur > 0 ? (
                                                      <span className="text-emerald-300 font-bold">
                                                        {formatEsNumber(
                                                          Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur * 100) /
                                                            100,
                                                          2
                                                        )}{' '}
                                                        €
                                                      </span>
                                                    ) : (
                                                      <span className="text-gray-500">—</span>
                                                    )}
                                                  </td>
                                                </>
                                              )}
                                              {currentUserRole === 'admin' && (
                                                <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                                                  <div className="inline-flex items-center gap-1">
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        const firstZone = linkedZones[0];
                                                        const linkedQ = firstZone
                                                          ? quarries.find((q) => q.id === firstZone.quarryId)
                                                          : activeQuarry;
                                                        setCopyStockpilesModal({
                                                          open: true,
                                                          clientId: linkedQ?.clientId ?? activeClient?.id,
                                                          zoneId: firstZone?.id,
                                                          sourceSurveyId: st.surveyId,
                                                          stockpileId: st.id,
                                                        });
                                                      }}
                                                      className="p-1.5 md:px-2 md:py-1 bg-cyan-600/15 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 rounded text-[13px] transition cursor-pointer"
                                                      title="Copiar este acopio a otro vuelo de la misma zona y cliente (sin desmonte ni terraplén)"
                                                    >
                                                      <Copy className="w-3.5 h-3.5" />
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleOpenEditStockpile(st)}
                                                      className="p-1.5 md:px-2 md:py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 rounded text-[13px] font-medium transition inline-flex items-center gap-1 cursor-pointer"
                                                      title="Editar acopio, vuelo, densidad, superficie y cubicación"
                                                    >
                                                      <Edit className="w-3.5 h-3.5" />
                                                      <span className="hidden xl:inline">Editar</span>
                                                    </button>
                                                    <button
                                                      type="button"
                                                      onClick={() => handleDeleteStockpile(st)}
                                                      className="hidden sm:inline-flex p-1.5 md:px-2 md:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded text-[13px] transition cursor-pointer"
                                                      title="Borrar Acopio"
                                                    >
                                                      <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                  </div>
                                                </td>
                                              )}
                                              <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                                                <div className="inline-flex items-center justify-center gap-1 md:gap-1.5">
                                                  {st.photoUrl ? (
                                                    <button
                                                      type="button"
                                                      onClick={() => setPreviewStockpilePhoto(st)}
                                                      className="w-8 h-8 md:w-9 md:h-9 rounded-lg overflow-hidden border border-gray-700 hover:border-cyan-400 transition shrink-0 cursor-pointer"
                                                      title={`Ver fotografía de ${st.name}`}
                                                    >
                                                      <img
                                                        src={getAuthenticatedPhotoSrc(st.photoUrl)}
                                                        alt={`Foto ${st.name}`}
                                                        className="w-full h-full object-cover"
                                                      />
                                                    </button>
                                                  ) : (
                                                    currentUserRole !== 'admin' && (
                                                      <span className="text-[11px] md:text-xs text-gray-500">
                                                        <span className="md:hidden">—</span>
                                                        <span className="hidden md:inline">Sin foto</span>
                                                      </span>
                                                    )
                                                  )}
                                                  {currentUserRole === 'admin' && (
                                                    <label
                                                      className={`p-1.5 md:px-2 md:py-1 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                                                        uploadingStockpilePhotoId === st.id ? 'opacity-60 pointer-events-none' : ''
                                                      }`}
                                                      title={st.photoUrl ? 'Sustituir fotografía del acopio' : 'Subir fotografía del acopio'}
                                                    >
                                                      <Upload className="w-3.5 h-3.5" />
                                                      <span className={st.photoUrl ? '' : 'hidden md:inline'}>
                                                        {uploadingStockpilePhotoId === st.id
                                                          ? '...'
                                                          : st.photoUrl
                                                            ? ''
                                                            : 'Subir'}
                                                      </span>
                                                      <input
                                                        type="file"
                                                        accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                                        className="hidden"
                                                        onChange={(e) => {
                                                          const file = e.target.files?.[0];
                                                          e.target.value = '';
                                                          handleQuickUploadStockpilePhoto(st, file);
                                                        }}
                                                      />
                                                    </label>
                                                  )}
                                                </div>
                                              </td>
                                            </tr>
                                          );
                                        })}
                                      </tbody>
                                      <tfoot className="bg-[#1c2f4d] font-bold border-t-2 border-blue-400/70">
                                        <tr>
                                          <td className="hidden md:table-cell" />
                                          <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-left md:text-right text-cyan-300 uppercase text-[11px] md:text-xs">
                                            Totales {group.label} ({group.rows.length}{' '}
                                            {group.rows.length === 1 ? 'acopio' : 'acopios'}):
                                          </td>
                                          <td colSpan={4} className="hidden md:table-cell" />
                                          <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm text-emerald-400 whitespace-nowrap">
                                            +{formatEsNumber(group.sumFill)} m³
                                          </td>
                                          <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-red-400 whitespace-nowrap">
                                            -{formatEsNumber(group.sumCut)} m³
                                          </td>
                                          <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                                            <div className="text-blue-400">
                                              {formatEsNumber(group.sumNet)} m³
                                            </div>
                                            <div className="text-[11px] md:text-[13px] text-cyan-300">
                                              {formatEsNumber(group.sumTon, 1)} t
                                            </div>
                                            <div className="hidden md:block text-xs text-purple-300">
                                              {formatEsNumber(group.sumArea)} m²
                                            </div>
                                          </td>
                                          {showGroupCostColumns && (
                                            <>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm text-gray-500">
                                                —
                                              </td>
                                              <td className="hidden md:table-cell p-2.5 lg:p-3 text-right font-mono text-xs md:text-sm text-emerald-300 whitespace-nowrap tabular-nums">
                                                {group.hasCost ? `${formatEsNumber(group.sumTotalCost, 2)} €` : '—'}
                                              </td>
                                            </>
                                          )}
                                          <td />
                                          {currentUserRole === 'admin' && <td />}
                                        </tr>
                                      </tfoot>
                                    </table>
                                  </div>

                                  {/* Zone Chart Directly Underneath Its Own Table */}
                                  <Suspense
                                    fallback={
                                      <div className="bg-[#0b0f17]/45 p-5 rounded-xl border border-gray-800 flex items-center justify-center gap-2 text-xs text-gray-400">
                                        <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                                        <span>Cargando gráfica de {group.label}...</span>
                                      </div>
                                    }
                                  >
                                    <ActiveFlightStockpilesChart
                                      embedded
                                      title={`Gráfica de Acopios — ${group.label}`}
                                      activeFlight={group.surveys.length === 1 ? group.surveys[0] : activeFlight}
                                      isAllFlights={group.surveys.length > 1}
                                      surveysCount={group.surveys.length}
                                      quarryLabel={group.quarryLabel || activeQuarry?.name}
                                      filterSummary={`Zona ${group.label}`}
                                      surveys={group.surveys}
                                      stockpiles={group.stockpiles}
                                      zones={group.zones}
                                      theme={theme}
                                    />
                                  </Suspense>
                                </div>
                              )}
                            </div>
                          );
                        })}

                        {/* Consolidated Grand Totals across all separated zones */}
                        {(() => {
                          const totalRowsCount = tableSortedStockpileRows.length;
                          const totalFill = dashboardBreakdownZoneGroups.reduce((acc, g) => acc + g.sumFill, 0);
                          const totalCut = dashboardBreakdownZoneGroups.reduce((acc, g) => acc + g.sumCut, 0);
                          const totalNet = totalFill - totalCut;
                          const totalTon =
                            Math.round(
                              dashboardBreakdownZoneGroups.reduce((acc, g) => acc + g.sumTon, 0) * 10
                            ) / 10;
                          const totalArea = dashboardBreakdownZoneGroups.reduce((acc, g) => acc + g.sumArea, 0);
                          const hasGrandCost = dashboardBreakdownZoneGroups.some((g) => g.hasCost);
                          const grandCost =
                            Math.round(
                              dashboardBreakdownZoneGroups.reduce((acc, g) => acc + g.sumTotalCost, 0) * 100
                            ) / 100;

                          return (
                            <div className="hidden md:flex glass-panel p-3.5 sm:p-4 rounded-xl border border-blue-500/35 bg-[#0b1322]/90 flex-wrap items-center justify-between gap-3">
                              <div className="text-xs sm:text-sm font-bold text-white uppercase tracking-wide flex items-center gap-2">
                                <CubesIcon className="w-4 h-4 text-blue-400 shrink-0" />
                                <span>
                                  Totales Consolidados ({dashboardBreakdownZoneGroups.length} zonas · {totalRowsCount}{' '}
                                  {totalRowsCount === 1 ? 'acopio' : 'acopios'})
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-xs sm:text-sm tabular-nums">
                                <div>
                                  <span className="text-gray-400 font-sans text-[11px] mr-1">Relleno:</span>
                                  <strong className="text-emerald-400">+{formatEsNumber(totalFill)} m³</strong>
                                </div>
                                <div>
                                  <span className="text-gray-400 font-sans text-[11px] mr-1">Desmonte:</span>
                                  <strong className="text-red-400">-{formatEsNumber(totalCut)} m³</strong>
                                </div>
                                <div>
                                  <span className="text-gray-400 font-sans text-[11px] mr-1">Neto:</span>
                                  <strong className="text-blue-400">{formatEsNumber(totalNet)} m³</strong>
                                </div>
                                <div>
                                  <span className="text-gray-400 font-sans text-[11px] mr-1">Tonelaje:</span>
                                  <strong className="text-cyan-300">{formatEsNumber(totalTon, 1)} t</strong>
                                </div>
                                <div className="hidden sm:block">
                                  <span className="text-gray-400 font-sans text-[11px] mr-1">Sup.:</span>
                                  <strong className="text-purple-300">{formatEsNumber(totalArea)} m²</strong>
                                </div>
                                {hasGrandCost && (
                                  <div>
                                    <span className="text-gray-400 font-sans text-[11px] mr-1">Coste Total:</span>
                                    <strong className="text-emerald-300">{formatEsNumber(grandCost, 2)} €</strong>
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })()}
                      </>
                    )}
                  </div>
                )}

                {/* Below Table: Active Flight & Table Stockpiles Bar Chart (shown when single zone or empty; multi-zone renders per-zone charts inside each zone card) */}
                {!isMultiZoneSeparated && (
                <Suspense
                  fallback={
                    <div className="glass-panel p-6 rounded-xl border border-gray-800 flex items-center justify-center gap-2 text-xs text-gray-400">
                      <Loader2 className="w-4 h-4 animate-spin text-blue-400" />
                      <span>Cargando gráfica de volúmenes...</span>
                    </div>
                  }
                >
                  <ActiveFlightStockpilesChart
                    activeFlight={activeFlight}
                    isAllFlights={isAllFlights || isMultiFlights}
                    surveysCount={tableFilteredSurveys.length}
                    quarryLabel={
                      isAllQuarries
                        ? `Todas las explotaciones (${scopedQuarries.length})`
                        : activeQuarry?.name
                    }
                    filterSummary={tableFilterSummary}
                    surveys={tableFilteredSurveys}
                    stockpiles={tableFilteredStockpiles}
                    zones={tableFilteredZones}
                    theme={theme}
                  />
                </Suspense>
                )}

                {/* Bottom: Official PDF Report Generator Card (Synced 1:1 with visible table filters; hidden on mobile < md) */}
                <div className="hidden md:block glass-panel p-3.5 sm:p-5 rounded-xl border border-gray-800 space-y-4 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h3 className="font-bold text-white text-sm sm:text-base flex items-center gap-1.5">
                        <FileText className="w-4 h-4 text-blue-500" /> Informe Técnico Comparativo
                      </h3>
                      <p className="text-xs text-gray-400 mt-0.5">
                        {isSingleZoneQuarry
                          ? 'Selecciona uno, varios o todos los vuelos. Con 2 o más vuelos se comparan automáticamente los acopios entre vuelos con tabla de variación y gráfica comparativa.'
                          : 'Selecciona uno, varios o todos los vuelos y zonas. Con 2 o más vuelos se comparan automáticamente los acopios de las mismas zonas entre vuelos con tabla de variación y gráfica comparativa.'}
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {tableFilteredSurveys.length >= 2 && (
                        <span className="text-[10px] uppercase font-bold px-2 py-0.5 bg-emerald-950/70 text-emerald-300 border border-emerald-700/60 rounded whitespace-nowrap">
                          Comparativa Multi-Vuelo Activa
                        </span>
                      )}
                      <span className="text-[10px] uppercase font-bold px-2 py-0.5 bg-cyan-950/70 text-cyan-300 border border-cyan-800 rounded whitespace-nowrap">
                        Según Filtros de Tabla
                      </span>
                    </div>
                  </div>

                  <div className="bg-[#0b0f17]/70 p-3.5 rounded-xl border border-gray-800 grid grid-cols-1 lg:grid-cols-12 gap-4 items-start text-xs">
                    <div className="lg:col-span-4 space-y-1.5">
                      <span className="text-gray-400 text-[11px] flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1">
                          <Plane className="w-3 h-3 text-cyan-400" /> Vuelo(s) para Tabla e Informe:
                        </span>
                        <span className="text-[10px] font-mono text-cyan-300 font-semibold">
                          {tableFilteredSurveys.length} {tableFilteredSurveys.length === 1 ? 'vuelo' : 'vuelos'}
                        </span>
                      </span>
                      <MultiFlightSelect
                        flights={headerSortedSurveys}
                        zones={isSingleZoneQuarry ? [] : currentQuarryZones}
                        mode={isAllFlights ? 'all' : 'custom_flights'}
                        customModeValue="custom_flights"
                        selectedFlightIds={headerFlightSelectionIds}
                        fullWidth
                        align="left"
                        disabled={currentSurveys.length === 0}
                        emptyLabel="Sin vuelos registrados"
                        title="Seleccionar uno, varios o todos los vuelos para comparar en el informe PDF y en la tabla"
                        presets={
                          currentSurveys.length > 1
                            ? [
                                {
                                  value: 'all',
                                  label: `Todos los vuelos (${currentSurveys.length})`,
                                },
                              ]
                            : []
                        }
                        onSelectPreset={(preset) => {
                          if (preset === 'all') {
                            handleActivateFlight('all');
                          }
                        }}
                        onToggleFlight={handleToggleHeaderFlight}
                        onSelectSingle={(flightId) => handleActivateFlight(flightId)}
                        onClear={handleResetHeaderFlightToFirst}
                        clearLabel="Limpiar"
                        clearTitle="Limpiar selección y dejar solo el vuelo más reciente"
                      />
                      <p className="text-[10px] text-gray-400 leading-snug">
                        {tableFilteredSurveys.length >= 2
                          ? isSingleZoneQuarry
                            ? 'Se incluirán tablas comparativas y gráficas por acopio entre vuelos.'
                            : 'Se incluirán tablas comparativas y gráficas por acopio entre vuelos dentro de cada zona.'
                          : isSingleZoneQuarry
                            ? 'Marca 2 o más vuelos para comparar evolución de acopios con gráfica comparativa.'
                            : 'Marca 2 o más vuelos para comparar evolución de acopios por zona con gráfica comparativa.'}
                      </p>
                    </div>

                    {(() => {
                      const hasMultiplePdfZones = tableFilteredZones.length > 1;
                      const effectiveSingleZoneId = tableFilteredZones.some(
                        (z) => z.id === pdfSingleZoneId
                      )
                        ? pdfSingleZoneId
                        : (activeZone &&
                            tableFilteredZones.find((z) => z.id === activeZone.id)?.id) ||
                          tableFilteredZones[0]?.id ||
                          0;
                      const pdfTargetZones =
                        hasMultiplePdfZones &&
                        pdfZoneScopeMode === 'single' &&
                        effectiveSingleZoneId > 0
                          ? tableFilteredZones.filter((z) => z.id === effectiveSingleZoneId)
                          : tableFilteredZones;
                      const pdfTargetZoneIds = new Set(pdfTargetZones.map((z) => z.id));
                      const pdfTargetSurveys = tableFilteredSurveys.filter((s) =>
                        surveyIntersectsZones(s, pdfTargetZoneIds)
                      );
                      const pdfTargetSurveyIds = new Set(pdfTargetSurveys.map((s) => s.id));
                      const pdfTargetStockpiles = tableFilteredStockpiles.filter((st) => {
                        if (!pdfTargetSurveyIds.has(st.surveyId)) return false;
                        const parentSurvey = currentSurveyByIdMap.get(st.surveyId);
                        return stockpileMatchesZoneIds(st, parentSurvey, pdfTargetZoneIds);
                      });
                      const pdfOverrideIds =
                        hasMultiplePdfZones &&
                        pdfZoneScopeMode === 'single' &&
                        effectiveSingleZoneId > 0
                          ? [effectiveSingleZoneId]
                          : undefined;

                      return (
                        <>
                          <div className="lg:col-span-4 space-y-2 lg:border-l lg:border-r lg:border-gray-800 lg:px-4">
                            {!isSingleZoneQuarry ? (
                              <div>
                                <span className="text-gray-400 text-[11px] flex items-center justify-between gap-2 mb-1">
                                  <span>Alcance de Zonas para el Informe PDF:</span>
                                  <span className="text-[10px] font-mono text-blue-300 font-semibold">
                                    {pdfTargetZones.length}{' '}
                                    {pdfTargetZones.length === 1 ? 'zona' : 'zonas'}
                                  </span>
                                </span>

                                {hasMultiplePdfZones ? (
                                  <div className="space-y-2">
                                    <div className="grid grid-cols-2 gap-1.5">
                                      <button
                                        type="button"
                                        onClick={() => setPdfZoneScopeMode('all')}
                                        className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer text-center ${
                                          pdfZoneScopeMode === 'all'
                                            ? 'bg-cyan-600/25 border-cyan-500 text-cyan-200'
                                            : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                                        }`}
                                      >
                                        Todas ({tableFilteredZones.length})
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setPdfZoneScopeMode('single');
                                          if (effectiveSingleZoneId > 0) {
                                            setPdfSingleZoneId(effectiveSingleZoneId);
                                          }
                                        }}
                                        className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer text-center ${
                                          pdfZoneScopeMode === 'single'
                                            ? 'bg-blue-600/25 border-blue-500 text-blue-200'
                                            : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                                        }`}
                                      >
                                        Solo una zona
                                      </button>
                                    </div>
                                    {pdfZoneScopeMode === 'single' && (
                                      <select
                                        value={effectiveSingleZoneId}
                                        onChange={(e) =>
                                          setPdfSingleZoneId(parseInt(e.target.value, 10) || 0)
                                        }
                                        aria-label="Seleccionar una zona para el informe PDF"
                                        className="w-full bg-[#0b0f17] border border-blue-500/50 rounded-lg px-2.5 py-1.5 text-xs text-white cursor-pointer focus:outline-none focus:ring-1 focus:ring-blue-400"
                                      >
                                        {tableFilteredZones.map((z) => (
                                          <option key={z.id} value={z.id}>
                                            {z.name} ({z.code})
                                          </option>
                                        ))}
                                      </select>
                                    )}
                                  </div>
                                ) : (
                                  <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0f17] border border-gray-800 text-cyan-300 text-xs font-medium truncate">
                                    {tableFilteredZones[0]
                                      ? `${tableFilteredZones[0].name} (${tableFilteredZones[0].code})`
                                      : 'Sin zonas disponibles'}
                                  </div>
                                )}
                              </div>
                            ) : (
                              <div>
                                <span className="text-gray-400 text-[11px] block mb-1">
                                  Alcance del Informe PDF:
                                </span>
                                <div className="px-2.5 py-1.5 rounded-lg bg-[#0b0f17] border border-gray-800 text-cyan-300 text-xs font-medium truncate">
                                  {activeQuarry?.name || 'Explotación completa'} (zona única)
                                </div>
                              </div>
                            )}

                            <div>
                              <span className="text-gray-400 text-[11px] block mb-1">
                                Modalidad de Informe PDF:
                              </span>
                              <div className="grid grid-cols-3 gap-2">
                                <button
                                  type="button"
                                  onClick={() => setPdfReportType('simple')}
                                  className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                                    pdfReportType === 'simple'
                                      ? 'bg-emerald-600/20 border-emerald-500 text-white'
                                      : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                                    <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                                    Simple
                                  </div>
                                  <div className="text-[10px] text-gray-400 mt-0.5 leading-tight">
                                    Sin resumen individual por acopio
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPdfReportType('standard')}
                                  className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                                    pdfReportType === 'standard'
                                      ? 'bg-blue-600/20 border-blue-500 text-white'
                                      : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                                    <FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                                    Estándar
                                  </div>
                                  <div className="text-[10px] text-gray-400 mt-0.5 leading-tight">
                                    Tabla técnica completa sin fotos
                                  </div>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setPdfReportType('photographic')}
                                  className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                                    pdfReportType === 'photographic'
                                      ? 'bg-amber-600/20 border-amber-500 text-white'
                                      : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                                  }`}
                                >
                                  <div className="flex items-center gap-1.5 font-semibold text-[11px]">
                                    <Camera className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                                    Fotográfico
                                  </div>
                                  <div className="text-[10px] text-gray-400 mt-0.5 leading-tight">
                                    Con miniaturas (
                                    {pdfTargetStockpiles.filter((s) => Boolean(s.photoUrl)).length}/
                                    {pdfTargetStockpiles.length})
                                  </div>
                                </button>
                              </div>
                            </div>
                            <div>
                              <span className="text-gray-400 text-[11px] block mb-1">
                                Datos opcionales en el informe:
                              </span>
                              <div className="grid grid-cols-2 gap-2">
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={pdfIncludeDensity}
                                  onClick={() => setPdfIncludeDensity((v) => !v)}
                                  className={`px-2.5 py-1.5 rounded-lg border text-left transition cursor-pointer flex items-center gap-2 ${
                                    pdfIncludeDensity
                                      ? 'bg-amber-500/15 border-amber-500/70 text-white'
                                      : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600'
                                  }`}
                                >
                                  <span
                                    className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                      pdfIncludeDensity
                                        ? 'bg-amber-500 border-amber-400 text-slate-950'
                                        : 'border-gray-600 bg-transparent'
                                    }`}
                                  >
                                    {pdfIncludeDensity && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </span>
                                  <span className="text-[11px] font-semibold truncate">
                                    Densidades (t/m³)
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  role="checkbox"
                                  aria-checked={pdfIncludeCosts}
                                  onClick={() => setPdfIncludeCosts((v) => !v)}
                                  className={`px-2.5 py-1.5 rounded-lg border text-left transition cursor-pointer flex items-center gap-2 ${
                                    pdfIncludeCosts
                                      ? 'bg-emerald-500/15 border-emerald-500/70 text-white'
                                      : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600'
                                  }`}
                                >
                                  <span
                                    className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                      pdfIncludeCosts
                                        ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                                        : 'border-gray-600 bg-transparent'
                                    }`}
                                  >
                                    {pdfIncludeCosts && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                                  </span>
                                  <span className="text-[11px] font-semibold truncate">
                                    Costes (€/t y €)
                                  </span>
                                </button>
                              </div>
                            </div>
                          </div>

                          <div className="lg:col-span-4 space-y-3">
                            <div className={`grid ${isSingleZoneQuarry ? 'grid-cols-2' : 'grid-cols-3'} gap-2 text-[11px]`}>
                              {!isSingleZoneQuarry && (
                                <div>
                                  <span className="text-gray-500 block">Zonas:</span>
                                  <span className="text-cyan-400 font-mono font-semibold">
                                    {pdfTargetZones.length}{' '}
                                    {pdfTargetZones.length === 1 ? 'zona' : 'zonas'}
                                  </span>
                                </div>
                              )}
                              <div>
                                <span className="text-gray-500 block">Acopios:</span>
                                <span className="text-white font-mono font-semibold">
                                  {pdfTargetStockpiles.length} reg.
                                </span>
                              </div>
                              <div>
                                <span className="text-gray-500 block">Vuelos:</span>
                                <span className="text-emerald-400 font-mono font-semibold">
                                  {pdfTargetSurveys.length} sel.
                                </span>
                              </div>
                            </div>

                            <button
                              type="button"
                              disabled={
                                isGeneratingPdf ||
                                pdfTargetSurveys.length === 0 ||
                                pdfTargetZones.length === 0
                              }
                              onClick={() =>
                                handleGenerateZonePdf(
                                  undefined,
                                  undefined,
                                  false,
                                  pdfReportType,
                                  pdfOverrideIds,
                                  {
                                    includeDensity: pdfIncludeDensity,
                                    includeCosts: pdfIncludeCosts,
                                  }
                                )
                              }
                              className="w-full py-2.5 px-3 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow-lg flex items-center justify-center gap-2 transition cursor-pointer"
                            >
                              {pdfReportType === 'photographic' ? (
                                <Camera className="w-4 h-4 shrink-0" />
                              ) : (
                                <FileText className="w-4 h-4 shrink-0" />
                              )}
                              {isGeneratingPdf
                                ? 'Generando PDF...'
                                : pdfReportType === 'photographic'
                                  ? `Descargar PDF Fotográfico (${pdfTargetStockpiles.length} ${
                                      pdfTargetStockpiles.length === 1 ? 'acopio' : 'acopios'
                                    })`
                                  : pdfReportType === 'simple'
                                    ? `Descargar PDF Simple (${pdfTargetStockpiles.length} ${
                                        pdfTargetStockpiles.length === 1 ? 'acopio' : 'acopios'
                                      })`
                                    : `Descargar PDF Estándar (${pdfTargetStockpiles.length} ${
                                        pdfTargetStockpiles.length === 1 ? 'acopio' : 'acopios'
                                      })`}
                            </button>
                          </div>
                        </>
                      );
                    })()}
                  </div>
                </div>
              </div>
            </section>
          )
          }

          {/* TAB 3: VISOR FOTOGRAMÉTRICO 3D Y PLANOS 2D (estrictamente una sola explotación/modelo) */}
          {
            viewer3DQuarry && activeTab === 'tab-viewer3d' && canAccessViewer3d && (
              <AppErrorBoundary compact title="Error al cargar el visor fotogramétrico">
                <Suspense
                  fallback={
                    <div className="glass-panel border border-gray-800 rounded-2xl flex-1 min-h-[480px] flex items-center justify-center p-6">
                      <div className="text-center space-y-2.5">
                        <Loader2 className="w-8 h-8 text-cyan-400 animate-spin mx-auto" />
                        <p className="text-xs font-semibold text-gray-300">Cargando espacio de trabajo 3D y planos...</p>
                      </div>
                    </div>
                  }
                >
                  <PhotogrammetryWorkspace
                    quarry={viewer3DQuarry}
                    clientId={viewer3DQuarry.clientId}
                    zones={viewer3DZones}
                    stockpiles={viewer3DStockpiles}
                    activeFlight={viewer3DFlight}
                    deliverables={viewer3DDeliverables}
                    dxfOverlay={viewer3DDxfOverlay}
                    isAdmin={authenticatedRole === 'admin' && currentUserRole === 'admin'}
                    preferredDeliverableId={lastUploadedDeliverableId}
                    onOpenUploadModal={() => handleOpenUploadDeliverableModal('mesh_obj')}
                    onOpenDxfSettings={() => {
                      setAdminSettingsSection('dxf');
                      setActiveTab('tab-settings');
                    }}
                  />
                </Suspense>
              </AppErrorBoundary>
            )
          }

          {/* TAB 5: DESCARGAS Y ENTREGABLES OFICIALES */}
          {hasQuarryScope && activeTab === 'tab-downloads' && (
            <section className="space-y-4 sm:space-y-6">
              <div className="glass-panel p-3 sm:p-5 rounded-xl border border-gray-800 space-y-3 sm:space-y-6">
                <div className="flex items-center justify-between gap-2 sm:gap-3 border-b border-gray-800 pb-2.5 sm:pb-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-sm sm:text-base font-bold text-white flex items-center gap-1.5 min-w-0">
                        <Download className="w-4 h-4 text-blue-500 shrink-0" />
                        <span className="sm:hidden truncate">Archivos</span>
                        <span className="hidden sm:inline truncate">
                          Entregables Oficiales ·{' '}
                          <span className="text-blue-400">
                            {isAllQuarries
                              ? `Todas (${scopedQuarries.length})`
                              : activeQuarry?.name}
                          </span>
                        </span>
                      </h2>
                      <span className="text-[11px] font-mono font-semibold px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 shrink-0">
                        <span className="sm:hidden">{officialDeliverables.length}</span>
                        <span className="hidden sm:inline">
                          {officialDeliverables.length}{' '}
                          {officialDeliverables.length === 1 ? 'archivo' : 'archivos'}
                        </span>
                      </span>
                    </div>
                    <div className="hidden sm:flex flex-wrap items-center gap-1.5 mt-1 text-[11px]">
                      {activeClient && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 font-semibold">
                          <Building className="w-3 h-3 shrink-0" /> {activeClient.name}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 font-semibold">
                        <Layers className="w-3 h-3 shrink-0" />{' '}
                        {isAllQuarries
                          ? `Todas las explotaciones (${scopedQuarries.length})`
                          : activeQuarry?.name}
                      </span>
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 font-sans font-semibold">
                        <Plane className="w-3 h-3 shrink-0" />{' '}
                        {isAllFlights
                          ? `Todos los vuelos (${currentSurveys.length})`
                          : isMultiFlights
                            ? `${headerSelectedSurveys.length} vuelos (${headerSelectedSurveys
                                .slice(0, 2)
                                .map((s) => s.notes?.trim() || s.flightCode)
                                .join(', ')}${headerSelectedSurveys.length > 2 ? '…' : ''})`
                            : activeFlight
                              ? `${formatDateEu(activeFlight.surveyDate)} · ${activeFlight.notes?.trim() || activeFlight.flightCode}`
                              : 'Sin vuelo seleccionado'}
                      </span>
                    </div>
                    <p className="hidden md:block text-[11px] text-gray-400 mt-1 truncate">
                      Archivos guardados en{' '}
                      <span className="font-mono text-emerald-400">
                        storage/&lt;Codigo&gt;-&lt;Cliente_Linux&gt;/&lt;CodigoVuelo&gt;-&lt;Mision&gt;/
                      </span>{' '}
                      según los filtros de cabecera.
                    </p>
                  </div>

                  {currentUserRole === 'admin' && (
                    <button
                      type="button"
                      onClick={handleOpenUploadDeliverableModal}
                      className="shrink-0 px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold rounded-lg shadow inline-flex items-center gap-1.5 whitespace-nowrap transition cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5 shrink-0" />
                      <span className="sm:hidden">Subir</span>
                      <span className="hidden sm:inline">Subir archivos</span>
                    </button>
                  )}
                </div>

                {verifiedUploadNotice && (
                  <div
                    role="status"
                    className="bg-emerald-950/50 border border-emerald-500/50 rounded-xl p-3.5 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5 min-w-0">
                        <div className="font-bold text-emerald-300">
                          {verifiedUploadNotice.overwritten
                            ? 'Archivo sobrescrito, subido y verificado correctamente en el servidor'
                            : 'Archivo subido y verificado correctamente en el servidor'}
                        </div>
                        <div className="text-gray-200 break-words">
                          <span className="font-semibold text-white">{verifiedUploadNotice.fileName}</span>{' '}
                          ({verifiedUploadNotice.fileSize}
                          {verifiedUploadNotice.bytesStored > 0
                            ? ` · ${formatEsInt(verifiedUploadNotice.bytesStored)} bytes`
                            : ''}
                          )
                        </div>
                        <div className="text-[11px] font-mono text-emerald-300/90 break-all">
                          {verifiedUploadNotice.relativePath}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setVerifiedUploadNotice(null)}
                      className="text-gray-400 hover:text-white shrink-0 cursor-pointer"
                      aria-label="Cerrar aviso de subida"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                )}

                {/* Vista móvil: listado simple y mínimo */}
                <div className="sm:hidden">
                  {officialDeliverables.length === 0 ? (
                    <div className="py-8 text-center text-xs text-gray-400 border border-dashed border-gray-800 rounded-xl">
                      No hay archivos disponibles.
                    </div>
                  ) : (
                    <ul className="divide-y divide-gray-800 border border-gray-800 rounded-xl overflow-hidden bg-[#0b0f17]/40">
                      {officialDeliverables.map((item) => {
                        const meta = getDeliverableMeta(item.category);
                        const Icon = meta.icon;
                        const linkedFlight = item.surveyId
                          ? surveyByIdMap.get(item.surveyId)
                          : undefined;
                        const linkedQuarry = quarryByIdMap.get(item.quarryId);
                        const linkedClient = linkedQuarry
                          ? clientByIdMap.get(linkedQuarry.clientId)
                          : undefined;
                        const displayClientFolder =
                          item.clientFolder ||
                          buildClientFolderName(
                            item.clientCode || linkedClient?.code,
                            item.clientName || linkedClient?.name,
                            linkedClient?.id
                          );
                        const flightSub =
                          item.flightSubFolder ||
                          (linkedFlight ? buildFlightSubFolderName(linkedFlight.flightCode, linkedFlight.notes) : '');
                        const displayPath =
                          item.relativePath ||
                          `storage/${displayClientFolder}/${flightSub ? `${flightSub}/` : ''}${item.fileName}`;
                        const triggerDownload = () => {
                          if (item.isServerStored && item.hasPhysicalFile) {
                            const a = document.createElement('a');
                            const token = localStorage.getItem('ingeodron_token');
                            a.href = `/api/deliverables/${item.id}/download${token ? `?token=${encodeURIComponent(token)}` : ''}`;
                            a.download = item.fileName;
                            document.body.appendChild(a);
                            a.click();
                            document.body.removeChild(a);
                            showToast('Descarga Entregable', `Descargando ${item.fileName} desde ${displayPath}`);
                          } else {
                            downloadDeliverableFile(item);
                            showToast('Descarga Entregable', `Descargando ${item.fileName} en el navegador.`);
                          }
                        };

                        return (
                          <li
                            key={item.id}
                            className="flex items-center justify-between gap-2 px-3 py-2.5 transition-colors hover:bg-gray-800/40"
                          >
                            <button
                              type="button"
                              onClick={triggerDownload}
                              className="flex items-center gap-2 min-w-0 flex-1 text-left bg-transparent cursor-pointer"
                              title={`Descargar ${item.fileName}`}
                            >
                              <Icon className={`w-4 h-4 shrink-0 ${meta.color}`} />
                              <span className="text-xs font-medium text-white truncate min-w-0">
                                {item.fileName}
                              </span>
                              {item.fileSize && (
                                <span className="text-[10px] font-mono text-gray-400 shrink-0">
                                  {item.fileSize}
                                </span>
                              )}
                            </button>
                            <div className="flex items-center gap-1 shrink-0">
                              {currentUserRole === 'admin' && (
                                <button
                                  type="button"
                                  onClick={() => handleDeleteDeliverable(item)}
                                  className="p-1.5 text-gray-400 hover:text-red-400 rounded-lg hover:bg-red-500/10 transition cursor-pointer"
                                  title="Eliminar archivo"
                                  aria-label={`Eliminar ${item.fileName}`}
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={triggerDownload}
                                className="p-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg transition cursor-pointer"
                                title={`Descargar ${item.fileName}`}
                                aria-label={`Descargar ${item.fileName}`}
                              >
                                <Download className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* Vista escritorio / tablet: tarjetas completas */}
                <div className="hidden sm:grid sm:grid-cols-2 xl:grid-cols-4 gap-4">
                  {officialDeliverables.length === 0 ? (
                    <div className="col-span-full py-10 text-center text-xs text-gray-400 border border-dashed border-gray-800 rounded-xl">
                      No hay entregables oficiales registrados para{' '}
                      {activeClient ? `${activeClient.name} · ` : ''}
                      {isAllQuarries ? 'las explotaciones seleccionadas' : activeQuarry?.name}
                      {isAllFlights
                        ? ' (todos los vuelos)'
                        : isMultiFlights
                          ? ` · ${headerSelectedSurveys.length} vuelos (${headerMultiFlightPreview})`
                          : activeFlight
                            ? ` · Vuelo ${activeFlight.flightCode}`
                            : ' (sin vuelo seleccionado)'}
                      .
                    </div>
                  ) : (
                    officialDeliverables.map((item) => {
                      const meta = getDeliverableMeta(item.category);
                      const Icon = meta.icon;
                      const linkedFlight = item.surveyId
                        ? surveyByIdMap.get(item.surveyId)
                        : undefined;
                      const linkedQuarry = quarryByIdMap.get(item.quarryId);
                      const linkedClient = linkedQuarry
                        ? clientByIdMap.get(linkedQuarry.clientId)
                        : undefined;
                      const displayClientFolder =
                        item.clientFolder ||
                        buildClientFolderName(
                          item.clientCode || linkedClient?.code,
                          item.clientName || linkedClient?.name,
                          linkedClient?.id
                        );
                      const flightSub =
                        item.flightSubFolder ||
                        (linkedFlight ? buildFlightSubFolderName(linkedFlight.flightCode, linkedFlight.notes) : '');
                      const displayPath =
                        item.relativePath ||
                        `storage/${displayClientFolder}/${flightSub ? `${flightSub}/` : ''}${item.fileName}`;
                      const isCopied = copiedDeliverableId === item.id;
                      const isRecentlyUploaded = lastUploadedDeliverableId === item.id;

                      return (
                        <div
                          key={item.id}
                          className={`glass-panel p-4 rounded-xl border flex flex-col justify-between space-y-3 transition ${
                            isRecentlyUploaded
                              ? 'border-emerald-500/70 ring-1 ring-emerald-500/30'
                              : 'border-gray-800'
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            <div className="flex items-center gap-3 min-w-0">
                              <div className={`p-3 rounded-lg bg-[#0b0f17] border border-gray-800 ${meta.color} text-xl shrink-0`}>
                                <Icon className="w-6 h-6" />
                              </div>
                              <div className="overflow-hidden">
                                {isRecentlyUploaded && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 mb-1 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 text-[9px] font-bold uppercase">
                                    <CheckCircle className="w-2.5 h-2.5" /> Subido y verificado
                                  </span>
                                )}
                                <h4 className="font-bold text-white text-xs truncate" title={item.fileName}>
                                  {item.fileName}
                                </h4>
                                <p className="text-[11px] text-gray-300 truncate" title={item.title}>
                                  {item.title}
                                </p>
                                <p className="text-[10px] text-gray-500">
                                  {meta.label} · {item.fileSize}
                                </p>
                              </div>
                            </div>
                            {currentUserRole === 'admin' && (
                              <button
                                type="button"
                                onClick={() => handleDeleteDeliverable(item)}
                                className="p-1.5 text-gray-500 hover:text-red-400 rounded-lg hover:bg-red-500/10 transition cursor-pointer shrink-0"
                                title="Eliminar entregable"
                                aria-label={`Eliminar ${item.fileName}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>

                          {authenticatedRole === 'admin' && currentUserRole === 'admin' && (
                            <div className="space-y-1 text-[10px] text-gray-400 font-mono bg-[#0b0f17]/60 p-2 rounded border border-gray-800">
                              <div className="flex items-start gap-1">
                                <FolderOpen className="w-3 h-3 text-emerald-400 shrink-0 mt-0.5" />
                                <span className="text-emerald-400 break-all">{displayPath}</span>
                              </div>
                              <div className="flex items-center justify-between gap-2 pt-0.5">
                                <span>📅 {formatDateEu(item.uploadDate)}</span>
                                {linkedFlight && (
                                  <span className="text-blue-300 truncate">{linkedFlight.flightCode}</span>
                                )}
                              </div>
                              <div className="text-[9px]">
                                {item.isServerStored && item.hasPhysicalFile ? (
                                  <span className="text-emerald-400">● Archivo real compartido en servidor</span>
                                ) : (
                                  <span className="text-amber-400/80">○ Registro de muestra (descarga generada)</span>
                                )}
                              </div>
                            </div>
                          )}

                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if (item.isServerStored && item.hasPhysicalFile) {
                                  const a = document.createElement('a');
                                  const token = localStorage.getItem('ingeodron_token');
                                  a.href = `/api/deliverables/${item.id}/download${token ? `?token=${encodeURIComponent(token)}` : ''}`;
                                  a.download = item.fileName;
                                  document.body.appendChild(a);
                                  a.click();
                                  document.body.removeChild(a);
                                  showToast('Descarga Entregable', `Descargando ${item.fileName} desde ${displayPath}`);
                                } else {
                                  downloadDeliverableFile(item);
                                  showToast('Descarga Entregable', `Descargando ${item.fileName} en el navegador.`);
                                }
                              }}
                              className="flex-1 py-2 px-2.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-semibold shadow transition flex items-center justify-center gap-1.5 cursor-pointer"
                              title="Descargar archivo"
                            >
                              <Download className="w-3.5 h-3.5" /> Descargar
                            </button>
                            {item.isServerStored && item.hasPhysicalFile && (
                              <button
                                type="button"
                                onClick={() => handleCopyShareLink(item)}
                                className={`py-2 px-2.5 rounded-lg text-xs font-semibold border transition flex items-center justify-center gap-1 cursor-pointer ${isCopied
                                    ? 'bg-emerald-600/20 border-emerald-500/50 text-emerald-300'
                                    : 'bg-[#0b0f17] hover:bg-gray-800 border-gray-700 text-gray-300 hover:text-white'
                                  }`}
                                title="Copiar enlace directo para compartir este archivo"
                              >
                                {isCopied ? <Check className="w-3.5 h-3.5" /> : <Share2 className="w-3.5 h-3.5" />}
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            </section>
          )}

          {/* TAB 5: VISOR WEB INTEGRADO DEL VUELO */}
          {hasQuarryScope && activeTab === 'tab-web-viewer' && canAccessWebViewer && (
            <AppErrorBoundary compact title="Error al cargar el visor web del vuelo">
              <Suspense
                fallback={
                  <div className="glass-panel p-8 rounded-xl border border-gray-800 flex items-center justify-center gap-2 text-xs text-gray-400">
                    <Loader2 className="w-5 h-5 animate-spin text-sky-400" />
                    <span>Cargando visor web del vuelo...</span>
                  </div>
                }
              >
                <FlightWebViewer
                  surveys={headerSortedSurveys}
                  zones={currentQuarryZones}
                  quarries={quarries}
                  activeFlight={activeFlight}
                  selectedWebFlightId={selectedWebFlightId}
                  onSelectFlight={(flightId) => {
                    const target = currentSurveyByIdMap.get(flightId);
                    if (target) {
                      handleOpenFlightWeb(target);
                    } else {
                      setSelectedWebFlightId(flightId);
                    }
                  }}
                  isAdmin={authenticatedRole === 'admin' && currentUserRole === 'admin'}
                  onEditFlight={(flight) => handleOpenEditFlight(flight)}
                  onBackToFlights={() => setActiveTab('tab-flights')}
                />
              </Suspense>
            </AppErrorBoundary>
          )}

          {/* TAB 6: ADMINISTRACIÓN GLOBAL DE CLIENTES, USUARIOS Y EXPLOTACIONES (Admin Only) */}
          {authenticatedRole === 'admin' && currentUserRole === 'admin' && activeTab === 'tab-clients-admin' && (
            <AppErrorBoundary compact title="Error en Administración de Clientes">
              <Suspense
                fallback={
                  <div className="glass-panel p-8 rounded-xl border border-gray-800 flex items-center justify-center gap-2 text-xs text-gray-400">
                    <Loader2 className="w-5 h-5 animate-spin text-amber-400" />
                    <span>Cargando panel de administración...</span>
                  </div>
                }
              >
                <ClientsUsersAdminPanel
                  clients={clients}
                  users={users}
                  quarries={quarries}
                  zones={zones}
                  surveys={surveys}
                  stockpiles={stockpiles}
                  isAdmin={isAdminView}
                  activeHeaderClient={activeClient}
                  selectedHeaderClientId={adminSelectedClientId}
                  activeHeaderQuarry={activeQuarry}
                  headerSelectedSurveys={headerSelectedSurveys}
                  isAllHeaderFlights={isAllFlights}
                  currentUserId={loggedUserId}
                  currentUsername={loggedUsername}
                  currentUserEmail={userEmail}
                  onRefreshData={fetchData}
                  onActivateClient={(clientId) => {
                    handleAdminClientChange(clientId);
                    setActiveTab('tab-flights');
                  }}
                  onSelectQuarry={(quarry) => {
                    setAdminSelectedClientId(quarry.clientId);
                    selectQuarryRecord(quarry, true);
                    setActiveTab('tab-flights');
                  }}
                  onNotify={showToast}
                  onOpenFlightWeb={handleOpenFlightWeb}
                  onCurrentUserEdited={(updated) => {
                    setLoggedUserId(updated.id ?? null);
                    setLoggedUsername(updated.username || '');
                    setUserEmail(updated.email || '');
                    setLoggedUserName(updated.displayName || updated.username || updated.email || 'Usuario INGEODRON');
                    try {
                      if (localStorage.getItem('ingeodron_session')) {
                        const { password: _omitted, ...safeUpdated } = updated;
                        localStorage.setItem('ingeodron_session', JSON.stringify(safeUpdated));
                      }
                    } catch {
                      // ignore storage errors
                    }
                  }}
                />
              </Suspense>
            </AppErrorBoundary>
          )}

          {/* TAB 6: CONFIGURACIÓN DE PARÁMETROS Y MATERIALES (Admin Only) */}
          {authenticatedRole === 'admin' && currentUserRole === 'admin' && activeTab === 'tab-settings' && (
            <AppErrorBoundary compact title="Error en Configuración de Parámetros">
              <Suspense
                fallback={
                  <div className="glass-panel p-8 rounded-xl border border-gray-800 flex items-center justify-center gap-2 text-xs text-gray-400">
                    <Loader2 className="w-5 h-5 animate-spin text-emerald-400" />
                    <span>Cargando configuración de parámetros...</span>
                  </div>
                }
              >
                <AdminParametersPanel
                  onNotify={showToast}
                  clients={clients}
                  users={users}
                  quarries={quarries}
                  zones={zones}
                  surveys={surveys}
                  stockpiles={stockpiles}
                  dxfOverlays={flightDxfOverlays}
                  activeClient={activeClient}
                  activeQuarry={activeQuarry}
                  activeFlight={activeFlight}
                  initialSection={adminSettingsSection}
                  onRefreshData={fetchData}
                  onDxfOverlaySaved={(ov) =>
                    setFlightDxfOverlays((prev) => [ov, ...prev.filter((x) => x.surveyId !== ov.surveyId)])
                  }
                  onDxfOverlayDeleted={(sid) =>
                    setFlightDxfOverlays((prev) => prev.filter((x) => x.surveyId !== sid))
                  }
                />
              </Suspense>
            </AppErrorBoundary>
          )}
        </main>
      </div>

      {/* MODAL EDICIÓN / CREACIÓN DE ZONA (Única por Explotación) */}
      {
        showZoneModal && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                <h3 className="font-bold text-white text-base flex items-center gap-2">
                  <CubesIcon className="w-5 h-5 text-cyan-400" />
                  {modalZoneData.id === 'new' ? 'Nueva Zona de Explotación' : 'Editar Zona'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowZoneModal(false)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveZone} className="space-y-3 text-xs">
                {modalZoneData.id === 'new' && currentUserRole === 'admin' && scopedQuarries.length > 1 ? (
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Explotación asignada:</label>
                    <select
                      value={modalZoneData.quarryId}
                      onChange={(e) =>
                        setModalZoneData({ ...modalZoneData, quarryId: parseInt(e.target.value, 10) })
                      }
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-cyan-300 font-semibold cursor-pointer"
                    >
                      {scopedQuarries.map((q) => (
                        <option key={q.id} value={q.id}>
                          {q.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ) : (
                  <div className="bg-[#0b0f17]/70 border border-gray-800 rounded-lg p-2.5 text-[11px] text-gray-300">
                    Explotación asignada:{' '}
                    <strong className="text-cyan-300">
                      {quarries.find((q) => q.id === modalZoneData.quarryId)?.name ||
                        activeQuarry?.name ||
                        scopedQuarries[0]?.name}
                    </strong>{' '}
                    (única)
                  </div>
                )}

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Nombre de la Zona:</label>
                  <input
                    type="text"
                    required
                    disabled={currentUserRole !== 'admin'}
                    value={modalZoneData.name}
                    onChange={(e) => setModalZoneData({ ...modalZoneData, name: e.target.value })}
                    placeholder="Ej. Planta de Machaqueo Norte"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Código:</label>
                  <input
                    type="text"
                    required
                    disabled={currentUserRole !== 'admin'}
                    value={modalZoneData.code}
                    onChange={(e) => setModalZoneData({ ...modalZoneData, code: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Estado:</label>
                  <select
                    disabled={currentUserRole !== 'admin'}
                    value={modalZoneData.status}
                    onChange={(e) => setModalZoneData({ ...modalZoneData, status: e.target.value as Zone['status'] })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer disabled:opacity-60 disabled:cursor-not-allowed"
                  >
                    <option value="active">Activa</option>
                    <option value="inactive">Inactiva</option>
                  </select>
                </div>

                {currentUserRole === 'admin' && (
                  <ZonePhotoFormSection
                    photoUrl={modalZoneExistingPhotoUrl}
                    photoFileName={modalZoneExistingPhotoFileName}
                    pendingFile={pendingZonePhotoFile}
                    removePhoto={removeZonePhoto}
                    onChangeFile={(file) => {
                      setPendingZonePhotoFile(file);
                      setRemoveZonePhoto(false);
                    }}
                    onRemovePhoto={() => {
                      setPendingZonePhotoFile(null);
                      setRemoveZonePhoto(true);
                    }}
                    onError={(title, message) => showToast(title, message, 'error')}
                  />
                )}

                <div className="pt-3 flex justify-between items-center gap-2">
                  {modalZoneData.id !== 'new' && currentUserRole === 'admin' ? (
                    <button
                      type="button"
                      onClick={() => {
                        const z = currentQuarryZones.find((item) => item.id === parseInt(modalZoneData.id, 10));
                        if (z) {
                          setPendingZonePhotoFile(null);
                          setRemoveZonePhoto(false);
                          setShowZoneModal(false);
                          handleDeleteZone(z);
                        }
                      }}
                      className="px-3 py-2 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg cursor-pointer"
                    >
                      Eliminar Zona
                    </button>
                  ) : (
                    <span />
                  )}
                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setPendingZonePhotoFile(null);
                        setRemoveZonePhoto(false);
                        setShowZoneModal(false);
                      }}
                      className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white font-bold rounded-lg shadow cursor-pointer"
                    >
                      {modalZoneData.id === 'new' ? 'Crear Zona' : 'Guardar Cambios'}
                    </button>
                  </div>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* MODAL EDICIÓN / CREACIÓN DE ACOPIO EN VUELO */}
      {
        showStockpileModal && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                <h3 className="font-bold text-white text-base flex items-center gap-2">
                  <Package className="w-5 h-5 text-indigo-400" />
                  {currentUserRole !== 'admin'
                    ? 'Material y Densidad del Acopio'
                    : modalStockpileData.id === 'new'
                      ? 'Nuevo Acopio en Vuelo'
                      : 'Editar Acopio y Densidad'}
                </h3>
                <button
                  type="button"
                  onClick={() => setShowStockpileModal(false)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveStockpile} className="space-y-3 text-xs">
                {currentUserRole === 'admin' && (
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Vuelo / Levantamiento Vinculado:</label>
                    <select
                      required
                      value={modalStockpileData.surveyId}
                      onChange={(e) => {
                        const nextSurveyId = parseInt(e.target.value, 10);
                        const nextSurvey = currentSurveys.find((s) => s.id === nextSurveyId);
                        const nextZones = nextSurvey ? getSurveyZones(nextSurvey, currentQuarryZones) : [];
                        setModalStockpileData({
                          ...modalStockpileData,
                          surveyId: nextSurveyId,
                          zoneId: nextZones.some((z) => z.id === modalStockpileData.zoneId)
                            ? modalStockpileData.zoneId
                            : nextZones[0]?.id || 0,
                        });
                      }}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer disabled:opacity-60"
                    >
                      {currentSurveys.map((s) => {
                        const zLabel = formatSurveyZonesLabel(s, currentQuarryZones);
                        return (
                          <option key={s.id} value={s.id}>
                            {s.flightCode} ({formatDateEu(s.surveyDate)}){zLabel ? ` — ${zLabel}` : ''}
                          </option>
                        );
                      })}
                    </select>
                  </div>
                )}

                {currentUserRole === 'admin' && !isSingleZoneQuarry && (() => {
                  const selectedSurveyForModal =
                    currentSurveys.find((s) => s.id === modalStockpileData.surveyId) ||
                    surveys.find((s) => s.id === modalStockpileData.surveyId);
                  const modalFlightZones = selectedSurveyForModal
                    ? getSurveyZones(
                        selectedSurveyForModal,
                        currentQuarryZones.length > 0 ? currentQuarryZones : zones
                      )
                    : [];
                  const modalQuarryId = modalFlightZones[0]?.quarryId ?? activeQuarry?.id;
                  const modalQuarry =
                    modalQuarryId !== undefined
                      ? quarries.find((q) => q.id === modalQuarryId)
                      : activeQuarry;
                  const modalClient = modalQuarry
                    ? clients.find((c) => c.id === modalQuarry.clientId)
                    : activeClient;
                  const sameQuarryZones =
                    modalQuarryId !== undefined
                      ? zones.filter(
                          (z) =>
                            z.quarryId === modalQuarryId &&
                            (!modalQuarry ||
                              quarries.find((q) => q.id === z.quarryId)?.clientId ===
                                modalQuarry.clientId)
                        )
                      : modalFlightZones;
                  const selectableZones =
                    currentUserRole === 'admin' ? sameQuarryZones : modalFlightZones;
                  const flightZoneIdSet = new Set(modalFlightZones.map((z) => z.id));
                  const otherQuarryZones =
                    currentUserRole === 'admin'
                      ? sameQuarryZones.filter((z) => !flightZoneIdSet.has(z.id))
                      : [];
                  const effectiveZoneValue =
                    selectableZones.some((z) => z.id === modalStockpileData.zoneId)
                      ? modalStockpileData.zoneId
                      : modalFlightZones.length === 1
                        ? modalFlightZones[0].id
                        : 0;
                  const selectedZoneObj = selectableZones.find((z) => z.id === effectiveZoneValue);
                  const isMovingToOtherQuarryZone =
                    currentUserRole === 'admin' &&
                    effectiveZoneValue > 0 &&
                    !flightZoneIdSet.has(effectiveZoneValue);
                  const currentFlightSiblingCount = selectedSurveyForModal
                    ? stockpiles.filter((st) => st.surveyId === selectedSurveyForModal.id).length
                    : 0;
                  const canReassignFlight =
                    modalStockpileData.id === 'new' || currentFlightSiblingCount > 1;
                  const targetZoneLatestSurvey =
                    isMovingToOtherQuarryZone && canReassignFlight
                      ? currentSurveys
                          .filter(
                            (s) =>
                              s.id !== modalStockpileData.surveyId &&
                              surveyHasZone(s, effectiveZoneValue)
                          )
                          .sort((a, b) => b.surveyDate.localeCompare(a.surveyDate))[0]
                      : undefined;
                  return (
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">
                        {currentUserRole === 'admin'
                          ? 'Zona Asignada (misma cantera y cliente):'
                          : 'Zona Asignada (según vuelo):'}
                      </label>
                      <select
                        disabled={currentUserRole !== 'admin' || selectableZones.length === 0}
                        value={effectiveZoneValue}
                        onChange={(e) =>
                          setModalStockpileData({
                            ...modalStockpileData,
                            zoneId: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer disabled:opacity-60"
                      >
                        {selectableZones.length === 0 ? (
                          <option value={0}>Sin zonas asociadas a esta cantera</option>
                        ) : otherQuarryZones.length > 0 ? (
                          <>
                            {modalFlightZones.length > 1 && effectiveZoneValue === 0 && (
                              <option value={0}>Todas las zonas del vuelo</option>
                            )}
                            <optgroup label="Zonas actuales del vuelo">
                              {modalFlightZones.map((z) => (
                                <option key={z.id} value={z.id}>
                                  {z.name} ({z.code})
                                </option>
                              ))}
                            </optgroup>
                            <optgroup label="Otras zonas de la misma cantera">
                              {otherQuarryZones.map((z) => (
                                <option key={z.id} value={z.id}>
                                  {z.name} ({z.code})
                                </option>
                              ))}
                            </optgroup>
                          </>
                        ) : (
                          <>
                            {modalFlightZones.length > 1 && effectiveZoneValue === 0 && (
                              <option value={0}>Todas las zonas del vuelo</option>
                            )}
                            {selectableZones.map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.name} ({z.code})
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                      {currentUserRole === 'admin' && modalQuarry && (
                        <p className="text-[10px] text-gray-400 mt-1">
                          Ámbito permitido: <span className="text-gray-300">{modalQuarry.name}</span>
                          {modalClient ? ` · ${modalClient.name}` : ''}
                        </p>
                      )}
                      {isMovingToOtherQuarryZone && selectedZoneObj && (
                        <div className="mt-2 p-2 rounded-lg bg-cyan-500/10 border border-cyan-500/30 text-[11px] text-cyan-200 space-y-1.5">
                          <p>
                            Al guardar, el acopio pasará a <strong>{selectedZoneObj.name}</strong> y el vuelo{' '}
                            <span className="font-mono">{selectedSurveyForModal?.flightCode}</span> quedará
                            vinculado también a esta zona.
                          </p>
                          {targetZoneLatestSurvey && (
                            <button
                              type="button"
                              onClick={() =>
                                setModalStockpileData({
                                  ...modalStockpileData,
                                  surveyId: targetZoneLatestSurvey.id,
                                  zoneId: selectedZoneObj.id,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 rounded bg-cyan-500/20 hover:bg-cyan-500/30 border border-cyan-400/40 text-cyan-100 font-medium cursor-pointer transition"
                            >
                              O mover al vuelo {targetZoneLatestSurvey.flightCode} (
                              {formatDateEu(targetZoneLatestSurvey.surveyDate)})
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })()}

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Nombre del Acopio:</label>
                  <input
                    type="text"
                    required
                    disabled={currentUserRole !== 'admin'}
                    value={modalStockpileData.zoneName}
                    onChange={(e) => setModalStockpileData({ ...modalStockpileData, zoneName: e.target.value })}
                    placeholder="Ej. Pila Grava 12/20 Sector Norte"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Código Acopio:</label>
                    <input
                      type="text"
                      required
                      disabled={currentUserRole !== 'admin'}
                      value={modalStockpileData.name}
                      onChange={(e) => setModalStockpileData({ ...modalStockpileData, name: e.target.value })}
                      placeholder="Ej. ACO-105-A"
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Material:</label>
                    <input
                      type="text"
                      required
                      value={modalStockpileData.material}
                      onChange={(e) => setModalStockpileData({ ...modalStockpileData, material: e.target.value })}
                      placeholder="Ej. Caliza, Zahorra o personalizado"
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                    />
                  </div>
                </div>

                {currentUserRole === 'admin' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Tipo de Acopio:</label>
                      <select
                        value={modalStockpileData.stockpileType}
                        onChange={(e) =>
                          setModalStockpileData({
                            ...modalStockpileData,
                            stockpileType: e.target.value as Stockpile['stockpileType'],
                          })
                        }
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                      >
                        <option value="stockpile">Acopio / Pila</option>
                        <option value="bench_extraction">Extracción</option>
                        <option value="fill_dump">Vertedero</option>
                        <option value="basin">Balsa</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Cota Base (m):</label>
                      <input
                        type="number"
                        step="0.1"
                        required
                        value={modalStockpileData.baseElevationM}
                        onChange={(e) =>
                          setModalStockpileData({
                            ...modalStockpileData,
                            baseElevationM: parseFloat(e.target.value) || 0,
                          })
                        }
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-cyan-300 font-mono"
                      />
                    </div>
                  </div>
                )}

                {/* Material Density (t/m3) & Preset Selector */}
                <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 space-y-2">
                  <div className="flex items-center justify-between">
                    <label htmlFor="stockpile-density" className="text-amber-400 font-semibold">
                      Densidad del Material (t/m³):
                    </label>
                    <input
                      id="stockpile-density"
                      type="number"
                      step="0.01"
                      min="0.1"
                      max="10.0"
                      required
                      value={modalStockpileData.densidad}
                      onChange={(e) =>
                        setModalStockpileData({
                          ...modalStockpileData,
                          densidad: parseFloat(e.target.value) || 0,
                        })
                      }
                      className="w-24 bg-[#111827] border border-amber-500/50 rounded-lg px-2.5 py-1 text-right text-amber-300 font-mono font-bold outline-none focus:border-amber-400"
                    />
                  </div>
                  {(() => {
                    const surveyMatch = surveys.find((s) => s.id === Number(modalStockpileData.surveyId));
                    const surveyZoneIds = surveyMatch ? getSurveyZoneIds(surveyMatch) : [];
                    const linkedZone =
                      surveyZoneIds.length > 0
                        ? zones.find((z) => surveyZoneIds.includes(z.id))
                        : undefined;
                    const linkedQuarry = linkedZone
                      ? quarries.find((q) => q.id === linkedZone.quarryId)
                      : undefined;
                    const modalStockpileClientId =
                      linkedQuarry?.clientId ??
                      activeQuarry?.clientId ??
                      activeClient?.id ??
                      loggedClientId ??
                      null;

                    return (
                      <MaterialDensitySelector
                        clientId={modalStockpileClientId}
                        density={modalStockpileData.densidad}
                        materialName={modalStockpileData.material}
                        canUpdateMaterial={true}
                        onSelectDensity={(nextDensity, suggestedMaterial, suggestedCost) =>
                          setModalStockpileData((prev) => ({
                            ...prev,
                            densidad: nextDensity,
                            ...(suggestedMaterial ? { material: suggestedMaterial } : {}),
                            ...(suggestedCost !== undefined
                              ? { costPerTonEur: String(suggestedCost) }
                              : {}),
                          }))
                        }
                        onChangeCustomMaterial={(customMaterial) =>
                          setModalStockpileData((prev) => ({
                            ...prev,
                            material: customMaterial,
                          }))
                        }
                      />
                    );
                  })()}
                  {(() => {
                    const previewNet = (Number(modalStockpileData.relleno) || 0) - (Number(modalStockpileData.desmonte) || 0);
                    const previewDensity = Math.max(0.1, Math.min(10, Number(modalStockpileData.densidad) || 1.68));
                    const previewTons = Math.round(Math.abs(previewNet) * previewDensity * 10) / 10;
                    const rawCost = String(modalStockpileData.costPerTonEur ?? '').trim().replace(',', '.');
                    const parsedCost = rawCost === '' ? NaN : Number(rawCost);
                    const hasValidCost = rawCost !== '' && Number.isFinite(parsedCost) && parsedCost >= 0;
                    const previewTotalCost = hasValidCost
                      ? Math.round(previewTons * parsedCost * 100) / 100
                      : null;

                    return (
                      <div className="pt-2 border-t border-gray-800/80 space-y-1.5">
                        <div className="flex items-center justify-between gap-3">
                          <label htmlFor="stockpile-cost-per-ton" className="text-emerald-300 font-semibold text-xs sm:text-sm">
                            Coste del Material (€/t) <span className="text-gray-400 font-normal text-[11px]">(opcional)</span>:
                          </label>
                          <div className="flex items-center gap-1.5">
                            <input
                              id="stockpile-cost-per-ton"
                              type="number"
                              step="0.01"
                              min="0"
                              value={modalStockpileData.costPerTonEur}
                              onChange={(e) =>
                                setModalStockpileData({
                                  ...modalStockpileData,
                                  costPerTonEur: e.target.value,
                                })
                              }
                              placeholder="Opcional"
                              className="w-28 bg-[#111827] border border-emerald-500/40 rounded-lg px-2.5 py-1 text-right text-emerald-300 font-mono font-bold outline-none focus:border-emerald-400 placeholder:text-gray-500 placeholder:font-normal"
                            />
                            <span className="text-xs font-mono text-gray-400">€/t</span>
                          </div>
                        </div>
                        {previewTotalCost !== null ? (
                          <div className="flex items-center justify-between text-[11px] bg-emerald-950/35 border border-emerald-500/30 rounded-lg px-2.5 py-1.5">
                            <span className="text-gray-300">
                              Coste total estimado ({formatEsNumber(previewTons, 1)} t × {formatEsNumber(parsedCost, 2)} €/t):
                            </span>
                            <span className="font-mono font-bold text-emerald-300">
                              {formatEsNumber(previewTotalCost, 2)} €
                            </span>
                          </div>
                        ) : (
                          <p className="text-[11px] text-gray-500">
                            Si se deja vacío, el coste no aparecerá en los informes PDF.
                          </p>
                        )}
                      </div>
                    );
                  })()}
                </div>

                {currentUserRole === 'admin' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Relleno (+m³):</label>
                      <input
                        type="number"
                        step="0.1"
                        value={modalStockpileData.relleno}
                        onChange={(e) => setModalStockpileData({ ...modalStockpileData, relleno: parseFloat(e.target.value) || 0 })}
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Desmonte (-m³):</label>
                      <input
                        type="number"
                        step="0.1"
                        value={modalStockpileData.desmonte}
                        onChange={(e) => setModalStockpileData({ ...modalStockpileData, desmonte: parseFloat(e.target.value) || 0 })}
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Superficie (m²):</label>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        value={modalStockpileData.areaM2}
                        onChange={(e) => setModalStockpileData({ ...modalStockpileData, areaM2: parseFloat(e.target.value) || 0 })}
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-purple-300 font-mono disabled:opacity-60 disabled:cursor-not-allowed"
                      />
                    </div>
                  </div>
                )}

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Observaciones (opcional):</label>
                  <input
                    type="text"
                    disabled={currentUserRole !== 'admin'}
                    value={modalStockpileData.notes}
                    onChange={(e) => setModalStockpileData({ ...modalStockpileData, notes: e.target.value })}
                    placeholder="Ej. Pila principal de expedición"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white disabled:opacity-60 disabled:cursor-not-allowed"
                  />
                </div>

                {/* Fotografía del Acopio */}
                {currentUserRole === 'admin' && (() => {
                  const previewSrc =
                    pendingStockpilePhotoPreview ||
                    (modalStockpileData.photoUrl ? getAuthenticatedPhotoSrc(modalStockpileData.photoUrl) : '');
                  return (
                    <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <div className="w-14 h-14 rounded-xl bg-[#111827] border border-gray-700 flex items-center justify-center overflow-hidden shrink-0">
                          {previewSrc ? (
                            <img
                              src={previewSrc}
                              alt="Vista previa acopio"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <Camera className="w-5 h-5 text-gray-500" />
                          )}
                        </div>
                        <div className="min-w-0">
                          <div className="font-semibold text-white text-xs">Fotografía del Acopio</div>
                          <p className="text-[11px] text-gray-400 truncate">
                            {modalStockpileData.photoFileName
                              ? modalStockpileData.photoFileName
                              : 'JPG, PNG o WebP. Disponible para descarga del cliente.'}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {modalStockpileData.photoUrl && !pendingStockpilePhotoFile && modalStockpileData.id !== 'new' && (
                          <button
                            type="button"
                            onClick={() =>
                              handleDownloadStockpilePhoto({
                                id: parseInt(modalStockpileData.id, 10),
                                code: modalStockpileData.name,
                                name: modalStockpileData.zoneName,
                                photoUrl: modalStockpileData.photoUrl,
                                photoFileName: modalStockpileData.photoFileName,
                              })
                            }
                            className="px-2.5 py-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" /> Descargar
                          </button>
                        )}
                        {currentUserRole === 'admin' && (
                          <>
                            <label className="px-2.5 py-1.5 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer">
                              <Upload className="w-3.5 h-3.5" />
                              <span>{previewSrc ? 'Cambiar Foto' : 'Subir Foto'}</span>
                              <input
                                type="file"
                                accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  handleSelectModalStockpilePhoto(file);
                                }}
                              />
                            </label>
                            {previewSrc && (
                              <button
                                type="button"
                                onClick={() => {
                                  clearPendingStockpilePhoto();
                                  setModalStockpileData((prev) => ({
                                    ...prev,
                                    photoUrl: '',
                                    photoFileName: '',
                                  }));
                                }}
                                className="px-2 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-[11px] transition cursor-pointer"
                                title="Quitar fotografía"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </div>
                  );
                })()}

                {/* Live Tonnage Preview */}
                {(() => {
                  const netM3 = Math.abs((modalStockpileData.relleno || 0) - (modalStockpileData.desmonte || 0));
                  const dens = Number(modalStockpileData.densidad) || 0;
                  const calcTons = Math.round(netM3 * dens * 10) / 10;
                  return (
                    <div className="bg-cyan-950/30 border border-cyan-800/60 rounded-xl p-3 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] uppercase tracking-wider text-cyan-400 font-semibold block">
                          Tonelaje Estimado (m³ × t/m³)
                        </span>
                        <span className="code-font text-[11px] text-gray-400">
                          {formatEsNumber(netM3)} m³ × {formatEsNumber(dens, 2)} t/m³
                        </span>
                      </div>
                      <span className="code-font text-base font-extrabold text-cyan-300">
                        {formatEsNumber(calcTons, 1)} t
                      </span>
                    </div>
                  );
                })()}

                <div className="pt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      clearPendingStockpilePhoto();
                      setShowStockpileModal(false);
                    }}
                    className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white font-bold rounded-lg shadow cursor-pointer"
                  >
                    {modalStockpileData.id === 'new' ? 'Crear Acopio' : 'Guardar Cambios'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* MODAL VISTA PREVIA AMPLIADA DE FOTO DE ACOPIO */}
      {previewStockpilePhoto && (
        <Suspense fallback={null}>
          <StockpilePhotoModal
            stockpile={previewStockpilePhoto}
            onClose={() => setPreviewStockpilePhoto(null)}
            onDownload={handleDownloadStockpilePhoto}
          />
        </Suspense>
      )}

      {/* MODAL GALERÍA DE FOTOS DEL VUELO Y POR ZONA */}
      {previewFlightPhotos && (
        <Suspense fallback={null}>
          <FlightPhotosModal
            flight={previewFlightPhotos.flight}
            zones={zones}
            initialFocusZoneId={previewFlightPhotos.focusZoneId ?? null}
            isAdmin={authenticatedRole === 'admin' && currentUserRole === 'admin'}
            onClose={() => setPreviewFlightPhotos(null)}
            onEditFlight={(fl) => handleOpenEditFlight(fl)}
            onNotify={(title, message, variant) => showToast(title, message, variant)}
          />
        </Suspense>
      )}

      {/* MODAL FOTOGRAFÍA DE ZONA */}
      {previewZonePhoto && (
        <Suspense fallback={null}>
          <ZonePhotoModal
            zone={previewZonePhoto}
            quarry={quarryByIdMap.get(previewZonePhoto.quarryId) ?? null}
            isAdmin={authenticatedRole === 'admin' && currentUserRole === 'admin'}
            onClose={() => setPreviewZonePhoto(null)}
            onEditZone={(zn) => handleOpenEditZone(zn)}
            onNotify={(title, message, variant) => showToast(title, message, variant)}
          />
        </Suspense>
      )}

      {/* MODAL CREAR / EDITAR VUELO */}
      {
        showAddFlightModal && (
          <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="glass-panel w-full max-w-lg p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                <h3 className="font-bold text-white text-base flex items-center gap-2">
                  <Plane className="w-5 h-5 text-blue-500" />
                  {modalFlightData.id === 'new' ? 'Registrar Nuevo Vuelo y Acopios' : 'Editar Datos del Vuelo'}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setPendingFlightGeneralFile(null);
                    setRemoveFlightGeneralPhoto(false);
                    setPendingFlightZoneFiles({});
                    setRemovedFlightZonePhotoIds(new Set());
                    setShowAddFlightModal(false);
                  }}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <form onSubmit={handleSaveFlight} className="space-y-3 text-xs">
                {!isSingleZoneQuarry && (
                  <MultiZonePicker
                    zones={currentQuarryZones}
                    selectedZoneIds={modalFlightData.zoneIds}
                    quarries={quarries}
                    onChange={(nextZoneIds) =>
                      setModalFlightData((prev) => ({
                        ...prev,
                        zoneIds: nextZoneIds,
                        zoneId: nextZoneIds[0] || prev.zoneId,
                      }))
                    }
                  />
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Código de Misión:</label>
                    <input
                      type="text"
                      required
                      value={modalFlightData.code}
                      onChange={(e) => setModalFlightData({ ...modalFlightData, code: e.target.value })}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Fecha del Vuelo:</label>
                    <input
                      type="date"
                      required
                      value={modalFlightData.date}
                      onChange={(e) => setModalFlightData({ ...modalFlightData, date: e.target.value })}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Título / Notas de la Misión:</label>
                  <input
                    type="text"
                    required
                    value={modalFlightData.title}
                    onChange={(e) => setModalFlightData({ ...modalFlightData, title: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Modelo de Dron / Sensor:</label>
                    <input
                      type="text"
                      required
                      value={modalFlightData.droneModel}
                      onChange={(e) => setModalFlightData({ ...modalFlightData, droneModel: e.target.value })}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Operador:</label>
                    <input
                      type="text"
                      required
                      value={modalFlightData.operator}
                      onChange={(e) => setModalFlightData({ ...modalFlightData, operator: e.target.value })}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-gray-300 font-medium mb-1">Enlace Web del Vuelo (URL opcional):</label>
                  <input
                    type="text"
                    value={modalFlightData.webUrl}
                    onChange={(e) => setModalFlightData({ ...modalFlightData, webUrl: e.target.value })}
                    placeholder="https://ejemplo.com/visor-vuelo"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-cyan-300 font-mono"
                  />
                </div>

                <FlightPhotosFormSection
                  selectedZoneIds={modalFlightData.zoneIds}
                  zones={zones}
                  singleZoneQuarry={isSingleZoneQuarry}
                  generalPhotoUrl={modalFlightExistingPhotoUrl}
                  generalPhotoFileName={modalFlightExistingPhotoFileName}
                  pendingGeneralFile={pendingFlightGeneralFile}
                  removeGeneralPhoto={removeFlightGeneralPhoto}
                  onChangeGeneralFile={(file) => {
                    setPendingFlightGeneralFile(file);
                    if (file) setRemoveFlightGeneralPhoto(false);
                  }}
                  onRemoveGeneralPhoto={() => {
                    setPendingFlightGeneralFile(null);
                    setRemoveFlightGeneralPhoto(true);
                  }}
                  zonePhotos={modalFlightExistingZonePhotos}
                  pendingZoneFiles={pendingFlightZoneFiles}
                  removedZoneIds={removedFlightZonePhotoIds}
                  onChangeZoneFile={(zId, file) => {
                    setPendingFlightZoneFiles((prev) => ({ ...prev, [zId]: file }));
                    if (file) {
                      setRemovedFlightZonePhotoIds((prev) => {
                        const next = new Set(prev);
                        next.delete(zId);
                        return next;
                      });
                    }
                  }}
                  onRemoveZonePhoto={(zId) => {
                    setPendingFlightZoneFiles((prev) => {
                      const next = { ...prev };
                      delete next[zId];
                      return next;
                    });
                    setRemovedFlightZonePhotoIds((prev) => new Set(prev).add(zId));
                  }}
                  onError={(title, message) => showToast(title, message, 'error')}
                />

                {modalFlightData.id === 'new' ? (
                  <div className="space-y-2.5 bg-[#0b0f17]/80 border border-indigo-500/30 rounded-xl p-3">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-indigo-300 uppercase">
                        Acopios del Vuelo ({modalFlightStockpiles.length}) — Mínimo 1
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          setModalFlightStockpiles((prev) => [
                            ...prev,
                            {
                              name: `Acopio #${prev.length + 1}`,
                              code: `ACO-${prev.length + 1}`,
                              material: 'Grava caliza',
                              densityTonM3: 1.68,
                              fillVolumeM3: 0,
                              cutVolumeM3: 0,
                            },
                          ]);
                        }}
                        className="px-2 py-1 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Plus className="w-3 h-3" /> Añadir acopio
                      </button>
                    </div>

                    <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                      {modalFlightStockpiles.map((stItem, idx) => (
                        <div key={idx} className="bg-[#111827] border border-gray-800 rounded-lg p-2.5 space-y-2">
                          <div className="flex items-center justify-between gap-2">
                            <input
                              type="text"
                              required
                              value={stItem.name}
                              onChange={(e) => {
                                const val = e.target.value;
                                setModalFlightStockpiles((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, name: val } : it))
                                );
                              }}
                              placeholder="Nombre acopio"
                              className="flex-1 bg-[#0b0f17] border border-gray-700 rounded px-2 py-1 text-white"
                            />
                            {modalFlightStockpiles.length > 1 && (
                              <button
                                type="button"
                                onClick={() =>
                                  setModalFlightStockpiles((prev) => prev.filter((_, i) => i !== idx))
                                }
                                className="p-1 text-red-400 hover:bg-red-500/15 rounded cursor-pointer"
                                title="Quitar acopio"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                          <div>
                            <input
                              type="text"
                              required
                              value={stItem.material}
                              onChange={(e) => {
                                const val = e.target.value;
                                setModalFlightStockpiles((prev) =>
                                  prev.map((it, i) => (i === idx ? { ...it, material: val } : it))
                                );
                              }}
                              placeholder="Material"
                              className="w-full bg-[#0b0f17] border border-gray-700 rounded px-2 py-1 text-white"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ) : null}

                <div className="pt-3 flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setPendingFlightGeneralFile(null);
                      setRemoveFlightGeneralPhoto(false);
                      setPendingFlightZoneFiles({});
                      setRemovedFlightZonePhotoIds(new Set());
                      setShowAddFlightModal(false);
                    }}
                    className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg shadow cursor-pointer"
                  >
                    {modalFlightData.id === 'new' ? 'Crear Vuelo' : 'Guardar Cambios'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )
      }

      {/* MODAL SUBIDA ENTREGABLES */}
      {
        showUploadDeliverableModal && (() => {
          const selectedUploadQuarry =
            quarries.find((q) => q.id === Number(modalUploadData.quarryId)) ||
            activeQuarry ||
            scopedQuarries[0];
          const selectedUploadClient = clients.find(
            (c) => c.id === selectedUploadQuarry?.clientId
          ) || activeClient;
          const uploadClientCode = selectedUploadClient?.code || 'C000';
          const uploadClientName = selectedUploadClient?.name || 'Cliente General';
          const uploadClientFolder = buildClientFolderName(
            uploadClientCode,
            uploadClientName,
            selectedUploadClient?.id
          );
          const uploadQuarryZoneIds = new Set(
            zones.filter((z) => z.quarryId === selectedUploadQuarry?.id).map((z) => z.id)
          );
          const uploadSurveysForQuarry = surveys.filter((s) => surveyIntersectsZones(s, uploadQuarryZoneIds));
          const selectedFlight = uploadSurveysForQuarry.find((s) => s.id === Number(modalUploadData.surveyId));
          const uploadFlightFolder = selectedFlight
            ? buildFlightSubFolderName(selectedFlight.flightCode, selectedFlight.notes)
            : buildFlightSubFolderName('GENERAL', 'Vuelo');

          return (
            <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
              <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
                <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                  <h3 className="font-bold text-white text-base flex items-center gap-2">
                    <Upload className="w-5 h-5 text-blue-400" />
                    Subir Entregable Compartido
                  </h3>
                  <button
                    type="button"
                    onClick={() => setShowUploadDeliverableModal(false)}
                    className="text-gray-400 hover:text-white cursor-pointer"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <form onSubmit={handleSaveUploadDeliverable} className="space-y-3 text-xs">
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">
                      Seleccionar Archivo del Equipo:
                    </label>
                    <label className="flex flex-col items-center justify-center gap-1.5 w-full border border-dashed border-blue-500/50 hover:border-blue-400 bg-[#0b0f17] rounded-xl p-4 cursor-pointer transition text-center">
                      <Upload className="w-5 h-5 text-blue-400" />
                      <span className="text-gray-200 font-semibold">
                        {selectedUploadFile ? selectedUploadFile.name : 'Haz clic para elegir archivo (OBJ/MTL, GLB, PLY, STL, LAS, XYZ, TIF/TFW, PNG, JPG, DXF, PDF)'}
                      </span>
                      <span className="text-[10px] text-gray-400">
                        {selectedUploadFile
                          ? `Tamaño detectado: ${modalUploadData.fileSize}`
                          : 'Se guardará físicamente en el servidor para compartir'}
                      </span>
                      <input
                        type="file"
                        className="hidden"
                        onChange={(e) => handleSelectUploadFile(e.target.files?.[0] || null)}
                      />
                    </label>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Explotación:</label>
                      <select
                        required
                        value={selectedUploadQuarry?.id || ''}
                        onChange={(e) => {
                          const qId = parseInt(e.target.value, 10) || 0;
                          const zIds = new Set(zones.filter((z) => z.quarryId === qId).map((z) => z.id));
                          const firstFlight = surveys.find((s) => surveyIntersectsZones(s, zIds));
                          setModalUploadData((prev) => ({
                            ...prev,
                            quarryId: qId,
                            surveyId: firstFlight?.id || 0,
                          }));
                        }}
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                      >
                        {scopedQuarries.map((q) => (
                          <option key={q.id} value={q.id}>
                            {q.name}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="block text-gray-300 font-medium mb-1">Vuelo Asociado:</label>
                      <select
                        value={modalUploadData.surveyId || ''}
                        onChange={(e) =>
                          setModalUploadData({
                            ...modalUploadData,
                            surveyId: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                      >
                        <option value="">General (sin vuelo específico)</option>
                        {uploadSurveysForQuarry.map((s) => (
                          <option key={s.id} value={s.id}>
                            {s.flightCode} - {s.notes || 'Misión'} ({formatDateEu(s.surveyDate)})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Tipo de Archivo:</label>
                    <select
                      value={modalUploadData.category}
                      onChange={(e) => setModalUploadData({ ...modalUploadData, category: e.target.value })}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                    >
                      <option value="pdf_report">Informe Volumétrico (PDF)</option>
                      <option value="mesh_obj">Modelo / Malla 3D (OBJ, GLB, GLTF, STL)</option>
                      <option value="pointcloud_las">Nube de Puntos 3D (LAS, PLY, XYZ, PCD, CSV)</option>
                      <option value="orthophoto">Ortomosaico 2D/3D (GeoTIFF, PNG, JPG)</option>
                      <option value="contour_dxf">Curvas de Nivel (DXF — Visores 3D y 2D)</option>
                    </select>
                    {modalUploadData.category === 'contour_dxf' && (
                      <p className="mt-1.5 text-[11px] text-amber-300/95 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                        Con subir un único <span className="font-mono font-semibold">.DXF</span> aquí (en formato ASCII) se cargará automáticamente tanto sobre el modelo 3D como sobre la ortofoto 2D.
                      </p>
                    )}
                  </div>

                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Título del Entregable:</label>
                    <input
                      type="text"
                      required
                      value={modalUploadData.title}
                      onChange={(e) => setModalUploadData({ ...modalUploadData, title: e.target.value })}
                      placeholder="Ej: Informe Técnico Visado Noviembre 2026"
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                    />
                  </div>

                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Nombre del Archivo en Servidor:</label>
                    <input
                      type="text"
                      required
                      value={modalUploadData.fileName}
                      onChange={(e) => setModalUploadData({ ...modalUploadData, fileName: e.target.value })}
                      placeholder="archivo_entregable.pdf"
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                    />
                  </div>

                  <div className="p-3 bg-[#0b0f17]/60 rounded-lg border border-gray-800 text-[11px] text-gray-400 space-y-1">
                    <div>
                      <strong>Cliente Propietario:</strong>{' '}
                      <span className="text-cyan-300 font-mono font-semibold">{uploadClientCode}</span>{' '}
                      <span className="text-white font-semibold">— {uploadClientName}</span>
                    </div>
                    {uploadFlightFolder && (
                      <div>
                        <strong>Subcarpeta del Vuelo:</strong>{' '}
                        <span className="text-cyan-300 font-mono text-[10px] font-semibold">{uploadFlightFolder}</span>
                      </div>
                    )}
                    <div>
                      <strong>Ruta en Directorio Raíz (Linux):</strong>{' '}
                      <span className="text-emerald-400 font-mono text-[10px] break-all">
                        storage/{uploadClientFolder}/{uploadFlightFolder ? `${uploadFlightFolder}/` : ''}{modalUploadData.fileName || '<archivo>'}
                      </span>
                    </div>
                  </div>

                  {uploadStage === 'verified' && verifiedUploadNotice ? (
                    <div className="space-y-4 text-xs">
                      <div
                        role="status"
                        className="p-4 bg-emerald-950/45 border border-emerald-500/60 rounded-xl space-y-2.5"
                      >
                        <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
                          <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0" />
                          <span>
                            {verifiedUploadNotice.overwritten
                              ? 'Archivo sobrescrito, subido y verificado'
                              : '¡Archivo subido y verificado correctamente!'}
                          </span>
                        </div>
                        <p className="text-gray-200 leading-relaxed">
                          Se ha comprobado en el servidor que el archivo existe físicamente en disco y ya está disponible para descargar y compartir.
                        </p>
                        <div className="bg-[#0b0f17]/80 border border-emerald-500/30 rounded-lg p-3 space-y-1 text-[11px]">
                          <div>
                            <strong className="text-gray-400">Archivo:</strong>{' '}
                            <span className="text-white font-semibold">{verifiedUploadNotice.fileName}</span>
                          </div>
                          <div>
                            <strong className="text-gray-400">Tamaño verificado:</strong>{' '}
                            <span className="text-cyan-300 font-mono">
                              {verifiedUploadNotice.fileSize}
                              {verifiedUploadNotice.bytesStored > 0
                                ? ` (${formatEsInt(verifiedUploadNotice.bytesStored)} bytes)`
                                : ''}
                            </span>
                          </div>
                          <div>
                            <strong className="text-gray-400">Ruta en servidor:</strong>{' '}
                            <span className="text-emerald-400 font-mono break-all">
                              {verifiedUploadNotice.relativePath}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="pt-1 flex flex-wrap justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUploadFile(null);
                            setUploadProgress(0);
                            setUploadStage('idle');
                            setUploadErrorMessage('');
                            setModalUploadData((prev) => ({
                              ...prev,
                              fileName: '',
                              title: '',
                              fileSize: '',
                            }));
                          }}
                          className="px-3.5 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 font-semibold rounded-lg border border-gray-700 cursor-pointer"
                        >
                          Subir otro archivo
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowUploadDeliverableModal(false);
                            setSelectedUploadFile(null);
                            setUploadStage('idle');
                            setActiveTab('tab-downloads');
                          }}
                          className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg shadow cursor-pointer"
                        >
                          Aceptar y Ver Entregables
                        </button>
                      </div>
                    </div>
                  ) : (
                    <>
                  {uploadConflictInfo?.exists && (
                    <div
                      role="alert"
                      className="p-3 bg-amber-950/40 border border-amber-500/50 rounded-xl flex items-start gap-2.5 text-[11px] text-amber-200"
                    >
                      <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-bold text-amber-300">
                          Aviso: archivo existente en el directorio del cliente
                        </p>
                        <p className="text-amber-200/90">
                          Ya existe <span className="font-mono font-semibold">{uploadConflictInfo.fileName}</span> en{' '}
                          <span className="font-mono">{uploadConflictInfo.relativePath}</span>. Si continúas, se pedirá confirmación para <strong>sobrescribirlo</strong> (o cambia el nombre arriba).
                        </p>
                      </div>
                    </div>
                  )}

                  {(uploadStage === 'uploading' || uploadStage === 'verifying') && (
                    <div className="p-3 bg-blue-950/35 border border-blue-500/40 rounded-xl space-y-2 text-[11px]">
                      <div className="flex items-center justify-between font-semibold">
                        <span className="text-blue-300">
                          {uploadStage === 'verifying'
                            ? 'Verificando archivo en el servidor...'
                            : 'Subiendo archivo al servidor...'}
                        </span>
                        <span className="font-mono text-cyan-300">{uploadProgress}%</span>
                      </div>
                      <div className="w-full h-2 bg-[#0b0f17] rounded-full overflow-hidden border border-gray-800">
                        <div
                          className={`h-full transition-all duration-200 ${
                            uploadStage === 'verifying' ? 'bg-emerald-500' : 'bg-blue-500'
                          }`}
                          style={{ width: `${uploadProgress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {uploadStage === 'error' && uploadErrorMessage && (
                    <div
                      role="alert"
                      className="p-3 bg-red-950/50 border border-red-500/60 rounded-xl flex items-start gap-2.5 text-[11px] text-red-200"
                    >
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <div className="space-y-0.5">
                        <p className="font-bold text-red-300">No se pudo completar la subida</p>
                        <p>{uploadErrorMessage}</p>
                      </div>
                    </div>
                  )}

                  <div className="pt-3 flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowUploadDeliverableModal(false)}
                      disabled={isUploadingDeliverable}
                      className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer disabled:opacity-50"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={isUploadingDeliverable || !selectedUploadFile}
                      className={`px-4 py-2 text-white font-bold rounded-lg shadow cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${uploadConflictInfo?.exists
                        ? 'bg-amber-600 hover:bg-amber-500'
                        : 'bg-blue-600 hover:bg-blue-500'
                        }`}
                    >
                      {uploadStage === 'verifying'
                        ? 'Verificando en servidor...'
                        : isUploadingDeliverable
                          ? `Subiendo (${uploadProgress}%)...`
                          : uploadConflictInfo?.exists
                            ? 'Subir (Sobrescribir)'
                            : 'Subir y Guardar'}
                    </button>
                  </div>
                    </>
                  )}
                </form>
              </div>
            </div>
          );
        })()
      }

      <ConfirmDialog
        open={confirmDialog.open}
        title={confirmDialog.title}
        message={confirmDialog.message}
        details={confirmDialog.details}
        confirmLabel={confirmDialog.confirmLabel}
        variant={confirmDialog.variant}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, open: false }))}
      />

      {showWorkspaceCsvModal && (
        <Suspense fallback={null}>
          <CsvImportModal
            open={showWorkspaceCsvModal}
            initialMode={workspaceCsvMode}
            clients={clients}
            quarries={quarries}
            zones={zones}
            surveys={surveys}
            stockpiles={stockpiles}
            defaultClientId={activeClient?.id ?? 'auto'}
            onClose={() => setShowWorkspaceCsvModal(false)}
            onSuccess={async (title, message) => {
              await fetchData();
              showToast(title, message);
            }}
          />
        </Suspense>
      )}

      {showPdfMeasurementsModal && (
        <Suspense fallback={null}>
          <PdfMeasurementsImportModal
            open={showPdfMeasurementsModal}
            clients={clients}
            quarries={quarries}
            zones={zones}
            surveys={surveys}
            stockpiles={stockpiles}
            defaultClientId={activeClient?.id}
            defaultSurveyId={activeFlight?.id}
            defaultZoneId={
              selectedZoneFilterIds.length === 1
                ? selectedZoneFilterIds[0]
                : activeZone?.id
            }
            onClose={() => setShowPdfMeasurementsModal(false)}
            onSuccess={async (title, message) => {
              await fetchData();
              showToast(title, message);
            }}
          />
        </Suspense>
      )}
      {showTrialNoticeModal && isLoggedIn && authenticatedRole === 'client' && (
        <div
          className="fixed inset-0 z-[120] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="trial-notice-title"
        >
          <div
            className={`w-full max-w-lg rounded-2xl border shadow-2xl overflow-hidden ${
              theme === 'light'
                ? 'bg-white border-amber-300 text-slate-900'
                : 'bg-[#111827] border-amber-500/45 text-gray-100'
            }`}
          >
            <div className="bg-gradient-to-r from-amber-500/20 via-amber-500/10 to-transparent border-b border-amber-500/25 px-5 py-4 flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center shrink-0">
                  <Clock className="w-5 h-5 text-amber-400" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="trial-notice-title"
                    className={`text-base sm:text-lg font-bold leading-tight ${
                      theme === 'light' ? 'text-slate-900' : 'text-white'
                    }`}
                  >
                    Aviso de Versión de Prueba
                  </h2>
                  {trialNoticeClient?.name && (
                    <p className="text-xs font-medium text-amber-400 truncate mt-0.5">
                      {trialNoticeClient.name}
                    </p>
                  )}
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowTrialNoticeModal(false)}
                aria-label="Cerrar aviso"
                className={`p-1.5 rounded-lg transition cursor-pointer shrink-0 ${
                  theme === 'light'
                    ? 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'
                    : 'text-gray-400 hover:text-white hover:bg-gray-800'
                }`}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 sm:p-6 space-y-4 text-sm leading-relaxed">
              <p className={theme === 'light' ? 'text-slate-700' : 'text-gray-200'}>
                Le informamos que este acceso corresponde a una{' '}
                <strong className="text-amber-400 font-semibold">versión de prueba</strong>{' '}
                {trialNoticeTokenInfo?.hasToken ? (
                  <>
                    habilitada con un periodo de activación de{' '}
                    <strong className="text-amber-400 font-semibold">
                      {trialNoticeTokenInfo.periodSummary}
                    </strong>
                    .
                  </>
                ) : (
                  <>
                    habilitada por un{' '}
                    <strong className="text-amber-400 font-semibold">periodo de 1 mes</strong>.
                  </>
                )}
              </p>

              {trialNoticeTokenInfo && (
                <div
                  className={`rounded-xl border p-4 space-y-3 ${
                    trialNoticeTokenInfo.isExpired
                      ? theme === 'light'
                        ? 'bg-red-50 border-red-200'
                        : 'bg-red-950/30 border-red-500/40'
                      : theme === 'light'
                        ? 'bg-slate-50 border-slate-200'
                        : 'bg-[#0b0f17] border-gray-800'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="space-y-0.5 min-w-0">
                      <div
                        className={`text-[11px] font-semibold uppercase tracking-wider ${
                          theme === 'light' ? 'text-slate-500' : 'text-gray-400'
                        }`}
                      >
                        Periodo de activación del token
                      </div>
                      <div
                        className={`text-sm font-bold ${
                          theme === 'light' ? 'text-slate-900' : 'text-white'
                        }`}
                      >
                        {trialNoticeTokenInfo.periodSummary}
                      </div>
                      <div
                        className={`text-xs ${
                          theme === 'light' ? 'text-slate-600' : 'text-gray-400'
                        }`}
                      >
                        {trialNoticeTokenInfo.dateRangeLabel}
                      </div>
                    </div>

                    <div
                      className={`px-3 py-1.5 rounded-lg border text-xs font-bold shrink-0 text-right ${
                        trialNoticeTokenInfo.isExpired
                          ? theme === 'light'
                            ? 'bg-red-100 text-red-700 border-red-300'
                            : 'bg-red-500/15 text-red-400 border-red-500/35'
                          : trialNoticeTokenInfo.isUnlimited
                            ? theme === 'light'
                              ? 'bg-emerald-100 text-emerald-700 border-emerald-300'
                              : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/35'
                            : !trialNoticeTokenInfo.hasToken
                              ? theme === 'light'
                                ? 'bg-slate-200/70 text-slate-700 border-slate-300'
                                : 'bg-gray-800 text-gray-300 border-gray-700'
                              : trialNoticeTokenInfo.remainingDaysCount !== null &&
                                  trialNoticeTokenInfo.remainingDaysCount <= 5
                                ? theme === 'light'
                                  ? 'bg-amber-100 text-amber-800 border-amber-300'
                                  : 'bg-amber-500/15 text-amber-400 border-amber-500/40'
                                : theme === 'light'
                                  ? 'bg-cyan-100 text-cyan-800 border-cyan-300'
                                  : 'bg-cyan-500/15 text-cyan-400 border-cyan-500/35'
                      }`}
                    >
                      {trialNoticeTokenInfo.remainingLabel}
                    </div>
                  </div>

                  {trialNoticeTokenInfo.progressPct !== null && (
                    <div className="space-y-1">
                      <div
                        className={`h-2 w-full rounded-full overflow-hidden ${
                          theme === 'light' ? 'bg-slate-200' : 'bg-gray-800'
                        }`}
                      >
                        <div
                          className={`h-full rounded-full transition-all ${
                            trialNoticeTokenInfo.isExpired
                              ? 'bg-red-500'
                              : trialNoticeTokenInfo.isUnlimited
                                ? 'bg-emerald-500'
                                : trialNoticeTokenInfo.remainingDaysCount !== null &&
                                    trialNoticeTokenInfo.remainingDaysCount <= 5
                                  ? 'bg-amber-400'
                                  : 'bg-cyan-400'
                          }`}
                          style={{ width: `${trialNoticeTokenInfo.progressPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              )}

              <p className={theme === 'light' ? 'text-slate-600' : 'text-gray-300'}>
                Si desea seguir utilizando la plataforma durante más tiempo o ampliar el periodo de acceso, por favor póngase en contacto con nuestro equipo en:
              </p>

              <a
                href="mailto:admin@ingeodron.es?subject=Ampliaci%C3%B3n%20de%20versi%C3%B3n%20de%20prueba%20INGEODRON"
                className={`flex items-center justify-between gap-3 px-4 py-3 rounded-xl border transition ${
                  theme === 'light'
                    ? 'bg-amber-50 border-amber-300 text-amber-900 hover:bg-amber-100'
                    : 'bg-[#0b0f17] border-amber-500/35 text-amber-300 hover:border-amber-400 hover:bg-amber-500/10'
                }`}
              >
                <span className="inline-flex items-center gap-2.5 font-semibold break-all">
                  <Mail className="w-4 h-4 shrink-0 text-amber-400" />
                  admin@ingeodron.es
                </span>
                <span className="text-xs font-medium opacity-80 shrink-0">Enviar correo</span>
              </a>
            </div>

            <div
              className={`px-5 py-4 border-t flex justify-end ${
                theme === 'light'
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-[#0b0f17]/70 border-gray-800'
              }`}
            >
              <button
                type="button"
                onClick={() => setShowTrialNoticeModal(false)}
                className="w-full sm:w-auto px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl shadow transition cursor-pointer"
              >
                Entendido, continuar
              </button>
            </div>
          </div>
        </div>
      )}

      {copyStockpilesModal.open && (
        <Suspense fallback={null}>
          <CopyStockpilesModal
            isOpen={copyStockpilesModal.open}
            onClose={() => setCopyStockpilesModal({ open: false })}
            clients={clients}
            quarries={quarries}
            zones={zones}
            surveys={surveys}
            stockpiles={stockpiles}
            initialClientId={copyStockpilesModal.clientId}
            initialZoneId={copyStockpilesModal.zoneId}
            initialSourceSurveyId={copyStockpilesModal.sourceSurveyId}
            initialStockpileId={copyStockpilesModal.stockpileId}
            onCopied={async ({ copied, sourceSurvey, targetSurvey, zone }) => {
              await fetchData();
              showToast(
                'Acopios Copiados',
                `Se copiaron ${copied.length} ${copied.length === 1 ? 'acopio' : 'acopios'} de ${sourceSurvey.flightCode} a ${targetSurvey.flightCode} (${zone.name}) con desmonte y terraplén a 0 m³.`
              );
            }}
          />
        </Suspense>
      )}

      {/* FIXED MOBILE BOTTOM NAVIGATION BAR (< md) */}
      <nav
        aria-label="Navegación principal móvil"
        className="mobile-bottom-nav md:hidden fixed bottom-0 inset-x-0 z-40 border-t border-slate-600/70 backdrop-blur-md pb-safe shadow-[0_-6px_22px_rgba(0,0,0,0.45)]"
      >
        <div className="grid auto-cols-fr grid-flow-col items-stretch gap-1.5 px-1.5 py-1.5">
          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              setActiveTab('tab-flights');
            }}
            className={`mobile-nav-btn min-h-[48px] py-1 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] transition active:scale-[0.96] cursor-pointer ${
              activeTab === 'tab-flights'
                ? 'mobile-nav-btn-active mobile-nav-btn-active-cyan font-bold text-white'
                : 'mobile-nav-btn-idle font-semibold text-white'
            }`}
          >
            <Plane className="w-4 h-4 shrink-0 mobile-nav-icon mobile-nav-icon-sky" strokeWidth={2.3} />
            <span className="truncate max-w-full">Vuelos</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              setActiveTab('tab-dashboard');
            }}
            className={`mobile-nav-btn min-h-[48px] py-1 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] transition active:scale-[0.96] cursor-pointer ${
              activeTab === 'tab-dashboard'
                ? 'mobile-nav-btn-active mobile-nav-btn-active-cyan font-bold text-white'
                : 'mobile-nav-btn-idle font-semibold text-white'
            }`}
          >
            <CubesIcon className="w-4 h-4 shrink-0 mobile-nav-icon mobile-nav-icon-violet" />
            <span className="truncate max-w-full">Acopios</span>
          </button>

          {canAccessViewer3d && (
            <button
              type="button"
              onClick={() => {
                setMobileMoreOpen(false);
                setActiveTab('tab-viewer3d');
              }}
              className={`mobile-nav-btn min-h-[48px] py-1 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] transition active:scale-[0.96] cursor-pointer ${
                activeTab === 'tab-viewer3d'
                  ? 'mobile-nav-btn-active mobile-nav-btn-active-cyan font-bold text-white'
                  : 'mobile-nav-btn-idle font-semibold text-white'
              }`}
            >
              <Box className="w-4 h-4 shrink-0 mobile-nav-icon mobile-nav-icon-cyan" strokeWidth={2.3} />
              <span className="truncate max-w-full">3D</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              setMobileMoreOpen(false);
              setActiveTab('tab-downloads');
            }}
            className={`mobile-nav-btn min-h-[48px] py-1 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] transition active:scale-[0.96] cursor-pointer ${
              activeTab === 'tab-downloads'
                ? 'mobile-nav-btn-active mobile-nav-btn-active-cyan font-bold text-white'
                : 'mobile-nav-btn-idle font-semibold text-white'
            }`}
          >
            <Download className="w-4 h-4 shrink-0 mobile-nav-icon mobile-nav-icon-rose" strokeWidth={2.3} />
            <span className="truncate max-w-full">Archivos</span>
          </button>

          {authenticatedRole === 'admin' ? (
            <button
              type="button"
              onClick={() => setMobileMoreOpen((prev) => !prev)}
              className={`mobile-nav-btn min-h-[48px] py-1 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] transition active:scale-[0.96] cursor-pointer ${
                mobileMoreOpen ||
                activeTab === 'tab-web-viewer' ||
                activeTab === 'tab-clients-admin' ||
                activeTab === 'tab-settings'
                  ? 'mobile-nav-btn-active mobile-nav-btn-active-cyan font-bold text-white'
                  : 'mobile-nav-btn-idle font-semibold text-white'
              }`}
              aria-expanded={mobileMoreOpen}
            >
              <MoreHorizontal className="w-4 h-4 shrink-0 mobile-nav-icon mobile-nav-icon-amber" strokeWidth={2.5} />
              <span className="truncate max-w-full">Más</span>
            </button>
          ) : (
            canAccessWebViewer && (
              <button
                type="button"
                onClick={() => {
                  setMobileMoreOpen(false);
                  setActiveTab('tab-web-viewer');
                }}
                className={`mobile-nav-btn min-h-[48px] py-1 px-1 rounded-xl border flex flex-col items-center justify-center gap-0.5 text-[10px] transition active:scale-[0.96] cursor-pointer ${
                  activeTab === 'tab-web-viewer'
                    ? 'mobile-nav-btn-active mobile-nav-btn-active-cyan font-bold text-white'
                    : 'mobile-nav-btn-idle font-semibold text-white'
                }`}
              >
                <Globe className="w-4 h-4 shrink-0 mobile-nav-icon mobile-nav-icon-cyan" strokeWidth={2.3} />
                <span className="truncate max-w-full">Web</span>
              </button>
            )
          )}
        </div>
      </nav>

      {/* MODAL: CONFIGURACIÓN DE REPORTE PDF (tipo, inclusión de densidades/costes y selección de zonas) */}
      {showPdfZoneScopeModal && tableFilteredZones.length > 0 && (() => {
        const hasMultipleZonesInModal = tableFilteredZones.length > 1;
        const effectiveSingleZoneId = tableFilteredZones.some((z) => z.id === pdfSingleZoneId)
          ? pdfSingleZoneId
          : tableFilteredZones[0].id;
        const selectedZonesForPreview =
          hasMultipleZonesInModal && pdfZoneScopeMode === 'single'
            ? tableFilteredZones.filter((z) => z.id === effectiveSingleZoneId)
            : tableFilteredZones;
        const previewZoneIds = new Set(selectedZonesForPreview.map((z) => z.id));
        const previewSurveys = tableFilteredSurveys.filter((s) =>
          surveyIntersectsZones(s, previewZoneIds)
        );
        const previewSurveyIds = new Set(previewSurveys.map((s) => s.id));
        const previewStockpiles = tableFilteredStockpiles.filter((st) => {
          if (!previewSurveyIds.has(st.surveyId)) return false;
          const parentSurvey = currentSurveyByIdMap.get(st.surveyId);
          return stockpileMatchesZoneIds(st, parentSurvey, previewZoneIds);
        });
        const previewHasCosts = previewStockpiles.some(
          (st) =>
            typeof st.costPerTonEur === 'number' &&
            Number.isFinite(st.costPerTonEur) &&
            st.costPerTonEur > 0
        );

        return (
          <div
            className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
            onClick={() => setShowPdfZoneScopeModal(false)}
          >
            <div
              className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[90dvh] overflow-y-auto"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                <h3 className="font-bold text-white text-base flex items-center gap-2">
                  {pdfReportType === 'photographic' ? (
                    <Camera className="w-5 h-5 text-amber-400 shrink-0" />
                  ) : pdfReportType === 'simple' ? (
                    <FileText className="w-5 h-5 text-emerald-400 shrink-0" />
                  ) : (
                    <FileText className="w-5 h-5 text-blue-400 shrink-0" />
                  )}
                  <span>Configurar Reporte PDF</span>
                </h3>
                <button
                  type="button"
                  onClick={() => setShowPdfZoneScopeModal(false)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                  aria-label="Cerrar configurador de reporte PDF"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <span className="text-[11px] text-gray-400 block mb-1.5">Tipo de informe PDF:</span>
                  <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Modalidad del informe PDF">
                    <button
                      type="button"
                      onClick={() => setPdfReportType('simple')}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1 ${
                        pdfReportType === 'simple'
                          ? 'bg-emerald-600/20 border-emerald-500 text-white'
                          : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600 hover:text-white'
                      }`}
                      title="Misma plantilla sin el capítulo de Resumen Individual por Vuelo, Zona y Acopio"
                    >
                      <FileText className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      Simple
                    </button>
                    <button
                      type="button"
                      onClick={() => setPdfReportType('standard')}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1 ${
                        pdfReportType === 'standard'
                          ? 'bg-blue-600/20 border-blue-500 text-white'
                          : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600 hover:text-white'
                      }`}
                    >
                      <FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                      Estándar
                    </button>
                    <button
                      type="button"
                      onClick={() => setPdfReportType('photographic')}
                      className={`px-2 py-1.5 rounded-lg border text-[11px] font-semibold transition cursor-pointer flex items-center justify-center gap-1 ${
                        pdfReportType === 'photographic'
                          ? 'bg-amber-600/20 border-amber-500 text-white'
                          : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600 hover:text-white'
                      }`}
                    >
                      <Camera className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                      Fotográfico
                    </button>
                  </div>
                </div>

                {/* Optional data inclusion checkboxes (Densities & Costs) */}
                <div>
                  <span className="text-[11px] text-gray-400 block mb-1.5">
                    Datos a incluir en el informe seleccionado:
                  </span>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={pdfIncludeDensity}
                      onClick={() => setPdfIncludeDensity((v) => !v)}
                      className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center gap-2.5 ${
                        pdfIncludeDensity
                          ? 'bg-amber-500/15 border-amber-500/80 text-white'
                          : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                          pdfIncludeDensity
                            ? 'bg-amber-500 border-amber-400 text-slate-950'
                            : 'border-gray-600 bg-transparent'
                        }`}
                      >
                        {pdfIncludeDensity && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[11px] leading-tight">
                          Incluir densidades
                        </div>
                        <div className="text-[10px] text-gray-400 leading-tight mt-0.5">
                          Columna y valores (t/m³)
                        </div>
                      </div>
                    </button>

                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={pdfIncludeCosts}
                      onClick={() => setPdfIncludeCosts((v) => !v)}
                      className={`px-3 py-2 rounded-xl border text-left transition cursor-pointer flex items-center gap-2.5 ${
                        pdfIncludeCosts
                          ? 'bg-emerald-500/15 border-emerald-500/80 text-white'
                          : 'bg-[#0b0f17] border-gray-800 text-gray-400 hover:border-gray-600'
                      }`}
                    >
                      <span
                        className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                          pdfIncludeCosts
                            ? 'bg-emerald-500 border-emerald-400 text-slate-950'
                            : 'border-gray-600 bg-transparent'
                        }`}
                      >
                        {pdfIncludeCosts && <Check className="w-3 h-3 stroke-[3]" />}
                      </span>
                      <div className="min-w-0">
                        <div className="font-semibold text-[11px] leading-tight">
                          Incluir costes
                        </div>
                        <div className="text-[10px] text-gray-400 leading-tight mt-0.5">
                          {previewHasCosts ? 'Unitarios (€/t) y totales (€)' : 'Sin costes asignados'}
                        </div>
                      </div>
                    </button>
                  </div>
                </div>

                {hasMultipleZonesInModal ? (
                  <>
                    <p className="text-gray-300 leading-relaxed">
                      Esta explotación dispone de <strong>{tableFilteredZones.length} zonas</strong>. Elige si deseas generar el informe PDF con todas las zonas o únicamente con una zona concreta:
                    </p>

                    {/* Option 1: All zones */}
                    <button
                      type="button"
                      onClick={() => setPdfZoneScopeMode('all')}
                      className={`w-full p-3 rounded-xl border text-left transition cursor-pointer flex items-start gap-3 ${
                        pdfZoneScopeMode === 'all'
                          ? 'bg-cyan-600/15 border-cyan-500 text-white'
                          : 'bg-[#0b0f17] border-gray-800 text-gray-300 hover:border-gray-600'
                      }`}
                    >
                      <span
                        className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                          pdfZoneScopeMode === 'all'
                            ? 'border-cyan-400 bg-cyan-500/20'
                            : 'border-gray-600'
                        }`}
                      >
                        {pdfZoneScopeMode === 'all' && (
                          <span className="w-2 h-2 rounded-full bg-cyan-400" />
                        )}
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-white flex items-center justify-between gap-2">
                          <span>Todas las zonas ({tableFilteredZones.length})</span>
                          <span className="text-[11px] font-mono text-cyan-300">
                            {tableFilteredStockpiles.length} acopios
                          </span>
                        </div>
                        <p className="text-[11px] text-gray-400 mt-0.5">
                          Incluye todas las zonas visibles, sus tablas de acopios y gráficas en un único PDF.
                        </p>
                      </div>
                    </button>

                    {/* Option 2: Single zone */}
                    <div
                      className={`rounded-xl border transition ${
                        pdfZoneScopeMode === 'single'
                          ? 'bg-blue-600/10 border-blue-500'
                          : 'bg-[#0b0f17] border-gray-800 hover:border-gray-600'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setPdfZoneScopeMode('single');
                          setPdfSingleZoneId(effectiveSingleZoneId);
                        }}
                        className="w-full p-3 text-left cursor-pointer flex items-start gap-3"
                      >
                        <span
                          className={`mt-0.5 w-4 h-4 rounded-full border flex items-center justify-center shrink-0 ${
                            pdfZoneScopeMode === 'single'
                              ? 'border-blue-400 bg-blue-500/20'
                              : 'border-gray-600'
                          }`}
                        >
                          {pdfZoneScopeMode === 'single' && (
                            <span className="w-2 h-2 rounded-full bg-blue-400" />
                          )}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-white">Solo una zona</div>
                          <p className="text-[11px] text-gray-400 mt-0.5">
                            Genera el informe PDF centrado exclusivamente en la zona seleccionada.
                          </p>
                        </div>
                      </button>

                      {pdfZoneScopeMode === 'single' && (
                        <div className="px-3 pb-3 pt-1 space-y-1.5 border-t border-blue-500/20">
                          {tableFilteredZones.map((z) => {
                            const zIdSet = new Set([z.id]);
                            const zSurveys = tableFilteredSurveys.filter((s) =>
                              surveyIntersectsZones(s, zIdSet)
                            );
                            const zSurveyIds = new Set(zSurveys.map((s) => s.id));
                            const zStockpilesCount = tableFilteredStockpiles.filter((st) => {
                              if (!zSurveyIds.has(st.surveyId)) return false;
                              const parentSurvey = currentSurveyByIdMap.get(st.surveyId);
                              return stockpileMatchesZoneIds(st, parentSurvey, zIdSet);
                            }).length;
                            const isSelected = z.id === effectiveSingleZoneId;
                            return (
                              <button
                                key={`pdf-zone-opt-${z.id}`}
                                type="button"
                                onClick={() => setPdfSingleZoneId(z.id)}
                                className={`w-full px-2.5 py-2 rounded-lg border text-left transition cursor-pointer flex items-center justify-between gap-2 ${
                                  isSelected
                                    ? 'bg-blue-600/25 border-blue-400 text-white'
                                    : 'bg-[#0b0f17]/80 border-gray-800 text-gray-300 hover:border-gray-600'
                                }`}
                              >
                                <div className="min-w-0 flex items-center gap-2">
                                  <MapPin
                                    className={`w-3.5 h-3.5 shrink-0 ${
                                      isSelected ? 'text-cyan-300' : 'text-gray-500'
                                    }`}
                                  />
                                  <div className="min-w-0">
                                    <div className="font-semibold truncate">{z.name}</div>
                                    <div className="text-[10px] font-mono text-gray-400">{z.code}</div>
                                  </div>
                                </div>
                                <span className="text-[10px] font-mono text-cyan-300 shrink-0 whitespace-nowrap">
                                  {zStockpilesCount} {zStockpilesCount === 1 ? 'acopio' : 'acopios'}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </>
                ) : (
                  <div className="px-3 py-2.5 rounded-xl border border-gray-800 bg-[#0b0f17] flex items-center justify-between gap-2">
                    <div className="min-w-0 flex items-center gap-2">
                      <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-semibold text-white truncate">
                          {isSingleZoneQuarry
                            ? activeQuarry?.name || tableFilteredZones[0]?.name
                            : tableFilteredZones[0]?.name}
                        </div>
                        <div className="text-[10px] text-gray-400">
                          {isSingleZoneQuarry ? 'Explotación (zona única)' : 'Zona seleccionada'}
                        </div>
                      </div>
                    </div>
                    <span className="text-[11px] font-mono text-cyan-300 shrink-0">
                      {previewStockpiles.length} acopios
                    </span>
                  </div>
                )}

                {/* Modal footer summary + actions */}
                <div className="pt-2 border-t border-gray-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                  <div className="text-[11px] text-gray-400 font-mono">
                    {selectedZonesForPreview.length}{' '}
                    {selectedZonesForPreview.length === 1 ? 'zona' : 'zonas'} ·{' '}
                    {previewStockpiles.length}{' '}
                    {previewStockpiles.length === 1 ? 'acopio' : 'acopios'} ·{' '}
                    {previewSurveys.length}{' '}
                    {previewSurveys.length === 1 ? 'vuelo' : 'vuelos'}
                  </div>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setShowPdfZoneScopeModal(false)}
                      className="px-3 py-2 rounded-lg bg-[#0b0f17] hover:bg-gray-800 border border-gray-700 text-gray-300 font-semibold cursor-pointer transition"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      disabled={isGeneratingPdf || previewSurveys.length === 0}
                      onClick={() => {
                        const override =
                          hasMultipleZonesInModal && pdfZoneScopeMode === 'single'
                            ? [effectiveSingleZoneId]
                            : undefined;
                        setShowPdfZoneScopeModal(false);
                        void handleGenerateZonePdf(
                          undefined,
                          undefined,
                          false,
                          pdfReportType,
                          override,
                          {
                            includeDensity: pdfIncludeDensity,
                            includeCosts: pdfIncludeCosts,
                          }
                        );
                      }}
                      className="px-4 py-2 rounded-lg bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 disabled:opacity-50 text-white font-bold shadow flex items-center gap-1.5 cursor-pointer transition"
                    >
                      {pdfReportType === 'photographic' ? (
                        <Camera className="w-3.5 h-3.5 shrink-0" />
                      ) : (
                        <FileText className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span>
                        {pdfReportType === 'photographic'
                          ? 'Generar PDF Fotográfico'
                          : pdfReportType === 'simple'
                            ? 'Generar PDF Simple'
                            : 'Generar Reporte PDF'}
                      </span>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MOBILE "MÁS" BOTTOM SHEET (Admin extra tabs, role toggle & profile info) */}
      {mobileMoreOpen && authenticatedRole === 'admin' && (
        <div
          className="md:hidden fixed inset-0 z-50 bg-black/65 backdrop-blur-sm flex items-end"
          onClick={() => setMobileMoreOpen(false)}
        >
          <div
            className="w-full bg-[#111827] border-t border-gray-700 rounded-t-2xl p-4 pb-safe space-y-3 shadow-2xl max-h-[82dvh] overflow-y-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-800 pb-2.5">
              <div className="min-w-0">
                <p className="text-sm font-bold text-white truncate">{loggedUserName}</p>
                <p className="text-[11px] font-mono text-blue-400 truncate">
                  {userEmail || (loggedUsername ? `@${loggedUsername}` : '@admin')} · INGEODRON v7.00
                </p>
              </div>
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="p-2 text-gray-400 hover:text-white rounded-lg cursor-pointer"
                aria-label="Cerrar menú"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Role Preview Switcher */}
            <div className="bg-[#0b0f17] border border-gray-800 rounded-xl p-2 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-gray-300 pl-1">Modo de vista:</span>
              <div className="inline-flex bg-[#111827] p-0.5 rounded-lg border border-gray-700 text-xs">
                <button
                  type="button"
                  onClick={() => {
                    setCurrentUserRole('admin');
                    showToast('Perfil Cambiado', 'Modo Administrador / Técnico');
                  }}
                  className={`px-3 py-1.5 rounded-md font-semibold transition cursor-pointer ${
                    currentUserRole === 'admin'
                      ? 'bg-blue-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Admin
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCurrentUserRole('manager');
                    if (activeTab === 'tab-clients-admin' || activeTab === 'tab-settings') {
                      setActiveTab('tab-flights');
                    }
                    showToast('Perfil Cambiado', 'Vista previa Modo Cliente');
                  }}
                  className={`px-3 py-1.5 rounded-md font-semibold transition cursor-pointer ${
                    currentUserRole === 'manager'
                      ? 'bg-amber-600 text-white'
                      : 'text-gray-400 hover:text-white'
                  }`}
                >
                  Cliente
                </button>
              </div>
            </div>

            {/* Extra Navigation Links */}
            <div className="space-y-2">
              {canAccessWebViewer && (
                <button
                  type="button"
                  onClick={() => {
                    setActiveTab('tab-web-viewer');
                    setMobileMoreOpen(false);
                  }}
                  className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold flex items-center gap-3 transition cursor-pointer ${
                    activeTab === 'tab-web-viewer'
                      ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                      : 'bg-[#0b0f17] border-gray-800 text-gray-200'
                  }`}
                >
                  <Globe className="w-4 h-4 text-cyan-400 shrink-0" />
                  <span>{webViewerTabNum}. Visor Web del Vuelo</span>
                </button>
              )}

              {currentUserRole === 'admin' && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('tab-clients-admin');
                      setMobileMoreOpen(false);
                    }}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold flex items-center gap-3 transition cursor-pointer ${
                      activeTab === 'tab-clients-admin'
                        ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                        : 'bg-[#0b0f17] border-gray-800 text-gray-200'
                    }`}
                  >
                    <Users className="w-4 h-4 text-amber-400 shrink-0" />
                    <span>{clientsTabNum}. Administración de Clientes y Explotaciones</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setActiveTab('tab-settings');
                      setMobileMoreOpen(false);
                    }}
                    className={`w-full min-h-[46px] px-3.5 py-2.5 rounded-xl border text-left text-xs font-semibold flex items-center gap-3 transition cursor-pointer ${
                      activeTab === 'tab-settings'
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-300'
                        : 'bg-[#0b0f17] border-gray-800 text-gray-200'
                    }`}
                  >
                    <Sliders className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{settingsTabNum}. Configuración de Parámetros y Materiales</span>
                  </button>
                </>
              )}
            </div>
            <div className="pt-2 border-t border-gray-800 flex justify-end">
              <button
                type="button"
                onClick={() => setMobileMoreOpen(false)}
                className="w-full px-4 py-2.5 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-semibold border border-gray-700 transition cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
