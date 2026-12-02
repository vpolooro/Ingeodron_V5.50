import {
  compressPhotoToDataUrl,
  getAuthToken,
  validateStockpilePhotoFile,
} from './stockpilePhotoUtils.ts';

export interface ServerZonePhotoEntry {
  zoneId: number;
  quarryId?: number;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
  clientFolder?: string;
  zoneName?: string;
  zoneCode?: string;
  fileName: string;
  photoUrl: string;
  relativePath?: string;
  updatedAt?: string;
}

export interface UploadZonePhotoParams {
  zoneId: number;
  file: File;
  zoneCode?: string;
  zoneName?: string;
  quarryId?: number;
  clientId?: number;
  clientCode?: string;
  clientName?: string;
}

export interface UploadZonePhotoResult {
  photoUrl: string;
  photoFileName: string;
  storedOnServer: boolean;
}

export function buildRenamedZonePhotoFileName(
  zoneCode?: string,
  zoneName?: string,
  originalFileName?: string,
  zoneId?: number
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

  const cleanCode = sanitizePart(zoneCode) || (zoneId ? `ZON-${zoneId}` : 'zona');
  const cleanName = sanitizePart(zoneName);
  return cleanName ? `${cleanCode}_${cleanName}${rawExt}` : `${cleanCode}${rawExt}`;
}

export async function uploadZonePhoto(
  params: UploadZonePhotoParams
): Promise<UploadZonePhotoResult> {
  validateStockpilePhotoFile(params.file);

  const renamedTarget = buildRenamedZonePhotoFileName(
    params.zoneCode,
    params.zoneName,
    params.file.name,
    params.zoneId
  );

  const formData = new FormData();
  formData.append('file', params.file);
  if (params.zoneCode) formData.append('zoneCode', params.zoneCode);
  if (params.zoneName) formData.append('zoneName', params.zoneName);
  if (params.quarryId !== undefined) formData.append('quarryId', String(params.quarryId));
  if (params.clientId !== undefined) formData.append('clientId', String(params.clientId));
  if (params.clientCode) formData.append('clientCode', params.clientCode);
  if (params.clientName) formData.append('clientName', params.clientName);

  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const resp = await fetch(`/api/zones/${params.zoneId}/photo`, {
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
          storedOnServer: true,
        };
      }
    } else if (resp.status === 400 || resp.status === 403 || resp.status === 413) {
      const payload = await resp.json().catch(() => ({}));
      throw new Error(payload?.error || 'No se pudo subir la fotografía de la zona.');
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
    storedOnServer: false,
  };
}

export async function deleteZonePhotoServer(zoneId: number): Promise<void> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  try {
    await fetch(`/api/zones/${zoneId}/photo`, {
      method: 'DELETE',
      headers,
      credentials: 'include',
    });
  } catch {
    // Ignore when offline
  }
}

export async function fetchServerZonePhotos(): Promise<ServerZonePhotoEntry[]> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  try {
    const resp = await fetch('/api/zones/photos', {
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

export async function downloadZonePhoto(params: {
  zoneId: number;
  zoneCode?: string;
  zoneName?: string;
  photoUrl: string;
  photoFileName?: string;
}): Promise<string> {
  const { zoneId, zoneCode, zoneName, photoUrl, photoFileName } = params;
  if (!photoUrl) {
    throw new Error('Esta zona no tiene fotografía adjunta.');
  }

  if (photoUrl.startsWith('data:') || photoUrl.startsWith('blob:')) {
    const downloadName = buildRenamedZonePhotoFileName(
      zoneCode,
      zoneName,
      photoFileName || 'zona.jpg',
      zoneId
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
    throw new Error(errPayload?.error || 'No se pudo descargar la fotografía de la zona.');
  }

  const blob = await resp.blob();
  const downloadName = buildRenamedZonePhotoFileName(
    zoneCode,
    zoneName,
    photoFileName || 'zona.jpg',
    zoneId
  );
  const objectUrl = URL.createObjectURL(blob);
  triggerBrowserDownload(objectUrl, downloadName, true);
  return downloadName;
}
