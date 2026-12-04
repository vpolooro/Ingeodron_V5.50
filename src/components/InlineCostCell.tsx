import React, { useEffect, useRef, useState } from 'react';
import { formatEsNumber } from '../utils/numberFormat.ts';

interface InlineCostCellProps {
  value?: number;
  stockpileName: string;
  onCommit: (nextCostPerTonEur: number | undefined) => void;
  compact?: boolean;
  textSizeClass?: string;
  align?: 'left' | 'center' | 'right';
  inputWidthClass?: string;
  hideUnit?: boolean;
}

function normalizeValidCost(value?: number): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
    return Math.round(value * 100) / 100;
  }
  return undefined;
}

function parseCostInput(raw: string): number | null {
  const cleaned = raw.replace(/\s+/g, '').replace(/€/g, '').trim();
  if (!cleaned) return null;
  let normalized = cleaned;
  if (normalized.includes(',') && normalized.includes('.')) {
    normalized = normalized.replace(/\./g, '').replace(',', '.');
  } else if (normalized.includes(',')) {
    normalized = normalized.replace(',', '.');
  }
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1_000_000) {
    return NaN;
  }
  return Math.round(parsed * 100) / 100;
}

export const InlineCostCell: React.FC<InlineCostCellProps> = ({
  value,
  stockpileName,
  onCommit,
  compact = false,
  textSizeClass,
  align = 'right',
  inputWidthClass,
  hideUnit = false,
}) => {
  const safeVal = normalizeValidCost(value);
  const displayFormatted = safeVal !== undefined ? formatEsNumber(safeVal, 2) : '';
  const [draft, setDraft] = useState<string>(displayFormatted);
  const [isFocused, setIsFocused] = useState<boolean>(false);
  const skipBlurCommitRef = useRef<boolean>(false);

  const wrapperJustifyClass =
    align === 'center' ? 'justify-center' : align === 'left' ? 'justify-start' : 'justify-end';
  const inputAlignClass =
    align === 'center' ? 'text-center' : align === 'left' ? 'text-left' : 'text-right';
  const resolvedInputSizeClass = textSizeClass ?? (compact ? 'text-[11px]' : 'text-sm');
  const resolvedUnitSizeClass = textSizeClass ?? (compact ? 'text-[10px]' : 'text-xs');
  const resolvedWidthClass = inputWidthClass ?? (compact ? 'w-[60px]' : 'w-[76px]');

  useEffect(() => {
    if (!isFocused) {
      setDraft(safeVal !== undefined ? formatEsNumber(safeVal, 2) : '');
    }
  }, [safeVal, isFocused]);

  const commitValue = () => {
    const trimmed = draft.trim();
    if (trimmed === '') {
      setDraft('');
      if (safeVal !== undefined) {
        onCommit(undefined);
      }
      return;
    }

    const parsed = parseCostInput(trimmed);
    if (parsed === null || Number.isNaN(parsed)) {
      setDraft(safeVal !== undefined ? formatEsNumber(safeVal, 2) : '');
      return;
    }

    setDraft(formatEsNumber(parsed, 2));
    if (safeVal === undefined || Math.abs(parsed - safeVal) >= 0.005) {
      onCommit(parsed);
    }
  };

  return (
    <div
      className={`inline-flex items-center ${wrapperJustifyClass} gap-1`}
      onClick={(e) => e.stopPropagation()}
    >
      <input
        type="text"
        inputMode="decimal"
        aria-label={`Coste por tonelada de ${stockpileName} en €/t`}
        title="Haz clic para introducir o editar el coste por tonelada (Enter o salir para guardar; deja vacío para borrar)"
        placeholder="—"
        value={draft}
        onFocus={(e) => {
          skipBlurCommitRef.current = false;
          setIsFocused(true);
          const editStr = safeVal !== undefined ? safeVal.toFixed(2).replace('.', ',') : '';
          setDraft(editStr);
          requestAnimationFrame(() => {
            e.target.select();
          });
        }}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => {
          setIsFocused(false);
          if (skipBlurCommitRef.current) {
            skipBlurCommitRef.current = false;
            return;
          }
          commitValue();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            e.currentTarget.blur();
          } else if (e.key === 'Escape') {
            skipBlurCommitRef.current = true;
            setIsFocused(false);
            setDraft(safeVal !== undefined ? formatEsNumber(safeVal, 2) : '');
            e.currentTarget.blur();
          }
        }}
        className={
          compact
            ? `inline-metric-input ${resolvedWidthClass} bg-[#0b0f17] border border-amber-400/35 hover:border-amber-300/80 focus:border-amber-300 focus:ring-1 focus:ring-amber-300/30 rounded px-1 py-0.5 ${inputAlignClass} font-mono text-amber-200 font-semibold ${resolvedInputSizeClass} outline-none transition placeholder:text-gray-500`
            : `inline-metric-input ${resolvedWidthClass} bg-[#0b0f17] border border-amber-400/30 hover:border-amber-300/80 focus:border-amber-300 focus:ring-1 focus:ring-amber-300/30 rounded-md px-1.5 py-1 ${inputAlignClass} font-mono text-amber-200 font-semibold ${resolvedInputSizeClass} outline-none transition placeholder:text-gray-500`
        }
      />
      {!hideUnit && (
        <span className={`${resolvedUnitSizeClass} font-mono text-amber-300/80`}>
          €/t
        </span>
      )}
    </div>
  );
};
