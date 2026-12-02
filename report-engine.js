/* ==========================================================================
   report-engine.js — ตัวประมวลผลรายงานประจำเดือน (ไม่ขึ้นกับหน้าจอ)
   - อ่านไฟล์ Export_CSV จากระบบของแขวง
   - สรุปตามรหัสงาน / กลุ่มงาน / แผน-ผลสะสม
   - ประมวลผลรูป: ย่อ, ภาพย่อ, หาจุดสำคัญ (smartcrop), ตรวจมืด/เบลอ, วันที่ถ่าย
   - ตัวจัดวางรูปอัตโนมัติ (เลือกแบบที่ครอปรูปน้อยที่สุด และคงลำดับเวลาถ่าย)
   - สร้าง "แบบร่างสไลด์" ที่ใช้ร่วมกันระหว่างหน้าตัวอย่างบนเว็บ และไฟล์ PowerPoint (PptxGenJS)
   หน่วยตำแหน่งบนสไลด์เป็นนิ้ว สไลด์ขนาด 20 × 11.25 นิ้ว (เท่าไฟล์รายงานเดิม)
   ========================================================================== */
(function () {
  'use strict';
  const RE = {};
  window.RE = RE;

  RE.SLIDE_W = 20;
  RE.SLIDE_H = 11.25;
  const FONT = 'Prompt';
  const NAVY = '001A6F';
  const RED = 'F7373E';
  const INK = '1A1A1A';

  RE.MONTHS = ['มกราคม', 'กุมภาพันธ์', 'มีนาคม', 'เมษายน', 'พฤษภาคม', 'มิถุนายน', 'กรกฎาคม', 'สิงหาคม', 'กันยายน', 'ตุลาคม', 'พฤศจิกายน', 'ธันวาคม'];
  RE.MONTHS_SHORT = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];

  RE.GROUPS = [
    { code: '21100', name: 'งานบำรุงรักษาผิวทางฯ', color: '1F7A8C' },
    { code: '21200', name: 'งานบำรุงรักษา ทางเท้าฯ', color: '3FA796' },
    { code: '21300', name: 'งานระบบระบายน้ำ สะพานฯ', color: '9BC53D' },
    { code: '21400', name: 'งานจราจรสงเคราะห์ฯ', color: '1F4E79' },
    { code: '21500', name: 'งานภูมิทัศน์ทางหลวง', color: 'B03A2E' },
    { code: '21600', name: 'งานสนับสนุนฯ', color: 'F4B400' }
  ];
  RE.groupOf = function (code) { return String(code).slice(0, 3) + '00'; };

  // หน่วยนับสำรอง — ใช้เฉพาะตอนอ่านฐานข้อมูลกลาง CN-Hub ไม่ได้
  // (ปกติหน่วยนับมาจากฐานข้อมูลกลาง แท็บรหัสงาน: CNMaster.unitsOf(code) ซึ่ง 1 รหัสงานอาจมีหลายหน่วย)
  RE.DEFAULT_UNITS = {
    '21112': 'ตร.ม.', '21114': 'ตร.ม.', '21131': 'ตร.ม.', '21311': 'ม.', '21322': 'ตร.ม.',
    '21422': 'ม.', '21521': 'ตร.ม.', '21522': 'ตร.ม.', '21530': 'ต้น', '21570': 'ตร.ม.', '21660': 'งาน'
  };
  // ชื่อตอนควบคุมสำรอง (ใช้เมื่ออ่านฐานข้อมูลกลาง CN-Hub ไม่ได้)
  const SECTION_FALLBACK = {
    '3/0503': 'ระยอง – กะเฉด', '36/0203': 'ทับมา – ปลวกเกตุ', '3139/0100': 'บ้านแลง – หาดใหญ่',
    '3574/0202': 'บ้านค่าย – ระยอง', '3575/0100': 'ทางเข้าบ้านค่าย'
  };

  /* ---------------- ตัวเลข / ข้อความ ---------------- */
  RE.fmt = function (n, d) {
    d = d === undefined ? 2 : d;
    const v = Number(n) || 0;
    return v.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
  };
  RE.fmtQty = function (n) {
    const v = Number(n) || 0;
    return RE.fmt(v, Math.round(v) === v ? 0 : 2);
  };
  RE.mkLabel = function (mk) {
    const p = String(mk || '').split('-');
    return p.length === 2 ? RE.MONTHS[Number(p[1]) - 1] + ' ' + p[0] : String(mk || '');
  };
  // เดือนถัดไป (ธ.ค. 2569 → ม.ค. 2570) — ใช้กับหน้าปก: รายงานเดือน ส.ค. นำเข้าประชุมเดือน ก.ย.
  RE.nextMk = function (mk) {
    const p = String(mk || '').split('-').map(Number);
    if (p.length !== 2 || !p[0] || !p[1]) return String(mk || '');
    return p[1] === 12 ? (p[0] + 1) + '-01' : p[0] + '-' + String(p[1] + 1).padStart(2, '0');
  };
  RE.mkShort = function (mk) {
    const p = String(mk || '').split('-');
    return p.length === 2 ? RE.MONTHS_SHORT[Number(p[1]) - 1] + ' ' + p[0].slice(2) : String(mk || '');
  };
  RE.fyOf = function (mk) { const p = mk.split('-').map(Number); return p[1] >= 10 ? p[0] + 1 : p[0]; };
  // ลำดับเดือนในปีงบ: ต.ค. = 0 ... ก.ย. = 11
  RE.fyIndex = function (mk) { const m = Number(mk.split('-')[1]); return m >= 10 ? m - 10 : m + 2; };
  RE.fyMonths = function (fy) {
    const out = [];
    for (let i = 0; i < 12; i++) {
      const m = i < 3 ? i + 10 : i - 2;
      const y = i < 3 ? fy - 1 : fy;
      out.push(y + '-' + String(m).padStart(2, '0'));
    }
    return out;
  };
  RE.kmToM = function (s) {
    const m = String(s || '').trim().match(/^(\d*)\+(\d+)$/);
    if (!m) { const n = Number(s); return isFinite(n) ? n * 1000 : null; }
    return (Number(m[1] || 0) * 1000) + Number(m[2]);
  };
  RE.mToKm = function (m) {
    if (m == null) return '';
    const k = Math.floor(m / 1000), r = Math.round(m - k * 1000);
    return k + '+' + String(r).padStart(3, '0');
  };

  /* ---------------- อ่าน CSV ---------------- */
  function parseCsv(text) {
    const rows = [];
    let row = [], field = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) {
        if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
        else field += c;
      } else if (c === '"') q = true;
      else if (c === ',') { row.push(field); field = ''; }
      else if (c === '\n' || c === '\r') {
        if (c === '\r' && text[i + 1] === '\n') i++;
        row.push(field); rows.push(row); row = []; field = '';
      } else field += c;
    }
    if (field !== '' || row.length) { row.push(field); rows.push(row); }
    return rows.map(function (r) { return r.map(function (x) { return x.trim(); }); });
  }
  RE.parseCsv = parseCsv;

  function num(v) {
    const n = Number(String(v == null ? '' : v).replace(/,/g, '').trim());
    return isFinite(n) ? n : 0;
  }
  function round2(n) { return Math.round(n * 100) / 100; }

  RE.decodeFile = async function (file) {
    const buf = await file.arrayBuffer();
    let text = new TextDecoder('utf-8').decode(buf);
    if (/�/.test(text)) {
      try { text = new TextDecoder('windows-874').decode(buf); } catch (e) { /* ใช้ utf-8 ต่อ */ }
    }
    return text.replace(/^﻿/, '');
  };

  // แยกชนิดไฟล์ CSV อัตโนมัติ: 'export' = ผลการปฏิบัติงาน (Export_CSV), 'plan' = รายงานแผน-ผล (report01.csv), '' = ไม่รู้จัก
  RE.detectCsv = function (text) {
    const rows = parseCsv(text);
    if (rows.some(function (r) { return r[0] === 'รหัสงาน' && /^\d{5}$/.test(r[1] || ''); })) return 'export';
    try { RE.parsePlanReport(text); return 'plan'; } catch (e) { return ''; }
  };

  // แปลงไฟล์ Export_CSV 1 ไฟล์ → ข้อมูลผลการปฏิบัติงาน 1 รายการ
  RE.parseExport = function (text, fileName) {
    const rows = parseCsv(text);
    const find = function (label) { return rows.find(function (r) { return r[0] === label; }); };
    const last = function (label) { let f = null; rows.forEach(function (r) { if (r[0] === label) f = r; }); return f; };
    const codeRow = find('รหัสงาน');
    if (!codeRow || !/^\d{5}$/.test(codeRow[1] || '')) throw new Error('ไม่ใช่ไฟล์ผลการปฏิบัติงานจากระบบของแขวง (ไม่พบรหัสงาน)');
    const plan = find('แผนปฏิบัติการ') || [];
    const route = find('หมายเลขสายทาง') || [];
    const km = find('กม.เริ่มต้น') || [];
    const dateRow = find('วันที่ปฏิบัติงาน') || [];
    const note = find('หมายเหตุ') || [];
    const unitRow = find('รหัสหน่วยงาน') || [];
    const fyRow = find('ปีงบประมาณ') || [];

    const dates = (String(dateRow[1] || '').match(/\d{2}-\d{2}-\d{4}/g) || []).map(function (d) {
      const p = d.split('-'); return p[2] + '-' + p[1] + '-' + p[0];      // → 2569-08-28
    }).sort();

    // ตารางย่อย: แรงงาน / วัสดุ / เครื่องจักร
    function section(headLabel, stop) {
      const start = rows.findIndex(function (r) { return r[0] === headLabel; });
      if (start < 0) return [];
      const out = [];
      for (let i = start + 1; i < rows.length; i++) {
        const r = rows[i];
        if (stop(r)) break;
        if (r.every(function (x) { return x === ''; })) break;
        out.push(r);
      }
      return out;
    }
    const labor = section('แรงงาน', function (r) { return r[0] === 'รวม'; }).map(function (r) {
      return { name: r[0], rate: num(r[1]), hours: num(r[2]), amount: num(r[3]), otHours: num(r[4]), comp: num(r[5]), allowance: num(r[6]) };
    });
    const materials = section('รายการวัสดุ', function (r) { return r[3] === 'รวม'; }).map(function (r) {
      return { name: r[0], spec: r[1], unit: String(r[2] || '').trim(), price: num(r[3]), qty: num(r[4]), amount: num(r[5]), note: r[6] || '' };
    });
    const machines = section('หมายเลขเครื่องจักร', function (r) { return r[1] === 'รวม'; }).map(function (r) {
      return { no: r[0], rate: num(r[1]), hours: num(r[2]), rent: num(r[3]), fuelType: r[4] || '', fuelQty: num(r[5]), fuelPrice: num(r[6]), fuelAmount: num(r[7]) };
    });

    const val = function (label) { const r = last(label); return r ? num(r[1]) : 0; };
    const mat = round2(val('ค่าวัสดุ')), lab = round2(val('ค่าแรงงาน')), rent = round2(val('ค่าเช่าเครื่องจักร')),
      fuel = round2(val('ค่าน้ำมันเชื้อเพลิง')), comp = round2(val('ค่าตอบแทน')), misc = round2(val('ค่าใช้สอย'));

    const kmFrom = String(km[1] || '').trim(), kmTo = String(km[3] || '').trim();
    const rec = {
      file: fileName || '',
      unitCode: unitRow[1] || '', unitName: unitRow[2] || '',
      sysFy: num(fyRow[1]) || null,
      code: codeRow[1], name: String(codeRow[2] || '').trim(),
      group: RE.groupOf(codeRow[1]),
      plan: String(plan[1] || '').trim(), qty: num(plan[3]),
      route: String(route[1] || '').trim(), ctrl: String(route[3] || '').trim(),
      kmFrom: kmFrom.replace(/^\+/, '0+'), kmTo: kmTo.replace(/^\+/, '0+'),
      kmFromM: RE.kmToM(kmFrom), kmToM: RE.kmToM(kmTo),
      note: String(note[1] || '').trim(),
      dates: dates, days: num(dateRow[3]) || dates.length,
      mat: mat, lab: lab, rent: rent, fuel: fuel, comp: comp, misc: misc,
      sysTotal: round2(val('รวมเป็นเงินทั้งหมด')),
      // ยอดรวมค่าใช้จ่าย = ค่าวัสดุ + ค่าแรงงาน + ค่าเช่าเครื่องจักร + ค่าน้ำมัน (ตามที่หมวดใช้รายงาน)
      total: round2(mat + lab + rent + fuel),
      labor: labor, materials: materials, machines: machines
    };
    // เดือนที่ปฏิบัติงาน = เดือนที่มีวันทำงานมากที่สุด
    const cnt = {};
    dates.forEach(function (d) { const k = d.slice(0, 7); cnt[k] = (cnt[k] || 0) + 1; });
    rec.mk = Object.keys(cnt).sort(function (a, b) { return cnt[b] - cnt[a]; })[0] || '';
    return rec;
  };

  // รหัสเอกสารที่คงที่ต่อไฟล์เดิม (นำเข้าไฟล์เดิมซ้ำ = เขียนทับ ไม่เกิดรายการซ้ำ)
  RE.recordId = function (mk, r) {
    return [mk, r.code, r.plan || 'x', r.route, r.ctrl, r.kmFrom, r.dates[0] || ''].join('_').replace(/[^0-9A-Za-z_\-+]/g, '');
  };

  /* ---------------- ตรวจความถูกต้องก่อนนำเข้า ----------------
     ระดับ: error = ห้ามบันทึก / warn = ต้องติ๊กยืนยันก่อนบันทึก / info = แจ้งให้ทราบ
     ctx = { mk: เดือนของรายงาน, unitCode, existing: [records ในฐานข้อมูล], batch: [records ชุดที่กำลังนำเข้า] } */
  RE.UNIT_CODE = '42604';
  RE.HIDDEN_WORK_CODES = ['21660'];   // งานบริหาร — ไม่ทำสไลด์รายรหัสงาน (แต่ยังนับในยอดรวม/แผน-ผล)
  RE.validate = function (rec, ctx) {
    const out = [];
    const E = function (m) { out.push({ level: 'error', msg: m }); };
    const W = function (m) { out.push({ level: 'warn', msg: m }); };
    const I = function (m) { out.push({ level: 'info', msg: m }); };
    const unitCode = ctx.unitCode || RE.UNIT_CODE;

    if (rec.unitCode && rec.unitCode !== unitCode) E('รหัสหน่วยงาน ' + rec.unitCode + ' (' + rec.unitName + ') ไม่ใช่ของหมวด (' + unitCode + ')');
    if (!rec.dates.length) E('ไม่พบวันที่ปฏิบัติงาน');
    else if (rec.mk !== ctx.mk) E('วันที่ปฏิบัติงานเป็นเดือน ' + RE.mkLabel(rec.mk) + ' — ไม่ใช่เดือนของรายงาน (' + RE.mkLabel(ctx.mk) + ')');
    const outMonth = rec.dates.filter(function (d) { return d.slice(0, 7) !== ctx.mk; });
    if (rec.dates.length && rec.mk === ctx.mk && outMonth.length) W('มีวันที่อยู่นอกเดือนรายงาน ' + outMonth.length + ' วัน: ' + outMonth.map(thDate).join(', '));
    if (rec.sysFy && ctx.mk && rec.sysFy !== RE.fyOf(ctx.mk)) W('ปีงบประมาณในไฟล์ (' + rec.sysFy + ') ไม่ตรงกับปีงบของรายงาน (' + RE.fyOf(ctx.mk) + ')');

    const id = RE.recordId(ctx.mk, rec);
    const dupBatch = (ctx.batch || []).filter(function (b) { return b !== rec && RE.recordId(ctx.mk, b) === id; });
    if (dupBatch.length) E('ไฟล์ซ้ำกับ "' + dupBatch[0].file + '" (ข้อมูลชุดเดียวกัน)');
    // นำเข้ารายการเดิมซ้ำ = เขียนทับได้เลย ไม่เตือน (รหัสเอกสารเดียวกัน จึงไม่เกิดรายการซ้ำ)

    // สายทาง / กม.
    if (rec.kmFromM != null && rec.kmToM != null && rec.kmFromM > rec.kmToM) W('กม.เริ่มต้น (' + rec.kmFrom + ') มากกว่า กม.สิ้นสุด (' + rec.kmTo + ')');
    try {
      if (window.CNMaster && CNMaster.routes().length) {
        const mine = CNMaster.routes().filter(function (r) { return String(r.highway) === rec.route; });
        if (!mine.length) W('ทล.' + rec.route + ' ไม่อยู่ในรายชื่อสายทางของหมวด (ฐานข้อมูลกลาง)');
        else {
          if (mine.every(function (r) { return r.status === 'transferred'; })) W('ทล.' + rec.route + ' โอนให้หมวดอื่นแล้ว');
          [['เริ่มต้น', rec.kmFromM, rec.kmFrom], ['สิ้นสุด', rec.kmToM, rec.kmTo]].forEach(function (k) {
            if (k[1] != null && !CNMaster.findRoute(rec.route, k[1])) W('กม.' + k[0] + ' ' + k[2] + ' อยู่นอกช่วง กม. ที่หมวดรับผิดชอบของ ทล.' + rec.route);
          });
        }
      }
    } catch (e) { /* ข้ามถ้าฐานกลางยังไม่พร้อม */ }
    // รหัสงานต้องมีในฐานข้อมูลกลาง (ใช้กำหนดหน่วยนับ)
    try {
      if (window.CNMaster && CNMaster.workCodes && CNMaster.workCodes().length) {
        const wc = CNMaster.findWorkCode(rec.code);
        if (!wc) W('รหัสงาน ' + rec.code + ' ไม่มีในฐานข้อมูลกลาง (แท็บรหัสงาน) — หน่วยนับจะต้องพิมพ์เอง');
        else if (!(wc.units || []).length) W('รหัสงาน ' + rec.code + ' เป็นหัวข้อหมวดในฐานข้อมูลกลาง ไม่ใช่รหัสที่ลงผลงานได้');
      }
    } catch (e) { /* ข้ามถ้าฐานกลางยังไม่พร้อม */ }

    // ตัวเลข
    if (!rec.qty) W('ปริมาณงานเป็น 0');
    if (rec.dates.length && rec.days && rec.days !== rec.dates.length) W('จำนวนวัน (' + rec.days + ') ไม่ตรงกับวันที่ที่ระบุ (' + rec.dates.length + ' วัน)');
    const sysCalc = rec.lab + rec.rent + rec.fuel + rec.comp + rec.misc;
    if (rec.sysTotal && Math.abs(sysCalc - rec.sysTotal) > 1) W('ยอด "รวมเป็นเงินทั้งหมด" ในไฟล์ (' + RE.fmt(rec.sysTotal) + ') ไม่ตรงกับผลรวมค่าใช้จ่าย (' + RE.fmt(sysCalc) + ')');
    const sumLab = rec.labor.reduce(function (s, x) { return s + x.amount; }, 0);
    if (rec.labor.length && Math.abs(sumLab - rec.lab) > 1) W('ค่าแรงรายคนรวม ' + RE.fmt(sumLab) + ' ไม่ตรงกับยอดค่าแรงงาน ' + RE.fmt(rec.lab));
    rec.labor.forEach(function (p) {
      if (rec.days && p.hours > rec.days * 8) W(p.name + ' ทำงาน ' + RE.fmt(p.hours, 0) + ' ชม. เกิน ' + rec.days + ' วัน × 8 ชม.');
      if (Math.abs(p.rate * p.hours - p.amount) > 1) W(p.name + ': อัตรา × ชั่วโมง ไม่ตรงกับจำนวนเงิน');
    });
    const names = {};
    rec.labor.forEach(function (p) { names[p.name] = (names[p.name] || 0) + 1; });
    Object.keys(names).forEach(function (n) { if (names[n] > 1) W('ชื่อแรงงานซ้ำในไฟล์: ' + n); });
    const sumMat = rec.materials.reduce(function (s, x) { return s + x.amount; }, 0);
    if (rec.materials.length && Math.abs(sumMat - rec.mat) > 1) W('รายการวัสดุรวม ' + RE.fmt(sumMat) + ' ไม่ตรงกับยอดค่าวัสดุ ' + RE.fmt(rec.mat));
    rec.materials.forEach(function (m) { if (Math.abs(m.price * m.qty - m.amount) > 1) W('วัสดุ ' + m.name + ': ราคา × ปริมาณ ไม่ตรงกับจำนวนเงิน'); });
    let sumRent = 0, sumFuel = 0;
    rec.machines.forEach(function (m) {
      sumRent += m.rent; sumFuel += m.fuelAmount;
      if (Math.abs(m.fuelQty * m.fuelPrice - m.fuelAmount) > 1) W('เครื่องจักร ' + m.no + ': ปริมาณน้ำมัน × ราคา ไม่ตรงกับจำนวนเงิน');
      if (m.fuelPrice && (m.fuelPrice < 20 || m.fuelPrice > 60)) W('เครื่องจักร ' + m.no + ': ราคาน้ำมัน ' + RE.fmt(m.fuelPrice) + ' บาท/ลิตร ผิดปกติ');
      if (rec.days && m.hours > rec.days * 10) W('เครื่องจักร ' + m.no + ' ทำงาน ' + RE.fmt(m.hours, 0) + ' ชม. มากผิดปกติสำหรับ ' + rec.days + ' วัน');
    });
    if (rec.machines.length && Math.abs(sumRent - rec.rent) > 1) W('ค่าเช่าเครื่องจักรรายคันรวมไม่ตรงกับยอดค่าเช่า');
    if (rec.machines.length && Math.abs(sumFuel - rec.fuel) > 1) W('ค่าน้ำมันรายคันรวมไม่ตรงกับยอดค่าน้ำมัน');
    if (rec.comp || rec.misc) I('มีค่าตอบแทน/ค่าใช้สอย ' + RE.fmt(rec.comp + rec.misc) + ' บาท (ไม่นับในยอดรวมรายงาน)');

    // งานซ้อนกัน: รหัสงาน + สายทางเดียวกัน, กม. ทับกัน และมีวันที่ร่วมกัน
    const pool = (ctx.batch || []).filter(function (b) { return b !== rec; })
      .concat((ctx.existing || []).filter(function (x) { return x.__id !== id && x.mk === ctx.mk; }));
    pool.forEach(function (o) {
      if (o.code !== rec.code || o.route !== rec.route) return;
      const overlapKm = rec.kmFromM != null && o.kmFromM != null && rec.kmFromM <= o.kmToM && o.kmFromM <= rec.kmToM;
      const sameDay = rec.dates.filter(function (d) { return (o.dates || []).indexOf(d) >= 0; });
      if (overlapKm && sameDay.length) W('อาจบันทึกซ้ำกับ "' + (o.file || 'รายการเดิม') + '" (ทล.' + o.route + ' กม.ทับกัน วันที่ ' + sameDay.map(thDate).join(', ') + ')');
    });
    // คนเดียวกันลงงาน 2 ไฟล์ในวันเดียวกัน
    const myNames = rec.labor.map(function (p) { return p.name; });
    pool.forEach(function (o) {
      const sameDay = rec.dates.filter(function (d) { return (o.dates || []).indexOf(d) >= 0; });
      if (!sameDay.length || o.dates.length > 1 || rec.dates.length > 1) return;    // เทียบเฉพาะงานวันเดียวที่ชัดเจน
      const both = (o.labor || []).filter(function (p) { return myNames.indexOf(p.name) >= 0; })
        .filter(function (p) { const mine = rec.labor.find(function (x) { return x.name === p.name; }); return mine.hours + p.hours > 8; });
      if (both.length) W('แรงงาน ' + both.length + ' คน (เช่น ' + both[0].name + ') ลงเวลาใน "' + (o.file || 'รายการเดิม') + '" วันเดียวกัน รวมเกิน 8 ชม.');
    });

    // Unit Cost: มีราคาต่อหน่วยของแขวง → เทียบยอดรวมทั้งเดือนของรหัสงาน (เตือนครั้งเดียวที่ไฟล์แรกของรหัส)
    // ไม่ได้กรอกราคา → เทียบรายรายการกับค่าเฉลี่ยเดือนก่อน ๆ แบบเดิม
    const unitOf = ctx.unitOf || function () { return ''; };
    const unit = unitOf(rec);
    const price = RE.unitPrice(ctx.unitPrices, rec.code, unit);
    const hist = price ? [] : (ctx.existing || []).filter(function (x) { return x.code === rec.code && x.mk !== ctx.mk && x.qty > 0; });
    if (price) {
      const same = function (x) { return x.code === rec.code && x.mk === ctx.mk && unitOf(x) === unit; };
      const sameCode = (ctx.batch || [rec]).filter(same);
      if (sameCode[0] === rec) {
        const seen = {};
        sameCode.forEach(function (b) { seen[RE.recordId(ctx.mk, b)] = b; });   // ไฟล์ซ้ำ/นำเข้าทับ นับครั้งเดียว
        (ctx.existing || []).forEach(function (x) { if (same(x) && !seen[x.__id]) seen[x.__id] = x; });
        const all = Object.keys(seen).map(function (k) { return seen[k]; });
        const qty = RE.sumBy(all, 'qty');
        const uc = qty > 0 ? RE.sumBy(all, 'total') / qty : 0;
        if (uc > 0 && (uc > price * 2.5 || uc < price / 2.5)) W('Unit Cost รหัส ' + rec.code + ' ทั้งเดือน ' + RE.fmt(uc) + ' บาท/หน่วย ' + (uc > price ? 'สูง' : 'ต่ำ') + 'กว่าราคาแขวงมาก (ราคาแขวง ' + RE.fmt(price) + (unit ? ' บาท/' + unit : '') + ')');
      }
    } else if (hist.length >= 2 && rec.qty > 0) {
      const avg = hist.reduce(function (s, x) { return s + x.total; }, 0) / hist.reduce(function (s, x) { return s + x.qty; }, 0);
      const uc = rec.total / rec.qty;
      if (avg > 0 && (uc > avg * 2.5 || uc < avg / 2.5)) W('Unit Cost ' + RE.fmt(uc) + ' บาท/หน่วย ' + (uc > avg ? 'สูง' : 'ต่ำ') + 'ผิดปกติ (เฉลี่ยเดือนก่อน ๆ ' + RE.fmt(avg) + ')');
    }
    return out;
  };
  function thDate(iso) { const p = iso.split('-'); return Number(p[2]) + ' ' + RE.MONTHS_SHORT[Number(p[1]) - 1]; }
  RE.thDate = thDate;

  // ราคาต่อหน่วยของแขวง: ข้อความบรรทัดละ "รหัสงาน หน่วย ราคา" (ไม่ใส่หน่วย = ใช้กับทุกหน่วยของรหัสนั้น · วางจาก Excel ได้)
  // → { prices: { 'รหัส' หรือ 'รหัส|หน่วย': ราคา }, bad: [บรรทัดที่อ่านไม่ได้] }
  RE.parseUnitPrices = function (text) {
    const out = { prices: {}, bad: [] };
    String(text || '').split(/\r?\n/).forEach(function (line) {
      if (!line.trim()) return;
      const m = line.trim().match(/^(\d{5})\s+(?:([^\d\s]\S*)\s+)?(\d[\d,]*(?:\.\d+)?)$/);
      const v = m ? num(m[3]) : 0;
      if (v > 0) out.prices[m[1] + (m[2] ? '|' + m[2] : '')] = v; else out.bad.push(line.trim());
    });
    return out;
  };
  RE.unitPrice = function (prices, code, unit) {
    const p = prices || {};
    return Number(p[code + '|' + String(unit || '').replace(/\s/g, '')]) || Number(p[code]) || 0;
  };

  /* ---------------- สายทาง / ตอนควบคุม ---------------- */
  RE.sectionName = function (route, ctrl, kmM) {
    try {
      if (window.CNMaster && CNMaster.routes().length) {
        const cand = CNMaster.routes().filter(function (r) { return String(r.highway) === String(route); });
        let r = cand.find(function (x) { return String(x.controlNo || '').padStart(4, '0') === String(ctrl).padStart(4, '0'); });
        if (!r && kmM != null) r = CNMaster.findRoute(route, kmM);
        if (!r) r = cand[0];
        if (r && r.section) return String(r.section).replace(/\s*-\s*/g, ' – ');
      }
    } catch (e) { /* ใช้ค่าสำรอง */ }
    return SECTION_FALLBACK[route + '/' + ctrl] || ('ตอนควบคุม ' + ctrl);
  };

  /* ---------------- สรุปตามรหัสงาน ---------------- */
  // ชื่องานแบบย่อ (ใช้แทนชื่อเต็มจากไฟล์ CSV ที่ยาวเกินไปบนสไลด์/ตาราง)
  RE.SHORT_NAMES = {
    '21422': 'งานบำรุงรักษา ราวกันอันตรายฯ',
    '21660': 'งานบริหารอำนวยการฯ'
  };
  // ตัดวงเล็บชื่ออังกฤษท้ายชื่องาน เช่น "งานตัดหญ้า (Grass Cutting)" → "งานตัดหญ้า" (วงเล็บภาษาไทยคงไว้)
  RE.thaiName = function (name) {
    const s = String(name || '').trim();
    return s.replace(/\s*\([^()฀-๿]*[a-z]{2}[^()฀-๿]*\)$/, '') || s;
  };
  // unitOfRec(record) →หน่วยนับของไฟล์นั้น (ไฟล์ในรหัสงานเดียวกันหน่วยต่างกันได้)
  //   ส่งมา = ได้ qtyParts (ปริมาณ/ค่าใช้จ่าย/Unit Cost แยกตามหน่วย) + sameUnit, สายทางแยกบรรทัดตามหน่วย
  //   หลายหน่วย = บวกปริมาณข้ามหน่วยไม่ได้ → qty / unitCost / perDay เป็น 0 (แสดง "-")
  RE.aggregate = function (records, unitOfRec) {
    const by = {};
    records.forEach(function (r) {
      const a = by[r.code] = by[r.code] || { code: r.code, name: RE.SHORT_NAMES[r.code] || RE.thaiName(r.name), group: r.group, qty: 0, days: 0, mat: 0, lab: 0, rent: 0, fuel: 0, total: 0, count: 0, lineMap: {}, partMap: {}, records: [] };
      const u = unitOfRec ? unitOfRec(r) : '';
      a.qty += r.qty; a.days += r.days; a.mat += r.mat; a.lab += r.lab; a.rent += r.rent; a.fuel += r.fuel; a.total += r.total; a.count++;
      a.records.push(r);
      if (u) {
        const P = a.partMap[u] = a.partMap[u] || { unit: u, qty: 0, days: 0, total: 0 };
        P.qty += r.qty; P.days += r.days; P.total += r.total;
      }
      const k = r.route + '/' + r.ctrl + (u ? '/' + u : '');
      const L = a.lineMap[k] = a.lineMap[k] || { route: r.route, ctrl: r.ctrl, fromM: r.kmFromM, toM: r.kmToM, qty: 0, unit: u };
      if (r.kmFromM != null && (L.fromM == null || r.kmFromM < L.fromM)) L.fromM = r.kmFromM;
      if (r.kmToM != null && (L.toM == null || r.kmToM > L.toM)) L.toM = r.kmToM;
      L.qty += r.qty;
    });
    return Object.keys(by).sort().map(function (code) {
      const a = by[code];
      a.lines = Object.keys(a.lineMap).map(function (k) { return a.lineMap[k]; })
        .sort(function (x, y) { return (parseFloat(x.route) - parseFloat(y.route)) || (x.fromM - y.fromM); });
      delete a.lineMap;
      ['qty', 'mat', 'lab', 'rent', 'fuel', 'total'].forEach(function (k) { a[k] = round2(a[k]); });
      a.unitCost = a.qty ? a.total / a.qty : 0;
      a.perDay = a.days ? a.qty / a.days : 0;
      if (unitOfRec) {
        a.qtyParts = Object.keys(a.partMap).map(function (u) {
          const P = a.partMap[u];
          return { unit: u, qty: round2(P.qty), days: P.days, total: round2(P.total), unitCost: P.qty ? P.total / P.qty : 0, perDay: P.days ? P.qty / P.days : 0 };
        });
        a.sameUnit = a.qtyParts.length === 1;
        if (!a.sameUnit) { a.qty = 0; a.unitCost = 0; a.perDay = 0; }
      }
      delete a.partMap;
      return a;
    });
  };
  /* ---------------- รวมรหัสย่อยเป็นสไลด์เดียวตามกลุ่มงาน (21100 – 21600) ----------------
     subs: ผลสรุปรายรหัส (จาก RE.aggregate) ที่อยู่ในกลุ่มเดียวกัน, unitOf(code) → หน่วยนับ
     คืนผลสรุปแบบเดียวกับรหัสเดียว + merged, subs, units (หน่วยนับของแต่ละรหัส), qtyParts (ปริมาณรวมแยกตามหน่วย) */
  RE.groupName = function (gcode) {
    try {
      if (window.CNMaster && CNMaster.findWorkCode) {
        const wc = CNMaster.findWorkCode(gcode);
        if (wc && wc.name) return RE.thaiName(wc.name);
      }
    } catch (e) { /* ใช้ชื่อสำรอง */ }
    const g = RE.GROUPS.find(function (x) { return x.code === gcode; });
    return g ? g.name : '';
  };
  RE.mergeAggs = function (gcode, subs, unitOf) {
    const m = { code: gcode, name: RE.groupName(gcode), group: gcode, merged: true, subs: subs.map(function (a) { return a.code; }),
      qty: 0, days: 0, mat: 0, lab: 0, rent: 0, fuel: 0, total: 0, count: 0, records: [], lines: [], units: {} };
    const byUnit = {};
    subs.forEach(function (a) {
      const u = unitOf(a.code);
      m.units[a.code] = u;
      ['days', 'mat', 'lab', 'rent', 'fuel', 'total', 'count'].forEach(function (k) { m[k] += a[k]; });
      m.records = m.records.concat(a.records);
      a.lines.forEach(function (L) { m.lines.push(Object.assign({ code: a.code }, L, { unit: L.unit || u })); });
      // รหัสย่อยที่แยกหน่วยตามไฟล์แล้ว (มี qtyParts) ใช้ปริมาณแยกหน่วยของมัน
      (a.qtyParts || [{ unit: u, qty: a.qty, days: a.days, total: a.total }]).forEach(function (q) {
        byUnit[q.unit] = byUnit[q.unit] || { unit: q.unit, qty: 0, days: 0, total: 0 };
        byUnit[q.unit].qty += q.qty; byUnit[q.unit].days += q.days; byUnit[q.unit].total += q.total;
      });
    });
    // เรียงรายสายทางให้สายเดียวกันอยู่ติดกัน แล้วตาม กม. และรหัสงาน
    m.lines.sort(function (x, y) { return (parseFloat(x.route) - parseFloat(y.route)) || (x.fromM - y.fromM) || x.code.localeCompare(y.code); });
    ['mat', 'lab', 'rent', 'fuel', 'total'].forEach(function (k) { m[k] = round2(m[k]); });
    m.qtyParts = Object.keys(byUnit).map(function (u) {
      const b = byUnit[u];
      return { unit: u, qty: round2(b.qty), days: b.days, total: round2(b.total), unitCost: b.qty ? b.total / b.qty : 0, perDay: b.days ? b.qty / b.days : 0 };
    });
    // หน่วยเดียวกันทั้งกลุ่ม = คิด Unit Cost / ผลงานเฉลี่ยได้ · หลายหน่วย = บวกปริมาณข้ามหน่วยไม่ได้
    m.sameUnit = m.qtyParts.length === 1;
    m.qty = m.sameUnit ? m.qtyParts[0].qty : 0;
    m.unitCost = m.sameUnit && m.qty ? m.total / m.qty : 0;
    m.perDay = m.sameUnit && m.days ? m.qty / m.days : 0;
    return m;
  };

  RE.sumBy = function (records, key) { return round2(records.reduce(function (s, r) { return s + (Number(r[key]) || 0); }, 0)); };

  /* ---------------- แผน-ผลสะสม ---------------- */
  // plan = { groups:{21100: บาท}, carryMk, carryGroups:{}, carryCum:[12] (ข้อมูลเก่า — ไม่มีก็ได้) }
  // คืนค่าผลสะสมตามกลุ่ม และผลสะสมรายเดือน ถึงเดือน mk
  RE.cumulative = function (plan, allRecords, mk) {
    plan = plan || {};
    const fy = RE.fyOf(mk);
    const months = RE.fyMonths(fy);
    const carryMk = plan.carryMk && months.indexOf(plan.carryMk) >= 0 ? plan.carryMk : '';
    const upto = RE.fyIndex(mk);
    const carryIdx = carryMk ? RE.fyIndex(carryMk) : -1;
    const groups = {};
    RE.GROUPS.forEach(function (g) { groups[g.code] = carryIdx >= 0 ? (Number((plan.carryGroups || {})[g.code]) || 0) : 0; });
    const monthly = new Array(12).fill(0);
    allRecords.forEach(function (r) {
      const i = months.indexOf(r.mk);
      if (i < 0 || i <= carryIdx || i > upto) return;
      monthly[i] += r.total;
      if (groups[r.group] === undefined) groups[r.group] = 0;
      groups[r.group] += r.total;
    });
    const cum = new Array(12).fill(null);
    let run = 0;
    for (let i = 0; i <= upto; i++) {
      if (i <= carryIdx) { run = Number((plan.carryCum || [])[i]) || (i === carryIdx ? sumObj(plan.carryGroups) : run); }
      else run += monthly[i];
      cum[i] = round2(run);
    }
    const planTotal = sumObj(plan.groups);
    const resultTotal = sumObj(groups);
    return { fy: fy, months: months, upto: upto, groups: groups, planTotal: planTotal, resultTotal: round2(resultTotal), cum: cum };
  };
  function sumObj(o) { return Object.keys(o || {}).reduce(function (s, k) { return s + (Number(o[k]) || 0); }, 0); }

  // ข้อมูลกราฟความก้าวหน้าการใช้งบ (12 เดือนของปีงบ) — % สะสม
  //   แผน: สะสมจาก plan.monthlyPlan (นำเข้าไฟล์แผนรายปี) · plan.planPct[12] = รูปแบบเก่า (ถ้ามี)
  //   ผล : เดือนตั้งแต่ข้อมูลยกมาเป็นต้นไป = ผลสะสมในระบบ ÷ แผนรวม
  //        เดือนก่อนข้อมูลยกมา (ระบบไม่มีข้อมูลรายเดือน) = plan.resultPct[12] ที่กรอกเอง ไม่กรอก = เว้นว่าง
  //   เดือนที่ทำรายงาน: ใช้ % ในช่องแผนสะสม/ผลสะสม (pct = พิมพ์เอง/อ่านจากรูป) ก่อน ถ้ามี
  // คืน { labels:['10-2568',…], plan:[12], result:[12] (null = ไม่มีค่า), idx, curPlan, curResult }
  RE.budgetSeries = function (plan, cum, pct) {
    plan = plan || {};
    const num = function (v) { return v == null || v === '' || !isFinite(Number(v)) ? null : Number(v); };
    const carryIdx = plan.carryMk ? cum.months.indexOf(plan.carryMk) : -1;
    const pp = [], rp = [];
    // แผนรายเดือนจากไฟล์แผนรายปี (plan.monthlyPlan) → % สะสม · ไม่มี = ใช้ plan.planPct (ถ้ามี)
    const mTot = RE.planMonthTotals(plan), mSum = mTot ? mTot.reduce(function (s, v) { return s + v; }, 0) : 0;
    let run = 0;
    for (let i = 0; i < 12; i++) {
      if (mSum) { run += mTot[i]; pp.push(round2(run / mSum * 100)); }
      else pp.push(num((plan.planPct || [])[i]));
      if (i > cum.upto) rp.push(null);
      else if (i < carryIdx) rp.push(num((plan.resultPct || [])[i]));
      else rp.push(cum.planTotal ? round2(cum.cum[i] / cum.planTotal * 100) : null);
    }
    const cp = pct ? num(pct.plan) : null, cr = pct ? num(pct.result) : null;
    if (cp != null) pp[cum.upto] = cp;
    if (cr != null) rp[cum.upto] = cr;
    const labels = cum.months.map(function (m) { const p = m.split('-'); return Number(p[1]) + '-' + p[0]; });
    return { labels: labels, plan: pp, result: rp, idx: cum.upto, curPlan: pp[cum.upto], curResult: rp[cum.upto] };
  };

  /* ---------------- แผนรายเดือน (จากไฟล์แผนรายปี) ----------------
     plan.monthlyPlan = { 'รหัสงาน': [12 ยอดเงิน ต.ค.→ก.ย.] } */
  // แผนรายเดือนรวมตามกลุ่มงาน → { '21100': [12] } หรือ null ถ้ายังไม่ได้นำเข้า
  RE.planMonthByGroup = function (plan) {
    const mp = plan && plan.monthlyPlan;
    if (!mp || !Object.keys(mp).length) return null;
    const out = {};
    RE.GROUPS.forEach(function (g) { out[g.code] = new Array(12).fill(0); });
    Object.keys(mp).forEach(function (code) {
      const g = RE.groupOf(code);
      if (!out[g]) out[g] = new Array(12).fill(0);
      (mp[code] || []).forEach(function (v, i) { if (i < 12) out[g][i] = round2(out[g][i] + (Number(v) || 0)); });
    });
    return out;
  };
  RE.planMonthTotals = function (plan) {
    const byG = RE.planMonthByGroup(plan);
    if (!byG) return null;
    const t = new Array(12).fill(0);
    Object.keys(byG).forEach(function (g) { byG[g].forEach(function (v, i) { t[i] = round2(t[i] + v); }); });
    return t;
  };
  // ผลรายเดือนตามกลุ่มงาน ถึงเดือน mk → { groups: {'21100': [12]}, carryIdx }
  //   เดือนหลังข้อมูลยกมา = รวมจากผลงานที่นำเข้า · เดือนยกมา = ผลสะสมยกมา (ทั้งก้อน) · ก่อนนั้นและเดือนที่ยังไม่ถึง = null
  RE.resultMonthByGroup = function (plan, allRecords, mk) {
    plan = plan || {};
    const months = RE.fyMonths(RE.fyOf(mk)), upto = RE.fyIndex(mk);
    const carryIdx = plan.carryMk ? months.indexOf(plan.carryMk) : -1;
    const out = {};
    const blank = function () { return months.map(function (m, i) { return i > upto || i < carryIdx ? null : 0; }); };
    RE.GROUPS.forEach(function (g) {
      out[g.code] = blank();
      if (carryIdx >= 0 && carryIdx <= upto) out[g.code][carryIdx] = Number((plan.carryGroups || {})[g.code]) || 0;
    });
    allRecords.forEach(function (r) {
      const i = months.indexOf(r.mk);
      if (i < 0 || i <= carryIdx || i > upto) return;
      if (!out[r.group]) out[r.group] = blank();
      out[r.group][i] = round2((out[r.group][i] || 0) + (Number(r.total) || 0));
    });
    return { groups: out, carryIdx: carryIdx };
  };

  // อ่านไฟล์ Excel "แบบฟอร์มแผนบำรุงปกติ รายปี-รายเดือน-รายสายทาง" (.xlsx)
  // โครงไฟล์: คอลัมน์ B = รหัสงาน (แถวหัวรหัส), E–H = ราคาต่อหน่วย ค่าแรง/วัสดุ/เช่า/น้ำมัน, I = รวม,
  //           J = "ปริมาณ"/"เงิน", K–V = ต.ค.–ก.ย. · แถว "รวมรหัส…" เป็นผลรวม (ข้าม)
  // เงิน = ปริมาณ × ราคาต่อหน่วยรวมของรหัส (สูตรเดียวกับในไฟล์) — ถ้าแถว "เงิน" มีค่าที่ Excel คำนวณไว้แล้ว ใช้ค่านั้น
  // คืน { fy, budget, codes: { 'รหัส': { name, months:[12], total } }, months:[12], total }
  RE.parsePlanXlsx = async function (buf) {
    if (!window.JSZip) throw new Error('ยังโหลดตัวอ่านไฟล์ไม่เสร็จ ลองใหม่อีกครั้ง (ตรวจสอบอินเทอร์เน็ต)');
    let zip;
    try { zip = await JSZip.loadAsync(buf); } catch (e) { throw new Error('เปิดไฟล์ Excel ไม่ได้ (ต้องเป็นไฟล์ .xlsx)'); }
    const P = new DOMParser();
    const xml = async function (p) { const f = zip.file(p); return f ? P.parseFromString(await f.async('string'), 'application/xml') : null; };
    const kids = function (el, tag) { return Array.prototype.filter.call(el.childNodes, function (n) { return n.localName === tag; }); };
    // แผ่นงานแรกตามลำดับใน workbook
    const wb = await xml('xl/workbook.xml'), rels = await xml('xl/_rels/workbook.xml.rels');
    let sheetPath = 'xl/worksheets/sheet1.xml';
    if (wb && rels) {
      const sh = wb.getElementsByTagNameNS('*', 'sheet')[0];
      const rid = sh && (sh.getAttribute('r:id') || sh.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'id'));
      Array.prototype.forEach.call(rels.getElementsByTagNameNS('*', 'Relationship'), function (r) {
        if (r.getAttribute('Id') === rid) { const t = r.getAttribute('Target'); sheetPath = t.charAt(0) === '/' ? t.slice(1) : 'xl/' + t.replace(/^\.\//, ''); }
      });
    }
    const sst = [];
    const ss = await xml('xl/sharedStrings.xml');
    if (ss) Array.prototype.forEach.call(ss.getElementsByTagNameNS('*', 'si'), function (si) {
      sst.push(Array.prototype.map.call(si.getElementsByTagNameNS('*', 't'), function (t) { return t.textContent; }).join(''));
    });
    const sheet = await xml(sheetPath);
    if (!sheet) throw new Error('ไม่พบแผ่นงานในไฟล์ Excel');
    // อ่านเป็นตาราง rows[แถว][คอลัมน์] (ค่าว่าง = undefined)
    const rows = {};
    Array.prototype.forEach.call(sheet.getElementsByTagNameNS('*', 'c'), function (c) {
      const m = /^([A-Z]+)(\d+)$/.exec(c.getAttribute('r') || '');
      if (!m) return;
      const t = c.getAttribute('t'), v = kids(c, 'v')[0];
      let val;
      if (t === 'inlineStr') val = Array.prototype.map.call(c.getElementsByTagNameNS('*', 't'), function (x) { return x.textContent; }).join('');
      else if (!v || v.textContent === '') return;
      else if (t === 's') val = sst[Number(v.textContent)];
      else if (t === 'str' || t === 'e' || t === 'b') val = v.textContent;
      else val = Number(v.textContent);
      if (val === undefined || val === '') return;
      (rows[m[2]] = rows[m[2]] || {})[m[1]] = val;
    });
    const nums = Object.keys(rows).map(Number).sort(function (a, b) { return a - b; });
    const MCOL = ['K', 'L', 'M', 'N', 'O', 'P', 'Q', 'R', 'S', 'T', 'U', 'V'];
    const isNum = function (v) { return typeof v === 'number' && isFinite(v); };
    const txt = function (v) { return String(v == null ? '' : v).trim(); };
    // หาแถวหัวตารางเดือน (ต.ค. ที่คอลัมน์ K) เพื่อยืนยันว่าเป็นแบบฟอร์มนี้
    if (!nums.some(function (r) { return txt(rows[r].K) === 'ต.ค.' && txt(rows[r].V) === 'ก.ย.'; }))
      throw new Error('ไฟล์นี้ไม่ใช่แบบฟอร์มแผนบำรุงปกติ รายปี-รายเดือน (ไม่พบหัวตาราง ต.ค. – ก.ย.)');
    const out = { fy: null, budget: null, codes: {}, months: new Array(12).fill(0), total: 0 };
    const t1 = nums.length ? txt((rows[nums[0]] || {}).A) : '';
    const fm = /ปีงบประมาณ\s*(\d{4})/.exec(t1);
    if (fm) out.fy = Number(fm[1]);
    nums.forEach(function (r) { if (/งบประมาณบำรุงปกติ/.test(txt(rows[r].A)) && isNum(rows[r].D)) out.budget = rows[r].D; });
    let cur = null, price = 0;
    nums.forEach(function (r) {
      const row = rows[r];
      const code = txt(row.B);
      if (/^21\d{3}$/.test(code)) {
        const parts = ['E', 'F', 'G', 'H'].map(function (k) { return isNum(row[k]) ? row[k] : 0; });
        price = isNum(row.I) ? row.I : round2(parts.reduce(function (s, v) { return s + v; }, 0));
        cur = out.codes[code] = out.codes[code] || { name: txt(row.C), months: new Array(12).fill(0), total: 0 };
        return;
      }
      if (!cur || txt(row.J) !== 'ปริมาณ' || /^รวม/.test(txt(row.C))) return;
      const money = rows[r + 1] && txt(rows[r + 1].J) === 'เงิน' ? rows[r + 1] : {};
      MCOL.forEach(function (k, i) {
        const v = isNum(money[k]) ? money[k] : (isNum(row[k]) ? row[k] * price : 0);
        cur.months[i] += v;   // สะสมค่าจริงแบบ Excel แล้วปัดทีเดียวด้านล่าง
      });
    });
    const codes = Object.keys(out.codes);
    if (!codes.length) throw new Error('ไม่พบรหัสงานในไฟล์แผน');
    codes.forEach(function (c) {
      const o = out.codes[c];
      o.months = o.months.map(round2);
      o.total = round2(o.months.reduce(function (s, v) { return s + v; }, 0));
      o.months.forEach(function (v, i) { out.months[i] = round2(out.months[i] + v); });
    });
    out.total = round2(out.months.reduce(function (s, v) { return s + v; }, 0));
    return out;
  };

  // อ่านไฟล์รายงานแผน-ผลจากระบบของแขวง (เช่น report01.csv) → แผน/ผลสะสม ตามกลุ่มงาน (คอลัมน์ "งบประมาณบำรุงปกติ")
  // ใช้ตารางสรุปตามกลุ่มงาน (21100…21600) ถ้ามี ไม่มีจึงรวมจากตารางรายรหัสงาน แล้วเทียบกับแถว "รวม" ในไฟล์
  RE.parsePlanReport = function (text) {
    const rows = parseCsv(text);
    const kind = function (v) { v = String(v || '').trim(); return v === 'แผน' ? 'plan' : v === 'ผล' ? 'result' : ''; };
    const out = { plan: {}, result: {}, source: '', fileTotal: { plan: null, result: null } };
    RE.GROUPS.forEach(function (g) { out.plan[g.code] = 0; out.result[g.code] = 0; });
    rows.forEach(function (r) {
      const k = kind(r[2]);
      if (k && /^21[1-6]00$/.test(r[0])) { out[k][r[0]] += num(r[4]); out.source = 'group'; }
    });
    if (!out.source) {
      rows.forEach(function (r) {
        const m = String(r[0] || '').match(/^(21\d{3})\s*:/), k = kind(r[2]);
        if (m && k && out[k][RE.groupOf(m[1])] !== undefined) { out[k][RE.groupOf(m[1])] += num(r[4]); out.source = 'code'; }
      });
    }
    if (!out.source) throw new Error('ไฟล์นี้ไม่ใช่รายงานแผน-ผล (ไม่พบแถวรหัสงาน/กลุ่มงานที่มี "แผน" และ "ผล")');
    rows.forEach(function (r) {
      if (String(r[0]).trim() !== 'รวม') return;
      const k = kind(r[1]) || kind(r[2]);
      if (k && out.fileTotal[k] == null) out.fileTotal[k] = num(r[4]);
    });
    ['plan', 'result'].forEach(function (k) { Object.keys(out[k]).forEach(function (c) { out[k][c] = round2(out[k][c]); }); });
    out.planTotal = round2(sumObj(out.plan));
    out.resultTotal = round2(sumObj(out.result));
    return out;
  };

  /* ======================================================================
     รูปภาพ
     ====================================================================== */
  const MAX_SIDE = 2560;
  const MAX_BYTES = 1000000;   // Firestore รับเอกสารละไม่เกิน 1 MiB

  function canvasBlob(cv, q) { return new Promise(function (res) { cv.toBlob(res, 'image/jpeg', q); }); }
  async function decode(src) {
    const blob = src instanceof Blob ? src : new Blob([src], { type: 'image/jpeg' });
    try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }); }
    catch (e) {
      return await new Promise(function (res, rej) {
        const url = URL.createObjectURL(blob);
        const im = new Image();
        im.onload = function () { URL.revokeObjectURL(url); res(im); };
        im.onerror = function () { URL.revokeObjectURL(url); rej(new Error('เปิดไฟล์รูปไม่ได้ (รองรับ JPG / PNG / WEBP)')); };
        im.src = url;
      });
    }
  }
  RE.decodeImage = decode;
  function drawScaled(img, maxSide) {
    const w0 = img.width, h0 = img.height;
    const s = Math.min(1, maxSide / Math.max(w0, h0));
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(w0 * s)); cv.height = Math.max(1, Math.round(h0 * s));
    const g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.drawImage(img, 0, 0, cv.width, cv.height);
    return cv;
  }

  // ตรวจรูปมืด / เบลอ จากภาพย่อ (ค่าประมาณ)
  function quality(cv) {
    const g = cv.getContext('2d');
    const w = cv.width, h = cv.height;
    const d = g.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    let sum = 0;
    for (let i = 0, j = 0; i < d.length; i += 4, j++) { gray[j] = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]; sum += gray[j]; }
    const mean = sum / (w * h);
    let lsum = 0, lsq = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const lap = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i];
      lsum += lap; lsq += lap * lap; n++;
    }
    const variance = n ? lsq / n - (lsum / n) * (lsum / n) : 0;
    const flags = [];
    if (mean < 55) flags.push('มืด');
    if (mean > 235) flags.push('สว่างจ้า');
    if (variance < 60) flags.push('อาจเบลอ');
    return { brightness: Math.round(mean), sharpness: Math.round(variance), flags: flags };
  }

  // หาจุดสำคัญของรูป (คน เครื่องจักร วัตถุเด่น) ด้วย smartcrop → จุดกึ่งกลาง 0..1
  async function focusPoint(cv) {
    if (!window.smartcrop) return { x: 0.5, y: 0.5 };
    const side = Math.min(cv.width, cv.height);
    try {
      const r = await smartcrop.crop(cv, { width: side * 0.6, height: side * 0.6, minScale: 0.5 });
      const c = r.topCrop;
      return { x: (c.x + c.width / 2) / cv.width, y: (c.y + c.height / 2) / cv.height };
    } catch (e) { return { x: 0.5, y: 0.5 }; }
  }

  async function takenAt(file) {
    try {
      if (window.exifr) {
        const t = await exifr.parse(file, ['DateTimeOriginal', 'CreateDate']);
        const d = t && (t.DateTimeOriginal || t.CreateDate);
        if (d instanceof Date && !isNaN(d)) return d.toISOString();
      }
    } catch (e) { /* ไม่มี EXIF */ }
    return file.lastModified ? new Date(file.lastModified).toISOString() : '';
  }

  // ประมวลผลรูป 1 ไฟล์ → { bytes (JPEG ≤ 1 MB), w, h, thumb, focus, quality, takenAt }
  RE.processPhoto = async function (file) {
    const img = await decode(file);
    let side = MAX_SIDE, q = 0.86, blob, cv;
    for (let tries = 0; tries < 10; tries++) {
      cv = drawScaled(img, side);
      blob = await canvasBlob(cv, q);
      if (blob.size <= MAX_BYTES) break;
      if (q > 0.7) q -= 0.08; else side = Math.round(side * 0.85);
    }
    if (!blob || blob.size > MAX_BYTES) throw new Error('ย่อรูป "' + file.name + '" ให้เล็กพอไม่ได้ (เกิน 1 MB) — ลองใช้รูปอื่น');
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const th = drawScaled(cv, 420);
    const thumb = th.toDataURL('image/jpeg', 0.72);
    const qa = quality(drawScaled(th, 320));
    const focus = await focusPoint(th);
    if (img.close) img.close();
    return { bytes: bytes, w: cv.width, h: cv.height, thumb: thumb, focus: focus, quality: qa, takenAt: await takenAt(file), size: bytes.length };
  };

  // พื้นที่ครอปของรูป (สัดส่วน 0..1) ให้พอดีกรอบ โดยให้จุดสำคัญอยู่กลางกรอบมากที่สุด
  // ct = สัดส่วนที่ตัดทิ้งจากขอบบนของรูป (0..0.4) เช่น ตัดชื่อกราฟที่ติดมากับรูปแคป — ไม่ใส่ = ไม่ตัด
  // z = ซูม (1 = เต็มกรอบพอดี · มากกว่า 1 = ขยายเข้าไปที่จุดสำคัญ · น้อยกว่า 1 = ย่อให้เห็นรูปมากขึ้น
  //     ต่ำสุดคือเห็นทั้งรูป ส่วนที่เหลือของกรอบเป็นสีขาว) — ผลลัพธ์ sw/sh อาจเกิน 1 และ sx/sy ติดลบได้ (= พื้นที่นอกรูป)
  RE.ZOOM_MAX = 4;
  RE.cropRect = function (pw, ph, cellAspect, fx, fy, ct, z) {
    const top = ct > 0 && ct < 0.5 ? ct : 0, rh = 1 - top;
    const pa = pw / (ph * rh);
    let sw = 1, sh = 1;
    if (pa > cellAspect) sw = cellAspect / pa; else sh = pa / cellAspect;
    z = Number(z) > 0 ? Math.min(Number(z), RE.ZOOM_MAX) : 1;
    z = Math.max(z, Math.min(sw, sh));   // ย่อได้ไม่เกิน "เห็นทั้งรูป"
    sw /= z; sh /= z;
    const cx = fx == null ? 0.5 : fx, cy = fy == null ? 0.5 : fy;
    const sx = sw <= 1 ? Math.min(Math.max(cx - sw / 2, 0), 1 - sw) : 0.5 - sw / 2;
    const shA = sh * rh;   // ความสูงจริงเทียบทั้งรูป
    const sy = sh <= 1 ? Math.min(Math.max(cy - shA / 2, top), 1 - shA) : top + rh / 2 - shA / 2;
    return { sx: sx, sy: sy, sw: sw, sh: shA };
  };

  // ครอปรูปจริงสำหรับใส่ในไฟล์ PowerPoint (ความละเอียดสูงสุดไม่เกิน ~220 จุด/นิ้วของกรอบ)
  // soft = ความกว้างขอบเบลอ (นิ้ว) — ไล่ขอบรูปเป็นสีขาวแบบ "ขอบนุ่ม" ของต้นฉบับ (พื้นหลังใต้รูปเป็นสีขาว จึงยังเป็น JPEG ได้)
  RE.cropForSlide = async function (bytes, cellWIn, cellHIn, fx, fy, soft, ct, z) {
    const img = await decode(bytes);
    const c = RE.cropRect(img.width, img.height, cellWIn / cellHIn, fx, fy, ct, z);
    const sw = c.sw * img.width, sh = c.sh * img.height;
    const outW = Math.round(Math.min(sw, cellWIn * 220));
    const outH = Math.round(outW * sh / sw);
    const cv = document.createElement('canvas');
    cv.width = outW; cv.height = outH;
    const g = cv.getContext('2d');
    g.imageSmoothingQuality = 'high';
    g.fillStyle = '#fff';
    g.fillRect(0, 0, outW, outH);   // ย่อจนเห็นทั้งรูป = ส่วนที่เหลือของกรอบเป็นสีขาว
    const k = outW / sw;            // วาดทั้งรูปตามสเกล แล้วให้กรอบตัดส่วนเกินเอง (รองรับพื้นที่นอกรูป)
    g.drawImage(img, -c.sx * img.width * k, -c.sy * img.height * k, img.width * k, img.height * k);
    if (img.close) img.close();
    if (soft) {
      const f = soft * outW / cellWIn;
      [[0, 0, f, 0, 0, 0, f, outH], [outW, 0, outW - f, 0, outW - f, 0, f, outH],
       [0, 0, 0, f, 0, 0, outW, f], [0, outH, 0, outH - f, 0, outH - f, outW, f]].forEach(function (s) {
        const gr = g.createLinearGradient(s[0], s[1], s[2], s[3]);
        gr.addColorStop(0, 'rgba(255,255,255,1)');
        gr.addColorStop(1, 'rgba(255,255,255,0)');
        g.fillStyle = gr;
        g.fillRect(s[4], s[5], s[6], s[7]);
      });
    }
    return cv.toDataURL('image/jpeg', 0.9);
  };

  // แผ่นสีขาวขอบฟุ้ง (หลังข้อความหน้าปก ตามต้นฉบับ: เติมขาว + เรืองแสง + ขอบนุ่ม) — blur = ความกว้างขอบฟุ้ง (นิ้ว)
  RE.softBoxPng = function (wIn, hIn, blurIn, opacity) {
    const dpi = 120, cw = Math.round(wIn * dpi), ch = Math.round(hIn * dpi), b = blurIn * dpi;
    const cv = document.createElement('canvas');
    cv.width = cw; cv.height = ch;
    const g = cv.getContext('2d');
    // วาดสี่เหลี่ยมไว้นอกผ้าใบ ให้เหลือแต่ "เงา" ที่เบลอแล้วตกลงมาในผ้าใบ (ใช้ได้ทุกเบราว์เซอร์)
    g.shadowColor = 'rgba(255,255,255,' + opacity + ')';
    g.shadowBlur = b;
    g.shadowOffsetX = cw;
    g.fillStyle = '#fff';
    g.fillRect(b - cw, b, cw - 2 * b, ch - 2 * b);
    return cv.toDataURL('image/png');
  };

  /* ======================================================================
     ตัวจัดวางรูปอัตโนมัติ
     แบบจัดวาง (สัดส่วน 0..1 ของพื้นที่) — เลือกแบบ + ลำดับรูปที่ "ครอปรูปทิ้งน้อยที่สุด"
     และเปลี่ยนลำดับเวลาถ่ายน้อยที่สุด
     ====================================================================== */
  const T = {
    1: [{ name: 'เต็มกรอบ', cells: [[0, 0, 1, 1]] }],
    2: [
      { name: 'ซ้าย-ขวา', cells: [[0, 0, .5, 1], [.5, 0, .5, 1]] },
      { name: 'บน-ล่าง', cells: [[0, 0, 1, .5], [0, .5, 1, .5]] }
    ],
    3: [
      { name: 'ใหญ่ซ้าย + 2 เล็ก', cells: [[0, 0, .6, 1], [.6, 0, .4, .5], [.6, .5, .4, .5]] },
      { name: 'ใหญ่บน + 2 เล็ก', cells: [[0, 0, 1, .58], [0, .58, .5, .42], [.5, .58, .5, .42]] },
      { name: '3 คอลัมน์', cells: [[0, 0, 1 / 3, 1], [1 / 3, 0, 1 / 3, 1], [2 / 3, 0, 1 / 3, 1]] },
      { name: '3 แถว', cells: [[0, 0, 1, 1 / 3], [0, 1 / 3, 1, 1 / 3], [0, 2 / 3, 1, 1 / 3]] }
    ],
    4: [
      { name: '2 × 2', cells: [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]] },
      { name: 'ใหญ่ซ้าย + 3 เล็ก', cells: [[0, 0, .64, 1], [.64, 0, .36, 1 / 3], [.64, 1 / 3, .36, 1 / 3], [.64, 2 / 3, .36, 1 / 3]] },
      { name: '4 คอลัมน์', cells: [[0, 0, .25, 1], [.25, 0, .25, 1], [.5, 0, .25, 1], [.75, 0, .25, 1]] }
    ],
    5: [
      { name: '2 บน + 3 ล่าง', cells: [[0, 0, .5, .55], [.5, 0, .5, .55], [0, .55, 1 / 3, .45], [1 / 3, .55, 1 / 3, .45], [2 / 3, .55, 1 / 3, .45]] },
      { name: 'ใหญ่ซ้าย + 4 เล็ก', cells: [[0, 0, .5, 1], [.5, 0, .25, .5], [.75, 0, .25, .5], [.5, .5, .25, .5], [.75, .5, .25, .5]] }
    ],
    6: [
      { name: '3 × 2', cells: [[0, 0, 1 / 3, .5], [1 / 3, 0, 1 / 3, .5], [2 / 3, 0, 1 / 3, .5], [0, .5, 1 / 3, .5], [1 / 3, .5, 1 / 3, .5], [2 / 3, .5, 1 / 3, .5]] },
      { name: '2 × 3', cells: [[0, 0, .5, 1 / 3], [.5, 0, .5, 1 / 3], [0, 1 / 3, .5, 1 / 3], [.5, 1 / 3, .5, 1 / 3], [0, 2 / 3, .5, 1 / 3], [.5, 2 / 3, .5, 1 / 3]] }
    ]
  };
  RE.MAX_PHOTOS = 6;
  RE.templates = function (n) { return T[Math.min(n, 6)] || []; };

  function permutations(n) {
    const out = [];
    const a = []; for (let i = 0; i < n; i++) a.push(i);
    (function rec(k) {
      if (k === n) { out.push(a.slice()); return; }
      for (let i = k; i < n; i++) { [a[k], a[i]] = [a[i], a[k]]; rec(k + 1); [a[k], a[i]] = [a[i], a[k]]; }
    })(0);
    return out;
  }
  const PERMS = {};
  function perms(n) { return PERMS[n] || (PERMS[n] = permutations(n)); }
  function inversions(p) { let c = 0; for (let i = 0; i < p.length; i++) for (let j = i + 1; j < p.length; j++) if (p[i] > p[j]) c++; return c; }

  function cellRects(tpl, area, gap) {
    return tpl.cells.map(function (c) {
      const x0 = area.x + c[0] * area.w, y0 = area.y + c[1] * area.h;
      const x1 = area.x + (c[0] + c[2]) * area.w, y1 = area.y + (c[1] + c[3]) * area.h;
      const l = c[0] > 0.001 ? gap / 2 : 0, t = c[1] > 0.001 ? gap / 2 : 0;
      const r = c[0] + c[2] < 0.999 ? gap / 2 : 0, b = c[1] + c[3] < 0.999 ? gap / 2 : 0;
      return { x: x0 + l, y: y0 + t, w: (x1 - x0) - l - r, h: (y1 - y0) - t - b };
    });
  }

  // photos: [{w, h}] เรียงตามลำดับที่ต้องการแล้ว; choice: ลำดับแบบที่ผู้ใช้เลือก (ไม่ใส่ = อัตโนมัติ)
  // คืน { name, index, count, cells: [{x,y,w,h, photo: ลำดับรูป}] }
  RE.layout = function (photos, area, gap, choice) {
    const n = Math.min(photos.length, RE.MAX_PHOTOS);
    if (!n) return { cells: [], index: 0, count: 0, name: '' };
    const tpls = T[n];
    let best = null;
    tpls.forEach(function (tpl, ti) {
      if (choice != null && choice !== ti) return;
      const rects = cellRects(tpl, area, gap);
      perms(n).forEach(function (p) {
        let loss = 0;
        for (let i = 0; i < n; i++) {
          const ph = photos[p[i]], r = rects[i];
          const pa = ph.w / ph.h, ca = r.w / r.h;
          loss += (1 - Math.min(pa, ca) / Math.max(pa, ca)) * (r.w * r.h);
        }
        loss = loss / (area.w * area.h) + inversions(p) * 0.04;
        if (!best || loss < best.loss - 1e-9) best = { loss: loss, ti: ti, rects: rects, p: p };
      });
    });
    return {
      name: tpls[best.ti].name, index: best.ti, count: tpls.length,
      cells: best.rects.map(function (r, i) { return Object.assign({ photo: best.p[i] }, r); })
    };
  };

  /* ======================================================================
     แบบร่างสไลด์ (ใช้ร่วม: หน้าตัวอย่างบนเว็บ + PowerPoint)
     ชนิดชิ้นส่วน: bg, image, photo, text, rect, ellipse, line, chart, placeholder
     ====================================================================== */
  const A = function (name) { return 'assets/' + name; };

  // หัวเรื่องทุกหน้า: ชิดขอบบนพื้นที่สีขาวของกรอบ (ขอบขาวเริ่มที่ ~0.21 นิ้ว)
  const TITLE_Y = 0.3;
  function title(text, y, size) {
    return { type: 'text', x: 2.4, y: y || TITLE_Y, w: 17.3, h: 0.8, text: text, size: size || 26, bold: true, color: NAVY, align: 'center', valign: 'middle' };
  }

  // หน้าปก — ctx: { mk, meetingText, cover: {id, w, h, fx, fy} | null, logo: data URL ตรากรมที่อัปโหลด (ไม่มี = ใช้ตราเดิม) }
  RE.slideCover = function (ctx) {
    const area = { x: 2.583, y: 0.375, w: 17.083, h: 10.514 };
    const els = [{ type: 'bg', src: A('frame-title.jpg') }];
    // รูปปก: ขอบนุ่มตามต้นฉบับ (softEdge ~0.12 นิ้ว)
    if (ctx.cover) els.push(Object.assign({ type: 'photo', id: ctx.cover.id, pw: ctx.cover.w, ph: ctx.cover.h, fx: ctx.cover.fx, fy: ctx.cover.fy, z: ctx.cover.z, soft: 0.14 }, area));
    else els.push(Object.assign({ type: 'image', src: A('cover-default.jpg'), pw: 2400, ph: 1599, soft: 0.14 }, area));
    // ตรากรมและป้ายน้ำเงิน — ctx.img = { logo: {x, y, w}, badge: {x, y, w} } ที่ผู้ใช้ลากเอง (ไม่มี = ตำแหน่งเดิม) สูงตามสัดส่วน
    const img = ctx.img || {};
    const place = function (key) {
      const d = RE.COVER_IMG[key], a = img[key], L = RE.FX_LIMIT, ratio = d.h / d.w;
      if (!a) return { x: d.x, y: d.y, w: d.w, h: d.h };
      const w = clampNum(a.w, d.minW, Math.min(L.x1 - L.x0, (L.bottom - L.top) / ratio)), h = w * ratio;
      return { x: clampNum(a.x, L.x0, L.x1 - w), y: clampNum(a.y, L.top, L.bottom - h), w: w, h: h };
    };
    const lg = place('logo'), bd = place('badge');
    els.push(Object.assign({ type: 'image', src: ctx.logo || A('cover-logo.png') }, lg));
    // ข้อความในป้าย: ไม่ได้แก้ = ใช้ภาพป้ายเดิม ; แก้แล้ว = ภาพป้ายเปล่า + ตัวหนังสือ (บรรทัดแรกใหญ่ บรรทัดถัดไปเล็ก สูงสุด 3 บรรทัด)
    const custom = String(ctx.badgeText || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean).slice(0, 3);
    const isDefault = !custom.length || custom.join('\n') === RE.BADGE_TEXT;
    els.push(Object.assign({ type: 'image', src: A(isDefault ? 'cover-badge.png' : 'cover-badge-blank.png') }, bd));
    if (!isDefault) {
      const k = bd.w / RE.COVER_IMG.badge.w;
      const sizes = custom.map(function (s, i) { return i ? 20 : 28; });
      const total = sizes.reduce(function (s, v) { return s + v * 1.45 / 72; }, 0);
      const fitH = Math.min(1, 1.17 / total);   // ความสูงใช้ได้ในป้าย (นิ้ว ที่ขนาดเดิม)
      let y = bd.y + bd.h / 2 - total * fitH * k / 2;
      custom.forEach(function (s, i) {
        const base = sizes[i] * fitH, fit = Math.min(1, 4.85 / (textWidthIn(s, base) * 1.04));
        const size = Math.max(6, Math.round(base * fit * k * 10) / 10), h = sizes[i] * fitH * k * 1.45 / 72;
        els.push({ type: 'text', x: bd.x, y: y, w: bd.w, h: h, text: s, size: size, color: 'FFFFFF', align: 'center', valign: 'middle', wrap: false });
        y += h;
      });
    }
    // ข้อความบนปก มีแผ่นขาวขอบฟุ้งรองหลังตามต้นฉบับ (กว้างตามความยาวข้อความ)
    // บรรทัดล่างกด Enter เพิ่มบรรทัดได้ — เกิน 3 บรรทัดรวม จะบีบระยะและย่อตัวอักษรให้อยู่ในกรอบรูป
    let lower = String(ctx.meetingText || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!lower.length) lower = ['การประชุมประจำเดือน ' + RE.mkLabel(RE.nextMk(ctx.mk))];
    const lines = [{ type: 'text', x: 5.55, y: 7.0, w: 11.0, h: 1.15, text: ctx.orgText || 'แขวงทางหลวงระยอง', size: 42 }]
      .concat(lower.map(function (s) { return { type: 'text', x: 3.55, y: 8.25, w: 15.0, h: 1.1, text: s, size: 38 }; }));
    // ระยะระหว่างกึ่งกลางบรรทัด (นิ้ว) — 2-3 บรรทัดใช้ตำแหน่งตามต้นฉบับ
    const pitch = lines.length > 3 ? 2.75 / (lines.length - 1) : 1.225;
    const scale = Math.min(1, pitch / 1.15);
    const boxes = [], texts = [];
    // ctx.adj[i] = { dx, dy (นิ้ว เลื่อนจากตำแหน่งอัตโนมัติ), size (pt) } ของบรรทัดที่ i (0 = บรรทัดบน) — ผู้ใช้ปรับเองบนสไลด์ตัวอย่าง
    const adj = ctx.adj || [];
    lines.forEach(function (t, i) {
      if (i > 0) t.y = (lines.length > 3 ? 7.45 : 7.575) + i * pitch - t.h / 2;
      if (lines.length > 3) {
        if (i === 0) t.y = 7.45 - t.h / 2;
        t.size = Math.round(t.size * scale);
      }
      const a = adj[i] || {};
      if (a.size > 0) t.size = Math.min(90, Math.max(12, Math.round(a.size)));
      const tw = textWidthIn(t.text, t.size) * 1.05 + 0.3;
      const cx = Math.min(19, Math.max(1, t.x + t.w / 2 + (+a.dx || 0))), cy = Math.min(10.85, Math.max(0.4, t.y + t.h / 2 + (+a.dy || 0)));
      t.w = Math.min(19.5, Math.max(t.w, tw + 0.6)); t.h = Math.max(t.h, t.size / 72 * 1.35);
      t.x = cx - t.w / 2; t.y = cy - t.h / 2; t.cvLine = i;
      const B = 0.2 * Math.min(1, t.size / 38);
      const bw = Math.min(t.w, tw) + 2 * B, bh = t.size / 72 * 1.25 + 2 * B;
      boxes.push({ type: 'softbox', x: t.x + (t.w - bw) / 2, y: t.y + (t.h - bh) / 2, w: bw, h: bh, blur: B, opacity: 0.85 });
      texts.push(Object.assign(t, { bold: true, color: NAVY, align: 'center', valign: 'middle' }));
    });
    // แผ่นขาวทั้งหมดอยู่ใต้ข้อความทั้งหมด แผ่นของบรรทัดถัดไปจะได้ไม่บังตัวอักษร
    els.push.apply(els, boxes.concat(texts));
    return { kind: 'cover', title: 'หน้าปก', els: els, fx: [Object.assign({ key: 'logo', minW: RE.COVER_IMG.logo.minW }, lg), Object.assign({ key: 'badge', minW: RE.COVER_IMG.badge.minW }, bd)] };
  };
  // ตำแหน่งเดิมของตรากรมและป้ายบนหน้าปก (นิ้ว) · FX_LIMIT = ขอบเขตที่ลากได้ (พื้นที่ด้านในกรอบสไลด์)
  RE.COVER_IMG = { logo: { x: 9.833, y: 2.458, w: 2.167, h: 2.167, minW: 0.6 }, badge: { x: 8.375, y: 5.153, w: 5.5, h: 1.389, minW: 2 } };
  RE.FX_LIMIT = { x0: 2.45, x1: 19.75, top: 0.25, bottom: 10.9 };
  RE.BADGE_TEXT = 'รายงานผลการปฏิบัติงาน\nหมวดทางหลวงเชิงเนิน';
  function clampNum(v, lo, hi) { v = Number(v); return Math.min(Math.max(lo, hi), Math.max(lo, isFinite(v) ? v : lo)); }

  // ความกว้างข้อความ (นิ้ว) ด้วยฟอนต์ Prompt — วัดจริงด้วย canvas ถ้าวัดไม่ได้ใช้ค่าประมาณ
  let measureCtx = null;
  function textWidthIn(s, sizePt) {
    try {
      if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
      measureCtx.font = '100px Prompt, "Noto Sans Thai", "Thonburi", sans-serif';
      return measureCtx.measureText(String(s)).width / 100 * sizePt / 72;
    } catch (e) {
      return String(s).replace(/[ัิ-ฺ็-๎]/g, '').length * 0.5 * sizePt / 72;
    }
  }

  // หน้ารายรหัสงาน — a: ผลสรุปรหัสงาน, unit: หน่วยนับ, photos: [{id, w, h, fx, fy}], choice: แบบจัดวางที่เลือก
  RE.PHOTO_AREA = { x: 2.75, y: 3.85, w: 10.5, h: 6.42 };
  RE.slideWork = function (a, unit, photos, choice) {
    const els = [{ type: 'bg', src: A('frame-work.jpg') }];
    els.push(title('รหัส ' + a.code + ' ' + a.name, TITLE_Y, a.name.length > 45 ? 20 : 26));

    // รายการสายทาง — แบบต้นฉบับ: สายละ 1 บรรทัด จัดกลาง
    //   "ทล.3139   ตอน บ้านแลง – หาดใหญ่   กม. 12+000 - กม. 13+000   ( 400 ตร.ม. )"
    // ≤ 4 สาย: คอลัมน์เดียวกลางสไลด์ / มากกว่านั้น: แบ่ง 2 ฝั่งซ้าย-ขวา มีเส้นคั่นกลาง
    const SP = '   ';
    // สไลด์รวมกลุ่มงาน: ขึ้นต้นบรรทัดด้วยรหัสย่อย และใช้หน่วยนับของรหัสนั้น
    const rowsL = a.lines.map(function (L) {
      const sec = RE.sectionName(L.route, L.ctrl, L.fromM);
      return (a.merged ? L.code + SP : '') + 'ทล.' + L.route + SP + (/^ตอน/.test(sec) ? sec : 'ตอน ' + sec) + SP +
        ((L.fromM === L.toM) ? 'กม. ' + RE.mToKm(L.fromM) : 'กม. ' + RE.mToKm(L.fromM) + ' - กม. ' + RE.mToKm(L.toM)) + SP +
        '( ' + RE.fmtQty(L.qty) + ' ' + (L.unit || unit) + ' )';
    });
    const n = rowsL.length;
    // พื้นที่ระหว่างหัวเรื่อง (ยกขึ้นบนแล้ว) กับเส้นคั่นยอดรวม — ตัวอักษรใหญ่พอให้อ่านจากท้ายห้องประชุมได้
    const top = 1.15, avail = 1.82;
    const twoCol = n > 4;
    const per = twoCol ? Math.ceil(n / 2) : n;
    const rowH = Math.min(0.5, avail / Math.max(per, 1));
    const colW = twoCol ? 8.5 : 17.3;
    // ขนาดตัวอักษร: ตามความสูงแถว แล้วลดลงถ้าบรรทัดยาวเกินกรอบ
    let size = Math.min(twoCol ? 16 : 20, rowH * 72 * 0.6);
    rowsL.forEach(function (t) {
      const fit = (colW - 0.3) / textWidthIn(t, 1);
      if (fit < size) size = fit;
    });
    size = Math.max(10, Math.round(size * 2) / 2);
    const x0s = twoCol ? [2.4, 11.2] : [2.4];
    const bandY = top + (avail - per * rowH) / 2;
    // ทั้งกลุ่มอยู่กลางคอลัมน์ แต่ทุกบรรทัดเริ่มที่แนวเดียวกัน (ชิดซ้ายตามบรรทัดที่ยาวที่สุดของฝั่งนั้น)
    x0s.forEach(function (x0, side) {
      const part = rowsL.slice(side * per, side * per + per);
      const widest = part.reduce(function (m, t) { return Math.max(m, textWidthIn(t, size)); }, 0);
      // เผื่อความกว้าง ~10% — ค่าที่วัดได้อาจแคบกว่าที่แสดงจริง (ฟอนต์ยังโหลดไม่เสร็จ / PowerPoint วาดกว้างกว่า)
      // ไม่งั้นท้ายบรรทัด เช่น " )" จะถูกตัดหาย — กล่องชิดซ้าย จึงขยายไปทางขวาได้โดยตัวอักษรไม่เลื่อน
      const bw = Math.min(colW, widest * 1.15 + 0.4);
      const bx = x0 + (colW - Math.min(colW, widest + 0.1)) / 2;
      part.forEach(function (t, i) {
        els.push({ type: 'text', x: bx, y: bandY + i * rowH, w: bw, h: rowH, text: t, size: size, color: INK, align: 'left', valign: 'middle', inset: 0, wrap: false });
      });
    });
    if (twoCol) els.push({ type: 'rect', x: 11.05, y: bandY, w: 0.02, h: per * rowH, fill: 'B8C4D6' });
    // เส้นคั่นก่อนยอดรวม
    els.push({ type: 'line', x: 6.4, y: 3.02, w: 9.3, color: 'B8C4D6', lineW: 0.75 });
    els.push({ type: 'text', x: 2.4, y: 3.04, w: 17.3, h: 0.6, runs: [
      { text: 'รวม   ', size: 20, bold: true, color: INK },
      { text: a.qtyParts ? a.qtyParts.map(function (q) { return RE.fmtQty(q.qty) + ' ' + q.unit; }).join('  +  ') : RE.fmtQty(a.qty) + ' ' + unit, size: 20, bold: true, color: INK }], align: 'center', valign: 'middle' });

    // รูป
    const lay = RE.layout(photos, RE.PHOTO_AREA, 0.1, choice);
    if (!photos.length) els.push(Object.assign({ type: 'placeholder', text: 'ยังไม่มีรูป — ลากรูปมาวางได้' }, RE.PHOTO_AREA));
    lay.cells.forEach(function (c) {
      const p = photos[c.photo];
      els.push({ type: 'photo', id: p.id, pw: p.w, ph: p.h, fx: p.fx, fy: p.fy, z: p.z, x: c.x, y: c.y, w: c.w, h: c.h });
    });

    // กล่องค่าใช้จ่าย — ตำแหน่ง/ขนาดตัวอักษรวัดจากต้นฉบับ (รายงานเดือน มิ.ย. 69):
    // Prompt 16pt, ระยะบรรทัดคงที่ 24.76pt, ระยะห่างตัวอักษร 1.06pt, ชิดบน ไม่มีขอบใน
    // (กล่องตัวเลขขยายไปทางซ้ายเผื่อยอดหลักล้าน — ขอบขวาตรงต้นฉบับ)
    const BLK = '000000';
    const T16 = { size: 16, color: BLK, lineSpacingPt: 24.76, charSpacing: 1.06, inset: 0 };
    const tx = function (o) { return Object.assign({ type: 'text' }, T16, o); };
    els.push({ type: 'rect', x: 13.667, y: 4.054, w: 5.665, h: 6.206, fill: 'FFFFFF', line: 'FAC02E', lineW: 9, radius: 0.15 });
    els.push({ type: 'rect', x: 14.551, y: 3.727, w: 3.943, h: 0.868, fill: 'FFE7B0', radius: 0.1, shadow: true });
    els.push({ type: 'text', x: 14.821, y: 3.958, w: 3.403, h: 0.5, text: 'ค่าใช้จ่ายในการปฏิบัติงาน', size: 20, color: BLK, align: 'center', lineSpacingPt: 31.89, inset: 0 });
    const rows = [['ค่าวัสดุ', a.mat], ['ค่าแรงงาน', a.lab], ['ค่าเช่าเครื่องจักร', a.rent], ['ค่าน้ำมันเชื้อเพลิง', a.fuel]];
    const rowY = [4.987, 5.707, 6.418, 7.074], valY = [5.01, 5.73, 6.444, 7.1], chkY = [4.971, 5.691, 6.402, 7.058];
    const lineY = [5.493, 6.204, 6.924, 7.576];
    rows.forEach(function (r, i) {
      els.push({ type: 'ellipse', x: 14.035, y: chkY[i], w: 0.32, h: 0.32, fill: 'FFFFFF', line: '555555', lineW: 1, text: '✓', size: 13, bold: true, color: RED });
      els.push(tx({ x: 14.594, y: rowY[i], w: 2.776, h: 0.4, text: r[0] }));
      els.push(tx({ x: 16.2, y: valY[i], w: 2.518, h: 0.4, text: RE.fmt(r[1]) + '  บาท', align: 'right' }));
      els.push({ type: 'line', x: 14.013, y: lineY[i], w: 4.942, color: '444444', lineW: 0.75 });
    });
    // สไลด์รวมที่มีหลายหน่วยนับ: Unit Cost / ผลงานเฉลี่ย คิดรวมไม่ได้ → แสดง "-"
    const noRate = a.sameUnit === false;
    if (a.qtyParts && a.sameUnit) unit = a.qtyParts[0].unit;
    const perDayTxt = noRate ? '-' : a.perDay >= 100 ? RE.fmt(a.perDay, 0) : RE.fmt(a.perDay, 2);
    // [หัวข้อ, ค่า, หน่วย, สีค่า, y หัวข้อ, y ค่า, y หน่วย, x หน่วย, หน่วยตัวหนา+เอียง]
    const tot = [
      ['รวม', RE.fmt(a.total), 'บาท', BLK, 7.884, 7.892, 7.875, 17.73, true],
      ['Unit Cost', noRate ? '-' : RE.fmt(a.unitCost), noRate ? '' : 'บาท/' + unit, RED, 8.371, 8.378, 8.378, 17.73, false],
      ['ผลงานเฉลี่ย', perDayTxt, noRate ? '' : unit + '/วัน', RED, 8.871, 8.868, 8.869, 17.734, false]
    ];
    els.push({ type: 'ellipse', x: 13.898, y: 7.784, w: 0.5, h: 0.5, fill: 'FAC02E', line: 'E09A00', lineW: 1.5, text: '★', size: 15, bold: true, color: 'FFFFFF' });
    tot.forEach(function (t) {
      els.push(tx({ x: 14.594, y: t[4], w: 2.591, h: 0.4, text: t[0], bold: true }));
      els.push(tx({ x: 15.2, y: t[5], w: 2.268, h: 0.4, text: t[1], bold: true, color: t[3], align: 'right' }));
      els.push(tx({ x: t[7], y: t[6], w: 1.6, h: 0.4, text: t[2], bold: t[8], italic: t[8] }));
    });
    return { kind: 'work', title: a.code + ' ' + a.name + (a.merged ? ' (รวม ' + a.subs.join(', ') + ')' : ''), els: els, layout: lay };
  };

  // สรุปผลงานประจำเดือน (กราฟวงกลม 2 รูป) — ใช้กรอบเมนู "รายงานผลการปฏิบัติงาน" ตามต้นฉบับ
  RE.slideMonthSummary = function (mk, aggs) {
    const els = [{ type: 'bg', src: A('frame-work.jpg') }];
    els.push({ type: 'text', x: 2.4, y: TITLE_Y, w: 17.3, h: 1.3, text: 'สรุปผลงานบำรุงปกติ\nประจำเดือน ' + RE.mkLabel(mk), size: 26, bold: true, color: NAVY, align: 'center', valign: 'middle', lineSpacing: 1.3 });
    const byGroup = {};
    aggs.forEach(function (a) { byGroup[a.group] = (byGroup[a.group] || 0) + a.total; });
    const gs = RE.GROUPS.filter(function (g) { return byGroup[g.code] > 0; });
    const cats = [['ค่าวัสดุ', 'mat', '5B9BD5'], ['ค่าแรงงาน', 'lab', 'BFBFBF'], ['ค่าเช่า', 'rent', '4472C4'], ['ค่าน้ำมันเชื้อเพลิง', 'fuel', 'C5E0B4']];
    const catVals = cats.map(function (c) { return aggs.reduce(function (s, a) { return s + a[c[1]]; }, 0); });
    [['แต่ละรหัสงาน', 3.0], ['ตามหมวดค่าใช้จ่าย', 11.2]].forEach(function (b) {
      els.push({ type: 'rect', x: b[1], y: 2.45, w: 7.2, h: 1.2, fill: 'FFFFFF', radius: 0.05, shadow: true });
      els.push({ type: 'text', x: b[1], y: 2.45, w: 7.2, h: 1.2, runs: [
        { text: 'กราฟแสดงสัดส่วนการใช้งบประมาณบำรุงปกติ\n', size: 20, bold: true, color: INK },
        { text: b[0], size: 20, bold: true, color: '010A81' }], align: 'center', valign: 'middle' });
    });
    // วงกลมไม่มีป้ายรอบนอก (ชิ้นเล็กติดกันทำให้ป้ายทับกัน) — ใช้คำอธิบายสีด้านขวาของวงกลมแทน:
    // ชื่อ (ตัวหนา) + ยอดเงินและร้อยละ บรรทัดละรายการ ปิดท้ายด้วยยอดรวม
    // D = เส้นผ่านศูนย์กลางวงกลม, SLOT = ช่องที่เว้นไว้ให้วงกลม (คำอธิบายสีอยู่ตำแหน่งเดิมเสมอ วงกลมอยู่กลางช่อง)
    const CY = 7.0, D = 2.6, SLOT = 3.2, ROW = 0.86;
    function pieBlock(x0, rows) {
      const tot = rows.reduce(function (s, r) { return s + r.v; }, 0);
      els.push({ type: 'chart', kind: 'pie', noLabels: true, x: x0 + (SLOT - D) / 2, y: CY - D / 2, w: D, h: D, plot: { x: 0.02, y: 0.02, w: 0.96, h: 0.96 },
        labels: rows.map(function (r) { return r.name; }), values: rows.map(function (r) { return r.v; }), colors: rows.map(function (r) { return r.color; }) });
      const lx = x0 + SLOT + 0.25, lw = 4.1;
      let y = CY - (rows.length * ROW + 0.55) / 2;
      rows.forEach(function (r) {
        els.push({ type: 'rect', x: lx, y: y + 0.1, w: 0.28, h: 0.28, fill: r.color, radius: 0.04 });
        els.push({ type: 'text', x: lx + 0.4, y: y, w: lw - 0.4, h: 0.46, text: r.name, size: 16, bold: true, color: INK, valign: 'middle', inset: 0, wrap: false });
        els.push({ type: 'text', x: lx + 0.4, y: y + 0.41, w: lw - 0.4, h: 0.4, runs: [
          { text: RE.fmt(r.v) + ' บาท   ', color: INK },
          { text: '(' + RE.fmt(tot ? r.v / tot * 100 : 0) + '%)', color: RED, bold: true }], size: 15, valign: 'middle', inset: 0, wrap: false });
        y += ROW;
      });
      els.push({ type: 'line', x: lx, y: y + 0.02, w: lw, color: 'B8C4D6', lineW: 0.75 });
      els.push({ type: 'text', x: lx + 0.4, y: y + 0.08, w: lw - 0.4, h: 0.48, text: 'รวม   ' + RE.fmt(tot) + ' บาท', size: 16, bold: true, color: NAVY, valign: 'middle', inset: 0, wrap: false });
    }
    pieBlock(3.0, gs.map(function (g) { return { name: g.code + ' ' + g.name, v: Math.round(byGroup[g.code] * 100) / 100, color: g.color }; }));
    const nz = cats.map(function (c, i) { return i; }).filter(function (i) { return catVals[i] > 0; });
    pieBlock(11.2, nz.map(function (i) { return { name: cats[i][0], v: Math.round(catVals[i] * 100) / 100, color: cats[i][2] }; }));
    return { kind: 'summary', title: 'สรุปผลงานประจำเดือน', els: els };
  };

  // สรุปแผนงาน - ผลงาน ตามรหัสงาน (6 กลุ่ม)
  RE.slidePlan = function (mk, plan, cum, banner) {
    const els = [{ type: 'bg', src: A('frame-plan.jpg') }];
    els.push({ type: 'text', x: 2.4, y: TITLE_Y, w: 17.3, h: 1.3, text: 'สรุปแผนงาน - ผลงาน ตามรหัสงาน\nปีงบประมาณ ' + cum.fy, size: 26, bold: true, color: NAVY, align: 'center', valign: 'middle', lineSpacing: 1.3 });
    const planG = (plan && plan.groups) || {};
    // % แผน และ % ผล ใช้ฐานเดียวกัน = แผนทั้งปีรวมทุกกลุ่ม
    const pTot = cum.planTotal || 0;
    RE.GROUPS.forEach(function (g, i) {
      const col = i % 3 === 0 ? 0 : (i % 3 === 1 ? 1 : 2);
      const order = [0, 3, 1, 4, 2, 5];   // เรียงตามต้นฉบับ: คอลัมน์ละ 2 กลุ่ม
      const k = order.indexOf(i);
      const cx = [3.85, 8.95, 14.2][Math.floor(k / 2)], cy = [2.55, 4.45][k % 2];
      void col;
      const pv = Number(planG[g.code]) || 0, rv = cum.groups[g.code] || 0;
      // ขนาดตัวอักษรใหญ่พอให้อ่านจากท้ายห้องประชุมได้
      els.push({ type: 'rect', x: cx - 0.1, y: cy, w: 1.2, h: 0.6, fill: g.color, text: g.code, size: 21, bold: true, color: 'FFFFFF' });
      els.push({ type: 'text', x: cx + 1.3, y: cy - 0.02, w: 4.1, h: 0.62, text: g.name, size: 20, bold: true, color: INK, valign: 'middle', wrap: false });
      els.push({ type: 'text', x: cx + 1.3, y: cy + 0.6, w: 4.1, h: 0.5, runs: [
        { text: 'แผน   ', bold: true, color: INK }, { text: pv ? RE.fmt(pv, 0) + ' ( ' + RE.fmt(pTot ? pv / pTot * 100 : 0) + '% )' : '-', color: INK }], size: 19, valign: 'middle', wrap: false });
      els.push({ type: 'text', x: cx + 1.3, y: cy + 1.1, w: 4.1, h: 0.5, runs: [
        { text: 'ผล     ', bold: true, color: INK }, { text: RE.fmt(rv, 0) + ' ( ', color: INK },
        { text: RE.fmt(pTot ? rv / pTot * 100 : 0) + '%', color: RED }, { text: ' )', color: INK }], size: 19, valign: 'middle', wrap: false });
    });
    // แบนเนอร์ท้ายหน้า: ใช้รูปที่เลือกไว้ (banner = photoSpec) ไม่มี = รูปเดิมของระบบ
    const bannerArea = { x: 3.15, y: 6.55, w: 15.9, h: 3.43 };
    if (banner) els.push(Object.assign({ type: 'photo', id: banner.id, pw: banner.w, ph: banner.h, fx: banner.fx, fy: banner.fy, z: banner.z }, bannerArea));
    else els.push(Object.assign({ type: 'image', src: A('plan-banner.jpg') }, bannerArea));
    return { kind: 'plan', title: 'แผน-ผล ตามรหัสงาน', els: els };
  };

  // กราฟเส้นแผน/ผลสะสม (แบบเดียวกับกราฟของระบบกรม) + ป้ายค่าของเดือนที่ทำรายงาน
  // พื้นที่วาดเส้น (plot) ล็อกเป็นสัดส่วนของกรอบ ทั้งใน PowerPoint และตัวอย่างบนเว็บ ป้ายค่าจึงวางตรงจุดได้
  const BUD_PLAN = 'FF6600', BUD_RES = '1E7B1E';
  function budgetChartEls(els, box, sr) {
    const PL = { x: 0.085, y: 0.04, w: 0.895, h: 0.72 };
    const vals = sr.plan.concat(sr.result).filter(function (v) { return v != null; });
    const max = Math.max(120, Math.ceil(Math.max.apply(null, vals.concat([0])) / 20) * 20);
    const nm = function (t, v) { return v == null ? t : t + '  ' + RE.fmt(v); };
    els.push({ type: 'chart', kind: 'line', x: box.x, y: box.y, w: box.w, h: box.h, plot: PL, max: max, labels: sr.labels, axisTitle: 'เปอร์เซ็นต์งาน',
      series: [{ name: nm('แผน', sr.curPlan), color: BUD_PLAN, values: sr.plan }, { name: nm('ผล', sr.curResult), color: BUD_RES, values: sr.result }] });
    // ป้ายค่าเดือนที่ทำรายงาน (2 บรรทัด: เดือน / แผน 92.62) วางข้างจุด — ป้ายชนกันให้ดันแยกบน-ล่าง
    const i = sr.idx, n = sr.labels.length;
    const px = box.x + box.w * (PL.x + PL.w * (i + 0.5) / n);
    const py = function (v) { return box.y + box.h * (PL.y + PL.h * (1 - v / max)); };
    const BW = 1.55, BH = 0.66, GAP = 0.08;
    const top = box.y + box.h * PL.y, bot = box.y + box.h * (PL.y + PL.h);
    // เส้นแนวตั้งที่เดือนรายงาน + ป้ายเดือนสีดำบนแกนล่าง (แบบกราฟของระบบกรม)
    els.push({ type: 'rect', x: px - 0.008, y: top, w: 0.016, h: bot - top + 0.05, fill: '555555' });
    els.push({ type: 'rect', x: px - 0.5, y: bot + 0.05, w: 1.0, h: 0.32, fill: '000000', text: sr.labels[i], size: 12, bold: true, color: 'FFFFFF' });
    const tags = [['แผน', sr.curPlan, BUD_PLAN], ['ผล', sr.curResult, BUD_RES]].filter(function (t) { return t[1] != null; })
      .map(function (t) { return { t: t, py: py(t[1]), y: py(t[1]) - BH / 2 }; });
    // จุดเดือนรายงานขยายใหญ่ (ขอบขาว)
    tags.forEach(function (g) { els.push({ type: 'ellipse', x: px - 0.09, y: g.py - 0.09, w: 0.18, h: 0.18, fill: g.t[2], line: 'FFFFFF', lineW: 1.5 }); });
    // ป้ายค่า: แผนไว้บน ผลไว้ล่างเสมอ (เหมือนต้นแบบ) — ค่าใกล้กันให้ดันแยก แล้วบีบให้อยู่ในพื้นที่กราฟโดยไม่ทับกัน
    if (tags.length === 2) {
      const a = tags[0], b = tags[1];   // a = แผน (บน), b = ผล (ล่าง)
      const mid = (a.y + b.y) / 2;
      if (b.y - a.y < BH + GAP) { a.y = mid - (BH + GAP) / 2; b.y = mid + (BH + GAP) / 2; }
      if (b.y + BH > bot) { b.y = bot - BH; a.y = Math.min(a.y, b.y - BH - GAP); }
      if (a.y < top) { a.y = top; b.y = Math.max(b.y, a.y + BH + GAP); }
    } else if (tags.length === 1) tags[0].y = Math.min(Math.max(tags[0].y, top), bot - BH);
    const bx = i >= 2 ? px - BW - 0.25 : px + 0.25;
    tags.forEach(function (g) {
      const y = g.y;
      els.push({ type: 'rect', x: bx, y: y, w: BW, h: BH, fill: 'FFFFFF', line: g.t[2], lineW: 1.25 });
      els.push({ type: 'text', x: bx, y: y + 0.03, w: BW, h: 0.26, text: sr.labels[i], size: 11, color: '333333', align: 'center', valign: 'middle', inset: 0, wrap: false });
      els.push({ type: 'text', x: bx, y: y + 0.29, w: BW, h: 0.34, runs: [{ text: g.t[0] + ' ', bold: true, color: '000000' }, { text: RE.fmt(g.t[1]), bold: true, color: '000000' }], size: 15, align: 'center', valign: 'middle', inset: 0, wrap: false });
    });
  }

  // กราฟความก้าวหน้าการใช้งบประมาณ — แนบรูปกราฟที่แคปจากระบบของกรม (img = photoSpec) = วางรูปเต็มกรอบโดยไม่ครอป
  // ไม่แนบรูป = ระบบวาดกราฟเอง จากแผนรายเดือน (plan.monthlyPlan) และผลสะสมในระบบ (RE.budgetSeries)
  // pct = { plan, result } — % แผน/ผลสะสม ที่อ่านจากรูปกราฟ (แก้เองได้)
  RE.slideBudget = function (mk, plan, cum, img, pct) {
    const els = [{ type: 'bg', src: A('frame-budget.jpg') }];
    els.push({ type: 'text', x: 2.4, y: TITLE_Y, w: 17.3, h: 1.3, text: 'กราฟแสดงความก้าวหน้า\nการใช้งบประมาณบำรุงปกติ', size: 26, bold: true, color: NAVY, align: 'center', valign: 'middle', lineSpacing: 1.3 });
    const box = { x: 3.1, y: 2.25, w: 15.9, h: 6.55 };
    if (img && img.w && img.h) {
      const ar = img.w / img.h;
      const w = ar > box.w / box.h ? box.w : box.h * ar, h = w / ar;
      els.push({ type: 'photo', id: img.id, pw: img.w, ph: img.h, fx: img.fx, fy: img.fy, z: img.z, x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w: w, h: h });
    } else {
      const sr = RE.budgetSeries(plan, cum, pct);
      if (sr.plan.concat(sr.result).some(function (v) { return v != null; })) budgetChartEls(els, box, sr);
      else els.push({ type: 'rect', x: box.x, y: box.y, w: box.w, h: box.h, fill: 'F4F6FA', line: 'BBBBBB', lineW: 0.75, text: 'ยังไม่มีข้อมูลกราฟ (แท็บ ④ → แผน-ผล → นำเข้าไฟล์แผนรายปี)', size: 18, color: '888888' });
    }
    // 2 บรรทัดใต้กราฟ จัดเป็นคอลัมน์ให้ตัวเลขตรงกัน:
    //   แผนงานบำรุงปกติ   5,706,614.44  บาท   คิดเป็น   100.00 %  ของงบประมาณที่ได้รับ
    //   ผลงานบำรุงปกติ   5,124,968.56  บาท   คิดเป็น    83.18 %  ( ผลน้อยกว่าแผน 9.44 % )
    // ยอดเงินจากแผน-ผลตามกลุ่มงาน, % จากช่องแผนสะสม/ผลสะสม → % แผนรายเดือน (ไม่มี % ผล = คิดจากยอดเงิน)
    const num = function (v) { return v == null || v === '' || !isFinite(v) ? null : Number(v); };
    let pP = pct ? num(pct.plan) : null;
    if (pP == null) pP = RE.budgetSeries(plan, cum, null).curPlan;
    let pR = pct ? num(pct.result) : null;
    if (pR == null && cum.planTotal) pR = cum.resultTotal / cum.planTotal * 100;
    const SZ = 19.5, BLK = '000000';
    const tail2 = [];
    if (pR != null && pP != null) {
      const d = Math.round((pR - pP) * 100) / 100;
      tail2.push({ text: '( ', color: BLK }, { text: 'ผล', bold: true, color: BLK },
        { text: d >= 0 ? 'มากกว่า' : 'น้อยกว่า', bold: true, color: RED }, { text: 'แผน ', bold: true, color: BLK },
        { text: RE.fmt(Math.abs(d)), bold: true, color: RED }, { text: ' %', bold: true, color: RED });
      tail2.push({ text: ' )', color: BLK });
    }
    const rowsB = [
      ['แผนงานบำรุงปกติ', RE.fmt(cum.planTotal || 0), 'บาท', 'คิดเป็น', '100.00 %', [{ text: 'ของงบประมาณที่ได้รับ', color: BLK }]],
      ['ผลงานบำรุงปกติ', RE.fmt(cum.resultTotal || 0), 'บาท', 'คิดเป็น', pR != null ? RE.fmt(pR) + ' %' : '-', tail2]
    ];
    const runsW = function (rs) { return rs.reduce(function (s, r) { return s + textWidthIn(r.text, SZ) * (r.bold ? 1.06 : 1); }, 0); };
    const colW = [0, 1, 2, 3, 4].map(function (c) { return Math.max(textWidthIn(rowsB[0][c], SZ), textWidthIn(rowsB[1][c], SZ)) * 1.05 + 0.05; });
    colW.push(Math.max(runsW(rowsB[0][5]), runsW(rowsB[1][5])) * 1.05 + 0.1);
    const GAP = [0.4, 0.25, 0.45, 0.3, 0.3];
    const totW = colW.reduce(function (s, w) { return s + w; }, 0) + GAP.reduce(function (s, g) { return s + g; }, 0);
    const colX = [];
    let cx = box.x + Math.max(0, (box.w - totW) / 2);
    colW.forEach(function (w, i) { colX.push(cx); cx += w + (GAP[i] || 0); });
    const ALIGN = ['left', 'right', 'left', 'left', 'right', 'left'];
    rowsB.forEach(function (r, ri) {
      const y = [8.95, 9.6][ri];
      r.forEach(function (v, c) {
        const base = { type: 'text', x: colX[c], y: y, w: colW[c], h: 0.6, size: SZ, color: BLK, align: ALIGN[c], valign: 'middle', inset: 0, wrap: false };
        if (Array.isArray(v)) { if (v.length) els.push(Object.assign(base, { runs: v })); }
        else els.push(Object.assign(base, { text: v }));
      });
    });
    return { kind: 'budget', title: 'ความก้าวหน้าการใช้งบ', els: els };
  };

  // อ่าน % แผน / % ผล จากรูปกราฟที่แคปจากระบบของกรม (อ่านตัวอักษรในรูปด้วย Tesseract — โหลดเมื่อใช้ครั้งแรก)
  // อ่านจากคำอธิบายกราฟแถวล่างสุด "แผน 92.62  ผล 83.18" (ซ้าย = แผน, ขวา = ผล) ไม่พบจึงอ่านทั้งรูป
  // คืน { plan, result } (ตัวเลข %) หรือ null ถ้าอ่านไม่ได้
  let tessLoading = null;
  function loadTesseract() {
    if (window.Tesseract) return Promise.resolve(window.Tesseract);
    if (!tessLoading) tessLoading = new Promise(function (res, rej) {
      const s = document.createElement('script');
      s.src = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
      s.onload = function () { res(window.Tesseract); };
      s.onerror = function () { tessLoading = null; rej(new Error('โหลดตัวอ่านตัวเลขจากรูปไม่ได้ (ตรวจอินเทอร์เน็ต)')); };
      document.head.appendChild(s);
    });
    return tessLoading;
  }
  // gray = true → ขาวดำเพิ่มคอนทราสต์ (ให้ตัวอ่านเห็นตัวเลขจางๆ ชัดขึ้น); รูปสีเดิมใช้ดูสีเส้นแผน(ส้ม)/ผล(เขียว)
  function cropScaled(img, y0, y1, scale, gray) {
    const cv = document.createElement('canvas');
    const sh = Math.round((y1 - y0) * img.naturalHeight);
    cv.width = Math.round(img.naturalWidth * scale); cv.height = Math.round(sh * scale);
    const g = cv.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
    g.imageSmoothingQuality = 'high';
    if (gray) g.filter = 'grayscale(1) contrast(1.8) brightness(0.95)';
    g.drawImage(img, 0, Math.round(y0 * img.naturalHeight), img.naturalWidth, sh, 0, 0, cv.width, cv.height);
    return cv;
  }
  function pctWords(data) {
    return (data.words || []).map(function (w) {
      const m = String(w.text).replace(/,/g, '.').match(/(\d{1,3}\.\d{2})/);
      const v = m ? Number(m[1]) : NaN;
      return isFinite(v) && v >= 0 && v <= 150 ? { v: v, x: w.bbox.x0, x1: w.bbox.x1, y: (w.bbox.y0 + w.bbox.y1) / 2, h: w.bbox.y1 - w.bbox.y0 } : null;
    }).filter(Boolean);
  }
  // สีจุดเล็กๆ ซ้ายของตัวเลข: ส้ม = แผน, เขียว = ผล (ไม่ชัด = null)
  function seriesOf(cv, w) {
    const g = cv.getContext('2d');
    const x0 = Math.max(0, Math.round(w.x - w.h * 10)), x1 = Math.max(x0 + 1, Math.round(w.x));
    const y0 = Math.max(0, Math.round(w.y - w.h)), hh = Math.max(2, Math.round(w.h * 2));
    let d; try { d = g.getImageData(x0, y0, x1 - x0, Math.min(hh, cv.height - y0)).data; } catch (e) { return null; }
    let o = 0, gr = 0;
    for (let i = 0; i < d.length; i += 4) {
      const r = d[i], gg = d[i + 1], b = d[i + 2];
      if (r > 200 && gg > 90 && gg < 200 && b < 120 && r - b > 90) o++;
      else if (gg > r + 25 && gg > b + 25 && gg < 190) gr++;
    }
    if (o < 3 && gr < 3) return null;
    return o > gr * 1.3 ? 'plan' : (gr > o * 1.3 ? 'result' : null);
  }
  // เลือกคู่ (แผน, ผล) จากตัวเลขที่อ่านได้: ใช้สีเส้นก่อน ไม่ได้ก็ใช้ลำดับ (ซ้าย/บน = แผน)
  function pickPair(ws, cv) {
    if (ws.length < 2) return null;
    ws.forEach(function (w) { w.s = seriesOf(cv, w); });
    const p = ws.filter(function (w) { return w.s === 'plan'; })[0], r = ws.filter(function (w) { return w.s === 'result'; })[0];
    if (p && r) return { plan: p.v, result: r.v };
    return { plan: ws[0].v, result: ws[1].v };
  }
  RE.readBudgetChart = async function (file) {
    const T = await loadTesseract();
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise(function (res, rej) { const i = new Image(); i.onload = function () { res(i); }; i.onerror = function () { rej(new Error('เปิดรูปไม่ได้')); }; i.src = url; });
      const worker = await T.createWorker('eng');
      try {
        // หลายรอบ ไล่จากแม่นสุด: (ก) คำอธิบายกราฟแถวล่างสุด "แผน 92.62  ผล 83.18" (ข) ป้ายค่าบนกราฟ/ทั้งรูป
        const passes = [[0.75, 1, 3, true, '11'], [0.75, 1, 4, false, '6'], [0.8, 1, 4, true, '6'], [0, 1, 2, true, '11'], [0, 1, 3, false, '11'], [0, 1, 3, true, '12']];
        for (let k = 0; k < passes.length; k++) {
          const ps = passes[k], bottom = ps[0] > 0;
          await worker.setParameters({ tessedit_pageseg_mode: ps[4] });
          const cvColor = cropScaled(img, ps[0], ps[1], ps[2], false);
          const cvOcr = ps[3] ? cropScaled(img, ps[0], ps[1], ps[2], true) : cvColor;
          const ws = pctWords((await worker.recognize(cvOcr)).data);
          if (ws.length < 2) continue;
          if (bottom) {
            const maxY = Math.max.apply(null, ws.map(function (w) { return w.y; }));
            const row = ws.filter(function (w) { return maxY - w.y < Math.max(w.h, 10) * 1.2; }).sort(function (a, b) { return a.x - b.x; });
            if (row.length >= 2) return pickPair(row, cvColor);
          } else {
            return pickPair(ws, cvColor);
          }
        }
        return null;
      } finally { await worker.terminate(); }
    } finally { URL.revokeObjectURL(url); }
  };

  /* ---------------- ปัญหา อุปสรรค ----------------
     pr = { title (หัวเรื่อง ไม่ใส่ = ว่าง),
            points: [{ text, boldRanges, imgBox ; ข้อมูลเก่า: km, side, object, damage, length, width, depth, extra }] }
     ข้อมูลเก่าอาจมี kind, route, ctrl, section ค้างอยู่ — ไม่ใช้แล้ว                       */
  RE.problemTitle = function (pr) { return String(pr.title || '').trim(); };
  function m2(v) { const n = Number(v); return v === '' || v == null || !isFinite(n) ? '' : RE.fmt(n, 2); }
  RE.problemCaption = function (pt) {
    // ข้อความที่พิมพ์เอง (จัดบรรทัดเอง) ใช้ตามนั้น; ข้อมูลเก่าที่แยกช่องยังประกอบข้อความให้เหมือนเดิม
    if (typeof pt.text === 'string') return pt.text.replace(/\r/g, '').replace(/^\n+|\s+$/g, '');
    const l1 = [pt.km ? 'กม.' + pt.km : '', pt.side || ''].filter(Boolean).join(' ');
    const l2 = [pt.object || '', pt.damage || ''].filter(Boolean).join(' ');
    const dims = [];
    if (m2(pt.length)) dims.push('ความยาว ' + m2(pt.length) + ' ม.');
    if (m2(pt.width)) dims.push('กว้าง ' + m2(pt.width) + ' ม.');
    if (m2(pt.depth)) dims.push('ลึก ' + m2(pt.depth) + ' ม.');
    return [l1, l2, dims.join(' / '), pt.extra || ''].filter(Boolean).join('\n');
  };

  // ตัวหนารายตัวอักษร: คืนสตริง '1'/'0' ยาวเท่า raw
  // pt.boldRanges = [[เริ่ม, จบ], ...] ตำแหน่งใน pt.text ; ยังไม่เคยมี (ข้อมูลเก่า) = หนาทั้งหมด เว้นแต่ pt.weight = 'normal'
  RE.boldMask = function (pt, raw) {
    if (!Array.isArray(pt.boldRanges)) return (pt.weight === 'normal' ? '0' : '1').repeat(raw.length);
    const m = new Array(raw.length).fill('0');
    pt.boldRanges.forEach(function (r) {
      const a = Array.isArray(r) ? r : [r.s, r.e];
      for (let i = Math.max(0, a[0]); i < Math.min(raw.length, a[1]); i++) m[i] = '1';
    });
    return m.join('');
  };
  // ข้อความใต้หัวเรื่อง (ตัดบรรทัดว่างหน้า/ช่องว่างท้ายแล้ว) พร้อมตัวหนาที่ตำแหน่งตรงกัน
  RE.problemRich = function (pt) {
    const text = RE.problemCaption(pt);
    const raw = typeof pt.text === 'string' ? pt.text.replace(/\r/g, '') : text;
    const lead = raw.length - raw.replace(/^\n+/, '').length;
    // pt.paras[บรรทัด] = { i: ระยะย่อหน้า (นิ้วบนสไลด์), a: 'left'|'center'|'right' } ; ไม่กำหนด = จัดเองตามแบบเดิม
    const paras = (Array.isArray(pt.paras) ? pt.paras : []).slice(lead).map(function (p) {
      p = p || {};
      return { ind: Math.max(0, Math.min(12, Number(p.i) || 0)), al: /^(left|center|right)$/.test(p.a) ? p.a : '' };
    });
    return { text: text, mask: RE.boldMask(pt, raw).substr(lead, text.length), paras: paras };
  };
  // ใส่ข้อความ + ตัวหนาลงชิ้นข้อความของสไลด์: หนาเหมือนกันทั้งชิ้น = ข้อความธรรมดา ; ปนกัน = แยกเป็นช่วง (runs)
  function richEl(base, text, mask) {
    const seen = {};
    for (let i = 0; i < text.length; i++) if (!/\s/.test(text[i])) seen[mask[i]] = 1;
    if (!(seen['1'] && seen['0'])) return Object.assign({}, base, { text: text, bold: !!seen['1'] });
    const runs = [];
    let bold = false;
    for (let i = 0; i < text.length; i++) {
      if (!/\s/.test(text[i])) bold = mask[i] === '1';
      else if (!runs.length) bold = mask[i] === '1';
      // บรรทัดว่างใส่ช่องว่างไว้ 1 ตัว ไม่งั้นไฟล์ PowerPoint จะยุบบรรทัดหาย
      const ch = text[i] === '\n' && (i === 0 || text[i - 1] === '\n') ? ' \n' : text[i];
      const last = runs[runs.length - 1];
      if (last && last.bold === bold) last.text += ch; else runs.push({ text: ch, bold: bold });
    }
    if (/\n$/.test(text)) runs[runs.length - 1].text += ' ';   // บรรทัดว่างท้ายชิ้นก็ต้องไม่หายเช่นกัน
    return Object.assign({}, base, { text: text, bold: false, runs: runs });
  }

  // บรรทัดรายการ: ขึ้นต้นด้วย - – — • * หรือเลขข้อ "1." "1)"
  const BULLET_RE = /^\s*(?:[-–—•*●▪]|\d{1,2}[.)](?=\s))/;
  // แบ่งข้อความเป็นช่วง ๆ ตามบรรทัดธรรมดา / บรรทัดรายการที่อยู่ติดกัน (บรรทัดว่างนับรวมกับช่วงก่อนหน้า)
  RE.textBlocks = function (text, mask, paras) {
    let pos = 0, li = 0;
    return String(text || '').split('\n').reduce(function (out, line) {
      const last = out[out.length - 1];
      const bullet = line.trim() ? BULLET_RE.test(line) : !!(last && last.bullet);
      let from = pos;
      pos += line.length + 1;
      if (bullet) { from += line.length - line.replace(/^\s+/, '').length; line = line.trim(); }   // ช่องว่างหน้าขีดไม่เท่ากันก็ยังตรงกัน
      const m = String(mask || '').substr(from, line.length);
      const pr = (paras && paras[li++]) || { ind: 0, al: '' };
      if (last && last.bullet === bullet) { last.lines.push(line); last.masks.push(m); last.paras.push(pr); } else out.push({ bullet: bullet, lines: [line], masks: [m], paras: [pr] });
      return out;
    }, []);
  };
  // pr: ปัญหา 1 เรื่อง, pts: จุดที่อยู่ในสไลด์นี้ (ไม่เกิน 3), photosByPoint: [[{id,w,h,fx,fy}]]
  RE.slideProblem = function (pr, pts, photosByPoint, choices, pageNo, pageCount) {
    const els = [{ type: 'bg', src: A('frame-problem.jpg') }];
    let head = RE.problemTitle(pr);
    if (head && pageCount > 1) head += ' (' + pageNo + '/' + pageCount + ')';
    // กล่องหัวเรื่องสูงตามจำนวนบรรทัดจริง แล้วข้อความใต้หัวเรื่องต่อลงมาทันที (ไม่ใส่หัวเรื่อง = ไม่มีกล่อง)
    const headSize = 26;
    const headLines = head ? Math.max(1, Math.ceil(textWidthIn(head, headSize) * 1.08 / 17.2)) : 0;
    const headY = headLines > 1 ? 0.25 : 0.4, headH = headLines * headSize / 72 * 1.2 * 1.35 + 0.1;
    if (head) els.push({ type: 'text', x: 2.4, y: headY, w: 17.3, h: headH, text: head, size: headSize, bold: true, color: NAVY, align: 'center', valign: 'middle', lineSpacing: 1.35 });
    pts = (pts && pts.length ? pts : [{}]).slice(0, 3).map(function (p) {
      const t = RE.problemRich(p);
      return { caption: t.text, mask: t.mask, paras: t.paras, explicit: Array.isArray(p.paras) && p.paras.length > 0, imgBox: p.imgBox, textBox: p.textBox };
    });
    const n = pts.length, X0 = 2.65, W = 16.8, gap = 0.35;
    const cw = (W - gap * (n - 1)) / n;
    const layouts = [];
    // ข้อความใต้หัวเรื่องใช้ตัวใหญ่ก่อน: ขยายกล่องลงมาและย่อพื้นที่รูป ถ้ากล่องสูงเกิน CAP_SOFT จึงค่อยลดขนาดตัวอักษร
    // (ยาวมากจริง ๆ ลดได้ถึง MIN_SIZE และกล่องสูงได้ถึง CAP_MAX กันข้อความล้นทับหัวเรื่อง/รูป)
    const CAP_Y = headY + headH + 0.15, CAP_H = 0.5, CAP_SOFT = 3.4, CAP_MAX = 4.5, PHOTO_BOTTOM = 10.2, LH = 1.2 * 1.2;
    const capLines = function (text, size, width) {
      return String(text || '').split('\n').reduce(function (s, line) {
        return s + Math.max(1, Math.ceil(textWidthIn(line, size) * 1.08 / ((width || cw) - 0.1)));
      }, 0);
    };
    let capSize = n === 1 ? 22 : 18;
    const SOFT_SIZE = 16, MIN_SIZE = 12;
    const ptH = function (p, size) { return capLines(p.caption, size) * size / 72 * LH + 0.1; };
    const needH = function (size) { return pts.reduce(function (m, p) { return p.textBox ? m : Math.max(m, ptH(p, size)); }, 0); };   // ข้อความที่ผู้ใช้ย้ายเองไม่นับในการเว้นที่
    while (capSize > SOFT_SIZE && needH(capSize) > CAP_SOFT) capSize--;
    while (capSize > MIN_SIZE && needH(capSize) > CAP_MAX) capSize--;
    // รูปอยู่ตำแหน่งและขนาดคงที่ (เริ่มคิดที่ 1.75 สูงข้อความอย่างน้อย 1.5) ; ข้อความอยู่กึ่งกลางช่องว่างระหว่างหัวเรื่องกับรูป
    const textH = Math.min(CAP_MAX, Math.max(CAP_H, needH(capSize)));
    const photoY = Math.max(1.75, CAP_Y) + Math.max(1.5, textH) + 0.15;
    // ผู้ใช้ลากกรอบรูปรายจุดเอง (imgBox) ; ไม่เคยลาก = ตำแหน่งและขนาดเดิม
    // ลากรูปขึ้นไปในพื้นที่ข้อความ = ลดขนาดตัวอักษรให้ยังพอดี (ไม่ต่ำกว่า MIN_SIZE) และรูปไม่ทับข้อความ
    const minTop = function (p) { return p.textBox ? CAP_Y : CAP_Y + ptH(p, MIN_SIZE) + 0.15; };
    const areas = pts.map(function (p, i) {
      return p.imgBox ? RE.fitImgBox(p.imgBox, minTop(p)) : { x: X0 + i * (cw + gap), y: photoY, w: cw, h: PHOTO_BOTTOM - photoY };
    });
    pts.forEach(function (p, i) {
      if (p.imgBox && !p.textBox) while (capSize > MIN_SIZE && CAP_Y + ptH(p, capSize) + 0.15 > areas[i].y + 0.001) capSize--;
    });
    const boxes = [], tboxes = [];
    const TB = { x0: RE.PROB_IMG.x0, x1: RE.PROB_IMG.x1, top: 0.15, bottom: RE.PROB_IMG.bottom, minW: 3 };
    pts.forEach(function (pt, i) {
      const x = X0 + i * (cw + gap);
      const capH = Math.min(photoY, areas[i].y) - 0.15 - CAP_Y;
      const cap = { type: 'text', x: x, y: CAP_Y, w: cw, h: capH, text: pt.caption || '', size: capSize, bold: false, color: INK, align: 'center', valign: 'middle', lineSpacing: 1.2 };
      // ผู้ใช้ลากกล่องข้อความเอง (textBox = {x, y, w}) ; ไม่เคยลาก = อยู่กึ่งกลางช่องเหนือรูปเหมือนเดิม
      const tw = pt.textBox ? Math.min(TB.x1 - TB.x0, Math.max(TB.minW, Number(pt.textBox.w) || cw)) : cw;
      const blocks = RE.textBlocks(cap.text, pt.mask, pt.paras);
      // ผู้ใช้กำหนดระยะย่อหน้า/การจัดชิดเอง = วางทีละบรรทัดแบบ Word (ระยะนับจากขอบซ้ายของกล่องข้อความ)
      const explicit = pt.explicit || blocks.some(function (b) { return b.paras.some(function (q) { return q.ind > 0 || q.al; }); });
      const items = [];
      blocks.forEach(function (b) {
        b.text = b.lines.join('\n'); b.mask = b.masks.join('0');
        b.h = capLines(b.text, capSize, tw) * capSize / 72 * LH;
        b.bw = b.bullet ? Math.min(tw, b.lines.reduce(function (m, l) { return Math.max(m, textWidthIn(l, capSize)); }, 0) * 1.1 + 0.25) : tw;
        if (!explicit) return;
        b.lines.forEach(function (line, k) {
          const q = b.paras[k], ind = Math.min(q.ind, Math.max(0, tw - 2));
          let lx = ind, lw = tw - ind, al = q.al || 'center';
          if (!q.al && b.bullet) al = 'left';   // เหมือนช่องพิมพ์: รายการชิดซ้ายของกล่อง + ระยะย่อหน้า
          items.push({ text: line, mask: b.masks[k], x: lx, w: lw, align: al, h: capLines(line, capSize, lw) * capSize / 72 * LH });
        });
      });
      const th = (explicit ? items : blocks).reduce(function (s, b) { return s + b.h; }, 0);
      let tx = x, ty = CAP_Y + Math.max(0, (capH - th) / 2);
      if (pt.textBox) {
        const cl = function (v, lo, hi) { v = Number(v); return Math.min(Math.max(lo, hi), Math.max(lo, isFinite(v) ? v : lo)); };
        tx = cl(pt.textBox.x, TB.x0, TB.x1 - tw); ty = cl(pt.textBox.y, TB.top, TB.bottom - th);
      }
      tboxes.push({ x: tx, y: ty, w: tw, h: th, has: !!pt.caption.trim() });
      if (explicit) {
        let y = ty;
        items.forEach(function (it) {
          if (it.text.trim()) els.push(richEl(Object.assign({}, cap, { x: tx + it.x, y: y, w: it.w, h: it.h, align: it.align }), it.text, it.mask));
          y += it.h;
        });
      } else if (!pt.textBox && !blocks.some(function (b) { return b.bullet; })) els.push(richEl(cap, cap.text, pt.mask));
      else {
        // มีบรรทัดรายการ: ชิดซ้ายให้ขีดตรงกัน โดยวางทั้งชุดไว้กลางช่อง ; บรรทัดธรรมดายังอยู่กึ่งกลาง
        let y = ty;
        blocks.forEach(function (b) {
          els.push(richEl(Object.assign({}, cap, { x: tx + (tw - b.bw) / 2, y: y, w: b.bw, h: b.h, align: b.bullet ? 'left' : 'center' }), b.text, b.mask));
          y += b.h;
        });
      }
      const area = areas[i];
      const ph = (photosByPoint[i] || []);
      boxes.push({ x: area.x, y: area.y, w: area.w, h: area.h, minTop: minTop(pt), photos: ph.length });
      const lay = RE.layout(ph, area, 0.1, choices ? choices[i] : null);
      layouts.push(lay);
      if (!ph.length) els.push(Object.assign({ type: 'placeholder', text: 'ยังไม่มีรูป' }, area));
      lay.cells.forEach(function (c) {
        const p = ph[c.photo];
        els.push({ type: 'photo', id: p.id, pw: p.w, ph: p.h, fx: p.fx, fy: p.fy, z: p.z, x: c.x, y: c.y, w: c.w, h: c.h });
      });
    });
    return { kind: 'problem', title: head || 'ปัญหา อุปสรรค', els: els, layouts: layouts, boxes: boxes, tboxes: tboxes };   // title = ชื่อในรายการสไลด์ (ไม่ได้วาดลงสไลด์)
  };
  // ขอบเขตที่ลากรูปหน้าปัญหาได้ = พื้นที่สีขาวของกรอบสไลด์ (หน่วยนิ้ว)
  RE.PROB_IMG = { x0: 2.45, x1: 19.75, bottom: 10.85, minW: 2, minH: 1.2 };
  // บีบกรอบรูปให้อยู่ในขอบเขต และขอบบนไม่สูงกว่า minTop (ใต้ข้อความ)
  RE.fitImgBox = function (b, minTop) {
    const L = RE.PROB_IMG;
    const clamp = function (v, lo, hi) { v = Number(v); return Math.min(hi, Math.max(lo, isFinite(v) ? v : lo)); };
    const w = clamp(b.w, L.minW, L.x1 - L.x0), top = Math.min(minTop, L.bottom - L.minH), h = clamp(b.h, L.minH, L.bottom - top);
    return { x: clamp(b.x, L.x0, L.x1 - w), y: clamp(b.y, top, L.bottom - h), w: w, h: h };
  };

  // ตรากรมขนาดเล็กมุมซ้ายบน — อยู่ในภาพกรอบทุกแบบ (วัดจากภาพ 1920×1080: กลาง 123.5,84.5 px กว้าง ~101 px)
  // มีตราที่อัปโหลด: ปิดตราเดิมด้วยวงกลมสีพื้นของกรอบ แล้ววางตราใหม่ทับ (ใส่ต่อจากพื้นหลัง ให้อยู่ใต้ชิ้นอื่น)
  const FRAME_LOGO_BG = { 'frame-title.jpg': 'F5FAFF', 'frame-end.jpg': 'F5FAFF' };   // นอกนั้นแถบเมนูสีน้ำเงิน
  RE.withLogo = function (spec, logo) {
    if (!logo || !spec.els.length || spec.els[0].type !== 'bg') return spec;
    const fill = FRAME_LOGO_BG[spec.els[0].src.replace(/^.*\//, '')] || '010A81';
    const els = spec.els.slice();
    els.splice(1, 0,
      { type: 'ellipse', x: 0.724, y: 0.318, w: 1.125, h: 1.125, fill: fill },
      { type: 'image', src: logo, x: 0.7605, y: 0.354, w: 1.052, h: 1.052 });
    return Object.assign({}, spec, { els: els });
  };

  // หน้าปิดท้าย — ctx: { endText, photo: {id, w, h, fx, fy, z} | null, adj: { dx, dy (นิ้ว), k (อัตราย่อ/ขยาย) } | null }
  // ไม่เปลี่ยนรูป ข้อความ และตำแหน่ง = ใช้ภาพต้นฉบับ (frame-end.jpg มีรูปและคำว่า "จบการนำเสนอ" ในภาพอยู่แล้ว)
  // ย้าย/ย่อขยายข้อความโดยใช้รูปเดิม = ปูรูปถนน cover-default.jpg ทับ เพื่อไม่ให้ป้ายเดิมในภาพค้างอยู่ที่เก่า
  RE.slideEnd = function (ctx) {
    ctx = ctx || {};
    const DEF = 'จบการนำเสนอ';
    const els = [{ type: 'bg', src: A('frame-end.jpg') }];
    let lines = String(ctx.endText || '').split('\n').map(function (s) { return s.trim(); }).filter(Boolean);
    if (!lines.length) lines = [DEF];
    const p = ctx.photo;
    const adj = ctx.adj || null;
    const area = { x: 2.583, y: 0.375, w: 17.083, h: 10.514 };
    if (p) els.push(Object.assign({ type: 'photo', id: p.id, pw: p.w, ph: p.h, fx: p.fx, fy: p.fy, z: p.z, soft: 0.14 }, area));
    else if (adj) els.push(Object.assign({ type: 'image', src: A('cover-default.jpg'), pw: 2400, ph: 1599, soft: 0.14 }, area));
    const own = !!(p || adj);   // พื้นหลังไม่ใช่ภาพต้นฉบับที่มีป้ายในตัว
    const longest = Math.max.apply(null, lines.map(function (s) { return textWidthIn(s, 40); }));
    const auto = Math.max(14, Math.floor(40 * Math.min(1, 5.7 / (longest * 1.05), 4 / lines.length)));
    const k = adj ? clampNum(adj.k || 1, 0.3, 4) : 1;
    const size = Math.min(130, Math.max(12, Math.round(auto * k)));
    const pitch = size / 72 * 1.55, B = 0.2 * Math.min(1, size / 40);
    const widest = Math.max.apply(null, lines.map(function (s) { return textWidthIn(s, size); })) * 1.05 + 0.3;
    const tw = Math.min(16.8, Math.max(6.3 * Math.min(1, k), widest)), th = Math.max(0.875 * k, size / 72 * 1.35);
    const lh = size / 72 * 1.25 + 2 * B;
    const bw = Math.min(tw, widest) + 2 * B, bh = lh + (lines.length - 1) * pitch;
    // กึ่งกลางของชุดข้อความ: ค่าอัตโนมัติ (cx0, cy0) + ระยะที่ผู้ใช้ลาก
    const cx0 = 15.906, cy0 = 1.6775 + (lines.length - 1) * (auto / 72 * 1.55) / 2;
    const L = RE.FX_LIMIT;
    const cx = adj ? clampNum(cx0 + (+adj.dx || 0), L.x0 + bw / 2, L.x1 - bw / 2) : cx0;
    const cy = adj ? clampNum(cy0 + (+adj.dy || 0), L.top + bh / 2, L.bottom - bh / 2) : cy0;
    if (own || lines.join('\n') !== DEF) {
      // แผ่นขาวขอบฟุ้งรองหลังข้อความแบบหน้าปก (กว้างตามความยาวข้อความ) · ข้อความยาวจะย่อตัวอักษรเอง
      // ใช้รูปเดิมของระบบ: ในภาพมีป้ายสีทองและข้อความเดิมอยู่ ต้องปิดทับด้วยแผ่นขาวทึบก่อน
      if (!own) els.push({ type: 'softbox', x: 12.45, y: 0.85, w: 6.9, h: 1.65 + (lines.length - 1) * pitch, blur: 0.2, opacity: 1 });
      const boxes = [], texts = [];
      lines.forEach(function (s, i) {
        const mid = cy + (i - (lines.length - 1) / 2) * pitch;
        const t = { type: 'text', x: cx - tw / 2, y: mid - th / 2, w: tw, h: th, text: s, size: size, bold: true, color: NAVY, align: 'center', valign: 'middle' };
        const w = Math.min(tw, textWidthIn(s, size) * 1.05 + 0.3) + 2 * B;
        if (own) boxes.push({ type: 'softbox', x: cx - w / 2, y: mid - lh / 2, w: w, h: lh, blur: B, opacity: 0.85 });
        texts.push(t);
      });
      els.push.apply(els, boxes.concat(texts));
    }
    return { kind: 'end', title: 'จบการนำเสนอ', els: els, fx: [{ key: 'end', x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh, minW: 1.5, cx0: cx0, cy0: cy0, k: k }] };
  };

  /* ======================================================================
     สร้างไฟล์ PowerPoint จากแบบร่าง
     getPhotoBytes(id) → Promise<Uint8Array>; progress(ข้อความ)
     ====================================================================== */
  RE.buildPptx = async function (slides, getPhotoBytes, progress) {
    if (!window.PptxGenJS) throw new Error('โหลดตัวสร้างไฟล์ PowerPoint ไม่สำเร็จ (ตรวจสอบอินเทอร์เน็ต)');
    const pptx = new PptxGenJS();
    pptx.defineLayout({ name: 'CN20', width: RE.SLIDE_W, height: RE.SLIDE_H });
    pptx.layout = 'CN20';
    pptx.author = 'หมวดทางหลวงเชิงเนิน';
    pptx.title = 'รายงานผลการปฏิบัติงานประจำเดือน';

    const assetCache = {};
    async function asset(src) {
      if (assetCache[src]) return assetCache[src];
      const r = await fetch(src);
      if (!r.ok) throw new Error('โหลดไฟล์ ' + src + ' ไม่สำเร็จ');
      const b = await r.blob();
      const d = await new Promise(function (res) { const fr = new FileReader(); fr.onload = function () { res(fr.result); }; fr.readAsDataURL(b); });
      assetCache[src] = d;
      return d;
    }
    async function assetCropped(src, pw, ph, w, h, soft) {
      const key = src + '|' + w + 'x' + h + '|' + (soft || 0);
      if (assetCache[key]) return assetCache[key];
      const r = await fetch(src);
      const bytes = new Uint8Array(await r.arrayBuffer());
      const d = await RE.cropForSlide(bytes, w, h, 0.5, 0.5, soft);
      assetCache[key] = d;
      return d;
    }

    const textOpts = function (e) {
      const o = { x: e.x, y: e.y, w: e.w, h: e.h, fontFace: FONT, fontSize: e.size || 16, color: e.color || INK,
        bold: !!e.bold, italic: !!e.italic, align: e.align || 'left', valign: e.valign || 'top', margin: e.inset != null ? e.inset : 0.04, fit: 'none' };
      if (e.lineSpacing) o.lineSpacingMultiple = e.lineSpacing;
      if (e.lineSpacingPt) o.lineSpacing = e.lineSpacingPt;   // ระยะบรรทัดคงที่ (pt)
      if (e.charSpacing) o.charSpacing = e.charSpacing;       // ระยะห่างตัวอักษร (pt)
      if (e.wrap === false) o.wrap = false;                   // ไม่ตัดขึ้นบรรทัดใหม่
      if (e.glow) o.glow = { size: 12, opacity: 0.85, color: 'FFFFFF' };
      return o;
    };

    for (let si = 0; si < slides.length; si++) {
      const spec = slides[si];
      if (progress) progress('กำลังสร้างสไลด์ ' + (si + 1) + '/' + slides.length + ' — ' + spec.title);
      const s = pptx.addSlide();
      for (const e of spec.els) {
        if (e.type === 'bg') {
          s.background = { data: await asset(e.src) };
        } else if (e.type === 'image') {
          const data = e.pw ? await assetCropped(e.src, e.pw, e.ph, e.w, e.h, e.soft) : await asset(e.src);
          s.addImage({ data: data, x: e.x, y: e.y, w: e.w, h: e.h });
        } else if (e.type === 'photo') {
          const bytes = await getPhotoBytes(e.id);
          const data = await RE.cropForSlide(bytes, e.w, e.h, e.fx, e.fy, e.soft, e.ct, e.z);
          s.addImage({ data: data, x: e.x, y: e.y, w: e.w, h: e.h });
        } else if (e.type === 'softbox') {
          s.addImage({ data: RE.softBoxPng(e.w, e.h, e.blur, e.opacity), x: e.x, y: e.y, w: e.w, h: e.h });
        } else if (e.type === 'text') {
          if (e.runs) {
            // ขึ้นบรรทัดใหม่ = ตั้ง breakLine ที่ชิ้นก่อนหน้า (ห้ามมีชิ้นข้อความว่าง — PowerPoint เปิดไฟล์ไม่ได้)
            const runs = [];
            e.runs.forEach(function (r) {
              String(r.text).split('\n').forEach(function (t, i) {
                if (i > 0 && runs.length) runs[runs.length - 1].options.breakLine = true;
                if (t === '') return;
                runs.push({ text: t, options: { fontFace: FONT, fontSize: r.size || e.size || 16, bold: !!r.bold, color: r.color || e.color || INK } });
              });
            });
            s.addText(runs, textOpts(e));
          } else {
            s.addText(String(e.text || ''), textOpts(e));
          }
        } else if (e.type === 'rect' || e.type === 'ellipse') {
          const shape = e.type === 'ellipse' ? pptx.ShapeType.ellipse : (e.radius ? pptx.ShapeType.roundRect : pptx.ShapeType.rect);
          const o = { x: e.x, y: e.y, w: e.w, h: e.h, fill: { color: e.fill || 'FFFFFF' } };
          o.line = e.line ? { color: e.line, width: e.lineW || 1 } : { type: 'none' };
          if (e.radius) o.rectRadius = e.radius;
          if (e.shadow) o.shadow = { type: 'outer', angle: 90, blur: 6, offset: 2, color: '000000', opacity: 0.22 };
          if (e.text) {
            s.addText(e.text, Object.assign(o, { shape: shape, fontFace: FONT, fontSize: e.size || 16, bold: !!e.bold, color: e.color || INK, align: 'center', valign: 'middle', margin: 0 }));
          } else s.addShape(shape, o);
        } else if (e.type === 'line') {
          s.addShape(pptx.ShapeType.line, { x: e.x, y: e.y, w: e.w, h: 0, line: { color: e.color || '444444', width: e.lineW || 1 } });
        } else if (e.type === 'chart') {
          if (e.kind === 'pie') {
            if (!e.values.length) continue;
            // ร้อยละใส่ไว้ในชื่อรายการ (รูปแบบตัวเลขของ PowerPoint ใช้ร่วมกันทั้งค่าและร้อยละ จึงแสดงคู่กันไม่ได้)
            const tot = e.values.reduce(function (a, b) { return a + b; }, 0);
            const labels = e.labels.map(function (l, i) { return l + ' (' + RE.fmt(tot ? e.values[i] / tot * 100 : 0) + '%)'; });
            s.addChart(pptx.ChartType.pie, [{ name: 'งบประมาณ', labels: labels, values: e.values }], {
              x: e.x, y: e.y, w: e.w, h: e.h, chartColors: e.colors, showLegend: false,
              showLabel: !e.noLabels, showValue: !e.noLabels, showPercent: false, dataLabelPosition: 'outEnd',
              dataLabelFormatCode: '#,##0" บาท"', dataLabelColor: '404040', dataLabelFontSize: e.labelSize || 16, dataLabelFontFace: FONT,
              showLeaderLines: true, firstSliceAng: 0, dataBorder: { pt: 1.5, color: 'FFFFFF' },
              layout: e.plot || { x: 0.22, y: 0.2, w: 0.56, h: 0.6 }
            });
          } else if (e.kind === 'line') {
            s.addChart(pptx.ChartType.line, e.series.map(function (sr) { return { name: sr.name, labels: e.labels, values: sr.values }; }), {
              x: e.x, y: e.y, w: e.w, h: e.h, chartColors: e.series.map(function (sr) { return sr.color; }),
              lineSize: 1.5, lineDataSymbol: 'circle', lineDataSymbolSize: 7, displayBlanksAs: 'gap',
              showLegend: true, legendPos: 'b', legendFontFace: FONT, legendFontSize: 14,
              valAxisMinVal: 0, valAxisMaxVal: e.max || 120, valAxisMajorUnit: 20, valAxisLabelFormatCode: '0"%"',
              valAxisLabelFontFace: FONT, catAxisLabelFontFace: FONT, valAxisLabelFontSize: 13, catAxisLabelFontSize: 13,
              showValAxisTitle: !!e.axisTitle, valAxisTitle: e.axisTitle || '', valAxisTitleFontFace: FONT, valAxisTitleFontSize: 14, valAxisTitleColor: '000000',
              valGridLine: { color: 'E3E3E3', size: 0.75 }, catGridLine: { color: 'E3E3E3', size: 0.75 },
              showValue: false, fill: 'FFFFFF',
              plotArea: { fill: { color: 'FFFFFF' } },
              layout: e.plot
            });
          }
        }
      }
    }
    return pptx;
  };
})();
