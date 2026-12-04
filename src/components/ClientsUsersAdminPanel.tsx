import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  Users,
  UserPlus,
  Building2,
  Layers,
  Plus,
  Edit,
  Trash2,
  X,
  Eye,
  EyeOff,
  ShieldCheck,
  Mail,
  Phone,
  MapPin,
  Search,
  KeyRound,
  Upload,
  Image as ImageIcon,
  Plane,
  Calendar,
  Boxes,
  Package,
  Box,
  FileSpreadsheet,
  Download,
  Camera,
  Sliders,
  Clock,
  Copy,
  Globe,
  AlertCircle,
  Link2,
  Check,
  Ban,
  RefreshCw,
} from 'lucide-react';
import { AppUser, Client, Quarry, Zone, Survey, Stockpile, FlightZonePhoto } from '../types.ts';
import { localDataStore } from '../utils/localDataStore.ts';
import { buildClientFolderName } from '../utils/folderUtils.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import { formatEsNumber } from '../utils/numberFormat.ts';
import { SortState, sortRowsBy, toggleSortState } from '../utils/tableSortUtils.ts';
import { SortableTh } from './SortableTh.tsx';
import {
  CsvImportMode,
  downloadFlightsCsvTemplate,
  downloadStockpilesCsvTemplate,
} from '../utils/csvImportUtils.ts';
import {
  uploadStockpilePhoto,
  deleteStockpilePhotoServer,
  downloadStockpilePhoto,
  getAuthenticatedPhotoSrc,
  validateStockpilePhotoFile,
  buildRenamedStockpilePhotoFileName,
} from '../utils/stockpilePhotoUtils.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { CopyStockpilesModal } from './CopyStockpilesModal.tsx';
import { MaterialDensitySelector } from './MaterialDensitySelector.tsx';
import {
  MATERIALS_UPDATED_EVENT,
  MaterialDensityEntry,
  formatMaterialDisplayName,
  getClientMaterialDensityCatalog,
  getMaterialOptionLabel,
  removeClientMaterialDensityCatalog,
  sortMaterialsAlphabetically,
} from '../utils/materialDensities.ts';
import { InlineCostCell } from './InlineCostCell.tsx';
import { MultiZonePicker } from './MultiZonePicker.tsx';
import { FlightPhotosFormSection } from './FlightPhotosFormSection.tsx';
import { FlightPhotosModal } from './FlightPhotosModal.tsx';
import { ZonePhotoFormSection } from './ZonePhotoFormSection.tsx';
import { ZonePhotoModal } from './ZonePhotoModal.tsx';
import { StockpilePhotoModal } from './StockpilePhotoModal.tsx';
import { syncFlightPhotosOnSave } from '../utils/flightPhotoUtils.ts';
import { deleteZonePhotoServer, uploadZonePhoto } from '../utils/zonePhotoUtils.ts';
import {
  deleteClientLogoServer,
  uploadClientLogo,
  validateClientLogoFile,
} from '../utils/clientLogoUtils.ts';
import {
  formatStockpileZonesLabel,
  formatSurveyZonesLabel,
  getQuarryZoneMode,
  getStockpileZones,
  getSurveyZoneIds,
  getSurveyZones,
  isQuarrySingleZone,
  surveyHasZone,
  surveyIntersectsZones,
} from '../utils/surveyZones.ts';
import { normalizeFlightWebUrl } from '../utils/urlUtils.ts';

const CsvImportModal = lazy(() =>
  import('./CsvImportModal.tsx').then((m) => ({ default: m.CsvImportModal }))
);
import {
  cleanupClientStorage,
  cleanupQuarryStorage,
  cleanupZoneStorage,
  cleanupFlightStorage,
} from '../utils/storageCleanup.ts';

const DEFAULT_QUARRY_CRS = 'ETRS89 UTM Huso 30N (EPSG:25830)';
const COMMON_CRS_OPTIONS = [
  'ETRS89 UTM Huso 30N (EPSG:25830)',
  'ETRS89 UTM Huso 29N (EPSG:25829)',
  'ETRS89 UTM Huso 31N (EPSG:25831)',
  'REGCAN95 UTM Huso 28N (EPSG:4083)',
  'WGS84 / UTM Huso 30N (EPSG:32630)',
  'WGS84 Geográfico (EPSG:4326)',
  'ED50 UTM Huso 30N (EPSG:23030)',
];

interface ClientsUsersAdminPanelProps {
  clients: Client[];
  users: AppUser[];
  quarries: Quarry[];
  zones: Zone[];
  surveys: Survey[];
  stockpiles: Stockpile[];
  isAdmin?: boolean;
  activeHeaderClient: Client | null;
  selectedHeaderClientId?: number | 'all';
  activeHeaderQuarry?: Quarry | null;
  headerSelectedSurveys?: Survey[];
  isAllHeaderFlights?: boolean;
  currentUserId?: number | null;
  currentUsername?: string;
  currentUserEmail: string;
  onRefreshData: () => Promise<void>;
  onActivateClient?: (clientId: number) => void;
  onSelectQuarry: (quarry: Quarry) => void;
  onNotify: (title: string, message: string) => void;
  onCurrentUserEdited?: (updated: AppUser) => void;
  onOpenFlightWeb?: (flight: Survey) => void;
}

export const ClientsUsersAdminPanel: React.FC<ClientsUsersAdminPanelProps> = ({
  clients,
  users,
  quarries,
  zones,
  surveys,
  stockpiles,
  isAdmin = false,
  activeHeaderClient,
  selectedHeaderClientId = 'all',
  activeHeaderQuarry = null,
  headerSelectedSurveys = [],
  isAllHeaderFlights = true,
  currentUserId = null,
  currentUsername = '',
  currentUserEmail,
  onRefreshData,
  onActivateClient,
  onSelectQuarry,
  onNotify,
  onCurrentUserEdited,
  onOpenFlightWeb,
}) => {
  const [subTab, setSubTab] = useState<'clients' | 'users' | 'quarries' | 'zones' | 'flights' | 'stockpiles'>('clients');
  const [searchTerm, setSearchTerm] = useState<string>('');
  const [tableSorts, setTableSorts] = useState<Record<string, SortState<string> | null>>({});
  const handleTableSort = (tableKey: string, columnKey: string) => {
    setTableSorts((prev) => ({
      ...prev,
      [tableKey]: toggleSortState(prev[tableKey], columnKey),
    }));
  };
  const [showCsvImportModal, setShowCsvImportModal] = useState<boolean>(false);
  const [csvImportMode, setCsvImportMode] = useState<CsvImportMode>('flights');
  const [confirmDialog, setConfirmDialog] = useState<{
    open: boolean;
    title: string;
    message: string;
    details?: string[];
    confirmLabel?: string;
    onConfirm: () => void | Promise<void>;
  }>({
    open: false,
    title: '',
    message: '',
    details: [],
    confirmLabel: 'Eliminar',
    onConfirm: () => { },
  });

  // Client Modal state (Create or Edit)
  const [showClientModal, setShowClientModal] = useState<boolean>(false);
  const [clientForm, setClientForm] = useState({
    id: 'new',
    code: '',
    name: '',
    cif: '',
    contactName: '',
    contactEmail: '',
    phone: '',
    notes: '',
    logoUrl: '',
    viewer3dEnabled: false,
    webViewerEnabled: false,
    trialNoticeEnabled: false,
    // Optional initial quarry + user when creating a new client
    createQuarryAndUser: true,
    quarryName: '',
    quarryLocation: 'España',
    quarryCrs: DEFAULT_QUARRY_CRS,
    quarryZoneMode: 'multiple' as 'single' | 'multiple',
    zonesList: 'Planta de Machaqueo, Frente Principal',
    userPassword: '',
  });
  const [pendingClientLogoFile, setPendingClientLogoFile] = useState<File | null>(null);
  const [clientLogoPreviewUrl, setClientLogoPreviewUrl] = useState<string>('');
  const [removeClientLogo, setRemoveClientLogo] = useState<boolean>(false);

  // User Modal state (Create or Edit)
  const [showUserModal, setShowUserModal] = useState<boolean>(false);
  const [showUserPass, setShowUserPass] = useState<boolean>(false);
  const [userFormError, setUserFormError] = useState<string>('');
  const [userForm, setUserForm] = useState({
    id: 'new',
    displayName: '',
    username: '',
    email: '',
    password: '',
    role: 'client' as 'admin' | 'client',
    clientId: clients[0]?.id || 1,
    active: true,
  });

  // Direct Access Link Modal state (Client users only)
  const [directLinkUserId, setDirectLinkUserId] = useState<number | null>(null);
  const [directLinkValidityPreset, setDirectLinkValidityPreset] = useState<
    '1' | '7' | '30' | '90' | '365' | 'unlimited' | 'custom'
  >('30');
  const [directLinkCustomDays, setDirectLinkCustomDays] = useState<string>('15');
  const [directLinkGeneratedUrl, setDirectLinkGeneratedUrl] = useState<string>('');
  const [directLinkCopied, setDirectLinkCopied] = useState<boolean>(false);
  const [isDirectLinkBusy, setIsDirectLinkBusy] = useState<boolean>(false);
  const [directLinkError, setDirectLinkError] = useState<string>('');

  // Quarry Modal state (Create or Edit)
  const [showQuarryModal, setShowQuarryModal] = useState<boolean>(false);
  const [quarryForm, setQuarryForm] = useState({
    id: 'new',
    clientId: clients[0]?.id || 1,
    name: '',
    code: '',
    location: '',
    crs: DEFAULT_QUARRY_CRS,
    zoneMode: 'multiple' as 'single' | 'multiple',
    status: 'active' as 'active' | 'in_restoration' | 'inactive',
  });

  // Zone Modal state (Create or Edit)
  const [showZoneModal, setShowZoneModal] = useState<boolean>(false);
  const [zoneForm, setZoneForm] = useState({
    id: 'new',
    quarryId: quarries[0]?.id || 1,
    name: '',
    code: '',
    status: 'active' as Zone['status'],
  });
  const [zoneExistingPhotoUrl, setZoneExistingPhotoUrl] = useState<string | undefined>(undefined);
  const [zoneExistingPhotoFileName, setZoneExistingPhotoFileName] = useState<string | undefined>(undefined);
  const [pendingZonePhotoFile, setPendingZonePhotoFile] = useState<File | null>(null);
  const [removeZonePhoto, setRemoveZonePhoto] = useState<boolean>(false);
  const [previewZonePhoto, setPreviewZonePhoto] = useState<Zone | null>(null);

  // Flight (Survey) Modal state (Create or Edit)
  const [showFlightModal, setShowFlightModal] = useState<boolean>(false);
  const [flightForm, setFlightForm] = useState({
    id: 'new',
    zoneId: zones[0]?.id || 1,
    zoneIds: zones[0]?.id ? [zones[0].id] : ([] as number[]),
    flightCode: '',
    surveyDate: new Date().toISOString().slice(0, 10),
    notes: '',
    droneModel: 'DJI Matrice 4E RTK',
    operator: 'INGEDRON',
    fillVolumeM3: 35000,
    cutVolumeM3: 150,
    webUrl: '',
  });
  const [flightExistingPhotoUrl, setFlightExistingPhotoUrl] = useState<string | undefined>(undefined);
  const [flightExistingPhotoFileName, setFlightExistingPhotoFileName] = useState<string | undefined>(undefined);
  const [flightExistingZonePhotos, setFlightExistingZonePhotos] = useState<Record<number, FlightZonePhoto>>({});
  const [pendingFlightGeneralFile, setPendingFlightGeneralFile] = useState<File | null>(null);
  const [removeFlightGeneralPhoto, setRemoveFlightGeneralPhoto] = useState<boolean>(false);
  const [pendingFlightZoneFiles, setPendingFlightZoneFiles] = useState<Record<number, File | null>>({});
  const [removedFlightZonePhotoIds, setRemovedFlightZonePhotoIds] = useState<Set<number>>(new Set());
  const [previewFlightPhotos, setPreviewFlightPhotos] = useState<{
    flight: Survey;
    focusZoneId?: number | null;
  } | null>(null);

  // Stockpile (Acopio) Modal state (Create or Edit)
  const [showStockpileModal, setShowStockpileModal] = useState<boolean>(false);
  const [stockpileForm, setStockpileForm] = useState({
    id: 'new',
    surveyId: surveys[0]?.id || 1,
    zoneId: 0,
    name: '',
    code: '',
    stockpileType: 'stockpile' as Stockpile['stockpileType'],
    material: 'Grava caliza 12/20',
    densityTonM3: 1.68,
    costPerTonEur: '',
    baseElevationM: 115.0,
    areaM2: 2900,
    fillVolumeM3: 18000,
    cutVolumeM3: 0,
    notes: '',
    photoUrl: '',
    photoFileName: '',
  });
  const [pendingStockpilePhotoFile, setPendingStockpilePhotoFile] = useState<File | null>(null);
  const [pendingStockpilePhotoPreview, setPendingStockpilePhotoPreview] = useState<string>('');
  const [uploadingStockpilePhotoId, setUploadingStockpilePhotoId] = useState<number | null>(null);
  const [previewStockpilePhoto, setPreviewStockpilePhoto] = useState<Stockpile | null>(null);
  const [copyStockpilesModal, setCopyStockpilesModal] = useState<{
    open: boolean;
    clientId?: number;
    zoneId?: number;
    sourceSurveyId?: number;
    stockpileId?: number;
  }>({ open: false });

  // Admin-only scoping strictly synced to header selectors: Cliente -> Explotación -> Vuelos
  const scopedClientId = isAdmin
    ? selectedHeaderClientId !== 'all'
      ? selectedHeaderClientId
      : activeHeaderQuarry
        ? activeHeaderQuarry.clientId
        : null
    : null;

  const effectiveHeaderClient =
    scopedClientId !== null
      ? clients.find((c) => c.id === scopedClientId) || activeHeaderClient
      : null;

  // For administrator, the Clients table in Tab 5 always lists all clients regardless of header filter
  const headerScopedClients = isAdmin
    ? clients
    : scopedClientId !== null
      ? clients.filter((c) => c.id === scopedClientId)
      : clients;

  // For administrator, the Users table in Tab 5 always lists all users regardless of header filter
  const headerScopedUsers = isAdmin
    ? users
    : scopedClientId !== null
      ? users.filter((u) => u.clientId === scopedClientId)
      : users;

  const headerScopedQuarries = !isAdmin
    ? quarries
    : activeHeaderQuarry
      ? quarries.filter((item) => item.id === activeHeaderQuarry.id)
      : scopedClientId !== null
        ? quarries.filter((item) => item.clientId === scopedClientId)
        : quarries;

  const headerScopedQuarryIds = new Set(headerScopedQuarries.map((item) => item.id));

  const headerScopedZones = !isAdmin
    ? zones
    : zones.filter((z) => headerScopedQuarryIds.has(z.quarryId));

  const headerScopedZoneIds = new Set(headerScopedZones.map((z) => z.id));

  const quarryScopedSurveys = !isAdmin
    ? surveys
    : surveys.filter((s) => surveyIntersectsZones(s, headerScopedZoneIds));

  const headerSelectedSurveyIdSet = new Set(headerSelectedSurveys.map((s) => s.id));

  const headerScopedSurveys = !isAdmin
    ? surveys
    : isAllHeaderFlights
      ? quarryScopedSurveys
      : headerSelectedSurveys.length > 0
        ? quarryScopedSurveys.filter((s) => headerSelectedSurveyIdSet.has(s.id))
        : [];

  const headerScopedSurveyIds = new Set(headerScopedSurveys.map((s) => s.id));

  const headerScopedStockpiles = !isAdmin
    ? stockpiles
    : stockpiles.filter((st) => headerScopedSurveyIds.has(st.surveyId));

  const q = searchTerm.toLowerCase().trim();

  const filteredClients = headerScopedClients.filter(
    (c) =>
      !q ||
      (c.code || '').toLowerCase().includes(q) ||
      c.name.toLowerCase().includes(q) ||
      c.cif.toLowerCase().includes(q) ||
      c.contactName.toLowerCase().includes(q) ||
      c.contactEmail.toLowerCase().includes(q)
  );

  const filteredUsers = headerScopedUsers.filter((u) => {
    if (!q) return true;
    const linkedClient = u.clientId ? clients.find((c) => c.id === u.clientId) : null;
    return (
      (u.displayName || '').toLowerCase().includes(q) ||
      (u.username || '').toLowerCase().includes(q) ||
      (u.email || '').toLowerCase().includes(q) ||
      (linkedClient?.name || '').toLowerCase().includes(q)
    );
  });

  const filteredQuarries = headerScopedQuarries.filter((item) => {
    if (!q) return true;
    const linkedClient = clients.find((c) => c.id === item.clientId);
    return (
      item.name.toLowerCase().includes(q) ||
      item.code.toLowerCase().includes(q) ||
      item.location.toLowerCase().includes(q) ||
      (item.crs || '').toLowerCase().includes(q) ||
      (linkedClient?.name || '').toLowerCase().includes(q)
    );
  });

  const filteredZones = headerScopedZones.filter((z) => {
    if (!q) return true;
    const linkedQuarry = quarries.find((item) => item.id === z.quarryId);
    const linkedClient = linkedQuarry ? clients.find((c) => c.id === linkedQuarry.clientId) : null;
    return (
      z.name.toLowerCase().includes(q) ||
      z.code.toLowerCase().includes(q) ||
      (linkedQuarry?.name || '').toLowerCase().includes(q) ||
      (linkedClient?.name || '').toLowerCase().includes(q)
    );
  });

  // In Tab 5 -> Vuelos, administrator sees all flights belonging to the header-selected client and quarry
  const filteredFlights = quarryScopedSurveys.filter((s) => {
    if (!q) return true;
    const linkedZones = getSurveyZones(s, zones);
    const linkedQuarryIds = new Set(linkedZones.map((z) => z.quarryId));
    const linkedQuarries = quarries.filter((item) => linkedQuarryIds.has(item.id));
    const linkedClients = clients.filter((c) =>
      linkedQuarries.some((item) => item.clientId === c.id)
    );
    return (
      s.flightCode.toLowerCase().includes(q) ||
      (s.notes || '').toLowerCase().includes(q) ||
      s.surveyDate.toLowerCase().includes(q) ||
      formatDateEu(s.surveyDate).toLowerCase().includes(q) ||
      linkedZones.some((z) => z.name.toLowerCase().includes(q) || z.code.toLowerCase().includes(q)) ||
      linkedQuarries.some((item) => item.name.toLowerCase().includes(q)) ||
      linkedClients.some((c) => c.name.toLowerCase().includes(q))
    );
  });

  const filteredStockpiles = headerScopedStockpiles.filter((st) => {
    if (!q) return true;
    const linkedSurvey = surveys.find((s) => s.id === st.surveyId);
    const linkedZones = getStockpileZones(st, linkedSurvey, zones);
    const linkedQuarries = quarries.filter((item) =>
      linkedZones.some((z) => z.quarryId === item.id)
    );
    const linkedClients = clients.filter((c) =>
      linkedQuarries.some((item) => item.clientId === c.id)
    );
    return (
      st.name.toLowerCase().includes(q) ||
      st.code.toLowerCase().includes(q) ||
      st.material.toLowerCase().includes(q) ||
      (linkedSurvey?.flightCode || '').toLowerCase().includes(q) ||
      linkedZones.some((z) => z.name.toLowerCase().includes(q) || z.code.toLowerCase().includes(q)) ||
      linkedQuarries.some((item) => item.name.toLowerCase().includes(q)) ||
      linkedClients.some((c) => c.name.toLowerCase().includes(q))
    );
  });

  const sortedClients = sortRowsBy(filteredClients, tableSorts.clients, (c, key) => {
    switch (key) {
      case 'code':
        return c.code || `C${100 + c.id}`;
      case 'name':
        return c.name;
      case 'cif':
        return c.cif;
      case 'contactName':
        return c.contactName;
      case 'contactEmail':
        return c.contactEmail;
      case 'quarriesCount':
        return quarries.filter((item) => item.clientId === c.id).length;
      case 'usersCount':
        return users.filter((u) => u.clientId === c.id).length;
      case 'viewer3dEnabled':
        return c.viewer3dEnabled ? 1 : 0;
      case 'webViewerEnabled':
        return c.webViewerEnabled ? 1 : 0;
      case 'trialNoticeEnabled':
        return c.trialNoticeEnabled ? 1 : 0;
      default:
        return '';
    }
  });

  const sortedUsers = sortRowsBy(filteredUsers, tableSorts.users, (u, key) => {
    switch (key) {
      case 'displayName':
        return u.displayName || u.username;
      case 'email':
        return u.email || '';
      case 'password':
        return u.password ? 1 : 0;
      case 'role':
        return u.role;
      case 'company':
        return u.role === 'admin'
          ? 'Todas las explotaciones'
          : (u.clientId ? clients.find((c) => c.id === u.clientId)?.name : '') || 'Sin asignar';
      case 'active':
        return u.active !== false ? 1 : 0;
      case 'directLink': {
        if (u.role !== 'client') return -1;
        if (!u.directLinkTokenId) return 0;
        if (!u.directLinkExpiresAt) return 3;
        return Date.parse(u.directLinkExpiresAt) > Date.now() ? 2 : 1;
      }
      default:
        return '';
    }
  });

  const sortedQuarries = sortRowsBy(filteredQuarries, tableSorts.quarries, (item, key) => {
    switch (key) {
      case 'code':
        return item.code;
      case 'name':
        return item.name;
      case 'clientName':
        return clients.find((c) => c.id === item.clientId)?.name || '';
      case 'location':
        return item.location;
      case 'crs':
        return item.crs || DEFAULT_QUARRY_CRS;
      case 'zonesCount':
        return zones.filter((z) => z.quarryId === item.id).length;
      default:
        return '';
    }
  });

  const sortedZones = sortRowsBy(filteredZones, tableSorts.zones, (z, key) => {
    switch (key) {
      case 'code':
        return z.code;
      case 'name':
        return z.name;
      case 'quarryName':
        return quarries.find((item) => item.id === z.quarryId)?.name || '';
      case 'surveysCount':
        return surveys.filter((s) => surveyHasZone(s, z.id)).length;
      default:
        return '';
    }
  });

  const sortedFlights = sortRowsBy(filteredFlights, tableSorts.flights, (s, key) => {
    switch (key) {
      case 'flightCode':
        return s.flightCode;
      case 'mission':
        return s.notes || `Misión ${s.flightCode}`;
      case 'surveyDate':
        return s.surveyDate;
      case 'zoneName':
        return formatSurveyZonesLabel(s, zones);
      case 'stockpilesCount':
        return stockpiles.filter((st) => st.surveyId === s.id).length;
      default:
        return '';
    }
  });

  const sortedStockpiles = sortRowsBy(filteredStockpiles, tableSorts.stockpiles, (st, key) => {
    const linkedSurvey = surveys.find((s) => s.id === st.surveyId);
    switch (key) {
      case 'code':
        return st.code;
      case 'name':
        return st.name;
      case 'flight':
        return linkedSurvey?.flightCode || '';
      case 'zone':
        return formatStockpileZonesLabel(st, linkedSurvey, zones);
      case 'material':
        return st.material;
      case 'density':
        return st.densityTonM3 || 1.68;
      case 'fill':
        return st.fillVolumeM3;
      case 'cut':
        return st.cutVolumeM3;
      case 'net':
        return st.netVolumeM3;
      case 'costPerTon':
        return typeof st.costPerTonEur === 'number' &&
          Number.isFinite(st.costPerTonEur) &&
          st.costPerTonEur >= 0
          ? st.costPerTonEur
          : null;
      case 'totalCost':
        return typeof st.costPerTonEur === 'number' &&
          Number.isFinite(st.costPerTonEur) &&
          st.costPerTonEur >= 0
          ? Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur * 100) / 100
          : null;
      default:
        return '';
    }
  });

  // --- CLIENT HANDLERS ---
  const resetClientLogoDraft = () => {
    setPendingClientLogoFile(null);
    setRemoveClientLogo(false);
    setClientLogoPreviewUrl((prev) => {
      if (prev.startsWith('blob:')) {
        URL.revokeObjectURL(prev);
      }
      return '';
    });
  };

  const closeClientModal = () => {
    resetClientLogoDraft();
    setShowClientModal(false);
  };

  const handleClientLogoUpload = async (file: File | undefined, directClient?: Client) => {
    if (!file) return;
    try {
      validateClientLogoFile(file);
      if (directClient) {
        const uploaded = await uploadClientLogo({
          clientId: directClient.id,
          file,
          clientCode: directClient.code,
          clientName: directClient.name,
        });
        localDataStore.updateClient(directClient.id, { logoUrl: uploaded.logoUrl });
        await syncServerClients();
        onNotify(
          'Logo Actualizado',
          uploaded.relativePath
            ? `Logo de ${directClient.name} guardado en ${uploaded.relativePath}.`
            : `Logo de ${directClient.name} guardado correctamente.`
        );
        await onRefreshData();
      } else {
        const objectUrl = URL.createObjectURL(file);
        setPendingClientLogoFile(file);
        setRemoveClientLogo(false);
        setClientLogoPreviewUrl((prev) => {
          if (prev.startsWith('blob:')) {
            URL.revokeObjectURL(prev);
          }
          return objectUrl;
        });
      }
    } catch (err: any) {
      onNotify('Error al Subir Logo', err.message || 'No se pudo procesar la imagen.');
    }
  };

  const openCreateClient = () => {
    const nextCodeNum =
      clients.length > 0 ? Math.max(...clients.map((c) => 100 + c.id)) + 1 : 101;
    resetClientLogoDraft();
    setClientForm({
      id: 'new',
      code: `C${nextCodeNum}`,
      name: '',
      cif: '',
      contactName: '',
      contactEmail: '',
      phone: '',
      notes: '',
      logoUrl: '',
      viewer3dEnabled: false,
      webViewerEnabled: false,
      trialNoticeEnabled: false,
      createQuarryAndUser: true,
      quarryName: '',
      quarryLocation: 'España',
      quarryCrs: DEFAULT_QUARRY_CRS,
      quarryZoneMode: 'multiple',
      zonesList: 'Planta de Machaqueo, Frente Principal',
      userPassword: '',
    });
    setShowClientModal(true);
  };

  const openEditClient = (c: Client) => {
    resetClientLogoDraft();
    setClientForm({
      id: c.id.toString(),
      code: c.code || `C${100 + c.id}`,
      name: c.name,
      cif: c.cif,
      contactName: c.contactName,
      contactEmail: c.contactEmail,
      phone: c.phone || '',
      notes: c.notes || '',
      logoUrl: c.logoUrl || '',
      viewer3dEnabled: Boolean(c.viewer3dEnabled),
      webViewerEnabled: Boolean(c.webViewerEnabled),
      trialNoticeEnabled: Boolean(c.trialNoticeEnabled),
      createQuarryAndUser: false,
      quarryName: '',
      quarryLocation: '',
      quarryCrs: DEFAULT_QUARRY_CRS,
      quarryZoneMode: 'multiple',
      zonesList: '',
      userPassword: '',
    });
    setShowClientModal(true);
  };

  const handleToggleClientViewer3d = async (c: Client) => {
    const nextVal = !Boolean(c.viewer3dEnabled);
    localDataStore.updateClient(c.id, { viewer3dEnabled: nextVal });
    onNotify(
      nextVal ? 'Visor 3D Activado' : 'Visor 3D Desactivado',
      `${c.name}: ${nextVal ? 'el cliente ya tiene acceso al Visor 3D y Planos 2D.' : 'visor fotogramétrico deshabilitado para este cliente.'}`
    );
    await syncServerClients();
    await onRefreshData();
  };

  const handleToggleClientWebViewer = async (c: Client) => {
    const nextVal = !Boolean(c.webViewerEnabled);
    localDataStore.updateClient(c.id, { webViewerEnabled: nextVal });
    onNotify(
      nextVal ? 'Visor Web Activado' : 'Visor Web Desactivado',
      `${c.name}: ${
        nextVal
          ? 'el cliente ya puede acceder a la sección Visor Web y abrir enlaces web de los vuelos.'
          : 'acceso al Visor Web deshabilitado para este cliente.'
      }`
    );
    await syncServerClients();
    await onRefreshData();
  };

  const handleToggleClientTrialNotice = async (c: Client) => {
    const nextVal = !Boolean(c.trialNoticeEnabled);
    localDataStore.updateClient(c.id, { trialNoticeEnabled: nextVal });
    onNotify(
      nextVal ? 'Aviso de Prueba Activado' : 'Aviso de Prueba Desactivado',
      `${c.name}: ${
        nextVal
          ? 'verá el aviso de versión de prueba (1 mes) al iniciar sesión.'
          : 'aviso de versión de prueba desactivado.'
      }`
    );
    await syncServerClients();
    await onRefreshData();
  };

  const getAdminAuthHeaders = (extra: Record<string, string> = {}): Record<string, string> => {
    const token = typeof window !== 'undefined' ? localStorage.getItem('ingeodron_token') : null;
    return {
      ...extra,
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };
  };

  const syncServerUsers = async () => {
    try {
      await localDataStore.syncToServer();
    } catch {
      // Non-blocking offline
    }
  };

  const syncServerClients = async () => {
    try {
      await localDataStore.syncToServer();
    } catch {
      // Non-blocking offline
    }
  };

  const ensureServerClientFolder = async (clientCode: string, clientName: string) => {
    try {
      await fetch('/api/clients/ensure-folder', {
        method: 'POST',
        headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ clientCode, clientName }),
      });
    } catch {
      // Non-blocking when offline
    }
  };

  const handleSaveClient = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanCode = clientForm.code.trim();
    const cleanName = clientForm.name.trim();
    try {
      if (clientForm.id === 'new') {
        const createdClient = localDataStore.createClient({
          code: cleanCode || undefined,
          name: cleanName,
          cif: clientForm.cif.trim(),
          contactName: clientForm.contactName.trim(),
          contactEmail: clientForm.contactEmail.trim(),
          phone: clientForm.phone.trim(),
          notes: clientForm.notes.trim(),
          logoUrl: undefined,
          viewer3dEnabled: clientForm.viewer3dEnabled,
          webViewerEnabled: clientForm.webViewerEnabled,
          trialNoticeEnabled: clientForm.trialNoticeEnabled,
        });

        await ensureServerClientFolder(createdClient.code, createdClient.name);

        if (pendingClientLogoFile) {
          const uploaded = await uploadClientLogo({
            clientId: createdClient.id,
            file: pendingClientLogoFile,
            clientCode: createdClient.code,
            clientName: createdClient.name,
          });
          localDataStore.updateClient(createdClient.id, { logoUrl: uploaded.logoUrl });
        }

        if (clientForm.createQuarryAndUser) {
          if (clientForm.quarryName.trim()) {
            const createdQuarry = localDataStore.createQuarry({
              clientId: createdClient.id,
              name: clientForm.quarryName.trim(),
              code: `CAN-${Math.floor(100 + Math.random() * 900)}`,
              location: clientForm.quarryLocation.trim() || 'España',
              crs: clientForm.quarryCrs.trim() || DEFAULT_QUARRY_CRS,
              zoneMode: clientForm.quarryZoneMode,
              status: 'active',
            });
            if (clientForm.quarryZoneMode !== 'single') {
              const rawZones = clientForm.zonesList.split(',').map((s) => s.trim()).filter(Boolean);
              for (const zName of rawZones) {
                localDataStore.createZone({
                  quarryId: createdQuarry.id,
                  name: zName,
                  code: `ZON-${Math.floor(10 + Math.random() * 90)}`,
                });
              }
            }
          }
          if (clientForm.userPassword.trim()) {
            const contactEmailClean = clientForm.contactEmail.trim();
            const rawBaseUsername =
              (contactEmailClean.includes('@') ? contactEmailClean.split('@')[0] : contactEmailClean) ||
              cleanName.toLowerCase().replace(/[^a-z0-9]+/g, '') ||
              `cliente${createdClient.id}`;
            const existingUsers = localDataStore.getUsers();
            let candidateUsername = rawBaseUsername.trim();
            let suffix = 2;
            while (
              existingUsers.some(
                (u) => (u.username || '').trim().toLowerCase() === candidateUsername.toLowerCase()
              )
            ) {
              candidateUsername = `${rawBaseUsername.trim()}${suffix++}`;
            }
            localDataStore.createUser({
              email: contactEmailClean,
              username: candidateUsername,
              password: clientForm.userPassword.trim(),
              displayName: `${clientForm.contactName.trim() || candidateUsername} — ${cleanName}`,
              role: 'client',
              clientId: createdClient.id,
              active: true,
            });
          }
        }

        const folderName = buildClientFolderName(createdClient.code, createdClient.name);
        onNotify('Cliente Registrado', `${createdClient.name} (${folderName}) dado de alta correctamente.`);
        await syncServerClients();
        if (clientForm.createQuarryAndUser && clientForm.userPassword.trim()) {
          await syncServerUsers();
        }
        closeClientModal();
        await onRefreshData();
        onActivateClient?.(createdClient.id);
        return;
      } else {
        const clientId = parseInt(clientForm.id, 10);
        const nextCode = cleanCode || `C${100 + clientId}`;
        await ensureServerClientFolder(nextCode, cleanName);

        let nextLogoUrl: string | undefined = removeClientLogo
          ? undefined
          : clientForm.logoUrl || undefined;

        if (pendingClientLogoFile) {
          const uploaded = await uploadClientLogo({
            clientId,
            file: pendingClientLogoFile,
            clientCode: nextCode,
            clientName: cleanName,
          });
          nextLogoUrl = uploaded.logoUrl;
        } else if (removeClientLogo) {
          await deleteClientLogoServer(clientId, nextCode, cleanName);
          nextLogoUrl = undefined;
        }

        localDataStore.updateClient(clientId, {
          code: nextCode,
          name: cleanName,
          cif: clientForm.cif.trim(),
          contactName: clientForm.contactName.trim(),
          contactEmail: clientForm.contactEmail.trim(),
          phone: clientForm.phone.trim(),
          notes: clientForm.notes.trim(),
          logoUrl: nextLogoUrl,
          viewer3dEnabled: clientForm.viewer3dEnabled,
          webViewerEnabled: clientForm.webViewerEnabled,
          trialNoticeEnabled: clientForm.trialNoticeEnabled,
        });
        onNotify('Cliente Actualizado', `Datos de ${cleanName} guardados.`);
      }

      await syncServerClients();
      closeClientModal();
      await onRefreshData();
    } catch (err: any) {
      onNotify('Error al Guardar Cliente', err?.message || 'No se pudo guardar el cliente o su logo.');
    }
  };

  const handleDeleteClient = (c: Client) => {
    const ownedQuarries = quarries.filter((item) => item.clientId === c.id);
    const ownedQuarryIds = new Set(ownedQuarries.map((q) => q.id));
    const ownedZones = zones.filter((z) => ownedQuarryIds.has(z.quarryId));
    const ownedZoneIds = new Set(ownedZones.map((z) => z.id));
    const ownedSurveys = surveys.filter((s) => surveyIntersectsZones(s, ownedZoneIds));
    const ownedSurveyIds = new Set(ownedSurveys.map((s) => s.id));
    const ownedStockpiles = stockpiles.filter((st) => ownedSurveyIds.has(st.surveyId));

    setConfirmDialog({
      open: true,
      title: 'Eliminar Cliente',
      message: `¿Seguro que deseas eliminar el cliente "${c.name}"?`,
      details:
        ownedQuarries.length > 0
          ? [
              `Se eliminarán también sus ${ownedQuarries.length} explotaciones exclusivas, zonas, vuelos, archivos entregables y su directorio en servidor.`,
            ]
          : ['Se eliminará el cliente, sus credenciales asociadas y su directorio de archivos en el servidor.'],
      confirmLabel: 'Eliminar Cliente',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        await cleanupClientStorage({
          client: c,
          quarries: ownedQuarries,
          surveys: ownedSurveys,
          stockpiles: ownedStockpiles,
        });
        localDataStore.deleteClient(c.id);
        removeClientMaterialDensityCatalog(c.id);
        void fetch('/api/materials/sync', {
          method: 'POST',
          headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
          body: JSON.stringify({ deleteClientId: c.id }),
        }).catch(() => {});
        await syncServerClients();
        await syncServerUsers();
        onNotify('Cliente Eliminado', `${c.name} y sus archivos eliminados del registro.`);
        await onRefreshData();
      },
    });
  };

  // --- USER HANDLERS ---
  const openCreateUser = () => {
    setShowUserPass(false);
    setUserFormError('');
    setUserForm({
      id: 'new',
      displayName: '',
      username: '',
      email: '',
      password: '',
      role: 'client',
      clientId: scopedClientId ?? clients[0]?.id ?? 1,
      active: true,
    });
    setShowUserModal(true);
  };

  const openEditUser = (u: AppUser) => {
    setShowUserPass(false);
    setUserFormError('');
    setUserForm({
      id: u.id.toString(),
      displayName: u.displayName || '',
      username: u.username || '',
      email: u.email || '',
      password: '',
      role: u.role,
      clientId: u.clientId || clients[0]?.id || 1,
      active: u.active !== false,
    });
    setShowUserModal(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setUserFormError('');

    const cleanUsername = userForm.username.trim();
    const cleanEmail = userForm.email.trim();
    const cleanPassword = userForm.password.trim();
    const isNew = userForm.id === 'new';
    const editingId = isNew ? null : parseInt(userForm.id, 10);

    if (!cleanUsername) {
      setUserFormError('El nombre de usuario es obligatorio.');
      return;
    }

    if (isNew && !cleanPassword) {
      setUserFormError('Introduce una contraseña para el nuevo usuario.');
      return;
    }

    const existingUsers = localDataStore.getUsers();
    const duplicateUsername = existingUsers.find(
      (u) =>
        u.id !== editingId &&
        (u.username || '').trim().toLowerCase() === cleanUsername.toLowerCase()
    );
    if (duplicateUsername) {
      setUserFormError(`El usuario "@${cleanUsername}" ya está registrado. Elige otro nombre de usuario.`);
      return;
    }

    if (cleanEmail) {
      const duplicateEmail = existingUsers.find(
        (u) =>
          u.id !== editingId &&
          (u.email || '').trim().toLowerCase() === cleanEmail.toLowerCase()
      );
      if (duplicateEmail) {
        setUserFormError(`El correo "${cleanEmail}" ya pertenece a otra cuenta.`);
        return;
      }
    }

    if (isNew) {
      const created = localDataStore.createUser({
        displayName: userForm.displayName.trim() || cleanUsername,
        username: cleanUsername,
        email: cleanEmail,
        password: cleanPassword,
        role: userForm.role,
        clientId: userForm.role === 'admin' ? undefined : userForm.clientId,
        active: userForm.active,
      });
      const label = created.email ? `${created.username} (${created.email})` : `@${created.username}`;
      onNotify('Usuario Creado', `Acceso habilitado para ${label}.`);
    } else if (editingId !== null) {
      const updated = localDataStore.updateUser(editingId, {
        displayName: userForm.displayName.trim() || cleanUsername,
        username: cleanUsername,
        email: cleanEmail,
        ...(cleanPassword ? { password: cleanPassword } : {}),
        role: userForm.role,
        clientId: userForm.role === 'admin' ? undefined : userForm.clientId,
        active: userForm.active,
      });
      const isCurrentUser =
        updated &&
        ((currentUserId != null && updated.id === currentUserId) ||
          (Boolean(currentUsername) &&
            (updated.username || '').toLowerCase() === currentUsername.toLowerCase()) ||
          (Boolean(currentUserEmail) &&
            Boolean(updated.email) &&
            (updated.email || '').toLowerCase() === currentUserEmail.toLowerCase()));
      if (updated && isCurrentUser && onCurrentUserEdited) {
        onCurrentUserEdited(updated);
      }
      const label = cleanEmail ? `${cleanUsername} (${cleanEmail})` : `@${cleanUsername}`;
      onNotify('Usuario Actualizado', `Credenciales y perfil de ${label} guardados.`);
    }

    await syncServerUsers();
    setShowUserModal(false);
    await onRefreshData();
  };

  const handleDeleteUser = async (u: AppUser) => {
    const isSelf =
      (currentUserId != null && u.id === currentUserId) ||
      (Boolean(currentUsername) &&
        (u.username || '').toLowerCase() === currentUsername.toLowerCase()) ||
      (Boolean(currentUserEmail) &&
        Boolean(u.email) &&
        (u.email || '').toLowerCase() === currentUserEmail.toLowerCase());
    if (isSelf) {
      onNotify('Acción Bloqueada', 'No puedes eliminar tu propio usuario con sesión iniciada.');
      return;
    }
    const targetLabel = u.displayName || (u.username ? `@${u.username}` : u.email || 'Usuario');
    setConfirmDialog({
      open: true,
      title: 'Eliminar Usuario',
      message: `¿Seguro que deseas eliminar el usuario "${targetLabel}"?`,
      confirmLabel: 'Eliminar Usuario',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        localDataStore.deleteUser(u.id);
        await syncServerUsers();
        onNotify('Usuario Eliminado', `Acceso de ${u.username ? `@${u.username}` : u.email || targetLabel} eliminado.`);
        await onRefreshData();
      },
    });
  };

  // --- DIRECT ACCESS LINK HELPERS & HANDLERS ---
  const getDirectLinkStatus = (u: AppUser) => {
    if (u.role !== 'client') {
      return { state: 'admin' as const, shortLabel: 'Solo contraseña', detailLabel: 'Las cuentas Admin siempre requieren contraseña.' };
    }
    if (!u.directLinkTokenId) {
      return { state: 'none' as const, shortLabel: 'Sin enlace', detailLabel: 'No hay ningún enlace directo activo para este usuario.' };
    }
    if (u.directLinkExpiresAt === null || u.directLinkExpiresAt === undefined) {
      return { state: 'unlimited' as const, shortLabel: 'Sin caducidad', detailLabel: 'Enlace activo sin fecha de caducidad.' };
    }
    const expDate = new Date(u.directLinkExpiresAt);
    const expMs = expDate.getTime();
    const formattedDate = Number.isFinite(expMs)
      ? expDate.toLocaleDateString('es-ES', { day: '2-digit', month: '2-digit', year: 'numeric' })
      : u.directLinkExpiresAt;
    const formattedDateTime = Number.isFinite(expMs)
      ? expDate.toLocaleString('es-ES', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        })
      : u.directLinkExpiresAt;

    if (!Number.isFinite(expMs) || expMs <= Date.now()) {
      return {
        state: 'expired' as const,
        shortLabel: 'Caducado',
        detailLabel: `Enlace caducado el ${formattedDateTime}.`,
      };
    }
    return {
      state: 'active' as const,
      shortLabel: `Hasta ${formattedDate}`,
      detailLabel: `Enlace activo válido hasta el ${formattedDateTime}.`,
    };
  };

  const openDirectLinkModal = (u: AppUser) => {
    setDirectLinkUserId(u.id);
    setDirectLinkValidityPreset('30');
    setDirectLinkCustomDays('15');
    setDirectLinkGeneratedUrl('');
    setDirectLinkCopied(false);
    setDirectLinkError('');
  };

  const copyDirectLinkUrl = async (url: string): Promise<boolean> => {
    try {
      if (navigator?.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setDirectLinkCopied(true);
        window.setTimeout(() => setDirectLinkCopied(false), 2500);
        return true;
      }
    } catch {
      // Clipboard blocked in non-HTTPS or iframe context; fallback shown in input box
    }
    return false;
  };

  const handleGenerateDirectLink = async (targetUser: AppUser) => {
    setDirectLinkError('');
    let validityDays: number | null = 30;
    if (directLinkValidityPreset === 'unlimited') {
      validityDays = null;
    } else if (directLinkValidityPreset === 'custom') {
      const parsed = parseInt(directLinkCustomDays, 10);
      if (!Number.isFinite(parsed) || parsed < 1 || parsed > 3650) {
        setDirectLinkError('Introduce un número válido entre 1 y 3650 días.');
        return;
      }
      validityDays = parsed;
    } else {
      validityDays = parseInt(directLinkValidityPreset, 10);
    }

    setIsDirectLinkBusy(true);
    try {
      const resp = await fetch(`/api/auth/users/${targetUser.id}/direct-link`, {
        method: 'POST',
        headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({ validityDays }),
      });
      const payload = await resp.json().catch(() => null);
      if (!resp.ok || !payload?.ok || !payload?.token) {
        setDirectLinkError(payload?.error || 'No se pudo generar el enlace directo en el servidor.');
        return;
      }

      const fullUrl = `${window.location.origin}/?acceso=${payload.token}`;
      setDirectLinkGeneratedUrl(fullUrl);
      const copied = await copyDirectLinkUrl(fullUrl);
      await onRefreshData();

      const validityText =
        payload.expiresAt === null
          ? 'sin caducidad'
          : `válido hasta ${new Date(payload.expiresAt).toLocaleDateString('es-ES')}`;
      onNotify(
        copied ? 'Enlace Copiado al Portapapeles' : 'Enlace Directo Generado',
        `Acceso directo para ${targetUser.displayName || targetUser.username} (${validityText}).`
      );
    } catch {
      setDirectLinkError('Error de conexión con el servidor al generar el enlace.');
    } finally {
      setIsDirectLinkBusy(false);
    }
  };

  const handleRevokeDirectLink = async (targetUser: AppUser) => {
    setDirectLinkError('');
    setIsDirectLinkBusy(true);
    try {
      const resp = await fetch(`/api/auth/users/${targetUser.id}/direct-link`, {
        method: 'DELETE',
        headers: getAdminAuthHeaders(),
      });
      const payload = await resp.json().catch(() => null);
      if (!resp.ok || !payload?.ok) {
        setDirectLinkError(payload?.error || 'No se pudo revocar el enlace.');
        return;
      }

      setDirectLinkGeneratedUrl('');
      setDirectLinkCopied(false);
      await onRefreshData();
      onNotify(
        'Enlace Revocado',
        `El enlace de acceso directo de ${targetUser.displayName || targetUser.username} ha quedado anulado.`
      );
    } catch {
      setDirectLinkError('Error de conexión con el servidor al revocar el enlace.');
    } finally {
      setIsDirectLinkBusy(false);
    }
  };

  // --- QUARRY HANDLERS ---
  const openCreateQuarry = (presetClientId?: number) => {
    if (clients.length === 0) {
      onNotify('Cliente Requerido', 'Cada explotación pertenece a un único cliente. Crea primero un cliente.');
      return;
    }
    setQuarryForm({
      id: 'new',
      clientId: presetClientId ?? scopedClientId ?? clients[0].id,
      name: '',
      code: '',
      location: '',
      crs: DEFAULT_QUARRY_CRS,
      zoneMode: 'multiple',
      status: 'active',
    });
    setShowQuarryModal(true);
  };

  const openEditQuarry = (item: Quarry) => {
    setQuarryForm({
      id: item.id.toString(),
      clientId: item.clientId,
      name: item.name,
      code: item.code,
      location: item.location,
      crs: item.crs ?? DEFAULT_QUARRY_CRS,
      zoneMode: getQuarryZoneMode(item, zones),
      status: item.status,
    });
    setShowQuarryModal(true);
  };

  const handleSaveQuarry = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      if (!quarryForm.clientId || !clients.some((c) => c.id === Number(quarryForm.clientId))) {
        onNotify('Cliente Propietario Requerido', 'Selecciona un único cliente propietario válido para la explotación.');
        return;
      }

      if (quarryForm.id === 'new') {
        localDataStore.createQuarry({
          clientId: Number(quarryForm.clientId),
          name: quarryForm.name.trim(),
          code: quarryForm.code.trim() || `CAN-${Math.floor(100 + Math.random() * 900)}`,
          location: quarryForm.location.trim() || 'España',
          crs: quarryForm.crs.trim(),
          zoneMode: quarryForm.zoneMode,
          status: quarryForm.status,
        });
        const ownerName = clients.find((c) => c.id === Number(quarryForm.clientId))?.name;
        onNotify(
          'Explotación Creada',
          `${quarryForm.name} (${quarryForm.zoneMode === 'single' ? 'zona única' : 'varias zonas'}) asignada a ${ownerName || 'cliente'}.`
        );
      } else {
        const qId = parseInt(quarryForm.id, 10);
        localDataStore.updateQuarry(qId, {
          clientId: Number(quarryForm.clientId),
          name: quarryForm.name.trim(),
          code: quarryForm.code.trim(),
          location: quarryForm.location.trim(),
          crs: quarryForm.crs.trim(),
          zoneMode: quarryForm.zoneMode,
          status: quarryForm.status,
        });
        onNotify(
          'Explotación Actualizada',
          `Cambios guardados en ${quarryForm.name} (${quarryForm.zoneMode === 'single' ? 'zona única' : 'varias zonas'}).`
        );
      }

      setShowQuarryModal(false);
      await onRefreshData();
    } catch (err: any) {
      onNotify('Error de Asignación', err.message || 'No se pudo guardar la explotación.');
    }
  };

  const handleDeleteQuarry = (item: Quarry) => {
    const qZones = zones.filter((z) => z.quarryId === item.id);
    const qZoneIds = new Set(qZones.map((z) => z.id));
    const qSurveys = surveys.filter(
      (s) =>
        surveyIntersectsZones(s, qZoneIds) &&
        getSurveyZoneIds(s).every((zId) => qZoneIds.has(zId))
    );
    const qSurveyIds = new Set(qSurveys.map((s) => s.id));
    const qStockpiles = stockpiles.filter((st) => qSurveyIds.has(st.surveyId));
    const qClient = clients.find((c) => c.id === item.clientId);

    setConfirmDialog({
      open: true,
      title: 'Eliminar Explotación',
      message: `¿Seguro que deseas eliminar la explotación "${item.name}"?`,
      details:
        qZones.length > 0
          ? [`Se eliminarán sus ${qZones.length} zona(s), vuelos, acopios, archivos y directorios vinculados.`]
          : ['Se eliminarán los archivos entregables asociados a esta explotación.'],
      confirmLabel: 'Eliminar Explotación',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        await cleanupQuarryStorage({
          quarry: item,
          client: qClient,
          surveys: qSurveys,
          stockpiles: qStockpiles,
        });
        localDataStore.deleteQuarry(item.id);
        onNotify('Explotación Eliminada', `${item.name} borrada del directorio.`);
        await onRefreshData();
      },
    });
  };

  // --- ZONE HANDLERS ---
  const openCreateZone = (defaultQuarryId?: number) => {
    if (headerScopedQuarries.length === 0) {
      onNotify('Sin Explotaciones', 'Crea primero una explotación para este cliente para poder añadir zonas.');
      return;
    }
    setZoneForm({
      id: 'new',
      quarryId: defaultQuarryId || headerScopedQuarries[0].id,
      name: '',
      code: `ZON-${Math.floor(100 + Math.random() * 900)}`,
      status: 'active',
    });
    setZoneExistingPhotoUrl(undefined);
    setZoneExistingPhotoFileName(undefined);
    setPendingZonePhotoFile(null);
    setRemoveZonePhoto(false);
    setShowZoneModal(true);
  };

  const openEditZone = (z: Zone) => {
    setZoneForm({
      id: z.id.toString(),
      quarryId: z.quarryId,
      name: z.name,
      code: z.code,
      status: z.status || 'active',
    });
    setZoneExistingPhotoUrl(z.photoUrl);
    setZoneExistingPhotoFileName(z.photoFileName);
    setPendingZonePhotoFile(null);
    setRemoveZonePhoto(false);
    setShowZoneModal(true);
  };

  const handleSaveZone = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetQuarryId = Number(zoneForm.quarryId);
    const ownerQuarry = quarries.find((q) => q.id === targetQuarryId);
    const ownerClient = ownerQuarry
      ? clients.find((c) => c.id === ownerQuarry.clientId)
      : undefined;

    if (zoneForm.id === 'new') {
      const createdZone = localDataStore.createZone({
        quarryId: targetQuarryId,
        name: zoneForm.name.trim(),
        code: zoneForm.code.trim() || `ZON-${Math.floor(100 + Math.random() * 900)}`,
        status: zoneForm.status,
      });
      if (pendingZonePhotoFile) {
        try {
          const uploaded = await uploadZonePhoto({
            zoneId: createdZone.id,
            file: pendingZonePhotoFile,
            zoneCode: createdZone.code,
            zoneName: createdZone.name,
            quarryId: targetQuarryId,
            clientId: ownerClient?.id,
            clientCode: ownerClient?.code,
            clientName: ownerClient?.name,
          });
          localDataStore.updateZone(createdZone.id, {
            photoUrl: uploaded.photoUrl,
            photoFileName: uploaded.photoFileName,
          });
          onNotify('Zona Creada', `Zona "${createdZone.name}" y su fotografía guardadas.`);
        } catch (err: unknown) {
          onNotify(
            'Zona Creada (Aviso de Foto)',
            err instanceof Error ? err.message : 'La zona se creó, pero falló la subida de su foto.'
          );
        }
      } else {
        onNotify('Zona Creada', `Zona "${zoneForm.name.trim()}" registrada correctamente.`);
      }
    } else {
      const zId = parseInt(zoneForm.id, 10);
      const zoneName = zoneForm.name.trim();
      const zoneCode = zoneForm.code.trim();
      localDataStore.updateZone(zId, {
        quarryId: targetQuarryId,
        name: zoneName,
        code: zoneCode,
        status: zoneForm.status,
      });
      if (pendingZonePhotoFile) {
        try {
          const uploaded = await uploadZonePhoto({
            zoneId: zId,
            file: pendingZonePhotoFile,
            zoneCode,
            zoneName,
            quarryId: targetQuarryId,
            clientId: ownerClient?.id,
            clientCode: ownerClient?.code,
            clientName: ownerClient?.name,
          });
          localDataStore.updateZone(zId, {
            photoUrl: uploaded.photoUrl,
            photoFileName: uploaded.photoFileName,
          });
        } catch (err: unknown) {
          onNotify(
            'Aviso de Fotografía',
            err instanceof Error ? err.message : 'Se guardaron los datos de la zona, pero falló la subida de la foto.'
          );
        }
      } else if (removeZonePhoto) {
        await deleteZonePhotoServer(zId);
        localDataStore.updateZone(zId, {
          photoUrl: undefined,
          photoFileName: undefined,
        });
      }
      onNotify('Zona Actualizada', `Datos de "${zoneName}" actualizados.`);
    }

    setPendingZonePhotoFile(null);
    setRemoveZonePhoto(false);
    setShowZoneModal(false);
    await onRefreshData();
  };

  const handleDeleteZone = (z: Zone) => {
    const zSurveys = surveys.filter((s) => surveyHasZone(s, z.id));
    const exclusiveSurveys = zSurveys.filter(
      (s) => getSurveyZoneIds(s).filter((zId) => zId !== z.id).length === 0
    );
    const sharedSurveysCount = zSurveys.length - exclusiveSurveys.length;
    const exclusiveSurveyIds = new Set(exclusiveSurveys.map((s) => s.id));
    const zStockpiles = stockpiles.filter((st) => exclusiveSurveyIds.has(st.surveyId));
    const zQuarry = quarries.find((q) => q.id === z.quarryId);
    const zClient = zQuarry ? clients.find((c) => c.id === zQuarry.clientId) : undefined;
    const details: string[] = [
      `Se borrará la zona "${z.name}" (${z.code}) del registro de zonas.`,
      exclusiveSurveys.length > 0
        ? `Se eliminarán ${exclusiveSurveys.length} vuelo(s) exclusivos junto con sus archivos y carpetas.`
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
      details.push(`Se eliminarán ${zStockpiles.length} acopio(s) asociados.`);
    }

    setConfirmDialog({
      open: true,
      title: 'Eliminar Zona y Vuelos Vinculados',
      message: `¿Seguro que deseas eliminar la zona "${z.name}"?`,
      details,
      confirmLabel: 'Eliminar Zona',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        await cleanupZoneStorage({
          zone: z,
          quarry: zQuarry,
          client: zClient,
          surveys: exclusiveSurveys,
          stockpiles: zStockpiles,
        });
        const result = localDataStore.deleteZone(z.id);
        onNotify(
          'Zona Eliminada',
          result.deletedSurveysCount > 0
            ? `La zona "${z.name}" y sus ${result.deletedSurveysCount} vuelo(s) exclusivos han sido eliminados.`
            : `La zona "${z.name}" ha sido eliminada.`
        );
        await onRefreshData();
      },
    });
  };

  // --- FLIGHT (SURVEY) HANDLERS ---
  const openCreateFlight = (defaultZoneId?: number) => {
    let availableZones = headerScopedZones;
    if (
      availableZones.length === 0 &&
      activeHeaderQuarry &&
      isQuarrySingleZone(activeHeaderQuarry, zones)
    ) {
      localDataStore.updateQuarry(activeHeaderQuarry.id, { zoneMode: 'single' });
      availableZones = localDataStore.getZones().filter((z) => z.quarryId === activeHeaderQuarry.id);
      void onRefreshData();
    }
    if (availableZones.length === 0) {
      onNotify('Sin Zonas', 'Crea primero una zona o acopio para este cliente para registrar vuelos.');
      return;
    }
    const initialZoneId = defaultZoneId || availableZones[0].id;
    setFlightForm({
      id: 'new',
      zoneId: initialZoneId,
      zoneIds: [initialZoneId],
      flightCode: `VUE-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}`,
      surveyDate: new Date().toISOString().slice(0, 10),
      notes: 'Levantamiento fotogramétrico ordinario',
      droneModel: 'DJI Matrice 4E RTK',
      operator: 'INGEDRON',
      fillVolumeM3: 0,
      cutVolumeM3: 0,
      webUrl: '',
    });
    setFlightExistingPhotoUrl(undefined);
    setFlightExistingPhotoFileName(undefined);
    setFlightExistingZonePhotos({});
    setPendingFlightGeneralFile(null);
    setRemoveFlightGeneralPhoto(false);
    setPendingFlightZoneFiles({});
    setRemovedFlightZonePhotoIds(new Set());
    setShowFlightModal(true);
  };

  const openEditFlight = (s: Survey) => {
    const linkedZoneIds = getSurveyZoneIds(s);
    setFlightForm({
      id: s.id.toString(),
      zoneId: linkedZoneIds[0] ?? s.zoneId,
      zoneIds: linkedZoneIds,
      flightCode: s.flightCode,
      surveyDate: s.surveyDate,
      notes: s.notes || '',
      droneModel: s.droneModel || 'DJI Matrice 4E RTK',
      operator: s.operator || 'INGEDRON',
      fillVolumeM3: s.fillVolumeM3,
      cutVolumeM3: s.cutVolumeM3,
      webUrl: s.webUrl || '',
    });
    setFlightExistingPhotoUrl(s.photoUrl);
    setFlightExistingPhotoFileName(s.photoFileName);
    setFlightExistingZonePhotos(s.zonePhotos ? { ...s.zonePhotos } : {});
    setPendingFlightGeneralFile(null);
    setRemoveFlightGeneralPhoto(false);
    setPendingFlightZoneFiles({});
    setRemovedFlightZonePhotoIds(new Set());
    setShowFlightModal(true);
  };

  const handleSaveFlight = async (e: React.FormEvent) => {
    e.preventDefault();
    if (flightForm.zoneIds.length === 0) {
      onNotify('Zona Requerida', 'Selecciona al menos una zona para guardar el vuelo.');
      return;
    }
    const rawWebUrl = flightForm.webUrl.trim();
    const normalizedWebUrl = rawWebUrl ? normalizeFlightWebUrl(rawWebUrl) : undefined;
    if (rawWebUrl && !normalizedWebUrl) {
      onNotify('Enlace Web Inválido', 'Introduce una URL válida (por ejemplo, https://ejemplo.com/vuelo).');
      return;
    }

    const fill = Number(flightForm.fillVolumeM3) || 0;
    const cut = Number(flightForm.cutVolumeM3) || 0;

    try {
      let savedSurvey: Survey | null = null;
      const isCreating = flightForm.id === 'new';

      if (isCreating) {
        savedSurvey = localDataStore.createSurvey({
          zoneId: flightForm.zoneIds[0],
          zoneIds: flightForm.zoneIds,
          flightCode: flightForm.flightCode.trim(),
          surveyDate: flightForm.surveyDate.trim(),
          notes: flightForm.notes.trim(),
          droneModel: flightForm.droneModel.trim(),
          operator: flightForm.operator.trim(),
          fillVolumeM3: fill,
          cutVolumeM3: cut,
          webUrl: normalizedWebUrl,
          status: 'active',
        });
      } else {
        const fId = parseInt(flightForm.id, 10);
        savedSurvey = localDataStore.updateSurvey(fId, {
          zoneId: flightForm.zoneIds[0],
          zoneIds: flightForm.zoneIds,
          flightCode: flightForm.flightCode.trim(),
          surveyDate: flightForm.surveyDate.trim(),
          notes: flightForm.notes.trim(),
          droneModel: flightForm.droneModel.trim(),
          operator: flightForm.operator.trim(),
          webUrl: normalizedWebUrl ?? '',
        });
      }

      const hasPendingPhotoChanges =
        Boolean(pendingFlightGeneralFile) ||
        removeFlightGeneralPhoto ||
        Object.values(pendingFlightZoneFiles).some(Boolean) ||
        removedFlightZonePhotoIds.size > 0;

      if (savedSurvey && hasPendingPhotoChanges) {
        const ownerZone = zones.find((z) => z.id === flightForm.zoneIds[0]);
        const ownerQuarry = ownerZone ? quarries.find((q) => q.id === ownerZone.quarryId) : activeHeaderQuarry;
        const ownerClient =
          (ownerQuarry ? clients.find((c) => c.id === ownerQuarry.clientId) : null) ||
          effectiveHeaderClient ||
          undefined;

        const syncedPhotos = await syncFlightPhotosOnSave({
          survey: {
            ...savedSurvey,
            photoUrl: flightExistingPhotoUrl ?? savedSurvey.photoUrl,
            photoFileName: flightExistingPhotoFileName ?? savedSurvey.photoFileName,
            zonePhotos: flightExistingZonePhotos,
          },
          selectedZoneIds: flightForm.zoneIds,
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

        if (flightForm.zoneIds.length === 1 && ownerZone) {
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
        onNotify('Vuelo Creado', `Vuelo ${flightForm.flightCode.trim()} registrado correctamente.`);
      } else {
        onNotify('Vuelo Actualizado', `Cambios guardados en el vuelo ${flightForm.flightCode.trim()}.`);
      }

      setPendingFlightGeneralFile(null);
      setRemoveFlightGeneralPhoto(false);
      setPendingFlightZoneFiles({});
      setRemovedFlightZonePhotoIds(new Set());
      setShowFlightModal(false);
      await onRefreshData();
    } catch (err: unknown) {
      onNotify(
        'Error al Guardar Vuelo',
        err instanceof Error ? err.message : 'No se pudieron guardar los cambios o las fotografías del vuelo.'
      );
    }
  };

  const handleDeleteFlight = (s: Survey) => {
    const childStockpiles = stockpiles.filter((st) => st.surveyId === s.id);
    const fZone = getSurveyZones(s, zones)[0];
    const fQuarry = fZone ? quarries.find((q) => q.id === fZone.quarryId) : undefined;
    const fClient = fQuarry ? clients.find((c) => c.id === fQuarry.clientId) : undefined;
    setConfirmDialog({
      open: true,
      title: 'Eliminar Vuelo',
      message: `¿Borrar por completo el vuelo "${s.flightCode}" (${formatDateEu(s.surveyDate)})?`,
      details:
        childStockpiles.length > 0
          ? [`Se eliminarán sus ${childStockpiles.length} acopio(s), entregables y la carpeta del vuelo en el servidor.`]
          : ['Se eliminarán los entregables y la carpeta del vuelo en el servidor.'],
      confirmLabel: 'Eliminar Vuelo',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        await cleanupFlightStorage({
          flight: s,
          client: fClient,
          stockpiles: childStockpiles,
        });
        localDataStore.deleteSurvey(s.id);
        onNotify('Vuelo Eliminado', `El vuelo ${s.flightCode}, sus acopios y su directorio han sido eliminados.`);
        await onRefreshData();
      },
    });
  };

  // --- STOCKPILE (ACOPIO) HANDLERS ---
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
      setStockpileForm((prev) => ({
        ...prev,
        photoFileName: buildRenamedStockpilePhotoFileName(prev.name, prev.code, file.name),
      }));
    } catch (err: any) {
      onNotify('Imagen no válida', err.message || 'Selecciona una imagen JPG, PNG o WebP válida.');
    }
  };

  const handleQuickUploadStockpilePhoto = async (st: Stockpile, file: File | null | undefined) => {
    if (!file) return;
    try {
      setUploadingStockpilePhotoId(st.id);
      const ctx = resolveStockpileUploadContext(st.surveyId);
      const uploaded = await uploadStockpilePhoto({
        stockpileId: st.id,
        file,
        stockpileName: st.name,
        stockpileCode: st.code,
        ...ctx,
      });
      localDataStore.updateStockpile(st.id, {
        photoUrl: uploaded.photoUrl,
        photoFileName: uploaded.photoFileName,
      });
      await onRefreshData();
      onNotify('Fotografía Guardada', `Foto "${uploaded.photoFileName}" asociada al acopio ${st.name}.`);
    } catch (err: any) {
      onNotify('Error al Subir Foto', err.message || 'No se pudo subir la fotografía del acopio.');
    } finally {
      setUploadingStockpilePhotoId(null);
    }
  };

  const handleDownloadStockpilePhoto = async (
    st: Pick<Stockpile, 'id' | 'code' | 'name' | 'photoUrl' | 'photoFileName'>
  ) => {
    try {
      const fileName = await downloadStockpilePhoto(st);
      onNotify('Foto Descargada', `Fotografía "${fileName}" descargada correctamente.`);
    } catch (err: any) {
      onNotify('Error al Descargar Foto', err.message || 'No se pudo descargar la fotografía del acopio.');
    }
  };

  const openCreateStockpile = (defaultSurveyId?: number) => {
    const selectableSurveys = headerScopedSurveys.length > 0 ? headerScopedSurveys : quarryScopedSurveys;
    if (selectableSurveys.length === 0) {
      onNotify('Sin Vuelos', 'Crea primero un vuelo para este cliente para registrar acopios.');
      return;
    }
    const targetSurveyId = defaultSurveyId || selectableSurveys[0].id;
    const targetSurvey =
      selectableSurveys.find((s) => s.id === targetSurveyId) ||
      surveys.find((s) => s.id === targetSurveyId);
    const targetFlightZones = targetSurvey ? getSurveyZones(targetSurvey, zones) : [];
    clearPendingStockpilePhoto();
    setStockpileForm({
      id: 'new',
      surveyId: targetSurveyId,
      zoneId: targetFlightZones[0]?.id || 0,
      name: '',
      code: `ACO-${targetSurveyId}-${Math.floor(10 + Math.random() * 90)}`,
      stockpileType: 'stockpile',
      material: 'Grava caliza 12/20',
      densityTonM3: 1.68,
      costPerTonEur: '',
      baseElevationM: 115.0,
      areaM2: 2420,
      fillVolumeM3: 15000,
      cutVolumeM3: 0,
      notes: '',
      photoUrl: '',
      photoFileName: '',
    });
    setShowStockpileModal(true);
  };

  const openEditStockpile = (st: Stockpile) => {
    clearPendingStockpilePhoto();
    const fallbackArea = Math.max(
      25,
      Math.round(Math.max(Math.abs(st.fillVolumeM3 || 0), Math.abs(st.cutVolumeM3 || 0)) / 6.2)
    );
    const parentSurvey = surveys.find((s) => s.id === st.surveyId);
    const parentZones = parentSurvey ? getSurveyZones(parentSurvey, zones) : [];
    const resolvedZoneId =
      st.zoneId && st.zoneId > 0
        ? st.zoneId
        : parentZones.length === 1
          ? parentZones[0].id
          : 0;
    setStockpileForm({
      id: st.id.toString(),
      surveyId: st.surveyId,
      zoneId: resolvedZoneId,
      name: st.name,
      code: st.code,
      stockpileType: st.stockpileType || 'stockpile',
      material: st.material,
      densityTonM3: st.densityTonM3 || 1.68,
      costPerTonEur:
        typeof st.costPerTonEur === 'number' &&
        Number.isFinite(st.costPerTonEur) &&
        st.costPerTonEur >= 0
          ? String(st.costPerTonEur)
          : '',
      baseElevationM: st.baseElevationM ?? 115.0,
      areaM2: st.areaM2 ?? fallbackArea,
      fillVolumeM3: st.fillVolumeM3,
      cutVolumeM3: st.cutVolumeM3,
      notes: st.notes || '',
      photoUrl: st.photoUrl || '',
      photoFileName: st.photoFileName || '',
    });
    setShowStockpileModal(true);
  };

  const handleSaveStockpile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const density = Math.max(0.1, Number(stockpileForm.densityTonM3) || 1.68);
      const baseElev = Number(stockpileForm.baseElevationM) || 0;
      const areaM2 = Math.max(0, Math.round(Number(stockpileForm.areaM2) || 0));
      const fill = Number(stockpileForm.fillVolumeM3) || 0;
      const cut = Number(stockpileForm.cutVolumeM3) || 0;
      const rawCostStr = String(stockpileForm.costPerTonEur ?? '').trim().replace(',', '.');
      const parsedCostVal = rawCostStr === '' ? NaN : Number(rawCostStr);
      const nextCostPerTonEur =
        rawCostStr !== '' && Number.isFinite(parsedCostVal) && parsedCostVal >= 0
          ? Math.round(parsedCostVal * 100) / 100
          : undefined;
      const targetSurveyId = Number(stockpileForm.surveyId);
      const targetSurvey = surveys.find((s) => s.id === targetSurveyId);
      const validFlightZones = targetSurvey ? getSurveyZones(targetSurvey, zones) : [];
      const targetQuarryId = validFlightZones[0]?.quarryId;
      const targetQuarry =
        targetQuarryId !== undefined
          ? quarries.find((item) => item.id === targetQuarryId)
          : undefined;
      const sameQuarryZones =
        targetQuarryId !== undefined
          ? zones.filter(
              (z) =>
                z.quarryId === targetQuarryId &&
                (!targetQuarry ||
                  quarries.find((item) => item.id === z.quarryId)?.clientId ===
                    targetQuarry.clientId)
            )
          : validFlightZones;
      const candidateZoneId = Number(stockpileForm.zoneId) || 0;
      const resolvedZoneId =
        candidateZoneId > 0 && sameQuarryZones.some((z) => z.id === candidateZoneId)
          ? candidateZoneId
          : validFlightZones.length === 1
            ? validFlightZones[0].id
            : undefined;

      if (stockpileForm.id === 'new') {
        const created = localDataStore.createStockpile({
          surveyId: targetSurveyId,
          ...(resolvedZoneId !== undefined ? { zoneId: resolvedZoneId } : {}),
          name: stockpileForm.name.trim(),
          code: stockpileForm.code.trim() || `ACO-${targetSurveyId}-${Math.floor(10 + Math.random() * 90)}`,
          stockpileType: stockpileForm.stockpileType,
          material: stockpileForm.material.trim(),
          densityTonM3: density,
          costPerTonEur: nextCostPerTonEur,
          baseElevationM: baseElev,
          areaM2,
          fillVolumeM3: fill,
          cutVolumeM3: cut,
          notes: stockpileForm.notes.trim(),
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
        onNotify('Acopio Registrado', `Acopio "${stockpileForm.name.trim()}" añadido al vuelo.`);
      } else {
        const stId = parseInt(stockpileForm.id, 10);
        const prevStockpile = stockpiles.find((s) => s.id === stId);
        let nextPhotoUrl: string | undefined = stockpileForm.photoUrl || undefined;
        let nextPhotoFileName: string | undefined = stockpileForm.photoFileName || undefined;

        if (pendingStockpilePhotoFile) {
          const ctx = resolveStockpileUploadContext(targetSurveyId);
          const uploaded = await uploadStockpilePhoto({
            stockpileId: stId,
            file: pendingStockpilePhotoFile,
            stockpileName: stockpileForm.name.trim(),
            stockpileCode: stockpileForm.code.trim(),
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
          zoneId: resolvedZoneId,
          name: stockpileForm.name.trim(),
          code: stockpileForm.code.trim(),
          stockpileType: stockpileForm.stockpileType,
          material: stockpileForm.material.trim(),
          densityTonM3: density,
          costPerTonEur: nextCostPerTonEur,
          baseElevationM: baseElev,
          areaM2,
          fillVolumeM3: fill,
          cutVolumeM3: cut,
          notes: stockpileForm.notes.trim(),
          photoUrl: nextPhotoUrl,
          photoFileName: nextPhotoFileName,
        });
        onNotify('Acopio Actualizado', `Cubicación de "${stockpileForm.name.trim()}" guardada y totales del vuelo recalculados.`);
      }

      clearPendingStockpilePhoto();
      setShowStockpileModal(false);
      await onRefreshData();
    } catch (err: any) {
      onNotify('Error en Acopio', err.message || 'No se pudo guardar el acopio.');
    }
  };

  const handleQuickUpdateStockpileCost = async (
    st: Stockpile,
    nextCostPerTonEur: number | undefined
  ) => {
    try {
      const updated = localDataStore.updateStockpile(st.id, {
        costPerTonEur: nextCostPerTonEur,
      });
      await onRefreshData();
      if (updated) {
        if (nextCostPerTonEur !== undefined) {
          const totalCostEur =
            Math.round(Math.abs(updated.tonnageEst || 0) * nextCostPerTonEur * 100) / 100;
          onNotify(
            'Coste Actualizado',
            `${st.name}: ${formatEsNumber(nextCostPerTonEur, 2)} €/t → ${formatEsNumber(totalCostEur, 2)} €`
          );
        } else {
          onNotify('Coste Eliminado', `${st.name}: sin coste asignado`);
        }
      }
    } catch (err: any) {
      onNotify('Error de Coste', err.message || 'No se pudo actualizar el coste por tonelada.');
    }
  };

  const handleQuickMoveStockpileZone = async (st: Stockpile, targetZoneId: number) => {
    if (!isAdmin || !targetZoneId) return;
    const linkedSurvey = surveys.find((s) => s.id === st.surveyId);
    const currentZoneId =
      st.zoneId && st.zoneId > 0
        ? st.zoneId
        : linkedSurvey
          ? getSurveyZones(linkedSurvey, zones)[0]?.id
          : undefined;
    if (currentZoneId === targetZoneId) return;
    try {
      const result = localDataStore.moveStockpileToZone(st.id, targetZoneId);
      await onRefreshData();
      onNotify(
        'Zona del Acopio Actualizada',
        `"${st.name}" asignado a la zona "${result.targetZone.name}" (${result.targetZone.code}).${
          result.linkedFlightToZone
            ? ` El vuelo ${result.targetSurvey.flightCode} quedó vinculado también a esta zona.`
            : ''
        }`
      );
    } catch (err: any) {
      onNotify(
        'No se pudo cambiar la zona',
        err.message || 'Solo se puede mover un acopio dentro de la misma cantera y cliente.'
      );
    }
  };

  const [materialsCatalogVersion, setMaterialsCatalogVersion] = useState(0);

  useEffect(() => {
    const bump = () => setMaterialsCatalogVersion((v) => v + 1);
    window.addEventListener(MATERIALS_UPDATED_EVENT, bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener(MATERIALS_UPDATED_EVENT, bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  const handleQuickUpdateStockpileMaterial = async (
    st: Stockpile,
    selectedEntryId: string,
    clientCatalog: MaterialDensityEntry[]
  ) => {
    if (!isAdmin || !selectedEntryId || selectedEntryId === '__current__') return;

    if (selectedEntryId === '__unassigned__') {
      if ((st.material || '').trim().toLowerCase() === 'sin asignar') return;
      try {
        localDataStore.updateStockpile(st.id, {
          material: 'Sin asignar',
          densityTonM3: 1.0,
        });
        await onRefreshData();
        onNotify(
          'Material Actualizado',
          `"${st.name}" marcado como "Sin asignar" (1,00 t/m³).`
        );
      } catch (err: any) {
        onNotify('Error de Material', err.message || 'No se pudo actualizar el material del acopio.');
      }
      return;
    }

    const entry = clientCatalog.find((item) => item.id === selectedEntryId);
    if (!entry) return;
    const nextMaterialName = formatMaterialDisplayName(entry);
    const nextDensity = entry.defaultDensity;
    try {
      localDataStore.updateStockpile(st.id, {
        material: nextMaterialName,
        densityTonM3: nextDensity,
        ...(entry.costPerTonEur !== undefined ? { costPerTonEur: entry.costPerTonEur } : {}),
      });
      await onRefreshData();
      onNotify(
        'Material Actualizado',
        `"${st.name}" asignado a "${nextMaterialName}" (${formatEsNumber(nextDensity, 2)} t/m³).`
      );
    } catch (err: any) {
      onNotify('Error de Material', err.message || 'No se pudo actualizar el material del acopio.');
    }
  };

  const handleDeleteStockpile = (st: Stockpile) => {
    setConfirmDialog({
      open: true,
      title: 'Eliminar Acopio',
      message: `¿Seguro que deseas eliminar el acopio "${st.name}" (${st.code})?`,
      confirmLabel: 'Eliminar Acopio',
      onConfirm: async () => {
        setConfirmDialog((prev) => ({ ...prev, open: false }));
        try {
          localDataStore.deleteStockpile(st.id);
          await deleteStockpilePhotoServer(st.id);
          onNotify('Acopio Eliminado', `El acopio "${st.name}" ha sido eliminado y el vuelo actualizado.`);
          await onRefreshData();
        } catch (err: any) {
          onNotify('Operación No Permitida', err.message || 'Cada vuelo debe conservar al menos un acopio.');
        }
      },
    });
  };

  return (
    <section className="space-y-5">
      {/* Selector horizontal de subsecciones (mismo estilo que Tab 6) */}
      <div className="glass-panel p-2 rounded-2xl border border-gray-800 inline-flex flex-wrap gap-1.5 max-w-full">
        <button
          type="button"
          onClick={() => setSubTab('clients')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'clients'
              ? 'bg-blue-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <Building2 className="w-4 h-4" />
          <span>Clientes ({headerScopedClients.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('users')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'users'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <KeyRound className="w-4 h-4" />
          <span>Usuarios ({headerScopedUsers.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('quarries')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'quarries'
              ? 'bg-amber-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Explotaciones ({headerScopedQuarries.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('zones')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'zones'
              ? 'bg-cyan-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <Boxes className="w-4 h-4" />
          <span>Zonas ({headerScopedZones.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('flights')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'flights'
              ? 'bg-sky-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <Plane className="w-4 h-4" />
          <span>Vuelos ({quarryScopedSurveys.length})</span>
        </button>
        <button
          type="button"
          onClick={() => setSubTab('stockpiles')}
          className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-2 transition cursor-pointer whitespace-nowrap shrink-0 ${
            subTab === 'stockpiles'
              ? 'bg-indigo-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <Package className="w-4 h-4" />
          <span>Acopios ({headerScopedStockpiles.length})</span>
        </button>
      </div>

      <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-gray-800 space-y-5">
        {/* Header */}
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4 border-b border-gray-800 pb-4">
          <div className="min-w-0 space-y-1">
            <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <Users className="w-5 h-5 text-amber-500 shrink-0" /> Administración de Clientes, Usuarios y Explotaciones
            </h2>
            <p className="text-xs text-gray-400">
              Crea, edita o desactiva empresas concesionarias, credenciales de acceso de clientes y canteras asignadas.
            </p>
            <div className="flex flex-wrap items-center gap-1.5 mt-1">
              {effectiveHeaderClient ? (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200">
                  {effectiveHeaderClient.logoUrl ? (
                    <img
                      src={effectiveHeaderClient.logoUrl}
                      alt={effectiveHeaderClient.name}
                      className="w-4 h-4 rounded object-contain bg-white/95 p-0.5 shrink-0"
                    />
                  ) : (
                    <Building2 className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                  )}
                  <span>
                    Cliente: <strong className="text-white">{effectiveHeaderClient.name}</strong> ({effectiveHeaderClient.cif})
                  </span>
                </div>
              ) : (
                <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/30 text-[11px] text-blue-200">
                  <Building2 className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                  <span>
                    Cliente: <strong className="text-white">Todos ({clients.length})</strong>
                  </span>
                </div>
              )}

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-blue-500/10 border border-blue-500/30 text-[11px] text-blue-200">
                <Layers className="w-3.5 h-3.5 text-blue-400 shrink-0" />
                <span>
                  Explotación:{' '}
                  <strong className="text-white">
                    {activeHeaderQuarry
                      ? activeHeaderQuarry.name
                      : `Todas (${headerScopedQuarries.length})`}
                  </strong>
                </span>
              </div>

              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-[11px] text-emerald-200">
                <Plane className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  Vuelos:{' '}
                  <strong className="text-white">
                    {headerScopedSurveys.length === 0
                      ? 'Sin vuelos'
                      : isAllHeaderFlights
                        ? `Todos (${headerScopedSurveys.length})`
                        : headerScopedSurveys.length === 1
                          ? `${headerScopedSurveys[0].flightCode} (${formatDateEu(headerScopedSurveys[0].surveyDate)})`
                          : `${headerScopedSurveys.length} seleccionados`}
                  </strong>
                </span>
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full xl:w-auto xl:justify-end">
            {subTab === 'clients' && (
              <button
                type="button"
                onClick={openCreateClient}
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nuevo Cliente</span>
              </button>
            )}
            {subTab === 'users' && (
              <button
                type="button"
                onClick={openCreateUser}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <UserPlus className="w-4 h-4 shrink-0" />
                <span>Nuevo Usuario</span>
              </button>
            )}
            {subTab === 'quarries' && (
              <button
                type="button"
                onClick={() => openCreateQuarry()}
                className="px-3.5 py-2 bg-amber-600 hover:bg-amber-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nueva Explotación</span>
              </button>
            )}
            {subTab === 'zones' && !(activeHeaderQuarry && isQuarrySingleZone(activeHeaderQuarry, zones)) && (
              <button
                type="button"
                onClick={() => openCreateZone()}
                className="px-3.5 py-2 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nueva Zona</span>
              </button>
            )}
            {subTab === 'flights' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCsvImportMode('flights');
                    setShowCsvImportModal(true);
                  }}
                  className="px-3 py-2 bg-[#0b0f17] hover:bg-gray-800 text-emerald-300 border border-emerald-500/40 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                  <span>Importar / Modelo CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateFlight()}
                  className="px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Nuevo Vuelo</span>
                </button>
              </>
            )}
            {subTab === 'stockpiles' && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCsvImportMode('stockpiles');
                    setShowCsvImportModal(true);
                  }}
                  className="px-3 py-2 bg-[#0b0f17] hover:bg-gray-800 text-emerald-300 border border-emerald-500/40 text-xs font-semibold rounded-lg inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 shrink-0" />
                  <span>Importar / Modelo CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => openCreateStockpile()}
                  className="px-3.5 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center justify-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>Nuevo Acopio</span>
                </button>
              </>
            )}
          </div>
        </div>

        {/* Search bar & active section counter */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="text-xs text-gray-400">
            {subTab === 'clients' && `Listado de clientes (${sortedClients.length})`}
            {subTab === 'users' && `Cuentas y credenciales de acceso (${sortedUsers.length})`}
            {subTab === 'quarries' && `Explotaciones registradas (${sortedQuarries.length})`}
            {subTab === 'zones' && `Zonas operativas (${sortedZones.length})`}
            {subTab === 'flights' && `Vuelos y levantamientos (${sortedFlights.length})`}
            {subTab === 'stockpiles' && `Acopios cubicados (${sortedStockpiles.length})`}
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar por nombre, CIF, código o email..."
              className="w-full bg-[#0b0f17] border border-gray-700 focus:border-blue-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-500 outline-none"
            />
          </div>
        </div>

        {/* SUBTAB 1: CLIENTS */}
        {subTab === 'clients' && (
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full md:min-w-[820px] text-left text-xs md:text-sm border-collapse">
              <thead>
                <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                  <SortableTh label="Código" sortKey="code" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Razón Social" sortKey="name" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} className="px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh label="NIF / CIF" sortKey="cif" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Responsable / Contacto" sortKey="contactName" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Email & Teléfono" sortKey="contactEmail" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Explotaciones" sortKey="quarriesCount" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} align="center" className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh label="Usuarios" sortKey="usersCount" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} align="center" className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Visor 3D" sortKey="viewer3dEnabled" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} align="center" className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Visor Web" sortKey="webViewerEnabled" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} align="center" className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Aviso Prueba" sortKey="trialNoticeEnabled" sortState={tableSorts.clients} onSort={(k) => handleTableSort('clients', k)} align="center" className="hidden md:table-cell p-2.5 lg:p-3" />
                  <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/60">
                {sortedClients.length === 0 ? (
                  <tr>
                    <td colSpan={11} className="p-8 text-center text-gray-400">
                      No se encontraron clientes con ese criterio.
                    </td>
                  </tr>
                ) : (
                  sortedClients.map((c) => {
                    const clientQuarries = quarries.filter((item) => item.clientId === c.id);
                    const clientUsers = users.filter((u) => u.clientId === c.id);
                    const linuxFolder = buildClientFolderName(c.code, c.name, c.id);
                    return (
                      <tr key={c.id} className="odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a] transition">
                        <td className="hidden md:table-cell p-2.5 lg:p-3 whitespace-nowrap">
                          <span className="code-font text-[13px] font-semibold text-cyan-400">
                            {c.code || `C${100 + c.id}`}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3">
                          <div className="flex items-center gap-2 md:gap-3">
                            <label
                              className="w-8 h-8 md:w-10 md:h-10 rounded-xl bg-[#0b0f17] border border-gray-700 hover:border-blue-500 flex items-center justify-center overflow-hidden shrink-0 cursor-pointer relative group transition"
                              title="Haz clic para subir o cambiar el logo de este cliente"
                            >
                              {c.logoUrl ? (
                                <img
                                  src={c.logoUrl}
                                  alt={`Logo de ${c.name}`}
                                  className="w-full h-full object-contain p-0.5 bg-white/95"
                                />
                              ) : (
                                <Building2 className="w-4 h-4 text-blue-400" />
                              )}
                              <span className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 flex items-center justify-center transition">
                                <Upload className="w-3.5 h-3.5 text-white" />
                              </span>
                              <input
                                type="file"
                                accept="image/png,image/jpeg,image/webp,image/svg+xml"
                                className="hidden"
                                onChange={(e) => {
                                  const file = e.target.files?.[0];
                                  e.target.value = '';
                                  handleClientLogoUpload(file, c);
                                }}
                              />
                            </label>
                            <div className="min-w-0">
                              <div className="font-semibold text-white truncate max-w-[175px] sm:max-w-none">{c.name}</div>
                              <div className="sm:hidden flex flex-wrap items-center gap-1.5 text-[10px] text-gray-400 mt-0.5">
                                <span className="font-mono text-cyan-400">{c.code || `C${100 + c.id}`}</span>
                                <span>· {clientQuarries.length} expl.</span>
                                <span>· {clientUsers.length} usr.</span>
                                {c.trialNoticeEnabled && (
                                  <span className="text-amber-300 font-semibold">· Prueba 1 mes</span>
                                )}
                              </div>
                              <div
                                className="hidden md:block text-xs font-mono text-emerald-400/90 truncate max-w-[230px]"
                                title={`Carpeta en servidor: storage/${linuxFolder}`}
                              >
                                📁 storage/{linuxFolder}
                              </div>
                              {c.notes && (
                                <div className="hidden md:block text-xs text-gray-500 truncate max-w-[210px]" title={c.notes}>
                                  {c.notes}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 font-mono text-cyan-300">{c.cif}</td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-gray-200">{c.contactName}</td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3">
                          <div className="flex items-center gap-1.5 text-blue-400">
                            <Mail className="w-3.5 h-3.5 shrink-0" />
                            <span>{c.contactEmail}</span>
                          </div>
                          {c.phone && (
                            <div className="flex items-center gap-1.5 text-xs text-gray-400 mt-0.5">
                              <Phone className="w-3.5 h-3.5 shrink-0" />
                              <span>{c.phone}</span>
                            </div>
                          )}
                        </td>
                        <td className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3">
                          <div className="flex flex-wrap items-center justify-center gap-1.5 max-w-[240px] mx-auto">
                            <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 font-mono text-xs font-bold">
                              {clientQuarries.length}
                            </span>
                            {clientQuarries.map((cq) => (
                              <button
                                key={cq.id}
                                type="button"
                                onClick={() => openEditQuarry(cq)}
                                title={`Explotación exclusiva de ${c.name} (clic para editar)`}
                                className="hidden md:inline-block px-2 py-0.5 rounded bg-[#0b0f17] hover:bg-gray-800 text-gray-300 border border-gray-700 text-xs truncate max-w-[155px] transition cursor-pointer"
                              >
                                {cq.name}
                              </button>
                            ))}
                            <button
                              type="button"
                              onClick={() => openCreateQuarry(c.id)}
                              title={`Añadir nueva explotación a ${c.name}`}
                              className="px-2 py-0.5 rounded bg-amber-500/10 hover:bg-amber-500/20 text-amber-300 border border-amber-500/30 text-xs font-semibold inline-flex items-center gap-0.5 transition cursor-pointer"
                            >
                              <Plus className="w-3 h-3" /> <span className="hidden md:inline">Añadir</span>
                            </button>
                          </div>
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-center">
                          <span className="px-2 py-0.5 rounded bg-emerald-500/10 text-emerald-400 border border-emerald-500/30 font-mono text-xs">
                            {clientUsers.length}
                          </span>
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleClientViewer3d(c)}
                            title={
                              c.viewer3dEnabled
                                ? 'Visor 3D y Planos 2D activados para este cliente (clic para desactivar)'
                                : 'Visor 3D desactivado para este cliente (clic para activar)'
                            }
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition cursor-pointer ${c.viewer3dEnabled
                              ? 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40 hover:bg-cyan-500/30'
                              : 'bg-gray-800/80 text-gray-400 border-gray-700 hover:text-white'
                              }`}
                          >
                            <Box className="w-3.5 h-3.5" />
                            <span>{c.viewer3dEnabled ? 'Activado' : 'Inactivo'}</span>
                          </button>
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleClientWebViewer(c)}
                            title={
                              c.webViewerEnabled
                                ? 'Visor Web activado para este cliente (clic para desactivar)'
                                : 'Visor Web desactivado para este cliente (clic para activar)'
                            }
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition cursor-pointer ${c.webViewerEnabled
                              ? 'bg-sky-500/20 text-sky-300 border-sky-500/40 hover:bg-sky-500/30'
                              : 'bg-gray-800/80 text-gray-400 border-gray-700 hover:text-white'
                              }`}
                          >
                            <Globe className="w-3.5 h-3.5" />
                            <span>{c.webViewerEnabled ? 'Activado' : 'Inactivo'}</span>
                          </button>
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-center">
                          <button
                            type="button"
                            onClick={() => handleToggleClientTrialNotice(c)}
                            title={
                              c.trialNoticeEnabled
                                ? 'Aviso de versión de prueba (1 mes) activo al iniciar sesión (clic para desactivar)'
                                : 'Aviso de versión de prueba desactivado (clic para activar)'
                            }
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold border inline-flex items-center gap-1.5 transition cursor-pointer ${c.trialNoticeEnabled
                              ? 'bg-amber-500/20 text-amber-300 border-amber-500/40 hover:bg-amber-500/30'
                              : 'bg-gray-800/80 text-gray-400 border-gray-700 hover:text-white'
                              }`}
                          >
                            <Clock className="w-3.5 h-3.5" />
                            <span>{c.trialNoticeEnabled ? 'Activado' : 'Inactivo'}</span>
                          </button>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                          <div className="inline-flex items-center gap-1 md:gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditClient(c)}
                              className="p-1.5 sm:px-2.5 sm:py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 border border-gray-700 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                            >
                              <Edit className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteClient(c)}
                              className="p-1.5 sm:px-2 sm:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded text-[13px] transition cursor-pointer"
                              title="Eliminar Cliente"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* SUBTAB 2: PORTAL USERS */}
        {subTab === 'users' && (
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full md:min-w-[700px] text-left text-xs md:text-sm border-collapse">
              <thead>
                <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                  <SortableTh label="Nombre / Usuario" sortKey="displayName" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} className="px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh label="Email de Acceso" sortKey="email" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Contraseña" sortKey="password" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Rol" sortKey="role" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} className="px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh label="Empresa Asignada" sortKey="company" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Estado" sortKey="active" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} align="center" className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh label="Enlace Directo" sortKey="directLink" sortState={tableSorts.users} onSort={(k) => handleTableSort('users', k)} align="center" className="hidden lg:table-cell px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/60">
                {sortedUsers.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="p-8 text-center text-gray-400">
                      No hay usuarios que coincidan con la búsqueda.
                    </td>
                  </tr>
                ) : (
                  sortedUsers.map((u) => {
                    const linkedClient = u.clientId ? clients.find((c) => c.id === u.clientId) : null;
                    const isActive = u.active !== false;
                    const linkStatus = getDirectLinkStatus(u);
                    return (
                      <tr key={u.id} className="odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a] transition">
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 max-w-[175px] sm:max-w-none">
                          <div className="font-semibold text-white truncate">{u.displayName || u.username}</div>
                          <div className="code-font text-[11px] md:text-xs text-gray-400 truncate">
                            @{u.username || (u.email ? u.email.split('@')[0] : `user${u.id}`)}
                          </div>
                          {u.email && (
                            <div className="md:hidden text-[10px] font-mono text-cyan-300 truncate mt-0.5">{u.email}</div>
                          )}
                          {u.role === 'client' && linkStatus.state !== 'none' && (
                            <div className="lg:hidden mt-1">
                              <span
                                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-semibold border ${
                                  linkStatus.state === 'expired'
                                    ? 'bg-red-500/15 text-red-300 border-red-500/30'
                                    : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30'
                                }`}
                              >
                                <Link2 className="w-2.5 h-2.5" />
                                {linkStatus.shortLabel}
                              </span>
                            </div>
                          )}
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 font-mono text-cyan-300">
                          {u.email ? u.email : <span className="text-gray-500">—</span>}
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 font-mono text-gray-400">{u.password ? '••••••••' : '—'}</td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3">
                          {u.role === 'admin' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] md:text-xs font-semibold">
                              <ShieldCheck className="w-3 h-3 md:w-3.5 md:h-3.5" /> Admin
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-blue-500/15 text-blue-300 border border-blue-500/30 text-[11px] md:text-xs font-semibold">
                              <Building2 className="w-3 h-3 md:w-3.5 md:h-3.5" /> Cliente
                            </span>
                          )}
                        </td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-gray-300">
                          {u.role === 'admin' ? (
                            <span className="text-gray-400">Todas las explotaciones</span>
                          ) : linkedClient ? (
                            <div className="flex items-center gap-2">
                              {linkedClient.logoUrl ? (
                                <img
                                  src={linkedClient.logoUrl}
                                  alt={linkedClient.name}
                                  className="w-5 h-5 rounded object-contain bg-white/95 p-0.5 shrink-0"
                                />
                              ) : (
                                <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
                              )}
                              <span className="truncate max-w-[180px]">{linkedClient.name}</span>
                            </div>
                          ) : (
                            <span className="text-amber-400">Sin asignar</span>
                          )}
                        </td>
                        <td className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                          <span
                            className={`px-2 py-0.5 rounded text-xs font-semibold border ${isActive
                              ? 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                              : 'bg-red-500/15 text-red-400 border-red-500/30'
                              }`}
                          >
                            {isActive ? 'Activo' : 'Suspendido'}
                          </span>
                        </td>
                        <td className="hidden lg:table-cell px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                          {linkStatus.state === 'admin' ? (
                            <span className="text-xs text-gray-500">—</span>
                          ) : linkStatus.state === 'none' ? (
                            <span className="px-2 py-0.5 rounded text-xs font-medium bg-gray-800/80 text-gray-400 border border-gray-700/70">
                              Sin enlace
                            </span>
                          ) : linkStatus.state === 'expired' ? (
                            <span
                              title={linkStatus.detailLabel}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-red-500/15 text-red-300 border border-red-500/30"
                            >
                              <Clock className="w-3 h-3" /> {linkStatus.shortLabel}
                            </span>
                          ) : (
                            <span
                              title={linkStatus.detailLabel}
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded text-xs font-semibold bg-cyan-500/15 text-cyan-300 border border-cyan-500/30"
                            >
                              <Link2 className="w-3 h-3" /> {linkStatus.shortLabel}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                          <div className="inline-flex items-center gap-1 md:gap-1.5">
                            {u.role === 'client' && (
                              <button
                                type="button"
                                onClick={() => openDirectLinkModal(u)}
                                className="p-1.5 sm:px-2.5 sm:py-1 bg-cyan-600/15 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/35 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                                title="Generar o gestionar enlace de acceso directo sin contraseña"
                              >
                                <Link2 className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Enlace</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              className="p-1.5 sm:px-2.5 sm:py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 border border-gray-700 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                            >
                              <Edit className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteUser(u)}
                              className="p-1.5 sm:px-2 sm:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded text-[13px] transition cursor-pointer"
                              title="Eliminar Usuario"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* SUBTAB 3: QUARRIES */}
        {subTab === 'quarries' && (
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full md:min-w-[760px] text-left text-xs md:text-sm border-collapse">
              <thead>
                <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                  <SortableTh label="Código" sortKey="code" sortState={tableSorts.quarries} onSort={(k) => handleTableSort('quarries', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Explotación" sortKey="name" sortState={tableSorts.quarries} onSort={(k) => handleTableSort('quarries', k)} className="px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh
                    label={
                      <>
                        <span className="md:hidden">Cliente</span>
                        <span className="hidden md:inline">Cliente Propietario Único</span>
                      </>
                    }
                    sortKey="clientName"
                    sortState={tableSorts.quarries}
                    onSort={(k) => handleTableSort('quarries', k)}
                    className="px-2 py-2.5 md:p-2.5 lg:p-3"
                  />
                  <SortableTh label="Ubicación" sortKey="location" sortState={tableSorts.quarries} onSort={(k) => handleTableSort('quarries', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="CRS" sortKey="crs" sortState={tableSorts.quarries} onSort={(k) => handleTableSort('quarries', k)} className="hidden lg:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Zonas" sortKey="zonesCount" sortState={tableSorts.quarries} onSort={(k) => handleTableSort('quarries', k)} align="center" className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/60">
                {sortedQuarries.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="p-8 text-center text-gray-400">
                      No hay explotaciones registradas para este cliente o criterio de búsqueda.
                    </td>
                  </tr>
                ) : (
                  sortedQuarries.map((item) => {
                    const client = clients.find((c) => c.id === item.clientId);
                    const qZones = zones.filter((z) => z.quarryId === item.id);
                    const qIsSingleZone = isQuarrySingleZone(item, zones);
                    const effectiveCrs = item.crs?.trim() || DEFAULT_QUARRY_CRS;
                    return (
                      <tr key={item.id} className="odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a] transition">
                        <td className="hidden md:table-cell p-2.5 lg:p-3 whitespace-nowrap">
                          <span className="code-font text-[13px] font-semibold text-cyan-400">
                            {item.code}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 font-semibold text-white">
                          <div className="truncate max-w-[140px] sm:max-w-none">{item.name}</div>
                          <div className="md:hidden text-[10px] font-mono text-cyan-400 mt-0.5">
                            {item.code} · {qIsSingleZone ? 'Zona única' : `${qZones.length} zona${qZones.length === 1 ? '' : 's'}`}
                          </div>
                          <div className="lg:hidden text-[10px] text-emerald-300/90 mt-0.5 truncate max-w-[200px]" title={effectiveCrs}>
                            {effectiveCrs}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-gray-300 truncate max-w-[110px] sm:max-w-none">{client?.name || 'Sin cliente'}</td>
                        <td className="hidden md:table-cell p-2.5 lg:p-3 text-gray-400">
                          <span className="inline-flex items-center gap-1">
                            <MapPin className="w-3.5 h-3.5 text-blue-400" />
                            {item.location}
                          </span>
                        </td>
                        <td className="hidden lg:table-cell p-2.5 lg:p-3 text-emerald-300/90">
                          <span className="inline-flex items-center gap-1.5 text-xs font-mono">
                            <Globe className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                            <span className="truncate max-w-[220px]" title={effectiveCrs}>{effectiveCrs}</span>
                          </span>
                        </td>
                        <td className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                          {qIsSingleZone ? (
                            <span
                              className="px-2 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold whitespace-nowrap"
                              title="Explotación configurada en modo Zona única (sin división por zonas)"
                            >
                              Zona única
                            </span>
                          ) : (
                            <span className="px-2 py-0.5 rounded bg-blue-500/10 text-blue-400 text-xs font-mono">
                              {qZones.length}
                            </span>
                          )}
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                          <div className="inline-flex items-center gap-1 md:gap-1.5">
                            <button
                              type="button"
                              onClick={() => onSelectQuarry(item)}
                              className="px-2 py-1 md:px-2.5 md:py-1 bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 rounded text-[11px] md:text-[13px] font-medium transition cursor-pointer"
                            >
                              Abrir
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditQuarry(item)}
                              className="p-1.5 sm:px-2.5 sm:py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 border border-gray-700 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                            >
                              <Edit className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteQuarry(item)}
                              className="hidden sm:inline-flex p-1.5 sm:px-2 sm:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded text-[13px] transition cursor-pointer"
                              title="Eliminar Explotación"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* SUBTAB 4: ZONES */}
        {subTab === 'zones' && (
          <div className="space-y-3">
            {activeHeaderQuarry && isQuarrySingleZone(activeHeaderQuarry, zones) && (
              <div className="p-3.5 rounded-xl bg-emerald-950/35 border border-emerald-500/40 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                <div className="space-y-0.5">
                  <div className="font-bold text-emerald-300">
                    {activeHeaderQuarry.name} está configurada en modo Zona única (sin división por zonas)
                  </div>
                  <p className="text-gray-300 text-[11px]">
                    Los vuelos, acopios e informes PDF/Excel se muestran directamente a nivel de explotación sin separación ni columnas de zona.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    localDataStore.updateQuarry(activeHeaderQuarry.id, { zoneMode: 'multiple' });
                    onNotify('Modo Varias Zonas Activado', `${activeHeaderQuarry.name} ahora permite gestionar múltiples zonas.`);
                    await onRefreshData();
                  }}
                  className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white font-semibold rounded-lg text-xs whitespace-nowrap shrink-0 cursor-pointer transition"
                >
                  Cambiar a Varias Zonas
                </button>
              </div>
            )}
          <div className="overflow-x-auto -mx-1 px-1">
            <table className="w-full md:min-w-[680px] text-left text-xs md:text-sm border-collapse">
              <thead>
                <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                  <SortableTh label="Código" sortKey="code" sortState={tableSorts.zones} onSort={(k) => handleTableSort('zones', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                  <SortableTh label="Zona" sortKey="name" sortState={tableSorts.zones} onSort={(k) => handleTableSort('zones', k)} className="px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <SortableTh
                    label={
                      <>
                        <span className="md:hidden">Explotación</span>
                        <span className="hidden md:inline">Explotación / Cliente</span>
                      </>
                    }
                    sortKey="quarryName"
                    sortState={tableSorts.zones}
                    onSort={(k) => handleTableSort('zones', k)}
                    className="px-2 py-2.5 md:p-2.5 lg:p-3"
                  />
                  <SortableTh label="Vuelos" sortKey="surveysCount" sortState={tableSorts.zones} onSort={(k) => handleTableSort('zones', k)} align="center" className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3" />
                  <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">Acciones</th>
                  <th className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">Foto</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-800/60">
                {sortedZones.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="p-6 text-center text-gray-400">
                      No hay zonas que coincidan con la búsqueda.
                    </td>
                  </tr>
                ) : (
                  sortedZones.map((z) => {
                    const linkedQuarry = quarries.find((item) => item.id === z.quarryId);
                    const linkedClient = linkedQuarry
                      ? clients.find((c) => c.id === linkedQuarry.clientId)
                      : null;
                    const zSurveys = surveys.filter((s) => surveyHasZone(s, z.id));
                    const zSurveysCount = zSurveys.length;
                    const singleZoneFlightFallback = !z.photoUrl
                      ? zSurveys
                          .filter((s) => getSurveyZoneIds(s).length <= 1)
                          .slice()
                          .reverse()
                          .find((s) => Boolean(s.photoUrl || s.zonePhotos?.[z.id]?.photoUrl))
                      : undefined;
                    const resolvedZonePhotoUrl =
                      z.photoUrl ||
                      singleZoneFlightFallback?.photoUrl ||
                      singleZoneFlightFallback?.zonePhotos?.[z.id]?.photoUrl;
                    const resolvedZonePhotoFileName =
                      z.photoFileName ||
                      singleZoneFlightFallback?.photoFileName ||
                      singleZoneFlightFallback?.zonePhotos?.[z.id]?.photoFileName;
                    return (
                      <tr key={z.id} className="odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a] transition">
                        <td className="hidden md:table-cell p-2.5 lg:p-3 whitespace-nowrap">
                          <span className="code-font text-[13px] font-semibold text-cyan-400">
                            {z.code}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 font-semibold text-white">
                          <div className="truncate max-w-[130px] sm:max-w-none">{z.name}</div>
                          <div className="md:hidden text-[10px] font-mono text-cyan-400 mt-0.5">
                            {z.code} · {zSurveysCount} vuelo{zSurveysCount === 1 ? '' : 's'}
                          </div>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3">
                          <div className="text-gray-200 font-medium truncate max-w-[130px] sm:max-w-none">
                            {linkedQuarry?.name || `Explotación #${z.quarryId}`}
                          </div>
                          <div className="hidden md:block text-xs text-gray-400">
                            {linkedClient?.name || 'Sin cliente'}
                          </div>
                        </td>
                        <td className="hidden sm:table-cell px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                          <span className="px-2 py-0.5 rounded bg-sky-500/10 text-sky-400 text-xs font-mono">
                            {zSurveysCount}
                          </span>
                        </td>
                        <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                          <div className="inline-flex items-center gap-1 md:gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditZone(z)}
                              className="p-1.5 sm:px-2.5 sm:py-1 bg-gray-800 hover:bg-gray-700 text-cyan-300 border border-gray-700 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                            >
                              <Edit className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Editar</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => handleDeleteZone(z)}
                              className="p-1.5 sm:px-2 sm:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded text-[13px] transition cursor-pointer"
                              title="Eliminar Zona"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                        <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                          {resolvedZonePhotoUrl ? (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewZonePhoto({
                                  ...z,
                                  photoUrl: resolvedZonePhotoUrl,
                                  photoFileName: resolvedZonePhotoFileName,
                                })
                              }
                              className="inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg overflow-hidden border border-gray-700 hover:border-cyan-400 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                              title={`Ver fotografía de la zona ${z.name}`}
                            >
                              <img
                                src={getAuthenticatedPhotoSrc(resolvedZonePhotoUrl)}
                                alt={`Foto ${z.name}`}
                                className="w-full h-full object-cover"
                              />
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
          </div>
        )}

        {/* SUBTAB 5: FLIGHTS */}
        {subTab === 'flights' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0b0f17]/70 border border-gray-800 rounded-xl px-3 py-2 text-xs">
              <span className="text-gray-400">
                Carga masiva de vuelos por CSV{effectiveHeaderClient ? ` para ${effectiveHeaderClient.name}` : ''}.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const tplClient = effectiveHeaderClient || clients[0] || null;
                    const tplZones = effectiveHeaderClient || activeHeaderQuarry ? headerScopedZones : zones;
                    downloadFlightsCsvTemplate({ client: tplClient, zones: tplZones });
                    onNotify('Modelo CSV Vuelos Descargado', 'Plantilla CSV lista para completar e importar.');
                  }}
                  className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Descargar Modelo CSV Vuelos
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCsvImportMode('flights');
                    setShowCsvImportModal(true);
                  }}
                  className="px-2.5 py-1 bg-sky-600 hover:bg-sky-500 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" /> Importar Vuelos CSV
                </button>
              </div>
            </div>
            {(() => {
              const distinctAdminFlightZoneIds = new Set(
                sortedFlights.flatMap((s) => getSurveyZoneIds(s))
              );
              const showAdminFlightsZoneCol =
                headerScopedZones.length > 1 || distinctAdminFlightZoneIds.size > 1;
              return (
            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full md:min-w-[820px] text-left text-xs md:text-sm border-collapse">
                <thead>
                  <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                    <SortableTh label="Código" sortKey="flightCode" sortState={tableSorts.flights} onSort={(k) => handleTableSort('flights', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                    <SortableTh
                      label={
                        <>
                          <span className="md:hidden">Vuelo / Misión</span>
                          <span className="hidden md:inline">Misión</span>
                        </>
                      }
                      sortKey="mission"
                      sortState={tableSorts.flights}
                      onSort={(k) => handleTableSort('flights', k)}
                      className="px-2 py-2.5 md:p-2.5 lg:p-3"
                    />
                    <SortableTh label="Fecha" sortKey="surveyDate" sortState={tableSorts.flights} onSort={(k) => handleTableSort('flights', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                    {showAdminFlightsZoneCol && (
                      <SortableTh label="Zonas / Explotación" sortKey="zoneName" sortState={tableSorts.flights} onSort={(k) => handleTableSort('flights', k)} className="hidden md:table-cell p-2.5 lg:p-3" />
                    )}
                    <SortableTh label="Acopios" sortKey="stockpilesCount" sortState={tableSorts.flights} onSort={(k) => handleTableSort('flights', k)} align="center" className="px-2 py-2.5 md:p-2.5 lg:p-3" />
                    <th className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">Acciones</th>
                    <th className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">Foto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60">
                  {sortedFlights.length === 0 ? (
                    <tr>
                      <td colSpan={showAdminFlightsZoneCol ? 7 : 6} className="p-6 text-center text-gray-400">
                        No hay vuelos que coincidan con la búsqueda.
                      </td>
                    </tr>
                  ) : (
                    sortedFlights.map((s) => {
                      const linkedZoneIds = getSurveyZoneIds(s);
                      const linkedZones = getSurveyZones(s, zones);
                      const isSingleZoneFlight = linkedZoneIds.length <= 1;
                      const linkedZonesText = formatSurveyZonesLabel(s, zones);
                      const linkedQuarry = linkedZones[0]
                        ? quarries.find((item) => item.id === linkedZones[0].quarryId)
                        : null;
                      const childStockpiles = stockpiles.filter((st) => st.surveyId === s.id);
                      const zonePhotoEntries = Object.values(s.zonePhotos || {}).filter((zp) =>
                        Boolean(zp?.photoUrl)
                      );
                      const linkedZoneBasePhotos = linkedZones.filter((z) => Boolean(z.photoUrl));
                      const rowThumbUrl =
                        s.photoUrl ||
                        zonePhotoEntries[0]?.photoUrl ||
                        linkedZoneBasePhotos[0]?.photoUrl;
                      const totalFlightPhotosCount = isSingleZoneFlight
                        ? rowThumbUrl
                          ? 1
                          : 0
                        : (s.photoUrl ? 1 : 0) +
                          zonePhotoEntries.length +
                          linkedZoneBasePhotos.length;
                      return (
                        <tr key={s.id} className="odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a] transition">
                          <td className="hidden md:table-cell p-2.5 lg:p-3 whitespace-nowrap">
                            <span className="code-font text-[13px] font-semibold text-sky-300">
                              {s.flightCode}
                            </span>
                          </td>
                          <td className="px-2 py-2.5 md:p-2.5 lg:p-3 max-w-[165px] sm:max-w-none">
                            <div className="md:hidden text-[11px] font-mono text-sky-300 truncate">
                              {s.flightCode} · {formatDateEu(s.surveyDate)}
                            </div>
                            <div className="font-semibold text-white max-w-[165px] sm:max-w-[230px] truncate" title={s.notes || `Misión ${s.flightCode}`}>
                              {s.notes || `Misión ${s.flightCode}`}
                            </div>
                            {showAdminFlightsZoneCol && (
                              <div className="md:hidden text-[10px] text-cyan-300 truncate" title={linkedZonesText}>
                                {linkedZonesText || `Zona #${s.zoneId}`}
                              </div>
                            )}
                            <div className="hidden md:block text-xs text-gray-400 font-mono">
                              {s.droneModel}
                            </div>
                          </td>
                          <td className="hidden md:table-cell p-2.5 lg:p-3 text-gray-300 font-mono">
                            <span className="inline-flex items-center gap-1">
                              <Calendar className="w-3.5 h-3.5 text-sky-400" />
                              {formatDateEu(s.surveyDate)}
                            </span>
                          </td>
                          {showAdminFlightsZoneCol && (
                            <td className="hidden md:table-cell p-2.5 lg:p-3">
                              <div className="flex flex-wrap gap-1">
                                {linkedZones.length > 0 ? (
                                  linkedZones.map((lz) => {
                                    const hasZonePhoto =
                                      !isSingleZoneFlight && Boolean(s.zonePhotos?.[lz.id]?.photoUrl);
                                    return hasZonePhoto ? (
                                      <button
                                        type="button"
                                        key={lz.id}
                                        onClick={() =>
                                          setPreviewFlightPhotos({ flight: s, focusZoneId: lz.id })
                                        }
                                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0b0f17] hover:bg-cyan-950/60 border border-cyan-500/40 text-cyan-300 text-xs font-medium transition cursor-pointer"
                                        title={`Ver fotografía de la zona ${lz.name}`}
                                      >
                                        <span>{lz.name}</span>
                                        <Camera className="w-3 h-3 text-sky-400 shrink-0" />
                                      </button>
                                    ) : (
                                      <span
                                        key={lz.id}
                                        className="px-2 py-0.5 rounded bg-[#0b0f17] border border-gray-700 text-cyan-300 text-xs font-medium"
                                      >
                                        {lz.name}
                                      </span>
                                    );
                                  })
                                ) : (
                                  <span className="text-cyan-300 font-medium">{`Zona #${s.zoneId}`}</span>
                                )}
                              </div>
                              {linkedQuarry?.name && (
                                <div className="text-xs text-gray-400 mt-0.5">
                                  {linkedQuarry.name}
                                </div>
                              )}
                            </td>
                          )}
                          <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-center">
                            <div className="inline-flex flex-col items-center gap-1">
                              <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 font-mono text-[11px] md:text-xs font-bold whitespace-nowrap">
                                {childStockpiles.length} <span className="hidden md:inline">acopio{childStockpiles.length === 1 ? '' : 's'}</span>
                              </span>
                              <button
                                type="button"
                                onClick={() => openCreateStockpile(s.id)}
                                className="hidden md:inline text-xs text-indigo-400 hover:text-indigo-300 underline cursor-pointer"
                              >
                                + Añadir acopio
                              </button>
                            </div>
                          </td>
                          <td className="px-2 py-2.5 md:p-2.5 lg:p-3 text-right">
                            <div className="inline-flex items-center gap-1 md:gap-1.5">
                              {s.webUrl && onOpenFlightWeb && (
                                <button
                                  type="button"
                                  onClick={() => onOpenFlightWeb(s)}
                                  className="p-1.5 sm:px-2 sm:py-1 bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300 border border-cyan-500/40 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                                  title={`Abrir enlace web del vuelo (${s.webUrl})`}
                                >
                                  <Globe className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Web</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const firstZoneId = getSurveyZoneIds(s)[0];
                                  const q = linkedQuarry;
                                  setCopyStockpilesModal({
                                    open: true,
                                    clientId: q?.clientId ?? effectiveHeaderClient?.id,
                                    zoneId: firstZoneId,
                                    sourceSurveyId: s.id,
                                  });
                                }}
                                disabled={childStockpiles.length === 0}
                                className="p-1.5 sm:px-2 sm:py-1 bg-cyan-600/15 hover:bg-cyan-600/30 disabled:opacity-40 text-cyan-300 border border-cyan-500/30 rounded text-[13px] transition cursor-pointer"
                                title="Copiar acopios de este vuelo a otro vuelo (sin desmonte ni terraplén)"
                              >
                                <Copy className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => openEditFlight(s)}
                                className="p-1.5 sm:px-2.5 sm:py-1 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                              >
                                <Edit className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Editar</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteFlight(s)}
                                className="p-1.5 sm:px-2 sm:py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded text-[13px] transition cursor-pointer"
                                title="Eliminar Vuelo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                          <td className="px-1.5 py-2.5 md:p-2.5 lg:p-3 text-center">
                            {rowThumbUrl ? (
                              <button
                                type="button"
                                onClick={() => setPreviewFlightPhotos({ flight: s })}
                                className="relative inline-flex items-center justify-center w-9 h-9 md:w-10 md:h-10 rounded-lg overflow-hidden border border-gray-700 hover:border-sky-400 transition shrink-0 cursor-pointer bg-[#0b0f17]"
                                title={`Ver fotografías de ${s.flightCode} (${totalFlightPhotosCount})`}
                              >
                                <img
                                  src={getAuthenticatedPhotoSrc(rowThumbUrl)}
                                  alt={`Foto ${s.flightCode}`}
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
              );
            })()}
          </div>
        )}

        {/* SUBTAB 6: STOCKPILES (ACOPIOS) */}
        {subTab === 'stockpiles' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 bg-[#0b0f17]/70 border border-gray-800 rounded-xl px-3 py-2 text-xs">
              <span className="text-gray-400">
                Carga masiva de acopios y cubicaciones por CSV{effectiveHeaderClient ? ` para ${effectiveHeaderClient.name}` : ''}.
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const tplClient = effectiveHeaderClient || clients[0] || null;
                    const tplSurveys = headerScopedSurveys.length > 0 ? headerScopedSurveys : surveys;
                    downloadStockpilesCsvTemplate({ client: tplClient, surveys: tplSurveys });
                    onNotify('Modelo CSV Acopios Descargado', 'Plantilla CSV lista para completar e importar.');
                  }}
                  className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-indigo-300 border border-gray-700 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Descargar Modelo CSV Acopios
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCsvImportMode('stockpiles');
                    setShowCsvImportModal(true);
                  }}
                  className="px-2.5 py-1 bg-indigo-600 hover:bg-indigo-500 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                >
                  <Upload className="w-3.5 h-3.5" /> Importar Acopios CSV
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setCopyStockpilesModal({
                      open: true,
                      clientId: effectiveHeaderClient?.id,
                      sourceSurveyId:
                        headerScopedSurveys.length === 1 ? headerScopedSurveys[0].id : undefined,
                    })
                  }
                  className="px-2.5 py-1 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                  title="Copiar acopios sin desmonte ni terraplén a otro vuelo de la misma zona y cliente"
                >
                  <Copy className="w-3.5 h-3.5" /> Copiar Acopios a Vuelo
                </button>
              </div>
            </div>
            {/* Resumen sincronizado con selector de vuelos en cabecera */}
            <div className="bg-[#0b0f17]/70 border border-gray-800 rounded-xl px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-gray-400 flex items-center gap-1.5 text-[11px]">
                <Plane className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                Mostrando acopios de la selección en cabecera:{' '}
                <strong className="text-white">
                  {headerScopedSurveys.length === 0
                    ? 'Sin vuelos seleccionados'
                    : isAllHeaderFlights
                      ? `Todos los vuelos (${headerScopedSurveys.length})`
                      : headerScopedSurveys.length === 1
                        ? `${headerScopedSurveys[0].flightCode} (${formatDateEu(headerScopedSurveys[0].surveyDate)})`
                        : `${headerScopedSurveys.length} vuelos seleccionados`}
                </strong>
              </span>
              <span className="text-[11px] font-mono text-cyan-300 bg-cyan-500/10 border border-cyan-500/30 px-2 py-0.5 rounded">
                {sortedStockpiles.length} acopio{sortedStockpiles.length === 1 ? '' : 's'}
              </span>
            </div>

            {(() => {
              const adminTableColCount = 13;

              interface AdminZoneGroup {
                key: string;
                hasZone: boolean;
                label: string;
                codeLabel: string;
                quarryLabel: string;
                sortKey: string;
                zones: Zone[];
                items: typeof sortedStockpiles;
              }

              const groupsMap = new Map<string, AdminZoneGroup>();
              sortedStockpiles.forEach((st) => {
                const linkedSurvey = surveys.find((s) => s.id === st.surveyId);
                const linkedZones = getStockpileZones(st, linkedSurvey, zones);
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
                        .map((z) => quarries.find((q) => q.id === z.quarryId)?.name)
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
                    items: [],
                  };
                  groupsMap.set(key, grp);
                }
                grp.items.push(st);
              });

              const zoneGroups = Array.from(groupsMap.values()).sort((a, b) => {
                if (a.hasZone !== b.hasZone) return a.hasZone ? -1 : 1;
                const cmp = a.sortKey.localeCompare(b.sortKey, 'es', { numeric: true });
                return tableSorts.stockpiles?.key === 'zone' &&
                  tableSorts.stockpiles.direction === 'desc'
                  ? -cmp
                  : cmp;
              });
              const hasAnyZones = zoneGroups.some((g) => g.hasZone);
              const hasMultipleZoneGroups = zoneGroups.length > 1;

              const totalFill = sortedStockpiles.reduce((acc, st) => acc + st.fillVolumeM3, 0);
              const totalCut = sortedStockpiles.reduce((acc, st) => acc + st.cutVolumeM3, 0);
              const totalNet = totalFill - totalCut;
              const totalTon =
                Math.round(sortedStockpiles.reduce((acc, st) => acc + st.tonnageEst, 0) * 10) / 10;
              const hasAnyCost = sortedStockpiles.some(
                (st) =>
                  typeof st.costPerTonEur === 'number' &&
                  Number.isFinite(st.costPerTonEur) &&
                  st.costPerTonEur >= 0
              );
              const totalCostEur =
                Math.round(
                  sortedStockpiles.reduce((acc, st) => {
                    if (
                      typeof st.costPerTonEur === 'number' &&
                      Number.isFinite(st.costPerTonEur) &&
                      st.costPerTonEur >= 0
                    ) {
                      return acc + Math.abs(st.tonnageEst || 0) * st.costPerTonEur;
                    }
                    return acc;
                  }, 0) * 100
                ) / 100;

              return (
            <div className="overflow-x-auto -mx-1 px-1">
              <table className="w-full md:min-w-[1060px] text-left text-xs md:text-sm border-collapse">
                <thead>
                  <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-white uppercase font-bold tracking-wider text-[11px] md:text-xs">
                    <SortableTh label="Código" sortKey="code" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} className="hidden md:table-cell p-2.5 md:p-3" />
                    <SortableTh label="Acopio" sortKey="name" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} className="p-2 md:p-3" />
                    <SortableTh label="Vuelo Vinculado" sortKey="flight" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} className="hidden md:table-cell p-2.5 md:p-3" />
                    <SortableTh label="Zona / Explotación" sortKey="zone" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} className="hidden md:table-cell p-2.5 md:p-3" />
                    <SortableTh label="Material" sortKey="material" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} className="hidden md:table-cell p-2.5 md:p-3" />
                    <SortableTh label="Densidad" sortKey="density" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} align="right" className="hidden md:table-cell p-2.5 md:p-3 text-amber-300" />
                    <SortableTh label="Relleno" sortKey="fill" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} align="right" className="hidden md:table-cell p-2.5 md:p-3 text-emerald-400" />
                    <SortableTh label="Desmonte" sortKey="cut" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} align="right" className="hidden md:table-cell p-2.5 md:p-3 text-red-400" />
                    <SortableTh label="Neto / Ton." sortKey="net" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} align="right" className="p-2 md:p-3" />
                    <SortableTh label="Coste / t" sortKey="costPerTon" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} align="right" className="hidden md:table-cell p-2.5 md:p-3 text-amber-200" />
                    <SortableTh label="Coste Total" sortKey="totalCost" sortState={tableSorts.stockpiles} onSort={(k) => handleTableSort('stockpiles', k)} align="right" className="hidden md:table-cell p-2.5 md:p-3 text-emerald-300" />
                    <th className="p-2 md:p-3 text-right">Acciones</th>
                    <th className="hidden md:table-cell p-2.5 md:p-3 text-center">Foto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60">
                  {sortedStockpiles.length === 0 ? (
                    <tr>
                      <td colSpan={adminTableColCount} className="p-6 text-center text-gray-400">
                        No hay acopios que coincidan con la búsqueda.
                      </td>
                    </tr>
                  ) : (
                    zoneGroups.map((group) => {
                      const gFill = group.items.reduce((acc, st) => acc + st.fillVolumeM3, 0);
                      const gCut = group.items.reduce((acc, st) => acc + st.cutVolumeM3, 0);
                      const gNet = gFill - gCut;
                      const gTon =
                        Math.round(group.items.reduce((acc, st) => acc + st.tonnageEst, 0) * 10) / 10;
                      const gHasCost = group.items.some(
                        (st) =>
                          typeof st.costPerTonEur === 'number' &&
                          Number.isFinite(st.costPerTonEur) &&
                          st.costPerTonEur >= 0
                      );
                      const gTotalCost =
                        Math.round(
                          group.items.reduce((acc, st) => {
                            if (
                              typeof st.costPerTonEur === 'number' &&
                              Number.isFinite(st.costPerTonEur) &&
                              st.costPerTonEur >= 0
                            ) {
                              return acc + Math.abs(st.tonnageEst || 0) * st.costPerTonEur;
                            }
                            return acc;
                          }, 0) * 100
                        ) / 100;
                      const groupZonesWithPhoto = group.zones.filter((z) => Boolean(z.photoUrl));
                      const isSingleZoneGroup =
                        group.zones.length <= 1 &&
                        group.items.every((item) => {
                          const s = surveys.find((sv) => sv.id === item.surveyId);
                          return !s || getSurveyZoneIds(s).length <= 1;
                        });
                      const firstGroupFlightThumb = (() => {
                        for (const item of group.items) {
                          const s = surveys.find((sv) => sv.id === item.surveyId);
                          if (!s) continue;
                          const matchedZonePhoto = group.zones
                            .map((z) => ({
                              zoneId: z.id,
                              url: s.zonePhotos?.[z.id]?.photoUrl,
                            }))
                            .find((entry) => Boolean(entry.url));
                          if (matchedZonePhoto?.url) {
                            return {
                              survey: s,
                              url: matchedZonePhoto.url,
                              focusZoneId: matchedZonePhoto.zoneId,
                            };
                          }
                          if (s.photoUrl) {
                            return {
                              survey: s,
                              url: s.photoUrl,
                              focusZoneId: undefined,
                            };
                          }
                        }
                        return null;
                      })();

                      return (
                        <React.Fragment key={`admin-st-zone-${group.key}`}>
                          {hasAnyZones && (
                            <tr className="bg-cyan-950/30 border-y border-cyan-800/60">
                              <td colSpan={adminTableColCount} className="px-2.5 py-2 md:px-3">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                    <MapPin className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
                                    <span className="font-bold text-white">{group.label}</span>
                                    {group.codeLabel && (
                                      <>
                                        <span className="text-gray-500" aria-hidden="true">·</span>
                                        <span className="font-mono text-[11px] font-semibold text-cyan-300">
                                          {group.codeLabel}
                                        </span>
                                      </>
                                    )}
                                    {group.quarryLabel && (
                                      <>
                                        <span className="text-gray-500 hidden sm:inline" aria-hidden="true">·</span>
                                        <span className="text-[11px] text-gray-400 hidden sm:inline">
                                          {group.quarryLabel}
                                        </span>
                                      </>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-2 text-[11px] font-mono text-gray-300 tabular-nums shrink-0">
                                    <span>
                                      {group.items.length} {group.items.length === 1 ? 'acopio' : 'acopios'}
                                    </span>
                                    <span className="text-gray-500" aria-hidden="true">·</span>
                                    <span className="text-cyan-300 font-semibold">
                                      {formatEsNumber(gNet)} m³ ({formatEsNumber(gTon, 1)} t)
                                      {gHasCost ? ` · ${formatEsNumber(gTotalCost, 2)} €` : ''}
                                    </span>
                                    {!(isSingleZoneGroup && firstGroupFlightThumb) &&
                                      groupZonesWithPhoto.map((gz) => (
                                        <button
                                          key={`admin-grp-zone-thumb-${gz.id}`}
                                          type="button"
                                          onClick={() => setPreviewZonePhoto(gz)}
                                          className="w-7 h-7 rounded-md overflow-hidden border border-cyan-500/40 hover:border-cyan-300 transition shrink-0 cursor-pointer bg-[#0b0f17]"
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
                                        className="w-7 h-7 rounded-md overflow-hidden border border-sky-500/40 hover:border-sky-300 transition shrink-0 cursor-pointer bg-[#0b0f17]"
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

                          {group.items.map((st) => {
                            const linkedSurvey = surveys.find((s) => s.id === st.surveyId);
                            const linkedZones = getStockpileZones(st, linkedSurvey, zones);
                            const linkedZonesText = formatStockpileZonesLabel(st, linkedSurvey, zones);
                            const linkedQuarries = Array.from(
                              new Set(
                                linkedZones
                                  .map((z) => quarries.find((item) => item.id === z.quarryId)?.name)
                                  .filter((name): name is string => Boolean(name))
                              )
                            ).join(', ');
                            const firstLinkedQuarry =
                              linkedZones[0]?.quarryId !== undefined
                                ? quarries.find((item) => item.id === linkedZones[0].quarryId)
                                : undefined;
                            const rowClientId =
                              firstLinkedQuarry?.clientId ??
                              (activeHeaderClient?.id || null);
                            // Reference materialsCatalogVersion so catalog refreshes when edited in Tab 7
                            const rowMaterialCatalog =
                              materialsCatalogVersion >= 0
                                ? sortMaterialsAlphabetically(getClientMaterialDensityCatalog(rowClientId))
                                : [];
                            const normalizedRowMat = (st.material || '').trim().toLowerCase();
                            const matchedRowMaterialEntry = rowMaterialCatalog.find(
                              (item) =>
                                item.name.toLowerCase() === normalizedRowMat ||
                                (item.displayName &&
                                  item.displayName.trim().toLowerCase() === normalizedRowMat) ||
                                formatMaterialDisplayName(item).toLowerCase() === normalizedRowMat
                            );
                            const rowMaterialSelectValue =
                              normalizedRowMat === 'sin asignar'
                                ? '__unassigned__'
                                : matchedRowMaterialEntry
                                  ? matchedRowMaterialEntry.id
                                  : '__current__';
                            return (
                              <tr key={st.id} className="odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a] transition">
                                <td className="hidden md:table-cell p-2.5 md:p-3">
                                  <span className="code-font text-[13px] font-semibold text-indigo-300 whitespace-nowrap">
                                    {st.code}
                                  </span>
                                </td>
                                <td className="p-2 md:p-3">
                                  <div className="font-semibold text-white leading-tight">{st.name}</div>
                                  <div className="md:hidden mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                                    <span className="font-mono text-indigo-300 bg-indigo-500/10 border border-indigo-500/20 px-1.5 py-0.5 rounded">
                                      {st.code}
                                    </span>
                                    <span className="text-cyan-300 bg-cyan-500/10 border border-cyan-500/20 px-1.5 py-0.5 rounded">
                                      {linkedZonesText || 'Sin zona'}
                                    </span>
                                    {isAdmin ? (
                                      <select
                                        value={rowMaterialSelectValue}
                                        onChange={(e) =>
                                          void handleQuickUpdateStockpileMaterial(
                                            st,
                                            e.target.value,
                                            rowMaterialCatalog
                                          )
                                        }
                                        aria-label={`Cambiar material de ${st.name}`}
                                        className="max-w-[180px] bg-[#0b0f17] border border-blue-500/35 rounded px-1.5 py-0.5 text-[10px] font-medium text-blue-300 cursor-pointer focus:outline-none focus:ring-1 focus:ring-blue-400"
                                      >
                                        <option value="__unassigned__">Sin asignar</option>
                                        {rowMaterialSelectValue === '__current__' && (
                                          <option value="__current__">{st.material}</option>
                                        )}
                                        {rowMaterialCatalog.map((item) => (
                                          <option key={item.id} value={item.id}>
                                            {getMaterialOptionLabel(item)}
                                          </option>
                                        ))}
                                      </select>
                                    ) : (
                                      <span className="text-blue-300 bg-blue-500/10 border border-blue-500/20 px-1.5 py-0.5 rounded">
                                        {st.material} · {formatEsNumber(st.densityTonM3 || 1.68, 2)} t/m³
                                      </span>
                                    )}
                                  </div>
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3">
                                  <div className="font-mono text-sky-300 font-semibold">
                                    {linkedSurvey?.flightCode || `Vuelo #${st.surveyId}`}
                                  </div>
                                  <div className="text-xs text-gray-400 font-mono">
                                    {linkedSurvey?.surveyDate ? formatDateEu(linkedSurvey.surveyDate) : ''}
                                  </div>
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3">
                                  {(() => {
                                    const currentZoneId =
                                      st.zoneId && st.zoneId > 0
                                        ? st.zoneId
                                        : linkedZones[0]?.id || 0;
                                    const currentQuarryId = linkedZones[0]?.quarryId;
                                    const currentQuarry =
                                      currentQuarryId !== undefined
                                        ? quarries.find((item) => item.id === currentQuarryId)
                                        : undefined;
                                    const sameQuarryZones =
                                      currentQuarryId !== undefined
                                        ? zones.filter(
                                            (z) =>
                                              z.quarryId === currentQuarryId &&
                                              (!currentQuarry ||
                                                quarries.find((item) => item.id === z.quarryId)
                                                  ?.clientId === currentQuarry.clientId)
                                          )
                                        : [];
                                    return isAdmin && sameQuarryZones.length > 1 ? (
                                      <div className="space-y-1">
                                        <select
                                          value={currentZoneId}
                                          onChange={(e) => {
                                            const nextZId = parseInt(e.target.value, 10);
                                            if (nextZId > 0) {
                                              void handleQuickMoveStockpileZone(st, nextZId);
                                            }
                                          }}
                                          aria-label={`Cambiar zona de ${st.name}`}
                                          title="Cambiar acopio a otra zona dentro de la misma cantera y cliente"
                                          className="w-full max-w-[230px] bg-[#0b0f17] border border-cyan-500/35 hover:border-cyan-400/70 rounded-md px-2 py-1 text-xs font-medium text-cyan-300 cursor-pointer focus:outline-none focus:ring-1 focus:ring-cyan-400"
                                        >
                                          {currentZoneId === 0 && (
                                            <option value={0}>Seleccionar zona...</option>
                                          )}
                                          {sameQuarryZones.map((z) => (
                                            <option key={z.id} value={z.id}>
                                              {z.name} ({z.code})
                                            </option>
                                          ))}
                                        </select>
                                        <div className="text-[11px] text-gray-400 truncate max-w-[230px]">
                                          {linkedQuarries || 'Misma cantera'}
                                        </div>
                                      </div>
                                    ) : (
                                      <>
                                        <div className="text-cyan-300 font-medium">{linkedZonesText || 'Sin zona'}</div>
                                        <div className="text-xs text-gray-400">
                                          {linkedZones.map((z) => z.code).filter(Boolean).join(' · ')}
                                          {linkedQuarries ? ` · ${linkedQuarries}` : ''}
                                        </div>
                                      </>
                                    );
                                  })()}
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3">
                                  {isAdmin ? (
                                    <div className="inline-flex items-center gap-1.5 max-w-[250px] w-full">
                                      <select
                                        value={rowMaterialSelectValue}
                                        onChange={(e) =>
                                          void handleQuickUpdateStockpileMaterial(
                                            st,
                                            e.target.value,
                                            rowMaterialCatalog
                                          )
                                        }
                                        aria-label={`Cambiar material de ${st.name}`}
                                        title="Cambiar material del acopio (actualiza también la densidad y coste de referencia)"
                                        className={`w-full min-w-[165px] max-w-[215px] bg-[#0b0f17] border border-blue-500/35 hover:border-blue-400/70 rounded-md px-2 py-1 text-xs font-medium cursor-pointer focus:outline-none focus:ring-1 focus:ring-blue-400 ${
                                          rowMaterialSelectValue === '__unassigned__'
                                            ? 'text-gray-400 italic'
                                            : 'text-blue-300'
                                        }`}
                                      >
                                        <option value="__unassigned__">Sin asignar</option>
                                        {rowMaterialSelectValue === '__current__' && (
                                          <option value="__current__">{st.material}</option>
                                        )}
                                        {rowMaterialCatalog.map((item) => (
                                          <option key={item.id} value={item.id}>
                                            {getMaterialOptionLabel(item)}
                                          </option>
                                        ))}
                                      </select>
                                      <button
                                        type="button"
                                        onClick={() => openEditStockpile(st)}
                                        className="p-1 bg-gray-800/80 hover:bg-gray-700 text-blue-400 rounded border border-gray-700 transition shrink-0 cursor-pointer"
                                        title="Editar material personalizado y densidad avanzada"
                                        aria-label={`Editar material avanzado de ${st.name}`}
                                      >
                                        <Sliders className="w-3 h-3" />
                                      </button>
                                    </div>
                                  ) : (
                                    <span className="text-blue-400">{st.material}</span>
                                  )}
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3 text-right whitespace-nowrap">
                                  <div className="font-mono text-[13px] font-semibold text-amber-400">
                                    {formatEsNumber(st.densityTonM3 || 1.68, 2)} t/m³
                                  </div>
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3 text-right font-mono text-[13px] text-emerald-400 whitespace-nowrap">
                                  +{formatEsNumber(st.fillVolumeM3)} m³
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3 text-right font-mono text-[13px] text-red-400 whitespace-nowrap">
                                  -{formatEsNumber(st.cutVolumeM3)} m³
                                </td>
                                <td className="p-2 md:p-3 text-right font-mono whitespace-nowrap">
                                  <div className="text-blue-400 font-bold">{formatEsNumber(st.netVolumeM3)} m³</div>
                                  <div className="text-[11px] md:text-xs text-cyan-300">{formatEsNumber(st.tonnageEst)} t</div>
                                  <div className="md:hidden mt-1 flex flex-col items-end gap-0.5">
                                    <InlineCostCell
                                      compact
                                      value={st.costPerTonEur}
                                      stockpileName={st.name}
                                      onCommit={(nextCost) => handleQuickUpdateStockpileCost(st, nextCost)}
                                    />
                                    {typeof st.costPerTonEur === 'number' &&
                                      Number.isFinite(st.costPerTonEur) &&
                                      st.costPerTonEur >= 0 && (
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
                                  <div className="hidden md:block text-xs text-purple-300">
                                    {formatEsNumber(st.areaM2 ?? Math.round(Math.max(Math.abs(st.fillVolumeM3), Math.abs(st.cutVolumeM3)) / 6.2))} m²
                                  </div>
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                  <InlineCostCell
                                    value={st.costPerTonEur}
                                    stockpileName={st.name}
                                    onCommit={(nextCost) => handleQuickUpdateStockpileCost(st, nextCost)}
                                  />
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3 text-right font-mono whitespace-nowrap tabular-nums">
                                  {typeof st.costPerTonEur === 'number' &&
                                  Number.isFinite(st.costPerTonEur) &&
                                  st.costPerTonEur >= 0 ? (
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
                                <td className="p-2 md:p-3 text-right">
                                  <div className="inline-flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        const firstZone = linkedZones[0];
                                        const linkedQ = firstZone
                                          ? quarries.find((item) => item.id === firstZone.quarryId)
                                          : undefined;
                                        setCopyStockpilesModal({
                                          open: true,
                                          clientId: linkedQ?.clientId ?? effectiveHeaderClient?.id,
                                          zoneId: firstZone?.id,
                                          sourceSurveyId: st.surveyId,
                                          stockpileId: st.id,
                                        });
                                      }}
                                      className="px-2 py-1 bg-cyan-600/15 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/30 rounded text-xs md:text-[13px] transition cursor-pointer"
                                      title="Copiar este acopio a otro vuelo de la misma zona y cliente (sin desmonte ni terraplén)"
                                    >
                                      <Copy className="w-3.5 h-3.5" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditStockpile(st)}
                                      className="px-2 md:px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-indigo-300 border border-gray-700 rounded text-xs md:text-[13px] font-medium inline-flex items-center gap-1 transition cursor-pointer"
                                      title="Editar acopio"
                                    >
                                      <Edit className="w-3.5 h-3.5" /> <span className="hidden sm:inline">Editar</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteStockpile(st)}
                                      className="px-2 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded text-xs md:text-[13px] transition cursor-pointer"
                                      title="Eliminar Acopio"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </td>
                                <td className="hidden md:table-cell p-2.5 md:p-3 text-center">
                                  <div className="inline-flex items-center justify-center gap-1.5">
                                    {st.photoUrl && (
                                      <>
                                        <button
                                          type="button"
                                          onClick={() => setPreviewStockpilePhoto(st)}
                                          className="w-9 h-9 rounded-lg overflow-hidden border border-gray-700 hover:border-cyan-400 transition shrink-0 cursor-pointer"
                                          title={`Ver fotografía de ${st.name}`}
                                        >
                                          <img
                                            src={getAuthenticatedPhotoSrc(st.photoUrl)}
                                            alt={`Foto ${st.name}`}
                                            className="w-full h-full object-cover"
                                          />
                                        </button>
                                        <button
                                          type="button"
                                          onClick={() => handleDownloadStockpilePhoto(st)}
                                          className="px-2 py-1 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 rounded text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                                          title={`Descargar foto (${st.photoFileName || st.code})`}
                                        >
                                          <Download className="w-3.5 h-3.5" />
                                        </button>
                                      </>
                                    )}
                                    <label
                                      className={`px-2 py-1 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer ${
                                        uploadingStockpilePhotoId === st.id ? 'opacity-60 pointer-events-none' : ''
                                      }`}
                                      title={st.photoUrl ? 'Sustituir fotografía del acopio' : 'Subir fotografía del acopio'}
                                    >
                                      <Upload className="w-3.5 h-3.5" />
                                      <span>
                                        {uploadingStockpilePhotoId === st.id ? '...' : st.photoUrl ? '' : 'Subir'}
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
                                  </div>
                                </td>
                              </tr>
                            );
                          })}

                          {hasMultipleZoneGroups && (
                            <tr className="bg-[#0b0f17]/70 border-t border-gray-700/80 font-semibold">
                              <td className="hidden md:table-cell" />
                              <td className="p-2 md:px-3 md:py-2 text-left md:text-right text-cyan-300 text-[11px] md:text-xs">
                                Subtotal {group.label} ({group.items.length})
                              </td>
                              <td colSpan={4} className="hidden md:table-cell" />
                              <td className="hidden md:table-cell p-2 md:px-3 md:py-2 text-right font-mono text-xs text-emerald-400 whitespace-nowrap">
                                +{formatEsNumber(gFill)} m³
                              </td>
                              <td className="hidden md:table-cell p-2 md:px-3 md:py-2 text-right font-mono text-xs text-red-400 whitespace-nowrap">
                                -{formatEsNumber(gCut)} m³
                              </td>
                              <td className="p-2 md:px-3 md:py-2 text-right font-mono text-xs whitespace-nowrap">
                                <div className="text-blue-400">{formatEsNumber(gNet)} m³</div>
                                <div className="text-[11px] text-cyan-300">{formatEsNumber(gTon, 1)} t</div>
                                {gHasCost && (
                                  <div className="md:hidden text-[10px] text-emerald-300 font-semibold">
                                    {formatEsNumber(gTotalCost, 2)} €
                                  </div>
                                )}
                              </td>
                              <td className="hidden md:table-cell p-2 md:px-3 md:py-2 text-right font-mono text-xs text-gray-500">
                                —
                              </td>
                              <td className="hidden md:table-cell p-2 md:px-3 md:py-2 text-right font-mono text-xs text-emerald-300 font-semibold whitespace-nowrap tabular-nums">
                                {gHasCost ? `${formatEsNumber(gTotalCost, 2)} €` : '—'}
                              </td>
                              <td />
                              <td className="hidden md:table-cell" />
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })
                  )}
                </tbody>
                {sortedStockpiles.length > 0 && (
                  <tfoot className="bg-[#0b0f17]/90 font-bold border-t border-gray-700">
                    <tr>
                      <td className="hidden md:table-cell" />
                      <td className="p-2 md:p-3 text-left md:text-right text-gray-300 uppercase text-[11px] md:text-xs">
                        Totales ({sortedStockpiles.length} acopios):
                      </td>
                      <td colSpan={4} className="hidden md:table-cell" />
                      <td className="hidden md:table-cell p-2 md:p-3 text-right font-mono text-xs md:text-sm text-emerald-400 whitespace-nowrap">
                        +{formatEsNumber(totalFill)} m³
                      </td>
                      <td className="hidden md:table-cell p-2 md:p-3 text-right font-mono text-xs md:text-sm text-red-400 whitespace-nowrap">
                        -{formatEsNumber(totalCut)} m³
                      </td>
                      <td className="p-2 md:p-3 text-right font-mono text-xs md:text-sm whitespace-nowrap">
                        <div className="text-blue-400">{formatEsNumber(totalNet)} m³</div>
                        <div className="text-[11px] md:text-xs text-cyan-300">{formatEsNumber(totalTon, 1)} t</div>
                        {hasAnyCost && (
                          <div className="md:hidden text-[11px] text-emerald-300 font-semibold">
                            {formatEsNumber(totalCostEur, 2)} €
                          </div>
                        )}
                      </td>
                      <td className="hidden md:table-cell p-2 md:p-3 text-right font-mono text-xs md:text-sm text-gray-500">
                        —
                      </td>
                      <td className="hidden md:table-cell p-2 md:p-3 text-right font-mono text-xs md:text-sm text-emerald-300 whitespace-nowrap tabular-nums">
                        {hasAnyCost ? `${formatEsNumber(totalCostEur, 2)} €` : '—'}
                      </td>
                      <td />
                      <td className="hidden md:table-cell" />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
              );
            })()}
          </div>
        )}
      </div>

      {/* MODAL CREATE / EDIT CLIENT */}
      {showClientModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-lg p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Building2 className="w-5 h-5 text-blue-400" />
                {clientForm.id === 'new' ? 'Nuevo Cliente Concesionario' : 'Editar Datos del Cliente'}
              </h3>
              <button
                type="button"
                onClick={closeClientModal}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveClient} className="space-y-3 text-xs">
              {/* Client Logo Upload & Preview */}
              {(() => {
                const effectiveModalLogo =
                  clientLogoPreviewUrl || (!removeClientLogo ? clientForm.logoUrl : '');
                return (
                  <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-[#111827] border border-gray-700 flex items-center justify-center overflow-hidden shrink-0">
                        {effectiveModalLogo ? (
                          <img
                            src={effectiveModalLogo}
                            alt="Vista previa logo"
                            className="w-full h-full object-contain p-1 bg-white/95"
                          />
                        ) : (
                          <ImageIcon className="w-5 h-5 text-gray-500" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <div className="font-semibold text-white text-xs">Logo / Icono del Cliente</div>
                        <p className="text-[11px] text-gray-400">
                          PNG, JPG, WebP o SVG. Se guarda en la raíz de la carpeta del cliente.
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="px-2.5 py-1.5 bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{effectiveModalLogo ? 'Cambiar' : 'Subir Logo'}</span>
                        <input
                          type="file"
                          accept="image/png,image/jpeg,image/webp,image/svg+xml"
                          className="hidden"
                          onChange={(e) => {
                            const file = e.target.files?.[0];
                            e.target.value = '';
                            handleClientLogoUpload(file);
                          }}
                        />
                      </label>
                      {effectiveModalLogo && (
                        <button
                          type="button"
                          onClick={() => {
                            setPendingClientLogoFile(null);
                            setRemoveClientLogo(true);
                            setClientLogoPreviewUrl((prev) => {
                              if (prev.startsWith('blob:')) URL.revokeObjectURL(prev);
                              return '';
                            });
                            setClientForm({ ...clientForm, logoUrl: '' });
                          }}
                          className="px-2 py-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg text-[11px] font-medium transition cursor-pointer"
                          title="Quitar logo y usar icono por defecto"
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  </div>
                );
              })()}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Código de Cliente:</label>
                  <input
                    type="text"
                    required
                    value={clientForm.code}
                    onChange={(e) => setClientForm({ ...clientForm, code: e.target.value })}
                    placeholder="Ej. C110"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-cyan-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Razón Social / Empresa:</label>
                  <input
                    type="text"
                    required
                    value={clientForm.name}
                    onChange={(e) => setClientForm({ ...clientForm, name: e.target.value })}
                    placeholder="Ej. Hormigones y Gravas Madrid"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
                <div className="sm:col-span-2 bg-[#0b0f17]/75 border border-emerald-500/30 rounded-lg px-3 py-2 text-[11px] flex flex-wrap items-center justify-between gap-2">
                  <span className="text-gray-400">Carpeta Linux en servidor:</span>
                  <span className="font-mono text-emerald-400 font-semibold break-all">
                    storage/{buildClientFolderName(clientForm.code, clientForm.name)}
                  </span>
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">NIF / CIF:</label>
                  <input
                    type="text"
                    required
                    value={clientForm.cif}
                    onChange={(e) => setClientForm({ ...clientForm, cif: e.target.value })}
                    placeholder="B-45129384"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Teléfono:</label>
                  <input
                    type="text"
                    value={clientForm.phone}
                    onChange={(e) => setClientForm({ ...clientForm, phone: e.target.value })}
                    placeholder="+34 912 345 678"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Persona de Contacto:</label>
                  <input
                    type="text"
                    required
                    value={clientForm.contactName}
                    onChange={(e) => setClientForm({ ...clientForm, contactName: e.target.value })}
                    placeholder="Nombre y cargo técnico"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Email de Contacto:</label>
                  <input
                    type="email"
                    required
                    value={clientForm.contactEmail}
                    onChange={(e) => setClientForm({ ...clientForm, contactEmail: e.target.value })}
                    placeholder="tecnico@empresa.es"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block text-gray-300 font-medium mb-1">Notas / Contrato:</label>
                  <textarea
                    rows={2}
                    value={clientForm.notes}
                    onChange={(e) => setClientForm({ ...clientForm, notes: e.target.value })}
                    placeholder="Observaciones de campaña o periodicidad de vuelos..."
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
                <div className="sm:col-span-2 bg-[#0b0f17]/80 border border-cyan-500/30 rounded-xl p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-cyan-300 flex items-center gap-1.5">
                      <Box className="w-3.5 h-3.5" /> Acceso a Visor Fotogramétrico 3D y Planos 2D
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      Permite que los usuarios de este cliente exploren el MDE 3D, perfiles topográficos y ortofoto georreferenciada.
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={clientForm.viewer3dEnabled}
                      onChange={(e) =>
                        setClientForm({ ...clientForm, viewer3dEnabled: e.target.checked })
                      }
                      className="rounded border-gray-700 bg-[#111827] text-cyan-500 w-4 h-4"
                    />
                    <span>{clientForm.viewer3dEnabled ? 'Activado' : 'Desactivado'}</span>
                  </label>
                </div>
                <div className="sm:col-span-2 bg-[#0b0f17]/80 border border-sky-500/30 rounded-xl p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-sky-300 flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5" /> Acceso a Visor Web de Vuelos
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      Permite que los usuarios de este cliente accedan a la pestaña Visor Web y abran las páginas web asociadas a cada vuelo.
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={clientForm.webViewerEnabled}
                      onChange={(e) =>
                        setClientForm({ ...clientForm, webViewerEnabled: e.target.checked })
                      }
                      className="rounded border-gray-700 bg-[#111827] text-sky-500 w-4 h-4"
                    />
                    <span>{clientForm.webViewerEnabled ? 'Activado' : 'Desactivado'}</span>
                  </label>
                </div>
                <div className="sm:col-span-2 bg-[#0b0f17]/80 border border-amber-500/30 rounded-xl p-3 flex items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5" /> Aviso de Versión de Prueba al Iniciar Sesión (1 mes)
                    </div>
                    <div className="text-[11px] text-gray-400 mt-0.5">
                      Muestra un aviso al cliente al iniciar sesión informando de que es una versión de prueba por 1 mes y que contacte con <span className="text-amber-300 font-medium">admin@ingeodron.es</span> para ampliarla.
                    </div>
                  </div>
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-white cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={clientForm.trialNoticeEnabled}
                      onChange={(e) =>
                        setClientForm({ ...clientForm, trialNoticeEnabled: e.target.checked })
                      }
                      className="rounded border-gray-700 bg-[#111827] text-amber-500 w-4 h-4"
                    />
                    <span>{clientForm.trialNoticeEnabled ? 'Activado' : 'Desactivado'}</span>
                  </label>
                </div>
              </div>

              {clientForm.id === 'new' && (
                <div className="pt-2 border-t border-gray-800 space-y-2.5">
                  <label className="inline-flex items-center gap-2 text-xs font-semibold text-cyan-300 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={clientForm.createQuarryAndUser}
                      onChange={(e) =>
                        setClientForm({ ...clientForm, createQuarryAndUser: e.target.checked })
                      }
                      className="rounded border-gray-700 bg-[#0b0f17] text-blue-600"
                    />
                    Crear también explotación inicial y clave de acceso al portal
                  </label>

                  {clientForm.createQuarryAndUser && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-[#0b0f17]/70 p-3 rounded-xl border border-gray-800">
                      <div>
                        <label className="block text-gray-400 mb-1">Nombre Explotación (opcional):</label>
                        <input
                          type="text"
                          value={clientForm.quarryName}
                          onChange={(e) => setClientForm({ ...clientForm, quarryName: e.target.value })}
                          placeholder="Ej. Cantera San Rafael"
                          className="w-full bg-[#111827] border border-gray-700 rounded-lg p-2 text-white"
                        />
                      </div>
                      <div>
                        <label className="block text-gray-400 mb-1">Contraseña Portal Cliente (opcional):</label>
                        <input
                          type="text"
                          value={clientForm.userPassword}
                          onChange={(e) => setClientForm({ ...clientForm, userPassword: e.target.value })}
                          placeholder="Ej. clave2026"
                          className="w-full bg-[#111827] border border-gray-700 rounded-lg p-2 text-white font-mono"
                        />
                      </div>
                      <div className="sm:col-span-2">
                        <label className="block text-gray-400 mb-1">Sistema de Referencia (CRS):</label>
                        <input
                          type="text"
                          list="client-quarry-crs-suggestions"
                          value={clientForm.quarryCrs}
                          onChange={(e) => setClientForm({ ...clientForm, quarryCrs: e.target.value })}
                          placeholder="Ej. ETRS89 UTM Huso 30N (EPSG:25830)"
                          className="w-full bg-[#111827] border border-gray-700 rounded-lg p-2 text-white font-mono"
                        />
                        <datalist id="client-quarry-crs-suggestions">
                          {COMMON_CRS_OPTIONS.map((crsOption) => (
                            <option key={crsOption} value={crsOption} />
                          ))}
                        </datalist>
                      </div>
                      <div className="sm:col-span-2 space-y-1.5">
                        <label className="block text-gray-400">Estructura de Zonas de la Explotación:</label>
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => setClientForm({ ...clientForm, quarryZoneMode: 'multiple' })}
                            className={`px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                              clientForm.quarryZoneMode === 'multiple'
                                ? 'bg-cyan-600/20 border-cyan-500 text-white'
                                : 'bg-[#111827] border-gray-700 text-gray-300 hover:border-gray-500'
                            }`}
                          >
                            <div className="font-semibold text-[11px]">Varias zonas</div>
                            <div className="text-[10px] text-gray-400">Dividida en sectores/zonas</div>
                          </button>
                          <button
                            type="button"
                            onClick={() => setClientForm({ ...clientForm, quarryZoneMode: 'single' })}
                            className={`px-2.5 py-2 rounded-lg border text-left transition cursor-pointer ${
                              clientForm.quarryZoneMode === 'single'
                                ? 'bg-emerald-600/20 border-emerald-500 text-white'
                                : 'bg-[#111827] border-gray-700 text-gray-300 hover:border-gray-500'
                            }`}
                          >
                            <div className="font-semibold text-[11px]">Zona única (sin zonas)</div>
                            <div className="text-[10px] text-gray-400">Explotación directa sin zonas</div>
                          </button>
                        </div>
                      </div>
                      {clientForm.quarryZoneMode !== 'single' && (
                        <div className="sm:col-span-2">
                          <label className="block text-gray-400 mb-1">Zonas iniciales (separadas por comas):</label>
                          <input
                            type="text"
                            value={clientForm.zonesList}
                            onChange={(e) => setClientForm({ ...clientForm, zonesList: e.target.value })}
                            className="w-full bg-[#111827] border border-gray-700 rounded-lg p-2 text-white"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={closeClientModal}
                  className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-500 text-white font-bold rounded-lg shadow cursor-pointer"
                >
                  {clientForm.id === 'new' ? 'Crear Cliente' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CREATE / EDIT PORTAL USER */}
      {showUserModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <KeyRound className="w-5 h-5 text-emerald-400" />
                {userForm.id === 'new' ? 'Nuevo Usuario de Acceso' : 'Editar Datos de Usuario'}
              </h3>
              <button
                type="button"
                onClick={() => setShowUserModal(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveUser} className="space-y-3 text-xs">
              {userFormError && (
                <div
                  role="alert"
                  className="p-2.5 bg-red-950/70 border border-red-800 text-red-200 rounded-lg text-xs flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{userFormError}</span>
                </div>
              )}

              <div>
                <label className="block text-gray-300 font-medium mb-1">Nombre Completo / Etiqueta:</label>
                <input
                  type="text"
                  required
                  value={userForm.displayName}
                  onChange={(e) => setUserForm({ ...userForm, displayName: e.target.value })}
                  placeholder="Ej. Elena Ramos — Gravas Madrid"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Usuario:</label>
                  <input
                    type="text"
                    required
                    value={userForm.username}
                    onChange={(e) => {
                      setUserForm({ ...userForm, username: e.target.value });
                      if (userFormError) setUserFormError('');
                    }}
                    placeholder="eramos"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Correo electrónico (opcional):</label>
                  <input
                    type="email"
                    value={userForm.email}
                    onChange={(e) => {
                      setUserForm({ ...userForm, email: e.target.value });
                      if (userFormError) setUserFormError('');
                    }}
                    placeholder="usuario@empresa.es (opcional)"
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Contraseña de Acceso:</label>
                <div className="relative">
                  <input
                    type={showUserPass ? 'text' : 'password'}
                    required={userForm.id === 'new'}
                    value={userForm.password}
                    onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                    placeholder={
                      userForm.id === 'new'
                        ? 'Mínimo 4 caracteres'
                        : 'Dejar en blanco para mantener la actual'
                    }
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 pr-9 text-white font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowUserPass((p) => !p)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 hover:text-white cursor-pointer"
                  >
                    {showUserPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Rol en el Portal:</label>
                  <select
                    value={userForm.role}
                    onChange={(e) => setUserForm({ ...userForm, role: e.target.value as 'admin' | 'client' })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                  >
                    <option value="client">Cliente (Explotación asignada)</option>
                    <option value="admin">Administrador Técnico</option>
                  </select>
                </div>

                {userForm.role === 'client' && (
                  <div>
                    <label className="block text-gray-300 font-medium mb-1">Empresa / Cliente Asignado:</label>
                    <select
                      value={userForm.clientId}
                      onChange={(e) => setUserForm({ ...userForm, clientId: parseInt(e.target.value, 10) })}
                      className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                    >
                      {clients.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-gray-300 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={userForm.active}
                  onChange={(e) => setUserForm({ ...userForm, active: e.target.checked })}
                  className="rounded border-gray-700 bg-[#0b0f17] text-emerald-500"
                />
                Cuenta habilitada para iniciar sesión
              </label>

              {userForm.id !== 'new' && userForm.role === 'client' && (
                <div className="pt-2 border-t border-gray-800/80 flex items-center justify-between gap-2">
                  <span className="text-[11px] text-gray-400">
                    ¿Acceso directo por URL sin contraseña?
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      const edited = users.find((item) => item.id.toString() === userForm.id);
                      setShowUserModal(false);
                      if (edited) openDirectLinkModal(edited);
                    }}
                    className="px-2.5 py-1.5 bg-cyan-600/15 hover:bg-cyan-600/30 text-cyan-300 border border-cyan-500/35 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    <Link2 className="w-3.5 h-3.5" /> Gestionar Enlace
                  </button>
                </div>
              )}

              <div className="pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowUserModal(false)}
                  className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg shadow cursor-pointer"
                >
                  {userForm.id === 'new' ? 'Crear Usuario' : 'Guardar Usuario'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL DIRECT ACCESS LINK (CLIENT USERS ONLY) */}
      {(() => {
        const directLinkUser =
          directLinkUserId !== null
            ? users.find((u) => u.id === directLinkUserId) || null
            : null;
        if (!directLinkUser) return null;

        const linkStatus = getDirectLinkStatus(directLinkUser);
        const linkedClient = directLinkUser.clientId
          ? clients.find((c) => c.id === directLinkUser.clientId)
          : null;

        return (
          <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
            <div className="glass-panel w-full max-w-lg p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
              <div className="flex items-center justify-between border-b border-gray-800 pb-3">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center shrink-0">
                    <Link2 className="w-4 h-4 text-cyan-400" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-bold text-white text-base truncate">
                      Enlace de Acceso Directo
                    </h3>
                    <p className="text-[11px] text-gray-400 truncate">
                      {directLinkUser.displayName || `@${directLinkUser.username}`}
                      {linkedClient ? ` · ${linkedClient.name}` : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDirectLinkUserId(null)}
                  className="text-gray-400 hover:text-white cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div
                className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                  linkStatus.state === 'expired'
                    ? 'bg-red-950/40 border-red-800/60 text-red-200'
                    : linkStatus.state === 'active' || linkStatus.state === 'unlimited'
                      ? 'bg-cyan-950/35 border-cyan-700/50 text-cyan-100'
                      : 'bg-[#0b0f17] border-gray-800 text-gray-300'
                }`}
              >
                <Clock className="w-4 h-4 shrink-0 mt-0.5 text-cyan-400" />
                <div className="space-y-0.5">
                  <div className="font-semibold">
                    Estado actual: {linkStatus.shortLabel}
                  </div>
                  <div className="text-[11px] opacity-85">{linkStatus.detailLabel}</div>
                </div>
              </div>

              {directLinkError && (
                <div
                  role="alert"
                  className="p-2.5 bg-red-950/70 border border-red-800 text-red-200 rounded-lg text-xs flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                  <span>{directLinkError}</span>
                </div>
              )}

              <div className="space-y-2.5 text-xs">
                <label className="block text-gray-300 font-semibold">
                  Periodo de validez del nuevo enlace:
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {[
                    { value: '1' as const, label: '24 horas (1 día)' },
                    { value: '7' as const, label: '7 días' },
                    { value: '30' as const, label: '30 días' },
                    { value: '90' as const, label: '90 días (3 meses)' },
                    { value: '365' as const, label: '1 año (365 días)' },
                    { value: 'unlimited' as const, label: 'Sin caducidad' },
                    { value: 'custom' as const, label: 'Personalizado…' },
                  ].map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setDirectLinkValidityPreset(opt.value)}
                      className={`px-2.5 py-2 rounded-lg border text-left font-medium transition cursor-pointer ${
                        directLinkValidityPreset === opt.value
                          ? 'bg-cyan-600/25 border-cyan-400 text-cyan-200'
                          : 'bg-[#0b0f17] border-gray-700/80 text-gray-300 hover:border-gray-500'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {directLinkValidityPreset === 'custom' && (
                  <div className="flex items-center gap-2 pt-1">
                    <label className="text-gray-300 shrink-0">Días de validez:</label>
                    <input
                      type="number"
                      min={1}
                      max={3650}
                      value={directLinkCustomDays}
                      onChange={(e) => setDirectLinkCustomDays(e.target.value)}
                      className="w-28 bg-[#0b0f17] border border-gray-700 rounded-lg px-2.5 py-1.5 text-white font-mono"
                    />
                    <span className="text-[11px] text-gray-400">(máx. 3650 días)</span>
                  </div>
                )}

                <p className="text-[11px] text-gray-400 leading-relaxed">
                  Al generar un enlace nuevo se invalidará automáticamente cualquier enlace anterior emitido para este usuario. El cliente accederá directamente a sus explotaciones sin escribir usuario ni contraseña.
                </p>
              </div>

              {directLinkGeneratedUrl && (
                <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-600/45 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-emerald-300">
                      Enlace listo para compartir con el cliente:
                    </span>
                    {directLinkCopied && (
                      <span className="text-emerald-300 font-semibold inline-flex items-center gap-1">
                        <Check className="w-3.5 h-3.5" /> Copiado
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={directLinkGeneratedUrl}
                      onFocus={(e) => e.currentTarget.select()}
                      className="flex-1 bg-[#070a10] border border-gray-700 rounded-lg px-2.5 py-2 text-[11px] font-mono text-cyan-200 select-all"
                    />
                    <button
                      type="button"
                      onClick={() => copyDirectLinkUrl(directLinkGeneratedUrl)}
                      className="px-3 py-2 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                    >
                      {directLinkCopied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                      Copiar
                    </button>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-gray-800 flex flex-wrap items-center justify-between gap-2">
                <div>
                  {Boolean(directLinkUser.directLinkTokenId) && (
                    <button
                      type="button"
                      disabled={isDirectLinkBusy}
                      onClick={() => handleRevokeDirectLink(directLinkUser)}
                      className="px-3 py-2 bg-red-500/15 hover:bg-red-500/25 disabled:opacity-50 text-red-300 border border-red-500/35 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Ban className="w-3.5 h-3.5" /> Revocar Enlace
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setDirectLinkUserId(null)}
                    className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg text-xs cursor-pointer"
                  >
                    Cerrar
                  </button>
                  <button
                    type="button"
                    disabled={isDirectLinkBusy}
                    onClick={() => handleGenerateDirectLink(directLinkUser)}
                    className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white font-bold rounded-lg shadow text-xs inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {directLinkUser.directLinkTokenId ? (
                      <RefreshCw className="w-3.5 h-3.5" />
                    ) : (
                      <Link2 className="w-3.5 h-3.5" />
                    )}
                    {directLinkUser.directLinkTokenId
                      ? 'Regenerar y Copiar Enlace'
                      : 'Generar y Copiar Enlace'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* MODAL CREATE / EDIT QUARRY */}
      {showQuarryModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Layers className="w-5 h-5 text-amber-400" />
                {quarryForm.id === 'new' ? 'Nueva Explotación' : 'Editar Explotación'}
              </h3>
              <button
                type="button"
                onClick={() => setShowQuarryModal(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveQuarry} className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-300 font-medium mb-1">
                  Cliente Propietario Único (obligatorio):
                </label>
                <select
                  required
                  value={quarryForm.clientId}
                  onChange={(e) => setQuarryForm({ ...quarryForm, clientId: parseInt(e.target.value, 10) })}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                >
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.cif})
                    </option>
                  ))}
                </select>
                <p className="text-[11px] text-gray-400 mt-1">
                  Cada explotación pertenece exclusivamente a un único cliente. Un mismo cliente puede tener varias explotaciones asignadas.
                </p>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Nombre de la Explotación:</label>
                <input
                  type="text"
                  required
                  value={quarryForm.name}
                  onChange={(e) => setQuarryForm({ ...quarryForm, name: e.target.value })}
                  placeholder="Ej. Cantera El Peñón"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Código:</label>
                <input
                  type="text"
                  required
                  value={quarryForm.code}
                  onChange={(e) => setQuarryForm({ ...quarryForm, code: e.target.value })}
                  placeholder="CAN-01"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Ubicación:</label>
                <input
                  type="text"
                  required
                  value={quarryForm.location}
                  onChange={(e) => setQuarryForm({ ...quarryForm, location: e.target.value })}
                  placeholder="Municipio - Provincia"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">
                  Sistema de Referencia (CRS):
                </label>
                <input
                  type="text"
                  list="quarry-crs-suggestions"
                  value={quarryForm.crs}
                  onChange={(e) => setQuarryForm({ ...quarryForm, crs: e.target.value })}
                  placeholder="Ej. ETRS89 UTM Huso 30N (EPSG:25830)"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                />
                <datalist id="quarry-crs-suggestions">
                  {COMMON_CRS_OPTIONS.map((crsOption) => (
                    <option key={crsOption} value={crsOption} />
                  ))}
                </datalist>
                <p className="text-[11px] text-gray-400 mt-1">
                  Puedes elegir uno estándar de la lista o introducir cualquier código EPSG / CRS personalizado.
                </p>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1.5">
                  Estructura de Zonas:
                </label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setQuarryForm({ ...quarryForm, zoneMode: 'multiple' })}
                    className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                      quarryForm.zoneMode === 'multiple'
                        ? 'bg-cyan-600/20 border-cyan-500 text-white'
                        : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                    }`}
                  >
                    <div className="font-semibold text-xs">Varias zonas</div>
                    <div className="text-[10px] text-gray-400 mt-0.5 leading-snug">
                      Gestión y desglose por zonas independientes.
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuarryForm({ ...quarryForm, zoneMode: 'single' })}
                    className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                      quarryForm.zoneMode === 'single'
                        ? 'bg-emerald-600/20 border-emerald-500 text-white'
                        : 'bg-[#0b0f17] border-gray-700 text-gray-300 hover:border-gray-500'
                    }`}
                  >
                    <div className="font-semibold text-xs">Zona única (sin zonas)</div>
                    <div className="text-[10px] text-gray-400 mt-0.5 leading-snug">
                      Sin división por zonas en tablas ni informes.
                    </div>
                  </button>
                </div>
                {quarryForm.id !== 'new' &&
                  quarryForm.zoneMode === 'single' &&
                  zones.filter((z) => z.quarryId === parseInt(quarryForm.id, 10)).length > 1 && (
                    <p className="mt-1.5 text-[11px] text-amber-300 bg-amber-500/10 border border-amber-500/30 rounded-lg px-2.5 py-1.5">
                      Al guardar en modo Zona única, todos los vuelos y acopios de sus{' '}
                      {zones.filter((z) => z.quarryId === parseInt(quarryForm.id, 10)).length} zonas se
                      consolidarán automáticamente en la explotación sin perder ningún dato.
                    </p>
                  )}
              </div>

              <div className="pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowQuarryModal(false)}
                  className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-amber-600 hover:bg-amber-500 text-white font-bold rounded-lg shadow cursor-pointer"
                >
                  {quarryForm.id === 'new' ? 'Crear Explotación' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CREATE / EDIT ZONE */}
      {showZoneModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Boxes className="w-5 h-5 text-cyan-400" />
                {zoneForm.id === 'new' ? 'Nueva Zona / Acopio' : 'Editar Zona / Acopio'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPendingZonePhotoFile(null);
                  setRemoveZonePhoto(false);
                  setShowZoneModal(false);
                }}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveZone} className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-300 font-medium mb-1">Explotación Asignada:</label>
                <select
                  required
                  value={zoneForm.quarryId}
                  onChange={(e) => setZoneForm({ ...zoneForm, quarryId: parseInt(e.target.value, 10) })}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                >
                  {headerScopedQuarries.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name} ({item.code})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Nombre de la Zona:</label>
                <input
                  type="text"
                  required
                  value={zoneForm.name}
                  onChange={(e) => setZoneForm({ ...zoneForm, name: e.target.value })}
                  placeholder="Ej. Pila Acopio Grava 12/20"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Código:</label>
                <input
                  type="text"
                  required
                  value={zoneForm.code}
                  onChange={(e) => setZoneForm({ ...zoneForm, code: e.target.value })}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                />
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Estado:</label>
                <select
                  value={zoneForm.status}
                  onChange={(e) => setZoneForm({ ...zoneForm, status: e.target.value as Zone['status'] })}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                >
                  <option value="active">Activa</option>
                  <option value="inactive">Inactiva</option>
                </select>
              </div>

              <ZonePhotoFormSection
                photoUrl={zoneExistingPhotoUrl}
                photoFileName={zoneExistingPhotoFileName}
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
                onError={(title, message) => onNotify(title, message)}
              />

              <div className="pt-3 flex justify-end gap-2">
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
                  {zoneForm.id === 'new' ? 'Crear Zona' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CREATE / EDIT FLIGHT */}
      {showFlightModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-lg p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Plane className="w-5 h-5 text-sky-400" />
                {flightForm.id === 'new' ? 'Nuevo Vuelo Fotogramétrico' : 'Editar Datos del Vuelo'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setPendingFlightGeneralFile(null);
                  setRemoveFlightGeneralPhoto(false);
                  setPendingFlightZoneFiles({});
                  setRemovedFlightZonePhotoIds(new Set());
                  setShowFlightModal(false);
                }}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveFlight} className="space-y-3 text-xs">
              {!(activeHeaderQuarry && isQuarrySingleZone(activeHeaderQuarry, zones)) && (
                <MultiZonePicker
                  zones={headerScopedZones}
                  quarries={quarries}
                  selectedZoneIds={flightForm.zoneIds}
                  onChange={(nextZoneIds) =>
                    setFlightForm({
                      ...flightForm,
                      zoneIds: nextZoneIds,
                      zoneId: nextZoneIds[0] ?? flightForm.zoneId,
                    })
                  }
                  label="Zonas Vinculadas al Vuelo:"
                />
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Código de Vuelo:</label>
                  <input
                    type="text"
                    required
                    value={flightForm.flightCode}
                    onChange={(e) => setFlightForm({ ...flightForm, flightCode: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Fecha Levantamiento:</label>
                  <input
                    type="date"
                    required
                    value={flightForm.surveyDate}
                    onChange={(e) => setFlightForm({ ...flightForm, surveyDate: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Título / Notas de Misión:</label>
                <input
                  type="text"
                  required
                  value={flightForm.notes}
                  onChange={(e) => setFlightForm({ ...flightForm, notes: e.target.value })}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Modelo de Dron / Sensor:</label>
                  <input
                    type="text"
                    required
                    value={flightForm.droneModel}
                    onChange={(e) => setFlightForm({ ...flightForm, droneModel: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Operador:</label>
                  <input
                    type="text"
                    required
                    value={flightForm.operator}
                    onChange={(e) => setFlightForm({ ...flightForm, operator: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Enlace Web del Vuelo (URL opcional):</label>
                <input
                  type="text"
                  value={flightForm.webUrl}
                  onChange={(e) => setFlightForm({ ...flightForm, webUrl: e.target.value })}
                  placeholder="https://ejemplo.com/visor-vuelo"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-cyan-300 font-mono"
                />
              </div>

              <FlightPhotosFormSection
                selectedZoneIds={flightForm.zoneIds}
                zones={zones}
                singleZoneQuarry={Boolean(activeHeaderQuarry && isQuarrySingleZone(activeHeaderQuarry, zones))}
                generalPhotoUrl={flightExistingPhotoUrl}
                generalPhotoFileName={flightExistingPhotoFileName}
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
                zonePhotos={flightExistingZonePhotos}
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
                onError={(title, message) => onNotify(title, message)}
              />

              <div className="pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setPendingFlightGeneralFile(null);
                    setRemoveFlightGeneralPhoto(false);
                    setPendingFlightZoneFiles({});
                    setRemovedFlightZonePhotoIds(new Set());
                    setShowFlightModal(false);
                  }}
                  className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white font-bold rounded-lg shadow cursor-pointer"
                >
                  {flightForm.id === 'new' ? 'Crear Vuelo' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL CREATE / EDIT STOCKPILE (ACOPIO) */}
      {showStockpileModal && (
        <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <h3 className="font-bold text-white text-base flex items-center gap-2">
                <Package className="w-5 h-5 text-indigo-400" />
                {stockpileForm.id === 'new' ? 'Nuevo Acopio en Vuelo' : 'Editar Acopio'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  clearPendingStockpilePhoto();
                  setShowStockpileModal(false);
                }}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStockpile} className="space-y-3 text-xs">
              {(() => {
                const selectedSurveyForModal = surveys.find(
                  (s) => s.id === stockpileForm.surveyId
                );
                const modalFlightZones = selectedSurveyForModal
                  ? getSurveyZones(selectedSurveyForModal, zones)
                  : [];
                const editingStockpile =
                  stockpileForm.id !== 'new'
                    ? stockpiles.find((st) => st.id === parseInt(stockpileForm.id, 10))
                    : undefined;
                const originSurvey = editingStockpile
                  ? surveys.find((s) => s.id === editingStockpile.surveyId)
                  : selectedSurveyForModal;
                const originZones = originSurvey ? getSurveyZones(originSurvey, zones) : [];
                const modalQuarryId = originZones[0]?.quarryId ?? modalFlightZones[0]?.quarryId;
                const modalQuarry =
                  modalQuarryId !== undefined
                    ? quarries.find((item) => item.id === modalQuarryId)
                    : undefined;
                const modalClient = modalQuarry
                  ? clients.find((c) => c.id === modalQuarry.clientId)
                  : undefined;

                const sameQuarryZones =
                  modalQuarryId !== undefined
                    ? zones.filter(
                        (z) =>
                          z.quarryId === modalQuarryId &&
                          (!modalQuarry ||
                            quarries.find((item) => item.id === z.quarryId)?.clientId ===
                              modalQuarry.clientId)
                      )
                    : modalFlightZones;
                const sameQuarryZoneIdSet = new Set(sameQuarryZones.map((z) => z.id));

                const baseSelectableSurveys =
                  quarryScopedSurveys.length > 0 ? quarryScopedSurveys : headerScopedSurveys;
                const modalSelectableSurveys =
                  stockpileForm.id !== 'new' && sameQuarryZoneIdSet.size > 0
                    ? surveys.filter((s) => surveyIntersectsZones(s, sameQuarryZoneIdSet))
                    : baseSelectableSurveys;

                const flightZoneIdSet = new Set(modalFlightZones.map((z) => z.id));
                const otherQuarryZones = sameQuarryZones.filter((z) => !flightZoneIdSet.has(z.id));
                const effectiveZoneValue =
                  sameQuarryZones.some((z) => z.id === stockpileForm.zoneId)
                    ? stockpileForm.zoneId
                    : modalFlightZones.length === 1
                      ? modalFlightZones[0].id
                      : 0;
                const selectedZoneObj = sameQuarryZones.find((z) => z.id === effectiveZoneValue);
                const isMovingToOtherQuarryZone =
                  effectiveZoneValue > 0 && !flightZoneIdSet.has(effectiveZoneValue);

                const currentFlightSiblingCount = selectedSurveyForModal
                  ? stockpiles.filter((st) => st.surveyId === selectedSurveyForModal.id).length
                  : 0;
                const canReassignFlight =
                  stockpileForm.id === 'new' || currentFlightSiblingCount > 1;
                const targetZoneLatestSurvey =
                  isMovingToOtherQuarryZone && canReassignFlight
                    ? modalSelectableSurveys
                        .filter(
                          (s) =>
                            s.id !== stockpileForm.surveyId &&
                            surveyHasZone(s, effectiveZoneValue)
                        )
                        .sort((a, b) => b.surveyDate.localeCompare(a.surveyDate))[0]
                    : undefined;

                return (
                  <>
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">
                        Vuelo / Levantamiento Único:
                      </label>
                      <select
                        required
                        value={stockpileForm.surveyId}
                        onChange={(e) => {
                          const nextSurveyId = parseInt(e.target.value, 10);
                          const nextSurvey = surveys.find((s) => s.id === nextSurveyId);
                          const nextZones = nextSurvey ? getSurveyZones(nextSurvey, zones) : [];
                          setStockpileForm({
                            ...stockpileForm,
                            surveyId: nextSurveyId,
                            zoneId: nextZones.some((z) => z.id === stockpileForm.zoneId)
                              ? stockpileForm.zoneId
                              : nextZones[0]?.id || 0,
                          });
                        }}
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer"
                      >
                        {modalSelectableSurveys.map((s) => {
                          const zLabel = formatSurveyZonesLabel(s, zones);
                          return (
                            <option key={s.id} value={s.id}>
                              {s.flightCode} ({formatDateEu(s.surveyDate)})
                              {zLabel ? ` — ${zLabel}` : ''}
                            </option>
                          );
                        })}
                      </select>
                      <p className="text-[10px] text-gray-400 mt-1">
                        Cada vuelo puede contener uno o varios acopios. El total del vuelo se recalcula automáticamente.
                      </p>
                    </div>

                    {!(modalQuarry && isQuarrySingleZone(modalQuarry, zones)) && (
                    <div>
                      <label className="block text-gray-300 font-medium mb-1">
                        Zona Asignada (misma cantera y cliente):
                      </label>
                      <select
                        disabled={sameQuarryZones.length === 0}
                        value={effectiveZoneValue}
                        onChange={(e) =>
                          setStockpileForm({
                            ...stockpileForm,
                            zoneId: parseInt(e.target.value, 10) || 0,
                          })
                        }
                        className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white cursor-pointer disabled:opacity-60"
                      >
                        {sameQuarryZones.length === 0 ? (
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
                            {sameQuarryZones.map((z) => (
                              <option key={z.id} value={z.id}>
                                {z.name} ({z.code})
                              </option>
                            ))}
                          </>
                        )}
                      </select>
                      {modalQuarry && (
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
                                setStockpileForm({
                                  ...stockpileForm,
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
                    )}
                  </>
                );
              })()}

              <div>
                <label className="block text-gray-300 font-medium mb-1">Nombre del Acopio:</label>
                <input
                  type="text"
                  required
                  value={stockpileForm.name}
                  onChange={(e) => setStockpileForm({ ...stockpileForm, name: e.target.value })}
                  placeholder="Ej. Pila Grava 12/20 Sector Norte"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Código Acopio:</label>
                  <input
                    type="text"
                    required
                    value={stockpileForm.code}
                    onChange={(e) => setStockpileForm({ ...stockpileForm, code: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Material:</label>
                  <input
                    type="text"
                    required
                    value={stockpileForm.material}
                    onChange={(e) => setStockpileForm({ ...stockpileForm, material: e.target.value })}
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Densidad (t/m³):</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0.1"
                    max="5.0"
                    required
                    value={stockpileForm.densityTonM3}
                    onChange={(e) =>
                      setStockpileForm({ ...stockpileForm, densityTonM3: parseFloat(e.target.value) || 1.68 })
                    }
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-amber-300 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Cota Base (m):</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={stockpileForm.baseElevationM}
                    onChange={(e) =>
                      setStockpileForm({ ...stockpileForm, baseElevationM: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-cyan-300 font-mono"
                  />
                </div>
              </div>

              <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 space-y-2.5">
                {(() => {
                  const surveyMatch = surveys.find((s) => s.id === Number(stockpileForm.surveyId));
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
                    effectiveHeaderClient?.id ??
                    activeHeaderClient?.id ??
                    null;

                  return (
                    <MaterialDensitySelector
                      clientId={modalStockpileClientId}
                      density={stockpileForm.densityTonM3}
                      materialName={stockpileForm.material}
                      canUpdateMaterial={true}
                      onSelectDensity={(nextDensity, suggestedMaterial, suggestedCost) =>
                        setStockpileForm((prev) => ({
                          ...prev,
                          densityTonM3: nextDensity,
                          ...(suggestedMaterial ? { material: suggestedMaterial } : {}),
                          ...(suggestedCost !== undefined
                            ? { costPerTonEur: String(suggestedCost) }
                            : {}),
                        }))
                      }
                      onChangeCustomMaterial={(customMaterial) =>
                        setStockpileForm((prev) => ({
                          ...prev,
                          material: customMaterial,
                        }))
                      }
                    />
                  );
                })()}
                {(() => {
                  const previewNet = (Number(stockpileForm.fillVolumeM3) || 0) - (Number(stockpileForm.cutVolumeM3) || 0);
                  const previewDensity = Math.max(0.1, Number(stockpileForm.densityTonM3) || 1.68);
                  const previewTons = Math.round(Math.abs(previewNet) * previewDensity * 10) / 10;
                  const rawCost = String(stockpileForm.costPerTonEur ?? '').trim().replace(',', '.');
                  const parsedCost = rawCost === '' ? NaN : Number(rawCost);
                  const hasValidCost = rawCost !== '' && Number.isFinite(parsedCost) && parsedCost >= 0;
                  const previewTotalCost = hasValidCost
                    ? Math.round(previewTons * parsedCost * 100) / 100
                    : null;

                  return (
                    <div className="pt-2 border-t border-gray-800/80 space-y-1.5">
                      <div className="flex items-center justify-between gap-3">
                        <label htmlFor="admin-stockpile-cost-per-ton" className="text-emerald-300 font-semibold text-xs sm:text-sm">
                          Coste del Material (€/t) <span className="text-gray-400 font-normal text-[11px]">(opcional)</span>:
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            id="admin-stockpile-cost-per-ton"
                            type="number"
                            step="0.01"
                            min="0"
                            value={stockpileForm.costPerTonEur}
                            onChange={(e) =>
                              setStockpileForm({ ...stockpileForm, costPerTonEur: e.target.value })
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

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Relleno (+m³):</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={stockpileForm.fillVolumeM3}
                    onChange={(e) =>
                      setStockpileForm({ ...stockpileForm, fillVolumeM3: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-emerald-400 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Desmonte (-m³):</label>
                  <input
                    type="number"
                    step="0.1"
                    required
                    value={stockpileForm.cutVolumeM3}
                    onChange={(e) =>
                      setStockpileForm({ ...stockpileForm, cutVolumeM3: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-red-400 font-mono"
                  />
                </div>
                <div>
                  <label className="block text-gray-300 font-medium mb-1">Superficie (m²):</label>
                  <input
                    type="number"
                    step="1"
                    min="0"
                    required
                    value={stockpileForm.areaM2}
                    onChange={(e) =>
                      setStockpileForm({ ...stockpileForm, areaM2: parseFloat(e.target.value) || 0 })
                    }
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-purple-300 font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">Observaciones (opcional):</label>
                <input
                  type="text"
                  value={stockpileForm.notes}
                  onChange={(e) => setStockpileForm({ ...stockpileForm, notes: e.target.value })}
                  placeholder="Ej. Pila principal sector norte"
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white"
                />
              </div>

              {/* Fotografía del Acopio */}
              {(() => {
                const previewSrc =
                  pendingStockpilePhotoPreview ||
                  (stockpileForm.photoUrl ? getAuthenticatedPhotoSrc(stockpileForm.photoUrl) : '');
                return (
                  <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-12 h-12 rounded-xl bg-[#111827] border border-gray-700 flex items-center justify-center overflow-hidden shrink-0">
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
                          {stockpileForm.photoFileName
                            ? stockpileForm.photoFileName
                            : 'JPG, PNG o WebP. Descargable por el cliente.'}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {stockpileForm.photoUrl && !pendingStockpilePhotoFile && stockpileForm.id !== 'new' && (
                        <button
                          type="button"
                          onClick={() =>
                            handleDownloadStockpilePhoto({
                              id: parseInt(stockpileForm.id, 10),
                              code: stockpileForm.code,
                              name: stockpileForm.name,
                              photoUrl: stockpileForm.photoUrl,
                              photoFileName: stockpileForm.photoFileName,
                            })
                          }
                          className="px-2 py-1.5 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                          title="Descargar fotografía"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                      )}
                      <label className="px-2.5 py-1.5 bg-indigo-600/20 hover:bg-indigo-600 text-indigo-300 hover:text-white border border-indigo-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1.5 transition cursor-pointer">
                        <Upload className="w-3.5 h-3.5" />
                        <span>{previewSrc ? 'Cambiar' : 'Subir Foto'}</span>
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
                            setStockpileForm((prev) => ({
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
                    </div>
                  </div>
                );
              })()}

              {(() => {
                const netM3 = (stockpileForm.fillVolumeM3 || 0) - (stockpileForm.cutVolumeM3 || 0);
                const tons = Math.round(Math.abs(netM3) * (stockpileForm.densityTonM3 || 1.68) * 10) / 10;
                return (
                  <div className="bg-indigo-950/30 border border-indigo-800/60 rounded-xl p-3 flex items-center justify-between">
                    <div>
                      <span className="text-[10px] uppercase tracking-wider text-indigo-300 font-semibold block">
                        Balance Acopio ({formatEsNumber(stockpileForm.densityTonM3 || 1.68, 2)} t/m³)
                      </span>
                      <span className="font-mono text-xs text-white">
                        Neto: {formatEsNumber(netM3)} m³
                      </span>
                    </div>
                    <span className="font-mono text-sm font-bold text-cyan-300">
                      {formatEsNumber(tons, 1)} t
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
                  {stockpileForm.id === 'new' ? 'Crear Acopio' : 'Guardar Cambios'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL VISTA PREVIA AMPLIADA DE FOTO DE ACOPIO */}
      <StockpilePhotoModal
        stockpile={previewStockpilePhoto}
        onClose={() => setPreviewStockpilePhoto(null)}
        onDownload={handleDownloadStockpilePhoto}
      />
      <ConfirmDialog
        open={confirmDialog.open}
        title={confirmDialog.title}
        message={confirmDialog.message}
        details={confirmDialog.details}
        confirmLabel={confirmDialog.confirmLabel}
        onConfirm={confirmDialog.onConfirm}
        onCancel={() => setConfirmDialog((prev) => ({ ...prev, open: false }))}
      />

      {showCsvImportModal && (
        <Suspense fallback={null}>
          <CsvImportModal
            open={showCsvImportModal}
            initialMode={csvImportMode}
            clients={clients}
            quarries={quarries}
            zones={zones}
            surveys={surveys}
            stockpiles={stockpiles}
            defaultClientId={effectiveHeaderClient?.id ?? 'auto'}
            onClose={() => setShowCsvImportModal(false)}
            onSuccess={async (title, message) => {
              await onRefreshData();
              onNotify(title, message);
            }}
          />
        </Suspense>
      )}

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
          await onRefreshData();
          onNotify(
            'Acopios Copiados',
            `Se copiaron ${copied.length} ${copied.length === 1 ? 'acopio' : 'acopios'} de ${sourceSurvey.flightCode} a ${targetSurvey.flightCode} (${zone.name}) con desmonte y terraplén a 0 m³.`
          );
        }}
      />

      <FlightPhotosModal
        flight={previewFlightPhotos?.flight ?? null}
        zones={zones}
        initialFocusZoneId={previewFlightPhotos?.focusZoneId ?? null}
        isAdmin={isAdmin}
        onClose={() => setPreviewFlightPhotos(null)}
        onEditFlight={(fl) => openEditFlight(fl)}
        onNotify={(title, message) => onNotify(title, message)}
      />

      <ZonePhotoModal
        zone={previewZonePhoto}
        quarry={
          previewZonePhoto
            ? quarries.find((q) => q.id === previewZonePhoto.quarryId) ?? null
            : null
        }
        isAdmin={isAdmin}
        onClose={() => setPreviewZonePhoto(null)}
        onEditZone={(zn) => openEditZone(zn)}
        onNotify={(title, message) => onNotify(title, message)}
      />
    </section>
  );
};
