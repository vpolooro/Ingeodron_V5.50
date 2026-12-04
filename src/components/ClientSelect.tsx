import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Building, Check, ChevronDown, RotateCcw } from 'lucide-react';
import { Client } from '../types.ts';

interface ClientSelectProps {
  clients: Client[];
  value: number | 'all';
  onChange: (value: number | 'all') => void;
  allowAll?: boolean;
  align?: 'left' | 'right';
  disabled?: boolean;
  emptyLabel?: string;
  title?: string;
}

export const ClientSelect: React.FC<ClientSelectProps> = ({
  clients,
  value,
  onChange,
  allowAll = false,
  align = 'left',
  disabled = false,
  emptyLabel = 'Sin clientes registrados',
  title = 'Seleccionar cliente para visualizar exclusivamente sus explotaciones y datos',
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

  const isAllSelected = allowAll && value === 'all';
  const effectiveSingleClientId =
    !isAllSelected && typeof value === 'number' && clients.some((c) => c.id === value)
      ? value
      : !allowAll
        ? clients[0]?.id ?? null
        : null;

  const summaryLabel = useMemo(() => {
    if (clients.length === 0) return isAllSelected ? 'Todos los clientes (0)' : emptyLabel;
    if (isAllSelected) {
      return `Todos los clientes (${clients.length})`;
    }
    const active =
      clients.find((c) => c.id === effectiveSingleClientId) || (!allowAll ? clients[0] : undefined);
    return active?.name || (allowAll ? `Todos los clientes (${clients.length})` : emptyLabel);
  }, [allowAll, clients, effectiveSingleClientId, emptyLabel, isAllSelected]);

  const filteredClients = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.name.toLowerCase().includes(q) ||
        (c.code || '').toLowerCase().includes(q) ||
        (c.cif || '').toLowerCase().includes(q) ||
        (c.contactName || '').toLowerCase().includes(q)
    );
  }, [clients, query]);

  return (
    <div ref={containerRef} className="relative w-full min-w-0">
      <button
        type="button"
        disabled={disabled}
        onClick={() => setOpen((prev) => !prev)}
        title={title}
        className="w-full bg-transparent text-amber-200 font-bold text-sm sm:text-[15px] leading-tight focus:outline-none cursor-pointer inline-flex items-center justify-between gap-2 min-w-0 disabled:opacity-50 disabled:cursor-not-allowed"
        aria-expanded={open}
      >
        <span className="truncate text-left flex-1 min-w-0">{summaryLabel}</span>
        <ChevronDown
          className={`w-4 h-4 shrink-0 transition-transform ${
            open ? 'rotate-180 text-amber-200' : 'text-amber-400'
          }`}
        />
      </button>

      {open && (
        <div
          className={`absolute top-full mt-2.5 z-50 w-full sm:w-96 min-w-[260px] max-w-[calc(100vw-24px)] text-xs p-2.5 bg-[#0f1623] border border-gray-700 rounded-xl shadow-2xl space-y-2 ${
            align === 'right' ? 'left-0 sm:left-auto sm:right-0' : 'left-0'
          }`}
        >
          {allowAll && (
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
                    ? 'bg-amber-600/20 text-amber-300 font-semibold border border-amber-500/40'
                    : 'text-gray-300 hover:bg-gray-800/80 hover:text-white'
                }`}
              >
                <span className="truncate">Todos los clientes ({clients.length})</span>
                {isAllSelected && <Check className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
              </button>
            </div>
          )}

          <div className={`${allowAll ? 'border-t border-gray-800 pt-2' : ''} space-y-1.5`}>
            <div className="flex items-center justify-between px-1">
              <span className="text-[10px] uppercase tracking-wider text-gray-400 font-semibold flex items-center gap-1">
                <Building className="w-3 h-3 text-amber-400" /> Seleccionar cliente
              </span>
              <span className="text-[10px] font-mono text-amber-300 font-semibold">
                {clients.length}
              </span>
            </div>

            {clients.length > 6 && (
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar nombre, código o CIF..."
                className="w-full bg-[#0b0f17] border border-gray-700 rounded-lg px-2.5 py-1 text-[11px] text-white placeholder-gray-500 outline-none focus:border-amber-500"
              />
            )}

            <div className="max-h-52 overflow-y-auto space-y-0.5 pr-0.5">
              {filteredClients.length === 0 ? (
                <div className="text-center text-gray-500 py-3 text-[10px]">
                  No hay clientes que coincidan.
                </div>
              ) : (
                filteredClients.map((client) => {
                  const isSelected = !isAllSelected && effectiveSingleClientId === client.id;
                  return (
                    <button
                      key={`cs-${client.id}`}
                      type="button"
                      onClick={() => {
                        onChange(client.id);
                        setQuery('');
                        setOpen(false);
                      }}
                      className={`w-full rounded-lg text-left px-2 py-2.5 sm:py-1.5 flex items-center gap-2 transition cursor-pointer ${
                        isSelected
                          ? 'bg-amber-600/15 text-white font-semibold border border-amber-500/40'
                          : 'text-gray-300 hover:bg-gray-800/70 hover:text-white border border-transparent'
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-full flex items-center justify-center border shrink-0 ${
                          isSelected
                            ? 'bg-amber-500 border-amber-400 text-white'
                            : 'border-gray-600 bg-transparent'
                        }`}
                      >
                        {isSelected && <Check className="w-2.5 h-2.5" />}
                      </span>
                      {client.code && (
                        <span className="font-mono text-[11px] text-amber-300/90 shrink-0 tabular-nums">
                          {client.code}
                        </span>
                      )}
                      <span className="truncate flex-1 min-w-0">{client.name}</span>
                      {client.logoUrl && (
                        <img
                          src={client.logoUrl}
                          alt={client.name}
                          className="w-4 h-4 rounded object-contain bg-white/95 p-0.5 shrink-0"
                        />
                      )}
                    </button>
                  );
                })
              )}
            </div>
          </div>

          <div
            className={`border-t border-gray-800 pt-1.5 flex items-center gap-2 ${
              allowAll ? 'justify-between' : 'justify-end'
            }`}
          >
            {allowAll && (
              <button
                type="button"
                disabled={isAllSelected}
                title="Restablecer vista global de todos los clientes"
                onClick={() => {
                  onChange('all');
                  setQuery('');
                  setOpen(false);
                }}
                className="px-3 py-1.5 sm:px-2 sm:py-1 rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-40 disabled:cursor-not-allowed text-gray-200 text-[11px] sm:text-[10px] font-semibold inline-flex items-center gap-1 transition cursor-pointer"
              >
                <RotateCcw className="w-3 h-3" />
                Limpiar
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="px-3.5 py-1.5 sm:px-2.5 sm:py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[11px] sm:text-[10px] font-semibold transition cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
