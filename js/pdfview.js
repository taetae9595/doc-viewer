/* PDF — pdf.js로 페이지를 캔버스에 그린다. 서버로 아무것도 보내지 않는다. */
(function () {
  'use strict';

  var DV = window.DV = window.DV || {};

  DV.loadPdf = async function (arrayBuffer) {
    if (typeof pdfjsLib === 'undefined') throw new Error('PDF 해석기를 불러오지 못했습니다.');
    pdfjsLib.GlobalWorkerOptions.workerSrc = './vendor/pdfjs/pdf.worker.min.js';
    var task = pdfjsLib.getDocument({
      data: new Uint8Array(arrayBuffer),
      standardFontDataUrl: './vendor/pdfjs/standard_fonts/',
      cMapPacked: true,
      isEvalSupported: false,
      // 글꼴을 캔버스 글꼴로 등록하지 않고 글리프 윤곽선으로 직접 그린다.
      // (일부 환경에서 임베드 글꼴이 네모(□)로 보이는 문제를 막고, 임베드 폰트가 없어도 모양이 유지된다)
      disableFontFace: true,
      useSystemFonts: false
    });
    try {
      return await task.promise;
    } catch (e) {
      var msg = String(e && e.message || e);
      if (/password/i.test(msg)) {
        throw new Error('암호가 설정된 PDF입니다. 보안이 해제된 PDF로 다시 저장한 뒤 열어 주세요.');
      }
      if (/invalid|format|corrupt/i.test(msg)) {
        throw new Error('PDF 구조를 읽을 수 없습니다. 파일이 손상되었을 수 있습니다.');
      }
      throw new Error('PDF를 열지 못했습니다. ' + msg);
    }
  };

  var view = {
    doc: null,
    container: null,
    pages: [],      // [{el, num, rendered, rendering}]
    zoom: 1,
    widthCss: 0,
    token: 0,
    observer: null,
    onPageChange: null
  };

  function clearView() {
    if (view.observer) { try { view.observer.disconnect(); } catch (e) {} view.observer = null; }
    if (view.container && view.container.__onScroll) {
      var sc = view.container.closest('.doc-scroll');
      if (sc) sc.removeEventListener('scroll', view.container.__onScroll);
      view.container.__onScroll = null;
    }
    view.pages = [];
  }

  async function renderPage(entry) {
    if (entry.rendered || entry.rendering) return;
    entry.rendering = true;
    var token = view.token;
    try {
      var page = await view.doc.getPage(entry.num);
      if (token !== view.token) { entry.rendering = false; return; }
      var baseVp = page.getViewport({ scale: 1 });
      var cssScale = view.widthCss / baseVp.width;
      var vp = page.getViewport({ scale: cssScale });
      var dpr = Math.min(3, window.devicePixelRatio || 1);

      var el = entry.el;
      el.style.width = view.widthCss.toFixed(1) + 'px';
      el.style.height = vp.height.toFixed(1) + 'px';

      var canvas = el.querySelector('canvas');
      if (!canvas) {
        canvas = document.createElement('canvas');
        el.insertBefore(canvas, el.firstChild);
      }
      var renderVp = page.getViewport({ scale: cssScale * dpr });
      canvas.width = Math.floor(renderVp.width);
      canvas.height = Math.floor(renderVp.height);
      canvas.style.width = vp.width.toFixed(1) + 'px';
      canvas.style.height = vp.height.toFixed(1) + 'px';

      var ctx = canvas.getContext('2d', { alpha: false });
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
      if (token !== view.token) { entry.rendering = false; return; }

      // 텍스트 레이어(선택·검색용)
      var oldLayer = el.querySelector('.textLayer');
      if (oldLayer) oldLayer.remove();
      var layer = document.createElement('div');
      layer.className = 'textLayer';
      layer.style.width = vp.width.toFixed(1) + 'px';
      layer.style.height = vp.height.toFixed(1) + 'px';
      layer.style.setProperty('--scale-factor', String(cssScale));
      el.appendChild(layer);
      try {
        var textContent = await page.getTextContent();
        entry.text = textContent.items.map(function (i) { return i.str; }).join(' ');
        if (pdfjsLib.renderTextLayer) {
          await pdfjsLib.renderTextLayer({
            textContentSource: textContent,
            textContent: textContent,
            container: layer,
            viewport: vp,
            textDivs: []
          }).promise;
        }
      } catch (e2) {
        /* 텍스트 레이어 실패는 치명적이지 않다 */
      }
      entry.rendered = true;
      if (view.onProgress) view.onProgress();
    } catch (e) {
      entry.error = true;
    } finally {
      entry.rendering = false;
    }
  }

  function attachObserver() {
    if (!window.IntersectionObserver) {
      view.pages.forEach(renderPage);
      return;
    }
    var scroller = view.container.closest('.doc-scroll');
    view.observer = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var idx = parseInt(en.target.getAttribute('data-idx'), 10);
        var entry = view.pages[idx];
        if (entry) renderPage(entry);
      });
    }, { root: scroller || null, rootMargin: '900px 0px' });
    view.pages.forEach(function (p) { view.observer.observe(p.el); });

    // 현재 페이지 표시
    if (view.container.__onScroll) scroller.removeEventListener('scroll', view.container.__onScroll);
    var onScroll = function () {
      if (!scroller) return;
      var top = scroller.getBoundingClientRect().top;
      var best = 1, bestDist = Infinity;
      view.pages.forEach(function (p, i) {
        var d = Math.abs(p.el.getBoundingClientRect().top - top - 4);
        if (d < bestDist) { bestDist = d; best = i + 1; }
      });
      if (view.onPageChange) view.onPageChange(best);
    };
    view.container.__onScroll = onScroll;
    if (scroller) scroller.addEventListener('scroll', onScroll, { passive: true });
  }

  DV.renderPdf = async function (doc, container, opts) {
    opts = opts || {};
    clearView();
    view.doc = doc;
    view.container = container;
    view.zoom = opts.zoom || 1;
    view.onPageChange = opts.onPageChange || null;
    view.onProgress = opts.onProgress || null;
    view.token++;

    container.innerHTML = '';
    container.classList.remove('docx');
    container.classList.add('pdf-doc');

    var firstPage = await doc.getPage(1);
    var baseVp = firstPage.getViewport({ scale: 1 });
    var avail = Math.max(200, container.clientWidth || 340);
    view.widthCss = Math.min(avail, 900) * view.zoom;
    var estHeight = view.widthCss * (baseVp.height / baseVp.width);

    for (var i = 1; i <= doc.numPages; i++) {
      var el = document.createElement('div');
      el.className = 'pdf-page';
      el.id = 'pdf-page-' + i;
      el.setAttribute('data-page', String(i));
      el.setAttribute('data-idx', String(i - 1));
      el.style.width = view.widthCss.toFixed(1) + 'px';
      el.style.height = estHeight.toFixed(1) + 'px';
      var no = document.createElement('span');
      no.className = 'page-no';
      no.textContent = String(i);
      el.appendChild(no);
      container.appendChild(el);
      view.pages.push({ el: el, num: i, rendered: false, rendering: false, text: null });
    }

    attachObserver();
    await renderPage(view.pages[0]);
    return view.pages.map(function (p) { return p.el; });
  };

  DV.scrollToPage = function (container, n, smooth) {
    var pg = container.querySelector('#pdf-page-' + n);
    if (!pg) return;
    var scroller = container.closest('.doc-scroll') || container.parentElement;
    if (!scroller) return;
    var top = scroller.scrollTop + pg.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 4;
    try {
      scroller.scrollTo({ top: Math.max(0, top), behavior: smooth ? 'smooth' : 'auto' });
    } catch (e) {
      scroller.scrollTop = Math.max(0, top);
    }
  };

  // 검색용: 페이지별 텍스트를 모아 두고 처음 일치하는 쪽을 알려 준다
  DV.pdfFindPage = async function (doc, query) {
    var needle = query.toLocaleLowerCase();
    for (var i = 1; i <= doc.numPages; i++) {
      var entry = view.pages[i - 1];
      var text = entry && entry.text;
      if (!text) {
        try {
          var page = await doc.getPage(i);
          var tc = await page.getTextContent();
          text = tc.items.map(function (it) { return it.str; }).join(' ');
          if (entry) entry.text = text;
        } catch (e) {
          text = '';
        }
      }
      if (text && text.toLocaleLowerCase().indexOf(needle) !== -1) return i;
    }
    return 0;
  };
})();
