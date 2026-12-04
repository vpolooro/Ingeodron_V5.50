import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  Edit,
  Layers,
  MapPin,
  Maximize2,
  Minimize2,
  X,
} from 'lucide-react';
import type { Survey, Zone } from '../types.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import { getAuthenticatedPhotoSrc } from '../utils/stockpilePhotoUtils.ts';
import { downloadFlightPhoto } from '../utils/flightPhotoUtils.ts';
import { downloadZonePhoto } from '../utils/zonePhotoUtils.ts';
import { getSurveyZoneIds, getSurveyZones } from '../utils/surveyZones.ts';

interface FlightPhotosModalProps {
  flight: Survey | null;
  zones: Zone[];
  initialFocusZoneId?: number | null;
  isAdmin: boolean;
  onClose: () => void;
  onEditFlight?: (flight: Survey) => void;
  onNotify: (title: string, message: string, variant?: 'info' | 'success' | 'error') => void;
}

interface GalleryItem {
  key: string;
  title: string;
  subtitle?: string;
  photoUrl: string;
  downloadAction: () => void | Promise<void>;
}

export const FlightPhotosModal: React.FC<FlightPhotosModalProps> = ({
  flight,
  zones,
  initialFocusZoneId = null,
  isAdmin,
  onClose,
  onEditFlight,
  onNotify,
}) => {
  const [fullscreenIndex, setFullscreenIndex] = useState<number | null>(null);
  const fullscreenRef = useRef<HTMLDivElement | null>(null);

  const galleryItems = useMemo<GalleryItem[]>(() => {
    if (!flight) return [];
    const items: GalleryItem[] = [];
    const linkedZoneIds = getSurveyZoneIds(flight);
    const linkedZones = getSurveyZones(flight, zones);
    const isSingleZoneFlight = linkedZoneIds.length <= 1 && linkedZones.length <= 1;
    const zoneById = new Map(zones.map((z) => [z.id, z]));
    const zonePhotoEntries = Object.values(flight.zonePhotos || {}).filter((zp) =>
      Boolean(zp?.photoUrl)
    );
    const sortedZoneEntries = [...zonePhotoEntries].sort((a, b) => {
      if (initialFocusZoneId && a.zoneId === initialFocusZoneId) return -1;
      if (initialFocusZoneId && b.zoneId === initialFocusZoneId) return 1;
      return a.zoneId - b.zoneId;
    });
    const linkedZoneBasePhotos = linkedZones.filter((z) => Boolean(z.photoUrl));

    if (isSingleZoneFlight) {
      const singleZone = linkedZones[0];
      const singleZoneEntry = singleZone
        ? flight.zonePhotos?.[singleZone.id]
        : sortedZoneEntries[0];
      const unifiedPhotoUrl =
        flight.photoUrl || singleZoneEntry?.photoUrl || singleZone?.photoUrl;
      const unifiedFileName = flight.photoUrl
        ? flight.photoFileName
        : singleZoneEntry?.photoFileName || singleZone?.photoFileName;
      if (unifiedPhotoUrl) {
        const usedFlightSource = Boolean(flight.photoUrl || singleZoneEntry?.photoUrl);
        items.push({
          key: `unified-${flight.id}`,
          title: `Fotografía del Vuelo y Zona · ${flight.flightCode}`,
          subtitle:
            unifiedFileName ||
            (singleZone ? `${singleZone.name} (${singleZone.code})` : flight.notes),
          photoUrl: unifiedPhotoUrl,
          downloadAction: async () => {
            const savedName = usedFlightSource
              ? await downloadFlightPhoto({
                  surveyId: flight.id,
                  flightCode: flight.flightCode,
                  photoUrl: unifiedPhotoUrl,
                  photoFileName: unifiedFileName,
                  zoneId: !flight.photoUrl ? singleZoneEntry?.zoneId : undefined,
                  zoneName: !flight.photoUrl ? singleZone?.name : undefined,
                })
              : await downloadZonePhoto({
                  zoneId: singleZone!.id,
                  zoneCode: singleZone!.code,
                  zoneName: singleZone!.name,
                  photoUrl: unifiedPhotoUrl,
                  photoFileName: unifiedFileName,
                });
            onNotify('Fotografía Descargada', `Archivo guardado: ${savedName}`, 'success');
          },
        });
      }
      return items;
    }

    if (flight.photoUrl) {
      items.push({
        key: `general-${flight.id}`,
        title: `Fotografía General · ${flight.flightCode}`,
        subtitle: flight.photoFileName || flight.notes || `Misión ${flight.flightCode}`,
        photoUrl: flight.photoUrl,
        downloadAction: async () => {
          const savedName = await downloadFlightPhoto({
            surveyId: flight.id,
            flightCode: flight.flightCode,
            photoUrl: flight.photoUrl!,
            photoFileName: flight.photoFileName,
          });
          onNotify('Fotografía Descargada', `Archivo guardado: ${savedName}`, 'success');
        },
      });
    }

    for (const zp of sortedZoneEntries) {
      const z = zoneById.get(zp.zoneId);
      const zoneLabel = z?.name || `Zona #${zp.zoneId}`;
      items.push({
        key: `flight-zone-${zp.zoneId}`,
        title: `${zoneLabel} · ${flight.flightCode}`,
        subtitle: zp.photoFileName,
        photoUrl: zp.photoUrl,
        downloadAction: async () => {
          const savedName = await downloadFlightPhoto({
            surveyId: flight.id,
            flightCode: flight.flightCode,
            photoUrl: zp.photoUrl,
            photoFileName: zp.photoFileName,
            zoneId: zp.zoneId,
            zoneName: zoneLabel,
          });
          onNotify('Fotografía Descargada', `Archivo guardado: ${savedName}`, 'success');
        },
      });
    }

    for (const z of linkedZoneBasePhotos) {
      items.push({
        key: `zone-base-${z.id}`,
        title: `Zona ${z.name} (${z.code})`,
        subtitle: z.photoFileName,
        photoUrl: z.photoUrl!,
        downloadAction: async () => {
          const savedName = await downloadZonePhoto({
            zoneId: z.id,
            zoneCode: z.code,
            zoneName: z.name,
            photoUrl: z.photoUrl!,
            photoFileName: z.photoFileName,
          });
          onNotify('Fotografía Descargada', `Archivo guardado: ${savedName}`, 'success');
        },
      });
    }

    return items;
  }, [flight, zones, initialFocusZoneId, onNotify]);

  useEffect(() => {
    setFullscreenIndex(null);
  }, [flight?.id]);

  useEffect(() => {
    const handleNativeFullscreenChange = () => {
      if (!document.fullscreenElement) {
        setFullscreenIndex(null);
      }
    };
    document.addEventListener('fullscreenchange', handleNativeFullscreenChange);
    return () => document.removeEventListener('fullscreenchange', handleNativeFullscreenChange);
  }, []);

  useEffect(() => {
    if (!flight) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (fullscreenIndex !== null) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          if (document.fullscreenElement) {
            void document.exitFullscreen().catch(() => {});
          }
          setFullscreenIndex(null);
        } else if (e.key === 'ArrowRight' && galleryItems.length > 1) {
          setFullscreenIndex((prev) =>
            prev === null ? null : (prev + 1) % galleryItems.length
          );
        } else if (e.key === 'ArrowLeft' && galleryItems.length > 1) {
          setFullscreenIndex((prev) =>
            prev === null ? null : (prev - 1 + galleryItems.length) % galleryItems.length
          );
        }
      } else if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [flight, fullscreenIndex, galleryItems.length, onClose]);

  if (!flight) return null;

  const linkedZoneIds = getSurveyZoneIds(flight);
  const linkedZones = getSurveyZones(flight, zones);
  const isSingleZoneFlight = linkedZoneIds.length <= 1 && linkedZones.length <= 1;
  const zoneById = new Map(zones.map((z) => [z.id, z]));
  const zonePhotoEntries = Object.values(flight.zonePhotos || {}).filter((zp) => Boolean(zp?.photoUrl));

  // Put focused zone first if user clicked directly on a specific zone photo icon
  const sortedZoneEntries = [...zonePhotoEntries].sort((a, b) => {
    if (initialFocusZoneId && a.zoneId === initialFocusZoneId) return -1;
    if (initialFocusZoneId && b.zoneId === initialFocusZoneId) return 1;
    return a.zoneId - b.zoneId;
  });

  const linkedZoneBasePhotos = linkedZones.filter((z) => Boolean(z.photoUrl));
  const unifiedSingleItem = isSingleZoneFlight ? galleryItems[0] ?? null : null;

  const openFullscreenByKey = (itemKey: string) => {
    const idx = galleryItems.findIndex((item) => item.key === itemKey);
    if (idx < 0) return;
    setFullscreenIndex(idx);
    setTimeout(() => {
      const el = fullscreenRef.current;
      if (el?.requestFullscreen) {
        void el.requestFullscreen().catch(() => {
          // Graceful fallback: React full-viewport overlay remains active
        });
      }
    }, 0);
  };

  const exitFullscreen = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setFullscreenIndex(null);
  };

  const handleCloseAll = () => {
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setFullscreenIndex(null);
    onClose();
  };

  const handleDownload = async (params: {
    photoUrl: string;
    photoFileName?: string;
    zoneId?: number;
    zoneName?: string;
  }) => {
    try {
      const savedName = await downloadFlightPhoto({
        surveyId: flight.id,
        flightCode: flight.flightCode,
        photoUrl: params.photoUrl,
        photoFileName: params.photoFileName,
        zoneId: params.zoneId,
        zoneName: params.zoneName,
      });
      onNotify('Fotografía Descargada', `Archivo guardado: ${savedName}`, 'success');
    } catch (err: unknown) {
      onNotify(
        'Error de Descarga',
        err instanceof Error ? err.message : 'No se pudo descargar la fotografía.',
        'error'
      );
    }
  };

  const handleDownloadZoneBase = async (zone: Zone) => {
    if (!zone.photoUrl) return;
    try {
      const savedName = await downloadZonePhoto({
        zoneId: zone.id,
        zoneCode: zone.code,
        zoneName: zone.name,
        photoUrl: zone.photoUrl,
        photoFileName: zone.photoFileName,
      });
      onNotify('Fotografía Descargada', `Archivo guardado: ${savedName}`, 'success');
    } catch (err: unknown) {
      onNotify(
        'Error de Descarga',
        err instanceof Error ? err.message : 'No se pudo descargar la fotografía de la zona.',
        'error'
      );
    }
  };

  const activeFullscreenItem =
    fullscreenIndex !== null ? galleryItems[fullscreenIndex] ?? null : null;

  return (
    <>
      <div
        className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
        onClick={handleCloseAll}
      >
        <div
          className="glass-panel w-full max-w-4xl p-4 sm:p-5 rounded-2xl border border-gray-700 shadow-2xl space-y-4 max-h-[90vh] flex flex-col"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-gray-800 pb-3 shrink-0">
            <div className="min-w-0">
              <h3 className="font-bold text-white text-sm sm:text-base flex items-center gap-2">
                <Camera className="w-4 h-4 text-sky-400 shrink-0" />
                <span className="truncate">Fotografías del Vuelo {flight.flightCode}</span>
              </h3>
              <p className="text-[11px] text-gray-400 font-mono truncate">
                {flight.notes || `Misión ${flight.flightCode}`} · {formatDateEu(flight.surveyDate)}
                {linkedZones.length > 0 ? ` · ${linkedZones.map((z) => z.name).join(', ')}` : ''}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {galleryItems.length > 0 && (
                <button
                  type="button"
                  onClick={() => openFullscreenByKey(galleryItems[0].key)}
                  className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                  title="Ver galería a pantalla completa"
                >
                  <Maximize2 className="w-3.5 h-3.5" />
                  <span className="hidden sm:inline">Pantalla completa</span>
                </button>
              )}
              {isAdmin && onEditFlight && (
                <button
                  type="button"
                  onClick={() => {
                    handleCloseAll();
                    onEditFlight(flight);
                  }}
                  className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span>Editar fotos</span>
                </button>
              )}
              <button
                type="button"
                onClick={handleCloseAll}
                className="text-gray-400 hover:text-white cursor-pointer p-1"
                aria-label="Cerrar galería de fotos del vuelo"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          <div className="overflow-y-auto space-y-4 pr-1">
            {isSingleZoneFlight ? (
              !unifiedSingleItem ? (
                <div className="p-8 text-center text-xs text-gray-400 bg-[#0b0f17] rounded-xl border border-gray-800">
                  Este vuelo no tiene fotografías adjuntas.
                </div>
              ) : (
                <div className="bg-[#0b0f17] rounded-xl border border-gray-800 p-3 space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-sky-300">
                        Fotografía del Vuelo y Zona
                      </p>
                      {unifiedSingleItem.subtitle && (
                        <p className="text-[11px] text-gray-400 font-mono truncate">
                          {unifiedSingleItem.subtitle}
                        </p>
                      )}
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openFullscreenByKey(unifiedSingleItem.key)}
                        className="px-2 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap"
                        title="Ver a pantalla completa"
                      >
                        <Maximize2 className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Pantalla completa</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void unifiedSingleItem.downloadAction()}
                        className="px-2.5 py-1.5 bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Descargar</span>
                      </button>
                    </div>
                  </div>
                  <div className="flex items-center justify-center rounded-lg overflow-hidden bg-[#070a10] border border-gray-800/80 max-h-[55vh]">
                    <img
                      src={getAuthenticatedPhotoSrc(unifiedSingleItem.photoUrl)}
                      alt={unifiedSingleItem.title}
                      onClick={() => openFullscreenByKey(unifiedSingleItem.key)}
                      title="Haz clic para ver a pantalla completa"
                      className="max-h-[54vh] w-auto object-contain cursor-zoom-in"
                    />
                  </div>
                </div>
              )
            ) : !flight.photoUrl && sortedZoneEntries.length === 0 && linkedZoneBasePhotos.length === 0 ? (
              <div className="p-8 text-center text-xs text-gray-400 bg-[#0b0f17] rounded-xl border border-gray-800">
                Este vuelo no tiene fotografías adjuntas.
              </div>
            ) : (
              <>
                {flight.photoUrl && (
                  <div className="bg-[#0b0f17] rounded-xl border border-gray-800 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-sky-300">Fotografía General del Vuelo</p>
                        {flight.photoFileName && (
                          <p className="text-[11px] text-gray-400 font-mono truncate">{flight.photoFileName}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => openFullscreenByKey(`general-${flight.id}`)}
                          className="px-2 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap"
                          title="Ver a pantalla completa"
                        >
                          <Maximize2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">Pantalla completa</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            handleDownload({
                              photoUrl: flight.photoUrl!,
                              photoFileName: flight.photoFileName,
                            })
                          }
                          className="px-2.5 py-1.5 bg-blue-600/20 hover:bg-blue-600 text-blue-300 hover:text-white border border-blue-500/40 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition whitespace-nowrap"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Descargar</span>
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center justify-center rounded-lg overflow-hidden bg-[#070a10] border border-gray-800/80 max-h-[55vh]">
                      <img
                        src={getAuthenticatedPhotoSrc(flight.photoUrl)}
                        alt={`Fotografía general de ${flight.flightCode}`}
                        onClick={() => openFullscreenByKey(`general-${flight.id}`)}
                        title="Haz clic para ver a pantalla completa"
                        className="max-h-[54vh] w-auto object-contain cursor-zoom-in"
                      />
                    </div>
                  </div>
                )}

                {sortedZoneEntries.length > 0 && (
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-bold text-cyan-300 uppercase flex items-center gap-1.5">
                      <Layers className="w-3.5 h-3.5" />
                      Fotografías del Vuelo por Zona ({sortedZoneEntries.length})
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {sortedZoneEntries.map((zp) => {
                        const zone = zoneById.get(zp.zoneId);
                        const zoneLabel = zone?.name || `Zona #${zp.zoneId}`;
                        const isFocused = initialFocusZoneId === zp.zoneId;
                        return (
                          <div
                            key={`preview-zone-${zp.zoneId}`}
                            className={`bg-[#0b0f17] rounded-xl border p-3 space-y-2 ${
                              isFocused ? 'border-cyan-500/60' : 'border-gray-800'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="min-w-0">
                                <p className="text-xs font-bold text-cyan-200 truncate">{zoneLabel}</p>
                                {zp.photoFileName && (
                                  <p className="text-[10px] text-gray-400 font-mono truncate">{zp.photoFileName}</p>
                                )}
                              </div>
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => openFullscreenByKey(`flight-zone-${zp.zoneId}`)}
                                  className="p-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-[11px] cursor-pointer transition"
                                  title="Ver a pantalla completa"
                                >
                                  <Maximize2 className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    handleDownload({
                                      photoUrl: zp.photoUrl,
                                      photoFileName: zp.photoFileName,
                                      zoneId: zp.zoneId,
                                      zoneName: zoneLabel,
                                    })
                                  }
                                  className="px-2 py-1 bg-cyan-600/20 hover:bg-cyan-600 text-cyan-300 hover:text-white border border-cyan-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>Descargar</span>
                                </button>
                              </div>
                            </div>
                            <div className="flex items-center justify-center rounded-lg overflow-hidden bg-[#070a10] border border-gray-800/80 max-h-[38vh]">
                              <img
                                src={getAuthenticatedPhotoSrc(zp.photoUrl)}
                                alt={`Fotografía de ${zoneLabel} (${flight.flightCode})`}
                                onClick={() => openFullscreenByKey(`flight-zone-${zp.zoneId}`)}
                                title="Haz clic para ver a pantalla completa"
                                className="max-h-[37vh] w-auto object-contain cursor-zoom-in"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {linkedZoneBasePhotos.length > 0 && (
                  <div className="space-y-2.5">
                    <h4 className="text-xs font-bold text-emerald-300 uppercase flex items-center gap-1.5">
                      <MapPin className="w-3.5 h-3.5" />
                      Fotografías de Zonas Vinculadas ({linkedZoneBasePhotos.length})
                    </h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {linkedZoneBasePhotos.map((z) => (
                        <div
                          key={`preview-zone-base-${z.id}`}
                          className="bg-[#0b0f17] rounded-xl border border-gray-800 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-emerald-200 truncate">
                                {z.name} ({z.code})
                              </p>
                              {z.photoFileName && (
                                <p className="text-[10px] text-gray-400 font-mono truncate">{z.photoFileName}</p>
                              )}
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openFullscreenByKey(`zone-base-${z.id}`)}
                                className="p-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-[11px] cursor-pointer transition"
                                title="Ver a pantalla completa"
                              >
                                <Maximize2 className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDownloadZoneBase(z)}
                                className="px-2 py-1 bg-emerald-600/20 hover:bg-emerald-600 text-emerald-300 hover:text-white border border-emerald-500/40 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition whitespace-nowrap"
                              >
                                <Download className="w-3 h-3" />
                                <span>Descargar</span>
                              </button>
                            </div>
                          </div>
                          <div className="flex items-center justify-center rounded-lg overflow-hidden bg-[#070a10] border border-gray-800/80 max-h-[38vh]">
                            <img
                              src={getAuthenticatedPhotoSrc(z.photoUrl!)}
                              alt={`Fotografía de zona ${z.name}`}
                              onClick={() => openFullscreenByKey(`zone-base-${z.id}`)}
                              title="Haz clic para ver a pantalla completa"
                              className="max-h-[37vh] w-auto object-contain cursor-zoom-in"
                            />
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          <div className="pt-2 border-t border-gray-800 flex justify-end shrink-0">
            <button
              type="button"
              onClick={handleCloseAll}
              className="w-full sm:w-auto px-4 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 rounded-lg text-xs font-semibold border border-gray-700 transition cursor-pointer"
            >
              Cerrar
            </button>
          </div>
        </div>
      </div>

      {activeFullscreenItem && (
        <div
          ref={fullscreenRef}
          className="fixed inset-0 z-[120] bg-black flex flex-col w-screen h-screen"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 bg-black/90 border-b border-gray-800 shrink-0">
            <div className="min-w-0">
              <h4 className="font-bold text-white text-sm sm:text-base truncate flex items-center gap-2">
                <Camera className="w-4 h-4 text-sky-400 shrink-0" />
                <span>{activeFullscreenItem.title}</span>
                {galleryItems.length > 1 && fullscreenIndex !== null && (
                  <span className="text-xs font-mono text-gray-400">
                    ({fullscreenIndex + 1} / {galleryItems.length})
                  </span>
                )}
              </h4>
              {activeFullscreenItem.subtitle && (
                <p className="text-xs text-gray-400 font-mono truncate">
                  {activeFullscreenItem.subtitle}
                </p>
              )}
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={exitFullscreen}
                className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                title="Salir de pantalla completa"
              >
                <Minimize2 className="w-4 h-4" />
                <span className="hidden sm:inline">Salir pantalla completa</span>
              </button>
              <button
                type="button"
                onClick={() => void activeFullscreenItem.downloadAction()}
                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                <span className="hidden sm:inline">Descargar Foto</span>
              </button>
              <button
                type="button"
                onClick={handleCloseAll}
                className="px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer"
                aria-label="Cerrar galería"
              >
                <X className="w-4 h-4" />
                <span>Cerrar</span>
              </button>
            </div>
          </div>

          <div className="relative flex-1 min-h-0 flex items-center justify-center p-2 sm:p-4 bg-black overflow-hidden">
            {galleryItems.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setFullscreenIndex((prev) =>
                    prev === null ? 0 : (prev - 1 + galleryItems.length) % galleryItems.length
                  )
                }
                className="absolute left-3 z-10 p-2.5 rounded-full bg-black/70 hover:bg-gray-800 text-white border border-gray-700 transition cursor-pointer"
                title="Fotografía anterior"
                aria-label="Fotografía anterior"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>
            )}
            <img
              src={getAuthenticatedPhotoSrc(activeFullscreenItem.photoUrl)}
              alt={activeFullscreenItem.title}
              onClick={exitFullscreen}
              title="Haz clic para salir de pantalla completa"
              className="max-h-full max-w-full w-auto h-auto object-contain cursor-zoom-out select-none"
            />
            {galleryItems.length > 1 && (
              <button
                type="button"
                onClick={() =>
                  setFullscreenIndex((prev) =>
                    prev === null ? 0 : (prev + 1) % galleryItems.length
                  )
                }
                className="absolute right-3 z-10 p-2.5 rounded-full bg-black/70 hover:bg-gray-800 text-white border border-gray-700 transition cursor-pointer"
                title="Fotografía siguiente"
                aria-label="Fotografía siguiente"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>
      )}
    </>
  );
};
