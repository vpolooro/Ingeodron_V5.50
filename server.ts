import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import zlib from 'node:zlib';
import multer from 'multer';
import { ZipArchive } from 'archiver';
import yauzl from 'yauzl';
import type { Request, Response, NextFunction } from 'express';
import {
  autoMatchDxfPolygonsToStockpiles,
  parseDxfOverlayText,
} from './src/utils/dxfOverlayParser.ts';
import {
  groupPdfTextItemsIntoLines,
  parse3DsurveyMeasurementsLines,
} from './src/utils/pdfMeasurementsParser.ts';
import { ensureExampleAssetsSeeded } from './src/utils/exampleAssetsSeed.ts';
import {
  INITIAL_CLIENTS,
  INITIAL_QUARRIES,
  INITIAL_SURVEYS,
  INITIAL_STOCKPILES,
  INITIAL_ZONES,
} from './src/utils/initialPortalData.ts';
import type { FlightDxfOverlay, Quarry, Stockpile, Survey, Zone } from './src/types.ts';
import {
  normalizeSurveyZoneIds,
  surveyIntersectsZones,
} from './src/utils/surveyZones.ts';

const PORT = Number(process.env.PORT) || 3000;

const FILES_ROOT_DIR = path.resolve(
  process.env.FILES_ROOT_DIR || path.join(process.cwd(), 'storage')
);
const STORAGE_DIR = FILES_ROOT_DIR;
const TMP_UPLOAD_DIR = path.join(STORAGE_DIR, '.tmp');
const TMP_CHUNKS_DIR = path.join(TMP_UPLOAD_DIR, 'chunks');
const RESTORE_STAGING_DIR = path.join(TMP_UPLOAD_DIR, 'restore-staging');
const SESSION_SECRET_FILE_PATH = path.join(STORAGE_DIR, '.session-secret');
const DELIVERABLES_INDEX_PATH = path.join(STORAGE_DIR, 'deliverables-index.json');
const LEGACY_DELIVERABLES_INDEX_PATH = path.join(STORAGE_DIR, 'vuelos', 'deliverables-index.json');
const STOCKPILE_PHOTOS_INDEX_PATH = path.join(STORAGE_DIR, 'stockpile-photos.json');
const FLIGHT_PHOTOS_INDEX_PATH = path.join(STORAGE_DIR, 'flight-photos.json');
const ZONE_PHOTOS_INDEX_PATH = path.join(STORAGE_DIR, 'zone-photos.json');
const FLIGHT_DXF_INDEX_PATH = path.join(STORAGE_DIR, 'flight-dxf-overlays.json');
const USERS_FILE_PATH = path.join(FILES_ROOT_DIR, 'users.json');
const CLIENTS_FILE_PATH = path.join(FILES_ROOT_DIR, 'clients.json');
const MATERIALS_FILE_PATH = path.join(FILES_ROOT_DIR, 'materials.json');
const PORTAL_DATA_PATH = path.join(FILES_ROOT_DIR, 'portal-data.json');

function resolveSessionSecret(): string {
  const envSecret = process.env.SESSION_SECRET?.trim();
  if (envSecret && envSecret.length >= 16) {
    return envSecret;
  }
  try {
    fs.mkdirSync(FILES_ROOT_DIR, { recursive: true });
    if (fs.existsSync(SESSION_SECRET_FILE_PATH)) {
      const stored = fs.readFileSync(SESSION_SECRET_FILE_PATH, 'utf-8').trim();
      if (stored.length >= 32) {
        return stored;
      }
    }
    const generated = crypto.randomBytes(48).toString('hex');
    fs.writeFileSync(SESSION_SECRET_FILE_PATH, generated, { encoding: 'utf-8', mode: 0o600 });
    return generated;
  } catch {
    return crypto.randomBytes(48).toString('hex');
  }
}

const SESSION_SECRET = resolveSessionSecret();

// Atomic JSON write + mtimeMs-keyed in-memory cache to reduce disk I/O & JSON.parse overhead
interface CachedJsonEntry<T> {
  mtimeMs: number;
  data: T;
}
const jsonFileCache = new Map<string, CachedJsonEntry<unknown>>();

function cloneTopLevelJson<T>(val: T): T {
  return Array.isArray(val) ? ([...val] as unknown as T) : val;
}

function readJsonFileCached<T>(filePath: string, fallback: () => T): T {
  const resolved = path.resolve(filePath);
  try {
    const stat = fs.statSync(resolved);
    const cached = jsonFileCache.get(resolved) as CachedJsonEntry<T> | undefined;
    if (cached && cached.mtimeMs === stat.mtimeMs) {
      return cloneTopLevelJson(cached.data);
    }
    const raw = fs.readFileSync(resolved, 'utf-8');
    const parsed = JSON.parse(raw) as T;
    jsonFileCache.set(resolved, { mtimeMs: stat.mtimeMs, data: cloneTopLevelJson(parsed) });
    return cloneTopLevelJson(parsed);
  } catch {
    jsonFileCache.delete(resolved);
    return fallback();
  }
}

function writeJsonFileAtomicSync<T>(filePath: string, data: T): void {
  ensureStorageDirectories();
  const resolved = path.resolve(filePath);
  const tmpPath = `${resolved}.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const serialized = JSON.stringify(data, null, 2);
  try {
    fs.writeFileSync(tmpPath, serialized, 'utf-8');
    fs.renameSync(tmpPath, resolved);
    try {
      const stat = fs.statSync(resolved);
      jsonFileCache.set(resolved, { mtimeMs: stat.mtimeMs, data: cloneTopLevelJson(data) });
    } catch {
      jsonFileCache.delete(resolved);
    }
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore temp cleanup failure
    }
    throw err;
  }
}

interface ServerPortalData {
  seededFromDefaults?: boolean;
  updatedAt: string;
  quarries: Quarry[];
  zones: Zone[];
  surveys: Survey[];
  stockpiles: Stockpile[];
}

interface StoredUser {
  id: number;
  uid: string;
  username?: string;
  email?: string;
  password?: string;
  passwordHash?: string;
  displayName?: string;
  role: 'admin' | 'client';
  clientId?: number;
  active?: boolean;
  directLinkTokenId?: string;
  directLinkActivatedAt?: string;
  directLinkValidityDays?: number | null;
  directLinkExpiresAt?: string | null;
  createdAt?: string;
}

interface StoredClient {
  id: number;
  code: string;
  name: string;
  cif?: string;
  contactName?: string;
  contactEmail?: string;
  phone?: string;
  notes?: string;
  logoUrl?: string;
  viewer3dEnabled?: boolean;
  webViewerEnabled?: boolean;
  trialNoticeEnabled?: boolean;
  createdAt?: string;
}

interface AuthTokenPayload {
  userId: number;
  username?: string;
  email?: string;
  role: 'admin' | 'client';
  clientId?: number;
  clientCode?: string;
  clientFolder?: string;
  exp: number;
}

interface DirectLinkTokenPayload {
  type: 'direct_link';
  userId: number;
  tokenId: string;
  iat: number;
  exp?: number;
}

interface ServerDeliverableRecord {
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

interface ServerStockpilePhotoRecord {
  stockpileId: number;
  surveyId?: number;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
  clientFolder: string;
  flightSubFolder: string;
  fileName: string;
  storedFileName: string;
  photoUrl: string;
  relativePath: string;
  updatedAt: string;
}

interface ServerFlightPhotoRecord {
  surveyId: number;
  zoneId?: number | null;
  zoneName?: string;
  zoneCode?: string;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
  clientFolder: string;
  flightSubFolder: string;
  fileName: string;
  storedFileName: string;
  photoUrl: string;
  relativePath: string;
  updatedAt: string;
}

interface ServerZonePhotoRecord {
  zoneId: number;
  quarryId?: number;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
  clientFolder: string;
  zoneName?: string;
  zoneCode?: string;
  fileName: string;
  storedFileName: string;
  photoUrl: string;
  relativePath: string;
  updatedAt: string;
}

function ensureStorageDirectories(): void {
  fs.mkdirSync(FILES_ROOT_DIR, { recursive: true });
  fs.mkdirSync(TMP_UPLOAD_DIR, { recursive: true });
  fs.mkdirSync(TMP_CHUNKS_DIR, { recursive: true });
}

const MAX_FOLDER_CODE_LEN = 8;
const MAX_FOLDER_LABEL_LEN = 18;
const FOLDER_LEGAL_SUFFIXES = new Set([
  'sa',
  'sl',
  'slu',
  'sau',
  'slne',
  'scoop',
  'sll',
  'cb',
  'sc',
  'srl',
  'ltd',
  'llc',
  'inc',
  'gmbh',
]);
const FOLDER_STOP_WORDS = new Set(['y', 'e', 'de', 'del', 'la', 'las', 'el', 'los', 'en']);

function sanitizeClientCode(rawCode?: string): string {
  const cleaned = String(rawCode || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '')
    .toLowerCase()
    .slice(0, MAX_FOLDER_CODE_LEN);
  return cleaned || 'c000';
}

function sanitizeClientFolderLabel(rawName?: string): string {
  const tokens = String(rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);

  if (tokens.length === 0) return 'cliente';

  const coreTokens = tokens.filter(
    (t) => !FOLDER_LEGAL_SUFFIXES.has(t) && !FOLDER_STOP_WORDS.has(t)
  );
  const activeTokens = coreTokens.length > 0 ? coreTokens : tokens;

  let result = '';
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

  return result.replace(/^_+|_+$/g, '') || 'cliente';
}

function buildClientFolderName(clientCode?: string, clientName?: string): string {
  return `${sanitizeClientCode(clientCode)}-${sanitizeClientFolderLabel(clientName)}`;
}

const MAX_FLIGHT_CODE_LEN = 20;
const MAX_FLIGHT_LABEL_LEN = 30;

/**
 * Sanitizes a flight code for use in a subfolder name.
 * Keeps alphanumeric characters and common separators.
 * Example: "VUE-100-JUN" → "VUE-100-JUN"
 */
function sanitizeFlightCode(rawCode?: string): string {
  return String(rawCode || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '')
    .slice(0, MAX_FLIGHT_CODE_LEN)
    .replace(/^[-_]+|[-_]+$/g, '') || 'vuelo';
}

/**
 * Sanitizes a flight mission name/notes for use in a subfolder label.
 * Removes accents, special characters, replaces spaces with underscores.
 * Example: "Misión Fotogramétrica Cantera" → "Mision_Fotogrametrica_Cantera"
 */
function sanitizeFlightLabel(rawLabel?: string): string {
  const cleaned = String(rawLabel || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9\s_-]+/g, '')
    .trim()
    .replace(/\s+/g, '_')
    .slice(0, MAX_FLIGHT_LABEL_LEN)
    .replace(/^[_-]+|[_-]+$/g, '');
  return cleaned || 'vuelo';
}

/**
 * Builds the flight subfolder name: `<flightCode>-<missionLabel>`.
 * Example: "120V" + "Vuelo cantera" → "120V-Vuelo_cantera"
 */
function buildFlightSubFolderName(flightCode?: string, flightNotes?: string): string {
  const code = sanitizeFlightCode(flightCode);
  const label = sanitizeFlightLabel(flightNotes);
  return `${code}-${label}`;
}

function sanitizeFolderSegment(rawName: string): string {
  const cleaned = String(rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, MAX_FOLDER_CODE_LEN + 1 + MAX_FOLDER_LABEL_LEN);
  return cleaned || 'c000-cliente';
}

function sanitizeFlightSubFolderSegment(rawName: string): string {
  const cleaned = String(rawName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, MAX_FLIGHT_CODE_LEN + 1 + MAX_FLIGHT_LABEL_LEN);
  return cleaned || 'vuelo';
}

function ensureClientDirectoryOnDisk(
  clientCode?: string,
  clientName?: string,
  explicitFolder?: string
): {
  clientFolder: string;
  clientDir: string;
  created: boolean;
} {
  const clientFolder =
    explicitFolder && explicitFolder.trim()
      ? sanitizeFolderSegment(explicitFolder)
      : buildClientFolderName(clientCode, clientName);
  const clientDir = path.join(STORAGE_DIR, clientFolder);
  if (!isPathInsideDir(clientDir, STORAGE_DIR)) {
    throw new Error('Nombre de cliente no válido para carpeta.');
  }
  const existed = fs.existsSync(clientDir);
  if (!existed) {
    fs.mkdirSync(clientDir, { recursive: true });
  }
  return { clientFolder, clientDir, created: !existed };
}

/**
 * Ensures the flight subfolder exists inside the client directory.
 * Structure: storage/<clientFolder>/<flightCode>-<flightLabel>/
 * Returns the subfolder name and its absolute path.
 */
function ensureFlightSubDirectory(
  clientDir: string,
  flightCode?: string,
  flightNotes?: string
): {
  flightSubFolder: string;
  flightDir: string;
} {
  const flightSubFolder = buildFlightSubFolderName(flightCode, flightNotes);
  const flightDir = path.join(clientDir, flightSubFolder);
  if (!isPathInsideDir(flightDir, clientDir)) {
    throw new Error('Nombre de vuelo no válido para subcarpeta.');
  }
  if (!fs.existsSync(flightDir)) {
    fs.mkdirSync(flightDir, { recursive: true });
  }
  return { flightSubFolder, flightDir };
}

function sanitizeFileName(rawName: string): string {
  const base = path.basename(String(rawName || ''));
  const cleaned = base
    .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
    .replace(/\.\.+/g, '.')
    .trim();
  return cleaned || `entregable_${Date.now()}`;
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  const gb = mb / 1024;
  return `${gb.toFixed(2)} GB`;
}

function isPathInsideDir(targetPath: string, baseDir: string): boolean {
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(targetPath);
  return resolvedTarget.startsWith(resolvedBase + path.sep);
}

// ----------------------------------------------------------------------------
// PASSWORD HASHING & USERS/CLIENTS REPOSITORY
// ----------------------------------------------------------------------------
function hashPassword(password: string, salt?: string): string {
  const actualSalt = salt || crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, actualSalt, 64).toString('hex');
  return `${actualSalt}:${derived}`;
}

function verifyPassword(user: StoredUser, attempt: string): boolean {
  if (user.passwordHash) {
    const [salt, hash] = user.passwordHash.split(':');
    if (!salt || !hash) return false;
    const attemptHash = crypto.scryptSync(attempt, salt, 64).toString('hex');
    const bHash = Buffer.from(hash, 'hex');
    const bAttempt = Buffer.from(attemptHash, 'hex');
    return bHash.length === bAttempt.length && crypto.timingSafeEqual(bHash, bAttempt);
  }
  if (user.password) {
    return user.password === attempt;
  }
  return false;
}

const DEFAULT_USERS: StoredUser[] = [
  {
    id: 1,
    uid: 'user_admin_01',
    username: 'admin',
    email: 'admin@ingeodron.es',
    passwordHash: hashPassword('polo', 'ingeodron_salt_01'),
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
    passwordHash: hashPassword('polo', 'ingeodron_salt_02'),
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
    passwordHash: hashPassword('polo', 'ingeodron_salt_03'),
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
    passwordHash: hashPassword('polo', 'ingeodron_salt_04'),
    displayName: 'Francisco Vidal — Minería Levante',
    role: 'client',
    clientId: 3,
    active: true,
    createdAt: '2026-04-22T10:30:00.000Z',
  },
];

const DEFAULT_CLIENTS: StoredClient[] = INITIAL_CLIENTS.map((c) => ({ ...c }));

function readUsers(): StoredUser[] {
  ensureStorageDirectories();
  if (!fs.existsSync(USERS_FILE_PATH)) {
    writeUsers(DEFAULT_USERS, { skipExistingLookup: true });
    return cloneTopLevelJson(DEFAULT_USERS);
  }
  const parsed = readJsonFileCached<unknown>(USERS_FILE_PATH, () => DEFAULT_USERS);
  return Array.isArray(parsed) ? (parsed as StoredUser[]) : cloneTopLevelJson(DEFAULT_USERS);
}

function writeUsers(
  users: StoredUser[],
  options?: { skipExistingLookup?: boolean; allowDirectLinkMutation?: boolean }
): void {
  ensureStorageDirectories();
  const existingUsers =
    !options?.skipExistingLookup && fs.existsSync(USERS_FILE_PATH) ? readUsers() : [];

  const sanitized = users.map((u) => {
    const cleanEmail = typeof u.email === 'string' ? u.email.trim() : '';
    const cleanUsername = typeof u.username === 'string' ? u.username.trim() : '';
    const lowerEmail = cleanEmail.toLowerCase();
    const lowerUsername = cleanUsername.toLowerCase();

    const existing = existingUsers.find((ex) => {
      if (ex.id === u.id) return true;
      if (u.uid && ex.uid === u.uid) return true;
      const exUsername = typeof ex.username === 'string' ? ex.username.trim().toLowerCase() : '';
      if (lowerUsername && exUsername && exUsername === lowerUsername) return true;
      const exEmail = typeof ex.email === 'string' ? ex.email.trim().toLowerCase() : '';
      if (lowerEmail && exEmail && exEmail === lowerEmail) return true;
      return false;
    });

    const newPlainPassword = typeof u.password === 'string' ? u.password.trim() : '';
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

    const isClientRole = u.role === 'client';
    const resolvedTokenId = isClientRole
      ? options?.allowDirectLinkMutation
        ? incomingTokenId
        : existing?.directLinkTokenId
      : undefined;
    const resolvedActivatedAt =
      isClientRole && resolvedTokenId
        ? options?.allowDirectLinkMutation
          ? incomingActivatedAt
          : existing?.directLinkActivatedAt
        : undefined;
    const resolvedValidityDays =
      isClientRole && resolvedTokenId
        ? options?.allowDirectLinkMutation
          ? incomingValidityDays
          : existing?.directLinkValidityDays
        : undefined;
    const resolvedExpiresAt =
      isClientRole && resolvedTokenId
        ? options?.allowDirectLinkMutation
          ? incomingExpiresAt
          : existing?.directLinkExpiresAt
        : undefined;

    return {
      ...rest,
      username: cleanUsername || existing?.username || (cleanEmail ? cleanEmail.split('@')[0] : `user${u.id}`),
      email: cleanEmail,
      ...(nextHash ? { passwordHash: nextHash } : {}),
      ...(resolvedTokenId ? { directLinkTokenId: resolvedTokenId } : {}),
      ...(resolvedTokenId && resolvedActivatedAt
        ? { directLinkActivatedAt: resolvedActivatedAt }
        : {}),
      ...(resolvedTokenId && resolvedValidityDays !== undefined
        ? { directLinkValidityDays: resolvedValidityDays }
        : {}),
      ...(resolvedTokenId && resolvedExpiresAt !== undefined
        ? { directLinkExpiresAt: resolvedExpiresAt }
        : {}),
    };
  });
  writeJsonFileAtomicSync(USERS_FILE_PATH, sanitized);
}

function readClients(): StoredClient[] {
  ensureStorageDirectories();
  if (!fs.existsSync(CLIENTS_FILE_PATH)) {
    writeClients(DEFAULT_CLIENTS);
    return cloneTopLevelJson(DEFAULT_CLIENTS);
  }
  const parsed = readJsonFileCached<unknown>(CLIENTS_FILE_PATH, () => DEFAULT_CLIENTS);
  return Array.isArray(parsed) ? (parsed as StoredClient[]) : cloneTopLevelJson(DEFAULT_CLIENTS);
}

function writeClients(clients: StoredClient[]): void {
  writeJsonFileAtomicSync(CLIENTS_FILE_PATH, clients);
}

function createDefaultPortalData(): ServerPortalData {
  return {
    seededFromDefaults: true,
    updatedAt: new Date().toISOString(),
    quarries: INITIAL_QUARRIES.map((q) => ({ ...q })),
    zones: INITIAL_ZONES.map((z) => ({ ...z })),
    surveys: INITIAL_SURVEYS.map((s) => ({ ...s })),
    stockpiles: INITIAL_STOCKPILES.map((st) => ({ ...st })),
  };
}

function readPortalData(): ServerPortalData {
  ensureStorageDirectories();
  if (!fs.existsSync(PORTAL_DATA_PATH)) {
    const initial = createDefaultPortalData();
    writeJsonFileAtomicSync(PORTAL_DATA_PATH, initial);
    return initial;
  }
  const parsed = readJsonFileCached<Partial<ServerPortalData> | null>(PORTAL_DATA_PATH, () => null);
  if (!parsed || typeof parsed !== 'object') {
    return createDefaultPortalData();
  }
  return {
    seededFromDefaults: Boolean(parsed.seededFromDefaults),
    updatedAt: parsed.updatedAt || new Date().toISOString(),
    quarries: Array.isArray(parsed.quarries) ? parsed.quarries : INITIAL_QUARRIES,
    zones: Array.isArray(parsed.zones) ? parsed.zones : INITIAL_ZONES,
    surveys: Array.isArray(parsed.surveys) ? parsed.surveys : INITIAL_SURVEYS,
    stockpiles: Array.isArray(parsed.stockpiles) ? parsed.stockpiles : INITIAL_STOCKPILES,
  };
}

function writePortalData(data: Omit<ServerPortalData, 'updatedAt' | 'seededFromDefaults'>): ServerPortalData {
  const payload: ServerPortalData = {
    seededFromDefaults: false,
    updatedAt: new Date().toISOString(),
    quarries: Array.isArray(data.quarries) ? data.quarries : [],
    zones: Array.isArray(data.zones) ? data.zones : [],
    surveys: Array.isArray(data.surveys) ? data.surveys : [],
    stockpiles: Array.isArray(data.stockpiles) ? data.stockpiles : [],
  };
  writeJsonFileAtomicSync(PORTAL_DATA_PATH, payload);
  return payload;
}

// ----------------------------------------------------------------------------
// SESSION TOKENS & CRYPTO SIGNING (HMAC-SHA256)
// ----------------------------------------------------------------------------
function generateSessionToken(user: StoredUser, client?: StoredClient): string {
  const clientFolder =
    user.role === 'client' && client
      ? buildClientFolderName(client.code, client.name)
      : undefined;
  const payload: AuthTokenPayload = {
    userId: user.id,
    username: user.username?.trim() || undefined,
    email: user.email?.trim() || '',
    role: user.role,
    clientId: user.clientId,
    clientCode: client ? sanitizeClientCode(client.code) : undefined,
    clientFolder,
    exp: Math.floor(Date.now() / 1000) + 7 * 24 * 3600, // 7 days validity
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifySessionToken(token: string): AuthTokenPayload | null {
  if (!token || typeof token !== 'string') return null;
  const dotIndex = token.indexOf('.');
  if (dotIndex === -1) return null;
  const encoded = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (!encoded || !signature) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const bSig = Buffer.from(signature);
  const bExpected = Buffer.from(expectedSig);
  if (bSig.length !== bExpected.length || !crypto.timingSafeEqual(bSig, bExpected)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as AuthTokenPayload;
    if (!payload || !payload.exp || payload.exp < Math.floor(Date.now() / 1000)) {
      return null;
    }
    return payload;
  } catch {
    return null;
  }
}

function generateDirectLinkToken(userId: number, tokenId: string, expiresAtMs: number | null): string {
  const payload: DirectLinkTokenPayload = {
    type: 'direct_link',
    userId,
    tokenId,
    iat: Math.floor(Date.now() / 1000),
    ...(expiresAtMs !== null ? { exp: Math.floor(expiresAtMs / 1000) } : {}),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${signature}`;
}

function verifyDirectLinkToken(token: string): DirectLinkTokenPayload | null {
  if (!token || typeof token !== 'string' || token.length > 2048) return null;
  const dotIndex = token.indexOf('.');
  if (dotIndex === -1) return null;
  const encoded = token.slice(0, dotIndex);
  const signature = token.slice(dotIndex + 1);
  if (!encoded || !signature) return null;

  const expectedSig = crypto.createHmac('sha256', SESSION_SECRET).update(encoded).digest('base64url');
  const bSig = Buffer.from(signature);
  const bExpected = Buffer.from(expectedSig);
  if (bSig.length !== bExpected.length || !crypto.timingSafeEqual(bSig, bExpected)) {
    return null;
  }

  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as DirectLinkTokenPayload;
    if (
      !payload ||
      payload.type !== 'direct_link' ||
      typeof payload.userId !== 'number' ||
      !Number.isFinite(payload.userId) ||
      typeof payload.tokenId !== 'string' ||
      payload.tokenId.length < 8
    ) {
      return null;
    }
    if (payload.exp !== undefined) {
      if (typeof payload.exp !== 'number' || payload.exp < Math.floor(Date.now() / 1000)) {
        return null;
      }
    }
    return payload;
  } catch {
    return null;
  }
}

function safeDecodeUriComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function parseCookies(cookieHeader?: string): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!cookieHeader) return cookies;
  cookieHeader.split(';').forEach((chunk) => {
    const parts = chunk.split('=');
    const name = parts[0]?.trim();
    if (name) {
      cookies[name] = safeDecodeUriComponent(parts.slice(1).join('=').trim());
    }
  });
  return cookies;
}

function extractTokenFromRequest(req: Request): string | null {
  // 1. Authorization header: "Bearer <token>"
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const t = authHeader.slice(7).trim();
    if (t) return t;
  }
  // 2. Cookie header: "ingeodron_session_token=<token>"
  const cookies = parseCookies(req.headers.cookie);
  if (cookies['ingeodron_session_token']) {
    return cookies['ingeodron_session_token'];
  }
  // 3. Query string parameter (?token=<token>)
  if (req.query.token && typeof req.query.token === 'string') {
    return req.query.token.trim();
  }
  return null;
}

function getAuthenticatedUser(req: Request): AuthTokenPayload | null {
  const token = extractTokenFromRequest(req);
  if (!token) return null;
  return verifySessionToken(token);
}

function requireAuth(req: Request, res: Response, next: NextFunction): void {
  const user = getAuthenticatedUser(req);
  if (!user) {
    res.status(401).json({
      error: 'Acceso no autorizado. Inicia sesión en el portal para acceder a los archivos.',
      code: 'UNAUTHORIZED',
    });
    return;
  }
  (req as unknown as { authUser: AuthTokenPayload }).authUser = user;
  next();
}

function requireAdmin(req: Request, res: Response, next: NextFunction): void {
  const user = (req as unknown as { authUser?: AuthTokenPayload }).authUser;
  if (!user || user.role !== 'admin') {
    res.status(403).json({
      error: 'Acceso denegado: esta operación requiere privilegios de Administrador Técnico.',
      code: 'FORBIDDEN',
    });
    return;
  }
  next();
}

// ----------------------------------------------------------------------------
// DELIVERABLES REPOSITORY
// ----------------------------------------------------------------------------

/**
 * Returns the absolute filesystem path of a stored deliverable.
 * Supports both new structure (with flightSubFolder) and legacy (direct in clientFolder).
 */
function getAllDeliverableCandidatePaths(item: ServerDeliverableRecord): string[] {
  const storedName = item.storedFileName || item.fileName || '';
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, storedName),
      path.join(STORAGE_DIR, 'vuelos', item.clientFolder, item.flightSubFolder, storedName),
    ];
  }
  return [
    path.join(STORAGE_DIR, item.clientFolder, storedName),
    path.join(STORAGE_DIR, 'vuelos', item.clientFolder, storedName),
  ];
}

function getDeliverableFilePath(item: ServerDeliverableRecord): string {
  const candidates = getAllDeliverableCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || '';
}

function readRawDeliverablesIndex(): ServerDeliverableRecord[] {
  ensureStorageDirectories();
  let indexPath = DELIVERABLES_INDEX_PATH;
  if (!fs.existsSync(indexPath) && fs.existsSync(LEGACY_DELIVERABLES_INDEX_PATH)) {
    indexPath = LEGACY_DELIVERABLES_INDEX_PATH;
  }
  if (!fs.existsSync(indexPath)) {
    return [];
  }
  const parsed = readJsonFileCached<unknown>(indexPath, () => []);
  return Array.isArray(parsed) ? (parsed as ServerDeliverableRecord[]) : [];
}

function readDeliverablesIndex(): ServerDeliverableRecord[] {
  const parsed = readRawDeliverablesIndex();
  return parsed.map((item: ServerDeliverableRecord) => {
    const candidatePath = getDeliverableFilePath(item);
    const exists = Boolean(
      candidatePath &&
      item.clientFolder &&
      (item.storedFileName || item.fileName) &&
      isPathInsideDir(candidatePath, STORAGE_DIR) &&
      fs.existsSync(candidatePath)
    );
    return {
      ...item,
      hasPhysicalFile: exists,
      isServerStored: true,
    };
  });
}

function writeDeliverablesIndex(items: ServerDeliverableRecord[]): void {
  writeJsonFileAtomicSync(DELIVERABLES_INDEX_PATH, items);
}

const ALLOWED_PHOTO_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp']);
const ALLOWED_CLIENT_LOGO_EXTENSIONS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.svg']);
const CLIENT_LOGO_CANDIDATE_EXTENSIONS = ['.png', '.jpg', '.jpeg', '.webp', '.svg'] as const;
const MAX_CLIENT_LOGO_RASTER_BYTES = 5 * 1024 * 1024;
const MAX_CLIENT_LOGO_SVG_BYTES = 300 * 1024;

function isSvgBufferSafe(buf: Buffer): boolean {
  const text = buf.toString('utf-8');
  if (/<script\b/i.test(text)) return false;
  if (/<foreignObject\b/i.test(text)) return false;
  if (/\bon[a-z]+\s*=/i.test(text)) return false;
  if (/javascript\s*:/i.test(text)) return false;
  return true;
}

function findClientLogoFileOnDisk(client: {
  code?: string;
  name?: string;
}): { filePath: string; fileName: string; clientFolder: string; mtimeMs: number } | null {
  const clientFolder = buildClientFolderName(client.code, client.name);
  const clientDir = path.join(STORAGE_DIR, clientFolder);
  if (!isPathInsideDir(clientDir, STORAGE_DIR) || !fs.existsSync(clientDir)) {
    return null;
  }
  for (const ext of CLIENT_LOGO_CANDIDATE_EXTENSIONS) {
    const fileName = `logo${ext}`;
    const candidatePath = path.join(clientDir, fileName);
    if (!isPathInsideDir(candidatePath, clientDir)) continue;
    try {
      if (fs.existsSync(candidatePath)) {
        const stat = fs.statSync(candidatePath);
        if (stat.isFile()) {
          return {
            filePath: candidatePath,
            fileName,
            clientFolder,
            mtimeMs: stat.mtimeMs,
          };
        }
      }
    } catch {
      // ignore stat failure
    }
  }
  return null;
}

function removeClientLogoFilesInDir(clientDir: string, keepFileName?: string): number {
  if (!isPathInsideDir(clientDir, STORAGE_DIR) || !fs.existsSync(clientDir)) {
    return 0;
  }
  let removed = 0;
  for (const ext of CLIENT_LOGO_CANDIDATE_EXTENSIONS) {
    const fileName = `logo${ext}`;
    if (keepFileName && fileName.toLowerCase() === keepFileName.toLowerCase()) {
      continue;
    }
    const candidatePath = path.join(clientDir, fileName);
    if (isPathInsideDir(candidatePath, clientDir) && unlinkFileSafe(candidatePath)) {
      removed++;
    }
  }
  return removed;
}

function resolveClientsWithDiskLogos(clients: StoredClient[]): StoredClient[] {
  return clients.map((c) => {
    const found = findClientLogoFileOnDisk(c);
    if (found) {
      const hasVersionedApiUrl =
        typeof c.logoUrl === 'string' && c.logoUrl.startsWith(`/api/clients/${c.id}/logo`);
      return {
        ...c,
        logoUrl: hasVersionedApiUrl
          ? c.logoUrl
          : `/api/clients/${c.id}/logo?v=${Math.round(found.mtimeMs)}`,
      };
    }
    if (typeof c.logoUrl === 'string' && c.logoUrl.startsWith('/api/clients/')) {
      const { logoUrl: _removed, ...rest } = c;
      return rest;
    }
    return c;
  });
}

function syncClientLogosToDisk(
  incomingClients: StoredClient[],
  previousClients: StoredClient[]
): StoredClient[] {
  const prevById = new Map<number, StoredClient>(previousClients.map((c) => [c.id, c]));

  return incomingClients.map((client) => {
    const prev = prevById.get(client.id);
    const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(client.code, client.name);

    // If client folder changed (code or name renamed), migrate existing root logo file to new client folder root
    if (prev) {
      const prevFolder = buildClientFolderName(prev.code, prev.name);
      if (prevFolder !== clientFolder) {
        const prevLogo = findClientLogoFileOnDisk(prev);
        const currentLogo = findClientLogoFileOnDisk(client);
        if (prevLogo && !currentLogo) {
          const destPath = path.join(clientDir, prevLogo.fileName);
          if (isPathInsideDir(destPath, clientDir)) {
            try {
              fs.copyFileSync(prevLogo.filePath, destPath);
              unlinkFileSafe(prevLogo.filePath);
            } catch {
              // non-blocking logo migration
            }
          }
        }
      }
    }

    const rawLogo = typeof client.logoUrl === 'string' ? client.logoUrl.trim() : '';

    // If logo was explicitly cleared compared to previous state, remove logo files from client folder root
    if (!rawLogo) {
      if (prev?.logoUrl) {
        removeClientLogoFilesInDir(clientDir);
      }
      const existingOnDisk = findClientLogoFileOnDisk(client);
      if (existingOnDisk) {
        return {
          ...client,
          logoUrl: `/api/clients/${client.id}/logo?v=${Math.round(existingOnDisk.mtimeMs)}`,
        };
      }
      const { logoUrl: _empty, ...rest } = client;
      return rest;
    }

    // Materialize legacy base64 data URL logos directly into storage/<clientFolder>/logo.<ext>
    const dataUrlMatch = /^data:image\/(png|jpeg|jpg|webp|svg\+xml);base64,([A-Za-z0-9+/=\s]+)$/i.exec(rawLogo);
    if (dataUrlMatch) {
      const mimeSub = dataUrlMatch[1].toLowerCase();
      const ext =
        mimeSub === 'jpeg' || mimeSub === 'jpg'
          ? '.jpg'
          : mimeSub === 'webp'
            ? '.webp'
            : mimeSub === 'svg+xml'
              ? '.svg'
              : '.png';
      const buf = Buffer.from(dataUrlMatch[2].replace(/\s+/g, ''), 'base64');
      const maxSize = ext === '.svg' ? MAX_CLIENT_LOGO_SVG_BYTES : MAX_CLIENT_LOGO_RASTER_BYTES;
      if (buf.length > 0 && buf.length <= maxSize && (ext !== '.svg' || isSvgBufferSafe(buf))) {
        const targetFileName = `logo${ext}`;
        const destPath = path.join(clientDir, targetFileName);
        if (isPathInsideDir(destPath, clientDir)) {
          fs.writeFileSync(destPath, buf);
          removeClientLogoFilesInDir(clientDir, targetFileName);
          return {
            ...client,
            logoUrl: `/api/clients/${client.id}/logo?v=${Date.now()}`,
          };
        }
      }
    }

    return client;
  });
}

function getAllStockpilePhotoCandidatePaths(item: ServerStockpilePhotoRecord): string[] {
  const storedName = item.storedFileName || item.fileName || '';
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, 'imagenes_acopios', storedName),
      path.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, 'fotos_acopios', storedName),
    ];
  }
  return [
    path.join(STORAGE_DIR, item.clientFolder, 'imagenes_acopios', storedName),
    path.join(STORAGE_DIR, item.clientFolder, 'fotos_acopios', storedName),
  ];
}

function getStockpilePhotoFilePath(item: ServerStockpilePhotoRecord): string {
  const candidates = getAllStockpilePhotoCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || '';
}

function readRawStockpilePhotosIndex(): ServerStockpilePhotoRecord[] {
  ensureStorageDirectories();
  if (!fs.existsSync(STOCKPILE_PHOTOS_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached<unknown>(STOCKPILE_PHOTOS_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? (parsed as ServerStockpilePhotoRecord[]) : [];
}

function readStockpilePhotosIndex(): ServerStockpilePhotoRecord[] {
  return readRawStockpilePhotosIndex().filter((item: ServerStockpilePhotoRecord) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getStockpilePhotoFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs.existsSync(p);
  });
}

function writeStockpilePhotosIndex(items: ServerStockpilePhotoRecord[]): void {
  writeJsonFileAtomicSync(STOCKPILE_PHOTOS_INDEX_PATH, items);
}

function getAllFlightPhotoCandidatePaths(item: ServerFlightPhotoRecord): string[] {
  const storedName = item.storedFileName || item.fileName || '';
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, 'imagenes_vuelo', storedName),
    ];
  }
  return [
    path.join(STORAGE_DIR, item.clientFolder, 'imagenes_vuelo', storedName),
  ];
}

function getFlightPhotoFilePath(item: ServerFlightPhotoRecord): string {
  const candidates = getAllFlightPhotoCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || '';
}

function readRawFlightPhotosIndex(): ServerFlightPhotoRecord[] {
  ensureStorageDirectories();
  if (!fs.existsSync(FLIGHT_PHOTOS_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached<unknown>(FLIGHT_PHOTOS_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? (parsed as ServerFlightPhotoRecord[]) : [];
}

function readFlightPhotosIndex(): ServerFlightPhotoRecord[] {
  return readRawFlightPhotosIndex().filter((item: ServerFlightPhotoRecord) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getFlightPhotoFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs.existsSync(p);
  });
}

function writeFlightPhotosIndex(items: ServerFlightPhotoRecord[]): void {
  writeJsonFileAtomicSync(FLIGHT_PHOTOS_INDEX_PATH, items);
}

function getAllZonePhotoCandidatePaths(item: ServerZonePhotoRecord): string[] {
  const storedName = item.storedFileName || item.fileName || '';
  if (!item.clientFolder || !storedName) return [];
  return [
    path.join(STORAGE_DIR, item.clientFolder, 'imagenes_zonas', storedName),
  ];
}

function getZonePhotoFilePath(item: ServerZonePhotoRecord): string {
  const candidates = getAllZonePhotoCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || '';
}

function readRawZonePhotosIndex(): ServerZonePhotoRecord[] {
  ensureStorageDirectories();
  if (!fs.existsSync(ZONE_PHOTOS_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached<unknown>(ZONE_PHOTOS_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? (parsed as ServerZonePhotoRecord[]) : [];
}

function readZonePhotosIndex(): ServerZonePhotoRecord[] {
  return readRawZonePhotosIndex().filter((item: ServerZonePhotoRecord) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getZonePhotoFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs.existsSync(p);
  });
}

function writeZonePhotosIndex(items: ServerZonePhotoRecord[]): void {
  writeJsonFileAtomicSync(ZONE_PHOTOS_INDEX_PATH, items);
}

function getAllFlightDxfCandidatePaths(item: FlightDxfOverlay): string[] {
  const storedName = item.storedFileName || item.fileName || '';
  if (!item.clientFolder || !storedName) return [];
  if (item.flightSubFolder) {
    return [
      path.join(STORAGE_DIR, item.clientFolder, item.flightSubFolder, 'dxf_acopios', storedName),
    ];
  }
  return [path.join(STORAGE_DIR, item.clientFolder, 'dxf_acopios', storedName)];
}

function getFlightDxfFilePath(item: FlightDxfOverlay): string {
  const candidates = getAllFlightDxfCandidatePaths(item);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return candidates[0] || '';
}

function readRawFlightDxfIndex(): FlightDxfOverlay[] {
  ensureStorageDirectories();
  if (!fs.existsSync(FLIGHT_DXF_INDEX_PATH)) {
    return [];
  }
  const parsed = readJsonFileCached<unknown>(FLIGHT_DXF_INDEX_PATH, () => []);
  return Array.isArray(parsed) ? (parsed as FlightDxfOverlay[]) : [];
}

function readFlightDxfIndex(): FlightDxfOverlay[] {
  return readRawFlightDxfIndex().filter((item: FlightDxfOverlay) => {
    if (!item || !item.clientFolder || !(item.storedFileName || item.fileName)) return false;
    const p = getFlightDxfFilePath(item);
    return isPathInsideDir(p, STORAGE_DIR) && fs.existsSync(p);
  });
}

function writeFlightDxfIndex(items: FlightDxfOverlay[]): void {
  writeJsonFileAtomicSync(FLIGHT_DXF_INDEX_PATH, items);
}

function isProtectedStoragePath(targetPath: string): boolean {
  const resolved = path.resolve(targetPath);
  const protectedPaths = new Set([
    path.resolve(STORAGE_DIR),
    path.resolve(TMP_UPLOAD_DIR),
    path.resolve(SESSION_SECRET_FILE_PATH),
    path.resolve(DELIVERABLES_INDEX_PATH),
    path.resolve(LEGACY_DELIVERABLES_INDEX_PATH),
    path.resolve(STOCKPILE_PHOTOS_INDEX_PATH),
    path.resolve(FLIGHT_PHOTOS_INDEX_PATH),
    path.resolve(ZONE_PHOTOS_INDEX_PATH),
    path.resolve(FLIGHT_DXF_INDEX_PATH),
    path.resolve(USERS_FILE_PATH),
    path.resolve(CLIENTS_FILE_PATH),
    path.resolve(MATERIALS_FILE_PATH),
    path.resolve(PORTAL_DATA_PATH),
  ]);
  return protectedPaths.has(resolved);
}

function unlinkFileSafe(filePath: string): boolean {
  if (!filePath || !isPathInsideDir(filePath, STORAGE_DIR) || isProtectedStoragePath(filePath)) {
    return false;
  }
  try {
    if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
      fs.unlinkSync(filePath);
      return true;
    }
  } catch {
    // ignore unlink failure
  }
  return false;
}

function removeDirIfEmptySafe(dirPath: string): boolean {
  if (!dirPath || !isPathInsideDir(dirPath, STORAGE_DIR) || isProtectedStoragePath(dirPath)) {
    return false;
  }
  try {
    if (!fs.existsSync(dirPath) || !fs.statSync(dirPath).isDirectory()) {
      return false;
    }
    const entries = fs.readdirSync(dirPath);
    if (entries.length === 0) {
      fs.rmdirSync(dirPath);
      return true;
    }
  } catch {
    // ignore rmdir failure
  }
  return false;
}

function pruneEmptySubdirsUpTo(startDir: string, stopAtDir: string): number {
  let removed = 0;
  let current = path.resolve(startDir);
  const resolvedStop = path.resolve(stopAtDir);

  while (current !== resolvedStop && isPathInsideDir(current, resolvedStop) && isPathInsideDir(current, STORAGE_DIR)) {
    if (!removeDirIfEmptySafe(current)) {
      break;
    }
    removed++;
    current = path.dirname(current);
  }
  return removed;
}

function pruneEmptyFlightSubdirIfUnused(clientFolder?: string, flightSubFolder?: string): void {
  if (!clientFolder) return;
  const clientDir = path.join(STORAGE_DIR, clientFolder);
  if (flightSubFolder) {
    const flightDir = path.join(clientDir, flightSubFolder);
    removeDirIfEmptySafe(path.join(flightDir, 'imagenes_acopios'));
    removeDirIfEmptySafe(path.join(flightDir, 'fotos_acopios'));
    removeDirIfEmptySafe(path.join(flightDir, 'imagenes_vuelo'));
    removeDirIfEmptySafe(path.join(flightDir, 'dxf_acopios'));
    pruneEmptySubdirsUpTo(flightDir, clientDir);

    const legacyFlightDir = path.join(STORAGE_DIR, 'vuelos', clientFolder, flightSubFolder);
    pruneEmptySubdirsUpTo(legacyFlightDir, STORAGE_DIR);
  } else {
    removeDirIfEmptySafe(path.join(clientDir, 'imagenes_acopios'));
    removeDirIfEmptySafe(path.join(clientDir, 'fotos_acopios'));
    removeDirIfEmptySafe(path.join(clientDir, 'imagenes_vuelo'));
    removeDirIfEmptySafe(path.join(clientDir, 'dxf_acopios'));
    const legacyClientDir = path.join(STORAGE_DIR, 'vuelos', clientFolder);
    pruneEmptySubdirsUpTo(legacyClientDir, STORAGE_DIR);
  }
}

function removeDirRecursiveSafe(dirPath: string): boolean {
  if (
    !dirPath ||
    !isPathInsideDir(dirPath, STORAGE_DIR) ||
    isProtectedStoragePath(dirPath) ||
    path.resolve(dirPath) === path.resolve(path.join(STORAGE_DIR, 'vuelos'))
  ) {
    return false;
  }
  try {
    if (fs.existsSync(dirPath) && fs.statSync(dirPath).isDirectory()) {
      fs.rmSync(dirPath, { recursive: true, force: true });
      return true;
    }
  } catch {
    // ignore recursive delete failure
  }
  return false;
}

function moveFileSafe(srcPath: string, destPath: string): void {
  try {
    fs.renameSync(srcPath, destPath);
  } catch (err: unknown) {
    const nodeErr = err as NodeJS.ErrnoException;
    if (nodeErr && nodeErr.code === 'EXDEV') {
      fs.copyFileSync(srcPath, destPath);
      fs.unlinkSync(srcPath);
    } else {
      throw err;
    }
  }
}

// Allowed extensions for GIS, photogrammetry, 3D, and reports
const ALLOWED_DELIVERABLE_EXTENSIONS = new Set([
  '.las',
  '.laz',
  '.obj',
  '.mtl',
  '.glb',
  '.gltf',
  '.bin',
  '.ply',
  '.stl',
  '.xyz',
  '.pcd',
  '.pts',
  '.txt',
  '.csv',
  '.tif',
  '.tiff',
  '.geotiff',
  '.tfw',
  '.tfwx',
  '.jgw',
  '.jgwx',
  '.pgw',
  '.pgwx',
  '.wld',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.pdf',
  '.dxf',
  '.dwg',
  '.json',
  '.zip',
]);

const DANGEROUS_EXTENSIONS = new Set([
  '.html',
  '.htm',
  '.xhtml',
  '.svg',
  '.xml',
  '.php',
  '.exe',
  '.sh',
  '.bat',
  '.cmd',
  '.js',
  '.mjs',
  '.cgi',
  '.pl',
]);

ensureStorageDirectories();
try {
  const staleCutoffMs = Date.now() - 6 * 60 * 60 * 1000;
  for (const entry of fs.readdirSync(TMP_CHUNKS_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const dirPath = path.join(TMP_CHUNKS_DIR, entry.name);
    if (!isPathInsideDir(dirPath, TMP_CHUNKS_DIR)) continue;
    const st = fs.statSync(dirPath);
    if (st.mtimeMs < staleCutoffMs) {
      fs.rmSync(dirPath, { recursive: true, force: true });
    }
  }
} catch {
  // Ignore startup chunk cleanup errors
}
try {
  fs.mkdirSync(RESTORE_STAGING_DIR, { recursive: true });
  const staleRestoreMs = Date.now() - 2 * 60 * 60 * 1000;
  for (const entry of fs.readdirSync(RESTORE_STAGING_DIR, { withFileTypes: true })) {
    const entryPath = path.join(RESTORE_STAGING_DIR, entry.name);
    if (!isPathInsideDir(entryPath, RESTORE_STAGING_DIR)) continue;
    const st = fs.statSync(entryPath);
    if (st.mtimeMs < staleRestoreMs) {
      fs.rmSync(entryPath, { recursive: true, force: true });
    }
  }
} catch {
  // Ignore startup restore staging cleanup errors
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
    formatFileSize,
  });
} catch (err) {
  console.error('[Startup] Warning seeding example assets:', err);
}

const MAX_DELIVERABLE_BYTES = 2 * 1024 * 1024 * 1024; // 2 GB max per deliverable
const CHUNK_UPLOAD_PART_BYTES = 8 * 1024 * 1024; // 8 MB per chunk (< 32 MB proxy limit)

const upload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureStorageDirectories();
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, file, cb) => {
      const unique = `${Date.now()}-${Math.round(Math.random() * 1e6)}-${sanitizeFileName(file.originalname)}`;
      cb(null, unique);
    },
  }),
  limits: {
    fileSize: MAX_DELIVERABLE_BYTES,
  },
});

const uploadChunk = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => {
      ensureStorageDirectories();
      cb(null, TMP_UPLOAD_DIR);
    },
    filename: (_req, _file, cb) => {
      const unique = `chunk-${Date.now()}-${Math.round(Math.random() * 1e6)}.part`;
      cb(null, unique);
    },
  }),
  limits: {
    fileSize: 24 * 1024 * 1024, // Safety ceiling above 8 MB chunk
  },
});

const COMPRESSIBLE_CONTENT_TYPE_RE =
  /^(?:text\/|application\/(?:json|javascript|ecmascript|xml|x-javascript|dxf|x-dxf)|image\/svg\+xml|model\/obj)/i;
const COMPRESSIBLE_FILE_EXT_RE = /\.(?:obj|dxf|mtl|ply|pcd|xyz|pts|txt|csv|json|gltf|m?js|css|html|svg)(?:$|\?)/i;
const SKIP_COMPRESSION_EXT_RE = /\.(?:png|jpe?g|webp|gif|woff2?|zip|gz|laz|las|tif|tiff|pdf|glb)(?:$|\?)/i;

function isCompressibleResponse(req: Request, res: Response): boolean {
  if (res.headersSent) return false;
  if (req.method === 'HEAD' || req.headers.range) return false;
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (!/\bgzip\b/i.test(acceptEncoding)) return false;
  if (res.statusCode === 204 || res.statusCode === 304 || res.statusCode < 200) return false;
  if (res.getHeader('content-encoding') || res.getHeader('content-range')) return false;

  const contentLengthHeader = res.getHeader('content-length');
  if (contentLengthHeader !== undefined) {
    const len = Number(contentLengthHeader);
    if (Number.isFinite(len) && len < 1024) return false;
  }

  const contentType = String(res.getHeader('content-type') || '');
  if (COMPRESSIBLE_CONTENT_TYPE_RE.test(contentType)) return true;

  const reqPath = req.path || req.url || '';
  if (SKIP_COMPRESSION_EXT_RE.test(reqPath)) return false;
  const disp = String(res.getHeader('content-disposition') || '');
  return COMPRESSIBLE_FILE_EXT_RE.test(reqPath) || COMPRESSIBLE_FILE_EXT_RE.test(disp);
}

function gzipCompressionMiddleware(req: Request, res: Response, next: NextFunction): void {
  const acceptEncoding = String(req.headers['accept-encoding'] || '');
  if (req.method === 'HEAD' || req.headers.range || !/\bgzip\b/i.test(acceptEncoding)) {
    next();
    return;
  }

  const origWrite = res.write.bind(res) as (...args: unknown[]) => boolean;
  const origEnd = res.end.bind(res) as (...args: unknown[]) => Response;

  let decided = false;
  let gzipStream: zlib.Gzip | null = null;
  let waitingForSocketDrain = false;
  let waitingForGzipDrain = false;

  const onSocketDrain = () => {
    if (waitingForSocketDrain && gzipStream && !gzipStream.destroyed) {
      waitingForSocketDrain = false;
      gzipStream.resume();
    }
  };

  const cleanup = () => {
    res.off('drain', onSocketDrain);
    if (gzipStream && !gzipStream.destroyed) {
      gzipStream.destroy();
    }
  };

  const decideCompression = (chunk?: unknown, encoding?: BufferEncoding, isSingleEnd?: boolean): boolean => {
    if (decided) return gzipStream !== null;
    decided = true;

    if (!isCompressibleResponse(req, res)) {
      return false;
    }

    // For single-chunk JSON/small text responses, avoid streaming small bodies < 1 KB
    if (isSingleEnd) {
      const byteLen =
        chunk === undefined || chunk === null
          ? 0
          : Buffer.isBuffer(chunk)
            ? chunk.length
            : Buffer.byteLength(String(chunk), encoding);
      if (byteLen < 1024) {
        return false;
      }
    }

    res.removeHeader('Content-Length');
    res.setHeader('Content-Encoding', 'gzip');
    const existingVary = res.getHeader('Vary');
    if (!existingVary) {
      res.setHeader('Vary', 'Accept-Encoding');
    } else if (!String(existingVary).toLowerCase().includes('accept-encoding')) {
      res.setHeader('Vary', `${existingVary}, Accept-Encoding`);
    }

    gzipStream = zlib.createGzip({ level: 6 });
    res.on('drain', onSocketDrain);

    gzipStream.on('data', (compressedChunk: Buffer) => {
      if (res.writableEnded || res.destroyed) return;
      if (origWrite(compressedChunk) === false) {
        waitingForSocketDrain = true;
        gzipStream?.pause();
      }
    });
    gzipStream.on('drain', () => {
      if (waitingForGzipDrain) {
        waitingForGzipDrain = false;
        res.emit('drain');
      }
    });
    gzipStream.on('end', () => {
      res.off('drain', onSocketDrain);
      if (!res.writableEnded) {
        origEnd();
      }
    });
    gzipStream.on('error', () => {
      gzipStream = null;
      res.off('drain', onSocketDrain);
      if (!res.writableEnded) {
        origEnd();
      }
    });
    res.on('close', cleanup);
    return true;
  };

  res.write = ((chunk: unknown, encodingOrCb?: BufferEncoding | (() => void), cb?: () => void) => {
    const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
    if (!decided) {
      decideCompression(chunk, enc, false);
    }
    if (!gzipStream) {
      return origWrite(chunk, encodingOrCb, cb);
    }
    const ok = enc
      ? gzipStream.write(chunk, enc, callback)
      : gzipStream.write(chunk, callback);
    if (!ok) {
      waitingForGzipDrain = true;
    }
    return ok;
  }) as typeof res.write;

  res.end = ((chunk?: unknown, encodingOrCb?: BufferEncoding | (() => void), cb?: () => void) => {
    const enc = typeof encodingOrCb === 'string' ? encodingOrCb : undefined;
    const callback = typeof encodingOrCb === 'function' ? encodingOrCb : cb;
    if (!decided) {
      decideCompression(chunk, enc, true);
    }
    if (!gzipStream) {
      return origEnd(chunk, encodingOrCb, cb);
    }
    if (callback) {
      gzipStream.once('end', callback);
    }
    if (chunk !== undefined && chunk !== null) {
      if (enc) {
        gzipStream.end(chunk, enc);
      } else {
        gzipStream.end(chunk);
      }
    } else {
      gzipStream.end();
    }
    return res;
  }) as typeof res.end;

  next();
}

// Sliding-window login brute-force protection
interface LoginAttemptBucket {
  failures: number;
  windowStart: number;
  blockedUntil: number;
}
const LOGIN_MAX_FAILURES = 10;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;
const LOGIN_BLOCK_MS = 5 * 60 * 1000;
const loginAttemptsByKey = new Map<string, LoginAttemptBucket>();

const loginCleanupInterval = setInterval(() => {
  const now = Date.now();
  for (const [k, bucket] of loginAttemptsByKey.entries()) {
    if (bucket.blockedUntil < now && now - bucket.windowStart > LOGIN_WINDOW_MS) {
      loginAttemptsByKey.delete(k);
    }
  }
}, 5 * 60 * 1000);
if (typeof loginCleanupInterval.unref === 'function') {
  loginCleanupInterval.unref();
}

function getClientIpKey(req: Request): string {
  const xff = req.headers['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req.ip || req.socket?.remoteAddress || 'unknown';
}

function isHttpsRequest(req: Request): boolean {
  const proto = String(req.headers['x-forwarded-proto'] || '').toLowerCase();
  return req.secure || proto.includes('https');
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
    next();
  });

  app.use(gzipCompressionMiddleware);
  app.use(express.json({ limit: '10mb' }));

  // Basic health check
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      version: '7.00',
      filesRootDir: FILES_ROOT_DIR,
      storageDir: STORAGE_DIR,
      security: {
        clientIsolation: true,
        sessionAuth: true,
      },
    });
  });

  // --------------------------------------------------------------------------
  // AUTHENTICATION ENDPOINTS
  // --------------------------------------------------------------------------
  app.post('/api/auth/login', (req: Request, res: Response) => {
    try {
      const { usernameOrEmail, password } = req.body || {};
      if (!usernameOrEmail || !password) {
        res.status(400).json({ error: 'Debes introducir usuario/email y contraseña.' });
        return;
      }

      const clean = String(usernameOrEmail).trim().toLowerCase();
      const cleanPass = String(password).trim();
      const attemptKey = `${getClientIpKey(req)}::${clean}`;
      const now = Date.now();
      const existingBucket = loginAttemptsByKey.get(attemptKey);
      if (existingBucket && existingBucket.blockedUntil > now) {
        const retryAfterSec = Math.max(1, Math.ceil((existingBucket.blockedUntil - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: 'Demasiados intentos de inicio de sesión fallidos. Espera unos minutos antes de volver a intentarlo.',
          code: 'RATE_LIMITED',
        });
        return;
      }

      const users = readUsers();
      const matched = users.find((u) => {
        if (u.active === false) return false;
        const uName = typeof u.username === 'string' ? u.username.trim().toLowerCase() : '';
        const uEmail = typeof u.email === 'string' ? u.email.trim().toLowerCase() : '';
        return (Boolean(uName) && uName === clean) || (Boolean(uEmail) && uEmail === clean);
      });

      if (!matched || !verifyPassword(matched, cleanPass)) {
        const currentBucket =
          existingBucket && now - existingBucket.windowStart <= LOGIN_WINDOW_MS
            ? existingBucket
            : { failures: 0, windowStart: now, blockedUntil: 0 };
        currentBucket.failures += 1;
        if (currentBucket.failures >= LOGIN_MAX_FAILURES) {
          currentBucket.blockedUntil = now + LOGIN_BLOCK_MS;
        }
        loginAttemptsByKey.set(attemptKey, currentBucket);

        res.status(401).json({
          error: 'Credenciales incorrectas o cuenta desactivada.',
          code: 'INVALID_CREDENTIALS',
        });
        return;
      }

      loginAttemptsByKey.delete(attemptKey);

      const clients = readClients();
      const client = matched.clientId ? clients.find((c) => c.id === matched.clientId) : undefined;
      const clientFolder =
        matched.role === 'client' && client
          ? buildClientFolderName(client.code, client.name)
          : undefined;

      const token = generateSessionToken(matched, client);

      const cookieAttrs = isHttpsRequest(req)
        ? 'HttpOnly; SameSite=None; Secure; Partitioned'
        : 'HttpOnly; SameSite=Lax';

      // Set HTTP-Only Cookie with 7 days validity
      res.setHeader(
        'Set-Cookie',
        `ingeodron_session_token=${token}; Path=/; ${cookieAttrs}; Max-Age=${7 * 24 * 3600}`
      );

      // Return sanitized user (strip internal password hashes & secret direct-link tokenId for clients)
      const {
        password: _,
        passwordHash: __,
        directLinkTokenId: _tokenId,
        ...safeUserBase
      } = matched;
      const safeUser =
        matched.role === 'admin' && matched.directLinkTokenId
          ? { ...safeUserBase, directLinkTokenId: matched.directLinkTokenId }
          : safeUserBase;

      res.json({
        ok: true,
        token,
        user: safeUser,
        clientFolder,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al autenticar usuario.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/direct-link', (req: Request, res: Response) => {
    try {
      const attemptKey = `direct-link::${getClientIpKey(req)}`;
      const now = Date.now();
      const existingBucket = loginAttemptsByKey.get(attemptKey);
      if (existingBucket && existingBucket.blockedUntil > now) {
        const retryAfterSec = Math.max(1, Math.ceil((existingBucket.blockedUntil - now) / 1000));
        res.setHeader('Retry-After', String(retryAfterSec));
        res.status(429).json({
          error: 'Demasiados intentos con enlaces inválidos. Espera unos minutos antes de volver a intentarlo.',
          code: 'RATE_LIMITED',
        });
        return;
      }

      const rawToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
      const payload = verifyDirectLinkToken(rawToken);
      const users = readUsers();
      const matched = payload ? users.find((u) => u.id === payload.userId) : undefined;
      const clients = readClients();
      const matchedClient =
        matched?.clientId ? clients.find((c) => c.id === matched.clientId) : undefined;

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

      if (
        !payload ||
        !matched ||
        matched.active === false ||
        matched.role !== 'client' ||
        !matchedClient ||
        !tokenIdMatches ||
        !notExpiredOnRecord
      ) {
        const currentBucket =
          existingBucket && now - existingBucket.windowStart <= LOGIN_WINDOW_MS
            ? existingBucket
            : { failures: 0, windowStart: now, blockedUntil: 0 };
        currentBucket.failures += 1;
        if (currentBucket.failures >= LOGIN_MAX_FAILURES) {
          currentBucket.blockedUntil = now + LOGIN_BLOCK_MS;
        }
        loginAttemptsByKey.set(attemptKey, currentBucket);

        res.status(401).json({
          error: 'El enlace de acceso directo no es válido, ha sido revocado o ha caducado. Solicita un nuevo enlace al administrador.',
          code: 'INVALID_DIRECT_LINK',
        });
        return;
      }

      loginAttemptsByKey.delete(attemptKey);

      const clientFolder = buildClientFolderName(matchedClient.code, matchedClient.name);
      const sessionToken = generateSessionToken(matched, matchedClient);

      const cookieAttrs = isHttpsRequest(req)
        ? 'HttpOnly; SameSite=None; Secure; Partitioned'
        : 'HttpOnly; SameSite=Lax';

      res.setHeader(
        'Set-Cookie',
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
        clientFolder,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error al validar el enlace de acceso directo.';
      res.status(500).json({ error: msg });
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    const cookieAttrs = isHttpsRequest(req)
      ? 'HttpOnly; SameSite=None; Secure; Partitioned'
      : 'HttpOnly; SameSite=Lax';
    res.setHeader(
      'Set-Cookie',
      `ingeodron_session_token=; Path=/; ${cookieAttrs}; Max-Age=0`
    );
    res.json({ ok: true });
  });

  app.get('/api/auth/me', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    res.json({ ok: true, user });
  });

  // Public account directory for LoginPage (active account display names & logos only; never passwords/hashes)
  app.get('/api/auth/login-directory', (_req: Request, res: Response) => {
    try {
      const users = readUsers().filter((u) => u.active !== false);
      const clients = resolveClientsWithDiskLogos(readClients());

      const sorted = [...users].sort((a, b) => {
        if (a.role === 'admin' && b.role !== 'admin') return -1;
        if (a.role !== 'admin' && b.role === 'admin') return 1;
        return a.id - b.id;
      });

      const accounts = sorted.map((u) => {
        const isAdmin = u.role === 'admin';
        const client = u.clientId ? clients.find((c) => c.id === u.clientId) : undefined;
        const cleanUsername = typeof u.username === 'string' ? u.username.trim() : '';
        const cleanEmail = typeof u.email === 'string' ? u.email.trim() : '';
        return {
          id: `user-${u.id}`,
          isAdmin,
          clientId: isAdmin ? undefined : u.clientId,
          title: isAdmin
            ? u.displayName || 'Administración Técnica INGEODRON'
            : client?.name || u.displayName || cleanUsername || cleanEmail || 'Cliente',
          subtitle: isAdmin ? 'Acceso global a clientes, usuarios y explotaciones' : '',
          loginIdentifier: cleanUsername || cleanEmail || '',
          logoUrl: !isAdmin ? client?.logoUrl : undefined,
        };
      });

      res.json({ ok: true, accounts });
    } catch {
      res.status(500).json({ error: 'No se pudo cargar el directorio de cuentas.' });
    }
  });

  // Admin user list sync
  app.post('/api/auth/sync-users', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const bodyUsers = req.body?.users;
    if (!Array.isArray(bodyUsers)) {
      res.status(400).json({ error: 'Formato de lista de usuarios inválido.' });
      return;
    }

    const seenUsernames = new Set<string>();
    const seenEmails = new Set<string>();
    for (const rawUser of bodyUsers as StoredUser[]) {
      const cleanUsername = typeof rawUser?.username === 'string' ? rawUser.username.trim() : '';
      const cleanEmail = typeof rawUser?.email === 'string' ? rawUser.email.trim() : '';
      const effectiveUsername = cleanUsername || (cleanEmail ? cleanEmail.split('@')[0] : '');
      if (!effectiveUsername) {
        res.status(400).json({ error: 'Todos los usuarios deben tener un nombre de usuario válido.' });
        return;
      }
      const lowerUsername = effectiveUsername.toLowerCase();
      if (seenUsernames.has(lowerUsername)) {
        res.status(400).json({ error: `El nombre de usuario "${effectiveUsername}" está duplicado.` });
        return;
      }
      seenUsernames.add(lowerUsername);

      if (cleanEmail) {
        const lowerEmail = cleanEmail.toLowerCase();
        if (seenEmails.has(lowerEmail)) {
          res.status(400).json({ error: `El correo electrónico "${cleanEmail}" está duplicado.` });
          return;
        }
        seenEmails.add(lowerEmail);
      }
    }

    writeUsers(bodyUsers);
    res.json({ ok: true, count: bodyUsers.length });
  });

  // Admin direct-link management for client accounts (generate with configurable validity or revoke)
  app.post('/api/auth/users/:id/direct-link', requireAuth, requireAdmin, (req: Request, res: Response) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Identificador de usuario inválido.' });
        return;
      }

      const users = readUsers();
      const targetIndex = users.findIndex((u) => u.id === targetUserId);
      if (targetIndex === -1) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
        return;
      }

      const targetUser = users[targetIndex];
      if (targetUser.role !== 'client') {
        res.status(400).json({
          error: 'Los enlaces de acceso directo solo se permiten para cuentas de tipo Cliente.',
        });
        return;
      }
      if (!targetUser.clientId) {
        res.status(400).json({
          error: 'Asigna primero una empresa cliente al usuario antes de generar su enlace directo.',
        });
        return;
      }

      const rawValidity = req.body?.validityDays;
      let expiresAtMs: number | null = null;
      let directLinkExpiresAt: string | null = null;
      let directLinkValidityDays: number | null = null;

      if (rawValidity === null || rawValidity === 0 || rawValidity === 'unlimited') {
        expiresAtMs = null;
        directLinkExpiresAt = null;
        directLinkValidityDays = null;
      } else {
        const parsedDays = rawValidity === undefined ? 30 : Number(rawValidity);
        if (!Number.isFinite(parsedDays) || parsedDays < 1 || parsedDays > 3650) {
          res.status(400).json({
            error: 'Periodo de validez inválido. Indica entre 1 y 3650 días o selecciona acceso sin caducidad.',
          });
          return;
        }
        const wholeDays = Math.round(parsedDays);
        directLinkValidityDays = wholeDays;
        expiresAtMs = Date.now() + wholeDays * 24 * 60 * 60 * 1000;
        directLinkExpiresAt = new Date(expiresAtMs).toISOString();
      }

      const tokenId = crypto.randomBytes(12).toString('hex');
      const directLinkActivatedAt = new Date().toISOString();
      const updatedUsers = users.map((u, idx) =>
        idx === targetIndex
          ? {
              ...u,
              directLinkTokenId: tokenId,
              directLinkActivatedAt,
              directLinkValidityDays,
              directLinkExpiresAt,
            }
          : u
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
        expiresAt: directLinkExpiresAt,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo generar el enlace directo.';
      res.status(500).json({ error: msg });
    }
  });

  app.delete('/api/auth/users/:id/direct-link', requireAuth, requireAdmin, (req: Request, res: Response) => {
    try {
      const targetUserId = Number(req.params.id);
      if (!Number.isInteger(targetUserId) || targetUserId <= 0) {
        res.status(400).json({ error: 'Identificador de usuario inválido.' });
        return;
      }

      const users = readUsers();
      const targetIndex = users.findIndex((u) => u.id === targetUserId);
      if (targetIndex === -1) {
        res.status(404).json({ error: 'Usuario no encontrado.' });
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
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo revocar el enlace directo.';
      res.status(500).json({ error: msg });
    }
  });

  // Admin client list sync
  app.post('/api/auth/sync-clients', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const bodyClients = req.body?.clients;
    if (Array.isArray(bodyClients)) {
      const prevClients = readClients();
      const persistedClients = syncClientLogosToDisk(bodyClients, prevClients);
      writeClients(persistedClients);
      res.json({ ok: true, count: persistedClients.length });
      return;
    }
    res.status(400).json({ error: 'Formato de lista de clientes inválido.' });
  });

  // Full portal data read (strictly scoped by authenticated role & clientId)
  app.get('/api/portal-data', requireAuth, (req: Request, res: Response) => {
    try {
      const authUser = (req as unknown as { authUser: AuthTokenPayload }).authUser;
      const allClients = resolveClientsWithDiskLogos(readClients());
      const allUsers = readUsers().map((u) => {
        const { password: _p, passwordHash: _h, ...safeUser } = u;
        return safeUser;
      });
      const portalData = readPortalData();

      if (authUser.role === 'admin') {
        res.json({
          ok: true,
          isInitialDefaultSeed: Boolean(portalData.seededFromDefaults),
          updatedAt: portalData.updatedAt,
          clients: allClients,
          users: allUsers,
          quarries: portalData.quarries,
          zones: portalData.zones,
          surveys: portalData.surveys,
          stockpiles: portalData.stockpiles,
        });
        return;
      }

      const scopedClientId = authUser.clientId;
      const scopedClients = scopedClientId
        ? allClients.filter((c) => c.id === scopedClientId)
        : [];
      const scopedUsers = allUsers
        .filter((u) => u.id === authUser.userId || (scopedClientId && u.clientId === scopedClientId))
        .map((u) => {
          const { directLinkTokenId: _t, ...publicClientUser } = u;
          return publicClientUser;
        });
      const scopedQuarries = scopedClientId
        ? portalData.quarries.filter((q) => q.clientId === scopedClientId)
        : [];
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
        stockpiles: scopedStockpiles,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudieron leer los datos del servidor.';
      res.status(500).json({ error: msg });
    }
  });

  // Admin portal data sync (persists clients, users, quarries, zones, surveys & stockpiles to server JSON)
  app.post('/api/portal-data/sync', requireAuth, requireAdmin, (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        clients?: StoredClient[];
        users?: StoredUser[];
        quarries?: Quarry[];
        zones?: Zone[];
        surveys?: Survey[];
        stockpiles?: Stockpile[];
      };

      if (body.clients !== undefined) {
        if (!Array.isArray(body.clients)) {
          res.status(400).json({ error: 'Formato de clientes inválido.' });
          return;
        }
        const prevClients = readClients();
        const persistedClients = syncClientLogosToDisk(body.clients, prevClients);
        writeClients(persistedClients);
      }

      if (body.users !== undefined) {
        if (!Array.isArray(body.users)) {
          res.status(400).json({ error: 'Formato de usuarios inválido.' });
          return;
        }
        writeUsers(body.users);
      }

      const currentPortal = readPortalData();
      const hasEntityUpdates =
        body.quarries !== undefined ||
        body.zones !== undefined ||
        body.surveys !== undefined ||
        body.stockpiles !== undefined;

      if (
        (body.quarries !== undefined && !Array.isArray(body.quarries)) ||
        (body.zones !== undefined && !Array.isArray(body.zones)) ||
        (body.surveys !== undefined && !Array.isArray(body.surveys)) ||
        (body.stockpiles !== undefined && !Array.isArray(body.stockpiles))
      ) {
        res.status(400).json({ error: 'Formato de datos de explotaciones o vuelos inválido.' });
        return;
      }

      const normalizedSurveys = body.surveys?.map((s) => {
        const ids = normalizeSurveyZoneIds(s.zoneIds, s.zoneId);
        return {
          ...s,
          zoneId: ids[0] ?? s.zoneId,
          zoneIds: ids,
        };
      });

      const saved = hasEntityUpdates
        ? writePortalData({
            quarries: body.quarries ?? currentPortal.quarries,
            zones: body.zones ?? currentPortal.zones,
            surveys: normalizedSurveys ?? currentPortal.surveys,
            stockpiles: body.stockpiles ?? currentPortal.stockpiles,
          })
        : writePortalData({
            quarries: currentPortal.quarries,
            zones: currentPortal.zones,
            surveys: currentPortal.surveys,
            stockpiles: currentPortal.stockpiles,
          });

      res.json({
        ok: true,
        updatedAt: saved.updatedAt,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudieron guardar los datos en el servidor.';
      res.status(500).json({ error: msg });
    }
  });

  // Persist material, density, and cost per ton updates on an existing stockpile (admin or owning client)
  app.patch('/api/stockpiles/:id/material', requireAuth, (req: Request, res: Response) => {
    try {
      const stockpileId = Number(req.params.id);
      if (!Number.isInteger(stockpileId) || stockpileId <= 0) {
        res.status(400).json({ error: 'ID de acopio inválido.' });
        return;
      }

      const authUser = (req as unknown as { authUser: AuthTokenPayload }).authUser;
      const portalData = readPortalData();
      const idx = portalData.stockpiles.findIndex((st) => st.id === stockpileId);
      if (idx === -1) {
        res.status(404).json({ error: 'Acopio no encontrado.' });
        return;
      }

      const current = portalData.stockpiles[idx];

      if (authUser.role !== 'admin') {
        const scopedClientId = authUser.clientId;
        if (!scopedClientId || !Number.isInteger(scopedClientId) || scopedClientId <= 0) {
          res.status(403).json({ error: 'No tienes permiso para modificar este acopio.' });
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
        const hasZoneAccess =
          current.zoneId === undefined || current.zoneId === null || scopedZoneIds.has(current.zoneId);

        if (!hasSurveyAccess || !hasZoneAccess) {
          res.status(403).json({ error: 'No tienes permiso para modificar este acopio.' });
          return;
        }
      }

      const body = (req.body || {}) as {
        material?: unknown;
        densityTonM3?: unknown;
        costPerTonEur?: unknown;
      };

      const hasMaterial = body.material !== undefined;
      const hasDensity = body.densityTonM3 !== undefined;
      const hasCost = Object.prototype.hasOwnProperty.call(body, 'costPerTonEur');

      if (!hasMaterial && !hasDensity && !hasCost) {
        res.status(400).json({ error: 'Debes indicar al menos un campo válido para actualizar.' });
        return;
      }

      let nextMaterial = current.material;
      if (hasMaterial) {
        if (typeof body.material !== 'string') {
          res.status(400).json({ error: 'El nombre del material debe ser texto.' });
          return;
        }
        const cleaned = body.material.trim().slice(0, 160);
        if (!cleaned) {
          res.status(400).json({ error: 'El nombre del material no puede estar vacío.' });
          return;
        }
        nextMaterial = cleaned;
      }

      let nextDensity = Math.max(0.1, Number(current.densityTonM3 ?? 1.68));
      if (hasDensity) {
        const parsedDensity = Number(body.densityTonM3);
        if (!Number.isFinite(parsedDensity) || parsedDensity < 0.1 || parsedDensity > 10) {
          res.status(400).json({ error: 'La densidad debe estar entre 0,10 y 10,00 t/m³.' });
          return;
        }
        nextDensity = Math.round(parsedDensity * 100) / 100;
      }

      let nextCostPerTonEur = current.costPerTonEur;
      if (hasCost) {
        if (body.costPerTonEur === null || body.costPerTonEur === '') {
          nextCostPerTonEur = undefined;
        } else {
          const parsedCost = Number(body.costPerTonEur);
          if (!Number.isFinite(parsedCost) || parsedCost < 0 || parsedCost > 1_000_000) {
            res.status(400).json({ error: 'El coste por tonelada debe ser un número válido >= 0.' });
            return;
          }
          nextCostPerTonEur = Math.round(parsedCost * 100) / 100;
        }
      }

      const nextNet = (Number(current.fillVolumeM3) || 0) - (Number(current.cutVolumeM3) || 0);
      const nextTonnage = Math.round(Math.abs(nextNet) * nextDensity * 10) / 10;

      const updatedStockpile: Stockpile = {
        ...current,
        material: nextMaterial,
        densityTonM3: nextDensity,
        netVolumeM3: nextNet,
        tonnageEst: nextTonnage,
      };
      if (nextCostPerTonEur !== undefined) {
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

      const nextSurveys = portalData.surveys.map((s) =>
        s.id === current.surveyId
          ? {
              ...s,
              fillVolumeM3: totalFill,
              cutVolumeM3: totalCut,
              netVolumeM3: totalNet,
              tonnageEst: totalTons,
            }
          : s
      );

      const saved = writePortalData({
        quarries: portalData.quarries,
        zones: portalData.zones,
        surveys: nextSurveys,
        stockpiles: nextStockpiles,
      });

      res.json({
        ok: true,
        stockpile: updatedStockpile,
        updatedAt: saved.updatedAt,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo actualizar el material del acopio.';
      res.status(500).json({ error: msg });
    }
  });

  // Materials & Densities catalog (unique per client)
  const readMaterialsStore = (): {
    byClient: Record<string, unknown[]>;
    defaultList: unknown[] | null;
  } => {
    ensureStorageDirectories();
    if (!fs.existsSync(MATERIALS_FILE_PATH)) {
      return { byClient: {}, defaultList: null };
    }
    const parsed = readJsonFileCached<unknown>(MATERIALS_FILE_PATH, () => null);
    if (Array.isArray(parsed)) {
      return { byClient: {}, defaultList: [...parsed] };
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as { byClient?: Record<string, unknown>; defaultList?: unknown };
      const byClient: Record<string, unknown[]> = {};
      if (obj.byClient && typeof obj.byClient === 'object' && !Array.isArray(obj.byClient)) {
        for (const [k, val] of Object.entries(obj.byClient)) {
          const cid = Number(k);
          if (Number.isInteger(cid) && cid > 0 && Array.isArray(val)) {
            byClient[String(cid)] = val;
          }
        }
      }
      return {
        byClient,
        defaultList: Array.isArray(obj.defaultList) ? [...obj.defaultList] : null,
      };
    }
    return { byClient: {}, defaultList: null };
  };

  const writeMaterialsStore = (store: {
    byClient: Record<string, unknown[]>;
    defaultList: unknown[] | null;
  }): void => {
    writeJsonFileAtomicSync(MATERIALS_FILE_PATH, store);
  };

  app.get('/api/materials', requireAuth, (req: Request, res: Response) => {
    const authUser = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const store = readMaterialsStore();

    if (authUser.role === 'admin') {
      const requestedCid = req.query?.clientId ? Number(req.query.clientId) : NaN;
      if (Number.isInteger(requestedCid) && requestedCid > 0) {
        const list = store.byClient[String(requestedCid)] ?? null;
        res.json({
          clientId: requestedCid,
          materials: list,
          clientMaterials: store.byClient,
        });
        return;
      }
      res.json({
        clientMaterials: store.byClient,
        materials: store.defaultList,
      });
      return;
    }

    const clientCid = authUser.clientId;
    if (clientCid && Number.isInteger(clientCid) && clientCid > 0) {
      const list = store.byClient[String(clientCid)] ?? null;
      res.json({
        clientId: clientCid,
        clientMaterials: list ? { [String(clientCid)]: list } : {},
        materials: list ?? store.defaultList,
      });
      return;
    }

    res.json({ clientMaterials: {}, materials: store.defaultList });
  });

  app.post('/api/materials/sync', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      clientId?: number | string;
      deleteClientId?: number | string;
      materials?: unknown[];
      clientMaterials?: Record<string, unknown[]>;
    };

    try {
      const store = readMaterialsStore();

      if (body.deleteClientId !== undefined) {
        const delCid = Number(body.deleteClientId);
        if (Number.isInteger(delCid) && delCid > 0) {
          delete store.byClient[String(delCid)];
          writeMaterialsStore(store);
          res.json({ ok: true, deletedClientId: delCid });
          return;
        }
      }

      if (body.clientId !== undefined && Array.isArray(body.materials)) {
        const cid = Number(body.clientId);
        if (!Number.isInteger(cid) || cid <= 0) {
          res.status(400).json({ error: 'Identificador de cliente inválido.' });
          return;
        }
        store.byClient[String(cid)] = body.materials;
        writeMaterialsStore(store);
        res.json({ ok: true, clientId: cid, count: body.materials.length });
        return;
      }

      if (body.clientMaterials && typeof body.clientMaterials === 'object' && !Array.isArray(body.clientMaterials)) {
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

      res.status(400).json({ error: 'Formato de lista de materiales inválido.' });
    } catch {
      res.status(500).json({ error: 'No se pudo guardar el catálogo de materiales en el servidor.' });
    }
  });

  // --------------------------------------------------------------------------
  // CLIENT DIRECTORY MANAGEMENT (Admin Only)
  // --------------------------------------------------------------------------
  app.post('/api/clients/ensure-folder', requireAuth, requireAdmin, (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        clientCode?: string;
        clientName?: string;
        clientFolder?: string;
      };
      const { clientFolder, created } = ensureClientDirectoryOnDisk(
        body.clientCode,
        body.clientName,
        body.clientFolder
      );
      res.json({
        ok: true,
        created,
        clientFolder,
        relativePath: `storage/${clientFolder}`,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo crear la carpeta del cliente.';
      res.status(400).json({ error: msg });
    }
  });

  app.post('/api/clients/sync-folders', requireAuth, requireAdmin, (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        clients?: Array<{ code?: string; name?: string }>;
      };
      const inputClients = Array.isArray(body.clients) ? body.clients : [];
      const results = inputClients.map((c) => {
        const ensured = ensureClientDirectoryOnDisk(c.code, c.name);
        return {
          clientFolder: ensured.clientFolder,
          relativePath: `storage/${ensured.clientFolder}`,
          created: ensured.created,
        };
      });
      res.json({ ok: true, folders: results });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudieron sincronizar las carpetas.';
      res.status(400).json({ error: msg });
    }
  });

  // --------------------------------------------------------------------------
  // CLIENT LOGO STORAGE ENDPOINTS (Stored in root of storage/<clientFolder>/)
  // --------------------------------------------------------------------------
  app.post(
    '/api/clients/:id/logo',
    requireAuth,
    requireAdmin,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: 'El logo supera el límite máximo permitido.',
              code: 'FILE_TOO_LARGE',
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir el logo (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando la imagen del logo.';
        res.status(500).json({ error: msg, code: 'UPLOAD_MIDDLEWARE_ERROR' });
      });
    },
    (req: Request, res: Response) => {
      const clientId = Number(req.params.id);
      const uploadedFile = req.file;

      if (!Number.isInteger(clientId) || clientId <= 0) {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: 'ID de cliente inválido.' });
        return;
      }

      if (!uploadedFile) {
        res.status(400).json({ error: 'Debes seleccionar una imagen de logo para subir.' });
        return;
      }

      try {
        const body = (req.body || {}) as Record<string, string | undefined>;
        const originalName = sanitizeFileName(uploadedFile.originalname || `logo_${clientId}.png`);
        const ext = path.extname(originalName).toLowerCase();

        if (!ALLOWED_CLIENT_LOGO_EXTENSIONS.has(ext)) {
          res.status(400).json({
            error: `Formato "${ext || 'desconocido'}" no admitido. Solo se permiten imágenes PNG, JPG, JPEG, WebP o SVG.`,
            code: 'FORBIDDEN_FILE_TYPE',
          });
          return;
        }

        const stat = fs.statSync(uploadedFile.path);
        if (ext === '.svg' && stat.size > MAX_CLIENT_LOGO_SVG_BYTES) {
          res.status(413).json({
            error: 'El logo SVG supera los 300 KB permitidos.',
            code: 'FILE_TOO_LARGE',
          });
          return;
        }
        if (ext !== '.svg' && stat.size > MAX_CLIENT_LOGO_RASTER_BYTES) {
          res.status(413).json({
            error: 'La imagen del logo supera el límite máximo de 5 MB.',
            code: 'FILE_TOO_LARGE',
          });
          return;
        }

        if (ext === '.svg') {
          const svgBuf = fs.readFileSync(uploadedFile.path);
          if (!isSvgBufferSafe(svgBuf)) {
            res.status(400).json({
              error: 'El archivo SVG contiene scripts o atributos no permitidos.',
              code: 'UNSAFE_SVG',
            });
            return;
          }
        }

        const allClients = readClients();
        const existingClient = allClients.find((c) => c.id === clientId);
        const clientCode = (body.clientCode || existingClient?.code || `C${100 + clientId}`).trim();
        const clientName = (body.clientName || existingClient?.name || 'Cliente General').trim();

        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName
        );

        const targetFileName = `logo${ext}`;
        const finalDestPath = path.join(clientDir, targetFileName);
        if (!isPathInsideDir(finalDestPath, clientDir) || !isPathInsideDir(finalDestPath, STORAGE_DIR)) {
          throw new Error('Ruta de archivo de logo no válida.');
        }

        moveFileSafe(uploadedFile.path, finalDestPath);
        removeClientLogoFilesInDir(clientDir, targetFileName);

        const version = Date.now();
        const logoUrl = `/api/clients/${clientId}/logo?v=${version}`;
        const relativePath = `storage/${clientFolder}/${targetFileName}`;

        if (existingClient) {
          const updatedClients = allClients.map((c) =>
            c.id === clientId ? { ...c, logoUrl } : c
          );
          writeClients(updatedClients);
        }

        res.status(200).json({
          ok: true,
          clientId,
          clientFolder,
          fileName: targetFileName,
          relativePath,
          logoUrl,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error guardando el logo del cliente.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) {
          try {
            fs.unlinkSync(uploadedFile.path);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
    }
  );

  app.get('/api/clients/:id/logo', (req: Request, res: Response) => {
    const clientId = Number(req.params.id);
    if (!Number.isInteger(clientId) || clientId <= 0) {
      res.status(400).json({ error: 'ID de cliente inválido.' });
      return;
    }

    const client = readClients().find((c) => c.id === clientId);
    if (!client) {
      res.status(404).json({ error: 'Cliente no encontrado.' });
      return;
    }

    const found = findClientLogoFileOnDisk(client);
    if (!found || !isPathInsideDir(found.filePath, STORAGE_DIR) || !fs.existsSync(found.filePath)) {
      res.status(404).json({ error: 'El cliente no tiene logo almacenado.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader(
      'Cache-Control',
      req.query.v ? 'public, max-age=3600' : 'no-cache'
    );
    res.sendFile(found.filePath);
  });

  app.delete('/api/clients/:id/logo', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const clientId = Number(req.params.id);
    if (!Number.isInteger(clientId) || clientId <= 0) {
      res.status(400).json({ error: 'ID de cliente inválido.' });
      return;
    }

    const allClients = readClients();
    const existingClient = allClients.find((c) => c.id === clientId);
    const queryCode = typeof req.query.clientCode === 'string' ? req.query.clientCode : undefined;
    const queryName = typeof req.query.clientName === 'string' ? req.query.clientName : undefined;
    const clientCode = existingClient?.code || queryCode;
    const clientName = existingClient?.name || queryName;

    let removedCount = 0;
    if (clientCode || clientName) {
      const clientFolder = buildClientFolderName(clientCode, clientName);
      const clientDir = path.join(STORAGE_DIR, clientFolder);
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

  // --------------------------------------------------------------------------
  // DELIVERABLES ENDPOINTS (Protected with Strict Client-Isolation)
  // --------------------------------------------------------------------------

  // List deliverables: Admin sees all; Clients see ONLY their own company's deliverables
  app.get('/api/deliverables', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const all = readDeliverablesIndex();

    let deliverables = all;
    if (user.role === 'client') {
      deliverables = all.filter(
        (d) =>
          d.clientFolder === user.clientFolder ||
          (user.clientCode && d.clientCode?.toLowerCase() === user.clientCode.toLowerCase())
      );
    }

    res.json({
      deliverables,
      clientScope: user.role === 'client' ? user.clientFolder : 'all',
      rootStructure: 'storage/<Codigo>-<Nombre_del_Cliente>/<flightCode>-<Mision>',
    });
  });

  // Check if a filename already exists inside a client/flight folder
  app.get('/api/deliverables/check', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const clientCode = String(req.query.clientCode || '').trim();
    const clientName = String(req.query.clientName || 'Cliente General').trim();
    const explicitFolder = String(req.query.clientFolder || '').trim();
    const rawFlightCode = String(req.query.flightCode || '').trim();
    const rawFlightNotes = String(req.query.flightNotes || '').trim();
    const rawFileName = String(req.query.fileName || '').trim();

    if (!rawFileName) {
      res.json({ exists: false });
      return;
    }

    let clientFolder = explicitFolder
      ? sanitizeFolderSegment(explicitFolder)
      : buildClientFolderName(clientCode, clientName);

    // If client user, prevent checking files belonging to other clients
    if (user.role === 'client') {
      if (user.clientFolder && clientFolder !== user.clientFolder) {
        res.status(403).json({ error: 'No tienes permiso para consultar carpetas de otros clientes.' });
        return;
      }
      clientFolder = user.clientFolder || clientFolder;
    }

    const cleanFileName = sanitizeFileName(rawFileName);
    const clientDir = path.join(STORAGE_DIR, clientFolder);

    // Determine target directory: subfolder if flightCode provided, else root clientDir
    let targetDir = clientDir;
    let flightSubFolder: string | undefined;
    if (rawFlightCode) {
      flightSubFolder = buildFlightSubFolderName(rawFlightCode, rawFlightNotes);
      targetDir = path.join(clientDir, flightSubFolder);
    }

    const targetPath = path.join(targetDir, cleanFileName);

    if (!isPathInsideDir(targetPath, STORAGE_DIR)) {
      res.status(400).json({ error: 'Ruta de archivo no válida.' });
      return;
    }

    const exists = fs.existsSync(targetPath);
    const current = exists ? readDeliverablesIndex() : [];
    const existingRecord = exists
      ? current.find(
        (d) =>
          d.clientFolder === clientFolder &&
          d.flightSubFolder === flightSubFolder &&
          (d.storedFileName || d.fileName) === cleanFileName
      ) || null
      : null;

    const relPath = flightSubFolder
      ? `storage/${clientFolder}/${flightSubFolder}/${cleanFileName}`
      : `storage/${clientFolder}/${cleanFileName}`;

    res.json({
      exists,
      clientCode: sanitizeClientCode(clientCode),
      clientName,
      clientFolder,
      flightSubFolder,
      fileName: cleanFileName,
      relativePath: relPath,
      existingRecord,
    });
  });

  interface ResolvedDeliverableUploadMeta {
    quarryId: number;
    surveyId?: number;
    clientCode: string;
    clientName: string;
    clientFolder: string;
    flightSubFolder: string;
    flightDir: string;
    finalFileName: string;
    finalDestPath: string;
    title: string;
    category: string;
    crs: string;
    overwrite: boolean;
  }

  function resolveDeliverableUploadParams(
    user: AuthTokenPayload,
    body: Record<string, unknown>,
    fallbackFileName: string
  ): { ok: true; data: ResolvedDeliverableUploadMeta } | { ok: false; status: number; payload: Record<string, unknown> } {
    const quarryId = Number(body.quarryId);
    if (!Number.isFinite(quarryId) || quarryId <= 0) {
      return {
        ok: false,
        status: 400,
        payload: { error: 'Falta seleccionar una explotación válida.' },
      };
    }

    const surveyIdRaw = body.surveyId !== undefined && body.surveyId !== '' ? Number(body.surveyId) : undefined;
    const surveyId = surveyIdRaw && Number.isFinite(surveyIdRaw) ? surveyIdRaw : undefined;

    let clientCode = sanitizeClientCode(typeof body.clientCode === 'string' ? body.clientCode : undefined);
    const clientName = (typeof body.clientName === 'string' ? body.clientName : 'Cliente General').trim() || 'Cliente General';
    let targetExplicitFolder = typeof body.clientFolder === 'string' ? body.clientFolder : undefined;

    // Strict authorization: Client users can ONLY upload to their own client directory
    if (user.role === 'client') {
      if (!user.clientFolder) {
        return {
          ok: false,
          status: 403,
          payload: { error: 'Tu usuario no tiene asociada una carpeta de cliente válida.' },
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

    const rawFlightCode =
      (typeof body.flightCode === 'string' ? body.flightCode.trim() : '') ||
      (surveyId ? `VUE-${surveyId}` : 'GENERAL');
    const rawFlightNotes = (typeof body.flightNotes === 'string' ? body.flightNotes.trim() : '') || 'Vuelo';
    const { flightSubFolder, flightDir } = ensureFlightSubDirectory(clientDir, rawFlightCode, rawFlightNotes);

    const requestedFileName =
      (typeof body.fileName === 'string' ? body.fileName.trim() : '') || fallbackFileName;
    const finalFileName = sanitizeFileName(requestedFileName);

    const ext = path.extname(finalFileName).toLowerCase();
    if (!ALLOWED_DELIVERABLE_EXTENSIONS.has(ext)) {
      return {
        ok: false,
        status: 400,
        payload: {
          error: `Extensión de archivo "${ext}" no permitida por seguridad. Solo se admiten formatos fotogramétricos, nubes de puntos, mallas 3D, ortofotos, CAD y reportes.`,
          code: 'FORBIDDEN_FILE_TYPE',
        },
      };
    }

    const finalDestPath = path.join(flightDir, finalFileName);
    if (!isPathInsideDir(finalDestPath, flightDir)) {
      return {
        ok: false,
        status: 400,
        payload: { error: 'Nombre de archivo no válido.' },
      };
    }

    const overwrite = body.overwrite === true || body.overwrite === 'true';
    const title = ((typeof body.title === 'string' ? body.title : '') || finalFileName).trim();
    const category = ((typeof body.category === 'string' ? body.category : '') || 'pdf_report').trim();
    const crs = ((typeof body.crs === 'string' ? body.crs : '') || 'ETRS89 / UTM zone 30N (EPSG:25830)').trim();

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
        overwrite,
      },
    };
  }

  function registerDeliverableOnDisk(
    meta: ResolvedDeliverableUploadMeta,
    expectedSize: number
  ): { bytesStored: number; record: ServerDeliverableRecord } {
    if (!fs.existsSync(meta.finalDestPath)) {
      throw new Error('El archivo no se encontró en el servidor tras finalizar la escritura.');
    }
    const finalStat = fs.statSync(meta.finalDestPath);
    if (!finalStat.isFile() || (expectedSize > 0 && finalStat.size !== expectedSize)) {
      throw new Error('Error de integridad: el tamaño almacenado no coincide con el archivo subido.');
    }

    const current = readDeliverablesIndex();
    const existingIdx = current.findIndex(
      (d) =>
        d.clientFolder === meta.clientFolder &&
        d.flightSubFolder === meta.flightSubFolder &&
        (d.storedFileName || d.fileName) === meta.finalFileName
    );

    const relativePath = `storage/${meta.clientFolder}/${meta.flightSubFolder}/${meta.finalFileName}`;
    const shareUrl = `/files/${encodeURIComponent(meta.clientFolder)}/${encodeURIComponent(meta.flightSubFolder)}/${encodeURIComponent(meta.finalFileName)}`;
    const nextId =
      existingIdx >= 0
        ? current[existingIdx].id
        : current.length > 0
          ? Math.max(1000, ...current.map((d) => Number(d.id) || 0)) + 1
          : 1001;
    const downloadUrl = `/api/deliverables/${nextId}/download`;

    const record: ServerDeliverableRecord = {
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
      uploadDate: new Date().toISOString().slice(0, 10),
      hasPhysicalFile: true,
      isServerStored: true,
      createdAt: new Date().toISOString(),
    };

    if (existingIdx >= 0) {
      current.splice(existingIdx, 1);
    }
    current.unshift(record);
    writeDeliverablesIndex(current);

    return { bytesStored: finalStat.size, record };
  }

  // Upload deliverable file into storage/<clientFolder>/<flightCode>-<Mision>/<archivo>
  app.post(
    '/api/deliverables/upload',
    requireAuth,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: 'El archivo supera el límite máximo permitido (2 GB).',
              code: 'FILE_TOO_LARGE',
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir el archivo (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando la subida del archivo.';
        res.status(500).json({ error: msg, code: 'UPLOAD_MIDDLEWARE_ERROR' });
      });
    },
    (req: Request, res: Response) => {
      const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
      const uploadedFile = req.file;

      if (!uploadedFile) {
        res.status(400).json({ error: 'Debes seleccionar un archivo real para subir.' });
        return;
      }

      try {
        const body = req.body as Record<string, string | undefined>;
        const resolved = resolveDeliverableUploadParams(user, body, uploadedFile.originalname);
        if (!resolved.ok) {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(resolved.status).json(resolved.payload);
          return;
        }

        const meta = resolved.data;
        const alreadyExists = fs.existsSync(meta.finalDestPath);
        if (alreadyExists && !meta.overwrite) {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(409).json({
            error: `El archivo "${meta.finalFileName}" ya existe en storage/${meta.clientFolder}/${meta.flightSubFolder}/. Confirma si deseas sobrescribirlo.`,
            code: 'FILE_EXISTS',
            exists: true,
            fileName: meta.finalFileName,
            relativePath: `storage/${meta.clientFolder}/${meta.flightSubFolder}/${meta.finalFileName}`,
          });
          return;
        }

        moveFileSafe(uploadedFile.path, meta.finalDestPath);
        const { bytesStored, record } = registerDeliverableOnDisk(meta, uploadedFile.size);

        res.status(alreadyExists ? 200 : 201).json({
          verified: true,
          bytesStored,
          deliverable: record,
          overwritten: alreadyExists,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error guardando el archivo en el servidor.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) {
          try {
            fs.unlinkSync(uploadedFile.path);
          } catch {
            // ignore cleanup failure
          }
        }
      }
    }
  );

  // Chunked deliverable upload (bypasses proxy 32 MB single-request limit for large models/orthophotos up to 2 GB)
  const CHUNK_SESSION_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

  interface ChunkUploadSessionMeta extends ResolvedDeliverableUploadMeta {
    uploadId: string;
    ownerId?: number;
    ownerEmail: string;
    ownerRole: 'admin' | 'client';
    totalSize: number;
    totalChunks: number;
    createdAt: string;
  }

  app.post('/api/deliverables/upload-chunk/init', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    try {
      ensureStorageDirectories();
      const body = (req.body || {}) as Record<string, unknown>;
      const totalSize = Number(body.totalSize);
      const totalChunks = Number(body.totalChunks);

      if (!Number.isFinite(totalSize) || totalSize <= 0 || totalSize > MAX_DELIVERABLE_BYTES) {
        res.status(400).json({
          error: 'Tamaño de archivo no válido (debe ser entre 1 byte y 2 GB).',
        });
        return;
      }
      if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > 1024) {
        res.status(400).json({ error: 'Número de bloques de subida no válido.' });
        return;
      }

      const fallbackName = typeof body.fileName === 'string' ? body.fileName : `entregable_${Date.now()}`;
      const resolved = resolveDeliverableUploadParams(user, body, fallbackName);
      if (!resolved.ok) {
        res.status(resolved.status).json(resolved.payload);
        return;
      }

      const meta = resolved.data;
      const alreadyExists = fs.existsSync(meta.finalDestPath);
      if (alreadyExists && !meta.overwrite) {
        res.status(409).json({
          error: `El archivo "${meta.finalFileName}" ya existe en storage/${meta.clientFolder}/${meta.flightSubFolder}/. Confirma si deseas sobrescribirlo.`,
          code: 'FILE_EXISTS',
          exists: true,
          fileName: meta.finalFileName,
          relativePath: `storage/${meta.clientFolder}/${meta.flightSubFolder}/${meta.finalFileName}`,
        });
        return;
      }

      const uploadId = crypto.randomUUID();
      const sessionDir = path.join(TMP_CHUNKS_DIR, uploadId);
      if (!isPathInsideDir(sessionDir, TMP_CHUNKS_DIR)) {
        res.status(400).json({ error: 'Identificador de sesión de subida no válido.' });
        return;
      }
      fs.mkdirSync(sessionDir, { recursive: true });

      const sessionMeta: ChunkUploadSessionMeta = {
        ...meta,
        uploadId,
        ownerId: user.userId,
        ownerEmail: user.email || user.username || `user_${user.userId}`,
        ownerRole: user.role,
        totalSize,
        totalChunks,
        createdAt: new Date().toISOString(),
      };
      fs.writeFileSync(path.join(sessionDir, 'meta.json'), JSON.stringify(sessionMeta), 'utf-8');

      res.json({
        uploadId,
        chunkSize: CHUNK_UPLOAD_PART_BYTES,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'No se pudo iniciar la subida por bloques.';
      res.status(500).json({ error: msg });
    }
  });

  app.post(
    '/api/deliverables/upload-chunk/:uploadId',
    requireAuth,
    (req: Request, res: Response, next: NextFunction) => {
      uploadChunk.single('chunk')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          res.status(err.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({
            error: `Error al recibir bloque (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando el bloque.';
        res.status(500).json({ error: msg });
      });
    },
    (req: Request, res: Response) => {
      const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
      const chunkFile = req.file;
      const uploadId = String(req.params.uploadId || '').trim();

      const cleanupTemp = () => {
        if (chunkFile && fs.existsSync(chunkFile.path)) {
          try {
            fs.unlinkSync(chunkFile.path);
          } catch {
            // ignore
          }
        }
      };

      if (!CHUNK_SESSION_UUID_RE.test(uploadId)) {
        cleanupTemp();
        res.status(400).json({ error: 'ID de subida por bloques inválido.' });
        return;
      }
      if (!chunkFile) {
        res.status(400).json({ error: 'Falta el bloque binario del archivo.' });
        return;
      }

      try {
        const sessionDir = path.join(TMP_CHUNKS_DIR, uploadId);
        const metaPath = path.join(sessionDir, 'meta.json');
        if (!isPathInsideDir(sessionDir, TMP_CHUNKS_DIR) || !fs.existsSync(metaPath)) {
          cleanupTemp();
          res.status(404).json({ error: 'Sesión de subida no encontrada o caducada.' });
          return;
        }

        const sessionMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as ChunkUploadSessionMeta;
        const userOwnerKey = user.email || user.username || `user_${user.userId}`;
        const isChunkOwner =
          sessionMeta.ownerId !== undefined
            ? sessionMeta.ownerId === user.userId
            : sessionMeta.ownerEmail === userOwnerKey;
        if (user.role !== 'admin' && !isChunkOwner) {
          cleanupTemp();
          res.status(403).json({ error: 'No tienes permiso para escribir en esta subida.' });
          return;
        }

        const chunkIndex = Number((req.body as Record<string, unknown>)?.chunkIndex);
        if (!Number.isInteger(chunkIndex) || chunkIndex < 0 || chunkIndex >= sessionMeta.totalChunks) {
          cleanupTemp();
          res.status(400).json({ error: 'Índice de bloque fuera de rango.' });
          return;
        }

        const partPath = path.join(sessionDir, `part_${String(chunkIndex).padStart(5, '0')}.bin`);
        if (!isPathInsideDir(partPath, sessionDir)) {
          cleanupTemp();
          res.status(400).json({ error: 'Ruta de bloque inválida.' });
          return;
        }

        moveFileSafe(chunkFile.path, partPath);
        res.json({ ok: true, chunkIndex, bytesReceived: chunkFile.size });
      } catch (err: unknown) {
        cleanupTemp();
        const msg = err instanceof Error ? err.message : 'Error guardando bloque en el servidor.';
        res.status(500).json({ error: msg });
      }
    }
  );

  app.post('/api/deliverables/upload-chunk/:uploadId/complete', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const uploadId = String(req.params.uploadId || '').trim();

    if (!CHUNK_SESSION_UUID_RE.test(uploadId)) {
      res.status(400).json({ error: 'ID de subida por bloques inválido.' });
      return;
    }

    const sessionDir = path.join(TMP_CHUNKS_DIR, uploadId);
    const metaPath = path.join(sessionDir, 'meta.json');
    if (!isPathInsideDir(sessionDir, TMP_CHUNKS_DIR) || !fs.existsSync(metaPath)) {
      res.status(404).json({ error: 'Sesión de subida no encontrada o caducada.' });
      return;
    }

    let shouldCleanup = false;
    try {
      const sessionMeta = JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as ChunkUploadSessionMeta;
      const userOwnerKey = user.email || user.username || `user_${user.userId}`;
      const isChunkOwner =
        sessionMeta.ownerId !== undefined
          ? sessionMeta.ownerId === user.userId
          : sessionMeta.ownerEmail === userOwnerKey;
      if (user.role !== 'admin' && !isChunkOwner) {
        res.status(403).json({ error: 'No tienes permiso para finalizar esta subida.' });
        return;
      }

      shouldCleanup = true;

      if (!isPathInsideDir(sessionMeta.finalDestPath, sessionMeta.flightDir)) {
        res.status(400).json({ error: 'Ruta de destino inválida.' });
        return;
      }

      fs.mkdirSync(sessionMeta.flightDir, { recursive: true });
      const alreadyExists = fs.existsSync(sessionMeta.finalDestPath);
      if (alreadyExists && !sessionMeta.overwrite) {
        res.status(409).json({
          error: `El archivo "${sessionMeta.finalFileName}" ya existe en storage/${sessionMeta.clientFolder}/${sessionMeta.flightSubFolder}/. Confirma si deseas sobrescribirlo.`,
          code: 'FILE_EXISTS',
          exists: true,
          fileName: sessionMeta.finalFileName,
          relativePath: `storage/${sessionMeta.clientFolder}/${sessionMeta.flightSubFolder}/${sessionMeta.finalFileName}`,
        });
        return;
      }

      const partPaths: string[] = [];
      for (let i = 0; i < sessionMeta.totalChunks; i++) {
        const p = path.join(sessionDir, `part_${String(i).padStart(5, '0')}.bin`);
        if (!isPathInsideDir(p, sessionDir) || !fs.existsSync(p)) {
          res.status(400).json({
            error: `Falta el bloque ${i + 1} de ${sessionMeta.totalChunks}. Vuelve a intentar la subida.`,
          });
          return;
        }
        partPaths.push(p);
      }

      const assembledPath = path.join(sessionDir, 'assembled.tmp');
      const copyBuf = Buffer.allocUnsafe(1024 * 1024);
      const outFd = fs.openSync(assembledPath, 'w');
      try {
        for (const p of partPaths) {
          const inFd = fs.openSync(p, 'r');
          try {
            let bytesRead = 0;
            while ((bytesRead = fs.readSync(inFd, copyBuf, 0, copyBuf.length, null)) > 0) {
              fs.writeSync(outFd, copyBuf, 0, bytesRead);
            }
          } finally {
            fs.closeSync(inFd);
          }
        }
      } finally {
        fs.closeSync(outFd);
      }

      const assembledStat = fs.statSync(assembledPath);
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
        overwritten: alreadyExists,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error ensamblando el archivo en el servidor.';
      res.status(500).json({ error: msg });
    } finally {
      if (shouldCleanup && isPathInsideDir(sessionDir, TMP_CHUNKS_DIR)) {
        try {
          fs.rmSync(sessionDir, { recursive: true, force: true });
        } catch {
          // ignore cleanup failure
        }
      }
    }
  });

  // Verify deliverable physical presence and index registration
  app.get('/api/deliverables/:id/verify', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ verified: false, error: 'ID de entregable inválido.' });
      return;
    }

    const items = readDeliverablesIndex();
    const item = items.find((d) => d.id === id);
    if (!item) {
      res.status(404).json({ verified: false, error: 'El entregable no figura en el índice del servidor.' });
      return;
    }

    if (user.role !== 'admin' && item.clientFolder !== user.clientFolder) {
      res.status(403).json({ verified: false, error: 'Acceso denegado.' });
      return;
    }

    const filePath = getDeliverableFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({
        verified: false,
        hasPhysicalFile: false,
        error: 'El registro existe, pero el archivo físico no se encontró en el directorio del servidor.',
      });
      return;
    }

    const stat = fs.statSync(filePath);
    res.json({
      verified: stat.isFile(),
      hasPhysicalFile: stat.isFile(),
      bytesStored: stat.size,
      fileName: item.fileName,
      relativePath: item.relativePath,
      deliverable: {
        ...item,
        hasPhysicalFile: stat.isFile(),
        fileSize: formatFileSize(stat.size),
      },
    });
  });

  // Download deliverable by ID with strict client-level ownership validation
  app.get('/api/deliverables/:id/download', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'ID de entregable inválido.' });
      return;
    }

    const items = readDeliverablesIndex();
    const item = items.find((d) => d.id === id);
    if (!item) {
      res.status(404).json({ error: 'Entregable no encontrado en el servidor.' });
      return;
    }

    // Client isolation check
    if (user.role !== 'admin' && item.clientFolder !== user.clientFolder) {
      res.status(403).json({
        error: 'Acceso denegado: este archivo pertenece a otra explotación o empresa cliente.',
        code: 'FORBIDDEN',
      });
      return;
    }

    const filePath = getDeliverableFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'El archivo físico no existe en la carpeta del cliente.' });
      return;
    }

    // Security headers: Prevent MIME sniffing & XSS
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    const ext = path.extname(item.fileName).toLowerCase();
    if (req.query.inline === '1' && !DANGEROUS_EXTENSIONS.has(ext)) {
      res.sendFile(filePath);
      return;
    }

    res.download(filePath, item.fileName);
  });

  function serveProtectedFile(
    req: Request,
    res: Response,
    requestedFolder: string,
    candidatePaths: string[],
    fileName: string,
    notFoundMsg: string
  ): void {
    const user = getAuthenticatedUser(req);
    if (!user) {
      res.status(401).send('Acceso no autorizado: debes iniciar sesión en el portal para acceder a este archivo.');
      return;
    }

    if (user.role !== 'admin' && requestedFolder !== user.clientFolder) {
      res.status(403).send('Acceso denegado: no tienes permisos para acceder a los archivos de esta empresa cliente.');
      return;
    }

    const filePath = candidatePaths.find(
      (p) => isPathInsideDir(p, STORAGE_DIR) && fs.existsSync(p)
    );
    if (!filePath) {
      res.status(404).send(notFoundMsg);
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    const ext = path.extname(fileName).toLowerCase();
    if (req.query.download === '1' || DANGEROUS_EXTENSIONS.has(ext)) {
      res.download(filePath, fileName);
      return;
    }
    res.sendFile(filePath);
  }

  // Legacy shareable URLs under /files/vuelos/... (registered before /files/:clientFolder/...)
  app.get('/files/vuelos/:clientFolder/:segment/:fileName', (req: Request, res: Response) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || '')));
    const segment = sanitizeFlightSubFolderSegment(safeDecodeUriComponent(String(req.params.segment || '')));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || '')));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path.join(STORAGE_DIR, requestedFolder, segment, fileName),
        path.join(STORAGE_DIR, 'vuelos', requestedFolder, segment, fileName),
      ],
      fileName,
      'Archivo no encontrado en la subcarpeta de vuelo del cliente.'
    );
  });

  app.get('/files/vuelos/:clientFolder/:fileName', (req: Request, res: Response) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || '')));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || '')));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path.join(STORAGE_DIR, requestedFolder, fileName),
        path.join(STORAGE_DIR, 'vuelos', requestedFolder, fileName),
      ],
      fileName,
      'Archivo no encontrado en la carpeta del cliente.'
    );
  });

  // Direct shareable URL: /files/<clientFolder>/<flightSubFolder>/<fileName>
  app.get('/files/:clientFolder/:flightSubFolder/:fileName', (req: Request, res: Response) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || '')));
    const flightSubFolder = sanitizeFlightSubFolderSegment(safeDecodeUriComponent(String(req.params.flightSubFolder || '')));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || '')));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path.join(STORAGE_DIR, requestedFolder, flightSubFolder, fileName),
        path.join(STORAGE_DIR, 'vuelos', requestedFolder, flightSubFolder, fileName),
      ],
      fileName,
      'Archivo no encontrado en la subcarpeta de vuelo del cliente.'
    );
  });

  // Direct shareable URL (no subfolder): /files/<clientFolder>/<fileName>
  app.get('/files/:clientFolder/:fileName', (req: Request, res: Response) => {
    const requestedFolder = sanitizeFolderSegment(safeDecodeUriComponent(String(req.params.clientFolder || '')));
    const fileName = sanitizeFileName(safeDecodeUriComponent(String(req.params.fileName || '')));
    serveProtectedFile(
      req,
      res,
      requestedFolder,
      [
        path.join(STORAGE_DIR, requestedFolder, fileName),
        path.join(STORAGE_DIR, 'vuelos', requestedFolder, fileName),
      ],
      fileName,
      'Archivo no encontrado en la carpeta del cliente.'
    );
  });

  // Delete deliverable: ADMIN ONLY
  app.delete('/api/deliverables/:id', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) {
      res.status(400).json({ error: 'ID inválido.' });
      return;
    }

    const items = readRawDeliverablesIndex();
    const target = items.find((d) => d.id === id);
    if (!target) {
      res.status(404).json({ error: 'Entregable no encontrado.' });
      return;
    }

    const remaining = items.filter((d) => d.id !== id);
    writeDeliverablesIndex(remaining);

    const stillReferenced = remaining.some(
      (d) =>
        d.clientFolder === target.clientFolder &&
        d.flightSubFolder === target.flightSubFolder &&
        (d.storedFileName || d.fileName) === (target.storedFileName || target.fileName)
    );

    if (!stillReferenced) {
      for (const candidatePath of getAllDeliverableCandidatePaths(target)) {
        unlinkFileSafe(candidatePath);
      }
      pruneEmptyFlightSubdirIfUnused(target.clientFolder, target.flightSubFolder);
    }

    res.json({ deleted: true, id });
  });

  // --------------------------------------------------------------------------
  // STOCKPILE PHOTOS ENDPOINTS (Admin upload/delete; Client view/download)
  // --------------------------------------------------------------------------

  app.get('/api/stockpiles/photos', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const all = readStockpilePhotosIndex();
    const photos =
      user.role === 'admin'
        ? all
        : all.filter(
            (p) =>
              p.clientFolder === user.clientFolder ||
              (user.clientId !== undefined && p.clientId === user.clientId) ||
              (user.clientCode && p.clientCode?.toLowerCase() === user.clientCode.toLowerCase())
          );

    res.json({ photos });
  });

  app.post(
    '/api/stockpiles/:id/photo',
    requireAuth,
    requireAdmin,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: 'La fotografía supera el límite máximo permitido.',
              code: 'FILE_TOO_LARGE',
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir la fotografía (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando la fotografía.';
        res.status(500).json({ error: msg, code: 'UPLOAD_MIDDLEWARE_ERROR' });
      });
    },
    (req: Request, res: Response) => {
      const stockpileId = Number(req.params.id);
      const uploadedFile = req.file;

      if (!Number.isFinite(stockpileId) || stockpileId <= 0) {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: 'ID de acopio inválido.' });
        return;
      }

      if (!uploadedFile) {
        res.status(400).json({ error: 'Debes seleccionar una fotografía para subir.' });
        return;
      }

      try {
        const body = (req.body || {}) as Record<string, string | undefined>;
        const originalName = sanitizeFileName(uploadedFile.originalname || `acopio_${stockpileId}.jpg`);
        const rawExt = path.extname(originalName);
        const ext = rawExt.toLowerCase();

        if (!ALLOWED_PHOTO_EXTENSIONS.has(ext)) {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || 'desconocido'}" no admitido. Solo se permiten imágenes JPG, JPEG, PNG o WebP.`,
            code: 'FORBIDDEN_FILE_TYPE',
          });
          return;
        }

        const clientIdRaw = body.clientId ? Number(body.clientId) : undefined;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : undefined;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || 'Cliente General').trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );

        const surveyIdRaw = body.surveyId ? Number(body.surveyId) : undefined;
        const surveyId = surveyIdRaw && Number.isFinite(surveyIdRaw) ? surveyIdRaw : undefined;
        const rawFlightCode = body.flightCode?.trim() || (surveyId ? `VUE-${surveyId}` : 'GENERAL');
        const rawFlightNotes = body.flightNotes?.trim() || 'Vuelo';
        const { flightSubFolder, flightDir } = ensureFlightSubDirectory(
          clientDir,
          rawFlightCode,
          rawFlightNotes
        );

        const photosDir = path.join(flightDir, 'imagenes_acopios');
        if (!isPathInsideDir(photosDir, clientDir)) {
          throw new Error('Ruta de carpeta de fotografías no válida.');
        }
        if (!fs.existsSync(photosDir)) {
          fs.mkdirSync(photosDir, { recursive: true });
        }

        const cleanCode = sanitizeFileName(body.stockpileCode || '')
          .replace(/\.(png|jpe?g|webp)$/i, '')
          .trim();
        const cleanName = sanitizeFileName(body.stockpileName || '')
          .replace(/\.(png|jpe?g|webp)$/i, '')
          .trim();
        const safeBaseName =
          cleanCode && cleanName
            ? `${cleanCode}_${cleanName}`
            : cleanCode || cleanName || `acopio_${stockpileId}`;
        const finalExt = rawExt || ext;

        const current = readStockpilePhotosIndex();
        let renamedFileName = sanitizeFileName(`${safeBaseName}${finalExt}`);
        const hasCollisionWithOther = current.some(
          (p) =>
            p.stockpileId !== stockpileId &&
            p.clientFolder === clientFolder &&
            p.flightSubFolder === flightSubFolder &&
            (p.storedFileName || p.fileName).toLowerCase() === renamedFileName.toLowerCase()
        );
        if (hasCollisionWithOther) {
          renamedFileName = sanitizeFileName(`${safeBaseName}_${stockpileId}${finalExt}`);
        }

        const finalDestPath = path.join(photosDir, renamedFileName);
        if (!isPathInsideDir(finalDestPath, photosDir)) {
          throw new Error('Nombre de archivo de fotografía no válido.');
        }

        moveFileSafe(uploadedFile.path, finalDestPath);

        const prevIdx = current.findIndex((p) => p.stockpileId === stockpileId);
        if (prevIdx >= 0) {
          const prevRecord = current[prevIdx];
          const prevPath = getStockpilePhotoFilePath(prevRecord);
          if (prevPath !== finalDestPath && isPathInsideDir(prevPath, STORAGE_DIR) && fs.existsSync(prevPath)) {
            try {
              fs.unlinkSync(prevPath);
            } catch {
              // ignore old photo cleanup failure
            }
          }
          current.splice(prevIdx, 1);
        }

        const version = Date.now();
        const photoUrl = `/api/stockpiles/${stockpileId}/photo?v=${version}`;
        const relativePath = `storage/${clientFolder}/${flightSubFolder}/imagenes_acopios/${renamedFileName}`;

        const record: ServerStockpilePhotoRecord = {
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
          updatedAt: new Date().toISOString(),
        };

        current.unshift(record);
        writeStockpilePhotosIndex(current);

        res.status(200).json({
          ok: true,
          photoUrl,
          fileName: renamedFileName,
          record,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error guardando la fotografía del acopio.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) {
          try {
            fs.unlinkSync(uploadedFile.path);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
    }
  );

  app.get('/api/stockpiles/:id/photo', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const stockpileId = Number(req.params.id);
    if (!Number.isFinite(stockpileId) || stockpileId <= 0) {
      res.status(400).json({ error: 'ID de acopio inválido.' });
      return;
    }

    const items = readStockpilePhotosIndex();
    const item = items.find((p) => p.stockpileId === stockpileId);
    if (!item) {
      res.status(404).json({ error: 'Este acopio no tiene fotografía registrada en el servidor.' });
      return;
    }

    if (user.role !== 'admin') {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== undefined && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: 'Acceso denegado: esta fotografía pertenece a otro cliente.',
          code: 'FORBIDDEN',
        });
        return;
      }
    }

    const filePath = getStockpilePhotoFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'La fotografía física no se encontró en el servidor.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    if (req.query.download === '1') {
      res.download(filePath, item.fileName);
      return;
    }

    res.setHeader(
      'Cache-Control',
      req.query.v ? 'private, max-age=3600' : 'private, max-age=60, must-revalidate'
    );
    res.sendFile(filePath);
  });

  app.delete('/api/stockpiles/:id/photo', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const stockpileId = Number(req.params.id);
    if (!Number.isFinite(stockpileId) || stockpileId <= 0) {
      res.status(400).json({ error: 'ID de acopio inválido.' });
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

  // --------------------------------------------------------------------------
  // FLIGHT PHOTOGRAPHS ENDPOINTS (General & Per-Zone, stored in flight folder)
  // --------------------------------------------------------------------------
  app.get('/api/flights/photos', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const all = readFlightPhotosIndex();
    const photos =
      user.role === 'admin'
        ? all
        : all.filter(
            (p) =>
              p.clientFolder === user.clientFolder ||
              (user.clientId !== undefined && p.clientId === user.clientId) ||
              (user.clientCode && p.clientCode?.toLowerCase() === user.clientCode.toLowerCase())
          );

    res.json({ photos });
  });

  app.post(
    '/api/flights/:id/photo',
    requireAuth,
    requireAdmin,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: 'La fotografía supera el límite máximo permitido.',
              code: 'FILE_TOO_LARGE',
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir la fotografía (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando la fotografía.';
        res.status(500).json({ error: msg, code: 'UPLOAD_MIDDLEWARE_ERROR' });
      });
    },
    (req: Request, res: Response) => {
      const surveyId = Number(req.params.id);
      const uploadedFile = req.file;

      if (!Number.isFinite(surveyId) || surveyId <= 0) {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: 'ID de vuelo inválido.' });
        return;
      }

      if (!uploadedFile) {
        res.status(400).json({ error: 'Debes seleccionar una fotografía para subir.' });
        return;
      }

      try {
        const body = (req.body || {}) as Record<string, string | undefined>;
        const rawZoneId = body.zoneId !== undefined && body.zoneId !== '' ? Number(body.zoneId) : undefined;
        if (rawZoneId !== undefined && (!Number.isInteger(rawZoneId) || rawZoneId <= 0)) {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(400).json({ error: 'ID de zona inválido.' });
          return;
        }
        const zoneId = rawZoneId ?? null;

        const originalName = sanitizeFileName(uploadedFile.originalname || `vuelo_${surveyId}.jpg`);
        const rawExt = path.extname(originalName);
        const ext = rawExt.toLowerCase();

        if (!ALLOWED_PHOTO_EXTENSIONS.has(ext)) {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || 'desconocido'}" no admitido. Solo se permiten imágenes JPG, JPEG, PNG o WebP.`,
            code: 'FORBIDDEN_FILE_TYPE',
          });
          return;
        }

        const clientIdRaw = body.clientId ? Number(body.clientId) : undefined;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : undefined;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || 'Cliente General').trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );

        const rawFlightCode = body.flightCode?.trim() || `VUE-${surveyId}`;
        const rawFlightNotes = body.flightNotes?.trim() || 'Vuelo';
        const { flightSubFolder, flightDir } = ensureFlightSubDirectory(
          clientDir,
          rawFlightCode,
          rawFlightNotes
        );

        const photosDir = path.join(flightDir, 'imagenes_vuelo');
        if (!isPathInsideDir(photosDir, clientDir)) {
          throw new Error('Ruta de carpeta de fotografías del vuelo no válida.');
        }
        if (!fs.existsSync(photosDir)) {
          fs.mkdirSync(photosDir, { recursive: true });
        }

        const cleanFlightCode = sanitizeFileName(rawFlightCode)
          .replace(/\.(png|jpe?g|webp)$/i, '')
          .trim() || `vuelo_${surveyId}`;
        const zoneName = body.zoneName?.trim() || undefined;
        const zoneCode = body.zoneCode?.trim() || undefined;
        const cleanZonePart = sanitizeFileName(zoneCode || zoneName || (zoneId ? `zona_${zoneId}` : ''))
          .replace(/\.(png|jpe?g|webp)$/i, '')
          .trim();

        const safeBaseName = zoneId
          ? `${cleanFlightCode}_zona_${cleanZonePart || zoneId}`
          : `${cleanFlightCode}_vuelo`;
        const finalExt = rawExt || ext;

        const current = readFlightPhotosIndex();
        let renamedFileName = sanitizeFileName(`${safeBaseName}${finalExt}`);
        const hasCollisionWithOther = current.some(
          (p) =>
            !(p.surveyId === surveyId && (p.zoneId ?? null) === zoneId) &&
            p.clientFolder === clientFolder &&
            p.flightSubFolder === flightSubFolder &&
            (p.storedFileName || p.fileName).toLowerCase() === renamedFileName.toLowerCase()
        );
        if (hasCollisionWithOther) {
          renamedFileName = sanitizeFileName(
            zoneId ? `${safeBaseName}_${surveyId}_${zoneId}${finalExt}` : `${safeBaseName}_${surveyId}${finalExt}`
          );
        }

        const finalDestPath = path.join(photosDir, renamedFileName);
        if (!isPathInsideDir(finalDestPath, photosDir)) {
          throw new Error('Nombre de archivo de fotografía no válido.');
        }

        moveFileSafe(uploadedFile.path, finalDestPath);

        const prevIdx = current.findIndex(
          (p) => p.surveyId === surveyId && (p.zoneId ?? null) === zoneId
        );
        if (prevIdx >= 0) {
          const prevRecord = current[prevIdx];
          const prevPath = getFlightPhotoFilePath(prevRecord);
          if (prevPath !== finalDestPath && isPathInsideDir(prevPath, STORAGE_DIR) && fs.existsSync(prevPath)) {
            try {
              fs.unlinkSync(prevPath);
            } catch {
              // ignore old photo cleanup failure
            }
          }
          current.splice(prevIdx, 1);
        }

        const version = Date.now();
        const photoUrl = zoneId
          ? `/api/flights/${surveyId}/photo?zoneId=${zoneId}&v=${version}`
          : `/api/flights/${surveyId}/photo?v=${version}`;
        const relativePath = `storage/${clientFolder}/${flightSubFolder}/imagenes_vuelo/${renamedFileName}`;

        const record: ServerFlightPhotoRecord = {
          surveyId,
          zoneId,
          ...(zoneName ? { zoneName } : {}),
          ...(zoneCode ? { zoneCode } : {}),
          clientId,
          clientCode,
          clientName,
          clientFolder,
          flightSubFolder,
          fileName: renamedFileName,
          storedFileName: renamedFileName,
          photoUrl,
          relativePath,
          updatedAt: new Date().toISOString(),
        };

        current.unshift(record);
        writeFlightPhotosIndex(current);

        res.status(200).json({
          ok: true,
          photoUrl,
          fileName: renamedFileName,
          zoneId,
          record,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error guardando la fotografía del vuelo.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) {
          try {
            fs.unlinkSync(uploadedFile.path);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
    }
  );

  app.get('/api/flights/:id/photo', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const surveyId = Number(req.params.id);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: 'ID de vuelo inválido.' });
      return;
    }

    const rawZoneId = req.query.zoneId ? Number(req.query.zoneId) : undefined;
    if (req.query.zoneId !== undefined && (!Number.isInteger(rawZoneId) || (rawZoneId ?? 0) <= 0)) {
      res.status(400).json({ error: 'ID de zona inválido.' });
      return;
    }
    const zoneId = rawZoneId ?? null;

    const items = readFlightPhotosIndex();
    const item = items.find((p) => p.surveyId === surveyId && (p.zoneId ?? null) === zoneId);
    if (!item) {
      res.status(404).json({ error: 'No hay fotografía registrada para este vuelo o zona en el servidor.' });
      return;
    }

    if (user.role !== 'admin') {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== undefined && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: 'Acceso denegado: esta fotografía pertenece a otro cliente.',
          code: 'FORBIDDEN',
        });
        return;
      }
    }

    const filePath = getFlightPhotoFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'La fotografía física no se encontró en el servidor.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    if (req.query.download === '1') {
      res.download(filePath, item.fileName);
      return;
    }

    res.setHeader(
      'Cache-Control',
      req.query.v ? 'private, max-age=3600' : 'private, max-age=60, must-revalidate'
    );
    res.sendFile(filePath);
  });

  app.delete('/api/flights/:id/photo', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const surveyId = Number(req.params.id);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: 'ID de vuelo inválido.' });
      return;
    }

    const rawZoneQuery = typeof req.query.zoneId === 'string' ? req.query.zoneId : undefined;
    const deleteAllForFlight = rawZoneQuery === 'all';
    const zoneId =
      rawZoneQuery && !deleteAllForFlight ? Number(rawZoneQuery) : null;
    if (zoneId !== null && (!Number.isInteger(zoneId) || zoneId <= 0)) {
      res.status(400).json({ error: 'ID de zona inválido.' });
      return;
    }

    const items = readRawFlightPhotosIndex();
    const targets = items.filter((p) =>
      deleteAllForFlight
        ? p.surveyId === surveyId
        : p.surveyId === surveyId && (p.zoneId ?? null) === zoneId
    );
    if (targets.length === 0) {
      res.json({ deleted: false, surveyId, zoneId });
      return;
    }

    const remaining = items.filter((p) =>
      deleteAllForFlight
        ? p.surveyId !== surveyId
        : !(p.surveyId === surveyId && (p.zoneId ?? null) === zoneId)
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

  // --------------------------------------------------------------------------
  // ZONE PHOTO ENDPOINTS (Stored inside storage/<clientFolder>/imagenes_zonas/)
  // --------------------------------------------------------------------------

  app.get('/api/zones/photos', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const all = readZonePhotosIndex();
    const photos =
      user.role === 'admin'
        ? all
        : all.filter(
            (p) =>
              p.clientFolder === user.clientFolder ||
              (user.clientId !== undefined && p.clientId === user.clientId) ||
              (user.clientCode && p.clientCode?.toLowerCase() === user.clientCode.toLowerCase())
          );

    res.json({ photos });
  });

  app.post(
    '/api/zones/:id/photo',
    requireAuth,
    requireAdmin,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          if (err.code === 'LIMIT_FILE_SIZE') {
            res.status(413).json({
              error: 'La fotografía supera el límite máximo permitido.',
              code: 'FILE_TOO_LARGE',
            });
            return;
          }
          res.status(400).json({
            error: `Error al recibir la fotografía (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando la fotografía.';
        res.status(500).json({ error: msg, code: 'UPLOAD_MIDDLEWARE_ERROR' });
      });
    },
    (req: Request, res: Response) => {
      const zoneId = Number(req.params.id);
      const uploadedFile = req.file;

      if (!Number.isFinite(zoneId) || zoneId <= 0) {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: 'ID de zona inválido.' });
        return;
      }

      if (!uploadedFile) {
        res.status(400).json({ error: 'Debes seleccionar una fotografía para subir.' });
        return;
      }

      try {
        const body = (req.body || {}) as Record<string, string | undefined>;
        const originalName = sanitizeFileName(uploadedFile.originalname || `zona_${zoneId}.jpg`);
        const rawExt = path.extname(originalName);
        const ext = rawExt.toLowerCase();

        if (!ALLOWED_PHOTO_EXTENSIONS.has(ext)) {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || 'desconocido'}" no admitido. Solo se permiten imágenes JPG, JPEG, PNG o WebP.`,
            code: 'FORBIDDEN_FILE_TYPE',
          });
          return;
        }

        const quarryIdRaw = body.quarryId ? Number(body.quarryId) : undefined;
        const quarryId = quarryIdRaw && Number.isFinite(quarryIdRaw) ? quarryIdRaw : undefined;
        const clientIdRaw = body.clientId ? Number(body.clientId) : undefined;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : undefined;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || 'Cliente General').trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );

        const photosDir = path.join(clientDir, 'imagenes_zonas');
        if (!isPathInsideDir(photosDir, clientDir)) {
          throw new Error('Ruta de carpeta de fotografías de zona no válida.');
        }
        if (!fs.existsSync(photosDir)) {
          fs.mkdirSync(photosDir, { recursive: true });
        }

        const zoneName = body.zoneName?.trim() || undefined;
        const zoneCode = body.zoneCode?.trim() || undefined;
        const cleanZoneCode = sanitizeFileName(zoneCode || `ZON-${zoneId}`)
          .replace(/\.(png|jpe?g|webp)$/i, '')
          .trim();
        const cleanZoneName = sanitizeFileName(zoneName || '')
          .replace(/\.(png|jpe?g|webp)$/i, '')
          .trim();
        const safeBaseName = cleanZoneName ? `${cleanZoneCode}_${cleanZoneName}` : cleanZoneCode;
        const finalExt = rawExt || ext;

        const current = readZonePhotosIndex();
        let renamedFileName = sanitizeFileName(`${safeBaseName}${finalExt}`);
        const hasCollisionWithOther = current.some(
          (p) =>
            p.zoneId !== zoneId &&
            p.clientFolder === clientFolder &&
            (p.storedFileName || p.fileName).toLowerCase() === renamedFileName.toLowerCase()
        );
        if (hasCollisionWithOther) {
          renamedFileName = sanitizeFileName(`${safeBaseName}_${zoneId}${finalExt}`);
        }

        const finalDestPath = path.join(photosDir, renamedFileName);
        if (!isPathInsideDir(finalDestPath, photosDir)) {
          throw new Error('Nombre de archivo de fotografía de zona no válido.');
        }

        moveFileSafe(uploadedFile.path, finalDestPath);

        const prevIdx = current.findIndex((p) => p.zoneId === zoneId);
        if (prevIdx >= 0) {
          const prevRecord = current[prevIdx];
          const prevPath = getZonePhotoFilePath(prevRecord);
          if (prevPath !== finalDestPath && isPathInsideDir(prevPath, STORAGE_DIR) && fs.existsSync(prevPath)) {
            try {
              fs.unlinkSync(prevPath);
            } catch {
              // ignore old photo cleanup failure
            }
          }
          current.splice(prevIdx, 1);
        }

        const version = Date.now();
        const photoUrl = `/api/zones/${zoneId}/photo?v=${version}`;
        const relativePath = `storage/${clientFolder}/imagenes_zonas/${renamedFileName}`;

        const record: ServerZonePhotoRecord = {
          zoneId,
          ...(quarryId !== undefined ? { quarryId } : {}),
          ...(clientId !== undefined ? { clientId } : {}),
          clientCode,
          clientName,
          clientFolder,
          ...(zoneName ? { zoneName } : {}),
          ...(zoneCode ? { zoneCode } : {}),
          fileName: renamedFileName,
          storedFileName: renamedFileName,
          photoUrl,
          relativePath,
          updatedAt: new Date().toISOString(),
        };

        current.unshift(record);
        writeZonePhotosIndex(current);

        res.status(200).json({
          ok: true,
          photoUrl,
          fileName: renamedFileName,
          zoneId,
          record,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error guardando la fotografía de la zona.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) {
          try {
            fs.unlinkSync(uploadedFile.path);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
    }
  );

  app.get('/api/zones/:id/photo', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const zoneId = Number(req.params.id);
    if (!Number.isFinite(zoneId) || zoneId <= 0) {
      res.status(400).json({ error: 'ID de zona inválido.' });
      return;
    }

    const items = readZonePhotosIndex();
    const item = items.find((p) => p.zoneId === zoneId);
    if (!item) {
      res.status(404).json({ error: 'No hay fotografía registrada para esta zona en el servidor.' });
      return;
    }

    if (user.role !== 'admin') {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== undefined && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: 'Acceso denegado: esta fotografía pertenece a otro cliente.',
          code: 'FORBIDDEN',
        });
        return;
      }
    }

    const filePath = getZonePhotoFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'La fotografía física de la zona no se encontró en el servidor.' });
      return;
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");

    if (req.query.download === '1') {
      res.download(filePath, item.fileName);
      return;
    }

    res.setHeader(
      'Cache-Control',
      req.query.v ? 'private, max-age=3600' : 'private, max-age=60, must-revalidate'
    );
    res.sendFile(filePath);
  });

  app.delete('/api/zones/:id/photo', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const zoneId = Number(req.params.id);
    if (!Number.isFinite(zoneId) || zoneId <= 0) {
      res.status(400).json({ error: 'ID de zona inválido.' });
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
        removeDirIfEmptySafe(path.join(STORAGE_DIR, target.clientFolder, 'imagenes_zonas'));
      }
    }

    res.json({ deleted: true, zoneId });
  });

  // --------------------------------------------------------------------------
  // 3DSURVEY MEASUREMENTS PDF EXTRACTION ENDPOINT (Admin Only)
  // --------------------------------------------------------------------------
  app.post(
    '/api/stockpiles/parse-pdf',
    requireAuth,
    requireAdmin,
    upload.single('file'),
    async (req: Request, res: Response) => {
      const uploadedPath = req.file?.path;
      try {
        if (!req.file || !uploadedPath) {
          res.status(400).json({ error: 'Debes adjuntar un archivo PDF válido.' });
          return;
        }
        const originalName = req.file.originalname || 'mediciones.pdf';
        if (!originalName.toLowerCase().endsWith('.pdf')) {
          res.status(400).json({ error: 'El archivo seleccionado debe tener extensión .pdf.' });
          return;
        }

        const pdfBuffer = fs.readFileSync(uploadedPath);
        const pdfjsLib = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(pdfBuffer),
          disableFontFace: true,
          verbosity: 0,
        });
        const doc = await loadingTask.promise;

        const allLines: string[] = [];
        for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
          const page = await doc.getPage(pageNum);
          const textContent = await page.getTextContent();
          allLines.push(...groupPdfTextItemsIntoLines(textContent.items));
        }

        const parsed = parse3DsurveyMeasurementsLines(allLines, originalName);
        if (parsed.items.length === 0) {
          res.status(422).json({
            error:
              'No se detectaron bloques de volumen de acopios en el PDF (formato esperado: informe de mediciones 3Dsurvey con Nombre, Relleno, Desmonte, Neto, Área 2D).',
          });
          return;
        }

        res.json({
          ok: true,
          fileName: originalName,
          pageCount: doc.numPages,
          ...parsed,
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error al procesar el archivo PDF.';
        res.status(500).json({ error: msg });
      } finally {
        if (uploadedPath) {
          unlinkFileSafe(uploadedPath);
        }
      }
    }
  );

  // --------------------------------------------------------------------------
  // FLIGHT 3D DXF OVERLAY ENDPOINTS (Admin upload/assign/delete; Client view/download)
  // --------------------------------------------------------------------------

  app.get('/api/flights/dxf-overlays', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const all = readFlightDxfIndex();
    const overlays =
      user.role === 'admin'
        ? all
        : all.filter(
            (o) =>
              o.clientFolder === user.clientFolder ||
              (user.clientId !== undefined && o.clientId === user.clientId) ||
              (user.clientCode && o.clientCode?.toLowerCase() === user.clientCode.toLowerCase())
          );

    res.json({ overlays });
  });

  app.post(
    '/api/flights/:surveyId/dxf',
    requireAuth,
    requireAdmin,
    (req: Request, res: Response, next: NextFunction) => {
      upload.single('file')(req, res, (err: unknown) => {
        if (!err) {
          next();
          return;
        }
        if (err instanceof multer.MulterError) {
          res.status(400).json({
            error: `Error al recibir el archivo DXF (${err.code}): ${err.message}`,
            code: err.code,
          });
          return;
        }
        const msg = err instanceof Error ? err.message : 'Error procesando el archivo DXF.';
        res.status(500).json({ error: msg, code: 'UPLOAD_MIDDLEWARE_ERROR' });
      });
    },
    (req: Request, res: Response) => {
      const surveyId = Number(req.params.surveyId);
      const uploadedFile = req.file;

      if (!Number.isFinite(surveyId) || surveyId <= 0) {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
        res.status(400).json({ error: 'ID de vuelo inválido.' });
        return;
      }

      if (!uploadedFile) {
        res.status(400).json({ error: 'Debes seleccionar un archivo .DXF para subir.' });
        return;
      }

      try {
        const body = (req.body || {}) as Record<string, string | undefined>;
        const originalName = sanitizeFileName(uploadedFile.originalname || `vuelo_${surveyId}.dxf`);
        const ext = path.extname(originalName).toLowerCase();
        if (ext !== '.dxf') {
          if (fs.existsSync(uploadedFile.path)) fs.unlinkSync(uploadedFile.path);
          res.status(400).json({
            error: `Formato "${ext || 'desconocido'}" no admitido. Sube un archivo CAD ASCII en formato .DXF.`,
            code: 'FORBIDDEN_FILE_TYPE',
          });
          return;
        }

        const dxfText = fs.readFileSync(uploadedFile.path, 'utf-8');
        const parsed = parseDxfOverlayText(dxfText);

        let flightStockpiles: Array<Pick<Stockpile, 'id' | 'code' | 'name' | 'material'>> = [];
        if (body.stockpilesJson) {
          try {
            const arr = JSON.parse(body.stockpilesJson);
            if (Array.isArray(arr)) flightStockpiles = arr;
          } catch {
            // ignore malformed hint json
          }
        }

        const current = readRawFlightDxfIndex();
        const prevIdx = current.findIndex((o) => o.surveyId === surveyId);
        const prevOverlay = prevIdx >= 0 ? current[prevIdx] : null;

        // Preserve previous manual color/stockpile assignments if polygon label or index matches
        let polygons = parsed.polygons.map((poly, idx) => {
          if (!prevOverlay) return poly;
          const prevMatch =
            prevOverlay.polygons.find(
              (pp) =>
                pp.label.trim().toLowerCase() === poly.label.trim().toLowerCase() ||
                pp.index === idx + 1
            ) || null;
          if (!prevMatch) return poly;
          return {
            ...poly,
            color: prevMatch.color || poly.color,
            stockpileId: prevMatch.stockpileId ?? null,
            visible: prevMatch.visible !== false,
          };
        });

        polygons = autoMatchDxfPolygonsToStockpiles(polygons, flightStockpiles);

        const clientIdRaw = body.clientId ? Number(body.clientId) : undefined;
        const clientId = clientIdRaw && Number.isFinite(clientIdRaw) ? clientIdRaw : undefined;
        const quarryIdRaw = body.quarryId ? Number(body.quarryId) : undefined;
        const quarryId = quarryIdRaw && Number.isFinite(quarryIdRaw) ? quarryIdRaw : undefined;
        const clientCode = sanitizeClientCode(body.clientCode);
        const clientName = (body.clientName || 'Cliente General').trim();
        const { clientFolder, clientDir } = ensureClientDirectoryOnDisk(
          clientCode,
          clientName,
          body.clientFolder
        );

        const rawFlightCode = body.flightCode?.trim() || `VUE-${surveyId}`;
        const rawFlightNotes = body.flightNotes?.trim() || 'Vuelo';
        const { flightSubFolder, flightDir } = ensureFlightSubDirectory(
          clientDir,
          rawFlightCode,
          rawFlightNotes
        );

        const dxfDir = path.join(flightDir, 'dxf_acopios');
        if (!isPathInsideDir(dxfDir, clientDir)) {
          throw new Error('Ruta de carpeta DXF no válida.');
        }
        if (!fs.existsSync(dxfDir)) {
          fs.mkdirSync(dxfDir, { recursive: true });
        }

        const storedFileName = sanitizeFileName(originalName);
        const finalDestPath = path.join(dxfDir, storedFileName);
        if (!isPathInsideDir(finalDestPath, dxfDir)) {
          throw new Error('Nombre de archivo DXF no válido.');
        }

        const fileSizeStr = formatFileSize(uploadedFile.size);
        moveFileSafe(uploadedFile.path, finalDestPath);

        if (prevOverlay) {
          for (const oldPath of getAllFlightDxfCandidatePaths(prevOverlay)) {
            if (path.resolve(oldPath) !== path.resolve(finalDestPath)) {
              unlinkFileSafe(oldPath);
            }
          }
          current.splice(prevIdx, 1);
        }

        const nowIso = new Date().toISOString();
        const record: FlightDxfOverlay = {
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
          updatedAt: nowIso,
        };

        current.unshift(record);
        writeFlightDxfIndex(current);

        res.status(200).json({ ok: true, overlay: record });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Error procesando el archivo DXF 3D.';
        res.status(400).json({ error: msg });
      } finally {
        if (uploadedFile && fs.existsSync(uploadedFile.path)) {
          try {
            fs.unlinkSync(uploadedFile.path);
          } catch {
            // ignore temp cleanup failure
          }
        }
      }
    }
  );

  app.put('/api/flights/:surveyId/dxf/assignments', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const surveyId = Number(req.params.surveyId);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: 'ID de vuelo inválido.' });
      return;
    }

    const bodyPolygons = req.body?.polygons;
    if (!Array.isArray(bodyPolygons)) {
      res.status(400).json({ error: 'Formato de asignaciones DXF inválido.' });
      return;
    }

    const items = readRawFlightDxfIndex();
    const idx = items.findIndex((o) => o.surveyId === surveyId);
    if (idx < 0) {
      res.status(404).json({ error: 'No existe un archivo DXF cargado para este vuelo.' });
      return;
    }

    const patchById = new Map<
      string,
      { color?: string; stockpileId?: number | null; label?: string; visible?: boolean }
    >();
    for (const item of bodyPolygons) {
      if (item && typeof item.id === 'string') {
        patchById.set(item.id, item);
      }
    }

    const current = items[idx];
    const updatedOverlay: FlightDxfOverlay = {
      ...current,
      updatedAt: new Date().toISOString(),
      polygons: current.polygons.map((poly) => {
        const patch = patchById.get(poly.id);
        if (!patch) return poly;
        const cleanColor =
          typeof patch.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(patch.color.trim())
            ? patch.color.trim()
            : poly.color;
        const cleanStockpileId =
          patch.stockpileId === null || patch.stockpileId === undefined || patch.stockpileId === 0
            ? null
            : Number.isFinite(Number(patch.stockpileId))
              ? Number(patch.stockpileId)
              : poly.stockpileId ?? null;
        return {
          ...poly,
          color: cleanColor,
          stockpileId: cleanStockpileId,
          label:
            typeof patch.label === 'string' && patch.label.trim()
              ? patch.label.trim().slice(0, 64)
              : poly.label,
          visible: patch.visible !== undefined ? Boolean(patch.visible) : poly.visible !== false,
        };
      }),
    };

    items[idx] = updatedOverlay;
    writeFlightDxfIndex(items);
    res.json({ ok: true, overlay: updatedOverlay });
  });

  app.get('/api/flights/:surveyId/dxf/download', requireAuth, (req: Request, res: Response) => {
    const user = (req as unknown as { authUser: AuthTokenPayload }).authUser;
    const surveyId = Number(req.params.surveyId);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: 'ID de vuelo inválido.' });
      return;
    }

    const items = readFlightDxfIndex();
    const item = items.find((o) => o.surveyId === surveyId);
    if (!item) {
      res.status(404).json({ error: 'Este vuelo no tiene archivo DXF cargado en el servidor.' });
      return;
    }

    if (user.role !== 'admin') {
      const sameFolder = Boolean(user.clientFolder && item.clientFolder === user.clientFolder);
      const sameId = user.clientId !== undefined && item.clientId === user.clientId;
      const sameCode = Boolean(user.clientCode && item.clientCode?.toLowerCase() === user.clientCode.toLowerCase());
      if (!sameFolder && !sameId && !sameCode) {
        res.status(403).json({
          error: 'Acceso denegado: este archivo DXF pertenece a otro cliente.',
          code: 'FORBIDDEN',
        });
        return;
      }
    }

    const filePath = getFlightDxfFilePath(item);
    if (!isPathInsideDir(filePath, STORAGE_DIR) || !fs.existsSync(filePath)) {
      res.status(404).json({ error: 'El archivo DXF físico no se encontró en el servidor.' });
      return;
    }

    res.download(filePath, item.fileName);
  });

  app.delete('/api/flights/:surveyId/dxf', requireAuth, requireAdmin, (req: Request, res: Response) => {
    const surveyId = Number(req.params.surveyId);
    if (!Number.isFinite(surveyId) || surveyId <= 0) {
      res.status(400).json({ error: 'ID de vuelo inválido.' });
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

  // --------------------------------------------------------------------------
  // CASCADING STORAGE CLEANUP ENDPOINT (Admin Only)
  // Deletes files, index records, and directories for deleted clients/quarries/zones/flights
  // --------------------------------------------------------------------------
  app.post('/api/storage/cleanup-scope', requireAuth, requireAdmin, (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        scope?: 'client' | 'quarry' | 'zone' | 'flight';
        clientId?: number;
        clientCode?: string;
        clientName?: string;
        clientFolder?: string;
        altClientFolder?: string;
        quarryIds?: number[];
        zoneIds?: number[];
        surveyIds?: number[];
        stockpileIds?: number[];
        flights?: Array<{
          surveyId?: number;
          flightCode?: string;
          flightNotes?: string;
          clientCode?: string;
          clientName?: string;
          clientFolder?: string;
          altClientFolder?: string;
        }>;
      };

      const scope = body.scope;
      if (!scope || !['client', 'quarry', 'zone', 'flight'].includes(scope)) {
        res.status(400).json({ error: 'Ámbito de limpieza no válido.' });
        return;
      }

      const clientId =
        body.clientId !== undefined && Number.isFinite(Number(body.clientId))
          ? Number(body.clientId)
          : undefined;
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

      const clientFolderSet = new Set<string>();
      const addClientFolderCandidate = (raw?: string) => {
        if (raw && raw.trim()) {
          clientFolderSet.add(sanitizeFolderSegment(raw.trim()));
        }
      };
      addClientFolderCandidate(body.clientFolder);
      addClientFolderCandidate(body.altClientFolder);
      if (body.clientCode || body.clientName) {
        clientFolderSet.add(buildClientFolderName(body.clientCode, body.clientName));
      }

      const flightDirTargets = new Map<string, { clientFolder: string; flightSubFolder: string }>();
      const addFlightTarget = (cf?: string, ff?: string) => {
        if (!cf || !ff) return;
        const cleanCf = sanitizeFolderSegment(cf);
        const cleanFf = sanitizeFlightSubFolderSegment(ff);
        flightDirTargets.set(`${cleanCf}::${cleanFf}`, {
          clientFolder: cleanCf,
          flightSubFolder: cleanFf,
        });
      };

      const inputFlights = Array.isArray(body.flights) ? body.flights : [];
      for (const f of inputFlights) {
        if (f.surveyId !== undefined && Number.isFinite(Number(f.surveyId))) {
          surveyIdSet.add(Number(f.surveyId));
        }
        const localCfCandidates = new Set<string>();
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

      const normalizedClientCode = body.clientCode ? sanitizeClientCode(body.clientCode) : '';
      const normalizedClientName = (body.clientName || '').trim().toLowerCase();

      // 1. Clean deliverables index + files
      const allDeliverables = readRawDeliverablesIndex();
      const removedDeliverables: ServerDeliverableRecord[] = [];
      const remainingDeliverables: ServerDeliverableRecord[] = [];

      for (const d of allDeliverables) {
        let shouldDelete = false;
        if (scope === 'client') {
          shouldDelete =
            (d.quarryId !== undefined && quarryIdSet.has(Number(d.quarryId))) ||
            (d.surveyId !== undefined && surveyIdSet.has(Number(d.surveyId))) ||
            Boolean(d.clientFolder && clientFolderSet.has(d.clientFolder)) ||
            Boolean(
              normalizedClientCode &&
                d.clientCode?.toLowerCase() === normalizedClientCode &&
                (!normalizedClientName || (d.clientName || '').trim().toLowerCase() === normalizedClientName)
            );
        } else if (scope === 'quarry') {
          shouldDelete =
            (d.quarryId !== undefined && quarryIdSet.has(Number(d.quarryId))) ||
            (d.surveyId !== undefined && surveyIdSet.has(Number(d.surveyId)));
        } else {
          shouldDelete =
            (d.surveyId !== undefined && surveyIdSet.has(Number(d.surveyId))) ||
            (d.surveyId === undefined &&
              Boolean(d.clientFolder && d.flightSubFolder) &&
              flightDirTargets.has(`${d.clientFolder}::${d.flightSubFolder}`));
        }

        if (shouldDelete) {
          removedDeliverables.push(d);
          if (d.clientFolder && d.flightSubFolder) {
            addFlightTarget(d.clientFolder, d.flightSubFolder);
          }
          if (scope === 'client' && d.clientFolder) {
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
          (rem) =>
            rem.clientFolder === d.clientFolder &&
            rem.flightSubFolder === d.flightSubFolder &&
            (rem.storedFileName || rem.fileName) === (d.storedFileName || d.fileName)
        );
        if (!stillReferenced) {
          for (const candidatePath of getAllDeliverableCandidatePaths(d)) {
            if (unlinkFileSafe(candidatePath)) deletedFilesCount++;
          }
        }
      }

      // 2. Clean stockpile photos index + files
      const allPhotos = readRawStockpilePhotosIndex();
      const removedPhotos: ServerStockpilePhotoRecord[] = [];
      const remainingPhotos: ServerStockpilePhotoRecord[] = [];

      for (const p of allPhotos) {
        let shouldDelete = false;
        if (scope === 'client') {
          shouldDelete =
            (clientId !== undefined && p.clientId === clientId) ||
            (p.surveyId !== undefined && surveyIdSet.has(Number(p.surveyId))) ||
            stockpileIdSet.has(Number(p.stockpileId)) ||
            Boolean(p.clientFolder && clientFolderSet.has(p.clientFolder)) ||
            Boolean(
              normalizedClientCode &&
                p.clientCode?.toLowerCase() === normalizedClientCode &&
                (!normalizedClientName || !p.clientName || p.clientName.trim().toLowerCase() === normalizedClientName)
            );
        } else {
          shouldDelete =
            (p.surveyId !== undefined && surveyIdSet.has(Number(p.surveyId))) ||
            stockpileIdSet.has(Number(p.stockpileId));
        }

        if (shouldDelete) {
          removedPhotos.push(p);
          if (p.clientFolder && p.flightSubFolder) {
            addFlightTarget(p.clientFolder, p.flightSubFolder);
          }
          if (scope === 'client' && p.clientFolder) {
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

      // 2b. Clean flight 3D DXF overlays index + files
      const allDxfOverlays = readRawFlightDxfIndex();
      const removedDxfs: FlightDxfOverlay[] = [];
      const remainingDxfs: FlightDxfOverlay[] = [];

      for (const o of allDxfOverlays) {
        let shouldDelete = false;
        if (scope === 'client') {
          shouldDelete =
            (clientId !== undefined && o.clientId === clientId) ||
            (o.quarryId !== undefined && quarryIdSet.has(Number(o.quarryId))) ||
            surveyIdSet.has(Number(o.surveyId)) ||
            Boolean(o.clientFolder && clientFolderSet.has(o.clientFolder)) ||
            Boolean(
              normalizedClientCode &&
                o.clientCode?.toLowerCase() === normalizedClientCode &&
                (!normalizedClientName || !o.clientName || o.clientName.trim().toLowerCase() === normalizedClientName)
            );
        } else if (scope === 'quarry') {
          shouldDelete =
            (o.quarryId !== undefined && quarryIdSet.has(Number(o.quarryId))) ||
            surveyIdSet.has(Number(o.surveyId));
        } else {
          shouldDelete =
            surveyIdSet.has(Number(o.surveyId)) ||
            Boolean(
              o.clientFolder &&
                o.flightSubFolder &&
                flightDirTargets.has(`${o.clientFolder}::${o.flightSubFolder}`)
            );
        }

        if (shouldDelete) {
          removedDxfs.push(o);
          if (o.clientFolder && o.flightSubFolder) {
            addFlightTarget(o.clientFolder, o.flightSubFolder);
          }
          if (scope === 'client' && o.clientFolder) {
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

      // 2c. Clean flight photos index + files
      const allFlightPhotos = readRawFlightPhotosIndex();
      const removedFlightPhotos: ServerFlightPhotoRecord[] = [];
      const remainingFlightPhotos: ServerFlightPhotoRecord[] = [];

      for (const fp of allFlightPhotos) {
        let shouldDelete = false;
        if (scope === 'client') {
          shouldDelete =
            (clientId !== undefined && fp.clientId === clientId) ||
            surveyIdSet.has(Number(fp.surveyId)) ||
            Boolean(fp.clientFolder && clientFolderSet.has(fp.clientFolder)) ||
            Boolean(
              normalizedClientCode &&
                fp.clientCode?.toLowerCase() === normalizedClientCode &&
                (!normalizedClientName || !fp.clientName || fp.clientName.trim().toLowerCase() === normalizedClientName)
            );
        } else {
          shouldDelete =
            surveyIdSet.has(Number(fp.surveyId)) ||
            (fp.zoneId !== undefined && fp.zoneId !== null && zoneIdSet.has(Number(fp.zoneId)));
        }

        if (shouldDelete) {
          removedFlightPhotos.push(fp);
          if (fp.clientFolder && fp.flightSubFolder) {
            addFlightTarget(fp.clientFolder, fp.flightSubFolder);
          }
          if (scope === 'client' && fp.clientFolder) {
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

      // 2d. Clean zone photos index + files
      const allZonePhotos = readRawZonePhotosIndex();
      const removedZonePhotos: ServerZonePhotoRecord[] = [];
      const remainingZonePhotos: ServerZonePhotoRecord[] = [];

      for (const zp of allZonePhotos) {
        let shouldDelete = false;
        if (scope === 'client') {
          shouldDelete =
            (clientId !== undefined && zp.clientId === clientId) ||
            (zp.quarryId !== undefined && quarryIdSet.has(Number(zp.quarryId))) ||
            zoneIdSet.has(Number(zp.zoneId)) ||
            Boolean(zp.clientFolder && clientFolderSet.has(zp.clientFolder)) ||
            Boolean(
              normalizedClientCode &&
                zp.clientCode?.toLowerCase() === normalizedClientCode &&
                (!normalizedClientName || !zp.clientName || zp.clientName.trim().toLowerCase() === normalizedClientName)
            );
        } else if (scope === 'quarry') {
          shouldDelete =
            (zp.quarryId !== undefined && quarryIdSet.has(Number(zp.quarryId))) ||
            zoneIdSet.has(Number(zp.zoneId));
        } else if (scope === 'zone') {
          shouldDelete = zoneIdSet.has(Number(zp.zoneId));
        }

        if (shouldDelete) {
          removedZonePhotos.push(zp);
          if (scope === 'client' && zp.clientFolder) {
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
          removeDirIfEmptySafe(path.join(STORAGE_DIR, zp.clientFolder, 'imagenes_zonas'));
        }
      }

      // 3. Remove directories corresponding to the deleted scope
      let deletedDirsCount = 0;
      if (scope === 'client') {
        for (const cf of clientFolderSet) {
          if (removeDirRecursiveSafe(path.join(STORAGE_DIR, cf))) deletedDirsCount++;
          if (removeDirRecursiveSafe(path.join(STORAGE_DIR, 'vuelos', cf))) deletedDirsCount++;
        }
        removeDirIfEmptySafe(path.join(STORAGE_DIR, 'vuelos'));
      } else {
        for (const target of flightDirTargets.values()) {
          const sharedByRemainingDeliverable = remainingDeliverables.some(
            (rem) =>
              rem.clientFolder === target.clientFolder &&
              rem.flightSubFolder === target.flightSubFolder
          );
          const sharedByRemainingPhoto = remainingPhotos.some(
            (rem) =>
              rem.clientFolder === target.clientFolder &&
              rem.flightSubFolder === target.flightSubFolder
          );
          const sharedByRemainingFlightPhoto = remainingFlightPhotos.some(
            (rem) =>
              rem.clientFolder === target.clientFolder &&
              rem.flightSubFolder === target.flightSubFolder
          );
          const sharedByRemainingDxf = remainingDxfs.some(
            (rem) =>
              rem.clientFolder === target.clientFolder &&
              rem.flightSubFolder === target.flightSubFolder
          );

          if (
            !sharedByRemainingDeliverable &&
            !sharedByRemainingPhoto &&
            !sharedByRemainingFlightPhoto &&
            !sharedByRemainingDxf
          ) {
            if (removeDirRecursiveSafe(path.join(STORAGE_DIR, target.clientFolder, target.flightSubFolder))) {
              deletedDirsCount++;
            }
            if (removeDirRecursiveSafe(path.join(STORAGE_DIR, 'vuelos', target.clientFolder, target.flightSubFolder))) {
              deletedDirsCount++;
            }
            pruneEmptySubdirsUpTo(path.join(STORAGE_DIR, 'vuelos', target.clientFolder), STORAGE_DIR);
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
        deletedDirsCount,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Error limpiando archivos y directorios.';
      res.status(500).json({ error: msg });
    }
  });

  // Full client backup download (Admin only: exports 1 or multiple clients' JSON records + physical files as a dated ZIP archive)
  interface BackupDiskFile {
    resolvedPath: string;
    zipPath: string;
    category: string;
    sizeBytes: number;
    originalName?: string;
  }

  interface BackupMissingFile {
    category: string;
    reference: string;
    expectedPaths: string[];
  }

  interface CollectedClientBackupBundle {
    client: StoredClient;
    clientSlug: string;
    clientFolderSet: Set<string>;
    clientUsers: Array<Omit<StoredUser, 'password' | 'passwordHash'>>;
    clientQuarries: Quarry[];
    clientZones: Zone[];
    clientSurveys: Survey[];
    clientStockpiles: Stockpile[];
    clientMaterialsPayload: {
      clientId: number;
      usesCustomCatalog: boolean;
      customMaterials: ReturnType<typeof readMaterialsStore>['byClient'][string] | null;
      defaultMaterialsFallback: ReturnType<typeof readMaterialsStore>['defaultList'] | null;
    };
    clientDeliverables: ServerDeliverableRecord[];
    clientStockpilePhotos: ServerStockpilePhotoRecord[];
    clientFlightPhotos: ServerFlightPhotoRecord[];
    clientZonePhotos: ServerZonePhotoRecord[];
    clientFlightDxfs: FlightDxfOverlay[];
    filesToInclude: BackupDiskFile[];
    missingFiles: BackupMissingFile[];
    totalFilesBytes: number;
  }

  interface BackupSharedStores {
    users: StoredUser[];
    portalData: ReturnType<typeof readPortalData>;
    materialsStore: ReturnType<typeof readMaterialsStore>;
    deliverablesIndex: ServerDeliverableRecord[];
    stockpilePhotosIndex: ServerStockpilePhotoRecord[];
    flightPhotosIndex: ServerFlightPhotoRecord[];
    zonePhotosIndex: ServerZonePhotoRecord[];
    flightDxfIndex: FlightDxfOverlay[];
  }

  const loadBackupSharedStores = (): BackupSharedStores => ({
    users: readUsers(),
    portalData: readPortalData(),
    materialsStore: readMaterialsStore(),
    deliverablesIndex: readRawDeliverablesIndex(),
    stockpilePhotosIndex: readRawStockpilePhotosIndex(),
    flightPhotosIndex: readRawFlightPhotosIndex(),
    zonePhotosIndex: readRawZonePhotosIndex(),
    flightDxfIndex: readRawFlightDxfIndex(),
  });

  const collectClientBackupBundle = (
    rawClient: StoredClient,
    stores: BackupSharedStores,
    zipPrefix = ''
  ): CollectedClientBackupBundle => {
    const client = resolveClientsWithDiskLogos([rawClient])[0] || rawClient;
    const clientId = client.id;
    const clientSlug = buildClientFolderName(client.code, client.name);
    const normalizedPrefix = zipPrefix ? `${zipPrefix.replace(/^\/+|\/+$/g, '')}/` : '';

    // 1. Collect all structured records scoped exclusively to this client (strip credentials)
    const clientUsers = stores.users
      .filter((u) => u.clientId === clientId)
      .map((u) => {
        const { password: _p, passwordHash: _h, ...safeUser } = u;
        return safeUser;
      });

    const clientQuarries = stores.portalData.quarries.filter((q) => q.clientId === clientId);
    const quarryIdSet = new Set(clientQuarries.map((q) => Number(q.id)).filter(Number.isFinite));

    const clientZones = stores.portalData.zones.filter((z) => quarryIdSet.has(Number(z.quarryId)));
    const zoneIdSet = new Set(clientZones.map((z) => Number(z.id)).filter(Number.isFinite));

    const clientSurveys = stores.portalData.surveys.filter((s) =>
      surveyIntersectsZones(s, zoneIdSet)
    );
    const surveyIdSet = new Set(clientSurveys.map((s) => Number(s.id)).filter(Number.isFinite));

    const clientStockpiles = stores.portalData.stockpiles.filter((st) =>
      surveyIdSet.has(Number(st.surveyId))
    );
    const stockpileIdSet = new Set(
      clientStockpiles.map((st) => Number(st.id)).filter(Number.isFinite)
    );

    const clientCustomMaterials = stores.materialsStore.byClient[String(clientId)] ?? null;
    const clientMaterialsPayload = {
      clientId,
      usesCustomCatalog: clientCustomMaterials !== null,
      customMaterials: clientCustomMaterials,
      defaultMaterialsFallback:
        clientCustomMaterials === null ? stores.materialsStore.defaultList : null,
    };

    // 2. Collect storage folder candidates & index records belonging to this client
    const clientFolderSet = new Set<string>();
    clientFolderSet.add(clientSlug);
    const hasExplicitCode = Boolean(client.code && client.code.trim());
    const normalizedClientCode = hasExplicitCode ? sanitizeClientCode(client.code) : '';
    const normalizedClientName = (client.name || '').trim().toLowerCase();

    const clientDeliverables = stores.deliverablesIndex.filter((d) => {
      const matched =
        (d.quarryId !== undefined && quarryIdSet.has(Number(d.quarryId))) ||
        (d.surveyId !== undefined && surveyIdSet.has(Number(d.surveyId))) ||
        Boolean(d.clientFolder && clientFolderSet.has(sanitizeFolderSegment(d.clientFolder))) ||
        Boolean(
          normalizedClientCode &&
            d.clientCode?.toLowerCase() === normalizedClientCode &&
            (!normalizedClientName ||
              (d.clientName || '').trim().toLowerCase() === normalizedClientName)
        );
      if (matched && d.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(d.clientFolder));
      }
      return matched;
    });

    const clientStockpilePhotos = stores.stockpilePhotosIndex.filter((p) => {
      const matched =
        p.clientId === clientId ||
        (p.surveyId !== undefined && surveyIdSet.has(Number(p.surveyId))) ||
        stockpileIdSet.has(Number(p.stockpileId)) ||
        Boolean(p.clientFolder && clientFolderSet.has(sanitizeFolderSegment(p.clientFolder))) ||
        Boolean(
          normalizedClientCode &&
            p.clientCode?.toLowerCase() === normalizedClientCode &&
            (!normalizedClientName ||
              !p.clientName ||
              p.clientName.trim().toLowerCase() === normalizedClientName)
        );
      if (matched && p.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(p.clientFolder));
      }
      return matched;
    });

    const clientFlightPhotos = stores.flightPhotosIndex.filter((fp) => {
      const matched =
        fp.clientId === clientId ||
        surveyIdSet.has(Number(fp.surveyId)) ||
        Boolean(fp.clientFolder && clientFolderSet.has(sanitizeFolderSegment(fp.clientFolder))) ||
        Boolean(
          normalizedClientCode &&
            fp.clientCode?.toLowerCase() === normalizedClientCode &&
            (!normalizedClientName ||
              !fp.clientName ||
              fp.clientName.trim().toLowerCase() === normalizedClientName)
        );
      if (matched && fp.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(fp.clientFolder));
      }
      return matched;
    });

    const clientZonePhotos = stores.zonePhotosIndex.filter((zp) => {
      const matched =
        zp.clientId === clientId ||
        (zp.quarryId !== undefined && quarryIdSet.has(Number(zp.quarryId))) ||
        zoneIdSet.has(Number(zp.zoneId)) ||
        Boolean(zp.clientFolder && clientFolderSet.has(sanitizeFolderSegment(zp.clientFolder))) ||
        Boolean(
          normalizedClientCode &&
            zp.clientCode?.toLowerCase() === normalizedClientCode &&
            (!normalizedClientName ||
              !zp.clientName ||
              zp.clientName.trim().toLowerCase() === normalizedClientName)
        );
      if (matched && zp.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(zp.clientFolder));
      }
      return matched;
    });

    const clientFlightDxfs = stores.flightDxfIndex.filter((o) => {
      const matched =
        o.clientId === clientId ||
        (o.quarryId !== undefined && quarryIdSet.has(Number(o.quarryId))) ||
        surveyIdSet.has(Number(o.surveyId)) ||
        Boolean(o.clientFolder && clientFolderSet.has(sanitizeFolderSegment(o.clientFolder))) ||
        Boolean(
          normalizedClientCode &&
            o.clientCode?.toLowerCase() === normalizedClientCode &&
            (!normalizedClientName ||
              !o.clientName ||
              o.clientName.trim().toLowerCase() === normalizedClientName)
        );
      if (matched && o.clientFolder) {
        clientFolderSet.add(sanitizeFolderSegment(o.clientFolder));
      }
      return matched;
    });

    // 3. Resolve physical files strictly inside STORAGE_DIR (excluding symlinks, deduplicated)
    const addedDiskPaths = new Set<string>();
    const addedZipEntries = new Set<string>();
    const filesToInclude: BackupDiskFile[] = [];
    const missingFiles: BackupMissingFile[] = [];

    const reserveUniqueZipPath = (rawZipPath: string): string => {
      const normalized = rawZipPath.replace(/^\/+/, '').replace(/\\/g, '/');
      if (!addedZipEntries.has(normalized)) {
        addedZipEntries.add(normalized);
        return normalized;
      }
      const parsed = path.posix.parse(normalized);
      let suffix = 2;
      while (true) {
        const candidate = path.posix.join(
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

    const tryRegisterFile = (
      candidatePath: string,
      zipEntryPath: string,
      category: string,
      originalName?: string
    ): 'added' | 'already_added' | 'missing' => {
      if (!candidatePath) return 'missing';
      const resolved = path.resolve(candidatePath);
      if (!isPathInsideDir(resolved, STORAGE_DIR)) return 'missing';
      try {
        if (!fs.existsSync(resolved)) return 'missing';
        const lstat = fs.lstatSync(resolved);
        if (lstat.isSymbolicLink() || !lstat.isFile()) return 'missing';
        if (addedDiskPaths.has(resolved)) return 'already_added';

        addedDiskPaths.add(resolved);
        filesToInclude.push({
          resolvedPath: resolved,
          zipPath: reserveUniqueZipPath(`${normalizedPrefix}${zipEntryPath}`),
          category,
          sizeBytes: lstat.size,
          originalName,
        });
        return 'added';
      } catch {
        return 'missing';
      }
    };

    // 3a. Client logo
    const logoOnDisk = findClientLogoFileOnDisk(client);
    if (logoOnDisk) {
      tryRegisterFile(
        logoOnDisk.filePath,
        `archivos/logo/${logoOnDisk.fileName}`,
        'logo',
        logoOnDisk.fileName
      );
    }

    // 3b. Deliverables
    for (const d of clientDeliverables) {
      const candidates = getAllDeliverableCandidatePaths(d);
      let found = false;
      for (const p of candidates) {
        const sub = d.flightSubFolder ? `${sanitizeFlightSubFolderSegment(d.flightSubFolder)}/` : '';
        const status = tryRegisterFile(
          p,
          `archivos/entregables/${sub}${path.basename(p)}`,
          'deliverable',
          d.fileName || d.storedFileName
        );
        if (status === 'added' || status === 'already_added') {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: 'deliverable',
          reference: String(d.fileName || d.id),
          expectedPaths: candidates.map((c) => path.relative(STORAGE_DIR, c)),
        });
      }
    }

    // 3c. Stockpile photos
    for (const p of clientStockpilePhotos) {
      const candidates = getAllStockpilePhotoCandidatePaths(p);
      let found = false;
      for (const cp of candidates) {
        const sub = p.flightSubFolder ? `${sanitizeFlightSubFolderSegment(p.flightSubFolder)}/` : '';
        const status = tryRegisterFile(
          cp,
          `archivos/imagenes_acopios/${sub}${path.basename(cp)}`,
          'stockpile_photo',
          p.fileName || p.storedFileName
        );
        if (status === 'added' || status === 'already_added') {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: 'stockpile_photo',
          reference: p.fileName || String(p.stockpileId),
          expectedPaths: candidates.map((c) => path.relative(STORAGE_DIR, c)),
        });
      }
    }

    // 3d. Flight photos
    for (const fp of clientFlightPhotos) {
      const candidates = getAllFlightPhotoCandidatePaths(fp);
      let found = false;
      for (const cp of candidates) {
        const sub = fp.flightSubFolder ? `${sanitizeFlightSubFolderSegment(fp.flightSubFolder)}/` : '';
        const status = tryRegisterFile(
          cp,
          `archivos/imagenes_vuelo/${sub}${path.basename(cp)}`,
          'flight_photo',
          fp.fileName || fp.storedFileName
        );
        if (status === 'added' || status === 'already_added') {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: 'flight_photo',
          reference: fp.fileName || String(fp.surveyId),
          expectedPaths: candidates.map((c) => path.relative(STORAGE_DIR, c)),
        });
      }
    }

    // 3e. Zone photos
    for (const zp of clientZonePhotos) {
      const candidates = getAllZonePhotoCandidatePaths(zp);
      let found = false;
      for (const cp of candidates) {
        const status = tryRegisterFile(
          cp,
          `archivos/imagenes_zonas/${path.basename(cp)}`,
          'zone_photo',
          zp.fileName || zp.storedFileName
        );
        if (status === 'added' || status === 'already_added') {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: 'zone_photo',
          reference: zp.fileName || String(zp.zoneId),
          expectedPaths: candidates.map((c) => path.relative(STORAGE_DIR, c)),
        });
      }
    }

    // 3f. 3D DXF overlays
    for (const o of clientFlightDxfs) {
      const candidates = getAllFlightDxfCandidatePaths(o);
      let found = false;
      for (const cp of candidates) {
        const sub = o.flightSubFolder ? `${sanitizeFlightSubFolderSegment(o.flightSubFolder)}/` : '';
        const status = tryRegisterFile(
          cp,
          `archivos/dxf_3d/${sub}${path.basename(cp)}`,
          'dxf_3d',
          o.fileName || o.storedFileName
        );
        if (status === 'added' || status === 'already_added') {
          found = true;
          break;
        }
      }
      if (!found && candidates.length > 0) {
        missingFiles.push({
          category: 'dxf_3d',
          reference: o.fileName || String(o.surveyId),
          expectedPaths: candidates.map((c) => path.relative(STORAGE_DIR, c)),
        });
      }
    }

    // 3g. Any remaining non-indexed physical files inside client's storage folders
    const collectRemainingFilesFromDir = (dirPath: string) => {
      const resolvedDir = path.resolve(dirPath);
      if (!isPathInsideDir(resolvedDir, STORAGE_DIR) || !fs.existsSync(resolvedDir)) return;
      let stat: fs.Stats;
      try {
        stat = fs.lstatSync(resolvedDir);
      } catch {
        return;
      }
      if (stat.isSymbolicLink() || !stat.isDirectory()) return;

      let entries: fs.Dirent[];
      try {
        entries = fs.readdirSync(resolvedDir, { withFileTypes: true });
      } catch {
        return;
      }

      for (const entry of entries) {
        if (entry.name === '.tmp' || entry.name.startsWith('.')) continue;
        const fullChild = path.join(resolvedDir, entry.name);
        if (!isPathInsideDir(fullChild, STORAGE_DIR)) continue;
        try {
          const childLstat = fs.lstatSync(fullChild);
          if (childLstat.isSymbolicLink()) continue;
          if (childLstat.isDirectory()) {
            collectRemainingFilesFromDir(fullChild);
          } else if (childLstat.isFile()) {
            const relFromStorage = path.relative(STORAGE_DIR, fullChild).replace(/\\/g, '/');
            tryRegisterFile(
              fullChild,
              `archivos/storage/${relFromStorage}`,
              'storage_extra',
              entry.name
            );
          }
        } catch {
          // Skip unreadable entry
        }
      }
    };

    for (const cf of clientFolderSet) {
      collectRemainingFilesFromDir(path.join(STORAGE_DIR, cf));
      collectRemainingFilesFromDir(path.join(STORAGE_DIR, 'vuelos', cf));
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
      totalFilesBytes,
    };
  };

  const buildClientManifest = (bundle: CollectedClientBackupBundle, generatedAt: string) => ({
    format: 'ingeodron-client-backup',
    version: '1.0',
    generatedAt,
    client: {
      id: bundle.client.id,
      code: bundle.client.code,
      name: bundle.client.name,
      cif: bundle.client.cif,
      folderNames: Array.from(bundle.clientFolderSet),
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
      totalPhysicalFilesBytes: bundle.totalFilesBytes,
    },
    includedFiles: bundle.filesToInclude.map((f) => ({
      zipPath: f.zipPath,
      category: f.category,
      sizeBytes: f.sizeBytes,
      originalName: f.originalName,
    })),
    missingFiles: bundle.missingFiles,
  });

  const buildClientReadme = (bundle: CollectedClientBackupBundle, generatedAt: string): string =>
    [
      'COPIA DE SEGURIDAD COMPLETA DE CLIENTE — PORTAL INGEODRON',
      '==========================================================',
      `Fecha de generación: ${generatedAt}`,
      `Cliente: ${bundle.client.code || `C${100 + bundle.client.id}`} - ${bundle.client.name}`,
      `NIF/CIF: ${bundle.client.cif || '-'}`,
      '',
      'CONTENIDO DE LA COPIA (datos/):',
      '- datos/cliente.json: ficha completa del cliente y configuración de visores.',
      `- datos/usuarios.json: ${bundle.clientUsers.length} cuenta(s) de acceso vinculadas (sin hashes ni contraseñas por seguridad).`,
      `- datos/explotaciones-zonas-vuelos-acopios.json: ${bundle.clientQuarries.length} explotación(es), ${bundle.clientZones.length} zona(s), ${bundle.clientSurveys.length} vuelo(s) y ${bundle.clientStockpiles.length} acopio(s).`,
      '- datos/materiales.json: catálogo de materiales, densidades y costes del cliente.',
      `- datos/indices-archivos.json: metadatos de ${bundle.clientDeliverables.length} entregable(s), ${bundle.clientStockpilePhotos.length} foto(s) de acopio, ${bundle.clientFlightPhotos.length} foto(s) de vuelo, ${bundle.clientZonePhotos.length} foto(s) de zona y ${bundle.clientFlightDxfs.length} capa(s) DXF 3D.`,
      '',
      'ARCHIVOS FÍSICOS INCLUIDOS (archivos/):',
      `- Total archivos empaquetados: ${bundle.filesToInclude.length} (${formatFileSize(bundle.totalFilesBytes)})`,
      `- Archivos referenciados no encontrados en disco: ${bundle.missingFiles.length}`,
      '- Ver backup-manifest.json para el inventario exacto archivo por archivo.',
      '',
    ].join('\n');

  const appendClientBundleToArchive = (
    archive: ZipArchive,
    bundle: CollectedClientBackupBundle,
    zipPrefix: string,
    generatedAt: string,
    isAborted: () => boolean
  ) => {
    const prefix = zipPrefix ? `${zipPrefix.replace(/^\/+|\/+$/g, '')}/` : '';
    const manifest = buildClientManifest(bundle, generatedAt);
    const readmeText = buildClientReadme(bundle, generatedAt);

    archive.append(JSON.stringify(manifest, null, 2), { name: `${prefix}backup-manifest.json` });
    archive.append(readmeText, { name: `${prefix}LEEME.txt` });
    archive.append(JSON.stringify(bundle.client, null, 2), { name: `${prefix}datos/cliente.json` });
    archive.append(JSON.stringify(bundle.clientUsers, null, 2), {
      name: `${prefix}datos/usuarios.json`,
    });
    archive.append(
      JSON.stringify(
        {
          quarries: bundle.clientQuarries,
          zones: bundle.clientZones,
          surveys: bundle.clientSurveys,
          stockpiles: bundle.clientStockpiles,
        },
        null,
        2
      ),
      { name: `${prefix}datos/explotaciones-zonas-vuelos-acopios.json` }
    );
    archive.append(JSON.stringify(bundle.clientMaterialsPayload, null, 2), {
      name: `${prefix}datos/materiales.json`,
    });
    archive.append(
      JSON.stringify(
        {
          deliverables: bundle.clientDeliverables,
          stockpilePhotos: bundle.clientStockpilePhotos,
          flightPhotos: bundle.clientFlightPhotos,
          zonePhotos: bundle.clientZonePhotos,
          flightDxfOverlays: bundle.clientFlightDxfs,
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

  const streamClientBundlesZip = async (params: {
    req: Request;
    res: Response;
    entries: Array<{ bundle: CollectedClientBackupBundle; zipPrefix: string }>;
    totalClientsInPortal: number;
    generatedAt: string;
  }) => {
    const { req, res, entries, totalClientsInPortal, generatedAt } = params;
    const dateSlug = generatedAt.slice(0, 10);
    const isSingle = entries.length === 1;

    const zipFileName = isSingle
      ? `Backup_Cliente_${entries[0].bundle.clientSlug}_${dateSlug}.zip`
      : entries.length === totalClientsInPortal
        ? `Backup_Completo_Todos_Clientes_${entries.length}Empresas_${dateSlug}.zip`
        : `Backup_Clientes_${entries.length}Empresas_${dateSlug}.zip`;

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${zipFileName}"; filename*=UTF-8''${encodeURIComponent(zipFileName)}`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const archive = new ZipArchive({ zlib: { level: 6 } });
    let clientAborted = false;

    req.on('close', () => {
      if (!res.writableEnded) {
        clientAborted = true;
        archive.abort();
      }
    });

    archive.on('warning', (warn) => {
      if (warn.code !== 'ENOENT') {
        console.warn('[Backup Warning]', warn);
      }
    });

    archive.on('error', (err) => {
      console.error('[Backup Archive Error]', err);
      if (!res.headersSent) {
        res.status(500).json({ error: 'Error generando el archivo ZIP de copia de seguridad.' });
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
        format: 'ingeodron-multi-client-backup',
        version: '1.0',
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
          totalPhysicalFilesBytes: totalFilesBytes,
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
            totalPhysicalFilesBytes: bundle.totalFilesBytes,
          },
        })),
      };

      const multiReadmeLines = [
        'COPIA DE SEGURIDAD MULTICLIENTE — PORTAL INGEODRON',
        '====================================================',
        `Fecha de generación: ${generatedAt}`,
        `Empresas incluidas: ${entries.length}`,
        `Total archivos físicos empaquetados: ${totalFilesCount} (${formatFileSize(totalFilesBytes)})`,
        `Total archivos referenciados no encontrados en disco: ${totalMissingCount}`,
        '',
        'CLIENTES INCLUIDOS:',
        ...entries.map(
          ({ bundle, zipPrefix }) =>
            `- ${bundle.client.code || `C${100 + bundle.client.id}`} · ${bundle.client.name} -> ${zipPrefix}/ (${bundle.clientQuarries.length} expl., ${bundle.clientSurveys.length} vuelos, ${bundle.clientStockpiles.length} acopios, ${bundle.filesToInclude.length} archivos)`
        ),
        '',
        'ESTRUCTURA:',
        '- backup-manifest.json: resumen global de todos los clientes incluidos.',
        '- clientes/<codigo_cliente>/: copia completa independiente de cada cliente (datos/ + archivos/ + manifiesto propio).',
        '- Nota de seguridad: usuarios.json excluye contraseñas y hashes.',
        '',
      ];

      archive.append(JSON.stringify(multiManifest, null, 2), { name: 'backup-manifest.json' });
      archive.append(multiReadmeLines.join('\n'), { name: 'LEEME.txt' });
    }

    for (const { bundle, zipPrefix } of entries) {
      if (clientAborted) break;
      appendClientBundleToArchive(archive, bundle, zipPrefix, generatedAt, () => clientAborted);
    }

    if (!clientAborted) {
      await archive.finalize();
    }
  };

  app.get('/api/clients/:id/backup', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
      const clientId = Number(req.params.id);
      if (!Number.isInteger(clientId) || clientId <= 0) {
        res.status(400).json({ error: 'ID de cliente inválido.' });
        return;
      }

      const allClients = readClients();
      const rawClient = allClients.find((c) => c.id === clientId);
      if (!rawClient) {
        res.status(404).json({ error: 'Cliente no encontrado.' });
        return;
      }

      const stores = loadBackupSharedStores();
      const bundle = collectClientBackupBundle(rawClient, stores, '');
      const generatedAt = new Date().toISOString();

      await streamClientBundlesZip({
        req,
        res,
        entries: [{ bundle, zipPrefix: '' }],
        totalClientsInPortal: allClients.length,
        generatedAt,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error ? err.message : 'Error generando la copia de seguridad del cliente.';
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      } else {
        res.end();
      }
    }
  });

  app.post('/api/clients/backup', requireAuth, requireAdmin, async (req: Request, res: Response) => {
    try {
      const rawIds: unknown = req.body?.clientIds;
      if (!Array.isArray(rawIds) || rawIds.length === 0) {
        res.status(400).json({ error: 'Debes indicar al menos un cliente para generar el backup.' });
        return;
      }
      if (rawIds.length > 500) {
        res.status(400).json({ error: 'Demasiados clientes seleccionados en una sola solicitud.' });
        return;
      }

      const uniqueClientIds: number[] = [];
      const seenIds = new Set<number>();
      for (const value of rawIds) {
        const numericId = Number(value);
        if (!Number.isInteger(numericId) || numericId <= 0) {
          res.status(400).json({ error: 'Uno o más IDs de cliente son inválidos.' });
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
          error: `No se encontraron uno o más clientes solicitados (IDs: ${missingClientIds.join(', ')}).`,
        });
        return;
      }

      const selectedClients = uniqueClientIds
        .map((id) => clientById.get(id))
        .filter((c): c is StoredClient => Boolean(c));

      const stores = loadBackupSharedStores();
      const isSingle = selectedClients.length === 1;
      const usedFolderPrefixes = new Set<string>();

      const entries = selectedClients.map((rawClient) => {
        if (isSingle) {
          return {
            bundle: collectClientBackupBundle(rawClient, stores, ''),
            zipPrefix: '',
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
          zipPrefix,
        };
      });

      const generatedAt = new Date().toISOString();
      await streamClientBundlesZip({
        req,
        res,
        entries,
        totalClientsInPortal: allClients.length,
        generatedAt,
      });
    } catch (err: unknown) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Error generando la copia de seguridad de los clientes.';
      if (!res.headersSent) {
        res.status(500).json({ error: msg });
      } else {
        res.end();
      }
    }
  });

  // --------------------------------------------------------------------------
  // BACKUP INSPECT & RESTORE (Admin only: single-client & multi-client ZIP)
  // --------------------------------------------------------------------------
  type RestoreConflictMode = 'update_existing' | 'skip_existing' | 'import_as_new';

  interface ParsedRestoreBundle {
    bundleKey: string;
    archivePrefix: string;
    manifest: Record<string, unknown> | null;
    client: StoredClient;
    users: StoredUser[];
    quarries: Quarry[];
    zones: Zone[];
    surveys: Survey[];
    stockpiles: Stockpile[];
    materialsPayload: {
      usesCustomCatalog?: boolean;
      customMaterials?: ReturnType<typeof readMaterialsStore>['byClient'][string] | null;
    } | null;
    deliverables: ServerDeliverableRecord[];
    stockpilePhotos: ServerStockpilePhotoRecord[];
    flightPhotos: ServerFlightPhotoRecord[];
    zonePhotos: ServerZonePhotoRecord[];
    flightDxfs: FlightDxfOverlay[];
    physicalFilesCount: number;
    physicalFilesBytes: number;
  }

  interface StagedRestoreEntry {
    filePath: string;
    originalName: string;
    userId: number;
    expiresAt: number;
  }

  const RESTORE_STAGING_TTL_MS = 20 * 60 * 1000;
  const RESTORE_MAX_ENTRIES = 12000;
  const RESTORE_MAX_JSON_BYTES = 25 * 1024 * 1024;
  const RESTORE_MAX_TOTAL_UNCOMPRESSED_BYTES = 4 * 1024 * 1024 * 1024;
  const stagedRestores = new Map<string, StagedRestoreEntry>();

  const cleanupExpiredStagedRestores = () => {
    const now = Date.now();
    for (const [key, item] of stagedRestores.entries()) {
      if (item.expiresAt <= now) {
        stagedRestores.delete(key);
        try {
          if (isPathInsideDir(item.filePath, RESTORE_STAGING_DIR) && fs.existsSync(item.filePath)) {
            fs.unlinkSync(item.filePath);
          }
        } catch {
          // ignore cleanup failure
        }
      }
    }
  };

  const uploadRestoreZip = multer({
    storage: multer.diskStorage({
      destination: (_req, _file, cb) => {
        ensureStorageDirectories();
        fs.mkdirSync(RESTORE_STAGING_DIR, { recursive: true });
        cb(null, RESTORE_STAGING_DIR);
      },
      filename: (_req, file, cb) => {
        const unique = `restore-${Date.now()}-${crypto.randomBytes(6).toString('hex')}-${sanitizeFileName(file.originalname || 'backup.zip')}`;
        cb(null, unique);
      },
    }),
    limits: {
      fileSize: MAX_DELIVERABLE_BYTES,
    },
    fileFilter: (_req, file, cb) => {
      const ext = path.extname(file.originalname || '').toLowerCase();
      if (ext && ext !== '.zip') {
        cb(new Error('El archivo de copia de seguridad debe tener extensión .zip.'));
        return;
      }
      cb(null, true);
    },
  });

  const hasZipMagicHeader = (filePath: string): boolean => {
    try {
      const fd = fs.openSync(filePath, 'r');
      const header = Buffer.alloc(4);
      const bytesRead = fs.readSync(fd, header, 0, 4, 0);
      fs.closeSync(fd);
      return bytesRead >= 4 && header[0] === 0x50 && header[1] === 0x4b;
    } catch {
      return false;
    }
  };

  const normalizeSafeZipEntryPath = (rawName: string): { path: string; isDir: boolean } | null => {
    if (!rawName || typeof rawName !== 'string' || rawName.includes('\0')) return null;
    const replaced = rawName.replace(/\\/g, '/');
    if (replaced.startsWith('/') || /^[a-zA-Z]:/.test(replaced)) return null;
    const isDir = replaced.endsWith('/');
    const trimmed = replaced.replace(/\/+$/, '');
    if (!trimmed) return isDir ? { path: '', isDir: true } : null;
    const segments = trimmed.split('/');
    for (const seg of segments) {
      if (!seg || seg === '.' || seg === '..') return null;
    }
    return { path: segments.join('/'), isDir };
  };

  const isZipEntrySymlink = (entry: yauzl.Entry): boolean => {
    const madeByUnix = (entry.versionMadeBy >> 8) === 3;
    if (!madeByUnix) return false;
    const unixMode = (entry.externalFileAttributes >>> 16) & 0o170000;
    return unixMode === 0o120000;
  };

  const readZipEntryBuffer = (
    zipfile: yauzl.ZipFile,
    entry: yauzl.Entry,
    maxBytes: number
  ): Promise<Buffer> =>
    new Promise((resolve, reject) => {
      if (entry.uncompressedSize > maxBytes) {
        reject(new Error(`Entrada JSON demasiado grande en el backup: ${entry.fileName}`));
        return;
      }
      zipfile.openReadStream(entry, (err, stream) => {
        if (err || !stream) {
          reject(err || new Error(`No se pudo leer ${entry.fileName}`));
          return;
        }
        const chunks: Buffer[] = [];
        let total = 0;
        let settled = false;
        stream.on('data', (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            settled = true;
            stream.destroy();
            reject(new Error(`Entrada excede límite seguro: ${entry.fileName}`));
            return;
          }
          chunks.push(chunk);
        });
        stream.on('end', () => {
          if (!settled) {
            settled = true;
            resolve(Buffer.concat(chunks));
          }
        });
        stream.on('error', (streamErr) => {
          if (!settled) {
            settled = true;
            reject(streamErr);
          }
        });
      });
    });

  const extractZipEntryToFile = (
    zipfile: yauzl.ZipFile,
    entry: yauzl.Entry,
    destPath: string,
    maxBytes: number
  ): Promise<number> =>
    new Promise((resolve, reject) => {
      const resolvedDest = path.resolve(destPath);
      const storageRootWithSep = `${path.resolve(STORAGE_DIR)}${path.sep}`;
      if (
        !isPathInsideDir(resolvedDest, STORAGE_DIR) ||
        !resolvedDest.startsWith(storageRootWithSep) ||
        isProtectedStoragePath(resolvedDest)
      ) {
        reject(new Error(`Ruta de destino fuera de directorio permitido: ${entry.fileName}`));
        return;
      }

      fs.mkdirSync(path.dirname(resolvedDest), { recursive: true });
      const tmpDest = `${resolvedDest}.restore-${process.pid}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;

      zipfile.openReadStream(entry, (err, readStream) => {
        if (err || !readStream) {
          reject(err || new Error(`Error leyendo ${entry.fileName}`));
          return;
        }
        const writeStream = fs.createWriteStream(tmpDest);
        let written = 0;
        let settled = false;

        const fail = (error: Error) => {
          if (settled) return;
          settled = true;
          readStream.destroy();
          writeStream.destroy();
          try {
            if (fs.existsSync(tmpDest)) fs.unlinkSync(tmpDest);
          } catch {
            // ignore cleanup failure
          }
          reject(error);
        };

        readStream.on('data', (chunk: Buffer) => {
          written += chunk.length;
          if (written > maxBytes) {
            fail(new Error(`Archivo extraído supera el tamaño permitido: ${entry.fileName}`));
          }
        });
        readStream.on('error', fail);
        writeStream.on('error', fail);
        writeStream.on('finish', () => {
          if (settled) return;
          try {
            if (fs.existsSync(resolvedDest)) {
              const st = fs.lstatSync(resolvedDest);
              if (st.isSymbolicLink()) {
                fail(new Error('No se permite sobrescribir enlaces simbólicos.'));
                return;
              }
            }
            fs.renameSync(tmpDest, resolvedDest);
            settled = true;
            resolve(written);
          } catch (renameErr) {
            fail(renameErr instanceof Error ? renameErr : new Error('Error guardando archivo'));
          }
        });

        readStream.pipe(writeStream);
      });
    });

  const parseRestoreBundlePrefix = (normalizedPath: string): { prefix: string; subPath: string } | null => {
    if (normalizedPath.startsWith('clientes/')) {
      const rest = normalizedPath.slice('clientes/'.length);
      const slashIdx = rest.indexOf('/');
      if (slashIdx <= 0) return null;
      const clientDirSeg = rest.slice(0, slashIdx);
      const subPath = rest.slice(slashIdx + 1);
      return { prefix: `clientes/${clientDirSeg}/`, subPath };
    }
    return { prefix: '', subPath: normalizedPath };
  };

  const inspectBackupZipOnDisk = (
    zipFilePath: string
  ): Promise<{
    format: 'single' | 'multi';
    generatedAt: string | null;
    bundles: ParsedRestoreBundle[];
    warnings: string[];
  }> =>
    new Promise((resolve, reject) => {
      if (!hasZipMagicHeader(zipFilePath)) {
        reject(new Error('El archivo subido no es un archivo ZIP válido.'));
        return;
      }

      yauzl.open(zipFilePath, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
        if (openErr || !zipfile) {
          reject(openErr || new Error('No se pudo abrir el archivo ZIP de backup.'));
          return;
        }

        interface RawBucket {
          prefix: string;
          manifest?: Record<string, unknown>;
          cliente?: StoredClient;
          usuarios?: StoredUser[];
          portal?: {
            quarries?: Quarry[];
            zones?: Zone[];
            surveys?: Survey[];
            stockpiles?: Stockpile[];
          };
          materiales?: {
            usesCustomCatalog?: boolean;
            customMaterials?: ReturnType<typeof readMaterialsStore>['byClient'][string] | null;
          };
          indices?: {
            deliverables?: ServerDeliverableRecord[];
            stockpilePhotos?: ServerStockpilePhotoRecord[];
            flightPhotos?: ServerFlightPhotoRecord[];
            zonePhotos?: ServerZonePhotoRecord[];
            flightDxfOverlays?: FlightDxfOverlay[];
          };
          physicalFilesCount: number;
          physicalFilesBytes: number;
        }

        const buckets = new Map<string, RawBucket>();
        const warnings: string[] = [];
        let rootManifest: Record<string, unknown> | null = null;
        let entryCount = 0;
        let totalUncompressed = 0;
        let settled = false;

        const fail = (err: Error) => {
          if (settled) return;
          settled = true;
          try {
            zipfile.close();
          } catch {
            // ignore
          }
          reject(err);
        };

        const getOrCreateBucket = (prefix: string): RawBucket => {
          let b = buckets.get(prefix);
          if (!b) {
            b = { prefix, physicalFilesCount: 0, physicalFilesBytes: 0 };
            buckets.set(prefix, b);
          }
          return b;
        };

        zipfile.readEntry();

        zipfile.on('entry', (entry: yauzl.Entry) => {
          if (settled) return;
          entryCount++;
          if (entryCount > RESTORE_MAX_ENTRIES) {
            fail(new Error('El archivo ZIP supera el límite máximo de entradas permitidas.'));
            return;
          }

          if (isZipEntrySymlink(entry)) {
            warnings.push(`Entrada ignorada por seguridad (enlace simbólico): ${entry.fileName}`);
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
            fail(new Error('El tamaño descomprimido del backup supera el límite permitido (4 GB).'));
            return;
          }

          const parsedLoc = parseRestoreBundlePrefix(safeInfo.path);
          if (!parsedLoc) {
            zipfile.readEntry();
            return;
          }

          const { prefix, subPath } = parsedLoc;
          const jsonTargets = new Set([
            'backup-manifest.json',
            'datos/cliente.json',
            'datos/usuarios.json',
            'datos/explotaciones-zonas-vuelos-acopios.json',
            'datos/materiales.json',
            'datos/indices-archivos.json',
          ]);

          if (jsonTargets.has(subPath)) {
            readZipEntryBuffer(zipfile, entry, RESTORE_MAX_JSON_BYTES)
              .then((buf) => {
                if (settled) return;
                let parsedJson: unknown;
                try {
                  parsedJson = JSON.parse(buf.toString('utf-8'));
                } catch {
                  throw new Error(`JSON inválido dentro del backup (${safeInfo.path}).`);
                }

                if (prefix === '' && subPath === 'backup-manifest.json') {
                  if (parsedJson && typeof parsedJson === 'object') {
                    rootManifest = parsedJson as Record<string, unknown>;
                  }
                }

                const bucket = getOrCreateBucket(prefix);
                if (subPath === 'backup-manifest.json' && parsedJson && typeof parsedJson === 'object') {
                  bucket.manifest = parsedJson as Record<string, unknown>;
                } else if (subPath === 'datos/cliente.json' && parsedJson && typeof parsedJson === 'object') {
                  bucket.cliente = parsedJson as StoredClient;
                } else if (subPath === 'datos/usuarios.json' && Array.isArray(parsedJson)) {
                  bucket.usuarios = parsedJson as StoredUser[];
                } else if (
                  subPath === 'datos/explotaciones-zonas-vuelos-acopios.json' &&
                  parsedJson &&
                  typeof parsedJson === 'object'
                ) {
                  bucket.portal = parsedJson as RawBucket['portal'];
                } else if (
                  subPath === 'datos/materiales.json' &&
                  parsedJson &&
                  typeof parsedJson === 'object'
                ) {
                  bucket.materiales = parsedJson as RawBucket['materiales'];
                } else if (
                  subPath === 'datos/indices-archivos.json' &&
                  parsedJson &&
                  typeof parsedJson === 'object'
                ) {
                  bucket.indices = parsedJson as RawBucket['indices'];
                }

                zipfile.readEntry();
              })
              .catch((readErr) => {
                fail(readErr instanceof Error ? readErr : new Error('Error leyendo metadata del ZIP.'));
              });
            return;
          }

          if (subPath.startsWith('archivos/')) {
            const bucket = getOrCreateBucket(prefix);
            bucket.physicalFilesCount++;
            bucket.physicalFilesBytes += entry.uncompressedSize;
          }

          zipfile.readEntry();
        });

        zipfile.on('end', () => {
          if (settled) return;
          settled = true;

          const bundles: ParsedRestoreBundle[] = [];
          for (const [prefix, bucket] of buckets.entries()) {
            if (!bucket.cliente || typeof bucket.cliente.name !== 'string') continue;
            const bundleKey = prefix
              ? prefix.replace(/^clientes\//, '').replace(/\/$/, '')
              : `single_${bucket.cliente.id || 'root'}`;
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
              deliverables: Array.isArray(bucket.indices?.deliverables)
                ? bucket.indices.deliverables
                : [],
              stockpilePhotos: Array.isArray(bucket.indices?.stockpilePhotos)
                ? bucket.indices.stockpilePhotos
                : [],
              flightPhotos: Array.isArray(bucket.indices?.flightPhotos)
                ? bucket.indices.flightPhotos
                : [],
              zonePhotos: Array.isArray(bucket.indices?.zonePhotos)
                ? bucket.indices.zonePhotos
                : [],
              flightDxfs: Array.isArray(bucket.indices?.flightDxfOverlays)
                ? bucket.indices.flightDxfOverlays
                : [],
              physicalFilesCount: bucket.physicalFilesCount,
              physicalFilesBytes: bucket.physicalFilesBytes,
            });
          }

          if (bundles.length === 0) {
            reject(
              new Error(
                'El archivo ZIP no contiene ningún respaldo válido del portal INGEODRON (falta datos/cliente.json).'
              )
            );
            return;
          }

          const hasMultiPrefix = bundles.some((b) => b.archivePrefix.startsWith('clientes/'));
          const generatedAt =
            (rootManifest && typeof rootManifest.generatedAt === 'string'
              ? rootManifest.generatedAt
              : null) ||
            (bundles[0]?.manifest && typeof bundles[0].manifest.generatedAt === 'string'
              ? (bundles[0].manifest.generatedAt as string)
              : null);

          resolve({
            format: hasMultiPrefix ? 'multi' : 'single',
            generatedAt,
            bundles,
            warnings,
          });
        });

        zipfile.on('error', (zipErr) => {
          fail(zipErr instanceof Error ? zipErr : new Error('Archivo ZIP dañado o inválido.'));
        });
      });
    });

  const matchBackupClientToExisting = (
    incoming: StoredClient,
    existingClients: StoredClient[]
  ): {
    matchStatus: 'exact_id' | 'matched_code_or_cif' | 'new_client';
    matchedClient: StoredClient | null;
  } => {
    const incomingCode = String(incoming.code || '').trim().toLowerCase();
    const incomingCif = String(incoming.cif || '').trim().toUpperCase();
    const byId = existingClients.find((c) => c.id === incoming.id);
    if (byId) {
      const byIdCode = String(byId.code || '').trim().toLowerCase();
      const byIdCif = String(byId.cif || '').trim().toUpperCase();
      const byIdName = String(byId.name || '').trim().toLowerCase();
      const incomingName = String(incoming.name || '').trim().toLowerCase();
      if (
        (incomingCode && byIdCode === incomingCode) ||
        (incomingCif && byIdCif === incomingCif) ||
        (incomingName && byIdName === incomingName)
      ) {
        return { matchStatus: 'exact_id', matchedClient: byId };
      }
    }

    if (incomingCode) {
      const byCode = existingClients.find(
        (c) => String(c.code || '').trim().toLowerCase() === incomingCode
      );
      if (byCode) {
        return { matchStatus: 'matched_code_or_cif', matchedClient: byCode };
      }
    }

    if (incomingCif) {
      const byCif = existingClients.find(
        (c) => String(c.cif || '').trim().toUpperCase() === incomingCif
      );
      if (byCif) {
        return { matchStatus: 'matched_code_or_cif', matchedClient: byCif };
      }
    }

    return { matchStatus: 'new_client', matchedClient: null };
  };

  app.post(
    '/api/clients/backup/inspect',
    requireAuth,
    requireAdmin,
    uploadRestoreZip.single('file'),
    async (req: Request, res: Response) => {
      cleanupExpiredStagedRestores();
      const uploadedPath = req.file?.path;
      const authUser = (req as unknown as { authUser: AuthTokenPayload }).authUser;

      if (!uploadedPath) {
        res.status(400).json({ error: 'Debes seleccionar un archivo ZIP de copia de seguridad.' });
        return;
      }

      try {
        const inspected = await inspectBackupZipOnDisk(uploadedPath);
        const existingClients = readClients();

        const stagingId = crypto.randomBytes(24).toString('hex');
        stagedRestores.set(stagingId, {
          filePath: uploadedPath,
          originalName: req.file?.originalname || 'backup.zip',
          userId: authUser.userId,
          expiresAt: Date.now() + RESTORE_STAGING_TTL_MS,
        });

        res.json({
          stagingId,
          fileName: req.file?.originalname || 'backup.zip',
          fileSizeBytes: req.file?.size || 0,
          format: inspected.format,
          generatedAt: inspected.generatedAt,
          warnings: inspected.warnings,
          clients: inspected.bundles.map((b) => {
            const match = matchBackupClientToExisting(b.client, existingClients);
            return {
              bundleKey: b.bundleKey,
              originalClientId: b.client.id,
              code: b.client.code || '',
              name: b.client.name,
              cif: b.client.cif || '',
              matchStatus: match.matchStatus,
              existingClient: match.matchedClient
                ? {
                    id: match.matchedClient.id,
                    code: match.matchedClient.code,
                    name: match.matchedClient.name,
                    cif: match.matchedClient.cif,
                  }
                : null,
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
                physicalFilesBytes: b.physicalFilesBytes,
              },
            };
          }),
        });
      } catch (err: unknown) {
        try {
          if (isPathInsideDir(uploadedPath, RESTORE_STAGING_DIR) && fs.existsSync(uploadedPath)) {
            fs.unlinkSync(uploadedPath);
          }
        } catch {
          // ignore cleanup failure
        }
        res.status(400).json({
          error:
            err instanceof Error
              ? err.message
              : 'No se pudo analizar el archivo ZIP de copia de seguridad.',
        });
      }
    }
  );

  app.post(
    '/api/clients/backup/restore',
    requireAuth,
    requireAdmin,
    uploadRestoreZip.single('file'),
    async (req: Request, res: Response) => {
      cleanupExpiredStagedRestores();
      const authUser = (req as unknown as { authUser: AuthTokenPayload }).authUser;
      const directUploadPath = req.file?.path;
      const requestedStagingId =
        typeof req.body?.stagingId === 'string' ? req.body.stagingId.trim() : '';

      let zipFilePath = '';
      let stagedEntryKey = '';

      if (directUploadPath) {
        zipFilePath = directUploadPath;
      } else if (requestedStagingId) {
        const staged = stagedRestores.get(requestedStagingId);
        if (!staged || staged.userId !== authUser.userId || staged.expiresAt <= Date.now()) {
          res.status(400).json({
            error:
              'La sesión temporal de análisis ha expirado. Vuelve a seleccionar el archivo ZIP.',
          });
          return;
        }
        if (!isPathInsideDir(staged.filePath, RESTORE_STAGING_DIR) || !fs.existsSync(staged.filePath)) {
          stagedRestores.delete(requestedStagingId);
          res.status(400).json({
            error: 'El archivo temporal ya no está disponible. Sube el ZIP nuevamente.',
          });
          return;
        }
        zipFilePath = staged.filePath;
        stagedEntryKey = requestedStagingId;
      } else {
        res.status(400).json({ error: 'Debes proporcionar un archivo ZIP o un análisis previo.' });
        return;
      }

      try {
        const rawMode = String(req.body?.conflictMode || 'update_existing').trim();
        const conflictMode: RestoreConflictMode =
          rawMode === 'skip_existing' || rawMode === 'import_as_new'
            ? rawMode
            : 'update_existing';

        let selectedBundleKeySet: Set<string> | null = null;
        let rawSelectedKeys: unknown = req.body?.selectedBundleKeys;
        if (typeof rawSelectedKeys === 'string') {
          const rawStr = rawSelectedKeys;
          try {
            rawSelectedKeys = JSON.parse(rawStr);
          } catch {
            rawSelectedKeys = rawStr.split(',').map((s: string) => s.trim()).filter(Boolean);
          }
        }
        if (Array.isArray(rawSelectedKeys) && rawSelectedKeys.length > 0) {
          selectedBundleKeySet = new Set(
            rawSelectedKeys.map((k: unknown) => String(k || '').trim()).filter(Boolean)
          );
        }

        const inspected = await inspectBackupZipOnDisk(zipFilePath);
        const bundlesToProcess = selectedBundleKeySet
          ? inspected.bundles.filter((b) => selectedBundleKeySet!.has(b.bundleKey))
          : inspected.bundles;

        if (bundlesToProcess.length === 0) {
          res.status(400).json({
            error: 'No hay clientes seleccionados que coincidan con el contenido del backup.',
          });
          return;
        }

        // Load current authoritative server stores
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

        const restoredClientsSummary: Array<{
          originalClientId: number;
          restoredClientId: number;
          code: string;
          name: string;
          action: 'updated' | 'created';
          clientFolder: string;
          counts: {
            users: number;
            quarries: number;
            zones: number;
            surveys: number;
            stockpiles: number;
            deliverables: number;
            photos: number;
            dxfs: number;
          };
        }> = [];
        const skippedClientsSummary: Array<{
          code: string;
          name: string;
          reason: string;
        }> = [];
        const warnings = [...inspected.warnings];

        // Track folder target & old folder candidates per archive prefix for physical extraction pass
        interface ArchiveExtractionTarget {
          archivePrefix: string;
          targetClientId: number;
          targetClientFolder: string;
          knownOldFolders: Set<string>;
          restoredLogoUrl?: string;
        }
        const extractionTargetsByPrefix = new Map<string, ArchiveExtractionTarget>();

        const makeAllocatedId = (
          preferredId: number,
          usedSet: Set<number>,
          maxRef: { val: number }
        ): number => {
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
          if (conflictMode === 'skip_existing' && match.matchedClient) {
            skippedClientsSummary.push({
              code: bundle.client.code || '',
              name: bundle.client.name,
              reason: `Ya existe en el portal (${match.matchedClient.code || `ID ${match.matchedClient.id}`})`,
            });
            continue;
          }

          const isUpdatingExisting =
            conflictMode === 'update_existing' && match.matchedClient !== null;

          // Preserve existing user password hashes & direct-link metadata when updating a client
          const preservedUsersByKey = new Map<string, StoredUser>();
          if (isUpdatingExisting && match.matchedClient) {
            const targetId = match.matchedClient.id;
            for (const u of nextUsers) {
              if (u.clientId !== targetId) continue;
              preservedUsersByKey.set(`id:${u.id}`, u);
              if (u.username) preservedUsersByKey.set(`un:${u.username.trim().toLowerCase()}`, u);
              if (u.email) preservedUsersByKey.set(`em:${u.email.trim().toLowerCase()}`, u);
            }

            // Remove existing scoped records belonging exclusively to this client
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
              (d) =>
                !(
                  (d.quarryId !== undefined && oldQuarryIds.has(Number(d.quarryId))) ||
                  (d.surveyId !== undefined && oldSurveyIds.has(Number(d.surveyId))) ||
                  d.clientFolder === targetFolder
                )
            );
            nextStockpilePhotos = nextStockpilePhotos.filter(
              (p) =>
                !(
                  p.clientId === targetId ||
                  (p.surveyId !== undefined && oldSurveyIds.has(Number(p.surveyId))) ||
                  oldStockpileIds.has(Number(p.stockpileId))
                )
            );
            nextFlightPhotos = nextFlightPhotos.filter(
              (fp) => !(fp.clientId === targetId || oldSurveyIds.has(Number(fp.surveyId)))
            );
            nextZonePhotos = nextZonePhotos.filter(
              (zp) =>
                !(
                  zp.clientId === targetId ||
                  (zp.quarryId !== undefined && oldQuarryIds.has(Number(zp.quarryId))) ||
                  oldZoneIds.has(Number(zp.zoneId))
                )
            );
            nextFlightDxfs = nextFlightDxfs.filter(
              (o) =>
                !(
                  o.clientId === targetId ||
                  (o.quarryId !== undefined && oldQuarryIds.has(Number(o.quarryId))) ||
                  oldSurveyIds.has(Number(o.surveyId))
                )
            );
            delete materialsStore.byClient[String(targetId)];
          }

          // Compute live used sets & max IDs after removal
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
            val: nextDeliverables.reduce((m, d) => Math.max(m, Number(d.id) || 0), 0),
          };

          const targetClientId =
            isUpdatingExisting && match.matchedClient
              ? match.matchedClient.id
              : makeAllocatedId(
                  conflictMode === 'import_as_new' ? -1 : Number(bundle.client.id),
                  usedClientIds,
                  maxClientId
                );

          // Resolve unique code & name if importing side-by-side copy
          let finalCode = String(bundle.client.code || '').trim();
          let finalName = String(bundle.client.name || '').trim() || `Cliente ${targetClientId}`;
          if (conflictMode === 'import_as_new') {
            const existingCodesLower = new Set(
              nextClients.map((c) => String(c.code || '').trim().toLowerCase()).filter(Boolean)
            );
            const baseCode = finalCode || `C${100 + targetClientId}`;
            let candidateCode = existingCodesLower.has(baseCode.toLowerCase())
              ? `${baseCode}-R`
              : baseCode;
            let n = 2;
            while (existingCodesLower.has(candidateCode.toLowerCase())) {
              candidateCode = `${baseCode}-R${n++}`;
            }
            finalCode = candidateCode;
            if (
              nextClients.some(
                (c) => String(c.name || '').trim().toLowerCase() === finalName.toLowerCase()
              )
            ) {
              finalName = `${finalName} (Restaurado)`;
            }
          } else if (!finalCode) {
            finalCode = `C${100 + targetClientId}`;
          }

          const { clientFolder: targetClientFolder } = ensureClientDirectoryOnDisk(
            finalCode,
            finalName
          );

          const knownOldFolders = new Set<string>();
          knownOldFolders.add(buildClientFolderName(bundle.client.code, bundle.client.name));
          if (Array.isArray(bundle.manifest?.client && (bundle.manifest.client as { folderNames?: unknown }).folderNames)) {
            for (const fn of (bundle.manifest!.client as { folderNames: unknown[] }).folderNames) {
              if (typeof fn === 'string' && fn.trim()) {
                knownOldFolders.add(sanitizeFolderSegment(fn));
              }
            }
          }

          const restoredClientRecord: StoredClient = {
            ...bundle.client,
            id: targetClientId,
            code: finalCode,
            name: finalName,
          };
          // If logoUrl pointed to /api/clients/<oldId>/logo..., point to new clientId (or let sync resolve on disk)
          if (
            typeof restoredClientRecord.logoUrl === 'string' &&
            restoredClientRecord.logoUrl.startsWith('/api/clients/')
          ) {
            restoredClientRecord.logoUrl = `/api/clients/${targetClientId}/logo?v=${Date.now()}`;
          }

          if (isUpdatingExisting) {
            nextClients = nextClients.map((c) =>
              c.id === targetClientId ? restoredClientRecord : c
            );
          } else {
            nextClients.push(restoredClientRecord);
          }

          // Remap quarries -> zones -> surveys -> stockpiles
          const quarryIdMap = new Map<number, number>();
          for (const q of bundle.quarries) {
            const oldId = Number(q.id);
            const newId = makeAllocatedId(oldId, usedQuarryIds, maxQuarryId);
            quarryIdMap.set(oldId, newId);
            nextQuarries.push({ ...q, id: newId, clientId: targetClientId });
          }

          const zoneIdMap = new Map<number, number>();
          for (const z of bundle.zones) {
            const oldId = Number(z.id);
            const newId = makeAllocatedId(oldId, usedZoneIds, maxZoneId);
            zoneIdMap.set(oldId, newId);
            const mappedQuarryId = quarryIdMap.get(Number(z.quarryId)) ?? Number(z.quarryId);
            const nextZone: Zone = { ...z, id: newId, quarryId: mappedQuarryId };
            if (typeof nextZone.photoUrl === 'string' && nextZone.photoUrl.startsWith('/api/zone-photos/')) {
              nextZone.photoUrl = `/api/zone-photos/${newId}`;
            }
            nextZones.push(nextZone);
          }

          const surveyIdMap = new Map<number, number>();
          for (const s of bundle.surveys) {
            const oldId = Number(s.id);
            const newId = makeAllocatedId(oldId, usedSurveyIds, maxSurveyId);
            surveyIdMap.set(oldId, newId);
            const mappedPrimaryZone =
              s.zoneId !== undefined ? (zoneIdMap.get(Number(s.zoneId)) ?? Number(s.zoneId)) : undefined;
            const rawZoneIds = normalizeSurveyZoneIds(s);
            const mappedZoneIds = rawZoneIds.map((zid) => zoneIdMap.get(zid) ?? zid);

            let mappedZonePhotos: Survey['zonePhotos'] = s.zonePhotos;
            if (s.zonePhotos && typeof s.zonePhotos === 'object') {
              const nextZpMap: NonNullable<Survey['zonePhotos']> = {};
              for (const [kStr, val] of Object.entries(s.zonePhotos)) {
                const oldZid = Number(kStr);
                const newZid = zoneIdMap.get(oldZid) ?? oldZid;
                if (val) {
                  nextZpMap[newZid] = {
                    ...val,
                    zoneId: newZid,
                    ...(typeof val.photoUrl === 'string' && val.photoUrl.startsWith('/api/flight-photos/')
                      ? { photoUrl: `/api/flight-photos/${newId}?zoneId=${newZid}` }
                      : {}),
                  };
                }
              }
              mappedZonePhotos = nextZpMap;
            }

            const nextSurvey: Survey = {
              ...s,
              id: newId,
              ...(mappedPrimaryZone !== undefined ? { zoneId: mappedPrimaryZone } : {}),
              ...(mappedZoneIds.length > 0 ? { zoneIds: mappedZoneIds } : {}),
              ...(mappedZonePhotos ? { zonePhotos: mappedZonePhotos } : {}),
              ...(typeof s.photoUrl === 'string' && s.photoUrl.startsWith('/api/flight-photos/')
                ? { photoUrl: `/api/flight-photos/${newId}` }
                : {}),
            };
            nextSurveys.push(nextSurvey);
          }

          const stockpileIdMap = new Map<number, number>();
          for (const st of bundle.stockpiles) {
            const oldId = Number(st.id);
            const newId = makeAllocatedId(oldId, usedStockpileIds, maxStockpileId);
            stockpileIdMap.set(oldId, newId);
            const mappedSurveyId = surveyIdMap.get(Number(st.surveyId)) ?? Number(st.surveyId);
            const mappedZoneId =
              st.zoneId !== undefined ? (zoneIdMap.get(Number(st.zoneId)) ?? Number(st.zoneId)) : undefined;

            nextStockpiles.push({
              ...st,
              id: newId,
              surveyId: mappedSurveyId,
              ...(mappedZoneId !== undefined ? { zoneId: mappedZoneId } : {}),
              ...(typeof st.photoUrl === 'string' && st.photoUrl.startsWith('/api/stockpile-photos/')
                ? { photoUrl: `/api/stockpile-photos/${newId}` }
                : {}),
            });
          }

          // Restore custom materials if present
          if (
            bundle.materialsPayload?.usesCustomCatalog &&
            Array.isArray(bundle.materialsPayload.customMaterials)
          ) {
            materialsStore.byClient[String(targetClientId)] =
              bundle.materialsPayload.customMaterials;
          }

          // Restore users (preserving existing server passwordHash & directLink credentials where matched)
          const existingUsernamesLower = new Set(
            nextUsers.map((u) => String(u.username || '').trim().toLowerCase()).filter(Boolean)
          );
          const existingEmailsLower = new Set(
            nextUsers.map((u) => String(u.email || '').trim().toLowerCase()).filter(Boolean)
          );

          for (const u of bundle.users) {
            const newUserId = makeAllocatedId(
              conflictMode === 'import_as_new' ? -1 : Number(u.id),
              usedUserIds,
              maxUserId
            );
            const preserved =
              preservedUsersByKey.get(`id:${u.id}`) ||
              (u.username ? preservedUsersByKey.get(`un:${u.username.trim().toLowerCase()}`) : undefined) ||
              (u.email ? preservedUsersByKey.get(`em:${u.email.trim().toLowerCase()}`) : undefined);

            let safeUsername = String(u.username || '').trim();
            if (safeUsername && existingUsernamesLower.has(safeUsername.toLowerCase())) {
              let suffix = 2;
              while (existingUsernamesLower.has(`${safeUsername}_r${suffix}`.toLowerCase())) {
                suffix++;
              }
              safeUsername = `${safeUsername}_r${suffix}`;
              warnings.push(
                `Usuario "${u.username}" renombrado a "${safeUsername}" para evitar colisión.`
              );
            }
            if (safeUsername) existingUsernamesLower.add(safeUsername.toLowerCase());

            let safeEmail = String(u.email || '').trim();
            if (safeEmail && existingEmailsLower.has(safeEmail.toLowerCase())) {
              const atIdx = safeEmail.indexOf('@');
              const prefixPart = atIdx > 0 ? safeEmail.slice(0, atIdx) : safeEmail;
              const domainPart = atIdx > 0 ? safeEmail.slice(atIdx) : '';
              let suffix = 2;
              while (
                existingEmailsLower.has(`${prefixPart}+r${suffix}${domainPart}`.toLowerCase())
              ) {
                suffix++;
              }
              safeEmail = `${prefixPart}+r${suffix}${domainPart}`;
              warnings.push(
                `Email "${u.email}" ajustado a "${safeEmail}" para evitar colisión.`
              );
            }
            if (safeEmail) existingEmailsLower.add(safeEmail.toLowerCase());

            nextUsers.push({
              ...u,
              id: newUserId,
              clientId: targetClientId,
              role: 'client',
              username: safeUsername || `user${newUserId}`,
              email: safeEmail,
              ...(preserved?.passwordHash ? { passwordHash: preserved.passwordHash } : {}),
              ...(preserved?.directLinkTokenId
                ? {
                    directLinkTokenId: preserved.directLinkTokenId,
                    directLinkActivatedAt: preserved.directLinkActivatedAt,
                    directLinkValidityDays: preserved.directLinkValidityDays,
                    directLinkExpiresAt: preserved.directLinkExpiresAt,
                  }
                : {}),
            });
          }

          // Remap deliverable / photo / DXF indices
          for (const d of bundle.deliverables) {
            if (d.clientFolder) knownOldFolders.add(sanitizeFolderSegment(d.clientFolder));
            const newId = makeAllocatedId(
              conflictMode === 'import_as_new' ? -1 : Number(d.id),
              usedDeliverableIds,
              maxDeliverableId
            );
            const mappedQuarryId =
              d.quarryId !== undefined
                ? (quarryIdMap.get(Number(d.quarryId)) ?? Number(d.quarryId))
                : undefined;
            const mappedSurveyId =
              d.surveyId !== undefined
                ? (surveyIdMap.get(Number(d.surveyId)) ?? Number(d.surveyId))
                : undefined;
            const storedFileName = sanitizeFileName(
              d.storedFileName || path.basename(d.relativePath || d.fileName || `entregable_${newId}`)
            );
            const subFolder = d.flightSubFolder
              ? sanitizeFlightSubFolderSegment(d.flightSubFolder)
              : '';
            const nextRelativePath = subFolder
              ? `storage/${targetClientFolder}/${subFolder}/${storedFileName}`
              : `storage/${targetClientFolder}/${storedFileName}`;
            const nextShareUrl = subFolder
              ? `/files/${encodeURIComponent(targetClientFolder)}/${encodeURIComponent(subFolder)}/${encodeURIComponent(storedFileName)}`
              : `/files/${encodeURIComponent(targetClientFolder)}/${encodeURIComponent(storedFileName)}`;
            const nextFileUrl =
              d.isServerStored || (typeof d.fileUrl === 'string' && d.fileUrl.startsWith('/api/deliverables/'))
                ? `/api/deliverables/${newId}/download`
                : d.fileUrl;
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
              ...(mappedQuarryId !== undefined ? { quarryId: mappedQuarryId } : {}),
              ...(mappedSurveyId !== undefined ? { surveyId: mappedSurveyId } : {}),
            });
          }

          for (const p of bundle.stockpilePhotos) {
            if (p.clientFolder) knownOldFolders.add(sanitizeFolderSegment(p.clientFolder));
            const mappedStockpileId =
              stockpileIdMap.get(Number(p.stockpileId)) ?? Number(p.stockpileId);
            const mappedSurveyId =
              p.surveyId !== undefined
                ? (surveyIdMap.get(Number(p.surveyId)) ?? Number(p.surveyId))
                : undefined;
            const storedFileName = sanitizeFileName(
              p.storedFileName || path.basename(p.relativePath || p.fileName || 'foto_acopio.jpg')
            );
            const subFolder = p.flightSubFolder
              ? sanitizeFlightSubFolderSegment(p.flightSubFolder)
              : '';
            const nextRelativePath = subFolder
              ? `storage/${targetClientFolder}/${subFolder}/imagenes_acopios/${storedFileName}`
              : `storage/${targetClientFolder}/imagenes_acopios/${storedFileName}`;
            nextStockpilePhotos.push({
              ...p,
              clientId: targetClientId,
              clientCode: finalCode,
              clientName: finalName,
              clientFolder: targetClientFolder,
              stockpileId: mappedStockpileId,
              storedFileName,
              relativePath: nextRelativePath,
              ...(mappedSurveyId !== undefined ? { surveyId: mappedSurveyId } : {}),
              photoUrl: `/api/stockpile-photos/${mappedStockpileId}`,
            });
          }

          for (const fp of bundle.flightPhotos) {
            if (fp.clientFolder) knownOldFolders.add(sanitizeFolderSegment(fp.clientFolder));
            const mappedSurveyId = surveyIdMap.get(Number(fp.surveyId)) ?? Number(fp.surveyId);
            const mappedZoneId =
              fp.zoneId !== undefined && fp.zoneId !== null
                ? (zoneIdMap.get(Number(fp.zoneId)) ?? Number(fp.zoneId))
                : fp.zoneId;
            const storedFileName = sanitizeFileName(
              fp.storedFileName || path.basename(fp.relativePath || fp.fileName || 'foto_vuelo.jpg')
            );
            const subFolder = fp.flightSubFolder
              ? sanitizeFlightSubFolderSegment(fp.flightSubFolder)
              : '';
            const nextRelativePath = subFolder
              ? `storage/${targetClientFolder}/${subFolder}/imagenes_vuelo/${storedFileName}`
              : `storage/${targetClientFolder}/imagenes_vuelo/${storedFileName}`;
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
              photoUrl:
                mappedZoneId !== undefined && mappedZoneId !== null
                  ? `/api/flight-photos/${mappedSurveyId}?zoneId=${mappedZoneId}`
                  : `/api/flight-photos/${mappedSurveyId}`,
            });
          }

          for (const zp of bundle.zonePhotos) {
            if (zp.clientFolder) knownOldFolders.add(sanitizeFolderSegment(zp.clientFolder));
            const mappedZoneId = zoneIdMap.get(Number(zp.zoneId)) ?? Number(zp.zoneId);
            const mappedQuarryId =
              zp.quarryId !== undefined
                ? (quarryIdMap.get(Number(zp.quarryId)) ?? Number(zp.quarryId))
                : undefined;
            const storedFileName = sanitizeFileName(
              zp.storedFileName || path.basename(zp.relativePath || zp.fileName || 'foto_zona.jpg')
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
              ...(mappedQuarryId !== undefined ? { quarryId: mappedQuarryId } : {}),
              photoUrl: `/api/zone-photos/${mappedZoneId}`,
            });
          }

          for (const o of bundle.flightDxfs) {
            if (o.clientFolder) knownOldFolders.add(sanitizeFolderSegment(o.clientFolder));
            const mappedSurveyId = surveyIdMap.get(Number(o.surveyId)) ?? Number(o.surveyId);
            const mappedQuarryId =
              o.quarryId !== undefined
                ? (quarryIdMap.get(Number(o.quarryId)) ?? Number(o.quarryId))
                : undefined;
            const storedFileName = sanitizeFileName(
              o.storedFileName || path.basename(o.relativePath || o.fileName || 'acopios.dxf')
            );
            const subFolder = o.flightSubFolder
              ? sanitizeFlightSubFolderSegment(o.flightSubFolder)
              : '';
            const nextRelativePath = subFolder
              ? `storage/${targetClientFolder}/${subFolder}/dxf_acopios/${storedFileName}`
              : `storage/${targetClientFolder}/dxf_acopios/${storedFileName}`;
            const mappedPolygons = Array.isArray(o.polygons)
              ? o.polygons.map((poly) => ({
                  ...poly,
                  ...(poly.stockpileId !== undefined && poly.stockpileId !== null
                    ? { stockpileId: stockpileIdMap.get(Number(poly.stockpileId)) ?? poly.stockpileId }
                    : {}),
                }))
              : o.polygons;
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
              ...(mappedQuarryId !== undefined ? { quarryId: mappedQuarryId } : {}),
            });
          }

          extractionTargetsByPrefix.set(bundle.archivePrefix, {
            archivePrefix: bundle.archivePrefix,
            targetClientId,
            targetClientFolder,
            knownOldFolders,
          });

          restoredClientsSummary.push({
            originalClientId: bundle.client.id,
            restoredClientId: targetClientId,
            code: finalCode,
            name: finalName,
            action: isUpdatingExisting ? 'updated' : 'created',
            clientFolder: targetClientFolder,
            counts: {
              users: bundle.users.length,
              quarries: bundle.quarries.length,
              zones: bundle.zones.length,
              surveys: bundle.surveys.length,
              stockpiles: bundle.stockpiles.length,
              deliverables: bundle.deliverables.length,
              photos:
                bundle.stockpilePhotos.length +
                bundle.flightPhotos.length +
                bundle.zonePhotos.length,
              dxfs: bundle.flightDxfs.length,
            },
          });
        }

        // Physical file extraction pass (only when at least 1 client is being restored)
        let restoredFilesCount = 0;
        let restoredBytes = 0;

        if (extractionTargetsByPrefix.size > 0) {
          await new Promise<void>((resolve, reject) => {
            yauzl.open(zipFilePath, { lazyEntries: true, decodeStrings: true }, (openErr, zipfile) => {
              if (openErr || !zipfile) {
                reject(openErr || new Error('No se pudo abrir el ZIP para extraer archivos.'));
                return;
              }

              let settled = false;
              const fail = (err: Error) => {
                if (settled) return;
                settled = true;
                try {
                  zipfile.close();
                } catch {
                  // ignore
                }
                reject(err);
              };

              zipfile.readEntry();

              zipfile.on('entry', (entry: yauzl.Entry) => {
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
                if (!target || !parsedLoc.subPath.startsWith('archivos/')) {
                  zipfile.readEntry();
                  return;
                }

                const relArchivos = parsedLoc.subPath.slice('archivos/'.length);
                const segments = relArchivos.split('/').filter(Boolean);
                if (segments.length < 2) {
                  zipfile.readEntry();
                  return;
                }

                const categorySeg = segments[0];
                const restSegs = segments.slice(1);
                const rawFileName = restSegs[restSegs.length - 1];
                const safeFile = sanitizeFileName(rawFileName);
                const subDirSegs = restSegs
                  .slice(0, -1)
                  .map((seg) => sanitizeFlightSubFolderSegment(seg));

                let destPath: string | null = null;
                let isLogoEntry = false;

                if (categorySeg === 'logo') {
                  const ext = path.extname(safeFile).toLowerCase();
                  if (ALLOWED_CLIENT_LOGO_EXTENSIONS.has(ext)) {
                    const logoFileName = `logo${ext}`;
                    destPath = path.join(STORAGE_DIR, target.targetClientFolder, logoFileName);
                    isLogoEntry = true;
                  }
                } else if (categorySeg === 'entregables') {
                  destPath = path.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    safeFile
                  );
                } else if (categorySeg === 'imagenes_acopios') {
                  destPath = path.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    'imagenes_acopios',
                    safeFile
                  );
                } else if (categorySeg === 'imagenes_vuelo') {
                  destPath = path.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    'imagenes_vuelo',
                    safeFile
                  );
                } else if (categorySeg === 'imagenes_zonas') {
                  destPath = path.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    'imagenes_zonas',
                    safeFile
                  );
                } else if (categorySeg === 'dxf_3d') {
                  destPath = path.join(
                    STORAGE_DIR,
                    target.targetClientFolder,
                    ...subDirSegs,
                    'dxf_acopios',
                    safeFile
                  );
                } else if (categorySeg === 'storage') {
                  // Map archivos/storage/[vuelos/]<oldClientFolder>/... -> STORAGE_DIR/[vuelos/]<targetClientFolder>/...
                  const storageSegs = [...restSegs];
                  const isVuelosRoot = storageSegs[0] === 'vuelos' && storageSegs.length >= 3;
                  const oldFolderSeg = isVuelosRoot ? storageSegs[1] : storageSegs[0];
                  const innerSegs = isVuelosRoot ? storageSegs.slice(2) : storageSegs.slice(1);
                  if (innerSegs.length > 0 && oldFolderSeg) {
                    const sanitizedInner = innerSegs.map((s, idx) =>
                      idx === innerSegs.length - 1 ? sanitizeFileName(s) : sanitizeFlightSubFolderSegment(s)
                    );
                    destPath = isVuelosRoot
                      ? path.join(STORAGE_DIR, 'vuelos', target.targetClientFolder, ...sanitizedInner)
                      : path.join(STORAGE_DIR, target.targetClientFolder, ...sanitizedInner);
                  }
                }

                if (!destPath || !isPathInsideDir(destPath, STORAGE_DIR) || isProtectedStoragePath(destPath)) {
                  zipfile.readEntry();
                  return;
                }

                if (isLogoEntry && path.extname(destPath).toLowerCase() === '.svg') {
                  readZipEntryBuffer(zipfile, entry, MAX_CLIENT_LOGO_SVG_BYTES)
                    .then((svgBuf) => {
                      if (!isSvgBufferSafe(svgBuf)) {
                        warnings.push(`Logo SVG omitido por seguridad en ${target.targetClientFolder}.`);
                        zipfile.readEntry();
                        return;
                      }
                      fs.mkdirSync(path.dirname(destPath!), { recursive: true });
                      fs.writeFileSync(destPath!, svgBuf);
                      removeClientLogoFilesInDir(path.dirname(destPath!), path.basename(destPath!));
                      restoredFilesCount++;
                      restoredBytes += svgBuf.length;
                      target.restoredLogoUrl = `/api/clients/${target.targetClientId}/logo?v=${Date.now()}`;
                      zipfile.readEntry();
                    })
                    .catch(() => {
                      warnings.push(`No se pudo restaurar logo SVG para ${target.targetClientFolder}.`);
                      zipfile.readEntry();
                    });
                  return;
                }

                extractZipEntryToFile(zipfile, entry, destPath, MAX_DELIVERABLE_BYTES)
                  .then((bytesWritten) => {
                    if (isLogoEntry) {
                      removeClientLogoFilesInDir(path.dirname(destPath!), path.basename(destPath!));
                      target.restoredLogoUrl = `/api/clients/${target.targetClientId}/logo?v=${Date.now()}`;
                    }
                    restoredFilesCount++;
                    restoredBytes += bytesWritten;
                    zipfile.readEntry();
                  })
                  .catch((extractErr) => {
                    warnings.push(
                      `Omitido ${entry.fileName}: ${extractErr instanceof Error ? extractErr.message : 'error de escritura'}`
                    );
                    zipfile.readEntry();
                  });
              });

              zipfile.on('end', () => {
                if (!settled) {
                  settled = true;
                  resolve();
                }
              });

              zipfile.on('error', (zipErr) => {
                fail(zipErr instanceof Error ? zipErr : new Error('Error leyendo ZIP al restaurar.'));
              });
            });
          });

          // Update logoUrls if disk logos were extracted
          for (const t of extractionTargetsByPrefix.values()) {
            if (t.restoredLogoUrl) {
              nextClients = nextClients.map((c) =>
                c.id === t.targetClientId ? { ...c, logoUrl: t.restoredLogoUrl } : c
              );
            }
          }

          // Persist all updated stores atomically
          const clientsWithLogos = resolveClientsWithDiskLogos(nextClients);
          writeClients(clientsWithLogos);
          writeUsers(nextUsers, { allowDirectLinkMutation: true });
          writePortalData({
            quarries: nextQuarries,
            zones: nextZones,
            surveys: nextSurveys,
            stockpiles: nextStockpiles,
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
          warnings,
        });
      } catch (err: unknown) {
        res.status(500).json({
          error:
            err instanceof Error
              ? err.message
              : 'Error restaurando la copia de seguridad en el servidor.',
        });
      } finally {
        if (stagedEntryKey) {
          stagedRestores.delete(stagedEntryKey);
        }
        try {
          if (zipFilePath && isPathInsideDir(zipFilePath, RESTORE_STAGING_DIR) && fs.existsSync(zipFilePath)) {
            fs.unlinkSync(zipFilePath);
          }
        } catch {
          // ignore temp file cleanup
        }
      }
    }
  );

  // --------------------------------------------------------------------------
  // FRONTEND SERVING
  // --------------------------------------------------------------------------
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtmlPath = path.join(distDir, 'index.html');
    if (!fs.existsSync(indexHtmlPath)) {
      console.error(`[Startup] Missing frontend build at ${indexHtmlPath}. Run "npm run build" before starting in production.`);
    }
    app.use(
      express.static(distDir, {
        maxAge: '7d',
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('.html')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
          }
        },
      })
    );
    app.get('*', (req: Request, res: Response, next) => {
      if (req.path.startsWith('/api/') || req.path.startsWith('/files/')) {
        next();
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(indexHtmlPath);
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`INGEODRON server listening on http://0.0.0.0:${PORT}`);
    console.log(`Shared deliverables directory: ${STORAGE_DIR}`);
    console.log(`Client file isolation and authentication active.`);
  });

  const shutdown = (signal: string) => {
    console.log(`Received ${signal}, closing INGEODRON server...`);
    server.close(() => {
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 5000).unref();
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
