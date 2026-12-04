import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Check,
  Copy,
  MapPin,
  Plane,
  Search,
  X,
} from 'lucide-react';
import type { Client, Quarry, Stockpile, Survey, Zone } from '../types.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import { localDataStore } from '../utils/localDataStore.ts';
import { formatEsNumber } from '../utils/numberFormat.ts';
import { stockpileMatchesExisting } from '../utils/stockpileComparison.ts';
import { getSurveyZoneIds, isQuarrySingleZone, surveyHasZone } from '../utils/surveyZones.ts';

interface CopyStockpilesModalProps {
  isOpen: boolean;
  onClose: () => void;
  clients: Client[];
  quarries: Quarry[];
  zones: Zone[];
  surveys: Survey[];
  stockpiles: Stockpile[];
  initialClientId?: number;
  initialZoneId?: number;
  initialSourceSurveyId?: number;
  initialTargetSurveyId?: number;
  initialStockpileId?: number;
  onCopied: (result: {
    copied: Stockpile[];
    sourceSurvey: Survey;
    targetSurvey: Survey;
    zone: Zone;
    client: Client;
  }) => void | Promise<void>;
}

export const CopyStockpilesModal: React.FC<CopyStockpilesModalProps> = ({
  isOpen,
  onClose,
  clients,
  quarries,
  zones,
  surveys,
  stockpiles,
  initialClientId,
  initialZoneId,
  initialSourceSurveyId,
  initialTargetSurveyId,
  initialStockpileId,
  onCopied,
}) => {
  const [selectedClientId, setSelectedClientId] = useState<number>(0);
  const [selectedZoneId, setSelectedZoneId] = useState<number>(0);
  const [sourceSurveyId, setSourceSurveyId] = useState<number>(0);
  const [targetSurveyId, setTargetSurveyId] = useState<number>(0);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [isCopying, setIsCopying] = useState(false);

  const quarryById = useMemo(
    () => new Map<number, Quarry>(quarries.map((q) => [q.id, q])),
    [quarries]
  );
  const zoneById = useMemo(
    () => new Map<number, Zone>(zones.map((z) => [z.id, z])),
    [zones]
  );

  // Initialize contextual Client -> Zone -> Source Flight -> Target Flight -> Stockpiles when modal opens
  useEffect(() => {
    if (!isOpen) return;
    setErrorMsg('');
    setSearchQuery('');

    const presetStockpile = initialStockpileId
      ? stockpiles.find((st) => st.id === initialStockpileId)
      : undefined;
    const resolvedInitialSurveyId = presetStockpile?.surveyId ?? initialSourceSurveyId;
    const presetSurvey = resolvedInitialSurveyId
      ? surveys.find((s) => s.id === resolvedInitialSurveyId)
      : undefined;

    const presetSurveyZoneIds = presetSurvey ? getSurveyZoneIds(presetSurvey) : [];
    const resolvedZoneId =
      initialZoneId && (!presetSurvey || presetSurveyZoneIds.includes(initialZoneId))
        ? initialZoneId
        : presetSurveyZoneIds[0];
    const resolvedZone = resolvedZoneId ? zoneById.get(resolvedZoneId) : undefined;
    const resolvedQuarry = resolvedZone ? quarryById.get(resolvedZone.quarryId) : undefined;

    const resolvedClientId =
      resolvedQuarry?.clientId ||
      initialClientId ||
      clients.find((c) => {
        const cQIds = new Set(quarries.filter((q) => q.clientId === c.id).map((q) => q.id));
        const cZones = zones.filter((z) => cQIds.has(z.quarryId));
        return cZones.some((z) => surveys.filter((s) => surveyHasZone(s, z.id)).length >= 2);
      })?.id ||
      clients[0]?.id ||
      0;

    setSelectedClientId(resolvedClientId);

    const cQuarryIds = new Set(
      quarries.filter((q) => q.clientId === resolvedClientId).map((q) => q.id)
    );
    const cZones = zones
      .filter((z) => cQuarryIds.has(z.quarryId))
      .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true }));

    const nextZoneId =
      (resolvedZone && cQuarryIds.has(resolvedZone.quarryId) ? resolvedZone.id : undefined) ||
      cZones.find((z) => surveys.filter((s) => surveyHasZone(s, z.id)).length >= 2)?.id ||
      cZones.find((z) => surveys.some((s) => surveyHasZone(s, z.id)))?.id ||
      cZones[0]?.id ||
      0;

    setSelectedZoneId(nextZoneId);

    const zSurveys = surveys
      .filter((s) => surveyHasZone(s, nextZoneId))
      .sort((a, b) => b.surveyDate.localeCompare(a.surveyDate) || b.id - a.id);

    const nextSourceId =
      (presetSurvey && surveyHasZone(presetSurvey, nextZoneId) ? presetSurvey.id : undefined) ||
      zSurveys.find((s) => stockpiles.some((st) => st.surveyId === s.id))?.id ||
      zSurveys[0]?.id ||
      0;

    setSourceSurveyId(nextSourceId);

    const targetCandidates = zSurveys.filter((s) => s.id !== nextSourceId);
    const nextTargetId =
      (initialTargetSurveyId && targetCandidates.some((s) => s.id === initialTargetSurveyId)
        ? initialTargetSurveyId
        : undefined) ||
      targetCandidates[0]?.id ||
      0;

    setTargetSurveyId(nextTargetId);

    if (presetStockpile && presetStockpile.surveyId === nextSourceId) {
      setSelectedIds([presetStockpile.id]);
    } else {
      const srcStockpiles = stockpiles.filter((st) => st.surveyId === nextSourceId);
      const tgtStockpiles = stockpiles.filter((st) => st.surveyId === nextTargetId);
      const nonDuplicates = srcStockpiles.filter(
        (st) => !stockpileMatchesExisting(st, tgtStockpiles)
      );
      setSelectedIds(
        (nonDuplicates.length > 0 ? nonDuplicates : srcStockpiles).map((st) => st.id)
      );
    }
  }, [
    isOpen,
    initialClientId,
    initialZoneId,
    initialSourceSurveyId,
    initialTargetSurveyId,
    initialStockpileId,
    clients,
    quarries,
    zones,
    surveys,
    stockpiles,
    quarryById,
    zoneById,
  ]);

  const clientQuarries = useMemo(
    () => quarries.filter((q) => q.clientId === selectedClientId),
    [quarries, selectedClientId]
  );

  const clientZones = useMemo(() => {
    const qIds = new Set(clientQuarries.map((q) => q.id));
    return zones
      .filter((z) => qIds.has(z.quarryId))
      .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true }));
  }, [zones, clientQuarries]);

  const selectedZoneObj = selectedZoneId ? zoneById.get(selectedZoneId) : undefined;
  const selectedQuarryObj = selectedZoneObj ? quarryById.get(selectedZoneObj.quarryId) : undefined;
  const isSelectedQuarrySingleZone = useMemo(() => {
    if (!selectedQuarryObj) return false;
    return isQuarrySingleZone(
      selectedQuarryObj,
      zones.filter((z) => z.quarryId === selectedQuarryObj.id)
    );
  }, [selectedQuarryObj, zones]);

  const allClientQuarriesSingleZone = useMemo(() => {
    if (clientQuarries.length === 0) return false;
    return clientQuarries.every((q) =>
      isQuarrySingleZone(q, zones.filter((z) => z.quarryId === q.id))
    );
  }, [clientQuarries, zones]);

  const zoneSurveys = useMemo(() => {
    if (!selectedZoneId) return [];
    return surveys
      .filter((s) => surveyHasZone(s, selectedZoneId))
      .sort((a, b) => b.surveyDate.localeCompare(a.surveyDate) || b.id - a.id);
  }, [surveys, selectedZoneId]);

  const targetCandidateSurveys = useMemo(
    () => zoneSurveys.filter((s) => s.id !== sourceSurveyId),
    [zoneSurveys, sourceSurveyId]
  );

  const sourceStockpiles = useMemo(
    () =>
      stockpiles
        .filter((st) => st.surveyId === sourceSurveyId)
        .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true })),
    [stockpiles, sourceSurveyId]
  );

  const targetStockpiles = useMemo(
    () => stockpiles.filter((st) => st.surveyId === targetSurveyId),
    [stockpiles, targetSurveyId]
  );

  const filteredSourceStockpiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return sourceStockpiles;
    return sourceStockpiles.filter(
      (st) =>
        st.name.toLowerCase().includes(q) ||
        st.code.toLowerCase().includes(q) ||
        st.material.toLowerCase().includes(q)
    );
  }, [sourceStockpiles, searchQuery]);

  const duplicateCount = useMemo(
    () => sourceStockpiles.filter((st) => stockpileMatchesExisting(st, targetStockpiles)).length,
    [sourceStockpiles, targetStockpiles]
  );

  const applyDefaultSelection = (nextSourceId: number, nextTargetId: number) => {
    const srcList = stockpiles.filter((st) => st.surveyId === nextSourceId);
    const tgtList = stockpiles.filter((st) => st.surveyId === nextTargetId);
    const fresh = srcList.filter((st) => !stockpileMatchesExisting(st, tgtList));
    setSelectedIds((fresh.length > 0 ? fresh : srcList).map((st) => st.id));
  };

  const handleClientChange = (nextClientId: number) => {
    setErrorMsg('');
    setSelectedClientId(nextClientId);
    const qIds = new Set(quarries.filter((q) => q.clientId === nextClientId).map((q) => q.id));
    const nextZones = zones
      .filter((z) => qIds.has(z.quarryId))
      .sort((a, b) => (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true }));
    const nextZoneId =
      nextZones.find((z) => surveys.filter((s) => surveyHasZone(s, z.id)).length >= 2)?.id ||
      nextZones.find((z) => surveys.some((s) => surveyHasZone(s, z.id)))?.id ||
      nextZones[0]?.id ||
      0;
    setSelectedZoneId(nextZoneId);

    const zSurveys = surveys
      .filter((s) => surveyHasZone(s, nextZoneId))
      .sort((a, b) => b.surveyDate.localeCompare(a.surveyDate) || b.id - a.id);
    const nextSourceId =
      zSurveys.find((s) => stockpiles.some((st) => st.surveyId === s.id))?.id ||
      zSurveys[0]?.id ||
      0;
    const nextTargetId = zSurveys.find((s) => s.id !== nextSourceId)?.id || 0;
    setSourceSurveyId(nextSourceId);
    setTargetSurveyId(nextTargetId);
    applyDefaultSelection(nextSourceId, nextTargetId);
  };

  const handleZoneChange = (nextZoneId: number) => {
    setErrorMsg('');
    setSelectedZoneId(nextZoneId);
    const zSurveys = surveys
      .filter((s) => surveyHasZone(s, nextZoneId))
      .sort((a, b) => b.surveyDate.localeCompare(a.surveyDate) || b.id - a.id);
    const nextSourceId =
      zSurveys.find((s) => stockpiles.some((st) => st.surveyId === s.id))?.id ||
      zSurveys[0]?.id ||
      0;
    const nextTargetId = zSurveys.find((s) => s.id !== nextSourceId)?.id || 0;
    setSourceSurveyId(nextSourceId);
    setTargetSurveyId(nextTargetId);
    applyDefaultSelection(nextSourceId, nextTargetId);
  };

  const handleSourceSurveyChange = (nextSourceId: number) => {
    setErrorMsg('');
    setSourceSurveyId(nextSourceId);
    let nextTargetId = targetSurveyId;
    if (nextTargetId === nextSourceId || !zoneSurveys.some((s) => s.id === nextTargetId)) {
      nextTargetId = zoneSurveys.find((s) => s.id !== nextSourceId)?.id || 0;
      setTargetSurveyId(nextTargetId);
    }
    applyDefaultSelection(nextSourceId, nextTargetId);
  };

  const handleTargetSurveyChange = (nextTargetId: number) => {
    setErrorMsg('');
    setTargetSurveyId(nextTargetId);
    applyDefaultSelection(sourceSurveyId, nextTargetId);
  };

  const toggleStockpile = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const handleConfirmCopy = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    if (!selectedClientId || !selectedZoneId || !sourceSurveyId || !targetSurveyId) {
      setErrorMsg('Selecciona cliente, zona, vuelo de origen y vuelo de destino.');
      return;
    }
    if (selectedIds.length === 0) {
      setErrorMsg('Marca al menos un acopio para copiar al vuelo destino.');
      return;
    }

    const client = clients.find((c) => c.id === selectedClientId);
    const zone = zoneById.get(selectedZoneId);
    const sourceSurvey = surveys.find((s) => s.id === sourceSurveyId);
    if (!client || !zone || !sourceSurvey) {
      setErrorMsg('No se pudo resolver el contexto de cliente, zona o vuelo.');
      return;
    }

    try {
      setIsCopying(true);
      const { copied, targetSurvey } = localDataStore.copyStockpilesToSurvey({
        sourceStockpileIds: selectedIds,
        targetSurveyId,
        zoneId: selectedZoneId,
      });
      await onCopied({ copied, sourceSurvey, targetSurvey, zone, client });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudieron copiar los acopios seleccionados.');
    } finally {
      setIsCopying(false);
    }
  };

  if (!isOpen) return null;

  const selectedIdSet = new Set(selectedIds);
  const canSubmit =
    !isCopying &&
    selectedClientId > 0 &&
    selectedZoneId > 0 &&
    sourceSurveyId > 0 &&
    targetSurveyId > 0 &&
    sourceSurveyId !== targetSurveyId &&
    selectedIds.length > 0;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4">
      <div className="glass-panel w-full max-w-2xl p-4 sm:p-6 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[92vh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3 border-b border-gray-800 pb-3">
          <div className="min-w-0">
            <h3 className="font-bold text-white text-base flex items-center gap-2">
              <Copy className="w-5 h-5 text-cyan-400 shrink-0" />
              <span>Copiar Acopios entre Vuelos</span>
            </h3>
            <p className="text-[11px] text-gray-400 mt-0.5">
              {isSelectedQuarrySingleZone
                ? 'Misma explotación y cliente · Sin datos de desmonte ni terraplén (se reinician a 0 m³ para comparar campañas)'
                : 'Misma zona y cliente · Sin datos de desmonte ni terraplén (se reinician a 0 m³ para comparar campañas)'}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="text-gray-400 hover:text-white cursor-pointer p-1"
            aria-label="Cerrar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleConfirmCopy} className="space-y-4 text-xs">
          {/* Cliente y Explotación / Zona */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-gray-300 font-semibold mb-1 flex items-center gap-1.5">
                <Building2 className="w-3.5 h-3.5 text-blue-400" /> Cliente:
              </label>
              <select
                value={selectedClientId}
                onChange={(e) => handleClientChange(Number(e.target.value))}
                className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white focus:outline-none focus:border-blue-500"
              >
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.code} · {c.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-gray-300 font-semibold mb-1 flex items-center gap-1.5">
                <MapPin className="w-3.5 h-3.5 text-cyan-400" />{' '}
                {allClientQuarriesSingleZone
                  ? 'Explotación (mismo cliente):'
                  : 'Zona (misma explotación/cliente):'}
              </label>
              <select
                value={selectedZoneId}
                onChange={(e) => handleZoneChange(Number(e.target.value))}
                disabled={clientZones.length === 0 || (clientZones.length === 1 && isSelectedQuarrySingleZone)}
                className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white focus:outline-none focus:border-blue-500 disabled:opacity-60"
              >
                {clientZones.length === 0 ? (
                  <option value={0}>
                    {allClientQuarriesSingleZone ? 'Sin explotaciones disponibles' : 'Sin zonas disponibles'}
                  </option>
                ) : (
                  clientZones.map((z) => {
                    const q = quarryById.get(z.quarryId);
                    const qSingle = q
                      ? isQuarrySingleZone(q, zones.filter((item) => item.quarryId === q.id))
                      : false;
                    const count = surveys.filter((s) => surveyHasZone(s, z.id)).length;
                    return (
                      <option key={z.id} value={z.id}>
                        {qSingle && q
                          ? `${q.code} — ${q.name}`
                          : `${z.code} — ${z.name}${clientQuarries.length > 1 && q?.name ? ` (${q.name})` : ''}`}{' '}
                        · {count} {count === 1 ? 'vuelo' : 'vuelos'}
                      </option>
                    );
                  })
                )}
              </select>
            </div>
          </div>

          {/* Vuelo Origen -> Vuelo Destino */}
          {zoneSurveys.length < 2 ? (
            <div className="bg-amber-950/30 border border-amber-500/40 rounded-xl p-3 flex items-start gap-2.5 text-amber-300">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-semibold">
                  {isSelectedQuarrySingleZone
                    ? 'Se necesitan al menos 2 vuelos en esta misma explotación y cliente'
                    : 'Se necesitan al menos 2 vuelos en esta misma zona y cliente'}
                </div>
                <p className="text-[11px] text-amber-200/90">
                  {isSelectedQuarrySingleZone
                    ? `La explotación seleccionada solo tiene ${zoneSurveys.length} ${zoneSurveys.length === 1 ? 'vuelo registrado' : 'vuelos registrados'}. Crea un segundo vuelo en esta explotación para poder copiar acopios entre campañas.`
                    : `La zona seleccionada solo tiene ${zoneSurveys.length} ${zoneSurveys.length === 1 ? 'vuelo registrado' : 'vuelos registrados'}. Crea o asigna un segundo vuelo a esta zona para poder copiar acopios entre campañas.`}
                </p>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto_1fr] gap-2.5 items-end bg-[#0b0f17]/70 border border-gray-800 rounded-xl p-3">
              <div>
                <label className="block text-gray-300 font-semibold mb-1 flex items-center gap-1.5">
                  <Plane className="w-3.5 h-3.5 text-sky-400" /> Vuelo de Origen:
                </label>
                <select
                  value={sourceSurveyId}
                  onChange={(e) => handleSourceSurveyChange(Number(e.target.value))}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono text-xs focus:outline-none focus:border-blue-500"
                >
                  {zoneSurveys.map((s) => {
                    const stCount = stockpiles.filter((st) => st.surveyId === s.id).length;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.flightCode} ({formatDateEu(s.surveyDate)}) · {stCount} ac.
                      </option>
                    );
                  })}
                </select>
              </div>

              <div className="hidden sm:flex items-center justify-center pb-2 text-cyan-400">
                <ArrowRight className="w-4 h-4" />
              </div>

              <div>
                <label className="block text-gray-300 font-semibold mb-1 flex items-center gap-1.5">
                  <Plane className="w-3.5 h-3.5 text-emerald-400" /> Vuelo de Destino:
                </label>
                <select
                  value={targetSurveyId}
                  onChange={(e) => handleTargetSurveyChange(Number(e.target.value))}
                  disabled={targetCandidateSurveys.length === 0}
                  className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg p-2 text-white font-mono text-xs focus:outline-none focus:border-emerald-500"
                >
                  {targetCandidateSurveys.map((s) => {
                    const stCount = stockpiles.filter((st) => st.surveyId === s.id).length;
                    return (
                      <option key={s.id} value={s.id}>
                        {s.flightCode} ({formatDateEu(s.surveyDate)}) · {stCount} ac.
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
          )}

          {/* Lista de Acopios a Copiar */}
          {zoneSurveys.length >= 2 && (
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-gray-200">
                  Acopios en vuelo origen ({sourceStockpiles.length}) ·{' '}
                  <span className="text-cyan-300 font-mono tabular-nums">
                    {selectedIds.length} seleccionado{selectedIds.length === 1 ? '' : 's'}
                  </span>
                </span>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setSelectedIds(sourceStockpiles.map((st) => st.id))}
                    className="px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 cursor-pointer"
                  >
                    Todos ({sourceStockpiles.length})
                  </button>
                  {duplicateCount > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedIds(
                          sourceStockpiles
                            .filter((st) => !stockpileMatchesExisting(st, targetStockpiles))
                            .map((st) => st.id)
                        )
                      }
                      className="px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-cyan-300 border border-gray-700 cursor-pointer"
                    >
                      Solo nuevos ({sourceStockpiles.length - duplicateCount})
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="px-2 py-1 rounded bg-gray-800 hover:bg-gray-700 text-gray-400 border border-gray-700 cursor-pointer"
                  >
                    Ninguno
                  </button>
                </div>
              </div>

              {sourceStockpiles.length > 5 && (
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filtrar acopio por código, nombre o material..."
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg pl-8 pr-3 py-1.5 text-white text-xs focus:outline-none focus:border-blue-500"
                  />
                </div>
              )}

              <div className="max-h-60 overflow-y-auto divide-y divide-gray-800/70 border border-gray-800 rounded-xl bg-[#0b0f17]/60">
                {sourceStockpiles.length === 0 ? (
                  <div className="p-5 text-center text-gray-400">
                    El vuelo de origen no tiene acopios registrados.
                  </div>
                ) : filteredSourceStockpiles.length === 0 ? (
                  <div className="p-5 text-center text-gray-400">
                    Ningún acopio coincide con la búsqueda.
                  </div>
                ) : (
                  filteredSourceStockpiles.map((st) => {
                    const checked = selectedIdSet.has(st.id);
                    const alreadyExists = stockpileMatchesExisting(st, targetStockpiles);
                    return (
                      <label
                        key={st.id}
                        className={`flex items-center justify-between gap-3 px-3 py-2.5 cursor-pointer transition ${
                          checked ? 'bg-cyan-950/30' : 'hover:bg-gray-800/40'
                        }`}
                      >
                        <div className="flex items-start gap-2.5 min-w-0">
                          <span
                            className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition ${
                              checked
                                ? 'bg-cyan-600 border-cyan-500 text-white'
                                : 'bg-[#0b0f17] border-gray-600 text-transparent'
                            }`}
                          >
                            <Check className="w-3 h-3" />
                          </span>
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleStockpile(st.id)}
                            className="sr-only"
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-mono text-[11px] font-semibold text-indigo-300">
                                {st.code}
                              </span>
                              <span className="text-gray-500" aria-hidden="true">·</span>
                              <span className="font-semibold text-white truncate">
                                {st.name}
                              </span>
                              {alreadyExists && (
                                <>
                                  <span className="text-gray-500" aria-hidden="true">·</span>
                                  <span className="text-[10px] font-semibold text-amber-300">
                                    Ya existe en destino
                                  </span>
                                </>
                              )}
                            </div>
                            <div className="text-[11px] text-gray-400 mt-0.5 flex flex-wrap items-center gap-1.5 tabular-nums">
                              <span className="text-blue-300">{st.material}</span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">
                                {formatEsNumber(st.densityTonM3 || 1.68, 2)} t/m³
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">
                                Cota {formatEsNumber(st.baseElevationM ?? 115, 1)} m
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="text-right font-mono text-[10px] shrink-0 tabular-nums">
                          <div className="text-gray-400 line-through">
                            +{formatEsNumber(st.fillVolumeM3)} / -{formatEsNumber(st.cutVolumeM3)} m³
                          </div>
                          <div className="text-cyan-300 font-semibold">
                            Copia: 0 / 0 m³
                          </div>
                        </div>
                      </label>
                    );
                  })
                )}
              </div>

              <div className="bg-blue-950/30 border border-blue-500/30 rounded-xl p-2.5 text-[11px] text-blue-200 leading-relaxed">
                Se copiarán <strong>código, nombre, tipo, material, densidad y cota base</strong>{' '}
                (para emparejar los acopios al comparar vuelos), dejando{' '}
                <strong>Terraplén (0 m³), Desmonte (0 m³), Neto (0 m³) y Tonelaje (0 t)</strong> en
                blanco hasta cargar las nuevas mediciones.
              </div>
            </div>
          )}

          {errorMsg && (
            <div className="bg-red-950/30 border border-red-500/40 rounded-lg p-2.5 text-red-300 text-xs">
              {errorMsg}
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-gray-800">
            <button
              type="button"
              onClick={onClose}
              className="px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-300 rounded-lg font-medium cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={!canSubmit}
              className="px-4 py-2 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-white rounded-lg font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>
                {isCopying
                  ? 'Copiando...'
                  : `Copiar ${selectedIds.length} ${selectedIds.length === 1 ? 'acopio' : 'acopios'} al vuelo`}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
