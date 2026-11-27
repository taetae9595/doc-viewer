/* 엑셀(.xlsx/.xls) 및 CSV — SheetJS로 읽고 표 모델로 바꾼다. */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  // UTF-8 우선, 깨지면 EUC-KR(CP949)로 다시 읽는다.
  function decodeText(buffer) {
    var bytes = new Uint8Array(buffer);
    try {
      var utf8 = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      return { text: utf8, encoding: 'UTF-8' };
    } catch (e) { /* not utf-8 */ }
    try {
      var kr = new TextDecoder('euc-kr').decode(bytes);
      return { text: kr, encoding: 'EUC-KR' };
    } catch (e2) {
      return { text: new TextDecoder('utf-8').decode(bytes), encoding: 'UTF-8(일부 깨짐)' };
    }
  }

  function cellText(cell) {
    if (!cell) return '';
    if (cell.w != null && cell.w !== '') return String(cell.w);
    if (cell.v == null) return '';
    if (cell.t === 'd' && cell.v instanceof Date) {
      var d = cell.v;
      return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    }
    if (typeof cell.v === 'number') {
      return String(cell.v);
    }
    if (cell.t === 'b') return cell.v ? 'TRUE' : 'FALSE';
    if (cell.t === 'e') return '#오류';
    return String(cell.v);
  }

  function buildSheet(ws, name) {
    var range = XLSX.utils.decode_range(ws['!ref'] || 'A1:A1');
    // 빈 행·열이 지나치게 넓은 경우 잘라 준다 (최대 200행 × 40열)
    var maxRow = Math.min(range.e.r, range.s.r + 199);
    var maxCol = Math.min(range.e.c, range.s.c + 39);

    var merges = (ws['!merges'] || []).filter(function (m) {
      return m.s.r <= maxRow && m.s.c <= maxCol;
    });
    var covered = {};
    var anchors = {};
    merges.forEach(function (m, i) {
      anchors[m.s.r + ':' + m.s.c] = { index: i, merge: m };
      for (var r = m.s.r; r <= m.e.r; r++) {
        for (var c = m.s.c; c <= m.e.c; c++) {
          if (r === m.s.r && c === m.s.c) continue;
          covered[r + ':' + c] = true;
        }
      }
    });

    var rows = [];
    for (var r = range.s.r; r <= maxRow; r++) {
      var row = [];
      for (var c = range.s.c; c <= maxCol; c++) {
        var key = r + ':' + c;
        if (covered[key]) continue;
        var addr = XLSX.utils.encode_cell({ r: r, c: c });
        var cell = ws[addr];
        var anchor = anchors[key];
        var colspan = 1, rowspan = 1;
        if (anchor) {
          colspan = anchor.merge.e.c - anchor.merge.s.c + 1;
          rowspan = anchor.merge.e.r - anchor.merge.s.r + 1;
        }
        row.push({
          text: cellText(cell),
          colspan: colspan,
          rowspan: rowspan,
          numeric: !!(cell && typeof cell.v === 'number'),
          header: r === range.s.r
        });
      }
      rows.push(row);
    }

    var widths = [];
    if (ws['!cols']) {
      ws['!cols'].forEach(function (col, i) {
        if (col && (col.wch || col.wpx || col.width)) widths[i] = col.wch || (col.wpx ? col.wpx / 7 : col.width);
      });
    }

    return {
      name: name,
      rows: rows,
      widths: widths,
      startRow: range.s.r,
      startCol: range.s.c
    };
  }

  // ── 화면에 그리기 — 내용 길이에 맞춘 열 너비(원본 표 모양)로 그린 뒤 화면 폭에 맞춰 축소 ──
  var CJK = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]/;

  function textPx(text, bold) {
    if (text == null) return 0;
    text = String(text);
    var w = 0;
    for (var i = 0; i < text.length; i++) w += CJK.test(text.charAt(i)) ? 13 : 7;
    return bold ? w * 1.06 : w;
  }

  function countCols(sheet) {
    var n = sheet.widths ? sheet.widths.length : 0;
    (sheet.rows || []).forEach(function (row) {
      var c = 0;
      row.forEach(function (cell) { c += Math.max(1, cell.colspan || 1); });
      if (c > n) n = c;
    });
    return n;
  }

  function computeWidths(sheet) {
    var n = countCols(sheet);
    var need = [];
    for (var i = 0; i < n; i++) need[i] = 0;
    (sheet.rows || []).forEach(function (row) {
      var ci = 0;
      row.forEach(function (cell) {
        var span = Math.max(1, cell.colspan || 1);
        if (span === 1) {
          var t = textPx(cell.text, cell.header);
          if (t > need[ci]) need[ci] = t;
        }
        ci += span;
      });
    });
    var out = [];
    for (i = 0; i < n; i++) {
      // 파일에 적힌 열 너비(글자 수)는 참고만 하고, 실제 내용 길이를 우선한다
      var fileW = sheet.widths && sheet.widths[i] ? Math.min(40, sheet.widths[i]) * 7 : 0;
      var w = Math.max(need[i], fileW) + 18;
      out.push(Math.max(52, Math.min(320, Math.round(w))));
    }
    return out;
  }

  function renderSheet(sheet, container) {
    if (container.__ro) { try { container.__ro.disconnect(); } catch (e) {} container.__ro = null; }
    container.innerHTML = '';
    container.classList.remove('docx', 'doc-plain');
    container.classList.add('doc-paged', 'doc-sheet');

    if (!sheet.rows || !sheet.rows.length) {
      var empty = document.createElement('p');
      empty.className = 'empty';
      empty.textContent = '이 시트에는 표시할 내용이 없습니다.';
      container.classList.remove('doc-paged', 'doc-sheet');
      container.appendChild(empty);
      return;
    }

    var widths = computeWidths(sheet);
    var idxW = 44;
    var pageW = idxW + widths.reduce(function (a, b) { return a + b; }, 0);

    var wrap = document.createElement('div');
    wrap.className = 'page-wrap';
    var page = document.createElement('div');
    page.className = 'page page-sheet';
    page.style.width = pageW + 'px';
    page.style.fontSize = '13px';
    page.setAttribute('data-w', String(pageW));

    var table = document.createElement('table');
    table.className = 'sheettable';
    table.style.width = pageW + 'px';

    var cg = document.createElement('colgroup');
    var icol = document.createElement('col');
    icol.style.width = idxW + 'px';
    cg.appendChild(icol);
    widths.forEach(function (w) {
      var col = document.createElement('col');
      col.style.width = w + 'px';
      cg.appendChild(col);
    });
    table.appendChild(cg);

    var thead = document.createElement('thead');
    var tbody = document.createElement('tbody');
    sheet.rows.forEach(function (row, ri) {
      var tr = document.createElement('tr');
      var idx = document.createElement('td');
      idx.className = 'idx';
      idx.textContent = String(sheet.startRow + ri + 1);
      tr.appendChild(idx);
      row.forEach(function (cell) {
        var td = document.createElement(cell.header ? 'th' : 'td');
        if (cell.colspan > 1) td.colSpan = cell.colspan;
        if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
        td.className = cell.numeric ? 'num' : '';
        if (cell.text) td.textContent = cell.text;
        else td.innerHTML = '&nbsp;';
        tr.appendChild(td);
      });
      if (ri === 0) thead.appendChild(tr);
      else tbody.appendChild(tr);
    });

    if (thead.childNodes.length) table.appendChild(thead);
    table.appendChild(tbody);
    page.appendChild(table);
    wrap.appendChild(page);
    container.appendChild(wrap);
  }

  async function parse(arrayBuffer, name, ext) {
    if (typeof XLSX === 'undefined') throw new Error('엑셀 해석기를 불러오지 못했습니다.');
    var wb;
    var encoding = null;
    try {
      if (ext === 'csv') {
        var dec = decodeText(arrayBuffer);
        encoding = dec.encoding;
        wb = XLSX.read(dec.text, { type: 'string', raw: false, cellDates: true });
      } else {
        wb = XLSX.read(new Uint8Array(arrayBuffer), { type: 'array', cellDates: true, cellText: true });
      }
    } catch (e) {
      throw new Error('표 파일을 읽지 못했습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다.\n' + (e && e.message ? e.message : ''));
    }
    if (!wb || !wb.SheetNames || !wb.SheetNames.length) {
      throw new Error('시트를 찾지 못했습니다. 표 형식이 아닌 파일일 수 있습니다.');
    }
    var sheets = wb.SheetNames.map(function (n) { return buildSheet(wb.Sheets[n], n); });
    return {
      format: 'sheet',
      title: '',
      sheets: sheets,
      encoding: encoding,
      meta: { sheetCount: sheets.length }
    };
  }

  DV.parseSheet = parse;
  DV.renderSheet = renderSheet;
})();
