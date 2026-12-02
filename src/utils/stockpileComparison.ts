import type { Stockpile, Survey, Zone } from '../types.ts';

export function normalizeCompareText(value?: string | null): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/\s+/g, ' ');
}

export function stockpileMatchesExisting(
  candidate: Pick<Stockpile, 'name' | 'code'>,
  targetStockpiles: Array<Pick<Stockpile, 'name' | 'code'>>
): boolean {
  const candName = normalizeCompareText(candidate.name);
  const candCode = normalizeCompareText(candidate.code);
  return targetStockpiles.some((target) => {
    const tName = normalizeCompareText(target.name);
    const tCode = normalizeCompareText(target.code);
    if (candName && tName && candName === tName) return true;
    if (candCode && tCode && candCode === tCode) return true;
    return false;
  });
}

export interface ComparativeStockpileCell {
  netM3: number;
  fillM3: number;
  cutM3: number;
  tons: number;
  totalCostEur: number | null;
  hasData: boolean;
}

export interface ComparativeStockpileRow {
  code: string;
  name: string;
  material: string;
  bySurveyId: Map<number, ComparativeStockpileCell>;
  diffNetM3: number | null;
  diffTons: number | null;
  diffCostEur: number | null;
  pctChange: number | null;
}

export function buildZoneComparativeStockpiles(
  zone: Zone,
  zStockpiles: Stockpile[],
  zSurveys: Survey[]
): ComparativeStockpileRow[] {
  if (zSurveys.length < 2) return [];

  if (zStockpiles.length === 0) {
    const bySurveyId = new Map<number, ComparativeStockpileCell>();
    zSurveys.forEach((s) => {
      bySurveyId.set(s.id, {
        netM3: s.netVolumeM3 || 0,
        fillM3: s.fillVolumeM3 || 0,
        cutM3: s.cutVolumeM3 || 0,
        tons: s.tonnageEst || 0,
        totalCostEur: null,
        hasData: true,
      });
    });
    const first = bySurveyId.get(zSurveys[0].id)!;
    const last = bySurveyId.get(zSurveys[zSurveys.length - 1].id)!;
    const diffNetM3 = last.netM3 - first.netM3;
    const diffTons = last.tons - first.tons;
    const pctChange =
      Math.abs(first.netM3) > 0.01 ? (diffNetM3 / Math.abs(first.netM3)) * 100 : null;
    return [
      {
        code: zone.code,
        name: zone.name,
        material: 'Áridos',
        bySurveyId,
        diffNetM3,
        diffTons,
        diffCostEur: null,
        pctChange,
      },
    ];
  }

  interface Cluster {
    code: string;
    name: string;
    material: string;
    bySurveyId: Map<number, ComparativeStockpileCell>;
  }

  const clustersMap = new Map<string, Cluster>();
  const zSurveyOrder = new Map(zSurveys.map((s, idx) => [s.id, idx]));

  const sortedStockpiles = [...zStockpiles].sort((a, b) => {
    const idxA = zSurveyOrder.get(a.surveyId) ?? 0;
    const idxB = zSurveyOrder.get(b.surveyId) ?? 0;
    if (idxA !== idxB) return idxA - idxB;
    return (a.code || a.name).localeCompare(b.code || b.name, 'es', { numeric: true });
  });

  sortedStockpiles.forEach((st) => {
    const normName = normalizeCompareText(st.name);
    const normCode = normalizeCompareText(st.code);
    const key = normName ? `name:${normName}` : `code:${normCode || st.id}`;

    let cluster = clustersMap.get(key);
    if (!cluster) {
      cluster = {
        code: st.code || '-',
        name: st.name || st.code || 'Acopio',
        material: st.material || 'Áridos',
        bySurveyId: new Map<number, ComparativeStockpileCell>(),
      };
      clustersMap.set(key, cluster);
    } else {
      if (st.material) cluster.material = st.material;
      if (st.name) cluster.name = st.name;
    }

    const existing = cluster.bySurveyId.get(st.surveyId) || {
      netM3: 0,
      fillM3: 0,
      cutM3: 0,
      tons: 0,
      totalCostEur: null,
      hasData: false,
    };
    existing.netM3 += st.netVolumeM3 || 0;
    existing.fillM3 += st.fillVolumeM3 || 0;
    existing.cutM3 += st.cutVolumeM3 || 0;
    existing.tons = Math.round((existing.tons + (st.tonnageEst || 0)) * 10) / 10;
    if (typeof st.costPerTonEur === 'number' && Number.isFinite(st.costPerTonEur) && st.costPerTonEur >= 0) {
      const stCost = Math.round(Math.abs(st.tonnageEst || 0) * st.costPerTonEur * 100) / 100;
      existing.totalCostEur = Math.round(((existing.totalCostEur ?? 0) + stCost) * 100) / 100;
    }
    existing.hasData = true;
    cluster.bySurveyId.set(st.surveyId, existing);
  });

  return Array.from(clustersMap.values())
    .sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true }))
    .map((cluster) => {
      const presentCells = zSurveys
        .map((s) => cluster.bySurveyId.get(s.id))
        .filter((cell): cell is ComparativeStockpileCell => Boolean(cell && cell.hasData));
      let diffNetM3: number | null = null;
      let diffTons: number | null = null;
      let diffCostEur: number | null = null;
      let pctChange: number | null = null;
      if (presentCells.length >= 2) {
        const first = presentCells[0];
        const last = presentCells[presentCells.length - 1];
        diffNetM3 = last.netM3 - first.netM3;
        diffTons = Math.round((last.tons - first.tons) * 10) / 10;
        if (first.totalCostEur !== null && last.totalCostEur !== null) {
          diffCostEur = Math.round((last.totalCostEur - first.totalCostEur) * 100) / 100;
        }
        pctChange =
          Math.abs(first.netM3) > 0.01 ? (diffNetM3 / Math.abs(first.netM3)) * 100 : null;
      }
      return {
        ...cluster,
        diffNetM3,
        diffTons,
        diffCostEur,
        pctChange,
      };
    });
}
