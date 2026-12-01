/**
 * 游戏渲染模块：负责所有界面绘制与命中区域生成。
 *
 * 从 GameView 抽离后，GameView 只保留生命周期、输入处理和回合调度；
 * 本模块不修改游戏状态，只读取 `RenderContext` 并调用注入的 `RenderActions`。
 */
import {
  CENTER, DIFFICULTY, GameState, RANK, RANK_LIST, SIDE_INFO, RankKey, PieceData
} from '../core/Model';
import { isFlagExposed } from '../core/GameLogic';
import { drawCircle, drawRoundRect } from '../core/RenderUtils';
import { lerp, lerpColor, makeColor } from '../core/Model';
import {
  ButtonHit, ButtonOptions, EffectData, NodeHit, PieceAnim, Point,
  RenderContext, ResultStats, TrayHit
} from './ViewTypes';

/** 全部界面绘制器。 */
export class GameRenderer {
  /** 当前帧可点击按钮（GameView 的触摸处理会读取）。 */
  public buttons: ButtonHit[] = [];
  /** 当前帧可点击棋盘点位。 */
  public nodeHits: NodeHit[] = [];
  /** 当前帧棋子托盘命中区域（预留）。 */
  public trayHits: TrayHit[] = [];

  private owner: cc.Node;
  private g: cc.Graphics;
  private labelPool: cc.Label[] = [];
  private labelIndex = 0;
  private cell = 42;
  private boardOffsetY = 0;

  constructor(owner: cc.Node, g: cc.Graphics) {
    this.owner = owner;
    this.g = g;
  }

  // ---------------------------------------------------------------------------
  // 公共入口
  // ---------------------------------------------------------------------------

  /** 每帧渲染入口：清屏 -> 背景 -> 当前界面 -> 拖拽预览。 */
  public render(ctx: RenderContext): void {
    this.g.clear();
    this.buttons = [];
    this.nodeHits = [];
    this.trayHits = [];
    this.labelIndex = 0;
    this.drawBackground();
    if (ctx.phase === 'menu') this.drawMenu(ctx);
    else if (ctx.phase === 'setup') this.drawSetup(ctx);
    else if (ctx.phase === 'mapedit') this.drawMapEdit(ctx);
    else if (ctx.phase === 'battle' || ctx.phase === 'result') {
      this.drawBattle(ctx);
      if (ctx.phase === 'result') {
        // 结算层必须先隐藏战斗 HUD 的文字，否则旧标签会浮在结算面板上方。
        this.hideAllLabels();
        this.buttons = [];
        this.drawResult(ctx);
      }
    }
    if (ctx.drag) this.drawDrag(ctx);
    this.finishText();
  }

  /** 推进特效与棋子移动补间。 */
  public updateAnimations(dt: number, ctx: RenderContext): void {
    for (let i = ctx.effects.length - 1; i >= 0; i--) {
      ctx.effects[i].t += dt;
      if (ctx.effects[i].t >= ctx.effects[i].dur) ctx.effects.splice(i, 1);
    }
    const state = ctx.state;
    if (!state) return;
    for (const id in state.pieces) {
      const piece = state.pieces[id];
      if (!piece.alive || !piece.nodeId) continue;
      const node = state.nodes[piece.nodeId];
      const target = this.gridToLocal(node.x, node.y);
      const anim = ctx.pieceAnims[id];
      if (anim) {
        anim.t += dt;
        const t = Math.min(1, anim.t / anim.dur);
        ctx.piecePos[id] = this.pointOnPolyline(anim.points, t);
        if (t >= 1) delete ctx.pieceAnims[id];
        continue;
      }
      const current = ctx.piecePos[id];
      if (!current) {
        ctx.piecePos[id] = { x: target.x, y: target.y };
      } else {
        current.x = lerp(current.x, target.x, Math.min(1, dt * 16));
        current.y = lerp(current.y, target.y, Math.min(1, dt * 16));
      }
    }
  }

  // ---------------------------------------------------------------------------
  // 基础绘制工具
  // ---------------------------------------------------------------------------

  /** 申请一个文本标签（对象池复用），并放到文字层 z=100。 */
  private requestText(text: string, x: number, y: number, size: number, clr?: cc.Color, align?: number): cc.Label {
    let label = this.labelPool[this.labelIndex];
    if (!label) {
      const node = new cc.Node('Text');
      label = node.addComponent(cc.Label);
      label.fontFamily = 'Arial';
      label.useSystemFont = true;
      this.owner.addChild(node, 100);
      this.labelPool.push(label);
    }
    const labelNode = label.node;
    labelNode.active = true;
    labelNode.angle = 0;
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

  /** 隐藏本帧未使用的标签。 */
  private finishText(): void {
    for (let i = this.labelIndex; i < this.labelPool.length; i++) {
      this.labelPool[i].node.active = false;
    }
  }

  /** 隐藏全部标签（结算界面清场用）。 */
  private hideAllLabels(): void {
    for (let i = 0; i < this.labelPool.length; i++) {
      this.labelPool[i].node.active = false;
    }
    this.labelIndex = 0;
  }

  /** 绘制按钮并注册点击区域。 */
  private addButton(
    ctx: RenderContext,
    x: number, y: number, w: number, h: number, text: string,
    cb: () => void, opts: ButtonOptions = {}
  ): void {
    const base = opts.color || [38, 74, 112];
    const hover = this.pointInRect(ctx.pointer, x, y, w, h);
    const fill = makeColor(
      base[0] + (hover ? 22 : 0),
      base[1] + (hover ? 22 : 0),
      base[2] + (hover ? 22 : 0),
      opts.alpha === undefined ? 235 : opts.alpha
    );
    drawRoundRect(
      this.g,
      x - w / 2, y - h / 2, w, h,
      opts.radius === undefined ? 10 : opts.radius,
      fill, makeColor(255, 255, 255, 60), 1.5
    );
    this.requestText(text, x, y, opts.size || 20, opts.textColor || makeColor(255, 255, 255));
    this.buttons.push({ x: x, y: y, w: w, h: h, cb: cb });
  }

  /** 点是否在矩形内。 */
  private pointInRect(p: cc.Vec2, x: number, y: number, w: number, h: number): boolean {
    return Math.abs(p.x - x) <= w / 2 && Math.abs(p.y - y) <= h / 2;
  }

  /** 棋盘坐标转本地坐标。 */
  private gridToLocal(x: number, y: number): { x: number; y: number } {
    return {
      x: (x - CENTER) * this.cell,
      y: (y - CENTER) * this.cell + this.boardOffsetY
    };
  }

  /** 沿折线按进度 t 取点，用于铁路移动动画。 */
  private pointOnPolyline(points: Point[], t: number): Point {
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

  // ---------------------------------------------------------------------------
  // 背景与各界面
  // ---------------------------------------------------------------------------

  /** 深色渐变背景 + 装饰光斑。 */
  private drawBackground(): void {
    const g = this.g;
    const top = makeColor(9, 20, 38);
    const bottom = makeColor(20, 42, 48);
    const bands = 28;
    const height = 720 / bands;
    for (let i = 0; i < bands; i++) {
      g.fillColor = lerpColor(top, bottom, i / (bands - 1));
      g.rect(-640, 360 - (i + 1) * height, 1280, height + 1);
      g.fill();
    }
    g.fillColor = makeColor(255, 255, 255, 7);
    for (let i = 0; i < 12; i++) {
      g.circle(-560 + (i * 97) % 1120, -320 + (i * 53) % 640, 90 + (i % 3) * 30);
      g.fill();
    }
  }

  /** 地图编辑界面：点击两个点位循环切换道路类型。 */
  private drawMapEdit(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state) return;
    this.cell = 42;
    this.boardOffsetY = 0;
    this.requestText('地图编辑 · 点击两个点位循环切换道路', 0, 336, 24, makeColor(255, 226, 158));
    this.requestText('无 → 公路(一步一步走) → 铁路(可一直直行) → 无', 0, 306, 17, makeColor(180, 218, 240));
    this.requestText(
      '铁路：可一直走；角部斜线可在本方与相邻阵营间往返，之后沿该列直行；同一步已进入他方后不可再斜穿，其余转弯仅工兵可走',
      0, 280, 13, makeColor(150, 180, 205)
    );
    this.drawBoardBase(state, false);
    for (const key in state.nodes) {
      const node = state.nodes[key];
      const p = this.gridToLocal(node.x, node.y);
      this.nodeHits.push({ x: p.x, y: p.y, r: this.cell * 0.44, id: key });
      if (ctx.mapEditNodeId === key) {
        drawCircle(this.g, p.x, p.y, this.cell * 0.46, null, makeColor(255, 232, 140, 240), 4);
      }
    }
    this.addButton(ctx, -430, -330, 180, 44, '保存地图', () => ctx.actions.saveMap(), { color: [52, 110, 92], size: 18 });
    this.addButton(ctx, -220, -330, 180, 44, '恢复默认', () => ctx.actions.resetMap(), { color: [120, 62, 62], size: 18 });
    this.addButton(ctx, 430, -330, 180, 44, '返回大厅', () => ctx.actions.enterMenu(), { color: [52, 72, 96], size: 18 });
  }

  /** 大厅界面：标题、难度选择、进入布阵、地图编辑。 */
  private drawMenu(ctx: RenderContext): void {
    drawRoundRect(this.g, -430, -250, 860, 500, 28, makeColor(12, 28, 48, 225), makeColor(255, 220, 140, 90), 2);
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
      const selected = ctx.difficulty === d;
      const index = d;
      this.addButton(ctx, x, -82, 200, 58, info.name + (selected ? ' ✓' : ''), () => {
        ctx.actions.setDifficulty(index);
      }, { color: selected ? [46, 116, 92] : [38, 70, 104], size: 23 });
      this.requestText(info.desc, x, -124, 14, makeColor(160, 186, 210));
    }
    this.addButton(ctx, 0, -186, 330, 62, '进入布阵', () => ctx.actions.startSetup(ctx.difficulty), { color: [190, 96, 52], size: 26 });
    this.addButton(ctx, 430, -186, 150, 62, '地图编辑', () => ctx.actions.enterMapEdit(), { color: [58, 92, 122], size: 22 });
    this.requestText('红军(你) + 绿方(盟友)  VS  蓝方 + 黄方', 0, -224, 15, makeColor(150, 174, 198));
  }

  /** 布阵界面：只显示本方棋盘，点击两子交换，含预设阵型与记忆布局。 */
  private drawSetup(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state || !ctx.playerLayout) return;
    this.cell = 72;
    this.boardOffsetY = 324;
    this.requestText('布阵阶段 · 18 枚棋子已自动部署完成', 0, 328, 24, makeColor(255, 226, 158));
    this.requestText('只显示己方棋盘 · 点击两枚棋子即可交换位置', 0, 298, 15, makeColor(178, 204, 228));
    this.drawSetupBoard(state);
    this.drawSetupPieces(ctx);
    this.addButton(ctx, -552, 240, 132, 42, '防守阵', () => ctx.actions.applyFormation('defense'), { color: [48, 92, 130], size: 17 });
    this.addButton(ctx, -552, 190, 132, 42, '进攻阵', () => ctx.actions.applyFormation('attack'), { color: [130, 82, 48], size: 17 });
    this.addButton(ctx, -552, 140, 132, 42, '随机阵', () => ctx.actions.applyFormation('random'), { color: [64, 88, 104], size: 17 });
    this.addButton(ctx, 552, 240, 132, 42, '沿用上次', () => ctx.actions.loadSavedLayout(), { color: [64, 88, 104], size: 17 });
    this.addButton(ctx, 552, 190, 132, 42, '默认阵型', () => ctx.actions.resetDefaultLayout(), { color: [110, 62, 70], size: 17 });
    this.addButton(ctx, 552, 140, 132, 42, '返回大厅', () => ctx.actions.enterMenu(), { color: [52, 62, 78], size: 17 });
    const ready = Object.keys(ctx.playerLayout).length === 18;
    this.addButton(ctx, 0, -234, 300, 56, ready ? '完成布阵 · 开始战斗' : '布阵未完成', () => ctx.actions.beginBattle(), {
      color: ready ? [172, 86, 52] : [70, 78, 92], size: 22
    });
    this.requestText('军旗固定大本营 · 地雷和炸弹不可放前线 · 选中棋子后点击另一棋子交换', 0, -196, 14, makeColor(150, 176, 202));
  }

  /** 布阵阶段的棋盘底图（只画本方节点与内部边）。 */
  private drawSetupBoard(state: GameState): void {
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
      if (node.type !== 'camp') this.nodeHits.push({ x: p.x, y: p.y, r: this.cell * 0.42, id: node.id });
    }
  }

  /** 布阵阶段绘制己方棋子，并高亮当前选中子。 */
  private drawSetupPieces(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state) return;
    for (const id in state.pieces) {
      const piece = state.pieces[id];
      if (!piece.alive || piece.side !== 0 || !piece.nodeId) continue;
      const node = state.nodes[piece.nodeId];
      const p = this.gridToLocal(node.x, node.y);
      this.drawPieceShape(p.x, p.y, this.cell * 0.34, piece.rank, piece.side, false, false);
      if (ctx.selectedPieceId === id) {
        drawCircle(this.g, p.x, p.y, this.cell * 0.43, null, makeColor(255, 232, 140, 235), 4);
      }
    }
  }

  /** 对局界面入口：棋盘 -> 高亮 -> 棋子 -> 特效 -> HUD。 */
  private drawBattle(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state) return;
    this.cell = 44;
    this.boardOffsetY = 0;
    this.requestText('极速军棋 · 闪电战', 0, 338, 22, makeColor(255, 226, 158));
    this.drawBoardBase(state, false);
    this.drawHighlights(ctx);
    this.drawPieces(ctx);
    this.drawEffects(ctx);
    this.drawHud(ctx);
  }

  /** 绘制全盘节点、公路与铁路。 */
  private drawBoardBase(state: GameState, setupMode: boolean): void {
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
      if (!edge.b) continue;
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
        drawCircle(g, p.x, p.y, this.cell * 0.19,
          deployable ? makeColor(sc[0], sc[1], sc[2], 120) : makeColor(18, 38, 46, 210),
          makeColor(sc[0], sc[1], sc[2], 120), 1.5);
      }
      if (setupMode && node.side === 0 && node.type !== 'camp') {
        this.nodeHits.push({ x: p.x, y: p.y, r: this.cell * 0.42, id: node.id });
      }
    }
  }

  /** 选中棋子后显示黄圈、绿色可走点与红色攻击标记。 */
  private drawHighlights(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state || ctx.phase !== 'battle' || !ctx.selectedPieceId) return;
    const piece = state.pieces[ctx.selectedPieceId];
    if (!piece || !piece.alive || !piece.nodeId) return;
    const node = state.nodes[piece.nodeId];
    const pp = ctx.piecePos[piece.id] || this.gridToLocal(node.x, node.y);
    drawCircle(this.g, pp.x, pp.y, this.cell * 0.42, null, makeColor(255, 232, 140, 235), 4);
    for (let i = 0; i < ctx.legalTargets.length; i++) {
      const target = state.nodes[ctx.legalTargets[i]];
      const p = this.gridToLocal(target.x, target.y);
      const occupant = state.occupant[target.id] ? state.pieces[state.occupant[target.id]] : null;
      if (occupant && occupant.alive && SIDE_INFO[occupant.side].ally !== piece.side && occupant.side !== piece.side) {
        drawCircle(this.g, p.x, p.y, this.cell * 0.43, makeColor(255, 72, 72, 55), makeColor(255, 110, 90, 240), 3);
        this.requestText('×', p.x, p.y, 26, makeColor(255, 180, 150));
      } else {
        drawCircle(this.g, p.x, p.y, this.cell * 0.32, makeColor(96, 226, 150, 70), makeColor(120, 240, 170, 220), 3);
      }
    }
  }

  /** 绘制单个棋子：暗棋背面、军衔文字、阵营形状与朝向。 */
  private drawPieceShape(
    x: number, y: number, radius: number, rank: RankKey, side: number,
    hidden: boolean, small: boolean, orientationSide?: number, revealed: boolean = false
  ): void {
    const g = this.g;
    const sc = SIDE_INFO[side].color;
    const info = RANK[rank] || RANK.engineer;
    const orient = orientationSide === undefined ? side : orientationSide;
    let w = radius * 2.2;
    let h = radius * 1.55;
    if (orient === 1 || orient === 3) {
      const tmp = w; w = h; h = tmp;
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
      const isFlagText = rank === 'flag';
      let fontSize = isFlagText
        ? Math.round(radius * 1.05)
        : Math.round(radius * (info.short.length > 2 ? 0.58 : 0.82));
      // 左右两侧棋子会旋转 90/-90 度，按较长边限制字号，避免文字被裁切。
      fontSize = Math.min(fontSize, Math.round(Math.max(w, h) * (isFlagText ? 0.55 : 0.42)));
      if (small) fontSize = Math.round(fontSize * 0.92);
      const clr = isFlagText ? makeColor(92, 48, 12) : makeColor(255, 255, 255);
      const label = this.requestText(info.short, x, y + 1, fontSize, clr);
      // 右方(1)顺时针 90°，左方(3)逆时针 90°；其余阵营保持水平。
      if (orient === 1) label.node.angle = 90;
      else if (orient === 3) label.node.angle = -90;
    }
  }

  /** 绘制全部棋子；明棋模式或军旗暴露时显示敌方军衔。 */
  private drawPieces(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state) return;
    for (const id in state.pieces) {
      const piece = state.pieces[id];
      if (!piece.alive || !piece.nodeId) continue;
      const node = state.nodes[piece.nodeId];
      const pos = ctx.piecePos[id] || this.gridToLocal(node.x, node.y);
      const flagExposed = piece.rank === 'flag' && isFlagExposed(state, piece.side);
      const hidden = piece.side !== 0 && piece.side !== 2 && !flagExposed && !ctx.showEnemyRanks;
      const orientation = node.side >= 0 ? node.side : piece.side;
      this.drawPieceShape(pos.x, pos.y, this.cell * 0.34, piece.rank, piece.side, hidden, false, orientation, flagExposed || ctx.showEnemyRanks);
      if (flagExposed) {
        drawCircle(this.g, pos.x, pos.y, this.cell * 0.46, null, makeColor(255, 220, 100, 240), 4);
      }
      if (piece.kills > 0 && !hidden) {
        this.requestText('★' + piece.kills, pos.x, pos.y - this.cell * 0.4, 11, makeColor(255, 220, 120));
      }
    }
  }

  /** 绘制吃子/夺旗的爆炸光圈（移动过程只绘制棋子本身，不再画残影）。 */
  private drawEffects(ctx: RenderContext): void {
    const g = this.g;
    for (let i = 0; i < ctx.effects.length; i++) {
      const effect = ctx.effects[i];
      const t = effect.t / effect.dur;
      const p = this.gridToLocal(effect.x, effect.y);
      drawCircle(g, p.x, p.y, this.cell * (0.3 + t * (effect.big ? 1.2 : 0.7)), null,
        makeColor(effect.color[0], effect.color[1], effect.color[2], Math.round(210 * (1 - t))), effect.big ? 5 : 3);
    }
  }

  /** 对局 HUD：四角信息栏、倒计时、日志与操作按钮。 */
  private drawHud(ctx: RenderContext): void {
    const state = ctx.state;
    if (!state) return;
    this.drawSidePanel(ctx, -470, 236, 0, '红军 · 你');
    this.drawSidePanel(ctx, -470, 92, 2, '绿方 · 盟友');
    this.drawSidePanel(ctx, 470, 236, 1, '蓝方 · 敌军');
    this.drawSidePanel(ctx, 470, 92, 3, '黄方 · 敌军');

    let aliveTotal = 0;
    for (const id in state.pieces) if (state.pieces[id].alive) aliveTotal++;
    const rapid = aliveTotal < 20;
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

    this.addButton(ctx, -545, -330, 150, 44, '返回大厅', () => ctx.actions.enterMenu(), { color: [52, 62, 78], size: 17 });
    this.addButton(ctx, -390, -330, 150, 44, '投降', () => ctx.actions.surrender(), { color: [120, 54, 58], size: 17 });
    this.addButton(ctx, 545, -280, 150, 44, ctx.showEnemyRanks ? '明棋：开' : '明棋：关', () => ctx.actions.toggleOpenHand(), {
      color: ctx.showEnemyRanks ? [46, 116, 92] : [58, 72, 92], size: 17
    });
    this.addButton(ctx, 545, -330, 150, 44, '玩法提示', () => ctx.actions.addHint(), { color: [48, 82, 112], size: 17 });
  }

  /** 单个阵营信息面板。 */
  private drawSidePanel(ctx: RenderContext, x: number, y: number, side: number, title: string): void {
    const state = ctx.state;
    if (!state) return;
    const g = this.g;
    const sc = SIDE_INFO[side].color;
    drawRoundRect(g, x - 132, y - 56, 264, 112, 12, makeColor(12, 30, 46, 225), makeColor(sc[0], sc[1], sc[2], 150), 2);
    drawCircle(g, x - 96, y + 14, 28, makeColor(sc[0], sc[1], sc[2], 230), makeColor(255, 255, 255, 80), 2);
    this.requestText(SIDE_INFO[side].short, x - 96, y + 14, 24, makeColor(255, 255, 255));
    this.requestText(title, x + 6, y + 28, 19, makeColor(Math.min(255, sc[0] + 60), Math.min(255, sc[1] + 60), Math.min(255, sc[2] + 60)));
    let alive = 0;
    const ids = state.sides[side].pieceIds;
    for (let i = 0; i < ids.length; i++) if (state.pieces[ids[i]].alive) alive++;
    const flag = this.findFlagForPanel(state, side);
    this.requestText('存活 ' + alive + '/18   军旗 ' + (flag && flag.alive ? '存活' : '被夺'), x + 6, y - 2, 15, makeColor(188, 210, 230));
    this.requestText('吃子 ' + state.captures[side] + (state.turn === side ? '   ● 当前回合' : ''), x + 6, y - 28, 14,
      state.turn === side ? makeColor(255, 224, 130) : makeColor(150, 172, 194));
  }

  /** 面板中查询军旗（避免渲染层反向依赖输入层）。 */
  private findFlagForPanel(state: GameState, side: number): PieceData | null {
    const ids = state.sides[side].pieceIds;
    for (let i = 0; i < ids.length; i++) {
      const piece = state.pieces[ids[i]];
      if (piece && piece.rank === 'flag') return piece;
    }
    return null;
  }

  /** 结算界面：遮罩 + 胜负面板 + 统计 + 再来一局/返回大厅。 */
  private drawResult(ctx: RenderContext): void {
    const state = ctx.state;
    const stats = ctx.resultStats;
    if (!state || !state.result || !stats) return;
    const g = this.g;
    g.fillColor = makeColor(0, 8, 16, 190);
    g.rect(-640, -360, 1280, 720);
    g.fill();
    const result = state.result;
    const isDraw = result.win === null;
    const title = isDraw ? '和 棋' : (result.win ? '胜 利' : '失 败');
    const titleColor = isDraw ? makeColor(220, 226, 235) : (result.win ? makeColor(255, 220, 130) : makeColor(255, 130, 120));
    drawRoundRect(g, -350, -210, 700, 420, 24, makeColor(14, 30, 48, 245), makeColor(titleColor.r, titleColor.g, titleColor.b, 160), 3);
    this.requestText(title, 0, 126, 62, titleColor);
    this.requestText(result.reason, 0, 66, 20, makeColor(210, 228, 242));
    this.requestText('红军吃子 ' + stats.captures + '   ·   盟友吃子 ' + stats.allyCaptures + '   ·   总步数 ' + stats.moves,
      0, 12, 18, makeColor(180, 204, 226));
    this.addButton(ctx, -150, -104, 220, 56, '再来一局', () => ctx.actions.startSetup(ctx.difficulty), { color: [172, 86, 52], size: 22 });
    this.addButton(ctx, 150, -104, 220, 56, '返回大厅', () => ctx.actions.enterMenu(), { color: [52, 72, 96], size: 22 });
  }

  /** 拖拽预览（预留功能）。 */
  private drawDrag(ctx: RenderContext): void {
    if (!ctx.drag) return;
    this.drawPieceShape(ctx.drag.x, ctx.drag.y, 26, ctx.drag.rank, 0, false, true);
    this.requestText(RANK[ctx.drag.rank].name, ctx.drag.x, ctx.drag.y - 38, 14, makeColor(255, 232, 160));
  }
}
