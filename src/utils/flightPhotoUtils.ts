import {
  compressPhotoToDataUrl,
  getAuthToken,
  validateStockpilePhotoFile,
} from './stockpilePhotoUtils.ts';

export interface ServerFlightPhotoEntry {
  surveyId: number;
  zoneId?: number | null;
  zoneName?: string;
  zoneCode?: string;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
  clientFolder?: string;
  flightSubFolder?: string;
  fileName: string;
  photoUrl: string;
  relativePath?: string;
  updatedAt?: string;
}

export interface UploadFlightPhotoParams {
  surveyId: number;
  file: File;
  zoneId?: number;
  zoneName?: string;
  zoneCode?: string;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
  flightCode?: string;
  flightNotes?: string;
}

export interface UploadFlightPhotoResult {
  photoUrl: string;
  photoFileName: string;
  zoneId?: number;
  storedOnServer: boolean;
}

export function buildRenamedFlightPhotoFileName(
  flightCode?: string,
  originalFileName?: string,
  surveyId?: number,
  zoneId?: number,
  zoneName?: string,
  zoneCode?: string
): string {
  const rawOrig = (originalFileName || '').trim();
  const dotIdx = rawOrig.lastIndexOf('.');
  const rawExt = dotIdx > 0 ? rawOrig.slice(dotIdx) : '.jpg';
  const sanitizePart = (val?: string) =>
    (val || '')
      .replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
      .replace(/\.\.+/g, '.')
      .replace(/\.(png|jpe?g|webp)$/i, '')
      .trim();

  const cleanCode = sanitizePart(flightCode) || (surveyId ? `vuelo_${surveyId}` : 'vuelo');
  if (zoneId !== undefined) {
    const cleanZone = sanitizePart(zoneCode || zoneName) || `zona_${zoneId}`;
    return `${cleanCode}_zona_${cleanZone}${rawExt}`;
  }
  return `${cleanCode}_vuelo${rawExt}`;
}

export async function uploadFlightPhoto(
  params: UploadFlightPhotoParams
): Promise<UploadFlightPhotoResult> {
  validateStockpilePhotoFile(params.file);

  const renamedTarget = buildRenamedFlightPhotoFileName(
    params.flightCode,
    params.file.name,
    params.surveyId,
    params.zoneId,
    params.zoneName,
    params.zoneCode
  );

  const formData = new FormData();
  formData.append('file', params.file);
  if (params.zoneId !== undefined) formData.append('zoneId', String(params.zoneId));
  if (params.zoneName) formData.append('zoneName', params.zoneName);
  if (params.zoneCode) formData.append('zoneCode', params.zoneCode);
  if (params.clientId !== undefined) formData.append('clientId', String(params.clientId));
  if (params.clientCode) formData.append('clientCode', params.clientCode);
  if (params.clientName) formData.append('clientName', params.clientName);
  if (params.flightCode) formData.append('flightCode', params.flightCode);
  if (params.flightNotes) formData.append('flightNotes', params.flightNotes);

  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const resp = await fetch(`/api/flights/${params.surveyId}/photo`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: formData,
    });

    if (resp.ok) {
      const payload = await resp.json().catch(() => ({}));
      if (payload?.photoUrl) {
        return {
          photoUrl: String(payload.photoUrl),
          photoFileName: String(payload.fileName || renamedTarget),
          zoneId: params.zoneId,
          storedOnServer: true,
        };
      }
    } else if (resp.status === 400 || resp.status === 403 || resp.status === 413) {
      const payload = await resp.json().catch(() => ({}));
      throw new Error(payload?.error || 'No se pudo subir la fotografía del vuelo.');
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('admitido') ||
        err.message.includes('límite') ||
        err.message.includes('Acceso') ||
        err.message.includes('No se pudo subir'))
    ) {
      throw err;
    }
  }

  const dataUrl = await compressPhotoToDataUrl(params.file);
  return {
    photoUrl: dataUrl,
    photoFileName: renamedTarget,
    zoneId: params.zoneId,
    storedOnServer: false,
  };
}

export async function deleteFlightPhotoServer(
  surveyId: number,
  zoneId?: number | 'all'
): Promise<void> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const query = zoneId !== undefined ? `?zoneId=${encodeURIComponent(String(zoneId))}` : '';
  try {
    await fetch(`/api/flights/${surveyId}/photo${query}`, {
      method: 'DELETE',
      headers,
      credentials: 'include',
    });
  } catch {
    // Ignore when offline or endpoint unavailable
  }
}

export async function fetchServerFlightPhotos(): Promise<ServerFlightPhotoEntry[]> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  try {
    const resp = await fetch('/api/flights/photos', {
      headers,
      credentials: 'include',
    });
    if (!resp.ok) return [];
    const payload = await resp.json().catch(() => ({}));
    return Array.isArray(payload?.photos) ? payload.photos : [];
  } catch {
    return [];
  }
}

function triggerBrowserDownload(blobUrl: string, fileName: string, revokeAfter = false): void {
  const anchor = document.createElement('a');
  anchor.href = blobUrl;
  anchor.download = fileName;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  if (revokeAfter) {
    setTimeout(() => URL.revokeObjectURL(blobUrl), 2500);
  }
}

export async function downloadFlightPhoto(params: {
  surveyId: number;
  flightCode: string;
  photoUrl: string;
  photoFileName?: string;
  zoneId?: number;
  zoneName?: string;
}): Promise<string> {
  const { surveyId, flightCode, photoUrl, photoFileName, zoneId, zoneName } = params;
  if (!photoUrl) {
    throw new Error('No hay ninguna fotografía adjunta.');
  }

  if (photoUrl.startsWith('data:') || photoUrl.startsWith('blob:')) {
    const downloadName = buildRenamedFlightPhotoFileName(
      flightCode,
      photoFileName || 'foto.jpg',
      surveyId,
      zoneId,
      zoneName
    );
    triggerBrowserDownload(photoUrl, downloadName, false);
    return downloadName;
  }

  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const sep = photoUrl.includes('?') ? '&' : '?';
  const resp = await fetch(`${photoUrl}${sep}download=1`, {
    headers,
    credentials: 'include',
  });
  if (!resp.ok) {
    const errPayload = await resp.json().catch(() => ({}));
    throw new Error(errPayload?.error || 'No se pudo descargar la fotografía desde el servidor.');
  }

  const blob = await resp.blob();
  const downloadName = buildRenamedFlightPhotoFileName(
    flightCode,
    photoFileName || 'foto.jpg',
    surveyId,
    zoneId,
    zoneName
  );
  const objectUrl = URL.createObjectURL(blob);
  triggerBrowserDownload(objectUrl, downloadName, true);
  return downloadName;
}

export async function syncFlightPhotosOnSave(params: {
  survey: {
    id: number;
    flightCode: string;
    notes?: string;
    photoUrl?: string;
    photoFileName?: string;
    zonePhotos?: Record<number, { zoneId: number; photoUrl: string; photoFileName?: string }>;
  };
  selectedZoneIds?: number[];
  client?: { id: number; code: string; name: string };
  zones: Array<{ id: number; name: string; code: string }>;
  pendingGeneralFile: File | null;
  removeGeneralPhoto: boolean;
  pendingZoneFiles: Record<number, File | null>;
  removedZoneIds: Set<number>;
}): Promise<{
  photoUrl?: string;
  photoFileName?: string;
  zonePhotos?: Record<number, { zoneId: number; photoUrl: string; photoFileName?: string }>;
}> {
  const {
    survey,
    selectedZoneIds,
    client,
    zones,
    pendingGeneralFile,
    removeGeneralPhoto,
    pendingZoneFiles,
    removedZoneIds,
  } = params;

  const isSingleZoneFlight = Array.isArray(selectedZoneIds) && selectedZoneIds.length === 1;
  const singleZoneId = isSingleZoneFlight ? selectedZoneIds[0] : undefined;

  let nextPhotoUrl = survey.photoUrl;
  let nextPhotoFileName = survey.photoFileName;
  const nextZonePhotos: Record<
    number,
    { zoneId: number; photoUrl: string; photoFileName?: string }
  > = { ...(survey.zonePhotos || {}) };

  if (removeGeneralPhoto && !pendingGeneralFile) {
    await deleteFlightPhotoServer(survey.id);
    nextPhotoUrl = undefined;
    nextPhotoFileName = undefined;
    if (singleZoneId !== undefined && nextZonePhotos[singleZoneId]) {
      await deleteFlightPhotoServer(survey.id, singleZoneId);
      delete nextZonePhotos[singleZoneId];
    }
  } else if (pendingGeneralFile) {
    const res = await uploadFlightPhoto({
      surveyId: survey.id,
      file: pendingGeneralFile,
      clientId: client?.id,
      clientCode: client?.code,
      clientName: client?.name,
      flightCode: survey.flightCode,
      flightNotes: survey.notes,
    });
    nextPhotoUrl = res.photoUrl;
    nextPhotoFileName = res.photoFileName;
    if (singleZoneId !== undefined && nextZonePhotos[singleZoneId]) {
      await deleteFlightPhotoServer(survey.id, singleZoneId);
      delete nextZonePhotos[singleZoneId];
    }
  }

  if (!isSingleZoneFlight) {
    for (const zId of removedZoneIds) {
      if (!pendingZoneFiles[zId]) {
        await deleteFlightPhotoServer(survey.id, zId);
        delete nextZonePhotos[zId];
      }
    }

    for (const [zIdKey, file] of Object.entries(pendingZoneFiles)) {
      const zId = Number(zIdKey);
      if (!file || !Number.isInteger(zId) || zId <= 0) continue;
      const zone = zones.find((z) => z.id === zId);
      const res = await uploadFlightPhoto({
        surveyId: survey.id,
        file,
        zoneId: zId,
        zoneName: zone?.name,
        zoneCode: zone?.code,
        clientId: client?.id,
        clientCode: client?.code,
        clientName: client?.name,
        flightCode: survey.flightCode,
        flightNotes: survey.notes,
      });
      nextZonePhotos[zId] = {
        zoneId: zId,
        photoUrl: res.photoUrl,
        photoFileName: res.photoFileName,
      };
    }
  }

  return {
    photoUrl: nextPhotoUrl,
    photoFileName: nextPhotoFileName,
    zonePhotos: Object.keys(nextZonePhotos).length > 0 ? nextZonePhotos : undefined,
  };
}
