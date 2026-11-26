// ============================================================
// ride.js — заезд с друзьями (до 4 человек): комната, готовность, общий светофор, итоги.
//
// Как это работает:
//  1. «Пригласить» в карточке трассы создаёт комнату на сервере (таблицы rides / ride_members, действия ride_* в server/api.ts)
//     и открывает выбор чата Telegram со ссылкой t.me/<бот>?start=d_<код>. Бот отвечает кнопкой «Открыть», приложение
//     читает параметр d_<код> (share.js → handleStart) и вызывает join().
//  2. Каждый встаёт на линию старта и жмёт «Я готов» (те же проверки, что у старта с места: на линии, стоим, GPS ±20 м).
//  3. Когда готовы все, сервер назначает ОДИН момент «зелёный» (серверное время). Приложение переводит его в местное время
//     по сдвигу часов (ride_time, берём замер с самым быстрым ответом) и просит launch.js отсчитать к этому моменту.
//     У разных стилей светофора последний кадр и есть «зелёный», поэтому огни у всех загораются одновременно.
//  4. Заезд у каждого свой (run.js, по своему GPS). Результат уходит на сервер, итоговая таблица обновляется у всех.
//  Фальстарт или «Отмена» во время отсчёта срывают его у всех: все возвращаются к «Я готов».
// ============================================================
STR.ride = (function () {
  const U = STR.u, $ = U.$, tg = STR.tg, A = STR.api;
  const POLL_MS = 1000;
  const SYNC_EVERY_MS = 8000;

  let room = null;            // последний снимок комнаты с сервера
  let pr = null;              // подготовленная трасса (из run.js)
  let phase = 'none';         // none | room | race | results
  let timer = null, polling = false, readyBusy = false;
  let counting = false, cdAttempt = 0, doneAttempt = 0;   // идёт ли наш отсчёт, его номер, последний обработанный
  let awaiting = false;       // ждём конец своего заезда
  let myRound = 0, shareMeta = null, footKind = '';
  let off = 0, bestRtt = Infinity, lastSync = 0;          // сдвиг часов: серверное время минус местное

  const enc = encodeURIComponent;
  const ERR = {
    ride: 'Заезд не найден или уже закрыт.', expired: 'Приглашение устарело.', full: 'В заезде уже 4 человека.',
    busy: 'Заезд уже начался.', nick: 'Сначала задайте ник в боте.', route: 'Эта трасса недоступна.',
    offline: 'Заезд с другом работает только в Telegram.', network: 'Нет связи с сервером.'
  };
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
  const mine = () => (room && room.members.find(m => m.mine)) || null;
  const msg = t => U.setStatus(t);

  // ---------- Сервер и часы ----------
  async function srv(action, extra) {
    const r = await A.callServer(Object.assign({ action }, extra));
    return r || { error: 'network' };
  }
  const call = (action, extra) => srv(action, Object.assign({ code: room && room.code }, extra));

  // Сдвиг часов: из нескольких замеров берём тот, где ответ пришёл быстрее всего (там ошибка меньше)
  async function syncOnce() {
    lastSync = Date.now();
    const t0 = Date.now(), r = await A.callServer({ action: 'ride_time' }), t1 = Date.now();
    if (!r || !r.ok || !r.now) return;
    const rtt = t1 - t0;
    bestRtt = bestRtt * 1.1 + 2;                       // старый замер понемногу «устаревает»
    if (rtt <= bestRtt) { bestRtt = rtt; off = r.now - (t0 + t1) / 2; }
  }
  async function syncBurst() { for (let i = 0; i < 4 && room; i++) await syncOnce(); }

  // ---------- Вход и выход ----------
  function guard() {
    if (!A.serverOn() || !(tg && tg.initData)) { msg(ERR.offline); return false; }
    if (STR.run.isActive()) { msg('Сначала завершите текущий заезд.'); return false; }
    if (STR.gps.isRecording()) { msg('Сначала остановите запись трассы.'); return false; }
    if (STR.launch.busy()) { msg('Сначала закончите подготовку старта.'); return false; }
    return true;
  }
  const findRoute = id => STR.run.getPrepared().find(x => x.id === String(id));

  async function create(route) {
    if (!guard()) return;
    const p = findRoute(route.id);
    if (!p) { msg(ERR.route); return; }
    if (phase !== 'none') closeRoom(true);
    const s = await srv('ride_create', { routeId: String(route.id) });
    if (!s.ok) { msg(ERR[s.error] || 'Не удалось создать заезд.'); return; }
    enter(s, p);
    invite();
  }

  async function join(code) {
    if (!guard()) return;
    if (phase !== 'none') closeRoom(true);
    const s = await srv('ride_join', { code });
    if (!s.ok) { msg(ERR[s.error] || 'Не удалось войти в заезд.'); return; }
    const p = findRoute(s.routeId);
    if (!p) { srv('ride_leave', { code }); msg(ERR.route); return; }
    enter(s, p);
  }

  function enter(s, p) {
    room = s; pr = p; phase = 'room'; myRound = s.round; awaiting = false; counting = false; doneAttempt = s.attempt; footKind = '';
    if (STR.run.isDone()) STR.run.cancel();
    STR.map.showRoute(pr.lines, true);
    if (STR.gps.holdScreen) STR.gps.holdScreen();
    STR.gps.startWatching();
    showOverlay();
    clearInterval(timer); timer = setInterval(tick, POLL_MS);
    syncBurst();
  }

  function closeRoom(leave) {
    const code = room && room.code;
    clearInterval(timer); timer = null;
    if (counting) { STR.launch.rideCancel(); counting = false; }
    $('rideOverlay').classList.remove('open');
    try { tg.BackButton.offClick(back); tg.BackButton.hide(); } catch (e) {}
    phase = 'none'; room = null; awaiting = false; footKind = '';
    if (leave && code) srv('ride_leave', { code });
    if (!STR.run.isActive() && !STR.run.isDone()) {
      STR.map.clearRoute();
      if (STR.gps.releaseScreen) STR.gps.releaseScreen();
    }
  }
  function back() { if (phase === 'room') closeRoom(true); else if (phase === 'results') closeRoom(false); }

  function showOverlay() {
    $('rideOverlay').classList.add('open');
    try { tg.BackButton.show(); tg.BackButton.offClick(back); tg.BackButton.onClick(back); } catch (e) {}
    render();
  }

  // ---------- Приглашение ----------
  async function invite() {
    if (!room) return;
    const lk = await STR.share.inviteLink('d_' + room.code);
    if (!lk) { msg('Не знаю имя бота: впишите BOT_USERNAME в js/config.js.'); return; }
    const url = 'https://t.me/share/url?url=' + enc(lk) + '&text=' + enc('Заезд на «' + pr.name + '»');
    if (tg && tg.openTelegramLink) { try { tg.openTelegramLink(url); return; } catch (e) {} }
    try { await navigator.clipboard.writeText(lk); msg('Ссылка скопирована.'); } catch (e) { msg(lk); }
  }

  // ---------- Опрос сервера ----------
  async function tick() {
    if (!room || polling) return;
    if (phase === 'room' || phase === 'results') render();      // подсказка «не на старте» обновляется и без ответа сервера
    if (STR.run.isActive()) return;                              // во время заезда сеть не трогаем
    polling = true;
    try {
      if (!counting && Date.now() - lastSync > SYNC_EVERY_MS) syncOnce();
      const r = await call('ride_state');
      if (!room) return;
      if (r.error === 'member' || r.error === 'ride') { msg(ERR.ride); closeRoom(false); return; }
      if (r.ok) apply(r);
    } finally { polling = false; }
  }

  function apply(s) {
    if (!room || s.code !== room.code) return;
    room = s;
    if (s.round !== myRound) {                                   // «Ещё раз»: новый круг, всё заново
      myRound = s.round; awaiting = false; shareMeta = null;
      if (phase === 'results') {
        phase = 'room'; footKind = '';
        if (STR.run.isDone()) STR.run.cancel();
        STR.map.showRoute(pr.lines, true);
        if (STR.gps.holdScreen) STR.gps.holdScreen();
      }
    }
    if (counting) {
      if (s.status !== 'countdown' || s.attempt !== cdAttempt) stopCount(s);   // кто-то сорвал отсчёт
    } else if (phase === 'room' && s.status === 'countdown' && s.goAt && s.attempt !== doneAttempt) {
      beginCount(s);
    }
    render();
    const me = mine();
    if (phase === 'room' && room.status === 'open' && me && me.ready && STR.launch.rideMoved(pr)) setReady(false);   // отъехали от линии: готовность снимается
  }

  // ---------- Отсчёт ----------
  function beginCount(s) {
    doneAttempt = s.attempt;
    const goLocal = s.goAt - off;
    if (goLocal < Date.now() - 300) {                            // «зелёный» уже был, а мы не успели: в этот раз без нас
      sendResult(null); phase = 'results'; footKind = ''; showOverlay(); return;
    }
    if (goLocal < Date.now() + 500) { abortServer('cancel'); msg('Не успели к отсчёту, попробуйте ещё раз.'); return; }
    counting = true; cdAttempt = s.attempt; phase = 'race';
    $('rideOverlay').classList.remove('open');
    const ok = STR.launch.rideCountdown(pr, goLocal, {
      onGo(started) {
        counting = false;
        if (started) { awaiting = true; phase = 'race'; }
        else { sendResult(null); phase = 'results'; footKind = ''; showOverlay(); }
      },
      onFalse() { counting = false; phase = 'room'; footKind = ''; showOverlay(); abortServer('false'); },
      onCancel(reason) {
        counting = false; phase = 'room'; footKind = ''; showOverlay();
        if (reason === 'late') msg('Отсчёт сбился. Попробуйте ещё раз.');
        abortServer(/свернут/.test(String(reason)) ? 'hidden' : 'cancel');
      }
    });
    if (!ok) { counting = false; phase = 'room'; showOverlay(); abortServer('cancel'); }
  }

  function stopCount(s) {                                        // сервер сообщил: отсчёт сорван
    STR.launch.rideCancel();
    counting = false; phase = 'room'; footKind = '';
    showOverlay();
    const me = mine();
    if (s.abortBy && !(me && me.nick === s.abortBy)) msg((s.abortReason === 'false' ? 'Фальстарт: ' : 'Отсчёт отменён: ') + s.abortBy);
  }
  async function abortServer(reason) {
    const r = await call('ride_abort', { reason });
    if (r.ok) apply(r);
  }

  // ---------- Результат ----------
  async function sendResult(res) {
    const r = await call('ride_result', { time: res ? res.time : null, ok: !!(res && res.ok) });
    if (r.ok) apply(r);
  }
  // run.js: заезд закончился (res: { time, ok }) или прерван (null)
  function onRunEnd(res) {
    if (!room || !awaiting) return;
    awaiting = false;
    shareMeta = res && res.ok && STR.run.lastMeta ? STR.run.lastMeta() : null;
    sendResult(res);
    phase = 'results'; footKind = '';
    showOverlay();
  }

  async function setReady(v) {
    if (readyBusy || !room) return;
    readyBusy = true;
    try {
      if (v && STR.launch.rideCheck(pr)) return;
      const r = await call('ride_ready', { ready: v });
      if (r.ok) apply(r);
    } finally { readyBusy = false; }
  }
  async function again() {
    const r = await call('ride_again');
    if (r.warn === 'racing') { msg('Не все ещё финишировали.'); return; }
    if (r.ok) apply(r);
  }

  // ---------- Экран ----------
  function setFoot(kind) {
    if (footKind === kind) return;
    footKind = kind;
    const f = $('rdFoot'); f.textContent = '';
    if (kind === 'room') {
      const main = el('button', '', 'Я готов'); main.id = 'rdMain';
      main.onclick = () => { const me = mine(); setReady(!(me && me.ready)); };
      const lk = el('button', 'rd-link', 'Отправить ссылку'); lk.id = 'rdLink'; lk.onclick = invite;
      f.append(main, lk);
    } else {
      const row = el('div', 'rd-two');
      const sh = el('button', 'alt', 'Поделиться'); sh.id = 'rdShare';
      sh.onclick = () => { if (shareMeta && STR.share) STR.share.open(shareMeta); };
      const ag = el('button', '', 'Ещё раз'); ag.id = 'rdAgain'; ag.onclick = again;
      row.append(sh, ag); f.append(row);
    }
  }

  function render() {
    if (!room || !pr || !$('rideOverlay').classList.contains('open')) return;
    $('rdTitle').textContent = pr.name;
    if (phase === 'results') renderResults(); else renderRoom();
  }

  function renderRoom() {
    setFoot('room');
    const list = $('rdList'); list.textContent = '';
    room.members.forEach(m => {
      const row = el('div', 'rd-row' + (m.mine ? ' me' : ''));
      row.append(el('b', '', m.nick), el('span', 'rd-st' + (m.ready ? ' on' : ''), m.ready ? 'готов' : 'не готов'));
      list.append(row);
    });
    for (let i = room.members.length; i < 4; i++) { const row = el('div', 'rd-row empty'); row.append(el('span', '', 'свободно'), el('span')); list.append(row); }
    const me = mine(), why = me && !me.ready ? STR.launch.rideCheck(pr) : null;
    $('rdWarn').textContent = why || '';
    const main = $('rdMain');
    main.textContent = me && me.ready ? 'Отменить' : 'Я готов';
    main.classList.toggle('alt', !!(me && me.ready));
    main.disabled = !(me && me.ready) && !!why;
    $('rdLink').style.display = room.members.length < 4 ? '' : 'none';
  }

  function renderResults() {
    setFoot('results');
    $('rdWarn').textContent = '';
    const grp = m => (m.done && m.time !== null && m.ok) ? 0 : (m.done && m.time !== null) ? 1 : !m.done ? 2 : 3;
    const rows = room.members.slice().sort((a, b) => grp(a) - grp(b) || (grp(a) < 2 ? a.time - b.time : 0));
    const lead = rows.length && grp(rows[0]) === 0 ? rows[0].time : null;
    const list = $('rdList'); list.textContent = '';
    let place = 0;
    rows.forEach(m => {
      const g = grp(m), row = el('div', 'rd-row' + (m.mine ? ' me' : '')), left = el('span');
      left.append(el('span', 'rd-n', g === 0 ? String(++place) : ''), el('b', '', m.nick));
      const right = el('span');
      if (g <= 1) {
        right.append(el('span', 'rd-t' + (g ? ' dim' : ''), U.fmtPrecise(m.time)));
        if (g === 0 && lead !== null && m.time !== lead) right.append(el('span', 'rd-gap', '+' + (m.time - lead).toFixed(2)));
        if (g === 1) right.append(el('span', 'rd-st', ' не засчитан'));
      } else right.append(el('span', 'rd-st', g === 2 ? 'в пути' : 'не финишировал'));
      row.append(left, right); list.append(row);
    });
    $('rdShare').disabled = !shareMeta;
  }

  $('rdBack').addEventListener('click', back);

  return { create, join, active: () => phase !== 'none', onRunEnd };
})();
