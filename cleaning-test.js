window.CleanPlanT = (function () {
  'use strict';
  var C = Calc, esc = U.esc, $ = U.$, $$ = U.$$;
  function L(a, e) { return I18N.get() === 'en' ? e : a; }
  var st = { month: null, busy: false };
  var WD_AR = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'], WD_EN = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  function wd(d) { return C.pd(d).getUTCDay(); }
  function cfg(ctx) {
    var days = String(ctx.set('clean_days', '0,3')).split(',').map(function (x) { return parseInt(x, 10); }).filter(function (x) { return x >= 0 && x <= 6; });
    return { days: days, slots: Math.max(1, C.num(ctx.set('clean_slots', 3)) || 3), villa: Math.max(1, C.num(ctx.set('clean_villa', 2)) || 2), times: Math.max(1, C.num(ctx.set('clean_times', 2)) || 2) };
  }
  function isVilla(u) { return /villa|فيلا/i.test(String(u.name || '')); }
  function weight(u, k) { return isVilla(u) ? k.villa : 1; }
  function monthDays(month, k) {
    var out = [], d = month + '-01', end = C.monthEnd(d);
    while (d <= end) { if (k.days.indexOf(wd(d)) >= 0) out.push(d); d = C.addDays(d, 1); }
    return out;
  }
  function rows(month) { return U.rows('acc_cleaning').filter(function (r) { return r.status !== 'Cancelled' && String(r.date).slice(0, 7) === month; }); }

  /* the units that belong in this month's schedule */
  function units(ctx, month) {
    var mid = month + '-15', m = C.accModel(ctx, mid), ex = m.excludedLocs || [];
    return m.units.filter(function (o) {
      var u = o.unit, mode = u.clean_mode || 'Auto';
      if (u.status === 'Cancelled' || u.unit_status === 'Closed' || mode === 'No') return false;
      if (mode === 'Always') return true;
      return o.residents > 0 && ex.indexOf(u.location) < 0;
    }).map(function (o) { return o.unit; });
  }

  /* fill the missing visits into the free places of the chosen days */
  function plan(ctx, month, keep) {
    var k = cfg(ctx), days = monthDays(month, k), us = units(ctx, month);
    var cur = keep, load = {}, locs = {};
    days.forEach(function (d) { load[d] = 0; locs[d] = {}; });
    var byUnit = {};
    cur.forEach(function (r) { var u = ctx.byId('acc_units', r.unit_id); if (!u) return; (byUnit[u.id] = byUnit[u.id] || []).push(r.date); if (load[r.date] !== undefined) { load[r.date] += weight(u, k); locs[r.date][u.location] = 1; } });
    var seg = function (i) { var n = days.length, a = Math.floor(i * n / k.times), b = Math.floor((i + 1) * n / k.times); return days.slice(a, Math.max(b, a + 1)); };
    var gap = days.length ? Math.round(C.diffDays(days[0], days[days.length - 1]) / k.times) : 14;
    us.sort(function (a, b) { return weight(b, k) - weight(a, k) || String(a.location).localeCompare(String(b.location)) || String(a.name).localeCompare(String(b.name)); });
    var add = [], miss = [];
    for (var round = 0; round < k.times; round++) {
      us.forEach(function (u) {
        var have = (byUnit[u.id] || []).slice().sort();
        if (have.length > round) return;
        var w = weight(u, k), last = have[have.length - 1];
        var pick = function (cands) {
          var best = null, bs = 1e9;
          cands.forEach(function (d) {
            if (load[d] + w > k.slots || have.indexOf(d) >= 0) return;
            var s = load[d] * 3 + (locs[d][u.location] ? -4 : (Object.keys(locs[d]).length ? 4 : 0));
            if (last) { var g = C.diffDays(last, d); if (g < 5) return; s += Math.abs(g - gap) * 0.6; }
            if (s < bs) { bs = s; best = d; }
          });
          return best;
        };
        var d = pick(seg(round)) || pick(days);
        if (!d) { miss.push(u); return; }
        load[d] += w; locs[d][u.location] = 1; (byUnit[u.id] = byUnit[u.id] || []).push(d);
        add.push({ date: d, unit_id: u.id, visit: have.length + 1, c_status: 'Planned', cost: C.num(u.clean_price) || '' });
      });
    }
    return { add: add, miss: miss, days: days, k: k, units: us };
  }

  function capacityNote(p) {
    var need = C.sum(p.units, function (u) { return weight(u, p.k); }) * p.k.times, cap = p.days.length * p.k.slots;
    if (need <= cap) return '';
    var perWeek = Math.ceil(need / (p.k.slots * 4.3));
    return '<div class="warnbox" style="margin:10px 0">' + L('الأيام المختارة تكفي ' + cap + ' مكانًا في الشهر، والمطلوب ' + need + ' (' + p.units.length + ' وحدة × ' + p.k.times + ' مرة، والفيلا تُحسب ' + p.k.villa + '). يلزم ' + perWeek + ' أيام في الأسبوع، أو زيادة عدد الشاليهات في اليوم.',
      'The chosen days hold ' + cap + ' places a month; ' + need + ' are needed (' + p.units.length + ' units × ' + p.k.times + ', a villa counts ' + p.k.villa + '). You need ' + perWeek + ' days a week, or more chalets a day.') + '</div>';
  }

  function render(z) {
    var S = U.S(), ctx = U.ctx(), k = cfg(ctx);
    if (!U.sch('acc_cleaning')) { z.innerHTML = '<div class="empty">' + L('جدول النظافة يحتاج تحديث نسخة السيرفر.', 'The cleaning schedule needs the latest server version.') + '</div>'; return; }
    if (!st.month) st.month = (+S.today.slice(8) > 20 ? C.addMonths(S.today.slice(0, 7) + '-01', 1) : S.today).slice(0, 7);
    var canW = U.sch('acc_cleaning').canWrite, canU = U.sch('acc_units').canWrite, isAdmin = S.user && S.user.role === 'Admin';
    var R = rows(st.month), us = units(ctx, st.month), days = monthDays(st.month, k);
    var preview = plan(ctx, st.month, R);
    var byDay = {}; R.forEach(function (r) { (byDay[r.date] = byDay[r.date] || []).push(r); });
    var allDays = days.concat(Object.keys(byDay).filter(function (d) { return days.indexOf(d) < 0; })).sort();
    var done = R.filter(function (r) { return r.c_status === 'Done'; }), planned = R.filter(function (r) { return r.c_status !== 'Skipped'; });
    var price = function (r) { var u = ctx.byId('acc_units', r.unit_id); return C.num(r.cost) || C.num(u && u.clean_price); };
    var est = C.sum(planned, price), act = C.sum(done, price), noPrice = us.filter(function (u) { return !C.num(u.clean_price); });
    var mLabel = C.fmtDate(st.month + '-01').slice(3);
    var dayChk = WD_AR.map(function (n, i) { return '<label class="cl-wd"><input type="checkbox" data-cwd="' + i + '"' + (k.days.indexOf(i) >= 0 ? ' checked' : '') + (isAdmin ? '' : ' disabled') + '> ' + L(n, WD_EN[i]) + '</label>'; }).join('');
    var chip = function (r) {
      var u = ctx.byId('acc_units', r.unit_id) || { name: r.unit_id }, cls = r.c_status === 'Done' ? 'ok' : r.c_status === 'Skipped' ? 'bad' : '';
      return '<button type="button" class="cl-chip ' + cls + '" data-cr="' + r.id + '"' + (canW ? '' : ' disabled') + '><b>' + esc(u.name) + '</b>' + (isVilla(u) ? '<small>' + L('فيلا', 'Villa') + '</small>' : '') +
        '<span>' + (r.c_status === 'Done' ? '✓ ' : r.c_status === 'Skipped' ? '✗ ' : '') + (price(r) ? C.fmtInt(price(r)) : '—') + '</span></button>';
    };
    var pvChip = function (a) { var u = ctx.byId('acc_units', a.unit_id) || { name: a.unit_id }; return '<span class="cl-chip pv"><b>' + esc(u.name) + '</b>' + (isVilla(u) ? '<small>' + L('فيلا', 'Villa') + '</small>' : '') + '<span>' + L('مقترح', 'Proposed') + (C.num(u.clean_price) ? ' · ' + C.fmtInt(u.clean_price) : '') + '</span></span>'; };
    var dayRows = allDays.map(function (d) {
      var P0 = preview.add.filter(function (a) { return a.date === d; });
      var L0 = (byDay[d] || []).sort(function (a, b) { return String(a.unit_id).localeCompare(String(b.unit_id)); });
      var used = C.sum(L0.filter(function (r) { return r.c_status !== 'Skipped'; }), function (r) { var u = ctx.byId('acc_units', r.unit_id); return u ? weight(u, k) : 1; });
      return '<tr' + (d === S.today ? ' class="cl-today"' : '') + '><td class="nw"><b dir="ltr">' + C.fmtDate(d) + '</b><small class="sub2">' + L(WD_AR[wd(d)], WD_EN[wd(d)]) + '</small></td><td><div class="cl-chips">' + (L0.length || P0.length ? L0.map(chip).join('') + P0.map(pvChip).join('') : '<span class="sub2">—</span>') + '</div></td>' +
        '<td class="c nw"><span dir="ltr">' + used + (P0.length ? ' + ' + C.sum(P0, function (a) { var u = ctx.byId('acc_units', a.unit_id); return u ? weight(u, k) : 1; }) : '') + ' / ' + k.slots + '</span></td><td class="r nw">' + C.fmtInt(C.sum(L0.filter(function (r) { return r.c_status !== 'Skipped'; }), price)) + '</td></tr>';
    }).join('');
    var unitRows = C.accModel(ctx, st.month + '-15').units.filter(function (o) { return o.unit.status !== 'Cancelled'; }).sort(function (a, b) { return String(a.unit.location).localeCompare(String(b.unit.location)) || String(a.unit.name).localeCompare(String(b.unit.name)); }).map(function (o) {
      var u = o.unit, inPlan = us.some(function (x) { return x.id === u.id; }), n = R.filter(function (r) { return r.unit_id === u.id && r.c_status !== 'Skipped'; }).length;
      var mode = u.clean_mode || 'Auto';
      var sel = '<select class="inp sm" data-cum="' + u.id + '"' + (canU ? '' : ' disabled') + '>' + [['Auto', L('تلقائي (لو مسكونة)', 'Auto (if occupied)')], ['Always', L('دائمًا', 'Always')], ['No', L('لا', 'No')]].map(function (x) { return '<option value="' + x[0] + '"' + (mode === x[0] ? ' selected' : '') + '>' + x[1] + '</option>'; }).join('') + '</select>';
      return '<tr' + (inPlan ? '' : ' class="cl-off"') + '><td><b>' + esc(u.name) + '</b>' + (isVilla(u) ? ' <span class="pill">' + L('فيلا', 'Villa') + '</span>' : '') + '</td><td>' + esc(u.location || '') + '</td><td class="c">' + o.residents + '</td><td>' + sel + '</td>' +
        '<td><input class="inp sm num" type="number" min="0" step="any" data-cup="' + u.id + '" value="' + (C.num(u.clean_price) || '') + '"' + (canU ? '' : ' disabled') + ' placeholder="0"></td><td class="c">' + (inPlan ? n + ' / ' + k.times : '—') + '</td></tr>';
    }).join('');
    z.innerHTML = '<div class="dz-kpis cl-k"><div><span>' + L('وحدات في الجدول', 'Units in the schedule') + '</span><b>' + us.length + '</b></div><div><span>' + L('الزيارات المطلوبة', 'Visits needed') + '</span><b>' + us.length * k.times + '</b></div>' +
      '<div' + (preview.add.length ? ' class="warn"' : '') + '><span>' + L('في الجدول', 'Scheduled') + '</span><b>' + planned.length + '</b></div><div><span>' + L('تمت', 'Done') + '</span><b>' + done.length + '</b></div>' +
      '<div><span>' + L('التكلفة المتوقعة', 'Expected cost') + '</span><b>' + C.fmtInt(est) + '</b></div><div><span>' + L('التكلفة الفعلية', 'Actual cost') + '</span><b>' + C.fmtInt(act) + '</b></div></div>' +
      '<div class="card"><div class="cl-bar"><div class="cl-m"><button type="button" class="btn sm" data-cmo="-1">‹</button><b dir="ltr">' + esc(mLabel) + '</b><button type="button" class="btn sm" data-cmo="1">›</button></div>' +
      '<div class="cl-set"><div class="cl-wds">' + dayChk + '</div><label>' + L('شاليهات في اليوم', 'Chalets a day') + ' <input class="inp sm num" type="number" min="1" data-cset="clean_slots" value="' + k.slots + '"' + (isAdmin ? '' : ' disabled') + '></label>' +
      '<label>' + L('الفيلا = ', 'Villa = ') + '<input class="inp sm num" type="number" min="1" data-cset="clean_villa" value="' + k.villa + '"' + (isAdmin ? '' : ' disabled') + '> ' + L('شاليه', 'chalets') + '</label>' +
      '<label>' + L('مرات في الشهر', 'Times a month') + ' <input class="inp sm num" type="number" min="1" data-cset="clean_times" value="' + k.times + '"' + (isAdmin ? '' : ' disabled') + '></label></div>' +
      '<div class="cl-act">' + (canW ? '<button type="button" class="btn pri" data-cgen' + (preview.add.length ? '' : ' disabled') + '>' + (R.length ? L('أكمل الجدول', 'Complete the schedule') + (preview.add.length ? ' (+' + preview.add.length + ')' : '') : L('أنشئ الجدول', 'Build the schedule')) + '</button>' +
        (R.some(function (r) { return r.c_status === 'Planned' && r.date >= S.today; }) ? '<button type="button" class="btn" data-credo>' + L('أعد الترتيب', 'Re-arrange') + '</button>' : '') : '') +
      '<button type="button" class="btn" data-cprint>' + L('طباعة', 'Print') + '</button></div></div>' +
      (capacityNote(preview) || (preview.miss.length ? '<div class="warnbox" style="margin:10px 0">' + L('لا مكان لهذه الوحدات في الأيام المختارة: ', 'No room on the chosen days for: ') + esc(preview.miss.map(function (u) { return u.name; }).filter(function (v, i, a) { return a.indexOf(v) === i; }).join('، ')) + '</div>' : '')) +
      (preview.add.length && canW ? '<div class="infobox" style="margin:10px 0">' + L('الوحدات المكتوب عليها «مقترح» لم تُحفظ بعد — اضغط «' + (R.length ? 'أكمل الجدول' : 'أنشئ الجدول') + '» لحفظها.', 'Units marked «Proposed» are not saved yet — press «' + (R.length ? 'Complete the schedule' : 'Build the schedule') + '» to save them.') + '</div>' : '') +
      (noPrice.length ? '<div class="infobox" style="margin:10px 0">' + (noPrice.length === us.length ? L('لم يُكتب سعر النظافة لأي وحدة بعد', 'No cleaning price entered yet') : L(noPrice.length + ' وحدة بدون سعر نظافة', noPrice.length + ' units have no cleaning price')) + L(' — اكتب السعر في جدول «الوحدات وأسعار النظافة» بالأسفل.', ' — enter it in «Units & cleaning prices» below.') + '</div>' : '') +
      '<div class="tbl-wrap"><table class="t cl-t"><thead><tr><th>' + L('اليوم', 'Day') + '</th><th>' + L('الوحدات', 'Units') + '</th><th class="c">' + L('الأماكن', 'Places') + '</th><th class="r">' + L('التكلفة', 'Cost') + '</th></tr></thead><tbody>' +
      (dayRows || '<tr><td colspan="4" class="empty">' + L('اختر أيام النظافة أولًا.', 'Choose the cleaning days first.') + '</td></tr>') + '</tbody></table></div>' +
      '<div class="sub2" style="margin-top:6px">' + L('اضغط على الوحدة: تمت ← تُسجَّل في الصيانة بسعرها وتدخل مصاريف الشهر • تأجلت ← تخرج من الجدول.', 'Tap a unit: Done → recorded as a cleaning job at its price and counted in the month\'s expenses • Skipped → taken off the schedule.') + '</div></div>' +
      '<div class="card"><h3 class="ttl" style="margin:0 0 10px">' + L('الوحدات وأسعار النظافة', 'Units & cleaning prices') + '</h3><div class="tbl-wrap"><table class="t"><thead><tr><th>' + L('الوحدة', 'Unit') + '</th><th>' + L('المكان', 'Location') + '</th><th class="c">' + L('السكان', 'Residents') + '</th><th>' + L('في الجدول', 'In schedule') + '</th><th>' + L('سعر المرة', 'Price per visit') + '</th><th class="c">' + L('الزيارات', 'Visits') + '</th></tr></thead><tbody>' + unitRows + '</tbody></table></div></div>';
    bind(z);
  }

  function save1(t, rec) { return U.call('api_save', t, rec).then(function (r) { if (!r.ok) throw new Error((r.errors || []).join(' • ') || 'error'); if (r.row) U.upsert(t, r.row); return r; }); }
  function saveRows(list, cancels) { return U.call('api_saveBatch', 'acc_cleaning', list, cancels || []).then(function (r) { if (!r.ok) throw new Error((r.batchErrors || []).map(function (x) { return (x.errors || []).join(' • '); }).join(' | ') || 'error'); (r.rows || []).forEach(function (x) { U.upsert('acc_cleaning', x); }); (r.cancelled || []).forEach(function (x) { U.upsert('acc_cleaning', x); }); return r; }); }

  function bind(z) {
    var S = U.S(), ctx = U.ctx(), redo = function () { U.rebuild(); render(z); };
    $$('[data-cmo]', z).forEach(function (b) { b.onclick = function () { st.month = C.addMonths(st.month + '-01', +b.dataset.cmo).slice(0, 7); render(z); }; });
    var saveSet = function (map) { U.call('api_saveSettings', map).then(function (res) { if (res && res.settings) S.settings = res.settings; if (res && res.pending) U.toast(L('أُرسل التعديل للموافقة', 'Sent for approval')); redo(); }).catch(function (e) { U.toast(U.errMsg(e), 1); }); };
    $$('[data-cwd]', z).forEach(function (c) { c.onchange = function () { var v = $$('[data-cwd]', z).filter(function (x) { return x.checked; }).map(function (x) { return x.dataset.cwd; }).join(','); saveSet({ clean_days: v }); }; });
    $$('[data-cset]', z).forEach(function (i) { i.onchange = function () { var m = {}; m[i.dataset.cset] = String(Math.max(1, C.num(i.value) || 1)); saveSet(m); }; });
    $$('[data-cup]', z).forEach(function (i) { i.onchange = function () { save1('acc_units', { id: i.dataset.cup, clean_price: i.value === '' ? '' : C.num(i.value) }).then(redo).catch(function (e) { U.toast(U.errMsg(e), 1); }); }; });
    $$('[data-cum]', z).forEach(function (s) { s.onchange = function () { save1('acc_units', { id: s.dataset.cum, clean_mode: s.value }).then(redo).catch(function (e) { U.toast(U.errMsg(e), 1); }); }; });
    var gen = $('[data-cgen]', z); if (gen) gen.onclick = function () { gen.disabled = true; var p = plan(ctx, st.month, rows(st.month)); saveRows(p.add).then(function () { U.toast(L('تم إعداد الجدول ✓', 'Schedule ready ✓')); redo(); }).catch(function (e) { gen.disabled = false; U.toast(U.errMsg(e), 1); }); };
    var rd = $('[data-credo]', z); if (rd) rd.onclick = function () {
      U.confirmBox(L('تُلغى الزيارات المخططة من اليوم فصاعدًا ويُعاد توزيعها. الزيارات التي تمت لا تتغير.', 'Planned visits from today on are removed and placed again. Done visits stay.'), L('أعد الترتيب', 'Re-arrange')).then(function (ok) {
        if (!ok) return;
        var R = rows(st.month), drop = R.filter(function (r) { return r.c_status === 'Planned' && r.date >= S.today; }), keep = R.filter(function (r) { return drop.indexOf(r) < 0; });
        var p = plan(ctx, st.month, keep);
        p.add = p.add.filter(function (r) { return r.date >= S.today; });
        saveRows(p.add, drop.map(function (r) { return { id: r.id, reason: L('إعادة ترتيب الجدول', 'Schedule re-arranged') }; })).then(function () { U.toast(L('تم إعادة الترتيب ✓', 'Re-arranged ✓')); redo(); }).catch(function (e) { U.toast(U.errMsg(e), 1); });
      });
    };
    $$('[data-cr]', z).forEach(function (b) { b.onclick = function () { menu(z, U.rows('acc_cleaning').filter(function (r) { return r.id === b.dataset.cr; })[0], redo); }; });
    var pr = $('[data-cprint]', z); if (pr) pr.onclick = function () { printPlan(ctx); };
  }

  function menu(z, r, redo) {
    if (!r) return;
    var ctx = U.ctx(), u = ctx.byId('acc_units', r.unit_id) || {}, S = U.S();
    var opts = r.c_status === 'Done' ? [['undo', L('إلغاء «تمت»', 'Undo done')]] : r.c_status === 'Skipped' ? [['back', L('إرجاعها للجدول', 'Put back on the schedule')]] : [['done', L('تمت ✓', 'Done ✓')], ['skip', L('تأجلت / لم تتم', 'Skipped')]];
    var ov = U.modal(u.name + ' · ' + C.fmtDate(r.date), '<div class="cl-menu">' + opts.map(function (o) { return '<button type="button" class="btn' + (o[0] === 'done' ? ' pri' : '') + '" data-cact="' + o[0] + '">' + o[1] + '</button>'; }).join('') + '</div>', '', { sm: 1 });
    $$('[data-cact]', ov).forEach(function (b) { b.onclick = function () { U.close(ov); act(b.dataset.cact); }; });
    function act(a) {
      if (!a) return;
      var cost = C.num(u.clean_price) || C.num(r.cost);
      if (a === 'done') {
        if (r.date > S.today) { U.toast(L('لا يمكن تسجيل نظافة في يوم لم يأت بعد', 'A future visit cannot be marked done'), 1); return; }
        save1('acc_maintenance', { unit_id: r.unit_id, category: 'Cleaning', priority: 'Low', reported: r.date, resolved: r.date, m_status: 'Done', description: 'Cleaning ' + r.visit + '/' + cfg(ctx).times, cost: cost || '' }).then(function (m) {
          return saveRows([{ id: r.id, c_status: 'Done', cost: cost || '', maint_id: m.row ? m.row.id : '' }]);
        }).then(redo).catch(function (e) { U.toast(U.errMsg(e), 1); });
      } else if (a === 'undo') {
        var p = r.maint_id ? U.call('api_saveBatch', 'acc_maintenance', [], [{ id: r.maint_id, reason: L('إلغاء تسجيل النظافة', 'Cleaning visit undone') }]).then(function (x) { (x.cancelled || []).forEach(function (y) { U.upsert('acc_maintenance', y); }); }) : Promise.resolve();
        p.then(function () { return saveRows([{ id: r.id, c_status: 'Planned', maint_id: '' }]); }).then(redo).catch(function (e) { U.toast(U.errMsg(e), 1); });
      } else if (a === 'skip') saveRows([{ id: r.id, c_status: 'Skipped' }]).then(redo).catch(function (e) { U.toast(U.errMsg(e), 1); });
      else if (a === 'back') saveRows([{ id: r.id, c_status: 'Planned' }]).then(redo).catch(function (e) { U.toast(U.errMsg(e), 1); });
    }
  }

  function printPlan(ctx) {
    var R = rows(st.month).filter(function (r) { return r.c_status !== 'Skipped'; }), by = {};
    R.forEach(function (r) { (by[r.date] = by[r.date] || []).push(r); });
    var ds = Object.keys(by).sort(), tot = 0;
    var body = ds.map(function (d) {
      var L0 = by[d], c = C.sum(L0, function (r) { var u = ctx.byId('acc_units', r.unit_id); return C.num(r.cost) || C.num(u && u.clean_price); }); tot += c;
      return '<tr><td>' + WD_EN[wd(d)] + ' ' + C.fmtDate(d) + '</td><td>' + L0.map(function (r) { var u = ctx.byId('acc_units', r.unit_id); return esc((u ? u.name : r.unit_id) + (r.c_status === 'Done' ? ' ✓' : '')); }).join(' · ') + '</td><td class="r">' + C.fmtInt(c) + '</td><td></td></tr>';
    }).join('');
    var w = window.open('', '_blank'); if (!w) return;
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>Cleaning schedule ' + st.month + '</title><style>body{font-family:Arial,sans-serif;color:#0f1e3d;margin:24px}h1{color:#1f4e9c;font-size:20px;margin:0}p{color:#5b6b87;margin:4px 0 16px}table{width:100%;border-collapse:collapse;font-size:12px}th{background:#1f4e9c;color:#fff;text-align:left;padding:7px}td{border-bottom:1px solid #d9e1ee;padding:7px;vertical-align:top}.r{text-align:right}tfoot td{font-weight:bold;border-top:2px solid #1f4e9c}footer{margin-top:24px;color:#5b6b87;font-size:11px}@page{size:A4;margin:14mm}</style></head><body>' +
      '<h1>SAFfly — Staff Housing Cleaning Schedule</h1><p>' + C.fmtDate(st.month + '-01').slice(3) + ' · ' + R.length + ' visits</p><table><thead><tr><th>Day</th><th>Units</th><th class="r">Cost (EGP)</th><th>Signature</th></tr></thead><tbody>' + body + '</tbody><tfoot><tr><td colspan="2">Total</td><td class="r">' + C.fmtInt(tot) + '</td><td></td></tr></tfoot></table><footer>Admin &amp; HR team</footer></body></html>');
    w.document.close(); setTimeout(function () { w.focus(); w.print(); }, 300);
  }

  return { render: render, plan: plan };
})();

;(function(){var st=document.getElementById('clt-css')||document.createElement('style');st.id='clt-css';st.textContent=".cl-bar{display:flex;flex-wrap:wrap;gap:12px;align-items:center;justify-content:space-between}\n.cl-m{display:flex;align-items:center;gap:8px}.cl-m b{min-width:84px;text-align:center}\n.cl-set{display:flex;flex-wrap:wrap;gap:10px 16px;align-items:center;font-size:13px}.cl-set .inp.num{width:62px}\n.cl-wds{display:flex;flex-wrap:wrap;gap:4px}.cl-wd{display:inline-flex;align-items:center;gap:4px;padding:4px 8px;border:1px solid var(--line);border-radius:999px;cursor:pointer;font-size:12.5px}\n.cl-wd:has(input:checked){background:var(--info-bg);color:var(--info);border-color:color-mix(in srgb,var(--info) 30%,transparent)}\n.cl-act{display:flex;flex-wrap:wrap;gap:8px}\n.cl-chips{display:flex;flex-wrap:wrap;gap:6px}\n.cl-chip{display:inline-flex;flex-direction:column;align-items:flex-start;gap:1px;padding:6px 10px;border:1px solid var(--line);border-radius:10px;background:var(--surface);font:inherit;font-size:12.5px;cursor:pointer;min-width:92px;text-align:start}\n.cl-chip small{font-size:10.5px;color:var(--mute)}.cl-chip span{font-size:11.5px;color:var(--mute)}\n.cl-chip.ok{background:var(--ok-bg);border-color:color-mix(in srgb,var(--ok) 35%,transparent)}.cl-chip.ok span{color:var(--ok)}\n.cl-chip.bad{opacity:.55;text-decoration:line-through}\n.cl-chip.pv{border-style:dashed;background:transparent;cursor:default;color:var(--mute)}\n.cl-t tr.cl-today td{background:var(--info-bg)}\n.cl-t td small.sub2{display:block}\ntr.cl-off td{color:var(--mute)}\n.cl-menu{display:flex;flex-direction:column;gap:8px}.cl-menu .btn{justify-content:center;width:100%}\n.inp.sm{padding:5px 8px;font-size:13px;min-height:34px;border-radius:9px}select.inp.sm{padding-left:28px;background-position:left 9px center}.cl-set .inp.num{width:64px;display:inline-block}\n@media (max-width:640px){.cl-chip{min-width:0;flex:1 1 calc(50% - 6px)}.cl-set{gap:8px}.cl-bar{align-items:stretch}.cl-act .btn{flex:1}}\n";document.head.appendChild(st);})();'ok'