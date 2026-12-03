import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArchiveRestore,
  Building2,
  CheckCircle2,
  FileArchive,
  HardDriveDownload,
  RefreshCw,
  Search,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type { AppUser, Client, Quarry, Stockpile, Survey, Zone } from '../types.ts';
import { buildClientFolderName } from '../utils/folderUtils.ts';
import { localDataStore } from '../utils/localDataStore.ts';
import { surveyIntersectsZones } from '../utils/surveyZones.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';

interface ClientBackupRestorePanelProps {
  clients: Client[];
  users?: AppUser[];
  quarries: Quarry[];
  zones: Zone[];
  surveys: Survey[];
  stockpiles: Stockpile[];
  activeClient?: Client | null;
  onNotify: (title: string, msg: string, variant?: 'info' | 'success' | 'error') => void;
  onRefreshData: () => Promise<void> | void;
}

interface InspectedBackupClient {
  bundleKey: string;
  originalClientId: number;
  code: string;
  name: string;
  cif: string;
  matchStatus: 'exact_id' | 'matched_code_or_cif' | 'new_client';
  existingClient: {
    id: number;
    code: string;
    name: string;
    cif: string;
  } | null;
  counts: {
    users: number;
    quarries: number;
    zones: number;
    surveys: number;
    stockpiles: number;
    deliverables: number;
    stockpilePhotos: number;
    flightPhotos: number;
    zonePhotos: number;
    flightDxfOverlays: number;
    physicalFilesInZip: number;
    physicalFilesBytes: number;
  };
}

interface InspectedBackupResponse {
  stagingId: string;
  fileName: string;
  fileSizeBytes: number;
  format: 'single' | 'multi';
  generatedAt: string | null;
  warnings: string[];
  clients: InspectedBackupClient[];
}

interface RestoreResultResponse {
  ok: boolean;
  format: 'single' | 'multi';
  generatedAt: string | null;
  restoredClients: Array<{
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
  }>;
  skippedClients: Array<{
    code: string;
    name: string;
    reason: string;
  }>;
  restoredFilesCount: number;
  restoredBytes: number;
  warnings: string[];
}

type RestoreConflictMode = 'update_existing' | 'skip_existing' | 'import_as_new';

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  const mb = kb / 1024;
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}

function getAdminAuthHeaders(extra: Record<string, string> = {}): Record<string, string> {
  const token = typeof window !== 'undefined' ? localStorage.getItem('ingeodron_token') : null;
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

export const ClientBackupRestorePanel: React.FC<ClientBackupRestorePanelProps> = ({
  clients,
  users = [],
  quarries,
  zones,
  surveys,
  stockpiles,
  activeClient = null,
  onNotify,
  onRefreshData,
}) => {
  // --- BACKUP (EXPORT) STATE ---
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedClientIds, setSelectedClientIds] = useState<number[]>(() =>
    activeClient ? [activeClient.id] : []
  );
  const [backingUpRowClientId, setBackingUpRowClientId] = useState<number | null>(null);
  const [isBulkBackingUp, setIsBulkBackingUp] = useState(false);

  // --- RESTORE (IMPORT) STATE ---
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDraggingZip, setIsDraggingZip] = useState(false);
  const [isInspectingZip, setIsInspectingZip] = useState(false);
  const [isRestoringZip, setIsRestoringZip] = useState(false);
  const [inspectedBackup, setInspectedBackup] = useState<InspectedBackupResponse | null>(null);
  const [selectedRestoreKeys, setSelectedRestoreKeys] = useState<string[]>([]);
  const [conflictMode, setConflictMode] = useState<RestoreConflictMode>('update_existing');
  const [restoreResult, setRestoreResult] = useState<RestoreResultResponse | null>(null);
  const [restoreError, setRestoreError] = useState<string>('');
  const [confirmRestoreOpen, setConfirmRestoreOpen] = useState(false);

  const isAnyBackupBusy = backingUpRowClientId !== null || isBulkBackingUp;

  const validSelectedBackupIds = useMemo(
    () => selectedClientIds.filter((id) => clients.some((c) => c.id === id)),
    [selectedClientIds, clients]
  );

  const filteredClients = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        (c.code || '').toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        c.cif.toLowerCase().includes(q) ||
        c.contactName.toLowerCase().includes(q)
    );
  }, [clients, searchTerm]);

  const clientStatsMap = useMemo(() => {
    const map = new Map<
      number,
      { quarriesCount: number; surveysCount: number; stockpilesCount: number; usersCount: number }
    >();
    for (const c of clients) {
      const cQuarries = quarries.filter((q) => q.clientId === c.id);
      const qSet = new Set(cQuarries.map((q) => q.id));
      const cZones = zones.filter((z) => qSet.has(z.quarryId));
      const zSet = new Set(cZones.map((z) => z.id));
      const cSurveys = surveys.filter((s) => surveyIntersectsZones(s, zSet));
      const sSet = new Set(cSurveys.map((s) => s.id));
      const cStockpiles = stockpiles.filter((st) => sSet.has(st.surveyId));
      const cUsers = users.filter((u) => u.clientId === c.id);
      map.set(c.id, {
        quarriesCount: cQuarries.length,
        surveysCount: cSurveys.length,
        stockpilesCount: cStockpiles.length,
        usersCount: cUsers.length,
      });
    }
    return map;
  }, [clients, quarries, zones, surveys, stockpiles, users]);

  const toggleClientSelection = (clientId: number) => {
    setSelectedClientIds((prev) =>
      prev.includes(clientId) ? prev.filter((id) => id !== clientId) : [...prev, clientId]
    );
  };

  const visibleClientIds = filteredClients.map((c) => c.id);
  const selectedSet = new Set(validSelectedBackupIds);
  const visibleSelectedCount = visibleClientIds.filter((id) => selectedSet.has(id)).length;
  const allVisibleSelected =
    visibleClientIds.length > 0 && visibleSelectedCount === visibleClientIds.length;
  const someVisibleSelected =
    visibleSelectedCount > 0 && visibleSelectedCount < visibleClientIds.length;

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const vSet = new Set(visibleClientIds);
      setSelectedClientIds((prev) => prev.filter((id) => !vSet.has(id)));
    } else {
      setSelectedClientIds((prev) => Array.from(new Set([...prev, ...visibleClientIds])));
    }
  };

  const downloadClientsBackupArchive = async (
    targetClients: Client[],
    options?: { singleRowId?: number }
  ) => {
    if (targetClients.length === 0 || isAnyBackupBusy) return;
    if (options?.singleRowId !== undefined) {
      setBackingUpRowClientId(options.singleRowId);
    } else {
      setIsBulkBackingUp(true);
    }

    try {
      await localDataStore.flushPendingSync().catch(() => {});

      const isSingle = targetClients.length === 1;
      const resp = isSingle
        ? await fetch(`/api/clients/${targetClients[0].id}/backup`, {
            method: 'GET',
            headers: getAdminAuthHeaders(),
          })
        : await fetch('/api/clients/backup', {
            method: 'POST',
            headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
            body: JSON.stringify({ clientIds: targetClients.map((c) => c.id) }),
          });

      if (!resp.ok) {
        const errPayload = await resp.json().catch(() => null);
        onNotify(
          'Error en Copia de Seguridad',
          errPayload?.error || 'No se pudo generar el archivo ZIP de copia de seguridad.',
          'error'
        );
        return;
      }

      const disposition = resp.headers.get('content-disposition') || '';
      const utf8Match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
      const asciiMatch = disposition.match(/filename="?([^";]+)"?/i);
      const dateSlug = new Date().toISOString().slice(0, 10);
      const fallbackName = isSingle
        ? `Backup_Cliente_${buildClientFolderName(
            targetClients[0].code,
            targetClients[0].name
          )}_${dateSlug}.zip`
        : targetClients.length === clients.length
          ? `Backup_Completo_Todos_Clientes_${targetClients.length}Empresas_${dateSlug}.zip`
          : `Backup_Clientes_${targetClients.length}Empresas_${dateSlug}.zip`;

      let fileName = fallbackName;
      if (utf8Match?.[1]) {
        try {
          fileName = decodeURIComponent(utf8Match[1]);
        } catch {
          fileName = fallbackName;
        }
      } else if (asciiMatch?.[1]) {
        fileName = asciiMatch[1];
      }

      const blob = await resp.blob();

      type SaveFilePickerFn = (options?: {
        suggestedName?: string;
        types?: Array<{ description?: string; accept: Record<string, string[]> }>;
      }) => Promise<{
        createWritable: () => Promise<{
          write: (data: Blob) => Promise<void>;
          close: () => Promise<void>;
        }>;
      }>;

      const winWithPicker = window as unknown as { showSaveFilePicker?: SaveFilePickerFn };
      let savedViaPicker = false;
      if (
        typeof window !== 'undefined' &&
        window.self === window.top &&
        typeof winWithPicker.showSaveFilePicker === 'function'
      ) {
        try {
          const handle = await winWithPicker.showSaveFilePicker({
            suggestedName: fileName,
            types: [
              {
                description: 'Archivo ZIP de copia de seguridad',
                accept: { 'application/zip': ['.zip'] },
              },
            ],
          });
          const writable = await handle.createWritable();
          await writable.write(blob);
          await writable.close();
          savedViaPicker = true;
        } catch (pickerErr: unknown) {
          if (pickerErr instanceof DOMException && pickerErr.name === 'AbortError') {
            return;
          }
        }
      }

      if (!savedViaPicker) {
        const blobUrl = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = blobUrl;
        link.download = fileName;
        link.style.display = 'none';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      }

      onNotify(
        'Copia de Seguridad Descargada',
        isSingle
          ? `Backup completo de "${targetClients[0].name}" (${fileName}) guardado correctamente.`
          : `Backup completo de ${targetClients.length} clientes (${fileName}) guardado correctamente.`,
        'success'
      );
    } catch {
      onNotify(
        'Error de Conexión',
        'No se pudo descargar la copia de seguridad desde el servidor.',
        'error'
      );
    } finally {
      setBackingUpRowClientId(null);
      setIsBulkBackingUp(false);
    }
  };

  const handleInspectZipFile = async (file: File | null) => {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.zip')) {
      setRestoreError('El archivo seleccionado debe tener extensión .zip.');
      return;
    }

    setRestoreError('');
    setRestoreResult(null);
    setInspectedBackup(null);
    setSelectedRestoreKeys([]);
    setIsInspectingZip(true);

    try {
      const formData = new FormData();
      formData.append('file', file);

      const resp = await fetch('/api/clients/backup/inspect', {
        method: 'POST',
        headers: getAdminAuthHeaders(),
        body: formData,
      });

      const payload = await resp.json().catch(() => null);
      if (!resp.ok || !payload) {
        setRestoreError(
          payload?.error || 'No se pudo leer o validar el archivo ZIP de copia de seguridad.'
        );
        return;
      }

      const inspected = payload as InspectedBackupResponse;
      setInspectedBackup(inspected);
      setSelectedRestoreKeys(inspected.clients.map((c) => c.bundleKey));
    } catch {
      setRestoreError('Error de conexión al analizar el archivo ZIP.');
    } finally {
      setIsInspectingZip(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  };

  const toggleRestoreKey = (bundleKey: string) => {
    setSelectedRestoreKeys((prev) =>
      prev.includes(bundleKey) ? prev.filter((k) => k !== bundleKey) : [...prev, bundleKey]
    );
  };

  const selectedRestoreClients = useMemo(() => {
    if (!inspectedBackup) return [];
    const keySet = new Set(selectedRestoreKeys);
    return inspectedBackup.clients.filter((c) => keySet.has(c.bundleKey));
  }, [inspectedBackup, selectedRestoreKeys]);

  const hasOverwriteTargets = useMemo(
    () =>
      conflictMode === 'update_existing' &&
      selectedRestoreClients.some((c) => c.existingClient !== null),
    [conflictMode, selectedRestoreClients]
  );

  const executeRestoreBackup = async () => {
    if (!inspectedBackup || selectedRestoreClients.length === 0 || isRestoringZip) return;
    setConfirmRestoreOpen(false);
    setIsRestoringZip(true);
    setRestoreError('');

    try {
      await localDataStore.flushPendingSync().catch(() => {});

      const resp = await fetch('/api/clients/backup/restore', {
        method: 'POST',
        headers: getAdminAuthHeaders({ 'Content-Type': 'application/json' }),
        body: JSON.stringify({
          stagingId: inspectedBackup.stagingId,
          selectedBundleKeys: selectedRestoreClients.map((c) => c.bundleKey),
          conflictMode,
        }),
      });

      const payload = await resp.json().catch(() => null);
      if (!resp.ok || !payload?.ok) {
        setRestoreError(payload?.error || 'Error restaurando la copia de seguridad.');
        return;
      }

      const result = payload as RestoreResultResponse;
      setRestoreResult(result);
      setInspectedBackup(null);
      setSelectedRestoreKeys([]);

      await Promise.resolve(onRefreshData());

      onNotify(
        'Restauración Completada',
        `Se restauraron ${result.restoredClients.length} cliente(s) y ${result.restoredFilesCount} archivo(s) físico(s).`,
        'success'
      );
    } catch {
      setRestoreError('Error de conexión durante la restauración del backup.');
    } finally {
      setIsRestoringZip(false);
    }
  };

  const handleRequestRestore = () => {
    if (!inspectedBackup || selectedRestoreClients.length === 0 || isRestoringZip) return;
    if (hasOverwriteTargets) {
      setConfirmRestoreOpen(true);
      return;
    }
    void executeRestoreBackup();
  };

  return (
    <div className="space-y-6">
      {/* SECTION 1: CREATE ZIP BACKUP */}
      <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-gray-800 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-gray-800 pb-4">
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <HardDriveDownload className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>7. Copias de Seguridad Completa (.zip con fecha)</span>
            </h2>
            <p className="text-xs text-gray-400">
              Selecciona uno, varios o todos los clientes para descargar un archivo <span className="font-mono text-emerald-300">.zip</span> con la fecha actual que incluye fichas, usuarios, explotaciones, zonas, vuelos, acopios, materiales, entregables, fotos y capas DXF 3D.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {clients.length > 0 && validSelectedBackupIds.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const idSet = new Set(validSelectedBackupIds);
                  void downloadClientsBackupArchive(clients.filter((c) => idSet.has(c.id)));
                }}
                disabled={isAnyBackupBusy}
                className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 disabled:cursor-wait whitespace-nowrap"
              >
                {isBulkBackingUp ? (
                  <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <HardDriveDownload className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isBulkBackingUp
                    ? 'Generando Backup...'
                    : `Descargar Backup (${validSelectedBackupIds.length}) .zip`}
                </span>
              </button>
            )}
            {clients.length > 0 && (
              <button
                type="button"
                onClick={() => void downloadClientsBackupArchive(clients)}
                disabled={isAnyBackupBusy}
                className="px-3.5 py-2 bg-[#0b0f17] hover:bg-emerald-500/15 text-emerald-300 border border-emerald-500/40 text-xs font-semibold rounded-lg inline-flex items-center gap-1.5 transition cursor-pointer disabled:opacity-50 disabled:cursor-wait whitespace-nowrap"
              >
                {isBulkBackingUp && validSelectedBackupIds.length === 0 ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin shrink-0" />
                ) : (
                  <HardDriveDownload className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>Backup Todos ({clients.length}) .zip</span>
              </button>
            )}
          </div>
        </div>

        {/* Search + quick selection bar */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <button
              type="button"
              onClick={toggleSelectAllVisible}
              disabled={filteredClients.length === 0}
              className="px-2.5 py-1.5 rounded-lg bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 font-medium transition cursor-pointer disabled:opacity-50"
            >
              {allVisibleSelected
                ? `Desmarcar visibles (${visibleClientIds.length})`
                : `Seleccionar visibles (${visibleClientIds.length})`}
            </button>
            {validSelectedBackupIds.length > 0 && (
              <button
                type="button"
                onClick={() => setSelectedClientIds([])}
                className="px-2.5 py-1.5 rounded-lg bg-gray-800/60 hover:bg-gray-700 text-gray-300 border border-gray-700 transition cursor-pointer"
              >
                Limpiar ({validSelectedBackupIds.length})
              </button>
            )}
            <span className="text-gray-400">
              {validSelectedBackupIds.length === 0
                ? 'Marca clientes o descarga todos directamente.'
                : `${validSelectedBackupIds.length} cliente(s) seleccionado(s).`}
            </span>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-3.5 h-3.5 text-gray-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Filtrar cliente por nombre, código o CIF..."
              className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-lg pl-8 pr-3 py-1.5 text-xs text-white placeholder-gray-500 outline-none"
            />
          </div>
        </div>

        {/* Clients Selection Table */}
        <div className="overflow-x-auto rounded-xl border border-gray-800">
          <table className="w-full text-left text-xs border-collapse">
            <thead>
              <tr className="bg-[#253657] border-b-2 border-b-emerald-400/60 text-white uppercase font-bold tracking-wider text-[11px]">
                <th className="w-10 px-3 py-2.5 text-center">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someVisibleSelected;
                    }}
                    onChange={toggleSelectAllVisible}
                    disabled={filteredClients.length === 0}
                    aria-label="Seleccionar todos los clientes visibles"
                    className="w-4 h-4 rounded border-gray-500 bg-[#0b0f17] cursor-pointer accent-emerald-500"
                  />
                </th>
                <th className="hidden sm:table-cell px-3 py-2.5">Código</th>
                <th className="px-3 py-2.5">Cliente / Razón Social</th>
                <th className="hidden md:table-cell px-3 py-2.5">NIF / CIF</th>
                <th className="hidden md:table-cell px-3 py-2.5 text-center">Explotaciones</th>
                <th className="hidden sm:table-cell px-3 py-2.5 text-center">Vuelos</th>
                <th className="hidden lg:table-cell px-3 py-2.5 text-center">Acopios</th>
                <th className="hidden lg:table-cell px-3 py-2.5 text-center">Usuarios</th>
                <th className="px-3 py-2.5 text-right">Backup Directo</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/70">
              {filteredClients.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-6 text-center text-gray-400">
                    No hay clientes que coincidan con la búsqueda.
                  </td>
                </tr>
              ) : (
                filteredClients.map((c) => {
                  const isSelected = selectedSet.has(c.id);
                  const stats = clientStatsMap.get(c.id) || {
                    quarriesCount: 0,
                    surveysCount: 0,
                    stockpilesCount: 0,
                    usersCount: 0,
                  };
                  return (
                    <tr
                      key={c.id}
                      onClick={() => toggleClientSelection(c.id)}
                      className={`transition cursor-pointer ${
                        isSelected
                          ? 'bg-emerald-950/35 hover:bg-emerald-950/50'
                          : 'odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a]'
                      }`}
                    >
                      <td
                        className="px-3 py-2.5 text-center"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleClientSelection(c.id)}
                          aria-label={`Seleccionar ${c.name}`}
                          className="w-4 h-4 rounded border-gray-600 bg-[#0b0f17] cursor-pointer accent-emerald-500"
                        />
                      </td>
                      <td className="hidden sm:table-cell px-3 py-2.5 font-mono font-semibold text-cyan-400 whitespace-nowrap">
                        {c.code || `C${100 + c.id}`}
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="flex items-center gap-2">
                          <Building2 className="w-4 h-4 text-blue-400 shrink-0" />
                          <div className="min-w-0">
                            <div className="font-semibold text-white truncate">{c.name}</div>
                            <div className="sm:hidden text-[10px] text-gray-400 font-mono">
                              {c.code || `C${100 + c.id}`} · {stats.surveysCount} vuelos ·{' '}
                              {stats.stockpilesCount} acopios
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="hidden md:table-cell px-3 py-2.5 font-mono text-cyan-300">
                        {c.cif || '—'}
                      </td>
                      <td className="hidden md:table-cell px-3 py-2.5 text-center font-mono text-gray-200">
                        {stats.quarriesCount}
                      </td>
                      <td className="hidden sm:table-cell px-3 py-2.5 text-center font-mono text-gray-200">
                        {stats.surveysCount}
                      </td>
                      <td className="hidden lg:table-cell px-3 py-2.5 text-center font-mono text-gray-200">
                        {stats.stockpilesCount}
                      </td>
                      <td className="hidden lg:table-cell px-3 py-2.5 text-center font-mono text-gray-200">
                        {stats.usersCount}
                      </td>
                      <td
                        className="px-3 py-2.5 text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <button
                          type="button"
                          onClick={() =>
                            void downloadClientsBackupArchive([c], { singleRowId: c.id })
                          }
                          disabled={isAnyBackupBusy}
                          className="px-2.5 py-1 bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 transition cursor-pointer disabled:opacity-50 disabled:cursor-wait"
                        >
                          {backingUpRowClientId === c.id ? (
                            <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <HardDriveDownload className="w-3.5 h-3.5" />
                          )}
                          <span>{backingUpRowClientId === c.id ? 'Generando...' : 'Backup .zip'}</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* SECTION 2: RESTORE FROM ZIP BACKUP */}
      <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-gray-800 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-800 pb-4">
          <div className="space-y-1">
            <h3 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
              <ArchiveRestore className="w-5 h-5 text-cyan-400 shrink-0" />
              <span>Restaurar desde Copia de Seguridad (.zip)</span>
            </h3>
            <p className="text-xs text-gray-400">
              Sube un archivo <span className="font-mono text-cyan-300">.zip</span> de copia de seguridad (de un cliente o multicliente) para inspeccionar su contenido y restaurar datos y archivos en el portal.
            </p>
          </div>
          {(inspectedBackup || restoreResult || restoreError) && (
            <button
              type="button"
              onClick={() => {
                setInspectedBackup(null);
                setSelectedRestoreKeys([]);
                setRestoreResult(null);
                setRestoreError('');
              }}
              className="px-3 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-300 border border-gray-700 rounded-lg text-xs inline-flex items-center gap-1 transition cursor-pointer self-start sm:self-auto"
            >
              <X className="w-3.5 h-3.5" />
              <span>Limpiar vista</span>
            </button>
          )}
        </div>

        {/* Dropzone / File Picker */}
        <label
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingZip(true);
          }}
          onDragLeave={() => setIsDraggingZip(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingZip(false);
            const dropped = e.dataTransfer.files?.[0] || null;
            void handleInspectZipFile(dropped);
          }}
          className={`flex flex-col items-center justify-center gap-2.5 p-6 rounded-xl border-2 border-dashed transition cursor-pointer text-center ${
            isDraggingZip
              ? 'border-cyan-400 bg-cyan-950/30'
              : 'border-gray-700 bg-[#0b0f17]/70 hover:border-cyan-500/60 hover:bg-[#0b0f17]'
          } ${isInspectingZip || isRestoringZip ? 'pointer-events-none opacity-60' : ''}`}
        >
          {isInspectingZip ? (
            <>
              <RefreshCw className="w-7 h-7 text-cyan-400 animate-spin" />
              <div className="text-xs font-semibold text-cyan-200">
                Analizando archivo ZIP de copia de seguridad...
              </div>
            </>
          ) : (
            <>
              <div className="w-11 h-11 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center">
                <Upload className="w-5 h-5 text-cyan-400" />
              </div>
              <div className="space-y-1">
                <div className="text-xs sm:text-sm font-semibold text-white">
                  Haz clic para elegir o arrastra aquí un archivo <span className="font-mono text-cyan-300">.zip</span> de backup
                </div>
                <div className="text-[11px] text-gray-400">
                  Compatible con copias individuales (<span className="font-mono">Backup_Cliente_*.zip</span>) y multicliente (<span className="font-mono">Backup_Clientes_*.zip</span>).
                </div>
              </div>
            </>
          )}
          <input
            ref={fileInputRef}
            type="file"
            accept=".zip,application/zip"
            className="hidden"
            onChange={(e) => void handleInspectZipFile(e.target.files?.[0] || null)}
          />
        </label>

        {/* Error banner */}
        {restoreError && (
          <div
            role="alert"
            className="p-3.5 rounded-xl bg-red-950/40 border border-red-500/50 flex items-start gap-2.5 text-xs text-red-200"
          >
            <AlertTriangle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
            <div>
              <p className="font-bold text-red-300">No se pudo procesar la copia de seguridad</p>
              <p className="mt-0.5">{restoreError}</p>
            </div>
          </div>
        )}

        {/* Inspection Preview & Restore Options */}
        {inspectedBackup && (
          <div className="space-y-4 bg-[#0b0f17]/80 border border-cyan-500/30 rounded-xl p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-3 text-xs">
              <div className="flex items-center gap-2 min-w-0">
                <FileArchive className="w-4 h-4 text-cyan-400 shrink-0" />
                <span className="font-bold text-white truncate">{inspectedBackup.fileName}</span>
                <span className="text-gray-400 font-mono">
                  ({formatBytesHuman(inspectedBackup.fileSizeBytes)})
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-[11px] text-gray-300">
                <span>
                  Tipo:{' '}
                  <strong className="text-cyan-300">
                    {inspectedBackup.format === 'multi'
                      ? `Multicliente (${inspectedBackup.clients.length} empresas)`
                      : 'Cliente individual'}
                  </strong>
                </span>
                {inspectedBackup.generatedAt && (
                  <span>
                    Fecha backup:{' '}
                    <strong className="text-white">
                      {formatDateEu(inspectedBackup.generatedAt.slice(0, 10))}
                    </strong>
                  </span>
                )}
              </div>
            </div>

            {/* Clients inside ZIP */}
            <div className="space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-gray-200">
                  Clientes incluidos en el archivo ({inspectedBackup.clients.length}):
                </span>
                {inspectedBackup.clients.length > 1 && (
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedRestoreKeys(
                        selectedRestoreKeys.length === inspectedBackup.clients.length
                          ? []
                          : inspectedBackup.clients.map((c) => c.bundleKey)
                      )
                    }
                    className="text-[11px] text-cyan-300 hover:text-cyan-200 underline cursor-pointer"
                  >
                    {selectedRestoreKeys.length === inspectedBackup.clients.length
                      ? 'Desmarcar todos'
                      : 'Marcar todos'}
                  </button>
                )}
              </div>

              <div className="space-y-2">
                {inspectedBackup.clients.map((bc) => {
                  const checked = selectedRestoreKeys.includes(bc.bundleKey);
                  const photosTotal =
                    bc.counts.stockpilePhotos + bc.counts.flightPhotos + bc.counts.zonePhotos;
                  return (
                    <label
                      key={bc.bundleKey}
                      className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 rounded-xl border transition cursor-pointer text-xs ${
                        checked
                          ? 'bg-cyan-950/30 border-cyan-500/45'
                          : 'bg-[#111827]/70 border-gray-800 hover:border-gray-700'
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => toggleRestoreKey(bc.bundleKey)}
                          className="w-4 h-4 mt-0.5 rounded border-gray-600 bg-[#0b0f17] cursor-pointer accent-cyan-500 shrink-0"
                        />
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-bold text-cyan-300">
                              {bc.code || `ID ${bc.originalClientId}`}
                            </span>
                            <span className="font-bold text-white">{bc.name}</span>
                            {bc.cif && (
                              <span className="font-mono text-[11px] text-gray-400">
                                ({bc.cif})
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-gray-400">
                            {bc.counts.quarries} explotaciones · {bc.counts.zones} zonas ·{' '}
                            {bc.counts.surveys} vuelos · {bc.counts.stockpiles} acopios ·{' '}
                            {bc.counts.users} usuarios · {bc.counts.deliverables} entregables ·{' '}
                            {photosTotal} fotos · {bc.counts.flightDxfOverlays} DXF ·{' '}
                            <span className="text-gray-200 font-medium">
                              {bc.counts.physicalFilesInZip} archivos (
                              {formatBytesHuman(bc.counts.physicalFilesBytes)})
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0 sm:text-right">
                        {bc.existingClient ? (
                          <span className="inline-block px-2 py-1 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-200 text-[11px] font-medium">
                            Coincide con existente ({bc.existingClient.code})
                          </span>
                        ) : (
                          <span className="inline-block px-2 py-1 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 text-[11px] font-medium">
                            Cliente nuevo / eliminado
                          </span>
                        )}
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>

            {/* Conflict Mode Selector */}
            <div className="space-y-2 pt-1">
              <div className="text-xs font-semibold text-gray-200">
                Modo de restauración si el cliente ya existe en el portal:
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs">
                <label
                  className={`p-3 rounded-xl border cursor-pointer transition space-y-1 ${
                    conflictMode === 'update_existing'
                      ? 'bg-emerald-950/35 border-emerald-500/50 text-white'
                      : 'bg-[#111827]/70 border-gray-800 text-gray-300 hover:border-gray-700'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <input
                      type="radio"
                      name="restore-conflict-mode"
                      checked={conflictMode === 'update_existing'}
                      onChange={() => setConflictMode('update_existing')}
                      className="accent-emerald-500 cursor-pointer"
                    />
                    <span>Actualizar existentes y crear nuevos</span>
                  </div>
                  <p className="text-[11px] text-gray-400">
                    Restaura los datos y archivos de los clientes coincidentes (conservando contraseñas actuales) y crea los que faltan.
                  </p>
                </label>

                <label
                  className={`p-3 rounded-xl border cursor-pointer transition space-y-1 ${
                    conflictMode === 'skip_existing'
                      ? 'bg-cyan-950/35 border-cyan-500/50 text-white'
                      : 'bg-[#111827]/70 border-gray-800 text-gray-300 hover:border-gray-700'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <input
                      type="radio"
                      name="restore-conflict-mode"
                      checked={conflictMode === 'skip_existing'}
                      onChange={() => setConflictMode('skip_existing')}
                      className="accent-cyan-500 cursor-pointer"
                    />
                    <span>Solo clientes nuevos o borrados</span>
                  </div>
                  <p className="text-[11px] text-gray-400">
                    No modifica los clientes que ya existen actualmente; solo restaura los que no estén en el portal.
                  </p>
                </label>

                <label
                  className={`p-3 rounded-xl border cursor-pointer transition space-y-1 ${
                    conflictMode === 'import_as_new'
                      ? 'bg-blue-950/35 border-blue-500/50 text-white'
                      : 'bg-[#111827]/70 border-gray-800 text-gray-300 hover:border-gray-700'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold">
                    <input
                      type="radio"
                      name="restore-conflict-mode"
                      checked={conflictMode === 'import_as_new'}
                      onChange={() => setConflictMode('import_as_new')}
                      className="accent-blue-500 cursor-pointer"
                    />
                    <span>Importar como copia nueva</span>
                  </div>
                  <p className="text-[11px] text-gray-400">
                    Crea clientes independientes con nuevos identificadores sin tocar los registros actuales.
                  </p>
                </label>
              </div>
            </div>

            {inspectedBackup.warnings.length > 0 && (
              <div className="p-3 rounded-lg bg-amber-950/35 border border-amber-500/40 text-[11px] text-amber-200 space-y-1">
                <div className="font-bold text-amber-300">Avisos detectados al analizar el ZIP:</div>
                {inspectedBackup.warnings.map((w, idx) => (
                  <div key={idx}>• {w}</div>
                ))}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-gray-800">
              <div className="flex items-center gap-1.5 text-[11px] text-gray-400">
                <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
                <span>Validación segura de rutas y almacenamiento activada.</span>
              </div>
              <button
                type="button"
                onClick={handleRequestRestore}
                disabled={selectedRestoreClients.length === 0 || isRestoringZip}
                className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold rounded-lg shadow inline-flex items-center gap-2 transition cursor-pointer disabled:opacity-50 disabled:cursor-wait"
              >
                {isRestoringZip ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <ArchiveRestore className="w-4 h-4" />
                )}
                <span>
                  {isRestoringZip
                    ? 'Restaurando copia...'
                    : `Restaurar ${selectedRestoreClients.length} cliente(s)`}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Restore Result Banner */}
        {restoreResult && (
          <div className="p-4 rounded-xl bg-emerald-950/35 border border-emerald-500/50 space-y-2.5 text-xs">
            <div className="flex items-center gap-2 text-emerald-300 font-bold text-sm">
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>Restauración completada correctamente</span>
            </div>
            <div className="text-gray-200">
              Clientes restaurados: <strong>{restoreResult.restoredClients.length}</strong> · Archivos
              físicos restaurados: <strong>{restoreResult.restoredFilesCount}</strong> (
              {formatBytesHuman(restoreResult.restoredBytes)})
            </div>
            {restoreResult.restoredClients.length > 0 && (
              <ul className="space-y-1 text-[11px] text-gray-300">
                {restoreResult.restoredClients.map((rc) => (
                  <li key={`${rc.restoredClientId}_${rc.code}`}>
                    • <strong className="text-white">{rc.code} — {rc.name}</strong> (
                    {rc.action === 'updated' ? 'actualizado' : 'creado'}): {rc.counts.quarries}{' '}
                    expl., {rc.counts.zones} zonas, {rc.counts.surveys} vuelos,{' '}
                    {rc.counts.stockpiles} acopios, {rc.counts.deliverables} entregables
                  </li>
                ))}
              </ul>
            )}
            {restoreResult.skippedClients.length > 0 && (
              <div className="text-[11px] text-amber-200 pt-1">
                Omitidos ({restoreResult.skippedClients.length}):{' '}
                {restoreResult.skippedClients.map((s) => `${s.name} (${s.reason})`).join(', ')}
              </div>
            )}
            {restoreResult.warnings.length > 0 && (
              <div className="text-[11px] text-amber-200 pt-1 space-y-0.5">
                {restoreResult.warnings.map((w, idx) => (
                  <div key={idx}>• {w}</div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      <ConfirmDialog
        open={confirmRestoreOpen}
        title="Confirmar Restauración de Clientes Existentes"
        message={`Vas a restaurar ${selectedRestoreClients.length} cliente(s) desde "${inspectedBackup?.fileName || 'backup.zip'}". Los clientes que ya existen en el portal actualizarán sus explotaciones, zonas, vuelos, acopios, entregables, fotos y materiales con la información del backup (conservando las contraseñas actuales).`}
        confirmLabel="Confirmar y Restaurar"
        variant="danger"
        onConfirm={() => void executeRestoreBackup()}
        onCancel={() => setConfirmRestoreOpen(false)}
      />
    </div>
  );
};
