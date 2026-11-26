// ============================================================
// launch.js — старт с места: подсказка «рядом старт», подготовка, светофор, фальстарт.
//
// Как это работает:
//  1. Пока вы стоите (или едете медленнее 10 км/ч) ближе 60 м к старту любой трассы,
//     снизу появляется карточка «Рядом старт». Трассу можно выбрать и вручную: меню → «Трассы рядом».
//  2. Подготовка: приложение проверяет, что вы на линии старта, стоите и GPS достаточно точный.
//  3. «Я готов» запускает светофор (стиль выбирается в Настройках → Светофор).
//  4. Время заезда идёт от сигнала «зелёный». Если до сигнала вы сдвинулись больше чем на 10 м — фальстарт.
// Сам заезд (трасса, финиш, рекорд) ведёт run.js, как и при старте «с хода».
// ============================================================
STR.launch = (function () {
  const C = STR.config, U = STR.u, $ = U.$;
  const KEY = 'strace_launch_v1';

  // Стили отсчёта. events: at — когда (мс от нажатия «Я готов»), k — номер кадра, go — момент старта
  const STYLES = [
    ['tl',   'Светофор (3 огня)'],
    ['tree', '«Ёлка» как в драг-рейсинге'],
    ['f1',   'Формула-1: 5 огней'],
    ['num',  'Цифры 3 · 2 · 1']
  ];
  const TL = {
    tl: {
      events: [{ at: 0, k: 0, quiet: true }, { at: 1000, k: 1 }, { at: 2000, k: 2 }, { at: 3000, k: 3, go: true }],
      hint: 'Красный → красный + жёлтый → зелёный',
      build: el => { el.innerHTML = '<div class="tl"><div class="lamp"></div><div class="lamp"></div><div class="lamp"></div></div><div class="lo-cap">Приготовьтесь</div>'; },
      show(el, k) {
        const l = el.querySelectorAll('.lamp'); l.forEach(x => x.className = 'lamp');
        if (k >= 1 && k < 3) l[0].classList.add('r');
        if (k === 2) l[1].classList.add('y');
        if (k === 3) l[2].classList.add('g');
        el.querySelector('.lo-cap').textContent = k === 3 ? '' : (k ? 'Ждите зелёный' : 'Приготовьтесь');
      },
      previewK: 2
    },
    tree: {
      events: [{ at: 0, k: 0, quiet: true }, { at: 800, k: 1 }, { at: 1400, k: 2 }, { at: 2000, k: 3 }, { at: 2800, k: 4, go: true }],
      hint: 'Три жёлтых огня по очереди, затем зелёный',
      build: el => { el.innerHTML = '<div class="tree"><div class="lamp"></div><div class="lamp"></div><div class="lamp"></div><div class="lamp"></div></div><div class="lo-cap">Приготовьтесь</div>'; },
      show(el, k) {
        const l = el.querySelectorAll('.lamp'); l.forEach(x => x.className = 'lamp');
        if (k >= 1 && k <= 3) for (let i = 0; i < k; i++) l[i].classList.add('o');
        if (k === 4) l[3].classList.add('g');
        el.querySelector('.lo-cap').textContent = k === 4 ? '' : (k ? 'Ждите зелёный' : 'Приготовьтесь');
      },
      previewK: 3
    },
    f1: {
      events: [{ at: 0, k: 0, quiet: true }, { at: 800, k: 1 }, { at: 1600, k: 2 }, { at: 2400, k: 3 }, { at: 3200, k: 4 }, { at: 4000, k: 5 }, { at: 4800, k: 6, go: true }],
      hint: 'Пять красных огней загораются, затем гаснут: это старт',
      build: el => {
        let c = ''; for (let i = 0; i < 5; i++) c += '<div class="col"><div class="lamp"></div><div class="lamp"></div></div>';
        el.innerHTML = `<div class="f1">${c}</div><div class="lo-cap">Приготовьтесь</div>`;
      },
      show(el, k) {
        el.querySelectorAll('.col').forEach((col, i) => col.querySelectorAll('.lamp').forEach(l => { l.className = 'lamp' + (i < k && k < 6 ? ' r' : ''); }));
        el.querySelector('.lo-cap').textContent = k === 6 ? '' : (k ? 'Огни погаснут — старт' : 'Приготовьтесь');
      },
      previewK: 3
    },
    num: {
      events: [{ at: 0, k: 0 }, { at: 1000, k: 1 }, { at: 2000, k: 2 }, { at: 3000, k: 3, go: true }],
      hint: 'Большие цифры 3, 2, 1 — удобно при ярком солнце',
      build: el => { el.innerHTML = '<div class="ring"><b>3</b></div><div class="lo-cap">Приготовьтесь</div>'; },
      show(el, k) { el.querySelector('b').textContent = k === 3 ? '0' : String(3 - k); el.querySelector('.lo-cap').textContent = ''; },
      previewK: 1
    }
  };

  // ---------- Настройки (хранятся на телефоне) ----------
  let cfg = { style: 'tl', suggest: true, sound: false, haptic: true };
  try { const x = JSON.parse(localStorage.getItem(KEY) || 'null'); if (x) cfg = Object.assign(cfg, x); } catch (e) {}
  if (!TL[cfg.style]) cfg.style = 'tl';
  const save = () => { try { localStorage.setItem(KEY, JSON.stringify(cfg)); } catch (e) {} };

  // ---------- Состояние ----------
  let state = 'idle';            // idle | prepare | countdown | false | demo
  let route = null;              // выбранная трасса (подготовленная в run.js)
  let prev = null, last = null, speedKmh = null;   // последние GPS-точки и скорость
  let dwellSince = null, suggestId = null, rollId = null;
  const lastD = {};              // прошлые расстояния до стартов (чтобы понять, приближаетесь вы или нет)
  const dismissed = {};          // трассы, для которых нажали «Не сейчас»
  let recent = [];               // последние точки (чтобы найти место старта без «дрожания»)
  let P0 = null;                 // где стояли в момент «Я готов»
  let seq = null, prepTimer = null, closeTimer = null;
  let ac = null;                 // звук
  let rideCb = null;             // заезд с другом (js/ride.js): обратные вызовы onGo / onFalse / onCancel

  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const fmtDist = m => m < 1000 ? Math.round(m) + ' м' : (m / 1000).toFixed(1) + ' км';
  const busy = () => state !== 'idle';

  // ---------- Геометрия ----------
  const distToStart = (pr, p) => { const q = pr.toXY(p), g = pr.start.c; return Math.hypot(q[0] - g[0], q[1] - g[1]); };
  function nearList(p, maxM) {
    return STR.run.getPrepared().map(pr => ({ pr, d: distToStart(pr, p) })).filter(x => x.d <= maxM).sort((a, b) => a.d - b.d);
  }
  function calcSpeed(p) {
    let v = null;
    if (p.speed != null && p.speed >= 0) v = p.speed * 3.6;
    else if (prev && p.t > prev.t) v = U.haversine(prev, p) / ((p.t - prev.t) / 1000) * 3.6;
    prev = p;
    return v;
  }

  // ---------- Отклик: вибрация и звук ----------
  function audioInit() {
    if (!cfg.sound) return;
    try { ac = ac || new (window.AudioContext || window.webkitAudioContext)(); if (ac.state === 'suspended') ac.resume(); } catch (e) {}
  }
  function beep(f, d) {
    if (!cfg.sound || !ac) return;
    try {
      const o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = f; g.gain.value = 0.25; o.connect(g); g.connect(ac.destination);
      o.start(); o.stop(ac.currentTime + d);
    } catch (e) {}
  }
  function feedback(go) {
    if (cfg.haptic) {
      try { const h = STR.tg.HapticFeedback; if (go) h.notificationOccurred('success'); else h.impactOccurred('light'); } catch (e) {}
    }
    go ? beep(900, 0.5) : beep(520, 0.12);
  }

  // ---------- Карточка над нижней панелью ----------
  const card = () => $('launchCard');
  function showCard(html) { card().innerHTML = html; card().classList.add('open'); }
  function hideCard() { card().classList.remove('open'); card().innerHTML = ''; suggestId = null; }
  const recText = pr => {
    const a = STR.api.getRecord(pr.id, 'roll'), b = STR.api.getRecord(pr.id, 'stand'), p = [];
    if (a) p.push('с хода ' + U.fmtPrecise(a.time));
    if (b) p.push('с места ' + U.fmtPrecise(b.time));
    return p.length ? 'ваш рекорд ' + p.join(' · ') : 'вы тут ещё не ездили';
  };

  function showSuggest(list) {
    const x = list[0]; suggestId = x.pr.id;
    const more = list.length > 1 ? `<div class="lc-more" data-act="more">ещё ${list.length - 1} рядом ›</div>` : '';
    showCard(`<b>🏁 ${esc(x.pr.name)}</b>
      <small>Старт через <span id="lcDist">${fmtDist(x.d)}</span> · ${(x.pr.distance / 1000).toFixed(1)} км · ${recText(x.pr)}</small>${more}
      <div class="lc-two"><button data-act="roll">С хода</button><button data-act="start">С места</button></div>
      <button class="alt lc-small" data-act="later">Не сейчас</button>`);
  }

  // «С хода» выбрано: ждём проезда линии старта
  function showRolling(pr) {
    rollId = pr.id; suggestId = null;
    hideCard();                       // дальше о выборе напоминает плашка «Ждём старт» (pillTick)
    pillTick(last);
    U.setStatus(`«${pr.name}»: проезжайте линию старта, время пойдёт с неё.`);
  }

  // ---------- Плашка «Ждём старт» над нижней панелью ----------
  // Видна, пока трасса выбрана «с хода» (из подсказки или из списка трасс) и заезд ещё не начался.
  function pillTick(p) {
    const el = $('waitPill'); if (!el) return;
    const id = STR.run.armed();
    const pr = id && !STR.run.isActive() && state === 'idle' && !card().classList.contains('open') ? STR.run.getPrepared().find(x => x.id === id) : null;
    if (!pr) { el.classList.remove('open'); return; }
    let t = 'Ждём старт', d = '';
    if (p) { const m = distToStart(pr, p); if (m <= 40) t = 'Проезжайте старт'; else d = fmtDist(m).replace('.', ','); }
    $('wpT').textContent = t; $('wpD').textContent = d;
    el.classList.add('open');
  }
  function cancelWait() {
    if (rollId !== null) { stopRolling(true); }
    else { STR.run.arm(null); if (!STR.run.isActive()) STR.map.clearRoute(); }
    pillTick(last);
  }
  function stopRolling(clear) {
    if (rollId === null) return;
    rollId = null;
    if (STR.run.armed()) STR.run.arm(null);
    hideCard();
    if (clear && STR.run && !STR.run.isActive()) STR.map.clearRoute();
  }

  function renderPrepare() {
    showCard(`<b>${esc(route.name)} · старт с места</b>
      <div class="lc-chk" id="lcLine"></div><div class="lc-chk" id="lcStill"></div><div class="lc-chk" id="lcGps"></div>
      <button id="lcReady" data-act="ready">Я готов — запустить светофор</button>
      <button class="alt lc-small" data-act="cancel">Отмена</button>`);
    refreshPrepare();
  }

  function checks(rt) {
    rt = rt || route;
    const p = last;
    if (!p) return { ok: false, line: { ok: false, t: 'Определяю местоположение…' }, still: { ok: false, t: 'Стоите на месте' }, gps: { ok: false, t: 'Ищу GPS-сигнал…' } };
    const d = distToStart(rt, p), fresh = Date.now() - p.t <= 5000;
    const line = d <= C.LAUNCH_ONLINE_M, still = speedKmh !== null && speedKmh <= C.LAUNCH_STILL_KMH, gps = p.acc <= C.LAUNCH_ACC_M && fresh;
    return {
      ok: line && still && gps,
      line: { ok: line, t: line ? `На линии старта (${Math.round(d)} м)` : `До старта ${fmtDist(d)}` },
      still: { ok: still, t: still ? 'Стоите на месте' : (speedKmh === null ? 'Определяю скорость…' : `Скорость ${Math.round(speedKmh)} км/ч — остановитесь`) },
      gps: { ok: gps, t: gps ? `GPS ±${Math.round(p.acc)} м — хороший` : (fresh ? `GPS слабый ±${Math.round(p.acc)} м` : 'GPS не обновляется') }
    };
  }
  function refreshPrepare() {
    if (state !== 'prepare' || !$('lcReady')) return;
    const c = checks();
    [['lcLine', c.line], ['lcStill', c.still], ['lcGps', c.gps]].forEach(([id, r]) => {
      $(id).innerHTML = `<i class="${r.ok ? '' : 'no'}">${r.ok ? '✓' : '✕'}</i><span>${esc(r.t)}</span>`;
    });
    $('lcReady').disabled = !c.ok;
  }

  // ---------- Выбор трассы и подготовка ----------
  function choose(id, fit) {
    const pr = STR.run.getPrepared().find(x => x.id === String(id));
    if (!pr) return;
    if (STR.run.isActive()) { U.setStatus('Сначала завершите текущий заезд.'); return; }
    if (STR.gps.isRecording()) { U.setStatus('Сначала остановите запись трассы.'); return; }
    if (STR.run.isDone()) STR.run.cancel();            // закрываем окно прошлого результата
    route = pr; state = 'prepare'; recent = []; P0 = null;
    hideCard();
    STR.map.showRoute(pr.lines, !!fit);
    if (STR.gps.holdScreen) STR.gps.holdScreen();      // экран не гаснет
    STR.gps.startWatching();
    renderPrepare();
    clearInterval(prepTimer); prepTimer = setInterval(refreshPrepare, 1000);
  }

  function leave() {                                   // выход из подготовки / отсчёта
    clearInterval(prepTimer); prepTimer = null;
    if (seq) { seq.cancel(); seq = null; }
    clearTimeout(closeTimer);
    $('launchOverlay').classList.remove('open', 'go', 'bad');
    hideCard();
    state = 'idle'; route = null;
    if (STR.run && !STR.run.isActive()) { STR.map.clearRoute(); if (STR.gps.releaseScreen) STR.gps.releaseScreen(); }
  }

  // ---------- Отсчёт ----------
  function runSeq(style, onGo) {
    const tl = TL[style], body = $('loBody'), t0 = Date.now(), timers = [];
    let dead = false;
    tl.build(body);
    $('launchOverlay').classList.remove('go', 'bad'); $('launchOverlay').classList.add('open');
    tl.events.forEach(e => timers.push(setTimeout(() => {
      if (dead) return;
      tl.show(body, e.k);
      if (!e.quiet) feedback(!!e.go);
      if (e.go) onGo(Date.now() - (t0 + e.at), t0 + e.at);
    }, e.at)));
    return { cancel() { dead = true; timers.forEach(clearTimeout); } };
  }

  // Отсчёт к заранее заданному моменту «зелёный» (местное время, мс): так огни у всех участников заезда с другом
  // загораются одновременно, даже если стили светофора разные: у каждого стиля последний кадр и есть «зелёный».
  function runSeqAt(style, goLocal, onGo) {
    const tl = TL[style], body = $('loBody'), timers = [];
    const goEv = tl.events.find(e => e.go), t0 = goLocal - goEv.at;
    let dead = false;
    tl.build(body);
    $('launchOverlay').classList.remove('go', 'bad'); $('launchOverlay').classList.add('open');
    tl.events.forEach(e => {
      const at = t0 + e.at;
      timers.push(setTimeout(() => {
        if (dead) return;
        tl.show(body, e.k);
        if (!e.quiet && at >= Date.now() - 80) feedback(!!e.go);   // опоздавшие кадры показываем без звука
        if (e.go) onGo(Date.now() - at);
      }, Math.max(0, at - Date.now())));
    });
    return { cancel() { dead = true; timers.forEach(clearTimeout); } };
  }

  function showGoFlash() {
    const o = $('launchOverlay');
    o.classList.add('go');
    $('loBody').innerHTML = '<div class="lo-go">ПОЕХАЛИ!</div>';
    clearTimeout(closeTimer);
    closeTimer = setTimeout(() => { o.classList.remove('open', 'go'); }, 1100);
  }

  function ready() {
    if (state !== 'prepare' || !checks().ok) return;
    audioInit();
    const pts = recent.slice(-3);
    const src = pts.length ? pts : [last];
    P0 = { lat: src.reduce((a, p) => a + p.lat, 0) / src.length, lon: src.reduce((a, p) => a + p.lon, 0) / src.length };
    clearInterval(prepTimer); prepTimer = null;
    hideCard();
    state = 'countdown';
    if (STR.hud) STR.hud.auto();                       // проекция включается сама (если так настроено)
    $('loBtns').innerHTML = '<button class="alt" data-act="abort">Отмена</button>';
    seq = runSeq(cfg.style, (late, goAt) => {
      seq = null;
      if (late > 400) { fail('Отсчёт сбился (приложение тормозит). Повторите.'); return; }
      const ok = STR.run.startStanding(route.id, goAt);   // секундомер идёт от сигнала «зелёный»
      state = 'idle'; route = null;
      if (!ok) U.setStatus('Не удалось запустить заезд. Проверьте GPS и повторите.');
      showGoFlash();
    });
  }

  function fail(text) {                                // сбой отсчёта: возвращаемся к подготовке
    if (rideCb) { const cb = rideCb; rideEnd(); cb.onCancel(text); return; }
    if (seq) { seq.cancel(); seq = null; }
    $('launchOverlay').classList.remove('open', 'go', 'bad');
    U.setStatus(text);
    if (route) { state = 'prepare'; renderPrepare(); clearInterval(prepTimer); prepTimer = setInterval(refreshPrepare, 1000); }
    else leave();
  }

  function falseStart() {
    if (seq) { seq.cancel(); seq = null; }
    state = 'false';
    if (rideCb) {                                      // заезд с другом: отсчёт срывается у всех (сообщает ride.js)
      try { if (cfg.haptic) STR.tg.HapticFeedback.notificationOccurred('error'); } catch (e) {}
      const o = $('launchOverlay'); o.classList.remove('go'); o.classList.add('open', 'bad');
      $('loBody').innerHTML = '<div class="lo-bad">Фальстарт</div>';
      $('loBtns').innerHTML = '<button class="alt" data-act="rideClose">Закрыть</button>';
      const cb = rideCb; rideCb = null; cb.onFalse();
      return;
    }
    try { if (cfg.haptic) STR.tg.HapticFeedback.notificationOccurred('error'); } catch (e) {}
    const o = $('launchOverlay'); o.classList.remove('go'); o.classList.add('open', 'bad');
    $('loBody').innerHTML = `<div class="lo-bad">Фальстарт</div><div class="lo-sub">Вы тронулись до зелёного.<br>Вернитесь на линию и повторите.</div>`;
    $('loBtns').innerHTML = '<button data-act="retry">Повторить</button><button class="alt" data-act="abort2">Отмена</button>';
  }

  // Пробный запуск отсчёта из настроек (без заезда)
  function demo(style) {
    if (busy() || STR.run.isActive()) return;
    audioInit();
    state = 'demo';
    $('loBtns').innerHTML = '<button class="alt" data-act="demoStop">Закрыть</button>';
    seq = runSeq(style || cfg.style, () => {
      seq = null; showGoFlash();
      clearTimeout(closeTimer); closeTimer = setTimeout(() => { $('launchOverlay').classList.remove('open', 'go'); state = 'idle'; }, 1400);
    });
  }
  // Кадр для превью в настройках
  function drawPreview(el, style) { const tl = TL[style]; tl.build(el); tl.show(el, tl.previewK); const c = el.querySelector('.lo-cap'); if (c) c.textContent = ''; }

  // ---------- Заезд с другом (js/ride.js) ----------
  // Общий светофор: ride.js присылает момент «зелёный» (местное время), здесь только отсчёт, фальстарт и запуск секундомера.
  function rideEnd() {
    if (seq) { seq.cancel(); seq = null; }
    clearTimeout(closeTimer);
    const o = $('launchOverlay'); o.classList.remove('open', 'go', 'bad', 'nocap');
    state = 'idle'; route = null; rideCb = null;
  }
  function rideCountdown(pr, goLocal, cb) {
    if (state !== 'idle') return false;
    const pts = recent.slice(-3), src = pts.length ? pts : (last ? [last] : []);
    if (!src.length) return false;
    audioInit();
    P0 = { lat: src.reduce((a, p) => a + p.lat, 0) / src.length, lon: src.reduce((a, p) => a + p.lon, 0) / src.length };
    route = pr; rideCb = cb; state = 'countdown';
    if (STR.hud) STR.hud.auto();
    $('launchOverlay').classList.add('nocap');          // только огни, без подписей
    $('loBtns').innerHTML = '<button class="alt" data-act="rideAbort">Отмена</button>';
    seq = runSeqAt(cfg.style, goLocal, late => {
      seq = null;
      if (late > 400) { const c = rideCb; rideEnd(); if (c) c.onCancel('late'); return; }
      const ok = STR.run.startStanding(pr.id, goLocal);   // секундомер идёт от общего «зелёного»
      const c = rideCb;
      state = 'idle'; route = null; rideCb = null;
      $('launchOverlay').classList.remove('nocap');
      if (!ok) U.setStatus('Не удалось запустить заезд. Проверьте GPS.');
      showGoFlash();
      if (c) c.onGo(ok);
    });
    return true;
  }
  // Уехали от линии старта или тронулись (нужно, чтобы снять готовность; слабый GPS сам по себе готовность не снимает)
  function rideMoved(pr) {
    if (!last) return false;
    return distToStart(pr, last) > C.LAUNCH_ONLINE_M + 15 || (speedKmh !== null && speedKmh > 8);
  }
  // Первое, что не так для готовности (или null, если всё хорошо)
  function rideCheck(pr) {
    const c = checks(pr);
    if (c.ok) return null;
    return !c.line.ok ? c.line.t : (!c.still.ok ? c.still.t : c.gps.t);
  }

  // ---------- Поток GPS-точек (из gps.js) ----------
  function onFix(p) {
    last = p;
    speedKmh = calcSpeed(p);
    pillTick(p);
    if (p.acc <= 30) { recent.push(p); if (recent.length > 4) recent.shift(); }

    if (state === 'prepare') { refreshPrepare(); return; }
    if (state === 'countdown') {
      if (P0 && p.acc <= 25 && U.haversine(P0, p) > C.LAUNCH_FALSE_START_M) falseStart();
      return;
    }
    if (state !== 'idle') return;

    // «С хода» выбрано: следим, чтобы не висело вечно
    if (rollId !== null) {
      const pr = STR.run.getPrepared().find(x => x.id === rollId);
      if (STR.run.isActive() || !pr) { rollId = null; hideCard(); }
      else if (distToStart(pr, p) > 250) stopRolling(true);
      return;
    }

    // Окно «С хода / С места» за ~100 м до старта
    const prepared = STR.run.getPrepared();
    for (const id in dismissed) {                       // после «Не сейчас» молчим, пока не отъедете от старта
      const pr = prepared.find(x => x.id === id);
      if (!pr || distToStart(pr, p) > 150) delete dismissed[id];
    }
    const blocked = !cfg.suggest || STR.run.isActive() || STR.run.isDone() || STR.gps.isRecording() || (STR.builder && STR.builder.isActive()) || (STR.ride && STR.ride.active());
    const slow = speedKmh !== null && speedKmh < C.LAUNCH_SUGGEST_KMH;
    const near = blocked || p.acc > 30 ? [] : nearList(p, C.LAUNCH_SUGGEST_M);
    const list = near.filter(x => {
      if (dismissed[x.pr.id]) return false;
      const prevD = lastD[x.pr.id], coming = prevD !== undefined && x.d < prevD - 0.5;
      if (STR.run.armed() === x.pr.id && !slow) return false;   // уже выбрана для заезда с хода: просто проезжайте
      return coming || slow;
    });
    const prevDs = Object.assign({}, lastD);
    prepared.forEach(pr => { lastD[pr.id] = distToStart(pr, p); });
    if (list.length) {
      const stillSlow = speedKmh !== null && speedKmh < C.LAUNCH_SUGGEST_KMH;
      if (dwellSince === null) dwellSince = p.t;
      const moving = !stillSlow;                         // едете к старту — показываем сразу, стоите — через 2 с
      if ((moving || p.t - dwellSince >= 2000) && !(suggestId && card().classList.contains('open') && suggestId === list[0].pr.id)) showSuggest(list);
      else if (suggestId && $('lcDist')) { const x = list.find(y => y.pr.id === suggestId); if (x) $('lcDist').textContent = fmtDist(x.d); }
    } else {
      dwellSince = null;
      if (suggestId) {                                  // карточку убираем, когда отъехали, проехали мимо или она больше не нужна
        const x = near.find(y => y.pr.id === suggestId);
        const receding = x && prevDs[suggestId] !== undefined && x.d > prevDs[suggestId] + 1 && !slow;   // проехали мимо и удаляетесь
        if (receding) dismissed[suggestId] = 1;
        if (blocked || !x || receding) hideCard();
      }
    }
  }

  // ---------- Кнопки ----------
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('[data-act]');
    if (!b) return;
    const act = b.dataset.act;
    if (act === 'start') choose(suggestId);
    else if (act === 'roll') { const pr = STR.run.getPrepared().find(x => x.id === suggestId); if (pr) { if (STR.gps.isRecording()) return; STR.run.arm(pr.id); STR.map.showRoute(pr.lines, false); showRolling(pr); } }
    else if (act === 'unroll') stopRolling(true);
    else if (act === 'unwait') cancelWait();
    else if (act === 'later') { if (suggestId) dismissed[suggestId] = 1; hideCard(); }
    else if (act === 'more') { STR.routes && STR.routes.open(); }
    else if (act === 'ready') ready();
    else if (act === 'cancel') leave();
    else if (act === 'abort') fail('Отсчёт отменён.');
    else if (act === 'rideAbort') { const c = rideCb; rideEnd(); if (c) c.onCancel('cancel'); }
    else if (act === 'rideClose') rideEnd();
    else if (act === 'retry') { $('launchOverlay').classList.remove('open', 'bad'); state = 'prepare'; renderPrepare(); clearInterval(prepTimer); prepTimer = setInterval(refreshPrepare, 1000); }
    else if (act === 'abort2') leave();
    else if (act === 'demoStop') { if (seq) { seq.cancel(); seq = null; } clearTimeout(closeTimer); $('launchOverlay').classList.remove('open', 'go'); state = 'idle'; }
  });

  // Свернули приложение во время отсчёта — отсчёт сбивается
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) return;
    if (state === 'countdown') fail('Отсчёт прерван: приложение было свернуто.');
    else if (state === 'demo') { if (seq) { seq.cancel(); seq = null; } $('launchOverlay').classList.remove('open', 'go'); state = 'idle'; }
  });

  return {
    onFix, busy, choose, demo, rideCountdown, rideCancel: rideEnd, rideCheck, rideMoved, drawPreview, pill: () => pillTick(last),
    styles: STYLES, hints: Object.fromEntries(Object.keys(TL).map(k => [k, TL[k].hint])),
    cfg: () => Object.assign({}, cfg),
    set(k, v) { cfg[k] = v; save(); if (k === 'suggest' && !v) hideCard(); },
    lastFix: () => last
  };
})();
