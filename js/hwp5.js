/* HWP 5.0 바이너리 어댑터 — hwp.js(Apache-2.0) 파서 결과를 공통 문서 모델로 변환한다. */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  function rgb(c) {
    if (!c) return null;
    if (Array.isArray(c) && c.length >= 3) {
      return 'rgb(' + (c[0] | 0) + ',' + (c[1] | 0) + ',' + (c[2] | 0) + ')';
    }
    return null;
  }

  var ALIGN = { 0: 'justify', 1: 'left', 2: 'right', 3: 'center' };

  function charStyle(info, idx) {
    var cs = idx != null && idx >= 0 && info.charShapes ? info.charShapes[idx] : null;
    if (!cs) return { bold: false, italic: false, underline: false, color: null, size: 12, shade: null };
    // hwp.js는 글자 크기를 pt 단위로 돌려준다(1200 → 12). 혹시 HWPUNIT로 오는 경우도 100으로 나눈다.
    var raw = cs.fontBaseSize || 1200;
    var pt = raw > 200 ? raw / 100 : raw;
    return {
      bold: !!(cs.attr & 0x02),
      italic: !!(cs.attr & 0x01),
      underline: !!(cs.attr & 0x04),
      color: rgb(cs.color),
      size: pt,
      shade: null
    };
  }

  function charText(value) {
    if (typeof value === 'string') return value;
    if (typeof value !== 'number') return '';
    switch (value) {
      case 13: return '';       // 문단 끝
      case 10: return '\n';     // 줄바꿈
      case 9: return '\t';      // 탭
      case 0: return '';
      case 24: return '';       // 하이픈/제어
      case 30: return '';       // 묶음 빈칸
      case 31: return ' ';
      default:
        if (value < 32) return '';
        return String.fromCharCode(value);
    }
  }

  function paragraphRuns(p, info) {
    var runs = [];
    var content = p.content || [];
    var buffer = (p.shapeBuffer || []).slice().sort(function (a, b) { return a.pos - b.pos; });
    var bi = 0;
    var shapeIdx = p.shapeIndex;
    for (var i = 0; i < content.length; i++) {
      while (bi < buffer.length && buffer[bi].pos <= i) {
        shapeIdx = buffer[bi].shapeIndex;
        bi++;
      }
      var ch = content[i];
      if (!ch || ch.type !== 0) continue;
      var text = charText(ch.value);
      if (!text) continue;
      var st = charStyle(info, shapeIdx);
      var last = runs[runs.length - 1];
      if (last && last.bold === st.bold && last.italic === st.italic && last.color === st.color && last.size === st.size && last.underline === st.underline) {
        last.text += text;
      } else {
        runs.push({ text: text, bold: st.bold, italic: st.italic, underline: st.underline, color: st.color, size: st.size });
      }
    }
    return runs;
  }

  function blocksFromParagraphs(paragraphs, info, depth) {
    var blocks = [];
    (paragraphs || []).forEach(function (p) {
      var runs = paragraphRuns(p, info);
      var align = ALIGN[p.aligns] || 'justify';
      var controls = p.controls || [];
      var hasBlockControl = controls.some(function (c) { return isTable(c) || isPicture(c); });

      if (runs.length || !hasBlockControl) {
        blocks.push({ t: 'p', runs: runs, align: align, empty: !runs.some(function (r) { return r.text.trim(); }) });
      }
      controls.forEach(function (c) {
        if (isTable(c)) blocks.push(tableBlock(c, info, (depth || 0) + 1));
        else if (isPicture(c)) {
          var img = pictureBlock(c, info);
          if (img) blocks.push(img);
        } else if (isShapeWithContent(c) && (depth || 0) < 4) {
          // 글상자 등: 내부 문단을 그대로 이어 붙인다
          (c.content || []).forEach(function (list) {
            if (list && list.items) blocks = blocks.concat(blocksFromParagraphs(list.items, info, (depth || 0) + 1));
          });
        }
      });
    });
    return blocks;
  }

  function isTable(c) { return c && c.content && typeof c.rowCount === 'number' && Array.isArray(c.content); }
  function isPicture(c) { return c && c.info && typeof c.info.binID === 'number'; }
  function isShapeWithContent(c) { return c && Array.isArray(c.content) && !isTable(c) && (c.content[0] && c.content[0].items); }

  function tableBlock(control, info, depth) {
    var rows = [];
    var cells = [];
    var maxCol = 0;
    (control.content || []).forEach(function (rowList, r) {
      var row = [];
      (rowList || []).forEach(function (list) {
        var a = list.attribute || {};
        var blocks = blocksFromParagraphs(list.items || [], info, depth);
        if (!blocks.length) blocks.push({ t: 'p', runs: [], empty: true });
        var bf = info.borderFills && a.borderFillID != null ? info.borderFills[a.borderFillID] : null;
        var cs = Math.max(1, a.colSpan || 1);
        row.push({
          blocks: blocks,
          colSpan: cs,
          rowSpan: Math.max(1, a.rowSpan || 1),
          fill: bf && bf.backgroundColor ? rgb(bf.backgroundColor) : null,
          header: r === 0
        });
        if (a.width) {
          var col = Math.max(0, a.column || 0);
          cells.push({ c: col, w: a.width / 100, cs: cs });
          if (col + cs > maxCol) maxCol = col + cs;
        }
      });
      rows.push(row);
    });
    var n = control.columnCount || maxCol || 1;
    var widths = DV.solveColWidths ? DV.solveColWidths(cells, n, (control.width || 0) / 100) : [];
    return { t: 'table', rows: rows, widths: widths, rowCount: control.rowCount, colCount: n };
  }

  function pictureBlock(control, info) {
    var bin = info.binData && info.binData[control.info.binID];
    if (!bin || !bin.payload) return null;
    var ext = (bin.extension || 'png').toLowerCase().replace('tiff', 'tif');
    var mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', tif: 'image/tiff', tiff: 'image/tiff', wmf: 'image/wmf', emf: 'image/emf' }[ext] || 'image/png';
    var bytes = bin.payload;
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes);
    var url;
    if (['png', 'jpg', 'jpeg', 'gif', 'bmp'].indexOf(ext) === -1) {
      // 브라우저가 그리지 못하는 형식(wmf/emf 등)
      return null;
    }
    var blob = new Blob([bytes], { type: mime });
    url = URL.createObjectURL(blob);
    return {
      t: 'image',
      src: url,
      width: control.width ? control.width / 100 : 0,
      height: control.height ? control.height / 100 : 0,
      alt: '문서 이미지'
    };
  }

  async function parse(arrayBuffer) {
    if (!window.HwpJs || typeof window.HwpJs.parse !== 'function') {
      throw new Error('한글 파일 해석기를 불러오지 못했습니다.');
    }
    var head = new Uint8Array(arrayBuffer, 0, Math.min(8, arrayBuffer.byteLength));
    var sig = Array.prototype.join.call(head, ',');
    // CFB(OLE) 시그니처 d0 cf 11 e0 a1 b1 1a e1
    if (sig !== '208,207,17,224,161,177,26,225') {
      if (head[0] === 0x50 && head[1] === 0x4b) {
        throw new Error('이 파일은 HWPX(압축 형식)입니다. 확장자를 .hwpx로 바꾸거나 HWPX 파일을 열어 주세요.');
      }
      throw new Error('한글 5.0(.hwp) 형식이 아닙니다. 예전 한글 3.0·배포용 문서이거나 다른 프로그램의 파일일 수 있습니다.');
    }

    var doc;
    try {
      doc = window.HwpJs.parse(new Uint8Array(arrayBuffer), { type: 'array' });
    } catch (e) {
      var msg = String(e && e.message || e);
      if (/password|encrypt|복호/i.test(msg)) {
        throw new Error('암호가 설정된 한글 문서입니다. 한/글에서 암호를 해제한 뒤 다시 열어 주세요.');
      }
      throw new Error('한글 문서 구조를 읽지 못했습니다. (손상되었거나 지원하지 않는 버전일 수 있습니다)\n' + msg);
    }

    var info = doc.info || {};
    var blocks = [];
    var page = null;
    (doc.sections || []).forEach(function (section, si) {
      if (si > 0) blocks.push({ t: 'pagebreak' });
      if (!page && section && section.width) {
        page = {
          width: section.width / 100,
          height: section.height / 100,
          ml: (section.paddingLeft || 0) / 100,
          mr: (section.paddingRight || 0) / 100,
          mt: (section.paddingTop || 0) / 100,
          mb: (section.paddingBottom || 0) / 100
        };
      }
      blocks = blocks.concat(blocksFromParagraphs(section.content || [], info, 0));
    });

    var version = doc.header && doc.header.version ? doc.header.version : {};
    return {
      format: 'hwp',
      title: '',
      blocks: blocks,
      page: page,
      meta: {
        version: [version.major, version.minor, version.build, version.revision].filter(function (x) { return x != null; }).join('.'),
        sections: (doc.sections || []).length
      }
    };
  }

  DV.parseHwp = parse;
})();
