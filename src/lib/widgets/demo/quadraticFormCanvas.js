(function () {
  var slider = document.getElementById('qfSlider');
  var tValEl = document.getElementById('qfTVal');
  var orthoStatsEl = document.getElementById('qfOrthoStats');
  var compStatsEl = document.getElementById('qfCompStats');
  var playBtn = document.getElementById('qfPlayBtn');
  var insertBtn = document.getElementById('qfInsertBtn');
  var cOrtho = document.getElementById('qfCanvasOrtho');
  var cComp = document.getElementById('qfCanvasComp');

  if (!slider || !cOrtho || !cComp) return;

  var ctxOrtho = cOrtho.getContext('2d');
  var ctxComp = cComp.getContext('2d');
  var animId = null;
  var playing = false;
  var playDir = 1;

  // 正交变换：Q = R(theta), theta = atan(1/2) 对应特征向量 (2, 1)/sqrt(5), (-1, 2)/sqrt(5)
  var targetAngle = Math.atan2(1, 2);

  function readCssRgb(name, fallback) {
    var val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  function matOrtho(t) {
    var th = targetAngle * t;
    var c = Math.cos(th);
    var s = Math.sin(th);
    return [c, -s, s, c];
  }

  // 配方法：剪切矩阵 C = [[1, -0.4*t], [0, 1]] (来自 5(x1 + 0.4 x2)^2 + 1.2 x2^2)
  function matComp(t) {
    return [1, -0.65 * t, 0, 1];
  }

  function det2(m) {
    return m[0] * m[3] - m[1] * m[2];
  }

  function angleBetweenCols(m) {
    var v1x = m[0], v1y = m[2];
    var v2x = m[1], v2y = m[3];
    var n1 = Math.hypot(v1x, v1y) || 1;
    var n2 = Math.hypot(v2x, v2y) || 1;
    var cosA = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (n1 * n2)));
    return (Math.acos(cosA) * 180) / Math.PI;
  }

  function applyMat(m, x, y) {
    return [m[0] * x + m[1] * y, m[2] * x + m[3] * y];
  }

  function drawScene(ctx, canvas, m, accentColor, isOrtho) {
    var w = canvas.width;
    var h = canvas.height;
    var cx = w / 2;
    var cy = h / 2;
    var scale = 52;

    var bg = 'rgb(' + readCssRgb('--color-canvas', '251 249 245') + ')';
    var ink = 'rgb(' + readCssRgb('--color-ink', '28 26 23') + ')';
    var inkSoft = 'rgba(' + readCssRgb('--color-ink', '28 26 23').replace(/\s+/g, ',') + ',0.10)';
    var inkGrid = 'rgba(' + readCssRgb('--color-ink', '28 26 23').replace(/\s+/g, ',') + ',0.20)';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 原始浅参考网格
    ctx.strokeStyle = inkSoft;
    ctx.lineWidth = 1;
    for (var r = -4; r <= 4; r++) {
      ctx.beginPath();
      ctx.moveTo(cx + r * scale, 0);
      ctx.lineTo(cx + r * scale, h);
      ctx.stroke();

      ctx.beginPath();
      ctx.moveTo(0, cy - r * scale);
      ctx.lineTo(w, cy - r * scale);
      ctx.stroke();
    }

    // 变换后的坐标网格
    ctx.strokeStyle = isOrtho ? 'rgba(16, 185, 129, 0.34)' : 'rgba(217, 119, 6, 0.34)';
    ctx.lineWidth = 1.25;
    for (var k = -3; k <= 3; k++) {
      var a1 = applyMat(m, k, -3.5);
      var a2 = applyMat(m, k, 3.5);
      ctx.beginPath();
      ctx.moveTo(cx + a1[0] * scale, cy - a1[1] * scale);
      ctx.lineTo(cx + a2[0] * scale, cy - a2[1] * scale);
      ctx.stroke();

      var b1 = applyMat(m, -3.5, k);
      var b2 = applyMat(m, 3.5, k);
      ctx.beginPath();
      ctx.moveTo(cx + b1[0] * scale, cy - b1[1] * scale);
      ctx.lineTo(cx + b2[0] * scale, cy - b2[1] * scale);
      ctx.stroke();
    }

    // 单位正方形变形高亮
    var p0 = applyMat(m, 0, 0);
    var p1 = applyMat(m, 1, 0);
    var p2 = applyMat(m, 1, 1);
    var p3 = applyMat(m, 0, 1);
    ctx.fillStyle = isOrtho ? 'rgba(16, 185, 129, 0.16)' : 'rgba(217, 119, 6, 0.16)';
    ctx.strokeStyle = isOrtho ? 'rgba(16, 185, 129, 0.7)' : 'rgba(217, 119, 6, 0.7)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(cx + p0[0] * scale, cy - p0[1] * scale);
    ctx.lineTo(cx + p1[0] * scale, cy - p1[1] * scale);
    ctx.lineTo(cx + p2[0] * scale, cy - p2[1] * scale);
    ctx.lineTo(cx + p3[0] * scale, cy - p3[1] * scale);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // 等值椭圆 f(x1, x2) = 5x1^2 + 4x1x2 + 2x2^2 = 6（主轴固定作为参考）
    ctx.save();
    ctx.strokeStyle = '#d97706';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    var steps = 90;
    for (var i = 0; i <= steps; i++) {
      var phi = (i / steps) * Math.PI * 2;
      // 特征分解：6 u^2 + 1 v^2 = 6 => u = cos(phi), v = sqrt(6) sin(phi)
      var u = Math.cos(phi);
      var v = Math.sqrt(6) * Math.sin(phi);
      var q0 = Math.cos(targetAngle);
      var s0 = Math.sin(targetAngle);
      var ex = q0 * u - s0 * v;
      var ey = s0 * u + q0 * v;
      var sx = cx + ex * scale;
      var sy = cy - ey * scale;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // 基向量箭头 e1 / e2
    drawVector(ctx, cx, cy, p1[0] * scale, -p1[1] * scale, accentColor, 'e₁');
    drawVector(ctx, cx, cy, p3[0] * scale, -p3[1] * scale, '#059669', 'e₂');

    // 原点
    ctx.fillStyle = ink;
    ctx.beginPath();
    ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // 坐标轴标签
    ctx.fillStyle = inkGrid;
    ctx.font = '11px ui-monospace, monospace';
    ctx.fillText('x₁', w - 18, cy - 6);
    ctx.fillText('x₂', cx + 6, 14);
  }

  function drawVector(ctx, x0, y0, dx, dy, color, label) {
    var x1 = x0 + dx;
    var y1 = y0 + dy;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();

    var ang = Math.atan2(dy, dx);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x1 - 8 * Math.cos(ang - 0.45), y1 - 8 * Math.sin(ang - 0.45));
    ctx.lineTo(x1 - 8 * Math.cos(ang + 0.45), y1 - 8 * Math.sin(ang + 0.45));
    ctx.closePath();
    ctx.fill();

    ctx.font = '700 12px ui-monospace, monospace';
    ctx.fillText(label, x1 + 6, y1 - 4);
    ctx.restore();
  }

  function render() {
    var t = Number(slider.value);
    if (!Number.isFinite(t)) t = 0;
    if (tValEl) tValEl.textContent = 't = ' + t.toFixed(2);

    var mO = matOrtho(t);
    var mC = matComp(t);
    var accent = 'rgb(' + readCssRgb('--color-accent', '166 93 55') + ')';

    drawScene(ctxOrtho, cOrtho, mO, accent, true);
    drawScene(ctxComp, cComp, mC, accent, false);

    if (orthoStatsEl) {
      orthoStatsEl.textContent =
        '夹角 ' + angleBetweenCols(mO).toFixed(1) + '° · det = ' + det2(mO).toFixed(2);
    }
    if (compStatsEl) {
      compStatsEl.textContent =
        '夹角 ' + angleBetweenCols(mC).toFixed(1) + '° · det = ' + det2(mC).toFixed(2);
    }
  }

  function stopAnim() {
    playing = false;
    if (animId !== null) {
      cancelAnimationFrame(animId);
      animId = null;
    }
    if (playBtn) playBtn.textContent = '自动演示';
  }

  function stepAnim() {
    if (!playing) return;
    var cur = Number(slider.value) + playDir * 0.012;
    if (cur >= 1) {
      cur = 1;
      playDir = -1;
    } else if (cur <= 0) {
      cur = 0;
      playDir = 1;
    }
    slider.value = cur.toFixed(3);
    render();
    animId = requestAnimationFrame(stepAnim);
  }

  slider.addEventListener('input', function () {
    stopAnim();
    render();
  });

  if (playBtn) {
    playBtn.addEventListener('click', function () {
      if (playing) {
        stopAnim();
      } else {
        playing = true;
        playBtn.textContent = '暂停演示';
        animId = requestAnimationFrame(stepAnim);
      }
    });
  }

  if (insertBtn) {
    insertBtn.addEventListener('click', function () {
      var t = Number(slider.value).toFixed(2);
      var formula =
        '$$f(x_1, x_2) = 5x_1^2 + 4x_1x_2 + 2x_2^2 \\xrightarrow{t=' +
        t +
        '} \\begin{cases} \\text{正交变换：} 6y_1^2 + y_2^2 \\\\ \\text{配方法：} 5z_1^2 + \\frac{6}{5}z_2^2 \\end{cases}$$';
      if (window.SocraticWidget && typeof window.SocraticWidget.insertLatex === 'function') {
        window.SocraticWidget.insertLatex(formula);
      }
    });
  }

  if (window.SocraticWidget) {
    window.SocraticWidget.onThemeChange(function () {
      render();
    });
    window.SocraticWidget.onInit(function () {
      render();
    });
  }

  render();
})();
