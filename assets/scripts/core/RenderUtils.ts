/**
 * 基础绘图工具：圆角矩形与圆形，统一封装 fill/stroke 调用。
 */

/** 绘制可选填充与描边的圆角矩形。 */
export function drawRoundRect(
  g: cc.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
  fill: cc.Color | null,
  stroke: cc.Color | null,
  lineWidth: number = 2
): void {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  g.moveTo(x + radius, y);
  g.lineTo(x + w - radius, y);
  g.quadraticCurveTo(x + w, y, x + w, y + radius);
  g.lineTo(x + w, y + h - radius);
  g.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  g.lineTo(x + radius, y + h);
  g.quadraticCurveTo(x, y + h, x, y + h - radius);
  g.lineTo(x, y + radius);
  g.quadraticCurveTo(x, y, x + radius, y);
  g.close();
  if (fill) {
    g.fillColor = fill;
    g.fill();
  }
  if (stroke) {
    g.lineWidth = lineWidth;
    g.strokeColor = stroke;
    g.stroke();
  }
}

/** 绘制可选填充与描边的圆形（行营、大本营与棋子高亮）。 */
export function drawCircle(
  g: cc.Graphics,
  x: number,
  y: number,
  r: number,
  fill: cc.Color | null,
  stroke: cc.Color | null,
  lineWidth: number = 2
): void {
  g.circle(x, y, r);
  if (fill) {
    g.fillColor = fill;
    g.fill();
  }
  if (stroke) {
    g.lineWidth = lineWidth;
    g.strokeColor = stroke;
    g.stroke();
  }
}
