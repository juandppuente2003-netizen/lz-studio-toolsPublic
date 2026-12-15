// LZ Nest · control desde el celular (misma red Wi-Fi). Solo manda órdenes a la PC: la PC decide y mueve la K40.
const $ = (id) => document.getElementById(id);
const hashKey = new URLSearchParams(location.hash.slice(1)).get('k');
if (hashKey) { try { localStorage.setItem('lzk', hashKey); } catch {} history.replaceState(null, '', location.pathname); }
let key = hashKey || (() => { try { return localStorage.getItem('lzk'); } catch { return null; } })();
let S = null, es = null, lastLive = null, tab = 'estado', snapTimer = 0, imgKind = 'view', step = 5, retry = 0;

const show = (id, on) => { $(id).hidden = !on; };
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
  try { await cmd(body); if (okText) banner(okText, 'ok', 2500); } catch (e) { banner(e.message, 'bad', 5000); }
}

function pairScreen() { show('pair', true); show('app', false); show('tabs', false); $('project').textContent = 'Sin emparejar'; if (es) es.close(); }

function connect() {
  if (!key) { pairScreen(); return; }
  show('pair', false); show('app', true); show('tabs', true);
  if (es) es.close();
  es = new EventSource(`/api/events?k=${encodeURIComponent(key)}`);
  es.onmessage = (e) => { retry = 0; if (/^Sin conexión/.test($('banner').textContent)) banner(''); try { render(JSON.parse(e.data)); } catch {} };
  es.onerror = () => {
    es.close();
    banner('Sin conexión con la PC · reintentando…', 'bad');
    // ¿Es el código? Una consulta normal lo dice (401 → pantalla de emparejar).
    fetch('/api/state', {headers: {'x-lz-key': key}}).then((r) => { if (r.status === 401) pairScreen(); }).catch(() => {});
    setTimeout(connect, Math.min(10000, 1000 * 2 ** retry++));
  };
}

function render(s) {
  S = s;
  $('project').textContent = s.project || '';
  const pill = $('pill'); pill.querySelector('span').textContent = s.pill || '';
  const connected = !s.can?.btnConnect && /conectad|listo|simulaci/i.test(`${s.conn} ${s.pill}`);
  pill.className = 'pill ' + (s.live ? 'busy' : connected ? 'ok' : /error|apagado/i.test(s.pill || '') ? 'bad' : '');
  $('conn').textContent = s.live ? (s.live.paused ? 'En pausa' : 'Trabajando') : s.conn || 'Máquina';
  $('connDetail').textContent = s.connDetail || '';
  $('msg').textContent = s.msg || '';
  $('sheetInfo').textContent = `Hoja ${s.sheet?.n || 1} de ${s.sheet?.of || 1} · ${s.sheet?.pieces || 0} piezas${s.estimate ? ' · ' + s.estimate.slice(0, 120) : ''}`;
  show('progWrap', !!s.live);
  if (s.live) { const p = Math.round(s.live.frac * 100); $('bar').style.width = p + '%'; $('pct').textContent = p + '%'; $('liveTxt').textContent = s.live.paused ? 'en pausa' : s.live.text; }
  // Aviso de fin de trabajo.
  if (lastLive && !s.live) { banner(/cancel/i.test(s.msg || '') ? 'Trabajo cancelado.' : 'Trabajo terminado ✓', /cancel/i.test(s.msg || '') ? 'warn' : 'ok', 15000); try { navigator.vibrate?.([200, 100, 200]); } catch {} }
  lastLive = s.live;
  const c = s.can || {};
  for (const [id, k] of [['bStartConn', 'btnStartConnector'], ['bPause', 'btnPause'], ['bResume', 'btnResume'], ['bContinue', 'btnContinue'], ['bFrame', 'btnFrame'], ['bConnect', 'btnConnect'], ['bCancel', 'btnCancel']]) $(id).hidden = !c[k];
  $('bFrame').hidden = !c.btnFrame; $('bRun').hidden = !(c.btnRun && s.allowRun);
  $('runNote').textContent = c.btnRun && !s.allowRun ? 'Para iniciar cortes desde aquí, actívalo en la PC (Láser › botón del celular). Pausar y cancelar siempre funcionan.' : '';
  // Aviso abierto en la PC (p. ej. «Pon el material de la siguiente hoja»).
  show('pcModal', !!s.modal);
  if (s.modal) {
    $('pmTitle').textContent = s.modal.title; $('pmText').textContent = s.modal.text;
    const key2 = JSON.stringify(s.modal.buttons) + s.allowRun;
    if ($('pmBtns').dataset.k !== key2) {
      $('pmBtns').dataset.k = key2;
      $('pmBtns').replaceChildren(...s.modal.buttons.map((b) => { const x = document.createElement('button'); x.className = 'b ' + (b.kind || ''); x.textContent = b.label; x.disabled = b.kind === 'primary' && !s.allowRun; x.onclick = () => act({action: 'modal', value: b.value, kind: b.kind}); return x; }));
    }
  }
  // Mover
  for (const b of document.querySelectorAll('[data-jog]')) b.disabled = !c.jogUp;
  $('bHome').disabled = !c.btnHome;
  // Ubicar el diseño (esquinas y centro, como K40 Whisperer)
  const pl = s.place || {};
  if (document.activeElement !== $('origin')) $('origin').value = pl.origin === 'current' ? 'current' : 'home';
  if (document.activeElement !== $('ref')) $('ref').value = pl.ref || '0,0';
  $('refWrap').hidden = pl.origin !== 'current';
  for (const b of document.querySelectorAll('#ppad .b')) b.disabled = !c.placePad;
  $('bPlaceHere').hidden = pl.origin !== 'current'; $('bPlaceHere').disabled = !c.placeHere;
  $('placeNote').textContent = pl.note || '';
  $('bUnlock').disabled = !c.btnUnlock;
  if (document.activeElement !== $('link')) $('link').checked = !!s.link?.on;
  $('linkNote').textContent = s.link?.on && s.link.note ? s.link.note : 'Con Home: las flechas mueven los dos; el láser queda en el punto que elijas abajo.';
  $('headPos').textContent = s.head ? `Cabezal en X ${s.head[0].toFixed(1)} · Y ${s.head[1].toFixed(1)} mm` : 'Haz Home para que la app sepa dónde está el cabezal.';
  // Capas
  renderOps(s);
  $('camBtn').disabled = !s.camera;
}

let opsKey = '';
function renderOps(s) {
  const mat = $('mat'), mk = JSON.stringify(s.materials) + s.material;
  if (mat.dataset.k !== mk) {
    mat.dataset.k = mk; mat.replaceChildren(new Option('— Sin material —', ''), ...s.materials.map((m) => new Option(m.cat ? `${m.name} · ${m.cat}` : m.name, m.id))); mat.value = s.material;
  }
  const k = JSON.stringify(s.ops) + s.board + !!s.live;
  if (k === opsKey || document.activeElement?.closest?.('#ops')) return;
  opsKey = k;
  const DOT = {'op-grabado': 'black', 'op-marcado': 'blue', 'op-corte': 'red'};
  $('ops').replaceChildren(...s.ops.map((o) => {
    const card = document.createElement('div'); card.className = 'card op';
    const h = document.createElement('div'); h.className = 'op-h';
    const dot = document.createElement('span'); dot.className = 'dot ' + (DOT[o.id] || '');
    const nm = document.createElement('b'); nm.textContent = o.name;
    const cnt = document.createElement('small'); cnt.textContent = o.count ? `${o.count} pzas` : 'sin piezas';
    const sw = document.createElement('label'); sw.className = 'sw'; const ck = document.createElement('input'); ck.type = 'checkbox'; ck.checked = o.on; ck.disabled = !!s.live; ck.setAttribute('aria-label', `Enviar ${o.name}`); ck.onchange = () => act({action: 'op', id: o.id, field: 'on', value: ck.checked}); sw.append(ck, document.createElement('span'));
    h.append(dot, nm, cnt, sw);
    const f = document.createElement('div'); f.className = 'fields';
    const fld = (label, field, val, st, min, max) => {
      const w = document.createElement('div'); w.className = 'fld'; const sm = document.createElement('small'); sm.textContent = label;
      const box = document.createElement('div'); box.className = 'stp';
      const inp = document.createElement('input'); inp.type = 'number'; inp.inputMode = 'decimal'; inp.value = val; inp.disabled = !!s.live;
      const send = () => act({action: 'op', id: o.id, field, value: Number(inp.value)});
      const mk2 = (t, d) => { const b = document.createElement('button'); b.type = 'button'; b.textContent = t; b.disabled = !!s.live; b.onclick = () => { inp.value = String(Math.min(max, Math.max(min, Math.round((Number(inp.value) + d) * 10) / 10))); send(); }; return b; };
      inp.onchange = send;
      box.append(mk2('−', -st), inp, mk2('+', st)); w.append(sm, box); return w;
    };
    f.append(fld('mm/s', 'speed', o.speed, o.id === 'op-grabado' ? 10 : 1, 1, 500), fld('Pasadas', 'passes', o.passes, 1, 1, 10));
    if (s.board === 'M3') f.append(fld('Potencia %', 'power', o.power, 1, 1, 100));
    card.append(h, f);
    return card;
  }));
}

// Botones
$('bPause').onclick = () => act({action: 'press', id: 'btnPause'}, 'Pausa pedida.');
$('bResume').onclick = () => act({action: 'press', id: 'btnResume'}, 'Reanudando…');
$('bContinue').onclick = () => act({action: 'press', id: 'btnContinue'}, 'Continuando…');
$('bFrame').onclick = () => act({action: 'press', id: 'btnFrame'}, 'Marco: el cabezal recorre el contorno con el láser apagado.');
$('bConnect').onclick = () => act({action: 'press', id: 'btnConnect'});
$('bCancel').onclick = () => { if (confirm('¿Cancelar el trabajo en curso?')) act({action: 'press', id: 'btnCancel'}, 'Se pidió cancelar. Si no se detiene, usa el paro físico.'); };
$('bRun').onclick = () => { if (confirm('¿Hay alguien junto a la máquina?\n\nSe va a iniciar el corte con lo que está en la PC.')) act({action: 'run'}, 'Trabajo iniciado.'); };
$('bHome').onclick = () => act({action: 'press', id: 'btnHome'});
for (const b of document.querySelectorAll('[data-jog]')) b.onclick = () => act({action: 'jog', dir: b.dataset.jog, step});
$('steps').replaceChildren(...[0.5, 1, 5, 10, 50].map((v) => { const b = document.createElement('button'); b.textContent = `${v} mm`; b.className = v === step ? 'on' : ''; b.onclick = () => { step = v; for (const x of $('steps').children) x.classList.toggle('on', x === b); }; return b; }));
for (const b of document.querySelectorAll('#ppad .b')) b.onclick = () => act({action: 'place', f: b.dataset.f}, 'El cabezal va a ese punto del diseño (láser apagado).');
$('bPlaceHere').onclick = () => act({action: 'press', id: 'placeHere'}, 'Inicio fijado donde está el cabezal.');
$('origin').onchange = () => act({action: 'origin', value: $('origin').value});
$('ref').onchange = () => act({action: 'refPoint', value: $('ref').value});
$('bUnlock').onclick = () => { if (confirm('¿Desbloquear el riel? Los motores quedan libres para mover el cabezal a mano y la app olvida la posición (luego haz Home).')) act({action: 'press', id: 'btnUnlock'}, 'Riel desbloqueado: mueve el cabezal a mano.'); };
$('link').onchange = () => act({action: 'link', value: $('link').checked}, $('link').checked ? 'Láser y diseño vinculados.' : 'Ya no se mueven juntos.');
$('bStartConn').onclick = () => act({action: 'press', id: 'btnStartConnector'}, 'Iniciando el conector en la PC…');
$('mat').onchange = () => act({action: 'material', id: $('mat').value}, 'Material cargado en la PC.');

// Enviar diseño
$('file').onchange = async () => {
  const f = $('file').files[0]; if (!f) return;
  if (f.size > 25 * 1024 * 1024) { $('sendMsg').textContent = 'El archivo pasa de 25 MB.'; return; }
  let name = f.name || 'foto.jpg'; if (!/\.(svg|png|jpe?g)$/i.test(name)) name += f.type === 'image/png' ? '.png' : '.jpg';
  $('sendMsg').textContent = `Enviando «${name}»…`;
  try { await api(`/api/upload?name=${encodeURIComponent(name)}`, {method: 'POST', body: f}); $('sendMsg').textContent = `Listo: «${name}» está en la PC.`; banner('Diseño enviado a la PC ✓', 'ok', 4000); }
  catch (e) { $('sendMsg').textContent = e.message; }
  $('file').value = '';
};

// Vista de la mesa o cámara (una imagen cada 2 s mientras la pestaña está abierta)
async function refreshSnap() {
  if (tab !== 'vista' || document.hidden) return;
  try {
    const r = await fetch(`/api/${imgKind}.jpg?k=${encodeURIComponent(key)}&t=${Date.now()}`, {cache: 'no-store'});
    if (!r.ok) { $('snapNote').textContent = (await r.json().catch(() => ({}))).error || 'Sin imagen.'; return; }
    const url = URL.createObjectURL(await r.blob()), img = $('snap'), old = img.src; img.src = url; if (old.startsWith('blob:')) URL.revokeObjectURL(old);
    $('snapNote').textContent = imgKind === 'view' ? 'Lo que se ve en la mesa de LZ Nest (se actualiza solo).' : 'Cámara de la cama.';
  } catch { $('snapNote').textContent = 'Sin conexión.'; }
}
for (const b of document.querySelectorAll('.seg button')) b.onclick = () => { if (b.disabled) return; imgKind = b.dataset.img; for (const x of document.querySelectorAll('.seg button')) x.classList.toggle('on', x === b); refreshSnap(); };

// Pestañas
for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => {
  tab = b.dataset.tab;
  for (const x of document.querySelectorAll('.tabs button')) x.classList.toggle('on', x === b);
  for (const p of document.querySelectorAll('.pane')) p.hidden = p.dataset.pane !== tab;
  clearInterval(snapTimer); if (tab === 'vista') { refreshSnap(); snapTimer = setInterval(refreshSnap, 2000); }
  scrollTo(0, 0);
};
document.addEventListener('visibilitychange', () => { if (!document.hidden && (!es || es.readyState === 2)) connect(); });
connect();
