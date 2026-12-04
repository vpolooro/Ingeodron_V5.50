import React, { useEffect, useMemo } from 'react';
import { Camera, Layers, Trash2, Upload } from 'lucide-react';
import type { FlightZonePhoto, Zone } from '../types.ts';
import { getAuthenticatedPhotoSrc, validateStockpilePhotoFile } from '../utils/stockpilePhotoUtils.ts';

interface FlightPhotosFormSectionProps {
  selectedZoneIds: number[];
  zones: Zone[];
  generalPhotoUrl?: string;
  generalPhotoFileName?: string;
  pendingGeneralFile: File | null;
  removeGeneralPhoto: boolean;
  onChangeGeneralFile: (file: File | null) => void;
  onRemoveGeneralPhoto: () => void;
  zonePhotos: Record<number, FlightZonePhoto>;
  pendingZoneFiles: Record<number, File | null>;
  removedZoneIds: Set<number>;
  onChangeZoneFile: (zoneId: number, file: File | null) => void;
  onRemoveZonePhoto: (zoneId: number) => void;
  onError: (title: string, message: string) => void;
  singleZoneQuarry?: boolean;
}

export const FlightPhotosFormSection: React.FC<FlightPhotosFormSectionProps> = ({
  selectedZoneIds,
  zones,
  generalPhotoUrl,
  generalPhotoFileName,
  pendingGeneralFile,
  removeGeneralPhoto,
  onChangeGeneralFile,
  onRemoveGeneralPhoto,
  zonePhotos,
  pendingZoneFiles,
  removedZoneIds,
  onChangeZoneFile,
  onRemoveZonePhoto,
  onError,
  singleZoneQuarry = false,
}) => {
  const isSingleZoneFlight = selectedZoneIds.length === 1;
  const showSingleZoneLabel = isSingleZoneFlight && !singleZoneQuarry;
  const singleZoneId = isSingleZoneFlight ? selectedZoneIds[0] : undefined;
  const singleZone = singleZoneId !== undefined ? zones.find((z) => z.id === singleZoneId) : undefined;
  const singleZoneFlightPhoto = singleZoneId !== undefined ? zonePhotos[singleZoneId] : undefined;

  const effectiveGeneralPhotoUrl =
    generalPhotoUrl ||
    (isSingleZoneFlight ? singleZoneFlightPhoto?.photoUrl || singleZone?.photoUrl : undefined);
  const effectiveGeneralPhotoFileName = generalPhotoUrl
    ? generalPhotoFileName
    : isSingleZoneFlight
      ? singleZoneFlightPhoto?.photoFileName ||
        (singleZone?.photoUrl ? singleZone.photoFileName || `Zona ${singleZone.name}` : undefined)
      : undefined;

  const generalPreviewUrl = useMemo(() => {
    if (pendingGeneralFile) {
      return URL.createObjectURL(pendingGeneralFile);
    }
    if (!removeGeneralPhoto && effectiveGeneralPhotoUrl) {
      return getAuthenticatedPhotoSrc(effectiveGeneralPhotoUrl);
    }
    return '';
  }, [pendingGeneralFile, removeGeneralPhoto, effectiveGeneralPhotoUrl]);

  useEffect(() => {
    if (!pendingGeneralFile || !generalPreviewUrl.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(generalPreviewUrl);
  }, [pendingGeneralFile, generalPreviewUrl]);

  const zonePreviewEntries = useMemo(() => {
    const entries: Array<{
      zoneId: number;
      zoneName: string;
      previewUrl: string;
      fileName: string;
      hasPhoto: boolean;
    }> = [];

    const zoneMap = new Map(zones.map((z) => [z.id, z]));
    for (const zId of selectedZoneIds) {
      const zone = zoneMap.get(zId);
      const pendingFile = pendingZoneFiles[zId] || null;
      const existing = zonePhotos[zId];
      const isRemoved = removedZoneIds.has(zId);

      let previewUrl = '';
      let fileName = '';
      if (pendingFile) {
        previewUrl = URL.createObjectURL(pendingFile);
        fileName = pendingFile.name;
      } else if (!isRemoved && existing?.photoUrl) {
        previewUrl = getAuthenticatedPhotoSrc(existing.photoUrl);
        fileName = existing.photoFileName || `zona_${zId}.jpg`;
      }

      entries.push({
        zoneId: zId,
        zoneName: zone?.name || `Zona #${zId}`,
        previewUrl,
        fileName,
        hasPhoto: Boolean(previewUrl),
      });
    }
    return entries;
  }, [selectedZoneIds, zones, pendingZoneFiles, zonePhotos, removedZoneIds]);

  useEffect(() => {
    const blobUrls = zonePreviewEntries
      .map((e) => e.previewUrl)
      .filter((u) => u.startsWith('blob:'));
    if (blobUrls.length === 0) return;
    return () => {
      blobUrls.forEach((u) => URL.revokeObjectURL(u));
    };
  }, [zonePreviewEntries]);

  const handlePickGeneral = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      validateStockpilePhotoFile(file);
      onChangeGeneralFile(file);
    } catch (err: unknown) {
      onError('Archivo Inválido', err instanceof Error ? err.message : 'Formato de imagen no admitido.');
    }
  };

  const handlePickZone = (zoneId: number) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      validateStockpilePhotoFile(file);
      onChangeZoneFile(zoneId, file);
    } catch (err: unknown) {
      onError('Archivo Inválido', err instanceof Error ? err.message : 'Formato de imagen no admitido.');
    }
  };

  const showPerZoneSection = selectedZoneIds.length > 1;

  return (
    <div className="space-y-2.5 bg-[#0b0f17]/75 border border-gray-800 rounded-xl p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-sky-300 uppercase flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 shrink-0" />
          {showSingleZoneLabel ? 'Fotografía del Vuelo y Zona' : 'Fotografía del Vuelo'}
        </span>
        <span className="text-[10px] text-gray-400">
          {showSingleZoneLabel
            ? 'Con 1 sola zona, se usa la misma foto para vuelo y zona'
            : 'Guardada en la carpeta del vuelo (JPG, PNG o WebP)'}
        </span>
      </div>

      {/* General Flight Photo */}
      <div className="flex items-center justify-between gap-3 bg-[#111827] border border-gray-800 rounded-lg p-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {generalPreviewUrl ? (
            <img
              src={generalPreviewUrl}
              alt="Vista previa foto del vuelo"
              className="w-12 h-12 rounded-lg object-cover border border-gray-700 shrink-0 bg-[#0b0f17]"
            />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-[#0b0f17] border border-dashed border-gray-700 flex items-center justify-center text-gray-500 shrink-0">
              <Camera className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">
              {showSingleZoneLabel
                ? `Foto del Vuelo y ${singleZone?.name || 'Zona'}`
                : 'Foto General del Vuelo'}
            </p>
            <p className="text-[11px] text-gray-400 font-mono truncate">
              {pendingGeneralFile
                ? pendingGeneralFile.name
                : !removeGeneralPhoto && effectiveGeneralPhotoUrl
                  ? effectiveGeneralPhotoFileName || 'Imagen adjunta en servidor'
                  : 'Sin fotografía adjunta'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label className="px-2.5 py-1.5 bg-sky-600/20 hover:bg-sky-600 text-sky-300 hover:text-white border border-sky-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap">
            <Upload className="w-3 h-3" />
            <span>{generalPreviewUrl ? 'Cambiar' : 'Subir foto'}</span>
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
              onChange={handlePickGeneral}
              className="hidden"
            />
          </label>
          {generalPreviewUrl && (
            <button
              type="button"
              onClick={onRemoveGeneralPhoto}
              className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg cursor-pointer transition"
              title="Quitar fotografía del vuelo"
              aria-label="Quitar fotografía del vuelo"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Per-Zone Photos (shown only when flight has >1 zone) */}
      {showPerZoneSection && (
        <div className="pt-2 border-t border-gray-800/80 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-cyan-300 uppercase flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 shrink-0" />
              Fotografías por Zona ({zonePreviewEntries.length})
            </span>
            <span className="text-[10px] text-gray-400">Opcional: una foto por cada zona</span>
          </div>

          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-0.5">
            {zonePreviewEntries.map((entry) => (
              <div
                key={`flight-zone-photo-${entry.zoneId}`}
                className="flex items-center justify-between gap-2.5 bg-[#111827] border border-gray-800 rounded-lg p-2"
              >
                <div className="flex items-center gap-2.5 min-w-0 flex-1">
                  {entry.previewUrl ? (
                    <img
                      src={entry.previewUrl}
                      alt={`Foto de ${entry.zoneName}`}
                      className="w-10 h-10 rounded-lg object-cover border border-gray-700 shrink-0 bg-[#0b0f17]"
                    />
                  ) : (
                    <div className="w-10 h-10 rounded-lg bg-[#0b0f17] border border-dashed border-gray-700 flex items-center justify-center text-gray-500 shrink-0">
                      <Camera className="w-3.5 h-3.5" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-cyan-200 truncate">
                      {entry.zoneName}
                    </p>
                    <p className="text-[10px] text-gray-400 font-mono truncate">
                      {entry.hasPhoto ? entry.fileName : 'Sin foto de zona'}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <label className="px-2 py-1 bg-cyan-600/20 hover:bg-cyan-600 text-cyan-300 hover:text-white border border-cyan-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap">
                    <Upload className="w-3 h-3" />
                    <span>{entry.hasPhoto ? 'Cambiar' : 'Subir'}</span>
                    <input
                      type="file"
                      accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
                      onChange={handlePickZone(entry.zoneId)}
                      className="hidden"
                    />
                  </label>
                  {entry.hasPhoto && (
                    <button
                      type="button"
                      onClick={() => onRemoveZonePhoto(entry.zoneId)}
                      className="p-1 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg cursor-pointer transition"
                      title={`Quitar fotografía de ${entry.zoneName}`}
                      aria-label={`Quitar fotografía de ${entry.zoneName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
