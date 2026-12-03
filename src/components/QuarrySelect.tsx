import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Layers } from 'lucide-react';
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

  const isAllSelected = value === 'all' && allowAll && quarries.length > 1;

  const summaryLabel = useMemo(() => {
    if (quarries.length === 0) return emptyLabel;
    if (isAllSelected) {
      return `Todas las explotaciones (${quarries.length})`;
    }
    const active = quarries.find((q) => q.id === value);
    return active?.name || quarries[0]?.name || emptyLabel;
  }, [quarries, emptyLabel, isAllSelected, value]);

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

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <button
        type="button"
        disabled={disabled || quarries.length === 0}
        onClick={() => setOpen((prev) => !prev)}
        title={title}
        className="w-full bg-transparent text-white font-bold text-sm sm:text-[15px] leading-tight focus:outline-none cursor-pointer inline-flex items-center justify-between gap-2 min-w-0 disabled:opacity-50 disabled:cursor-not-allowed"
        aria-expanded={open}
      >
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform ${
            open ? 'rotate-180 text-blue-200' : 'text-blue-400'
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-2.5 z-50 w-full sm:w-96 min-w-[260px] max-w-[calc(100vw-24px)] text-xs p-2.5 bg-[#0f1623] border border-gray-700 rounded-xl shadow-2xl space-y-2 ${
            align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          }`}
        >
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
                    : 'text-gray-300 hover:bg-gray-800/80 hover:text-white'
                }`}
              >
                <span className="truncate">Todas las explotaciones ({quarries.length})</span>
                {isAllSelected && <Check className="w-3.5 h-3.5 text-blue-400 shrink-0" />}
              </button>
            </div>
          )}

          <div
            className={`${allowAll && quarries.length > 1 ? 'border-t border-gray-800 pt-2 ' : ''}space-y-1.5`}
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
                className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg px-2.5 py-1 text-[11px] text-white placeholder-gray-500 outline-none focus:border-blue-500"
              />
            )}

            <div className="max-h-52 overflow-y-auto space-y-0.5 pr-0.5">
              {filteredQuarries.length === 0 ? (
                <div className="text-center text-gray-500 py-3 text-[10px]">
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
                      className={`w-full rounded-lg text-left px-2 py-2.5 sm:py-1.5 flex items-center gap-2 transition cursor-pointer ${
                        isSelected
                          ? 'bg-blue-600/15 text-white font-semibold'
                          : 'text-gray-300 hover:bg-gray-800/70 hover:text-white'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded flex items-center justify-center border shrink-0 ${
                          isSelected
                            ? 'bg-blue-500 border-blue-400 text-white'
                            : 'border-gray-600 bg-transparent'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span className="truncate flex-1 min-w-0">{quarry.name}</span>
                      {quarry.location && (
                        <span className="text-[10px] text-gray-400 truncate max-w-[110px] shrink-0">
                          {quarry.location}
                        </span>
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
