import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, MapPin, RotateCcw } from 'lucide-react';
import { Quarry, Zone } from '../types.ts';

interface MultiZoneSelectProps {
  zones: Zone[];
  quarries?: Quarry[];
  selectedZoneIds: number[];
  onToggleZone: (zoneId: number) => void;
  onSelectAll: () => void;
  onSelectSingle?: (zoneId: number) => void;
  disabled?: boolean;
  align?: 'left' | 'right';
  emptyLabel?: string;
  title?: string;
}

export const MultiZoneSelect: React.FC<MultiZoneSelectProps> = ({
  zones,
  quarries = [],
  selectedZoneIds,
  onToggleZone,
  onSelectAll,
  onSelectSingle,
  disabled = false,
  align = 'left',
  emptyLabel = 'Sin zonas registradas',
  title,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [open]);

  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);

  const quarryById = useMemo(
    () => new Map(quarries.map((q) => [q.id, q])),
    [quarries]
  );

  const uniqueQuarryCount = useMemo(
    () => new Set(zones.map((z) => z.quarryId)).size,
    [zones]
  );

  const isAllSelected =
    selectedZoneIds.length === 0 ||
    (zones.length > 0 && selectedZoneIds.length >= zones.length);

  const selectedZones = useMemo(
    () => zones.filter((z) => selectedZoneIds.includes(z.id)),
    [zones, selectedZoneIds]
  );

  const summaryLabel = useMemo(() => {
    if (zones.length === 0) return emptyLabel;
    if (isAllSelected) {
      return `Todas las zonas (${zones.length} ${zones.length === 1 ? 'zona' : 'zonas'})`;
    }
    if (selectedZones.length === 1) {
      const z = selectedZones[0];
      return `${z.code} — ${z.name}`;
    }
    const preview = selectedZones
      .slice(0, 2)
      .map((z) => z.name)
      .join(', ');
    return `${selectedZones.length} zonas (${preview}${selectedZones.length > 2 ? '…' : ''})`;
  }, [zones.length, emptyLabel, isAllSelected, selectedZones]);

  const filteredZones = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return zones;
    return zones.filter((z) => {
      const quarryName = quarryById.get(z.quarryId)?.name || '';
      return (
        z.name.toLowerCase().includes(q) ||
        z.code.toLowerCase().includes(q) ||
        quarryName.toLowerCase().includes(q)
      );
    });
  }, [zones, query, quarryById]);

  return (
    <div ref={containerRef} className="relative w-full">
      <button
        type="button"
        disabled={disabled || zones.length === 0}
        onClick={() => setOpen((prev) => !prev)}
        title={title}
        className={`w-full bg-[#0b0f17] border rounded-lg px-2.5 py-2 text-xs font-medium outline-none transition cursor-pointer inline-flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
          open || !isAllSelected
            ? 'border-blue-500 text-white'
            : 'border-gray-700 text-white hover:border-gray-500'
        }`}
        aria-expanded={open}
      >
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        <ChevronDown
          className={`w-3.5 h-3.5 shrink-0 transition-transform ${
            open ? 'rotate-180 text-blue-400' : 'text-gray-400'
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-2 z-50 w-full sm:w-80 min-w-[260px] max-w-[calc(100vw-24px)] bg-[#0f1623] border border-gray-700 rounded-xl shadow-2xl p-2 text-[11px] space-y-2 ${
            align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          }`}
        >
          <button
            type="button"
            onClick={() => {
              onSelectAll();
              setOpen(false);
            }}
            className={`w-full text-left px-2.5 py-2.5 sm:py-1.5 rounded-lg flex items-center justify-between transition cursor-pointer ${
              isAllSelected
                ? 'bg-blue-600/20 text-blue-300 font-semibold border border-blue-500/40'
                : 'text-gray-300 hover:bg-gray-800/80 hover:text-white'
            }`}
          >
            <span className="truncate">
              Todas las zonas ({zones.length})
            </span>
            {isAllSelected && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
          </button>

          <div className="border-t border-gray-800 pt-2 space-y-1.5">
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold flex items-center gap-1">
                <MapPin className="w-3 h-3 text-blue-400" /> Una o varias zonas
              </span>
              {!isAllSelected && (
                <span className="text-[10px] font-mono text-blue-300 font-semibold">
                  {selectedZones.length} sel.
                </span>
              )}
            </div>

            {zones.length > 6 && (
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar código o nombre de zona..."
                className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg px-2.5 py-1 text-[11px] text-white placeholder-gray-500 outline-none focus:border-blue-500"
              />
            )}

            <div className="max-h-52 overflow-y-auto space-y-0.5 pr-0.5">
              {filteredZones.length === 0 ? (
                <div className="text-center text-gray-500 py-3 text-[10px]">
                  No hay zonas que coincidan.
                </div>
              ) : (
                filteredZones.map((zone) => {
                  const isChecked = !isAllSelected && selectedZoneIds.includes(zone.id);
                  const isSoleSelected = isChecked && selectedZoneIds.length === 1;
                  const quarryName = uniqueQuarryCount > 1 ? quarryById.get(zone.quarryId)?.name : '';
                  return (
                    <div
                      key={`mzs-${zone.id}`}
                      className={`group w-full rounded-lg flex items-center gap-1 transition ${
                        isChecked
                          ? 'bg-blue-600/15 text-white font-semibold'
                          : 'text-gray-300 hover:bg-gray-800/70 hover:text-white'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => onToggleZone(zone.id)}
                        className="flex-1 min-w-0 text-left px-2 py-2.5 sm:py-1.5 flex items-center gap-2 cursor-pointer"
                      >
                        <span
                          className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                            isChecked
                              ? 'bg-blue-500 border-blue-400 text-white'
                              : 'border-gray-600 bg-transparent'
                          }`}
                        >
                          {isChecked && <Check className="w-2.5 h-2.5" />}
                        </span>
                        <span className="font-mono text-cyan-300 shrink-0">{zone.code}</span>
                        <span className="truncate">{zone.name}</span>
                        {quarryName && (
                          <span
                            title={quarryName}
                            className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-gray-800 text-gray-400 truncate max-w-[90px] shrink-0"
                          >
                            {quarryName}
                          </span>
                        )}
                      </button>
                      {onSelectSingle && !isSoleSelected && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectSingle(zone.id);
                            setOpen(false);
                          }}
                          className="mr-1.5 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded text-[10px] sm:text-[9px] font-semibold bg-gray-800 hover:bg-blue-600 text-gray-300 hover:text-white border border-gray-700 hover:border-blue-500 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition cursor-pointer shrink-0"
                          title={`Seleccionar únicamente la zona ${zone.name}`}
                        >
                          Solo
                        </button>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div className="border-t border-gray-800 pt-1.5 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={isAllSelected}
              onClick={() => {
                onSelectAll();
                setQuery('');
                setOpen(false);
              }}
              className="px-3 py-1.5 sm:px-2 sm:py-1 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed text-gray-200 text-[11px] sm:text-[10px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
            >
              <RotateCcw className="w-3 h-3" />
              Todas
            </button>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3.5 py-1.5 sm:px-2.5 sm:py-1 rounded bg-blue-600 hover:bg-blue-500 text-white text-[11px] sm:text-[10px] font-semibold transition cursor-pointer"
            >
              Aplicar
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
