/* 공통 문서 모델 → DOM 렌더링(원본 용지 비율 보기), 문서 내 검색 */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  // 1pt = 4/3px (96dpi). 한글 문서의 글자 크기·표 너비는 pt 단위이므로
  // 이 비율로 화면 px로 옮기면 A4(595pt = 794px) 원본 비율이 그대로 나온다.
  var PT2PX = 4 / 3;

  // 한글 문서에 용지 정보가 없을 때 쓰는 A4 기본값(pt)
  var A4 = { width: 595.28, height: 841.89, ml: 56.69, mr: 56.69, mt: 42.52, mb: 42.52 };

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

  // 문서에 적힌 용지 크기·여백(pt) → 화면 px
  function pageBox(model) {
    var p = (model && model.page) || {};
    var w = p.width && p.width > 200 ? p.width : A4.width;
    var h = p.height && p.height > 200 ? p.height : A4.height;
    var ml = p.ml != null && p.ml >= 0 ? p.ml : A4.ml;
    var mr = p.mr != null && p.mr >= 0 ? p.mr : A4.mr;
    var mt = p.mt != null && p.mt >= 0 ? p.mt : A4.mt;
    var mb = p.mb != null && p.mb >= 0 ? p.mb : A4.mb;
    if (ml + mr > w * 0.7) { ml = A4.ml; mr = A4.mr; }
    if (mt + mb > h * 0.7) { mt = A4.mt; mb = A4.mt; }
    return {
      width: w * PT2PX,
      height: h * PT2PX,
      ml: ml * PT2PX, mr: mr * PT2PX, mt: mt * PT2PX, mb: mb * PT2PX,
      content: (w - ml - mr) * PT2PX
    };
  }

  // ── 표 열 너비 계산 ───────────────────────────────────────────────
  // cells: [{c: 열번호, w: 셀 너비(pt), cs: 열 병합 수}]
  // 병합된 셀은 1/병합수² 가중치로 나눠 반영하고, 마지막에 표 전체 너비에 맞춘다.
  DV.solveColWidths = function (cells, colCount, totalPt) {
    if (!cells || !cells.length) return [];
    var sum = [], wsum = [], maxCol = 0;
    cells.forEach(function (c) {
      var span = Math.max(1, c.cs || 1);
      var w = c.w || 0;
      if (!w || w < 0) return;
      var col = Math.max(0, c.c || 0);
      var per = w / span;
      var weight = 1 / (span * span);
      for (var k = 0; k < span; k++) {
        var i = col + k;
        sum[i] = (sum[i] || 0) + per * weight;
        wsum[i] = (wsum[i] || 0) + weight;
      }
      if (col + span > maxCol) maxCol = col + span;
    });
    var n = Math.max(colCount || 0, maxCol);
    if (!n) return [];
    var out = new Array(n);
    var known = 0, knownN = 0;
    for (var i = 0; i < n; i++) {
      if (wsum[i]) { out[i] = sum[i] / wsum[i]; known += out[i]; knownN++; }
      else out[i] = 0;
    }
    if (!knownN) return [];
    var avg = known / knownN;
    var total = 0;
    for (i = 0; i < n; i++) {
      if (!out[i]) out[i] = avg * 0.8;   // 폭 정보가 없는 열은 조금 좁게
      total += out[i];
    }
    if (!total) return [];
    var target = totalPt && totalPt > 0 ? totalPt : total;
    var k = target / total;
    for (i = 0; i < n; i++) out[i] = out[i] * k;
    return out;
  };

  // ── 본문 렌더링 ───────────────────────────────────────────────────
  function renderRuns(p, runs, base) {
    runs.forEach(function (r) {
      if (!r.text) return;
      var span = document.createElement('span');
      var size = r.size ? Math.max(0.55, Math.min(3.2, r.size / base)) : 1;
      if (r.bold) span.style.fontWeight = '700';
      if (r.italic) span.style.fontStyle = 'italic';
      if (r.underline) span.style.textDecoration = 'underline';
      if (r.color && r.color !== 'rgb(0,0,0)' && r.color !== '#000000') span.style.color = r.color;
      if (r.shade) span.style.backgroundColor = r.shade;
      if (Math.abs(size - 1) > 0.02) span.style.fontSize = size.toFixed(3) + 'em';
      span.textContent = r.text;
      p.appendChild(span);
    });
  }

  function renderTable(block, base) {
    var table = el('table', 'celltable');
    var widths = block.widths || [];
    var colCount = block.colCount || widths.length || 0;

    if (widths.length) {
      var cg = el('colgroup');
      var total = 0;
      widths.forEach(function (w) {
        var px = Math.max(8, (w || 0) * PT2PX);
        var col = el('col');
        col.style.width = px.toFixed(2) + 'px';
        cg.appendChild(col);
        total += px;
      });
      table.appendChild(cg);
      // 원본에서 표가 차지하던 폭 그대로 (화면 폭에 맞춰 늘리지 않는다)
      table.style.width = total.toFixed(2) + 'px';
    } else {
      table.style.width = '100%';
    }

    var tbody = el('tbody');
    (block.rows || []).forEach(function (row, ri) {
      var tr = el('tr');
      row.forEach(function (cell) {
        var td = el(cell.header && ri === 0 ? 'th' : 'td');
        if (cell.colSpan > 1) td.colSpan = cell.colSpan;
        if (cell.rowSpan > 1) td.rowSpan = cell.rowSpan;
        if (cell.fill) td.style.backgroundColor = cell.fill;
        var inner = el('div');
        renderBlocks(cell.blocks || [], inner, base || 10, true);
        td.appendChild(inner);
        tr.appendChild(td);
      });
      tbody.appendChild(tr);
    });
    table.appendChild(tbody);
    if (colCount) table.setAttribute('data-cols', String(colCount));
    return table;
  }

  function renderBlocks(blocks, container, base, inCell) {
    blocks.forEach(function (b) {
      if (b.t === 'p') {
        var p = el('p');
        if (b.empty) p.className = 'empty';
        if (b.align === 'justify') p.className = (p.className ? p.className + ' ' : '') + 'al-justify';
        else if (b.align) p.style.textAlign = b.align;
        if (b.indent) p.style.paddingLeft = Math.min(48, b.indent * 0.75).toFixed(1) + 'px';
        renderRuns(p, b.runs || [], base);
        if (b.empty && !p.childNodes.length) p.appendChild(document.createElement('br'));
        container.appendChild(p);
      } else if (b.t === 'table') {
        // 셀 안에 들어가는 표는 셀 폭에 맞춘다
        var t = renderTable(b, base);
        if (inCell) {
          t.style.tableLayout = 'fixed';
          t.style.width = '100%';
        }
        container.appendChild(t);
      } else if (b.t === 'image') {
        var fig = el('div', 'docfig');
        var img = el('img', 'docimg');
        img.src = b.src;
        img.alt = b.alt || '문서 이미지';
        img.loading = 'eager';
        img.decoding = 'async';
        if (b.width && b.width > 0) {
          img.style.width = (b.width * PT2PX).toFixed(0) + 'px';
          if (b.height && b.height > 0) img.style.aspectRatio = b.width + ' / ' + b.height;
        }
        img.style.maxWidth = '100%';
        img.style.height = 'auto';
        fig.appendChild(img);
        container.appendChild(fig);
      }
    });
  }

  function splitPages(blocks) {
    var groups = [[]];
    (blocks || []).forEach(function (b) {
      if (b.t === 'pagebreak') {
        if (groups[groups.length - 1].length) groups.push([]);
        return;
      }
      groups[groups.length - 1].push(b);
    });
    return groups.filter(function (g) { return g.length; });
  }

  // ── 용지(페이지) 만들기 ───────────────────────────────────────────
  function makePage(proto) {
    var page = el('div', proto ? proto.className : 'page');
    if (proto) page.setAttribute('style', proto.getAttribute('style') || '');
    if (proto && proto.getAttribute('data-w')) page.setAttribute('data-w', proto.getAttribute('data-w'));
    var body = el('div', 'page-body');
    page.appendChild(body);
    return page;
  }

  function marginY(node) {
    var st = getComputedStyle(node);
    return (parseFloat(st.marginTop) || 0) + (parseFloat(st.marginBottom) || 0);
  }

  // 표를 용지 높이에 맞춰 나눈다. rowSpan이 경계를 넘지 않도록 자를 행을 당긴다.
  function splitTable(table, avail) {
    var rows = Array.prototype.filter.call(table.querySelectorAll('tr'), function (tr) {
      return tr.closest('table') === table;
    });
    if (rows.length < 3) return null;

    // 첫 행이 머리글(모두 th)이고 rowSpan이 없으면 이어지는 쪽에도 머리글을 다시 보여 준다
    var first = rows[0];
    var headerRepeat = rows.length > 4 && first && first.children.length &&
      Array.prototype.every.call(first.children, function (x) { return x.tagName === 'TH' && (x.rowSpan || 1) === 1; });

    var used = 0, k = -1;
    for (var i = 0; i < rows.length; i++) {
      var h = rows[i].offsetHeight;
      if (used + h > avail) { k = i; break; }
      used += h;
    }
    if (k <= 0) return null;

    // 경계를 넘는 rowSpan 셀이 있으면 그 셀이 시작하는 행 앞에서 자른다
    for (i = 0; i < k; i++) {
      var cells = rows[i].children;
      for (var c = 0; c < cells.length; c++) {
        var rs = cells[c].rowSpan || 1;
        if (rs > 1 && i + rs > k) { k = i; c = cells.length; }
      }
      if (k <= i) break;
    }
    if (k <= 0 || k >= rows.length) return null;
    // 머리글을 다시 넣으면 나뉜 쪽이 줄지 않을 수 있으니, 그때는 머리글 반복을 포기한다
    if (headerRepeat && k < 2) headerRepeat = false;

    var cg = table.querySelector('colgroup');
    var tail = table.cloneNode(false);
    if (cg) tail.appendChild(cg.cloneNode(true));

    var tb2 = el('tbody');
    if (headerRepeat) tb2.appendChild(first.cloneNode(true));
    for (var j = k; j < rows.length; j++) tb2.appendChild(rows[j]);
    tail.appendChild(tb2);
    return { head: table, tail: tail };   // 앞부분 행은 원래 표에 그대로 남는다
  }

  // 한 용지 높이를 넘으면 다음 용지로 내용을 넘긴다(원본처럼 여러 장으로 보이게)
  function paginate(container, desired) {
    if (!(desired > 200)) return;
    var wraps = Array.prototype.slice.call(container.querySelectorAll('.page-wrap'));
    wraps.forEach(function (wrap) {
      var page = wrap.firstElementChild;
      if (!page) return;
      var body = page.querySelector('.page-body');
      if (!body) return;
      var st = { wrap: wrap, body: body, used: 0 };

      function newPage() {
        var npage = makePage(page);
        var nwrap = el('div', 'page-wrap');
        nwrap.appendChild(npage);
        st.wrap.parentNode.insertBefore(nwrap, st.wrap.nextSibling);
        st.wrap = nwrap;
        st.body = npage.querySelector('.page-body');
        st.used = 0;
      }

      function place(node) {
        // 지금 채우는 용지에 없으면 먼저 옮겨 붙여야 높이를 잴 수 있다
        if (node.parentNode !== st.body) st.body.appendChild(node);
        var h = node.offsetHeight + marginY(node);
        var isTable = node.tagName === 'TABLE';

        // 남은 자리에 들어가지 않으면 다음 용지로 넘긴다.
        // 표는 자리가 어느 정도 있으면 그 자리에서 나눠 용지를 비우지 않게 한다.
        if (st.used > 0 && st.used + h > desired + 2) {
          if (isTable && desired - st.used >= 260) {
            var p0 = splitTable(node, desired - st.used);
            if (p0) {
              st.used += p0.head.offsetHeight + marginY(p0.head);
              newPage();
              place(p0.tail);
              return;
            }
          }
          newPage();
          st.body.appendChild(node);
          h = node.offsetHeight + marginY(node);
        }

        // 그래도 한 용지보다 큰 표는 행 단위로 나눠 이어 붙인다
        if (isTable && st.used + h > desired + 2) {
          var avail = desired - st.used;
          if (avail < 120) { newPage(); st.body.appendChild(node); avail = desired; }
          var parts = splitTable(node, avail);
          if (parts) {
            st.used += parts.head.offsetHeight + marginY(parts.head);
            newPage();
            place(parts.tail);
            return;
          }
        }
        st.used += h;
      }

      Array.prototype.slice.call(body.children).forEach(place);
    });
  }

  DV.renderPaged = function (model, container) {
    if (container.__ro) { try { container.__ro.disconnect(); } catch (e) {} container.__ro = null; }
    container.innerHTML = '';
    container.classList.remove('docx', 'doc-plain');
    container.classList.add('doc-paged');

    var base = medianSize(model);
    var box = pageBox(model);
    var blocks = model.blocks || [];

    // 본문보다 넓은 표가 있으면 용지를 그만큼 넓혀 표 모양이 찌그러지지 않게 한다
    var maxTable = 0;
    blocks.forEach(function (b) {
      if (b.t === 'table' && b.widths && b.widths.length) {
        var w = 0;
        b.widths.forEach(function (x) { w += (x || 0) * PT2PX; });
        if (w > maxTable) maxTable = w;
      }
    });
    var contentW = Math.max(box.content, maxTable);
    var pageW = contentW + box.ml + box.mr;

    splitPages(blocks).forEach(function (list) {
      var wrap = el('div', 'page-wrap');
      var page = el('div', 'page');
      page.style.width = pageW.toFixed(2) + 'px';
      page.style.minHeight = box.height.toFixed(2) + 'px';
      page.style.padding = box.mt.toFixed(2) + 'px ' + box.mr.toFixed(2) + 'px ' +
        box.mb.toFixed(2) + 'px ' + box.ml.toFixed(2) + 'px';
      page.style.fontSize = (base * PT2PX).toFixed(2) + 'px';
      page.setAttribute('data-w', pageW.toFixed(2));
      var body = el('div', 'page-body');
      renderBlocks(list, body, base, false);
      page.appendChild(body);
      wrap.appendChild(page);
      container.appendChild(wrap);
    });

    paginate(container, box.height - box.mt - box.mb);
    return base;
  };

  DV.renderModel = DV.renderPaged;

  // ── 화면 폭에 맞춰 비율 유지 축소(fit) + 확대 ──────────────────────
  // zoom 1 = 폰 화면 폭에 꼭 맞춤. 1보다 크면 확대되어 가로·세로로 스크롤.
  DV.layoutPaged = function (container, avail, zoom) {
    var wraps = container.querySelectorAll('.page-wrap');
    if (!wraps.length) return;
    var a = Math.max(120, (avail || 320) - 2);
    var z = zoom || 1;
    Array.prototype.forEach.call(wraps, function (wrap) {
      var page = wrap.firstElementChild;
      if (!page) return;
      var w = parseFloat(page.getAttribute('data-w')) || page.offsetWidth || 794;
      var h = page.offsetHeight || 1;
      var fit = Math.min(1, a / w);
      var s = fit * z;
      page.style.transform = 'scale(' + s.toFixed(5) + ')';
      wrap.style.width = Math.max(1, Math.round(w * s)) + 'px';
      wrap.style.height = Math.max(1, Math.round(h * s)) + 'px';
    });
    container.__layout = { avail: avail, zoom: z };

    if (!container.__ro && window.ResizeObserver) {
      var pending = false;
      var ro = new ResizeObserver(function () {
        if (pending) return;
        pending = true;
        requestAnimationFrame(function () {
          pending = false;
          var args = container.__layout;
          if (args) DV.layoutPaged(container, args.avail, args.zoom);
        });
      });
      Array.prototype.forEach.call(container.querySelectorAll('.page'), function (p) { ro.observe(p); });
      container.__ro = ro;
    }
  };

  DV.relayoutPaged = function (container, avail) {
    var args = container.__layout || {};
    DV.layoutPaged(container, avail != null ? avail : args.avail, args.zoom || 1);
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
