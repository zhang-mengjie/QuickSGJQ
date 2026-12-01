import {
  AIMove, CENTER, DIFFICULTY, GameState, Layout, Move, PieceData, RankKey,
  RANK, RANK_LIST, SIDE_INFO, isFriendly, lerp, lerpColor, makeColor
} from './core/Model';
import { createFullState, generateDefaultLayout, generateLayout, makeBoardOnly } from './core/Board';
import { aiChooseMove, combatResult, getLegalMoves, hasMovable, occupantPiece } from './core/Rules';
import { drawCircle, drawRoundRect } from './core/RenderUtils';

const { ccclass, property } = cc._decorator;

type Tone = { freq: number; endFreq: number; dur: number; type: string; gain: number; delay: number };

class SoundManager {
  private ctx: any = null;
  private unlocked = false;

  private getCtx(): any {
    if (this.ctx) return this.ctx;
    try {
      const w: any = Function('return this')();
      const Ctor = w && (w.AudioContext || w.webkitAudioContext);
      if (!Ctor) return null;
      this.ctx = new Ctor();
      return this.ctx;
    } catch (e) {
      return null;
    }
  }

  unlock(): void {
    if (this.unlocked) return;
    const ctx = this.getCtx();
    if (!ctx) return;
    try {
      if (ctx.state === 'suspended') ctx.resume();
      this.unlocked = true;
    } catch (e) { /* ignore */ }
  }

  private tone(tones: Tone[]): void {
    const ctx = this.getCtx();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      try { ctx.resume(); } catch (e) { /* ignore */ }
    }
    const now = ctx.currentTime;
    for (let i = 0; i < tones.length; i++) {
      const t = tones[i];
      try {
        const osc = ctx.createOscillator();
        const vol = ctx.createGain();
        osc.type = t.type;
        osc.frequency.setValueAtTime(t.freq, now + t.delay);
        if (t.endFreq !== t.freq) osc.frequency.exponentialRampToValueAtTime(t.endFreq, now + t.delay + t.dur);
        vol.gain.setValueAtTime(0.0001, now + t.delay);
        vol.gain.exponentialRampToValueAtTime(t.gain, now + t.delay + 0.012);
        vol.gain.exponentialRampToValueAtTime(0.0001, now + t.delay + t.dur);
        osc.connect(vol);
        vol.connect(ctx.destination);
        osc.start(now + t.delay);
        osc.stop(now + t.delay + t.dur + 0.02);
      } catch (e) { /* ignore */ }
    }
  }

  playSelect(): void { this.tone([{ freq: 660, endFreq: 880, dur: 0.07, type: 'triangle', gain: 0.07, delay: 0 }]); }
  playStep(): void { this.tone([{ freq: 320, endFreq: 420, dur: 0.09, type: 'triangle', gain: 0.08, delay: 0 }]); }
  playRail(): void {
    this.tone([
      { freq: 220, endFreq: 760, dur: 0.22, type: 'sawtooth', gain: 0.045, delay: 0 },
      { freq: 540, endFreq: 920, dur: 0.18, type: 'sine', gain: 0.03, delay: 0.04 }
    ]);
  }
  playCapture(): void {
    this.tone([
      { freq: 440, endFreq: 660, dur: 0.11, type: 'square', gain: 0.045, delay: 0 },
      { freq: 660, endFreq: 990, dur: 0.16, type: 'triangle', gain: 0.065, delay: 0.1 }
    ]);
  }
  playAttackFail(): void {
    this.tone([
      { freq: 300, endFreq: 90, dur: 0.28, type: 'sawtooth', gain: 0.055, delay: 0 },
      { freq: 150, endFreq: 60, dur: 0.3, type: 'triangle', gain: 0.05, delay: 0.03 }
    ]);
  }
  playMutualDeath(): void {
    this.tone([
      { freq: 180, endFreq: 55, dur: 0.3, type: 'square', gain: 0.055, delay: 0 },
      { freq: 130, endFreq: 40, dur: 0.32, type: 'sawtooth', gain: 0.05, delay: 0.02 },
      { freq: 820, endFreq: 180, dur: 0.12, type: 'triangle', gain: 0.03, delay: 0 }
    ]);
  }
  playFlag(): void {
    this.tone([
      { freq: 523, endFreq: 523, dur: 0.12, type: 'sine', gain: 0.08, delay: 0 },
      { freq: 659, endFreq: 659, dur: 0.12, type: 'sine', gain: 0.08, delay: 0.11 },
      { freq: 784, endFreq: 784, dur: 0.22, type: 'sine', gain: 0.09, delay: 0.22 }
    ]);
  }
}

const Sound = new SoundManager();

interface ButtonHit {
  x: number;
  y: number;
  w: number;
  h: number;
  cb: () => void;
}

interface NodeHit {
  x: number;
  y: number;
  r: number;
  id: string;
}

interface TrayHit {
  x: number;
  y: number;
  w: number;
  h: number;
  rank: RankKey;
  count: number;
}

interface EffectData {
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

interface PieceAnim {
  points: { x: number; y: number }[];
  t: number;
  dur: number;
}

interface ButtonOptions {
  color?: number[];
  textColor?: cc.Color;
  size?: number;
  radius?: number;
  alpha?: number;
}

@ccclass
export default class GameView extends cc.Component {
  @property
  designWidth: number = 1280;

  @property
  designHeight: number = 720;

  private g: cc.Graphics = null;
  private labelPool: cc.Label[] = [];
  private labelIndex: number = 0;
  private buttons: ButtonHit[] = [];
  private nodeHits: NodeHit[] = [];
  private trayHits: TrayHit[] = [];
  private effects: EffectData[] = [];
  private piecePos: { [id: string]: { x: number; y: number } } = {};
  private pieceAnims: { [id: string]: PieceAnim } = {};
  private moveAnimating: boolean = false;
  private phase: 'menu' | 'setup' | 'battle' | 'result' | 'mapedit' = 'menu';
  private difficulty: number = 1;
  private showEnemyRanks: boolean = false;
  private selectedPieceId: string | null = null;
  private legalTargets: string[] = [];
  private legalMoves: Move[] = [];
  private selectedRank: RankKey | null = null;
  private drag: { rank: RankKey; x: number; y: number; startX: number; startY: number } | null = null;
  private pointer: cc.Vec2 = cc.v2(0, 0);
  private state: GameState | null = null;
  private playerLayout: Layout | null = null;
  private cell: number = 42;
  private boardOffsetY: number = 0;
  private resultStats: { captures: number; allyCaptures: number; moves: number } | null = null;
  private mapEditNodeId: string | null = null;
  private static readonly MAP_KEY = 'junqi_blitz_map';

  onLoad(): void {
    this.g = this.node.addComponent(cc.Graphics);
    this.node.on(cc.Node.EventType.TOUCH_START, this.onTouchStart, this);
    this.node.on(cc.Node.EventType.TOUCH_MOVE, this.onTouchMove, this);
    this.node.on(cc.Node.EventType.TOUCH_END, this.onTouchEnd, this);
    this.node.on(cc.Node.EventType.TOUCH_CANCEL, this.onTouchCancel, this);
    this.loadSavedLayout();
  }

  start(): void {
    this.enterMenu();
  }

  update(dt: number): void {
    this.updateAnimations(dt);
    if (this.phase === 'battle' && this.state && !this.state.result && !this.moveAnimating) {
      this.state.timeLeft -= dt;
      if (this.state.timeLeft <= 0) this.onTimeout();
    }
    this.render();
  }

  private loadSavedLayout(): void {
    try {
      const raw = cc.sys.localStorage.getItem('junqi_blitz_layout');
      if (!raw) return;
      const parsed = JSON.parse(raw) as Layout;
      const base = makeBoardOnly();
      const expected: { [rank: string]: number } = {};
      const actual: { [rank: string]: number } = {};
      for (let i = 0; i < RANK_LIST.length; i++) {
        expected[RANK_LIST[i]] = (expected[RANK_LIST[i]] || 0) + 1;
        actual[RANK_LIST[i]] = 0;
      }
      let valid = !!parsed && Object.keys(parsed).length === RANK_LIST.length;
      if (valid) {
        for (const key in parsed) {
          const rank = parsed[key];
          if (!rank || actual[rank] === undefined || !base.nodes[key] || base.nodes[key].side !== 0 || base.nodes[key].type === 'camp') {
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
      if (valid) this.playerLayout = parsed;
    } catch (e) {
      this.playerLayout = null;
    }
  }

  private saveLayout(): void {
    try {
      cc.sys.localStorage.setItem('junqi_blitz_layout', JSON.stringify(this.playerLayout));
    } catch (e) {
      // localStorage may be unavailable in some runtimes
    }
  }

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

  private enterMapEdit(): void {
    this.state = makeBoardOnly();
    this.state.phase = 'mapedit';
    this.phase = 'mapedit';
    this.mapEditNodeId = null;
    this.applySavedMap();
  }

  private clearAllEdges(state: GameState): void {
    for (const key in state.nodes) {
      state.nodes[key].rails = [];
      state.nodes[key].roads = [];
    }
  }

  private setMapEdge(state: GameState, a: string, b: string, type: 'none' | 'road' | 'rail'): void {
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

  private applySavedMap(): void {
    if (!this.state) return;
    try {
      const raw = cc.sys.localStorage.getItem(GameView.MAP_KEY);
      if (!raw) return;
      const config = JSON.parse(raw);
      if (!config || !config.edges) return;
      this.clearAllEdges(this.state);
      for (let i = 0; i < config.edges.length; i++) {
        const edge = config.edges[i];
        if (edge && edge.a && edge.b && (edge.type === 'road' || edge.type === 'rail')) {
          this.setMapEdge(this.state, edge.a, edge.b, edge.type);
        }
      }
    } catch (e) {
      // ignore invalid map config
    }
  }

  private saveCurrentMap(): void {
    if (!this.state) return;
    const edges: Array<{ a: string; b: string; type: string }> = [];
    const seen: { [key: string]: boolean } = {};
    for (const key in this.state.nodes) {
      const node = this.state.nodes[key];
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
      cc.sys.localStorage.setItem(GameView.MAP_KEY, JSON.stringify({ edges: edges }));
    } catch (e) {
      // ignore storage failure
    }
  }

  private resetMap(): void {
    try {
      cc.sys.localStorage.removeItem(GameView.MAP_KEY);
    } catch (e) {
      // ignore storage failure
    }
    this.state = makeBoardOnly();
    this.state.phase = 'mapedit';
    this.mapEditNodeId = null;
  }

  private cycleMapEdge(a: string, b: string): void {
    if (!this.state || a === b) return;
    const node = this.state.nodes[a];
    if (!node || !this.state.nodes[b]) return;
    const current = node.rails.some(e => e.to === b) ? 'rail' : (node.roads.some(e => e.to === b) ? 'road' : 'none');
    const next = current === 'none' ? 'road' : (current === 'road' ? 'rail' : 'none');
    this.setMapEdge(this.state, a, b, next);
  }

  private startSetup(difficulty: number): void {
    this.difficulty = difficulty;
    const base = makeBoardOnly();
    if (!this.playerLayout || Object.keys(this.playerLayout).length < 18) {
      this.playerLayout = generateDefaultLayout(base, 0);
    }
    this.state = createFullState(this.playerLayout, difficulty);
    this.applySavedMap();
    this.state.phase = 'setup';
    this.phase = 'setup';
    this.selectedRank = null;
    this.selectedPieceId = null;
    this.syncLayoutToState();
  }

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
      piece.nodeId = nodeId;
      state.occupant[nodeId] = piece.id;
    }

  }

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

  private rankAllowedAt(rank: RankKey | undefined, node: cc.Node | any): boolean {
    if (!rank || !node) return true;
    if (rank === 'flag') return node.type === 'hq';
    if (rank === 'mine') return node.depth <= 1;
    if (rank === 'bomb') return node.depth <= 2;
    return true;
  }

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

  private applyFormation(style: string): void {
    this.playerLayout = generateLayout(makeBoardOnly(), 0, style);
    this.syncLayoutToState();
    this.saveLayout();
  }

  private resetDefaultLayout(): void {
    this.playerLayout = generateDefaultLayout(makeBoardOnly(), 0);
    this.selectedRank = null;
    this.syncLayoutToState();
    this.saveLayout();
  }

  private beginBattle(): void {
    const layout = this.playerLayout;
    if (!layout) return;
    for (const key in layout) {
      if (!layout[key]) delete layout[key];
    }
    if (Object.keys(layout).length < 18) return;

    const nextState = createFullState(layout, this.difficulty);
    this.state = nextState;
    this.applySavedMap();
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

  private addLog(text: string, rgb?: number[]): void {
    if (!this.state) return;
    this.state.logs.unshift({ text: text, color: rgb || [218, 231, 245] });
    if (this.state.logs.length > 6) this.state.logs.pop();
  }

  private findFlag(side: number): PieceData | null {
    if (!this.state) return null;
    const ids = this.state.sides[side].pieceIds;
    for (let i = 0; i < ids.length; i++) {
      if (this.state.pieces[ids[i]].rank === 'flag') return this.state.pieces[ids[i]];
    }
    return null;
  }

  private removeSidePieces(side: number): void {
    const state = this.state;
    if (!state) return;
    const ids = state.sides[side].pieceIds;
    for (let i = 0; i < ids.length; i++) {
      const piece = state.pieces[ids[i]];
      if (!piece) continue;
      if (piece.nodeId) delete state.occupant[piece.nodeId];
      piece.alive = false;
      piece.nodeId = null;
      piece.locked = false;
      delete this.piecePos[piece.id];
      delete this.pieceAnims[piece.id];
    }
  }

  private isFlagExposed(side: number): boolean {
    if (side !== 1 && side !== 3) return false;
    const flag = this.findFlag(side);
    return !!flag && flag.alive && flag.revealed;
  }

  private nextActiveSide(from: number): number {
    if (!this.state) return -1;
    for (let step = 1; step <= 4; step++) {
      const side = (from + step) % 4;
      const flag = this.findFlag(side);
      if (flag && flag.alive && hasMovable(this.state, side)) return side;
    }
    return -1;
  }

  private totalAlive(): number {
    if (!this.state) return 0;
    let count = 0;
    for (const id in this.state.pieces) {
      if (this.state.pieces[id].alive) count++;
    }
    return count;
  }

  private scheduleNextTurn(): void {
    if (this.phase !== 'battle' || !this.state || this.state.result) return;
    this.state.timeLeft = this.totalAlive() < 20 ? 5 : 10;
    const side = this.state.turn;
    if (side !== 0) {
      this.scheduleOnce(() => {
        if (this.phase === 'battle' && this.state && !this.state.result && this.state.turn === side) {
          this.doTurn(side, null);
        }
      }, 0.65);
    }
  }

  private onTimeout(): void {
    if (!this.state || this.moveAnimating) return;
    const side = this.state.turn;
    const move = side === 0 ? null : aiChooseMove(this.state, side, this.state.difficulty);
    this.doTurn(side, move, true);
  }

  private finishTurn(side: number): void {
    this.moveAnimating = false;
    const state = this.state;
    if (!state || this.phase !== 'battle' || state.result || state.turn !== side) return;
    if (this.checkResult()) return;
    const next = this.nextActiveSide(side);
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

  private executeMove(move: AIMove, timedOut: boolean | undefined, onComplete: () => void): void {
    const state = this.state;
    if (!state) return;
    const attacker = move.piece;
    if (!attacker.nodeId) return;
    const fromNode = state.nodes[attacker.nodeId];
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
    const movePoints = movePath.map(id => {
      const n = state.nodes[id];
      return this.gridToLocal(n.x, n.y);
    });

    this.piecePos[attacker.id] = { x: movePoints[0].x, y: movePoints[0].y };
    this.pieceAnims[attacker.id] = { points: movePoints, t: 0, dur: moveDur };
    this.effects.push({
      x: fromNode.x,
      y: fromNode.y,
      toX: toNode.x,
      toY: toNode.y,
      path: movePath,
      t: 0,
      dur: moveDur,
      color: SIDE_INFO[attacker.side].color,
      move: true
    });

    this.scheduleOnce(() => {
      if (this.state !== state || (this.phase !== 'battle' && this.phase !== 'result')) {
        this.moveAnimating = false;
        return;
      }
      const defender = occupantPiece(state, move.to);
      let combatHappened = false;
      if (defender && !isFriendly(attacker.side, defender.side)) {
        combatHappened = true;
        attacker.revealed = true;
        defender.revealed = true;
        const isFlag = defender.rank === 'flag';
        const result = combatResult(attacker, defender, isFlag);
        const fallenCommanderSide = result.defenderDies && defender.rank === 'commander'
          ? defender.side
          : (result.attackerDies && attacker.rank === 'commander' ? attacker.side : null);
        if (fallenCommanderSide !== null) {
          const flag = this.findFlag(fallenCommanderSide);
          if (flag) {
            flag.revealed = true;
            this.addLog(SIDE_INFO[fallenCommanderSide].name + '司令阵亡，军旗位置已暴露', [255, 220, 120]);
          }
        }
        let text = SIDE_INFO[attacker.side].short + '·' + attacker.name + ' 攻击 ' + SIDE_INFO[defender.side].short + '·' + defender.name;
        if (isFlag) text += '，夺旗成功！';
        else if (result.attackerDies && result.defenderDies) text += '，同归于尽';
        else if (result.defenderDies) text += '，吃掉目标';
        else text += '，攻击失败';
        this.addLog(text, isFlag ? [255, 221, 116] : [230, 238, 248]);

        if (isFlag && result.defenderDies) Sound.playFlag();
        else if (result.attackerDies && result.defenderDies) Sound.playMutualDeath();
        else if (result.attackerDies) Sound.playAttackFail();
        else if (result.defenderDies) Sound.playCapture();

        this.effects.push({
          x: toNode.x,
          y: toNode.y,
          t: 0,
          dur: 0.55,
          color: isFlag ? [255, 220, 100] : [255, 120, 90],
          big: isFlag
        });

        if (result.attackerDies) {
          attacker.alive = false;
          attacker.nodeId = null;
        }
        if (result.defenderDies) {
          defender.alive = false;
          defender.nodeId = null;
          delete state.occupant[move.to];
          if (!result.attackerDies) {
            attacker.kills++;
            state.captures[attacker.side]++;
          } else {
            state.captures[defender.side]++;
          }
        }
        if (isFlag && result.defenderDies) {
          this.addLog(SIDE_INFO[defender.side].name + '军旗被夺，全军撤离', [255, 200, 120]);
          this.removeSidePieces(defender.side);
        }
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
      this.checkResult();
      onComplete();
    }, moveDur);
  }

  private checkResult(): boolean {
    const state = this.state;
    if (!state || state.result) return false;
    const flagAlive = (side: number): boolean => {
      const flag = this.findFlag(side);
      return !!flag && flag.alive;
    };
    const alliance0Lost = !flagAlive(0) && !flagAlive(2);
    const alliance1Lost = !flagAlive(1) && !flagAlive(3);
    if (alliance0Lost && alliance1Lost) {
      this.finishDraw('双方军旗均被夺取，判和');
      return true;
    }
    if (alliance0Lost) {
      this.finish(false, '蓝黄联军夺取全部军旗，获得胜利');
      return true;
    }
    if (alliance1Lost) {
      this.finish(true, '红绿联军夺取全部军旗，获得胜利');
      return true;
    }
    return false;
  }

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

  private updateAnimations(dt: number): void {
    for (let i = this.effects.length - 1; i >= 0; i--) {
      this.effects[i].t += dt;
      if (this.effects[i].t >= this.effects[i].dur) this.effects.splice(i, 1);
    }
    if (!this.state) return;
    for (const id in this.state.pieces) {
      const piece = this.state.pieces[id];
      if (!piece.alive || !piece.nodeId) continue;
      const node = this.state.nodes[piece.nodeId];
      const target = this.gridToLocal(node.x, node.y);
      const anim = this.pieceAnims[id];
      if (anim) {
        anim.t += dt;
        const t = Math.min(1, anim.t / anim.dur);
        this.piecePos[id] = this.pointOnPolyline(anim.points, t);
        if (t >= 1) delete this.pieceAnims[id];
        continue;
      }
      const current = this.piecePos[id];
      if (!current) {
        this.piecePos[id] = { x: target.x, y: target.y };
      } else {
        current.x = lerp(current.x, target.x, Math.min(1, dt * 16));
        current.y = lerp(current.y, target.y, Math.min(1, dt * 16));
      }
    }
  }

  private pointOnPolyline(points: { x: number; y: number }[], t: number): { x: number; y: number } {
    if (!points.length) return { x: 0, y: 0 };
    const last = points.length - 1;
    if (last === 0) return { x: points[0].x, y: points[0].y };
    const segments: number[] = [];
    let total = 0;
    for (let i = 0; i < last; i++) {
      const d = Math.abs(points[i + 1].x - points[i].x) + Math.abs(points[i + 1].y - points[i].y);
      segments.push(d);
      total += d;
    }
    if (total <= 0) return { x: points[last].x, y: points[last].y };
    let remain = Math.max(0, Math.min(1, t)) * total;
    for (let i = 0; i < last; i++) {
      if (remain <= segments[i] || i === last - 1) {
        const k = segments[i] > 0 ? Math.min(1, remain / segments[i]) : 1;
        return { x: lerp(points[i].x, points[i + 1].x, k), y: lerp(points[i].y, points[i + 1].y, k) };
      }
      remain -= segments[i];
    }
    return { x: points[last].x, y: points[last].y };
  }

  private gridToLocal(x: number, y: number): { x: number; y: number } {
    return {
      x: (x - CENTER) * this.cell,
      y: (y - CENTER) * this.cell + this.boardOffsetY
    };
  }

  private requestText(text: string, x: number, y: number, size: number, clr?: cc.Color, align?: number): cc.Label {
    let label = this.labelPool[this.labelIndex];
    if (!label) {
      const node = new cc.Node('Text');
      label = node.addComponent(cc.Label);
      label.fontFamily = 'Arial';
      label.useSystemFont = true;
      this.node.addChild(node, 100);
      this.labelPool.push(label);
    }
    const labelNode = label.node;
    labelNode.active = true;
    labelNode.setPosition(x, y);
    labelNode.color = clr || makeColor(255, 255, 255);
    labelNode.setScale(1, 1);
    label.string = String(text);
    label.fontSize = size;
    label.lineHeight = size * 1.25;
    label.horizontalAlign = align === undefined ? cc.Label.HorizontalAlign.CENTER : align;
    label.verticalAlign = cc.Label.VerticalAlign.CENTER;
    label.overflow = cc.Label.Overflow.NONE;
    this.labelIndex++;
    return label;
  }

  private finishText(): void {
    for (let i = this.labelIndex; i < this.labelPool.length; i++) {
      this.labelPool[i].node.active = false;
    }
  }

  private hideAllLabels(): void {
    for (let i = 0; i < this.labelPool.length; i++) {
      this.labelPool[i].node.active = false;
    }
    this.labelIndex = 0;
  }

  private addButton(x: number, y: number, w: number, h: number, text: string, cb: () => void, opts: ButtonOptions = {}): void {
    const base = opts.color || [38, 74, 112];
    const hover = this.pointInRect(this.pointer, x, y, w, h);
    const fill = makeColor(
      base[0] + (hover ? 22 : 0),
      base[1] + (hover ? 22 : 0),
      base[2] + (hover ? 22 : 0),
      opts.alpha === undefined ? 235 : opts.alpha
    );
    drawRoundRect(
      this.g,
      x - w / 2,
      y - h / 2,
      w,
      h,
      opts.radius === undefined ? 10 : opts.radius,
      fill,
      makeColor(255, 255, 255, 60),
      1.5
    );
    this.requestText(text, x, y, opts.size || 20, opts.textColor || makeColor(255, 255, 255));
    this.buttons.push({ x: x, y: y, w: w, h: h, cb: cb });
  }

  private pointInRect(p: cc.Vec2, x: number, y: number, w: number, h: number): boolean {
    return Math.abs(p.x - x) <= w / 2 && Math.abs(p.y - y) <= h / 2;
  }

  private render(): void {
    if (!this.g) return;
    this.g.clear();
    this.buttons = [];
    this.nodeHits = [];
    this.trayHits = [];
    this.labelIndex = 0;
    this.drawBackground();
    if (this.phase === 'menu') this.drawMenu();
    else if (this.phase === 'setup') this.drawSetup();
    else if (this.phase === 'mapedit') this.drawMapEdit();
    else if (this.phase === 'battle' || this.phase === 'result') {
      this.drawBattle();
      if (this.phase === 'result') {
        this.hideAllLabels();
        this.buttons = [];
        this.drawResult();
      }
    }
    if (this.drag) this.drawDrag();
    this.finishText();
  }

  private drawBackground(): void {
    const g = this.g;
    const top = makeColor(9, 20, 38);
    const bottom = makeColor(20, 42, 48);
    const bands = 28;
    const height = this.designHeight / bands;
    for (let i = 0; i < bands; i++) {
      g.fillColor = lerpColor(top, bottom, i / (bands - 1));
      g.rect(-this.designWidth / 2, this.designHeight / 2 - (i + 1) * height, this.designWidth, height + 1);
      g.fill();
    }
    g.fillColor = makeColor(255, 255, 255, 7);
    for (let i = 0; i < 12; i++) {
      g.circle(-560 + (i * 97) % 1120, -320 + (i * 53) % 640, 90 + (i % 3) * 30);
      g.fill();
    }
  }

  private drawMapEdit(): void {
    if (!this.state) return;
    this.cell = 42;
    this.boardOffsetY = 0;
    this.requestText('地图编辑 · 点击两个点位循环切换道路', 0, 336, 24, makeColor(255, 226, 158));
    this.requestText('无 → 公路(一步一步走) → 铁路(可一直直行) → 无', 0, 306, 17, makeColor(180, 218, 240));
    this.requestText('铁路：可一直走；角部斜线可在本方与相邻阵营间往返，之后沿该列直行（上下纵向、左右横向）；同一步已进入他方后不可再斜穿，其余转弯仅工兵可走', 0, 280, 13, makeColor(150, 180, 205));
    this.drawBoardBase(false);

    for (const key in this.state.nodes) {
      const node = this.state.nodes[key];
      const p = this.gridToLocal(node.x, node.y);
      this.nodeHits.push({ x: p.x, y: p.y, r: this.cell * 0.44, id: key });
      if (this.mapEditNodeId === key) {
        drawCircle(this.g, p.x, p.y, this.cell * 0.46, null, makeColor(255, 232, 140, 240), 4);
      }
    }

    this.addButton(-430, -330, 180, 44, '保存地图', () => {
      this.saveCurrentMap();
    }, { color: [52, 110, 92], size: 18 });
    this.addButton(-220, -330, 180, 44, '恢复默认', () => {
      this.resetMap();
    }, { color: [120, 62, 62], size: 18 });
    this.addButton(430, -330, 180, 44, '返回大厅', () => {
      this.enterMenu();
    }, { color: [52, 72, 96], size: 18 });
  }

  private drawMenu(): void {
    const g = this.g;
    drawRoundRect(g, -430, -250, 860, 500, 28, makeColor(12, 28, 48, 225), makeColor(255, 220, 140, 90), 2);
    this.requestText('极速军棋 · 闪电战', 0, 168, 52, makeColor(255, 224, 150));
    this.requestText('横版 2v2 · 三行战线 · 10 秒快棋', 0, 116, 22, makeColor(180, 210, 235));

    const deco = [
      { x: -250, y: 20, rank: 'commander' as RankKey, side: 0 },
      { x: -120, y: 20, rank: 'engineer' as RankKey, side: 1 },
      { x: 10, y: 20, rank: 'bomb' as RankKey, side: 2 },
      { x: 140, y: 20, rank: 'mine' as RankKey, side: 3 },
      { x: 270, y: 20, rank: 'flag' as RankKey, side: 0 }
    ];
    for (let i = 0; i < deco.length; i++) {
      this.drawPieceShape(deco[i].x, deco[i].y, 34, deco[i].rank, deco[i].side, false, true);
    }

    this.requestText('选择 AI 难度', 0, -34, 20, makeColor(220, 234, 246));
    for (let d = 0; d < DIFFICULTY.length; d++) {
      const info = DIFFICULTY[d];
      const x = -230 + d * 230;
      const selected = this.difficulty === d;
      const index = d;
      this.addButton(x, -82, 200, 58, info.name + (selected ? ' ✓' : ''), () => {
        this.difficulty = index;
      }, { color: selected ? [46, 116, 92] : [38, 70, 104], size: 23 });
      this.requestText(info.desc, x, -124, 14, makeColor(160, 186, 210));
    }
    this.addButton(0, -186, 330, 62, '进入布阵', () => {
      this.startSetup(this.difficulty);
    }, { color: [190, 96, 52], size: 26 });
    this.addButton(430, -186, 150, 62, '地图编辑', () => {
      this.enterMapEdit();
    }, { color: [58, 92, 122], size: 22 });
    this.requestText('红军(你) + 绿方(盟友)  VS  蓝方 + 黄方', 0, -224, 15, makeColor(150, 174, 198));
  }

  private drawSetup(): void {
    if (!this.state || !this.playerLayout) return;
    this.cell = 72;
    this.boardOffsetY = 324;
    this.requestText('布阵阶段 · 18 枚棋子已自动部署完成', 0, 328, 24, makeColor(255, 226, 158));
    this.requestText('只显示己方棋盘 · 点击两枚棋子即可交换位置', 0, 298, 15, makeColor(178, 204, 228));
    this.drawSetupBoard();
    this.drawSetupPieces();

    this.addButton(-552, 240, 132, 42, '防守阵', () => this.applyFormation('defense'), { color: [48, 92, 130], size: 17 });
    this.addButton(-552, 190, 132, 42, '进攻阵', () => this.applyFormation('attack'), { color: [130, 82, 48], size: 17 });
    this.addButton(-552, 140, 132, 42, '随机阵', () => this.applyFormation('random'), { color: [64, 88, 104], size: 17 });
    this.addButton(552, 240, 132, 42, '沿用上次', () => {
      this.loadSavedLayout();
      if (!this.playerLayout) this.resetDefaultLayout();
      else this.syncLayoutToState();
    }, { color: [64, 88, 104], size: 17 });
    this.addButton(552, 190, 132, 42, '默认阵型', () => this.resetDefaultLayout(), { color: [110, 62, 70], size: 17 });
    this.addButton(552, 140, 132, 42, '返回大厅', () => this.enterMenu(), { color: [52, 62, 78], size: 17 });

    const ready = Object.keys(this.playerLayout).length === 18;
    this.addButton(0, -234, 300, 56, ready ? '完成布阵 · 开始战斗' : '布阵未完成', () => {
      this.beginBattle();
    }, { color: ready ? [172, 86, 52] : [70, 78, 92], size: 22 });
    this.requestText('军旗固定大本营 · 地雷和炸弹不可放前线 · 选中棋子后点击另一棋子交换', 0, -196, 14, makeColor(150, 176, 202));
  }

  private drawSetupBoard(): void {
    const state = this.state;
    if (!state) return;
    const g = this.g;
    const halfW = this.cell * 2.5 + 18;
    const halfH = this.cell * 2 + 18;
    drawRoundRect(g, -halfW, -halfH, halfW * 2, halfH * 2, 18, makeColor(10, 30, 38, 220), makeColor(236, 84, 78, 110), 2);

    g.strokeColor = makeColor(255, 255, 255, 6);
    g.lineWidth = 1;
    for (let i = 0; i <= 5; i++) {
      const x = (3.5 + i - 6) * this.cell;
      g.moveTo(x, -halfH); g.lineTo(x, halfH); g.stroke();
    }
    for (let i = 0; i <= 4; i++) {
      const y = (-0.5 + i - 6) * this.cell + this.boardOffsetY;
      g.moveTo(-halfW, y); g.lineTo(halfW, y); g.stroke();
    }

    const ids = state.sides[0].nodes;
    const drawn: { [id: string]: boolean } = {};
    for (let i = 0; i < ids.length; i++) {
      const node = state.nodes[ids[i]];
      const edges = node.rails.map(to => ({ to: to.to, type: 'rail' }))
        .concat(node.roads.map(to => ({ to: to.to, type: 'road' })));
      for (let j = 0; j < edges.length; j++) {
        const other = state.nodes[edges[j].to];
        if (!other || other.side !== 0) continue;
        const key = node.id < other.id ? node.id + '|' + other.id : other.id + '|' + node.id;
        if (drawn[key]) continue;
        drawn[key] = true;
        const p1 = this.gridToLocal(node.x, node.y);
        const p2 = this.gridToLocal(other.x, other.y);
        if (edges[j].type === 'rail') {
          g.lineWidth = 8;
          g.strokeColor = makeColor(24, 46, 50, 240);
          g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
          g.lineWidth = 3;
          g.strokeColor = makeColor(126, 206, 194, 220);
          g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
        } else {
          g.lineWidth = 2;
          g.strokeColor = makeColor(110, 142, 150, 180);
          g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
        }
      }
    }

    for (let i = 0; i < ids.length; i++) {
      const node = state.nodes[ids[i]];
      const p = this.gridToLocal(node.x, node.y);
      const sc = SIDE_INFO[0].color;
      if (node.type === 'camp') {
        drawCircle(g, p.x, p.y, this.cell * 0.28, makeColor(sc[0], sc[1], sc[2], 40), makeColor(sc[0], sc[1], sc[2], 150), 2);
        drawCircle(g, p.x, p.y, this.cell * 0.12, makeColor(sc[0], sc[1], sc[2], 90), null, 0);
      } else if (node.type === 'hq') {
        drawCircle(g, p.x, p.y, this.cell * 0.34, makeColor(246, 205, 110, 55), makeColor(246, 205, 110, 220), 3);
      } else {
        drawCircle(g, p.x, p.y, this.cell * 0.18, makeColor(sc[0], sc[1], sc[2], 120), makeColor(sc[0], sc[1], sc[2], 120), 1.5);
      }
      if (node.type !== 'camp') {
        this.nodeHits.push({ x: p.x, y: p.y, r: this.cell * 0.42, id: node.id });
      }
    }
  }

  private drawSetupPieces(): void {
    const state = this.state;
    if (!state) return;
    for (const id in state.pieces) {
      const piece = state.pieces[id];
      if (!piece.alive || piece.side !== 0 || !piece.nodeId) continue;
      const node = state.nodes[piece.nodeId];
      const p = this.gridToLocal(node.x, node.y);
      this.drawPieceShape(p.x, p.y, this.cell * 0.34, piece.rank, piece.side, false, false);
      if (this.selectedPieceId === id) {
        drawCircle(this.g, p.x, p.y, this.cell * 0.43, null, makeColor(255, 232, 140, 235), 4);
      }
    }
  }

  private drawBattle(): void {
    if (!this.state) return;
    this.cell = 44;
    this.boardOffsetY = 0;
    this.requestText('极速军棋 · 闪电战', 0, 338, 22, makeColor(255, 226, 158));
    this.drawBoardBase(false);
    this.drawHighlights();
    this.drawPieces();
    this.drawEffects();
    this.drawHud();
  }

  private drawBoardBase(setupMode: boolean): void {
    const state = this.state;
    if (!state) return;
    const g = this.g;
    const half = this.cell * 6.5 + 14;
    drawRoundRect(g, -half, -half + this.boardOffsetY, half * 2, half * 2, 20, makeColor(10, 30, 38, 210), makeColor(120, 190, 180, 80), 2);

    for (let i = 0; i < this.cell * 13; i += this.cell) {
      g.strokeColor = makeColor(255, 255, 255, 4);
      g.lineWidth = 1;
      g.moveTo(-half, -half + this.boardOffsetY + i);
      g.lineTo(half, -half + this.boardOffsetY + i);
      g.stroke();
      g.moveTo(-half + i, -half + this.boardOffsetY);
      g.lineTo(-half + i, half + this.boardOffsetY);
      g.stroke();
    }

    const edges: Array<{ a: any; b: any; type: string }> = [];
    for (const key in state.nodes) {
      const node = state.nodes[key];
      for (let i = 0; i < node.rails.length; i++) edges.push({ a: node, b: state.nodes[node.rails[i].to], type: 'rail' });
      for (let i = 0; i < node.roads.length; i++) edges.push({ a: node, b: state.nodes[node.roads[i].to], type: 'road' });
    }

    const drawn: { [id: string]: boolean } = {};
    for (let i = 0; i < edges.length; i++) {
      const edge = edges[i];
      const id = edge.a.id < edge.b.id ? edge.a.id + '|' + edge.b.id : edge.b.id + '|' + edge.a.id;
      if (drawn[id]) continue;
      drawn[id] = true;
      const p1 = this.gridToLocal(edge.a.x, edge.a.y);
      const p2 = this.gridToLocal(edge.b.x, edge.b.y);
      const central = edge.a.x === 2 || edge.a.x === 12 || edge.b.x === 2 || edge.b.x === 12 ||
        edge.a.y === 2 || edge.a.y === 12 || edge.b.y === 2 || edge.b.y === 12;
      if (edge.type === 'rail') {
        g.lineWidth = central ? 9 : 7;
        g.strokeColor = makeColor(24, 46, 50, 235);
        g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
        g.lineWidth = central ? 4 : 3;
        g.strokeColor = makeColor(126, 206, 194, 210);
        g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
      } else {
        g.lineWidth = 2;
        g.strokeColor = makeColor(110, 142, 150, 170);
        g.moveTo(p1.x, p1.y); g.lineTo(p2.x, p2.y); g.stroke();
      }
    }

    for (const key in state.nodes) {
      const node = state.nodes[key];
      if (setupMode && node.side !== 0) continue;
      const p = this.gridToLocal(node.x, node.y);
      const sc = node.side >= 0 ? SIDE_INFO[node.side].color : [150, 170, 180];
      if (node.type === 'camp') {
        drawCircle(g, p.x, p.y, this.cell * 0.30, makeColor(sc[0], sc[1], sc[2], 42), makeColor(sc[0], sc[1], sc[2], 160), 2);
        drawCircle(g, p.x, p.y, this.cell * 0.13, makeColor(sc[0], sc[1], sc[2], 90), null, 0);
      } else if (node.type === 'hq') {
        drawCircle(g, p.x, p.y, this.cell * 0.36, makeColor(246, 205, 110, 55), makeColor(246, 205, 110, 220), 3);
      } else if (node.side < 0) {
        drawCircle(g, p.x, p.y, this.cell * 0.12, null, makeColor(160, 180, 190, 170), 1);
      } else {
        const deployable = setupMode && node.side === 0;
        drawCircle(
          g,
          p.x,
          p.y,
          this.cell * 0.19,
          deployable ? makeColor(sc[0], sc[1], sc[2], 120) : makeColor(18, 38, 46, 210),
          makeColor(sc[0], sc[1], sc[2], 120),
          1.5
        );
      }
      if (setupMode && node.side === 0 && node.type !== 'camp') {
        this.nodeHits.push({ x: p.x, y: p.y, r: this.cell * 0.42, id: node.id });
      }
    }
  }

  private drawHighlights(): void {
    const state = this.state;
    if (!state || this.phase !== 'battle' || !this.selectedPieceId) return;
    const piece = state.pieces[this.selectedPieceId];
    if (!piece || !piece.alive || !piece.nodeId) return;
    const node = state.nodes[piece.nodeId];
    const pp = this.piecePos[piece.id] || this.gridToLocal(node.x, node.y);
    drawCircle(this.g, pp.x, pp.y, this.cell * 0.42, null, makeColor(255, 232, 140, 235), 4);

    for (let i = 0; i < this.legalTargets.length; i++) {
      const target = state.nodes[this.legalTargets[i]];
      const p = this.gridToLocal(target.x, target.y);
      const occupant = occupantPiece(state, target.id);
      if (occupant && !isFriendly(piece.side, occupant.side)) {
        drawCircle(this.g, p.x, p.y, this.cell * 0.43, makeColor(255, 72, 72, 55), makeColor(255, 110, 90, 240), 3);
        this.requestText('×', p.x, p.y, 26, makeColor(255, 180, 150));
      } else {
        drawCircle(this.g, p.x, p.y, this.cell * 0.32, makeColor(96, 226, 150, 70), makeColor(120, 240, 170, 220), 3);
      }
    }
  }

  private drawPieceShape(x: number, y: number, radius: number, rank: RankKey, side: number, hidden: boolean, small: boolean, orientationSide?: number, revealed: boolean = false): void {
    const g = this.g;
    const sc = SIDE_INFO[side].color;
    const info = RANK[rank] || RANK.engineer;
    const orient = orientationSide === undefined ? side : orientationSide;
    let w = radius * 2.2;
    let h = radius * 1.55;
    if (orient === 1 || orient === 3) {
      const tmp = w;
      w = h;
      h = tmp;
    }
    drawRoundRect(g, x - w / 2, y - h / 2 + 2, w, h, 5, makeColor(0, 0, 0, 90), null, 0);
    if (hidden) {
      const dark = makeColor(Math.round(sc[0] * 0.48), Math.round(sc[1] * 0.48), Math.round(sc[2] * 0.48), 255);
      const bright = makeColor(Math.min(255, sc[0] + 70), Math.min(255, sc[1] + 70), Math.min(255, sc[2] + 70), 255);
      drawRoundRect(g, x - w / 2, y - h / 2, w, h, 5, dark, bright, 3);
      return;
    }
    if (rank === 'flag') {
      const bright = makeColor(Math.min(255, sc[0] + 45), Math.min(255, sc[1] + 45), Math.min(255, sc[2] + 45), 255);
      drawRoundRect(g, x - w / 2, y - h / 2, w, h, 5, bright, makeColor(255, 228, 120, 255), 3.5);
      drawRoundRect(g, x - w / 2 + 4, y - h / 2 + 4, w - 8, h - 8, 3, null, makeColor(255, 240, 170, 170), 1);
    } else {
      drawRoundRect(g, x - w / 2, y - h / 2, w, h, 5, makeColor(sc[0], sc[1], sc[2], 245), makeColor(255, 255, 255, 210), 2.5);
    }
    const showText = revealed || ((side === 0 || side === 2) && (rank !== 'flag' || side === 0));
    if (showText) {
      let fontSize = Math.round(radius * (info.short.length > 2 ? 0.58 : 0.82));
      fontSize = Math.min(fontSize, Math.round(w * 0.42));
      if (small) fontSize = Math.round(fontSize * 0.92);
      this.requestText(info.short, x, y + 1, fontSize, makeColor(255, 255, 255));
    }
  }

  private drawPieces(): void {
    const state = this.state;
    if (!state) return;
    for (const id in state.pieces) {
      const piece = state.pieces[id];
      if (!piece.alive || !piece.nodeId) continue;
      const node = state.nodes[piece.nodeId];
      const pos = this.piecePos[id] || this.gridToLocal(node.x, node.y);
      const flagExposed = piece.rank === 'flag' && this.isFlagExposed(piece.side);
      const hidden = piece.side !== 0 && piece.side !== 2 && !flagExposed && !this.showEnemyRanks;
      const orientation = node.side >= 0 ? node.side : piece.side;
      this.drawPieceShape(pos.x, pos.y, this.cell * 0.34, piece.rank, piece.side, hidden, false, orientation, flagExposed || this.showEnemyRanks);
      if (flagExposed) {
        drawCircle(this.g, pos.x, pos.y, this.cell * 0.46, null, makeColor(255, 220, 100, 240), 4);
        this.requestText('军旗', pos.x, pos.y - this.cell * 0.55, 12, makeColor(255, 232, 140));
      }
      if (piece.kills > 0 && !hidden) {
        this.requestText('★' + piece.kills, pos.x, pos.y - this.cell * 0.4, 11, makeColor(255, 220, 120));
      }
    }
  }

  private drawEffects(): void {
    const g = this.g;
    for (let i = 0; i < this.effects.length; i++) {
      const effect = this.effects[i];
      const t = effect.t / effect.dur;
      if (effect.move && (effect.path || (effect.toX !== undefined && effect.toY !== undefined))) {
        let points: { x: number; y: number }[];
        let targetId: string;
        if (effect.path && effect.path.length) {
          points = [];
          for (let j = 0; j < effect.path.length; j++) {
            const n = this.state ? this.state.nodes[effect.path[j]] : null;
            points.push(n ? this.gridToLocal(n.x, n.y) : this.gridToLocal(effect.x, effect.y));
          }
          targetId = effect.path[effect.path.length - 1];
        } else {
          points = [
            this.gridToLocal(effect.x, effect.y),
            this.gridToLocal(effect.toX as number, effect.toY as number)
          ];
          targetId = 'n_' + effect.toX + '_' + effect.toY;
        }
        const p = this.pointOnPolyline(points, t);
        const x = p.x;
        const y = p.y;
        const target = this.state ? this.state.nodes[targetId] : null;
        const orient = target && target.side >= 0 ? target.side : 0;
        const radius = this.cell * 0.34;
        let w = radius * 2.2;
        let h = radius * 1.55;
        if (orient === 1 || orient === 3) {
          const tmp = w;
          w = h;
          h = tmp;
        }
        drawRoundRect(g, x - w / 2, y - h / 2, w, h, 5, makeColor(255, 255, 255, 70), makeColor(effect.color[0], effect.color[1], effect.color[2], 220), 3);
      } else {
        const p = this.gridToLocal(effect.x, effect.y);
        drawCircle(
          g,
          p.x,
          p.y,
          this.cell * (0.3 + t * (effect.big ? 1.2 : 0.7)),
          null,
          makeColor(effect.color[0], effect.color[1], effect.color[2], Math.round(210 * (1 - t))),
          effect.big ? 5 : 3
        );
      }
    }
  }

  private drawHud(): void {
    const state = this.state;
    if (!state) return;
    this.drawSidePanel(-470, 236, 0, '红军 · 你');
    this.drawSidePanel(-470, 92, 2, '绿方 · 盟友');
    this.drawSidePanel(470, 236, 1, '蓝方 · 敌军');
    this.drawSidePanel(470, 92, 3, '黄方 · 敌军');

    const rapid = this.totalAlive() < 20;
    const turnText = (state.turn === 0 ? '你的回合' : SIDE_INFO[state.turn].name + '行动中') +
      ' · ' + Math.ceil(Math.max(0, state.timeLeft)) + 's' + (rapid ? ' · 决战时刻' : '');
    this.requestText(turnText, 0, 316, 20, state.turn === 0 ? makeColor(255, 226, 140) : makeColor(200, 220, 240));
    const barWidth = 340;
    const ratio = Math.max(0, Math.min(1, state.timeLeft / (rapid ? 5 : 10)));
    this.g.fillColor = makeColor(20, 36, 50, 230);
    this.g.rect(-barWidth / 2, 306, barWidth, 8);
    this.g.fill();
    this.g.fillColor = ratio < 0.3 ? makeColor(240, 90, 70) : makeColor(96, 214, 158);
    this.g.rect(-barWidth / 2, 306, barWidth * ratio, 8);
    this.g.fill();

    for (let i = 0; i < Math.min(3, state.logs.length); i++) {
      const log = state.logs[i];
      this.requestText(log.text, 0, -344 + i * 18, 12, makeColor(log.color[0], log.color[1], log.color[2]));
    }

    this.addButton(-545, -330, 150, 44, '返回大厅', () => this.enterMenu(), { color: [52, 62, 78], size: 17 });
    this.addButton(-390, -330, 150, 44, '投降', () => this.finish(false, '你选择了投降'), { color: [120, 54, 58], size: 17 });
    this.addButton(545, -280, 150, 44, this.showEnemyRanks ? '明棋：开' : '明棋：关', () => {
      this.showEnemyRanks = !this.showEnemyRanks;
    }, { color: this.showEnemyRanks ? [46, 116, 92] : [58, 72, 92], size: 17 });
    this.addButton(545, -330, 150, 44, '玩法提示', () => {
      this.addLog('提示：点击己方棋子查看绿色可走点，红色×为可攻击目标；工兵可在铁路任意转弯。', [255, 230, 150]);
    }, { color: [48, 82, 112], size: 17 });
  }

  private drawSidePanel(x: number, y: number, side: number, title: string): void {
    const state = this.state;
    if (!state) return;
    const g = this.g;
    const sc = SIDE_INFO[side].color;
    drawRoundRect(g, x - 132, y - 56, 264, 112, 12, makeColor(12, 30, 46, 225), makeColor(sc[0], sc[1], sc[2], 150), 2);
    drawCircle(g, x - 96, y + 14, 28, makeColor(sc[0], sc[1], sc[2], 230), makeColor(255, 255, 255, 80), 2);
    this.requestText(SIDE_INFO[side].short, x - 96, y + 14, 24, makeColor(255, 255, 255));
    this.requestText(title, x + 6, y + 28, 19, makeColor(Math.min(255, sc[0] + 60), Math.min(255, sc[1] + 60), Math.min(255, sc[2] + 60)));
    let alive = 0;
    const ids = state.sides[side].pieceIds;
    for (let i = 0; i < ids.length; i++) {
      if (state.pieces[ids[i]].alive) alive++;
    }
    const flag = this.findFlag(side);
    this.requestText('存活 ' + alive + '/18   军旗 ' + (flag && flag.alive ? '存活' : '被夺'), x + 6, y - 2, 15, makeColor(188, 210, 230));
    this.requestText('吃子 ' + state.captures[side] + (state.turn === side ? '   ● 当前回合' : ''), x + 6, y - 28, 14, state.turn === side ? makeColor(255, 224, 130) : makeColor(150, 172, 194));
  }

  private drawResult(): void {
    const state = this.state;
    const stats = this.resultStats;
    if (!state || !state.result || !stats) return;
    const g = this.g;
    g.fillColor = makeColor(0, 8, 16, 190);
    g.rect(-this.designWidth / 2, -this.designHeight / 2, this.designWidth, this.designHeight);
    g.fill();

    const result = state.result;
    const isDraw = result.win === null;
    const title = isDraw ? '和 棋' : (result.win ? '胜 利' : '失 败');
    const titleColor = isDraw ? makeColor(220, 226, 235) : (result.win ? makeColor(255, 220, 130) : makeColor(255, 130, 120));
    drawRoundRect(g, -350, -210, 700, 420, 24, makeColor(14, 30, 48, 245), makeColor(titleColor.r, titleColor.g, titleColor.b, 160), 3);
    this.requestText(title, 0, 126, 62, titleColor);
    this.requestText(result.reason, 0, 66, 20, makeColor(210, 228, 242));
    this.requestText('红军吃子 ' + stats.captures + '   ·   盟友吃子 ' + stats.allyCaptures + '   ·   总步数 ' + stats.moves, 0, 12, 18, makeColor(180, 204, 226));
    this.addButton(-150, -104, 220, 56, '再来一局', () => this.startSetup(this.difficulty), { color: [172, 86, 52], size: 22 });
    this.addButton(150, -104, 220, 56, '返回大厅', () => this.enterMenu(), { color: [52, 72, 96], size: 22 });
  }

  private drawDrag(): void {
    if (!this.drag) return;
    this.drawPieceShape(this.drag.x, this.drag.y, 26, this.drag.rank, 0, false, true);
    this.requestText(RANK[this.drag.rank].name, this.drag.x, this.drag.y - 38, 14, makeColor(255, 232, 160));
  }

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

  private onTouchStart(event: cc.Touch): void {
    Sound.unlock();
    this.pointer = this.node.convertToNodeSpaceAR(event.getLocation());
  }

  private onTouchMove(event: cc.Touch): void {
    this.pointer = this.node.convertToNodeSpaceAR(event.getLocation());
  }

  private onTouchEnd(event: cc.Touch): void {
    if (this.moveAnimating) return;
    const location = event.getLocation();
    const p = this.node.convertToNodeSpaceAR(location);
    this.pointer = p;

    for (let i = this.buttons.length - 1; i >= 0; i--) {
      const button = this.buttons[i];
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
      for (let i = this.nodeHits.length - 1; i >= 0; i--) {
        const hit = this.nodeHits[i];
        if (Math.abs(p.x - hit.x) <= hit.r && Math.abs(p.y - hit.y) <= hit.r) {
          targetId = hit.id;
          break;
        }
      }
      if (!targetId) {
        this.mapEditNodeId = null;
        return;
      }
      if (!this.mapEditNodeId) {
        this.mapEditNodeId = targetId;
        return;
      }
      if (this.mapEditNodeId === targetId) {
        this.mapEditNodeId = null;
        return;
      }
      this.cycleMapEdge(this.mapEditNodeId, targetId);
      this.mapEditNodeId = null;
      return;
    }

    if (this.phase === 'setup') {
      const state = this.state;
      const layout = this.playerLayout;
      if (!state || !layout) return;
      let targetNodeId: string | null = null;
      for (let i = this.nodeHits.length - 1; i >= 0; i--) {
        const hit = this.nodeHits[i];
        if (Math.abs(p.x - hit.x) <= hit.r && Math.abs(p.y - hit.y) <= hit.r) {
          targetNodeId = hit.id;
          break;
        }
      }
      if (!targetNodeId) {
        this.selectedPieceId = null;
        return;
      }
      if (state.nodes[targetNodeId].type === 'camp') {
        this.selectedPieceId = null;
        return;
      }
      const targetPiece = occupantPiece(state, targetNodeId);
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
      const tp = this.gridToLocal(target.x, target.y);
      if (Math.abs(p.x - tp.x) <= this.cell * 0.45 && Math.abs(p.y - tp.y) <= this.cell * 0.45) {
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
      const pos = this.piecePos[id] || this.gridToLocal(node.x, node.y);
      if (Math.abs(p.x - pos.x) <= this.cell * 0.42 && Math.abs(p.y - pos.y) <= this.cell * 0.42) {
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

  private onTouchCancel(): void {
    this.drag = null;
  }
}
