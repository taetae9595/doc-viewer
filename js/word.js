/* 워드(.docx) — mammoth.js로 HTML 변환 후 안전하게 정리해 넣는다. */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  var ALLOWED = {
    P: 1, DIV: 1, SPAN: 1, BR: 1, H1: 1, H2: 1, H3: 1, H4: 1, H5: 1, H6: 1,
    STRONG: 1, B: 1, EM: 1, I: 1, U: 1, S: 1, SUP: 1, SUB: 1, SMALL: 1,
    UL: 1, OL: 1, LI: 1, TABLE: 1, THEAD: 1, TBODY: 1, TFOOT: 1, TR: 1, TD: 1, TH: 1,
    IMG: 1, FIGURE: 1, FIGCAPTION: 1, BLOCKQUOTE: 1, HR: 1, A: 1, CODE: 1, PRE: 1
  };

  function sanitize(html) {
    var tpl = document.createElement('template');
    tpl.innerHTML = html;
    var root = tpl.content;

    (function walk(node) {
      var children = Array.prototype.slice.call(node.childNodes);
      children.forEach(function (child) {
        if (child.nodeType === 1) {
          var tag = child.tagName;
          if (!ALLOWED[tag]) {
            // 허용되지 않은 태그는 내용만 남기고 벗긴다
            if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'IFRAME' || tag === 'OBJECT' || tag === 'EMBED' || tag === 'LINK' || tag === 'META') {
              node.removeChild(child);
              return;
            }
            while (child.firstChild) node.insertBefore(child.firstChild, child);
            node.removeChild(child);
            return;
          }
          var attrs = Array.prototype.slice.call(child.attributes);
          attrs.forEach(function (a) {
            var n = a.name.toLowerCase();
            if (n.indexOf('on') === 0) { child.removeAttribute(a.name); return; }
            if (n === 'src' && tag === 'IMG') {
              if (!/^(data:|blob:)/i.test(a.value)) child.removeAttribute(a.name);
              return;
            }
            if (n === 'href') {
              if (/^\s*javascript:/i.test(a.value)) child.removeAttribute(a.name);
              return;
            }
            if (n === 'class' || n === 'alt' || n === 'colspan' || n === 'rowspan' || n === 'width' || n === 'height' || n === 'style') return;
            child.removeAttribute(a.name);
          });
          walk(child);
        }
      });
    })(root);

    var box = document.createElement('div');
    box.appendChild(root);
    return box;
  }

  async function parse(arrayBuffer) {
    if (typeof mammoth === 'undefined') throw new Error('워드 해석기를 불러오지 못했습니다.');
    var result;
    try {
      result = await mammoth.convertToHtml(
        { arrayBuffer: arrayBuffer },
        {
          styleMap: [
            "p[style-name='Title'] => h1.doc-title:fresh",
            "p[style-name='Heading 1'] => h1:fresh",
            "p[style-name='Heading 2'] => h2:fresh",
            "p[style-name='Heading 3'] => h3:fresh",
            "p[style-name='제목 1'] => h1:fresh",
            "p[style-name='제목 2'] => h2:fresh",
            "p[style-name='제목 3'] => h3:fresh"
          ],
          includeDefaultStyleMap: true
        }
      );
    } catch (e) {
      throw new Error('워드 문서를 읽지 못했습니다. 파일이 손상되었거나 암호가 걸려 있을 수 있습니다.\n' + (e && e.message ? e.message : ''));
    }
    var node = sanitize(result.value || '');
    return {
      format: 'docx',
      title: '',
      html: node.innerHTML,
      messages: (result.messages || []).filter(function (m) { return m.type === 'error'; }).length,
      meta: {}
    };
  }

  DV.parseDocx = parse;
})();
