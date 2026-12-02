import React from 'react';
import { Check, Layers } from 'lucide-react';
import { Quarry, Zone } from '../types.ts';

interface MultiZonePickerProps {
  zones: Zone[];
  selectedZoneIds: number[];
  onChange: (nextZoneIds: number[]) => void;
  quarries?: Quarry[];
  label?: string;
  helperText?: string;
  emptyText?: string;
}

export const MultiZonePicker: React.FC<MultiZonePickerProps> = ({
  zones,
  selectedZoneIds,
  onChange,
  quarries = [],
  label = 'Zonas Vinculadas al Vuelo:',
  helperText = 'Puedes asignar una o varias zonas de trabajo a este vuelo.',
  emptyText = 'No hay zonas disponibles.',
}) => {
  const selectedSet = new Set(selectedZoneIds);
  const allSelected = zones.length > 0 && zones.every((z) => selectedSet.has(z.id));
  const showQuarryName = new Set(zones.map((z) => z.quarryId)).size > 1 && quarries.length > 0;
  const quarryById = new Map(quarries.map((q) => [q.id, q]));

  const toggleZone = (zoneId: number) => {
    if (selectedSet.has(zoneId)) {
      onChange(selectedZoneIds.filter((id) => id !== zoneId));
    } else {
      onChange([...selectedZoneIds, zoneId]);
    }
  };

  const handleSelectAll = () => {
    if (allSelected) {
      onChange(zones[0] ? [zones[0].id] : []);
    } else {
      onChange(zones.map((z) => z.id));
    }
  };

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <label className="text-gray-300 font-medium flex items-center gap-1.5">
          <Layers className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span>{label}</span>
          <span className="font-mono text-[11px] text-cyan-300">
            ({selectedZoneIds.length}/{zones.length})
          </span>
        </label>
        {zones.length > 1 && (
          <button
            type="button"
            onClick={handleSelectAll}
            className="text-[11px] font-semibold text-cyan-400 hover:text-cyan-300 cursor-pointer transition"
          >
            {allSelected ? 'Dejar solo primera' : 'Seleccionar todas'}
          </button>
        )}
      </div>

      {zones.length === 0 ? (
        <div className="p-3 rounded-lg border border-gray-800 bg-[#0b0f17] text-gray-400 text-xs">
          {emptyText}
        </div>
      ) : (
        <div className="max-h-44 overflow-y-auto rounded-xl border border-gray-700 bg-[#0b0f17] p-2 space-y-1">
          {zones.map((z) => {
            const isSelected = selectedSet.has(z.id);
            const qItem = showQuarryName ? quarryById.get(z.quarryId) : undefined;
            return (
              <button
                key={z.id}
                type="button"
                onClick={() => toggleZone(z.id)}
                aria-pressed={isSelected}
                className={`w-full text-left px-2.5 py-2 rounded-lg border flex items-center justify-between gap-2 transition cursor-pointer ${
                  isSelected
                    ? 'bg-cyan-500/15 border-cyan-500/45 text-white'
                    : 'bg-transparent border-transparent hover:bg-gray-800/70 text-gray-300'
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition ${
                      isSelected
                        ? 'bg-cyan-500 border-cyan-400 text-slate-950'
                        : 'border-gray-600 bg-[#111827]'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                  </span>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold truncate">
                      {z.name}{' '}
                      <span className="font-mono text-[11px] text-cyan-300">({z.code})</span>
                    </div>
                    {qItem && (
                      <div className="text-[10px] text-gray-400 truncate">{qItem.name}</div>
                    )}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selectedZoneIds.length === 0 ? (
        <p className="text-[11px] text-red-400 font-medium">
          Debes seleccionar al menos una zona para guardar el vuelo.
        </p>
      ) : (
        <p className="text-[11px] text-gray-400">{helperText}</p>
      )}
    </div>
  );
};
