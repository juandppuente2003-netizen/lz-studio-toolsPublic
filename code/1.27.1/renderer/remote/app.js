// LZ Nest · control desde el celular (misma red Wi-Fi). Solo manda órdenes a la PC: la PC decide y mueve la K40.
const $ = (id) => document.getElementById(id);
const el = (tag, cls = '', text = '') => { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; };
const hashKey = new URLSearchParams(location.hash.slice(1)).get('k');
if (hashKey) { try { localStorage.setItem('lzk', hashKey); } catch {} history.replaceState(null, '', location.pathname); }
const key = hashKey || (() => { try { return localStorage.getItem('lzk'); } catch { return null; } })();
let S = null, es = null, lastLive = null, tab = 'estado', snapTimer = 0, imgKind = 'view', step = 5, retry = 0;
const fmt = (n, d = 1) => (Math.round(n * 10 ** d) / 10 ** d).toString();
const money = (n) => '$' + (Number(n) || 0).toLocaleString('es-MX', {minimumFractionDigits: 2, maximumFractionDigits: 2});

function banner(text, kind = '', ms = 0) {
  const b = $('banner'); b.textContent = text; b.className = 'banner ' + kind; b.hidden = !text;
  clearTimeout(banner.t); if (ms) banner.t = setTimeout(() => { b.hidden = true; }, ms);
}
async function api(path, opts = {}) {
  const r = await fetch(path, {...opts, headers: {'x-lz-key': key || '', ...(opts.headers || {})}, cache: 'no-store'});
  if (r.status === 401) { pairScreen(); throw new Error('Código incorrecto'); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || `Error ${r.status}`);
  return j;
}
const cmd = (body) => api('/api/cmd', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify(body)});
async function act(body, okText) {
  try { const r = await cmd(body); if (okText || r.note) banner(r.note || okText, 'ok', 2800); return r; } catch (e) { banner(e.message, 'bad', 5000); return null; }
}
function pairScreen() { $('pair').hidden = false; $('app').hidden = true; $('tabs').hidden = true; $('project').textContent = 'Sin emparejar'; if (es) es.close(); }

function connect() {
  if (!key) { pairScreen(); return; }
  $('pair').hidden = true; $('app').hidden = false; $('tabs').hidden = false;
  if (es) es.close();
  es = new EventSource(`/api/events?k=${encodeURIComponent(key)}`);
  es.onmessage = (e) => { retry = 0; if (/^Sin conexión/.test($('banner').textContent)) banner(''); try { render(JSON.parse(e.data)); } catch (err) { console.error(err); } };
  es.onerror = () => {
    es.close();
    banner('Sin conexión con la PC · reintentando…', 'bad');
    fetch('/api/state', {headers: {'x-lz-key': key}}).then((r) => { if (r.status === 401) pairScreen(); }).catch(() => {});
    setTimeout(connect, Math.min(10000, 1000 * 2 ** retry++));
  };
}

/* ------------------------------------------------------------ pintar */
function render(s) {
  S = s;
  document.documentElement.dataset.brand = s.brand === 'cobre' ? 'cobre' : 'lz'; if (/^#[0-9a-f]{6}$/i.test(s.accent || '')) document.documentElement.style.setProperty('--hi', s.accent);
  const c = s.can || {};
  $('project').textContent = s.project || '';
  const pill = $('pill'); pill.querySelector('span').textContent = s.pill || '';
  const connected = !c.btnConnect && /conectad|listo|simulaci/i.test(`${s.conn} ${s.pill}`);
  pill.className = 'pill ' + (s.live ? 'busy' : connected ? 'ok' : /error|apagado/i.test(s.pill || '') ? 'bad' : '');
  $('conn').textContent = s.live ? (s.live.paused ? 'En pausa' : 'Trabajando') : s.conn || 'Máquina';
  $('connDetail').textContent = s.connDetail || '';
  $('msg').textContent = s.msg || '';
  $('progWrap').hidden = !s.live;
  if (s.live) { const p = Math.round(s.live.frac * 100); $('bar').style.width = p + '%'; $('pct').textContent = p + '%'; $('liveTxt').textContent = s.live.paused ? 'en pausa' : s.live.text; }
  if (lastLive && !s.live) { const cancel = /cancel/i.test(s.msg || ''); banner(cancel ? 'Trabajo cancelado.' : 'Trabajo terminado ✓', cancel ? 'warn' : 'ok', 15000); try { navigator.vibrate?.([200, 100, 200]); } catch {} }
  lastLive = s.live;
  for (const [id, k] of [['bStartConn', 'btnStartConnector'], ['bConnect', 'btnConnect'], ['bPause', 'btnPause'], ['bResume', 'btnResume'], ['bContinue', 'btnContinue'], ['bFrame', 'btnFrame'], ['bCancel', 'btnCancel']]) $(id).hidden = !c[k];
  // Iniciar: siempre visible; si no se puede, se dice por qué.
  const why = s.runWhy === 'off' ? 'Para iniciar cortes desde el celular, en la PC abre Láser › botón del celular 📱 y activa «Permitir iniciar cortes y confirmar avisos desde el celular». Se activa una sola vez.' : s.runWhy || '';
  $('bRun').hidden = !!s.live; $('bRun').disabled = !!why;
  $('runWhy').hidden = !why || !!s.live; $('runWhy').textContent = why;
  $('bQueue').hidden = !(c.btnQueue && s.sheets?.length > 1 && !s.live); $('bQueue').disabled = s.runWhy === 'off';
  // Aviso abierto en la PC
  $('pcModal').hidden = !s.modal;
  if (s.modal) {
    $('pmTitle').textContent = s.modal.title; $('pmText').textContent = s.modal.text;
    const k = JSON.stringify(s.modal.buttons) + s.allowRun;
    if ($('pmBtns').dataset.k !== k) {
      $('pmBtns').dataset.k = k;
      $('pmBtns').replaceChildren(...s.modal.buttons.map((b) => { const x = el('button', 'b ' + (b.kind || ''), b.label); x.disabled = b.kind === 'primary' && !s.allowRun; x.onclick = () => act({action: 'modal', value: b.value, kind: b.kind}); return x; }));
    }
  }
  // Hojas
  const sk = JSON.stringify(s.sheets) + s.cur + !!s.live;
  if ($('sheets').dataset.k !== sk) {
    $('sheets').dataset.k = sk;
    $('sheets').replaceChildren(...(s.sheets || []).map((h) => { const b = el('button', h.k === s.cur ? 'on' : '', `Hoja ${h.k + 1} · ${h.n}`); b.disabled = !!s.live; b.onclick = () => act({action: 'sheet', k: h.k}); return b; }));
  }
  $('sheetInfo').textContent = s.tray ? `${s.tray} en la bandeja` : '';
  $('estimate').textContent = s.estimate || '';
  // Cámara
  $('camBtn').disabled = !s.camera; $('camToggle').textContent = s.camOn ? 'Apagar cámara' : 'Encender cámara';
  // Mover y ubicar
  for (const b of document.querySelectorAll('[data-jog]')) b.disabled = !c.jogUp;
  $('bHome').disabled = !c.btnHome; $('bUnlock').disabled = !c.btnUnlock;
  $('headPos').textContent = s.head ? `Cabezal en X ${s.head[0].toFixed(1)} · Y ${s.head[1].toFixed(1)} mm` : 'Haz Home para que la app sepa dónde está el cabezal.';
  if (document.activeElement !== $('link')) $('link').checked = !!s.link?.on;
  $('linkNote').textContent = s.link?.on && s.link.note ? s.link.note : 'Con Home: las flechas mueven los dos; el láser queda en el punto que elijas abajo.';
  const pl = s.place || {};
  if (document.activeElement !== $('origin')) $('origin').value = pl.origin === 'current' ? 'current' : 'home';
  if (document.activeElement !== $('ref')) $('ref').value = pl.ref || '0,0';
  $('refWrap').hidden = true; // el cabezal marca siempre la esquina superior izquierda; el pad lleva el cabezal a otros puntos
  for (const b of document.querySelectorAll('#ppad .b')) b.disabled = !c.placePad;
  $('bPlaceHere').hidden = pl.origin !== 'current'; $('bPlaceHere').disabled = !c.placeHere;
  $('placeNote').textContent = pl.note || '';
  // Capas y opciones
  renderOps(s);
  const o = s.opts || {}, busy = !!s.live, setv = (id, v) => { if (document.activeElement !== $(id)) $(id).value = v; };
  setv('oKerf', fmt(o.kerf, 2)); setv('oTabsCount', o.tabsCount);
  for (const [id, v] of [['oTabs', o.tabs], ['oParts', o.engraveParts], ['oSmart', o.smartOrder], ['oRot', s.rotary?.on]]) { $(id).checked = !!v; $(id).disabled = busy; }
  $('rotDia').hidden = !s.rotary?.on; setv('oDia', fmt(s.rotary?.diameter || 0, 1));
  $('rotNote').textContent = s.rotary?.on ? `${s.rotary.type === 'chuck' ? 'Mandril' : 'Rodillos'} · factor Y ${s.rotary.scale}` : 'Para termos y vasos.';
  // Diseños
  renderParts(s);
  $('bNest').disabled = !!s.nesting || !s.parts?.length || busy; $('bNest').textContent = s.nesting ? 'Acomodando…' : s.tray ? `Acomodar (${s.tray} en la bandeja)` : 'Acomodar';
  $('ordDot').hidden = !s.pendingOrders;
}

let opsKey = '';
function renderOps(s) {
  const mat = $('mat'), mk = JSON.stringify(s.materials) + s.material;
  if (mat.dataset.k !== mk) { mat.dataset.k = mk; mat.replaceChildren(new Option('— Sin material —', ''), ...s.materials.map((m) => new Option(m.cat ? `${m.name} · ${m.cat}` : m.name, m.id))); mat.value = s.material; }
  $('bSaveMat').disabled = !s.material || !!s.live;
  const k = JSON.stringify(s.ops) + s.board + !!s.live;
  if (k === opsKey || document.activeElement?.closest?.('#ops')) return;
  opsKey = k;
  const DOT = {'op-grabado': 'black', 'op-marcado': 'blue', 'op-corte': 'red'};
  $('ops').replaceChildren(...s.ops.map((o) => {
    const card = el('div', 'card op'), h = el('div', 'op-h');
    const sw = el('label', 'sw'), ck = el('input'); ck.type = 'checkbox'; ck.checked = o.on; ck.disabled = !!s.live; ck.setAttribute('aria-label', `Enviar ${o.name}`); ck.onchange = () => act({action: 'op', id: o.id, field: 'on', value: ck.checked}); sw.append(ck, el('span'));
    h.append(el('span', 'dot ' + (DOT[o.id] || '')), el('b', '', o.name), el('small', '', o.count ? `${o.count} pzas` : 'sin piezas'), sw);
    const f = el('div', 'fields');
    const fld = (label, field, val, st, min, max) => {
      const w = el('div', 'fld'), box = el('div', 'stp'), inp = el('input'); inp.type = 'number'; inp.inputMode = 'decimal'; inp.value = val; inp.disabled = !!s.live;
      const send = () => act({action: 'op', id: o.id, field, value: Number(inp.value)});
      const mk2 = (t, d) => { const b = el('button', '', t); b.type = 'button'; b.disabled = !!s.live; b.onclick = () => { inp.value = String(Math.min(max, Math.max(min, Math.round((Number(inp.value) + d) * 10) / 10))); send(); }; return b; };
      inp.onchange = send; box.append(mk2('−', -st), inp, mk2('+', st)); w.append(el('small', '', label), box); return w;
    };
    f.append(fld('mm/s', 'speed', o.speed, o.id === 'op-grabado' ? 10 : 1, 1, 500), fld('Pasadas', 'passes', o.passes, 1, 1, 10));
    if (s.board === 'M3') f.append(fld('Potencia %', 'power', o.power, 1, 1, 100));
    card.append(h, f);
    return card;
  }));
}

let partsKey = '', thumbs = {};
async function loadThumbs() { try { const r = await cmd({action: 'parts'}); thumbs = Object.fromEntries(r.parts.map((p) => [p.id, p.svg])); partsKey = ''; if (S) renderParts(S); } catch {} }
function renderParts(s) {
  const k = JSON.stringify(s.parts) + !!s.live + !!s.nesting + Object.keys(thumbs).length;
  if (k === partsKey || document.activeElement?.closest?.('#parts')) return;
  partsKey = k;
  if (s.parts.some((p) => !(p.id in thumbs)) && tab === 'disenos') setTimeout(loadThumbs, 50);
  $('trayInfo').textContent = `${s.parts.length} diseño${s.parts.length === 1 ? '' : 's'}`;
  $('parts').replaceChildren(...(s.parts.length ? s.parts.map((p) => {
    const row = el('div', 'prt');
    if (thumbs[p.id]) { const im = el('img'); im.alt = ''; im.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(thumbs[p.id]); row.append(im); } else row.append(el('div', 'ph'));
    const t = el('div'); t.append(el('b', '', p.name), el('small', '', `${fmt(p.w)} × ${fmt(p.h)} mm`));
    const box = el('div', 'stp'), inp = el('input'); inp.type = 'number'; inp.inputMode = 'numeric'; inp.value = p.copies; inp.setAttribute('aria-label', `Copias de ${p.name}`);
    const lock = !!s.live || !!s.nesting; inp.disabled = lock;
    const send = () => act({action: 'copies', id: p.id, n: Number(inp.value)});
    const mk = (txt, d) => { const b = el('button', '', txt); b.type = 'button'; b.disabled = lock; b.onclick = () => { inp.value = String(Math.max(0, Math.min(500, Number(inp.value) + d))); send(); }; return b; };
    inp.onchange = send; box.append(mk('−', -1), inp, mk('+', 1));
    row.append(t, box); return row;
  }) : [el('p', 'muted small', 'No hay diseños en la PC. Manda uno desde arriba.')]));
}

/* ------------------------------------------------------------ biblioteca de materiales */
let libData = null, libCat = '';
async function openLibrary() {
  const r = await act({action: 'library'}); if (!r) return;
  libData = r.materials; libCat = ''; $('libQ').value = '';
  paintLibrary(); $('lib').showModal();
}
function paintLibrary() {
  const cats = ['', ...new Set(libData.map((m) => m.cat))];
  $('libCats').replaceChildren(...cats.map((c) => { const b = el('button', libCat === c ? 'on' : '', c || 'Todos'); b.onclick = () => { libCat = c; paintLibrary(); }; return b; }));
  const q = $('libQ').value.trim().toLowerCase();
  const items = libData.filter((m) => (!libCat || m.cat === libCat) && (!q || `${m.name} ${m.cat} ${m.notes}`.toLowerCase().includes(q)));
  const line = (label, v) => { const d = el('div', v?.off ? 'off' : ''); d.textContent = `${label}: ${!v ? '—' : v.off ? 'no se hace' : `${v.speed} mm/s · ${v.passes}× · ${v.power ?? '—'}%`}`; return d; };
  $('libList').replaceChildren(...(items.length ? items.map((m) => {
    const c = el('div', 'card mat' + (m.id === S?.material ? ' cur' : ''));
    const h = el('div', 'row-h'); h.append(el('b', '', m.name), el('small', 'muted', [m.thickness ? `${m.thickness} mm` : '', m.kerf ? `kerf ${m.kerf}` : ''].filter(Boolean).join(' · ')));
    const ops = el('div', 'ops'); ops.append(line('Grabado', m.ops?.raster), line('Marcado', m.ops?.engrave), line('Corte', m.ops?.cut));
    c.append(h, ops);
    if (m.notes) c.append(el('p', 'muted small', m.notes));
    const use = el('button', 'b ' + (m.id === S?.material ? '' : 'primary'), m.id === S?.material ? 'En uso' : 'Usar este material');
    use.disabled = m.id === S?.material || !!S?.live;
    use.onclick = async () => { if (await act({action: 'material', id: m.id}, `«${m.name}» cargado en la PC.`)) $('lib').close(); };
    c.append(use); return c;
  }) : [el('p', 'muted', 'Sin resultados.')]));
}
$('libQ').oninput = () => paintLibrary();
$('libClose').onclick = () => $('lib').close();
$('bLibrary').onclick = openLibrary;
$('bSaveMat').onclick = () => { if (confirm('¿Guardar las velocidades, potencias y kerf actuales en este material?')) act({action: 'saveMaterial'}, 'Guardado en el material.'); };

/* ------------------------------------------------------------ pedidos */
async function loadOrders() {
  const r = await act({action: 'orders'}); if (!r) return;
  const tag = (kind, text) => { const s = el('span', 'st-tag ' + kind); s.append(el('i'), document.createTextNode(text)); return s; };
  $('orders').replaceChildren(...(r.orders.length ? r.orders.map((o) => {
    const c = el('div', 'card ord'), h = el('div', 'row-h');
    h.append(el('b', '', `#${o.number} · ${o.client || 'sin nombre'}`), el('small', 'muted', o.due ? `entrega ${new Date(o.due + 'T12:00').toLocaleDateString('es-MX', {day: 'numeric', month: 'short'})}` : ''));
    const debt = Math.max(0, (o.price || 0) - (o.paid || 0));
    c.append(h, el('p', 'muted small', `${o.what || '—'} · ${o.qty || 1} pzas · ${money(o.price)}`), !o.price ? tag('', 'sin precio') : debt <= 0 ? tag('ok', 'pagado') : o.paid > 0 ? tag('warn', `anticipo · debe ${money(debt)}`) : tag('bad', `pendiente · ${money(debt)}`));
    const sel = el('select'); for (const x of r.states) sel.append(new Option(x, x)); sel.value = o.state; sel.setAttribute('aria-label', `Estado del pedido ${o.number}`);
    sel.onchange = () => act({action: 'orderState', number: o.number, state: sel.value}, 'Estado actualizado.');
    const paid = el('button', 'mini', 'Registrar pago'); paid.onclick = async () => { const v = prompt(`Total pagado del pedido #${o.number} (precio ${money(o.price)})`, String(o.paid || 0)); if (v === null) return; if (await act({action: 'orderPaid', number: o.number, paid: Number(v.replace(',', '.'))}, 'Pago registrado.')) loadOrders(); };
    const row = el('div', 'row-h'); row.append(sel, paid); c.append(row); return c;
  }) : [el('div', 'card', 'Aún no hay pedidos. Se crean en la PC (Pedidos).')]));
}

/* ------------------------------------------------------------ botones */
$('bPause').onclick = () => act({action: 'press', id: 'btnPause'}, 'Pausa pedida.');
$('bResume').onclick = () => act({action: 'press', id: 'btnResume'}, 'Reanudando…');
$('bContinue').onclick = () => act({action: 'press', id: 'btnContinue'}, 'Continuando…');
$('bFrame').onclick = () => act({action: 'press', id: 'btnFrame'}, 'Marco: el cabezal recorre el contorno con el láser apagado.');
$('bConnect').onclick = () => act({action: 'press', id: 'btnConnect'});
$('bStartConn').onclick = () => act({action: 'press', id: 'btnStartConnector'}, 'Iniciando el conector en la PC…');
$('bCancel').onclick = () => { if (confirm('¿Cancelar el trabajo en curso?')) act({action: 'press', id: 'btnCancel'}, 'Se pidió cancelar. Si no se detiene, usa el paro físico.'); };
$('bRun').onclick = () => { if (confirm(`¿Hay alguien junto a la máquina?\n\nSe va a cortar la hoja ${(S?.cur ?? 0) + 1} con lo que está en la PC.`)) act({action: 'run'}, 'Trabajo iniciado.'); };
$('bQueue').onclick = () => act({action: 'queue'});
$('bHome').onclick = () => act({action: 'press', id: 'btnHome'});
$('bUnlock').onclick = () => { if (confirm('¿Desbloquear el riel? Los motores quedan libres para mover el cabezal a mano y la app olvida la posición (luego haz Home).')) act({action: 'press', id: 'btnUnlock'}, 'Riel desbloqueado: mueve el cabezal a mano.'); };
$('link').onchange = () => act({action: 'link', value: $('link').checked}, $('link').checked ? 'Láser y diseño vinculados.' : 'Ya no se mueven juntos.');
for (const b of document.querySelectorAll('[data-jog]')) b.onclick = () => act({action: 'jog', dir: b.dataset.jog, step});
for (const b of document.querySelectorAll('#ppad .b')) b.onclick = () => act({action: 'place', f: b.dataset.f}, 'El cabezal va a ese punto del diseño (láser apagado).');
$('bPlaceHere').onclick = () => act({action: 'press', id: 'placeHere'}, 'Inicio fijado donde está el cabezal.');
$('origin').onchange = () => act({action: 'origin', value: $('origin').value});
$('ref').onchange = () => act({action: 'refPoint', value: $('ref').value});
$('steps').replaceChildren(...[0.5, 1, 5, 10, 50].map((v) => { const b = el('button', v === step ? 'on' : '', `${v} mm`); b.onclick = () => { step = v; for (const x of $('steps').children) x.classList.toggle('on', x === b); }; return b; }));
$('mat').onchange = () => act({action: 'material', id: $('mat').value}, 'Material cargado en la PC.');
$('bNest').onclick = () => act({action: 'nest'}, 'Acomodando en la PC…');
for (const [id, k] of [['oTabs', 'tabs'], ['oParts', 'engraveParts'], ['oSmart', 'smartOrder'], ['oRot', 'rotary']]) $(id).onchange = () => act({action: 'option', key: k, value: $(id).checked});
const OPT_INPUT = {kerf: 'oKerf', tabsCount: 'oTabsCount', diameter: 'oDia'};
for (const [k, id] of Object.entries(OPT_INPUT)) $(id).onchange = () => act({action: 'option', key: k, value: Number($(id).value)});
for (const b of document.querySelectorAll('[data-o]')) b.onclick = () => { const inp = $(OPT_INPUT[b.dataset.o]); inp.value = String(Math.max(0, Math.round((Number(inp.value) + Number(b.dataset.d)) * 100) / 100)); inp.dispatchEvent(new Event('change')); };
$('camToggle').onclick = () => act({action: 'camera', value: !S?.camOn});

// Enviar diseño
$('file').onchange = async () => {
  const f = $('file').files[0]; if (!f) return;
  if (f.size > 25 * 1024 * 1024) { $('sendMsg').textContent = 'El archivo pasa de 25 MB.'; return; }
  let name = f.name || 'foto.jpg'; if (!/\.(svg|png|jpe?g)$/i.test(name)) name += f.type === 'image/png' ? '.png' : '.jpg';
  $('sendMsg').textContent = `Enviando «${name}»…`;
  try { await api(`/api/upload?name=${encodeURIComponent(name)}`, {method: 'POST', body: f}); $('sendMsg').textContent = `Listo: «${name}» está en la PC. Revisa en la PC si pide tamaño o escala.`; banner('Diseño enviado a la PC ✓', 'ok', 4000); setTimeout(loadThumbs, 1500); }
  catch (e) { $('sendMsg').textContent = e.message; }
  $('file').value = '';
};

// Vista de la mesa o de la cámara (cada 2 s mientras Estado está abierto)
async function refreshSnap() {
  if (tab !== 'estado' || document.hidden) return;
  try {
    const r = await fetch(`/api/${imgKind}.jpg?k=${encodeURIComponent(key)}&t=${Date.now()}`, {cache: 'no-store'});
    if (!r.ok) { $('snapNote').textContent = (await r.json().catch(() => ({}))).error || 'Sin imagen.'; return; }
    const url = URL.createObjectURL(await r.blob()), img = $('snap'), old = img.src; img.src = url; img.hidden = false; if (old.startsWith('blob:')) URL.revokeObjectURL(old);
    $('snapNote').textContent = imgKind === 'view' ? 'La mesa de LZ Nest (se actualiza sola).' : 'Cámara de la cama.';
  } catch { $('snapNote').textContent = 'Sin conexión.'; }
}
for (const b of document.querySelectorAll('.seg button')) b.onclick = () => { if (b.disabled) return; imgKind = b.dataset.img; for (const x of document.querySelectorAll('.seg button')) x.classList.toggle('on', x === b); refreshSnap(); };

// Pestañas
function openTab(t) {
  tab = t;
  for (const x of document.querySelectorAll('.tabs button')) x.classList.toggle('on', x.dataset.tab === t);
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.dataset.pane !== t;
  clearInterval(snapTimer); if (t === 'estado') { refreshSnap(); snapTimer = setInterval(refreshSnap, 2000); }
  if (t === 'disenos') loadThumbs();
  if (t === 'pedidos') loadOrders();
  scrollTo(0, 0);
}
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => openTab(b.dataset.tab);
document.addEventListener('visibilitychange', () => { if (!document.hidden && (!es || es.readyState === 2)) connect(); });
connect();
openTab('estado');
