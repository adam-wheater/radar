/* The shared behaviour (the looks are ui.css, the markup look/templates/_ui.html). Loaded in <head>, before the page's
   script, so it can call ui.* as it runs. No dependencies.

   Said in markup, nothing to call:
     <button data-ui-motion>            stops every page's motion and remembers it (.ui-still on the root)
     <button data-ui-copy="text">       copies the text; data-ui-copy="#id" copies that element's text
     <dialog closedby="any">            a tap outside closes it, in browsers that do not do that themselves
   Called by a page:
     ui.toast(msg, "err"?, ms?)         one line at the foot of the screen, over any open sheet
     ui.put(el or id, html)             writes only when the html differs: a page being read holds still
     ui.when(ts)                        a clock time, never "40 s ago": 19:45 today, 25 Nov 19:45 before
     ui.pager(page, total, per, attr)   the foot of a paged list; its buttons carry attr="<page to go to>"
     ui.more(n, attr, what?)            "Show n more"; the button carries attr
     ui.esc(s)                          text made safe to put in html                                           */
(function () {
  'use strict';
  var root = document.documentElement, KEY = 'ui-still';
  try { if (localStorage.getItem(KEY) === '1') root.classList.add('ui-still'); } catch (e) {}

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function clock(d) { return d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }); }
  function when(ts) {
    if (!ts) return 'never';
    var d = ts instanceof Date ? ts : new Date(ts * 1000);
    return d.toDateString() === new Date().toDateString() ? clock(d) : d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) + ' ' + clock(d);
  }
  function put(id, html) {
    var el = typeof id === 'string' ? document.getElementById(id) : id;
    if (el && el.__uiHtml !== html) { el.innerHTML = html; el.__uiHtml = html; }
    return el;
  }

  var toastEl = null, toastTimer = null;
  function toast(msg, kind, ms) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.setAttribute('popover', 'manual');
      toastEl.setAttribute('role', 'status');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = msg;
    toastEl.className = 'ui-toast' + (kind === 'err' ? ' err' : '');
    // Showing it again puts it above a sheet opened since: the top layer stacks newest last.
    try { if (toastEl.matches(':popover-open')) toastEl.hidePopover(); toastEl.showPopover(); } catch (e) {}
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { try { toastEl.hidePopover(); } catch (e) {} }, ms || (kind === 'err' ? 5000 : 2600));
  }

  function pager(page, total, per, attr) {
    var pages = Math.ceil(total / per);
    if (pages < 2) return '';
    page = Math.max(0, Math.min(page, pages - 1));   // a list that shrank under a late page shows its last one
    return '<div class="ui-foot"><span class="ui-num">' + (page * per + 1) + ' to ' + Math.min(total, (page + 1) * per) + ' of ' + total + '</span><span class="sp"></span>' +
      '<button class="btn btn-sm" type="button" ' + attr + '="' + (page - 1) + '"' + (page <= 0 ? ' disabled' : '') + '>Prev</button>' +
      '<button class="btn btn-sm" type="button" ' + attr + '="' + (page + 1) + '"' + (page >= pages - 1 ? ' disabled' : '') + '>Next</button></div>';
  }
  function more(n, attr, what) {
    return '<div class="ui-foot"><button class="ui-more" type="button" ' + attr + '>Show ' + n + ' more' + (what ? ' ' + esc(what) : '') + '</button></div>';
  }

  function motionLabels() {
    var still = root.classList.contains('ui-still');
    document.querySelectorAll('[data-ui-motion]').forEach(function (b) { b.textContent = still ? 'Play motion' : 'Pause motion'; });
  }
  document.addEventListener('click', function (e) {
    var t = e.target.closest && e.target.closest('[data-ui-motion], [data-ui-copy]');
    if (!t) return;
    if (t.hasAttribute('data-ui-motion')) {
      var still = root.classList.toggle('ui-still');
      try { localStorage.setItem(KEY, still ? '1' : '0'); } catch (err) {}
      motionLabels();
      document.dispatchEvent(new CustomEvent('ui:motion', { detail: { still: still } }));   // for a page that animates in script
      return;
    }
    var src = t.getAttribute('data-ui-copy'), text = src;
    if (src.charAt(0) === '#') { var el = document.querySelector(src); text = el ? (el.value || el.textContent || '').trim() : ''; }
    if (!text || !navigator.clipboard) { toast('Copy is not available. Long-press to select', 'err'); return; }
    navigator.clipboard.writeText(text).then(function () { toast('Copied'); }, function () { toast('Copy failed. Long-press to select', 'err'); });
  });

  // closedby="any" is not in Safari yet. The pointer's place decides, not the target: a tap on the sheet's own
  // padding is inside, and a press that began inside (selecting text) and ended outside does not close it.
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    var pressedOutside = false;
    var outside = function (e, d) { var r = d.getBoundingClientRect(); return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom; };
    document.addEventListener('pointerdown', function (e) { var d = e.target.closest && e.target.closest('dialog[closedby="any"]'); pressedOutside = !!d && outside(e, d); });
    document.addEventListener('pointerup', function (e) { var d = e.target.closest && e.target.closest('dialog[closedby="any"]'); if (d && pressedOutside && outside(e, d)) d.close(); });
  }

  // <video data-poster="...">: its still picture loads when it is about to be seen. A plain poster loads at once however
  // far down the page or folded away it is: the clips page was 79 MB to open.
  function posters() {
    var vs = document.querySelectorAll('video[data-poster]'); if (!vs.length) return;
    var see = new IntersectionObserver(function (es) { es.forEach(function (x) { if (x.isIntersecting) { x.target.poster = x.target.dataset.poster; see.unobserve(x.target); } }); }, { rootMargin: '500px 0px' });
    vs.forEach(function (v) { see.observe(v); });
  }
  function ready() { motionLabels(); posters(); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready); else ready();
  window.ui = { toast: toast, put: put, when: when, clock: clock, pager: pager, more: more, esc: esc, still: function () { return root.classList.contains('ui-still'); } };
})();
