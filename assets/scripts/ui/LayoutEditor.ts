/**
 * 布阵与地图编辑的持久化模块。
 *
 * 负责：地图边表(公路/铁路)的本地存取、布阵方案的校验与保存。
 * 不直接依赖 GameView，存储通过 `KeyValueStorage` 注入，便于测试。
 */
import { GameState, Layout, RankKey } from '../core/Model';

/** 本地存储最小接口，浏览器/小游戏的 localStorage 均满足。 */
export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/** 地图边表存储键。 */
export const MAP_KEY = 'junqi_blitz_map';
/** 玩家布阵存储键。 */
export const LAYOUT_KEY = 'junqi_blitz_layout';

/** 清空棋盘所有节点的公路与铁路连接。 */
export function clearAllEdges(state: GameState): void {
  for (const key in state.nodes) {
    state.nodes[key].rails = [];
    state.nodes[key].roads = [];
  }
}

/** 设置或删除一条边：none 表示删除，road/rail 表示覆盖写入。 */
export function setMapEdge(state: GameState, a: string, b: string, type: 'none' | 'road' | 'rail'): void {
  if (!state.nodes[a] || !state.nodes[b]) return;
  const nodes = [state.nodes[a], state.nodes[b]];
  for (let i = 0; i < nodes.length; i++) {
    nodes[i].rails = nodes[i].rails.filter(e => e.to !== (i === 0 ? b : a));
    nodes[i].roads = nodes[i].roads.filter(e => e.to !== (i === 0 ? b : a));
  }
  if (type === 'none') return;
  state.nodes[a][type === 'rail' ? 'rails' : 'roads'].push({ to: b });
  state.nodes[b][type === 'rail' ? 'rails' : 'roads'].push({ to: a });
}

/** 从本地存储读取自定义地图边表；非法配置直接忽略。 */
export function applySavedMap(state: GameState, storage: KeyValueStorage): void {
  try {
    const raw = storage.getItem(MAP_KEY);
    if (!raw) return;
    const config = JSON.parse(raw);
    if (!config || !config.edges) return;
    clearAllEdges(state);
    for (let i = 0; i < config.edges.length; i++) {
      const edge = config.edges[i];
      if (edge && edge.a && edge.b && (edge.type === 'road' || edge.type === 'rail')) {
        setMapEdge(state, edge.a, edge.b, edge.type);
      }
    }
  } catch (e) {
    // 存储不可用或内容损坏时保留默认地图。
  }
}

/** 把当前棋盘的边表写入本地存储（去重后保存）。 */
export function saveCurrentMap(state: GameState, storage: KeyValueStorage): void {
  const edges: Array<{ a: string; b: string; type: string }> = [];
  const seen: { [key: string]: boolean } = {};
  for (const key in state.nodes) {
    const node = state.nodes[key];
    const groups = [
      { list: node.rails, type: 'rail' },
      { list: node.roads, type: 'road' }
    ];
    for (let g = 0; g < groups.length; g++) {
      for (let i = 0; i < groups[g].list.length; i++) {
        const other = groups[g].list[i].to;
        const id = key < other ? key + '|' + other : other + '|' + key;
        if (seen[id]) continue;
        seen[id] = true;
        edges.push({ a: key, b: other, type: groups[g].type });
      }
    }
  }
  try {
    storage.setItem(MAP_KEY, JSON.stringify({ edges: edges }));
  } catch (e) {
    // 忽略存储失败。
  }
}

/** 删除本地自定义地图，恢复默认边表。 */
export function resetMap(storage: KeyValueStorage): void {
  try {
    storage.removeItem(MAP_KEY);
  } catch (e) {
    // 忽略存储失败。
  }
}

/** 在地图编辑模式下循环切换边的状态：无 -> 公路 -> 铁路 -> 无。 */
export function cycleMapEdge(state: GameState, a: string, b: string): void {
  if (a === b) return;
  const node = state.nodes[a];
  if (!node || !state.nodes[b]) return;
  const current = node.rails.some(e => e.to === b)
    ? 'rail'
    : (node.roads.some(e => e.to === b) ? 'road' : 'none');
  const next = current === 'none' ? 'road' : (current === 'road' ? 'rail' : 'none');
  setMapEdge(state, a, b, next);
}

/** 保存玩家布阵。 */
export function saveLayout(layout: Layout | null, storage: KeyValueStorage): void {
  try {
    storage.setItem(LAYOUT_KEY, JSON.stringify(layout));
  } catch (e) {
    // 忽略存储失败。
  }
}

/**
 * 读取并校验布阵存档。
 * 校验项：点位属于本方且不是行营、兵种合法、且各兵种数量与当前 RANK_LIST 完全一致。
 * 防止旧版本存档（例如排长/炸弹数量变化前）生成错误棋子。
 */
export function validateSavedLayout(raw: string | null, base: GameState, rankList: RankKey[]): Layout | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Layout;
    const expected: { [rank: string]: number } = {};
    const actual: { [rank: string]: number } = {};
    for (let i = 0; i < rankList.length; i++) {
      expected[rankList[i]] = (expected[rankList[i]] || 0) + 1;
      actual[rankList[i]] = 0;
    }
    let valid = !!parsed && Object.keys(parsed).length === rankList.length;
    if (valid) {
      for (const key in parsed) {
        const rank = parsed[key];
        const node = base.nodes[key];
        if (!rank || actual[rank] === undefined || !node || node.side !== 0 || node.type === 'camp') {
          valid = false;
          break;
        }
        actual[rank]++;
      }
    }
    if (valid) {
      for (const rank in expected) {
        if (actual[rank] !== expected[rank]) {
          valid = false;
          break;
        }
      }
    }
    return valid ? parsed : null;
  } catch (e) {
    return null;
  }
}
