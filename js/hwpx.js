/* HWPX(OWPML) 파서 — 브라우저 안에서만 동작. JSZip으로 압축을 풀고 XML을 직접 읽는다. */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  function localName(el) { return el.localName || el.nodeName.replace(/^.*:/, ''); }
  function attr(el, name) {
    if (!el) return null;
    if (el.getAttribute) {
      var v = el.getAttribute(name);
      if (v !== null) return v;
      if (el.attributes) {
        for (var i = 0; i < el.attributes.length; i++) {
          if (el.attributes[i].localName === name || el.attributes[i].name === name) return el.attributes[i].value;
        }
      }
    }
    return null;
  }
  function num(el, name, dflt) {
    var v = attr(el, name);
    if (v === null || v === '') return dflt === undefined ? 0 : dflt;
    var n = parseFloat(v);
    return isNaN(n) ? (dflt === undefined ? 0 : dflt) : n;
  }
  function kids(el, name) {
    var out = [];
    if (!el) return out;
    for (var i = 0; i < el.childNodes.length; i++) {
      var c = el.childNodes[i];
      if (c.nodeType === 1 && (!name || localName(c) === name)) out.push(c);
    }
    return out;
  }
  function first(el, name) {
    var list = kids(el, name);
    return list.length ? list[0] : null;
  }
  function descendants(el, name) {
    var out = [];
    if (!el) return out;
    var all = el.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) {
      if (localName(all[i]) === name) out.push(all[i]);
    }
    return out;
  }
  function parseXml(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    var err = doc.getElementsByTagName('parsererror');
    if (err && err.length) throw new Error('XML 구조를 읽을 수 없습니다.');
    return doc;
  }

  // ── 헤더(글자 모양·문단 모양·테두리/배경) ──────────────────────────
  function readHeader(xmlText) {
    var ctx = { char: {}, para: {}, fill: {} };
    if (!xmlText) return ctx;
    var doc = parseXml(xmlText);

    descendants(doc, 'charPr').forEach(function (el) {
      var id = attr(el, 'id');
      if (id === null) return;
      var color = attr(el, 'textColor') || '#000000';
      var underline = first(el, 'underline');
      ctx.char[id] = {
        size: num(el, 'height', 1000) / 100,
        color: color,
        bold: !!first(el, 'bold'),
        italic: !!first(el, 'italic'),
        underline: !!(underline && attr(underline, 'type') && attr(underline, 'type') !== 'NONE'),
        shade: attr(el, 'shadeColor') && attr(el, 'shadeColor') !== 'none' ? attr(el, 'shadeColor') : null
      };
    });

    descendants(doc, 'paraPr').forEach(function (el) {
      var id = attr(el, 'id');
      if (id === null) return;
      var alignEl = first(el, 'align');
      var marginEl = first(el, 'margin') || descendants(el, 'margin')[0];
      var lsEl = first(el, 'lineSpacing') || descendants(el, 'lineSpacing')[0];
      var intent = marginEl ? (first(marginEl, 'intent') || descendants(marginEl, 'intent')[0]) : null;
      var rawAlign = alignEl ? (attr(alignEl, 'horizontal') || 'JUSTIFY').toLowerCase() : 'justify';
      var alignMap = { justify: 'justify', left: 'left', right: 'right', center: 'center', distribute: 'justify', distribute_space: 'justify' };
      ctx.para[id] = {
        align: alignMap[rawAlign] || 'justify',
        indent: intent ? num(intent, 'value', 0) / 100 : 0,
        lineHeight: lsEl ? num(lsEl, 'value', 160) / 100 : null
      };
    });

    descendants(doc, 'borderFill').forEach(function (el) {
      var id = attr(el, 'id');
      if (id === null) return;
      var brush = first(el, 'fillBrush');
      var win = brush ? first(brush, 'winBrush') : null;
      var bg = win ? attr(win, 'faceColor') : null;
      var hasBorder = false;
      ['leftBorder', 'rightBorder', 'topBorder', 'bottomBorder'].forEach(function (n) {
        var b = first(el, n);
        if (b && attr(b, 'type') && attr(b, 'type') !== 'NONE') hasBorder = true;
      });
      ctx.fill[id] = {
        bg: bg && bg !== 'none' ? bg : null,
        border: hasBorder
      };
    });

    return ctx;
  }

  // ── 문단·표·그림 ────────────────────────────────────────────────
  function runStyle(ctx, charPrId) {
    var c = ctx.char[charPrId] || ctx.char[0] || { size: 10, color: '#000000' };
    return {
      bold: !!c.bold,
      italic: !!c.italic,
      underline: !!c.underline,
      color: c.color,
      size: c.size,
      shade: c.shade
    };
  }

  function makeRun(text, style) {
    return { text: text, bold: style.bold, italic: style.italic, underline: style.underline, color: style.color, size: style.size, shade: style.shade };
  }

  function textOf(el) {
    var s = '';
    for (var i = 0; i < el.childNodes.length; i++) {
      var c = el.childNodes[i];
      if (c.nodeType === 3) s += c.nodeValue;
      else if (c.nodeType === 1) {
        var n = localName(c);
        if (n === 'tab') s += '\t';
        else if (n === 'lineBreak') s += '\n';
        else if (n === 't') s += textOf(c);
        else s += textOf(c);
      }
    }
    return s;
  }

  function paraBlocks(pEl, ctx, depth) {
    var blocks = [];
    var runs = [];
    var paraInfo = ctx.para[attr(pEl, 'paraPrIDRef')] || {};

    function flush() {
      // 뒤쪽 공백만 있는 run은 유지하되, 완전히 빈 문단은 empty 플래그
      if (!runs.length) return;
      var allEmpty = runs.every(function (r) { return !r.text.trim(); });
      blocks.push({
        t: 'p',
        runs: runs.slice(),
        align: paraInfo.align || 'JUSTIFY',
        indent: paraInfo.indent || 0,
        empty: allEmpty
      });
      runs.length = 0;
    }

    function pushText(text, style) {
      if (!text) return;
      var last = runs[runs.length - 1];
      if (last && last.bold === style.bold && last.italic === style.italic && last.underline === style.underline &&
          last.color === style.color && last.size === style.size && last.shade === style.shade) {
        last.text += text;
      } else {
        runs.push(makeRun(text, style));
      }
    }

    var runEls = kids(pEl, 'run');
    // run 밖에 있는 t/tbl도 놓치지 않는다
    var containers = runEls.length ? runEls : [pEl];

    containers.forEach(function (runEl) {
      var style = runStyle(ctx, attr(runEl, 'charPrIDRef'));
      var children = runEl === pEl ? kids(pEl) : kids(runEl);
      children.forEach(function (child) {
        var n = localName(child);
        if (n === 't') {
          pushText(textOf(child), style);
        } else if (n === 'tbl') {
          flush();
          blocks.push(readTable(child, ctx, (depth || 0) + 1));
        } else if (n === 'pic') {
          flush();
          var img = readPicture(child, ctx);
          if (img) blocks.push(img);
        } else if (n === 'ctrl') {
          // ctrl 안에 표/그림이 들어있는 경우
          var nested = descendants(child, 'tbl').concat(descendants(child, 'pic'));
          if (nested.length) {
            flush();
            nested.forEach(function (x) {
              if (localName(x) === 'tbl') blocks.push(readTable(x, ctx, (depth || 0) + 1));
              else {
                var i2 = readPicture(x, ctx);
                if (i2) blocks.push(i2);
              }
            });
          }
        } else if (n === 'secPr' || n === 'eq' || n === 'fieldBegin' || n === 'fieldEnd' || n === 'bookmark') {
          // 문서 설정·수식 등은 표시하지 않음
        }
      });
    });

    flush();
    if (!blocks.length) blocks.push({ t: 'p', runs: [], align: paraInfo.align || 'JUSTIFY', empty: true });
    return blocks;
  }

  function readTable(tblEl, ctx, depth) {
    var rowCnt = num(tblEl, 'rowCnt', 0);
    var colCnt = num(tblEl, 'colCnt', 0);
    var tableWidthPt = num(tblEl, 'width', 0) / 100;   // HWPUNIT → pt
    var rows = [];
    var grid = [];   // grid[r][c] = true 이면 이미 채워짐
    var cells = [];  // 열 너비 계산용 {c, w, cs}
    var maxCol = 0;

    kids(tblEl, 'tr').forEach(function (trEl, r) {
      if (!grid[r]) grid[r] = [];
      var row = [];
      var c = 0;
      kids(trEl, 'tc').forEach(function (tcEl) {
        while (grid[r][c]) c++;
        var spanEl = first(tcEl, 'cellSpan');
        var colSpan = spanEl ? num(spanEl, 'colSpan', 1) : 1;
        var rowSpan = spanEl ? num(spanEl, 'rowSpan', 1) : 1;
        var szEl = first(tcEl, 'cellSz');
        var w = szEl ? num(szEl, 'width', 0) / 100 : 0;
        var h = szEl ? num(szEl, 'height', 0) / 100 : 0;
        var addr = first(tcEl, 'cellAddr');
        var cc = addr ? num(addr, 'colAddr', c) : c;
        if (cc !== c) c = cc;
        while (grid[r][c]) c++;

        var fillId = attr(tcEl, 'borderFillIDRef');
        var fill = ctx.fill[fillId] || null;

        var sub = first(tcEl, 'subList');
        var cellBlocks = [];
        if (sub) {
          kids(sub, 'p').forEach(function (p) { cellBlocks = cellBlocks.concat(paraBlocks(p, ctx, depth)); });
        }
        if (!cellBlocks.length) cellBlocks.push({ t: 'p', runs: [], empty: true });

        row.push({
          blocks: cellBlocks,
          colSpan: colSpan,
          rowSpan: rowSpan,
          fill: fill && fill.bg ? fill.bg : null,
          header: attr(tcEl, 'header') === '1' || r === 0
        });
        if (w) cells.push({ c: cc, w: w, cs: colSpan });
        if (cc + colSpan > maxCol) maxCol = cc + colSpan;
        for (var rr = 0; rr < rowSpan; rr++) {
          if (!grid[r + rr]) grid[r + rr] = [];
          for (var ccc = 0; ccc < colSpan; ccc++) grid[r + rr][c + ccc] = true;
        }
        c += colSpan;
      });
      rows.push(row);
    });

    if (!rows.length) return { t: 'p', runs: [], empty: true };
    var n = colCnt || maxCol || 1;
    var widths = DV.solveColWidths ? DV.solveColWidths(cells, n, tableWidthPt) : [];
    return {
      t: 'table',
      rows: rows,
      widths: widths,
      rowCount: rowCnt || rows.length,
      colCount: n
    };
  }

  function readPicture(picEl, ctx) {
    var imgEl = descendants(picEl, 'img')[0];
    if (!imgEl) return null;
    var id = attr(imgEl, 'binaryItemIDRef');
    if (!id) return null;
    var src = ctx.binUrl(id);
    if (!src) return null;
    var curSz = first(picEl, 'curSz');
    var w = curSz ? num(curSz, 'width', 0) / 100 : 0;
    var h = curSz ? num(curSz, 'height', 0) / 100 : 0;
    return { t: 'image', src: src, width: w, height: h, alt: '문서 이미지' };
  }

  // ── 용지 설정(pagePr) ─────────────────────────────────────────
  function readPageBox(secEl) {
    var pp = first(secEl, 'pagePr') || descendants(secEl, 'pagePr')[0];
    if (!pp) return null;
    var mg = first(pp, 'margin') || descendants(pp, 'margin')[0];
    var out = {
      width: num(pp, 'width', 0) / 100,
      height: num(pp, 'height', 0) / 100
    };
    if (mg) {
      out.ml = num(mg, 'left', 0) / 100;
      out.mr = num(mg, 'right', 0) / 100;
      out.mt = num(mg, 'top', 0) / 100;
      out.mb = num(mg, 'bottom', 0) / 100;
    }
    return out.width > 200 ? out : null;
  }

  // ── 본체 ────────────────────────────────────────────────────────
  async function parse(arrayBuffer, opts) {
    if (typeof JSZip === 'undefined') throw new Error('압축 해제 라이브러리를 불러오지 못했습니다.');
    var zip;
    try {
      zip = await JSZip.loadAsync(arrayBuffer);
    } catch (e) {
      throw new Error('HWPX 압축 구조를 읽을 수 없습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다.');
    }

    var names = Object.keys(zip.files);
    var readText = async function (path) {
      var f = zip.file(path);
      if (!f) return null;
      return await f.async('string');
    };

    var headerText = await readText('Contents/header.xml');
    var ctx = readHeader(headerText);

    // BinData: content.hpf의 id → 실제 경로
    var hpf = await readText('Contents/content.hpf');
    var binMap = {};
    if (hpf) {
      try {
        var hpfdoc = parseXml(hpf);
        descendants(hpfdoc, 'item').forEach(function (el) {
          var id = attr(el, 'id'), href = attr(el, 'href');
          if (id && href) binMap[id] = href;
        });
      } catch (e) { /* 무시하고 파일 이름으로 추정 */ }
    }
    var binUrls = {};
    ctx.binUrl = function (id) { return binUrls[id] || null; };

    // BinData를 미리 data URL로 변환
    var binJobs = Object.keys(binMap).map(async function (id) {
      var f = zip.file(binMap[id]);
      if (!f) return;
      var b64 = await f.async('base64');
      var ext = (binMap[id].split('.').pop() || '').toLowerCase();
      var mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }[ext] || 'application/octet-stream';
      binUrls[id] = 'data:' + mime + ';base64,' + b64;
    });
    await Promise.all(binJobs);
    // manifest에 없는 BinData도 이름으로 찾아 준비
    var extra = names.filter(function (n) { return /(^|\/)BinData\//i.test(n) && !/\/$/.test(n); });
    await Promise.all(extra.map(async function (n) {
      var f = zip.file(n);
      if (!f) return;
      var base = n.split('/').pop().replace(/\.[^.]+$/, '');
      if (binMap[base]) return;
      var b64 = await f.async('base64');
      var ext = (n.split('.').pop() || '').toLowerCase();
      var mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', webp: 'image/webp' }[ext] || 'application/octet-stream';
      binUrls[base] = 'data:' + mime + ';base64,' + b64;
      binUrls[base.toUpperCase()] = binUrls[base];
      binMap[base] = n;
      binMap[base.toUpperCase()] = n;
    }));

    var sectionNames = names.filter(function (n) { return /^Contents\/section\d+\.xml$/i.test(n); })
      .sort(function (a, b) {
        return (parseInt(a.match(/(\d+)/)[1], 10)) - (parseInt(b.match(/(\d+)/)[1], 10));
      });

    if (!sectionNames.length) throw new Error('HWPX 본문(Contents/section*.xml)을 찾지 못했습니다.');

    var blocks = [];
    var page = null;
    for (var i = 0; i < sectionNames.length; i++) {
      var secText = await readText(sectionNames[i]);
      if (!secText) continue;
      var secDoc = parseXml(secText);
      var secEl = descendants(secDoc, 'sec')[0];
      if (!secEl) continue;
      if (!page) page = readPageBox(secEl);
      kids(secEl, 'p').forEach(function (p) {
        blocks = blocks.concat(paraBlocks(p, ctx, 0));
      });
    }

    var title = '';
    var meta = first(parseXml(hpf || '<x/>'), 'title');
    if (meta) title = meta.textContent || '';

    return {
      format: 'hwpx',
      title: title.trim(),
      blocks: blocks,
      page: page,
      meta: { sections: sectionNames.length }
    };
  }

  DV.parseHwpx = parse;
})();
