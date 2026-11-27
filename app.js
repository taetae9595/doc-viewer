/* 내 문서뷰어 — 앱 컨트롤러 */
(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  var els = {
    back: $('btn-back'),
    theme: $('btn-theme'),
    title: $('app-title'),
    sub: $('app-sub'),
    home: $('home'),
    viewer: $('viewer'),
    picker: $('picker'),
    input: $('file-input'),
    dropHint: $('drop-hint'),
    recentList: $('recent-list'),
    emptyRecent: $('empty-recent'),
    clearRecent: $('btn-clear-recent'),
    saveContent: $('save-content'),
    docMeta: $('doc-meta'),
    toolbar: $('toolbar'),
    docScroll: $('doc-scroll'),
    doc: $('doc'),
    searchbar: $('searchbar'),
    searchInput: $('search-input'),
    searchCount: $('search-count'),
    pagebar: $('pagebar'),
    pageCount: $('page-count'),
    tabbar: $('tabbar'),
    status: $('status'),
    fontGroup: $('font-group'),
    loading: $('loading'),
    loadingText: $('loading-text'),
    errorModal: $('error-modal'),
    errorBody: $('error-body'),
    zoomLevel: $('zoom-level')
  };

  var S = {
    format: null,
    fileName: '',
    fileSize: 0,
    model: null,
    pdfDoc: null,
    pdfPage: 1,
    marks: [],
    markIndex: 0,
    query: '',
    zoom: 1,
    fontStep: 1,           // 0 작게, 1 보통, 2 크게
    pdfToken: 0,
    sheets: [],
    activeSheet: 0
  };

  var FONT_PX = [14, 16, 19];
  var FORMAT_LABEL = { hwpx: 'HWPX', hwp: 'HWP', pdf: 'PDF', sheet: '엑셀', docx: '워드', pptx: 'PPT' };
  var FORMAT_CLASS = { hwpx: 't-hwp', hwp: 't-hwp', pdf: 't-pdf', sheet: 't-xls', docx: 't-doc', pptx: 't-ppt' };

  // ── 테마 ───────────────────────────────────────────────────────
  function applyTheme(mode) {
    document.documentElement.setAttribute('data-theme', mode);
    try { localStorage.setItem('dv-theme', mode); } catch (e) {}
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', mode === 'dark' ? '#11151a' : '#1f4e79');
  }
  (function initTheme() {
    var saved = null;
    try { saved = localStorage.getItem('dv-theme'); } catch (e) {}
    if (!saved) saved = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
    applyTheme(saved);
  })();
  function rerenderForTheme() {
    if (!S.format) return;
    if (S.format === 'hwpx' || S.format === 'hwp') {
      if (S.model) DV.renderModel(S.model, els.doc);
    } else if (S.format === 'sheet') {
      showSheet(S.activeSheet);
    } else if (S.format === 'pptx') {
      DV.renderPptx(S.model, els.doc);
    }
    if (isPaged()) applyZoom();
    if (S.query) runSearch(S.query, true);
  }

  els.theme.addEventListener('click', function () {
    applyTheme(document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark');
    rerenderForTheme();
  });

  // ── 최근 파일 저장소(IndexedDB) ────────────────────────────────
  var DB_NAME = 'docviewer';
  var DB_VER = 1;

  function openDb() {
    return new Promise(function (resolve, reject) {
      var req = indexedDB.open(DB_NAME, DB_VER);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('recent')) {
          var st = db.createObjectStore('recent', { keyPath: 'id' });
          st.createIndex('ts', 'ts');
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error); };
    });
  }

  function dbTx(mode, fn) {
    return openDb().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('recent', mode);
        var store = tx.objectStore('recent');
        var val;
        try { val = fn(store); } catch (e) { reject(e); return; }
        tx.oncomplete = function () { resolve(val && val.result !== undefined ? val.result : val); };
        tx.onerror = function () { reject(tx.error); };
      });
    });
  }

  function listRecent() {
    if (!('indexedDB' in window)) return Promise.resolve([]);
    return openDb().then(function (db) {
      return new Promise(function (resolve) {
        var out = [];
        var tx = db.transaction('recent', 'readonly');
        var req = tx.objectStore('recent').openCursor();
        req.onsuccess = function () {
          var cur = req.result;
          if (cur) { out.push(cur.value); cur.continue(); }
          else {
            out.sort(function (a, b) { return b.ts - a.ts; });
            resolve(out.slice(0, 12));
          }
        };
        req.onerror = function () { resolve([]); };
      });
    }).catch(function () { return []; });
  }

  function putRecent(rec) {
    if (!('indexedDB' in window)) return Promise.resolve();
    return dbTx('readwrite', function (store) { store.put(rec); }).catch(function () {});
  }

  function deleteRecent(id) {
    return dbTx('readwrite', function (store) { store.delete(id); }).catch(function () {});
  }

  function clearRecent() {
    return dbTx('readwrite', function (store) { store.clear(); }).catch(function () {});
  }

  function fmtSize(bytes) {
    if (!bytes && bytes !== 0) return '';
    if (bytes < 1024) return bytes + 'B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + 'KB';
    return (bytes / 1024 / 1024).toFixed(1) + 'MB';
  }

  function fmtDate(ts) {
    var d = new Date(ts);
    var now = new Date();
    var sameDay = d.toDateString() === now.toDateString();
    var hh = String(d.getHours()).padStart(2, '0');
    var mm = String(d.getMinutes()).padStart(2, '0');
    if (sameDay) return '오늘 ' + hh + ':' + mm;
    return (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + hh + ':' + mm;
  }

  function extLabel(name) {
    var ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'hwpx') return 'HWPX';
    if (ext === 'hwp') return 'HWP';
    if (ext === 'pdf') return 'PDF';
    if (ext === 'xlsx' || ext === 'xls') return 'XLS';
    if (ext === 'csv') return 'CSV';
    if (ext === 'docx') return 'DOC';
    if (ext === 'pptx') return 'PPT';
    return ext.slice(0, 4).toUpperCase() || '문서';
  }

  function tagClass(name) {
    var ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'hwp' || ext === 'hwpx') return 't-hwp';
    if (ext === 'pdf') return 't-pdf';
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return 't-xls';
    if (ext === 'docx') return 't-doc';
    if (ext === 'pptx') return 't-ppt';
    return '';
  }

  function renderRecent(items) {
    els.recentList.innerHTML = '';
    els.clearRecent.hidden = !items.length;
    els.emptyRecent.hidden = !!items.length;
    items.forEach(function (item) {
      var li = document.createElement('li');
      li.className = 'recent-item';

      var main = document.createElement('button');
      main.className = 'recent-main';
      main.type = 'button';

      var tag = document.createElement('span');
      tag.className = 'file-tag ' + tagClass(item.name);
      tag.textContent = extLabel(item.name);

      var wrap = document.createElement('span');
      wrap.className = 'recent-text';
      var name = document.createElement('span');
      name.className = 'recent-name';
      name.textContent = item.name;
      var sub = document.createElement('span');
      sub.className = 'recent-sub';
      sub.textContent = fmtDate(item.ts) + ' · ' + fmtSize(item.size) + (item.hasData ? '' : ' · 내용 없음');
      wrap.appendChild(name);
      wrap.appendChild(document.createElement('br'));
      wrap.appendChild(sub);

      main.appendChild(tag);
      main.appendChild(wrap);
      main.addEventListener('click', function () { openRecent(item); });

      var del = document.createElement('button');
      del.className = 'icon-btn';
      del.setAttribute('aria-label', '목록에서 삭제');
      del.innerHTML = '<svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg>';
      del.addEventListener('click', function (ev) {
        ev.stopPropagation();
        deleteRecent(item.id).then(refreshRecent);
      });

      li.appendChild(main);
      li.appendChild(del);
      els.recentList.appendChild(li);
    });
  }

  function refreshRecent() {
    return listRecent().then(renderRecent);
  }

  els.clearRecent.addEventListener('click', function () {
    clearRecent().then(refreshRecent);
  });

  var saveContentPref = true;
  try {
    var v = localStorage.getItem('dv-save-content');
    if (v === '0') saveContentPref = false;
  } catch (e) {}
  els.saveContent.checked = saveContentPref;
  els.saveContent.addEventListener('change', function () {
    saveContentPref = els.saveContent.checked;
    try { localStorage.setItem('dv-save-content', saveContentPref ? '1' : '0'); } catch (e) {}
  });

  // ── 파일 선택/드래그 ───────────────────────────────────────────
  els.input.addEventListener('change', function () {
    var f = els.input.files && els.input.files[0];
    if (f) openFile(f);
    els.input.value = '';
  });

  ['dragenter', 'dragover'].forEach(function (evt) {
    document.addEventListener(evt, function (e) {
      if (!e.dataTransfer || !e.dataTransfer.types || e.dataTransfer.types.indexOf('Files') === -1) return;
      e.preventDefault();
      els.picker.classList.add('is-over');
    });
  });
  ['dragleave', 'drop'].forEach(function (evt) {
    document.addEventListener(evt, function (e) {
      if (evt === 'drop' && e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        e.preventDefault();
        els.picker.classList.remove('is-over');
        openFile(e.dataTransfer.files[0]);
        return;
      }
      if (evt === 'dragleave' && e.target !== document.documentElement) return;
      els.picker.classList.remove('is-over');
    });
  });

  // ── 열기 ───────────────────────────────────────────────────────
  function showLoading(text) {
    els.loadingText.textContent = text || '문서를 여는 중…';
    els.loading.hidden = false;
  }
  function hideLoading() { els.loading.hidden = true; }

  function showError(title, body) {
    hideLoading();
    $('error-title').textContent = title || '문서를 열 수 없습니다';
    els.errorBody.textContent = body || '';
    els.errorModal.hidden = false;
  }
  $('btn-error-ok').addEventListener('click', function () { els.errorModal.hidden = true; });

  function showHome() {
    S.format = null;
    S.model = null;
    S.pdfDoc = null;
    els.viewer.hidden = true;
    els.home.hidden = false;
    els.back.hidden = true;
    els.title.textContent = '내 문서뷰어';
    els.sub.textContent = '광고 없음 · 서버 전송 없이 내 폰 안에서만 열립니다';
    document.title = '내 문서뷰어';
    elClearSearch();
  }

  els.back.addEventListener('click', function () {
    if (S.pdfDoc) { try { S.pdfDoc.destroy(); } catch (e) {} }
    showHome();
    refreshRecent();
  });

  function detectFormat(name, buf) {
    var ext = (name.split('.').pop() || '').toLowerCase();
    if (ext === 'ppt' || ext === 'doc') return 'legacy:' + ext;
    if (ext === 'xlsx' || ext === 'xls' || ext === 'csv') return 'sheet';
    if (['hwp', 'hwpx', 'pdf', 'docx', 'pptx'].indexOf(ext) !== -1) return ext;
    // 확장자를 알 수 없으면 파일 앞부분으로 추정
    var b = new Uint8Array(buf, 0, Math.min(8, buf.byteLength));
    if (b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return 'pdf';
    if (b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0) return 'hwp';
    if (b[0] === 0x50 && b[1] === 0x4B) return 'zip-unknown';
    return 'unknown';
  }

  function openFile(file) {
    S.fileName = file.name;
    S.fileSize = file.size;
    var ext = (file.name.split('.').pop() || '').toLowerCase();
    showLoading('“' + file.name + '” 여는 중…');

    file.arrayBuffer().then(function (buf) {
      var fmt = detectFormat(file.name, buf);
      if (fmt === 'legacy:ppt') {
        throw makeErr('구형 .ppt 형식은 브라우저에서 열 수 없습니다.', 'PowerPoint에서 파일 → 다른 이름으로 저장 → PowerPoint 프레젠테이션(.pptx)으로 저장한 뒤 다시 열어 주세요.');
      }
      if (fmt === 'legacy:doc') {
        throw makeErr('구형 .doc 형식은 브라우저에서 열 수 없습니다.', 'Word에서 .docx로 저장한 뒤 다시 열어 주세요.');
      }
      if (fmt === 'zip-unknown') {
        throw makeErr('압축(zip) 형식의 파일이지만 문서 구조를 찾지 못했습니다.', '.hwpx/.docx/.pptx 파일인지 확인해 주세요.');
      }
      if (fmt === 'unknown') {
        throw makeErr('지원하지 않는 파일 형식입니다.', '열 수 있는 형식: .hwp, .hwpx, .pdf, .xlsx, .xls, .csv, .docx, .pptx');
      }
      return openParsed(fmt, ext, buf);
    }).catch(function (e) {
      if (e && e.__title) showError(e.__title, e.__message);
      else showError('문서를 열 수 없습니다', (e && e.message) || String(e));
    });
  }

  function makeErr(title, message) {
    var e = new Error(message);
    e.__title = title;
    e.__message = message;
    return e;
  }

  function persistRecent(fmt, file, buf, model) {
    var rec = {
      id: file.name + '|' + file.size + '|' + (file.lastModified || 0),
      name: file.name,
      size: file.size,
      fmt: fmt,
      ts: Date.now(),
      hasData: false
    };
    var canStore = saveContentPref && file.size <= 6 * 1024 * 1024 && window.structuredClone !== undefined;
    if (canStore) {
      try {
        rec.data = new Blob([buf.slice(0)], { type: file.type || '' });
        rec.hasData = true;
      } catch (e) { rec.hasData = false; }
    }
    return putRecent(rec);
  }

  async function openParsed(fmt, ext, buf) {
    var model = null;
    if (fmt === 'hwpx') {
      model = await DV.parseHwpx(buf, S.fileName);
    } else if (fmt === 'hwp') {
      model = await DV.parseHwp(buf);
    } else if (fmt === 'sheet') {
      model = await DV.parseSheet(buf, S.fileName, ext);
    } else if (fmt === 'docx') {
      model = await DV.parseDocx(buf);
    } else if (fmt === 'pptx') {
      model = await DV.parsePptx(buf);
    } else if (fmt === 'pdf') {
      showLoading('PDF 첫 페이지를 그리는 중…');
      var doc = await DV.loadPdf(new Uint8Array(buf));
      model = { format: 'pdf', pageCount: doc.numPages, doc: doc };
    }
    S.format = fmt;
    S.model = model;
    await showDocument(fmt, model, S.fileName, S.fileSize);
    hideLoading();
    persistRecent(fmt, { name: S.fileName, size: S.fileSize, type: '' }, buf, model).then(refreshRecent);
  }

  function openRecent(item) {
    if (!item.hasData || !item.data) {
      showError('내용이 저장되지 않은 항목입니다', '이 파일은 최근 목록에 이름만 남아 있습니다. “문서 열기”로 기기에서 다시 선택해 주세요.');
      return;
    }
    showLoading('“' + item.name + '” 여는 중…');
    Promise.resolve(item.data.arrayBuffer()).then(function (buf) {
      var ext = (item.name.split('.').pop() || '').toLowerCase();
      var fmt = detectFormat(item.name, buf);
      S.fileName = item.name;
      S.fileSize = item.size;
      return openParsed(fmt === 'csv' ? 'sheet' : fmt, ext, buf);
    }).catch(function (e) {
      showError('문서를 열 수 없습니다', (e && e.message) || String(e));
    });
  }

  // ── 표시 ───────────────────────────────────────────────────────
  async function showDocument(fmt, model, name, size) {
    els.home.hidden = true;
    els.viewer.hidden = false;
    els.back.hidden = false;
    S.zoom = 1;
    S.fontStep = 1;
    S.pdfPage = 1;
    elClearSearch();
    els.searchbar.hidden = true;
    els.searchInput.value = '';
    els.pagebar.hidden = true;
    els.tabbar.hidden = true;
    els.tabbar.innerHTML = '';
    els.status.hidden = true;

    els.title.textContent = name;
    els.sub.textContent = FORMAT_LABEL[fmt] + ' · ' + fmtSize(size) + ' · 광고 없음 · 내 폰 안에서만';
    document.title = name + ' — 내 문서뷰어';

    els.docMeta.innerHTML = '';
    var nm = document.createElement('span');
    nm.className = 'name';
    nm.textContent = name;
    var badge = document.createElement('span');
    badge.className = 'fmt';
    badge.textContent = FORMAT_LABEL[fmt] || '';
    els.docMeta.appendChild(nm);
    els.docMeta.appendChild(badge);

    applyZoom();
    els.docScroll.scrollTop = 0;

    els.doc.classList.remove('doc-plain', 'doc-paged', 'doc-sheet');
    els.fontGroup.hidden = !(fmt === 'docx' || fmt === 'pptx');
    if (fmt === 'hwpx' || fmt === 'hwp') {
      els.doc.removeAttribute('style');
      DV.renderPaged(model, els.doc);
      if (!model.blocks.length) {
        els.doc.innerHTML = '<p class="empty">표시할 내용이 없습니다.</p>';
      }
      setStatus('본문 ' + countParagraphs(model) + '문단' + (model.meta && model.meta.version ? ' · HWP ' + model.meta.version : ''));
    } else if (fmt === 'docx') {
      els.doc.removeAttribute('style');
      els.doc.innerHTML = model.html || '<p class="empty">표시할 내용이 없습니다.</p>';
      els.doc.classList.add('docx');
      setStatus('워드 문서');
    } else if (fmt === 'sheet') {
      els.doc.removeAttribute('style');
      S.sheets = model.sheets;
      S.activeSheet = 0;
      renderSheetTabs();
      showSheet(0);
      setStatus('시트 ' + model.sheets.length + '개' + (model.encoding ? ' · 인코딩 ' + model.encoding : ''));
    } else if (fmt === 'pptx') {
      els.doc.removeAttribute('style');
      els.doc.classList.add('doc-plain');
      DV.renderPptx(model, els.doc);
      renderSlideTabs(model);
      setStatus('슬라이드 ' + model.slides.length + '장');
    } else if (fmt === 'pdf') {
      S.pdfDoc = model.doc;
      S.pdfPage = 1;
      els.pagebar.hidden = false;
      els.pageCount.textContent = '1 / ' + model.pageCount;
      await renderPdf();
      setStatus('PDF ' + model.pageCount + '페이지');
    }
    applyZoom();
    updateZoomLabel();
  }

  function countParagraphs(model) {
    var n = 0;
    (function walk(blocks) {
      (blocks || []).forEach(function (b) {
        if (b.t === 'p') n++;
        else if (b.t === 'table') (b.rows || []).forEach(function (r) { r.forEach(function (c) { walk(c.blocks); }); });
      });
    })(model.blocks);
    return n;
  }

  function setStatus(text) {
    if (!text) { els.status.hidden = true; return; }
    els.status.hidden = false;
    els.status.textContent = text;
  }

  function renderSheetTabs() {
    els.tabbar.hidden = false;
    els.tabbar.innerHTML = '';
    S.sheets.forEach(function (sh, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab';
      b.textContent = sh.name || ('Sheet' + (i + 1));
      b.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      b.addEventListener('click', function () {
        S.activeSheet = i;
        Array.prototype.forEach.call(els.tabbar.children, function (c, ci) {
          c.setAttribute('aria-selected', ci === i ? 'true' : 'false');
        });
        showSheet(i);
      });
      els.tabbar.appendChild(b);
    });
  }

  function showSheet(i) {
    DV.renderSheet(S.sheets[i], els.doc);
    els.docScroll.scrollTop = 0;
    applyZoom();
  }

  function renderSlideTabs(model) {
    els.tabbar.hidden = false;
    els.tabbar.innerHTML = '';
    model.slides.forEach(function (sl, i) {
      var b = document.createElement('button');
      b.type = 'button';
      b.className = 'tab';
      b.textContent = '슬라이드 ' + (i + 1);
      b.setAttribute('aria-selected', i === 0 ? 'true' : 'false');
      b.addEventListener('click', function () {
        Array.prototype.forEach.call(els.tabbar.children, function (c, ci) {
          c.setAttribute('aria-selected', ci === i ? 'true' : 'false');
        });
        var target = document.getElementById('ppt-slide-' + (i + 1));
        if (target) target.scrollIntoView({ block: 'start', behavior: 'smooth' });
      });
      els.tabbar.appendChild(b);
    });
  }

  async function renderPdf() {
    try {
      await DV.renderPdf(S.pdfDoc, els.doc, {
        zoom: S.zoom,
        onProgress: function () {},
        onPageChange: function (n) {
          S.pdfPage = n;
          els.pageCount.textContent = n + ' / ' + S.pdfDoc.numPages;
        }
      });
      hideLoading();
      if (S.query) runSearch(S.query, true);
    } catch (e) {
      showError('PDF를 그리지 못했습니다', (e && e.message) || String(e));
    }
  }

  $('btn-page-prev').addEventListener('click', function () {
    if (!S.pdfDoc) return;
    var n = Math.max(1, S.pdfPage - 1);
    DV.scrollToPage(els.doc, n);
    S.pdfPage = n;
    els.pageCount.textContent = n + ' / ' + S.pdfDoc.numPages;
  });
  $('btn-page-next').addEventListener('click', function () {
    if (!S.pdfDoc) return;
    var n = Math.min(S.pdfDoc.numPages, S.pdfPage + 1);
    DV.scrollToPage(els.doc, n);
    S.pdfPage = n;
    els.pageCount.textContent = n + ' / ' + S.pdfDoc.numPages;
  });

  // ── 확대/글자 크기 ─────────────────────────────────────────────
  function isPaged() { return S.format === 'hwp' || S.format === 'hwpx' || S.format === 'sheet'; }

  function applyZoom() {
    // 한글·엑셀은 원본 비율로 그린 용지를 화면 폭에 맞춰 축소(확대)한다
    if (isPaged()) {
      els.doc.style.removeProperty('--doc-font');
      els.doc.style.removeProperty('font-size');
      DV.layoutPaged(els.doc, els.doc.clientWidth, S.zoom);
      return;
    }
    els.doc.style.setProperty('--doc-font', FONT_PX[S.fontStep] + 'px');
    els.doc.style.setProperty('--doc-zoom', S.zoom.toFixed(2));
    els.doc.style.fontSize = 'calc(' + FONT_PX[S.fontStep] + 'px * ' + S.zoom.toFixed(2) + ')';
    if (S.format === 'pptx') {
      var cards = els.doc.querySelectorAll('.slide');
      Array.prototype.forEach.call(cards, function (c) { c.style.width = (S.zoom * 100).toFixed(1) + '%'; });
    }
  }

  function updateZoomLabel() {
    els.zoomLevel.textContent = Math.round(S.zoom * 100) + '%';
    els.zoomLevel.title = isPaged() ? '화면 폭에 맞춤(100%)으로 되돌리기' : '';
  }

  function changeZoom(delta) {
    var prev = S.zoom;
    var lo = isPaged() ? 0.5 : 0.6;
    var hi = isPaged() ? 3 : 2.5;
    S.zoom = Math.min(hi, Math.max(lo, Math.round((S.zoom + delta) * 10) / 10));
    if (S.zoom === prev) return;
    var sc = els.docScroll;
    var ratio = sc.scrollHeight ? sc.scrollTop / sc.scrollHeight : 0;
    applyZoom();
    updateZoomLabel();
    if (isPaged()) {
      requestAnimationFrame(function () {
        if (ratio) sc.scrollTop = ratio * sc.scrollHeight;
      });
      return;
    }
    if (S.format === 'pdf') {
      var pageNum = S.pdfPage;
      showLoading('PDF를 다시 그리는 중…');
      renderPdf().then(function () {
        if (pageNum > 1) DV.scrollToPage(els.doc, pageNum);
      });
    }
  }

  $('btn-zoom-in').addEventListener('click', function () { changeZoom(0.1); });
  $('btn-zoom-out').addEventListener('click', function () { changeZoom(-0.1); });
  els.zoomLevel.addEventListener('click', function () {
    if (S.zoom === 1) return;
    var sc = els.docScroll;
    var ratio = sc.scrollHeight ? sc.scrollTop / sc.scrollHeight : 0;
    S.zoom = 1;
    updateZoomLabel();
    if (S.format === 'pdf') {
      showLoading('PDF를 다시 그리는 중…');
      renderPdf();
      return;
    }
    applyZoom();
    requestAnimationFrame(function () {
      if (ratio) sc.scrollTop = ratio * sc.scrollHeight;
    });
  });
  $('btn-font-plus').addEventListener('click', function () {
    if (S.fontStep >= FONT_PX.length - 1) return;
    S.fontStep++;
    applyZoom();
  });
  $('btn-font-minus').addEventListener('click', function () {
    if (S.fontStep <= 0) return;
    S.fontStep--;
    applyZoom();
  });

  // ── 문서 내 검색 ───────────────────────────────────────────────
  function elClearSearch() {
    DV.clearSearch(els.doc);
    S.marks = [];
    S.markIndex = 0;
    els.searchCount.textContent = '0/0';
  }

  function waitForPageLayer(pageNo, timeout) {
    return new Promise(function (resolve) {
      var started = Date.now();
      (function tick() {
        var spans = els.doc.querySelector('#pdf-page-' + pageNo + ' .textLayer span');
        if (spans || Date.now() - started > (timeout || 3000)) resolve();
        else setTimeout(tick, 120);
      })();
    });
  }

  async function runPdfSearch(q, keepIndex) {
    DV.clearSearch(els.doc);
    S.marks = [];
    if (!q.trim()) {
      els.searchCount.textContent = '0/0';
      return;
    }
    var pageNo = 0;
    try { pageNo = await DV.pdfFindPage(S.pdfDoc, q.trim()); } catch (e) {}
    if (pageNo) {
      DV.scrollToPage(els.doc, pageNo, true);
      await waitForPageLayer(pageNo, 3000);
    }
    var res = DV.search(els.doc, q.trim());
    S.marks = res.marks;
    if (!keepIndex) S.markIndex = 0;
    if (S.markIndex >= res.count) S.markIndex = 0;
    els.searchCount.textContent = (res.count ? (S.markIndex + 1) : 0) + '/' + res.count;
    if (res.count) DV.focusMark(S.marks, S.markIndex);
  }

  function runSearch(q, keepIndex) {
    S.query = q || '';
    if (S.format === 'pdf' && S.pdfDoc) {
      runPdfSearch(S.query, keepIndex);
      return;
    }
    DV.clearSearch(els.doc);
    S.marks = [];
    if (!S.query.trim()) {
      els.searchCount.textContent = '0/0';
      return;
    }
    var res = DV.search(els.doc, S.query.trim());
    S.marks = res.marks;
    if (!keepIndex) S.markIndex = 0;
    if (S.markIndex >= res.count) S.markIndex = 0;
    els.searchCount.textContent = (res.count ? (S.markIndex + 1) : 0) + '/' + res.count;
    if (res.count) DV.focusMark(S.marks, S.markIndex);
  }

  function stepSearch(dir) {
    if (!S.marks.length) return;
    S.markIndex = (S.markIndex + dir + S.marks.length) % S.marks.length;
    els.searchCount.textContent = (S.markIndex + 1) + '/' + S.marks.length;
    DV.focusMark(S.marks, S.markIndex);
  }

  $('btn-search').addEventListener('click', function () {
    els.searchbar.hidden = !els.searchbar.hidden;
    if (!els.searchbar.hidden) {
      els.searchInput.focus();
      if (S.query) runSearch(S.query, true);
    }
  });
  $('btn-search-close').addEventListener('click', function () {
    els.searchbar.hidden = true;
    S.query = '';
    els.searchInput.value = '';
    elClearSearch();
  });
  $('btn-search-next').addEventListener('click', function () { stepSearch(1); });
  $('btn-search-prev').addEventListener('click', function () { stepSearch(-1); });

  var searchTimer = null;
  els.searchInput.addEventListener('input', function () {
    clearTimeout(searchTimer);
    var q = els.searchInput.value;
    searchTimer = setTimeout(function () { runSearch(q); }, 220);
  });
  els.searchInput.addEventListener('keydown', function (e) {
    if (e.key === 'Enter') {
      e.preventDefault();
      stepSearch(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      els.searchbar.hidden = true;
      S.query = '';
      elClearSearch();
    }
  });

  // ── 인쇄 ───────────────────────────────────────────────────────
  $('btn-print').addEventListener('click', function () {
    window.print();
  });

  // ── 시작 ───────────────────────────────────────────────────────
  var resizeTimer = null;
  window.addEventListener('resize', function () {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(function () {
      if (isPaged()) DV.relayoutPaged(els.doc, els.doc.clientWidth);
    }, 160);
  });

  refreshRecent();

  if ('serviceWorker' in navigator && /^https?:$/.test(location.protocol)) {
    window.addEventListener('load', function () {
      navigator.serviceWorker.register('./sw.js').catch(function () {});
    });
  }

  // 테스트/디버그용 최소 노출
  window.DVApp = { openFile: openFile, state: S };
})();
