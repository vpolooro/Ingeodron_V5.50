import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Plane, RotateCcw, X } from 'lucide-react';
import { Survey, Zone } from '../types.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import { formatSurveyZoneCodesLabel, getSurveyZones } from '../utils/surveyZones.ts';

export interface FlightFilterPreset {
  value: string;
  label: string;
}

interface MultiFlightSelectProps {
  flights: Survey[];
  zones: Zone[];
  mode: string;
  customModeValue?: string;
  selectedFlightIds: number[];
  presets: FlightFilterPreset[];
  onSelectPreset: (presetValue: string) => void;
  onToggleFlight: (flightId: number) => void;
  onSelectSingle?: (flightId: number) => void;
  onClear?: () => void;
  clearLabel?: string;
  clearTitle?: string;
  variant?: 'default' | 'header' | 'mobileCompact';
  align?: 'left' | 'right';
  disabled?: boolean;
  emptyLabel?: string;
  title?: string;
  fullWidth?: boolean;
  maxWidthClass?: string;
}

export const MultiFlightSelect: React.FC<MultiFlightSelectProps> = ({
  flights,
  zones,
  mode,
  customModeValue = 'custom_flights',
  selectedFlightIds,
  presets,
  onSelectPreset,
  onToggleFlight,
  onSelectSingle,
  onClear,
  clearLabel = 'Limpiar',
  clearTitle = 'Limpiar selección y seleccionar el primer vuelo del listado',
  variant = 'default',
  align = 'left',
  disabled = false,
  emptyLabel = 'Sin vuelos registrados',
  title,
  fullWidth = false,
  maxWidthClass,
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const containerRef = useRef<HTMLDivElement | null>(null);
  const isMobileCompact = variant === 'mobileCompact';

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e: MouseEvent) => {
      if (isMobileCompact) return;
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
  }, [open, isMobileCompact]);

  const isSingleLocked = flights.length === 1;

  useEffect(() => {
    if ((disabled || isSingleLocked) && open) {
      setOpen(false);
    }
  }, [disabled, isSingleLocked, open]);

  const getFlightName = (f: Survey) => f.notes?.trim() || f.flightCode;

  const summaryLabel = useMemo(() => {
    if (flights.length === 0) return emptyLabel;
    if (isSingleLocked) {
      const f = flights[0];
      const name = getFlightName(f);
      if (variant === 'header' || variant === 'mobileCompact') {
        return `${formatDateEu(f.surveyDate)} · ${name}`;
      }
      const zCodes = formatSurveyZoneCodesLabel(f, zones);
      return `${formatDateEu(f.surveyDate)} · ${name}${zCodes ? ` · ${zCodes}` : ''}`;
    }
    if (mode === customModeValue && selectedFlightIds.length > 0) {
      const selected = flights.filter((f) => selectedFlightIds.includes(f.id));
      if (selected.length === 1) {
        const f = selected[0];
        const name = getFlightName(f);
        if (variant === 'header' || variant === 'mobileCompact') {
          return `${formatDateEu(f.surveyDate)} · ${name}`;
        }
        const zCodes = formatSurveyZoneCodesLabel(f, zones);
        return `${formatDateEu(f.surveyDate)} · ${name}${zCodes ? ` · ${zCodes}` : ''}`;
      }
      if (selected.length > 1) {
        if (variant === 'mobileCompact') {
          return `${selected.length} vuelos`;
        }
        const preview = selected
          .slice(0, 2)
          .map((f) => getFlightName(f))
          .join(', ');
        return `${selected.length} vuelos (${preview}${selected.length > 2 ? '…' : ''})`;
      }
    }
    if (variant === 'mobileCompact' && mode === 'all') {
      return `Todos (${flights.length})`;
    }
    return presets.find((p) => p.value === mode)?.label || presets[0]?.label || 'Seleccionar vuelos';
  }, [isSingleLocked, mode, customModeValue, selectedFlightIds, flights, zones, presets, variant, emptyLabel]);

  const filteredFlights = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return flights;
    return flights.filter((f) => {
      const fZones = getSurveyZones(f, zones);
      return (
        getFlightName(f).toLowerCase().includes(q) ||
        f.flightCode.toLowerCase().includes(q) ||
        formatDateEu(f.surveyDate).toLowerCase().includes(q) ||
        fZones.some(
          (z) => z.name.toLowerCase().includes(q) || z.code.toLowerCase().includes(q)
        )
      );
    });
  }, [flights, query, zones]);

  const isCustomActive = mode === customModeValue && selectedFlightIds.length > 0;
  const isDefaultFirstSelected =
    isCustomActive &&
    selectedFlightIds.length === 1 &&
    flights.length > 0 &&
    selectedFlightIds[0] === flights[0].id;
  const isHeader = variant === 'header';

  if (isSingleLocked) {
    if (isMobileCompact) {
      return (
        <div
          className={`px-2 py-1 rounded-lg bg-[#111827] border border-emerald-500/35 text-emerald-300 text-[11px] font-semibold leading-tight inline-flex items-center gap-1 min-w-0 cursor-default select-none ${maxWidthClass || 'max-w-[135px]'}`}
          title={summaryLabel}
          aria-label={`Vuelo activo: ${summaryLabel}`}
        >
          <Plane className="w-3 h-3 text-emerald-400 shrink-0" />
          <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        </div>
      );
    }
    if (isHeader) {
      return (
        <div
          className="w-full bg-transparent text-emerald-300 font-bold text-sm sm:text-[15px] leading-tight inline-flex items-center min-w-0 cursor-default"
          title={summaryLabel}
        >
          <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        </div>
      );
    }
    return (
      <div
        className={`bg-[#111827] border border-gray-700/80 rounded-lg ${
          fullWidth ? 'w-full px-2.5 py-2 text-xs' : 'px-2.5 py-1 text-[11px] min-w-[220px] max-w-[330px]'
        } font-medium text-white inline-flex items-center gap-2 min-w-0 cursor-default select-none`}
        title={summaryLabel}
        aria-label={`Vuelo activo: ${summaryLabel}`}
      >
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={
        isMobileCompact
          ? 'min-w-0'
          : isHeader || fullWidth
            ? 'relative w-full min-w-0'
            : 'relative inline-block'
      }
    >
      <button
        type="button"
        disabled={disabled || flights.length === 0}
        onClick={() => setOpen((prev) => !prev)}
        title={title}
        className={
          isMobileCompact
            ? `px-2 py-1 rounded-lg bg-[#111827] border border-emerald-500/50 hover:border-emerald-400 text-emerald-300 text-[11px] font-semibold leading-tight inline-flex items-center gap-1 min-w-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${maxWidthClass || 'max-w-[135px]'}`
            : isHeader
              ? `w-full bg-transparent text-emerald-300 font-bold text-sm sm:text-[15px] leading-tight focus:outline-none cursor-pointer inline-flex items-center justify-between gap-2 min-w-0 disabled:opacity-50 disabled:cursor-not-allowed`
              : `bg-[#111827] border rounded-lg ${
                  fullWidth ? 'w-full px-2.5 py-2 text-xs' : 'px-2.5 py-1 text-[11px] min-w-[220px] max-w-[330px]'
                } font-medium outline-none transition cursor-pointer inline-flex items-center justify-between gap-2 disabled:opacity-50 disabled:cursor-not-allowed ${
                  open || isCustomActive
                    ? 'border-cyan-500 text-white'
                    : 'border-gray-700 text-white hover:border-gray-500'
                }`
        }
        aria-expanded={open}
      >
        {isMobileCompact && <Plane className="w-3 h-3 text-emerald-400 shrink-0" />}
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        <ChevronDown
          className={`${isHeader ? 'w-4 h-4' : isMobileCompact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0 transition-transform ${
            isHeader || isMobileCompact
              ? open
                ? 'rotate-180 text-emerald-200'
                : 'text-emerald-300'
              : open
                ? 'rotate-180 text-cyan-400'
                : 'text-gray-400'
          }`}
        />
      </button>

      {open &&
        (() => {
          if (isMobileCompact && typeof document !== 'undefined') {
            return createPortal(
              <div
                className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={() => setOpen(false)}
                role="dialog"
                aria-modal="true"
                aria-label="Vuelos"
              >
                <div
                  className="bg-[#111827] border border-gray-700 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-4 py-3 border-b border-gray-800 flex items-center justify-between gap-2 bg-[#0b0f17]/70 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Plane className="w-4 h-4 text-emerald-400 shrink-0" />
                      <h3 className="text-sm font-bold text-white truncate">
                        Vuelo Activo
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="p-1 text-gray-400 hover:text-white rounded-lg cursor-pointer shrink-0"
                      aria-label="Cerrar listado de vuelos"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <ul className="divide-y divide-gray-800 flex-1 min-h-0 overflow-y-auto">
                    {presets.map((p) => {
                      const active = mode === p.value;
                      return (
                        <li key={`m-preset-${p.value}`}>
                          <button
                            type="button"
                            onClick={() => {
                              onSelectPreset(p.value);
                              setQuery('');
                              setOpen(false);
                            }}
                            className={`w-full text-left px-4 py-3.5 text-sm flex items-center justify-between gap-2 transition cursor-pointer ${
                              active
                                ? 'bg-emerald-600/15 text-emerald-300 font-semibold'
                                : 'text-gray-200 hover:bg-gray-800/60'
                            }`}
                          >
                            <span className="truncate">{p.label}</span>
                            {active && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                          </button>
                        </li>
                      );
                    })}
                    {flights.length === 0 ? (
                      <li className="px-4 py-6 text-center text-xs text-gray-400">
                        {emptyLabel}
                      </li>
                    ) : (
                      flights.map((flight) => {
                        const isSelected = isCustomActive && selectedFlightIds.includes(flight.id);
                        const fZones = getSurveyZones(flight, zones);
                        const fZoneLabel =
                          fZones.length === 1
                            ? fZones[0].code
                            : fZones.length > 1
                              ? `${fZones[0].code} +${fZones.length - 1}`
                              : '';
                        return (
                          <li key={`mfs-m-${flight.id}`}>
                            <button
                              type="button"
                              onClick={() => {
                                if (onSelectSingle) {
                                  onSelectSingle(flight.id);
                                } else {
                                  onToggleFlight(flight.id);
                                }
                                setQuery('');
                                setOpen(false);
                              }}
                              className={`w-full text-left px-4 py-3 flex items-center justify-between gap-2.5 transition cursor-pointer ${
                                isSelected
                                  ? 'bg-emerald-600/15 text-white font-semibold'
                                  : 'text-gray-200 hover:bg-gray-800/60'
                              }`}
                            >
                              <div className="flex items-center gap-2 min-w-0 flex-1">
                                <span className="font-mono text-xs text-emerald-400 shrink-0 tabular-nums">
                                  {formatDateEu(flight.surveyDate)}
                                </span>
                                <span className="text-sm truncate">{getFlightName(flight)}</span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                {fZoneLabel && (
                                  <span className="text-[10px] text-gray-400 font-mono">
                                    {fZoneLabel}
                                  </span>
                                )}
                                {isSelected && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                              </div>
                            </button>
                          </li>
                        );
                      })
                    )}
                  </ul>
                  <div className="px-4 py-3 border-t border-gray-800 bg-[#0b0f17]/70 flex justify-end shrink-0">
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="w-full sm:w-auto px-4 py-2 rounded-xl bg-gray-800 hover:bg-gray-700 text-gray-200 text-xs font-semibold border border-gray-700 transition cursor-pointer"
                    >
                      Cerrar
                    </button>
                  </div>
                </div>
              </div>,
              document.body
            );
          }

          return (
            <div
              className={`absolute top-full mt-2.5 z-50 ${
                isHeader
                  ? 'w-full sm:w-96 min-w-[260px] max-w-[calc(100vw-24px)] text-xs p-2.5'
                  : 'w-full sm:w-80 min-w-[260px] max-w-[calc(100vw-24px)] text-[11px] p-2'
              } bg-[#0f1623] border border-gray-700 rounded-xl shadow-2xl space-y-2 ${
                align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
              }`}
            >
              {/* Quick presets */}
              {presets.length > 0 && (
                <div className="space-y-1">
                  {presets.map((p) => {
                    const active = mode === p.value;
                    return (
                      <button
                        key={p.value}
                        type="button"
                        onClick={() => {
                          onSelectPreset(p.value);
                          setOpen(false);
                        }}
                        className={`w-full text-left px-2.5 py-2.5 sm:py-1.5 rounded-lg flex items-center justify-between transition cursor-pointer ${
                          active
                            ? 'bg-emerald-600/20 text-emerald-300 font-semibold border border-emerald-500/40'
                            : 'text-gray-300 hover:bg-gray-800/80 hover:text-white border border-transparent'
                        }`}
                      >
                        <span className="truncate">{p.label}</span>
                        {active && <Check className="w-4 h-4 text-emerald-400 shrink-0" />}
                      </button>
                    );
                  })}
                </div>
              )}

              <div className={`${presets.length > 0 ? 'border-t border-gray-800 pt-2 ' : ''}space-y-2`}>
                <div className="flex items-center justify-between px-1">
                  <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold flex items-center gap-1">
                    <Plane className="w-3 h-3 text-emerald-400" /> Uno o varios vuelos
                  </span>
                  {isCustomActive && (
                    <span className="text-[10px] font-mono text-emerald-300 font-semibold">
                      {selectedFlightIds.length} sel.
                    </span>
                  )}
                </div>

                {flights.length > 6 && (
                  <input
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Buscar nombre, fecha o zona..."
                    className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg px-3 py-1 text-[11px] text-white placeholder-gray-500 outline-none focus:border-emerald-500"
                  />
                )}

                <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
                  {filteredFlights.length === 0 ? (
                    <div className="text-center text-gray-500 py-4 text-xs">
                      No hay vuelos que coincidan.
                    </div>
                  ) : (
                    filteredFlights.map((flight) => {
                      const isChecked = isCustomActive && selectedFlightIds.includes(flight.id);
                      const isSoleSelected = isChecked && selectedFlightIds.length === 1;
                      const fZones = getSurveyZones(flight, zones);
                      const fZoneLabel =
                        fZones.length === 1
                          ? fZones[0].code
                          : fZones.length > 1
                            ? `${fZones[0].code} +${fZones.length - 1}`
                            : '';
                      return (
                        <div
                          key={`mfs-${flight.id}`}
                          className={`group w-full rounded-lg flex items-center gap-1 transition ${
                            isChecked
                              ? 'bg-emerald-600/15 text-white font-semibold'
                              : 'text-gray-300 hover:bg-gray-800/70 hover:text-white'
                          }`}
                        >
                          <button
                            type="button"
                            onClick={() => onToggleFlight(flight.id)}
                            className="flex-1 min-w-0 text-left px-2 py-2.5 sm:py-1.5 flex items-center gap-2 cursor-pointer"
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                                isChecked
                                  ? 'bg-emerald-500 border-emerald-400 text-white'
                                  : 'border-gray-600 bg-transparent'
                              }`}
                            >
                              {isChecked && <Check className="w-2.5 h-2.5" />}
                            </span>
                            <span className="font-mono text-[11px] text-emerald-300/90 shrink-0 tabular-nums">
                              {formatDateEu(flight.surveyDate)}
                            </span>
                            <span className="truncate">{getFlightName(flight)}</span>
                            {fZoneLabel && (
                              <span
                                title={fZones.map((z) => z.name).join(', ')}
                                className="ml-auto text-[9px] px-1.5 py-0.5 rounded bg-gray-800 text-cyan-300 font-mono shrink-0"
                              >
                                {fZoneLabel}
                              </span>
                            )}
                          </button>
                          {onSelectSingle && !isSoleSelected && (
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onSelectSingle(flight.id);
                                setOpen(false);
                              }}
                              className="mr-1.5 px-2 py-1 sm:px-1.5 sm:py-0.5 rounded text-[10px] sm:text-[9px] font-semibold bg-gray-800 hover:bg-emerald-600 text-gray-300 hover:text-white border border-gray-700 hover:border-emerald-500 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition cursor-pointer shrink-0"
                              title={`Seleccionar únicamente el vuelo ${getFlightName(flight)}`}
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
                {onClear && flights.length > 0 ? (
                  <button
                    type="button"
                    disabled={isDefaultFirstSelected}
                    title={clearTitle}
                    onClick={() => {
                      onClear();
                      setQuery('');
                      setOpen(false);
                    }}
                    className="px-3 py-1.5 sm:px-2 sm:py-1 text-[11px] sm:text-[10px] rounded-lg bg-gray-800 hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed text-gray-200 font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    {clearLabel}
                  </button>
                ) : (
                  <span />
                )}
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="px-3.5 py-1.5 sm:px-2.5 sm:py-1 text-[11px] sm:text-[10px] rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold transition cursor-pointer"
                >
                  Aplicar
                </button>
              </div>
            </div>
          );
        })()}
    </div>
  );
};
