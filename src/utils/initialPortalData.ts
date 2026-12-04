import { Client, Quarry, Zone, Survey, Stockpile } from '../types.ts';

export const DEFAULT_DRONE_MODEL = 'DJI Matrice 4E RTK';

// Initial default clients
export const INITIAL_CLIENTS: Client[] = [
  {
    id: 1,
    code: 'C101',
    name: 'Áridos y Canteras del Sur S.A.',
    cif: 'B-91823746',
    contactName: 'Carlos M. Morales (Jefe de Explotación)',
    contactEmail: 'cmorales@aridosdelsur.es',
    phone: '+34 954 123 456',
    notes: 'Contrato de control fotogramétrico mensual y cubicación con dron.',
    viewer3dEnabled: true,
    webViewerEnabled: true,
    createdAt: '2026-01-15T08:00:00.000Z',
  },
  {
    id: 2,
    code: 'C110',
    name: 'Hormigones y Gravas Madrid S.L.',
    cif: 'B-28941029',
    contactName: 'Elena Ramos (Directora Técnica)',
    contactEmail: 'eramos@gravasmadrid.es',
    phone: '+34 918 765 432',
    notes: 'Control volumétrico bimensual de pilas de machaqueo.',
    viewer3dEnabled: false,
    webViewerEnabled: false,
    createdAt: '2026-03-10T09:30:00.000Z',
  },
  {
    id: 3,
    code: 'C120',
    name: 'Minería y Áridos del Levante S.A.',
    cif: 'A-03194821',
    contactName: 'Francisco Vidal',
    contactEmail: 'f.vidal@mineriaridos.es',
    phone: '+34 965 998 877',
    notes: 'Explotación a cielo abierto con frentes escalonados.',
    viewer3dEnabled: false,
    webViewerEnabled: false,
    createdAt: '2026-04-22T10:15:00.000Z',
  },
];

// Initial default quarries
export const INITIAL_QUARRIES: Quarry[] = [
  {
    id: 1,
    clientId: 1,
    name: 'Cantera El Peñón - Macizo Calizo',
    code: 'CAN-CAL-01',
    location: 'Utrera - Sevilla, España',
    crs: 'ETRS89 UTM Huso 30N (EPSG:25830)',
    status: 'active',
    createdAt: '2026-01-15T08:30:00.000Z',
  },
  {
    id: 2,
    clientId: 1,
    name: 'Explotación Las Cumbres',
    code: 'CAN-CUMB-02',
    location: 'Alcalá de Guadaíra - Sevilla',
    crs: 'ETRS89 UTM Huso 30N (EPSG:25830)',
    status: 'active',
    createdAt: '2026-02-01T09:00:00.000Z',
  },
  {
    id: 3,
    clientId: 2,
    name: 'Gravera y Áridos Jarama Norte',
    code: 'CAN-GRAV-02',
    location: 'Arganda del Rey - Madrid',
    crs: 'ETRS89 UTM Huso 30N (EPSG:25830)',
    status: 'active',
    createdAt: '2026-03-12T11:00:00.000Z',
  },
  {
    id: 4,
    clientId: 3,
    name: 'Cantera Sierra del Levante',
    code: 'CAN-LEV-03',
    location: 'Novelda - Alicante',
    crs: 'ETRS89 UTM Huso 30N (EPSG:25830)',
    status: 'active',
    createdAt: '2026-04-22T10:45:00.000Z',
  },
];

// Initial default zones
export const INITIAL_ZONES: Zone[] = [
  {
    id: 1,
    quarryId: 1,
    name: 'Pila Acopio Árido Grueso 12/20mm',
    code: 'ZON-AC-01',
    status: 'active',
    createdAt: '2026-01-15T09:00:00.000Z',
  },
  {
    id: 2,
    quarryId: 1,
    name: 'Frente de Extracción Banco Norte 3',
    code: 'ZON-EXT-02',
    status: 'active',
    createdAt: '2026-01-15T09:30:00.000Z',
  },
  {
    id: 3,
    quarryId: 1,
    name: 'Acopio Zahorra Artificial y Finos 0-6',
    code: 'ZON-AC-03',
    status: 'active',
    createdAt: '2026-01-15T10:00:00.000Z',
  },
  {
    id: 4,
    quarryId: 3,
    name: 'Pila de Acopio Gravilla Lavada 4/8',
    code: 'GRAV-PILA-01',
    status: 'active',
    createdAt: '2026-03-12T11:30:00.000Z',
  },
  {
    id: 5,
    quarryId: 3,
    name: 'Vaso de Extracción Gravera Fase II',
    code: 'GRAV-EXT-02',
    status: 'active',
    createdAt: '2026-03-12T12:00:00.000Z',
  },
  {
    id: 6,
    quarryId: 2,
    name: 'Acopio Subbase Caliza Las Cumbres',
    code: 'CUMB-AC-01',
    status: 'active',
    createdAt: '2026-02-01T09:30:00.000Z',
  },
  {
    id: 7,
    quarryId: 4,
    name: 'Pila Acopio Dolomía Clasificada 0/20',
    code: 'LEV-AC-01',
    status: 'active',
    createdAt: '2026-04-22T11:00:00.000Z',
  },
];

// Initial 23 historical flights (totals are synchronized automatically with child stockpiles below)
const RAW_INITIAL_SURVEYS: Survey[] = [
  // Zone 1 flights (Cantera El Peñón - Árido Grueso 12/20mm)
  {
    id: 1,
    zoneId: 1,
    status: 'archived',
    surveyDate: '2026-06-15',
    flightCode: 'VUE-100-JUN',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 120.0,
    fillVolumeM3: 31200.0,
    netVolumeM3: 31080.0,
    tonnageEst: 52214.4,
    pointCount: 310000,
    notes: 'Levantamiento fotogramétrico mensual ordinario Junio',
  },
  {
    id: 2,
    zoneId: 1,
    status: 'archived',
    surveyDate: '2026-07-16',
    flightCode: 'VUE-101-JUL',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 160.0,
    fillVolumeM3: 35800.0,
    netVolumeM3: 35640.0,
    tonnageEst: 59875.2,
    pointCount: 335000,
    notes: 'Control estival tras campaña de trituración Julio',
  },
  {
    id: 3,
    zoneId: 1,
    status: 'archived',
    surveyDate: '2026-08-18',
    flightCode: 'VUE-102-AGO',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 95.0,
    fillVolumeM3: 39400.0,
    netVolumeM3: 39305.0,
    tonnageEst: 66032.4,
    pointCount: 350000,
    notes: 'Incremento acopio por mantenimiento planta Agosto',
  },
  {
    id: 4,
    zoneId: 1,
    status: 'archived',
    surveyDate: '2026-09-17',
    flightCode: 'VUE-103-SEP',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 210.0,
    fillVolumeM3: 42100.0,
    netVolumeM3: 41890.0,
    tonnageEst: 70375.2,
    pointCount: 360000,
    notes: 'Campaña Septiembre - Pico de acopio',
  },
  {
    id: 5,
    zoneId: 1,
    status: 'archived',
    surveyDate: '2026-10-15',
    flightCode: 'VUE-104-OCT',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 450.0,
    fillVolumeM3: 45600.0,
    netVolumeM3: 45150.0,
    tonnageEst: 75852.0,
    pointCount: 375000,
    notes: 'Control Octubre - Despacho continuo de árido',
  },
  {
    id: 6,
    zoneId: 1,
    status: 'active',
    surveyDate: '2026-11-15',
    flightCode: 'VUE-105-NOV',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 320.0,
    fillVolumeM3: 48900.0,
    netVolumeM3: 48580.0,
    tonnageEst: 81614.4,
    pointCount: 388000,
    notes: 'Misión Ordinaria Noviembre - Vuelo actual de referencia',
  },

  // Zone 2 flights (Cantera El Peñón - Frente de Extracción Banco Norte 3)
  {
    id: 7,
    zoneId: 2,
    status: 'archived',
    surveyDate: '2026-06-15',
    flightCode: 'EXT-01-JUN',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 15400.0,
    fillVolumeM3: 200.0,
    netVolumeM3: -15200.0,
    tonnageEst: 40280.0,
    pointCount: 290000,
    notes: 'Inicio banqueo banco 3 frente norte',
  },
  {
    id: 8,
    zoneId: 2,
    status: 'archived',
    surveyDate: '2026-07-16',
    flightCode: 'EXT-02-JUL',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 18900.0,
    fillVolumeM3: 150.0,
    netVolumeM3: -18750.0,
    tonnageEst: 49687.5,
    pointCount: 310000,
    notes: 'Extracción regular mes de Julio',
  },
  {
    id: 9,
    zoneId: 2,
    status: 'archived',
    surveyDate: '2026-08-18',
    flightCode: 'EXT-03-AGO',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 22400.0,
    fillVolumeM3: 110.0,
    netVolumeM3: -22290.0,
    tonnageEst: 59068.5,
    pointCount: 325000,
    notes: 'Avance frente con voladura controlada',
  },
  {
    id: 10,
    zoneId: 2,
    status: 'archived',
    surveyDate: '2026-09-17',
    flightCode: 'EXT-04-SEP',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 26100.0,
    fillVolumeM3: 180.0,
    netVolumeM3: -25920.0,
    tonnageEst: 68688.0,
    pointCount: 340000,
    notes: 'Profundización de banco escalonado',
  },
  {
    id: 11,
    zoneId: 2,
    status: 'active',
    surveyDate: '2026-10-15',
    flightCode: 'EXT-05-OCT',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 29800.0,
    fillVolumeM3: 220.0,
    netVolumeM3: -29580.0,
    tonnageEst: 78387.0,
    pointCount: 355000,
    notes: 'Control Octubre - Desmonte consolidado',
  },

  // Zone 3 flights (Cantera El Peñón - Acopio Zahorra Artificial y Finos 0-6)
  {
    id: 12,
    zoneId: 3,
    status: 'archived',
    surveyDate: '2026-06-15',
    flightCode: 'ZAH-01-JUN',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 80.0,
    fillVolumeM3: 16500.0,
    netVolumeM3: 16420.0,
    tonnageEst: 28242.4,
    pointCount: 220000,
    notes: 'Acopio inicial zahorra clasificada',
  },
  {
    id: 13,
    zoneId: 3,
    status: 'archived',
    surveyDate: '2026-07-16',
    flightCode: 'ZAH-02-JUL',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 110.0,
    fillVolumeM3: 18900.0,
    netVolumeM3: 18790.0,
    tonnageEst: 32318.8,
    pointCount: 235000,
    notes: 'Incremento acopio zahorra',
  },
  {
    id: 14,
    zoneId: 3,
    status: 'archived',
    surveyDate: '2026-08-18',
    flightCode: 'ZAH-03-AGO',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 90.0,
    fillVolumeM3: 21300.0,
    netVolumeM3: 21210.0,
    tonnageEst: 36481.2,
    pointCount: 245000,
    notes: 'Medición bimensual zahorra',
  },
  {
    id: 15,
    zoneId: 3,
    status: 'archived',
    surveyDate: '2026-09-17',
    flightCode: 'ZAH-04-SEP',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 130.0,
    fillVolumeM3: 23400.0,
    netVolumeM3: 23270.0,
    tonnageEst: 40024.4,
    pointCount: 255000,
    notes: 'Control estacional de acopio',
  },
  {
    id: 16,
    zoneId: 3,
    status: 'archived',
    surveyDate: '2026-10-15',
    flightCode: 'ZAH-05-OCT',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 170.0,
    fillVolumeM3: 25800.0,
    netVolumeM3: 25630.0,
    tonnageEst: 44083.6,
    pointCount: 270000,
    notes: 'Campaña Octubre acopio zahorra',
  },
  {
    id: 17,
    zoneId: 3,
    status: 'active',
    surveyDate: '2026-11-15',
    flightCode: 'ZAH-06-NOV',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 150.0,
    fillVolumeM3: 27900.0,
    netVolumeM3: 27750.0,
    tonnageEst: 47730.0,
    pointCount: 285000,
    notes: 'Vuelo Noviembre zahorra consolidada',
  },

  // Pending flight (processing / awaiting validation)
  {
    id: 18,
    zoneId: 1,
    status: 'pending',
    surveyDate: '2026-11-20',
    flightCode: 'VUE-106-NOV-PEND',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 280.0,
    fillVolumeM3: 50400.0,
    netVolumeM3: 50120.0,
    tonnageEst: 84672.0,
    pointCount: 395000,
    notes: 'Misión Reciente - Pendiente de validación técnica',
  },

  // Zone 4 flights (Quarry 3 - Hormigones y Gravas Madrid S.L.)
  {
    id: 19,
    zoneId: 4,
    status: 'archived',
    surveyDate: '2026-10-12',
    flightCode: 'JAR-201-OCT',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 90.0,
    fillVolumeM3: 22400.0,
    netVolumeM3: 22310.0,
    tonnageEst: 34580.5,
    pointCount: 275000,
    notes: 'Control mensual Octubre - Gravilla lavada 4/8mm',
  },
  {
    id: 20,
    zoneId: 4,
    status: 'active',
    surveyDate: '2026-11-14',
    flightCode: 'JAR-202-NOV',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 75.0,
    fillVolumeM3: 26100.0,
    netVolumeM3: 26025.0,
    tonnageEst: 40338.8,
    pointCount: 298000,
    notes: 'Vuelo Noviembre - Acopio consolidado para planta de hormigón',
  },

  // Zone 5 flights (Quarry 3 - Vaso de Extracción Gravera)
  {
    id: 21,
    zoneId: 5,
    status: 'active',
    surveyDate: '2026-11-14',
    flightCode: 'JAR-EXT-02',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 19400.0,
    fillVolumeM3: 180.0,
    netVolumeM3: -19220.0,
    tonnageEst: 34596.0,
    pointCount: 312000,
    notes: 'Control de excavación en vaso Fase II',
  },

  // Zone 6 flights (Quarry 2 - Explotación Las Cumbres)
  {
    id: 22,
    zoneId: 6,
    status: 'active',
    surveyDate: '2026-11-15',
    flightCode: 'CUMB-101-NOV',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 110.0,
    fillVolumeM3: 19800.0,
    netVolumeM3: 19690.0,
    tonnageEst: 34457.5,
    pointCount: 245000,
    notes: 'Acopio subbase caliza 0/40mm',
  },

  // Zone 7 flights (Quarry 4 - Minería y Áridos del Levante S.A.)
  {
    id: 23,
    zoneId: 7,
    status: 'active',
    surveyDate: '2026-11-16',
    flightCode: 'LEV-301-NOV',
    droneModel: DEFAULT_DRONE_MODEL,
    operator: 'INGEDRON',
    cutVolumeM3: 140.0,
    fillVolumeM3: 33400.0,
    netVolumeM3: 33260.0,
    tonnageEst: 57872.4,
    pointCount: 290000,
    notes: 'Control volumétrico Noviembre - Dolomía clasificada Sierra del Levante',
  },
];

// Deterministic realistic footprint area (m²) based on measured volume (~6.2m average pile/bench height)
export function estimateStockpileAreaM2(fillVolumeM3: number, cutVolumeM3: number): number {
  const primaryVol = Math.max(Math.abs(fillVolumeM3 || 0), Math.abs(cutVolumeM3 || 0));
  if (primaryVol <= 0) return 0;
  return Math.max(25, Math.round(primaryVol / 6.2));
}

interface ZoneStockpileTemplate {
  suffix: string;
  name: string;
  stockpileType: Stockpile['stockpileType'];
  material: string;
  densityTonM3: number;
  baseElevationM: number;
  costPerTonEur: number;
  weight: number;
  /** Slight per-survey multiplier curve so piles evolve realistically (some grow, some shrink) */
  trendPerStep: number;
  notes: string;
}

const ZONE_STOCKPILE_TEMPLATES: Record<number, ZoneStockpileTemplate[]> = {
  // Zone 1: Cantera El Peñón — Pila Acopio Árido Grueso 12/20mm (5 acopios)
  1: [
    {
      suffix: 'A',
      name: 'Pila Grava 12/20mm Sector Norte',
      stockpileType: 'stockpile',
      material: 'Grava caliza 12/20',
      densityTonM3: 1.68,
      baseElevationM: 115.0,
      costPerTonEur: 9.8,
      weight: 0.34,
      trendPerStep: 0.03,
      notes: 'Acopio principal listo para despacho a planta de hormigón',
    },
    {
      suffix: 'B',
      name: 'Pila Grava 12/20mm Sector Sur',
      stockpileType: 'stockpile',
      material: 'Zahorra Caliza 0/20',
      densityTonM3: 1.72,
      baseElevationM: 114.5,
      costPerTonEur: 7.4,
      weight: 0.22,
      trendPerStep: -0.02,
      notes: 'Reserva secundaria de planta de machaqueo',
    },
    {
      suffix: 'C',
      name: 'Pila Gravilla 6/12mm Hormigón',
      stockpileType: 'stockpile',
      material: 'Gravilla caliza 6/12',
      densityTonM3: 1.65,
      baseElevationM: 115.2,
      costPerTonEur: 11.2,
      weight: 0.18,
      trendPerStep: 0.02,
      notes: 'Árido clasificado para prefabricados y aglomerado asfáltico',
    },
    {
      suffix: 'D',
      name: 'Pila Arena Triturada 0/4mm',
      stockpileType: 'stockpile',
      material: 'Arena caliza 0/4',
      densityTonM3: 1.58,
      baseElevationM: 114.8,
      costPerTonEur: 10.5,
      weight: 0.15,
      trendPerStep: -0.03,
      notes: 'Arena de machaqueo bajo cinta transportadora nº 3',
    },
    {
      suffix: 'E',
      name: 'Pila Balasto Ferroviario 32/50mm',
      stockpileType: 'stockpile',
      material: 'Balasto calizo 32/50',
      densityTonM3: 1.62,
      baseElevationM: 115.5,
      costPerTonEur: 14.9,
      weight: 0.11,
      trendPerStep: 0.015,
      notes: 'Stock homologado para suministro de infraestructura ferroviaria',
    },
  ],

  // Zone 2: Cantera El Peñón — Frente de Extracción Banco Norte 3 (4 frentes/sectores)
  2: [
    {
      suffix: 'A',
      name: 'Banco Norte Nivel +110m (Frente A)',
      stockpileType: 'bench_extraction',
      material: 'Caliza viva en banco',
      densityTonM3: 2.65,
      baseElevationM: 110.0,
      costPerTonEur: 6.2,
      weight: 0.36,
      trendPerStep: 0.02,
      notes: 'Arranque principal mediante voladura controlada en nivel superior',
    },
    {
      suffix: 'B',
      name: 'Banco Norte Nivel +95m (Frente B)',
      stockpileType: 'bench_extraction',
      material: 'Caliza viva en banco',
      densityTonM3: 2.65,
      baseElevationM: 95.0,
      costPerTonEur: 6.2,
      weight: 0.29,
      trendPerStep: 0.01,
      notes: 'Profundización de banco escalonado con bermas de seguridad',
    },
    {
      suffix: 'C',
      name: 'Voladura Sector Este - Caliza Alta Ley',
      stockpileType: 'bench_extraction',
      material: 'Caliza fracturada alta ley',
      densityTonM3: 2.55,
      baseElevationM: 102.5,
      costPerTonEur: 7.1,
      weight: 0.21,
      trendPerStep: -0.015,
      notes: 'Material de alta pureza cálcica para trituración primaria',
    },
    {
      suffix: 'D',
      name: 'Desmonte Montera y Estéril Superior',
      stockpileType: 'bench_extraction',
      material: 'Montera y estéril calizo',
      densityTonM3: 2.15,
      baseElevationM: 118.0,
      costPerTonEur: 3.4,
      weight: 0.14,
      trendPerStep: -0.025,
      notes: 'Retirada de recubrimiento para avance de frentes de explotación',
    },
  ],

  // Zone 3: Cantera El Peñón — Acopio Zahorra Artificial y Finos 0-6 (4 acopios)
  3: [
    {
      suffix: 'A',
      name: 'Pila Zahorra Artificial ZA 0/32',
      stockpileType: 'stockpile',
      material: 'Zahorra ZA 0/32',
      densityTonM3: 1.72,
      baseElevationM: 112.0,
      costPerTonEur: 7.8,
      weight: 0.38,
      trendPerStep: 0.025,
      notes: 'Zahorra homologada para firmes y explanadas de autovía',
    },
    {
      suffix: 'B',
      name: 'Pila Finos Calizos 0/6mm',
      stockpileType: 'stockpile',
      material: 'Finos calizos 0/6',
      densityTonM3: 1.6,
      baseElevationM: 111.5,
      costPerTonEur: 6.5,
      weight: 0.25,
      trendPerStep: -0.02,
      notes: 'Subproducto de cribado fino para rellenos técnicos y camas de tubería',
    },
    {
      suffix: 'C',
      name: 'Pila Todo-Uno Calizo 0/60mm',
      stockpileType: 'stockpile',
      material: 'Todo-uno calizo 0/60',
      densityTonM3: 1.78,
      baseElevationM: 112.3,
      costPerTonEur: 5.9,
      weight: 0.22,
      trendPerStep: 0.01,
      notes: 'Acopio regulador a salida de machacadora primaria',
    },
    {
      suffix: 'D',
      name: 'Pila Escollera Caliza 200/500mm',
      stockpileType: 'stockpile',
      material: 'Escollera caliza',
      densityTonM3: 1.85,
      baseElevationM: 113.0,
      costPerTonEur: 16.5,
      weight: 0.15,
      trendPerStep: -0.01,
      notes: 'Bloques seleccionados para defensa de taludes y obras hidráulicas',
    },
  ],

  // Zone 4: Gravera Jarama Norte — Pila de Acopio Gravilla Lavada 4/8 (5 acopios)
  4: [
    {
      suffix: 'A',
      name: 'Pila Gravilla Lavada 4/8mm - Este',
      stockpileType: 'stockpile',
      material: 'Gravilla silícea 4/8',
      densityTonM3: 1.55,
      baseElevationM: 580.0,
      costPerTonEur: 13.4,
      weight: 0.28,
      trendPerStep: 0.04,
      notes: 'Árido lavado en doble criba para hormigones de alta resistencia',
    },
    {
      suffix: 'B',
      name: 'Pila Arena Silícea 0/4mm - Oeste',
      stockpileType: 'stockpile',
      material: 'Arena silícea 0/4',
      densityTonM3: 1.52,
      baseElevationM: 579.6,
      costPerTonEur: 11.8,
      weight: 0.24,
      trendPerStep: -0.03,
      notes: 'Arena lavada y escurrida en parque oeste',
    },
    {
      suffix: 'C',
      name: 'Pila Grava Rodada 12/20mm Hormigón',
      stockpileType: 'stockpile',
      material: 'Grava rodada silícea 12/20',
      densityTonM3: 1.6,
      baseElevationM: 580.2,
      costPerTonEur: 12.6,
      weight: 0.21,
      trendPerStep: 0.02,
      notes: 'Stock principal para suministro a central de hormigón',
    },
    {
      suffix: 'D',
      name: 'Pila Garbancillo 8/12mm Prefabricados',
      stockpileType: 'stockpile',
      material: 'Garbancillo silíceo 8/12',
      densityTonM3: 1.58,
      baseElevationM: 580.4,
      costPerTonEur: 13.9,
      weight: 0.16,
      trendPerStep: -0.015,
      notes: 'Fracción intermedia seleccionada para prefabricados estructurales',
    },
    {
      suffix: 'E',
      name: 'Pila Bolos y Canto Rodado 40/80mm',
      stockpileType: 'stockpile',
      material: 'Canto rodado 40/80',
      densityTonM3: 1.64,
      baseElevationM: 580.8,
      costPerTonEur: 15.2,
      weight: 0.11,
      trendPerStep: 0.01,
      notes: 'Rechazo de clasificación gruesa destinado a drenajes y jardinería',
    },
  ],

  // Zone 5: Gravera Jarama Norte — Vaso de Extracción Gravera Fase II (4 sectores/acopios)
  5: [
    {
      suffix: 'A',
      name: 'Vaso Extracción Fase II - Sector Norte',
      stockpileType: 'bench_extraction',
      material: 'Grava natural de río',
      densityTonM3: 1.8,
      baseElevationM: 565.0,
      costPerTonEur: 5.6,
      weight: 0.42,
      trendPerStep: 0,
      notes: 'Excavación en terraza aluvial sobre nivel freático',
    },
    {
      suffix: 'B',
      name: 'Vaso Extracción Fase II - Sector Sur',
      stockpileType: 'bench_extraction',
      material: 'Grava natural de río',
      densityTonM3: 1.8,
      baseElevationM: 564.2,
      costPerTonEur: 5.6,
      weight: 0.31,
      trendPerStep: 0,
      notes: 'Frente de avance activo con retroexcavadora de brazo largo',
    },
    {
      suffix: 'C',
      name: 'Acopio Temporal Todo-Uno Aluvial',
      stockpileType: 'stockpile',
      material: 'Todo-uno aluvial 0/80',
      densityTonM3: 1.76,
      baseElevationM: 571.0,
      costPerTonEur: 6.4,
      weight: 0.16,
      trendPerStep: 0,
      notes: 'Cordón de acopio intermedio previo a alimentación de tolva',
    },
    {
      suffix: 'D',
      name: 'Acopio Tierra Vegetal Restauración',
      stockpileType: 'fill_dump',
      material: 'Tierra vegetal',
      densityTonM3: 1.45,
      baseElevationM: 573.5,
      costPerTonEur: 2.8,
      weight: 0.11,
      trendPerStep: 0,
      notes: 'Cordón perimetral reservado para plan de restauración ambiental',
    },
  ],

  // Zone 6: Explotación Las Cumbres — Acopio Subbase Caliza Las Cumbres (4 acopios)
  6: [
    {
      suffix: 'A',
      name: 'Pila Subbase Caliza 0/40mm Norte',
      stockpileType: 'stockpile',
      material: 'Subbase 0/40',
      densityTonM3: 1.75,
      baseElevationM: 140.0,
      costPerTonEur: 7.2,
      weight: 0.36,
      trendPerStep: 0,
      notes: 'Acopio principal de subbase caliza compactable para obra civil',
    },
    {
      suffix: 'B',
      name: 'Pila Zahorra Natural 0/25mm',
      stockpileType: 'stockpile',
      material: 'Zahorra natural 0/25',
      densityTonM3: 1.7,
      baseElevationM: 139.5,
      costPerTonEur: 6.8,
      weight: 0.27,
      trendPerStep: 0,
      notes: 'Material de relleno estructural y caminos rurales',
    },
    {
      suffix: 'C',
      name: 'Pila Macadam 40/70mm Carreteras',
      stockpileType: 'stockpile',
      material: 'Macadam calizo 40/70',
      densityTonM3: 1.66,
      baseElevationM: 140.4,
      costPerTonEur: 11.4,
      weight: 0.21,
      trendPerStep: 0,
      notes: 'Árido grueso sin finos para capas drenantes y estabilización',
    },
    {
      suffix: 'D',
      name: 'Pila Arena Lavada 0/2mm Mortero',
      stockpileType: 'stockpile',
      material: 'Arena lavada 0/2',
      densityTonM3: 1.56,
      baseElevationM: 139.8,
      costPerTonEur: 12.1,
      weight: 0.16,
      trendPerStep: 0,
      notes: 'Arena fina clasificada para plantas de mortero seco',
    },
  ],

  // Zone 7: Cantera Sierra del Levante — Pila Acopio Dolomía Clasificada 0/20 (5 acopios)
  7: [
    {
      suffix: 'A',
      name: 'Acopio Dolomía 0/20mm Principal',
      stockpileType: 'stockpile',
      material: 'Dolomía triturada 0/20',
      densityTonM3: 1.74,
      baseElevationM: 245.0,
      costPerTonEur: 9.4,
      weight: 0.31,
      trendPerStep: 0,
      notes: 'Pila principal de dolomía triturada de alta resistencia al desgaste',
    },
    {
      suffix: 'B',
      name: 'Acopio Dolomía Gruesa 20/40mm',
      stockpileType: 'stockpile',
      material: 'Dolomía 20/40',
      densityTonM3: 1.72,
      baseElevationM: 245.6,
      costPerTonEur: 10.2,
      weight: 0.23,
      trendPerStep: 0,
      notes: 'Árido grueso dolomítico para escollera ligera y drenajes',
    },
    {
      suffix: 'C',
      name: 'Acopio Gravilla Dolomítica 6/12mm',
      stockpileType: 'stockpile',
      material: 'Gravilla dolomítica 6/12',
      densityTonM3: 1.69,
      baseElevationM: 244.8,
      costPerTonEur: 12.5,
      weight: 0.19,
      trendPerStep: 0,
      notes: 'Fracción clasificada para capas de rodadura asfáltica',
    },
    {
      suffix: 'D',
      name: 'Acopio Arena Dolomítica 0/4mm',
      stockpileType: 'stockpile',
      material: 'Arena dolomítica 0/4',
      densityTonM3: 1.61,
      baseElevationM: 244.5,
      costPerTonEur: 10.9,
      weight: 0.15,
      trendPerStep: 0,
      notes: 'Arena de trituración fina para mezclas bituminosas',
    },
    {
      suffix: 'E',
      name: 'Acopio Zahorra Dolomítica ZA 0/32',
      stockpileType: 'stockpile',
      material: 'Zahorra dolomítica 0/32',
      densityTonM3: 1.76,
      baseElevationM: 245.2,
      costPerTonEur: 7.9,
      weight: 0.12,
      trendPerStep: 0,
      notes: 'Zahorra artificial dolomítica lista para carga en bañera',
    },
  ],
};

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function buildInitialData(): { surveys: Survey[]; stockpiles: Stockpile[] } {
  const stockpiles: Stockpile[] = [];
  // Keep ID 20 reserved for survey 18's primary stockpile (ACO-18-01) so existing photo attachment stays linked
  const RESERVED_PHOTO_STOCKPILE_ID = 20;
  let nextId = 1;
  const allocateId = (): number => {
    if (nextId === RESERVED_PHOTO_STOCKPILE_ID) {
      nextId += 1;
    }
    return nextId++;
  };

  // Track chronological flight index per zone so stockpiles show realistic evolution across flights
  const zoneFlightIndex = new Map<number, number>();

  const surveys: Survey[] = RAW_INITIAL_SURVEYS.map((s) => {
    const stepIdx = zoneFlightIndex.get(s.zoneId) ?? 0;
    zoneFlightIndex.set(s.zoneId, stepIdx + 1);

    const templates = ZONE_STOCKPILE_TEMPLATES[s.zoneId];
    const surveyStockpiles: Stockpile[] = [];

    if (templates && templates.length > 0) {
      // Compute adjusted weights for this survey step so individual piles grow/shrink realistically
      const adjustedWeights = templates.map((tpl, idx) => {
        const wave = Math.sin((stepIdx + 1) * 1.15 + idx * 1.7) * 0.04;
        return Math.max(0.06, tpl.weight * (1 + tpl.trendPerStep * stepIdx + wave));
      });
      const weightSum = adjustedWeights.reduce((acc, w) => acc + w, 0);

      const basePrimaryTotal = Math.max(Math.abs(s.fillVolumeM3), Math.abs(s.cutVolumeM3));
      const baseMinorTotal = Math.min(Math.abs(s.fillVolumeM3), Math.abs(s.cutVolumeM3));

      templates.forEach((tpl, idx) => {
        const share = adjustedWeights[idx] / weightSum;
        const isExtraction = tpl.stockpileType === 'bench_extraction';

        let fillVolumeM3: number;
        let cutVolumeM3: number;

        if (isExtraction) {
          cutVolumeM3 = Math.max(120, Math.round((basePrimaryTotal * share) / 10) * 10);
          fillVolumeM3 = Math.max(15, Math.round((baseMinorTotal * share) / 5) * 5);
        } else if (s.zoneId === 5) {
          // Mixed zone: temporary stockpile & topsoil berm next to the extraction basin
          fillVolumeM3 = Math.max(450, Math.round((basePrimaryTotal * share * 0.45) / 10) * 10);
          cutVolumeM3 = Math.max(10, Math.round((fillVolumeM3 * 0.015) / 5) * 5);
        } else {
          fillVolumeM3 = Math.max(250, Math.round((basePrimaryTotal * share) / 10) * 10);
          cutVolumeM3 = Math.max(10, Math.round((baseMinorTotal * share) / 5) * 5);
        }

        const netVolumeM3 = round1(fillVolumeM3 - cutVolumeM3);
        const tonnageEst = round1(Math.abs(netVolumeM3) * tpl.densityTonM3);

        const isReservedPhotoTarget = s.id === 18 && idx === 0;
        const id = isReservedPhotoTarget ? RESERVED_PHOTO_STOCKPILE_ID : allocateId();
        const code = isReservedPhotoTarget
          ? 'ACO-18-01'
          : `ACO-${s.flightCode.replace(/[^A-Z0-9]/gi, '').slice(0, 6).toUpperCase()}-${tpl.suffix}`;

        const stockpile: Stockpile = {
          id,
          surveyId: s.id,
          zoneId: s.zoneId,
          name: tpl.name,
          code,
          stockpileType: tpl.stockpileType,
          material: tpl.material,
          densityTonM3: tpl.densityTonM3,
          baseElevationM: tpl.baseElevationM,
          areaM2: estimateStockpileAreaM2(fillVolumeM3, cutVolumeM3),
          cutVolumeM3,
          fillVolumeM3,
          netVolumeM3,
          tonnageEst,
          costPerTonEur: tpl.costPerTonEur,
          notes: tpl.notes,
        };

        surveyStockpiles.push(stockpile);
        stockpiles.push(stockpile);
      });
    }

    if (surveyStockpiles.length === 0) {
      return { ...s };
    }

    const totalFill = round1(surveyStockpiles.reduce((acc, st) => acc + st.fillVolumeM3, 0));
    const totalCut = round1(surveyStockpiles.reduce((acc, st) => acc + st.cutVolumeM3, 0));
    const totalNet = round1(totalFill - totalCut);
    const totalTonnage = round1(surveyStockpiles.reduce((acc, st) => acc + st.tonnageEst, 0));

    return {
      ...s,
      fillVolumeM3: totalFill,
      cutVolumeM3: totalCut,
      netVolumeM3: totalNet,
      tonnageEst: totalTonnage,
    };
  });

  return { surveys, stockpiles };
}

const INITIAL_DATA = buildInitialData();

export const INITIAL_SURVEYS: Survey[] = INITIAL_DATA.surveys;
export const INITIAL_STOCKPILES: Stockpile[] = INITIAL_DATA.stockpiles;
