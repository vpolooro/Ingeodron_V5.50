import { Client, Quarry, Zone, Survey, Stockpile, Deliverable, AppUser, SurveyStatus } from '../types.ts';
import {
  INITIAL_CLIENTS,
  INITIAL_QUARRIES,
  INITIAL_ZONES,
  INITIAL_SURVEYS,
  INITIAL_STOCKPILES,
  estimateStockpileAreaM2,
} from './initialPortalData.ts';
import {
  getSurveyZoneIds,
  normalizeSurveyZoneIds,
  surveyHasZone,
} from './surveyZones.ts';
import { normalizeFlightWebUrl } from './urlUtils.ts';

export { estimateStockpileAreaM2 };

const STORAGE_KEY_CLIENTS = 'ingeodron_clients_v1';
const STORAGE_KEY_QUARRIES = 'ingeodron_quarries_v1';
const STORAGE_KEY_ZONES = 'ingeodron_zones_v1';
const STORAGE_KEY_SURVEYS = 'ingeodron_surveys_v1';
const STORAGE_KEY_STOCKPILES = 'ingeodron_stockpiles_v1';
const STORAGE_KEY_DELIVERABLES = 'ingeodron_deliverables_v1';
const STORAGE_KEY_USERS = 'ingeodron_users_v1';

// Initial default portal users (offline fallback only; authoritative users live on server)
const INITIAL_USERS: AppUser[] = [
  {
    id: 1,
    uid: 'user_admin_01',
    username: 'admin',
    email: 'admin@ingeodron.es',
    password: 'polo',
    displayName: 'Administrador Técnico INGEODRON',
    role: 'admin',
    active: true,
    createdAt: '2026-01-10T08:00:00.000Z',
  },
  {
    id: 2,
    uid: 'user_client_01',
    username: 'cmorales',
    email: 'cmorales@aridosdelsur.es',
    password: 'polo',
    displayName: 'Carlos M. Morales — Áridos del Sur',
    role: 'client',
    clientId: 1,
    active: true,
    createdAt: '2026-01-15T08:30:00.000Z',
  },
  {
    id: 3,
    uid: 'user_client_02',
    username: 'eramos',
    email: 'eramos@gravasmadrid.es',
    password: 'polo',
    displayName: 'Elena Ramos — Gravas Madrid',
    role: 'client',
    clientId: 2,
    active: true,
    createdAt: '2026-03-10T09:45:00.000Z',
  },
  {
    id: 4,
    uid: 'user_client_03',
    username: 'fvidal',
    email: 'f.vidal@mineriaridos.es',
    password: 'polo',
    displayName: 'Francisco Vidal — Minería Levante',
    role: 'client',
    clientId: 3,
    active: true,
    createdAt: '2026-04-22T10:30:00.000Z',
  },
];

const INITIAL_DELIVERABLES: Deliverable[] = [];

const SYNCABLE_KEYS = new Set([
  STORAGE_KEY_CLIENTS,
  STORAGE_KEY_QUARRIES,
  STORAGE_KEY_ZONES,
  STORAGE_KEY_SURVEYS,
  STORAGE_KEY_STOCKPILES,
  STORAGE_KEY_USERS,
]);

let adminServerSyncEnabled = false;
let suppressServerSync = false;
let syncDebounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingSyncPromise: Promise<boolean> | null = null;
let onSyncHook: (() => void) | null = null;

// In-memory cache to avoid repeated synchronous localStorage.getItem + JSON.parse reads
const memoryStorageCache = new Map<string, unknown>();

if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
  window.addEventListener('storage', (ev) => {
    if (ev.key === null) {
      memoryStorageCache.clear();
    } else {
      memoryStorageCache.delete(ev.key);
    }
  });
}

function cloneCachedValue<T>(value: T): T {
  return Array.isArray(value) ? ([...value] as unknown as T) : value;
}

// Helper to safely read from memory cache or localStorage
function readStorage<T>(key: string, defaultValue: T): T {
  if (memoryStorageCache.has(key)) {
    return cloneCachedValue(memoryStorageCache.get(key) as T);
  }
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return defaultValue;
    const parsed = JSON.parse(raw) as T;
    memoryStorageCache.set(key, cloneCachedValue(parsed));
    return cloneCachedValue(parsed);
  } catch {
    return defaultValue;
  }
}

// Helper to safely write to localStorage and schedule server persistence when admin is active
function writeStorage<T>(key: string, value: T): void {
  memoryStorageCache.set(key, cloneCachedValue(value));
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch (e) {
    console.warn(`[LocalStore] Could not persist key "${key}":`, e);
  }
  if (adminServerSyncEnabled && !suppressServerSync && SYNCABLE_KEYS.has(key) && onSyncHook) {
    onSyncHook();
  }
}

/**
 * Client cache backed by Server JSON storage (/api/portal-data & /api/portal-data/sync).
 * Preserves local cache reads while automatically persisting admin edits to the server.
 */
class LocalDataStore {
  constructor() {
    onSyncHook = () => {
      if (syncDebounceTimer) {
        clearTimeout(syncDebounceTimer);
      }
      syncDebounceTimer = setTimeout(() => {
        syncDebounceTimer = null;
        void this.syncToServer();
      }, 30);
    };
  }

  setAdminServerSyncEnabled(enabled: boolean): void {
    adminServerSyncEnabled = enabled;
    if (!enabled && syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
  }

  async flushPendingSync(): Promise<void> {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
      await this.syncToServer();
      return;
    }
    if (pendingSyncPromise) {
      await pendingSyncPromise;
    }
  }

  hasLocalSeedableData(): boolean {
    try {
      return Boolean(
        localStorage.getItem(STORAGE_KEY_CLIENTS) ||
          localStorage.getItem(STORAGE_KEY_QUARRIES) ||
          localStorage.getItem(STORAGE_KEY_ZONES) ||
          localStorage.getItem(STORAGE_KEY_SURVEYS) ||
          localStorage.getItem(STORAGE_KEY_STOCKPILES) ||
          localStorage.getItem(STORAGE_KEY_USERS)
      );
    } catch {
      return false;
    }
  }

  hydrateFromServer(payload: {
    clients?: Client[];
    users?: AppUser[];
    quarries?: Quarry[];
    zones?: Zone[];
    surveys?: Survey[];
    stockpiles?: Stockpile[];
  }): void {
    suppressServerSync = true;
    try {
      if (Array.isArray(payload.clients)) writeStorage(STORAGE_KEY_CLIENTS, payload.clients);
      if (Array.isArray(payload.users)) writeStorage(STORAGE_KEY_USERS, payload.users);
      if (Array.isArray(payload.quarries)) writeStorage(STORAGE_KEY_QUARRIES, payload.quarries);
      if (Array.isArray(payload.zones)) writeStorage(STORAGE_KEY_ZONES, payload.zones);
      if (Array.isArray(payload.surveys)) writeStorage(STORAGE_KEY_SURVEYS, payload.surveys);
      if (Array.isArray(payload.stockpiles)) writeStorage(STORAGE_KEY_STOCKPILES, payload.stockpiles);
    } finally {
      suppressServerSync = false;
    }
  }

  clearCachedData(): void {
    suppressServerSync = true;
    try {
      for (const key of SYNCABLE_KEYS) {
        memoryStorageCache.delete(key);
        try {
          localStorage.removeItem(key);
        } catch {
          // ignore
        }
      }
      memoryStorageCache.delete(STORAGE_KEY_DELIVERABLES);
      try {
        localStorage.removeItem(STORAGE_KEY_DELIVERABLES);
      } catch {
        // ignore
      }
    } finally {
      suppressServerSync = false;
    }
  }

  async syncToServer(explicitToken?: string | null): Promise<boolean> {
    if (syncDebounceTimer) {
      clearTimeout(syncDebounceTimer);
      syncDebounceTimer = null;
    }
    if (pendingSyncPromise) {
      await pendingSyncPromise;
    }
    const runSync = async (): Promise<boolean> => {
      try {
        const token =
          explicitToken !== undefined
            ? explicitToken
            : typeof window !== 'undefined'
              ? localStorage.getItem('ingeodron_token')
              : null;
        if (!token) return false;

        const resp = await fetch('/api/portal-data/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({
            clients: this.getClients(),
            users: this.getUsers(),
            quarries: this.getQuarries(),
            zones: this.getZones(),
            surveys: this.getSurveys(),
            stockpiles: this.getStockpiles(),
          }),
        });
        return resp.ok;
      } catch {
        return false;
      }
    };
    pendingSyncPromise = runSync();
    try {
      return await pendingSyncPromise;
    } finally {
      pendingSyncPromise = null;
    }
  }

  // CLIENTS
  getClients(): Client[] {
    const defaultCodesById: Record<number, string> = {
      1: 'C101',
      2: 'C110',
      3: 'C120',
    };
    return readStorage<Client[]>(STORAGE_KEY_CLIENTS, INITIAL_CLIENTS).map((c) => ({
      ...c,
      code: (c.code || defaultCodesById[c.id] || `C${100 + c.id}`).trim(),
    }));
  }

  createClient(data: Partial<Client>): Client {
    const clients = this.getClients();
    const newId = clients.length > 0 ? Math.max(...clients.map((c) => c.id)) + 1 : 1;
    const client: Client = {
      id: newId,
      code: (data.code || `C${100 + newId}`).trim(),
      name: data.name || 'Nuevo Cliente',
      cif: data.cif || 'B-00000000',
      contactName: data.contactName || 'Responsable Técnico',
      contactEmail: data.contactEmail || 'contacto@cantera.es',
      phone: data.phone || '',
      notes: data.notes || '',
      logoUrl: data.logoUrl,
      viewer3dEnabled: data.viewer3dEnabled ?? false,
      webViewerEnabled: data.webViewerEnabled ?? false,
      trialNoticeEnabled: data.trialNoticeEnabled ?? false,
      createdAt: new Date().toISOString(),
    };
    clients.push(client);
    writeStorage(STORAGE_KEY_CLIENTS, clients);
    return client;
  }

  updateClient(id: number, data: Partial<Client>): Client | null {
    const clients = this.getClients();
    const idx = clients.findIndex((c) => c.id === id);
    if (idx === -1) return null;
    clients[idx] = { ...clients[idx], ...data };
    writeStorage(STORAGE_KEY_CLIENTS, clients);
    return clients[idx];
  }

  deleteClient(id: number): void {
    // Cascade-delete all quarries owned exclusively by this client (and their zones/surveys/deliverables)
    const ownedQuarries = this.getQuarries().filter((q) => q.clientId === id);
    ownedQuarries.forEach((q) => this.deleteQuarry(q.id));

    // Remove client portal users linked exclusively to this client
    const remainingUsers = this.getUsers().filter((u) => !(u.role !== 'admin' && u.clientId === id));
    writeStorage(STORAGE_KEY_USERS, remainingUsers);

    const clients = this.getClients().filter((c) => c.id !== id);
    writeStorage(STORAGE_KEY_CLIENTS, clients);
  }

  // QUARRIES (Relationship: 1 Client -> N Quarries; 1 Quarry -> 1 unique Client)
  getQuarries(): Quarry[] {
    return readStorage<Quarry[]>(STORAGE_KEY_QUARRIES, INITIAL_QUARRIES).map((q) => {
      const { coordinates: _c, materialType: _m, areaM2: _a, ...rest } = q as Quarry & {
        coordinates?: unknown;
        materialType?: unknown;
        areaM2?: unknown;
      };
      return rest as Quarry;
    });
  }

  private consolidateQuarryToSingleZone(quarry: Quarry): Zone {
    const allZones = this.getZones();
    const quarryZones = allZones.filter((z) => z.quarryId === quarry.id);

    if (quarryZones.length === 0) {
      const newId = allZones.length > 0 ? Math.max(...allZones.map((z) => z.id)) + 1 : 1;
      const implicitZone: Zone = {
        id: newId,
        quarryId: quarry.id,
        name: quarry.name,
        code: quarry.code,
        status: 'active',
        createdAt: new Date().toISOString(),
      };
      allZones.push(implicitZone);
      writeStorage(STORAGE_KEY_ZONES, allZones);
      return implicitZone;
    }

    const primaryZone: Zone = {
      ...quarryZones[0],
      name: quarry.name,
      code: quarry.code,
      status: 'active',
    };

    if (quarryZones.length === 1) {
      const updatedZones = allZones.map((z) => (z.id === primaryZone.id ? primaryZone : z));
      writeStorage(STORAGE_KEY_ZONES, updatedZones);
      return primaryZone;
    }

    // Consolidate multiple zones into primaryZone without losing any flights or stockpiles
    const extraZoneIds = new Set(quarryZones.slice(1).map((z) => z.id));

    const surveys = this.getSurveys();
    let surveysChanged = false;
    const nextSurveys = surveys.map((s) => {
      const ids = getSurveyZoneIds(s);
      const touchesExtra = ids.some((zid) => extraZoneIds.has(zid));
      if (!touchesExtra) return s;
      surveysChanged = true;
      const remainingOtherIds = ids.filter((zid) => !extraZoneIds.has(zid) && zid !== primaryZone.id);
      const nextZoneIds = [primaryZone.id, ...remainingOtherIds];
      const nextZonePhotos = s.zonePhotos ? { ...s.zonePhotos } : undefined;
      let nextPhotoUrl = s.photoUrl;
      let nextPhotoFileName = s.photoFileName;
      if (nextZonePhotos) {
        extraZoneIds.forEach((ezId) => {
          const zPhoto = nextZonePhotos[ezId];
          if (zPhoto?.photoUrl && !nextPhotoUrl) {
            nextPhotoUrl = zPhoto.photoUrl;
            nextPhotoFileName = zPhoto.photoFileName;
          }
          delete nextZonePhotos[ezId];
        });
      }
      return {
        ...s,
        zoneId: primaryZone.id,
        zoneIds: nextZoneIds,
        ...(nextPhotoUrl ? { photoUrl: nextPhotoUrl } : {}),
        ...(nextPhotoFileName ? { photoFileName: nextPhotoFileName } : {}),
        ...(nextZonePhotos && Object.keys(nextZonePhotos).length > 0 ? { zonePhotos: nextZonePhotos } : { zonePhotos: undefined }),
      };
    });
    if (surveysChanged) {
      writeStorage(STORAGE_KEY_SURVEYS, nextSurveys);
    }

    const stockpiles = this.getStockpiles();
    let stockpilesChanged = false;
    const nextStockpiles = stockpiles.map((st) => {
      if (st.zoneId && extraZoneIds.has(st.zoneId)) {
        stockpilesChanged = true;
        return { ...st, zoneId: primaryZone.id };
      }
      return st;
    });
    if (stockpilesChanged) {
      writeStorage(STORAGE_KEY_STOCKPILES, nextStockpiles);
    }

    const remainingZones = allZones
      .filter((z) => !extraZoneIds.has(z.id))
      .map((z) => (z.id === primaryZone.id ? primaryZone : z));
    writeStorage(STORAGE_KEY_ZONES, remainingZones);

    return primaryZone;
  }

  createQuarry(data: Partial<Quarry>): Quarry {
    const clients = this.getClients();
    const ownerClientId = Number(data.clientId);
    if (!ownerClientId || !clients.some((c) => c.id === ownerClientId)) {
      throw new Error('Cada explotación debe pertenecer obligatoriamente a un único cliente válido.');
    }

    const quarries = this.getQuarries();
    const newId = quarries.length > 0 ? Math.max(...quarries.map((q) => q.id)) + 1 : 1;
    const quarry: Quarry = {
      id: newId,
      clientId: ownerClientId,
      name: data.name || 'Nueva Explotación',
      code: data.code || `CAN-${newId}`,
      location: data.location || 'España',
      crs: data.crs !== undefined ? data.crs.trim() : 'ETRS89 UTM Huso 30N (EPSG:25830)',
      zoneMode: data.zoneMode || 'multiple',
      status: data.status || 'active',
      createdAt: new Date().toISOString(),
    };
    quarries.push(quarry);
    writeStorage(STORAGE_KEY_QUARRIES, quarries);

    if (quarry.zoneMode === 'single') {
      this.consolidateQuarryToSingleZone(quarry);
    }

    return quarry;
  }

  updateQuarry(id: number, data: Partial<Quarry>): Quarry | null {
    const quarries = this.getQuarries();
    const idx = quarries.findIndex((q) => q.id === id);
    if (idx === -1) return null;

    let nextClientId = quarries[idx].clientId;
    if (data.clientId !== undefined) {
      const candidateClientId = Number(data.clientId);
      const clients = this.getClients();
      if (!candidateClientId || !clients.some((c) => c.id === candidateClientId)) {
        throw new Error('Cada explotación debe tener asignado un único cliente propietario válido.');
      }
      nextClientId = candidateClientId;
    }

    const normalizedPatch: Partial<Quarry> = {
      ...data,
      ...(data.crs !== undefined ? { crs: data.crs.trim() } : {}),
    };

    const updatedQuarry: Quarry = { ...quarries[idx], ...normalizedPatch, clientId: nextClientId };
    quarries[idx] = updatedQuarry;
    writeStorage(STORAGE_KEY_QUARRIES, quarries);

    if (updatedQuarry.zoneMode === 'single') {
      this.consolidateQuarryToSingleZone(updatedQuarry);
    }

    return updatedQuarry;
  }

  deleteQuarry(id: number): void {
    const quarryZones = this.getZones().filter((z) => z.quarryId === id);
    quarryZones.forEach((z) => this.deleteZone(z.id));

    const remainingDeliverables = this.getDeliverables().filter((d) => d.quarryId !== id);
    writeStorage(STORAGE_KEY_DELIVERABLES, remainingDeliverables);

    const quarries = this.getQuarries().filter((q) => q.id !== id);
    writeStorage(STORAGE_KEY_QUARRIES, quarries);
  }

  // ZONES (Relationship: 1 Quarry -> 1..N Zones; 1 Zone -> 1 unique Quarry)
  getZones(): Zone[] {
    return readStorage<Zone[]>(STORAGE_KEY_ZONES, INITIAL_ZONES).map((z) => ({
      id: z.id,
      quarryId: z.quarryId,
      name: z.name,
      code: z.code,
      status: z.status || 'active',
      ...(z.photoUrl ? { photoUrl: z.photoUrl } : {}),
      ...(z.photoFileName ? { photoFileName: z.photoFileName } : {}),
      createdAt: z.createdAt,
    }));
  }

  createZone(data: Partial<Zone>): Zone {
    const quarries = this.getQuarries();
    const ownerQuarryId = Number(data.quarryId);
    const ownerQuarry = quarries.find((q) => q.id === ownerQuarryId);
    if (!ownerQuarryId || !ownerQuarry) {
      throw new Error('Cada zona debe pertenecer obligatoriamente a una única explotación válida.');
    }

    const zones = this.getZones();
    const existingForQuarry = zones.filter((z) => z.quarryId === ownerQuarryId).length;
    const newId = zones.length > 0 ? Math.max(...zones.map((z) => z.id)) + 1 : 1;
    const zone: Zone = {
      id: newId,
      quarryId: ownerQuarryId,
      name: data.name || 'Nueva Zona',
      code: data.code || `ZON-${newId}`,
      status: data.status || 'active',
      ...(data.photoUrl ? { photoUrl: data.photoUrl } : {}),
      ...(data.photoFileName ? { photoFileName: data.photoFileName } : {}),
      createdAt: new Date().toISOString(),
    };
    zones.push(zone);
    writeStorage(STORAGE_KEY_ZONES, zones);

    if (ownerQuarry.zoneMode === 'single' && existingForQuarry >= 1) {
      this.updateQuarry(ownerQuarryId, { zoneMode: 'multiple' });
    }

    return zone;
  }

  updateZone(id: number, data: Partial<Zone>): Zone | null {
    const zones = this.getZones();
    const idx = zones.findIndex((z) => z.id === id);
    if (idx === -1) return null;

    let nextQuarryId = zones[idx].quarryId;
    if (data.quarryId !== undefined) {
      const candidateQuarryId = Number(data.quarryId);
      const quarries = this.getQuarries();
      if (!candidateQuarryId || !quarries.some((q) => q.id === candidateQuarryId)) {
        throw new Error('Cada zona debe tener asignada una única explotación válida.');
      }
      nextQuarryId = candidateQuarryId;
    }

    const nextZone: Zone = {
      ...zones[idx],
      ...(data.name !== undefined ? { name: data.name } : {}),
      ...(data.code !== undefined ? { code: data.code } : {}),
      ...(data.status !== undefined ? { status: data.status } : {}),
      ...(data.photoUrl !== undefined ? { photoUrl: data.photoUrl } : {}),
      ...(data.photoFileName !== undefined ? { photoFileName: data.photoFileName } : {}),
      quarryId: nextQuarryId,
    };
    if (!nextZone.photoUrl) {
      delete nextZone.photoUrl;
      delete nextZone.photoFileName;
    }
    zones[idx] = nextZone;
    writeStorage(STORAGE_KEY_ZONES, zones);
    return zones[idx];
  }

  deleteZone(id: number): { deletedSurveysCount: number; deletedStockpilesCount: number } {
    const allSurveys = this.getSurveys();
    const exclusiveSurveys: Survey[] = [];
    const updatedSurveys: Survey[] = [];
    let unlinkedSharedCount = 0;

    for (const s of allSurveys) {
      if (!surveyHasZone(s, id)) {
        updatedSurveys.push(s);
        continue;
      }
      const remainingZoneIds = getSurveyZoneIds(s).filter((zId) => zId !== id);
      if (remainingZoneIds.length === 0) {
        exclusiveSurveys.push(s);
      } else {
        unlinkedSharedCount++;
        updatedSurveys.push({
          ...s,
          zoneId: remainingZoneIds[0],
          zoneIds: remainingZoneIds,
        });
      }
    }

    if (unlinkedSharedCount > 0) {
      writeStorage(STORAGE_KEY_SURVEYS, updatedSurveys);
    }

    const exclusiveSurveyIds = new Set(exclusiveSurveys.map((s) => s.id));
    const deletedStockpilesCount = this.getStockpiles().filter((st) =>
      exclusiveSurveyIds.has(st.surveyId)
    ).length;

    exclusiveSurveys.forEach((s) => this.deleteSurvey(s.id));

    const remainingStockpiles = this.getStockpiles();
    let clearedZoneRef = false;
    const cleanedStockpiles = remainingStockpiles.map((st) => {
      if (st.zoneId === id) {
        clearedZoneRef = true;
        const { zoneId: _removedZoneId, ...rest } = st;
        return rest;
      }
      return st;
    });
    if (clearedZoneRef) {
      writeStorage(STORAGE_KEY_STOCKPILES, cleanedStockpiles);
    }

    const zones = this.getZones().filter((z) => z.id !== id);
    writeStorage(STORAGE_KEY_ZONES, zones);

    return {
      deletedSurveysCount: exclusiveSurveys.length,
      deletedStockpilesCount,
    };
  }

  // SURVEYS (VUELOS - Relationship: 1 Survey -> 1..N Zones)
  getSurveys(): Survey[] {
    const raw = readStorage<Survey[]>(STORAGE_KEY_SURVEYS, INITIAL_SURVEYS);
    let updated = false;
    const sanitized = raw.map((s) => {
      const legacy = s as Survey & {
        meanElevationM?: unknown;
        maxElevationM?: unknown;
        minElevationM?: unknown;
      };
      const normalizedZoneIds = normalizeSurveyZoneIds(legacy.zoneIds, legacy.zoneId);
      const primaryZoneId = normalizedZoneIds[0] ?? legacy.zoneId;
      if (
        !legacy.status ||
        legacy.meanElevationM !== undefined ||
        legacy.maxElevationM !== undefined ||
        legacy.minElevationM !== undefined ||
        !Array.isArray(legacy.zoneIds) ||
        legacy.zoneId !== primaryZoneId
      ) {
        updated = true;
      }
      const fallbackStatus: SurveyStatus =
        legacy.status ||
        (legacy.id === 6 || legacy.id === 11 || legacy.id === 17
          ? 'active'
          : legacy.id === 18
          ? 'pending'
          : 'archived');
      return {
        id: legacy.id,
        zoneId: primaryZoneId,
        zoneIds: normalizedZoneIds.length > 0 ? normalizedZoneIds : [primaryZoneId],
        status: fallbackStatus,
        surveyDate: legacy.surveyDate,
        flightCode: legacy.flightCode,
        droneModel: legacy.droneModel,
        operator: (() => {
          const op = legacy.operator?.trim();
          if (!op || op === 'Topógrafo Colegiado INGEODRON' || op === 'INGEODRON') {
            return 'INGEDRON';
          }
          return op;
        })(),
        cutVolumeM3: legacy.cutVolumeM3,
        fillVolumeM3: legacy.fillVolumeM3,
        netVolumeM3: legacy.netVolumeM3,
        tonnageEst: legacy.tonnageEst,
        ...(legacy.pointCount !== undefined ? { pointCount: legacy.pointCount } : {}),
        ...(legacy.notes !== undefined ? { notes: legacy.notes } : {}),
        ...(normalizeFlightWebUrl(legacy.webUrl) ? { webUrl: normalizeFlightWebUrl(legacy.webUrl) } : {}),
        ...(legacy.photoUrl !== undefined ? { photoUrl: legacy.photoUrl } : {}),
        ...(legacy.photoFileName !== undefined ? { photoFileName: legacy.photoFileName } : {}),
        ...(legacy.zonePhotos !== undefined ? { zonePhotos: legacy.zonePhotos } : {}),
        ...(legacy.rawPointDataJson !== undefined ? { rawPointDataJson: legacy.rawPointDataJson } : {}),
        ...(legacy.createdAt !== undefined ? { createdAt: legacy.createdAt } : {}),
      };
    });
    if (updated) {
      writeStorage(STORAGE_KEY_SURVEYS, sanitized);
    }
    return sanitized;
  }

  createSurvey(
    data: Partial<Survey>,
    initialStockpiles?: Partial<Stockpile>[]
  ): Survey {
    const zones = this.getZones();
    const zoneById = new Map(zones.map((z) => [z.id, z]));
    const requestedZoneIds = normalizeSurveyZoneIds(data.zoneIds, data.zoneId);
    const validZones = requestedZoneIds
      .map((id) => zoneById.get(id))
      .filter((z): z is Zone => Boolean(z));
    if (validZones.length === 0) {
      throw new Error('Cada vuelo debe pertenecer obligatoriamente al menos a una zona válida.');
    }
    const validZoneIds = validZones.map((z) => z.id);
    const primaryZone = validZones[0];

    const surveys = this.getSurveys();
    const newId = surveys.length > 0 ? Math.max(...surveys.map((s) => s.id)) + 1 : 1;
    const defaultDensity = 1.68;
    const fillVol = data.fillVolumeM3 ?? 25000;
    const cutVol = data.cutVolumeM3 ?? 0;
    const netVol = data.netVolumeM3 ?? fillVol - cutVol;

    const normalizedWebUrl = normalizeFlightWebUrl(data.webUrl);

    const survey: Survey = {
      id: newId,
      zoneId: validZoneIds[0],
      zoneIds: validZoneIds,
      status: (data.status as SurveyStatus) || 'active',
      surveyDate: data.surveyDate || new Date().toISOString().slice(0, 10),
      flightCode:
        data.flightCode ||
        `VUE-${newId}-${new Date().toLocaleDateString('es-ES', { month: 'short' }).toUpperCase()}`,
      droneModel: data.droneModel || 'DJI Matrice 4E RTK',
      operator: data.operator?.trim() || 'INGEDRON',
      cutVolumeM3: cutVol,
      fillVolumeM3: fillVol,
      netVolumeM3: netVol,
      tonnageEst: data.tonnageEst ?? Math.round(Math.abs(netVol) * defaultDensity * 10) / 10,
      pointCount: data.pointCount || 320000,
      notes: data.notes || 'Levantamiento fotogramétrico procesado en cliente',
      ...(normalizedWebUrl ? { webUrl: normalizedWebUrl } : {}),
      ...(data.photoUrl ? { photoUrl: data.photoUrl } : {}),
      ...(data.photoFileName ? { photoFileName: data.photoFileName } : {}),
      ...(data.zonePhotos ? { zonePhotos: data.zonePhotos } : {}),
      createdAt: new Date().toISOString(),
    };
    surveys.push(survey);
    writeStorage(STORAGE_KEY_SURVEYS, surveys);

    const defaultZoneLabel =
      validZones.length === 1
        ? primaryZone.name
        : validZones.slice(0, 2).map((z) => z.name).join(' / ');

    // Enforce: every flight has 1 or several stockpiles (Acopios)
    const stockpilesToSeed =
      initialStockpiles && initialStockpiles.length > 0
        ? initialStockpiles
        : [
            {
              name: `Acopio ${defaultZoneLabel}`,
              code: `ACO-${survey.id}-01`,
              stockpileType: 'stockpile' as Stockpile['stockpileType'],
              material: 'Árido clasificado',
              densityTonM3: defaultDensity,
              baseElevationM: 115.0,
              fillVolumeM3: fillVol,
              cutVolumeM3: cutVol,
              notes: survey.notes,
            },
          ];

    const existingStockpiles = this.getStockpiles();
    let nextStockpileId =
      existingStockpiles.length > 0
        ? Math.max(...existingStockpiles.map((st) => st.id)) + 1
        : 1;

    stockpilesToSeed.forEach((st, idx) => {
      const stDens = Math.max(0.1, Number(st.densityTonM3 ?? defaultDensity) || 1.68);
      const stFill = Number(st.fillVolumeM3 ?? 0);
      const stCut = Number(st.cutVolumeM3 ?? 0);
      const stNet = stFill - stCut;
      existingStockpiles.push({
        id: nextStockpileId++,
        surveyId: survey.id,
        name: st.name || `Acopio #${idx + 1} (${survey.flightCode})`,
        code: st.code || `ACO-${survey.id}-${String(idx + 1).padStart(2, '0')}`,
        stockpileType: st.stockpileType || 'stockpile',
        material: st.material || 'Árido clasificado',
        densityTonM3: stDens,
        baseElevationM: Number(st.baseElevationM ?? 115.0),
        areaM2:
          st.areaM2 !== undefined
            ? Math.max(0, Math.round(Number(st.areaM2) || 0))
            : estimateStockpileAreaM2(stFill, stCut),
        fillVolumeM3: stFill,
        cutVolumeM3: stCut,
        netVolumeM3: stNet,
        tonnageEst: Math.round(Math.abs(stNet) * stDens * 10) / 10,
        notes: st.notes,
        createdAt: new Date().toISOString(),
      });
    });

    writeStorage(STORAGE_KEY_STOCKPILES, existingStockpiles);
    return this.syncSurveyTotalsFromStockpiles(survey.id) || survey;
  }

  updateSurvey(id: number, data: Partial<Survey>): Survey | null {
    const surveys = this.getSurveys();
    const idx = surveys.findIndex((s) => s.id === id);
    if (idx === -1) return null;

    const current = surveys[idx];
    let nextZoneIds = getSurveyZoneIds(current);
    if (data.zoneIds !== undefined || data.zoneId !== undefined) {
      const existingZoneIds = new Set(this.getZones().map((z) => z.id));
      const candidateZoneIds = normalizeSurveyZoneIds(
        data.zoneIds !== undefined ? data.zoneIds : undefined,
        data.zoneId !== undefined ? data.zoneId : current.zoneId
      ).filter((zId) => existingZoneIds.has(zId));
      if (candidateZoneIds.length === 0) {
        throw new Error('Cada vuelo debe pertenecer al menos a una zona válida.');
      }
      nextZoneIds = candidateZoneIds;
    }
    const nextZoneId = nextZoneIds[0];

    const childStockpilesForDens = this.getStockpilesBySurvey(id);
    const density = childStockpilesForDens[0]?.densityTonM3 || 1.68;

    const nextFill = data.fillVolumeM3 !== undefined ? Number(data.fillVolumeM3) : current.fillVolumeM3;
    const nextCut = data.cutVolumeM3 !== undefined ? Number(data.cutVolumeM3) : current.cutVolumeM3;
    const nextNet = data.netVolumeM3 !== undefined ? Number(data.netVolumeM3) : nextFill - nextCut;
    const nextTonnage =
      data.tonnageEst !== undefined
        ? Number(data.tonnageEst)
        : Math.round(Math.abs(nextNet) * density * 10) / 10;

    const resolvedWebUrl =
      data.webUrl !== undefined
        ? normalizeFlightWebUrl(data.webUrl)
        : normalizeFlightWebUrl(current.webUrl);

    const nextSurvey: Survey = {
      ...current,
      ...data,
      zoneId: nextZoneId,
      zoneIds: nextZoneIds,
      fillVolumeM3: nextFill,
      cutVolumeM3: nextCut,
      netVolumeM3: nextNet,
      tonnageEst: nextTonnage,
    };
    if (resolvedWebUrl) {
      nextSurvey.webUrl = resolvedWebUrl;
    } else {
      delete nextSurvey.webUrl;
    }
    if (data.photoUrl === undefined && current.photoUrl) {
      nextSurvey.photoUrl = current.photoUrl;
    } else if (!nextSurvey.photoUrl) {
      delete nextSurvey.photoUrl;
      delete nextSurvey.photoFileName;
    }
    if ('zonePhotos' in data && (!data.zonePhotos || Object.keys(data.zonePhotos).length === 0)) {
      delete nextSurvey.zonePhotos;
    }

    surveys[idx] = nextSurvey;
    writeStorage(STORAGE_KEY_SURVEYS, surveys);

    // Keep child stockpile / survey totals strictly consistent
    const flightStockpiles = this.getStockpilesBySurvey(id);
    if (flightStockpiles.length === 1 && (data.fillVolumeM3 !== undefined || data.cutVolumeM3 !== undefined)) {
      this.updateStockpile(flightStockpiles[0].id, {
        fillVolumeM3: nextFill,
        cutVolumeM3: nextCut,
      });
    } else if (flightStockpiles.length > 0) {
      this.syncSurveyTotalsFromStockpiles(id);
    }

    return this.getSurveys().find((s) => s.id === id) || surveys[idx];
  }

  updateSurveyStatus(id: number, status: SurveyStatus): Survey | null {
    const surveys = this.getSurveys();
    const idx = surveys.findIndex((s) => s.id === id);
    if (idx === -1) return null;
    surveys[idx] = { ...surveys[idx], status };
    writeStorage(STORAGE_KEY_SURVEYS, surveys);
    return surveys[idx];
  }

  deleteSurvey(id: number): void {
    const remainingStockpiles = this.getStockpiles().filter((st) => st.surveyId !== id);
    writeStorage(STORAGE_KEY_STOCKPILES, remainingStockpiles);

    const remainingDeliverables = this.getDeliverables().filter((d) => d.surveyId !== id);
    writeStorage(STORAGE_KEY_DELIVERABLES, remainingDeliverables);

    const surveys = this.getSurveys().filter((s) => s.id !== id);
    writeStorage(STORAGE_KEY_SURVEYS, surveys);
  }

  // STOCKPILES (ACOPIOS - Relationship: 1 Survey/Vuelo -> 1..N Stockpiles; 1 Stockpile -> 1 unique Survey)
  getStockpiles(): Stockpile[] {
    const stored = readStorage<Stockpile[] | null>(STORAGE_KEY_STOCKPILES, null);
    const list: Stockpile[] = stored ? [...stored] : [...INITIAL_STOCKPILES];

    // Ensure every existing Survey has at least 1 Stockpile (migration safety)
    const surveys = this.getSurveys();
    const zones = this.getZones();
    const surveyIdsWithStockpiles = new Set(list.map((st) => st.surveyId));
    let mutated = !stored;
    let nextId = list.length > 0 ? Math.max(...list.map((st) => st.id)) + 1 : 1;

    surveys.forEach((s) => {
      if (!surveyIdsWithStockpiles.has(s.id)) {
        mutated = true;
        const primaryZId = getSurveyZoneIds(s)[0] ?? s.zoneId;
        const z = zones.find((item) => item.id === primaryZId);
        list.push({
          id: nextId++,
          surveyId: s.id,
          name: z ? `Acopio ${z.name}` : `Acopio ${s.flightCode}`,
          code: `ACO-${s.id}-01`,
          stockpileType: 'stockpile',
          material: 'Árido clasificado',
          densityTonM3: 1.68,
          baseElevationM: 115.0,
          areaM2: estimateStockpileAreaM2(s.fillVolumeM3, s.cutVolumeM3),
          fillVolumeM3: s.fillVolumeM3,
          cutVolumeM3: s.cutVolumeM3,
          netVolumeM3: s.netVolumeM3,
          tonnageEst: s.tonnageEst,
          notes: s.notes,
        });
      }
    });

    for (let i = 0; i < list.length; i++) {
      if (list[i].areaM2 === undefined) {
        mutated = true;
        list[i] = {
          ...list[i],
          areaM2: estimateStockpileAreaM2(list[i].fillVolumeM3, list[i].cutVolumeM3),
        };
      }
    }

    if (mutated) {
      writeStorage(STORAGE_KEY_STOCKPILES, list);
    }
    return list;
  }

  getStockpilesBySurvey(surveyId: number): Stockpile[] {
    return this.getStockpiles().filter((st) => st.surveyId === surveyId);
  }

  syncSurveyTotalsFromStockpiles(surveyId: number): Survey | null {
    const surveys = this.getSurveys();
    const idx = surveys.findIndex((s) => s.id === surveyId);
    if (idx === -1) return null;

    const childStockpiles = this.getStockpiles().filter((st) => st.surveyId === surveyId);
    if (childStockpiles.length === 0) return surveys[idx];

    const totalFill = Math.round(childStockpiles.reduce((acc, st) => acc + st.fillVolumeM3, 0) * 10) / 10;
    const totalCut = Math.round(childStockpiles.reduce((acc, st) => acc + st.cutVolumeM3, 0) * 10) / 10;
    const totalNet = Math.round((totalFill - totalCut) * 10) / 10;
    const totalTons = Math.round(childStockpiles.reduce((acc, st) => acc + st.tonnageEst, 0) * 10) / 10;

    surveys[idx] = {
      ...surveys[idx],
      fillVolumeM3: totalFill,
      cutVolumeM3: totalCut,
      netVolumeM3: totalNet,
      tonnageEst: totalTons,
    };
    writeStorage(STORAGE_KEY_SURVEYS, surveys);
    return surveys[idx];
  }

  private resolveSurveyScope(
    survey: Survey,
    zones: Zone[],
    quarries: Quarry[]
  ): { quarryId: number | null; clientId: number | null } {
    const zIds = getSurveyZoneIds(survey);
    for (const zId of zIds) {
      const z = zones.find((item) => item.id === zId);
      if (z) {
        const q = quarries.find((item) => item.id === z.quarryId);
        return { quarryId: z.quarryId, clientId: q?.clientId ?? null };
      }
    }
    return { quarryId: null, clientId: null };
  }

  private validateZoneInSameQuarryAndClient(
    targetZoneId: number,
    referenceSurvey: Survey,
    zones: Zone[],
    quarries: Quarry[]
  ): Zone {
    const targetZone = zones.find((z) => z.id === targetZoneId);
    if (!targetZone) {
      throw new Error('La zona seleccionada no existe.');
    }
    const targetQuarry = quarries.find((q) => q.id === targetZone.quarryId);
    if (!targetQuarry) {
      throw new Error('La cantera asociada a la zona seleccionada no existe.');
    }
    const refScope = this.resolveSurveyScope(referenceSurvey, zones, quarries);
    if (
      (refScope.quarryId !== null && targetZone.quarryId !== refScope.quarryId) ||
      (refScope.clientId !== null && targetQuarry.clientId !== refScope.clientId)
    ) {
      throw new Error(
        'Solo se puede cambiar un acopio a otra zona dentro de la misma cantera y cliente.'
      );
    }
    return targetZone;
  }

  createStockpile(data: Partial<Stockpile>): Stockpile {
    const surveys = this.getSurveys();
    const zones = this.getZones();
    const quarries = this.getQuarries();
    const ownerSurveyId = Number(data.surveyId);
    const parentSurveyIdx = surveys.findIndex((s) => s.id === ownerSurveyId);
    const parentSurvey = parentSurveyIdx !== -1 ? surveys[parentSurveyIdx] : undefined;
    if (!ownerSurveyId || !parentSurvey) {
      throw new Error('Cada acopio debe pertenecer obligatoriamente a un único vuelo válido.');
    }

    const stockpiles = this.getStockpiles();
    const newId = stockpiles.length > 0 ? Math.max(...stockpiles.map((st) => st.id)) + 1 : 1;
    const density = Math.max(0.1, Number(data.densityTonM3 ?? 1.68));
    const fillVol = Number(data.fillVolumeM3 ?? 15000);
    const cutVol = Number(data.cutVolumeM3 ?? 0);
    const netVol = fillVol - cutVol;
    const tonnage = Math.round(Math.abs(netVol) * density * 10) / 10;

    const costPerTonEur =
      typeof data.costPerTonEur === 'number' &&
      Number.isFinite(data.costPerTonEur) &&
      data.costPerTonEur >= 0
        ? Math.round(data.costPerTonEur * 100) / 100
        : undefined;

    const normalizedZoneId =
      data.zoneId !== undefined && Number.isInteger(Number(data.zoneId)) && Number(data.zoneId) > 0
        ? Number(data.zoneId)
        : undefined;

    if (normalizedZoneId !== undefined) {
      this.validateZoneInSameQuarryAndClient(normalizedZoneId, parentSurvey, zones, quarries);
      const currentSurveyZoneIds = getSurveyZoneIds(parentSurvey);
      const primaryZoneId = currentSurveyZoneIds[0] ?? parentSurvey.zoneId;
      if (!currentSurveyZoneIds.includes(normalizedZoneId)) {
        // Backfill explicit zoneId on legacy siblings so they remain in their original zone
        for (let i = 0; i < stockpiles.length; i++) {
          if (
            stockpiles[i].surveyId === ownerSurveyId &&
            !(stockpiles[i].zoneId && stockpiles[i].zoneId! > 0) &&
            primaryZoneId
          ) {
            stockpiles[i] = { ...stockpiles[i], zoneId: primaryZoneId };
          }
        }
        const nextSurveyZoneIds = [...currentSurveyZoneIds, normalizedZoneId];
        surveys[parentSurveyIdx] = {
          ...parentSurvey,
          zoneId: nextSurveyZoneIds[0],
          zoneIds: nextSurveyZoneIds,
        };
        writeStorage(STORAGE_KEY_SURVEYS, surveys);
      }
    }

    const stockpile: Stockpile = {
      id: newId,
      surveyId: ownerSurveyId,
      ...(normalizedZoneId !== undefined ? { zoneId: normalizedZoneId } : {}),
      name: data.name || `Acopio #${newId}`,
      code: data.code || `ACO-${ownerSurveyId}-${newId}`,
      stockpileType: data.stockpileType || 'stockpile',
      material: data.material || 'Sin asignar',
      densityTonM3: density,
      baseElevationM: Number(data.baseElevationM ?? 115.0),
      areaM2:
        data.areaM2 !== undefined
          ? Math.max(0, Math.round(Number(data.areaM2) || 0))
          : estimateStockpileAreaM2(fillVol, cutVol),
      cutVolumeM3: cutVol,
      fillVolumeM3: fillVol,
      netVolumeM3: netVol,
      tonnageEst: tonnage,
      ...(costPerTonEur !== undefined ? { costPerTonEur } : {}),
      notes: data.notes,
      photoUrl: data.photoUrl,
      photoFileName: data.photoFileName,
      createdAt: new Date().toISOString(),
    };

    stockpiles.push(stockpile);
    writeStorage(STORAGE_KEY_STOCKPILES, stockpiles);
    this.syncSurveyTotalsFromStockpiles(ownerSurveyId);
    return stockpile;
  }

  updateStockpile(id: number, data: Partial<Stockpile>): Stockpile | null {
    const stockpiles = this.getStockpiles();
    const idx = stockpiles.findIndex((st) => st.id === id);
    if (idx === -1) return null;

    const surveys = this.getSurveys();
    const zones = this.getZones();
    const quarries = this.getQuarries();

    const current = stockpiles[idx];
    const oldSurveyId = current.surveyId;
    const oldSurvey = surveys.find((s) => s.id === oldSurveyId);
    const oldSurveyZoneIds = oldSurvey ? getSurveyZoneIds(oldSurvey) : [];
    const oldEffectiveZoneId =
      current.zoneId && current.zoneId > 0
        ? current.zoneId
        : oldSurveyZoneIds[0] ?? oldSurvey?.zoneId;

    let nextSurveyId = current.surveyId;
    if (data.surveyId !== undefined && Number(data.surveyId) !== current.surveyId) {
      const candidateSurveyId = Number(data.surveyId);
      const candidateSurvey = surveys.find((s) => s.id === candidateSurveyId);
      if (!candidateSurvey) {
        throw new Error('Cada acopio debe pertenecer a un único vuelo válido.');
      }
      if (oldSurvey) {
        const oldScope = this.resolveSurveyScope(oldSurvey, zones, quarries);
        const nextScope = this.resolveSurveyScope(candidateSurvey, zones, quarries);
        if (
          (oldScope.quarryId !== null &&
            nextScope.quarryId !== null &&
            oldScope.quarryId !== nextScope.quarryId) ||
          (oldScope.clientId !== null &&
            nextScope.clientId !== null &&
            oldScope.clientId !== nextScope.clientId)
        ) {
          throw new Error(
            'Solo se puede mover un acopio a vuelos o zonas dentro de la misma cantera y cliente.'
          );
        }
      }
      const oldSiblings = stockpiles.filter((st) => st.surveyId === oldSurveyId);
      if (oldSiblings.length <= 1) {
        throw new Error('El vuelo de origen debe conservar al menos un acopio.');
      }
      nextSurveyId = candidateSurveyId;
    }

    const nextDensity = Math.max(0.1, Number(data.densityTonM3 ?? current.densityTonM3 ?? 1.68));
    const nextFill = Number(data.fillVolumeM3 ?? current.fillVolumeM3);
    const nextCut = Number(data.cutVolumeM3 ?? current.cutVolumeM3);
    const nextNet = nextFill - nextCut;
    const nextTonnage = Math.round(Math.abs(nextNet) * nextDensity * 10) / 10;

    const nextAreaM2 =
      data.areaM2 !== undefined
        ? Math.max(0, Math.round(Number(data.areaM2) || 0))
        : current.areaM2 ?? estimateStockpileAreaM2(nextFill, nextCut);

    const nextCostPerTonEur =
      'costPerTonEur' in data
        ? typeof data.costPerTonEur === 'number' &&
          Number.isFinite(data.costPerTonEur) &&
          data.costPerTonEur >= 0
          ? Math.round(data.costPerTonEur * 100) / 100
          : undefined
        : current.costPerTonEur;

    const nextZoneId =
      'zoneId' in data
        ? Number.isInteger(Number(data.zoneId)) && Number(data.zoneId) > 0
          ? Number(data.zoneId)
          : undefined
        : current.zoneId;

    const targetSurveyIdx = surveys.findIndex((s) => s.id === nextSurveyId);
    const targetSurvey = targetSurveyIdx !== -1 ? surveys[targetSurveyIdx] : undefined;

    if (nextZoneId !== undefined && targetSurvey) {
      this.validateZoneInSameQuarryAndClient(nextZoneId, targetSurvey, zones, quarries);
      const targetSurveyZoneIds = getSurveyZoneIds(targetSurvey);
      const primaryZoneId = targetSurveyZoneIds[0] ?? targetSurvey.zoneId;

      // Backfill explicit zoneId on legacy siblings of the target survey so they stay in their original zone
      for (let i = 0; i < stockpiles.length; i++) {
        if (
          i !== idx &&
          stockpiles[i].surveyId === nextSurveyId &&
          !(stockpiles[i].zoneId && stockpiles[i].zoneId! > 0) &&
          primaryZoneId
        ) {
          stockpiles[i] = { ...stockpiles[i], zoneId: primaryZoneId };
        }
      }

      if (!targetSurveyZoneIds.includes(nextZoneId)) {
        const remainingInOldZone = stockpiles.filter(
          (st, stIdx) =>
            stIdx !== idx &&
            st.surveyId === nextSurveyId &&
            (st.zoneId && st.zoneId > 0 ? st.zoneId : primaryZoneId) === oldEffectiveZoneId
        );
        const shouldReplaceSingleZone =
          oldSurveyId === nextSurveyId &&
          oldEffectiveZoneId !== undefined &&
          oldEffectiveZoneId !== nextZoneId &&
          targetSurveyZoneIds.length === 1 &&
          targetSurveyZoneIds[0] === oldEffectiveZoneId &&
          remainingInOldZone.length === 0;

        const nextSurveyZoneIds = shouldReplaceSingleZone
          ? [nextZoneId]
          : [...targetSurveyZoneIds, nextZoneId];

        surveys[targetSurveyIdx] = {
          ...targetSurvey,
          zoneId: nextSurveyZoneIds[0],
          zoneIds: nextSurveyZoneIds,
        };
        writeStorage(STORAGE_KEY_SURVEYS, surveys);
      }
    }

    const updatedRecord: Stockpile = {
      ...current,
      ...data,
      surveyId: nextSurveyId,
      densityTonM3: nextDensity,
      areaM2: nextAreaM2,
      fillVolumeM3: nextFill,
      cutVolumeM3: nextCut,
      netVolumeM3: nextNet,
      tonnageEst: nextTonnage,
    };
    if (nextZoneId !== undefined) {
      updatedRecord.zoneId = nextZoneId;
    } else {
      delete updatedRecord.zoneId;
    }
    if (nextCostPerTonEur !== undefined) {
      updatedRecord.costPerTonEur = nextCostPerTonEur;
    } else {
      delete updatedRecord.costPerTonEur;
    }

    stockpiles[idx] = updatedRecord;
    writeStorage(STORAGE_KEY_STOCKPILES, stockpiles);
    this.syncSurveyTotalsFromStockpiles(nextSurveyId);
    if (oldSurveyId !== nextSurveyId) {
      this.syncSurveyTotalsFromStockpiles(oldSurveyId);
    }
    return stockpiles[idx];
  }

  moveStockpileToZone(
    stockpileId: number,
    targetZoneId: number,
    options?: { targetSurveyId?: number }
  ): {
    stockpile: Stockpile;
    targetZone: Zone;
    targetSurvey: Survey;
    linkedFlightToZone: boolean;
  } {
    const stockpiles = this.getStockpiles();
    const current = stockpiles.find((st) => st.id === stockpileId);
    if (!current) {
      throw new Error('No se encontró el acopio seleccionado.');
    }
    const surveys = this.getSurveys();
    const zones = this.getZones();
    const quarries = this.getQuarries();

    const currentSurvey = surveys.find((s) => s.id === current.surveyId);
    if (!currentSurvey) {
      throw new Error('No se encontró el vuelo vinculado al acopio.');
    }

    const targetZone = this.validateZoneInSameQuarryAndClient(
      targetZoneId,
      currentSurvey,
      zones,
      quarries
    );

    const destSurveyId =
      options?.targetSurveyId && options.targetSurveyId !== current.surveyId
        ? options.targetSurveyId
        : current.surveyId;
    const destSurveyBefore = surveys.find((s) => s.id === destSurveyId) || currentSurvey;
    const hadZoneBefore = getSurveyZoneIds(destSurveyBefore).includes(targetZone.id);

    const updated = this.updateStockpile(stockpileId, {
      ...(destSurveyId !== current.surveyId ? { surveyId: destSurveyId } : {}),
      zoneId: targetZone.id,
    });
    if (!updated) {
      throw new Error('No se pudo actualizar la zona del acopio.');
    }

    const updatedSurvey =
      this.getSurveys().find((s) => s.id === updated.surveyId) || destSurveyBefore;

    return {
      stockpile: updated,
      targetZone,
      targetSurvey: updatedSurvey,
      linkedFlightToZone: !hadZoneBefore,
    };
  }

  deleteStockpile(id: number): void {
    const stockpiles = this.getStockpiles();
    const target = stockpiles.find((st) => st.id === id);
    if (!target) return;

    const siblings = stockpiles.filter((st) => st.surveyId === target.surveyId);
    if (siblings.length <= 1) {
      throw new Error('Cada vuelo debe tener al menos un acopio registrado.');
    }

    const remaining = stockpiles.filter((st) => st.id !== id);
    writeStorage(STORAGE_KEY_STOCKPILES, remaining);
    this.syncSurveyTotalsFromStockpiles(target.surveyId);
  }

  copyStockpilesToSurvey(params: {
    sourceStockpileIds: number[];
    targetSurveyId: number;
    zoneId?: number;
  }): { copied: Stockpile[]; targetSurvey: Survey } {
    const uniqueSourceIds = Array.from(
      new Set(
        (params.sourceStockpileIds || [])
          .map((id) => Number(id))
          .filter((id) => Number.isInteger(id) && id > 0)
      )
    );
    if (uniqueSourceIds.length === 0) {
      throw new Error('Selecciona al menos un acopio para copiar.');
    }

    const surveys = this.getSurveys();
    const zones = this.getZones();
    const quarries = this.getQuarries();
    const stockpiles = this.getStockpiles();

    const targetSurveyId = Number(params.targetSurveyId);
    const targetSurvey = surveys.find((s) => s.id === targetSurveyId);
    if (!targetSurvey) {
      throw new Error('Vuelo de destino no encontrado.');
    }

    const zoneById = new Map(zones.map((z) => [z.id, z]));
    const quarryById = new Map(quarries.map((q) => [q.id, q]));

    const getSurveyClientIds = (survey: Survey): Set<number> => {
      const clientIds = new Set<number>();
      getSurveyZoneIds(survey).forEach((zId) => {
        const z = zoneById.get(zId);
        const q = z ? quarryById.get(z.quarryId) : undefined;
        if (q?.clientId) clientIds.add(q.clientId);
      });
      return clientIds;
    };

    const targetZoneIds = getSurveyZoneIds(targetSurvey);
    if (targetZoneIds.length === 0) {
      throw new Error('El vuelo de destino no tiene ninguna zona asignada.');
    }
    if (params.zoneId !== undefined && !targetZoneIds.includes(Number(params.zoneId))) {
      throw new Error('El vuelo de destino no pertenece a la zona seleccionada.');
    }
    const targetClientIds = getSurveyClientIds(targetSurvey);

    const stockpileById = new Map(stockpiles.map((st) => [st.id, st]));
    const selectedSources = uniqueSourceIds
      .map((id) => stockpileById.get(id))
      .filter((st): st is Stockpile => Boolean(st));

    if (selectedSources.length === 0) {
      throw new Error('No se encontraron los acopios seleccionados.');
    }

    for (const st of selectedSources) {
      const sourceSurvey = surveys.find((s) => s.id === st.surveyId);
      if (!sourceSurvey) {
        throw new Error(`No se encontró el vuelo de origen del acopio "${st.name}".`);
      }
      if (sourceSurvey.id === targetSurvey.id) {
        throw new Error('El vuelo de origen y el vuelo de destino deben ser diferentes.');
      }
      const sourceZoneIds = getSurveyZoneIds(sourceSurvey);
      const sameZone =
        params.zoneId !== undefined
          ? sourceZoneIds.includes(Number(params.zoneId)) && targetZoneIds.includes(Number(params.zoneId))
          : sourceZoneIds.some((zId) => targetZoneIds.includes(zId));
      if (!sameZone) {
        throw new Error(
          `El acopio "${st.name}" no pertenece a la misma zona que el vuelo de destino.`
        );
      }
      const sourceClientIds = getSurveyClientIds(sourceSurvey);
      const sameClient = Array.from(sourceClientIds).some((cId) => targetClientIds.has(cId));
      if (!sameClient) {
        throw new Error(
          `El acopio "${st.name}" no pertenece al mismo cliente que el vuelo de destino.`
        );
      }
    }

    let nextId = stockpiles.length > 0 ? Math.max(...stockpiles.map((st) => st.id)) + 1 : 1;
    const nowIso = new Date().toISOString();
    const copied: Stockpile[] = selectedSources.map((st) => {
      const copiedZoneId =
        params.zoneId !== undefined && Number.isInteger(Number(params.zoneId)) && Number(params.zoneId) > 0
          ? Number(params.zoneId)
          : st.zoneId && targetZoneIds.includes(st.zoneId)
            ? st.zoneId
            : undefined;
      return {
        id: nextId++,
        surveyId: targetSurvey.id,
        ...(copiedZoneId !== undefined ? { zoneId: copiedZoneId } : {}),
        name: st.name,
        code: st.code,
        stockpileType: st.stockpileType || 'stockpile',
        material: st.material || 'Sin asignar',
        densityTonM3: Math.max(0.1, Number(st.densityTonM3 ?? 1.68)),
        baseElevationM: Number(st.baseElevationM ?? 115.0),
        areaM2: 0,
        cutVolumeM3: 0,
        fillVolumeM3: 0,
        netVolumeM3: 0,
        tonnageEst: 0,
        ...(typeof st.costPerTonEur === 'number' &&
        Number.isFinite(st.costPerTonEur) &&
        st.costPerTonEur >= 0
          ? { costPerTonEur: Math.round(st.costPerTonEur * 100) / 100 }
          : {}),
        notes: st.notes,
        createdAt: nowIso,
      };
    });

    const updatedStockpiles = [...stockpiles, ...copied];
    writeStorage(STORAGE_KEY_STOCKPILES, updatedStockpiles);
    this.syncSurveyTotalsFromStockpiles(targetSurvey.id);
    return { copied, targetSurvey };
  }

  // DELIVERABLES
  getDeliverables(): Deliverable[] {
    return readStorage<Deliverable[]>(STORAGE_KEY_DELIVERABLES, INITIAL_DELIVERABLES);
  }

  deleteDeliverable(id: number): void {
    const deliverables = this.getDeliverables().filter((d) => d.id !== id);
    writeStorage(STORAGE_KEY_DELIVERABLES, deliverables);
  }

  // USERS (Admin can list, create, edit, and delete portal users)
  getUsers(): AppUser[] {
    return readStorage<AppUser[]>(STORAGE_KEY_USERS, INITIAL_USERS);
  }

  createUser(data: Partial<AppUser>): AppUser {
    const users = this.getUsers();
    const newId = users.length > 0 ? Math.max(...users.map((u) => u.id)) + 1 : 1;
    const email = (data.email || '').trim();
    const username = (data.username || (email ? email.split('@')[0] : '') || `user${newId}`).trim();
    const cleanPassword = typeof data.password === 'string' ? data.password.trim() : '';
    const user: AppUser = {
      id: newId,
      uid: `user_${Date.now()}_${newId}`,
      username,
      email,
      ...(cleanPassword ? { password: cleanPassword } : {}),
      displayName: (data.displayName || '').trim() || username,
      role: data.role || 'client',
      clientId: data.role === 'admin' ? undefined : (data.clientId ?? 1),
      active: data.active !== false,
      createdAt: new Date().toISOString(),
    };
    users.push(user);
    writeStorage(STORAGE_KEY_USERS, users);
    return user;
  }

  updateUser(id: number, data: Partial<AppUser>): AppUser | null {
    const users = this.getUsers();
    const idx = users.findIndex((u) => u.id === id);
    if (idx === -1) return null;
    const nextRole = data.role ?? users[idx].role;
    const { password: nextPasswordRaw, ...restData } = data;
    const cleanPassword = typeof nextPasswordRaw === 'string' ? nextPasswordRaw.trim() : '';
    const nextEmail =
      data.email !== undefined ? data.email.trim() : (users[idx].email || '');
    const nextUsername =
      data.username !== undefined ? data.username.trim() : users[idx].username;
    users[idx] = {
      ...users[idx],
      ...restData,
      username: nextUsername,
      email: nextEmail,
      ...(cleanPassword ? { password: cleanPassword } : {}),
      clientId: nextRole === 'admin' ? undefined : (data.clientId ?? users[idx].clientId ?? 1),
    };
    writeStorage(STORAGE_KEY_USERS, users);
    return users[idx];
  }

  deleteUser(id: number): void {
    const users = this.getUsers().filter((u) => u.id !== id);
    writeStorage(STORAGE_KEY_USERS, users);
  }

  // AUTHENTICATION (Zero API, 100% client-side JavaScript backed by editable users store)
  authenticate(usernameOrEmail: string, password?: string): AppUser | null {
    const clean = usernameOrEmail.toLowerCase().trim();
    const cleanPass = (password || '').trim();
    if (!clean || !cleanPass) return null;

    const users = this.getUsers();

    // Legacy quick aliases mapped to initial client accounts if still present
    const aliasNormalized =
      clean === 'guadalquivir' || clean === 'aridosdelsur'
        ? 'cmorales@aridosdelsur.es'
        : clean === 'jarama' || clean === 'gravasmadrid'
        ? 'eramos@gravasmadrid.es'
        : clean;

    const matchedUser = users.find((u) => {
      if (u.active === false) return false;
      const uEmail = (u.email || '').trim().toLowerCase();
      const uUsername = (u.username || '').trim().toLowerCase();
      return (
        (Boolean(uUsername) && uUsername === clean) ||
        (Boolean(uEmail) && (uEmail === aliasNormalized || uEmail === clean))
      );
    });

    if (matchedUser) {
      if ((matchedUser.password || '') !== cleanPass) return null;
      const { password: _omitted, ...safeUser } = matchedUser;
      return safeUser;
    }

    return null;
  }

}

export const localDataStore = new LocalDataStore();
