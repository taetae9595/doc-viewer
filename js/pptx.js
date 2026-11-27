/* PPTX(.pptx) — JSZip + OOXML 파싱으로 슬라이드를 카드 형태로 그린다. */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  function ln(el) { return el.localName || el.nodeName.replace(/^.*:/, ''); }
  function kids(el, name) {
    var out = [];
    if (!el) return out;
    for (var i = 0; i < el.childNodes.length; i++) {
      var c = el.childNodes[i];
      if (c.nodeType === 1 && (!name || ln(c) === name)) out.push(c);
    }
    return out;
  }
  function first(el, name) {
    var l = kids(el, name);
    return l.length ? l[0] : null;
  }
  function desc(el, name) {
    var out = [];
    if (!el) return out;
    var all = el.getElementsByTagName('*');
    for (var i = 0; i < all.length; i++) if (ln(all[i]) === name) out.push(all[i]);
    return out;
  }
  function attr(el, name) {
    if (!el) return null;
    var v = el.getAttribute(name);
    if (v !== null) return v;
    if (el.attributes) {
      for (var i = 0; i < el.attributes.length; i++) if (el.attributes[i].localName === name) return el.attributes[i].value;
    }
    return null;
  }
  function n(el, name, dflt) {
    var v = attr(el, name);
    if (v == null || v === '') return dflt === undefined ? 0 : dflt;
    var x = parseFloat(v);
    return isNaN(x) ? dflt : x;
  }
  function parseXml(text) {
    var doc = new DOMParser().parseFromString(text, 'application/xml');
    if (doc.getElementsByTagName('parsererror').length) throw new Error('슬라이드 XML을 읽을 수 없습니다.');
    return doc;
  }

  function colorOf(rPr) {
    if (!rPr) return null;
    var fill = first(rPr, 'solidFill');
    if (!fill) return null;
    var srgb = first(fill, 'srgbClr');
    if (srgb && attr(srgb, 'val')) return '#' + attr(srgb, 'val');
    var scheme = first(fill, 'schemeClr');
    if (scheme) {
      var map = { tx1: '#000000', tx2: '#44546a', bg1: '#ffffff', bg2: '#e7e6e6', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47' };
      return map[attr(scheme, 'val')] || null;
    }
    return null;
  }

  function readTextBody(txBody) {
    var paras = [];
    kids(txBody, 'p').forEach(function (pEl) {
      var pPr = first(pEl, 'pPr');
      var level = n(pPr, 'lvl', 0);
      var align = attr(pPr, 'algn');
      var bulletOn = false;
      if (pPr) {
        bulletOn = kids(pPr, 'buChar').length > 0 || kids(pPr, 'buAutoNum').length > 0;
      }
      var runs = [];
      var hasText = false;
      kids(pEl).forEach(function (node) {
        var tag = ln(node);
        if (tag === 'r' || tag === 'fld') {
          var rPr = first(node, 'rPr');
          var sizes = rPr ? n(rPr, 'sz', 0) / 100 : 0;
          var t = desc(node, 't').map(function (x) { return x.textContent; }).join('');
          if (!t) return;
          hasText = true;
          runs.push({
            text: t,
            size: sizes || null,
            bold: rPr ? (attr(rPr, 'b') === '1' || attr(rPr, 'b') === 'true') : false,
            italic: rPr ? (attr(rPr, 'i') === '1' || attr(rPr, 'i') === 'true') : false,
            underline: rPr ? (attr(rPr, 'u') && attr(rPr, 'u') !== 'none') : false,
            color: colorOf(rPr)
          });
        } else if (tag === 'br') {
          runs.push({ text: '\n' });
        }
      });
      if (hasText || runs.length) paras.push({ runs: runs, align: align, level: level, bullet: bulletOn });
    });
    return paras;
  }

  function readTable(tblEl) {
    var grid = kids(tblEl, 'tblGrid')[0];
    var colWidths = grid ? kids(grid, 'gridCol').map(function (c) { return n(c, 'w', 0); }) : [];
    var rows = [];
    kids(tblEl, 'tr').forEach(function (trEl) {
      var row = [];
      kids(trEl, 'tc').forEach(function (tcEl) {
        var tcPr = first(tcEl, 'tcPr');
        var fill = tcPr ? colorOf(tcPr) : null;
        var paras = readTextBody(first(tcEl, 'txBody'));
        row.push({
          paragraphs: paras,
          colspan: tcPr ? Math.max(1, n(tcPr, 'gridSpan', 1)) : 1,
          rowspan: tcPr ? Math.max(1, n(tcPr, 'rowSpan', 1)) : 1,
          fill: fill ? withAlpha(fill) : null
        });
      });
      rows.push(row);
    });
    return { rows: rows, colWidths: colWidths };
  }

  function withAlpha(hex) {
    return hex;
  }

  function readXfrm(spPr) {
    var xfrm = spPr ? first(spPr, 'xfrm') : null;
    if (!xfrm) return null;
    var off = first(xfrm, 'off');
    var ext = first(xfrm, 'ext');
    if (!off || !ext) return null;
    return { x: n(off, 'x', 0), y: n(off, 'y', 0), w: n(ext, 'cx', 0), h: n(ext, 'cy', 0) };
  }

  // 레이아웃/마스터에서 자리표시자 위치를 물려받는다 (슬라이드 XML에는 생략되는 경우가 많다)
  async function readPlaceholderMap(zip, partPath) {
    var map = { byIdx: {}, byType: {} };
    if (!partPath) return map;
    var f = zip.file(partPath);
    if (!f) return map;
    var doc;
    try { doc = parseXml(await f.async('string')); } catch (e) { return map; }
    var tree = desc(doc, 'spTree')[0];
    if (!tree) return map;
    kids(tree).forEach(function (sp) {
      if (ln(sp) !== 'sp') return;
      var ph = desc(sp, 'ph')[0];
      var box = readXfrm(first(sp, 'spPr'));
      if (!box) return;
      if (ph) {
        var idx = attr(ph, 'idx');
        var type = attr(ph, 'type') || 'body';
        if (idx != null) map.byIdx[idx] = box;
        if (!map.byType[type]) map.byType[type] = box;
      }
    });
    return map;
  }

  async function relTarget(zip, partPath, typeSuffix) {
    var dir = partPath.replace(/[^/]+$/, '');
    var relPath = dir + '_rels/' + partPath.split('/').pop() + '.rels';
    var f = zip.file(relPath);
    if (!f) return null;
    var rels;
    try { rels = parseXml(await f.async('string')); } catch (e) { return null; }
    var found = null;
    desc(rels, 'Relationship').forEach(function (r) {
      var t = attr(r, 'Type') || '';
      var target = attr(r, 'Target') || '';
      if (!found && t.indexOf(typeSuffix) !== -1) {
        if (target.indexOf('/') === 0) found = target.replace(/^\//, '');
        else found = (dir + target).replace(/\/\.\//g, '/').replace(/[^/]+\/\.\.\//g, '');
      }
    });
    return found;
  }

  function resolveRelative(baseDir, target) {
    var parts = (baseDir + target).split('/');
    var out = [];
    parts.forEach(function (p) {
      if (p === '.' || p === '') return;
      if (p === '..') out.pop();
      else out.push(p);
    });
    return out.join('/');
  }

  async function parse(arrayBuffer) {
    if (typeof JSZip === 'undefined') throw new Error('압축 해제 라이브러리를 불러오지 못했습니다.');
    var zip;
    try {
      zip = await JSZip.loadAsync(arrayBuffer);
    } catch (e) {
      throw new Error('PPTX 압축 구조를 읽을 수 없습니다. 손상된 파일이거나 구형 .ppt 형식일 수 있습니다.');
    }
    var presFile = zip.file('ppt/presentation.xml');
    if (!presFile) throw new Error('PPTX 구조가 아닙니다. 구형 .ppt 형식은 브라우저에서 열 수 없습니다. PowerPoint에서 .pptx로 저장해 주세요.');
    var pres = parseXml(await presFile.async('string'));
    var sldSz = desc(pres, 'sldSz')[0];
    var cx = sldSz ? n(sldSz, 'cx', 9144000) : 9144000;
    var cy = sldSz ? n(sldSz, 'cy', 6858000) : 6858000;

    var slideNames = Object.keys(zip.files)
      .filter(function (p) { return /^ppt\/slides\/slide\d+\.xml$/i.test(p); })
      .sort(function (a, b) { return parseInt(a.match(/slide(\d+)/)[1], 10) - parseInt(b.match(/slide(\d+)/)[1], 10); });

    var slides = [];
    for (var i = 0; i < slideNames.length; i++) {
      var path = slideNames[i];
      var num = parseInt(path.match(/slide(\d+)/)[1], 10);
      var xml = await zip.file(path).async('string');
      var sld = parseXml(xml);
      var spTree = desc(sld, 'spTree')[0];

      // 관계(rels): rId → 미디어 경로
      var relMap = {};
      var relPath = 'ppt/slides/_rels/slide' + num + '.xml.rels';
      var relFile = zip.file(relPath);
      if (relFile) {
        var rels = parseXml(await relFile.async('string'));
        desc(rels, 'Relationship').forEach(function (r) {
          var id = attr(r, 'Id'), target = attr(r, 'Target');
          if (id && target) {
            relMap[id] = target.replace(/^\.\.\//, 'ppt/');
          }
        });
      }

      var slideDir = 'ppt/slides/';
      var layoutPath = null;
      {
        var rf = zip.file('ppt/slides/_rels/slide' + num + '.xml.rels');
        if (rf) {
          var rr = parseXml(await rf.async('string'));
          desc(rr, 'Relationship').forEach(function (r) {
            var t = attr(r, 'Type') || '';
            if (t.indexOf('/slideLayout') !== -1) layoutPath = resolveRelative('ppt/slides/', attr(r, 'Target') || '');
          });
        }
      }
      var layoutMap = await readPlaceholderMap(zip, layoutPath);
      var masterMap = { byIdx: {}, byType: {} };
      if (layoutPath) {
        var masterPath = await relTarget(zip, layoutPath, '/slideMaster');
        masterMap = await readPlaceholderMap(zip, masterPath);
      }
      var phMap = { byIdx: Object.assign({}, masterMap.byIdx, layoutMap.byIdx), byType: Object.assign({}, masterMap.byType, layoutMap.byType) };

      var shapes = [];
      var tree = spTree ? kids(spTree) : [];
      for (var s = 0; s < tree.length; s++) {
        var node = tree[s];
        var tag = ln(node);
        var name = attr(desc(node, 'cNvPr')[0], 'name') || '';
        if (tag === 'sp') {
          var spPr = first(node, 'spPr');
          var box = readXfrm(spPr);
          var txBody = first(node, 'txBody');
          if (!txBody) continue;
          var paras = readTextBody(txBody);
          if (!paras.length) continue;
          var bodyPr = first(txBody, 'bodyPr');
          var ph = desc(node, 'ph')[0];
          var phType = ph ? (attr(ph, 'type') || 'body') : null;
          var phIdx = ph ? attr(ph, 'idx') : null;
          if (!box) {
            if (ph) {
              box = (phIdx != null && phMap.byIdx[phIdx]) || phMap.byType[phType] || null;
            }
            if (!box) box = { x: 0, y: 0, w: cx, h: cy / 4 };
          }
          var defaultPt = 18;
          if (phType === 'title' || phType === 'ctrTitle') defaultPt = 40;
          else if (phType === 'subTitle') defaultPt = 24;
          var bodyBullets = phType === 'body' || phType === 'obj';
          shapes.push({
            t: 'text',
            box: box,
            anchor: bodyPr ? attr(bodyPr, 'anchor') : (phType === 'ctrTitle' ? 'ctr' : 't'),
            defaultPt: defaultPt,
            bodyBullets: bodyBullets,
            paras: paras,
            name: name
          });
        } else if (tag === 'pic') {
          var picSpPr = first(node, 'spPr');
          var pbox = readXfrm(picSpPr);
          var blip = desc(node, 'blip')[0];
          var embed = blip ? attr(blip, 'embed') : null;
          var target = embed ? relMap[embed] : null;
          if (!target || !pbox) continue;
          var f = zip.file(target);
          if (!f) continue;
          var b64 = await f.async('base64');
          var ext = (target.split('.').pop() || '').toLowerCase();
          var mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', svg: 'image/svg+xml', emf: 'image/emf', wmf: 'image/wmf', tif: 'image/tiff' }[ext] || 'image/png';
          shapes.push({ t: 'pic', box: pbox, src: 'data:' + mime + ';base64,' + b64 });
        } else if (tag === 'graphicFrame') {
          var gbox = readXfrm(node);
          var tbl = desc(node, 'tbl')[0];
          if (!tbl || !gbox) continue;
          shapes.push({ t: 'table', box: gbox, table: readTable(tbl) });
        } else if (tag === 'grpSp') {
          // 그룹은 내부 도형을 그대로 펼친다(그룹 변환은 근사)
          var gxfrm = first(node, 'grpSpPr') ? first(first(node, 'grpSpPr'), 'xfrm') : null;
          var chOff = gxfrm ? first(gxfrm, 'chOff') : null;
          var chExt = gxfrm ? first(gxfrm, 'chExt') : null;
          var gOff = gxfrm ? first(gxfrm, 'off') : null;
          var gExt = gxfrm ? first(gxfrm, 'ext') : null;
          var sx = chExt && gExt && n(chExt, 'cx', 0) ? n(gExt, 'cx', 0) / n(chExt, 'cx', 1) : 1;
          var sy = chExt && gExt && n(chExt, 'cy', 0) ? n(gExt, 'cy', 0) / n(chExt, 'cy', 1) : 1;
          var tx = (gOff && chOff) ? n(gOff, 'x', 0) - n(chOff, 'x', 0) * sx : 0;
          var ty = (gOff && chOff) ? n(gOff, 'y', 0) - n(chOff, 'y', 0) * sy : 0;
          var sub = kids(node);
          for (var k = 0; k < sub.length; k++) {
            var sn = sub[k];
            var st = ln(sn);
            if (st !== 'sp' && st !== 'pic') continue;
            var sbox = readXfrm(first(sn, 'spPr'));
            if (!sbox) continue;
            var mapped = { x: sbox.x * sx + tx, y: sbox.y * sy + ty, w: sbox.w * sx, h: sbox.h * sy };
            if (st === 'sp') {
              var tb = first(sn, 'txBody');
              if (!tb) continue;
              var ps = readTextBody(tb);
              if (ps.length) shapes.push({ t: 'text', box: mapped, anchor: 't', paras: ps });
            } else {
              var b2 = desc(sn, 'blip')[0];
              var em2 = b2 ? attr(b2, 'embed') : null;
              var tgt = em2 ? relMap[em2] : null;
              if (tgt && zip.file(tgt)) {
                var b64b = await zip.file(tgt).async('base64');
                var e2 = (tgt.split('.').pop() || '').toLowerCase();
                var m2 = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp' }[e2] || 'image/png';
                shapes.push({ t: 'pic', box: mapped, src: 'data:' + m2 + ';base64,' + b64b });
              }
            }
          }
        }
      }
      slides.push({ number: num, shapes: shapes });
    }

    return {
      format: 'pptx',
      title: '',
      width: cx,
      height: cy,
      slides: slides,
      meta: { slideCount: slides.length }
    };
  }

  // ── 렌더링: 논리 폭 1000px 기준으로 그린 뒤 카드 폭에 맞춰 축소 ──
  var LOGICAL = 1000;

  function buildParaHTML(paras, pxPerPt, basePt, bodyBullets) {
    var frag = document.createDocumentFragment();
    paras.forEach(function (para) {
      if (bodyBullets && !para.bullet && para.runs.length && para.level === 0) para.bullet = true;
      var p = document.createElement('p');
      var alignMap = { l: 'left', ctr: 'center', r: 'right', just: 'justify' };
      if (para.align && alignMap[para.align]) p.style.textAlign = alignMap[para.align];
      if (para.level) p.style.paddingLeft = (para.level * 1.4) + 'em';
      if (para.bullet) {
        p.style.paddingLeft = ((para.level || 0) * 1.4 + 1.1) + 'em';
        p.style.textIndent = '-1.1em';
        var b = document.createElement('span');
        b.textContent = '• ';
        b.style.textIndent = '0';
        p.appendChild(b);
      }
      para.runs.forEach(function (r) {
        if (r.text === '\n') { p.appendChild(document.createElement('br')); return; }
        var span = document.createElement('span');
        span.textContent = r.text;
        var sizePt = r.size || basePt || 18;
        span.style.fontSize = (sizePt * pxPerPt).toFixed(1) + 'px';
        if (r.bold) span.style.fontWeight = '700';
        if (r.italic) span.style.fontStyle = 'italic';
        if (r.underline) span.style.textDecoration = 'underline';
        if (r.color) span.style.color = r.color;
        p.appendChild(span);
      });
      if (!para.runs.length) p.appendChild(document.createElement('br'));
      frag.appendChild(p);
    });
    return frag;
  }

  function renderPptx(model, container) {
    container.innerHTML = '';
    var pxPerEmu = LOGICAL / model.width;
    var logicalH = model.height * pxPerEmu;
    var pxPerPt = 12700 * pxPerEmu;   // 1pt = 12700 EMU

    var list = document.createElement('div');
    list.className = 'slides';

    var scalers = [];

    model.slides.forEach(function (slide, idx) {
      var caption = document.createElement('div');
      caption.className = 'slide-no';
      caption.textContent = '슬라이드 ' + (idx + 1) + ' / ' + model.slides.length;
      list.appendChild(caption);

      var card = document.createElement('div');
      card.className = 'slide';
      card.id = 'ppt-slide-' + (idx + 1);
      card.setAttribute('data-slide', String(idx + 1));
      card.style.aspectRatio = model.width + ' / ' + model.height;

      var inner = document.createElement('div');
      inner.className = 'slide-inner';
      inner.style.width = LOGICAL + 'px';
      inner.style.height = logicalH.toFixed(1) + 'px';

      slide.shapes.forEach(function (sh) {
        var boxEl = document.createElement('div');
        boxEl.className = 'sh';
        boxEl.style.left = (sh.box.x * pxPerEmu).toFixed(1) + 'px';
        boxEl.style.top = (sh.box.y * pxPerEmu).toFixed(1) + 'px';
        boxEl.style.width = Math.max(4, sh.box.w * pxPerEmu).toFixed(1) + 'px';
        boxEl.style.height = Math.max(4, sh.box.h * pxPerEmu).toFixed(1) + 'px';

        if (sh.t === 'text') {
          boxEl.className += ' sh-text';
          boxEl.style.display = 'flex';
          boxEl.style.flexDirection = 'column';
          boxEl.style.justifyContent = sh.anchor === 'ctr' ? 'center' : (sh.anchor === 'b' ? 'flex-end' : 'flex-start');
          var hasSized = sh.paras.some(function (p) { return p.runs.some(function (r) { return r.size; }); });
          boxEl.appendChild(buildParaHTML(sh.paras, pxPerPt, hasSized ? 0 : (sh.defaultPt || 18), sh.bodyBullets));
        } else if (sh.t === 'table') {
          var table = document.createElement('table');
          var cols = sh.table.colWidths || [];
          if (cols.length) {
            var cg = document.createElement('colgroup');
            var tw = cols.reduce(function (a, b) { return a + b; }, 0);
            cols.forEach(function (w) {
              var c = document.createElement('col');
              c.style.width = ((w / tw) * 100).toFixed(2) + '%';
              cg.appendChild(c);
            });
            table.appendChild(cg);
          }
          var tbody = document.createElement('tbody');
          sh.table.rows.forEach(function (row) {
            var tr = document.createElement('tr');
            row.forEach(function (cell) {
              var td = document.createElement('td');
              if (cell.colspan > 1) td.colSpan = cell.colspan;
              if (cell.rowspan > 1) td.rowSpan = cell.rowspan;
              if (cell.fill) td.style.backgroundColor = cell.fill;
              var sized = cell.paragraphs.some(function (p) { return p.runs.some(function (r) { return r.size; }); });
              td.appendChild(buildParaHTML(cell.paragraphs.length ? cell.paragraphs : [{ runs: [] }], pxPerPt, sized ? 0 : 18, false));
              tr.appendChild(td);
            });
            tbody.appendChild(tr);
          });
          table.appendChild(tbody);
          boxEl.appendChild(table);
        } else if (sh.t === 'pic') {
          var img = document.createElement('img');
          img.src = sh.src;
          img.alt = '슬라이드 이미지';
          img.loading = 'lazy';
          boxEl.appendChild(img);
        }
        inner.appendChild(boxEl);
      });

      card.appendChild(inner);
      list.appendChild(card);
      scalers.push({ card: card, inner: inner });
    });

    container.appendChild(list);

    function layout() {
      scalers.forEach(function (s) {
        var w = s.card.clientWidth;
        if (!w) return;
        var scale = w / LOGICAL;
        s.inner.style.transform = 'scale(' + scale.toFixed(4) + ')';
        s.card.style.height = (logicalH * scale).toFixed(1) + 'px';
        s.card.style.aspectRatio = 'auto';
      });
    }

    layout();
    if (window.ResizeObserver) {
      var ro = new ResizeObserver(function () { layout(); });
      scalers.forEach(function (s) { ro.observe(s.card); });
      container.__ro = ro;
    } else {
      window.addEventListener('resize', layout);
    }
  }

  DV.parsePptx = parse;
  DV.renderPptx = renderPptx;
})();
