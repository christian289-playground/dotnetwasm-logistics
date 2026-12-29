import { LANE_COLORS } from './scene.js';

/** 레인별 대기 수를 쌓은 면적으로, 분당 처리량을 선으로 그린다. history 한 칸은 1초다. */
export function drawChart(canvas, history) {
  const { clientWidth: width, clientHeight: height } = canvas;
  if (!width) return;
  const ratio = Math.min(devicePixelRatio, 2);
  if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
    canvas.width = Math.round(width * ratio);
    canvas.height = Math.round(height * ratio);
  }
  const g = canvas.getContext('2d');
  g.setTransform(ratio, 0, 0, ratio, 0, 0);
  g.clearRect(0, 0, width, height);
  const left = 26, right = width - 30, top = 10, bottom = height - 20;
  const queueMax = Math.max(8, Math.ceil(Math.max(0, ...history.map(row => row[1] + row[2] + row[3] + row[4] + row[5])) / 4) * 4);
  const rateMax = Math.max(20, Math.ceil(Math.max(0, ...history.map(row => row[0])) / 10) * 10);
  const x = i => right - (history.length - 1 - i) * (right - left) / 119;
  const y = value => bottom - value / queueMax * (bottom - top);

  g.font = '11px system-ui';
  g.fillStyle = '#8f95aa';
  g.strokeStyle = '#2c303d';
  g.lineWidth = 1;
  for (let i = 0; i <= 2; i++) {
    const line = bottom - i / 2 * (bottom - top);
    g.beginPath();
    g.moveTo(left, line);
    g.lineTo(right, line);
    g.stroke();
    g.textAlign = 'right';
    g.fillText(queueMax * i / 2, left - 6, line + 4);
    g.textAlign = 'left';
    g.fillText(rateMax * i / 2, right + 6, line + 4);
  }
  g.fillText('2분 전', left, height - 4);
  g.textAlign = 'right';
  g.fillText('지금', right, height - 4);
  if (history.length < 2) return;

  let base = history.map(() => 0);
  [...LANE_COLORS, '#7d8499'].forEach((color, series) => {
    const next = base.map((value, i) => value + history[i][series + 1]);
    g.beginPath();
    next.forEach((value, i) => g.lineTo(x(i), y(value)));
    for (let i = base.length - 1; i >= 0; i--) g.lineTo(x(i), y(base[i]));
    g.fillStyle = color + 'a6';
    g.fill();
    base = next;
  });
  g.beginPath();
  history.forEach((row, i) => g.lineTo(x(i), bottom - row[0] / rateMax * (bottom - top)));
  g.strokeStyle = '#f4f5fa';
  g.lineWidth = 2;
  g.stroke();
}
