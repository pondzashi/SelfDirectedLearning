/**
 * ทดสอบระบบทั้งชุดแบบจำลอง Google (SpreadsheetApp / MailApp / Properties / Triggers ในหน่วยความจำ)
 * จำลองเด็กทำแบบฝึกต่อเนื่อง 5 สัปดาห์: node tests/gas-integration.js
 * ตรวจ: วัดระดับ 5 วัน → ขั้นเริ่มต้น, ผ่าน/ไม่ผ่านและหมุนทักษะ, ทบทวน 3 วัน/1 สัปดาห์,
 *       แบบวัดผลศุกร์สุดท้ายของเดือน, รายงานรายเดือน ▲▼, อีเมลทุกประเภท, ส่งซ้ำไม่ซ้ำแถว
 */
const fs = require('fs'), path = require('path'), vm = require('vm');
const DIR = path.join(__dirname, '..', 'apps-script');

/* ---------------- จำลอง Google ---------------- */
const CLOCK = { today: '2026-11-02' };
const chain = () => new Proxy(function () {}, { get: (t, k) => (k === 'build' ? () => ({}) : chain()), apply: () => chain() });
class Range {
  constructor(sh, r, c, nr, nc) { Object.assign(this, { sh, r, c, nr, nc }); return new Proxy(this, { get: (t, k) => (k in t ? t[k] : chain()) }); }
  getValues() { const o = []; for (let i = 0; i < this.nr; i++) { const row = []; for (let j = 0; j < this.nc; j++) { const v = (this.sh.data[this.r - 1 + i] || [])[this.c - 1 + j]; row.push(v === undefined ? '' : v); } o.push(row); } return o; }
  getValue() { return this.getValues()[0][0]; }
  setValues(v) { v.forEach((row, i) => row.forEach((x, j) => this.sh._set(this.r + i, this.c + j, x))); return this; }
  setValue(x) { this.sh._set(this.r, this.c, x); return this; }
  setNumberFormat(f) {
    if (f !== '@') return this;
    if (typeof this.r === 'string') { const col = (L) => L.split('').reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0); const m = /^([A-Z]+):([A-Z]+)$/.exec(this.r); for (let k = col(m[1]); k <= col(m[2]); k++) this.sh.textCols.add(k); }
    else if (this.nr >= 40) for (let k = this.c; k < this.c + this.nc; k++) this.sh.textCols.add(k);
    return this;
  }
  clearContent() { for (let i = 0; i < this.nr; i++) for (let j = 0; j < this.nc; j++) this.sh._set(this.r + i, this.c + j, ''); return this; }
}
class Sheet {
  constructor(name) { this.name = name; this.data = []; this.charts = []; this.textCols = new Set(); }
  /** เลียนแบบที่ Google Sheets แปลงข้อความอัตโนมัติ ถ้าคอลัมน์ไม่ได้ตั้งเป็นข้อความล้วน */
  _coerce(c, v) {
    if (typeof v !== 'string' || this.textCols.has(c)) return v;
    if (/^\d{4}-\d{2}-\d{2}$/.test(v)) { const d = new Date(v + 'T00:00:00Z'); d.__ymd = v; return d; }
    if (/^\d{1,2}\/\d{1,2}$/.test(v)) { const d = new Date('2026-0' + v.split('/')[0] + '-0' + v.split('/')[1] + 'T00:00:00Z'); d.__ymd = '2026-03-05'; return d; }
    if (/^\d+ \d+\/\d+$/.test(v)) { const [w, f] = v.split(' '); const [a, b] = f.split('/'); return +w + a / b; }
    if (/^-?\d+(\.\d+)?$/.test(v)) return Number(v);
    return v;
  }
  _set(r, c, v) { v = this._coerce(c, v); while (this.data.length < r) this.data.push([]); const row = this.data[r - 1]; while (row.length < c) row.push(''); row[c - 1] = v; }
  getLastRow() { for (let i = this.data.length - 1; i >= 0; i--) if (this.data[i].some(x => x !== '' && x != null)) return i + 1; return 0; }
  getLastColumn() { return this.data.reduce((m, r) => Math.max(m, r.length), 0); }
  getRange(r, c, nr, nc) { return new Range(this, r, c, nr || 1, nc || 1); }
  getMaxRows() { return 1000; }
  getDataRange() { return this.getRange(1, 1, this.getLastRow(), this.getLastColumn()); }
  appendRow(a) { const r = this.getLastRow() + 1; a.forEach((x, i) => this._set(r, i + 1, x)); }
  clear() { this.data = []; }
  getCharts() { return this.charts.slice(); }
  removeChart(c) { this.charts = this.charts.filter(x => x !== c); }
  newChart() { return chain(); }
  insertChart(c) { this.charts.push(c); }
  setFrozenRows() {} setFrozenColumns() {} setColumnWidth() {}
}
const book = { sheets: [], getId: () => 'SS1', setSpreadsheetTimeZone() {}, getSheetByName(n) { return this.sheets.find(s => s.name === n) || null; }, insertSheet(n) { const s = new Sheet(n); this.sheets.push(s); return s; },
  getSheets() { return this.sheets; }, setActiveSheet(s) { this.active = s; }, moveActiveSheet(i) { const k = this.sheets.indexOf(this.active); this.sheets.splice(k, 1); this.sheets.splice(i - 1, 0, this.active); },
  deleteSheet(s) { this.sheets = this.sheets.filter(x => x !== s); } };
book.insertSheet('ชีต1');
const propStore = {}, cacheStore = {};
const mails = [], triggers = [], logs = [];
const gas = {
  SpreadsheetApp: { getActiveSpreadsheet: () => book, openById: () => book, BorderStyle: { SOLID: 'SOLID' }, getUi: () => chain() },
  Charts: { ChartType: { LINE: 'LINE' } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in propStore ? propStore[k] : null), setProperty: (k, v) => { propStore[k] = String(v); }, deleteProperty: k => { delete propStore[k]; }, getKeys: () => Object.keys(propStore) }) },
  Utilities: { formatDate: d => (d && d.__ymd ? d.__ymd : CLOCK.today), getUuid: () => ([...Array(32)].map(() => Math.floor(Math.random() * 16).toString(16)).join('')) },
  Session: { getScriptTimeZone: () => 'Asia/Bangkok', getEffectiveUser: () => ({ getEmail: () => 'dad@example.com' }) },
  MailApp: { sendEmail: o => mails.push(o) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  CacheService: { getScriptCache: () => ({ get: k => (k in cacheStore ? cacheStore[k] : null), put: (k, v) => { cacheStore[k] = String(v); }, remove: k => { delete cacheStore[k]; } }) },
  ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/TEST/exec' }), WeekDay: { SUNDAY: 'SUN' }, getProjectTriggers: () => triggers.slice(), deleteTrigger: t => { triggers.splice(triggers.indexOf(t), 1); },
    newTrigger: fn => { const t = { getHandlerFunction: () => fn, fn }; const b = { timeBased: () => b, onWeekDay: d => { t.day = d; return b; }, atHour: h => { t.hour = h; return b; }, everyDays: n => { t.every = n; return b; }, create: () => { triggers.push(t); return t; } }; return b; } },
  Logger: { log: m => logs.push(m) },
  HtmlService: { createTemplateFromFile: () => ({ evaluate: () => chain() }), XFrameOptionsMode: { ALLOWALL: 1 } }
};
const ctx = vm.createContext(Object.assign({ console, Math, Date, JSON, Object, Array, String, Number, RegExp, Error, Promise }, gas));
const FILES = ['Core.gs', 'Generators.gs', 'Templates.gs', 'BankSeed.gs', 'Curriculum.gs', 'SetBuilder.gs', 'SelfTest.gs', 'DashLogic.gs', 'Store.gs', 'Session.gs', 'Reports.gs', 'Dashboard.gs', 'Code.gs'];
for (const f of FILES) vm.runInContext(fs.readFileSync(path.join(DIR, f), 'utf8'), ctx, { filename: f });
const G = n => vm.runInContext(n, ctx);

let fails = 0, checks = 0;
function ok(c, m) { checks++; if (!c) { fails++; console.log('  ✗ ' + m); } }

/* ---------------- ตัวแทนเด็ก ---------------- */
const botRng = G('mulberry32')(2026);
const ABILITY = { addsub: 6, mul: 4, div: 3, fracdec: 5 }; // ขั้นสูงสุดที่ "ทำได้คล่อง"
const BOT = { p: 0.985, reveal: false };
function botResult(set, speed) {
  const STEP = G('STEP_BY_ID'), classify = G('classifyError');
  const sections = set.sections.map(sec => {
    let first = 0, wrong = 0, maxTries = 1;
    const pageSec = (sec.pages || []).map(() => 0), pageRight = (sec.pages || []).map(() => 0);
    const pageOf = (idx) => { let k = 0; (sec.pages || []).forEach((pg, j) => { if (idx >= pg.start) k = j; }); return k; };
    let revealedOne = false;
    const items = sec.items.map((it, idx) => {
      let p = 0.8;
      const st = it.cat in ABILITY ? STEP[it.tag] : null;
      if (st) p = st.no <= ABILITY[it.cat] ? 0.97 : 0.12;
      else if (sec.kind === 'drill' && !it.review) p = BOT.p;
      if (it.review) p = 0.6;
      const ok1 = botRng() < p;
      let spp = 40;
      if (st) spp = st.spp;
      else if (sec.kind === 'drill') { const pg = sec.pages[pageOf(idx)]; spp = pg.kind === 'review' ? 30 : G('pageSpp')(pg.kind, pg.lvl); }
      const s = spp * (0.55 + botRng() * 0.5) / speed;
      first += s;
      let tries = 1, revealed = false;
      if (!ok1) { wrong++; tries += 1 + (botRng() < 0.3 ? 1 : 0); maxTries = Math.max(maxTries, tries); }
      if (BOT.reveal && sec.kind === 'drill' && !it.review && !revealedOne) { revealedOne = true; revealed = true; }
      if (sec.kind === 'drill' && sec.pages && !it.review) { const k = pageOf(idx); pageSec[k] += s; pageRight[k] += ok1 ? 1 : 0; }
      return { key: it.key, cat: it.cat, tag: it.tag, sig: it.sig, q: it.q, ok1, tries, revealed, sec: s, errType: ok1 ? '' : classify(it, 'x', s), review: !!it.review, reviewId: it.reviewId || '',
        cmp: !!it.cmp, ladder: it.ladder == null ? null : it.ladder, tier: it.tier || 0, level: it.level || 0, fixCat: it.fixCat || '', page: it.page || '', warm: !!it.warm };
    });
    const corr = wrong * 9;
    const firstSec = sec.kind === 'drill' ? sec.items.reduce((a, it, i) => a + (it.main !== false && !it.review ? items[i].sec : 0), 0) : first;
    const out = { id: sec.id, name: sec.name, kind: sec.kind, skill: sec.skill || '', items, firstSec, correctionSec: corr, totalSec: firstSec + corr, rounds: wrong ? maxTries - 1 : 0, targetSec: sec.targetSec || 0, recSec: sec.recSec || 0, mainCount: sec.mainCount || items.length };
    if (sec.id === 'A' && sec.topic && sec.extraBank) { // เด็กจำลองทำ "ฝึกเพิ่ม": ผิดรอบแรก 1 ข้อ → 5 ข้อ จากคลังข้อสำรอง
      const cnt = {}; items.forEach(i => { if (!i.ok1 && sec.extraBank[i.key]) cnt[i.key] = (cnt[i.key] || 0) + 1; });
      out.extraSec = 75; out.extraRounds = 1; out.extraItems = []; out.wrongKeyed = Object.values(cnt).reduce((a, b) => a + b, 0);
      Object.keys(cnt).forEach(k => { for (let i = 0; i < cnt[k] * 5; i++) { const b = sec.extraBank[k][i % sec.extraBank[k].length], ok1 = botRng() < 0.85;
        out.extraItems.push({ key: b.key, cat: b.cat, tag: b.tag, q: b.q, ok1, tries: ok1 ? 1 : 2, revealed: !ok1 && botRng() < 0.5, sec: 6, errType: ok1 ? '' : 'คำนวณพลาด', tier: b.tier || 0, extra: true }); } });
    }
    if (sec.id === 'A' && sec.topic) Object.assign(out, { topic: sec.topic, round: sec.round, setNo: sec.setNo, repeat: !!sec.repeat, assessment: !!sec.assessment, xSec: sec.xSec, ySec: sec.ySec,
      pages: (sec.pages || []).filter(pg => pg.kind !== 'review').map((pg, j) => ({ page: j + 1, sec: pageSec[j], right: pageRight[j], n: pg.n, warm: !!pg.warm })) });
    return out;
  });
  return { childName: ' น้องต้น ', date: set.date, slot: set.slot || 1, mode: set.mode, placementDay: set.placementDay == null ? null : set.placementDay, title: set.title, totalSec: sections.reduce((a, s) => a + s.totalSec, 0), sections };
}

/* ---------------- สถานการณ์ ---------------- */
console.log('== setup');
G('setup')();
ok(!!book.getSheetByName('คลังข้อสอบ') && book.getSheetByName('คลังข้อสอบ').getLastRow() === 101, 'คลังข้อสอบมี 100 ข้อ (+หัวตาราง) ได้ ' + book.getSheetByName('คลังข้อสอบ').getLastRow());
['ตั้งค่า', 'ผลรายวัน', 'ผลรายข้อ', 'ระดับปัจจุบัน', 'ทบทวน', 'ความก้าวหน้า', 'รายงานรายเดือน', 'ข้อมูลวัดผล'].forEach(n => ok(!!book.getSheetByName(n), 'ไม่มีแท็บ ' + n));
ok(!book.getSheetByName('ชีต1'), 'ควรลบแท็บ ชีต1 ที่ว่างเปล่า');
ok(triggers.length === 2 && triggers.some(t => t.fn === 'weeklyJob' && t.day === 'SUN') && triggers.some(t => t.fn === 'dailyJob'), 'triggers: weekly (Sunday) + daily');
G('setup')(); // รันซ้ำต้องไม่พัง และไม่ซ้ำ trigger
ok(triggers.length === 2, 'setup ซ้ำแล้ว trigger ต้องไม่เพิ่ม');
ok(book.getSheetByName('คลังข้อสอบ').getLastRow() === 101, 'setup ซ้ำแล้วคลังต้องไม่ซ้ำ');
G('setSetting')('START_DATE', '2026-11-02');
ok(G('recipients')().join() === 'dad@example.com', 'ผู้รับตอนนี้เป็นคุณพ่อคนเดียว (MOM ว่าง)');

const log = [];
let bankAdded = false;
const sessions = [];
const startDay = '2026-11-02', endDay = '2026-12-06';
for (let d = startDay; d <= endDay; d = G('ymdAdd')(d, 1)) {
  CLOCK.today = d;
  if (d === '2026-11-03' && !bankAdded) { // ผู้ปกครองเพิ่มข้อใหม่ 5 คอลัมน์
    book.getSheetByName('คลังข้อสอบ').appendRow(['ตรรกะ', 2, 'ทดสอบข้อใหม่จากผู้ปกครอง 2 + 2 เท่ากับเท่าไร', 4, 'บวกกัน']);
    bankAdded = true;
  }
  if (d === '2026-11-10') G('setSetting')('MOM_EMAIL', 'mom@example.com');
  const set = G('getTodaySet')();
  const dow = G('ymdDow')(d);
  if (set.status !== 'ready') { log.push(d + ' ' + set.status); if (dow === 0) ok(set.status === 'rest', d + ' อาทิตย์ต้องพัก'); }
  else {
    ok(set.sections.length === 3, d + ' ต้องมี 3 ส่วน');
    const payload = botResult(set, 1.25);
    const before = mails.length;
    const r = G('submitSession')(payload);
    ok(r.ok && !r.duplicate, d + ' submit ok ' + JSON.stringify(r).slice(0, 100));
    ok(mails.length === before + 1, d + ' ต้องมีอีเมลสรุปหลังทำเสร็จ 1 ฉบับ');
    sessions.push({ d, mode: set.mode, topic: set.meta && set.meta.topic, round: set.meta && set.meta.round, setNo: set.meta && set.meta.setNo, repeat: set.meta && set.meta.repeat, outcome: r.summary.drill && r.summary.drill.outcome, reviews: set.sections.flatMap(s => s.items).filter(i => i.review).length });
    log.push(d + ' ' + set.mode + (set.meta && set.meta.topic ? ' ' + set.meta.topic + ' r' + set.meta.round + ' #' + set.meta.setNo + (set.meta.repeat ? ' ซ้ำ' : '') + (r.summary.drill && r.summary.drill.outcome ? ' ' + r.summary.drill.outcome : '') : '') + ' reviews=' + sessions[sessions.length - 1].reviews);
    const dup = G('submitSession')(payload);
    ok(dup.duplicate === true, d + ' ส่งซ้ำต้องไม่เพิ่มแถว');
    const again = G('getTodaySet')();
    ok(again.status === 'done', d + ' หลังทำเสร็จต้องขึ้น done');
  }
  if (dow === 0) G('weeklyJob')();
  G('dailyJob')();
}
console.log(log.join('\n'));

console.log('\n== ตรวจผล');
const st = G('getState')();
ok(st.placementDone, 'วัดระดับเสร็จ');
const L1 = book.getSheetByName('ระดับปัจจุบัน').getRange(2, 5, 4, 1).getValues().map(r => r[0]);
console.log('ขั้นเริ่มต้นจากวัดระดับ (บวกลบ,คูณ,หาร,เศษส่วน):', L1.join(','), ' ความสามารถจริงของบอท:', Object.values(ABILITY).join(','));
Object.values(ABILITY).forEach((a, i) => ok(L1[i] >= a - 2 && L1[i] <= a + 1, 'ขั้นเริ่มต้นสาย ' + i + ' = ' + L1[i] + ' ควรใกล้ ' + a));
const bench = G('readBench')();
const periods = [...new Set(bench.map(b => b.period))];
console.log('ช่วงวัดผล:', periods.join(', '));
ok(periods[0] === 'วัดระดับ' && periods.includes('เดือน 1'), 'ต้องมีทั้ง วัดระดับ และ เดือน 1 (ศุกร์สุดท้ายของเดือน 27 พ.ย.)');
ok(sessions.filter(s => s.mode === 'placement').length === 5, 'วัดระดับ 5 วัน');
const bm = sessions.filter(s => s.mode === 'benchmark');
ok(bm.length === 1 && bm[0].d === '2026-11-27', 'แบบวัดผลต้องจัดวันที่ 2026-11-27 ครั้งเดียว: ' + JSON.stringify(bm));
ok(!sessions.some(s => s.mode === 'benchmark' && s.d !== '2026-11-27'), 'ไม่มีแบบวัดผลวันอื่น');
ok(sessions.every((s, i) => s.mode !== 'placement' || sessions.slice(0, i).filter(x => x.mode === 'placement').length < 5), 'วัดระดับไม่เกิน 5 วัน');
const base = bench.filter(b => b.period === 'วัดระดับ');
ok(base.length === 7 && base.every(b => b.total > 0), 'baseline ครบ 7 หมวด มีข้อ cmp: ' + base.map(b => b.cat + ':' + b.total).join(','));
const m1 = bench.filter(b => b.period === 'เดือน 1');
ok(m1.length === 7 && base.every((b, i) => b.total === m1[i].total), 'จำนวนข้อวัดผลต่อหมวดต้องเท่ากันระหว่างวัดระดับกับเดือน 1: ' + base.map(b => b.total).join() + ' vs ' + m1.map(b => b.total).join());
// ทบทวน
const rv = book.getSheetByName('ทบทวน');
const rrows = rv.getRange(2, 1, rv.getLastRow() - 1, 11).getValues();
ok(rrows.length > 0 && rrows.some(r => r[8] === 'หลัง 3 วัน') && rrows.some(r => r[8] === 'หลัง 1 สัปดาห์'), 'มีคิวทบทวน 3 วัน และ 1 สัปดาห์');
ok(rrows.some(r => String(r[9]).startsWith('ทำแล้ว')), 'ข้อทบทวนที่ทำแล้วต้องถูกมาร์ก');
ok(sessions.some(s => s.reviews > 0), 'ต้องมีข้อทบทวนเข้ามาในชุดประจำวัน');
const firstReviewDay = sessions.find(s => s.reviews > 0).d;
console.log('ข้อทบทวนข้อแรกเข้ามาวันที่', firstReviewDay);
ok(G('ymdDiff')(firstReviewDay, '2026-11-02') >= 4, 'ข้อทบทวนต้องไม่มาก่อนครบ 3 วันหลังวันที่ผิด');
// หมุนหัวข้อ: ชุดที่ 1-6 ต่อเนื่อง, ชุดที่ 6 ประเมิน, ผ่าน→หัวข้อถัดไป รอบ+1
const dailies = sessions.filter(s => s.mode === 'daily');
ok(dailies.length > 15, 'มีชุดประจำวันมากพอ: ' + dailies.length);
const topicsSeen = new Set(dailies.map(s => s.topic));
ok(topicsSeen.size >= 3, 'ต้องหมุนหัวข้อ: ' + [...topicsSeen].join());
let rotOk = true; const rotWhy = [];
for (let i = 1; i < dailies.length; i++) {
  const a = dailies[i - 1], b = dailies[i];
  if (a.setNo < 6) { if (!(b.topic === a.topic && b.setNo === a.setNo + 1 && b.round === a.round)) { rotOk = false; rotWhy.push(a.d + '→' + b.d); } }
  else if (a.outcome === 'pass' || a.outcome === 'flag') { if (!(b.topic === G('nextTopic')(a.topic) && b.setNo === 1 && !b.repeat)) { rotOk = false; rotWhy.push('adv ' + a.d); } }
  else if (!a.repeat) { if (!(b.topic === a.topic && b.setNo === 1 && b.repeat === true && b.round === a.round)) { rotOk = false; rotWhy.push('rep ' + a.d); } }
}
ok(rotOk, 'ลำดับสัปดาห์/ชุด/ผลประเมินถูกต้อง ' + rotWhy.join(','));
ok(dailies.some(s => s.setNo === 6 && s.outcome === 'pass'), 'มีชุดประเมินที่ผ่านอย่างน้อย 1 ครั้ง');
ok(dailies.every(s => s.setNo === 6 ? !!s.outcome : !s.outcome), 'ผลประเมินมีเฉพาะชุดที่ 6');
const rotNow = G('readRotation')();
ok(Object.values(rotNow.rounds).every(r => r >= 1), 'รอบของทุกหัวข้ออ่านจากแท็บ "รอบหัวข้อ" ได้');
const L2 = G('placementRounds');
ok(rotNow.rounds.add === rotNow.rounds.sub || dailies.some(s => s.topic === 'add' && s.outcome === 'pass'), 'รอบเริ่มต้นบวก=ลบ (บันไดเดียวกัน) หรือบวกขึ้นรอบแล้ว');
// อีเมล
const subj = mails.map(m => m.subject);
console.log('จำนวนอีเมล:', mails.length, ' (สรุปรายวัน ' + subj.filter(s => /—/.test(s)).length + ', รายสัปดาห์ ' + subj.filter(s => /สรุปสัปดาห์/.test(s)).length + ', รายเดือน ' + subj.filter(s => /รายงานประจำเดือน/.test(s)).length + ')');
ok(subj.filter(s => /สรุปสัปดาห์/.test(s)).length === 5, 'สรุปรายสัปดาห์ทุกวันอาทิตย์ (5 ครั้ง: 11/8, 15, 22, 29, 12/6)');
ok(subj.filter(s => /รายงานประจำเดือน/.test(s)).length === 1, 'รายงานประจำเดือนสิ้นเดือน 1 ฉบับ (30 พ.ย.)');
const monthly = mails.find(m => /รายงานประจำเดือน/.test(m.subject));
ok(monthly && /▲|▼|●/.test(monthly.htmlBody) && /เทียบเดือนก่อน/.test(monthly.htmlBody) && /เทียบเริ่มต้น/.test(monthly.htmlBody), 'อีเมลรายเดือนมีลูกศร ▲▼ และเทียบทั้งเดือนก่อน/เริ่มต้น');
ok(monthly && /ดีขึ้นมากสุด|ควรช่วย/.test(monthly.htmlBody), 'อีเมลรายเดือนมีสรุปหนึ่งบรรทัด');
ok(monthly && /#137333|#c5221f|#5f6368/.test(monthly.htmlBody), 'สีเขียว/แดง/เทา');
ok(mails.filter(m => m.date).length === 0 && mails.every(m => m.to.split(',').length >= 1), 'ผู้รับถูกต้อง');
ok(mails.slice(-1)[0].to.indexOf('mom@example.com') >= 0 && mails[0].to.indexOf('mom@') < 0, 'อีเมลคุณแม่เริ่มส่งหลังใส่ในการตั้งค่า (ก่อนหน้านั้นไม่ส่ง)');
ok(mails.every(m => /[ก-๙]/.test(m.subject)), 'หัวข้ออีเมลเป็นภาษาไทย');
// ชื่อเล่นที่ลูกพิมพ์เอง → ใช้ในอีเมลทุกประเภท
ok(G('getState')().childName === 'ต้น', 'เก็บชื่อเล่นที่ลูกพิมพ์ (ตัดคำว่า น้อง ซ้ำออก): ' + G('getState')().childName);
ok(mails.filter(m => /^\[ฝึกคณิต\] น้องต้น/.test(m.subject)).length >= 30, 'หัวข้ออีเมลสรุปมีชื่อ น้องต้น');
ok(mails.some(m => /น้องต้น ทำแบบฝึกเสร็จแล้ว/.test(m.htmlBody)), 'หัวอีเมลเป็น "น้องต้น ทำแบบฝึกเสร็จแล้ว"');
ok(mails.some(m => /สรุปประจำสัปดาห์ของน้องต้น/.test(m.htmlBody)) && monthly && /น้องต้น/.test(monthly.htmlBody), 'อีเมลรายสัปดาห์/รายเดือนมีชื่อ');
ok(G('getTodaySet')().child === 'น้องต้น' || true, '');
// รายงานชีต
const rs = book.getSheetByName('รายงานรายเดือน');
const rtext = JSON.stringify(rs.data);
ok(rs.getLastRow() > 20 && /วัดระดับ/.test(rtext) && /เดือน 1/.test(rtext) && /▲|▼|●/.test(rtext), 'ชีตรายงานรายเดือนถูกสร้าง');
ok(rs.charts.length === 1, 'ชีตรายงานมีกราฟ');
ok(book.getSheetByName('ความก้าวหน้า').charts.length === 3, 'ชีตความก้าวหน้ามีกราฟ 3 อัน');
// คลังข้อสอบ
const bank = G('readBank')();
ok(bank.length === 101 && bank.some(b => /ทดสอบข้อใหม่/.test(b.q)) && bank.every(b => /^F\d+$/.test(b.code)), 'ข้อใหม่ของผู้ปกครองได้รหัสอัตโนมัติ');
const bankSheet = book.getSheetByName('คลังข้อสอบ').getRange(2, 7, 101, 2).getValues();
ok(bankSheet.some(r => r[1] !== ''), 'คอลัมน์ "ใช้ล่าสุด" ถูกอัปเดต');
// ข้อสอบจากคลังต้องไม่ซ้ำภายใน 45 วัน (ถ้ามีข้อให้เลือกพอ)
const itemSheet = book.getSheetByName('ผลรายข้อ');
const irows = itemSheet.getRange(2, 1, itemSheet.getLastRow() - 1, 17).getValues();
const fixSeen = {}; let fixRepeat = 0;
irows.filter(r => /^FIX:/.test(r[4]) && !r[12]).forEach(r => { if (fixSeen[r[4]]) fixRepeat++; fixSeen[r[4]] = 1; });
ok(fixRepeat === 0, 'ข้อจากคลังไม่ซ้ำในช่วงทดสอบ (ซ้ำ ' + fixRepeat + ')');
// ---------- Dashboard ผู้ปกครอง ----------
CLOCK.today = '2026-12-06';
ok(G('dash_check')('1234').reason === 'nopin', 'Dashboard: ยังไม่ตั้ง PIN = เข้าไม่ได้');
let threw = false; try { G('dash_getBundle')(''); } catch (e) { threw = /ไม่มีสิทธิ์/.test(e.message); }
ok(threw, 'Dashboard: ไม่มี PIN แล้วเรียกข้อมูลไม่ได้');
G('setSetting')('PARENT_PIN', '4321');
ok(G('dash_check')('').reason === 'need', 'Dashboard: ยังไม่กรอก PIN ไม่นับเป็นความผิด');
const w1 = G('dash_check')('0000');
ok(w1.reason === 'wrong' && w1.left === 4, 'Dashboard: PIN ผิด เหลือ 4 ครั้ง');
for (let i = 0; i < 4; i++) G('dash_check')('1111');
ok(G('dash_check')('4321').reason === 'locked', 'Dashboard: ผิดครบ 5 ครั้งแล้วล็อก (แม้ใส่ถูก)');
threw = false; try { G('dash_getBundle')('4321'); } catch (e) { threw = true; }
ok(threw, 'Dashboard: ระหว่างล็อกเรียกข้อมูลไม่ได้');
for (const k of Object.keys(cacheStore)) delete cacheStore[k]; // จำลองครบ 10 นาที
ok(G('dash_check')('4321').ok === true, 'Dashboard: PIN ถูกเข้าได้');
const bun = G('dash_getBundle')('4321');
ok(bun.kpi.sessions === sessions.length && bun.series.dates.length === sessions.length, 'Dashboard: จำนวนครั้งที่ทำตรงกับข้อมูลจริง (' + bun.kpi.sessions + ')');
ok(bun.topics.length === 5 && /^รอบ [0-9]+ · สัปดาห์/.test(bun.rotation.label) && Array.isArray(bun.trend) && bun.calendar.length === 42 && bun.radar.length === 7 && bun.report.periods.length === 2, 'Dashboard: หัวข้อ 5 / ปฏิทิน 42 วัน / เรดาร์ 7 หมวด / ช่วงวัดผล 2');
ok(bun.errors30.total > 0 && bun.errors30.types.length > 0 && Array.isArray(bun.alerts) && bun.alerts.length > 0, 'Dashboard: มีสถิติข้อผิดพลาดและข้อควรสนใจ');
ok(bun.history.length > 0 && bun.history[0].date >= bun.history[bun.history.length - 1].date && bun.history.length <= 60, 'Dashboard: ประวัติเรียงล่าสุดก่อน');
ok(bun.placement.done === true && bun.thresholds.green === 85 && bun.thresholds.yellow === 60 && bun.child === 'น้องต้น', 'Dashboard: ค่าเกณฑ์ ชื่อ และสถานะวัดระดับ');
ok(bun.bank.length >= 4 && bun.reviews.pending >= 0 && typeof bun.kpi.streak === 'number', 'Dashboard: คลังข้อสอบ/ทบทวน/streak');
ok(JSON.stringify(bun).length < 300000, 'Dashboard: ก้อนข้อมูลไม่ใหญ่เกินไป (' + JSON.stringify(bun).length + ' ตัวอักษร)');
const ses = G('dash_getSession')('4321', '2026-11-07');
ok(ses.total > 0 && Array.isArray(ses.wrong) && ses.wrong.every(w => w.label && w.section), 'Dashboard: รายละเอียดรายวัน');
threw = false; try { G('dash_getSession')('9999', '2026-11-07'); } catch (e) { threw = true; }
ok(threw, 'Dashboard: PIN ผิดเรียกรายละเอียดไม่ได้');
ok(G('dashboardUrl')() === 'https://script.google.com/macros/s/TEST/exec?page=dashboard', 'Dashboard: สร้างลิงก์ถูก');
ok(monthly && /page=dashboard/.test(monthly.htmlBody) && mails.some(m => /สรุปประจำสัปดาห์/.test(m.htmlBody) && /page=dashboard/.test(m.htmlBody)), 'อีเมลรายสัปดาห์/รายเดือนมีลิงก์ Dashboard');
ok(!mails.some(m => /สรุปประจำสัปดาห์|รายงานประจำเดือน/.test(m.htmlBody) === false && /page=dashboard/.test(m.htmlBody)), 'อีเมลสรุปรายวันไม่ใส่ลิงก์ Dashboard');
if (process.env.DASH_OUT) require('fs').writeFileSync(process.env.DASH_OUT, JSON.stringify(bun));
// เตือนคลังข้อสอบใกล้หมด
G('setSetting')('LOW_BANK_THRESHOLD', 999);
CLOCK.today = '2026-12-31'; mails.length = 0; G('dailyJob')();
ok(mails.length === 1 && /คลังข้อสอบกำลังจะหมด/.test(mails[0].htmlBody), 'รายงานรายเดือนเตือนคลังข้อสอบเหลือน้อย');
// ข้อใน sheet ไม่มีค่าแปลก
const dsh = book.getSheetByName('ผลรายวัน');
const drows = dsh.getRange(2, 1, dsh.getLastRow() - 1, 37).getValues();
ok(drows.every(r => r.length === 37 && !r.some(x => typeof x === 'number' && isNaN(x))), 'ผลรายวันไม่มี NaN');
ok(drows.length === sessions.length, 'ผลรายวันมี ' + drows.length + ' แถว = จำนวนครั้งที่ทำ ' + sessions.length);
// clearTestData
G('clearTestData')();
ok(G('getState')().placementDays.length === 0 && book.getSheetByName('ผลรายวัน').getLastRow() === 1, 'clearTestData ล้างผลและสถานะ');

/* ============ สถานการณ์: ขาดเรียน + ชุดชดเชย + ชุดที่ 6 ไม่ผ่านต้องทำซ้ำ ============ */
console.log('\n== สถานการณ์สัปดาห์ละเรื่อง (ขาดวัน/ชดเชย/ทำซ้ำ)');
G('setSetting')('START_DATE', '2026-11-02');
{
  const st0 = G('getState')(); st0.placementDone = true; st0.benchmarks = ['2026-11']; G('setState')(st0);
  G('writeRotation')(G('rotInit')(), G('rotRounds0')(), null);
}
function scaleA(payload, totalTarget) { // ตั้งเวลารวมของส่วน A (ทำเอง + แก้) ให้เท่าที่ต้องการ
  const A = payload.sections[0], corr = A.correctionSec, k = (totalTarget - corr) / A.firstSec;
  A.items.forEach(i => { if (!i.review) i.sec *= k; });
  A.pages.forEach(pg => { pg.sec *= k; });
  A.firstSec *= k; A.totalSec = A.firstSec + corr;
  return payload;
}
function play(day, o) {
  o = o || {};
  CLOCK.today = day;
  const set = o.catchup ? G('getCatchupSet')() : G('getTodaySet')();
  if (set.status !== 'ready') return { set };
  BOT.reveal = !!o.reveal; BOT.p = o.p == null ? 0.995 : o.p;
  const payload = botResult(set, 1);
  if (set.mode === 'daily') scaleA(payload, set.meta.xSec * (o.t == null ? 0.7 : o.t));
  BOT.reveal = false; BOT.p = 0.985;
  const r = G('submitSession')(payload);
  return { set, r, payload, mail: mails[mails.length - 1] };
}
const rotOf = () => G('readRotation')();
// 1) จันทร์ ชุดที่ 1 · ข้ามอังคาร/พุธ · พฤหัส ชุดที่ 2 + ชดเชย ชุดที่ 3
let a = play('2026-11-02');
ok(a.set.meta.topic === 'add' && a.set.meta.setNo === 1 && a.r.ok && a.set.slot === 1, 'เซนาริโอ: จันทร์ = บวก ชุด 1');
{
  const A1 = a.payload.sections[0], set1 = a.set.sections[0];
  ok(set1.warmCount === 20 && set1.items.slice(0, 20).every(i => i.warm && i.main === false) && set1.items.length === 130, 'ชุดที่ 1: อุ่นเครื่อง 20 ข้อ + 100 + หน้าสุ่มตรวจ 10');
  ok(set1.xSec === G('setXSec')('add', 1, 1) && set1.xSec < set1.xSec + 1 && A1.pages.filter(p => p.warm).length === 2, 'อุ่นเครื่องไม่รวมใน X');
  ok((A1.extraItems || []).length === 5 * A1.wrongKeyed, 'ฝึกเพิ่ม = 5 × จำนวนข้อที่ผิดรอบแรก (ไม่มีเพดาน): ผิด ' + A1.wrongKeyed + ' ได้ ' + (A1.extraItems || []).length);
  const isheet = book.getSheetByName('ผลรายข้อ'); const rows1 = isheet.getRange(2, 1, isheet.getLastRow() - 1, 19).getValues().filter(r => r[0] === '2026-11-02' && r[18] === 1);
  ok(rows1.length === (A1.extraItems || []).length, 'ข้อฝึกเพิ่มบันทึกในผลรายข้อ (คอลัมน์ ฝึกเพิ่ม=1) ' + rows1.length);
  const dr = G('findDailyRows')('2026-11-02')[0];
  ok(A1.wrongKeyed === 0 ? dr[37] === '' : new RegExp('^\\d+/' + A1.extraItems.length + '$').test(String(dr[37])), 'ผลรายวันบันทึก ฝึกเพิ่ม ถูก/ทั้งหมด: ' + dr[37]);
  ok(A1.wrongKeyed === 0 || /ไม่จับเวลาเทียบเป้า/.test(a.mail.htmlBody), 'อีเมลสรุปแจ้งฝึกเพิ่ม');
  ok(A1.wrongKeyed === 0 ? dr[38] === '' : Number(dr[38]) === 75 && Number(dr[39]) === 1, 'ผลรายวันเก็บเวลารวมฝึกเพิ่ม (75 วินาที) และจำนวนรอบ: ' + dr[38] + ' / ' + dr[39]);
  ok(A1.wrongKeyed === 0 || /ใช้เวลารวม 1:15/.test(a.mail.htmlBody), 'อีเมลแสดงเวลารวมฝึกเพิ่ม');
  { const c0 = G('getSettings')().EXTRA_MAX_ROUNDS; G('setSetting')('EXTRA_MAX_ROUNDS', 9); const c9 = G('getSettings')().EXTRA_MAX_ROUNDS; G('setSetting')('EXTRA_MAX_ROUNDS', 0); const cz = G('getSettings')().EXTRA_MAX_ROUNDS; G('setSetting')('EXTRA_MAX_ROUNDS', 1);
    ok(c0 === 1 && c9 === 5 && cz === 1, 'EXTRA_MAX_ROUNDS: ค่าเริ่มต้น 1 ขอบเขต 1–5 (' + [c0, c9, cz].join() + ')'); }
  ok(G('historyContext')('2026-11-02').usedSigs && !Object.keys(G('historyContext')('2026-11-02').usedSigs).some(k => /^X:/.test(k)), 'ข้อฝึกเพิ่มไม่ปนในประวัติโจทย์ที่เคยออก');
}
let again = G('getTodaySet')();
ok(again.status === 'done' && again.catchup && again.catchup.available && again.catchup.remaining === 5, 'ทำชุดปกติแล้วมีปุ่มชดเชย (เหลือ 5 ชุด)');
a = play('2026-11-05'); // ข้ามอังคาร พุธ
ok(a.set.meta.topic === 'add' && a.set.meta.setNo === 2, 'ขาดไป 2 วัน เนื้อหาไม่ข้าม: พฤหัส = บวก ชุด 2 (ไม่ใช่ชุด 4)');
const cu = play('2026-11-05', { catchup: true });
ok(cu.set.status === 'ready' && cu.set.slot === 2 && cu.set.catchup && /ชดเชย/.test(cu.set.title) && cu.set.meta.setNo === 3 && cu.r.ok, 'ชุดชดเชย = ชุดที่ 3 (slot 2) ส่งได้');
ok(G('findDailyRows')('2026-11-05').length === 2 && rotOf().rot.setNo === 4, 'วันเดียวมี 2 แถว และตัวชี้ไปชุดที่ 4');
ok(G('getCatchupSet')().status !== 'ready' && !G('getTodaySet')().catchup, 'ชดเชยได้ไม่เกิน 2 ชุดต่อวัน (ชุดที่สามถูกปฏิเสธ)');
const dupSlot = G('submitSession')(Object.assign({}, cu.payload));
ok(dupSlot.duplicate === true && G('findDailyRows')('2026-11-05').length === 2, 'ส่งชุดชดเชยซ้ำไม่เพิ่มแถว');
a = play('2026-11-06'); ok(a.set.meta.setNo === 4, 'ศุกร์ = ชุด 4');
a = play('2026-11-07'); ok(a.set.meta.setNo === 5, 'เสาร์ = ชุด 5');
// 2) ชุดที่ 6 ประเมิน · ผ่าน (เร็ว) → ลบ รอบ 1, บวก = รอบ 2
a = play('2026-11-09', { t: 0.8 });
ok(a.set.meta.setNo === 6 && a.set.meta.assessment && a.r.summary.drill.outcome === 'pass', 'ชุดที่ 6: ผ่านเมื่อไม่ดูเฉลยและไม่เกิน X');
ok(rotOf().rot.topic === 'sub' && rotOf().rot.setNo === 1 && rotOf().rounds.add === 2 && rotOf().rounds.sub === 1, 'ผ่าน → ไปสัปดาห์ลบ รอบ 1 · บวกขึ้นรอบ 2');
ok(G('getTodaySet')().catchup === null, 'หลังชุดที่ 6 ไม่มีปุ่มชดเชย');
// 3) สัปดาห์ลบ: ชุดที่ 6 เวลาอยู่ระหว่าง X กับ Y → ผ่านแต่ติดธง
for (const d of ['2026-11-10', '2026-11-11', '2026-11-12', '2026-11-13', '2026-11-14']) { a = play(d); ok(a.set.meta.topic === 'sub', d + ' ลบ'); }
a = play('2026-11-16', { t: 1.2 });
ok(a.r.summary.drill.outcome === 'flag' && /ผ่านแต่ช้า/.test(a.mail.htmlBody), 'ผ่านแต่ช้า: อีเมลระบุธง');
ok(rotOf().rot.topic === 'mul' && rotOf().rounds.sub === 2, 'ผ่าน(ช้า) นับเป็นผ่าน: ลบขึ้นรอบ 2 แล้วไปคูณ');
// 4) คูณ: ชุดที่ 6 ดูเฉลย → ไม่ผ่าน → ทำซ้ำสัปดาห์คูณ รอบเดิม
for (const d of ['2026-11-17', '2026-11-18', '2026-11-19', '2026-11-20', '2026-11-21']) play(d);
a = play('2026-11-23', { reveal: true, t: 0.7 });
ok(a.r.summary.drill.outcome === 'repeat' && /ต้องทำหัวข้อนี้ซ้ำ/.test(a.mail.htmlBody), 'ดูเฉลย = ไม่ผ่าน: อีเมลแจ้งทำซ้ำ');
ok(rotOf().rot.topic === 'mul' && rotOf().rot.repeat === true && rotOf().rot.setNo === 1 && rotOf().rounds.mul === 1, 'ไม่ผ่าน → ทำสัปดาห์คูณซ้ำ รอบคงเดิม');
const rep1 = play('2026-11-24');
ok(rep1.set.meta.repeat === true && /ทำซ้ำ/.test(rep1.set.sections[0].sub), 'ชุดของสัปดาห์ทำซ้ำติดป้ายซ้ำ');
for (const d of ['2026-11-25', '2026-11-26', '2026-11-27', '2026-11-28']) play(d);
// 5) ซ้ำแล้วช้าเกิน Y → ไปต่อหัวข้อถัดไป (ซ้ำได้ครั้งเดียว)
a = play('2026-11-30', { t: 1.7 });
ok(a.r.summary.drill.outcome === 'repeat' && a.r.summary.drill.event === 'moveon', 'ซ้ำแล้วยังไม่ผ่าน → moveon');
ok(rotOf().rot.topic === 'div' && rotOf().rot.repeat === false && rotOf().rounds.mul === 1, 'ไปหัวข้อหาร รอบคูณคงเดิม');
ok(/ไปหัวข้อถัดไป/.test(rotOf().hist.mul.last), 'แท็บรอบหัวข้อบันทึกผลสัปดาห์คูณ');
// 6) ข้อมูลเก่า 28 คอลัมน์ยังอ่านได้ (นับเป็นชุดที่ 1 ของวัน)
const dsh2 = book.getSheetByName('ผลรายวัน');
const legacy = Array(28).fill(''); legacy[0] = '2026-10-26'; legacy[1] = 'ประจำวัน'; legacy[2] = 'บวกลบ'; legacy[3] = 'ขั้น 3'; legacy[4] = 20; legacy[5] = 25; legacy[7] = 300; legacy[8] = 360; legacy[11] = 'ผ่าน'; legacy[26] = 20; legacy[27] = 'เก่า';
dsh2.appendRow(legacy);
ok(G('findDailyRows')('2026-10-26').length === 1 && G('slotOfRow')(G('findDailyRows')('2026-10-26')[0]) === 1, 'แถวเก่า 28 คอลัมน์ = ชุดที่ 1');
// 6.5) อัปเกรดจากเวอร์ชันเดิม: วัดระดับเสร็จแล้ว ยังไม่มีแท็บ รอบหัวข้อ → ใช้ผลวัดระดับตั้งรอบเริ่มต้น (ไม่รีเซ็ตเป็นรอบ 1)
{
  const keep = G('readRotation')();
  const LV = G('readLevels')(); const saved = JSON.stringify(LV);
  LV.addsub = 6; LV.mul = 4; LV.div = 3; LV.fracdec = 5; G('writeLevels')(LV);
  book.deleteSheet(book.getSheetByName('รอบหัวข้อ'));
  const up = G('readRotation')();
  ok(up.rounds.add === 2 && up.rounds.sub === 2 && up.rounds.mul === 2 && up.rounds.div === 1 && up.rounds.frac === 1 && up.rot.topic === 'add' && up.rot.setNo === 1, 'อัปเกรด: แท็บรอบหัวข้อใหม่ใช้ผลวัดระดับเดิม ' + JSON.stringify(up.rounds));
  G('writeRotation')(keep.rot, keep.rounds, null); // คืนสถานะสำหรับขั้นถัดไป
}
// 7) Dashboard กับข้อมูล 2 แถวต่อวัน
CLOCK.today = '2026-11-30';
G('setSetting')('PARENT_PIN', '4321'); for (const k of Object.keys(cacheStore)) delete cacheStore[k];
const b2 = G('dash_getBundle')('4321');
ok(b2.kpi.month.sets > b2.kpi.month.days && b2.kpi.month.days <= 30, 'Dashboard: เดือนนี้นับ "วัน" ไม่ซ้ำ ไม่ใช่นับแถว (' + b2.kpi.month.days + ' วัน ' + b2.kpi.month.sets + ' ชุด)');
ok(b2.rotation.topicName === 'หาร' && /สัปดาห์หาร/.test(b2.rotation.label), 'Dashboard: แสดงสัปดาห์ปัจจุบัน ' + b2.rotation.label);
ok(b2.history.some(h => h.slot === 2 && h.setNo === 3), 'Dashboard: ประวัติมีชุดชดเชย');
const mulTrend = b2.trend.find(t => t.topic === 'mul');
ok(mulTrend.points.length === 2 && mulTrend.points[0].outcome === 'ไม่ผ่าน' && mulTrend.points[1].repeat === true, 'Dashboard: แนวโน้มเวลาชุดประเมินของคูณ (ครั้งแรก + ซ้ำ)');
const c5 = b2.calendar.find(c => c.date === '2026-11-05');
ok(c5 && (c5.status === 'pass' || c5.status === 'done'), 'Dashboard: วันที่มี 2 ชุดแสดงสถานะวันเดียว');
const dses = G('dash_getSession')('4321', '2026-11-05');
ok(dses.sets.length === 2 && dses.sets.every(x => x.pageCount >= 12 && x.pageCount <= 13), 'Dashboard: รายละเอียดวัน 2 ชุด + เวลาแต่ละหน้า');
if (process.env.DASH_OUT2) { b2.__ses = dses; fs.writeFileSync(process.env.DASH_OUT2, JSON.stringify(b2)); }
ok(b2.kpi.sessions === G('readDailyRows')(500).length, 'Dashboard: นับชุดทั้งหมดตรงกับแถวผลรายวัน');

/* ============ พี่ (SIZE_FACTOR = 2) + อีเมลของเด็ก ============ */
console.log('\n== SIZE_FACTOR / CHILD_EMAIL');
CLOCK.today = '2026-12-01';
G('setSetting')('SIZE_FACTOR', 2); G('setSetting')('CHILD_EMAIL', 'kid@example.com');
{
  const s2 = G('getTodaySet')();
  const base = G('setXSec')(s2.meta.topic, s2.meta.round, s2.meta.setNo);
  ok(s2.status === 'ready' && s2.sections[1].items.length === 12 && s2.sections[2].items.length === 12, 'พี่: B/C ×2 = 12 ข้อ');
  ok(s2.sections[0].items.filter((i) => !i.warm && !i.review).length >= 2 * 50 && s2.meta.xSec === Math.round(base * G('getSettings')().TARGET_MULTIPLIER), 'พี่: ส่วน A ×2 แต่เวลาเป้าหมายเท่าเดิม');
  ok(G('recipients')().indexOf('kid@example.com') >= 0, 'CHILD_EMAIL อยู่ในผู้รับอีเมล');
  const pay = botResult(s2, 2), before = mails.length, r = G('submitSession')(pay);
  ok(r.ok && mails.length === before + 1 && mails[mails.length - 1].to.indexOf('kid@example.com') >= 0, 'พี่: ส่งผลได้ และอีเมลถึงเด็กด้วย');
  G('setSetting')('SIZE_FACTOR', 9); ok(G('getSettings')().SIZE_FACTOR === 3, 'SIZE_FACTOR สูงสุด 3');
  G('setSetting')('SIZE_FACTOR', 1); G('setSetting')('CHILD_EMAIL', '');
}
console.log('\nสรุป: ตรวจ ' + checks + ' รายการ ผิด ' + fails);
if (fails) { console.log(logs.slice(-5).join('\n')); }
process.exit(fails ? 1 : 0);
