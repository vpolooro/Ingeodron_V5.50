import { getAuthToken } from './stockpilePhotoUtils.ts';

const ALLOWED_LOGO_EXTENSIONS = /\.(png|jpe?g|webp|svg)$/i;
const MAX_RASTER_LOGO_BYTES = 5 * 1024 * 1024;
const MAX_SVG_LOGO_BYTES = 300 * 1024;

export interface UploadClientLogoParams {
  clientId: number;
  file: File;
  clientCode?: string;
  clientName?: string;
}

export interface UploadClientLogoResult {
  logoUrl: string;
  fileName: string;
  relativePath?: string;
  storedOnServer: boolean;
}

export function validateClientLogoFile(file: File): void {
  const isImageMime = file.type.startsWith('image/');
  const hasAllowedExt = ALLOWED_LOGO_EXTENSIONS.test(file.name);
  if (!isImageMime && !hasAllowedExt) {
    throw new Error('Formato no válido. Usa una imagen PNG, JPG, WebP o SVG.');
  }
  const isSvg = file.type === 'image/svg+xml' || /\.svg$/i.test(file.name);
  if (isSvg && file.size > MAX_SVG_LOGO_BYTES) {
    throw new Error('El logo SVG supera los 300 KB permitidos.');
  }
  if (!isSvg && file.size > MAX_RASTER_LOGO_BYTES) {
    throw new Error('La imagen supera el límite máximo de 5 MB.');
  }
}

function readLogoAsDataUrlFallback(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.onload = () => {
      const rawDataUrl = String(reader.result || '');
      if (file.type === 'image/svg+xml' || /\.svg$/i.test(file.name)) {
        resolve(rawDataUrl);
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error('Formato de imagen no válido.'));
      img.onload = () => {
        const maxDim = 256;
        const scale = Math.min(1, maxDim / Math.max(img.width || 1, img.height || 1));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(rawDataUrl);
          return;
        }
        ctx.clearRect(0, 0, w, h);
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/png'));
      };
      img.src = rawDataUrl;
    };
    reader.readAsDataURL(file);
  });
}

export async function uploadClientLogo(
  params: UploadClientLogoParams
): Promise<UploadClientLogoResult> {
  validateClientLogoFile(params.file);

  const formData = new FormData();
  formData.append('file', params.file);
  if (params.clientCode) formData.append('clientCode', params.clientCode);
  if (params.clientName) formData.append('clientName', params.clientName);

  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  try {
    const resp = await fetch(`/api/clients/${params.clientId}/logo`, {
      method: 'POST',
      headers,
      credentials: 'include',
      body: formData,
    });

    if (resp.ok) {
      const payload = await resp.json().catch(() => ({}));
      if (payload?.logoUrl) {
        return {
          logoUrl: String(payload.logoUrl),
          fileName: String(payload.fileName || params.file.name),
          relativePath: payload.relativePath ? String(payload.relativePath) : undefined,
          storedOnServer: true,
        };
      }
    } else if (resp.status >= 400 && resp.status < 500) {
      const payload = await resp.json().catch(() => ({}));
      throw new Error(payload?.error || 'No se pudo subir el logo del cliente.');
    }
  } catch (err) {
    if (
      err instanceof Error &&
      (err.message.includes('admitido') ||
        err.message.includes('válido') ||
        err.message.includes('límite') ||
        err.message.includes('Acceso') ||
        err.message.includes('SVG') ||
        err.message.includes('No se pudo subir'))
    ) {
      throw err;
    }
  }

  const dataUrl = await readLogoAsDataUrlFallback(params.file);
  return {
    logoUrl: dataUrl,
    fileName: params.file.name,
    storedOnServer: false,
  };
}

export async function deleteClientLogoServer(
  clientId: number,
  clientCode?: string,
  clientName?: string
): Promise<void> {
  const token = getAuthToken();
  const headers: Record<string, string> = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }
  const query = new URLSearchParams();
  if (clientCode) query.set('clientCode', clientCode);
  if (clientName) query.set('clientName', clientName);
  const suffix = query.toString() ? `?${query.toString()}` : '';

  try {
    await fetch(`/api/clients/${clientId}/logo${suffix}`, {
      method: 'DELETE',
      headers,
      credentials: 'include',
    });
  } catch {
    // Ignore when offline
  }
}
