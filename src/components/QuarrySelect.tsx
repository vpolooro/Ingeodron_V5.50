import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown, Layers, X } from 'lucide-react';
import { Quarry } from '../types.ts';

interface QuarrySelectProps {
  quarries: Quarry[];
  value: number | 'all' | '';
  allowAll?: boolean;
  onChange: (value: number | 'all') => void;
  align?: 'left' | 'right';
  disabled?: boolean;
  emptyLabel?: string;
  title?: string;
  variant?: 'default' | 'mobileCompact';
  maxWidthClass?: string;
}

export const QuarrySelect: React.FC<QuarrySelectProps> = ({
  quarries,
  value,
  allowAll = true,
  onChange,
  align = 'left',
  disabled = false,
  emptyLabel = 'Sin explotaciones asignadas',
  title,
  variant = 'default',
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

  const isSingleLocked = quarries.length === 1;

  useEffect(() => {
    if ((disabled || isSingleLocked) && open) {
      setOpen(false);
    }
  }, [disabled, isSingleLocked, open]);

  const isAllSelected = value === 'all' && allowAll && quarries.length > 1;

  const summaryLabel = useMemo(() => {
    if (quarries.length === 0) return emptyLabel;
    if (isAllSelected) {
      return isMobileCompact
        ? `Todas (${quarries.length})`
        : `Todas las explotaciones (${quarries.length})`;
    }
    const active = quarries.find((q) => q.id === value);
    return active?.name || quarries[0]?.name || emptyLabel;
  }, [quarries, emptyLabel, isAllSelected, isMobileCompact, value]);

  const filteredQuarries = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return quarries;
    return quarries.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        (item.code || '').toLowerCase().includes(q) ||
        (item.location || '').toLowerCase().includes(q)
    );
  }, [quarries, query]);

  if (isSingleLocked) {
    if (isMobileCompact) {
      return (
        <div
          className={`px-2 py-1 rounded-lg bg-[#111827] border border-blue-500/35 text-white text-[11px] font-semibold leading-tight inline-flex items-center gap-1 min-w-0 cursor-default select-none ${maxWidthClass || 'max-w-[125px]'}`}
          title={summaryLabel}
          aria-label={`Explotación: ${summaryLabel}`}
        >
          <Layers className="w-3 h-3 text-blue-400 shrink-0" />
          <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        </div>
      );
    }
    return (
      <div
        className="w-full bg-transparent text-white font-bold text-sm sm:text-[15px] leading-tight inline-flex items-center min-w-0 cursor-default"
        title={summaryLabel}
      >
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
      </div>
    );
  }

  const renderDesktopOptionsBody = () => (
    <>
      {allowAll && quarries.length > 1 && (
        <div className="space-y-1">
          <button
            type="button"
            onClick={() => {
              onChange('all');
              setQuery('');
              setOpen(false);
            }}
            className={`w-full text-left px-2.5 py-2.5 sm:py-1.5 rounded-lg flex items-center justify-between transition cursor-pointer ${
              isAllSelected
                ? 'bg-blue-600/20 text-blue-300 font-semibold border border-blue-500/40'
                : 'text-gray-300 hover:bg-gray-800/80 hover:text-white border border-transparent'
            }`}
          >
            <span className="truncate">Todas las explotaciones ({quarries.length})</span>
            {isAllSelected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
          </button>
        </div>
      )}

      <div
        className={`${allowAll && quarries.length > 1 ? 'border-t border-gray-800 pt-2 ' : ''}space-y-2`}
      >
        <div className="flex items-center justify-between px-1">
          <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold flex items-center gap-1">
            <Layers className="w-3 h-3 text-blue-400" /> Explotaciones
          </span>
          <span className="text-[10px] font-mono text-blue-300 font-semibold">
            {quarries.length}
          </span>
        </div>

        {quarries.length > 6 && (
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar explotación..."
            className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg px-3 py-1 text-[11px] text-white placeholder-gray-500 outline-none focus:border-blue-500"
          />
        )}

        <div className="max-h-52 overflow-y-auto space-y-1 pr-0.5">
          {filteredQuarries.length === 0 ? (
            <div className="text-center text-gray-500 py-4 text-xs">
              No hay explotaciones que coincidan.
            </div>
          ) : (
            filteredQuarries.map((quarry) => {
              const isSelected = !isAllSelected && value === quarry.id;
              return (
                <button
                  key={`qs-${quarry.id}`}
                  type="button"
                  onClick={() => {
                    onChange(quarry.id);
                    setQuery('');
                    setOpen(false);
                  }}
                  className={`w-full rounded-lg text-left px-2 py-2.5 sm:py-1.5 flex items-center gap-2.5 transition cursor-pointer ${
                    isSelected
                      ? 'bg-blue-600/20 text-white font-semibold border border-blue-500/40'
                      : 'text-gray-300 hover:bg-gray-800/70 hover:text-white border border-transparent'
                  }`}
                >
                  <span
                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 ${
                      isSelected
                        ? 'bg-blue-500 border-blue-400 text-white'
                        : 'border-gray-600 bg-transparent'
                    }`}
                  >
                    {isSelected && <Check className="w-3 h-3" />}
                  </span>
                  <span className="truncate flex-1 min-w-0">{quarry.name}</span>
                  {quarry.location && (
                    <span className="text-[11px] text-gray-400 truncate max-w-[120px] shrink-0">
                      {quarry.location}
                    </span>
                  )}
                </button>
              );
            })
          )}
        </div>
      </div>
    </>
  );

  return (
    <div ref={containerRef} className={isMobileCompact ? 'min-w-0' : 'relative w-full min-w-0'}>
      <button
        type="button"
        disabled={disabled || quarries.length === 0}
        onClick={() => setOpen((prev) => !prev)}
        title={title}
        className={
          isMobileCompact
            ? `px-2 py-1 rounded-lg bg-[#111827] border border-blue-500/50 hover:border-blue-400 text-white text-[11px] font-semibold leading-tight inline-flex items-center gap-1 min-w-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${maxWidthClass || 'max-w-[125px]'}`
            : 'w-full bg-transparent text-white font-bold text-sm sm:text-[15px] leading-tight focus:outline-none cursor-pointer inline-flex items-center justify-between gap-2 min-w-0 disabled:opacity-50 disabled:cursor-not-allowed'
        }
        aria-expanded={open}
      >
        {isMobileCompact && <Layers className="w-3 h-3 text-blue-400 shrink-0" />}
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        <ChevronDown
          className={`${isMobileCompact ? 'w-3 h-3' : 'w-4 h-4'} shrink-0 transition-transform ${
            open ? 'rotate-180 text-blue-200' : 'text-blue-400'
          }`}
        />
      </button>

      {open &&
        (isMobileCompact && typeof document !== 'undefined'
          ? createPortal(
              <div
                className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4"
                onClick={() => setOpen(false)}
                role="dialog"
                aria-modal="true"
                aria-label="Explotaciones"
              >
                <div
                  className="bg-[#111827] border border-gray-700 rounded-2xl w-full max-w-sm shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="px-4 py-3 border-b border-gray-800 flex items-center justify-between gap-2 bg-[#0b0f17]/70 shrink-0">
                    <div className="flex items-center gap-2 min-w-0">
                      <Layers className="w-4 h-4 text-blue-400 shrink-0" />
                      <h3 className="text-sm font-bold text-white truncate">
                        Explotación
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="p-1 text-gray-400 hover:text-white rounded-lg cursor-pointer shrink-0"
                      aria-label="Cerrar listado de explotaciones"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <ul className="divide-y divide-gray-800 flex-1 min-h-0 overflow-y-auto">
                    {allowAll && quarries.length > 1 && (
                      <li>
                        <button
                          type="button"
                          onClick={() => {
                            onChange('all');
                            setQuery('');
                            setOpen(false);
                          }}
                          className={`w-full text-left px-4 py-3.5 text-sm flex items-center justify-between gap-2 transition cursor-pointer ${
                            isAllSelected
                              ? 'bg-blue-600/15 text-blue-300 font-semibold'
                              : 'text-gray-200 hover:bg-gray-800/60'
                          }`}
                        >
                          <span className="truncate">Todas las explotaciones ({quarries.length})</span>
                          {isAllSelected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                        </button>
                      </li>
                    )}
                    {quarries.map((quarry) => {
                      const isSelected = !isAllSelected && value === quarry.id;
                      return (
                        <li key={`qs-m-${quarry.id}`}>
                          <button
                            type="button"
                            onClick={() => {
                              onChange(quarry.id);
                              setQuery('');
                              setOpen(false);
                            }}
                            className={`w-full text-left px-4 py-3.5 text-sm flex items-center justify-between gap-2 transition cursor-pointer ${
                              isSelected
                                ? 'bg-blue-600/15 text-white font-semibold'
                                : 'text-gray-200 hover:bg-gray-800/60'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="truncate">{quarry.name}</div>
                              {quarry.location && (
                                <div className="text-[11px] text-gray-400 truncate mt-0.5">
                                  {quarry.location}
                                </div>
                              )}
                            </div>
                            {isSelected && <Check className="w-4 h-4 text-blue-400 shrink-0" />}
                          </button>
                        </li>
                      );
                    })}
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
            )
          : (
              <div
                className={`absolute top-full mt-2.5 z-50 w-full sm:w-96 min-w-[260px] max-w-[calc(100vw-24px)] text-xs p-2.5 bg-[#0f1623] border border-gray-700 rounded-xl shadow-2xl space-y-2 ${
                  align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
                }`}
              >
                {renderDesktopOptionsBody()}
              </div>
            ))}
    </div>
  );
};
