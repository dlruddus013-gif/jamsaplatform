/* 잠사 키오스크 k80: 오늘 입장(POS) 상세에 '시즌권 등록 상태'와 등록 사진 표시 — 등록일·사용자·사진 등록·유효기간·상태 */
(function () {
  const SBU = 'https://ewxquecxsxsfhyzfaaci.supabase.co', PKY = 'sb_publishable_G2wWHOhRazQUn2nkNr7ZWg_xasgzW_O';
  const E = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const INFO = {}; let busy = false, lastAsk = '';
  const fmt = (t) => t ? new Date(t).toLocaleString('ko-KR', { timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '-';
  const st = document.createElement('style');
  st.textContent = '.k80{grid-column:1/-1;background:#f4ecfb;border:1px solid #dcc8f0;border-radius:12px;padding:8px 12px;display:flex;flex-wrap:wrap;gap:4px 18px;align-items:center}.k80 b.t{color:#7a3cb0}.k80 span.ok,.k80 span.no{background:none;padding:0;border:0;display:inline;font-weight:800}.k80 span.ok{color:#2f7d46}.k80 span.no{color:#b5462f}.k80 .vis{background:#7a3cb0;color:#fff;border-radius:999px;padding:3px 12px;font-weight:800}.k80 .phs{flex:0 0 100%;display:flex;gap:10px;flex-wrap:wrap;margin-bottom:4px}.k80 figure{margin:0;text-align:center;font-size:13px}.k80 figure img,.k80 figure i{width:104px;height:130px;object-fit:cover;border-radius:12px;border:3px solid #fff;box-shadow:0 3px 10px rgba(60,40,120,.2);background:#e9e0f2;display:grid;place-items:center;font-style:normal;color:#7a6a88;cursor:zoom-in}.k80z{position:fixed;inset:0;z-index:99999;background:rgba(20,10,30,.8);display:grid;place-items:center;cursor:zoom-out}.k80z img{max-width:92vw;max-height:92vh;border-radius:16px}';
  document.head.appendChild(st);
  async function load(codes, force) {
    const need = codes.filter((c) => force || !(c in INFO)); const key = need.sort().join(',');
    if (!need.length || busy || key === lastAsk) return; busy = true; lastAsk = key;
    try {
      let k = '', pin = ''; try { k = localStorage.getItem('jkp-kiosk-key') || ''; pin = sessionStorage.getItem('jkp-pin') || ''; } catch (e) {}
      const r = await fetch(SBU + '/rest/v1/rpc/jkp_season_info', { method: 'POST', headers: { apikey: PKY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_key: k || null, p_pin: k ? null : pin, p_codes: need }) });
      if (r.ok) { const a = await r.json(); need.forEach((c) => { INFO[c] = null; }); (a || []).forEach((x) => { INFO[x.code] = x; }); paint(); }
    } catch (e) {} finally { busy = false; }
  }
  // 사진 주소는 10분만 유효해서 한 번 받아 화면에 보관한다
  const IMG = SBU + '/functions/v1/kiosk-photo?t=', BLOB = {};
  function fill() {
    document.querySelectorAll('.k80 i[data-p]').forEach(async (el) => {
      const [id, t] = el.dataset.p.split('|'); if (el.dataset.on) return; el.dataset.on = 1;
      if (!BLOB[id]) BLOB[id] = fetch(IMG + t).then((r) => { if (!r.ok) throw 0; return r.blob(); }).then((b) => URL.createObjectURL(b));
      try { const u = await BLOB[id]; const im = new Image(); im.src = u; im.alt = '등록 사진'; el.replaceWith(im); } catch (e) { delete BLOB[id]; el.textContent = '사진 오류'; }
    });
  }
  document.addEventListener('click', (e) => {
    const z = e.target.closest('.k80z'); if (z) { z.remove(); return; }
    const im = e.target.closest('.k80 figure img'); if (im) { const d = document.createElement('div'); d.className = 'k80z'; d.innerHTML = '<img alt="등록 사진 크게 보기">'; d.firstChild.src = im.src; document.body.appendChild(d); }
  });
  // 등록 사진·가족 사진은 키오스크로 등록된 기기에서만 (기존 jkp_kiosk_season_info 사용)
  const PIC = {};
  async function loadPic(code) {
    if (PIC[code]) return; let k = ''; try { k = localStorage.getItem('jkp-kiosk-key') || ''; } catch (e) {}
    if (!k) { PIC[code] = { nokey: true }; return; }
    const S = window.JK && window.JK.S; const p = S && Object.values(S.passes || {}).find((x) => x && String(x.code || '').replace(/-/g, '').toUpperCase() === code);
    if (!p) return; PIC[code] = { busy: true };
    try {
      const r = await fetch(SBU + '/rest/v1/rpc/jkp_kiosk_season_info', { method: 'POST', headers: { apikey: PKY, 'Content-Type': 'application/json' }, body: JSON.stringify({ p_key: k, p_pass: p.id }) });
      const x = r.ok ? await r.json() : null; if (!x) throw 0; PIC[code] = { t: x.photo, m: x.members || [], ok: true };
    } catch (e) { delete PIC[code]; }
    paint();
  }
  const pic = (id, t, name) => `<figure>${t ? `<i data-p="${E(id)}|${E(t)}">불러오는 중</i>` : '<i>사진 없음</i>'}<b>${E(name || '')}</b></figure>`;
  const md = (d) => String(d || '').slice(5).replace('-', '/');
  function visits(v) {
    if (!v) return '';
    const n = +v.total || 0; if (!n) return '<span class="vis">방문 기록 없음</span>';
    return `<span class="vis">총 ${n}번 방문</span><span>${n > 1 ? '첫 방문 ' + E(md(v.first)) + (v.prev ? ' · 지난 방문 ' + E(md(v.prev)) : '') : '첫 방문이에요'}</span>`;
  }
  function box(code) {
    const x = INFO[code];
    if (x === undefined) return '<div class="k80"><b class="t">🎫 시즌권 등록</b> 확인 중…</div>';
    if (x === null) return '<div class="k80"><b class="t">🎫 시즌권 등록</b> <span class="no">등록 정보 없음</span> · 시즌권 관리에서 등록 여부를 확인해 주세요</div>';
    const reg = !!x.registered_at;
    return `<div class="k80">${PIC[code] && PIC[code].ok ? `<div class="phs">${pic(code, PIC[code].t, x.holder)}${PIC[code].m.map((m, i) => pic(code + '-' + i, m.photo, m.name)).join('')}</div>` : PIC[code] && PIC[code].nokey ? '<div class="phs">사진은 키오스크로 등록된 기기에서 보여요</div>' : ''}<b class="t">🎫 시즌권 등록</b>
      ${visits(x.visits)}
      <span class="${reg ? 'ok' : 'no'}">${reg ? '등록 완료' : '미등록'}</span>
      <span>번호 <strong>${E(x.pass_no)}</strong></span>
      <span>사용자 <strong>${E(x.holder || '-')}</strong>${x.buyer && x.buyer !== x.holder ? ' (구매 ' + E(x.buyer) + ')' : ''}</span>
      <span>등록 ${E(fmt(x.registered_at))}</span>
      <span>사진 <span class="${x.photo ? 'ok' : 'no'}">${x.photo ? '등록됨' : '없음'}</span></span>
      <span>유효 ${E(x.valid_from || '')} ~ ${E(x.valid_to || '')}</span>
      <span>상태 <strong>${E(x.status || '-')}</strong>${x.cancelled_at ? ' <span class="no">취소됨</span>' : ''}</span></div>`;
  }
  function paint() {
    if (location.hash !== '#pos') return;
    const rows = [...document.querySelectorAll('tr.k13d')]; const codes = [];
    rows.forEach((d) => {
      const tr = d.previousElementSibling; if (!tr || !tr.children[2]) return;
      const code = tr.children[2].textContent.trim().replace(/-/g, '').toUpperCase();
      const g = d.querySelector('.k13'); if (!g || !/^JS\d{2}/.test(code) && !/시즌권/.test(g.textContent)) return;
      codes.push(code); if (INFO[code]) loadPic(code);
      const sig = code + ':' + (INFO[code] === undefined ? 'u' : INFO[code] === null ? 'n' : 'y' + ((INFO[code].visits || {}).total || 0)) + (PIC[code] && !PIC[code].busy ? 'p' : '');
      const old = g.querySelector('.k80'); if (old && old.dataset.s === sig) return;
      if (old) old.remove();
      g.insertAdjacentHTML('afterbegin', box(code)); g.querySelector('.k80').dataset.s = sig;
    });
    fill(); if (codes.length) load([...new Set(codes)]);
  }
  let t = 0; new MutationObserver(() => { clearTimeout(t); t = setTimeout(paint, 120); }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('hashchange', () => setTimeout(paint, 300)); setTimeout(paint, 300);
  setInterval(() => { if (location.hash === '#pos') { lastAsk = ''; Object.keys(INFO).forEach((k) => { if (INFO[k] === null) delete INFO[k]; }); paint(); const have = Object.keys(INFO); if (have.length) load(have, true); } }, 60000);
})();
