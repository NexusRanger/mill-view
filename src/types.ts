export type Season = 'spring' | 'summer' | 'autumn' | 'winter';

export type WeatherCondition =
  | 'clear'
  | 'partly_cloudy'
  | 'overcast'
  | 'fog'
  | 'rain'
  | 'heavy_rain'
  | 'snow'
  | 'storm';

export interface WeatherState {
  condition: WeatherCondition;
  cloudCover: number; // 0..1
  windSpeedKmh: number;
  precipIntensity: number; // 0..1
  isSnow: boolean;
  isSunny?: boolean;
  fogBoost: number; // 0..1
  tempC?: number;
  outlook?: string;
  label: string;
  isLiveNow: boolean;
}

export interface Metadata {
  name: string;
  postcode: string;
  widthM: number;
  depthM: number;
  gridCols: number;
  gridRows: number;
  baseDatumM: number;
  minRelY: number;
  maxRelY: number;
  originE: number;
  originN: number;
  anchorLat: number;
  anchorLon: number;
  aerialSize: [number, number];
  counts: {
    buildings: number;
    trees: number;
    bushes?: number;
    grass?: number;
    streams: number;
    walls: number;
    hedges: number;
    pois: number;
  };
  attribution: string;
}

export interface WingData {
  cx: number;
  cz: number;
  length: number;
  width: number;
  angle: number;
  baseY: number;
  eaveH: number;
  ridgeH: number;
  storeys: number;
}

export type BuildingRole =
  | 'mill_main'
  | 'mill_georgian'
  | 'historic_house'
  | 'cottage'
  | 'house'
  | 'outbuilding';

export interface BuildingData {
  id: number;
  name: string;
  role: BuildingRole;
  footprint: [number, number][];
  groundMin: number;
  groundMedian: number;
  groundMax: number;
  eaveH: number;
  ridgeH: number;
  storeys: number;
  wings: WingData[];
}

export interface Point3D {
  x: number;
  y: number;
  z: number;
}

export interface GardenData {
  id: number;
  kind: 'garden' | 'flowerbed' | 'grass';
  points: [number, number, number][];
}

export interface TennisCourtData {
  cx: number;
  cz: number;
  length: number;
  width: number;
  angle: number;
  y: number;
}

export type TreeZone = 'waterside' | 'garden' | 'woodland';
export type TreeSpecies = 'oak' | 'birch' | 'willow' | 'conifer';
export type BushKind = 'garden' | 'hedge' | 'flowering' | 'waterside';

export interface TreeData {
  x: number;
  y: number;
  z: number;
  height: number;
  radius: number;
  zone: TreeZone;
  species: TreeSpecies;
}

export interface BushData {
  x: number;
  y: number;
  z: number;
  height: number;
  radius: number;
  kind: BushKind;
}

export interface PoiData {
  id: string;
  title: string;
  subtitle: string;
  description: string;
  x: number;
  y: number;
  z: number;
  camOffset: [number, number, number];
}

export interface SiteData {
  buildings: BuildingData[];
  pond: {
    waterY: number;
    polygon: [number, number][];
  };
  streams: Point3D[][];
  sluiceGates: { x: number; z: number }[];
  gardens: GardenData[];
  tennisCourt: TennisCourtData | null;
  walls: Point3D[][];
  hedges: Point3D[][];
  mainRoad: [number, number][];
  trees: TreeData[];
  bushes: BushData[];
  grass: [number, number, number, number][];
  pois: PoiData[];
  waterwheel: Point3D;
}

export interface CameraPreset {
  id: string;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}
