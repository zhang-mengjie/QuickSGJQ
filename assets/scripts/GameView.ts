/**
 * 游戏主控制器（Cocos Creator 组件）。
 *
 * 职责：
 *  - 组件生命周期与每帧调度；
 *  - 触摸输入与界面状态机（menu/setup/battle/result/mapedit）；
 *  - 回合流转、AI 调度、走子动画与音效触发。
 *
 * 绘制、纯规则、地图/布阵持久化已分别拆分到：
 *  - `ui/GameRenderer.ts`
 *  - `core/GameLogic.ts`
 *  - `ui/LayoutEditor.ts`
 */
import {
  AIMove, DIFFICULTY, GameState, Layout, Move, PieceData, RankKey,
  RANK_LIST, SIDE_INFO, isFriendly
} from './core/Model';
import { createFullState, generateDefaultLayout, generateLayout, makeBoardOnly } from './core/Board';
import { aiChooseMove, getLegalMoves } from './core/Rules';
import * as GameLogic from './core/GameLogic';
import * as LayoutEditor from './ui/LayoutEditor';
import { GameRenderer } from './ui/GameRenderer';
import { DragState, EffectData, PieceAnim, Point, RenderContext, ResultStats, ViewPhase } from './ui/ViewTypes';
import Sound from './core/Sound';

const { ccclass, property } = cc._decorator;

/** 游戏主视图：只做调度与输入，不直接绘制棋盘。 */
@ccclass
export default class GameView extends cc.Component {
  @property
  designWidth: number = 1280;

  @property
  designHeight: number = 720;

  private g: cc.Graphics = null;
  private renderer: GameRenderer = null as any;

  private effects: EffectData[] = [];
  private piecePos: { [id: string]: Point } = {};
  private pieceAnims: { [id: string]: PieceAnim } = {};
  private moveAnimating = false;

  private phase: ViewPhase = 'menu';
  private difficulty = 1;
  private showEnemyRanks = false;
  private selectedPieceId: string | null = null;
  private legalTargets: string[] = [];
  private legalMoves: Move[] = [];
  private selectedRank: RankKey | null = null;
  private drag: DragState | null = null;
  private pointer: cc.Vec2 = cc.v2(0, 0);
  private state: GameState | null = null;
  private playerLayout: Layout | null = null;
  private resultStats: ResultStats | null = null;
  private mapEditNodeId: string | null = null;

  // ---------------------------------------------------------------------------
  // 生命周期
  // ---------------------------------------------------------------------------

  /** 初始化 Graphics 与渲染器，绑定触摸事件，读取上次布阵。 */
  onLoad(): void {
    this.g = this.node.addComponent(cc.Graphics);
    this.renderer = new GameRenderer(this.node, this.g);
    this.node.on(cc.Node.EventType.TOUCH_START, this.onTouchStart, this);
    this.node.on(cc.Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
    this.node.on(cc.Node.EventType.TOUCH_END, this.onTouchEnd, this);
    this.node.on(cc.Node.EventType.TOUCH_CANCEL, this.onTouchCancel, this);
    this.loadSavedLayout();
  }

  /** 启动后进入大厅。 */
  start(): void {
    this.enterMenu();
  }

  /** 每帧：推进动画 -> 倒计时 -> 渲染。 */
  update(dt: number): void {
    const ctx = this.buildContext();
    this.renderer.updateAnimations(dt, ctx);
    if (this.phase === 'battle' && this.state && !this.state.result && !this.moveAnimating) {
      this.state.timeLeft -= dt;
      if (this.state.timeLeft <= 0) this.onTimeout();
    }
    this.renderer.render(ctx);
  }

  /** 组装渲染上下文；回调在这里绑定到当前 GameView 实例。 */
  private buildContext(): RenderContext {
    const storage = cc.sys.localStorage;
    return {
      phase: this.phase,
      state: this.state,
      difficulty: this.difficulty,
      selectedPieceId: this.selectedPieceId,
      legalTargets: this.legalTargets,
      selectedRank: this.selectedRank,
      drag: this.drag,
      playerLayout: this.playerLayout,
      resultStats: this.resultStats,
      mapEditNodeId: this.mapEditNodeId,
      showEnemyRanks: this.showEnemyRanks,
      effects: this.effects,
      piecePos: this.piecePos,
      pieceAnims: this.pieceAnims,
      pointer: this.pointer,
      actions: {
        enterMenu: () => this.enterMenu(),
        setDifficulty: (d: number) => { this.difficulty = d; },
        startSetup: (d: number) => this.startSetup(d),
        enterMapEdit: () => this.enterMapEdit(),
        applyFormation: (style: string) => this.applyFormation(style),
        loadSavedLayout: () => {
          this.loadSavedLayout();
          if (!this.playerLayout) this.resetDefaultLayout();
          else this.syncLayoutToState();
        },
        resetDefaultLayout: () => this.resetDefaultLayout(),
        beginBattle: () => this.beginBattle(),
        surrender: () => this.finish(false, '你选择了投降'),
        addHint: () => this.addHint(),
        toggleOpenHand: () => { this.showEnemyRanks = !this.showEnemyRanks; },
        saveMap: () => { if (this.state) LayoutEditor.saveCurrentMap(this.state, storage); },
        resetMap: () => this.resetMap(),
        cycleMapEdge: (a: string, b: string) => { if (this.state) LayoutEditor.cycleMapEdge(this.state, a, b); },
        setMapEditNode: (id: string | null) => { this.mapEditNodeId = id; }
      }
    };
  }

  // ---------------------------------------------------------------------------
  // 布阵与地图持久化
  // ---------------------------------------------------------------------------

  /** 读取并校验上次布阵；兵种组成变化后的旧存档会被丢弃。 */
  private loadSavedLayout(): void {
    const raw = cc.sys.localStorage.getItem(LayoutEditor.LAYOUT_KEY);
    const parsed = LayoutEditor.validateSavedLayout(raw, makeBoardOnly(), RANK_LIST);
    if (parsed) this.playerLayout = parsed;
  }

  /** 保存当前布阵。 */
  private saveLayout(): void {
    LayoutEditor.saveLayout(this.playerLayout, cc.sys.localStorage);
  }

  /** 重置地图编辑状态并清除本地自定义地图。 */
  private resetMap(): void {
    LayoutEditor.resetMap(cc.sys.localStorage);
    this.state = makeBoardOnly();
    this.state.phase = 'mapedit';
    this.mapEditNodeId = null;
  }

  /** 玩法提示日志。 */
  private addHint(): void {
    this.addLog('提示：点击己方棋子查看绿色可走点，红色×为可攻击目标；工兵可在铁路任意转弯。', [255, 230, 150]);
  }

  // ---------------------------------------------------------------------------
  // 界面状态切换
  // ---------------------------------------------------------------------------

  /** 返回大厅并清理对局临时状态。 */
  private enterMenu(): void {
    this.phase = 'menu';
    this.state = null;
    this.selectedPieceId = null;
    this.legalTargets = [];
    this.legalMoves = [];
    this.pieceAnims = {};
    this.effects = [];
    this.moveAnimating = false;
  }

  /** 进入地图编辑界面。 */
  private enterMapEdit(): void {
    this.state = makeBoardOnly();
    this.state.phase = 'mapedit';
    this.phase = 'mapedit';
    this.mapEditNodeId = null;
    LayoutEditor.applySavedMap(this.state, cc.sys.localStorage);
  }

  /** 进入布阵阶段：初始化棋盘、生成默认布阵并同步到状态。 */
  private startSetup(difficulty: number): void {
    this.difficulty = difficulty;
    const base = makeBoardOnly();
    if (!this.playerLayout || Object.keys(this.playerLayout).length < RANK_LIST.length) {
      this.playerLayout = generateDefaultLayout(base, 0);
    }
    this.state = createFullState(this.playerLayout, difficulty);
    LayoutEditor.applySavedMap(this.state, cc.sys.localStorage);
    this.state.phase = 'setup';
    this.phase = 'setup';
    this.selectedRank = null;
    this.selectedPieceId = null;
    this.syncLayoutToState();
  }

  /**
   * 把 `playerLayout` 同步到当前状态的己方棋子。
   * 布阵阶段棋子按军衔分桶重新分配点位，保证棋子数量与兵种一致。
   */
  private syncLayoutToState(): void {
    const state = this.state;
    const layout = this.playerLayout;
    if (!state || !layout) return;
    for (const nid in state.occupant) {
      if (state.nodes[nid] && state.nodes[nid].side === 0 && state.occupant[nid]) {
        delete state.occupant[nid];
      }
    }
    const ids = state.sides[0].pieceIds.slice();
    const byRank: { [rank: string]: PieceData[] } = {};
    for (let i = 0; i < ids.length; i++) {
      const piece = state.pieces[ids[i]];
      if (!byRank[piece.rank]) byRank[piece.rank] = [];
      byRank[piece.rank].push(piece);
      piece.nodeId = null;
      piece.locked = false;
      piece.revealed = true;
    }
    for (const nodeId in layout) {
      if (!Object.prototype.hasOwnProperty.call(layout, nodeId)) continue;
      const rank = layout[nodeId];
      if (!rank || !state.nodes[nodeId]) continue;
      const bucket = byRank[rank];
      if (!bucket || !bucket.length) continue;
      const piece = bucket.shift();
      if (!piece) continue;
      piece.nodeId = nodeId;
      state.occupant[nodeId] = piece.id;
    }
  }

  /** 统计布阵中每个兵种的数量，用于托盘显示与落子校验。 */
  private trayCounts(): { [rank: string]: number } {
    const counts: { [rank: string]: number } = {};
    for (let i = 0; i < RANK_LIST.length; i++) counts[RANK_LIST[i]] = 0;
    if (!this.playerLayout) return counts;
    for (const nodeId in this.playerLayout) {
      if (Object.prototype.hasOwnProperty.call(this.playerLayout, nodeId)) {
        counts[this.playerLayout[nodeId]]++;
      }
    }
    return counts;
  }

  /** 布阵规则校验：军旗在大本营、地雷限后两行、炸弹限后三行、行营不可落子。 */
  private rankAllowedAt(rank: RankKey | undefined, node: cc.Node | any): boolean {
    if (!rank || !node) return true;
    if (rank === 'flag') return node.type === 'hq';
    if (rank === 'mine') return node.depth <= 1;
    if (rank === 'bomb') return node.depth <= 2;
    return true;
  }

  /** 把某兵种放到指定点位（预留接口：当前版本通过点击两子交换实现）。 */
  private placeRankAtNode(rank: RankKey, nodeId: string): boolean {
    const state = this.state;
    const layout = this.playerLayout;
    if (!state || !layout || this.phase !== 'setup') return false;
    const node = state.nodes[nodeId];
    if (!node || node.side !== 0 || node.type === 'camp') return false;
    if (!this.trayCounts()[rank]) return false;
    if (!this.rankAllowedAt(rank, node)) return false;
    const oldRank = layout[nodeId];
    let sourceId: string | null = null;
    for (const sid in layout) {
      if (layout[sid] === rank) {
        sourceId = sid;
        break;
      }
    }
    if (!sourceId) return false;
    if (!this.rankAllowedAt(oldRank, state.nodes[sourceId])) return false;
    layout[nodeId] = rank;
    layout[sourceId] = oldRank;
    if (!oldRank) delete layout[sourceId];
    if (node.type === 'hq' && rank !== 'flag') {
      let flagNode: string | null = null;
      for (const nid in layout) {
        if (layout[nid] === 'flag') {
          flagNode = nid;
          break;
        }
      }
      if (flagNode && flagNode !== nodeId) {
        if (!this.rankAllowedAt(rank, state.nodes[flagNode])) {
          layout[nodeId] = oldRank;
          if (oldRank) layout[sourceId] = rank;
          return false;
        }
        layout[flagNode] = rank;
        layout[nodeId] = 'flag';
      }
    }
    this.syncLayoutToState();
    this.saveLayout();
    return true;
  }

  /** 应用预设阵型（防守/进攻/随机）。 */
  private applyFormation(style: string): void {
    this.playerLayout = generateLayout(makeBoardOnly(), 0, style);
    this.syncLayoutToState();
    this.saveLayout();
  }

  /** 恢复默认阵型。 */
  private resetDefaultLayout(): void {
    this.playerLayout = generateDefaultLayout(makeBoardOnly(), 0);
    this.selectedRank = null;
    this.syncLayoutToState();
    this.saveLayout();
  }

  /** 从布阵进入对局，重建完整状态并启动回合调度。 */
  private beginBattle(): void {
    const layout = this.playerLayout;
    if (!layout) return;
    for (const key in layout) {
      if (!layout[key]) delete layout[key];
    }
    if (Object.keys(layout).length < RANK_LIST.length) return;
    const nextState = createFullState(layout, this.difficulty);
    this.state = nextState;
    LayoutEditor.applySavedMap(this.state, cc.sys.localStorage);
    nextState.logs = [];
    this.phase = 'battle';
    this.selectedPieceId = null;
    this.legalTargets = [];
    this.effects = [];
    this.piecePos = {};
    this.pieceAnims = {};
    this.legalMoves = [];
    this.moveAnimating = false;
    this.addLog('战斗开始！红军与绿方结盟，蓝黄联军迎战。', [255, 226, 156]);
    this.scheduleNextTurn();
  }

  // ---------------------------------------------------------------------------
  // 回合与战斗
  // ---------------------------------------------------------------------------

  /** 写入一条战斗日志（最多保留 6 条）。 */
  private addLog(text: string, rgb?: number[]): void {
    if (!this.state) return;
    this.state.logs.unshift({ text: text, color: rgb || [218, 231, 245] });
    if (this.state.logs.length > 6) this.state.logs.pop();
  }

  /** 设置下一回合的时限，并调度 AI 行动。 */
  private scheduleNextTurn(): void {
    if (this.phase !== 'battle' || !this.state || this.state.result) return;
    this.state.timeLeft = GameLogic.totalAlive(this.state) < 20 ? 5 : 10;
    const side = this.state.turn;
    if (side !== 0) {
      this.scheduleOnce(() => {
        if (this.phase === 'battle' && this.state && !this.state.result && this.state.turn === side) {
          this.doTurn(side, null);
        }
      }, 0.65);
    }
  }

  /** 超时：玩家随机走子，AI 用评分函数选步。 */
  private onTimeout(): void {
    if (!this.state || this.moveAnimating) return;
    const side = this.state.turn;
    const move = side === 0 ? null : aiChooseMove(this.state, side, this.state.difficulty);
    this.doTurn(side, move, true);
  }

  /** 一个回合结束后：判胜 -> 轮转 -> 40 步和棋 -> 调度下一回合。 */
  private finishTurn(side: number): void {
    this.moveAnimating = false;
    const state = this.state;
    if (!state || this.phase !== 'battle' || state.result || state.turn !== side) return;
    if (this.checkResult()) return;
    const next = GameLogic.nextActiveSide(state, side);
    if (next < 0) {
      this.finishDraw('全场无子可动，双方判和');
      return;
    }
    state.turn = next;
    this.selectedPieceId = null;
    this.legalTargets = [];
    this.legalMoves = [];
    if (state.moveCount - state.lastCaptureMove >= 40) {
      this.finishDraw('连续40步无吃子，自动判和');
      return;
    }
    this.scheduleNextTurn();
  }

  /** 执行一方回合：玩家/AI 未指定走法时随机选一个合法步。 */
  private doTurn(side: number, forcedMove: AIMove | null, timedOut?: boolean): void {
    const state = this.state;
    if (!state || this.phase !== 'battle' || state.result || state.turn !== side || this.moveAnimating) return;
    let move = forcedMove;
    if (!move) {
      const ownMoves: AIMove[] = [];
      const ids = state.sides[side].pieceIds;
      for (let i = 0; i < ids.length; i++) {
        const piece = state.pieces[ids[i]];
        if (!piece.alive) continue;
        const moves = getLegalMoves(state, piece);
        for (let j = 0; j < moves.length; j++) {
          ownMoves.push({ piece: piece, to: moves[j].to, capture: moves[j].capture, path: moves[j].path });
        }
      }
      if (ownMoves.length) move = ownMoves[Math.floor(Math.random() * ownMoves.length)];
    }
    if (!move) {
      state.skips[side]++;
      this.addLog(SIDE_INFO[side].name + (timedOut ? '超时，自动跳过' : '无子可动，跳过'), [255, 181, 92]);
      this.finishTurn(side);
    } else {
      this.moveAnimating = true;
      this.executeMove(move, timedOut, () => this.finishTurn(side));
    }
  }

  /** 播放移动动画，动画结束后结算战斗与胜负。 */
  private executeMove(move: AIMove, timedOut: boolean | undefined, onComplete: () => void): void {
    const state = this.state;
    if (!state) return;
    const attacker = move.piece;
    if (!attacker.nodeId) return;
    const toNode = state.nodes[move.to];
    const fromKey = attacker.nodeId;

    const movePath: string[] = [fromKey];
    if (move.path && move.path.length) {
      for (let i = 0; i < move.path.length; i++) {
        if (state.nodes[move.path[i]]) movePath.push(move.path[i]);
      }
    }
    if (movePath[movePath.length - 1] !== move.to) movePath.push(move.to);
    const isRail = movePath.length > 2;
    const moveDur = isRail ? Math.max(0.28, Math.min(0.9, (movePath.length - 1) * 0.12)) : 0.28;
    // 渲染器在对局阶段使用 cell=44，这里显式取同一数值，避免首帧偏差。
    const cell = 44;
    const movePoints = movePath.map(id => {
      const n = state.nodes[id];
      return { x: (n.x - 6) * cell, y: (n.y - 6) * cell };
    });

    this.piecePos[attacker.id] = { x: movePoints[0].x, y: movePoints[0].y };
    this.pieceAnims[attacker.id] = { points: movePoints, t: 0, dur: moveDur };

    this.scheduleOnce(() => {
      if (this.state !== state || (this.phase !== 'battle' && this.phase !== 'result')) {
        this.moveAnimating = false;
        return;
      }
      const defender = state.occupant[move.to] ? state.pieces[state.occupant[move.to]] : null;
      let combatHappened = false;
      if (defender && defender.alive && !isFriendly(attacker.side, defender.side)) {
        combatHappened = true;
        attacker.revealed = true;
        defender.revealed = true;
        const isFlag = defender.rank === 'flag';
        const outcome = GameLogic.resolveCombat(state, attacker, defender, move.to, isFlag);
        // 夺旗后该方全军撤离，同步清掉渲染层的残留位置/动画缓存。
        if (isFlag && outcome.defenderDies) {
          const ids = state.sides[defender.side].pieceIds;
          for (let i = 0; i < ids.length; i++) {
            delete this.piecePos[ids[i]];
            delete this.pieceAnims[ids[i]];
          }
        }
        let text = SIDE_INFO[attacker.side].short + '·' + attacker.name + ' 攻击 ' + SIDE_INFO[defender.side].short + '·' + defender.name;
        if (isFlag) text += '，夺旗成功！';
        else if (outcome.attackerDies && outcome.defenderDies) text += '，同归于尽';
        else if (outcome.defenderDies) text += '，吃掉目标';
        else text += '，攻击失败';
        this.addLog(text, isFlag ? [255, 221, 116] : [230, 238, 248]);

        if (outcome.fallenCommanderSide !== null) {
          this.addLog(SIDE_INFO[outcome.fallenCommanderSide].name + '司令阵亡，军旗位置已暴露', [255, 220, 120]);
        }
        if (isFlag && outcome.defenderDies) Sound.playFlag();
        else if (outcome.attackerDies && outcome.defenderDies) Sound.playMutualDeath();
        else if (outcome.attackerDies) Sound.playAttackFail();
        else if (outcome.defenderDies) Sound.playCapture();

        this.effects.push({
          x: toNode.x, y: toNode.y, t: 0, dur: 0.55,
          color: isFlag ? [255, 220, 100] : [255, 120, 90], big: isFlag
        });
      } else if (isRail) {
        Sound.playRail();
      } else {
        Sound.playStep();
      }

      delete state.occupant[fromKey];
      if (attacker.alive) {
        attacker.nodeId = move.to;
        state.occupant[move.to] = attacker.id;
        if (toNode.type === 'hq' && toNode.side === attacker.side && attacker.rank !== 'flag') {
          attacker.locked = true;
        }
      }
      delete this.pieceAnims[attacker.id];
      const endPoint = movePoints[movePoints.length - 1];
      this.piecePos[attacker.id] = { x: endPoint.x, y: endPoint.y };
      if (timedOut) this.addLog(SIDE_INFO[attacker.side].name + '超时自动行棋', [255, 181, 92]);
      state.moveCount++;
      if (combatHappened) state.lastCaptureMove = state.moveCount;
      // 夺旗后立即判定，避免两旗都被夺后游戏仍在继续。
      this.checkResult();
      onComplete();
    }, moveDur);
  }

  /** 包装纯逻辑胜负判定：写入 state.result 并切换到结算界面。 */
  private checkResult(): boolean {
    const state = this.state;
    if (!state || state.result) return false;
    const result = GameLogic.checkResult(state);
    if (!result) return false;
    if (result.win === null) this.finishDraw(result.reason);
    else this.finish(result.win, result.reason);
    return true;
  }

  /** 设置胜负结果。 */
  private finish(playerWon: boolean, reason: string): void {
    if (!this.state) return;
    this.state.result = { win: playerWon, reason: reason };
    this.phase = 'result';
    this.resultStats = {
      captures: this.state.captures[0],
      allyCaptures: this.state.captures[2],
      moves: this.state.moveCount
    };
  }

  /** 设置和棋结果。 */
  private finishDraw(reason: string): void {
    if (!this.state) return;
    this.state.result = { win: null, reason: reason };
    this.phase = 'result';
    this.resultStats = {
      captures: this.state.captures[0],
      allyCaptures: this.state.captures[2],
      moves: this.state.moveCount
    };
  }

  // ---------------------------------------------------------------------------
  // 输入处理
  // ---------------------------------------------------------------------------

  /** 备用按钮命中处理：当渲染按钮列表尚未生成时兜底。 */
  private handleButtonFallback(p: cc.Vec2): boolean {
    if (this.phase === 'menu') {
      if (this.pointInRect(p, 0, -186, 330, 62)) {
        this.startSetup(this.difficulty);
        return true;
      }
      if (this.pointInRect(p, 430, -186, 150, 62)) {
        this.enterMapEdit();
        return true;
      }
      for (let i = 0; i < DIFFICULTY.length; i++) {
        if (this.pointInRect(p, -230 + i * 230, -82, 200, 58)) {
          this.difficulty = i;
          return true;
        }
      }
    } else if (this.phase === 'setup' && this.playerLayout) {
      if (this.pointInRect(p, 0, -234, 300, 56)) {
        this.beginBattle();
        return true;
      }
    }
    return false;
  }

  /** 点是否在矩形内。 */
  private pointInRect(p: cc.Vec2, x: number, y: number, w: number, h: number): boolean {
    return Math.abs(p.x - x) <= w / 2 && Math.abs(p.y - y) <= h / 2;
  }

  /** 触摸开始：解锁音频并记录指针位置。 */
  private onTouchStart(event: cc.Touch): void {
    Sound.unlock();
    this.pointer = this.node.convertToNodeSpaceAR(event.getLocation());
  }

  /** 触摸移动：仅更新指针（用于按钮悬停高亮）。 */
  private onTouchMove(event: cc.Touch): void {
    this.pointer = this.node.convertToNodeSpaceAR(event.getLocation());
  }

  /** 触摸结束：按 按钮 -> 兜底按钮 -> 地图编辑 -> 布阵 -> 战斗 的顺序分发。 */
  private onTouchEnd(event: cc.Touch): void {
    if (this.moveAnimating) return;
    const p = this.node.convertToNodeSpaceAR(event.getLocation());
    this.pointer = p;

    for (let i = this.renderer.buttons.length - 1; i >= 0; i--) {
      const button = this.renderer.buttons[i];
      if (this.pointInRect(p, button.x, button.y, button.w, button.h)) {
        button.cb();
        this.drag = null;
        return;
      }
    }
    if (this.handleButtonFallback(p)) {
      this.drag = null;
      return;
    }

    if (this.phase === 'mapedit') {
      let targetId: string | null = null;
      for (let i = this.renderer.nodeHits.length - 1; i >= 0; i--) {
        const hit = this.renderer.nodeHits[i];
        if (Math.abs(p.x - hit.x) <= hit.r && Math.abs(p.y - hit.y) <= hit.r) {
          targetId = hit.id;
          break;
        }
      }
      if (!targetId || !this.mapEditNodeId) {
        this.mapEditNodeId = targetId;
        return;
      }
      if (this.mapEditNodeId === targetId) {
        this.mapEditNodeId = null;
        return;
      }
      if (this.state) LayoutEditor.cycleMapEdge(this.state, this.mapEditNodeId, targetId);
      this.mapEditNodeId = null;
      return;
    }

    if (this.phase === 'setup') {
      const state = this.state;
      const layout = this.playerLayout;
      if (!state || !layout) return;
      let targetNodeId: string | null = null;
      for (let i = this.renderer.nodeHits.length - 1; i >= 0; i--) {
        const hit = this.renderer.nodeHits[i];
        if (Math.abs(p.x - hit.x) <= hit.r && Math.abs(p.y - hit.y) <= hit.r) {
          targetNodeId = hit.id;
          break;
        }
      }
      if (!targetNodeId || state.nodes[targetNodeId].type === 'camp') {
        this.selectedPieceId = null;
        return;
      }
      const targetPiece = state.occupant[targetNodeId] ? state.pieces[state.occupant[targetNodeId]] : null;
      if (!this.selectedPieceId) {
        this.selectedPieceId = targetPiece ? targetPiece.id : null;
        return;
      }
      if (this.selectedPieceId === (targetPiece ? targetPiece.id : null)) {
        this.selectedPieceId = null;
        return;
      }
      const selected = state.pieces[this.selectedPieceId];
      if (!selected || !selected.nodeId) return;
      if (!targetPiece) {
        const movingRank = layout[selected.nodeId];
        if (!movingRank || !this.rankAllowedAt(movingRank, state.nodes[targetNodeId])) {
          this.selectedPieceId = null;
          return;
        }
        delete layout[selected.nodeId];
        layout[targetNodeId] = movingRank;
        this.selectedPieceId = null;
        this.syncLayoutToState();
        this.saveLayout();
        return;
      }
      const rankA = layout[selected.nodeId];
      const rankB = layout[targetNodeId];
      if (!rankA || !rankB) return;
      if (!this.rankAllowedAt(rankA, state.nodes[targetNodeId]) || !this.rankAllowedAt(rankB, state.nodes[selected.nodeId])) {
        this.selectedPieceId = null;
        return;
      }
      layout[selected.nodeId] = rankB;
      layout[targetNodeId] = rankA;
      this.selectedPieceId = null;
      this.syncLayoutToState();
      this.saveLayout();
      return;
    }

    const state = this.state;
    if (this.phase !== 'battle' || !state || state.result || state.turn !== 0) return;

    for (let i = 0; i < this.legalTargets.length; i++) {
      const target = state.nodes[this.legalTargets[i]];
      const tp = { x: (target.x - 6) * 44, y: (target.y - 6) * 44 };
      if (Math.abs(p.x - tp.x) <= 44 * 0.45 && Math.abs(p.y - tp.y) <= 44 * 0.45) {
        const selected = this.selectedPieceId ? state.pieces[this.selectedPieceId] : null;
        if (selected) {
          const chosen = this.legalMoves.find(m => m.to === target.id);
          this.doTurn(0, {
            piece: selected,
            to: target.id,
            capture: chosen ? chosen.capture : false,
            path: chosen ? chosen.path : undefined
          });
          this.selectedPieceId = null;
          this.legalTargets = [];
          this.legalMoves = [];
        }
        return;
      }
    }
    for (const id in state.pieces) {
      const piece = state.pieces[id];
      if (!piece.alive || piece.side !== 0 || !piece.nodeId) continue;
      const node = state.nodes[piece.nodeId];
      const pos = this.piecePos[id] || { x: (node.x - 6) * 44, y: (node.y - 6) * 44 };
      if (Math.abs(p.x - pos.x) <= 44 * 0.42 && Math.abs(p.y - pos.y) <= 44 * 0.42) {
        this.selectedPieceId = id;
        const moves = getLegalMoves(state, piece, true);
        this.legalMoves = moves;
        this.legalTargets = moves.map(move => move.to);
        Sound.playSelect();
        if (!moves.length) this.addLog('该棋子当前无法移动', [255, 190, 120]);
        return;
      }
    }
    this.selectedPieceId = null;
    this.legalTargets = [];
    this.legalMoves = [];
  }

  /** 触摸取消：清除拖拽预览。 */
  private onTouchCancel(): void {
    this.drag = null;
  }
}
