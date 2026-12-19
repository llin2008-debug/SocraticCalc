// 纯递归下降数学表达式解析器（零 eval / 零 new Function）
// 文法：
//   Expr    -> Term (('+' | '-') Term)*
//   Term    -> Unary (('*' | '/') Unary)*
//   Unary   -> ('+' | '-') Unary | Power
//   Power   -> Primary ('^' Unary)?    // 右结合：2^3^2 = 2^(3^2) = 512；一元负号在 Unary 外层：-x^2 = -(x^2)
//   Primary -> Number | Constant | Func '(' Expr ')' | 'x' | '(' Expr ')'

var CONSTANTS = {
  pi: Math.PI,
  e: Math.E
};

var FUNCS = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  asin: Math.asin,
  acos: Math.acos,
  atan: Math.atan,
  sinh: Math.sinh,
  cosh: Math.cosh,
  tanh: Math.tanh,
  ln: Math.log,
  log: Math.log,
  log10: Math.log10 || function (v) { return Math.log(v) / Math.LN10; },
  exp: Math.exp,
  sqrt: Math.sqrt,
  abs: Math.abs,
  floor: Math.floor,
  ceil: Math.ceil,
  sign: Math.sign || function (v) { return v > 0 ? 1 : v < 0 ? -1 : 0; }
};

function tokenize(src) {
  var tokens = [];
  var i = 0;
  var s = String(src || '');
  while (i < s.length) {
    var ch = s[i];
    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r') {
      i += 1;
      continue;
    }
    if ((ch >= '0' && ch <= '9') || ch === '.') {
      var start = i;
      var dotCount = 0;
      while (i < s.length && ((s[i] >= '0' && s[i] <= '9') || s[i] === '.')) {
        if (s[i] === '.') dotCount += 1;
        i += 1;
      }
      if (dotCount > 1) {
        throw new Error('数字格式无效：' + s.slice(start, i));
      }
      var num = Number(s.slice(start, i));
      if (!isFinite(num)) {
        throw new Error('数字溢出：' + s.slice(start, i));
      }
      tokens.push({ type: 'num', value: num });
      continue;
    }
    if ((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || ch === '_') {
      var idStart = i;
      while (
        i < s.length &&
        ((s[i] >= 'a' && s[i] <= 'z') ||
          (s[i] >= 'A' && s[i] <= 'Z') ||
          (s[i] >= '0' && s[i] <= '9') ||
          s[i] === '_')
      ) {
        i += 1;
      }
      tokens.push({ type: 'ident', value: s.slice(idStart, i).toLowerCase() });
      continue;
    }
    if (ch === '+' || ch === '-' || ch === '*' || ch === '/' || ch === '^') {
      tokens.push({ type: 'op', value: ch });
      i += 1;
      continue;
    }
    if (ch === '(') {
      tokens.push({ type: 'lparen', value: '(' });
      i += 1;
      continue;
    }
    if (ch === ')') {
      tokens.push({ type: 'rparen', value: ')' });
      i += 1;
      continue;
    }
    throw new Error('不支持的字符 "' + ch + '"（请使用显式乘法如 2*x）');
  }
  return tokens;
}

function compileExpression(source) {
  var trimmed = String(source || '').trim();
  if (!trimmed) return null;
  var tokens = tokenize(trimmed);
  var pos = 0;

  function peek() {
    return tokens[pos] || null;
  }

  function consume() {
    var t = tokens[pos];
    pos += 1;
    return t;
  }

  function parseExpr() {
    var node = parseTerm();
    while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
      var op = consume().value;
      var right = parseTerm();
      node = { type: 'bin', op: op, left: node, right: right };
    }
    return node;
  }

  function parseTerm() {
    var node = parseUnary();
    while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
      var op = consume().value;
      var right = parseUnary();
      node = { type: 'bin', op: op, left: node, right: right };
    }
    return node;
  }

  function parseUnary() {
    var t = peek();
    if (t && t.type === 'op' && (t.value === '+' || t.value === '-')) {
      var op = consume().value;
      return { type: 'unary', op: op, arg: parseUnary() };
    }
    return parsePower();
  }

  function parsePower() {
    var base = parsePrimary();
    var t = peek();
    if (t && t.type === 'op' && t.value === '^') {
      consume();
      var exp = parseUnary();
      return { type: 'bin', op: '^', left: base, right: exp };
    }
    return base;
  }

  function parsePrimary() {
    var t = peek();
    if (!t) throw new Error('表达式不完整');
    if (t.type === 'num') {
      consume();
      return { type: 'num', value: t.value };
    }
    if (t.type === 'lparen') {
      consume();
      var inner = parseExpr();
      if (!peek() || peek().type !== 'rparen') {
        throw new Error('缺少右括号 )');
      }
      consume();
      return inner;
    }
    if (t.type === 'ident') {
      consume();
      var name = t.value;
      if (peek() && peek().type === 'lparen') {
        if (!Object.prototype.hasOwnProperty.call(FUNCS, name)) {
          throw new Error('未知函数：' + name);
        }
        consume();
        var arg = parseExpr();
        if (!peek() || peek().type !== 'rparen') {
          throw new Error('函数 ' + name + '() 缺少右括号 )');
        }
        consume();
        return { type: 'call', name: name, arg: arg };
      }
      if (name === 'x') {
        return { type: 'var' };
      }
      if (Object.prototype.hasOwnProperty.call(CONSTANTS, name)) {
        return { type: 'num', value: CONSTANTS[name] };
      }
      throw new Error('未知变量或常量 "' + name + '"（仅支持变量 x 与常量 pi, e，乘法请写 *）');
    }
    throw new Error('语法错误，附近符号：' + t.value);
  }

  var ast = parseExpr();
  if (pos < tokens.length) {
    throw new Error('存在多余符号 "' + tokens[pos].value + '"（请确认已使用显式乘法 *）');
  }

  function evalNode(node, x) {
    switch (node.type) {
      case 'num':
        return node.value;
      case 'var':
        return x;
      case 'unary':
        return node.op === '-' ? -evalNode(node.arg, x) : evalNode(node.arg, x);
      case 'bin': {
        var l = evalNode(node.left, x);
        var r = evalNode(node.right, x);
        if (node.op === '+') return l + r;
        if (node.op === '-') return l - r;
        if (node.op === '*') return l * r;
        if (node.op === '/') return r === 0 ? NaN : l / r;
        if (node.op === '^') return Math.pow(l, r);
        return NaN;
      }
      case 'call':
        return FUNCS[node.name](evalNode(node.arg, x));
      default:
        return NaN;
    }
  }

  return function (x) {
    return evalNode(ast, x);
  };
}

var COLORS = ['#a65d37', '#059669', '#d97706'];
var state = {
  expressions: ['sin(x)/x'],
  x0: 0,
  h: 0.2,
  xMin: -6,
  xMax: 6,
  yMin: -2.2,
  yMax: 2.2
};

var compiledFns = [];
var canvas = document.getElementById('fpCanvas');
var ctx = canvas.getContext('2d');
var exprListEl = document.getElementById('fpExprList');
var errorBox = document.getElementById('fpErrorBox');
var x0Input = document.getElementById('fpX0Input');
var hSlider = document.getElementById('fpHSlider');
var hReadout = document.getElementById('fpHReadout');
var slopeReadout = document.getElementById('fpSlopeReadout');
var samplesEl = document.getElementById('fpSamples');
var rangeReadout = document.getElementById('fpRangeReadout');
var addExprBtn = document.getElementById('fpAddExprBtn');

function readColorVar(name, fallback) {
  var raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return raw ? 'rgb(' + raw + ')' : fallback;
}

function readColorVarAlpha(name, alpha, fallback) {
  var raw = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  return raw ? 'rgb(' + raw + ' / ' + alpha + ')' : fallback;
}

function getCurveColor(idx) {
  if (idx === 0) return readColorVar('--color-accent', COLORS[0]);
  return COLORS[idx % COLORS.length];
}

function recompileAll() {
  var errors = [];
  compiledFns = state.expressions.map(function (expr, idx) {
    if (!String(expr || '').trim()) return null;
    try {
      return compileExpression(expr);
    } catch (e) {
      errors.push('f' + (idx + 1) + ': ' + (e && e.message ? e.message : '解析失败'));
      return null;
    }
  });
  if (errors.length > 0) {
    errorBox.hidden = false;
    errorBox.textContent = errors.join('；');
  } else {
    errorBox.hidden = true;
    errorBox.textContent = '';
  }
}

function fmtNum(val) {
  if (!isFinite(val)) return '无定义';
  if (Math.abs(val) < 1e-12) return '0';
  return Number(val.toPrecision(6)).toString();
}

function renderExprInputs() {
  exprListEl.innerHTML = '';
  state.expressions.forEach(function (expr, idx) {
    var row = document.createElement('div');
    row.className = 'fp-expr-row';

    var dot = document.createElement('span');
    dot.className = 'fp-swatch';
    dot.style.backgroundColor = getCurveColor(idx);

    var prefix = document.createElement('span');
    prefix.className = 'fp-expr-prefix';
    prefix.textContent = 'f' + (idx + 1) + '(x)=';

    var input = document.createElement('input');
    input.type = 'text';
    input.className = 'fp-expr-input';
    input.value = expr;
    input.placeholder = '例如 sin(x)/x 或 -x^2';
    input.addEventListener('input', function () {
      state.expressions[idx] = input.value;
      recompileAll();
      drawAll();
      persistState();
    });

    row.appendChild(dot);
    row.appendChild(prefix);
    row.appendChild(input);

    if (state.expressions.length > 1) {
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'fp-btn';
      rm.textContent = '×';
      rm.title = '移除该曲线';
      rm.addEventListener('click', function () {
        state.expressions.splice(idx, 1);
        renderExprInputs();
        recompileAll();
        drawAll();
        persistState();
      });
      row.appendChild(rm);
    }

    exprListEl.appendChild(row);
  });
  addExprBtn.disabled = state.expressions.length >= 3;
}

function drawAll() {
  var rect = canvas.getBoundingClientRect();
  var w = Math.max(240, Math.floor(rect.width));
  var h = Math.max(160, Math.floor(rect.height));
  var dpr = Math.min(window.devicePixelRatio || 1, 2);
  if (canvas.width !== w * dpr || canvas.height !== h * dpr) {
    canvas.width = w * dpr;
    canvas.height = h * dpr;
  }
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  var bg = readColorVar('--color-canvas', '#fbf9f5');
  var gridColor = readColorVarAlpha('--color-ink', 0.08, 'rgba(28,26,23,0.08)');
  var axisColor = readColorVarAlpha('--color-ink', 0.35, 'rgba(28,26,23,0.35)');
  var mutedColor = readColorVar('--color-muted', '#6e675e');

  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  var xSpan = state.xMax - state.xMin;
  var ySpan = state.yMax - state.yMin;
  function toX(x) { return ((x - state.xMin) / xSpan) * w; }
  function toY(y) { return h - ((y - state.yMin) / ySpan) * h; }

  // 网格
  var stepX = Math.pow(10, Math.floor(Math.log10(xSpan / 5)));
  if (xSpan / stepX > 12) stepX *= 2;
  if (xSpan / stepX < 4) stepX /= 2;
  var stepY = Math.pow(10, Math.floor(Math.log10(ySpan / 4)));
  if (ySpan / stepY > 10) stepY *= 2;
  if (ySpan / stepY < 3) stepY /= 2;

  ctx.strokeStyle = gridColor;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (var gx = Math.ceil(state.xMin / stepX) * stepX; gx <= state.xMax; gx += stepX) {
    var px = toX(gx);
    ctx.moveTo(px, 0);
    ctx.lineTo(px, h);
  }
  for (var gy = Math.ceil(state.yMin / stepY) * stepY; gy <= state.yMax; gy += stepY) {
    var py = toY(gy);
    ctx.moveTo(0, py);
    ctx.lineTo(w, py);
  }
  ctx.stroke();

  // 坐标轴
  ctx.strokeStyle = axisColor;
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  if (state.xMin <= 0 && state.xMax >= 0) {
    var axX = toX(0);
    ctx.moveTo(axX, 0);
    ctx.lineTo(axX, h);
  }
  if (state.yMin <= 0 && state.yMax >= 0) {
    var axY = toY(0);
    ctx.moveTo(0, axY);
    ctx.lineTo(w, axY);
  }
  ctx.stroke();

  // 刻度标签
  ctx.fillStyle = mutedColor;
  ctx.font = '10px ui-monospace, monospace';
  var yAxisPos = state.xMin <= 0 && state.xMax >= 0 ? Math.min(Math.max(toX(0) + 4, 4), w - 32) : 4;
  var xAxisPos = state.yMin <= 0 && state.yMax >= 0 ? Math.min(Math.max(toY(0) + 12, 12), h - 4) : h - 4;
  for (var tx = Math.ceil(state.xMin / stepX) * stepX; tx <= state.xMax; tx += stepX) {
    if (Math.abs(tx) < stepX * 0.1) continue;
    ctx.fillText(Number(tx.toPrecision(3)).toString(), toX(tx) + 2, xAxisPos);
  }
  for (var ty = Math.ceil(state.yMin / stepY) * stepY; ty <= state.yMax; ty += stepY) {
    if (Math.abs(ty) < stepY * 0.1) continue;
    ctx.fillText(Number(ty.toPrecision(3)).toString(), yAxisPos, toY(ty) - 2);
  }

  // 绘制曲线
  var samplesCount = Math.max(300, w * 2);
  compiledFns.forEach(function (fn, idx) {
    if (!fn) return;
    ctx.strokeStyle = getCurveColor(idx);
    ctx.lineWidth = idx === 0 ? 2.2 : 1.7;
    ctx.beginPath();
    var drawing = false;
    var prevY = null;
    for (var i = 0; i <= samplesCount; i += 1) {
      var xv = state.xMin + (xSpan * i) / samplesCount;
      var yv = fn(xv);
      if (!isFinite(yv) || Math.abs(yv) > 1e6) {
        drawing = false;
        prevY = null;
        continue;
      }
      var cx = toX(xv);
      var cy = toY(yv);
      if (!drawing || (prevY !== null && Math.abs(cy - prevY) > h * 0.85)) {
        ctx.moveTo(cx, cy);
        drawing = true;
      } else {
        ctx.lineTo(cx, cy);
      }
      prevY = cy;
    }
    ctx.stroke();
  });

  // 观察点 x0 与 x0 + h 动态割线（严守 AC-2：不显示最终极限值结论标签）
  var f1 = compiledFns[0];
  var x0 = state.x0;
  var dh = Math.abs(state.h) < 0.004 ? (state.h < 0 ? -0.004 : 0.004) : state.h;
  var x1 = x0 + dh;
  hReadout.textContent = (dh >= 0 ? '+' : '') + dh.toFixed(3);

  if (f1) {
    var y0 = f1(x0);
    var y1 = f1(x1);
    var slopeText = '—';

    // 观察点虚线
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = readColorVarAlpha('--color-accent', 0.45, 'rgba(166,93,55,0.45)');
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(toX(x0), 0);
    ctx.lineTo(toX(x0), h);
    ctx.stroke();
    ctx.restore();

    if (isFinite(y0) && isFinite(y1)) {
      var slope = (y1 - y0) / (x1 - x0);
      if (isFinite(slope)) {
        slopeText = fmtNum(slope);
        // 割线延长
        ctx.strokeStyle = '#d97706';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(toX(state.xMin), toY(y0 + slope * (state.xMin - x0)));
        ctx.lineTo(toX(state.xMax), toY(y0 + slope * (state.xMax - x0)));
        ctx.stroke();
      }
    }

    if (isFinite(y0)) {
      ctx.fillStyle = getCurveColor(0);
      ctx.beginPath();
      ctx.arc(toX(x0), toY(y0), 4.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // 可去间断点空心提示圆（仅取两侧采样均值定位视觉位置，不输出极限结论数值）
      var yl = f1(x0 - 1e-4);
      var yr = f1(x0 + 1e-4);
      if (isFinite(yl) && isFinite(yr) && Math.abs(yl - yr) < 0.2) {
        ctx.fillStyle = bg;
        ctx.strokeStyle = getCurveColor(0);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(toX(x0), toY((yl + yr) / 2), 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }

    if (isFinite(y1)) {
      ctx.fillStyle = '#d97706';
      ctx.strokeStyle = bg;
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.arc(toX(x1), toY(y1), 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    slopeReadout.textContent = slopeText;
    updateSamplesTable(f1, x0, dh);
  } else {
    slopeReadout.textContent = '—';
    samplesEl.innerHTML = '';
  }

  rangeReadout.textContent =
    'x:[' + fmtNum(state.xMin) + ', ' + fmtNum(state.xMax) + ']';
}

function updateSamplesTable(fn, x0, dh) {
  var offsets = [
    -Math.abs(dh),
    -Math.max(Math.abs(dh) * 0.25, 0.001),
    Math.max(Math.abs(dh) * 0.25, 0.001),
    Math.abs(dh)
  ];
  samplesEl.innerHTML = '';
  offsets.forEach(function (off) {
    var xv = x0 + off;
    var yv = fn(xv);
    var item = document.createElement('div');
    item.className = 'fp-sample-item';
    var kSpan = document.createElement('span');
    kSpan.textContent = 'x=' + Number(xv.toPrecision(5)).toString();
    var vSpan = document.createElement('span');
    vSpan.textContent = 'f₁≈' + fmtNum(yv);
    item.appendChild(kSpan);
    item.appendChild(vSpan);
    samplesEl.appendChild(item);
  });
}

var saveTimer = null;
function persistState() {
  if (!window.SocraticWidget) return;
  if (saveTimer) clearTimeout(saveTimer);
  saveTimer = setTimeout(function () {
    window.SocraticWidget.saveState({
      expressions: state.expressions,
      x0: state.x0,
      h: state.h,
      xMin: state.xMin,
      xMax: state.xMax,
      yMin: state.yMin,
      yMax: state.yMax
    });
  }, 260);
}

// 拖拽平移（仅监听 pointer，不监听 wheel 避免劫持宿主页面滚动）
var dragging = false;
var dragStartX = 0;
var dragStartY = 0;
var dragOrigin = null;

canvas.addEventListener('pointerdown', function (ev) {
  dragging = true;
  dragStartX = ev.clientX;
  dragStartY = ev.clientY;
  dragOrigin = {
    xMin: state.xMin,
    xMax: state.xMax,
    yMin: state.yMin,
    yMax: state.yMax
  };
  try { canvas.setPointerCapture(ev.pointerId); } catch (e) {}
});

canvas.addEventListener('pointermove', function (ev) {
  if (!dragging || !dragOrigin) return;
  var rect = canvas.getBoundingClientRect();
  var dx = ((ev.clientX - dragStartX) / Math.max(1, rect.width)) * (dragOrigin.xMax - dragOrigin.xMin);
  var dy = ((ev.clientY - dragStartY) / Math.max(1, rect.height)) * (dragOrigin.yMax - dragOrigin.yMin);
  state.xMin = dragOrigin.xMin - dx;
  state.xMax = dragOrigin.xMax - dx;
  state.yMin = dragOrigin.yMin + dy;
  state.yMax = dragOrigin.yMax + dy;
  drawAll();
});

function endDrag() {
  if (!dragging) return;
  dragging = false;
  dragOrigin = null;
  persistState();
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

function zoomBy(factor) {
  var cx = (state.xMin + state.xMax) / 2;
  var cy = (state.yMin + state.yMax) / 2;
  var hx = ((state.xMax - state.xMin) / 2) * factor;
  var hy = ((state.yMax - state.yMin) / 2) * factor;
  state.xMin = cx - hx;
  state.xMax = cx + hx;
  state.yMin = cy - hy;
  state.yMax = cy + hy;
  drawAll();
  persistState();
}

document.getElementById('fpZoomInBtn').addEventListener('click', function () { zoomBy(0.7); });
document.getElementById('fpZoomOutBtn').addEventListener('click', function () { zoomBy(1.4); });
document.getElementById('fpResetViewBtn').addEventListener('click', function () {
  state.xMin = -6;
  state.xMax = 6;
  state.yMin = -2.2;
  state.yMax = 2.2;
  drawAll();
  persistState();
});

addExprBtn.addEventListener('click', function () {
  if (state.expressions.length >= 3) return;
  state.expressions.push('x');
  renderExprInputs();
  recompileAll();
  drawAll();
  persistState();
});

x0Input.addEventListener('input', function () {
  var v = Number(x0Input.value);
  if (isFinite(v)) {
    state.x0 = v;
    drawAll();
    persistState();
  }
});

hSlider.addEventListener('input', function () {
  var v = Number(hSlider.value);
  if (isFinite(v)) {
    state.h = v;
    drawAll();
    persistState();
  }
});

document.getElementById('fpInsertBtn').addEventListener('click', function () {
  var expr = state.expressions[0] || 'sin(x)/x';
  var hVal = Math.abs(state.h) < 0.004 ? (state.h < 0 ? -0.004 : 0.004) : state.h;
  var snippet = '我正在观察函数 $f(x)=' + expr + '$ 在 $x_0=' + state.x0 + '$ 附近（当前偏置 $h=' + hVal.toFixed(3) + '$）的变化趋势。';
  if (window.SocraticWidget) {
    window.SocraticWidget.insertLatex(snippet);
  }
});

// 暴露只读自检函数供验证解析器优先级（无 eval，不泄露宿主）
window.__SOCRATIC_FP_EVAL__ = function (expr, x) {
  var fn = compileExpression(expr);
  return fn ? fn(x) : NaN;
};

function applyPayload(data) {
  var p = (data && data.props) || {};
  var s = (data && data.state) || null;
  var src = s && typeof s === 'object' ? s : p;
  if (Array.isArray(src.expressions) && src.expressions.length > 0) {
    state.expressions = src.expressions.slice(0, 3).map(String);
  }
  if (typeof src.x0 === 'number' && isFinite(src.x0)) state.x0 = src.x0;
  if (typeof src.h === 'number' && isFinite(src.h)) state.h = src.h;
  if (typeof src.xMin === 'number' && isFinite(src.xMin)) state.xMin = src.xMin;
  if (typeof src.xMax === 'number' && isFinite(src.xMax)) state.xMax = src.xMax;
  if (typeof src.yMin === 'number' && isFinite(src.yMin)) state.yMin = src.yMin;
  if (typeof src.yMax === 'number' && isFinite(src.yMax)) state.yMax = src.yMax;
  x0Input.value = String(state.x0);
  hSlider.value = String(state.h);
  renderExprInputs();
  recompileAll();
  drawAll();
}

if (window.SocraticWidget) {
  window.SocraticWidget.onInit(applyPayload);
  window.SocraticWidget.onThemeChange(function () {
    renderExprInputs();
    drawAll();
  });
} else {
  applyPayload({});
}

window.addEventListener('resize', drawAll);
