// ============================================================
// timeline-ruler.js — Regla de compases / tiempos tipo DAW
// Orientación musical sobre el piano roll: compás, tiempo,
// corchea. Playhead rojo sincronizado con la reproducción.
// Depende de: state.js
// ============================================================

import { state } from './state.js';
import { drawMinimap } from './minimap.js';
import { _bpmAtStep, seekToStep, restartPlaybackForLoop } from './playback.js';
import { _updateFragmentButtons } from './editor.js';
import { drawPianoRollWithPlayhead } from './piano-roll.js';

// Franjas de la regla, de arriba abajo:
//   [0, SECTION_H)          marcadores de sección (Alt+clic); solo si hay alguno
//   [SECTION_H, MEAS_TOP)   bucle: región que se crea/mueve/estira arrastrando
//   [MEAS_TOP, RULER_H)     compases: clic mueve el cursor de reproducción; arrastrar crea un bucle
// SECTION_H vale 0 mientras no haya marcadores (la franja vacía no se muestra);
// se recalcula en cada drawTimelineRuler().
const SECTION_FULL_H = 16;
const LOOP_H    = 12;
let SECTION_H   = 0;
let MEAS_TOP    = SECTION_H + LOOP_H;
let RULER_H     = 34 + MEAS_TOP;      // altura total del canvas de regla en px
const _SECTION_COLORS = ['#ff6688','#66aaff','#66ffcc','#ffaa44','#cc88ff','#44ddff','#ffdd55'];

/**
 * Dibuja la regla completa sobre el canvas #timelineRulerCanvas.
 * Llamar después de buildGridFromChannel() cuando totalSteps y stepWidth estén listos.
 */
export function drawTimelineRuler() {
    const canvas = document.getElementById('timelineRulerCanvas');
    if (!canvas || !state.totalSteps || !state.stepWidth) return;

    SECTION_H = state.sectionMarkers?.length ? SECTION_FULL_H : 0;
    MEAS_TOP  = SECTION_H + LOOP_H;
    RULER_H   = 34 + MEAS_TOP;
    const wrapper = canvas.closest('.ruler-wrapper');
    if (wrapper) wrapper.style.height = RULER_H + 'px';

    const W = state.totalSteps * state.stepWidth;
    canvas.width  = W;
    canvas.height = RULER_H;

    const rc = canvas.getContext('2d');
    const RH = RULER_H - MEAS_TOP;   // altura neta de la sección de compases

    // Paleta del tema (claro/oscuro); fallback al tema oscuro.
    const CT       = window.CANVAS_THEME || {};
    const deepBg   = CT.deepBg   || '#0d0d1c';
    const sectionBg = CT.rowAlt  || '#0a0a1a';
    const sepLine  = CT.grid     || '#2a2a44';

    // ── Fondo total ────────────────────────────────────────
    rc.fillStyle = deepBg;
    rc.fillRect(0, 0, W, RULER_H);

    // ── Franja de marcadores de sección (0..SECTION_H) ────
    if (SECTION_H) {
        rc.fillStyle = sectionBg;
        rc.fillRect(0, 0, W, SECTION_H);
        rc.strokeStyle = sepLine;
        rc.lineWidth   = 1;
        rc.beginPath();
        rc.moveTo(0, SECTION_H - 0.5);
        rc.lineTo(W, SECTION_H - 0.5);
        rc.stroke();

        rc.font = 'bold 9px "Segoe UI", monospace';
        for (const sm of state.sectionMarkers) {
            if (sm.step < 0 || sm.step > state.totalSteps) continue;
            const x     = Math.round(sm.step * state.stepWidth);
            const color = sm.color || '#aaaaff';
            // Línea vertical
            rc.strokeStyle = color;
            rc.lineWidth   = 1.5;
            rc.beginPath();
            rc.moveTo(x + 0.5, 0);
            rc.lineTo(x + 0.5, SECTION_H - 1);
            rc.stroke();
            // Triángulo ▼
            rc.fillStyle = color;
            rc.beginPath();
            rc.moveTo(x - 4, 0); rc.lineTo(x + 4, 0); rc.lineTo(x, 6);
            rc.closePath(); rc.fill();
            // Label chip
            rc.textAlign = 'left';
            const tw = rc.measureText(sm.label).width + 6;
            rc.fillStyle = color + '22';
            rc.fillRect(x + 2, 1, tw, SECTION_H - 3);
            rc.fillStyle = color;
            rc.fillText(sm.label, x + 5, SECTION_H - 4);
        }
    }

    // ── Línea inferior de separación ───────────────────────
    rc.strokeStyle = '#4a4a7a';
    rc.lineWidth   = 1;
    rc.beginPath();
    rc.moveTo(0, RULER_H - 0.5);
    rc.lineTo(W, RULER_H - 0.5);
    rc.stroke();

    const spm     = state.currentTimeSig.stepsPerMeasure;
    const spb     = state.currentTimeSig.stepsPerBeat;
    const midBeat = (state.currentTimeSig.numerator > 2) ? Math.floor(spm / 2) : -1;

    for (let step = 0; step <= state.totalSteps; step++) {
        const x = step * state.stepWidth;

        const isMeasure = step % spm === 0;
        const isMidBeat = midBeat > 0 && step % spm === midBeat;
        const isBeat    = step % spb === 0;
        const isEighth  = step % 2  === 0;

        // ── Ticks verticales — jerarquía musical ───────────
        if (isMeasure) {
            rc.strokeStyle = '#9090cc';
            rc.lineWidth   = 1.5;
            rc.beginPath();
            rc.moveTo(x + 0.5, MEAS_TOP);
            rc.lineTo(x + 0.5, RULER_H);
            rc.stroke();

        } else if (isMidBeat) {
            rc.strokeStyle = '#555577';
            rc.lineWidth   = 1;
            rc.beginPath();
            rc.moveTo(x + 0.5, MEAS_TOP + RH * 0.40);
            rc.lineTo(x + 0.5, RULER_H - 1);
            rc.stroke();

        } else if (isBeat) {
            rc.strokeStyle = '#3d3d5a';
            rc.lineWidth   = 1;
            rc.beginPath();
            rc.moveTo(x + 0.5, MEAS_TOP + RH * 0.60);
            rc.lineTo(x + 0.5, RULER_H - 1);
            rc.stroke();

        } else if (isEighth && state.stepWidth >= 20) {
            rc.strokeStyle = '#252538';
            rc.lineWidth   = 1;
            rc.beginPath();
            rc.moveTo(x + 0.5, MEAS_TOP + RH * 0.82);
            rc.lineTo(x + 0.5, RULER_H - 1);
            rc.stroke();
        }

        // ── Texto — números de compás y tiempos ────────────
        if (isMeasure && x + 3 < W) {
            const measure = Math.floor(step / spm) + 1;
            rc.fillStyle  = '#c4c4ff';
            rc.font       = 'bold 11px "Segoe UI", monospace';
            rc.textAlign  = 'left';
            rc.fillText(String(measure), x + 4, MEAS_TOP + 13);
        }

        if (isBeat && !isMeasure && state.stepWidth >= 14) {
            const beatNum = (Math.floor(step / spb) % state.currentTimeSig.numerator) + 1;
            rc.fillStyle  = isMidBeat ? '#6060a0' : '#40405a';
            rc.font       = '9px monospace';
            rc.textAlign  = 'left';
            rc.fillText(String(beatNum), x + 2, RULER_H - 5);
        }
    }

    // ── Franja de bucle ────────────────────────────────────
    _drawLoopLane(rc, W, RH, sepLine);

    // ── Marcadores de tempo ────────────────────────────────────
    if (state.tempoPoints && state.tempoPoints.length) {
        rc.font = 'bold 8px monospace';
        for (let i = 0; i < state.tempoPoints.length; i++) {
            const tp = state.tempoPoints[i];
            if (tp.step > state.totalSteps) continue;
            const x = Math.round(tp.step * state.stepWidth);

            if (i > 0) {
                rc.strokeStyle = tempoEditMode ? '#ff9900' : '#885500';
                rc.lineWidth   = 1.5;
                rc.setLineDash([3, 2]);
                rc.beginPath();
                rc.moveTo(x + 0.5, MEAS_TOP);
                rc.lineTo(x + 0.5, RULER_H);
                rc.stroke();
                rc.setLineDash([]);
            }

            const label = `♩${Math.round(tp.bpm)}`;
            const tw    = rc.measureText(label).width + 6;
            const fh    = 13;
            const fx    = i === 0 ? 2 : x + 2;
            rc.fillStyle = tempoEditMode ? '#cc6600' : '#664400';
            rc.fillRect(fx, RULER_H - fh, tw, fh);
            rc.fillStyle = '#ffddaa';
            rc.textAlign = 'left';
            rc.fillText(label, fx + 3, RULER_H - 2);
        }
    }

    // Sincronizar playhead con posición actual
    updateRulerPlayhead(state.pasoActual !== undefined ? state.pasoActual : -1);

    // Actualizar minimap
    drawMinimap();
}

/**
 * Registra el listener de click en la regla para hacer seek.
 * Llamar una sola vez tras crear el canvas (al cargar la página).
 */
// ── Estado de los gestos de la regla ───────────────────────
// _loopDrag: gesto en la franja de bucle.
//   { mode: 'create'|'move'|'start'|'end', anchor, grabOffset, origA, origB, moved }
// _scrub: arrastre en la franja de compases (mueve el cursor de reproducción).
let _loopDrag = null;
let _scrub    = null;
const _LOOP_EDGE_PX = 8;   // zona de agarre de los bordes de la región
const _SCRUB_DRAG_PX = 5;  // en compases: más movimiento que esto = arrastre (bucle), no clic

/** Unidad de ajuste del bucle en pasos: un paso (cuadrado del grid); con Alt, un tiempo (negra). */
function _loopUnit(e) {
    return e && e.altKey ? (state.currentTimeSig?.stepsPerBeat || 4) : 1;
}

/** Línea de paso más cercana a x, ajustada a la unidad. */
function _snapStep(x, unit) {
    const s = Math.round(x / state.stepWidth / unit) * unit;
    return Math.max(0, Math.min(state.totalSteps, s));
}

function _hasLoopRegion() { return state.loopA >= 0 && state.loopB > state.loopA; }

/** ¿Qué hay bajo x en la franja de bucle? 'start' | 'end' | 'body' | null */
function _loopHit(x) {
    if (!_hasLoopRegion()) return null;
    const xa = state.loopA * state.stepWidth, xb = state.loopB * state.stepWidth;
    if (Math.abs(x - xa) <= _LOOP_EDGE_PX) return 'start';
    if (Math.abs(x - xb) <= _LOOP_EDGE_PX) return 'end';
    if (x > xa && x < xb) return 'body';
    return null;
}

/**
 * Dibuja la franja de bucle: la región como barra (verde si el bucle está
 * activo, gris si no) con sus asas, y un velo suave sobre los compases.
 */
function _drawLoopLane(rc, W, RH, sepLine) {
    const CT = window.CANVAS_THEME || {};
    rc.fillStyle = CT.rowAlt || '#0a0a1a';
    rc.fillRect(0, SECTION_H, W, LOOP_H);
    rc.strokeStyle = sepLine;
    rc.lineWidth = 1;
    rc.beginPath(); rc.moveTo(0, MEAS_TOP - 0.5); rc.lineTo(W, MEAS_TOP - 0.5); rc.stroke();

    if (!_hasLoopRegion()) return;
    const on = !!state.loopAB;
    const xa = state.loopA * state.stepWidth;
    const xb = Math.min(state.loopB * state.stepWidth, W);
    const base = on ? [63, 191, 127] : [130, 130, 150];

    // Velo sobre los compases
    rc.fillStyle = `rgba(${base[0]},${base[1]},${base[2]},${on ? 0.14 : 0.07})`;
    rc.fillRect(xa, MEAS_TOP, xb - xa, RH);

    // Barra de la región
    rc.fillStyle = `rgba(${base[0]},${base[1]},${base[2]},${on ? 0.9 : 0.55})`;
    rc.fillRect(xa, SECTION_H + 2, xb - xa, LOOP_H - 4);
    // Asas de los bordes
    rc.fillStyle = on ? '#1f7a4d' : '#5a5a70';
    rc.fillRect(xa, SECTION_H + 1, 3, LOOP_H - 2);
    rc.fillRect(xb - 3, SECTION_H + 1, 3, LOOP_H - 2);
    // Líneas de inicio y fin bajando por los compases
    rc.strokeStyle = `rgba(${base[0]},${base[1]},${base[2]},${on ? 0.9 : 0.5})`;
    rc.lineWidth = 1;
    rc.setLineDash([3, 3]);
    rc.beginPath();
    rc.moveTo(xa + 0.5, MEAS_TOP); rc.lineTo(xa + 0.5, RULER_H);
    rc.moveTo(xb - 0.5, MEAS_TOP); rc.lineTo(xb - 0.5, RULER_H);
    rc.stroke();
    rc.setLineDash([]);
    // Nº de compases de la región (si cabe)
    const spm = state.currentTimeSig?.stepsPerMeasure || 16;
    const len = (state.loopB - state.loopA) / spm;
    const txt = `🔁 ${Number.isInteger(len) ? len : len.toFixed(2)} comp.`;
    rc.font = 'bold 8px "Segoe UI", sans-serif';
    if (rc.measureText(txt).width + 10 < xb - xa) {
        rc.fillStyle = on ? '#08301c' : '#2a2a3a';
        rc.textAlign = 'left';
        rc.fillText(txt, xa + 6, SECTION_H + LOOP_H - 3);
    }
}

/** Redibuja todo lo que muestra el bucle (regla + líneas en el grid + botón). */
function _redrawLoop() {
    drawTimelineRuler();
    drawPianoRollWithPlayhead(state.reproduciendo ? state.pasoActual : -1);
    _updateAbBtn();
}

// ── Estado de edición de tempo ─────────────────────────────
let tempoEditMode   = false;
let _tempoDragging  = null;   // índice en tempoPoints del punto que se arrastra
let _tempoDragMoved = false;

function _rulerStepFromEvent(e, area) {
    const rect = area.getBoundingClientRect();
    const x    = e.clientX - rect.left + area.scrollLeft;
    const y    = e.clientY - rect.top;
    return { x, y, step: Math.max(0, Math.min(state.totalSteps - 1, Math.floor(x / state.stepWidth))) };
}

export function toggleTempoEditMode() {
    tempoEditMode = !tempoEditMode;
    const btn = document.getElementById('tempoEditBtn');
    if (btn) {
        btn.classList.toggle('btn-active', tempoEditMode);
        btn.textContent = tempoEditMode ? '♩ Editando' : '♩ Tempo';
    }
    drawTimelineRuler();
}

export function initRulerSeek() {
    const area = document.getElementById('rulerScrollArea');
    if (!area) return;

    // ── Mousemove: hover cursor + preview de drag ─────────────
    area.addEventListener('mousemove', function (e) {
        if (!state.totalSteps || !state.stepWidth) return;
        const { x, step } = _rulerStepFromEvent(e, area);

        // Drag de punto de tempo
        if (_tempoDragging !== null) {
            state.tempoPoints[_tempoDragging].step = Math.max(1, step);
            _tempoDragMoved = true;
            drawTimelineRuler();
            return;
        }

        // Los arrastres de bucle y de cursor se siguen en document (también fuera de la regla)
        if (_loopDrag || _scrub) return;

        const { y } = _rulerStepFromEvent(e, area);

        // Franja de bucle: ↔ en los bordes, mano sobre la región, + en vacío
        const hit = _loopHit(x);
        if (y >= SECTION_H && y < MEAS_TOP) {
            area.style.cursor = (hit === 'start' || hit === 'end') ? 'ew-resize' : hit === 'body' ? 'grab' : 'copy';
            return;
        }
        // Compases: ↔ también sobre las líneas discontinuas de los bordes del bucle
        if (!tempoEditMode && y >= MEAS_TOP && (hit === 'start' || hit === 'end')) {
            area.style.cursor = 'ew-resize';
            return;
        }

        // Cambiar cursor según modo
        if (tempoEditMode) {
            const HIT = Math.max(8, state.stepWidth * 0.4);
            let near = false;
            for (let i = 1; i < state.tempoPoints.length; i++) {
                if (Math.abs(x - state.tempoPoints[i].step * state.stepWidth) <= HIT) { near = true; break; }
            }
            area.style.cursor = near ? 'ew-resize' : 'crosshair';
        } else {
            area.style.cursor = 'pointer';   // compases: clic/arrastre mueve el cursor
        }
    });

    // ── Mousedown: iniciar drag de marcador ──────────────────
    area.addEventListener('mousedown', function (e) {
        if (!state.totalSteps || !state.stepWidth || e.button !== 0) return;
        const { x, y } = _rulerStepFromEvent(e, area);

        // ── Franja de bucle: crear / mover / estirar la región ──
        if (y >= SECTION_H && y < MEAS_TOP && !e.shiftKey && !e.altKey) {
            e.preventDefault();
            const hit = _loopHit(x);
            if (hit === 'start' || hit === 'end') {
                _loopDrag = { mode: hit, origA: state.loopA, origB: state.loopB, moved: false };
            } else if (hit === 'body') {
                _loopDrag = { mode: 'move', grabOffset: x / state.stepWidth - state.loopA,
                              origA: state.loopA, origB: state.loopB, moved: false };
                area.style.cursor = 'grabbing';
            } else {
                _loopDrag = { mode: 'create', anchor: _snapStep(x, _loopUnit(e)),
                              origA: state.loopA, origB: state.loopB, moved: false };
            }
            return;
        }

        // ── Franja de compases: clic = mover el cursor · arrastrar = crear bucle ──
        if (!tempoEditMode && !e.shiftKey && !e.altKey && y >= MEAS_TOP) {
            e.preventDefault();
            // Sobre un borde del bucle: estirarlo (igual que en la franja de bucle)
            const hit = _loopHit(x);
            if (hit === 'start' || hit === 'end') {
                _loopDrag = { mode: hit, origA: state.loopA, origB: state.loopB, moved: false };
                return;
            }
            // Aún no se sabe si es clic (al soltar: saltar ahí) o arrastre (crea
            // un bucle desde aquí): lo decide el mousemove.
            _scrub = { step: _rulerStepFromEvent(e, area).step, x, clientX: e.clientX };
            return;
        }

        // En modo tempo: iniciar drag de punto (i>0; el punto inicial no se mueve)
        if (tempoEditMode) {
            const HIT = Math.max(8, state.stepWidth * 0.4);
            for (let i = 1; i < state.tempoPoints.length; i++) {
                if (Math.abs(x - state.tempoPoints[i].step * state.stepWidth) <= HIT) {
                    _tempoDragging  = i;
                    _tempoDragMoved = false;
                    e.preventDefault();
                    return;
                }
            }
            return;  // en modo tempo el mousedown sobre espacio vacío no hace nada
        }
    });

    // ── Arrastres de bucle y cursor: seguirlos también fuera de la regla ──
    document.addEventListener('mousemove', function (e) {
        if (_scrub) {
            // Arrastre en compases (más de unos px) → pasa a crear un bucle
            if (Math.abs(e.clientX - _scrub.clientX) < _SCRUB_DRAG_PX) return;
            _loopDrag = { mode: 'create', anchor: _snapStep(_scrub.x, _loopUnit(e)),
                          origA: state.loopA, origB: state.loopB, moved: false };
            _scrub = null;
        }
        if (!_loopDrag) return;
        const d = _loopDrag;
        const { x } = _rulerStepFromEvent(e, area);
        const unit = _loopUnit(e);
        let a = d.origA, b = d.origB;
        if (d.mode === 'create') {
            const s = _snapStep(x, unit);
            if (s === d.anchor && !d.moved) return;     // aún no hay región que mostrar
            a = Math.min(d.anchor, s);
            b = Math.max(d.anchor, s);
            if (b - a < unit) b = Math.min(state.totalSteps, a + unit);
        } else if (d.mode === 'move') {
            const len = d.origB - d.origA;
            a = Math.round((x / state.stepWidth - d.grabOffset) / unit) * unit;
            a = Math.max(0, Math.min(state.totalSteps - len, a));
            b = a + len;
        } else if (d.mode === 'start') {
            a = Math.min(_snapStep(x, unit), d.origB - unit);
        } else {
            b = Math.max(_snapStep(x, unit), d.origA + unit);
        }
        if (a === state.loopA && b === state.loopB) return;
        d.moved = true;
        state.loopA = a;
        state.loopB = b;
        _redrawLoop();
    });

    // ── Mouseup en document: soltar marcador ─────────────────
    document.addEventListener('mouseup', function (e) {
        // Soltar punto de tempo
        if (_tempoDragging !== null) {
            state.tempoPoints.sort((a, b) => a.step - b.step);
            if (state.tempoPoints[0].step !== 0) state.tempoPoints.unshift({ step: 0, bpm: state.tempoPoints[0].bpm });
            _tempoDragging = null;
            drawTimelineRuler();
            return;
        }

        // Clic en compases sin arrastrar → saltar ahí (si sonaba, sigue desde ese punto)
        if (_scrub) {
            const step = _scrub.step;
            _scrub = null;
            seekToStep(step);
            return;
        }

        // Soltar un gesto de la franja de bucle
        if (_loopDrag) {
            const d = _loopDrag;
            _loopDrag = null;
            area.style.cursor = '';
            if (!d.moved) {
                // Clic sin arrastrar sobre la región → encender / apagar el bucle
                if (d.mode === 'move') toggleLoopAB();
                return;
            }
            if (d.mode === 'create') state.loopAB = true;   // crear una región activa el bucle
            _redrawLoop();
            _updateFragmentButtons();
            if (state.loopAB) restartPlaybackForLoop();       // el ESP32 necesita el nuevo tramo
        }
    });

    // ── Doble clic en la región del bucle → quitarla ──────────
    area.addEventListener('dblclick', function (e) {
        const { x, y } = _rulerStepFromEvent(e, area);
        if (y < SECTION_H || y >= MEAS_TOP || _loopHit(x) !== 'body') return;
        clearLoopRegion();
    });

    // ── Click: bucle hasta el clic (Mayús), marcadores (Alt) y edición de tempo ─
    // (mover el cursor lo hace el arrastre en compases; el bucle, su franja)
    area.addEventListener('click', function (e) {
        if (!state.totalSteps || !state.stepWidth) return;
        const { x, y, step } = _rulerStepFromEvent(e, area);

        // Mayús+clic: bucle desde el cursor de reproducción hasta el punto
        // marcado (hacia delante o hacia atrás), ajustado a tiempos.
        if (e.shiftKey && !tempoEditMode) {
            const from = Math.max(0, Math.min(state.totalSteps, state.pasoActual || 0));
            const to   = _snapStep(x, _loopUnit(e));
            if (to !== from) setLoopRegion(Math.min(from, to), Math.max(from, to));
            return;
        }

        // La franja de bucle tiene sus propios gestos (salvo Alt+clic: marcador)
        if (y >= SECTION_H && y < MEAS_TOP && !e.altKey) return;

        // Alt+clic (modo normal): añadir o editar marcador de sección
        if (e.altKey && !tempoEditMode) {
            const HIT = Math.max(8, state.stepWidth * 0.4);
            const idx = state.sectionMarkers
                ? state.sectionMarkers.findIndex(sm => Math.abs(x - sm.step * state.stepWidth) <= HIT)
                : -1;
            if (idx >= 0) {
                const newLabel = prompt('Nombre del marcador:', state.sectionMarkers[idx].label);
                if (newLabel !== null && newLabel.trim()) {
                    state.sectionMarkers[idx].label = newLabel.trim();
                    drawTimelineRuler();
                }
            } else {
                const newLabel = prompt('Marcador de sección (Intro, Verso, Coro…):', '');
                if (newLabel !== null && newLabel.trim()) {
                    const color = _SECTION_COLORS[state.sectionMarkers.length % _SECTION_COLORS.length];
                    state.sectionMarkers.push({ step, label: newLabel.trim(), color });
                    state.sectionMarkers.sort((a, b) => a.step - b.step);
                    drawTimelineRuler();
                }
            }
            return;
        }

        // Modo tempo: editar punto existente o añadir nuevo
        if (tempoEditMode) {
            if (_tempoDragMoved) { _tempoDragMoved = false; return; }
            const HIT = Math.max(8, state.stepWidth * 0.4);
            let hitIdx = -1;
            for (let i = 0; i < state.tempoPoints.length; i++) {
                if (Math.abs(x - state.tempoPoints[i].step * state.stepWidth) <= HIT) { hitIdx = i; break; }
            }
            if (hitIdx >= 0) {
                // Editar BPM del punto existente
                const cur   = Math.round(state.tempoPoints[hitIdx].bpm);
                const input = prompt(`BPM en paso ${state.tempoPoints[hitIdx].step}:`, cur);
                if (input === null) return;
                const bpm = Math.max(20, Math.min(400, parseFloat(input)));
                if (!isNaN(bpm)) {
                    state.tempoPoints[hitIdx].bpm = bpm;
                    if (hitIdx === 0) {
                        const bpmEl = document.getElementById('bpmInput');
                        if (bpmEl) bpmEl.value = Math.round(bpm);
                    }
                    drawTimelineRuler();
                }
            } else {
                // Añadir nuevo punto de tempo
                const cur   = Math.round(_bpmAtStep(step));
                const input = prompt(`Nuevo punto de tempo en paso ${step} (BPM):`, cur);
                if (input === null) return;
                const bpm = Math.max(20, Math.min(400, parseFloat(input)));
                if (!isNaN(bpm)) {
                    const existing = state.tempoPoints.findIndex(tp => tp.step === step);
                    if (existing >= 0) {
                        state.tempoPoints[existing].bpm = bpm;
                    } else {
                        state.tempoPoints.push({ step, bpm });
                        state.tempoPoints.sort((a, b) => a.step - b.step);
                    }
                    drawTimelineRuler();
                }
            }
            return;
        }
        // Resto de clics: los gestiona el mousedown/mouseup (cursor y bucle)
    });

    // ── Contextmenu: eliminar punto de tempo o marcador de sección ──
    area.addEventListener('contextmenu', function (e) {
        if (!state.totalSteps || !state.stepWidth) return;
        const { x } = _rulerStepFromEvent(e, area);
        const HIT = Math.max(8, state.stepWidth * 0.4);

        if (tempoEditMode) {
            e.preventDefault();
            for (let i = 1; i < state.tempoPoints.length; i++) {
                if (Math.abs(x - state.tempoPoints[i].step * state.stepWidth) <= HIT) {
                    if (confirm(`¿Eliminar punto ♩${Math.round(state.tempoPoints[i].bpm)} en paso ${state.tempoPoints[i].step}?`)) {
                        state.tempoPoints.splice(i, 1);
                        drawTimelineRuler();
                    }
                    return;
                }
            }
            return;
        }

        // Modo normal: eliminar marcador de sección
        if (state.sectionMarkers) {
            const idx = state.sectionMarkers.findIndex(sm => Math.abs(x - sm.step * state.stepWidth) <= HIT);
            if (idx >= 0) {
                e.preventDefault();
                if (confirm(`¿Eliminar marcador "${state.sectionMarkers[idx].label}"?`)) {
                    state.sectionMarkers.splice(idx, 1);
                    drawTimelineRuler();
                }
            }
        }
    });

    area.style.cursor = 'pointer';
}

/** Actualiza el botón 🔁 Bucle (encendido/apagado) y los botones de fragmento. */
export function _updateAbBtn() {
    const btn = document.getElementById('abLoopBtn');
    if (btn) {
        btn.classList.toggle('btn-active', !!state.loopAB);
        btn.innerHTML = '🔁<span class="tb-txt"> Bucle</span>';   // en móvil solo el icono
        const spm = state.currentTimeSig?.stepsPerMeasure || 16;
        btn.title = _hasLoopRegion()
            ? `Bucle ${state.loopAB ? 'activado' : 'desactivado'} (L) · compases ${Math.floor(state.loopA / spm) + 1}–${Math.ceil(state.loopB / spm)} · ` +
              'arrastra en la franja superior de la regla para crear, mover o estirar la región'
            : 'Bucle (L): repite una región hasta Stop · arrastra en la franja superior de la regla para crearla';
    }
    _updateFragmentButtons();
}

/**
 * Interruptor 🔁 Bucle (botón o tecla L): enciende/apaga la repetición. La
 * región se conserva. Si no hay región, crea una de 1 compás desde el cursor.
 */
export function toggleLoopAB() {
    if (!_hasLoopRegion() && !state.loopAB) {
        const spm   = state.currentTimeSig?.stepsPerMeasure || 16;
        const start = Math.floor(Math.max(0, state.pasoActual || 0) / spm) * spm;
        state.loopA = Math.min(start, Math.max(0, state.totalSteps - spm));
        state.loopB = Math.min(state.totalSteps, state.loopA + spm);
    }
    state.loopAB = !state.loopAB;
    _redrawLoop();
    restartPlaybackForLoop();
}

/**
 * Fija la región del bucle [a, b) y opcionalmente lo activa (Ctrl+L, Loop del
 * panel de acordes…). Si está sonando, reinicia para aplicar el tramo.
 */
export function setLoopRegion(a, b, { enable = true } = {}) {
    if (!(b > a)) return;
    state.loopA = Math.max(0, a);
    state.loopB = Math.min(state.totalSteps, b);
    if (enable) state.loopAB = true;
    _redrawLoop();
    restartPlaybackForLoop();
}

/** Quita la región del bucle (doble clic en ella) y apaga el bucle. */
export function clearLoopRegion() {
    const wasOn = !!state.loopAB;
    state.loopA = state.loopB = -1;
    state.loopAB = false;
    _redrawLoop();
    if (wasOn) restartPlaybackForLoop();
}

/**
 * Mueve el playhead (aguja roja) a la posición del paso indicado.
 * Llamar en cada tick de reproducción y en stop() (paso = -1 para ocultar).
 * @param {number} step  — paso actual (−1 = ocultar)
 */
export function updateRulerPlayhead(step) {
    const ph = document.getElementById('timelinePlayhead');
    if (!ph) return;
    if (step < 0 || !state.totalSteps || !state.stepWidth) {
        ph.style.display = 'none';
        return;
    }
    ph.style.left    = (step * state.stepWidth) + 'px';
    ph.style.display = 'block';
}
