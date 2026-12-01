export const CHUNK_UPLOAD_THRESHOLD_BYTES = 8 * 1024 * 1024; // 8 MB (safe under 32 MB proxy limit)
export const CHUNK_UPLOAD_PART_BYTES = 8 * 1024 * 1024; // 8 MB per chunk

export interface UploadDeliverableMetadata {
  quarryId: number | string;
  surveyId?: number | string;
  clientCode: string;
  clientName: string;
  clientFolder: string;
  flightCode?: string;
  flightNotes?: string;
  title: string;
  category: string;
  fileName: string;
  crs?: string;
  overwrite: boolean;
}

export interface UploadResponseResult {
  status: number;
  ok: boolean;
  payload: any;
}

function parseUploadResponseText(status: number, responseText: string): any {
  if (!responseText) return {};
  try {
    return JSON.parse(responseText);
  } catch {
    if (status === 413) {
      return {
        error: 'El archivo excede el tamaño máximo permitido por petición directa (413).',
        code: 'PAYLOAD_TOO_LARGE',
      };
    }
    if (/^\s*</.test(responseText)) {
      return {
        error: `El servidor devolvió un error inesperado (HTTP ${status || 500}).`,
      };
    }
    return { error: responseText };
  }
}

export function uploadFormDataWithProgress(
  url: string,
  formData: FormData,
  headers: Record<string, string>,
  onProgress?: (pct: number) => void
): Promise<UploadResponseResult> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url, true);
    xhr.withCredentials = true;
    Object.entries(headers).forEach(([key, val]) => {
      xhr.setRequestHeader(key, val);
    });

    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && onProgress) {
        const pct = Math.min(100, Math.max(0, Math.round((evt.loaded / evt.total) * 100)));
        onProgress(pct);
      }
    };

    xhr.onload = () => {
      const payload = parseUploadResponseText(xhr.status, xhr.responseText || '');
      resolve({
        status: xhr.status,
        ok: xhr.status >= 200 && xhr.status < 300,
        payload,
      });
    };

    xhr.onerror = () => {
      reject(new Error('Error de conexión de red al intentar subir el archivo al servidor.'));
    };

    xhr.onabort = () => {
      reject(new Error('La subida del archivo fue cancelada.'));
    };

    xhr.send(formData);
  });
}

async function uploadDeliverableInChunks(
  file: Blob,
  meta: UploadDeliverableMetadata,
  headers: Record<string, string>,
  onProgress?: (pct: number) => void
): Promise<UploadResponseResult> {
  const totalSize = Math.max(1, file.size);
  const partSize = CHUNK_UPLOAD_PART_BYTES;
  const totalChunks = Math.max(1, Math.ceil(totalSize / partSize));

  const initResp = await fetch('/api/deliverables/upload-chunk/init', {
    method: 'POST',
    credentials: 'include',
    headers: {
      ...headers,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      ...meta,
      totalSize: file.size,
      totalChunks,
    }),
  });

  const initText = await initResp.text();
  const initPayload = parseUploadResponseText(initResp.status, initText);
  if (!initResp.ok) {
    return {
      status: initResp.status,
      ok: false,
      payload: initPayload,
    };
  }

  const uploadId = String(initPayload?.uploadId || '').trim();
  if (!uploadId) {
    return {
      status: 500,
      ok: false,
      payload: { error: 'El servidor no generó un identificador de subida por bloques.' },
    };
  }

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex++) {
    const start = chunkIndex * partSize;
    const end = Math.min(file.size, start + partSize);
    const chunkBlob = file.slice(start, end);

    let lastRes: UploadResponseResult | null = null;
    let lastErr: Error | null = null;

    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const chunkForm = new FormData();
        chunkForm.append('chunkIndex', String(chunkIndex));
        chunkForm.append('chunk', chunkBlob, `part_${chunkIndex}.bin`);

        const res = await uploadFormDataWithProgress(
          `/api/deliverables/upload-chunk/${encodeURIComponent(uploadId)}`,
          chunkForm,
          headers,
          (chunkPct) => {
            if (!onProgress) return;
            const uploadedSoFar = start + (chunkBlob.size * chunkPct) / 100;
            const overallPct = Math.min(98, Math.max(1, Math.round((uploadedSoFar / totalSize) * 98)));
            onProgress(overallPct);
          }
        );

        lastRes = res;
        if (res.ok) break;
        if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) {
          return res;
        }
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error('Error de red subiendo bloque.');
      }

      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }

    if (!lastRes || !lastRes.ok) {
      if (lastRes && !lastRes.ok) return lastRes;
      throw lastErr ?? new Error(`No se pudo subir el bloque ${chunkIndex + 1} de ${totalChunks}.`);
    }
  }

  onProgress?.(99);
  const completeResp = await fetch(
    `/api/deliverables/upload-chunk/${encodeURIComponent(uploadId)}/complete`,
    {
      method: 'POST',
      credentials: 'include',
      headers: {
        ...headers,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    }
  );

  const completeText = await completeResp.text();
  const completePayload = parseUploadResponseText(completeResp.status, completeText);
  if (completeResp.ok) {
    onProgress?.(100);
  }

  return {
    status: completeResp.status,
    ok: completeResp.ok,
    payload: completePayload,
  };
}

export async function uploadDeliverableSmart(
  file: Blob,
  meta: UploadDeliverableMetadata,
  headers: Record<string, string>,
  onProgress?: (pct: number) => void
): Promise<UploadResponseResult> {
  if (file.size > CHUNK_UPLOAD_THRESHOLD_BYTES) {
    return uploadDeliverableInChunks(file, meta, headers, onProgress);
  }

  const formData = new FormData();
  formData.append('quarryId', String(meta.quarryId));
  if (meta.surveyId !== undefined && meta.surveyId !== '') {
    formData.append('surveyId', String(meta.surveyId));
  }
  formData.append('clientCode', meta.clientCode);
  formData.append('clientName', meta.clientName);
  formData.append('clientFolder', meta.clientFolder);
  if (meta.flightCode) {
    formData.append('flightCode', meta.flightCode);
  }
  if (meta.flightNotes) {
    formData.append('flightNotes', meta.flightNotes);
  }
  formData.append('title', meta.title);
  formData.append('category', meta.category);
  formData.append('fileName', meta.fileName);
  formData.append('crs', meta.crs || 'ETRS89 / UTM zone 30N (EPSG:25830)');
  formData.append('overwrite', meta.overwrite ? 'true' : 'false');
  formData.append('file', file, meta.fileName);

  const directRes = await uploadFormDataWithProgress(
    '/api/deliverables/upload',
    formData,
    headers,
    onProgress
  );

  if (directRes.status === 413) {
    return uploadDeliverableInChunks(file, meta, headers, onProgress);
  }

  return directRes;
}
