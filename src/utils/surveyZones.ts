import type { Quarry, Stockpile, Survey, Zone } from '../types.ts';

export type QuarryZoneMode = 'single' | 'multiple';

export function getQuarryZoneMode(
  quarry: Pick<Quarry, 'id' | 'zoneMode'> | null | undefined,
  zones?: Pick<Zone, 'quarryId'>[]
): QuarryZoneMode {
  if (quarry?.zoneMode === 'single') return 'single';
  if (quarry?.zoneMode === 'multiple') return 'multiple';
  if (quarry && zones) {
    const count = zones.filter((z) => z.quarryId === quarry.id).length;
    return count <= 1 ? 'single' : 'multiple';
  }
  return 'multiple';
}

export function isQuarrySingleZone(
  quarry: Pick<Quarry, 'id' | 'zoneMode'> | null | undefined,
  zones?: Pick<Zone, 'quarryId'>[]
): boolean {
  return getQuarryZoneMode(quarry, zones) === 'single';
}

export function normalizeSurveyZoneIds(
  zoneIds?: unknown,
  fallbackZoneId?: unknown
): number[] {
  const result: number[] = [];
  const seen = new Set<number>();

  if (Array.isArray(zoneIds)) {
    for (const raw of zoneIds) {
      const num = Number(raw);
      if (Number.isInteger(num) && num > 0 && !seen.has(num)) {
        seen.add(num);
        result.push(num);
      }
    }
  }

  const fb = Number(fallbackZoneId);
  if (Number.isInteger(fb) && fb > 0 && !seen.has(fb)) {
    if (result.length === 0) {
      result.push(fb);
    }
  }

  return result;
}

export function getSurveyZoneIds(
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined
): number[] {
  if (!survey) return [];
  return normalizeSurveyZoneIds(survey.zoneIds, survey.zoneId);
}

export function surveyHasZone(
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zoneId: number
): boolean {
  if (!survey || !Number.isInteger(zoneId) || zoneId <= 0) return false;
  return getSurveyZoneIds(survey).includes(zoneId);
}

export function surveyIntersectsZones(
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zoneIdSet: Set<number>
): boolean {
  if (!survey || zoneIdSet.size === 0) return false;
  return getSurveyZoneIds(survey).some((id) => zoneIdSet.has(id));
}

export function getSurveyZones(
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zones: Zone[]
): Zone[] {
  if (!survey || zones.length === 0) return [];
  const zoneById = new Map<number, Zone>(zones.map((z) => [z.id, z]));
  return getSurveyZoneIds(survey)
    .map((id) => zoneById.get(id))
    .filter((z): z is Zone => Boolean(z));
}

export function formatSurveyZonesLabel(
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zones: Zone[]
): string {
  if (!survey) return '';
  const linked = getSurveyZones(survey, zones);
  if (linked.length > 0) {
    return linked.map((z) => z.name).join(', ');
  }
  const ids = getSurveyZoneIds(survey);
  if (ids.length > 0) {
    return ids.map((id) => `Zona #${id}`).join(', ');
  }
  return '';
}

export function formatSurveyZoneCodesLabel(
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zones: Zone[]
): string {
  if (!survey) return '';
  const linked = getSurveyZones(survey, zones);
  if (linked.length === 0) return '';
  if (linked.length === 1) return linked[0].code;
  return linked.map((z) => z.code).join(', ');
}

export function getStockpileZones(
  stockpile: Pick<Stockpile, 'zoneId'> | null | undefined,
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zones: Zone[]
): Zone[] {
  const explicitZoneId = Number(stockpile?.zoneId);
  if (Number.isInteger(explicitZoneId) && explicitZoneId > 0) {
    const matched = zones.find((z) => z.id === explicitZoneId);
    if (matched) return [matched];
  }
  return survey ? getSurveyZones(survey, zones) : [];
}

export function stockpileMatchesZoneIds(
  stockpile: Pick<Stockpile, 'zoneId'> | null | undefined,
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zoneIdSet: Set<number>
): boolean {
  if (zoneIdSet.size === 0) return false;
  const explicitZoneId = Number(stockpile?.zoneId);
  if (Number.isInteger(explicitZoneId) && explicitZoneId > 0) {
    return zoneIdSet.has(explicitZoneId);
  }
  return surveyIntersectsZones(survey, zoneIdSet);
}

export function formatStockpileZonesLabel(
  stockpile: Pick<Stockpile, 'zoneId'> | null | undefined,
  survey: Pick<Survey, 'zoneId' | 'zoneIds'> | null | undefined,
  zones: Zone[]
): string {
  const linked = getStockpileZones(stockpile, survey, zones);
  if (linked.length > 0) {
    return linked.map((z) => z.name).join(', ');
  }
  const explicitZoneId = Number(stockpile?.zoneId);
  if (Number.isInteger(explicitZoneId) && explicitZoneId > 0) {
    return `Zona #${explicitZoneId}`;
  }
  return formatSurveyZonesLabel(survey, zones);
}
