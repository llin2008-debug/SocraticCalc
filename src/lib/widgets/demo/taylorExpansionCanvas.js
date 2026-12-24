(function () {
  var rootEl = document.getElementById('teRoot');
  var canvas = document.getElementById('teCanvas');
  var orderSlider = document.getElementById('teOrderSlider');
  var orderValEl = document.getElementById('teOrderVal');
  var probeSlider = document.getElementById('teProbeSlider');
  var probeValEl = document.getElementById('teProbeVal');
  var playBtn = document.getElementById('tePlayBtn');
  var insertBtn = document.getElementById('teInsertBtn');
  var zoomInBtn = document.getElementById('teZoomInBtn');
  var zoomOutBtn = document.getElementById('teZoomOutBtn');
  var resetViewBtn = document.getElementById('teResetViewBtn');
  var legendFxEl = document.getElementById('teLegendFx');
  var legendTnEl = document.getElementById('teLegendTn');
  var domainBadgeEl = document.getElementById('teDomainBadge');
  var statX0El = document.getElementById('teStatX0');
  var statFxEl = document.getElementById('teStatFx');
  var statTnEl = document.getElementById('teStatTn');
  var statErrEl = document.getElementById('teStatErr');
  var statusHintEl = document.getElementById('teStatusHint');
  var fnButtons = document.querySelectorAll('.te-fn-btn');

  if (!canvas || !orderSlider || !probeSlider) return;
  var ctx = canvas.getContext('2d');
  if (!ctx) return;

  var FACTORIALS = [1];
  for (var fi = 1; fi <= 10; fi++) {
    FACTORIALS[fi] = FACTORIALS[fi - 1] * fi;
  }

  var SUBSCRIPTS = ['₀', '₁', '₂', '₃', '₄', '₅', '₆', '₇', '₈', '₉'];

  var FUNCTIONS = {
    sin: {
      label: 'f(x) = sin x',
      view: { xCenter: 0, yCenter: 0, xSpan: 10 },
      probe: { min: -4.5, max: 4.5, step: 0.05, defaultX0: 2.0 },
      evalFx: function (x) {
        return Math.sin(x);
      },
      evalTn: function (x, n) {
        var sum = 0;
        var sign = 1;
        for (var k = 1; k <= n; k += 2) {
          sum += (sign * Math.pow(x, k)) / FACTORIALS[k];
          sign = -sign;
        }
        return sum;
      },
      buildLatex: function (n) {
        var terms = [];
        var sign = 1;
        for (var k = 1; k <= n; k += 2) {
          var body =
            k === 1
              ? 'x'
              : '\\frac{x^{' + k + '}}{' + FACTORIALS[k] + '}';
          if (terms.length === 0) {
            terms.push(body);
          } else {
            terms.push((sign > 0 ? ' + ' : ' - ') + body);
          }
          sign = -sign;
        }
        return 'T_' + n + '(x) = ' + terms.join('');
      }
    },
    exp: {
      label: 'f(x) = eˣ',
      view: { xCenter: 0.2, yCenter: 2.0, xSpan: 7.2 },
      probe: { min: -3.0, max: 3.0, step: 0.05, defaultX0: 1.6 },
      evalFx: function (x) {
        return Math.exp(x);
      },
      evalTn: function (x, n) {
        var sum = 1;
        var term = 1;
        for (var k = 1; k <= n; k++) {
          term *= x / k;
          sum += term;
        }
        return sum;
      },
      buildLatex: function (n) {
        var terms = ['1'];
        for (var k = 1; k <= n; k++) {
          if (k === 1) {
            terms.push(' + x');
          } else {
            terms.push(' + \\frac{x^{' + k + '}}{' + FACTORIALS[k] + '}');
          }
        }
        return 'T_' + n + '(x) = ' + terms.join('');
      }
    },
    ln1p: {
      label: 'f(x) = ln(1+x)',
      view: { xCenter: 0.35, yCenter: 0.0, xSpan: 4.6 },
      probe: { min: -0.95, max: 1.8, step: 0.05, defaultX0: 1.25 },
      evalFx: function (x) {
        return x > -1 ? Math.log(1 + x) : NaN;
      },
      evalTn: function (x, n) {
        var sum = 0;
        var sign = 1;
        for (var k = 1; k <= n; k++) {
          sum += (sign * Math.pow(x, k)) / k;
          sign = -sign;
        }
        return sum;
      },
      buildLatex: function (n) {
        var terms = [];
        var sign = 1;
        for (var k = 1; k <= n; k++) {
          var body =
            k === 1 ? 'x' : '\\frac{x^{' + k + '}}{' + k + '}';
          if (terms.length === 0) {
            terms.push(body);
          } else {
            terms.push((sign > 0 ? ' + ' : ' - ') + body);
          }
          sign = -sign;
        }
        return 'T_' + n + '(x) = ' + terms.join('');
      }
    }
  };

  var currentFnKey = 'sin';
  var currentOrder = 3;
  var currentX0 = FUNCTIONS.sin.probe.defaultX0;
  var view = {
    xCenter: FUNCTIONS.sin.view.xCenter,
    yCenter: FUNCTIONS.sin.view.yCenter,
    xSpan: FUNCTIONS.sin.view.xSpan
  };
  var playTimer = null;
  var playing = false;
  var dragState = null;
  var isPreview = false;
  var canvasMetrics = { w: 400, h: 240, dpr: 1 };

  function readCssRgb(name, fallback) {
    var val = getComputedStyle(document.documentElement)
      .getPropertyValue(name)
      .trim();
    return val || fallback;
  }

  function isDarkMode() {
    return document.documentElement.getAttribute('data-theme-mode') === 'dark';
  }

  function niceStep(rawStep) {
    if (!Number.isFinite(rawStep) || rawStep <= 0) return 1;
    var exp = Math.floor(Math.log10(rawStep));
    var frac = rawStep / Math.pow(10, exp);
    var nice = 1;
    if (frac <= 1.5) nice = 1;
    else if (frac <= 3.5) nice = 2;
    else if (frac <= 7.5) nice = 5;
    else nice = 10;
    return nice * Math.pow(10, exp);
  }

  function formatTick(v) {
    if (Math.abs(v) < 1e-9) return '0';
    if (Math.abs(v) >= 100 || Math.abs(v) < 0.01) return v.toPrecision(2);
    return Number(v.toFixed(2)).toString();
  }

  function formatNum(v) {
    if (!Number.isFinite(v)) return '无定义';
    if (Math.abs(v) >= 1000) return v.toExponential(2);
    return v.toFixed(4);
  }

  function resizeCanvas() {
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
    canvasMetrics = { w: cssW, h: cssH, dpr: dpr };
    return canvasMetrics;
  }

  function getBounds(w, h) {
    var xSpan = Math.max(0.4, Math.min(40, view.xSpan));
    view.xSpan = xSpan;
    var ppu = w / xSpan;
    var ySpan = h / ppu;
    return {
      xMin: view.xCenter - xSpan / 2,
      xMax: view.xCenter + xSpan / 2,
      yMin: view.yCenter - ySpan / 2,
      yMax: view.yCenter + ySpan / 2,
      ppu: ppu
    };
  }

  function toScreenX(x, b, w) {
    return ((x - b.xMin) / (b.xMax - b.xMin)) * w;
  }

  function toScreenY(y, b, h) {
    return h - ((y - b.yMin) / (b.yMax - b.yMin)) * h;
  }

  function updateReadout() {
    var fn = FUNCTIONS[currentFnKey];
    var sub = SUBSCRIPTS[currentOrder] || String(currentOrder);
    if (legendFxEl) legendFxEl.textContent = fn.label;
    if (legendTnEl) legendTnEl.textContent = 'T' + sub + '(x)';
    if (domainBadgeEl) domainBadgeEl.hidden = currentFnKey !== 'ln1p';
    if (orderValEl) orderValEl.textContent = 'n = ' + currentOrder;
    if (probeValEl) probeValEl.textContent = currentX0.toFixed(2);
    if (statX0El) statX0El.textContent = currentX0.toFixed(2);

    var fx = fn.evalFx(currentX0);
    var tn = fn.evalTn(currentX0, currentOrder);
    var err = Number.isFinite(fx) && Number.isFinite(tn) ? Math.abs(fx - tn) : NaN;

    if (statFxEl) statFxEl.textContent = formatNum(fx);
    if (statTnEl) statTnEl.textContent = formatNum(tn);
    if (statErrEl) statErrEl.textContent = formatNum(err);

    if (statusHintEl) {
      if (currentFnKey === 'ln1p') {
        if (currentX0 <= -1) statusHintEl.textContent = '无定义 (x ≤ -1)';
        else if (currentX0 > 1) statusHintEl.textContent = '发散区 (x > 1)';
        else statusHintEl.textContent = '收敛区 (-1 < x ≤ 1)';
      } else if (currentFnKey === 'sin' && currentOrder % 2 === 0) {
        statusHintEl.textContent = '偶次项系数为 0';
      } else {
        statusHintEl.textContent = '';
      }
    }
  }

  function render() {
    var size = resizeCanvas();
    if (!size) return;
    var w = size.w;
    var h = size.h;
    var dpr = size.dpr;
    var b = getBounds(w, h);
    var fn = FUNCTIONS[currentFnKey];

    var dark = isDarkMode();
    var bgRgb = readCssRgb('--color-canvas', dark ? '28 27 24' : '251 249 245');
    var inkRaw = readCssRgb('--color-ink', dark ? '230 224 214' : '28 26 23').replace(/\s+/g, ',');
    var mutedRgb = readCssRgb('--color-muted', dark ? '163 155 143' : '110 103 94');
    var accentRaw = readCssRgb('--color-accent', '166 93 55').replace(/\s+/g, ',');

    var bg = 'rgb(' + bgRgb + ')';
    var inkColor = 'rgb(' + inkRaw + ')';
    var mutedColor = 'rgb(' + mutedRgb + ')';
    var accentColor = 'rgb(' + accentRaw + ')';
    var gridColor = 'rgba(' + inkRaw + ',0.08)';
    var axisColor = 'rgba(' + inkRaw + ',0.45)';
    var errBandFill = 'rgba(' + accentRaw + ',' + (dark ? '0.20' : '0.16') + ')';

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);

    // 1. ln(1+x) 发散区底色提示 (x > 1 与 x <= -1)
    if (currentFnKey === 'ln1p') {
      if (b.xMin < -1) {
        var undefEnd = Math.min(w, toScreenX(-1, b, w));
        ctx.fillStyle = 'rgba(' + inkRaw + ',0.05)';
        ctx.fillRect(0, 0, undefEnd, h);
      }
      if (b.xMax > 1) {
        var divStart = Math.max(0, toScreenX(1, b, w));
        ctx.fillStyle = dark
          ? 'rgba(245, 158, 11, 0.08)'
          : 'rgba(245, 158, 11, 0.07)';
        ctx.fillRect(divStart, 0, w - divStart, h);
      }
    }

    // 2. 动态网格与刻度
    var xStep = niceStep((b.xMax - b.xMin) / Math.max(4, w / 72));
    var yStep = niceStep((b.yMax - b.yMin) / Math.max(3, h / 56));

    ctx.strokeStyle = gridColor;
    ctx.lineWidth = 1;
    var firstX = Math.ceil(b.xMin / xStep) * xStep;
    for (var gx = firstX; gx <= b.xMax; gx += xStep) {
      var sx = toScreenX(gx, b, w);
      ctx.beginPath();
      ctx.moveTo(sx, 0);
      ctx.lineTo(sx, h);
      ctx.stroke();
    }
    var firstY = Math.ceil(b.yMin / yStep) * yStep;
    for (var gy = firstY; gy <= b.yMax; gy += yStep) {
      var sy = toScreenY(gy, b, h);
      ctx.beginPath();
      ctx.moveTo(0, sy);
      ctx.lineTo(w, sy);
      ctx.stroke();
    }

    // 3. 坐标轴
    var axisX = toScreenX(0, b, w);
    var axisY = toScreenY(0, b, h);
    ctx.strokeStyle = axisColor;
    ctx.lineWidth = 1.25;
    if (axisY >= 0 && axisY <= h) {
      ctx.beginPath();
      ctx.moveTo(0, axisY);
      ctx.lineTo(w, axisY);
      ctx.stroke();
    }
    if (axisX >= 0 && axisX <= w) {
      ctx.beginPath();
      ctx.moveTo(axisX, 0);
      ctx.lineTo(axisX, h);
      ctx.stroke();
    }

    // 刻度数字
    ctx.fillStyle = mutedColor;
    ctx.font = '500 10px ui-monospace, SFMono-Regular, monospace';
    var xLabelY = Math.max(12, Math.min(h - 5, axisY + 12));
    for (var lx = firstX; lx <= b.xMax; lx += xStep) {
      if (Math.abs(lx) < xStep * 0.15) continue;
      var lsx = toScreenX(lx, b, w);
      if (lsx < 12 || lsx > w - 16) continue;
      ctx.fillText(formatTick(lx), lsx + 2, xLabelY);
    }
    var yLabelX = Math.max(4, Math.min(w - 28, axisX + 5));
    for (var ly = firstY; ly <= b.yMax; ly += yStep) {
      if (Math.abs(ly) < yStep * 0.15) continue;
      var lsy = toScreenY(ly, b, h);
      if (lsy < 14 || lsy > h - 8) continue;
      ctx.fillText(formatTick(ly), yLabelX, lsy - 3);
    }

    // 4. ln(1+x) 收敛边界虚线 (x = -1 渐近线, x = 1 收敛端点)
    if (currentFnKey === 'ln1p') {
      var asymptoteColor = dark ? '#fb7185' : '#e11d48';
      var boundaryColor = dark ? '#fcd34d' : '#d97706';

      var sxNeg1 = toScreenX(-1, b, w);
      if (sxNeg1 >= -4 && sxNeg1 <= w + 4) {
        ctx.save();
        ctx.strokeStyle = asymptoteColor;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(sxNeg1, 0);
        ctx.lineTo(sxNeg1, h);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!isPreview) {
          ctx.fillStyle = asymptoteColor;
          ctx.font = '600 10px system-ui, sans-serif';
          ctx.fillText('x = -1 渐近线', Math.min(w - 72, Math.max(4, sxNeg1 + 4)), h - 10);
        }
        ctx.restore();
      }

      var sxPos1 = toScreenX(1, b, w);
      if (sxPos1 >= -4 && sxPos1 <= w + 4) {
        ctx.save();
        ctx.strokeStyle = boundaryColor;
        ctx.lineWidth = 1.4;
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(sxPos1, 0);
        ctx.lineTo(sxPos1, h);
        ctx.stroke();
        ctx.setLineDash([]);
        if (!isPreview) {
          ctx.fillStyle = boundaryColor;
          ctx.font = '600 10px system-ui, sans-serif';
          ctx.fillText('x = 1 收敛端点', Math.min(w - 76, Math.max(4, sxPos1 + 4)), h - 10);
        }
        ctx.restore();
      }
    }

    // 5. 采样计算并填充截断误差带
    var samples = Math.min(520, Math.max(240, Math.floor(w * 1.1)));
    var xs = new Array(samples + 1);
    var ysFx = new Array(samples + 1);
    var ysTn = new Array(samples + 1);

    for (var i = 0; i <= samples; i++) {
      var x = b.xMin + ((b.xMax - b.xMin) * i) / samples;
      xs[i] = x;
      ysFx[i] = fn.evalFx(x);
      ysTn[i] = fn.evalTn(x, currentOrder);
    }

    var yClampPad = (b.yMax - b.yMin) * 0.6;
    function clampSy(yVal) {
      var clamped = Math.max(b.yMin - yClampPad, Math.min(b.yMax + yClampPad, yVal));
      return toScreenY(clamped, b, h);
    }

    var segStart = -1;
    function flushBand(startIdx, endIdx) {
      if (endIdx <= startIdx) return;
      ctx.beginPath();
      for (var k = startIdx; k <= endIdx; k++) {
        var bx = toScreenX(xs[k], b, w);
        var by = clampSy(ysFx[k]);
        if (k === startIdx) ctx.moveTo(bx, by);
        else ctx.lineTo(bx, by);
      }
      for (var k2 = endIdx; k2 >= startIdx; k2--) {
        ctx.lineTo(toScreenX(xs[k2], b, w), clampSy(ysTn[k2]));
      }
      ctx.closePath();
      ctx.fill();
    }

    ctx.fillStyle = errBandFill;
    for (var bi = 0; bi <= samples; bi++) {
      var valid = Number.isFinite(ysFx[bi]) && Number.isFinite(ysTn[bi]);
      if (valid && segStart === -1) segStart = bi;
      else if (!valid && segStart !== -1) {
        flushBand(segStart, bi - 1);
        segStart = -1;
      }
    }
    if (segStart !== -1) flushBand(segStart, samples);

    // 6. 原函数高对比实线 f(x)
    ctx.save();
    ctx.strokeStyle = inkColor;
    ctx.lineWidth = 2.0;
    ctx.beginPath();
    var drawingFx = false;
    for (var fi2 = 0; fi2 <= samples; fi2++) {
      var yF = ysFx[fi2];
      if (!Number.isFinite(yF) || Math.abs(yF - view.yCenter) > (b.yMax - b.yMin) * 3) {
        drawingFx = false;
        continue;
      }
      var fxPx = toScreenX(xs[fi2], b, w);
      var fxPy = toScreenY(yF, b, h);
      if (!drawingFx) {
        ctx.moveTo(fxPx, fxPy);
        drawingFx = true;
      } else {
        ctx.lineTo(fxPx, fxPy);
      }
    }
    ctx.stroke();
    ctx.restore();

    // 7. 泰勒逼近曲线 T_n(x)（暖赭石实线）
    ctx.save();
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    var drawingTn = false;
    for (var ti = 0; ti <= samples; ti++) {
      var yT = ysTn[ti];
      if (!Number.isFinite(yT) || Math.abs(yT - view.yCenter) > (b.yMax - b.yMin) * 3) {
        drawingTn = false;
        continue;
      }
      var tnPx = toScreenX(xs[ti], b, w);
      var tnPy = toScreenY(yT, b, h);
      if (!drawingTn) {
        ctx.moveTo(tnPx, tnPy);
        drawingTn = true;
      } else {
        ctx.lineTo(tnPx, tnPy);
      }
    }
    ctx.stroke();
    ctx.restore();

    // 8. 观察点 x₀ 探针与竖直误差线段
    var px0 = toScreenX(currentX0, b, w);
    var pFx = fn.evalFx(currentX0);
    var pTn = fn.evalTn(currentX0, currentOrder);

    if (px0 >= -10 && px0 <= w + 10) {
      ctx.save();
      ctx.strokeStyle = 'rgba(' + accentRaw + ',0.38)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(px0, 0);
      ctx.lineTo(px0, h);
      ctx.stroke();
      ctx.setLineDash([]);

      if (Number.isFinite(pFx) && Number.isFinite(pTn)) {
        var syFx = clampSy(pFx);
        var syTn = clampSy(pTn);
        ctx.strokeStyle = dark ? '#fb7185' : '#e11d48';
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        ctx.moveTo(px0, syFx);
        ctx.lineTo(px0, syTn);
        ctx.stroke();

        // f(x₀) 圆点
        ctx.fillStyle = inkColor;
        ctx.beginPath();
        ctx.arc(px0, toScreenY(pFx, b, h), 4, 0, Math.PI * 2);
        ctx.fill();

        // Tₙ(x₀) 圆点
        ctx.fillStyle = accentColor;
        ctx.beginPath();
        ctx.arc(px0, toScreenY(pTn, b, h), 4, 0, Math.PI * 2);
        ctx.fill();

        // 误差标注标签（非预览模式下显示）
        if (!isPreview) {
          var errVal = Math.abs(pFx - pTn);
          var labelText = '|R|=' + (errVal >= 100 ? errVal.toExponential(1) : errVal.toFixed(3));
          ctx.font = '600 10px ui-monospace, SFMono-Regular, monospace';
          var tw = ctx.measureText(labelText).width;
          var midY = Math.max(24, Math.min(h - 24, (syFx + syTn) / 2));
          var boxX = px0 + 8 + tw + 10 > w ? px0 - tw - 18 : px0 + 8;
          ctx.fillStyle = 'rgba(' + bgRgb.replace(/\s+/g, ',') + ',0.92)';
          ctx.strokeStyle = dark ? 'rgba(251,113,133,0.65)' : 'rgba(225,29,72,0.5)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(boxX, midY - 9, tw + 10, 18, 5);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = dark ? '#fda4af' : '#be123c';
          ctx.fillText(labelText, boxX + 5, midY + 3.5);
        }
      }
      ctx.restore();
    }

    ctx.restore();
    updateReadout();
  }

  function stopPlay() {
    playing = false;
    if (playTimer !== null) {
      clearInterval(playTimer);
      playTimer = null;
    }
    if (playBtn) playBtn.textContent = '逐阶播放';
  }

  function togglePlay() {
    if (playing) {
      stopPlay();
      return;
    }
    playing = true;
    if (playBtn) playBtn.textContent = '暂停';
    playTimer = window.setInterval(function () {
      var next = currentOrder >= 9 ? 1 : currentOrder + 1;
      currentOrder = next;
      orderSlider.value = String(next);
      render();
    }, 750);
  }

  function resetView() {
    var def = FUNCTIONS[currentFnKey].view;
    view.xCenter = def.xCenter;
    view.yCenter = def.yCenter;
    view.xSpan = def.xSpan;
    render();
  }

  function zoomAround(factor, anchorRatioX, anchorRatioY) {
    var w = canvasMetrics.w || 400;
    var h = canvasMetrics.h || 240;
    var before = getBounds(w, h);
    var anchorX = before.xMin + anchorRatioX * (before.xMax - before.xMin);
    var anchorY = before.yMax - anchorRatioY * (before.yMax - before.yMin);

    var nextSpan = Math.max(0.4, Math.min(40, view.xSpan * factor));
    var nextPpu = w / nextSpan;
    var nextYSpan = h / nextPpu;

    view.xSpan = nextSpan;
    view.xCenter = anchorX - (anchorRatioX - 0.5) * nextSpan;
    view.yCenter = anchorY + (anchorRatioY - 0.5) * nextYSpan;
    render();
  }

  function selectFunction(fnKey) {
    if (!FUNCTIONS[fnKey]) return;
    stopPlay();
    currentFnKey = fnKey;
    for (var i = 0; i < fnButtons.length; i++) {
      var btn = fnButtons[i];
      var active = btn.getAttribute('data-fn') === fnKey;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    }
    var cfg = FUNCTIONS[fnKey];
    probeSlider.min = String(cfg.probe.min);
    probeSlider.max = String(cfg.probe.max);
    probeSlider.step = String(cfg.probe.step);
    currentX0 = cfg.probe.defaultX0;
    probeSlider.value = String(currentX0);
    resetView();
  }

  for (var bi = 0; bi < fnButtons.length; bi++) {
    fnButtons[bi].addEventListener('click', function () {
      var key = this.getAttribute('data-fn');
      if (key) selectFunction(key);
    });
  }

  orderSlider.addEventListener('input', function () {
    stopPlay();
    currentOrder = Math.max(1, Math.min(9, Math.round(Number(orderSlider.value) || 1)));
    render();
  });

  probeSlider.addEventListener('input', function () {
    currentX0 = Number(probeSlider.value) || 0;
    render();
  });

  if (playBtn) {
    playBtn.addEventListener('click', togglePlay);
  }

  if (zoomInBtn) {
    zoomInBtn.addEventListener('click', function () {
      zoomAround(1 / 1.28, 0.5, 0.5);
    });
  }
  if (zoomOutBtn) {
    zoomOutBtn.addEventListener('click', function () {
      zoomAround(1.28, 0.5, 0.5);
    });
  }
  if (resetViewBtn) {
    resetViewBtn.addEventListener('click', resetView);
  }

  // 滚轮缩放
  canvas.addEventListener(
    'wheel',
    function (e) {
      e.preventDefault();
      var rect = canvas.getBoundingClientRect();
      var rx = rect.width > 0 ? (e.clientX - rect.left) / rect.width : 0.5;
      var ry = rect.height > 0 ? (e.clientY - rect.top) / rect.height : 0.5;
      var factor = e.deltaY < 0 ? 1 / 1.15 : 1.15;
      zoomAround(factor, rx, ry);
    },
    { passive: false }
  );

  // 指针拖拽平移
  canvas.addEventListener('pointerdown', function (e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    dragState = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      startCenterX: view.xCenter,
      startCenterY: view.yCenter
    };
    canvas.classList.add('is-dragging');
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch (err) {}
  });

  canvas.addEventListener('pointermove', function (e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    var dx = e.clientX - dragState.startX;
    var dy = e.clientY - dragState.startY;
    var ppu = (canvasMetrics.w || 400) / view.xSpan;
    view.xCenter = dragState.startCenterX - dx / ppu;
    view.yCenter = dragState.startCenterY + dy / ppu;
    render();
  });

  function endDrag(e) {
    if (!dragState || e.pointerId !== dragState.pointerId) return;
    dragState = null;
    canvas.classList.remove('is-dragging');
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch (err) {}
  }
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', endDrag);

  if (insertBtn) {
    insertBtn.addEventListener('click', function () {
      var fn = FUNCTIONS[currentFnKey];
      var latex = fn.buildLatex(currentOrder);
      if (
        window.SocraticWidget &&
        typeof window.SocraticWidget.insertLatex === 'function'
      ) {
        window.SocraticWidget.insertLatex(latex);
      }
    });
  }

  if (typeof ResizeObserver === 'function') {
    var ro = new ResizeObserver(function () {
      render();
    });
    if (canvas.parentElement) ro.observe(canvas.parentElement);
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
        if (rootEl) rootEl.classList.add('te-preview');
      } else {
        isPreview = false;
        if (rootEl) rootEl.classList.remove('te-preview');
      }
      render();
    });
  }

  render();
})();
