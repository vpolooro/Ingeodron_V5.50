export interface MaterialDensityEntry {
  id: string;
  category: string;
  name: string;
  displayName?: string;
  defaultDensity: number;
  costPerTonEur?: number;
  note: string;
  color: string;
}

export const STORAGE_KEY_MATERIALS = 'ingeodron_materials_v1';
export const STORAGE_KEY_CLIENT_MATERIALS = 'ingeodron_client_materials_v1';
export const MATERIALS_UPDATED_EVENT = 'ingeodron-materials-updated';

export const MATERIAL_DENSITY_CATEGORIES: readonly string[] = [
  'Caliza',
  'Granito / Basalto',
  'Grava (canto rodado)',
  'Arena',
  'Arcilla',
  'Tierra vegetal / Estéril',
] as const;

export const MATERIAL_DENSITY_CATALOG: readonly MaterialDensityEntry[] = [
  // Caliza
  {
    id: 'caliza-polvo-arena',
    category: 'Caliza',
    name: 'Polvo / Arena caliza (0–4 mm)',
    defaultDensity: 1.58,
    note: 'Mayor compacidad si tiene humedad',
    color: '#eab308',
  },
  {
    id: 'caliza-gravilla-garbancillo',
    category: 'Caliza',
    name: 'Gravilla / Garbancillo (4–12 / 6–12 mm)',
    defaultDensity: 1.45,
    note: 'Granulometría abierta, muchos huecos',
    color: '#eab308',
  },
  {
    id: 'caliza-grava-gruesa',
    category: 'Caliza',
    name: 'Grava gruesa (12–20 / 20–40 mm)',
    defaultDensity: 1.49,
    note: 'Acopio drenado',
    color: '#eab308',
  },
  {
    id: 'caliza-zahorra-artificial',
    category: 'Caliza',
    name: 'Zahorra artificial (0–20 / 0–32 mm)',
    defaultDensity: 1.75,
    note: 'Curva continua (finos rellenan huecos)',
    color: '#eab308',
  },
  {
    id: 'caliza-escollera-todo-uno',
    category: 'Caliza',
    name: 'Escollera / Todo-uno voladura (> 100 mm)',
    defaultDensity: 1.53,
    note: 'Depende mucho de la forma del bloque',
    color: '#eab308',
  },

  // Granito / Basalto
  {
    id: 'granito-arena-triturada',
    category: 'Granito / Basalto',
    name: 'Arena triturada (0–4 / 0–5 mm)',
    defaultDensity: 1.63,
    note: 'El basalto tiende al rango superior',
    color: '#8b5cf6',
  },
  {
    id: 'granito-gravilla-balasto-fino',
    category: 'Granito / Basalto',
    name: 'Gravilla / Balasto fino (6–12 / 12–20 mm)',
    defaultDensity: 1.53,
    note: 'Fracción limpia (sin finos)',
    color: '#8b5cf6',
  },
  {
    id: 'granito-balasto-ferroviario',
    category: 'Granito / Basalto',
    name: 'Balasto ferroviario (31,5–50 mm)',
    defaultDensity: 1.55,
    note: 'Alta porosidad intergranular',
    color: '#8b5cf6',
  },
  {
    id: 'granito-zahorra-todo-uno',
    category: 'Granito / Basalto',
    name: 'Zahorra / Todo-uno chancado (0–32 mm)',
    defaultDensity: 1.80,
    note: 'Máxima densidad en acopio suelto',
    color: '#8b5cf6',
  },
  {
    id: 'granito-bloques-escollera',
    category: 'Granito / Basalto',
    name: 'Bloques / Escollera (> 150 mm)',
    defaultDensity: 1.65,
    note: 'Roca dura fracturada',
    color: '#8b5cf6',
  },

  // Grava (canto rodado)
  {
    id: 'grava-rodada-fina',
    category: 'Grava (canto rodado)',
    name: 'Gravilla fina (4–12 mm)',
    defaultDensity: 1.58,
    note: 'Forma redondeada acomoda mejor',
    color: '#06b6d4',
  },
  {
    id: 'grava-rodada-media',
    category: 'Grava (canto rodado)',
    name: 'Grava media (12–25 mm)',
    defaultDensity: 1.60,
    note: 'Estándar para hormigón',
    color: '#06b6d4',
  },
  {
    id: 'grava-rodada-gruesa',
    category: 'Grava (canto rodado)',
    name: 'Grava gruesa / Canto (25–60 mm)',
    defaultDensity: 1.63,
    note: 'Acopio limpio',
    color: '#06b6d4',
  },
  {
    id: 'grava-rodada-todo-uno',
    category: 'Grava (canto rodado)',
    name: 'Grava todo-uno natural (0–40 mm)',
    defaultDensity: 1.78,
    note: 'Mezcla natural con arena',
    color: '#06b6d4',
  },

  // Arena
  {
    id: 'arena-fina',
    category: 'Arena',
    name: 'Arena fina (0–1 / 0–2 mm)',
    defaultDensity: 1.43,
    note: 'Muy sensible al esponjamiento por humedad',
    color: '#f59e0b',
  },
  {
    id: 'arena-media-rio',
    category: 'Arena',
    name: 'Arena media / de río (0–4 mm)',
    defaultDensity: 1.53,
    note: 'Seca: ~1,45 / Húmeda: ~1,60',
    color: '#f59e0b',
  },
  {
    id: 'arena-gruesa-mortero',
    category: 'Arena',
    name: 'Arena gruesa / Mortero (2–5 mm)',
    defaultDensity: 1.58,
    note: 'Menos retención de agua que la fina',
    color: '#f59e0b',
  },

  // Arcilla
  {
    id: 'arcilla-terrones-gruesos',
    category: 'Arcilla',
    name: 'En terrones gruesos (excavación)',
    defaultDensity: 1.23,
    note: 'Muchos huecos de aire entre bloques',
    color: '#f43f5e',
  },
  {
    id: 'arcilla-desmenuzada-seca',
    category: 'Arcilla',
    name: 'Desmenuzada / Seca (< 20 mm)',
    defaultDensity: 1.33,
    note: 'Acopio aireado',
    color: '#f43f5e',
  },
  {
    id: 'arcilla-plastica-humeda',
    category: 'Arcilla',
    name: 'Plástica / Húmeda en masa',
    defaultDensity: 1.48,
    note: 'Se apelmaza por su propio peso',
    color: '#f43f5e',
  },

  // Tierra vegetal / Estéril
  {
    id: 'tierra-cribada-fina',
    category: 'Tierra vegetal / Estéril',
    name: 'Cribada / Fina (0–15 mm)',
    defaultDensity: 1.23,
    note: 'Muy esponjada, alto contenido orgánico',
    color: '#84cc16',
  },
  {
    id: 'tierra-sin-cribar',
    category: 'Tierra vegetal / Estéril',
    name: 'Sin cribar / Todo-uno (0–100 mm)',
    defaultDensity: 1.35,
    note: 'Mezcla de tierra, raíces y cantos',
    color: '#84cc16',
  },
  {
    id: 'tierra-esteril-montera',
    category: 'Tierra vegetal / Estéril',
    name: 'Estéril de montera (roca blanda + tierra)',
    defaultDensity: 1.45,
    note: 'Mayor proporción de fracción pétrea',
    color: '#84cc16',
  },
] as const;

export function formatDefaultMaterialDisplayName(category: string, name: string): string {
  const cleanCategory = category.trim();
  const cleanName = name.trim();
  if (!cleanCategory) return cleanName;
  const firstWord = cleanCategory.split(' ')[0].toLowerCase();
  if (firstWord && cleanName.toLowerCase().includes(firstWord)) {
    return cleanName;
  }
  return `${cleanCategory} — ${cleanName}`;
}

export function formatMaterialDisplayName(entry: MaterialDensityEntry): string {
  if (entry.displayName && entry.displayName.trim()) {
    return entry.displayName.trim();
  }
  return formatDefaultMaterialDisplayName(entry.category, entry.name);
}

function sanitizeDensityNumber(val: unknown, fallback: number): number {
  const num = Number(val);
  if (!Number.isFinite(num) || num <= 0) return fallback;
  return Math.max(0.1, Math.min(10, Math.round(num * 100) / 100));
}

function sanitizeCostNumber(val: unknown): number | undefined {
  if (val === undefined || val === null || val === '') return undefined;
  const num = Number(val);
  if (!Number.isFinite(num) || num < 0) return undefined;
  return Math.round(num * 100) / 100;
}

export function sanitizeMaterialEntry(
  raw: Partial<MaterialDensityEntry> & { minDensity?: number; maxDensity?: number },
  index = 0
): MaterialDensityEntry {
  const legacyMin = Number(raw.minDensity);
  const legacyMax = Number(raw.maxDensity);
  const legacyMid =
    Number.isFinite(legacyMin) && legacyMin > 0 && Number.isFinite(legacyMax) && legacyMax > 0
      ? Math.round(((legacyMin + legacyMax) / 2) * 100) / 100
      : 1.58;
  const defD = sanitizeDensityNumber(raw.defaultDensity, legacyMid);
  const cleanCategory = String(raw.category || 'Otros materiales').trim() || 'Otros materiales';
  const cleanName = String(raw.name || `Material ${index + 1}`).trim() || `Material ${index + 1}`;
  const cleanDisplayName = raw.displayName ? String(raw.displayName).trim() : '';
  const cleanCost = sanitizeCostNumber(raw.costPerTonEur);
  const cleanId =
    String(raw.id || '').trim() ||
    `${cleanCategory}-${cleanName}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') ||
    `mat-${Date.now()}-${index}`;

  return {
    id: cleanId,
    category: cleanCategory,
    name: cleanName,
    ...(cleanDisplayName ? { displayName: cleanDisplayName } : {}),
    defaultDensity: defD,
    ...(cleanCost !== undefined ? { costPerTonEur: cleanCost } : {}),
    note: String(raw.note || '').trim(),
    color: String(raw.color || '#eab308').trim() || '#eab308',
  };
}

function getBaseTemplateCatalog(): MaterialDensityEntry[] {
  if (typeof window === 'undefined') {
    return MATERIAL_DENSITY_CATALOG.map((item) => ({ ...item }));
  }
  try {
    const raw = localStorage.getItem(STORAGE_KEY_MATERIALS);
    if (!raw) {
      return MATERIAL_DENSITY_CATALOG.map((item) => ({ ...item }));
    }
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) {
      return MATERIAL_DENSITY_CATALOG.map((item) => ({ ...item }));
    }
    return parsed.map((item, idx) => sanitizeMaterialEntry(item, idx));
  } catch {
    return MATERIAL_DENSITY_CATALOG.map((item) => ({ ...item }));
  }
}

export function getMaterialDensityCatalog(clientId?: number | null): MaterialDensityEntry[] {
  if (typeof clientId === 'number' && Number.isInteger(clientId) && clientId > 0) {
    return getClientMaterialDensityCatalog(clientId);
  }
  return getBaseTemplateCatalog();
}

function notifyMaterialsUpdated(clientId?: number): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(MATERIALS_UPDATED_EVENT, { detail: { clientId } }));
  }
}

export function getClientMaterialsMap(): Record<string, MaterialDensityEntry[]> {
  if (typeof window === 'undefined') return {};
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CLIENT_MATERIALS);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const result: Record<string, MaterialDensityEntry[]> = {};
    for (const [k, val] of Object.entries(parsed)) {
      const cid = Number(k);
      if (Number.isInteger(cid) && cid > 0 && Array.isArray(val)) {
        result[String(cid)] = val.map((item, idx) => sanitizeMaterialEntry(item, idx));
      }
    }
    return result;
  } catch {
    return {};
  }
}

function writeClientMaterialsMap(
  map: Record<string, MaterialDensityEntry[]>,
  updatedClientId?: number
): void {
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY_CLIENT_MATERIALS, JSON.stringify(map));
    } catch {
      // ignore storage quota errors
    }
    notifyMaterialsUpdated(updatedClientId);
  }
}

export function hasCustomClientMaterialCatalog(clientId?: number | null): boolean {
  if (!clientId || !Number.isInteger(clientId) || clientId <= 0) return false;
  const map = getClientMaterialsMap();
  return Array.isArray(map[String(clientId)]);
}

export function getClientMaterialDensityCatalog(clientId?: number | null): MaterialDensityEntry[] {
  if (!clientId || !Number.isInteger(clientId) || clientId <= 0) {
    return getBaseTemplateCatalog();
  }
  const map = getClientMaterialsMap();
  const existing = map[String(clientId)];
  if (Array.isArray(existing)) {
    return existing.map((item, idx) => sanitizeMaterialEntry(item, idx));
  }
  return getBaseTemplateCatalog();
}

export function saveClientMaterialDensityCatalog(
  clientId: number,
  entries: MaterialDensityEntry[]
): MaterialDensityEntry[] {
  if (!Number.isInteger(clientId) || clientId <= 0) {
    return saveMaterialDensityCatalog(entries);
  }
  const sanitized = entries.map((item, idx) => sanitizeMaterialEntry(item, idx));
  const map = getClientMaterialsMap();
  map[String(clientId)] = sanitized;
  writeClientMaterialsMap(map, clientId);
  return sanitized;
}

export function saveAllClientMaterialCatalogs(
  clientMaterials: Record<string, MaterialDensityEntry[]>
): Record<string, MaterialDensityEntry[]> {
  const next: Record<string, MaterialDensityEntry[]> = {};
  for (const [k, val] of Object.entries(clientMaterials || {})) {
    const cid = Number(k);
    if (Number.isInteger(cid) && cid > 0 && Array.isArray(val)) {
      next[String(cid)] = val.map((item, idx) => sanitizeMaterialEntry(item, idx));
    }
  }
  writeClientMaterialsMap(next);
  return next;
}

export function upsertClientMaterialDensityEntry(
  clientId: number,
  input: Omit<MaterialDensityEntry, 'id'> & { id?: string }
): MaterialDensityEntry[] {
  const current = getClientMaterialDensityCatalog(clientId);
  const isEdit = Boolean(input.id && current.some((item) => item.id === input.id));
  const entry = sanitizeMaterialEntry(
    isEdit
      ? input
      : {
          ...input,
          id: `mat-${clientId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        }
  );

  const next = isEdit
    ? current.map((item) => (item.id === entry.id ? entry : item))
    : [...current, entry];

  return saveClientMaterialDensityCatalog(clientId, next);
}

export function deleteClientMaterialDensityEntry(
  clientId: number,
  id: string
): MaterialDensityEntry[] {
  const current = getClientMaterialDensityCatalog(clientId);
  const next = current.filter((item) => item.id !== id);
  return saveClientMaterialDensityCatalog(clientId, next);
}

export function resetClientMaterialDensityCatalog(clientId: number): MaterialDensityEntry[] {
  const defaults = MATERIAL_DENSITY_CATALOG.map((item) => ({ ...item }));
  return saveClientMaterialDensityCatalog(clientId, defaults);
}

export function copyClientMaterialDensityCatalog(
  sourceClientId: number,
  targetClientId: number
): MaterialDensityEntry[] {
  const sourceList = getClientMaterialDensityCatalog(sourceClientId).map((item) => ({ ...item }));
  return saveClientMaterialDensityCatalog(targetClientId, sourceList);
}

export function removeClientMaterialDensityCatalog(clientId: number): void {
  if (!Number.isInteger(clientId) || clientId <= 0) return;
  const map = getClientMaterialsMap();
  if (String(clientId) in map) {
    delete map[String(clientId)];
    writeClientMaterialsMap(map, clientId);
  }
}

export function saveMaterialDensityCatalog(entries: MaterialDensityEntry[]): MaterialDensityEntry[] {
  const sanitized = entries.map((item, idx) => sanitizeMaterialEntry(item, idx));
  if (typeof window !== 'undefined') {
    try {
      localStorage.setItem(STORAGE_KEY_MATERIALS, JSON.stringify(sanitized));
    } catch {
      // ignore storage quota errors
    }
    notifyMaterialsUpdated();
  }
  return sanitized;
}

export function upsertMaterialDensityEntry(
  input: Omit<MaterialDensityEntry, 'id'> & { id?: string }
): MaterialDensityEntry[] {
  const current = getMaterialDensityCatalog();
  const isEdit = Boolean(input.id && current.some((item) => item.id === input.id));
  const entry = sanitizeMaterialEntry(
    isEdit
      ? input
      : {
          ...input,
          id: `mat-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        }
  );

  const next = isEdit
    ? current.map((item) => (item.id === entry.id ? entry : item))
    : [...current, entry];

  return saveMaterialDensityCatalog(next);
}

export function deleteMaterialDensityEntry(id: string): MaterialDensityEntry[] {
  const current = getMaterialDensityCatalog();
  const next = current.filter((item) => item.id !== id);
  return saveMaterialDensityCatalog(next);
}

export function resetMaterialDensityCatalog(): MaterialDensityEntry[] {
  const defaults = MATERIAL_DENSITY_CATALOG.map((item) => ({ ...item }));
  return saveMaterialDensityCatalog(defaults);
}

export function getMaterialCategories(entries?: readonly MaterialDensityEntry[]): string[] {
  const source = entries ?? getMaterialDensityCatalog();
  const seen = new Set<string>();
  const ordered: string[] = [];

  for (const baseCat of MATERIAL_DENSITY_CATEGORIES) {
    if (source.some((item) => item.category === baseCat) && !seen.has(baseCat)) {
      seen.add(baseCat);
      ordered.push(baseCat);
    }
  }
  for (const item of source) {
    if (!seen.has(item.category)) {
      seen.add(item.category);
      ordered.push(item.category);
    }
  }
  return ordered;
}
