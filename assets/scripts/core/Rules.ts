/**
 * 规则与 AI 模块：合法性判定、战斗结算、AI 评分与选步。
 *
 * 所有函数均为纯逻辑，不依赖渲染层；`getLegalMoves` 同时处理公路、
 * 铁路直行、工兵飞行与行营安全岛规则。
 */
import {
  AIMove, DIFFICULTY, GameState, Move, PieceData, RankKey,
  RANK, RANK_LIST, SIDE_INFO, gridDistance, isFriendly
} from './Model';

/** 战斗双方的最小信息（用于 AI 模拟）。 */
export interface CombatActor {
  rank: RankKey;
  power: number;
  value: number;
}

/** 战斗结果：双方阵亡标记与是否夺旗。 */
export interface CombatResult {
  attackerDies: boolean;
  defenderDies: boolean;
  flagCaptured: boolean;
}

/** 读取节点上的存活棋子；顺带清理失效占位。 */
export function occupantPiece(state: GameState, nodeId: string): PieceData | null {
  const pid = state.occupant[nodeId];
  if (!pid) return null;
  const piece = state.pieces[pid];
  if (!piece || !piece.alive || piece.nodeId !== nodeId) {
    delete state.occupant[nodeId];
    return null;
  }
  return piece;
}

/**
 * 计算棋子全部合法走法。
 *
 * - 公路：仅相邻一步；
 * - 铁路：非工兵直行不可拐直角弯，工兵可任意转弯；
 * - 行营：有棋子占据时不可进入；
 * - 友军节点不可进入。
 */
export function getLegalMoves(state: GameState, piece: PieceData, debug?: boolean): Move[] {
  const moves: Move[] = [];
  if (!piece || !piece.alive || piece.rank === 'flag' || piece.rank === 'mine' || piece.locked || !piece.nodeId) {
    return moves;
  }
  const start = state.nodes[piece.nodeId];
  const bestPaths: { [id: string]: string[] } = {};

  const pos = (id: string): string => {
    const node = state.nodes[id];
    return node ? id + '(' + node.x + ',' + node.y + ')' : id;
  };
  const occupantDesc = (occupant: PieceData | null): string => {
    if (!occupant) return '空位';
    return SIDE_INFO[occupant.side].short + '·' + RANK[occupant.rank].name +
      (isFriendly(piece.side, occupant.side) ? '(己方)' : '(敌方)');
  };
  const trace = debug ? (msg: string): void => { console.log('[寻路] ' + msg); } : (msg: string): void => {};

  if (debug) {
    console.log('[寻路] ===== 开始检测 ' + SIDE_INFO[piece.side].short + '·' + RANK[piece.rank].name +
      ' 起点 ' + pos(piece.nodeId) + ' =====');
  }

  /** 尝试在 toId 停靠：校验占位与行营规则，并记录最短路径。 */
  function tryStop(toId: string, path: string[]): void {
    const node = state.nodes[toId];
    const occupant = occupantPiece(state, toId);
    if (occupant && isFriendly(piece.side, occupant.side)) {
      trace('  停靠 ' + pos(toId) + ' 被' + occupantDesc(occupant) + '阻挡，不可进入');
      return;
    }
    if (occupant && node.type === 'camp') {
      trace('  停靠 ' + pos(toId) + ' 行营内有' + occupantDesc(occupant) + '，不可进入');
      return;
    }
    const existing = bestPaths[toId];
    if (existing && existing.length <= path.length) {
      trace('  停靠 ' + pos(toId) + ' 已有更短路径（' + existing.length + ' 步），跳过本次 ' + path.length + ' 步路径');
      return;
    }
    bestPaths[toId] = path.slice();
    const found = moves.filter(m => m.to === toId)[0];
    if (found) found.path = path.slice();
    else moves.push({ to: toId, capture: !!occupant, path: path.slice() });
    trace('  停靠 ' + pos(toId) + ' 可通过' + (occupant ? '，可攻击' : '（空位）') + '，路径 ' + path.length + ' 步');
  }

  const adjacentSides = (a: number, b: number): boolean =>
    a >= 0 && b >= 0 && ((a + 1) % 4 === b || (b + 1) % 4 === a);

  for (let i = 0; i < start.roads.length; i++) tryStop(start.roads[i].to, [start.roads[i].to]);

  interface StraightState {
    id: string;
    path: string[];
    dir: { x: number; y: number } | null;
    locked: boolean;
    enteredForeign: boolean;
  }
  interface EngineerState {
    id: string;
    path: string[];
    lockDir: { x: number; y: number } | null;
    incomingDir: { x: number; y: number } | null;
    enteredForeign: boolean;
  }
  const dirKey = (d: { x: number; y: number } | null): string => d ? d.x + ',' + d.y : '-';

  function stepOf(fromId: string, toId: string) {
    const from = state.nodes[fromId];
    const to = state.nodes[toId];
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const sx = dx > 0 ? 1 : (dx < 0 ? -1 : 0);
    const sy = dy > 0 ? 1 : (dy < 0 ? -1 : 0);
    return { from: from, to: to, sx: sx, sy: sy, diagonal: sx !== 0 && sy !== 0 };
  }

  /** 非工兵铁路 BFS：方向锁定，仅角部斜线例外。 */
  function bfsStraight(): void {
    const queue: StraightState[] = [];
    for (let i = 0; i < start.rails.length; i++) {
      queue.push({
        id: start.rails[i].to,
        path: [start.rails[i].to],
        dir: null,
        locked: false,
        enteredForeign: false
      });
    }
    const stateSeen: { [key: string]: boolean } = {};
    while (queue.length) {
      const cur = queue.shift() as StraightState;
      const key = 'S|' + cur.id + '|' + dirKey(cur.dir) + '|' + (cur.locked ? 1 : 0) + '|' + (cur.enteredForeign ? 1 : 0);
      if (stateSeen[key]) continue;
      stateSeen[key] = true;

      const toId = cur.id;
      const fromId = cur.path.length > 1 ? cur.path[cur.path.length - 2] : (piece.nodeId as string);
      const step = stepOf(fromId, toId);
      const to = step.to;
      const from = step.from;
      const sx = step.sx;
      const sy = step.sy;
      const diagonal = step.diagonal;
      const dir = cur.dir;
      if (dir && !diagonal && (sx !== dir.x || sy !== dir.y)) {
        trace('  铁路直行 ' + pos(fromId) + ' -> ' + pos(toId) + ' 由方向(' + dir.x + ',' + dir.y + ')转为(' + sx + ',' + sy +
          ')，非阵营角部斜线不可拐弯，停止');
        continue;
      }
      if (diagonal) {
        if (cur.enteredForeign) {
          trace('  阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) +
            ' 本次行棋已进入其他阵营，不可再从角部斜穿，停止');
          continue;
        }
        if (!adjacentSides(from.side, to.side)) {
          trace('  阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) + ' 非相邻阵营，不可斜穿，停止');
          continue;
        }
        const horizontalFrom = from.side === 0 || from.side === 2;
        const approachOk = from.side !== piece.side || !dir
          ? true
          : (horizontalFrom ? dir.x === 0 : dir.y === 0);
        if (!approachOk) {
          trace('  阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) +
            ' 必须从本方边列方向到达角点，当前进入方向不符，停止');
          continue;
        }
        trace('  阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) +
          ' 相邻阵营边列对接，不算拐弯；之后沿邻方该列继续前进');
      }
      const nextDir = diagonal
        ? ((to.side === 0 || to.side === 2) ? { x: 0, y: sy } : { x: sx, y: 0 })
        : (dir || { x: sx, y: sy });
      const nextLocked = cur.locked || diagonal;
      const nextEnteredForeign = cur.enteredForeign || (to.side >= 0 && to.side !== piece.side);
      const occupant = occupantPiece(state, toId);
      if (occupant) {
        const attackable = !isFriendly(piece.side, occupant.side) && to.type !== 'camp';
        trace('  铁路直行 ' + pos(toId) + ' 遇到' + occupantDesc(occupant) +
          (to.type === 'camp' ? '（行营）' : '') + '，' + (attackable ? '可攻击并停止' : '不可通过并停止'));
        if (attackable) tryStop(toId, cur.path);
        continue;
      }
      trace('  铁路直行 ' + pos(toId) + ' 空位，可继续' + (nextLocked ? '（转角后锁定沿邻方边列方向，不可转向）' : '直行'));
      tryStop(toId, cur.path);
      for (let i = 0; i < to.rails.length; i++) {
        const next = state.nodes[to.rails[i].to];
        const ndx = next.x - to.x;
        const ndy = next.y - to.y;
        const nsx = ndx > 0 ? 1 : (ndx < 0 ? -1 : 0);
        const nsy = ndy > 0 ? 1 : (ndy < 0 ? -1 : 0);
        const nextDiagonal = nsx !== 0 && nsy !== 0;
        if (!nextLocked && (nextDiagonal || nextDir === null)) {
          queue.push({ id: next.id, path: cur.path.concat([next.id]), dir: nextDir, locked: nextLocked, enteredForeign: nextEnteredForeign });
        } else if (!nextDiagonal && nsx === nextDir.x && nsy === nextDir.y) {
          queue.push({ id: next.id, path: cur.path.concat([next.id]), dir: nextDir, locked: nextLocked, enteredForeign: nextEnteredForeign });
        } else {
          trace('  铁路直行 ' + pos(toId) + ' -> ' + pos(next.id) + ' 转角后只能沿邻方边列方向前进，不可转向或再次斜穿，跳过');
        }
      }
    }
  }

  /** 工兵铁路 BFS：允许任意转弯（角部斜穿后仍沿邻方边列直行）。 */
  function bfsEngineer(): void {
    const queue: EngineerState[] = [];
    for (let i = 0; i < start.rails.length; i++) {
      queue.push({
        id: start.rails[i].to,
        path: [start.rails[i].to],
        lockDir: null,
        incomingDir: null,
        enteredForeign: false
      });
    }
    const stateSeen: { [key: string]: boolean } = {};
    while (queue.length) {
      const cur = queue.shift() as EngineerState;
      const key = 'E|' + cur.id + '|' + dirKey(cur.lockDir) + '|' + dirKey(cur.incomingDir) + '|' + (cur.enteredForeign ? 1 : 0);
      if (stateSeen[key]) continue;
      stateSeen[key] = true;

      const toId = cur.id;
      const fromId = cur.path.length > 1 ? cur.path[cur.path.length - 2] : (piece.nodeId as string);
      const from = fromId ? state.nodes[fromId] : null;
      const step = from ? stepOf(fromId, toId) : null;
      const sx = step ? step.sx : 0;
      const sy = step ? step.sy : 0;
      const diagonal = !!step && step.diagonal;
      const to = state.nodes[toId];
      if (diagonal) {
        if (cur.enteredForeign) {
          trace('  工兵阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) +
            ' 本次行棋已进入其他阵营，不可再从角部斜穿，停止');
          continue;
        }
        if (from && !adjacentSides(from.side, to.side)) {
          trace('  工兵阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) + ' 非相邻阵营，不可斜穿，停止');
          continue;
        }
        const horizontalFrom = from && (from.side === 0 || from.side === 2);
        const approachOk = !from || from.side !== piece.side || !cur.incomingDir
          ? true
          : (horizontalFrom ? cur.incomingDir.x === 0 : cur.incomingDir.y === 0);
        if (!approachOk) {
          trace('  工兵阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) +
            ' 必须从本方边列方向到达角点，当前进入方向不符，停止');
          continue;
        }
        trace('  工兵阵营角部斜线 ' + pos(fromId) + ' -> ' + pos(toId) +
          ' 相邻阵营边列对接，之后沿邻方该列继续前进');
      }
      const nextLock = diagonal
        ? ((to.side === 0 || to.side === 2) ? { x: 0, y: sy } : { x: sx, y: 0 })
        : cur.lockDir;
      const nextIncoming = { x: sx, y: sy };
      const nextEnteredForeign = cur.enteredForeign || (to.side >= 0 && to.side !== piece.side);
      const occupant = occupantPiece(state, toId);
      if (occupant) {
        const attackable = !isFriendly(piece.side, occupant.side) && to.type !== 'camp';
        trace('  工兵铁路 ' + pos(toId) + ' 遇到' + occupantDesc(occupant) +
          (to.type === 'camp' ? '（行营）' : '') + '，' + (attackable ? '可攻击并停止' : '不可通过并停止'));
        if (attackable) tryStop(toId, cur.path);
        continue;
      }
      trace('  工兵铁路 ' + pos(toId) + ' 空位，可继续' + (nextLock ? '（转角后锁定沿邻方边列方向，不可转向）' : '（工兵可转弯）'));
      tryStop(toId, cur.path);
      for (let i = 0; i < to.rails.length; i++) {
        const next = state.nodes[to.rails[i].to];
        const ndx = next.x - to.x;
        const ndy = next.y - to.y;
        const nsx = ndx > 0 ? 1 : (ndx < 0 ? -1 : 0);
        const nsy = ndy > 0 ? 1 : (ndy < 0 ? -1 : 0);
        const nextDiagonal = nsx !== 0 && nsy !== 0;
        if (nextLock && (nextDiagonal || nsx !== nextLock.x || nsy !== nextLock.y)) {
          trace('  工兵铁路 ' + pos(toId) + ' -> ' + pos(next.id) + ' 转角后只能沿邻方边列方向前进，不可转向，跳过');
          continue;
        }
        queue.push({
          id: next.id,
          path: cur.path.concat([next.id]),
          lockDir: nextLock,
          incomingDir: nextIncoming,
          enteredForeign: nextEnteredForeign
        });
      }
    }
  }

  if (piece.rank === 'engineer') bfsEngineer();
  else bfsStraight();
  if (debug) {
    const list = moves.map(m => pos(m.to) + (m.capture ? '(吃)' : '')).join(' ');
    console.log('[寻路] 检测完成，共 ' + moves.length + ' 个可走点：' + (list || '无'));
  }
  return moves;
}

/** 枚举某方所有合法走法，供 AI 评分。 */
export function allMoves(state: GameState, side: number): AIMove[] {
  const result: AIMove[] = [];
  const ids = state.sides[side].pieceIds;
  for (let i = 0; i < ids.length; i++) {
    const piece = state.pieces[ids[i]];
    if (!piece.alive) continue;
    const moves = getLegalMoves(state, piece);
    for (let j = 0; j < moves.length; j++) {
      result.push({ piece: piece, to: moves[j].to, capture: moves[j].capture, path: moves[j].path });
    }
  }
  return result;
}

/** 构建敌方未知棋子池：已阵亡/已翻开的兵种从池中排除，避免 AI 透视。 */
export function unknownPool(state: GameState, side: number, viewerSide: number): RankKey[] {
  const pool: RankKey[] = [];
  const ids = state.sides[side].pieceIds;
  for (let i = 0; i < RANK_LIST.length; i++) {
    const rank = RANK_LIST[i];
    let known = false;
    for (let j = 0; j < ids.length; j++) {
      const piece = state.pieces[ids[j]];
      if (piece.rank !== rank) continue;
      if (!piece.alive || piece.revealed || piece.side === viewerSide) {
        known = true;
        break;
      }
    }
    if (!known) pool.push(rank);
  }
  if (!pool.length) pool.push('company');
  return pool;
}

/** 判定一次战斗的双方存亡：炸弹同归于尽、工兵排雷、大小吃子、同级互灭。 */
export function combatResult(attacker: CombatActor, defender: CombatActor, flagCaptured: boolean): CombatResult {
  const result: CombatResult = {
    attackerDies: false,
    defenderDies: false,
    flagCaptured: flagCaptured
  };
  if (attacker.rank === 'bomb' || defender.rank === 'bomb') {
    result.attackerDies = true;
    result.defenderDies = true;
    return result;
  }
  if (flagCaptured) {
    result.defenderDies = true;
    return result;
  }
  if (attacker.rank === 'engineer' && defender.rank === 'mine') {
    result.defenderDies = true;
    return result;
  }
  if (defender.rank === 'mine') {
    result.attackerDies = true;
    return result;
  }
  if (attacker.power > defender.power) result.defenderDies = true;
  else if (attacker.power < defender.power) result.attackerDies = true;
  else {
    result.attackerDies = true;
    result.defenderDies = true;
  }
  return result;
}

/** 基于未知棋子池估算攻击收益的期望值。 */
function expectedCombatScore(state: GameState, attacker: PieceData, defender: PieceData): number {
  if (defender.rank === 'flag') return 400;
  if (isFriendly(attacker.side, defender.side)) return -999;
  const pool = defender.revealed ? [defender.rank] : unknownPool(state, defender.side, attacker.side);
  let total = 0;
  for (let i = 0; i < pool.length; i++) {
    const rank = pool[i];
    const info = RANK[rank];
    const fake: CombatActor = { rank: rank, power: info.power, value: info.value };
    const result = combatResult(attacker, fake, false);
    if (result.defenderDies && !result.attackerDies) total += fake.value + attacker.value * 0.35;
    else if (result.attackerDies && result.defenderDies) total += fake.value * 0.45 - attacker.value * 0.55;
    else if (result.attackerDies) total -= attacker.value * (attacker.value < fake.value ? 1.1 : 0.65);
    else total += 2;
  }
  return total / pool.length;
}

/** 寻找距己方最近敌对大本营，用于推进评分。 */
function nearestEnemyHq(state: GameState, side: number) {
  let best = state.nodes[state.sides[(side + 1) % 4].hqNodeId];
  let bestDist = 999;
  const firstPieceId = state.sides[side].pieceIds[0];
  const reference = state.nodes[firstPieceId ? state.pieces[firstPieceId].nodeId as string : state.sides[side].hqNodeId];
  for (let s = 0; s < 4; s++) {
    if (isFriendly(side, s)) continue;
    const hq = state.nodes[state.sides[s].hqNodeId];
    const dist = gridDistance(reference, hq);
    if (dist < bestDist) {
      bestDist = dist;
      best = hq;
    }
  }
  return best;
}

/** 走法评分：吃子收益、推进距离、控盘、护旗与被吃风险。 */
export function scoreMove(state: GameState, move: AIMove, difficulty: number): number {
  const piece = move.piece;
  const target = state.nodes[move.to];
  const defender = occupantPiece(state, move.to);
  const cfg = DIFFICULTY[difficulty] || DIFFICULTY[1];
  let score = Math.random() * cfg.noise;

  if (defender && !isFriendly(piece.side, defender.side)) {
    score += expectedCombatScore(state, piece, defender);
    if (defender.rank === 'flag') score += 500;
  }

  const enemyHq = nearestEnemyHq(state, piece.side);
  const pieceNode = state.nodes[piece.nodeId as string];
  score += (gridDistance(pieceNode, enemyHq) - gridDistance(target, enemyHq)) * (difficulty === 0 ? 1 : 3.2);

  if (target.x >= 4 && target.x <= 10 && target.y >= 3 && target.y <= 11) score += 1.2;
  if (target.type === 'hq' && target.side === piece.side) score -= 12;

  const myHq = state.nodes[state.sides[piece.side].hqNodeId];
  if (difficulty > 0 && gridDistance(target, myHq) > 5 && gridDistance(pieceNode, myHq) <= 2) score -= 4;

  if (difficulty === 2) {
    let risk = 0;
    for (let s = 0; s < 4; s++) {
      if (isFriendly(piece.side, s)) continue;
      const ids = state.sides[s].pieceIds;
      for (let i = 0; i < ids.length; i++) {
        const enemy = state.pieces[ids[i]];
        if (!enemy.alive || !enemy.revealed) continue;
        const moves = getLegalMoves(state, enemy);
        for (let j = 0; j < moves.length; j++) {
          if (moves[j].to === move.to && enemy.power > piece.power && piece.rank !== 'bomb') risk += 8;
        }
      }
    }
    score -= risk;
  }
  return score;
}

/** 按难度选择走法：简单档按比例随机，其余取评分最优。 */
export function aiChooseMove(state: GameState, side: number, difficulty: number): AIMove | null {
  const moves = allMoves(state, side);
  if (!moves.length) return null;
  const cfg = DIFFICULTY[difficulty] || DIFFICULTY[1];
  if (Math.random() < cfg.randomRate) return moves[Math.floor(Math.random() * moves.length)];
  let best: AIMove | null = null;
  let bestScore = -Infinity;
  for (let i = 0; i < moves.length; i++) {
    const score = scoreMove(state, moves[i], difficulty);
    if (score > bestScore) {
      bestScore = score;
      best = moves[i];
    }
  }
  return best;
}

/** 判断某方是否还有可行动棋子（军旗、地雷、锁定子除外）。 */
export function hasMovable(state: GameState, side: number): boolean {
  const ids = state.sides[side].pieceIds;
  for (let i = 0; i < ids.length; i++) {
    const piece = state.pieces[ids[i]];
    if (!piece.alive || piece.rank === 'flag' || piece.rank === 'mine' || piece.locked) continue;
    if (getLegalMoves(state, piece).length > 0) return true;
  }
  return false;
}
