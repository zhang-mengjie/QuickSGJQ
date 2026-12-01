/**
 * 棋盘与布阵模块：生成四方棋盘、预设阵型与棋子实例。
 *
 * 棋盘用 Node-Edge 图结构表示；`DEFAULT_MAP_EDGES` 会覆盖自动生成的边，
 * 从而得到最终的公路/铁路连接关系。
 */
import {
  GameState, Layout, NodeData, PieceData, RankKey, SideData,
  RANK, RANK_LIST, SIDE_INFO, gridDistance, nodeKey, rotatePoint, shuffle
} from './Model';
import { DEFAULT_MAP_EDGES } from './DefaultMap';

/** 棋盘模板节点（单方 4 行 × 5 列）。 */
interface TemplateNode {
  x: number;
  y: number;
  type: NodeData['type'];
  depth: number;
}

/** 生成不含棋子的空棋盘：四方各 20 点 + 中央 9 个中立点。 */
export function makeBoardOnly(): GameState {
  const state: GameState = {
    nodes: {},
    sides: [],
    pieces: {},
    occupant: {},
    turn: 0,
    phase: 'battle',
    moveCount: 0,
    lastCaptureMove: 0,
    skips: [0, 0, 0, 0],
    captures: [0, 0, 0, 0],
    logs: [],
    result: null,
    difficulty: 1,
    timeLeft: 10
  };

  for (let s = 0; s < 4; s++) {
    const side: SideData = {
      id: s,
      name: SIDE_INFO[s].name,
      ally: SIDE_INFO[s].ally,
      nodes: [],
      pieceIds: [],
      hqNodeId: '',
      hqNodes: []
    };
    state.sides.push(side);
  }

  // 国际标准军棋单方 6 行 x 5 列，保留第 1、4、5、6 行（去掉第 2、3 行），共 20 个点位。
  // depth: 0 = 原第 1 行（大本营行），1 = 原第 4 行，2 = 原第 5 行，3 = 原第 6 行（前线）。
  const template: TemplateNode[] = [
    { x: 4, y: 0, type: 'station', depth: 0 },
    { x: 5, y: 0, type: 'hq', depth: 0 },
    { x: 6, y: 0, type: 'station', depth: 0 },
    { x: 7, y: 0, type: 'hq', depth: 0 },
    { x: 8, y: 0, type: 'station', depth: 0 },

    { x: 4, y: 1, type: 'station', depth: 1 },
    { x: 5, y: 1, type: 'station', depth: 1 },
    { x: 6, y: 1, type: 'station', depth: 1 },
    { x: 7, y: 1, type: 'station', depth: 1 },
    { x: 8, y: 1, type: 'station', depth: 1 },

    { x: 4, y: 2, type: 'station', depth: 2 },
    { x: 5, y: 2, type: 'camp', depth: 2 },
    { x: 6, y: 2, type: 'station', depth: 2 },
    { x: 7, y: 2, type: 'camp', depth: 2 },
    { x: 8, y: 2, type: 'station', depth: 2 },

    { x: 4, y: 3, type: 'station', depth: 3 },
    { x: 5, y: 3, type: 'station', depth: 3 },
    { x: 6, y: 3, type: 'station', depth: 3 },
    { x: 7, y: 3, type: 'station', depth: 3 },
    { x: 8, y: 3, type: 'station', depth: 3 }
  ];

  for (let side = 0; side < 4; side++) {
    for (let t = 0; t < template.length; t++) {
      const rp = rotatePoint(template[t], side);
      const key = nodeKey(rp.x, rp.y);
      const node: NodeData = {
        id: key,
        x: rp.x,
        y: rp.y,
        type: template[t].type,
        depth: template[t].depth,
        side: side,
        rails: [],
        roads: []
      };
      state.nodes[key] = node;
      state.sides[side].nodes.push(key);
      if (node.type === 'hq') {
        state.sides[side].hqNodes.push(key);
        if (!state.sides[side].hqNodeId) state.sides[side].hqNodeId = key;
      }
    }
  }

  function addEdge(aKey: string, bKey: string, type: 'rail' | 'road'): void {
    const a = state.nodes[aKey];
    const b = state.nodes[bKey];
    if (!a || !b) return;
    const list = type === 'rail' ? a.rails : a.roads;
    const other = type === 'rail' ? b.rails : b.roads;
    for (let i = 0; i < list.length; i++) {
      if (list[i].to === bKey) return;
    }
    list.push({ to: bKey });
    other.push({ to: aKey });
  }

  for (let sd = 0; sd < 4; sd++) {
    const coords = state.sides[sd].nodes.map(id => state.nodes[id]);
    const horizontal = sd === 0 || sd === 2;

    for (let depth = 0; depth <= 3; depth++) {
      const row = coords
        .filter(n => n.depth === depth)
        .sort((a, b) => (horizontal ? a.x - b.x : a.y - b.y));
      for (let i = 0; i < row.length - 1; i++) {
        addEdge(row[i].id, row[i + 1].id, 'rail');
      }
    }

    const find = (value: number, depth: number): string | null => {
      for (let i = 0; i < coords.length; i++) {
        const axis = horizontal ? coords[i].x : coords[i].y;
        if (coords[i].depth === depth && axis === value) return coords[i].id;
      }
      return null;
    };

    for (let c = 4; c <= 8; c++) {
      const row0 = find(c, 0);
      const row1 = find(c, 1);
      const row2 = find(c, 2);
      const row3 = find(c, 3);
      const type = (c === 4 || c === 8) ? 'rail' : 'road';
      if (row0 && row1) addEdge(row0, row1, type);
      if (row1 && row2) addEdge(row1, row2, type);
      if (row2 && row3) addEdge(row2, row3, type);
    }

    const campLinks = [
      [5, 2, 4, 1], [5, 2, 6, 1],
      [7, 2, 6, 1], [7, 2, 8, 1],
      [5, 2, 4, 3], [5, 2, 6, 3],
      [7, 2, 6, 3], [7, 2, 8, 3]
    ];
    for (let i = 0; i < campLinks.length; i++) {
      const link = campLinks[i];
      const from = find(link[0], link[1]);
      const to = find(link[2], link[3]);
      if (from && to) addEdge(from, to, 'road');
    }
  }

  const centralAxis = [4, 6, 8];
  for (let iy = 0; iy < centralAxis.length; iy++) {
    for (let ix = 0; ix < centralAxis.length; ix++) {
      const x = centralAxis[ix];
      const y = centralAxis[iy];
      const key = nodeKey(x, y);
      state.nodes[key] = {
        id: key,
        x: x,
        y: y,
        type: 'station',
        depth: 0,
        side: -1,
        rails: [],
        roads: []
      };
    }
  }

  for (let i = 0; i < centralAxis.length; i++) {
    const v = centralAxis[i];
    addEdge(nodeKey(v, 3), nodeKey(v, 4), 'rail');
    addEdge(nodeKey(v, 8), nodeKey(v, 9), 'rail');
    addEdge(nodeKey(3, v), nodeKey(4, v), 'rail');
    addEdge(nodeKey(8, v), nodeKey(9, v), 'rail');
  }

  for (let row = 0; row < centralAxis.length; row++) {
    const y = centralAxis[row];
    for (let col = 0; col < centralAxis.length - 1; col++) {
      addEdge(nodeKey(centralAxis[col], y), nodeKey(centralAxis[col + 1], y), 'rail');
    }
  }
  for (let col = 0; col < centralAxis.length; col++) {
    const x = centralAxis[col];
    for (let row = 0; row < centralAxis.length - 1; row++) {
      addEdge(nodeKey(x, centralAxis[row]), nodeKey(x, centralAxis[row + 1]), 'rail');
    }
  }

  for (const key in state.nodes) {
    state.nodes[key].rails = [];
    state.nodes[key].roads = [];
  }
  for (let i = 0; i < DEFAULT_MAP_EDGES.length; i++) {
    const edge = DEFAULT_MAP_EDGES[i];
    if (!state.nodes[edge.a] || !state.nodes[edge.b]) continue;
    const list = edge.type === 'rail' ? state.nodes[edge.a].rails : state.nodes[edge.a].roads;
    const other = edge.type === 'rail' ? state.nodes[edge.b].rails : state.nodes[edge.b].roads;
    list.push({ to: edge.b });
    other.push({ to: edge.a });
  }

  return state;
}

/** 按风格生成合法布阵：军旗在大本营、地雷后两行、炸弹后三行、行营为空。 */
export function generateLayout(state: GameState, side: number, style: string): Layout {
  const layout: Layout = {};
  const nodes = state.sides[side].nodes.map(id => state.nodes[id]).filter(n => n.type !== 'camp');
  const hq = state.nodes[state.sides[side].hqNodeId];
  const rest = nodes.filter(n => n.id !== hq.id);
  layout[hq.id] = 'flag';

  const pool = RANK_LIST.slice(1);
  function takeRank(name: RankKey): RankKey {
    const index = pool.indexOf(name);
    if (index >= 0) pool.splice(index, 1);
    return name;
  }

  function takeNode(filter: (n: NodeData) => boolean, preferNear: boolean): NodeData {
    let candidates = rest.filter(filter);
    if (!candidates.length) candidates = rest.slice();
    if (preferNear) {
      candidates.sort((a, b) => gridDistance(a, hq) - gridDistance(b, hq));
    } else {
      shuffle(candidates);
    }
    const picked = candidates[0];
    const index = rest.indexOf(picked);
    if (index >= 0) rest.splice(index, 1);
    return picked;
  }

  for (let i = 0; i < 2; i++) {
    const mineNode = takeNode(n => n.depth <= 1, style === 'defense');
    layout[mineNode.id] = takeRank('mine');
  }

  for (let i = 0; i < 3; i++) {
    const bombNode = takeNode(n => n.depth <= 2, false);
    layout[bombNode.id] = takeRank('bomb');
  }

  let bigNodes: NodeData[];
  if (style === 'defense') {
    bigNodes = [takeNode(n => n.depth <= 1, true), takeNode(n => n.depth <= 1, true)];
  } else if (style === 'attack') {
    bigNodes = [takeNode(n => n.depth === 2, false), takeNode(n => n.depth === 2, false)];
  } else {
    bigNodes = [takeNode(() => true, false), takeNode(() => true, false)];
  }
  layout[bigNodes[0].id] = takeRank('commander');
  layout[bigNodes[1].id] = takeRank('general');

  shuffle(pool);
  shuffle(rest);
  for (let i = 0; i < rest.length; i++) {
    if (pool.length) layout[rest[i].id] = pool[i % pool.length];
  }
  return layout;
}

/** 生成固定默认阵型（玩家首次进入布阵时使用）。 */
export function generateDefaultLayout(state: GameState, side: number): Layout {
  const layout: Layout = {};
  const coords = state.sides[side].nodes.map(id => state.nodes[id]);
  const horizontal = side === 0 || side === 2;

  const find = (col: number, depth: number): string | null => {
    for (let i = 0; i < coords.length; i++) {
      const axis = horizontal ? coords[i].x : coords[i].y;
      if (coords[i].depth === depth && axis === col) return coords[i].id;
    }
    return null;
  };

  const assign = (col: number, depth: number, rank: RankKey): void => {
    const id = find(col, depth);
    if (id) layout[id] = rank;
  };

  const hqs = state.sides[side].hqNodes;
  if (hqs[0]) layout[hqs[0]] = 'flag';
  if (hqs[1]) layout[hqs[1]] = 'mine';

  assign(4, 0, 'regiment');
  assign(6, 0, 'mine');
  assign(8, 0, 'battalion');

  assign(4, 2, 'commander');
  assign(6, 2, 'general');
  assign(8, 2, 'bomb');

  assign(4, 1, 'engineer');
  assign(5, 1, 'platoon');
  assign(6, 1, 'bomb');
  assign(7, 1, 'engineer');
  assign(8, 1, 'bomb');

  assign(4, 3, 'division');
  assign(5, 3, 'brigade');
  assign(6, 3, 'brigade');
  assign(7, 3, 'division');
  assign(8, 3, 'company');

  return layout;
}

/** 根据四方布阵创建棋子实例；大本营内棋子初始即锁定。 */
export function populatePieces(state: GameState, layouts: Layout[]): void {
  const counters = [0, 0, 0, 0];
  for (let side = 0; side < 4; side++) {
    const layout = layouts[side];
    for (const nodeId in layout) {
      if (!Object.prototype.hasOwnProperty.call(layout, nodeId)) continue;
      const rank = layout[nodeId];
      const info = RANK[rank];
      const id = 'p' + side + '_' + counters[side]++;
      const node = state.nodes[nodeId];
      const piece: PieceData = {
        id: id,
        side: side,
        rank: rank,
        name: info.name,
        short: info.short,
        power: info.power,
        value: info.value,
        nodeId: nodeId,
        alive: true,
        revealed: false,
        locked: !!node && node.type === 'hq',
        kills: 0
      };
      state.pieces[id] = piece;
      state.occupant[nodeId] = id;
      state.sides[side].pieceIds.push(id);
    }
  }
}

/** 创建完整对局状态：玩家使用自定义布阵，其余三方由 AI 生成。 */
export function createFullState(playerLayout: Layout, difficulty: number): GameState {
  const state = makeBoardOnly();
  const layouts: Layout[] = [
    playerLayout,
    generateLayout(state, 1, 'attack'),
    generateLayout(state, 2, 'defense'),
    generateLayout(state, 3, 'random')
  ];
  populatePieces(state, layouts);
  state.difficulty = difficulty;
  state.phase = 'battle';
  return state;
}
