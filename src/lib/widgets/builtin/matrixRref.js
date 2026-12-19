// 精确 BigInt 有理数运算（避免 JS 浮点 0.3333333333333333 / -0 / 1e-16）
// 严守 AC-2：仅提供手动初等行变换（交换/倍乘/倍加）与撤销，绝不提供一键化简到 RREF 按钮

function absBig(a) {
  return a < 0n ? -a : a;
}

function gcdBig(a, b) {
  var x = absBig(a);
  var y = absBig(b);
  while (y !== 0n) {
    var t = x % y;
    x = y;
    y = t;
  }
  return x === 0n ? 1n : x;
}

function makeRat(n, d) {
  var num = BigInt(n);
  var den = BigInt(d);
  if (den === 0n) throw new Error('分母不能为 0');
  if (num === 0n) return { n: 0n, d: 1n };
  if (den < 0n) {
    num = -num;
    den = -den;
  }
  var g = gcdBig(num, den);
  return { n: num / g, d: den / g };
}

function addRat(a, b) {
  return makeRat(a.n * b.d + b.n * a.d, a.d * b.d);
}

function mulRat(a, b) {
  return makeRat(a.n * b.n, a.d * b.d);
}

function parseRat(raw) {
  var s = String(raw == null ? '' : raw).trim();
  if (!s) return makeRat(0n, 1n);
  if (s.indexOf('/') !== -1) {
    var parts = s.split('/');
    if (parts.length !== 2) throw new Error('分数格式无效：' + s);
    var p = parts[0].trim();
    var q = parts[1].trim();
    if (!/^[+-]?\d+$/.test(p) || !/^[+-]?\d+$/.test(q)) {
      throw new Error('分数仅支持整数分子/分母：' + s);
    }
    return makeRat(BigInt(p), BigInt(q));
  }
  if (/^[+-]?\d+$/.test(s)) {
    return makeRat(BigInt(s), 1n);
  }
  if (/^[+-]?\d*\.\d+$/.test(s)) {
    var neg = s.startsWith('-');
    var clean = s.replace(/^[+-]/, '');
    var dotParts = clean.split('.');
    var intPart = dotParts[0] || '0';
    var fracPart = dotParts[1] || '';
    var den = 10n ** BigInt(fracPart.length);
    var num = BigInt(intPart) * den + BigInt(fracPart);
    return makeRat(neg ? -num : num, den);
  }
  throw new Error('无法解析数值 "' + s + '"（支持整数、分数如 1/3 或小数）');
}

function formatRat(r, mode) {
  if (r.n === 0n) return '0';
  if (mode === 'decimal') {
    var val = Number(r.n) / Number(r.d);
    if (!isFinite(val)) return r.n.toString() + '/' + r.d.toString();
    if (Math.abs(val) < 1e-12) return '0';
    return Number(val.toPrecision(6)).toString();
  }
  return r.d === 1n ? r.n.toString() : r.n.toString() + '/' + r.d.toString();
}

function formatRatLatex(r) {
  if (r.n === 0n) return '0';
  if (r.d === 1n) return r.n.toString();
  if (r.n < 0n) {
    return '-\\frac{' + (-r.n).toString() + '}{' + r.d.toString() + '}';
  }
  return '\\frac{' + r.n.toString() + '}{' + r.d.toString() + '}';
}

function serializeMatrix(m) {
  return m.map(function (row) {
    return row.map(function (cell) {
      return cell.d === 1n ? cell.n.toString() : cell.n.toString() + '/' + cell.d.toString();
    });
  });
}

function deserializeMatrix(raw) {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  var rows = Math.max(2, Math.min(6, raw.length));
  var firstCols = Array.isArray(raw[0]) ? raw[0].length : 3;
  var cols = Math.max(2, Math.min(6, firstCols));
  var out = [];
  for (var i = 0; i < rows; i += 1) {
    var row = [];
    for (var j = 0; j < cols; j += 1) {
      var val = Array.isArray(raw[i]) ? raw[i][j] : 0;
      try {
        row.push(parseRat(val));
      } catch (e) {
        row.push(makeRat(0n, 1n));
      }
    }
    out.push(row);
  }
  return out;
}

function cloneMatrix(m) {
  return m.map(function (row) {
    return row.map(function (c) { return { n: c.n, d: c.d }; });
  });
}

var DEFAULT_MATRIX = [
  [1, 2, -1],
  [2, 5, 1],
  [-1, -1, 4]
];

var matrix = deserializeMatrix(DEFAULT_MATRIX);
var initialMatrixSnapshot = serializeMatrix(matrix);
var displayMode = 'fraction';
var historyStack = []; // [{ label, matrix }]

var rowsSel = document.getElementById('mrRowsSel');
var colsSel = document.getElementById('mrColsSel');
var tableEl = document.getElementById('mrTable');
var swapA = document.getElementById('mrSwapA');
var swapB = document.getElementById('mrSwapB');
var scaleR = document.getElementById('mrScaleR');
var scaleK = document.getElementById('mrScaleK');
var addTarget = document.getElementById('mrAddTarget');
var addK = document.getElementById('mrAddK');
var addSrc = document.getElementById('mrAddSrc');
var errorBox = document.getElementById('mrErrorBox');
var undoBtn = document.getElementById('mrUndoBtn');
var fracBtn = document.getElementById('mrFracBtn');
var decBtn = document.getElementById('mrDecBtn');
var historyListEl = document.getElementById('mrHistoryList');
var stepCountEl = document.getElementById('mrStepCount');

function showError(msg) {
  if (!msg) {
    errorBox.hidden = true;
    errorBox.textContent = '';
    return;
  }
  errorBox.hidden = false;
  errorBox.textContent = msg;
}

function syncRowSelectors() {
  var rows = matrix.length;
  var selects = [swapA, swapB, scaleR, addTarget, addSrc];
  selects.forEach(function (sel, sIdx) {
    var prev = sel.value;
    sel.innerHTML = '';
    for (var i = 0; i < rows; i += 1) {
      var opt = document.createElement('option');
      opt.value = String(i);
      opt.textContent = 'R' + (i + 1);
      sel.appendChild(opt);
    }
    var defaultIdx = sIdx === 1 || sIdx === 3 ? Math.min(1, rows - 1) : 0;
    sel.value = prev && Number(prev) < rows ? prev : String(defaultIdx);
  });
}

function renderMatrixTable() {
  rowsSel.value = String(matrix.length);
  colsSel.value = String(matrix[0].length);
  tableEl.innerHTML = '';
  matrix.forEach(function (row, i) {
    var tr = document.createElement('tr');
    var labelTd = document.createElement('td');
    labelTd.className = 'mr-row-label';
    labelTd.textContent = 'R' + (i + 1);
    tr.appendChild(labelTd);

    row.forEach(function (cell, j) {
      var td = document.createElement('td');
      var inp = document.createElement('input');
      inp.type = 'text';
      inp.className = 'mr-cell-input';
      inp.setAttribute('data-cell', i + '-' + j);
      inp.value = formatRat(cell, displayMode);
      inp.addEventListener('change', function () {
        try {
          matrix[i][j] = parseRat(inp.value);
          inp.value = formatRat(matrix[i][j], displayMode);
          showError('');
          persistState();
        } catch (err) {
          showError(err && err.message ? err.message : '输入格式错误');
          inp.value = formatRat(matrix[i][j], displayMode);
        }
      });
      td.appendChild(inp);
      tr.appendChild(td);
    });
    tableEl.appendChild(tr);
  });

  syncRowSelectors();
}

function renderHistory() {
  undoBtn.disabled = historyStack.length === 0;
  stepCountEl.textContent = historyStack.length + ' 步';
  historyListEl.innerHTML = '';
  historyStack.forEach(function (item) {
    var li = document.createElement('li');
    li.textContent = item.label;
    historyListEl.appendChild(li);
  });
}

function updateModeButtons() {
  fracBtn.classList.toggle('mr-btn-active', displayMode === 'fraction');
  decBtn.classList.toggle('mr-btn-active', displayMode === 'decimal');
}

function persistState() {
  if (!window.SocraticWidget) return;
  window.SocraticWidget.saveState({
    matrix: serializeMatrix(matrix),
    initialMatrix: initialMatrixSnapshot,
    displayMode: displayMode,
    history: historyStack.slice(-20).map(function (h) {
      return { label: h.label, matrix: serializeMatrix(h.matrix) };
    })
  });
}

function pushHistory(label, prevMatrix) {
  historyStack.push({ label: label, matrix: prevMatrix });
  if (historyStack.length > 40) historyStack.shift();
}

document.getElementById('mrResizeBtn').addEventListener('click', function () {
  var nextR = Math.max(2, Math.min(6, Number(rowsSel.value) || 3));
  var nextC = Math.max(2, Math.min(6, Number(colsSel.value) || 3));
  var next = [];
  for (var i = 0; i < nextR; i += 1) {
    var row = [];
    for (var j = 0; j < nextC; j += 1) {
      if (matrix[i] && matrix[i][j]) {
        row.push({ n: matrix[i][j].n, d: matrix[i][j].d });
      } else {
        row.push(makeRat(i === j ? 1n : 0n, 1n));
      }
    }
    next.push(row);
  }
  matrix = next;
  initialMatrixSnapshot = serializeMatrix(matrix);
  historyStack = [];
  showError('');
  renderMatrixTable();
  renderHistory();
  persistState();
});

fracBtn.addEventListener('click', function () {
  displayMode = 'fraction';
  updateModeButtons();
  renderMatrixTable();
  persistState();
});

decBtn.addEventListener('click', function () {
  displayMode = 'decimal';
  updateModeButtons();
  renderMatrixTable();
  persistState();
});

document.getElementById('mrSwapBtn').addEventListener('click', function () {
  var i = Number(swapA.value);
  var j = Number(swapB.value);
  if (i === j) {
    showError('请选择两行不同的行号进行交换。');
    return;
  }
  var prev = cloneMatrix(matrix);
  var tmp = matrix[i];
  matrix[i] = matrix[j];
  matrix[j] = tmp;
  pushHistory('R' + (i + 1) + ' ↔ R' + (j + 1), prev);
  showError('');
  renderMatrixTable();
  renderHistory();
  persistState();
});

document.getElementById('mrScaleBtn').addEventListener('click', function () {
  var i = Number(scaleR.value);
  var k;
  try {
    k = parseRat(scaleK.value);
  } catch (err) {
    showError(err && err.message ? err.message : '系数无效');
    return;
  }
  if (k.n === 0n) {
    showError('初等行变换的倍乘系数 k 不能为 0。');
    return;
  }
  var prev = cloneMatrix(matrix);
  matrix[i] = matrix[i].map(function (c) { return mulRat(c, k); });
  pushHistory('R' + (i + 1) + ' ← (' + formatRat(k, 'fraction') + ')·R' + (i + 1), prev);
  showError('');
  renderMatrixTable();
  renderHistory();
  persistState();
});

document.getElementById('mrAddBtn').addEventListener('click', function () {
  var i = Number(addTarget.value);
  var j = Number(addSrc.value);
  if (i === j) {
    showError('行倍加的目标行与源行不能相同（请改用“倍乘”）。');
    return;
  }
  var k;
  try {
    k = parseRat(addK.value);
  } catch (err) {
    showError(err && err.message ? err.message : '系数无效');
    return;
  }
  var prev = cloneMatrix(matrix);
  matrix[i] = matrix[i].map(function (c, colIdx) {
    return addRat(c, mulRat(k, matrix[j][colIdx]));
  });
  pushHistory(
    'R' + (i + 1) + ' ← R' + (i + 1) + ' + (' + formatRat(k, 'fraction') + ')·R' + (j + 1),
    prev
  );
  showError('');
  renderMatrixTable();
  renderHistory();
  persistState();
});

undoBtn.addEventListener('click', function () {
  if (historyStack.length === 0) return;
  var popped = historyStack.pop();
  matrix = popped.matrix;
  showError('');
  renderMatrixTable();
  renderHistory();
  persistState();
});

document.getElementById('mrResetBtn').addEventListener('click', function () {
  matrix = deserializeMatrix(initialMatrixSnapshot) || deserializeMatrix(DEFAULT_MATRIX);
  historyStack = [];
  showError('');
  renderMatrixTable();
  renderHistory();
  persistState();
});

document.getElementById('mrExportBtn').addEventListener('click', function () {
  var rowsLatex = matrix.map(function (row) {
    return row.map(formatRatLatex).join(' & ');
  }).join(' \\\\ ');
  var latex = '$$\\begin{pmatrix} ' + rowsLatex + ' \\end{pmatrix}$$';
  if (window.SocraticWidget) {
    window.SocraticWidget.insertLatex(latex);
  }
});

function applyPayload(data) {
  var p = (data && data.props) || {};
  var s = (data && data.state) || null;
  if (s && Array.isArray(s.matrix)) {
    matrix = deserializeMatrix(s.matrix) || matrix;
    if (Array.isArray(s.initialMatrix)) {
      initialMatrixSnapshot = s.initialMatrix;
    }
    if (s.displayMode === 'decimal' || s.displayMode === 'fraction') {
      displayMode = s.displayMode;
    }
    if (Array.isArray(s.history)) {
      historyStack = s.history
        .map(function (h) {
          var dm = deserializeMatrix(h && h.matrix);
          return dm && typeof h.label === 'string' ? { label: h.label, matrix: dm } : null;
        })
        .filter(Boolean);
    }
  } else if (Array.isArray(p.matrix)) {
    matrix = deserializeMatrix(p.matrix) || matrix;
    initialMatrixSnapshot = serializeMatrix(matrix);
    historyStack = [];
  }
  updateModeButtons();
  renderMatrixTable();
  renderHistory();
}

if (window.SocraticWidget) {
  window.SocraticWidget.onInit(applyPayload);
} else {
  applyPayload({});
}
