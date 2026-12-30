import { app, BrowserWindow, globalShortcut, clipboard, ClipboardItem, nativeImage, screen, ipcMain, dialog } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import os from 'node:os'
import { writeFile, rm } from 'node:fs/promises'
import { loadConfig, saveConfig, xdgDataDir } from './config'
import { isKdeDesktop, getKdeBindingStatus, registerKdeBinding, clearKdeBinding } from './kdeShortcut'

const SHOT_TARGET = {
  id: 'thinkerkit-screenshot.desktop',
  name: 'Thinkerkit 区域截图',
  flag: '--screenshot'
}

let electronShotStatus = { ok: false, accelerator: '', reason: '' }
let isCapturing = false
const pinWindows = new Set()
const pinFiles = new Map()

export function getPinFileByWebContentsId(id) {
  return pinFiles.get(id) || null
}

const PIN_TOOLBAR_H = 46

function savedShotShortcut() {
  return (loadConfig().screenshot && loadConfig().screenshot.shortcut) || ''
}

export function getScreenshotCommand() {
  return app.isPackaged
    ? `${process.execPath} --screenshot`
    : `${process.execPath} ${app.getAppPath()} --screenshot`
}

function registerElectronShot(acc) {
  try {
    globalShortcut.unregister(acc)
  } catch {
    /* ignore */
  }
  try {
    return Boolean(globalShortcut.register(acc, () => runRegionScreenshot()))
  } catch {
    return false
  }
}

export async function getScreenshotShortcutInfo() {
  if (isKdeDesktop()) {
    const st = await getKdeBindingStatus(SHOT_TARGET)
    return st
  }
  return { ...electronShotStatus, backend: 'electron' }
}

export async function registerScreenshotShortcut(accelerator) {
  const acc = String(accelerator || '').trim()
  if (isKdeDesktop()) {
    const res = await registerKdeBinding(SHOT_TARGET, acc, getScreenshotCommand())
    if (res.ok) saveConfig({ screenshot: { shortcut: res.accelerator } })
    return { ...res, message: res.ok ? `截图快捷键已生效：${res.accelerator}` : res.reason }
  }
  if (!acc) return { ok: false, accelerator: '', reason: '快捷键不能为空', message: '快捷键不能为空' }
  const ok = registerElectronShot(acc)
  electronShotStatus = { ok, accelerator: acc, reason: ok ? '' : '快捷键注册失败（可能被占用）' }
  if (ok) saveConfig({ screenshot: { shortcut: acc } })
  return { ...electronShotStatus, message: ok ? `截图快捷键已生效：${acc}` : electronShotStatus.reason }
}

export async function clearScreenshotShortcut() {
  if (isKdeDesktop()) {
    const res = await clearKdeBinding(SHOT_TARGET)
    saveConfig({ screenshot: { shortcut: '' } })
    return { ...res, message: '已清除截图快捷键' }
  }
  const prev = electronShotStatus.accelerator
  if (prev) {
    try {
      globalShortcut.unregister(prev)
    } catch {
      /* ignore */
    }
  }
  electronShotStatus = { ok: false, accelerator: '', reason: '已清除快捷键' }
  saveConfig({ screenshot: { shortcut: '' } })
  return { ...electronShotStatus, message: '已清除截图快捷键' }
}

export function restoreScreenshotShortcut() {
  const acc = savedShotShortcut()
  if (!acc || isKdeDesktop()) return // KDE 由系统 KGlobalAccel 持久加载
  registerElectronShot(acc)
}

function timestampName() {
  const d = new Date()
  const p = (n) => String(n).padStart(2, '0')
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

async function runSpectacleRegion(outFile) {
  return new Promise((resolve) => {
    const child = execFile('spectacle', ['-r', '-b', '-n', '-o', outFile], { timeout: 120000 }, () => {})
    let exited = false
    let exitCode: number | null = null
    child.on('exit', (code) => {
      exited = true
      exitCode = code
    })
    const start = Date.now()
    let graceStart = null
    const timer = setInterval(async () => {
      if (Date.now() - start > 90000) {
        clearInterval(timer)
        try {
          child.kill()
        } catch {
          /* ignore */
        }
        resolve(false)
        return
      }
      if (existsSync(outFile)) {
        try {
          const s1 = statSync(outFile).size
          if (s1 > 0) {
            clearInterval(timer)
            await sleep(300)
            resolve(statSync(outFile).size > 0)
            return
          }
        } catch {
          /* still writing */
        }
      }
      if (exited) {
        // 进程退出后再给 4 秒收尾（兼容 Spectacle 单实例把请求转交给已开进程后自身提前退出的情况）
        if (!graceStart) graceStart = Date.now()
        if (Date.now() - graceStart > 4000) {
          clearInterval(timer)
          resolve(false)
        }
      }
    }, 200)
  })
}

/** 把截图作为无边框置顶悬浮窗贴在屏幕最上方；可拖动移动，双击或按 Esc 关闭 */
export function showPinWindow(file) {
  const img = nativeImage.createFromPath(file)
  if (img.isEmpty()) return null
  const cursor = screen.getCursorScreenPoint()
  const display = screen.getDisplayNearestPoint(cursor)
  const area = display.workArea
  const scale = display.scaleFactor || 1
  const raw = img.getSize()
  let width = Math.max(80, Math.round(raw.width / scale))
  let height = Math.max(60, Math.round(raw.height / scale))
  // 防止截屏区域过大把整张桌面盖住：最大不超过当前屏幕工作区的 85%
  const maxW = Math.round(area.width * 0.85)
  const maxH = Math.round(area.height * 0.85) - PIN_TOOLBAR_H
  if (width > maxW || height > maxH) {
    const k = Math.min(maxW / width, maxH / height)
    width = Math.round(width * k)
    height = Math.round(height * k)
  }
  const winHeight = height + PIN_TOOLBAR_H
  let x = cursor.x + 16
  let y = cursor.y + 16
  if (x + width > area.x + area.width - 8) x = Math.max(area.x + 8, area.x + area.width - width - 12)
  if (y + winHeight > area.y + area.height - 8) y = Math.max(area.y + 8, area.y + area.height - winHeight - 12)
  x = Math.max(area.x + 4, Math.min(x, area.x + area.width - width - 4))
  y = Math.max(area.y + 4, Math.min(y, area.y + area.height - winHeight - 4))

  const htmlPath = join(os.tmpdir(), `thinkerkit-pin-${Date.now()}-${Math.floor(Math.random() * 1e5)}.html`)
  const srcUrl = img.toDataURL()
  const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>贴图</title>
<style>
html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent;user-select:none;-webkit-user-select:none;font-family:system-ui,sans-serif;}
body{display:flex;flex-direction:column;}
.stage{position:relative;flex:1;min-height:0;overflow:hidden;background:#ffffff;}
.stage img{position:absolute;left:0;top:0;display:block;width:100%;height:100%;object-fit:contain;transform-origin:0 0;user-select:none;}
.stage img{cursor:grab;}
.stage.panning img{cursor:grabbing;}
#overlay{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;pointer-events:none;overflow:visible;}
#overlay.active{cursor:default;}
.ocr-line{position:absolute;color:transparent;white-space:pre;line-height:1;overflow:visible;font-family:sans-serif;pointer-events:none;}
.ocr-line span{padding:0;margin:0;}
.ocr-line span.sel{background:rgba(20,184,166,0.38);}
#drawLayer{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;pointer-events:none;z-index:8;}
#transView{position:absolute;left:0;top:0;width:100%;height:100%;transform-origin:0 0;box-sizing:border-box;padding:14px 16px;display:none;background:#ffffff;color:#1f2937;font-size:15px;line-height:1.7;overflow:hidden;user-select:text;-webkit-user-select:text;cursor:text;white-space:pre-wrap;word-break:break-word;z-index:5;}
#rubber{position:fixed;border:1px solid rgba(13,148,136,0.9);background:rgba(20,184,166,0.12);display:none;pointer-events:none;z-index:9999;}
.bar{flex:0 0 ${PIN_TOOLBAR_H}px;height:${PIN_TOOLBAR_H}px;background:#f8fafc;border-top:1px solid rgba(216,222,232,0.9);display:flex;align-items:center;overflow-x:auto;scrollbar-width:none;box-sizing:border-box;padding:7px 6px;position:relative;z-index:20;}
.bar::-webkit-scrollbar{display:none;}
.bar-row{display:flex;align-items:center;width:max-content;margin:0 auto;flex-shrink:0;}
.bar button{height:30px;padding:0 8px;flex-shrink:0;border:1px solid #cbd5e1;border-radius:5px;background:#ffffff;color:#1f2937;font-size:14px;cursor:pointer;line-height:1;}
.bar button + button{margin-left:4px;}
.bar button:hover:not(:disabled){background:#eef2f7;}
.bar button:disabled{color:#64748b;cursor:default;}
.bar button.tool-on{background:#14b8a6;border-color:#14b8a6;color:#ffffff;}
.hint-text{position:absolute;right:8px;top:12px;max-width:24%;font-size:11px;color:#475569;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;pointer-events:none;}
@media (max-width:680px){.bar .hint-text{display:none;}}
.hint-text.err{color:#dc2626;}
</style></head>
<body>
<div class="stage" id="stage">
  <img src="${srcUrl}" alt="" title="" />
  <div id="overlay"></div>
  <div id="transView"></div>
  <canvas id="drawLayer"></canvas>
</div>
<div class="bar">
  <div class="bar-row">
    <button id="ocrBtn" type="button">识别文字</button><button id="transBtn" type="button">翻译</button><button id="srcBtn" type="button">原文</button><button id="dstBtn" type="button">译文</button><button id="zoomInBtn" type="button">放大</button><button id="zoomOutBtn" type="button">缩小</button><button id="mosaicToolBtn" type="button">马赛克</button><button id="brushToolBtn" type="button">画笔</button><button id="rectToolBtn" type="button">方框</button><button id="arrowToolBtn" type="button">箭头</button><button id="undoDrawBtn" type="button">撤销</button><button id="clearDrawBtn" type="button">清除</button><button id="copyImgBtn" type="button">复制图</button><button id="saveImgBtn" type="button">存图</button>
  </div>
</div>
<div id="rubber"></div>
<script>
var scale = 1, tx = 0, ty = 0;
var stageEl = document.getElementById('stage');
var imgEl = document.querySelector('.stage img');
var overlayEl = document.getElementById('overlay');
var transViewEl = document.getElementById('transView');
var drawCanvas = document.getElementById('drawLayer');
var rubberEl = document.getElementById('rubber');
var ocrBtn = document.getElementById('ocrBtn');
var transBtn = document.getElementById('transBtn');
var srcBtn = document.getElementById('srcBtn');
var dstBtn = document.getElementById('dstBtn');
var zoomInBtn = document.getElementById('zoomInBtn');
var zoomOutBtn = document.getElementById('zoomOutBtn');
var mosaicToolBtn = document.getElementById('mosaicToolBtn');
var rectToolBtn = document.getElementById('rectToolBtn');
var arrowToolBtn = document.getElementById('arrowToolBtn');
var brushToolBtn = document.getElementById('brushToolBtn');
var undoDrawBtn = document.getElementById('undoDrawBtn');
var clearDrawBtn = document.getElementById('clearDrawBtn');
var copyImgBtn = document.getElementById('copyImgBtn');
var saveImgBtn = document.getElementById('saveImgBtn');
var ocrHint = null;

var ocrData = null;
var transCache = '';
var spanMeta = [];
var selText = '';
var drag = null;

var tool = null; // null | 'mosaic' | 'rect' | 'arrow'
var selectMode = false; // OCR 拉框选字模式；false 时为左键平移视野的看图浏览态
var panDrag = null;
var shapes = []; // { type, ... } in natural image coordinates
var currentShape = null;
var nW = 0, nH = 0;
var pixCanvas = null;
var hintEl = document.createElement('span');
hintEl.className = 'hint-text';
hintEl.id = 'ocrHint';
document.querySelector('.bar').appendChild(hintEl);
ocrHint = hintEl;
function setHint(text, isErr) {
  ocrHint.className = isErr ? 'hint-text err' : 'hint-text';
  ocrHint.textContent = text || '';
}

function naturalSize() {
  if (!nW || !nH) {
    nW = imgEl.naturalWidth || 1;
    nH = imgEl.naturalHeight || 1;
  }
  return { w: nW, h: nH };
}
function buildPixelCanvas() {
  var sz = naturalSize();
  var small = document.createElement('canvas');
  var factor = 14;
  small.width = Math.max(1, Math.round(sz.w / factor));
  small.height = Math.max(1, Math.round(sz.h / factor));
  var sctx = small.getContext('2d');
  sctx.drawImage(imgEl, 0, 0, small.width, small.height);
  pixCanvas = document.createElement('canvas');
  pixCanvas.width = sz.w;
  pixCanvas.height = sz.h;
  var pctx = pixCanvas.getContext('2d');
  pctx.imageSmoothingEnabled = false;
  pctx.drawImage(small, 0, 0, sz.w, sz.h);
}
function drawMosaicsTo(ctx, list, sz) {
  var mosaics = list.filter(function (s) { return s.type === 'mosaic' && s.points.length > 0; });
  if (!mosaics.length || !pixCanvas) return;
  var mask = document.createElement('canvas');
  mask.width = sz.w;
  mask.height = sz.h;
  var mctx = mask.getContext('2d');
  var radius = Math.max(8, Math.round(sz.w * 0.016));
  mctx.strokeStyle = '#000';
  mctx.fillStyle = '#000';
  mctx.lineCap = 'round';
  mctx.lineJoin = 'round';
  mctx.lineWidth = radius * 2;
  for (var i = 0; i < mosaics.length; i++) {
    var pts = mosaics[i].points;
    mctx.beginPath();
    mctx.moveTo(pts[0].x, pts[0].y);
    for (var j = 1; j < pts.length; j++) mctx.lineTo(pts[j].x, pts[j].y);
    if (pts.length === 1) mctx.lineTo(pts[0].x + 0.01, pts[0].y);
    mctx.stroke();
  }
  mctx.globalCompositeOperation = 'source-in';
  mctx.drawImage(pixCanvas, 0, 0, sz.w, sz.h);
  mctx.globalCompositeOperation = 'source-over';
  ctx.drawImage(mask, 0, 0, sz.w, sz.h);
}
function drawShapesTo(ctx, list, sz) {
  drawMosaicsTo(ctx, list, sz);
  var lw = Math.max(2, Math.round(sz.w * 0.003));
  ctx.strokeStyle = '#ef4444';
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (var i = 0; i < list.length; i++) {
    var s = list[i];
    if (s.type === 'brush' && s.points.length > 0) {
      ctx.lineWidth = Math.round(lw * 1.8);
      ctx.beginPath();
      ctx.moveTo(s.points[0].x, s.points[0].y);
      for (var k = 1; k < s.points.length; k++) ctx.lineTo(s.points[k].x, s.points[k].y);
      if (s.points.length === 1) ctx.lineTo(s.points[0].x + 0.01, s.points[0].y);
      ctx.stroke();
      ctx.lineWidth = lw;
    } else if (s.type === 'rect') {
      var x = Math.min(s.x0, s.x1), y = Math.min(s.y0, s.y1);
      var w = Math.abs(s.x1 - s.x0), h = Math.abs(s.y1 - s.y0);
      ctx.strokeRect(x, y, w, h);
    } else if (s.type === 'arrow') {
      var ang = Math.atan2(s.y1 - s.y0, s.x1 - s.x0);
      var head = Math.max(10, lw * 5);
      ctx.beginPath();
      ctx.moveTo(s.x0, s.y0);
      ctx.lineTo(s.x1, s.y1);
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x1 - head * Math.cos(ang - Math.PI / 6), s.y1 - head * Math.sin(ang - Math.PI / 6));
      ctx.moveTo(s.x1, s.y1);
      ctx.lineTo(s.x1 - head * Math.cos(ang + Math.PI / 6), s.y1 - head * Math.sin(ang + Math.PI / 6));
      ctx.stroke();
    }
  }
}
function layoutCanvasBox() {
  if (!imgEl.complete || !imgEl.naturalWidth) return;
  var sz = naturalSize();
  if (drawCanvas.width !== sz.w) { drawCanvas.width = sz.w; drawCanvas.height = sz.h; }
  var bw = stageEl.clientWidth, bh = stageEl.clientHeight;
  var fit = Math.min(bw / sz.w, bh / sz.h);
  var cw = sz.w * fit, ch = sz.h * fit;
  drawCanvas.style.left = ((bw - cw) / 2).toFixed(2) + 'px';
  drawCanvas.style.top = ((bh - ch) / 2).toFixed(2) + 'px';
  drawCanvas.style.width = cw.toFixed(2) + 'px';
  drawCanvas.style.height = ch.toFixed(2) + 'px';
}
function redrawDrawLayer() {
  layoutCanvasBox();
  var ctx = drawCanvas.getContext('2d');
  var sz = naturalSize();
  ctx.clearRect(0, 0, sz.w, sz.h);
  drawShapesTo(ctx, currentShape ? shapes.concat([currentShape]) : shapes, sz);
}
function toImagePoint(clientX, clientY) {
  var r = drawCanvas.getBoundingClientRect();
  var sz = naturalSize();
  return { x: (clientX - r.left) * (sz.w / r.width), y: (clientY - r.top) * (sz.h / r.height) };
}
function applyTransform() {
  var t = 'translate(' + tx.toFixed(2) + 'px, ' + ty.toFixed(2) + 'px) scale(' + scale.toFixed(4) + ')';
  imgEl.style.transform = t;
  overlayEl.style.transform = t;
  transViewEl.style.transform = t;
  drawCanvas.style.transform = t;
}
function updateMoveMode() {
  var browse = !tool && !selectMode;
  var isTransShown = transViewEl.style.display === 'block';
  stageEl.classList.toggle('browse-pan', browse);
  // 拉框层始终保留在 DOM 中，但只在选字模式下接收鼠标；浏览态鼠标穿透到下方图片触发平移
  if (!browse) overlayEl.style.display = '';
  overlayEl.style.pointerEvents = (!browse && !tool && overlayEl.classList.contains('active')) ? 'auto' : 'none';
  drawCanvas.style.pointerEvents = tool ? 'auto' : 'none';
  stageEl.style.cursor = (browse && !isTransShown) ? 'grab' : 'default';
}
function zoomAt(factor, mx, my) {
  var next = Math.min(12, Math.max(0.25, scale * factor));
  var realFactor = next / scale;
  tx = mx - (mx - tx) * realFactor;
  ty = my - (my - ty) * realFactor;
  scale = next;
  applyTransform();
}
function renderOverlay() {
  overlayEl.innerHTML = '';
  spanMeta = [];
  selText = '';
  if (!ocrData || !ocrData.items || !ocrData.items.length || !ocrData.imgW || !ocrData.imgH) {
    overlayEl.classList.remove('active');
    return;
  }
  var bw = stageEl.clientWidth, bh = stageEl.clientHeight;
  var fit = Math.min(bw / ocrData.imgW, bh / ocrData.imgH);
  var cw = ocrData.imgW * fit, ch = ocrData.imgH * fit;
  var ox = (bw - cw) / 2, oy = (bh - ch) / 2;
  for (var i = 0; i < ocrData.items.length; i++) {
    var it = ocrData.items[i];
    var d = document.createElement('div');
    d.className = 'ocr-line';
    var h = Math.max(6, it.h * fit);
    d.style.left = (ox + it.x * fit).toFixed(2) + 'px';
    d.style.top = (oy + it.y * fit).toFixed(2) + 'px';
    d.style.width = (it.w * fit).toFixed(2) + 'px';
    d.style.height = h.toFixed(2) + 'px';
    d.style.lineHeight = h.toFixed(2) + 'px';
    d.style.fontSize = Math.max(8, h * 0.76).toFixed(1) + 'px';
    var chars = Array.from(it.text);
    for (var j = 0; j < chars.length; j++) {
      var sp = document.createElement('span');
      sp.textContent = chars[j];
      d.appendChild(sp);
      spanMeta.push({ el: sp, itemIdx: i, charIdx: j, rect: null });
    }
    overlayEl.appendChild(d);
  }
  overlayEl.classList.add('active');
}
function clearSelection() {
  for (var i = 0; i < spanMeta.length; i++) spanMeta[i].el.classList.remove('sel');
  selText = '';
}
function computeSelection(x0, y0, x1, y1) {
  var L = Math.min(x0, x1), R = Math.max(x0, x1);
  var T = Math.min(y0, y1), B = Math.max(y0, y1);
  for (var i = 0; i < spanMeta.length; i++) {
    var m = spanMeta[i], r = m.rect;
    var hit = r && r.right > L && r.left < R && r.bottom > T && r.top < B;
    if (hit) m.el.classList.add('sel'); else m.el.classList.remove('sel');
  }
  var parts = [];
  var lastY = null, lastH = 0;
  for (var k = 0; k < ocrData.items.length; k++) {
    var idxs = [];
    for (var s = 0; s < spanMeta.length; s++) {
      if (spanMeta[s].itemIdx === k && spanMeta[s].el.classList.contains('sel')) idxs.push(spanMeta[s].charIdx);
    }
    if (!idxs.length) continue;
    var seg = ocrData.items[k].text.slice(idxs[0], idxs[idxs.length - 1] + 1);
    var y = ocrData.items[k].y, hh = ocrData.items[k].h || 10;
    if (lastY !== null && Math.abs(y - lastY) < Math.max(hh, lastH) * 0.6) {
      parts[parts.length - 1] += seg;
    } else {
      parts.push(seg);
      lastY = y;
      lastH = hh;
    }
  }
  selText = parts.join(String.fromCharCode(10));
}
function onMove(e) {
  if (!drag) return;
  var cx = e.clientX, cy = e.clientY;
  var L = Math.min(drag.x0, cx), T = Math.min(drag.y0, cy);
  rubberEl.style.left = L + 'px';
  rubberEl.style.top = T + 'px';
  rubberEl.style.width = Math.abs(cx - drag.x0) + 'px';
  rubberEl.style.height = Math.abs(cy - drag.y0) + 'px';
  if (Math.abs(cx - drag.x0) > 4 || Math.abs(cy - drag.y0) > 4) drag.moved = true;
  computeSelection(drag.x0, drag.y0, cx, cy);
}
function onUp() {
  if (!drag) return;
  rubberEl.style.display = 'none';
  var moved = drag.moved;
  drag = null;
  if (!moved) {
    clearSelection();
    setHint('', false);
    return;
  }
  if (selText && window.api && window.api.copyText) window.api.copyText(selText);
  setHint(selText ? ('已复制 ' + Array.from(selText).length + ' 字') : '', false);
}
overlayEl.addEventListener('mousedown', function (e) {
  if (e.button !== 0 || tool || !selectMode) return;
  e.preventDefault();
  for (var i = 0; i < spanMeta.length; i++) spanMeta[i].rect = spanMeta[i].el.getBoundingClientRect();
  drag = { x0: e.clientX, y0: e.clientY, moved: false };
  rubberEl.style.left = e.clientX + 'px';
  rubberEl.style.top = e.clientY + 'px';
  rubberEl.style.width = '0px';
  rubberEl.style.height = '0px';
  rubberEl.style.display = 'block';
});
// 看图器视野平移（左键拖动改内部 tx/ty，不请求系统移动窗口；Alt/Meta 留给系统窗口手势）
window.addEventListener('mousedown', function (e) {
  if (e.button !== 0 || tool || selectMode || e.altKey || e.metaKey) return;
  if (e.target && e.target.closest && e.target.closest('.bar')) return;
  if (transViewEl.style.display === 'block') return;
  e.preventDefault();
  panDrag = { startX: e.clientX, startY: e.clientY, tx0: tx, ty0: ty };
  stageEl.classList.add('panning');
  stageEl.style.cursor = 'grabbing';
});
window.addEventListener('mousemove', function (e) {
  if (!panDrag) return;
  tx = panDrag.tx0 + (e.clientX - panDrag.startX);
  ty = panDrag.ty0 + (e.clientY - panDrag.startY);
  applyTransform();
});
window.addEventListener('mouseup', function () {
  if (!panDrag) return;
  panDrag = null;
  stageEl.classList.remove('panning');
  updateMoveMode();
});
window.addEventListener('mousemove', onMove);
window.addEventListener('mouseup', onUp);
document.addEventListener('keydown', function (e) {
  if (e.key === '+' || e.key === '=' || e.key === '-' || e.key === '_') {
    buttonZoom((e.key === '-' || e.key === '_') ? 1 / 1.15 : 1.15);
    return;
  }
  if (e.key === '0' && !e.ctrlKey && !e.metaKey) { scale = 1; tx = 0; ty = 0; applyTransform(); return; }
  if (e.key === 'Escape') {
    if (tool) { setTool(null); updateMoveMode(); return; }
    if (selectMode) { selectMode = false; updateMoveMode(); setHint('', false); return; }
    window.close();
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'a' || e.key === 'A') && ocrData && !tool) {
    e.preventDefault();
    for (var i = 0; i < spanMeta.length; i++) spanMeta[i].el.classList.add('sel');
    selText = ocrData.items.map(function (it) { return it.text; }).join(String.fromCharCode(10));
    if (window.api && window.api.copyText) window.api.copyText(selText);
    return;
  }
  if ((e.ctrlKey || e.metaKey) && (e.key === 'c' || e.key === 'C')) {
    var nativeSel = String(window.getSelection ? (window.getSelection() || '') : '');
    var toCopy = nativeSel || selText;
    if (toCopy && window.api && window.api.copyText) {
      e.preventDefault();
      window.api.copyText(toCopy);
    }
  }
});
imgEl.addEventListener('dblclick', function () { if (!ocrData && !tool) window.close(); });
window.addEventListener('resize', function () { if (ocrData) renderOverlay(); redrawDrawLayer(); });
window.addEventListener('wheel', function (e) {
  if (e.target && e.target.closest && e.target.closest('.bar')) return;
  e.preventDefault();
  zoomAt(e.deltaY < 0 ? 1.15 : 1 / 1.15, e.clientX, e.clientY);
}, { passive: false });

function showOriginalView() {
  transViewEl.style.display = 'none';
  transViewEl.textContent = '';
  overlayEl.style.display = '';
  drawCanvas.style.visibility = 'visible';
  if (ocrData) renderOverlay();
}
function showTranslatedView(txt) {
  transCache = txt || '';
  overlayEl.classList.remove('active');
  overlayEl.style.display = 'none';
  transViewEl.textContent = transCache;
  transViewEl.style.display = 'block';
  drawCanvas.style.visibility = 'hidden';
}
function runOcr() {
  if (ocrBtn.disabled || !window.api || !window.api.recognizePinText) return;
  transViewEl.style.display = 'none';
  overlayEl.style.display = '';
  ocrBtn.disabled = true;
  ocrBtn.textContent = '识别中…';
  setHint('', false);
  window.api.recognizePinText().then(function (r) {
    ocrBtn.disabled = false;
    ocrBtn.textContent = '识别文字';
    if (r && r.ok) {
      ocrData = r;
      selectMode = true;
      showOriginalView();
      updateMoveMode();
      setHint('左键拉框选字', false);
    } else {
      setHint((r && r.message) ? r.message : '识别失败', true);
    }
  }).catch(function (err) {
    ocrBtn.disabled = false;
    ocrBtn.textContent = '识别文字';
    setHint('调用出错：' + String((err && err.message) || err), true);
  });
}
function runTranslate() {
  if (transBtn.disabled || !window.api || !window.api.translatePinText) return;
  transBtn.disabled = true;
  transBtn.textContent = '翻译中…';
  setHint('', false);
  var known = (typeof ocrData !== 'undefined' && ocrData && typeof ocrData.text === 'string') ? ocrData.text : null;
  window.api.translatePinText(known).then(function (r) {
    transBtn.disabled = false;
    transBtn.textContent = '翻译';
    if (r && r.ok) {
      selectMode = false;
      showTranslatedView(r.translated || '');
      updateMoveMode();
      setHint('已显示译文', false);
    } else {
      setHint((r && r.message) ? r.message : '翻译失败', true);
    }
  }).catch(function (err) {
    transBtn.disabled = false;
    transBtn.textContent = '翻译';
    setHint('翻译调用出错：' + String((err && err.message) || err), true);
  });
}
function buttonZoom(factor) {
  var cx = stageEl.clientWidth / 2, cy = stageEl.clientHeight / 2;
  var fallback = function () { zoomAt(factor, cx, cy); };
  if (window.api && window.api.getPinCursorPos) {
    window.api.getPinCursorPos().then(function (p) {
      if (p && p.x >= 0 && p.x <= stageEl.clientWidth && p.y >= 0 && p.y < stageEl.clientHeight) zoomAt(factor, p.x, p.y);
      else fallback();
    }).catch(fallback);
  } else fallback();
}
zoomInBtn.addEventListener('click', function (e) { e.stopPropagation(); buttonZoom(1.15); });
zoomOutBtn.addEventListener('click', function (e) { e.stopPropagation(); buttonZoom(1 / 1.15); });
ocrBtn.addEventListener('click', function (e) { e.stopPropagation(); runOcr(); });
transBtn.addEventListener('click', function (e) { e.stopPropagation(); runTranslate(); });
srcBtn.addEventListener('click', function (e) {
  e.stopPropagation();
  selectMode = false;
  setTool(null);
  if (ocrData) { showOriginalView(); setHint('', false); } else { runOcr(); }
  updateMoveMode();
});
dstBtn.addEventListener('click', function (e) {
  e.stopPropagation();
  selectMode = false;
  setTool(null);
  if (transCache) { showTranslatedView(transCache); setHint('', false); } else { runTranslate(); }
  updateMoveMode();
});

// ---------- 标注工具（马赛克 / 方框 / 箭头）与导出成品图 ----------
function setTool(t) {
  tool = (tool === t) ? null : t;
  mosaicToolBtn.classList.toggle('tool-on', tool === 'mosaic');
  rectToolBtn.classList.toggle('tool-on', tool === 'rect');
  arrowToolBtn.classList.toggle('tool-on', tool === 'arrow');
  brushToolBtn.classList.toggle('tool-on', tool === 'brush');
  if (tool) {
    if (transViewEl.style.display === 'block') showOriginalView();
    drawCanvas.style.pointerEvents = 'auto';
    drawCanvas.style.cursor = 'crosshair';
  } else {
    drawCanvas.style.pointerEvents = 'none';
    drawCanvas.style.cursor = 'default';
  }
  updateMoveMode();
}
mosaicToolBtn.addEventListener('click', function (e) { e.stopPropagation(); setTool('mosaic'); });
rectToolBtn.addEventListener('click', function (e) { e.stopPropagation(); setTool('rect'); });
arrowToolBtn.addEventListener('click', function (e) { e.stopPropagation(); setTool('arrow'); });
brushToolBtn.addEventListener('click', function (e) { e.stopPropagation(); setTool('brush'); });
drawCanvas.addEventListener('mousedown', function (e) {
  if (!tool || e.button !== 0) return;
  e.preventDefault();
  e.stopPropagation();
  var p = toImagePoint(e.clientX, e.clientY);
  if (tool === 'mosaic' || tool === 'brush') currentShape = { type: tool, points: [p] };
  else if (tool === 'rect') currentShape = { type: 'rect', x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  else if (tool === 'arrow') currentShape = { type: 'arrow', x0: p.x, y0: p.y, x1: p.x, y1: p.y };
  redrawDrawLayer();
});
window.addEventListener('mousemove', function (e) {
  if (!currentShape) return;
  var p = toImagePoint(e.clientX, e.clientY);
  if (currentShape.type === 'mosaic' || currentShape.type === 'brush') currentShape.points.push(p);
  else { currentShape.x1 = p.x; currentShape.y1 = p.y; }
  redrawDrawLayer();
});
window.addEventListener('mouseup', function () {
  if (!currentShape) return;
  if (currentShape.type !== 'mosaic' && currentShape.type !== 'brush' && Math.abs(currentShape.x1 - currentShape.x0) < 4 && Math.abs(currentShape.y1 - currentShape.y0) < 4) {
    currentShape = null;
    redrawDrawLayer();
    return;
  }
  shapes.push(currentShape);
  currentShape = null;
  redrawDrawLayer();
});
undoDrawBtn.addEventListener('click', function (e) {
  e.stopPropagation();
  shapes.pop();
  redrawDrawLayer();
});
clearDrawBtn.addEventListener('click', function (e) {
  e.stopPropagation();
  shapes = [];
  currentShape = null;
  redrawDrawLayer();
});
function composeDataUrl() {
  if (!pixCanvas) buildPixelCanvas();
  var sz = naturalSize();
  var c = document.createElement('canvas');
  c.width = sz.w;
  c.height = sz.h;
  var ctx = c.getContext('2d');
  ctx.drawImage(imgEl, 0, 0, sz.w, sz.h);
  drawShapesTo(ctx, shapes, sz);
  return c.toDataURL('image/png');
}
function exportImage(mode, btn) {
  if (btn.disabled || !window.api || !window.api.exportPinImage) return;
  btn.disabled = true;
  var dataUrl;
  try {
    dataUrl = composeDataUrl();
  } catch (err) {
    btn.disabled = false;
    setHint('生成图片失败', true);
    return;
  }
  window.api.exportPinImage(mode, dataUrl).then(function (r) {
    btn.disabled = false;
    if (r && r.ok) {
      if (mode === 'copy') setHint('图片已复制到剪贴板', false);
      else if (!r.cancelled) setHint('图片已保存', false);
      else setHint('', false);
    } else {
      setHint((r && r.message) ? r.message : '操作失败', true);
    }
  }).catch(function (err) {
    btn.disabled = false;
    setHint('导出出错：' + String((err && err.message) || err), true);
  });
}
copyImgBtn.addEventListener('click', function (e) { e.stopPropagation(); exportImage('copy', copyImgBtn); });
saveImgBtn.addEventListener('click', function (e) { e.stopPropagation(); exportImage('save', saveImgBtn); });

updateMoveMode();
if (imgEl.complete && imgEl.naturalWidth) { buildPixelCanvas(); layoutCanvasBox(); }
else imgEl.addEventListener('load', function () { buildPixelCanvas(); layoutCanvasBox(); });
</script></body></html>`
  return writeFile(htmlPath, html, 'utf8').then(() => {
    const pin = new BrowserWindow({
      width,
      height: winHeight,
      x: Math.round(x),
      y: Math.round(y),
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      resizable: true,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      webPreferences: {
        preload: join(__dirname, '../preload/index.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: false
      }
    })
    pin.setAlwaysOnTop(true, 'floating')
    pin.loadFile(htmlPath).catch(() => {})
    const pinWcId = pin.webContents.id
    pinWindows.add(pin)
    pinFiles.set(pinWcId, file)
    pin.on('closed', () => {
      pinFiles.delete(pinWcId)
      pinWindows.delete(pin)
      rm(htmlPath, { force: true }).catch(() => {})
      // 临时截图随贴图关闭一起删除
      if (file.startsWith(join(os.tmpdir(), 'thinkerkit-captures'))) {
        rm(file, { force: true }).catch(() => {})
      }
    })
    pin.showInactive() // 浮在最上方但不抢当前输入焦点
    return pin
  })
}

/** 调用 Spectacle 进入矩形框选；截图后复制图片到剪贴板并浮在屏幕最上方 */
export async function runRegionScreenshot() {
  if (isCapturing) return { ok: false, message: '正在框选截图中' }
  isCapturing = true
  try {
    // 截图只写临时文件用于贴图显示与 OCR，关闭贴图即删除；持久保存仅在用户点「存图」时发生
    const dir = join(os.tmpdir(), 'thinkerkit-captures')
    mkdirSync(dir, { recursive: true })
    const file = join(dir, `capture-${timestampName()}.png`)
    const ok = await runSpectacleRegion(file)
    if (!ok || !existsSync(file)) {
      return { ok: false, cancelled: true, message: '已取消截图' }
    }
    const img = nativeImage.createFromPath(file)
    if (!img.isEmpty()) {
      try {
        if (typeof clipboard.write === 'function' && ClipboardItem) {
          await clipboard.write([new ClipboardItem({ 'image/png': new Blob([img.toPNG() as unknown as BlobPart], { type: 'image/png' }) })])
        } else {
          throw new Error('clipboard.write unavailable')
        }
      } catch (clipErr) {
        console.warn('[screenshot] Electron 剪贴板写入失败，尝试 wl-copy:', clipErr)
        await new Promise<void>((resolve) => {
          try {
            const p = spawn('wl-copy', ['--type', 'image/png'])
            p.on('error', () => resolve())
            p.on('close', () => resolve())
            p.stdin.end(img.toPNG())
          } catch {
            resolve()
          }
        })
      }
    }
    await showPinWindow(file)
    return { ok: true, path: file, message: '截图已贴到屏幕上方并复制到剪贴板' }
  } catch (err) {
    return { ok: false, message: '截图失败：' + ((err && err.message) || String(err)) }
  } finally {
    isCapturing = false
  }
}


function copyPngBufferToClipboard(pngBuf) {
  return new Promise((resolve) => {
    let done = false
    const finish = (ok) => { if (!done) { done = true; resolve(ok) } }
    try {
      if (typeof clipboard.write === 'function' && ClipboardItem) {
        Promise.race([
          clipboard.write([new ClipboardItem({ 'image/png': new Blob([pngBuf], { type: 'image/png' }) })]),
          new Promise((_, rej) => setTimeout(() => rej(new Error('clipboard timeout')), 2500))
        ]).then(() => finish(true)).catch(() => fallbackWlCopy(pngBuf, finish))
        return
      }
    } catch {
      /* fallback */
    }
    fallbackWlCopy(pngBuf, finish)
  })
}

function fallbackWlCopy(pngBuf, finish) {
  try {
    const p = spawn('wl-copy', ['--type', 'image/png'], { stdio: ['pipe', 'ignore', 'ignore'] })
    const timer = setTimeout(() => { try { p.kill() } catch {} ; finish(true) }, 2000)
    p.on('error', () => { clearTimeout(timer); finish(false) })
    p.on('exit', (code) => { clearTimeout(timer); finish(code === 0) })
    p.stdin.end(pngBuf)
  } catch {
    finish(false)
  }
}

ipcMain.handle('pin:exportImage', async (e, mode, dataUrl) => {
  try {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png;base64,')) {
      return { ok: false, message: '图片数据格式不正确' }
    }
    const buf = Buffer.from(dataUrl.slice('data:image/png;base64,'.length), 'base64')
    if (mode === 'copy') {
      const ok = await copyPngBufferToClipboard(buf)
      return ok ? { ok: true } : { ok: false, message: '写入剪贴板失败' }
    }
    if (mode === 'save') {
      const win = BrowserWindow.fromWebContents(e.sender)
      const dir = join(xdgDataDir(), 'screenshots')
      mkdirSync(dir, { recursive: true })
      const r = await dialog.showSaveDialog(win || undefined, {
        defaultPath: join(dir, `screenshot-${timestampName()}.png`),
        filters: [{ name: 'PNG', extensions: ['png'] }]
      })
      if (r.canceled || !r.filePath) return { ok: true, cancelled: true }
      await writeFile(r.filePath, buf)
      return { ok: true, path: r.filePath }
    }
    return { ok: false, message: '未知导出方式' }
  } catch (err) {
    return { ok: false, message: '导出失败：' + ((err && err.message) || String(err)) }
  }
})

ipcMain.handle('pin:cursorPos', (e) => {
  const w = BrowserWindow.fromWebContents(e.sender)
  if (!w || w.isDestroyed()) return { x: 0, y: 0 }
  const b = w.getContentBounds()
  const p = screen.getCursorScreenPoint()
  return { x: p.x - b.x, y: p.y - b.y }
})
