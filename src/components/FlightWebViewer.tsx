import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Edit,
  ExternalLink,
  Globe,
  Loader2,
  Plane,
  RefreshCw,
} from 'lucide-react';
import type { Quarry, Survey, Zone } from '../types.ts';
import { formatDateEu } from '../utils/dateUtils.ts';
import { formatSurveyZonesLabel, getSurveyZones } from '../utils/surveyZones.ts';
import { normalizeFlightWebUrl } from '../utils/urlUtils.ts';

interface FlightWebViewerProps {
  surveys: Survey[];
  zones: Zone[];
  quarries: Quarry[];
  activeFlight?: Survey;
  selectedWebFlightId: number | null;
  onSelectFlight: (flightId: number) => void;
  isAdmin: boolean;
  onEditFlight?: (flight: Survey) => void;
  onBackToFlights?: () => void;
}

export const FlightWebViewer: React.FC<FlightWebViewerProps> = ({
  surveys,
  zones,
  quarries,
  activeFlight,
  selectedWebFlightId,
  onSelectFlight,
  isAdmin,
  onEditFlight,
  onBackToFlights,
}) => {
  const [reloadNonce, setReloadNonce] = useState<number>(0);
  const [isIframeLoading, setIsIframeLoading] = useState<boolean>(false);

  const flightsWithLinks = useMemo(
    () => surveys.filter((s) => Boolean(normalizeFlightWebUrl(s.webUrl))),
    [surveys]
  );

  const currentFlight = useMemo(() => {
    if (selectedWebFlightId !== null) {
      const explicit = surveys.find((s) => s.id === selectedWebFlightId);
      if (explicit) return explicit;
    }
    if (activeFlight && normalizeFlightWebUrl(activeFlight.webUrl)) {
      return activeFlight;
    }
    if (flightsWithLinks.length > 0) {
      return flightsWithLinks[0];
    }
    return activeFlight || surveys[0] || null;
  }, [selectedWebFlightId, surveys, activeFlight, flightsWithLinks]);

  const safeUrl = useMemo(
    () => normalizeFlightWebUrl(currentFlight?.webUrl),
    [currentFlight?.webUrl]
  );

  useEffect(() => {
    if (safeUrl) {
      setIsIframeLoading(true);
    } else {
      setIsIframeLoading(false);
    }
  }, [safeUrl, currentFlight?.id, reloadNonce]);

  const flightZonesLabel = useMemo(() => {
    if (!currentFlight) return '';
    return formatSurveyZonesLabel(currentFlight, zones);
  }, [currentFlight, zones]);

  const flightQuarryLabel = useMemo(() => {
    if (!currentFlight) return '';
    const linkedZones = getSurveyZones(currentFlight, zones);
    const firstQuarry = linkedZones[0]
      ? quarries.find((q) => q.id === linkedZones[0].quarryId)
      : null;
    return firstQuarry?.name || '';
  }, [currentFlight, zones, quarries]);

  return (
    <section className="flex-1 flex flex-col min-h-[calc(100dvh-195px)] md:min-h-[calc(100vh-145px)] gap-3">
      {/* Top Toolbar */}
      <div className="glass-panel p-3 sm:p-4 rounded-xl border border-gray-800 space-y-3 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center shrink-0">
              <Globe className="w-5 h-5 text-cyan-400" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                Visor Web del Vuelo
              </h2>
              {currentFlight ? (
                <div className="flex flex-wrap items-center gap-1.5 text-xs text-gray-400">
                  <span className="font-mono text-sky-300 font-semibold">
                    {currentFlight.flightCode}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="truncate max-w-[220px] sm:max-w-[320px]">
                    {currentFlight.notes || `Misión ${currentFlight.flightCode}`}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{formatDateEu(currentFlight.surveyDate)}</span>
                  {flightQuarryLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{flightQuarryLabel}</span>
                    </>
                  )}
                  {flightZonesLabel && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-cyan-300">{flightZonesLabel}</span>
                    </>
                  )}
                </div>
              ) : (
                <p className="text-xs text-gray-400">
                  Selecciona un vuelo con enlace web para visualizarlo en el portal.
                </p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto sm:shrink-0">
            {surveys.length > 0 && (
              <label className="flex sm:inline-flex items-center gap-1.5 text-xs text-gray-300 w-full sm:w-auto">
                <Plane className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span className="hidden sm:inline font-medium whitespace-nowrap">Vuelo:</span>
                <select
                  value={currentFlight?.id ?? ''}
                  onChange={(e) => {
                    const id = parseInt(e.target.value, 10);
                    if (!Number.isNaN(id)) onSelectFlight(id);
                  }}
                  className="flex-1 sm:flex-none bg-[#0b0f17] border border-gray-700 rounded-lg px-2.5 py-2 sm:py-1.5 text-xs text-white font-medium cursor-pointer w-full sm:w-auto sm:max-w-[220px] truncate"
                  title="Cambiar vuelo mostrado en el visor web"
                >
                  {surveys.map((s) => {
                    const hasLink = Boolean(normalizeFlightWebUrl(s.webUrl));
                    return (
                      <option key={s.id} value={s.id} className="bg-[#111827] text-white">
                        {s.flightCode} ({formatDateEu(s.surveyDate)}){hasLink ? ' — Con web' : ' — Sin link'}
                      </option>
                    );
                  })}
                </select>
              </label>
            )}

            {safeUrl && (
              <>
                <button
                  type="button"
                  onClick={() => setReloadNonce((n) => n + 1)}
                  className="min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 bg-[#0b0f17] hover:bg-gray-800 text-gray-200 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
                  title="Recargar página web integrada"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isIframeLoading ? 'animate-spin text-cyan-400' : ''}`} />
                  <span className="hidden sm:inline">Recargar</span>
                </button>
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition whitespace-nowrap shrink-0 shadow"
                  title="Abrir esta página web en una pestaña externa del navegador"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Abrir aparte</span>
                </a>
              </>
            )}

            {isAdmin && currentFlight && onEditFlight && (
              <button
                type="button"
                onClick={() => onEditFlight(currentFlight)}
                className="min-h-[38px] sm:min-h-0 px-3 sm:px-2.5 py-1.5 bg-gray-800 hover:bg-gray-700 text-sky-300 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap shrink-0"
                title="Configurar o modificar el enlace web de este vuelo"
              >
                <Edit className="w-3.5 h-3.5" />
                <span>{safeUrl ? 'Editar link' : 'Añadir link'}</span>
              </button>
            )}
          </div>
        </div>

        {safeUrl && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-gray-800/80 text-xs">
            <div className="flex items-center gap-2 min-w-0 flex-1 bg-[#0b0f17] border border-gray-800 rounded-lg px-2.5 py-1.5">
              <Globe className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
              <span className="font-mono text-gray-300 truncate" title={safeUrl}>
                {safeUrl}
              </span>
            </div>
            <span className="text-[11px] text-gray-400 whitespace-normal sm:whitespace-nowrap sm:shrink-0">
              Si la web externa impide mostrarse integrada, usa <strong className="text-gray-200">Abrir aparte</strong>.
            </span>
          </div>
        )}
      </div>

      {/* Embedded Web Viewport or Empty State */}
      {safeUrl && currentFlight ? (
        <div className="glass-panel rounded-xl border border-gray-800 flex-1 flex flex-col overflow-hidden relative min-h-[380px] sm:min-h-[520px]">
          {isIframeLoading && (
            <div className="absolute inset-x-0 top-0 z-10 bg-[#0b0f17]/85 backdrop-blur-sm border-b border-gray-800 px-3 py-2 flex items-center gap-2 text-xs text-cyan-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>Cargando página web del vuelo {currentFlight.flightCode}...</span>
            </div>
          )}
          <iframe
            key={`${currentFlight.id}-${safeUrl}-${reloadNonce}`}
            src={safeUrl}
            title={`Página web del vuelo ${currentFlight.flightCode}`}
            className="w-full flex-1 min-h-[380px] sm:min-h-[520px] bg-white border-0"
            allow="fullscreen; geolocation; clipboard-read; clipboard-write"
            allowFullScreen
            referrerPolicy="no-referrer-when-downgrade"
            sandbox="allow-same-origin allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox allow-downloads"
            onLoad={() => setIsIframeLoading(false)}
          />
        </div>
      ) : (
        <div className="glass-panel rounded-xl border border-gray-800 flex-1 min-h-[340px] sm:min-h-[420px] flex items-center justify-center p-4 sm:p-6">
          <div className="max-w-lg w-full text-center space-y-4">
            <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/30 text-cyan-400 flex items-center justify-center mx-auto">
              {currentFlight ? <Globe className="w-6 h-6" /> : <AlertCircle className="w-6 h-6" />}
            </div>
            <div className="space-y-1.5">
              <h3 className="text-base font-bold text-white">
                {currentFlight
                  ? `El vuelo ${currentFlight.flightCode} no tiene página web asignada`
                  : 'Sin vuelos disponibles'}
              </h3>
              <p className="text-xs text-gray-400 leading-relaxed">
                {currentFlight
                  ? 'Cuando se asigne una URL al vuelo, su contenido web se abrirá aquí mismo manteniendo la cabecera y el menú lateral de la aplicación.'
                  : 'Selecciona una explotación con vuelos registrados para visualizar sus enlaces web.'}
              </p>
            </div>

            {flightsWithLinks.length > 0 && (
              <div className="pt-2 space-y-2">
                <p className="text-xs font-semibold text-gray-300">
                  Vuelos disponibles con enlace web:
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  {flightsWithLinks.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => onSelectFlight(f.id)}
                      className="px-3 py-1.5 bg-teal-600/15 hover:bg-teal-600/30 text-teal-300 border border-teal-500/35 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                    >
                      <Globe className="w-3.5 h-3.5" />
                      <span>{f.flightCode}</span>
                      <span className="text-gray-400 font-normal">({formatDateEu(f.surveyDate)})</span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-center gap-2 pt-2">
              {isAdmin && currentFlight && onEditFlight && (
                <button
                  type="button"
                  onClick={() => onEditFlight(currentFlight)}
                  className="px-3.5 py-2 bg-teal-600 hover:bg-teal-500 text-white rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <Edit className="w-3.5 h-3.5" />
                  <span>Añadir enlace web al vuelo</span>
                </button>
              )}
              {onBackToFlights && (
                <button
                  type="button"
                  onClick={onBackToFlights}
                  className="px-3.5 py-2 bg-gray-800 hover:bg-gray-700 text-gray-200 border border-gray-700 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 transition cursor-pointer whitespace-nowrap"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  <span>Volver a Listado de Vuelos</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
