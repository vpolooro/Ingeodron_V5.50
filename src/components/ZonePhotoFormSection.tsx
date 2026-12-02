import React, { useEffect, useMemo } from 'react';
import { Camera, Trash2, Upload } from 'lucide-react';
import { getAuthenticatedPhotoSrc, validateStockpilePhotoFile } from '../utils/stockpilePhotoUtils.ts';

interface ZonePhotoFormSectionProps {
  photoUrl?: string;
  photoFileName?: string;
  pendingFile: File | null;
  removePhoto: boolean;
  onChangeFile: (file: File | null) => void;
  onRemovePhoto: () => void;
  onError: (title: string, message: string) => void;
}

export const ZonePhotoFormSection: React.FC<ZonePhotoFormSectionProps> = ({
  photoUrl,
  photoFileName,
  pendingFile,
  removePhoto,
  onChangeFile,
  onRemovePhoto,
  onError,
}) => {
  const previewUrl = useMemo(() => {
    if (pendingFile) {
      return URL.createObjectURL(pendingFile);
    }
    if (!removePhoto && photoUrl) {
      return getAuthenticatedPhotoSrc(photoUrl);
    }
    return '';
  }, [pendingFile, removePhoto, photoUrl]);

  useEffect(() => {
    if (!pendingFile || !previewUrl.startsWith('blob:')) return;
    return () => URL.revokeObjectURL(previewUrl);
  }, [pendingFile, previewUrl]);

  const handlePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      validateStockpilePhotoFile(file);
      onChangeFile(file);
    } catch (err: unknown) {
      onError('Archivo Inválido', err instanceof Error ? err.message : 'Formato de imagen no admitido.');
    }
  };

  return (
    <div className="space-y-2 bg-[#0b0f17]/75 border border-gray-800 rounded-xl p-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-cyan-300 uppercase flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 shrink-0" />
          Fotografía de la Zona (Opcional)
        </span>
        <span className="text-[10px] text-gray-400">JPG, PNG o WebP</span>
      </div>

      <div className="flex items-center justify-between gap-3 bg-[#111827] border border-gray-800 rounded-lg p-2">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          {previewUrl ? (
            <img
              src={previewUrl}
              alt="Vista previa foto de zona"
              className="w-12 h-12 rounded-lg object-cover border border-gray-700 shrink-0 bg-[#0b0f17]"
            />
          ) : (
            <div className="w-12 h-12 rounded-lg bg-[#0b0f17] border border-dashed border-gray-700 flex items-center justify-center text-gray-500 shrink-0">
              <Camera className="w-4 h-4" />
            </div>
          )}
          <div className="min-w-0">
            <p className="text-xs font-semibold text-white truncate">Foto de la Zona</p>
            <p className="text-[11px] text-gray-400 font-mono truncate">
              {pendingFile
                ? pendingFile.name
                : !removePhoto && photoUrl
                  ? photoFileName || 'Imagen adjunta en servidor'
                  : 'Sin fotografía adjunta'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <label className="px-2.5 py-1.5 bg-cyan-600/20 hover:bg-cyan-600 text-cyan-300 hover:text-white border border-cyan-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap">
            <Upload className="w-3 h-3" />
            <span>{previewUrl ? 'Cambiar' : 'Subir foto'}</span>
            <input
              type="file"
              accept=".jpg,.jpeg,.png,.webp,image/jpeg,image/png,image/webp"
              onChange={handlePick}
              className="hidden"
            />
          </label>
          {previewUrl && (
            <button
              type="button"
              onClick={onRemovePhoto}
              className="p-1.5 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 rounded-lg cursor-pointer transition"
              title="Quitar fotografía de la zona"
              aria-label="Quitar fotografía de la zona"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
