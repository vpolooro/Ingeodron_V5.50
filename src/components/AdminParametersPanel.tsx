import React, { useEffect, useMemo, useState } from 'react';
import {
  Sliders,
  Plus,
  Edit,
  Trash2,
  Search,
  RotateCcw,
  X,
  CheckCircle,
  Layers,
  FileCode2,
  Building2,
  Copy,
  HardDriveDownload,
} from 'lucide-react';
import {
  MATERIALS_UPDATED_EVENT,
  MaterialDensityEntry,
  copyClientMaterialDensityCatalog,
  deleteClientMaterialDensityEntries,
  deleteClientMaterialDensityEntry,
  formatDefaultMaterialDisplayName,
  formatMaterialDisplayName,
  getClientMaterialDensityCatalog,
  getMaterialCategories,
  hasCustomClientMaterialCatalog,
  resetClientMaterialDensityCatalog,
  upsertClientMaterialDensityEntry,
} from '../utils/materialDensities.ts';
import { formatEsNumber } from '../utils/numberFormat.ts';
import { ConfirmDialog } from './ConfirmDialog.tsx';
import { FlightDxfManager } from './FlightDxfManager.tsx';
import { ClientBackupRestorePanel } from './ClientBackupRestorePanel.tsx';
import { SortableTh } from './SortableTh.tsx';
import { SortState, sortRowsBy, toggleSortState } from '../utils/tableSortUtils.ts';
import type { AppUser, Client, FlightDxfOverlay, Quarry, Stockpile, Survey, Zone } from '../types.ts';

interface AdminParametersPanelProps {
  onNotify: (title: string, msg: string, variant?: 'info' | 'success' | 'error') => void;
  clients?: Client[];
  users?: AppUser[];
  quarries?: Quarry[];
  zones?: Zone[];
  surveys?: Survey[];
  stockpiles?: Stockpile[];
  dxfOverlays?: FlightDxfOverlay[];
  activeClient?: Client | null;
  activeQuarry?: Quarry | null;
  activeFlight?: Survey;
  onDxfOverlaySaved?: (overlay: FlightDxfOverlay) => void;
  onDxfOverlayDeleted?: (surveyId: number) => void;
  onRefreshData?: () => Promise<void> | void;
  initialSection?: 'materials' | 'dxf' | 'backup';
}

const MATERIAL_COLOR_SWATCHES = [
  '#eab308',
  '#8b5cf6',
  '#06b6d4',
  '#f59e0b',
  '#f43f5e',
  '#84cc16',
  '#10b981',
  '#3b82f6',
] as const;

interface MaterialFormState {
  id?: string;
  category: string;
  name: string;
  displayName: string;
  defaultDensity: string;
  costPerTonEur: string;
  note: string;
  color: string;
}

const EMPTY_FORM: MaterialFormState = {
  category: 'Caliza',
  name: '',
  displayName: '',
  defaultDensity: '1.58',
  costPerTonEur: '',
  note: '',
  color: '#eab308',
};

export const AdminParametersPanel: React.FC<AdminParametersPanelProps> = ({
  onNotify,
  clients = [],
  users = [],
  quarries = [],
  zones = [],
  surveys = [],
  stockpiles = [],
  dxfOverlays = [],
  activeClient = null,
  activeQuarry = null,
  activeFlight,
  onDxfOverlaySaved,
  onDxfOverlayDeleted,
  onRefreshData,
  initialSection = 'materials',
}) => {
  const [activeSubTab, setActiveSubTab] = useState<'materials' | 'dxf' | 'backup'>(initialSection);
  useEffect(() => {
    setActiveSubTab(initialSection);
  }, [initialSection]);

  const [selectedClientId, setSelectedClientId] = useState<number>(
    () => activeClient?.id || clients[0]?.id || 0
  );

  useEffect(() => {
    if (clients.length === 0) {
      setSelectedClientId(0);
      return;
    }
    if (!clients.some((c) => c.id === selectedClientId)) {
      setSelectedClientId(activeClient?.id && clients.some((c) => c.id === activeClient.id) ? activeClient.id : clients[0].id);
    }
  }, [clients, activeClient?.id, selectedClientId]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) || null,
    [clients, selectedClientId]
  );

  const [copySourceClientId, setCopySourceClientId] = useState<number>(0);
  useEffect(() => {
    const other = clients.find((c) => c.id !== selectedClientId);
    if (!other) {
      setCopySourceClientId(0);
    } else if (!clients.some((c) => c.id === copySourceClientId && c.id !== selectedClientId)) {
      setCopySourceClientId(other.id);
    }
  }, [clients, selectedClientId, copySourceClientId]);

  const [materials, setMaterials] = useState<MaterialDensityEntry[]>(() =>
    getClientMaterialDensityCatalog(activeClient?.id || clients[0]?.id || 0)
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('all');
  const [tableSort, setTableSort] = useState<SortState<string> | null>(null);
  const [selectedMaterialIds, setSelectedMaterialIds] = useState<string[]>([]);

  const [showModal, setShowModal] = useState(false);
  const [formState, setFormState] = useState<MaterialFormState>(EMPTY_FORM);
  const [confirmState, setConfirmState] = useState<{
    open: boolean;
    title: string;
    message: string;
    confirmLabel: string;
    onConfirm: () => void;
  }>({
    open: false,
    title: '',
    message: '',
    confirmLabel: 'Confirmar',
    onConfirm: () => {},
  });

  useEffect(() => {
    setMaterials(getClientMaterialDensityCatalog(selectedClientId));
    setCategoryFilter('all');
    setSelectedMaterialIds([]);
  }, [selectedClientId]);

  useEffect(() => {
    const sync = () => setMaterials(getClientMaterialDensityCatalog(selectedClientId));
    window.addEventListener(MATERIALS_UPDATED_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(MATERIALS_UPDATED_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [selectedClientId]);

  useEffect(() => {
    const validIds = new Set(materials.map((m) => m.id));
    setSelectedMaterialIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
  }, [materials]);

  const syncServerMaterials = async (clientId: number, nextList: MaterialDensityEntry[]) => {
    if (!clientId || clientId <= 0) return;
    try {
      const token = typeof window !== 'undefined' ? localStorage.getItem('ingeodron_token') : null;
      await fetch('/api/materials/sync', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify({ clientId, materials: nextList }),
      });
    } catch {
      // Non-blocking when offline
    }
  };

  const categories = useMemo(() => getMaterialCategories(materials), [materials]);

  const filteredMaterials = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return materials.filter((item) => {
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (!q) return true;
      return (
        item.name.toLowerCase().includes(q) ||
        item.category.toLowerCase().includes(q) ||
        formatMaterialDisplayName(item).toLowerCase().includes(q) ||
        item.note.toLowerCase().includes(q)
      );
    });
  }, [materials, searchQuery, categoryFilter]);

  const sortedMaterials = useMemo(() => {
    return sortRowsBy(filteredMaterials, tableSort, (item, key) => {
      switch (key) {
        case 'category':
          return item.category;
        case 'name':
          return item.name;
        case 'displayName':
          return formatMaterialDisplayName(item);
        case 'defaultDensity':
          return item.defaultDensity;
        case 'costPerTonEur':
          return item.costPerTonEur;
        case 'note':
          return item.note;
        default:
          return '';
      }
    });
  }, [filteredMaterials, tableSort]);

  const handleTableSort = (key: string) => {
    setTableSort((prev) => toggleSortState(prev, key));
  };

  const selectedIdSet = useMemo(() => new Set(selectedMaterialIds), [selectedMaterialIds]);
  const visibleSelectedCount = useMemo(
    () => sortedMaterials.filter((item) => selectedIdSet.has(item.id)).length,
    [sortedMaterials, selectedIdSet]
  );
  const allVisibleSelected =
    sortedMaterials.length > 0 && visibleSelectedCount === sortedMaterials.length;
  const someVisibleSelected = visibleSelectedCount > 0 && !allVisibleSelected;

  const handleToggleSelectMaterial = (id: string) => {
    setSelectedMaterialIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleToggleSelectAllVisible = () => {
    const visibleIds = sortedMaterials.map((item) => item.id);
    if (visibleIds.length === 0) return;
    if (allVisibleSelected) {
      const visibleSet = new Set(visibleIds);
      setSelectedMaterialIds((prev) => prev.filter((id) => !visibleSet.has(id)));
    } else {
      setSelectedMaterialIds((prev) => {
        const merged = new Set(prev);
        visibleIds.forEach((id) => merged.add(id));
        return Array.from(merged);
      });
    }
  };

  const avgDensity = useMemo(() => {
    if (materials.length === 0) return 0;
    const sum = materials.reduce((acc, m) => acc + (m.defaultDensity || 0), 0);
    return sum / materials.length;
  }, [materials]);

  const handleOpenCreate = () => {
    if (!selectedClientId) {
      onNotify('Cliente Requerido', 'Selecciona un cliente antes de crear materiales.', 'error');
      return;
    }
    setFormState({
      ...EMPTY_FORM,
      category: categoryFilter !== 'all' ? categoryFilter : categories[0] || 'Caliza',
    });
    setShowModal(true);
  };

  const handleOpenEdit = (entry: MaterialDensityEntry) => {
    setFormState({
      id: entry.id,
      category: entry.category,
      name: entry.name,
      displayName: formatMaterialDisplayName(entry),
      defaultDensity: entry.defaultDensity.toFixed(2),
      costPerTonEur:
        typeof entry.costPerTonEur === 'number' &&
        Number.isFinite(entry.costPerTonEur) &&
        entry.costPerTonEur >= 0
          ? String(entry.costPerTonEur)
          : '',
      note: entry.note,
      color: entry.color || '#eab308',
    });
    setShowModal(true);
  };

  const handleSaveMaterial = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedClientId) {
      onNotify('Cliente Requerido', 'Selecciona un cliente antes de guardar materiales.', 'error');
      return;
    }
    const cleanCategory = formState.category.trim();
    const cleanName = formState.name.trim();
    if (!cleanCategory || !cleanName) {
      onNotify(
        'Datos Incompletos',
        'Indica la categoría y el nombre del material antes de guardar.',
        'error'
      );
      return;
    }

    const defVal = parseFloat(formState.defaultDensity.replace(',', '.'));

    if (!Number.isFinite(defVal) || defVal <= 0) {
      onNotify(
        'Densidad Inválida',
        'Introduce un valor numérico positivo válido para la densidad aparente.',
        'error'
      );
      return;
    }

    const rawCost = String(formState.costPerTonEur ?? '').trim().replace(',', '.');
    const parsedCost = rawCost === '' ? NaN : Number(rawCost);
    if (rawCost !== '' && (!Number.isFinite(parsedCost) || parsedCost < 0)) {
      onNotify(
        'Coste Inválido',
        'Introduce un coste válido mayor o igual que 0 €/t o deja el campo vacío.',
        'error'
      );
      return;
    }
    const cleanCost =
      rawCost !== '' && Number.isFinite(parsedCost) && parsedCost >= 0
        ? Math.round(parsedCost * 100) / 100
        : undefined;

    const safeDefault = Math.max(0.1, Math.min(10, Math.round(defVal * 100) / 100));

    const cleanDisplayName = formState.displayName.trim();
    const autoDefaultDisplayName = formatDefaultMaterialDisplayName(cleanCategory, cleanName);

    const updatedList = upsertClientMaterialDensityEntry(selectedClientId, {
      id: formState.id,
      category: cleanCategory,
      name: cleanName,
      displayName:
        cleanDisplayName && cleanDisplayName !== autoDefaultDisplayName
          ? cleanDisplayName
          : undefined,
      defaultDensity: safeDefault,
      costPerTonEur: cleanCost,
      note: formState.note.trim(),
      color: formState.color || '#eab308',
    });

    setMaterials(updatedList);
    await syncServerMaterials(selectedClientId, updatedList);
    setShowModal(false);

    const clientLabel = selectedClient ? selectedClient.name : `Cliente #${selectedClientId}`;
    onNotify(
      formState.id ? 'Material Actualizado' : 'Nuevo Material Creado',
      `${cleanCategory} · ${cleanName} guardado exclusivamente para ${clientLabel}.`,
      'success'
    );
  };

  const handleRequestDelete = (entry: MaterialDensityEntry) => {
    if (!selectedClientId) return;
    const clientLabel = selectedClient ? selectedClient.name : `Cliente #${selectedClientId}`;
    setConfirmState({
      open: true,
      title: `Eliminar Material de ${clientLabel}`,
      message: `¿Eliminar "${entry.name}" (${entry.category}) de la lista de materiales de "${clientLabel}"? Los acopios ya existentes mantendrán su valor actual y no afectará a otros clientes.`,
      confirmLabel: 'Eliminar material',
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, open: false }));
        const updatedList = deleteClientMaterialDensityEntry(selectedClientId, entry.id);
        setMaterials(updatedList);
        setSelectedMaterialIds((prev) => prev.filter((id) => id !== entry.id));
        await syncServerMaterials(selectedClientId, updatedList);
        onNotify(
          'Material Eliminado',
          `"${entry.name}" eliminado del catálogo de ${clientLabel}.`,
          'success'
        );
      },
    });
  };

  const handleRequestBulkDelete = () => {
    if (!selectedClientId || selectedMaterialIds.length === 0) return;
    const count = selectedMaterialIds.length;
    const idsToDelete = [...selectedMaterialIds];
    const clientLabel = selectedClient ? selectedClient.name : `Cliente #${selectedClientId}`;
    setConfirmState({
      open: true,
      title:
        count === 1
          ? `Eliminar 1 Material de ${clientLabel}`
          : `Eliminar ${count} Materiales de ${clientLabel}`,
      message:
        count === 1
          ? `¿Eliminar el material seleccionado de la lista de "${clientLabel}"? Los acopios ya existentes mantendrán su valor actual y no afectará a otros clientes.`
          : `¿Eliminar los ${count} materiales seleccionados de la lista de "${clientLabel}"? Los acopios ya existentes mantendrán su valor actual y no afectará a otros clientes.`,
      confirmLabel: count === 1 ? 'Eliminar 1 material' : `Eliminar ${count} materiales`,
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, open: false }));
        const updatedList = deleteClientMaterialDensityEntries(selectedClientId, idsToDelete);
        setMaterials(updatedList);
        setSelectedMaterialIds([]);
        await syncServerMaterials(selectedClientId, updatedList);
        onNotify(
          count === 1 ? 'Material Eliminado' : 'Materiales Eliminados',
          `${count} ${count === 1 ? 'material eliminado' : 'materiales eliminados'} del catálogo de ${clientLabel}.`,
          'success'
        );
      },
    });
  };

  const handleRequestResetDefaults = () => {
    if (!selectedClientId) return;
    const clientLabel = selectedClient ? selectedClient.name : `Cliente #${selectedClientId}`;
    setConfirmState({
      open: true,
      title: `Restaurar Lista Base para ${clientLabel}`,
      message: `¿Restaurar los 23 materiales y densidades de referencia originales únicamente para "${clientLabel}"? Se perderán los cambios propios de este cliente sin afectar a los demás.`,
      confirmLabel: 'Restaurar para este cliente',
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, open: false }));
        const restored = resetClientMaterialDensityCatalog(selectedClientId);
        setMaterials(restored);
        setSelectedMaterialIds([]);
        await syncServerMaterials(selectedClientId, restored);
        setCategoryFilter('all');
        setSearchQuery('');
        onNotify(
          'Catálogo Restaurado',
          `Se han restaurado los 23 materiales de referencia para ${clientLabel}.`,
          'success'
        );
      },
    });
  };

  const handleCopyFromClient = () => {
    if (!selectedClientId || !copySourceClientId || copySourceClientId === selectedClientId) return;
    const sourceClient = clients.find((c) => c.id === copySourceClientId);
    const targetName = selectedClient?.name || `Cliente #${selectedClientId}`;
    const sourceName = sourceClient?.name || `Cliente #${copySourceClientId}`;
    setConfirmState({
      open: true,
      title: `Copiar Materiales a ${targetName}`,
      message: `¿Reemplazar la lista actual de materiales de "${targetName}" con una copia independiente de los materiales de "${sourceName}"?`,
      confirmLabel: 'Copiar lista',
      onConfirm: async () => {
        setConfirmState((prev) => ({ ...prev, open: false }));
        const copied = copyClientMaterialDensityCatalog(copySourceClientId, selectedClientId);
        setMaterials(copied);
        setSelectedMaterialIds([]);
        await syncServerMaterials(selectedClientId, copied);
        setCategoryFilter('all');
        setSearchQuery('');
        onNotify(
          'Materiales Copiados',
          `Lista de "${sourceName}" copiada como catálogo propio de "${targetName}".`,
          'success'
        );
      },
    });
  };

  return (
    <section className="space-y-5">
      {/* Selector de subsección en Configuración */}
      <div className="glass-panel p-1.5 sm:p-2 rounded-2xl border border-gray-800 grid grid-cols-1 sm:inline-flex flex-wrap gap-1.5 w-full sm:w-auto">
        <button
          type="button"
          onClick={() => setActiveSubTab('materials')}
          className={`min-h-[42px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer ${
            activeSubTab === 'materials'
              ? 'bg-emerald-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <Sliders className="w-4 h-4 shrink-0" />
          <span className="truncate">
            <span className="sm:hidden">Materiales ({materials.length})</span>
            <span className="hidden sm:inline">Materiales y Densidades ({materials.length})</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('dxf')}
          className={`min-h-[42px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer ${
            activeSubTab === 'dxf'
              ? 'bg-cyan-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <FileCode2 className="w-4 h-4 shrink-0" />
          <span className="truncate">
            <span className="sm:hidden">DXF 3D ({dxfOverlays.length})</span>
            <span className="hidden sm:inline">Perímetros DXF 3D por Vuelo ({dxfOverlays.length})</span>
          </span>
        </button>
        <button
          type="button"
          onClick={() => setActiveSubTab('backup')}
          className={`min-h-[42px] sm:min-h-0 px-2.5 sm:px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-1.5 sm:gap-2 transition cursor-pointer ${
            activeSubTab === 'backup'
              ? 'bg-amber-600 text-white shadow'
              : 'text-gray-400 hover:text-white hover:bg-gray-800/70'
          }`}
        >
          <HardDriveDownload className="w-4 h-4 shrink-0" />
          <span className="truncate">
            <span className="sm:hidden">Backup / Restaurar</span>
            <span className="hidden sm:inline">Copias de Seguridad y Restauración</span>
          </span>
        </button>
      </div>

      {activeSubTab === 'backup' ? (
        <ClientBackupRestorePanel
          clients={clients}
          users={users}
          quarries={quarries}
          zones={zones}
          surveys={surveys}
          stockpiles={stockpiles}
          activeClient={activeClient}
          onNotify={onNotify}
          onRefreshData={onRefreshData || (() => {})}
        />
      ) : activeSubTab === 'dxf' ? (
        <FlightDxfManager
          clients={clients}
          quarries={quarries}
          zones={zones}
          surveys={surveys}
          stockpiles={stockpiles}
          overlays={dxfOverlays}
          activeClient={activeClient}
          activeQuarry={activeQuarry}
          activeFlight={activeFlight}
          onOverlaySaved={(ov) => onDxfOverlaySaved?.(ov)}
          onOverlayDeleted={(sid) => onDxfOverlayDeleted?.(sid)}
          onNotify={onNotify}
        />
      ) : (
        <>
      {/* Cabecera y Selector de Cliente */}
      <div className="glass-panel p-4 sm:p-6 rounded-2xl border border-gray-800 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg sm:text-xl font-bold text-white flex items-center gap-2">
              <Sliders className="w-5 h-5 text-emerald-400 shrink-0" />
              <span>6. Materiales y Densidades por Cliente</span>
            </h2>
            <p className="text-xs text-gray-400">
              Cada cliente dispone de su propia lista única e independiente de materiales, densidades (t/m³) y costes de referencia (€/t). Los cambios aplicados aquí solo afectan al cliente seleccionado.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!selectedClientId}
              onClick={handleRequestResetDefaults}
              className="px-3 py-2 bg-[#0b0f17] hover:bg-gray-800 disabled:opacity-50 text-gray-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
              title="Restaurar los 23 materiales de referencia iniciales para este cliente"
            >
              <RotateCcw className="w-3.5 h-3.5 text-amber-400" />
              <span>Restaurar Base</span>
            </button>
            <button
              type="button"
              disabled={!selectedClientId}
              onClick={handleOpenCreate}
              className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white rounded-lg text-xs font-bold shadow inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Material</span>
            </button>
          </div>
        </div>

        {/* Selector de Cliente Único + Copiar de otro cliente */}
        <div className="bg-[#0b0f17]/90 border border-amber-500/35 rounded-xl p-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex-1 min-w-0 space-y-1">
            <label
              htmlFor="admin-materials-client-select"
              className="text-[11px] uppercase tracking-wider font-bold text-amber-300 flex items-center gap-1.5"
            >
              <Building2 className="w-3.5 h-3.5 shrink-0" />
              <span>Cliente seleccionado (catálogo exclusivo):</span>
            </label>
            {clients.length === 0 ? (
              <p className="text-xs text-gray-400">
                No hay clientes creados todavía. Crea un cliente en la pestaña Administración para asignarle su lista de materiales.
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  id="admin-materials-client-select"
                  value={selectedClientId}
                  onChange={(e) => setSelectedClientId(parseInt(e.target.value, 10))}
                  className="w-full sm:w-auto sm:min-w-[300px] bg-[#111827] border border-amber-500/40 focus:border-amber-400 rounded-lg px-3 py-2 text-xs font-semibold text-white outline-none cursor-pointer"
                >
                  {clients.map((c) => {
                    const count = getClientMaterialDensityCatalog(c.id).length;
                    const isCustom = hasCustomClientMaterialCatalog(c.id);
                    return (
                      <option key={c.id} value={c.id}>
                        {c.code} — {c.name} ({count} mat.{isCustom ? ' · Personalizado' : ''})
                      </option>
                    );
                  })}
                </select>
                {selectedClient && (
                  <span
                    className={`px-2 py-1 rounded-md text-[11px] font-semibold border ${
                      hasCustomClientMaterialCatalog(selectedClient.id)
                        ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                        : 'bg-gray-800 border-gray-700 text-gray-300'
                    }`}
                  >
                    {hasCustomClientMaterialCatalog(selectedClient.id)
                      ? 'Lista personalizada para este cliente'
                      : 'Lista base inicial del cliente'}
                  </span>
                )}
              </div>
            )}
          </div>

          {clients.length > 1 && selectedClient && (
            <div className="flex flex-wrap items-center gap-2 pt-2 lg:pt-0 border-t lg:border-t-0 border-gray-800">
              <span className="text-[11px] text-gray-400">Importar lista de:</span>
              <select
                value={copySourceClientId}
                onChange={(e) => setCopySourceClientId(parseInt(e.target.value, 10))}
                className="flex-1 sm:flex-none bg-[#111827] border border-gray-700 rounded-lg px-2.5 py-2 sm:py-1.5 text-xs text-gray-200 outline-none cursor-pointer w-full sm:w-auto sm:max-w-[210px]"
              >
                {clients
                  .filter((c) => c.id !== selectedClientId)
                  .map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.name}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={handleCopyFromClient}
                className="px-2.5 py-1.5 bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300 border border-cyan-500/40 rounded-lg text-xs font-semibold inline-flex items-center gap-1 transition cursor-pointer"
                title="Copiar la lista de materiales del cliente seleccionado como punto de partida"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copiar aquí</span>
              </button>
            </div>
          )}
        </div>

        {/* KPI Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5 sm:gap-3">
          <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block truncate">
                Materiales ({selectedClient ? selectedClient.code : 'Cliente'})
              </span>
              <span className="text-lg font-extrabold text-white font-mono">
                {materials.length}
              </span>
            </div>
            <CheckCircle className="w-5 h-5 text-emerald-400/80 shrink-0" />
          </div>

          <div className="bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block truncate">
                Categorías
              </span>
              <span className="text-lg font-extrabold text-cyan-300 font-mono">
                {categories.length}
              </span>
            </div>
            <Layers className="w-5 h-5 text-cyan-400/80 shrink-0" />
          </div>

          <div className="col-span-2 sm:col-span-1 bg-[#0b0f17]/80 border border-gray-800 rounded-xl p-3 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold block truncate">
                Densidad Aparente ({selectedClient ? selectedClient.code : 'Cliente'})
              </span>
              <span className="text-lg font-extrabold text-amber-300 font-mono">
                {formatEsNumber(avgDensity, 2)} t/m³
              </span>
            </div>
            <Sliders className="w-5 h-5 text-amber-400/80 shrink-0" />
          </div>
        </div>

        {/* Filtros y búsqueda */}
        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Buscar material, granulometría, categoría o nota técnica..."
              className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-lg pl-9 pr-3 py-2 text-xs text-white outline-none"
            />
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            className="bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-lg px-3 py-2 text-xs text-white outline-none cursor-pointer sm:w-64"
          >
            <option value="all">Todas las categorías ({materials.length})</option>
            {categories.map((cat) => (
              <option key={cat} value={cat}>
                {cat} ({materials.filter((m) => m.category === cat).length})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tabla Desktop / Tarjetas Móvil */}
      <div className="glass-panel rounded-2xl border border-gray-800 overflow-hidden">
        {filteredMaterials.length === 0 ? (
          <div className="p-8 text-center space-y-2">
            <p className="text-sm font-semibold text-gray-300">
              No hay materiales que coincidan con el filtro aplicado.
            </p>
            <p className="text-xs text-gray-500">
              Prueba con otra búsqueda o pulsa «Nuevo Material» para añadir uno nuevo al catálogo.
            </p>
          </div>
        ) : (
          <>
            {/* Barra de selección múltiple y borrado en lote */}
            {selectedMaterialIds.length > 0 && (
              <div className="px-3.5 sm:px-4 py-2.5 bg-red-950/35 border-b border-red-500/35 flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex items-center gap-2 text-red-200 font-semibold">
                  <span>
                    {selectedMaterialIds.length}{' '}
                    {selectedMaterialIds.length === 1
                      ? 'material seleccionado'
                      : 'materiales seleccionados'}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedMaterialIds([])}
                    className="px-2.5 py-1.5 bg-[#0b0f17] hover:bg-gray-800 text-gray-300 border border-gray-700 rounded-lg text-xs font-medium transition cursor-pointer"
                  >
                    Deseleccionar
                  </button>
                  <button
                    type="button"
                    onClick={handleRequestBulkDelete}
                    className="px-3 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold shadow inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span>Eliminar seleccionados ({selectedMaterialIds.length})</span>
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Cards */}
            <div className="md:hidden divide-y divide-gray-800">
              <div className="px-3.5 py-2.5 bg-[#0b0f17]/80 flex items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 text-gray-300 font-medium cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = someVisibleSelected;
                    }}
                    onChange={handleToggleSelectAllVisible}
                    className="w-4 h-4 rounded border-gray-600 bg-[#0b0f17] accent-red-500 cursor-pointer"
                  />
                  <span>Seleccionar todos ({sortedMaterials.length})</span>
                </label>
                {selectedMaterialIds.length > 0 && (
                  <span className="text-[11px] font-semibold text-red-300">
                    {selectedMaterialIds.length} sel.
                  </span>
                )}
              </div>
              {sortedMaterials.map((item) => {
                const isSelected = selectedIdSet.has(item.id);
                return (
                <div
                  key={item.id}
                  className={`p-3.5 space-y-2 text-xs transition ${
                    isSelected ? 'bg-red-950/20' : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => handleToggleSelectMaterial(item.id)}
                        aria-label={`Seleccionar ${item.name}`}
                        className="mt-1 w-4 h-4 rounded border-gray-600 bg-[#0b0f17] accent-red-500 cursor-pointer shrink-0"
                      />
                      <span
                        className="w-3 h-3 rounded-full mt-1 shrink-0 border border-white/20"
                        style={{ backgroundColor: item.color || '#eab308' }}
                      />
                      <div className="min-w-0">
                        <div className="font-bold text-white leading-snug">{item.name}</div>
                        <span className="inline-block mt-0.5 px-2 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-[10px] text-blue-300 font-medium">
                          {item.category}
                        </span>
                        <div className="mt-1 text-[11px] text-cyan-300 font-medium">
                          Desplegable cliente: {formatMaterialDisplayName(item)}
                        </div>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleOpenEdit(item)}
                        className="p-2 min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-gray-800 hover:bg-gray-700 text-blue-400 rounded-lg transition cursor-pointer"
                        title="Editar material"
                        aria-label={`Editar ${item.name}`}
                      >
                        <Edit className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleRequestDelete(item)}
                        className="p-2 min-w-[38px] min-h-[38px] inline-flex items-center justify-center bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded-lg transition cursor-pointer"
                        title="Eliminar material"
                        aria-label={`Eliminar ${item.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="flex items-center justify-between bg-[#0b0f17]/70 border border-gray-800 rounded-lg px-2.5 py-2 font-mono text-[11px]">
                    <span className="text-[10px] text-gray-400 font-sans uppercase font-semibold">
                      Densidad Aparente
                    </span>
                    <span className="text-amber-300 font-bold">
                      {formatEsNumber(item.defaultDensity, 2)} t/m³
                    </span>
                  </div>

                  {item.costPerTonEur !== undefined && (
                    <div className="text-[11px] font-mono text-emerald-300 font-semibold">
                      Coste ref.: {formatEsNumber(item.costPerTonEur, 2)} €/t
                    </div>
                  )}

                  {item.note && <p className="text-[11px] text-gray-400">{item.note}</p>}
                </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="bg-[#253657] border-y border-slate-500/70 border-b-2 border-b-blue-400/70 text-xs uppercase font-bold tracking-wider text-white">
                    <th className="p-3 w-10 text-center">
                      <input
                        type="checkbox"
                        checked={allVisibleSelected}
                        ref={(el) => {
                          if (el) el.indeterminate = someVisibleSelected;
                        }}
                        onChange={handleToggleSelectAllVisible}
                        aria-label="Seleccionar todos los materiales visibles"
                        title="Seleccionar o deseleccionar todos los materiales visibles"
                        className="w-4 h-4 rounded border-gray-500 bg-[#0b0f17] accent-red-500 cursor-pointer align-middle"
                      />
                    </th>
                    <SortableTh
                      label="Categoría"
                      sortKey="category"
                      sortState={tableSort}
                      onSort={handleTableSort}
                      className="p-3 font-semibold"
                    />
                    <SortableTh
                      label="Material / Granulometría"
                      sortKey="name"
                      sortState={tableSort}
                      onSort={handleTableSort}
                      className="p-3 font-semibold"
                    />
                    <SortableTh
                      label="Nombre en Desplegable Cliente"
                      sortKey="displayName"
                      sortState={tableSort}
                      onSort={handleTableSort}
                      className="p-3 font-semibold"
                    />
                    <SortableTh
                      label="Densidad Aparente (t/m³)"
                      sortKey="defaultDensity"
                      sortState={tableSort}
                      onSort={handleTableSort}
                      align="right"
                      className="p-3 font-semibold"
                    />
                    <SortableTh
                      label="Coste Ref."
                      sortKey="costPerTonEur"
                      sortState={tableSort}
                      onSort={handleTableSort}
                      align="right"
                      className="p-3 font-semibold"
                    />
                    <SortableTh
                      label="Observación / Nota Técnica"
                      sortKey="note"
                      sortState={tableSort}
                      onSort={handleTableSort}
                      className="p-3 font-semibold"
                    />
                    <th className="p-3 font-semibold text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/80">
                  {sortedMaterials.map((item) => {
                    const isSelected = selectedIdSet.has(item.id);
                    return (
                    <tr
                      key={item.id}
                      className={`transition ${
                        isSelected
                          ? 'bg-red-950/30 hover:bg-red-950/40'
                          : 'odd:bg-[#0a0f1a]/80 even:bg-[#1a2436] hover:bg-[#22304a]'
                      }`}
                    >
                      <td className="p-3 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => handleToggleSelectMaterial(item.id)}
                          aria-label={`Seleccionar ${item.name}`}
                          className="w-4 h-4 rounded border-gray-600 bg-[#0b0f17] accent-red-500 cursor-pointer align-middle"
                        />
                      </td>
                      <td className="p-3 whitespace-nowrap">
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded bg-blue-500/10 border border-blue-500/30 text-blue-300 text-xs font-medium">
                          <span
                            className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                            style={{ backgroundColor: item.color || '#eab308' }}
                          />
                          {item.category}
                        </span>
                      </td>
                      <td className="p-3 font-semibold text-white">{item.name}</td>
                      <td className="p-3">
                        <div className="text-cyan-300 font-medium">
                          {formatMaterialDisplayName(item)}
                        </div>
                        <div className="text-xs text-gray-400 mt-0.5">
                          Opción: {(item.displayName && item.displayName.trim()) || item.name}
                        </div>
                      </td>
                      <td className="p-3 text-right font-mono font-bold text-amber-300 whitespace-nowrap">
                        {formatEsNumber(item.defaultDensity, 2)}
                      </td>
                      <td className="p-3 text-right font-mono whitespace-nowrap">
                        {item.costPerTonEur !== undefined ? (
                          <span className="text-emerald-300 font-semibold">
                            {formatEsNumber(item.costPerTonEur, 2)} €/t
                          </span>
                        ) : (
                          <span className="text-gray-500">—</span>
                        )}
                      </td>
                      <td className="p-3 text-gray-400 max-w-xs">{item.note || '—'}</td>
                      <td className="p-3 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(item)}
                            className="px-2.5 py-1 bg-gray-800 hover:bg-gray-700 text-blue-400 rounded border border-gray-700 text-xs font-medium inline-flex items-center gap-1 transition cursor-pointer"
                            title="Editar material y densidades"
                          >
                            <Edit className="w-3.5 h-3.5" />
                            <span>Editar</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleRequestDelete(item)}
                            className="px-2 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 rounded border border-red-500/30 text-xs font-medium inline-flex items-center gap-1 transition cursor-pointer"
                            title="Borrar material"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Borrar</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Modal Crear / Editar Material */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
          <div className="glass-panel w-full max-w-md p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
            <div className="flex items-center justify-between border-b border-gray-800 pb-3">
              <div>
                <h3 className="font-bold text-white text-base flex items-center gap-2">
                  <Sliders className="w-5 h-5 text-emerald-400" />
                  <span>{formState.id ? 'Editar Material del Cliente' : 'Nuevo Material del Cliente'}</span>
                </h3>
                {selectedClient && (
                  <p className="text-[11px] text-amber-300 font-medium mt-0.5">
                    Cliente: {selectedClient.code} — {selectedClient.name}
                  </p>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowModal(false)}
                className="text-gray-400 hover:text-white cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveMaterial} className="space-y-3 text-xs">
              <div>
                <label className="block text-gray-300 font-medium mb-1">
                  Categoría / Familia:
                </label>
                <input
                  type="text"
                  required
                  list="ingeodron-material-categories"
                  value={formState.category}
                  onChange={(e) => setFormState({ ...formState, category: e.target.value })}
                  placeholder="Ej. Caliza, Granito / Basalto, Árido reciclado..."
                  className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-lg p-2 text-white outline-none"
                />
                <datalist id="ingeodron-material-categories">
                  {categories.map((cat) => (
                    <option key={cat} value={cat} />
                  ))}
                </datalist>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">
                  Nombre del Material y Granulometría:
                </label>
                <input
                  type="text"
                  required
                  value={formState.name}
                  onChange={(e) => setFormState({ ...formState, name: e.target.value })}
                  placeholder="Ej. Zahorra artificial ZA-25 (0–25 mm)"
                  className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-lg p-2 text-white outline-none"
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-cyan-300 font-medium">
                    Nombre en Desplegable Cliente:
                  </label>
                  <button
                    type="button"
                    onClick={() =>
                      setFormState((prev) => ({
                        ...prev,
                        displayName: formatDefaultMaterialDisplayName(prev.category, prev.name),
                      }))
                    }
                    className="text-[10px] text-gray-400 hover:text-cyan-300 underline cursor-pointer"
                  >
                    Generar automático
                  </button>
                </div>
                <input
                  type="text"
                  value={formState.displayName}
                  onChange={(e) => setFormState({ ...formState, displayName: e.target.value })}
                  placeholder={
                    formatDefaultMaterialDisplayName(formState.category, formState.name) ||
                    'Ej. Caliza — Zahorra artificial (0–25 mm)'
                  }
                  className="w-full bg-[#0b0f17] border border-cyan-500/40 focus:border-cyan-400 rounded-lg p-2 text-cyan-200 outline-none"
                />
                <p className="text-[10px] text-gray-400 mt-1">
                  Es el nombre que verá el cliente en el desplegable y el que se asignará al acopio (si se deja vacío, se genera con Categoría + Nombre).
                </p>
              </div>

              <div>
                <label className="block text-amber-300 font-medium mb-1">
                  Densidad Aparente (t/m³):
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0.1"
                  max="10"
                  required
                  value={formState.defaultDensity}
                  onChange={(e) => setFormState({ ...formState, defaultDensity: e.target.value })}
                  className="w-full bg-[#0b0f17] border border-amber-500/50 focus:border-amber-400 rounded-lg p-2 text-right text-amber-300 font-mono font-bold outline-none"
                />
              </div>

              <div>
                <label className="block text-emerald-300 font-medium mb-1">
                  Coste de Referencia (€/t) <span className="text-gray-400 font-normal">(opcional)</span>:
                </label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  value={formState.costPerTonEur}
                  onChange={(e) => setFormState({ ...formState, costPerTonEur: e.target.value })}
                  placeholder="Ej. 12.50 (se sugerirá al elegir este material)"
                  className="w-full bg-[#0b0f17] border border-emerald-500/40 focus:border-emerald-400 rounded-lg p-2 text-emerald-200 font-mono outline-none"
                />
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">
                  Color Identificador en Visor 2D / 3D:
                </label>
                <div className="flex items-center justify-between gap-2 bg-[#0b0f17] border border-gray-700 rounded-lg p-2">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    {MATERIAL_COLOR_SWATCHES.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => setFormState({ ...formState, color: hex })}
                        className={`w-5 h-5 rounded-full border transition cursor-pointer ${
                          formState.color.toLowerCase() === hex.toLowerCase()
                            ? 'border-white scale-110 ring-1 ring-white/60'
                            : 'border-gray-700 opacity-85 hover:opacity-100'
                        }`}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                  </div>
                  <input
                    type="color"
                    value={formState.color}
                    onChange={(e) => setFormState({ ...formState, color: e.target.value })}
                    className="w-7 h-7 rounded bg-transparent border border-gray-700 cursor-pointer p-0 shrink-0"
                  />
                </div>
              </div>

              <div>
                <label className="block text-gray-300 font-medium mb-1">
                  Nota Técnica / Observación (opcional):
                </label>
                <input
                  type="text"
                  value={formState.note}
                  onChange={(e) => setFormState({ ...formState, note: e.target.value })}
                  placeholder="Ej. Curva continua, mayor compacidad con humedad..."
                  className="w-full bg-[#0b0f17] border border-gray-700 focus:border-emerald-500 rounded-lg p-2 text-white outline-none"
                />
              </div>

              <div className="pt-3 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowModal(false)}
                  className="px-4 py-2 bg-gray-800 text-gray-300 rounded-lg cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-lg shadow cursor-pointer"
                >
                  {formState.id ? 'Guardar Cambios' : 'Crear Material'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <ConfirmDialog
        open={confirmState.open}
        title={confirmState.title}
        message={confirmState.message}
        confirmLabel={confirmState.confirmLabel}
        variant="danger"
        onConfirm={confirmState.onConfirm}
        onCancel={() => setConfirmState((prev) => ({ ...prev, open: false }))}
      />
        </>
      )}
    </section>
  );
};
