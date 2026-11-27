// ============================================================
// profile.js — окно «Профиль» (v48, вариант А): аватар по центру, ник, номер (ID), статус, плашка цифр,
// «Мой гараж» (пока пустой) и личная статистика.
// Данные: STR.api (профиль с сервера + история заездов на этом телефоне).
// ============================================================
STR.profile = (function () {
  const U = STR.u, $ = U.$;
  const isOpen = () => $('profileOverlay').classList.contains('open');
  const el = (cls, text, tag) => { const e = document.createElement(tag || 'div'); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };

  let viewing = null;   // null — ваш профиль; иначе { num, nick, data } — профиль другого игрока

  // BackButton: если профиль открыт поверх окна «Рекорды», «Назад» закрывает только профиль
  function hookBack() {
    try { STR.tg.BackButton.offClick(STR.track.back); } catch (e) {}
    try { STR.tg.BackButton.show(); STR.tg.BackButton.onClick(close); } catch (e) {}
  }

  function open() {
    viewing = null;
    render();
    $('profileOverlay').classList.add('open');
    hookBack();
    // подтягиваем профиль и таблицы с сервера, затем перерисовываем
    Promise.all([STR.api.loadMe(), STR.api.loadBoard()]).then(() => { if (isOpen() && !viewing && !editing && !editingNick) render(); });
  }

  // Профиль другого игрока (открывается по нику в «Рекордах»)
  function openOther(num, nick) {
    viewing = { num, nick, data: null, loaded: false };
    editing = false;
    render();
    $('profileOverlay').classList.add('open');
    hookBack();
    const mine = viewing;
    Promise.all([STR.api.loadPlayer(num), STR.api.loadBoard()]).then(([data]) => {
      if (viewing !== mine || !isOpen()) return;
      mine.data = data; mine.loaded = true;
      render();
    });
  }

  function close() {
    $('profileOverlay').classList.remove('open');
    viewing = null;
    try { STR.tg.BackButton.offClick(close); } catch (e) {}
    // вернулись в «Рекорды»: «Назад» снова управляет им
    if (STR.track && STR.track.isOpen()) { try { STR.tg.BackButton.onClick(STR.track.back); } catch (e) {} }
    else { try { STR.tg.BackButton.hide(); } catch (e) {} }
  }

  let editing = false;       // редактируется статус
  let editingNick = false;   // редактируется ник
  let nickError = '';

  // ----- Мелкие кирпичики оформления (вариант А: по центру, плашка цифр, плоские списки) -----
  const PEN = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
  const html = (cls, h, tag) => { const e = el(cls, undefined, tag); e.innerHTML = h; return e; };

  // Аватар: фото или первая буква ника; у своего профиля — значок карандаша (нажатие: выбрать фото)
  function avatar(nick, url, editable) {
    const ava = el('pf-ava');
    const fallback = () => { ava.textContent = (nick || '?')[0].toUpperCase(); };
    if (url) {
      const img = document.createElement('img');
      img.src = url; img.alt = '';
      img.onerror = () => { img.remove(); fallback(); };
      ava.appendChild(img);
    } else fallback();
    const wrap = el('pf-ava-wrap');
    wrap.appendChild(ava);
    if (editable) {
      wrap.appendChild(html('pf-ava-ed', PEN.replace('width="16" height="16"', 'width="15" height="15"')));
      wrap.onclick = () => { if (nick) openAvatarSheet(); else U.setStatus('Сначала задайте ник.'); };
    } else wrap.style.cursor = 'default';
    return wrap;
  }
  // Плашка из трёх цифр: [[значение, подпись, золотым?], …]
  function strip(items) {
    const s = el('pf-tiles');
    items.forEach(([n, label, gold]) => {
      const t = el('pf-tile');
      t.appendChild(el(gold ? 'gold' : '', String(n), 'b'));
      t.appendChild(el('', label, 'span'));
      s.appendChild(t);
    });
    return s;
  }
  const sec = text => el('pf-sec', text);
  // Плоский список: [{ label, sub, value, unit, note, gold, soon }]
  function rows(list) {
    const box = el('pf-list');
    list.forEach(x => {
      const r = el('pf-row');
      const l = el('', undefined, 'span'); l.appendChild(document.createTextNode(x.label));
      if (x.sub) l.appendChild(el('sub', x.sub, 'small'));
      r.appendChild(l);
      if (x.soon) r.appendChild(el('pf-soon', x.soon, 'span'));
      else {
        const b = el('', x.value, 'b');
        if (x.unit) b.appendChild(el('', ' ' + x.unit, 'small'));
        if (x.note) b.appendChild(el(x.gold ? 'gold' : '', '  ' + x.note, 'small'));
        r.appendChild(b);
      }
      box.appendChild(r);
    });
    return box;
  }
  function shareBtn(num, nick) {
    const sb = el('pf-share', 'Поделиться профилем', 'button');
    sb.onclick = () => STR.share.shareProfile(num, nick);
    return sb;
  }

  function render() {
    if (viewing) return renderOther();
    const box = $('profileBody'); box.textContent = '';
    const me = STR.api.getMe();
    const nick = me && me.nick;

    // ----- Шапка: аватар, ник, ID, статус -----
    const top = el('pf-top');
    top.appendChild(avatar(nick, me && me.avatar_url, true));
    const info = el('pf-info');
    info.appendChild(nickRow(nick));
    info.appendChild(el('pf-id', me && me.num ? 'ID ' + me.num : (nick ? 'ID —' : 'Профиль не загружен')));
    info.appendChild(bioRow());
    if (!nick && STR.api.getMeError()) info.appendChild(el('pf-id', 'Причина: ' + STR.api.getMeError()));
    top.appendChild(info);
    box.appendChild(top);

    // ----- Плашка из трёх цифр -----
    const st = STR.api.getStats();
    box.appendChild(strip([[st.runs, 'Заездов'], [st.records, 'Рекордов'], [STR.api.getFirstPlaces(), 'Первых мест', true]]));
    if (me && me.num) box.appendChild(shareBtn(me.num, nick));   // ссылка на свой профиль в чат

    // ----- Личная статистика -----
    box.appendChild(sec('Статистика'));
    const has = st.runs > 0;
    box.appendChild(rows([
      { label: 'Средняя скорость', value: has ? String(Math.round(st.avgKmh)) : '—', unit: has ? 'км/ч' : '' },
      { label: 'Максимальная скорость', value: has ? String(Math.round(st.maxKmh)) : '—', unit: has ? 'км/ч' : '' },
      { label: 'Лучшая средняя на трассе', value: has ? String(Math.round(st.bestAvg)) : '—', unit: has ? 'км/ч' : '' },
      { label: 'Общий пробег в заездах', value: st.km.toFixed(1), unit: 'км' }
    ]));

    // ----- Мой гараж (пока пусто) -----
    box.appendChild(sec('Гараж'));
    box.appendChild(rows([{ label: 'Автомобили', soon: 'Скоро' }]));
  }

  // ----- Чужой профиль: только публичное (ник, номер, аватар, статус и результаты в таблицах) -----
  function renderOther() {
    const box = $('profileBody'); box.textContent = '';
    const v = viewing, d = v.data;
    const nick = (d && d.nick) || v.nick || 'Игрок';

    const top = el('pf-top');
    top.appendChild(avatar(nick, d && d.avatar_url, false));
    const info = el('pf-info');
    info.appendChild(el('pf-nick', nick));
    info.appendChild(el('pf-id', d && d.num ? 'ID ' + d.num : (v.loaded ? 'ID —' : 'Загружаю…')));
    const bio = el('pf-bio');
    if (d && d.bio) bio.appendChild(el('', d.bio, 'span'));
    info.appendChild(bio);
    top.appendChild(info);
    box.appendChild(top);

    const results = STR.api.getPlayerResults(v.num);
    const firsts = results.filter(r => r.rank === 1).length;
    box.appendChild(strip([[results.length, 'Рекордов'], [firsts, 'Первых мест', true], [STR.api.countRoutesBy(nick), 'Своих трасс']]));
    if (v.num) box.appendChild(shareBtn(v.num, nick));

    // Результаты на трассах
    box.appendChild(sec('Результаты на трассах'));
    if (!results.length) box.appendChild(rows([{ label: v.loaded ? 'Пока нет рекордов' : 'Загружаю…', soon: ' ' }]));
    else box.appendChild(rows(results.map(r => ({
      label: r.routeName, sub: r.mode === 'stand' ? 'с места' : 'с хода',
      value: U.fmtPrecise(r.time), note: `#${r.rank} из ${r.total}`, gold: r.rank === 1
    }))));

    box.appendChild(sec('Гараж'));
    box.appendChild(rows([{ label: 'Автомобили', soon: 'Скоро' }]));
  }

  // ----- Ник: показ и правка на месте -----
  const NICK_RE = /^[A-Za-z0-9А-Яа-яЁё_.\-]{3,16}$/;
  const NICK_ERR = {
    format: 'Ник: 3–16 символов, буквы, цифры, «_», «.» или «-», без пробелов.',
    reserved: 'Этот ник зарезервирован, придумайте другой.',
    taken: 'Этот ник уже занят 😕 Придумайте другой.',
    offline: 'Менять ник можно только внутри Telegram и при подключённом сервере.',
    auth: 'Не удалось подтвердить Telegram. Закройте и откройте приложение заново.',
    network: 'Нет связи с сервером. Попробуйте позже.'
  };
  function nickRow(nick) {
    const wrap = el('pf-nickrow-w');
    const row = el('pf-nickrow');
    if (editingNick) {
      const input = document.createElement('input');
      input.maxLength = 16; input.value = nick || ''; input.placeholder = 'Новый ник';
      input.autocapitalize = 'off'; input.spellcheck = false;
      const ok = el('ok', '✓', 'button'), no = el('', '✕', 'button');
      let busy = false;
      const done = async save => {
        if (busy) return;
        const v = input.value.trim();
        if (!save || v === (nick || '')) { editingNick = false; nickError = ''; return isOpen() && render(); }
        if (!NICK_RE.test(v)) { nickError = NICK_ERR.format; return render(); }
        busy = true; ok.textContent = '…';
        const r = await STR.api.setNick(v);
        busy = false;
        if (r && r.ok) { editingNick = false; nickError = ''; U.setStatus('Ник изменён: ' + v); }
        else nickError = NICK_ERR[r && r.error] || 'Не удалось сменить ник. Попробуйте позже.';
        if (isOpen()) render();
      };
      ok.onclick = () => done(true); no.onclick = () => done(false);
      input.onkeydown = e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
      row.append(input, ok, no);
      setTimeout(() => input.focus(), 0);
    } else {
      row.appendChild(el('pf-nick', nick || 'Без ника'));
      const pen = html('', PEN, 'button'); pen.title = 'Изменить ник';
      pen.onclick = () => { editingNick = true; nickError = ''; render(); };
      row.appendChild(pen);
    }
    wrap.appendChild(row);
    if (nickError) wrap.appendChild(el('pf-err', nickError));
    return wrap;
  }

  // ----- Аватар: выбор фото (сжимаем до 320×320 JPEG прямо на телефоне) -----
  const avSheet = () => $('avSheet');
  function openAvatarSheet() { avSheet().classList.add('open'); }
  function closeAvatarSheet() { avSheet().classList.remove('open'); }
  async function toJpeg(file) {
    let bmp;
    try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); }
    catch (e) {
      bmp = await new Promise((res, rej) => { const i = new Image(), u = URL.createObjectURL(file); i.onload = () => res(i); i.onerror = rej; i.src = u; });
    }
    const w = bmp.width || bmp.naturalWidth, h = bmp.height || bmp.naturalHeight, side = Math.min(w, h), S = 320;
    const c = document.createElement('canvas'); c.width = c.height = S;
    c.getContext('2d').drawImage(bmp, (w - side) / 2, (h - side) / 2, side, side, 0, 0, S, S);   // квадрат по центру
    return c.toDataURL('image/jpeg', 0.85).split(',')[1];
  }
  const AV_ERR = { offline: 'Менять аватар можно только внутри Telegram и при подключённом сервере.', nick: 'Сначала задайте ник.', size: 'Фото слишком большое.', image: 'Не получилось обработать фото.', network: 'Нет связи с сервером.' };
  async function applyAvatar(b64) {
    U.setStatus(b64 ? 'Загружаю аватар…' : 'Убираю аватар…');
    const r = await STR.api.setAvatar(b64);
    U.setStatus(r && r.ok ? (b64 ? 'Аватар обновлён ✅' : 'Аватар убран') : (AV_ERR[r && r.error] || 'Не получилось сохранить аватар, попробуйте позже.'));
    if (isOpen() && !viewing) render();
  }
  $('avPick').addEventListener('click', () => { closeAvatarSheet(); $('avFile').value = ''; $('avFile').click(); });
  $('avRemove').addEventListener('click', () => { closeAvatarSheet(); applyAvatar(null); });
  $('avCancel').addEventListener('click', closeAvatarSheet);
  avSheet().addEventListener('click', e => { if (e.target === avSheet()) closeAvatarSheet(); });
  $('avFile').addEventListener('change', async e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    try { await applyAvatar(await toJpeg(f)); } catch (err) { U.setStatus(AV_ERR.image); }
  });

  // Строка статуса с карандашом (редактирование на месте)
  function bioRow() {
    const wrap = el('pf-bio');
    const text = STR.api.getBio();
    if (editing) {
      const input = document.createElement('input');
      input.maxLength = 60; input.value = text; input.placeholder = 'Ваш статус';
      const ok = el('', '✓', 'button');
      const done = async save => {
        if (!editing) return;
        editing = false;
        if (save) await STR.api.saveBio(input.value);
        if (isOpen()) render();
      };
      ok.onclick = () => done(true);
      input.onkeydown = e => { if (e.key === 'Enter') done(true); if (e.key === 'Escape') done(false); };
      wrap.append(input, ok);
      setTimeout(() => input.focus(), 0);
    } else {
      wrap.appendChild(el(text ? '' : 'none', text || 'Добавьте статус', 'span'));
      const pen = html('', PEN, 'button'); pen.title = 'Изменить статус';
      pen.onclick = () => { editing = true; render(); };
      wrap.appendChild(pen);
    }
    return wrap;
  }

  return { open, openOther, close };
})();
