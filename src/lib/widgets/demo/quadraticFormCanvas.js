(function () {
  var rootEl = document.getElementById('qfRoot');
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
  var isPreview = false;

  // 原二次型 f(x1, x2) = 5x1^2 + 4x1x2 + 2x2^2 = 6
  // A = [[5, 2], [2, 2]]，特征值 λ1 = 6（短半轴 1）, λ2 = 1（长半轴 sqrt(6)）
  // 对应单位特征向量 v1 = (2, 1)/sqrt(5), v2 = (-1, 2)/sqrt(5)，倾角 theta = atan2(1, 2)
  var targetAngle = Math.atan2(1, 2);
  var invSqrt5 = 1 / Math.sqrt(5);
  var v1x = 2 * invSqrt5;
  var v1y = 1 * invSqrt5;
  var v2x = -1 * invSqrt5;
  var v2y = 2 * invSqrt5;
  var semiShort = 1;
  var semiLong = Math.sqrt(6);

  function readCssRgb(name, fallback) {
    var val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    return val || fallback;
  }

  // 正交变换：y = Q^T x，随 t 从 I 刚体旋转到 R(-theta)，使椭圆主轴与固定 (y1, y2) 轴重合
  function matOrtho(t) {
    var th = -targetAngle * t;
    var c = Math.cos(th);
    var s = Math.sin(th);
    return [c, -s, s, c];
  }

  // 配方法：5x1^2 + 4x1x2 + 2x2^2 = 3x1^2 + 2(x1 + x2)^2 = 3y1^2 + 2y2^2
  // 线性变换 y = C^{-1} x = [[1, 0], [t, 1]] x（det = 1 严格可逆，消除交叉项但不保形）
  function matComp(t) {
    return [1, 0, t, 1];
  }

  function applyMat(m, x, y) {
    return [m[0] * x + m[1] * y, m[2] * x + m[3] * y];
  }

  function angleBetweenVectors(ax, ay, bx, by) {
    var na = Math.hypot(ax, ay) || 1;
    var nb = Math.hypot(bx, by) || 1;
    var cosA = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (na * nb)));
    return (Math.acos(cosA) * 180) / Math.PI;
  }

  // 由变换后二次型矩阵 B = M^{-T} A M^{-1} 计算椭圆当前解析半轴长度
  function ellipseSemiAxes(m) {
    var det = m[0] * m[3] - m[1] * m[2];
    var i00 = m[3] / det;
    var i01 = -m[1] / det;
    var i10 = -m[2] / det;
    var i11 = m[0] / det;
    // B = inv(M)^T * [[5, 2], [2, 2]] * inv(M)
    var a00 = 5 * i00 + 2 * i10;
    var a01 = 5 * i01 + 2 * i11;
    var a10 = 2 * i00 + 2 * i10;
    var a11 = 2 * i01 + 2 * i11;

    var b00 = i00 * a00 + i10 * a10;
    var b01 = i00 * a01 + i10 * a11;
    var b11 = i01 * a01 + i11 * a11;

    var tr = b00 + b11;
    var d = b00 * b11 - b01 * b01;
    var disc = Math.sqrt(Math.max(0, tr * tr - 4 * d));
    var lMax = (tr + disc) / 2;
    var lMin = (tr - disc) / 2;
    return [Math.sqrt(6 / lMax), Math.sqrt(6 / lMin)];
  }

  function resizeCanvas(canvas) {
    var wrap = canvas.parentElement;
    if (!wrap) return null;
    var rect = wrap.getBoundingClientRect();
    var cssW = Math.max(120, Math.floor(rect.width));
    var cssH = Math.max(90, Math.floor(rect.height));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var targetW = Math.floor(cssW * dpr);
    var targetH = Math.floor(cssH * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    return { w: cssW, h: cssH, dpr: dpr };
  }

  function drawScene(ctx, canvas, m, isOrtho) {
    var size = resizeCanvas(canvas);
    if (!size) return;
    var w = size.w;
    var h = size.h;
    var cx = w / 2;
    var cy = h / 2;
    var scale = Math.min(w, h) / 6.0;

    ctx.save();
    ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);

    var bg = 'rgb(' + readCssRgb('--color-canvas', '251 249 245') + ')';
    var inkRaw = readCssRgb('--color-ink', '28 26 23').replace(/\s+/g, ',');
    var inkMuted = 'rgb(' + readCssRgb('--color-muted', '110 103 94') + ')';
    var gridColor = 'rgba(' + inkRaw + ',0.09)';
    var axisColor = 'rgba(' + inkRaw + ',0.42)';
    var ghostColor = 'rgba(' + inkRaw + ',0.22)';

    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 1. 固定标准浅灰网格（全程静止不动）
    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    var maxCol = Math.ceil(w / (2 * scale)) + 1;
    var maxRow = Math.ceil(h / (2 * scale)) + 1;
    for (var gx = -maxCol; gx <= maxCol; gx++) {
      var px = cx + gx * scale;
      ctx.beginPath();
      ctx.moveTo(px, 0);
      ctx.lineTo(px, h);
      ctx.stroke();
    }
    for (var gy = -maxRow; gy <= maxRow; gy++) {
      var py = cy - gy * scale;
      ctx.beginPath();
      ctx.moveTo(0, py);
      ctx.lineTo(w, py);
      ctx.stroke();
    }

    // 2. 固定水平/垂直标准坐标轴 y1, y2（全程静止不动）
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(6, cy);
    ctx.lineTo(w - 6, cy);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, 6);
    ctx.lineTo(cx, h - 6);
    ctx.stroke();

    // 3. 原始斜椭圆淡虚线轮廓（对照起点）
    ctx.save();
    ctx.strokeStyle = ghostColor;
    ctx.lineWidth = 1.2;
    ctx.setLineDash([4, 4]);
    ctx.beginPath();
    var steps = 96;
    for (var g = 0; g <= steps; g++) {
      var phiG = (g / steps) * Math.PI * 2;
      var uG = semiShort * Math.cos(phiG);
      var vG = semiLong * Math.sin(phiG);
      var ox = v1x * uG + v2x * vG;
      var oy = v1y * uG + v2y * vG;
      var sxG = cx + ox * scale;
      var syG = cy - oy * scale;
      if (g === 0) ctx.moveTo(sxG, syG);
      else ctx.lineTo(sxG, syG);
    }
    ctx.closePath();
    ctx.stroke();
    ctx.restore();

    // 4. 变换后的椭圆本体（随 t 平滑旋转或剪切变形）
    var strokeMain = isOrtho ? '#059669' : '#d97706';
    var fillMain = isOrtho
      ? 'rgba(16, 185, 129, 0.14)'
      : 'rgba(245, 158, 11, 0.16)';

    ctx.save();
    ctx.fillStyle = fillMain;
    ctx.strokeStyle = strokeMain;
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    for (var i = 0; i <= steps; i++) {
      var phi = (i / steps) * Math.PI * 2;
      var u = semiShort * Math.cos(phi);
      var v = semiLong * Math.sin(phi);
      var x0 = v1x * u + v2x * v;
      var y0 = v1y * u + v2y * v;
      var tp = applyMat(m, x0, y0);
      var sx = cx + tp[0] * scale;
      var sy = cy - tp[1] * scale;
      if (i === 0) ctx.moveTo(sx, sy);
      else ctx.lineTo(sx, sy);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // 5. 原主轴十字虚线随变换同步运动（直观呈现 90° 保持 vs 角度畸变）
    var a1Neg = applyMat(m, -semiShort * v1x, -semiShort * v1y);
    var a1Pos = applyMat(m, semiShort * v1x, semiShort * v1y);
    var a2Neg = applyMat(m, -semiLong * v2x, -semiLong * v2y);
    var a2Pos = applyMat(m, semiLong * v2x, semiLong * v2y);

    var accent = 'rgb(' + readCssRgb('--color-accent', '166 93 55') + ')';
    ctx.save();
    ctx.setLineDash([5, 3]);
    ctx.lineWidth = 1.7;
    ctx.strokeStyle = accent;
    ctx.beginPath();
    ctx.moveTo(cx + a1Neg[0] * scale, cy - a1Neg[1] * scale);
    ctx.lineTo(cx + a1Pos[0] * scale, cy - a1Pos[1] * scale);
    ctx.stroke();

    ctx.strokeStyle = strokeMain;
    ctx.beginPath();
    ctx.moveTo(cx + a2Neg[0] * scale, cy - a2Neg[1] * scale);
    ctx.lineTo(cx + a2Pos[0] * scale, cy - a2Pos[1] * scale);
    ctx.stroke();
    ctx.restore();

    // 端点圆点
    var pts = [a1Neg, a1Pos, a2Neg, a2Pos];
    for (var p = 0; p < pts.length; p++) {
      ctx.fillStyle = p < 2 ? accent : strokeMain;
      ctx.beginPath();
      ctx.arc(cx + pts[p][0] * scale, cy - pts[p][1] * scale, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. 原点夹角标记：正交画直角符号，配方画实际夹角弧线
    var u1 = applyMat(m, v1x, v1y);
    var u2 = applyMat(m, v2x, v2y);
    var ang1 = Math.atan2(-u1[1], u1[0]);
    var ang2 = Math.atan2(-u2[1], u2[0]);
    var rMark = Math.max(9, Math.min(14, scale * 0.34));
    ctx.save();
    ctx.strokeStyle = isOrtho ? '#059669' : '#d97706';
    ctx.lineWidth = 1.4;
    if (isOrtho) {
      var n1 = Math.hypot(u1[0], u1[1]) || 1;
      var n2 = Math.hypot(u2[0], u2[1]) || 1;
      var d1x = (u1[0] / n1) * rMark;
      var d1y = (-u1[1] / n1) * rMark;
      var d2x = (u2[0] / n2) * rMark;
      var d2y = (-u2[1] / n2) * rMark;
      ctx.beginPath();
      ctx.moveTo(cx + d1x, cy + d1y);
      ctx.lineTo(cx + d1x + d2x, cy + d1y + d2y);
      ctx.lineTo(cx + d2x, cy + d2y);
      ctx.stroke();
    } else {
      var diff = ang2 - ang1;
      while (diff <= -Math.PI) diff += Math.PI * 2;
      while (diff > Math.PI) diff -= Math.PI * 2;
      ctx.beginPath();
      ctx.arc(cx, cy, rMark, ang1, ang1 + diff, diff < 0);
      ctx.stroke();
    }
    ctx.restore();

    // 原点
    ctx.fillStyle = 'rgb(' + inkRaw + ')';
    ctx.beginPath();
    ctx.arc(cx, cy, 2.5, 0, Math.PI * 2);
    ctx.fill();

    // 坐标轴标签
    ctx.fillStyle = inkMuted;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText('y₁', w - 16, cy - 5);
    ctx.fillText('y₂', cx + 5, 12);

    ctx.restore();
  }

  function render() {
    var t = Number(slider.value);
    if (!Number.isFinite(t)) t = 0;
    if (tValEl) tValEl.textContent = 't = ' + t.toFixed(2);

    var mO = matOrtho(t);
    var mC = matComp(t);

    drawScene(ctxOrtho, cOrtho, mO, true);
    drawScene(ctxComp, cComp, mC, false);

    if (orthoStatsEl) {
      var u1O = applyMat(mO, v1x, v1y);
      var u2O = applyMat(mO, v2x, v2y);
      var angO = angleBetweenVectors(u1O[0], u1O[1], u2O[0], u2O[1]);
      var axO = ellipseSemiAxes(mO);
      orthoStatsEl.textContent =
        '夹角 ' +
        angO.toFixed(1) +
        '° · 半轴 ' +
        axO[0].toFixed(2) +
        '/' +
        axO[1].toFixed(2);
    }
    if (compStatsEl) {
      var u1C = applyMat(mC, v1x, v1y);
      var u2C = applyMat(mC, v2x, v2y);
      var angC = angleBetweenVectors(u1C[0], u1C[1], u2C[0], u2C[1]);
      var axC = ellipseSemiAxes(mC);
      compStatsEl.textContent =
        '夹角 ' +
        angC.toFixed(1) +
        '° · 半轴 ' +
        axC[0].toFixed(2) +
        '/' +
        axC[1].toFixed(2);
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
        '$$f(x_1, x_2) = 5x_1^2 + 4x_1x_2 + 2x_2^2 = 6 \\xrightarrow{t=' +
        t +
        '} \\begin{cases} \\text{正交变换：} 6y_1^2 + y_2^2 = 6 \\\\ \\text{配方法：} 3y_1^2 + 2y_2^2 = 6 \\end{cases}$$';
      if (
        window.SocraticWidget &&
        typeof window.SocraticWidget.insertLatex === 'function'
      ) {
        window.SocraticWidget.insertLatex(formula);
      }
    });
  }

  if (typeof ResizeObserver === 'function') {
    var ro = new ResizeObserver(function () {
      render();
    });
    if (cOrtho.parentElement) ro.observe(cOrtho.parentElement);
    if (cComp.parentElement) ro.observe(cComp.parentElement);
  } else {
    window.addEventListener('resize', render);
  }

  if (window.SocraticWidget) {
    window.SocraticWidget.onThemeChange(function () {
      render();
    });
    window.SocraticWidget.onInit(function (info) {
      if (info && info.props && info.props.preview === true) {
        isPreview = true;
        if (rootEl) rootEl.classList.add('qf-preview');
      } else if (rootEl) {
        rootEl.classList.remove('qf-preview');
      }
      render();
    });
  }

  render();
})();
