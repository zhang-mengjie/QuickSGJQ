/**
 * 游戏数据模型：定义棋子、棋盘节点、对局状态与静态配置。
 *
 * 本文件只描述数据结构和通用工具函数，不包含任何规则判定或渲染逻辑。
 */

/** 兵种键：军旗、九级军衔、工兵、地雷、炸弹。 */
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

/** 棋盘点位类型：兵站 / 行营 / 大本营。 */
export type NodeType = 'station' | 'camp' | 'hq';

/** 兵种静态属性：显示名、简称、战力、评分价值。 */
export interface RankInfo {
  name: string;
  short: string;
  power: number;
  value: number;
}

/** 阵营静态信息：名称、简称、颜色、盟友阵营编号。 */
export interface SideInfo {
  name: string;
  short: string;
  color: number[];
  ally: number;
}

/** AI 难度配置：评分噪声与随机走子概率。 */
export interface DifficultyInfo {
  name: string;
  desc: string;
  noise: number;
  randomRate: number;
}

/** 平面坐标。 */
export interface Point {
  x: number;
  y: number;
}

/** 边引用：只记录目标节点 id，边类型由所在数组决定。 */
export interface EdgeRef {
  to: string;
}

/** 棋盘节点：坐标、类型、所属方、铁路/公路邻接表。 */
export interface NodeData extends Point {
  id: string;
  type: NodeType;
  depth: number;
  side: number;
  rails: EdgeRef[];
  roads: EdgeRef[];
}

/** 棋子运行时数据：位置、兵种、阵营、显隐与阵亡状态。 */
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

/** 阵营运行时数据：节点列表、棋子列表、大本营信息。 */
export interface SideData {
  id: number;
  name: string;
  ally: number;
  nodes: string[];
  pieceIds: string[];
  hqNodeId: string;
  hqNodes: string[];
}

/** 战斗日志条目。 */
export interface LogEntry {
  text: string;
  color: number[];
}

/** 对局结果：win 为 null 表示和棋。 */
export interface ResultData {
  win: boolean | null;
  reason: string;
}

/** 完整对局状态：棋盘、棋子、回合、时限与结果。 */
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

/** 一步走法：目标点、是否吃子、铁路路径。 */
export interface Move {
  to: string;
  capture: boolean;
  path?: string[];
}

/** AI 候选走法：附带执行棋子。 */
export interface AIMove extends Move {
  piece: PieceData;
}

/** 布阵方案：节点 id 到兵种的映射。 */
export interface Layout {
  [nodeId: string]: RankKey;
}

/** 棋盘坐标上界（0..12）。 */
export const BOARD_MAX = 12;
/** 棋盘中心坐标，用于坐标转本地像素。 */
export const CENTER = 6;

/** 单方完整兵种表：18 枚棋子（排长 1、连长 1、炸弹 3）。 */
export const RANK_LIST: RankKey[] = [
  'flag', 'commander', 'general', 'division', 'division',
  'brigade', 'brigade', 'regiment', 'battalion', 'company',
  'platoon', 'engineer', 'engineer', 'mine', 'mine', 'bomb', 'bomb', 'bomb'
];

/** 兵种属性表：战力链 9→1，军旗/地雷/炸弹为特殊值。 */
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

/** 四方阵营信息：红↔绿、蓝↔黄结盟。 */
export const SIDE_INFO: SideInfo[] = [
  { name: '红方', short: '红', color: [236, 84, 78], ally: 2 },
  { name: '蓝方', short: '蓝', color: [72, 148, 236], ally: 3 },
  { name: '绿方', short: '绿', color: [78, 194, 130], ally: 0 },
  { name: '黄方', short: '黄', color: [242, 190, 72], ally: 1 }
];

/** AI 三档难度参数。 */
export const DIFFICULTY: DifficultyInfo[] = [
  { name: '新兵', desc: '随机性强，适合熟悉规则', noise: 14, randomRate: 0.3 },
  { name: '老兵', desc: '会护旗、会换子、会推进', noise: 5, randomRate: 0.04 },
  { name: '司令', desc: '记牌推理、残局抢旗、协同支援', noise: 1.5, randomRate: 0 }
];

/** 构造 cc.Color，默认不透明。 */
export function makeColor(r: number, g: number, b: number, a: number = 255): cc.Color {
  return new cc.Color(r, g, b, a);
}

/** 线性插值。 */
export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

/** 颜色线性插值（用于渐变背景）。 */
export function lerpColor(c1: cc.Color, c2: cc.Color, t: number): cc.Color {
  return makeColor(
    Math.round(lerp(c1.r, c2.r, t)),
    Math.round(lerp(c1.g, c2.g, t)),
    Math.round(lerp(c1.b, c2.b, t)),
    255
  );
}

/** 原地洗牌（Fisher-Yates）。 */
export function shuffle<T>(arr: T[]): T[] {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return arr;
}

/** 将点位绕棋盘中心旋转 quarter 个 90 度，用于生成四方对称棋盘。 */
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

/** 由坐标生成节点唯一 id。 */
export function nodeKey(x: number, y: number): string {
  return 'n_' + x + '_' + y;
}

/** 判断两方是否同阵营或盟友。 */
export function isFriendly(a: number, b: number): boolean {
  if (a === b) return true;
  return SIDE_INFO[a].ally === b;
}

/** 曼哈顿距离，用于推进/护旗评分。 */
export function gridDistance(a: Point, b: Point): number {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}
