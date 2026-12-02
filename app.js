/* ==========================================================================
   app.js — หน้าจอระบบสรุปรายงานประจำเดือน หมวดทางหลวงเชิงเนิน
   ข้อมูล: reports (รายงานรายเดือน) / records (ผลงานจาก CSV) / photos + photoData (รูปชั่วคราว) / plans (แผนงบรายปี)
   ========================================================================== */
(function () {
  'use strict';

  const S = { reports: [], records: [], photos: [], plans: [], config: [], trash: { records: [], photos: [] }, mk:'', tab: 'import', pending: null, probDraft: null, exporting: false };
  const $ = function (sel, root) { return (root || document).querySelector(sel); };
  const $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function debounce(fn, ms) { let t; const d = function () { const a = arguments; clearTimeout(t); t = setTimeout(function () { fn.apply(null, a); }, ms); }; d.flush = function () { clearTimeout(t); }; return d; }
  function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return null; } }
  function lsSet(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* ข้าม */ } }

  /* ---------------- แจ้งเตือน / หน้าต่าง ---------------- */
  function toast(msg, kind, ms) {
    const d = document.createElement('div');
    d.className = 'toast ' + (kind || '');
    d.textContent = msg;
    $('#toast').appendChild(d);
    setTimeout(function () { d.remove(); }, ms || (kind === 'err' ? 6000 : 3000));
    return d;
  }
  function modal(o) {
    return new Promise(function (resolve) {
      const bg = document.createElement('div');
      bg.className = 'modal-bg';
      bg.innerHTML = '<div class="modal ' + (o.wide ? 'wide' : '') + '"><div class="modal-h"><h3>' + esc(o.title) + '</h3><button class="btn btn-icon" data-x>✕</button></div>' +
        '<div class="modal-b">' + (o.html || '') + '</div><div class="modal-f">' +
        (o.cancel === false ? '' : '<button class="btn" data-x>' + esc(o.cancel || 'ยกเลิก') + '</button>') +
        (o.alt ? '<button class="btn" data-alt>' + esc(o.alt) + '</button>' : '') +
        (o.ok === false ? '' : '<button class="btn ' + (o.danger ? 'btn-danger' : 'btn-primary') + '" data-ok>' + esc(o.ok || 'ตกลง') + '</button>') + '</div></div>';
      document.body.appendChild(bg);
      const close = function (v) { bg.remove(); resolve(v); };
      $$('[data-x]', bg).forEach(function (b) { b.onclick = function () { close(false); }; });
      if ($('[data-alt]', bg)) $('[data-alt]', bg).onclick = function () { close('alt'); };
      if ($('[data-ok]', bg)) $('[data-ok]', bg).onclick = function () { close(o.read ? o.read(bg) : true); };
      if (o.onOpen) o.onOpen(bg, close);
    });
  }
  const confirmBox = function (title, html, ok, danger) { return modal({ title: title, html: html, ok: ok || 'ยืนยัน', danger: danger }); };
  function run(fn, okMsg) {
    return Promise.resolve().then(fn).then(function (r) { if (okMsg) toast(okMsg, 'ok'); return r; })
      .catch(function (e) { console.error(e); toast(e.message || String(e), 'err'); });
  }

  /* ---------------- ข้อมูลที่ใช้บ่อย ---------------- */
  // records/photos ที่ถูกลบแบบซ่อน (มี deletedAt) แยกไปถังขยะ — ส่วนอื่นของหน้าเว็บไม่เห็นรายการเหล่านี้
  function setCol(col, docs) {
    if (col === 'records' || col === 'photos') {
      S[col] = docs.filter(function (d) { return !d.deletedAt; });
      S.trash[col] = docs.filter(function (d) { return d.deletedAt; });
    } else S[col] = docs;
  }
  function rep() { return S.reports.find(function (r) { return r.__id === S.mk; }) || {}; }
  function monthRecords() { return S.records.filter(function (r) { return r.mk === S.mk; }); }
  function photosOf(slot) {
    return S.photos.filter(function (p) { return p.mk === S.mk && p.slot === slot; })
      .sort(function (a, b) { return (a.order - b.order) || String(a.takenAt).localeCompare(String(b.takenAt)); });
  }
  // หน่วยนับที่ใช้ได้ของรหัสงาน จากฐานข้อมูลกลาง CN-Hub (1 รหัสงานอาจมีหลายหน่วย) — อ่านไม่ได้/ไม่มีรหัสนี้ คืน []
  function unitChoices(code) {
    try { if (window.CNMaster && CNMaster.unitsOf) return CNMaster.unitsOf(code); } catch (e) { /* ใช้ค่าสำรอง */ }
    return [];
  }
  // หน่วยที่เลือกไว้ในรายงานเดือนนี้ (ต้องเป็นหน่วยในฐานข้อมูลกลาง) ไม่ได้เลือก = หน่วยหลักของรหัสงาน
  function unitOf(code) {
    const picked = (rep().units || {})[code], ch = unitChoices(code);
    if (picked && (!ch.length || ch.indexOf(picked) >= 0)) return picked;
    return ch[0] || RE.DEFAULT_UNITS[code] || 'หน่วย';
  }
  // หน่วยนับของแต่ละไฟล์ (record) — เลือกแยกได้ใน rep().recUnits[__id] · ไม่ได้เลือก = หน่วยตั้งต้นของรหัสงาน (unitOf)
  function unitOfRec(r) {
    const picked = (rep().recUnits || {})[r.__id];
    return picked || unitOf(r.code);
  }
  function aggr(recs) { return RE.aggregate(recs, unitOfRec); }
  // การตั้งค่าที่ใช้ทุกเดือน (config/settings) เช่น ตรากรมทางหลวงบนหน้าปก
  function settings() { return S.config.find(function (c) { return c.__id === 'settings'; }) || {}; }
  // ตรากรมทางหลวง: ดึงจากฐานข้อมูลกลาง (master-client.js) — ไม่มี = ใช้ตราในรายงานเดิม (assets/cover-logo.png)
  function emblem() { return (window.CNMaster && CNMaster.EMBLEM_URL) || ''; }
  function planOf(fy) { return S.plans.find(function (p) { return p.__id === String(fy); }) || null; }
  function validChoice(c, n) { return n > 0 && c != null && c !== '' && Number(c) < RE.templates(n).length ? Number(c) : null; }
  function photoSpec(p) { return { id: p.id || p.__id, w: p.w, h: p.h, fx: p.fx, fy: p.fy, z: p.z }; }
  // ร่างเรื่องปัญหาใช้ได้เฉพาะเดือนที่พิมพ์ (probDraftMk) — เปลี่ยนเดือนแล้วไม่เอาร่างเดือนอื่นมาแสดง/บันทึก
  function problems() { return (S.probDraft && S.probDraftMk === S.mk) ? S.probDraft : rep().problems || []; }
  // รายการสไลด์รายรหัสงาน — กลุ่มงาน (21100 – 21600) ที่ติ๊ก "รวมเป็นสไลด์เดียว" ไว้ในรายงานเดือนนี้ (rep().merge)
  // และมีรหัสย่อย ≥ 2 รหัส จะรวมเป็น 1 สไลด์ (รหัส = รหัสกลุ่ม, ช่องรูป = work:<รหัสกลุ่ม>) ไม่รวมงานที่ไม่ทำสไลด์
  function slideAggs(aggs) {
    const mg = rep().merge || {};
    const shown = aggs.filter(function (a) { return RE.HIDDEN_WORK_CODES.indexOf(a.code) < 0; });
    const done = {}, out = [];
    shown.forEach(function (a) {
      const subs = shown.filter(function (x) { return x.group === a.group; });
      if (!mg[a.group] || subs.length < 2) { out.push(a); return; }
      if (done[a.group]) return;
      done[a.group] = true;
      out.push(RE.mergeAggs(a.group, subs, unitOf));
    });
    return out;
  }
  async function saveReport(patch, mk) {
    await FBL.set('reports', mk || S.mk, Object.assign({}, patch, { updatedAt: FBL.nowIso(), updatedBy: FBL.user.name }), true);
  }

  /* ======================================================================
     ตัวแสดงตัวอย่างสไลด์ (HTML) — ใช้แบบร่างเดียวกับไฟล์ PowerPoint
     ====================================================================== */
  const W = RE.SLIDE_W, H = RE.SLIDE_H;
  function pos(e) { return 'left:' + (e.x / W * 100) + '%;top:' + (e.y / H * 100) + '%;width:' + (e.w / W * 100) + '%;height:' + (e.h / H * 100) + '%;'; }
  function fs(pt) { return (pt / 72 / W * 100).toFixed(3) + 'cqw'; }
  function textHtml(e) {
    const inner = e.runs
      ? e.runs.map(function (r) { return '<span style="color:#' + (r.color || e.color || '1A1A1A') + ';' + (r.bold ? 'font-weight:600;' : '') + (r.size ? 'font-size:' + fs(r.size) + ';' : '') + '">' + esc(r.text) + '</span>'; }).join('')
      : esc(e.text);
    const jc = e.align === 'center' ? 'center' : (e.align === 'right' ? 'flex-end' : 'flex-start');
    const ai = e.valign === 'middle' ? 'center' : (e.valign === 'bottom' ? 'flex-end' : 'flex-start');
    const st = 'justify-content:' + jc + ';align-items:' + ai + ';font-size:' + fs(e.size || 16) + ';color:#' + (e.color || '1A1A1A') + ';' +
      (e.bold ? 'font-weight:600;' : '') + (e.italic ? 'font-style:italic;' : '') + (e.lineSpacing ? 'line-height:' + (1.2 * e.lineSpacing) + ';' : '') +
      (e.lineSpacingPt ? 'line-height:' + fs(e.lineSpacingPt) + ';' : '') + (e.charSpacing ? 'letter-spacing:' + fs(e.charSpacing) + ';' : '') +
      (e.glow ? 'text-shadow:0 0 .5cqw #fff,0 0 1cqw #fff,0 0 1.6cqw #fff;' : '') + (e.wrap === false ? 'white-space:pre;' : '');
    return '<div class="el-text' + (e.wrap === false ? ' nw' : '') + '"' + (e.cvLine != null ? ' data-line="' + e.cvLine + '"' : '') + ' style="' + pos(e) + st + '"><div style="text-align:' + (e.align || 'left') + ';width:100%">' + inner + '</div></div>';
  }
  function photoBg(url, pw, ph, e) {
    const c = RE.cropRect(pw, ph, e.w / e.h, e.fx, e.fy, e.ct, e.z);
    const near1 = function (v) { return Math.abs(1 - v) < 0.0001; };
    const bx = near1(c.sw) ? 0 : c.sx / (1 - c.sw) * 100, by = near1(c.sh) ? 0 : c.sy / (1 - c.sh) * 100;
    // ย่อจนเห็นทั้งรูป (sw/sh > 1) = ส่วนที่เหลือของกรอบเป็นสีขาว เหมือนในไฟล์ PowerPoint
    return 'background-image:url(' + url + ');background-size:' + (100 / c.sw) + '% ' + (100 / c.sh) + '%;background-position:' + bx + '% ' + by + '%;' +
      (c.sw > 1.0001 || c.sh > 1.0001 ? 'background-color:#fff;' : '');
  }
  function chartSvg(e) {
    if (e.kind === 'pie') {
      // หน่วยใน SVG = pt (1/72 นิ้ว) ของกรอบกราฟ — วงกลมอยู่ในพื้นที่ e.plot แบบเดียวกับใน PowerPoint
      const VW = e.w * 72, VH = e.h * 72, fsz = e.labelSize || 16;
      const tot = e.values.reduce(function (s, v) { return s + v; }, 0);
      if (!tot) return '<svg viewBox="0 0 ' + VW + ' ' + VH + '"><text x="' + VW / 2 + '" y="' + VH / 2 + '" text-anchor="middle" font-size="' + fsz + '" fill="#888">ไม่มีข้อมูล</text></svg>';
      const pl = e.plot || { x: 0.22, y: 0.2, w: 0.56, h: 0.6 };
      const cx = (pl.x + pl.w / 2) * VW, cy = (pl.y + pl.h / 2) * VH, r = Math.min(pl.w * VW, pl.h * VH) / 2;
      let a = -Math.PI / 2, out = '';
      e.values.forEach(function (v, i) {
        const ang = v / tot * Math.PI * 2, a2 = a + ang, mid = a + ang / 2;
        const x1 = cx + r * Math.cos(a), y1 = cy + r * Math.sin(a), x2 = cx + r * Math.cos(a2), y2 = cy + r * Math.sin(a2);
        out += e.values.length === 1 ? '<circle cx="' + cx + '" cy="' + cy + '" r="' + r + '" fill="#' + e.colors[i] + '"/>' :
          '<path d="M' + cx + ' ' + cy + ' L' + x1 + ' ' + y1 + ' A' + r + ' ' + r + ' 0 ' + (ang > Math.PI ? 1 : 0) + ' 1 ' + x2 + ' ' + y2 + ' Z" fill="#' + e.colors[i] + '" stroke="#fff" stroke-width="1.5"/>';
        a = a2;
        if (e.noLabels) return;
        const lr = r + fsz * 1.6, lx = cx + lr * Math.cos(mid), ly = cy + lr * Math.sin(mid) - fsz * 0.6;
        const anc = Math.cos(mid) > 0.3 ? 'start' : (Math.cos(mid) < -0.3 ? 'end' : 'middle');
        out += '<text x="' + lx + '" y="' + ly + '" text-anchor="' + anc + '" font-size="' + fsz + '" fill="#404040">' + esc(e.labels[i]) + ' (' + RE.fmt(v / tot * 100) + '%)' +
          '<tspan x="' + lx + '" dy="' + (fsz * 1.2) + '">' + RE.fmt(v, 0) + ' บาท</tspan></text>';
      });
      return '<svg viewBox="0 0 ' + VW + ' ' + VH + '" width="100%" height="100%" overflow="visible">' + out + '</svg>';
    }
    // กราฟเส้น — หน่วย pt ของกรอบกราฟ พื้นที่วาดเส้นตาม e.plot เหมือนใน PowerPoint (จุดอยู่กลางช่องของแต่ละเดือน)
    const VW = e.w * 72, VH = e.h * 72, n = e.labels.length, max = e.max || 120;
    const pl = e.plot || { x: 0.085, y: 0.04, w: 0.895, h: 0.72 };
    const X0 = pl.x * VW, X1 = (pl.x + pl.w) * VW, Y0 = pl.y * VH, Y1 = (pl.y + pl.h) * VH;
    const px = function (i) { return X0 + (X1 - X0) * (i + 0.5) / n; }, py = function (v) { return Y1 - (Y1 - Y0) * v / max; };
    let out = '';
    for (let v = 0; v <= max; v += 20) out += '<line x1="' + X0 + '" x2="' + X1 + '" y1="' + py(v) + '" y2="' + py(v) + '" stroke="#e3e3e3" stroke-width=".75"/><text x="' + (X0 - 6) + '" y="' + (py(v) + 4.5) + '" font-size="13" text-anchor="end" fill="#222">' + v + '%</text>';
    for (let i = 0; i <= n; i++) { const x = X0 + (X1 - X0) * i / n; out += '<line x1="' + x + '" x2="' + x + '" y1="' + Y0 + '" y2="' + Y1 + '" stroke="#e3e3e3" stroke-width=".75"/>'; }
    out += '<line x1="' + X0 + '" x2="' + X1 + '" y1="' + Y1 + '" y2="' + Y1 + '" stroke="#999" stroke-width="1"/>';
    e.labels.forEach(function (l, i) { out += '<text x="' + px(i) + '" y="' + (Y1 + 18) + '" font-size="13" text-anchor="middle" fill="#222">' + esc(l) + '</text>'; });
    if (e.axisTitle) out += '<text transform="translate(16 ' + ((Y0 + Y1) / 2) + ') rotate(-90)" font-size="14" font-weight="600" text-anchor="middle" fill="#000">' + esc(e.axisTitle) + '</text>';
    e.series.forEach(function (s) {
      // ค่าว่าง = เว้นช่วง (ไม่ลากเส้นข้าม) เหมือน displayBlanksAs: gap
      let seg = [];
      const flush = function () { if (seg.length > 1) out += '<polyline points="' + seg.join(' ') + '" fill="none" stroke="#' + s.color + '" stroke-width="1.5"/>'; seg = []; };
      s.values.forEach(function (v, i) { if (v == null) flush(); else seg.push(px(i) + ',' + py(v)); });
      flush();
      s.values.forEach(function (v, i) { if (v != null) out += '<circle cx="' + px(i) + '" cy="' + py(v) + '" r="3.6" fill="#' + s.color + '"/>'; });
    });
    // คำอธิบายกราฟกลางด้านล่าง
    const items = e.series.map(function (s) { return { s: s, w: 30 + s.name.length * 7.2 }; });
    let lx = (VW - items.reduce(function (a, b) { return a + b.w; }, 0)) / 2;
    const ly = VH - 12;
    items.forEach(function (it) {
      out += '<line x1="' + lx + '" x2="' + (lx + 20) + '" y1="' + ly + '" y2="' + ly + '" stroke="#' + it.s.color + '" stroke-width="1.5"/><circle cx="' + (lx + 10) + '" cy="' + ly + '" r="3.6" fill="#' + it.s.color + '"/>' +
        '<text x="' + (lx + 26) + '" y="' + (ly + 5) + '" font-size="14" fill="#222" xml:space="preserve">' + esc(it.s.name) + '</text>';
      lx += it.w;
    });
    return '<svg viewBox="0 0 ' + VW + ' ' + VH + '" width="100%" height="100%">' + out + '</svg>';
  }
  function slideHtml(spec, fullUrls) {
    spec = RE.withLogo(spec, emblem());   // ตรามุมซ้ายบนของกรอบ (ตราจากฐานข้อมูลกลาง)
    const thumbs = {};
    S.photos.forEach(function (p) { thumbs[p.__id] = (fullUrls && fullUrls[p.__id]) || p.thumb; });   // fullUrls = รูปเต็ม (ใช้ตอนส่งออก PDF)
    let h = '';
    let bg = '';
    // ขอบนุ่มของรูป (ไล่เป็นสีขาว) — แบบเดียวกับที่ใส่ในไฟล์ PowerPoint
    const softCss = function (e) { return e.soft ? 'box-shadow:inset 0 0 ' + (e.soft / W * 100) + 'cqw ' + (e.soft / W * 50) + 'cqw #fff;' : ''; };
    spec.els.forEach(function (e) {
      if (e.type === 'bg') bg = 'background:url(' + e.src + ') center/100% 100% no-repeat;';
      else if (e.type === 'image') {
        h += e.pw ? '<div style="' + pos(e) + photoBg(e.src, e.pw, e.ph, Object.assign({ fx: .5, fy: .5 }, e)) + softCss(e) + '"></div>'
          : '<img src="' + e.src + '" style="' + pos(e) + '" alt="">';
      } else if (e.type === 'photo') {
        h += '<div class="el-photo" data-photo="' + esc(e.id) + '" style="' + pos(e) + photoBg(thumbs[e.id] || '', e.pw, e.ph, e) + softCss(e) + '"></div>';
      } else if (e.type === 'softbox') {
        const b = e.blur / W * 100;
        h += '<div style="left:' + ((e.x + e.blur) / W * 100) + '%;top:' + ((e.y + e.blur) / H * 100) + '%;width:' + ((e.w - 2 * e.blur) / W * 100) + '%;height:' + ((e.h - 2 * e.blur) / H * 100) + '%;' +
          'background:rgba(255,255,255,' + e.opacity + ');box-shadow:0 0 ' + b + 'cqw ' + (b / 2) + 'cqw rgba(255,255,255,' + e.opacity + ');filter:blur(' + (b / 2) + 'cqw)"></div>';
      } else if (e.type === 'placeholder') {
        h += '<div class="el-ph" style="' + pos(e) + 'font-size:1.3cqw">' + esc(e.text) + '</div>';
      } else if (e.type === 'text') h += textHtml(e);
      else if (e.type === 'rect' || e.type === 'ellipse') {
        const r = e.type === 'ellipse' ? '50%' : (e.radius ? (e.radius / W * 100) + 'cqw' : '0');
        h += '<div style="' + pos(e) + 'background:#' + (e.fill || 'fff') + ';border-radius:' + r + ';' +
          (e.line ? 'border:' + ((e.lineW || 1) / 72 / W * 100) + 'cqw solid #' + e.line + ';' : '') +
          (e.shadow ? 'box-shadow:0 .2cqw .6cqw rgba(0,0,0,.2);' : '') + 'box-sizing:border-box"></div>';
        if (e.text) h += textHtml(Object.assign({}, e, { align: 'center', valign: 'middle' }));
      } else if (e.type === 'line') {
        h += '<div style="left:' + (e.x / W * 100) + '%;top:' + (e.y / H * 100) + '%;width:' + (e.w / W * 100) + '%;border-top:' + ((e.lineW || 1) / 72 / W * 100) + 'cqw solid #' + (e.color || '444') + '"></div>';
      } else if (e.type === 'chart') {
        h += '<div class="el-chart" style="' + pos(e) + (e.kind === 'pie' ? 'background:transparent' : '') + '">' + chartSvg(e) + '</div>';
      }
    });
    return '<div class="slide" style="' + bg + '">' + h + '</div>';
  }

  /* ---------------- ปุ่มรูปตา แสดง/ซ่อนรหัสผ่าน (ใส่ให้ทุกช่องรหัสผ่านอัตโนมัติ รวมช่องที่สร้างทีหลัง) ---------------- */
  function wrapPasswords(root) {
    $$('input[type="password"]', root).forEach(function (inp) {
      if (inp.parentNode.classList.contains('pw-wrap')) return;
      const w = document.createElement('div');
      w.className = 'pw-wrap';
      if (inp.style.maxWidth) { w.style.maxWidth = inp.style.maxWidth; inp.style.maxWidth = ''; }
      inp.parentNode.insertBefore(w, inp);
      w.appendChild(inp);
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'pw-toggle'; b.title = 'แสดง/ซ่อนรหัสผ่าน'; b.textContent = '👁';
      b.onclick = function () {
        const show = inp.type === 'password';
        inp.type = show ? 'text' : 'password';
        b.textContent = show ? '🙈' : '👁';
        inp.focus();
      };
      w.appendChild(b);
    });
  }
  wrapPasswords(document);
  new MutationObserver(function (list) {
    list.forEach(function (m) { m.addedNodes.forEach(function (n) { if (n.nodeType === 1) wrapPasswords(n); }); });
  }).observe(document.body, { childList: true, subtree: true });

  /* ======================================================================
     ล็อกอิน
     ====================================================================== */
  let teamReady = false;    // ยังโหลดรายชื่อไม่เสร็จ = ยังกดเข้าสู่ระบบไม่ได้
  function resetLoginBtn() { $('#loginBtn').disabled = !teamReady; $('#loginBtn').textContent = 'เข้าสู่ระบบ'; }
  function loginWait(msg) { $('#loginWait').textContent = msg; $('#loginScreen').classList.add('checking'); }

  async function initLogin() {
    if (FBL.demo) { $('#demoNote').classList.remove('hidden'); $('#loginPwWrap').classList.add('hidden'); }
    resetLoginBtn();
    try {
      const team = await FBL.loadTeam();
      // เหมือนระบบงานอุบัติเหตุ: ขึ้น "— เลือกชื่อของคุณ —" ไว้ก่อน ไม่เลือกชื่อใครไว้ให้ล่วงหน้า
      $('#loginName').innerHTML = '<option value="">— เลือกชื่อของคุณ —</option>' +
        team.map(function (t) { return '<option value="' + esc(t.name) + '">' + esc(t.name) + '</option>'; }).join('');
      if (!FBL.demo && await FBL.needsBootstrap()) { $('#loginForm').classList.add('hidden'); $('#bootForm').classList.remove('hidden'); }
    } catch (e) { $('#loginErr').textContent = FBL.errorText(e); }
    finally { teamReady = true; if (!$('#loginBtn').textContent.startsWith('กำลัง')) resetLoginBtn(); }
    $('#loginForm').onsubmit = async function (ev) {
      ev.preventDefault();
      $('#loginErr').textContent = '';
      if (!$('#loginName').value) { $('#loginErr').textContent = 'เลือกชื่อของคุณก่อน'; return; }
      if (!FBL.demo && !$('#loginPw').value) { $('#loginErr').textContent = 'กรอกรหัสผ่าน'; return; }
      // สำเร็จแล้วปุ่มยังล็อกไว้ จนกว่า onAuth จะเปิดระบบหรือแจ้งข้อผิดพลาด (กันกดซ้ำระหว่างรอ)
      $('#loginBtn').disabled = true;
      $('#loginBtn').textContent = 'กำลังเข้าสู่ระบบ…';
      try { await FBL.login($('#loginName').value, $('#loginPw').value); }
      catch (e) { $('#loginErr').textContent = e.message; resetLoginBtn(); }
    };
    $('#bootForm').onsubmit = async function (ev) {
      ev.preventDefault();
      $('#bootErr').textContent = '';
      try { await FBL.bootstrapOwner($('#bootName').value, $('#bootPw').value); startApp(); }
      catch (e) { $('#bootErr').textContent = e.message; }
    };
  }

  let started = false, session = 0, masterHooked = false, fontsKicked = false;
  FBL.onError = function (m) { toast(m, 'err'); };
  FBL.onAuth(function (user, err) {
    if (user) { startApp(); return; }
    session++;
    started = false;
    $('#app').classList.add('hidden');
    $('#loginScreen').classList.remove('hidden', 'checking');
    $('#loginPw').value = '';
    resetLoginBtn();
    if (err) $('#loginErr').textContent = err;
  });

  async function startApp() {
    if (started) return;
    started = true;
    const my = ++session;
    // โหลดข้อมูลให้เสร็จก่อนค่อยสลับหน้า — ไม่ให้เห็นหน้าระบบว่าง ๆ แล้วค่อยกระโดดเป็นข้อมูล
    loginWait('กำลังโหลดข้อมูล…');
    const onChange = function (col, docs) { setCol(col, docs); if (col === 'photos') S.photos.forEach(function (p) { p.id = p.__id; }); scheduleRender(col); if (col === 'photos' || col === 'reports') refreshPhotoMgr(); };
    const got = await Promise.all(['reports', 'records', 'photos', 'plans', 'config'].map(function (c) { return FBL.watch(c, onChange); }));
    if (my !== session || !FBL.user) return;   // ออกจากระบบไประหว่างโหลด
    setCol('reports', got[0]); setCol('records', got[1]); setCol('photos', got[2]); setCol('plans', got[3]); setCol('config', got[4]);
    S.photos.forEach(function (p) { p.id = p.__id; });
    const last = lsGet('cn-monthly-mk');
    const ids = S.reports.map(function (r) { return r.__id; }).sort();
    S.mk = ids.indexOf(last) >= 0 ? last : (ids[ids.length - 1] || '');
    // แบบเดียวกับระบบควบคุมงานโครงการ: ผู้บันทึก: ชื่อ 👑 (เจ้าของระบบ) / 🛡️ (ผู้ดูแลระบบ)
    $('#whoName').textContent = 'ผู้บันทึก: ' + FBL.user.name + (FBL.user.isOwner ? ' 👑' : FBL.user.isAdmin ? ' 🛡️' : '');
    $('#whoName').title = FBL.user.isOwner ? 'เจ้าของระบบ' : (FBL.user.isAdmin ? 'ผู้ดูแลระบบ' : 'ผู้ใช้งาน');
    // ผูกกับฐานข้อมูลกลางครั้งเดียวพอ — ถ้าผูกทุกครั้งที่ล็อกอิน ออก-เข้าหลายรอบจะวาดหน้าซ้ำหลายเท่า
    if (!masterHooked && window.CNMaster && CNMaster.ready) {
      masterHooked = true;
      CNMaster.ready.then(function () { if (started) renderAll(); }).catch(function () {});
      CNMaster.onChange(function (w) { if (started && (w === 'routes' || w === 'workcodes')) renderAll(); });
    }
    $('#loginPw').value = '';
    resetLoginBtn();
    $('#loginScreen').classList.add('hidden');
    $('#loginScreen').classList.remove('checking');
    $('#app').classList.remove('hidden');
    renderAll();
    // iPad/Safari โหลดฟอนต์ Prompt ช้ากว่าคอม — ถ้าวัดความกว้างข้อความก่อนฟอนต์มา กล่องข้อความในสไลด์จะแคบเกินจนตัวอักษรท้ายบรรทัดถูกตัด
    // โหลดฟอนต์ให้เสร็จก่อน แล้ววาดหน้าใหม่ 1 ครั้ง (ข้ามถ้าฟอนต์พร้อมแล้ว)
    if (document.fonts && document.fonts.load && !fontsKicked) {
      fontsKicked = true;
      Promise.all(['400 16px Prompt', '600 16px Prompt', '600 16px Kanit', '400 16px Sarabun'].map(function (f) { return document.fonts.load(f, 'ทล.ก ม 0'); }))
        .then(function () { if (started && !document.querySelector('.modal-bg')) renderAll(); }).catch(function () {});
    }
  }

  // ข้อมูลเปลี่ยนจากเครื่องอื่น: วาดใหม่ แต่ไม่วาดทับช่องที่กำลังพิมพ์อยู่
  const scheduleRender = debounce(function () {
    if (S.exporting && S.tab === 'export') { scheduleRender(); return; }   // ไม่วาดหน้าใหม่ระหว่างส่งออก (แถบความคืบหน้าจะหาย)
    const ae = document.activeElement;
    const panel = $('[data-panel="' + S.tab + '"]');
    // กำลังแก้ราคาต่อหน่วยอยู่ ก็ไม่วาดทับ (ค่าที่พิมพ์ค้างไว้ไม่หาย)
    if ((ae && panel && panel.contains(ae) && (/INPUT|TEXTAREA|SELECT/.test(ae.tagName) || ae.isContentEditable)) || (panel && $('#upBody.editing', panel))) { renderHeader(); refreshPreviews(); return; }
    // ยังมีข้อความรอบันทึก/กำลังบันทึก = เก็บร่างไว้ก่อน
    if (S.tab === 'cover' && !probPending && !probSaving) S.probDraft = null;
    renderAll();
  }, 120);

  /* ======================================================================
     ส่วนหัว / แท็บ / เดือน
     ====================================================================== */
  $('#tabs').onclick = function (ev) {
    const b = ev.target.closest('button[data-tab]');
    if (!b) return;
    S.tab = b.getAttribute('data-tab');
    renderAll();
    window.scrollTo(0, 0);
  };
  $('#monthSel').onchange = function () { flushProblems(); S.mk = this.value; lsSet('cn-monthly-mk', S.mk); S.pending = null; S.probDraft = null; renderAll(); };
  $('#newMonthBtn').onclick = newMonth;
  $('#firstMonthBtn').onclick = newMonth;
  $('#logoutBtn').onclick = function () { FBL.logout().catch(function (e) { toast(FBL.errorText(e), 'err'); }); };

  function renderHeader() {
    const ids = S.reports.map(function (r) { return r.__id; }).sort().reverse();
    $('#monthSel').innerHTML = ids.map(function (id) { return '<option value="' + id + '"' + (id === S.mk ? ' selected' : '') + '>รายงานเดือน ' + esc(RE.mkLabel(id)) + ' · ประชุม ' + esc(RE.mkLabel(RE.nextMk(id))) + '</option>'; }).join('');
    $$('#tabs button').forEach(function (b) { b.classList.toggle('on', b.getAttribute('data-tab') === S.tab); });
  }

  function renderAll() {
    renderHeader();
    const has = !!S.mk && S.reports.some(function (r) { return r.__id === S.mk; });
    $('#noReport').classList.toggle('hidden', has || S.tab === 'settings');
    $$('[data-panel]').forEach(function (p) { p.classList.toggle('hidden', p.getAttribute('data-panel') !== S.tab || (!has && S.tab !== 'settings')); });
    if (!has && S.tab !== 'settings') return;
    ({ import: renderImport, work: renderWork, cover: renderCover, plan: renderPlan, export: renderExport, settings: renderSettings })[S.tab]();
  }
  function refreshPreviews() {
    if (S.tab === 'cover') { renderCoverPreview(); renderProblemPreviews(); }
    else if (S.tab === 'plan') renderPlanPreview();
  }

  async function newMonth() {
    const now = new Date();
    const ids = S.reports.map(function (r) { return r.__id; }).sort();
    let y, m;
    if (ids.length) { const p = ids[ids.length - 1].split('-').map(Number); m = p[1] + 1; y = p[0]; if (m > 12) { m = 1; y++; } }
    else { m = now.getMonth(); y = now.getFullYear() + 543; if (m === 0) { m = 12; y--; } }
    const years = [];
    for (let yy = now.getFullYear() + 544; yy >= now.getFullYear() + 541; yy--) years.push(yy);
    const html = '<div class="grid2"><div><label class="f">เดือนของข้อมูล</label><select id="nmM">' +
      RE.MONTHS.map(function (n, i) { return '<option value="' + (i + 1) + '"' + (i + 1 === m ? ' selected' : '') + '>' + n + '</option>'; }).join('') +
      '</select></div><div><label class="f">ปี (พ.ศ.)</label><select id="nmY">' + years.map(function (yy) { return '<option' + (yy === y ? ' selected' : '') + '>' + yy + '</option>'; }).join('') + '</select></div></div>';
    const r = await modal({ title: 'เริ่มรายงานเดือนใหม่', html: html, ok: 'สร้างรายงาน', read: function (bg) { return $('#nmY', bg).value + '-' + String($('#nmM', bg).value).padStart(2, '0'); } });
    if (!r) return;
    const mk = r;
    if (S.reports.some(function (x) { return x.__id === mk; })) { S.mk = mk; lsSet('cn-monthly-mk', mk); renderAll(); toast('มีรายงานเดือนนี้อยู่แล้ว — เปิดให้แล้ว'); return; }
    await run(async function () {
      await FBL.set('reports', mk, { mk: mk, units: {}, meetingText: '', problems: [], layouts: {}, exclude: {}, createdAt: FBL.nowIso(), createdBy: FBL.user.name, updatedAt: FBL.nowIso(), updatedBy: FBL.user.name });
      S.mk = mk; lsSet('cn-monthly-mk', mk); S.tab = 'import';
    }, 'สร้างรายงานเดือน ' + RE.mkLabel(mk) + ' แล้ว');
    renderAll();
    // ล้างรูปของเดือนก่อน (รูปต้นฉบับเจ้าหน้าที่เก็บไว้แล้ว)
    const old = S.photos.filter(function (p) { return p.mk !== mk; });
    if (old.length && FBL.isPrivileged()) {
      const months = Array.from(new Set(old.map(function (p) { return p.mk; }))).map(RE.mkLabel).join(', ');
      const ok = await confirmBox('ล้างรูปของเดือนก่อน?', '<p>ในระบบยังมีรูปของเดือน <b>' + esc(months) + '</b> อยู่ <b>' + old.length + ' รูป</b></p><p>เริ่มเดือนใหม่แล้ว แนะนำให้ลบรูปเดือนก่อนออกเพื่อประหยัดพื้นที่ (รูปต้นฉบับยังอยู่ในโฟลเดอร์ของเจ้าหน้าที่)</p><p class="small muted">ตัวเลขผลงานของเดือนก่อนไม่ถูกลบ</p>', 'ลบรูปเดือนก่อน', true);
      if (ok) await run(function () { return FBL.deletePhotos(old.map(function (p) { return p.__id; })); }, 'ลบรูปเดือนก่อนแล้ว ' + old.length + ' รูป');
    }
  }

  /* ======================================================================
     ① นำเข้าข้อมูล
     ====================================================================== */
  function pickFiles(accept, multiple, cb) {
    const inp = $('#filePick');
    inp.value = ''; inp.accept = accept; inp.multiple = !!multiple;
    inp.onchange = function () { cb(Array.prototype.slice.call(inp.files)); };
    inp.click();
  }
  function bindDrop(el, accept, multiple, cb) {
    el.onclick = function () { pickFiles(accept, multiple, cb); };
    el.ondragover = function (e) { e.preventDefault(); el.classList.add('over'); };
    el.ondragleave = function () { el.classList.remove('over'); };
    el.ondrop = function (e) { e.preventDefault(); el.classList.remove('over'); cb(Array.prototype.slice.call(e.dataTransfer.files)); };
  }

  function renderImport() {
    const p = $('[data-panel="import"]');
    const recs = monthRecords().sort(function (a, b) { return a.code.localeCompare(b.code) || String(a.dates[0]).localeCompare(String(b.dates[0])); });
    let h = '<div class="card"><div class="card-head"><h2>นำเข้าไฟล์ผลการปฏิบัติงาน</h2></div>' +
      '<div class="drop" id="csvDrop"><b>เลือกไฟล์ CSV ทั้งหมดของเดือนมาวางที่นี่</b><br>(Export_CSV และ report01.csv รวมกันได้)</div>';
    if (S.pending) h += pendingHtml();
    h += '</div>';

    const aggs = aggr(recs);
    p.setAttribute('data-tbl', 'c'); // สไตล์ตาราง: แบบ 3 หัวกรมท่า
    h += '<div class="card"><div class="card-head"><h2>สรุปตามรหัสงาน</h2></div>';
    if (!aggs.length) h += '<div class="empty">ยังไม่มีข้อมูลของเดือนนี้ — นำเข้าไฟล์ CSV ด้านบน</div>';
    else {
      h += '<div class="tbl-wrap"><table class="tbl tbl-sum"><thead><tr class="grp"><th class="c-code" rowspan="2">รหัสงาน</th><th rowspan="2">ชื่องาน</th><th class="g-start" colspan="3">ผลการปฏิบัติงาน</th><th class="g-start" colspan="4">ค่าใช้จ่าย (บาท)</th><th class="g-start c-total" rowspan="2">รวม (บาท)</th><th class="g-start" colspan="2">ประสิทธิภาพ</th></tr><tr><th class="g-start">ไฟล์</th><th>ปริมาณ</th><th>วัน</th><th class="g-start">วัสดุ</th><th>แรงงาน</th><th>ค่าเช่า</th><th>น้ำมัน</th><th class="g-start">ต้นทุน/หน่วย</th><th>ผลงาน/วัน</th></tr></thead><tbody>';
      const T = { mat: 0, lab: 0, rent: 0, fuel: 0, total: 0 };
      const money = function (v, cls) { return '<td class="num' + (cls ? ' ' + cls : '') + (v ? '' : ' zero') + '">' + (v ? RE.fmt(v) : '–') + '</td>'; };
      aggs.forEach(function (a) {
        ['mat', 'lab', 'rent', 'fuel', 'total'].forEach(function (k) { T[k] += a[k]; });
        const hid = RE.HIDDEN_WORK_CODES.indexOf(a.code) >= 0;
        h += '<tr><td class="c-code"><b>' + a.code + '</b></td><td class="c-name">' + esc(a.name) + (hid ? ' <span class="pill info">ไม่ทำสไลด์</span>' : '') + '</td><td class="num c-mid g-start">' + a.count + '</td><td class="num">' + a.qtyParts.map(function (q) { return '<span class="q-n">' + RE.fmtQty(q.qty) + '<span class="q-u">' + esc(q.unit) + '</span></span>'; }).join('') + '</td><td class="num c-mid">' + a.days + '</td>' +
          money(a.mat, 'g-start') + money(a.lab) + money(a.rent) + money(a.fuel) + '<td class="num g-start c-total">' + RE.fmt(a.total) + '</td><td class="num g-start">' + a.qtyParts.map(function (q) { return RE.fmt(q.unitCost); }).join('<br>') + '</td><td class="num">' + a.qtyParts.map(function (q) { return RE.fmt(q.perDay, q.perDay >= 100 ? 0 : 2); }).join('<br>') + '</td></tr>';
      });
      h += '</tbody><tfoot><tr class="tot"><td colspan="5">รวมทั้งเดือน (' + aggs.length + ' รหัสงาน)</td><td class="num g-start">' + RE.fmt(T.mat) + '</td><td class="num">' + RE.fmt(T.lab) + '</td><td class="num">' + RE.fmt(T.rent) + '</td><td class="num">' + RE.fmt(T.fuel) + '</td><td class="num g-start c-total">' + RE.fmt(T.total) + '</td><td colspan="2" class="g-start"></td></tr></tfoot></table></div>';
    }
    h += '</div>';

    h += '<div class="card"><div class="card-head"><h2>รายการที่บันทึกแล้ว (' + recs.length + ' ไฟล์)</h2></div>';
    if (recs.length) {
      const sumTotal = recs.reduce(function (s, r) { return s + (r.total || 0); }, 0);
      h += '<div class="tbl-wrap"><table class="tbl tbl-sum tbl-rec"><thead><tr><th class="c-no">#</th><th>งาน</th><th>สายทาง / กม.</th><th>วันที่ปฏิบัติงาน</th><th class="num">ปริมาณ</th><th class="num c-total">รวม (บาท)</th><th class="c-act"></th></tr></thead><tbody>';
      recs.forEach(function (r, i) {
        h += '<tr title="' + esc(r.file) + '"><td class="c-no muted">' + (i + 1) + '</td>' +
          '<td class="c-name"><span class="code-tag">' + esc(r.code) + '</span><div class="rec-nm">' + esc(RE.SHORT_NAMES[r.code] || r.name) + '</div></td>' +
          '<td class="c-route" title="ตอนควบคุม ' + esc(r.ctrl) + '"><b>ทล.' + esc(r.route) + '</b> ตอน ' + esc(RE.sectionName(r.route, r.ctrl, null)) + ' <span class="km muted">กม. ' + esc(r.kmFrom) + '–' + esc(r.kmTo) + '</span></td>' +
          '<td class="small c-dates">' + compactDates(r.dates) + '</td>' +
          '<td class="num c-qty"><span class="q-n">' + RE.fmtQty(r.qty) + '</span><span class="q-u">' + esc(unitOfRec(r)) + '</span></td>' +
          '<td class="num c-total">' + RE.fmt(r.total) + '</td>' +
          '<td class="c-act"><button type="button" class="btn-edit" title="แก้ไขรายการนี้" aria-label="แก้ไขรายการนี้" data-edit="' + esc(r.__id) + '"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></button></td></tr>';
      });
      h += '</tbody><tfoot><tr class="tot"><td colspan="5">รวม ' + recs.length + ' ไฟล์</td><td class="num c-total">' + RE.fmt(sumTotal) + '</td><td></td></tr></tfoot></table></div>';
    } else h += '<div class="empty">—</div>';
    h += '</div>';
    p.innerHTML = h;

    bindDrop($('#csvDrop'), '.csv,text/csv', true, importFiles);
    $$('button[data-edit]', p).forEach(function (b) {
      b.onclick = function () { editRecord(b.getAttribute('data-edit')); };
    });
    if (S.pending) bindPending(p);
  }

  // ลบรายการที่บันทึกแล้ว (ปุ่ม ลบรายการ ในหน้าต่างแก้ไข) — ถามยืนยันก่อน · คืน true เมื่อย้ายไปถังขยะสำเร็จ
  async function deleteRecord(id) {
    const r = S.records.find(function (x) { return x.__id === id; });
    if (!r) return false;
    if (!await confirmBox('ยืนยันการลบ?', '<p>' + esc(r.file) + ' — รหัส ' + esc(r.code) + ' ทล.' + esc(r.route) + ' (' + RE.fmt(r.total) + ' บาท)</p><p class="small muted">รายการจะย้ายไปถังขยะ — เจ้าของ/ผู้ดูแลระบบตรวจก่อนลบจริง (กู้คืนได้)</p>', 'ลบ', true)) return false;
    return !!await run(function () { return FBL.setDeleted('records', [id], true).then(function () { return true; }); }, 'ย้ายไปถังขยะแล้ว');
  }

  /* ---------------- หน้าต่างแก้ไขรายการที่บันทึกแล้ว ----------------
     บันทึกเฉพาะฟิลด์ที่เปลี่ยน · หน่วยนับเก็บที่ rep().recUnits เหมือนเดิม · รายการแรงงาน/วัสดุ/เครื่องจักรแสดงอย่างเดียว */
  const COST_FIELDS = [['mat', 'ค่าวัสดุ'], ['lab', 'ค่าแรงงาน'], ['rent', 'ค่าเช่าเครื่องจักร'], ['fuel', 'ค่าน้ำมัน']];
  function recNum(s) {
    const t = String(s).replace(/,/g, '').trim();
    return t === '' ? 0 : (/^\d+(\.\d+)?$/.test(t) ? Number(t) : NaN);
  }
  function round2(n) { return Math.round(n * 100) / 100; }
  function routeKey(route, ctrl) { return route + '|' + String(ctrl || '').padStart(4, '0'); }

  function recDetailHtml(title, heads, rows) {
    if (!rows.length) return '';
    return '<details class="re-det"><summary>' + title + ' <span class="re-count">' + rows.length + '</span></summary><div class="re-det-wrap"><table class="re-tbl"><thead><tr>' +
      heads.map(function (h, i) { return '<th' + (i ? ' class="num"' : '') + '>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.map(function (c) { return '<tr>' + c.map(function (v, i) { return '<td' + (i ? ' class="num"' : '') + '>' + esc(v) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div></details>';
  }

  function recEditHtml(r) {
    const sec = function (cls, title, body, extra) { return '<section class="re-sec ' + cls + '"><div class="re-sec-h"><h4>' + title + '</h4>' + (extra || '') + '</div>' + body + '</section>'; };
    const fld = function (label, ctl, cls) { return '<div' + (cls ? ' class="' + cls + '"' : '') + '><label class="f">' + label + '</label>' + ctl + '</div>'; };
    const text = function (id, v, mode) { return '<input type="text" id="' + id + '" value="' + esc(v) + '"' + (mode ? ' inputmode="' + mode + '"' : '') + ' autocomplete="off">'; };

    // รหัสงาน: จากฐานข้อมูลกลาง (เฉพาะรหัสที่มีหน่วยนับ) + รหัสเดิมของรายการ
    let codes = [];
    try { if (window.CNMaster && CNMaster.workCodes) codes = CNMaster.workCodes().filter(function (w) { return (w.units || []).length; }); } catch (e) { /* อ่านฐานกลางไม่ได้ */ }
    codes = codes.map(function (w) { return { code: String(w.code), name: String(w.name || '').trim() }; });
    codes = codes.filter(function (w) { return w.code !== r.code; }).concat({ code: r.code, name: r.name });   // รหัสเดิมใช้ชื่อเดิมของรายการ (ตรงกับตาราง)
    codes.sort(function (a, b) { return a.code.localeCompare(b.code); });
    const codeSel = '<select id="reCode">' + codes.map(function (w) {
      return '<option value="' + esc(w.code) + '" data-name="' + esc(w.name) + '"' + (w.code === r.code ? ' selected' : '') + '>' + esc(w.code + ' ' + (RE.SHORT_NAMES[w.code] || w.name)) + '</option>';
    }).join('') + '</select>';

    // สายทาง: เลือกจากฐานข้อมูลกลาง · อ่านไม่ได้ = พิมพ์ทางหลวง/ตอนควบคุมเอง
    let routes = [];
    try { if (window.CNMaster) routes = CNMaster.routes(); } catch (e) { /* ข้าม */ }
    let routeCtl;
    if (routes.length) {
      const mine = routeKey(r.route, r.ctrl), seen = {};
      let opts = '';
      routes.forEach(function (x) {
        const v = routeKey(x.highway, x.controlNo);
        if (seen[v]) return;
        seen[v] = true;
        opts += '<option value="' + esc(v) + '"' + (v === mine ? ' selected' : '') + '>ทล.' + esc(x.highway) + ' ตอน ' + esc(x.section || x.controlNo) + (x.status === 'transferred' ? ' (โอนแล้ว)' : '') + '</option>';
      });
      if (!seen[mine]) opts = '<option value="' + esc(mine) + '" selected>ทล.' + esc(r.route) + ' ตอน ' + esc(RE.sectionName(r.route, r.ctrl, null)) + '</option>' + opts;
      routeCtl = fld('สายทาง *', '<select id="reRouteSel">' + opts + '</select>', 're-full');
    } else routeCtl = fld('ทางหลวง *', text('reRoute', r.route)) + fld('ตอนควบคุม *', text('reCtrl', r.ctrl, 'numeric'));

    const costs = '<div class="re-costs">' + COST_FIELDS.map(function (c) {
      return '<div class="re-cost ' + c[0] + '"><label for="re_' + c[0] + '">' + c[1] + '</label>' + text('re_' + c[0], RE.fmt(r[c[0]]), 'decimal') + '</div>';
    }).join('') + '</div>';

    const detail = recDetailHtml('แรงงาน', ['ชื่อ', 'อัตรา', 'ชั่วโมง', 'จำนวนเงิน'], (r.labor || []).map(function (x) { return [x.name, RE.fmt(x.rate), RE.fmtQty(x.hours), RE.fmt(x.amount)]; })) +
      recDetailHtml('วัสดุ', ['รายการ', 'ราคา', 'ปริมาณ', 'จำนวนเงิน'], (r.materials || []).map(function (x) { return [x.name + (x.spec ? ' ' + x.spec : ''), RE.fmt(x.price), RE.fmtQty(x.qty) + ' ' + (x.unit || ''), RE.fmt(x.amount)]; })) +
      recDetailHtml('เครื่องจักร', ['หมายเลข', 'ชั่วโมง', 'ค่าเช่า', 'น้ำมัน (ลิตร)', 'ค่าน้ำมัน'], (r.machines || []).map(function (x) { return [x.no, RE.fmtQty(x.hours), RE.fmt(x.rent), RE.fmtQty(x.fuelQty), RE.fmt(x.fuelAmount)]; }));

    return '<div class="re">' +
      '<div class="re-hero"><div class="re-hero-main"><span class="re-code" id="reHeroCode"></span><b id="reHeroName"></b><span id="reHeroRoute"></span></div>' +
      '<div class="re-hero-total"><span>รวม (บาท)</span><b id="reTotal"></b></div></div>' +
      sec('blue', 'งานและปริมาณ', '<div class="re-grid">' + fld('รหัสงาน *', codeSel, 're-full') +
        fld('ปริมาณ *', text('reQty', RE.fmtQty(r.qty), 'decimal')) + '<div><label class="f">หน่วย</label><div id="reUnitBox"></div></div></div>') +
      sec('teal', 'สายทาง / กม.', '<div class="re-grid">' + routeCtl + fld('กม.เริ่มต้น *', text('reKmFrom', r.kmFrom)) + fld('กม.สิ้นสุด *', text('reKmTo', r.kmTo)) + '</div>') +
      sec('violet', 'วันที่ปฏิบัติงาน', '<div id="reCal"></div>', '<span class="re-badge" id="reDays"></span>') +
      sec('amber', 'ค่าใช้จ่าย (บาท)', costs) +
      sec('gray', 'หมายเหตุ', '<textarea id="reNote" rows="2">' + esc(r.note || '') + '</textarea>') +
      (detail ? sec('gray', 'รายละเอียดจากไฟล์ CSV', detail) : '') +
      '<div class="re-meta">' + esc(r.file || '') + (r.importedBy ? ' · นำเข้าโดย ' + esc(r.importedBy) : '') + (r.editedBy ? ' · แก้ไขล่าสุดโดย ' + esc(r.editedBy) : '') + '</div>' +
      '<div class="re-err" id="reErr" role="alert"></div></div>';
  }

  // ปฏิทินเลือกวันที่ของเดือนรายงาน (เก็บเป็น พ.ศ.-ดด-วว แบบเดิม) · วันนอกเดือนแสดงเป็นป้ายแยก กดเพื่อเอาออก
  function calendarHtml(mk, dates) {
    const p = mk.split('-').map(Number), ce = p[0] - 543;
    const first = new Date(ce, p[1] - 1, 1).getDay(), last = new Date(ce, p[1], 0).getDate();
    let h = '<div class="re-month">' + esc(RE.mkLabel(mk)) + '</div><div class="re-cal">' +
      ['อา', 'จ', 'อ', 'พ', 'พฤ', 'ศ', 'ส'].map(function (d) { return '<span class="re-wd">' + d + '</span>'; }).join('');
    for (let i = 0; i < first; i++) h += '<span></span>';
    for (let d = 1; d <= last; d++) {
      const iso = mk + '-' + String(d).padStart(2, '0'), on = dates.indexOf(iso) >= 0;
      h += '<button type="button" class="re-day' + (on ? ' on' : '') + '" aria-pressed="' + on + '" data-day="' + iso + '">' + d + '</button>';
    }
    h += '</div>';
    const out = dates.filter(function (d) { return d.slice(0, 7) !== mk; });
    if (out.length) h += '<div class="re-out">นอกเดือนรายงาน: ' + out.map(function (d) {
      return '<button type="button" data-day="' + esc(d) + '" title="เอาวันนี้ออก">' + esc(RE.thDate(d) + ' ' + d.slice(0, 4)) + ' ✕</button>';
    }).join('') + '</div>';
    return h;
  }

  async function editRecord(id) {
    const r = S.records.find(function (x) { return x.__id === id; });
    if (!r) return;
    const mk = r.mk, unit0 = unitOfRec(r), dates0 = (r.dates || []).slice().sort();
    let dates = dates0.slice();
    await modal({
      title: 'แก้ไขรายการ', html: recEditHtml(r), ok: 'บันทึก', alt: 'ลบรายการ',
      onOpen: function (bg, close) {
        const el = function (s) { return $(s, bg); };
        const val = function (s) { return el(s).value.trim(); };
        const okBtn = el('[data-ok]'), delBtn = el('[data-alt]');
        el('.modal').classList.add('re-modal');
        delBtn.classList.add('btn-danger');

        // หน่วยนับตามรหัสงานที่เลือก
        function drawUnit(code, picked) {
          const ch = unitChoices(code).slice();
          if (picked && ch.indexOf(picked) < 0 && (code === r.code || !ch.length)) ch.unshift(picked);
          el('#reUnitBox').innerHTML = unitChoices(code).length
            ? '<select id="reUnit">' + ch.map(function (u) { return '<option' + (u === picked ? ' selected' : '') + '>' + esc(u) + '</option>'; }).join('') + '</select>'
            : '<input type="text" id="reUnit" value="' + esc(picked) + '" autocomplete="off">';
        }
        function hero() {
          const o = el('#reCode').selectedOptions[0], code = o.value;
          el('#reHeroCode').textContent = code;
          el('#reHeroName').textContent = RE.SHORT_NAMES[code] || o.getAttribute('data-name');
          const route = el('#reRouteSel') ? el('#reRouteSel').selectedOptions[0].textContent : 'ทล.' + val('#reRoute');
          el('#reHeroRoute').textContent = route + ' · กม. ' + val('#reKmFrom') + ' – ' + val('#reKmTo');
          const t = COST_FIELDS.reduce(function (s, c) { return s + recNum(val('#re_' + c[0])); }, 0);
          el('#reTotal').textContent = isNaN(t) ? '—' : RE.fmt(round2(t));
        }
        function drawCal() {
          el('#reCal').innerHTML = calendarHtml(mk, dates);
          el('#reDays').textContent = dates.length + ' วัน';
          $$('[data-day]', el('#reCal')).forEach(function (b) {
            b.onclick = function () {
              const d = b.getAttribute('data-day'), i = dates.indexOf(d);
              if (i >= 0) dates.splice(i, 1); else { dates.push(d); dates.sort(); }
              drawCal();
              const again = $('[data-day="' + d + '"]', bg);
              if (again) again.focus();
            };
          });
        }
        drawUnit(r.code, unit0);
        drawCal();
        hero();
        el('.re').addEventListener('input', hero);
        el('.re').addEventListener('change', function (ev) {
          if (ev.target.id === 'reCode') drawUnit(ev.target.value, ev.target.value === r.code ? unit0 : (unitChoices(ev.target.value)[0] || ''));
          const cost = /^re_/.test(ev.target.id) ? recNum(ev.target.value) : NaN;
          if (!isNaN(cost)) ev.target.value = RE.fmt(cost);
          hero();
        });

        // อ่านค่าจากฟอร์ม → { data: เฉพาะฟิลด์ที่เปลี่ยน, unit, warns } · ข้อมูลผิด = โยนข้อความไทย
        function readForm() {
          const data = {}, warns = [];
          const bad = function (msg, sel) { if (sel) el(sel).focus(); throw new Error(msg); };
          const o = el('#reCode').selectedOptions[0];
          if (o.value !== r.code) Object.assign(data, { code: o.value, name: o.getAttribute('data-name'), group: RE.groupOf(o.value) });
          const qty = recNum(val('#reQty'));
          if (val('#reQty') === '' || isNaN(qty)) bad('ปริมาณต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', '#reQty');
          if (qty !== round2(r.qty) && qty !== r.qty) data.qty = qty;
          let route, ctrl;
          if (el('#reRouteSel')) {
            const v = el('#reRouteSel').value;
            if (v !== routeKey(r.route, r.ctrl)) { route = v.split('|')[0]; ctrl = v.split('|')[1]; }
          } else {
            route = val('#reRoute'); ctrl = val('#reCtrl');
            if (!route) bad('กรอกหมายเลขทางหลวง', '#reRoute');
            if (!ctrl) bad('กรอกตอนควบคุม', '#reCtrl');
          }
          if (route !== undefined && route !== r.route) data.route = route;
          if (ctrl !== undefined && ctrl !== r.ctrl) data.ctrl = ctrl;
          [['#reKmFrom', 'kmFrom', 'กม.เริ่มต้น'], ['#reKmTo', 'kmTo', 'กม.สิ้นสุด']].forEach(function (k) {
            const v = val(k[0]);
            if (v === r[k[1]]) return;
            if (!/^\d{1,4}\+\d{3}$/.test(v)) bad(k[2] + 'ต้องอยู่ในรูปแบบ 225+500', k[0]);
            data[k[1]] = v; data[k[1] + 'M'] = RE.kmToM(v);
          });
          if (!dates.length) bad('เลือกวันที่ปฏิบัติงานอย่างน้อย 1 วัน');
          if (dates.join() !== dates0.join()) { data.dates = dates.slice(); data.days = dates.length; }
          const cost = {};
          let costChanged = false;
          COST_FIELDS.forEach(function (c) {
            const n = recNum(val('#re_' + c[0]));
            if (isNaN(n)) bad(c[1] + 'ต้องเป็นตัวเลขตั้งแต่ 0 ขึ้นไป', '#re_' + c[0]);
            cost[c[0]] = round2(n);
            if (cost[c[0]] !== round2(r[c[0]] || 0)) { data[c[0]] = cost[c[0]]; costChanged = true; }
          });
          if (costChanged) data.total = round2(cost.mat + cost.lab + cost.rent + cost.fuel);
          if (val('#reNote') !== (r.note || '')) data.note = val('#reNote');

          const now = Object.assign({}, r, data);
          if (('kmFrom' in data || 'kmTo' in data || 'route' in data) && now.kmFromM != null && now.kmToM != null) {
            if (now.kmFromM > now.kmToM) warns.push('กม.เริ่มต้น (' + now.kmFrom + ') มากกว่า กม.สิ้นสุด (' + now.kmTo + ')');
            try {
              if (window.CNMaster && CNMaster.routes().length) [now.kmFromM, now.kmToM].forEach(function (m) {
                if (!CNMaster.findRoute(now.route, m)) warns.push('กม.' + RE.mToKm(m) + ' อยู่นอกช่วงที่หมวดรับผิดชอบของ ทล.' + now.route);
              });
            } catch (e) { /* ข้ามถ้าฐานกลางยังไม่พร้อม */ }
          }
          return { data: data, unit: val('#reUnit'), warns: warns };
        }

        const busy = function (on) { okBtn.disabled = delBtn.disabled = on; okBtn.textContent = on ? 'กำลังบันทึก…' : 'บันทึก'; };
        okBtn.onclick = async function () {
          el('#reErr').textContent = '';
          let f;
          try { f = readForm(); }
          catch (e) { el('#reErr').textContent = e.message; el('#reErr').scrollIntoView({ block: 'nearest' }); return; }
          const unitChanged = !!f.unit && (f.unit !== unit0 || 'code' in f.data);
          if (!Object.keys(f.data).length && !unitChanged) { close(false); return; }
          if (f.warns.length && !await confirmBox('ตรวจสอบก่อนบันทึก', f.warns.map(function (w) { return '<p>' + esc(w) + '</p>'; }).join(''), 'บันทึก')) return;
          busy(true);
          try {
            const ops = [];
            if (Object.keys(f.data).length) ops.push({ op: 'update', col: 'records', id: id, data: Object.assign(f.data, { editedBy: FBL.user.name, editedAt: FBL.nowIso() }) });
            if (unitChanged) {
              const units = {};
              units[id] = f.unit;
              const recUnits = Object.assign({}, rep().recUnits || {}, units);
              ops.push({ op: 'set', col: 'reports', id: mk, merge: true, data: { recUnits: recUnits, updatedAt: FBL.nowIso(), updatedBy: FBL.user.name } });
            }
            await FBL.commit(ops);
            close(true);
            toast('บันทึกการแก้ไขแล้ว', 'ok');
          } catch (e) {
            console.error(e);
            busy(false);
            el('#reErr').textContent = e.message || String(e);
            el('#reErr').scrollIntoView({ block: 'nearest' });
          }
        };
        delBtn.onclick = async function () { if (await deleteRecord(id)) close(true); };
      }
    });
  }

  function pendingHtml() {
    const rows = S.pending;
    const nErr = rows.filter(function (r) { return r.level === 'error'; }).length;
    const nWarn = rows.filter(function (r) { return r.level === 'warn'; }).length;
    const nUndec = rows.filter(function (r) { return r.level === 'warn' && r.confirmed == null; }).length;
    const ok = rows.filter(canSave).length;
    let h = '<div style="margin-top:16px"><div class="row" style="margin-bottom:10px"><h3>ผลการตรวจสอบ ' + rows.length + ' ไฟล์</h3>' +
      '<span class="pill ok">ผ่าน ' + rows.filter(function (r) { return r.level === 'ok' || r.level === 'info'; }).length + '</span>' +
      (nWarn ? '<span class="pill warn">ต้องตัดสินใจ ' + nWarn + '</span>' : '') + (nErr ? '<span class="pill err">ผิดพลาด (ไม่บันทึก) ' + nErr + '</span>' : '') + '</div>' +
      '<div class="tbl-wrap"><table class="tbl pend">' +
      '<colgroup><col style="width:92px"><col style="width:26%"><col style="width:24%"><col style="width:15%"><col style="width:14%"><col style="width:80px"><col style="width:100px"><col style="width:92px"></colgroup><tr><th>สถานะ</th><th>ไฟล์ / ผลตรวจ</th><th>รหัสงาน</th><th>สายทาง / กม.</th><th>วันที่</th><th class="num">ปริมาณ</th><th class="num">รวม (บาท)</th><th class="c">ใช้ข้อมูล</th></tr>';
    rows.forEach(function (x, i) {
      const r = x.rec;
      const pill = x.level === 'error' ? '<span class="pill err">ผิดพลาด</span>' : x.level === 'warn' ? '<span class="pill warn">ตรวจสอบ</span>' : '<span class="pill ok">ผ่าน</span>';
      h += '<tr class="' + (x.level === 'error' ? 'bad' : x.confirmed === false ? 'skip' : '') + '"><td>' + pill + '</td><td class="small">' + esc(x.file) +
        (x.issues.length ? '<ul class="issues">' + x.issues.map(function (s) { return '<li class="' + s.level + '">' + esc(s.msg) + '</li>'; }).join('') + '</ul>' : '') + '</td>' +
        (r ? '<td><b>' + r.code + '</b><div class="nm" title="' + esc(r.name) + '">' + esc(RE.SHORT_NAMES[r.code] || r.name) + '</div></td><td>ทล.' + esc(r.route) + '<br><span class="small muted"><span class="km">กม. ' + esc(r.kmFrom) + '</span> <span class="km">– ' + esc(r.kmTo) + '</span></span></td><td class="small dt">' + compactDates(r.dates) + '</td><td class="num">' + RE.fmtQty(r.qty) + '</td><td class="num">' + RE.fmt(r.total) + '</td>'
          : '<td colspan="5"></td>') +
        '<td class="c">' + (x.level === 'warn'
          ? '<div class="dec"><button type="button" class="yes' + (x.confirmed === true ? ' on' : '') + '" data-dec="' + i + '" data-v="1" title="ใช้ข้อมูล (ตรวจแล้ว ถูกต้อง)">✓</button>' +
            '<button type="button" class="no' + (x.confirmed === false ? ' on' : '') + '" data-dec="' + i + '" data-v="0" title="ไม่ใช้ข้อมูล (ไม่บันทึกไฟล์นี้)">✕</button></div>'
          : x.level === 'error' ? '<span class="small muted">ข้าม</span>' : '<span class="ok-mark">✓</span>') + '</td></tr>';
    });
    h += '</table></div><div class="row" style="margin-top:12px;justify-content:flex-end;align-items:center">' +
      (nUndec ? '<span class="small" style="color:var(--amber)">ยังไม่ได้ตัดสินใจ ' + nUndec + ' ไฟล์ — กด ✓ ใช้ข้อมูล หรือ ✕ ไม่ใช้ข้อมูล</span>' : '') +
      '<button class="btn" id="pendCancel">ยกเลิก</button><button class="btn btn-primary" id="pendSave"' + (ok && !nUndec ? '' : ' disabled') + '>บันทึก ' + ok + ' รายการ</button></div>' +
      (nErr ? '<p class="small muted" style="text-align:right">ไฟล์ที่ผิดพลาดจะไม่ถูกบันทึก ให้เจ้าหน้าที่แก้ในระบบของแขวงแล้วส่งออกไฟล์ใหม่</p>' : '') + '</div>';
    return h;
  }
  function canSave(x) { return x.level === 'ok' || x.level === 'info' || (x.level === 'warn' && x.confirmed === true); }
  // ย่อรายการวันที่: วันติดกันรวมเป็นช่วง ชื่อเดือนแสดงครั้งเดียว เช่น "(14 วัน) 1, 3–8, 10–15 ส.ค."
  // inline = true → บรรทัดเดียวพร้อมปี พ.ศ. 2 หลัก เช่น "2 วัน : 30-31 ส.ค. 69"
  function compactDates(dates, inline) {
    const ds = dates.slice().sort();
    const parts = [];
    let i = 0;
    while (i < ds.length) {
      const ym = ds[i].slice(0, 7), grp = [];
      while (i < ds.length && ds[i].slice(0, 7) === ym) grp.push(Number(ds[i++].slice(8, 10)));
      const rs = [];
      for (let j = 0; j < grp.length; j++) {
        let k = j;
        while (k + 1 < grp.length && grp[k + 1] === grp[k] + 1) k++;
        rs.push(k > j ? grp[j] + (inline ? '-' : '–') + grp[k] : String(grp[j]));
        j = k;
      }
      parts.push(rs.join(', ') + ' ' + RE.MONTHS_SHORT[Number(ym.slice(5, 7)) - 1] + (inline ? ' ' + String((Number(ym.slice(0, 4)) + (Number(ym.slice(0, 4)) > 2400 ? 0 : 543)) % 100).padStart(2, '0') : ''));
    }
    if (inline) return '<b>' + ds.length + ' วัน</b> : ' + esc(parts.join(' · '));
    return '<span class="dchip">' + ds.length + ' วัน</span><br>' + esc(parts.join(' · '));
  }
  function bindPending(p) {
    $$('[data-dec]', p).forEach(function (b) {
      b.onclick = function () {
        const x = S.pending[Number(b.getAttribute('data-dec'))], v = b.getAttribute('data-v') === '1';
        x.confirmed = x.confirmed === v ? null : v; // กดซ้ำ = ยกเลิกการเลือก
        renderImport();
      };
    });
    $('#pendCancel').onclick = function () { S.pending = null; renderImport(); };
    $('#pendSave').onclick = function () {
      const rows = S.pending.filter(canSave);
      run(async function () {
        await FBL.commit(rows.map(function (x) {
          const d = Object.assign({}, x.rec, { mk: S.mk, importedBy: FBL.user.name, importedAt: FBL.nowIso(),
            confirmedWarnings: x.issues.filter(function (s) { return s.level === 'warn'; }).map(function (s) { return s.msg; }) });
          return { op: 'set', col: 'records', id: RE.recordId(S.mk, x.rec), data: d };
        }));
        S.pending = null;
      }, 'บันทึกแล้ว ' + rows.length + ' รายการ').then(renderAll);
    };
  }

  async function importFiles(files) {
    // ไฟล์ Excel แผนรายปี วางรวมมาในแท็บ ① ได้ — แยกไปนำเข้าแผน
    const xl = files.filter(function (f) { return /\.xlsx$/i.test(f.name); });
    if (xl.length) { await importPlanXlsx(xl[0]); if (files.length === xl.length) return; }
    files = files.filter(function (f) { return /\.csv$/i.test(f.name); });
    if (!files.length) { toast('ไม่พบไฟล์ .csv', 'err'); return; }
    const rows = [], plans = [];
    for (const f of files) {
      let text = '';
      try { text = await RE.decodeFile(f); } catch (e) { rows.push({ file: f.name, rec: null, issues: [{ level: 'error', msg: e.message }] }); continue; }
      if (RE.detectCsv(text) === 'plan') { plans.push({ file: f, text: text }); continue; }
      try { rows.push({ file: f.name, rec: RE.parseExport(text, f.name), issues: [] }); }
      catch (e) { rows.push({ file: f.name, rec: null, issues: [{ level: 'error', msg: e.message }] }); }
    }
    const batch = rows.filter(function (r) { return r.rec; }).map(function (r) { return r.rec; });
    rows.forEach(function (r) {
      if (r.rec) r.issues = RE.validate(r.rec, { mk: S.mk, existing: S.records, batch: batch, unitPrices: (planOf(RE.fyOf(S.mk)) || {}).unitPrices,
        unitOf: function (x) { return unitOfRec(x.__id ? x : { __id: RE.recordId(S.mk, x), code: x.code }); } });
      r.level = r.issues.some(function (s) { return s.level === 'error'; }) ? 'error' : r.issues.some(function (s) { return s.level === 'warn'; }) ? 'warn' : r.issues.length ? 'info' : 'ok';
    });
    rows.sort(function (a, b) { const o = { error: 0, warn: 1, info: 2, ok: 3 }; return o[a.level] - o[b.level]; });
    if (rows.length) S.pending = rows;
    renderImport();
    // ไฟล์รายงานแผน-ผล (report01.csv): แยกให้อัตโนมัติ แล้วเปิดหน้าต่างยืนยันต่อจากรายการผลงาน
    if (plans.length) {
      if (!FBL.isPrivileged()) toast('พบไฟล์รายงานแผน-ผล (' + plans[0].file.name + ') — นำเข้าได้เฉพาะเจ้าของระบบ/ผู้ดูแลระบบ', 'err', 7000);
      else {
        if (plans.length > 1) toast('พบรายงานแผน-ผล ' + plans.length + ' ไฟล์ — ใช้ไฟล์แรก (' + plans[0].file.name + ')', 'err', 6000);
        await importPlanReport(plans[0].file, plans[0].text);
      }
    }
  }

  /* ======================================================================
     รูปภาพ (ใช้ร่วมทุกหน้า)
     ====================================================================== */
  let photoBusy = false;
  async function addPhotos(files, slot, opts) {
    opts = opts || {};
    files = files.filter(function (f) { return /^image\//.test(f.type) || /\.(jpe?g|png|webp|heic)$/i.test(f.name); });
    if (!files.length) { toast('ไม่พบไฟล์รูปภาพ', 'err'); return; }
    if (photoBusy) { toast('กำลังประมวลผลรูปชุดก่อนอยู่ รอสักครู่', 'err'); return; }
    const existing = photosOf(slot);
    if (opts.single) files = files.slice(0, 1);
    else if (existing.length + files.length > RE.MAX_PHOTOS) {
      toast('สไลด์หนึ่งใส่ได้สูงสุด ' + RE.MAX_PHOTOS + ' รูป — ใช้ ' + Math.max(0, RE.MAX_PHOTOS - existing.length) + ' รูปแรก', 'err');
      files = files.slice(0, Math.max(0, RE.MAX_PHOTOS - existing.length));
      if (!files.length) return;
    }
    photoBusy = true;
    const t = toast('กำลังเตรียมรูป…', '', 600000);
    try {
      const done = [];
      for (let i = 0; i < files.length; i++) {
        t.textContent = 'กำลังย่อรูปและหาจุดสำคัญ ' + (i + 1) + '/' + files.length + ' …';
        const r = await RE.processPhoto(files[i]);
        done.push({ file: files[i], r: r });
      }
      done.sort(function (a, b) { return String(a.r.takenAt).localeCompare(String(b.r.takenAt)); });
      let order = existing.reduce(function (m, p) { return Math.max(m, p.order || 0); }, 0);
      for (let i = 0; i < done.length; i++) {
        t.textContent = 'กำลังบันทึกรูป ' + (i + 1) + '/' + done.length + ' …';
        const r = done[i].r, id = FBL.randomId(20);
        await FBL.savePhoto(id, {
          mk: S.mk, slot: slot, order: ++order, thumb: r.thumb, w: r.w, h: r.h, fx: r.focus.x, fy: r.focus.y,
          takenAt: r.takenAt, flags: r.quality.flags, name: done[i].file.name, size: r.size, by: FBL.user.name, at: FBL.nowIso()
        }, r.bytes);
      }
      if (opts.single && existing.length) await FBL.setDeleted('photos', existing.map(function (p) { return p.__id; }), true);   // รูปเดิมเข้าถังขยะ (เจ้าของ/ผู้ดูแลลบจริงทีหลัง)
      const flagged = done.filter(function (d) { return d.r.quality.flags.length; });
      toast('เพิ่มรูปแล้ว ' + done.length + ' รูป' + (flagged.length ? ' — มี ' + flagged.length + ' รูปที่อาจมืด/เบลอ ลองตรวจดู' : ''), flagged.length ? '' : 'ok', 5000);
    } catch (e) { console.error(e); toast(e.message || String(e), 'err'); }
    finally { t.remove(); photoBusy = false; }
  }

  function thumbsHtml(slot) {
    const ph = photosOf(slot);
    return '<div class="thumbs">' + ph.map(function (p, i) {
      return '<div class="thumb"><div class="im" data-focus="' + p.__id + '" style="background-image:url(' + p.thumb + ')" title="คลิกบนรูปเพื่อเลือกจุดที่ต้องการให้อยู่กลางกรอบ">' +
        '<span class="no">' + (i + 1) + '</span><span class="fp" style="left:' + (p.fx * 100) + '%;top:' + (p.fy * 100) + '%"></span></div>' +
        '<div class="flags">' + esc((p.flags || []).join(' · ')) + '</div>' +
        '<div class="bar"><button class="btn btn-icon" data-mv="-1" data-id="' + p.__id + '" data-slot="' + esc(slot) + '"' + (i ? '' : ' disabled') + ' title="เลื่อนไปก่อน">◀</button>' +
        '<span class="muted">' + esc(p.takenAt ? RE.thDate(p.takenAt.slice(0, 10).replace(/^(\d{4})/, function (y) { return String(Number(y) + 543); })) : '') + '</span>' +
        '<button class="btn btn-icon" data-mv="1" data-id="' + p.__id + '" data-slot="' + esc(slot) + '"' + (i < ph.length - 1 ? '' : ' disabled') + ' title="เลื่อนไปหลัง">▶</button>' +
        '<button class="btn btn-icon' + (Number(p.z) > 1.001 ? ' on' : '') + '" data-crop="' + p.__id + '" title="ครอบตัดรูป" aria-label="ครอบตัดรูป">' + CROP_ICON + '</button>' +
        '<button class="btn btn-icon btn-danger" data-rm="' + p.__id + '" title="ลบรูป">✕</button></div></div>';
    }).join('') + '</div>';
  }
  function bindThumbs(root) {
    $$('.im[data-focus]', root).forEach(function (el) {
      el.onclick = function (ev) {
        const r = el.getBoundingClientRect();
        const fx = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width)), fy = Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
        run(function () { return FBL.set('photos', el.getAttribute('data-focus'), { fx: fx, fy: fy }, true); });
      };
    });
    $$('[data-mv]', root).forEach(function (b) {
      b.onclick = function () {
        const ph = photosOf(b.getAttribute('data-slot'));
        const i = ph.findIndex(function (p) { return p.__id === b.getAttribute('data-id'); });
        const j = i + Number(b.getAttribute('data-mv'));
        if (j < 0 || j >= ph.length) return;
        const ops = ph.map(function (p, k) { return { op: 'set', col: 'photos', id: p.__id, data: { order: k === i ? j + 1 : k === j ? i + 1 : k + 1 }, merge: true }; });
        run(function () { return FBL.commit(ops); });
      };
    });
    $$('[data-crop]', root).forEach(function (b) {
      b.onclick = function () { openCropper(b.getAttribute('data-crop')); };
    });
    $$('[data-rm]', root).forEach(function (b) {
      b.onclick = async function () {
        if (await confirmBox('ลบรูปนี้?', '<p>ลบออกจากรายงาน (ย้ายไปถังขยะ — เจ้าของ/ผู้ดูแลตรวจก่อนลบจริง · รูปต้นฉบับในเครื่องเจ้าหน้าที่ไม่ได้รับผลกระทบ)</p>', 'ลบรูป', true))
          run(function () { return FBL.setDeleted('photos', [b.getAttribute('data-rm')], true); });
      };
    });
  }
  /* ---------- ครอบตัดรูป (แบบ PowerPoint: ลากกรอบเลื่อน · ลากมุมย่อ/ขยาย · แถบซูม) ----------
     กรอบล็อกสัดส่วนตามช่องรูปในสไลด์ · เก็บเป็น fx/fy (จุดกึ่งกลางกรอบ) + z (ซูม) ในข้อมูลรูปเดิม
     ใช้กับตัวอย่างสไลด์และไฟล์ PowerPoint ผ่าน RE.cropRect อยู่แล้ว (ไม่ตัดรูปต้นฉบับ แก้ใหม่ได้เสมอ) */
  const CROP_ICON = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M8 5v10a1 1 0 0 0 1 1h10"/><path d="M5 8h10a1 1 0 0 1 1 1v10"/></svg>';
  // สัดส่วนช่องรูป (กว้าง/สูง) จากตัวอย่างสไลด์ที่แสดงอยู่ · หาไม่เจอ = 4:3
  function photoCellAspect(id) {
    const els = $$('.slide .el-photo[data-photo="' + id + '"]');
    for (let i = 0; i < els.length; i++) {
      const r = els[i].getBoundingClientRect();
      if (r.width > 4 && r.height > 4) return r.width / r.height;
    }
    return 4 / 3;
  }
  function openCropper(id) {
    const p = S.photos.find(function (x) { return x.__id === id; });
    if (!p || !p.w || !p.h) { toast('ไม่พบข้อมูลขนาดรูป', 'err'); return; }
    const ar = photoCellAspect(id), pw = p.w, ph = p.h;
    const base = RE.cropRect(pw, ph, ar, 0.5, 0.5, 0, 1);   // กรอบใหญ่สุด (ซูม 1 = เต็มช่องพอดี)
    const st = { z: Math.min(Math.max(Number(p.z) || 1, 1), RE.ZOOM_MAX), cx: p.fx == null ? 0.5 : p.fx, cy: p.fy == null ? 0.5 : p.fy };
    const html = '<div class="crop-stage" style="background-image:url(' + p.thumb + ')"><div class="crop-box">' +
      '<i data-h="tl"></i><i data-h="tr"></i><i data-h="bl"></i><i data-h="br"></i></div></div>' +
      '<div class="crop-tools"><span class="small muted">ซูม</span><input type="range" min="1" max="' + RE.ZOOM_MAX + '" step="0.01" data-cz>' +
      '<button type="button" class="btn btn-sm" data-creset>เต็มรูป</button></div>';
    modal({ title: 'ครอบตัดรูป', html: html, ok: 'บันทึก', cancel: 'ยกเลิก', wide: true,
      read: function () { return true; },
      onOpen: function (bg) {
        const stage = $('.crop-stage', bg), box = $('.crop-box', bg), zr = $('[data-cz]', bg);
        // ขนาดพื้นที่แสดงรูปทั้งรูป: กว้างเต็มหน้าต่าง แต่สูงไม่เกิน 60% ของจอ (คงสัดส่วนรูป)
        stage.style.aspectRatio = pw + ' / ' + ph;
        stage.style.width = 'min(100%, calc(60vh * ' + (pw / ph).toFixed(4) + '))';
        const cur = function () { return RE.cropRect(pw, ph, ar, st.cx, st.cy, 0, st.z); };
        const draw = function () {
          const c = cur();
          st.cx = c.sx + c.sw / 2; st.cy = c.sy + c.sh / 2;   // จุดกึ่งกลางหลังดันกรอบให้อยู่ในรูป
          box.style.left = c.sx * 100 + '%'; box.style.top = c.sy * 100 + '%';
          box.style.width = c.sw * 100 + '%'; box.style.height = c.sh * 100 + '%';
          zr.value = st.z;
        };
        draw();
        zr.oninput = function () { st.z = Number(zr.value); draw(); };
        $('[data-creset]', bg).onclick = function () { st.z = 1; st.cx = 0.5; st.cy = 0.5; draw(); };
        stage.addEventListener('wheel', function (ev) {
          ev.preventDefault();
          st.z = Math.min(RE.ZOOM_MAX, Math.max(1, st.z * (ev.deltaY < 0 ? 1.08 : 1 / 1.08)));
          draw();
        }, { passive: false });
        let drag = null;
        const pt = function (ev) { const r = stage.getBoundingClientRect(); return { x: (ev.clientX - r.left) / r.width, y: (ev.clientY - r.top) / r.height }; };
        stage.addEventListener('pointerdown', function (ev) {
          const h = ev.target.getAttribute && ev.target.getAttribute('data-h');
          const c = cur(), q = pt(ev);
          if (h) {
            // จุดยึด = มุมตรงข้ามกับมุมที่ลาก
            drag = { mode: 'size', h: h, ax: h[1] === 'l' ? c.sx + c.sw : c.sx, ay: h[0] === 't' ? c.sy + c.sh : c.sy };
          } else if (q.x >= c.sx && q.x <= c.sx + c.sw && q.y >= c.sy && q.y <= c.sy + c.sh) {
            drag = { mode: 'move', q: q, cx: st.cx, cy: st.cy };
          } else {
            st.cx = q.x; st.cy = q.y; draw();   // คลิกนอกกรอบ = ย้ายกรอบไปตรงนั้น
            drag = { mode: 'move', q: q, cx: st.cx, cy: st.cy };
          }
          stage.setPointerCapture(ev.pointerId);
          ev.preventDefault();
        });
        stage.addEventListener('pointermove', function (ev) {
          if (!drag) return;
          const q = pt(ev);
          if (drag.mode === 'move') {
            st.cx = drag.cx + (q.x - drag.q.x); st.cy = drag.cy + (q.y - drag.q.y);
          } else {
            const k = base.sh / base.sw;                  // สัดส่วนสูง/กว้างของกรอบ (เป็นสัดส่วนของรูป)
            const left = drag.h[1] === 'l', top = drag.h[0] === 't';
            let w = Math.max(left ? drag.ax - q.x : q.x - drag.ax, (top ? drag.ay - q.y : q.y - drag.ay) / k);
            w = Math.min(w, left ? drag.ax : 1 - drag.ax, (top ? drag.ay : 1 - drag.ay) / k);   // ไม่เกินขอบรูป
            w = Math.min(base.sw, Math.max(base.sw / RE.ZOOM_MAX, w));
            st.z = base.sw / w;
            st.cx = left ? drag.ax - w / 2 : drag.ax + w / 2;
            st.cy = top ? drag.ay - w * k / 2 : drag.ay + w * k / 2;
          }
          draw();
        });
        const end = function () { drag = null; };
        stage.addEventListener('pointerup', end);
        stage.addEventListener('pointercancel', end);
      }
    }).then(function (ok) {
      if (!ok) return;
      const z = Math.round(st.z * 1000) / 1000;
      run(function () { return FBL.set('photos', id, { fx: st.cx, fy: st.cy, z: z > 1.001 ? z : 1 }, true); }, 'บันทึกการครอบตัดแล้ว');
    });
  }

  // หน้าต่างจัดการรูปของสไลด์ (เพิ่ม/ลบ/เรียง/จุดกึ่งกลาง/แบบจัดวาง รวมที่เดียว) — วาดใหม่เองเมื่อข้อมูลรูปหรือรายงานเปลี่ยน
  // ไอคอน photo-edit (Tabler, outline) ฝังเป็น SVG เพื่อไม่ต้องพึ่งไฟล์ฟอนต์ภายนอก
  const PHOTO_EDIT_ICON = '<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
    '<path d="M15 8h.01"/><path d="M11 20h-4a3 3 0 0 1-3-3v-10a3 3 0 0 1 3-3h10a3 3 0 0 1 3 3v4"/><path d="M4 15l4-4c.928-.893 2.072-.893 3 0l3 3"/>' +
    '<path d="M14 14l1-1c.31-.298.644-.497.987-.596"/><path d="M18.42 15.61a2.1 2.1 0 0 1 2.97 2.97l-3.39 3.42h-3v-3l3.42-3.39z"/></svg>';
  let photoMgr = null;   // { slot, lay: () => layout, bg }
  function photoMgrHtml() {
    const slot = photoMgr.slot, n = photosOf(slot).length;
    if (slot === 'cover') return '<div class="drop small" data-pdrop="cover"><b>เปลี่ยนรูปปก</b> — ลากรูปมาวาง หรือคลิกเลือก (ใช้รูปแนวนอน)</div>' + thumbsHtml(slot);
    if (slot === 'end') return '<div class="drop small" data-pdrop="end"><b>เปลี่ยนรูปหน้าปิดท้าย</b> — ลากรูปมาวาง หรือคลิกเลือก (ใช้รูปแนวนอน)<br><span class="muted">ลบรูป = กลับไปใช้รูปเดิมของระบบ</span></div>' + thumbsHtml(slot);
    if (slot === 'planbanner') return '<div class="drop small" data-pdrop="planbanner"><b>เปลี่ยนรูปแบนเนอร์</b> — ลากรูปมาวาง หรือคลิกเลือก (ใช้รูปแนวนอนยาว)<br><span class="muted">คลิกบนรูปเพื่อเลือกจุดที่ต้องการให้อยู่กลางกรอบ · ลบรูป = กลับไปใช้รูปเดิมของระบบ</span></div>' + thumbsHtml(slot);
    return '<div class="drop small" data-pdrop="' + esc(slot) + '"><b>+ เพิ่มรูป</b> ลากมาวาง หรือคลิกเลือก<br><span class="muted">ตอนนี้ ' + n + '/' + RE.MAX_PHOTOS + ' รูป · แนะนำ 4 รูป</span></div>' +
      thumbsHtml(slot) + layoutSelectHtml(slot, n, photoMgr.lay());
  }
  function bindPhotoMgr(root) {
    bindThumbs(root);
    bindLayoutSelects(root);
    $$('[data-pdrop]', root).forEach(function (d) {
      const s = d.getAttribute('data-pdrop');
      if (s === 'cover' || s === 'end' || s === 'planbanner') bindDrop(d, 'image/*', false, function (files) { addPhotos(files, s, { single: true }); });
      else bindDrop(d, 'image/*', true, function (files) { addPhotos(files, s); });
    });
  }
  function openPhotoMgr(slot, title, lay) {
    photoMgr = { slot: slot, lay: lay, bg: null };
    const mine = photoMgr;
    modal({ title: title, ok: false, cancel: 'ปิด', wide: true, html: '<div id="pmBody">' + photoMgrHtml() + '</div>',
      onOpen: function (bg) { mine.bg = bg; bindPhotoMgr($('#pmBody', bg)); } })
      .then(function () { if (photoMgr === mine) photoMgr = null; });
  }
  function refreshPhotoMgr() {
    if (!photoMgr || !photoMgr.bg) return;
    if (!document.body.contains(photoMgr.bg)) { photoMgr = null; return; }
    const body = $('#pmBody', photoMgr.bg);
    body.innerHTML = photoMgrHtml();
    bindPhotoMgr(body);
  }
  function layoutSelectHtml(slot, n, lay) {
    if (n < 2) return '';
    const cur = validChoice((rep().layouts || {})[slot], n);
    return '<label class="f" style="margin-top:6px">แบบจัดวางรูป</label><select data-layout="' + esc(slot) + '">' +
      '<option value="">อัตโนมัติ (แนะนำ) — ' + esc(cur == null ? lay.name : RE.templates(n)[lay.index] ? '' : '') + (cur == null ? '' : 'ตอนนี้เลือกเอง') + '</option>' +
      RE.templates(n).map(function (t, i) { return '<option value="' + i + '"' + (cur === i ? ' selected' : '') + '>' + esc(t.name) + '</option>'; }).join('') + '</select>';
  }
  function bindLayoutSelects(root) {
    $$('[data-layout]', root).forEach(function (s) {
      s.onchange = function () {
        const layouts = Object.assign({}, rep().layouts || {});
        layouts[s.getAttribute('data-layout')] = s.value === '' ? null : Number(s.value);
        run(function () { return saveReport({ layouts: layouts }); });
      };
    });
  }

  /* ======================================================================
     ② รายรหัสงาน & รูป
     ====================================================================== */
  function workSpec(a) {
    const slot = 'work:' + a.code;
    const ph = photosOf(slot).map(photoSpec);
    return RE.slideWork(a, a.merged ? '' : unitOf(a.code), ph, validChoice((rep().layouts || {})[slot], ph.length));
  }
  // ช่องหน่วยนับ: มีหลายหน่วยในฐานข้อมูลกลาง = เลือกจากรายการ · หน่วยเดียว = แสดงอย่างเดียว
  // อ่านฐานข้อมูลกลางไม่ได้ / ไม่มีรหัสนี้ = พิมพ์เองได้ (สำรอง)
  function unitFieldHtml(code) {
    const ch = unitChoices(code), cur = unitOf(code);
    if (ch.length > 1) return '<select data-unit="' + code + '">' + ch.map(function (u) { return '<option' + (u === cur ? ' selected' : '') + '>' + esc(u) + '</option>'; }).join('') + '</select>';
    if (ch.length === 1) return '<input type="text" value="' + esc(cur) + '" readonly title="หน่วยนับจากฐานข้อมูลกลาง (รหัสงานนี้มีหน่วยเดียว)">';
    return '<input type="text" list="unitList" data-unit="' + code + '" value="' + esc(cur) + '">';
  }
  function unitNoteHtml(code) {
    const ch = unitChoices(code);
    if (ch.length > 1) return '<p class="small muted" style="margin:4px 0 0">รหัสงานนี้มี ' + ch.length + ' หน่วย (' + ch.map(esc).join(' / ') + ')</p>';
    if (ch.length === 1) return '';
    let hubReady = false;
    try { hubReady = !!(window.CNMaster && CNMaster.workCodes && CNMaster.workCodes().length); } catch (e) { /* ข้าม */ }
    return '<p class="small" style="margin:4px 0 0;color:#b45309">' + (hubReady ? 'ไม่พบรหัสงาน ' + code + ' (หรือยังไม่ได้กำหนดหน่วยนับ) ในฐานข้อมูลกลาง — พิมพ์หน่วยเองชั่วคราว' : 'ยังเชื่อมต่อฐานข้อมูลกลางไม่ได้ — ใช้หน่วยนับสำรอง') + '</p>';
  }
  // หน่วยนับแยกตามไฟล์: 1 รหัสงานมีหลายหน่วย = เลือกจากรายการ · หน่วยเดียว = แสดงอย่างเดียว · ไม่มีในฐานข้อมูลกลาง = พิมพ์เอง
  function recUnitFieldHtml(r) {
    const ch = unitChoices(r.code), cur = unitOfRec(r), id = esc(r.__id);
    if (ch.length > 1) {
      const opts = ch.indexOf(cur) >= 0 ? ch : ch.concat([cur]);
      return '<select data-recunit="' + id + '">' + opts.map(function (u) { return '<option' + (u === cur ? ' selected' : '') + '>' + esc(u) + '</option>'; }).join('') + '</select>';
    }
    if (ch.length === 1) return '<input type="text" value="' + esc(cur) + '" readonly>';
    return '<input type="text" list="unitList" data-recunit="' + id + '" value="' + esc(cur) + '">';
  }
  // หน่วยนับ 2 ระดับ: ช่องด้านบน (rep().units) = หน่วยของทุกไฟล์ในรหัสนั้น · รายไฟล์ (rep().recUnits) = ข้อยกเว้นเฉพาะไฟล์
  // เปลี่ยนช่องด้านบน = ล้างข้อยกเว้นรายไฟล์ของรหัสนั้น (ให้ทุกไฟล์ใช้หน่วยเดียวกัน)
  // รายไฟล์แสดงเมื่อกด "แยกหน่วยรายไฟล์" หรือเมื่อมีไฟล์ที่หน่วยต่างกันอยู่แล้ว (ซ่อนไม่ได้ ไม่งั้นมองไม่เห็นว่าต่างกัน)
  const splitOpen = {};   // รหัสงาน → true/false ที่ผู้ใช้กดเอง (ไม่เคยกด = ตัดสินอัตโนมัติ)
  function recUnitsHtml(a) {
    const recs = a.records || [];
    if (recs.length < 2) return '';                                                      // ไฟล์เดียว = ช่องด้านบนพอ
    if (!recs.some(function (r) { return unitChoices(r.code).length !== 1; })) return '';   // ทุกรหัสมีหน่วยเดียว = ไม่มีอะไรให้เลือก
    const mixed = !a.sameUnit;
    const open = mixed || splitOpen[a.code] === true;
    const code = esc(a.code);
    let h = '<div class="ru">';
    if (!open) {
      return h + '<button type="button" class="ru-toggle" data-split="' + code + '">▸ แยกหน่วยรายไฟล์ <span class="muted">(' + a.days + ' วัน · ' + recs.length + ' ไฟล์)</span></button></div>';
    }
    h += '<div class="ru-head"><b>แยกหน่วยรายไฟล์</b>' +
      (mixed ? ' <span class="pill info">มี ' + a.qtyParts.length + ' หน่วยในเดือนนี้</span>' : '') +
      '<span class="sp"></span>' + (mixed ? '' : '<button type="button" class="ru-toggle" data-split="' + code + '">ย่อ ▴</button>') + '</div>';
    if (mixed) h += '<p class="small muted" style="margin:0 0 6px">อยากให้ทุกไฟล์ใช้หน่วยเดียวกัน ให้เลือกที่ช่อง "หน่วยนับ" ด้านบน</p>';
    h += '<div class="ru-list">';
    recs.forEach(function (r) {
      h += '<div class="ru-row" title="' + esc(r.file) + '">' +
        '<div class="ru-date">' + (a.merged ? '<span class="ru-code">' + esc(r.code) + '</span>' : '') + compactDates(r.dates, true) + '</div>' +
        '<div class="ru-qty">' + RE.fmtQty(r.qty) + '</div><div class="ru-sel">' + recUnitFieldHtml(r) + '</div>' +
        '<div class="ru-route">ทล.' + esc(r.route) + ' กม. ' + esc(r.kmFrom) + '–' + esc(r.kmTo) + '</div></div>';
    });
    return h + '</div></div>';
  }
  // เทียบ Unit Cost กับราคาต่อหน่วยของแขวง แยกตามรหัสงาน + หน่วย (สไลด์รวมกลุ่มงาน ราคาแขวงของแต่ละรหัสไม่เท่ากัน)
  function unitCostRows(a) {
    const by = {}, keys = [];
    (a.records || []).forEach(function (r) {
      const u = unitOfRec(r), k = r.code + '|' + u;
      if (!by[k]) { by[k] = { code: r.code, unit: u, qty: 0, total: 0 }; keys.push(k); }
      by[k].qty += r.qty; by[k].total += r.total;
    });
    const prices = (planOf(RE.fyOf(S.mk)) || {}).unitPrices;
    const r2 = function (v) { return Math.round(v * 100) / 100; };
    return keys.sort().map(function (k) {
      const x = by[k];
      x.actual = x.qty > 0 ? r2(x.total / x.qty) : 0;
      x.price = r2(RE.unitPrice(prices, x.code, x.unit));
      x.diff = x.actual && x.price ? r2(x.actual - x.price) : null;   // null = เทียบไม่ได้
      return x;
    });
  }
  function unitCostHtml(a, row) {
    let diff;
    if (row.diff === null) diff = '<div class="uc-diff none">' + (row.price ? 'ไม่มีปริมาณงาน เทียบไม่ได้' : 'ยังไม่มีราคาแขวง') + '</div>';
    else if (row.diff === 0) diff = '<div class="uc-diff same"><span>เท่ากับราคาแขวง</span></div>';
    else {
      const up = row.diff > 0, sign = up ? '+' : '−';
      diff = '<div class="uc-diff ' + (up ? 'up' : 'down') + '"><span>' + (up ? '▲ สูงกว่าแขวง' : '▼ ต่ำกว่าแขวง') + '</span>' +
        '<b>' + sign + RE.fmt(Math.abs(row.diff)) + '</b><b>(' + sign + (Math.abs(row.diff) / row.price * 100).toFixed(1) + '%)</b></div>';
    }
    // แท่งยาวสุด = ค่าที่มากกว่าระหว่างหมวดกับแขวง · ไม่มีราคาแขวง = ไม่มีอะไรให้เทียบ จึงไม่วาดแท่ง
    const max = Math.max(row.actual, row.price);
    const bar = function (cls, label, v) {
      return '<div class="uc-bar ' + cls + '"><div><span>' + label + '</span><b>' + (v ? RE.fmt(v) : '-') + '</b></div>' +
        (row.price ? '<div class="uc-track"><em style="width:' + (v > 0 ? (v / max * 100).toFixed(1) : 0) + '%"></em></div>' : '') + '</div>';
    };
    return '<div class="uc"><div class="uc-head">' + (a.merged ? '<span class="ru-code">' + esc(row.code) + '</span>' : '') +
      '<b>เทียบ Unit Cost</b><span>บาท/' + esc(row.unit) + '</span></div>' +
      bar('uc-act', 'หมวด', row.actual) + (row.price ? bar('uc-dist', 'แขวง', row.price) : '') + diff + '</div>';
  }
  // รายละเอียดค่าใช้จ่ายของสไลด์: รวมรายการย่อยจากทุกไฟล์ (ราคา/อัตราต่างกัน = แยกบรรทัด) · แรงงานไม่แสดงชื่อ แสดงเป็นจำนวนคน
  function costDetailData(a) {
    const groups = [['mat', 'วัสดุ'], ['lab', 'แรงงาน'], ['rent', 'เครื่องจักร'], ['fuel', 'น้ำมันเชื้อเพลิง']];
    const by = { mat: {}, lab: {}, rent: {}, fuel: {} };
    const add = function (cat, key, name, unit, price, qty, amount, person) {
      if (!qty && !amount) return;
      const x = by[cat][key] = by[cat][key] || { name: name, unit: unit, price: price, qty: 0, amount: 0, people: {} };
      x.qty += qty || 0; x.amount += amount || 0;
      if (person) x.people[person] = true;
    };
    (a.records || []).forEach(function (r) {
      (r.materials || []).forEach(function (m) {
        const name = m.name + (m.spec ? ' ' + m.spec : '');
        add('mat', [name, m.unit, m.price].join('|'), name, m.unit || '', m.price, m.qty, m.amount);
      });
      (r.labor || []).forEach(function (l) { add('lab', String(l.rate), '', 'ชม.', l.rate, l.hours, l.amount, l.name); });
      (r.machines || []).forEach(function (m) {
        if (m.rent) add('rent', m.no + '|' + m.rate, 'หมายเลข ' + m.no, 'ชม.', m.rate, m.hours, m.rent);
        add('fuel', m.fuelType + '|' + m.fuelPrice, m.fuelType || 'น้ำมัน', 'ลิตร', m.fuelPrice, m.fuelQty, m.fuelAmount);
      });
    });
    return groups.map(function (g) {
      const items = Object.keys(by[g[0]]).map(function (k) {
        const x = by[g[0]][k];
        if (g[0] === 'lab') x.name = 'คนงาน ' + Object.keys(x.people).length + ' คน';
        x.amount = round2(x.amount);
        return x;
      }).sort(function (x, y) { return y.amount - x.amount; });
      const sum = round2(items.reduce(function (s, x) { return s + x.amount; }, 0));
      const total = a[g[0]] || 0;
      return { cat: g[0], label: g[1], total: total, items: items, sum: sum, mismatch: items.length > 0 && Math.abs(sum - total) > 1 };
    });
  }
  const costOpen = {};   // 'รหัสงาน|หมวด' → true/false ที่ผู้ใช้กดเอง (ไม่เคยกด = ย่อ)
  function costIsOpen(code, cat) { return costOpen[code + '|' + cat] === true; }
  // แรงงานเฉลี่ยต่อวัน: หารด้วยวันทำงานของสไลด์ (ค่าเดียวกับ "วันทำงาน" บนแผง) · จำนวนคน = ชั่วโมงรวม ÷ 8 ÷ วัน
  function laborPerDay(a, c) {
    if (!(a.days > 0) || !c.total) return '';
    const hours = c.items.reduce(function (s, x) { return s + x.qty; }, 0);
    const one = function (v) { return RE.fmtQty(Math.round(v * 10) / 10); };
    return 'เฉลี่ยต่อวัน ' + (hours ? one(hours / 8 / a.days) + ' คน · ' : '') + RE.fmt(c.total / a.days) + ' บาท';
  }
  function costDetailHtml(a) {
    const cats = costDetailData(a), code = esc(a.code);
    const allOpen = cats.filter(function (c) { return c.items.length; }).every(function (c) { return costIsOpen(a.code, c.cat); });
    let h = '<div class="cd" data-cd="' + code + '"><div class="cd-head"><b>รายละเอียดค่าใช้จ่าย</b>' +
      (cats.some(function (c) { return c.items.length; }) ? '<button type="button" class="cd-all">' + (allOpen ? 'ย่อทั้งหมด' : 'เปิดทั้งหมด') + '</button>' : '') + '</div>';
    cats.forEach(function (c) {
      const pct = a.total > 0 && c.total > 0 ? '<small>' + Math.round(c.total / a.total * 100) + '%</small>' : '';
      const avg = c.cat === 'lab' ? laborPerDay(a, c) : '';
      const head = '<b>' + c.label + '</b>' + pct + '<span class="cd-amt">' + (c.total ? RE.fmt(c.total) : '–') + '</span>';
      if (!c.items.length) {
        h += '<div class="cd-row cd-none"><div class="cd-sum">' + head + '</div>' + (c.total ? '<div class="cd-warn">ไฟล์ไม่มีรายการย่อย</div>' : '') + '</div>';
        return;
      }
      h += '<details class="cd-row" data-cat="' + c.cat + '"' + (costIsOpen(a.code, c.cat) ? ' open' : '') + '><summary class="cd-sum">' + head + '</summary>' +
        (avg ? '<div class="cd-avg">' + avg + '</div>' : '') +
        c.items.map(function (x) {
          return '<div class="cd-item"><div>' + esc(x.name) + '<small>' + RE.fmtQty(x.qty) + ' ' + esc(x.unit) + ' × ' + RE.fmt(x.price) + '</small></div><span>' + RE.fmt(x.amount) + '</span></div>';
        }).join('') +
        (c.mismatch ? '<div class="cd-warn">รายการย่อยรวม ' + RE.fmt(c.sum) + ' ไม่ตรงกับยอดค่าใช้จ่าย</div>' : '') + '</details>';
    });
    return h + '</div>';
  }
  function bindCostDetail(p) {
    $$('[data-cd]', p).forEach(function (box) {
      const code = box.getAttribute('data-cd'), btn = $('.cd-all', box), rows = $$('details[data-cat]', box);
      const label = function () { if (btn) btn.textContent = rows.every(function (d) { return d.open; }) ? 'ย่อทั้งหมด' : 'เปิดทั้งหมด'; };
      rows.forEach(function (d) {
        d.ontoggle = function () { costOpen[code + '|' + d.getAttribute('data-cat')] = d.open; label(); };
      });
      if (btn) btn.onclick = function () {
        const open = !rows.every(function (d) { return d.open; });
        rows.forEach(function (d) { d.open = open; costOpen[code + '|' + d.getAttribute('data-cat')] = open; });
        label();
      };
    });
  }
  function workSummaryHtml(a) {
    const qty = a.qtyParts.map(function (q) { return '<div><b>' + RE.fmtQty(q.qty) + '</b> <i>' + esc(q.unit) + '</i></div>'; }).join('');
    // สไลด์รวมหน่วยเดียว: บนสไลด์มี Unit Cost รวมทั้งกลุ่ม จึงแสดงไว้เหนือการ์ดเทียบรายรหัสด้วย
    const whole = a.merged && a.sameUnit && a.unitCost
      ? '<div class="uc-whole"><span>Unit Cost รวมทั้งสไลด์</span><span><b>' + RE.fmt(a.unitCost) + '</b> บาท/' + esc(a.qtyParts[0].unit) + '</span></div>' : '';
    return '<div class="wsum"><div class="whero">' +
      '<div class="wh wh-qty"><span>ปริมาณรวม</span><div>' + qty + '</div></div>' +
      '<div class="wh wh-cost"><span>ค่าใช้จ่ายรวม</span><div><div><b>' + RE.fmt(a.total) + '</b> <i>บาท</i></div></div></div></div>' +
      costDetailHtml(a) + whole + unitCostRows(a).map(function (row) { return unitCostHtml(a, row); }).join('') +
      '<div class="wchips"><span><b>' + a.count + '</b> ไฟล์</span><span><b>' + a.days + '</b> วันทำงาน</span>' +
      '<span><b>' + a.lines.length + '</b> ' + (a.merged ? 'รายการสายทาง' : 'สายทาง') + '</span></div></div>';
  }
  function renderWork() {
    const p = $('[data-panel="work"]');
    const aggs = aggr(monthRecords());
    const shown = slideAggs(aggs);
    const hidden = aggs.filter(function (a) { return RE.HIDDEN_WORK_CODES.indexOf(a.code) >= 0; });
    if (!aggs.length) { p.innerHTML = '<div class="card empty"><h2>ยังไม่มีข้อมูลผลงานของเดือนนี้</h2><p>ไปที่แท็บ ① นำเข้าข้อมูล ก่อน</p></div>'; return; }
    const ex = rep().exclude || {};
    const mg = rep().merge || {};
    // กลุ่มงานที่เดือนนี้มีรหัสย่อย ≥ 2 รหัส = เลือกรวมเป็นสไลด์เดียวได้
    const mergeable = RE.GROUPS.map(function (g) {
      return { g: g, subs: aggs.filter(function (a) { return a.group === g.code && RE.HIDDEN_WORK_CODES.indexOf(a.code) < 0; }) };
    }).filter(function (x) { return x.subs.length >= 2; });
    let h = '<div class="card"><div class="row"><h2 style="flex:1">รายรหัสงาน · ' + shown.length + ' สไลด์</h2></div>' +
      (mergeable.length ? '<div style="margin:10px 0 0"><div class="mpills">' +
        mergeable.map(function (x) {
          return '<label class="mpill' + (mg[x.g.code] ? ' on' : '') + '" title="' + esc(RE.groupName(x.g.code)) + ' — รวม ' + x.subs.map(function (a) { return a.code; }).join(', ') + '">' +
            '<input type="checkbox" data-merge="' + x.g.code + '"' + (mg[x.g.code] ? ' checked' : '') + '> ' +
            '<b>' + x.g.code + '</b> ' + esc(RE.groupName(x.g.code)) + ' · ' + x.subs.length + '→1</label>';
        }).join('') +
        '</div></div>' : '') + '</div>';
    shown.forEach(function (a) {
      const slot = 'work:' + a.code;
      const spec = workSpec(a);
      const n = photosOf(slot).length;
      const unitHtml = a.merged
        ? '<div class="unit-grid">' + a.subs.map(function (c) { return '<div class="unit-item"><b class="small">' + c + '</b>' + unitFieldHtml(c) + '</div>'; }).join('') + '</div>' +
          a.subs.map(unitNoteHtml).join('')
        : '<div class="row"><div class="unit-box"><label class="f">หน่วยนับ</label>' + unitFieldHtml(a.code) + '</div></div>' + unitNoteHtml(a.code);
      // รูปที่อยู่ในสไลด์รายรหัสย่อยเดิม — ดึงมาใช้ในสไลด์รวมได้
      const subPh = a.merged ? a.subs.reduce(function (s, c) { return s.concat(photosOf('work:' + c)); }, []) : [];
      h += '<div class="card" id="w-' + a.code + '"><div class="card-head"><h3>รหัส ' + a.code + ' ' + esc(a.name) + (a.merged ? ' <span class="pill info">รวม ' + a.subs.join(', ') + '</span>' : '') + '</h3><div class="sp"></div>' +
        (ex[a.code] ? '<span class="pill info">ไม่ใส่ในไฟล์</span>' : '') +
        '<label class="small"><input type="checkbox" data-excl="' + a.code + '"' + (ex[a.code] ? ' checked' : '') + '> ไม่ใส่สไลด์นี้</label></div>' +
        '<div class="work"><div data-prev="' + a.code + '">' + slideHtml(spec) + '</div><div class="wside">' +
        '<div class="wunit">' + unitHtml + recUnitsHtml(a) + '</div>' +
        workSummaryHtml(a) +
        (subPh.length && n < RE.MAX_PHOTOS ? '<button class="btn btn-sm" data-pullsub="' + a.code + '">ดึงรูปจากสไลด์รายรหัสย่อย (' + subPh.length + ' รูป)</button>' : '') +
        '<button class="btn btn-pmgr" data-pmgr="' + a.code + '" title="เพิ่ม/ลบ/เรียงลำดับรูป เลือกจุดกึ่งกลาง และแบบจัดวาง">' + PHOTO_EDIT_ICON + 'แนบภาพรายงาน</button>' +
        '</div></div></div>';
    });
    h += '<datalist id="unitList"><option>ตร.ม.</option><option>ม.</option><option>ต้น</option><option>จุด</option><option>แห่ง</option><option>ลบ.ม.</option><option>ตัน</option><option>ชุด</option><option>ป้าย</option><option>งาน</option></datalist>';
    p.innerHTML = h;
    bindCostDetail(p);
    $$('[data-pmgr]', p).forEach(function (b) {
      b.onclick = function () {
        const code = b.getAttribute('data-pmgr');
        const a = shown.find(function (x) { return x.code === code; });
        openPhotoMgr('work:' + code, 'จัดการรูป · รหัส ' + code + (a ? ' ' + a.name : ''), function () {
          const cur = slideAggs(aggr(monthRecords())).find(function (x) { return x.code === code; });
          return cur ? workSpec(cur).layout : { name: '' };
        });
      };
    });
    $$('[data-excl]', p).forEach(function (c) {
      c.onchange = function () { const e2 = Object.assign({}, rep().exclude || {}); e2[c.getAttribute('data-excl')] = c.checked; run(function () { return saveReport({ exclude: e2 }); }); };
    });
    $$('[data-merge]', p).forEach(function (c) {
      c.onchange = function () {
        const m2 = Object.assign({}, rep().merge || {});
        m2[c.getAttribute('data-merge')] = c.checked;
        run(function () { return saveReport({ merge: m2 }); }, c.checked ? 'รวมเป็นสไลด์เดียวแล้ว' : 'แยกสไลด์รายรหัสแล้ว');
      };
    });
    // ย้ายรูปจากสไลด์รายรหัสย่อยมาไว้สไลด์รวม (ตามลำดับเดิม ไม่เกินจำนวนรูปสูงสุด)
    $$('[data-pullsub]', p).forEach(function (b) {
      b.onclick = function () {
        const a = shown.find(function (x) { return x.code === b.getAttribute('data-pullsub'); });
        if (!a) return;
        const slot = 'work:' + a.code, cur = photosOf(slot);
        const room = RE.MAX_PHOTOS - cur.length;
        const src = a.subs.reduce(function (s, c) { return s.concat(photosOf('work:' + c)); }, []).slice(0, room);
        if (!src.length) return;
        let order = cur.reduce(function (m, x) { return Math.max(m, x.order || 0); }, 0);
        const ops = src.map(function (x) { return { op: 'set', col: 'photos', id: x.__id, data: { slot: slot, order: ++order }, merge: true }; });
        run(function () { return FBL.commit(ops); }, 'ย้ายรูปมาไว้สไลด์รวมแล้ว ' + src.length + ' รูป');
      };
    });
    $$('[data-unit]', p).forEach(function (inp) {
      inp.onchange = function () {
        const code = inp.getAttribute('data-unit');
        const u = Object.assign({}, rep().units || {});
        u[code] = inp.value.trim();
        // ช่องด้านบน = หน่วยของทุกไฟล์ในรหัสนี้ → ล้างข้อยกเว้นรายไฟล์ ('' = ใช้หน่วยของรหัส)
        const ru = Object.assign({}, rep().recUnits || {});
        monthRecords().forEach(function (r) { if (r.code === code && ru[r.__id]) ru[r.__id] = ''; });
        run(function () { return saveReport({ units: u, recUnits: ru }); });
      };
    });
    $$('[data-split]', p).forEach(function (b) {
      b.onclick = function () {
        const c = b.getAttribute('data-split');
        splitOpen[c] = splitOpen[c] !== true;
        renderWork();
      };
    });
    // หน่วยนับรายไฟล์ (เก็บเป็นค่าเสมอ เพื่อให้เขียนทับแบบ merge ได้)
    $$('[data-recunit]', p).forEach(function (inp) {
      inp.onchange = function () {
        const ru = Object.assign({}, rep().recUnits || {});
        ru[inp.getAttribute('data-recunit')] = inp.value.trim();
        run(function () { return saveReport({ recUnits: ru }); });
      };
    });
  }

  /* ======================================================================
     ③ ปก & ปัญหาอุปสรรค
     ====================================================================== */
  function coverSpec() {
    const c = photosOf('cover')[0];
    return RE.slideCover({ mk: S.mk, meetingText: rep().meetingText, orgText: rep().orgText, badgeText: rep().badgeText, adj: coverAdjNow(), img: fxNow('coverImg'), cover: c ? photoSpec(c) : null, logo: emblem() });
  }
  function endSpec(text) {
    const e = photosOf('end')[0];
    return RE.slideEnd({ endText: text != null ? text : rep().endText, adj: fxNow('endAdj'), photo: e ? photoSpec(e) : null });
  }
  function problemSpecs(pr) {
    const pts = pr.points || [];
    const pages = Math.max(1, Math.ceil(pts.length / 3));
    const out = [];
    for (let k = 0; k < pages; k++) {
      const sub = pts.slice(k * 3, k * 3 + 3);
      const phs = sub.map(function (pt) { return photosOf('prob:' + pr.id + ':' + pt.id).map(photoSpec); });
      const ch = sub.map(function (pt, i) { return validChoice((rep().layouts || {})['prob:' + pr.id + ':' + pt.id], phs[i].length); });
      out.push(RE.slideProblem(pr, sub, phs, ch, k + 1, pages));
    }
    return out;
  }
  function renderCover() {
    const p = $('[data-panel="cover"]');
    const r = rep();
    let h = '<div class="card"><div class="card-head"><h2>หน้าปก</h2></div><div class="work"><div id="coverPrev"></div><div>' +
      '<label class="f">ข้อความบรรทัดบน</label><input type="text" id="orgText" placeholder="แขวงทางหลวงระยอง" value="' + esc(r.orgText || '') + '">' +
      '<label class="f" style="margin-top:10px">ข้อความบรรทัดล่าง</label><textarea id="meetingText" rows="3" style="resize:vertical;line-height:1.5" placeholder="การประชุมประจำเดือน ' + esc(RE.mkLabel(RE.nextMk(S.mk))) + '">' + esc(r.meetingText || '') + '</textarea>' +
      '<label class="f" style="margin-top:10px">ข้อความในป้ายน้ำเงิน</label><textarea id="badgeText" rows="2" style="resize:vertical;line-height:1.5">' + esc(r.badgeText || RE.BADGE_TEXT) + '</textarea>' +
      '<label class="f" style="margin-top:14px" title="คลิกข้อความบนภาพตัวอย่างเพื่อเลือก แล้วลากเพื่อย้ายตำแหน่ง">ขนาดตัวอักษร (คลิกข้อความบนภาพ แล้วลากย้ายได้)</label>' +
      '<div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap">' +
      '<button type="button" class="btn btn-sm" id="cvMinus" aria-label="ลดขนาดตัวอักษร" disabled>A−</button>' +
      '<input type="number" id="cvSize" min="12" max="90" step="1" style="width:78px" aria-label="ขนาดตัวอักษร (pt)" disabled>' +
      '<button type="button" class="btn btn-sm" id="cvPlus" aria-label="เพิ่มขนาดตัวอักษร" disabled>A+</button>' +
      '<button type="button" class="btn btn-sm" id="cvReset" title="คืนขนาดและตำแหน่งของบรรทัดที่เลือกเป็นค่าเดิม" disabled>คืนค่าเดิม</button></div>' +
      '<button type="button" class="btn btn-sm hidden" id="cvImgReset" style="margin-top:10px">คืนตราและป้ายที่เดิม</button>' +
      '<label class="f" style="margin-top:14px">รูปหน้าปก (ใช้รูปแนวนอน)</label>' +
      '<button class="btn btn-pmgr" data-pmgr-cover="1" title="เปลี่ยนรูปปก และเลือกจุดกึ่งกลางของรูป">' + PHOTO_EDIT_ICON + 'แนบภาพรายงาน</button>' +
      '</div></div></div>';

    h += '<div class="card"><div class="card-head"><h2>หน้าปิดท้าย</h2></div><div class="work"><div id="endPrev"></div><div>' +
      '<label class="f">ข้อความ</label><textarea id="endText" rows="2" style="resize:vertical;line-height:1.5" placeholder="จบการนำเสนอ">' + esc(r.endText || '') + '</textarea>' +
      '<button type="button" class="btn btn-sm hidden" id="endAdjReset" style="margin-top:10px">คืนข้อความที่เดิม</button>' +
      '<label class="f" style="margin-top:14px">รูปหน้าปิดท้าย (ใช้รูปแนวนอน)</label>' +
      '<button class="btn btn-pmgr" data-pmgr-end="1" title="เปลี่ยนรูปหน้าปิดท้าย และเลือกจุดกึ่งกลางของรูป">' + PHOTO_EDIT_ICON + 'แนบภาพรายงาน</button>' +
      '</div></div></div>';

    h += '<div class="card"><div class="card-head"><h2>ปัญหา อุปสรรค</h2><div class="sp"></div><button class="btn btn-primary" id="addProb">+ เพิ่มเรื่อง</button></div>';
    const probs = problems();
    if (!probs.length) h += '<div class="empty small">เดือนนี้ยังไม่มีเรื่องปัญหาอุปสรรค (ถ้าไม่มี จะไม่มีสไลด์หน้านี้ในไฟล์)</div>';
    h += '</div>';
    // แต่ละเรื่อง = การ์ดแบบเดียวกับแท็บรายรหัสงาน: สไลด์ตัวอย่างด้านซ้าย ช่องกรอกด้านขวา
    probs.forEach(function (pr, pi) {
      h += '<div class="card prob" data-pid="' + pr.id + '"><div class="card-head"><h3>' + esc(probHeading(pr, pi)) + '</h3><div class="sp"></div>' +
        '<button class="btn btn-sm btn-danger" data-delprob="' + pr.id + '">ลบเรื่องนี้</button></div>' +
        '<div class="work"><div class="prob-prev" data-probprev="' + pr.id + '"></div><div class="prob-side">' +
        '<div class="pf-head"><div><label class="f">หัวเรื่อง</label><input type="text" data-pf="title" value="' + esc(pr.title || '') + '"></div></div>';
      const nOnSlide = Math.max(1, Math.min(3, (pr.points || []).length));
      const boxIn = Math.round((16.8 - 0.35 * (nOnSlide - 1)) / nOnSlide * 100) / 100;   // ความกว้างกล่องข้อความบนสไลด์ (นิ้ว) ใช้ย่อระยะย่อหน้าในช่องพิมพ์ให้เป็นสัดส่วนเดียวกัน
      (pr.points || []).forEach(function (pt, k) {
        const slot = 'prob:' + pr.id + ':' + pt.id;
        const n = photosOf(slot).length;
        const capText = typeof pt.text === 'string' ? pt.text.replace(/\r/g, '') : RE.problemCaption(pt);
        h += '<div class="pt" data-ptid="' + pt.id + '"><div class="pf-pt">' +
          '<div class="pf-text"><div class="rich-head"><span class="f">ข้อความใต้หัวเรื่อง</span></div>' +
          '<div class="rich-tools" role="toolbar" aria-label="จัดรูปแบบข้อความ">' +
          '<button type="button" class="btn btn-sm rich-b" data-boldbtn title="ตัวหนา (Ctrl+B)" aria-label="ตัวหนา" aria-pressed="false">B</button>' +
          '<span class="rich-sep"></span>' +
          '<button type="button" class="btn btn-sm rich-i" data-indent="-1" title="ลดย่อหน้า (Shift+Tab)" aria-label="ลดย่อหน้า">' + RICH_ICON.out + '</button>' +
          '<button type="button" class="btn btn-sm rich-i" data-indent="1" title="เพิ่มย่อหน้า (Tab ที่ต้นบรรทัด)" aria-label="เพิ่มย่อหน้า">' + RICH_ICON.ind + '</button>' +
          '<label class="rich-num" title="ระยะย่อหน้าจากขอบซ้ายของกล่องข้อความ">ย่อหน้า <input type="number" min="0" max="30" step="0.5" value="0" data-indnum aria-label="ระยะย่อหน้า (ซม.)"> ซม.</label>' +
          '<span class="rich-sep"></span>' +
          '<button type="button" class="btn btn-sm rich-i" data-palign="left" title="ชิดซ้าย" aria-label="ชิดซ้าย" aria-pressed="false">' + RICH_ICON.l + '</button>' +
          '<button type="button" class="btn btn-sm rich-i" data-palign="center" title="กึ่งกลาง" aria-label="กึ่งกลาง" aria-pressed="false">' + RICH_ICON.c + '</button>' +
          '<button type="button" class="btn btn-sm rich-i" data-palign="right" title="ชิดขวา" aria-label="ชิดขวา" aria-pressed="false">' + RICH_ICON.r + '</button></div>' +
          '<div class="rich' + (capText ? '' : ' is-empty') + '" style="--box:' + boxIn + '" contenteditable="true" data-tf="text" role="textbox" aria-multiline="true" aria-label="ข้อความใต้หัวเรื่อง" spellcheck="false" data-ph="กม.44+000 ถึง กม.46+000 ทั้งสองด้าน&#10;ไหล่ทาง ถูกน้ำกัดเซาะ&#10;ลึก 30 ม.">' + richHtml(capText, RE.boldMask(pt, capText), pt.paras) + '</div></div>' +
          '<button class="btn btn-icon btn-danger pt-del" data-delpt="' + pt.id + '" title="ลบจุดนี้" aria-label="ลบจุดนี้">✕</button></div>' +
          '<div class="pf-pt2">' +
          '<button class="btn btn-pmgr" data-pmgr-pt="' + slot + '" data-ptno="' + (k + 1) + '" title="เพิ่ม/ลบ/เรียงลำดับรูป เลือกจุดกึ่งกลาง และแบบจัดวาง (แนะนำ 2 รูป: ภาพรวม + ภาพระยะใกล้)">' + PHOTO_EDIT_ICON + 'แนบภาพรายงาน' + (n ? ' (' + n + ' รูป)' : '') + '</button></div>' +
          '<div><button type="button" class="btn btn-sm img-reset hidden" data-imgreset>คืนตำแหน่งเดิม</button></div></div>';
      });
      h += '<div class="prob-foot"><span class="small muted">แนะนำแนบ 2 รูปต่อเรื่อง: ภาพรวม + ภาพระยะใกล้</span></div>' +
        '</div></div></div>';
    });
    h += '<div><datalist id="objList"><option>ไหล่ทาง</option><option>ผิวจราจร</option><option>ลาดคันทาง</option><option>สะพาน</option><option>คอสะพาน</option><option>ท่อลอดเหลี่ยม</option><option>ท่อกลม</option><option>รางระบายน้ำ</option><option>ราวกันอันตราย</option><option>เกาะกลาง</option><option>ทางเท้า</option></datalist>' +
      '<datalist id="dmgList"><option>ถูกน้ำกัดเซาะ</option><option>ทรุดตัว</option><option>ดินสไลด์</option><option>น้ำท่วมขัง</option><option>พังเสียหาย</option><option>แตกร้าว</option><option>ต้นไม้ล้มทับ</option></datalist></div>';
    p.innerHTML = h;
    renderCoverPreview();
    renderProblemPreviews();
    bindRich(p);

    const saveCoverText = debounce(function () { run(function () { return saveReport({ meetingText: $('#meetingText').value.trim(), orgText: $('#orgText').value.trim(), badgeText: badgeInput(), endText: $('#endText').value.trim() }); }); }, 700);
    $('#meetingText').oninput = function () { liveCover(); saveCoverText(); };
    $('#badgeText').oninput = function () { liveCover(); saveCoverText(); };
    $('#coverPrev').addEventListener('pointerdown', onFxPointerDown);
    $('#endPrev').addEventListener('pointerdown', onFxPointerDown);
    $('#cvImgReset').onclick = function () { setFx('coverImg', { logo: null, badge: null }); };
    $('#endAdjReset').onclick = function () { setFx('endAdj', null); };
    $('#orgText').oninput = function () { liveCover(); saveCoverText(); };
    $('#coverPrev').addEventListener('pointerdown', onCoverPointerDown);
    $('#cvMinus').onclick = function () { cvSizeTo(cvSizeNow() - 2); };
    $('#cvPlus').onclick = function () { cvSizeTo(cvSizeNow() + 2); };
    $('#cvSize').onchange = function () { if (this.value !== '') cvSizeTo(+this.value); decorateCover(); };
    $('#cvReset').onclick = function () { cvSetLine({ dx: 0, dy: 0, size: 0 }); };
    decorateCover();
    $('#endText').oninput = function () { liveEnd(); saveCoverText(); };
    $('[data-pmgr-end]', p).onclick = function () { openPhotoMgr('end', 'จัดการรูปหน้าปิดท้าย', function () { return { name: '' }; }); };
    $('[data-pmgr-cover]', p).onclick = function () { openPhotoMgr('cover', 'จัดการรูปหน้าปก', function () { return { name: '' }; }); };
    $$('[data-pmgr-pt]', p).forEach(function (b) {
      b.onclick = function () {
        openPhotoMgr(b.getAttribute('data-pmgr-pt'), 'จัดการรูป · จุดที่ ' + b.getAttribute('data-ptno'), function () { return { name: '' }; });
      };
    });
    $('#addProb').onclick = function () {
      const list = problems().slice();
      list.push({ id: FBL.randomId(8), title: '', points: [{ id: FBL.randomId(6), text: '', boldRanges: [] }] });
      saveProblems(list, true);
    };
    $$('[data-delprob]', p).forEach(function (b) {
      b.onclick = async function () {
        const pid = b.getAttribute('data-delprob');
        if (!await confirmBox('ลบเรื่องปัญหานี้?', '<p>รวมถึงรูปทั้งหมดของเรื่องนี้</p>', 'ลบ', true)) return;
        const ids = S.photos.filter(function (x) { return x.mk === S.mk && String(x.slot).indexOf('prob:' + pid + ':') === 0; }).map(function (x) { return x.__id; });
        if (ids.length) await run(function () { return FBL.setDeleted('photos', ids, true); });
        saveProblems(problems().filter(function (x) { return x.id !== pid; }), true);
      };
    });
    $$('[data-delpt]', p).forEach(function (b) {
      b.onclick = async function () {
        const pid = b.closest('[data-pid]').getAttribute('data-pid'), ptid = b.getAttribute('data-delpt');
        const ids = photosOf('prob:' + pid + ':' + ptid).map(function (x) { return x.__id; });
        if (ids.length && !await confirmBox('ลบจุดนี้?', '<p>รูปของจุดนี้ ' + ids.length + ' รูปจะถูกลบด้วย</p>', 'ลบ', true)) return;
        if (ids.length) await run(function () { return FBL.setDeleted('photos', ids, true); });
        const list = clone(problems());
        const pr = list.find(function (x) { return x.id === pid; });
        pr.points = pr.points.filter(function (x) { return x.id !== ptid; });
        saveProblems(list, true);
      };
    });
    // คืนขนาดรูปของจุดนั้นเป็นค่าเดิม
    $$('[data-imgreset]', p).forEach(function (b) {
      b.onclick = function () {
        const box = b.closest('[data-pid]'), row = b.closest('[data-ptid]');
        const list = clone(problems());
        const pr = list.find(function (x) { return x.id === box.getAttribute('data-pid'); });
        const pt = pr && pr.points.find(function (x) { return x.id === row.getAttribute('data-ptid'); });
        if (!pt) return;
        delete pt.imgBox; delete pt.textBox;
        setProbDraft(list);
        renderProblemPreviews();
        saveProblemsLater(list);
      };
    });
    // แก้ไขช่องต่าง ๆ: เก็บร่างไว้ในเครื่อง อัปเดตตัวอย่างทันที แล้วบันทึกเมื่อหยุดพิมพ์
    p.addEventListener('input', onProbField);
    p.addEventListener('change', onProbField);
    // คลิกสไลด์ตัวอย่าง → แสดงแบบใหญ่ (คลิกอีกครั้ง/กด Esc เพื่อปิด)
    if (!p.__zoomBound) {
      p.__zoomBound = true;
      p.addEventListener('click', function (ev) {
        const sl = ev.target.closest && ev.target.closest('.prob-prev .slide');
        if (sl && !skipZoom) zoomSlide(sl);
      });
    }
  }
  function zoomSlide(sl) {
    const ov = document.createElement('div');
    ov.className = 'slide-zoom';
    ov.innerHTML = '<span class="zx" aria-hidden="true">✕</span>';
    const copy = sl.cloneNode(true);
    $$('.img-box', copy).forEach(function (b) { b.remove(); });
    ov.appendChild(copy);
    const close = function () { ov.remove(); document.removeEventListener('keydown', onKey); };
    const onKey = function (e) { if (e.key === 'Escape') close(); };
    ov.onclick = close;
    document.addEventListener('keydown', onKey);
    document.body.appendChild(ov);
  }
  function clone(o) { return JSON.parse(JSON.stringify(o)); }
  // หัวการ์ดบนหน้าเว็บ (ไม่ใส่หัวเรื่อง = แสดงแค่ลำดับ)
  function probHeading(pr, i) { const t = RE.problemTitle(pr); return 'เรื่องที่ ' + (i + 1) + (t ? ': ' + t : ''); }
  /* ---------------- กล่องข้อความใต้หัวเรื่อง (เน้นตัวหนาบางคำได้แบบ Word) ----------------
     เลือกคำแล้วกดปุ่ม B หรือ Ctrl+B ; เก็บเป็น text (ข้อความล้วน) + boldRanges (ช่วงตัวหนา) ; กล่องสูงตามข้อความเอง */
  // ย่อหน้า 1 อัน = 1 บรรทัดข้อความ (ตัดที่ Enter) เก็บเป็น <div data-ind="นิ้ว" data-al="left|center|right"> ; ตัวเลขที่เก็บเป็นนิ้วบนสไลด์ แสดง/กรอกเป็นซม.
  const RICH_ICON = {
    ind: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M12 10h8M12 14h8M4 18h16M4 9l3 3-3 3"/></svg>',
    out: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16M12 10h8M12 14h8M4 18h16M7 9l-3 3 3 3"/></svg>',
    l: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M4 10h10M4 14h16M4 18h10"/></svg>',
    c: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M7 10h10M4 14h16M7 18h10"/></svg>',
    r: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 6h16M10 10h10M4 14h16M10 18h10"/></svg>'
  };
  const IND_MAX = 12;   // นิ้ว (~30 ซม.)
  // บรรทัดรายการ (ขึ้นต้น - • * หรือเลขข้อ) ชิดซ้ายเหมือนบนสไลด์ ; บรรทัดธรรมดาที่ไม่ได้ตั้งแนวเอง อยู่กึ่งกลางเหมือนบนสไลด์ ; บรรทัดว่างตามบรรทัดก่อนหน้า
  const BUL = /^\s*(?:[-–—•*●▪]|\d{1,2}[.)](?=\s))/;
  function markBullets(ed) {
    let prev = false;
    Array.prototype.forEach.call(ed.children, function (d) {
      const t = d.textContent.replace(/ /g, ' ');
      const b = t.trim() ? BUL.test(t) : prev;
      prev = b;
      if (b) d.setAttribute('data-b', '1'); else d.removeAttribute('data-b');
    });
  }
  function richHtml(text, mask, paras) {
    let pos = 0, prevB = false;
    return String(text).split('\n').map(function (line, k) {
      const isB = line.trim() ? BUL.test(line) : prevB;
      prevB = isB;
      const from = pos, q = (paras && paras[k]) || {};
      pos += line.length + 1;
      let h = '', i = 0;
      while (i < line.length) {
        let j = i + 1;
        while (j < line.length && mask[from + j] === mask[from + i]) j++;
        const part = esc(line.slice(i, j));
        h += mask[from + i] === '1' ? '<b>' + part + '</b>' : part;
        i = j;
      }
      const ind = Math.max(0, Math.min(IND_MAX, Number(q.i) || 0)), al = /^(left|center|right)$/.test(q.a) ? q.a : '';
      return '<div' + (isB ? ' data-b="1"' : '') + (ind ? ' data-ind="' + ind + '" style="--ind:' + ind + '"' : '') + (al ? ' data-al="' + al + '"' : '') + '>' + (h || '<br>') + '</div>';
    }).join('');
  }
  function readRich(root) {
    const paras = [];   // { text, mask, ind, al }
    const isBlock = function (n) { return n.nodeType === 1 && /^(DIV|P|LI)$/.test(n.nodeName); };
    const addNode = function (n, acc) {
      if (n.nodeType === 3) {
        const s = n.nodeValue.replace(/\r/g, '');
        acc.text += s; acc.mask += (parseInt(getComputedStyle(n.parentNode).fontWeight, 10) >= 600 ? '1' : '0').repeat(s.length);
        if (s) acc.lastBr = false;
      } else if (n.nodeName === 'BR') { acc.text += '\n'; acc.mask += '0'; acc.lastBr = true; }
      else if (n.nodeType === 1) {
        const block = isBlock(n);
        if (block && acc.text && acc.text.slice(-1) !== '\n') { acc.text += '\n'; acc.mask += '0'; }
        Array.prototype.forEach.call(n.childNodes, function (c) { addNode(c, acc); });
      }
    };
    const push = function (acc, node) {
      let text = acc.text, mask = acc.mask;
      if (acc.lastBr && text.slice(-1) === '\n') { text = text.slice(0, -1); mask = mask.slice(0, -1); }   // <br> ท้ายบรรทัดเป็นแค่ตัวรักษาที่ว่าง
      const ind = node ? Math.max(0, Math.min(IND_MAX, parseFloat(node.getAttribute('data-ind')) || 0)) : 0;
      const al = node && /^(left|center|right)$/.test(node.getAttribute('data-al')) ? node.getAttribute('data-al') : '';
      let at = 0;
      text.split('\n').forEach(function (t) { paras.push({ text: t, mask: mask.substr(at, t.length), ind: ind, al: al }); at += t.length + 1; });
    };
    let loose = null;
    const flush = function () { if (loose) { push(loose, null); loose = null; } };
    Array.prototype.forEach.call(root.childNodes, function (n) {
      if (isBlock(n)) { flush(); const acc = { text: '', mask: '', lastBr: false }; addNode(n, acc); push(acc, n); }
      else { loose = loose || { text: '', mask: '', lastBr: false }; addNode(n, loose); }
    });
    flush();
    const text = paras.map(function (p) { return p.text; }).join('\n'), mask = paras.map(function (p) { return p.mask; }).join('0');
    const ranges = [];
    mask.replace(/1+/g, function (m, at) { ranges.push({ s: at, e: at + m.length }); return m; });   // Firestore ไม่รับอาร์เรย์ซ้อน จึงเก็บเป็น {s, e}
    const ps = paras.map(function (p) { if (!p.ind && !p.al) return null; const o = {}; if (p.ind) o.i = Math.round(p.ind * 1000) / 1000; if (p.al) o.a = p.al; return o; });
    return { text: text, ranges: ranges, paras: text ? ps : [] };   // มีข้อความ = เก็บทุกบรรทัด (null = ไม่ได้ตั้ง) เพื่อให้สไลด์วางแบบเดียวกับช่องพิมพ์
  }
  // ย่อหน้าที่ถูกเลือกอยู่ (หรือที่เคอร์เซอร์อยู่) ในกล่องข้อความ
  function richRange(ed) {
    const sel = getSelection();
    if (sel.rangeCount && ed.contains(sel.anchorNode)) return sel.getRangeAt(0);
    return ed.__range || null;
  }
  function richParas(ed) {
    const r = richRange(ed);
    if (!r) return [];
    return Array.prototype.filter.call(ed.children, function (d) { return d.nodeName === 'DIV' && r.intersectsNode(d); });
  }
  function setParas(ed, fn) {
    if (!Array.prototype.every.call(ed.childNodes, function (n) { return n.nodeName === 'DIV'; })) document.execCommand('formatBlock', false, 'div');   // ข้อความที่ยังไม่อยู่ในย่อหน้า
    const ps = richParas(ed);
    if (!ps.length) return;
    ps.forEach(fn);
    ed.dispatchEvent(new Event('input', { bubbles: true }));
    syncBoldBtn();
  }
  function setIndent(d, inch) {
    inch = Math.max(0, Math.min(IND_MAX, Math.round(inch * 1000) / 1000));
    if (inch > 0) { d.setAttribute('data-ind', inch); d.style.setProperty('--ind', inch); }
    else { d.removeAttribute('data-ind'); d.style.removeProperty('--ind'); if (!d.getAttribute('style')) d.removeAttribute('style'); }
  }
  const CM = 1 / 2.54;
  function syncBoldBtn() {
    const ae = document.activeElement;
    $$('.pf-text').forEach(function (box) {
      const ed = $('.rich', box);
      if (!ed) return;
      const active = !!(ae && ed.contains(ae)) || ed === ae;
      const b = $('[data-boldbtn]', box), on = active && document.queryCommandState('bold');
      b.classList.toggle('on', on); b.setAttribute('aria-pressed', on ? 'true' : 'false');
      const ps = richParas(ed), p0 = ps[0];
      const num = $('[data-indnum]', box);
      if (num && document.activeElement !== num) num.value = p0 ? Math.round((parseFloat(p0.getAttribute('data-ind')) || 0) / CM * 10) / 10 : 0;
      $$('[data-palign]', box).forEach(function (a) {
        const sel = !!p0 && p0.getAttribute('data-al') === a.getAttribute('data-palign');
        a.classList.toggle('on', sel); a.setAttribute('aria-pressed', sel ? 'true' : 'false');
      });
    });
  }
  document.addEventListener('selectionchange', function () {
    const sel = getSelection();
    $$('.rich').forEach(function (ed) { if (sel.rangeCount && ed.contains(sel.anchorNode)) ed.__range = sel.getRangeAt(0).cloneRange(); });
    syncBoldBtn();
  });
  function bindRich(root) {
    try { document.execCommand('defaultParagraphSeparator', false, 'div'); } catch (e) { /* ข้าม */ }
    $$('.rich', root).forEach(function (ed) {
      ed.onkeydown = function (e) {
        if ((e.ctrlKey || e.metaKey) && /^[iu]$/i.test(e.key)) { e.preventDefault(); return; }   // สไลด์รองรับเฉพาะตัวหนา
        if (e.key === 'Tab' && !e.ctrlKey && !e.altKey && !e.metaKey) {
          // Tab ที่ต้นบรรทัด/เมื่อเลือกหลายบรรทัด = ย่อหน้า (กลางบรรทัดยังเลื่อนไปช่องถัดไปได้ตามปกติ)
          const r = richRange(ed), ps = richParas(ed);
          let atStart = false;
          if (r && r.collapsed && ps[0]) { const t = document.createRange(); t.selectNodeContents(ps[0]); t.setEnd(r.startContainer, r.startOffset); atStart = t.toString() === ''; }
          if (ps.length && ((r && !r.collapsed) || atStart)) {
            e.preventDefault();
            const step = (e.shiftKey ? -1 : 1) * 1 * CM;
            setParas(ed, function (d) { setIndent(d, (parseFloat(d.getAttribute('data-ind')) || 0) + step); });
          }
        }
      };
      ed.oninput = function () { ed.classList.toggle('is-empty', !ed.textContent); };
      // วาง/ลากข้อความจากที่อื่น = เอาเฉพาะตัวหนังสือ ไม่เอารูปแบบติดมา
      ed.onpaste = function (e) {
        e.preventDefault();
        const t = (e.clipboardData || window.clipboardData).getData('text/plain');
        document.execCommand('insertText', false, t.replace(/\r\n?/g, '\n'));
      };
      ed.ondrop = function (e) { e.preventDefault(); };
    });
    $$('.rich-tools button', root).forEach(function (b) {
      b.onmousedown = b.onpointerdown = function (e) { e.preventDefault(); };   // กดปุ่มแล้วคำที่เลือกไว้ไม่หลุด
    });
    $$('[data-boldbtn]', root).forEach(function (b) {
      b.onclick = function () {
        const ed = $('.rich', b.closest('.pf-text'));
        if (document.activeElement !== ed) ed.focus();
        document.execCommand('styleWithCSS', false, false);
        document.execCommand('bold');
        syncBoldBtn();
      };
    });
    $$('[data-indent]', root).forEach(function (b) {
      b.onclick = function () {
        const ed = $('.rich', b.closest('.pf-text')), step = Number(b.getAttribute('data-indent')) * CM;
        setParas(ed, function (d) { setIndent(d, (parseFloat(d.getAttribute('data-ind')) || 0) + step); });
      };
    });
    $$('[data-palign]', root).forEach(function (b) {
      b.onclick = function () {
        const ed = $('.rich', b.closest('.pf-text')), al = b.getAttribute('data-palign');
        setParas(ed, function (d) { if (d.getAttribute('data-al') === al) d.removeAttribute('data-al'); else d.setAttribute('data-al', al); });   // กดซ้ำ = กลับเป็นแบบอัตโนมัติ
      };
    });
    $$('[data-indnum]', root).forEach(function (inp) {
      inp.onchange = function () {
        const ed = $('.rich', inp.closest('.pf-text')), cm = Math.max(0, Math.min(IND_MAX / CM, parseFloat(inp.value) || 0));
        setParas(ed, function (d) { setIndent(d, cm * CM); });
      };
    });
  }  function onProbField(ev) {
    const el = ev.target;
    const box = el.closest('[data-pid]');
    if (!box || !(el.hasAttribute('data-pf') || el.hasAttribute('data-tf'))) return;
    const list = clone(problems());
    const pr = list.find(function (x) { return x.id === box.getAttribute('data-pid'); });
    if (!pr) return;
    if (el.hasAttribute('data-pf')) pr[el.getAttribute('data-pf')] = el.value;
    else {
      const pt = pr.points.find(function (x) { return x.id === el.closest('[data-ptid]').getAttribute('data-ptid'); });
      markBullets(el);
      const t = readRich(el);
      el.classList.toggle('is-empty', !t.text);
      pt.text = t.text; pt.boldRanges = t.ranges; pt.paras = t.paras;
      delete pt.weight;
    }
    setProbDraft(list);
    renderProblemPreviews();
    const h3 = $('h3', box);
    if (h3) h3.textContent = probHeading(pr, list.indexOf(pr));
    saveProblemsLater(list);
  }
  /* ---------------- บันทึกเรื่องปัญหา ----------------
     ข้อความที่รอบันทึกต้องจำ "เดือน + รายการ" ไว้ตั้งแต่ตอนพิมพ์ ห้ามไปอ่าน S.mk / S.probDraft ตอนครบเวลา
     (ระหว่างรออาจเปลี่ยนเดือนหรือร่างถูกล้าง ทำให้บันทึกค่าว่างทับข้อมูลเดิม) */
  let probPending = null;   // { mk, list } พิมพ์แล้วรอบันทึก
  let probTimer = null;
  let probSaving = 0;       // จำนวนการบันทึกที่ยังไม่เสร็จ
  function setProbDraft(list) { S.probDraft = list; S.probDraftMk = S.mk; }
  function saveProblemsLater(list) {
    if (probPending && probPending.mk !== S.mk) flushProblems();
    clearTimeout(probTimer);
    probPending = { mk: S.mk, list: list };
    probTimer = setTimeout(flushProblems, 800);
  }
  function flushProblems() {
    clearTimeout(probTimer);
    const p = probPending;
    probPending = null;
    return p ? writeProblems(p.mk, p.list) : Promise.resolve();
  }
  function writeProblems(mk, list) {
    probSaving++;
    return run(function () {
      if (!Array.isArray(list)) throw new Error('ไม่ได้บันทึกเรื่องปัญหา เพราะข้อมูลไม่ครบ — กรุณารีเฟรชหน้าแล้วลองใหม่');
      return saveReport({ problems: list }, mk);
    }).then(function () { probSaving--; });
  }
  // บันทึกทันที (เพิ่ม/ลบเรื่องหรือจุด) — รายการนี้ใหม่กว่าที่รอบันทึกอยู่ จึงยกเลิกตัวที่รอ
  function saveProblems(list, rerender) {
    clearTimeout(probTimer);
    probPending = null;
    setProbDraft(list);
    const mk = S.mk;
    return writeProblems(mk, list).then(function () {
      if (!rerender) return;
      if (!probPending) S.probDraft = null;
      renderCover();
    });
  }
  function coverCtxLive() {
    const c = photosOf('cover')[0];
    return { mk: S.mk, meetingText: $('#meetingText').value.trim(), orgText: $('#orgText').value.trim(), badgeText: badgeInput(), adj: coverAdjNow(), img: fxNow('coverImg'), cover: c ? photoSpec(c) : null, logo: emblem() };
  }
  // ข้อความในป้ายตามช่องกรอก ('' = ใช้ข้อความเดิมของป้าย)
  function badgeInput() {
    const v = $('#badgeText').value.trim();
    return v === RE.BADGE_TEXT ? '' : v;
  }
  function liveCover() {
    drawCover(RE.slideCover(coverCtxLive()));
  }
  function drawCover(spec) {
    const el = $('#coverPrev');
    if (!el) return;
    el.innerHTML = slideHtml(spec);
    decorateCover();
    decorateFx(el, spec);
    const b = $('#cvImgReset'), img = fxNow('coverImg') || {};
    if (b) b.classList.toggle('hidden', !img.logo && !img.badge);
  }
  function drawEnd(spec) {
    const el = $('#endPrev');
    if (!el) return;
    el.innerHTML = slideHtml(spec);
    decorateFx(el, spec);
    const b = $('#endAdjReset');
    if (b) b.classList.toggle('hidden', !fxNow('endAdj'));
  }
  function liveEnd() { const t = $('#endText'); drawEnd(endSpec(t ? t.value : null)); }

  /* ---------------- ลาก/ย่อ-ขยาย ตรากรม ป้ายหน้าปก และข้อความหน้าปิดท้าย ----------------
     คลิก = เลือก · ลากกลางกรอบ = ย้าย · ลากมุม = ย่อ/ขยายคงสัดส่วน
     เก็บที่ reports.coverImg = { logo: {x,y,w}|null, badge: {x,y,w}|null } และ reports.endAdj = { dx, dy, k } | null */
  let selFx = null;
  const fxDrafts = {};   // เดือน → ค่าที่ปรับแล้วแต่ยังบันทึกไม่สำเร็จ
  function fxNow(field) {
    const d = fxDrafts[S.mk];
    return d && field in d ? d[field] : rep()[field] || null;
  }
  const saveFx = debounce(function () {
    Object.keys(fxDrafts).forEach(function (mk) {
      const sent = fxDrafts[mk];
      run(function () { return saveReport(sent, mk).then(function () { return true; }); })
        .then(function (ok) { if (ok && fxDrafts[mk] === sent) delete fxDrafts[mk]; });   // บันทึกไม่สำเร็จ = เก็บค่าที่ปรับไว้ต่อ
    });
  }, 500);
  function setFx(field, value) {
    const patch = {}; patch[field] = value;
    fxDrafts[S.mk] = Object.assign({}, fxDrafts[S.mk], patch);
    if (field === 'endAdj') liveEnd(); else liveCover();
    saveFx();
  }
  function decorateFx(el, spec) {
    const slide = $('.slide', el);
    if (!slide) return;
    (spec.fx || []).forEach(function (r) {
      const d = document.createElement('div');
      d.className = 'fx-box' + (selFx === r.key ? ' on' : '');
      d.title = 'คลิกแล้วลากเพื่อย้าย · ลากมุมเพื่อย่อ/ขยาย';
      d.style.cssText = 'left:' + (r.x / W * 100) + '%;top:' + (r.y / H * 100) + '%;width:' + (r.w / W * 100) + '%;height:' + (r.h / H * 100) + '%';
      d.innerHTML = ['nw', 'ne', 'se', 'sw'].map(function (h) { return '<i data-h="' + h + '"></i>'; }).join('');
      d.__fx = r;
      slide.appendChild(d);
    });
  }
  function selectFx(key) {
    selFx = key;
    $$('.fx-box').forEach(function (d) { d.classList.toggle('on', d.__fx.key === key); });
  }
  function onFxPointerDown(ev) {
    const d = ev.target.closest && ev.target.closest('.fx-box');
    if (!d) return;
    const r = d.__fx, wasSel = selFx === r.key;
    selectFx(r.key);
    // จอสัมผัส: แตะครั้งแรก = เลือกเท่านั้น (ยังเลื่อนหน้าจอได้) เลือกแล้วจึงลาก
    if (ev.button !== 0 || (ev.pointerType !== 'mouse' && !wasSel)) return;
    ev.preventDefault();
    const h = ev.target.getAttribute('data-h') || '', k = W / d.parentNode.getBoundingClientRect().width;
    const x0 = ev.clientX, y0 = ev.clientY, mk = S.mk, L = RE.FX_LIMIT;
    const lim = { x0: L.x0, x1: L.x1, top: L.top, bottom: L.bottom, minW: r.minW, minH: r.minW * r.h / r.w };
    const round = function (v) { return Math.round(v * 1000) / 1000; };
    let moved = false;
    const move = function (e) {
      if (e.pointerId !== ev.pointerId || S.mk !== mk) return;
      if (!moved && Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 4) return;   // คลิกเฉย ๆ ไม่ถือว่าลาก
      moved = true;
      const n = draggedBox(r, h, (e.clientX - x0) * k, (e.clientY - y0) * k, lim);
      if (r.key === 'end') {
        setFx('endAdj', { dx: round(n.x + n.w / 2 - r.cx0), dy: round(n.y + n.h / 2 - r.cy0), k: round(Math.min(4, Math.max(0.3, r.k * n.w / r.w))) });
      } else {
        const img = Object.assign({ logo: null, badge: null }, fxNow('coverImg'));
        img[r.key] = { x: round(n.x), y: round(n.y), w: round(n.w) };
        setFx('coverImg', img);
      }
    };
    const end = function (e) {
      if (e.pointerId !== ev.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  document.addEventListener('pointerdown', function (ev) { if (selFx && !(ev.target.closest && ev.target.closest('.fx-box'))) selectFx(null); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && selFx) selectFx(null); });
  /* ---------------- ปรับขนาด/ย้ายข้อความบนหน้าปก ----------------
     คลิกข้อความบนสไลด์ = เลือก · ลาก = ย้าย · A−/A+ หรือพิมพ์ = ขนาด (pt) · คืนค่าเดิม = ล้างเฉพาะบรรทัดที่เลือก
     เก็บที่ reports.coverAdj[บรรทัด] = { dx, dy (นิ้ว เลื่อนจากตำแหน่งอัตโนมัติ), size (pt; 0 = อัตโนมัติ) } — บรรทัด 0 = บรรทัดบน */
  let selCover = null, coverDraft = null, coverDraftMk = '';
  function coverAdjNow() {
    if (coverDraft && coverDraftMk === S.mk) return coverDraft;
    return Array.isArray(rep().coverAdj) ? rep().coverAdj : [];
  }
  const saveCoverAdj = debounce(function () {
    const sent = coverDraft, mk = coverDraftMk;
    if (!sent) return;
    run(function () { return saveReport({ coverAdj: sent }, mk).then(function () { return true; }); })
      .then(function (ok) { if (ok && coverDraft === sent) coverDraft = null; });   // บันทึกไม่สำเร็จ = เก็บค่าที่ปรับไว้ต่อ
  }, 500);
  function setCoverAdj(adj) { coverDraft = adj; coverDraftMk = S.mk; liveCover(); saveCoverAdj(); }
  function cvSizeNow() {
    const t = RE.slideCover(coverCtxLive()).els.find(function (e) { return e.type === 'text' && e.cvLine === selCover; });
    return t ? t.size : 0;
  }
  function cvSetLine(patch) {
    if (selCover == null) return;
    const adj = clone(coverAdjNow());
    while (adj.length <= selCover) adj.push({});
    adj[selCover] = Object.assign({}, adj[selCover], patch);
    setCoverAdj(adj);
  }
  function cvSizeTo(v) { if (selCover != null && v > 0) cvSetLine({ size: Math.min(90, Math.max(12, Math.round(v))) }); }
  function decorateCover() {
    const prev = $('#coverPrev');
    if (!prev) return;
    if (selCover != null && !$('.el-text[data-line="' + selCover + '"]', prev)) selCover = null;
    $$('.el-text[data-line]', prev).forEach(function (d) { d.classList.toggle('cv-on', +d.getAttribute('data-line') === selCover); });
    ['#cvMinus', '#cvPlus', '#cvSize', '#cvReset'].forEach(function (s) { const e = $(s); if (e) e.disabled = selCover == null; });
    const inp = $('#cvSize');
    if (inp && document.activeElement !== inp) inp.value = selCover == null ? '' : Math.round(cvSizeNow());
  }
  function onCoverPointerDown(ev) {
    const d = ev.target.closest && ev.target.closest('.el-text[data-line]');
    if (!d) { if (selCover != null) { selCover = null; decorateCover(); } return; }
    const i = +d.getAttribute('data-line'), wasSel = selCover === i;
    selCover = i; decorateCover();
    // จอสัมผัส: แตะครั้งแรก = เลือกเท่านั้น (ยังเลื่อนหน้าจอได้) เลือกแล้วจึงลาก
    if (ev.button !== 0 || (ev.pointerType !== 'mouse' && !wasSel)) return;
    ev.preventDefault();
    const k = 20 / $('#coverPrev .slide').getBoundingClientRect().width;
    const x0 = ev.clientX, y0 = ev.clientY, a0 = Object.assign({ dx: 0, dy: 0 }, coverAdjNow()[i] || {});
    const cl = function (v, m) { return Math.round(Math.min(m, Math.max(-m, v)) * 1000) / 1000; };
    let moved = false;
    const move = function (e) {
      if (e.pointerId !== ev.pointerId) return;
      if (!moved && Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 4) return;   // คลิกเฉย ๆ ไม่ถือว่าลาก
      moved = true;
      cvSetLine({ dx: cl(a0.dx + (e.clientX - x0) * k, 20), dy: cl(a0.dy + (e.clientY - y0) * k, 12) });
    };
    const end = function (e) {
      if (e.pointerId !== ev.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  function renderCoverPreview() {
    // ระหว่างพิมพ์ ใช้ข้อความในช่อง (ยังไม่ทันบันทึกก็ไม่ย้อนกลับเป็นค่าเก่า)
    const bt = $('#badgeText');
    drawCover(bt && bt === document.activeElement ? RE.slideCover(coverCtxLive()) : coverSpec());
    const t = $('#endText');
    drawEnd(endSpec(t && t === document.activeElement ? t.value : null));
  }
  function renderProblemPreviews() {
    problems().forEach(function (pr) {
      const el = $('[data-probprev="' + pr.id + '"]');
      if (!el) return;
      const specs = problemSpecs(pr);
      el.innerHTML = specs.map(function (s) { return slideHtml(s); }).join('');
      decorateImgBoxes(pr, el, specs);
    });
  }
  /* ---------------- ลากกรอบรูปหน้าปัญหา (แบบ Microsoft Office) ----------------
     คลิกรูป = เลือก · ลากกลางรูป = ย้าย · ลากมุม = ย่อ/ขยายคงสัดส่วน · ลากขอบ = ปรับกว้างหรือสูง
     เก็บที่ problems[].points[].imgBox = { x, y, w, h } (นิ้วบนสไลด์) ; หลายรูปในจุดเดียว = ปรับทั้งชุด */
  let selImg = null;     // id ของจุดที่เลือกรูปอยู่
  let skipZoom = false;  // การคลิกครั้งนี้ใช้เลือก/ยกเลิกเลือกรูป ไม่ต้องขยายสไลด์
  function decorateImgBoxes(pr, el, specs) {
    const card = el.closest('.card');
    (pr.points || []).forEach(function (pt, i) {
      const spec = specs[Math.floor(i / 3)], b = spec && spec.boxes[i % 3], tb = spec && spec.tboxes[i % 3];
      const btn = card && $('[data-ptid="' + pt.id + '"] [data-imgreset]', card);
      if (btn) btn.classList.toggle('hidden', !pt.imgBox && !pt.textBox);
      const slideEl = el.children[Math.floor(i / 3)];
      const add = function (kind, r, hs, title) {
        const d = document.createElement('div');
        d.className = 'img-box' + (kind === 'txt' ? ' txt-box' : '') + (selImg === pt.id + ':' + kind ? ' on' : '');
        d.title = title;
        d.style.cssText = 'left:' + (r.x / 20 * 100) + '%;top:' + (r.y / 11.25 * 100) + '%;width:' + (r.w / 20 * 100) + '%;height:' + (r.h / 11.25 * 100) + '%';
        d.innerHTML = hs.map(function (h) { return '<i data-h="' + h + '"></i>'; }).join('');
        d.__img = { pid: pr.id, ptid: pt.id, kind: kind, box: r };
        slideEl.appendChild(d);
      };
      if (b && b.photos) add('img', b, ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'], 'คลิกแล้วลากเพื่อย้ายหรือย่อ/ขยายรูป');
      if (tb && tb.has) add('txt', tb, ['w', 'e'], 'คลิกแล้วลากเพื่อย้ายข้อความ · ลากขอบซ้าย/ขวาเพื่อปรับความกว้าง');
    });
  }
  // กรอบใหม่หลังลาก: h = มุม/ขอบที่ลาก ('' = ย้าย) · dx, dy = ระยะลาก (นิ้ว)
  function draggedBox(s, h, dx, dy, L) {
    const top = L.top;
    const clamp = function (v, lo, hi) { return Math.min(Math.max(v, lo), Math.max(lo, hi)); };
    let l = s.x, t = s.y, r = s.x + s.w, b = s.y + s.h;
    if (!h) return { x: clamp(l + dx, L.x0, L.x1 - s.w), y: clamp(t + dy, top, L.bottom - s.h), w: s.w, h: s.h };
    const west = h.indexOf('w') >= 0, east = h.indexOf('e') >= 0, north = h.indexOf('n') >= 0, south = h.indexOf('s') >= 0;
    if (h.length === 2) {   // มุม: คงสัดส่วน มุมตรงข้ามอยู่กับที่
      const kx = (s.w + (west ? -dx : dx)) / s.w, ky = (s.h + (north ? -dy : dy)) / s.h;
      const max = Math.min((west ? r - L.x0 : L.x1 - l) / s.w, (north ? b - top : L.bottom - t) / s.h);
      const k = Math.min(max, Math.max(Math.abs(kx - 1) > Math.abs(ky - 1) ? kx : ky, L.minW / s.w, L.minH / s.h));
      const w = s.w * k, hh = s.h * k;
      return { x: west ? r - w : l, y: north ? b - hh : t, w: w, h: hh };
    }
    if (west) l = clamp(l + dx, L.x0, r - L.minW);
    if (east) r = clamp(r + dx, l + L.minW, L.x1);
    if (north) t = clamp(t + dy, top, b - L.minH);
    if (south) b = clamp(b + dy, t + L.minH, L.bottom);
    return { x: l, y: t, w: r - l, h: b - t };
  }
  function selectImg(key) {
    selImg = key;
    $$('.img-box').forEach(function (d) { d.classList.toggle('on', !!d.__img && d.__img.ptid + ':' + d.__img.kind === key); });
  }
  function onImgPointerDown(ev) {
    const d = ev.target.closest && ev.target.closest('.img-box');
    skipZoom = !!(d || selImg);
    if (!d || !d.__img) { if (selImg) selectImg(null); return; }
    const info = d.__img, key = info.ptid + ':' + info.kind, wasSel = selImg === key;
    selectImg(key);
    // จอสัมผัส: แตะครั้งแรก = เลือกเท่านั้น (ยังเลื่อนหน้าจอได้) เลือกแล้วจึงลาก
    if (ev.button !== 0 || (ev.pointerType !== 'mouse' && !wasSel)) return;
    ev.preventDefault();
    const h = ev.target.getAttribute('data-h') || '', k = 20 / d.parentNode.getBoundingClientRect().width;
    const x0 = ev.clientX, y0 = ev.clientY, mk = S.mk;
    let box = null;
    const apply = function () {
      const list = clone(problems());
      const pr = list.find(function (x) { return x.id === info.pid; });
      const pt = pr && (pr.points || []).find(function (x) { return x.id === info.ptid; });
      if (!pt || S.mk !== mk) return null;
      if (info.kind === 'txt') pt.textBox = { x: box.x, y: box.y, w: box.w }; else pt.imgBox = box;
      setProbDraft(list);
      return list;
    };
    const move = function (e) {
      if (e.pointerId !== ev.pointerId) return;
      if (!box && Math.abs(e.clientX - x0) + Math.abs(e.clientY - y0) < 4) return;   // คลิกเฉย ๆ ไม่ถือว่าลาก
      const P = RE.PROB_IMG, lim = info.kind === 'txt'
        ? { x0: P.x0, x1: P.x1, top: 0.15, bottom: P.bottom, minW: 3, minH: info.box.h }
        : { x0: P.x0, x1: P.x1, top: Math.min(info.box.minTop, P.bottom - P.minH), bottom: P.bottom, minW: P.minW, minH: P.minH };
      const n = draggedBox(info.box, h, (e.clientX - x0) * k, (e.clientY - y0) * k, lim);
      box = {};
      ['x', 'y', 'w', 'h'].forEach(function (f) { box[f] = Math.round(n[f] * 1000) / 1000; });
      if (apply()) renderProblemPreviews();
    };
    const end = function (e) {
      if (e.pointerId !== ev.pointerId) return;
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      const list = box && apply();
      if (list) saveProblemsLater(list);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  }
  document.addEventListener('pointerdown', onImgPointerDown);
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && selImg) selectImg(null); });

  /* ======================================================================
     ④ แผน-ผล
     ====================================================================== */
  function readPlanForm(fy) {
    const base = clone(planOf(fy) || {});
    const p = $('[data-panel="plan"]');
    if (!$('[data-pg]', p)) return base;
    base.groups = {}; base.carryGroups = {};
    $$('[data-pg]', p).forEach(function (i) { base.groups[i.getAttribute('data-pg')] = numIn(i.value); });
    $$('[data-cg]', p).forEach(function (i) { base.carryGroups[i.getAttribute('data-cg')] = numIn(i.value); });
    base.carryMk = $('#carryMk').value;
    if ($('#upBody')) { const u = readUnitPrices(); if (!u.bad.length) base.unitPrices = u.prices; }
    return base;
  }
  /* ---------- แท็บย่อย "ราคาต่อหน่วย" (ราคาต่อหน่วยของแขวง รายปีงบ) ---------- */
  // รหัสงานและหน่วยมาจากฐานข้อมูลกลาง (แก้ที่หน้านี้ไม่ได้) — กรอกได้เฉพาะราคา
  // อ่านตาราง → { prices, bad: [ข้อความแถวที่ราคาไม่ถูกต้อง] } · ช่องราคาว่าง = ไม่มีราคา
  function readUnitPrices() {
    const out = { prices: {}, bad: [] };
    $$('#upBody tr[data-key]').forEach(function (tr) {
      const v = $('[data-price]', tr).value.trim(), key = tr.getAttribute('data-key');
      if (!v) return;
      const price = numIn(v);
      if (price > 0) out.prices[key] = price; else out.bad.push('ราคาของ ' + key.replace('|', ' ') + ' ไม่ถูกต้อง');
    });
    return out;
  }
  // มีแถวที่อ่านไม่ได้ → ไม่บันทึก (ไม่ให้แถวนั้นหายเงียบ ๆ)
  function unitPricesOk() {
    const bad = $('#upBody') ? readUnitPrices().bad : [];
    if (bad.length) toast('ราคาต่อหน่วย: ' + bad.slice(0, 3).join(' · '), 'err', 7000);
    return !bad.length;
  }
  // แถวของตาราง: ทุกรหัสงานที่มีหน่วยนับในฐานข้อมูลกลาง (1 แถวต่อ 1 หน่วย) แม้ยังไม่มีราคา
  // ราคาที่บันทึกไว้แต่ไม่ตรงกับฐานข้อมูลกลาง แสดงท้ายตาราง (ลบช่องราคาแล้วบันทึก = เอาออก) ไม่ให้หายเงียบ ๆ
  function unitPriceList(prices) {
    let codes = [];
    try { if (window.CNMaster && CNMaster.workCodes) codes = CNMaster.workCodes(); } catch (e) { /* อ่านฐานกลางไม่ได้ */ }
    const used = {}, rows = [];
    codes.slice().sort(function (a, b) { return String(a.code).localeCompare(String(b.code)); }).forEach(function (w) {
      (w.units || []).forEach(function (u) {
        const key = w.code + '|' + String(u).replace(/\s/g, '');
        used[key] = true;
        rows.push({ key: key, code: String(w.code), unit: u, name: String(w.name || '').trim() });
      });
    });
    const extra = Object.keys(prices || {}).filter(function (k) { return !used[k]; }).sort().map(function (k) {
      const p = k.split('|');
      return { key: k, code: p[0], unit: p[1] || '', name: '', extra: true };
    });
    return { rows: rows, extra: extra, hasMaster: rows.length > 0 };
  }
  function unitPriceRows(prices) {
    const list = unitPriceList(prices);
    let group = '';
    const row = function (r) {
      return '<tr data-key="' + esc(r.key) + '"><td class="c-code"><span class="code-tag">' + esc(r.code) + '</span></td>' +
        '<td class="up-name">' + (r.extra && list.hasMaster ? '<span class="pill warn">ไม่ตรงกับฐานข้อมูลกลาง</span>' : esc(r.name)) + '</td>' +
        '<td class="c-unit">' + esc(r.unit) + '</td>' +
        '<td><input type="text" inputmode="decimal" class="num" data-price aria-label="ราคาต่อหน่วย ' + esc(r.code + ' ' + r.unit) + '" placeholder="—" value="' + esc(fmtIn((prices || {})[r.key])) + '" disabled></td></tr>';
    };
    return list.rows.map(function (r) {
      const g = RE.groupOf(r.code);
      const head = g !== group ? '<tr class="up-group"><td colspan="4">' + esc(g + ' ' + RE.groupName(g)) + '</td></tr>' : '';
      group = g;
      return head + row(r);
    }).join('') + list.extra.map(row).join('');
  }
  function unitPriceCard(fy, plan, can) {
    const hasMaster = unitPriceList({}).hasMaster;
    return '<div class="card" style="max-width:1100px;margin-left:auto;margin-right:auto"><div class="card-head"><h2>ราคาต่อหน่วยของแขวง ปีงบประมาณ ' + fy + '</h2><div class="sp"></div>' +
      (can ? '<button type="button" class="btn btn-primary" id="upEdit">แก้ไขราคา</button><button type="button" class="btn hidden" id="upCancel">ยกเลิก</button><button type="button" class="btn btn-primary hidden" id="savePrices">บันทึกราคา</button>' : '<span class="pill info">แก้ไขได้เฉพาะเจ้าของระบบ/ผู้ดูแลระบบ</span>') + '</div>' +
      (hasMaster ? '' : '<p><span class="pill warn">ยังอ่านรหัสงานจากฐานข้อมูลกลางไม่ได้</span></p>') +
      '<div class="tbl-wrap"><table class="tbl tbl-price"><thead><tr><th class="c-code">รหัสงาน</th><th>ชื่องาน</th><th class="c-unit">หน่วย</th><th class="c-price">บาท / หน่วย</th></tr></thead>' +
      '<tbody id="upBody">' + unitPriceRows(plan.unitPrices) + '</tbody></table></div></div>';
  }
  // ช่องราคาล็อกไว้ ต้องกด "แก้ไขราคา" ก่อนจึงพิมพ์ได้ · ยกเลิก = คืนค่าที่บันทึกไว้
  function bindUnitPrices() {
    if (!$('#upEdit')) return;
    const setEdit = function (on) {
      $('#upBody').classList.toggle('editing', on);
      $$('#upBody [data-price]').forEach(function (i) { i.disabled = !on; });
      $('#upEdit').classList.toggle('hidden', on);
      $('#upCancel').classList.toggle('hidden', !on);
      $('#savePrices').classList.toggle('hidden', !on);
    };
    $('#upEdit').onclick = function () { setEdit(true); };
    $('#upCancel').onclick = function () {
      $$('#upBody [data-price]').forEach(function (i) { i.value = i.defaultValue; });
      setEdit(false);
    };
  }
  function numIn(v) { const n = Number(String(v).replace(/,/g, '')); return isFinite(n) ? n : 0; }
  function renderPlan() {
    const p = $('[data-panel="plan"]');
    const fy = RE.fyOf(S.mk);
    const plan = planOf(fy) || {};
    const can = FBL.isPrivileged();
    const dis = can ? '' : ' disabled';
    const months = RE.fyMonths(fy);
    const carryIdx = plan.carryMk ? RE.fyIndex(plan.carryMk) : -1;
    const cum = RE.cumulative(plan, S.records, S.mk);
    // แท็บย่อย: แผน-ผล (หน้าหลัก: แผนและผลตามกลุ่มงาน + ตัวอย่างสไลด์) · แผน-ผลรายเดือน (ตารางกลุ่มงาน × 12 เดือน) · ราคาต่อหน่วย
    const sub = S.planSub === 'price' || S.planSub === 'monthly' ? S.planSub : 'plan';
    const subBtn = function (k, t) { return '<button type="button" data-subtab="' + k + '"' + (sub === k ? ' class="on"' : '') + ' aria-pressed="' + (sub === k) + '">' + t + '</button>'; };
    let h = '<div class="seg plan-sub">' + subBtn('plan', 'แผน-ผล') + subBtn('monthly', 'แผน-ผลรายเดือน') + subBtn('price', 'ราคาต่อหน่วย') + '</div>' +
      '<div data-sub="monthly"' + (sub === 'monthly' ? '' : ' class="hidden"') + '>' +
      // แบบ D: ตารางแผน-ผลรายเดือนตามกลุ่มงาน (อ่านอย่างเดียว) — วาดใน renderPlanPreview
      '<div class="card" style="max-width:1100px;margin-left:auto;margin-right:auto"><div class="card-head"><h2>แผน-ผลรายเดือน ตามกลุ่มงาน ปีงบ ' + fy + '</h2><div class="sp"></div><span class="muted small">หน่วย: บาท · ช่องส้ม = เดือนที่ทำรายงาน</span></div>' +
      '<div id="planMatrix"></div></div>' +
      '</div>' +
      '<div data-sub="plan"' + (sub === 'plan' ? '' : ' class="hidden"') + '>' +
      '<div class="card" style="max-width:1100px;margin-left:auto;margin-right:auto"><div class="card-head"><h2>แผนงบประมาณบำรุงปกติ ปีงบประมาณ ' + fy + '</h2><div class="sp"></div>' +
      (can ? '' : '<span class="pill info">แก้ไขได้เฉพาะเจ้าของระบบ/ผู้ดูแลระบบ</span>') +
      planSetupBtnHtml(plan) +
      (can ? '<button class="btn btn-primary" id="savePlan">บันทึกแผน</button>' : '') + '</div>' +
      // ค่า "ผลสะสมยกมาถึงเดือน" แก้ในโมดัลตั้งค่าแผน — เก็บไว้ในช่องซ่อนให้ readPlanForm อ่านได้เหมือนเดิม
      '<input type="hidden" id="carryMk" value="' + esc(plan.carryMk || '') + '">' +
      '<div><h3 style="margin-bottom:8px">แผนและผลตามกลุ่มงาน</h3><div class="tbl-wrap"><table class="tbl tbl-plan"><colgroup><col class="c1"><col><col><col></colgroup><tr><th>กลุ่มงาน</th><th class="num">แผน (บาท)</th><th class="num">ผลสะสมยกมา</th><th class="num">ผลสะสม ณ ' + esc(RE.mkShort(S.mk)) + '</th></tr>';
    RE.GROUPS.forEach(function (g) {
      h += '<tr><td><span class="pill" style="background:#' + g.color + ';color:#fff">' + g.code + '</span> ' + esc(g.name) + '</td>' +
        '<td><input type="text" inputmode="decimal" class="num" data-pg="' + g.code + '" value="' + esc(fmtIn((plan.groups || {})[g.code])) + '"' + dis + '></td>' +
        '<td><input type="text" inputmode="decimal" class="num" data-cg="' + g.code + '" value="' + esc(fmtIn((plan.carryGroups || {})[g.code])) + '"' + (can && carryIdx >= 0 ? '' : ' disabled') + '></td>' +
        '<td class="num"><span class="res-box" data-res="' + g.code + '">' + RE.fmt(cum.groups[g.code] || 0) + '</span></td></tr>';
    });
    h += '<tr class="tot"><td>รวม</td><td class="num" id="planTot">' + RE.fmt(cum.planTotal) + '</td><td></td><td class="num"><span class="res-box" id="resTot">' + RE.fmt(cum.resultTotal) + '</span></td></tr></table></div>' +
      '</div></div>' +
      // ตัวอย่าง 3 หน้าเรียงบนลงล่าง (ตามลำดับในไฟล์ PowerPoint) — ภาพใหญ่ ตรวจง่าย
      '<div class="card" style="max-width:1100px;margin-left:auto;margin-right:auto"><h3 style="margin-bottom:10px">ตัวอย่างหน้าที่ 1: สรุปผลงานบำรุงปกติ ประจำเดือน</h3><div id="planPrev0"></div></div>' +
      '<div class="card" style="max-width:1100px;margin-left:auto;margin-right:auto"><h3 style="margin-bottom:10px">ตัวอย่างหน้าที่ 2: แผน-ผล ตามรหัสงาน</h3><div id="planPrev1"></div>' +
      '<div style="margin-top:12px"><button class="btn btn-pmgr" id="planBannerBtn" title="เปลี่ยนรูปแบนเนอร์ด้านล่างของหน้านี้ และเลือกจุดกึ่งกลางของรูป (ลบรูปที่เลือก = กลับไปใช้รูปเดิมของระบบ)">' + PHOTO_EDIT_ICON + 'แนบภาพรายงาน' + (photosOf('planbanner').length ? ' (เปลี่ยนรูปแล้ว)' : '') + '</button></div></div>' +
      '<div class="card" style="max-width:1100px;margin-left:auto;margin-right:auto"><h3 style="margin-bottom:10px">ตัวอย่างหน้าที่ 3: ความก้าวหน้าการใช้งบประมาณ</h3><div id="planPrev2"></div>' +
      budgetBoxHtml(cum, plan, can) +
      '</div></div>' +
      '<div data-sub="price"' + (sub === 'price' ? '' : ' class="hidden"') + '>' + unitPriceCard(fy, plan, can) + '</div>';
    p.innerHTML = h;
    // สลับแท็บย่อยโดยไม่วาดใหม่ — ค่าที่พิมพ์ค้างไว้ทั้งสองแท็บไม่หาย
    $$('[data-subtab]', p).forEach(function (b) {
      b.onclick = function () {
        S.planSub = b.getAttribute('data-subtab');
        $$('[data-subtab]', p).forEach(function (x) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); });
        $$('[data-sub]', p).forEach(function (x) { x.classList.toggle('hidden', x.getAttribute('data-sub') !== S.planSub); });
      };
    });
    bindUnitPrices();
    bindBudgetBox(p);
    $('#planBannerBtn').onclick = function () { openPhotoMgr('planbanner', 'จัดการรูปแบนเนอร์ หน้าแผน-ผล', function () { return { name: '' }; }); };
    const savePct = debounce(function () { run(function () { return saveReport({ budgetPct: budgetPct() }); }); }, 700);
    ['#budgetPctPlan', '#budgetPctResult'].forEach(function (id) {
      const el = $(id);
      el.addEventListener('input', function () {
        const auto = el.value.trim() === '';
        el.setAttribute('data-auto', auto ? '1' : '0');
        const tag = el.closest('.bud-tile').querySelector('.auto-tag');
        if (tag) tag.hidden = !auto;
        savePct();
      });
      el.addEventListener('blur', function () { renderPlanPreview(); });   // ว่าง = เติมค่าอัตโนมัติคืน
    });
    renderPlanPreview();
    p.oninput = function (e) { if (!e.target.closest('[data-sub="price"]')) renderPlanPreview(); };
    $('#planSetup').onclick = function () { openPlanSetup(fy, plan, can, months); };
    const save = function (okMsg) {
      return function () {
        if (!unitPricesOk()) return;
        const d = readPlanForm(fy);
        // วาดใหม่ (ล็อกช่องราคาคืน) เมื่อบันทึกสำเร็จเท่านั้น — ไม่สำเร็จ ค่าที่พิมพ์ยังอยู่
        run(function () { return FBL.set('plans', String(fy), Object.assign(d, { fy: fy, updatedAt: FBL.nowIso(), updatedBy: FBL.user.name })).then(renderPlan); }, okMsg);
      };
    };
    if ($('#savePlan')) $('#savePlan').onclick = save('บันทึกแผนแล้ว');
    if ($('#savePrices')) $('#savePrices').onclick = save('บันทึกราคาแล้ว');
  }
  // โมดัลตั้งค่าแผน (ไอคอนมุมบนขวาของการ์ดแผน-ผล): นำเข้าไฟล์แผนรายปี + ผลสะสมยกมาจากระบบแขวง
  async function openPlanSetup(fy, plan, can, months) {
    const dis = can ? '' : ' disabled';
    const h = '<div class="ps-sec"><h4>แผนรายปี</h4>' + planImportHtml(plan, can) + '</div>' +
      '<div class="ps-sec"><h4>ข้อมูลก่อนเริ่มใช้ระบบนี้</h4><label class="f">มีผลสะสมจากระบบแขวงถึงเดือน</label>' +
      '<select id="psCarryMk" class="carry-sel"' + dis + '><option value="">ไม่มี — เริ่มใช้ระบบตั้งแต่ ต.ค. (ต้นปีงบ)</option>' +
      months.map(function (m) { return '<option value="' + m + '"' + (m === plan.carryMk ? ' selected' : '') + '>' + RE.mkLabel(m) + '</option>'; }).join('') + '</select></div>';
    const v = await modal({
      title: 'ตั้งค่าแผน ปีงบ ' + fy, html: h,
      cancel: can ? 'ยกเลิก' : 'ปิด', ok: can ? 'บันทึก' : false,
      read: function (bg) { return { carryMk: $('#psCarryMk', bg).value }; },
      onOpen: function (bg, close) {
        const b = $('#planXlsx', bg);
        if (b) b.onclick = function () { close(false); pickFiles('.xlsx', false, function (fs) { if (fs[0]) importPlanXlsx(fs[0]); }); };
      }
    });
    if (!v || v.carryMk === (plan.carryMk || '')) return;
    if (!unitPricesOk()) return;
    $('#carryMk').value = v.carryMk;
    const d = readPlanForm(fy);
    run(function () { return FBL.set('plans', String(fy), Object.assign(d, { fy: fy, updatedAt: FBL.nowIso(), updatedBy: FBL.user.name })).then(renderPlan); }, 'บันทึกแล้ว');
  }
  // ไอคอนตั้งค่าแผน + จุดสถานะ (เขียว = นำเข้าแผนรายปีแล้ว, ส้ม = ยังไม่ได้นำเข้า)
  function planSetupBtnHtml(plan) {
    const ok = !!plan.monthlySource;
    return '<button type="button" class="btn ps-btn" id="planSetup" title="ตั้งค่าแผน: นำเข้าไฟล์แผนรายปี · ผลสะสมยกมา" aria-label="ตั้งค่าแผน">' +
      '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' +
      '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5"/><path d="M12 18v-6"/><path d="M9 15l3-3 3 3"/></svg>' +
      '<i class="ps-dot ' + (ok ? 'ok' : 'warn') + '"></i></button>';
  }
  // นำเข้ารายงานแผน-ผลของแขวง: แผน → แผนรายกลุ่ม, ผล → "ผลสะสมยกมา" ถึงเดือนที่เลือกอยู่
  // (เดือนถัดไประบบคำนวณต่อจาก Export_CSV ที่นำเข้าในแท็บ ①)
  async function importPlanReport(f, text) {
    let r;
    try { r = RE.parsePlanReport(text); } catch (e) { toast(e.message || String(e), 'err'); return; }
    const fy = RE.fyOf(S.mk), upto = RE.fyIndex(S.mk);
    const warn = [];
    ['plan', 'result'].forEach(function (k) {
      const t = r.fileTotal[k], mine = k === 'plan' ? r.planTotal : r.resultTotal;
      if (t != null && Math.abs(t - mine) > 1) warn.push('ยอด' + (k === 'plan' ? 'แผน' : 'ผล') + 'รวมกลุ่มงาน ' + RE.fmt(mine) + ' ไม่ตรงกับแถว "รวม" ในไฟล์ ' + RE.fmt(t));
    });
    const csvMonths = RE.fyMonths(fy).slice(0, upto + 1).filter(function (m) { return S.records.some(function (x) { return x.mk === m; }); });
    let h = '<p>ไฟล์ <b>' + esc(f.name) + '</b> — ผลในไฟล์จะถือเป็น <b>ผลสะสมตั้งแต่ ต.ค. ถึง ' + esc(RE.mkLabel(S.mk)) + '</b> (ปีงบ ' + fy + ')</p>' +
      '<div class="tbl-wrap"><table class="tbl"><tr><th>กลุ่มงาน</th><th class="num">แผน (บาท)</th><th class="num">ผลสะสม (บาท)</th><th class="num">ผล/แผน</th></tr>';
    RE.GROUPS.forEach(function (g) {
      const pv = r.plan[g.code], rv = r.result[g.code];
      h += '<tr><td>' + g.code + ' ' + esc(g.name) + '</td><td class="num">' + RE.fmt(pv) + '</td><td class="num">' + RE.fmt(rv) + '</td><td class="num">' + (pv ? RE.fmt(rv / pv * 100) + '%' : '—') + '</td></tr>';
    });
    h += '<tr class="tot"><td>รวม</td><td class="num">' + RE.fmt(r.planTotal) + '</td><td class="num">' + RE.fmt(r.resultTotal) + '</td><td class="num">' + (r.planTotal ? RE.fmt(r.resultTotal / r.planTotal * 100) + '%' : '—') + '</td></tr></table></div>';
    if (warn.length) h += '<p class="small" style="color:#B03A2E">⚠ ' + warn.map(esc).join('<br>⚠ ') + '</p>';
    h += '<p class="small muted">ถ้าไฟล์นี้ไม่ใช่ข้อมูลถึงเดือน ' + esc(RE.mkLabel(S.mk)) + ' ให้กดยกเลิก แล้วเปลี่ยนเดือนด้านบนก่อน</p>';
    if (csvMonths.length) h += '<p class="small muted">เดือน ' + csvMonths.map(RE.mkShort).join(', ') + ' มีผลงานจาก Export_CSV อยู่แล้ว — ยอดแผน-ผลจะใช้ตัวเลขจากไฟล์นี้แทน (ข้อมูลผลงานรายไฟล์ไม่ถูกลบ)</p>';
    if (!await modal({ title: 'นำเข้ารายงานแผน-ผล', html: h, ok: 'บันทึกแผน-ผล', wide: true })) return;
    const d = readPlanForm(fy);
    d.groups = r.plan;
    d.carryMk = S.mk;
    d.carryGroups = r.result;
    delete d.pct; delete d.carryCum;   // ช่องแผน-ผลสะสมรายเดือนเลิกใช้แล้ว
    d.planSource = { file: f.name, mk: S.mk, importedAt: FBL.nowIso(), importedBy: FBL.user.name };
    run(function () { return FBL.set('plans', String(fy), Object.assign(d, { fy: fy, updatedAt: FBL.nowIso(), updatedBy: FBL.user.name })); }, 'อัปเดตแผน-ผลจากไฟล์แล้ว').then(renderAll);
  }
  function planBannerImg() { const b = photosOf('planbanner')[0]; return b ? photoSpec(b) : null; }
  function budgetImg() { const b = photosOf('budget')[0]; return b ? photoSpec(b) : null; }
  // ใส่สไลด์กราฟที่ระบบวาดได้เมื่อมีแผนงบ และมี % แผนรายเดือนหรือผลสะสมอย่างน้อย 1 ค่า
  function budgetChartOk(plan, cum) {
    if (!plan || !cum.planTotal) return false;
    const sr = RE.budgetSeries(plan, cum, budgetPct());
    return sr.plan.concat(sr.result).some(function (v) { return v != null; });
  }
  // % แผน/ผลสะสมที่พิมพ์ทับเอง/อ่านจากรูปกราฟ (เก็บในรายงานของเดือน) — ช่องที่กำลังแก้อยู่มาก่อนค่าที่บันทึกไว้
  // ช่องที่แสดงค่าอัตโนมัติ (data-auto="1") ไม่นับเป็นค่าที่แก้เอง → คืน '' ให้ระบบคำนวณจากแผนรายเดือน/ผลในระบบ
  function budgetPct() {
    const r = rep().budgetPct || {};
    const val = function (id, v) {
      const el = $(id);
      if (!el) return v == null ? '' : String(v);
      return el.getAttribute('data-auto') === '1' ? '' : el.value.replace(/[,%\s]/g, '');
    };
    return { plan: val('#budgetPctPlan', r.plan), result: val('#budgetPctResult', r.result) };
  }
  // ค่าอัตโนมัติของช่องแผนสะสม/ผลสะสม (เดือนรายงาน) จากแผนรายเดือนและผลสะสมในระบบ
  function budgetAutoPct(plan, cum) {
    const sr = RE.budgetSeries(plan || {}, cum, null);
    const f = function (v) { return v == null ? '' : RE.fmt(v).replace(/,/g, ''); };
    return { plan: f(sr.curPlan), result: f(sr.curResult) };
  }
  // ช่องว่าง = กลับเป็นค่าอัตโนมัติ · พิมพ์ค่า = ค่าที่แก้เอง
  function refreshBudgetAuto(plan, cum) {
    const au = budgetAutoPct(plan, cum);
    [['#budgetPctPlan', au.plan], ['#budgetPctResult', au.result]].forEach(function (x) {
      const el = $(x[0]);
      if (!el) return;
      if (el.value.trim() === '') el.setAttribute('data-auto', '1');
      if (el.getAttribute('data-auto') === '1' && document.activeElement !== el) el.value = x[1];
      const tag = el.closest('.bud-tile').querySelector('.auto-tag');
      if (tag) tag.hidden = el.getAttribute('data-auto') !== '1';
    });
  }
  // ส่วนต่าง แผน-ผล คำนวณอัตโนมัติจาก % ที่อ่านได้จากรูปกราฟ (แก้ค่าเองได้) → { title, sub, cls }
  function budgetDiffInfo(planTotal) {
    // ช่องแผนสะสม/ผลสะสมว่าง = ใช้ % แผนของเดือนนี้จากตารางรายเดือน และผลสะสมที่ระบบคำนวณ
    const fy = RE.fyOf(S.mk), pl = readPlanForm(fy);
    const sr = RE.budgetSeries(pl, RE.cumulative(pl, S.records, S.mk), budgetPct());
    const a = sr.curPlan == null ? NaN : sr.curPlan, b = sr.curResult == null ? NaN : sr.curResult;
    if (!isFinite(a) || !isFinite(b)) return { title: 'ยังไม่มี % แผนของเดือนนี้', sub: 'นำเข้าไฟล์แผนรายปี (แท็บย่อย แผน-ผล) หรือแนบรูปกราฟให้ระบบอ่านค่า', cls: '' };
    const d = Math.round((b - a) * 100) / 100;
    if (d === 0) return { title: 'ผลเท่ากับแผน', sub: '', cls: 'eq' };
    return { title: 'ผล' + (d > 0 ? 'มากกว่า' : 'น้อยกว่า') + 'แผน ' + RE.fmt(Math.abs(d)) + ' %', sub: '', cls: d > 0 ? 'up' : 'down' };
  }
  function budgetDiffHtml(planTotal) {
    const i = budgetDiffInfo(planTotal);
    return '<div class="bud-diff ' + i.cls + '"><b>' + esc(i.title) + '</b>' + (i.sub ? '<span>' + esc(i.sub) + '</span>' : '') + '</div>';
  }
  // ช่องแนบรูปกราฟความก้าวหน้า (ปุ่ม "แนบภาพรายงาน" แบบเดียวกับหน้า 2 + ค่าที่อ่านได้ + ส่วนต่างอัตโนมัติ)
  // ช่องนำเข้าไฟล์แผนรายปี (แท็บย่อย "แผน-ผล")
  function planImportHtml(plan, can) {
    const src = plan.monthlySource;
    return '<div class="plan-imp">' +
      (can ? '<button class="btn btn-primary" id="planXlsx">นำเข้าไฟล์แผนรายปี</button>' : '') +
      '<span class="muted small">แบบฟอร์มแผนบำรุงปกติ รายปี-รายเดือน-รายสายทาง (.xlsx) — ปีละครั้ง ระบบอ่านแผนรายเดือนของทุกรหัสงานให้เอง</span><div class="sp"></div>' +
      (src ? '<span class="pill ok" title="' + esc(src.file || '') + '">นำเข้าแล้ว · ' + (src.codes || 0) + ' รหัสงาน · ' + RE.fmt(src.total || 0) + ' บาท</span>' : '<span class="pill warn">ยังไม่ได้นำเข้าแผนรายเดือน</span>') +
      '</div>';
  }
  // ตารางแบบ D: กลุ่มงาน × 12 เดือน (แถวแผน/ผลคู่กัน) + รวมรายเดือน + % สะสม
  function planMatrixHtml(plan, cum) {
    const pm = RE.planMonthByGroup(plan);
    const rm = RE.resultMonthByGroup(plan, S.records, S.mk);
    const sr = RE.budgetSeries(plan, cum, budgetPct());
    const up = cum.upto, ci = rm.carryIdx;
    const cc = function (i, extra) { const c = (i === up ? 'cur ' : '') + (i > up ? 'fut ' : '') + (extra || ''); return c ? ' class="' + c.trim() + '"' : ''; };
    const money = function (v) { return v == null ? '—' : v ? RE.fmt(v) : '-'; };
    let h = '';
    if (!pm) h += '<p class="pill warn" style="display:inline-block;margin-bottom:10px">ยังไม่ได้นำเข้าไฟล์แผนรายปี — แถวแผนรายเดือนจะว่าง (นำเข้าที่แท็บย่อย "แผน-ผล")</p>';
    h += '<div class="tbl-wrap"><table class="tbl tbl-mx"><tr><th>กลุ่มงาน</th><th></th>' +
      cum.months.map(function (m, i) { return '<th' + cc(i) + '>' + esc(RE.mkShort(m)) + '</th>'; }).join('') + '<th>รวมทั้งปี</th></tr>';
    const resTot = new Array(12).fill(null);
    RE.GROUPS.forEach(function (g) {
      const pv = pm ? pm[g.code] || new Array(12).fill(0) : null;
      const rv = rm.groups[g.code] || new Array(12).fill(null);
      const pSum = pv ? pv.reduce(function (s, v) { return s + v; }, 0) : Number((plan.groups || {})[g.code]) || 0;
      h += '<tr class="p"><td rowspan="2" class="gname"><span class="pill" style="background:#' + g.color + ';color:#fff">' + g.code + '</span><span class="gn">' + esc(g.name) + '</span></td><td class="k">แผน</td>' +
        cum.months.map(function (m, i) { return '<td' + cc(i) + '>' + (pv ? money(pv[i]) : '') + '</td>'; }).join('') + '<td><b>' + RE.fmt(pSum) + '</b></td></tr>';
      h += '<tr class="r"><td class="k">ผล</td>' + cum.months.map(function (m, i) {
        const v = rv[i];
        if (v != null) resTot[i] = (resTot[i] || 0) + v;
        if (i === ci) return '<td' + cc(i, 'carry') + ' title="ผลสะสมยกมา (ตั้งแต่ ต.ค. ถึงเดือนนี้)">' + RE.fmt(v || 0) + '*</td>';
        const low = v != null && pv && pv[i] > 0 && v < pv[i];
        // ผล 0 ในเดือนที่มีแผน แสดง 0.00 สีแดง (ขีด "-" สีจางมองไม่เห็นว่าขาด)
        return '<td' + cc(i, low ? 'neg' : '') + '>' + (low && !v ? '0.00' : money(v)) + '</td>';
      }).join('') + '<td>' + RE.fmt(cum.groups[g.code] || 0) + '</td></tr>';
    });
    const mt = RE.planMonthTotals(plan);
    h += '<tr class="tot"><td>รวมรายเดือน</td><td class="k">แผน</td>' + cum.months.map(function (m, i) { return '<td' + cc(i) + '>' + (mt ? RE.fmt(mt[i]) : '') + '</td>'; }).join('') +
      '<td>' + RE.fmt(mt ? mt.reduce(function (s, v) { return s + v; }, 0) : cum.planTotal) + '</td></tr>';
    h += '<tr class="tot"><td></td><td class="k">ผล</td>' + cum.months.map(function (m, i) { return '<td' + cc(i) + '>' + (resTot[i] == null ? '—' : RE.fmt(resTot[i]) + (i === ci ? '*' : '')) + '</td>'; }).join('') +
      '<td>' + RE.fmt(cum.resultTotal) + '</td></tr>';
    h += '<tr class="tot"><td>แผนสะสม %</td><td class="k"></td>' + sr.plan.map(function (v, i) { return '<td' + cc(i, 'pl') + '>' + (v == null ? '' : RE.fmt(v)) + '</td>'; }).join('') + '<td></td></tr>';
    h += '<tr class="tot"><td>ผลสะสม %</td><td class="k"></td>' + sr.result.map(function (v, i) { return '<td' + cc(i, 'rs') + '>' + (v == null ? '—' : RE.fmt(v)) + '</td>'; }).join('') + '<td></td></tr>';
    h += '</table></div><p class="small muted" style="margin:8px 0 0">ผลสีแดง = ต่ำกว่าแผนของเดือนนั้น' + (ci >= 0 ? ' · * = ผลสะสมยกมาจากระบบแขวง (รวมตั้งแต่ ต.ค.)' : '') + '</p>';
    // แผนรายเดือนรวมไม่ตรงกับแผนรายกลุ่มที่บันทึกไว้
    if (pm) {
      const diff = RE.GROUPS.filter(function (g) { return Math.abs(pm[g.code].reduce(function (s, v) { return s + v; }, 0) - (Number((plan.groups || {})[g.code]) || 0)) > 1; });
      if (diff.length) h += '<p class="small" style="color:#B03A2E;margin:4px 0 0">⚠ แผนรายเดือนรวมทั้งปีไม่ตรงกับแผนรายกลุ่มในแท็บย่อย แผน-ผล: ' + diff.map(function (g) { return g.code; }).join(', ') + '</p>';
    }
    return h;
  }
  // นำเข้าไฟล์ Excel แผนรายปี → แผนรายเดือนรายรหัสงาน (monthlyPlan) + แผนทั้งปีรายกลุ่ม (groups)
  async function importPlanXlsx(f) {
    if (!FBL.isPrivileged()) { toast('นำเข้าแผนได้เฉพาะเจ้าของระบบ/ผู้ดูแลระบบ', 'err'); return; }
    let r;
    try { r = await RE.parsePlanXlsx(await f.arrayBuffer()); } catch (e) { toast(e.message || String(e), 'err', 7000); return; }
    const fy = RE.fyOf(S.mk);
    if (r.fy && r.fy !== fy) { toast('ไฟล์นี้เป็นแผนปีงบ ' + r.fy + ' แต่กำลังดูปีงบ ' + fy + ' — เปลี่ยนเดือนด้านบนก่อน', 'err', 8000); return; }
    const cur = planOf(fy) || {};
    const byG = RE.planMonthByGroup({ monthlyPlan: Object.keys(r.codes).reduce(function (o, c) { o[c] = r.codes[c].months; return o; }, {}) });
    let h = '<p>ไฟล์ <b>' + esc(f.name) + '</b> — ' + Object.keys(r.codes).length + ' รหัสงาน</p>' +
      '<div class="tbl-wrap"><table class="tbl"><tr><th>กลุ่มงาน</th><th class="num">แผนทั้งปีในไฟล์</th><th class="num">แผนในระบบตอนนี้</th></tr>';
    RE.GROUPS.forEach(function (g) {
      const nv = byG[g.code].reduce(function (s, v) { return s + v; }, 0), ov = Number((cur.groups || {})[g.code]) || 0;
      h += '<tr><td>' + g.code + ' ' + esc(g.name) + '</td><td class="num">' + RE.fmt(nv) + '</td><td class="num"' + (Math.abs(nv - ov) > 1 ? ' style="color:#B03A2E"' : '') + '>' + RE.fmt(ov) + '</td></tr>';
    });
    h += '<tr class="tot"><td>รวม</td><td class="num">' + RE.fmt(r.total) + '</td><td class="num">' + RE.fmt(RE.cumulative(cur, [], S.mk).planTotal) + '</td></tr></table></div>';
    if (r.budget && Math.abs(r.budget - r.total) > 1) h += '<p class="small" style="color:#B03A2E">⚠ แผนรวมในไฟล์ ' + RE.fmt(r.total) + ' ไม่เท่ากับงบประมาณที่ระบุในไฟล์ ' + RE.fmt(r.budget) + '</p>';
    h += '<p class="small muted">บันทึกแล้วแผนทั้งปีรายกลุ่มจะใช้ตัวเลขจากไฟล์นี้ · ผลสะสมยกมาไม่เปลี่ยน</p>';
    if (!await modal({ title: 'นำเข้าแผนรายปี ปีงบ ' + fy, html: h, ok: 'บันทึกแผน', wide: true })) return;
    const d = readPlanForm(fy);
    d.monthlyPlan = {};
    Object.keys(r.codes).forEach(function (c) { d.monthlyPlan[c] = r.codes[c].months; });
    d.groups = {};
    RE.GROUPS.forEach(function (g) { d.groups[g.code] = Math.round(byG[g.code].reduce(function (s, v) { return s + v; }, 0) * 100) / 100; });
    delete d.planPct; delete d.resultPct;   // ช่อง % รายเดือนแบบกรอกเองเลิกใช้ (ใช้แผนจากไฟล์แทน)
    d.monthlySource = { file: f.name, codes: Object.keys(r.codes).length, total: r.total, importedAt: FBL.nowIso(), importedBy: FBL.user.name };
    run(function () { return FBL.set('plans', String(fy), Object.assign(d, { fy: fy, updatedAt: FBL.nowIso(), updatedBy: FBL.user.name })); }, 'นำเข้าแผนรายปีแล้ว').then(renderAll);
  }
  function pctTile(id, label, own, auto) {
    const isAuto = own === '';
    return '<div class="bud-tile"><label class="f">' + label + ' <span class="auto-tag"' + (isAuto ? '' : ' hidden') + '>อัตโนมัติ</span></label><div class="bud-in">' +
      '<input type="text" inputmode="decimal" id="' + id + '" data-auto="' + (isAuto ? '1' : '0') + '" value="' + esc(isAuto ? auto : own) + '" placeholder="—" title="คำนวณอัตโนมัติจากแผนรายเดือนและผลในระบบ — พิมพ์ทับเพื่อแก้เอง ลบให้ว่าง = กลับเป็นค่าอัตโนมัติ"><i>%</i></div></div>';
  }
  function budgetBoxHtml(cum, plan, can) {
    const has = photosOf('budget').length > 0, b = photoMgrBudgetName();
    const r = rep().budgetPct || {}, s = function (v) { return v == null ? '' : String(v); };
    const bp = { plan: s(r.plan), result: s(r.result) }, au = budgetAutoPct(plan, cum);
    return '<p class="small muted" style="margin:10px 0 0">' + (has ? 'แนบรูปกราฟไว้ — สไลด์ใช้รูปที่แนบ (ลบรูป = ใช้กราฟที่ระบบวาด)' : 'สไลด์ใช้กราฟที่ระบบวาดจากแผนรายเดือน — ถ้าต้องการใช้รูปกราฟจากระบบของกรมแทน กดแนบภาพรายงาน') + '</p>' +
      '<div class="bud-box" data-pdrop-budget="1">' +
      '<div class="bud-head"><button class="btn btn-pmgr" id="budPick" title="แนบรูปกราฟ (รูปใหม่จะแทนรูปเดิม) หรือลากรูปมาวางในกรอบนี้">' + PHOTO_EDIT_ICON + 'แนบภาพรายงาน</button>' +
      (has ? '<span class="pill ok">แนบรูปแล้ว' + (b ? ' · ' + esc(b) : '') + '</span><span style="margin-left:auto;display:flex;gap:10px"><button class="btn" id="budReread" title="อ่านตัวเลขจากรูปที่แนบไว้ใหม่อีกครั้ง">อ่านค่าจากรูปใหม่</button><button class="btn btn-danger" id="budRemove">ลบรูป</button></span>' : '') +
      '</div>' +
      '<div style="height:12px"></div>' +
      '<div class="bud-tiles">' +
      pctTile('budgetPctPlan', 'แผนสะสม', bp.plan, au.plan) +
      pctTile('budgetPctResult', 'ผลสะสม', bp.result, au.result) +
      '<div class="bud-tile bud-tile-diff"><label class="f">ส่วนต่าง แผน-ผล</label><div id="budDiff">' + budgetDiffHtml(cum && cum.planTotal) + '</div></div>' +
      '</div>' +
      '</div>';
  }
  function photoMgrBudgetName() { const b = photosOf('budget')[0]; return b && b.name ? b.name : ''; }
  function bindBudgetBox(p) {
    const box = $('[data-pdrop-budget]', p);
    box.ondragover = function (e) { e.preventDefault(); box.classList.add('over'); };
    box.ondragleave = function () { box.classList.remove('over'); };
    box.ondrop = function (e) { e.preventDefault(); box.classList.remove('over'); addBudgetImage(Array.prototype.slice.call(e.dataTransfer.files)); };
    $('#budPick').onclick = function () { pickFiles('image/*', false, addBudgetImage); };
    if ($('#budReread')) $('#budReread').onclick = function () {
      const ph = photosOf('budget')[0];
      if (!ph) return;
      FBL.photoBytes(ph.__id).then(function (bytes) { return readBudgetPct(new Blob([bytes], { type: 'image/jpeg' })); })
        .catch(function (e) { toast(e.message || String(e), 'err'); });
    };
    if ($('#budRemove')) $('#budRemove').onclick = async function () {
      const ph = photosOf('budget');
      if (await confirmBox('ลบรูปกราฟ?', '<p>ลบออกจากรายงาน (ย้ายไปถังขยะ — เจ้าของ/ผู้ดูแลตรวจก่อนลบจริง)</p>', 'ลบรูป', true))
        run(function () { return FBL.setDeleted('photos', ph.map(function (x) { return x.__id; }), true); });
    };
  }
  // ใส่รูปกราฟ: บันทึกรูป + อ่าน % แผน/ผลจากรูปแล้วกรอก 2 บรรทัดให้ (อ่านจากไฟล์ต้นฉบับที่คมกว่ารูปที่ย่อแล้ว)
  function addBudgetImage(files) {
    const f = files.filter(function (x) { return /^image\//.test(x.type) || /\.(jpe?g|png|webp)$/i.test(x.name); })[0];
    if (!f) { toast('ไม่พบไฟล์รูปภาพ', 'err'); return; }
    addPhotos([f], 'budget', { single: true });
    readBudgetPct(f);
  }
  // อ่าน % แผน/ผลสะสมจากรูป (ไฟล์ต้นฉบับหรือรูปที่แนบไว้) แล้วกรอกช่อง + บันทึก → ส่วนต่างคำนวณเอง
  function readBudgetPct(f) {
    const t = toast('กำลังอ่านตัวเลขจากรูปกราฟ…', '', 120000);
    return RE.readBudgetChart(f).then(function (v) {
      t.remove();
      if (!v) { toast('อ่านตัวเลข % แผน/ผล จากรูปไม่ได้ — พิมพ์ในช่องแผนสะสม/ผลสะสมเองได้', 'err', 7000); return; }
      const pv = { plan: RE.fmt(v.plan).replace(/,/g, ''), result: RE.fmt(v.result).replace(/,/g, '') };
      if ($('#budgetPctPlan')) {
        [['#budgetPctPlan', pv.plan], ['#budgetPctResult', pv.result]].forEach(function (x) {
          const el = $(x[0]); el.value = x[1]; el.setAttribute('data-auto', '0');
          const tag = el.closest('.bud-tile').querySelector('.auto-tag'); if (tag) tag.hidden = true;
        });
        renderPlanPreview();
      }
      return saveReport({ budgetPct: pv }).then(function () {
        toast('อ่านได้: แผน ' + RE.fmt(v.plan) + '% · ผล ' + RE.fmt(v.result) + '% · ' + budgetDiffInfo(0).title + ' — ตรวจเทียบกับรูปอีกครั้ง', 'ok', 8000);
      });
    }).catch(function (e) { t.remove(); console.error(e); toast(e.message || String(e), 'err'); });
  }
  function fmtIn(v) { return v == null || v === '' ? '' : RE.fmt(v); }
  function renderPlanPreview() {
    const fy = RE.fyOf(S.mk);
    const plan = readPlanForm(fy);
    const cum = RE.cumulative(plan, S.records, S.mk);
    if ($('#planTot')) $('#planTot').textContent = RE.fmt(cum.planTotal);
    if ($('#resTot')) $('#resTot').textContent = RE.fmt(cum.resultTotal);
    RE.GROUPS.forEach(function (g) { const c = $('[data-res="' + g.code + '"]'); if (c) c.textContent = RE.fmt(cum.groups[g.code] || 0); });
    if ($('#planPrev0')) {
      const aggs = RE.aggregate(monthRecords());
      $('#planPrev0').innerHTML = aggs.length ? slideHtml(RE.slideMonthSummary(S.mk, aggs)) : '<p class="muted">ยังไม่มีผลงานของเดือน ' + esc(RE.mkLabel(S.mk)) + ' — นำเข้า Export_CSV ในแท็บ ① ก่อน</p>';
    }
    if ($('#planPrev1')) $('#planPrev1').innerHTML = slideHtml(RE.slidePlan(S.mk, plan, cum, planBannerImg()));
    if ($('#planPrev2')) $('#planPrev2').innerHTML = slideHtml(RE.slideBudget(S.mk, plan, cum, budgetImg(), budgetPct()));
    if ($('#budDiff')) $('#budDiff').innerHTML = budgetDiffHtml(cum.planTotal);
    if ($('#planMatrix')) $('#planMatrix').innerHTML = planMatrixHtml(plan, cum);
    refreshBudgetAuto(plan, cum);
  }

  /* ======================================================================
     ⑤ ส่งออก PowerPoint
     ====================================================================== */
  function buildSpecs() {
    const r = rep();
    const aggs = aggr(monthRecords());
    const fy = RE.fyOf(S.mk);
    const plan = planOf(fy);
    const cum = RE.cumulative(plan || {}, S.records, S.mk);
    const specs = [coverSpec()];
    slideAggs(aggs).forEach(function (a) {
      if ((r.exclude || {})[a.code]) return;
      specs.push(workSpec(a));
    });
    if (aggs.length) specs.push(RE.slideMonthSummary(S.mk, aggs));
    if (plan && cum.planTotal > 0) specs.push(RE.slidePlan(S.mk, plan, cum, planBannerImg()));
    if (budgetImg() || budgetChartOk(plan, cum)) specs.push(RE.slideBudget(S.mk, plan || {}, cum, budgetImg(), budgetPct()));
    (r.problems || []).forEach(function (pr) { problemSpecs(pr).forEach(function (s) { specs.push(s); }); });
    specs.push(endSpec());
    return specs;
  }
  function defaultFileName() {
    // ใช้เดือนประชุม (เดือนถัดไป) — รายงานเดือน ส.ค. 69 → ชื่อไฟล์ ก.ย. 69, ธ.ค. 69 → ม.ค. 70
    return 'ม.เชิงเนิน รายงานเดือน ' + RE.mkShort(RE.nextMk(S.mk)) + '.pptx';
  }
  function renderExport() {
    const p = $('[data-panel="export"]');
    const r = rep();
    const recs = monthRecords();
    const aggs = slideAggs(aggr(recs)).filter(function (a) { return !(r.exclude || {})[a.code]; });
    const noPhoto = aggs.filter(function (a) { return !photosOf('work:' + a.code).length; });
    const fy = RE.fyOf(S.mk);
    const plan = planOf(fy);
    const planOk = plan && RE.cumulative(plan, S.records, S.mk).planTotal > 0;
    const probPts = (r.problems || []).reduce(function (s, pr) { return s + (pr.points || []).length; }, 0);
    const monthPhotos = S.photos.filter(function (x) { return x.mk === S.mk; });
    const ck = function (ok, txt, warn) { return '<li>' + (ok ? '✅' : warn ? '⚠️' : '⬜') + ' ' + txt + '</li>'; };
    const specs = buildSpecs();
    let h = '<div class="card"><div class="card-head"><h2>ส่งออกไฟล์ PowerPoint · เดือน ' + esc(RE.mkLabel(S.mk)) + '</h2></div><div class="grid2"><div><ul class="check" style="list-style:none;padding:0;margin:0">' +
      ck(recs.length, 'นำเข้าผลงาน ' + recs.length + ' ไฟล์') +
      ck(!noPhoto.length, noPhoto.length ? 'รหัสงานที่ยังไม่มีรูป: ' + noPhoto.map(function (a) { return a.code; }).join(', ') : 'ทุกรหัสงานมีรูปครบ', true) +
      ck(true, photosOf('cover').length ? 'หน้าปก: ใช้รูปที่เลือก' : 'หน้าปก: ใช้รูปเริ่มต้น') +
      ck(true, photosOf('end').length ? 'หน้าปิดท้าย: ใช้รูปที่เลือก' : 'หน้าปิดท้าย: ใช้รูปเริ่มต้น') +
      ck(planOk, planOk ? 'มีแผนงบประมาณปี ' + fy + ' (ใส่สไลด์สรุปแผน-ผล)' : 'ยังไม่มีแผนงบปี ' + fy + ' — ข้ามสไลด์แผน-ผล (นำเข้าได้ที่แท็บ ④)', true) +
      (function () {
        if (budgetImg()) return ck(true, 'กราฟความก้าวหน้า: ใช้รูปที่แนบไว้');
        const c = RE.cumulative(plan || {}, S.records, S.mk);
        if (!budgetChartOk(plan, c)) return ck(false, 'ยังไม่มีข้อมูลกราฟความก้าวหน้า — ข้ามสไลด์นี้ (นำเข้าไฟล์แผนรายปีที่แท็บ ④ → แผน-ผล)', true);
        const hasPlan = !!RE.planMonthTotals(plan);
        return ck(hasPlan, hasPlan ? 'กราฟความก้าวหน้า: ระบบวาดจากแผนรายเดือน' : 'กราฟความก้าวหน้า: ยังไม่ได้นำเข้าแผนรายเดือน (มีแต่เส้นผล — นำเข้าที่แท็บ ④ → แผน-ผล)', true);
      })() +
      ck(true, (r.problems || []).length ? 'ปัญหาอุปสรรค ' + r.problems.length + ' เรื่อง / ' + probPts + ' จุด' : 'ไม่มีปัญหาอุปสรรค (ไม่มีสไลด์หน้านี้)') +
      '</ul></div><div><label class="f">ชื่อไฟล์</label><input type="text" id="outName" value="' + esc(defaultFileName()) + '">' +
      '<div class="row" style="margin-top:12px"><button class="btn btn-gold" id="doExport"' + (recs.length ? '' : ' disabled') + '>⬇ ส่งออก PowerPoint (' + specs.length + ' สไลด์)</button>' +
      '<button class="btn" id="doPdf"' + (recs.length ? '' : ' disabled') + '>⬇ ส่งออก PDF</button></div>' +
      '<div id="expProg" class="hidden" style="margin-top:12px"><div class="progress"><div style="width:0"></div></div><div class="small muted" id="expTxt"></div></div>' +
      '<p class="small muted">ไฟล์ใช้ฟอนต์ Prompt เหมือนรายงานเดิม — เครื่องที่ใช้นำเสนอควรติดตั้งฟอนต์ Prompt ไว้ · กราฟในไฟล์เป็นกราฟของ PowerPoint แก้ตัวเลขต่อได้</p></div></div></div>' +
      '<div class="card"><div class="card-head"><h2>ตัวอย่างสไลด์ทั้งหมด</h2></div><div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(300px,1fr));gap:14px">' +
      specs.map(function (s, i) { return '<div style="min-width:0"><div class="small muted" title="' + (i + 1) + '. ' + esc(s.title) + '" style="margin-bottom:4px;height:1.5em;line-height:1.5em;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">' + (i + 1) + '. ' + esc(s.title) + '</div>' + slideHtml(s) + '</div>'; }).join('') + '</div></div>' +
      '<div class="card"><div class="card-head"><h2>ล้างรูปของเดือนนี้</h2></div><p>ในระบบมีรูปของเดือนนี้ <b>' + monthPhotos.length + '</b> รูป ' +
      '(ประมาณ ' + RE.fmt(monthPhotos.reduce(function (s, x) { return s + (x.size || 0); }, 0) / 1048576, 1) + ' MB) — เมื่อส่งออกและนำเสนอเรียบร้อยแล้วลบได้ หรือระบบจะถามให้ลบตอนเริ่มเดือนใหม่</p>' +
      '<button class="btn btn-danger" id="clearPhotos"' + (monthPhotos.length && FBL.isPrivileged() ? '' : ' disabled') + '>ลบรูปทั้งหมดของเดือนนี้</button>' + (FBL.isPrivileged() ? '' : '<p class="small muted" style="margin-top:8px">ลบรูปได้เฉพาะเจ้าของระบบหรือผู้ดูแลระบบ</p>') + '</div>';
    p.innerHTML = h;
    // เริ่มโหลดรูปจาก Drive เงียบ ๆ ตั้งแต่เปิดแท็บนี้ — พอกดส่งออกรูปส่วนใหญ่จะพร้อมแล้ว
    if (FBL.photoStore === 'drive' && !S.exporting) FBL.prefetchPhotos(photoIdsOf(specs));
    $('#doExport').onclick = doExport;
    $('#doPdf').onclick = doPdf;
    $('#clearPhotos').onclick = async function () {
      if (await confirmBox('ลบรูปทั้งหมดของเดือนนี้?', '<p>' + monthPhotos.length + ' รูปจะถูกลบจากระบบ — ส่งออกไฟล์ PowerPoint เก็บไว้แล้วใช่ไหม?</p><p class="small muted">ตัวเลขผลงานไม่ถูกลบ</p>', 'ลบรูป', true))
        run(function () { return FBL.deletePhotos(monthPhotos.map(function (x) { return x.__id; })); }, 'ลบรูปแล้ว');
    };
  }
  function photoIdsOf(specs) {
    const ids = [];
    specs.forEach(function (s) { (s.els || []).forEach(function (e) { if (e.type === 'photo' && ids.indexOf(e.id) < 0) ids.push(e.id); }); });
    return ids;
  }
  // ส่งออก PDF: วาดสไลด์ทั้งหมดด้วยตัวแสดงตัวอย่างเดียวกับหน้าจอ แล้วเปิดหน้าต่างพิมพ์ของเบราว์เซอร์ → เลือก "บันทึกเป็น PDF"
  async function doPdf() {
    if (S.exporting) return;
    S.exporting = true;
    const btn = $('#doPdf');
    btn.disabled = true;
    $('#expProg').classList.remove('hidden');
    const bar = $('#expProg .progress>div');
    const specs = buildSpecs();
    const urls = {}, made = [];
    const oldTitle = document.title;
    try {
      const ids = photoIdsOf(specs);
      $('#expTxt').textContent = 'กำลังโหลดรูป ' + ids.length + ' รูป…';
      const got = await FBL.prefetchPhotos(ids, function (n, total) {
        bar.style.width = Math.round(n / total * 70) + '%';
        $('#expTxt').textContent = 'กำลังโหลดรูป… ' + n + '/' + total + ' รูป';
      });
      ids.forEach(function (id, i) {
        if (!got[i]) return;
        const u = URL.createObjectURL(new Blob([got[i]], { type: 'image/jpeg' }));
        urls[id] = u; made.push(u);
      });
      $('#expTxt').textContent = 'กำลังจัดหน้า PDF…';
      let root = $('#printRoot');
      if (!root) { root = document.createElement('div'); root.id = 'printRoot'; document.body.appendChild(root); }
      root.innerHTML = specs.map(function (s) { return slideHtml(s, urls); }).join('');
      // รอให้รูปพื้นหลังทุกใบโหลดเสร็จก่อนพิมพ์
      const srcs = [];
      root.querySelectorAll('[style*="url("]').forEach(function (el) { const m = /url\(["']?([^"')]+)/.exec(el.getAttribute('style')); if (m) srcs.push(m[1]); });
      root.querySelectorAll('img').forEach(function (im) { srcs.push(im.src); });
      await Promise.all(srcs.map(function (u) { return new Promise(function (res) { const im = new Image(); im.onload = im.onerror = res; im.src = u; }); }));
      if (document.fonts && document.fonts.ready) await document.fonts.ready;
      bar.style.width = '100%';
      let name = ($('#outName').value.trim() || defaultFileName()).replace(/\.pptx$/i, '');
      document.title = name;   // ชื่อไฟล์ PDF เริ่มต้นในหน้าต่างพิมพ์
      document.body.classList.add('printing');
      const done = function () {
        window.removeEventListener('afterprint', done);
        document.body.classList.remove('printing');
        document.title = oldTitle;
        root.innerHTML = '';
        made.forEach(function (u) { URL.revokeObjectURL(u); });
      };
      window.addEventListener('afterprint', done);
      $('#expTxt').textContent = 'เปิดหน้าต่างพิมพ์แล้ว — เลือกเครื่องพิมพ์เป็น "บันทึกเป็น PDF" (Save as PDF) แล้วกดบันทึก';
      window.print();
    } catch (e) {
      console.error(e);
      document.body.classList.remove('printing');
      document.title = oldTitle;
      $('#expTxt').textContent = 'ส่งออก PDF ไม่สำเร็จ: ' + (e.message || e);
      toast(e.message || String(e), 'err');
    } finally { S.exporting = false; btn.disabled = false; }
  }
  async function doExport() {
    if (S.exporting) return;
    S.exporting = true;
    const btn = $('#doExport');
    btn.disabled = true;
    $('#expProg').classList.remove('hidden');
    const specs = buildSpecs();
    const bar = $('#expProg .progress>div');
    let step = 0;
    try {
      const ids = photoIdsOf(specs);
      if (ids.length && FBL.photoStore === 'drive') {
        $('#expTxt').textContent = 'กำลังโหลดรูป ' + ids.length + ' รูปจาก Google Drive…';
        await FBL.prefetchPhotos(ids, function (n, total) {
          bar.style.width = Math.round(n / total * 40) + '%';
          $('#expTxt').textContent = 'กำลังโหลดรูปจาก Google Drive… ' + n + '/' + total + ' รูป';
        });
      }
      const logo = emblem();
      const pptx = await RE.buildPptx(specs.map(function (s) { return RE.withLogo(s, logo); }), FBL.photoBytes, function (msg) {
        step++; bar.style.width = Math.min(95, 40 + step / specs.length * 55) + '%'; $('#expTxt').textContent = msg;
      });
      $('#expTxt').textContent = 'กำลังรวมไฟล์…';
      let name = $('#outName').value.trim() || defaultFileName();
      if (!/\.pptx$/i.test(name)) name += '.pptx';
      await pptx.writeFile({ fileName: name, compression: true });
      bar.style.width = '100%';
      $('#expTxt').textContent = 'เสร็จแล้ว — ไฟล์ "' + name + '" อยู่ในโฟลเดอร์ดาวน์โหลด';
      toast('ส่งออกไฟล์เรียบร้อย', 'ok');
    } catch (e) {
      console.error(e);
      $('#expTxt').textContent = 'ส่งออกไม่สำเร็จ: ' + (e.message || e);
      toast(e.message || String(e), 'err');
    } finally { S.exporting = false; btn.disabled = false; }
  }

  /* ======================================================================
     ตั้งค่า (ทีม / พื้นที่รูป)
     ====================================================================== */
  /* สมุดชื่อล็อกอิน (แผน 6) — เจ้าของระบบกดย้ายครั้งเดียว
     หน้าล็อกอินเปิดดูได้โดยไม่ต้องล็อกอิน จึงอ่านได้เฉพาะ "ชื่อ → อีเมลสังเคราะห์" จากสมุดชื่อ (login_directory)
     หลังย้าย ตารางรายชื่อทีม (มีสถานะเจ้าของ/ผู้ดูแล) จะอ่านได้เฉพาะสมาชิกที่ล็อกอินแล้ว — ระหว่างย้ายไม่มีใครล็อกอินไม่ได้ */
  async function renderDirNotice() {
    const box = $('#dirNotice');
    if (!box || !FBL.user || !FBL.user.isOwner || FBL.demo || !FBL.loginDirStatus) return;
    let st;
    try { st = await FBL.loginDirStatus(); } catch (e) { box.innerHTML = ''; return; }
    if (!$('#dirNotice')) return;
    const bad = st.missing.length + st.extra.length;
    if (st.ready && !bad) { box.innerHTML = ''; return; }
    const why = !st.ready
      ? 'ยังไม่ได้ย้ายรายชื่อไปสมุดชื่อล็อกอิน — ตอนนี้คนนอกที่เปิดหน้านี้ยังเห็นว่าใครเป็นเจ้าของ/ผู้ดูแลระบบ กดปุ่มด้านล่างครั้งเดียวเพื่อย้าย (ไม่กระทบการล็อกอินของใคร)'
      : 'สมุดชื่อล็อกอินไม่ตรงกับรายชื่อทีม ' + bad + ' ชื่อ (' + st.missing.concat(st.extra).join(', ') + ') — กดซิงก์เพื่อให้ตรงกัน';
    box.innerHTML = '<div class="demo-note" style="margin-top:12px">⚠ ' + esc(why) + '<div style="margin-top:8px"><button class="btn btn-primary btn-sm" id="dirMigrate">' + (st.ready ? 'ซิงก์สมุดชื่อล็อกอิน' : 'ย้ายรายชื่อไปสมุดชื่อล็อกอิน') + '</button></div></div>';
    $('#dirMigrate').onclick = function () {
      $('#dirMigrate').disabled = true;
      run(function () { return FBL.migrateLoginDirectory(); }, 'ย้ายสมุดชื่อล็อกอินเรียบร้อยแล้ว').then(renderDirNotice);
    };
  }

  // ถังขยะ (ลบแบบซ่อน) — เจ้าหน้าที่ทั่วไปลบแล้วรายการเข้าถังขยะ เจ้าของ/ผู้ดูแลตรวจแล้วกู้คืนหรือลบจริงที่หน้าตั้งค่า
  function trashBodyHtml() {
    const recs = S.trash.records, phs = S.trash.photos;
    // วันที่ลบแสดงแบบ "15 ต.ค. 2569" ตามเวลาเครื่อง (deletedAt เก็บเป็น ISO)
    const thDay = function (v) {
      const d = new Date(v);
      if (isNaN(d.getTime())) return String(v).slice(0, 10);
      return d.getDate() + ' ' + RE.MONTHS_SHORT[d.getMonth()] + ' ' + (d.getFullYear() + 543);
    };
    const who = function (d) { return esc(d.deletedBy || '') + (d.deletedAt ? ' · ' + esc(thDay(d.deletedAt)) : ''); };
    // ปุ่มต้องห่อด้วย div — ใส่ class="row" (flex) ที่ td ตรงๆ จะทำให้ช่องหลุดออกนอกตาราง
    const acts = function (col, id) {
      return '<td style="white-space:nowrap"><div class="row" style="justify-content:flex-end"><button class="btn btn-sm" data-trs="' + col + ':' + esc(id) + '">กู้คืน</button><button class="btn btn-sm btn-danger" data-trd="' + col + ':' + esc(id) + '">ลบจริง</button></div></td>';
    };
    if (!recs.length && !phs.length) return '<p class="set-hint">ว่าง — ที่เจ้าหน้าที่กดลบจะมาอยู่ที่นี่</p>';
    let h = '';
    if (recs.length) {
      h += '<h3 style="margin:0 0 8px;font-size:15px">รายการผลงาน (' + recs.length + ')</h3><table class="tbl"><tr><th>ไฟล์</th><th>รหัส / ทล.</th><th>ลบโดย</th><th></th></tr>' + recs.map(function (r) {
        return '<tr><td>' + esc(r.file || '') + '</td><td>' + esc(r.code || '') + ' ทล.' + esc(r.route || '') + '</td><td class="small">' + who(r) + '</td>' + acts('records', r.__id) + '</tr>';
      }).join('') + '</table>';
    }
    if (phs.length) {
      h += '<h3 style="margin:12px 0 8px;font-size:15px">รูป (' + phs.length + ')</h3><table class="tbl"><tr><th>รูป</th><th>เดือน</th><th>ลบโดย</th><th></th></tr>' + phs.map(function (p) {
        return '<tr><td><img src="' + esc(p.thumb || '') + '" style="height:46px;border-radius:4px"></td><td>' + esc(RE.mkLabel(p.mk)) + '</td><td class="small">' + who(p) + '</td>' + acts('photos', p.__id) + '</tr>';
      }).join('') + '</table>';
    }
    return h;
  }
  // การ์ดถังขยะเต็มกว้าง: ชื่อ + จำนวนรอตรวจ + ปุ่มเปิดถังขยะ (รายการทั้งหมดอยู่ในหน้าต่างที่เปิดจากปุ่ม)
  function trashCardHtml() {
    if (!FBL.isPrivileged()) return '';
    const n = S.trash.records.length + S.trash.photos.length;
    return '<div class="card"><div class="trash-strip"><div class="section-title" style="margin:0">🗑 ถังขยะ</div>' +
      (n ? '<span class="count-chip red">รอตรวจ ' + n + ' รายการ</span>' : '<span class="count-chip gray">ว่าง</span>') +
      '<span style="flex:1"></span><button class="btn btn-outline" id="btnOpenTrash">เปิดถังขยะ</button></div></div>';
  }
  let trashBg = null;
  function refreshTrashModal() {
    if (!trashBg || !trashBg.isConnected) return;
    $('.modal-b', trashBg).innerHTML = trashBodyHtml();
    bindTrash(trashBg);
  }
  function openTrash() {
    modal({
      title: '🗑 ถังขยะ (รอตรวจก่อนลบจริง)', html: trashBodyHtml(), wide: true, ok: false, cancel: 'ปิด',
      onOpen: function (bg) { trashBg = bg; bindTrash(bg); }
    });
  }
  function bindTrash(p) {
    const find = function (v) { const a = v.split(':'); return { col: a[0], id: a.slice(1).join(':'), item: S.trash[a[0]].find(function (x) { return x.__id === a.slice(1).join(':'); }) }; };
    $$('[data-trs]', p).forEach(function (b) {
      b.onclick = async function () {
        const t = find(b.getAttribute('data-trs')); if (!t.item) return;
        await run(function () { return FBL.setDeleted(t.col, [t.id], false); }, 'กู้คืนแล้ว');
        t.item.deletedAt = null; t.item.deletedBy = '';
        S.trash[t.col] = S.trash[t.col].filter(function (x) { return x !== t.item; });
        if (!S[t.col].some(function (x) { return x.__id === t.id; })) S[t.col].push(t.item);
        if (t.col === 'photos') t.item.id = t.item.__id;
        renderAll(); renderSettings(); refreshTrashModal();
      };
    });
    $$('[data-trd]', p).forEach(function (b) {
      b.onclick = async function () {
        const t = find(b.getAttribute('data-trd')); if (!t.item) return;
        if (!await confirmBox('ลบจริง?', '<p>ลบถาวร กู้คืนไม่ได้อีก' + (t.col === 'photos' ? ' (ไฟล์รูปใน Drive ไปอยู่ถังขยะของ Drive 30 วัน)' : '') + '</p>', 'ลบจริง', true)) return;
        await run(function () { return t.col === 'photos' ? FBL.deletePhotos([t.id]) : FBL.del('records', t.id); }, 'ลบจริงแล้ว');
        S.trash[t.col] = S.trash[t.col].filter(function (x) { return x !== t.item; });
        renderSettings(); refreshTrashModal();
      };
    });
  }

  function renderSettings() {
    const p = $('[data-panel="settings"]');
    const team = FBL.team();
    const own = FBL.user.isOwner;
    let h = '<div class="card"><div class="section-title"><span>ผู้ใช้งานระบบ</span><span class="sp"></span>' +
      (own && !FBL.demo ? '<button class="btn btn-primary" id="nmAdd">+ เพิ่มเจ้าหน้าที่</button>' : '') + '</div>';
    if (FBL.demo) h += '<div class="demo-note">โหมดทดลอง — จัดการทีมได้หลังเชื่อมต่อ Firebase (ดูไฟล์ คู่มือติดตั้ง-อ่านก่อน.md)</div>';
    const canEdit = own && !FBL.demo;
    h += '<div class="tbl-wrap tm-tbl"><table class="tbl"><tr><th>ชื่อ</th><th>สิทธิ์</th>' + (canEdit ? '<th></th>' : '') + '</tr>' + team.map(function (t) {
      return '<tr><td>' + esc(t.name) + '</td><td>' + (t.isOwner ? '<span class="pill gold">👑 เจ้าของระบบ</span>' : t.isAdmin ? '<span class="pill info">🛡️ ผู้ดูแลระบบ</span>' : '<span class="pill gray">เจ้าหน้าที่</span>') + '</td>' +
        (canEdit ? '<td><span class="tm-acts">' + (t.isOwner ? '' : '<button class="btn btn-outline btn-sm" data-adm="' + esc(t.name) + '">' + (t.isAdmin ? 'ยกเลิกผู้ดูแล' : 'ตั้งเป็นผู้ดูแล') + '</button>') +
          '<button class="btn btn-outline btn-sm" data-rpw="' + esc(t.name) + '">ตั้งรหัสผ่านใหม่</button>' + (t.isOwner ? '' : '<button class="btn btn-danger btn-sm" data-rmm="' + esc(t.name) + '">ลบ</button>') + '</span></td>' : '') + '</tr>';
    }).join('') + '</table></div>';
    if (canEdit) h += '<div id="dirNotice"></div>';
    else if (!own) h += '<p class="set-hint" style="margin-top:10px">ติดต่อเจ้าของระบบเพื่อขอเพิ่มชื่อหรือรีเซ็ตรหัสผ่าน</p>';
    h += '</div>';
    const byMonth = {};
    S.photos.forEach(function (x) { const m = byMonth[x.mk] = byMonth[x.mk] || { n: 0, size: 0 }; m.n++; m.size += x.size || 0; });
    h += trashCardHtml();
    let totN = 0, totSize = 0;
    Object.keys(byMonth).forEach(function (m) { totN += byMonth[m].n; totSize += byMonth[m].size; });
    const routeN = window.CNMaster && CNMaster.routes ? CNMaster.routes().length : 0;
    h += '<div class="set-row"><div class="card"><div class="section-title">🖼 พื้นที่เก็บรูปชั่วคราว</div>' +
      '<div class="set-stats"><div><div class="n">' + totN + '<small>รูป</small></div><div class="l">รูปทั้งหมด</div></div>' +
      '<div><div class="n">' + RE.fmt(totSize / 1048576, 1) + '<small>MB</small></div><div class="l">ขนาดรวม</div></div></div>' +
      (Object.keys(byMonth).length ? '<table class="tbl set-tbl"><tr><th>เดือน</th><th class="num">รูป</th><th class="num">ขนาด</th><th></th></tr>' + Object.keys(byMonth).sort().map(function (m) {
        return '<tr><td>' + esc(RE.mkLabel(m)) + '</td><td class="num">' + byMonth[m].n + '</td><td class="num">' + RE.fmt(byMonth[m].size / 1048576, 1) + ' MB</td><td>' + (m === S.mk ? '<span class="small muted">เดือนปัจจุบัน</span>' : (FBL.isPrivileged() ? '<button class="btn btn-sm btn-danger" data-clr="' + m + '">ลบ</button>' : '')) + '</td></tr>';
      }).join('') + '</table>' : '<p class="set-hint">ไม่มีรูปในระบบ</p>') +
      (FBL.photoStore === 'drive' ? '' : '<p class="set-hint" style="margin-top:10px">Firebase แผนฟรีเก็บข้อมูลได้ 1 GB — รูปเดือนละ ~50 รูป ใช้ประมาณ 25–40 MB</p>') + '</div>';
    h += '<div class="card"><div class="section-title">ℹ️ เกี่ยวกับระบบ</div><dl class="set-kv">' +
      '<dt>ระบบ</dt><dd>รายงานประจำเดือน หมวดทางหลวงเชิงเนิน</dd>' +
      '<dt>รุ่น</dt><dd>1.0 <span class="set-hint">(26 ก.ย. 2569)</span></dd>' +
      '<dt>ฐานข้อมูล</dt><dd>' + (FBL.demo ? '<b>โหมดทดลอง (เก็บในเครื่องนี้)</b>' : 'Firebase Firestore') + '</dd>' +
      '<dt>ที่เก็บรูป</dt><dd>' + (FBL.photoStore === 'drive' ? 'Google Drive' : 'Firestore') + '</dd>' +
      '<dt>สายทาง</dt><dd>' + (routeN ? '<span class="set-dot"></span>จากฐานข้อมูลกลาง CN-Hub · เชื่อมต่อแล้ว (' + routeN + ' สาย)' : 'ยังไม่เชื่อมต่อ CN-Hub — ใช้ชื่อตอนสำรอง') + '</dd>' +
      '</dl></div></div>';
    p.innerHTML = h;
    renderDirNotice();
    const btnTrash = $('#btnOpenTrash');
    if (btnTrash) btnTrash.onclick = openTrash;
    $$('[data-clr]', p).forEach(function (b) {
      b.onclick = async function () {
        const m = b.getAttribute('data-clr');
        if (await confirmBox('ลบรูปของเดือน ' + RE.mkLabel(m) + '?', '', 'ลบ', true))
          run(function () { return FBL.deletePhotos(S.photos.filter(function (x) { return x.mk === m; }).map(function (x) { return x.__id; })); }, 'ลบแล้ว').then(renderSettings);
      };
    });
    if (!own || FBL.demo) return;
    $('#nmAdd').onclick = async function () {
      const v = await modal({
        title: 'เพิ่มเจ้าหน้าที่ใหม่',
        html: '<div class="set-form"><div class="field"><label class="f">ชื่อ-นามสกุล</label><input type="text" id="nmName"></div>' +
          '<div class="field"><label class="f">ตั้งรหัสผ่าน (8 ตัวขึ้นไป)</label><input type="password" id="nmPw"></div>' +
          '<label class="chk"><input type="checkbox" id="nmAdm"> ตั้งเป็นผู้ดูแลระบบ</label></div>',
        ok: 'บันทึก',
        read: function (bg) { return { name: $('#nmName', bg).value, pw: $('#nmPw', bg).value, adm: $('#nmAdm', bg).checked }; }
      });
      if (v) run(function () { return FBL.addMember(v.name, v.pw, v.adm); }, 'เพิ่มเจ้าหน้าที่แล้ว').then(renderSettings);
    };
    $$('[data-adm]', p).forEach(function (b) {
      b.onclick = function () { const t = team.find(function (x) { return x.name === b.getAttribute('data-adm'); }); run(function () { return FBL.setMemberAdmin(t.name, !t.isAdmin); }, 'บันทึกแล้ว').then(renderSettings); };
    });
    $$('[data-rmm]', p).forEach(function (b) {
      b.onclick = async function () { if (await confirmBox('ลบ ' + b.getAttribute('data-rmm') + ' ออกจากทีม?', '', 'ลบ', true)) run(function () { return FBL.removeMember(b.getAttribute('data-rmm')); }, 'ลบแล้ว').then(renderSettings); };
    });
    $$('[data-rpw]', p).forEach(function (b) {
      b.onclick = async function () {
        const pw = await modal({ title: 'ตั้งรหัสผ่านใหม่ให้ ' + b.getAttribute('data-rpw'), html: '<input type="password" id="rpw" placeholder="รหัสผ่านใหม่ (8 ตัวขึ้นไป)">', ok: 'บันทึก', read: function (bg) { return $('#rpw', bg).value; } });
        if (pw) run(function () { return FBL.resetMemberPassword(b.getAttribute('data-rpw'), pw); }, 'ตั้งรหัสผ่านใหม่แล้ว');
      };
    });
  }

  initLogin();
})();
