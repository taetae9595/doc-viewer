/* 공통 문서 모델 → DOM 렌더링, 문서 내 검색 */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};


  // ── 색 보정: 어두운 테마에서는 어두운 글자색을 밝게, 밝은 배경은 어둡게 ──
  function parseColor(v) {
    if (!v) return null;
    var m = /^rgb\((\d+)[,\s]+(\d+)[,\s]+(\d+)\)$/.exec(v);
    if (m) return [+m[1], +m[2], +m[3]];
    m = /^#([0-9a-f]{6})$/i.exec(v);
    if (m) return [parseInt(m[1].slice(0, 2), 16), parseInt(m[1].slice(2, 4), 16), parseInt(m[1].slice(4, 6), 16)];
    m = /^#([0-9a-f]{3})$/i.exec(v);
    if (m) return [parseInt(m[1][0] + m[1][0], 16), parseInt(m[1][1] + m[1][1], 16), parseInt(m[1][2] + m[1][2], 16)];
    return null;
  }

  function rgbToHsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    var h = 0, s = 0, l = (max + min) / 2;
    if (max !== min) {
      var d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [h * 360, s, l];
  }

  function hslToCss(h, s, l) {
    return 'hsl(' + Math.round(h) + ' ' + Math.round(s * 100) + '% ' + Math.round(l * 100) + '%)';
  }

  function isDark() { return document.documentElement.getAttribute('data-theme') === 'dark'; }

  DV.themeColor = function (color) {
    if (!color || !isDark()) return color;
    var rgb = parseColor(color);
    if (!rgb) return color;
    var hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    if (hsl[2] >= 0.55) return color;             // 이미 밝은 색은 그대로
    if (hsl[1] < 0.12) return 'hsl(215 14% 87%)'; // 거의 무채색(검정 계열)은 본문 글자색으로
    var l = 0.58 + hsl[2] * 0.5;                  // 어두운 유채색은 같은 색조로 밝게
    return hslToCss(hsl[0], Math.min(1, hsl[1] * 0.85), Math.min(0.82, l));
  };

  DV.themeFill = function (fill) {
    if (!fill || !isDark()) return fill;
    var rgb = parseColor(fill);
    if (!rgb) return fill;
    var hsl = rgbToHsl(rgb[0], rgb[1], rgb[2]);
    if (hsl[2] < 0.45) return fill;               // 어두운 채우기는 그대로
    return hslToCss(hsl[0], Math.min(0.4, hsl[1] * 0.5), 0.22);
  };

  function el(tag, cls) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    return e;
  }

  function medianSize(model) {
    var sizes = [];
    (model.blocks || []).forEach(function walk(b) {
      if (b.t === 'p' && b.runs) {
        b.runs.forEach(function (r) { if (r.size) sizes.push(r.size); });
      } else if (b.t === 'table') {
        (b.rows || []).forEach(function (row) {
          row.forEach(function (c) { (c.blocks || []).forEach(walk); });
        });
      }
    });
    if (!sizes.length) return 10;
    sizes.sort(function (a, b) { return a - b; });
    return sizes[Math.floor(sizes.length / 2)] || 10;
  }

  function renderRuns(p, runs, base) {
    runs.forEach(function (r) {
      if (!r.text) return;
      var span = document.createElement('span');
      var size = r.size ? Math.max(0.55, Math.min(3.2, r.size / base)) : 1;
      if (r.bold) span.style.fontWeight = '700';
      if (r.italic) span.style.fontStyle = 'italic';
      if (r.underline) span.style.textDecoration = 'underline';
      var fg = DV.themeColor(r.color);
      if (fg && fg !== 'rgb(0,0,0)' && fg !== '#000000') span.style.color = fg;
      if (r.shade) span.style.backgroundColor = DV.themeFill(r.shade);
      if (Math.abs(size - 1) > 0.02) span.style.fontSize = size.toFixed(3) + 'em';
      span.textContent = r.text;
      p.appendChild(span);
    });
  }

  function renderTable(block, base) {
    var wrap = el('div', 'table-wrap');
    var table = el('table');
    var colCount = block.colCount || 0;

    if (block.widths && block.widths.length) {
      var cg = el('colgroup');
      block.widths.forEach(function (w) {
        var col = el('col');
        // 문서에 적힌 열 너비(pt → px). 좁아도 글자가 세로로 쪼개지지 않게 최소 폭을 준다.
        col.style.width = Math.max(52, Math.round(w * 1.333)) + 'px';
        cg.appendChild(col);
      });
      table.appendChild(cg);
      table.className = 'celltable';
    }

    var tbody = el('tbody');
    (block.rows || []).forEach(function (row, ri) {
      var tr = el('tr');
      row.forEach(function (cell) {
        var td = el(cell.header && ri === 0 ? 'th' : 'td');
        if (cell.colSpan > 1) td.colSpan = cell.colSpan;
        if (cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
        if (cell.fill) td.style.backgroundColor = DV.themeFill(cell.fill);
        var inner = el('div');
        renderBlocks(cell.blocks || [], inner, base, true);
        td.appendChild(inner);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    wrap.appendChild(table);
    if (colCount) table.setAttribute('data-cols', String(colCount));
    return wrap;
  }

  function renderBlocks(blocks, container, base, inCell) {
    var paraBuffer = null;

    function flushPara() {
      if (!paraBuffer) return;
      container.appendChild(paraBuffer);
      paraBuffer = null;
    }

    blocks.forEach(function (b) {
      if (b.t === 'p') {
        var p = el('p');
        if (b.empty) {
          p.className = 'empty';
          p.appendChild(document.createElement('br'));
        }
        if (b.align === 'justify') p.className = (p.className ? p.className + ' ' : '') + 'al-justify';
        else if (b.align) p.style.textAlign = b.align;
        if (b.indent) p.style.paddingLeft = Math.min(48, b.indent * 0.6).toFixed(1) + 'px';
        renderRuns(p, b.runs || [], base);
        if (b.empty && !p.childNodes.length) p.appendChild(document.createElement('br'));
        container.appendChild(p);
      } else if (b.t === 'table') {
        container.appendChild(renderTable(b, base));
      } else if (b.t === 'image') {
        var fig = el('div');
        var img = el('img', 'docimg');
        img.src = b.src;
        img.alt = b.alt || '문서 이미지';
        img.loading = 'eager';
        img.decoding = 'async';
        if (b.width && b.height) {
          // 원본 크기를 미리 잡아 두어 이미지가 늦게 떠도 화면이 밀리지 않게 한다
          img.style.aspectRatio = b.width + ' / ' + b.height;
          var px = b.width * 1.333;
          if (px > 0 && px < 760) img.style.width = px.toFixed(0) + 'px';
          img.style.maxWidth = '100%';
          img.style.height = 'auto';
        } else if (b.width) {
          var px2 = b.width * 1.333;
          if (px2 > 0 && px2 < 760) img.style.width = px2.toFixed(0) + 'px';
          img.style.maxWidth = '100%';
        }
        fig.appendChild(img);
        container.appendChild(fig);
      } else if (b.t === 'pagebreak') {
        var hr = el('div');
        hr.style.cssText = 'border-top:2px dashed var(--line);margin:18px 0;';
        container.appendChild(hr);
      }
    });
    flushPara();
  }

  // 표가 화면보다 조금 넓으면 비율을 유지한 채 화면 폭에 맞추고,
  // 훨씬 넓으면 가로 스크롤로 둔다.
  function fitTables(container) {
    var baseAvail = container.clientWidth;
    if (!baseAvail) return;
    var tables = container.querySelectorAll('table.celltable');
    Array.prototype.forEach.call(tables, function (t) {
      var cols = t.querySelectorAll('col');
      if (!cols.length) return;
      var total = 0;
      Array.prototype.forEach.call(cols, function (c) { total += parseFloat(c.style.width) || 0; });
      if (!total) return;
      var wrap = t.parentElement;
      var hostCell = t.closest('td, th');
      var avail = hostCell ? Math.max(120, hostCell.clientWidth - 6) : baseAvail;
      // 열이 너무 많아 화면 폭에 맞추면 글자가 세로로 쪼개지는 경우에만 가로 스크롤
      var perCol = avail / cols.length;
      if (!hostCell && perCol < 48) {
        t.classList.add('wide');
        if (wrap) wrap.classList.add('wide');
        return;
      }
      Array.prototype.forEach.call(cols, function (c) {
        c.style.width = ((parseFloat(c.style.width) || 0) / total * 100).toFixed(2) + '%';
      });
      t.style.width = '100%';
    });
  }

  DV.renderModel = function (model, container) {
    container.innerHTML = '';
    container.classList.remove('docx');
    var base = medianSize(model);
    renderBlocks(model.blocks || [], container, base, false);
    fitTables(container);
    // 이미지 로딩 후 검색 하이라이트 크기 재계산 등은 생략
    return base;
  };

  // ── 검색 ────────────────────────────────────────────────────────
  DV.clearSearch = function (root) {
    var marks = root.querySelectorAll('mark.find');
    if (!marks.length) return;
    for (var i = marks.length - 1; i >= 0; i--) {
      var m = marks[i];
      var parent = m.parentNode;
      if (!parent) continue;
      parent.replaceChild(document.createTextNode(m.textContent), m);
      parent.normalize();
    }
  };

  DV.search = function (root, query) {
    var result = { count: 0, marks: [] };
    if (!query) return result;
    var needle = query.toLocaleLowerCase();
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode: function (node) {
        if (!node.nodeValue || !node.nodeValue.trim()) return NodeFilter.FILTER_REJECT;
        var p = node.parentNode;
        while (p && p !== root) {
          if (p.nodeName === 'SCRIPT' || p.nodeName === 'STYLE' || p.nodeName === 'MARK') return NodeFilter.FILTER_REJECT;
          p = p.parentNode;
        }
        return NodeFilter.FILTER_ACCEPT;
      }
    });
    var nodes = [];
    var n;
    while ((n = walker.nextNode())) nodes.push(n);

    nodes.forEach(function (node) {
      var text = node.nodeValue;
      var lower = text.toLocaleLowerCase();
      var idx = lower.indexOf(needle);
      if (idx === -1) return;
      var frag = document.createDocumentFragment();
      var last = 0;
      while (idx !== -1) {
        if (idx > last) frag.appendChild(document.createTextNode(text.slice(last, idx)));
        var mark = document.createElement('mark');
        mark.className = 'find';
        mark.textContent = text.slice(idx, idx + needle.length);
        frag.appendChild(mark);
        result.marks.push(mark);
        result.count++;
        last = idx + needle.length;
        idx = lower.indexOf(needle, last);
      }
      if (last < text.length) frag.appendChild(document.createTextNode(text.slice(last)));
      if (node.parentNode) node.parentNode.replaceChild(frag, node);
    });
    return result;
  };

  DV.focusMark = function (marks, index) {
    if (!marks || !marks.length) return;
    var m = marks[index];
    if (!m) return;
    for (var i = 0; i < marks.length; i++) marks[i].classList.remove('cur');
    m.classList.add('cur');
    // 문서 스크롤 영역 안에서 해당 위치를 가운데로 옮긴다
    var scroller = m.parentNode;
    while (scroller && scroller.nodeType === 1) {
      var st = getComputedStyle(scroller);
      if ((st.overflowY === 'auto' || st.overflowY === 'scroll') && scroller.scrollHeight > scroller.clientHeight + 4) break;
      scroller = scroller.parentNode;
    }
    if (scroller && scroller !== document.body && scroller.nodeType === 1) {
      var rect = m.getBoundingClientRect();
      var sRect = scroller.getBoundingClientRect();
      var target = scroller.scrollTop + (rect.top - sRect.top) - (scroller.clientHeight / 2) + rect.height / 2;
      try {
        scroller.scrollTo({ top: Math.max(0, target), behavior: 'smooth' });
      } catch (e) {
        scroller.scrollTop = Math.max(0, target);
      }
      return;
    }
    if (m.scrollIntoView) m.scrollIntoView({ block: 'center' });
  };
})();
