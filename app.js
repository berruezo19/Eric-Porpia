// PlanoAR — escáner de habitaciones con WebXR + editor de planos
import * as THREE from './vendor/three.module.min.js';

const $ = (s) => document.querySelector(s);
const uid = () => Math.random().toString(36).slice(2, 10);
const fmt = (m) => m.toFixed(2).replace('.', ',') + ' m';
const fmt2 = (m2) => m2.toFixed(2).replace('.', ',') + ' m²';
const DOOR_H = 2.1, WIN_H = 1.2, WALL_T = 0.1, GRID = 0.05;

// ---------------------------------------------------------------- almacenamiento
const KEY = 'planoar.v1';
let state = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || { projects: [] }; } catch { return { projects: [] }; } })();
const save = () => localStorage.setItem(KEY, JSON.stringify(state));
let project = null;

// ---------------------------------------------------------------- geometría
const sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a, k) => ({ x: a.x * k, y: a.y * k });
const len = (a) => Math.hypot(a.x, a.y);
const norm = (a) => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const snap = (v, g = GRID) => Math.round(v / g) * g;

function signedArea(pts) {
  let a = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}
function centroid(pts) {
  const A = signedArea(pts);
  if (Math.abs(A) < 1e-6) { const s = pts.reduce((s, p) => add(s, p), { x: 0, y: 0 }); return mul(s, 1 / pts.length); }
  let cx = 0, cy = 0;
  for (let i = 0; i < pts.length; i++) { const p = pts[i], q = pts[(i + 1) % pts.length]; const f = p.x * q.y - q.x * p.y; cx += (p.x + q.x) * f; cy += (p.y + q.y) * f; }
  const c = { x: cx / (6 * A), y: cy / (6 * A) };
  return pointInPoly(c, pts) ? c : labelPoint(pts, c);
}
function labelPoint(pts, c) { // para formas en L: busca un punto interior cercano
  let best = pts[0], bd = Infinity;
  for (let i = 0; i < pts.length; i++) for (let j = i + 2; j < pts.length; j++) {
    const m = mul(add(pts[i], pts[j]), 0.5);
    if (pointInPoly(m, pts)) { const d = len(sub(m, c)); if (d < bd) { bd = d; best = m; } }
  }
  return best;
}
function pointInPoly(p, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i], b = pts[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
function perimeter(pts) { let s = 0; for (let i = 0; i < pts.length; i++) s += len(sub(pts[(i + 1) % pts.length], pts[i])); return s; }
function wall(room, i) {
  const a = room.pts[i], b = room.pts[(i + 1) % room.pts.length];
  const d = norm(sub(b, a)), L = len(sub(b, a));
  let n = { x: -d.y, y: d.x };
  const mid = mul(add(a, b), 0.5);
  if (pointInPoly(add(mid, mul(n, 0.02)), room.pts)) n = mul(n, -1); // n = normal exterior
  return { a, b, d, L, nOut: n, nIn: mul(n, -1), mid };
}
function roomStats(r) {
  const area = Math.abs(signedArea(r.pts)), per = perimeter(r.pts);
  const openArea = r.openings.reduce((s, o) => s + o.width * (o.type === 'door' ? DOOR_H : WIN_H), 0);
  return { area, per, wallArea: Math.max(0, per * r.height - openArea), vol: area * r.height };
}

// ---------------------------------------------------------------- AR support
let arSupported = false;
(async () => {
  const st = $('#arStatus');
  try { arSupported = !!(navigator.xr && await navigator.xr.isSessionSupported('immersive-ar')); } catch { arSupported = false; }
  if (window.planoarNative?.lidar) { st.textContent = '✅ Escáner LiDAR activado: recorre la habitación y detecta paredes, puertas y ventanas solo.'; }
  else if (arSupported) { st.textContent = '✅ Tu móvil admite escaneo con cámara (realidad aumentada).'; }
  else {
    st.classList.add('warn');
    st.innerHTML = !window.isSecureContext
      ? '⚠️ Abre la app por <b>https://</b> para poder usar la cámara.'
      : '📱 En este móvil el escáner usa la <b>cámara + sensores de inclinación</b>: quédate quieto en el centro de la habitación y apunta la cruz a cada esquina del suelo.';
  }
})();

// ---------------------------------------------------------------- pantalla inicio
function renderHome() {
  const ul = $('#projectList');
  ul.innerHTML = '';
  if (!state.projects.length) { ul.innerHTML = '<li class="empty">Aún no hay proyectos</li>'; return; }
  for (const p of [...state.projects].sort((a, b) => b.updated - a.updated)) {
    const area = p.rooms.reduce((s, r) => s + Math.abs(signedArea(r.pts)), 0);
    const li = document.createElement('li');
    li.innerHTML = `<div class="info"><div class="name"></div><div class="meta">${p.rooms.length} habitación(es) · ${fmt2(area)} · ${new Date(p.updated).toLocaleDateString('es-ES')}</div></div>
      <button data-a="open" title="Abrir">➡️</button><button data-a="del" title="Borrar">🗑️</button>`;
    li.querySelector('.name').textContent = p.name;
    li.querySelector('[data-a=open]').onclick = () => openProject(p);
    li.querySelector('.info').onclick = () => openProject(p);
    li.querySelector('[data-a=del]').onclick = async () => {
      if (await confirmDlg(`¿Borrar “${p.name}”?`)) { state.projects = state.projects.filter((x) => x !== p); save(); renderHome(); }
    };
    ul.appendChild(li);
  }
}
$('#newProject').onclick = () => {
  const p = { id: uid(), name: 'Vivienda ' + (state.projects.length + 1), rooms: [], updated: Date.now() };
  state.projects.push(p); save(); openProject(p);
};
$('#importFile').onchange = async (e) => {
  const f = e.target.files[0]; if (!f) return;
  try {
    const p = JSON.parse(await f.text());
    if (!Array.isArray(p.rooms)) throw new Error();
    p.id = uid(); p.updated = Date.now(); state.projects.push(p); save(); renderHome();
  } catch { alert('El archivo no es un proyecto válido.'); }
  e.target.value = '';
};

function openProject(p) {
  project = p; sel = null; mode = 'select'; drawPts = [];
  $('#home').hidden = true; $('#editor').hidden = false;
  $('#projectName').value = p.name;
  requestAnimationFrame(() => { fit(); render(); });
}
$('#backHome').onclick = () => { touch(); project = null; $('#editor').hidden = true; $('#home').hidden = false; $('#menu').hidden = true; renderHome(); };
$('#projectName').onchange = (e) => { project.name = e.target.value.trim() || 'Sin nombre'; touch(); };
const touch = () => { if (project) { project.updated = Date.now(); save(); } };

// ---------------------------------------------------------------- diálogos
const dlg = $('#dlg');
function openDlg(title, html, okText = 'Aceptar') {
  $('#dlgTitle').textContent = title; $('#dlgBody').innerHTML = html; $('#dlgOk').textContent = okText;
  $('#dlgOk').style.display = okText ? '' : 'none';
  dlg.querySelector('button[value=cancel]').textContent = okText ? 'Cancelar' : 'Cerrar';
  dlg.showModal();
  const first = dlg.querySelector('#dlgBody input'); if (first) { first.focus(); first.select?.(); }
  return new Promise((res) => dlg.addEventListener('close', () => res(dlg.returnValue === 'ok'), { once: true }));
}
const confirmDlg = (t) => openDlg(t, '', 'Sí');
const num = (id) => parseFloat(String($(id).value).replace(',', '.'));

// ---------------------------------------------------------------- editor: estado
const svg = $('#plan');
let view = { tx: 0, ty: 0, s: 60 }; // px por metro
let sel = null;          // {room, wall?, op?}
let mode = 'select';     // select | draw
let drawPts = [];
let cursor = null;       // posición en modo dibujo

function fit() {
  const r = svg.getBoundingClientRect();
  const pts = project.rooms.flatMap((x) => x.pts);
  if (!pts.length) { view = { s: 60, tx: r.width / 2, ty: r.height / 2 }; return; }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = Math.max(maxX - minX, 1), h = Math.max(maxY - minY, 1);
  const s = Math.min((r.width - 90) / w, (r.height - 90) / h, 200);
  view = { s, tx: r.width / 2 - ((minX + maxX) / 2) * s, ty: r.height / 2 - ((minY + maxY) / 2) * s };
}
const toWorld = (sx, sy) => ({ x: (sx - view.tx) / view.s, y: (sy - view.ty) / view.s });

// ---------------------------------------------------------------- render SVG
function esc(t) { return String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]); }

function planMarkup(rooms, px, opts = {}) {
  // px = metros por píxel de pantalla (para tamaños de texto / trazos constantes)
  const out = [];
  const fs = 12 * px;
  for (const r of rooms) {
    const isSel = sel && sel.room === r && !opts.export;
    const d = 'M' + r.pts.map((p) => `${p.x},${p.y}`).join('L') + 'Z';
    out.push(`<path d="${d}" fill="${isSel ? '#e3edff' : '#f7f9fc'}" stroke="none" data-room="${r.id}"/>`);
    out.push(`<path d="${d}" fill="none" stroke="${isSel ? '#1f6feb' : '#1b2430'}" stroke-width="${WALL_T}" stroke-linejoin="miter" pointer-events="none"/>`);
    // aberturas
    r.openings.forEach((o, oi) => {
      if (o.wall >= r.pts.length) return;
      const w = wall(r, o.wall);
      const t = Math.min(Math.max(o.t, o.width / 2), w.L - o.width / 2);
      let a = add(w.a, mul(w.d, t - o.width / 2)), b = add(w.a, mul(w.d, t + o.width / 2));
      const opSel = sel && sel.op === o && !opts.export;
      const col = opSel ? '#d1242f' : '#1b2430';
      out.push(`<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="#fff" stroke-width="${WALL_T + 0.02}"/>`);
      if (o.type === 'window') {
        for (const k of [-0.035, 0, 0.035]) {
          const off = mul(w.nOut, k);
          out.push(`<line x1="${a.x + off.x}" y1="${a.y + off.y}" x2="${b.x + off.x}" y2="${b.y + off.y}" stroke="${col}" stroke-width="${k ? 0.015 : 0.01}"/>`);
        }
      } else {
        if (o.flip) [a, b] = [b, a];
        const dir = norm(sub(b, a)), nin = o.out ? w.nOut : w.nIn;
        const open = add(a, mul(nin, o.width));
        const cross = dir.x * nin.y - dir.y * nin.x;
        out.push(`<line x1="${a.x}" y1="${a.y}" x2="${open.x}" y2="${open.y}" stroke="${col}" stroke-width="0.03"/>`);
        out.push(`<path d="M${b.x},${b.y} A${o.width},${o.width} 0 0 ${cross > 0 ? 1 : 0} ${open.x},${open.y}" fill="none" stroke="${col}" stroke-width="0.012" stroke-dasharray="0.05 0.03"/>`);
      }
      const hit = add(mul(add(a, b), 0.5), { x: 0, y: 0 });
      if (!opts.export) out.push(`<circle cx="${hit.x}" cy="${hit.y}" r="${Math.max(o.width / 2, 14 * px)}" fill="transparent" data-room="${r.id}" data-op="${oi}"/>`);
    });
    // cotas
    for (let i = 0; i < r.pts.length; i++) {
      const w = wall(r, i);
      if (w.L < 0.05) continue;
      const p = add(w.mid, mul(w.nOut, 14 * px));
      let ang = (Math.atan2(w.d.y, w.d.x) * 180) / Math.PI;
      if (ang > 90) ang -= 180; if (ang < -90) ang += 180;
      const wSel = sel && sel.room === r && sel.wall === i && !opts.export;
      out.push(`<text x="${p.x}" y="${p.y}" font-size="${fs}" text-anchor="middle" dominant-baseline="middle" transform="rotate(${ang} ${p.x} ${p.y})" fill="${wSel ? '#d1242f' : '#4a5563'}" font-weight="${wSel ? 700 : 400}" pointer-events="none">${fmt(w.L)}</text>`);
      if (isSel) {
        out.push(`<line x1="${w.a.x}" y1="${w.a.y}" x2="${w.b.x}" y2="${w.b.y}" stroke="${wSel ? 'rgba(209,36,47,.35)' : 'transparent'}" stroke-width="${22 * px}" data-room="${r.id}" data-wall="${i}"/>`);
      }
    }
    // nombre + superficie
    const c = centroid(r.pts);
    out.push(`<text x="${c.x}" y="${c.y - fs * 0.7}" font-size="${fs * 1.25}" font-weight="700" text-anchor="middle" fill="#1b2430" pointer-events="none">${esc(r.name)}</text>`);
    out.push(`<text x="${c.x}" y="${c.y + fs * 0.9}" font-size="${fs}" text-anchor="middle" fill="#4a5563" pointer-events="none">${fmt2(Math.abs(signedArea(r.pts)))}</text>`);
    if (isSel) r.pts.forEach((p, vi) => out.push(`<circle cx="${p.x}" cy="${p.y}" r="${9 * px}" fill="#fff" stroke="#1f6feb" stroke-width="${2.5 * px}" data-room="${r.id}" data-vertex="${vi}"/>`));
  }
  return out.join('');
}

function render() {
  if (!project) return;
  const px = 1 / view.s;
  let html = `<g transform="translate(${view.tx} ${view.ty}) scale(${view.s})">`;
  html += planMarkup(project.rooms, px);
  if (mode === 'draw' && drawPts.length) {
    const pts = cursor ? [...drawPts, cursor] : drawPts;
    html += `<polyline points="${pts.map((p) => p.x + ',' + p.y).join(' ')}" fill="none" stroke="#1f6feb" stroke-width="${3 * px}" stroke-dasharray="${8 * px} ${4 * px}"/>`;
    drawPts.forEach((p, i) => (html += `<circle cx="${p.x}" cy="${p.y}" r="${(i ? 5 : 9) * px}" fill="${i ? '#1f6feb' : '#fff'}" stroke="#1f6feb" stroke-width="${2 * px}"/>`));
    if (cursor) {
      const last = drawPts[drawPts.length - 1], m = mul(add(last, cursor), 0.5);
      html += `<text x="${m.x}" y="${m.y - 10 * px}" font-size="${14 * px}" text-anchor="middle" fill="#1f6feb" font-weight="700">${fmt(len(sub(cursor, last)))}</text>`;
    }
  }
  html += '</g>';
  // escala gráfica
  const bar = [0.5, 1, 2, 5, 10].find((m) => m * view.s > 60) || 10;
  const sh = svg.clientHeight;
  html += `<g transform="translate(14 ${sh - 18})"><line x1="0" y1="0" x2="${bar * view.s}" y2="0" stroke="#1b2430" stroke-width="3"/><text x="0" y="-6" font-size="11" fill="#1b2430">${bar} m</text></g>`;
  svg.innerHTML = html;
  renderCtx();
  updateTools();
}

// ---------------------------------------------------------------- panel contextual
function renderCtx() {
  const ctx = $('#ctx');
  const hint = $('#hint');
  hint.textContent = '';
  if (mode === 'draw') {
    hint.textContent = drawPts.length ? 'Toca para añadir esquinas. Toca el primer punto para cerrar.' : 'Toca en el plano para poner la primera esquina';
    ctx.hidden = false;
    ctx.innerHTML = `<span class="lbl">Dibujando (${drawPts.length} esquinas)</span>
      <button class="btn" id="cUndo">↶ Deshacer</button>
      <button class="btn" id="cLen">📏 Medida…</button>
      <button class="btn primary" id="cFinish" ${drawPts.length < 3 ? 'disabled' : ''}>Cerrar</button>
      <button class="btn ghost" id="cCancel">Cancelar</button>`;
    $('#cUndo').onclick = () => { drawPts.pop(); render(); };
    $('#cCancel').onclick = () => { mode = 'select'; drawPts = []; render(); };
    $('#cFinish').onclick = finishDraw;
    $('#cLen').onclick = addByLength;
    return;
  }
  if (!sel) {
    ctx.hidden = true;
    if (!project.rooms.length) hint.textContent = 'Empieza escaneando o dibujando una habitación';
    return;
  }
  ctx.hidden = false;
  const r = sel.room;
  if (sel.op) {
    const o = sel.op;
    ctx.innerHTML = `<span class="lbl">${o.type === 'door' ? '🚪 Puerta' : '🪟 Ventana'}</span>
      <div class="row">Ancho <input type="number" step="0.05" id="cOpW" value="${o.width.toFixed(2)}"> m
      Posición <input type="number" step="0.05" id="cOpT" value="${(o.t - o.width / 2).toFixed(2)}"> m</div>
      ${o.type === 'door' ? '<button class="btn" id="cFlip">↔ Bisagra</button><button class="btn" id="cOut">⇅ Sentido</button>' : ''}
      <button class="btn danger" id="cOpDel">Borrar</button>
      <button class="btn ghost" id="cOpOk">Listo</button>`;
    $('#cOpW').onchange = (e) => { o.width = Math.max(0.3, parseFloat(e.target.value) || o.width); touch(); render(); };
    $('#cOpT').onchange = (e) => { o.t = (parseFloat(e.target.value) || 0) + o.width / 2; touch(); render(); };
    if ($('#cFlip')) { $('#cFlip').onclick = () => { o.flip = !o.flip; touch(); render(); }; $('#cOut').onclick = () => { o.out = !o.out; touch(); render(); }; }
    $('#cOpDel').onclick = () => { r.openings.splice(r.openings.indexOf(o), 1); sel = { room: r }; touch(); render(); };
    $('#cOpOk').onclick = () => { sel = { room: r }; render(); };
    return;
  }
  if (sel.wall != null) {
    const w = wall(r, sel.wall);
    ctx.innerHTML = `<span class="lbl">Pared ${sel.wall + 1}</span>
      <div class="row">Longitud <input type="number" step="0.01" id="cWL" value="${w.L.toFixed(2)}"> m</div>
      <button class="btn" id="cScale">📐 Corregir toda la habitación</button>
      <button class="btn" id="cDoor">🚪 Puerta</button>
      <button class="btn" id="cWin">🪟 Ventana</button>
      <button class="btn" id="cSplit">✂️ Dividir</button>
      <button class="btn ghost" id="cWOk">Listo</button>`;
    $('#cWL').onchange = (e) => { setWallLength(r, sel.wall, parseFloat(e.target.value)); touch(); render(); };
    $('#cScale').onclick = () => scaleRoomTo(r, sel.wall);
    $('#cDoor').onclick = () => addOpening(r, sel.wall, 'door');
    $('#cWin').onclick = () => addOpening(r, sel.wall, 'window');
    $('#cSplit').onclick = () => { const i = sel.wall; r.pts.splice(i + 1, 0, w.mid); r.openings.forEach((o) => { if (o.wall > i) o.wall++; }); sel = { room: r }; touch(); render(); };
    $('#cWOk').onclick = () => { sel = { room: r }; render(); };
    return;
  }
  const st = roomStats(r);
  ctx.innerHTML = `<span class="lbl">${esc(r.name)} · ${fmt2(st.area)}</span>
    <button class="btn" id="cRen">✎ Nombre / altura</button>
    <button class="btn" id="cRot">⟳ 90°</button>
    <button class="btn danger" id="cDel">Borrar</button>`;
  $('#cRen').onclick = () => editRoom(r);
  $('#cRot').onclick = () => { const c = centroid(r.pts); r.pts = r.pts.map((p) => ({ x: c.x - (p.y - c.y), y: c.y + (p.x - c.x) })); touch(); render(); };
  $('#cDel').onclick = async () => { if (await confirmDlg(`¿Borrar “${r.name}”?`)) { project.rooms.splice(project.rooms.indexOf(r), 1); sel = null; touch(); render(); } };
  hint.textContent = 'Arrastra la habitación o sus esquinas · toca una pared para editarla';
}

async function scaleRoomTo(r, i) {
  const w = wall(r, i);
  const ok = await openDlg('Corregir con una medida real', `<p class="muted">Mide esta pared con un metro o con la app <b>Medidas</b> del iPhone y escribe la medida real. Toda la habitación se ajustará en proporción${r.camH ? ' y la app aprenderá tu altura real para los próximos escaneos' : ''}.</p>
    <label>Medida real de la pared ${i + 1} (m) <input id="dL" type="number" step="0.01" value="${w.L.toFixed(2)}"></label>`, 'Corregir');
  if (!ok) return;
  const L = num('#dL'); if (!(L > 0.05) || w.L < 0.01) return;
  const k = L / w.L, o = r.pts[0];
  r.pts = r.pts.map((p) => ({ x: +(o.x + (p.x - o.x) * k).toFixed(3), y: +(o.y + (p.y - o.y) * k).toFixed(3) }));
  r.openings.forEach((q) => (q.t *= k));
  if (r.camH) { // escaneada con la cámara: corrige la altura del móvil para la próxima vez
    r.camH *= k; camH = r.camH;
    localStorage.setItem('planoar.camH', camH); localStorage.setItem('planoar.camCal', '1');
  }
  touch(); render();
}
function setWallLength(r, i, L) {
  if (!(L > 0.05)) return;
  const n = r.pts.length, w = wall(r, i);
  const delta = mul(w.d, L - w.L);
  const j = (i + 1) % n, k = (i + 2) % n;
  // si la pared siguiente es perpendicular, la empujamos en paralelo (mantiene ángulos rectos)
  const nextD = norm(sub(r.pts[k], r.pts[j]));
  if (n >= 4 && Math.abs(nextD.x * w.d.x + nextD.y * w.d.y) < 0.2) {
    r.pts[j] = add(r.pts[j], delta); r.pts[k] = add(r.pts[k], delta);
  } else r.pts[j] = add(r.pts[j], delta);
}
function addOpening(r, i, type) {
  const w = wall(r, i);
  const width = Math.min(type === 'door' ? 0.8 : 1.2, w.L - 0.1);
  const o = { type, wall: i, t: w.L / 2, width };
  r.openings.push(o); sel = { room: r, op: o }; touch(); render();
}
async function editRoom(r) {
  const ok = await openDlg('Habitación', `
    <label>Nombre <input id="dName" value="${esc(r.name)}" list="roomNames"></label>
    <datalist id="roomNames">${['Salón', 'Cocina', 'Dormitorio', 'Baño', 'Aseo', 'Pasillo', 'Recibidor', 'Terraza', 'Despacho', 'Lavadero', 'Trastero', 'Garaje'].map((n) => `<option value="${n}">`).join('')}</datalist>
    <label>Altura del techo (m) <input id="dH" type="number" step="0.01" value="${r.height}"></label>`);
  if (!ok) return;
  r.name = $('#dName').value.trim() || r.name;
  r.height = num('#dH') || r.height;
  touch(); render();
}
function newRoom(pts, name) {
  // normaliza orientación y ajusta a rejilla
  pts = pts.map((p) => ({ x: +p.x.toFixed(3), y: +p.y.toFixed(3) }));
  if (signedArea(pts) < 0) pts.reverse();
  const r = { id: uid(), name: name || 'Habitación ' + (project.rooms.length + 1), height: 2.5, pts, openings: [] };
  project.rooms.push(r); sel = { room: r }; touch();
  return r;
}
function freeSpot(w) { // coloca nuevas habitaciones a la derecha de las existentes
  const xs = project.rooms.flatMap((r) => r.pts.map((p) => p.x));
  const ys = project.rooms.flatMap((r) => r.pts.map((p) => p.y));
  return xs.length ? { x: snap(Math.max(...xs) + 0.5), y: snap(Math.min(...ys)) } : { x: -w / 2, y: 0 };
}

// ---------------------------------------------------------------- herramientas
function updateTools() {
  $('#toolDraw').classList.toggle('active', mode === 'draw');
}
$('#toolRect').onclick = async () => {
  const ok = await openDlg('Habitación rectangular', `
    <label>Nombre <input id="dName" value="Habitación ${project.rooms.length + 1}"></label>
    <label>Ancho (m) <input id="dW" type="number" step="0.01" value="3.00"></label>
    <label>Largo (m) <input id="dL" type="number" step="0.01" value="4.00"></label>`, 'Crear');
  if (!ok) return;
  const w = num('#dW'), l = num('#dL'); if (!(w > 0 && l > 0)) return;
  const o = freeSpot(w);
  newRoom([o, { x: o.x + w, y: o.y }, { x: o.x + w, y: o.y + l }, { x: o.x, y: o.y + l }], $('#dName').value);
  mode = 'select'; fit(); render();
};
$('#toolDraw').onclick = () => { mode = mode === 'draw' ? 'select' : 'draw'; drawPts = []; sel = null; cursor = null; render(); };
$('#toolSummary').onclick = () => showSummary();
$('#toolScan').onclick = () => {
  // dentro de la app de iPhone con LiDAR: escáner nativo de Apple (RoomPlan)
  if (window.planoarNative?.lidar && window.webkit?.messageHandlers?.planoar) { window.webkit.messageHandlers.planoar.postMessage({ cmd: 'scan' }); return; }
  startAR();
};
// Recibe habitaciones escaneadas por la app nativa (LiDAR)
window.planoarReceiveScan = (data) => {
  if (!project || !data || !Array.isArray(data.rooms)) return;
  let added = 0;
  for (const src of data.rooms) {
    let pts = (src.pts || []).map((p) => ({ x: +p.x, y: +p.y }));
    if (pts.length < 3) continue;
    const n = pts.length, lens = pts.map((p, i) => len(sub(pts[(i + 1) % n], p)));
    let ops = (src.openings || []).filter((o) => o.wall >= 0 && o.wall < n && o.width > 0);
    if (signedArea(pts) < 0) { // misma orientación que el resto del plano (reindexa paredes)
      ops = ops.map((o) => ({ ...o, wall: (((n - 2 - o.wall) % n) + n) % n, t: lens[o.wall] - o.t }));
      pts.reverse();
    }
    const minX = Math.min(...pts.map((p) => p.x)), minY = Math.min(...pts.map((p) => p.y)), o = freeSpot(0);
    const r = newRoom(pts.map((p) => ({ x: p.x - minX + o.x, y: p.y - minY + o.y })), src.name);
    r.height = +src.height || 2.5;
    r.openings = ops.map((q) => ({ type: q.type === 'window' ? 'window' : 'door', wall: q.wall, t: +q.t, width: Math.round(q.width * 100) / 100 }));
    added++;
  }
  if (!added) { alert('El escaneo no tenía un contorno de habitación válido. Prueba a recorrer todas las paredes.'); return; }
  touch(); fit(); render();
};

async function addByLength() {
  if (!drawPts.length) { drawPts.push(freeSpot(0)); }
  const ok = await openDlg('Siguiente pared', `
    <label>Longitud (m) <input id="dL" type="number" step="0.01" value="3.00"></label>
    <label>Dirección <select id="dDir"><option value="0">→ Derecha</option><option value="90">↓ Abajo</option><option value="180">← Izquierda</option><option value="270">↑ Arriba</option></select></label>`, 'Añadir');
  if (!ok) return;
  const L = num('#dL'), a = (parseFloat($('#dDir').value) * Math.PI) / 180;
  if (!(L > 0)) return;
  const last = drawPts[drawPts.length - 1];
  const p = { x: last.x + Math.cos(a) * L, y: last.y + Math.sin(a) * L };
  if (drawPts.length >= 3 && len(sub(p, drawPts[0])) < 0.03) { finishDraw(); return; }
  drawPts.push({ x: +p.x.toFixed(3), y: +p.y.toFixed(3) }); render();
}
function finishDraw() {
  if (drawPts.length >= 3) newRoom(drawPts);
  drawPts = []; mode = 'select'; cursor = null; render();
}
function drawSnap(w) {
  let p = { x: snap(w.x), y: snap(w.y) };
  if (drawPts.length) {
    const last = drawPts[drawPts.length - 1];
    const d = sub(w, last);
    if (Math.abs(d.y) < Math.abs(d.x) * 0.15) p.y = last.y;      // horizontal
    else if (Math.abs(d.x) < Math.abs(d.y) * 0.15) p.x = last.x; // vertical
    if (drawPts.length >= 2) { // alinear con el primer punto para cerrar recto
      const f = drawPts[0];
      if (Math.abs(p.x - f.x) < 12 / view.s) p.x = f.x;
      if (Math.abs(p.y - f.y) < 12 / view.s) p.y = f.y;
    }
  }
  return p;
}

// ---------------------------------------------------------------- interacción puntero
const pointers = new Map();
let drag = null;
svg.addEventListener('pointerdown', (e) => {
  svg.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (pointers.size === 2) { drag = { kind: 'pinch', ...pinchState() }; return; }
  const t = e.target.closest('[data-room]');
  const info = t ? { room: project.rooms.find((r) => r.id === t.dataset.room), vertex: t.dataset.vertex, wall: t.dataset.wall, op: t.dataset.op } : null;
  drag = { kind: 'pan', sx: e.offsetX, sy: e.offsetY, moved: false, info, view: { ...view } };
  if (mode === 'select' && info && sel && sel.room === info.room) {
    if (info.vertex != null) drag.kind = 'vertex';
    else if (info.op != null) { drag.kind = 'op'; }
    else drag.kind = 'room';
    drag.orig = info.room.pts.map((p) => ({ ...p }));
    drag.w0 = toWorld(e.offsetX, e.offsetY);
  }
});
svg.addEventListener('pointermove', (e) => {
  if (mode === 'draw' && pointers.size <= 1 && e.pointerType === 'mouse') { cursor = drawSnap(toWorld(e.offsetX, e.offsetY)); if (drawPts.length) render(); }
  if (!pointers.has(e.pointerId) || !drag) return;
  pointers.set(e.pointerId, { x: e.offsetX, y: e.offsetY });
  if (drag.kind === 'pinch') {
    if (pointers.size < 2) return;
    const p = pinchState();
    const k = p.dist / drag.dist;
    const s = Math.min(Math.max(drag.s * k, 8), 600);
    const w = { x: (drag.cx - drag.tx) / drag.s, y: (drag.cy - drag.ty) / drag.s };
    view = { s, tx: p.cx - w.x * s, ty: p.cy - w.y * s };
    render(); return;
  }
  const dx = e.offsetX - drag.sx, dy = e.offsetY - drag.sy;
  if (!drag.moved && Math.hypot(dx, dy) < 6) return;
  drag.moved = true;
  const w = toWorld(e.offsetX, e.offsetY);
  const r = drag.info?.room;
  if (drag.kind === 'pan') { view.tx = drag.view.tx + dx; view.ty = drag.view.ty + dy; }
  else if (drag.kind === 'room') {
    const d = { x: snap(w.x - drag.w0.x), y: snap(w.y - drag.w0.y) };
    let off = d;
    // pegar a paredes de otras habitaciones
    const snapD = 15 / view.s; let bx = null, by = null;
    for (const p of drag.orig) for (const o of project.rooms) if (o !== r) for (const q of o.pts) {
      const ex = q.x - (p.x + d.x), ey = q.y - (p.y + d.y);
      if (Math.abs(ex) < snapD && (bx == null || Math.abs(ex) < Math.abs(bx))) bx = ex;
      if (Math.abs(ey) < snapD && (by == null || Math.abs(ey) < Math.abs(by))) by = ey;
    }
    off = { x: d.x + (bx || 0), y: d.y + (by || 0) };
    r.pts = drag.orig.map((p) => add(p, off));
  } else if (drag.kind === 'vertex') {
    const i = +drag.info.vertex, n = r.pts.length;
    let p = { x: snap(w.x, 0.01), y: snap(w.y, 0.01) };
    const tol = 10 / view.s;
    for (const nb of [r.pts[(i + n - 1) % n], r.pts[(i + 1) % n]]) {
      if (Math.abs(p.x - nb.x) < tol) p.x = nb.x;
      if (Math.abs(p.y - nb.y) < tol) p.y = nb.y;
    }
    r.pts[i] = p;
  } else if (drag.kind === 'op') {
    const o = r.openings[+drag.info.op], wl = wall(r, o.wall);
    const t = (w.x - wl.a.x) * wl.d.x + (w.y - wl.a.y) * wl.d.y;
    o.t = snap(Math.min(Math.max(t, o.width / 2), wl.L - o.width / 2), 0.01);
    sel = { room: r, op: o };
  }
  render();
});
function endPointer(e) {
  pointers.delete(e.pointerId);
  if (!drag) return;
  if (drag.kind === 'pinch') { if (pointers.size === 0) drag = null; return; }
  if (!drag.moved) onTap(e, drag.info);
  else if (drag.kind !== 'pan') touch();
  drag = null;
}
svg.addEventListener('pointerup', endPointer);
svg.addEventListener('pointercancel', endPointer);
svg.addEventListener('wheel', (e) => {
  e.preventDefault();
  const k = Math.exp(-e.deltaY * 0.0015);
  const w = toWorld(e.offsetX, e.offsetY);
  view.s = Math.min(Math.max(view.s * k, 8), 600);
  view.tx = e.offsetX - w.x * view.s; view.ty = e.offsetY - w.y * view.s;
  render();
}, { passive: false });
function pinchState() {
  const [a, b] = [...pointers.values()];
  return { dist: Math.hypot(a.x - b.x, a.y - b.y) || 1, cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, s: view.s, tx: view.tx, ty: view.ty };
}
function onTap(e, info) {
  if (mode === 'draw') {
    const p = drawSnap(toWorld(e.offsetX, e.offsetY));
    if (drawPts.length >= 3 && len(sub(p, drawPts[0])) * view.s < 22) { finishDraw(); return; }
    drawPts.push(p); cursor = null; render(); return;
  }
  if (!info) { sel = null; }
  else if (info.op != null && sel?.room === info.room) sel = { room: info.room, op: info.room.openings[+info.op] };
  else if (info.wall != null) sel = { room: info.room, wall: +info.wall };
  else if (info.vertex != null) sel = { room: info.room };
  else if (sel?.room === info.room && (sel.wall != null || sel.op)) sel = { room: info.room };
  else if (sel?.room === info.room) editRoom(info.room);
  else sel = { room: info.room };
  render();
}
window.addEventListener('resize', () => project && render());

// ---------------------------------------------------------------- resumen y exportación
function summaryTable() {
  let T = { area: 0, per: 0, wallArea: 0, vol: 0 };
  const rows = project.rooms.map((r) => {
    const s = roomStats(r); for (const k in T) T[k] += s[k];
    const nd = r.openings.filter((o) => o.type === 'door').length, nw = r.openings.length - nd;
    return `<tr><td>${esc(r.name)}</td><td>${fmt2(s.area)}</td><td>${fmt(s.per)}</td><td>${fmt2(s.wallArea)}</td><td>${r.height.toFixed(2)}</td><td>${nd}/${nw}</td></tr>`;
  }).join('');
  return `<table class="sum"><thead><tr><th>Estancia</th><th>Suelo</th><th>Perím.</th><th>Paredes</th><th>Alto</th><th>P/V</th></tr></thead>
    <tbody>${rows || '<tr><td colspan=6>Sin habitaciones</td></tr>'}</tbody>
    <tfoot><tr><td>Total</td><td>${fmt2(T.area)}</td><td>${fmt(T.per)}</td><td>${fmt2(T.wallArea)}</td><td></td><td></td></tr></tfoot></table>
    <p class="muted" style="font-size:12px">Paredes = superficie de pared descontando puertas (${DOOR_H} m) y ventanas (${WIN_H} m). Volumen total: ${T.vol.toFixed(1).replace('.', ',')} m³.</p>`;
}
function showSummary() { openDlg('Resumen', summaryTable(), ''); }

function exportSVG() {
  const pts = project.rooms.flatMap((r) => r.pts);
  if (!pts.length) { alert('El plano está vacío.'); return null; }
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const m = 1.0, minX = Math.min(...xs) - m, minY = Math.min(...ys) - m - 0.6;
  const W = Math.max(...xs) - minX + m, H = Math.max(...ys) - minY + m;
  const px = Math.max(W, H) / 900; // tamaño de texto relativo
  const saveSel = sel; sel = null;
  const body = planMarkup(project.rooms, px, { export: true });
  sel = saveSel;
  const total = project.rooms.reduce((s, r) => s + Math.abs(signedArea(r.pts)), 0);
  const title = `<text x="${minX + 0.3}" y="${minY + 0.5}" font-size="${20 * px}" font-weight="700" fill="#1b2430">${esc(project.name)} — ${fmt2(total)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${minX} ${minY} ${W} ${H}" width="${Math.round(W * 100)}" height="${Math.round(H * 100)}" font-family="Helvetica,Arial,sans-serif"><rect x="${minX}" y="${minY}" width="${W}" height="${H}" fill="#fff"/>${title}${body}</svg>`;
}
function download(name, blob) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
const fileBase = () => (project.name || 'plano').replace(/[^\w\-áéíóúñ ]/gi, '').trim().replace(/\s+/g, '_');
async function exportPNG() {
  const s = exportSVG(); if (!s) return;
  const img = new Image();
  img.src = URL.createObjectURL(new Blob([s], { type: 'image/svg+xml' }));
  await img.decode();
  const k = Math.min(3, 4000 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = img.width * k; c.height = img.height * k;
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  c.toBlob((b) => download(fileBase() + '.png', b), 'image/png');
}
$('#menuBtn').onclick = (e) => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; };
document.addEventListener('click', () => ($('#menu').hidden = true));
$('#menu').onclick = (e) => {
  const act = e.target.dataset.act; if (!act) return;
  if (act === 'summary') showSummary();
  if (act === 'svg') { const s = exportSVG(); if (s) download(fileBase() + '.svg', new Blob([s], { type: 'image/svg+xml' })); }
  if (act === 'png') exportPNG();
  if (act === 'json') download(fileBase() + '.json', new Blob([JSON.stringify(project, null, 1)], { type: 'application/json' }));
  if (act === 'fit') { fit(); render(); }
  if (act === 'print') {
    const s = exportSVG(); if (!s) return;
    $('#printArea').innerHTML = s + `<div style="font-family:sans-serif;margin-top:16px">${summaryTable()}</div>`;
    setTimeout(() => window.print(), 50);
  }
};

// ================================================================ ESCÁNER AR (WebXR)
let xr = null;
async function startAR() {
  if (!arSupported) return startCam();
  const overlay = $('#arOverlay');
  let session;
  try {
    session = await navigator.xr.requestSession('immersive-ar', { requiredFeatures: ['hit-test'], optionalFeatures: ['dom-overlay', 'local-floor'], domOverlay: { root: overlay } });
  } catch (err) { alert('No se pudo iniciar la cámara AR: ' + err.message); return; }
  overlay.hidden = false;

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio);
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.xr.enabled = true;
  renderer.xr.setReferenceSpaceType('local');
  document.body.appendChild(renderer.domElement);
  await renderer.xr.setSession(session);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera();
  scene.add(new THREE.HemisphereLight(0xffffff, 0xbbbbff, 3));

  const reticle = new THREE.Mesh(new THREE.RingGeometry(0.06, 0.08, 32).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff }));
  const dot = new THREE.Mesh(new THREE.CircleGeometry(0.01, 16).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x1f6feb }));
  reticle.add(dot); reticle.matrixAutoUpdate = false; reticle.visible = false; scene.add(reticle);

  const ptMat = new THREE.MeshBasicMaterial({ color: 0x1f6feb });
  const lineMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const wallMat = new THREE.MeshBasicMaterial({ color: 0x1f6feb, transparent: true, opacity: 0.25, side: THREE.DoubleSide });
  const unitBox = new THREE.BoxGeometry(0.012, 0.012, 1).translate(0, 0, 0.5);
  const group = new THREE.Group(); scene.add(group);
  const live = new THREE.Mesh(unitBox, new THREE.MeshBasicMaterial({ color: 0xffd33d })); live.visible = false; scene.add(live);

  const pts = []; let floorY = null; let hitSource = null; let current = null; let closed = false;
  const viewerSpace = await session.requestReferenceSpace('viewer');
  hitSource = await session.requestHitTestSource({ space: viewerSpace });

  const segment = (mesh, a, b) => { mesh.position.copy(a); mesh.scale.set(1, 1, Math.max(a.distanceTo(b), 0.001)); mesh.lookAt(b); };
  function rebuild() {
    group.clear();
    pts.forEach((p, i) => {
      const s = new THREE.Mesh(new THREE.SphereGeometry(i === 0 ? 0.03 : 0.02, 16, 12), ptMat); s.position.copy(p); group.add(s);
      if (i > 0) { const m = new THREE.Mesh(unitBox, lineMat); segment(m, pts[i - 1], p); group.add(m); }
    });
    if (closed && pts.length > 2) {
      const m = new THREE.Mesh(unitBox, lineMat); segment(m, pts[pts.length - 1], pts[0]); group.add(m);
      // paredes translúcidas de referencia (2,5 m)
      for (let i = 0; i < pts.length; i++) {
        const a = pts[i], b = pts[(i + 1) % pts.length];
        const g = new THREE.PlaneGeometry(a.distanceTo(b), 2.5);
        const w = new THREE.Mesh(g, wallMat);
        w.position.set((a.x + b.x) / 2, floorY + 1.25, (a.z + b.z) / 2);
        w.rotation.y = -Math.atan2(b.z - a.z, b.x - a.x);
        group.add(w);
      }
    }
    $('#arUndo').disabled = !pts.length;
    $('#arClose').disabled = pts.length < 3;
  }
  function snapPoint(p) {
    const q = p.clone(); if (floorY != null) q.y = floorY;
    if ($('#arSnap').checked && pts.length >= 2) {
      const a = pts[pts.length - 2], b = pts[pts.length - 1];
      const prev = Math.atan2(b.z - a.z, b.x - a.x);
      const L = Math.hypot(q.x - b.x, q.z - b.z);
      const ang = Math.atan2(q.z - b.z, q.x - b.x);
      let rel = ang - prev; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
      const target = Math.round(rel / (Math.PI / 2)) * (Math.PI / 2);
      if (Math.abs(rel - target) < (12 * Math.PI) / 180) {
        const na = prev + target; q.x = b.x + Math.cos(na) * L; q.z = b.z + Math.sin(na) * L;
      }
    }
    return q;
  }
  const nearFirst = (q) => pts.length >= 3 && Math.hypot(q.x - pts[0].x, q.z - pts[0].z) < 0.15;

  const onAdd = () => {
    if (closed || !current) return;
    const q = snapPoint(current);
    if (nearFirst(q)) { closed = true; rebuild(); msg('Habitación cerrada. Pulsa ✓ para guardarla.'); return; }
    if (floorY == null) floorY = current.y;
    pts.push(q); rebuild();
    navigator.vibrate?.(30);
    msg(pts.length === 1 ? 'Ve a la siguiente esquina y pulsa ＋' : 'Sigue marcando esquinas. Vuelve a la primera para cerrar.');
  };
  const msg = (t) => ($('#arMsg').textContent = t);
  $('#arAdd').onclick = onAdd;
  $('#arUndo').onclick = () => { if (closed) closed = false; else pts.pop(); if (!pts.length) floorY = null; rebuild(); };
  $('#arClose').onclick = async () => {
    if (pts.length < 3) return;
    const ptsCopy = pts.map((p) => ({ x: p.x, y: p.z }));
    end();
    const ok = await openDlg('Guardar habitación', `
      <label>Nombre <input id="dName" value="Habitación ${project.rooms.length + 1}" list="rn2"></label>
      <datalist id="rn2">${['Salón', 'Cocina', 'Dormitorio', 'Baño', 'Pasillo', 'Recibidor', 'Terraza', 'Despacho'].map((n) => `<option value="${n}">`).join('')}</datalist>
      <label>Altura del techo (m) <input id="dH" type="number" step="0.01" value="2.50"></label>`, 'Guardar');
    if (!ok) return;
    // recoloca junto a las habitaciones existentes
    const minX = Math.min(...ptsCopy.map((p) => p.x)), minY = Math.min(...ptsCopy.map((p) => p.y));
    const o = freeSpot(0);
    const r = newRoom(ptsCopy.map((p) => ({ x: p.x - minX + o.x, y: p.y - minY + o.y })), $('#dName').value);
    r.height = num('#dH') || 2.5;
    touch(); fit(); render();
  };
  $('#arExit').onclick = () => end();
  // evita que tocar los botones dispare "select" en la escena
  overlay.addEventListener('beforexrselect', (e) => e.preventDefault());
  session.addEventListener('select', onAdd);

  function end() { session.end().catch(() => {}); }
  session.addEventListener('end', () => {
    hitSource?.cancel(); renderer.setAnimationLoop(null); renderer.domElement.remove(); renderer.dispose();
    overlay.hidden = true; xr = null;
  });

  rebuild();
  msg('Apunta al suelo y muévelo despacio hasta ver el círculo blanco. Ponlo en una esquina y pulsa ＋');
  renderer.setAnimationLoop((t, frame) => {
    if (!frame) return;
    const ref = renderer.xr.getReferenceSpace();
    const hits = frame.getHitTestResults(hitSource);
    if (hits.length) {
      const pose = hits[0].getPose(ref);
      reticle.visible = true;
      reticle.matrix.fromArray(pose.transform.matrix);
      current = new THREE.Vector3().setFromMatrixPosition(reticle.matrix);
      if (floorY != null) { current.y = floorY; reticle.matrix.setPosition(current); }
    } else { reticle.visible = false; current = null; }

    if (current && pts.length && !closed) {
      const q = snapPoint(current);
      const last = pts[pts.length - 1];
      live.visible = true; segment(live, last, q);
      $('#arDist').textContent = fmt(Math.hypot(q.x - last.x, q.z - last.z)) + (nearFirst(q) ? ' · cerrar' : '');
    } else {
      live.visible = false;
      $('#arDist').textContent = closed ? '' : '';
    }
    renderer.render(scene, camera);
  });
  xr = session;
}

// ================================================================ CÁMARA + SENSORES (iPhone / sin WebXR)
// Te quedas quieto en un punto con el móvil a una altura h. Al apuntar la cruz a un punto del suelo,
// la orientación del móvil da la dirección del rayo de la cámara; cortándolo con el plano del suelo
// obtenemos la posición del punto: distancia = h / tan(ángulo bajo la horizontal).
let camH = parseFloat(localStorage.getItem('planoar.camH')) || 1.4;
function camRay(a, b, g) { // vector de la cámara trasera en coordenadas de la Tierra (x, y horizontales, z arriba)
  const r = Math.PI / 180, ca = Math.cos(a * r), sa = Math.sin(a * r), cb = Math.cos(b * r), sb = Math.sin(b * r), cg = Math.cos(g * r), sg = Math.sin(g * r);
  return { x: -ca * sg - sa * sb * cg, y: -sa * sg + ca * sb * cg, z: -cb * cg };
}
function orthogonalize(pts) {
  // gira para que la primera pared quede horizontal, ajusta paredes casi rectas y deshace el giro
  const n = pts.length, d0 = sub(pts[1], pts[0]), th = Math.atan2(d0.y, d0.x);
  const rot = (p, t) => ({ x: p.x * Math.cos(t) - p.y * Math.sin(t), y: p.x * Math.sin(t) + p.y * Math.cos(t) });
  const q = pts.map((p) => rot(p, -th));
  const kind = q.map((p, i) => { const d = sub(q[(i + 1) % n], p), ang = Math.abs(Math.atan2(d.y, d.x)) * 180 / Math.PI;
    return ang < 15 || ang > 165 ? 'H' : Math.abs(ang - 90) < 15 ? 'V' : null; });
  for (const k of ['H', 'V']) kind.forEach((kd, i) => {
    if (kd !== k) return; const j = (i + 1) % n, f = k === 'H' ? 'y' : 'x';
    const m = (q[i][f] + q[j][f]) / 2; q[i][f] = m; q[j][f] = m;
  });
  return q; // queda alineada con la cuadrícula del plano
}

function rotMat(a, b, g) { // dispositivo → Tierra, convención W3C: Rz(alpha)·Rx(beta)·Ry(gamma)
  const r = Math.PI / 180, ca = Math.cos(a * r), sa = Math.sin(a * r), cb = Math.cos(b * r), sb = Math.sin(b * r), cg = Math.cos(g * r), sg = Math.sin(g * r);
  return [
    ca * cg - sa * sb * sg, -sa * cb, ca * sg + sa * sb * cg,
    sa * cg + ca * sb * sg, ca * cb, sa * sg - ca * sb * cg,
    -cb * sg, sb, cb * cg,
  ];
}
let camFov = parseFloat(localStorage.getItem('planoar.camFov')) || 67; // campo de visión del lado largo de la imagen
let camCeil = 2.5;

async function startCam() {
  // 1) permisos de sensores (iOS los pide con un toque del usuario)
  if (typeof DeviceOrientationEvent !== 'undefined' && DeviceOrientationEvent.requestPermission) {
    try { await DeviceOrientationEvent.requestPermission(); } catch { /* si se deniega, avisamos más abajo */ }
  }
  if (typeof DeviceMotionEvent !== 'undefined' && DeviceMotionEvent.requestPermission) {
    try { await DeviceMotionEvent.requestPermission(); } catch { /* sin acelerómetro: queda la calibración manual */ }
  }
  // 2) cámara trasera
  let stream;
  try { stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }); }
  catch (e) { alert('No se pudo abrir la cámara: ' + (e.message || e) + '\nRevisa Ajustes › Safari › Cámara.'); return; }

  const ov = $('#camOverlay'), video = $('#camVideo');
  video.srcObject = stream; ov.hidden = false; video.play().catch(() => {});
  const pts = []; let closed = false, ray = null, M = null, last = 0, got = false, raf = 0, busy = false;
  const raw = []; // lecturas sin suavizar de los últimos instantes
  const msg = (t) => ($('#camMsg').textContent = t);
  const hBtn = () => ($('#camHeight').textContent = '📱 Altura ' + fmt(camH));
  hBtn();

  const floorPt = (v) => { if (!v || v.z > -0.05) return null; const t = camH / -v.z; return { x: v.x * t, y: -v.y * t }; };
  // Dónde estás tú dentro de la habitación (S) y el giro acumulado de la brújula (th).
  // Al moverte, apuntas a esquinas ya marcadas y se recalculan (como hacen los topógrafos).
  const st = { S: { x: 0, y: 0 }, th: 0 };
  let reloc = null; // { refs: [índices de esquinas de referencia], meas: [medidas] }
  const rot = (q, t) => ({ x: q.x * Math.cos(t) - q.y * Math.sin(t), y: q.x * Math.sin(t) + q.y * Math.cos(t) });
  const toRoom = (q) => add(st.S, rot(q, st.th));
  const toLocal = (p) => rot(sub(p, st.S), -st.th);
  function snapPt(p) {
    if (!$('#camSnap').checked || pts.length < 2) return p;
    const a = pts[pts.length - 2], b = pts[pts.length - 1];
    const prev = Math.atan2(b.y - a.y, b.x - a.x), L = len(sub(p, b));
    let rel = Math.atan2(p.y - b.y, p.x - b.x) - prev; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
    const tg = Math.round(rel / (Math.PI / 2)) * (Math.PI / 2);
    if (Math.abs(rel - tg) > 0.3) return p;
    return { x: b.x + Math.cos(prev + tg) * L, y: b.y + Math.sin(prev + tg) * L };
  }
  const nearFirst = (p) => pts.length >= 3 && len(sub(p, pts[0])) < Math.max(0.25, len(sub(pts[0], st.S)) * 0.1);

  const onOri = (e) => {
    if (e.beta == null) return;
    got = true;
    const m = rotMat(e.alpha || 0, e.beta, e.gamma || 0); Mraw = m; oriBeta = e.beta; oriGamma = e.gamma || 0;
    // suavizado para que la imagen no tiemble
    M = M ? M.map((x, i) => x * 0.6 + m[i] * 0.4) : m;
    const tNow = performance.now(); raw.push({ t: tNow, v: { x: -m[2], y: -m[5], z: -m[8] }, m });
    while (raw.length && tNow - raw[0].t > 1500) raw.shift();
    ray = { x: -M[2], y: -M[5], z: -M[8] };
    const now = performance.now(); if (now - last < 60) return; last = now;
    update();
  };
  window.addEventListener('deviceorientation', onOri);

  // ---- Medir la altura del móvil SOLO con el acelerómetro:
  // el móvil empieza tumbado en el suelo, lo levantas hasta donde lo vas a sostener y se integra
  // la aceleración vertical dos veces. Como empieza y acaba quieto (velocidad 0) se corrige la deriva.
  let Mraw = null, oriBeta = 0, oriGamma = 0;
  const lift = { state: 'idle', still: 0, lastT: 0, samples: [], moved: false };
  const vertAcc = (e) => { // aceleración vertical (sin gravedad) en m/s²
    const a = e.acceleration; if (!a || a.x == null || !Mraw) return null;
    return Mraw[6] * a.x + Mraw[7] * a.y + Mraw[8] * a.z;
  };
  let holdMsg = 0;
  function liftMsg(t) { msg(t); holdMsg = performance.now() + 5000; }
  const onMotion = (e) => {
    if (lift.state === 'idle') return;
    const t = e.timeStamp || performance.now(), dt = lift.lastT ? Math.min(Math.max((t - lift.lastT) / 1000, 0), 0.05) : 0; lift.lastT = t;
    const az = vertAcc(e); if (az == null) return;
    const a = e.acceleration, mag = Math.hypot(a.x || 0, a.y || 0, a.z || 0);
    const quiet = mag < 0.25;
    lift.still = quiet ? lift.still + dt : 0;
    if (lift.state === 'floor') {
      const flat = Math.abs(oriBeta) < 25 && Math.abs(oriGamma) < 25;
      if (flat && lift.still > 0.8) {
        lift.state = 'ready'; lift.samples = []; lift.moved = false; navigator.vibrate?.(60); beep();
        liftMsg('✓ Ahora levántalo despacio hasta donde lo vas a sostener para escanear… y déjalo quieto');
      }
    } else if (lift.state === 'ready' || lift.state === 'lifting') {
      if (lift.state === 'ready' && Math.abs(az) > 0.35) { lift.state = 'lifting'; lift.samples = [{ dt: 0, az: 0 }]; }
      if (lift.state === 'lifting') {
        lift.samples.push({ dt, az });
        const dur = lift.samples.reduce((s, q) => s + q.dt, 0);
        if (dur > 0.5) lift.moved = true;
        if (lift.moved && lift.still > 0.6) finishLift();
        if (dur > 12) { lift.state = 'idle'; liftMsg('No se detectó bien. Vuelve a pulsar 📏 Medir altura.'); }
      }
    }
  };
  window.addEventListener('devicemotion', onMotion);
  function finishLift() {
    lift.state = 'idle';
    const S = lift.samples;
    // velocidad (trapecios) y corrección de deriva: al final la velocidad debe ser 0
    let v = 0, T = 0; const vs = [0], ts = [0];
    for (let i = 1; i < S.length; i++) { v += ((S[i].az + S[i - 1].az) / 2) * S[i].dt; T += S[i].dt; vs.push(v); ts.push(T); }
    let h = 0;
    for (let i = 1; i < vs.length; i++) {
      const v0 = vs[i - 1] - vs[vs.length - 1] * (ts[i - 1] / T), v1 = vs[i] - vs[vs.length - 1] * (ts[i] / T);
      h += ((v0 + v1) / 2) * S[i].dt;
    }
    h = Math.abs(h); // algunos navegadores dan el signo invertido
    if (!(h > 0.4 && h < 2.3)) { liftMsg(`No me salió bien (${fmt(Math.abs(h))}). Repite: 📏 Medir altura.`); return; }
    camH = h; localStorage.setItem('planoar.camH', camH); localStorage.setItem('planoar.camCal', '1');
    $('#camAuto').classList.remove('pulse'); hBtn(); update();
    liftMsg(`✓ Altura medida: ${fmt(h)}. Mantén el móvil a esa altura y marca cada esquina con ＋`);
  }
  function beep() {
    try { const ac = new (window.AudioContext || window.webkitAudioContext)(), o = ac.createOscillator(), g = ac.createGain();
      o.frequency.value = 880; g.gain.value = 0.15; o.connect(g); g.connect(ac.destination); o.start(); o.stop(ac.currentTime + 0.15); } catch {}
  }
  $('#camAuto').onclick = () => {
    lift.state = 'floor'; lift.still = 0; lift.lastT = 0;
    liftMsg('📏 Deja el móvil tumbado en el suelo, con la pantalla hacia arriba, a tus pies. Espera el pitido.');
  };
  window.__planoarLift = lift; // para pruebas
  setTimeout(() => { if (!got) msg('⚠️ No llegan datos de los sensores. Cierra (✕) y vuelve a pulsar Escanear aceptando el permiso de “movimiento y orientación”. Si lo denegaste: borra los datos de la web en Ajustes › Safari › Avanzado.'); }, 2500);

  // rayo de la cámara que pasa por un píxel desplazado (off, en px de pantalla) respecto al centro
  function rayFrom(Mx, off) {
    let dx = off.x / F, dy = -off.y / F, dz = -1; const l = Math.hypot(dx, dy, dz); dx /= l; dy /= l; dz /= l;
    return { x: Mx[0] * dx + Mx[1] * dy + Mx[2] * dz, y: Mx[3] * dx + Mx[4] * dy + Mx[5] * dz, z: Mx[6] * dx + Mx[7] * dy + Mx[8] * dz };
  }
  function localNow() { const r = snapOff && M ? rayFrom(M, snapOff) : ray; return floorPt(r); }
  function current() { if (reloc) return null; const l = localNow(); return l && snapPt(toRoom(l)); }

  // ---- Detección automática de esquinas en la imagen (detector de Harris) alrededor de la cruz.
  // Busca el punto donde se cruzan líneas (pared con pared y con el suelo) y lleva el círculo ahí.
  const PS = 96, pcv = document.createElement('canvas'); pcv.width = pcv.height = PS;
  const pg = pcv.getContext('2d', { willReadFrequently: true });
  let snapOff = null, lastDetect = 0;
  function detectCorner() {
    if (!$('#camCorner').checked || !video.videoWidth || closed) { snapOff = null; return; }
    const vw = video.videoWidth, vh = video.videoHeight, scale = Math.max(W / vw, H / vh);
    const roi = Math.round(Math.min(vw, vh) * 0.24); // zona analizada (px de vídeo)
    try { pg.drawImage(video, (vw - roi) / 2, (vh - roi) / 2, roi, roi, 0, 0, PS, PS); } catch { snapOff = null; return; }
    const d = pg.getImageData(0, 0, PS, PS).data, N = PS * PS;
    const gray = new Float32Array(N), bl = new Float32Array(N);
    for (let i = 0; i < N; i++) gray[i] = (0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]) / 255;
    for (let y = 1; y < PS - 1; y++) for (let x = 1; x < PS - 1; x++) { // suavizado 3×3
      let s = 0; for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) s += gray[(y + j) * PS + x + i]; bl[y * PS + x] = s / 9;
    }
    const xx = new Float32Array(N), yy = new Float32Array(N), xy = new Float32Array(N);
    for (let y = 2; y < PS - 2; y++) for (let x = 2; x < PS - 2; x++) { // gradientes de Sobel
      const p = (dx, dy) => bl[(y + dy) * PS + x + dx];
      const gx = (p(1, -1) + 2 * p(1, 0) + p(1, 1)) - (p(-1, -1) + 2 * p(-1, 0) + p(-1, 1));
      const gy = (p(-1, 1) + 2 * p(0, 1) + p(1, 1)) - (p(-1, -1) + 2 * p(0, -1) + p(1, -1));
      const k = y * PS + x; xx[k] = gx * gx; yy[k] = gy * gy; xy[k] = gx * gy;
    }
    const R = new Float32Array(N); let best = null; const sig = PS * 0.3, c0 = PS / 2;
    for (let y = 5; y < PS - 5; y++) for (let x = 5; x < PS - 5; x++) {
      let a = 0, b = 0, c = 0;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) { const k = (y + j) * PS + x + i; a += xx[k]; b += yy[k]; c += xy[k]; }
      const r = a * b - c * c - 0.05 * (a + b) * (a + b); R[y * PS + x] = r;
      if (r <= 0) continue;
      const w = r * Math.exp(-((x - c0) ** 2 + (y - c0) ** 2) / (2 * sig * sig)); // elige la esquina más cercana a la cruz…
      if (!best || w > best.w) best = { w, x, y };
    }
    if (!best) { snapOff = null; return; }
    // …pero su posición exacta es el máximo real de la respuesta (sin sesgo hacia el centro)
    let bx = best.x, by = best.y;
    for (let it = 0; it < 8; it++) {
      let nx = bx, ny = by;
      for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
        const x = bx + i, y = by + j; if (x < 5 || y < 5 || x >= PS - 5 || y >= PS - 5) continue;
        if (R[y * PS + x] > R[ny * PS + nx]) { nx = x; ny = y; }
      }
      if (nx === bx && ny === by) break; bx = nx; by = ny;
    }
    if (R[by * PS + bx] < 0.02) { snapOff = null; return; }
    // ajuste a una parábola para precisión inferior a un píxel
    const sub1 = (m, c, p) => { const den = m - 2 * c + p; return den < 0 ? Math.max(-0.5, Math.min(0.5, 0.5 * (m - p) / den)) : 0; };
    const fx = bx + sub1(R[by * PS + bx - 1], R[by * PS + bx], R[by * PS + bx + 1]);
    const fy = by + sub1(R[(by - 1) * PS + bx], R[by * PS + bx], R[(by + 1) * PS + bx]);
    best = { x: fx, y: fy };
    const k = (roi / PS) * scale;
    snapOff = { x: (best.x + 0.5 - c0) * k, y: (best.y + 0.5 - c0) * k };
    window.__planoarSnap = snapOff; // para pruebas
  }
  function update() {
    if (reloc) { $('#camDist').textContent = ''; drawMap(null); return; }
    const p = current();
    if (!p) { $('#camDist').textContent = ''; if (ray) msg('Inclina el móvil hacia el suelo'); drawMap(null); return; }
    if (closed) $('#camDist').textContent = '';
    else if (pts.length) $('#camDist').textContent = fmt(len(sub(p, pts[pts.length - 1]))) + (nearFirst(p) ? ' · cerrar' : snapOff ? ' 🧲' : '');
    else $('#camDist').textContent = 'a ' + fmt(len(sub(p, st.S))) + ' de ti';
    // con la esquina muy lejos el ángulo es muy tumbado y un pequeño temblor da mucho error
    const far = !closed && len(sub(p, st.S)) / camH > 2.4;
    $('#camDist').style.color = far ? '#ffb02e' : '';
    if (far && !busy && performance.now() > holdMsg) msg('⚠️ Esquina lejos: será menos precisa. Acércate y usa 🚶 Moverme.');
    drawMap(p);
  }
  function drawMap(p) {
    const c = $('#camMap'), g = c.getContext('2d'), W = c.width;
    g.clearRect(0, 0, W, W);
    const all = [...pts, ...(p ? [p] : []), st.S];
    const xs = all.map((q) => q.x), ys = all.map((q) => q.y);
    const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
    const R = Math.max(2, ...all.map((q) => Math.max(Math.abs(q.x - cx), Math.abs(q.y - cy)))) * 1.15, k = W / 2 / R;
    const S = (q) => [W / 2 + (q.x - cx) * k, W / 2 + (q.y - cy) * k];
    if (!reloc) { g.fillStyle = '#ffd33d'; g.beginPath(); g.arc(...S(st.S), 7, 0, 7); g.fill(); } // tú
    g.strokeStyle = '#fff'; g.lineWidth = 4; g.beginPath();
    pts.forEach((q, i) => (i ? g.lineTo(...S(q)) : g.moveTo(...S(q)))); if (closed) g.closePath(); g.stroke();
    if (p && pts.length && !closed) { g.setLineDash([8, 6]); g.strokeStyle = '#ffd33d'; g.beginPath(); g.moveTo(...S(pts[pts.length - 1])); g.lineTo(...S(p)); g.stroke(); g.setLineDash([]); }
    pts.forEach((q, i) => { // en "Moverme", la esquina a la que apuntar va en naranja
      const ref = reloc && reloc.refs[reloc.meas.length] === i;
      g.fillStyle = ref ? '#ff8a00' : '#1f6feb'; g.beginPath(); g.arc(...S(q), ref ? 12 : 7, 0, 7); g.fill();
      if (ref) { g.fillStyle = '#fff'; g.font = 'bold 16px system-ui'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(i + 1), ...S(q)); }
    });
    if (p && !closed) { g.fillStyle = '#ffd33d'; g.beginPath(); g.arc(...S(p), 5, 0, 7); g.fill(); }
  }
  // ---- capa de realidad aumentada: proyecta el suelo y las paredes sobre la imagen de la cámara
  const cv = $('#camAR'), g = cv.getContext('2d');
  const E = (p, z = 0) => { const q = toLocal(p); return [q.x, -q.y, z]; }; // plano → Tierra (desde donde estás)
  function toDev(P) { // Tierra → coordenadas del móvil (x derecha, y arriba, z hacia ti)
    const w = [P[0], P[1], P[2] - camH];
    return [M[0] * w[0] + M[3] * w[1] + M[6] * w[2], M[1] * w[0] + M[4] * w[1] + M[7] * w[2], M[2] * w[0] + M[5] * w[1] + M[8] * w[2]];
  }
  const NEAR = 0.05;
  function clipPoly(ds, closedPoly) { // recorta contra el plano cercano (lo que queda detrás de la cámara)
    const out = [], n = ds.length, lim = closedPoly ? n : n - 1;
    const inside = (d) => -d[2] > NEAR;
    const cut = (p, q) => { const t = (-NEAR - p[2]) / (q[2] - p[2]); return [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t, -NEAR]; };
    if (!closedPoly && n && inside(ds[0])) out.push(ds[0]);
    for (let i = 0; i < lim; i++) {
      const p = ds[i], q = ds[(i + 1) % n];
      if (inside(p) && inside(q)) out.push(q);
      else if (inside(p)) out.push(cut(p, q));
      else if (inside(q)) { out.push(cut(p, q)); out.push(q); }
    }
    return out;
  }
  let W = 0, H = 0, F = 1;
  function proj(d) { const z = -d[2]; return [W / 2 + (F * d[0]) / z, H / 2 - (F * d[1]) / z]; }
  function path(P, closedPoly) {
    const s = clipPoly(P.map(toDev), closedPoly).map(proj);
    if (s.length < 2) return false;
    g.beginPath(); s.forEach((q, i) => (i ? g.lineTo(q[0], q[1]) : g.moveTo(q[0], q[1]))); if (closedPoly) g.closePath();
    return true;
  }
  function label(P, text, col = 'rgba(0,0,0,.65)') {
    const d = toDev(P); if (-d[2] < 0.2) return;
    const [x, y] = proj(d);
    g.font = '600 15px system-ui,sans-serif'; const w = g.measureText(text).width + 14;
    g.fillStyle = col; g.beginPath(); g.roundRect(x - w / 2, y - 13, w, 26, 13); g.fill();
    g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, x, y + 1);
  }
  function dot(P, r, fill) {
    const d = toDev(P); if (-d[2] < NEAR * 2) return;
    const [x, y] = proj(d), rr = Math.max(5, Math.min(14, (F * r) / -d[2]));
    g.fillStyle = fill; g.strokeStyle = '#fff'; g.lineWidth = 3; g.beginPath(); g.arc(x, y, rr, 0, 7); g.fill(); g.stroke();
  }
  function wallQuad(p, q, strong) {
    if (path([E(p), E(q), E(q, camCeil), E(p, camCeil)], true)) {
      g.fillStyle = strong ? 'rgba(31,111,235,.32)' : 'rgba(255,211,61,.22)'; g.fill();
    }
    g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1.5;
    for (const e of [[E(p, camCeil), E(q, camCeil)], [E(p), E(p, camCeil)], [E(q), E(q, camCeil)]]) if (path(e, false)) g.stroke();
  }
  function drawAR() {
    raf = requestAnimationFrame(drawAR);
    const dpr = window.devicePixelRatio || 1, cw = cv.clientWidth, ch = cv.clientHeight;
    if (cv.width !== Math.round(cw * dpr) || cv.height !== Math.round(ch * dpr)) { cv.width = Math.round(cw * dpr); cv.height = Math.round(ch * dpr); }
    g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, cw, ch);
    if (!M) return;
    W = cw; H = ch;
    const vw = video.videoWidth || cw, vh = video.videoHeight || ch;
    const scale = Math.max(cw / vw, ch / vh); // la imagen se recorta para llenar la pantalla (object-fit: cover)
    F = (Math.max(vw, vh) / 2 / Math.tan((camFov * Math.PI) / 360)) * scale;
    if (performance.now() - lastDetect > 90) { lastDetect = performance.now(); detectCorner(); }
    if (reloc) return; // mientras te recolocas no sabemos dónde estás: no dibujamos nada
    const tgt = current();
    const ring = (c, rad) => Array.from({ length: 28 }, (_, i) => E({ x: c.x + rad * Math.cos(i / 28 * 2 * Math.PI), y: c.y + rad * Math.sin(i / 28 * 2 * Math.PI) }));
    // suelo de la habitación cerrada
    if (closed && path(pts.map((p) => E(p)), true)) { g.fillStyle = 'rgba(31,111,235,.3)'; g.fill(); }
    // paredes
    const n = pts.length;
    for (let i = 0; i < n - 1; i++) wallQuad(pts[i], pts[i + 1], true);
    if (closed && n > 2) wallQuad(pts[n - 1], pts[0], true);
    if (tgt && n && !closed) wallQuad(pts[n - 1], tgt, false);
    // líneas del suelo
    g.lineCap = 'round';
    const floorLine = (p, q, col, w, dash) => { if (path([E(p), E(q)], false)) { g.setLineDash(dash || []); g.strokeStyle = 'rgba(0,0,0,.35)'; g.lineWidth = w + 3; g.stroke(); g.strokeStyle = col; g.lineWidth = w; g.stroke(); g.setLineDash([]); } };
    for (let i = 0; i < n - 1; i++) floorLine(pts[i], pts[i + 1], '#fff', 4);
    if (closed && n > 2) floorLine(pts[n - 1], pts[0], '#fff', 4);
    if (tgt && n && !closed) floorLine(pts[n - 1], tgt, '#ffd33d', 4, [14, 10]);
    // retícula en el suelo
    if (tgt && !closed) {
      const close = nearFirst(tgt), mag = !!snapOff;
      if (path(ring(tgt, 0.15), true)) { g.fillStyle = close ? 'rgba(46,160,67,.35)' : mag ? 'rgba(63,182,255,.3)' : 'rgba(255,255,255,.18)'; g.fill(); g.strokeStyle = close ? '#2ea043' : mag ? '#3fb6ff' : '#fff'; g.lineWidth = 3; g.stroke(); }
      if (mag) { // marca de esquina detectada
        const sx = W / 2 + snapOff.x, sy = H / 2 + snapOff.y;
        g.strokeStyle = '#3fb6ff'; g.lineWidth = 3; g.beginPath(); g.arc(sx, sy, 9, 0, 7); g.stroke();
        g.setLineDash([4, 4]); g.beginPath(); g.moveTo(W / 2, H / 2); g.lineTo(sx, sy); g.stroke(); g.setLineDash([]);
      }
      if (path(ring(tgt, 0.03), true)) { g.fillStyle = '#ffd33d'; g.fill(); }
    }
    // esquinas y cotas
    pts.forEach((p, i) => dot(E(p), 0.05, i === 0 ? '#2ea043' : '#1f6feb'));
    const segs = []; for (let i = 0; i < n - 1; i++) segs.push([pts[i], pts[i + 1]]); if (closed && n > 2) segs.push([pts[n - 1], pts[0]]);
    segs.forEach(([p, q]) => label(E(mul(add(p, q), 0.5)), fmt(len(sub(q, p)))));
    if (tgt && n && !closed) label(E(mul(add(pts[n - 1], tgt), 0.5)), fmt(len(sub(tgt, pts[n - 1]))), 'rgba(176,136,0,.85)');
  }
  drawAR();

  const btns = () => { $('#camUndo').disabled = !pts.length; $('#camClose').disabled = pts.length < 3; };

  const avgRay = (since) => {
    const s = raw.filter((q) => q.t >= since); if (s.length < 3) return snapOff && M ? rayFrom(M, snapOff) : ray;
    const Ma = s.reduce((acc, q) => acc.map((x, i) => x + q.m[i] / s.length), [0, 0, 0, 0, 0, 0, 0, 0, 0]);
    return rayFrom(Ma, snapOff || { x: 0, y: 0 });
  };
  $('#camAdd').onclick = async () => {
    if (closed || busy || !localNow()) return;
    // medio segundo de lecturas con el móvil quieto: mucho más preciso que una sola
    busy = true; $('#camAdd').disabled = true; const t0 = performance.now() + 150;
    msg('Quieto… midiendo'); await new Promise((res) => setTimeout(res, 650));
    busy = false; $('#camAdd').disabled = false;
    const fp = floorPt(avgRay(t0)); if (!fp) return;
    if (reloc) { relocMeasure(fp); return; }
    const p = snapPt(toRoom(fp));
    if (nearFirst(p)) { closed = true; msg('Habitación cerrada ✓ Pulsa ✓ para guardarla'); update(); btns(); return; }
    pts.push(p); navigator.vibrate?.(30); btns(); update();
    msg(pts.length === 1 ? 'Apunta a la siguiente esquina (en orden). Si queda lejos o tapada: 🚶 Moverme' : 'Sigue con la siguiente esquina. Vuelve a la primera para cerrar.');
  };
  function relocMeasure(v) {
    reloc.meas.push(v);
    if (reloc.meas.length === 1) {
      st.S = sub(pts[reloc.refs[0]], rot(v, st.th));
      if (reloc.refs.length > 1) {
        msg(`✓ Situado. Para más precisión apunta también a la esquina ${reloc.refs[1] + 1} (naranja en el mapa) y pulsa ＋, o pulsa 🚶 Listo`);
        $('#camMove').textContent = '🚶 Listo'; holdMsg = performance.now() + 60000; update(); return;
      }
    } else {
      const [ia, ib] = reloc.refs, [va, vb] = reloc.meas, Pa = pts[ia], Pb = pts[ib];
      const dReal = len(sub(Pb, Pa)), dMed = len(sub(vb, va));
      if (dReal > 0.6 && Math.abs(dMed / dReal - 1) < 0.25) { // corrige también el giro de la brújula
        st.th = Math.atan2(Pb.y - Pa.y, Pb.x - Pa.x) - Math.atan2(vb.y - va.y, vb.x - va.x);
        st.S = mul(add(sub(Pa, rot(va, st.th)), sub(Pb, rot(vb, st.th))), 0.5);
      } else { endReloc('⚠️ Esa segunda esquina no cuadra; me quedo con la primera. Sigue marcando esquinas.'); return; }
    }
    endReloc('✓ Ya sé dónde estás. Sigue marcando esquinas.');
  }
  function endReloc(text) {
    reloc = null; $('#camMove').textContent = '🚶 Moverme'; holdMsg = 0; msg(text); holdMsg = performance.now() + 4000; update();
  }
  $('#camMove').onclick = () => {
    if (reloc) { endReloc(reloc.meas.length ? '✓ Ya sé dónde estás. Sigue marcando esquinas.' : 'Cancelado.'); return; }
    if (!pts.length || closed) { msg(closed ? 'La habitación ya está cerrada.' : 'Primero marca al menos una esquina desde aquí.'); return; }
    const n = pts.length;
    reloc = { refs: n >= 2 ? [n - 1, n - 2] : [n - 1], meas: [] };
    $('#camMove').textContent = '🚶 Cancelar';
    msg(`Ve a tu nuevo sitio (con el móvil a la misma altura). Desde allí apunta a la esquina ${n} (naranja en el mapa) y pulsa ＋`);
    holdMsg = performance.now() + 60000; update();
  };
  $('#camUndo').onclick = () => { if (reloc) { endReloc('Cancelado.'); return; } if (closed) closed = false; else pts.pop(); btns(); update(); };
  $('#camHeight').onclick = async () => {
    const ok = await openDlg('Altura del móvil', `<p class="muted">Distancia del suelo a la cámara mientras escaneas. Sostén el móvil siempre a la misma altura (p. ej. a la altura del pecho).</p>
      <label>Altura del móvil (m) <input id="dH" type="number" step="0.01" value="${camH.toFixed(2)}"></label>
      <label>Altura del techo (m) <input id="dC" type="number" step="0.01" value="${camCeil.toFixed(2)}"></label>
      <label>Campo de visión de la cámara (°) <input id="dF" type="number" step="1" value="${camFov}"></label>
      <p class="muted" style="font-size:13px">Si las líneas dibujadas “resbalan” respecto a la imagen al girar el móvil, sube o baja el campo de visión hasta que se queden quietas.</p>`);
    if (!ok) return;
    if (num('#dH') > 0.3 && Math.abs(num('#dH') - camH) > 0.004) { camH = num('#dH'); localStorage.setItem('planoar.camH', camH); }
    if (num('#dC') > 1.5) camCeil = num('#dC');
    if (num('#dF') > 30 && num('#dF') < 120) { camFov = num('#dF'); localStorage.setItem('planoar.camFov', camFov); }
    hBtn(); update();
  };
  $('#camCal').onclick = async () => {
    const v = ray; if (!v || v.z > -0.05) { alert('Apunta primero la cruz a un punto del suelo.'); return; }
    const ok = await openDlg('Calibrar altura', `<p class="muted">Apunta la cruz a un punto del suelo cuya distancia hasta tus pies conozcas (mídela con un metro) y escríbela. La app ajusta la altura y las medidas serán más precisas.</p>
      <label>Distancia real hasta ese punto (m) <input id="dD" type="number" step="0.01" value="2.00"></label>`, 'Calibrar');
    if (!ok || !(num('#dD') > 0.2)) return;
    camH = num('#dD') * -v.z / Math.hypot(v.x, v.y); localStorage.setItem('planoar.camH', camH);
    localStorage.setItem('planoar.camCal', '1'); $('#camAuto').classList.remove('pulse');
    msg('✓ Calibrado. Quieto en el centro, marca cada esquina con ＋'); hBtn(); update();
  };
  function stop() {
    window.removeEventListener('deviceorientation', onOri); window.removeEventListener('devicemotion', onMotion); cancelAnimationFrame(raf);
    stream.getTracks().forEach((t) => t.stop()); video.srcObject = null; ov.hidden = true;
  }
  $('#camExit').onclick = stop;
  $('#camClose').onclick = async () => {
    if (pts.length < 3) return;
    let P = pts.map((p) => ({ ...p }));
    stop();
    if ($('#camSnap').checked) P = orthogonalize(P);
    const ok = await openDlg('Guardar habitación', `
      <label>Nombre <input id="dName" value="Habitación ${project.rooms.length + 1}" list="rn3"></label>
      <datalist id="rn3">${['Salón', 'Cocina', 'Dormitorio', 'Baño', 'Pasillo', 'Recibidor', 'Terraza', 'Despacho'].map((n) => `<option value="${n}">`).join('')}</datalist>
      <label>Altura del techo (m) <input id="dH" type="number" step="0.01" value="${camCeil.toFixed(2)}"></label>
      <p class="muted" style="font-size:13px">Consejo: luego toca cada pared y corrige su longitud con un metro o láser para más precisión.</p>`, 'Guardar');
    if (!ok) return;
    const minX = Math.min(...P.map((p) => p.x)), minY = Math.min(...P.map((p) => p.y)), o = freeSpot(0);
    const r = newRoom(P.map((p) => ({ x: p.x - minX + o.x, y: p.y - minY + o.y })), $('#dName').value);
    r.height = num('#dH') || 2.5; r.camH = camH; touch(); fit(); render();
    sel = { room: r, wall: 0 }; render();
    $('#hint').textContent = '📐 Para afinar: mide esta pared de verdad y pulsa “Corregir toda la habitación”';
  };
  btns();
  update();
  const calibrated = localStorage.getItem('planoar.camCal');
  $('#camAuto').classList.toggle('pulse', !calibrated);
  msg(calibrated ? 'Quédate en el centro de la habitación. Pon el círculo en una esquina del suelo y pulsa ＋'
    : 'Primero pulsa 📏 Medir altura (la app la mide sola). Después, quieto en el centro, marca cada esquina con ＋');
}

// ---------------------------------------------------------------- PWA
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
renderHome();
