// Rigid Study Hub — 해시 라우터 기반 단일 페이지 앱 (의존성 없음)
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];
const main = $('#main');

/* ───────── 저장소 (진도는 이 브라우저에만 저장) ───────── */
const KEY = 'rsh:v1';
const defaults = { answers: {}, exam: {}, flags: {}, retry: {}, cards: {}, last: null, settings: { theme: 'auto', fs: 1, instant: true, shuffle: false } };
let store;
const isObj = v => v && typeof v === 'object' && !Array.isArray(v);
function normalize(raw) {
  const s = structuredClone(defaults); if (!isObj(raw)) return s;
  for (const k of ['answers', 'exam', 'flags', 'retry', 'cards']) if (isObj(raw[k])) s[k] = raw[k];
  if (isObj(raw.last)) s.last = raw.last;
  if (isObj(raw.settings)) s.settings = { ...defaults.settings, ...raw.settings };
  return s;
}
try { store = normalize(JSON.parse(localStorage.getItem(KEY) || '{}')); }
catch { store = structuredClone(defaults); }
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} schedulePush(); };
const ansOf = (u, qid) => store.answers[`${u}|${qid}`];
// 시험 모드: 채점 전 답안은 store.exam에만 두고(오답노트·통계에 안 잡힘), 채점 버튼을 누르면 answers로 옮긴다
const qa = (u, qid) => (quizState?.mode === 'exam' && store.exam[`${u}|${qid}`] != null) ? store.exam[`${u}|${qid}`] : ansOf(u, qid);
const setAns = (u, qid, v) => { if (v == null) delete store.answers[`${u}|${qid}`]; else store.answers[`${u}|${qid}`] = v; save(); };

/* ───────── 텍스트 처리 ───────── */
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function md(text) {
  return esc(text)
    .replace(/==(!?)(.+?)==/g, (_, ex, t) => ex ? `<mark class="exam">${t}</mark>` : `<mark>${t}</mark>`)
    .replace(/\*\*(.+?)\*\*/g, '<b>$1</b>')
    .replace(/\{빈칸\}/g, '<span class="blank" aria-label="빈칸"></span>')
    .replace(/\{([㉠-㉭])\}/g, '<span class="blank lab">$1</span>')
    .replace(/\n/g, '<br>');
}
const plain = s => String(s).replace(/==!?|\*\*/g, '');
const CIRC = ['①', '②', '③', '④', '⑤', '⑥'];
const pad = n => String(n).padStart(2, '0');
const kindLabel = { fill_blank: '빈칸 채우기', case: '사례 적용', mcq: '문제', mock: '모의고사' };

/* ───────── 데이터 로딩 ───────── */
let manifest = null; const unitCache = new Map();
async function getManifest() {
  if (!manifest) { const r = await fetch('content/index.json', { cache: 'no-cache' }); if (!r.ok) throw new Error('목록을 불러오지 못했습니다'); manifest = await r.json(); }
  return manifest;
}
async function getUnit(cid, uid) {
  const key = `${cid}/${uid}`;
  if (unitCache.has(key)) return unitCache.get(key);
  const m = await getManifest();
  const c = m.courses.find(x => x.id === cid); const meta = c?.units.find(x => x.id === uid);
  if (!meta) throw new Error('없는 단원입니다');
  const r = await fetch('content/' + meta.file, { cache: 'no-cache' });
  if (!r.ok) throw new Error('단원 파일을 불러오지 못했습니다');
  const data = await r.json();
  const sections = new Map(); const flat = [];
  (function walk(list, depth, parent) { for (const s of list) { const o = { ...s, depth, parent }; sections.set(String(s.id), o); flat.push(o); walk(s.sections || [], depth + 1, o); } })(data.summary, 0, null);
  const qs = new Map(); let i = 0;
  for (const set of data.sets) { set.questions.forEach((q, n) => { q._set = set; q._n = n + 1; q._i = i++; qs.set(q.id, q); }); }
  const cards = Array.isArray(data.cards) ? data.cards : [];   // 플래시카드(선택)
  const u = { cid, uid, meta, data, sections, flat, qs, cards, key: key, course: c };
  unitCache.set(key, u); return u;
}

/* ───────── 설정 / 토스트 ───────── */
function applySettings() {
  const s = store.settings, root = document.documentElement;
  if (s.theme === 'auto') root.removeAttribute('data-theme'); else root.setAttribute('data-theme', s.theme);
  root.style.setProperty('--fs', s.fs);
}
let toastTimer;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 1800); }

/* ───────── 시트(개념 서랍) ───────── */
let lastFocus = null;
const bgLock = on => { document.documentElement.style.overflow = on ? 'hidden' : ''; for (const el of [$('.topbar'), main]) if (el) el.inert = on; };
function openSheet(title, html) {
  if ($('#sheet').hidden) lastFocus = document.activeElement;
  $('#sheetTitle').textContent = title; $('#sheetBody').innerHTML = html;
  $('#sheet').hidden = false; $('#sheet .sheet-panel').scrollTop = 0; $('#sheetBody').scrollTop = 0;
  bgLock(true);
  $('#sheet [data-close].icon-btn').focus();
}
function closeSheet(restore = true) { $('#sheet').hidden = true; bgLock(false); if (restore) lastFocus?.focus?.(); }
$('#sheet').addEventListener('click', e => { if (e.target.closest('[data-close]')) closeSheet(); });

/* ───────── 렌더링 조각 ───────── */
function renderItems(items) {
  return '<ul>' + items.map(it => typeof it === 'string' ? `<li>${md(it)}</li>`
    : `<li>${md(it.text)}${it.children?.length ? renderItems(it.children) : ''}</li>`).join('') + '</ul>';
}
function renderBlock(b) {
  switch (b.type) {
    case 'bullets': return renderItems(b.items || []);
    case 'text': return `<p>${md(b.text)}</p>`;
    case 'note': return `<div class="note">${md(b.text)}</div>`;
    case 'table': return `<div class="tbl"><table>${b.caption ? `<caption>${md(b.caption)}</caption>` : ''}<thead><tr>${b.header.map(h => `<th>${md(h)}</th>`).join('')}</tr></thead><tbody>${b.rows.map(r => `<tr>${r.map(c => `<td>${md(c)}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    default: return '';
  }
}
function qsForSection(u, sid) { return [...u.qs.values()].filter(q => String(q.ref) === String(sid) || String(q.ref).startsWith(sid + '.')); }
function badOf(u, sid) { let n = 0; for (const q of qsForSection(u, sid)) { const a = ansOf(u.key, q.id); if (a != null && a !== q.answer) n++; } return n; }
const weakBadge = (n, cls = '') => n ? `<span class="weak ${n >= 2 ? 'hot' : ''} ${cls}" title="이 개념 관련 오답 ${n}개">${n >= 2 ? '약점 ' : ''}오답 ${n}</span>` : '';
function renderSection(u, s, depth = 0, withBtn = true) {
  const tag = depth === 0 ? 'h2' : depth === 1 ? 'h3' : 'h4';
  const nq = withBtn ? qsForSection(u, s.id).filter(q => String(q.ref) === String(s.id)).length : 0;
  const head = `<${tag}><span class="sec-id">§${esc(s.id)}</span> <span>${esc(s.title)}</span>${weakBadge(badOf(u, s.id))}${nq ? `<a class="btn sm ghost sec-qs" href="#/${u.cid}/${u.uid}/quiz?ref=${encodeURIComponent(s.id)}">관련 문제 ${nq}개</a>` : ''}</${tag}>`;
  return `<section id="s-${esc(s.id)}" data-sid="${esc(s.id)}">${head}${(s.blocks || []).map(renderBlock).join('')}${(s.sections || []).map(c => renderSection(u, c, depth + 1, withBtn)).join('')}</section>`;
}
function conceptHTML(u, sid) {
  const s = u.sections.get(String(sid)); if (!s) return '<p class="empty">연결된 개념을 찾지 못했습니다.</p>';
  const trail = []; for (let p = s.parent; p; p = p.parent) trail.unshift(`§${p.id} ${p.title}`);
  return `<div class="doc">${trail.length ? `<p class="kbd">${esc(trail.join(' › '))}</p>` : ''}${renderSection(u, s, 1, false).replace(/<h3>/, '<h3>')}
  <div class="sheet-foot"><a class="btn primary" href="#/${u.cid}/${u.uid}/read?s=${encodeURIComponent(s.id)}" data-close>리더에서 이어서 보기</a></div></div>`;
}

/* ───────── 상단 크럼 ───────── */
function setCrumbs(parts) {
  $('#crumbs').innerHTML = parts.map((p, i) => (i ? '<span class="sep">/</span>' : '') + (p.href ? `<a href="${p.href}">${esc(p.t)}</a>` : `<span>${esc(p.t)}</span>`)).join('');
}
function unitStats(u) {
  let ok = 0, bad = 0; for (const q of u.qs.values()) { const a = ansOf(u.key, q.id); if (a == null) continue; a === q.answer ? ok++ : bad++; }
  return { ok, bad, total: u.qs.size, done: ok + bad };
}
function updateBadge(units) {
  let n = 0; for (const u of units) for (const q of u.qs.values()) { const a = ansOf(u.key, q.id); if (a != null && a !== q.answer) n++; }
  const b = $('#wrongBadge'); b.hidden = !n; b.textContent = n;
}

/* ───────── 화면: 홈 ───────── */
async function loadAllUnits() {
  const m = await getManifest();
  const rs = await Promise.allSettled(m.courses.flatMap(c => c.units.map(x => getUnit(c.id, x.id))));
  return rs.filter(r => r.status === 'fulfilled').map(r => r.value);
}
const refreshBadge = () => loadAllUnits().then(updateBadge).catch(() => {});
let routeSeq = 0;
async function viewHome() {
  setCrumbs([]); const seq = routeSeq;
  const m = await getManifest();
  const all = await loadAllUnits(); if (seq !== routeSeq) return;
  updateBadge(all);
  const totalQ = all.reduce((a, u) => a + u.qs.size, 0);
  const doneQ = all.reduce((a, u) => a + unitStats(u).done, 0);
  const last = store.last && store.last.href && all.some(u => u.key === store.last.unit) ? store.last : null;
  main.innerHTML = `<div class="wrap">
    <div class="hero"><div><h1>${esc(m.site?.title || 'Study Hub')}</h1><p>형광펜 친 강의록을 개념 요약과 문제로 바꿔 둔 공부방. 읽다가 막히면 문제로, 틀리면 개념으로 바로 이동합니다.</p></div>
    <div class="hero-stats"><div><b>${all.length}</b><span>단원</span></div><div><b>${totalQ}</b><span>문제</span></div><div><b>${doneQ}</b><span>푼 문제</span></div></div></div>
    ${last ? `<a class="resume" href="${esc(last.href)}"><div><b>이어서 공부하기</b><small>${esc(last.title || '')}</small></div><span class="go">계속 ›</span></a>` : ''}
    ${m.courses.map(c => `<section class="course"><h2>${esc(c.title)}${c.badge ? `<span class="cbadge">⚠ ${esc(c.badge)}</span>` : ''}</h2><div class="units">${c.units.map(meta => {
      const u = unitCache.get(`${c.id}/${meta.id}`); if (!u) return ''; const st = unitStats(u); const pct = x => (x / st.total * 100).toFixed(1);
      return `<article class="unit"><div><h3>${esc(meta.title)}</h3>${meta.subtitle ? `<p class="sub">${esc(meta.subtitle)}</p>` : ''}</div>
      <div class="meta"><span class="chip">문제 ${st.total}</span>${u.cards.length ? `<span class="chip">카드 ${u.cards.length}</span>` : ''}<span class="chip">요약 ${u.flat.length}절</span>${(meta.tags || []).map(t => `<span class="chip">${esc(t)}</span>`).join('')}<span class="chip">${esc(meta.updated || '')}</span></div>
      <div><div class="meter" role="img" aria-label="정답 ${st.ok}, 오답 ${st.bad}, 전체 ${st.total}"><i class="m-ok" style="width:${pct(st.ok)}%"></i><i class="m-bad" style="width:${pct(st.bad)}%"></i></div>
      <div class="meter-label"><span>${st.done}/${st.total} 풀이</span><span>${st.done ? `정답 ${st.ok} · 오답 ${st.bad}` : '아직 안 풀었어요'}</span></div></div>
      <div class="unit-actions"><a class="btn primary" href="#/${c.id}/${meta.id}/read">개념 읽기</a>${u.cards.length ? `<a class="btn" href="#/${c.id}/${meta.id}/cards">플래시카드</a>` : ''}<a class="btn omr" href="#/${c.id}/${meta.id}/quiz">문제 풀기</a>${st.bad ? `<a class="btn" href="#/${c.id}/${meta.id}/review">오답 ${st.bad}</a>` : ''}</div></article>`;
    }).join('')}</div></section>`).join('')}
  </div>`;
  document.title = m.site?.title || 'Study Hub';
}

/* ───────── 단원 공통 헤더 ───────── */
function unitHead(u, tab) {
  const base = `#/${u.cid}/${u.uid}`;
  const st = unitStats(u);
  const wrong = st.bad;
  const cs = u.cards?.length ? cardStats(u) : null;
  return `<div class="unit-head"><div><h1>${esc(u.data.title)}</h1>${u.data.subtitle ? `<p>${esc(u.data.subtitle)}</p>` : ''}</div></div>
  <nav class="tabs" aria-label="단원 메뉴">
    <a href="${base}/read" ${tab === 'read' ? 'aria-current="page"' : ''}>개념 리더</a>
    ${cs ? `<a href="${base}/cards" ${tab === 'cards' ? 'aria-current="page"' : ''}>플래시카드<span class="count">${cs.known}/${cs.total}</span></a>` : ''}
    <a href="${base}/quiz" ${tab === 'quiz' ? 'aria-current="page"' : ''}>문제풀이<span class="count">${st.done}/${st.total}</span></a>
    <a href="${base}/key" ${tab === 'key' ? 'aria-current="page"' : ''}>답지·해설</a>
    <a href="${base}/review" ${tab === 'review' ? 'aria-current="page"' : ''}>오답노트${wrong ? `<span class="count">${wrong}</span>` : ''}</a>
  </nav>`;
}
function remember(u, tab, href) { store.last = { unit: u.key, title: u.data.title + ' · ' + ({ read: '개념 리더', cards: '플래시카드', quiz: '문제풀이', key: '답지', review: '오답노트' }[tab]), href }; save(); }

/* ───────── 화면: 개념 리더 ───────── */
async function viewRead(u, params) {
  setCrumbs([{ t: u.course.title + (u.course.badge ? ` ⚠ ${u.course.badge}` : ''), href: '#/' }, { t: u.data.title }]);
  remember(u, 'read', `#/${u.cid}/${u.uid}/read`);
  document.title = u.data.title + ' · 개념';
  const toc = (list) => '<ol>' + list.map(s => `<li><a href="#/${u.cid}/${u.uid}/read?s=${encodeURIComponent(s.id)}" data-toc="${esc(s.id)}"><span class="sid">§${esc(s.id)}</span>${esc(s.title)}${weakBadge(badOf(u, s.id), 'sm')}</a>${s.sections?.length ? toc(s.sections) : ''}</li>`).join('') + '</ol>';
  main.innerHTML = `<div class="wrap">${unitHead(u, 'read')}
    <div class="toolbar">
      <button class="btn toc-toggle" id="tocBtn" aria-expanded="false" aria-controls="toc">☰ 목차</button>
      <input class="search" id="q" type="search" placeholder="개념 검색 (용어, 키워드)" aria-label="개념 검색">
      <div class="seg" role="group" aria-label="형광펜 보기"><button data-m="show" aria-pressed="true">형광펜 보기</button><button data-m="hide" aria-pressed="false">가리기(암기)</button></div>
      ${JSON.stringify(u.data.summary).includes('==!') ? '<span class="legend" aria-label="형광펜 색 구분"><mark>강의록</mark><mark class="exam">기출</mark></span>' : ''}
      <span class="grow"></span><span class="kbd" id="hitInfo"></span></div>
    <button class="toc-tab" id="tocTab" aria-label="목차 열기" aria-controls="toc" aria-expanded="false"><span aria-hidden="true">☰</span></button>
    <div class="toc-backdrop" id="tocBd"></div><div class="reader" id="reader"><nav class="toc" id="toc" aria-label="목차">${toc(u.data.summary)}</nav>
    <article class="doc" id="doc">${u.data.summary.map(s => renderSection(u, s)).join('')}</article></div></div>`;
  const doc = $('#doc');
  // 형광펜 가리기 모드: 눌러서 잠깐 확인
  $$('.seg button').forEach(b => b.onclick = () => {
    $$('.seg button').forEach(x => x.setAttribute('aria-pressed', x === b)); doc.classList.toggle('hide-marks', b.dataset.m === 'hide');
    if (b.dataset.m === 'hide') toast('형광펜 부분을 눌러 확인하세요');
  });
  doc.addEventListener('click', e => { const m = e.target.closest('mark'); if (m && doc.classList.contains('hide-marks')) m.classList.toggle('peek'); });
  const mobile = () => matchMedia('(max-width:960px)').matches;
  const rd = $('#reader'), tocEl = $('#toc'), bd = $('#tocBd'), tb = $('#tocBtn');
  let hid = false; try { hid = localStorage.getItem('rsh:toc') === 'hidden'; } catch {}
  const sync = () => { const open = mobile() ? tocEl.classList.contains('open') : !rd.classList.contains('toc-hidden'); tb.setAttribute('aria-expanded', open); bd.classList.toggle('open', mobile() && open); const tt = $('#tocTab'); tt.setAttribute('aria-expanded', mobile() && open); tt.setAttribute('aria-label', mobile() && open ? '목차 닫기' : '목차 열기'); tt.classList.toggle('on', mobile() && open); };
  $('#tocTab').onclick = () => { tocEl.classList.toggle('open'); sync(); };
  if (hid && !mobile()) rd.classList.add('toc-hidden');
  tb.onclick = () => {
    if (mobile()) tocEl.classList.toggle('open');
    else { const h = rd.classList.toggle('toc-hidden'); try { localStorage.setItem('rsh:toc', h ? 'hidden' : 'shown'); } catch {} }
    sync();
  };
  bd.onclick = () => { tocEl.classList.remove('open'); sync(); };
  sync();
  // 목차 현재 위치
  const links = new Map($$('#toc a').map(a => [a.dataset.toc, a]));
  const io = new IntersectionObserver(es => { for (const en of es) if (en.isIntersecting) { $$('#toc a.active').forEach(a => a.classList.remove('active')); links.get(en.target.dataset.sid)?.classList.add('active'); } }, { rootMargin: '-80px 0px -75% 0px' });
  $$('#doc section').forEach(s => io.observe(s));
  $('#toc').addEventListener('click', e => { const a = e.target.closest('a'); if (!a) return; e.preventDefault(); jumpTo(a.dataset.toc); if (mobile()) { tocEl.classList.remove('open'); sync(); } });
  // 검색
  const input = $('#q');
  input.addEventListener('input', () => {
    $$('.found', doc).forEach(n => n.replaceWith(document.createTextNode(n.textContent))); doc.normalize();
    const term = input.value.trim(); const info = $('#hitInfo'); if (!term) { info.textContent = ''; return; }
    let hits = 0; const w = document.createTreeWalker(doc, NodeFilter.SHOW_TEXT); const nodes = []; while (w.nextNode()) nodes.push(w.currentNode);
    const lt = term.toLowerCase();
    for (const n of nodes) {
      if (n.parentElement.closest('.sec-qs')) continue;
      const low = n.data.toLowerCase(), idxs = []; let i = -1;
      while ((i = low.indexOf(lt, i + 1)) >= 0) { idxs.push(i); i += lt.length - 1; }
      for (const idx of idxs.reverse()) { const r = document.createRange(); r.setStart(n, idx); r.setEnd(n, idx + term.length); const span = document.createElement('span'); span.className = 'found'; r.surroundContents(span); hits++; }
    }
    $('.found', doc)?.scrollIntoView({ block: 'center' });
    info.textContent = hits ? `${hits}곳` : '결과 없음';
  });
  if (params.get('s')) setTimeout(() => jumpTo(params.get('s')), 60);
}
function jumpTo(sid) {
  const el = document.getElementById('s-' + sid); if (!el) return;
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' });
  const h = el.querySelector(':scope > h2, :scope > h3, :scope > h4'); if (h) { h.classList.remove('flash'); void h.offsetWidth; h.classList.add('flash'); }
}

/* ───────── 화면: 문제풀이 ───────── */
function choiceMap(q) { return q.choices.map((c, i) => ({ c, i: i + 1 })); }
function qCard(u, q, mode) {
  const a = qa(u.key, q.id); const answered = a != null; const show = answered && store.settings.instant && mode !== 'exam';
  const ok = a === q.answer;
  const flagged = !!store.flags[`${u.base || u.key}|${q.id}`];
  return `<article class="q" id="q-${esc(q.id)}" data-qid="${esc(q.id)}" tabindex="-1">
    <div class="q-top"><span class="q-no">${q._n}.</span>
      <span class="q-state ${show ? (ok ? 'ok' : 'bad') : 'pending'}">${show ? (ok ? '정답' : '오답') : answered ? '선택함' : '미응답'}</span>
      <span class="q-rate" data-k="${esc(u.base || u.key)}|${esc(q.id)}" data-a="${q.answer}"></span>
      <button class="btn sm ghost q-flag" data-act="flag" aria-pressed="${flagged}" aria-label="나중에 다시 보기 표시" title="나중에 다시">${flagged ? '★' : '☆'}</button></div>
    <p class="stem">${md(q.stem)}</p>
    <ol class="choices" role="radiogroup" aria-label="${q._n}번 보기">${q.choices.map((c, i) => {
      const n = i + 1; let cls = 'choice';
      if (answered && a === n) cls += ' picked';
      if (show && n === q.answer) cls += ' right'; else if (show && a === n) cls += ' wrong';
      return `<li><button class="${cls}" data-act="pick" data-n="${n}" role="radio" aria-checked="${a === n}" ${show ? 'disabled' : ''}><span class="bubble">${CIRC[i]}</span><span class="ctext">${md(c)}</span></button></li>`;
    }).join('')}</ol>
    <div class="q-actions">
      <button class="btn sm" data-act="concept">개념 보기 §${esc(q.ref)}</button>
      <a class="btn sm" href="#/${u.cid}/${u.uid}/key?q=${encodeURIComponent(q.id)}">답지로</a>
      ${show && !ok ? `<button class="btn sm explain-cta" data-act="explain">해설 보기</button>` : ''}
      ${show && ok ? `<button class="btn sm" data-act="explain">해설</button>` : ''}
      ${answered && mode !== 'exam' ? `<button class="btn sm ghost" data-act="reset">다시 풀기</button>` : ''}
    </div>
    <div class="explain" hidden></div></article>`;
}
function explainHTML(u, q) {
  const s = u.sections.get(String(q.ref));
  return `<b class="ans">정답 ${CIRC[q.answer - 1]} ${md(q.choices[q.answer - 1])}</b><p>${md(q.explanation)}</p>
  <div class="ref">근거: <a href="#/${u.cid}/${u.uid}/read?s=${encodeURIComponent(q.ref)}">§${esc(q.ref)} ${esc(s?.title || '')}</a></div>`;
}
let quizState = null;
async function viewQuiz(u0, params) {
  let u = u0;
  if (params.get('only') === 'retry') u = { ...u0, key: u0.key + '#retry', base: u0.key, retry: true };
  setCrumbs([{ t: u.course.title + (u.course.badge ? ` ⚠ ${u.course.badge}` : ''), href: '#/' }, { t: u.data.title, href: `#/${u.cid}/${u.uid}/read` }, { t: '문제풀이' }]);
  document.title = u.data.title + ' · 문제풀이';
  const setId = params.get('set') || u.data.sets[0].id; const refF = params.get('ref'); const only = params.get('only'); const pm = ['study', 'exam', 'card'].includes(params.get('mode')) ? params.get('mode') : null;
  let set = u.data.sets.find(s => s.id === setId) || u.data.sets[0];
  const mode = pm || (set.kind === 'mock' ? 'exam' : 'study'); const mq = pm ? `&mode=${pm}` : '';
  let list = set.questions;
  if (refF) { list = [...u.qs.values()].filter(q => String(q.ref) === refF || String(q.ref).startsWith(refF + '.')); }
  if (only === 'wrong') list = [...u.qs.values()].filter(q => { const a = ansOf(u.key, q.id); return a != null && a !== q.answer; });
  if (only === 'flag') list = [...u.qs.values()].filter(q => store.flags[`${u.key}|${q.id}`]);
  if (only === 'todo') list = set.questions.filter(q => ansOf(u.key, q.id) == null);
  if (only === 'retry') list = (store.retry[u0.key] || []).map(id => u0.qs.get(id)).filter(Boolean);
  const filtered = !!(refF || only);
  remember(u0, 'quiz', only === 'retry' ? `#/${u.cid}/${u.uid}/quiz?only=retry${mq}` : `#/${u.cid}/${u.uid}/quiz?set=${set.id}${mq}`);
  quizState = { u, list, mode, set, filtered, cur: 0 };
  const base = `#/${u.cid}/${u.uid}/quiz`;
  const sc = list.reduce((a, q) => { const x = qa(u.key, q.id); return a + (x === q.answer ? 1 : 0); }, 0);
  const done = list.filter(q => qa(u.key, q.id) != null).length;
  main.innerHTML = `<div class="wrap">${unitHead(u0, 'quiz')}
    <div class="set-pick" role="tablist" aria-label="문제 세트">${u.data.sets.map((s, i) => { const d = s.questions.filter(q => ansOf(u.key, q.id) != null).length; const first = s.kind === 'mock' && !u.data.sets.slice(0, i).some(x => x.kind === 'mock'); return `${first ? '<span class="set-sep">모의고사</span>' : ''}<a class="btn ${s.kind === 'mock' ? 'mock ' : ''}${!filtered && s.id === set.id ? 'primary' : ''}" href="${base}?set=${s.id}${s.kind === 'mock' ? '' : mq}">${esc(s.title)} <small>${d}/${s.questions.length}</small></a>`; }).join('')}</div>
    <div class="toolbar">
      <div class="seg" role="group" aria-label="풀이 방식"><a class="btn sm ghost" style="display:none"></a>
        <button data-mode="study" aria-pressed="${mode === 'study'}">학습 모드 <small>(바로 채점)</small></button><button data-mode="card" aria-pressed="${mode === 'card'}">카드 모드 <small>(한 문제씩)</small></button><button data-mode="exam" aria-pressed="${mode === 'exam'}">시험 모드 <small>(마지막에 채점 · 답안 카드)</small></button></div>
      ${filtered ? `<span class="chip">${refF ? `§${esc(refF)} 관련` : only === 'retry' ? '오답 새로 풀기' : only === 'wrong' ? '틀린 문제만' : only === 'flag' ? '★ 표시한 문제' : '안 푼 문제'} · ${list.length}문제</span><a class="btn sm" href="${base}?set=${set.id}${mq}">전체 보기</a>` : `<a class="btn sm" href="${base}?set=${set.id}&only=todo${mq}">안 푼 문제만</a>`}
      <span class="grow"></span>${mode === 'card' ? '<span class="kbd"><kbd>1</kbd>–<kbd>5</kbd> 선택 · <kbd>Space</kbd> 정답 보기/다음 · <kbd>←</kbd><kbd>→</kbd> 이동 · <kbd>C</kbd> 개념</span>' : '<span class="kbd"><kbd>1</kbd>–<kbd>5</kbd> 선택 · <kbd>J</kbd>/<kbd>K</kbd> 이동 · <kbd>E</kbd> 해설 · <kbd>C</kbd> 개념</span>'}</div>
    ${list.length && mode === 'card' ? '<div class="fc-wrap" id="qc"></div>' : list.length ? `<div class="quiz-layout${mode === 'exam' ? '' : ' solo'}"><div class="qlist" id="qlist">${list.map(q => qCard(u, q, mode)).join('')}</div>
    ${mode === 'exam' ? '<aside class="omr-card" id="omr" aria-label="답안 카드"></aside>' : '<nav class="studybar" id="sbar" aria-label="풀이 현황"></nav>'}</div>` : `<p class="empty">${only === 'wrong' ? '틀린 문제가 없어요. 잘하고 있어요!' : only === 'flag' ? '★ 표시한 문제가 없어요.' : '풀 문제가 없어요.'}</p>`}</div>`;
  if (!list.length) return;
  $$('.seg [data-mode]').forEach(b => b.onclick = () => { const p = new URLSearchParams(location.hash.split('?')[1] || ''); p.set('mode', b.dataset.mode); location.hash = location.hash.split('?')[0] + '?' + p; });
  const qi = params.get('q') ? list.findIndex(q => q.id === params.get('q')) : -1;
  if (mode === 'card') {
    const first = list.findIndex(q => ansOf(u.key, q.id) == null);
    quizState.cur = qi >= 0 ? qi : Math.max(0, first); quizState.reveal = false; quizState.anim = false;
    $('#qc').addEventListener('click', onQcClick); renderQC(); return;
  }
  renderOMR(); setCur(Math.max(0, qi), false);
  $('#qlist').addEventListener('click', onQuizClick);
  $('#omr')?.addEventListener('click', onOmrClick);
  $('#sbar')?.addEventListener('click', onBarClick);
  if (params.get('q')) { const el = document.getElementById('q-' + params.get('q')); el?.scrollIntoView({ block: 'center' }); }
}
function onQuizClick(e) {
  const btn = e.target.closest('[data-act]'); if (!btn) return; const card = btn.closest('.q'); const { u, mode } = quizState; const q = u.qs.get(card.dataset.qid);
  const act = btn.dataset.act;
  const ci = quizState.list.indexOf(q); if (ci >= 0 && ci !== quizState.cur) setCur(ci, false);
  if (act === 'pick') pick(card, q, +btn.dataset.n);
  else if (act === 'concept') openSheet(`§${q.ref} ${u.sections.get(String(q.ref))?.title || ''}`, conceptHTML(u, q.ref));
  else if (act === 'explain') { const ex = $('.explain', card); ex.innerHTML = explainHTML(u, q); ex.hidden = !ex.hidden; }
  else if (act === 'reset') { setAns(u.key, q.id, null); rerenderCard(card, q); renderOMR(); }
  else if (act === 'flag') { const k = `${u.base || u.key}|${q.id}`; if (store.flags[k]) delete store.flags[k]; else store.flags[k] = 1; save(); btn.setAttribute('aria-pressed', !!store.flags[k]); btn.textContent = store.flags[k] ? '★' : '☆'; }
}
function pick(card, q, n) {
  const { u, mode } = quizState;
  if (mode === 'exam') { store.exam[`${u.key}|${q.id}`] = n; save(); rerenderCard(card, q); renderOMR(); return; }   // 채점 전: 오답노트·통계에 반영하지 않음
  setAns(u.key, q.id, n);
  if (u.retry && n === q.answer) setAns(u.base, q.id, null);   // 새로 풀어서 맞히면 오답노트에서 졸업
  rerenderCard(card, q);
  if (store.settings.instant && mode !== 'exam' && n !== q.answer) { const ex = $('.explain', document.getElementById('q-' + q.id)); ex.innerHTML = explainHTML(u, q); ex.hidden = false; }
  renderOMR(); refreshHeaderCount();
  refreshBadge();
}
function rerenderCard(card, q) {
  const { u, mode } = quizState; const wasOpen = !$('.explain', card).hidden;
  const t = document.createElement('div'); t.innerHTML = qCard(u, q, mode); const nc = t.firstElementChild;
  if (card.classList.contains('active')) nc.classList.add('active'); card.replaceWith(nc);
  if (wasOpen) { const ex = $('.explain', nc); ex.innerHTML = explainHTML(u, q); ex.hidden = false; }
}
function refreshHeaderCount() { const { u } = quizState; const st = unitStats(u.base ? { ...u, key: u.base } : u); const c = $('.tabs a[aria-current] .count'); if (c) c.textContent = `${st.done}/${st.total}`; }
function renderBar() {
  const el = $('#sbar'); if (!el) return; const { u, list, cur } = quizState;
  const n = list.length; let ok = 0, bad = 0;
  for (const q of list) { const a = ansOf(u.key, q.id); if (a == null) continue; a === q.answer ? ok++ : bad++; }
  const done = ok + bad; const pct = done ? Math.round(ok / done * 100) : 0;
  el.innerHTML = `<div class="sb-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${done}"><i class="ok" style="width:${ok / n * 100}%"></i><i class="no" style="width:${bad / n * 100}%"></i></div>
    <div class="sb-row">
      <div class="sb-stats"><span><small>푼 문제</small><b>${done}<em>/${n}</em></b></span><span class="ok"><small>정답</small><b>${ok}</b></span><span class="no"><small>오답</small><b>${bad}</b></span><span><small>정답률</small><b>${done ? pct + '%' : '–'}</b></span></div>
      <div class="sb-nav"><button class="btn sm" data-sb="prev" aria-label="이전 문제">‹</button><span class="sb-cur">${cur + 1}<em>/${n}</em></span><button class="btn sm" data-sb="next" aria-label="다음 문제">›</button><button class="btn sm sb-todo" data-sb="todo">안 푼 문제로</button></div>
    </div>`;
}
function onBarClick(e) {
  const a = e.target.closest('[data-sb]')?.dataset.sb; if (!a) return; const { u, list, cur } = quizState;
  if (a === 'prev') setCur(cur - 1, true); else if (a === 'next') setCur(cur + 1, true);
  else { const i = list.findIndex((q, k) => qa(u.key, q.id) == null && k !== cur); const j = i < 0 ? list.findIndex(q => qa(u.key, q.id) == null) : i; if (j < 0) toast('모두 풀었어요'); else setCur(j, true); }
}
function renderOMR() {
  renderBar();
  const { u, list, mode } = quizState; const el = $('#omr'); if (!el) return;
  const done = list.filter(q => qa(u.key, q.id) != null).length;
  const exam = mode === 'exam';
  const graded = !exam || done === list.length;
  const score = list.filter(q => qa(u.key, q.id) === q.answer).length;
  const wrong = list.filter(q => { const a = qa(u.key, q.id); return a != null && a !== q.answer; }).length;
  const cols = Math.max(...list.map(q => q.choices.length), 5);
  el.innerHTML = `<h2><span>답안 카드</span><span class="omr-toggle" id="omrT">${done}/${list.length} ▴</span></h2>
    <p class="omr-sub">번호를 누르면 그 문제로 이동해요</p>
    <div class="omr-grid" style="grid-template-columns:2.2em repeat(${cols},1fr)">${list.map((q, i) => { const a = qa(u.key, q.id); const show = a != null && (!exam || done === list.length);
      return `<div class="omr-row"><button class="omr-n ${i === quizState.cur ? 'cur' : ''}" data-go="${i}" aria-label="${q._n}번으로 이동">${q._n}</button>${Array.from({ length: cols }, (_, k) => { const n = k + 1; if (n > q.choices.length) return '<span class="omr-c"></span>'; let c = 'omr-b'; if (a === n) c += show ? (n === q.answer ? ' ok' : ' no') : ' on'; if (show && a !== q.answer && n === q.answer && !exam) c += ' key'; return `<span class="omr-c"><span class="${c}"></span></span>`; }).join('')}</div>`; }).join('')}</div>
    <div class="omr-score"><span>${exam && !graded ? '채점 전' : '점수'}</span><b>${graded ? `${score}<small> / ${list.length}</small>` : `${done}<small> / ${list.length}</small>`}</b></div>
    <div class="omr-actions">
      ${exam ? `<button class="btn omr solid" data-omr="grade">${graded ? '채점하고 해설 보기' : `남은 ${list.length - done}문제 건너뛰고 채점`}</button>` : ''}
      ${wrong ? `<a class="btn omr more" href="#/${u.cid}/${u.uid}/review">오답노트 (${wrong})</a>` : ''}
      <button class="btn more" data-omr="next-todo">안 푼 문제로</button>
      <button class="btn more" data-omr="reset">이 세트 초기화</button></div>`;
  el.classList.toggle('open', el.classList.contains('open'));
}
function onOmrClick(e) {
  const { u, list } = quizState;
  if (e.target.closest('h2')) { $('#omr').classList.toggle('open'); return; }
  const go = e.target.closest('[data-go]'); if (go) { setCur(+go.dataset.go, true); return; }
  const a = e.target.closest('[data-omr]')?.dataset.omr;
  if (a === 'next-todo') { const i = list.findIndex(q => qa(u.key, q.id) == null); if (i < 0) toast('모두 풀었어요'); else setCur(i, true); }
  if (a === 'reset') { if (!confirm('이 세트의 풀이 기록을 지울까요?')) return; list.forEach(q => { setAns(u.key, q.id, null); delete store.exam[`${u.key}|${q.id}`]; }); save(); location.reload(); }
  if (a === 'grade') { for (const q of list) { const k = `${u.key}|${q.id}`; if (store.exam[k] == null) continue; const n = store.exam[k]; delete store.exam[k]; setAns(u.key, q.id, n); if (u.retry && n === q.answer) setAns(u.base, q.id, null); } refreshHeaderCount(); refreshBadge(); quizState.mode = 'study'; $$('.seg [data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === 'study')); list.forEach(q => { const c = document.getElementById('q-' + q.id); rerenderCard(c, q); }); renderOMR(); }
}
function setCur(i, scroll) {
  const { list } = quizState; i = Math.max(0, Math.min(list.length - 1, i)); quizState.cur = i;
  $$('.q.active').forEach(x => x.classList.remove('active'));
  const el = document.getElementById('q-' + list[i].id); el.classList.add('active');
  if (scroll) el.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  $$('.omr-n').forEach((b, k) => b.classList.toggle('cur', k === i));
  renderBar();
}
document.addEventListener('keydown', e => {
  if (!quizState || !$('#qlist') || !$('#sheet').hidden || e.target.matches('input,textarea,select') || e.metaKey || e.ctrlKey || e.altKey) return;
  const { list, u, cur } = quizState; const q = list[cur]; const card = document.getElementById('q-' + q.id);
  if (/^[1-6]$/.test(e.key)) { if (+e.key <= q.choices.length && !(store.settings.instant && quizState.mode !== 'exam' && qa(u.key, q.id) != null)) { pick(card, q, +e.key); } }
  else if (e.key === 'j' || e.key === 'ArrowRight' || e.key === 'ArrowDown' && e.shiftKey) setCur(cur + 1, true);
  else if (e.key === 'k' || e.key === 'ArrowLeft') setCur(cur - 1, true);
  else if (e.key === 'e') { const c = document.getElementById('q-' + q.id); $('[data-act=explain]', c)?.click(); }
  else if (e.key === 'c') openSheet(`§${q.ref} ${u.sections.get(String(q.ref))?.title || ''}`, conceptHTML(u, q.ref));
  else return;
  e.preventDefault();
});
document.addEventListener('keydown', e => { if (e.key === 'Escape' && !$('#sheet').hidden) closeSheet(); });

/* ───────── 문제풀이 · 카드 모드 (한 문제씩 풀고 넘기기, 플래시카드 디자인) ─────────
   기록은 학습 모드와 같은 곳(setAns)에 저장되므로 모드를 오가도 진도가 이어진다. */
function renderQC() {
  const s = quizState, el = $('#qc'); if (!el) return; const { u, list, cur: i, reveal } = s; const n = list.length; const base = `#/${u.cid}/${u.uid}/quiz`;
  const okN = list.filter(q => ansOf(u.key, q.id) === q.answer).length;
  const badN = list.filter(q => { const a = ansOf(u.key, q.id); return a != null && a !== q.answer; }).length;
  const prog = `<div class="fc-prog"><div class="fc-bar" role="progressbar" aria-label="풀이 진행" aria-valuemin="0" aria-valuemax="${n}" aria-valuenow="${okN + badN}"><i class="ok" style="width:${okN / n * 100}%"></i><i class="no" style="width:${badN / n * 100}%"></i></div>
      <div class="fc-prog-row"><span class="fc-pos"><b>${Math.min(i + 1, n)}</b><em>/${n}</em></span><span class="ok">정답 ${okN}</span><span class="no">오답 ${badN}</span></div></div>`;
  if (i >= n) {
    const todo = n - okN - badN;
    el.innerHTML = `${prog}<div class="fc-done"><h2>${badN ? '한 바퀴 끝!' : todo ? '여기까지 풀었어요' : '전부 맞혔어요 🎉'}</h2><p class="fc-sum"><span class="ok"><small>정답</small><b>${okN}</b></span><span class="no"><small>오답</small><b>${badN}</b></span><span><small>안 푼 문제</small><b>${todo}</b></span></p>
      <div class="btns">${badN ? `<a class="btn primary" href="${base}?only=wrong&mode=card">틀린 문제만 다시 풀기</a>` : ''}${todo ? '<button class="btn" data-qc="first">안 푼 문제로</button>' : ''}<button class="btn" data-qc="restart">처음부터 다시 보기</button><a class="btn omr" href="#/${u.cid}/${u.uid}/review">오답노트</a><button class="btn ghost" data-qc="clear">이 목록 풀이 기록 지우기</button></div></div>`;
    return;
  }
  const q = list[i]; const a = ansOf(u.key, q.id); const answered = a != null; const show = answered || reveal; const ok = a === q.answer;
  const sec = u.sections.get(String(q.ref)); const flagged = !!store.flags[`${u.base || u.key}|${q.id}`];
  const tag = answered ? `<span class="fc-mark ${ok ? 'ok' : 'no'}">${ok ? '정답' : '오답'}</span>` : reveal ? '<span class="fc-mark">정답 확인</span>' : '';
  el.innerHTML = `${prog}
    <div class="fc-card qc ${show ? 'is-back' : ''} ${s.anim ? 'anim' : ''}" id="qcCard" data-qid="${esc(q.id)}">
      <div class="fc-tag"><span class="kind">문제 ${q._n}</span><span>§${esc(q.ref)} ${esc(sec?.title || '')}</span><span class="q-rate" data-k="${esc(u.base || u.key)}|${esc(q.id)}" data-a="${q.answer}"></span>${tag}
        <button class="btn sm ghost q-flag" data-qc="flag" aria-pressed="${flagged}" aria-label="나중에 다시 보기 표시" title="나중에 다시">${flagged ? '★' : '☆'}</button></div>
      <p class="fc-text qc-stem">${md(q.stem)}</p>
      <ol class="choices" role="radiogroup" aria-label="${q._n}번 보기">${q.choices.map((c, k) => {
        const m = k + 1; let cls = 'choice';
        if (answered && a === m) cls += ' picked';
        if (show && m === q.answer) cls += ' right'; else if (answered && a === m) cls += ' wrong';
        return `<li><button class="${cls}" data-qc="pick" data-n="${m}" role="radio" aria-checked="${a === m}" ${show ? 'disabled' : ''}><span class="bubble">${CIRC[k]}</span><span class="ctext">${md(c)}</span></button></li>`;
      }).join('')}</ol>
      ${show ? `<div class="explain">${explainHTML(u, q)}</div><div class="fc-ref"><button class="btn sm" data-qc="concept">개념 보기 §${esc(q.ref)}</button>${answered ? ' <button class="btn sm ghost" data-qc="reset">다시 풀기</button>' : ''}</div>` : '<p class="fc-hint">보기를 누르면 바로 채점돼요</p>'}</div>
    <div class="fc-actions">${show ? `<button class="btn primary fc-flip" data-qc="next">${i + 1 >= n ? '결과 보기' : '다음 문제 ›'}</button>` : '<button class="btn fc-flip" data-qc="reveal">모르겠어요 · 정답 보기</button>'}</div>
    <div class="fc-nav"><button class="btn sm ghost" data-qc="prev" ${i ? '' : 'disabled'}>‹ 이전</button><button class="btn sm ghost" data-qc="skip">건너뛰기 ›</button></div>`;
  s.anim = false;
}
function qcGo(i) { const s = quizState; s.cur = Math.max(0, Math.min(s.list.length, i)); s.reveal = false; s.anim = true; renderQC(); const qc = $('#qc'); if (qc) { const y = qc.getBoundingClientRect().top - 76; if (y < 0 || y > innerHeight * .5) window.scrollBy({ top: y, behavior: 'auto' }); } }   // 맨 위가 아니라 카드 위치로 (이미 보이면 그대로)
function qcPick(n) {
  const { u, list, cur } = quizState; const q = list[cur]; if (!q || ansOf(u.key, q.id) != null || quizState.reveal) return;
  setAns(u.key, q.id, n); if (u.retry && n === q.answer) setAns(u.base, q.id, null);   // 새로 풀어서 맞히면 오답노트에서 졸업
  quizState.anim = true; renderQC(); refreshHeaderCount(); refreshBadge();
}
function onQcClick(e) {
  const b = e.target.closest('[data-qc]'); if (!b) return; const { u, list, cur } = quizState; const q = list[cur]; const act = b.dataset.qc;
  if (act === 'pick') qcPick(+b.dataset.n);
  else if (act === 'reveal') { quizState.reveal = true; quizState.anim = true; renderQC(); }
  else if (act === 'next' || act === 'skip') qcGo(cur + 1);
  else if (act === 'prev') qcGo(cur - 1);
  else if (act === 'first') { const k = list.findIndex(x => ansOf(u.key, x.id) == null); qcGo(Math.max(0, k)); }
  else if (act === 'restart') qcGo(0);
  else if (act === 'clear') { if (!confirm('지금 목록의 풀이 기록을 지울까요?')) return; for (const x of list) setAns(u.key, x.id, null); refreshHeaderCount(); refreshBadge(); qcGo(0); }
  else if (act === 'reset' && q) { setAns(u.key, q.id, null); quizState.reveal = false; renderQC(); refreshHeaderCount(); refreshBadge(); }
  else if (act === 'concept' && q) openSheet(`§${q.ref} ${u.sections.get(String(q.ref))?.title || ''}`, conceptHTML(u, q.ref));
  else if (act === 'flag' && q) { const k = `${u.base || u.key}|${q.id}`; if (store.flags[k]) delete store.flags[k]; else store.flags[k] = 1; save(); b.setAttribute('aria-pressed', !!store.flags[k]); b.textContent = store.flags[k] ? '★' : '☆'; }
}
document.addEventListener('keydown', e => {
  if (!quizState || !$('#qc') || !$('#sheet').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.matches('input,textarea,select') || (e.target.closest('button,a') && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  const { list, u, cur } = quizState; const q = list[cur]; const shown = q && (ansOf(u.key, q.id) != null || quizState.reveal);
  if (/^[1-6]$/.test(e.key)) { if (q && +e.key <= q.choices.length && !shown) qcPick(+e.key); }
  else if (e.key === ' ' || e.key === 'Enter') { if (!q) return; if (shown) qcGo(cur + 1); else { quizState.reveal = true; quizState.anim = true; renderQC(); } }
  else if (e.key === 'ArrowRight') qcGo(cur + 1);
  else if (e.key === 'ArrowLeft') qcGo(cur - 1);
  else if (e.key === 'c' && q) openSheet(`§${q.ref} ${u.sections.get(String(q.ref))?.title || ''}`, conceptHTML(u, q.ref));
  else return;
  e.preventDefault();
});

/* ───────── 화면: 플래시카드 (앞면 = 빈칸 문장, 뒷면 = 정답) ─────────
   카드 기록: store.cards['<단원>|<카드id>'] = 1(알아요) | 2(헷갈려요). 형광펜 범위만 카드로 만든다(AUTHORING.md §3-2). */
const cardKey = (u, c) => `${u.key}|${c.id}`;
const cardOf = (u, c) => store.cards[cardKey(u, c)];
function cardStats(u) {
  let known = 0, unsure = 0; for (const c of u.cards) { const v = cardOf(u, c); if (v === 1) known++; else if (v === 2) unsure++; }
  return { known, unsure, total: u.cards.length, todo: u.cards.length - known - unsure };
}
// 앞면의 빈칸 자리에 정답을 형광펜으로 채운 문장 (빈칸이 ㉠㉡ 이면 라벨도 같이 보여 준다)
function cardBack(c) {
  const ans = [].concat(c.answer); let k = 0;
  return md(c.front.replace(/\{(빈칸|[㉠-㉭])\}/g, (_, l) => `==${l === '빈칸' ? '' : l + ' '}${ans[k++] ?? ''}==`));
}
const shuffled = a => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };
let cardState = null;
function cardsHref(u, { only = 'all', shuffle = false, ref = '' } = {}) {
  const p = new URLSearchParams(); if (only !== 'all') p.set('only', only); if (shuffle) p.set('shuffle', '1'); if (ref) p.set('ref', ref);
  const q = p.toString(); return `#/${u.cid}/${u.uid}/cards${q ? '?' + q : ''}`;
}
async function viewCards(u, params) {
  setCrumbs([{ t: u.course.title + (u.course.badge ? ` ⚠ ${u.course.badge}` : ''), href: '#/' }, { t: u.data.title, href: `#/${u.cid}/${u.uid}/read` }, { t: '플래시카드' }]);
  document.title = u.data.title + ' · 플래시카드';
  remember(u, 'cards', `#/${u.cid}/${u.uid}/cards`);
  if (!u.cards.length) { main.innerHTML = `<div class="wrap">${unitHead(u, 'cards')}<p class="empty">이 단원에는 플래시카드가 없어요.</p></div>`; return; }
  const only = ['unsure', 'todo'].includes(params.get('only')) ? params.get('only') : 'all';
  const shuffle = params.get('shuffle') === '1'; const ref = params.get('ref') || '';
  const inRef = c => !ref || String(c.ref) === ref || String(c.ref).startsWith(ref + '.');
  let list = u.cards.filter(inRef);
  if (only === 'unsure') list = list.filter(c => cardOf(u, c) === 2);
  if (only === 'todo') list = list.filter(c => cardOf(u, c) == null);
  if (shuffle) list = shuffled(list);
  // 전체 보기에서는 아직 표시하지 않은 첫 카드부터 이어서 시작
  const start = only === 'all' && !shuffle ? Math.max(0, list.findIndex(c => cardOf(u, c) == null)) : 0;
  cardState = { u, list, i: start, flipped: false, only, shuffle, ref, anim: false };
  const st = cardStats(u);
  const secOpts = u.flat.map(s => { const n = u.cards.filter(c => String(c.ref) === String(s.id) || String(c.ref).startsWith(s.id + '.')).length; return n ? `<option value="${esc(s.id)}" ${s.id === ref ? 'selected' : ''}>${'  '.repeat(s.depth)}§${esc(s.id)} ${esc(s.title)} (${n})</option>` : ''; }).join('');
  main.innerHTML = `<div class="wrap">${unitHead(u, 'cards')}
    <div class="toolbar fc-tools">
      <div class="seg" id="fcOnly" role="group" aria-label="카드 범위">
        <button data-only="all" aria-pressed="${only === 'all'}">전체 <small>${u.cards.filter(inRef).length}</small></button>
        <button data-only="unsure" aria-pressed="${only === 'unsure'}">헷갈려요 <small>${st.unsure}</small></button>
        <button data-only="todo" aria-pressed="${only === 'todo'}">안 본 카드 <small>${st.todo}</small></button></div>
      <select class="fc-sec" id="fcSec" aria-label="범위 선택"><option value="">전체 범위</option>${secOpts}</select>
      <button class="btn sm" id="fcShuffle" aria-pressed="${shuffle}">섞기</button>
      <span class="grow"></span><span class="kbd"><kbd>Space</kbd> 뒤집기 · <kbd>1</kbd> 헷갈려요 · <kbd>2</kbd> 알아요 · <kbd>←</kbd><kbd>→</kbd> 이동</span></div>
    <div class="fc-wrap" id="fc"></div></div>`;
  const go = o => { location.hash = cardsHref(u, { only, shuffle, ref, ...o }); };
  $('#fcOnly').addEventListener('click', e => { const b = e.target.closest('[data-only]'); if (b) go({ only: b.dataset.only }); });
  $('#fcSec').addEventListener('change', e => go({ ref: e.target.value }));
  $('#fcShuffle').addEventListener('click', () => go({ shuffle: !shuffle }));
  $('#fc').addEventListener('click', onCardClick);
  renderCard();
}
function renderCard() {
  const s = cardState, el = $('#fc'); if (!el) return; const { u, list, i, flipped } = s; const st = cardStats(u); const n = list.length;
  if (!n) { el.innerHTML = `<p class="empty">${s.only === 'unsure' ? '헷갈린 카드가 없어요. 잘하고 있어요!' : s.only === 'todo' ? '안 본 카드가 없어요. 한 바퀴 다 돌았어요.' : '카드가 없어요.'}</p>`; return; }
  if (i >= n) {
    const k = list.filter(c => cardOf(u, c) === 1).length, w = list.filter(c => cardOf(u, c) === 2).length;
    el.innerHTML = `<div class="fc-done"><h2>${w ? '한 바퀴 끝!' : '전부 알아요 🎉'}</h2><p class="fc-sum"><span class="ok"><small>알아요</small><b>${k}</b></span><span class="no"><small>헷갈려요</small><b>${w}</b></span><span><small>전체</small><b>${n}</b></span></p>
      <div class="btns">${w ? `<a class="btn primary" href="${cardsHref(u, { only: 'unsure', ref: s.ref })}">헷갈려요 ${w}장 다시 보기</a>` : ''}<button class="btn" data-fc="restart">처음부터 다시</button><a class="btn omr" href="#/${u.cid}/${u.uid}/quiz">문제 풀러 가기</a><button class="btn ghost" data-fc="clear">이 단원 카드 기록 지우기</button></div></div>`;
    return;
  }
  const c = list[i]; const v = cardOf(u, c); const sec = u.sections.get(String(c.ref));
  el.innerHTML = `<div class="fc-prog"><div class="fc-bar" role="progressbar" aria-label="카드 진행" aria-valuemin="0" aria-valuemax="${st.total}" aria-valuenow="${st.known + st.unsure}"><i class="ok" style="width:${st.known / st.total * 100}%"></i><i class="no" style="width:${st.unsure / st.total * 100}%"></i></div>
      <div class="fc-prog-row"><span class="fc-pos"><b>${i + 1}</b><em>/${n}</em></span><span class="ok">알아요 ${st.known}</span><span class="no">헷갈려요 ${st.unsure}</span></div></div>
    <div class="fc-card ${flipped ? 'is-back' : ''} ${s.anim ? 'anim' : ''}" id="fcCard" role="button" tabindex="0" aria-label="${flipped ? '정답 면. 누르면 앞면으로' : '빈칸 문장. 누르면 정답을 봐요'}">
      <div class="fc-tag"><span class="kind">${flipped ? '정답' : '빈칸 채우기'}</span><span>§${esc(c.ref)} ${esc(sec?.title || '')}</span>${v ? `<span class="fc-mark ${v === 1 ? 'ok' : 'no'}">${v === 1 ? '알아요' : '헷갈려요'}</span>` : ''}</div>
      <p class="fc-text">${flipped ? cardBack(c) : md(c.front)}</p>
      ${flipped && c.explanation ? `<p class="fc-note">${md(c.explanation)}</p>` : ''}
      ${flipped ? `<div class="fc-ref"><button class="btn sm" data-fc="concept">개념 보기 §${esc(c.ref)}</button></div>` : '<p class="fc-hint">카드를 누르면 정답이 보여요</p>'}</div>
    <div class="fc-actions">${flipped ? '<button class="btn fc-no" data-fc="unsure">헷갈려요</button><button class="btn fc-ok" data-fc="known">알아요</button>' : '<button class="btn primary fc-flip" data-fc="flip">정답 보기</button>'}</div>
    <div class="fc-nav"><button class="btn sm ghost" data-fc="prev" ${i ? '' : 'disabled'}>‹ 이전</button><button class="btn sm ghost" data-fc="next">건너뛰기 ›</button></div>`;
  s.anim = false;
}
function cardAct(act) {
  const s = cardState; if (!s) return; const { u, list } = s; const c = list[s.i];
  if (act === 'flip') { s.flipped = !s.flipped; s.anim = true; renderCard(); return; }
  if (act === 'restart') { s.i = 0; s.flipped = false; renderCard(); return; }
  if (act === 'clear') { if (!confirm('이 단원의 플래시카드 기록(알아요/헷갈려요)을 지울까요?')) return; for (const x of u.cards) delete store.cards[cardKey(u, x)]; save(); route(); return; }
  if (!c && act !== 'prev') return;
  if (act === 'known' || act === 'unsure') {
    store.cards[cardKey(u, c)] = act === 'known' ? 1 : 2; save();
    const t = $('.tabs a[aria-current] .count'); if (t) t.textContent = `${cardStats(u).known}/${u.cards.length}`;
    s.i++; s.flipped = false; renderCard();
  } else if (act === 'next') { s.i = Math.min(list.length, s.i + 1); s.flipped = false; renderCard(); }
  else if (act === 'prev') { s.i = Math.max(0, s.i - 1); s.flipped = false; renderCard(); }
  else if (act === 'concept') openSheet(`§${c.ref} ${u.sections.get(String(c.ref))?.title || ''}`, conceptHTML(u, c.ref));
}
function onCardClick(e) {
  const b = e.target.closest('[data-fc]'); if (b) { cardAct(b.dataset.fc); return; }
  if (e.target.closest('#fcCard')) cardAct('flip');
}
document.addEventListener('keydown', e => {
  if (!cardState || !$('#fc') || !$('#sheet').hidden || e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.matches('input,textarea,select') || (e.target.closest('button,a') && e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
  const { list, i, flipped } = cardState; if (!list.length) return;
  if (e.key === ' ' || e.key === 'Enter') { if (i < list.length) cardAct('flip'); }
  else if (e.key === '1' || e.key === '2') { if (i >= list.length) return; if (!flipped) cardAct('flip'); else cardAct(e.key === '1' ? 'unsure' : 'known'); }
  else if (e.key === 'ArrowRight') cardAct('next');
  else if (e.key === 'ArrowLeft') cardAct('prev');
  else if (e.key === 'c' && i < list.length) cardAct('concept');
  else return;
  e.preventDefault();
});

/* ───────── 화면: 답지·해설 ───────── */
async function viewKey(u, params) {
  setCrumbs([{ t: u.course.title + (u.course.badge ? ` ⚠ ${u.course.badge}` : ''), href: '#/' }, { t: u.data.title, href: `#/${u.cid}/${u.uid}/read` }, { t: '답지·해설' }]);
  document.title = u.data.title + ' · 답지';
  remember(u, 'key', `#/${u.cid}/${u.uid}/key`);
  const covered = params.get('show') !== '1';
  const base = `#/${u.cid}/${u.uid}`;
  main.innerHTML = `<div class="wrap">${unitHead(u, 'key')}
    <div class="toolbar"><button class="btn" id="cover" aria-pressed="${covered}">${covered ? '정답 가려둠 — 눌러서 보기' : '정답 보이는 중 — 눌러서 가리기'}</button><span class="kbd">가려둔 정답은 눌러서 하나씩 확인할 수 있어요</span></div>
    <div id="keywrap" class="${covered ? 'covered' : ''}">${u.data.sets.map(set => `<h2 class="key-set-title">${esc(set.title)}</h2>
      <div class="key-grid">${set.questions.map(q => { const a = ansOf(u.key, q.id); const cls = a == null ? '' : a === q.answer ? 'ok' : 'no'; return `<a class="key-cell ${cls}" href="#k-${esc(q.id)}" data-kq="${esc(q.id)}"><span>${q._n}</span><b>${CIRC[q.answer - 1]}</b></a>`; }).join('')}</div>
      <div class="key-list">${set.questions.map(q => `<article class="key-item" id="k-${esc(q.id)}"><h3><span>${q._n}.</span><span class="key-ans">${CIRC[q.answer - 1]} ${md(q.choices[q.answer - 1])}</span></h3>
        <p>${md(q.stem)}</p><p>${md(q.explanation)}</p>
        <div class="links"><a class="btn sm" href="${base}/quiz?set=${set.id}&q=${encodeURIComponent(q.id)}">문제로</a><button class="btn sm" data-concept="${esc(q.id)}">개념 §${esc(q.ref)}</button></div></article>`).join('')}</div>`).join('')}</div></div>`;
  $('#cover').onclick = () => { const p = new URLSearchParams(location.hash.split('?')[1] || ''); p.set('show', covered ? '1' : '0'); p.delete('q'); history.replaceState(null, '', location.hash.split('?')[0] + '?' + p); viewKey(u, p); };
  const kw = $('#keywrap');
  kw.addEventListener('click', e => {
    const peek = e.target.closest('b, .key-ans'); if (kw.classList.contains('covered') && peek) { peek.classList.toggle('peek'); e.preventDefault(); return; }
    const cb = e.target.closest('[data-concept]'); if (cb) { const q = u.qs.get(cb.dataset.concept); openSheet(`§${q.ref} ${u.sections.get(String(q.ref))?.title || ''}`, conceptHTML(u, q.ref)); }
    const cell = e.target.closest('.key-cell'); if (cell) { e.preventDefault(); document.getElementById('k-' + cell.dataset.kq).scrollIntoView({ block: 'center' }); }
  });
  if (params.get('q')) { const el = document.getElementById('k-' + params.get('q')); if (el) { el.scrollIntoView({ block: 'center' }); el.classList.add('flash'); const b = $('.key-ans', el); if (covered) b?.classList.add('peek'); } }
}

/* ───────── 화면: 오답노트 ───────── */
function reviewCard(u, q) {
  const a = ansOf(u.key, q.id);
  return `<article class="q" data-qid="${esc(q.id)}" data-ukey="${esc(u.key)}"><div class="q-top"><span class="q-no">${esc(q._set.title)} ${q._n}번</span><span class="q-state bad">내 답 ${CIRC[a - 1]}</span></div>
  <p class="stem">${md(q.stem)}</p>
  <div class="explain"><b class="ans">정답 ${CIRC[q.answer - 1]} ${md(q.choices[q.answer - 1])}</b><p>내가 고른 답: ${CIRC[a - 1]} ${md(q.choices[a - 1])}</p><p>${md(q.explanation)}</p></div>
  <div class="q-actions"><button class="btn sm" data-r="concept">개념 보기 §${esc(q.ref)}</button><a class="btn sm" href="#/${u.cid}/${u.uid}/quiz?set=${q._set.id}&q=${encodeURIComponent(q.id)}">다시 풀기</a><button class="btn sm ghost" data-r="clear">오답에서 지우기</button></div></article>`;
}
async function viewReview(u) {
  setCrumbs([{ t: u.course.title + (u.course.badge ? ` ⚠ ${u.course.badge}` : ''), href: '#/' }, { t: u.data.title, href: `#/${u.cid}/${u.uid}/read` }, { t: '오답노트' }]);
  document.title = u.data.title + ' · 오답노트'; remember(u, 'review', `#/${u.cid}/${u.uid}/review`);
  const wrong = [...u.qs.values()].filter(q => { const a = ansOf(u.key, q.id); return a != null && a !== q.answer; });
  const rl = (store.retry[u.key] || []).filter(id => u.qs.has(id)); const resumeDone = rl.filter(id => ansOf(u.key + '#retry', id) != null).length; const resume = rl.length > 0 && resumeDone < rl.length;
  main.innerHTML = `<div class="wrap">${unitHead(u, 'review')}
    <div class="toolbar">${wrong.length ? `<button class="btn primary" id="retryNew">새로 풀기 · ${wrong.length}문제 <small>(풀이 칸 비움)</small></button>` : ''}${resume ? `<a class="btn" href="#/${u.cid}/${u.uid}/quiz?only=retry">이어서 풀기 <small>${resumeDone}/${rl.length}</small></a>` : ''}${wrong.length ? `<a class="btn ghost" href="#/${u.cid}/${u.uid}/quiz?only=wrong">풀이 기록 보며 다시 풀기</a>` : ''}</div>
    <div class="qlist" id="rv">${wrong.length ? wrong.map(q => reviewCard(u, q)).join('') : '<p class="empty">틀린 문제가 없어요. 문제풀이에서 풀어 보면 여기에 쌓입니다.</p>'}</div></div>`;
  bindReview(u);
  $('#retryNew')?.addEventListener('click', () => {
    const ids = wrong.map(q => q.id); store.retry[u.key] = ids; ids.forEach(id => delete store.answers[`${u.key}#retry|${id}`]); save();
    location.hash = `#/${u.cid}/${u.uid}/quiz?only=retry`;
  });
}
function bindReview(u) {
  $('#rv')?.addEventListener('click', e => {
    const b = e.target.closest('[data-r]'); if (!b) return; const card = b.closest('.q'); const uu = unitCache.get(card.dataset.ukey) || u; const q = uu.qs.get(card.dataset.qid);
    if (b.dataset.r === 'concept') openSheet(`§${q.ref} ${uu.sections.get(String(q.ref))?.title || ''}`, conceptHTML(uu, q.ref));
    if (b.dataset.r === 'clear') {
      setAns(uu.key, q.id, null);
      if (store.retry[uu.key]) store.retry[uu.key] = store.retry[uu.key].filter(id => id !== q.id);
      save(); const y = scrollY; route().then(() => scrollTo(0, y)); toast('오답노트에서 지웠어요');
    }
  });
}
async function viewAllReview() {
  setCrumbs([{ t: '홈', href: '#/' }, { t: '전체 오답노트' }]); document.title = '전체 오답노트';
  const seq = routeSeq; const all = await loadAllUnits(); if (seq !== routeSeq) return;
  updateBadge(all);
  const groups = all.map(u => ({ u, w: [...u.qs.values()].filter(q => { const a = ansOf(u.key, q.id); return a != null && a !== q.answer; }) })).filter(g => g.w.length);
  main.innerHTML = `<div class="wrap"><div class="hero"><div><h1>전체 오답노트</h1><p>모든 단원에서 틀린 문제를 모았어요.</p></div></div>
    <div id="rv" class="review-group">${groups.length ? groups.map(g => `<h2>${esc(g.u.data.title)} · ${g.w.length}문제</h2><div class="qlist">${g.w.map(q => reviewCard(g.u, q)).join('')}</div>`).join('') : '<p class="empty">틀린 문제가 없어요.</p>'}</div></div>`;
  bindReview();
}

/* ───────── 설정 ───────── */
$('#settingsBtn').onclick = () => {
  const s = store.settings;
  openSheet('설정', `<div class="set-row"><div><p><b>화면 테마</b></p></div><div class="seg" id="sTheme">${[['auto', '자동'], ['light', '밝게'], ['dark', '어둡게']].map(([v, t]) => `<button data-v="${v}" aria-pressed="${s.theme === v}">${t}</button>`).join('')}</div></div>
  <div class="set-row"><div><p><b>글자 크기</b></p></div><div class="seg" id="sFs">${[[.92, '작게'], [1, '보통'], [1.12, '크게'], [1.25, '더 크게']].map(([v, t]) => `<button data-v="${v}" aria-pressed="${s.fs === v}">${t}</button>`).join('')}</div></div>
  <div class="set-row"><div><p><b>학습 모드에서 바로 채점</b><small>끄면 선택만 하고 답지·오답노트에서 확인해요</small></p></div><div class="seg" id="sIn">${[[true, '켜기'], [false, '끄기']].map(([v, t]) => `<button data-v="${v}" aria-pressed="${s.instant === v}">${t}</button>`).join('')}</div></div>
  <div class="set-row"><div><p><b>학습 기록</b><small>이 브라우저에만 저장돼요. 기기를 바꾸면 따로 쌓입니다.</small></p></div><div><button class="btn sm" id="sExp">내보내기</button> <button class="btn sm" id="sRst">모두 지우기</button></div></div>`);
  const bind = (id, key, parse) => $(id).addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; store.settings[key] = parse(b.dataset.v); save(); applySettings(); $$('button', $(id)).forEach(x => x.setAttribute('aria-pressed', x === b)); if (key === 'instant') toast('다음 문제부터 적용돼요'); });
  bind('#sTheme', 'theme', v => v); bind('#sFs', 'fs', Number); bind('#sIn', 'instant', v => v === 'true');
  $('#sExp').onclick = () => { const blob = new Blob([JSON.stringify(store, null, 1)], { type: 'application/json' }); const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'study-hub-progress.json'; a.click(); };
  $('#sRst').onclick = () => { if (confirm('풀이 기록, 오답, ★ 표시, 플래시카드 기록을 모두 지웁니다. 설정은 유지돼요.')) { store.answers = {}; store.flags = {}; store.retry = {}; store.cards = {}; store.last = null; save(); closeSheet(); route(); toast('기록을 지웠어요'); } };
};

/* ───────── 아이디 로그인 · 진도 동기화 (비번 없음, 선택 기능) ─────────
   로그인하지 않으면 예전처럼 이 브라우저에만 저장된다. 아이디를 입력하면 진도(answers/flags/retry/cards/last)를
   Firebase Realtime Database(REST)에 올려 기기 간 동기화한다. 설정(테마 등)은 기기별로 둔다. */
const SYNC_URL = 'https://rigidstudyhub-default-rtdb.asia-southeast1.firebasedatabase.app';
const UID_KEY = 'rsh:uid', ID_RE = /^[0-9A-Za-z가-힣_-]{1,20}$/;
const syncOn = !!SYNC_URL;
const cookieGet = () => (document.cookie.match(/(?:^|; )rsh_uid=([^;]*)/) || [])[1];
const readUid = () => { let v = null; try { v = localStorage.getItem(UID_KEY); } catch {} if (!v) { try { v = decodeURIComponent(cookieGet() || ''); } catch {} } return v && ID_RE.test(v) ? v : null; };
const writeUid = v => {
  try { v ? localStorage.setItem(UID_KEY, v) : localStorage.removeItem(UID_KEY); } catch {}
  document.cookie = v ? `rsh_uid=${encodeURIComponent(v)}; max-age=31536000; path=/; samesite=lax` : 'rsh_uid=; max-age=0; path=/';
};
let uid = readUid(), syncState = 'idle', pushTimer = null, lastT = 0, pulling = false;
const uurl = (id, sub = '') => `${SYNC_URL}/users/${encodeURIComponent(id)}${sub}.json`;
// Firebase 키에는 / . # $ [ ] 를 쓸 수 없어서 서버에 올릴 때만 %XX 로 바꾼다
const kEnc = k => k.replace(/[%\/.#$\[\]]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0'));
const kDec = k => k.replace(/%(25|2F|2E|23|24|5B|5D)/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
const mapK = (o, f) => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [f(k), v]));
const pack = () => ({ answers: mapK(store.answers, kEnc), flags: mapK(store.flags, kEnc), retry: mapK(store.retry, kEnc), cards: mapK(store.cards, kEnc), last: store.last });
const unpack = d => ({ ...d, answers: mapK(d?.answers, kDec), flags: mapK(d?.flags, kDec), retry: mapK(d?.retry, kDec), cards: mapK(d?.cards, kDec) });
const localPack = () => ({ answers: store.answers, flags: store.flags, retry: store.retry, cards: store.cards, last: store.last });
function setSyncState(st) { syncState = st; const b = $('#loginBtn'); if (b) { b.dataset.state = uid ? st : 'off'; b.title = uid ? `${uid} · ${({ ok: '동기화됨', busy: '동기화 중…', err: '동기화 실패 (이 기기엔 저장됨)', idle: '로그인됨' })[st]}` : '로그인 (진도 동기화)'; } }
function schedulePush() { if (!uid || !syncOn) return; clearTimeout(pushTimer); pushTimer = setTimeout(() => push(), 300); } // 문제 하나 풀 때마다 거의 즉시 올린다
let pushing = false, dirty = false;
async function push(keep = false) {
  if (!uid || !syncOn) return; clearTimeout(pushTimer); pushTimer = null;
  if (pushing) { dirty = true; return; } // 전송 중이면 끝난 뒤 최신 상태로 한 번 더
  pushing = true; setSyncState('busy');
  const t = Date.now();
  try {
    const r = await fetch(uurl(uid), { method: 'PATCH', keepalive: keep, body: JSON.stringify({ data: pack(), t }) });
    if (!r.ok) { console.warn('sync push', r.status, await r.text()); throw 0; } lastT = t; setSyncState('ok');
  } catch { setSyncState('err'); }
  pushing = false; if (dirty) { dirty = false; push(keep); }
}
const mergeStores = (remote, local) => {
  const out = { answers: { ...(remote.answers || {}), ...local.answers }, flags: { ...(remote.flags || {}), ...local.flags }, retry: { ...(remote.retry || {}) }, cards: { ...(remote.cards || {}), ...(local.cards || {}) }, last: local.last || remote.last || null };
  for (const [k, v] of Object.entries(local.retry || {})) out.retry[k] = [...new Set([...(out.retry[k] || []), ...v])];
  return out;
};
const applyRemote = d => { const n = normalize({ ...d, settings: store.settings }); Object.assign(store, { answers: n.answers, flags: n.flags, retry: n.retry, cards: n.cards, last: n.last }); try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} };
async function pull(first = false) { // first: 로그인 직후 → 로컬과 병합, 이후: 서버가 더 새로우면 그대로 가져옴
  if (!uid || !syncOn || pulling) return false; pulling = true; setSyncState('busy');
  try {
    const r = await fetch(uurl(uid)); if (!r.ok) throw 0; const j = await r.json(); pulling = false;
    if (!j) { await push(); return true; } // 신규 가입: 지금 진도를 올린다
    if (first) { applyRemote(mergeStores(unpack(j.data || {}), localPack())); await push(); return true; }
    if ((j.t || 0) > lastT) { lastT = j.t || 0; applyRemote(unpack(j.data || {})); setSyncState('ok'); return true; }
    setSyncState('ok'); return false;
  } catch { pulling = false; setSyncState('err'); return false; }
}
async function login(id) {
  id = id.trim(); if (!ID_RE.test(id)) { toast('아이디는 한글·영문·숫자·_- 20자까지예요'); return false; }
  uid = id; writeUid(id); lastT = 0; await pull(true); closeSheet(false); route(); toast(`${id} 로 동기화 중이에요`); return true;
}
function logout() { if (uid) push(true); uid = null; writeUid(null); lastT = 0; setSyncState('off'); }
async function listUsers() { const r = await fetch(`${SYNC_URL}/users.json?shallow=true`); if (!r.ok) throw 0; return Object.keys((await r.json()) || {}).sort(); }
async function openAccount() {
  const row = (id) => `<div class="set-row"><p><b>${esc(id)}</b>${id === uid ? ' <small style="display:inline">(나)</small>' : ''}</p><button class="btn sm" data-del="${esc(id)}">삭제</button></div>`;
  if (!syncOn) { openSheet('로그인', '<p class="empty" style="padding:24px 0">동기화 서버가 아직 설정되지 않았어요.<br><small>app.js 의 SYNC_URL 을 채우면 켜져요.</small></p>'); return; }
  const head = uid
    ? `<div class="set-row"><div><p><b>${esc(uid)}</b><small>로그인됨 · 진도가 자동으로 동기화돼요</small></p></div><div><button class="btn sm" id="aSync">지금 동기화</button> <button class="btn sm" id="aOut">로그아웃</button></div></div>`
    : `<form id="aForm" class="set-row" style="gap:8px"><div style="flex:1"><p><b>아이디만 입력하면 끝</b><small>없는 아이디면 바로 가입돼요. 비밀번호 없음 — 같은 아이디를 치면 누구나 같은 진도를 봐요.</small></p><input id="aId" class="id-input" maxlength="20" autocomplete="username" autocapitalize="off" placeholder="아이디" aria-label="아이디"></div><button class="btn primary" type="submit">시작</button></form>`;
  openSheet('로그인 · 진도 동기화', head + '<div id="aList"><p class="empty" style="padding:16px 0">계정 목록 불러오는 중…</p></div>');
  $('#aForm')?.addEventListener('submit', e => { e.preventDefault(); login($('#aId').value); });
  $('#aOut')?.addEventListener('click', () => { logout(); closeSheet(false); route(); toast('로그아웃했어요'); });
  $('#aSync')?.addEventListener('click', async () => { await push(); await pull(); route(); toast(syncState === 'err' ? '동기화 실패' : '동기화했어요'); });
  $('#aList').addEventListener('click', async e => {
    const b = e.target.closest('[data-del]'); if (!b) return; const id = b.dataset.del;
    if (!confirm(`아이디 "${id}" 와 저장된 진도를 삭제할까요? 되돌릴 수 없어요.`)) return;
    try { const r = await fetch(uurl(id), { method: 'DELETE' }); if (!r.ok) throw 0; if (id === uid) { logout(); closeSheet(false); route(); } else b.closest('.set-row').remove(); toast('삭제했어요'); } catch { toast('삭제 실패'); }
  });
  try { const ids = await listUsers(); if ($('#aList')) $('#aList').innerHTML = `<h3 style="margin:16px 0 0;font-size:.95em">등록된 아이디 ${ids.length}개</h3>` + (ids.map(row).join('') || '<p class="empty" style="padding:16px 0">아직 없어요.</p>'); }
  catch { if ($('#aList')) $('#aList').innerHTML = '<p class="empty" style="padding:16px 0">목록을 불러오지 못했어요.</p>'; }
}
document.addEventListener('visibilitychange', async () => {
  if (!uid) return;
  if (document.visibilityState === 'hidden') { if (pushTimer) push(true); }
  else if (await pull()) route();
});
addEventListener('pagehide', () => { if (pushTimer) push(true); });

/* ───────── 모두의 진도 · 문제별 정답률 (동기화된 모든 아이디를 읽는다) ───────── */
let allUsers = null, allAt = 0;
async function getAllUsers(force = false) {
  if (!syncOn) return null;
  if (!force && allUsers && Date.now() - allAt < 60000) return allUsers;
  try { const r = await fetch(`${SYNC_URL}/users.json`); if (!r.ok) throw 0; allUsers = (await r.json()) || {}; allAt = Date.now(); } catch {}
  return allUsers;
}
let rateMap = null;
function buildRates() {
  rateMap = new Map();
  for (const u of Object.values(allUsers || {})) for (const [k, v] of Object.entries(unpack(u?.data || {}).answers)) {
    if (k.includes('#')) continue; // 오답 재풀이 기록 제외
    (rateMap.get(k) || rateMap.set(k, []).get(k)).push(v);
  }
}
let paintQueued = false;
function paintRates() {
  paintQueued = false; if (!rateMap) return;
  for (const el of $$('.q-rate:empty')) {
    const picks = rateMap.get(el.dataset.k); if (!picks?.length) continue;
    const ok = picks.filter(v => v === +el.dataset.a).length;
    el.textContent = `정답률 ${Math.round(ok / picks.length * 100)}% · ${picks.length}명`;
  }
}
new MutationObserver(() => { if (!paintQueued) { paintQueued = true; queueMicrotask(paintRates); } }).observe(main, { childList: true, subtree: true });
async function loadRates() { if (await getAllUsers()) { buildRates(); paintRates(); } }

async function viewPeople() {
  setCrumbs([{ t: '홈', href: '#/' }, { t: '모두의 진도' }]); document.title = '모두의 진도';
  const seq = routeSeq;
  if (!syncOn) { main.innerHTML = '<div class="wrap"><p class="empty">동기화 서버가 설정되지 않았어요.</p></div>'; return; }
  const [users, units] = await Promise.all([getAllUsers(true), loadAllUnits()]); if (seq !== routeSeq) return;
  if (!users) { main.innerHTML = '<div class="wrap"><p class="empty">불러오지 못했어요.<br><br><a class="btn" href="#/people">다시 시도</a></p></div>'; return; }
  buildRates();
  const rows = Object.entries(users).map(([id, v]) => {
    const ans = unpack(v?.data || {}).answers; let done = 0, ok = 0;
    const per = units.map(u => { let d = 0, o = 0; for (const q of u.qs.values()) { const a = ans[`${u.key}|${q.id}`]; if (a != null) { d++; if (a === q.answer) o++; } } done += d; ok += o; return { u, d, o }; });
    return { id, t: v?.t || 0, done, ok, per };
  }).sort((a, b) => b.done - a.done || b.ok - a.ok);
  const total = units.reduce((a, u) => a + u.qs.size, 0);
  const ago = t => { if (!t) return ''; const m = Math.max(0, Math.round((Date.now() - t) / 60000)); return m < 1 ? '방금' : m < 60 ? `${m}분 전` : m < 1440 ? `${Math.round(m / 60)}시간 전` : `${Math.round(m / 1440)}일 전`; };
  main.innerHTML = `<div class="wrap"><div class="hero"><div><h1>모두의 진도</h1><p>로그인해서 동기화한 아이디만 보여요 · 총 ${total}문제</p></div></div>
  ${rows.length ? rows.map(r => `<details class="ppl"${r.id === uid ? ' open' : ''}><summary><b>${esc(r.id)}</b>${r.id === uid ? ' <small>(나)</small>' : ''}
    <span class="ppl-sum">${r.done}/${total}문제 · 정답률 ${r.done ? Math.round(r.ok / r.done * 100) : 0}%${r.t ? ' · ' + ago(r.t) : ''}</span>
    <span class="sb-bar ppl-bar"><i class="ok" style="width:${r.ok / (total || 1) * 100}%"></i><i class="no" style="width:${(r.done - r.ok) / (total || 1) * 100}%"></i></span></summary>
    <ul>${r.per.map(x => `<li><a href="#/${x.u.cid}/${x.u.uid}/quiz">${esc(x.u.course.title)} · ${esc(x.u.data.title)}</a><span>${x.d}/${x.u.qs.size} · ${x.d ? Math.round(x.o / x.d * 100) : 0}%</span></li>`).join('')}</ul></details>`).join('') : '<p class="empty">아직 동기화한 사람이 없어요.</p>'}</div>`;
}

/* ───────── 라우터 ───────── */
async function route() {
  const my = ++routeSeq;
  const [path, qs] = (location.hash.slice(1) || '/').split('?'); const params = new URLSearchParams(qs || '');
  const seg = path.split('/').filter(Boolean);
  main.innerHTML = '<p class="loading">불러오는 중…</p>';
  try {
    if (!seg.length) await viewHome();
    else if (seg[0] === 'review') await viewAllReview();
    else if (seg[0] === 'people') await viewPeople();
    else {
      const u = await getUnit(seg[0], seg[1]); if (my !== routeSeq) return; const tab = seg[2] || 'read';
      if (tab === 'read') await viewRead(u, params);
      else if (tab === 'cards') await viewCards(u, params);
      else if (tab === 'quiz') await viewQuiz(u, params);
      else if (tab === 'key') await viewKey(u, params);
      else if (tab === 'review') await viewReview(u);
      else await viewRead(u, params);
      refreshBadge();
    }
    if (!params.get('s') && !params.get('q')) window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
    if (seg[0] !== 'people') loadRates();
  } catch (err) {
    if (my !== routeSeq) return;
    main.innerHTML = `<div class="wrap"><p class="empty">${esc(err.message)}<br><br><a class="btn" href="#/">홈으로</a></p></div>`;
  }
}
window.addEventListener('hashchange', () => { if (!$('#sheet').hidden) closeSheet(false); route(); });
addEventListener('storage', e => { if (e.key !== KEY || !e.newValue) return; try { store = normalize(JSON.parse(e.newValue)); applySettings(); } catch {} });
applySettings();
$('#loginBtn').onclick = openAccount;
$('#peopleBtn').hidden = !syncOn;
setSyncState(uid ? 'idle' : 'off');
route();
if (uid) pull(true).then(ch => { if (ch) route(); });
