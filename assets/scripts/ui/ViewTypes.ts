/**
 * 视图层公共类型定义。
 *
 * 这些类型只在渲染与输入层使用，不包含任何游戏规则；
 * 游戏规则相关数据统一定义在 `core/Model.ts`。
 */
import { GameState, Layout, RankKey } from '../core/Model';

/** 界面状态机：菜单 / 布阵 / 对局 / 结算 / 地图编辑。 */
export type ViewPhase = 'menu' | 'setup' | 'battle' | 'result' | 'mapedit';

/** 二维坐标（本地坐标系，单位为设计像素）。 */
export interface Point {
  x: number;
  y: number;
}

/** 按钮命中区域与点击回调。 */
export interface ButtonHit {
  x: number;
  y: number;
  w: number;
  h: number;
  cb: () => void;
}

/** 棋盘点位命中区域。 */
export interface NodeHit {
  x: number;
  y: number;
  r: number;
  id: string;
}

/** 布阵棋子托盘命中区域（预留：当前版本使用点击交换而非拖拽托盘）。 */
export interface TrayHit {
  x: number;
  y: number;
  w: number;
  h: number;
  rank: RankKey;
  count: number;
}

/** 移动/吃子特效数据。 */
export interface EffectData {
  x: number;
  y: number;
  toX?: number;
  toY?: number;
  path?: string[];
  t: number;
  dur: number;
  color: number[];
  move?: boolean;
  big?: boolean;
}

/** 棋子沿路径移动的补间动画。 */
export interface PieceAnim {
  points: Point[];
  t: number;
  dur: number;
}

/** 按钮绘制选项。 */
export interface ButtonOptions {
  color?: number[];
  textColor?: cc.Color;
  size?: number;
  radius?: number;
  alpha?: number;
}

/** 结算面板统计数据。 */
export interface ResultStats {
  captures: number;
  allyCaptures: number;
  moves: number;
}

/** 布阵阶段拖拽状态（当前版本仅保留类型，拖拽交互尚未启用）。 */
export interface DragState {
  rank: RankKey;
  x: number;
  y: number;
  startX: number;
  startY: number;
}

/**
 * 渲染器需要读取的视图状态。
 * GameView 每帧组装该对象传给 `GameRenderer.render()`。
 */
export interface RenderContext {
  phase: ViewPhase;
  state: GameState | null;
  difficulty: number;
  selectedPieceId: string | null;
  legalTargets: string[];
  selectedRank: RankKey | null;
  drag: DragState | null;
  playerLayout: Layout | null;
  resultStats: ResultStats | null;
  mapEditNodeId: string | null;
  showEnemyRanks: boolean;
  effects: EffectData[];
  piecePos: { [id: string]: Point };
  pieceAnims: { [id: string]: PieceAnim };
  pointer: cc.Vec2;
  actions: RenderActions;
}

/**
 * 渲染器触发的交互回调。
 * 由 GameView 注入具体实现，避免渲染层直接依赖控制器。
 */
export interface RenderActions {
  enterMenu(): void;
  setDifficulty(difficulty: number): void;
  startSetup(difficulty: number): void;
  enterMapEdit(): void;
  applyFormation(style: string): void;
  loadSavedLayout(): void;
  resetDefaultLayout(): void;
  beginBattle(): void;
  surrender(): void;
  addHint(): void;
  toggleOpenHand(): void;
  saveMap(): void;
  resetMap(): void;
  cycleMapEdge(a: string, b: string): void;
  setMapEditNode(id: string | null): void;
}
