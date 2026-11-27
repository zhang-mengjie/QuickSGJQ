export type RankKey =
  | 'flag'
  | 'commander'
  | 'general'
  | 'division'
  | 'brigade'
  | 'regiment'
  | 'battalion'
  | 'company'
  | 'platoon'
  | 'engineer'
  | 'mine'
  | 'bomb';

export type NodeType = 'station' | 'camp' | 'hq';

export interface RankInfo {
  name: string;
  short: string;
  power: number;
  value: number;
}

export interface SideInfo {
  name: string;
  short: string;
  color: number[];
  ally: number;
}

export interface DifficultyInfo {
  name: string;
  desc: string;
  noise: number;
  randomRate: number;
}

export interface Point {
  x: number;
  y: number;
}

export interface EdgeRef {
  to: string;
}

export interface NodeData extends Point {
  id: string;
  type: NodeType;
  depth: number;
  side: number;
  rails: EdgeRef[];
  roads: EdgeRef[];
}

export interface PieceData {
  id: string;
  side: number;
  rank: RankKey;
  name: string;
  short: string;
  power: number;
  value: number;
  nodeId: string | null;
  alive: boolean;
  revealed: boolean;
  locked: boolean;
  kills: number;
}

export interface SideData {
  id: number;
  name: string;
  ally: number;
  nodes: string[];
  pieceIds: string[];
  hqNodeId: string;
  hqNodes: string[];
}

export interface LogEntry {
  text: string;
  color: number[];
}

export interface ResultData {
  win: boolean | null;
  reason: string;
}

export interface GameState {
  nodes: { [id: string]: NodeData };
  sides: SideData[];
  pieces: { [id: string]: PieceData };
  occupant: { [nodeId: string]: string };
  turn: number;
  phase: string;
  moveCount: number;
  lastCaptureMove: number;
  skips: number[];
  captures: number[];
  logs: LogEntry[];
  result: ResultData | null;
  difficulty: number;
  timeLeft: number;
}

export interface Move {
  to: string;
  capture: boolean;
  path?: string[];
}

export interface AIMove extends Move {
  piece: PieceData;
}

export interface Layout {
  [nodeId: string]: RankKey;
}

export const BOARD_MAX = 12;
export const CENTER = 6;

export const RANK_LIST: RankKey[] = [
  'flag', 'commander', 'general', 'division', 'division',
  'brigade', 'brigade', 'regiment', 'battalion', 'company', 'company',
  'platoon', 'platoon', 'engineer', 'engineer', 'mine', 'mine', 'bomb'
];

export const RANK: { [key: string]: RankInfo } = {
  flag: { name: '军旗', short: '旗', power: -10, value: 1000 },
  commander: { name: '司令', short: '司令', power: 9, value: 90 },
  general: { name: '军长', short: '军长', power: 8, value: 70 },
  division: { name: '师长', short: '师长', power: 7, value: 50 },
  brigade: { name: '旅长', short: '旅长', power: 6, value: 36 },
  regiment: { name: '团长', short: '团长', power: 5, value: 28 },
  battalion: { name: '营长', short: '营长', power: 4, value: 22 },
  company: { name: '连长', short: '连长', power: 3, value: 16 },
  platoon: { name: '排长', short: '排长', power: 2, value: 12 },
  engineer: { name: '工兵', short: '工兵', power: 1, value: 18 },
  mine: { name: '地雷', short: '地雷', power: 0, value: 30 },
  bomb: { name: '炸弹', short: '炸弹', power: -2, value: 45 }
};

export const SIDE_INFO: SideInfo[] = [
  { name: '红方', short: '红', color: [236, 84, 78], ally: 2 },
  { name: '蓝方', short: '蓝', color: [72, 148, 236], ally: 3 },
  { name: '绿方', short: '绿', color: [78, 194, 130], ally: 0 },
  { name: '黄方', short: '黄', color: [242, 190, 72], ally: 1 }
];

export const DIFFICULTY: DifficultyInfo[] = [
  { name: '新兵', desc: '随机性强，适合熟悉规则', noise: 14, randomRate: 0.3 },
  { name: '老兵', desc: '会护旗、会换子、会推进', noise: 5, randomRate: 0.04 },
  { name: '司令', desc: '记牌推理、残局抢旗、协同支援', noise: 1.5, randomRate: 0 }
];

export function makeColor(r: number, g: number, b: number, a: number = 255): cc.Color {
  return new cc.Color(r, g, b, a);
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function lerpColor(c1: cc.Color, c2: cc.Color, t: number): cc.Color {
  return makeColor(
    Math.round(lerp(c1.r, c2.r, t)),
    Math.round(lerp(c1.g, c2.g, t)),
    Math.round(lerp(c1.b, c2.b, t)),
    255
  );
}

export function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

export function rotatePoint(p: Point, quarter: number): Point {
  let x = p.x;
  let y = p.y;
  for (let i = 0; i < quarter; i++) {
    const nx = BOARD_MAX - y;
    const ny = x;
    x = nx;
    y = ny;
  }
  return { x: x, y: y };
}

export function nodeKey(x: number, y: number): string {
  return 'n_' + x + '_' + y;
}

export function isFriendly(a: number, b: number): boolean {
  if (a === b) return true;
  return SIDE_INFO[a].ally === b;
}

export function gridDistance(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
