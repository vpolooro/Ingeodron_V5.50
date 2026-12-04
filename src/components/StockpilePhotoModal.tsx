import React, { useEffect, useRef, useState } from 'react';
import { Camera, Download, Maximize2, Minimize2, X } from 'lucide-react';
import type { Stockpile } from '../types.ts';
import { getAuthenticatedPhotoSrc } from '../utils/stockpilePhotoUtils.ts';

interface StockpilePhotoModalProps {
  stockpile: Stockpile | null;
  onClose: () => void;
  onDownload: (stockpile: Stockpile) => void | Promise<void>;
}

export const StockpilePhotoModal: React.FC<StockpilePhotoModalProps> = ({
  stockpile,
  onClose,
  onDownload,
}) => {
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setIsFullscreen(false);
  }, [stockpile?.id]);

  useEffect(() => {
    const handleNativeFullscreenChange = () => {
      if (!document.fullscreenElement) {
        // Keep React fullscreen independent if triggered without native fullscreen;
        // only sync down if native fullscreen exited via Esc.
        setIsFullscreen(false);
      }
    };
    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleNativeFullscreenChange);
  }, []);

  useEffect(() => {
    if (!stockpile || !stockpile.photoUrl) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (isFullscreen) {
          e.stopPropagation();
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          }
          setIsFullscreen(false);
        } else {
          onClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [stockpile, isFullscreen, onClose]);

  if (!stockpile || !stockpile.photoUrl) return null;

  const toggleFullscreen = () => {
    if (isFullscreen) {
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      setIsFullscreen(false);
    } else {
      setIsFullscreen(true);
      const el = containerRef.current;
      if (el?.requestFullscreen) {
        void el.requestFullscreen().catch(() => {
          // Graceful fallback: React full-viewport overlay stays active
        });
      }
    }
  };

  const handleCloseModal = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setIsFullscreen(false);
    onClose();
  };

  return (
    <div
      ref={containerRef}
      className={
        isFullscreen
          ? 'fixed inset-0 z-[120] bg-black flex flex-col w-screen h-screen'
          : 'fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-6'
      }
      onClick={isFullscreen ? undefined : handleCloseModal}
    >
      <div
        className={
          isFullscreen
            ? 'w-full h-full flex flex-col bg-black'
            : 'glass-panel w-full max-w-3xl p-4 sm:p-5 rounded-2xl border border-gray-700 shadow-2xl space-y-3'
        }
        onClick={(e) => e.stopPropagation()}
      >
        <div
          className={
            isFullscreen
              ? 'flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-black/90 border-b border-gray-800 shrink-0'
              : 'flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-3'
          }
        >
          <div className="min-w-0">
            <h3 className="font-bold text-white text-sm sm:text-base truncate flex items-center gap-2">
              <Camera className="w-4 h-4 text-cyan-400 shrink-0" />
              <span>
                {stockpile.name} ({stockpile.code})
              </span>
            </h3>
            <p className="text-xs text-gray-400 truncate">
              {stockpile.material}
              {stockpile.photoFileName ? ` · ${stockpile.photoFileName}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={toggleFullscreen}
              className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
              title={isFullscreen ? 'Salir de pantalla completa' : 'Ver a pantalla completa'}
            >
              {isFullscreen ? (
                <>
                  <Minimize2 className="w-4 h-4" />
                  <span className="hidden sm:inline">Salir pantalla completa</span>
                </>
              ) : (
                <>
                  <Maximize2 className="w-4 h-4" />
                  <span className="hidden sm:inline">Pantalla completa</span>
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void onDownload(stockpile)}
              className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
            >
              <Download className="w-4 h-4" />
              <span className="hidden sm:inline">Descargar Foto</span>
            </button>
            <button
              type="button"
              onClick={handleCloseModal}
              className={
                isFullscreen
                  ? 'px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer'
                  : 'p-1.5 text-gray-400 hover:text-white rounded-lg hover:bg-gray-800 transition cursor-pointer'
              }
              aria-label="Cerrar vista previa de fotografía"
            >
              <X className="w-5 h-5" />
              {isFullscreen && <span>Cerrar</span>}
            </button>
          </div>
        </div>
        <div
          className={
            isFullscreen
              ? 'flex-1 min-h-0 flex items-center justify-center p-2 sm:p-4 bg-black overflow-hidden'
              : 'bg-[#0b0f17] rounded-xl border border-gray-800 p-2 flex items-center justify-center max-h-[75vh] overflow-hidden'
          }
        >
          <img
            src={getAuthenticatedPhotoSrc(stockpile.photoUrl)}
            alt={`Fotografía de ${stockpile.name}`}
            onClick={toggleFullscreen}
            title={
              isFullscreen
                ? 'Haz clic para salir de pantalla completa'
                : 'Haz clic para ver a pantalla completa'
            }
            className={
              isFullscreen
                ? 'max-h-full max-w-full w-auto h-auto object-contain cursor-zoom-out select-none'
                : 'max-h-[70vh] w-auto object-contain rounded-lg cursor-zoom-in select-none'
            }
          />
        </div>
        {!isFullscreen && (
          <div className="pt-2 border-t border-gray-800 flex justify-end">
            <button
              type="button"
              onClick={handleCloseModal}
              className="w-full sm:w-auto px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-xs font-semibold border border-gray-700 transition cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
