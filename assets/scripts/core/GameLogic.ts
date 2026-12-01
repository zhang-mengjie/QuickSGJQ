/**
 * 纯游戏逻辑模块：不依赖 Cocos 渲染对象，只操作 `GameState`。
 *
 * 从原 GameView 中抽离军旗查询、战斗结算、胜负判定、回合轮转等逻辑，
 * 便于单独测试，也让 GameView 只负责生命周期、输入与调度。
 */
import { GameState, PieceData, ResultData, SIDE_INFO } from './Model';
import { combatResult, hasMovable } from './Rules';

/** 查找某方军旗棋子（无论是否存活）。 */
export function findFlag(state: GameState, side: number): PieceData | null {
  const ids = state.sides[side].pieceIds;
  for (let i = 0; i < ids.length; i++) {
    const piece = state.pieces[ids[i]];
    if (piece && piece.rank === 'flag') return piece;
  }
  return null;
}

/**
 * 判断敌方军旗是否已经暴露。
 * 规则：仅蓝方(1)/黄方(3)在己方司令阵亡后翻旗给玩家看。
 */
export function isFlagExposed(state: GameState, side: number): boolean {
  if (side !== 1 && side !== 3) return false;
  const flag = findFlag(state, side);
  return !!flag && flag.alive && flag.revealed;
}

/** 军旗被夺后，把该方所有棋子从棋盘上移除。 */
export function removeSidePieces(state: GameState, side: number): void {
  const ids = state.sides[side].pieceIds;
  for (let i = 0; i < ids.length; i++) {
    const piece = state.pieces[ids[i]];
    if (!piece) continue;
    if (piece.nodeId) delete state.occupant[piece.nodeId];
    piece.alive = false;
    piece.nodeId = null;
    piece.locked = false;
  }
}

/** 一次战斗结算的结果摘要，供 UI 播放音效/特效/日志使用。 */
export interface CombatOutcome {
  attackerDies: boolean;
  defenderDies: boolean;
  flagCaptured: boolean;
  fallenCommanderSide: number | null;
}

/**
 * 执行战斗并把结果写回状态。
 *
 * 负责：大小吃子、炸弹同归于尽、工兵排雷、夺旗后全军撤离、
 * 司令阵亡后翻开军旗，以及吃子计数。
 */
export function resolveCombat(
  state: GameState,
  attacker: PieceData,
  defender: PieceData,
  targetNodeId: string,
  isFlag: boolean
): CombatOutcome {
  const result = combatResult(attacker, defender, isFlag);
  const outcome: CombatOutcome = {
    attackerDies: result.attackerDies,
    defenderDies: result.defenderDies,
    flagCaptured: result.flagCaptured,
    fallenCommanderSide: null
  };

  // 司令阵亡时翻开该方军旗（公开信息），供渲染层显示。
  const fallen = result.defenderDies && defender.rank === 'commander'
    ? defender.side
    : (result.attackerDies && attacker.rank === 'commander' ? attacker.side : null);
  if (fallen !== null) {
    const flag = findFlag(state, fallen);
    if (flag) flag.revealed = true;
    outcome.fallenCommanderSide = fallen;
  }

  if (result.attackerDies) {
    attacker.alive = false;
    attacker.nodeId = null;
  }
  if (result.defenderDies) {
    defender.alive = false;
    defender.nodeId = null;
    delete state.occupant[targetNodeId];
    if (!result.attackerDies) {
      attacker.kills++;
      state.captures[attacker.side]++;
    } else {
      state.captures[defender.side]++;
    }
  }
  if (isFlag && result.defenderDies) {
    removeSidePieces(state, defender.side);
  }
  return outcome;
}

/**
 * 胜负判定：同盟两家军旗都被夺才判负。
 * 返回 `null` 表示对局继续；调用方负责把结果写入 `state.result`。
 */
export function checkResult(state: GameState): ResultData | null {
  if (state.result) return null;
  const flagAlive = (side: number): boolean => {
    const flag = findFlag(state, side);
    return !!flag && flag.alive;
  };
  const alliance0Lost = !flagAlive(0) && !flagAlive(2);
  const alliance1Lost = !flagAlive(1) && !flagAlive(3);
  if (alliance0Lost && alliance1Lost) {
    return { win: null, reason: '双方军旗均被夺取，判和' };
  }
  if (alliance0Lost) {
    return { win: false, reason: '蓝黄联军夺取全部军旗，获得胜利' };
  }
  if (alliance1Lost) {
    return { win: true, reason: '红绿联军夺取全部军旗，获得胜利' };
  }
  return null;
}

/** 从指定阵营之后寻找下一个仍有军旗且可行动的一方；找不到返回 -1。 */
export function nextActiveSide(state: GameState, from: number): number {
  for (let step = 1; step <= 4; step++) {
    const side = (from + step) % 4;
    const flag = findFlag(state, side);
    if (flag && flag.alive && hasMovable(state, side)) return side;
  }
  return -1;
}

/** 统计当前存活棋子总数，用于残局加速判定。 */
export function totalAlive(state: GameState): number {
  let count = 0;
  for (const id in state.pieces) {
    if (state.pieces[id].alive) count++;
  }
  return count;
}

/** 取阵营显示名，供日志拼接使用。 */
export function sideName(side: number): string {
  return SIDE_INFO[side].name;
}
